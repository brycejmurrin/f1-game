# MCP probe traps — chrome

Load from traps.md when debugging this class of failure.

## Contents
- Measured cost: never render in the MCP browser while Playwright is running
- Black 3D scene: SwiftShader WebGPU pins (measured 2026-12-17)
- Garage tab clicks and the black-canvas trap combine (measured 2026-09-15)

## Measured cost: never render in the MCP browser while Playwright is running

A live game page in the MCP browser holds ~20% CPU (survey-ui-matrix measured
21.7%). On this 4-core box that is enough to starve a concurrently-running
Playwright render and produce **false failures**, not just timeouts. Measured
2026-08-12: rendering one Portimão frame here while `test:gfx` ran turned two
passing specs red — a 120 s timeout AND an assertion miss (`dynamic player shadow`
read a stale-frame transform, delta 694 vs `< 5`). Both passed clean solo. So:

- **Check `node tools/ci/test-bg.mjs --status` before you render here.** If a group
  is running, wait for its `= run` line — a red it produced beside your page is suspect.
- **Park to `about:blank` (`navigate_page`) the moment you're done**, so the warm
  page doesn't tax the next Playwright run.
- **"The moment you're done" is a promise you WILL break once you get absorbed in
  something else — make parking a precondition of starting a Playwright run, not
  a thing you remember to do first.** MEASURED 2026-08-13: after a multi-shot MCP
  session proving out a shadow-acne fix, the very last verification screenshot's
  `navigate_page(about:blank)` call got skipped — attention had moved to writing
  up the finding — and the live game page sat there actively rendering (frozen
  car, but the render loop keeps running) through a `test-bg.mjs gfx`
  launch. Load average climbed to 8–12 (guidance: < 3) and produced a real
  `page.screenshot: Timeout 60000ms exceeded` failure plus several more in the
  second group — a genuine false failure that took a `ps -eo pid,etimes,args`
  audit to trace back to 4+ lingering Chromium renderer processes from the MCP
  session, not to orphans from a killed run (the first, wrong hypothesis — those
  look identical in `pgrep -cf pw-browsers` and only `ps` with full args
  distinguishes `chrome-devtools-mcp`'s own tree from Playwright's). **Before
  every `test-bg.mjs` invocation, `navigate_page(about:blank)` unconditionally**
  — even (especially) when you're confident you already parked. It's one call;
  the cost of skipping it once is a full contaminated test run.
- **Parking can leave a busy GPU process — close the owned browser before tests.**
  The bullet above reads as though `about:blank` ends the problem. It does not.
  MEASURED 2026-08-14: after a mobile-emulation session, `navigate_page` to
  `about:blank` returned success and the page WAS blank, yet the MCP browser's
  GPU process still held **174% CPU** five minutes later, and a `test:gfx`
  launched on top of it inherited that load. (A plausible contributor: CPU
  throttling / device-metrics overrides set via `emulate` survive the
  navigation — the emulation banner is re-printed on every subsequent call —
  so the compositor keeps working even with nothing to draw.) Preserve this
  diagnostic, but do not infer ownership from process age. Before starting a
  test run, park, shut down through the controller that launched the browser,
  then inspect:

  ```sh
  ps -eo pid,ppid,pcpu,args --sort=-pcpu | head
  ```

  Use `chrome-stop` for a daemon launched with `chrome-start`; for an owned
  foreground daemon, use its terminal's Ctrl-C and confirm DOWN (see
  [offline preflight](offline.md)). With attached host tools, close the owned
  page/browser through that host. Escalate surviving processes only after
  matching recorded launch identity and parent/profile details; age alone
  never establishes ownership. If identity is uncertain, report the blocker.
  Never start a test group to distinguish young and old processes, kill every
  Chrome matching a name/age, or PID-kill a test-bg run. `AGENTS.md` rules 6–7
  govern stopping and reaping. Per-process CPU is useful evidence even when
  load average looks healthy; cleanup must finish before the next test run.
