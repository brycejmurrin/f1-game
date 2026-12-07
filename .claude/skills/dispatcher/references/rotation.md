# Orchestrator rotation at ~700k context

For workers and PR hand-offs, skill [`handoff`](../../handoff/SKILL.md) covers steps 1–4 and worker endings. This page is
only the **Orchestrator at ~700k context** ending (D-060) (retro 2026-11-25: one orchestrator held 594M of 1,901M
cache-read tokens; #8019: 7 of 7 rotations ran at 607–777k).

Write the handoff as a comment on the orchestration tracking issue or PR (open PRs, live sessions, decisions pending,
Bryce's grants quoted with their times, held items, the full task list, the status-page URL the successor republishes to,
and the PR sentinel's session with its watch list; dispatcher `orchestrator-brief.md` §Status page, §PR sentinel); at most
4 KB, linking the playbook mirror and Needs instead of pasting them, and naming scratch/ paths only a tracked tool writes
(`node tools/ci/brief.mjs lint --routine <file>` on it and on each routine prompt; dispatcher §Durable state). Then, in
order (#8019 A2, B1, B2):

1. **Sessions.** List the lineage, not your children: save `list_sessions {mine:true}` and run
   `node tools/ci/brief.mjs lineage --sessions <file>` (every live session under ANY orchestrator in the block chain;
   `children:true` loses them at each rotation). Workers need no re-point: their briefs name the session
   `brief.mjs orchestrator` prints, which is the successor's once its block lands.
2. **Subscriptions.** Send `WATCH #<n>` to the PR sentinel for every PR you are subscribed to, wait for its `ok`,
   THEN `unsubscribe_pr_activity`; list them as the block's `watch:`.
3. **Depth.** `lineage: <n>/8` is a session's depth in its `create_session` chain (a root Bryce started is 0; a
   successor writes its predecessor's plus one). At 6 or more in your own block (`brief.mjs orchestrator` prints the
   `needs:` line), do NOT `create_session`: post that line on the Needs comment and the status page and keep working
   until Bryce starts a fresh root from claude.ai (at 8 the platform refuses `create_session`, `create_trigger` and
   `send_later`).
4. **Successor.** Otherwise launch it with `create_session` into the `orchestrator` role's environment
   (`node tools/ci/brief.mjs role orchestrator` prints its id; permission_mode `auto`); its prompt links the comment
   and carries the line `STOP AT: 700k`, so `context-cap.py` advises it at 700k. Then stop.

No chat prompt. The successor's FIRST act is its rotation record: ONE fenced block on the same issue, the role and
never an id, which the FULL routine's reaper and `brief.mjs orchestrator` read (`tools/ci/lib/roles.mjs`); until it
lands, workers still resolve to the predecessor. It writes `triggers: none` there, then reads the comment, rebuilds
the task list before acting, re-creates the two standing routines, disables the predecessor's (dispatcher
`orchestrator-brief.md` §Standing routines) and posts the block again with their ids:

```orchestrator
session: session_01ExampleSuccessor
account: brycejmurrin
env-role: orchestrator
triggers: trig_01ExampleFull, trig_01ExampleLight
lineage: 3/8
watch: #7971, #7958
predecessor: session_01ExamplePredecessor
at: 2026-11-27T07:00:00Z
```

The successor's first act is `node tools/ci/orch-restore.mjs` (its scratch/orch/ from GitHub), never a hand rebuild.
**The predecessor ends within 10 minutes of that block's `at:`** (#8019 D3; predecessors stayed 6–86 min forwarding
stray SHIP/OPEN lines): it forwards to the successor only what arrives in that window, each message verbatim as
`FWD <sender>: <text>` to the session `node tools/ci/brief.mjs send orchestrator "<text>"` resolves (the successor, not it,
disables its routines), then archives itself (`archive_session` on its own id); a predecessor still live at the successor's first FULL cycle is
archived by the successor, its unread messages forwarded first.