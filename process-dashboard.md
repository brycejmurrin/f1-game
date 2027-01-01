# Process dashboard

Generated 2027-01-01T04:54Z. ci.yml runs in the window: 60 (2026-12-30T14:25Z → 2027-01-01T04:50Z).
Job percentiles use runs that finished success or failure. Cancelled jobs are counted and left out of the percentile. A family row is the slowest matrix cell of that family in each run; a bare rollup counts only when no cell ran. Tier walls are workflow updated_at minus run_started_at (queue plus jobs). A run that only printed the draft-skip notice is in neither tier.

## Jobs

| Job | n | p50 | p90 | max | fail | cancelled |
|---|---:|---:|---:|---:|---:|---:|
| CI | 28 | 0.1 min | 0.1 min | 0.1 min | 2 | 0 |
| CI (draft fast tier) | 25 | 0.1 min | 0.1 min | 0.2 min | 1 | 0 |
| Changed circuits against their limits (draft) | 4 | 0.8 min | 1.3 min | 1.3 min | 0 | 2 |
| Driving model (characterization traces) | 7 | 0.8 min | 1.1 min | 1.1 min | 0 | 3 |
| Parts option-resolution census | 59 | 0.4 min | 0.8 min | 1.3 min | 0 | 1 |
| Per-circuit geometry sweeps | 47 | 0.1 min | 0.1 min | 0.1 min | 1 | 2 |
| Per-circuit geometry sweeps (1of4) | 5 | 9.9 min | 11.4 min | 11.4 min | 0 | 0 |
| Per-circuit geometry sweeps (2of4) | 5 | 8.4 min | 11.3 min | 11.3 min | 0 | 0 |
| Per-circuit geometry sweeps (3of4) | 5 | 13.7 min | 15.1 min | 15.1 min | 1 | 0 |
| Per-circuit geometry sweeps (4of4) | 5 | 10.5 min | 11.5 min | 11.5 min | 1 | 0 |
| Plan node unit slices | 58 | 0.6 min | 0.7 min | 0.8 min | 0 | 2 |
| Pure-node unit suites (page-a) | 13 | 3.3 min | 3.8 min | 4.3 min | 0 | 0 |
| Pure-node unit suites (page-b) | 10 | 1.3 min | 1.4 min | 1.6 min | 0 | 0 |
| Pure-node unit suites (slow) | 13 | 6.8 min | 8.3 min | 10.7 min | 0 | 0 |
| Pure-node unit suites (vm-a1) | 48 | 4.9 min | 6.4 min | 8.2 min | 0 | 1 |
| Pure-node unit suites (vm-a2) | 47 | 1.5 min | 2.7 min | 3.6 min | 0 | 0 |
| Pure-node unit suites (vm-b1) | 45 | 6.9 min | 8.9 min | 13.3 min | 1 | 0 |
| Pure-node unit suites (vm-b2) | 50 | 11.2 min | 12.3 min | 16.3 min | 1 | 1 |
| Pure-node unit suites (vm-b3) | 44 | 7.6 min | 9.8 min | 11.2 min | 0 | 1 |
| Real WebRTC handshake (rtc:e2e) | 3 | 1.5 min | 1.9 min | 1.9 min | 0 | 2 |
| Renderer specs on a real GPU (macos-latest, Metal) (1) | 2 | 11.8 min | 12.6 min | 12.6 min | 0 | 0 |
| Renderer specs on a real GPU (macos-latest, Metal) (2) | 2 | 13.2 min | 14.3 min | 14.3 min | 0 | 0 |
| Select specs for this change | 58 | 0.6 min | 0.8 min | 3.4 min | 0 | 2 |
| Selected specs (verdict) | 53 | 0.1 min | 0.2 min | 0.3 min | 0 | 7 |
| Smoke (page boots, __apex responds) (1) | 15 | 2.6 min | 3.4 min | 3.6 min | 0 | 0 |
| Staged build boots (minified _site, as Pages ships it) | 15 | 3.2 min | 3.9 min | 6.1 min | 1 | 2 |
| Structural guards | 54 | 0.1 min | 0.1 min | 0.1 min | 2 | 6 |
| Structural guards (tooling A) | 56 | 6.4 min | 14.3 min | 18.7 min | 3 | 4 |
| Structural guards (tooling B) | 28 | 2.3 min | 9.5 min | 10.3 min | 0 | 0 |
| Structural guards (tooling C) | 55 | 6.2 min | 15.2 min | 19.8 min | 1 | 5 |
| Structural guards (tooling D) | 28 | 0.5 min | 8.8 min | 11.2 min | 0 | 0 |
| Workflow and shader lints | 60 | 0.5 min | 0.7 min | 0.7 min | 0 | 0 |
| ci-freeze | 60 | 0.1 min | 0.2 min | 0.3 min | 0 | 0 |

