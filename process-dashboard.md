# Process dashboard

Generated 2026-12-15T04:57Z. ci.yml runs in the window: 60 (2026-12-13T11:35Z → 2026-12-15T04:52Z).
Job percentiles use runs that finished success or failure. Cancelled jobs are counted and left out of the percentile. A family row is the slowest matrix cell of that family in each run; a bare rollup counts only when no cell ran. Tier walls are workflow updated_at minus run_started_at (queue plus jobs). A run that only printed the draft-skip notice is in neither tier.

## Jobs

| Job | n | p50 | p90 | max | fail | cancelled |
|---|---:|---:|---:|---:|---:|---:|
| CI | 30 | 0.1 min | 0.1 min | 0.2 min | 1 | 0 |
| CI (draft fast tier) | 30 | 0.1 min | 0.2 min | 0.2 min | 3 | 0 |
| Driving model (characterization traces) | 8 | 0.8 min | 1.0 min | 1.0 min | 0 | 0 |
| Emulated VR (IWER / xr-emulated) | 6 | 2.4 min | 3.0 min | 3.0 min | 0 | 0 |
| Parts option-resolution census | 60 | 0.3 min | 0.4 min | 1.1 min | 0 | 0 |
| Per-circuit geometry sweeps | 53 | 0.1 min | 0.1 min | 0.1 min | 0 | 0 |
| Per-circuit geometry sweeps (1of4) | 9 | 10.0 min | 10.6 min | 10.6 min | 0 | 0 |
| Per-circuit geometry sweeps (2of4) | 9 | 8.1 min | 10.3 min | 10.3 min | 0 | 0 |
| Per-circuit geometry sweeps (3of4) | 9 | 6.2 min | 8.8 min | 8.8 min | 0 | 0 |
| Per-circuit geometry sweeps (4of4) | 9 | 6.6 min | 8.5 min | 8.5 min | 0 | 0 |
| Plan node unit slices | 60 | 0.5 min | 0.6 min | 0.7 min | 0 | 0 |
| Pure-node unit suites (page-a) | 23 | 2.9 min | 4.0 min | 4.4 min | 0 | 0 |
| Pure-node unit suites (page-b) | 13 | 1.3 min | 1.5 min | 1.6 min | 0 | 0 |
| Pure-node unit suites (slow) | 17 | 5.6 min | 8.8 min | 9.6 min | 0 | 0 |
| Pure-node unit suites (vm-a1) | 33 | 3.2 min | 4.8 min | 5.4 min | 0 | 0 |
| Pure-node unit suites (vm-a2) | 20 | 2.1 min | 2.5 min | 3.4 min | 0 | 0 |
| Pure-node unit suites (vm-b1) | 40 | 0.5 min | 11.9 min | 19.8 min | 0 | 0 |
| Pure-node unit suites (vm-b2) | 44 | 5.0 min | 6.2 min | 8.2 min | 2 | 0 |
| Pure-node unit suites (vm-b3) | 40 | 0.5 min | 7.6 min | 11.2 min | 0 | 0 |
| Renderer specs on a real GPU (macos-latest, Metal) (1) | 4 | 9.9 min | 12.2 min | 12.2 min | 0 | 0 |
| Renderer specs on a real GPU (macos-latest, Metal) (2) | 4 | 12.1 min | 14.2 min | 14.2 min | 0 | 0 |
| Select specs for this change | 60 | 0.6 min | 0.8 min | 1.1 min | 0 | 0 |
| Selected specs (verdict) | 60 | 0.1 min | 0.3 min | 0.3 min | 1 | 0 |
| Smoke (page boots, __apex responds) (1) | 29 | 2.6 min | 3.4 min | 3.5 min | 0 | 0 |
| Staged build boots (minified _site, as Pages ships it) | 29 | 3.0 min | 3.5 min | 4.0 min | 0 | 0 |
| Structural guards | 60 | 0.1 min | 0.1 min | 0.1 min | 2 | 0 |
| Structural guards (tooling A) | 60 | 2.6 min | 7.7 min | 9.6 min | 2 | 0 |
| Structural guards (tooling B) | 30 | 0.4 min | 6.3 min | 8.8 min | 0 | 0 |
| Structural guards (tooling C) | 60 | 2.7 min | 5.6 min | 9.8 min | 1 | 0 |
| Structural guards (tooling D) | 30 | 0.4 min | 5.5 min | 7.0 min | 0 | 0 |
| Workflow and shader lints | 60 | 0.5 min | 0.7 min | 1.0 min | 0 | 0 |

