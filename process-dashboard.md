# Process dashboard

Generated 2026-12-04T05:01Z. ci.yml runs in the window: 60 (2026-12-01T23:40Z → 2026-12-04T04:50Z).
Job percentiles use runs that finished success or failure. Cancelled jobs are counted and left out of the percentile. A family row is the slowest matrix cell of that family in each run; a bare rollup counts only when no cell ran. Tier walls are workflow updated_at minus run_started_at (queue plus jobs). A run that only printed the draft-skip notice is in neither tier.

## Jobs

| Job | n | p50 | p90 | max | fail | cancelled |
|---|---:|---:|---:|---:|---:|---:|
| CI | 31 | 0.1 min | 0.2 min | 2.1 min | 3 | 0 |
| CI (draft fast tier) | 29 | 0.1 min | 0.2 min | 0.2 min | 1 | 0 |
| Driving model (characterization traces) | 13 | 0.7 min | 0.8 min | 0.8 min | 0 | 0 |
| Emulated VR (IWER / xr-emulated) | 7 | 2.6 min | 3.0 min | 3.0 min | 0 | 0 |
| Golden menus on a runner (nightly) | 1 | 1.8 min | 1.8 min | 1.8 min | 0 | 0 |
| Parts option-resolution census | 60 | 0.3 min | 0.4 min | 1.1 min | 0 | 0 |
| Per-circuit geometry sweeps | 52 | 0.1 min | 0.1 min | 0.1 min | 0 | 0 |
| Per-circuit geometry sweeps (1of4) | 6 | 6.6 min | 8.3 min | 8.3 min | 0 | 0 |
| Per-circuit geometry sweeps (2of4) | 6 | 7.5 min | 11.8 min | 11.8 min | 0 | 0 |
| Per-circuit geometry sweeps (3of4) | 6 | 7.1 min | 9.2 min | 9.2 min | 0 | 0 |
| Per-circuit geometry sweeps (4of4) | 6 | 6.5 min | 8.4 min | 8.4 min | 0 | 0 |
| Pure-node unit suites (page-a) | 19 | 3.0 min | 3.3 min | 3.3 min | 0 | 0 |
| Pure-node unit suites (page-b) | 16 | 1.2 min | 1.4 min | 1.5 min | 0 | 0 |
| Pure-node unit suites (slow) | 21 | 6.3 min | 8.5 min | 9.3 min | 0 | 0 |
| Pure-node unit suites (vm-a1) | 42 | 3.8 min | 4.1 min | 4.8 min | 0 | 0 |
| Pure-node unit suites (vm-a2) | 33 | 2.0 min | 2.4 min | 3.0 min | 0 | 0 |
| Pure-node unit suites (vm-b1) | 37 | 8.5 min | 10.7 min | 16.1 min | 0 | 0 |
| Pure-node unit suites (vm-b2) | 37 | 9.0 min | 11.9 min | 15.6 min | 0 | 0 |
| Renderer specs on a real GPU (macos-latest, Metal) | 1 | 21.6 min | 21.6 min | 21.6 min | 0 | 0 |
| Renderer specs on a real GPU (macos-latest, Metal) (1) | 6 | 12.1 min | 12.8 min | 12.8 min | 0 | 0 |
| Renderer specs on a real GPU (macos-latest, Metal) (2) | 6 | 7.7 min | 14.8 min | 14.8 min | 0 | 0 |
| Select specs for this change | 60 | 0.5 min | 0.7 min | 1.5 min | 0 | 0 |
| Selected specs (verdict) | 60 | 0.1 min | 0.2 min | 0.4 min | 2 | 0 |
| Smoke (page boots, __apex responds) (1) | 30 | 3.0 min | 4.1 min | 4.7 min | 0 | 0 |
| Smoke (page boots, __apex responds) (2) | 1 | 1.1 min | 1.1 min | 1.1 min | 0 | 0 |
| Smoke (page boots, __apex responds) (3) | 1 | 2.4 min | 2.4 min | 2.4 min | 0 | 0 |
| Smoke (page boots, __apex responds) (4) | 1 | 2.0 min | 2.0 min | 2.0 min | 0 | 0 |
| Staged build boots (minified _site, as Pages ships it) | 30 | 3.8 min | 4.6 min | 5.1 min | 0 | 0 |
| Structural guards | 60 | 0.1 min | 0.1 min | 0.1 min | 3 | 0 |
| Structural guards (tooling A) | 60 | 4.8 min | 8.4 min | 9.9 min | 2 | 0 |
| Structural guards (tooling B) | 31 | 0.4 min | 4.8 min | 5.7 min | 1 | 0 |
| Structural guards (tooling C) | 60 | 5.1 min | 7.9 min | 9.1 min | 0 | 0 |
| Structural guards (tooling D) | 31 | 0.4 min | 4.3 min | 6.1 min | 0 | 0 |
| Workflow and shader lints | 60 | 0.5 min | 0.6 min | 0.9 min | 0 | 0 |

