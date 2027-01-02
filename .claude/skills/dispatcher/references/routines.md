# Standing routines — the FULL and LIGHT prompts

Bryce, 2026-11-25 ~04:20Z ("Let's make sure you setup routines for yourself"; a half-hour light check): four
`create_trigger` tasks bound to your own session, initiation `human_request`: FULL, LIGHT and the two §REQUESTS scans
(#12051 fix 3, so a cross-harness request waits at most ~15 minutes). The saved trigger prompt is ONE line,
`Read .claude/skills/dispatcher/references/routines.md §FULL and run it.` (or §LIGHT, §REQUESTS), so the steps live
here, in the repo, and never drift in a trigger (#9173 S6). A successor re-creates all four and disables the old ones
(`update_trigger enabled:false`). Times: land.yml's cron kicks the train at :07/:37 and its screen takes ~12 min, so a
check at :19/:49 always read `screening`, never the outcome (retimed 2026-12-08). Train sizing: `trainSize()` in `tools/ci/merge-train.mjs` decides (`TRAIN_BASE` 8, up to `TRAIN_MAX` 12). `tools/ci/train-size.mjs` is the approved risk-budget design (D-091), not wired (#13335); `tools/ci/train-replay.mjs` measures and replays a window with it. Before `create_trigger`, read your lineage depth with `get_session`
(`lineage.depth` against its `limit`): at the limit the platform refuses, so re-root through the anchor
(rotation.md §Orchestrator rotation step 3, D-089) instead of retrying; a paste-in prompt for Bryce only when anchor and backup are both gone. Saved pages go under `artifacts/tmp/orch/` (scratch/ holds only what a tracked tool writes,
`orch-restore.mjs --list`; `node tools/ci/brief.mjs lint --routine <file>` checks a prompt).

## Contents

- Both cycles start
- FULL `34 * * * *`
- NIGHT, inside FULL, 22:00 to 07:00 Pacific
- LIGHT `4 * * * *`, no subagent
- REQUESTS `19 * * * *` and `49 * * * *`
- Launch, archive and notifications
- Cross-host requests

**Reads run in the background** (Bryce, 2026-12-14 21:26Z: "the orchestrator is blocked too much by commands"): the
cycle's reads go as ONE Bash `run_in_background` call, one job per cycle (#15579):
`node tools/ci/orch-cycle.mjs --routine full|light --sessions <merged page> [--triggers <list_triggers page>] [--blocks <#1780 comments>]`
(FULL needs `--triggers`; `--only a,b` for a subset, `--list` for the steps). It runs the bus refresh of step 3, the
deploy tip of step 4, pr-board, land-stall, the land gates, config-carry, needs-sync, deploy, child-health, queue-depth
and status-board (on this job's own board), plus reap and ready-sweep on FULL. Act on its completion notice: the
summary keeps only the lines a step below acts on, at most 20 per step (full output:
`artifacts/logs/orch-cycle/<step>.log`, stderr `<step>.err.log`), and it ends with one numbered `### act list`. Only the acts (acks, messages, labels) run in the foreground.
A slow step outside orch-cycle, marked **(bg)** below, is its own `run_in_background` call logging to
`artifacts/logs/orch-<step>.log`; act on its completion notice, never sleep or poll for it (AGENTS.md rules 4, 13).
Merge the saved list_sessions pages first with `node tools/ci/orch-cycle.mjs --save-sessions
<page>…` (deduped into `artifacts/tmp/orch/launch/sessions-<ts>.json`, one counts line), and pass that one file.

## Both cycles start

1. Define the session's scope. In a fresh container run `node tools/ci/orch-restore.mjs --sessions
   <each saved list_sessions {mine:true} page>` **(bg)**. Board #1780 records fleet state and message routing.
2. Drain notifications through §Launch, archive and notifications, never a bare `ReadNotifications`: ONE drain per wake, acted on
   from its `NOTIF` lines and `<k> remaining` count (#13177 T3: 17 bare drains were 87.9k characters in one orchestrator). Before
   dispatch or shared writes, re-read the affected issue claim, PR lease, queue reservation or exact run/head. If it
   overlaps another live assignment, coordinate that item and keep independent work moving.
3. **Orchestrator bus ([#8679](https://github.com/brycejmurrin/f1-game/issues/8679)):** refresh
   `scratch/orch/bus.json` with `node tools/ci/orch-restore.mjs --bus-only`. Review each unmatched request
   by its link before replying, including whether earlier correspondence already resolved a legacy item. Post one
   bus ACK with `ACK-ID: <request comment ID>` on its own line in the message body. A fresh container rebuilds
   pending requests from the durable ACKs. The cursor records the most recent scanned comment and includes its
   ID to distinguish equal timestamps. [Bus format](other-hosts.md#orchestrator-bus-8679)
4. Deploy tip: a reds check reads the newest Board ([#1780](https://github.com/brycejmurrin/f1-game/issues/1780))
   comment whose body starts `tip-red:` or `tip-green:` first, then the deploy-branch check-runs, not a PR's (#10484):
   `node tools/ci/orch-cycle.mjs --tip-read` (orch-cycle's `tip` step; it pages every check run). Green is exit 0 with
   no line, never an empty stdout alone: a failed or cut read prints `= tip unknown: …` and exits 1, and a bare
   `gh api … --jq` prints nothing when the GET fails. `= tip HOLD <sha8>: <n> not green (…)`, also exit 1, is a complete
   read: launch nothing but a red's fixer. A check that ended badly is a red (below); one that is running, queued,
   `unregistered` or `cancelled` is a wait, so read the tip again next cycle. A cancel drops out once the newest later
   run of its own workflow on that commit (skipped runs aside; started after the cancelled run's last attempt) succeeds;
   a cancelled `deploy` also needs that run's `deploy` green. `replacements unread: …` means that lookup failed. A cancel
   still there next cycle with no newer run: re-run it once ([ci-run-acts.md](ci-run-acts.md)). `in_progress null` = still running; `node tools/ci/deploy.mjs --train` adds Pages and the
   nightly rota). Red → the tip-red bulletin ([orchestrator-brief.md](orchestrator-brief.md) §While workers run), one
   `DEPLOY-RED` fixer, pause pushes.
   **Every confirmed tip red gets an owner** (#12051 fix 1; train #12026's base red sat unowned at admit 0). A red the
   check-runs never show (a train's base run confirming its failed specs on the tip) reaches you as
   `node tools/ci/land-stall.mjs`'s `TIP-RED … → <act>` line, from the open `tip-red:` bulletin on #1780. Act on the
   line: `fix in flight: #<n>` waits for that PR; `launch ONE DEPLOY-RED <run> fixer` is one launch this cycle,
   EXEMPT FROM ADMIT 0 (a red tip stalls every train), after `node tools/ci/brief.mjs dup --deploy-red <run>` finds
   no live fixer, and none while a `DEPLOY-RED` session for the same tip already runs (a later train's new base-run id
   is the same red).
5. **The request scan, never skipped** (§REQUESTS steps 1–2), however short the cycle.
6. **Coverage** (#12309: five open PRs sat outside every list after hand-offs dropped them): the `--sessions` run of
   `pr-board.mjs` (orch-cycle's `prboard` step, or `node tools/ci/pr-board.mjs --coverage --sessions <each page> --blocks <#1780 comments>`
   **(bg)** alone) ends with ONE `= coverage <n> open: owner a, sentinel b, shepherd c, foreign d, unlisted e; uncovered k: #x …`
   line. An `OWNER-UNLISTED #n (other account or later page; lease <state>)` row is unknown, not uncovered: its owner
   session is on no saved page; pass the missing page, and re-home it only once its lease reads lapsed. Re-home each
   uncovered PR this cycle (its `UNCOVERED #n (<why>)` line is in the step log), but only after
   `node tools/ci/pr-line.mjs <n>` confirms it: a PR whose Hand-off names a live owner on the current head with an
   unlapsed lease is covered work the session pages missed (a page not saved, `has_more`), so send nothing (§LIGHT
   step 3 `OWNER-UNKNOWN`: owner, head and lease first). Confirmed uncovered: a ready PR →
   `WATCH #n` to the sentinel; a green draft whose owner is gone → `REVIEW #n` to the backup shepherd, the one shepherd-pass executor (skill fleet [shepherd.md](../../fleet/references/shepherd.md); never run shepherd-pass inline); a red or conflicting draft with no live
   owner → one `CONTINUE PR`; `no live sentinel|shepherd` → launch that session first. `uncovered 0` needs nothing.

## FULL `34 * * * *`

0. **Reaper.** After reconciling routine ownership, save `list_triggers {enabled: true}` (the unfiltered page overflowed
   at 25 rows) and run `node tools/ci/brief.mjs reap --triggers <that page>` (it reads #1780's blocks and
   `scratch/orch/sessions.json` itself; a bare `reap` prints only `candidate` lines, no act), then `update_trigger
   enabled:false` each `disable trig_…` line, one logged line per act. With `--triggers` it also prints `= routines
   k/4 armed`: below 4/4, re-create the missing routine and record its id (the block lists all four, or `none`). Bryce, 2026-12-08 18:10Z: a disabled ONE-SHOT
   reminder whose session is gone (`ended_reason: auto_disabled_session_gone`, no `persistent_session_id`) is
   deleted (`delete_trigger`, logged); a recurring routine or anything bound to a session is only disabled.
1. Steps 1–6 above. Start the one `--routine full` job as soon as step 0's `list_triggers` page and the merged
   sessions page are saved.
2. **Children, Sentinel and Shepherd.** `node tools/ci/child-health.mjs --sessions <page> --blocks <#1780 comments>
   --watching <the sentinel's list from the playbook> --triggers <the step 0 list_triggers page> [--results <id>=<file> …]`
   (a failed child's `list_events kinds:["result"]` page per `--results`); act on every PARK / RELAUNCH / WAITING row
   (orchestrator-brief §While workers run), and on `SENTINEL-NONE`, `SENTINEL-IDLE`, `SHEPHERD-NONE` and `SHEPHERD-IDLE` as the line's
   `→` says (a NONE is a session launch, never the `-pass` agent; an idle shepherd is woken or replaced by its page §Health, not by the line) (skill fleet [sentinel.md](../../fleet/references/sentinel.md), [shepherd.md](../../fleet/references/shepherd.md)).
   `SENTINEL-CTX` / `SHEPHERD-CTX <id> (<used>/<max> …)` (at its rotation mark): treat it as that session's `rotate` and
   launch the successor now (its page §Rotation). `ANCHOR-GONE <id>` (the block's `anchor:` primary or backup archived,
   failed, disconnected or unlisted; #12654): name a new anchor or backup in the next block and record it on the Board, then tell Bryce AFTER with one PushNotification, never an ask ([rotation.md](rotation.md) §Orchestrator rotation step 3, the one home). Read each live worker; when one reports a hook or classifier refusal (Hand-off `next:` or a digested NOTIF), the refusal is final for that worker and for you: tell Bryce the session's name and the exact text to type there; never ask in your own chat; never say or imply another agent may repeat or pass the refused action; only his own words in that session lift it. Archive a
   shipped one as LIGHT step 3 says (through §Launch, archive and notifications), nudge one whose blocker cleared,
   relaunch one at its cap.
3. Read every open PR's line (CI, gate, conflict, owner, lease) in `artifacts/logs/orch-cycle/prboard.log`; act
   reversibly and log it: a `CONTINUE PR` per ownerless red or conflict, nudge idle owners, `rerun_failed_jobs` only
   for infra (read the red's cause first: agent `ci-red-triage`) or a designed cancel ([ci-run-acts.md](ci-run-acts.md)), diff read before `config-ok` (after the PR's
   final sync: a sync can void it); open `needs-decision` items (list them by label): decide them under the standing grant (orchestrator-brief
   §Decisions); what stays Bryce's always reaches him (orchestrator-brief §Durable state, Asking Bryce: AskUserQuestion,
   or one PushNotification + the Needs comment when he is away; D-076). Each new GitHub-only ask from a Codex, Cursor or
   Grok worker (`needs-decision`, `needs-orchestrator`) is relayed the same way this cycle. Batch his PROTECTED
   taps from `node tools/ci/pr-board.mjs --taps` **(bg)** into one message per wave.
4. A staging issue whose rows are all handed off is closed with its row ledger (D-059); a hunt, survey or plan
   session launches on request, or at night from §NIGHT (D-#16076), never on queue level (D-#13312: Bryce's ask,
   or a cited tip red, quarantined
   flaky test or phone telemetry), and none while 30+ `batch` issues are open; queue health: `node tools/ci/queue-depth.mjs`; launch candidates: `node tools/ci/ready-sweep.mjs` **(bg)**; one Claude Link window per
   wave; launch per orchestrator-brief §Launch precedence, every launch through §Launch, archive and notifications;
   update the task list. **Fill free places:** each time a worker finishes in §Launch (a digested `DONE`, `UNOWNED` or
   `ARCHIVE` line), read `admit` again and launch the next ready batch in the same turn when admit and the status-board
   allow, keeping launch precedence and every cap. Log each launch with
   `node tools/ci/board-log.mjs --launch <n> --model <m> --session <id> [--why "<text>"]`, the only Board append
   route: it adds the row to the live block's `models:` line in one PATCH, and a repeat writes nothing (never a
   hand edit of the block or a `gh api` comment PATCH). `--why` takes no `;`, `(`, `)` or backtick (row separators:
   write `[ ]`); `--account <key>` names another account's block, and an unresolvable account is refused.
5. Context: compact in place; rotate only on a lineage need ([rotation.md](rotation.md) §Threshold).
6. Rebuild the status page (orchestrator-brief §Status page) and PATCH the playbook mirror.

## NIGHT, inside FULL, 22:00 to 07:00 Pacific

Bryce, 2026-12-31 10:54Z: "update instructions and routines to run over night via scheduled checks to launch groomers
workers planner" and hunters (D-#16076). Every FULL cycle that starts from 22:00 to 06:59 Pacific runs this list after its
step 4. His words are the ask for each launch below: quote them on the ASK line. No fifth trigger: the hourly FULL is the check.

**First, stop here** when the tip is red, the newest block says `launch: on-ask`, or your own `get_session` shows a
`rate_limit_info.status` other than `allowed`. Launch precedence rows 1 to 3 always go first.

Walk the rows top-down. Launch each row that is due, at most 5 sessions a cycle in all. Read-only rows go at
`admit 0` too: only a worker spends `admit`.

| Row | Due when | Cap a night |
|---|---|---|
| Worker | `admit` above 0 and `ready-sweep` lists a `LAUNCHABLE` unit: `priority` first, then `sev:high`, then oldest | `admit` a cycle |
| Groomer | `ready-sweep` shows drift, or an open bug is unsorted: no `ready`, `claimed`, `batch`, `batched`, `tracking`, `needs-decision` or `blocked`. SCOPE names each `#<n>`, 8 at most | 2 |
| Planner | a staging issue holds a `sev:high` or `sev:med` row with no batch, PR or ledger line, and under 30 batches are open. One issue each; `--wave <k>` when k start together | 4 |
| Hunter | nothing red, under 20 batches open, no planner row due. The slice comes from the newest escape trace (skill `fleet` [hunter.md](../../fleet/references/hunter.md) §Slice kind) | 2 |
| Gardener | launch precedence row 5: one survey, its rows wait for Bryce's pick | 1 |
| Retro | the first cycle from 05:00, window = this night | 1 |

- **Count from the Board, not from memory:** log each launch with `board-log.mjs --launch <slug> … --why "NIGHT
  <YYYY-MM-DD> <row>"` (the date the night began, Pacific) and end its slug in that date. Before a launch count those
  `models:` rows in this seat's block and its predecessor's; a compaction or a rotation never resets a cap.
- **Reads:** the unsorted list is one paged GET of the open issues. An issue another live session or host claims is not yours.
- **Task list, always current** (Bryce, 2026-12-31 ~11:00Z: "Make sure you constantly use task lists and update it"): the
  night starts with one task per row above plus one per open train and per ask; TaskUpdate at each launch, merge, red
  and hand-back, and no cycle ends with a task that GitHub contradicts. Delete what is done and logged.
- **Unchanged:** `hold`, merges, PROTECTED `config-ok`, secrets, device checks, ratchet raises over budget and his
  product picks wait for him. The intake pause at 30 open batches holds; this list is no `admitOverride`.
- **Morning:** the first cycle from 07:00 sends ONE PushNotification: PRs landed, sessions launched, what is red, and
  how many asks wait on the status page.

## LIGHT `4 * * * *`, no subagent

1. Steps 1–6 above; `node tools/ci/ci-watch.mjs --pr <n> --once` on ready+land PRs or new reports.
2. `node tools/ci/land-stall.mjs`: one line per `LAND-STALL` / `TRAIN-IDLE` / `LAND-QUEUE` / `STALE-GATE` onto the
   status page (#7837 F3); it is the stall authority. Run by hand inside a routine, pass `--exit-zero`: a stall is
   a finding, not a failed command (orch-cycle keeps the default exit 1, which it reads; #12856). The same stall
   line (kind and `#n`) on 3 consecutive cycles is escalated ONCE on the bus (#8679, `KIND: REPORT`) and then only
   carried on the status page, never re-reported each tick (one stall was reported ≥ 10 times in 3 h). `STALE-GATE #n` (gate parked behind a train, none open for
   45 min) is never a re-flip: ONE land.yml `stale=true` dispatch for all such lines, logged. A car of an open train gets no line and is never re-flipped.
   A land PR's gate state is the orch-cycle `gates` block (`pr-board --json`: one `GATE #n <state age @tip>` line
   per `land` PR with its STALE / REFUSED / ARM-RACE flags), never a per-PR `merge-gate --pr` (60–163 s each; three
   such reads died at exit 143 in one cycle, retro #11889 R14).
   `TRAIN-IDLE … → screen in flight: run <id>`: wait; never dispatch (each dispatch queues another ~12 min serial
   screen in `land-train-screen` and another `merge train` job in `land-train`). `→ no screen`: ONE land.yml
   `stale=true` dispatch, logged (shared with any STALE-GATE dispatch). Pending `Land stale sweep` runs stacked
   behind a live screen of the same tip are the orchestrator's to cancel ([ci-run-acts.md](ci-run-acts.md), logged).
   A `TIP-RED` line is §Both cycles start step 4's act, before any other launch.
   `node tools/ci/config-carry.mjs` (a sync or push voided `config-ok`, #9444 row 1; land-stall's `CONFIG-VOID`;
   `carry` also covers own commits since the tap that touch plain paths only, #12051 fix 2): re-add
   `config-ok` on each `carry routine` row, batch the `carry protected` rows into ONE AskUserQuestion for Bryce (away: one
   PushNotification, orchestrator-brief §Durable state), and
   send each `re-read` row to the PR's owner or a `CONTINUE PR`.
3. `node tools/ci/pr-board.mjs --brief --sessions <each saved list_sessions {mine:true} page>`: every `OWNER-GONE #n`
   or `UNOWNED-DEAD #n` line → `WATCH #n` to the PR sentinel. A shipped worker sends its own `WATCH #n` to the sentinel,
   then `UNOWNED #n` to you (steward §Land 4).
   **Archive a shipped worker only after the sentinel holds the PR:** its `UNOWNED` arrived and your next read of
   `node tools/ci/pr-line.mjs <n>` prints `watched=sentinel@…` (no wait and no poll for a watch reply; skill fleet
   [sentinel.md](../../fleet/references/sentinel.md) §HOW 4, the published watch list; #10886). `watched=NONE` or
   `watched=?`: send `WATCH #n` yourself and do not archive until a later pr-line read shows `watched=sentinel@…`;
   `SENTINEL-BLOCKED #n` or no sentinel live
   (the newest block names none, or FULL step 2 printed `SENTINEL-NONE`/`SENTINEL-IDLE`): launch one first. With no sentinel live the worker stays subscribed
   until the ready run concludes and sends `UNOWNED` only then;
   **`UNOWNED #<n> <head7>` hand-back, one route** (15 of 38 messages, review 2026-12-10 #13): `node tools/ci/pr-line.mjs <n>`
   once; ready, `land`, head `<head7>`, no `hold`, `watched=sentinel@…` → `archive_session` the sender (`watched=NONE`/`?`: the
   `WATCH` step above first), nothing else (no re-read, comment or
   reply); any other line is a `HANDBACK`: do not archive, reconcile the owner.
   `OWNER-UNKNOWN` and child-health's `LAND-RED → RECONCILE` (FULL step 2) require the current owner, head, and lease
   before taking over. pr-board's `AT-LAND` line (owners archived after `land`, by design) is expected: no `WATCH`.
   pr-board's `→ RETRIGGER` row (`land`, no ready-tier CI on its head) is a stall: its live owner, else one
   orchestrator re-flip (`ccr/convert_to_draft`, then `ccr/ready_for_review`), logged (#8353 row 1).
   `REFUSED <rows>` or `ARM-RACE` on a `→ NONE` row is a stall, not "land.yml has it" (#7837 F1); a `STALE` flag on a
   car of an open train is not (land-stall decides). Each `NEEDS-ORCH … pending|STALE` line gets its
   exact `orchestrator-ack:` for each outstanding request ID (§Cross-host requests).
4. At most 3 orchestrator-requested syncs at once while the CI queue is deep; red or conflict → the owner, else one
   `CONTINUE PR`; green draft 30+ min with an idle owner → nudge to land; fixable gate row or voided `config-ok` → the
   owner; a merge → one line on the task list.
   After a train merges, `auto-sync.yml` (D-090) syncs each ownerless `land` PR on a real verdict and labels what it
   cannot `needs-sync`; you are the fallback: `node tools/ci/needs-sync.mjs --all-land`; each `needs-sync`-labelled,
   `tip-crossed` or `conflict` line → `SYNC #<n>`
   (`node tools/ci/brief.mjs sync <n> --head <sha> --verdict <v>`) to the live sync worker, else launch one
   (orchestrator-brief §Sync); a hand-written conflict's `HANDBACK #<n>` → owner `sync-pr.mjs --leave-conflict`.
5. Rebuild the status page.
6. State-change push (D-#13328): when this cycle saw the deploy tip flip red↔green, a train land, a worker stalled over
   60 min or a new ask, ONE PushNotification batching them (under 200 chars), at most one per 30 min and none
   23:00–07:00 Pacific ([`commands.md`](commands.md) §State-change pushes).

## REQUESTS `19 * * * *` and `49 * * * *`

Between FULL (:34) and LIGHT (:04), so every cross-harness request is read within ~15 minutes (#12051 fix 3: DAD's
#12035 and #12036 waited 15–30 minutes on `needs-orchestrator` when a LIGHT run skipped the scan). Both cycles run
steps 1–2 too (§Both cycles start step 5); no cycle skips them.

1. **Bus:** `node tools/ci/orch-restore.mjs --bus-only`. A `bus` block on #8679 whose `TO:` is `claude` (or a
   `claude:<session>` that is you) or `all` is a request to you with a 15-minute deadline, whatever its `KIND`; the
   pending list holds the reply kinds, so read each newer `TO: claude|all` block by its link too. Answer each with
   one bus ACK carrying `ACK-ID: <request comment ID>` on its own line (§Both cycles start step 3).
2. **PR requests:** `gh api 'repos/brycejmurrin/f1-game/issues?labels=needs-orchestrator&state=open&per_page=100' --jq '.[].number'`
   (one GET); when it lists any, or the GET failed (non-zero exit: an empty list counts only at exit 0),
   `node tools/ci/pr-board.mjs --brief` (a minute or more: background it) and each
   `NEEDS-ORCH … pending|STALE` line gets its exact `orchestrator-ack: <request-id>` (§Cross-host requests). The
   15-minute deadline is ours; pr-board flags `STALE` at its own `ACK_DEADLINE_MIN`.
   The PR sentinel also forwards each newly labelled PR as `SENTINEL #<n> <sha8>: needs-orchestrator …` on its next
   board reconcile (skill fleet [sentinel.md](../../fleet/references/sentinel.md) §Reconcile, `FORWARD`): ack it in
   the turn it arrives, without waiting for this scan.
3. Nothing else: no launch, sync or status page unless a request asks for one, and then only its reversible act
   (orchestrator-brief §Decisions). An empty scan ends the turn.

## Launch, archive and notifications

**Orphan check before any archive** (#12309: archiving L5 orphaned #12239): run `node tools/ci/pr-board.mjs --brief
--sessions <each saved page>` **(bg)** first and re-home every open PR whose Hand-off names a session on the archive
list: a ready PR → `WATCH #n` to the sentinel (archive only after `watched=sentinel@…`, §LIGHT step 3), a draft →
`REVIEW #n` to the shepherd (green) or one `CONTINUE PR` (red). Rotation messages (`SENTINEL rotate`, `SHEPHERD
rotate`) carry no PR list and a successor's brief names none: the sentinel and the shepherd derive their scope from
the board (skill fleet [sentinel.md](../../fleet/references/sentinel.md) §Scope, [shepherd.md](../../fleet/references/shepherd.md) §Rules).

The one route for `create_session`, `archive_session`, `ReadNotifications` and a `list_sessions` page (#10548: in 53
minutes those four put ~300k characters in one orchestrator's context and it compacted every 16 to 23 minutes; an
archive returns the whole session record, a notification read a fixed preamble plus each body verbatim, a launch
the brief read back and then sent). Their results land in the caller's context and a script cannot call an MCP tool,
so the orchestrator never calls them itself; ONE subagent (`general-purpose`, `model: sonnet`) per batch does, and
the orchestrator sees one line per session. That route is for WORKER waves only: the PR sentinel, the PR shepherd and
an orchestrator successor come from the orchestrator's own `create_session` (dispatcher SKILL §Session or subagent). The ids to archive come from
`node tools/ci/orch-launch.mjs archive --sessions <each saved list_sessions page> [--handbacks <ledger>]`: one
`ARCHIVE <id>…` line, judged on GitHub by the session's tag (#12653: the platform paraphrases the row's summary and
never sets `finished`): an `apex:issue-<n>` or `apex:pr-<n>` whose PR is merged, closed, or ready + `land` +
`watched=sentinel@…` (or whose issue is closed), an `apex:task-<slug>` once `completed`; else a `<session> UNOWNED #n
<head7>` / `<session> DONE` line you wrote to the ledger on reading that message; else the row's own `UNOWNED`/`DONE`
text. Never one already archived, mid-turn, failed, the orchestrator, sentinel or shepherd, nor the orchestrator anchor
or its backup: it reads them from the Board's blocks, or `--blocks <saved #1780 comments>`, plus any `--keep <id>`;
D-081. Pass that one list to the subagent; never call `archive_session` yourself.

1. **Launch:** `node tools/ci/orch-launch.mjs prep --issue <n> [--issue <n>…] --admit <N> --sessions <page>` runs
   `brief.mjs launch` per issue, writes `artifacts/tmp/orch/launch/issue-<n>.json` (the create_session args, as is)
   and prints one `PREP #<n>` or `REFUSED #<n>` line each; never read the file or print the brief.
2. **The subagent's brief** names the files or ids and nothing else to do: for each `issue-<n>.json`, create_session
   with its args unchanged; for each session id, archive_session (only an id the routine already cleared: §LIGHT
   step 3, orchestrator-brief §While workers run); ReadNotifications until it reports 0 remaining; `list_sessions
   {mine:true, limit:25}` pages (a further page only when the caller asks for one: pr-board's `OWNER-UNKNOWN`; `{children:true}`
   for the orchestrator's own launches; (#13177 T6: one `limit:100` page is ~45k characters)). It saves every raw result with Write, one file each, under `artifacts/tmp/orch/launch/`
   (`issue-<n>.result.txt`, `archive-<id>.txt`, `notif-<k>.txt`, `sessions-<k>.json`), runs
   `node tools/ci/orch-launch.mjs digest <those files>` and returns that output verbatim plus the saved page paths,
   nothing else. A notification it digests is delivered: the `NOTIF <source> <ref> <kind> — <text>` line is the
   orchestrator's whole copy; read one body in full only by opening its `notif-<k>.txt` for a line you act on.
3. **The orchestrator** acts on the lines: a `LAUNCHED #<n> <session>` goes on the task list, a `REFUSED` or
   `*-UNREAD` line is a failed act (re-read the issue or session before any retry), `<k> remaining` above 0 is one
   more drain. After a worker finishes here, run **Fill free places** (FULL step 4).
   Pass the saved `sessions-<k>.json` paths to `pr-board`, `child-health` and `orch-restore` as `--sessions`.

A wake that carries one notification inline (a PR event, a child-session event) is already in context: act on it and
leave the queue to the next drain.

## Cross-host requests

For a `needs-orchestrator` request, keep the comment's ID or nonce and reply `orchestrator-ack: <request-comment-id-or-nonce>`
within ~15 minutes, the next §REQUESTS scan or cycle ([other-hosts.md](other-hosts.md#cross-host-requests-and-ownership); each scan answers
every `NEEDS-ORCH … pending|STALE` line of `pr-board.mjs --brief`). A `FOREIGN-LAPSED #n` line goes through the
[bus (#8679)](https://github.com/brycejmurrin/f1-game/issues/8679) (HANDOFF to DAD for Cursor/Grok lanes). For a lapsed
Codex lease, post one notice addressed to Codex as a courtesy, not a wait; take over only by the one liveness test of
steward [`lease.md`](../../steward/references/lease.md) §When to adopt. [#7854](https://github.com/brycejmurrin/f1-game/issues/7854) is design context only.
Before clearing its own label, the requesting host checks that every request it made has a matching acknowledgement
(the Cursor relay does the same only when a Cursor write returns 403, since `GH_TOKEN` writes are exercised Dec 10 2026; receipt:
[P1 canary](https://github.com/brycejmurrin/f1-game/issues/7858#issuecomment-7302922990)).
