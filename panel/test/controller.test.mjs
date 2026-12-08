// Controller contracts: registered roots only, safe artifacts, review binding,
// demo separation, honest unknowns, and owned lifecycle through the existing
// adapter CLI. Every "claude" here is a local mock.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { PanelController } from '../src/controller.mjs';
import { validatePanelConfig } from '../src/config.mjs';
import { createDemo } from '../src/demo.mjs';
import { readVerifiedSync, sha256 } from '../src/paths.mjs';
import { createDirectoryLink, requireFileSymlink } from '../../tests/link-fixture.mjs';
import { config, configDoc, png, request, waitFor, workspace } from './fixtures.mjs';

const available = () => ({ dependencies: [{ name: 'claude', status: 'available-unverified' }] });
const controllerFor = (ws, overrides = {}, options = {}) => new PanelController({ config: config(ws, overrides), doctor: available, ...options });

test('removing a review registration leaves the existing launch gate closed', async (t) => {
  const ws = await workspace(t);
  const controller = controllerFor(ws);
  t.after(() => controller.close());
  controller.refreshSources(config(ws, { reviews: [], launch: { enabled: false, profiles: [] } }));
  const snapshot = await controller.snapshot();
  const profile = snapshot.profiles.find(({ id }) => id === 'impl');
  assert.equal(profile.gate.reviewId, 'design');
  assert.equal(profile.gate.satisfied, false);
  assert.equal(profile.launch.allowed, false);
  assert.equal((await controller.launchPreview('impl')).profile.gate.satisfied, false);
});

test('Antigravity receipts are bounded to the workspace and show evidence without inferences',async t=>{
  const ws=await workspace(t);
  const file=path.join(ws.root,'review-receipt.json');
  const raw=JSON.stringify({agent:'antigravity',transport:'acp',profile:'review',stopReason:'end_turn',
    answer:'PRIVATE_RECEIPT_TEXT',evidence:{guardVerified:true,calls:[{tool:'read_file',ok:true}]}});
  await fsp.writeFile(file,raw);
  const entry={id:'agy-final',workspace:'work',provider:'antigravity',phase:'review',task:'panel',round:2,file,sha256:sha256(raw)};
  const ctl=controllerFor(ws,{providerRuns:[entry]});
  t.after(()=>ctl.close());
  let state=await ctl.snapshot();
  const route=()=>state.workspaceRoutes.work.find(r=>r.provider==='antigravity');
  const run=()=>state.runs.find(r=>r.id===entry.id);
  assert.equal(route().status,'recorded');
  assert.equal(route().requestedModel,null);
  assert.equal(route().reportedModel,null);
  assert.equal(route().attestedModel,null);
  assert.equal(run().state,'completed');
  assert.equal(run().round,2);
  assert.ok(!JSON.stringify(state).includes('PRIVATE_RECEIPT_TEXT'));
  assert.ok(!JSON.stringify(state).includes(entry.sha256));
  assert.equal(validatePanelConfig(configDoc(ws,{providerRuns:[{...entry,file:path.join(ws.outside,'receipt.json')}]})).ok,false);
  const link=path.join(ws.root,'other.json');
  await fsp.link(file,link);
  state=await ctl.snapshot();
  assert.equal(run().state,'unreadable');
  await fsp.unlink(link);
  await fsp.writeFile(file,raw+'\n');
  state=await ctl.snapshot();
  assert.equal(run().state,'unreadable');
  await fsp.unlink(file);
  state=await ctl.snapshot();
  assert.equal(run().state,'unavailable');
});

