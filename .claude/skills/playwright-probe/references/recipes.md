# Playwright-probe recipes — UI shots, camera fanout, env gotchas, custom harness

Load from the SKILL.md index when the task needs this detail.

## Contents
- UI screens (DOM, not canvas)
- `apex-capture cameras` — a subset, no drift
- Why one server + Chromium workers
- Environment gotchas (already handled in the tools — replicate in custom harnesses)
- Backends and display
- Galleries and image budget
- Custom-harness skeleton (parent-owned browser)
- Shared Playwright fixtures (`tests/helpers/fixtures.js`)
- Tunnel before/after (Monaco bore, GLX and TLX)

## UI screens (DOM, not canvas)

The menu/setup/results screens are DOM — follow the `tests/specs/ui-audit.spec.js`
pattern (navigate the menus, `page.screenshot` to `artifacts/galleries-<port>/<suite>/`) and
use `tests/helpers/f1-api-mock.js` so the data hub renders without network egress.
Portrait UI uses `{width:390,height:844}`; in-race shots must use **landscape**
`{width:844,height:390}` to avoid the `#rotate-device` overlay.

`apex-capture` exits non-zero and lists any shot that came back `blank:true`
(including near-black checks for soft captures; byte size alone is not proof) — so a broken render fails CI-style without opening every file. Both
tools start their own server + Chromium; no setup beyond `npm install`.

## `apex-capture cameras` — a subset, no drift

The harness's `CAMS` array (`tools/shot/apex-capture.mjs`) hardcodes a subset of the game's
`CAM_MODES` (`js/camera/mode-switch.js`); **`drift` and the later modes are omitted** — diff the
two lists. It also hardcodes one `park()` fraction for every shot; a different fraction needs a custom sweep
with `previewCam(mode, frac)` (mode FIRST — it is validated first and the call
silently returns `false` if the arguments are swapped) or a fork of
`tools/shot/apex-capture.mjs`.

To include one of them (e.g. **drift**), append it to the `CAMS` array in `node tools/shot/apex-capture.mjs` (or
run a one-off):

```sh
node tools/shot/apex-eval.mjs monza "(a.park(<f>), a.camera('drift'), a.snapCam())"   # <f> from monza.js turns
# then screenshot the canvas, or duplicate the cameras fanout with CAMS.push('drift')
```

For arbitrary lap fractions without forking, use `node tools/shot/shot.mjs` with your `frac` arg
or a `previewCam` loop (the cameras reference, SKILL.md §References).

## Why one server + Chromium workers

`tools/shot/apex-capture.mjs` uses **one async Node static server** and fans jobs
across separate Chromium worker processes. For sweeps (camera modes, every
track, day/night/wet variants), the shared server handles concurrent asset
GETs while workers pull the next job as they finish. Extra Python servers only
helped asset fetch; they are not the current harness.

## Environment gotchas (already handled in the tools — replicate in custom harnesses)

1. **Chromium selection.** Use `launchChromium()` from
   `tools/lib/harness.mjs`, which honors `PW_CHROMIUM`, cached/system binaries
   and DISPLAY cleanup. Backend flags come from `chromiumArgsForBackend()`
   and `installProbeInit()`, never a hardcoded `/opt` executable.
2. **Resolve playwright from the project** when your script lives outside it
   (e.g. scratchpad):
   ```js
   import { createRequire } from "node:module";
   const require = createRequire(process.cwd() + "/"); // run from repo root
   const { chromium } = require("playwright");
   ```
3. **Free ports**, don't hardcode — bind `:0` and read back the port, or you'll
   collide with a leftover server.
4. **Wait for readiness**: `{ polling: 100 }` on every rendering-page `waitForFunction`
   (enforced by `tools/check/wait-polling-lint.mjs`):
   `waitForFunction(() => window.__apex != null, null, { polling: 100, timeout: BOOT_MS })` then
   `race(id)` then
   `waitForFunction(t => __apex.info().track === t, id, { polling: 100, timeout: BOOT_MS })` then a
   ~1.6 s settle for the mesh build before probing/shooting.
5. **Phone screenshots** use `openBrycePhone` from `tools/lib/bryce-phone.mjs`. Landscape is 852×393 CSS px at 3×
   and keeps the race clear of the rotate overlay. Use the portrait preset for upright menu captures.
6. **THE CAMERA LAGS — call `snapCam()` after `park()`/`jump()`.** The game camera
   eases toward its rig target exponentially, so after a teleport it spends a second
   or more *flying* to the car. Screenshot in that window and you get an empty
   frame, the car half out of shot, or scenery from 300 m back.
   ```js
   __apex.park(0.12);   // stationary + frozen: the deterministic-shot hook
   __apex.snapCam();    // REQUIRED for park/chase — bypasses damping
   ```
   **`node tools/shot/shot.mjs` calls `snapCam()` automatically for `park` mode**; for `orbit` /
   `eye` / `cinematic` / `trackside` it sets `dbgCam` directly (no snapCam — and
   never call snapCam after orbit; see the cameras reference). Waiting longer is not a
   fix (the ease is slow and `freeze()` can hold it). Symptom: eye-to-car distance
   in the hundreds of metres when chase should read ~5.8 m.

   If you are comparing camera BEHAVIOUR (does the rig follow the car or the
   road?), note that `park()` cannot tell them apart: it puts the car on the
   centreline with heading == tangent, exactly where every rig coincides. Yaw the
   car off the road first (steer for ~45 ticks), then `freeze()` + `snapCam()`,
   and compare the eye→target bearing against `physState().head` vs the road
   tangent (`head + probe().angle`).
