# Process dashboard

Generated 2026-12-11T04:56Z. ci.yml runs in the window: 60 (2026-12-09T22:44Z → 2026-12-11T04:52Z).
Job percentiles use runs that finished success or failure. Cancelled jobs are counted and left out of the percentile. A family row is the slowest matrix cell of that family in each run; a bare rollup counts only when no cell ran. Tier walls are workflow updated_at minus run_started_at (queue plus jobs). A run that only printed the draft-skip notice is in neither tier.

## Jobs

| Job | n | p50 | p90 | max | fail | cancelled |
|---|---:|---:|---:|---:|---:|---:|
| CI | 37 | 0.1 min | 0.2 min | 0.3 min | 3 | 0 |
| CI (draft fast tier) | 17 | 0.1 min | 0.2 min | 0.3 min | 1 | 0 |
| Driving model (characterization traces) | 11 | 1.3 min | 1.6 min | 1.7 min | 0 | 1 |
| Emulated VR (IWER / xr-emulated) | 6 | 2.9 min | 3.0 min | 3.0 min | 0 | 2 |
| Parts option-resolution census | 60 | 0.3 min | 0.6 min | 1.2 min | 0 | 0 |
| Per-circuit geometry sweeps | 51 | 0.1 min | 0.1 min | 0.1 min | 0 | 5 |
| Per-circuit geometry sweeps (1of4) | 13 | 7.4 min | 12.6 min | 12.7 min | 0 | 4 |
| Per-circuit geometry sweeps (2of4) | 14 | 7.3 min | 10.4 min | 10.6 min | 0 | 3 |
| Per-circuit geometry sweeps (3of4) | 14 | 6.7 min | 8.6 min | 8.6 min | 0 | 3 |
| Per-circuit geometry sweeps (4of4) | 14 | 5.5 min | 8.6 min | 8.7 min | 0 | 3 |
| Plan node unit slices | 60 | 0.5 min | 0.5 min | 0.7 min | 0 | 0 |
| Pure-node unit suites (page-a) | 25 | 1.6 min | 3.6 min | 4.3 min | 0 | 3 |
| Pure-node unit suites (page-b) | 22 | 1.3 min | 1.4 min | 1.7 min | 0 | 1 |
| Pure-node unit suites (slow) | 15 | 5.8 min | 8.3 min | 8.6 min | 0 | 2 |
| Pure-node unit suites (vm-a1) | 30 | 2.4 min | 4.4 min | 5.3 min | 2 | 2 |
| Pure-node unit suites (vm-a2) | 22 | 1.5 min | 3.5 min | 3.7 min | 0 | 2 |
| Pure-node unit suites (vm-b1) | 29 | 0.7 min | 18.0 min | 20.1 min | 0 | 4 |
| Pure-node unit suites (vm-b2) | 29 | 4.5 min | 9.4 min | 9.4 min | 0 | 4 |
| Pure-node unit suites (vm-b3) | 26 | 0.7 min | 9.7 min | 11.2 min | 0 | 4 |
| Renderer specs on a real GPU (macos-latest, Metal) (1) | 7 | 11.8 min | 13.5 min | 13.5 min | 0 | 2 |
| Renderer specs on a real GPU (macos-latest, Metal) (2) | 7 | 14.1 min | 15.1 min | 15.1 min | 0 | 2 |
| Select specs for this change | 59 | 0.5 min | 1.0 min | 1.4 min | 0 | 1 |
| Selected specs (verdict) | 56 | 0.2 min | 0.3 min | 0.3 min | 4 | 4 |
| Smoke (page boots, __apex responds) (1) | 41 | 2.8 min | 3.6 min | 3.9 min | 0 | 1 |
| Staged build boots (minified _site, as Pages ships it) | 41 | 3.5 min | 4.0 min | 4.3 min | 0 | 2 |
| Structural guards | 57 | 0.1 min | 0.1 min | 0.1 min | 3 | 3 |
| Structural guards (tooling A) | 57 | 2.1 min | 9.2 min | 9.9 min | 1 | 3 |
| Structural guards (tooling B) | 41 | 0.5 min | 5.7 min | 6.8 min | 1 | 2 |
| Structural guards (tooling C) | 57 | 1.8 min | 8.2 min | 9.5 min | 0 | 3 |
| Structural guards (tooling D) | 41 | 0.5 min | 5.2 min | 6.7 min | 3 | 2 |
| Workflow and shader lints | 60 | 0.5 min | 0.7 min | 0.9 min | 0 | 0 |

