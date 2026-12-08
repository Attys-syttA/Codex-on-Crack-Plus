// Exact, locally registered Codex session sources. Never discovers account logs.
import crypto from 'node:crypto';
import {Tail} from '../../plugins/codex-on-crack/skills/crack/viewer/src/tail.mjs';
import {reduceEvents,safeModelLabel} from '../../plugins/codex-on-crack/skills/crack/viewer/src/model.mjs';
import { DEFAULT_SESSION_LABEL, HEADER_CHUNK_BYTES, codexSessionHome, fileIdentity, indexedSessionTitles, isSessionId, isThreadId, readSessionHeader, sessionHeaderBytes, verifySessionPathIdentity } from './session-source.mjs';
const alias=id=>id?`session-${crypto.createHash('sha256').update(id).digest('hex').slice(0,16)}`:null;

function observeSession(entry, workspace) {
 const observation = { file: entry.file, workspace: workspace.root, details: entry.details,
  pinnedId: entry.pinnedId, pinnedFile: entry.pinnedFile, identity: entry.identity ?? null };
 observation.tail = new Tail(entry.file, alias(entry.file), entry.details, false, async (handle, stat, before, offset) => {
  const existing = observation.identity;
  const expected = existing?.fileIdentity ?? observation.pinnedFile;
  if ((expected && fileIdentity(stat) !== expected) || stat.size < BigInt(offset)) {
   throw Object.assign(new Error('Registered session changed'), { code: 'source_replaced' });
  }
  verifySessionPathIdentity(entry.file, stat, before);
  const limit = sessionHeaderBytes(stat);
  const chunks = [];
  for (let position = 0; position < limit;) {
   const buffer = Buffer.alloc(Math.min(limit - position, HEADER_CHUNK_BYTES));
   const { bytesRead } = await handle.read(buffer, 0, buffer.length, position);
   if (!bytesRead) break;
   const block = buffer.subarray(0, bytesRead);
   chunks.push(block);
   if (block.includes(10)) break;
   position += bytesRead;
  }
  const identity = readSessionHeader(Buffer.concat(chunks), stat, workspace.root, existing?.id ?? observation.pinnedId);
  verifySessionPathIdentity(entry.file, stat, before);
  observation.identity = identity;
 });
 return observation;
}

function sourceProblem(entry, observation) {
 if (!entry.identity && observation.tail.error === 'ENOENT') return ['unavailable', 'The registered session log is missing.'];
 if (!observation.identity && !observation.pinnedId) return ['unavailable', 'The old session has no verified identity. Reconnect it to load the log.'];
 if (observation.tail.error === 'ENOENT') return ['unavailable', 'The registered session log is missing.'];
 if (['EACCES', 'EPERM'].includes(observation.tail.error)) return ['unreadable', 'Access to the registered session log was denied.'];
 if (observation.tail.error === 'source_replaced') return ['unreadable', 'The registered session log changed identity or was truncated.'];
 return ['unreadable', 'The registered session path or metadata could not be verified.'];
}

function sessionActivity(rawEvents, root, agents) {
  if (!root) return [];
  const visible = new Set(root.history.filter((event) => event.type !== 'usage.recorded').map((event) => event.eventId));
  const childCreations = new Set();
  for (const agent of agents) {
    if (agent.parent !== root.id) continue;
    const creation = agent.history.find((event) => event.type === 'agent.created');
    if (creation) childCreations.add(creation.eventId);
  }
  // Keep the source order when several events share the same timestamp.
  return rawEvents.filter((event) => visible.delete(event.eventId) || childCreations.delete(event.eventId))
    .reverse()
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
    .map((event) => ({
      at: event.at,
      type: event.type,
      text: event.type === 'agent.created' && event.agentId !== root.id
        ? 'Worker created' : event.data.text ?? event.type.replaceAll('.', ' · '),
      agent: alias(event.agentId),
    }));
}

