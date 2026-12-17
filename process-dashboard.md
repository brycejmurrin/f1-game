# Process dashboard

Generated 2026-12-17T04:54Z. ci.yml runs in the window: 60 (2026-12-15T22:23Z → 2026-12-17T04:48Z).
Job percentiles use runs that finished success or failure. Cancelled jobs are counted and left out of the percentile. A family row is the slowest matrix cell of that family in each run; a bare rollup counts only when no cell ran. Tier walls are workflow updated_at minus run_started_at (queue plus jobs). A run that only printed the draft-skip notice is in neither tier.

## Jobs

| Job | n | p50 | p90 | max | fail | cancelled |
|---|---:|---:|---:|---:|---:|---:|
| CI | 27 | 0.1 min | 0.2 min | 0.2 min | 1 | 0 |
| CI (draft fast tier) | 27 | 0.1 min | 0.2 min | 0.3 min | 2 | 0 |
| Driving model (characterization traces) | 4 | 0.6 min | 1.0 min | 1.0 min | 0 | 0 |
| Emulated VR (IWER / xr-emulated) | 1 | 2.7 min | 2.7 min | 2.7 min | 0 | 0 |
| Parts option-resolution census | 60 | 0.4 min | 0.5 min | 1.2 min | 0 | 0 |
| Per-circuit geometry sweeps | 52 | 0.1 min | 0.1 min | 0.1 min | 0 | 0 |
| Per-circuit geometry sweeps (1of4) | 2 | 0.6 min | 10.0 min | 10.0 min | 0 | 0 |
| Per-circuit geometry sweeps (2of4) | 2 | 0.6 min | 7.1 min | 7.1 min | 0 | 0 |
| Per-circuit geometry sweeps (3of4) | 2 | 0.5 min | 8.1 min | 8.1 min | 0 | 0 |
| Per-circuit geometry sweeps (4of4) | 2 | 0.6 min | 7.2 min | 7.2 min | 0 | 0 |
| Plan node unit slices | 60 | 0.5 min | 0.6 min | 0.7 min | 0 | 0 |
| Pure-node unit suites (page-a) | 7 | 3.2 min | 4.1 min | 4.1 min | 0 | 0 |
| Pure-node unit suites (page-b) | 5 | 1.4 min | 1.5 min | 1.5 min | 0 | 0 |
| Pure-node unit suites (slow) | 5 | 8.0 min | 9.0 min | 9.0 min | 0 | 0 |
| Pure-node unit suites (vm-a1) | 33 | 3.4 min | 5.0 min | 6.0 min | 0 | 1 |
| Pure-node unit suites (vm-a2) | 18 | 2.3 min | 2.8 min | 3.8 min | 0 | 0 |
| Pure-node unit suites (vm-b1) | 33 | 7.8 min | 9.4 min | 15.4 min | 0 | 2 |
| Pure-node unit suites (vm-b2) | 33 | 5.3 min | 7.0 min | 8.8 min | 0 | 2 |
| Pure-node unit suites (vm-b3) | 34 | 4.7 min | 5.9 min | 9.0 min | 0 | 1 |
| Select specs for this change | 60 | 0.6 min | 0.8 min | 1.2 min | 0 | 0 |
| Selected specs (verdict) | 56 | 0.2 min | 0.3 min | 0.3 min | 1 | 4 |
| Smoke (page boots, __apex responds) (1) | 10 | 2.6 min | 2.7 min | 2.9 min | 0 | 0 |
| Staged build boots (minified _site, as Pages ships it) | 10 | 2.8 min | 3.5 min | 3.6 min | 0 | 0 |
| Structural guards | 56 | 0.1 min | 0.1 min | 0.1 min | 3 | 4 |
| Structural guards (tooling A) | 58 | 3.7 min | 9.3 min | 10.5 min | 5 | 2 |
| Structural guards (tooling B) | 27 | 0.4 min | 6.7 min | 8.9 min | 0 | 0 |
| Structural guards (tooling C) | 56 | 3.3 min | 9.2 min | 9.8 min | 1 | 4 |
| Structural guards (tooling D) | 27 | 0.5 min | 5.2 min | 6.9 min | 0 | 0 |
| Workflow and shader lints | 60 | 0.6 min | 0.8 min | 0.9 min | 0 | 0 |

