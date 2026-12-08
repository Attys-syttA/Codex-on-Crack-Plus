import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {validatePanelConfig} from './config.mjs';
import { DEFAULT_SESSION_LABEL, fileIdentity, inspectSession, sessionForThread, workspaceKey } from './session-source.mjs';
import { PanelError, verifyPrivateWriteSync, writeExclusiveSync } from './paths.mjs';
const id=(prefix,s)=>prefix+crypto.createHash('sha256').update(s).digest('hex').slice(0,16);
export function connectSession({ configPath, file, thread, workspace, label, details, env }) {
  if (!workspace || Boolean(file) === Boolean(thread)) throw Error('Provide --workspace and one of --session, --thread or --current.');
  const root = fs.realpathSync.native(workspace);
  const source = file ? path.resolve(file) : sessionForThread(thread, { env });
  const identity = inspectSession(source, path.resolve(workspace), thread?.toLowerCase());
  if (!identity) throw Error('The requested session log is missing.');
  return editConfig(configPath, (doc) => {
    let w = doc.workspaces.find((w) => fs.realpathSync.native(w.root) === root);
    if (!w) {
      w = { id: id('workspace-', root), root, label: path.basename(root) };
      doc.workspaces.push(w);
    }
    doc.sessions ??= [];
    let session = doc.sessions.find((s) => s.file === source);
    if (!session) {
      session = doc.sessions.find((s) => s.sessionId === identity.id);
      if (session && (session.workspace !== w.id || fs.lstatSync(session.file, { throwIfNoEntry: false }))) {
        throw Error('This session still has a registered log or belongs to a different workspace.');
      }
    }
    if (!session) {
      session = { id: id('session-', source), file: source, label: DEFAULT_SESSION_LABEL, details: false };
      doc.sessions.push(session);
    }
    if (session.sessionId && session.sessionId !== identity.id) throw Error('This path has a different registered session identity.');
    Object.assign(session, { file: source, workspace: w.id, sessionId: identity.id, fileIdentity: identity.fileIdentity });
    if (label !== undefined) session.label = label;
    if (details !== undefined) session.details = details;
    return { connected: true, sessionId: session.id, workspace: w.id, details: session.details === true, modelCalls: 0 };
  }, { create: true });
}

export function emptyPanelDocument(file) {
  return {
    schemaVersion: 1, stateDir: path.join(path.dirname(path.resolve(file)), 'panel-state'),
    workspaces: [], runs: [], sessions: [], reviews: [], launch: { enabled: false, profiles: [] },
  };
}

function explicitWorkspace(value) {
  if (value === undefined || value === '') return null;
  if (typeof value !== 'string' || value.length > 4096 || value.includes('\0') || !path.isAbsolute(value)
    || (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(value))) {
    throw new PanelError('workspace_invalid', 'Enter a local absolute project folder.', 400);
  }
  try {
    const root = fs.realpathSync.native(value);
    if (root === path.parse(root).root || !fs.statSync(root).isDirectory()
      || (process.platform === 'win32' && !/^[a-z]:\\/i.test(root))) throw Error('Not a local project');
    return { root, requested: workspaceKey(value) };
  } catch {
    throw new PanelError('workspace_unavailable', 'The selected local project folder is unavailable.', 409);
  }
}

// A detected folder must be a directly verified local directory. Keep the
// existing explicit-path fallback for log headers with an alias or missing folder.
export function detectedWorkspace(cwd) {
  try {
    const folder = explicitWorkspace(cwd);
    if (!folder || workspaceKey(folder.root) !== folder.requested) return null;
    const stat = fs.lstatSync(folder.root, { bigint: true });
    if (!stat.isDirectory() || stat.ino <= 0n || stat.birthtimeNs <= 0n) return null;
    return { root: folder.root, identity: fileIdentity(stat) };
  } catch {
    return null;
  }
}

export function registerCatalogSessions(configPath, chosen, { projectPath, reattach, openCandidate }) {
  const explicit = explicitWorkspace(projectPath);
  if (reattach !== undefined && (chosen.length !== 1 || typeof reattach !== 'string'
    || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(reattach))) {
    throw new PanelError('session_reattach_invalid', 'Choose one source for the registered session.', 400);
  }
  const opened = new Map();
  try {
    for (const { handle, row } of chosen) if (row) {
      try { opened.set(handle, { file: openCandidate(row) }); }
      catch (error) {
        opened.set(handle, { error: ['EACCES', 'EPERM'].includes(error.code) ? 'denied' : error.code === 'ENOENT' ? 'missing' : 'source-changed' });
      }
    }
    try {
      return editConfig(configPath, (doc) => {
        doc.sessions ??= [];
        const outcomes = chosen.map(({ handle, row, proposedProject }) => {
          const outcome = (status) => ({ handle, status });
          const candidate = opened.get(handle);
          if (!candidate) return outcome('unavailable-selection');
          if (candidate.error) return outcome(candidate.error);
          const source = candidate.file;
          let existing = doc.sessions.find((entry) => entry.sessionId === row.id || workspaceKey(entry.file) === workspaceKey(row.file));
          const linked = reattach && doc.sessions.find((entry) => entry.id === reattach);
          if (reattach && (!linked || linked.sessionId !== row.id || (existing && existing !== linked))) {
            return outcome('identity-mismatch');
          }
          if (existing && !reattach) return outcome(!existing.sessionId || existing.sessionId === row.id ? 'already-registered' : 'identity-mismatch');
          if (linked && linked.file !== row.file && fs.lstatSync(linked.file, { throwIfNoEntry: false })) return outcome('existing-source');
          existing = linked || existing;
          const possible = doc.workspaces.filter((workspace) => workspaceKey(workspace.root) === row.key
            || (explicit?.requested === row.key && workspaceKey(workspace.root) === workspaceKey(explicit.root)));
          const workspace = existing ? possible.find((entry) => entry.id === existing.workspace) : possible[0];
          if (existing && !workspace) return outcome('workspace-mismatch');
          let root = workspace?.root;
          if (!root && explicit && explicit.requested === row.key) root = explicit.root;
          if (!root && proposedProject) {
            const current = detectedWorkspace(source.cwd);
            if (!current || current.root !== proposedProject.root || current.identity !== proposedProject.identity) {
              return outcome('project-changed');
            }
            root = current.root;
          }
          if (!root) return outcome('project-required');
          try { source.assertCurrent(); }
          catch { return outcome('source-changed'); }
          const w = workspace ?? { id: id('workspace-', root), root, label: path.basename(root) };
          if (!workspace) doc.workspaces.push(w);
          const session = existing ?? { id: id('session-', row.file), label: DEFAULT_SESSION_LABEL, details: false };
          if (!existing) doc.sessions.push(session);
          Object.assign(session, { file: row.file, workspace: w.id, sessionId: row.id, fileIdentity: source.fileIdentity });
          return { ...outcome(existing ? 'reattached' : 'registered'), sessionId: session.id };
        });
        return { outcomes };
      }, { create: true, permitEmptyNoop: true });
    } catch (error) {
      if (error instanceof PanelError) throw error;
      throw new PanelError('session_commit_failed', 'The registrations could not be saved. Any existing registrations were kept.', 409);
    }
  } finally {
    for (const record of opened.values()) record.file?.close();
  }
}

