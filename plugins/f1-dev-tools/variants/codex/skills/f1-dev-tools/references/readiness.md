# Route selection and readiness receipts

Use this reference before local executor probes, browser ownership changes, or
interpreting an asynchronous tool/job result. Existing prepared-environment
recovery remains in [environment.md](environment.md). This document is a workflow,
not a report of the current host, attached tools or Cloud readiness.

## Hosted read or local work

Start with the actually exposed F1 tools and their current schemas. A host prefix
can differ from the examples; discover the suffix instead of inventing a callable
tool. Prefer an existing connected gateway and a bounded hosted `apex_status`
read. Working hosted reads do not require a local checkout, dependency install,
MCP launcher, tunnel restart or a desktop process manager.

Status is scoped evidence. A successful status call can establish its reported
prerequisites or occupancy, not every operation or a rendered game. A published
plugin, configured server or healthy local catalog does not prove attachment.
An absent/unauthorized hosted capability does not authorize a new connection or
credential replacement. Follow the supported fallback and report the specific
unavailable capability.

Only inspect local readiness when the requested work needs that executor or a
documented local fallback. When a managed executor is attached, use its runtime
guidance and status. For the prepared F1 environment, read
[the recovery procedure](environment.md) and use its checkout service status
and doctor. Preserve the existing runtime bindings. A `Session terminated` response, missing tool, permission error and
missing local dependency have different remedies. Do not install dependencies
as routine startup or ask for sandbox escalation where the environment disables
it. A local recovery still needs a fresh hosted read before claiming reconnection.

## One local owner, reusable evidence

The parent or designated local owner performs the required read-only preflight
once for the selected route. Keep a compact receipt containing:

- Resolved repository root and cwd/worktree, commit HEAD, and relevant dirty
  wrapper/source identity when it differs from HEAD.
- Dependency identity, such as the applicable lockfile fingerprint and observed
  required executable versions/availability; an existing lockfile alone is not
  proof its dependencies are installed.
- Selected endpoint/service identities and execution host, with credentials,
  URL secrets, runtime values and full profiles excluded.
- Which status/doctor/schema checks ran, when they ran, their native outcome,
  omissions, and any saved evidence location.
- Browser/job occupancy and ownership when needed for the next action.

Artifact-only children can reuse that receipt for the same worktree, source,
dependencies and endpoint identities. Recheck only the affected portion after a
relevant change, a new/changed capability failure, or a dynamic observation
becoming unsuitable for the next action. Browser occupancy, permissions and job
state can change even when source identity is unchanged; refresh those facts
before an ownership-sensitive operation.

For a checkout CLI path, use that checkout's documented
`bash tools/env/ensure-mcp-ready.sh` check once (`--strict` when missing
prerequisites must fail). Keep its actual failure visible and use the documented
repair/install procedure only when required. Neither this helper nor a matching
receipt can attach host tools, grant permissions or change global trust.

## Executable cold-start report and handoff

When the local owner needs a cold-start report, run the plugin-root
`scripts/readiness.mjs` from the intended checkout. Reuse a matching existing
receipt instead of repeating the three probes for each child or workflow.

```sh
node /path/to/plugin/scripts/readiness.mjs --checkout "$PWD" --out artifacts/f1-readiness.json
```

The checkout path is mandatory and exact: no automatic choice among worktrees.
Choose a new output path; the script preserves existing evidence. It checks the
existing Apex wrapper, Git identity and working tree, then runs status, catalog
and doctor serially with a per-call timeout. Without a snapshot all three use the
Apex wrapper. With a snapshot only the doctor switches to the checkout command
`node tools/check/doctor.mjs --json --catalog FILE`. The script removes its private
names-only temporary file after the probe. A mismatched inspected count fails the check. It does not run
bootstrap, install dependencies, acquire a browser, change settings or attach a
server. Use the checkout's documented repair/bootstrap only when inspection shows
it is needed. An unsupported/missing wrapper or unreadable result is FAIL, never
an empty successful result. This local report is optional for a working hosted
read and does not replace the route-specific receipt fields above.

