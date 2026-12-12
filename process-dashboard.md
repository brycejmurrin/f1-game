# Process dashboard

Generated 2026-12-12T04:55Z. ci.yml runs in the window: 60 (2026-12-10T17:30Z → 2026-12-12T04:52Z).
Job percentiles use runs that finished success or failure. Cancelled jobs are counted and left out of the percentile. A family row is the slowest matrix cell of that family in each run; a bare rollup counts only when no cell ran. Tier walls are workflow updated_at minus run_started_at (queue plus jobs). A run that only printed the draft-skip notice is in neither tier.

## Jobs

| Job | n | p50 | p90 | max | fail | cancelled |
|---|---:|---:|---:|---:|---:|---:|
| CI | 31 | 0.1 min | 0.2 min | 0.2 min | 3 | 0 |
| CI (draft fast tier) | 28 | 0.1 min | 0.2 min | 0.3 min | 2 | 0 |
| Driving model (characterization traces) | 8 | 0.8 min | 1.0 min | 1.0 min | 0 | 0 |
| Emulated VR (IWER / xr-emulated) | 2 | 1.8 min | 2.2 min | 2.2 min | 0 | 0 |
| Parts option-resolution census | 60 | 0.3 min | 0.5 min | 1.2 min | 0 | 0 |
| Per-circuit geometry sweeps | 57 | 0.1 min | 0.1 min | 0.1 min | 0 | 0 |
| Per-circuit geometry sweeps (1of4) | 8 | 1.6 min | 12.2 min | 12.2 min | 0 | 0 |
| Per-circuit geometry sweeps (2of4) | 8 | 0.7 min | 10.4 min | 10.4 min | 0 | 0 |
| Per-circuit geometry sweeps (3of4) | 8 | 0.6 min | 8.7 min | 8.7 min | 0 | 0 |
| Per-circuit geometry sweeps (4of4) | 8 | 0.5 min | 8.6 min | 8.6 min | 0 | 0 |
| Plan node unit slices | 60 | 0.4 min | 0.5 min | 2.5 min | 0 | 0 |
| Pure-node unit suites (page-a) | 28 | 2.1 min | 3.5 min | 4.1 min | 0 | 0 |
| Pure-node unit suites (page-b) | 10 | 0.6 min | 1.3 min | 1.4 min | 0 | 0 |
| Pure-node unit suites (slow) | 20 | 1.0 min | 6.4 min | 9.0 min | 0 | 0 |
| Pure-node unit suites (vm-a1) | 37 | 3.2 min | 4.7 min | 5.9 min | 1 | 0 |
| Pure-node unit suites (vm-a2) | 22 | 1.3 min | 2.3 min | 3.0 min | 0 | 0 |
| Pure-node unit suites (vm-b1) | 42 | 0.5 min | 11.7 min | 19.9 min | 0 | 1 |
| Pure-node unit suites (vm-b2) | 50 | 4.7 min | 6.0 min | 9.6 min | 0 | 0 |
| Pure-node unit suites (vm-b3) | 39 | 0.5 min | 6.8 min | 7.9 min | 1 | 0 |
| Renderer specs on a real GPU (macos-latest, Metal) (1) | 1 | 9.2 min | 9.2 min | 9.2 min | 0 | 0 |
| Renderer specs on a real GPU (macos-latest, Metal) (2) | 1 | 6.6 min | 6.6 min | 6.6 min | 0 | 0 |
| Select specs for this change | 60 | 0.5 min | 0.7 min | 1.1 min | 0 | 0 |
| Selected specs (verdict) | 60 | 0.2 min | 0.3 min | 0.3 min | 3 | 0 |
| Smoke (page boots, __apex responds) (1) | 31 | 2.8 min | 3.2 min | 3.6 min | 0 | 0 |
| Staged build boots (minified _site, as Pages ships it) | 31 | 2.9 min | 3.5 min | 3.9 min | 0 | 0 |
| Structural guards | 60 | 0.1 min | 0.1 min | 0.1 min | 2 | 0 |
| Structural guards (tooling A) | 60 | 2.7 min | 5.2 min | 9.9 min | 0 | 0 |
| Structural guards (tooling B) | 32 | 0.4 min | 5.0 min | 7.9 min | 0 | 0 |
| Structural guards (tooling C) | 60 | 2.1 min | 6.4 min | 9.2 min | 2 | 0 |
| Structural guards (tooling D) | 32 | 0.4 min | 4.8 min | 6.8 min | 0 | 0 |
| Workflow and shader lints | 60 | 0.5 min | 0.8 min | 0.9 min | 0 | 0 |