export class SessionObserver {
 constructor(env) {
  this.tails=new Map();
  this.pending=null;
  this.env=env;
  this.titleCache={};
 }
 async snapshot(entries,workspaces,clock){
  // HTTP/MCP polls may overlap; serialize incremental reads of the same log.
  const work=(this.pending??Promise.resolve()).catch(()=>{}).then(()=>this.read(entries,workspaces,clock));this.pending=work;
  try{return await work;}finally{if(this.pending===work)this.pending=null;}
 }
 async read(entries,workspaces,clock){
  const keep=new Set(entries.map(e=>e.id));
  for(const key of this.tails.keys())if(!keep.has(key))this.tails.delete(key);
  const result=[];
  const titleIds=new Map();
  for(const entry of entries){
   const workspace=workspaces.find(w=>w.id===entry.workspace);
   if (!workspace) continue;
   let observation=this.tails.get(entry.id);
   const reattached = entry.pinnedFile && observation?.pinnedFile !== entry.pinnedFile;
   if (!observation || reattached || observation.file!==entry.file || observation.workspace!==workspace.root || observation.details!==entry.details) {
    const sameSource = observation?.file === entry.file && observation?.workspace === workspace.root;
    const pinned = sameSource && !reattached ? observation.identity : entry.identity;
    observation = observeSession({ ...entry, identity:pinned }, workspace);
    this.tails.set(entry.id,observation);
   }
   observation.pinnedId=entry.pinnedId;
   const tail=observation.tail;
   if (observation.identity || observation.pinnedId) await tail.poll();
   else {
    tail.status='Unavailable';
    tail.error=entry.identity === null ? 'ENOENT' : 'source_unbound';
   }
   const unavailable=tail.status==='Unavailable';
   if (!unavailable && entry.label === DEFAULT_SESSION_LABEL && isThreadId(observation.identity?.id)) {
    titleIds.set(entry.id, observation.identity.id.toLowerCase());
   }
   const all=unavailable?[]:reduceEvents(tail.adapter.events);const a=all.find(a=>a.id===tail.adapter.id);
   const [sourceState,problem]=unavailable?sourceProblem(entry,observation):[null,null];
   const state=sourceState??(a?.status==='Working'?'running-observed':a?.status==='Failed'?'failed':['Turn complete','Cancelled','Returned'].includes(a?.status)?'idle':'observed');
   const start=a?.firstActivity??a?.created??null;const last=a?.last??null;
   const problems=[];if(problem)problems.push(problem);
   if(tail.status==='Loading')problems.push('Loading earlier session history.');
   if(!unavailable&&tail.adapter.errors)problems.push(`${tail.adapter.errors} source records could not be parsed.`);
   if(!unavailable&&tail.pending.length)problems.push('Waiting for an incomplete source record.');
   const model=safeModelLabel(a?.model);const usage=a?.usage;
   const models=usage?(usage.models.length?usage.models:[{model:'Unknown',usage:usage.usage}]).map(m=>({model:safeModelLabel(m.model),...m.usage,equivalentUsd:null,billedUsd:null})):[];
   const agent=x=>({id:alias(x.id),parent:alias(x.parent),title:x.id===a?.id?entry.label:x.title,model:safeModelLabel(x.model),status:x.status,steps:{total:x.steps.length,done:x.steps.filter(s=>s.status==='completed').length},verification:x.verification,activity:x.activity??null,first:x.firstActivity??x.created,last:x.last,
     assignment:entry.details?x.assignment??null:null});
   const reason='Observed session: manage this conversation in Codex.';
   result.push({id:entry.id,label:entry.label,origin:'observed',kind:'session',from:null,workspaceId:entry.workspace,workspace:workspace.label,phase:null,task:entry.task??null,round:entry.round??null,owned:false,state,mode:null,toolProfile:null,failureKind:null,errors:problems,model,startedAt:start,endedAt:null,
    sessionRole:unavailable?'unknown':isSessionId(a?.parent)?'native-worker':observation.identity?.role??'unknown',
    lastActivityAt:last,sourceMissing:unavailable&&tail.error==='ENOENT',
    observedThread:isSessionId(a?.id)?alias(a.id):null,parentThread:isSessionId(a?.parent)?alias(a.parent):null,
    timing:{elapsedMs:start?Math.max(0,Date.parse(last??start)-Date.parse(start)):null,elapsedBasis:'Recorded session span, including time between turns; not active model time',activeMs:null,activeBasis:'not reported'},
    usage:{models,total:usage?.usage??null,basis:usage?.basis??null,
     completeness:tail.status==='Loading'||tail.pending.length||tail.adapter.errors?'incomplete':usage?.completeness??null,
     note:usage?`${usage.basis}; whole-session captured usage. Input excludes cache reads. Missing optional counters are unreported.`:'No usable session usage recorded.',
     resumeDelta:null,billing:'Token counters only. Account allowance and billed costs are separate observations.'},
    agents:all.map(agent),workers:[],hostRequests:[],plan:a?.steps??[],activity:sessionActivity(tail.adapter.events,a,all),actions:{cancel:{allowed:false,reason},resume:{allowed:false,reason}}});
  }
  let home=null;
  if (titleIds.size) {
   try { home=codexSessionHome(this.env); } catch { /* Optional local title index. */ }
  }
  const titles=indexedSessionTitles(home,new Set(titleIds.values()),this.titleCache);
  const threads=new Map(result.filter(r=>r.observedThread).map(r=>[r.workspaceId+':'+r.observedThread,r.id]));
  for (const run of result) {
   const indexedTitle=titles.get(titleIds.get(run.id));
   if (indexedTitle) {
    run.label=indexedTitle;
    const rootAgent=run.agents.find((agent)=>agent.id===run.observedThread);
    if (rootAgent) rootAgent.title=indexedTitle;
   }
   const parent=run.parentThread?threads.get(run.workspaceId+':'+run.parentThread):null;
   run.parentRunId=parent&&parent!==run.id?parent:null;
   run.parentRecorded=Boolean(run.parentThread);
   run.agentRef=run.observedThread;
   delete run.observedThread;
   delete run.parentThread;
  }
  return result;
 }
}