## Families

| Family | n | p50 | p90 | max |
|---|---:|---:|---:|---:|
| CI | 30 | 0.1 min | 0.1 min | 0.2 min |
| CI (draft fast tier) | 30 | 0.1 min | 0.2 min | 0.2 min |
| Driving model (characterization traces) | 8 | 0.8 min | 1.0 min | 1.0 min |
| Emulated VR (IWER / xr-emulated) | 6 | 2.4 min | 3.0 min | 3.0 min |
| Parts option-resolution census | 60 | 0.3 min | 0.4 min | 1.1 min |
| Per-circuit geometry sweeps | 9 | 10.0 min | 10.6 min | 10.6 min |
| Plan node unit slices | 60 | 0.5 min | 0.6 min | 0.7 min |
| Pure-node unit suites | 46 | 5.9 min | 11.9 min | 19.8 min |
| Renderer specs on a real GPU (macos-latest, Metal) | 4 | 12.1 min | 14.2 min | 14.2 min |
| Select specs for this change | 60 | 0.6 min | 0.8 min | 1.1 min |
| Selected specs (change-aware gate) | 29 | 1.4 min | 10.9 min | 11.3 min |
| Selected specs (verdict) | 60 | 0.1 min | 0.3 min | 0.3 min |
| Smoke (page boots, __apex responds) | 29 | 2.6 min | 3.4 min | 3.5 min |
| Staged build boots (minified _site, as Pages ships it) | 29 | 3.0 min | 3.5 min | 4.0 min |
| Structural guards | 60 | 2.8 min | 8.4 min | 9.8 min |
| Workflow and shader lints | 60 | 0.5 min | 0.7 min | 1.0 min |

## Runs and deploy

- ci.yml runs: 60; cancelled 0%; re-gated SHAs 14 (14 extra runs).
- Fast tier (no smoke, geometry sweep, or selected-specs job ran): n=31, p50 7.0 min, p90 12.5 min.
- Full tier: n=29, p50 7.9 min, p90 18.6 min.
- Deploy push→live (successful pages.yml on claude/f1-game-project-26h3ng): n=60, p50 5.3 min, p90 9.7 min; superseded (cancelled) 0.
- DORA: deploy freq 34.9/day, lead time p50 5.3 min, change-fail 0%, MTTR p50 n/a.

## Merge path

Window 2026-12-12T04:53:55.287Z → 2026-12-15T04:53:55.287Z (72 h). Land → merge is the last `labeled: land` event to the merge; a train car's merge is its train's; a train PR's is created → merged.

| Route | n | p50 | p90 | max |
|---|---:|---:|---:|---:|
| Direct PR | 0 | n/a | n/a | n/a |
| Train car | 437 | 45.7 min | 199.3 min | 576.8 min |
| Train PR | 152 | 18.7 min | 24.2 min | 27.2 min |

