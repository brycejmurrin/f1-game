# Process dashboard

Generated 2026-12-10T04:56Z. ci.yml runs in the window: 60 (2026-12-08T23:37Z → 2026-12-10T04:52Z).
Job percentiles use runs that finished success or failure. Cancelled jobs are counted and left out of the percentile. A family row is the slowest matrix cell of that family in each run; a bare rollup counts only when no cell ran. Tier walls are workflow updated_at minus run_started_at (queue plus jobs). A run that only printed the draft-skip notice is in neither tier.

## Jobs

| Job | n | p50 | p90 | max | fail | cancelled |
|---|---:|---:|---:|---:|---:|---:|
| CI | 32 | 0.1 min | 0.2 min | 0.3 min | 1 | 0 |
| CI (draft fast tier) | 27 | 0.1 min | 0.2 min | 0.2 min | 1 | 0 |
| Driving model (characterization traces) | 12 | 0.7 min | 0.8 min | 0.9 min | 0 | 0 |
| Emulated VR (IWER / xr-emulated) | 5 | 2.4 min | 2.7 min | 2.7 min | 0 | 0 |
| Parts option-resolution census | 60 | 0.4 min | 1.1 min | 1.2 min | 0 | 0 |
| Per-circuit geometry sweeps | 56 | 0.1 min | 0.1 min | 0.1 min | 0 | 1 |
| Per-circuit geometry sweeps (1of4) | 8 | 8.1 min | 12.4 min | 12.4 min | 0 | 1 |
| Per-circuit geometry sweeps (2of4) | 8 | 7.9 min | 9.2 min | 9.2 min | 0 | 1 |
| Per-circuit geometry sweeps (3of4) | 8 | 6.7 min | 8.8 min | 8.8 min | 0 | 1 |
| Per-circuit geometry sweeps (4of4) | 8 | 6.7 min | 8.3 min | 8.3 min | 0 | 1 |
| Plan node unit slices | 60 | 0.5 min | 0.6 min | 0.7 min | 0 | 0 |
| Pure-node unit suites (page-a) | 26 | 2.9 min | 4.2 min | 4.5 min | 0 | 0 |
| Pure-node unit suites (page-b) | 18 | 1.3 min | 1.6 min | 1.7 min | 0 | 0 |
| Pure-node unit suites (slow) | 23 | 6.3 min | 8.7 min | 10.3 min | 0 | 0 |
| Pure-node unit suites (vm-a1) | 36 | 2.8 min | 4.6 min | 5.2 min | 0 | 0 |
| Pure-node unit suites (vm-a2) | 23 | 2.1 min | 2.6 min | 3.1 min | 0 | 0 |
| Pure-node unit suites (vm-b1) | 34 | 9.7 min | 13.7 min | 19.4 min | 0 | 1 |
| Pure-node unit suites (vm-b2) | 38 | 5.3 min | 8.9 min | 8.9 min | 1 | 0 |
| Pure-node unit suites (vm-b3) | 33 | 6.2 min | 7.9 min | 11.0 min | 0 | 1 |
| Renderer specs on a real GPU (macos-latest, Metal) (1) | 5 | 11.7 min | 13.4 min | 13.4 min | 0 | 0 |
| Renderer specs on a real GPU (macos-latest, Metal) (2) | 5 | 12.7 min | 13.4 min | 13.4 min | 0 | 0 |
| Select specs for this change | 60 | 0.5 min | 0.8 min | 1.1 min | 0 | 0 |
| Selected specs (verdict) | 59 | 0.1 min | 0.3 min | 0.4 min | 1 | 1 |
| Smoke (page boots, __apex responds) (1) | 26 | 3.1 min | 4.3 min | 5.0 min | 0 | 0 |
| Staged build boots (minified _site, as Pages ships it) | 26 | 3.6 min | 4.5 min | 4.9 min | 0 | 0 |
| Structural guards | 59 | 0.1 min | 0.1 min | 0.1 min | 1 | 1 |
| Structural guards (tooling A) | 59 | 3.1 min | 7.9 min | 9.5 min | 0 | 1 |
| Structural guards (tooling B) | 32 | 2.4 min | 7.4 min | 7.6 min | 0 | 1 |
| Structural guards (tooling C) | 60 | 3.6 min | 8.0 min | 9.3 min | 0 | 0 |
| Structural guards (tooling D) | 33 | 3.0 min | 5.6 min | 6.2 min | 2 | 0 |
| Workflow and shader lints | 60 | 0.6 min | 0.7 min | 0.9 min | 0 | 0 |

