# Orchestration stall audit — 2026-12-08

Kind: measurement · Re-measure-by: 2027-03-01

Refs #8584. Where the ORCHESTRATION lost time on 2026-12-08, measured from agent session transcripts: the
orchestrator's loop, hand-offs, worker idle time and the PR sentinel. The Actions and git side is the sibling audit
(TASK stall-audit-ci-git); GitHub is used here only to timestamp a label or a merge. This note reports; it implements
nothing. Rows of `docs/archive/notes/agent-friction-2026-12-08.md` (R1-n below) and of the round-2 note on PR #9422 (R2-n) are
not re-reported: they are counted in §Recurrences.

## Re-checked 2026-12-21

The minutes, costs and counts below belong to 2026-12-08 and were NOT measured again (#14323). What was re-checked, by
reading the tree at `601436bb`, is whether each ranked fix exists. The note stays here because `tools/check/ratchets.mjs`
(a PROTECTED path) cites it by path for row 8; archive it when that comment is next edited.

| Rank | State on 2026-12-21 |
|---|---|
| 1 | Built another way: `tools/ci/config-carry.mjs` names each PR whose sync voided `config-ok`; the FULL routine runs it |
| 3 | Built in part: `brief.mjs sync` re-reads `needs-sync` on the live head; `lint` refuses `allow-protected` |
| 4, 11 | Built: the routines run their reads in the background and forbid polling (dispatcher `routines.md`) |
| 5 | Built: `brief.mjs launch` runs spec, render and lint in one call |
| 6 | Built another way: a `landing` lease reads `lapsed` at its until-time (steward `lease.md`); no archive step rewrites it |
| 8 | Built: `OVER_BUDGET_ASK` in `ratchets.mjs` |
| 9 | Superseded: the orchestrator compacts in place on a 400k window (dispatcher `rotation.md`) |
| 2, 7, 10, 12 | Not found in a text search of the named files; not proved absent |

## Summary

- The orchestrator is not the bottleneck when a worker reports: in 7.5 h of rotation 2 and all of rotation 3 a worker
  message was acted on in 2-34 s unless a long turn was already running. The loss is in what nobody owns after
  `land`: a PR that needs Bryce's `config-ok` again after a sync (rank 1), and a `land` the orchestrator lifts on a
  green PR (rank 2).
- 28 worker and relaunch sessions were read: none died and none stopped with work owed. They spent 59 % of their wall
  time waiting (floor, CI, train), 28 % productive.
- Rotation 3 of the orchestrator compacted 4 times in 87 minutes because its hand-off started at 109.5k of a 224k
  window; rotation 2 cost $111.53 for 8.8 h.
- The sentinel's alerts were mostly "merged" notices: of 7 that reached the orchestrator in the read window, 1 led to
  a launch. The retired sentinel cost $84.38 over 23.3 h.

## Method

- Session index: `list_sessions` back to 2026-12-07T17:00Z, 283 sessions (4 orchestrator, 2 sentinel, 61
  `CONTINUE PR`, of which 27 are syncs, 207 issue or task workers, 9 other).
- Read with `list_events {kinds: [user, assistant, result], limit: 100}`. `limit` counts events before the filter, so
  one page is 3-5 minutes of an orchestrator and about 15 minutes of the sentinel. Nine readers ran in parallel
  (general-purpose subagents on Sonnet; agent `session-reader` caps at 30 turns and an orchestrator hour is ~20
  pages), each handing back at most 20 lines plus a findings file under `artifacts/tmp/stall/`.
- Read: orchestrator rotation 3 `…yWN7kg7EovkUa2BZS` whole (16:57:50Z-18:24:28Z, 18 pages); rotation 2
  `…wbrT8yxV55GK9N2tn` 09:33:11Z-17:08Z (about 63 pages); sentinel `…ypG94vBa5qREGungG` whole (17:00Z-18:12Z) and its
  predecessor `…zTRY4SRSwmoirymUb` for 15:52Z-17:00Z only; 13 relaunch sessions (`CONTINUE PR` and sync) whole; 15
  workers of the overnight rotation (00:00Z-09:11Z) whole and 2 in part. All ids start `session_017Yzwx`.
- Minutes lost = the gap between two cited events. MEASURED = both events were read; INFERRED = one end or the cause
  was not. Label and merge times are GitHub issue events (`gh api …/issues/<n>/events`).
- Quotes: all 19 quoted strings below were re-found by exact text in the saved pages after the note was drafted;
  one sentinel quote was not found and was dropped. Event ids are the first 8 characters of the event uuid, times are UTC.
- Nothing was sent to, or changed in, any session read.

## Ranked losses

Minutes are summed over the sessions read, not the fleet.

| Rank | Loss | Minutes lost | Evidence (session / event, UTC) | Mechanism | Smallest fix (file) | Confidence |
|---|---|---|---|---|---|---|
| 1 | A `land` PR whose sync voided `config-ok` has no owner; it sits until someone notices, then is synced again | 489 | #9350: `…wA7eBFAtUJXtp253b` ended 13:30:53 "Gate waits only on Bryce's config-ok re-tap." → next sync done 17:38:27 by `…z6pYew9cebaYoe3pA` (248 min). #9343: `…yWjSUdE7aS5vMPVzX` ended 13:08:15 → `…veRD39aTeqtUboQD1` 16:43:40 (215 min). #9182: `…vrqpzDXfAVcuCuTjK` 84e361ae 05:09:42 UNOWNED → d3de671d 05:35:28 (26 min). GitHub: #9343 `land` 07:52Z, `config-ok` re-added 15:29, 17:41, still open 18:40Z; #9350 re-added 15:29, 15:30, 17:48, still open; #9182 re-added 01:32, 01:57, 05:41 | The syncing worker ends at UNOWNED. The re-tap is Bryce's, the tip moves while it waits, the PR goes dirty, a new sync voids the tap again. Two of the sync briefs said the orchestrator re-adds `config-ok` (R1-4) | One "re-tap queue" block in the orchestrator's Needs, asked as ONE AskUserQuestion while Bryce is on, and no sync of a PROTECTED-config PR launched unless he is on to tap (`.claude/skills/dispatcher/references/orchestrator-brief.md`) | 274 MEASURED, 215 INFERRED (cause of the #9343 sit) |
| 2 | The orchestrator lifts `land` on a green PR, so a finished PR needs a second session | 124 | #9339: `…za97AB4G4sN76L89N` ended 10:38:17 → `…vGZKSo5yWDfWHAuxs` 11:25:42 (47 min) plus that session's 49 min; quote "The orchestrator lifted `land` (#9339 c7514280525) so #9322 and #9327 could merge first"; GitHub `-land` 09:00 and 10:38, `+land` 12:14. #9226: `…z2QdLPUAAFRWt7roX` 5a0e01a2 01:59:12 → d8994ddf 02:27:01 (28 min), "The orchestrator removed `land` and asked me to back out the WGX hunk. That matches D-049" | Ordering and review are done by removing the label after the owner has gone, so the redo costs a relaunch (adopt, sync, full floor, CI) | Order merges with the train plan, not the label; a review objection goes to the worker before UNOWNED: run the D-049 class of check in `ready-gate` (`tools/ci/ready-gate.mjs`) | MEASURED |
| 3 | Launch briefs carry a wrong flag or a stale fact | 46 plus 3 wasted launches | `…z6pYew9cebaYoe3pA` 16:55:56 → 17:27:07 (31 min parked), "The `--onto-red-tip` hint in your brief's TIP line was my error". `…xPNPfCpQ5VeX91zAY` e6c2a927 06:54:24 → a631f9aa 07:05:51 (11.5), "The classifier denied the forced sync. A denial is final, so I won't retry it in other words." `…xKyFoVEW8b3VeXMMi` 05:35:28-05:38:16 ($0.70) changed nothing: "Plan's sync item is already ticked; adopting the PR and re-checking the merge gate now." Rotation 2, 15:41:11: "3 of the 10 workers launched at 15:38Z found their task already done" | The brief is written from the orchestrator's memory of the PR, not from the PR's Hand-off block and the tip at launch time. Recurs R1-6 and R2-3 | `brief.mjs` refuses a `CONTINUE PR` brief whose flags `sync-pr` would refuse, and re-reads `needs-sync` and the Plan at send time (`tools/ci/brief.mjs`) | MEASURED |
| 4 | Worker messages queue behind a long orchestrator turn | 42 (13 messages) | `…wbrT8yxV55GK9N2tn`: UNOWNED #9375 queued 10:23:47 → act 10:32:46 (9.0 min, six messages waited behind a 605 s FULL routine turn and a 116 s turn); #9278 decision 15:34:17 → 15:39:51 (5.6, a 10-launch burst turn); 0eb13ca8 09:32:37 → 92112a1e 09:36:01 (3.4). `…yWN7kg7EovkUa2BZS`: 18:03:02 → 18:07:42 (4.7), 18:12:17 → 18:16:08 (3.9) | Notifications are read only at a turn's start; the FULL routine (archive, stale sweep, status page, playbook mirror) and launch bursts run as one turn of 2-10 minutes | Run the FULL routine and a launch burst as a background subagent so the main turn stays under a minute (`.claude/skills/dispatcher/references/orchestrator-brief.md`) | MEASURED |
| 5 | Bryce's "launch" requests take minutes | 23 (6 requests) | `…yWN7kg7EovkUa2BZS` 11e992d0 17:22:37 "You edit 9424" → launch 17:26:32 (3.9 min: `create_session` refused at 2c057663 17:23:28 because the parent was not in auto mode, then 2 m 52 s before the question was asked); 18:11:56 → 18:15:18 (3.4, brief writing, brief lint refused twice). `…wbrT8yxV55GK9N2tn` 15:23:46 → 15:27:13 (3.5, bulk board read first); 215b8f9c 09:41:29 "I sss 6 reds launch owners" → 67abf1b8 09:48:21 (about 7, a 252 s turn that errored) | A launch needs a board read, a brief and a lint pass in the foreground; a refusal is not surfaced at once | `brief.mjs` prints a lint-clean brief from a PR or issue number in one call; a refused `create_session` asks Bryce in the same turn (`tools/ci/brief.mjs`, orchestrator brief) | MEASURED (the 7 min row INFERRED) |
| 6 | A relaunch is blocked by the previous owner's live lease | 11 (one session) plus the #9343 sync slipping a rotation | `…veRD39aTeqtUboQD1` 16:43-16:55: classifier denied the #9343 sync; the PR still carried `…yWjSUdE7aS5vMPVzX`'s `owner: landing … until 17:08Z` although that session was archived at 13:08. `…z6pYew9cebaYoe3pA` started 16:53:54, 1.1 min before `…veRD…` ended | `owner: landing` leases outlive the session by up to 4 h; archiving does not release them | `archive` step of the FULL routine rewrites the lease to `owner: released` when it archives a `landing` owner (`tools/ci/lease.mjs`, orchestrator brief) | MEASURED (lease as the denial's cause: the worker's own statement) |
| 7 | A worker holds a push for a train that had already closed | 16 | `…wpbg1aKXT3Tz265G7` 46e972ad 00:59:46 → 69b05b6d 01:16:01, "Train #9181 is still open, so no push yet. Waiting on the floor." | The train state was read once and not re-read when the floor ended | `ship-pr` and the push hold read `pr-board` at decision time and print the train's state with its age (`tools/ci/pr-board.mjs`) | MEASURED |
| 8 | A ratchet raise is refused by the orchestrator after the push | 13 | `…yc6tWK7oQcdXn43kd` be6e2afa 03:40:07 → af541c4c 03:53:20: second floor and second CI run after the refusal, "Prefer to avoid it: the new live test's `assert.match(...)` is the prose pin." | The worker asked after pushing; steward §Lane 6 says ask when the question is first predictable | The pre-commit `RAISED` line names the ask ("over budget: `needs-decision` before the push") (`tools/check/ratchets.mjs`) | MEASURED |
| 9 | Orchestrator compaction cadence | 3 min, about $4 | `…yWN7kg7EovkUa2BZS`: 1033326e 17:10:32 (224.0k → 119.0k), e7b9e9f4 17:37:45, e8a4922b 18:00:25, e1497d4f 18:10:28; the hand-off context was 109.5k at start, so the first came after 12 minutes; a turn holding a compaction cost $1.11-2.67 against a $0.24 median | The rotation hand-off and the always-loaded tool surface fill half the window before any work (R2-10) | Rotate on a context budget, not a count of hours; cap the hand-off block (`.claude/skills/dispatcher/references/orchestrator-brief.md`) | MEASURED |
| 10 | Routine turns that change nothing, and repeated archives | 10 min, about $4.3 | `…wbrT8yxV55GK9N2tn`: LIGHT 14:49:28-14:52:33 (186 s, $1.10), LIGHT 15:49:24-15:51:08 ($1.29), FULL 14:19:27 ($0.80), FULL 15:19:27 ($0.43); the queued 09:49Z routine ran again at 09:52:23 after "I ran the 09:49Z routine check by hand." ($0.66); the same 7 session ids archived at 13:22:54 and again at 16:21:58; 10:28:47 "Those 6 were already archived; the session list was stale." | The routine re-derives state it already holds and works from a stale session list | The routine reads `list_sessions {children: true}` fresh and skips when no PR or session changed since the last run (orchestrator brief) | MEASURED (the duplicate routine INFERRED) |
| 11 | The orchestrator polls inside a turn | 6 min, about $2 | `…wbrT8yxV55GK9N2tn` 10:59:06-11:10:32 (686 s, 96 steps, context 163k → 190.8k): after "No PR needs action from me right now" it read the train's check-runs every ~16 s, up to "Still waiting; nothing new since 11:09Z." | No wake was armed first; the turn ended on `wait-for.mjs` anyway. Same family as R1-10 and R1-11, on the orchestrator | Orchestrator brief: arm the wake, end the turn (AGENTS.md rule 13 already says it) | MEASURED |
| 12 | Nudges that raced the worker, and bus ACKs that did nothing | 2 | `…wbrT8yxV55GK9N2tn` 10:52:08 "Orchestrator nudge (10:55Z)" on #9379, 52 s before the worker's own UNOWNED at 10:53:00; `…wgs5TFE316TR5GAZp` e68040a7 02:02:19 "Ship it now per steward" arrived with the CI wake; `…yWN7kg7EovkUa2BZS` 17:20:02-12: 10 ACK comments on #8679 matched nothing; message stamps run 2-4 min ahead of the event time | A nudge is sent on a state read minutes old | Nudge only when `child-health` shows no event from the worker for 10 min (`tools/ci/child-health.mjs`) | MEASURED |

Not ranked, because the wait is the design: a worker with a second PR behind its first waited 46 min for a merge train
on an armed 45-minute check-in (`…vuJQj4iyNFBrqqHqs` b37eb621 04:08:28 → f7de56f9 04:54:35). For 16 sampled PRs the
time from the first `land` to `merged_at` was 25-441 min, median 122 min; that queue is the sibling audit's subject.

## What the four questions measured

1. **Orchestrator loop.** Rotation 3: 47 turns in 87 min. Bryce 19 turns (33.6 min, $17.79), act 15 (8.8 min,
   $4.82), no-op 12 (2.2 min, $1.85), start 1 (4.4 min, $2.21); idle between turns 38 min. A no-op wake cost at most
   45 s and $0.21. Wake to act for UNOWNED, FINAL and config-ok messages: 2-34 s wherever no turn was already running; the
   13 slower cases are rank 4. Context: rank 9. Rotation 2 cost $6/h while idle and $14-27/h in launch bursts.
2. **Hand-offs.** Every sampled worker sent UNOWNED to the orchestrator of its time; one send hit a rotated id and
   was re-sent in 14 s (`…wxrW1kNbCk2QzFmMW` 08:34:24, "Cannot send events to inactive session:
   session_017YzwxxA7vY73w3LCG5zyL5"). Most UNOWNED messages get no reply by design. Bryce answered four
   AskUserQuestion prompts in 12-64 s; his waits are rank 5 and the re-taps of rank 1. He asked about #9400 and #9420
   four times while the train was stalled.
3. **Worker idle.** No sampled session ended with work owed or without a wake armed; one ended reporting a red train
   with no fixer named (R2-12). Post-land wakes: 2, of 4 s and 8 s. Relaunches that repeated work: ranks 1, 2, 3, 6.
4. **Sentinel.** Current session: 13 turns in 72 min, 3 alerts (all "merged" or a train exclusion), 5 no-op turns
   ($0.38), $1.53. Predecessor, last 68 min: 3 alerts, of which one false (a census job called a failure on a run
   whose conclusion was success, 64e5778e 16:26:58) and one corrected 7 s later; a 20.5 min slice (93b6d46a 15:52:47
   → e5103c7f 16:13:20) held 6 wake turns, 0 alerts, $1.54. On the orchestrator's side, 09:33Z-17:08Z, 7 sentinel
   alerts arrived: 1 led to a launch (15:03:40, the #8972 sync), 2 to a Needs edit, 4 to nothing. The orchestrator
   also pays a WATCH relay turn per new PR (R1-7, 4 in 87 min).

## Time budget per role

Minutes; friction overlaps waiting where a failed floor had to be re-run.

| Role | Sessions | Wall | Productive | Waiting | Friction | Cost |
|---|---|---|---|---|---|---|
| Orchestrator, rotation 3 | 1 | 87 | 41 (47 %) | 38 (44 %) | 8 (9 %) | $26.92 |
| Orchestrator, rotation 2 | 1 | 530 | not split | idle gaps of 3-27 min, 14:22Z-15:23Z mostly idle | see ranks 4, 10, 11 | $111.53 |
| Sentinel, current | 1 | 72 | 5 (7 %) | 66 (92 %) | 1 | $1.53 |
| Sentinel, predecessor | 1 | 1398 | not split | not split | not split | $84.38 |
| Workers | 15 | 802 | 255 (32 %) | 415 (52 %) | 216 (27 %) | $117.36 |
| Relaunch sessions | 13 | 434 | 88 (20 %) | 310 (71 %) | 72 (17 %) | $29.67 |

## Recurrences of rows already reported

| Row | Count in this sample | Note |
|---|---|---|
| R1-13 Stop-hook push nag | 33 or more | every worker reader saw it |
| E5 `subscription.created` idle wakes | 32 or more | 8 of them in the sentinel |
| R1-7 WATCH / UNWATCH relays | 15 or more | 4 in rotation 3's 87 min |
| R1-1 floor widens to the whole suite | 13 | 15-22 min each; still the largest worker friction |
| R1-10 bash-guard calls a read loop a poll | 8 | |
| R2-3 classifier denies a sanctioned write | 7 | 3 were brief-induced (rank 3) |
| R1-4 sync voids `config-ok` | 6 | the cause of rank 1 |
| R1-9 owner prefix guessed | 6 | now also `cse_` against `session_` |
| R1-11 `wait-for` stacking | 5 | |
| R2-10 orchestrator compactions | 5 | rank 9 adds the hand-off size |
| R2-7 pre-commit guards rerun cold | 4 | |
| R1-8, R2-1, R2-8 | 3 each | |
| R2-2 floor misses a coupled check | 2 | one was actionlint SC2016, 32 min over two CI rounds |
| R2-17, R2-12, R2-13, R1-6 | 2, 1, 1, 3 | R1-6: three launches of tasks already done |

## Limits

- Rotation 2 before 09:33Z (75 min) and all of rotation 1 (`…xxA7vY73w3LCG5zyL5`, 2026-12-07 22:35Z to 12-08
  08:34Z) are UNREAD: the brief's 08:18Z-13:52Z window is read from 09:33Z only. Rotation 2's wake counts and
  hourly split were not finished; its compactions were not scanned.
- The sentinel predecessor is UNREAD from 2026-12-07 17:43Z to 12-08 15:52Z, so the lineage's alert total, duplicate
  rate, lag and cost per alert are not measured.
- The worker sample is 17 of the 20 asked: three sessions (`…xEyczHLR2yzNaT9bu`, `…vWFahADK23pGYmKcE`,
  `…xRmzpJK3s7o5J9XFw`) were read by a reader that lost its figures to its own compaction, and two more
  (`…ymuzLhyS1AhW7ZR1m`, `…vGMuVH6MBWjdJCswx`) are in part and outside the budget table.
- Productive, waiting and friction splits are the readers' estimates from turn times; the gaps in the ranked table
  are not.
- The Codex predecessors of #9343 and #9350 were not read.
