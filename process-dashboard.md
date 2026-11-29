# Process dashboard

Generated 2026-11-29T13:57Z. ci.yml runs in the window: 60 (2026-11-27T20:03Z → 2026-11-29T01:13Z).
Job percentiles use runs that finished success or failure. Cancelled jobs are counted and left out of the percentile. A family row is the slowest matrix cell of that family in each run; a bare rollup counts only when no cell ran. Tier walls are workflow updated_at minus run_started_at (queue plus jobs). A run that only printed the draft-skip notice is in neither tier.

## Jobs

| Job | n | p50 | p90 | max | fail | cancelled |
|---|---:|---:|---:|---:|---:|---:|
| CI | 42 | 0.2 min | 0.3 min | 0.3 min | 8 | 0 |
| CI (draft fast tier) | 18 | 0.2 min | 0.3 min | 0.3 min | 4 | 0 |
| Driving model (characterization traces) | 15 | 0.7 min | 0.9 min | 0.9 min | 0 | 0 |
| Emulated VR (IWER / xr-emulated) | 8 | 2.2 min | 3.0 min | 3.0 min | 0 | 0 |
| Golden menus on a runner (nightly) | 1 | 1.4 min | 1.4 min | 1.4 min | 0 | 0 |
| Parts option-resolution census | 60 | 0.3 min | 0.8 min | 1.1 min | 0 | 0 |
| Per-circuit geometry sweeps | 53 | 0.1 min | 0.1 min | 0.1 min | 1 | 0 |
| Per-circuit geometry sweeps (1of4) | 16 | 0.6 min | 7.9 min | 8.0 min | 1 | 0 |
| Per-circuit geometry sweeps (2of4) | 16 | 1.0 min | 9.3 min | 11.6 min | 0 | 0 |
| Per-circuit geometry sweeps (3of4) | 16 | 0.6 min | 7.9 min | 8.0 min | 0 | 0 |
| Per-circuit geometry sweeps (4of4) | 16 | 0.5 min | 9.0 min | 9.0 min | 0 | 0 |
| Pure-node unit suites (page-a) | 40 | 2.7 min | 2.9 min | 3.0 min | 0 | 0 |
| Pure-node unit suites (page-b) | 27 | 1.1 min | 1.3 min | 1.4 min | 0 | 0 |
| Pure-node unit suites (slow) | 28 | 5.7 min | 6.5 min | 8.2 min | 0 | 0 |
| Pure-node unit suites (vm-a1) | 25 | 3.8 min | 4.0 min | 4.8 min | 0 | 0 |
| Pure-node unit suites (vm-a2) | 22 | 2.0 min | 2.3 min | 2.6 min | 0 | 0 |
| Pure-node unit suites (vm-b1) | 37 | 5.4 min | 5.8 min | 8.5 min | 0 | 0 |
| Pure-node unit suites (vm-b2) | 39 | 8.9 min | 9.6 min | 14.7 min | 1 | 0 |
| Renderer specs on a real GPU (macos-latest, Metal) | 10 | 19.6 min | 21.9 min | 23.7 min | 0 | 0 |
| Select specs for this change | 60 | 0.5 min | 0.7 min | 1.6 min | 0 | 0 |
| Selected specs (verdict) | 60 | 0.1 min | 0.2 min | 0.3 min | 4 | 0 |
| Smoke (page boots, __apex responds) (1) | 42 | 3.2 min | 4.2 min | 4.7 min | 0 | 0 |
| Smoke (page boots, __apex responds) (2) | 1 | 1.3 min | 1.3 min | 1.3 min | 0 | 0 |
| Smoke (page boots, __apex responds) (3) | 1 | 1.6 min | 1.6 min | 1.6 min | 0 | 0 |
| Smoke (page boots, __apex responds) (4) | 1 | 1.3 min | 1.3 min | 1.3 min | 0 | 0 |
| Staged build boots (minified _site, as Pages ships it) | 42 | 3.5 min | 4.5 min | 4.9 min | 0 | 0 |
| Structural guards | 60 | 0.1 min | 0.1 min | 0.1 min | 6 | 0 |
| Structural guards (tooling A) | 60 | 4.2 min | 9.9 min | 11.4 min | 5 | 0 |
| Structural guards (tooling B) | 42 | 3.8 min | 5.5 min | 6.1 min | 1 | 0 |
| Structural guards (tooling C) | 60 | 4.8 min | 10.0 min | 10.7 min | 1 | 0 |
| Structural guards (tooling D) | 42 | 3.5 min | 5.1 min | 5.4 min | 0 | 0 |
| Workflow and shader lints | 60 | 0.5 min | 0.6 min | 0.7 min | 0 | 0 |