## Families

| Family | n | p50 | p90 | max |
|---|---:|---:|---:|---:|
| CI | 28 | 0.1 min | 0.1 min | 0.1 min |
| CI (draft fast tier) | 25 | 0.1 min | 0.1 min | 0.2 min |
| Changed circuits against their limits (draft) | 4 | 0.8 min | 1.3 min | 1.3 min |
| Driving model (characterization traces) | 7 | 0.8 min | 1.1 min | 1.1 min |
| Parts option-resolution census | 59 | 0.4 min | 0.8 min | 1.3 min |
| Per-circuit geometry sweeps | 5 | 13.7 min | 15.1 min | 15.1 min |
| Plan node unit slices | 58 | 0.6 min | 0.7 min | 0.8 min |
| Pure-node unit suites | 53 | 10.9 min | 12.3 min | 16.3 min |
| Real WebRTC handshake (rtc:e2e) | 3 | 1.5 min | 1.9 min | 1.9 min |
| Renderer specs on a real GPU (macos-latest, Metal) | 2 | 13.2 min | 14.3 min | 14.3 min |
| Select specs for this change | 58 | 0.6 min | 0.8 min | 3.4 min |
| Selected specs (change-aware gate) | 28 | 1.3 min | 2.9 min | 10.3 min |
| Selected specs (verdict) | 53 | 0.1 min | 0.2 min | 0.3 min |
| Smoke (page boots, __apex responds) | 15 | 2.6 min | 3.4 min | 3.6 min |
| Staged build boots (minified _site, as Pages ships it) | 15 | 3.2 min | 3.9 min | 6.1 min |
| Structural guards | 57 | 7.4 min | 15.8 min | 19.8 min |
| Workflow and shader lints | 60 | 0.5 min | 0.7 min | 0.7 min |
| ci-freeze | 60 | 0.1 min | 0.2 min | 0.3 min |

## Runs and deploy

- ci.yml runs: 60; cancelled 11.7%; re-gated SHAs 17 (17 extra runs).
- Fast tier (no smoke, geometry sweep, or selected-specs job ran): n=25, p50 17.8 min, p90 25.3 min.
- Full tier: n=28, p50 15.3 min, p90 27.0 min.
- Deploy push→live (successful pages.yml on claude/f1-game-project-26h3ng): n=60, p50 9.7 min, p90 15.4 min; superseded (cancelled) 0.
- DORA: deploy freq 37.5/day, lead time p50 9.7 min, change-fail 0%, MTTR p50 n/a.

## Merge path

Not measured: merge path not read: land.yml inventory incomplete (2026-12-29T22:52:15Z..2026-12-30T03:22:14Z): metadata page budget (80) exhausted

## Compared with 2026-09-16

Source of the earlier column: docs/notes/AGENT-PROCESS-RESEARCH-2026-09-16.md §0. The speed-up plan's item 14 aimed at ≈ 8 min median push-to-live (from ≈ 14).
The ci.yml sample is the newest 60 completed runs on every branch. The pages.yml sample is the newest 60 completed runs on the deploy branch. When those runs fall in one afternoon, deploy frequency per day is that afternoon spread over the span, not a monthly rate, and a cancelled pages run is a train the next push replaced.

| Step | 2026-09-16 | This window |
|---|---|---|
| CI node-suites | 11.3 min median (40/40 runs, one serial job) | slowest slice per run p50 10.9 min (n=53) |
| CI smoke, slowest shard | slowest shard median 7.4 min, p90 14.5 min | p50 2.6 min, p90 3.4 min (n=15) |
| CI selected, slowest shard | agent-view 22–40 min; wake-lock 18.6 min | p50 1.3 min, p90 2.9 min (n=28) |
| Full tier wall | median 14.3 min, p90 19.3 (23 runs) | p50 15.3 min, p90 27.0 min (n=28) |
| Push → live | median ≈ 14 min, p90 28–44 min; target after the speed-ups ≈ 8 min | p50 9.7 min, p90 15.4 min (n=60) |
| Same-SHA re-gate | 12 of 60 runs (20%) | 17 of 60 runs (28.3%), 17 SHAs |
| Cancelled ci.yml runs | 9 of 59 (15%) | 11.7% of 60 |

cancelled runs may hide a real failure — a killed job runs no always() step