test('exact artifact identity accepts native Windows spelling but rejects a substituted symlink', async (t) => {
  const ws = await workspace(t);
  const original = path.join(ws.root, 'evidence', 'actual-1.png');
  const alternate = path.join(ws.root, 'evidence', 'actual-2.png');
  const pinned = await fsp.realpath(original);
  assert.ok(readVerifiedSync([ws.root], original, { exact: pinned }).data.length > 0);
  assert.throws(() => readVerifiedSync([ws.root], original, { exact: alternate }), { code: 'path_changed' });
  await t.test('a substituted file symlink invalidates the pinned artifact', async (sub) => {
    if (!requireFileSymlink(sub)) return;
    await fsp.unlink(original);
    fs.symlinkSync(alternate, original, 'file');
    assert.throws(() => readVerifiedSync([ws.root], original, { exact: pinned }), { code: 'path_changed' });
  });
  const controller = controllerFor(ws);
  t.after(() => controller.close());
  const profile = controller.getProfile('impl');
  const next = controller.newRunDir(profile);
  assert.equal(path.dirname(next.dir), path.resolve(profile.runsDir), 'native Windows spelling identifies the same runs directory');
  const redirect = process.platform === 'win32' ? 'junction' : 'directory symlink';
  await t.test(`the runs directory cannot be redirected by a ${redirect}`, async () => {
    await fsp.rmdir(profile.runsDir);
    await fsp.symlink(ws.outside, profile.runsDir, process.platform === 'win32' ? 'junction' : 'dir');
    assert.throws(() => controller.newRunDir(profile), { code: 'outside_roots' }, 'post-create scope check rejects a redirected runs directory');
  });
});

test('Sonnet profiles report the validated request model and expose invalid request problems', async (t) => {
  const ws = await workspace(t);
  const requestFile = path.join(ws.root, 'requests', 'request.json');
  const doc = request(ws.root);
  doc.lead.model = 'claude-sonnet-5-5';
  await fsp.writeFile(requestFile, JSON.stringify(doc));
  const controller = controllerFor(ws);
  t.after(() => controller.close());
  let snapshot = await controller.snapshot();
  assert.equal(snapshot.profiles[0].model, 'claude-sonnet-5-5');
  assert.deepEqual(snapshot.profiles[0].requestProblems, []);
  const preview = await controller.launchPreview('impl');
  assert.equal(preview.profile.model, 'claude-sonnet-5-5');
  assert.deepEqual(snapshot.routes.filter((r) => r.role === 'lead').map((r) => r.model),
    ['claude-opus-5-5', 'claude-sonnet-5-5']);
  doc.lead.model = 'unapproved-model';
  await fsp.writeFile(requestFile, JSON.stringify(doc));
  snapshot = await controller.snapshot();
  assert.equal(snapshot.profiles[0].model, 'claude-opus-5-5', 'invalid request keeps the display default only');
  assert.ok(snapshot.profiles[0].requestProblems.some((p) => /lead.model/.test(p)));
  assert.equal(snapshot.profiles[0].launch.allowed, false);
});

test('subscription route verification is isolated to the exact requested and observed model', async (t) => {
  const ws = await workspace(t);
  const opus = 'claude-opus-5-5';
  const sonnet = 'claude-sonnet-5-5';
  const runs = [];
  async function recorded(id, selected, observed, { ok = true, apiKeySource = 'none' } = {}) {
    const dir = path.join(ws.root, 'runs', id);
    await fsp.mkdir(dir, { recursive: true });
    await fsp.writeFile(path.join(dir, 'run.json'), JSON.stringify({ model: selected, route: 'subscription', mode: 'solo' }));
    await fsp.writeFile(path.join(dir, 'summary.json'), JSON.stringify({
      ok, requestedModel: selected, route: 'subscription', apiKeySource,
      observedModels: { init: observed, assistant: [observed], modelUsage: [observed] },
      modelUsage: { [observed]: { inputTokens: 1, outputTokens: 1 } },
      failureKind: ok ? null : 'model_mismatch',
    }));
    await fsp.writeFile(path.join(dir, 'events.public.jsonl'), `${JSON.stringify({
      type: 'model.observed', observedModel: observed, agentId: id, at: new Date().toISOString(), data: {},
    })}\n`);
    runs.push({ id, dir, label: id });
  }
  await recorded('failed-sonnet', sonnet, opus, { ok: false });
  let controller = controllerFor(ws, { runs });
  t.after(() => controller.close());
  let rows = (await controller.snapshot()).routes.filter((r) => r.role === 'lead');
  assert.equal(rows.find((r) => r.model === sonnet).status, 'failed');
  assert.equal(rows.find((r) => r.model === opus).status, 'available-unverified');
  await controller.close();
  await recorded('good-opus', opus, opus);
  await recorded('inconsistent-sonnet', sonnet, opus);
  await recorded('api-sonnet', sonnet, sonnet, { apiKeySource: 'ANTHROPIC_API_KEY' });
  controller = controllerFor(ws, { runs });
  rows = (await controller.snapshot()).routes.filter((r) => r.role === 'lead');
  assert.equal(rows.find((r) => r.model === opus).status, 'recorded');
  assert.equal(rows.find((r) => r.model === sonnet).status, 'failed', 'bad evidence never verifies Sonnet');
  await controller.close();
  await recorded('good-sonnet', sonnet, sonnet);
  controller = controllerFor(ws, { runs });
  rows = (await controller.snapshot()).routes.filter((r) => r.role === 'lead');
  assert.ok(rows.every((r) => r.status === 'recorded' && r.attestedModel === null));
  assert.ok(rows.find((r) => r.model === sonnet).detail.includes('good-sonnet'));
});