## Families

| Family | n | p50 | p90 | max |
|---|---:|---:|---:|---:|
| CI | 42 | 0.2 min | 0.3 min | 0.3 min |
| CI (draft fast tier) | 18 | 0.2 min | 0.3 min | 0.3 min |
| Driving model (characterization traces) | 15 | 0.7 min | 0.9 min | 0.9 min |
| Emulated VR (IWER / xr-emulated) | 8 | 2.2 min | 3.0 min | 3.0 min |
| Golden menus on a runner (nightly) | 1 | 1.4 min | 1.4 min | 1.4 min |
| Parts option-resolution census | 60 | 0.3 min | 0.8 min | 1.1 min |
| Per-circuit geometry sweeps | 16 | 1.0 min | 9.3 min | 11.6 min |
| Pure-node unit suites | 40 | 8.8 min | 9.5 min | 14.7 min |
| Renderer specs on a real GPU (macos-latest, Metal) | 10 | 19.6 min | 21.9 min | 23.7 min |
| Select specs for this change | 60 | 0.5 min | 0.7 min | 1.6 min |
| Selected specs (change-aware gate) | 42 | 8.2 min | 10.3 min | 11.2 min |
| Selected specs (verdict) | 60 | 0.1 min | 0.2 min | 0.3 min |
| Smoke (page boots, __apex responds) | 42 | 3.2 min | 4.2 min | 4.7 min |
| Staged build boots (minified _site, as Pages ships it) | 42 | 3.5 min | 4.5 min | 4.9 min |
| Structural guards | 60 | 5.4 min | 10.6 min | 11.4 min |
| Workflow and shader lints | 60 | 0.5 min | 0.6 min | 0.7 min |

## Runs and deploy

- ci.yml runs: 60; cancelled 1.7%; re-gated SHAs 13 (13 extra runs).
- Fast tier (no smoke, geometry sweep, or selected-specs job ran): n=18, p50 11.3 min, p90 13.5 min.
- Full tier: n=41, p50 12.4 min, p90 23.0 min.
- Deploy push→live (successful pages.yml on claude/f1-game-project-26h3ng): n=55, p50 12.6 min, p90 32.0 min; superseded (cancelled) 5.
- DORA: deploy freq 45.3/day, lead time p50 12.6 min, change-fail 0%, MTTR p50 n/a.

## Merge path

Window 2026-11-26T13:53:07.371Z → 2026-11-29T13:53:07.371Z (72 h). Land → merge is the last `labeled: land` event to the merge; a train car's merge is its train's; a train PR's is created → merged.

| Route | n | p50 | p90 | max |
|---|---:|---:|---:|---:|
| Direct PR | 98 | 59.3 min | 547 min | 1136.7 min |
| Train car | 145 | 192.7 min | 592.8 min | 986 min |
| Train PR | 41 | 28.2 min | 43.6 min | 118.5 min |

