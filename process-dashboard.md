# Process dashboard

Generated 2026-12-23T04:54Z. ci.yml runs in the window: 60 (2026-12-20T20:33Z → 2026-12-23T04:32Z).
Job percentiles use runs that finished success or failure. Cancelled jobs are counted and left out of the percentile. A family row is the slowest matrix cell of that family in each run; a bare rollup counts only when no cell ran. Tier walls are workflow updated_at minus run_started_at (queue plus jobs). A run that only printed the draft-skip notice is in neither tier.

## Jobs

| Job | n | p50 | p90 | max | fail | cancelled |
|---|---:|---:|---:|---:|---:|---:|
| CI | 37 | 0.1 min | 0.1 min | 0.2 min | 0 | 0 |
| CI (draft fast tier) | 22 | 0.1 min | 0.1 min | 0.2 min | 0 | 0 |
| Driving model (characterization traces) | 13 | 0.8 min | 1.0 min | 1.0 min | 0 | 0 |
| Emulated VR (IWER / xr-emulated) | 9 | 2.3 min | 2.8 min | 2.8 min | 0 | 0 |
| Parts option-resolution census | 60 | 0.4 min | 1.0 min | 1.4 min | 0 | 0 |
| Per-circuit geometry sweeps | 54 | 0.1 min | 0.1 min | 0.1 min | 0 | 0 |
| Per-circuit geometry sweeps (1of4) | 12 | 0.6 min | 9.2 min | 9.7 min | 0 | 0 |
| Per-circuit geometry sweeps (2of4) | 12 | 0.5 min | 10.1 min | 10.2 min | 0 | 0 |
| Per-circuit geometry sweeps (3of4) | 12 | 0.6 min | 9.7 min | 10.7 min | 0 | 0 |
| Per-circuit geometry sweeps (4of4) | 12 | 0.6 min | 10.4 min | 10.7 min | 0 | 0 |
| Plan node unit slices | 60 | 0.5 min | 0.7 min | 0.8 min | 0 | 0 |
| Pure-node unit suites (page-a) | 29 | 2.6 min | 3.8 min | 4.4 min | 0 | 0 |
| Pure-node unit suites (page-b) | 18 | 1.3 min | 1.6 min | 1.7 min | 0 | 0 |
| Pure-node unit suites (slow) | 27 | 5.7 min | 7.5 min | 9.7 min | 0 | 0 |
| Pure-node unit suites (vm-a1) | 54 | 4.0 min | 5.4 min | 6.3 min | 0 | 0 |
| Pure-node unit suites (vm-a2) | 48 | 2.3 min | 2.9 min | 3.7 min | 0 | 0 |
| Pure-node unit suites (vm-b1) | 55 | 5.5 min | 6.9 min | 11.3 min | 0 | 0 |
| Pure-node unit suites (vm-b2) | 55 | 7.1 min | 8.1 min | 11.8 min | 0 | 1 |
| Pure-node unit suites (vm-b3) | 53 | 7.3 min | 8.6 min | 13.0 min | 0 | 0 |
| Real WebRTC handshake (rtc:e2e) | 7 | 1.6 min | 1.7 min | 1.7 min | 0 | 0 |
| Renderer specs on a real GPU (macos-latest, Metal) (1) | 11 | 11.9 min | 12.8 min | 13.0 min | 0 | 0 |
| Renderer specs on a real GPU (macos-latest, Metal) (2) | 11 | 12.6 min | 13.3 min | 13.8 min | 0 | 0 |
| Select specs for this change | 60 | 0.6 min | 0.8 min | 1.0 min | 0 | 0 |
| Selected specs (verdict) | 59 | 0.1 min | 0.2 min | 0.3 min | 0 | 1 |
| Smoke (page boots, __apex responds) (1) | 30 | 2.7 min | 3.3 min | 3.6 min | 0 | 0 |
| Staged build boots (minified _site, as Pages ships it) | 30 | 3.0 min | 3.6 min | 4.0 min | 0 | 0 |
| Structural guards | 59 | 0.1 min | 0.1 min | 0.2 min | 0 | 1 |
| Structural guards (tooling A) | 59 | 4.5 min | 9.1 min | 10.6 min | 0 | 1 |
| Structural guards (tooling B) | 37 | 3.3 min | 7.2 min | 8.1 min | 0 | 0 |
| Structural guards (tooling C) | 59 | 4.7 min | 10.4 min | 11.2 min | 0 | 1 |
| Structural guards (tooling D) | 37 | 3.3 min | 8.9 min | 9.3 min | 0 | 0 |
| Workflow and shader lints | 60 | 0.6 min | 0.7 min | 0.9 min | 0 | 0 |
| ci-freeze | 60 | 0.1 min | 0.2 min | 0.3 min | 0 | 0 |

