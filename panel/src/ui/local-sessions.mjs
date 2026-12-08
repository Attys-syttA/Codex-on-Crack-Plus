function el(tag, text, cls) {
  const node = document.createElement(tag);
  if (text !== null && text !== undefined) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
function button(label, listener, kind = '') {
  const node = el('button', label, ('button ' + kind).trim());
  node.type = 'button';
  node.addEventListener('click', listener);
  return node;
}
function field(name, control) {
  const label = el('label', name, 'local-field');
  label.append(control);
  return label;
}
function choice(entries, name) {
  const control = el('select');
  for (const [value, label] of entries) control.add(new Option(label, value));
  return field(name, control);
}
function input(type, limit) {
  const control = el('input');
  control.type = type;
  control.maxLength = limit;
  return control;
}
function actionRow(...children) {
  const row = el('div', null, 'local-actions');
  row.append(...children);
  return row;
}
function localDialog(title, trigger, closeLabel) {
  const dialog = el('dialog', null, 'local-session-dialog');
  const heading = el('h2', title);
  heading.id = 'local-session-title';
  dialog.setAttribute('aria-labelledby', heading.id);
  const close = button('×', () => dialog.close());
  close.setAttribute('aria-label', closeLabel);
  const panel = el('div', null, 'local-dialog-body');
  const notice = el('p', '', 'local-notice');
  notice.setAttribute('role', 'status');
  const head = el('header', null, 'local-dialog-head');
  head.append(heading, close);
  panel.append(head);
  dialog.append(panel);
  const key = trigger?.dataset.key;
  dialog.addEventListener('close', () => {
    dialog.remove();
    if (trigger?.isConnected) trigger.focus();
    else if (key) document.querySelector('[data-key="' + CSS.escape(key) + '"]')?.focus();
  });
  document.body.append(dialog);
  return { dialog, panel, notice, show: () => dialog.showModal() };
}

export function createLocalSessionFlows(request, t = (en) => en) {

  function connect(trigger, refreshPanel, reattach) {
    const states = {
      recent: t("Recent activity", "Friss aktivitás"), archived: t("Archived", "Archivált"), unknown: t("Unknown", "Ismeretlen"), missing: t("Missing log", "Hiányzó napló"),
      denied: t("Access denied", "Hozzáférés megtagadva"), unverified: t("Unverified source", "Ellenőrizetlen forrás"),
    };
    const unavailable = {
      already: t("Already connected", "Már csatlakoztatva"), ambiguous: t("More than one log has this UUID", "Több naplóhoz tartozik ez az UUID"),
      missing: t("The log is missing", "A napló hiányzik"), denied: t("Access to the log was denied", "A naplóhoz nincs hozzáférés"),
      unverified: t("The source could not be verified", "A forrás ellenőrzése sikertelen"),
      'identity-unavailable': t("The file system did not report a stable file identity", "A fájlrendszer nem adott állandó fájlazonosítót"),
      'different-session': t("The log does not match the selected registration", "A napló nem egyezik a kiválasztott regisztrációval"),
    };
    const roles = { host: t("Main session", "Fő munkamenet"), 'native-worker': t("Native worker according to the log header", "Natív társügynök a naplófejléc szerint"), unknown: t("Unknown role", "Ismeretlen szerep") };
    const outcomes = {
      registered: t("Connected", "Csatlakoztatva"), reattached: t("Reconnected", "Újracsatlakoztatva"), 'already-registered': t("Already connected", "Már csatlakoztatva"),
      'unavailable-selection': t("The selected item is unavailable", "A kiválasztott elem nem érhető el"), missing: t("Missing log", "Hiányzó napló"), denied: t("Access denied", "Hozzáférés megtagadva"),
      'source-changed': t("The source changed. Refresh the list and try again.", "A forrás megváltozott. Frissítsd a listát, és próbáld újra."), 'project-required': t("Enter the appropriate project folder.", "Add meg a megfelelő projektmappát."),
      'project-changed': t("The project folder changed. Refresh the list and try again.", "A projektmappa megváltozott. Frissítsd a listát, és próbáld újra."),
      'workspace-mismatch': t("Different registered project", "Másik regisztrált projekt"), 'identity-mismatch': t("Different session ID", "Másik munkamenet-azonosító"),
      'existing-source': t("The original log still exists.", "Az eredeti napló még létezik."),
    };
    const { dialog, panel, notice, show } = localDialog(reattach ? t("Reconnect session", "Munkamenet újracsatlakoztatása") : t("Connect session", "Munkamenet csatlakoztatása"), trigger, t("Close", "Bezárás"));
    const view = Array.from(crypto.getRandomValues(new Uint8Array(16)), (value) => value.toString(16).padStart(2, '0')).join('');
    const modes = [
      ['list', t('Available sessions', 'Elérhető munkamenetek')],
      ['uuid', t('Find by UUID', 'Keresés UUID szerint')],
      ['file', t('Find by JSONL file', 'Keresés JSONL-fájl szerint')],
    ];
    const form = el('div');
    const list = el('div', null, 'local-candidates');
    const confirmation = el('div');
    const controls = actionRow();
    controls.classList.add('local-modes');
    controls.setAttribute('role', 'group');
    controls.setAttribute('aria-label', t("Session source", "Munkamenet forrása"));
    const picked = new Map();
    const projectPath = input('text', 4096);
    projectPath.placeholder = t("Full path to the appropriate local project folder", "A megfelelő helyi projekt teljes mappaútvonala");
    const projectField = field(t("Project folder for the new session", "Projektmappa az új munkamenethez"), projectPath);
    projectField.hidden = true;
    const search = input('search', 160);
    search.placeholder = t("UUID, project, or saved title", "UUID, projekt vagy mentett cím");
    const project = choice([['', t("All local projects", "Minden helyi projekt")]], t("Project", "Projekt"));
    const state = choice([['', t("All states", "Minden állapot")], ...Object.entries(states)], t("Source status", "Forrás állapota"));
    const role = choice([['', t("All roles", "Minden szerep")], ...Object.entries(roles)], t("Role", "Szerep"));
    const registration = choice([['new', t("Not yet connected", "Még nincs csatlakoztatva")], ['all', t("All", "Mind")], ['registered', t("Connected", "Csatlakoztatva")]], t("Connection status", "Csatlakoztatás állapota"));
    if (reattach) registration.lastChild.value = 'all';
    const interval = choice([['7',t("7 days", "7 nap")],['14',t("14 days", "14 nap")],['30',t("30 days", "30 nap")],['90',t("90 days", "90 nap")]], t("Date range", "Időszak"));
    interval.lastChild.value = '14';
    let page = 1;
    let mode = '';
    let searched = false;
    let sequence = 0;
    let selectedCount;
    let footer;
    let next;
    let back;
    let confirm;
    let busy = false;

    const feedback = (message) => { notice.textContent = message; };
    const modeSource = () => mode === 'list';
    const value = (label) => label.lastChild.value;
    const showSelection = () => {
      selectedCount.textContent = picked.size + t(" selected", " kijelölve");
      confirm.disabled = picked.size === 0;
    };
    function options(refresh) {
      return {
        view, page, ...(refresh ? { refresh: true, days: Number(value(interval)) } : {}),
        query: search.value, project: value(project), state: value(state), role: value(role), registration: value(registration),
      };
    }

    async function listPage(refresh = false, focus = false) {
      if (busy) return;
      const expected = ++sequence;
      confirmation.replaceChildren();
      if (refresh) { picked.clear(); showSelection(); }
      feedback(refresh ? t("Searching local Codex logs…", "Helyi Codex-naplók keresése…") : t("Refreshing matches…", "Találatok frissítése…"));
      try {
        const result = await request('list', options(refresh));
        if (sequence !== expected || !dialog.open) return;
        searched = true;
        const select = project.lastChild;
        const previous = select.value;
        select.replaceChildren(new Option(t("All local projects", "Minden helyi projekt"), ''), ...result.projects.map((p) => new Option(p.label + ' · ' + p.code, p.code)));
        select.value = result.projects.some((p) => p.code === previous) ? previous : '';
        if ((previous && select.value !== previous) || (result.results.length === 0 && result.page > 1)) {
          page = 1;
          return listPage(false, focus);
        }
        renderRows(result, focus);
      } catch (error) {
        if (sequence === expected) feedback(error.message);
      }
    }

    function renderRows(result, focus) {
      const coverage = result.coverage;
      const message = result.matchCount ? result.matchCount + t(" found", " találat")
        : value(registration) === 'new' ? t("No connectable sessions found", "Nincs csatlakoztatható találat") : t("No matches found", "Nincs találat");
      const limit = coverage?.reason || coverage?.skipped
        ? t(" The search was incomplete. Narrow the date range or enter an exact UUID or file path.", ". A keresés nem teljes. Szűkítsd az időszakot, vagy adj meg pontos UUID-t vagy fájlútvonalat.") : '.';
      feedback(coverage ? message + ' · ' + coverage.inspected + t(" log headers, ", " naplófejléc, ") + coverage.days + t(" days", " nap") + limit : message + '.');
      list.replaceChildren();
      for (const entry of result.results) {
        const reason = entry.unavailableReason ?? (reattach
          ? (entry.registrationId === reattach && entry.canReattach ? null : 'different-session')
          : entry.registered ? 'already' : null);
        const check = input('checkbox', 0);
        check.checked = picked.has(entry.handle);
        check.disabled = reason !== null;
        const description = el('span', null, 'local-candidate-text');
        const date = entry.updatedAt ? t(" · File updated ", " · Fájl módosítva ") + new Date(entry.updatedAt).toLocaleString('hu-HU') : '';
        description.append(
          el('strong', entry.label ?? t("Untitled session", "Névtelen munkamenet")),
          el('small', entry.project + (entry.projectCode ? ' · ' + entry.projectCode : '') + ' · ' + roles[entry.role]),
          el('small', states[entry.state] + date + t(" · Model: ", " · Modell: ") + (entry.model ?? t("not reported", "nincs adat"))),
          el('small', entry.id),
        );
        if (reason) description.append(el('small', t("Cannot connect · ", "Nem csatlakoztatható · ") + unavailable[reason], 'local-unavailable'));
        else if (entry.registered) description.append(el('small', t("Already connected", "Már csatlakoztatva")));
        else if (entry.requiresProject) description.append(el('small', t("New project", "Új projekt")));
        check.addEventListener('change', () => {
          confirmation.replaceChildren();
          if (!check.checked) picked.delete(entry.handle);
          else if (reattach) {
            picked.clear();
            for (const other of list.querySelectorAll('input')) if (other !== check) other.checked = false;
            picked.set(entry.handle, entry);
          } else if (picked.size < 50) picked.set(entry.handle, entry);
          else { check.checked = false; feedback(t("Select up to 50 sessions at a time.", "Egyszerre legfeljebb 50 munkamenetet jelölhetsz ki.")); }
          showSelection();
        });
        const label = el('label', null, 'local-candidate');
        if (reason) label.tabIndex = 0;
        label.append(check, description);
        list.append(label);
      }
      back.hidden = !modeSource() || result.page <= 1;
      next.hidden = !modeSource() || !result.hasMore;
      footer.hidden = result.results.length === 0 && result.page === 1;
      showSelection();
      if (focus) {
        notice.tabIndex = -1;
        (list.querySelector('input:not(:disabled)') ?? notice).focus();
      }
    }

    async function loadExact(control) {
      const expected = ++sequence;
      picked.clear();
      list.replaceChildren();
      showSelection();
      confirmation.replaceChildren();
      feedback(t("Checking the local source…", "A helyi forrás ellenőrzése…"));
      try {
        const key = mode === 'uuid' ? 'thread' : 'file';
        const result = await request('exact', { view, [key]: control.value.trim() });
        if (sequence === expected && dialog.open) renderRows(result, true);
      } catch (error) {
        if (sequence === expected) feedback(error.message);
      }
    }

    async function confirmSelection() {
      if (picked.size === 0 || busy) return;
      const entries = [...picked.values()];
      const handles = entries.map((entry) => entry.handle);
      const expected = ++sequence;
      feedback(t("Checking the selected project folders…", "A kiválasztott projektmappák ellenőrzése…"));
      let preview, projects;
      try {
        ({ preview, projects } = await request('preview', { view, handles }));
      } catch (error) {
        if (sequence === expected && dialog.open) feedback(error.message);
        return;
      }
      if (sequence !== expected || !dialog.open || handles.length !== picked.size
        || handles.some((handle) => !picked.has(handle))) return;

      const needsProject = projects.some((project) => project.folder === null);
      const projectList = projects.length ? el('ul', null, 'local-project-preview') : null;
      if (projectList) {
        for (const project of projects) {
          const entry = picked.get(project.handle);
          const name = entry?.label ?? entry?.id ?? t('Untitled session', 'Névtelen munkamenet');
          projectList.append(el('li', `${name} · ${project.folder ?? t('The folder entered below', 'Az alább megadott mappa')}`));
        }
      }
      projectField.hidden = !needsProject;
      feedback('');
      const label = reattach ? t('Goal: reconnect this session', 'Cél: a munkamenet újracsatlakoztatása')
        : t(`Goal: connect ${entries.length} session${entries.length === 1 ? '' : 's'}`, `Cél: ${entries.length} munkamenet csatlakoztatása`);
      const accept = button(reattach ? t("Confirm reconnection", "Újracsatlakoztatás jóváhagyása") : t("Confirm connection", "Csatlakoztatás jóváhagyása"), async () => {
        if (busy) return;
        if (needsProject && !projectPath.value.trim()) { feedback(t("Enter the local folder for the selected project.", "Add meg a kiválasztott projekt helyi mappáját.")); projectPath.focus(); return; }
        busy = true;
        panel.inert = true;
        accept.disabled = true;
        try {
          const result = await request('connect', {
            view, handles, preview, confirm: true,
            ...(needsProject ? { projectPath: projectPath.value.trim() } : {}),
            ...(reattach ? { reattach } : {}),
          });
          const done = result.outcomes.filter((entry) => ['registered', 'reattached'].includes(entry.status)).length;
          if (done) await refreshPanel();
          if (!dialog.open) return;
          busy = false;
          panel.inert = false;
          const rows = el('ul');
          for (const item of result.outcomes) {
            const entry = entries.find((candidate) => candidate.handle === item.handle);
            rows.append(el('li', (entry?.label ?? entry?.id ?? t("Session", "Munkamenet")) + ' · ' + (outcomes[item.status] ?? item.status)));
          }
          if (searched) await listPage();
          picked.clear();
          list.querySelectorAll('input:checked').forEach((check) => { check.checked = false; });
          showSelection();
          confirmation.replaceChildren(el('h3', done + ' / ' + entries.length + t(" connected", " csatlakoztatva")), rows, actionRow(button(t("Done", "Kész"), () => dialog.close(), 'primary')));
          confirmation.querySelector('button').focus();
          feedback(t("See the results below.", "Az eredmények alább láthatók."));
        } catch (error) { feedback(error.message); }
        finally { busy = false; panel.inert = false; accept.disabled = false; }
      }, 'primary');
      confirmation.className = 'local-confirmation';
      confirmation.replaceChildren(el('h3', label));
      if (projectList) confirmation.append(el('p', t("Project folders found in the selected session logs", "A kijelölt munkamenetek naplójából kiolvasott projektmappák")), projectList);
      confirmation.append(projectField, actionRow(
        button(t("Back", "Vissza"), () => { confirmation.replaceChildren(); confirm.focus(); }), accept));
      (needsProject ? projectPath : accept).focus();
    }

    function selectMode(nextMode) {
      sequence++;
      mode = nextMode;
      page = 1;
      searched = false;
      picked.clear();
      list.replaceChildren();
      confirmation.replaceChildren();
      form.replaceChildren();
      footer.hidden = true;
      showSelection();
      for (const item of controls.children) item.setAttribute('aria-pressed', String(item.dataset.mode === mode));
      if (modeSource()) {
        const filters = el('div', null, 'local-fields');
        filters.append(project, state, role, registration, interval);
        form.append(field(t("Search sessions", "Munkamenetek keresése"), search), filters, actionRow(button(t("Search available sessions", "Elérhető munkamenetek keresése"), () => {
          page = 1;
          listPage(true, true);
        }, 'primary')));
        feedback(reattach ? t("Select the session to reconnect.", "Válaszd ki az újracsatlakoztatni kívánt munkamenetet.") : t("By default, the list shows unconnected sessions. Use Connection status to see all sessions.", "Alapból a még nem csatlakoztatott munkamenetek láthatók. A csatlakoztatás állapotánál választhatod a teljes listát."));
      } else {
        const control = input('text', 4096);
        form.append(field(mode === 'uuid' ? t("Full conversation UUID", "A beszélgetés teljes UUID-je") : t("Full path to the local JSONL file", "A helyi JSONL-fájl teljes útvonala"), control),
          actionRow(button(t("Check source", "Forrás ellenőrzése"), () => loadExact(control), 'primary')));
        control.addEventListener('keydown', (event) => {
          if (event.key === 'Enter') { event.preventDefault(); loadExact(control); }
        });
        feedback('');
      }
    }

    let timer;
    function filterChanged() {
      if (!searched) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (!dialog.open || !modeSource()) return;
        page = 1;
        listPage();
      }, 120);
    }
    search.addEventListener('input', filterChanged);
    for (const label of [project, state, role, registration]) label.lastChild.addEventListener('change', filterChanged);
    selectedCount = el('span', '');
    selectedCount.setAttribute('role', 'status');
    next = button(t("Next page", "Következő oldal"), () => { page++; listPage(false, true); });
    back = button(t("Previous page", "Előző oldal"), () => { if (page > 1) { page--; listPage(false, true); } });
    confirm = button(t("Review selection", "Kijelölés ellenőrzése"), confirmSelection, 'primary');
    footer = actionRow(back, next, selectedCount, confirm);
    controls.append(...modes.map(([id, label]) => {
      const control = button(label, () => { if (!busy) selectMode(id); });
      control.dataset.mode = id;
      return control;
    }));
    panel.append(controls, form, notice, list, footer, confirmation);
    selectMode(reattach ? 'uuid' : 'list');
    show();
    controls.querySelector('[aria-pressed="true"]').focus();
  }

  function edit(trigger, refreshPanel, { action, id, label, hidden }) {
    const rename = action === 'rename-project' || action === 'rename-session';
    const title = rename ? (action === 'rename-project' ? t("Project name", "Projekt neve") : t("Session name", "Munkamenet neve"))
      : action === 'remove' ? t("Remove registration", "Csatlakoztatás törlése") : hidden ? t("Hide session", "Munkamenet elrejtése") : t("Show session", "Munkamenet megjelenítése");
    const { dialog, panel, notice, show } = localDialog(title, trigger, t("Close", "Bezárás"));
    const control = input('text', 80);
    control.value = label ?? '';
    if (rename) panel.append(field(t("Display name", "Megjelenített név"), control));
    else panel.append(el('p', action === 'remove'
      ? t("The registration will disappear from the panel. The original log stays on disk.", "A bejegyzés eltűnik a panelről. Az eredeti napló a lemezen marad.")
      : t("The registration stays in place. This changes what the panel displays.", "A csatlakoztatás megmarad. Itt a megjelenítést módosítod.")));
    const apply = button(rename ? t("Save name", "Név mentése") : t("Confirm", "Megerősítés"), async () => {
      apply.disabled = true;
      try {
        if (action === 'remove') {
          const outcome = await request('remove', { id, confirm: true });
          if (outcome.displayCleared === false) {
            notice.textContent = t("The registration was removed. Its saved display settings could not be cleared.", "A csatlakoztatás megszűnt. A mentett megjelenítési beállítások törlése sikertelen.");
            await refreshPanel();
            apply.hidden = true;
            return;
          }
        }
        else await request('edit', { action, id, ...(rename ? { label: control.value } : { hidden }) });
        await refreshPanel();
        if (dialog.open) dialog.close();
      } catch (error) { notice.textContent = error.message; }
      finally { apply.disabled = false; }
    }, action === 'remove' ? 'danger' : 'primary');
    panel.append(notice, actionRow(button(t("Cancel", "Mégse"), () => dialog.close()), apply));
    control.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); apply.click(); } });
    show();
    if (rename) { control.focus(); control.select(); }
  }
  return { connect, edit };
}

