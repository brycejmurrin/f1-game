# Process dashboard

Generated 2026-12-03T05:03Z. ci.yml runs in the window: 60 (2026-12-01T01:48Z → 2026-12-03T04:52Z).
Job percentiles use runs that finished success or failure. Cancelled jobs are counted and left out of the percentile. A family row is the slowest matrix cell of that family in each run; a bare rollup counts only when no cell ran. Tier walls are workflow updated_at minus run_started_at (queue plus jobs). A run that only printed the draft-skip notice is in neither tier.

## Jobs

| Job | n | p50 | p90 | max | fail | cancelled |
|---|---:|---:|---:|---:|---:|---:|
| CI | 43 | 0.2 min | 0.3 min | 0.4 min | 9 | 0 |
| CI (draft fast tier) | 16 | 0.1 min | 0.3 min | 0.3 min | 1 | 0 |
| Driving model (characterization traces) | 20 | 0.8 min | 0.8 min | 1.0 min | 0 | 0 |
| Emulated VR (IWER / xr-emulated) | 13 | 2.5 min | 2.9 min | 3.2 min | 0 | 0 |
| Parts option-resolution census | 60 | 0.3 min | 0.4 min | 1.0 min | 0 | 0 |
| Per-circuit geometry sweeps | 52 | 0.1 min | 0.1 min | 0.1 min | 1 | 0 |
| Per-circuit geometry sweeps (1of4) | 22 | 5.6 min | 7.0 min | 7.3 min | 1 | 0 |
| Per-circuit geometry sweeps (2of4) | 22 | 8.2 min | 8.6 min | 8.7 min | 0 | 0 |
| Per-circuit geometry sweeps (3of4) | 22 | 7.5 min | 9.6 min | 9.7 min | 0 | 0 |
| Per-circuit geometry sweeps (4of4) | 22 | 9.1 min | 11.5 min | 11.6 min | 0 | 0 |
| Pure-node unit suites (page-a) | 32 | 2.9 min | 3.5 min | 3.8 min | 0 | 0 |
| Pure-node unit suites (page-b) | 27 | 1.2 min | 1.5 min | 1.6 min | 0 | 0 |
| Pure-node unit suites (slow) | 30 | 6.1 min | 8.4 min | 8.7 min | 0 | 0 |
| Pure-node unit suites (vm-a1) | 48 | 3.9 min | 4.2 min | 5.0 min | 0 | 0 |
| Pure-node unit suites (vm-a2) | 38 | 2.1 min | 2.9 min | 3.5 min | 0 | 0 |
| Pure-node unit suites (vm-b1) | 48 | 5.9 min | 6.8 min | 9.1 min | 0 | 0 |
| Pure-node unit suites (vm-b2) | 47 | 12.7 min | 15.0 min | 21.8 min | 0 | 1 |
| Renderer specs on a real GPU (macos-latest, Metal) | 13 | 22.4 min | 24.5 min | 24.6 min | 0 | 1 |
| Select specs for this change | 60 | 0.6 min | 0.9 min | 1.5 min | 0 | 0 |
| Selected specs (verdict) | 59 | 0.2 min | 0.3 min | 0.3 min | 2 | 1 |
| Smoke (page boots, __apex responds) (1) | 44 | 3.1 min | 4.3 min | 5.0 min | 0 | 0 |
| Staged build boots (minified _site, as Pages ships it) | 44 | 3.8 min | 4.6 min | 5.1 min | 0 | 0 |
| Structural guards | 60 | 0.1 min | 0.1 min | 0.1 min | 8 | 0 |
| Structural guards (tooling A) | 60 | 2.6 min | 8.2 min | 9.2 min | 4 | 0 |
| Structural guards (tooling B) | 44 | 0.5 min | 5.2 min | 5.8 min | 4 | 0 |
| Structural guards (tooling C) | 60 | 1.3 min | 7.1 min | 8.0 min | 2 | 0 |
| Structural guards (tooling D) | 44 | 0.4 min | 5.3 min | 6.0 min | 1 | 0 |
| Workflow and shader lints | 60 | 0.5 min | 0.7 min | 0.8 min | 0 | 0 |

