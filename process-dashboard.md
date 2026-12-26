# Process dashboard

Generated 2026-12-26T04:54Z. ci.yml runs in the window: 60 (2026-12-24T07:36Z → 2026-12-26T04:48Z).
Job percentiles use runs that finished success or failure. Cancelled jobs are counted and left out of the percentile. A family row is the slowest matrix cell of that family in each run; a bare rollup counts only when no cell ran. Tier walls are workflow updated_at minus run_started_at (queue plus jobs). A run that only printed the draft-skip notice is in neither tier.

## Jobs

| Job | n | p50 | p90 | max | fail | cancelled |
|---|---:|---:|---:|---:|---:|---:|
| CI | 35 | 0.1 min | 0.2 min | 0.2 min | 2 | 0 |
| CI (draft fast tier) | 24 | 0.1 min | 0.1 min | 0.2 min | 0 | 0 |
| Driving model (characterization traces) | 13 | 0.7 min | 0.9 min | 0.9 min | 0 | 1 |
| Emulated VR (IWER / xr-emulated) | 3 | 2.1 min | 2.1 min | 2.1 min | 0 | 1 |
| Parts option-resolution census | 59 | 0.4 min | 1.0 min | 3.2 min | 0 | 1 |
| Per-circuit geometry sweeps | 57 | 0.1 min | 0.1 min | 0.1 min | 1 | 1 |
| Per-circuit geometry sweeps (1of4) | 5 | 6.7 min | 8.8 min | 8.8 min | 0 | 0 |
| Per-circuit geometry sweeps (2of4) | 5 | 8.9 min | 10.7 min | 10.7 min | 0 | 0 |
| Per-circuit geometry sweeps (3of4) | 5 | 9.7 min | 25.7 min | 25.7 min | 1 | 0 |
| Per-circuit geometry sweeps (4of4) | 5 | 7.3 min | 11.5 min | 11.5 min | 0 | 0 |
| Plan node unit slices | 59 | 0.5 min | 0.6 min | 0.7 min | 0 | 1 |
| Pure-node unit suites (page-a) | 22 | 3.2 min | 3.6 min | 4.3 min | 0 | 0 |
| Pure-node unit suites (page-b) | 20 | 1.3 min | 1.6 min | 1.8 min | 0 | 0 |
| Pure-node unit suites (slow) | 22 | 6.4 min | 7.3 min | 9.1 min | 0 | 0 |
| Pure-node unit suites (vm-a1) | 49 | 4.5 min | 6.2 min | 6.7 min | 0 | 0 |
| Pure-node unit suites (vm-a2) | 41 | 2.2 min | 2.6 min | 3.8 min | 0 | 0 |
| Pure-node unit suites (vm-b1) | 49 | 6.5 min | 8.6 min | 11.0 min | 0 | 0 |
| Pure-node unit suites (vm-b2) | 49 | 10.1 min | 11.0 min | 18.2 min | 0 | 0 |
| Pure-node unit suites (vm-b3) | 49 | 8.4 min | 10.1 min | 13.8 min | 0 | 0 |
| Renderer specs on a real GPU (macos-latest, Metal) (1) | 3 | 12.0 min | 12.7 min | 12.7 min | 0 | 0 |
| Renderer specs on a real GPU (macos-latest, Metal) (2) | 3 | 11.7 min | 12.8 min | 12.8 min | 0 | 0 |
| Select specs for this change | 59 | 0.6 min | 0.8 min | 1.2 min | 0 | 1 |
| Selected specs (verdict) | 59 | 0.1 min | 0.2 min | 0.3 min | 0 | 1 |
| Smoke (page boots, __apex responds) (1) | 25 | 2.6 min | 3.3 min | 3.6 min | 0 | 0 |
| Staged build boots (minified _site, as Pages ships it) | 25 | 3.0 min | 3.8 min | 5.3 min | 0 | 1 |
| Structural guards | 59 | 0.1 min | 0.1 min | 0.1 min | 1 | 1 |
| Structural guards (tooling A) | 59 | 4.5 min | 9.0 min | 11.0 min | 0 | 1 |
| Structural guards (tooling B) | 35 | 4.0 min | 7.9 min | 8.4 min | 1 | 1 |
| Structural guards (tooling C) | 59 | 4.4 min | 10.6 min | 11.5 min | 0 | 1 |
| Structural guards (tooling D) | 35 | 3.7 min | 7.5 min | 9.7 min | 0 | 1 |
| Workflow and shader lints | 59 | 0.6 min | 0.7 min | 0.9 min | 0 | 1 |
| ci-freeze | 59 | 0.1 min | 0.2 min | 0.2 min | 0 | 1 |

## Families

