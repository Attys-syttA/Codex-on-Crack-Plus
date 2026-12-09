![Codex on Crack Plus](panel/assets/brand/banner_coc_plus.png)

# Codex-on-Crack-Plus

Coordinate configured models from Codex for planning, implementation, and review.

Codex-on-Crack-Plus builds on Ethan Rogers's original
[Codex on Crack](https://github.com/ethanplusai/codex-on-crack), formerly
**Astra Flash Orchestrator**. We developed it further for our Windows-based
Codex setup and the way we plan, delegate, and review work. The upstream base
is [2.2.2+codex.20261002 (commit `9dee6ca`)](https://github.com/ethanplusai/codex-on-crack/commit/9dee6ca9aaa73e0008123eff872871e88b94a12a).
The [MIT license and copyright notice](LICENSE) from the original project
are preserved. CoC+ is maintained separately from upstream. See the
[source inventory](#sources-and-attribution).

This source tree contains Core `2.2.8+codex.20261209` and optional Panel
`0.6.1`.

> Run subagents through Opus 5.5.

> Have Opus plan this and Flash implement it. Bring the result back for review.

> Help me choose which of my models should work on this project.

You describe the work. The skills find the supported route in your setup, agree
on the plan with you, and carry the assignment through implementation and review.
You don't have to explain the CLI or your subscription in every prompt.

[Install](INSTALL-IN-CODEX.md) · [Upgrade](docs/UPGRADING.md) ·
[Workflow](docs/WORKFLOW.md) · [Panel](plugins/codex-on-crack-panel/README.md) ·
[OpenCode / legacy installer](INSTALL-IN-OPENCODE.md)

CoC+ is distributed from a reviewed export of the canonical development
repository. Fixes are made in the development source and included in a later
reviewed export. The GitHub CI configuration checks Windows and Ubuntu, the
panel build, legacy tests, package integrity and dependency security.
See [Contributing](CONTRIBUTING.md) for what the checks cover.

## One conversation, different models

Your selected **Codex model** keeps the conversation, coordinates the work, and
uses the host's available tools. It can delegate to a compatible native worker,
including a model configured through Codex Router.

**Opus 5.5** or explicitly selected **Sonnet 5.5** can implement a whole
assignment through your authenticated Claude Code client. Claude can also plan
and review the build while Codex dispatches a native worker, such as **DeepSeek
V4.1 Flash**, for implementation. Codex returns worker results and host-tool
evidence to the lead.

That means you can use Claude for a build and still ask the Codex host to check
it in the browser, use available computer tools, or generate an image. External
Claude sessions do not directly inherit Codex tools or replace the model selected
in your composer. The host performs those steps.

| Arrangement | Who does what |
| --- | --- |
| Codex host + native worker | The host scopes and reviews; a compatible configured worker implements. |
| Codex host + Opus | Opus implements through Claude Code; Codex coordinates and validates. |
| Codex host + Opus + native worker | Opus plans and reviews; Codex handles dispatch and tool requests; the worker implements. |
| Just the current model | Small tasks and explicit solo work stay in the current conversation. |

Model choice is yours. Recommendations use your configured roles, preferences,
and declared capabilities. The package doesn't benchmark every model or silently
substitute another model or billing route. The Claude adapter defaults to
`claude-opus-5-5` and also supports an explicit `claude-sonnet-5-5` request.
Set `lead.model` in the approved request; an optional `run --model` must match
that value. A resumed session keeps its original model. Both routes require the
official Claude Code subscription login (`apiKeySource: none`), and reject a
different served model, API route, retry, or fallback. See the
[external lead guide](plugins/codex-on-crack/skills/crack/references/external-lead.md).

## See what is happening

On Windows, open the optional dashboard from its
[desktop shortcut](INSTALL-IN-CODEX.md#optional-windows-dashboard-shortcut).
You can also open the panel at its localhost address. The browser dashboard
has been verified in Chrome on Windows. Panel 0.6.1 also opened and refreshed
in Codex mode in the Windows ChatGPT desktop app. See the
[host support table](plugins/codex-on-crack-panel/README.md#opening-the-panel)
for the tested versions and available entry points.

Starting with Core 2.2.8 and Panel 0.6.1, the browser-based MCP panel
automatically disables Zod's runtime code generation as a security
precaution. This requires no setup. Offline replay also uses
browser-created URLs for recorded images and preserves the text in the
embedded recording. See the [security notes](SECURITY.md#zod-runtime-code-generation-jit).

The browser dashboard offers English and Hungarian. On first open, a
Hungarian browser uses Hungarian and other browsers use English. The **EN**
and **HU** controls save your choice in the panel's private local profile.
The **Theme** control offers **System**, **Light**, and **Dark** and saves the
theme for the same profile.
Changing languages keeps the current view and any unsent review feedback.
Session titles, recorded events, provider data and agent responses retain
their original text.

Use **Connect sessions** (**Munkamenet csatlakoztatása**) to find and
select local Codex sessions. Review the proposed project folder before
confirming. Select a project to see its registered work under **Áttekintés**,
**Ellenőrzés**, and **Használat és útvonalak**.

- Follow phases, agents, model handoffs, and recorded tool activity.
- See the selected session's role, model, and last recorded activity. The
  timeline shows full dates and lists the latest entries first.
- Inspect per-run timing and available input, output, and cache counters.
- Answer visual questions and leave feedback while the conversation continues.
- Keep decisions tied to the screenshot revision you actually reviewed.
- Record registered sources and export an offline replay for later inspection.

Feedback is saved for the agent to read at a natural checkpoint. Sending it does
not interrupt the conversation or count as approval. Explicit approval is a
separate action. Register the sessions and runs you want to observe; the panel
doesn't automatically read every conversation on your computer.

## Install

You need **Node.js 24.15+**, a Codex client with plugin support, and your own model
access. Native workers need a compatible configured route. Claude mode needs
the official Claude Code CLI, authenticated through your subscription.

Run the commands below from the root of the
[Codex-on-Crack-Plus checkout](https://github.com/Attys-syttA/Codex-on-Crack-Plus).
Keep the checkout in a stable folder.
[Installation guide with PowerShell commands](INSTALL-IN-CODEX.md)

```sh
codex plugin marketplace add "$PWD"
codex plugin add codex-on-crack@codex-on-crack
```

Add the panel if you want it:

```sh
codex plugin add codex-on-crack-panel@codex-on-crack
```

Start a fresh conversation:

> Help me plan this project. Check which models I have available, recommend
> who should do what, and agree on the plan with me before building.
> Connect this workspace and its runs to the Codex on Crack panel.

The three core skills are **crack-plan** (plan and choose), **crack-setup**
(configure workers with preview and undo), and **crack** (execute and review).

For existing Astra Flash Orchestrator installations, read the
[upgrade guide](docs/UPGRADING.md) before switching policies.
Setup does not run paid model requests. Builds use the model access you authorize.

## What this repository adds

- Windows compatibility for native CLI discovery, installer paths, worktrees,
  session logs, and private storage.
- Explicit Sonnet 5.5 selection alongside the Opus 5.5 default, with the
  selected subscription route verified by the adapter.
- Protected independent reviews through Claude Code and Antigravity. Reviewers
  work from frozen evidence and can write their own Node tests for explicitly
  approved checks in an offline container.
- Panel approvals that follow the current screenshot bytes and revision.
- An English and Hungarian browser dashboard with explicit local discovery, batch
  registration, project and session labels, and missing-log recovery.

The [protected review guide](plugins/codex-on-crack/skills/crack/references/protected-review.md)
describes the provider routes, evidence limits, and check receipts.

## Sources and attribution

The [source and license inventory](SOURCES.md) also records the owner-approved
banner, Gemini-assisted icon artwork, and exact file digests.

The current skills, orchestration, panel and documentation build on the
[upstream tree](https://github.com/ethanplusai/codex-on-crack/tree/9dee6ca9aaa73e0008123eff872871e88b94a12a).
The bundled [Astra Flash Orchestrator 1.2.0 legacy package](https://github.com/ethanplusai/codex-on-crack/tree/9dee6ca9aaa73e0008123eff872871e88b94a12a/legacy/astra-flash-orchestrator)
retains [Ethan Rogers's MIT notice](legacy/astra-flash-orchestrator/LICENSE).
[smol-toml 1.8.0](https://github.com/squirrelchat/smol-toml/tree/6d0f4774700c40ce8b5794934eb771870a9a93d3)
from Squirrel Chat et al. is vendored to parse core configuration.
Its [BSD-3-Clause license](plugins/codex-on-crack/skills/crack/scripts/lib/vendor/smol-toml/LICENSE)
ships alongside the vendored JavaScript.

### Bundled panel dependencies

The following links point to the revisions behind the published packages.
The [panel notices](panel/THIRD_PARTY_NOTICES.md) contain the full applicable
license texts and copyright notices. The [lockfile](panel/package-lock.json)
records the complete resolved dependency tree.

| Component and source revision | License | Use in the panel |
| --- | --- | --- |
| [`@cfworker/json-schema` 4.1.1](https://github.com/cfworker/cfworker/tree/5409fdc2bd144f68e8b28c61c71fcb16600000a6/packages/json-schema) | MIT | JSON Schema validator included by the MCP SDK. |
| [`@modelcontextprotocol/ext-apps` 1.7.5](https://github.com/modelcontextprotocol/ext-apps/tree/92f46a574568a3ddac7600343b7d3c4c4ed7b588) | Apache-2.0 and MIT, per the release's licensing transition | MCP App resources, client messaging and host theming. |
| [`@modelcontextprotocol/sdk` 1.32.2](https://github.com/modelcontextprotocol/typescript-sdk/tree/3b73021a0a2272c0c04c3917bcdb03398b3ec63f) | MIT | MCP server, transports and protocol schemas. |
| [`@modelcontextprotocol/core` 2.4.0](https://github.com/modelcontextprotocol/typescript-sdk/tree/951fe5603a7ec0b2dcb6a0b95d92cd86f93ad9e5/packages/core) | Apache-2.0 and MIT, per the release licensing notice | MCP protocol schemas used by the OpenAI extension. |
| [`@openai/mcp-extensions` 0.2.1](https://github.com/openai/mcp-extensions/tree/36f8b38df179144b44d157133bbc5f7c6e353ace/typescript) | Apache-2.0 | ChatGPT extension metadata, App APIs and stylesheet. |
| [`ajv` 8.20.0](https://github.com/ajv-validator/ajv/tree/0fba0b8e649909613cfce0999b149cd08f4a4987) | MIT | JSON Schema validation for the MCP server. |
| [`ajv-formats` 3.0.1](https://github.com/ajv-validator/ajv-formats/tree/1fb3fa7d967f919ff924bb34aef73a2f39ab0de3) | MIT | Standard string formats for Ajv validation. |
| [`fast-deep-equal` 3.1.3](https://github.com/epoberezkin/fast-deep-equal/tree/d807ffc5013e710deb1c63d463a03f729bcd144d) | MIT | Value equality during Ajv schema compilation. |
| [`fast-uri` 3.1.9](https://github.com/fastify/fast-uri/tree/0def70338a0fa2f12a10c83ae8eafc2139ae9a07) | BSD-3-Clause | URI parsing and resolution for Ajv. |
| [`json-schema-traverse` 1.0.0](https://github.com/epoberezkin/json-schema-traverse/tree/6b45983cd76270042cc79527da5c8972f13599ec) | MIT | Schema traversal during Ajv compilation. |
| [`zod` 4.6.7](https://github.com/colinhacks/zod/tree/b500a2ee95134f81d74da7911d7378dd2853d042) | MIT | Runtime schemas and input validation. |
| [`zod-to-json-schema` 3.25.2](https://github.com/StefanTerdell/zod-to-json-schema/tree/a001370dee3fae444371d41355a7bdc5477c519d) | ISC | Compatibility conversion from Zod schemas to JSON Schema. |

[esbuild 0.28.2](https://github.com/evanw/esbuild/tree/609683d892977362a0f99026cb74b96263d728a9)
(MIT) bundles the panel JavaScript and embedded App.
[jsdom 31.0.1](https://github.com/jsdom/jsdom/tree/b76da26fd3b2786771b493f0bbec8dbd7a3d36d0)
(MIT) provides a DOM for panel tests. Both are development dependencies.

### Integration and design references

The public reference links below were checked on 2026-12-07 or 2026-12-08. They describe
interfaces and design precedents used by the current and legacy workflows.

| Reference | What it informed |
| --- | --- |
| [Codex Build skills](https://learn.chatgpt.com/docs/build-skills) | Skill layout, metadata and invocation. |
| [Codex Subagents](https://learn.chatgpt.com/docs/agent-configuration/subagents) | Native roles, model precedence and child configuration. |
| [Codex Configuration Reference](https://learn.chatgpt.com/docs/config-file/config-reference) | User profiles and model catalog configuration. |
| [Codex Customization](https://learn.chatgpt.com/docs/customization/overview) | The roles of AGENTS instructions, skills and tools. |
| [Codex Plugins](https://learn.chatgpt.com/docs/plugins) | Codex plugin installation and marketplace conventions. |
| [Claude Code CLI reference](https://code.claude.com/docs/en/cli-reference) | Session invocation, resumption and CLI options for the external adapter. |
| [Google Antigravity ACP](https://antigravity.google/docs/cli/acp/) | The Antigravity companion protocol and session calls. |
| [Google Antigravity Hooks](https://antigravity.google/docs/hooks/) | The events and responses used by the protected review hook. |
| [Docker Engine `run` reference](https://docs.docker.com/reference/cli/docker/container/run/) | Container launch options for approved review checks. |
| [Node.js 24 filesystem link API](https://nodejs.org/download/release/v24.22.0/docs/api/fs.html#fssymlinksynctarget-path-type) | File symlinks, directory symlinks and absolute NTFS junction targets in the Windows test fixtures. |
| [Windows CreateSymbolicLinkW](https://learn.microsoft.com/en-us/windows/win32/api/winbase/nf-winbase-createsymboliclinkw) | The Windows privilege and link-type distinctions used to design the fixture probe. |
| [Codex Router](https://github.com/duolahypercho/codex-router) | Provider model IDs, native routing and catalog setup. |
| [Codex Router DeepSeek route tests](https://github.com/duolahypercho/codex-router/blob/main/test/deepseek-v4-1-flash.test.mjs) | Model-ID and route examples for DeepSeek V4.1 Flash. |
| [Codex Router installation guide](https://github.com/duolahypercho/codex-router/blob/main/docs/INSTALL.md) | Local doctor checks and the separate paid smoke test. |
| [DeepSeek Models & Pricing](https://api-docs.deepseek.com/quick_start/pricing/) | Direct DeepSeek model identifiers. |
| [OpenRouter DeepSeek V4.1 Flash](https://openrouter.ai/deepseek/deepseek-v4.1-flash) | OpenRouter's model slug and provider routing. |
| [Superpowers brainstorming](https://github.com/obra/superpowers/blob/main/skills/brainstorming/SKILL.md) | Discover and agree on the design before implementation. |
| [Superpowers writing-plans](https://github.com/obra/superpowers/blob/main/skills/writing-plans/SKILL.md) | Explicit contracts and independently reviewable steps. |
| [Superpowers subagent-driven-development](https://github.com/obra/superpowers/blob/main/skills/subagent-driven-development/SKILL.md) | Bounded worker context and separate specification and quality review. |
| [GSD Core](https://github.com/open-gsd/gsd-core) | Small plans and dependency-ordered worker waves. |
| [Compound Engineering](https://github.com/EveryInc/compound-engineering-plugin) | Record reusable lessons from completed work. |
| [oh-my-codex](https://github.com/Yeachan-Heo/oh-my-codex) | Prior art for a Codex workflow and marketplace layout. |
| [OpenCode agents](https://opencode.ai/docs/agents/) | Legacy primary and subagent definitions and model selection. |
| [OpenCode configuration](https://opencode.ai/docs/config/) | Legacy profile and project configuration locations. |
| [OpenCode models](https://opencode.ai/docs/models/) | Legacy provider and model identifiers. |
| [OpenCode CLI](https://opencode.ai/docs/cli/) | Legacy CLI usage and model lookup. |
| [OpenCode Task implementation](https://github.com/anomalyco/opencode/blob/7624c4f7b39e6696372032c7e5414f742124b139/packages/opencode/src/tool/task.ts) | Historical reference for legacy agent invocation and child-session behavior. |

[Provenance and distribution details](SOURCES.md)

## Judge the result, then the usage

Does the finished product work? Does it look right? How much repair did it need?
Those questions come before token totals.

Moving work to another provider can preserve Codex allowance while adding costs
elsewhere. Tokens are not weekly allowance, and subscription dollar estimates
are not API bills. Resumed sessions may contain cumulative counters. The panel
keeps missing information unknown rather than estimating it.

The original usage result described a particular test. It is not a universal
savings promise for this package or every model combination.
[Record your own build](docs/RECORDING.md) to see what helps your work.

## Before you use it

This is a preview build. See [troubleshooting](docs/TROUBLESHOOTING.md) for
setup and compatibility issues. Instructions and file scopes are not an OS sandbox.
Your selected model, credentials, and permissions stay under your control.
Use one active orchestration policy per task.

[Documentation](docs/README.md) · [Troubleshooting](docs/TROUBLESHOOTING.md) ·
[Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Sources](SOURCES.md)

MIT licensed. Not affiliated with OpenAI, Anthropic, or DeepSeek.
