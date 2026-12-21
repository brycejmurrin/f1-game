# Process dashboard

Generated 2026-12-21T04:54Z. ci.yml runs in the window: 60 (2026-12-19T04:01Z → 2026-12-21T04:45Z).
Job percentiles use runs that finished success or failure. Cancelled jobs are counted and left out of the percentile. A family row is the slowest matrix cell of that family in each run; a bare rollup counts only when no cell ran. Tier walls are workflow updated_at minus run_started_at (queue plus jobs). A run that only printed the draft-skip notice is in neither tier.

## Jobs

| Job | n | p50 | p90 | max | fail | cancelled |
|---|---:|---:|---:|---:|---:|---:|
| CI | 40 | 0.1 min | 0.1 min | 0.2 min | 5 | 0 |
| CI (draft fast tier) | 16 | 0.1 min | 0.2 min | 0.2 min | 2 | 0 |
| Driving model (characterization traces) | 8 | 0.7 min | 1.0 min | 1.0 min | 0 | 1 |
| Parts option-resolution census | 60 | 0.4 min | 1.1 min | 1.4 min | 0 | 0 |
| Per-circuit geometry sweeps | 53 | 0.1 min | 0.1 min | 0.1 min | 0 | 1 |
| Per-circuit geometry sweeps (1of4) | 8 | 7.1 min | 9.6 min | 9.6 min | 0 | 0 |
| Per-circuit geometry sweeps (2of4) | 8 | 6.8 min | 10.4 min | 10.4 min | 0 | 0 |
| Per-circuit geometry sweeps (3of4) | 8 | 8.1 min | 11.0 min | 11.0 min | 0 | 0 |
| Per-circuit geometry sweeps (4of4) | 8 | 8.3 min | 10.5 min | 10.5 min | 0 | 0 |
| Plan node unit slices | 60 | 0.5 min | 0.6 min | 0.7 min | 0 | 0 |
| Pure-node unit suites (page-a) | 20 | 3.2 min | 4.3 min | 4.4 min | 0 | 0 |
| Pure-node unit suites (page-b) | 13 | 1.2 min | 1.6 min | 1.7 min | 0 | 0 |
| Pure-node unit suites (slow) | 19 | 5.8 min | 8.4 min | 8.9 min | 0 | 1 |
| Pure-node unit suites (vm-a1) | 56 | 3.3 min | 5.1 min | 6.4 min | 0 | 1 |
| Pure-node unit suites (vm-a2) | 53 | 1.3 min | 2.4 min | 3.6 min | 0 | 1 |
| Pure-node unit suites (vm-b1) | 56 | 5.3 min | 7.2 min | 10.4 min | 0 | 2 |
| Pure-node unit suites (vm-b2) | 56 | 6.4 min | 8.5 min | 11.5 min | 0 | 2 |
| Pure-node unit suites (vm-b3) | 56 | 6.1 min | 9.4 min | 12.9 min | 0 | 2 |
| Renderer specs on a real GPU (macos-latest, Metal) (1) | 1 | 13.2 min | 13.2 min | 13.2 min | 0 | 1 |
| Renderer specs on a real GPU (macos-latest, Metal) (2) | 1 | 12.7 min | 12.7 min | 12.7 min | 0 | 1 |
| Select specs for this change | 60 | 0.6 min | 0.9 min | 1.1 min | 0 | 0 |
| Selected specs (verdict) | 56 | 0.1 min | 0.2 min | 0.7 min | 5 | 4 |
| Smoke (page boots, __apex responds) (1) | 20 | 2.7 min | 3.4 min | 3.5 min | 0 | 0 |
| Staged build boots (minified _site, as Pages ships it) | 20 | 2.9 min | 3.6 min | 3.9 min | 0 | 1 |
| Structural guards | 58 | 0.1 min | 0.1 min | 0.1 min | 2 | 2 |
| Structural guards (tooling A) | 59 | 3.4 min | 8.8 min | 9.9 min | 1 | 1 |
| Structural guards (tooling B) | 43 | 0.5 min | 5.5 min | 7.5 min | 1 | 0 |
| Structural guards (tooling C) | 59 | 3.6 min | 10.0 min | 10.9 min | 1 | 1 |
| Structural guards (tooling D) | 42 | 0.5 min | 6.5 min | 8.2 min | 0 | 1 |
| Workflow and shader lints | 59 | 0.5 min | 0.7 min | 1.1 min | 0 | 1 |
| ci-freeze | 60 | 0.1 min | 0.2 min | 0.3 min | 0 | 0 |

