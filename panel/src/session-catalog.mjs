import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { PanelError } from './paths.mjs';
import { detectedWorkspace } from './connect.mjs';
import { CATALOG_HEADER_BYTES, DEFAULT_SESSION_LABEL, codexSessionHome, indexedSessionTitles, isThreadId, openCatalogSession, sessionForThread, shortSessionLabel, workspaceKey } from './session-source.mjs';

const PAGE_SIZE = 20;
export const MAX_SELECTIONS = 50;
const MAX_ENTRIES = 1500;
const MAX_CANDIDATES = 500;
const MAX_HEADERS = 8 * 1024 * 1024;
const MAX_VIEWS = 8;
const SNAPSHOT_MS = 10 * 60 * 1000;
const ACTIVITY_MS = 15 * 60 * 1000;
const UUID = '[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}';
const ROLLOUT = new RegExp('^rollout-(\\d{4}-\\d{2}-\\d{2})T\\d{2}-\\d{2}-\\d{2}-(' + UUID + ')\\.jsonl$', 'i');
const KEY = /^[0-9a-f]{32}$/;
const DAY_MS = 86_400_000;
const digest = (data) => crypto.createHash('sha256').update(data).digest('hex');
const newKey = () => crypto.randomBytes(16).toString('hex');

function bad(message) {
  return new PanelError('session_selection_invalid', message, 400);
}

function localHome(env) {
  try {
    return codexSessionHome(env);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw new PanelError('catalog_unavailable', 'The local Codex data directory could not be opened.', 409);
  }
}

function status(error) {
  if (error.code === 'ENOENT') return 'missing';
  if (['EACCES', 'EPERM'].includes(error.code)) return 'denied';
  return 'unverified';
}

function checkedPath(home, file) {
  if (!home || typeof file !== 'string' || file.length > 4096 || !path.isAbsolute(file)
    || file.includes('\0') || file !== path.normalize(file)) throw bad('Enter a canonical absolute Codex JSONL path.');
  const segments = path.relative(home, file).split(path.sep);
  const archived = segments[0] === 'archived_sessions' && segments.length === 2;
  const active = segments[0] === 'sessions' && segments.length === 5 && /^\d{4}$/.test(segments[1])
    && segments.slice(2, 4).every((part) => /^\d{2}$/.test(part));
  const tail = ROLLOUT.exec(path.basename(file));
  if ((!archived && !active) || !tail) throw bad('Select a rollout in the local Codex sessions or archive.');
  return { file, id: tail[2].toLowerCase(), archived };
}

function candidatesIn(dir, depth, range, counts, datePrefix = '') {
  let stream;
  try {
    if (fs.realpathSync.native(dir) !== dir) return [];
    stream = fs.opendirSync(dir);
  } catch (error) {
    if (error.code !== 'ENOENT') counts.skipped++;
    return [];
  }
  const eligible = [];
  try {
    for (let entry; (entry = stream.readSync());) {
      if (++counts.entries > MAX_ENTRIES) { counts.reason = 'entry-limit'; break; }
      if (depth > 0) {
        const pattern = depth === 3 ? /^\d{4}$/ : /^(0[1-9]|[12]\d|3[01])$/;
        if (!entry.isDirectory() || !pattern.test(entry.name) || (depth === 2 && Number(entry.name) > 12)) continue;
        const prefix = datePrefix + entry.name;
        if (range.min.slice(0, prefix.length) <= prefix && range.max.slice(0, prefix.length) >= prefix) {
          eligible.push({ name: entry.name, prefix });
        }
      } else {
        const match = ROLLOUT.exec(entry.name);
        if (!match) continue;
        const date = match[1].replaceAll('-', '');
        if (range.min <= date && date <= range.max) eligible.push({ name: entry.name });
      }
    }
  } finally { stream.closeSync(); }
  return eligible.sort((a, b) => b.name.localeCompare(a.name));
}

