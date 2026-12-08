import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { workspace } from './fixtures.mjs';
import { localPanelController } from '../src/cli.mjs';
import { startServer } from '../src/http.mjs';
import { createLauncherTickets } from '../src/launcher-state.mjs';
import { readPreferences, writePreferences } from '../src/preferences.mjs';
import { SessionCatalog } from '../src/session-catalog.mjs';

const view = 'a'.repeat(32);
const day = new Date().toISOString().slice(0, 10);
const stamp = day + 'T09-00-00';
const uuid = (number) => '11111111-2222-4333-8444-' + String(number).padStart(12, '0');

test('browser language and theme are authenticated, validated and shared across localhost ports', async (t) => {
  const { base } = await workspace(t);
  const home = path.join(base, 'codex-home');
  const configPath = path.join(home, 'crack', 'panel.json');
  async function open() {
    const { controller, local } = localPanelController(configPath, { env: { CODEX_HOME: home } });
    const { server, token, port } = await startServer({ controller, local });
    t.after(() => {
      controller.close();
      server.closeAllConnections();
      return new Promise((resolve) => server.close(resolve));
    });
    const origin = `http://127.0.0.1:${port}`;
    const auth = { Authorization: `Bearer ${token}` };
    return {
      controller, origin,
      state: async () => (await fetch(origin + '/api/state', { headers: auth })).json(),
      post: (body, extra = {}, query = '') => fetch(origin + '/api/display/preferences' + query, {
        method: 'POST', headers: { ...auth, Origin: origin, 'Content-Type': 'application/json', ...extra },
        body: JSON.stringify(body),
      }),
    };
  }
  const first = await open();
  assert.equal((await first.state()).language, null);
  assert.equal((await first.state()).theme, null);
  const previous = writePreferences(first.controller, { defaultView: 'review', compareMode: 'overlay' });
  assert.equal((await first.post({ language: 'hu' }, { Authorization: '' })).status, 401);
  assert.equal((await first.post({ language: 'hu' }, { Origin: 'https://other.invalid' })).status, 403);
  for (const body of [{}, { language: 'hu-HU' }, { language: 0 }, { theme: 'blue' },
    { language: 'hu', theme: 'dark' }, { language: 'hu', defaultView: 'usage' }]) {
    assert.equal((await first.post(body)).status, 400);
  }
  assert.equal((await first.post({ language: 'hu' }, {}, '?language=hu')).status, 400);
  assert.deepEqual(readPreferences(first.controller.stateDir), previous);
  assert.deepEqual(await (await first.post({ language: 'hu' })).json(), { ok: true, language: 'hu' });
  assert.deepEqual(await (await first.post({ theme: 'light' })).json(), { ok: true, theme: 'light' });
  const second = await open();
  assert.notEqual(first.origin, second.origin);
  assert.equal((await second.state()).language, 'hu');
  assert.equal((await second.state()).theme, 'light');
  assert.deepEqual(await (await second.post({ theme: 'system' })).json(), { ok: true, theme: 'system' });
  assert.equal((await first.state()).theme, 'system');
  assert.equal((await first.state()).language, 'hu');
  assert.deepEqual(readPreferences(second.controller.stateDir), previous);
  assert.equal(fs.existsSync(configPath), false, 'language selection does not register any sources');
  fs.writeFileSync(path.join(second.controller.stateDir, 'browser-preferences.json'), JSON.stringify({ language: 'invalid' }));
  fs.writeFileSync(path.join(second.controller.stateDir, 'browser-theme.json'), JSON.stringify({ theme: 'invalid' }));
  assert.equal((await second.state()).language, null);
  assert.equal((await second.state()).theme, null);
  assert.deepEqual(readPreferences(second.controller.stateDir), previous);
});

function rollout(home, id, cwd, { archive = false, corrupt = false } = {}) {
  const dir = archive ? path.join(home, 'archived_sessions') : path.join(home, 'sessions', ...day.split('-'));
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'rollout-' + stamp + '-' + id + '.jsonl');
  fs.writeFileSync(file, corrupt ? 'bad header\n' : JSON.stringify({
    type: 'session_meta', payload: { id, cwd, timestamp: day + 'T09:00:00Z', source: 'cli' },
  }) + '\n' + JSON.stringify({ type: 'synthetic', excluded: 'PRIVATE_FIXTURE_BODY' }) + '\n');
  return file;
}

