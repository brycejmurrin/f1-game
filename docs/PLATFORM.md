# Platform notes — iOS, Safari, and the static host

How Apex 26's input and rendering choices map onto iOS Safari and a static
GitHub Pages host, plus the reasoning behind the controller support added from
the racing-game input research.

The **per-device behaviours** that only bite on one platform — pointer capture
and the four-way release net, the top layer vs `z-index`, `zoom` and
`--ui-scale`, `(pointer: coarse)`, Escape vs `<dialog>` close watchers, iOS
WebGL context loss — stay in
[`research/PLATFORM-INPUT-NOTES.md`](research/PLATFORM-INPUT-NOTES.md), which
`js/input/input.js`, `js/ui/modal.js` and four specs cite by path. Read that
one before debugging anything that reproduces on one device and not another.

## Everything here runs on a static host

The whole game is script-tag IIFE modules, no build step, no server code, so
GitHub Pages serves the staged output: deploy (`tools/desktop/stage.mjs`) minifies js, css and index.html and stamps `?v=` content hashes, so the repo tree is not served byte-for-byte. The only hard requirement is **HTTPS**, which
Pages provides — `DeviceOrientationEvent.requestPermission()` (tilt) and the
Web Audio context both need a secure context. Cache-busting is the deploy's job:
the committed shell reads `?v=dev` on every `<script>`/`<link>`, and `pages.yml`
rewrites each to a content hash while staging (`tools/desktop/stage.mjs`), so Safari's aggressive disk cache
never serves a stale module and there is no bump to remember (AGENTS.md).

## Input on iOS

| Method | iOS support | Notes |
|--------|-------------|-------|
| Tilt (DeviceOrientation) | iOS 13+ | Permission prompt on first tap; One-Euro filtered |
| Touch pedals / steer | all | `pointerup`/`pointercancel`/`pointerleave` release so a held button can't stick |
| **Gamepad** | **iOS 14.5+** | PS5 DualSense / Xbox Series / MFi over Bluetooth, "standard" mapping |
| Keyboard | iPad + HW keyboard | Same bindings as desktop |

