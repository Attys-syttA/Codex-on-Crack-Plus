#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const SCRIPT = fileURLToPath(import.meta.url);
const MAX_FILE_BYTES = 512 * 1024;
const MAX_TOTAL_BYTES = 4 * 1024 * 1024;
const MAX_RESPONSE_BYTES = 60 * 1024;
const MAX_SOURCE_BYTES = 16 * 1024;
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const empty = { type: 'object', additionalProperties: false };
const TOOLS = [
  { name: 'list_files', description: 'List the frozen review files and their SHA-256 digests.', inputSchema: empty },
  { name: 'read_file', description: 'Read numbered lines from a frozen review file.',
    inputSchema: { ...empty, properties: {
      file: { type: 'string' }, start: { type: 'integer', minimum: 1 }, count: { type: 'integer', minimum: 1, maximum: 200 },
    }, required: ['file'] } },
  { name: 'list_checks', description: 'List the checks preapproved by the host.', inputSchema: empty },
  { name: 'run_check', description: 'Run a preapproved check. Supply source only for an approved node-test check.',
    inputSchema: { ...empty, properties: {
      id: { type: 'string' }, source: { type: 'string', maxLength: MAX_SOURCE_BYTES },
    }, required: ['id'] } },
];
export const REVIEW_TOOL_NAMES = Object.freeze(TOOLS.map(({ name }) => `mcp__crack_review__${name}`));

export function guardAntigravityReview(audit, armed) {
  const deny = { decision: 'deny', reason: 'Only the approved review evidence tools are available.' };
  try {
    const input = JSON.parse(fs.readFileSync(0, 'utf8'));
    if (input.hookEventName === 'SessionStart') {
      fs.appendFileSync(audit, JSON.stringify({ event: 'guard-ready' }) + '\n');
      return {};
    }
    if (input.hookEventName !== 'PreToolUse') return deny;
    const { id, name } = input.toolCall ?? {};
    const tool = TOOLS.find((entry) => name === `mcp_crack_review_${entry.name}`)?.name ?? null;
    const allow = !!tool && fs.existsSync(armed);
    fs.appendFileSync(audit, JSON.stringify({
      event: 'tool-gate', id: typeof id === 'string' ? id : null, tool, allow,
    }) + '\n');
    return allow ? { decision: 'allow' } : deny;
  } catch {
    return deny;
  }
}

function assertKeys(value, permitted) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).some((key) => !permitted.includes(key))) throw new Error('Invalid review object');
}

function relativeParts(value) {
  if (typeof value !== 'string' || value.length > 512 || /[\\:\x00-\x1f]/u.test(value)) throw new Error('Invalid review path');
  const parts = value.split('/');
  if (parts.some((part) => !part || part === '.' || part === '..')) throw new Error('Invalid review path');
  return parts;
}

function realDirectory(base, value) {
  if (typeof value !== 'string' || !value) throw new Error('Expected review directory');
  const result = fs.realpathSync(path.resolve(base, value));
  if (!fs.statSync(result).isDirectory()) throw new Error('Expected review directory');
  return result;
}

function readEvidence(root, file) {
  let current = root;
  for (const part of relativeParts(file)) {
    current = path.join(current, part);
    if (fs.lstatSync(current).isSymbolicLink()) throw new Error(`Symbolic link in review path: ${file}`);
  }
  const stat = fs.lstatSync(current);
  if (!stat.isFile() || stat.size > MAX_FILE_BYTES) throw new Error(`Invalid or oversized review file: ${file}`);
  const bytes = fs.readFileSync(current);
  if (bytes.length > MAX_FILE_BYTES) throw new Error(`Oversized review file: ${file}`);
  return { bytes, text: new TextDecoder('utf-8', { fatal: true }).decode(bytes) };
}

function normalizeCheck(check, base, files) {
  assertKeys(check, ['id', 'image', 'inputDir', 'cwd', 'argv', 'kind', 'timeoutMs', 'verifyFiles']);
  const { id, image, argv, kind = 'fixed', verifyFiles, cwd = '.', timeoutMs = 120_000 } = check;
  if (typeof id !== 'string' || !/^[a-z][a-z0-9_-]{0,47}$/.test(id)) throw new Error('Invalid check id');
  if (typeof image !== 'string' || !/^[a-z0-9][a-z0-9./:_@-]{0,239}$/i.test(image)) throw new Error('Invalid container image');
  if (kind === 'node-test') {
    if (argv !== undefined) throw new Error('An authored check cannot choose its command');
  } else if (kind !== 'fixed' || !Array.isArray(argv) || argv.length < 1 || argv.length > 100
    || argv.some((entry) => typeof entry !== 'string' || entry.length > 4096 || entry.includes('\0'))
    || !argv[0] || argv[0].startsWith('-')) throw new Error('Invalid check argument list');
  if (cwd !== '.') relativeParts(cwd);
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 600_000) throw new Error('Invalid check timeout');
  const inputDir = realDirectory(base, check.inputDir);
  if (inputDir === path.parse(inputDir).root || /[,\r\n]/.test(inputDir)) throw new Error('Invalid container input directory');
  if (!Array.isArray(verifyFiles) || verifyFiles.length === 0 || new Set(verifyFiles).size !== verifyFiles.length) {
    throw new Error('A check must name the frozen evidence files it verifies');
  }
  const verified = verifyFiles.map((name) => {
    const file = files.find((entry) => entry.file === name);
    if (!file) throw new Error('Check verification file is outside the evidence bundle');
    return { file: file.file, sha256: file.sha256 };
  });
  return { id, image, argv, kind, cwd, timeoutMs, inputDir, verified };
}

