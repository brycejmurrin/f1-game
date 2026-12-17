# Camera debug hooks

Verified live (`tools/shot/apex-eval.mjs`). Two layers: the **built-in camera
modes** (C / CAM button) and the **free debug camera** (`view()` and friends)
that overrides them for framing.

## The camera modes

`__apex.camera()` → `{ mode, index, modes:[...] }`; the cycle order is
`CamModes.CAM_MODES` in `js/camera/mode-switch.js` (read the list there).

Set by id (case-insensitive; a label like "TV SIDE" returns `false`) or index: `__apex.camera("cockpit")` / `__apex.camera(3)`.
The index is NOT stable: removing Visor shifted every later mode down one. The saved `apex26.camMode`
slot still skips 13 (`toSaved` / `fromSaved`, `VISOR_SLOT`), so a hook index ≠ the stored slot from 13 on; set by id. After switching, `__apex.snapCam()` jumps the rig
without damping (every mode). `camera()` clears any `view()` / debug override.
Each mode's cut ease is its `cut` in `CAM_MODES` (`0` = onboard modes lock instantly).

- **drift** — swings OUTSIDE a slide so the flank faces camera; settles behind when gripping.
- **heli/side/cinematic** — corner-aware: auto-pick the OUTSIDE of the upcoming bend.
- **chase/far/cockpit/hood/tcam** — aim at the *curved* centreline ahead (INTO the corner).
- **rival** — frames the nearest battle rival (Broadcast.battles); solo fallback is a three-quarter chase.
- **pitwall** — pit-lane / pit-exit wall cam; optional auto-cut via `__apex.pitCamAuto()`.
- **overhead** — 34 m above, 9 m back; the aim leads further up the road as speed rises.
- **low** — 0.55 m off the road 8 m behind, aimed up the road (also a TV director cut).
- **reverse** — 5.5 m AHEAD of the car looking back at it; **rear** — onboard rear-facing cam
  behind the cockpit. Both mirror the camera roll (`cameraBankScale`, `viewSign` in `js/game.js`).
- **drone** — smoothed tether with corner look-ahead (ExtraRigs); calmer heli alternative.
- **trackside** — fixed corner cams that auto-switch as the car passes; **tv** — live TV director (`js/camera/director.js`); **helmet** — cockpit from inside the lid (a save from the retired Visor slot loads as helmet, `mode-switch.js`
`VISOR_SLOT`; for a cockpit without the wheel set the cockpit option WHEEL to `none`, `cockpit-opts.js`).

## Measuring lag (fixes belong to f1-animation-cameras)

Lag is measured with this reference; fixes to the rig code live in skill f1-animation-cameras.

The rig follows the car only inside `render()` (the damp in `js/game.js` render, see `tests/specs/camera.spec.js`
"snapCam() is REQUIRED"). `step(dt, n)` advances physics and never renders, so sampling after `step()` reads a frozen
eye while the car drives away. Two routes that look cheap return garbage for that reason:
- `node tools/shot/apex-eval.mjs … --vm`: `step()` moves the car but `camState().eye` never changes (checked on spa
  2026-12-14: same eye over 5 s while the car reached 22 m/s).
- plain headless `node tools/shot/apex-eval.mjs` (no `--vm`): rAF is frozen at 0 fps (motion-capture.md §Why naive motion
  capture fails), so no frame renders between samples either.

Measure across real rendered frames: a page whose rAF ticks (the live Chrome page, skill `mcp-probe`, or a
`recordVideo` context like `node tools/shot/motion-capture.mjs`). In it: `race()`, `go()`, `camera(<mode>)`, `snapCam()` once
(the snapped chase eye ≈ 5.8 m, docs/DEBUG-HOOKS.md §snapCam), then `setInput({throttle:true})` and, from a
`requestAnimationFrame` callback, record each frame the distance from `camState().eye` (an `[x,y,z]` array) to the
car (`physState().px`/`pz`) next to `physState().speed`. Report p50/p95 of the excess over the snapped distance
per mode and speed band, before and after, from the SAME snippet. A screenshot is not the measurement.

## `orbit()` vs `snapCam()`

`orbit()` sets `dbgCam` and **replaces** the live view — it is not layered on
a player camera. `camera("cockpit")` then `orbit()` does **not** keep cockpit
framing; you get a free-orbit shot.

- **Cockpit-style at a fraction:** `previewCam("cockpit", frac, speed, lat)`
  or `camera("cockpit")` + `park(frac)` + `snapCam()` — never `orbit()` after
  `camera()`.
- **Orbit inspection:** `orbit(frac, az, el, dist)` alone — do **not** call
  `snapCam()` after `orbit()` (it clears `dbgCam` and snaps back to the game rig).
- **Recovery after `snapCam()`:** `snapCam()` clears any active `dbgCam`
  override. Re-call `orbit()` / `eyeAt()` / `view()` with the same args. If
  you lost them, re-derive `frac` from the def's `turns` (`js/circuits/<id>.js`) or `__apex.corners()`.

Inspectors: `camState()` → `{eye, tgt, fov, debug}`; `viewState()` is the
full scene/camera snapshot. Capture → **playwright-probe**.

