# Process dashboard

Generated 2026-12-08T05:00Z. ci.yml runs in the window: 60 (2026-12-06T18:26Z → 2026-12-08T04:49Z).
Job percentiles use runs that finished success or failure. Cancelled jobs are counted and left out of the percentile. A family row is the slowest matrix cell of that family in each run; a bare rollup counts only when no cell ran. Tier walls are workflow updated_at minus run_started_at (queue plus jobs). A run that only printed the draft-skip notice is in neither tier.

## Jobs

| Job | n | p50 | p90 | max | fail | cancelled |
|---|---:|---:|---:|---:|---:|---:|
| CI | 34 | 0.1 min | 0.2 min | 0.3 min | 0 | 0 |
| CI (draft fast tier) | 26 | 0.1 min | 0.1 min | 0.2 min | 0 | 0 |
| Driving model (characterization traces) | 12 | 0.7 min | 0.9 min | 1.0 min | 0 | 0 |
| Parts option-resolution census | 60 | 0.3 min | 0.5 min | 1.2 min | 0 | 0 |
| Per-circuit geometry sweeps | 56 | 0.1 min | 0.1 min | 0.1 min | 0 | 0 |
| Per-circuit geometry sweeps (1of4) | 14 | 5.0 min | 8.1 min | 8.3 min | 0 | 0 |
| Per-circuit geometry sweeps (2of4) | 14 | 5.1 min | 8.6 min | 8.8 min | 0 | 0 |
| Per-circuit geometry sweeps (3of4) | 14 | 6.6 min | 11.8 min | 11.8 min | 0 | 0 |
| Per-circuit geometry sweeps (4of4) | 14 | 5.5 min | 9.8 min | 10.1 min | 0 | 0 |
| Pure-node unit suites (page-a) | 22 | 3.0 min | 3.5 min | 4.1 min | 0 | 0 |
| Pure-node unit suites (page-b) | 16 | 1.3 min | 1.4 min | 1.5 min | 0 | 0 |
| Pure-node unit suites (slow) | 19 | 5.0 min | 8.8 min | 8.9 min | 0 | 0 |
| Pure-node unit suites (vm-a1) | 35 | 2.9 min | 4.3 min | 5.0 min | 0 | 0 |
| Pure-node unit suites (vm-a2) | 34 | 1.0 min | 2.3 min | 2.7 min | 0 | 0 |
| Pure-node unit suites (vm-b1) | 37 | 8.0 min | 11.3 min | 13.2 min | 0 | 0 |
| Pure-node unit suites (vm-b2) | 39 | 8.6 min | 11.5 min | 18.4 min | 0 | 0 |
| Renderer specs on a real GPU (macos-latest, Metal) (1) | 5 | 11.6 min | 12.9 min | 12.9 min | 0 | 0 |
| Renderer specs on a real GPU (macos-latest, Metal) (2) | 5 | 14.0 min | 15.1 min | 15.1 min | 0 | 0 |
| Select specs for this change | 60 | 0.5 min | 0.7 min | 1.0 min | 0 | 0 |
| Selected specs (verdict) | 60 | 0.1 min | 0.2 min | 0.3 min | 0 | 0 |
| Smoke (page boots, __apex responds) (1) | 33 | 2.7 min | 4.0 min | 4.4 min | 0 | 0 |
| Staged build boots (minified _site, as Pages ships it) | 33 | 3.3 min | 4.3 min | 5.0 min | 0 | 0 |
| Structural guards | 60 | 0.1 min | 0.1 min | 0.1 min | 0 | 0 |
| Structural guards (tooling A) | 60 | 2.7 min | 7.6 min | 9.3 min | 0 | 0 |
| Structural guards (tooling B) | 34 | 0.4 min | 6.2 min | 7.4 min | 0 | 0 |
| Structural guards (tooling C) | 60 | 2.5 min | 8.0 min | 9.0 min | 0 | 0 |
| Structural guards (tooling D) | 34 | 0.4 min | 4.8 min | 6.0 min | 0 | 0 |
| Workflow and shader lints | 60 | 0.5 min | 0.7 min | 0.8 min | 0 | 0 |

