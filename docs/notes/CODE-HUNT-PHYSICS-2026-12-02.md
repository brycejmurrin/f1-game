# CODE-HUNT-PHYSICS — 2026-12-02

Kind: incident · Re-measure-by: 2027-03-03

Static bug hunt (wrong units, NaN, stale state, input edges). Read-only on `js/`. No PR.

Deploy tip read: `a5a27ba0cf4625cabe6f68a56f191f9c4ab668d0` (`version.json` build 1695, branch `claude/f1-game-project-26h3ng`).

Slice: `js/physics`, `js/car`, `js/input`, `js/camera`. Only rows re-read on this tree are ranked. Known ledger items and refuted hunter rows are listed so the next pass does not file them again.

## Ranked (confirmed)

| # | Sev | Where | Hurt |
|---|---|---|---|
| 1 | med | `js/physics/debris-world.js:585` | Wall-hit debris severity tracks frame rate |
| 2 | med | `js/physics/wall-end-face.js:29`, `js/physics/collide.js:880` | AI still snaps sideways on a wall end face |
| 3 | med | `js/input/steer-tuning.js:612` vs `:536` | A string `tiltDeg` drives the car and lies on the preset chip |
| 4 | med | `js/input/steer-tuning.js:667` | A string recenter notch becomes FOLLOW |
| 5 | low | `js/input/input.js:1737`, `:1771` | A NaN gamepad button never leaves the menu-consumed set |
| 6 | low | `js/camera/flyby-seq.js:2147` | Loading dip timer survives `reset()` |
| 7 | low | `js/camera/replay-buf.js:171` | A non-finite `raceT` sample wipes the replay ring |

### 1. Debris wall impact uses a 60 Hz rate

What/where: `js/physics/debris-world.js:585` (`wallImpact`), fed from `js/physics/wall-clamp.js:59`.

Mechanism: `xOver` is metres of lateral overrun this step. Debris does `paceSev((xOver||0)*60 + |speed|*0.15)`. The same hit's barrier and incident severity is `(xOver/dt + |speed|*0.15) * kStd` (`wall-clamp.js:67`, comment `#4947`). Those match only at 60 Hz and PACE 1. `lsp_callers DebrisWorld.wallImpact` → `WallClamp.apply` only.

Player impact: with debris opted in (`apex26.debris` is `"0"` by default, `debris-world.js:248`), a 120 Hz phone spawns about half the wall debris a 60 Hz machine does, and 30 Hz about twice. That changes shards and how fast a caution can arm.

Fix: pass `dt` (or the `_wallSev` already computed beside the call) into `wallImpact` / `paceSev`.

Test: one overrun at `dt=1/30` and `dt=1/60` yields the same severity.

Risk: keep the 60 Hz, PACE-1 number unchanged so today's default-pace debris stays put.

Collides: no open PR title or body mentioned `debris-world` (search 2026-12-03).

### 2. Wall end-face hold is the player only

What/where: `js/physics/wall-end-face.js:29`; post-shove undo `js/physics/collide.js:880`.

Mechanism: `WallEndFace.apply` returns false unless `c.human`. After separation, the along-track undo (`c.s = _preColS`) runs only for `c === player`. AI still takes the lateral pin at the new `s` (`collide.js:890`). No other hold of AI `s` on an end face. The player taper teleport is the ledger's fixed row; this is the AI remainder.

Player impact: an AI car shoved into a pit-wall taper (Monaco entry, Monza exit were the measured player cases) jumps sideways by the step instead of stopping at the face. That is a crash or a teleport in traffic.

Fix: same face hold for human AI when `_prevS` is finite, covered by the existing `FACE_DROP` test.

Test: headless AI shoved along `s` into a taper keeps pre-shove `s`.

Risk: the `c.human` gate may exist because AI integrates on `s`. Land the AI path behind a VM case, not by deleting the gate blind.

Collides: no open PR title or body mentioned `wall-end-face`.

### 3. String `tiltDeg` splits the chip from the car

What/where: `js/input/steer-tuning.js:612` (apply) and `:536` (`matchPreset`), fold at `:568`.

Mechanism: `numStore.get` (`:170`) keeps a value only when `typeof v === "number"`. `applySteerTuning` and `refreshMacros` use `Number(store.get("tiltDeg"))`, which turns `"5"` into notch 5 (`tiltDegFromRange`). `matchPreset` walks `PRESET_STORE`, which includes `tiltDeg` (`:447`), through `numStore`, so `"5"` is read as STANDARD's 8. The STANDARD chip stays lit (`:536`) while tilt full-lock is the notch-5 angle. Comment on `:568` already says a stored string reached the DOM (`#5900`). `lsp` was not required beyond the file: both readers are local. Slider `oninput` (`:948`) stores a number; the bad value is a string already in the store.

Player impact: tilt sensitivity does not match the lit preset. The fold says `TILT 5` and the chip says STANDARD.

Fix: one reader. Prefer `Number` for this key so a string `"5"` keeps today's feel, and run that same number through `matchPreset`.

Test: `tests/unit/steer-tuning-lock.test.mjs` — store `tiltDeg: "5"` with the other STANDARD keys as numbers; `matchPreset()` is null and `setTiltSensitivity` received `tiltDegFromRange(5)`.

Risk: switching this key to `numStore` would change feel to the default 8. Do not do that.

Collides: no open PR title or body mentioned `steer-tuning`.

### 4. String recenter notch becomes FOLLOW

What/where: `js/input/steer-tuning.js:667`.

