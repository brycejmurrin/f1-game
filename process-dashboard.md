# Process dashboard

Generated 2026-12-19T04:54Z. ci.yml runs in the window: 60 (2026-12-17T10:59Z → 2026-12-19T04:39Z).
Job percentiles use runs that finished success or failure. Cancelled jobs are counted and left out of the percentile. A family row is the slowest matrix cell of that family in each run; a bare rollup counts only when no cell ran. Tier walls are workflow updated_at minus run_started_at (queue plus jobs). A run that only printed the draft-skip notice is in neither tier.

## Jobs

| Job | n | p50 | p90 | max | fail | cancelled |
|---|---:|---:|---:|---:|---:|---:|
| CI | 33 | 0.1 min | 0.2 min | 0.2 min | 2 | 0 |
| CI (draft fast tier) | 23 | 0.1 min | 0.1 min | 0.2 min | 2 | 0 |
| Driving model (characterization traces) | 11 | 0.8 min | 0.9 min | 0.9 min | 0 | 1 |
| Emulated VR (IWER / xr-emulated) | 11 | 2.5 min | 2.9 min | 2.9 min | 0 | 1 |
| Parts option-resolution census | 60 | 0.4 min | 1.1 min | 1.2 min | 0 | 0 |
| Per-circuit geometry sweeps | 50 | 0.1 min | 0.1 min | 0.1 min | 1 | 2 |
| Per-circuit geometry sweeps (1of4) | 10 | 9.8 min | 12.4 min | 12.4 min | 1 | 1 |
| Per-circuit geometry sweeps (2of4) | 9 | 7.1 min | 9.4 min | 9.4 min | 0 | 2 |
| Per-circuit geometry sweeps (3of4) | 10 | 6.2 min | 8.3 min | 8.5 min | 0 | 1 |
| Per-circuit geometry sweeps (4of4) | 10 | 5.8 min | 8.4 min | 8.7 min | 0 | 1 |
| Plan node unit slices | 60 | 0.5 min | 0.6 min | 0.6 min | 0 | 0 |
| Pure-node unit suites (page-a) | 13 | 3.4 min | 4.3 min | 4.3 min | 0 | 1 |
| Pure-node unit suites (page-b) | 13 | 1.3 min | 1.7 min | 1.9 min | 0 | 1 |
| Pure-node unit suites (slow) | 13 | 6.3 min | 7.3 min | 8.2 min | 0 | 1 |
| Pure-node unit suites (vm-a1) | 25 | 4.9 min | 5.9 min | 6.1 min | 0 | 1 |
| Pure-node unit suites (vm-a2) | 22 | 2.3 min | 2.9 min | 3.5 min | 0 | 1 |
| Pure-node unit suites (vm-b1) | 23 | 8.5 min | 10.3 min | 15.6 min | 0 | 3 |
| Pure-node unit suites (vm-b2) | 24 | 6.1 min | 7.2 min | 10.0 min | 0 | 2 |
| Pure-node unit suites (vm-b3) | 25 | 5.2 min | 7.7 min | 9.4 min | 0 | 1 |
| Renderer specs on a real GPU (macos-latest, Metal) (1) | 5 | 11.1 min | 12.8 min | 12.8 min | 0 | 2 |
| Renderer specs on a real GPU (macos-latest, Metal) (2) | 5 | 12.3 min | 13.9 min | 13.9 min | 0 | 2 |
| Select specs for this change | 60 | 0.6 min | 1.0 min | 6.5 min | 0 | 0 |
| Selected specs (verdict) | 57 | 0.1 min | 0.2 min | 0.2 min | 2 | 3 |
| Smoke (page boots, __apex responds) (1) | 24 | 2.5 min | 3.2 min | 3.3 min | 0 | 1 |
| Staged build boots (minified _site, as Pages ships it) | 24 | 2.9 min | 3.7 min | 4.1 min | 0 | 1 |
| Structural guards | 58 | 0.1 min | 0.1 min | 0.1 min | 4 | 2 |
| Structural guards (tooling A) | 58 | 5.2 min | 10.6 min | 11.1 min | 2 | 2 |
| Structural guards (tooling B) | 36 | 5.0 min | 6.7 min | 8.9 min | 2 | 0 |
| Structural guards (tooling C) | 58 | 5.0 min | 9.2 min | 10.1 min | 3 | 2 |
| Structural guards (tooling D) | 35 | 4.5 min | 5.6 min | 7.2 min | 1 | 1 |
| Workflow and shader lints | 60 | 0.6 min | 0.7 min | 1.1 min | 2 | 0 |
| ci-freeze | 60 | 0.1 min | 0.2 min | 0.2 min | 0 | 0 |

