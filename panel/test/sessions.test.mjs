import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { requireFileSymlink } from '../../tests/link-fixture.mjs';
import {connectSession} from '../src/connect.mjs';
import {loadPanelConfig,validatePanelConfig} from '../src/config.mjs';
import {PanelController} from '../src/controller.mjs';
const row=(type,payload,n=0)=>JSON.stringify({type,payload,timestamp:`2026-10-02T00:00:${String(n).padStart(2,'0')}.000Z`})+'\n';
function setup(t){const dir=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'panel-session-')));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));const workspace=path.join(dir,'project');fs.mkdirSync(workspace);const file=path.join(dir,'session.jsonl');fs.writeFileSync(file,row('session_meta',{id:'private-thread',cwd:workspace,source:'cli'}));return {dir,workspace,file,configPath:path.join(dir,'panel.json')};}
test('host-only session appears before delegation, tails activity and counters without double counting',async t=>{
 const f=setup(t);connectSession({...f,details:true,label:'Creative research'});
 fs.appendFileSync(f.file,row('turn_context',{model:'gpt-6-astra'},1)+row('event_msg',{type:'task_started'},2)+row('response_item',{type:'function_call',name:'update_plan',call_id:'plan',arguments:JSON.stringify({plan:[{step:'Study references',status:'in_progress'}]})},3)+row('response_item',{type:'function_call_output',call_id:'plan',output:'done'},4)+row('token_usage_record',{thread_token_usage:{input_tokens:100,cached_input_tokens:80,output_tokens:10}},5));
 const c=new PanelController({config:loadPanelConfig(f.configPath),doctor:()=>({})});t.after(()=>c.close());
 let s=await c.snapshot();assert.equal(s.runs.length,1);const r=s.runs[0];assert.equal(r.kind,'session');assert.equal(r.state,'running-observed');assert.equal(r.model,'gpt-6-astra');assert.equal(r.plan[0].step,'Study references');assert.equal(r.actions.cancel.allowed,false);assert.equal(r.usage.models[0].inputTokens,20);assert.equal(r.usage.models[0].cacheReadInputTokens,80);assert.ok(r.activity.some(a=>a.type==='tool.finished'));assert.ok(!JSON.stringify(s).includes(f.file));assert.ok(!JSON.stringify(s).includes('private-thread'));
 await Promise.all([c.snapshot(),c.snapshot()]);s=await c.snapshot();assert.equal(s.runs[0].usage.models[0].outputTokens,10);
 fs.appendFileSync(f.file,row('event_msg',{type:'item_completed',item:{type:'McpToolCall',id:'browser',tool:'browser',status:'completed',arguments:'SECRET',result:'SECRET'}},6)+row('event_msg',{type:'task_complete'},7));
 s=await c.snapshot();assert.equal(s.runs[0].state,'idle');assert.ok(s.runs[0].activity.some(e=>e.text.includes('browser')));assert.ok(!JSON.stringify(s).includes('SECRET'));
 assert.equal(s.runs[0].sessionRole,'host');
 assert.equal(s.runs[0].lastActivityAt,'2026-10-02T00:00:07.000Z');
 assert.equal(s.runs[0].sourceMissing,false);
});
test('records each direct worker creation once in the parent timeline', async (t) => {
  const f = setup(t);
  connectSession(f);
  const call = (id, second) => row('response_item', {
    type: 'function_call', name: 'spawn_agent', call_id: id, arguments: '{}',
  }, second) + row('response_item', {
    type: 'function_call_output', call_id: id, output: JSON.stringify({ agent_id: 'sample-worker' }),
  }, second);
  fs.appendFileSync(f.file, call('first', 1) + call('duplicate', 2)
    + row('event_msg', { type: 'task_complete' }, 3));
  const controller = new PanelController({ config: loadPanelConfig(f.configPath), doctor: () => ({}) });
  t.after(() => controller.close());
  const [run] = (await controller.snapshot()).runs;
  const worker = run.agents.find((agent) => agent.parent === run.agentRef);
  const entries = run.activity.filter((event) => event.agent === worker.id);
  assert.deepEqual(entries, [{
    agent: worker.id, type: 'agent.created', at: '2026-10-02T00:00:01.000Z', text: 'Worker created',
  }]);
  assert.equal(run.activity[0].type, 'agent.returned');
  assert.equal(run.activity.filter((event) => event.type === 'tool.finished').length, 2);
});