- Merges: 437 PRs (6.07/h) plus 152 train PRs, in 152 merge commits; 11 clock-hours with none; longest gap 255.9 min (2026-12-14T11:31Z → 2026-12-14T15:47Z).
- Red tip (newest pages.yml run code-red; publish-platform failures and cancelled runs excluded, as the `base` row): 0 min, 0% of the window, 0 interval(s).
- land.yml: 6144 started, 2648 skipped, 3496 ran (5.9 per merge), 162 cancelled, 126 `Land retry` dispatches (0.2 per merge).
- Trains closed: 179: 152 merged, 13 red and halved (7.3%), 14 stale, 0 unknown (red: #11195, #11239, #11428, #11716, #11860, #11991, #12047, #12067, #12074, #12076, #12099, #12109, #12148).
- Car green → first board (max(land, last green ci.yml) → the first train that listed it): n 436, p50 11.6 min, p90 132.1 min, max 535.7 min.
- Latent red (merge of the commit a fixer names → the red it fixed): none measured.
- Runner minutes (sum of job run time, runs created in the window): 74518.3 min, **170.5 per merged PR** (ci.yml 69068 in 1213 runs, 1133 estimated; pages.yml 1130.2 in 154; land.yml 4320.1 in 3496, 3300 estimated).
- ci.yml by route: direct 0 (n/a per PR), fixer 0, car 23569.9 (53.9 per car), train 44362.7 in 178 runs (249.2 per run, 101.5 per car), other 1135.4 (heads not merged in the window).

### Land chain by hour (#7517 phase 0)

Gate runs are land.yml runs that started a `land-gate` job: wall is created → updated, work is the sum of their jobs' run time, queue entries are the jobs that ran.

| Hour | merges | land runs | per merge | gate runs | gate wall p50 / p90 | work p50 | queue entries | job wait p50 / p90 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 2026-12-12T04Z | 5 | 9 | 1.8 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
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
| 2026-12-13T18Z | 2 | 22 | 11 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-13T19Z | 4 | 39 | 9.8 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-13T20Z | 0 | 12 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-13T21Z | 2 | 25 | 12.5 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-13T22Z | 4 | 16 | 4 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-13T23Z | 4 | 15 | 3.8 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-14T00Z | 0 | 1 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-14T01Z | 3 | 18 | 6 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-14T02Z | 3 | 15 | 5 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-14T03Z | 2 | 13 | 6.5 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-14T04Z | 4 | 28 | 7 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-14T05Z | 0 | 43 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-14T06Z | 11 | 65 | 5.9 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-14T07Z | 16 | 90 | 5.6 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-14T08Z | 12 | 57 | 4.8 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-14T09Z | 4 | 18 | 4.5 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-14T10Z | 0 | 7 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-14T11Z | 2 | 9 | 4.5 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-14T12Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-14T13Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-14T14Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-14T15Z | 3 | 11 | 3.7 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-14T16Z | 0 | 71 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-14T17Z | 23 | 114 | 5 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-14T18Z | 5 | 172 | 34.4 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-14T19Z | 18 | 126 | 7 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-14T20Z | 0 | 116 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-14T21Z | 9 | 73 | 8.1 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-14T22Z | 20 | 101 | 5.1 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-14T23Z | 36 | 62 | 1.7 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-15T00Z | 14 | 30 | 2.1 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-15T01Z | 15 | 31 | 2.1 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-15T02Z | 4 | 150 | 37.5 | 1 | 1.8 min / 1.8 min | 1.6 min | 4 | 0 min / 0.1 min |
| 2026-12-15T03Z | 13 | 85 | 6.5 | 4 | 4.4 min / 11 min | 2.3 min | 4 | 0.1 min / 0.4 min |
| 2026-12-15T04Z | 24 | 51 | 2.1 | 7 | 3.8 min / 16.5 min | 3.3 min | 4 | 0 min / 0.4 min |

## Compared with 2026-09-16

Source of the earlier column: docs/notes/AGENT-PROCESS-RESEARCH-2026-09-16.md §0. The speed-up plan's item 14 aimed at ≈ 8 min median push-to-live (from ≈ 14).
The ci.yml sample is the newest 60 completed runs on every branch. The pages.yml sample is the newest 60 completed runs on the deploy branch. When those runs fall in one afternoon, deploy frequency per day is that afternoon spread over the span, not a monthly rate, and a cancelled pages run is a train the next push replaced.

| Step | 2026-09-16 | This window |
|---|---|---|
| CI node-suites | 11.3 min median (40/40 runs, one serial job) | slowest slice per run p50 5.9 min (n=46) |
| CI smoke, slowest shard | slowest shard median 7.4 min, p90 14.5 min | p50 2.6 min, p90 3.4 min (n=29) |
| CI selected, slowest shard | agent-view 22–40 min; wake-lock 18.6 min | p50 1.4 min, p90 10.9 min (n=29) |
| Full tier wall | median 14.3 min, p90 19.3 (23 runs) | p50 7.9 min, p90 18.6 min (n=29) |
| Push → live | median ≈ 14 min, p90 28–44 min; target after the speed-ups ≈ 8 min | p50 5.3 min, p90 9.7 min (n=60) |
| Same-SHA re-gate | 12 of 60 runs (20%) | 14 of 60 runs (23.3%), 14 SHAs |
| Cancelled ci.yml runs | 9 of 59 (15%) | 0% of 60 |

cancelled runs may hide a real failure — a killed job runs no always() step
