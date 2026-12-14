# Process dashboard

Generated 2026-12-14T04:59Z. ci.yml runs in the window: 60 (2026-12-12T21:58Z → 2026-12-14T04:54Z).
Job percentiles use runs that finished success or failure. Cancelled jobs are counted and left out of the percentile. A family row is the slowest matrix cell of that family in each run; a bare rollup counts only when no cell ran. Tier walls are workflow updated_at minus run_started_at (queue plus jobs). A run that only printed the draft-skip notice is in neither tier.

## Jobs

| Job | n | p50 | p90 | max | fail | cancelled |
|---|---:|---:|---:|---:|---:|---:|
| CI | 40 | 0.1 min | 0.2 min | 0.2 min | 6 | 0 |
| CI (draft fast tier) | 19 | 0.1 min | 0.2 min | 0.2 min | 0 | 0 |
| Driving model (characterization traces) | 11 | 0.8 min | 1.0 min | 1.2 min | 0 | 0 |
| Emulated VR (IWER / xr-emulated) | 13 | 2.3 min | 2.7 min | 2.7 min | 0 | 0 |
| Golden menus on a runner (nightly) | 1 | 1.6 min | 1.6 min | 1.6 min | 0 | 0 |
| Parts option-resolution census | 60 | 0.4 min | 0.6 min | 1.2 min | 0 | 0 |
| Per-circuit geometry sweeps | 48 | 0.1 min | 0.1 min | 0.1 min | 0 | 0 |
| Per-circuit geometry sweeps (1of4) | 23 | 9.7 min | 12.4 min | 12.6 min | 0 | 0 |
| Per-circuit geometry sweeps (2of4) | 23 | 7.1 min | 10.5 min | 10.6 min | 0 | 0 |
| Per-circuit geometry sweeps (3of4) | 23 | 5.8 min | 8.5 min | 8.8 min | 0 | 0 |
| Per-circuit geometry sweeps (4of4) | 23 | 5.2 min | 6.7 min | 8.3 min | 0 | 0 |
| Plan node unit slices | 60 | 0.5 min | 0.6 min | 0.7 min | 0 | 0 |
| Pure-node unit suites (page-a) | 35 | 3.1 min | 3.8 min | 4.4 min | 0 | 0 |
| Pure-node unit suites (page-b) | 27 | 1.3 min | 1.6 min | 1.7 min | 0 | 0 |
| Pure-node unit suites (slow) | 26 | 5.1 min | 8.4 min | 8.8 min | 0 | 0 |
| Pure-node unit suites (vm-a1) | 38 | 4.5 min | 5.7 min | 5.9 min | 0 | 0 |
| Pure-node unit suites (vm-a2) | 39 | 2.2 min | 3.5 min | 3.6 min | 0 | 0 |
| Pure-node unit suites (vm-b1) | 46 | 11.1 min | 19.3 min | 20.4 min | 0 | 0 |
| Pure-node unit suites (vm-b2) | 43 | 6.0 min | 9.5 min | 9.9 min | 0 | 0 |
| Pure-node unit suites (vm-b3) | 43 | 6.3 min | 11.0 min | 11.2 min | 0 | 0 |
| Renderer specs on a real GPU (macos-latest, Metal) (1) | 16 | 10.7 min | 13.3 min | 13.4 min | 0 | 1 |
| Renderer specs on a real GPU (macos-latest, Metal) (2) | 16 | 12.3 min | 13.6 min | 13.7 min | 0 | 1 |
| Select specs for this change | 60 | 0.6 min | 0.7 min | 0.9 min | 0 | 0 |
| Selected specs (verdict) | 60 | 0.1 min | 0.2 min | 0.3 min | 5 | 0 |
| Smoke (page boots, __apex responds) (1) | 41 | 2.6 min | 3.4 min | 3.7 min | 0 | 0 |
| Smoke (page boots, __apex responds) (2) | 1 | 0.5 min | 0.5 min | 0.5 min | 0 | 0 |
| Smoke (page boots, __apex responds) (3) | 1 | 0.5 min | 0.5 min | 0.5 min | 0 | 0 |
| Smoke (page boots, __apex responds) (4) | 1 | 0.5 min | 0.5 min | 0.5 min | 0 | 0 |
| Staged build boots (minified _site, as Pages ships it) | 41 | 3.0 min | 3.7 min | 4.0 min | 0 | 0 |
| Structural guards | 60 | 0.1 min | 0.1 min | 0.1 min | 1 | 0 |
| Structural guards (tooling A) | 60 | 4.1 min | 7.9 min | 10.1 min | 0 | 0 |
| Structural guards (tooling B) | 41 | 4.8 min | 6.0 min | 7.3 min | 0 | 0 |
| Structural guards (tooling C) | 60 | 4.4 min | 7.3 min | 9.6 min | 0 | 0 |
| Structural guards (tooling D) | 41 | 4.2 min | 6.5 min | 7.1 min | 1 | 0 |
| Workflow and shader lints | 60 | 0.5 min | 0.7 min | 0.7 min | 0 | 0 |

