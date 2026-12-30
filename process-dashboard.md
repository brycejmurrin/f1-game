# Process dashboard

Generated 2026-12-30T04:54Z. ci.yml runs in the window: 60 (2026-12-25T12:24Z → 2026-12-30T04:50Z).
Job percentiles use runs that finished success or failure. Cancelled jobs are counted and left out of the percentile. A family row is the slowest matrix cell of that family in each run; a bare rollup counts only when no cell ran. Tier walls are workflow updated_at minus run_started_at (queue plus jobs). A run that only printed the draft-skip notice is in neither tier.

## Jobs

| Job | n | p50 | p90 | max | fail | cancelled |
|---|---:|---:|---:|---:|---:|---:|
| CI | 25 | 0.1 min | 0.2 min | 0.2 min | 0 | 0 |
| CI (draft fast tier) | 23 | 0.1 min | 0.2 min | 0.2 min | 0 | 1 |
| Changed circuits against their limits (draft) | 1 | 0.8 min | 0.8 min | 0.8 min | 1 | 0 |
| Driving model (characterization traces) | 2 | 0.7 min | 0.8 min | 0.8 min | 0 | 3 |
| Parts option-resolution census | 57 | 0.4 min | 0.5 min | 1.2 min | 0 | 3 |
| Per-circuit geometry sweeps | 45 | 0.1 min | 0.1 min | 0.1 min | 0 | 5 |
| Per-circuit geometry sweeps (1of4) | 2 | 9.2 min | 9.8 min | 9.8 min | 0 | 0 |
| Per-circuit geometry sweeps (2of4) | 2 | 9.5 min | 10.6 min | 10.6 min | 0 | 0 |
| Per-circuit geometry sweeps (3of4) | 2 | 8.6 min | 8.7 min | 8.7 min | 0 | 0 |
| Per-circuit geometry sweeps (4of4) | 2 | 8.3 min | 9.6 min | 9.6 min | 0 | 0 |
| Plan node unit slices | 57 | 0.5 min | 0.6 min | 0.7 min | 0 | 3 |
| Pure-node unit suites (page-a) | 6 | 3.0 min | 4.4 min | 4.4 min | 0 | 0 |
| Pure-node unit suites (page-b) | 3 | 1.4 min | 1.4 min | 1.4 min | 0 | 0 |
| Pure-node unit suites (slow) | 8 | 3.8 min | 12.2 min | 12.2 min | 0 | 0 |
| Pure-node unit suites (vm-a1) | 35 | 4.8 min | 6.7 min | 7.6 min | 0 | 4 |
| Pure-node unit suites (vm-a2) | 30 | 1.9 min | 3.2 min | 3.7 min | 0 | 1 |
| Pure-node unit suites (vm-b1) | 28 | 0.6 min | 9.4 min | 10.8 min | 0 | 5 |
| Pure-node unit suites (vm-b2) | 27 | 12.5 min | 17.9 min | 18.3 min | 0 | 6 |
| Pure-node unit suites (vm-b3) | 27 | 0.6 min | 12.6 min | 14.5 min | 0 | 6 |
| Select specs for this change | 58 | 0.5 min | 0.7 min | 1.0 min | 0 | 2 |
| Selected specs (verdict) | 49 | 0.1 min | 0.2 min | 0.3 min | 0 | 11 |
| Smoke (page boots, __apex responds) (1) | 10 | 2.7 min | 3.1 min | 3.5 min | 0 | 0 |
| Staged build boots (minified _site, as Pages ships it) | 10 | 2.9 min | 3.5 min | 3.7 min | 0 | 2 |
| Structural guards | 49 | 0.1 min | 0.1 min | 0.1 min | 0 | 11 |
| Structural guards (tooling A) | 55 | 4.7 min | 13.7 min | 15.8 min | 0 | 5 |
| Structural guards (tooling B) | 25 | 0.5 min | 8.1 min | 8.2 min | 0 | 1 |
| Structural guards (tooling C) | 51 | 3.9 min | 12.9 min | 17.1 min | 0 | 9 |
| Structural guards (tooling D) | 25 | 0.5 min | 9.3 min | 9.6 min | 0 | 1 |
| Workflow and shader lints | 58 | 0.5 min | 0.7 min | 0.8 min | 0 | 2 |
| ci-freeze | 59 | 0.1 min | 0.2 min | 0.2 min | 0 | 1 |

## Families

