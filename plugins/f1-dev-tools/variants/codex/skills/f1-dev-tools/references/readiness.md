# Route selection and readiness receipts

Use before local probes, browser handoffs or job interpretation. See [environment.md](environment.md) for prepared executor recovery. Verify current host state live.

## Hosted read or local work

Discover actual F1 tools by suffix and inspect schemas. Prefer the connected gateway and a bounded hosted `apex_status` read. A working read needs no local checkout, install, launcher, desktop manager or tunnel restart. Status covers only reported prerequisites and occupancy. Publication, configuration and local catalog health cannot prove attachment or rendering.

Report unavailable capabilities and use supported fallbacks. Missing tools, permission errors, `Session terminated` and missing dependencies require distinct remedies. Do not create connections, replace credentials, routinely install dependencies or seek disabled sandbox escalation.

Check local readiness only for required executor work or documented fallback. Follow managed runtime guidance and status. For prepared F1 use checkout service status and doctor per [the recovery procedure](environment.md). Preserve runtime bindings. Verify reconnection with a fresh hosted read.

## One local owner, reusable evidence

Parent or designated owner runs one read-only route preflight. For checkout CLI run `bash tools/env/ensure-mcp-ready.sh` once (`--strict` to fail on missing prerequisites). Preserve failures. Use documented repair/install only when needed. Neither check nor receipt grants attachment, permissions or global trust.

Record these details.

- Resolved root, cwd/worktree, HEAD and relevant dirty wrapper/source identity.
- Applicable lockfile fingerprint and observed executable availability/versions. A lockfile alone proves no installation.
- Execution host, endpoint and service identities. Exclude credentials, URL secrets, runtime values and profiles.
- Status/doctor/schema checks, timestamps, native outcomes, omissions and evidence paths.
- Browser/job occupancy and ownership when relevant.

Artifact-only children reuse matching worktree, source, dependency and endpoint receipts. Refresh affected evidence after changes, new capability failures or stale observations. Recheck dynamic occupancy, permissions and job state before ownership-sensitive work.

## Executable cold-start report and handoff

If needed, run plugin-root `scripts/readiness.mjs` once from the intended checkout. Use the exact worktree and a fresh output path. Reuse matching receipts. This optional local report supplements the fields above.

```sh
node /path/to/plugin/scripts/readiness.mjs --checkout "$PWD" --out artifacts/f1-readiness.json
```

The script checks Git identity and working tree, then runs status, catalog and doctor serially via the existing Apex wrapper with per-call timeouts. With a snapshot only doctor switches to `node tools/check/doctor.mjs --json --catalog FILE`. It removes its private names-only temporary file. Wrong inspected count, unsupported/missing wrapper or unreadable result fails. No bootstrap, dependency install, browser acquisition, settings change or server attachment.

Use `--catalog /absolute/path/to/host-tools.json` for actual session tool names. Never substitute `.mcp.json` or a manifest. Omission means UNKNOWN. An empty snapshot indicates no exposure. Matching names show exposure only. This CLI cannot check freshness or call host tools.

## Host setup

Choose one primary skill source. In the trusted game worktree check the overlay before installation.

```sh
PLUGIN="$PWD/plugins/f1-dev-tools/variants/codex"
node "$PLUGIN/scripts/readiness.mjs" --checkout "$PWD"
```

For installed builds set PLUGIN to the unpacked root. Record host version, worktree and profile. Export fresh inventories from that session. Omit unavailable flags. Exclude credentials, authentication headers and tool bodies.

```sh
mkdir -p artifacts
node "$PLUGIN/scripts/readiness.mjs" --checkout "$PWD" \
  --catalog scratch/host-tools.json --skills scratch/host-skills.json \
  --out "artifacts/f1-readiness-$(date +%s).json"
```

Limit each file to 2 MiB.

- Tools accept a JSON array or `tools` or `hostToolNames` array of up to 2,000 strings or records with `name`. Keep provider prefixes. Identical names count once.
- Skills accept a JSON array, `skills` array or Codex `skills/list` for one workspace, up to 10,000 entries. Skip disabled entries. Map unprefixed aliases to known workflows for repository, project, workspace or unspecified scope. Potential overlaps include `[{"name":"run-f1-game","scope":"repo"},{"name":"f1-dev-tools:f1-run-game","source":"plugin"}]`. manualCounterparts separates dispatcher and steward from manual-only Codex equivalents. Keep both absent a verified conflict. Check the host's chosen source before disabling a stale personal copy. Reload and rescan.
- `inventory.servers` compares package and checkout declarations with provider-qualified Apex tools, LSP, debugger, Playwright and Chrome DevTools counts. Null means missing/unreadable configuration. Use the built package for release checks because the overlay lacks some base files. `otherOrUnqualified` includes gateway names. Three legacy `host.servers` rows show wrappers and matching names.