- A screenshot returned with the left ~400 px solid black = the WebGL canvas, not
  the MCP. HeadlessChrome GLX hides `#game` (opacity 0) and blits onto
  `#game-soft` — a `#game` locator shot is that black gap. Await
  `GLX.awaitSoftPresent()` then capture `#game-soft` (or a compositor clip of
  its box). For UI (not 3D) work, `headless(true)` + hide `#game` first — that's
  survey-ui-matrix's department.

---

## Black 3D scene: SwiftShader WebGPU pins (measured 2026-12-17)

Issue #13144. The isolated chrome-devtools launch (`chrome-devtools-mcp.sh run`,
the attached MCP) passed `tools/lib/webgpu-chrome-args.cjs`: `--enable-unsafe-webgpu`,
`--enable-features=Vulkan`, `--use-vulkan=swiftshader`, `--use-webgpu-adapter=swiftshader`.
On this container (Chrome 153) that makes `requestAdapter()` return
`google/swiftshader`. The unset backend then boots TLX WebGPU. The HUD and the
minimap draw, `__apex.renderRate().drawn` climbs, and `#game-soft` stays pixel
mean 0: `await __apex.awaitPresent()` times out. `take_screenshot` is a black
3D scene.

The same Suzuka race with those pins omitted (the playwright-official launch:
`--headless`, `--no-sandbox`, no WebGPU adapter flags) logs "No available
adapters", binds `webgl2`, and `awaitPresent` blits the circuit onto
`#game-soft` (pixel mean ~76). A CDP screenshot of that page shows the cars
and the grandstands.

The default isolated launch now matches that paint path. Set `APEX_CDT_WEBGPU=1`
when the probe needs the adapter (validation, not pixels). `node tools/mcp/mcp-cli.mjs
probe --backend webgpu` and `--tlx-webgpu` set it. Pixels for a WebGPU backend
stay on `node tools/gfx/gfx-probe.mjs`, not this screenshot launch.

---

## Garage tab clicks and the black-canvas trap combine (measured 2026-09-15)

Driving the GARAGE screen (`#carsetup`) with `chrome_click` on a category tab
(`role=tab`, e.g. LIVERY) — or a livery swatch button — hit two issues back to
back, both reproduced twice in the same session:

- **`click()` on a `role=tab` control timed out** ("did not become interactive
  within the configured timeout") even though `take_snapshot` showed it as
  `selectable`, not disabled, and not obscured (`#game-soft`'s computed style
  is `pointer-events: none`, so it isn't the overlay eating the click). Root
  cause not isolated — worked around by dispatching a real DOM click instead:
  find the element by its visible text and call `.click()` on it from
  `evaluate_script`, e.g. `Array.from(document.querySelectorAll('*')).find(e
  => [...e.childNodes].some(n => n.nodeType===3 &&
  n.textContent.trim()==='LIVERY'))`, then walk `.parentElement` up to the
  nearest `BUTTON` before clicking. Immediate and reliable both times; try the
  MCP `click` tool first, fall back to this rather than retrying it.
- **Every UI-driven scene change (a livery swap, not just `jump()`/`park()`)
  needs its own present-wait** before the next screenshot, same as the
  black-canvas trap above — the frame on `#game-soft` is one blit behind the
  DOM state until you await a new generation. Confirmed **you do not need
  `snapCam()`/`invalidateSoftPresent()` first**: calling
  `await __apex.awaitPresent(8000)` (added 2026-09-15 as the `__apex` front
  door for what was `GLX.awaitSoftPresent()` — same wait, right whichever
  backend is bound, no need to know `GLX` is a bare global) on its own is
  enough to arm the wait (`softBlit()`'s guard is
  `_softPresentWaiters.length || _softCaptureDue`, and the underlying
  `awaitSoftPresent()` itself pushes a waiter) — `gen` advanced by exactly one
  on every click-then-await round-trip in this session, with no camera helper
  called in between. Loop per interaction: click (DOM-dispatch if
  `chrome_click` times out) → `await __apex.awaitPresent(8000)` in one
  `evaluate_script` call → `take_screenshot`.
