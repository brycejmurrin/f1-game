# Process dashboard

Generated 2026-12-06T04:59Z. ci.yml runs in the window: 60 (2026-12-03T22:20Z → 2026-12-06T04:52Z).
Job percentiles use runs that finished success or failure. Cancelled jobs are counted and left out of the percentile. A family row is the slowest matrix cell of that family in each run; a bare rollup counts only when no cell ran. Tier walls are workflow updated_at minus run_started_at (queue plus jobs). A run that only printed the draft-skip notice is in neither tier.

## Jobs

| Job | n | p50 | p90 | max | fail | cancelled |
|---|---:|---:|---:|---:|---:|---:|
| CI | 29 | 0.1 min | 0.1 min | 0.2 min | 2 | 0 |
| CI (draft fast tier) | 27 | 0.1 min | 0.2 min | 0.2 min | 2 | 0 |
| Driving model (characterization traces) | 4 | 0.6 min | 0.7 min | 0.7 min | 0 | 0 |
| Emulated VR (IWER / xr-emulated) | 8 | 2.1 min | 3.0 min | 3.0 min | 0 | 0 |
| Parts option-resolution census | 60 | 0.3 min | 0.5 min | 1.1 min | 0 | 0 |
| Per-circuit geometry sweeps | 47 | 0.1 min | 0.1 min | 0.1 min | 0 | 0 |
| Per-circuit geometry sweeps (1of4) | 17 | 6.2 min | 8.2 min | 8.3 min | 0 | 0 |
| Per-circuit geometry sweeps (2of4) | 17 | 6.0 min | 8.7 min | 8.7 min | 0 | 0 |
| Per-circuit geometry sweeps (3of4) | 17 | 9.5 min | 11.9 min | 12.1 min | 0 | 0 |
| Per-circuit geometry sweeps (4of4) | 17 | 8.6 min | 9.8 min | 9.8 min | 0 | 0 |
| Pure-node unit suites (page-a) | 21 | 3.0 min | 4.0 min | 4.1 min | 0 | 0 |
| Pure-node unit suites (page-b) | 15 | 1.2 min | 1.4 min | 1.6 min | 0 | 0 |
| Pure-node unit suites (slow) | 19 | 5.9 min | 8.7 min | 8.9 min | 0 | 0 |
| Pure-node unit suites (vm-a1) | 41 | 3.8 min | 4.3 min | 5.2 min | 0 | 0 |
| Pure-node unit suites (vm-a2) | 32 | 2.1 min | 2.4 min | 3.1 min | 1 | 0 |
| Pure-node unit suites (vm-b1) | 39 | 8.4 min | 11.0 min | 12.8 min | 1 | 4 |
| Pure-node unit suites (vm-b2) | 41 | 9.3 min | 10.2 min | 15.9 min | 1 | 3 |
| Renderer specs on a real GPU (macos-latest, Metal) (1) | 12 | 10.2 min | 11.3 min | 12.7 min | 0 | 0 |
| Renderer specs on a real GPU (macos-latest, Metal) (2) | 12 | 12.0 min | 13.2 min | 14.2 min | 0 | 0 |
| Select specs for this change | 60 | 0.5 min | 0.7 min | 1.3 min | 0 | 0 |
| Selected specs (verdict) | 59 | 0.1 min | 0.2 min | 0.3 min | 3 | 1 |
| Smoke (page boots, __apex responds) (1) | 30 | 3.0 min | 3.9 min | 4.1 min | 0 | 0 |
| Staged build boots (minified _site, as Pages ships it) | 30 | 3.6 min | 4.6 min | 4.9 min | 0 | 0 |
| Structural guards | 59 | 0.1 min | 0.1 min | 0.1 min | 3 | 1 |
| Structural guards (tooling A) | 59 | 4.6 min | 8.9 min | 9.4 min | 2 | 1 |
| Structural guards (tooling B) | 30 | 0.4 min | 7.0 min | 7.4 min | 0 | 0 |
| Structural guards (tooling C) | 60 | 4.2 min | 8.0 min | 8.4 min | 2 | 0 |
| Structural guards (tooling D) | 30 | 0.4 min | 4.4 min | 5.5 min | 0 | 0 |
| Workflow and shader lints | 60 | 0.5 min | 0.6 min | 0.7 min | 0 | 0 |