function* rollouts(dir, depth, range, counts, datePrefix = '') {
  for (const entry of candidatesIn(dir, depth, range, counts, datePrefix)) {
    const file = path.join(dir, entry.name);
    if (depth === 0) yield file;
    else if (!counts.reason) yield* rollouts(file, depth - 1, range, counts, entry.prefix);
  }
}

function safeTime(value) {
  const ms = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function readCandidate(source, now) {
  let opened;
  try {
    opened = openCatalogSession(source.file, source.id, source.limit);
    const key = workspaceKey(opened.cwd);
    return {
      ...source, key, cwd: opened.cwd, fingerprint: digest(opened.header), fileIdentity: opened.fileIdentity,
      reliable: opened.reliableIdentity, bytes: opened.bytesRead,
      project: shortSessionLabel(path.basename(opened.cwd)) || 'Unknown project',
      projectCode: digest(key).slice(0, 8),
      role: opened.role,
      status: source.archived ? 'archived' : now - Date.parse(opened.updatedAt) <= ACTIVITY_MS
        && Date.parse(opened.updatedAt) <= now + 60_000 ? 'recent' : 'unknown',
      createdAt: safeTime(opened.createdAt), updatedAt: opened.updatedAt,
      model: typeof opened.model === 'string' && /^[a-z0-9][a-z0-9./_:-]{0,79}$/i.test(opened.model) ? opened.model : null,
    };
  } catch (error) {
    return { ...source, reliable: false, status: status(error), bytes: source.limit ?? CATALOG_HEADER_BYTES };
  } finally { opened?.close(); }
}

function dateKey(ms) {
  const t = new Date(ms);
  return String(t.getFullYear()) + String(t.getMonth() + 1).padStart(2, '0') + String(t.getDate()).padStart(2, '0');
}

function indexedTitles(home, rows) {
  return indexedSessionTitles(home, new Set(rows.filter((row) => row.reliable).map((row) => row.id)));
}

async function scan(home, days, now) {
  const range = { min: dateKey(now - (days - 1) * DAY_MS), max: dateKey(now + DAY_MS) };
  const counts = { entries: 0, inspected: 0, bytes: 0, skipped: 0, reason: null };
  const rows = [];
  if (home) {
    for (const [dir, depth] of [['sessions', 3], ['archived_sessions', 0]]) {
      for (const file of rollouts(path.join(home, dir), depth, range, counts)) {
        if (counts.inspected >= MAX_CANDIDATES) { counts.reason = 'candidate-limit'; break; }
        const limit = CATALOG_HEADER_BYTES;
        if (MAX_HEADERS - counts.bytes < limit) { counts.reason = 'header-limit'; break; }
        const row = readCandidate({ ...checkedPath(home, file), limit }, now);
        counts.bytes += row.bytes;
        counts.inspected++;
        rows.push(row);
        if (counts.inspected % 16 === 0) await setImmediate();
      }
      if (counts.reason) break;
    }
  }
  return { rows, titles: indexedTitles(home, rows), coverage: { days, ...counts, homeAvailable: home !== null } };
}

function selectionKey(view) {
  if (typeof view !== 'string' || !KEY.test(view)) throw bad('Open a new selection view.');
  return view;
}

function normalizeQuery(options) {
  const { page = 1, query = '', project = '', state = '', role = '', registration = 'new' } = options;
  if (!Number.isInteger(page) || page < 1 || page > MAX_CANDIDATES
    || typeof query !== 'string' || query.length > 160 || typeof project !== 'string' || !/^(?:[0-9a-f]{8})?$/.test(project)
    || !['', 'recent', 'archived', 'unknown', 'missing', 'denied', 'unverified'].includes(state)
    || !['', 'host', 'native-worker', 'unknown'].includes(role)
    || !['all', 'new', 'registered'].includes(registration)) throw bad('The selection filters are not valid.');
  return { page, query: query.trim().toLowerCase(), project, state, role, registration };
}

export class SessionCatalog {
  constructor({ env = process.env, clock = Date.now, readConfig } = {}) {
    this.env = env;
    this.clock = clock;
    this.readConfig = readConfig ?? (() => ({ workspaces: [], sessions: [] }));
    this.views = new Map();
    this.pending = null;
  }

  current(view) {
    const snapshot = this.views.get(selectionKey(view));
    if (!snapshot || snapshot.expires <= this.clock()) {
      this.views.delete(view);
      throw new PanelError('catalog_expired', 'Refresh the local session list before continuing.', 409);
    }
    return snapshot;
  }

  store(view, result) {
    this.views.delete(view);
    for (const [key, state] of this.views) if (state.expires <= this.clock()) this.views.delete(key);
    if (this.views.size >= MAX_VIEWS) this.views.delete(this.views.keys().next().value);
    const records = new Map();
    for (const row of result.rows) records.set(newKey(), row);
    const snapshot = { records, titles: result.titles, projectPreview: null, coverage: result.coverage, expires: this.clock() + SNAPSHOT_MS };
    this.views.set(view, snapshot);
    return snapshot;
  }

  async list(body) {
    const view = selectionKey(body.view);
    const filter = normalizeQuery(body);
    if (body.refresh !== undefined && typeof body.refresh !== 'boolean') throw bad('Refresh must be a boolean.');
    let snapshot;
    if (body.refresh) {
      const days = body.days ?? 14;
      if (!Number.isInteger(days) || days < 1 || days > 90) throw bad('Choose an interval of 1–90 days.');
      if (this.pending) throw new PanelError('catalog_busy', 'A local scan is already in progress. Try again shortly.', 409);
      this.pending = scan(localHome(this.env), days, this.clock());
      try { snapshot = this.store(view, await this.pending); }
      finally { this.pending = null; }
    } else {
      if (body.days !== undefined) throw bad('Change the date range with an explicit refresh.');
      snapshot = this.current(view);
    }
    return this.page(snapshot, filter);
  }

  exact({ view, thread, file }) {
    selectionKey(view);
    if (Boolean(thread) === Boolean(file) || (thread && !isThreadId(thread))) throw bad('Enter either a full thread UUID or an exact JSONL path.');
    const home = localHome(this.env);
    let source = file;
    if (thread) {
      try { source = sessionForThread(thread, { env: this.env }); }
      catch { throw new PanelError('catalog_exact_unresolved', 'No unique accessible local rollout matched that UUID. Try an exact JSONL path.', 409); }
    }
    // A very large legacy header is supported by the exact entry point only.
    const row = readCandidate({ ...checkedPath(home, source), limit: 1024 * 1024 }, this.clock());
    const rows = [row];
    return this.page(this.store(view, { rows, titles: indexedTitles(home, rows), coverage: null }), normalizeQuery({ registration: 'all' }));
  }

  page(snapshot, filter) {
    const doc = this.readConfig();
    const available = new Map(doc.workspaces.map((w) => [workspaceKey(w.root), w]));
    const sessions = doc.sessions ?? [];
    const registered = new Map(sessions.map((s) => [s.pinnedId ?? s.sessionId ?? s.identity?.id, s]));
    const paths = new Map(sessions.filter((s) => s.file).map((s) => [workspaceKey(s.file), s]));
    const duplicates = new Map();
    for (const row of snapshot.records.values()) duplicates.set(row.id, (duplicates.get(row.id) ?? 0) + 1);
    const projects = new Map();
    const rows = [...snapshot.records].map(([handle, row]) => {
      const workspace = row.key && available.get(row.key);
      const entry = registered.get(row.id) ?? paths.get(workspaceKey(row.file));
      const label = shortSessionLabel(entry?.label);
      const project = workspace?.label ?? row.project ?? 'Unknown project';
      if (row.projectCode) projects.set(row.projectCode, project);
      return {
        handle, id: row.id, project, projectCode: row.projectCode ?? null,
        label: label && label !== DEFAULT_SESSION_LABEL ? label
          : row.reliable ? snapshot.titles.get(row.id) || null : null,
        role: row.role ?? 'unknown',
        state: row.status, model: row.model ?? null, updatedAt: row.updatedAt ?? null, createdAt: row.createdAt ?? null,
        registered: Boolean(entry), registrationId: entry?.id ?? null,
        canReattach: (entry?.sessionId ?? entry?.pinnedId) === row.id, requiresProject: !workspace,
        unavailableReason: duplicates.get(row.id) > 1 ? 'ambiguous'
          : row.reliable === false && row.fileIdentity ? 'identity-unavailable'
          : !row.reliable ? (row.status === 'missing' || row.status === 'denied' ? row.status : 'unverified') : null,
      };
    }).filter((row) => (!filter.project || row.projectCode === filter.project)
      && (!filter.query || [row.label, row.id, row.project, row.projectCode].some((item) => item?.toLowerCase().includes(filter.query)))
      && (!filter.state || row.state === filter.state) && (!filter.role || row.role === filter.role)
      && (filter.registration === 'all' || row.registered === (filter.registration === 'registered')))
      .sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '') || a.id.localeCompare(b.id) || a.handle.localeCompare(b.handle));
    const start = (filter.page - 1) * PAGE_SIZE;
    return {
      results: rows.slice(start, start + PAGE_SIZE), matchCount: rows.length, page: filter.page,
      hasMore: rows.length > start + PAGE_SIZE,
      projects: [...projects].map(([code, label]) => ({ code, label })),
      coverage: snapshot.coverage,
    };
  }

  selectedRows(snapshot, handles) {
    if (!Array.isArray(handles) || handles.length === 0 || handles.length > MAX_SELECTIONS
      || new Set(handles).size !== handles.length || handles.some((handle) => typeof handle !== 'string' || !KEY.test(handle))) {
      throw bad('Select up to 50 distinct sessions and confirm.');
    }
    const ids = new Map();
    for (const row of snapshot.records.values()) ids.set(row.id, (ids.get(row.id) ?? 0) + 1);
    return handles.map((handle) => {
      const row = snapshot.records.get(handle);
      return { handle, row: row?.reliable && ids.get(row.id) === 1 ? row : null };
    });
  }

  preview({ view, handles }) {
    const snapshot = this.current(view);
    const chosen = this.selectedRows(snapshot, handles);
    const registered = new Set(this.readConfig().workspaces.map((workspace) => workspaceKey(workspace.root)));
    const preview = newKey();
    const proposedProjects = new Map();
    const projects = chosen.flatMap(({ handle, row }) => {
      if (!row || registered.has(row.key)) return [];
      const folder = detectedWorkspace(row.cwd);
      if (folder) proposedProjects.set(handle, folder);
      return [{ handle, folder: folder?.root ?? null }];
    });
    snapshot.projectPreview = { preview, proposedProjects };
    return { preview, projects };
  }

  selection({ view, handles, confirm, preview }) {
    const snapshot = this.current(view);
    if (confirm !== true) throw bad('Select up to 50 distinct sessions and confirm.');
    const offered = snapshot.projectPreview;
    if (preview !== undefined && (typeof preview !== 'string' || preview !== offered?.preview)) {
      throw new PanelError('project_preview_changed', 'Review the selected project folders again before confirming.', 409);
    }
    return this.selectedRows(snapshot, handles).map((entry) => ({
      ...entry, proposedProject: preview === undefined ? undefined : offered.proposedProjects.get(entry.handle),
    }));
  }
}

export function checkedCandidate(row) {
  const opened = openCatalogSession(row.file, row.id, row.limit);
  if (!opened.reliableIdentity || opened.fileIdentity !== row.fileIdentity || digest(opened.header) !== row.fingerprint
    || workspaceKey(opened.cwd) !== row.key) {
    opened.close();
    throw new PanelError('source_changed', 'The session source changed. Refresh the list.', 409);
  }
  return opened;
}