### Host-specific checks

| Host | Active profile check |
|---|---|
| Hosted Codex | Discover tools, call `apex_status` first, compare checkout and follow wait advice. Pass `hostToolNames` only if doctor advertises it. |
| Local Codex | Check `codex plugin list` and app-server `skills/list` for intended cwd with forceReload. Verify project trust and CLI home before relying on settings or installations. |
| Claude Code | Validate with `claude plugin validate --strict "$PLUGIN"`. Inspect `claude --plugin-dir "$PLUGIN" plugin details f1-dev-tools` in isolation. |
| Copilot CLI | Normalize enabled names and origins from `copilot skill list --json`. |
| Gemini CLI and OpenCode | Inspect skill list/debug view, project trust and source paths before user-profile copies. |
| Cursor and VS Code | Verify workspace skill discovery, connected servers and actual editor behavior separately. |

Require explicit stewardship and orchestration. Verify enforcement before enabling. Other hosts may ignore `allow_implicit_invocation: false`.

Expect `overall: PARTIAL` while host services and rendering are SKIP. Exit 0 means local pass only. Exit 1 means local failure.

Without attachment use checkout LSP `bash tools/mcp/lsp-mcp.sh`, documented persistent debugger wrapper and browser setup/cleanup per `.claude/skills/mcp-probe/references/offline.md`. Report doctor's tmux/cache warnings without changing permissions. Recheck exposure after account updates. Supporting local executors can reload stdio. New hosted chats cannot guarantee attachment. Make a harmless attached call only when exposed.

Hand off report location, SHA, local checks/warnings, snapshot state, missing tools and unexecuted host/browser checks. Transfer ignored artifacts or mark local-only. Omit saves, tokens, process environments and full tool descriptions.

## Bound reads to the resolved source

Bind instruction/source reads to resolved root/worktree, file or skill, revision/content signal and range/cursor. Relative paths can differ across trees. HEAD cannot identify dirty files or dependencies alone. Preserve required reads, add newly relevant sections and reuse unchanged evidence.

Start with relevant schema/catalog entries, LSP outlines and bounded definitions, or filename/count searches before source windows. Preserve errors and omissions. Retrieve saved ranges/artifacts before rerunning. Obtain missing evidence directly rather than guessing from truncation.

## One parent-owned browser

Parent checks occupancy and checkout locks. Reuse the managed page or documented local profile, one authorized route/process at a time. Children inspect source or artifacts only.

Localhost belongs to the browser executor. Record source/build, URL without secrets, renderer, viewport and replay/device conditions. Release owned sessions and verify earlier browser jobs ended before switching. Client release alone proves no cleanup. Use only authorized supported cancellation. Never terminate others' processes.

## Jobs, waits and completion

One owner per job. Record original command, ID, execution host, worktree/source, expected artifacts, native status and error. Use supported status/result fields only. Preserve user updates. Prefer supported completion notifications, otherwise bounded waits. Skill installation creates no timer or subscription.

| Native observation | Action |
|---|---|
| Running or pending prerequisite | Follow owner monitoring policy with bounded progress deltas. |
| Expected no-match or unchanged status | Interpret according to operation semantics. |
| Monitor deadline | Check whether the underlying run remains alive. Treat 124 as deadline only when documented. |
| Interrupted or cancelled | Preserve reported outcome and valid checkpoints. Confirm cleanup. |
| Terminal failure | Inspect cause before bounded retry. Check existing run and changes to hypothesis, source, command scope, dependencies, endpoint or policy before relaunch. |
| Terminal success | Match verdict to job/source. Verify artifact identity and content against acceptance criteria. Report inaccessible remote evidence as incomplete. |

Wrapper exit, empty output, ready status or hash alone cannot establish child completion or domain correctness. Verify UI/camera acceptance independently. Report local readiness, hosted attachment, rendering, PR CI and deployment separately.

See [Codex workflows](../../f1-agent-coordination/references/codex-workflows.md) for child-task and host boundaries.