## Families

| Family | n | p50 | p90 | max |
|---|---:|---:|---:|---:|
| CI | 29 | 0.1 min | 0.1 min | 0.2 min |
| CI (draft fast tier) | 27 | 0.1 min | 0.2 min | 0.2 min |
| Driving model (characterization traces) | 4 | 0.6 min | 0.7 min | 0.7 min |
| Emulated VR (IWER / xr-emulated) | 8 | 2.1 min | 3.0 min | 3.0 min |
| Parts option-resolution census | 60 | 0.3 min | 0.5 min | 1.1 min |
| Per-circuit geometry sweeps | 17 | 9.6 min | 11.9 min | 12.1 min |
| Pure-node unit suites | 48 | 8.6 min | 11.4 min | 15.9 min |
| Renderer specs on a real GPU (macos-latest, Metal) | 12 | 12.0 min | 13.2 min | 14.2 min |
| Select specs for this change | 60 | 0.5 min | 0.7 min | 1.3 min |
| Selected specs (change-aware gate) | 7 | 1.4 min | 10.8 min | 10.8 min |
| Selected specs (verdict) | 59 | 0.1 min | 0.2 min | 0.3 min |
| Smoke (page boots, __apex responds) | 30 | 3.0 min | 3.9 min | 4.1 min |
| Staged build boots (minified _site, as Pages ships it) | 30 | 3.6 min | 4.6 min | 4.9 min |
| Structural guards | 60 | 4.4 min | 8.8 min | 9.4 min |
| Workflow and shader lints | 60 | 0.5 min | 0.6 min | 0.7 min |

## Runs and deploy

- ci.yml runs: 60; cancelled 6.7%; re-gated SHAs 18 (18 extra runs).
- Fast tier (no smoke, geometry sweep, or selected-specs job ran): n=27, p50 11.2 min, p90 12.4 min.
- Full tier: n=29, p50 12.9 min, p90 18.8 min.
- Deploy push→live (successful pages.yml on claude/f1-game-project-26h3ng): n=59, p50 5.1 min, p90 13.5 min; superseded (cancelled) 1.
- DORA: deploy freq 26/day, lead time p50 5.1 min, change-fail 0%, MTTR p50 n/a.

## Merge path

Window 2026-12-03T04:53:21.507Z → 2026-12-06T04:53:21.507Z (72 h). Land → merge is the last `labeled: land` event to the merge; a train car's merge is its train's; a train PR's is created → merged.

| Route | n | p50 | p90 | max |
|---|---:|---:|---:|---:|
| Direct PR | 0 | n/a | n/a | n/a |
| Train car | 321 | 94.7 min | 479.6 min | 1188.1 min |
| Train PR | 84 | 23.1 min | 35.5 min | 52.7 min |

