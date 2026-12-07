# Process dashboard

Generated 2026-12-07T04:58Z. ci.yml runs in the window: 60 (2026-12-04T21:51Z → 2026-12-07T04:44Z).
Job percentiles use runs that finished success or failure. Cancelled jobs are counted and left out of the percentile. A family row is the slowest matrix cell of that family in each run; a bare rollup counts only when no cell ran. Tier walls are workflow updated_at minus run_started_at (queue plus jobs). A run that only printed the draft-skip notice is in neither tier.

## Jobs

| Job | n | p50 | p90 | max | fail | cancelled |
|---|---:|---:|---:|---:|---:|---:|
| CI | 32 | 0.1 min | 0.2 min | 0.2 min | 2 | 0 |
| CI (draft fast tier) | 23 | 0.1 min | 0.1 min | 0.2 min | 0 | 0 |
| Driving model (characterization traces) | 5 | 0.7 min | 0.7 min | 0.7 min | 0 | 0 |
| Parts option-resolution census | 60 | 0.3 min | 0.5 min | 1.3 min | 0 | 0 |
| Per-circuit geometry sweeps | 55 | 0.1 min | 0.1 min | 0.1 min | 2 | 0 |
| Per-circuit geometry sweeps (1of4) | 16 | 5.7 min | 8.2 min | 8.3 min | 2 | 0 |
| Per-circuit geometry sweeps (2of4) | 16 | 7.6 min | 8.6 min | 8.7 min | 0 | 0 |
| Per-circuit geometry sweeps (3of4) | 16 | 9.3 min | 12.0 min | 12.1 min | 0 | 0 |
| Per-circuit geometry sweeps (4of4) | 16 | 7.6 min | 9.8 min | 9.8 min | 0 | 0 |
| Pure-node unit suites (page-a) | 25 | 1.3 min | 3.4 min | 4.0 min | 0 | 0 |
| Pure-node unit suites (page-b) | 17 | 1.2 min | 1.6 min | 1.6 min | 0 | 0 |
| Pure-node unit suites (slow) | 17 | 6.2 min | 10.2 min | 11.3 min | 0 | 0 |
| Pure-node unit suites (vm-a1) | 37 | 2.9 min | 5.0 min | 5.2 min | 0 | 2 |
| Pure-node unit suites (vm-a2) | 22 | 1.1 min | 2.8 min | 3.2 min | 0 | 0 |
| Pure-node unit suites (vm-b1) | 23 | 0.5 min | 10.9 min | 18.0 min | 0 | 2 |
| Pure-node unit suites (vm-b2) | 27 | 0.6 min | 12.9 min | 17.9 min | 0 | 3 |
| Select specs for this change | 60 | 0.5 min | 0.6 min | 0.9 min | 0 | 0 |
| Selected specs (verdict) | 56 | 0.1 min | 0.2 min | 0.3 min | 0 | 4 |
| Smoke (page boots, __apex responds) (1) | 32 | 3.1 min | 4.1 min | 4.5 min | 0 | 0 |
| Staged build boots (minified _site, as Pages ships it) | 32 | 3.3 min | 4.7 min | 4.8 min | 0 | 0 |
| Structural guards | 56 | 0.1 min | 0.1 min | 0.1 min | 0 | 4 |
| Structural guards (tooling A) | 57 | 2.8 min | 8.7 min | 9.6 min | 0 | 3 |
| Structural guards (tooling B) | 32 | 0.4 min | 5.5 min | 7.1 min | 0 | 0 |
| Structural guards (tooling C) | 57 | 2.8 min | 7.8 min | 8.9 min | 0 | 3 |
| Structural guards (tooling D) | 32 | 0.4 min | 5.8 min | 6.3 min | 0 | 0 |
| Workflow and shader lints | 60 | 0.5 min | 0.7 min | 0.8 min | 0 | 0 |

## Families

