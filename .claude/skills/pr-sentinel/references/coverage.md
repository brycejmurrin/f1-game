# PR sentinel — watch-list feeds and the coverage check

The sentinel's protocol is [SKILL.md](../SKILL.md); this file is what the orchestrator and shipping workers need to keep
its watch list whole.

- **Four feeds:** a worker's `WATCH #<n> <sha8>` at ship (steward §Land 4, the line
  `ship-pr --handoff` prints, sent straight here), the orchestrator's `WATCH #<n>` (a LIGHT routine's `OWNER-GONE` /
  `UNOWNED-DEAD` lines, or pr-line's `watched=NONE`/`?` on an `UNOWNED`), at a rotation the predecessor's own
  subscriptions, and its own reconcile ([reconcile.md](reconcile.md)). Send `UNWATCH #n` before launching a
  `CONTINUE PR` on it: the new owner subscribes itself.
- **A shipped PR's `WATCH` comes only from its worker;** the orchestrator re-sends it on `UNOWNED` only when
  pr-line reads `watched=NONE` or `?` (a blind re-send cost 12 null turns on 2026-12-10, #10549), else only for the
  LIGHT lines above and its own rotation.
- **The published watch list** (#10886, Bryce 2026-12-10 22:27 PT: "I feel like we are missing when some go red by
  archiving the owner without getting sentinel on it"): the newest ```sentinel block on the Board (#1780), posted by
  HOW 4c after each change to watch.txt. `node tools/ci/pr-line.mjs <n>` reads it and ends an open PR's line
  `watched=sentinel@<sha8>` (listed; the sha8 is the head the sentinel recorded, compare it to `head=`), `watched=NONE` (a list without the PR) or `watched=?` (no block readable, treated as NONE).
  It is the one place a tool reads the sentinel's coverage; the orchestrator's UNOWNED route archives on it
  ([routines.md](../../dispatcher/references/routines.md) §LIGHT step 3).
- **Coverage check:** `child-health` (the full invocation, `--triggers` included, is [routines.md](../../dispatcher/references/routines.md) §FULL step 2) prints `UNOWNED-UNWATCHED #n` (a ready `land` PR with no live
  owner and no watcher), `UNOWNED-DEAD #n` (a ready PR whose owner is failed, disconnected or archived),
  `SENTINEL-NONE` (no live `apex:task-pr-sentinel*` session while `land` PRs are open: launch one) and
  `SENTINEL-IDLE <id>` (the live one is disconnected, or quiet over 60 min with no pending `send_later`: send it a
  `WATCH` line, which wakes it; no turn within 10 min → relaunch). Tags match by prefix, so a rotation's
  `pr-sentinel-2` counts. Record the live sentinel's id as a `sentinel: session_…` line in
  your ```orchestrator block (`state.json` `sentinel` may mirror it): that line is the one a worker's
  `node tools/ci/brief.mjs send sentinel "…"` resolves (none → the worker keeps its own subscription until the
  ready run concludes).
- An owner archived after `land` gets one pr-board `AT-LAND` line (expected), not `OWNER-GONE`.
