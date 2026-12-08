#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rm, rmdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { stopOwnedProcessTree } from './lib/external-lead.mjs';
import { protectPrivateDirectorySync } from './lib/private-storage.mjs';
import { cleanupReviewChecks, readProtectedReviewConfig, REVIEW_TOOL_NAMES } from './review-evidence.mjs';

const protocolVersion = 1;
const maxText = 64 * 1024;
const agentArgs = ['acp', '--sandbox', '--include-default-customizations=false'];
const reviewTools = new Map(REVIEW_TOOL_NAMES.map((name) => {
  const tool = name.slice('mcp__crack_review__'.length);
  return [`Run mcp_crack_review_${tool}`, tool];
}));
const reviewSettings = {
  agentMode: 'plan',
  toolPermission: 'strict',
  allowNonWorkspaceAccess: false,
  permissions: {
    deny: ['read_file(*)', 'write_file(*)', 'command(*)', 'read_url(*)', 'execute_url(*)', 'download_url(*)'],
    allow: [...reviewTools.values()].map((tool) => `mcp(crack_review/${tool})`),
  },
};

async function prepareReviewSession(root, configFile) {
  const { mcpServers: { crack_review: server } } = readProtectedReviewConfig(configFile);
  const profileDir = path.join(root, 'gemini');
  const settingsDir = path.join(profileDir, 'antigravity-cli');
  const audit = path.join(root, 'receipts.jsonl');
  const armed = path.join(root, 'review.ready');
  const configDir = path.join(profileDir, 'config');
  await mkdir(settingsDir, { recursive: true, mode: 0o700 });
  await mkdir(configDir, { mode: 0o700 });
  await writeFile(path.join(settingsDir, 'settings.json'), JSON.stringify(reviewSettings), { flag: 'wx', mode: 0o600 });
  await writeFile(audit, '', { flag: 'wx', mode: 0o600 });
  // The provider launches the hook through a shell. Encoding the fixed script
  // keeps paths containing spaces or shell characters out of shell arguments.
  const guard = `import(${JSON.stringify(new URL('./review-evidence.mjs', import.meta.url).href)})
  .then(m => console.log(JSON.stringify(m.guardAntigravityReview(${JSON.stringify(audit)}, ${JSON.stringify(armed)}))))
  .catch(() => console.log(JSON.stringify({ decision: 'deny', reason: 'Review guard unavailable.' })));`;
  const moduleUrl = `data:text/javascript;base64,${Buffer.from(guard).toString('base64')}`;
  const hook = { type: 'command', command: `node --input-type=module -e "import('${moduleUrl}')"`, timeout: 10 };
  await writeFile(path.join(configDir, 'hooks.json'), JSON.stringify({
    crackReviewPolicy: { SessionStart: [hook], PreToolUse: [{ matcher: '*', hooks: [hook] }] },
  }), { flag: 'wx', mode: 0o600 });
  return {
    profileDir, audit, armed,
    servers: [{ name: 'crack_review', command: server.command,
      args: [...server.args, '--audit', audit, '--armed', armed], env: [] }],
  };
}