test('discovery is explicit, cached, paged, and excludes registered sessions by default', async (t) => {
  const { base, root, outside } = await workspace(t);
  const home = path.join(base, 'codex-home');
  const first = rollout(home, uuid(1), root);
  rollout(home, uuid(2), outside, { archive: true });
  rollout(home, uuid(3), outside, { corrupt: true });
  let sessions = [];
  const catalog = new SessionCatalog({
    env: { CODEX_HOME: home },
    readConfig: () => ({ workspaces: [{ id: 'one', root, label: 'Work' }], sessions }),
  });
  await assert.rejects(() => catalog.list({ view }), { code: 'catalog_expired' });
  const firstList = await catalog.list({ view, refresh: true });
  assert.equal(firstList.matchCount, 3);
  assert.equal(firstList.results.find((item) => item.id === uuid(2)).state, 'archived');
  assert.equal(firstList.results.find((item) => item.id === uuid(3)).unavailableReason, 'unverified');
  assert.doesNotMatch(JSON.stringify(firstList), /PRIVATE_FIXTURE_BODY|codex-home/);
  const checked = firstList.results.find((item) => item.id === uuid(1));
  assert.equal(checked.requiresProject, false);
  assert(!Object.hasOwn(checked, 'file'));
  assert.equal(catalog.selection({ view, handles: [checked.handle], confirm: true })[0].row.file, first);
  assert.throws(() => catalog.selection({ view, handles: [checked.handle], confirm: false }), { code: 'session_selection_invalid' });
  assert.throws(() => catalog.selection({ view: 'b'.repeat(32), handles: [checked.handle], confirm: true }), { code: 'catalog_expired' });
  sessions = [{ pinnedId: uuid(1), label: 'My registered session' }];
  rollout(home, uuid(4), root);
  assert.equal((await catalog.list({ view })).matchCount, 2);
  assert.equal((await catalog.list({ view, registration: 'registered' })).results[0].label, 'My registered session');
  sessions = [{ id: 'legacy-registration', file: first, label: 'Legacy registration' }];
  const legacy = await catalog.list({ view, registration: 'registered' });
  assert.equal(legacy.results[0].registrationId, 'legacy-registration');
  assert.equal(legacy.results[0].label, 'Legacy registration');
  assert.equal(legacy.results[0].canReattach, false);
  assert.equal((await catalog.list({ view })).matchCount, 2);
  assert.equal((await catalog.list({ view, refresh: true })).matchCount, 3);
  for (let index = 10; index < 35; index++) rollout(home, uuid(index), root);
  const paged = await catalog.list({ view, refresh: true });
  assert.equal(paged.results.length, 20);
  assert.equal(paged.hasMore, true);
  assert.equal((await catalog.list({ view, page: 2 })).results.length, 8);
});

test('catalog shows and searches the latest indexed Codex title only for verified rollouts', async (t) => {
  const { base, root } = await workspace(t);
  const home = path.join(base, 'codex-home');
  const named = rollout(home, uuid(31), root);
  rollout(home, uuid(32), root);
  rollout(home, uuid(33), root, { corrupt: true });
  const index = path.join(home, 'session_index.jsonl');
  const entry = (id, name) => JSON.stringify({ id, thread_name: name, updated_at: day + 'T09:00:00Z' });
  fs.writeFileSync(index, [
    entry(uuid(31), 'Old title'),
    entry(uuid(31), 'Aktuális mentett cím'),
    entry(uuid(33), 'Unverified title'),
    entry(uuid(34), 'Index-only title'),
    'null',
    '{"partial":',
  ].join('\n'));

  let sessions = [];
  const catalog = new SessionCatalog({
    env: { CODEX_HOME: home },
    readConfig: () => ({ workspaces: [], sessions }),
  });
  const result = await catalog.list({ view, refresh: true });
  assert.equal(result.matchCount, 3);
  assert.equal(result.results.find((row) => row.id === uuid(32)).label, null);
  assert.equal(result.results.find((row) => row.id === uuid(33)).label, null);
  assert.equal(result.results.find((row) => row.id === uuid(31)).label, 'Aktuális mentett cím');
  assert.equal((await catalog.list({ view, query: 'mentett cím' })).matchCount, 1);
  assert.equal(catalog.exact({ view: 'b'.repeat(32), thread: uuid(31) }).results[0].label, 'Aktuális mentett cím');
  sessions = [{ file: named, pinnedId: uuid(31), label: 'CoC label' }];
  assert.equal((await catalog.list({ view, registration: 'all' })).results.find((row) => row.id === uuid(31)).label, 'CoC label');

  sessions = [];
  fs.writeFileSync(index, Buffer.alloc(1024 * 1024 + 1));
  assert.equal((await catalog.list({ view, refresh: true })).results.find((row) => row.id === uuid(31)).label, null);
});