## Families

| Family | n | p50 | p90 | max |
|---|---:|---:|---:|---:|
| CI | 40 | 0.1 min | 0.2 min | 0.2 min |
| CI (draft fast tier) | 19 | 0.1 min | 0.2 min | 0.2 min |
| Driving model (characterization traces) | 11 | 0.8 min | 1.0 min | 1.2 min |
| Emulated VR (IWER / xr-emulated) | 13 | 2.3 min | 2.7 min | 2.7 min |
| Golden menus on a runner (nightly) | 1 | 1.6 min | 1.6 min | 1.6 min |
| Parts option-resolution census | 60 | 0.4 min | 0.6 min | 1.2 min |
| Per-circuit geometry sweeps | 23 | 9.7 min | 12.4 min | 12.6 min |
| Plan node unit slices | 60 | 0.5 min | 0.6 min | 0.7 min |
| Pure-node unit suites | 54 | 10.8 min | 19.0 min | 20.4 min |
| Renderer specs on a real GPU (macos-latest, Metal) | 16 | 12.9 min | 13.6 min | 13.7 min |
| Select specs for this change | 60 | 0.6 min | 0.7 min | 0.9 min |
| Selected specs (change-aware gate) | 41 | 2.3 min | 10.0 min | 13.5 min |
| Selected specs (verdict) | 60 | 0.1 min | 0.2 min | 0.3 min |
| Smoke (page boots, __apex responds) | 41 | 2.6 min | 3.4 min | 3.7 min |
| Staged build boots (minified _site, as Pages ships it) | 41 | 3.0 min | 3.7 min | 4.0 min |
| Structural guards | 60 | 4.5 min | 7.9 min | 10.1 min |
| Workflow and shader lints | 60 | 0.5 min | 0.7 min | 0.7 min |

## Runs and deploy

- ci.yml runs: 60; cancelled 1.7%; re-gated SHAs 14 (14 extra runs).
- Fast tier (no smoke, geometry sweep, or selected-specs job ran): n=19, p50 10.9 min, p90 12.7 min.
- Full tier: n=40, p50 12.4 min, p90 20.7 min.
- Deploy push→live (successful pages.yml on claude/f1-game-project-26h3ng): n=60, p50 5.2 min, p90 8.3 min; superseded (cancelled) 0.
- DORA: deploy freq 46.6/day, lead time p50 5.2 min, change-fail 0%, MTTR p50 n/a.

## Merge path

Window 2026-12-11T04:55:26.577Z → 2026-12-14T04:55:26.577Z (72 h). Land → merge is the last `labeled: land` event to the merge; a train car's merge is its train's; a train PR's is created → merged.

| Route | n | p50 | p90 | max |
|---|---:|---:|---:|---:|
| Direct PR | 0 | n/a | n/a | n/a |
| Train car | 452 | 46.6 min | 388.4 min | 1047.3 min |
| Train PR | 151 | 17.6 min | 24.3 min | 41.2 min |

