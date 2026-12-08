import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { runAntigravity } from '../plugins/codex-on-crack/skills/crack/scripts/antigravity.mjs';
import { prepareReview } from '../plugins/codex-on-crack/skills/crack/scripts/review-evidence.mjs';

const fakeAgent = String.raw`
  const { createInterface } = require('node:readline');
  const mode = process.argv[1];
  const lines = createInterface({ input: process.stdin });
  const send = (payload) => console.log(JSON.stringify({ jsonrpc: '2.0', ...payload }));
  const reply = (id, result) => send({ id, result });
  lines.on('line', (line) => {
    const { id, method, params } = JSON.parse(line);
    if (method === 'initialize') {
      reply(id, { protocolVersion: mode === 'version' ? 99 : 1 });
    } else if (method === 'session/new') {
      if (params.cwd !== process.cwd() || params.mcpServers.length) process.exit(5);
      reply(id, { sessionId: 'session' });
    } else if (method === 'session/prompt') {
      if (mode === 'timeout') return;
      if (mode === 'permission') return send({ id: 33, method: 'session/request_permission' });
      if (mode === 'bad-json') return console.log('Invalid ACP line');
      if (mode === 'tool') {
        return send({ method: 'session/update', params: {
          sessionId: 'session', update: { sessionUpdate: 'tool_call' },
        } });
      }
      for (const [sessionId, text] of [['other', 'ignore'], ['session', 'ACP'], ['session', '_OK']]) {
        send({ method: 'session/update', params: {
          sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } },
        } });
      }
      reply(id, { stopReason: mode === 'truncated' ? 'max_tokens' : 'end_turn' });
    }
  });
`;

const check = (mode, timeoutMs = 5_000) => runAntigravity('Synthetic ACP prompt', {
  executable: process.execPath, args: ['--eval', fakeAgent, mode], timeoutMs,
});

test('Antigravity collects only answer chunks from the current session', async () => {
  assert.deepEqual(await check('ok'), {
    agent: 'antigravity', transport: 'acp', stopReason: 'end_turn', answer: 'ACP_OK',
  });
});

test('Antigravity rejects permissions, tools, bad protocol replies, and incomplete turns', async () => {
  await Promise.all([
    assert.rejects(check('permission'), /requested a tool/),
    assert.rejects(check('tool'), /reported a tool call/),
    assert.rejects(check('bad-json'), /Invalid response/),
    assert.rejects(check('version'), /Unsupported Antigravity protocol version/),
    assert.rejects(check('truncated'), /did not complete/),
  ]);
});

test('Antigravity fails promptly if the executable is missing or the deadline expires', async () => {
  await Promise.all([
    assert.rejects(runAntigravity('Synthetic prompt', {
      executable: path.join(process.execPath, 'absent-acp-test-executable'),
    }), /Could not start Antigravity/),
    assert.rejects(check('timeout', 700), /response deadline/),
  ]);
});