| Family | n | p50 | p90 | max |
|---|---:|---:|---:|---:|
| CI | 35 | 0.1 min | 0.2 min | 0.2 min |
| CI (draft fast tier) | 24 | 0.1 min | 0.1 min | 0.2 min |
| Driving model (characterization traces) | 13 | 0.7 min | 0.9 min | 0.9 min |
| Emulated VR (IWER / xr-emulated) | 3 | 2.1 min | 2.1 min | 2.1 min |
| Parts option-resolution census | 59 | 0.4 min | 1.0 min | 3.2 min |
| Per-circuit geometry sweeps | 5 | 11.5 min | 25.7 min | 25.7 min |
| Plan node unit slices | 59 | 0.5 min | 0.6 min | 0.7 min |
| Pure-node unit suites | 49 | 10.2 min | 11.8 min | 18.2 min |
| Renderer specs on a real GPU (macos-latest, Metal) | 3 | 12.7 min | 12.8 min | 12.8 min |
| Select specs for this change | 59 | 0.6 min | 0.8 min | 1.2 min |
| Selected specs (change-aware gate) | 35 | 1.6 min | 9.1 min | 11.9 min |
| Selected specs (verdict) | 59 | 0.1 min | 0.2 min | 0.3 min |
| Smoke (page boots, __apex responds) | 25 | 2.6 min | 3.3 min | 3.6 min |
| Staged build boots (minified _site, as Pages ships it) | 25 | 3.0 min | 3.8 min | 5.3 min |
| Structural guards | 59 | 4.5 min | 10.9 min | 11.5 min |
| Workflow and shader lints | 59 | 0.6 min | 0.7 min | 0.9 min |
| ci-freeze | 59 | 0.1 min | 0.2 min | 0.2 min |

## Runs and deploy

- ci.yml runs: 60; cancelled 1.7%; re-gated SHAs 14 (14 extra runs).
- Fast tier (no smoke, geometry sweep, or selected-specs job ran): n=24, p50 12.6 min, p90 16.8 min.
- Full tier: n=35, p50 13.3 min, p90 31.8 min.
- Deploy push→live (successful pages.yml on claude/f1-game-project-26h3ng): n=59, p50 8.0 min, p90 15.3 min; superseded (cancelled) 1.
- DORA: deploy freq 31.3/day, lead time p50 8.0 min, change-fail 0%, MTTR p50 n/a.

## Merge path

Window 2026-12-23T04:52:00.744Z → 2026-12-26T04:52:00.744Z (72 h). Land → merge is the last `labeled: land` event to the merge; a train car's merge is its train's; a train PR's is created → merged.

| Route | n | p50 | p90 | max |
|---|---:|---:|---:|---:|
| Direct PR | 1 | 76.4 min | 76.4 min | 76.4 min |
| Train car | 257 | 67.2 min | 143.6 min | 569.1 min |
| Train PR | 79 | 27.1 min | 42.8 min | 50.1 min |