| Family | n | p50 | p90 | max |
|---|---:|---:|---:|---:|
| CI | 32 | 0.1 min | 0.2 min | 0.2 min |
| CI (draft fast tier) | 23 | 0.1 min | 0.1 min | 0.2 min |
| Driving model (characterization traces) | 5 | 0.7 min | 0.7 min | 0.7 min |
| Parts option-resolution census | 60 | 0.3 min | 0.5 min | 1.3 min |
| Per-circuit geometry sweeps | 16 | 9.4 min | 12.0 min | 12.1 min |
| Pure-node unit suites | 44 | 4.1 min | 12.9 min | 18.0 min |
| Select specs for this change | 60 | 0.5 min | 0.6 min | 0.9 min |
| Selected specs (change-aware gate) | 8 | 6.7 min | 10.7 min | 10.7 min |
| Selected specs (verdict) | 56 | 0.1 min | 0.2 min | 0.3 min |
| Smoke (page boots, __apex responds) | 32 | 3.1 min | 4.1 min | 4.5 min |
| Staged build boots (minified _site, as Pages ships it) | 32 | 3.3 min | 4.7 min | 4.8 min |
| Structural guards | 58 | 2.9 min | 8.8 min | 9.6 min |
| Workflow and shader lints | 60 | 0.5 min | 0.7 min | 0.8 min |

## Runs and deploy

- ci.yml runs: 60; cancelled 8.3%; re-gated SHAs 13 (13 extra runs).
- Fast tier (no smoke, geometry sweep, or selected-specs job ran): n=23, p50 9.3 min, p90 11.7 min.
- Full tier: n=32, p50 10.4 min, p90 16.3 min.
- Deploy push→live (successful pages.yml on claude/f1-game-project-26h3ng): n=60, p50 4.7 min, p90 6.3 min; superseded (cancelled) 0.
- DORA: deploy freq 26.2/day, lead time p50 4.7 min, change-fail 0%, MTTR p50 n/a.

## Merge path

Window 2026-12-04T04:52:47.508Z → 2026-12-07T04:52:47.508Z (72 h). Land → merge is the last `labeled: land` event to the merge; a train car's merge is its train's; a train PR's is created → merged.

| Route | n | p50 | p90 | max |
|---|---:|---:|---:|---:|
| Direct PR | 0 | n/a | n/a | n/a |
| Train car | 252 | 71.4 min | 406.9 min | 1250.2 min |
| Train PR | 79 | 20.4 min | 28.1 min | 32.8 min |

