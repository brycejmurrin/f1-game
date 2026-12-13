# Process dashboard

Generated 2026-12-13T04:55Z. ci.yml runs in the window: 60 (2026-12-12T11:54Z → 2026-12-13T04:49Z).
Job percentiles use runs that finished success or failure. Cancelled jobs are counted and left out of the percentile. A family row is the slowest matrix cell of that family in each run; a bare rollup counts only when no cell ran. Tier walls are workflow updated_at minus run_started_at (queue plus jobs). A run that only printed the draft-skip notice is in neither tier.

## Jobs

| Job | n | p50 | p90 | max | fail | cancelled |
|---|---:|---:|---:|---:|---:|---:|
| CI | 35 | 0.1 min | 0.2 min | 0.2 min | 0 | 0 |
| CI (draft fast tier) | 25 | 0.1 min | 0.2 min | 0.2 min | 0 | 0 |
| Driving model (characterization traces) | 9 | 0.8 min | 0.9 min | 0.9 min | 0 | 0 |
| Emulated VR (IWER / xr-emulated) | 2 | 2.3 min | 2.8 min | 2.8 min | 0 | 0 |
| Parts option-resolution census | 60 | 0.4 min | 1.1 min | 1.2 min | 0 | 0 |
| Per-circuit geometry sweeps | 54 | 0.1 min | 0.1 min | 0.1 min | 0 | 0 |
| Per-circuit geometry sweeps (1of4) | 10 | 7.9 min | 12.4 min | 12.5 min | 0 | 0 |
| Per-circuit geometry sweeps (2of4) | 10 | 7.2 min | 10.6 min | 10.8 min | 0 | 0 |
| Per-circuit geometry sweeps (3of4) | 10 | 6.0 min | 8.1 min | 8.5 min | 0 | 0 |
| Per-circuit geometry sweeps (4of4) | 10 | 5.9 min | 8.4 min | 8.6 min | 0 | 0 |
| Plan node unit slices | 60 | 0.5 min | 0.6 min | 0.7 min | 0 | 0 |
| Pure-node unit suites (page-a) | 30 | 1.6 min | 3.6 min | 4.2 min | 0 | 0 |
| Pure-node unit suites (page-b) | 17 | 1.3 min | 1.6 min | 1.7 min | 0 | 0 |
| Pure-node unit suites (slow) | 18 | 5.1 min | 8.6 min | 8.8 min | 0 | 0 |
| Pure-node unit suites (vm-a1) | 36 | 3.1 min | 4.8 min | 5.8 min | 0 | 0 |
| Pure-node unit suites (vm-a2) | 24 | 1.3 min | 2.8 min | 3.5 min | 0 | 0 |
| Pure-node unit suites (vm-b1) | 47 | 9.7 min | 12.0 min | 20.4 min | 0 | 0 |
| Pure-node unit suites (vm-b2) | 49 | 5.0 min | 7.0 min | 9.7 min | 0 | 0 |
| Pure-node unit suites (vm-b3) | 45 | 5.1 min | 6.7 min | 11.2 min | 0 | 0 |
| Renderer specs on a real GPU (macos-latest, Metal) (1) | 5 | 10.5 min | 12.0 min | 12.0 min | 0 | 0 |
| Renderer specs on a real GPU (macos-latest, Metal) (2) | 5 | 13.1 min | 14.1 min | 14.1 min | 0 | 0 |
| Select specs for this change | 60 | 0.5 min | 0.7 min | 0.9 min | 0 | 0 |
| Selected specs (verdict) | 60 | 0.1 min | 0.2 min | 0.3 min | 0 | 0 |
| Smoke (page boots, __apex responds) (1) | 35 | 2.8 min | 3.4 min | 3.7 min | 0 | 0 |
| Staged build boots (minified _site, as Pages ships it) | 35 | 3.2 min | 3.8 min | 3.9 min | 0 | 0 |
| Structural guards | 60 | 0.1 min | 0.1 min | 0.1 min | 0 | 0 |
| Structural guards (tooling A) | 60 | 3.2 min | 8.1 min | 10.4 min | 0 | 0 |
| Structural guards (tooling B) | 35 | 0.4 min | 6.0 min | 7.7 min | 0 | 0 |
| Structural guards (tooling C) | 60 | 3.0 min | 7.5 min | 9.8 min | 0 | 0 |
| Structural guards (tooling D) | 35 | 0.4 min | 4.5 min | 6.7 min | 0 | 0 |
| Workflow and shader lints | 60 | 1.3 min | 1.9 min | 2.1 min | 0 | 0 |

