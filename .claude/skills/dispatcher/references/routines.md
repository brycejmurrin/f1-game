# Standing routines — the FULL and LIGHT prompts

Bryce, 2026-11-25 ~04:20Z ("Let's make sure you setup routines for yourself"; a half-hour light check): two
`create_trigger` tasks bound to your own session, initiation `human_request`. The saved trigger prompt is ONE line,
`Read .claude/skills/dispatcher/references/routines.md §FULL and run it.` (or §LIGHT), so the steps live here, in the
repo, and never drift in a trigger (#9173 S6). A successor re-creates both and disables the old ones
(`update_trigger enabled:false`). Times: land.yml's cron kicks the train at :17/:47 and its screen takes ~12 min, so a
check at :19/:49 always read `screening`, never the outcome (retimed 2026-12-08). Before `create_trigger`, read your lineage depth with `get_session`
(`lineage.depth` against its `limit`): at the limit the platform refuses, so print ONE paste-in prompt for Bryce
instead of retrying. Saved pages go under `artifacts/tmp/orch/` (scratch/ holds only what a tracked tool writes,
`orch-restore.mjs --list`; `node tools/ci/brief.mjs lint --routine <file>` checks a prompt).

## Both cycles start

1. Run `node tools/ci/brief.mjs orchestrator --assert-current` against #1780 before any routine actions. End the
   routine on `stand-down` or `cannot-judge`. In a fresh container run `node tools/ci/orch-restore.mjs --sessions
   <each saved list_sessions {mine:true} page>`.
2. Notifications to 0 (`ReadNotifications` until 0 remain). Recheck `orchestrator --assert-current` immediately
   before dispatch or other coordinator writes after a long read or wait.
3. **Orchestrator bus ([#8679](https://github.com/brycejmurrin/f1-game/issues/8679)):** refresh
   `scratch/orch/bus.json` with `node tools/ci/orch-restore.mjs --bus-only`. Review each unmatched request
   by its link before replying, including whether earlier correspondence already resolved a legacy item. Post one
   bus ACK with `ACK-ID: <request comment ID>` on its own line in the message body. A fresh container rebuilds
   pending requests from the durable ACKs. The cursor records the most recent scanned comment and includes its
   ID to distinguish equal timestamps. [Bus format](other-hosts.md#orchestrator-bus-8679)
4. Deploy tip: red → the tip-red bulletin ([orchestrator-brief.md](orchestrator-brief.md) §While workers run), one
   `DEPLOY-RED` fixer, pause pushes.

## FULL `34 * * * *`

0. **Reaper.** After the leadership check above, save `list_triggers {enabled: true}` (the unfiltered page overflowed
   at 25 rows) and run `node tools/ci/brief.mjs reap --triggers <that page>` (it reads #1780's blocks and
   `scratch/orch/sessions.json` itself; a bare `reap` prints only `candidate` lines, no act), then `update_trigger
   enabled:false` each `disable trig_…` line, one logged line per act. Bryce, 2026-12-08 18:10Z: a disabled ONE-SHOT
   reminder whose session is gone (`ended_reason: auto_disabled_session_gone`, no `persistent_session_id`) is
   deleted (`delete_trigger`, logged); a recurring routine or anything bound to a session is only disabled.
1. Steps 1–4 above.
2. **Children.** `node tools/ci/child-health.mjs --sessions <page> --blocks <#1780 comments> --watching <the sentinel's
   list from the playbook> [--results <id>=<file> …]` (a failed child's `list_events kinds:["result"]` page per
   `--results`); act on every PARK / RELAUNCH / WAITING row (orchestrator-brief §While workers run). Read each live
   worker; archive one whose `UNOWNED #n` arrived (it has ended; never wait for the merge), nudge one whose blocker
   cleared, relaunch one at its cap.
3. ONE subagent surveys open PRs (CI, gate, conflicts, `owner:`) and live sessions into `artifacts/tmp/orch/`; act
   reversibly and log it: a `CONTINUE PR` per ownerless red or conflict, nudge idle owners, `rerun_failed_jobs` only
   for infra or a designed cancel ([ci-run-acts.md](ci-run-acts.md)), diff read before `config-ok` (after the PR's
   final sync: a sync can void it); `needs-decision` items: decide them under the standing grant (orchestrator-brief
   §Decisions); what stays Bryce's: AskUserQuestion while he is active, else the Needs comment. Batch his PROTECTED
   taps from `node tools/ci/pr-board.mjs --taps` into one message per wave.
4. A staging issue whose rows are all handed off is closed with its row ledger (D-059); no new hunt, survey or plan
   session while 30+ `batch` issues are open; queue health: `node tools/ci/queue-depth.mjs`; one Claude Link window per
   wave; launch per orchestrator-brief §Launch precedence; update the task list.
5. Context: compact in place; rotate only on a lineage need ([rotation.md](rotation.md) §Threshold).
6. Rebuild the status page (orchestrator-brief §Status page) and PATCH the playbook mirror.

## LIGHT `4 * * * *`, no subagent

1. Steps 1–4 above; `node tools/ci/ci-watch.mjs --pr <n> --once` on ready+land PRs or new reports.
2. `node tools/ci/land-stall.mjs`: one line per `LAND-STALL` / `TRAIN-IDLE` / `LAND-QUEUE` / `STALE-GATE` onto the
   status page (#7837 F3); it is the stall authority. A `→ RETRIGGER` row (`land`, no ready-tier CI on its head) is a
   stall: its live owner, else one orchestrator re-flip (`ccr/convert_to_draft`, then `ccr/ready_for_review`), logged
   (#8353 row 1). `STALE-GATE #n` (gate parked behind a train, none open for 45 min) is never a re-flip: ONE land.yml
   `stale=true` dispatch for all such lines, logged. A car of an open train gets no line and is never re-flipped.
   `TRAIN-IDLE … → screen in flight: run <id>`: wait; never dispatch (each dispatch queues another ~12 min serial
   screen in `land-train-screen` and another `merge train` job in `land-train`). `→ no screen`: ONE land.yml
   `stale=true` dispatch, logged (shared with any STALE-GATE dispatch). Pending `Land stale sweep` runs stacked
   behind a live screen of the same tip are the orchestrator's to cancel ([ci-run-acts.md](ci-run-acts.md), logged).
   `node tools/ci/config-carry.mjs` (a sync voided `config-ok`, #9444 row 1; land-stall's `CONFIG-VOID`): re-add
   `config-ok` on each `carry routine` row, batch the `carry protected` rows into ONE AskUserQuestion for Bryce, and
   send each `re-read` row to the PR's owner or a `CONTINUE PR`.
3. `node tools/ci/pr-board.mjs --brief --sessions <each saved list_sessions {mine:true} page>`: every `OWNER-GONE #n`
   or `UNOWNED-DEAD #n` line → `WATCH #n` to the PR sentinel, as is every worker's `UNOWNED #n` (steward §Land 4);
   `OWNER-UNKNOWN` and `LAND-RED → RECONCILE` require the current owner, head, and lease before taking over.
   `REFUSED <rows>` or `ARM-RACE` on a `→ NONE` row is a stall, not "land.yml has it" (#7837 F1); a `STALE` flag on a
   car of an open train is not (land-stall decides). Each `NEEDS-ORCH … pending|STALE` line gets its
   exact `orchestrator-ack:` for each outstanding request ID (§Cross-host requests).
4. At most 3 orchestrator-requested syncs at once while the CI queue is deep; red or conflict → the owner, else one
   `CONTINUE PR`; green draft 30+ min with an idle owner → nudge to land; fixable gate row or voided `config-ok` → the
   owner; a merge → one line on the task list.
5. Rebuild the status page.

## Cross-host requests

For a `needs-orchestrator` request, keep the comment's ID or nonce and reply `orchestrator-ack: <request-comment-id-or-nonce>`
within one LIGHT cycle ([other-hosts.md](other-hosts.md#cross-host-requests-and-ownership); each LIGHT cycle answers
every `NEEDS-ORCH … pending|STALE` line of `pr-board.mjs --brief`). A `FOREIGN-LAPSED #n` line goes through the
[bus (#8679)](https://github.com/brycejmurrin/f1-game/issues/8679) (HANDOFF to DAD for Cursor/Grok lanes). For a lapsed
Codex lease, post one notice addressed to Codex; after one LIGHT cycle without a reply, check the PR head and newest
comments before taking over. [#7854](https://github.com/brycejmurrin/f1-game/issues/7854) is design context only.
Before clearing its own label, the requesting host checks that every request it made has a matching acknowledgement
(the Cursor relay does the same when DAD holds the label; receipt:
[P1 canary](https://github.com/brycejmurrin/f1-game/issues/7858#issuecomment-7302922990)).
