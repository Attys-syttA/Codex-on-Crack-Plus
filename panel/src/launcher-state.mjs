import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { ensurePrivateDir, PanelError, readVerifiedSync, writeExclusiveSync } from './paths.mjs';

const SECRET = /^[0-9a-f]{64}$/;
const RECEIPT = 'browser-instance.json';
const windowsPowerShell = () => path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const TICKET_MS = 30_000;
const LIMIT = 16;
const makeSecret = () => crypto.randomBytes(32).toString('hex');
const hash = (value) => crypto.createHash('sha256').update(value).digest('hex');
const proof = (secret, purpose, nonce) => crypto.createHmac('sha256', secret).update(purpose + ':' + nonce).digest('hex');
const sameProof = (got, expected) => typeof got === 'string' && SECRET.test(got)
  && crypto.timingSafeEqual(Buffer.from(got, 'hex'), Buffer.from(expected, 'hex'));

export function createLauncherTickets(secret, clock = Date.now) {
  if (!SECRET.test(secret ?? '')) throw Error('A private launcher challenge is required.');
  const tickets = new Map();
  const challenges = new Map();
  const put = (table, key) => {
    const now = clock();
    for (const [value, expires] of table) if (expires <= now) table.delete(value);
    if (table.size >= LIMIT) table.delete(table.keys().next().value);
    table.set(key, now + TICKET_MS);
  };
  const consume = (table, key) => {
    const expires = table.get(key);
    table.delete(key);
    return expires !== undefined && expires > clock();
  };
  return {
    challenge(nonce) {
      if (typeof nonce !== 'string' || !SECRET.test(nonce)) return null;
      put(challenges, nonce);
      return proof(secret, 'server', nonce);
    },
    issue(nonce, reply) {
      if (typeof nonce !== 'string' || !SECRET.test(nonce) || !sameProof(reply, proof(secret, 'client', nonce)) || !consume(challenges, nonce)) return null;
      const ticket = makeSecret();
      put(tickets, ticket);
      return ticket;
    },
    consume(ticket) { return consume(tickets, ticket); },
  };
}

function stateFolder(configPath) {
  return path.join(path.dirname(path.resolve(configPath)), 'panel-browser');
}

export function instanceReceipt(configPath) {
  const dir = stateFolder(configPath);
  const file = path.join(dir, RECEIPT);
  if (!fs.lstatSync(file, { throwIfNoEntry: false })) return null;
  try {
    const data = readVerifiedSync([dir], file, { exact: file, maxBytes: 2048 }).data;
    const value = JSON.parse(data.toString('utf8'));
    if (value.schemaVersion !== 1 || !SECRET.test(value.secret ?? '') || value.config !== hash(path.resolve(configPath))
      || !Number.isInteger(value.port) || value.port < 1 || value.port > 65535
      || !SECRET.test(value.runtime ?? '') || typeof value.startMark !== 'string' || !/^\d+$/.test(value.startMark) || !Number.isInteger(value.pid) || value.pid < 1) throw Error('Invalid receipt');
    return value;
  } catch {
    throw new PanelError('launcher_receipt_invalid', 'The saved panel instance could not be verified.', 409);
  }
}

export function publishInstance(configPath, port, secret, entry) {
  const dir = stateFolder(configPath);
  ensurePrivateDir(dir);
  const destination = path.join(dir, RECEIPT);
  const temp = path.join(dir, 'instance-' + crypto.randomBytes(8).toString('hex') + '.tmp');
  try {
    const startMark = processStartMark(process.pid);
    if (!startMark) throw new PanelError('launcher_start_identity', 'The operating system did not report the new panel process identity.', 409);
    writeExclusiveSync(temp, JSON.stringify({ schemaVersion: 1, config: hash(path.resolve(configPath)), port, pid: process.pid, startMark, secret, runtime: hash(fs.readFileSync(entry)) }) + '\n');
    fs.renameSync(temp, destination);
  } finally { fs.rmSync(temp, { force: true }); }
}

async function smallJson(response) {
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    return null;
  }
  const reader = response.body.getReader();
  try {
    const chunks = [];
    let bytes = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 2048) return null;
      chunks.push(Buffer.from(value));
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return null;
  } finally { await reader.cancel().catch(() => {}); }
}

