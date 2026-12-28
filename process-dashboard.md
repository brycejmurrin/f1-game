# Process dashboard

Generated 2026-12-28T04:53Z. ci.yml runs in the window: 60 (2026-12-24T13:23Z → 2026-12-27T18:02Z).
Job percentiles use runs that finished success or failure. Cancelled jobs are counted and left out of the percentile. A family row is the slowest matrix cell of that family in each run; a bare rollup counts only when no cell ran. Tier walls are workflow updated_at minus run_started_at (queue plus jobs). A run that only printed the draft-skip notice is in neither tier.

## Jobs

| Job | n | p50 | p90 | max | fail | cancelled |
|---|---:|---:|---:|---:|---:|---:|
| CI | 39 | 0.1 min | 0.2 min | 0.2 min | 1 | 0 |
| CI (draft fast tier) | 20 | 0.1 min | 0.1 min | 0.2 min | 0 | 0 |
| Driving model (characterization traces) | 12 | 0.7 min | 0.8 min | 0.9 min | 0 | 1 |
| Emulated VR (IWER / xr-emulated) | 2 | 2.1 min | 2.1 min | 2.1 min | 0 | 1 |
| Golden menus on a runner (nightly) | 2 | 1.8 min | 2.1 min | 2.1 min | 0 | 0 |
| Parts option-resolution census | 59 | 0.4 min | 1.2 min | 3.2 min | 0 | 1 |
| Per-circuit geometry sweeps | 57 | 0.1 min | 0.1 min | 0.1 min | 0 | 1 |
| Per-circuit geometry sweeps (1of4) | 5 | 7.9 min | 8.9 min | 8.9 min | 0 | 0 |
| Per-circuit geometry sweeps (2of4) | 5 | 8.8 min | 10.7 min | 10.7 min | 0 | 0 |
| Per-circuit geometry sweeps (3of4) | 5 | 9.7 min | 12.4 min | 12.4 min | 0 | 0 |
| Per-circuit geometry sweeps (4of4) | 5 | 9.0 min | 11.5 min | 11.5 min | 0 | 0 |
| Plan node unit slices | 59 | 0.5 min | 0.6 min | 0.7 min | 0 | 1 |
| Pure-node unit suites (page-a) | 19 | 3.0 min | 3.7 min | 4.0 min | 0 | 0 |
| Pure-node unit suites (page-b) | 17 | 1.3 min | 1.7 min | 1.8 min | 0 | 0 |
| Pure-node unit suites (slow) | 19 | 6.7 min | 8.8 min | 9.1 min | 0 | 0 |
| Pure-node unit suites (vm-a1) | 39 | 4.5 min | 6.2 min | 6.7 min | 0 | 0 |
| Pure-node unit suites (vm-a2) | 31 | 2.2 min | 3.0 min | 3.8 min | 0 | 0 |
| Pure-node unit suites (vm-b1) | 39 | 6.9 min | 10.9 min | 13.2 min | 0 | 0 |
| Pure-node unit suites (vm-b2) | 39 | 9.7 min | 14.2 min | 18.2 min | 0 | 0 |
| Pure-node unit suites (vm-b3) | 39 | 8.3 min | 11.8 min | 11.9 min | 0 | 0 |
| Renderer specs on a real GPU (macos-latest, Metal) (1) | 4 | 12.0 min | 13.5 min | 13.5 min | 0 | 0 |
| Renderer specs on a real GPU (macos-latest, Metal) (2) | 4 | 11.3 min | 13.0 min | 13.0 min | 0 | 0 |
| Select specs for this change | 59 | 0.6 min | 0.8 min | 1.2 min | 0 | 1 |
| Selected specs (verdict) | 59 | 0.1 min | 0.2 min | 0.3 min | 0 | 1 |
| Smoke (page boots, __apex responds) (1) | 27 | 2.5 min | 3.3 min | 14.8 min | 0 | 0 |
| Smoke (page boots, __apex responds) (2) | 2 | 2.9 min | 14.5 min | 14.5 min | 0 | 0 |
| Smoke (page boots, __apex responds) (3) | 2 | 2.5 min | 5.4 min | 5.4 min | 0 | 0 |
| Smoke (page boots, __apex responds) (4) | 2 | 2.7 min | 3.2 min | 3.2 min | 0 | 0 |
| Staged build boots (minified _site, as Pages ships it) | 27 | 3.0 min | 3.7 min | 5.3 min | 0 | 1 |
| Structural guards | 59 | 0.1 min | 0.1 min | 0.1 min | 1 | 1 |
| Structural guards (tooling A) | 59 | 4.6 min | 9.0 min | 11.0 min | 0 | 1 |
| Structural guards (tooling B) | 39 | 5.0 min | 8.1 min | 8.4 min | 1 | 1 |
| Structural guards (tooling C) | 59 | 4.6 min | 10.9 min | 12.9 min | 0 | 1 |
| Structural guards (tooling D) | 39 | 6.0 min | 8.4 min | 9.7 min | 0 | 1 |
| Workflow and shader lints | 59 | 0.6 min | 0.7 min | 0.8 min | 0 | 1 |
| ci-freeze | 59 | 0.1 min | 0.2 min | 0.2 min | 0 | 1 |