test('a session log replaced by a symlink is refused', async (t) => {
  const f = setup(t);
  connectSession(f);
  const controller = new PanelController({ config: loadPanelConfig(f.configPath), doctor: () => ({}) });
  t.after(() => controller.close());
  assert.notEqual((await controller.snapshot()).runs[0].state, 'unavailable');
  await t.test('a replacement file symlink makes an otherwise readable session unavailable', async (sub) => {
    if (!requireFileSymlink(sub)) return;
    const other = path.join(f.dir, 'outside.jsonl');
    fs.copyFileSync(f.file, other);
    fs.unlinkSync(f.file);
    fs.symlinkSync(other, f.file, 'file');
    const snapshot = await controller.snapshot();
    assert.equal(snapshot.runs[0].state, 'unreadable');
    assert.ok(snapshot.runs[0].errors.length);
  });
});
test('connect preserves config, validates workspace identity and refuses symlink sources', async (t) => {
  const f = setup(t);
  connectSession(f);
  const before = loadPanelConfig(f.configPath);
  connectSession({ ...f, label: 'Host' });
  const after = loadPanelConfig(f.configPath);
  assert.deepEqual(before.launch, after.launch);
  assert.equal(after.sessions.length, 1);
  assert.ok(fs.readdirSync(f.dir).some((name) => name.includes('before-connect')));
  assert.throws(() => connectSession({ ...f, workspace: f.dir }), /match/);
  const raw = JSON.parse(fs.readFileSync(f.configPath));
  raw.sessions[0].command = 'echo bad';
  assert.equal(validatePanelConfig(raw).ok, false);
  await t.test('a file symlink is refused as a session source', (sub) => {
    if (!requireFileSymlink(sub)) return;
    const link = path.join(f.dir, 'link.jsonl');
    fs.symlinkSync(f.file, link, 'file');
    assert.throws(() => connectSession({ ...f, file: link }), /canonical/);
  });
});

test('missing legacy logs stay registered and need explicit reattachment when first seen', async t=>{
  const f=setup(t);
  const root=connectSession(f);
  const doc=JSON.parse(fs.readFileSync(f.configPath));
  const retired=path.join(f.dir,'retired.jsonl');
  doc.sessions.push({id:'retired',file:retired,workspace:root.workspace},
    {id:'older',file:path.join(f.dir,'older.jsonl'),workspace:root.workspace});
  fs.writeFileSync(f.configPath,JSON.stringify(doc));
  const controller=new PanelController({config:loadPanelConfig(f.configPath),doctor:()=>({})});
  controller.reloadSources=()=>loadPanelConfig(f.configPath);
  t.after(()=>controller.close());
  const read=async id=>(await controller.snapshot()).runs.find(run=>run.id===id);
  const missing = await read('retired');
  assert.equal(missing.state,'unavailable');
  assert.equal(missing.sourceMissing,true);
  assert.equal(missing.sessionRole,'unknown');
  assert.equal(missing.lastActivityAt,null);
  assert.match((await read('older')).errors[0],/missing/);
  fs.writeFileSync(retired,row('session_meta',{id:'retired-thread',cwd:f.workspace}));
  assert.match((await read('retired')).errors[0],/Reconnect/);
  const connected=connectSession({...f,file:retired,details:true,label:'Retired thread'});
  assert.equal(connected.sessionId,'retired');
  const backups=()=>fs.readdirSync(f.dir).filter(name=>name.includes('before-connect')).length;
  const count=backups();
  assert.equal(connectSession({...f,file:retired}).details,true);
  assert.equal(backups(),count);
  assert.equal((await read('retired')).state,'observed');
  assert.equal((await read('retired')).label,'Retired thread');

  fs.renameSync(retired,path.join(f.dir,'original.jsonl'));
  fs.writeFileSync(retired,row('session_meta',{id:'retired-thread',cwd:f.workspace}));
  const replacement=await read('retired');
  assert.equal(replacement.state,'unreadable');
  assert.deepEqual(replacement.activity,[]);
  assert.deepEqual(replacement.usage.models,[]);
  assert.throws(()=>loadPanelConfig(f.configPath),error=>error.problems?.some(problem=>problem.includes('file identity changed')));
  connectSession({...f,file:retired});
  assert.equal((await read('retired')).state,'observed');
});

