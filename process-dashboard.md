# Process dashboard

Generated 2026-12-31T04:55Z. ci.yml runs in the window: 60 (2026-12-27T10:56Z → 2026-12-31T04:37Z).
Job percentiles use runs that finished success or failure. Cancelled jobs are counted and left out of the percentile. A family row is the slowest matrix cell of that family in each run; a bare rollup counts only when no cell ran. Tier walls are workflow updated_at minus run_started_at (queue plus jobs). A run that only printed the draft-skip notice is in neither tier.

## Jobs

| Job | n | p50 | p90 | max | fail | cancelled |
|---|---:|---:|---:|---:|---:|---:|
| CI | 33 | 0.1 min | 0.1 min | 0.2 min | 1 | 1 |
| CI (draft fast tier) | 20 | 0.1 min | 0.1 min | 0.2 min | 2 | 0 |
| Changed circuits against their limits (draft) | 1 | 0.9 min | 0.9 min | 0.9 min | 1 | 0 |
| Driving model (characterization traces) | 6 | 0.8 min | 0.9 min | 0.9 min | 0 | 1 |
| Emulated VR (IWER / xr-emulated) | 3 | 2.5 min | 2.8 min | 2.8 min | 0 | 1 |
| Parts option-resolution census | 59 | 0.4 min | 0.9 min | 1.3 min | 0 | 1 |
| Per-circuit geometry sweeps | 51 | 0.1 min | 0.1 min | 0.1 min | 0 | 1 |
| Per-circuit geometry sweeps (1of4) | 9 | 8.7 min | 11.4 min | 11.4 min | 0 | 0 |
| Per-circuit geometry sweeps (2of4) | 9 | 6.4 min | 11.9 min | 11.9 min | 0 | 0 |
| Per-circuit geometry sweeps (3of4) | 9 | 8.2 min | 13.2 min | 13.2 min | 0 | 0 |
| Per-circuit geometry sweeps (4of4) | 9 | 8.0 min | 9.9 min | 9.9 min | 0 | 0 |
| Plan node unit slices | 60 | 0.5 min | 0.6 min | 0.8 min | 0 | 0 |
| Pure-node unit suites (page-a) | 13 | 3.6 min | 4.5 min | 4.5 min | 0 | 0 |
| Pure-node unit suites (page-b) | 11 | 1.4 min | 1.7 min | 1.7 min | 0 | 0 |
| Pure-node unit suites (slow) | 13 | 7.5 min | 9.9 min | 10.3 min | 0 | 0 |
| Pure-node unit suites (vm-a1) | 35 | 5.3 min | 6.4 min | 8.1 min | 0 | 5 |
| Pure-node unit suites (vm-a2) | 40 | 2.3 min | 2.8 min | 3.3 min | 0 | 3 |
| Pure-node unit suites (vm-b1) | 35 | 6.9 min | 8.5 min | 11.7 min | 0 | 5 |
| Pure-node unit suites (vm-b2) | 34 | 11.2 min | 13.9 min | 19.1 min | 0 | 6 |
| Pure-node unit suites (vm-b3) | 37 | 7.8 min | 9.7 min | 15.8 min | 0 | 5 |
| Renderer specs on a real GPU (macos-latest, Metal) (1) | 8 | 12.3 min | 13.7 min | 13.7 min | 0 | 0 |
| Renderer specs on a real GPU (macos-latest, Metal) (2) | 8 | 13.2 min | 14.7 min | 14.7 min | 0 | 0 |
| Select specs for this change | 59 | 0.6 min | 0.9 min | 1.5 min | 0 | 1 |
| Selected specs (verdict) | 54 | 0.1 min | 0.2 min | 0.3 min | 1 | 6 |
| Smoke (page boots, __apex responds) (1) | 20 | 2.6 min | 3.4 min | 3.5 min | 0 | 0 |
| Staged build boots (minified _site, as Pages ships it) | 20 | 2.8 min | 3.7 min | 3.8 min | 0 | 1 |
| Structural guards | 54 | 0.1 min | 0.1 min | 0.1 min | 2 | 6 |
| Structural guards (tooling A) | 54 | 5.9 min | 14.0 min | 18.1 min | 0 | 6 |
| Structural guards (tooling B) | 34 | 4.3 min | 9.3 min | 9.7 min | 0 | 0 |
| Structural guards (tooling C) | 55 | 6.0 min | 13.4 min | 20.3 min | 3 | 5 |
| Structural guards (tooling D) | 34 | 5.3 min | 11.2 min | 11.8 min | 0 | 0 |
| Workflow and shader lints | 59 | 0.6 min | 0.7 min | 0.8 min | 0 | 1 |
| ci-freeze | 60 | 0.1 min | 0.2 min | 0.2 min | 0 | 0 |

