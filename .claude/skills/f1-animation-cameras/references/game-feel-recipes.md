# Feedback recipes — depth for game feel

Detail [game-feel.md](game-feel.md) defers here: the shake math, which easing
curve for which job, the rest of the feedback menu, importance tiers and accessibility.
Plain JS/CSS for this codebase.

## Contents
- 1. The trauma model (why shake feels good)
- 2. Easing cheat sheet
- 3. The rest of the feedback menu
- 4. Importance tiers
- 5. Accessibility

## 1. The trauma model (why shake feels good)

Track one `trauma` value in `[0, 1]`. Events **add** trauma; it **decays** linearly each
frame. The applied shake is `trauma ** 2`, so small frequent events barely nudge the view,
big ones punch, and shake always ends on its own.

Offset and roll are `max * shake * noise(t)`. Sample summed sines (or value noise) across
time — never a fresh `Math.random()` per frame: that buzzes instead of shaking, and an RNG
draw in the frame loop is how cosmetic code breaks headless determinism.

Apex already implements this (chain: game-feel-workflow.md row 1); `CamFeel.shakeNoise`
(js/camera/feel.js) is the summed-sine noise. Feed `feel.shake`; never add a second accumulator.
Per-event trauma: light ≈ 0.15, heavy ≈ 0.8. That is a target, not today's scale: the existing adds top out at
car-car `impact × 0.45` (≤ 0.45), wall `0.1 + 0.3 × incidence` (≤ 0.4, street only) and the kerb floor 0.22.

## 2. Easing cheat sheet

| Goal | Curve | CSS | Notes |
|------|-------|-----|-------|
| HUD/element "pop" in | overshoot | `cubic-bezier(.34,1.56,.64,1)` | shoots past, settles back |
| Settle / decelerate | ease-out | `cubic-bezier(.22,1,.36,1)` | the default "comes to rest" |
| Wind-up before a fast action | ease-in | `cubic-bezier(.55,0,1,.45)` | slow start |
| Smooth A→B both ends | ease-in-out | `ease-in-out` | camera moves, menu slides |
| Bouncy land | elastic | JS spring only | sparingly; reads as cartoonish |

Prefer CSS transitions for DOM/HUD (no per-frame JS). In the render loop, a critically
damped follow (`x += (target - x) * (1 - Math.exp(-k * dt))`) is frame-rate independent.

## 3. The rest of the feedback menu

- **Flash:** tint the HUD element or material toward white for 1–3 frames on hit, then ease
  back. Cheap, hugely legible.
- **Knockback:** a physics impulse, so out of scope here (it changes `obs()`); in Apex
  the collision response belongs to **race-incidents-control** / **tune-physics**.
- **Particles:** a short burst at the contact point (sparks, dust, debris) via
  `js/fx/particles.js`. Respect the `js/perf/governor.js` budget; never allocate per hit.
- **Freeze frame:** render-only hold (game-feel-workflow.md, hit-stop); duration per the tier table (§4). Extend
  `CamFx.impact` (`js/camera/feel-fx.js`, already called from wall-clamp.js and the car-contact site) rather than add a second hold or flash.
- **Audio layer:** a transient on the event (thud, scrape, shift clunk) in
  `js/audio/engine.js`, scaled from the same impact value as the shake.
- **Chromatic/vignette/zoom punch:** post-process nudges for big moments; keep brief.

## 4. Importance tiers

Assign every event to one tier so the game is neither dead nor exhausting.

| Tier | Trauma | Freeze | Particles | Extra | Apex examples |
|------|:------:|:------:|:---------:|-------|---------------|
| small | ≈ kerb floor (`KERB_SHAKE`) | none | 0–4 | tick sfx | kerb entry, gear shift |
| medium | 0.30–0.50 | none | 6–12 | flash | light car contact, gravel entry |
| large | 0.70–1.00 | 0.10–0.15 s render hold | 20–40 | flash + zoom | heavy wall hit, big car-car crash |

## 5. Accessibility

- **Reduce screen shake:** scale trauma output by a 0–100 % setting.
- **Reduce flashing** (photosensitivity): replace white flashes with a static tint.
- **Reduce camera motion:** cut roll and zoom punches.

Read the existing gates instead of adding settings: `motionReduced()` (OS
reduce-motion) and `camComfort()` (XR / reduce-motion / touch auto-comfort) in
`js/game.js`; new settings UI is **ui-menu-a11y**'s. Honour
`prefers-reduced-motion` for DOM effects. Haptics on the phone: iOS Safari has no
`navigator.vibrate` ([game-feel.md](game-feel.md)); check `js/input/haptics.js` before promising a buzz.
