# Process dashboard

Generated 2026-12-18T04:54Z. ci.yml runs in the window: 60 (2026-12-16T09:35Z → 2026-12-18T04:48Z).
Job percentiles use runs that finished success or failure. Cancelled jobs are counted and left out of the percentile. A family row is the slowest matrix cell of that family in each run; a bare rollup counts only when no cell ran. Tier walls are workflow updated_at minus run_started_at (queue plus jobs). A run that only printed the draft-skip notice is in neither tier.

## Jobs

| Job | n | p50 | p90 | max | fail | cancelled |
|---|---:|---:|---:|---:|---:|---:|
| CI | 38 | 0.1 min | 0.1 min | 0.2 min | 0 | 0 |
| CI (draft fast tier) | 15 | 0.1 min | 0.2 min | 0.2 min | 2 | 0 |
| Driving model (characterization traces) | 9 | 0.7 min | 0.8 min | 0.8 min | 0 | 0 |
| Emulated VR (IWER / xr-emulated) | 2 | 2.3 min | 2.3 min | 2.3 min | 0 | 0 |
| Parts option-resolution census | 60 | 0.4 min | 0.5 min | 1.4 min | 0 | 0 |
| Per-circuit geometry sweeps | 59 | 0.1 min | 0.1 min | 0.1 min | 0 | 1 |
| Per-circuit geometry sweeps (1of4) | 4 | 0.4 min | 10.2 min | 10.2 min | 0 | 1 |
| Per-circuit geometry sweeps (2of4) | 4 | 0.5 min | 10.7 min | 10.7 min | 0 | 1 |
| Per-circuit geometry sweeps (3of4) | 4 | 0.5 min | 8.3 min | 8.3 min | 0 | 1 |
| Per-circuit geometry sweeps (4of4) | 4 | 0.6 min | 8.4 min | 8.4 min | 0 | 1 |
| Plan node unit slices | 60 | 0.5 min | 0.6 min | 0.7 min | 0 | 0 |
| Pure-node unit suites (page-a) | 16 | 3.5 min | 4.3 min | 4.5 min | 0 | 0 |
| Pure-node unit suites (page-b) | 12 | 1.3 min | 1.5 min | 1.6 min | 0 | 0 |
| Pure-node unit suites (slow) | 13 | 6.4 min | 7.4 min | 8.9 min | 0 | 1 |
| Pure-node unit suites (vm-a1) | 20 | 4.5 min | 5.5 min | 6.0 min | 0 | 0 |
| Pure-node unit suites (vm-a2) | 16 | 2.3 min | 3.5 min | 3.6 min | 0 | 0 |
| Pure-node unit suites (vm-b1) | 17 | 9.0 min | 11.2 min | 15.8 min | 0 | 1 |
| Pure-node unit suites (vm-b2) | 19 | 5.9 min | 7.8 min | 9.9 min | 0 | 1 |
| Pure-node unit suites (vm-b3) | 18 | 5.3 min | 9.2 min | 9.4 min | 0 | 0 |
| Renderer specs on a real GPU (macos-latest, Metal) (1) | 7 | 11.8 min | 12.7 min | 12.7 min | 0 | 3 |
| Renderer specs on a real GPU (macos-latest, Metal) (2) | 6 | 12.7 min | 14.7 min | 14.7 min | 0 | 4 |
| Select specs for this change | 60 | 0.6 min | 1.0 min | 1.4 min | 0 | 0 |
| Selected specs (verdict) | 56 | 0.1 min | 0.2 min | 0.3 min | 0 | 4 |
| Smoke (page boots, __apex responds) (1) | 30 | 1.9 min | 2.8 min | 3.2 min | 0 | 0 |
| Staged build boots (minified _site, as Pages ships it) | 29 | 2.9 min | 3.8 min | 4.0 min | 0 | 1 |
| Structural guards | 56 | 0.1 min | 0.1 min | 0.1 min | 3 | 4 |
| Structural guards (tooling A) | 57 | 4.7 min | 10.0 min | 11.1 min | 4 | 3 |
| Structural guards (tooling B) | 41 | 3.0 min | 6.2 min | 8.1 min | 0 | 2 |
| Structural guards (tooling C) | 58 | 4.7 min | 8.9 min | 10.3 min | 1 | 2 |
| Structural guards (tooling D) | 42 | 2.3 min | 5.8 min | 7.5 min | 0 | 1 |
| Workflow and shader lints | 60 | 0.6 min | 0.8 min | 1.0 min | 0 | 0 |
| ci-freeze | 34 | 0.1 min | 0.2 min | 0.3 min | 0 | 0 |