| Family | n | p50 | p90 | max |
|---|---:|---:|---:|---:|
| CI | 25 | 0.1 min | 0.2 min | 0.2 min |
| CI (draft fast tier) | 23 | 0.1 min | 0.2 min | 0.2 min |
| Changed circuits against their limits (draft) | 1 | 0.8 min | 0.8 min | 0.8 min |
| Driving model (characterization traces) | 2 | 0.7 min | 0.8 min | 0.8 min |
| Parts option-resolution census | 57 | 0.4 min | 0.5 min | 1.2 min |
| Per-circuit geometry sweeps | 2 | 9.5 min | 10.6 min | 10.6 min |
| Plan node unit slices | 57 | 0.5 min | 0.6 min | 0.7 min |
| Pure-node unit suites | 39 | 7.6 min | 17.9 min | 18.3 min |
| Select specs for this change | 58 | 0.5 min | 0.7 min | 1.0 min |
| Selected specs (change-aware gate) | 24 | 1.5 min | 1.9 min | 9.8 min |
| Selected specs (verdict) | 49 | 0.1 min | 0.2 min | 0.3 min |
| Smoke (page boots, __apex responds) | 10 | 2.7 min | 3.1 min | 3.5 min |
| Staged build boots (minified _site, as Pages ships it) | 10 | 2.9 min | 3.5 min | 3.7 min |
| Structural guards | 55 | 5.1 min | 14.7 min | 17.1 min |
| Workflow and shader lints | 58 | 0.5 min | 0.7 min | 0.8 min |
| ci-freeze | 59 | 0.1 min | 0.2 min | 0.2 min |

## Runs and deploy

- ci.yml runs: 60; cancelled 20%; re-gated SHAs 19 (19 extra runs).
- Fast tier (no smoke, geometry sweep, or selected-specs job ran): n=24, p50 29.9 min, p90 41.6 min.
- Full tier: n=24, p50 19.8 min, p90 37.5 min.
- Deploy push→live (successful pages.yml on claude/f1-game-project-26h3ng): n=57, p50 8.2 min, p90 23.5 min; superseded (cancelled) 0.
- DORA: deploy freq 12.2/day, lead time p50 8.2 min, change-fail 5%, MTTR p50 66.3 min.

## Merge path

Window 2026-12-27T04:52:25.107Z → 2026-12-30T04:52:25.107Z (72 h). Land → merge is the last `labeled: land` event to the merge; a train car's merge is its train's; a train PR's is created → merged.

| Route | n | p50 | p90 | max |
|---|---:|---:|---:|---:|
| Direct PR | 1 | 77.9 min | 77.9 min | 77.9 min |
| Train car | 105 | 117.5 min | 244.9 min | 5932.1 min |
| Train PR | 27 | 33.4 min | 74.1 min | 104.6 min |

