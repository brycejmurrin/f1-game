# Traffic tactics recipe

Rules in `ai-drive.js` / `ai-corridor.js`; the lap-1 constants (`startCalm`, `startGapT`, `START_CALM`) are in `ai-start.js`
(`AiStart`, pinned by `ai-start.test.mjs`; `START_ATTACK` too; ai-drive.js aliases it at the top and uses it in `attackOK`). State is in game.js's per-car AI update (find the caller as in `ratings.md`; PHYSICS.md §Racecraft tactics).

- **Follow gap** is a TIME (`followGap`: s0 + v·T; tighter when a pass is
  latched/armed or towing); the queue window grows from it.
- **Pass side** = inside of the NEXT corner (`c.kTurn`, `passSideBonus`). Get a run with
  `runExtra` / `latchLate`; lane look-ahead is `AiCorridor`.
- **Attack roll** per zone: `attemptRoll`, never `simRnd`.
- **Level pair**: the car on the outside of the next corner yields; commit-or-yield after
  `sbsLimits`. Any flip → `repassLock`, and the passer becomes a wide blocker.
- **Defending** mid-train / adjacent lane / predicted side: `defendPull`. Opening calm: `startCalm`
  (full while launching, then fades to 0 over the tail of `START_CALM` after the launch ends).
- **Human blocker**: judged by `paceVmax` (`paceSample` profile); a held line arms `humanYieldT`
  at a reduced rate. `kTurn` never reaches a human pair in collide.js.
- **STREETS** (`track.street`) keep the metre gap and the old pass gates (no look-ahead /
  latchLate / runExtra / side bonus / wide lockout blocker): those cost monaco passes.
- Measure: `ai-race.mjs tactics`. Before/after on the same seeds: `node tools/check/ai-tactics-ab.mjs --save <f> --track
  monza,spa --laps 3 --runs 5`, edit, then `--against <f>` (minutes: one background task).

## Pass completion (faster stuck behind slower)

Permanent circuits only (`!track.street`). A pace edge past `PASS_EDGE` that
sits in the queue raises **passHunger** (from `queueT` + edge × craft): it
stretches `runExtra` and lifts `towGain` on the straight, and the same edge lowers
`otWant`'s margin. Edge is the larger of
`paceVmax` (m/s over vTop) and scripted pace (`tierV×skill`, unitless, compared as
a ratio — the same one `ai-tactics` uses for stuck dpace) via `pairEdgeN`. The defender's **coverConcede** (edge × awareness ×
experience; AI-AI only — a human chaser must keep the cover so `humanYieldT`
still sees an intruding lean) scales `defendPull` down and returns 0 past its cut (ai-drive.js `coverConcede`; `sbsConcedes` uses the same cut)
so `defendOnce` does not spend the one-move-per-straight on a lost cover —
a pair at `CONCEDE_EDGE_FULL` zeros cover (pinned by `tests/unit/ai-pass-complete.test.mjs`). Hunger
does not raise `otFireRate`, `otShouldFire` or `latchLate` (a reverted bump raised contact). Instead: more `towGain`
slipstream, and a conceding defender tucks sooner (`sbsLimits`). ERS `wantBoost` catch also arms on the same pace edge when
live speeds are queue-levelled. Streets ignore every knob above. Unit pins:
`tests/unit/ai-pass-complete.test.mjs`.

## Lap-1 / Turn-1 melee (cars racing each other into contact)
Merely aggressive dives into contact are here; launches, debris and the `c1Pileup` takeover are
race-incidents-control. "Dive-bombs" (late lunges into a corner, esp. turn 1) are NOT
`otFireRate`: it never reads calm. Find the lunge rule via `lsp {op: "references"}` on
`AiDrive.sideLevel`. Knobs, in the order a dive is decided:
1. `attackOK` quality over its bar — `startCalm` cuts it via `ctx.calm` toward `START_ATTACK`
   (it does NOT touch `otFireRate`; game.js sets `c.calm` inside its `AiDrive.followGap` call), plus `passReach` (half alongside by the turn-in?).
2. game.js's lunge rule abandons a move still not half alongside near the turn-in (`toTurnIn`).
3. `brakeTarget` late-brake and optimism (`references/brake-target.md`) — how deep the dive goes.
4. `startGapT` headway, the tight follow gap (`followGap`), `passSideBonus`, `sbsLimits`.
Measure BEFORE and after, same seeds:
`node tools/check/ai-race.mjs tactics --track monza --laps 3 --runs 5` (background, log to
`artifacts/logs/`; the console prints run 1 only, `--json` or `--out artifacts/<f>.json` holds every run) — `byLap` holds interval stats only (bunching: within05,
trains3); lap 1 is always the most bunched after a standing start, so it cannot tell a dive from
start bunching. Contact (`aiAiEpisodes`) and `swapBackPct` are whole-race: compare them before/after. Confirm on a second circuit; no per-track constant: these are field-wide rules, so a
Monza-only fix is wrong.
