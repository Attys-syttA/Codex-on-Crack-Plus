import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const windows = process.platform === 'win32';
const knownSkips = windows
  ? ['POSIX private storage verification requires a plain storage entry']
  : [
      'Windows junctions are reported as symbolic links and resolve to the original directory',
      'Windows existing explicit broad file grants are rejected then removed before append',
      'Windows private storage setup fails closed when ACL tooling is unavailable',
    ];
const root = process.cwd();
const env = process.env;
const openedAt = performance.now();
const tempRoot = env.RUNNER_TEMP || os.tmpdir();
const scratch = fs.mkdtempSync(path.join(tempRoot, 'coc-ci-node-'));
const diagnostics = path.join(tempRoot, 'coc-node-diagnostics');
const mcpFile = 'panel/test/mcp.test.mjs';
const captureLimit = 32 * 1024 * 1024;

function testPatterns() {
  const script = JSON.parse(fs.readFileSync('package.json', 'utf8')).scripts.test;
  const [runner, option, ...files] = script.split(' ');
  if (runner !== 'node' || option !== '--test' || !files.length ||
      files.some(file => !/^(?:[a-zA-Z0-9._-]+\/)+[a-zA-Z0-9_*-]+\.test\.mjs$/.test(file))) {
    throw new Error('The CI runner needs an updated mapping for the package test script.');
  }
  return files;
}

function readTestFiles(patterns) {
  return new Map(fs.globSync(patterns).map(file => [
    file.split(path.sep).join('/'), fs.readFileSync(file, 'utf8'),
  ]));
}

function stableTitle(value, sources) {
  if (!value || value.length > 200 || /[\u0000-\u001f\u007f]/.test(value)) return null;
  for (const [file, text] of sources) {
    // Match checkout text rather than output that can include user data.
    // The source/bundle expansion is the MCP suite's fixed test matrix.
    if (["'", '"', String.fromCharCode(96)].some(quote => text.includes(quote + value + quote))) {
      return { title: value, file };
    }
    const variant = /^MCP (source|bundle): (.+)$/.exec(value);
    if (file === mcpFile && variant && text.includes(
      String.fromCharCode(96) + 'MCP ' + '$' + '{label}: ' + variant[2] + String.fromCharCode(96)
    )) return { title: value, file };
  }
  return null;
}

