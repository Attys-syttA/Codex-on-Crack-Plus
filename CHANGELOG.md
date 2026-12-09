# Changelog

## 2.2.8+codex.20261209 · 2026-12-09

- Panel 0.6.1 disables automatic Zod runtime code generation before
  the browser MCP SDK initializes its schemas. This defense-in-depth
  setting applies automatically. In controlled tests, the panel retained
  the tested functionality and timing differences were within experimental
  variability. The bundled compiler can still appear in static scans.
  See the [security notes](SECURITY.md#zod-runtime-code-generation-jit).
- The offline replay renders recorded raster images from browser-created
  object URLs and preserves literal text in the embedded recording.
- The MCP resource test parses the HTML document to check that the panel
  is self-contained.
- The panel and viewer read individual session-log records up to 15 MiB.
  Larger records are skipped and reading resumes at the next record.

## Unreleased: Windows private storage

- Load the built-in PowerShell Utility and Management modules explicitly to
  avoid command discovery delays during Windows private storage ACL checks.

## Unreleased: bilingual browser dashboard

- Added English and Hungarian interface controls, browser language detection,
  and a saved local preference that survives a localhost port change.
- Added a browser theme selector with system, light and dark modes. The
  selected appearance and its favicon follow the saved panel profile.
- Positioned the session connection action above the browser appearance
  controls.
- Both languages retain the same views, active selection and review drafts.
  Session titles, recorded events and provider data retain their source text.

## Unreleased: panel discovery and desktop opening

- Add an explicit local session catalogue with filters, bounded pagination and
  confirmed batch connection. Unregistered sessions are shown by default.
  Unavailable entries show the reason they cannot be connected.
- Keep project and session labels and visibility in private view settings.
  Reconnection and registration removal preserve identity and dependency checks.
- Offer an optional Windows Dashboard shortcut and a local instance opener with
  challenge verification and single-use browser admission.
- Show verified Codex titles after connection and offer verified project
  folders before saving. Keep manual session labels and offer reconnection
  when an original log is missing.
- Use a Hungarian browser dashboard with the package version in the header,
  session summary cards, and a dated activity timeline. Show recorded
  worker creation once at its original time.
- Use the approved CoC+ banner on both themes and the darker teal browser
  favicon on the light theme. Record the artwork sources and file digests.

## Unreleased: Codex on Crack Plus distribution

- Keep the panel available when a registered legacy Codex log is missing.
  Bind session sources to their workspace and file identity, and reconnect
  the current or explicitly named Codex thread without a model call.
- Reconcile Codex token usage with deduplicated response records and their
  thread checkpoint. Show unavailable counters and incomplete accounting.
- Show registered Antigravity review receipts, recorded Claude Code route
  evidence, and explicitly evidenced parent threads and review rounds.

- Document the original project, bundled components, and external references
  used in Plus. Ship the panel's dependency licenses with the installed plugin.
- Keep release file bytes consistent across fresh Windows and Linux checkouts.
- Detect the Windows test process's native symlink capability. Keep eligible
  junction tests, ordinary fixtures and the strict native-link checks distinct.
- Establish current-user ownership and the private Windows DACL before
  writing Claude run captures, run records, and new panel state files.
- Use a stable, versioned package location for updates and rollback while
  retaining the existing local profile and provider authentication.

## Unreleased: launch preparation

- Update the panel's locked Hono and cross-spawn versions and resolve the
  OpenAI MCP extensions against the panel's patched Zod version.
- Report synchronous Antigravity launch failures through the same diagnostic
  as asynchronous process startup failures.
- Resolve native Windows file identities consistently in session readers and
  worktrees, discover installer CLIs without a shell, preserve private
  write permissions with Windows ACLs, and handle CRLF TAR listings.
- Let protected reviewers submit their own Node tests to explicitly approved
  isolated checks, with the original input mounted read-only.
- Recheck evidence bytes before displaying a recorded panel decision as current,
  and preserve private ACLs when replacing view preferences on Windows.
- Match provider environment keys consistently across Windows spellings, and
  have both doctors discover native executables. Keep protected Codex home
  and cache comparisons consistent with Windows path identity.
- Verify private storage without following file links, preserve the identity
  of hardened NTFS files, and recognize existing CRLF worktree exclusions.
- Keep launch approval pending if its registered review disappears during a
  panel configuration refresh.

- Add a protected independent review workflow with frozen evidence, a Claude
  review tool profile and optional host-approved checks in disposable containers.

- Add an opt-in Google Antigravity companion route for text-only assignments
  over the official ACP connection, using an empty working directory.
- Add an explicit Antigravity protected review profile using the common
  evidence server, scoped tool permissions, and server-side tool receipts.

- Allow explicit Sonnet 5.5 subscription requests alongside the compatible Opus
  default, verify the exact requested identity, and preserve it on resume.
- Recognize explicit Sonnet requests in the skill and show request-selected
  profiles plus independently verified Opus/Sonnet routes in the panel.
- Normalize absolute Windows drive and UNC workspace paths for adapter scope
  validation while retaining traversal and canonical-path checks.
- Discover the official Claude Code executable through Windows `PATH`/`PATHEXT`
  and show the static `available-unverified` route in the build panel.
- Protect private captures and panel state with Windows NTFS access rules,
  reject linked write targets, and stop only process trees owned by the runner.
- Make the adapter and panel test harness portable across Windows and POSIX,
  including executable fixtures, canonical paths, permissions, and FIFO checks.
- Explain the transition from Astra Flash Orchestrator and add a scoped upgrade guide.
- Show a synthetic workspace walkthrough and visual feedback in the README.
- Remove personal project names from documentation and regression fixtures.
- Exclude agent context and raw capture paths from release archives.
- Preserve the original public package and OpenCode installers under `legacy/`.
- Require Node.js 24.15+ for the supported package and development environment.
- Credit the original Codex on Crack project in the custom README and align
  the installation, upgrade, and protected review guides with this repository.
- Preserve the planner's Opus and Sonnet model choices using the same model
  list as the Claude adapter. Prepare core 2.2.3 and panel 0.5.3 with distinct
  installation versions for the reconciled packages.

## 2.2.2 / panel 0.5.1

- Workspace selection sits above Overview, Review, and Usage & routes.
- Review counts, run history, usage, launch profiles, and route verification
  follow the selected workspace; switching views preserves that selection.

## 2.2.2 / panel 0.5.0

- One project destination groups host sessions, run history and visual questions.
- A visual feedback inbox replaces side-by-side and slider comparison controls.
- Revision-bound feedback is saved without interrupting a session; explicit
  approval stays separate and agents read replies at natural work checkpoints.
- Stable question registration and live refresh avoid opening a new panel per run.

## 2.2.1 / panel 0.4.1

- Text-only Codex on Crack tab and header branding.
- Explicit host and native worker session connections, including planning,
  messages, tool activity, lifecycle and available usage before delegation.
- Read-only registration refresh preserves controller ownership and permissions.
- Source outages and partial logs remain visible; turns ending are not treated
  as finished projects. Native session sources join recordings automatically.


## Core 2.2.0 / panel 0.4.0

- Record registered build-panel snapshots, screenshot revisions and session
  events locally, with checkpoints for plans, quality, allowance and context.
- Export a standalone offline replay with playback, scrubbing, source events,
  and checkpoints. Free text and images are excluded by default.
- Keep historical experiments and session-specific notes outside the release tree.

## Core 2.1.2 / panel 0.3.0

- Add phase navigation, model handoffs, activity filters and first-run setup.
- Prefer the embedded panel when an orchestration workflow starts.
- Resolve explicit Opus requests through the existing configured Claude route.