## Families

| Family | n | p50 | p90 | max |
|---|---:|---:|---:|---:|
| CI | 32 | 0.1 min | 0.2 min | 0.3 min |
| CI (draft fast tier) | 27 | 0.1 min | 0.2 min | 0.2 min |
| Driving model (characterization traces) | 12 | 0.7 min | 0.8 min | 0.9 min |
| Emulated VR (IWER / xr-emulated) | 5 | 2.4 min | 2.7 min | 2.7 min |
| Parts option-resolution census | 60 | 0.4 min | 1.1 min | 1.2 min |
| Per-circuit geometry sweeps | 8 | 9.2 min | 12.4 min | 12.4 min |
| Plan node unit slices | 60 | 0.5 min | 0.6 min | 0.7 min |
| Pure-node unit suites | 38 | 9.7 min | 13.7 min | 19.4 min |
| Renderer specs on a real GPU (macos-latest, Metal) | 5 | 12.8 min | 13.4 min | 13.4 min |
| Select specs for this change | 60 | 0.5 min | 0.8 min | 1.1 min |
| Selected specs (change-aware gate) | 26 | 5.5 min | 11.6 min | 12.0 min |
| Selected specs (verdict) | 59 | 0.1 min | 0.3 min | 0.4 min |
| Smoke (page boots, __apex responds) | 26 | 3.1 min | 4.3 min | 5.0 min |
| Staged build boots (minified _site, as Pages ships it) | 26 | 3.6 min | 4.5 min | 4.9 min |
| Structural guards | 60 | 3.7 min | 8.2 min | 9.5 min |
| Workflow and shader lints | 60 | 0.6 min | 0.7 min | 0.9 min |

## Runs and deploy

- ci.yml runs: 60; cancelled 1.7%; re-gated SHAs 11 (11 extra runs).
- Fast tier (no smoke, geometry sweep, or selected-specs job ran): n=34, p50 4.1 min, p90 11.6 min.
- Full tier: n=25, p50 12.4 min, p90 21.7 min.
- Deploy push→live (successful pages.yml on claude/f1-game-project-26h3ng): n=59, p50 5.4 min, p90 9.2 min; superseded (cancelled) 0.
- DORA: deploy freq 48.4/day, lead time p50 5.4 min, change-fail 1.7%, MTTR p50 41.5 min.

## Merge path

Not measured: merge path not read: land.yml inventory incomplete (2026-12-08T01:09:07Z..2026-12-08T03:24:06Z): metadata page budget (80) exhausted

## Compared with 2026-09-16

Source of the earlier column: docs/notes/AGENT-PROCESS-RESEARCH-2026-09-16.md §0. The speed-up plan's item 14 aimed at ≈ 8 min median push-to-live (from ≈ 14).
The ci.yml sample is the newest 60 completed runs on every branch. The pages.yml sample is the newest 60 completed runs on the deploy branch. When those runs fall in one afternoon, deploy frequency per day is that afternoon spread over the span, not a monthly rate, and a cancelled pages run is a train the next push replaced.

| Step | 2026-09-16 | This window |
|---|---|---|
| CI node-suites | 11.3 min median (40/40 runs, one serial job) | slowest slice per run p50 9.7 min (n=38) |
| CI smoke, slowest shard | slowest shard median 7.4 min, p90 14.5 min | p50 3.1 min, p90 4.3 min (n=26) |
| CI selected, slowest shard | agent-view 22–40 min; wake-lock 18.6 min | p50 5.5 min, p90 11.6 min (n=26) |
| Full tier wall | median 14.3 min, p90 19.3 (23 runs) | p50 12.4 min, p90 21.7 min (n=25) |
| Push → live | median ≈ 14 min, p90 28–44 min; target after the speed-ups ≈ 8 min | p50 5.4 min, p90 9.2 min (n=59) |
| Same-SHA re-gate | 12 of 60 runs (20%) | 11 of 60 runs (18.3%), 11 SHAs |
| Cancelled ci.yml runs | 9 of 59 (15%) | 1.7% of 60 |

cancelled runs may hide a real failure — a killed job runs no always() step
