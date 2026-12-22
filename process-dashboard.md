# Process dashboard

Generated 2026-12-22T04:57Z. ci.yml runs in the window: 60 (2026-12-19T18:05Z → 2026-12-22T04:54Z).
Job percentiles use runs that finished success or failure. Cancelled jobs are counted and left out of the percentile. A family row is the slowest matrix cell of that family in each run; a bare rollup counts only when no cell ran. Tier walls are workflow updated_at minus run_started_at (queue plus jobs). A run that only printed the draft-skip notice is in neither tier.

## Jobs

| Job | n | p50 | p90 | max | fail | cancelled |
|---|---:|---:|---:|---:|---:|---:|
| CI | 28 | 0.1 min | 0.2 min | 0.2 min | 0 | 0 |
| CI (draft fast tier) | 28 | 0.1 min | 0.1 min | 0.2 min | 4 | 1 |
| Driving model (characterization traces) | 10 | 0.8 min | 0.9 min | 0.9 min | 0 | 0 |
| Emulated VR (IWER / xr-emulated) | 3 | 2.3 min | 2.7 min | 2.7 min | 0 | 0 |
| Parts option-resolution census | 60 | 0.4 min | 0.9 min | 1.3 min | 0 | 0 |
| Per-circuit geometry sweeps | 55 | 0.1 min | 0.1 min | 0.1 min | 0 | 1 |
| Per-circuit geometry sweeps (1of4) | 6 | 0.8 min | 9.4 min | 9.4 min | 0 | 1 |
| Per-circuit geometry sweeps (2of4) | 6 | 0.5 min | 10.0 min | 10.0 min | 0 | 1 |
| Per-circuit geometry sweeps (3of4) | 6 | 0.4 min | 10.4 min | 10.4 min | 0 | 1 |
| Per-circuit geometry sweeps (4of4) | 6 | 0.6 min | 10.2 min | 10.2 min | 0 | 1 |
| Plan node unit slices | 60 | 0.5 min | 0.7 min | 0.8 min | 0 | 0 |
| Pure-node unit suites (page-a) | 21 | 3.3 min | 3.9 min | 4.3 min | 0 | 0 |
| Pure-node unit suites (page-b) | 16 | 1.3 min | 1.7 min | 1.8 min | 0 | 0 |
| Pure-node unit suites (slow) | 22 | 5.3 min | 8.2 min | 8.8 min | 0 | 1 |
| Pure-node unit suites (vm-a1) | 45 | 3.9 min | 5.0 min | 5.5 min | 1 | 2 |
| Pure-node unit suites (vm-a2) | 46 | 1.4 min | 2.8 min | 3.6 min | 0 | 1 |
| Pure-node unit suites (vm-b1) | 43 | 5.9 min | 6.9 min | 9.5 min | 3 | 2 |
| Pure-node unit suites (vm-b2) | 43 | 6.9 min | 10.1 min | 11.7 min | 2 | 2 |
| Pure-node unit suites (vm-b3) | 43 | 6.2 min | 9.1 min | 13.0 min | 3 | 2 |
| Renderer specs on a real GPU (macos-latest, Metal) (1) | 10 | 11.4 min | 12.4 min | 12.6 min | 0 | 0 |
| Renderer specs on a real GPU (macos-latest, Metal) (2) | 10 | 12.5 min | 13.3 min | 15.6 min | 0 | 0 |
| Select specs for this change | 60 | 0.6 min | 0.8 min | 1.2 min | 0 | 0 |
| Selected specs (verdict) | 57 | 0.1 min | 0.2 min | 0.3 min | 0 | 3 |
| Smoke (page boots, __apex responds) (1) | 27 | 2.6 min | 3.0 min | 3.3 min | 0 | 0 |
| Staged build boots (minified _site, as Pages ships it) | 27 | 2.9 min | 3.8 min | 4.0 min | 0 | 0 |
| Structural guards | 57 | 0.1 min | 0.1 min | 0.1 min | 4 | 3 |
| Structural guards (tooling A) | 58 | 4.3 min | 9.3 min | 10.7 min | 3 | 2 |
| Structural guards (tooling B) | 29 | 4.9 min | 7.4 min | 7.7 min | 1 | 0 |
| Structural guards (tooling C) | 59 | 4.8 min | 10.3 min | 11.3 min | 4 | 1 |
| Structural guards (tooling D) | 28 | 5.5 min | 8.6 min | 8.9 min | 0 | 1 |
| Workflow and shader lints | 60 | 0.6 min | 0.7 min | 0.7 min | 0 | 0 |
| ci-freeze | 60 | 0.1 min | 0.2 min | 0.3 min | 0 | 0 |

## Families

