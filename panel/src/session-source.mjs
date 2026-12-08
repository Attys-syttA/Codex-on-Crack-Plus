import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { readVerifiedSync } from './paths.mjs';

const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const THREAD_ID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const READ_FLAGS = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0);
const MAX_HEADER_BYTES = 1024 * 1024;
const MAX_TITLE_INDEX_BYTES = 1024 * 1024;
export const HEADER_CHUNK_BYTES = 4 * 1024;
export const DEFAULT_SESSION_LABEL = 'Codex session';
const realpath = fs.realpathSync.native;

export const isThreadId = (id) => typeof id === 'string' && THREAD_ID.test(id);
export const isSessionId = (id) => typeof id === 'string' && SESSION_ID.test(id);
export const isFileIdentity = (id) => typeof id === 'string' && /^\d{1,24}:\d{1,24}:-?\d{1,24}$/.test(id);
export const shortSessionLabel = (label) => typeof label === 'string' ? label.replace(/[\p{C}]/gu, '').trim().slice(0, 80) : '';

function sessionRole(source) {
  if (isThreadId(source?.subagent?.thread_spawn?.parent_thread_id)) return 'native-worker';
  return ['cli', 'vscode', 'exec', 'appServer'].includes(source) ? 'host' : 'unknown';
}

export function codexSessionHome(env) {
  return realpath(env.CODEX_HOME ?? path.join(os.homedir(), '.codex'));
}

// Titles decorate already verified sessions. The index never supplies paths or identity.
export function indexedSessionTitles(home, verifiedIds, cache) {
  const titles = new Map();
  if (!home || verifiedIds.size === 0) return titles;
  const file = path.join(home, 'session_index.jsonl');
  const scope = cache && JSON.stringify([...verifiedIds].sort());
  const revision = (stat) => [file, stat.dev, stat.ino, stat.birthtimeMs, stat.size, stat.mtimeMs, stat.ctimeMs].join('\0');
  let opened;
  try {
    opened = readVerifiedSync([home], file, {
      exact: file, singleLink: true, maxBytes: MAX_TITLE_INDEX_BYTES,
      reuse: cache && ((stat) => cache.scope === scope && cache.revision === revision(stat) ? cache.titles : null),
    });
  } catch {
    return titles;
  }
  if (opened.reused) return opened.reused;

  for (const line of opened.data.toString('utf8').replace(/^\uFEFF/, '').split('\n')) {
    let entry;
    try { entry = JSON.parse(line); } catch { continue; }
    if (!isThreadId(entry?.id)) continue;
    const id = entry.id.toLowerCase();
    if (!verifiedIds.has(id) || typeof entry.thread_name !== 'string') continue;
    const name = entry.thread_name;
    // Keep prompt-like entries out of this short, single-line display field.
    titles.set(id, name.length <= 512 && !/[\r\n]/.test(name) ? shortSessionLabel(name) : '');
  }
  if (cache) Object.assign(cache, { scope, revision: revision(opened.stat), titles });
  return titles;
}

function sourceError(code, message) {
  return Object.assign(new Error(message), { code });
}

function canonicalParent(file) {
  const parent = path.dirname(file);
  if (realpath(parent) !== parent) throw sourceError('source_path', 'Session path must have canonical directories.');
}

export function sourcePath(value) {
  if (typeof value !== 'string' || value.includes('\0') || !path.isAbsolute(value)
    || !value.endsWith('.jsonl') || value !== path.normalize(value)) {
    throw sourceError('source_path', 'Session source must be a canonical absolute JSONL path.');
  }
  canonicalParent(value);
  return value;
}

function locate(file) {
  let stat;
  try {
    stat = fs.lstatSync(file, { bigint: true });
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    canonicalParent(file);
    return null;
  }
  if (!stat.isFile() || stat.nlink !== 1n || realpath(file) !== file) {
    throw sourceError('source_path', 'Session source must be a canonical regular file with one link.');
  }
  return stat;
}

export function fileIdentity(stat) {
  return String(stat.dev) + ':' + String(stat.ino) + ':' + String(stat.birthtimeNs);
}

export function verifySessionPathIdentity(file, stat, before) {
  canonicalParent(file);
  const after = locate(file);
  if (!after || !stat.isFile() || stat.nlink !== 1n
    || fileIdentity(stat) !== fileIdentity(before) || fileIdentity(stat) !== fileIdentity(after)) {
    throw sourceError('source_replaced', 'Session source changed while it was opened.');
  }
}

export function sessionHeaderBytes(stat) {
  return Math.min(Number(stat.size), MAX_HEADER_BYTES);
}

