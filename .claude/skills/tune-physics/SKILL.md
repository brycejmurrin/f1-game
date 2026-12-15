---
name: tune-physics
description: "Use when the car handles wrong: floaty, understeer, oversteer, running wide, lazy or snappy turn-in, grip, braking, pace, GRIP STEER maths, or physics A/B. Not for: shake or camera lag → f1-animation-cameras; steering sliders → input-controls; AI → ai-racecraft."
---

# Tune the physics

Per-axle bicycle model + combined-slip friction ellipse. Compare speeds through `vStd()`/`vTop()`
(the gate is `tests/unit/vstd-invariant.test.mjs`; `tools/check/vstd-lint.mjs` is a report that always exits 0). Tune the way the
suite does: headless, deterministic, relative assertions. Absolute magnitudes drift with every retune and only the
direction of a change is stable, so a result is a before/after pair, never a target number.

## Constant → behaviour (`__apex.setPhysics({...})`)

| Param | Effect | Bigger = |
|---|---|---|
| `wheelbase` (`WHEELBASE`) | turn-in | lazier |
| `expo` (`STEER_EXPO`) | input curve | gentler near centre |
| `maxSlip` (`STEER_MAX_SLIP`, rad) | max steer lock | sharper low-speed |
| `speedRef` (`STEER_SPEED_REF`, m/s) | lock taper | keeps lock at speed |
| `drift` (`DRIFT`) | rear looseness | more tail-out (debug) |
| `roadFollow` (`ROAD_FOLLOW`, ships **OFF**) | curvature assist | more auto-drive |
| `frontGrip` (`FRONT_GRIP`) | front friction bias | less understeer |
| `playerGrip` (`PLAYER_GRIP`) | player vs AI headroom | more forgiving |
| `yawDamp` (`YAW_DAMP`) | yaw damping | calmer |
| `yawInertia` (`YAW_INERTIA`) | rotational inertia | lazier (`<1` snappier) |
| `pace` (`PACE`) | ground-speed scale | faster everywhere |
| GRIP STEER (`js/physics/grip-steer.js`; notch 1 = OFF) | assist-gated steering cap at the front's peak slip (maths here; its slider → input-controls) | steadier front under steer |

`expo` / `maxSlip` / `speedRef` are also the player's STEER sliders (LINEARITY / STEER LOCK /
SPEED STEER): the slider UI, defaults and migration are **input-controls**; here they are A/B knobs.
There is no "steer gain" knob: `updateCarBicycle` (js/game.js) steers `sign(s)·|s|^expo · maxSlip · lockTaper`, where
`lockTaper` is a slight low-speed boost, `1/(1 + vStd/speedRef)` at speed, and a linear blend between (thresholds: that source), so slow corners
sit in the blend. These are STANDARD-scale speeds (`vStd(v) = v·VMAX/vTop`, js/race/pace-math.js): at a shipped PACE below 1
a ground speed reads higher in vStd, so pick rows by vStd, not ground m/s. A/B `maxSlip` (linear gain), `expo` (near centre) or `speedRef` (speed taper); turn-in understeer also
moves with `frontGrip` and `yawInertia`.

Numbers are not quoted here (they drift): read the live values with `__apex.tuning()` (js/agent/apex.js). The tunable
state bag and its literal defaults are `js/physics/drive-tune.js` (`DriveTune.create`); boot-effective values come from
`js/input/steer-tuning.js` `applySteerTuning()` (slider defaults in `js/ui/settings-export.js`), which overwrites them.

