# Process dashboard

Generated 2026-11-30T16:23Z. ci.yml runs in the window: 60 (2026-11-28T17:42Z → 2026-11-30T15:32Z).
Job percentiles use runs that finished success or failure. Cancelled jobs are counted and left out of the percentile. A family row is the slowest matrix cell of that family in each run; a bare rollup counts only when no cell ran. Tier walls are workflow updated_at minus run_started_at (queue plus jobs). A run that only printed the draft-skip notice is in neither tier.

## Jobs

| Job | n | p50 | p90 | max | fail | cancelled |
|---|---:|---:|---:|---:|---:|---:|
| CI | 19 | 0.3 min | 0.4 min | 0.4 min | 2 | 0 |
| CI (draft fast tier) | 39 | 0.2 min | 0.3 min | 0.5 min | 4 | 0 |
| Driving model (characterization traces) | 8 | 0.7 min | 0.8 min | 0.8 min | 0 | 0 |
| Emulated VR (IWER / xr-emulated) | 2 | 1.9 min | 2.2 min | 2.2 min | 0 | 0 |
| Parts option-resolution census | 60 | 0.3 min | 0.3 min | 1.0 min | 0 | 0 |
| Per-circuit geometry sweeps | 38 | 0.1 min | 0.1 min | 0.1 min | 0 | 0 |
| Per-circuit geometry sweeps (1of4) | 9 | 6.3 min | 7.8 min | 7.8 min | 0 | 0 |
| Per-circuit geometry sweeps (2of4) | 9 | 7.9 min | 11.6 min | 11.6 min | 0 | 0 |
| Per-circuit geometry sweeps (3of4) | 9 | 6.4 min | 9.8 min | 9.8 min | 0 | 0 |
| Per-circuit geometry sweeps (4of4) | 9 | 7.2 min | 10.0 min | 10.0 min | 0 | 0 |
| Pure-node unit suites (page-a) | 14 | 1.0 min | 2.9 min | 3.0 min | 0 | 0 |
| Pure-node unit suites (page-b) | 12 | 1.1 min | 1.3 min | 1.7 min | 0 | 0 |
| Pure-node unit suites (slow) | 7 | 5.5 min | 6.2 min | 6.2 min | 0 | 0 |
| Pure-node unit suites (vm-a1) | 13 | 3.7 min | 4.0 min | 4.4 min | 1 | 0 |
| Pure-node unit suites (vm-a2) | 12 | 2.0 min | 2.1 min | 2.1 min | 0 | 0 |
| Pure-node unit suites (vm-b1) | 9 | 5.5 min | 6.3 min | 6.3 min | 0 | 0 |
| Pure-node unit suites (vm-b2) | 10 | 8.6 min | 9.4 min | 10.0 min | 1 | 0 |
| Renderer specs on a real GPU (macos-latest, Metal) | 3 | 23.8 min | 24.3 min | 24.3 min | 0 | 0 |
| Select specs for this change | 60 | 0.5 min | 0.7 min | 1.3 min | 0 | 0 |
| Selected specs (verdict) | 58 | 0.1 min | 0.2 min | 0.3 min | 0 | 2 |
| Smoke (page boots, __apex responds) (1) | 18 | 3.0 min | 4.3 min | 4.7 min | 0 | 0 |
| Staged build boots (minified _site, as Pages ships it) | 18 | 3.3 min | 4.1 min | 4.6 min | 0 | 0 |
| Structural guards | 59 | 0.1 min | 0.1 min | 0.1 min | 4 | 1 |
| Structural guards (tooling A) | 59 | 6.7 min | 10.3 min | 11.6 min | 2 | 1 |
| Structural guards (tooling B) | 20 | 4.0 min | 5.6 min | 6.3 min | 0 | 0 |
| Structural guards (tooling C) | 60 | 5.7 min | 10.3 min | 10.9 min | 4 | 0 |
| Structural guards (tooling D) | 20 | 3.1 min | 4.8 min | 5.0 min | 0 | 0 |
| Workflow and shader lints | 60 | 0.5 min | 0.6 min | 0.9 min | 0 | 0 |