Safari still double-tap-zooms a `pan-y` pane even with `touch-action: manipulation` on `*` (it ignores the viewport zoom cap for a11y). The shell therefore ships an early `touchend`/`gesture*` `preventDefault` in `index.html` that cancels a second tap on the same spot within 350 ms. Taps on a control (button, link, input and the like) are skipped, so repeated taps on one button all count, and two-thumb driving is left alone. The viewport meta carries **no zoom cap at all** — neither `user-scalable=no` nor `maximum-scale` — and that is two decisions taken for one reason. `user-scalable=no` went first: Safari ignored it, so it bought nothing on iOS, while Android Chrome honours it and it blocked pinch-zoom for low-vision players (WCAG 1.4.4). `maximum-scale=1` was the same bug and was simply missed at the time: [W3C ACT rule b4f0c3](https://www.w3.org/WAI/standards-guidelines/act/rules/b4f0c3/) fails any `maximum-scale` under 2 against that same SC, iOS has ignored it since iOS 10, and Chrome Android honours it unless the player has dug out the "Force enable zoom" accessibility opt-in — so keeping one cap while dropping the other for an a11y reason only ever cost Android users their pinch. Nothing about the driving surface relaxed: `#game` and `.touchbtn` keep `touch-action: none`, and the touchend canceller is what does the double-tap work on every platform.

### Why gamepad support

The input-latency research ranked a controller as the lowest-latency,
lowest-variance option (≈36–51 ms end to end vs 45–138 ms for filtered tilt),
and it costs nothing on a static host: the Gamepad API is pure client JS with
no permission gate. iOS 14.5+ pairs PS5/Xbox controllers over Bluetooth and
reports the W3C "standard" mapping, so the same code path serves desktop and
iOS.

Key implementation points (`js/input/input.js`):

- **Poll once per frame.** The Gamepad API has no change events — you read a
  fresh snapshot each frame. `Input.poll()` runs at the top of the game loop,
  before the physics step and before the paused gate (so Start can un-pause),
  keeping input to a single frame of latency.
- **Analog steering dead zone.** With `padDeadzone` unset, steering defaults
  to a dead zone of 0.05 for gamepads and 0 for configured wheels. An explicit
  setting, including zero, overrides either default. Per-pad rest offset and
  saturation also apply. Steering is rescaled to reach full lock before the
  game's `STEER_EXPO` curve and slip model shape it.
- **Idle pad never fights other inputs.** A connected-but-centered controller
  returns 0 steering, so tilt/touch still work; the pad only "wins" steering
  when the stick is actually deflected.
- **Edge-triggered buttons reuse the keyboard latches** (boost, overtake,
  shift, camera, pause) via rising-edge detection against the previous frame's
  snapshot — one press fires exactly once.
- **Rumble is best-effort.** `Input.rumble(intensity, ms, channel)` (`js/input/haptics.js`) drives
  `vibrationActuator` ("dual-rumble" grips, or "trigger-rumble" on L2/R2 when
  the pad advertises it and TRIGGER HAPTICS is on) on contact, kerbs, lock-up
  and slides alongside `navigator.vibrate`. Safari/iOS has no pad rumble; Firefox
  falls back to `hapticActuators[].pulse()`. Adaptive trigger *resistance* is
  not reachable through the Gamepad API.

Standard mapping used (defaults; rebindable on CONTROLS, which also binds btn 11 look back,
btn 10 recover and btn 13 radio check):

```
axis 0   left-stick X  steer        btn 7 RT / btn 0 A   throttle
btn 14/15 d-pad L/R    steer         btn 6 LT / btn 1 B   brake
btn 2 X  boost toggle                btn 3 Y   overtake
btn 4 LB shift down                  btn 5 RB  shift up
btn 12 d-pad up  active aero (X-mode) toggle
btn 8 View/Back  camera              btn 9 Menu/Start  pause
```

## Rendering & power

- The default renderer is three.js on WebGPU (TLX). With no saved pick and no WebGPU
  adapter the boot selects the hand-written WebGL2 renderer (GLX), which is also the
  explicit pick and the fallback; only an explicit THREE.JS pick drops to three's own
  WebGL2 backend (`js/render/renderer-boot.js`). Procedural geometry and few texture uploads
  (the one baked PBR material array from assets/pack, ≤8 MB, blended by the matTexMix
  knob) keep memory bandwidth low — comfortable inside the A15/A16 budget at 60 fps landscape.
- Physics runs as a **fixed 1/60 s step** with a substep cap (`js/game.js`
  `tick()`), so handling is identical whether Safari renders at 30, 60, or
  120 fps and a janky frame can never enlarge the integration step.
- Web Audio (synthesized SFX plus the baked `assets/music`, `assets/sfx` and
  `assets/voice` mp3s) is resumed from the first user gesture, as iOS requires.

## Share cards on Safari

`navigator.share()` needs transient activation and rejects with `NotAllowedError` without it
([MDN Navigator.share](https://developer.mozilla.org/en-US/docs/Web/API/Navigator/share)).
Drawing a card is async (fonts, the QR encoder, PNG encoding), so a tap that drew and then shared
could lose its activation on iOS Safari before `share()` ran. The SHARE CARD chip therefore opens a
preview sheet (`js/share/share-card-chips.js`) that draws first and shares on a second, fresh tap;
a `NotAllowedError` there keeps the sheet open and asks for one more tap, and SAVE IMAGE is always
offered. Every card stays at scale 1 (at most 1080×1350, about 1.5 Mpx: far under Safari's canvas area
cap) and its canvas is zeroed after export; an export over 1.5 MB is re-encoded once as JPEG and
otherwise refused with a message (1.5 MB budget). `canShare({ files })` is tested before
every share, since PNG is only "usually" shareable; where it is false (desktop Firefox) SHARE is
hidden and SAVE IMAGE downloads the file.

## On-device checklist

```
[ ] Tilt prompt appears and is honored on first tap
[ ] Paired controller steers, pedals, and pauses; idle pad doesn't block tilt
[ ] 60 fps holds in landscape; device doesn't get hot over a ~15 min race
[ ] Rotation-lock (Control Center) is respected
[ ] Hard-refresh after deploy picks up the new ?v= assets
[ ] SHARE CARD → SHARE opens the share sheet with the PNG (iOS Safari, Android Chrome)
```
