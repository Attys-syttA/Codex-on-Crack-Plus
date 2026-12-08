#!/usr/bin/env node
// Build panel CLI.
//
//   serve [--config FILE | --demo] [--port N]   localhost fallback (127.0.0.1)
//   mcp   [--config FILE]                       stdio MCP server with the MCP App UI
//   check [--config FILE]                       validate a configuration, launch nothing
//
// The configuration defaults to $CRACK_PANEL_CONFIG, then
// $CODEX_HOME/crack/panel.json, then ~/.codex/crack/panel.json.
import fs from 'node:fs';
import { connectSession, askQuestion, emptyPanelDocument, registerCatalogSessions } from './connect.mjs';
import { checkedCandidate, SessionCatalog } from './session-catalog.mjs';
import { editWorkspaceDisplay, readWorkspaceDisplay, removeRegistration } from './workspace-display.mjs';
import { PanelError } from './paths.mjs';
import { createLauncherTickets, openManagedPanel, publishInstance } from './launcher-state.mjs';
import { readBrowserPreferences, writeBrowserPreference } from './preferences.mjs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { loadPanelConfig, validatePanelConfig } from './config.mjs';
import { PanelController, SOURCE_LEAD_CLI } from './controller.mjs';
import { createDemo } from './demo.mjs';
import { startServer } from './http.mjs';
import { createRecording, addCheckpoint, exportRecording } from './recording.mjs';

const USAGE = `Usage:
  panel serve [--config FILE | --demo] [--port N]
  panel mcp   [--config FILE]
  panel open  [--config FILE]                 reuse or open the local dashboard
  panel check [--config FILE]
  panel connect (--current | --thread ID | --session FILE) --workspace DIR [--label TEXT] [--details] [--config FILE]
  panel record --out NEW_DIR [--config FILE] [--sources FILE] [--details] [--interval MS] [--once]
  panel ask --workspace DIR --id QUESTION_ID --question TEXT [--label TEXT] [--file IMAGE] [--config FILE]
  panel checkpoint --recording DIR --file JSON
  panel export --recording DIR --out NEW_DIR [--details] [--images]
Nothing is launched unless the configuration enables launching and you confirm a launch in the panel.`;

export function defaultConfigPath(env = process.env) {
  if (env.CRACK_PANEL_CONFIG) return path.resolve(env.CRACK_PANEL_CONFIG);
  const home = env.CODEX_HOME ? path.resolve(env.CODEX_HOME) : path.join(os.homedir(), '.codex');
  return path.join(home, 'crack', 'panel.json');
}

// A built bundle ships its own copy of the adapter CLI next to itself.
export function leadCliPath(moduleUrl = import.meta.url) {
  const bundled = path.join(path.dirname(fileURLToPath(moduleUrl)), 'lead.mjs');
  return fs.existsSync(bundled) ? bundled : SOURCE_LEAD_CLI;
}

function parse(argv) {
  return parseArgs({
    args: argv,
    strict: true,
    allowPositionals: false,
    options: {
      id:{type:'string'},question:{type:'string'},session: {type:'string'},thread:{type:'string'},current:{type:'boolean'},workspace:{type:'string'},label:{type:'string'},out: { type: 'string' }, sources: { type: 'string' }, recording: { type: 'string' }, file: { type: 'string' }, interval: { type: 'string' }, once: { type: 'boolean' }, details: { type: 'boolean' }, images: { type: 'boolean' }, config: { type: 'string' }, demo: { type: 'boolean' }, port: { type: 'string' }, managed: { type: 'boolean' }, help: { type: 'boolean' },
    },
  }).values;
}

export function localPanelController(configPath, { env = process.env } = {}) {
  const localConfig = () => {
    if (!fs.lstatSync(configPath, { throwIfNoEntry: false })) {
      return { ...emptyPanelDocument(configPath), providerRuns: [], routes: [] };
    }
    return loadPanelConfig(configPath);
  };
  const controller = new PanelController({ config: localConfig(), leadCli: leadCliPath(), env });
  controller.reloadSources = localConfig;
  const verifiedConfig = () => {
    const config = localConfig();
    if (config.stateDir !== controller.config.stateDir) throw new PanelError('state_changed', 'Reopen the panel after the state folder changes.', 409);
    return config;
  };
  const catalog = new SessionCatalog({ env, readConfig: verifiedConfig });
  const local = {
    display: () => readWorkspaceDisplay(controller.stateDir),
    preferences: () => readBrowserPreferences(controller.stateDir),
    savePreference(set) {
      verifiedConfig();
      return writeBrowserPreference(controller, set);
    },
    list: (body) => catalog.list(body),
    exact: (body) => catalog.exact(body),
    preview: (body) => {
      verifiedConfig();
      return catalog.preview(body);
    },
    connect(body) {
      verifiedConfig();
      const chosen = catalog.selection(body);
      return registerCatalogSessions(configPath, chosen, { ...body, openCandidate: checkedCandidate });
    },
    remove: (body) => removeRegistration(configPath, controller, body),
    edit: (body) => editWorkspaceDisplay(controller, verifiedConfig(), body),
  };
  return { controller, local };
}