## Families

| Family | n | p50 | p90 | max |
|---|---:|---:|---:|---:|
| CI | 40 | 0.1 min | 0.1 min | 0.2 min |
| CI (draft fast tier) | 16 | 0.1 min | 0.2 min | 0.2 min |
| Driving model (characterization traces) | 8 | 0.7 min | 1.0 min | 1.0 min |
| Parts option-resolution census | 60 | 0.4 min | 1.1 min | 1.4 min |
| Per-circuit geometry sweeps | 8 | 10.4 min | 11.0 min | 11.0 min |
| Plan node unit slices | 60 | 0.5 min | 0.6 min | 0.7 min |
| Pure-node unit suites | 59 | 7.0 min | 10.4 min | 12.9 min |
| Renderer specs on a real GPU (macos-latest, Metal) | 1 | 13.2 min | 13.2 min | 13.2 min |
| Select specs for this change | 60 | 0.6 min | 0.9 min | 1.1 min |
| Selected specs (change-aware gate) | 43 | 1.7 min | 9.3 min | 9.9 min |
| Selected specs (verdict) | 56 | 0.1 min | 0.2 min | 0.7 min |
| Smoke (page boots, __apex responds) | 20 | 2.7 min | 3.4 min | 3.5 min |
| Staged build boots (minified _site, as Pages ships it) | 20 | 2.9 min | 3.6 min | 3.9 min |
| Structural guards | 59 | 3.7 min | 10.0 min | 10.9 min |
| Workflow and shader lints | 59 | 0.5 min | 0.7 min | 1.1 min |
| ci-freeze | 60 | 0.1 min | 0.2 min | 0.3 min |

## Runs and deploy

- ci.yml runs: 60; cancelled 6.7%; re-gated SHAs 12 (12 extra runs).
- Fast tier (no smoke, geometry sweep, or selected-specs job ran): n=16, p50 10.7 min, p90 11.8 min.
- Full tier: n=40, p50 3.9 min, p90 13.6 min.
- Deploy push→live (successful pages.yml on claude/f1-game-project-26h3ng): n=60, p50 6.1 min, p90 9.3 min; superseded (cancelled) 0.
- DORA: deploy freq 29.6/day, lead time p50 6.1 min, change-fail 0%, MTTR p50 n/a.

## Merge path

Not measured: merge path not read: land.yml inventory incomplete (2026-12-18T04:52:10Z..2026-12-18T09:22:10Z): metadata page budget (80) exhausted

## Compared with 2026-09-16

Source of the earlier column: docs/notes/AGENT-PROCESS-RESEARCH-2026-09-16.md §0. The speed-up plan's item 14 aimed at ≈ 8 min median push-to-live (from ≈ 14).
The ci.yml sample is the newest 60 completed runs on every branch. The pages.yml sample is the newest 60 completed runs on the deploy branch. When those runs fall in one afternoon, deploy frequency per day is that afternoon spread over the span, not a monthly rate, and a cancelled pages run is a train the next push replaced.

| Step | 2026-09-16 | This window |
|---|---|---|
| CI node-suites | 11.3 min median (40/40 runs, one serial job) | slowest slice per run p50 7.0 min (n=59) |
| CI smoke, slowest shard | slowest shard median 7.4 min, p90 14.5 min | p50 2.7 min, p90 3.4 min (n=20) |
| CI selected, slowest shard | agent-view 22–40 min; wake-lock 18.6 min | p50 1.7 min, p90 9.3 min (n=43) |
| Full tier wall | median 14.3 min, p90 19.3 (23 runs) | p50 3.9 min, p90 13.6 min (n=40) |
| Push → live | median ≈ 14 min, p90 28–44 min; target after the speed-ups ≈ 8 min | p50 6.1 min, p90 9.3 min (n=60) |
| Same-SHA re-gate | 12 of 60 runs (20%) | 12 of 60 runs (20%), 12 SHAs |
| Cancelled ci.yml runs | 9 of 59 (15%) | 6.7% of 60 |

cancelled runs may hide a real failure — a killed job runs no always() step
