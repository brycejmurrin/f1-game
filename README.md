# Apex 26

**[Play live on GitHub Pages &rarr;](https://brycejmurrin.github.io/f1-game/)**

An unofficial Formula 1 fan game and data hub in pure JS/CSS/HTML — no app
framework, no build step. The default renderer is [three.js](https://threejs.org/)
(vendored under `vendor/`), which draws with WebGPU where the browser has it —
iPhone Safari included — and three's WebGL2 backend where it does not; a
hand-written WebGL2 renderer is the universal fallback, and a raw WebGPU renderer
is opt-in (Settings → Graphics → RENDERER). Runs in any modern browser on desktop or mobile. A
sibling of [Neon Drift](https://github.com/brycejmurrin/driving-game): same
static-site spirit, this time in true 3D.

Recent merges: [CHANGELOG.md](CHANGELOG.md).

## The game

Race the full **2026 grid** — 11 teams, 22 cars, real drivers and liveries —
on low-poly 3D tracks. Season setup defaults to **2026 REAL** (23 rounds,
Albert Park to Abu Dhabi — `SeasonCal.REAL_2026` in `js/career/season-cal.js`;
tested in `tests/unit/season-calendar-default.test.mjs`). **SEASON SETUP**
still offers the **24-ROUND** preset (`Tracks.SEASON`: every circuit without
`classic: true`). The season rounds:
Bahrain, Monaco, Silverstone, Spa, Monza, Suzuka, Singapore, COTA,
Interlagos, Las Vegas, Madrid, Jeddah, Albert Park, Shanghai, Miami,
Montreal, Red Bull Ring, Hungaroring, Baku, Mexico City, Qatar, Abu Dhabi,
Istanbul, Portimão. Madrid is the brand-new Madring, with its 24%-banked
Monumental curve. On top of those sit 28 retired classics (Zandvoort and
Imola among them), 52 circuits in all.
Night races run under floodlights.

2026-regulation game mechanics:

- **Electric boost** — hold BOOST to deploy battery energy; deployment tapers
  away at high speed, as the 2026 power units do. Recharge by braking
  and lifting.
- **Active Aero** — in MANUAL, press **Z** (or **AERO** on screen) inside an
  activation zone to open the wings (**STRAIGHT MODE**): less drag and grip;
  braking or leaving the zone closes them. **SETTINGS › DRIVING AIDS ›
  ACTIVE AERO: AUTO** handles the wings; the HUD shows mode and zone status. Some
  circuits have no zones.
- **Overtake Mode** — stay within one second of the car ahead at the circuit's
  detection line to earn it; the allowance arms at the start/finish line for
  that lap, then toggle **OVERTAKE** for about 3–5 seconds of taper-free
  electric deployment (the DRS replacement). Unavailable on lap one until the
  leader starts lap two, under safety car or red flag, in low grip, or until
  you are close enough at the detection line—the HUD shows **OVERTAKE READY**
  when you may deploy.
- **Pit stops & tyre wear** — **RACE SETTINGS › TYRE WEAR** defaults to
  **REAL** (full wear; stops matter). **LIGHT** wears about half as fast;
  **OFF** removes the pit lane entirely. There is no pit button—hold the car
  in the pit lane at the entry for about half a second to call the stop.
- **Race control** — yellow flags, virtual safety car, safety car and red flag
  are **off** by default. Turn them on in **RACE SETTINGS › CAUTIONS**.
- **Manual gearbox** (optional, SETTINGS › DRIVING AIDS › GEARS: MANUAL) — an
  8-speed 'box with a live gear readout and tachometer. Shift up near the
  redline, down for corner exits; the limiter makes you upshift to reach top
  speed. Auto mode shifts for you.
- Five red lights, lights out. Real points (25-18-15-12-10-8-6-4-2-1).

### Modes

Menu routes and regression journeys: [docs/ARCHITECTURE-MAP.md](docs/ARCHITECTURE-MAP.md).

- **Season** — race the calendar in order with saved championship progress;
  **SEASON SETUP** picks rounds, qualifying and sprint weekends.
- **Career** — **DRIVER CAREER** or **MY TEAM**: qualify, race, contracts,
  R&D and prize money across seasons ([docs/CAREER.md](docs/CAREER.md)).
- **Multiplayer** — private **RACE A FRIEND** sessions for 2–4 players over
  WebRTC ([docs/MULTIPLAYER.md](docs/MULTIPLAYER.md)).
- **WATCH** — broadcast-style replays and real-race playback from the title
  menu; **DATA HUB › RACE IT** loads a real Grand Prix to **WATCH**,
  **HIGHLIGHTS**, or **JUMP IN** as a real driver.
- **REAL RACE (Data Hub RACE IT)** — OpenF1 timing drives the grid, gaps,
  stops and safety-car windows while you drive one real driver's seat
  ([docs/notes/REAL-RACE-2026-09-27.md](docs/notes/REAL-RACE-2026-09-27.md)).
- **Photo Studio** — frame and capture stills from Home, the garage, a paused
  race or a replay, with optional backgrounds (**CAPTURE & BACKGROUNDS** on
  the title menu).

**Build your own circuit** in the TRACK DESIGNER (title menu): RANDOMISE or
draw a loop, drag its points, stamp corners, hairpins and chicanes, pick a
theme (30, each with time of day, trees and crowd options), and let the
designer's checks (and their FIX buttons) make it raceable —
then SAVE it and race the full field or a time trial on it, or share it as a
link. The designer's HOW TO tab walks through it; the long form is
[docs/TRACK-DESIGNER.md](docs/TRACK-DESIGNER.md).

### Controls

- **Keyboard:** `←`/`→` or `A`/`D` steer, `↑`/`W` gas, `↓`/`S` brake,
  `Space` toggles boost, `X` overtake, `Z` active aero, `C` cycles the
  camera, `B` look back (hold), `R` recover, `T` radio check, `M` mirror
  on/off, `P` pause. `Esc` goes back while a menu is open and pauses the
  race only when none is. Manual gears: `E` up, `Q` or Left Shift down
  (either Shift key).
- **Gamepad:** left stick or the D-pad steers. **RT**/**A** gas,
  **LT**/**B** brake (the triggers are gradual), **X** boost, **Y**
  overtake, D-pad up active aero, **RB**/**LB** shift up/down, **View**
  camera, **RS** look back (hold), **LS** recover, D-pad down radio
  check, **Menu**/**Start** pause. Mirror has no default button. Plug in
  or pair a pad (PS5 / Xbox / MFi); supported pads rumble on contact and
  kerbs.
- **Mobile:** choose **SETTINGS › CONTROLS › STEERING INPUT** —
  **TILT**, **BUTTONS** or **TOUCH** — and rotate to landscape to drive.
  **TILT** rolls the phone to steer, calibrates at the lights, and uses
  on-screen **GAS** and **BRAKE**; if motion permission is denied the
  game switches to **BUTTONS**. **BUTTONS** holds an on-screen arrow
  (slide back to ease it); the pedals sit opposite the arrows. **TOUCH**
  is drag-to-steer from where the finger lands, with automatic gas: use
  **BRAKE** to slow down, and a tap alone does not steer. Stuck or
  facing the wrong way? Pause, then **RECOVER CAR**.
- Manual gears (**SETTINGS › DRIVING AIDS › GEARS: MANUAL**) work on desktop
  and with **TILT**. **BUTTONS** and **TOUCH** keep gears automatic.
- Rebind keyboard and controller actions in **SETTINGS › CONTROLS**.

#### Touch buttons

Open **Settings › Controls › Touch Button Response** and choose the control to edit. Each control remembers its own settings. Choose an idle border and a pressed accent for each race button. For Boost, Overtake, Aero, shifts, Camera, Pause and Show HUD, choose the original gesture, tap on release, quick tap (within 0.18 seconds), hold for 0.45 or 0.9 seconds and release, or double-tap within 0.35 seconds. Camera’s default keeps its hold-to-open view picker. Gas, Brake and steering use the analog settings below. The paired phone also lists its own actions in its layout editor.

| Setting | What you feel or see |
| --- | --- |
| First Touch | **Instant** requests full input on contact. Slide up a pedal or inward on an arrow to ease off. **Progressive** starts at 12%. Slide away from the landing point in any direction to build input, or back toward it to ease off. Lift to release in Hold mode. |
| Start From Touch Position | Choose which edge gives 100% at touchdown. A double border marks that edge when feedback is on. The opposite edge gives 0%, and the middle gives 50%. Sliding then follows the selected direction and distance. Off restores the saved fixed starting input. |
| Pedal Mapping | Choose **Absolute** for Gas or Brake to read your thumb’s current position across the pedal. Pick the edge that gives full input. Quarter marks help you find 25%, 50% and 75% again. **Relative Slide** uses movement from where you first touched. |
| Pressure Indicator | Show color alone, color plus a live percentage, or a colored fill that rises from the bottom. Grip warnings take priority over the percentage. |
| Starting Input | Choose the input at touchdown in 5% steps. Mode Default uses 100% for Instant and 12% for Progressive. |
| Slide Direction | Choose which way to ease off an Instant button or build a Progressive button. Mode Default keeps the original gesture. For example, choose Instant Gas with Up and Progressive Brake with Down to ease both pedals by sliding up. |
| Hold Build Curve | Linear builds evenly. Gentle Start builds slowly at first, and Fast Start builds quickly at first. Each reaches full at the selected hold time. |
| Hold Build Time | With a starting input below full, a stationary hold builds to full over 0.25, 0.5, 1 or 2 seconds. Off keeps the starting input steady. Sliding still adjusts the request. |
| Full-input Color Intensity | Choose how vivid the button becomes at full input, from 25% to 100% color. The standard mix is 46%. This affects the display only and requires On-button Feedback. |
| Slide Response | Linear changes pressure evenly over the slide. Fine Start gives more precision near touchdown, Quick Start makes a short slide count more, and S-Curve makes small adjustments near both ends. |
| Slide Distance | This is thumb travel in screen pixels. At 40 px, a progressive pedal reaches full input quickly. At 160 px there is more room to make small changes. |
| Slide onto Pedal | Applies when your thumb crosses from one pedal onto the other without lifting. **Instant** fully presses the receiving pedal. **Ease** starts it at 12% and reaches full input over another 40 px. **Default** follows the global **Pedal Slide** choice. On a paired controller, **Stay on Original Pedal** keeps the pedal you first pressed. |
| Adaptive Buttons | Applies to the steering arrows. Higher levels soften a short tap at speed. Holding the arrow builds more steering. **1** turns speed smoothing off, **10** gives the most, and **Follow Global** uses the level in Driving Aids. |
| On-button Feedback | The whole button brightens with input. A tread pattern on Gas warns of wheelspin. Brake can show a lock-up cue. The cockpit wheel’s T and B bars show the demands applied to the car. |
| Throttle mode | **Hold** gives manual Gas until you lift. **Latch** toggles full Gas on each tap. **Auto** manages acceleration while you steer and brake. |
| Reset | In Touch Button Response, reset restores only the selected button’s response. |

During a race, pause and open **Settings › Controls › Reposition Touch Controls**. Drag the arrows or the driving controls as a group, or choose a button to move, resize or reshape independently. Choose **Steering buttons** to adjust the space between the arrows. Choose **Driving buttons** to place Gas above or to the left of Brake, arrange the actions in a compact grid, or use one of the row layouts. The shape selector includes Arch, Shield, Left Paddle, Right Paddle and Leaf. Choose **Gas + Brake** to move or size both pedals together, or **Race actions** for controls such as Boost, Overtake and Aero. Individual size is a percentage of the main Button Size setting. **Auto** restores the automatic row arrangement. With a button focused, the arrow keys move it 2 px, or 16 px with Shift. **Done** returns to Settings. Positions and customizations are saved for the active steering scheme.

With **Touch** steering, choose **Floating Wheel** under **Touch Steering Guide** to show a wheel centered where your steering finger lands. It turns as you drag. **Drag Ring** keeps the original guide.

On the **paired phone**, open the layout editor. **Split Actions** puts OT and Aero on the left grip and Boost on the right. **Race Views** puts Camera and Look on the left and Radio on the right. Under **Move & Size**, select an individual button to change its shape, then choose **Apply** to save the phone arrangement. With manual gears, **Flick to Shift** replaces the paddles with a strip. Flick up or down at least 24 px for one gear change. **Utility Wheel** groups Camera, Look and Radio under one button. Hold Utilities, slide to an action and lift, or tap Utilities and select a button. Look gives a one-second glance behind the car.


The **CAM** button (top-right, next to pause) cycles cameras the same
way `C` and **View** do. The choice is remembered. Boost is a tap that
toggles; overtake is a tap that activates; look back is held.

### Handling & tuning

The car runs a **dynamic bicycle model**: each axle generates grip from its slip
angle and saturates at a friction limit, so cornering is grip-limited — overcook
a corner and the front washes wide (understeer); loosen the rear and it steps out
(oversteer). Brake for the corners; the car rewards a tidy line.

**SETTINGS** (from the pause menu or title) opens pages for **CONTROLS**,
**DRIVING AIDS**, **HUD & CAMERA**, **APPEARANCE**, **ACCESSIBILITY**,
**MUSIC & SOUND**, **SAVES & DATA**, **GRAPHICS**, **VISUAL STUDIO**,
**PROGRESS** and **ABOUT & CREDITS** (the page list is `SettingsNav` in
`js/ui/settings-tabs.js`).
**CONTROLS** holds **STEERING INPUT**, **STEERING** feel, **TILT
SENSITIVITY**, **THROTTLE** and the keyboard and controller bindings, with
lock, speed steer and the fine curves on its **ADVANCED INPUT & HANDLING**
page. **DRIVING AIDS** has the **ROOKIE / RELAX / STANDARD / PRO** presets,
**DRIVING HELP**, **STEER ASSIST**, **ADAPTIVE BUTTONS**, **GEARS**,
**ACTIVE AERO**, **DRIVING COACH** and the **BRAKING CUES** (**PREDICTIVE
CUE**, **LINE-SPEED CUE**).

### Car Setup

The **CAR SETUP** screen (accessible from the main menu) lets you configure
your car across **12 upgrade categories** before each race:

| Category | What it affects |
|---|---|
| **ENGINE** | Top speed and straight-line power |
| **AERO** | Downforce balance — drag vs. cornering grip |
| **SUSPENSION** | Mechanical grip and kerb handling |
| **BRAKES** | Braking distance and stability under heavy braking |
| **TYRES** | Grip level and degradation rate |
| **ERS** | Battery deployment curve and harvest efficiency |
| **GEARBOX** | Shift speed and ratio spread |
| **FUEL** | Fuel load trade-off (weight vs. range) |
| **EXHAUST** | Tailpipe layout — pipe count, bore, wastegate |
| **FLOOR** | Floor edge, fences and skid block |
| **COCKPIT** | Halo, mirrors and driver furniture |
| **WHEELS** | Rim and wheel-cover treatment |

Free play starts with **FREE BUILD** on (no credit cap); tap it in the setup
screen to race within the credit budget (`Parts.BUDGET` in `js/car/parts.js`). Some parts are **factory/supplier-exclusive**
and only appear when your team uses that power unit (Mercedes, Ferrari, Red Bull
Ford, Honda, or Audi).

## The data hub

The **F1 DATA HUB** button opens a live data view powered by two free,
open APIs, fetched straight from your browser with polite caching:

- **[Jolpica F1](https://github.com/jolpica/jolpica-f1)** (the Ergast
  successor) — 2026 race schedule, driver & constructor standings, and the
  latest race result.
- **[OpenF1](https://openf1.org/)** — session info, weather, classification,
  and a **TELEMETRY** tab. Both the LIVE and TELEMETRY tabs have a
  **Year → Grand Prix → Session** picker (any session from 2023 on, defaulting
  to the latest), and in TELEMETRY you pick a driver to see their fastest-lap
  **speed / throttle / brake traces**, a **track map coloured by speed** (from
  car position data), tyre stints and pit stops. (True live telemetry needs a
  paid/relayed feed, so this uses OpenF1's free historical data — it populates
  ~30–60 min after a session.)

Responses are cached in localStorage with sensible TTLs so the volunteer-run
APIs aren't hammered.

## Running it

From the repository root, start the local server with Node.js 22 or newer.
It builds the generated site files before serving them.

```sh
node tools/serve.mjs
# then open http://127.0.0.1:3456
```

For tilt steering on a phone, serve over HTTPS (e.g. GitHub Pages) — motion
sensors require a secure context.

## Project layout

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the module contract.
Plain script-tag IIFE modules, grouped by domain: `js/render/` (three.js TLX default,
WebGL2 GLX fallback, WebGPU WGX + shaders), `js/track/` (the spline → mesh track engine),
`js/circuits/` (the 52 circuit data files: 24 season rounds + 28 retired), `js/car/` (procedural car geometry,
liveries, the 12-category upgrade catalog), `js/data/` (the 2026 grid,
Jolpica/OpenF1 clients + the data hub UI), `js/input/`, `js/audio/`, `js/ui/`,
`js/camera/`, `js/lighting/`, … (input, audio, HUD and menus, cameras,
lighting), with `js/game.js` as the entry (loop, physics, AI, race
logic). Load order is defined in `tools/manifest.cjs`.

## Testing & development

The reference phone is the standard **iPhone 15**. For full-screen captures, use 393 × 852 CSS pixels
in portrait or 852 × 393 in landscape. At the native 3× scale the PNGs are 1179 × 2556 and 2556 × 1179
pixels respectively. Safari’s visible game area varies with browser controls. The measured landscape tab
is 852 × 368 CSS pixels. Use the [device fixture](tests/data/phone-windows.json) for the corresponding
viewport and safe-area assumptions. [Apple display specifications](https://support.apple.com/en-us/111831)

The project ships a **Playwright test suite** — 130+ Playwright specs — plus
1000+ `node --test` unit suites, covering rendering, physics, UI across screens,
multiplayer, career and visual regression. The whole thing is ~40
minutes of software rendering, so the workflow is: ask which groups a change
needs, run those in the background, tail the log.

```sh
node tools/ci/pick-tests.mjs                    # which test:<group>s does this change need? (they run on the PR)
node tools/ci/test-bg.mjs --spec tests/specs/<file>.spec.js   # attended: ONE spec in the background
node tools/ci/test-bg.mjs --status              # running / how it ended

npm run test:tiny                            # start here: page loads, __apex responds
npm run test:physics-core                    # the driving model (browser; 42 tests, mostly fast)
npm run test:collisions                      # car-to-car + wall contact (browser; ~32 tests, the slowest set)
npm run test:aero                            # aero-zones, active-aero, drift, understeer (browser; ~37 tests)
npm test -- tests/specs/autopilot.spec.js          # single file
node tools/track/verify-track.cjs --all            # headless build check, all 52 circuits (no browser)
```

`docs/TESTING.md` is the full reference: every group, every spec, the fixtures
and the philosophy.

For the development server, see [Running it](#running-it).

Development happens on `cursor/<topic>-<hash>` feature branches; the deploy branch is
`claude/f1-game-project-26h3ng`. No new `claude/<topic>` feature heads.

A debug scripting API — `window.__apex` — is available at runtime (devtools
console or headless harness). Full reference in
[docs/DEBUG-HOOKS.md](docs/DEBUG-HOOKS.md). Quick example:

```js
__apex.race("monza");        // load Monza, skip menus
__apex.park(0.1);            // stationary at 10% lap for a screenshot
__apex.probe();              // player telemetry
__apex.eyeAt(0.116, 0, 2.5); // track-relative free-cam (frac, lateral, height)
__apex.groundY(0.11, 12);    // rendered terrain height + gap vs the road at a point
```

## Credits

Music: the six playlist tracks were provided by the project owner for this
game; see [`assets/music/CREDITS.txt`](assets/music/CREDITS.txt). The engine drone is looped sample clips pitched by rpm and gear (see
[`assets/sfx/CREDITS.txt`](assets/sfx/CREDITS.txt)); the other sound effects are
synthesized in-browser with the Web Audio API.
The team-radio voice is synthetic speech from
[Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M) (**Apache-2.0**),
rendered offline; see [`assets/voice/CREDITS.txt`](assets/voice/CREDITS.txt).

---

*Apex 26 is an unofficial fan project and is not associated in any way with
Formula 1, the FIA, or any F1 team. F1 data courtesy of the Jolpica and
OpenF1 community projects.*
