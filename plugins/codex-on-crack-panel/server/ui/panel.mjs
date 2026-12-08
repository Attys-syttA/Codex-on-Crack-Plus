// Build panel renderer, shared by the localhost fallback and the MCP App.
//
// A transport supplies data and actions; this module only renders. Every
// string from the controller is inserted as text, never as HTML.
//
// transport = {
//   kind: 'http' | 'mcp', pollMs,
//   state(), artifact(reviewId, side, hash) -> url,
//   decide(body), launchPreview(profileId), launch(body), cancel(body),
//   resumePreview(runId), resume(body), demoRevise(body),
//   useDemo?(on)       // MCP only: switch to the separate demo controller
//   preferences?()     // MCP only: view preferences from the last state call
//   host?              // MCP only: capability-gated host features (host.mjs)
// }
//
// Without `host` (the localhost fallback, or a host that advertises nothing)
// the host-only controls are simply not rendered.

function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key === 'dataset') Object.assign(node.dataset, value);
    // CSSOM, not a style attribute: the localhost CSP blocks inline style attributes.
    else if (key === 'style') node.style.cssText = value;
    else node.setAttribute(key, value === true ? '' : String(value));
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

// ---------------------------------------------------------------- formatting

const nf = new Intl.NumberFormat(undefined);
const huActivityDate = new Intl.DateTimeFormat('hu-HU', { dateStyle: 'short' });
const huActivityTime = new Intl.DateTimeFormat('hu-HU', { hour: '2-digit', minute: '2-digit' });

function activityTimestamp(iso, stacked = false) {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const date = huActivityDate.format(ms);
  const time = huActivityTime.format(ms);
  return h('time', { datetime: iso }, date, ' ', stacked ? h('span', { class: 'activity-clock', text: time }) : time);
}

function tokens(n) {
  if (!Number.isSafeInteger(n)) return null;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M`;
  if (n >= 10_000) return `${(n / 1000).toFixed(n >= 100_000 ? 0 : 1)}k`;
  return nf.format(n);
}
function duration(ms) {
  if (!Number.isFinite(ms)) return null;
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, '0')}s`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
}
function clock(iso) {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—';
}
function ago(iso, hu = false, dateLocale = hu ? 'hu-HU' : undefined) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 45) return hu ? 'épp most' : 'just now';
  if (s < 3600) return `${Math.round(s / 60)} ${hu ? 'perce' : 'min ago'}`;
  if (s < 86400) return `${Math.round(s / 3600)} ${hu ? 'órája' : 'h ago'}`;
  return new Date(t).toLocaleDateString(dateLocale);
}
const usd = (n) => (typeof n === 'number' && Number.isFinite(n) ? `$${n.toFixed(2)}` : null);
const title = (s) => String(s ?? '').replace(/[-_]/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

// Tones stay neutral except where the state itself is a warning or failure.
const RUN_STATE = {
  idle: ['Between turns', '', 'Két forduló között'], observed: ['Observed', '', 'Megfigyelt'],
  completed: ['Completed', '', 'Befejezve'],
  failed: ['Failed', 'bad', 'Sikertelen'],
  running: ['Running', 'live', 'Fut'],
  'running-observed': ['Activity recorded from log', '', 'Aktivitás a naplóban'],
  starting: ['Starting', 'live', 'Indul'],
  unavailable: ['Unavailable', 'warn', 'Nem érhető el'],
  unreadable: ['Unreadable · refused', 'bad', 'A napló nem olvasható'],
};
const REVIEW_STATE = {
  feedback_received: ['Feedback saved', 'ok', 'Visszajelzés mentve'],
  awaiting_evidence: ['Awaiting evidence', '', 'Anyagra vár'],
  ready_for_review: ['Ready for your review', 'live', 'Ellenőrzésre vár'],
  changes_requested: ['Changes requested', 'warn', 'Módosítás kérve'],
  approved: ['Approved', 'ok', 'Jóváhagyva'],
};
const ROUTE_STATUS = {
  verified: ['Controller verified', 'ok', 'A vezérlő ellenőrizte'],
  recorded: ['Recorded evidence', '', 'Rögzített igazolás'],
  unknown: ['Unknown', '', 'Ismeretlen'],
  unreadable: ['Receipt refused', 'bad', 'Az igazolás elutasítva'],
  unverified: ['Configured · unverified', '', 'Beállítva · ellenőrizetlen'],
  'available-unverified': ['Available · unverified', '', 'Elérhető · ellenőrizetlen'],
  unavailable: ['Unavailable', 'bad', 'Nem érhető el'],
  failed: ['Failed', 'bad', 'Sikertelen'],
  'not-configured': ['Not configured', '', 'Nincs beállítva'],
  'host-only': ['Host action only', '', 'A Codex intézi'],
  demo: ['Demo', '', 'Bemutató'],
};
const CHANNEL = {
  'local-ui': 'Local panel client (session token)',
  'mcp-app': 'Codex app view (host-recorded)',
  'demo-ui': 'Demo decision',
};
const GATE = { 'early-design': 'Early design gate', visual: 'Visual check', final: 'Final acceptance' };

const MODE = { solo: 'Solo lead', 'external-lead': 'Lead + native worker' };
const LIVE = new Set(['running', 'starting']);

function dot(tone = '', pulse = false) {
  return h('span', { class: `dot ${tone} ${pulse ? 'pulse' : ''}`.trim(), 'aria-hidden': 'true' });
}
function dotFor(state) {
  return dot(RUN_STATE[state]?.[1] ?? '', LIVE.has(state));
}
// A state as a dot and plain text; colour only carries warning and failure.
function status(map, key, hu) {
  const [label, tone, magyar] = map[key] ?? [title(key), ''];
  return h('span', { class: `status ${tone}`.trim() }, dot(tone, map === RUN_STATE && LIVE.has(key)), hu ? magyar ?? label : label);
}
// Inline items separated by a quiet middle dot.
function line(cls, ...items) {
  return h('div', { class: `line ${cls}`.trim() }, items.flat().filter((item) => item !== null && item !== undefined && item !== false && item !== '')
    .map((item) => (item instanceof Node ? item : h('span', { text: String(item) }))));
}
function section(label, aside, ...body) {
  return h('section', { class: 'section', 'aria-label': label },
    h('div', { class: 'section-head' }, h('h3', { text: label }), aside ? h('span', { class: 'aside', text: aside }) : null),
    ...body);
}

// Small local icons; no network fonts or image dependencies.
const ICONS = {
  layers: 'M3 7l9-4 9 4-9 4-9-4zm0 5l9 4 9-4M3 17l9 4 9-4',
  arrow: 'M5 12h14m-5-5l5 5-5 5',
  check: 'M5 12l4 4L19 6',
  clock: 'M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0',
  code: 'M8 5l-6 7 6 7m8-14l6 7-6 7m-3-15l-2 16',
  activity: 'M2 12h4l3-8 6 16 3-8h4',
  review: 'M8 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V9M8 12l3 3L21 3',
};
function icon(name, cls = '') {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [key, value] of Object.entries({viewBox:'0 0 24 24',fill:'none',stroke:'currentColor','stroke-width':'1.5','stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true',class:`icon ${cls}`})) svg.setAttribute(key,value);
  const path = document.createElementNS(svg.namespaceURI, 'path');
  path.setAttribute('d', ICONS[name] ?? ICONS.layers); svg.append(path); return svg;
}
function modelName(model) {
  return ({'gpt-6-astra':'Astra', 'gpt-6-sol':'Sol 6', 'claude-opus-5-5':'Opus 5.5', 'claude-sonnet-5-5':'Sonnet 5.5', 'deepseek/deepseek-v4.1-flash':'Flash 4.1'})[model] ?? model ?? 'Not reported';
}

// ---------------------------------------------------------------- app

