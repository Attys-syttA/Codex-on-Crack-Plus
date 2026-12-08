# Antigravity companion

Use this route for an explicit request or within the user's standing approval
for text-only Antigravity work, such as a second opinion or a review of supplied
excerpts.
Codex remains responsible for checking the answer and applying changes.

The route needs the official Google Antigravity CLI (`agy`) on PATH and an
authenticated Antigravity account. It uses the official `agy acp` interface and
the current account and model settings in Antigravity. It does not configure
credentials, select a specific backend model, or fall back to another provider.

1. Prepare a short UTF-8 prompt file outside the repository. Include only the
   task, expected response, and any excerpts authorized for transfer to Google.
2. From the directory containing this skill, run:

   ```sh
   node scripts/antigravity.mjs --prompt /absolute/path/to/brief.txt --timeout-ms 60000
   ```

3. Check the returned JSON answer against the task. This route is dispatched
   through the script and does not appear in the native role list or panel.

Each invocation opens a fresh ACP session in an empty temporary directory.
The host advertises no file or terminal capabilities, forwards no MCP servers,
declines permission requests, and fails the invocation if it observes a tool
call. The CLI starts with terminal sandboxing and default customizations
disabled. The empty working directory is a scope boundary for the prompt and
is not an operating-system filesystem sandbox.

Smoke test with `Reply with exactly ANTIGRAVITY_OK. Do not use any tools.`.
Accept a successful exit and the exact answer with `stopReason: "end_turn"`.
This verifies the Antigravity ACP route. The answer does not attest a specific
serving model or plan.

## Protected review

When the provider and evidence sharing are authorized, follow the
[protected review workflow](protected-review.md#run-a-protected-antigravity-review)
and launch with `--profile review --mcp-config /absolute/bundle/mcp.json`.
The default companion call retains its text-only scope and output.

The review profile runs in a fresh workspace and an isolated CLI settings
directory. It uses the official CLI's existing sign-in, which can use the
Windows credential store. It configures strict permissions and explicit
denials for built-in file, command and URL operations, and requests no ACP
file or terminal capabilities. Only the validated evidence server is attached.
The host can grant an exact evidence-tool permission once and cancels other
permission requests. An unauthorized success or missing server receipt fails
the review. A short startup turn verifies the generated `SessionStart` hook
before the review prompt is sent or the evidence server will serve tool calls.
A `PreToolUse` hook denies operations outside the four named evidence tools
before execution. The adapter checks both the hook and server receipts. The
hook uses Node.js available on the CLI process's PATH. Permissions and
receipts are checked independently of the mode label shown by Antigravity.

The Windows `agy 1.5.25` synthetic check verified the four evidence operations
and prevention of the built-in read, write and command controls. The hook
enforces CLI tool policy. It is not OS filesystem isolation. Google documents
that a hook command that fails to run can be ignored by the CLI. The adapter
requires the startup receipt and rejects uncorroborated operations. Reviewers
handling sensitive evidence still require an independently enforced process
boundary and approval for that specific evidence.

[Google Antigravity ACP documentation](https://antigravity.google/docs/cli/acp/)
[Google Antigravity hook contract](https://antigravity.google/docs/hooks/)
