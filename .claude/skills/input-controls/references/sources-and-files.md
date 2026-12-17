# Steer sources and where input lives

## Source priority (`Input.steer()`)

One ordered device list, `DEVICE_SOURCES = ["key", "screen", "phone", "pad"]` in `js/input/input.js:2276`
(`deviceSource`; steer skips `"screen"`, the on-screen pedal): a held key > an ENGAGED
PHONE AS CONTROLLER (`Input.remoteSteers()`: a paired phone's sample younger than `REMOTE_STALE_MS` that CARRIED a
roll — a sensorless phone is pedals and buttons only and never sits here, `js/input/phone-pad.js`) > gamepad
(deflected stick). When none claims, `steerNow()` falls through to on-screen buttons (`steerMode "buttons"`) > tilt
(fresh gyro) > canvas touch (drag from touch-down). Two pad-quiet rules: a key's release ramp beats the phone only while the pad is not deflected, and a
sensor phone that is centred, level or blocked still holds the wheel (at 0 when blocked) but yields to a deflected
pad. So an engaged phone outranks a deflected pad; a deflected pad outranks an idle phone.
`node tools/shot/steer-triage.mjs --from <saved __apex.inputState() JSON>` (or `-` for stdin) names the winning
source and the symptom reference.

- The phone's roll enters the SAME tilt pipeline (`remoteSample` writes what `onOrient` writes), so the TILT
  sliders and RECALIBRATE act on it; the roll math itself is `js/input/tilt-roll.js`, shared with `controller.html`.
- An XR thumbstick rides the same seam as a STICK (`remoteSample({ steer })`): no tilt filter, slew or recalibration.
- Digital sources share `KEY_RAMP_IN` / `KEY_RAMP_OUT` so arrows and finger-up are not a light switch. Every ramp
  advances per PHYSICS step (`Input.steer(stepDt)`); opposite arrows held together resolve last-key-wins.
- PHONE AS CONTROLLER rides the VS FRIEND wire, not Bluetooth: `docs/MULTIPLAYER.md` §Phone as controller.

## Files (`js/input/`)

| File | Role |
|---|---|
| `input.js` | `Input` singleton: `steer(stepDt)`, `throttle()` / `braking()`, `poll()`, `onKey` gate (`menuOverlayOpen` → `UiLayers.anyOpen()`), `debugState()` (read as `__apex.inputState()`), tilt filter / `steerToTilt` / `calibrate()` |
| `bindings.js` | `InputBindings.create` — action map (pause, camera, radio, …) wired from `key-binds.js` |
| `steer-tuning.js` | `applySteerTuning`, `STEER_SCHEMA` migrations; pad dead zone / saturation / curve |
| `pad-menu.js` | Menu stick → arrow keys (`PAD_NAV_DEADZONE`) |
| `tilt-roll.js` | `TiltRoll.rollDeg` / `screenAngle`: the roll-from-orientation math only, shared with `controller.html` |
| `phone-pad.js` | PHONE AS CONTROLLER: phone samples → `remoteSample`; the send path (`phone-pad-page.js`) caps at `MIN_SAMPLE_GAP_MS` and forces a send only on edges; pins `phone-pad.test.mjs`, `phone-touch-surface.test.mjs`, `phone-pad-netplay-vm.test.mjs` |
| `controller.html` (repo root) | the phone's own page: tilt via `tilt-roll.js`, steering strip, CONNECT tap (gyro permission) |
| `controller-profiles.js` | `ControllerProfiles`: per-device pad maps (`padProfiles`, bounded); pin `controller-profiles.test.mjs` |
| `hold-buttons.js` | Hold-button FACTORY (hold sets, `lostCaptureShouldRelease`, `reset()`); the steer buttons and window release nets are wired in `input.js` init |
| `pedal-travel.js` | `PedalTravel`: shared stamp-then-ease thumb travel for the on-screen GAS/BRAKE and the phone wheel |
| `phone-pad-codec.js` | `PhonePadCodec`: the PHONE AS CONTROLLER wire format (samples, dash packets, edges, pairing URL) |
| `phone-pad-page.js` | `PhonePadPage`: the phone wheel's LCD paint and `controller.html` DOM |
| `haptics.js` | `Input.vibrate` / `rumble` throttles |
| `touch-button-actions.js` | `TouchButtonActions`: touch steering guide (ring / wheel, `touchSteeringGuide`) and action-button gestures; mounts with the race HUD or the paired phone |

`game.js` reads `steerMode` from store, calls `Input.sample(dt)` in the physics step (it calls `steer(dt)`), and applies the
assists `steer-tuning.js` sets (`helpFromSlider` → `ROAD_FOLLOW`, `raceLineAssist`); `gripSteer` →
`js/physics/grip-steer.js`, called from `js/physics/player-forces.js`.
Settings UI: the slider markup (`pm-*` ids, e.g. `pm-paddz`) is in `index.html`; `js/input/steer-tuning.js` wires it
and injects the GRIP STEER row (`ensureGripSteerRow`); `js/ui/key-binds.js` owns the key and pad rebind panel.