export function mountPanel(root, transport) {
  const browser = transport.kind === 'http';
  let hu = transport.locale === 'hu';
  let localeSeen = false;
  const savedDisplay = {};
  const themes = ['system', 'light', 'dark'];
  let theme = 'system';
  let themeSeen = false;
  let savingDisplay = false;
  const t = (en, magyar) => hu ? magyar : en;
  const notices = new Map([
    ['The current configuration could not be verified. Showing the last valid source registrations.', 'A jelenlegi konfiguráció ellenőrzése sikertelen. Az utolsó érvényes forrásregisztrációk láthatók.'],
    ['An earlier approval applied to different evidence and no longer counts.', 'Egy korábbi jóváhagyás másik ellenőrzési anyagra vonatkozott, ezért már nem érvényes.'],
    ['The evidence file changed on disk after it was submitted; review the current bytes.', 'Az ellenőrzési anyag fájlja a beküldés után megváltozott. Ellenőrizd a jelenlegi változatot.'],
    ['Demo: launching is disabled; demo runs never start paid work.', 'Mintanézet: az indítás ki van kapcsolva. A mintafutások nem indítanak fizetős munkát.'],
    ['Demo: no real process exists to cancel.', 'Mintanézet: nincs leállítható folyamat.'],
    ['Demo: resuming would start paid work, so it is disabled.', 'Mintanézet: a folytatás fizetős munkát indítana, ezért ki van kapcsolva.'],
    ['This run has already finished.', 'Ez a futás már befejeződött.'],
    ['Launching is off in the panel configuration.', 'Az indítás ki van kapcsolva a panel konfigurációjában.'],
    ['Launching is off in the panel configuration (launch.enabled is false).', 'Az indítás ki van kapcsolva a panel konfigurációjában.'],
    ['Still running.', 'A futás még tart.'],
    ['Only a successfully completed run can be resumed; the adapter refuses otherwise.', 'A folytatáshoz a futásnak sikeresen be kell fejeződnie.'],
    ['No resume prompt is registered for this profile.', 'Ehhez a profilhoz nincs folytatási utasítás regisztrálva.'],
    ['Another run of this profile is active or starting.', 'Ennek a profilnak egy másik futása aktív vagy éppen elindul.'],
    ['A run of this profile is already active or starting.', 'Ennek a profilnak egy futása már aktív vagy éppen elindul.'],
    ['The registered prompt is not readable.', 'A regisztrált utasítás nem olvasható.'],
    ['Observed only: this panel session did not start this run, so it cannot cancel it.', 'Megfigyelt futás. A leállítás a futást indító kliensben érhető el.'],
    ['Observed only: resume runs the panel did not launch from their own CLI.', 'Megfigyelt futás. A folytatás a futást indító parancssori kliensben érhető el.'],
    ['Starts one official Claude Code session on your subscription login. The reported cost is a list-price equivalent, not a bill; account quota is not visible here.', 'Egy Claude Code-munkamenetet indít a bejelentkezett előfizetéssel. A megjelenített költség listaár szerinti becslés. Az előfizetési keret itt nem látható.'],
    ['Resumes the same Claude session into a new run directory with the stored tool profile. The previous run is never rewritten.', 'Ugyanazt a Claude-munkamenetet folytatja új futási mappában, a mentett eszközprofillal. A korábbi futás adatai megmaradnak.'],
    ['Shows explicitly registered sessions, runs, and evidence. Session tool metadata, messages and plans depend on the source log; hidden reasoning and tool-output bodies are excluded. Usage is recorded counters; unknown stays unknown. Subscription list-price equivalents are not bills, and quota is not inferred.', 'A panel a regisztrált munkameneteket, futásokat és ellenőrzési anyagokat mutatja. Az eszközadatok, üzenetek és tervek a forrásnaplótól függenek. A rejtett gondolatmenet és az eszközkimenet tartalma kimarad. A használati adatok naplózott számlálók. A listaár szerinti érték becslés, az előfizetési keret itt nem látható.'],
  ]);
  function notice(text) {
    if (!hu || typeof text !== 'string') return text;
    const gate = text.match(/^Waiting for approval of “(.+)”(\.| for the current evidence\. The gate applies to resuming too\.)$/);
    if (gate) return gate[2] === '.' ? `Jóváhagyásra vár: „${gate[1]}”.`
      : `A jelenlegi anyag jóváhagyásra vár: „${gate[1]}”. A jóváhagyás a folytatáshoz is szükséges.`;
    const validation = text.match(/^The registered request does not validate \((\d+) problem\(s\)\)\.$/);
    if (validation) return `A regisztrált kérés ellenőrzése sikertelen (${validation[1]} probléma).`;
    return notices.get(text) ?? text;
  }
  const unknown = (text = t("unknown", "ismeretlen")) => h("span", { class: "unknown", text });
  const ui = {
    snapshot: null,
    signature: '',
    view: 'overview',
    runId: null,
    reviewId: null,
    projectId: null,
    reviewFilter: 'waiting',
    compare: 'side',
    overlay: 50,
    connection: 'connecting',
    lastOk: null,
    error: null,
    drafts: new Map(),
    images: new Map(),
    imageNodes: new Map(),
    failedImages: new Set(),
    open: new Set(),
    toast: null,
    timer: null,
    busy: false,
    // View preferences (defaults until the host's settings arrive), and what
    // the user has chosen in this view, which preferences never override.
    prefs: { defaultView: 'overview', showCompletedRuns: true, compareMode: 'side-by-side' },
    prefsSeen: false,
    showCompleted: null,
    touched: { view: false, compare: false },
    pendingRoute: null,
    activityFilter: 'all',
    activityLimit: 12,
    showHiddenSessions: false,
  };
  const host = transport.host ?? null;
  const local = () => ui.snapshot?.provenance === 'real' && ui.snapshot.workspaceDisplay ? transport.local : null;
  const refreshLocal = () => refresh({ force: true });
  const visibility = (id) => Object.hasOwn(ui.snapshot?.workspaceDisplay?.hiddenSessions ?? {}, id);
  const localAction = (name, key, handler, cls = '') => h('button', {
    class: ('button ' + cls).trim(), dataset: { key }, onclick: (event) => handler(event.currentTarget),
  }, name);

  function applyLocale(language) {
    hu = language === 'hu';
    if (browser) {
      document.documentElement.lang = hu ? 'hu' : 'en';
      document.title = t('CoC+ · Sessions', 'CoC+ · Munkamenetek');
    }
  }

  function applyTheme(value) {
    theme = value;
    document.documentElement.dataset.panelTheme = theme;
    transport.refreshFavicon?.(theme);
  }

  const displayBusy = () => savingDisplay || ui.connection === 'connecting';
  const canSaveDisplay = (name) => transport.savePreference && Object.hasOwn(ui.snapshot ?? {}, name);

  async function saveDisplayPreference(name, value, message) {
    savingDisplay = Boolean(canSaveDisplay(name));
    render();
    if (!savingDisplay) return;
    try {
      await transport.savePreference({ [name]: value });
      savedDisplay[name] = value;
    } catch (error) {
      toast(message + (error?.message ? ` ${error.message}` : ''), 'bad');
    } finally {
      savingDisplay = false;
      render();
    }
  }

  function changeLocale(language) {
    if (displayBusy() || ((language === 'hu') === hu && (!canSaveDisplay('language') || savedDisplay.language === language))) return;
    localeSeen = true;
    applyLocale(language);
    return saveDisplayPreference('language', language,
      t('The language preference could not be saved.', 'A nyelvi beállítást nem sikerült menteni.'));
  }

  function changeTheme(event) {
    const select = event.currentTarget;
    const value = select.value;
    if (displayBusy() || !themes.includes(value)) {
      select.value = theme;
      return;
    }
    themeSeen = true;
    applyTheme(value);
    return saveDisplayPreference('theme', value,
      t('The theme preference could not be saved.', 'A témabeállítást nem sikerült menteni.'));
  }

  function applyPreferences(prefs) {
    if (!prefs || typeof prefs !== 'object') return false;
    const next = {
      defaultView: ['overview', 'review', 'usage'].includes(prefs.defaultView) ? prefs.defaultView : ui.prefs.defaultView,
      showCompletedRuns: typeof prefs.showCompletedRuns === 'boolean' ? prefs.showCompletedRuns : ui.prefs.showCompletedRuns,
      compareMode: ['side-by-side', 'overlay'].includes(prefs.compareMode) ? prefs.compareMode : ui.prefs.compareMode,
    };
    // The default view applies once, when the first preferences arrive; a
    // later settings change never moves an open view.
    const first = !ui.prefsSeen;
    ui.prefsSeen = true;
    if (first && !ui.touched.view) ui.view = next.defaultView;
    if (JSON.stringify(next) === JSON.stringify(ui.prefs)) return first;
    ui.prefs = next;
    if (!ui.touched.compare) ui.compare = next.compareMode === 'overlay' ? 'overlay' : 'side';
    return true;
  }

  // Select a registered run or review (from an entrypoint argument, a deep
  // link, or a click). Unregistered ids select nothing and say so; nothing
  // here starts an action.
  function navigate(route) {
    if (!route) return false;
    if (!ui.snapshot || ui.snapshot.provenance === 'unconfigured') {
      if (!ui.snapshot) ui.pendingRoute = route;
      return false;
    }
    const s = ui.snapshot;
    if (route.runId && !s.runs.some((r) => r.id === route.runId)) {
      toast(t('The linked run is not registered in this panel.', 'A hivatkozott futás nincs csatlakoztatva ehhez a panelhez.'));
      return false;
    }
    if (route.reviewId && !s.reviews.some((r) => r.id === route.reviewId)) {
      toast(t('The linked review is not registered in this panel.', 'A hivatkozott ellenőrzés nincs csatlakoztatva ehhez a panelhez.'));
      return false;
    }
    if (['overview', 'review', 'usage'].includes(route.view)) ui.view = route.view;
    if (route.runId) {ui.runId = route.runId;ui.projectId=s.runs.find(r=>r.id===route.runId)?.workspaceId??null;}
    if (route.reviewId) {ui.reviewId = route.reviewId;ui.projectId=s.reviews.find(r=>r.id===route.reviewId)?.workspaceId??null;ui.reviewFilter='all';}
    ui.touched.view = true;
    render();
    return true;
  }
  function flushPendingRoute() {
    const pending = ui.pendingRoute;
    ui.pendingRoute = null;
    if (pending) navigate(pending);
  }

  // An explicit click on a run or review shares its bounded facts with the
  // host when the host accepts model context. Failures are not the user's
  // problem and change nothing in the view.
  function choose(kind, id) {
    if (kind === 'run') { ui.runId = id; ui.activityLimit = 12; }
    else ui.reviewId = id;
    render();
    if (host?.canShareContext()) Promise.resolve().then(() => host.shareSelection(ui.snapshot, { kind, id })).catch(() => {});
  }

  function toast(message, tone = '') {
    ui.toast = { message, tone };
    renderToast();
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => { ui.toast = null; renderToast(); }, 5200);
  }
  function renderToast() {
    document.querySelector('.toast')?.remove();
    if (ui.toast) document.body.append(h('div', { class: `toast ${ui.toast.tone}`, role: 'status', text: ui.toast.message }));
  }

  async function refresh({ force = false } = {}) {
    try {
      const next = await transport.state();
      ui.connection = 'live';
      ui.lastOk = new Date();
      ui.error = null;
      if (browser && !localeSeen) {
        localeSeen = true;
        if (next.language === 'en' || next.language === 'hu') {
          savedDisplay.language = next.language;
          applyLocale(next.language);
        }
      }
      if (browser && !themeSeen) {
        themeSeen = true;
        if (themes.includes(next.theme)) applyTheme(next.theme);
      }
      const prefsChanged = applyPreferences(transport.preferences?.());
      const signature = JSON.stringify({ ...next, generatedAt: null });
      if (force || prefsChanged || signature !== ui.signature) {
        ui.snapshot = next;
        ui.signature = signature;
        render();
        flushPendingRoute();
      } else {
        renderConnection();
      }
    } catch (error) {
      ui.connection = 'lost';
      ui.error = error?.message ?? t('Connection lost.', 'Megszakadt a kapcsolat.');
      render();
    }
  }

  function schedule() {
    clearTimeout(ui.timer);
    if (ui.stopped) return;
    ui.timer = setTimeout(async () => {
      if (document.visibilityState !== 'hidden') await refresh();
      schedule();
    }, transport.pollMs ?? 2500);
  }

  async function act(fn, success) {
    if (ui.busy) return null;
    ui.busy = true;
    render();
    try {
      const result = await fn();
      if (success) toast(typeof success === 'function' ? success(result) : success);
      await refresh({ force: true });
      return result;
    } catch (error) {
      toast(error?.message ?? t('The action failed.', 'A művelet sikertelen.'), 'bad');
      if (error?.code === 'stale_evidence') await refresh({ force: true });
      return null;
    } finally {
      ui.busy = false;
      render();
    }
  }

  // Preserve focus and caret across re-renders so a poll never eats typing.
  function render() {
    const active = document.activeElement;
    const key = active?.dataset?.key ?? null;
    const selection = key && 'selectionStart' in active ? [active.selectionStart, active.selectionEnd] : null;
    const scroll = window.scrollY;
    root.replaceChildren(view());
    if (key) {
      const again = root.querySelector(`[data-key="${CSS.escape(key)}"]`);
      if (again) {
        again.focus({ preventScroll: true });
        if (selection && 'setSelectionRange' in again) again.setSelectionRange(...selection);
      }
    }
    window.scrollTo(0, scroll);
    loadImages();
  }
  function renderConnection() {
    const node = root.querySelector('.conn');
    if (node) {
      node.className = `conn ${ui.connection}`;
      node.textContent = connectionText();
    }
  }
  function connectionText() {
    if (transport.kind === 'replay') return t('Recorded · offline', "Felvétel · offline");
    if (ui.connection === 'live') {
      if (ui.snapshot?.provenance === 'demo') return transport.kind === 'mcp' ? 'Example · Codex' : t('Example · localhost', "Példa · helyi kapcsolat");
      return transport.kind === 'mcp' ? 'Connected via Codex' : t('Connected · localhost', "Csatlakoztatva · helyi kapcsolat");
    }
    if (ui.connection === 'lost') return t('Disconnected', "Megszakadt a kapcsolat");
    return t('Connecting…', "Kapcsolódás…");
  }

  // ---------------------------------------------------------------- views

  // A native <details>; its open state survives re-renders and polls.
  function disclosure(key, summary, ...body) {
    const node = h('details', { class: 'disclosure', open: ui.open.has(key) },
      h('summary', { dataset: { key: `details-${key}` }, text: summary }),
      h('div', { class: 'disclosure-body' }, ...body));
    node.addEventListener('toggle', () => { if (node.open) ui.open.add(key); else ui.open.delete(key); });
    return node;
  }
  function notes(entries) {
    return h('dl', { class: 'notes' }, entries.filter(([, value]) => value !== null && value !== undefined && value !== '')
      .map(([label, value]) => h('div', {}, h('dt', { text: label }), h('dd', {}, value))));
  }

  function view() {
    let s = ui.snapshot;
    const shell = h('div', { class: 'shell' });
    shell.append(topbar(s));
    if (ui.connection === 'lost') {
      shell.append(h('div', { class: 'strip lost', role: 'alert' },
        h('span', { class: 'grow' }, h('strong', { text: t('Disconnected. ', "Megszakadt a kapcsolat. ") }),
          ui.lastOk ? hu ? `Utolsó ismert állapot: ${clock(ui.lastOk.toISOString())}. ` : `Showing the last state from ${clock(ui.lastOk.toISOString())}. ` : '',
          ui.error ?? ''),
        h('button', { class: 'button small', onclick: () => refresh({ force: true }) }, t('Retry', "Újrapróbálás"))));
    }
    if (!s) {
      shell.append(h('div', { class: 'loading' }, h('p', { class: 'muted', text: t('Connecting to the panel controller…', "Kapcsolódás a panelhez…") }),
        h('div', { class: 'skeleton', style: 'width:62%' }), h('div', { class: 'skeleton', style: 'width:40%' }), h('div', { class: 'skeleton', style: 'width:54%' })));
      return shell;
    }
    if (s.provenance === 'unconfigured') {
      shell.append(unconfigured(s));
      return shell;
    }
    if (s.sourceProblem) shell.append(h('div', { class: 'strip lost', role: 'status', text: notice(s.sourceProblem) }));
    if (s.provenance === 'demo') {
      shell.append(h('div', { class: 'strip demo' },
        h('span', { class: 'grow' }, h('strong', { text: t('Demo data. ', "Mintaadatok. ") }),
          t('Explore an example build. No models are running and no usage is charged.', "Ez egy mintaprojekt. A bemutató nem indít modellhívást.")),
        transport.useDemo ? h('button', { class: 'button ghost small', onclick: () => switchDemo(false) }, t('Leave demo', "Kilépés a bemutatóból")) : null));
    }
    if (s.workspaceDisplay) {
      const w = s.workspaceDisplay;
      const label = (map, id, fallback) => Object.hasOwn(map, id) ? map[id] : fallback;
      s = {
        ...s,
        workspaces: s.workspaces.map((item) => ({ ...item, label: label(w.workspaceLabels, item.id, item.label) })),
        runs: s.runs.map((run) => ({
          ...run, label: label(w.sessionLabels, run.id, run.label), workspace: label(w.workspaceLabels, run.workspaceId, run.workspace),
        })),
      };
      if (!w.available) shell.append(h('p', { class: 'strip lost', role: 'status' }, t('Saved display settings are unavailable.', "A mentett megjelenítési beállítások nem érhetők el.")));
    }
    shell.append(projectTabs(s));
    s=projectScope(s,ui.projectId);
    shell.append(viewTabs(s));
    if (ui.view === 'review') shell.append(reviewView(s));
    else if (ui.view === 'usage') shell.append(usageView(s));
    else shell.append(overview(s));
    return shell;
  }

  function projectScope(s,id) {
    if(!id)return {...s,runs:[],reviews:[],phases:[],profiles:[],routes:[]};
    const label=s.workspaces.find(w=>w.id===id)?.label;
    const runs=s.runs.filter(r=>r.workspaceId===id||(!r.workspaceId&&r.workspace===label));
    return {...s,runs,routes:s.workspaceRoutes?.[id]??[],reviews:s.reviews.filter(r=>r.workspaceId===id),phases:s.phases.map(p=>({...p,runs:p.runs.filter(id=>runs.some(r=>r.id===id))})).filter(p=>p.runs.length),profiles:s.profiles.filter(p=>p.workspaceId?p.workspaceId===id:p.workspace===id||p.workspace===label)};
  }
  function projectTabs(s) {
    if(!s.workspaces.some(w=>w.id===ui.projectId)) {
      ui.projectId=s.runs.find(r=>r.id===ui.runId)?.workspaceId??s.reviews.find(r=>r.id===ui.reviewId)?.workspaceId??s.workspaces.find(w=>s.runs.some(r=>r.workspaceId===w.id)||s.reviews.some(r=>r.workspaceId===w.id))?.id??s.workspaces[0]?.id??null;
    }
    return h('nav',{class:'project-tabs','aria-label':t('Workspaces', "Projektek")},s.workspaces.map(w=>{
      const waiting=s.reviews.filter(r=>(!w.id||r.workspaceId===w.id)&&r.state==='ready_for_review').length;
      return h('button',{class:'project-tab','aria-pressed':String(ui.projectId===w.id),dataset:{key:`project-${w.id??'all'}`},onclick:()=>{ui.projectId=w.id;ui.runId=null;ui.reviewId=null;render();}},s.workspaces.some(other=>other.id!==w.id&&other.label===w.label)?w.label+' · '+w.id.slice(-6):w.label,waiting?h('span',{class:'count',text:String(waiting)}):null);
    }));
  }

  function languageControls() {
    if (!browser) return null;
    return h('div', { class: 'language-controls', role: 'group', 'aria-label': t('Interface language', 'A felület nyelve') },
      ['en', 'hu'].map((language) => h('button', {
        type: 'button', class: 'button small', lang: language,
        'aria-label': language === 'hu' ? 'Magyar' : 'English',
        'aria-pressed': String((language === 'hu') === hu),
        'aria-disabled': displayBusy() ? 'true' : null,
        dataset: { key: `language-${language}` }, onclick: () => changeLocale(language),
      }, language.toUpperCase())));
  }

  function themeControl() {
    if (!browser) return null;
    const label = t('Theme', 'Téma');
    return h('label', { class: 'theme-control' }, label,
      h('select', {
        class: 'button small', 'aria-label': label, 'aria-disabled': displayBusy() ? 'true' : null,
        dataset: { key: 'appearance-theme' }, onchange: changeTheme,
      },
      [
        ['system', t('System', 'Rendszer')],
        ['light', t('Light', 'Világos')],
        ['dark', t('Dark', 'Sötét')],
      ].map(([value, name]) => h('option', { value, selected: value === theme }, name))));
  }

  function topbar(s) {
    // Offered only when the host reports the current mode and allows another.
    const display = host?.displayToggle() ?? null;
    const count = s?.workspaces?.length ?? 0;
    const flows = local();
    const browserControls = browser ? h('div', { class: 'browser-controls' },
      flows ? localAction(t('Connect sessions', "Munkamenet csatlakoztatása"), 'local-connect',
        (trigger) => flows.connect(trigger, refreshLocal), 'primary local-connect') : null,
      h('div', { class: 'appearance-controls' }, languageControls(), themeControl())) : null;
    return h('header', { class: 'topbar' },
      h('div', { class: 'titlebar' },
        transport.banner
          ? h('h1', { class: 'brand-heading' },
            h('img', { src: transport.banner, alt: 'Codex on Crack Plus', width: 1916, height: 821 }),
            transport.version ? h('span', { class: 'panel-version', text: `Panel v${transport.version}` }) : null)
          : h('h1', { text: 'Codex on Crack' }),
        s && s.provenance !== 'unconfigured' ? h('span', { class: 'sub', text: `${count} ${t(count === 1 ? 'project' : 'projects', 'projekt')}` }) : null,
        h('span', { class: 'spacer' }),
        transport.useDemo && s?.provenance !== 'demo' && s?.provenance !== 'unconfigured' ? h('button', {class:'button ghost small', onclick:()=>switchDemo(true)}, t('Explore demo', 'Minta megnyitása')) : null,
        h('span', { class: `conn ${ui.connection}`, role: 'status', text: connectionText() }),
        browserControls,
        display ? h('button', {
          class: 'button ghost small display-mode', dataset: { key: 'display-mode' },
          onclick: () => host.requestDisplayMode(display.target).then(() => render(), () => toast(t('The host kept the current display mode.', 'A megjelenítési mód nem változott.'))),
        }, display.label) : null),
      );
  }

  function viewTabs(s) {
    const waiting = s?.reviews?.filter((r) => r.state === 'ready_for_review').length ?? 0;
    const tab = (id, label, extra = null) => h('button', {
      class: 'tab', role: 'tab', 'aria-selected': String(ui.view === id),
      dataset: { key: `tab-${id}` }, onclick: () => { ui.view = id; ui.touched.view = true; render(); },
    }, label, extra);
    return h('nav', { class: 'tabs', role: 'tablist', 'aria-label': t('Workspace views', "Panelnézetek") },
      tab('overview', t('Overview', "Áttekintés")),
      tab('review', t('Review', "Ellenőrzés"), waiting ? h('span', { class: 'count', 'aria-label': `${waiting} ${t("waiting", "válaszra vár")}`, text: String(waiting) }) : null),
      tab('usage', t('Usage & routes', "Használat és útvonalak")));
  }

  function unconfigured(s) {
    return h('div', { class: 'welcome' },
      h('div', {class:'welcome-symbol'}, icon('layers')),
      h('p', {class:'welcome-label', text:'Codex on Crack'}),
      h('h2', {text:t('Your build, in view.', "Munkamenetek áttekintése")}),
      h('p', {class:'welcome-copy', text:t('Follow the plan, see what each model is doing, and review the result. All alongside your conversation.', "Itt követheted a futásokat, a modellhasználatot és az ellenőrzésre beküldött munkát.")}),
      h('div', {class:'welcome-actions'},
        host?.canDiscuss() ? h('button', {class:'button primary',onclick:openConnect}, 'Connect this project',icon('arrow')) : null,
        transport.useDemo ? h('button', {class:`button ${host?.canDiscuss() ? '' : 'primary'}`, onclick:()=>switchDemo(true)}, 'Explore an example', icon('arrow')) : null,
        h('button', {class:'button', onclick:()=>refresh({force:true})}, t('Check connection', "Kapcsolat ellenőrzése"))),
      h('div', {class:'welcome-steps'},
        [['01',t('Plan together', "Tervezés"),t('Agree on the work and choose your models.', "Egyeztessétek a feladatot és a modelleket.")],['02',t('Follow the handoffs', "Futások követése"),t('See the lead, workers, and recorded activity.', "Tekintsd át a vezető ügynök, a társügynökök és az eszközök tevékenységét.")],['03',t('Review the result', "Eredmények ellenőrzése"),t('Compare evidence and give precise feedback.', "Nézd meg a beküldött anyagot, és adj visszajelzést.")]].map(([n,t,d])=>h('div', {}, h('span',{class:'step-number',text:n}),h('h3',{text:t}),h('p',{text:d})))),
      h('div', {class:'setup-note'}, icon('code'),h('div',{},
        h('strong',{text:(s.problems?.length ?? 0)>1 ? t('Reconnect your workspace', "A projekt újracsatlakoztatása") : t('Connect your first project', "Első projekt csatlakoztatása")}),
        h('p',{text:t('Ask in chat: “Connect this project to the build panel.” The example is separate from your real work.', "A Munkamenet csatlakoztatása gombbal kapcsolhatsz helyi Codex-beszélgetést a panelhez.")}),
        disclosure('setup-details',t('Connection details', "Kapcsolati részletek"),
          s.configPath ? h('p',{},t('Configuration: ', "Konfiguráció: "),h('code',{text:s.configPath})) : null,
          ...(s.problems??[]).map(p=>h('p',{class:'small muted',text:p}))))));
  }

  function openConnect() {
    const text = 'Connect the project in this conversation to the build panel. Preserve existing registrations and keep launching disabled.';
    dialog({heading:'Connect this project in chat?',confirm:'Send message',
      body:[h('p',{class:'muted small',text:'The assistant will check this project and the panel configuration. This sends the following request to your conversation.'}),h('div',{class:'callout message',text})],
      onConfirm:()=>act(()=>host.discuss(text),'Sent to the conversation. Refresh after the configuration is ready.'),
    });
  }

  async function switchDemo(on) {
    await transport.useDemo(on);
    ui.runId = null;
    ui.reviewId = null;
    ui.view = 'overview';
    await refresh({ force: true });
  }

  // ---------------------------------------------------------------- overview

  // Completed runs follow the preference unless the user toggled them here.
  const showingCompleted = () => ui.showCompleted ?? ui.prefs.showCompletedRuns;
  const listed = (s) => s.runs.filter((r) => showingCompleted() || r.state !== 'completed' || r.id === ui.runId);

  function overview(s) {
    const localFlows = local();
    const hidden = s.runs.filter((run) => run.kind === 'session' && visibility(run.id));
    if (localFlows && !ui.showHiddenSessions) {
      s = { ...s, runs: s.runs.filter((run) => !hidden.includes(run)) };
    }
    const project = s.workspaces.find((item) => item.id === ui.projectId);
    const manage = localFlows ? h('div', { class: 'local-actions sidebar-tools' },
      project ? localAction(t('Project label…', "Projekt átnevezése…"), 'project-label', (trigger) => localFlows.edit(trigger, refreshLocal, {
        action: 'rename-project', id: project.id, label: project.label,
      }), 'small') : null,
      hidden.length ? localAction(ui.showHiddenSessions ? t('Hide hidden sessions', "Rejtett munkamenetek elrejtése") : t('Show hidden sessions', "Rejtett munkamenetek megjelenítése"), 'show-hidden-sessions',
        () => { ui.showHiddenSessions = !ui.showHiddenSessions; render(); }, 'small') : null) : null;
    if (!ui.runId || !s.runs.some((r) => r.id === ui.runId)) {
      const visible = showingCompleted() ? s.runs : s.runs.filter((r) => r.state !== 'completed');
      ui.runId = visible.find((r) => r.state.startsWith('running'))?.id ?? visible[0]?.id ?? s.runs[0]?.id ?? null;
    }
    const run = s.runs.find((r) => r.id === ui.runId) ?? null;
    const detail = h('div', { class: 'detail' });
    if (run) detail.append(...runDetail(s, run));
    else detail.append(h('div', { class: 'empty' }, h('h2', { text: t('No runs yet', "Még nincs csatlakoztatott munkamenet") }),
      h('p', { text: localFlows ? t('Find a local Codex session with Connect sessions.', "A Munkamenet csatlakoztatása gombbal kereshetsz a helyi Codex-munkamenetek között.")
        : t('Register a run directory in the panel configuration, or launch a registered profile once its gate is approved.',
          'Regisztrálj egy futási mappát a panel konfigurációjában, vagy indíts előzetesen jóváhagyott profilt.') })));
    return h('div', { class: 'build-workspace' }, buildProgress(s), h('div', { class: 'split' }, h('aside', { class: 'sidebar' }, h('div',{class:'sidebar-caption',text:t('Build outline', "Projektek és futások")}), manage, hierarchy(s), launch(s)), detail));
  }

  function buildProgress(s) {
    const phases = s.phases.map(phase=>{
      const runs = s.runs.filter(r=>phase.runs.includes(r.id));
      const state = runs.some(r => ['failed', 'unreadable'].includes(r.state)) ? 'failed'
        : runs.some(r => LIVE.has(r.state)) ? 'running'
        : runs.some(r => r.state === 'running-observed') ? 'running-observed'
        : runs.length && runs.every(r => r.state === 'completed') ? 'completed'
        : runs.some(r => r.state === 'idle') ? 'idle'
        : runs.some(r => r.state === 'observed') ? 'observed' : 'unavailable';
      return {phase,runs,state};
    });
    const waiting = s.reviews.filter(r=>r.state==='ready_for_review');
    return h('section',{class:'build-progress','aria-label':t('Build progress', "A munka állapota")},
      h('div',{class:'phase-track'},phases.map(({phase,runs,state},index)=>h('button',{
        class:`phase-step ${state}`, 'aria-pressed':String(runs.some(r=>r.id===ui.runId)),
        dataset:{key:`phase-${index}`},onclick:()=>{if(runs[0]) choose('run',runs[0].id);},
      },h('span',{class:'phase-symbol'},state==='completed'?icon('check'):String(index+1).padStart(2,'0')),
        h('span',{class:'row-text'},h('span',{class:'title',text:phase.name==='unphased'?t('Other runs', "Egyéb futások"):title(phase.name)}),h('span',{class:'meta',text:RUN_STATE[state]?.[hu ? 2 : 0]??title(state)}))))),
      waiting.length?h('button',{class:'attention-link',onclick:()=>{ui.view='review';ui.touched.view=true;choose('review',waiting[0].id);}},icon('review'),h('span',{},h('strong',{text:hu ? `${waiting.length} kérdés vár ellenőrzésre` : `${waiting.length} review${waiting.length===1?'':'s'} ready`}),h('span',{text:t('Your feedback is next', 'A visszajelzésedre vár')})),icon('arrow')):null);
  }

  function hierarchy(s) {
    if(ui.projectId || s.workspaces.length<2)return runHierarchy(s);
    return h('div', {class:'project-tree'},s.workspaces.map(w=>{
      const scoped=projectScope(s,w.id);if(!scoped.runs.length)return null;
      return h('section',{},h('button',{class:'project-heading',onclick:()=>{ui.projectId=w.id;ui.runId=null;render();}},w.label),runHierarchy(scoped));
    }));
  }

  function runHierarchy(s) {
    const tree = h('nav', { class: 'tree', 'aria-label': t('Phases and agents', "Szakaszok és ügynökök") });
    if (!s.runs.length) {
      tree.append(h('div', { class: 'group', text: t('Runs', "Futások") }), h('p', { class: 'muted small pad', text: t('Nothing registered.', "Nincs regisztrált futás.") }));
      return tree;
    }
    const shown = new Set(listed(s).map((r) => r.id));
    const hidden = s.runs.length - shown.size;
    for (const phase of s.phases) {
      if (!phase.runs.some((id) => shown.has(id))) continue;
      tree.append(h('div', { class: 'group', text: phase.name === 'unphased' ? t('Other runs', "Egyéb futások") : title(phase.name) }));
      for (const runId of phase.runs) {
        const run = s.runs.find((r) => r.id === runId);
        if (!run || !shown.has(run.id)) continue;
        tree.append(h('button', {
          class: 'row', 'aria-pressed': String(ui.runId === run.id), dataset: { key: `run-${run.id}` },
          onclick: () => choose('run', run.id),
        },
        dotFor(run.state),
        h('span', { class: 'row-text' },
          h('span', { class: 'title', text: run.label }),
          h('span', { class: 'meta', text: [run.model ?? t('model unknown', "ismeretlen modell"), RUN_STATE[run.state]?.[hu ? 2 : 0] ?? title(run.state)].join(' · ') })),
        h('span', { class: 'aside num', text: duration(run.timing.elapsedMs) ?? '' })));
        const kids = [];
        for (const worker of run.workers) {
          kids.push(h('div', { class: 'leaf' }, dot(),
            h('span', { class: 'row-text' }, h('span', { class: 'title', text: `${t("Worker", "Társügynök")} · ${worker.id}` }), h('span', { class: 'meta', text: `${worker.model} · ${worker.status} · ${t('recorded result', 'naplózott eredmény')}` }))));
        }
        for (const request of run.hostRequests) {
          kids.push(h('div', { class: 'leaf' }, dot('hollow'),
            h('span', { class: 'row-text' }, h('span', { class: 'title', text: title(request.action) }), h('span', { class: 'meta', text: t('Host request · not executed by the panel', 'Gazdaalkalmazásnak szóló kérés') }))));
        }
        if (kids.length) tree.append(h('div', { class: 'children' }, kids));
      }
    }
    const completed = s.runs.filter((r) => r.state === 'completed').length;
    if (hidden > 0 || (completed > 0 && ui.showCompleted === true && !ui.prefs.showCompletedRuns)) {
      tree.append(h('button', {
        class: 'button ghost small tree-toggle', dataset: { key: 'toggle-completed' },
        onclick: () => { ui.showCompleted = !showingCompleted(); render(); },
      }, hidden > 0 ? `Show ${hidden} completed` : t('Hide completed', "Befejezettek elrejtése")));
    }
    return tree;
  }

  function launch(s) {
    if (!s.profiles.length) return null;
    const launchLabel = t('Launch', 'Indítás');
    const box = h('section', { class: 'launch', 'aria-label': launchLabel },
      h('div', { class: 'group' }, launchLabel, h('span', { class: 'group-aside', text: s.launchEnabled ? t('Enabled', 'Engedélyezve') : t('Off', 'Kikapcsolva') })));
    for (const profile of s.profiles) {
      const gate = profile.gate;
      box.append(h('div', { class: 'profile' },
        h('div', { class: 'profile-head' },
          h('span', { class: 'row-text' }, h('span', { class: 'title', text: profile.label }),
            h('span', { class: 'meta', text: `${profile.model} · ${profile.mode} · ${profile.toolProfile} ${t('tools', 'eszközök')}` })),
          h('button', {
            class: 'button primary small', disabled: !profile.launch.allowed || ui.busy,
            onclick: () => openLaunch(profile.id),
          }, t('Launch…', 'Indítás…'))),
        gate.reviewId ? h('p', { class: `gate ${gate.satisfied ? '' : 'warn'}`.trim() }, dot(gate.satisfied ? 'ok' : 'warn'),
          `${gate.satisfied ? t('Gate approved', 'Jóváhagyva') : t('Waiting on gate', 'Jóváhagyásra vár')} · ${gate.title} · ${gate.enforcement === 'controller-enforced' ? t('controller-enforced', 'a vezérlő ellenőrzi') : gate.enforcement ?? t('gate', 'jóváhagyási feltétel')}`) : null,
        profile.launch.reasons.length ? h('ul', { class: 'reasons' }, profile.launch.reasons.map((reason) => h('li', { class: 'reason', text: notice(reason) }))) : null));
    }
    return box;
  }

  function runDetail(s, run) {
    const usage = run.usage.models;
    const showSessionFacts = browser && run.kind === 'session';
    const origin = run.origin === 'controller'
      ? run.owned ? t('Started by this panel', 'Ez a panel indította') : t('Started by the panel earlier', 'Korábban a panel indította')
      : t('Observed only', "Megfigyelt munkamenet");
    const parts = [
      h('header', { class: 'detail-head', 'aria-label': t('Selected run', "Kiválasztott futás") },
        h('div', { class: 'grow' },
          h('h2', { text: run.label }),
          line('subline', showSessionFacts && run.sourceMissing
            ? h('span', { class: 'status warn' }, dot('warn'), t('Missing log', 'Hiányzó napló'))
            : status(RUN_STATE, run.state, hu),
            showSessionFacts ? null : run.model ?? unknown(t('model unknown', "ismeretlen modell")),
            run.phase ? `${title(run.phase)} ${t('phase', 'szakasz')}` : null,
            run.failureKind ? h('span', { class: 'status bad', text: run.failureKind.replaceAll('_', ' ') }) : null)),
        runActions(run)),
      showSessionFacts ? sessionFacts(run) : null,
      showSessionFacts && run.sourceMissing
        ? section(t('Observation data', 'Megfigyelési adatok'), null, h('p', { class: 'muted' },
          t('The log is currently unavailable. The registration is still saved.', 'A napló jelenleg nem érhető el. A csatlakoztatás megmaradt.')))
        : runMetrics(run),
      run.kind==='session'||run.kind==='provider-review' ? null : orchestration(s, run),
      workflow(s, run),
      h('dl', { class: 'facts-row' },
        fact(t('Origin', "Forrás"), origin),
      run.mode ? fact(t('Mode', "Mód"), hu ? ({ solo: 'Önálló vezető', 'external-lead': 'Vezető és natív társügynök' })[run.mode] ?? run.mode : MODE[run.mode] ?? run.mode) : null,
        run.toolProfile ? fact(t('Tools', "Eszközök"), run.toolProfile) : null,
        fact(t('API-active time', "Aktív API-idő"), duration(run.timing.activeMs) ?? unknown(t('not reported', "nincs adat"))),
        fact(t('Started', 'Kezdés'), browser ? activityTimestamp(run.startedAt) ?? unknown(t('not reported', 'nincs adat'))
          : run.startedAt ? `${clock(run.startedAt)} · ${ago(run.startedAt)}` : unknown()),
        showSessionFacts ? fact(t('Last activity', 'Utolsó tevékenység'), activityTimestamp(run.lastActivityAt) ?? unknown(t('not reported', 'nincs adat'))) : null),
    ];
    const localFlows = local();
    if (localFlows && run.kind === 'session') {
      const manage = (name, key, action, attrs = {}, cls = '') => localAction(name, key, (trigger) =>
        localFlows.edit(trigger, refreshLocal, { action, id: run.id, ...attrs }), cls);
      parts.splice(1, 0, h('div', { class: 'local-actions session-tools' },
        run.state === 'unavailable' ? localAction(t('Reconnect…', "Újracsatlakoztatás…"), 'local-reconnect', (trigger) =>
          localFlows.connect(trigger, refreshLocal, run.id), 'primary') : null,
        manage(t('Session label…', "Munkamenet átnevezése…"), 'session-label', 'rename-session', { label: run.label }),
        manage(visibility(run.id) ? t('Show session', "Munkamenet megjelenítése") : t('Hide session…', "Munkamenet elrejtése…"), 'session-hide', 'hide-session', { hidden: !visibility(run.id) }),
        manage(t('Remove registration…', "Csatlakoztatás törlése…"), 'session-remove', 'remove', {}, 'local-danger')));
    }
    if (run.errors.length) {
      const errors = run.errors;
      const notice = showSessionFacts && run.sourceMissing
        ? h('div', { class: 'notice warn', role: 'status' }, t('The session log is missing. To reconnect, select the same session.',
          'A munkamenet naplója hiányzik. Újracsatlakoztatáshoz válaszd ki ugyanezt a munkamenetet.'))
        : h('div', { class: 'notice bad', role: 'status' }, h('strong', { text: t('Run reported problems: ', 'A futás problémái: ') }), errors.join(' · '));
      if (showSessionFacts && run.sourceMissing) parts.splice(1, 0, notice);
      else parts.push(notice);
    }
    if(run.plan?.length)parts.push(section(t('Plan', "Terv"),t('Recorded steps', "Naplózott lépések"),h('ul', {class:'list'},run.plan.map(step=>h('li',{},`${step.status}: ${step.step}`)))));
    if (!showSessionFacts || !run.sourceMissing) parts.push(activity(run));
    const cancel = run.actions.cancel;
    const resume = run.actions.resume;
    parts.push(disclosure(`run-${run.id}`, t('Details', "Részletek"), notes([
      [t('Run', "Futás"), h('code', { text: run.id })],
      [t('Workspace', "Projekt"), run.workspace],
      [t('Origin', "Forrás"), run.origin === 'controller' ? t('Started through this panel’s controller.', 'A futást a panel vezérlője indította.')
        : t('Observed from its registered run directory; the panel did not start it.', 'A panel a regisztrált mappából figyeli a máshol indított futást.')],
      [t('Elapsed', "Eltelt idő"), run.timing.elapsedBasis],
      [t('Active', "Aktív idő"), run.timing.activeMs === null && run.timing.activeBasis === 'not reported' ? t('Not reported by the CLI.', "A parancssori eszköz nem közölt adatot.") : run.timing.activeBasis],
      [t('Tokens', "Tokenek"), usage.length ? run.usage.note : t('Not recorded. Nothing is estimated.', "Nincs rögzített adat.")],
      [t('Billing', "Számlázás"), run.usage.billing],
      [t('Cancel', "Megszakítás"), cancel.allowed ? t('Available', "Elérhető") : cancel.reason],
      [t('Resume', "Folytatás"), resume.allowed ? t('Available: resumes into a new run directory.', 'A folytatás új futási mappát hoz létre.') : resume.reason],
      sharingNote('run'),
    ].filter(Boolean))));
    return parts.filter(Boolean);
  }

  function sessionFacts(run) {
    const role = { host: t('Main session', 'Fő munkamenet'), 'native-worker': t('Native worker', 'Natív társügynök') }[run.sessionRole];
    const model = run.model && run.model !== 'Unknown' ? run.model : null;
    const fields = [[t('Role', 'Szerep'), role], [t('Model', 'Modell'), model], [t('Last recorded activity', 'Utolsó naplózott aktivitás'), activityTimestamp(run.lastActivityAt)]];
    return h('dl', { class: 'metrics session-summary', 'aria-label': t('Session summary', 'Munkamenet összefoglalója') },
      fields.map(([label, value]) => h('div', { class: 'metric' },
        h('dt', { class: 'metric-label', text: label }),
        h('dd', { class: 'metric-value' }, value ?? t('Not reported', 'Nincs adat')))));
  }

  function runMetrics(run) {
    const models=run.usage.models;
    const output=run.usage.total?.outputTokens??(models.length && models.every(m=>Number.isSafeInteger(m.outputTokens)) ? models.reduce((n,m)=>n+m.outputTokens,0) : null);
    const tools=['unavailable','unreadable'].includes(run.state)||run.kind==='provider-review'?null:run.activity.filter(e=>e.type==='tool.finished').length;
    const metric=(label,value,note,mark)=>h('div',{class:'metric'},h('div',{class:'metric-label'},icon(mark),label),h('div',{class:'metric-value num'},value??unknown(t('Not reported', "Nincs adat"))),h('p',{class:'metric-note',text:note}));
    return h('div',{class:'metrics','aria-label':t('Selected run metrics', "A kiválasztott futás mutatói")},
      metric(t('Elapsed time', "Eltelt idő"),duration(run.timing.elapsedMs),run.kind==='session'?t('Recorded span, including waits', "A naplózott időtartam a várakozásokkal együtt"):t('Wall clock for this run', "A futás teljes időtartama"),'clock'),
      metric(t('Output tokens', "Kimeneti tokenek"),tokens(output),run.usage.completeness==='incomplete'?t('Incomplete source accounting', "Hiányos forrásadatok"):t('Reported session counter', "A munkamenet naplózott számlálója"),'code'),
      metric(t('Tool completions', "Befejezett eszközhívások"),tools===null?null:String(tools),t('In the recorded activity', "A naplózott tevékenységben"),'activity'));
  }

  function workflow(s, run) {
    const parent=s.runs.find(r=>r.id===run.parentRunId);
    const related=s.runs.filter(r=>r.workspaceId===run.workspaceId&&r.id!==run.id&&(r.parentRunId===run.id||(run.task&&r.task===run.task)));
    const recordedCreations = new Set(run.kind === 'session'
      ? run.activity.filter((event) => event.type === 'agent.created').map((event) => event.agent)
      : []);
    const agents = run.kind === 'session' ? (run.agents ?? []).filter((agent) =>
      agent.parent && !related.some((relatedRun) => relatedRun.agentRef === agent.id)
      && (agent.status !== 'Queued' || agent.assignment || !recordedCreations.has(agent.id))) : [];
    if(!parent&&!run.parentRecorded&&!related.length&&!agents.length&&!run.round&&!run.task&&run.kind!=='provider-review')return null;
    const row=(r)=>h('li',{},
      h('button',{class:'button ghost small',onclick:()=>choose('run',r.id)},r.label),
      [r.provider==='antigravity'?'Antigravity':r.provider==='claude-code'?'Claude Code':null,
        r.round?t(`Round ${r.round}`, `${r.round}. kör`):null,RUN_STATE[r.state]?.[hu ? 2 : 0]].filter(Boolean).join(' · '));
    return section(t('Recorded workflow', "Naplózott munkafolyamat"),run.task??null,
      run.round?h('p',{class:'muted small',text:t(`Review round ${run.round}`, `${run.round}. ellenőrzési kör`)}):null,
      parent?h('p',{class:'small'},t('Registered parent ', "Regisztrált szülőszál "),h('button',{class:'button ghost small',onclick:()=>choose('run',parent.id)},parent.label))
        :run.parentRecorded?h('p',{class:'muted small',text:t('The parent thread is recorded but is unavailable in this workspace.', "A szülőszál szerepel a naplóban, de ebben a projektben nem érhető el.")}):null,
      run.kind==='provider-review'?h('p',{class:'muted small',text:run.routeEvidence
        ? t('Antigravity · ACP · guarded review recorded; serving model unreported.', 'Antigravity · ACP · védett felülvizsgálat naplózva, a futtató modell ismeretlen.')
        : t('Antigravity · ACP · receipt unavailable.', 'Antigravity · ACP · a bizonylat nem érhető el.')}):null,
      related.length?h('ul',{class:'list'},related.map(row)):null,
      agents.length?h('ul',{class:'list workflow-workers'},agents.map(a=>h('li',{},
        a.title, ' · ',
        h('span', { class: 'muted', text: a.status }),
        a.assignment?h('p',{class:'small muted',text:a.assignment}):null))):null);
  }

  function orchestration(s,run) {
    const hostRoute=s.routes.find(r=>r.role==='host');
    const node=(role,model,detail,tone='')=>h('div',{class:`agent-node ${tone}`},
      h('div',{class:'agent-role',text:role}),h('div',{class:'agent-model'},h('span',{class:'model-avatar',text:modelName(model).slice(0,1)}),h('strong',{text:modelName(model)})),h('p',{class:'agent-caption',text:detail}));
    const nodes=[node(t('Coordinates', 'Koordinál'),hostRoute?.model,t('Codex host · configured', 'Codex · beállítva'))];
    nodes.push(node(run.mode==='external-lead'?t('Plans & reviews', 'Tervez és ellenőriz'):t('Implements', 'Megvalósít'),run.model,RUN_STATE[run.state]?.[hu ? 2 : 0]??title(run.state),LIVE.has(run.state)?'working':''));
    for(const worker of run.workers) nodes.push(node(t('Implementation result', 'Megvalósítási eredmény'),worker.model,worker.status+' · '+t('recorded', 'naplózva')));
    const flow=h('div',{class:'agent-flow'},nodes.flatMap((n,i)=>i?[icon('arrow','flow-arrow'),n]:[n]));
    return section(t('Model handoffs', 'Feladatátadás a modellek között'), t('Selected run', "Kiválasztott futás"),flow,
      run.hostRequests.length?h('div',{class:'handoff-note'},icon('layers'),h('span',{text:t(
        `${run.hostRequests.length} host request${run.hostRequests.length===1?'':'s'} recorded. Execution is handled by Codex, not the panel.`,
        `${run.hostRequests.length} kérés a gazdaalkalmazáshoz. A végrehajtást a Codex intézi.`)})):null);
  }

  function fact(label, value) {
    return h('div', {}, h('dt', { text: label }), h('dd', {}, value));
  }

  function runActions(run) {
    const box = h('div', { class: 'head-actions' });
    const cancel = run.actions.cancel;
    const resume = run.actions.resume;
    box.append(h('div', { class: 'actions' },
      discussButton('run', run.id),
      h('button', { class: 'button small', disabled: !cancel.allowed || ui.busy, title: notice(cancel.reason) ?? t('Stop this run', "A futás leállítása"), onclick: () => openCancel(run) }, t('Cancel', "Megszakítás")),
      h('button', { class: 'button small', disabled: !resume.allowed || ui.busy, title: notice(resume.reason) ?? t('Resume into a new run directory', "Folytatás új futási mappában"), onclick: () => openResume(run) }, t('Resume…', "Folytatás…"))));
    const reason = !cancel.allowed && !resume.allowed && cancel.reason === resume.reason ? cancel.reason
      : [!cancel.allowed ? cancel.reason : null, !resume.allowed ? resume.reason : null].filter(Boolean)[0];
    if (reason) box.append(h('p', { class: 'reason', text: browser && run.kind === 'session'
      ? t('Manage the attached conversation in Codex.', 'A csatlakoztatott beszélgetést a Codexben kezelheted.') : notice(reason) }));
    return box;
  }

  // Shown only when the host accepts user messages from the view.
  function discussButton(kind, id) {
    if (!host?.canDiscuss()) return null;
    return h('button', {
      class: 'button ghost small', disabled: ui.busy, dataset: { key: `discuss-${kind}-${id}` },
      title: 'Preview a short factual message about this selection, then send it to the conversation',
      onclick: () => openDiscuss(kind, id),
    }, 'Discuss in chat…');
  }

  // A text-only note in Details when selection facts reach the conversation.
  function sharingNote(kind) {
    if (!host?.canShareContext()) return null;
    return ['Conversation', `Selecting this ${kind} shares its id, label, state, model or gate, timing, and counts with the conversation. Transcripts, activity, logs, evidence, and paths are not shared.`];
  }

  function activity(run) {
    const events=run.activity.filter(e=>ui.activityFilter==='all'||(ui.activityFilter==='tools'?e.type.startsWith('tool.'):!e.type.startsWith('tool.')));
    const filters=h('div',{class:'toggle activity-filters',role:'group','aria-label':t('Filter activity', "Tevékenység szűrése")},
      [['all',t('All activity', "Minden tevékenység")],['tools',t('Tools', "Eszközök")],['lifecycle',t('Lifecycle', "Életciklus")]].map(([id,label])=>h('button',{
        'aria-pressed':String(ui.activityFilter===id),dataset:{key:`activity-${id}`},onclick:()=>{ui.activityFilter=id;ui.activityLimit=12;render();},
      },label)));
    return section(t('Activity', "Tevékenység"), t('Recorded events', "Naplózott események"),filters,
      events.length?h('ul',{class:browser ? 'list activity dated-activity' : 'list activity'},events.slice(0,ui.activityLimit).map(event=>h('li',{},
        browser ? activityTimestamp(event.at, true) ?? h('span', { class: 'small muted', text: '—' })
          : h('time',{datetime:event.at,text:clock(event.at)}),
        h('span',{class:'event-mark'},icon(event.type.startsWith('tool.')?'code':'activity')),
        h('span',{class:'event-text',text:event.text})))):h('p',{class:'muted small',text:t('No activity recorded for this filter.', "Ehhez a szűrőhöz nincs naplózott esemény.")}),
      events.length>ui.activityLimit?h('button',{class:'button ghost small load-events',onclick:()=>{ui.activityLimit+=30;render();}},hu ? `Továbbiak · még ${events.length-ui.activityLimit}` : `Show more · ${events.length-ui.activityLimit} remaining`):null);
  }

  // ---------------------------------------------------------------- review

  function reviewView(s) {
    if (!s.reviews.length) {
      return h('div', { class: 'empty' }, h('h2', { text: t('No reviews registered', "Nincs beküldött ellenőrzés") }),
        h('p', { text: t('The agent can post visual questions here. Your replies are saved for its next checkpoint without interrupting the conversation.', "Az ügynök képet vagy kérdést küldhet ide ellenőrzésre. A panel elmenti a válaszodat, amelyet az ügynök a következő ellenőrzési pontnál olvashat el.") }));
    }
    if (!ui.reviewId || !s.reviews.some((r) => r.id === ui.reviewId)) {
      ui.reviewId = (s.reviews.find((r) => r.state === 'ready_for_review') ?? s.reviews[0]).id;
    }
    const review = s.reviews.find((r) => r.id === ui.reviewId);
    const pending=r=>['ready_for_review','awaiting_evidence'].includes(r.state);
    const items=ui.reviewFilter==='waiting'?s.reviews.filter(pending):s.reviews;
    const selected=s.reviews.find(r=>r.id===ui.reviewId);
    const queue=items.some(r=>r.id===ui.reviewId)||!selected?items:[selected,...items];
    return h('div',{class:'review review-inbox'},
      h('aside',{class:'review-queue'},h('h2',{text:t('Visual questions', "Ellenőrzésre küldött kérdések")}),
        h('div',{class:'toggle','aria-label':t('Question filter', "Kérdések szűrése")},['waiting','all'].map(filter=>h('button',{'aria-pressed':String(ui.reviewFilter===filter),onclick:()=>{ui.reviewFilter=filter;ui.reviewId=null;render();}},filter==='waiting'?t('Needs you', "Válaszra vár"):t('All', "Mind")))),
        queue.map(item=>h('button',{class:'question-item','aria-pressed':String(item.id===ui.reviewId),dataset:{key:`review-${item.id}`},onclick:()=>choose('review',item.id)},
          h('span',{class:'small muted',text:s.workspaces.find(w=>w.id===item.workspaceId)?.label??t('Project', "Projekt")}),
          h('strong',{text:item.title}),h('span',{class:'small',text:REVIEW_STATE[item.state]?.[hu ? 2 : 0]??title(item.state)}))),
        !items.length?h('p',{class:'small muted',text:t('No questions waiting for feedback.', "Nincs visszajelzésre váró kérdés.")}):null),
      h('div',{class:'detail review-content'},...reviewDetail(s,review)));
  }

  function reviewDetail(s, review) {
    const rev = review.revision;
    const parts = [
      h('header', { class: 'detail-head', 'aria-label': `${t("Review", "Ellenőrzés")} · ${review.title}` },
        h('div', { class: 'grow' },
          h('h2', { text: review.title }),
          line('subline', status(REVIEW_STATE, review.state, hu),
            rev ? hu ? `${rev.number}. változat${review.revisionCount > 1 ? ` / ${review.revisionCount}` : ""}` : `Revision ${rev.number}${review.revisionCount > 1 ? ` of ${review.revisionCount}` : ""}` : null,
            (hu ? ({ 'early-design': 'Korai tervjóváhagyás', visual: 'Vizuális ellenőrzés', final: 'Végső elfogadás' })[review.gate] : GATE[review.gate]) ?? t('Review', 'Ellenőrzés'),
            review.approvedBy ? hu ? "Jóváhagyás rögzítve" : `Approved via ${CHANNEL[review.approvedBy] ?? review.approvedBy}` : null)),
        host?.canDiscuss() ? h('div', { class: 'head-actions' }, h('div', { class: 'actions' }, discussButton('review', review.id))) : null),
    ];
    if (review.notice) parts.push(h('div', { class: 'notice warn', role: 'status', text: notice(review.notice) }));
    parts.push(h('p',{class:'review-question',text:review.question??t('What would you like to keep or change?', "Mit tartanál meg, és min változtatnál?")}));
    parts.push(compare(review));
    if (rev?.note) parts.push(h('p', { class: 'small muted' }, h('strong', { text: t('Submission note: ', "Megjegyzés a beküldéshez: ") }), rev.note));
    if (review.checks.length) {
      parts.push(section(t('What to check', "Ellenőrzési szempontok"), null, h('ul', { class: 'bullets' }, review.checks.map((check) => h('li', { text: check })))));
    }
    parts.push(decisionForm(s, review));
    if (review.decisions.length) {
      parts.push(disclosure(`history-${review.id}`, `${t("History", "Előzmények")} · ${review.decisions.length} ${hu ? "bejegyzés" : review.decisions.length === 1 ? "decision" : "decisions"}`,
        h('ul', { class: 'list history' }, review.decisions.slice().reverse().map((d) => h('li', { class: d.current ? '' : 'stale' },
          dot(d.decision === 'approve' ? 'ok' : 'warn'),
          h('div', {},
            h('div', {}, h('strong', { text: d.decision === 'approve' ? t('Approved', "Jóváhagyva") : d.decision==='feedback'?t('Feedback saved', "Visszajelzés mentve"):t('Changes requested', "Módosítás kérve") }), hu ? ` · ${d.revision ?? "?"}. változat` : ` · revision ${d.revision ?? "?"}`, d.current ? '' : t(' · earlier evidence', " · korábbi anyag")),
            h('div', { class: 'who', text: `${hu && d.channel === 'local-ui' ? 'Helyi panel' : CHANNEL[d.channel] ?? d.channel} · ${clock(d.at)} · ${ago(d.at, hu, browser ? 'hu-HU' : undefined)}` }),
            d.feedback ? h('div', { class: 'text', text: d.feedback }) : null))))));
    }
    parts.push(disclosure(`review-${review.id}`, t('Details', "Részletek"), notes([
      [t('Gate', "Jóváhagyási pont"), review.gateEnforcement],
      [t('Decision', "Döntés"), transport.kind === 'mcp'
        ? 'Recorded as a host-mediated decision from this app view, bound to this exact revision. The assistant cannot record it with its own tools.'
        : t('Recorded as a decision from the local panel client (session token), bound to this exact revision. The token identifies a local client, not a person. New evidence makes it stale.',
          'A döntés az adott változathoz tartozik. A munkamenettoken a helyi panelkliens azonosítója. Új ellenőrzési anyag esetén a jóváhagyást meg kell ismételni.')],
      [t('Reference', "Referencia"), review.reference?.label ?? t('Not registered', "Nincs regisztrálva")],
      [t('Evidence', "Ellenőrzési anyag"), review.actual?.label ?? t('Not submitted', "Nincs beküldve")],
      [t('Evidence hash', "Az anyag lenyomata"), review.evidenceHash ? h('code', { text: review.evidenceHash.slice(0, 12) }) : null],
      sharingNote('review'),
    ].filter(Boolean))));
    return parts;
  }

  // Image elements are kept across re-renders, so a poll never reloads or
  // flickers an image whose evidence did not change.
  function imageFailure() {
    return h('div', { class: 'placeholder', text: transport.kind === 'mcp'
      ? 'This view could not display the image. Open the localhost panel to review it.'
      : t('The image could not be displayed.', "A kép nem jeleníthető meg.") });
  }

  function image(key, alt, style = '') {
    if (ui.failedImages.has(key)) return imageFailure();
    let node = ui.imageNodes.get(key);
    if (!node) {
      node = h('img', { alt, dataset: { image: key } });
      node.addEventListener('error', () => {
        if (!node.getAttribute('src')) return;
        ui.failedImages.add(key);
        ui.imageNodes.delete(key);
        node.replaceWith(imageFailure());
      });
      ui.imageNodes.set(key, node);
    }
    node.alt = alt;
    node.style.cssText = style;
    return node;
  }

  function figure(label, review, side, facts) {
    const frame = h('div', { class: 'frame' });
    if (facts?.present) {
      // Keyed by this side's image hash from the snapshot; the fetch is pinned
      // to it, so the image shown is the one the evidence hash covers.
      frame.append(image(`${review.id}|${side}|${facts.sha256 ?? 'none'}`, t(`${label} for ${review.title}`, `${label} · ${review.title}`)));
    } else {
      let message;
      if (side === 'actual') {
        message = review.revision
          ? t('No evidence file yet, or it is not a supported image. It appears here once the screenshot exists.', 'A képernyőkép hiányzik, vagy a formátuma nem támogatott. A rendelkezésre álló kép itt jelenik meg.')
          : t('No evidence yet. The builder or host submits a screenshot when the work is ready.', 'Még nincs ellenőrzési anyag. A készítő vagy a gazdaalkalmazás a munka elkészültekor küld képernyőképet.');
      } else {
        message = facts ? t('The registered reference image is missing or not a supported image.', 'A regisztrált referenciakép hiányzik, vagy a formátuma nem támogatott.')
          : t('No reference image is registered.', 'Nincs regisztrált referenciakép.');
      }
      frame.append(h('div', { class: 'placeholder', text: message }));
    }
    return h('figure', {}, h('figcaption', {}, h('span', { class: 'label', text: label }), h('span', { class: 'file', text: facts?.label ?? '' })), frame);
  }

  function compare(review) {
    return h('div',{class:'evidence review-stage'},
      review.actual?.present ? figure(t('For your review', "Ellenőrzésre beküldve"),review,'actual',review.actual) : h('p',{class:'muted',text:review.question?t('Answer below. Visual material can be added to this question.', "Alább válaszolhatsz. A kérdéshez később kép is csatolható."):t('Waiting for visual material.', "Képi anyagra vár.")}),
      review.reference?.present && review.reference.sha256!==review.actual?.sha256 ? disclosure(`context-${review.id}`,t('Supporting reference', "Kiegészítő referencia"),figure(t('Context', "Háttéranyag"),review,'reference',review.reference)) : null);
  }

  function decisionForm(s, review) {
    const canRespond=!s.readOnly && Boolean(review.evidenceHash);
    const canDecide=canRespond && review.actual?.present===true;
    const draftKey = `${review.id}:${review.evidenceHash}`;
    const textarea = h('textarea', {
      'aria-label': t('Feedback for the builder', "Visszajelzés a készítőnek"), placeholder: canRespond ? t('Your answer, preference, or feedback…', "Írd ide a válaszodat vagy észrevételedet…") : t('Waiting for a question or visual material.', "Kérdésre vagy képi anyagra vár."),
      disabled: !canRespond, maxlength: '4000', rows: '3', dataset: { key: `feedback-${review.id}` },
      oninput: (event) => ui.drafts.set(draftKey, event.target.value),
    });
    textarea.id = `feedback-${review.id}`;
    textarea.value = ui.drafts.get(draftKey) ?? '';
    const decide = (decision) => act(() => transport.decide({
      reviewId: review.id, decision, feedback: textarea.value, expectedHash: review.evidenceHash,
    }), () => {
      ui.drafts.delete(draftKey);
      return decision === 'approve' ? hu ? `A(z) ${review.revision.number}. változat jóváhagyva.` : `Approved revision ${review.revision.number}.` : decision==='feedback'?t('Feedback saved. The agent can read it at its next checkpoint.', "Visszajelzés mentve. Az ügynök a következő ellenőrzési pontnál olvashatja el."):t('Changes requested.', "Módosítás kérve.");
    });
    return h('div', { class: `composer ${canRespond ? '' : 'disabled'}`.trim(), role: 'group', 'aria-label': t('Your decision', "A te döntésed") },
      h('p',{class:'small muted',text:t('Reply here without interrupting the session. The agent reads saved feedback at its next checkpoint.', "A válasz mentése közben a munkamenet folytatódhat. Az ügynök a következő ellenőrzési pontnál olvashatja el.")}),
      textarea,
      h('button',{class:'button primary',disabled:!canRespond||ui.busy,onclick:()=>{if(!textarea.value.trim()){toast(t('Add your answer or feedback first.', "Előbb írd be a válaszodat."),'bad');textarea.focus();return;}decide('feedback');}},t('Send feedback', "Visszajelzés mentése")),
      disclosure(`approval-${review.id}`,t('Approval actions', "Jóváhagyási műveletek"),h('div', { class: 'composer-foot' },
        review.demoRevisionAvailable && s.provenance === 'demo' ? h('button', {
          class: 'button ghost small', disabled: ui.busy,
          onclick: () => act(() => transport.demoRevise({ reviewId: review.id }), 'Demo: a new revision was submitted. Earlier decisions no longer apply.'),
        }, t('Simulate revised evidence (demo)', 'Új ellenőrzési anyag szimulálása')) : null,
        h('span', { class: 'composer-note', text: canDecide ? hu ? `A(z) ${review.revision?.number ?? "?"}. változathoz tartozik` : `Bound to revision ${review.revision?.number ?? "?"}` : t('Waiting for evidence', "Ellenőrzési anyagra vár") }),
        h('span', { class: 'spacer' }),
        h('button', { class: 'button small', disabled: !canDecide || ui.busy, onclick: () => {
          if (!textarea.value.trim()) { toast(t('Describe the change you want first.', "Előbb írd le, min változtatnál."), 'bad'); textarea.focus(); return; }
          decide('request_changes');
        } }, t('Request changes', "Módosítás kérése")),
        h('button', { class: 'button primary small', disabled: !canDecide || ui.busy, onclick: () => decide('approve') },
          review.revision ? hu ? `${review.revision.number}. változat jóváhagyása` : `Approve revision ${review.revision.number}` : t('Approve', "Jóváhagyás")))));
  }

  async function loadImages() {
    for (const img of root.querySelectorAll('img[data-image]')) {
      const key = img.dataset.image;
      const [reviewId, side, hash] = key.split('|');
      if (ui.images.has(key)) {
        const cached = ui.images.get(key);
        if (cached.url && img.getAttribute('src') !== cached.url) img.src = cached.url;
        continue;
      }
      ui.images.set(key, { url: null });
      try {
        const url = await transport.artifact(reviewId, side, hash);
        ui.images.set(key, { url });
        for (const node of root.querySelectorAll(`img[data-image="${CSS.escape(key)}"]`)) node.src = url;
      } catch (error) {
        ui.images.delete(key);
        ui.imageNodes.delete(key);
        ui.failedImages.add(key);
        img.replaceWith(h('div', { class: 'placeholder', text: error?.message ?? t('The image could not be loaded.', "A kép betöltése sikertelen.") }));
      }
    }
  }

  // ---------------------------------------------------------------- usage

  function usageView(s) {
    const rows = s.runs.flatMap((run) => run.usage.models.map((m) => ({ run, m })));
    const usage = section(t('Recorded usage', "Naplózott használat"), t('Session counters per run', "Munkamenetenkénti számlálók"));
    if (!rows.length) usage.append(h('p', { class: 'muted small', text: t('No usage has been recorded for the registered runs. Nothing is estimated.', 'A regisztrált futásokhoz nincs használati adat. A panel nem készít becslést hiányzó adatokból.') }));
    else {
      const cell = (n) => (Number.isSafeInteger(n) ? h('td', { title: nf.format(n), text: tokens(n) }) : h('td', {}, unknown('—')));
      usage.append(h('div', { class: 'table-wrap' }, h('table', {},
        h('thead', {}, h('tr', {}, [t('Run · model', "Futás · modell"), t('Uncached input', "Gyorsítótáron kívüli bemenet"), t('Output', "Kimenet"), t('Cache read', "Gyorsítótár-olvasás"), t('Cache write', "Gyorsítótár-írás"), t('Elapsed', "Eltelt idő"), t('Active', "Aktív idő"), t('Cost', "Költség")].map((t) => h('th', { scope: 'col', text: t })))),
        h('tbody', {}, rows.map(({ run, m }) => h('tr', {},
          h('td', {}, h('div', { text: run.label }), h('div', { class: 'small muted', text: m.model }),
            run.usage.basis?h('div',{class:'small muted',text:run.usage.basis}):null,
            run.usage.completeness==='incomplete'?h('div',{class:'small muted',text:t('Incomplete', "Hiányos")}):null),
          cell(m.inputTokens), cell(m.outputTokens), cell(m.cacheReadInputTokens), cell(m.cacheCreationInputTokens),
          h('td', {}, duration(run.timing.elapsedMs) ?? unknown()),
          h('td', {}, duration(run.timing.activeMs) ?? unknown(t('n/a', "nincs adat"))),
          h('td', {}, usd(m.billedUsd) ? `${usd(m.billedUsd)} ${t('billed', 'számlázva')}`
            : usd(m.equivalentUsd) ? `${usd(m.equivalentUsd)} ${t('estimated', 'becslés')}` : unknown('—'))))))));
    }
    usage.append(h('p', { class: 'foot', text: t('Resumed runs can include earlier usage: do not add overlapping rows together. List-price equivalents are not bills.', 'A folytatott futás számlálói korábbi használatot is tartalmazhatnak. Az átfedő sorokat kerüld az összesítésnél. A listaár szerinti érték becslés.') }),
      disclosure('usage-notes', t('How usage is counted', "A használati adatok értelmezése"), notes([
        [t('Rows', "Sorok"), t('Each row shows the counters recorded by that run. Cache read is shown separately from uncached input. A dash means the source did not report a number.', 'A sorok az egyes futások naplózott számlálóit mutatják. A gyorsítótár-olvasás és a gyorsítótáron kívüli bemenet külön oszlopban látható. A gondolatjel hiányzó adatot jelöl.')],
        [t('Time', "Idő"), t('Elapsed is wall clock; active is API time when the CLI reports it.', 'Az eltelt idő a várakozást is tartalmazza. Az aktív API-idő akkor látható, ha a parancssori kliens közli.')],
        [t('Cost', "Költség"), t('Subscription list-price equivalents are not bills, and account quota is not inferred from tokens.', 'Az előfizetésnél megjelenő listaár tájékoztató becslés. Az előfizetés kerete a szolgáltatónál ellenőrizhető.')],
        [t('Coverage', "Lefedettség"), notice(s.coverage)],
      ])));
    const unreported = t('unreported', 'nincs adat');
    const routeDetails = s.routes.map((route) => {
      if (!route.provider) return [route.label, route.detail];
      const config = route.configured ? t('Configured', 'Beállítva') : t('No matching configuration', 'Nincs egyező beállítás');
      const availability = ROUTE_STATUS[route.availability]?.[hu ? 2 : 0] ?? t('Unknown', 'Ismeretlen');
      return [route.label, [
        route.detail, config, `CLI: ${availability}`,
        `${t('Requested', 'Kért modell')}: ${route.requestedModel ?? unreported}`,
        `${t('Reported', 'Jelentett modell')}: ${route.reportedModel ?? unreported}`,
        t('Independent model attestation: unreported', 'Független modell-igazolás: nincs adat'),
      ].filter(Boolean).join(' · ')];
    });
    const routes = section(t('Routes', "Útvonalak"), t('Configured versus verified', "Beállított és ellenőrzött útvonalak"),
      h('div', { class: 'table-wrap' }, h('table', { class: 'routes' },
        h('thead', {}, h('tr', {}, [t('Role', "Szerep"), t('Model · route', "Modell · útvonal"), t('Status', "Állapot")].map((t) => h('th', { scope: 'col', text: t })))),
        h('tbody', {}, s.routes.map((route) => h('tr', {},
          h('td', { text: route.label }),
          h('td', { class: 'mono', text: [route.model, route.route].filter(Boolean).join(' · ') || t('not configured', "nincs beállítva") }),
          h('td', {}, status(ROUTE_STATUS, route.status, hu),route.receiptProblems
            ?h('div',{class:'small muted',text:`${route.receiptProblems} ${t('unavailable or refused', 'hiányzó vagy elutasított bizonylat')}`}):null)))))),
      disclosure('route-notes', t('Route details', "Útvonalak részletei"), notes(routeDetails)));
    return h('div', { class: 'detail usage' }, usage, routes);
  }

  // ---------------------------------------------------------------- dialogs

  function dialog({ heading, body, confirm, danger = false, onConfirm }) {
    const node = h('dialog', { 'aria-label': heading },
      h('div', { class: 'dialog-body' }, h('h2', { text: heading }), body),
      h('div', { class: 'dialog-foot' },
        h('button', { class: 'button', onclick: () => node.close() }, t('Cancel', "Megszakítás")),
        h('button', { class: `button ${danger ? 'danger' : 'primary'}`, onclick: async () => { node.close(); await onConfirm(); } }, confirm)));
    node.addEventListener('close', () => node.remove());
    document.body.append(node);
    node.showModal();
  }

  async function openLaunch(profileId) {
    let preview;
    try {
      preview = await transport.launchPreview(profileId);
    } catch (error) {
      toast(error?.message ?? t('Could not prepare the launch.', 'Az indítást nem sikerült előkészíteni.'), 'bad');
      return;
    }
    const p = preview.profile;
    if (!p.launch.allowed || !preview.request.sha256 || preview.request.problems) {
      toast(notice(p.launch.reasons[0]) ?? t('This profile cannot launch right now.', 'Ez a profil jelenleg nem indítható.'), 'bad');
      return;
    }
    dialog({
      heading: t(`Start “${p.label}”?`, `Indítod ezt a futást: „${p.label}”?`),
      confirm: t('Start run', 'Futás indítása'),
      body: [
        h('div', { class: 'callout', text: notice(preview.notice) }),
        h('dl', { class: 'facts' },
          h('dt', { text: t('Model', 'Modell') }), h('dd', { text: `${p.model} · ${p.route}` }),
          h('dt', { text: t('Mode', "Mód") }), h('dd', { text: `${p.mode} · ${p.toolProfile} ${t('tools', 'eszközök')}` }),
          h('dt', { text: t('Workspace', "Projekt") }), h('dd', { text: p.workspace ?? '—' }),
          h('dt', { text: t('Objective', 'Cél') }), h('dd', { text: preview.request.objective }),
          h('dt', { text: t('Checks', 'Ellenőrzések') }), h('dd', { text: String(preview.request.acceptanceChecks) }),
          h('dt', { text: t('Budget', 'Költségkeret') }), h('dd', { text: t(`$${preview.request.budgetUsd} authorized in the request`, `A kérésben engedélyezett keret: $${preview.request.budgetUsd}`) }),
          h('dt', { text: t('Deadline', 'Határidő') }), h('dd', { text: duration(preview.deadlineSeconds * 1000) }),
          h('dt', { text: t('Request', 'Kérés') }), h('dd', {}, h('code', { text: preview.request.sha256.slice(0, 12) }), ` · ${t('prompt', 'utasítás')} ${nf.format(preview.prompt.bytes)} ${t('bytes', 'bájt')}`)),
        p.gate.reviewId ? h('p', { class: 'small muted', text: t(`Gate “${p.gate.title}” is approved.`, `Az ellenőrzés jóváhagyva: „${p.gate.title}”.`) }) : null,
      ],
      onConfirm: () => act(() => transport.launch({
        profileId, confirm: true, requestSha256: preview.request.sha256, promptSha256: preview.prompt.sha256,
      }), (result) => { ui.runId = result?.runId ?? ui.runId; ui.view = 'overview'; return t('Run started.', 'A futás elindult.'); }),
    });
  }

  async function openResume(run) {
    let preview;
    try {
      preview = await transport.resumePreview(run.id);
    } catch (error) {
      toast(error?.message ?? t('Could not prepare the resume.', 'A folytatást nem sikerült előkészíteni.'), 'bad');
      return;
    }
    if (!preview.allowed) {
      toast(notice(preview.reason), 'bad');
      return;
    }
    dialog({
      heading: t(`Resume “${run.label}”?`, `Folytatod ezt a futást: „${run.label}”?`),
      confirm: t('Resume run', 'Futás folytatása'),
      body: [
        h('div', { class: 'callout', text: notice(preview.notice) }),
        h('dl', { class: 'facts' },
          h('dt', { text: t('Profile', 'Profil') }), h('dd', { text: preview.profile }),
          h('dt', { text: t('Prompt', 'Utasítás') }), h('dd', {}, h('code', { text: preview.prompt.sha256.slice(0, 12) }), ` · ${nf.format(preview.prompt.bytes)} ${t('bytes', 'bájt')}`),
          h('dt', { text: t('Feedback', 'Visszajelzés') }), h('dd', { text: preview.feedback ? t(`Includes your revision ${preview.feedback.revision} feedback: “${preview.feedback.text.slice(0, 280)}”`, `A(z) ${preview.feedback.revision}. változathoz tartozó visszajelzés: „${preview.feedback.text.slice(0, 280)}”`) : t('No recorded feedback is included.', 'Nincs csatolt visszajelzés.') })),
      ],
      onConfirm: () => act(() => transport.resume({ runId: run.id, confirm: true, promptSha256: preview.prompt.sha256 }),
        (result) => { ui.runId = result?.runId ?? ui.runId; return t('Resumed into a new run.', 'A munka új futásban folytatódik.'); }),
    });
  }

  // The user sees the exact message before anything is sent; it is sent only
  // when they confirm, and only as text.
  function openDiscuss(kind, id) {
    const text = host?.discussText(ui.snapshot, { kind, id }) ?? null;
    if (!text) {
      toast('This selection is no longer registered.', 'bad');
      return;
    }
    dialog({
      heading: kind === 'run' ? 'Discuss this run in chat?' : 'Discuss this review in chat?',
      confirm: 'Send message',
      body: [
        h('p', { class: 'muted small', text: 'This sends the message below to the conversation as you. It cannot approve, request changes, or launch anything.' }),
        h('div', { class: 'callout message', text }),
      ],
      onConfirm: () => act(() => host.discuss(text), 'Sent to the conversation.'),
    });
  }

  function openCancel(run) {
    dialog({
      heading: t(`Stop “${run.label}”?`, `Leállítod ezt a futást: „${run.label}”?`),
      confirm: t('Stop run', 'Futás leállítása'),
      danger: true,
      body: h('p', { class: 'muted', text: t('The panel asks the run’s own runner to stop over its authenticated control channel. Only this run’s process group is stopped. Partial output stays in the run directory.', 'A panel hitelesített csatornán kéri a futtatót a leállításra. Csak az adott futás folyamatcsoportja áll le. A részeredmények a futás mappájában maradnak.') }),
      onConfirm: () => act(() => transport.cancel({ runId: run.id }), (result) => (result?.cancelled ? t('Stop requested.', 'A leállítási kérés elküldve.') : t(`Not stopped: ${result?.status ?? 'unknown'}.`, `A leállítás sikertelen (${result?.status ?? 'ismeretlen'}).`))),
    });
  }

  // ---------------------------------------------------------------- start

  applyLocale(hu ? 'hu' : 'en');
  if (browser) applyTheme(theme);
  render();
  return {
    start(initial = null) {
      if (initial) {
        ui.snapshot = initial;
        ui.signature = JSON.stringify({ ...initial, generatedAt: null });
        ui.connection = 'live';
        ui.lastOk = new Date();
      }
      render();
      refresh({ force: true });
      schedule();
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refresh(); });
    },
    // An entrypoint result: its view applies unless the user (or a link)
    // already navigated; its selection is a registered id resolved server-side.
    show(snapshot, { view = null, selection = null, preferences = null } = {}) {
      transport.useDemo?.(snapshot.provenance === 'demo');
      applyPreferences(preferences);
      if (['overview', 'review', 'usage'].includes(view) && !ui.touched.view) ui.view = view;
      ui.snapshot = snapshot;
      ui.signature = JSON.stringify({ ...snapshot, generatedAt: null });
      ui.connection = 'live';
      ui.lastOk = new Date();
      render();
      if (selection?.kind === 'run') navigate({ view: 'overview', runId: selection.id });
      else if (selection?.kind === 'review') navigate({ view: 'review', reviewId: selection.id });
      flushPendingRoute();
    },
    navigate,
    notify: (message) => toast(message),
    rerender: () => render(),
    refresh: () => refresh({ force: true }),
    stop() {
      clearTimeout(ui.timer);
      clearTimeout(toast.timer);
      ui.timer = null;
      ui.stopped = true;
    },
    fail(message) {
      ui.connection = 'lost';
      ui.error = message;
      render();
    },
  };
}