async function probe(record) {
  const origin = 'http://127.0.0.1:' + record.port;
  const nonce = makeSecret();
  const query = (endpoint, body) => fetch(origin + endpoint, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(1400),
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  let response;
  try { response = await query('/api/launcher/challenge', { nonce }); }
  catch (error) {
    if (error.cause?.code === 'ECONNREFUSED') return null;
    throw new PanelError('launcher_probe_failed', 'The saved panel instance did not answer the private readiness check.', 409);
  }
  const found = await smallJson(response);
  if (!sameProof(found?.proof, proof(record.secret, 'server', nonce))) {
    throw new PanelError('launcher_probe_failed', 'A different service answered at the saved panel endpoint.', 409);
  }
  const issued = await query('/api/launcher/ticket', { nonce, proof: proof(record.secret, 'client', nonce) }).catch(() => null);
  const result = issued ? await smallJson(issued) : null;
  const ticket = result?.ticket;
  if (!SECRET.test(ticket ?? '')) throw new PanelError('launcher_probe_failed', 'The panel readiness response was invalid.', 409);
  return origin + '/#connect=' + ticket;
}

function processStartMark(pid) {
  if (process.platform === 'win32') {
    const command = "(Get-Process -Id " + pid + " -ErrorAction Stop).StartTime.ToUniversalTime().Ticks";
    const child = spawnSync(windowsPowerShell(), ['-NoProfile', '-NonInteractive', '-Command', command],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, timeout: 3500 });
    const text = child.stdout?.trim();
    return child.status === 0 && /^\d+$/.test(text ?? '') ? text : null;
  }
  try {
    const stat = fs.readFileSync('/proc/' + pid + '/stat', 'utf8');
    const start = stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19];
    return /^\d+$/.test(start ?? '') ? start : null;
  } catch { return null; }
}

function sameProcess(record) {
  try { process.kill(record.pid, 0); }
  catch (error) { return error.code !== 'ESRCH'; }
  const actual = processStartMark(record.pid);
  // A process whose identity cannot be checked is never stopped or replaced.
  return actual === null || actual === record.startMark;
}

async function lockSeed(configPath) {
  const dir = stateFolder(configPath);
  fs.mkdirSync(path.dirname(dir), { mode: 0o700, recursive: true });
  ensurePrivateDir(dir);
  const file = path.join(dir, 'opener-key');
  if (!fs.lstatSync(file, { throwIfNoEntry: false })) {
    try { writeExclusiveSync(file, makeSecret()); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      const key = readVerifiedSync([dir], file, { exact: file, maxBytes: 64 }).data.toString('utf8');
      if (SECRET.test(key)) return key;
    } catch { /* The other opener may still be creating the key. */ }
    await sleep(100);
  }
  throw new PanelError('launcher_key_invalid', 'The private launcher key is invalid.', 409);
}

async function acquire(configPath) {
  const namespace = process.platform === 'win32' ? '\\\\.\\pipe\\' : '\0';
  if (!['win32', 'linux'].includes(process.platform)) throw Error('The one-click launcher currently supports Windows and Linux.');
  const seed = await lockSeed(configPath);
  const name = namespace + 'coc-panel-open-' + hash(seed + (process.platform === 'win32' ? configPath.toLowerCase() : configPath)).slice(0, 40);
  for (let attempt = 0; attempt < 80; attempt++) {
    const server = net.createServer((socket) => socket.destroy());
    try {
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(name, resolve);
      });
      return server;
    } catch (error) {
      if (error.code !== 'EADDRINUSE') throw error;
      await sleep(200);
    }
  }
  throw new PanelError('launcher_busy', 'A different panel opener is still checking this profile.', 409);
}

function openBrowser(url) {
  const configuration = process.platform === 'win32'
    ? [windowsPowerShell(), ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', 'Start-Process -FilePath $env:COC_PANEL_BROWSER_URL']]
    : ['xdg-open', [url]];
  const result = spawnSync(configuration[0], configuration[1], {
    stdio: 'ignore', windowsHide: true, timeout: 5000,
    env: { ...process.env, ...(process.platform === 'win32' ? { COC_PANEL_BROWSER_URL: url } : {}) },
  });
  if (result.error || result.status !== 0) throw new PanelError('launcher_browser', 'The default browser could not be opened.', 409);
}

export async function openManagedPanel({ configPath, entry, browser = openBrowser }) {
  const canonical = path.resolve(configPath);
  const lock = await acquire(canonical);
  try {
    let record = instanceReceipt(canonical);
    if (record) {
      let url;
      try { url = await probe(record); }
      catch (error) { if (sameProcess(record)) throw error; }
      if (url) {
        if (record.runtime !== hash(fs.readFileSync(entry))) {
          throw new PanelError('launcher_version_changed', 'A different panel version is already running for this profile.', 409);
        }
        browser(url);
        return { opened: true, reused: true };
      }
      if (sameProcess(record)) throw new PanelError('launcher_busy', 'The previous instance is still starting or shutting down.', 409);
    }
    const secret = makeSecret();
    const child = spawn(process.execPath, [entry, 'serve', '--config', canonical, '--port', '0', '--managed'], {
      env: { ...process.env, COC_PANEL_MANAGED_SECRET: secret }, stdio: 'ignore', detached: true, windowsHide: true,
    });
    let failed = false;
    child.on('error', () => { failed = true; });
    child.unref();
    for (let attempt = 0; attempt < 95; attempt++) {
      if (failed || child.exitCode !== null) break;
      record = instanceReceipt(canonical);
      if (record?.secret === secret) {
        const url = await probe(record);
        if (url) { browser(url); return { opened: true, reused: false }; }
      }
      await sleep(150);
    }
    throw new PanelError('launcher_start_failed', 'The managed panel did not become ready. Run panel check for the same profile.', 409);
  } finally {
    await new Promise((resolve) => lock.close(resolve));
  }
}

