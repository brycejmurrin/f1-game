# Dynamic train sizing, 2026-12-17

Kind: measurement · Re-measure-by: 2027-01-07

Decision: D-086. Bryce, orchestrator session 2026-12-17 ~19:16Z: "also consider dynamic train lengths maybe 8 is
too small sometimes"; at ~19:25Z he picked **Risk-budget packing**, **Deeper stacking** and **Eject and continue**
(not picked: self-blaming packing by disjoint test groups). Issue #13308, PR #13329.

Summary: `TRAIN_MAX = 8` sized every train the same whatever rode it. `tools/ci/train-size.mjs` holds three pure
planners (risk-budget packing, a stacked-train plan with rebuild-above-red, eject and continue), and
`tools/ci/train-replay.mjs` measures and replays a window of closed trains. Nothing here changes how trains run yet.
The wiring into `merge-train.mjs` / `land.yml` is PROTECTED and goes through an attended follow-up.

## Step 0: the window

420 closed trains, 2026-12-10 19:00Z → 2026-12-17 19:31Z (REST `pulls?state=closed` on `train/` heads, the
manifest and result marks through merge-train's `trainManifest` / `trainResult`, and per car `pulls/<n>`,
`pulls/<n>/files`, `issues/<n>/events`). A culprit is a car head that rode a car-caused red train and never merged at
that head. Full table: #13308 comment 7818169338.

| measure | value |
|---|---|
| trains | 420: 317 merged, 72 red (69 car-caused), 31 stale |
| cars merged by trains | 1191 (7.05/h) |
| cars per train | p50 3 · p90 8 · max 20 · mean 4.27 (merged 3.76, red 6.11) |
| per-car red, js | 42/823 = 0.051 (median 84 lines) |
| per-car red, tools | 21/348 = 0.060 (median 89 lines) |
| per-car red, tests | 6/66 = 0.091 (median 63 lines) |
| per-car red, other | 0/6 |
| per-car red, prose | 1/28 = 0.036 (median 18 lines) |
| red close → next train open | p50 8.4 · p90 23.7 · max 78 min |
| merged train cycle (open → close) | p50 19.5 · p90 25.2 min |
| queue depth, hourly | p50 10 · p90 45 · max 70 cars |

The overall per-car red rate is about 0.056, down from 0.105 when `TRAIN_MAX` was cut 20 → 8 (#10815, 2026-12-11).
The cap of 8 binds only at the p90 queue.

## Constants (`train-size.mjs`)

- `DEFAULT_STATS.rate`: the measured per-class rates above. `other` saw 0 reds in 6 heads, too few to call it safe,
  so it takes the pooled rate 70/1271 ≈ 0.056. `medianLines` 84 (the js median; js is 65% of heads); `sizeExp`
  0.25, clamped ×0.5..×2.
- `DEFAULT_BUDGET` 1.0 hazard (P(green) ≈ 0.37 at the budget), the value the replay ran. At these rates it packs 19
  median js cars, 10 median tests cars, and 20 prose cars (the `PACK_MAX` ceiling, P(green) 0.61).
- `STACK_DEPTH` 2 stacked on the open train under `RUNNER_BUDGET` 3 runs in flight: the replay's "stack 3" row
  (`simulate` counts every train in flight).

## Replay

`node tools/ci/train-replay.mjs replay --from <window>`. Eject is costed at 0.6 of a cycle; the cycle is the p50
19.5 min. Time-to-land is in minutes.

| policy | merges/h | time-to-land p50 | p90 | mean |
|---|---|---|---|---|
| what happened | 6.71 | 58 | 309 | 131 |
| risk + eject | 6.42 | 37 | 233 | 83 |
| risk + eject + stack 2 | 6.47 | 39 | 220 | 89 |
| risk + eject + stack 3 | 6.44 | 36 | 165 | 70 |
| fixed 8 + eject + stack 2 | 6.59 | 38 | 212 | 79 |

Merges/h is arrival-bound (about 7/h), so the gain is in time-to-land: the p90 falls from 309 to 165 min with
eject and 3 trains in flight. Caveat: the simulator's no-eject red path is a plain halving bisect with no SUSPECT
PROBES, so its "fixed 8 (model of now)" row (p50 1402 min) does not reproduce what happened; compare only the eject
rows with reality.

The window file is not committed (about 420 trains of REST reads). Re-fetch it with
`node tools/ci/train-replay.mjs fetch --since 2026-12-10T19:00Z --save artifacts/train-replay/window-2026-12-17.json`,
then `stats --from <file>` or `replay --from <file>`.

## Wiring (attended follow-up)

The tested `merge-train.mjs` patch is in #13308 comment 7818159453. It makes `TRAIN_MAX` 8 → 20 the ceiling, adds
`carShape` (paths and lines against the fold base) and calls `packTrain` in `planTrain` when the fold is not
bisecting. Re-tested 2026-12-17 on PR #13329's head with the refit constants: `node --test
tests/unit/merge-train*.test.mjs` = 204 pass, 0 fail. Still not written: stack depth (`STACK_MAX` /
`STACK_BUDGET_MS` → `stackPlan`) and the eject trigger in `land.yml` (`ejectRebuild` after SUSPECT PROBES name one
car).
