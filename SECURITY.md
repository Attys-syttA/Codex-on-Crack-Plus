# Security and privacy

codex-on-crack installs agent guidance, role agent files, and a few scripts.
Guidance, file scopes, and git worktrees are not operating-system security
boundaries. Your existing sandbox, approval, and repository restrictions
continue to apply.

The three core skills guide the agent, which can edit project files through its
existing tools within the user’s authorization. The optional panel has a separate
skill and server. The bundled scripts have the filesystem effects listed below.

## What the scripts may write

- `$CODEX_HOME/crack/crack.toml`, `$CODEX_HOME/agents/crack_*.toml`, and their
  backups and receipts under `$CODEX_HOME/crack-backups/`.
- With explicit `--migrate-legacy`: removal of the old marker-delimited policy
  block, preserving its contents in the undo receipt. Legacy roles/skills remain.
- Only with your consent (`--policy`): a marker-delimited block in
  `$CODEX_HOME/AGENTS.md`, or in `AGENTS.override.md` when that file has content.
- `worktree.mjs` only: `<repo>/.crack/` and a `/.crack/` line in
  `.git/info/exclude`.

The setup scripts never write `config.toml`; a test enforces that every other target is
refused. They refuse to write through symlinks, refuse to overwrite files they
did not create or that you edited, and never commit, push, or deploy.

## The optional build panel

`plugins/codex-on-crack-panel` is opt-in and separate from the main plugin. It
reads only the workspaces, run directories, and images its `panel.json` names,
resolving real paths inside registered roots and re-verifying each file through
its open descriptor (no symlinks, size limits, regular files only). It writes
only its own state directory (review records, launch history, profile leases,
and copies of the exact confirmed launch/resume inputs) and, when you enable
launching and confirm a launch, a new run directory through `lead.mjs`. The
localhost panel binds `127.0.0.1` behind a per-launch token with Host/Origin
checks and JSON-only mutations. That token authenticates a local client, not a
person, and is not a boundary against other processes running as your OS user;
recorded decisions name the channel they arrived by, not who clicked. It never accepts a command, path,
or process id from the browser, never signals a process it did not start, and
never returns prompts, transcripts, control tokens, or paths. Inside a host, it
shares bounded facts about a run or review only when you click it, and it sends
a chat message only after you confirm the exact text. Its host settings are view
preferences stored in its own state directory. See its
[README](plugins/codex-on-crack-panel/README.md#security-model).

### Zod runtime code generation (JIT)

Starting with CoC+ Core 2.2.8 and Panel 0.6.1, the browser-based MCP panel
disables automatic Zod runtime code generation before the SDK initializes
its validation schemas. This is a defense-in-depth measure. It is
enabled automatically and requires no user configuration.

The browser bundle retains the Zod compiler as part of the SDK dependency
bundle. The early setting selects the interpreter for the automatic
object-schema validation path while preserving the SDK and its schema
APIs. A static CodeQL scan may still flag the bundled code-generation
implementation because it remains present in the shipped JavaScript.

The reviewed MCP paths use fixed SDK or application schemas. Incoming
messages and tool results supply values that those schemas validate.
The review did not establish an exploitable CoC+ vulnerability through
those paths.

In a controlled test with a synthetic MCP host, the original bundle
and a same-source control without the early setting each made 15
dynamic function calls during initialization and refresh. The updated
bundle made zero. It also connected and refreshed in a sandboxed Chrome
iframe with a synthetic host, and passed 14 targeted MCP and host-protocol
tests. In the local comparison, panel timing differences were within
experimental variability. The isolated check of a warmed SDK response
schema took roughly 0.3 microseconds more per response with JIT disabled.

Hosted CodeQL retained the same static finding and all four data-flow
traces. The maintainers closed it as mitigated after comparing that
result with the controlled audit. See [CodeQL alert #1](https://github.com/Attys-syttA/Codex-on-Crack-Plus/security/code-scanning/1).

The identical JIT-disabled UI bundle opened in Codex mode in the Windows
ChatGPT desktop app (26.1201.5006.0), connected to the local MCP server,
rendered observed session data, and refreshed while reading session history.
The desktop check exercised functionality. Dynamic function calls were
counted in the controlled test described above.

This setting covers the browser-based MCP panel's automatic Zod
code-generation path. It leaves server-side validation and the
separate localhost and replay entry points unchanged. It neither
restricts general JavaScript execution nor establishes protection
against unrelated vulnerabilities.

### Offline replay and MCP resource validation

Core 2.2.8 and Panel 0.6.1 decode recorded raster images and display them
through browser-created object URLs in offline replay. The exporter
embeds recording JSON literally, preserving text in the recording.
The offline image display was verified in Chrome.

The MCP test suite uses a DOM parser to check that the shipped HTML
resource contains its inline bundle and has no script or link elements
with external references. This assertion checks the packaged document
during testing.

## Static setup boundaries

- Setup, doctor, selection, and local trial recording do not call models. The
  external Claude runner explicitly launches the official client, which uses
  the authorized subscription route; real delegated work uses its provider.
- Paid probes such as certification, live model tests, and router smoke tests
  require separate authorization. Delegated tasks send selected context and
  tool output to the configured provider. Limit shared context to the approved
  source, especially for private repositories.
- Keep configuration contents, credentials, and private router URLs out of
  diagnostic output. Parser and unexpected errors use bounded diagnostic text.

The Codex plugin manager can register marketplace/plugin settings separately.
Role instructions and model catalog entries do not prove actual routing. Verify
client-recorded child metadata before using a role for private work.

Enter provider credentials only through your provider's private setup flow.
Never paste a provider key into assistant chat.

Never publish authentication files, API keys, private router capability URLs,
local model catalogs, receipts, instruction backups, or unredacted task and
provider logs. The synthetic credentials in this repository's tests are fake.

## Protected independent review

Use the Claude Code or Antigravity protected profile with approved evidence.
The evidence server exposes frozen files and explicitly approved checks. A
check copies its read-only input to disposable writable storage and runs in an
offline Linux container. The provider CLI itself runs on the host under its
configured permissions.
Review the provider and evidence sharing scope before sending source, and keep
receipts local unless their publication is authorized.
[Protected review guide](plugins/codex-on-crack/skills/crack/references/protected-review.md)

## Reporting a vulnerability

Use GitHub's private vulnerability reporting on this repository when the
maintainer has enabled it. Otherwise, open a minimal issue asking for a private
contact, without exploit details, secrets, or private logs. No response-time
guarantee is offered.

Useful reports include the plugin, client, and Node versions, the affected
behavior, and a synthetic reproduction. Keep security checks in place while
investigating: do not disable router authentication or approval controls to
make a test pass.
