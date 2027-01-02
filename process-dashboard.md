# Process dashboard

Generated 2027-01-02T04:54Z. ci.yml runs in the window: 60 (2026-12-31T21:42Z → 2027-01-02T04:50Z).
Job percentiles use runs that finished success or failure. Cancelled jobs are counted and left out of the percentile. A family row is the slowest matrix cell of that family in each run; a bare rollup counts only when no cell ran. Tier walls are workflow updated_at minus run_started_at (queue plus jobs). A run that only printed the draft-skip notice is in neither tier.

## Jobs

| Job | n | p50 | p90 | max | fail | cancelled |
|---|---:|---:|---:|---:|---:|---:|
| CI | 35 | 0.1 min | 0.2 min | 0.2 min | 1 | 0 |
| CI (draft fast tier) | 23 | 0.1 min | 0.1 min | 0.1 min | 5 | 0 |
| Driving model (characterization traces) | 6 | 0.8 min | 0.9 min | 0.9 min | 0 | 0 |
| Parts option-resolution census | 60 | 0.4 min | 0.5 min | 0.5 min | 0 | 0 |
| Per-circuit geometry sweeps | 60 | 0.1 min | 0.1 min | 0.1 min | 0 | 0 |
| Plan node unit slices | 60 | 0.6 min | 0.7 min | 0.7 min | 0 | 0 |
| Pure-node unit suites (page-a) | 21 | 2.7 min | 4.4 min | 4.5 min | 0 | 0 |
| Pure-node unit suites (page-b) | 7 | 1.3 min | 1.9 min | 1.9 min | 0 | 0 |
| Pure-node unit suites (slow) | 23 | 1.4 min | 10.6 min | 13.1 min | 0 | 0 |
| Pure-node unit suites (vm-a1) | 47 | 4.3 min | 7.4 min | 9.1 min | 0 | 2 |
| Pure-node unit suites (vm-a2) | 42 | 1.7 min | 2.8 min | 3.8 min | 0 | 0 |
| Pure-node unit suites (vm-b1) | 42 | 0.7 min | 9.4 min | 12.9 min | 1 | 0 |
| Pure-node unit suites (vm-b2) | 47 | 14.0 min | 18.8 min | 22.7 min | 2 | 2 |
| Pure-node unit suites (vm-b3) | 42 | 0.6 min | 9.4 min | 15.4 min | 3 | 0 |
| Real WebRTC handshake (rtc:e2e) | 4 | 1.6 min | 1.8 min | 1.8 min | 0 | 0 |
| Renderer specs on a real GPU (macos-latest, Metal) (1) | 1 | 10.7 min | 10.7 min | 10.7 min | 0 | 0 |
| Renderer specs on a real GPU (macos-latest, Metal) (2) | 1 | 8.8 min | 8.8 min | 8.8 min | 0 | 0 |
| Select specs for this change | 60 | 0.6 min | 0.8 min | 0.9 min | 0 | 0 |
| Selected specs (verdict) | 58 | 0.1 min | 0.2 min | 0.3 min | 1 | 2 |
| Smoke (page boots, __apex responds) (1) | 26 | 2.6 min | 3.4 min | 4.1 min | 0 | 0 |
| Staged build boots (minified _site, as Pages ships it) | 26 | 3.1 min | 3.8 min | 4.1 min | 0 | 0 |
| Structural guards | 58 | 0.1 min | 0.1 min | 0.1 min | 2 | 2 |
| Structural guards (tooling A) | 58 | 6.7 min | 12.2 min | 19.0 min | 1 | 2 |
| Structural guards (tooling B) | 35 | 6.4 min | 10.1 min | 10.6 min | 0 | 1 |
| Structural guards (tooling C) | 58 | 7.8 min | 17.0 min | 20.8 min | 1 | 2 |
| Structural guards (tooling D) | 35 | 7.7 min | 11.5 min | 11.7 min | 0 | 1 |
| Workflow and shader lints | 60 | 0.6 min | 0.7 min | 0.8 min | 0 | 0 |
| ci-freeze | 60 | 0.1 min | 0.2 min | 0.3 min | 0 | 0 |

## Families

