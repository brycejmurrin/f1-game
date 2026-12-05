# Process dashboard

Generated 2026-12-05T05:01Z. ci.yml runs in the window: 60 (2026-12-03T09:56Z → 2026-12-05T04:33Z).
Job percentiles use runs that finished success or failure. Cancelled jobs are counted and left out of the percentile. A family row is the slowest matrix cell of that family in each run; a bare rollup counts only when no cell ran. Tier walls are workflow updated_at minus run_started_at (queue plus jobs). A run that only printed the draft-skip notice is in neither tier.

## Jobs

| Job | n | p50 | p90 | max | fail | cancelled |
|---|---:|---:|---:|---:|---:|---:|
| CI | 36 | 0.1 min | 0.1 min | 0.3 min | 2 | 0 |
| CI (draft fast tier) | 23 | 0.1 min | 0.2 min | 0.3 min | 0 | 0 |
| Driving model (characterization traces) | 6 | 0.7 min | 0.8 min | 0.8 min | 0 | 0 |
| Emulated VR (IWER / xr-emulated) | 9 | 2.5 min | 3.2 min | 3.2 min | 0 | 0 |
| Parts option-resolution census | 60 | 0.3 min | 0.4 min | 1.1 min | 0 | 0 |
| Per-circuit geometry sweeps | 54 | 0.1 min | 0.1 min | 0.4 min | 0 | 1 |
| Per-circuit geometry sweeps (1of4) | 10 | 6.5 min | 8.0 min | 8.3 min | 0 | 1 |
| Per-circuit geometry sweeps (2of4) | 10 | 8.6 min | 9.3 min | 11.7 min | 0 | 1 |
| Per-circuit geometry sweeps (3of4) | 10 | 11.8 min | 12.1 min | 12.2 min | 0 | 1 |
| Per-circuit geometry sweeps (4of4) | 10 | 7.5 min | 9.6 min | 9.6 min | 0 | 1 |
| Pure-node unit suites (page-a) | 32 | 2.6 min | 3.3 min | 4.0 min | 0 | 0 |
| Pure-node unit suites (page-b) | 12 | 1.2 min | 1.6 min | 1.7 min | 0 | 0 |
| Pure-node unit suites (slow) | 23 | 6.1 min | 8.6 min | 8.9 min | 0 | 1 |
| Pure-node unit suites (vm-a1) | 40 | 2.9 min | 4.2 min | 4.9 min | 0 | 1 |
| Pure-node unit suites (vm-a2) | 23 | 2.1 min | 2.4 min | 3.3 min | 0 | 0 |
| Pure-node unit suites (vm-b1) | 43 | 0.5 min | 11.8 min | 17.7 min | 0 | 1 |
| Pure-node unit suites (vm-b2) | 45 | 9.3 min | 11.8 min | 16.6 min | 0 | 1 |
| Renderer specs on a real GPU (macos-latest, Metal) (1) | 7 | 12.0 min | 13.7 min | 13.7 min | 0 | 1 |
| Renderer specs on a real GPU (macos-latest, Metal) (2) | 7 | 12.9 min | 15.1 min | 15.1 min | 0 | 1 |
| Select specs for this change | 60 | 0.6 min | 0.7 min | 1.1 min | 0 | 0 |
| Selected specs (verdict) | 59 | 0.1 min | 0.3 min | 0.4 min | 2 | 1 |
| Smoke (page boots, __apex responds) (1) | 37 | 3.2 min | 4.4 min | 4.5 min | 0 | 0 |
| Staged build boots (minified _site, as Pages ships it) | 37 | 3.5 min | 4.5 min | 4.7 min | 0 | 0 |
| Structural guards | 59 | 0.1 min | 0.1 min | 0.1 min | 0 | 1 |
| Structural guards (tooling A) | 60 | 3.4 min | 7.9 min | 9.3 min | 0 | 0 |
| Structural guards (tooling B) | 36 | 0.6 min | 6.3 min | 7.1 min | 0 | 1 |
| Structural guards (tooling C) | 60 | 3.3 min | 7.5 min | 8.2 min | 0 | 0 |
| Structural guards (tooling D) | 37 | 0.5 min | 4.8 min | 6.0 min | 0 | 0 |
| Workflow and shader lints | 60 | 0.5 min | 0.7 min | 0.9 min | 0 | 0 |