## Families

| Family | n | p50 | p90 | max |
|---|---:|---:|---:|---:|
| CI | 31 | 0.1 min | 0.2 min | 2.1 min |
| CI (draft fast tier) | 29 | 0.1 min | 0.2 min | 0.2 min |
| Driving model (characterization traces) | 13 | 0.7 min | 0.8 min | 0.8 min |
| Emulated VR (IWER / xr-emulated) | 7 | 2.6 min | 3.0 min | 3.0 min |
| Golden menus on a runner (nightly) | 1 | 1.8 min | 1.8 min | 1.8 min |
| Parts option-resolution census | 60 | 0.3 min | 0.4 min | 1.1 min |
| Per-circuit geometry sweeps | 6 | 8.4 min | 11.8 min | 11.8 min |
| Pure-node unit suites | 45 | 9.4 min | 12.3 min | 16.1 min |
| Renderer specs on a real GPU (macos-latest, Metal) | 6 | 12.8 min | 14.8 min | 14.8 min |
| Select specs for this change | 60 | 0.5 min | 0.7 min | 1.5 min |
| Selected specs (change-aware gate) | 29 | 1.6 min | 11.6 min | 12.0 min |
| Selected specs (verdict) | 60 | 0.1 min | 0.2 min | 0.4 min |
| Smoke (page boots, __apex responds) | 30 | 3.0 min | 4.1 min | 4.7 min |
| Staged build boots (minified _site, as Pages ships it) | 30 | 3.8 min | 4.6 min | 5.1 min |
| Structural guards | 60 | 5.6 min | 8.5 min | 9.9 min |
| Workflow and shader lints | 60 | 0.5 min | 0.6 min | 0.9 min |

## Runs and deploy

- ci.yml runs: 60; cancelled 0%; re-gated SHAs 18 (18 extra runs).
- Fast tier (no smoke, geometry sweep, or selected-specs job ran): n=30, p50 10.8 min, p90 12.3 min.
- Full tier: n=30, p50 12.3 min, p90 28.1 min.
- Deploy push→live (successful pages.yml on claude/f1-game-project-26h3ng): n=59, p50 5.6 min, p90 10.7 min; superseded (cancelled) 1.
- DORA: deploy freq 26.6/day, lead time p50 5.6 min, change-fail 0%, MTTR p50 n/a.

## Merge path

Window 2026-12-01T04:53:53.217Z → 2026-12-04T04:53:53.217Z (72 h). Land → merge is the last `labeled: land` event to the merge; a train car's merge is its train's; a train PR's is created → merged.

| Route | n | p50 | p90 | max |
|---|---:|---:|---:|---:|
| Direct PR | 1 | 71.6 min | 71.6 min | 71.6 min |
| Train car | 397 | 152.2 min | 581.4 min | 1188.1 min |
| Train PR | 79 | 30.9 min | 42.9 min | 74.1 min |