function failureInfo(block, sources, name) {
  const type = /^  failureType: '(testCodeFailure|hookFailed|testTimeoutFailure|testAborted|cancelledByParent|subtestsFailed|testOtherFailure)'\r?$/m.exec(block)?.[1];
  const code = /^  code: '(ERR_ASSERTION|ERR_TEST_FAILURE|ERR_TEST_TIMEOUT|ERR_MODULE_NOT_FOUND|ERR_INVALID_ARG_TYPE|EACCES|EPERM|ENOENT|EPIPE|ETIMEDOUT)'\r?$/m.exec(block)?.[1];
  const protocol = /^  error: 'MCP error (-3260[0-3]|-3200[0-9]):[^\r\n]*\r?$/m.exec(block)?.[1];
  const location = /^  location: '(.+):(\d+):(\d+)'\r?$/m.exec(block);
  const relative = location && path.relative(root, location[1]).split(path.sep).join('/');
  let detail = null;
  if (protocol) detail = protocol === '-32001' ? 'MCP request timed out' : 'MCP protocol error';
  else if (code === 'ERR_ASSERTION') detail = 'Assertion failed';
  else if (type === 'testTimeoutFailure') detail = 'Node test timed out';
  else if (/^  error: '(?:The operation was aborted|Test timeout)[^\r\n]*\r?$/m.test(block)) detail = 'Test was aborted';
  const identity = stableTitle(name, sources);
  return {
    ...(identity && { title: identity.title }),
    file: relative && sources.has(relative) ? relative : identity?.file ?? null,
    line: relative && sources.has(relative) ? Number(location[2]) : null,
    type: type ?? null,
    code: protocol ? Number(protocol) : code ?? null,
    detail,
  };
}

function summarize(tap, sources) {
  const counts = {};
  for (const name of ['tests', 'pass', 'fail', 'cancelled', 'skipped', 'todo']) {
    const matches = [...tap.matchAll(new RegExp('^# ' + name + ' (\\d+)\\r?$', 'gm'))];
    counts[name] = matches.length === 1 && Number.isSafeInteger(Number(matches[0][1]))
      ? Number(matches[0][1]) : null;
  }

  const rows = [...tap.matchAll(/^(not ok|ok) (\d+) - ([^\r\n]+)\r?$/gm)];
  const failures = [];
  for (const [index, row] of rows.entries()) {
    if (row[1] !== 'not ok') continue;
    const block = tap.slice(row.index + row[0].length, rows[index + 1]?.index ?? tap.length);
    // TAP's type, location and duration are on the top-level diagnostic record.
    const diagnostic = block.match(/\r?\n  ---\r?\n([\s\S]*?)\r?\n  \.\.\./)?.[1] ?? '';
    const ms = /^  duration_ms: (\d+(?:\.\d+)?)\r?$/m.exec(diagnostic)?.[1];
    if (failures.length < 40) failures.push({
      number: Number(row[2]), durationMs: ms === undefined ? null : Number(ms),
      ...failureInfo(diagnostic, sources, row[3].trimEnd()),
    });
  }
  const last = rows.at(-1);
  const lastTest = last && {
    number: Number(last[2]),
    result: last[1] === 'ok' ? 'ok' : 'not-ok',
    ...stableTitle(last[3].replace(/ +# SKIP(?: .*)?$/, '').trimEnd(), sources),
  };
  return {
    complete: Object.values(counts).every(value => value !== null),
    counts, failures, lastTest: lastTest ?? null, reportedTopLevel: rows.length,
  };
}

function preflight(report) {
  const source = path.join(scratch, 'target.txt');
  const targetDir = path.join(scratch, 'target-dir');
  fs.writeFileSync(source, '');
  fs.mkdirSync(targetDir);
  for (const [target, link, type] of [
    [source, 'file-link', 'file'], [targetDir, 'dir-link', 'dir'],
  ]) {
    const file = path.join(scratch, link);
    fs.symlinkSync(target, file, type);
    if (!fs.lstatSync(file).isSymbolicLink()) throw new Error('Native symlink check failed.');
  }
  console.log('Native file and directory symlinks verified.');
  report.stage = 'tools';
  for (const name of ['CODEX_BIN', 'COC_TEST_GITLEAKS']) {
    const file = env[name];
    if (!file || !path.isAbsolute(file) || !fs.statSync(file, { throwIfNoEntry: false })?.isFile()) {
      throw new Error('A verified test tool is missing.');
    }
  }
}

const report = {
  schemaVersion: 1, platform: process.platform, node: process.version,
  sha: /^[a-f0-9]{40}$/.test(env.GITHUB_SHA ?? '') ? env.GITHUB_SHA : null,
  runId: /^\d+$/.test(env.GITHUB_RUN_ID ?? '') ? env.GITHUB_RUN_ID : null,
  attempt: /^\d+$/.test(env.GITHUB_RUN_ATTEMPT ?? '') ? env.GITHUB_RUN_ATTEMPT : null,
  outcome: 'preflight-failed', stage: 'symlinks',
};

try {
  preflight(report);
  report.stage = 'test-inventory';
  report.outcome = 'runner-error';
  const files = testPatterns();
  const sources = readTestFiles(files);
  const codexHome = path.join(scratch, 'codex-home');
  fs.mkdirSync(codexHome);
  const childEnv = Object.fromEntries(Object.entries(env).filter(
    ([key]) => !['PATH', 'NODE_OPTIONS'].includes(key.toUpperCase())
  ));
  report.stage = 'test-process';
  const run = spawnSync(windows ? 'npm.cmd' : 'npm', ['test'], {
    encoding: 'utf8', shell: windows,
    env: {
      ...childEnv, CODEX_HOME: codexHome, COC_REQUIRE_NATIVE_SYMLINKS: '1',
      NODE_OPTIONS: '--test-reporter=tap',
      PATH: path.dirname(env.CODEX_BIN) + path.delimiter + (env.PATH ?? ''),
    },
    maxBuffer: captureLimit,
  });
  const tap = run.stdout ?? '';
  const stderr = run.stderr ?? '';
  fs.writeFileSync(path.join(scratch, 'raw.tap'), tap, { mode: 0o600 });
  fs.writeFileSync(path.join(scratch, 'stderr.log'), stderr, { mode: 0o600 });
  const result = summarize(tap, sources);
  const count = result.counts;
  const actual = Array.from(tap.matchAll(/^ *ok \d+ - (.+?) +# SKIP(?: .*)?\r?$/gm), match => match[1]);
  const validSkips = JSON.stringify(actual.sort()) === JSON.stringify([...knownSkips].sort());
  const processError = run.error?.code;
  const processOutcome = processError === 'ETIMEDOUT' ? 'timeout' :
    processError === 'ENOBUFS' ? 'buffer-limit' : run.error ? 'spawn-error' : null;
  if (!processOutcome && !run.signal) report.stage = 'tap-validation';
  report.outcome = processOutcome ?? (
    run.signal ? 'signal' :
    !result.complete ? 'incomplete-tap' :
    run.status !== 0 || count.fail !== 0 || count.cancelled !== 0 || count.todo !== 0 ? 'test-failure' :
    count.pass <= 0 || count.tests !== count.pass + count.skipped ||
      count.skipped !== knownSkips.length || !validSkips ? 'invalid-totals-or-skips' : 'passed'
  );
  Object.assign(report, result, {
    exit: run.status, signal: run.signal, stderrBytes: Buffer.byteLength(stderr),
    processError: /^(ETIMEDOUT|ENOBUFS|ENOENT|EPERM|EACCES|EINVAL)$/.test(processError)
      ? processError : null,
  });
  if (report.outcome === 'passed') for (const name of knownSkips) console.log('Platform skip: ' + name);
} catch {
  // Raw errors can carry absolute paths, test values or the runner environment.
  // Never send them to GitHub logs or the diagnostics artifact.
} finally {
  report.elapsedMs = Math.round(performance.now() - openedAt);
  fs.mkdirSync(diagnostics, { recursive: true });
  const bytes = JSON.stringify(report, null, 2) + '\n';
  fs.writeFileSync(path.join(diagnostics, 'full.json'), bytes);
  console.log('Node tests: ' + report.outcome + ' ' + JSON.stringify(report.counts ?? {}));
  console.log('Node diagnostics SHA-256: ' + createHash('sha256').update(bytes).digest('hex'));
}
if (report.outcome !== 'passed') process.exitCode = 1;