const fakeReviewer = String.raw`
  const assert = require('node:assert/strict');
  const fs = require('node:fs');
  const path = require('node:path');
  const { spawnSync } = require('node:child_process');
  const { createInterface } = require('node:readline');
  const [, mode, witness, flag, profile] = process.argv;
  assert.equal(flag, '--gemini-dir');
  const settings = JSON.parse(fs.readFileSync(path.join(profile, 'antigravity-cli', 'settings.json')));
  assert.equal(settings.toolPermission, 'strict');
  assert.equal(settings.allowNonWorkspaceAccess, false);
  for (const tool of ['read_file', 'write_file', 'command', 'read_url', 'execute_url', 'download_url']) {
    assert.ok(settings.permissions.deny.includes(tool + '(*)'));
  }
  assert.deepEqual(settings.permissions.allow, ['list_files','read_file','list_checks','run_check'].map(x => 'mcp(crack_review/' + x + ')'));
  assert.equal(path.dirname(profile), path.dirname(process.cwd()));
  fs.writeFileSync(witness, path.dirname(profile));
  const hooks = JSON.parse(fs.readFileSync(path.join(profile, 'config', 'hooks.json'))).crackReviewPolicy;
  assert.equal(hooks.PreToolUse[0].matcher, '*');
  const guard = (hookEventName, toolCall) => {
    const config = hookEventName === 'SessionStart' ? hooks.SessionStart[0] : hooks.PreToolUse[0].hooks[0];
    const expression = /^node --input-type=module -e "([^"]+)"$/.exec(config.command)[1];
    const output = spawnSync(process.execPath, ['--input-type=module', '-e', expression],
      { input: JSON.stringify({ hookEventName, toolCall }), encoding:'utf8' });
    assert.equal(output.status, 0, output.stderr);
    return JSON.parse(output.stdout);
  };
  const lines = createInterface({ input: process.stdin });
  const send = (payload) => console.log(JSON.stringify({ jsonrpc: '2.0', ...payload }));
  const reply = (id, result) => send({ id, result });
  const sessionId = 'isolated';
  const tool = { toolCallId: 'read', kind: 'other', title: 'Run mcp_crack_review_read_file' };
  const blocked = { toolCallId: 'blocked', kind: 'execute', title: tool.title };
  const update = (sessionUpdate, details) => send({ method:'session/update', params:{ sessionId, update:{ sessionUpdate,...details } } });
  const request = (id, toolCall) => send({ id, method:'session/request_permission', params:{ sessionId, toolCall, options:[
    {kind:'allow_always',optionId:'always'}, {kind:'allow_once',optionId:'once'} ] } });
  let server, promptId;
  lines.on('line', (line) => {
    const { id, method, params, result } = JSON.parse(line);
    if (method === 'initialize') {
      assert.deepEqual(params.clientCapabilities, {});
      reply(id, { protocolVersion: 1 });
    } else if (method === 'session/new') {
      assert.equal(params.cwd, process.cwd());
      assert.equal(params.mcpServers.length, 1);
      [server] = params.mcpServers;
      assert.equal(server.name, 'crack_review');
      assert.equal(server.command, process.execPath);
      assert.deepEqual(server.env, []);
      assert.equal(server.args.at(-4), '--audit');
      assert.equal(server.args.at(-2), '--armed');
      reply(id, { sessionId });
    } else if (method === 'session/prompt') {
      if (/Startup check only/.test(params.prompt[0].text)) {
        if (mode !== 'missing-guard') assert.deepEqual(guard('SessionStart'), {});
        update('agent_message_chunk', { content:{type:'text',text:'COC_REVIEW_READY'} });
        return reply(id, { stopReason:'end_turn' });
      }
      assert.match(params.prompt[0].text, /Use only the crack_review evidence tools/);
      promptId = id;
      if (mode === 'timeout') return;
      if (mode === 'unsolicited') return update('tool_call', { ...blocked, status:'completed' });
      update('tool_call', { ...blocked, status:'pending' });
      if (mode === 'guard-denial') {
        const decision = guard('PreToolUse', { id:blocked.toolCallId, name:'run_command' });
        assert.equal(decision.decision, 'deny');
        update('tool_call_update', { ...blocked, status:'failed' });
        update('tool_call', { ...tool, status:'pending' });
        request(91, tool);
      } else {
        request(90, blocked);
      }
    } else if (id === 90) {
      assert.deepEqual(result.outcome, { outcome:'cancelled' });
      update('tool_call_update', { ...blocked, status: mode === 'denied-success' ? 'completed' : 'failed' });
      if (mode !== 'denied-success') {
        update('tool_call', { ...tool, status:'pending' });
        request(91, tool);
      }
    } else if (id === 91) {
      assert.deepEqual(result.outcome, { outcome:'selected', optionId:'once' });
      if (mode !== 'missing-hook-receipt') {
        assert.deepEqual(guard('PreToolUse', { id:tool.toolCallId, name:'mcp_crack_review_read_file' }), { decision:'allow' });
      }
      if (mode !== 'missing-receipt') {
        const request = { jsonrpc:'2.0', id:1, method:'tools/call',
          params:{name:'read_file',arguments:{file:'review.txt',start:3,count:1}} };
        const response = spawnSync(server.command, server.args, { input:JSON.stringify(request)+'\n', encoding:'utf8' });
        assert.equal(response.status, 0, response.stderr);
        assert.equal(JSON.parse(JSON.parse(response.stdout).result.content[0].text).text, '3: identified');
      }
      update('tool_call_update', { ...tool, status:'completed' });
      update('agent_message_chunk', { content:{type:'text',text:'review.txt:3 identified'} });
      reply(promptId, { stopReason:'end_turn' });
    }
  });
`;