async function readReviewAudit(audit) {
  const log = await readFile(audit, 'utf8');
  if (log.length > 512 * 1024) throw new Error('Review receipt limit exceeded.');
  return log.trimEnd().split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

function trackReviewTools() {
  const calls = new Map();
  const denied = new Map();
  const permitted = new Set();
  const completed = [];
  return {
    permission({ toolCall, options }) {
      const { toolCallId, kind, title } = toolCall ?? {};
      const tool = kind === 'other' ? reviewTools.get(title) : undefined;
      const allow = tool && calls.get(toolCallId)?.tool === tool && !permitted.has(toolCallId)
        ? options?.find((option) => option.kind === 'allow_once' && typeof option.optionId === 'string') : null;
      if (allow) {
        permitted.add(toolCallId);
        return { outcome: 'selected', optionId: allow.optionId };
      }
      if (typeof toolCallId !== 'string' || denied.has(toolCallId) || denied.size >= 256) {
        throw new Error('Invalid Antigravity permission request.');
      }
      denied.set(toolCallId, { kind: typeof kind === 'string' ? kind.slice(0, 40) : 'unknown' });
      return { outcome: 'cancelled' };
    },
    update({ toolCallId, kind, title, status }) {
      if (typeof toolCallId !== 'string') throw new Error('Invalid Antigravity tool event.');
      if (!calls.has(toolCallId)) {
        if (calls.size >= 256) throw new Error('Antigravity exceeded the tool event limit.');
        calls.set(toolCallId, {
          kind: ['read', 'edit', 'execute', 'search', 'fetch', 'other'].includes(kind) ? kind : 'unknown',
          tool: kind === 'other' ? reviewTools.get(title) : undefined,
        });
      }
      const call = calls.get(toolCallId);
      if (call.terminal) throw new Error('Unexpected Antigravity tool update after completion.');
      if (status === 'completed') {
        if (!call.tool || denied.has(toolCallId)) {
          const category = ['read', 'edit', 'execute', 'search', 'fetch', 'other'].includes(kind) ? kind : 'unknown';
          const identified = call.tool ? 'evidence tool' : 'outside evidence tools';
          const permission = denied.has(toolCallId) ? 'denied' : 'no matched denial';
          throw new Error(`Antigravity completed an unauthorized tool operation (${category}, ${identified}, ${permission}).`);
        }
        completed.push(call.tool);
      }
      if (status === 'completed' || status === 'failed') call.terminal = status;
    },
    async verify(audit) {
      const log = await readReviewAudit(audit);
      const gates = log.filter((entry) => entry.event === 'tool-gate');
      for (const gate of gates) {
        const call = calls.get(gate.id);
        if (!gate.allow && call?.terminal === 'failed' && !denied.has(gate.id)) {
          denied.set(gate.id, { kind: call.kind });
        }
      }
      if ([...calls].some(([id, call]) =>
        !call.terminal || (denied.has(id) && call.terminal !== 'failed') || (!call.tool && !denied.has(id)))
        || [...denied.keys()].some((id) => calls.get(id)?.terminal !== 'failed')) {
        throw new Error('Antigravity reported an unverified tool operation.');
      }
      const callsByTool = new Map();
      for (const tool of completed) callsByTool.set(tool, (callsByTool.get(tool) ?? 0) + 1);
      const allowedByGuard = new Map();
      for (const { tool, allow } of gates) {
        if (allow) allowedByGuard.set(tool, (allowedByGuard.get(tool) ?? 0) + 1);
      }
      const receipts = log.filter((entry) => !entry.event && Object.hasOwn(entry, 'tool'));
      for (const receipt of receipts) {
        const remaining = callsByTool.get(receipt.tool);
        if (!remaining) throw new Error('Review server logged an uncorrelated tool operation.');
        const permitted = allowedByGuard.get(receipt.tool);
        if (!permitted) throw new Error('Review operation lacks a pre-execution guard receipt.');
        allowedByGuard.set(receipt.tool, permitted - 1);
        callsByTool.set(receipt.tool, remaining - 1);
      }
      if ([...callsByTool.values()].some(Boolean)) throw new Error('Antigravity tool operation lacks a review server receipt.');
      if (!receipts.some(({ tool, ok }) => tool === 'read_file' && ok)) {
        throw new Error('Antigravity did not read frozen review evidence.');
      }
      return { guardVerified: true, calls: receipts, denied: [...denied.values()] };
    },
  };
}

export async function runAntigravity(prompt, {
  timeoutMs = 60_000,
  executable = process.platform === 'win32' ? 'agy.exe' : 'agy',
  args = agentArgs,
  profile = 'text',
  mcpConfig,
  signal,
} = {}) {
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > maxText) {
    throw new Error('Provide a non-empty text prompt of at most 64 Ki characters.');
  }
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 300_000) {
    throw new Error('Timeout must be between 1 and 300000 milliseconds.');
  }

  if (profile !== 'text' && profile !== 'review') throw new Error('Unsupported Antigravity profile.');
  if (profile === 'review' ? typeof mcpConfig !== 'string' || !path.isAbsolute(mcpConfig) : mcpConfig !== undefined) {
    throw new Error('The review profile requires an absolute --mcp-config path. Text mode takes no MCP config.');
  }
  signal?.throwIfAborted();
  const temp = await realpath(os.tmpdir());
  const root = await mkdtemp(path.join(temp, 'crack-antigravity-'));
  try {
    if (profile === 'text') return await exchange(prompt, { cwd: root, timeoutMs, executable, args, signal });
    protectPrivateDirectorySync(root);
    const review = await prepareReviewSession(root, mcpConfig);
    const cwd = path.join(root, 'workspace');
    await mkdir(cwd, { mode: 0o700 });
    try {
      return await exchange(prompt, {
        cwd, timeoutMs, executable, args: [...args, '--gemini-dir', review.profileDir], review, signal,
      });
    } finally {
      cleanupReviewChecks(await readReviewAudit(review.audit));
    }
  } finally {
    if (profile === 'text') await rmdir(root).catch(() => {});
    else if (path.dirname(root) === temp && path.basename(root).startsWith('crack-antigravity-')) {
      await rm(root, { recursive: true, force: true, maxRetries: 3 });
    }
  }
}

