# Process dashboard

Generated 2026-12-20T04:54Z. ci.yml runs in the window: 60 (2026-12-18T09:04Z → 2026-12-20T04:47Z).
Job percentiles use runs that finished success or failure. Cancelled jobs are counted and left out of the percentile. A family row is the slowest matrix cell of that family in each run; a bare rollup counts only when no cell ran. Tier walls are workflow updated_at minus run_started_at (queue plus jobs). A run that only printed the draft-skip notice is in neither tier.

## Jobs

| Job | n | p50 | p90 | max | fail | cancelled |
|---|---:|---:|---:|---:|---:|---:|
| CI | 34 | 0.1 min | 0.1 min | 0.2 min | 2 | 0 |
| CI (draft fast tier) | 23 | 0.1 min | 0.2 min | 0.2 min | 2 | 0 |
| Driving model (characterization traces) | 4 | 0.8 min | 1.0 min | 1.0 min | 0 | 1 |
| Emulated VR (IWER / xr-emulated) | 1 | 2.5 min | 2.5 min | 2.5 min | 0 | 1 |
| Parts option-resolution census | 59 | 0.4 min | 1.1 min | 1.3 min | 0 | 1 |
| Per-circuit geometry sweeps | 50 | 0.1 min | 0.1 min | 0.1 min | 0 | 1 |
| Per-circuit geometry sweeps (1of4) | 6 | 0.5 min | 9.1 min | 9.1 min | 0 | 0 |
| Per-circuit geometry sweeps (2of4) | 6 | 0.4 min | 8.2 min | 8.2 min | 0 | 0 |
| Per-circuit geometry sweeps (3of4) | 6 | 0.6 min | 8.3 min | 8.3 min | 0 | 0 |
| Per-circuit geometry sweeps (4of4) | 6 | 1.1 min | 9.3 min | 9.3 min | 0 | 0 |
| Plan node unit slices | 59 | 0.5 min | 0.6 min | 0.7 min | 0 | 1 |
| Pure-node unit suites (page-a) | 13 | 2.8 min | 3.4 min | 4.3 min | 0 | 0 |
| Pure-node unit suites (page-b) | 8 | 1.3 min | 1.5 min | 1.5 min | 0 | 0 |
| Pure-node unit suites (slow) | 15 | 5.3 min | 8.8 min | 8.9 min | 0 | 0 |
| Pure-node unit suites (vm-a1) | 44 | 3.6 min | 5.0 min | 6.1 min | 1 | 0 |
| Pure-node unit suites (vm-a2) | 39 | 1.5 min | 2.7 min | 3.7 min | 0 | 0 |
| Pure-node unit suites (vm-b1) | 37 | 5.2 min | 6.6 min | 8.1 min | 0 | 2 |
| Pure-node unit suites (vm-b2) | 38 | 6.5 min | 7.8 min | 11.2 min | 0 | 2 |
| Pure-node unit suites (vm-b3) | 37 | 6.2 min | 8.0 min | 12.6 min | 0 | 2 |
| Real WebRTC handshake (rtc:e2e) | 2 | 1.6 min | 1.6 min | 1.6 min | 0 | 1 |
| Renderer specs on a real GPU (macos-latest, Metal) (1) | 4 | 9.7 min | 10.7 min | 10.7 min | 0 | 0 |
| Renderer specs on a real GPU (macos-latest, Metal) (2) | 4 | 11.5 min | 12.0 min | 12.0 min | 0 | 0 |
| Select specs for this change | 59 | 0.6 min | 0.7 min | 1.7 min | 0 | 1 |
| Selected specs (verdict) | 57 | 0.1 min | 0.2 min | 0.3 min | 2 | 3 |
| Smoke (page boots, __apex responds) (1) | 20 | 2.5 min | 2.9 min | 3.2 min | 0 | 0 |
| Staged build boots (minified _site, as Pages ships it) | 20 | 2.9 min | 3.3 min | 4.0 min | 0 | 1 |
| Structural guards | 57 | 0.1 min | 0.1 min | 0.1 min | 2 | 3 |
| Structural guards (tooling A) | 58 | 4.3 min | 9.4 min | 10.1 min | 1 | 2 |
| Structural guards (tooling B) | 34 | 2.2 min | 5.1 min | 6.4 min | 0 | 0 |
| Structural guards (tooling C) | 57 | 4.5 min | 9.6 min | 11.3 min | 2 | 3 |
| Structural guards (tooling D) | 34 | 2.5 min | 5.6 min | 6.5 min | 0 | 0 |
| Workflow and shader lints | 59 | 0.6 min | 0.7 min | 0.8 min | 0 | 1 |
| ci-freeze | 60 | 0.1 min | 0.2 min | 0.2 min | 0 | 0 |