- Merges: 108 PRs (1.5/h) plus 27 train PRs, in 30 merge commits; 52 clock-hours with none; longest gap 1562.9 min (2026-12-28T08:23Z → 2026-12-29T10:26Z).
- Red tip (newest pages.yml run code-red; publish-platform failures and cancelled runs excluded, as the `base` row): 66.3 min, 1.5% of the window, 1 interval(s): 2026-12-29T17:14Z→2026-12-29T18:21Z d9d6efa4.
- land.yml: 2172 started, 1130 skipped, 1042 ran (7.7 per merge), 113 cancelled, 43 `Land retry` dispatches (0.3 per merge).
- Trains closed: 32: 27 merged, 3 red and halved (9.4%), 2 stale, 0 unknown (red: #15264, #15271, #15353).
- Fixer PRs (`deploy:red`, D-039; not in Direct PR above): 1, land → merge p50 13.2 min, max 13.2 min.
- Car green → first board (max(land, last green ci.yml) → the first train that listed it): n 105, p50 33.3 min, p90 72.1 min, max 5921.1 min; 1 with no green read (from land).
- Latent red (merge of the commit a fixer names → the red it fixed): n 1, p50 68.4 min, max 68.4 min: #15325 names #15278 (2026-12-29T16:05Z) → red 2026-12-29T17:14Z d9d6efa4, 68.4 min.
- Runner minutes (sum of job run time, runs created in the window): 26505.4 min, **245.4 per merged PR** (ci.yml 22680.7 in 396 runs, 316 estimated; pages.yml 2796.2 in 30; land.yml 1028.5 in 1042, 849 estimated).
- ci.yml by route: direct 71.6 (35.8 per PR), fixer 71.6, car 9067.5 (86.4 per car), train 9687.7 in 33 runs (293.6 per run, 92.3 per car), other 3782.4 (heads not merged in the window).

### Land chain by hour (#7517 phase 0)

Gate runs are land.yml runs that started a `land-gate` job: wall is created → updated, work is the sum of their jobs' run time, queue entries are the jobs that ran.

| Hour | merges | land runs | per merge | gate runs | gate wall p50 / p90 | work p50 | queue entries | job wait p50 / p90 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 2026-12-27T05Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-27T06Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-27T07Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-27T08Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-27T09Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-27T10Z | 0 | 11 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-27T11Z | 2 | 4 | 2 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-27T12Z | 2 | 14 | 7 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-27T13Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-27T14Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-27T15Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-27T16Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-27T17Z | 2 | 9 | 4.5 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-27T18Z | 0 | 3 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-27T19Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-27T20Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-27T21Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-27T22Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-27T23Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-28T00Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-28T01Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-28T02Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-28T03Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-28T04Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-28T05Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-28T06Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-28T07Z | 0 | 7 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-28T08Z | 1 | 4 | 4 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-28T09Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-28T10Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-28T11Z | 0 | 3 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-28T12Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-28T13Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-28T14Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-28T15Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-28T16Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-28T17Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-28T18Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-28T19Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-28T20Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-28T21Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-28T22Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-28T23Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-29T00Z | 0 | 1 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-29T01Z | 0 | 3 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-29T02Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-29T03Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-29T04Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-29T05Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-29T06Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-29T07Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-29T08Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-29T09Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-29T10Z | 2 | 11 | 5.5 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-29T11Z | 2 | 18 | 9 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-29T12Z | 0 | 91 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-29T13Z | 9 | 57 | 6.3 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-29T14Z | 9 | 27 | 3 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-29T15Z | 0 | 39 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-29T16Z | 13 | 25 | 1.9 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-29T17Z | 7 | 37 | 5.3 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-29T18Z | 6 | 55 | 9.2 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-29T19Z | 8 | 38 | 4.8 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-29T20Z | 2 | 48 | 24 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-29T21Z | 11 | 75 | 6.8 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-29T22Z | 0 | 47 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-29T23Z | 9 | 79 | 8.8 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-30T00Z | 18 | 23 | 1.3 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-30T01Z | 10 | 62 | 6.2 | 9 | 0.9 min / 15.7 min | 0.8 min | 6 | 0 min / 0 min |
| 2026-12-30T02Z | 9 | 38 | 4.2 | 2 | 0 min / 11.2 min | 0 min | 4 | 0 min / 1.7 min |
| 2026-12-30T03Z | 4 | 74 | 18.5 | 17 | 0.8 min / 30.8 min | 0.7 min | 6 | 0 min / 1.5 min |
| 2026-12-30T04Z | 9 | 53 | 5.9 | 10 | 0.7 min / 0.8 min | 0.6 min | 6 | 0 min / 0 min |

## Compared with 2026-09-16

Source of the earlier column: docs/notes/AGENT-PROCESS-RESEARCH-2026-09-16.md §0. The speed-up plan's item 14 aimed at ≈ 8 min median push-to-live (from ≈ 14).
The ci.yml sample is the newest 60 completed runs on every branch. The pages.yml sample is the newest 60 completed runs on the deploy branch. When those runs fall in one afternoon, deploy frequency per day is that afternoon spread over the span, not a monthly rate, and a cancelled pages run is a train the next push replaced.

| Step | 2026-09-16 | This window |
|---|---|---|
| CI node-suites | 11.3 min median (40/40 runs, one serial job) | slowest slice per run p50 7.6 min (n=39) |
| CI smoke, slowest shard | slowest shard median 7.4 min, p90 14.5 min | p50 2.7 min, p90 3.1 min (n=10) |
| CI selected, slowest shard | agent-view 22–40 min; wake-lock 18.6 min | p50 1.5 min, p90 1.9 min (n=24) |
| Full tier wall | median 14.3 min, p90 19.3 (23 runs) | p50 19.8 min, p90 37.5 min (n=24) |
| Push → live | median ≈ 14 min, p90 28–44 min; target after the speed-ups ≈ 8 min | p50 8.2 min, p90 23.5 min (n=57) |
| Same-SHA re-gate | 12 of 60 runs (20%) | 19 of 60 runs (31.7%), 19 SHAs |
| Cancelled ci.yml runs | 9 of 59 (15%) | 20% of 60 |

cancelled runs may hide a real failure — a killed job runs no always() step