test('catalog ignores a linked Codex title index without disabling a verified rollout', async (t) => {
  const { base, root } = await workspace(t);
  const home = path.join(base, 'codex-home');
  rollout(home, uuid(31), root);
  const privateIndex = path.join(root, 'outside-index.jsonl');
  fs.writeFileSync(privateIndex, JSON.stringify({ id: uuid(31), thread_name: 'Outside title' }) + '\n');
  fs.linkSync(privateIndex, path.join(home, 'session_index.jsonl'));

  const catalog = new SessionCatalog({ env: { CODEX_HOME: home } });
  const result = await catalog.list({ view, refresh: true });
  assert.equal(result.results[0].label, null);
  assert.equal(result.results[0].unavailableReason, null);
});

test('batched sessions retain their verified titles after attachment and reopening', async (t) => {
  const { base, root } = await workspace(t);
  const home = path.join(base, 'codex-home');
  const configPath = path.join(home, 'crack', 'panel.json');
  const first = rollout(home, uuid(61), root);
  const second = rollout(home, uuid(62), root);
  rollout(home, uuid(63), root);
  const index = path.join(home, 'session_index.jsonl');
  const title = (number, name) => JSON.stringify({ id: uuid(number), thread_name: name }) + '\n';
  fs.writeFileSync(index, title(61, 'Mentett cím') + title(62, 'Második cím'));
  const options = { env: { CODEX_HOME: home } };
  const { controller, local } = localPanelController(configPath, options);
  t.after(() => controller.close());
  const listed = await local.list({ view, refresh: true });
  const handles = listed.results.map((entry) => entry.handle);
  const review = local.preview({ view, handles });
  const attached = local.connect({ view, handles, confirm: true, preview: review.preview });
  assert(attached.outcomes.every(({ status }) => status === 'registered'));

  const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  const firstId = config.sessions.find(({ file }) => file === first).id;
  const custom = config.sessions.find(({ file }) => file === second);
  const attachedLabels = new Map((await controller.snapshot()).runs.map(({ id, label }) => [id, label]));
  assert.equal(attachedLabels.get(firstId), 'Mentett cím');
  assert.equal(attachedLabels.get(custom.id), 'Második cím');

  custom.label = 'Saját címke';
  fs.writeFileSync(configPath, JSON.stringify(config));
  const saved = fs.readFileSync(configPath, 'utf8');

  const reopened = localPanelController(configPath, options);
  t.after(() => reopened.controller.close());
  const labels = async () => (await reopened.controller.snapshot()).runs.map(({ id, label }) => [id, label]);
  const initial = await labels();
  assert.equal(new Map(initial).get(firstId), 'Mentett cím');
  assert.equal(new Map(initial).get(custom.id), 'Saját címke');
  assert(initial.some(([, label]) => label === 'Codex session'));

  fs.appendFileSync(index, title(61, 'Átnevezett cím'));
  assert.equal(new Map(await labels()).get(firstId), 'Átnevezett cím');
  fs.writeFileSync(first, 'Replaced source\n');
  assert.equal(new Map(await labels()).get(firstId), 'Codex session');
  assert.equal(fs.readFileSync(configPath, 'utf8'), saved);
});

