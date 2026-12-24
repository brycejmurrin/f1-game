# Process dashboard

Generated 2026-12-24T04:54Z. ci.yml runs in the window: 60 (2026-12-21T08:07Z → 2026-12-24T04:44Z).
Job percentiles use runs that finished success or failure. Cancelled jobs are counted and left out of the percentile. A family row is the slowest matrix cell of that family in each run; a bare rollup counts only when no cell ran. Tier walls are workflow updated_at minus run_started_at (queue plus jobs). A run that only printed the draft-skip notice is in neither tier.

## Jobs

| Job | n | p50 | p90 | max | fail | cancelled |
|---|---:|---:|---:|---:|---:|---:|
| CI | 28 | 0.1 min | 0.2 min | 0.2 min | 1 | 0 |
| CI (draft fast tier) | 25 | 0.1 min | 0.1 min | 0.2 min | 0 | 0 |
| Driving model (characterization traces) | 5 | 0.8 min | 0.8 min | 0.8 min | 0 | 2 |
| Parts option-resolution census | 59 | 0.4 min | 1.1 min | 1.3 min | 0 | 1 |
| Per-circuit geometry sweeps | 54 | 0.1 min | 0.1 min | 0.1 min | 0 | 2 |
| Per-circuit geometry sweeps (1of4) | 5 | 0.5 min | 5.2 min | 5.2 min | 0 | 1 |
| Per-circuit geometry sweeps (2of4) | 5 | 0.5 min | 7.5 min | 7.5 min | 0 | 1 |
| Per-circuit geometry sweeps (3of4) | 5 | 0.5 min | 10.8 min | 10.8 min | 0 | 1 |
| Per-circuit geometry sweeps (4of4) | 5 | 1.5 min | 9.2 min | 9.2 min | 0 | 1 |
| Plan node unit slices | 59 | 0.5 min | 0.6 min | 0.8 min | 0 | 1 |
| Pure-node unit suites (page-a) | 11 | 3.0 min | 3.6 min | 4.0 min | 0 | 0 |
| Pure-node unit suites (page-b) | 9 | 1.2 min | 1.8 min | 1.8 min | 0 | 0 |
| Pure-node unit suites (slow) | 11 | 6.0 min | 9.1 min | 9.2 min | 0 | 0 |
| Pure-node unit suites (vm-a1) | 51 | 4.3 min | 5.7 min | 7.3 min | 0 | 2 |
| Pure-node unit suites (vm-a2) | 51 | 1.4 min | 2.5 min | 3.4 min | 0 | 1 |
| Pure-node unit suites (vm-b1) | 46 | 5.5 min | 7.2 min | 10.4 min | 0 | 2 |
| Pure-node unit suites (vm-b2) | 47 | 7.1 min | 8.4 min | 11.8 min | 0 | 4 |
| Pure-node unit suites (vm-b3) | 46 | 6.6 min | 8.6 min | 12.9 min | 0 | 2 |
| Renderer specs on a real GPU (macos-latest, Metal) (1) | 3 | 11.3 min | 11.5 min | 11.5 min | 0 | 0 |
| Renderer specs on a real GPU (macos-latest, Metal) (2) | 3 | 11.6 min | 12.4 min | 12.4 min | 0 | 0 |
| Select specs for this change | 59 | 0.6 min | 0.8 min | 1.2 min | 0 | 1 |
| Selected specs (verdict) | 54 | 0.1 min | 0.2 min | 0.3 min | 1 | 6 |
| Smoke (page boots, __apex responds) (1) | 12 | 2.6 min | 3.1 min | 3.3 min | 0 | 1 |
| Staged build boots (minified _site, as Pages ships it) | 12 | 3.1 min | 3.8 min | 3.9 min | 0 | 2 |
| Structural guards | 55 | 0.1 min | 0.1 min | 0.1 min | 0 | 5 |
| Structural guards (tooling A) | 55 | 3.6 min | 9.2 min | 10.8 min | 0 | 5 |
| Structural guards (tooling B) | 28 | 0.5 min | 6.0 min | 7.8 min | 0 | 1 |
| Structural guards (tooling C) | 55 | 4.0 min | 10.4 min | 10.9 min | 0 | 5 |
| Structural guards (tooling D) | 28 | 0.5 min | 6.8 min | 9.1 min | 0 | 1 |
| Workflow and shader lints | 60 | 0.5 min | 0.7 min | 0.8 min | 0 | 0 |
| ci-freeze | 60 | 0.1 min | 0.2 min | 0.3 min | 0 | 0 |