## Families

| Family | n | p50 | p90 | max |
|---|---:|---:|---:|---:|
| CI | 43 | 0.2 min | 0.3 min | 0.4 min |
| CI (draft fast tier) | 16 | 0.1 min | 0.3 min | 0.3 min |
| Driving model (characterization traces) | 20 | 0.8 min | 0.8 min | 1.0 min |
| Emulated VR (IWER / xr-emulated) | 13 | 2.5 min | 2.9 min | 3.2 min |
| Parts option-resolution census | 60 | 0.3 min | 0.4 min | 1.0 min |
| Per-circuit geometry sweeps | 22 | 9.3 min | 11.5 min | 11.6 min |
| Pure-node unit suites | 52 | 12.6 min | 14.6 min | 21.8 min |
| Renderer specs on a real GPU (macos-latest, Metal) | 13 | 22.4 min | 24.5 min | 24.6 min |
| Select specs for this change | 60 | 0.6 min | 0.9 min | 1.5 min |
| Selected specs (change-aware gate) | 44 | 9.3 min | 11.2 min | 15.9 min |
| Selected specs (verdict) | 59 | 0.2 min | 0.3 min | 0.3 min |
| Smoke (page boots, __apex responds) | 44 | 3.1 min | 4.3 min | 5.0 min |
| Staged build boots (minified _site, as Pages ships it) | 44 | 3.8 min | 4.6 min | 5.1 min |
| Structural guards | 60 | 2.7 min | 8.2 min | 9.2 min |
| Workflow and shader lints | 60 | 0.5 min | 0.7 min | 0.8 min |

## Runs and deploy

- ci.yml runs: 60; cancelled 1.7%; re-gated SHAs 14 (14 extra runs).
- Fast tier (no smoke, geometry sweep, or selected-specs job ran): n=16, p50 13.5 min, p90 15.5 min.
- Full tier: n=43, p50 23.1 min, p90 48.9 min.
- Deploy push→live (successful pages.yml on claude/f1-game-project-26h3ng): n=57, p50 6.2 min, p90 27.8 min; superseded (cancelled) 3.
- DORA: deploy freq 26.8/day, lead time p50 6.2 min, change-fail 0%, MTTR p50 n/a.

## Merge path

Window 2026-11-30T04:59:11.363Z → 2026-12-03T04:59:11.363Z (72 h). Land → merge is the last `labeled: land` event to the merge; a train car's merge is its train's; a train PR's is created → merged.

| Route | n | p50 | p90 | max |
|---|---:|---:|---:|---:|
| Direct PR | 38 | 160 min | 584 min | 786.5 min |
| Train car | 260 | 192.5 min | 597 min | 819.9 min |
| Train PR | 53 | 30.9 min | 42.4 min | 314.7 min |