## Families

| Family | n | p50 | p90 | max |
|---|---:|---:|---:|---:|
| CI | 36 | 0.1 min | 0.1 min | 0.3 min |
| CI (draft fast tier) | 23 | 0.1 min | 0.2 min | 0.3 min |
| Driving model (characterization traces) | 6 | 0.7 min | 0.8 min | 0.8 min |
| Emulated VR (IWER / xr-emulated) | 9 | 2.5 min | 3.2 min | 3.2 min |
| Parts option-resolution census | 60 | 0.3 min | 0.4 min | 1.1 min |
| Per-circuit geometry sweeps | 10 | 11.8 min | 12.1 min | 12.2 min |
| Pure-node unit suites | 52 | 8.1 min | 12.4 min | 17.7 min |
| Renderer specs on a real GPU (macos-latest, Metal) | 7 | 13.3 min | 15.1 min | 15.1 min |
| Select specs for this change | 60 | 0.6 min | 0.7 min | 1.1 min |
| Selected specs (change-aware gate) | 13 | 10.8 min | 11.5 min | 11.5 min |
| Selected specs (verdict) | 59 | 0.1 min | 0.3 min | 0.4 min |
| Smoke (page boots, __apex responds) | 37 | 3.2 min | 4.4 min | 4.5 min |
| Staged build boots (minified _site, as Pages ships it) | 37 | 3.5 min | 4.5 min | 4.7 min |
| Structural guards | 60 | 3.5 min | 8.1 min | 9.3 min |
| Workflow and shader lints | 60 | 0.5 min | 0.7 min | 0.9 min |

## Runs and deploy

- ci.yml runs: 60; cancelled 1.7%; re-gated SHAs 16 (16 extra runs).
- Fast tier (no smoke, geometry sweep, or selected-specs job ran): n=23, p50 11.1 min, p90 11.9 min.
- Full tier: n=36, p50 10.4 min, p90 17.7 min.
- Deploy push→live (successful pages.yml on claude/f1-game-project-26h3ng): n=59, p50 5.3 min, p90 13.5 min; superseded (cancelled) 1.
- DORA: deploy freq 33.2/day, lead time p50 5.3 min, change-fail 0%, MTTR p50 n/a.

## Merge path

Window 2026-12-02T04:54:05.344Z → 2026-12-05T04:54:05.344Z (72 h). Land → merge is the last `labeled: land` event to the merge; a train car's merge is its train's; a train PR's is created → merged.

| Route | n | p50 | p90 | max |
|---|---:|---:|---:|---:|
| Direct PR | 0 | n/a | n/a | n/a |
| Train car | 366 | 105.6 min | 464.4 min | 1188.1 min |
| Train PR | 83 | 27.2 min | 37.5 min | 54.2 min |