## Families

| Family | n | p50 | p90 | max |
|---|---:|---:|---:|---:|
| CI | 33 | 0.1 min | 0.1 min | 0.2 min |
| CI (draft fast tier) | 20 | 0.1 min | 0.1 min | 0.2 min |
| Changed circuits against their limits (draft) | 1 | 0.9 min | 0.9 min | 0.9 min |
| Driving model (characterization traces) | 6 | 0.8 min | 0.9 min | 0.9 min |
| Emulated VR (IWER / xr-emulated) | 3 | 2.5 min | 2.8 min | 2.8 min |
| Parts option-resolution census | 59 | 0.4 min | 0.9 min | 1.3 min |
| Per-circuit geometry sweeps | 9 | 8.7 min | 13.2 min | 13.2 min |
| Plan node unit slices | 60 | 0.5 min | 0.6 min | 0.8 min |
| Pure-node unit suites | 43 | 11.0 min | 13.5 min | 19.1 min |
| Renderer specs on a real GPU (macos-latest, Metal) | 8 | 13.2 min | 14.7 min | 14.7 min |
| Select specs for this change | 59 | 0.6 min | 0.9 min | 1.5 min |
| Selected specs (change-aware gate) | 34 | 1.7 min | 9.5 min | 11.0 min |
| Selected specs (verdict) | 54 | 0.1 min | 0.2 min | 0.3 min |
| Smoke (page boots, __apex responds) | 20 | 2.6 min | 3.4 min | 3.5 min |
| Staged build boots (minified _site, as Pages ships it) | 20 | 2.8 min | 3.7 min | 3.8 min |
| Structural guards | 55 | 8.6 min | 17.2 min | 20.3 min |
| Workflow and shader lints | 59 | 0.6 min | 0.7 min | 0.8 min |
| ci-freeze | 60 | 0.1 min | 0.2 min | 0.2 min |

## Runs and deploy

- ci.yml runs: 60; cancelled 11.7%; re-gated SHAs 16 (16 extra runs).
- Fast tier (no smoke, geometry sweep, or selected-specs job ran): n=20, p50 23.6 min, p90 32.3 min.
- Full tier: n=33, p50 21.3 min, p90 33.4 min.
- Deploy push→live (successful pages.yml on claude/f1-game-project-26h3ng): n=57, p50 10.6 min, p90 20.9 min; superseded (cancelled) 0.
- DORA: deploy freq 15.3/day, lead time p50 10.6 min, change-fail 5%, MTTR p50 66.3 min.

## Merge path

Window 2026-12-28T04:51:54.270Z → 2026-12-31T04:51:54.270Z (72 h). Land → merge is the last `labeled: land` event to the merge; a train car's merge is its train's; a train PR's is created → merged.

| Route | n | p50 | p90 | max |
|---|---:|---:|---:|---:|
| Direct PR | 1 | 77.9 min | 77.9 min | 77.9 min |
| Train car | 299 | 188.8 min | 383.4 min | 5932.1 min |
| Train PR | 52 | 37.7 min | 67.9 min | 104.6 min |