- Merges: 258 PRs (3.58/h) plus 79 train PRs, in 80 merge commits; 22 clock-hours with none; longest gap 418.8 min (2026-12-23T10:53Z → 2026-12-23T17:51Z).
- Red tip (newest pages.yml run code-red; publish-platform failures and cancelled runs excluded, as the `base` row): 0 min, 0% of the window, 0 interval(s).
- land.yml: 4584 started, 2360 skipped, 2224 ran (6.6 per merge), 138 cancelled, 104 `Land retry` dispatches (0.3 per merge).
- Trains closed: 87: 79 merged, 3 red and halved (3.4%), 5 stale, 0 unknown (red: #14636, #15087, #15141).
- Car green → first board (max(land, last green ci.yml) → the first train that listed it): n 253, p50 19.9 min, p90 55.1 min, max 461.3 min.
- Latent red (merge of the commit a fixer names → the red it fixed): none measured.
- Runner minutes (sum of job run time, runs created in the window): 56869.9 min, **220.4 per merged PR** (ci.yml 52901.7 in 776 runs, 696 estimated; pages.yml 1138.5 in 82; land.yml 2829.7 in 2224, 2025 estimated).
- ci.yml by route: direct 43 (43 per PR), fixer 0, car 28881.3 (112.4 per car), train 23305.1 in 87 runs (267.9 per run, 90.7 per car), other 672.4 (heads not merged in the window).

### Land chain by hour (#7517 phase 0)

Gate runs are land.yml runs that started a `land-gate` job: wall is created → updated, work is the sum of their jobs' run time, queue entries are the jobs that ran.

| Hour | merges | land runs | per merge | gate runs | gate wall p50 / p90 | work p50 | queue entries | job wait p50 / p90 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 2026-12-23T04Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-23T05Z | 2 | 21 | 10.5 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-23T06Z | 2 | 5 | 2.5 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-23T07Z | 0 | 7 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-23T08Z | 1 | 11 | 11 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-23T09Z | 0 | 3 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-23T10Z | 2 | 10 | 5 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-23T11Z | 0 | 4 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-23T12Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-23T13Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-23T14Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-23T15Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-23T16Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-23T17Z | 2 | 10 | 5 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-23T18Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-23T19Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-23T20Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-23T21Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-23T22Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-23T23Z | 3 | 28 | 9.3 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-24T00Z | 6 | 70 | 11.7 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-24T01Z | 14 | 35 | 2.5 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-24T02Z | 4 | 40 | 10 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-24T03Z | 2 | 108 | 54 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-24T04Z | 21 | 44 | 2.1 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-24T05Z | 14 | 51 | 3.6 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-24T06Z | 11 | 55 | 5 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-24T07Z | 9 | 48 | 5.3 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-24T08Z | 6 | 24 | 4 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-24T09Z | 6 | 21 | 3.5 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-24T10Z | 2 | 19 | 9.5 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-24T11Z | 3 | 13 | 4.3 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-24T12Z | 2 | 15 | 7.5 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-24T13Z | 2 | 16 | 8 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-24T14Z | 0 | 15 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-24T15Z | 2 | 5 | 2.5 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-24T16Z | 2 | 67 | 33.5 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-24T17Z | 3 | 98 | 32.7 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-24T18Z | 18 | 55 | 3.1 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-24T19Z | 18 | 55 | 3.1 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-24T20Z | 9 | 40 | 4.4 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-24T21Z | 12 | 37 | 3.1 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-24T22Z | 6 | 19 | 3.2 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-24T23Z | 4 | 14 | 3.5 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-25T00Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-25T01Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-25T02Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-25T03Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-25T04Z | 0 | 9 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-25T05Z | 4 | 28 | 7 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-25T06Z | 7 | 68 | 9.7 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-25T07Z | 3 | 118 | 39.3 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-25T08Z | 18 | 93 | 5.2 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-25T09Z | 0 | 57 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-25T10Z | 18 | 65 | 3.6 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-25T11Z | 0 | 22 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-25T12Z | 2 | 19 | 9.5 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-25T13Z | 11 | 49 | 4.5 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-25T14Z | 5 | 18 | 3.6 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-25T15Z | 4 | 38 | 9.5 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-25T16Z | 9 | 21 | 2.3 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-25T17Z | 5 | 70 | 14 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-25T18Z | 7 | 85 | 12.1 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-25T19Z | 0 | 45 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-25T20Z | 12 | 53 | 4.4 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-25T21Z | 8 | 42 | 5.3 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-25T22Z | 3 | 48 | 16 | 1 | 0.8 min / 0.8 min | 0.7 min | 6 | 0 min / 0 min |
| 2026-12-25T23Z | 8 | 37 | 4.6 | 4 | 3.7 min / 7 min | 1.8 min | 4 | 0.3 min / 0.8 min |
| 2026-12-26T00Z | 7 | 38 | 5.4 | 2 | 0 min / 6.1 min | -0.1 min | 4 | 0 min / 1.4 min |
| 2026-12-26T01Z | 2 | 47 | 23.5 | 6 | 2.3 min / 4.3 min | 1.8 min | 4 | 0 min / 0.1 min |
| 2026-12-26T02Z | 9 | 22 | 2.4 | 1 | 8.7 min / 8.7 min | 3.2 min | 4 | 0.4 min / 3.4 min |
| 2026-12-26T03Z | 3 | 32 | 10.7 | 3 | 0 min / 2.5 min | 0 min | 6 | 0 min / 0.1 min |
| 2026-12-26T04Z | 4 | 7 | 1.8 | 1 | 2.9 min / 2.9 min | 2.4 min | 4 | 0.1 min / 0.2 min |

## Compared with 2026-09-16

Source of the earlier column: docs/notes/AGENT-PROCESS-RESEARCH-2026-09-16.md §0. The speed-up plan's item 14 aimed at ≈ 8 min median push-to-live (from ≈ 14).
The ci.yml sample is the newest 60 completed runs on every branch. The pages.yml sample is the newest 60 completed runs on the deploy branch. When those runs fall in one afternoon, deploy frequency per day is that afternoon spread over the span, not a monthly rate, and a cancelled pages run is a train the next push replaced.

| Step | 2026-09-16 | This window |
|---|---|---|
| CI node-suites | 11.3 min median (40/40 runs, one serial job) | slowest slice per run p50 10.2 min (n=49) |
| CI smoke, slowest shard | slowest shard median 7.4 min, p90 14.5 min | p50 2.6 min, p90 3.3 min (n=25) |
| CI selected, slowest shard | agent-view 22–40 min; wake-lock 18.6 min | p50 1.6 min, p90 9.1 min (n=35) |
| Full tier wall | median 14.3 min, p90 19.3 (23 runs) | p50 13.3 min, p90 31.8 min (n=35) |
| Push → live | median ≈ 14 min, p90 28–44 min; target after the speed-ups ≈ 8 min | p50 8.0 min, p90 15.3 min (n=59) |
| Same-SHA re-gate | 12 of 60 runs (20%) | 14 of 60 runs (23.3%), 14 SHAs |
| Cancelled ci.yml runs | 9 of 59 (15%) | 1.7% of 60 |

cancelled runs may hide a real failure — a killed job runs no always() step