| Family | n | p50 | p90 | max |
|---|---:|---:|---:|---:|
| CI | 28 | 0.1 min | 0.2 min | 0.2 min |
| CI (draft fast tier) | 28 | 0.1 min | 0.1 min | 0.2 min |
| Driving model (characterization traces) | 10 | 0.8 min | 0.9 min | 0.9 min |
| Emulated VR (IWER / xr-emulated) | 3 | 2.3 min | 2.7 min | 2.7 min |
| Parts option-resolution census | 60 | 0.4 min | 0.9 min | 1.3 min |
| Per-circuit geometry sweeps | 6 | 0.8 min | 10.4 min | 10.4 min |
| Plan node unit slices | 60 | 0.5 min | 0.7 min | 0.8 min |
| Pure-node unit suites | 48 | 7.3 min | 11.2 min | 13.0 min |
| Renderer specs on a real GPU (macos-latest, Metal) | 10 | 12.5 min | 13.3 min | 15.6 min |
| Select specs for this change | 60 | 0.6 min | 0.8 min | 1.2 min |
| Selected specs (change-aware gate) | 29 | 2.0 min | 9.2 min | 9.9 min |
| Selected specs (verdict) | 57 | 0.1 min | 0.2 min | 0.3 min |
| Smoke (page boots, __apex responds) | 27 | 2.6 min | 3.0 min | 3.3 min |
| Staged build boots (minified _site, as Pages ships it) | 27 | 2.9 min | 3.8 min | 4.0 min |
| Structural guards | 59 | 5.3 min | 10.4 min | 11.3 min |
| Workflow and shader lints | 60 | 0.6 min | 0.7 min | 0.7 min |
| ci-freeze | 60 | 0.1 min | 0.2 min | 0.3 min |

## Runs and deploy

- ci.yml runs: 60; cancelled 6.7%; re-gated SHAs 17 (17 extra runs).
- Fast tier (no smoke, geometry sweep, or selected-specs job ran): n=28, p50 10.7 min, p90 14.0 min.
- Full tier: n=28, p50 12.7 min, p90 21.4 min.
- Deploy push→live (successful pages.yml on claude/f1-game-project-26h3ng): n=60, p50 6.3 min, p90 9.2 min; superseded (cancelled) 0.
- DORA: deploy freq 24.5/day, lead time p50 6.3 min, change-fail 0%, MTTR p50 n/a.

## Merge path

Window 2026-12-19T04:54:57.727Z → 2026-12-22T04:54:57.727Z (72 h). Land → merge is the last `labeled: land` event to the merge; a train car's merge is its train's; a train PR's is created → merged.

| Route | n | p50 | p90 | max |
|---|---:|---:|---:|---:|
| Direct PR | 0 | n/a | n/a | n/a |
| Train car | 255 | 104 min | 498.1 min | 1960 min |
| Train PR | 79 | 20.3 min | 26.6 min | 32.5 min |

