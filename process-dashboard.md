# Process dashboard

Generated 2026-12-02T05:01Z. ci.yml runs in the window: 60 (2026-11-30T11:57Z → 2026-12-02T04:53Z).
Job percentiles use runs that finished success or failure. Cancelled jobs are counted and left out of the percentile. A family row is the slowest matrix cell of that family in each run; a bare rollup counts only when no cell ran. Tier walls are workflow updated_at minus run_started_at (queue plus jobs). A run that only printed the draft-skip notice is in neither tier.

## Jobs

| Job | n | p50 | p90 | max | fail | cancelled |
|---|---:|---:|---:|---:|---:|---:|
| CI | 36 | 0.2 min | 0.3 min | 0.3 min | 4 | 0 |
| CI (draft fast tier) | 22 | 0.2 min | 0.2 min | 0.3 min | 3 | 0 |
| Driving model (characterization traces) | 14 | 0.7 min | 0.8 min | 0.8 min | 0 | 0 |
| Emulated VR (IWER / xr-emulated) | 9 | 2.8 min | 3.3 min | 3.3 min | 0 | 0 |
| Parts option-resolution census | 60 | 0.3 min | 0.8 min | 1.7 min | 0 | 0 |
| Per-circuit geometry sweeps | 52 | 0.1 min | 0.1 min | 0.1 min | 2 | 0 |
| Per-circuit geometry sweeps (1of4) | 21 | 5.6 min | 7.3 min | 7.6 min | 1 | 0 |
| Per-circuit geometry sweeps (2of4) | 21 | 6.8 min | 8.8 min | 8.8 min | 1 | 0 |
| Per-circuit geometry sweeps (3of4) | 21 | 8.7 min | 10.2 min | 10.4 min | 0 | 0 |
| Per-circuit geometry sweeps (4of4) | 21 | 7.9 min | 11.8 min | 12.2 min | 1 | 0 |
| Pure-node unit suites (page-a) | 32 | 2.8 min | 3.1 min | 3.7 min | 0 | 0 |
| Pure-node unit suites (page-b) | 27 | 1.1 min | 1.3 min | 1.5 min | 0 | 0 |
| Pure-node unit suites (slow) | 23 | 5.8 min | 7.7 min | 8.3 min | 0 | 0 |
| Pure-node unit suites (vm-a1) | 45 | 3.8 min | 4.1 min | 4.8 min | 0 | 0 |
| Pure-node unit suites (vm-a2) | 34 | 2.0 min | 2.1 min | 3.0 min | 0 | 0 |
| Pure-node unit suites (vm-b1) | 45 | 5.7 min | 6.4 min | 8.9 min | 3 | 1 |
| Pure-node unit suites (vm-b2) | 48 | 10.1 min | 12.0 min | 18.1 min | 3 | 1 |
| Renderer specs on a real GPU (macos-latest, Metal) | 10 | 22.6 min | 23.9 min | 24.3 min | 0 | 0 |
| Select specs for this change | 60 | 0.5 min | 0.7 min | 1.1 min | 0 | 0 |
| Selected specs (verdict) | 58 | 0.1 min | 0.3 min | 0.3 min | 1 | 2 |
| Smoke (page boots, __apex responds) (1) | 37 | 3.0 min | 4.2 min | 4.7 min | 0 | 0 |
| Staged build boots (minified _site, as Pages ships it) | 37 | 3.4 min | 4.5 min | 4.8 min | 0 | 0 |
| Structural guards | 59 | 0.1 min | 0.1 min | 0.1 min | 3 | 1 |
| Structural guards (tooling A) | 59 | 4.5 min | 8.4 min | 9.8 min | 3 | 1 |
| Structural guards (tooling B) | 37 | 3.8 min | 5.4 min | 6.6 min | 1 | 0 |
| Structural guards (tooling C) | 60 | 4.1 min | 7.3 min | 8.6 min | 2 | 0 |
| Structural guards (tooling D) | 37 | 3.5 min | 4.4 min | 5.6 min | 0 | 0 |
| Workflow and shader lints | 60 | 0.5 min | 0.6 min | 0.7 min | 0 | 0 |

## Families

| Family | n | p50 | p90 | max |
|---|---:|---:|---:|---:|
| CI | 36 | 0.2 min | 0.3 min | 0.3 min |
| CI (draft fast tier) | 22 | 0.2 min | 0.2 min | 0.3 min |
| Driving model (characterization traces) | 14 | 0.7 min | 0.8 min | 0.8 min |
| Emulated VR (IWER / xr-emulated) | 9 | 2.8 min | 3.3 min | 3.3 min |
| Parts option-resolution census | 60 | 0.3 min | 0.8 min | 1.7 min |
| Per-circuit geometry sweeps | 21 | 9.8 min | 11.8 min | 12.2 min |
| Pure-node unit suites | 56 | 10.0 min | 11.0 min | 18.1 min |
| Renderer specs on a real GPU (macos-latest, Metal) | 10 | 22.6 min | 23.9 min | 24.3 min |
| Select specs for this change | 60 | 0.5 min | 0.7 min | 1.1 min |
| Selected specs (change-aware gate) | 37 | 8.3 min | 10.9 min | 11.4 min |
| Selected specs (verdict) | 58 | 0.1 min | 0.3 min | 0.3 min |
| Smoke (page boots, __apex responds) | 37 | 3.0 min | 4.2 min | 4.7 min |
| Staged build boots (minified _site, as Pages ships it) | 37 | 3.4 min | 4.5 min | 4.8 min |
| Structural guards | 60 | 4.8 min | 8.4 min | 9.8 min |
| Workflow and shader lints | 60 | 0.5 min | 0.6 min | 0.7 min |

