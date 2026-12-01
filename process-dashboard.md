# Process dashboard

Generated 2026-12-01T05:02Z. ci.yml runs in the window: 60 (2026-11-29T22:36Z → 2026-12-01T04:48Z).
Job percentiles use runs that finished success or failure. Cancelled jobs are counted and left out of the percentile. A family row is the slowest matrix cell of that family in each run; a bare rollup counts only when no cell ran. Tier walls are workflow updated_at minus run_started_at (queue plus jobs). A run that only printed the draft-skip notice is in neither tier.

## Jobs

| Job | n | p50 | p90 | max | fail | cancelled |
|---|---:|---:|---:|---:|---:|---:|
| CI | 39 | 0.2 min | 0.3 min | 0.4 min | 4 | 0 |
| CI (draft fast tier) | 17 | 0.2 min | 0.3 min | 0.4 min | 0 | 0 |
| Driving model (characterization traces) | 14 | 0.7 min | 0.8 min | 0.9 min | 0 | 0 |
| Emulated VR (IWER / xr-emulated) | 1 | 2.9 min | 2.9 min | 2.9 min | 0 | 0 |
| Parts option-resolution census | 60 | 0.3 min | 0.4 min | 0.8 min | 0 | 0 |
| Per-circuit geometry sweeps | 57 | 0.1 min | 0.1 min | 0.1 min | 1 | 0 |
| Per-circuit geometry sweeps (1of4) | 17 | 7.8 min | 9.7 min | 9.7 min | 1 | 0 |
| Per-circuit geometry sweeps (2of4) | 17 | 7.1 min | 9.3 min | 9.4 min | 0 | 0 |
| Per-circuit geometry sweeps (3of4) | 17 | 8.6 min | 8.8 min | 8.8 min | 0 | 0 |
| Per-circuit geometry sweeps (4of4) | 17 | 6.2 min | 8.8 min | 9.0 min | 0 | 0 |
| Pure-node unit suites (page-a) | 39 | 0.9 min | 2.9 min | 3.0 min | 0 | 0 |
| Pure-node unit suites (page-b) | 29 | 1.1 min | 1.2 min | 10.3 min | 1 | 0 |
| Pure-node unit suites (slow) | 18 | 5.5 min | 6.3 min | 6.7 min | 1 | 0 |
| Pure-node unit suites (vm-a1) | 30 | 3.8 min | 3.9 min | 4.1 min | 1 | 0 |
| Pure-node unit suites (vm-a2) | 24 | 2.1 min | 2.3 min | 2.3 min | 0 | 0 |
| Pure-node unit suites (vm-b1) | 30 | 5.4 min | 5.9 min | 6.3 min | 2 | 0 |
| Pure-node unit suites (vm-b2) | 30 | 8.6 min | 9.2 min | 9.4 min | 1 | 0 |
| Renderer specs on a real GPU (macos-latest, Metal) | 5 | 22.9 min | 25.1 min | 25.1 min | 0 | 0 |
| Select specs for this change | 60 | 0.6 min | 0.7 min | 0.9 min | 0 | 0 |
| Selected specs (verdict) | 56 | 0.1 min | 0.3 min | 0.3 min | 1 | 4 |
| Smoke (page boots, __apex responds) (1) | 42 | 3.2 min | 4.0 min | 4.3 min | 0 | 0 |
| Staged build boots (minified _site, as Pages ships it) | 42 | 3.5 min | 4.6 min | 5.0 min | 0 | 0 |
| Structural guards | 59 | 0.1 min | 0.1 min | 0.1 min | 1 | 1 |
| Structural guards (tooling A) | 59 | 4.6 min | 11.2 min | 12.6 min | 1 | 1 |
| Structural guards (tooling B) | 42 | 4.5 min | 6.3 min | 7.1 min | 0 | 0 |
| Structural guards (tooling C) | 59 | 4.4 min | 10.4 min | 11.2 min | 0 | 1 |
| Structural guards (tooling D) | 42 | 4.1 min | 5.3 min | 5.6 min | 0 | 0 |
| Workflow and shader lints | 60 | 0.5 min | 0.7 min | 0.8 min | 0 | 0 |