## Families

| Family | n | p50 | p90 | max |
|---|---:|---:|---:|---:|
| CI | 38 | 0.1 min | 0.1 min | 0.2 min |
| CI (draft fast tier) | 15 | 0.1 min | 0.2 min | 0.2 min |
| Driving model (characterization traces) | 9 | 0.7 min | 0.8 min | 0.8 min |
| Emulated VR (IWER / xr-emulated) | 2 | 2.3 min | 2.3 min | 2.3 min |
| Parts option-resolution census | 60 | 0.4 min | 0.5 min | 1.4 min |
| Per-circuit geometry sweeps | 4 | 0.6 min | 10.7 min | 10.7 min |
| Plan node unit slices | 60 | 0.5 min | 0.6 min | 0.7 min |
| Pure-node unit suites | 20 | 8.9 min | 9.9 min | 15.8 min |
| Renderer specs on a real GPU (macos-latest, Metal) | 7 | 12.7 min | 14.7 min | 14.7 min |
| Select specs for this change | 60 | 0.6 min | 1.0 min | 1.4 min |
| Selected specs (change-aware gate) | 43 | 1.3 min | 6.7 min | 10.3 min |
| Selected specs (verdict) | 56 | 0.1 min | 0.2 min | 0.3 min |
| Smoke (page boots, __apex responds) | 30 | 1.9 min | 2.8 min | 3.2 min |
| Staged build boots (minified _site, as Pages ships it) | 29 | 2.9 min | 3.8 min | 4.0 min |
| Structural guards | 58 | 5.0 min | 10.0 min | 11.1 min |
| Workflow and shader lints | 60 | 0.6 min | 0.8 min | 1.0 min |
| ci-freeze | 34 | 0.1 min | 0.2 min | 0.3 min |

## Runs and deploy

- ci.yml runs: 60; cancelled 11.7%; re-gated SHAs 10 (10 extra runs).
- Fast tier (no smoke, geometry sweep, or selected-specs job ran): n=15, p50 10.7 min, p90 12.1 min.
- Full tier: n=38, p50 6.0 min, p90 18.8 min.
- Deploy push→live (successful pages.yml on claude/f1-game-project-26h3ng): n=59, p50 5.8 min, p90 8.0 min; superseded (cancelled) 0.
- DORA: deploy freq 32.8/day, lead time p50 5.8 min, change-fail 1.7%, MTTR p50 134.3 min.

## Merge path

Not measured: merge path not read: land.yml inventory incomplete (2026-12-15T22:52:05Z..2026-12-16T07:52:04Z): metadata page budget (80) exhausted

## Compared with 2026-09-16

Source of the earlier column: docs/notes/AGENT-PROCESS-RESEARCH-2026-09-16.md §0. The speed-up plan's item 14 aimed at ≈ 8 min median push-to-live (from ≈ 14).
The ci.yml sample is the newest 60 completed runs on every branch. The pages.yml sample is the newest 60 completed runs on the deploy branch. When those runs fall in one afternoon, deploy frequency per day is that afternoon spread over the span, not a monthly rate, and a cancelled pages run is a train the next push replaced.

| Step | 2026-09-16 | This window |
|---|---|---|
| CI node-suites | 11.3 min median (40/40 runs, one serial job) | slowest slice per run p50 8.9 min (n=20) |
| CI smoke, slowest shard | slowest shard median 7.4 min, p90 14.5 min | p50 1.9 min, p90 2.8 min (n=30) |
| CI selected, slowest shard | agent-view 22–40 min; wake-lock 18.6 min | p50 1.3 min, p90 6.7 min (n=43) |
| Full tier wall | median 14.3 min, p90 19.3 (23 runs) | p50 6.0 min, p90 18.8 min (n=38) |
| Push → live | median ≈ 14 min, p90 28–44 min; target after the speed-ups ≈ 8 min | p50 5.8 min, p90 8.0 min (n=59) |
| Same-SHA re-gate | 12 of 60 runs (20%) | 10 of 60 runs (16.7%), 10 SHAs |
| Cancelled ci.yml runs | 9 of 59 (15%) | 11.7% of 60 |

cancelled runs may hide a real failure — a killed job runs no always() step
