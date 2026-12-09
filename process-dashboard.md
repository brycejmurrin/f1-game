# Process dashboard

Generated 2026-12-09T04:56Z. ci.yml runs in the window: 60 (2026-12-07T21:02Z → 2026-12-09T04:53Z).
Job percentiles use runs that finished success or failure. Cancelled jobs are counted and left out of the percentile. A family row is the slowest matrix cell of that family in each run; a bare rollup counts only when no cell ran. Tier walls are workflow updated_at minus run_started_at (queue plus jobs). A run that only printed the draft-skip notice is in neither tier.

## Jobs

| Job | n | p50 | p90 | max | fail | cancelled |
|---|---:|---:|---:|---:|---:|---:|
| CI | 35 | 0.1 min | 0.2 min | 0.3 min | 0 | 0 |
| CI (draft fast tier) | 24 | 0.1 min | 0.1 min | 0.2 min | 0 | 0 |
| Driving model (characterization traces) | 8 | 0.6 min | 0.9 min | 0.9 min | 0 | 0 |
| Emulated VR (IWER / xr-emulated) | 3 | 2.6 min | 2.8 min | 2.8 min | 0 | 0 |
| Parts option-resolution census | 60 | 0.3 min | 0.8 min | 1.2 min | 0 | 0 |
| Per-circuit geometry sweeps | 53 | 0.1 min | 0.1 min | 0.1 min | 0 | 0 |
| Per-circuit geometry sweeps (1of4) | 17 | 7.9 min | 11.3 min | 11.8 min | 0 | 0 |
| Per-circuit geometry sweeps (2of4) | 17 | 7.2 min | 10.6 min | 10.6 min | 0 | 0 |
| Per-circuit geometry sweeps (3of4) | 17 | 6.7 min | 8.6 min | 8.6 min | 0 | 0 |
| Per-circuit geometry sweeps (4of4) | 17 | 8.3 min | 8.5 min | 8.7 min | 0 | 0 |
| Plan node unit slices | 60 | 0.4 min | 0.6 min | 1.0 min | 0 | 0 |
| Pure-node unit suites (page-a) | 18 | 3.1 min | 3.5 min | 3.5 min | 0 | 0 |
| Pure-node unit suites (page-b) | 17 | 1.3 min | 1.8 min | 1.8 min | 0 | 0 |
| Pure-node unit suites (slow) | 16 | 6.0 min | 7.3 min | 8.6 min | 0 | 0 |
| Pure-node unit suites (vm-a1) | 34 | 3.0 min | 4.3 min | 5.1 min | 0 | 0 |
| Pure-node unit suites (vm-a2) | 31 | 2.0 min | 2.6 min | 3.2 min | 0 | 0 |
| Pure-node unit suites (vm-b1) | 35 | 9.2 min | 13.7 min | 19.0 min | 0 | 0 |
| Pure-node unit suites (vm-b2) | 35 | 5.0 min | 6.3 min | 8.8 min | 0 | 0 |
| Pure-node unit suites (vm-b3) | 34 | 4.8 min | 7.7 min | 11.2 min | 0 | 0 |
| Renderer specs on a real GPU (macos-latest, Metal) (1) | 6 | 11.6 min | 13.8 min | 13.8 min | 0 | 0 |
| Renderer specs on a real GPU (macos-latest, Metal) (2) | 6 | 11.6 min | 15.3 min | 15.3 min | 0 | 0 |
| Select specs for this change | 60 | 0.6 min | 0.8 min | 1.1 min | 0 | 0 |
| Selected specs (verdict) | 59 | 0.1 min | 0.2 min | 0.8 min | 0 | 1 |
| Smoke (page boots, __apex responds) (1) | 35 | 3.0 min | 4.3 min | 4.6 min | 0 | 0 |
| Staged build boots (minified _site, as Pages ships it) | 35 | 3.4 min | 4.4 min | 5.0 min | 0 | 0 |
| Structural guards | 59 | 0.1 min | 0.1 min | 0.1 min | 0 | 1 |
| Structural guards (tooling A) | 59 | 4.3 min | 8.7 min | 9.3 min | 0 | 1 |
| Structural guards (tooling B) | 35 | 0.5 min | 6.6 min | 7.3 min | 0 | 0 |
| Structural guards (tooling C) | 60 | 4.2 min | 8.2 min | 9.3 min | 0 | 0 |
| Structural guards (tooling D) | 35 | 0.4 min | 6.1 min | 6.3 min | 0 | 0 |
| Workflow and shader lints | 60 | 0.6 min | 0.7 min | 1.0 min | 0 | 0 |