- Merges: 302 PRs (4.19/h) plus 52 train PRs, in 55 merge commits; 35 clock-hours with none; longest gap 1562.9 min (2026-12-28T08:23Z → 2026-12-29T10:26Z).
- Red tip (newest pages.yml run code-red; publish-platform failures and cancelled runs excluded, as the `base` row): 66.3 min, 1.5% of the window, 1 interval(s): 2026-12-29T17:14Z→2026-12-29T18:21Z d9d6efa4.
- land.yml: 4750 started, 2516 skipped, 2234 ran (6.3 per merge), 320 cancelled, 110 `Land retry` dispatches (0.3 per merge).
- Trains closed: 64: 52 merged, 5 red and halved (7.8%), 7 stale, 0 unknown (red: #15264, #15271, #15353, #15690, #15751).
- Fixer PRs (`deploy:red`, D-039; not in Direct PR above): 1, land → merge p50 13.2 min, max 13.2 min.
- Car green → first board (max(land, last green ci.yml) → the first train that listed it): n 299, p50 78.2 min, p90 258.5 min, max 5921.1 min; 1 with no green read (from land).
- Latent red (merge of the commit a fixer names → the red it fixed): n 1, p50 68.4 min, max 68.4 min: #15325 names #15278 (2026-12-29T16:05Z) → red 2026-12-29T17:14Z d9d6efa4, 68.4 min.
- Runner minutes (sum of job run time, runs created in the window): 59813.8 min, **198.1 per merged PR** (ci.yml 52728.5 in 911 runs, 831 estimated; pages.yml 2944.3 in 56; land.yml 4141 in 2234, 2040 estimated).
- ci.yml by route: direct 73.5 (36.8 per PR), fixer 73.5, car 29828.2 (99.8 per car), train 21626.6 in 65 runs (332.7 per run, 72.3 per car), other 1126.7 (heads not merged in the window).

### Land chain by hour (#7517 phase 0)

Gate runs are land.yml runs that started a `land-gate` job: wall is created → updated, work is the sum of their jobs' run time, queue entries are the jobs that ran.

| Hour | merges | land runs | per merge | gate runs | gate wall p50 / p90 | work p50 | queue entries | job wait p50 / p90 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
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
| 2026-12-30T01Z | 10 | 62 | 6.2 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-30T02Z | 9 | 38 | 4.2 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-30T03Z | 4 | 74 | 18.5 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-30T04Z | 9 | 58 | 6.4 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-30T05Z | 2 | 50 | 25 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-30T06Z | 9 | 30 | 3.3 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-30T07Z | 9 | 49 | 5.4 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-30T08Z | 0 | 102 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-30T09Z | 0 | 65 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-30T10Z | 18 | 33 | 1.8 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-30T11Z | 9 | 58 | 6.4 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-30T12Z | 3 | 46 | 15.3 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-30T13Z | 7 | 86 | 12.3 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-30T14Z | 18 | 43 | 2.4 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-30T15Z | 0 | 29 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-30T16Z | 18 | 26 | 1.4 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-30T17Z | 9 | 59 | 6.6 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-30T18Z | 9 | 85 | 9.4 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-30T19Z | 9 | 55 | 6.1 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-30T20Z | 18 | 53 | 2.9 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-30T21Z | 18 | 54 | 3 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-30T22Z | 18 | 28 | 1.6 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-30T23Z | 5 | 71 | 14.2 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-31T00Z | 3 | 89 | 29.7 | 9 | 0.9 min / 4.3 min | 0.8 min | 6 | 0 min / 0 min |
| 2026-12-31T01Z | 0 | 45 | n/a | 6 | 1.2 min / 27.3 min | 1.2 min | 6 | 0 min / 0.1 min |
| 2026-12-31T02Z | 9 | 65 | 7.2 | 6 | 0.7 min / 4.1 min | 0.6 min | 6 | 0 min / 0.1 min |
| 2026-12-31T03Z | 18 | 24 | 1.3 | 5 | 8.2 min / 17.1 min | 6.3 min | 4 | 0.4 min / 1.1 min |
| 2026-12-31T04Z | 16 | 21 | 1.3 | 2 | 5 min / 7.5 min | 4.6 min | 4 | 0.1 min / 1.8 min |

## Compared with 2026-09-16

Source of the earlier column: docs/notes/AGENT-PROCESS-RESEARCH-2026-09-16.md §0. The speed-up plan's item 14 aimed at ≈ 8 min median push-to-live (from ≈ 14).
The ci.yml sample is the newest 60 completed runs on every branch. The pages.yml sample is the newest 60 completed runs on the deploy branch. When those runs fall in one afternoon, deploy frequency per day is that afternoon spread over the span, not a monthly rate, and a cancelled pages run is a train the next push replaced.

| Step | 2026-09-16 | This window |
|---|---|---|
| CI node-suites | 11.3 min median (40/40 runs, one serial job) | slowest slice per run p50 11.0 min (n=43) |
| CI smoke, slowest shard | slowest shard median 7.4 min, p90 14.5 min | p50 2.6 min, p90 3.4 min (n=20) |
| CI selected, slowest shard | agent-view 22–40 min; wake-lock 18.6 min | p50 1.7 min, p90 9.5 min (n=34) |
| Full tier wall | median 14.3 min, p90 19.3 (23 runs) | p50 21.3 min, p90 33.4 min (n=33) |
| Push → live | median ≈ 14 min, p90 28–44 min; target after the speed-ups ≈ 8 min | p50 10.6 min, p90 20.9 min (n=57) |
| Same-SHA re-gate | 12 of 60 runs (20%) | 16 of 60 runs (26.7%), 16 SHAs |
| Cancelled ci.yml runs | 9 of 59 (15%) | 11.7% of 60 |

cancelled runs may hide a real failure — a killed job runs no always() step