## Families

| Family | n | p50 | p90 | max |
|---|---:|---:|---:|---:|
| CI | 19 | 0.3 min | 0.4 min | 0.4 min |
| CI (draft fast tier) | 39 | 0.2 min | 0.3 min | 0.5 min |
| Driving model (characterization traces) | 8 | 0.7 min | 0.8 min | 0.8 min |
| Emulated VR (IWER / xr-emulated) | 2 | 1.9 min | 2.2 min | 2.2 min |
| Parts option-resolution census | 60 | 0.3 min | 0.3 min | 1.0 min |
| Per-circuit geometry sweeps | 9 | 9.6 min | 11.6 min | 11.6 min |
| Pure-node unit suites | 15 | 8.1 min | 9.4 min | 10.0 min |
| Renderer specs on a real GPU (macos-latest, Metal) | 3 | 23.8 min | 24.3 min | 24.3 min |
| Select specs for this change | 60 | 0.5 min | 0.7 min | 1.3 min |
| Selected specs (change-aware gate) | 18 | 7.4 min | 9.6 min | 11.4 min |
| Selected specs (verdict) | 58 | 0.1 min | 0.2 min | 0.3 min |
| Smoke (page boots, __apex responds) | 18 | 3.0 min | 4.3 min | 4.7 min |
| Staged build boots (minified _site, as Pages ships it) | 18 | 3.3 min | 4.1 min | 4.6 min |
| Structural guards | 60 | 6.7 min | 10.4 min | 11.6 min |
| Workflow and shader lints | 60 | 0.5 min | 0.6 min | 0.9 min |

## Runs and deploy

- ci.yml runs: 60; cancelled 3.3%; re-gated SHAs 8 (8 extra runs).
- Fast tier (no smoke, geometry sweep, or selected-specs job ran): n=41, p50 9.7 min, p90 11.2 min.
- Full tier: n=17, p50 10.3 min, p90 21.9 min.
- Deploy push→live (successful pages.yml on claude/f1-game-project-26h3ng): n=41, p50 17.4 min, p90 32.1 min; superseded (cancelled) 16.
- DORA: deploy freq 21.5/day, lead time p50 17.4 min, change-fail 6.8%, MTTR p50 51.5 min.

## Merge path

Not measured: merge path not read: 502 https://api.github.com/repos/brycejmurrin/f1-game/actions/runs/45922810460/jobs?filter=latest&per_page=100 {
  "message": "Server Error"
}


## Compared with 2026-09-16

Source of the earlier column: docs/notes/AGENT-PROCESS-RESEARCH-2026-09-16.md §0. The speed-up plan's item 14 aimed at ≈ 8 min median push-to-live (from ≈ 14).
The ci.yml sample is the newest 60 completed runs on every branch. The pages.yml sample is the newest 60 completed runs on the deploy branch. When those runs fall in one afternoon, deploy frequency per day is that afternoon spread over the span, not a monthly rate, and a cancelled pages run is a train the next push replaced.

| Step | 2026-09-16 | This window |
|---|---|---|
| CI node-suites | 11.3 min median (40/40 runs, one serial job) | slowest slice per run p50 8.1 min (n=15) |
| CI smoke, slowest shard | slowest shard median 7.4 min, p90 14.5 min | p50 3.0 min, p90 4.3 min (n=18) |
| CI selected, slowest shard | agent-view 22–40 min; wake-lock 18.6 min | p50 7.4 min, p90 9.6 min (n=18) |
| Full tier wall | median 14.3 min, p90 19.3 (23 runs) | p50 10.3 min, p90 21.9 min (n=17) |
| Push → live | median ≈ 14 min, p90 28–44 min; target after the speed-ups ≈ 8 min | p50 17.4 min, p90 32.1 min (n=41) |
| Same-SHA re-gate | 12 of 60 runs (20%) | 8 of 60 runs (13.3%), 8 SHAs |
| Cancelled ci.yml runs | 9 of 59 (15%) | 3.3% of 60 |

cancelled runs may hide a real failure — a killed job runs no always() step