For host discovery, save the active session's actual tool names as a JSON array
of strings, or an object with a `tools` array of strings / objects with `name`.
Then add `--catalog /absolute/path/to/host-tools.json`. Do not use `.mcp.json` or a
package manifest as a host snapshot. No snapshot = UNKNOWN; an empty snapshot =
no relevant tool exposed. A matched name establishes exposure only. The snapshot
is supplied evidence; this CLI cannot authenticate its freshness or make host
tool calls.

## Host setup

Start in the intended game worktree. Use a trusted checkout and one primary skill
source. To check the repository overlay before installation, run

```sh
PLUGIN="$PWD/plugins/f1-dev-tools/variants/codex"
node "$PLUGIN/scripts/readiness.mjs" --checkout "$PWD"
```

For an installed build set PLUGIN to the unpacked plugin root. Record the host
version, worktree and active profile. Export fresh inventories from that same
session if available. Keep credentials, authentication headers and tool bodies
out of the files. Omit either flag when its inventory is unavailable.

```sh
mkdir -p artifacts
node "$PLUGIN/scripts/readiness.mjs" --checkout "$PWD" \
  --catalog scratch/host-tools.json --skills scratch/host-skills.json \
  --out "artifacts/f1-readiness-$(date +%s).json"
```

- Tools accept a JSON array, a `tools` array or a `hostToolNames` array, up to
  2,000 strings or name records. Keep provider prefixes. Identical names count once.
- Skills accept a JSON array, a `skills` array or a Codex `skills/list` response
  for one workspace, up to 10,000 entries. Each file is limited to 2 MiB.
  For example, `[{"name":"run-f1-game","scope":"repo"},{"name":"f1-dev-tools:f1-run-game","source":"plugin"}]`
  flags one potential overlap. The manualCounterparts list separates repository
  dispatcher and steward from their manual-only Codex equivalents. Keep both
  unless live inspection shows a conflict. Generic aliases require a repository,
  project, workspace or unspecified scope. Disabled entries are skipped. The check maps
  unprefixed aliases to known F1 workflows. Inspect the selected source in
  the host before disabling a stale personal copy. Reload and rescan to verify.
  An overlap alone cannot determine which instructions the host chose.
- `inventory.servers` compares the package and checkout declarations with
  provider-qualified counts for Apex tools, LSP, debugger, Playwright and
  Chrome DevTools. A null declaration means unreadable or missing configuration.
  The source overlay lacks some base files. Use the built package for release checks.
  `otherOrUnqualified` includes gateway names. The three legacy `host.servers`
  rows summarize wrapper presence and matching tool names.

### Host-specific checks

| Host | Verify in the active profile |
| --- | --- |
| Hosted Codex | Inspect the attached tools. Call `apex_status` first, compare checkout identity and follow wait advice. Pass `hostToolNames` to a hosted doctor only if advertised. |
| Local Codex | Check `codex plugin list` and app-server `skills/list` for the intended cwd with forceReload enabled. A separate CLI home can have different installations. Check project trust before relying on local settings. |
| Claude Code | Validate the Claude package with `claude plugin validate --strict "$PLUGIN"`. Inspect `claude --plugin-dir "$PLUGIN" plugin details f1-dev-tools` in an isolated profile. |
| Copilot CLI | Inspect `copilot skill list --json`. Normalize enabled names and origins before passing the snapshot. |
| Gemini CLI and OpenCode | Check the active skill list or debug view and project trust. Inspect source paths before copying anything into a user profile. |
| Cursor and VS Code | Check workspace skill discovery and the connected MCP server list separately. Verify behavior in the editor before claiming support. |

Keep PR stewardship and orchestration explicit. Verify the host enforces its
own invocation rules before enabling those workflows. Codex metadata such as
`allow_implicit_invocation: false` may be ignored elsewhere.

`overall: PARTIAL` is expected while host service checks and rendered behavior
are SKIP. Exit 0 means local checks passed, even when overall coverage is PARTIAL;
exit 1 means a local check failed. Do not label the entire host verified because
a local exit is zero.