- Merges: 367 PRs (5.1/h) plus 83 train PRs, in 84 merge commits; 23 clock-hours with none; longest gap 389.8 min (2026-12-02T21:20Z → 2026-12-03T03:50Z).
- Red tip (newest pages.yml run code-red; publish-platform failures and cancelled runs excluded, as the `base` row): 0 min, 0% of the window, 0 interval(s).
- land.yml: 1000 started, 398 skipped, 602 ran (1.3 per merge), 34 cancelled, 95 `Land retry` dispatches (0.2 per merge).
- Trains closed: 122: 83 merged, 25 red and halved (20.5%), 14 stale, 0 unknown (red: #8230, #8234, #8238, #8240, #8243, #8256, #8312, #8313, #8317, #8318, #8320, #8321, #8323, #8403, #8408, #8476, #8484, #8601, #8629, #8630, #8631, #8707, #8710, #8750, #8752).
- Car green → first board (max(land, last green ci.yml) → the first train that listed it): n 353, p50 33.9 min, p90 143.4 min, max 616.1 min; 62 with no green read (from land).
- Latent red (merge of the commit a fixer names → the red it fixed): none measured.
- Runner minutes (sum of job run time, runs created in the window): 51714.4 min, **140.9 per merged PR** (ci.yml 49241.9 in 1000 runs, 920 estimated; pages.yml 1858.4 in 83; land.yml 614.1 in 602, 403 estimated).
- ci.yml by route: direct 66.3 (66.3 per PR), fixer 0, car 29066 (79.4 per car), train 19468 in 102 runs (190.9 per run, 53.2 per car), other 641.5 (heads not merged in the window).

### Land chain by hour (#7517 phase 0)

Gate runs are land.yml runs that started a `land-gate` job: wall is created → updated, work is the sum of their jobs' run time, queue entries are the jobs that ran.

| Hour | merges | land runs | per merge | gate runs | gate wall p50 / p90 | work p50 | queue entries | job wait p50 / p90 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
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
| 2026-12-03T23Z | 11 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-04T00Z | 15 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-04T01Z | 13 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-04T02Z | 10 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-04T03Z | 8 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-04T04Z | 8 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-04T05Z | 15 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-04T06Z | 15 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-04T07Z | 5 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-04T08Z | 9 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-04T10Z | 3 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-04T15Z | 19 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-04T17Z | 0 | 53 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-04T18Z | 5 | 62 | 12.4 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-04T19Z | 28 | 50 | 1.8 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-04T20Z | 9 | 90 | 10 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-04T21Z | 12 | 82 | 6.8 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-04T22Z | 0 | 23 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-04T23Z | 9 | 83 | 9.2 | 2 | 3.7 min / 4.2 min | 2.9 min | 4 | 0.1 min / 0.7 min |
| 2026-12-05T00Z | 4 | 46 | 11.5 | 9 | 5.3 min / 7.8 min | 3.7 min | 4 | 0 min / 1.1 min |
| 2026-12-05T01Z | 14 | 30 | 2.1 | 4 | 3.2 min / 5.5 min | 3 min | 4 | 0 min / 0.1 min |
| 2026-12-05T02Z | 7 | 52 | 7.4 | 2 | 3.2 min / 3.5 min | 3 min | 4 | 0 min / 0.1 min |
| 2026-12-05T03Z | 5 | 18 | 3.6 | 1 | 4 min / 4 min | 3.7 min | 4 | 0 min / 0.1 min |
| 2026-12-05T04Z | 2 | 13 | 6.5 | 1 | 3.2 min / 3.2 min | 3 min | 4 | 0 min / 0.1 min |

## Compared with 2026-09-16

Source of the earlier column: docs/notes/AGENT-PROCESS-RESEARCH-2026-09-16.md §0. The speed-up plan's item 14 aimed at ≈ 8 min median push-to-live (from ≈ 14).
The ci.yml sample is the newest 60 completed runs on every branch. The pages.yml sample is the newest 60 completed runs on the deploy branch. When those runs fall in one afternoon, deploy frequency per day is that afternoon spread over the span, not a monthly rate, and a cancelled pages run is a train the next push replaced.

| Step | 2026-09-16 | This window |
|---|---|---|
| CI node-suites | 11.3 min median (40/40 runs, one serial job) | slowest slice per run p50 8.1 min (n=52) |
| CI smoke, slowest shard | slowest shard median 7.4 min, p90 14.5 min | p50 3.2 min, p90 4.4 min (n=37) |
| CI selected, slowest shard | agent-view 22–40 min; wake-lock 18.6 min | p50 10.8 min, p90 11.5 min (n=13) |
| Full tier wall | median 14.3 min, p90 19.3 (23 runs) | p50 10.4 min, p90 17.7 min (n=36) |
| Push → live | median ≈ 14 min, p90 28–44 min; target after the speed-ups ≈ 8 min | p50 5.3 min, p90 13.5 min (n=59) |
| Same-SHA re-gate | 12 of 60 runs (20%) | 16 of 60 runs (26.7%), 16 SHAs |
| Cancelled ci.yml runs | 9 of 59 (15%) | 1.7% of 60 |

cancelled runs may hide a real failure — a killed job runs no always() step