- Merges: 298 PRs (4.14/h) plus 53 train PRs, in 91 merge commits; 25 clock-hours with none; longest gap 389.8 min (2026-12-02T21:20Z → 2026-12-03T03:50Z).
- Red tip (newest pages.yml run code-red; publish-platform failures and cancelled runs excluded, as the `base` row): 418.4 min, 9.7% of the window, 2 interval(s): 2026-11-30T05:34Z→2026-11-30T10:23Z 23411a7a, 2026-11-30T22:38Z→2026-12-01T00:47Z b697ec80.
- land.yml: 999 started, 389 skipped, 610 ran (1.7 per merge), 61 cancelled, 113 `Land retry` dispatches (0.3 per merge).
- Trains closed: 88: 53 merged, 22 red and halved (25%), 13 stale, 0 unknown (red: #7691, #7809, #7822, #7829, #7848, #7853, #7944, #8011, #8064, #8084, #8103, #8230, #8234, #8238, #8240, #8243, #8256, #8312, #8313, #8317, #8318, #8320).

### Land chain by hour (#7517 phase 0)

Gate runs are land.yml runs that started a `land-gate` job: wall is created → updated, work is the sum of their jobs' run time, queue entries are the jobs that ran.

| Hour | merges | land runs | per merge | gate runs | gate wall p50 / p90 | work p50 | queue entries | job wait p50 / p90 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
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
| 2026-12-01T19Z | 14 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-01T20Z | 4 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-01T22Z | 20 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-01T23Z | 18 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-02T00Z | 3 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-02T01Z | 3 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-02T02Z | 14 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-02T03Z | 10 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-02T04Z | 11 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-02T05Z | 18 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-02T06Z | 6 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-02T07Z | 8 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-02T10Z | 15 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-02T12Z | 13 | 7 | 0.5 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-02T13Z | 6 | 27 | 4.5 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-02T14Z | 4 | 43 | 10.8 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-02T15Z | 3 | 26 | 8.7 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-02T16Z | 0 | 37 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-02T17Z | 3 | 30 | 10 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-02T18Z | 0 | 12 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-02T19Z | 0 | 52 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-02T20Z | 10 | 66 | 6.6 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-02T21Z | 4 | 62 | 15.5 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-02T22Z | 0 | 49 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-02T23Z | 0 | 85 | n/a | 7 | 4.8 min / 13.4 min | 4.7 min | 4 | 0 min / 0.1 min |
| 2026-12-03T00Z | 0 | 33 | n/a | 11 | 5.2 min / 6.4 min | 4.9 min | 4 | 0 min / 0.1 min |
| 2026-12-03T01Z | 0 | 13 | n/a | 4 | 5.4 min / 8.2 min | 5.2 min | 3 | 0 min / 0.1 min |
| 2026-12-03T02Z | 0 | 15 | n/a | 6 | 5.3 min / 9.4 min | 5.1 min | 3 | 0 min / 0.1 min |
| 2026-12-03T03Z | 12 | 29 | 2.4 | 12 | 5.5 min / 9.3 min | 5.4 min | 3 | 0 min / 0.1 min |
| 2026-12-03T04Z | 0 | 24 | n/a | 7 | 5.3 min / 7.9 min | 5.1 min | 4 | 0 min / 0.1 min |

## Compared with 2026-09-16

Source of the earlier column: docs/notes/AGENT-PROCESS-RESEARCH-2026-09-16.md §0. The speed-up plan's item 14 aimed at ≈ 8 min median push-to-live (from ≈ 14).
The ci.yml sample is the newest 60 completed runs on every branch. The pages.yml sample is the newest 60 completed runs on the deploy branch. When those runs fall in one afternoon, deploy frequency per day is that afternoon spread over the span, not a monthly rate, and a cancelled pages run is a train the next push replaced.

| Step | 2026-09-16 | This window |
|---|---|---|
| CI node-suites | 11.3 min median (40/40 runs, one serial job) | slowest slice per run p50 12.6 min (n=52) |
| CI smoke, slowest shard | slowest shard median 7.4 min, p90 14.5 min | p50 3.1 min, p90 4.3 min (n=44) |
| CI selected, slowest shard | agent-view 22–40 min; wake-lock 18.6 min | p50 9.3 min, p90 11.2 min (n=44) |
| Full tier wall | median 14.3 min, p90 19.3 (23 runs) | p50 23.1 min, p90 48.9 min (n=43) |
| Push → live | median ≈ 14 min, p90 28–44 min; target after the speed-ups ≈ 8 min | p50 6.2 min, p90 27.8 min (n=57) |
| Same-SHA re-gate | 12 of 60 runs (20%) | 14 of 60 runs (23.3%), 14 SHAs |
| Cancelled ci.yml runs | 9 of 59 (15%) | 1.7% of 60 |

cancelled runs may hide a real failure — a killed job runs no always() step