## Families

| Family | n | p50 | p90 | max |
|---|---:|---:|---:|---:|
| CI | 27 | 0.1 min | 0.2 min | 0.2 min |
| CI (draft fast tier) | 27 | 0.1 min | 0.2 min | 0.3 min |
| Driving model (characterization traces) | 4 | 0.6 min | 1.0 min | 1.0 min |
| Emulated VR (IWER / xr-emulated) | 1 | 2.7 min | 2.7 min | 2.7 min |
| Parts option-resolution census | 60 | 0.4 min | 0.5 min | 1.2 min |
| Per-circuit geometry sweeps | 2 | 0.6 min | 10.0 min | 10.0 min |
| Plan node unit slices | 60 | 0.5 min | 0.6 min | 0.7 min |
| Pure-node unit suites | 35 | 7.8 min | 9.4 min | 15.4 min |
| Select specs for this change | 60 | 0.6 min | 0.8 min | 1.2 min |
| Selected specs (change-aware gate) | 27 | 1.4 min | 9.7 min | 10.4 min |
| Selected specs (verdict) | 56 | 0.2 min | 0.3 min | 0.3 min |
| Smoke (page boots, __apex responds) | 10 | 2.6 min | 2.7 min | 2.9 min |
| Staged build boots (minified _site, as Pages ships it) | 10 | 2.8 min | 3.5 min | 3.6 min |
| Structural guards | 58 | 3.7 min | 9.7 min | 10.5 min |
| Workflow and shader lints | 60 | 0.6 min | 0.8 min | 0.9 min |

## Runs and deploy

- ci.yml runs: 60; cancelled 10%; re-gated SHAs 13 (13 extra runs).
- Fast tier (no smoke, geometry sweep, or selected-specs job ran): n=27, p50 10.1 min, p90 11.2 min.
- Full tier: n=27, p50 4.5 min, p90 13.9 min.
- Deploy push→live (successful pages.yml on claude/f1-game-project-26h3ng): n=60, p50 5.5 min, p90 7.7 min; superseded (cancelled) 0.
- DORA: deploy freq 47.3/day, lead time p50 5.5 min, change-fail 0%, MTTR p50 n/a.

## Merge path

Not measured: merge path not read: land.yml inventory incomplete (2026-12-14T04:51:46Z..2026-12-14T22:51:46Z): metadata page budget (80) exhausted

## Compared with 2026-09-16

Source of the earlier column: docs/notes/AGENT-PROCESS-RESEARCH-2026-09-16.md §0. The speed-up plan's item 14 aimed at ≈ 8 min median push-to-live (from ≈ 14).
The ci.yml sample is the newest 60 completed runs on every branch. The pages.yml sample is the newest 60 completed runs on the deploy branch. When those runs fall in one afternoon, deploy frequency per day is that afternoon spread over the span, not a monthly rate, and a cancelled pages run is a train the next push replaced.

| Step | 2026-09-16 | This window |
|---|---|---|
| CI node-suites | 11.3 min median (40/40 runs, one serial job) | slowest slice per run p50 7.8 min (n=35) |
| CI smoke, slowest shard | slowest shard median 7.4 min, p90 14.5 min | p50 2.6 min, p90 2.7 min (n=10) |
| CI selected, slowest shard | agent-view 22–40 min; wake-lock 18.6 min | p50 1.4 min, p90 9.7 min (n=27) |
| Full tier wall | median 14.3 min, p90 19.3 (23 runs) | p50 4.5 min, p90 13.9 min (n=27) |
| Push → live | median ≈ 14 min, p90 28–44 min; target after the speed-ups ≈ 8 min | p50 5.5 min, p90 7.7 min (n=60) |
| Same-SHA re-gate | 12 of 60 runs (20%) | 13 of 60 runs (21.7%), 13 SHAs |
| Cancelled ci.yml runs | 9 of 59 (15%) | 10% of 60 |

cancelled runs may hide a real failure — a killed job runs no always() step