test('local HTTP flow confirms individually, retains a mixed success, and edits only registered display state', async (t) => {
  const { base, root } = await workspace(t);
  const home = path.join(base, 'codex-home');
  const configPath = path.join(home, 'crack', 'panel.json');
  const valid = rollout(home, uuid(1), root);
  const changed = rollout(home, uuid(2), root);
  const { controller, local } = localPanelController(configPath, { env: { CODEX_HOME: home } });
  const { server, token, port } = await startServer({ controller, local });
  t.after(() => { controller.close(); server.closeAllConnections(); return new Promise((resolve) => server.close(resolve)); });
  const origin = 'http://127.0.0.1:' + port;
  const post = (route, body, extra = {}) => fetch(origin + route, {
    method: 'POST', headers: { Origin: origin, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', ...extra },
    body: JSON.stringify(body),
  });
  assert.equal((await post('/api/sessions/list', { view, refresh: true }, { Origin: 'https://other.invalid' })).status, 403);
  assert.equal((await post('/api/sessions/list?query=bad', { view, refresh: true })).status, 400);
  const listed = await (await post('/api/sessions/list', { view, refresh: true })).json();
  assert.equal(listed.matchCount, 2);
  assert.equal(fs.existsSync(configPath), false);
  const handles = listed.results.map((entry) => entry.handle);
  let result = await (await post('/api/sessions/connect', { view, handles, confirm: true })).json();
  assert.deepEqual(result.outcomes.map((item) => item.status), ['project-required', 'project-required']);
  assert.equal(fs.existsSync(configPath), false);
  assert(listed.results.every((entry) => !Object.hasOwn(entry, 'folder')));
  assert.equal((await post('/api/sessions/preview', { view, handles }, { Origin: 'https://other.invalid' })).status, 403);
  const oldPreview = await (await post('/api/sessions/preview', { view, handles })).json();
  const review = await (await post('/api/sessions/preview', { view, handles })).json();
  assert.deepEqual(review.projects, handles.map((handle) => ({ handle, folder: root })));
  assert.equal(fs.existsSync(configPath), false);
  assert.equal((await post('/api/sessions/connect', { view, handles, confirm: false, preview: review.preview })).status, 400);
  assert.equal((await post('/api/sessions/connect', { view, handles, confirm: true, preview: oldPreview.preview })).status, 409);
  assert.equal(fs.existsSync(configPath), false);
  fs.writeFileSync(changed, 'Source header replaced\n');
  result = await (await post('/api/sessions/connect', { view, handles, confirm: true, preview: review.preview })).json();
  assert.deepEqual(result.outcomes.map((item) => item.status).sort(), ['registered', 'source-changed']);
  const saved = fs.readFileSync(configPath, 'utf8');
  const config = JSON.parse(saved);
  assert.equal(config.sessions.length, 1);
  assert.equal(config.sessions[0].file, valid);
  const id = config.sessions[0].id;
  assert.equal((await post('/api/display/edit', { action: 'rename-session', id, label: 'Local label' })).status, 200);
  assert.equal((await post('/api/display/edit', { action: 'hide-session', id, hidden: true })).status, 200);
  assert.equal(fs.readFileSync(configPath, 'utf8'), saved);
  assert.equal(local.display().sessionLabels[id], 'Local label');
  assert.equal(local.display().hiddenSessions[id], true);
  const repeated = await (await post('/api/sessions/list', { view, refresh: true })).json();
  assert.deepEqual(repeated.results.map((item) => [item.id, item.unavailableReason]), [[uuid(2), 'unverified']]);
  assert.equal((await post('/api/sessions/remove', { id, confirm: true })).status, 200);
  assert(fs.existsSync(valid));
  assert.equal(local.display().sessionLabels[id], undefined);
  assert.equal(local.display().hiddenSessions[id], undefined);
});

test('one preview can confirm multiple new projects and rejects a replaced folder', async (t) => {
  const { base, root, outside } = await workspace(t);
  const home = path.join(base, 'codex-home');
  const configPath = path.join(home, 'crack', 'panel.json');
  const third = path.join(base, 'third-project');
  fs.mkdirSync(third);
  const a = rollout(home, uuid(51), root);
  const b = rollout(home, uuid(52), outside);
  rollout(home, uuid(53), third);
  const { controller, local } = localPanelController(configPath, { env: { CODEX_HOME: home } });
  t.after(() => controller.close());
  const listed = await local.list({ view, refresh: true });
  const handles = listed.results.map((entry) => entry.handle);
  const review = local.preview({ view, handles });
  assert.deepEqual(new Set(review.projects.map((entry) => entry.folder)), new Set([root, outside, third]));
  assert.equal(fs.existsSync(configPath), false);

  fs.renameSync(third, path.join(base, 'previous-project'));
  fs.mkdirSync(third);
  const result = local.connect({ view, handles, confirm: true, preview: review.preview });
  assert.deepEqual(result.outcomes.map((item) => item.status).sort(), ['project-changed', 'registered', 'registered']);
  const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  assert.deepEqual(new Set(config.sessions.map(({file}) => file)), new Set([a, b]));
  assert.deepEqual(new Set(config.workspaces.map(({root: folder}) => folder)), new Set([root, outside]));
});

test('managed panel challenges and browser tickets are bounded and single-use', () => {
  const secret = 'a'.repeat(64);
  const nonce = 'b'.repeat(64);
  const proof = crypto.createHmac('sha256', secret).update('client:' + nonce).digest('hex');
  let now = 0;
  const tickets = createLauncherTickets(secret, () => now);
  assert.equal(tickets.issue(nonce, proof), null);
  const server = tickets.challenge(nonce);
  assert.equal(server, crypto.createHmac('sha256', secret).update('server:' + nonce).digest('hex'));
  assert.equal(tickets.issue(nonce, 'c'.repeat(64)), null);
  const ticket = tickets.issue(nonce, proof);
  assert.equal(tickets.issue(nonce, proof), null);
  assert(tickets.consume(ticket));
  assert(!tickets.consume(ticket));
  tickets.challenge(nonce);
  const expired = tickets.issue(nonce, proof);
  now = 30_001;
  assert(!tickets.consume(expired));
});

