# Watching without a subscription

A `workflow_dispatch` run you wait on does NOT wake a PR subscription: arm one `send_later` of ≤ 50 minutes per run.
Before ending a turn waiting on another PR, arm its merge wake and record it in your Hand-off (§Dependency merge wakes).

## Contents

- Claude cloud
- Dependency merge wakes
- When the host has no subscription
- A refused subscription
- Codex and Cursor
- Antigravity cloud (Remote Agents)

## Claude cloud

The SKILL.md verbs, as Claude Code tools:

- **Watch the PR** = `subscribe_pr_activity` on it after each push; its comments, reviews and CI wake you. **Stop
  watching** = `unsubscribe_pr_activity`, before `ship-pr --apply --unsubscribed` (steward §Land 2) and on any wake
  after `land` (§Land 4).
- **The timed backstop** = one `send_later` of ≤ 50 min per push or awaited dispatch run, re-armed only after a state
  change; `delete_trigger` it at `land`. When a wake finds the head's CI still running, move that same `send_later`
  (`update_trigger` `run_once_at`) to about 22 min after the push: the real end may send no wake (#16727 m3).
- **Report to the orchestrator** = `send_message` to the id `node tools/ci/brief.mjs send orchestrator "<msg>"`
  prints ([`vendors.md`](vendors.md) §Claude cloud session).

## Dependency merge wakes

Keep the subscription on the PR you own, and also `subscribe_pr_activity` on the PR you wait for, or on the open
train that carries it: its merge then wakes you. The `send_later` is only the backup (#15874 row 4: a worker on its
timer alone woke 43 min after the merge). Record the dependency and its wake route in your Hand-off; unsubscribe once
it merges.
A PR's events reach one session. Never subscribe to one with a live owner, and expect none when the result says another
agent (the [PR sentinel](../../fleet/references/sentinel.md)) holds it: ask that owner or the orchestrator for a merge
receipt instead. If neither route works, use a read-only checkpoint to confirm the merge.

## When the host has no subscription

Use when the host lists no PR-subscription tool, no `Monitor`, or no timer.

Local floor, no task-end wake: ONE foreground `node tools/ci/wait-for.mjs --log-matches <log> '^= ' --timeout 9`, then `tooling-fast --last`. Never `sleep N && tail`.

1. For an open PR, run one owned background command with a log under `artifacts/logs/`.
   `node tools/ci/ci-watch.mjs --pr <N> --expected-head <full-sha> --timeout 30 > artifacts/logs/ci-watch-pr<N>-<sha>.log 2>&1`.
   Use the PR number and the full 40-character SHA you pushed. This selects the PR's CI tier and rejects a moved head.
   A SHA-only watch can see skipped workflows before GitHub lists CI and report a failure with zero failed jobs.
   Keep `--sha <sha>` for watching all workflows on a commit outside a PR.
   Use a new run suffix for another watcher on
   that same head, and record its owned process handle; never overwrite a
   different PR's evidence or claim an unattached subscription was armed.
2. Read its events while doing independent work (AGENTS.md rule 4).
3. At a PR checkpoint run `node tools/ci/ci-watch.mjs --pr <N> --expected-head <full-sha> --once` at most once. Never use a shell polling loop:
   `gh pr view --json statusCheckRollup`, `gh run view` or `gh api …/actions/runs` (or `…/jobs`) read again and again
   on one head is that loop, by hand or in a script. The route is the one `ci-watch.mjs --once` checkpoint above.
4. Record the missing subscription / reminder capability as unverified in the PR body; never claim an automation was armed.
5. Check the active tool catalog with `node tools/check/doctor.mjs --catalog <file>`; a missing connector cannot be
   fixed by inventing tool results.

## A refused subscription

`subscribe_pr_activity` answering "Could not subscribe to this PR" is not transient on a PR another account's session
opened (every `claude/audit-*` PR, 45 of 45 calls on 2026-11-09/10; no other PR failed): do not retry, and do not
unsubscribe other PRs to "free" it. Use step 1 above and say so in the Hand-off block. Then at most one timed check-in of 50 minutes or less, re-armed
only after a state change (AGENTS.md rule 13), and none while a subscription works: a wake after an hour
of idle re-reads the whole context (measured $3–10 a wake, against $0.25–0.60 inside the hour;
`docs/archive/notes/ORCHESTRATION-REVIEW-2026-11-11.md` rank 9).

## Codex and Cursor

- **Codex** has no PR subscription. Its thread scheduled task (it returns to the same chat; a local one needs the
  desktop app running) is the timed check-in of §A refused subscription: one of at most 50 minutes, re-armed only
  after a state change (AGENTS.md rule 13), deleted at `land`. Never step 1 above: a Codex turn end kills its
  background processes (watches died after 145–2,619 s; 46 foreground 30-min watches timed out, #12741 R5), so a
  background watch does not survive the turn. Use the scheduled task plus step 3 at each wake; without a scheduled
  task, step 3 at your next checkpoint, and name the missing wake in the Hand-off block. Waiting: the
  [Codex `wait` rule](#codex-wait-rule).
- **Codex CI** (#12741 R3): one `node tools/ci/ci-watch.mjs --pr <n> --expected-head <full-sha> --once` checkpoint
  per wake, nothing else. Never read `actions/*` (runs, jobs) through the GitHub connector or `gh api`: one batch
  made 1,305 connector fetches and 193 run-jobs calls. The banned loop forms are in step 3 above.
- **A 401** (#12854): the tools print one `token expired: use the connector or hand off` line and stop. Take ONE
  connector read per checkpoint (a job log, or a `job-log` blob-redirect 403: `fetch_workflow_job_logs <job>`), never
  a poll loop (one 401 thread made 2,251 polls); no connector: hand off. Waits: the [`wait` rule](#codex-wait-rule).
- **Cursor cloud agents** subscribe with `subscribe_github_ci` and `subscribe_github_pr` ([`vendors.md`](vendors.md)).
  A Cursor Automation (cron) is Bryce's to create, never an agent's.

### Codex `wait` rule

The one home of this rule; other Codex guidance links here (#12798 C1, C2, C4: 12,292 `wait` calls held agents
145 h, a median 50 s each, and only 4.8% returned because a child finished).

1. **`wait` only with a child running**, and with a long timeout (the child's expected run, not 60 s). With no
   child running, do other work or end the turn; never `wait` as a poll or a sleep. Between waits do independent
   work, and post one commentary line before a long `wait` (912 empty `COLLAB wait` calls in one orchestrator).
2. **A leaf child never waits for a slot.** A child with no children of its own that finishes, or has to wait for a
   validation slot, a CI run or a sibling, returns and hands back (Codex orchestration checkpoints §3 in
   [`other-hosts.md`](../../dispatcher/references/other-hosts.md)), freeing its seat; the parent re-dispatches.
3. **No poll while your own waiter runs.** While your floor (`tooling-fast --await`), gate or watcher (`ci-watch`,
   `wait-for`) still runs, send no status read, `tail`, `wait-for` or `ci-watch --once` of the same thing: its exit
   prints the verdict. Do independent work until it exits.

### Codex thread rotation

The one home of this rule (#12903): D-082's orchestrator rotation for Codex (`CODEX_ROTATE_AT` reuses `ROTATE_AT`
in `tools/ci/orch-restore.mjs`; a unit test pins this page to it). Long threads repeated finished steps, lost owner
lines and kept stale heads. Codex has no compaction hook, so the thread counts: each resume from a compacted context
bumps a `compactions: <n>` line in its PR's Hand-off block (`gh-body.mjs`); a fresh thread starts at 0. At its 6th
compaction in one thread, it writes its Hand-off into the PR body (skill `steward`), leaves `next: CONTINUE PR <n>`
there so Bryce or the orchestrator opens a fresh thread, and ends.

### CI notices relayed to Codex

Keep the CI receipt on the PR. If the primary needs to notify a Codex orchestrator or transfer ownership,
link the receipt from the [live bus #8679](https://github.com/brycejmurrin/f1-game/issues/8679) and address it to
Codex. Include the PR number, full `head_sha`, run link, and verdict. The receiver reads it at its next
checkpoint unless it has a verified wake route. Record that route in the PR Hand-off.

Before acting, confirm the live Codex lease on the PR, the current full PR head, and the run's `head_sha`.
If the lease belongs to another owner or either SHA differs from the relay, leave the event for the current owner
or discard it as superseded. For a matching head, verify the verdict with one
`node tools/ci/ci-watch.mjs --pr <n> --expected-head <full-sha> --once` checkpoint and follow Steward's CI rules.

## Antigravity cloud (Remote Agents)

- **CI wake:** Antigravity has no PR-subscription tool. Use `create_trigger` (`schedule_type: "one_off"`,
  `resume_current_conversation: true`) for the one ≤ 50 min timed check-in per push or awaited dispatch (AGENTS.md
  rule 13), re-armed only after a state change and removed with `delete_trigger` at `land`.
- **Per-wake checkpoint:** run `node tools/ci/ci-watch.mjs --pr <N> --expected-head <full-sha> --once` once (step 3
  above); never run a shell poll loop or `sleep`.
- **Background runs:** `run_command` with `WaitMsBeforeAsync` wakes the turn automatically when the background task
  exits, so no polling or `wait-for.mjs` loop is needed while the local floor runs; use `manage_task` only for
  `status`, `send_input` or `kill`.
- **Tools in cloud VMs:** `.agents/mcp_config.json` stdio servers load only in local trusted workspaces. In cloud VMs
  use the shell wrappers (`node tools/mcp/lsp-mcp.mjs …`, `bash tools/mcp/apex-tools-mcp.sh call …`) and the built-in
  `chrome-devtools-plugin` MCP (one browser at a time, AGENTS.md rule 5).