- Merges: 322 PRs (4.47/h) plus 84 train PRs, in 85 merge commits; 25 clock-hours with none; longest gap 615.7 min (2026-12-05T12:01Z → 2026-12-05T22:17Z).
- Red tip (newest pages.yml run code-red; publish-platform failures and cancelled runs excluded, as the `base` row): 0 min, 0% of the window, 0 interval(s).
- land.yml: 996 started, 388 skipped, 608 ran (1.5 per merge), 35 cancelled, 77 `Land retry` dispatches (0.2 per merge).
- Trains closed: 110: 84 merged, 15 red and halved (13.6%), 11 stale, 0 unknown (red: #8321, #8323, #8403, #8408, #8476, #8484, #8601, #8629, #8630, #8631, #8707, #8710, #8750, #8752, #8825).
- Car green → first board (max(land, last green ci.yml) → the first train that listed it): n 310, p50 26.7 min, p90 168 min, max 726.4 min; 26 with no green read (from land).
- Latent red (merge of the commit a fixer names → the red it fixed): none measured.
- Runner minutes (sum of job run time, runs created in the window): 54803.1 min, **170.2 per merged PR** (ci.yml 52462 in 999 runs, 919 estimated; pages.yml 1860.4 in 83; land.yml 480.7 in 608, 426 estimated).
- ci.yml by route: direct 63.4 (63.4 per PR), fixer 0, car 26457.7 (82.4 per car), train 24069.1 in 104 runs (231.4 per run, 75 per car), other 1871.8 (heads not merged in the window).

### Land chain by hour (#7517 phase 0)

Gate runs are land.yml runs that started a `land-gate` job: wall is created → updated, work is the sum of their jobs' run time, queue entries are the jobs that ran.

| Hour | merges | land runs | per merge | gate runs | gate wall p50 / p90 | work p50 | queue entries | job wait p50 / p90 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 2026-12-03T06Z | 9 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-03T07Z | 5 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-03T08Z | 11 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-03T09Z | 9 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-03T10Z | 8 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-03T11Z | 21 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-03T13Z | 8 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-03T14Z | 2 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-03T15Z | 3 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-03T17Z | 5 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-03T18Z | 9 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-03T19Z | 12 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-03T20Z | 11 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-03T21Z | 6 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-03T22Z | 3 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-03T23Z | 11 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-04T00Z | 15 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-04T01Z | 13 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-04T02Z | 10 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-04T03Z | 8 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-04T04Z | 8 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-04T05Z | 15 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-04T06Z | 15 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-04T07Z | 5 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-04T08Z | 9 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-04T10Z | 3 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-04T15Z | 19 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-04T18Z | 5 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-04T19Z | 28 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-04T20Z | 9 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-04T21Z | 12 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-04T23Z | 9 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-05T00Z | 4 | 12 | 3 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-05T01Z | 14 | 30 | 2.1 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-05T02Z | 7 | 52 | 7.4 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-05T03Z | 5 | 18 | 3.6 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-05T04Z | 2 | 13 | 6.5 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-05T05Z | 0 | 6 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-05T06Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-05T07Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-05T08Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-05T09Z | 0 | 8 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-05T10Z | 2 | 16 | 8 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-05T11Z | 4 | 19 | 4.8 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-05T12Z | 2 | 4 | 2 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-05T13Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-05T14Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-05T15Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-05T16Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-05T17Z | 0 | 3 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-05T18Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-05T19Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-05T20Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-05T21Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-05T22Z | 2 | 20 | 10 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-05T23Z | 6 | 66 | 11 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-06T00Z | 10 | 45 | 4.5 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-06T01Z | 6 | 49 | 8.2 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-06T02Z | 5 | 81 | 16.2 | 2 | 0 min / 3.1 min | 0 min | 4 | 0 min / 0.1 min |
| 2026-12-06T03Z | 19 | 87 | 4.6 | 4 | 3.2 min / 5.5 min | 3 min | 4 | 0 min / 0.1 min |
| 2026-12-06T04Z | 2 | 57 | 28.5 | 3 | 0.1 min / 4.4 min | 0 min | 5 | 0 min / 0.2 min |

## Compared with 2026-09-16

Source of the earlier column: docs/notes/AGENT-PROCESS-RESEARCH-2026-09-16.md §0. The speed-up plan's item 14 aimed at ≈ 8 min median push-to-live (from ≈ 14).
The ci.yml sample is the newest 60 completed runs on every branch. The pages.yml sample is the newest 60 completed runs on the deploy branch. When those runs fall in one afternoon, deploy frequency per day is that afternoon spread over the span, not a monthly rate, and a cancelled pages run is a train the next push replaced.

| Step | 2026-09-16 | This window |
|---|---|---|
| CI node-suites | 11.3 min median (40/40 runs, one serial job) | slowest slice per run p50 8.6 min (n=48) |
| CI smoke, slowest shard | slowest shard median 7.4 min, p90 14.5 min | p50 3.0 min, p90 3.9 min (n=30) |
| CI selected, slowest shard | agent-view 22–40 min; wake-lock 18.6 min | p50 1.4 min, p90 10.8 min (n=7) |
| Full tier wall | median 14.3 min, p90 19.3 (23 runs) | p50 12.9 min, p90 18.8 min (n=29) |
| Push → live | median ≈ 14 min, p90 28–44 min; target after the speed-ups ≈ 8 min | p50 5.1 min, p90 13.5 min (n=59) |
| Same-SHA re-gate | 12 of 60 runs (20%) | 18 of 60 runs (30%), 18 SHAs |
| Cancelled ci.yml runs | 9 of 59 (15%) | 6.7% of 60 |

cancelled runs may hide a real failure — a killed job runs no always() step