- Merges: 399 PRs (5.54/h) plus 79 train PRs, in 81 merge commits; 20 clock-hours with none; longest gap 389.8 min (2026-12-02T21:20Z → 2026-12-03T03:50Z).
- Red tip (newest pages.yml run code-red; publish-platform failures and cancelled runs excluded, as the `base` row): 0 min, 0% of the window, 0 interval(s).
- land.yml: 994 started, 416 skipped, 578 ran (1.2 per merge), 63 cancelled, 69 `Land retry` dispatches (0.1 per merge).
- Trains closed: 115: 79 merged, 24 red and halved (20.9%), 12 stale, 0 unknown (red: #7848, #7853, #7944, #8011, #8064, #8084, #8103, #8230, #8234, #8238, #8240, #8243, #8256, #8312, #8313, #8317, #8318, #8320, #8321, #8323, #8403, #8408, #8476, #8484).
- Car green → first board (max(land, last green ci.yml) → the first train that listed it): n 393, p50 44.2 min, p90 263.4 min, max 754.4 min; 104 with no green read (from land).
- Latent red (merge of the commit a fixer names → the red it fixed): none measured.
- Runner minutes (sum of job run time, runs created in the window): 82597.2 min, **207 per merged PR** (ci.yml 79718.4 in 997 runs, 917 estimated; pages.yml 2073.6 in 83; land.yml 805.2 in 578, 404 estimated).
- ci.yml by route: direct 117.5 (58.8 per PR), fixer 0, car 48622 (122.5 per car), train 26681 in 94 runs (283.8 per run, 67.2 per car), other 4298 (heads not merged in the window).

### Land chain by hour (#7517 phase 0)

Gate runs are land.yml runs that started a `land-gate` job: wall is created → updated, work is the sum of their jobs' run time, queue entries are the jobs that ran.

| Hour | merges | land runs | per merge | gate runs | gate wall p50 / p90 | work p50 | queue entries | job wait p50 / p90 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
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
| 2026-12-02T12Z | 13 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-02T13Z | 6 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-02T14Z | 4 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-02T15Z | 3 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-02T17Z | 3 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-02T20Z | 10 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-02T21Z | 4 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-03T03Z | 12 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-03T06Z | 9 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-03T07Z | 5 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-03T08Z | 11 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-03T09Z | 9 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-03T10Z | 8 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-03T11Z | 21 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-03T13Z | 8 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-03T14Z | 2 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-03T15Z | 3 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-03T17Z | 5 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-03T18Z | 9 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-03T19Z | 12 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-03T20Z | 11 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-03T21Z | 6 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-03T22Z | 3 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-03T23Z | 11 | 86 | 7.8 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-04T00Z | 15 | 86 | 5.7 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-04T01Z | 13 | 121 | 9.3 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-04T02Z | 10 | 93 | 9.3 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-04T03Z | 8 | 118 | 14.8 | 36 | 4.1 min / 6.5 min | 3.6 min | 4 | 0 min / 0.1 min |
| 2026-12-04T04Z | 8 | 74 | 9.3 | 11 | 3.6 min / 4.9 min | 2.6 min | 5 | 0 min / 0.4 min |

## Compared with 2026-09-16

Source of the earlier column: docs/notes/AGENT-PROCESS-RESEARCH-2026-09-16.md §0. The speed-up plan's item 14 aimed at ≈ 8 min median push-to-live (from ≈ 14).
The ci.yml sample is the newest 60 completed runs on every branch. The pages.yml sample is the newest 60 completed runs on the deploy branch. When those runs fall in one afternoon, deploy frequency per day is that afternoon spread over the span, not a monthly rate, and a cancelled pages run is a train the next push replaced.

| Step | 2026-09-16 | This window |
|---|---|---|
| CI node-suites | 11.3 min median (40/40 runs, one serial job) | slowest slice per run p50 9.4 min (n=45) |
| CI smoke, slowest shard | slowest shard median 7.4 min, p90 14.5 min | p50 3.0 min, p90 4.1 min (n=30) |
| CI selected, slowest shard | agent-view 22–40 min; wake-lock 18.6 min | p50 1.6 min, p90 11.6 min (n=29) |
| Full tier wall | median 14.3 min, p90 19.3 (23 runs) | p50 12.3 min, p90 28.1 min (n=30) |
| Push → live | median ≈ 14 min, p90 28–44 min; target after the speed-ups ≈ 8 min | p50 5.6 min, p90 10.7 min (n=59) |
| Same-SHA re-gate | 12 of 60 runs (20%) | 18 of 60 runs (30%), 18 SHAs |
| Cancelled ci.yml runs | 9 of 59 (15%) | 0% of 60 |

cancelled runs may hide a real failure — a killed job runs no always() step
