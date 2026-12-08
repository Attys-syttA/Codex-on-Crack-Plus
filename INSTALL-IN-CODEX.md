# Install Codex on Crack Plus

You need Node.js 24.15+, a Codex client with plugin support, and your own model
access. For external Opus or Sonnet sessions, install the official Claude Code
client and sign in with your subscription. On Windows, the doctor looks for a
native `claude.exe` on PATH. Native workers require a compatible configured
model route.

## Install the plugins

Use an extracted release from [Codex-on-Crack-Plus](https://github.com/Attys-syttA/Codex-on-Crack-Plus)
or a checkout in a stable folder. From its root on macOS or Linux:

```sh
codex plugin marketplace add "$PWD"
codex plugin add codex-on-crack@codex-on-crack
```

From the checkout root in Windows PowerShell:

```powershell
codex plugin marketplace add (Get-Location).Path
codex plugin add codex-on-crack@codex-on-crack
```

Add the optional activity and review panel:

```sh
codex plugin add codex-on-crack-panel@codex-on-crack
```

These commands register the local package in your Codex installation. They do not
make paid model requests or configure provider credentials. Start a fresh chat
after installing so the skills load.

## Choose models

Select your host model in the Codex composer. In a new chat, ask:

> Help me set up Codex on Crack. Check my configured models and routes,
> recommend a worker, and show me the setup changes before applying them.

Setup preserves the selected host, effort, provider configuration, credentials,
and unrelated roles. A compatible role in local metadata is not proof of a
successful request to that provider.

If you already use Astra Flash Orchestrator, follow the
[upgrade guide](docs/UPGRADING.md). Use one orchestration policy for a task;
setup does not silently replace a legacy policy.

## Start a project

> Help me plan this feature. Recommend who should do what, define acceptance
> checks, and agree on the plan with me before building.

Or request a supported arrangement directly:

> Run subagents through Opus 5.5.

To observe the build, ask to connect the workspace and its runs to the panel.
Follow [opening the panel](plugins/codex-on-crack-panel/README.md#opening-the-panel)
for browser setup and native client support. In VS Code, use the browser flow
when the extension does not expose a panel entrypoint. See
[recording and replay](docs/RECORDING.md).

For an authorized independent reviewer, see the
[protected review guide](plugins/codex-on-crack/skills/crack/references/protected-review.md).

## Update

Keep the currently registered package in place until the replacement works.
For a versioned package, preview and follow the
[update and rollback procedure](docs/UPGRADING.md#switch-the-existing-codex-installation).
Start a fresh conversation after installing. Restart an active client when it
needs to reload changed agent files.

## Terminal setup

```sh
node plugins/codex-on-crack/skills/crack/scripts/setup.mjs scan
node plugins/codex-on-crack/skills/crack/scripts/setup.mjs plan --roles /absolute/path/to/draft.toml
node plugins/codex-on-crack/skills/crack/scripts/setup.mjs apply --roles /absolute/path/to/draft.toml
node plugins/codex-on-crack/skills/crack/scripts/doctor.mjs
```

Use `--profile` consistently if configuring a named profile. Generated roles and
configuration live under `$CODEX_HOME/agents/` and `$CODEX_HOME/crack/`;
setup receipts live under `$CODEX_HOME/crack-backups/`.

## Undo worker setup

```sh
node plugins/codex-on-crack/skills/crack/scripts/setup.mjs undo --receipt /absolute/path/to/receipt.json
node plugins/codex-on-crack/skills/crack/scripts/setup.mjs undo --receipt /absolute/path/to/receipt.json --apply
```

Undo previews first and refuses to overwrite later edits. Reverse newer
transactions before older ones. Keep receipts. Removing a plugin and undoing
worker setup are separate actions; plugin removal does not restore roles or
policy changes.

## Optional Windows Dashboard shortcut

From a verified CoC+ package, run the shortcut helper with a stable,
user-owned directory and a .lnk path. The shortcut is separate from the
installed Codex plugins. Use a distinct shortcut, runtime store and panel
configuration for testing. Example in PowerShell:

~~~powershell
$panelStore = Join-Path $env:LOCALAPPDATA 'CodexOnCrack/PanelDashboard'
$shortcut = Join-Path ([Environment]::GetFolderPath('Desktop')) 'CoC+ Dashboard.lnk'
./scripts/panel-shortcut.ps1 -InstallDirectory $panelStore -ShortcutPath $shortcut
~~~

Use **-PanelConfig** to name an existing configuration when the default is
inappropriate. The shortcut stages a copy of the exact verified panel runtime
outside the plugin cache. It uses the current user's default browser and the
existing panel profile. If Windows blocks script execution, the hidden shortcut
may close before it can show an error. Check the effective PowerShell execution
policy and use the standalone browser workflow if the policy prevents the
shortcut from starting. Run the same helper from a verified older
package that supports the shortcut to select that version again. Keep the
existing profile and the earlier release store available during rollback.