test('the panel accepts a configured Windows Claude Code executable', async (t) => {
  const root = await fsp.mkdtemp(path.join(process.env.TEMP ?? process.cwd(), 'crack-panel-windows-cli-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const claudeBin = path.join(root, 'claude.exe');
  await fsp.writeFile(claudeBin, 'not executed by this test\n', { mode: 0o644 });
  const availability = PanelController.prototype.leadAvailability.call({
    config: { launch: { claudeBin } },
    platform: 'win32',
  });
  assert.equal(availability.status, 'available-unverified');
});

test('configuration refuses executable keys, paths outside roots, traversal, and symlink escapes', async (t) => {
  const ws = await workspace(t);
  const bad = (overrides) => validatePanelConfig(configDoc(ws, overrides));
  assert.match(bad({ command: 'rm -rf /' }).problems.join(' '), /may not carry executable actions/);
  const outsideReview = bad({ reviews: [{ id: 'r', title: 'R', reference: path.join(ws.outside, 'secret.png') }] });
  assert.equal(outsideReview.ok, false);
  assert.match(outsideReview.problems.join(' '), /not inside a registered workspace/);
  const traversal = bad({ reviews: [{ id: 'r', title: 'R', reference: `${ws.root}/../outside/secret.png` }] });
  assert.match(traversal.problems.join(' '), /not inside a registered workspace/);
  createDirectoryLink(t, ws.outside, path.join(ws.root, 'escape'));
  const symlink = bad({ reviews: [{ id: 'r', title: 'R', reference: path.join(ws.root, 'escape', 'secret.png') }] });
  assert.match(symlink.problems.join(' '), /not inside a registered workspace/);
  const pidKey = bad({ runs: [{ id: 'x', dir: ws.root, pid: 1 }] });
  assert.match(pidKey.problems.join(' '), /pid is not accepted/);
  assert.equal(bad({ workspaces: [{ id: 'root', root: '/' }] }).ok, false);
});

test('evidence must be a raster image inside a registered root; symlinks and SVG are refused', async (t) => {
  const ws = await workspace(t);
  const controller = controllerFor(ws);
  await t.test('an outside file symlink cannot be submitted as evidence', async (sub) => {
    if (!requireFileSymlink(sub)) return;
    const linked = path.join(ws.root, 'evidence', 'linked.png');
    fs.symlinkSync(path.join(ws.outside, 'secret.png'), linked, 'file');
    await assert.rejects(controller.submitEvidence({ reviewId: 'design', actual: linked, submittedBy: 'model-tool' }), { code: 'outside_roots' });
  });
  await assert.rejects(controller.submitEvidence({ reviewId: 'design', actual: `${ws.root}/evidence/../../outside/secret.png`, submittedBy: 'model-tool' }), { code: 'outside_roots' });
  await fsp.writeFile(path.join(ws.root, 'evidence', 'fake.png'), '<svg onload="alert(1)"></svg>');
  await assert.rejects(controller.submitEvidence({ reviewId: 'design', actual: path.join(ws.root, 'evidence', 'fake.png'), submittedBy: 'model-tool' }), { code: 'unsupported_image' });
  await assert.rejects(controller.submitEvidence({ reviewId: 'design', actual: 'relative.png', submittedBy: 'model-tool' }), { code: 'outside_roots' });
  await assert.rejects(controller.submitEvidence({ reviewId: 'nope', actual: path.join(ws.root, 'evidence', 'actual-2.png'), submittedBy: 'model-tool' }), { code: 'unknown_review' });
  // A model-visible submitter cannot claim to be the user or the configuration.
  await assert.rejects(controller.submitEvidence({ reviewId: 'design', actual: path.join(ws.root, 'evidence', 'actual-2.png'), submittedBy: 'config' }), { code: 'invalid_submitter' });
  const image = await controller.artifact('design', 'reference');
  assert.equal(image.type, 'image/png');
  await assert.rejects(controller.artifact('design', '../../etc/passwd'), { code: 'invalid_side' });
  await t.test('a configured artifact changed to an outside file symlink is refused at read time', async (sub) => {
    if (!requireFileSymlink(sub)) return;
    const actual = path.join(ws.root, 'evidence', 'actual-1.png');
    await fsp.rm(actual);
    fs.symlinkSync(path.join(ws.outside, 'secret.png'), actual, 'file');
    await assert.rejects(controller.artifact('design', 'actual'), { code: 'outside_roots' });
  });
});

test('approval binds to the evidence revision; replacement makes it stale', async (t) => {
  const ws = await workspace(t);
  const controller = controllerFor(ws);
  let [review] = (await controller.snapshot()).reviews;
  assert.equal(review.state, 'ready_for_review');
  await assert.rejects(controller.decide({ reviewId: 'design', decision: 'request_changes', feedback: '  ', expectedHash: review.evidenceHash, channel: 'local-ui' }), { code: 'feedback_required' });
  await assert.rejects(controller.decide({ reviewId: 'design', decision: 'approve', expectedHash: 'f'.repeat(64), channel: 'local-ui' }), { code: 'stale_evidence' });
  await assert.rejects(controller.decide({ reviewId: 'design', decision: 'approve', expectedHash: review.evidenceHash, channel: 'model-tool' }), { code: 'invalid_channel' });
  const firstHash = review.evidenceHash;
  await controller.decide({ reviewId: 'design', decision: 'approve', expectedHash: firstHash, channel: 'local-ui' });
  [review] = (await controller.snapshot()).reviews;
  assert.equal(review.state, 'approved');
  assert.equal(review.approvedBy, 'local-ui');

  await controller.submitEvidence({ reviewId: 'design', actual: path.join(ws.root, 'evidence', 'actual-2.png'), note: 'fixed', submittedBy: 'model-tool' });
  [review] = (await controller.snapshot()).reviews;
  assert.equal(review.state, 'ready_for_review');
  assert.equal(review.revision.number, 2);
  assert.match(review.notice, /no longer counts/);
  assert.equal(review.decisions[0].current, false);
  await assert.rejects(controller.decide({ reviewId: 'design', decision: 'approve', expectedHash: firstHash, channel: 'local-ui' }), { code: 'stale_evidence' });

  await controller.decide({ reviewId: 'design', decision: 'approve', expectedHash: review.evidenceHash, channel: 'mcp-app' });
  [review] = (await controller.snapshot()).reviews;
  assert.equal(review.approvedBy, 'mcp-app');
  // An in-place replacement of the approved file also invalidates the approval.
  await fsp.writeFile(path.join(ws.root, 'evidence', 'actual-2.png'), png([10, 200, 10]));
  [review] = (await controller.snapshot()).reviews;
  assert.equal(review.state, 'ready_for_review');
  assert.equal(review.revision.changedOnDisk, true);
});

test('a review with no evidence awaits it and cannot be decided', async (t) => {
  const ws = await workspace(t);
  const controller = controllerFor(ws, { reviews: [{ id: 'final', title: 'Final', gate: 'final', reference: path.join(ws.root, 'evidence', 'reference.png'), actual: null }], launch: { enabled: false } });
  const [review] = (await controller.snapshot()).reviews;
  assert.equal(review.state, 'awaiting_evidence');
  assert.equal(review.evidenceHash, null);
  await assert.rejects(controller.decide({ reviewId: 'final', decision: 'approve', expectedHash: 'a'.repeat(64), channel: 'local-ui' }), { code: 'awaiting_evidence' });
});

test('demo and real state never share provenance', async (t) => {
  const demo = createDemo();
  t.after(() => demo.cleanup());
  const ws = await workspace(t);
  const real = controllerFor(ws);
  const demoController = new PanelController({ config: demo.config, provenance: 'demo', demo });
  assert.notEqual(real.stateDir, demoController.stateDir);
  const demoSnapshot = await demoController.snapshot();
  assert.equal(demoSnapshot.provenance, 'demo');
  assert.equal(demoSnapshot.launchEnabled, false);
  const hash = demoSnapshot.reviews[0].evidenceHash;
  await assert.rejects(demoController.decide({ reviewId: 'design', decision: 'approve', expectedHash: hash, channel: 'local-ui' }), { code: 'provenance_mismatch' });
  const realHash = (await real.snapshot()).reviews[0].evidenceHash;
  await assert.rejects(real.decide({ reviewId: 'design', decision: 'approve', expectedHash: realHash, channel: 'demo-ui' }), { code: 'provenance_mismatch' });
  await assert.rejects(real.demoRevise('design'), { code: 'demo_only' });
  await assert.rejects(demoController.launch({ profileId: 'implementation', confirm: true }), { code: 'demo_readonly' });
  await assert.rejects(demoController.cancel({ runId: 'implementation-lead' }), { code: 'demo_readonly' });
  await assert.rejects(demoController.resume({ runId: 'design-lead', confirm: true }), { code: 'demo_readonly' });
  assert.ok(demoSnapshot.profiles[0].launch.reasons.some((r) => /Demo/.test(r)));
  await demoController.decide({ reviewId: 'design', decision: 'approve', expectedHash: hash, channel: 'demo-ui' });
  await demoController.demoRevise('design');
  await assert.rejects(demoController.demoRevise('design'), { code: 'no_demo_revision' });
  const after = await demoController.snapshot();
  assert.equal(after.reviews[0].state, 'ready_for_review');
  assert.equal((await real.snapshot()).reviews[0].decisions.length, 0, 'the demo never touched the real review');
});

test('unknown usage stays unknown and secrets in run directories never reach the snapshot', async (t) => {
  const ws = await workspace(t);
  const runDir = path.join(ws.root, 'runs', 'observed');
  await fsp.mkdir(runDir, { recursive: true });
  await fsp.writeFile(path.join(runDir, 'run.json'), JSON.stringify({ mode: 'solo', toolProfile: 'files', identity: { agentId: 'lead', phase: 'build' }, startedAt: new Date(Date.now() - 60_000).toISOString(), workspace: ws.root }));
  await fsp.writeFile(path.join(runDir, 'pid.json'), JSON.stringify({ runner: 'codex-on-crack-external-lead', controlToken: 'TOPSECRETCONTROLTOKEN0123456789', pid: 1 }));
  await fsp.writeFile(path.join(runDir, 'stdout.jsonl'), '{"type":"assistant","message":"PRIVATE_TRANSCRIPT_BODY"}\n');
  await fsp.writeFile(path.join(runDir, 'events.public.jsonl'), `${JSON.stringify({ type: 'tool.started', at: new Date().toISOString(), data: { toolName: 'Read', input: '/etc/passwd' } })}\n`);
  const controller = controllerFor(ws, { runs: [{ id: 'observed', dir: runDir, label: 'Observed lead' }] });
  const snapshot = await controller.snapshot();
  const run = snapshot.runs.find((r) => r.id === 'observed');
  assert.equal(run.origin, 'observed');
  assert.equal(run.state, 'running-observed');
  assert.deepEqual(run.usage.models, []);
  assert.match(run.usage.note, /nothing is inferred/);
  assert.equal(run.timing.activeMs, null);
  assert.equal(run.timing.activeBasis, 'not reported');
  assert.equal(run.timing.elapsedBasis, 'wall clock so far');
  assert.equal(run.actions.cancel.allowed, false);
  assert.match(run.actions.cancel.reason, /Observed only/);
  const text = JSON.stringify(snapshot);
  for (const secret of ['TOPSECRETCONTROLTOKEN', 'PRIVATE_TRANSCRIPT_BODY', '/etc/passwd', ws.root, ws.base, ws.state]) {
    assert.ok(!text.includes(secret), `snapshot must not contain ${secret}`);
  }
  await assert.rejects(controller.cancel({ runId: 'observed' }), { code: 'not_owned' });
  await assert.rejects(controller.cancel({ runId: '../observed' }), { code: 'invalid_run' });
});

test('an unavailable lead route is reported and blocks launch', async (t) => {
  const ws = await workspace(t);
  const doc = configDoc(ws);
  delete doc.launch.claudeBin;
  const result = validatePanelConfig(doc);
  const controller = new PanelController({
    config: result.config,
    doctor: () => ({ dependencies: [{ name: 'claude', status: 'unavailable' }] }),
  });
  const snapshot = await controller.snapshot();
  const lead = snapshot.routes.find((r) => r.role === 'lead');
  assert.equal(lead.status, 'unavailable');
  assert.equal(snapshot.routes.find((r) => r.role === 'worker').status, 'unverified');
  assert.equal(snapshot.routes.find((r) => r.role === 'dispatch').status, 'host-only');
  assert.ok(snapshot.profiles[0].launch.reasons.some((r) => /not found on PATH/.test(r)));
});

test('the early-design gate blocks launch until the current revision is approved', async (t) => {
  const ws = await workspace(t);
  const controller = controllerFor(ws);
  let snapshot = await controller.snapshot();
  assert.equal(snapshot.profiles[0].gate.enforcement, 'controller-enforced');
  assert.equal(snapshot.profiles[0].launch.allowed, false);
  const preview = await controller.launchPreview('impl');
  await assert.rejects(controller.launch({ profileId: 'impl', confirm: true, requestSha256: preview.request.sha256, promptSha256: preview.prompt.sha256 }), { code: 'launch_refused' });
  await controller.decide({ reviewId: 'design', decision: 'request_changes', feedback: 'Fix the spacing', expectedHash: snapshot.reviews[0].evidenceHash, channel: 'local-ui' });
  snapshot = await controller.snapshot();
  assert.equal(snapshot.profiles[0].launch.allowed, false, 'changes requested is not approval');
  await controller.decide({ reviewId: 'design', decision: 'approve', expectedHash: snapshot.reviews[0].evidenceHash, channel: 'local-ui' });
  snapshot = await controller.snapshot();
  assert.equal(snapshot.profiles[0].launch.allowed, true);
});

test('launch is off by default and needs confirmation bound to the request and prompt', async (t) => {
  const ws = await workspace(t);
  const off = controllerFor(ws, { launch: { profiles: configDoc(ws).launch.profiles } });
  assert.equal(off.config.launch.enabled, false);
  assert.ok((await off.snapshot()).profiles[0].launch.reasons.some((r) => /launch.enabled is false/.test(r)));
  const doc = configDoc(ws);
  delete doc.launch.profiles[0].requiresApproval;
  const controller = new PanelController({ config: validatePanelConfig(doc).config, doctor: available });
  const preview = await controller.launchPreview('impl');
  await assert.rejects(controller.launch({ profileId: 'impl', confirm: false, requestSha256: preview.request.sha256, promptSha256: preview.prompt.sha256 }), { code: 'confirmation_required' });
  await fsp.appendFile(path.join(ws.root, 'requests', 'prompt.txt'), 'Edited after the dialog opened.\n');
  await assert.rejects(controller.launch({ profileId: 'impl', confirm: true, requestSha256: preview.request.sha256, promptSha256: preview.prompt.sha256 }), { code: 'stale_confirmation' });
});

test('owned lifecycle: launch through lead.mjs, refuse a duplicate, cancel over the control channel', async (t) => {
  const ws = await workspace(t);
  const doc = configDoc(ws);
  delete doc.launch.profiles[0].requiresApproval;
  const controller = new PanelController({ config: validatePanelConfig(doc).config, doctor: available, env: { ...process.env, FAKE_SCENARIO: 'hang' } });
  t.after(() => controller.close());
  const preview = await controller.launchPreview('impl');
  const { runId } = await controller.launch({ profileId: 'impl', confirm: true, requestSha256: preview.request.sha256, promptSha256: preview.prompt.sha256 });
  const owned = controller.owned.get(runId);
  assert.ok(owned, 'the controller owns the child it spawned');
  await assert.rejects(controller.launch({ profileId: 'impl', confirm: true, requestSha256: preview.request.sha256, promptSha256: preview.prompt.sha256 }), { code: 'already_running' });
  const run = () => controller.snapshot().then((s) => s.runs.find((r) => r.id === runId));
  assert.ok(await waitFor(async () => (await run())?.state === 'running'), 'run becomes visible as running');
  assert.ok(await waitFor(() => fs.existsSync(path.join(controller.getRun(runId).dir, 'control.heartbeat'))), 'runner publishes its control channel');
  const live = await run();
  assert.equal(live.owned, true);
  assert.equal(live.actions.cancel.allowed, true);
  const cancelled = await controller.cancel({ runId });
  assert.equal(cancelled.cancelled, true);
  assert.ok(await waitFor(() => owned.exited, 15_000), 'the owned child exits');
  const done = await run();
  assert.equal(done.state, 'failed');
  assert.equal(done.actions.cancel.allowed, false);
  assert.equal(done.actions.resume.allowed, false, 'a cancelled run cannot be resumed');
});

test('a completed panel run resumes into a new directory with the recorded feedback', async (t) => {
  const ws = await workspace(t);
  const log = path.join(ws.base, 'prompts.jsonl');
  const controller = controllerFor(ws, {}, { env: { ...process.env, FAKE_SCENARIO: 'ok', FAKE_PROMPT_LOG: log } });
  t.after(() => controller.close());
  let snapshot = await controller.snapshot();
  await controller.decide({ reviewId: 'design', decision: 'request_changes', feedback: 'Align the three cards.', expectedHash: snapshot.reviews[0].evidenceHash, channel: 'local-ui' });
  snapshot = await controller.snapshot();
  await controller.decide({ reviewId: 'design', decision: 'approve', expectedHash: snapshot.reviews[0].evidenceHash, channel: 'local-ui' });
  const preview = await controller.launchPreview('impl');
  const { runId } = await controller.launch({ profileId: 'impl', confirm: true, requestSha256: preview.request.sha256, promptSha256: preview.prompt.sha256 });
  assert.ok(await waitFor(() => controller.owned.get(runId).exited, 15_000));
  const completed = (await controller.snapshot()).runs.find((r) => r.id === runId);
  assert.equal(completed.state, 'completed', JSON.stringify(completed.errors));
  assert.equal(completed.model, 'claude-opus-5-5');
  assert.equal(completed.timing.activeMs, 900);
  assert.equal(completed.usage.models[0].equivalentUsd, 0.12);
  assert.equal(completed.usage.models[0].billedUsd, null);
  assert.equal((await controller.snapshot()).routes.find((r) => r.role === 'lead').status, 'verified');
  assert.equal(completed.actions.resume.allowed, true);

  const resumePreview = await controller.resumePreview(runId);
  assert.equal(resumePreview.feedback.text, 'Align the three cards.');
  await assert.rejects(controller.resume({ runId, confirm: true, promptSha256: '0'.repeat(64) }), { code: 'stale_confirmation' });
  const resumed = await controller.resume({ runId, confirm: true, promptSha256: resumePreview.prompt.sha256 });
  assert.ok(await waitFor(() => controller.owned.get(resumed.runId).exited, 15_000));
  const next = (await controller.snapshot()).runs.find((r) => r.id === resumed.runId);
  assert.equal(next.kind, 'resume');
  assert.equal(next.from, runId);
  assert.notEqual(controller.getRun(resumed.runId).dir, controller.getRun(runId).dir);
  assert.ok(fs.existsSync(path.join(controller.getRun(resumed.runId).dir, 'resume-delta.json')), 'the adapter wrote its resume delta');
  const prompts = fs.readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
  assert.match(prompts.at(-1).prompt, /Apply the corrections\.[\s\S]*Reviewer feedback[\s\S]*Align the three cards\./);
  assert.ok(prompts.at(-1).args.includes('--resume'));
});

test('workspace route evidence is computed only from that workspace runs', async (t) => {
  const demo=createDemo();t.after(()=>demo.cleanup());
  const controller=new PanelController({config:demo.config,provenance:'demo',demo});
  t.after(()=>controller.close());
  controller.sessionWorkspaces.push({id:'empty',label:'Empty',root:demo.config.workspaces[0].root});
  const routes=controller.routes.bind(controller);
  controller.routes=(runs)=>[...routes(runs),{role:'evidence',runIds:runs.map(r=>r.id)}];
  const s=await controller.snapshot();
  assert.ok(s.runs.length>0);
  assert.deepEqual(s.workspaceRoutes.empty.at(-1).runIds,[]);
  for(const w of s.workspaces)assert.deepEqual(s.workspaceRoutes[w.id].at(-1).runIds,s.runs.filter(r=>r.workspaceId===w.id).map(r=>r.id));
  for(const profile of s.profiles)assert.ok(profile.workspaceId);
});