When attachment is absent, use the checkout CLI fallbacks while preserving their
scope: LSP via `bash tools/mcp/lsp-mcp.sh`, persistent debugger via its documented
wrapper, and browser setup/cleanup via
`.claude/skills/mcp-probe/references/offline.md`. Missing tmux or an unwritable
browser cache is reported by doctor; it is not repaired by changing permissions.
After an account update, inspect actual host exposure again. A supporting local
executor can reload stdio connections; a new hosted chat does not guarantee
attachment. Make a harmless attached call only when the tools are exposed.

Handoff includes the report location, checked Git SHA, local checks and warnings,
supplied host-snapshot state, missing exposed tools and unexecuted host/browser
checks. A report under ignored artifacts is local evidence; transfer it or state
that it is local-only. Do not include career saves, tokens, process environments
or full tool descriptions.

## Bound reads to the resolved source

Instruction and source read receipts bind resolved worktree/root, file or skill
identity, revision/content change signal and range/cursor. The same relative
command in another worktree can read different content. HEAD equality alone does
not prove dirty files or dependencies are unchanged. Preserve required instruction
reads and read newly relevant sections; avoid rereading unchanged manuals merely
to restate a handoff.

Use relevant schema/catalog entries, LSP outlines then bounded definitions, or
filename/count searches before selected source windows. Preserve tool errors and
explicit omissions. Retrieve a saved output range/artifact when available instead
of rerunning the action for a different presentation. If a receipt lacks the
evidence needed for the next decision, obtain that bounded evidence; do not infer
it from a truncated summary.

## One parent-owned browser

The parent/browser owner checks current occupancy and the checkout's locking
rules before starting a rendered workflow. Reuse the authorized managed page or
documented local profile and keep one browser route/process at a time. Children
can inspect source or saved artifacts without launching parallel browsers.

Localhost is local to the browser's executor. Record source/build, URL identity
without secret query values, renderer, viewport and the relevant replay/device
conditions. Close/release owned sessions and confirm an earlier owned browser job
has ended before changing modes. Use only the supported cancellation procedure
within existing authorization; do not terminate another session's process or
mistake a released client for proof all browser work stopped.

## Jobs, waits and completion

Use the selected tool/runner's native fields and supported status/result route.
Keep its job/run ID, execution host, source/worktree identity, expected artifacts
and latest observed status. Do not invent parameters, a missing job API, or a
terminal result because the package describes one.

For reporting, distinguish these outcomes without replacing the native evidence:

| Observation | Interpretation and next step |
|---|---|
| Running or pending prerequisite | Existing work may still be healthy; use its owned monitor policy and bounded progress deltas. |
| Expected search no-match or unchanged status | Not automatically a failed task; interpret the operation's documented semantics. |
| Monitor/wait deadline | The observer stopped waiting. Check whether the underlying owned run is alive before retrying or launching another. |
| Interrupted or cancelled run | Record an incomplete/terminal outcome as reported; retain valid checkpoints and confirm cleanup. |
| Terminal failure | Inspect the actionable failure and changed prerequisite/hypothesis before a bounded retry. |
| Terminal success | Match the verdict to the intended job/source and verify the expected artifact and acceptance checks. |

A waiter exit such as 124 is only a waiter deadline when that runner documents
it that way; the same code from another command can mean something else. A shell
wrapper's exit, an empty output or a status saying ready does not by itself prove
that every child completed or that UI/camera/render acceptance passed.

Use one owner/controller per job, keep the original command/status/error and
source-bound receipt, and preserve required user progress updates. Prefer
completion notifications when the host actually supports them; otherwise follow
the supported bounded status/wait procedure. No native timer or subscription is
created by installing this skill. Before relaunch, check for the existing run and
whether source, command scope, dependencies, endpoint or policy changed.

Verify the supported terminal verdict plus the relevant artifact's identity and
content against acceptance criteria. An artifact's existence/hash alone does not
prove domain correctness. If a remote artifact is unavailable, say that its
verification remains incomplete. Report local readiness, hosted attachment,
rendered evidence, PR CI and deployment separately.

Codex child-task and host boundaries are covered in
[Codex workflows](../../f1-agent-coordination/references/codex-workflows.md).
