# Process dashboard

Generated 2026-12-29T04:57Z. ci.yml runs in the window: 60 (2026-12-24T15:08Z → 2026-12-28T16:43Z).
Job percentiles use runs that finished success or failure. Cancelled jobs are counted and left out of the percentile. A family row is the slowest matrix cell of that family in each run; a bare rollup counts only when no cell ran. Tier walls are workflow updated_at minus run_started_at (queue plus jobs). A run that only printed the draft-skip notice is in neither tier.

## Jobs

| Job | n | p50 | p90 | max | fail | cancelled |
|---|---:|---:|---:|---:|---:|---:|
| CI | 40 | 0.1 min | 0.2 min | 0.2 min | 1 | 0 |
| CI (draft fast tier) | 19 | 0.1 min | 0.1 min | 0.1 min | 0 | 0 |
| Driving model (characterization traces) | 13 | 0.7 min | 0.8 min | 0.9 min | 0 | 1 |
| Emulated VR (IWER / xr-emulated) | 2 | 2.1 min | 2.1 min | 2.1 min | 0 | 1 |
| Golden menus on a runner (nightly) | 3 | 1.9 min | 2.1 min | 2.1 min | 0 | 0 |
| Parts option-resolution census | 59 | 0.4 min | 1.2 min | 3.2 min | 0 | 1 |
| Per-circuit geometry sweeps | 57 | 0.1 min | 0.1 min | 0.1 min | 0 | 1 |
| Per-circuit geometry sweeps (1of4) | 6 | 7.9 min | 8.9 min | 8.9 min | 0 | 0 |
| Per-circuit geometry sweeps (2of4) | 6 | 8.1 min | 10.7 min | 10.7 min | 0 | 0 |
| Per-circuit geometry sweeps (3of4) | 6 | 9.5 min | 12.4 min | 12.4 min | 0 | 0 |
| Per-circuit geometry sweeps (4of4) | 6 | 9.0 min | 11.7 min | 11.7 min | 0 | 0 |
| Plan node unit slices | 59 | 0.5 min | 0.6 min | 0.7 min | 0 | 1 |
| Pure-node unit suites (page-a) | 20 | 3.0 min | 3.7 min | 4.0 min | 0 | 0 |
| Pure-node unit suites (page-b) | 18 | 1.3 min | 1.7 min | 1.8 min | 0 | 0 |
| Pure-node unit suites (slow) | 20 | 6.7 min | 8.8 min | 9.4 min | 0 | 0 |
| Pure-node unit suites (vm-a1) | 38 | 4.5 min | 6.4 min | 6.8 min | 0 | 0 |
| Pure-node unit suites (vm-a2) | 30 | 2.3 min | 3.0 min | 3.8 min | 0 | 0 |
| Pure-node unit suites (vm-b1) | 38 | 6.9 min | 10.9 min | 13.2 min | 0 | 0 |
| Pure-node unit suites (vm-b2) | 38 | 9.7 min | 14.2 min | 18.2 min | 0 | 0 |
| Pure-node unit suites (vm-b3) | 38 | 8.4 min | 11.8 min | 11.9 min | 0 | 0 |
| Renderer specs on a real GPU (macos-latest, Metal) (1) | 5 | 12.0 min | 13.5 min | 13.5 min | 0 | 0 |
| Renderer specs on a real GPU (macos-latest, Metal) (2) | 5 | 11.7 min | 14.9 min | 14.9 min | 0 | 0 |
| Select specs for this change | 59 | 0.6 min | 0.8 min | 1.2 min | 0 | 1 |
| Selected specs (verdict) | 59 | 0.1 min | 0.2 min | 0.3 min | 0 | 1 |
| Smoke (page boots, __apex responds) (1) | 28 | 2.5 min | 3.4 min | 14.8 min | 0 | 0 |
| Smoke (page boots, __apex responds) (2) | 3 | 7.1 min | 14.5 min | 14.5 min | 0 | 0 |
| Smoke (page boots, __apex responds) (3) | 3 | 3.0 min | 5.4 min | 5.4 min | 0 | 0 |
| Smoke (page boots, __apex responds) (4) | 3 | 3.2 min | 5.0 min | 5.0 min | 0 | 0 |
| Staged build boots (minified _site, as Pages ships it) | 28 | 3.0 min | 3.8 min | 5.3 min | 0 | 1 |
| Structural guards | 59 | 0.1 min | 0.1 min | 0.1 min | 1 | 1 |
| Structural guards (tooling A) | 59 | 4.7 min | 9.0 min | 11.0 min | 0 | 1 |
| Structural guards (tooling B) | 40 | 5.0 min | 8.1 min | 8.4 min | 1 | 1 |
| Structural guards (tooling C) | 59 | 4.6 min | 10.9 min | 12.9 min | 0 | 1 |
| Structural guards (tooling D) | 40 | 5.9 min | 8.3 min | 9.7 min | 0 | 1 |
| Workflow and shader lints | 59 | 0.6 min | 0.7 min | 0.8 min | 0 | 1 |
| ci-freeze | 59 | 0.1 min | 0.2 min | 0.2 min | 0 | 1 |

