import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  dockerCheckArgs, prepareReview, readProtectedReviewConfig, REVIEW_TOOL_NAMES,
} from '../plugins/codex-on-crack/skills/crack/scripts/review-evidence.mjs';
import { buildLeadArgs, EXTERNAL_LEAD_MODEL } from '../plugins/codex-on-crack/skills/crack/scripts/lib/external-lead.mjs';

const script = fileURLToPath(new URL('../plugins/codex-on-crack/skills/crack/scripts/review-evidence.mjs', import.meta.url));

function fixture(t, changes = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crack-review-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'input'));
  fs.writeFileSync(path.join(dir, 'input', 'source.txt'), 'original\nsecond\n');
  const spec = path.join(dir, 'spec.json');
  fs.writeFileSync(spec, JSON.stringify({ evidenceRoot: 'input', files: ['source.txt'], ...changes }));
  return { dir, spec, out: path.join(dir, 'out') };
}

function talk(prepared, requests) {
  return spawnSync(process.execPath, [script, 'serve', '--snapshot', prepared.snapshot, '--sha256', prepared.sha256], {
    encoding: 'utf8',
    input: requests.map(([method, params], id) => JSON.stringify({ jsonrpc: '2.0', id, method, params })).join('\n') + '\n',
  });
}

test('review serves frozen line-numbered evidence and rejects unlisted paths and checks', (t) => {
  const f = fixture(t);
  const prepared = prepareReview(f.spec, f.out);
  fs.writeFileSync(path.join(f.dir, 'input', 'source.txt'), 'changed after preparation');
  const response = talk(prepared, [
    ['tools/list', {}],
    ['tools/call', { name: 'read_file', arguments: { file: 'source.txt', start: 2, count: 1 } }],
    ['tools/call', { name: 'read_file', arguments: { file: '../private.txt' } }],
    ['tools/call', { name: 'run_check', arguments: { id: 'other', argv: ['anything'] } }],
  ]);
  assert.equal(response.status, 0, response.stderr);
  const messages = response.stdout.trim().split('\n').map(JSON.parse);
  assert.equal(messages[0].result.tools.length, 4);
  assert.equal(JSON.parse(messages[1].result.content[0].text).text, '2: second');
  assert.equal(messages[2].result.isError, true);
  assert.equal(messages[3].result.isError, true);
});

test('review rejects changed snapshots and never overwrites a prepared output', (t) => {
  const f = fixture(t);
  const prepared = prepareReview(f.spec, f.out);
  assert.throws(() => prepareReview(f.spec, f.out), /EEXIST/);
  fs.appendFileSync(prepared.snapshot, ' ');
  assert.notEqual(talk(prepared, []).status, 0);
  assert.throws(() => readProtectedReviewConfig(prepared.mcpConfig), /digest mismatch/);
});

test('review rejects path escapes and checks detached from the frozen files', (t) => {
  const escaped = fixture(t, { files: ['../private.txt'] });
  assert.throws(() => prepareReview(escaped.spec, escaped.out), /Invalid review path/);
  const detached = fixture(t, { checks: [{ id: 'test', image: 'node:24', inputDir: 'input',
    argv: ['node', '--test'], verifyFiles: ['missing.txt'] }] });
  assert.throws(() => prepareReview(detached.spec, detached.out), /outside the evidence bundle/);
});

test('review profile allows exactly the prepared MCP and disables every built-in tool', (t) => {
  const f = fixture(t);
  const prepared = prepareReview(f.spec, f.out);
  const config = readProtectedReviewConfig(prepared.mcpConfig);
  assert.deepEqual(Object.keys(config.mcpServers), ['crack_review']);
  const args = buildLeadArgs({ model: EXTERNAL_LEAD_MODEL, toolProfile: 'review',
    mcpConfig: prepared.mcpConfig, mcpAllowedTools: REVIEW_TOOL_NAMES });
  assert.equal(args[args.indexOf('--tools') + 1], '');
  assert.equal(args[args.indexOf('--allowedTools') + 1], REVIEW_TOOL_NAMES.join(','));
  assert.throws(() => buildLeadArgs({ model: EXTERNAL_LEAD_MODEL, toolProfile: 'review' }), /prepared review MCP/);
  config.mcpServers.crack_review.command = 'other-process';
  fs.writeFileSync(prepared.mcpConfig, JSON.stringify(config));
  assert.throws(() => readProtectedReviewConfig(prepared.mcpConfig), /configuration produced/);
});

test('checks use a read-only mount, disposable writable storage and no network or pull', (t) => {
  const f = fixture(t, { checks: [{ id: 'test', image: 'node:24', inputDir: 'input',
    argv: ['node', '--test'], verifyFiles: ['source.txt'] }] });
  const prepared = prepareReview(f.spec, f.out);
  const { checks } = JSON.parse(fs.readFileSync(prepared.snapshot, 'utf8'));
  const args = dockerCheckArgs(checks[0], 'synthetic-check');
  assert.equal(args[args.indexOf('--mount') + 1].endsWith('target=/input,readonly,bind-recursive=disabled'), true);
  assert.equal(args[args.indexOf('--network') + 1], 'none');
  assert.equal(args[args.indexOf('--pull') + 1], 'never');
  assert.ok(args.includes('--read-only'));
  assert.ok(args.includes('/work:rw,nosuid,nodev'));
  assert.deepEqual(args.slice(-5), ['1', checks[0].verified[0].sha256, 'source.txt', 'node', '--test']);
});

test('only an explicitly approved Node check accepts bounded reviewer source', (t) => {
  const checks = [
    { id: 'authored', kind: 'node-test', image: 'node:24', inputDir: 'input', verifyFiles: ['source.txt'] },
    { id: 'fixed', image: 'node:24', inputDir: 'input', argv: ['node', '--test'], verifyFiles: ['source.txt'] },
  ];
  const invalid = fixture(t, { checks: [{ ...checks[0], argv: ['arbitrary-command'] }] });
  assert.throws(() => prepareReview(invalid.spec, invalid.out), /cannot choose its command/);
  const f = fixture(t, { checks });
  const prepared = prepareReview(f.spec, f.out);
  const snapshot = JSON.parse(fs.readFileSync(prepared.snapshot, 'utf8'));
  const args = dockerCheckArgs(snapshot.checks[0], 'synthetic-check');
  assert.ok(args.includes('--interactive'));
  assert.match(args[args.indexOf('-c') + 1], /cat > "\$testfile"[\s\S]+exec node --test "\$testfile"/);
  const response = talk(prepared, [
    ['tools/call', { name: 'list_checks', arguments: {} }],
    ['tools/call', { name: 'run_check', arguments: { id: 'authored' } }],
    ['tools/call', { name: 'run_check', arguments: { id: 'authored', source: 'é'.repeat(9000) } }],
    ['tools/call', { name: 'run_check', arguments: { id: 'fixed', source: 'throw new Error()' } }],
  ]);
  assert.equal(response.status, 0, response.stderr);
  const messages = response.stdout.trim().split('\n').map(JSON.parse);
  assert.equal(JSON.parse(messages[0].result.content[0].text)[0].kind, 'node-test');
  assert.ok(messages.slice(1).every(({ result }) => result.isError));
});