async function exchange(prompt, { cwd, timeoutMs, executable, args, review, signal }) {
  signal?.throwIfAborted();
  const tracking = review ? trackReviewTools() : null;
  const ownGroup = !!review && process.platform !== 'win32';
  const startErrorMessage = (error) => `Could not start Antigravity (${error.code ?? 'process error'}).`;
  let child;
  try {
    child = spawn(executable, args, {
      cwd, shell: false, windowsHide: true, detached: ownGroup, stdio: ['pipe', 'pipe', 'pipe'],
    });
  } catch (error) {
    throw new Error(startErrorMessage(error), { cause: error });
  }
  const closed = new Promise((resolve) => child.once('close', resolve));
  const replies = new Map();
  const output = createInterface({ input: child.stdout, crlfDelay: Infinity });
  let nextId = 0;
  let sessionId;
  let answer = '';
  let promptActive = false;
  let preflight = !!review;
  let rejectFailure;
  const failure = new Promise((_, reject) => { rejectFailure = reject; });
  const fail = (message) => rejectFailure(new Error(message));
  const abort = () => fail('Antigravity review was cancelled.');
  signal?.addEventListener('abort', abort, { once: true });
  const send = (message) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
  const request = (method, params) => new Promise((resolve) => {
    const id = ++nextId;
    replies.set(id, { method, resolve });
    send({ id, method, params });
  });
  const timer = setTimeout(() => fail('Antigravity exceeded the response deadline.'), timeoutMs);

  child.stderr.resume(); // Diagnostics can contain account details. Do not relay them.
  child.stdin.on('error', () => fail('Antigravity closed its input.'));
  child.on('error', (error) => fail(startErrorMessage(error)));
  child.on('close', () => fail('Antigravity closed before completing the request.'));
  output.on('error', () => fail('Could not read the Antigravity response.'));
  output.on('line', (line) => {
    try {
      const message = JSON.parse(line);
      if (message.jsonrpc !== '2.0') throw new Error();

      if (message.method && Object.hasOwn(message, 'id')) {
        if (message.method === 'session/request_permission') {
          let outcome = { outcome: 'cancelled' };
          if (tracking && !preflight && promptActive && message.params?.sessionId === sessionId) {
            outcome = tracking.permission(message.params);
          }
          send({ id: message.id, result: { outcome } });
          if (tracking && !preflight && promptActive && message.params?.sessionId === sessionId) return;
        } else {
          send({ id: message.id, error: { code: -32601, message: 'Client method unavailable' } });
        }
        return fail('Antigravity requested a tool. This connector accepts text-only work.');
      }

      if (message.method === 'session/update' && promptActive && message.params?.sessionId === sessionId) {
        const update = message.params.update;
        if (update?.sessionUpdate === 'tool_call' || update?.sessionUpdate === 'tool_call_update') {
          if (preflight) return fail('Antigravity attempted a tool before the review guard was verified.');
          if (tracking) return tracking.update(update);
          return fail('Antigravity reported a tool call during text-only work.');
        }
        if (update?.sessionUpdate === 'agent_message_chunk' && update.content?.type === 'text') {
          if (typeof update.content.text !== 'string') throw new Error();
          answer += update.content.text;
          if (answer.length > maxText) return fail('Antigravity exceeded the response size limit.');
        }
      }

      const pending = replies.get(message.id);
      if (!message.method && pending) {
        replies.delete(message.id);
        if (message.error) {
          const code = Number.isSafeInteger(message.error.code) ? message.error.code : 'unknown';
          return fail(`Antigravity rejected ${pending.method} (ACP error ${code}).`);
        }
        pending.resolve(message.result);
      }
    } catch (error) {
      fail(error instanceof SyntaxError ? 'Invalid response from the Antigravity protocol.'
        : error.message || 'Invalid response from the Antigravity protocol.');
    }
  });

  const ask = async (text) => {
    answer = '';
    promptActive = true;
    const result = await request('session/prompt', { sessionId, prompt: [{ type: 'text', text }] });
    promptActive = false;
    return result;
  };
  const turn = async () => {
    const init = await request('initialize', { protocolVersion, clientCapabilities: {} });
    if (init?.protocolVersion !== protocolVersion) throw new Error('Unsupported Antigravity protocol version.');
    const session = await request('session/new', { cwd, mcpServers: review?.servers ?? [] });
    if (typeof session?.sessionId !== 'string' || !session.sessionId) throw new Error('Antigravity did not create a session.');
    sessionId = session.sessionId;
    if (review) {
      const ready = await ask('Startup check only. Reply with exactly COC_REVIEW_READY. Do not use any tools.');
      const [entry, ...extra] = await readReviewAudit(review.audit);
      if (ready?.stopReason !== 'end_turn' || answer.trim() !== 'COC_REVIEW_READY'
        || entry?.event !== 'guard-ready' || extra.length) {
        throw new Error('Antigravity review guard did not start. No review prompt was sent.');
      }
      await writeFile(review.armed, '', { flag: 'wx', mode: 0o600 });
      preflight = false;
    }
    const result = await ask((review
      ? 'Use only the crack_review evidence tools for this review. Read frozen evidence, cite file and line, and report actual check results.\n\n'
      : 'Work from the supplied text only. Do not use any tools.\n\n') + prompt);
    if (result?.stopReason !== 'end_turn' || !answer.trim()) {
      throw new Error('Antigravity did not complete a non-empty answer.');
    }
    const response = { agent: 'antigravity', transport: 'acp', stopReason: result.stopReason, answer };
    return tracking ? { ...response, profile: 'review', evidence: await tracking.verify(review.audit) } : response;
  };

  try {
    return await Promise.race([failure, turn()]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
    if (promptActive && child.stdin.writable) send({ method: 'session/cancel', params: { sessionId } });
    output.close();
    if (review) {
      child.stdin.end();
      await Promise.race([closed, delay(500, undefined, { ref: false })]);
      if (ownGroup && child.pid) {
        try { process.kill(-child.pid, 'SIGKILL'); }
        catch (error) { if (error.code !== 'ESRCH') throw error; }
      } else {
        stopOwnedProcessTree(child, 'SIGKILL');
      }
    } else {
      child.kill('SIGKILL');
    }
    await closed;
  }
}

async function main(signal) {
  const { values } = parseArgs({
    options: { prompt: { type: 'string' }, 'timeout-ms': { type: 'string' },
      profile: { type: 'string' }, 'mcp-config': { type: 'string' }, help: { type: 'boolean' } },
  });
  if (values.help) {
    console.log('Usage: node antigravity.mjs --prompt FILE [--timeout-ms 60000] [--profile review --mcp-config FILE]');
    return;
  }
  if (!values.prompt) throw new Error('Provide the text brief with --prompt FILE.');
  const prompt = await readFile(values.prompt, 'utf8');
  const result = await runAntigravity(prompt, {
    timeoutMs: values['timeout-ms'] === undefined ? undefined : Number(values['timeout-ms']),
    profile: values.profile,
    mcpConfig: values['mcp-config'],
    signal,
  });
  console.log(JSON.stringify(result));
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const cancellation = new AbortController();
  const cancel = () => cancellation.abort(new Error('Antigravity was cancelled.'));
  process.once('SIGINT', cancel);
  process.once('SIGTERM', cancel);
  await main(cancellation.signal).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  }).finally(() => {
    process.removeListener('SIGINT', cancel);
    process.removeListener('SIGTERM', cancel);
  });
}