## Families

| Family | n | p50 | p90 | max |
|---|---:|---:|---:|---:|
| CI | 28 | 0.1 min | 0.2 min | 0.2 min |
| CI (draft fast tier) | 25 | 0.1 min | 0.1 min | 0.2 min |
| Driving model (characterization traces) | 5 | 0.8 min | 0.8 min | 0.8 min |
| Parts option-resolution census | 59 | 0.4 min | 1.1 min | 1.3 min |
| Per-circuit geometry sweeps | 5 | 1.5 min | 10.8 min | 10.8 min |
| Plan node unit slices | 59 | 0.5 min | 0.6 min | 0.8 min |
| Pure-node unit suites | 55 | 7.1 min | 8.6 min | 12.9 min |
| Renderer specs on a real GPU (macos-latest, Metal) | 3 | 11.6 min | 12.4 min | 12.4 min |
| Select specs for this change | 59 | 0.6 min | 0.8 min | 1.2 min |
| Selected specs (change-aware gate) | 28 | 1.4 min | 10.0 min | 11.3 min |
| Selected specs (verdict) | 54 | 0.1 min | 0.2 min | 0.3 min |
| Smoke (page boots, __apex responds) | 12 | 2.6 min | 3.1 min | 3.3 min |
| Staged build boots (minified _site, as Pages ships it) | 12 | 3.1 min | 3.8 min | 3.9 min |
| Structural guards | 55 | 4.0 min | 10.4 min | 10.9 min |
| Workflow and shader lints | 60 | 0.5 min | 0.7 min | 0.8 min |
| ci-freeze | 60 | 0.1 min | 0.2 min | 0.3 min |

## Runs and deploy

- ci.yml runs: 60; cancelled 11.7%; re-gated SHAs 22 (22 extra runs).
- Fast tier (no smoke, geometry sweep, or selected-specs job ran): n=25, p50 12.2 min, p90 15.6 min.
- Full tier: n=28, p50 7.4 min, p90 20.1 min.
- Deploy push→live (successful pages.yml on claude/f1-game-project-26h3ng): n=60, p50 7.8 min, p90 10.9 min; superseded (cancelled) 0.
- DORA: deploy freq 21/day, lead time p50 7.8 min, change-fail 0%, MTTR p50 n/a.

## Merge path

Window 2026-12-21T04:52:31.544Z → 2026-12-24T04:52:31.544Z (72 h). Land → merge is the last `labeled: land` event to the merge; a train car's merge is its train's; a train PR's is created → merged.

| Route | n | p50 | p90 | max |
|---|---:|---:|---:|---:|
| Direct PR | 1 | 76.4 min | 76.4 min | 76.4 min |
| Train car | 169 | 51.2 min | 134.4 min | 222.4 min |
| Train PR | 62 | 22.4 min | 31.9 min | 36.6 min |