## Families

| Family | n | p50 | p90 | max |
|---|---:|---:|---:|---:|
| CI | 35 | 0.1 min | 0.2 min | 0.2 min |
| CI (draft fast tier) | 25 | 0.1 min | 0.2 min | 0.2 min |
| Driving model (characterization traces) | 9 | 0.8 min | 0.9 min | 0.9 min |
| Emulated VR (IWER / xr-emulated) | 2 | 2.3 min | 2.8 min | 2.8 min |
| Parts option-resolution census | 60 | 0.4 min | 1.1 min | 1.2 min |
| Per-circuit geometry sweeps | 10 | 10.0 min | 12.4 min | 12.5 min |
| Plan node unit slices | 60 | 0.5 min | 0.6 min | 0.7 min |
| Pure-node unit suites | 52 | 6.1 min | 11.8 min | 20.4 min |
| Renderer specs on a real GPU (macos-latest, Metal) | 5 | 13.1 min | 14.1 min | 14.1 min |
| Select specs for this change | 60 | 0.5 min | 0.7 min | 0.9 min |
| Selected specs (change-aware gate) | 35 | 1.4 min | 9.9 min | 11.4 min |
| Selected specs (verdict) | 60 | 0.1 min | 0.2 min | 0.3 min |
| Smoke (page boots, __apex responds) | 35 | 2.8 min | 3.4 min | 3.7 min |
| Staged build boots (minified _site, as Pages ships it) | 35 | 3.2 min | 3.8 min | 3.9 min |
| Structural guards | 60 | 3.3 min | 8.4 min | 10.4 min |
| Workflow and shader lints | 60 | 1.3 min | 1.9 min | 2.1 min |

## Runs and deploy

- ci.yml runs: 60; cancelled 0%; re-gated SHAs 23 (23 extra runs).
- Fast tier (no smoke, geometry sweep, or selected-specs job ran): n=25, p50 11.6 min, p90 13.1 min.
- Full tier: n=35, p50 6.4 min, p90 14.8 min.
- Deploy push→live (successful pages.yml on claude/f1-game-project-26h3ng): n=60, p50 5.0 min, p90 6.3 min; superseded (cancelled) 0.
- DORA: deploy freq 85.1/day, lead time p50 5.0 min, change-fail 0%, MTTR p50 n/a.

## Merge path

Not measured: merge path not read: land.yml inventory incomplete (2026-12-10T18:23:10Z..2026-12-10T22:53:09Z): metadata page budget (80) exhausted

## Compared with 2026-09-16

Source of the earlier column: docs/notes/AGENT-PROCESS-RESEARCH-2026-09-16.md §0. The speed-up plan's item 14 aimed at ≈ 8 min median push-to-live (from ≈ 14).
The ci.yml sample is the newest 60 completed runs on every branch. The pages.yml sample is the newest 60 completed runs on the deploy branch. When those runs fall in one afternoon, deploy frequency per day is that afternoon spread over the span, not a monthly rate, and a cancelled pages run is a train the next push replaced.

| Step | 2026-09-16 | This window |
|---|---|---|
| CI node-suites | 11.3 min median (40/40 runs, one serial job) | slowest slice per run p50 6.1 min (n=52) |
| CI smoke, slowest shard | slowest shard median 7.4 min, p90 14.5 min | p50 2.8 min, p90 3.4 min (n=35) |
| CI selected, slowest shard | agent-view 22–40 min; wake-lock 18.6 min | p50 1.4 min, p90 9.9 min (n=35) |
| Full tier wall | median 14.3 min, p90 19.3 (23 runs) | p50 6.4 min, p90 14.8 min (n=35) |
| Push → live | median ≈ 14 min, p90 28–44 min; target after the speed-ups ≈ 8 min | p50 5.0 min, p90 6.3 min (n=60) |
| Same-SHA re-gate | 12 of 60 runs (20%) | 23 of 60 runs (38.3%), 23 SHAs |
| Cancelled ci.yml runs | 9 of 59 (15%) | 0% of 60 |

cancelled runs may hide a real failure — a killed job runs no always() step