- Merges: 256 PRs (3.56/h) plus 79 train PRs, in 80 merge commits; 29 clock-hours with none; longest gap 634.6 min (2026-12-21T10:34Z → 2026-12-21T21:09Z).
- Red tip (newest pages.yml run code-red; publish-platform failures and cancelled runs excluded, as the `base` row): 0 min, 0% of the window, 0 interval(s).
- land.yml: 4722 started, 2176 skipped, 2546 ran (7.6 per merge), 117 cancelled, 132 `Land retry` dispatches (0.4 per merge).
- Trains closed: 126: 79 merged, 40 red and halved (31.7%), 7 stale, 0 unknown (red: #13851, #13853, #13855, #13857, #13880, #13947, #13949, #13951, #13956, #13959, #13961, #13984, #13986, #14045, #14054, #14057, #14058, #14059, #14072, #14081, #14095, #14101, #14103, #14121, #14146, #14197, #14198, #14206, #14207, #14225, #14231, #14272, #14279, #14280, #14298, #14314, #14343, #14349, #14354, #14365).
- Fixer PRs (`deploy:red`, D-039; not in Direct PR above): 1, land → merge p50 77.9 min, max 77.9 min.
- Car green → first board (max(land, last green ci.yml) → the first train that listed it): n 241, p50 21.8 min, p90 119.9 min, max 743.1 min.
- Latent red (merge of the commit a fixer names → the red it fixed): none measured.
- Runner minutes (sum of job run time, runs created in the window): 56595.5 min, **221.1 per merged PR** (ci.yml 51961.5 in 805 runs, 725 estimated; pages.yml 468.6 in 83; land.yml 4165.4 in 2546, 2349 estimated).
- ci.yml by route: direct 0 (n/a per PR), fixer 65.8, car 21657.1 (84.9 per car), train 29605.5 in 125 runs (236.8 per run, 116.1 per car), other 633.2 (heads not merged in the window).

### Land chain by hour (#7517 phase 0)

Gate runs are land.yml runs that started a `land-gate` job: wall is created → updated, work is the sum of their jobs' run time, queue entries are the jobs that ran.

| Hour | merges | land runs | per merge | gate runs | gate wall p50 / p90 | work p50 | queue entries | job wait p50 / p90 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 2026-12-19T05Z | 3 | 49 | 16.3 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-19T06Z | 3 | 23 | 7.7 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-19T07Z | 13 | 82 | 6.3 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-19T08Z | 18 | 102 | 5.7 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-19T09Z | 13 | 41 | 3.2 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-19T10Z | 14 | 54 | 3.9 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-19T11Z | 9 | 62 | 6.9 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-19T12Z | 10 | 87 | 8.7 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-19T13Z | 4 | 69 | 17.3 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-19T14Z | 6 | 29 | 4.8 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-19T15Z | 0 | 34 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-19T16Z | 3 | 32 | 10.7 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-19T17Z | 0 | 19 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-19T18Z | 5 | 32 | 6.4 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-19T19Z | 0 | 5 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-19T20Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-19T21Z | 10 | 37 | 3.7 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-19T22Z | 6 | 59 | 9.8 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-19T23Z | 8 | 32 | 4 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-20T00Z | 2 | 13 | 6.5 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-20T01Z | 0 | 15 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-20T02Z | 3 | 28 | 9.3 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-20T03Z | 5 | 142 | 28.4 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-20T04Z | 0 | 61 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-20T05Z | 0 | 19 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-20T06Z | 4 | 66 | 16.5 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-20T07Z | 0 | 21 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-20T08Z | 18 | 39 | 2.2 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-20T09Z | 8 | 77 | 9.6 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-20T10Z | 8 | 35 | 4.4 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-20T11Z | 0 | 5 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-20T12Z | 2 | 13 | 6.5 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-20T13Z | 0 | 14 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-20T14Z | 0 | 7 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-20T15Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-20T16Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-20T17Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-20T18Z | 0 | 22 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-20T19Z | 10 | 88 | 8.8 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-20T20Z | 8 | 56 | 7 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-20T21Z | 14 | 50 | 3.6 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-20T22Z | 6 | 36 | 6 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-20T23Z | 0 | 3 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-21T00Z | 0 | 84 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-21T01Z | 0 | 33 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-21T02Z | 17 | 23 | 1.4 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-21T03Z | 4 | 57 | 14.3 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-21T04Z | 6 | 28 | 4.7 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-21T05Z | 2 | 31 | 15.5 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-21T06Z | 6 | 44 | 7.3 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-21T07Z | 3 | 25 | 8.3 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-21T08Z | 6 | 35 | 5.8 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-21T09Z | 3 | 6 | 2 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-21T10Z | 2 | 13 | 6.5 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-21T11Z | 0 | 3 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-21T12Z | 0 | 3 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-21T13Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-21T14Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-21T15Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-21T16Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-21T17Z | 0 | 3 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-21T18Z | 0 | 13 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-21T19Z | 0 | 3 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-21T20Z | 0 | 21 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-21T21Z | 5 | 43 | 8.6 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-21T22Z | 9 | 74 | 8.2 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-21T23Z | 0 | 109 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-22T00Z | 9 | 41 | 4.6 | 1 | 4.8 min / 4.8 min | 3.9 min | 4 | 0.2 min / 0.4 min |
| 2026-12-22T01Z | 9 | 29 | 3.2 | 8 | 4.7 min / 17.4 min | 3.7 min | 4 | 0.1 min / 1.9 min |
| 2026-12-22T02Z | 19 | 57 | 3 | 6 | 4.2 min / 9.1 min | 2.8 min | 4 | 0.1 min / 3.6 min |
| 2026-12-22T03Z | 9 | 61 | 6.8 | 4 | 5.1 min / 12.7 min | 1.9 min | 4 | 0.7 min / 2.3 min |
| 2026-12-22T04Z | 13 | 33 | 2.5 | 3 | 4 min / 7 min | 2.4 min | 4 | 0.3 min / 1.6 min |

## Compared with 2026-09-16

Source of the earlier column: docs/notes/AGENT-PROCESS-RESEARCH-2026-09-16.md §0. The speed-up plan's item 14 aimed at ≈ 8 min median push-to-live (from ≈ 14).
The ci.yml sample is the newest 60 completed runs on every branch. The pages.yml sample is the newest 60 completed runs on the deploy branch. When those runs fall in one afternoon, deploy frequency per day is that afternoon spread over the span, not a monthly rate, and a cancelled pages run is a train the next push replaced.

| Step | 2026-09-16 | This window |
|---|---|---|
| CI node-suites | 11.3 min median (40/40 runs, one serial job) | slowest slice per run p50 7.3 min (n=48) |
| CI smoke, slowest shard | slowest shard median 7.4 min, p90 14.5 min | p50 2.6 min, p90 3.0 min (n=27) |
| CI selected, slowest shard | agent-view 22–40 min; wake-lock 18.6 min | p50 2.0 min, p90 9.2 min (n=29) |
| Full tier wall | median 14.3 min, p90 19.3 (23 runs) | p50 12.7 min, p90 21.4 min (n=28) |
| Push → live | median ≈ 14 min, p90 28–44 min; target after the speed-ups ≈ 8 min | p50 6.3 min, p90 9.2 min (n=60) |
| Same-SHA re-gate | 12 of 60 runs (20%) | 17 of 60 runs (28.3%), 17 SHAs |
| Cancelled ci.yml runs | 9 of 59 (15%) | 6.7% of 60 |

cancelled runs may hide a real failure — a killed job runs no always() step