## Families

| Family | n | p50 | p90 | max |
|---|---:|---:|---:|---:|
| CI | 39 | 0.2 min | 0.3 min | 0.4 min |
| CI (draft fast tier) | 17 | 0.2 min | 0.3 min | 0.4 min |
| Driving model (characterization traces) | 14 | 0.7 min | 0.8 min | 0.9 min |
| Emulated VR (IWER / xr-emulated) | 1 | 2.9 min | 2.9 min | 2.9 min |
| Parts option-resolution census | 60 | 0.3 min | 0.4 min | 0.8 min |
| Per-circuit geometry sweeps | 17 | 8.8 min | 9.7 min | 9.7 min |
| Pure-node unit suites | 40 | 8.4 min | 9.2 min | 10.3 min |
| Renderer specs on a real GPU (macos-latest, Metal) | 5 | 22.9 min | 25.1 min | 25.1 min |
| Select specs for this change | 60 | 0.6 min | 0.7 min | 0.9 min |
| Selected specs (change-aware gate) | 42 | 8.8 min | 10.7 min | 11.4 min |
| Selected specs (verdict) | 56 | 0.1 min | 0.3 min | 0.3 min |
| Smoke (page boots, __apex responds) | 42 | 3.2 min | 4.0 min | 4.3 min |
| Staged build boots (minified _site, as Pages ships it) | 42 | 3.5 min | 4.6 min | 5.0 min |
| Structural guards | 59 | 5.5 min | 11.2 min | 12.6 min |
| Workflow and shader lints | 60 | 0.5 min | 0.7 min | 0.8 min |

## Runs and deploy

- ci.yml runs: 60; cancelled 8.3%; re-gated SHAs 12 (12 extra runs).
- Fast tier (no smoke, geometry sweep, or selected-specs job ran): n=17, p50 12.6 min, p90 14.2 min.
- Full tier: n=38, p50 23.5 min, p90 41.0 min.
- Deploy push→live (successful pages.yml on claude/f1-game-project-26h3ng): n=37, p50 20.4 min, p90 36.1 min; superseded (cancelled) 19.
- DORA: deploy freq 29.4/day, lead time p50 20.4 min, change-fail 9.8%, MTTR p50 50.1 min.

## Merge path

Window 2026-11-28T04:59:02.924Z → 2026-12-01T04:59:02.924Z (72 h). Land → merge is the last `labeled: land` event to the merge; a train car's merge is its train's; a train PR's is created → merged.

| Route | n | p50 | p90 | max |
|---|---:|---:|---:|---:|
| Direct PR | 90 | 140 min | 1402.4 min | 1536.2 min |
| Train car | 81 | 309.9 min | 952.1 min | 1633.5 min |
| Train PR | 23 | 28.5 min | 36.3 min | 314.7 min |

