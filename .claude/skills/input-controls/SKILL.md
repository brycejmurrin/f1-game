---
name: input-controls
description: "Use when controls misbehave: stuck iPhone touch steering/buttons, arrow keys leaking past menus, phone-as-controller, gamepad dead zone or drift, tilt, assists, GRIP STEER slider. Not for: understeer → tune-physics; menu focus → ui-menu-a11y; screenshots → playwright-probe."
---

# Driving input — devices, not forces

`js/input/input.js` owns **how a device becomes a steer/throttle/brake command**; **tune-physics** owns the
bicycle model those commands hit. Phone pairing/connection (QR, room code) → **multiplayer-debug**; the roll once
paired stays here. Menu Escape/focus/layout → **ui-menu-a11y**; arrow keys leaking from a menu to the car stay here.

## Gotchas

- A sticky gamepad is not understeer: fix the device path here, never a force. The STEER LOCK / LINEARITY /
  SPEED STEER sliders are player settings owned here; tune-physics owns them only as `setPhysics` A/B knobs.
- A new default reaches fresh installs only: add a `STEER_SCHEMA` step (`references/assists.md`).
- iOS user activation comes only from `touchend` / `pointerup` / `click`: a `requestGyro()` or audio request tied
  to `input.js`'s pointerdown handlers fails on the first tap (the phone page asks inside its CONNECT tap).
- A short decay after lift is the `KEY_RAMP_OUT` ramp, not a stuck latch: `btn.left` false with `btn.steerVal`
  falling = ramp; `btn.left` still true = latch. A non-zero `holdPointers` entry (or `canvasTouches`) with no finger
  down is a ghost pointer: its pointerup / touchend never arrived (WebKit; release net 4 in menu-leak-touch.md).
- Gamepad has **no change events** — `Input.poll()` once per frame. The menu stick (`PAD_NAV_DEADZONE`) and tilt
  dead zones are separate from `padDeadzone`: do not conflate.
- `UiLayers` must eat keys while a menu is up (a leak is this skill); an Escape that opens a `<dialog>` must
  `preventDefault()` on that keydown (`docs/research/PLATFORM-INPUT-NOTES.md`).

## Workflow

1. Reproduce at Bryce's iPhone profile (AGENTS.md §Critical conventions) before any desk device: the bug is usually
   touch-only. Drive it from the parent session (skill **mcp-probe**); subagents never start a browser (rule 10).
   Emulation misses WebKit ghost pointers (four instrumented runs never reproduced the buttons-mode stuck throttle):
   on the real phone load `?inputdebug=1` (an on-screen readout of sources and held-pointer counts) or measure
   through skill **phone-bridge**.
2. Save `__apex.inputState()` and run `node tools/shot/steer-triage.mjs --from <file>`: it names the source
   `Input.steer()` picks and the reference for each symptom (latch, ramp, ghost pointer, menu gate, uncalibrated
   pad). By hand: `steerMode` first (`buttons` / `touch` = drag / `tilt`), then `btn.*` + `holdPointers` (buttons),
   `touchSteer` / `touchActive` / `canvasTouches` (drag), `pad.*` (gamepad) or `gate` (menu leak); the file that
   owns the winning source → [references/sources-and-files.md](references/sources-and-files.md).
3. Route the symptom to its reference (below) and fix there.
4. Changed a default, a slider or a steer preset? Add the `STEER_SCHEMA` step and check
   `tests/specs/steer-migration.spec.js` → [references/assists.md](references/assists.md).
5. Verify with the loop in AGENTS.md; `pick-tests` names the browser group (`test:input`; the whole group is
   `node tools/ci/remote-group.mjs input`, rule 5). Node pins:
   `input-source-precedence` (source order, with sources-and-files.md), `steer-triage` (the triage tool and its REF
   map), `steer-presets`, `key-binds`, `pad-calibrate`, `touch-drag-anchor`, `ui-improve-pass`
   (`tests/unit/<name>.test.mjs`).

## References

- [references/menu-leak-touch.md](references/menu-leak-touch.md) — read when keys leak into a menu (or a menu eats
  the wheel), on-screen buttons stick after lift (the four release nets), canvas drag misbehaves, tilt is off after
  rotation, or the racing-line ribbon "stays highlighted".
- [references/pad-drift.md](references/pad-drift.md) — read when a gamepad stick drifts, never reaches full lock,
  or you touch `padDeadzone` / `padSaturation` / calibration / `padAxisShape`.
- [references/sources-and-files.md](references/sources-and-files.md) — read when two sources fight (keyboard vs
  pad vs phone vs tilt), for PHONE AS CONTROLLER / XR stick seams, or to find which `js/input/` file owns a symbol.
- [references/assists.md](references/assists.md) — read when changing an assist (`drivingHelp`, `raceLine`,
  `adaptiveButtons`, `brakeCue`, `gripSteer`) or any slider default.
- Platform traps (iPad tilt, dialog Escape) → `docs/research/PLATFORM-INPUT-NOTES.md`; control research →
  `docs/research/DRIVING-CONTROLS-RESEARCH.md`; feel / grip / pace → **tune-physics**.