| Family | n | p50 | p90 | max |
|---|---:|---:|---:|---:|
| CI | 35 | 0.1 min | 0.2 min | 0.2 min |
| CI (draft fast tier) | 23 | 0.1 min | 0.1 min | 0.1 min |
| Driving model (characterization traces) | 6 | 0.8 min | 0.9 min | 0.9 min |
| Parts option-resolution census | 60 | 0.4 min | 0.5 min | 0.5 min |
| Per-circuit geometry sweeps | 60 | 0.1 min | 0.1 min | 0.1 min |
| Plan node unit slices | 60 | 0.6 min | 0.7 min | 0.7 min |
| Pure-node unit suites | 51 | 14.0 min | 18.4 min | 22.7 min |
| Real WebRTC handshake (rtc:e2e) | 4 | 1.6 min | 1.8 min | 1.8 min |
| Renderer specs on a real GPU (macos-latest, Metal) | 1 | 10.7 min | 10.7 min | 10.7 min |
| Select specs for this change | 60 | 0.6 min | 0.8 min | 0.9 min |
| Selected specs (change-aware gate) | 36 | 2.3 min | 9.7 min | 11.2 min |
| Selected specs (verdict) | 58 | 0.1 min | 0.2 min | 0.3 min |
| Smoke (page boots, __apex responds) | 26 | 2.6 min | 3.4 min | 4.1 min |
| Staged build boots (minified _site, as Pages ships it) | 26 | 3.1 min | 3.8 min | 4.1 min |
| Structural guards | 58 | 9.9 min | 18.8 min | 20.8 min |
| Workflow and shader lints | 60 | 0.6 min | 0.7 min | 0.8 min |
| ci-freeze | 60 | 0.1 min | 0.2 min | 0.3 min |

## Runs and deploy

- ci.yml runs: 60; cancelled 3.3%; re-gated SHAs 17 (17 extra runs).
- Fast tier (no smoke, geometry sweep, or selected-specs job ran): n=23, p50 16.1 min, p90 20.7 min.
- Full tier: n=35, p50 14.5 min, p90 23.0 min.
- Deploy push→live (successful pages.yml on claude/f1-game-project-26h3ng): n=60, p50 6.7 min, p90 11.7 min; superseded (cancelled) 0.
- DORA: deploy freq 46.2/day, lead time p50 6.7 min, change-fail 0%, MTTR p50 n/a.

## Merge path

Not measured: merge path not read: land.yml inventory incomplete (2026-12-30T13:52:07Z..2026-12-30T22:52:06Z): metadata page budget (80) exhausted

## Compared with 2026-09-16

Source of the earlier column: docs/notes/AGENT-PROCESS-RESEARCH-2026-09-16.md §0. The speed-up plan's item 14 aimed at ≈ 8 min median push-to-live (from ≈ 14).
The ci.yml sample is the newest 60 completed runs on every branch. The pages.yml sample is the newest 60 completed runs on the deploy branch. When those runs fall in one afternoon, deploy frequency per day is that afternoon spread over the span, not a monthly rate, and a cancelled pages run is a train the next push replaced.

| Step | 2026-09-16 | This window |
|---|---|---|
| CI node-suites | 11.3 min median (40/40 runs, one serial job) | slowest slice per run p50 14.0 min (n=51) |
| CI smoke, slowest shard | slowest shard median 7.4 min, p90 14.5 min | p50 2.6 min, p90 3.4 min (n=26) |
| CI selected, slowest shard | agent-view 22–40 min; wake-lock 18.6 min | p50 2.3 min, p90 9.7 min (n=36) |
| Full tier wall | median 14.3 min, p90 19.3 (23 runs) | p50 14.5 min, p90 23.0 min (n=35) |
| Push → live | median ≈ 14 min, p90 28–44 min; target after the speed-ups ≈ 8 min | p50 6.7 min, p90 11.7 min (n=60) |
| Same-SHA re-gate | 12 of 60 runs (20%) | 17 of 60 runs (28.3%), 17 SHAs |
| Cancelled ci.yml runs | 9 of 59 (15%) | 3.3% of 60 |

cancelled runs may hide a real failure — a killed job runs no always() step