- Merges: 171 PRs (2.38/h) plus 23 train PRs, in 113 merge commits; 30 clock-hours with none; longest gap 1018.9 min (2026-11-29T01:00Z → 2026-11-29T17:59Z).
- Red tip (newest pages.yml run code-red; publish-platform failures and cancelled runs excluded, as the `base` row): 526.2 min, 12.2% of the window, 3 interval(s): 2026-11-29T18:08Z→2026-11-29T19:56Z b2a01c12, 2026-11-30T05:34Z→2026-11-30T10:23Z 23411a7a, 2026-11-30T22:38Z→2026-12-01T00:47Z b697ec80.
- land.yml: 996 started, 221 skipped, 775 ran (4 per merge), 223 cancelled, 187 `Land retry` dispatches (1 per merge).
- Trains closed: 42: 23 merged, 15 red and halved (35.7%), 4 stale, 0 unknown (red: #7475, #7484, #7488, #7525, #7527, #7534, #7540, #7549, #7552, #7556, #7592, #7691, #7809, #7822, #7829).

### Land chain by hour (#7517 phase 0)

Gate runs are land.yml runs that started a `land-gate` job: wall is created → updated, work is the sum of their jobs' run time, queue entries are the jobs that ran.

| Hour | merges | land runs | per merge | gate runs | gate wall p50 / p90 | work p50 | queue entries | job wait p50 / p90 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 2026-11-28T05Z | 12 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-28T07Z | 4 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-28T08Z | 7 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-28T09Z | 4 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-28T13Z | 3 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-28T14Z | 5 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-28T15Z | 4 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-28T16Z | 2 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-28T17Z | 5 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-28T18Z | 8 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-28T19Z | 14 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-28T20Z | 14 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-28T22Z | 5 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-28T23Z | 3 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-29T00Z | 1 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-29T01Z | 1 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-29T17Z | 1 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-29T19Z | 1 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-29T21Z | 1 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-29T22Z | 8 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-29T23Z | 3 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-30T00Z | 2 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-30T01Z | 4 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-30T02Z | 2 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-30T03Z | 12 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-30T04Z | 8 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-30T05Z | 2 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-30T09Z | 1 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-30T10Z | 4 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-30T11Z | 11 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-30T12Z | 1 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-30T15Z | 1 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-30T17Z | 2 | 8 | 4 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-30T18Z | 1 | 119 | 119 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-30T19Z | 0 | 58 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-30T20Z | 10 | 74 | 7.4 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-30T21Z | 5 | 56 | 11.2 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-30T22Z | 4 | 55 | 13.8 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-30T23Z | 0 | 39 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-01T00Z | 2 | 18 | 9 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-01T01Z | 8 | 63 | 7.9 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-01T02Z | 5 | 93 | 18.6 | 9 | 17.5 min / 19.4 min | 4.6 min | 5 | 2.9 min / 4 min |
| 2026-12-01T03Z | 3 | 117 | 39 | 57 | 26.3 min / 46.4 min | 5 min | 5 | 3.6 min / 8.5 min |
| 2026-12-01T04Z | 0 | 75 | n/a | 47 | 7.5 min / 16.8 min | 5 min | 4 | 0.1 min / 0.9 min |

## Compared with 2026-09-16

Source of the earlier column: docs/notes/AGENT-PROCESS-RESEARCH-2026-09-16.md §0. The speed-up plan's item 14 aimed at ≈ 8 min median push-to-live (from ≈ 14).
The ci.yml sample is the newest 60 completed runs on every branch. The pages.yml sample is the newest 60 completed runs on the deploy branch. When those runs fall in one afternoon, deploy frequency per day is that afternoon spread over the span, not a monthly rate, and a cancelled pages run is a train the next push replaced.

| Step | 2026-09-16 | This window |
|---|---|---|
| CI node-suites | 11.3 min median (40/40 runs, one serial job) | slowest slice per run p50 8.4 min (n=40) |
| CI smoke, slowest shard | slowest shard median 7.4 min, p90 14.5 min | p50 3.2 min, p90 4.0 min (n=42) |
| CI selected, slowest shard | agent-view 22–40 min; wake-lock 18.6 min | p50 8.8 min, p90 10.7 min (n=42) |
| Full tier wall | median 14.3 min, p90 19.3 (23 runs) | p50 23.5 min, p90 41.0 min (n=38) |
| Push → live | median ≈ 14 min, p90 28–44 min; target after the speed-ups ≈ 8 min | p50 20.4 min, p90 36.1 min (n=37) |
| Same-SHA re-gate | 12 of 60 runs (20%) | 12 of 60 runs (20%), 12 SHAs |
| Cancelled ci.yml runs | 9 of 59 (15%) | 8.3% of 60 |

cancelled runs may hide a real failure — a killed job runs no always() step