## Families

| Family | n | p50 | p90 | max |
|---|---:|---:|---:|---:|
| CI | 31 | 0.1 min | 0.2 min | 0.2 min |
| CI (draft fast tier) | 28 | 0.1 min | 0.2 min | 0.3 min |
| Driving model (characterization traces) | 8 | 0.8 min | 1.0 min | 1.0 min |
| Emulated VR (IWER / xr-emulated) | 2 | 1.8 min | 2.2 min | 2.2 min |
| Parts option-resolution census | 60 | 0.3 min | 0.5 min | 1.2 min |
| Per-circuit geometry sweeps | 8 | 1.6 min | 12.2 min | 12.2 min |
| Plan node unit slices | 60 | 0.4 min | 0.5 min | 2.5 min |
| Pure-node unit suites | 50 | 5.5 min | 11.7 min | 19.9 min |
| Renderer specs on a real GPU (macos-latest, Metal) | 1 | 9.2 min | 9.2 min | 9.2 min |
| Select specs for this change | 60 | 0.5 min | 0.7 min | 1.1 min |
| Selected specs (change-aware gate) | 31 | 1.3 min | 9.5 min | 11.1 min |
| Selected specs (verdict) | 60 | 0.2 min | 0.3 min | 0.3 min |
| Smoke (page boots, __apex responds) | 31 | 2.8 min | 3.2 min | 3.6 min |
| Staged build boots (minified _site, as Pages ships it) | 31 | 2.9 min | 3.5 min | 3.9 min |
| Structural guards | 60 | 2.7 min | 6.7 min | 9.9 min |
| Workflow and shader lints | 60 | 0.5 min | 0.8 min | 0.9 min |

## Runs and deploy

- ci.yml runs: 60; cancelled 1.7%; re-gated SHAs 22 (22 extra runs).
- Fast tier (no smoke, geometry sweep, or selected-specs job ran): n=29, p50 6.2 min, p90 12.4 min.
- Full tier: n=30, p50 4.8 min, p90 13.1 min.
- Deploy push→live (successful pages.yml on claude/f1-game-project-26h3ng): n=60, p50 5.8 min, p90 9.5 min; superseded (cancelled) 0.
- DORA: deploy freq 40.7/day, lead time p50 5.8 min, change-fail 0%, MTTR p50 n/a.

## Merge path

Not measured: merge path not read: land.yml inventory incomplete (2026-12-10T03:22:41Z..2026-12-10T07:52:40Z): metadata page budget (80) exhausted

## Compared with 2026-09-16

Source of the earlier column: docs/notes/AGENT-PROCESS-RESEARCH-2026-09-16.md §0. The speed-up plan's item 14 aimed at ≈ 8 min median push-to-live (from ≈ 14).
The ci.yml sample is the newest 60 completed runs on every branch. The pages.yml sample is the newest 60 completed runs on the deploy branch. When those runs fall in one afternoon, deploy frequency per day is that afternoon spread over the span, not a monthly rate, and a cancelled pages run is a train the next push replaced.

| Step | 2026-09-16 | This window |
|---|---|---|
| CI node-suites | 11.3 min median (40/40 runs, one serial job) | slowest slice per run p50 5.5 min (n=50) |
| CI smoke, slowest shard | slowest shard median 7.4 min, p90 14.5 min | p50 2.8 min, p90 3.2 min (n=31) |
| CI selected, slowest shard | agent-view 22–40 min; wake-lock 18.6 min | p50 1.3 min, p90 9.5 min (n=31) |
| Full tier wall | median 14.3 min, p90 19.3 (23 runs) | p50 4.8 min, p90 13.1 min (n=30) |
| Push → live | median ≈ 14 min, p90 28–44 min; target after the speed-ups ≈ 8 min | p50 5.8 min, p90 9.5 min (n=60) |
| Same-SHA re-gate | 12 of 60 runs (20%) | 22 of 60 runs (36.7%), 22 SHAs |
| Cancelled ci.yml runs | 9 of 59 (15%) | 1.7% of 60 |

cancelled runs may hide a real failure — a killed job runs no always() step
