# Process dashboard

Generated 2026-12-25T04:54Z. ci.yml runs in the window: 60 (2026-12-22T20:52Z → 2026-12-24T23:54Z).
Job percentiles use runs that finished success or failure. Cancelled jobs are counted and left out of the percentile. A family row is the slowest matrix cell of that family in each run; a bare rollup counts only when no cell ran. Tier walls are workflow updated_at minus run_started_at (queue plus jobs). A run that only printed the draft-skip notice is in neither tier.

## Jobs

| Job | n | p50 | p90 | max | fail | cancelled |
|---|---:|---:|---:|---:|---:|---:|
| CI | 35 | 0.1 min | 0.2 min | 0.2 min | 0 | 0 |
| CI (draft fast tier) | 24 | 0.1 min | 0.2 min | 0.2 min | 1 | 0 |
| Driving model (characterization traces) | 8 | 0.7 min | 0.9 min | 0.9 min | 0 | 1 |
| Emulated VR (IWER / xr-emulated) | 2 | 2.0 min | 2.6 min | 2.6 min | 0 | 0 |
| Parts option-resolution census | 60 | 0.3 min | 0.4 min | 0.5 min | 0 | 0 |
| Per-circuit geometry sweeps | 56 | 0.1 min | 0.1 min | 0.1 min | 0 | 0 |
| Per-circuit geometry sweeps (1of4) | 6 | 7.2 min | 8.9 min | 8.9 min | 0 | 0 |
| Per-circuit geometry sweeps (2of4) | 6 | 5.9 min | 10.3 min | 10.3 min | 0 | 0 |
| Per-circuit geometry sweeps (3of4) | 6 | 7.2 min | 12.0 min | 12.0 min | 0 | 0 |
| Per-circuit geometry sweeps (4of4) | 6 | 5.7 min | 8.3 min | 8.3 min | 0 | 0 |
| Plan node unit slices | 59 | 0.5 min | 0.6 min | 0.7 min | 0 | 1 |
| Pure-node unit suites (page-a) | 21 | 3.0 min | 3.8 min | 4.3 min | 0 | 0 |
| Pure-node unit suites (page-b) | 13 | 1.3 min | 1.4 min | 1.7 min | 0 | 0 |
| Pure-node unit suites (slow) | 20 | 5.6 min | 8.3 min | 9.1 min | 0 | 0 |
| Pure-node unit suites (vm-a1) | 51 | 4.2 min | 6.1 min | 6.5 min | 0 | 0 |
| Pure-node unit suites (vm-a2) | 48 | 1.5 min | 2.9 min | 3.5 min | 0 | 0 |
| Pure-node unit suites (vm-b1) | 48 | 6.4 min | 8.2 min | 10.9 min | 0 | 0 |
| Pure-node unit suites (vm-b2) | 51 | 9.6 min | 12.3 min | 15.7 min | 1 | 0 |
| Pure-node unit suites (vm-b3) | 48 | 8.1 min | 11.2 min | 14.4 min | 0 | 0 |
| Real WebRTC handshake (rtc:e2e) | 6 | 1.6 min | 1.9 min | 1.9 min | 0 | 0 |
| Renderer specs on a real GPU (macos-latest, Metal) (1) | 3 | 10.8 min | 11.8 min | 11.8 min | 0 | 0 |
| Renderer specs on a real GPU (macos-latest, Metal) (2) | 3 | 12.4 min | 12.5 min | 12.5 min | 0 | 0 |
| Select specs for this change | 60 | 0.6 min | 0.8 min | 1.0 min | 0 | 0 |
| Selected specs (verdict) | 59 | 0.1 min | 0.2 min | 0.3 min | 0 | 1 |
| Smoke (page boots, __apex responds) (1) | 27 | 2.7 min | 3.3 min | 3.4 min | 0 | 0 |
| Staged build boots (minified _site, as Pages ships it) | 27 | 3.0 min | 3.4 min | 3.9 min | 0 | 0 |
| Structural guards | 60 | 0.1 min | 0.1 min | 0.1 min | 1 | 0 |
| Structural guards (tooling A) | 60 | 4.1 min | 7.8 min | 10.8 min | 0 | 0 |
| Structural guards (tooling B) | 35 | 2.3 min | 6.9 min | 8.1 min | 0 | 0 |
| Structural guards (tooling C) | 60 | 4.6 min | 7.9 min | 11.0 min | 1 | 0 |
| Structural guards (tooling D) | 35 | 3.1 min | 7.8 min | 9.4 min | 0 | 0 |
| Workflow and shader lints | 60 | 0.5 min | 0.7 min | 0.7 min | 0 | 0 |
| ci-freeze | 60 | 0.1 min | 0.2 min | 0.3 min | 0 | 0 |