## Families

| Family | n | p50 | p90 | max |
|---|---:|---:|---:|---:|
| CI | 37 | 0.1 min | 0.2 min | 0.3 min |
| CI (draft fast tier) | 17 | 0.1 min | 0.2 min | 0.3 min |
| Driving model (characterization traces) | 11 | 1.3 min | 1.6 min | 1.7 min |
| Emulated VR (IWER / xr-emulated) | 6 | 2.9 min | 3.0 min | 3.0 min |
| Parts option-resolution census | 60 | 0.3 min | 0.6 min | 1.2 min |
| Per-circuit geometry sweeps | 14 | 8.3 min | 12.6 min | 12.7 min |
| Plan node unit slices | 60 | 0.5 min | 0.5 min | 0.7 min |
| Pure-node unit suites | 37 | 3.7 min | 14.5 min | 20.1 min |
| Renderer specs on a real GPU (macos-latest, Metal) | 7 | 14.1 min | 15.1 min | 15.1 min |
| Select specs for this change | 59 | 0.5 min | 1.0 min | 1.4 min |
| Selected specs (change-aware gate) | 42 | 1.8 min | 8.4 min | 11.4 min |
| Selected specs (verdict) | 56 | 0.2 min | 0.3 min | 0.3 min |
| Smoke (page boots, __apex responds) | 41 | 2.8 min | 3.6 min | 3.9 min |
| Staged build boots (minified _site, as Pages ships it) | 41 | 3.5 min | 4.0 min | 4.3 min |
| Structural guards | 59 | 2.3 min | 9.2 min | 9.9 min |
| Workflow and shader lints | 60 | 0.5 min | 0.7 min | 0.9 min |

## Runs and deploy

- ci.yml runs: 60; cancelled 10%; re-gated SHAs 14 (14 extra runs).
- Fast tier (no smoke, geometry sweep, or selected-specs job ran): n=17, p50 9.6 min, p90 12.9 min.
- Full tier: n=37, p50 6.2 min, p90 20.1 min.
- Deploy push→live (successful pages.yml on claude/f1-game-project-26h3ng): n=60, p50 5.5 min, p90 8.6 min; superseded (cancelled) 0.
- DORA: deploy freq 47.8/day, lead time p50 5.5 min, change-fail 0%, MTTR p50 n/a.

## Merge path

Not measured: merge path not read: land.yml inventory incomplete (2026-12-09T03:24:08Z..2026-12-09T07:54:07Z): metadata page budget (80) exhausted

## Compared with 2026-09-16

Source of the earlier column: docs/notes/AGENT-PROCESS-RESEARCH-2026-09-16.md §0. The speed-up plan's item 14 aimed at ≈ 8 min median push-to-live (from ≈ 14).
The ci.yml sample is the newest 60 completed runs on every branch. The pages.yml sample is the newest 60 completed runs on the deploy branch. When those runs fall in one afternoon, deploy frequency per day is that afternoon spread over the span, not a monthly rate, and a cancelled pages run is a train the next push replaced.

| Step | 2026-09-16 | This window |
|---|---|---|
| CI node-suites | 11.3 min median (40/40 runs, one serial job) | slowest slice per run p50 3.7 min (n=37) |
| CI smoke, slowest shard | slowest shard median 7.4 min, p90 14.5 min | p50 2.8 min, p90 3.6 min (n=41) |
| CI selected, slowest shard | agent-view 22–40 min; wake-lock 18.6 min | p50 1.8 min, p90 8.4 min (n=42) |
| Full tier wall | median 14.3 min, p90 19.3 (23 runs) | p50 6.2 min, p90 20.1 min (n=37) |
| Push → live | median ≈ 14 min, p90 28–44 min; target after the speed-ups ≈ 8 min | p50 5.5 min, p90 8.6 min (n=60) |
| Same-SHA re-gate | 12 of 60 runs (20%) | 14 of 60 runs (23.3%), 14 SHAs |
| Cancelled ci.yml runs | 9 of 59 (15%) | 10% of 60 |

cancelled runs may hide a real failure — a killed job runs no always() step