- Merges: 252 PRs (3.5/h) plus 79 train PRs, in 79 merge commits; 31 clock-hours with none; longest gap 615.7 min (2026-12-05T12:01Z → 2026-12-05T22:17Z).
- Red tip (newest pages.yml run code-red; publish-platform failures and cancelled runs excluded, as the `base` row): 0 min, 0% of the window, 0 interval(s).
- land.yml: 1000 started, 398 skipped, 602 ran (1.8 per merge), 46 cancelled, 58 `Land retry` dispatches (0.2 per merge).
- Trains closed: 104: 79 merged, 15 red and halved (14.4%), 10 stale, 0 unknown (red: #8601, #8629, #8630, #8631, #8707, #8710, #8750, #8752, #8825, #8829, #8901, #8902, #8910, #8911, #8912).
- Car green → first board (max(land, last green ci.yml) → the first train that listed it): n 241, p50 23.6 min, p90 106.1 min, max 1239.6 min.
- Latent red (merge of the commit a fixer names → the red it fixed): none measured.
- Runner minutes (sum of job run time, runs created in the window): 35727.1 min, **141.8 per merged PR** (ci.yml 34607.6 in 798 runs, 718 estimated; pages.yml 670.2 in 78; land.yml 449.3 in 602, 410 estimated).
- ci.yml by route: direct 0 (n/a per PR), fixer 0, car 16394.3 (65.1 per car), train 17076.8 in 104 runs (164.2 per run, 67.8 per car), other 1136.5 (heads not merged in the window).

### Land chain by hour (#7517 phase 0)

Gate runs are land.yml runs that started a `land-gate` job: wall is created → updated, work is the sum of their jobs' run time, queue entries are the jobs that ran.

| Hour | merges | land runs | per merge | gate runs | gate wall p50 / p90 | work p50 | queue entries | job wait p50 / p90 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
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
| 2026-12-05T00Z | 4 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-05T01Z | 14 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-05T02Z | 7 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-05T03Z | 5 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-05T04Z | 2 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-05T10Z | 2 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-05T11Z | 4 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-05T12Z | 2 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-05T22Z | 2 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-05T23Z | 6 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-06T00Z | 10 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-06T01Z | 6 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-06T02Z | 5 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-06T03Z | 19 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-06T04Z | 2 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-06T05Z | 15 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-06T06Z | 5 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-06T07Z | 3 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-06T08Z | 15 | 42 | 2.8 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-06T09Z | 10 | 56 | 5.6 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-06T10Z | 3 | 21 | 7 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-06T11Z | 0 | 8 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-06T12Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-06T13Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-06T14Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-06T15Z | 0 | 5 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-06T16Z | 4 | 12 | 3 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-06T17Z | 2 | 23 | 11.5 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-06T18Z | 9 | 53 | 5.9 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-06T19Z | 3 | 46 | 15.3 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-06T20Z | 0 | 36 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-06T21Z | 0 | 34 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-06T22Z | 0 | 22 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-06T23Z | 18 | 31 | 1.7 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-07T00Z | 0 | 18 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-07T01Z | 5 | 64 | 12.8 | 6 | 0.1 min / 3.8 min | 0 min | 5 | 0 min / 0.1 min |
| 2026-12-07T02Z | 8 | 11 | 1.4 | 3 | 3.4 min / 3.8 min | 3.2 min | 4 | 0 min / 0.1 min |
| 2026-12-07T03Z | 2 | 30 | 15 | 4 | 0.1 min / 3.8 min | 0.1 min | 4 | 0 min / 0.1 min |
| 2026-12-07T04Z | 10 | 84 | 8.4 | 5 | 0.6 min / 4.3 min | 0.5 min | 5 | 0 min / 0.1 min |

## Compared with 2026-09-16

Source of the earlier column: docs/notes/AGENT-PROCESS-RESEARCH-2026-09-16.md §0. The speed-up plan's item 14 aimed at ≈ 8 min median push-to-live (from ≈ 14).
The ci.yml sample is the newest 60 completed runs on every branch. The pages.yml sample is the newest 60 completed runs on the deploy branch. When those runs fall in one afternoon, deploy frequency per day is that afternoon spread over the span, not a monthly rate, and a cancelled pages run is a train the next push replaced.

| Step | 2026-09-16 | This window |
|---|---|---|
| CI node-suites | 11.3 min median (40/40 runs, one serial job) | slowest slice per run p50 4.1 min (n=44) |
| CI smoke, slowest shard | slowest shard median 7.4 min, p90 14.5 min | p50 3.1 min, p90 4.1 min (n=32) |
| CI selected, slowest shard | agent-view 22–40 min; wake-lock 18.6 min | p50 6.7 min, p90 10.7 min (n=8) |
| Full tier wall | median 14.3 min, p90 19.3 (23 runs) | p50 10.4 min, p90 16.3 min (n=32) |
| Push → live | median ≈ 14 min, p90 28–44 min; target after the speed-ups ≈ 8 min | p50 4.7 min, p90 6.3 min (n=60) |
| Same-SHA re-gate | 12 of 60 runs (20%) | 13 of 60 runs (21.7%), 13 SHAs |
| Cancelled ci.yml runs | 9 of 59 (15%) | 8.3% of 60 |

cancelled runs may hide a real failure — a killed job runs no always() step
