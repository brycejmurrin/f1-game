# Context thresholds and orchestrator rotation

## Contents

- Threshold
- Orchestrator rotation

## Threshold

The one home of every context number a brief, a hand-off or a skill states (D-068; others link here, never restate).

- **The window is pinned at 400k** (D-#13836 supersedes D-068's reading of it; the caps were re-derived from the
  old 300k pin on 2026-12-20, after sentinel 1 of the w-i L1 seat hit 140k at start-up). `.claude/settings.json` sets
  `CLAUDE_CODE_AUTO_COMPACT_WINDOW=400000` and `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE=75` for every session in the repo; a
  session reports effective_window 380k (the pin less a 20k reserve) and threshold 285k (75% of it). The model allows more (a session outside the repo reports 380k / 367k), so the pin, not the model, binds;
  raising it is a PROTECTED settings edit (#13836). The numbers move together in `tests/data/fleet-roles.json`
  `context`: `windowK`, `reserveK`, `autocompactPct` and `autocompactK` = (window − reserve) × pct, which a unit test
  checks. `context-cap.py` reads `start+<N>k` as the first turn's context plus N and (#11904) clamps it to 20k under the
  autocompact point, so a cap always fires before autocompact.
- **Orchestrator: compact in place.** `compact-resume.mjs` re-injects the restore (`orch-restore.mjs`, the
  newest ```orchestrator block). Rotate (below) only on a lineage need: depth at 6+ (step 3), a failed restore after a
  compaction, the 6th compaction in place (`orch-restore.mjs`, run by `compact-resume.mjs`, counts them in `state.json` and
  its last line reads `ROTATE` from the 6th on;
  Bryce, 2026-12-14 06:41Z, #11894; raised from 3 to 6, D-082), or Bryce's ask. No `STOP AT` line in an orchestrator brief.
- **Caps that fit the window** (D-087, #13310; re-fit D-#13836): every cap fires at least `marginK` (20k) under
  `autocompactK`, so at most 265k on the 400k pin. A fresh session's first turn is ~105k (`tools/ci/ctx-baseline.mjs`;
  [CONTEXT-BASELINE-2026-12-19](../../../../docs/notes/CONTEXT-BASELINE-2026-12-19.md)), so `start+160k`. The per-role
  numbers live in `tests/data/fleet-roles.json` `context` (a new pin: change `windowK`, re-derive the rest; the unit
  tests name each cap that no longer fits); `brief.mjs render` writes a spec's `stopAt` fitted to its role's cap, and
  `brief.mjs lint` advises on a hand-written one past it.
- **Working room** (retro #13753 R1: 4 of 10 perf workers capped before ship at `soft 200k/200k (start 100k+100k)`):
  the cap's start is the first turn, and the skills a brief loads after it spend the same budget. `brief.mjs render`
  prints a `ROOM:` line under STOP AT (the fitted cap less the launch: `firstTurnK` + each loaded SKILL.md at
  `charsPerToken`, fleet-roles.json `context.launchSkills`) and sizes rows against that room; `brief.mjs fit` prints
  every role's launch and room.
- **Worker** (and sync, planner, groomer, retro): compact in place, stop at the **2nd compaction** (D-#13441, #13441;
  amends D-087): `STOP AT: compaction 2 (fallback <cap>)` (the fleet-roles cap, `start+160k` on the 400k pin), from `context.compactStop`, and $10 soft cost.
  Before each compaction the worker has pushed and refreshed `next:`; `compact-resume.mjs` re-injects the branch, PR,
  `**now:**` line and Hand-off, counts the session's compactions (a file under `scratch/`) and at the 2nd prints the
  STOP line: push, refresh `next:`, `needs-owner`, message the orchestrator. `context-cap.py` lets the form through.
  Until both hooks read it (the GUARD-PATCH, D-084), `brief.mjs render` writes the cap fallback. A role that
  needs another budget says so in its own brief, inside the cap.
- **PR sentinel:** rotate at an absolute `STOP AT` one margin under the ceiling (`SENTINEL_STOP_AT`, read from
  fleet-roles.json `caps.sentinel`: 245k on the 400k pin (170k on the old 300k pin, D-#13836; 140k before that, which
  sentinels hit during start-up); R10 C2 #13426: it no longer compacts in place at 270k, D-068's cost grew with context, not events; a relative cap is refused, #12757) on `model: sonnet`
  (#9173 F3; Sentinel 2 ran there on 2026-12-10, #10211); at the cap, rotate as
  skill `fleet` [`references/sentinel.md`](../../fleet/references/sentinel.md) §Rotation says. A sentinel is not archived (by itself, the orchestrator or a reaper) before its
  successor has reported (`SENTINEL handover` to it, then `SENTINEL-ON` to the orchestrator): a 29-minute gap with no
  sentinel left #10198 red and unwatched (#10549).
- **PR shepherd:** the standing gone-owner BACKUP (Bryce 2026-12-18 ~01:57Z, superseding D-089 R1): `STOP AT:
  start+160k` (the fleet-roles cap) on the inherited model; at it, or when a wake is due
  after a long idle, replace it as skill `fleet` [`references/shepherd.md`](../../fleet/references/shepherd.md) §Health says.
- **PR sentinel spend:** besides its `STOP AT`, it rotates at $10, never on age alone (D-089, amended by D-#15299;
  skill `fleet` [`references/sentinel.md`](../../fleet/references/sentinel.md) §Rotation).

A worker reads its own brief's `STOP AT` line; it never opens this page for the number.

## Orchestrator rotation

**A `/goal` never delays a rotation** (retro #16116 row 2: one seat stayed about 8 compactions past its limit because the
night goal was attached to it). The goal moves with the seat: the hand-off comment and the successor's block carry a
`goal:` line with its text word for word, its end time and what is left of it, and every later block carries it until
it is met or its time passes. The goal check itself stays on the old session, so that session tells Bryce once (step 5).

Retro 2026-11-25 (one orchestrator held 594M of 1,901M cache-read tokens) and #8019 (7 of 7 rotations). Write the
hand-off as a comment on the Board issue (#1780): open PRs, live sessions, decisions pending, Bryce's grants quoted
with their times, held items, the full task list, the status-page URL the successor republishes to, and the PR
sentinel's session with its watch list ([`orchestrator-brief.md`](orchestrator-brief.md) §Status page,
skill `fleet` [`references/sentinel.md`](../../fleet/references/sentinel.md)); at most 4 KB, linking the playbook mirror and Needs instead of pasting them, and
naming scratch/ paths only a tracked tool writes (`node tools/ci/brief.mjs lint --routine <file>` on it and on each
routine prompt; orchestrator-brief §Durable state). Then, in order (#8019 A2, B1, B2):

1. **Sessions.** List the lineage, not your children: save `list_sessions {mine:true}` and run
   `node tools/ci/brief.mjs lineage --sessions <file>` (every live session under ANY orchestrator in the block chain;
   `children:true` loses them at each rotation). Workers need no re-point: their briefs name the session
   `brief.mjs orchestrator` prints, which is the successor's once its block lands. The STANDING sessions do: the
   block's `sentinel:` and `shepherd:` lines carry the live PR sentinel and PR shepherd forward, and once the
   successor's block lands it sends `ORCH <its session id>` to the sentinel (`brief.mjs send sentinel`), after whose
   2026-12-14 rotation #11863 / #11868 went unwatched (#11894). Never to the shepherd: it resolves the orchestrator at
   each send, and the message only wakes it to re-read its history ($2.66–3.65 a wake, #16007 row 2).
   **Stale target:** any session whose `send_message` fails with `Cannot send events to inactive session` re-resolves
   with `node tools/ci/brief.mjs orchestrator` and re-sends the same line once to the id it prints; never a cached id.
2. **Subscriptions.** Send `WATCH #<n>` to the PR sentinel for every PR you are subscribed to (`SENTINEL-BLOCKED`:
   keep the subscription). Do not wait for a `SENTINEL-ON` reply to a `WATCH`: on your next turn read
   `watched=sentinel@…` from `node tools/ci/pr-line.mjs <n>` for each, then `unsubscribe_pr_activity`; list them as
   the block's `watch:`.
3. **Depth.** `lineage: <n>/8` is a session's depth in its `create_session` chain (a root Bryce started is 0; a
   successor writes its LAUNCHER's depth plus one: the anchor's with an `anchor:` line, else its predecessor's;
   `node tools/ci/brief.mjs lineage --next` prints it, D-081). With no anchor, at 6 or more in your own block
   (`brief.mjs orchestrator` prints the `needs:` line), do NOT `create_session`: keep working (compacting in place)
   and re-root the anchor first (D-089, #13183 C6: three hand-started roots in 48 h). On `ANCHOR-GONE`, promote the
   backup to `anchor:`, have it launch a fresh idle backup (`SPAWN ANCHOR`, same steps as `SPAWN ORCH` with the
   anchor prompt), and tell Bryce AFTER with one PushNotification; never ask. Only when the anchor AND its backup are
   gone at depth 6+ does a fresh root need Bryce: one PushNotification plus the Needs line with a fenced paste-in
   prompt (D-077). A live depth-1 anchor keeps every successor at depth 2, so no fresh root is due.
4. **Successor.** With an `anchor:` line in the newest block (D-081), do NOT `create_session`: send
   `SPAWN ORCH <hand-off comment url>` to the session `node tools/ci/brief.mjs send anchor "SPAWN ORCH <url>"` prints;
   if that send fails with `inactive session`, re-run it with `--backup` and send the same line once to the backup.
   Wait for `SPAWNED <title>`, at most 10 min: with none, send the same line once to the backup (`--backup`) and
   wait 10 min more; still none is an `ANCHOR-GONE` (step 3) and you keep the seat, compacting in place. After
   `SPAWNED`, the successor's block is due within 15 min (`node tools/ci/brief.mjs orchestrator` prints its id, not
   yours): with none, read the session it named (`get_session`); a dead or idle one gets ONE more `SPAWN ORCH` with the
   same url, and you keep the seat and your routines until a block lands (never two live seats: archive the first
   successor before the second is sent for). Without an anchor line, launch it with `create_session` into the `orchestrator` role's
   environment (`node tools/ci/brief.mjs role orchestrator` prints its id; permission_mode `auto`); its prompt links
   the comment. Then step 5.