async function reviewFixture(t) {
  const dir = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), 'crack-review-acp-test-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await fs.writeFile(path.join(dir, 'review.txt'), 'first\nsecond\nidentified\n');
  const spec = path.join(dir, 'spec.json');
  await fs.writeFile(spec, JSON.stringify({ evidenceRoot: '.', files: ['review.txt'] }));
  const { mcpConfig, snapshot } = prepareReview(spec, path.join(dir, 'bundle'));
  const run = (mode, extra = {}) => runAntigravity('Synthetic ACP review', {
    executable: process.execPath,
    args: ['--eval', fakeReviewer, mode, path.join(dir, mode + '.txt')],
    timeoutMs: 7_000, profile: 'review', mcpConfig, ...extra,
  });
  const root = (mode) => fs.readFile(path.join(dir, mode + '.txt'), 'utf8');
  return { run, root, mcpConfig, snapshot };
}

test('Antigravity review exposes one validated evidence server and returns its actual receipt', async (t) => {
  const { run, root } = await reviewFixture(t);
  assert.deepEqual(await run('ok'), {
    agent: 'antigravity', transport: 'acp', stopReason: 'end_turn', answer: 'review.txt:3 identified',
    profile: 'review', evidence: { guardVerified: true, calls: [{ tool: 'read_file', ok: true, file: 'review.txt' }],
      denied: [{ kind: 'execute' }] },
  });
  await assert.rejects(fs.stat(await root('ok')), { code: 'ENOENT' });
});

test('Antigravity rejects arbitrary configurations and changed review snapshots', async (t) => {
  const { run, root, mcpConfig, snapshot } = await reviewFixture(t);
  await assert.rejects(run('relative', { mcpConfig: './mcp.json' }), /absolute --mcp-config/);
  const config = JSON.parse(await fs.readFile(mcpConfig));
  const original = JSON.stringify(config);
  config.mcpServers.crack_review.command = 'unapproved.exe';
  await fs.writeFile(mcpConfig, JSON.stringify(config));
  await assert.rejects(run('bad-config'), /configuration produced/);
  await fs.writeFile(mcpConfig, original);
  await fs.appendFile(snapshot, ' ');
  await assert.rejects(run('bad-snapshot'), /digest mismatch/);
  await assert.rejects(root('bad-config'), { code: 'ENOENT' });
  await assert.rejects(root('bad-snapshot'), { code: 'ENOENT' });
});

test('Antigravity rejects unexpected success and uncorroborated review events', async (t) => {
  const { run } = await reviewFixture(t);
  await assert.rejects(run('unsolicited'), /completed an unauthorized tool/);
  await assert.rejects(run('denied-success'), /completed an unauthorized tool/);
  await assert.rejects(run('missing-receipt'), /lacks a review server receipt/);
  await assert.rejects(run('missing-hook-receipt'), /lacks a pre-execution guard receipt/);
  await assert.rejects(run('missing-guard'), /guard did not start/);
  assert.deepEqual((await run('guard-denial')).evidence.denied, [{ kind: 'execute' }]);
});

test('Antigravity review cleans up on timeout and cancellation', async (t) => {
  const { run, root } = await reviewFixture(t);
  await assert.rejects(run('timeout', { timeoutMs: 1_500 }), /response deadline/);
  await assert.rejects(fs.stat(await root('timeout')), { code: 'ENOENT' });

  const abort = new AbortController();
  const pending = assert.rejects(run('timeout', { signal: abort.signal }), /cancelled/);
  // Wait for the fake ACP process to confirm its isolated directory exists.
  const workspace = await root('timeout');
  for (let attempt = 0; attempt < 100 && await root('timeout') === workspace; attempt++) await delay(20);
  const cancelledDir = await root('timeout');
  abort.abort();
  await pending;
  assert.notEqual(cancelledDir, workspace);
  await assert.rejects(fs.stat(cancelledDir), { code: 'ENOENT' });
});
