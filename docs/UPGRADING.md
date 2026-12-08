# From Astra Flash Orchestrator to Codex on Crack

The upstream Codex on Crack project grew from Astra Flash Orchestrator into a
package with selectable workers, a Claude Code route, host-tool handoffs, and a
workspace panel. Codex on Crack Plus adapts that project to our Windows-based
Codex and review workflow. The Astra + Flash arrangement remains available when
its native role and route are configured.

## What an update does and does not change

Pulling repository changes updates the source checkout. It does not automatically
migrate an installed skill, replace a managed policy, change a provider, or refresh
an existing conversation. Plugin installation and worker configuration are
separate steps. Keep the original install receipt and a copy of your working
checkout until you have verified the replacement.

| Original setup | New setup |
| --- | --- |
| Personal `astra-flash-orchestrator` skill | Three plugin skills: `crack-plan`, `crack-setup`, `crack` |
| Named `astra_flash_builder` role | Compatible configured worker roles, chosen explicitly |
| Astra plans, Flash builds, Astra reviews | That arrangement plus other supported lead/worker combinations |
| Managed Astra/Flash policy | Optional managed policy, with a scoped legacy migration and undo receipt |
| Original measurement visual | Optional workspace panel, visual feedback, usage, and replay |

## Try it without replacing your current workflow

1. Keep a copy of the old checkout and its install receipts. Do not reset a clone
   with local changes to obtain the update.
2. Read [the installation guide](../INSTALL-IN-CODEX.md) and check the required
   client, Node.js version, and model access before changing your setup.
3. Install the core plugin, then the optional panel, using
   [the installation guide](../INSTALL-IN-CODEX.md).
4. Ask setup to inspect your existing roles and available routes. Keep your
   current lead model and credentials. Installation makes no paid model requests.
5. Try a small, useful build that you authorize, then inspect the result and usage.

## Switch the existing Codex installation

Keep extracted releases in separate, user-owned directories. A Windows example
is `%LOCALAPPDATA%/Codex/CoC/packages/<release-id>`. Keep the prior directory and
note its marketplace source before changing it. Compare each new archive with
the release checksum and run `node scripts/release.mjs --check` from its extracted
directory. A versioned source directory stays usable if a development checkout
is moved or deleted.

The existing host configuration stays in your Codex home. Keep the existing
`config.toml`, personal instructions, `crack/crack.toml` and generated role files.
If you use the panel, also keep `crack/panel.json` and the configured state
directory. Record which of the two plugins you use and keep a private copy of
the affected configuration before making changes. Authentication stays with
each provider's native client.

If the marketplace source is already set to the new directory, reinstall the
plugins you use from that source. To move it to the new directory, remove that
marketplace registration, and then add the new directory and reinstall the
same plugins. Run the following from the checked new package root on macOS or
Linux. Omit the marketplace removal on a first install and omit the panel
command if you do not use the panel.

```sh
codex plugin marketplace remove codex-on-crack
codex plugin marketplace add "$PWD"
codex plugin add codex-on-crack@codex-on-crack
codex plugin add codex-on-crack-panel@codex-on-crack
```

Use `codex plugin marketplace add (Get-Location).Path` in Windows PowerShell.
Open a fresh Codex conversation to confirm that the selected plugins, roles
and panel settings still match your setup. If you also use the original Astra
Flash Orchestrator policy, ask:

> Set up Codex on Crack using my existing models and routes. I have an
> Astra Flash Orchestrator installation. Check for its managed policy and show
> the exact migration before applying it. Preserve my host model, permissions,
> credentials, unrelated instructions, and original role files. Do not run paid
> inference during setup. Keep an undo receipt.

Setup supports `--migrate-legacy` for an explicitly agreed policy transaction.
It backs up and removes only the recognized legacy marked block. Old skill and
role files remain in place. Do not run both orchestration policies for one task.
Custom or unrecognized policy text needs individual review; do not delete it to
force setup through. Restart the client when needed to load changed agent files,
after ongoing work has finished.

Start a fresh chat for the first build. A successful install is not proof of a
working model route; verify that with your first authorized task.

## If you want to go back

If you also updated the optional Windows Dashboard shortcut, use the
[shortcut helper](../INSTALL-IN-CODEX.md#optional-windows-dashboard-shortcut)
from the retained package that previously supplied it. Verify the panel
version shown in the dashboard and the expected profile before continuing.

If only the plugins changed, re-register the retained older package directory
using the same marketplace commands, and reinstall the versions you used
before. Verify the effective plugin versions and settings in a fresh session.
If a later edit conflicts with the saved configuration, review and restore the
affected keys individually. The retained package stays separate from the
plugin cache and provider login.

Use the new setup transaction's undo receipt as described in the
[install guide](../INSTALL-IN-CODEX.md#undo-worker-setup). Preview undo first;
it refuses to overwrite later edits. Remove the optional plugins separately if
you no longer want them. Plugin removal alone does not restore roles or policy.
Do not delete shared provider configuration, keys, or the entire agents directory.

## OpenCode users

The original repository also supports OpenCode. This Codex plugin installation
is not an OpenCode migration. Keep using your existing OpenCode installation
and its instructions; do not apply Codex policy changes to that setup.
The legacy package, installer and tests are available under
[`legacy/astra-flash-orchestrator`](../legacy/astra-flash-orchestrator/README.md).
Run its commands from that directory. See the root
[OpenCode guide](../INSTALL-IN-OPENCODE.md) for the entry point.

## Repository URL

For this distribution, use
[Attys-syttA/Codex-on-Crack-Plus](https://github.com/Attys-syttA/Codex-on-Crack-Plus).
Use `git remote -v` to check which repository the checkout tracks. If you have
an upstream checkout and want to try Plus, clone the distribution
repository into a separate folder and use the [installation guide](../INSTALL-IN-CODEX.md).

The former `ethanplusai/astra-flash-orchestrator` address redirects to the
[original Codex on Crack project](https://github.com/ethanplusai/codex-on-crack).