- Merges: 170 PRs (2.36/h) plus 62 train PRs, in 63 merge commits; 33 clock-hours with none; longest gap 634.6 min (2026-12-21T10:34Z → 2026-12-21T21:09Z).
- Red tip (newest pages.yml run code-red; publish-platform failures and cancelled runs excluded, as the `base` row): 0 min, 0% of the window, 0 interval(s).
- land.yml: 3090 started, 1559 skipped, 1531 ran (6.6 per merge), 69 cancelled, 74 `Land retry` dispatches (0.3 per merge).
- Trains closed: 76: 62 merged, 12 red and halved (15.8%), 2 stale, 0 unknown (red: #14231, #14272, #14279, #14280, #14298, #14314, #14343, #14349, #14354, #14365, #14413, #14636).
- Car green → first board (max(land, last green ci.yml) → the first train that listed it): n 164, p50 13.3 min, p90 31.3 min, max 110.9 min.
- Latent red (merge of the commit a fixer names → the red it fixed): none measured.
- Runner minutes (sum of job run time, runs created in the window): 31912.4 min, **187.7 per merged PR** (ci.yml 29818.8 in 511 runs, 431 estimated; pages.yml 503.5 in 64; land.yml 1590.1 in 1531, 1334 estimated).
- ci.yml by route: direct 29.9 (29.9 per PR), fixer 0, car 12181 (72.1 per car), train 16839.9 in 77 runs (218.7 per run, 99.6 per car), other 768 (heads not merged in the window).

### Land chain by hour (#7517 phase 0)

Gate runs are land.yml runs that started a `land-gate` job: wall is created → updated, work is the sum of their jobs' run time, queue entries are the jobs that ran.

| Hour | merges | land runs | per merge | gate runs | gate wall p50 / p90 | work p50 | queue entries | job wait p50 / p90 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 2026-12-21T04Z | 0 | 5 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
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
| 2026-12-22T00Z | 9 | 41 | 4.6 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-22T01Z | 9 | 29 | 3.2 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-22T02Z | 19 | 57 | 3 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-22T03Z | 9 | 61 | 6.8 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-22T04Z | 13 | 33 | 2.5 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-22T05Z | 0 | 30 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-22T06Z | 5 | 19 | 3.8 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-22T07Z | 5 | 23 | 4.6 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-22T08Z | 3 | 14 | 4.7 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-22T09Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-22T10Z | 2 | 14 | 7 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-22T11Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-22T12Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-22T13Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-22T14Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-22T15Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-22T16Z | 0 | 11 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-22T17Z | 6 | 25 | 4.2 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-22T18Z | 6 | 54 | 9 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-22T19Z | 9 | 43 | 4.8 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-22T20Z | 6 | 60 | 10 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-22T21Z | 9 | 24 | 2.7 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-22T22Z | 4 | 26 | 6.5 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-22T23Z | 3 | 10 | 3.3 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-23T00Z | 4 | 33 | 8.3 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-23T01Z | 3 | 9 | 3 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-23T02Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-23T03Z | 8 | 39 | 4.9 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-23T04Z | 5 | 15 | 3 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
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
| 2026-12-24T01Z | 14 | 35 | 2.5 | 2 | 0 min / 4 min | -0.1 min | 4 | 0 min / 0.7 min |
| 2026-12-24T02Z | 4 | 40 | 10 | 3 | 0.1 min / 4.4 min | 0 min | 6 | 0 min / 0.8 min |
| 2026-12-24T03Z | 2 | 108 | 54 | 10 | 1.4 min / 4.6 min | 1.3 min | 6 | 0 min / 0.1 min |
| 2026-12-24T04Z | 21 | 36 | 1.7 | 3 | 6.8 min / 9.8 min | 3.4 min | 4 | 0.5 min / 4.1 min |

## Compared with 2026-09-16

Source of the earlier column: docs/notes/AGENT-PROCESS-RESEARCH-2026-09-16.md §0. The speed-up plan's item 14 aimed at ≈ 8 min median push-to-live (from ≈ 14).
The ci.yml sample is the newest 60 completed runs on every branch. The pages.yml sample is the newest 60 completed runs on the deploy branch. When those runs fall in one afternoon, deploy frequency per day is that afternoon spread over the span, not a monthly rate, and a cancelled pages run is a train the next push replaced.

| Step | 2026-09-16 | This window |
|---|---|---|
| CI node-suites | 11.3 min median (40/40 runs, one serial job) | slowest slice per run p50 7.1 min (n=55) |
| CI smoke, slowest shard | slowest shard median 7.4 min, p90 14.5 min | p50 2.6 min, p90 3.1 min (n=12) |
| CI selected, slowest shard | agent-view 22–40 min; wake-lock 18.6 min | p50 1.4 min, p90 10.0 min (n=28) |
| Full tier wall | median 14.3 min, p90 19.3 (23 runs) | p50 7.4 min, p90 20.1 min (n=28) |
| Push → live | median ≈ 14 min, p90 28–44 min; target after the speed-ups ≈ 8 min | p50 7.8 min, p90 10.9 min (n=60) |
| Same-SHA re-gate | 12 of 60 runs (20%) | 22 of 60 runs (36.7%), 22 SHAs |
| Cancelled ci.yml runs | 9 of 59 (15%) | 11.7% of 60 |

cancelled runs may hide a real failure — a killed job runs no always() step