## Families

| Family | n | p50 | p90 | max |
|---|---:|---:|---:|---:|
| CI | 37 | 0.1 min | 0.1 min | 0.2 min |
| CI (draft fast tier) | 22 | 0.1 min | 0.1 min | 0.2 min |
| Driving model (characterization traces) | 13 | 0.8 min | 1.0 min | 1.0 min |
| Emulated VR (IWER / xr-emulated) | 9 | 2.3 min | 2.8 min | 2.8 min |
| Parts option-resolution census | 60 | 0.4 min | 1.0 min | 1.4 min |
| Per-circuit geometry sweeps | 12 | 0.6 min | 10.7 min | 10.7 min |
| Plan node unit slices | 60 | 0.5 min | 0.7 min | 0.8 min |
| Pure-node unit suites | 60 | 7.5 min | 9.7 min | 13.0 min |
| Real WebRTC handshake (rtc:e2e) | 7 | 1.6 min | 1.7 min | 1.7 min |
| Renderer specs on a real GPU (macos-latest, Metal) | 11 | 12.6 min | 13.3 min | 13.8 min |
| Select specs for this change | 60 | 0.6 min | 0.8 min | 1.0 min |
| Selected specs (change-aware gate) | 37 | 2.1 min | 9.6 min | 11.1 min |
| Selected specs (verdict) | 59 | 0.1 min | 0.2 min | 0.3 min |
| Smoke (page boots, __apex responds) | 30 | 2.7 min | 3.3 min | 3.6 min |
| Staged build boots (minified _site, as Pages ships it) | 30 | 3.0 min | 3.6 min | 4.0 min |
| Structural guards | 59 | 5.3 min | 10.6 min | 11.2 min |
| Workflow and shader lints | 60 | 0.6 min | 0.7 min | 0.9 min |
| ci-freeze | 60 | 0.1 min | 0.2 min | 0.3 min |

## Runs and deploy

- ci.yml runs: 60; cancelled 1.7%; re-gated SHAs 18 (18 extra runs).
- Fast tier (no smoke, geometry sweep, or selected-specs job ran): n=22, p50 11.6 min, p90 14.2 min.
- Full tier: n=37, p50 11.2 min, p90 24.6 min.
- Deploy push→live (successful pages.yml on claude/f1-game-project-26h3ng): n=60, p50 7.3 min, p90 9.3 min; superseded (cancelled) 0.
- DORA: deploy freq 25.7/day, lead time p50 7.3 min, change-fail 0%, MTTR p50 n/a.

## Merge path

Window 2026-12-20T04:52:22.828Z → 2026-12-23T04:52:22.828Z (72 h). Land → merge is the last `labeled: land` event to the merge; a train car's merge is its train's; a train PR's is created → merged.

| Route | n | p50 | p90 | max |
|---|---:|---:|---:|---:|
| Direct PR | 0 | n/a | n/a | n/a |
| Train car | 209 | 64.2 min | 283.5 min | 1030.9 min |
| Train PR | 69 | 21.2 min | 29.6 min | 36 min |