export function prepareReview(specFile, outDir) {
  const base = path.dirname(path.resolve(specFile));
  const spec = JSON.parse(fs.readFileSync(specFile, 'utf8'));
  assertKeys(spec, ['evidenceRoot', 'files', 'checks']);
  const evidenceRoot = realDirectory(base, spec.evidenceRoot);
  if (!Array.isArray(spec.files) || !spec.files.length || spec.files.length > 100
    || new Set(spec.files).size !== spec.files.length) throw new Error('Expected 1–100 unique review files');
  if (spec.checks !== undefined && (!Array.isArray(spec.checks) || spec.checks.length > 12)) throw new Error('Expected up to 12 checks');
  let total = 0;
  const files = spec.files.map((file) => {
    const { bytes, text } = readEvidence(evidenceRoot, file);
    total += bytes.length;
    if (total > MAX_TOTAL_BYTES || text.includes('\0')) throw new Error('Invalid or oversized evidence bundle');
    return { file, sha256: sha256(bytes), text };
  });
  const checks = (spec.checks ?? []).map((check) => normalizeCheck(check, base, files));
  if (new Set(checks.map(({ id }) => id)).size !== checks.length) throw new Error('Duplicate check id');
  const target = path.resolve(outDir);
  const snapshot = path.join(target, 'snapshot.json');
  const mcpConfig = path.join(target, 'mcp.json');
  const payload = JSON.stringify({ files, checks });
  const digest = sha256(payload);
  fs.mkdirSync(target, { mode: 0o700 });
  fs.writeFileSync(snapshot, payload, { flag: 'wx', mode: 0o600 });
  fs.writeFileSync(mcpConfig, JSON.stringify({
    mcpServers: { crack_review: { type: 'stdio', command: process.execPath, args: [SCRIPT, 'serve', '--snapshot', snapshot, '--sha256', digest] } },
  }, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  return { snapshot, sha256: digest, mcpConfig, allowedTools: REVIEW_TOOL_NAMES.join(',') };
}

export function readProtectedReviewConfig(configFile) {
  const config = JSON.parse(fs.readFileSync(configFile, 'utf8'));
  assertKeys(config, ['mcpServers']);
  assertKeys(config.mcpServers, ['crack_review']);
  const server = config.mcpServers.crack_review;
  assertKeys(server, ['type', 'command', 'args']);
  if (server.type !== 'stdio' || server.command !== process.execPath || !Array.isArray(server.args)
    || server.args.length !== 6 || server.args[0] !== SCRIPT || server.args[1] !== 'serve'
    || server.args[2] !== '--snapshot' || !path.isAbsolute(server.args[3])
    || server.args[4] !== '--sha256' || !/^[a-f0-9]{64}$/.test(server.args[5])) {
    throw new Error('The review profile requires a configuration produced by review-evidence.mjs prepare');
  }
  const [snapshot, digest] = [server.args[3], server.args[5]];
  readSnapshot(snapshot, digest);
  return config;
}

const COPY_AND_RUN = `set -eu
if [ -n "$(find /input -xdev \\( -type s -o -type b -o -type c -o -type p \\) -print -quit)" ]; then
  echo 'Unsupported special file in review input' >&2
  exit 65
fi
cp -a -- /input/. /work/
dir=$(realpath -- "/work/$1")
case "$dir" in /work|/work/*) ;; *) exit 66 ;; esac
remaining=$2
shift 2
while [ "$remaining" -gt 0 ]; do
  file=$(realpath -- "/work/$2")
  case "$file" in /work/*) ;; *) exit 66 ;; esac
  actual=$(sha256sum -- "$file")
  if [ "\${actual%% *}" != "$1" ]; then
    echo 'Check input differs from frozen review evidence' >&2
    exit 67
  fi
  remaining=$((remaining - 1))
  shift 2
done
cd "$dir"
exec "$@"`;

const COPY_AND_RUN_AUTHORED = COPY_AND_RUN.replace('exec "$@"', `testfile=$(mktemp --suffix=.cjs "$dir/.crack-review-test-XXXXXX")
cat > "$testfile"
exec node --test "$testfile"`);

export function dockerCheckArgs(check, containerName) {
  const authored = check.kind === 'node-test';
  return ['run', '--rm', '--name', containerName, '--pull', 'never', '--network', 'none',
    '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--pids-limit', '128',
    '--mount', `type=bind,source=${check.inputDir},target=/input,readonly,bind-recursive=disabled`,
    '--tmpfs', '/work:rw,nosuid,nodev', '--tmpfs', '/tmp:rw,nosuid,nodev',
    '--env', 'HOME=/tmp', '--env', 'GIT_OPTIONAL_LOCKS=0',
    ...(authored ? ['--interactive'] : []),
    '--entrypoint', '/bin/sh', check.image, '-c', authored ? COPY_AND_RUN_AUTHORED : COPY_AND_RUN, 'crack-review', check.cwd,
    String(check.verified.length), ...check.verified.flatMap(({ sha256: hash, file }) => [hash, file]), ...(check.argv ?? [])];
}

const dockerOptions = { encoding: 'utf8', windowsHide: true, timeout: 5000, maxBuffer: 64 * 1024 };

function localDocker(contextName) {
  const endpoint = spawnSync('docker', ['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}', contextName], dockerOptions);
  if (endpoint.error || endpoint.status !== 0 || !/^(?:unix:\/\/\/|npipe:\/\/\/\/\.\/pipe\/)/.test(endpoint.stdout.trim())) {
    throw new Error('Review checks require a local Docker socket or Windows named pipe');
  }
  return (args, options = dockerOptions) => spawnSync('docker', ['--context', contextName, ...args], options);
}

// Only the protected adapter supplies a run audit. Docker may keep a container
// after its client has been stopped, so recover names that have no finish record.
export function cleanupReviewChecks(events) {
  const pending = new Map();
  for (const { event, name, context } of events) {
    if (event === 'check-start') pending.set(name, context);
    if (event === 'check-finish') pending.delete(name);
  }
  for (const [name, context] of pending) {
    if (typeof name !== 'string' || !/^crack-review-[a-f0-9-]{36}$/.test(name)
      || typeof context !== 'string' || !/^[\w.-]+$/.test(context)) throw new Error('Invalid review container receipt.');
    const docker = localDocker(context);
    const result = docker(['rm', '-f', name]);
    if (result.error || (result.status !== 0 && !/no such container/i.test(result.stderr ?? ''))) {
      throw new Error('Could not confirm removal of the interrupted review container.');
    }
  }
}

function runCheck(check, record, source) {
  const name = `crack-review-${randomUUID()}`;
  const context = spawnSync('docker', ['context', 'show'], dockerOptions);
  if (context.error || context.status !== 0 || !context.stdout.trim()) throw new Error('No local Docker context');
  const contextName = context.stdout.trim();
  const docker = localDocker(contextName);
  record({ event: 'check-start', name, context: contextName });
  const result = docker(dockerCheckArgs(check, name), {
    input: source, encoding: 'utf8', timeout: check.timeoutMs, maxBuffer: 512 * 1024, windowsHide: true,
  });
  if (result.error) {
    // The local Docker client can time out before the daemon removes its own container.
    const removed = docker(['rm', '-f', name]);
    if (removed.status === 0 || /no such container/i.test(removed.stderr ?? '')) record({ event: 'check-finish', name });
    throw new Error(`Check failed to complete: ${result.error.code ?? 'unknown error'}`);
  }
  if (Number.isInteger(result.status)) record({ event: 'check-finish', name });
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;
  const bytes = Buffer.from(output);
  return { exitCode: result.status, truncated: bytes.length > MAX_RESPONSE_BYTES,
    ...(source !== undefined ? { sourceSha256: sha256(source) } : {}),
    output: bytes.subarray(Math.max(0, bytes.length - MAX_RESPONSE_BYTES)).toString('utf8') };
}

function readSnapshot(snapshot, digest) {
  const bytes = fs.readFileSync(snapshot);
  if (!/^[a-f0-9]{64}$/.test(digest ?? '') || sha256(bytes) !== digest) throw new Error('Review snapshot digest mismatch');
  return JSON.parse(bytes.toString('utf8'));
}

function reviewTools(snapshot, digest, record) {
  const { files, checks } = readSnapshot(snapshot, digest);
  const results = new Map();
  return (name, args) => {
    switch (name) {
      case 'list_files':
        assertKeys(args, []);
        return files.map(({ file, sha256: hash }) => ({ file, sha256: hash }));
      case 'list_checks':
        assertKeys(args, []);
        return checks.map(({ id, kind, argv }) => kind === 'node-test' ? { id, kind, maxSourceBytes: MAX_SOURCE_BYTES } : { id, argv });
      case 'read_file': {
        assertKeys(args, ['file', 'start', 'count']);
        const { file, start = 1, count = 150 } = args;
        const entry = files.find((item) => item.file === file);
        if (!entry || !Number.isInteger(start) || start < 1 || !Number.isInteger(count) || count < 1 || count > 200) {
          throw new Error('File or line range outside review scope');
        }
        const lines = entry.text.split(/\r?\n/);
        const numbered = lines.slice(start - 1, start - 1 + count).map((line, i) => `${start + i}: ${line}`).join('\n');
        const output = Buffer.from(numbered);
        return { file, lines: lines.length, truncated: output.length > MAX_RESPONSE_BYTES,
          text: output.subarray(0, MAX_RESPONSE_BYTES).toString('utf8') };
      }
      case 'run_check': {
        assertKeys(args, ['id', 'source']);
        const check = checks.find((item) => item.id === args.id);
        if (!check) throw new Error('Check not approved');
        const { source } = args;
        if (check.kind === 'node-test') {
          if (typeof source !== 'string' || !source.trim() || source.includes('\0') || Buffer.byteLength(source) > MAX_SOURCE_BYTES) {
            throw new Error('Provide valid Node test source within the approved size limit');
          }
          const previous = results.get(check.id);
          if (previous && previous.sourceSha256 !== sha256(source)) throw new Error('Check already used with different source');
        } else if (source !== undefined) throw new Error('This check only runs its approved fixed command');
        if (!results.has(check.id)) {
          try { results.set(check.id, runCheck(check, record, source)); }
          catch (error) {
            results.set(check.id, { error: error.message, ...(source !== undefined ? { sourceSha256: sha256(source) } : {}) });
          }
        }
        return results.get(check.id);
      }
      default: throw new Error('Unknown review tool');
    }
  };
}

async function serve(snapshot, digest, audit, armed) {
  const record = (receipt) => {
    if (audit) fs.appendFileSync(audit, JSON.stringify(receipt) + '\n', { flag: 'a', mode: 0o600 });
  };
  const call = reviewTools(snapshot, digest, record);
  const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const line of input) {
    let request;
    try { request = JSON.parse(line); } catch { continue; }
    if (!request || !Object.hasOwn(request, 'id')) continue;
    const response = { jsonrpc: '2.0', id: request.id };
    const params = request.params ?? {};
    if (request.method === 'initialize') response.result = { protocolVersion: params.protocolVersion ?? '2024-11-05',
      capabilities: { tools: {} }, serverInfo: { name: 'crack-review', version: '1' } };
    else if (request.method === 'tools/list') response.result = { tools: TOOLS };
    else if (request.method === 'ping') response.result = {};
    else if (request.method === 'tools/call') {
      const tool = TOOLS.find(({ name }) => name === params.name)?.name ?? null;
      let result;
      try {
        if (armed && !fs.existsSync(armed)) throw new Error('Review guard is not armed');
        result = call(params.name, params.arguments ?? {});
        response.result = { content: [{ type: 'text', text: JSON.stringify(result) }] };
      } catch (error) {
        response.result = { isError: true, content: [{ type: 'text', text: error.message }] };
      }
      record({
        tool,
        ok: !response.result.isError && !result?.error,
        ...(tool === 'read_file' && result ? { file: result.file } : {}),
        ...(tool === 'run_check' && result ? {
          check: params.arguments.id, exitCode: result.exitCode ?? null,
          ...(typeof result.output === 'string' ? { outputSha256: sha256(result.output) } : {}),
          ...(result.sourceSha256 ? { sourceSha256: result.sourceSha256, testSource: params.arguments.source } : {}),
        } : {}),
      });
    } else response.error = { code: -32601, message: 'Method not found' };
    process.stdout.write(JSON.stringify(response) + '\n');
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === SCRIPT) {
  try {
    const [mode, ...args] = process.argv.slice(2);
    if (mode === 'prepare') {
      const { values } = parseArgs({ args, options: { spec: { type: 'string' }, out: { type: 'string' } } });
      if (!values.spec || !values.out) throw new Error('prepare requires --spec and --out');
      console.log(JSON.stringify(prepareReview(values.spec, values.out)));
    } else if (mode === 'serve') {
      const { values } = parseArgs({ args, options: { snapshot: { type: 'string' }, sha256: { type: 'string' },
        audit: { type: 'string' }, armed: { type: 'string' } } });
      if ([values.audit, values.armed].some((file) => file && !path.isAbsolute(file))) {
        throw new Error('Review guard and audit paths must be absolute');
      }
      await serve(values.snapshot, values.sha256, values.audit, values.armed);
    } else throw new Error('Usage: review-evidence.mjs prepare --spec FILE --out NEW_DIR');
  } catch (error) {
    process.stderr.write(error.message + '\n');
    process.exitCode = 1;
  }
}