function readConfig(configPath) {
  let fd;
  try {
    fd = fs.openSync(configPath, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0));
  } catch (error) {
    if (error.code === 'ENOENT' && !fs.lstatSync(configPath, { throwIfNoEntry: false })) return null;
    throw error;
  }
  try {
    verifyPrivateWriteSync(configPath, fd);
    const size = fs.fstatSync(fd).size;
    if (size > 1024 * 1024) throw Error('Panel configuration is too large.');
    const buffer = Buffer.alloc(size);
    let offset = 0;
    while (offset < size) {
      const read = fs.readSync(fd, buffer, offset, size - offset, offset);
      if (read === 0) break;
      offset += read;
    }
    if (offset !== size || fs.fstatSync(fd).size !== size) throw Error('Configuration changed during the read.');
    return buffer.toString('utf8');
  } finally { fs.closeSync(fd); }
}

export function editConfig(file, edit, { create = false, permitEmptyNoop = false } = {}) {
  const configPath = path.resolve(file);
  if (create) fs.mkdirSync(path.dirname(configPath), { recursive: true, mode: 0o700 });
  const lock = configPath + '.connect-lock';
  let lockFd, temp;
  try {
    lockFd = fs.openSync(lock, 'wx', 0o600);
  } catch (error) {
    if (error.code === 'EEXIST') throw Error('Panel configuration is locked. Retry after the other edit finishes.');
    throw error;
  }
  try {
    const original = readConfig(configPath);
    if (original === null && !create) throw Error('Connect this project first');
    const doc = original === null
      ? emptyPanelDocument(configPath)
      : JSON.parse(original);
    const before = JSON.stringify(doc);
    const result = edit(doc);
    if (permitEmptyNoop && original === null && JSON.stringify(doc) === before) return result;
    const validated = validatePanelConfig(doc);
    if (!validated.ok) throw Error(validated.problems.join('; '));
    if (JSON.stringify(doc) === before) return result;
    if (readConfig(configPath) !== original) throw Error('Configuration changed concurrently; retry the edit.');
    const suffix = crypto.randomBytes(6).toString('hex');
    if (original !== null) writeExclusiveSync(configPath + '.before-connect-' + suffix, original);
    temp = configPath + '.' + suffix;
    writeExclusiveSync(temp, JSON.stringify(doc, null, 2) + '\n');
    if (readConfig(configPath) !== original) throw Error('Configuration changed before replacement; retry the edit.');
    fs.renameSync(temp, configPath);
    temp = null;
    return result;
  } finally {
    fs.closeSync(lockFd);
    fs.unlinkSync(lock);
    if (temp) fs.rmSync(temp, { force: true });
  }
}

export function askQuestion({configPath,workspace,id:reviewId,label,question,file=null}){
 if(!reviewId||!question||!workspace)throw Error('--id, --question and --workspace are required');
 const root=fs.realpathSync(workspace);
 return editConfig(configPath, (doc) => {
 const w=doc.workspaces.find(w=>fs.realpathSync(w.root)===root);if(!w)throw Error('Connect this project first');
 let actual=null;
 if(file){actual=fs.realpathSync(file);if(!actual.startsWith(root+path.sep)||!fs.statSync(actual).isFile())throw Error('Visual material must be a file in this project');}
 doc.reviews??=[];const existing=doc.reviews.find(r=>r.id===reviewId);
 if(existing){
   const normalized=validatePanelConfig(doc);if(!normalized.ok)throw Error(normalized.problems.join('; '));
   if(normalized.config.reviews.find(r=>r.id===reviewId).workspace!==w.id)throw Error('Question id belongs to another project');
   if(actual&&actual!==existing.actual)throw Error('Submit revised visual material with the evidence tool so revision history is preserved');
   Object.assign(existing,{title:label??existing.title,question,workspace:w.id});
   if(actual)existing.actual=actual;
 }else doc.reviews.push({id:reviewId,title:label??reviewId,question,workspace:w.id,actual,checks:[],gate:'visual'});
 return {registered:true,reviewId,workspace:w.id,modelCalls:0};
 });
}