## Families

| Family | n | p50 | p90 | max |
|---|---:|---:|---:|---:|
| CI | 39 | 0.1 min | 0.2 min | 0.2 min |
| CI (draft fast tier) | 20 | 0.1 min | 0.1 min | 0.2 min |
| Driving model (characterization traces) | 12 | 0.7 min | 0.8 min | 0.9 min |
| Emulated VR (IWER / xr-emulated) | 2 | 2.1 min | 2.1 min | 2.1 min |
| Golden menus on a runner (nightly) | 2 | 1.8 min | 2.1 min | 2.1 min |
| Parts option-resolution census | 59 | 0.4 min | 1.2 min | 3.2 min |
| Per-circuit geometry sweeps | 5 | 11.5 min | 12.4 min | 12.4 min |
| Plan node unit slices | 59 | 0.5 min | 0.6 min | 0.7 min |
| Pure-node unit suites | 39 | 10.2 min | 14.2 min | 18.2 min |
| Renderer specs on a real GPU (macos-latest, Metal) | 4 | 12.0 min | 13.5 min | 13.5 min |
| Select specs for this change | 59 | 0.6 min | 0.8 min | 1.2 min |
| Selected specs (change-aware gate) | 39 | 1.7 min | 9.5 min | 11.1 min |
| Selected specs (verdict) | 59 | 0.1 min | 0.2 min | 0.3 min |
| Smoke (page boots, __apex responds) | 27 | 2.6 min | 3.3 min | 14.8 min |
| Staged build boots (minified _site, as Pages ships it) | 27 | 3.0 min | 3.7 min | 5.3 min |
| Structural guards | 59 | 6.0 min | 11.0 min | 12.9 min |
| Workflow and shader lints | 59 | 0.6 min | 0.7 min | 0.8 min |
| ci-freeze | 59 | 0.1 min | 0.2 min | 0.2 min |

## Runs and deploy

- ci.yml runs: 60; cancelled 1.7%; re-gated SHAs 14 (14 extra runs).
- Fast tier (no smoke, geometry sweep, or selected-specs job ran): n=20, p50 12.0 min, p90 16.8 min.
- Full tier: n=39, p50 12.0 min, p90 22.7 min.
- Deploy push→live (successful pages.yml on claude/f1-game-project-26h3ng): n=59, p50 7.4 min, p90 15.3 min; superseded (cancelled) 1.
- DORA: deploy freq 18.5/day, lead time p50 7.4 min, change-fail 0%, MTTR p50 n/a.

## Merge path

Window 2026-12-25T04:51:44.324Z → 2026-12-28T04:51:44.324Z (72 h). Land → merge is the last `labeled: land` event to the merge; a train car's merge is its train's; a train PR's is created → merged.

| Route | n | p50 | p90 | max |
|---|---:|---:|---:|---:|
| Direct PR | 0 | n/a | n/a | n/a |
| Train car | 123 | 76.5 min | 267.8 min | 569.1 min |
| Train PR | 40 | 25.9 min | 41.7 min | 50.1 min |