## Families

| Family | n | p50 | p90 | max |
|---|---:|---:|---:|---:|
| CI | 33 | 0.1 min | 0.2 min | 0.2 min |
| CI (draft fast tier) | 23 | 0.1 min | 0.1 min | 0.2 min |
| Driving model (characterization traces) | 11 | 0.8 min | 0.9 min | 0.9 min |
| Emulated VR (IWER / xr-emulated) | 11 | 2.5 min | 2.9 min | 2.9 min |
| Parts option-resolution census | 60 | 0.4 min | 1.1 min | 1.2 min |
| Per-circuit geometry sweeps | 10 | 9.8 min | 12.4 min | 12.4 min |
| Plan node unit slices | 60 | 0.5 min | 0.6 min | 0.6 min |
| Pure-node unit suites | 25 | 8.5 min | 10.3 min | 15.6 min |
| Renderer specs on a real GPU (macos-latest, Metal) | 5 | 12.7 min | 13.9 min | 13.9 min |
| Select specs for this change | 60 | 0.6 min | 1.0 min | 6.5 min |
| Selected specs (change-aware gate) | 35 | 1.3 min | 9.9 min | 12.2 min |
| Selected specs (verdict) | 57 | 0.1 min | 0.2 min | 0.2 min |
| Smoke (page boots, __apex responds) | 24 | 2.5 min | 3.2 min | 3.3 min |
| Staged build boots (minified _site, as Pages ships it) | 24 | 2.9 min | 3.7 min | 4.1 min |
| Structural guards | 59 | 5.5 min | 10.6 min | 11.1 min |
| Workflow and shader lints | 60 | 0.6 min | 0.7 min | 1.1 min |
| ci-freeze | 60 | 0.1 min | 0.2 min | 0.2 min |

## Runs and deploy

- ci.yml runs: 60; cancelled 6.7%; re-gated SHAs 15 (15 extra runs).
- Fast tier (no smoke, geometry sweep, or selected-specs job ran): n=23, p50 11.1 min, p90 12.4 min.
- Full tier: n=33, p50 7.0 min, p90 18.7 min.
- Deploy push→live (successful pages.yml on claude/f1-game-project-26h3ng): n=60, p50 6.4 min, p90 7.9 min; superseded (cancelled) 0.
- DORA: deploy freq 34.6/day, lead time p50 6.4 min, change-fail 0%, MTTR p50 n/a.

## Merge path

Not measured: merge path not read: land.yml inventory incomplete (2026-12-17T07:52:00Z..2026-12-17T16:51:59Z): metadata page budget (80) exhausted

## Compared with 2026-09-16

Source of the earlier column: docs/notes/AGENT-PROCESS-RESEARCH-2026-09-16.md §0. The speed-up plan's item 14 aimed at ≈ 8 min median push-to-live (from ≈ 14).
The ci.yml sample is the newest 60 completed runs on every branch. The pages.yml sample is the newest 60 completed runs on the deploy branch. When those runs fall in one afternoon, deploy frequency per day is that afternoon spread over the span, not a monthly rate, and a cancelled pages run is a train the next push replaced.

| Step | 2026-09-16 | This window |
|---|---|---|
| CI node-suites | 11.3 min median (40/40 runs, one serial job) | slowest slice per run p50 8.5 min (n=25) |
| CI smoke, slowest shard | slowest shard median 7.4 min, p90 14.5 min | p50 2.5 min, p90 3.2 min (n=24) |
| CI selected, slowest shard | agent-view 22–40 min; wake-lock 18.6 min | p50 1.3 min, p90 9.9 min (n=35) |
| Full tier wall | median 14.3 min, p90 19.3 (23 runs) | p50 7.0 min, p90 18.7 min (n=33) |
| Push → live | median ≈ 14 min, p90 28–44 min; target after the speed-ups ≈ 8 min | p50 6.4 min, p90 7.9 min (n=60) |
| Same-SHA re-gate | 12 of 60 runs (20%) | 15 of 60 runs (25%), 15 SHAs |
| Cancelled ci.yml runs | 9 of 59 (15%) | 6.7% of 60 |

cancelled runs may hide a real failure — a killed job runs no always() step
