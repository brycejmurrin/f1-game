---
name: race-incidents-control
description: "Use when crashes or race control misbehave: debris, cars flipping/freezing, pile-ups, red/yellow/VSC flags, safety car stuck out or never deploying, reliability DNFs. Not for: AI → ai-racecraft; DNF money → career-mode; handling → tune-physics; hit-stop → f1-animation-cameras."
---

## Overview

Incidents are split by authority: `DebrisWorld` never moves cars,
`IncidentSim` may move cars only inside bounded takeover windows, and
`RaceControl` sets flags (from hazards, a storm or a scripted hold) without
touching car pose or speed.

## Scope

This skill owns debris, marbles, panels and cones; R2/R3/C1 takeovers and pile-ups; the yellow/VSC/SC/red flag
state, the red-flag restart and the overtake gate it drives; the player's blue-flag warn and +5 s (`SportingRegs.createBlueFlagWatch`
→ `blueFlagCall` in game.js; the AI yield is `AiDrive.letPassCase`; the SC/VSC pass penalty is race-weekend's); the
reliability retirement plan (career-mode owns only what a DNF does to money and standings); incident determinism.

Route away early: a car that will not move is HERE when `caution().level` ≠ 0 or `sinceT` grows (a flag stuck
out), but `ai-racecraft` when level is 0 with `speed < 7` and `stuckT` growing (wedged AI). Lobby or signalling
faults go to `multiplayer-debug`; active-aero zones are not this skill (only their overtake/caution gating is).

## Quick Reference

| Module | Authority contract |
|---|---|
| `js/physics/debris-world.js` | Rapier side-world for render/cosmetic-plus debris; never writes car pose, `(s,x)`, speed, or heading |
| `js/physics/incident-sim.js` | High-risk layer; may move cars only inside finite, bounded takeover windows with fallback |
| `js/race/race-control.js` | Read-only flag machine over `DebrisWorld.hazards()` and stopped cars (`js/race/stopped-cars.js`), plus the storm SC (`stormTick`) and scripted `hold()`; host-owned in multiplayer |
| `js/race/reliability.js` | Staged DNF/retirement plan; deterministic and career-aware |

**What `hazards()` counts** (`DebrisWorld.hazards`, read its body in `js/physics/debris-pools.js`): only SLEEPING debris shards, disturbed
cones and broken panels on the road (within the half-width and `HAZARD_Y_TOL` of road height). Stopped,
retired or pile-up CARS never count. A car stopped on the road is separate: `StoppedCars` (`js/race/stopped-cars.js`) raises local YELLOW after 3 s and VSC after 15 s (ignored after 60 s); RaceControl takes the higher level. A shard returns to the pool `REST_DESPAWN_S` after it sleeps (or past
`FAR_DESPAWN_M` from the player), and the pool is `CAP_DESKTOP` / `CAP_MOBILE` (the phone tier) with
oldest-recycle — so the count is a short peak. "SC never deploys after a pile-up" is often this, not a
threshold: sample `caution({hazards:true})` every 0.25 s through the settle window, never once afterwards
(recipe: references/workflow.md §SC never deploys).

**Marbles are not cosmetic.** AI cars drop marbles through `DebrisWorld.tyreMarble`, and
`marbleGrip` then cuts the player's grip in the force path (`js/physics/player-forces.js`). Arc-rule
class: **surface**: the drop signal must be the AI car's own measured lateral slip / lock, never
curvature or the racing line. Classify changes against the marble row of `docs/PHYSICS.md`
§Curvature channels (do not copy it); a
marble change is a physics change: tune-physics' arc check and agent `physics-contract-auditor`.

Flags / storage:

| Key | Meaning |
|---|---|
| `apex26.debris` | Rapier debris side-world; opt-in, `"1"` enables (read once at boot; default: `SettingsDefaults`) |
| `apex26.breakBarriers` | Breakable barrier panels (`"0"` disables; likewise the keys below) |
| `apex26.marbleGrip` | Marble grip scalar — reaches the PLAYER's grip (see Marbles above) |
| `apex26.r2Airborne` | Airborne/rollover takeover |
| `apex26.r3Contact` | Heavy car-car contact takeover |
| `apex26.c1Pileup` | Multi-car pile-up takeover |
| `apex26.caution` | Race-control cautions (default: `readCaution` in `race-control.js`) |

Hooks:

| Hook | Use |
|---|---|
| `__apex.debris(arg?)` | Enable/disable, inspect status, `{hazards:true}`, `{reset:true}`, `{burst:n}` (full contract: the hook's comment in `js/agent/apex.js`) |
| `__apex.incident(arg?)` | R2/R3/C1 takeover status; `{launch:true}`, `{flags:{…}}`, `{reset:true}` to abort takeovers |
| `__apex.caution(arg?)` | Inspect/toggle flags; `{hazards:true}` adds the live hazard list; `{force:0-3, cause}` flies a scripted flag (`RaceControl.hold`, exempt from the caps; `force:0` releases): the VM way to raise one |
| `__apex.retirements()` | Inspect planned and active DNFs |
| `__apex.reliability(mode?)` | Configure staged reliability behavior |
| `__apex.carAt(i)` | Check `otEnabled`, pose, retirement state, and incident-visible effects |
| `__apex.physState()` / `obs()` | Inspect player pose, slip, speed, and recovery after an incident |

Commands:

```sh
# the local floor first (AGENTS.md rule 3); the full suite runs on the PR
node --test tests/unit/race-control.test.mjs   # flags/caution rules, seconds; also reliability, debris-*.test.mjs
node --test tests/unit/incident-gate.test.mjs  # R2/R3/C1 takeovers: promote, window, handback, release
APEX_VM_PAGE_GROUP=b APEX_VM_PAGE_ONLY=tests/specs/race-control.spec.js node --test tests/unit/adapted-specs.test.mjs   # race-control.spec alone (flags only, no IncidentSim), VM-adapted, NO browser; ~100 s, so background it (rule 4)
# BROWSER specs (debris/race-control.spec): the PR's own CI, group physics-core (rule 5); a whole group is Bryce's opt-in
```

## Load on demand

- Workflow, test map, traces (takeover never released, SC never deploys / stuck out, red flag → restart), common mistakes → [references/workflow.md](references/workflow.md).
- DNF on lap 1 / every race → [references/reliability-trace.md](references/reliability-trace.md).
- Module headers: `js/physics/debris-world.js`, `js/physics/incident-sim.js`, `js/race/race-control.js`; `docs/DEBUG-HOOKS.md` `caution()`/`retirements()`.