## Families

| Family | n | p50 | p90 | max |
|---|---:|---:|---:|---:|
| CI | 34 | 0.1 min | 0.2 min | 0.3 min |
| CI (draft fast tier) | 26 | 0.1 min | 0.1 min | 0.2 min |
| Driving model (characterization traces) | 12 | 0.7 min | 0.9 min | 1.0 min |
| Parts option-resolution census | 60 | 0.3 min | 0.5 min | 1.2 min |
| Per-circuit geometry sweeps | 14 | 7.1 min | 11.8 min | 11.8 min |
| Pure-node unit suites | 42 | 6.7 min | 12.9 min | 18.4 min |
| Renderer specs on a real GPU (macos-latest, Metal) | 5 | 14.0 min | 15.1 min | 15.1 min |
| Select specs for this change | 60 | 0.5 min | 0.7 min | 1.0 min |
| Selected specs (change-aware gate) | 6 | 10.9 min | 11.3 min | 11.3 min |
| Selected specs (verdict) | 60 | 0.1 min | 0.2 min | 0.3 min |
| Smoke (page boots, __apex responds) | 33 | 2.7 min | 4.0 min | 4.4 min |
| Staged build boots (minified _site, as Pages ships it) | 33 | 3.3 min | 4.3 min | 5.0 min |
| Structural guards | 60 | 2.8 min | 8.0 min | 9.3 min |
| Workflow and shader lints | 60 | 0.5 min | 0.7 min | 0.8 min |

## Runs and deploy

- ci.yml runs: 60; cancelled 0%; re-gated SHAs 17 (17 extra runs).
- Fast tier (no smoke, geometry sweep, or selected-specs job ran): n=27, p50 11.3 min, p90 12.9 min.
- Full tier: n=33, p50 7.1 min, p90 19.2 min.
- Deploy push→live (successful pages.yml on claude/f1-game-project-26h3ng): n=60, p50 4.9 min, p90 7.4 min; superseded (cancelled) 0.
- DORA: deploy freq 41.9/day, lead time p50 4.9 min, change-fail 0%, MTTR p50 n/a.

## Merge path

Window 2026-12-05T04:53:39.240Z → 2026-12-08T04:53:39.240Z (72 h). Land → merge is the last `labeled: land` event to the merge; a train car's merge is its train's; a train PR's is created → merged.

| Route | n | p50 | p90 | max |
|---|---:|---:|---:|---:|
| Direct PR | 0 | n/a | n/a | n/a |
| Train car | 313 | 53.8 min | 148.6 min | 1250.2 min |
| Train PR | 91 | 21.5 min | 25.3 min | 28.8 min |