Mechanism: `digitalRecenterRate` is kept only when `Number.isInteger(returnRaw)`. `"6"` fails, `returnRate` is 0, and `steerReturnRateFromSlider(0)` is `null` (`:378`), so `setKeyRampOut(null)` is FOLLOW. A numeric 6 would be the fast recenter. `wireTune` (`:873`) stores a number from the slider; boot is the path that drops a string.

Player impact: keyboard steering recenters at FOLLOW after a restart even though the saved notch was 6.

Fix: `clamp(Number(returnRaw), 0, SLIDER_MAX)` when the value is a finite number or a numeric string; keep non-numeric as 0.

Test: `store.set("digitalRecenterRate", "6")`, `applySteerTuning`, ramp is `steerReturnRateFromSlider(6)` and `#pm-steerreturn` shows 6.

Risk: same as row 3. Do not treat a missing key as 6; the default argument is 0.

Collides: none found (same search as row 3).

### 5. NaN gamepad button stays menu-consumed

What/where: `js/input/input.js:1737` and `btnVal` at `:1771`.

Mechanism: menu release deletes a consumed index when `btnVal(pad, b) <= 0.12`. `btnVal` returns `b.value` with no finite check (axes go through `readPadAxis`). `NaN <= 0.12` is false, so the index stays in `padMenuButtons` until the pad disconnects. `lsp_definition btnVal` is `input.js:1771`.

Player impact: that button cannot be used again for menu or for the driving action that shares the index, until the controller is replugged. Needs a pad that reports a non-finite `GamepadButton.value`. Axes already map NaN to 0; this path does not.

Fix: `btnVal` returns 0 when the value is not finite.

Test: mock pad, `consumeButton`, then `buttons[i].value = NaN`; the index leaves `padMenuButtons`.

Risk: do not change `PAD_MENU_RELEASE`. A missing button already returns 0.

Collides: no open PR title or body mentioned this. Do not re-file `#8170` (Hold Boost stuck after a native keyboard activation); that is a different latch.

### 6. Flyby dip timer outlives `reset()`

What/where: `js/camera/flyby-seq.js:2147` and `:1486`.

Mechanism: `syncPresentation` arms `_dipTimer` to delete `dataset.dip`. `reset()` only clears `_lastIdx` and `_airCorner`. `lsp_callers FlybySeq.reset` → `menuFinish`, `introPrepare`, `raceIntro`, `FreeCam.cornerPose`. None of those clear the timer. A later run can have its dip removed by the previous timeout.

Player impact: the loading-screen dip animation cuts short when a flyby restarts inside `dipMs`.

Fix: `clearTimeout(_dipTimer)` inside `reset()`.

Test: arm a dip, call `reset()`, fire the timer, assert it does not touch the element.

Risk: low. Do not cancel a dip that belongs to the run you just started; clear only the timer `reset` owns.

Collides: no open PR title or body mentioned `flyby-seq`.

### 7. Non-finite replay timestamp clears the ring

What/where: `js/camera/replay-buf.js:171` and `:175`, `discardTimeline` at `:126`.

Mechanism: `sample` does `Math.floor((+raceT || 0) * HZ)` and stores `times[frame] = raceT`. `Infinity` is truthy, so it is stored (NaN would become 0). The next finite sample sees `time < newest` and `clear()`s the ring. Pose NaN is already guarded (`#4339`, `#5706`); this is the clock, not the pose.

Player impact: one non-finite `raceT` drops replay history and highlight clips. The sim clock is finite in normal play; this is the unguarded write.

Fix: `if (!Number.isFinite(raceT)) return false` before the slot gate.

Test: extend `tests/unit/replay-buf.test.mjs` with `sample(Infinity, cars)` and assert later `windowInfo()` times stay finite and `count` is unchanged.

Risk: do not treat `0` as invalid. A practice rewind still goes through `discardTimeline`.

Collides: no open PR title or body mentioned `replay-buf`.

## Checked, not ranked

Refuted on this tree: drone pose on re-entry (`extra-rigs.js:268` clears when the new mode is `drone`, and `mode-switch.js:160` passes the new mode); player body mesh missing livery (`partsVisualKey` / `setPlayerParts` already append `|L:` + livery id, `game.js:1279` and `:1417`); red-flag `sbsT` / `atkOn` / `runT` (cleared in `car-fields.js:245`); brake heat and ABS latches across a new race (`startRaceBody` calls `makeCars` at `game.js:2541`; red flag calls `WheelState.resetThermal` at `:1687`, and a standing start clears ABS `latch.on` when speed is under the kappa floor).

Known, not re-filed: AI brake `excess/pace` (DEFECT-LEDGER §7); `mirrorReach` 72 m cap (`ai-drive.js:1454`); `speedYawDamp` raw m/s bands; tyre wear left NaN if it is already NaN; `#6860` missing engine stamp on `InputGhost.compatible` (open via `#7931`); `road-follow` spec; `collide.js` oriented hit skipping `collideFx` when yaw is past 20°. `InputGhost.setTrack` still loads an incompatible tape, but `hasGhost` has no production caller and `selectGhost` checks `compatible` before it trusts `bestTime`.

## Coverage

Hunters (composer-2.5, read-only): player forces and tyre, walls and debris, AI drive, `input.js`, chase and feel cameras, flyby and replay, ghost and wheels, car draw, then a second pass on steer-tuning and player-forces. Prior-art scouts on the four folders. One finding-verifier on the seven claims above (1–2 and 5–7 confirmed there; the livery-key claim refuted; the drone claim refuted).

Not proven here: a running-game pass (no browser; static only). `js/car` visual caches produced no confirmed player bug after the livery key was checked.

Tools used: lsp 29 · grep 8 · read 40 · subagents 15