7. **There are TWO camera call sites.** The live rig is solved in `render()`;
   `snapCam()`/`startRace()` go through `snapGameCam()`, and `previewCam()`
   through its own `camVantage()` call with an empty `extra`. They are meant to
   frame identically — if you add anything to the camera's inputs, wire all of
   them, or a snapped/preview shot will silently disagree with the live view.

## Backends and display

- Pinning: `apex-eval` defaults to TLX (`--backend three|webgl2|webgpu`); `flicker-gate` defaults
  to GLX (`webgl2`; pass `--backend three` for TLX). A `GLX.*()` read under
  the TLX default answers for TLX. `node tools/shot/shot.mjs` takes `--backend three|webgl2|webgpu` (default three;
  a webgl2 boot on SwiftShader costs minutes, TLX under a minute); the `apex_eval` MCP wrap takes
  `backend`, `apex_capture {mode:"track_frame"}` takes none.
- Soft present: WGX on SwiftShader needs `tools/gfx/gfx-probe.mjs` for the visible `#game`
  (soft-present blit), never a raw canvas screenshot; HeadlessChrome GLX hides `#game` (opacity 0,
  reads black) and blits onto `#game-soft` — await `awaitSoftPresent()` then capture that.
- DISPLAY: a dead local `DISPLAY=:N` (no `/tmp/.X11-unix/XN`) used to make WebGL null and hang on
  `__apex`; `launchChromium` clears it, fallback `unset DISPLAY` or `xvfb-run -a`. `garage-angles`
  boots its own static server (no `:3456` serve):
  [garage-angles.md](../../garage-parts-livery/references/garage-angles.md).

## Galleries and image budget

`apex_capture {mode:"track_survey",tracks:["monza","spa"],preset:"quick"}` writes every view into a root HTML
gallery. To combine existing surveys without recapturing:
`apex_capture {mode:"track_survey",reports:["artifacts/a/findings.json","artifacts/b/findings.json"],out:"artifacts/combined"}`;
copied image assets make that folder portable. Preserve the actual custom track ID in report metadata.
Image budget: `Read` at most 8 images, then compact; JPEG ≤ 800 px wide; more than 3 shots →
`track_survey`. Never re-`Read` an old shot; never a loop of `track_frame` (use `track_survey` /
`apex_track op survey`). A request over 32 MB kills the session and `/compact` with it.

## Custom-harness skeleton (parent-owned browser)

```js
import {launchChromium, shutdown, startStaticServer} from "./tools/lib/harness.mjs";
import {installProbeInit, screenshotPresentedCanvas, chromiumArgsForBackend} from "./tools/shot/probe-page.mjs";
const srv = await startStaticServer(process.cwd());
try {
  const browser = await launchChromium({args:chromiumArgsForBackend("webgl2")});
  for (const id of TRACKS) { // serialize; never Promise.all browser boots
    const page = await browser.newPage({viewport:{width:844,height:390}});
    try {
      await installProbeInit(page, {backend:"webgl2"}); // GLX; "three" = TLX (pins tlxForceGL), "webgpu" = WGX
      await page.goto(srv.url);
      await page.waitForFunction(() => window.__apex != null, null, {polling:100,timeout:45000});
      await page.evaluate(t => { __apex.seed(42); __apex.race(t); }, id);
      await page.waitForFunction(t => __apex.info().track === t, id, {polling:100,timeout:45000});
      await page.evaluate(() => { __apex.go(); __apex.jump(0.1,30); __apex.snapCam(); });
      await page.evaluate(() => __apex.awaitPresent());
      const capture = await screenshotPresentedCanvas(page);
      // capture.buf is the PNG Buffer; persist below artifacts/ and validate pixels.
    } finally { await page.close(); }
  }
} finally { await shutdown(); }
```

Use `screenshotPresentedCanvas()` / `screenshotGameCanvas()` for rendered output;
these route soft-present surfaces through bounded CDP capture and avoid live
canvas locator stability waits. A small file is only a warning: inspect near-black
pixel checks and renderer readiness before calling pixels valid. DOM-only
`page.screenshot()` remains appropriate with the game canvas hidden.

## Shared Playwright fixtures (`tests/helpers/fixtures.js`)

When writing specs rather than ad-hoc scripts, import from the shared fixtures
file instead of `@playwright/test` directly — it mocks Jolpica/OpenF1 API calls
(so tests run offline), injects `window.__TEST_MODE`, and provides two extras:

```js
import { test, expect } from './fixtures.js';

test('example', async ({ page, pageErrors, racePage }) => {
  // racePage: page already navigated to '/' with __apex available (saves boilerplate)
  // pageErrors: string[] of uncaught JS errors — assert .toHaveLength(0) after exercising logic
  await racePage.evaluate(() => __apex.race('monza'));
  // ...
  expect(pageErrors).toHaveLength(0);
});
```

`racePage` navigates to `/` and waits for `window.__apex` (`BOOT_MS` from the fixtures) before
handing the page to the test. `pageErrors` collects every `pageerror` event.

## Tunnel before/after (Monaco bore, GLX and TLX)

`park` is the chase rig and sits behind the car; use `eye` (`eyeAt(frac, 0, 2.5)`) inside a bore.
`cinematic`/`orbit` put the eye `--dist` out (45 m default), in the rock: only with a small `--dist`. Mid-bore fracs
come from `node tools/shot/flicker-gate.mjs --list` (`monaco-tunnel-vault`, `monaco-tunnel-top`).

```sh
node tools/shot/backend-compare.mjs monaco 0.47 eye --backends webgl2,three --out artifacts/cmp/before --label tunnel-mid
# apply the edit (commands.md §Before/after captures), then the SAME command with --out artifacts/cmp/after
```
Read each run's `tunnel-mid-manifest.json` (per-backend console errors, GLX-vs-TLX MAD), then view
`before/` and `after/` PNGs for the same backend side by side.