## Families

| Family | n | p50 | p90 | max |
|---|---:|---:|---:|---:|
| CI | 35 | 0.1 min | 0.2 min | 0.3 min |
| CI (draft fast tier) | 24 | 0.1 min | 0.1 min | 0.2 min |
| Driving model (characterization traces) | 8 | 0.6 min | 0.9 min | 0.9 min |
| Emulated VR (IWER / xr-emulated) | 3 | 2.6 min | 2.8 min | 2.8 min |
| Parts option-resolution census | 60 | 0.3 min | 0.8 min | 1.2 min |
| Per-circuit geometry sweeps | 17 | 9.3 min | 11.3 min | 11.8 min |
| Plan node unit slices | 60 | 0.4 min | 0.6 min | 1.0 min |
| Pure-node unit suites | 36 | 9.1 min | 13.7 min | 19.0 min |
| Renderer specs on a real GPU (macos-latest, Metal) | 6 | 13.7 min | 15.3 min | 15.3 min |
| Select specs for this change | 60 | 0.6 min | 0.8 min | 1.1 min |
| Selected specs (change-aware gate) | 35 | 1.2 min | 10.6 min | 12.0 min |
| Selected specs (verdict) | 59 | 0.1 min | 0.2 min | 0.8 min |
| Smoke (page boots, __apex responds) | 35 | 3.0 min | 4.3 min | 4.6 min |
| Staged build boots (minified _site, as Pages ships it) | 35 | 3.4 min | 4.4 min | 5.0 min |
| Structural guards | 60 | 4.5 min | 8.8 min | 9.3 min |
| Workflow and shader lints | 60 | 0.6 min | 0.7 min | 1.0 min |

## Runs and deploy

- ci.yml runs: 60; cancelled 1.7%; re-gated SHAs 20 (20 extra runs).
- Fast tier (no smoke, geometry sweep, or selected-specs job ran): n=24, p50 9.7 min, p90 12.5 min.
- Full tier: n=35, p50 7.3 min, p90 20.6 min.
- Deploy push→live (successful pages.yml on claude/f1-game-project-26h3ng): n=56, p50 5.1 min, p90 10.2 min; superseded (cancelled) 1.
- DORA: deploy freq 42.2/day, lead time p50 5.1 min, change-fail 1.8%, MTTR p50 41.5 min.

## Merge path

Window 2026-12-06T04:54:21.291Z → 2026-12-09T04:54:21.291Z (72 h). Land → merge is the last `labeled: land` event to the merge; a train car's merge is its train's; a train PR's is created → merged.

| Route | n | p50 | p90 | max |
|---|---:|---:|---:|---:|
| Direct PR | 0 | n/a | n/a | n/a |
| Train car | 479 | 62.1 min | 210.6 min | 1250.2 min |
| Train PR | 112 | 21.9 min | 27 min | 89.1 min |