- Merges: 123 PRs (1.71/h) plus 40 train PRs, in 40 merge commits; 44 clock-hours with none; longest gap 1035.5 min (2026-12-26T17:56Z → 2026-12-27T11:11Z).
- Red tip (newest pages.yml run code-red; publish-platform failures and cancelled runs excluded, as the `base` row): 0 min, 0% of the window, 0 interval(s).
- land.yml: 2534 started, 1234 skipped, 1300 ran (8 per merge), 82 cancelled, 68 `Land retry` dispatches (0.4 per merge).
- Trains closed: 46: 40 merged, 2 red and halved (4.3%), 4 stale, 0 unknown (red: #15087, #15141).
- Car green → first board (max(land, last green ci.yml) → the first train that listed it): n 120, p50 20.6 min, p90 69.5 min, max 461.3 min.
- Latent red (merge of the commit a fixer names → the red it fixed): none measured.
- Runner minutes (sum of job run time, runs created in the window): 29162.2 min, **237.1 per merged PR** (ci.yml 25690.4 in 416 runs, 336 estimated; pages.yml 760 in 43; land.yml 2711.8 in 1300, 1100 estimated).
- ci.yml by route: direct 0 (n/a per PR), fixer 0, car 16984.8 (138.1 per car), train 7399.9 in 46 runs (160.9 per run, 60.2 per car), other 1305.7 (heads not merged in the window).

### Land chain by hour (#7517 phase 0)

Gate runs are land.yml runs that started a `land-gate` job: wall is created → updated, work is the sum of their jobs' run time, queue entries are the jobs that ran.

| Hour | merges | land runs | per merge | gate runs | gate wall p50 / p90 | work p50 | queue entries | job wait p50 / p90 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 2026-12-25T04Z | 0 | 7 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-25T05Z | 4 | 28 | 7 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-25T06Z | 7 | 68 | 9.7 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-25T07Z | 3 | 118 | 39.3 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-25T08Z | 18 | 93 | 5.2 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-25T09Z | 0 | 57 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-25T10Z | 18 | 65 | 3.6 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-25T11Z | 0 | 22 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-25T12Z | 2 | 19 | 9.5 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-25T13Z | 11 | 49 | 4.5 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-25T14Z | 5 | 18 | 3.6 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-25T15Z | 4 | 38 | 9.5 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-25T16Z | 9 | 21 | 2.3 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-25T17Z | 5 | 70 | 14 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-25T18Z | 7 | 85 | 12.1 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-25T19Z | 0 | 45 | n/a | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-25T20Z | 12 | 53 | 4.4 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-25T21Z | 8 | 42 | 5.3 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-25T22Z | 3 | 48 | 16 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-25T23Z | 8 | 37 | 4.6 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-26T00Z | 7 | 38 | 5.4 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-26T01Z | 2 | 47 | 23.5 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-26T02Z | 9 | 22 | 2.4 | 0 | n/a / n/a | n/a | n/a | n/a / n/a |
| 2026-12-26T03Z | 3 | 32 | 10.7 | 3 | 0 min / 2.5 min | 0 min | 6 | 0 min / 0.1 min |
| 2026-12-26T04Z | 4 | 8 | 2 | 1 | 2.9 min / 2.9 min | 2.4 min | 4 | 0.1 min / 0.2 min |
| 2026-12-26T05Z | 2 | 25 | 12.5 | 3 | 2.2 min / 2.5 min | 1.7 min | 4 | 0.1 min / 0.1 min |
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

## Compared with 2026-09-16

Source of the earlier column: docs/notes/AGENT-PROCESS-RESEARCH-2026-09-16.md §0. The speed-up plan's item 14 aimed at ≈ 8 min median push-to-live (from ≈ 14).
The ci.yml sample is the newest 60 completed runs on every branch. The pages.yml sample is the newest 60 completed runs on the deploy branch. When those runs fall in one afternoon, deploy frequency per day is that afternoon spread over the span, not a monthly rate, and a cancelled pages run is a train the next push replaced.

| Step | 2026-09-16 | This window |
|---|---|---|
| CI node-suites | 11.3 min median (40/40 runs, one serial job) | slowest slice per run p50 10.2 min (n=39) |
| CI smoke, slowest shard | slowest shard median 7.4 min, p90 14.5 min | p50 2.6 min, p90 3.3 min (n=27) |
| CI selected, slowest shard | agent-view 22–40 min; wake-lock 18.6 min | p50 1.7 min, p90 9.5 min (n=39) |
| Full tier wall | median 14.3 min, p90 19.3 (23 runs) | p50 12.0 min, p90 22.7 min (n=39) |
| Push → live | median ≈ 14 min, p90 28–44 min; target after the speed-ups ≈ 8 min | p50 7.4 min, p90 15.3 min (n=59) |
| Same-SHA re-gate | 12 of 60 runs (20%) | 14 of 60 runs (23.3%), 14 SHAs |
| Cancelled ci.yml runs | 9 of 59 (15%) | 1.7% of 60 |

cancelled runs may hide a real failure — a killed job runs no always() step