## Families

| Family | n | p50 | p90 | max |
|---|---:|---:|---:|---:|
| CI | 35 | 0.1 min | 0.2 min | 0.2 min |
| CI (draft fast tier) | 24 | 0.1 min | 0.2 min | 0.2 min |
| Driving model (characterization traces) | 8 | 0.7 min | 0.9 min | 0.9 min |
| Emulated VR (IWER / xr-emulated) | 2 | 2.0 min | 2.6 min | 2.6 min |
| Parts option-resolution census | 60 | 0.3 min | 0.4 min | 0.5 min |
| Per-circuit geometry sweeps | 6 | 10.0 min | 12.0 min | 12.0 min |
| Plan node unit slices | 59 | 0.5 min | 0.6 min | 0.7 min |
| Pure-node unit suites | 55 | 9.6 min | 14.0 min | 15.7 min |
| Real WebRTC handshake (rtc:e2e) | 6 | 1.6 min | 1.9 min | 1.9 min |
| Renderer specs on a real GPU (macos-latest, Metal) | 3 | 12.4 min | 12.5 min | 12.5 min |
| Select specs for this change | 60 | 0.6 min | 0.8 min | 1.0 min |
| Selected specs (change-aware gate) | 35 | 1.6 min | 8.7 min | 10.0 min |
| Selected specs (verdict) | 59 | 0.1 min | 0.2 min | 0.3 min |
| Smoke (page boots, __apex responds) | 27 | 2.7 min | 3.3 min | 3.4 min |
| Staged build boots (minified _site, as Pages ships it) | 27 | 3.0 min | 3.4 min | 3.9 min |
| Structural guards | 60 | 4.9 min | 9.0 min | 11.0 min |
| Workflow and shader lints | 60 | 0.5 min | 0.7 min | 0.7 min |
| ci-freeze | 60 | 0.1 min | 0.2 min | 0.3 min |

## Runs and deploy

- ci.yml runs: 60; cancelled 1.7%; re-gated SHAs 18 (18 extra runs).
- Fast tier (no smoke, geometry sweep, or selected-specs job ran): n=24, p50 14.1 min, p90 16.5 min.
- Full tier: n=35, p50 13.8 min, p90 31.6 min.
- Deploy push→live (successful pages.yml on claude/f1-game-project-26h3ng): n=60, p50 8.3 min, p90 13.2 min; superseded (cancelled) 0.
- DORA: deploy freq 28.2/day, lead time p50 8.3 min, change-fail 0%, MTTR p50 n/a.

## Merge path

Window 2026-12-22T04:52:03.904Z → 2026-12-25T04:52:03.904Z (72 h). Land → merge is the last `labeled: land` event to the merge; a train car's merge is its train's; a train PR's is created → merged.

| Route | n | p50 | p90 | max |
|---|---:|---:|---:|---:|
| Direct PR | 1 | 76.4 min | 76.4 min | 76.4 min |
| Train car | 195 | 57.3 min | 95.1 min | 152.7 min |
| Train PR | 70 | 24.7 min | 40.4 min | 46.8 min |