**Which car?** CAR WEIGHT is device-aware: `applySteerTuning()` boots a heavier `carWeight` (`heavyDefault`) on a `(pointer: coarse)` PHONE than on
desktop, and sets BOTH `YAW_INERTIA` (`weightFromSlider`) and `YAW_DAMP` (`yawDampFromSlider`) from it — the phone car is
the heavy, lazier one Bryce drives. The VM stubs `matchMedia` as desktop, so a turn-in complaint from a phone is measured
with `storage: { carWeight: <the phone default> }` (both cars, labelled). Rule out assists and input first, because a touch or
assist cause makes any physics change a wrong fix: read `tuning()` and the reporter's store (`gripSteer`, `drivingHelp`, `carWeight`, touch rows); a touch range / DRAG AT SPEED cause → input-controls.
Speed scaling and the no-curvature-assist contract live in
[AGENTS.md §Physics](../../../AGENTS.md#physics) and `docs/PHYSICS.md` §Curvature channels.
After any player-path change run `node --test tests/unit/curvature-channels.test.mjs tests/unit/physics-characterization-vm.test.mjs
tests/unit/physics-baseline-provenance.test.mjs` (the VM twin of the browser baseline gate, ~3 s, and its provenance
check) and spawn agent `physics-contract-auditor`.

**Touching steering or GRIP STEER:** `GripSteer.forPlayer` (called from `js/physics/player-forces.js`) must
receive the SHAPED lock (`og.shaped` — the stick run through `STEER_EXPO` in `js/physics/player-forces.js`), as `grip-steer.js`'s `apply()`
contract says, not the raw stick; an `expo` A/B is exactly what makes the two diverge. Pins:
`node --test tests/unit/grip-steer.test.mjs`. `player-dyn.mjs` measures a bare seat; both seats boot GRIP STEER off, and the CLI
has no gripSteer flag, so A/B the seat with `--seat shipped` and the GRIP STEER pair with a `measure()` script setting
`storage.gripSteer`; say which seat each row came from.

DRIVING HELP maps its notch to `ROAD_FOLLOW` (`helpFromSlider`, js/input/steer-tuning.js); raising its OFF default is a design reversal, not a tweak — flag it.

Fixed in `js/physics/consts.js` (`PhysicsConsts`, not `setPhysics`): `LONG_GRIP`, `CS_FRONT/CS_REAR`,
`FRONT_WEIGHT`, `LAT_MAX`, `VMAX`.

Browser proof is CI's (AGENTS.md rule 5). A player-path edit maps to `physics-core` (holds `physics-characterization.spec.js`);
`understeer-cue.spec.js` is in `aero`: `node tools/ci/pick-tests.mjs` names the groups.

No browser (Node VM, `tools/lib/game-vm.cjs`, deterministic — the first stop for an A/B):

```sh
TRACK=monza FRAC=0.0 node tools/check/player-dyn.mjs [--json] [--seat pin|shipped]   # skidpad, step-steer, turnIn_coast/turnIn_brake, midCorner_coast/midCorner_brake
# --seat pin (default) = the bare driving model; --seat shipped = the car a fresh browser boots. Say which seat an A/B measured.
node --test tests/unit/player-dynamics-vm.test.mjs               # the locked SHAPES
node tools/check/lockup-bench.mjs [--json]                       # braking: straight-line sweep, wheelLock, flat spots
node tools/check/brake-cue-calibrate.mjs [--json] [--track id] [--notch n]   # brake cue vs AiDrive.brakeTarget
node tools/check/corner-speeds.mjs [--help]                      # per-corner apex/min speed from a headless lap vs real pole-lap minimums: "too fast/slow through X", pace
```

`player-dyn.mjs` exports `measure(g, frac)`: to A/B one setting, `node tools/check/physics-ab-sweep.mjs --param frontGrip
--values 0.94,1,1.06 [--seat pin|shipped] [--json]` ([references/understeer-recipe.md](references/understeer-recipe.md) step 2: which knob moves the slow rows) and diff the JSON (read `aF`/`aR`, `uF`/`uR`, `yaw`; understeer =
front slip `aF` past its peak with `uR` settled below ~1). `tools/check/physics-tune-sweep.mjs` is BROWSER + long (sharded
DOM-slider laps, `APEX_WORKERS`): not for one setting. Verdict: a directional change in the
same tables. `--param` takes only a key `setPhysics` honours: it ignores an unknown key silently, so the sweep exits 2
on one and lists the keys.

## Landing a default change

A `setPhysics` win is an A/B only. Landing it moves a default (`js/physics/drive-tune.js`; a slider default →
input-controls), and that moves the committed driving-model baseline `tests/data/physics-baseline.json`.
`tests/specs/physics-characterization.spec.js` (`physics-core`) and its VM twin
`tests/unit/physics-characterization-vm.test.mjs` then go red BY DESIGN: re-blessing is how a physics change is
declared intentional. Read the twin's first differing scenario/field to confirm only the knob you meant moved; never
loosen it or hand-edit the JSON (`tests/unit/physics-baseline-provenance.test.mjs` checks the `_blessed`
hash/reason/sha/at, so a hand edit fails). Re-bless on CI (no local browser, AGENTS.md rule 5): `browser-group.yml`
dispatched on the PR branch with `update_baseline` + `baseline_reason` writes it, `tools/ci/bless-artifacts.mjs`
merges the shards into the `blessed-baselines-<group>` artifact, and that file is committed unchanged. Only the
orchestrator dispatches: a worker asks with `needs-decision` and a comment carrying the reason line (AGENTS.md §Coordination).

Theory: `docs/PHYSICS.md`, `docs/research/steering-research.md`.

## Load on demand

- Worked slow-corner understeer A/B → [references/understeer-recipe.md](references/understeer-recipe.md).
- Closed-loop trial, parallel sweep (`polling: 100`), trail-brake, house-style
  assertions → [references/harness.md](references/harness.md).
- Shake, hit-stop and kerb feedback are game feel, not physics → f1-animation-cameras `references/game-feel.md`.