- Merges: 452 PRs (6.28/h) plus 151 train PRs, in 151 merge commits; 6 clock-hours with none; longest gap 148.7 min (2026-12-13T14:32Z → 2026-12-13T17:01Z).
- Red tip (newest pages.yml run code-red; publish-platform failures and cancelled runs excluded, as the `base` row): 0 min, 0% of the window, 0 interval(s).
- land.yml: 6225 started, 2677 skipped, 3548 ran (5.9 per merge), 151 cancelled, 169 `Land retry` dispatches (0.3 per merge).
- Trains closed: 180: 151 merged, 14 red and halved (7.8%), 15 stale, 0 unknown (red: #10839, #10951, #10954, #10955, #10956, #10963, #10966, #11088, #11103, #11171, #11195, #11239, #11428, #11716).
- Car green → first board (max(land, last green ci.yml) → the first train that listed it): n 449, p50 13.5 min, p90 287.9 min, max 535.7 min.
- Latent red (merge of the commit a fixer names → the red it fixed): none measured.
- Runner minutes (sum of job run time, runs created in the window): 76739 min, **169.8 per merged PR** (ci.yml 70181.7 in 1155 runs, 1075 estimated; pages.yml 1137.7 in 153; land.yml 5419.6 in 3548, 3348 estimated).
- ci.yml by route: direct 0 (n/a per PR), fixer 0, car 38424.1 (85 per car), train 31113.8 in 180 runs (172.9 per run, 68.8 per car), other 643.8 (heads not merged in the window).

### Land chain by hour (#7517 phase 0)

Gate runs are land.yml runs that started a `land-gate` job: wall is created → updated, work is the sum of their jobs' run time, queue entries are the jobs that ran.

| Hour | merges | land runs | per merge | gate runs | gate wall p50 / p90 | work p50 | queue entries | job wait p50 / p90 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 2026-12-11T04Z | 0 | 3 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-11T05Z | 18 | 127 | 7.1 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-11T06Z | 26 | 104 | 4 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-11T07Z | 18 | 122 | 6.8 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-11T08Z | 0 | 163 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-11T09Z | 21 | 63 | 3 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-11T10Z | 9 | 13 | 1.4 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-11T11Z | 9 | 23 | 2.6 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-11T12Z | 12 | 16 | 1.3 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-11T13Z | 21 | 27 | 1.3 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-11T14Z | 2 | 40 | 20 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-11T15Z | 4 | 11 | 2.8 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-11T16Z | 3 | 34 | 11.3 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-11T17Z | 7 | 105 | 15 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-11T18Z | 27 | 149 | 5.5 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-11T19Z | 16 | 84 | 5.3 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-11T20Z | 5 | 110 | 22 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-11T21Z | 18 | 41 | 2.3 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-11T22Z | 10 | 37 | 3.7 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-11T23Z | 3 | 31 | 10.3 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-12T00Z | 4 | 25 | 6.3 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-12T01Z | 4 | 32 | 8 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-12T02Z | 2 | 18 | 9 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-12T03Z | 0 | 65 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-12T04Z | 11 | 108 | 9.8 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-12T05Z | 15 | 52 | 3.5 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-12T06Z | 3 | 28 | 9.3 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-12T07Z | 2 | 21 | 10.5 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-12T08Z | 10 | 46 | 4.6 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-12T09Z | 4 | 87 | 21.8 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-12T10Z | 14 | 65 | 4.6 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-12T11Z | 11 | 70 | 6.4 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-12T12Z | 14 | 55 | 3.9 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-12T13Z | 10 | 57 | 5.7 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-12T14Z | 8 | 51 | 6.4 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-12T15Z | 11 | 53 | 4.8 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-12T16Z | 6 | 51 | 8.5 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-12T17Z | 10 | 41 | 4.1 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-12T18Z | 8 | 47 | 5.9 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-12T19Z | 10 | 57 | 5.7 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-12T20Z | 10 | 68 | 6.8 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-12T21Z | 20 | 91 | 4.6 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-12T22Z | 11 | 92 | 8.4 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-12T23Z | 18 | 59 | 3.3 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-13T00Z | 12 | 54 | 4.5 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-13T01Z | 5 | 39 | 7.8 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-13T02Z | 12 | 61 | 5.1 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-13T03Z | 12 | 68 | 5.7 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-13T04Z | 11 | 61 | 5.5 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-13T05Z | 10 | 53 | 5.3 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-13T06Z | 12 | 58 | 4.8 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-13T07Z | 10 | 79 | 7.9 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-13T08Z | 11 | 58 | 5.3 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-13T09Z | 11 | 37 | 3.4 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-13T10Z | 10 | 26 | 2.6 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-13T11Z | 4 | 25 | 6.3 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-13T12Z | 2 | 23 | 11.5 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-13T13Z | 4 | 20 | 5 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-13T14Z | 2 | 11 | 5.5 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-13T15Z | 0 | 4 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-13T16Z | 0 | 11 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-13T17Z | 4 | 16 | 4 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-13T18Z | 2 | 22 | 11 | 3 | 0.1 min / 2 min | 0 min | 6 | 0 min / 0.1 min |
| 2026-12-13T19Z | 4 | 39 | 9.8 | 3 | 2 min / 2.1 min | 1.8 min | 4 | 0 min / 0.1 min |
| 2026-12-13T20Z | 0 | 12 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-13T21Z | 2 | 25 | 12.5 | 3 | 0 min / 2.9 min | -0.1 min | 6 | 0 min / 0.1 min |
| 2026-12-13T22Z | 4 | 16 | 4 | 1 | 2.9 min / 2.9 min | 2.7 min | 4 | 0.1 min / 0.1 min |
| 2026-12-13T23Z | 4 | 15 | 3.8 | 3 | 1.8 min / 1.8 min | 1.6 min | 4 | 0 min / 0.1 min |
| 2026-12-14T00Z | 0 | 1 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-14T01Z | 3 | 18 | 6 | 2 | 0 min / 1.9 min | -0.1 min | 4 | 0 min / 0.1 min |
| 2026-12-14T02Z | 3 | 15 | 5 | 1 | 2.2 min / 2.2 min | 2.1 min | 4 | 0 min / 0.1 min |
| 2026-12-14T03Z | 2 | 13 | 6.5 | 2 | 0 min / 2 min | -0.1 min | 4 | 0 min / 0 min |
| 2026-12-14T04Z | 2 | 26 | 13 | 2 | 0 min / 2 min | 0 min | 4 | 0 min / 0.1 min |

## Compared with 2026-09-16

Source of the earlier column: docs/notes/AGENT-PROCESS-RESEARCH-2026-09-16.md §0. The speed-up plan's item 14 aimed at ≈ 8 min median push-to-live (from ≈ 14).
The ci.yml sample is the newest 60 completed runs on every branch. The pages.yml sample is the newest 60 completed runs on the deploy branch. When those runs fall in one afternoon, deploy frequency per day is that afternoon spread over the span, not a monthly rate, and a cancelled pages run is a train the next push replaced.

| Step | 2026-09-16 | This window |
|---|---|---|
| CI node-suites | 11.3 min median (40/40 runs, one serial job) | slowest slice per run p50 10.8 min (n=54) |
| CI smoke, slowest shard | slowest shard median 7.4 min, p90 14.5 min | p50 2.6 min, p90 3.4 min (n=41) |
| CI selected, slowest shard | agent-view 22–40 min; wake-lock 18.6 min | p50 2.3 min, p90 10.0 min (n=41) |
| Full tier wall | median 14.3 min, p90 19.3 (23 runs) | p50 12.4 min, p90 20.7 min (n=40) |
| Push → live | median ≈ 14 min, p90 28–44 min; target after the speed-ups ≈ 8 min | p50 5.2 min, p90 8.3 min (n=60) |
| Same-SHA re-gate | 12 of 60 runs (20%) | 14 of 60 runs (23.3%), 14 SHAs |
| Cancelled ci.yml runs | 9 of 59 (15%) | 1.7% of 60 |

cancelled runs may hide a real failure — a killed job runs no always() step