## Families

| Family | n | p50 | p90 | max |
|---|---:|---:|---:|---:|
| CI | 40 | 0.1 min | 0.2 min | 0.2 min |
| CI (draft fast tier) | 19 | 0.1 min | 0.1 min | 0.1 min |
| Driving model (characterization traces) | 13 | 0.7 min | 0.8 min | 0.9 min |
| Emulated VR (IWER / xr-emulated) | 2 | 2.1 min | 2.1 min | 2.1 min |
| Golden menus on a runner (nightly) | 3 | 1.9 min | 2.1 min | 2.1 min |
| Parts option-resolution census | 59 | 0.4 min | 1.2 min | 3.2 min |
| Per-circuit geometry sweeps | 6 | 11.5 min | 12.4 min | 12.4 min |
| Plan node unit slices | 59 | 0.5 min | 0.6 min | 0.7 min |
| Pure-node unit suites | 38 | 10.2 min | 14.2 min | 18.2 min |
| Renderer specs on a real GPU (macos-latest, Metal) | 5 | 12.7 min | 14.9 min | 14.9 min |
| Select specs for this change | 59 | 0.6 min | 0.8 min | 1.2 min |
| Selected specs (change-aware gate) | 39 | 1.7 min | 9.5 min | 11.1 min |
| Selected specs (verdict) | 59 | 0.1 min | 0.2 min | 0.3 min |
| Smoke (page boots, __apex responds) | 28 | 2.6 min | 3.4 min | 14.8 min |
| Staged build boots (minified _site, as Pages ships it) | 28 | 3.0 min | 3.8 min | 5.3 min |
| Structural guards | 59 | 6.0 min | 11.0 min | 12.9 min |
| Workflow and shader lints | 59 | 0.6 min | 0.7 min | 0.8 min |
| ci-freeze | 59 | 0.1 min | 0.2 min | 0.2 min |

## Runs and deploy

- ci.yml runs: 60; cancelled 1.7%; re-gated SHAs 14 (14 extra runs).
- Fast tier (no smoke, geometry sweep, or selected-specs job ran): n=20, p50 11.1 min, p90 15.5 min.
- Full tier: n=39, p50 12.0 min, p90 22.7 min.
- Deploy push→live (successful pages.yml on claude/f1-game-project-26h3ng): n=59, p50 7.6 min, p90 15.3 min; superseded (cancelled) 1.
- DORA: deploy freq 14.5/day, lead time p50 7.6 min, change-fail 0%, MTTR p50 n/a.

## Merge path

Window 2026-12-26T04:57:00.884Z → 2026-12-29T04:57:00.884Z (72 h). Land → merge is the last `labeled: land` event to the merge; a train car's merge is its train's; a train PR's is created → merged.

| Route | n | p50 | p90 | max |
|---|---:|---:|---:|---:|
| Direct PR | 1 | 77.9 min | 77.9 min | 77.9 min |
| Train car | 7 | 19.8 min | 41.9 min | 41.9 min |
| Train PR | 7 | 14.3 min | 22.6 min | 22.6 min |