## Families

| Family | n | p50 | p90 | max |
|---|---:|---:|---:|---:|
| CI | 34 | 0.1 min | 0.1 min | 0.2 min |
| CI (draft fast tier) | 23 | 0.1 min | 0.2 min | 0.2 min |
| Driving model (characterization traces) | 4 | 0.8 min | 1.0 min | 1.0 min |
| Emulated VR (IWER / xr-emulated) | 1 | 2.5 min | 2.5 min | 2.5 min |
| Parts option-resolution census | 59 | 0.4 min | 1.1 min | 1.3 min |
| Per-circuit geometry sweeps | 6 | 1.1 min | 9.3 min | 9.3 min |
| Plan node unit slices | 59 | 0.5 min | 0.6 min | 0.7 min |
| Pure-node unit suites | 45 | 6.7 min | 8.0 min | 12.6 min |
| Real WebRTC handshake (rtc:e2e) | 2 | 1.6 min | 1.6 min | 1.6 min |
| Renderer specs on a real GPU (macos-latest, Metal) | 4 | 11.5 min | 12.0 min | 12.0 min |
| Select specs for this change | 59 | 0.6 min | 0.7 min | 1.7 min |
| Selected specs (change-aware gate) | 34 | 1.2 min | 2.4 min | 9.3 min |
| Selected specs (verdict) | 57 | 0.1 min | 0.2 min | 0.3 min |
| Smoke (page boots, __apex responds) | 20 | 2.5 min | 2.9 min | 3.2 min |
| Staged build boots (minified _site, as Pages ships it) | 20 | 2.9 min | 3.3 min | 4.0 min |
| Structural guards | 58 | 5.2 min | 9.8 min | 11.3 min |
| Workflow and shader lints | 59 | 0.6 min | 0.7 min | 0.8 min |
| ci-freeze | 60 | 0.1 min | 0.2 min | 0.2 min |

## Runs and deploy

- ci.yml runs: 60; cancelled 5%; re-gated SHAs 18 (18 extra runs).
- Fast tier (no smoke, geometry sweep, or selected-specs job ran): n=23, p50 11.5 min, p90 12.9 min.
- Full tier: n=34, p50 7.0 min, p90 17.5 min.
- Deploy push→live (successful pages.yml on claude/f1-game-project-26h3ng): n=60, p50 6.3 min, p90 9.2 min; superseded (cancelled) 0.
- DORA: deploy freq 32.9/day, lead time p50 6.3 min, change-fail 0%, MTTR p50 n/a.

## Merge path

Not measured: merge path not read: land.yml inventory incomplete (2026-12-17T22:51:53Z..2026-12-18T01:06:52Z): metadata page budget (80) exhausted

## Compared with 2026-09-16

Source of the earlier column: docs/notes/AGENT-PROCESS-RESEARCH-2026-09-16.md §0. The speed-up plan's item 14 aimed at ≈ 8 min median push-to-live (from ≈ 14).
The ci.yml sample is the newest 60 completed runs on every branch. The pages.yml sample is the newest 60 completed runs on the deploy branch. When those runs fall in one afternoon, deploy frequency per day is that afternoon spread over the span, not a monthly rate, and a cancelled pages run is a train the next push replaced.

| Step | 2026-09-16 | This window |
|---|---|---|
| CI node-suites | 11.3 min median (40/40 runs, one serial job) | slowest slice per run p50 6.7 min (n=45) |
| CI smoke, slowest shard | slowest shard median 7.4 min, p90 14.5 min | p50 2.5 min, p90 2.9 min (n=20) |
| CI selected, slowest shard | agent-view 22–40 min; wake-lock 18.6 min | p50 1.2 min, p90 2.4 min (n=34) |
| Full tier wall | median 14.3 min, p90 19.3 (23 runs) | p50 7.0 min, p90 17.5 min (n=34) |
| Push → live | median ≈ 14 min, p90 28–44 min; target after the speed-ups ≈ 8 min | p50 6.3 min, p90 9.2 min (n=60) |
| Same-SHA re-gate | 12 of 60 runs (20%) | 18 of 60 runs (30%), 18 SHAs |
| Cancelled ci.yml runs | 9 of 59 (15%) | 5% of 60 |

cancelled runs may hide a real failure — a killed job runs no always() step