- Merges: 209 PRs (2.9/h) plus 69 train PRs, in 69 merge commits; 32 clock-hours with none; longest gap 634.6 min (2026-12-21T10:34Z → 2026-12-21T21:09Z).
- Red tip (newest pages.yml run code-red; publish-platform failures and cancelled runs excluded, as the `base` row): 0 min, 0% of the window, 0 interval(s).
- land.yml: 3532 started, 1633 skipped, 1899 ran (6.8 per merge), 81 cancelled, 95 `Land retry` dispatches (0.3 per merge).
- Trains closed: 99: 69 merged, 26 red and halved (26.3%), 4 stale, 0 unknown (red: #14057, #14058, #14059, #14072, #14081, #14095, #14101, #14103, #14121, #14146, #14197, #14198, #14206, #14207, #14225, #14231, #14272, #14279, #14280, #14298, #14314, #14343, #14349, #14354, #14365, #14413).
- Car green → first board (max(land, last green ci.yml) → the first train that listed it): n 198, p50 15.6 min, p90 86.6 min, max 743.1 min.
- Latent red (merge of the commit a fixer names → the red it fixed): none measured.
- Runner minutes (sum of job run time, runs created in the window): 43811 min, **209.6 per merged PR** (ci.yml 40686.5 in 587 runs, 507 estimated; pages.yml 382.9 in 72; land.yml 2741.6 in 1899, 1700 estimated).
- ci.yml by route: direct 0 (n/a per PR), fixer 0, car 18346.4 (87.8 per car), train 22018.3 in 98 runs (224.7 per run, 105.4 per car), other 321.7 (heads not merged in the window).

### Land chain by hour (#7517 phase 0)

Gate runs are land.yml runs that started a `land-gate` job: wall is created → updated, work is the sum of their jobs' run time, queue entries are the jobs that ran.

| Hour | merges | land runs | per merge | gate runs | gate wall p50 / p90 | work p50 | queue entries | job wait p50 / p90 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 2026-12-20T04Z | 0 | 1 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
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
| 2026-12-22T20Z | 6 | 60 | 10 | 5 | 3 min / 4.5 min | 1.9 min | 6 | 0 min / 0.6 min |
| 2026-12-22T21Z | 9 | 24 | 2.7 | 4 | 7.7 min / 11.3 min | 2.2 min | 4 | 0.6 min / 2.6 min |
| 2026-12-22T22Z | 4 | 26 | 6.5 | 5 | 7 min / 10.3 min | 3.5 min | 4 | 0.2 min / 1.3 min |
| 2026-12-22T23Z | 3 | 10 | 3.3 | 2 | 2.3 min / 8.2 min | 1.8 min | 3 | 0.1 min / 0.6 min |
| 2026-12-23T00Z | 4 | 33 | 8.3 | 3 | 2.7 min / 3.1 min | 1.7 min | 4 | 0.1 min / 0.4 min |
| 2026-12-23T01Z | 3 | 9 | 3 | 1 | 5.5 min / 5.5 min | 2 min | 4 | 0.4 min / 2.1 min |
| 2026-12-23T02Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-23T03Z | 8 | 39 | 4.9 | 3 | 10.4 min / 11.2 min | 2.4 min | 5 | 0.5 min / 3.8 min |
| 2026-12-23T04Z | 5 | 13 | 2.6 | 1 | 2.8 min / 2.8 min | 2.2 min | 4 | 0.1 min / 0.4 min |

## Compared with 2026-09-16

Source of the earlier column: docs/notes/AGENT-PROCESS-RESEARCH-2026-09-16.md §0. The speed-up plan's item 14 aimed at ≈ 8 min median push-to-live (from ≈ 14).
The ci.yml sample is the newest 60 completed runs on every branch. The pages.yml sample is the newest 60 completed runs on the deploy branch. When those runs fall in one afternoon, deploy frequency per day is that afternoon spread over the span, not a monthly rate, and a cancelled pages run is a train the next push replaced.

| Step | 2026-09-16 | This window |
|---|---|---|
| CI node-suites | 11.3 min median (40/40 runs, one serial job) | slowest slice per run p50 7.5 min (n=60) |
| CI smoke, slowest shard | slowest shard median 7.4 min, p90 14.5 min | p50 2.7 min, p90 3.3 min (n=30) |
| CI selected, slowest shard | agent-view 22–40 min; wake-lock 18.6 min | p50 2.1 min, p90 9.6 min (n=37) |
| Full tier wall | median 14.3 min, p90 19.3 (23 runs) | p50 11.2 min, p90 24.6 min (n=37) |
| Push → live | median ≈ 14 min, p90 28–44 min; target after the speed-ups ≈ 8 min | p50 7.3 min, p90 9.3 min (n=60) |
| Same-SHA re-gate | 12 of 60 runs (20%) | 18 of 60 runs (30%), 18 SHAs |
| Cancelled ci.yml runs | 9 of 59 (15%) | 1.7% of 60 |

cancelled runs may hide a real failure — a killed job runs no always() step