test('mocked named thread lookup selects the matching workspace log and refuses ambiguity',t=>{
  const f=setup(t);
  const thread='019ef999-40ea-7722-b3c1-8c83c15043fd';
  const folder=path.join(f.dir,'sessions','2026','12','08');
  fs.mkdirSync(folder,{recursive:true});
  const filename='rollout-2026-12-08T01-00-00-'+thread+'.jsonl';
  fs.writeFileSync(path.join(folder,filename),row('session_meta',{id:thread,cwd:f.workspace}));
  const env={CODEX_HOME:f.dir};
  assert.equal(connectSession({configPath:f.configPath,thread,workspace:f.workspace,env}).modelCalls,0);
  assert.equal(loadPanelConfig(f.configPath).sessions[0].pinnedId,thread);
  assert.throws(()=>connectSession({configPath:f.configPath,thread,workspace:f.dir,env}),/workspace/);
  assert.throws(()=>connectSession({configPath:f.configPath,thread:'invalid',workspace:f.workspace,env}),/exact/);
  fs.mkdirSync(path.join(f.dir,'archived_sessions'));
  fs.copyFileSync(path.join(folder,filename),path.join(f.dir,'archived_sessions',filename));
  assert.throws(()=>connectSession({configPath:f.configPath,thread,workspace:f.workspace,env}),/Several logs/);
  fs.unlinkSync(path.join(folder,filename));
  const before=JSON.parse(fs.readFileSync(f.configPath)).sessions[0].id;
  assert.equal(connectSession({configPath:f.configPath,thread,workspace:f.workspace,env}).sessionId,before);
  const session=loadPanelConfig(f.configPath).sessions[0];
  assert.match(session.file,/archived_sessions/);
  assert.equal(session.identity.fileIdentity,session.pinnedFile);
});

test('mixed configuration rejects untrusted existing sources and keeps the read-only snapshot',async t=>{
  const f=setup(t);
  const connected=connectSession(f);
  const controller=new PanelController({config:loadPanelConfig(f.configPath),doctor:()=>({})});
  controller.reloadSources=()=>loadPanelConfig(f.configPath);
  t.after(()=>controller.close());
  const base=JSON.parse(fs.readFileSync(f.configPath));
  const invalid=path.join(f.dir,'wrong.jsonl');
  fs.writeFileSync(invalid,row('session_meta',{id:'unrelated',cwd:f.dir}));
  const extra={id:'wrong',workspace:connected.workspace};
  assert.equal(validatePanelConfig({...base,sessions:[...base.sessions,{...extra,file:invalid}]}).ok,false);
  const unresolved=process.platform==='win32'?'\\\\unregistered.invalid\\unregistered':path.join(f.dir,'no-such-workspace');
  fs.writeFileSync(invalid,row('session_meta',{id:'unrelated',cwd:unresolved}));
  assert.match(validatePanelConfig({...base,sessions:[...base.sessions,{...extra,file:invalid}]}).problems[0],/match the selected workspace/);
  fs.writeFileSync(invalid,'not JSONL\n');
  assert.match(validatePanelConfig({...base,sessions:[...base.sessions,{...extra,file:invalid}]}).problems[0],/metadata/);
  assert.match(validatePanelConfig({...base,sessions:[...base.sessions,{...extra,file:path.join(f.dir,'absent-parent','missing.jsonl')}]}).problems[0],/verified/);
  const link=path.join(f.dir,'hardlink.jsonl');
  fs.linkSync(f.file,link);
  assert.match(validatePanelConfig(base).problems[0],/one link/);
  fs.unlinkSync(link);
  fs.writeFileSync(f.configPath,'{');
  const snapshot=await controller.snapshot();
  assert.match(snapshot.sourceProblem,/last valid/);
  assert.equal(snapshot.runs[0].id,connected.sessionId);
  await assert.rejects(controller.decide({reviewId:'missing'}),/not valid JSON/);
});

test('links registered child threads by explicit parent in the same workspace',async t=>{
  const f=setup(t);
  const parent=connectSession(f);
  const linked=path.join(f.dir,'child.jsonl');
  fs.writeFileSync(linked,row('session_meta',{id:'child',cwd:f.workspace,
    source:{subagent:{thread_spawn:{parent_thread_id:'private-thread'}}}})
    +row('event_msg',{type:'task_complete'},1));
  const child=connectSession({...f,file:linked});
  const other=path.join(f.dir,'unrelated.jsonl');
  fs.writeFileSync(other,row('session_meta',{id:'other',cwd:f.workspace})+row('event_msg',{type:'task_complete'},1));
  const unrelated=connectSession({...f,file:other});
  const controller=new PanelController({config:loadPanelConfig(f.configPath),doctor:()=>({})});
  t.after(()=>controller.close());
  const {runs}=await controller.snapshot();
  assert.equal(runs.find(r=>r.id===child.sessionId).parentRunId,parent.sessionId);
  assert.equal(runs.find(r=>r.id===child.sessionId).sessionRole,'native-worker');
  assert.equal(runs.find(r=>r.id===child.sessionId).agents[0].status,'Returned');
  assert.equal(runs.find(r=>r.id===unrelated.sessionId).parentRunId,null);
  assert.equal(runs.find(r=>r.id===unrelated.sessionId).sessionRole,'unknown');
});