- Merges: 480 PRs (6.67/h) plus 112 train PRs, in 113 merge commits; 16 clock-hours with none; longest gap 385.6 min (2026-12-06T10:07Z → 2026-12-06T16:32Z).
- Red tip (newest pages.yml run code-red; publish-platform failures and cancelled runs excluded, as the `base` row): 92.6 min, 2.1% of the window, 1 interval(s): 2026-12-08T15:52Z→2026-12-08T17:25Z c9c7924f.
- land.yml: 999 started, 372 skipped, 627 ran (1.1 per merge), 37 cancelled, 123 `Land retry` dispatches (0.2 per merge).
- Trains closed: 130: 112 merged, 12 red and halved (9.2%), 6 stale, 0 unknown (red: #8829, #8901, #8902, #8910, #8911, #8912, #9181, #9295, #9316, #9354, #9364, #9612).
- Fixer PRs (`deploy:red`, D-039; not in Direct PR above): 1, land → merge p50 27.8 min, max 27.8 min.
- Car green → first board (max(land, last green ci.yml) → the first train that listed it): n 473, p50 24.3 min, p90 82.6 min, max 1239.6 min; 120 with no green read (from land).
- Latent red (merge of the commit a fixer names → the red it fixed): n 1, p50 48.5 min, max 48.5 min: #9416 names e2d5c439 (2026-12-08T15:03Z) → red 2026-12-08T15:52Z c9c7924f, 48.5 min.
- Runner minutes (sum of job run time, runs created in the window): 52485.8 min, **109.3 per merged PR** (ci.yml 49223.3 in 999 runs, 919 estimated; pages.yml 2397.1 in 114; land.yml 865.4 in 627, 430 estimated).
- ci.yml by route: direct 0 (n/a per PR), fixer 85.7, car 25396.9 (53 per car), train 23229 in 89 runs (261 per run, 48.5 per car), other 511.8 (heads not merged in the window).

### Land chain by hour (#7517 phase 0)

Gate runs are land.yml runs that started a `land-gate` job: wall is created → updated, work is the sum of their jobs' run time, queue entries are the jobs that ran.

| Hour | merges | land runs | per merge | gate runs | gate wall p50 / p90 | work p50 | queue entries | job wait p50 / p90 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 2026-12-06T05Z | 15 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-06T06Z | 5 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-06T07Z | 3 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-06T08Z | 15 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-06T09Z | 10 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-06T10Z | 3 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-06T16Z | 4 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-06T17Z | 2 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-06T18Z | 9 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-06T19Z | 3 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-06T23Z | 18 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-07T01Z | 5 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-07T02Z | 8 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-07T03Z | 2 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-07T04Z | 10 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-07T05Z | 14 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-07T06Z | 2 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-07T07Z | 15 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-07T08Z | 12 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-07T09Z | 17 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-07T10Z | 11 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-07T11Z | 4 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-07T12Z | 4 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-07T17Z | 12 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-07T18Z | 11 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-07T20Z | 6 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-07T21Z | 24 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-07T22Z | 14 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-07T23Z | 10 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-08T00Z | 20 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-08T01Z | 6 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-08T02Z | 26 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-08T03Z | 10 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-08T04Z | 16 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-08T05Z | 12 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-08T06Z | 2 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-08T07Z | 2 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-08T08Z | 21 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-08T09Z | 3 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-08T11Z | 17 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-08T12Z | 30 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-08T13Z | 5 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-08T14Z | 2 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-08T15Z | 6 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-08T17Z | 8 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-08T18Z | 14 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-08T19Z | 12 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-08T20Z | 21 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-08T21Z | 10 | 17 | 1.7 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-08T22Z | 10 | 90 | 9 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-08T23Z | 5 | 96 | 19.2 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-09T00Z | 14 | 142 | 10.1 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-09T01Z | 11 | 79 | 7.2 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-09T02Z | 13 | 85 | 6.5 | 5 | 2 min / 2.8 min | 1.8 min | 4 | 0 min / 0.1 min |
| 2026-12-09T03Z | 12 | 50 | 4.2 | 5 | 2.9 min / 4.1 min | 2.6 min | 4 | 0 min / 0.1 min |
| 2026-12-09T04Z | 16 | 68 | 4.3 | 5 | 2.6 min / 4.3 min | 2.4 min | 4 | 0 min / 0.1 min |

## Compared with 2026-09-16

Source of the earlier column: docs/notes/AGENT-PROCESS-RESEARCH-2026-09-16.md §0. The speed-up plan's item 14 aimed at ≈ 8 min median push-to-live (from ≈ 14).
The ci.yml sample is the newest 60 completed runs on every branch. The pages.yml sample is the newest 60 completed runs on the deploy branch. When those runs fall in one afternoon, deploy frequency per day is that afternoon spread over the span, not a monthly rate, and a cancelled pages run is a train the next push replaced.

| Step | 2026-09-16 | This window |
|---|---|---|
| CI node-suites | 11.3 min median (40/40 runs, one serial job) | slowest slice per run p50 9.1 min (n=36) |
| CI smoke, slowest shard | slowest shard median 7.4 min, p90 14.5 min | p50 3.0 min, p90 4.3 min (n=35) |
| CI selected, slowest shard | agent-view 22–40 min; wake-lock 18.6 min | p50 1.2 min, p90 10.6 min (n=35) |
| Full tier wall | median 14.3 min, p90 19.3 (23 runs) | p50 7.3 min, p90 20.6 min (n=35) |
| Push → live | median ≈ 14 min, p90 28–44 min; target after the speed-ups ≈ 8 min | p50 5.1 min, p90 10.2 min (n=56) |
| Same-SHA re-gate | 12 of 60 runs (20%) | 20 of 60 runs (33.3%), 20 SHAs |
| Cancelled ci.yml runs | 9 of 59 (15%) | 1.7% of 60 |

cancelled runs may hide a real failure — a killed job runs no always() step