5. **No message to Bryce** (D-089, #13183 C5/C6): a rotation is routine progress; the status page and the Board
   show the new seat. Once the successor is launched act on no further message from him and relay none (the 2026-12-10 rotation relayed his asks 3 times in 4 minutes while the
   successor also held them): a late ask is answered by the successor, which reads the same Board.
   **One exception, a `/goal` on the old session:** once the successor's block lands, one PushNotification and the same
   line in chat: `Goal handed to <successor link>, <what is left>. The check stays on this session: run /goal clear
   here, and /goal <text> there to keep it checked.` Then answer each further goal check here with that line only, no
   new work, and end as below.
   An edit he approved in chat is done in that seat where the rules allow it (a guard file: D-084), never handed back
   to him as a paste.

**The anchor's side** (D-081; Bryce, 2026-12-16). The anchor is an idle depth-1 session (and a backup) the block's
`anchor:` line names. On `SPAWN ORCH <url>` it calls `create_session` into the env `brief.mjs role orchestrator`
prints (permission_mode `auto`) with the standard successor prompt linking `<url>`, replies `SPAWNED <title>` to the
sender, and goes idle again. It runs no routines, holds no triggers, and never archives itself; no orchestrator,
reaper or `orch-launch archive` archives it or its backup (`reapActs` and `archiveIds` skip both), and `lineage`
never lists them as workers. Every successor carries the `anchor:` line forward unchanged.

No chat prompt. The successor's FIRST act is its rotation record: its ```orchestrator block APPENDED to the
predecessor's hand-off comment by one PATCH, so a rotation is ONE Board comment (D-089, #13183 C3: 28 rotations
wrote 62 + 28 comments in 48 h); fold any addendum into that same PATCH, the role and never an id, which the FULL routine's reaper and `brief.mjs orchestrator` read (`tools/ci/lib/roles.mjs`); until it
lands, worker messages still resolve to the predecessor. It writes `triggers: none` there and runs
`node tools/ci/orch-restore.mjs` to rebuild the task list and bus state. It carries the predecessor block's `asks:`
open-asks ledger forward and re-asks each open item ONCE this seat (one ask per item, links and paste-ready text;
[`orchestrator-brief.md`](orchestrator-brief.md) §Durable state, Open-asks ledger). It transfers the predecessor's
standing routines and records the new trigger IDs (all four, or `triggers: none` until they exist); a same-account
Claude rotation posts no `KIND: HANDOFF` on #8679 (the Board is the record, D-089); a hand-over to another host still
does. Before posting any block, `node tools/ci/brief.mjs lint --block <file>` refuses one with no `anchor:` line, a
partial `triggers:` list (retro R10 B6), an `account:` that is no fleet-roles key or an `at:` past the clock, which
would pin routing to it (#15020; a Codex block is exempt).
Both sessions reconcile affected item ownership before writes. [Routine startup](routines.md#both-cycles-start)

```orchestrator
session: session_01ExampleSuccessor
account: fullaccess-h
env-role: orchestrator
triggers: trig_01ExampleFull, trig_01ExampleLight, trig_01ExampleReq19, trig_01ExampleReq49
lineage: 2/8
anchor: session_01ExampleAnchor (depth 1); backup session_01ExampleBackup
watch: #7971, #7958
asks: #11148 config-ok
grants: "push-and-go on A rows" 2026-11-27T06:40Z
goal: "<Bryce's /goal text, word for word>" until 2026-11-27T14:00Z; left: <what is not done yet> (no goal: drop this line)
sentinel: session_01ExampleSentinel
shepherd: session_01ExampleShepherd
predecessor: session_01ExamplePredecessor
at: 2026-11-27T07:00:00Z
```

`account:` scopes the block: one orchestrator per Claude account may run in parallel (Scoped orchestration;
Bryce, 2026-12-12: "so we can run in parallel"). Write the `tests/data/fleet-roles.json` account key (`brief.mjs role
orchestrator` prints it; the example's is the file's `default`); in a block already on the Board any other value
(`brycejmurrin`, every block before 2026-12-12) counts as that `default`, and the block lint refuses it in a new one.
`brief.mjs orchestrator`/`send`/`reap`, `orch-restore` and `board-log` read only the blocks of the account `pickAccount`
resolves (APEX_ACCOUNT, else APEX_ORCH_ENV), so each account routes its own workers and reaps only its own routines. A
worker environment of a non-default account sets `APEX_ACCOUNT` to its key, or its workers route to the default's.

**The predecessor ends within 10 minutes of that block's `at:`** (#8019 D3; predecessors stayed 6–86 min forwarding
stray SHIP/OPEN lines): it forwards to the successor only worker lines that arrive in that window (never Bryce's: step 5), each message verbatim as
`FWD <sender>: <text>` to the session `node tools/ci/brief.mjs send orchestrator "<text>"` resolves (the successor, not it,
disables its routines), then archives itself (`archive_session` on its own id); a predecessor still live at the successor's first FULL cycle is
archived by the successor, its unread messages forwarded first. Neither rule ever applies to the anchor or its backup
(D-081): they are not predecessors and stay live.