- Merges: 196 PRs (2.72/h) plus 70 train PRs, in 71 merge commits; 27 clock-hours with none; longest gap 418.8 min (2026-12-23T10:53Z → 2026-12-23T17:51Z).
- Red tip (newest pages.yml run code-red; publish-platform failures and cancelled runs excluded, as the `base` row): 0 min, 0% of the window, 0 interval(s).
- land.yml: 3139 started, 1582 skipped, 1557 ran (5.9 per merge), 84 cancelled, 60 `Land retry` dispatches (0.2 per merge).
- Trains closed: 73: 70 merged, 2 red and halved (2.7%), 1 stale, 0 unknown (red: #14413, #14636).
- Car green → first board (max(land, last green ci.yml) → the first train that listed it): n 194, p50 15.1 min, p90 37.2 min, max 101.8 min.
- Latent red (merge of the commit a fixer names → the red it fixed): none measured.
- Runner minutes (sum of job run time, runs created in the window): 37962.9 min, **193.7 per merged PR** (ci.yml 35174.6 in 521 runs, 441 estimated; pages.yml 551.4 in 73; land.yml 2236.9 in 1557, 1358 estimated).
- ci.yml by route: direct 34.3 (34.3 per PR), fixer 0, car 15068.7 (77.3 per car), train 19820.1 in 73 runs (271.5 per run, 101.6 per car), other 251.6 (heads not merged in the window).

### Land chain by hour (#7517 phase 0)

Gate runs are land.yml runs that started a `land-gate` job: wall is created → updated, work is the sum of their jobs' run time, queue entries are the jobs that ran.

| Hour | merges | land runs | per merge | gate runs | gate wall p50 / p90 | work p50 | queue entries | job wait p50 / p90 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 2026-12-22T04Z | 0 | 1 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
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
| 2026-12-24T18Z | 18 | 55 | 3.1 | 2 | 0 min / 8.2 min | 0 min | 4 | 0 min / 0.5 min |
| 2026-12-24T19Z | 18 | 55 | 3.1 | 7 | 2.8 min / 24.2 min | 2.5 min | 6 | 0 min / 4.5 min |
| 2026-12-24T20Z | 9 | 40 | 4.4 | 1 | 4.2 min / 4.2 min | 2.5 min | 4 | 0.2 min / 1.1 min |
| 2026-12-24T21Z | 12 | 37 | 3.1 | 4 | 4.3 min / 8.7 min | 2.6 min | 4 | 0.1 min / 1.8 min |
| 2026-12-24T22Z | 6 | 19 | 3.2 | 6 | 4.5 min / 7.4 min | 2.3 min | 4 | 0.2 min / 1.1 min |
| 2026-12-24T23Z | 4 | 14 | 3.5 | 1 | 2.2 min / 2.2 min | 1.7 min | 4 | 0.1 min / 0.1 min |
| 2026-12-25T00Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-25T01Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-25T02Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-25T03Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-25T04Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |

## Compared with 2026-09-16

Source of the earlier column: docs/notes/AGENT-PROCESS-RESEARCH-2026-09-16.md §0. The speed-up plan's item 14 aimed at ≈ 8 min median push-to-live (from ≈ 14).
The ci.yml sample is the newest 60 completed runs on every branch. The pages.yml sample is the newest 60 completed runs on the deploy branch. When those runs fall in one afternoon, deploy frequency per day is that afternoon spread over the span, not a monthly rate, and a cancelled pages run is a train the next push replaced.

| Step | 2026-09-16 | This window |
|---|---|---|
| CI node-suites | 11.3 min median (40/40 runs, one serial job) | slowest slice per run p50 9.6 min (n=55) |
| CI smoke, slowest shard | slowest shard median 7.4 min, p90 14.5 min | p50 2.7 min, p90 3.3 min (n=27) |
| CI selected, slowest shard | agent-view 22–40 min; wake-lock 18.6 min | p50 1.6 min, p90 8.7 min (n=35) |
| Full tier wall | median 14.3 min, p90 19.3 (23 runs) | p50 13.8 min, p90 31.6 min (n=35) |
| Push → live | median ≈ 14 min, p90 28–44 min; target after the speed-ups ≈ 8 min | p50 8.3 min, p90 13.2 min (n=60) |
| Same-SHA re-gate | 12 of 60 runs (20%) | 18 of 60 runs (30%), 18 SHAs |
| Cancelled ci.yml runs | 9 of 59 (15%) | 1.7% of 60 |

cancelled runs may hide a real failure — a killed job runs no always() step