- Merges: 8 PRs (0.11/h) plus 7 train PRs, in 8 merge commits; 64 clock-hours with none; longest gap 1233.7 min (2026-12-28T08:23Z → 2026-12-29T04:57Z).
- Red tip (newest pages.yml run code-red; publish-platform failures and cancelled runs excluded, as the `base` row): 0 min, 0% of the window, 0 interval(s).
- land.yml: 268 started, 42 skipped, 226 ran (15.1 per merge), 6 cancelled, 4 `Land retry` dispatches (0.3 per merge).
- Trains closed: 7: 7 merged, 0 red and halved (0%), 0 stale, 0 unknown.
- Car green → first board (max(land, last green ci.yml) → the first train that listed it): n 7, p50 4.6 min, p90 21.2 min, max 21.2 min.
- Latent red (merge of the commit a fixer names → the red it fixed): none measured.
- Runner minutes (sum of job run time, runs created in the window): 2410.9 min, **301.4 per merged PR** (ci.yml 1762.7 in 21 runs; pages.yml 74.8 in 10; land.yml 573.4 in 226, 26 estimated).
- ci.yml by route: direct 6 (6 per PR), fixer 0, car 187 (26.7 per car), train 589.2 in 7 runs (84.2 per run, 84.2 per car), other 980.5 (heads not merged in the window).

### Land chain by hour (#7517 phase 0)

Gate runs are land.yml runs that started a `land-gate` job: wall is created → updated, work is the sum of their jobs' run time, queue entries are the jobs that ran.

| Hour | merges | land runs | per merge | gate runs | gate wall p50 / p90 | work p50 | queue entries | job wait p50 / p90 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 2026-12-26T05Z | 2 | 25 | 12.5 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-26T06Z | 2 | 4 | 2 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-26T07Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-26T08Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-26T09Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-26T10Z | 0 | 3 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-26T11Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-26T12Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-26T13Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-26T14Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-26T15Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-26T16Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-26T17Z | 4 | 18 | 4.5 | 2 | 2.1 min / 2.3 min | 1.6 min | 4 | 0.1 min / 0.1 min |
| 2026-12-26T18Z | 0 | 3 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-26T19Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-26T20Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-26T21Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-26T22Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-26T23Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-27T00Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-27T01Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-27T02Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-27T03Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-27T04Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-27T05Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-27T06Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-27T07Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-27T08Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-27T09Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-27T10Z | 0 | 11 | n/a | 2 | 1.8 min / 13.3 min | 1.8 min | 4 | 0 min / 0.1 min |
| 2026-12-27T11Z | 2 | 4 | 2 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-27T12Z | 2 | 14 | 7 | 2 | 0 min / 2.2 min | 0 min | 4 | 0 min / 0.1 min |
| 2026-12-27T13Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-27T14Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-27T15Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-27T16Z | 0 | 2 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-27T17Z | 2 | 9 | 4.5 | 1 | 2.5 min / 2.5 min | 1.8 min | 4 | 0.1 min / 0.3 min |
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
| 2026-12-28T07Z | 0 | 7 | n/a | 2 | 3.7 min / 4 min | 3 min | 4 | 0.1 min / 0.3 min |
| 2026-12-28T08Z | 1 | 4 | 4 | 1 | 3.7 min / 3.7 min | 3.1 min | 4 | 0.1 min / 0.3 min |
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

## Compared with 2026-09-16

Source of the earlier column: docs/notes/AGENT-PROCESS-RESEARCH-2026-09-16.md §0. The speed-up plan's item 14 aimed at ≈ 8 min median push-to-live (from ≈ 14).
The ci.yml sample is the newest 60 completed runs on every branch. The pages.yml sample is the newest 60 completed runs on the deploy branch. When those runs fall in one afternoon, deploy frequency per day is that afternoon spread over the span, not a monthly rate, and a cancelled pages run is a train the next push replaced.

| Step | 2026-09-16 | This window |
|---|---|---|
| CI node-suites | 11.3 min median (40/40 runs, one serial job) | slowest slice per run p50 10.2 min (n=38) |
| CI smoke, slowest shard | slowest shard median 7.4 min, p90 14.5 min | p50 2.6 min, p90 3.4 min (n=28) |
| CI selected, slowest shard | agent-view 22–40 min; wake-lock 18.6 min | p50 1.7 min, p90 9.5 min (n=39) |
| Full tier wall | median 14.3 min, p90 19.3 (23 runs) | p50 12.0 min, p90 22.7 min (n=39) |
| Push → live | median ≈ 14 min, p90 28–44 min; target after the speed-ups ≈ 8 min | p50 7.6 min, p90 15.3 min (n=59) |
| Same-SHA re-gate | 12 of 60 runs (20%) | 14 of 60 runs (23.3%), 14 SHAs |
| Cancelled ci.yml runs | 9 of 59 (15%) | 1.7% of 60 |

cancelled runs may hide a real failure — a killed job runs no always() step
