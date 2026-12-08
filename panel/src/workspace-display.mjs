import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ID_RE } from './config.mjs';
import { editConfig } from './connect.mjs';
import { PanelError, readVerifiedSync, writeExclusiveSync } from './paths.mjs';

const FILE = 'workspace-display.json';
const LIMIT = 64 * 1024;
const labelOk = (value) => typeof value === 'string' && value.trim().length > 0 && value.length <= 80 && !/[\p{C}]/u.test(value);
const validMap = (value, check) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.entries(value).every(([key, item]) => ID_RE.test(key) && check(item));
const fresh = () => ({ schemaVersion: 1, workspaceLabels: {}, sessionLabels: {}, hiddenSessions: {} });

function readState(dir) {
  const file = path.join(dir, FILE);
  if (!fs.lstatSync(file, { throwIfNoEntry: false })) return fresh();
  const data = readVerifiedSync([dir], file, { exact: file, maxBytes: LIMIT }).data;
  const doc = JSON.parse(data.toString('utf8'));
  if (!doc || doc.schemaVersion !== 1 || Object.keys(doc).length !== 4
    || !validMap(doc.workspaceLabels, labelOk) || !validMap(doc.sessionLabels, labelOk)
    || !validMap(doc.hiddenSessions, (value) => value === true)) throw Error('Invalid display document');
  return doc;
}

export function readWorkspaceDisplay(dir) {
  try { return { ...readState(dir), available: true }; }
  catch { return { ...fresh(), available: false }; }
}

export function editWorkspaceDisplay(controller, config, { action, id, label, hidden }) {
  const workspace = action === 'rename-project';
  if (!ID_RE.test(id ?? '') || !['rename-project', 'rename-session', 'hide-session'].includes(action)
    || ((workspace || action === 'rename-session') && (!labelOk(label) || hidden !== undefined))
    || (action === 'hide-session' && (typeof hidden !== 'boolean' || label !== undefined))) {
    throw new PanelError('display_invalid', 'Choose a registered item and supply a valid label or visibility.', 400);
  }
  if (!(workspace ? config.workspaces : config.sessions).some((entry) => entry.id === id)) {
    throw new PanelError('display_unknown', 'That item is not registered.', 404);
  }
  return writeDisplay(controller, (doc) => {
    if (action === 'hide-session') {
      if (hidden) Object.defineProperty(doc.hiddenSessions, id, { value: true, enumerable: true, configurable: true, writable: true });
      else delete doc.hiddenSessions[id];
    } else {
      const field = workspace ? doc.workspaceLabels : doc.sessionLabels;
      Object.defineProperty(field, id, { value: label.trim(), enumerable: true, configurable: true, writable: true });
    }
  });
}

function writeDisplay(controller, update) {
  controller.checkState();
  const dir = controller.stateDir;
  const file = path.join(dir, FILE);
  const lock = file + '.lock';
  const temp = file + '.' + crypto.randomBytes(6).toString('hex');
  let fd;
  try { fd = fs.openSync(lock, 'wx', 0o600); }
  catch { throw new PanelError('display_locked', 'Display settings are being edited. Try again.', 409); }
  try {
    const doc = readState(dir);
    const before = JSON.stringify(doc);
    update(doc);
    if (JSON.stringify(doc) === before) return { updated: true };
    const contents = JSON.stringify(doc) + '\n';
    if (Buffer.byteLength(contents) > LIMIT) throw Error('Display document is full');
    writeExclusiveSync(temp, contents);
    fs.renameSync(temp, file);
    return { updated: true };
  } catch {
    throw new PanelError('display_unavailable', 'Display settings could not be saved. Existing settings were kept.', 409);
  } finally {
    fs.closeSync(fd);
    fs.unlinkSync(lock);
    if (fs.existsSync(temp)) fs.unlinkSync(temp);
  }
}

export async function removeRegistration(configPath, controller, { id, confirm }) {
  if (!ID_RE.test(id ?? '') || confirm !== true) throw new PanelError('session_remove_invalid', 'Confirm which registration to remove.', 400);
  const pending = controller.snapshot();
  const expected = controller.observationConfig.sessions;
  const snapshot = await pending;
  if (snapshot.sourceProblem) throw new PanelError('session_remove_unavailable', 'The current registrations could not be verified.', 409);
  const observed = snapshot.runs.find((run) => run.id === id && run.kind === 'session');
  if (!observed) throw new PanelError('display_unknown', 'That session is not registered.', 404);
  const dependent = snapshot.runs.some((run) => run.parentRunId === id);
  try {
    editConfig(configPath, (doc) => {
      const index = (doc.sessions ?? []).findIndex((entry) => entry.id === id);
      if (index < 0) throw new PanelError('display_unknown', 'That session is not registered.', 404);
      // Compare the observed sources and their bindings against the same locked
      // document so a concurrently changed relationship cannot be missed.
      if (expected.length !== doc.sessions.length || expected.some((s, i) => s.id !== doc.sessions[i].id
        || s.file !== doc.sessions[i].file || s.workspace !== doc.sessions[i].workspace || s.pinnedId !== (doc.sessions[i].sessionId ?? null))) {
        throw new PanelError('session_sources_changed', 'The registrations changed. Retry after refreshing.', 409);
      }
      if (dependent || observed.state === 'running-observed'
        || (doc.reviews ?? []).some((review) => review.run === id)
        || [...(doc.runs ?? []), ...(doc.providerRuns ?? [])].some((run) => run.parent === id)) {
        throw new PanelError('session_has_dependencies', 'This session has related activity. You can hide its registration.', 409);
      }
      doc.sessions.splice(index, 1);
      return { removed: true };
    });
  } catch (error) {
    if (error instanceof PanelError) throw error;
    throw new PanelError('session_remove_conflict', 'The registration could not be removed. Refresh and retry.', 409);
  }
  try {
    writeDisplay(controller, (doc) => {
      delete doc.sessionLabels[id];
      delete doc.hiddenSessions[id];
    });
    return { removed: true, displayCleared: true };
  } catch {
    return { removed: true, displayCleared: false };
  }
}