## Runs and deploy

- ci.yml runs: 60; cancelled 3.3%; re-gated SHAs 14 (14 extra runs).
- Fast tier (no smoke, geometry sweep, or selected-specs job ran): n=22, p50 11.7 min, p90 13.9 min.
- Full tier: n=36, p50 23.1 min, p90 29.1 min.
- Deploy push→live (successful pages.yml on claude/f1-game-project-26h3ng): n=52, p50 7.5 min, p90 30.3 min; superseded (cancelled) 5.
- DORA: deploy freq 30.5/day, lead time p50 7.5 min, change-fail 5.5%, MTTR p50 50.1 min.

## Merge path

Window 2026-11-29T04:57:45.370Z → 2026-12-02T04:57:45.370Z (72 h). Land → merge is the last `labeled: land` event to the merge; a train car's merge is its train's; a train PR's is created → merged.

| Route | n | p50 | p90 | max |
|---|---:|---:|---:|---:|
| Direct PR | 63 | 146.9 min | 1418.5 min | 1536.2 min |
| Train car | 188 | 189.4 min | 651.3 min | 1633.5 min |
| Train PR | 40 | 29.4 min | 39.7 min | 314.7 min |

- Merges: 251 PRs (3.49/h) plus 40 train PRs, in 103 merge commits; 28 clock-hours with none; longest gap 782 min (2026-11-29T04:57Z → 2026-11-29T17:59Z).
- Red tip (newest pages.yml run code-red; publish-platform failures and cancelled runs excluded, as the `base` row): 526.2 min, 12.2% of the window, 3 interval(s): 2026-11-29T18:08Z→2026-11-29T19:56Z b2a01c12, 2026-11-30T05:34Z→2026-11-30T10:23Z 23411a7a, 2026-11-30T22:38Z→2026-12-01T00:47Z b697ec80.
- land.yml: 1000 started, 365 skipped, 635 ran (2.2 per merge), 65 cancelled, 118 `Land retry` dispatches (0.4 per merge).
- Trains closed: 61: 40 merged, 12 red and halved (19.7%), 9 stale, 0 unknown (red: #7592, #7691, #7809, #7822, #7829, #7848, #7853, #7944, #8011, #8064, #8084, #8103).

### Land chain by hour (#7517 phase 0)

Gate runs are land.yml runs that started a `land-gate` job: wall is created → updated, work is the sum of their jobs' run time, queue entries are the jobs that ran.

| Hour | merges | land runs | per merge | gate runs | gate wall p50 / p90 | work p50 | queue entries | job wait p50 / p90 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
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
| 2026-11-30T17Z | 2 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-30T18Z | 1 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-30T20Z | 10 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-30T21Z | 5 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-11-30T22Z | 4 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-01T00Z | 2 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-01T01Z | 8 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-01T02Z | 5 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-01T03Z | 3 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-01T05Z | 13 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-01T06Z | 10 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-01T07Z | 3 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-01T08Z | 12 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-01T09Z | 13 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-01T10Z | 11 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-01T11Z | 19 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-01T12Z | 5 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-01T13Z | 1 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-01T17Z | 5 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-01T19Z | 14 | 62 | 4.4 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-01T20Z | 4 | 79 | 19.8 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-01T21Z | 0 | 42 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-01T22Z | 20 | 34 | 1.7 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-01T23Z | 18 | 59 | 3.3 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-02T00Z | 3 | 66 | 22 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-02T01Z | 3 | 86 | 28.7 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-02T02Z | 14 | 52 | 3.7 | 11 | 8.5 min / 11.6 min | 5.4 min | 4 | 0.3 min / 4.2 min |
| 2026-12-02T03Z | 10 | 92 | 9.2 | 39 | 9.3 min / 14.4 min | 5.8 min | 3 | 0.3 min / 1.8 min |
| 2026-12-02T04Z | 11 | 63 | 5.7 | 12 | 5.2 min / 6.5 min | 5 min | 3 | 0 min / 0.1 min |

## Compared with 2026-09-16

Source of the earlier column: docs/notes/AGENT-PROCESS-RESEARCH-2026-09-16.md §0. The speed-up plan's item 14 aimed at ≈ 8 min median push-to-live (from ≈ 14).
The ci.yml sample is the newest 60 completed runs on every branch. The pages.yml sample is the newest 60 completed runs on the deploy branch. When those runs fall in one afternoon, deploy frequency per day is that afternoon spread over the span, not a monthly rate, and a cancelled pages run is a train the next push replaced.

| Step | 2026-09-16 | This window |
|---|---|---|
| CI node-suites | 11.3 min median (40/40 runs, one serial job) | slowest slice per run p50 10.0 min (n=56) |
| CI smoke, slowest shard | slowest shard median 7.4 min, p90 14.5 min | p50 3.0 min, p90 4.2 min (n=37) |
| CI selected, slowest shard | agent-view 22–40 min; wake-lock 18.6 min | p50 8.3 min, p90 10.9 min (n=37) |
| Full tier wall | median 14.3 min, p90 19.3 (23 runs) | p50 23.1 min, p90 29.1 min (n=36) |
| Push → live | median ≈ 14 min, p90 28–44 min; target after the speed-ups ≈ 8 min | p50 7.5 min, p90 30.3 min (n=52) |
| Same-SHA re-gate | 12 of 60 runs (20%) | 14 of 60 runs (23.3%), 14 SHAs |
| Cancelled ci.yml runs | 9 of 59 (15%) | 3.3% of 60 |

cancelled runs may hide a real failure — a killed job runs no always() step