export function workspaceKey(value) {
  const resolved = path.resolve(value);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function parseHeader(header, complete, pinnedId) {
  const newline = header.indexOf(10);
  let meta;
  try {
    if (newline < 0 && !complete) throw Error('Header too large');
    const row = JSON.parse(header.subarray(0, newline < 0 ? header.length : newline).toString('utf8'));
    if (row?.type !== 'session_meta') throw Error('Metadata is missing');
    meta = row.payload;
  } catch {
    throw sourceError('source_metadata', 'Session must start with valid session metadata.');
  }
  const id = meta?.id ?? meta?.session_id;
  if (!isSessionId(id) || (pinnedId && pinnedId !== id)) {
    throw sourceError('source_metadata', 'Session metadata does not match the registered identity.');
  }
  if (typeof meta.cwd !== 'string' || !path.isAbsolute(meta.cwd) || meta.cwd.includes('\0')) {
    throw sourceError('source_workspace', 'Session metadata lacks an absolute workspace.');
  }
  return { id, meta };
}

export function readSessionHeader(header, stat, workspace, pinnedId) {
  const { id, meta } = parseHeader(header, stat.size < BigInt(MAX_HEADER_BYTES), pinnedId);
  // Only a caller-verified workspace is resolved. The metadata is lexical.
  if (![workspace, realpath(workspace)].some((root) => workspaceKey(root) === workspaceKey(meta.cwd))) {
    throw sourceError('source_workspace', 'Session metadata must match the selected workspace.');
  }
  return { id, fileIdentity: fileIdentity(stat), role: sessionRole(meta.source) };
}

function openMetadata(file, limit, pinnedId, allowMissing = false) {
  sourcePath(file);
  const before = locate(file);
  if (!before) {
    if (allowMissing) return null;
    throw sourceError('ENOENT', 'The requested session log is missing.');
  }
  const fd = fs.openSync(file, READ_FLAGS);
  try {
    const stat = fs.fstatSync(fd, { bigint: true });
    verifySessionPathIdentity(file, stat, before);
    const length = Math.min(Number(stat.size), limit);
    const buffer = Buffer.alloc(length);
    let offset = 0;
    let bytesRead = 0;
    while (offset < length) {
      const read = fs.readSync(fd, buffer, offset, Math.min(HEADER_CHUNK_BYTES, length - offset), offset);
      if (read === 0) break;
      bytesRead += read;
      const end = buffer.subarray(offset, offset + read).indexOf(10);
      offset += end < 0 ? read : end + 1;
      if (end >= 0) break;
    }
    const header = buffer.subarray(0, offset);
    const { id, meta } = parseHeader(header, BigInt(offset) === stat.size && stat.size < BigInt(limit), pinnedId);
    verifySessionPathIdentity(file, fs.fstatSync(fd, { bigint: true }), before);
    return { fd, before, header, bytesRead, id, meta, stat, fileIdentity: fileIdentity(stat) };
  } catch (error) {
    fs.closeSync(fd);
    throw error;
  }
}

export function inspectSession(file, workspace, pinnedId = null) {
  const opened = openMetadata(file, MAX_HEADER_BYTES, pinnedId, true);
  if (!opened) return null;
  try {
    return readSessionHeader(opened.header, opened.stat, workspace, pinnedId);
  } finally { fs.closeSync(opened.fd); }
}

export const CATALOG_HEADER_BYTES = 32 * 1024;

export function openCatalogSession(file, pinnedId, limit = CATALOG_HEADER_BYTES) {
  const source = openMetadata(file, limit, pinnedId);
  return {
    id: source.id,
    cwd: source.meta.cwd,
    role: sessionRole(source.meta.source),
    createdAt: source.meta.timestamp,
    model: source.meta.model,
    updatedAt: new Date(Number(source.stat.mtimeMs)).toISOString(),
    fileIdentity: source.fileIdentity,
    reliableIdentity: source.stat.ino > 0n && source.stat.birthtimeNs > 0n,
    assertCurrent() {
      const stat = fs.fstatSync(source.fd, { bigint: true });
      verifySessionPathIdentity(file, stat, source.before);
      const current = Buffer.alloc(source.header.length);
      if (fs.readSync(source.fd, current, 0, current.length, 0) !== current.length || !current.equals(source.header)) {
        throw sourceError('source_replaced', 'Session metadata changed after selection.');
      }
    },
    close() { fs.closeSync(source.fd); },
    header: source.header,
    bytesRead: source.bytesRead,
  };
}

// Only an explicitly requested thread is looked up. Directory entries supply
// candidates. The opened file still has to attest the thread and the workspace.
export function sessionForThread(thread, { env = process.env } = {}) {
  if (typeof thread !== 'string' || !THREAD_ID.test(thread)) throw Error('Provide an exact Codex thread UUID.');
  const suffix = '-' + thread.toLowerCase() + '.jsonl';
  const home = codexSessionHome(env);
  const matches = [];
  function collect(dir, remaining, optional = false) {
    let entries;
    try {
      if (realpath(dir) !== dir) throw Error('Codex session directory is not canonical.');
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (error) {
      if (optional && error.code === 'ENOENT' && !fs.lstatSync(dir, { throwIfNoEntry: false })) return;
      throw error;
    }
    for (const entry of entries) {
      if (remaining > 0) {
        const pattern = remaining === 3 ? /^\d{4}$/ : /^\d{2}$/;
        if (entry.isDirectory() && pattern.test(entry.name)) collect(path.join(dir, entry.name), remaining - 1);
      } else if (entry.name.startsWith('rollout-') && entry.name.toLowerCase().endsWith(suffix)) {
        matches.push(path.join(dir, entry.name));
      }
    }
  }
  collect(path.join(home, 'sessions'), 3, true);
  collect(path.join(home, 'archived_sessions'), 0, true);
  if (matches.length !== 1) throw Error(matches.length ? 'Several logs match this thread; register the exact --session path.' : 'No local log matches this Codex thread.');
  return matches[0];
}
