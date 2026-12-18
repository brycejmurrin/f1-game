# Compact-in-place pilot — 2026-12-04

Kind: measurement · Re-measure-by: 2027-01-15

**Ask.** Bryce, 2026-12-04 00:09 PT: "Pilot on sentinel first". At 00:13 PT he widened it: compaction also applies
to the orchestrator environment now (env H), not only the sentinel. Evidence: research-agents ledger #1780
c7405520684, rank 1 (compact in place) and rank 5 (DEAD/CAP hooks).

**Why.** The platform runtime sets `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE=80`. No environment's variables set it. A 1M
session therefore compacts only near 784k, well past the 700k rotation rule, so today a long session rotates and
never compacts. A smaller window makes compaction fire first. The hook gives the compacted session its state back
from GitHub, not from the summary.

**What ships (this PR).**
- `.claude/hooks/compact-resume.mjs`, a SessionStart hook with matcher `compact`. Its stdout goes back into context.
  - An orchestrator (`APEX_ROLE=orchestrator`) or a sentinel (the launch brief opens `TASK pr-sentinel`): runs
    `node tools/ci/orch-restore.mjs --no-board` and prints the summary of the newest ```orchestrator block from
    `scratch/orch/state.json`.
  - Any other session: prints the branch, its open PR, the Plan's `**now:**` line and the ```handoff block.
- `.claude/hooks/session-report.mjs` runs on StopFailure and SessionEnd. context-cap.py also starts it the first time
  a session crosses its soft cap. It writes ONE line, `DEAD|CAP <session> <pr> <head7> <cause>`, as a comment on the
  session's PR. An orchestrator or sentinel with no PR gets the comment on #1780. A hook has no MCP client, so it
  cannot `send_message`.

**The window: repo route.** `.claude/settings.json` `env` sets `CLAUDE_CODE_AUTO_COMPACT_WINDOW=300000`. The cloud
environment refused the variable as a reserved name. Bryce, 00:28 PT: "Repo route pls". Bryce approved the edit in
the worker session. `tests/unit/session-lifecycle-hooks.test.mjs` pins it.
- It applies to every Claude Code session in the repo.
- Workers stop at their 250k `STOP AT` cap before 300k, so in practice it reaches the orchestrator and the sentinel.
- After merge, check it in a new session:
  - `env | grep AUTO_COMPACT` shows 300000.
  - The session's autocompact threshold drops to about 300k.

**Not changed yet.** The 700k rotation rule and the D-060 text both stay. Both change only after this pilot reports.

**Measure (by the re-measure date).** For each compaction on the sentinel and orchestrator:
- Did the session act on the hook's state, or redo its reads from scratch?
- Did it miss a Monitor or a background task it held?
- How much context did it have after compaction, compared with a rotation's fresh start?
- Count the DEAD and CAP lines per day on #1780 and on worker PRs.

The pilot passes if compaction replaces rotation and no state is lost. Then it gets a D-060 amendment.

## Re-measure (2026-12-18)

**Not re-measured.** The four measures above need the sentinel and orchestrator session transcripts and the DEAD and CAP
lines on #1780 across each compaction; none of that is on disk in this container (a worker session cannot read the
orchestrator's `list_events` pages by hand-rolled counts). The pilot verdict and the D-060 amendment stay open. The
R10 retro (#13426) reports the orchestrator seat compacts every 8–20 min and costs about $17/h: a cost figure, not the
state-loss measure, cited rather than measured here.