async function serve(values) {
  const port = values.port === undefined ? 4327 : Number(values.port);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('--port must be an integer from 0 to 65535');
  let controller;
  let local;
  let demo = null;
  if (values.demo) {
    if (values.config) throw new Error('--demo and --config are exclusive: demo and real runs never share a panel');
    demo = createDemo();
    controller = new PanelController({ config: demo.config, provenance: 'demo', demo, leadCli: leadCliPath() });
  } else {
    ({ controller, local } = localPanelController(path.resolve(values.config ?? defaultConfigPath())));
  }
  const configPath = path.resolve(values.config ?? defaultConfigPath());
  const secret = values.managed && process.env.COC_PANEL_MANAGED_SECRET;
  if (values.managed && (values.demo || !secret || port !== 0)) throw new Error('Invalid managed launch.');
  delete process.env.COC_PANEL_MANAGED_SECRET;
  const launcher = secret ? createLauncherTickets(secret) : null;
  const { server, url, port: bound } = await startServer({ controller, port, local, launcher });
  if (launcher) {
    try { publishInstance(configPath, bound, secret, fileURLToPath(import.meta.url)); }
    catch (error) { controller.close(); server.close(); throw error; }
  } else process.stdout.write(`Build panel (${controller.provenance}): ${url}\nLocal only (127.0.0.1). The token in the link is required; keep it private. Ctrl+C to stop.\n`);
  const stop = () => {
    controller.close();
    server.close(() => {
      demo?.cleanup();
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

function check(values) {
  const file = values.config ?? defaultConfigPath();
  let doc;
  try {
    doc = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return { ok: false, config: file, problems: ['The configuration is missing or not valid JSON.'] };
  }
  const result = validatePanelConfig(doc);
  return {
    ok: result.ok,
    config: file,
    problems: result.problems,
    summary: result.ok ? {
      workspaces: result.config.workspaces.length,
      runs: result.config.runs.length,
      sessions: result.config.sessions.length,
      missingSessions: result.config.sessions.filter((session) => session.identity === null).map((session) => session.id),
      reviews: result.config.reviews.length,
      profiles: result.config.launch.profiles.length,
      launchEnabled: result.config.launch.enabled,
    } : null,
    model_calls_made: false,
  };
}

export async function main(argv = process.argv.slice(2)) {
  const [command, ...rest] = argv;
  let values;
  try {
    values = parse(rest);
  } catch (error) {
    process.stderr.write(`${error.message}\n${USAGE}\n`);
    return 2;
  }
  if (values.help || !command) {
    process.stdout.write(`${USAGE}\n`);
    return command ? 0 : 2;
  }
  if (command === 'record') {
    if(!values.out) throw Error('--out is required');
    const recorder=createRecording({out:values.out,configPath:values.config??(values.sources?null:defaultConfigPath()),sourcesPath:values.sources,details:values.details===true,intervalMs:values.interval===undefined?2000:Number(values.interval)});
    let stopping=false;let wake=null;
    const stop=()=>{stopping=true;wake?.();};
    process.once('SIGINT',stop);process.once('SIGTERM',stop);
    process.stdout.write(`Recording locally in ${recorder.dir}. No model calls. Stop with Ctrl+C; export afterward.\n`);
    try {
      do {
        const result=await recorder.sample();
        if(result.problems.length)process.stderr.write(`Capture frame ${result.frames}: ${result.problems.join('; ')}\n`);
        if(values.once||stopping)break;
        await new Promise(resolve=>{const timer=setTimeout(resolve,values.interval===undefined?2000:Number(values.interval));wake=()=>{clearTimeout(timer);resolve();};});wake=null;
      }while(!stopping);
      recorder.finish();
    }catch(error){recorder.finish('failed');throw error;}
    finally{process.removeListener('SIGINT',stop);process.removeListener('SIGTERM',stop);}
    return 0;
  }
  if(command==='ask'){process.stdout.write(JSON.stringify(askQuestion({...values,configPath:values.config??defaultConfigPath()}))+'\n');return 0;}
  if (command === 'connect') {
    if ([values.session, values.thread, values.current].filter(Boolean).length !== 1) throw Error('Choose one of --current, --thread or --session.');
    const thread = values.current ? process.env.CODEX_THREAD_ID : values.thread;
    if (values.current && !thread) throw Error('This shell has no Codex thread ID. Use --thread or --session.');
    const result = connectSession({ configPath: values.config ?? defaultConfigPath(), file: values.session,
      thread, workspace: values.workspace, label: values.label, details: values.details });
    process.stdout.write(JSON.stringify(result) + '\n');
    return 0;
  }
  if(command==='checkpoint') {
    if(!values.recording||!values.file)throw Error('--recording and --file are required');
    addCheckpoint(values.recording,values.file);process.stdout.write('Checkpoint recorded locally.\n');return 0;
  }
  if(command==='export') {
    if(!values.recording||!values.out)throw Error('--recording and --out are required');
    process.stdout.write(JSON.stringify(exportRecording({recording:values.recording,out:values.out,details:values.details===true,images:values.images===true}),null,2)+'\n');return 0;
  }
  if (command === 'open') {
    await openManagedPanel({ configPath: values.config ?? defaultConfigPath(), entry: fileURLToPath(import.meta.url) });
    return 0;
  }
  if (command === 'serve') {
    await serve(values);
    return null;
  }
  if (command === 'mcp') {
    const { runStdioServer } = await import('./mcp/server.mjs');
    await runStdioServer({ configPath: values.config ?? defaultConfigPath(), leadCli: leadCliPath() });
    return null;
  }
  if (command === 'check') {
    const result = check(values);
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return result.ok ? 0 : 1;
  }
  process.stderr.write(`Unknown command ${JSON.stringify(command)}.\n${USAGE}\n`);
  return 2;
}

function isEntrypoint() {
  try {
    return fs.realpathSync(process.argv[1] ?? '') === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isEntrypoint()) {
  main().then((code) => {
    if (code !== null) process.exitCode = code;
  }).catch((error) => {
    process.stderr.write(`panel: ${error.message}\n`);
    for (const problem of error.problems ?? []) process.stderr.write(`  - ${problem}\n`);
    process.exitCode = 1;
  });
}