- Merges: 313 PRs (4.35/h) plus 91 train PRs, in 91 merge commits; 28 clock-hours with none; longest gap 615.7 min (2026-12-05T12:01Z → 2026-12-05T22:17Z).
- Red tip (newest pages.yml run code-red; publish-platform failures and cancelled runs excluded, as the `base` row): 0 min, 0% of the window, 0 interval(s).
- land.yml: 995 started, 424 skipped, 571 ran (1.4 per merge), 82 cancelled, 83 `Land retry` dispatches (0.2 per merge).
- Trains closed: 105: 91 merged, 8 red and halved (7.6%), 6 stale, 0 unknown (red: #8825, #8829, #8901, #8902, #8910, #8911, #8912, #9181).
- Car green → first board (max(land, last green ci.yml) → the first train that listed it): n 310, p50 19.6 min, p90 47.8 min, max 1239.6 min; 1 with no green read (from land).
- Latent red (merge of the commit a fixer names → the red it fixed): none measured.
- Runner minutes (sum of job run time, runs created in the window): 56423.2 min, **180.3 per merged PR** (ci.yml 54906.7 in 948 runs, 868 estimated; pages.yml 1081.4 in 91; land.yml 435.1 in 571, 379 estimated).
- ci.yml by route: direct 0 (n/a per PR), fixer 0, car 19108.6 (61 per car), train 35174.3 in 106 runs (331.8 per run, 112.4 per car), other 623.8 (heads not merged in the window).

### Land chain by hour (#7517 phase 0)

Gate runs are land.yml runs that started a `land-gate` job: wall is created → updated, work is the sum of their jobs' run time, queue entries are the jobs that ran.

| Hour | merges | land runs | per merge | gate runs | gate wall p50 / p90 | work p50 | queue entries | job wait p50 / p90 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 2026-12-05T10Z | 2 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-05T11Z | 4 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-05T12Z | 2 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-05T22Z | 2 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-05T23Z | 6 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-06T00Z | 10 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-06T01Z | 6 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-06T02Z | 5 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-06T03Z | 19 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-06T04Z | 2 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-06T05Z | 15 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-06T06Z | 5 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-06T07Z | 3 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-06T08Z | 15 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-06T09Z | 10 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-06T10Z | 3 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-06T16Z | 4 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-06T17Z | 2 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-06T18Z | 9 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-06T19Z | 3 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-06T23Z | 18 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-07T01Z | 5 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-07T02Z | 8 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-07T03Z | 2 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-07T04Z | 10 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-07T05Z | 14 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-07T06Z | 2 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-07T07Z | 15 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-07T08Z | 12 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-07T09Z | 17 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-07T10Z | 11 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-07T11Z | 4 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-07T12Z | 4 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-07T17Z | 12 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-07T18Z | 11 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-07T20Z | 6 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-07T21Z | 24 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-07T22Z | 14 | 0 | 0 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-07T23Z | 10 | 26 | 2.6 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-08T00Z | 20 | 83 | 4.2 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-08T01Z | 6 | 154 | 25.7 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-08T02Z | 26 | 156 | 6 | 4 | 0.2 min / 6.1 min | 0.1 min | 5 | 0 min / 0.1 min |
| 2026-12-08T03Z | 10 | 89 | 8.9 | 11 | 2.9 min / 6.6 min | 2.7 min | 5 | 0 min / 0.1 min |
| 2026-12-08T04Z | 16 | 63 | 3.9 | 3 | 3.7 min / 3.8 min | 3.5 min | 4 | 0 min / 0.1 min |

## Compared with 2026-09-16

Source of the earlier column: docs/notes/AGENT-PROCESS-RESEARCH-2026-09-16.md §0. The speed-up plan's item 14 aimed at ≈ 8 min median push-to-live (from ≈ 14).
The ci.yml sample is the newest 60 completed runs on every branch. The pages.yml sample is the newest 60 completed runs on the deploy branch. When those runs fall in one afternoon, deploy frequency per day is that afternoon spread over the span, not a monthly rate, and a cancelled pages run is a train the next push replaced.

| Step | 2026-09-16 | This window |
|---|---|---|
| CI node-suites | 11.3 min median (40/40 runs, one serial job) | slowest slice per run p50 6.7 min (n=42) |
| CI smoke, slowest shard | slowest shard median 7.4 min, p90 14.5 min | p50 2.7 min, p90 4.0 min (n=33) |
| CI selected, slowest shard | agent-view 22–40 min; wake-lock 18.6 min | p50 10.9 min, p90 11.3 min (n=6) |
| Full tier wall | median 14.3 min, p90 19.3 (23 runs) | p50 7.1 min, p90 19.2 min (n=33) |
| Push → live | median ≈ 14 min, p90 28–44 min; target after the speed-ups ≈ 8 min | p50 4.9 min, p90 7.4 min (n=60) |
| Same-SHA re-gate | 12 of 60 runs (20%) | 17 of 60 runs (28.3%), 17 SHAs |
| Cancelled ci.yml runs | 9 of 59 (15%) | 0% of 60 |

cancelled runs may hide a real failure — a killed job runs no always() step
