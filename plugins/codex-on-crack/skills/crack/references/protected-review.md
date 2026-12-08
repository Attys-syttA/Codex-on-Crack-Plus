# Protected independent review

Schedule independent review by default for substantial Crack assignments when the user permits review and an authorized route is available. The reviewer reads the baseline, candidate and checks directly, reports findings and leaves project edits and acceptance to the lead. A review does not itself authorize a provider, source transfer, spend, Git write or rollout.

## Route selection

- **Native CoC reviewer.** Use the approved role when the host can enforce the agreed workspace boundary. Give the reviewer a frozen copy of the exact candidate, including the approved uncommitted changes. Provide a disposable writable directory for tests and reports, while the original checkout and Git index remain outside its writable scope. A generated role's `writes = false` describes its assignment and inherits host permissions. Do not start it against a writable original checkout merely because it has that role.
- **Claude Code.** When Claude and the specific evidence scope are already authorized, use the protected `review` profile below for independent review. This profile exposes only the prepared evidence tools. It has no direct host shell, file tools or ambient MCP servers. The reviewer independently chooses which of the host-approved checks to run. The ordinary `files` and `terminal` profiles remain available for other authorized work.
- **Antigravity.** Use the protected `review` profile below when the provider and the exact evidence scope are authorized. The reviewer chooses among the same frozen files and approved checks. A standing approval for [text-only opinions](antigravity.md) covers that companion route and its scoped brief.

If a prompt excludes delegation or review, respect that scope. If it is silent, review can be part of an already authorized workflow. Selecting a new external provider or transmitting private source still needs authorization. A project can restrict its review route further.

## Freeze what will be reviewed

From the host, create a separate evidence directory containing only approved UTF-8 files. Include an exact diff (with new files), enough surrounding source and specification to verify it, and baseline, Git status and test receipts. Capture the effective worktree content. A Git archive of HEAD alone misses pending edits.

For runnable checks, prepare a separate scoped input tree with the required sources and dependencies. Include Git metadata there only if an approved check genuinely needs it, and omit remote credentials, Git hooks, live data and unrelated files. The check runs an explicitly approved argument list in an existing local Linux image that provides `sh`, `find`, `cp`, `realpath`, and `sha256sum`. The command runs without network and gets a read-only input mount plus writable disposable storage. Files named in `verifyFiles` must match their frozen evidence SHA-256 inside that environment before the check runs. Use that list to bind every changed source file and lockfile relevant to the check.

Example review specification. Paths are relative to the specification file. The evidence and check tree use matching file paths for the verified inputs.

```json
{
  "evidenceRoot": "evidence",
  "files": ["candidate.diff", "criteria.md", "src/check.mjs"],
  "checks": [
    {
      "id": "targeted",
      "image": "local-review-node:24",
      "inputDir": "candidate",
      "cwd": ".",
      "argv": ["node", "--test", "test/check.test.mjs"],
      "verifyFiles": ["src/check.mjs"],
      "timeoutMs": 120000
    }
  ]
}
```

Omit `checks` when no test run is authorized. Previous test output can still be frozen as evidence, with the original command and result identified.

To allow a reviewer to write its own Node test, approve a check with
`"kind": "node-test"` in place of `argv`. Use a local Node image with GNU
`mktemp` and the tools listed above. The reviewer supplies the CommonJS
test as `source` to `run_check`. The runner creates the test in the
disposable copy and calls `node --test`. The frozen input remains
available read-only at `/input`. The host still selects the image,
verified files, working directory and timeout. The source and output
digests identify the actual run. A repeated request can return the same
receipt, while a different source requires a separately approved check ID.

## Run a protected Claude review

From the Crack skill directory:

```text
node scripts/review-evidence.mjs prepare --spec /absolute/review-spec.json --out /absolute/new-review-bundle
```

The output includes the generated MCP path and its exact allowed tool names. Prepare the regular Claude lead request for an empty, task-owned host workspace. The prompt should ask for prioritized findings with file and line evidence, then a verdict, and should identify plan sections and tests relevant to the work.

```text
node scripts/lead.mjs run --request request.json --prompt prompt.txt --out review-run --tool-profile review --mcp-config /absolute/new-review-bundle/mcp.json --mcp-allowed-tools mcp__crack_review__list_files,mcp__crack_review__read_file,mcp__crack_review__list_checks,mcp__crack_review__run_check
```

The file reader serves the frozen copy and rejects other paths. There is no tool that edits files, forwards arbitrary shell input or runs an unlisted check. Named checks run once per server invocation, and repeated requests return the same result. Container test output should be treated as review data. Keep evidence, any check results, and provider receipts local unless publication is separately authorized. Compare the original index and working-tree hashes before and after the review, and distinguish completed review from candidate acceptance.

## Run a protected Antigravity review

Prepare the bundle with the same `review-evidence.mjs prepare` command.
Pass the absolute path to the generated `mcp.json` and a brief that asks
for specific findings with file and line references. Omit checks from the
specification when test execution is outside the task's authorization.

```text
node scripts/antigravity.mjs --prompt /absolute/brief.txt --profile review --mcp-config /absolute/new-review-bundle/mcp.json --timeout-ms 120000
```

The adapter supplies one scoped server with `list_files`, `read_file`,
`list_checks` and `run_check`. It returns the reviewer's `answer` and
separate `evidence.calls` and `evidence.denied` records. A successful
review requires the startup and per-tool guard receipts and an actual
frozen-file read. Use the server's file names,
check IDs, exit codes and output hashes to verify the response. A nonzero
check exit code is a check failure even if Antigravity ends its turn
normally. Treat the response as review input for Codex to evaluate.