- Merges: 243 PRs (3.38/h) plus 41 train PRs, in 139 merge commits; 18 clock-hours with none; longest gap 772.2 min (2026-11-29T01:00Z → 2026-11-29T13:53Z).
- Red tip (newest pages.yml run code-red; publish-platform failures and cancelled runs excluded, as the `base` row): 89.1 min, 2.1% of the window, 1 interval(s): 2026-11-27T01:46Z→2026-11-27T03:15Z 6ea3e490.
- land.yml: 1000 started, 313 skipped, 687 ran (2.4 per merge), 70 cancelled, 168 `Land retry` dispatches (0.6 per merge).
- Trains closed: 57: 41 merged, 13 red and halved (22.8%), 3 stale, 0 unknown (red: #7016, #7308, #7355, #7475, #7484, #7488, #7525, #7527, #7534, #7540, #7549, #7552, #7556).

### Land chain by hour (#7517 phase 0)

Gate runs are land.yml runs that started a `land-gate` job: wall is created → updated, work is the sum of their jobs' run time, queue entries are the jobs that ran.

| Hour | merges | land runs | per merge | gate runs | gate wall p50 / p90 | work p50 | queue entries | job wait p50 / p90 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 2026-11-26T13Z | 1 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-26T14Z | 3 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-26T15Z | 3 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-26T16Z | 2 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-26T17Z | 2 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-26T18Z | 1 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-26T19Z | 6 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-26T20Z | 4 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-26T21Z | 12 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-26T22Z | 8 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-26T23Z | 6 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-27T00Z | 7 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-27T01Z | 2 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-27T02Z | 1 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-27T03Z | 13 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-27T04Z | 1 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-27T05Z | 5 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-27T06Z | 17 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-27T07Z | 7 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-27T08Z | 13 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-27T09Z | 2 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-27T10Z | 3 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-27T11Z | 1 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-27T12Z | 3 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-27T13Z | 1 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-27T14Z | 1 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-27T15Z | 1 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-27T16Z | 3 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-27T17Z | 4 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-27T18Z | 4 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-27T19Z | 4 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-27T20Z | 5 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-27T21Z | 5 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-27T22Z | 6 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-28T00Z | 4 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-28T01Z | 16 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-28T02Z | 8 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-28T03Z | 0 | 44 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-28T04Z | 7 | 99 | 14.1 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-28T05Z | 12 | 56 | 4.7 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-28T06Z | 0 | 24 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-28T07Z | 4 | 26 | 6.5 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-28T08Z | 7 | 19 | 2.7 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-28T09Z | 4 | 11 | 2.8 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-28T13Z | 3 | 13 | 4.3 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-28T14Z | 5 | 50 | 10 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-28T15Z | 4 | 52 | 13 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-28T16Z | 2 | 54 | 27 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-28T17Z | 5 | 49 | 9.8 | 6 | 6.5 min / 7.6 min | 4.9 min | 4 | 0.2 min / 0.6 min |
| 2026-11-28T18Z | 8 | 31 | 3.9 | 21 | 5.2 min / 7.6 min | 5 min | 4 | 0 min / 0.1 min |
| 2026-11-28T19Z | 14 | 18 | 1.3 | 13 | 6.3 min / 9.3 min | 5.4 min | 4 | 0 min / 0.4 min |
| 2026-11-28T20Z | 14 | 15 | 1.1 | 6 | 6.4 min / 7.3 min | 4.5 min | 5 | 0 min / 0.1 min |
| 2026-11-28T21Z | 0 | 18 | n/a | 11 | 4 min / 4.7 min | 3.9 min | 4 | 0 min / 0 min |
| 2026-11-28T22Z | 5 | 44 | 8.8 | 22 | 5.9 min / 7.5 min | 4.4 min | 4 | 0 min / 0.8 min |
| 2026-11-28T23Z | 3 | 40 | 13.3 | 24 | 4.4 min / 5.8 min | 4.1 min | 4 | 0 min / 0.2 min |
| 2026-11-29T00Z | 1 | 19 | 19 | 11 | 4.7 min / 5.8 min | 4.5 min | 4 | 0 min / 0 min |
| 2026-11-29T01Z | 1 | 3 | 3 | 2 | 4.7 min / 5.2 min | 4.6 min | 4 | 0 min / 0 min |
| 2026-11-29T02Z | 0 | 1 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-29T10Z | 0 | 1 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |

## Compared with 2026-09-16

Source of the earlier column: docs/notes/AGENT-PROCESS-RESEARCH-2026-09-16.md §0. The speed-up plan's item 14 aimed at ≈ 8 min median push-to-live (from ≈ 14).
The ci.yml sample is the newest 60 completed runs on every branch. The pages.yml sample is the newest 60 completed runs on the deploy branch. When those runs fall in one afternoon, deploy frequency per day is that afternoon spread over the span, not a monthly rate, and a cancelled pages run is a train the next push replaced.

| Step | 2026-09-16 | This window |
|---|---|---|
| CI node-suites | 11.3 min median (40/40 runs, one serial job) | slowest slice per run p50 8.8 min (n=40) |
| CI smoke, slowest shard | slowest shard median 7.4 min, p90 14.5 min | p50 3.2 min, p90 4.2 min (n=42) |
| CI selected, slowest shard | agent-view 22–40 min; wake-lock 18.6 min | p50 8.2 min, p90 10.3 min (n=42) |
| Full tier wall | median 14.3 min, p90 19.3 (23 runs) | p50 12.4 min, p90 23.0 min (n=41) |
| Push → live | median ≈ 14 min, p90 28–44 min; target after the speed-ups ≈ 8 min | p50 12.6 min, p90 32.0 min (n=55) |
| Same-SHA re-gate | 12 of 60 runs (20%) | 13 of 60 runs (21.7%), 13 SHAs |
| Cancelled ci.yml runs | 9 of 59 (15%) | 1.7% of 60 |

cancelled runs may hide a real failure — a killed job runs no always() step
