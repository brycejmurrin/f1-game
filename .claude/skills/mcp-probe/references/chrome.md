# Chrome DevTools MCP recipes

**Read when:** attaching Chrome, navigating the local game, or collecting DOM, heap and CPU evidence.

**Verification:** record the exact command, the local target, and returned evidence (the deployed site → agent `deploy-research`).

**Writes/ownership:** read-only; the parent owns browser startup and serialized MCP use.

## Contents

- Chrome DevTools MCP — live 3D / __apex debugging
- pageId and frame hooks
- Census tools
- HTML5 drag-and-drop
- Cold playwright-official navigate
- Private chat attachment (recovering the private chat MCP tunnel or gateway)

## Chrome DevTools MCP — live 3D / __apex debugging

### Setup (canvas visible — you WANT the render here)

0. **pageId first (attached tools).** `mcp__chrome-devtools__list_pages` (or `new_page`) returns a `pageId`; pass it
   on EVERY attached page-scoped call (`navigate_page`, `evaluate_script`, `take_screenshot`, `take_heapsnapshot`,
   `list_console_messages`, ...): their schema requires it, so a call without one is refused. The CLIs
   (`mcp-cli.mjs`, `probe-mcp.py`, `cdmcp-cli.py`) fill it in for you. Every recipe below assumes this step.

```
# 1. serve the working tree yourself (Playwright's own server uses a random port)
node tools/serve.mjs   # background it (AGENTS.md §The loop, :3456)
```
```
mcp__chrome-devtools__navigate_page   {pageId, url: "http://127.0.0.1:3456/"}
```
Then wait for the API and position the shot with the same `__apex` hooks a scratch
script uses (`docs/DEBUG-HOOKS.md`):

```js
// mcp__chrome-devtools__evaluate_script
async () => {
  const wait = ms => new Promise(r => setTimeout(r, ms));
  for (let i=0;i<60 && !window.__apex;i++) await wait(250);
  // Prefetch baked models BEFORE race() so scenery bakedModel() emits
  if (typeof Assets !== "undefined" && Assets.loadModels) await Assets.loadModels();
  await __apex.race('portimao');   // a promise: the circuit hydrates lazily
  __apex.go();                     // false = no grid yet (race() not awaited)
  __apex.jump(0.315, 40, 0);   // arc s, speed, lateral — put the car at the feature
  __apex.snapCam();            // REQUIRED after jump()/park() — NOT after orbit/view
  await wait(400);
  return __apex.info();
}
```
```
mcp__chrome-devtools__take_screenshot   filePath: scratch/<name>.png
```

The attached isolated launch paints that shot: it does not pass the SwiftShader
WebGPU pins, so the boot stays on GLX (`requestAdapter()` null, "No available
adapters") and the circuit is on the composited canvas. `await __apex.awaitPresent()`
still fills `#game-soft` when you need the overlay's pixels. `APEX_CDT_WEBGPU=1`
is the adapter probe, not the screenshot (traps-chrome.md).

In HeadlessChrome every backend paints `#game-soft`, not `#game` (opacity 0). Await
`await __apex.awaitPresent()` (the `__apex` front door — no need to know `GLX`
is a bare global; same thing as `GLX.awaitSoftPresent()`, right whichever
backend is bound) while the loop still runs, then screenshot the overlay or a
compositor clip of its box. `locator("canvas#game").screenshot()` is the
uncomposited GPU buffer — often black even with `preserveDrawingBuffer`.

**Driving a UI screen (Garage/livery, not just camera moves):** the same
soft-present wait applies after ANY DOM interaction that changes the 3D scene,
not only `jump()`/`park()`/`orbit()`. Loop per click: `chrome_click` the
control (a `role=tab` category button can time out with "did not become
interactive" — dispatch a raw `.click()` on the matching element from
`evaluate_script` instead, see `references/traps-chrome.md`), then in one
`evaluate_script` call `await __apex.awaitPresent(8000)` — no `snapCam()`
needed, the wait alone arms the next blit — then `take_screenshot`.

Shell one-liner (auto-starts `:3456` if needed, parks to `about:blank` after):

```sh
python3 tools/mcp/cdmcp-cli.py apex-shot monza 0.97 --az -105 --el 26 --dist 110 \
  --out artifacts/baked-models/cdmcp-monza-paddock.png
```

`snapCam()` after every `jump()`/`park()` or the frame is stale — but **never**
after `orbit()`/`view()`/`eyeAt()` (clears dbgCam; traps-camera.md). Screenshots
go under `scratch/` or `artifacts/`, never the repo root (AGENTS.md).

### Background Chromium measure (logged)

```
node tools/mcp/cdmcp-bg.mjs boot --port 3462
tail -f artifacts/logs/cdmcp-measure.log
# waiter, as ONE run_in_background task (AGENTS.md rule 4):
node tools/ci/wait-for.mjs --log-matches artifacts/logs/cdmcp-measure.log '= run (passed|failed|timedout|interrupted)' --background   # lines carry a [hh:mm:ss] prefix
```

Profiles `boot` / `ui` / `full`. JSON sidecar: `artifacts/logs/cdmcp-measure.json`.
See `docs/research/CHROME-DEVTOOLS-MCP.md` § Background measure.

### When this beats a scratch script

- **"Does this visual change look right?"** — one navigate + eval + screenshot,
  no write→run→read-png loop.
- **Live `__apex` REPL** during a bug hunt — `physState()`, `cars()`, `scene()`,
  `world()` against the running game, iterating in the same page.
- **DevTools-only instruments the suite never wires up:**
  - `take_heapsnapshot` + `get_heapsnapshot_*` — leak hunting (the mesh-cache
    "frees every cached variant" question, GPU-buffer eviction).
  - `performance_start_trace` / `performance_analyze_insight` — frame-budget /
    GC-jitter profiling (overlaps playwright-probe's `references/perf-profile.md`, but live).
  - `list_console_messages` (`types:["error","warn"]`) — did the page throw.
  - `take_snapshot` — the a11y tree as cheap text (see survey-ui-matrix).
  - `lighthouse_audit` (`mode:"snapshot"`) — a11y/best-practices on the current
    screen (excludes performance; use traces for that).
  - `click` / `press_key` / `wait_for` on snapshot **uids** (`1_12`, not `1`).
    `drag` does not drive HTML5 drag-and-drop (§HTML5 drag-and-drop).

### Heap leak across N races (browser-only; tool names are `mcp__chrome-devtools__<name>`, `chrome_*` in prose)

The one home of the snapshot → compare → retaining-path procedure (skill `runtime-hunt` links here for its leak pass).
Every `filePath` is REQUIRED on `take_heapsnapshot`: an absolute `<repo>/artifacts/heap/<name>.heapsnapshot` (never `/tmp`, AGENTS.md §Critical conventions; roots per client: File writes below). Browser tools are session-only: a subagent's call is refused (`mcp-browser-guard.sh`). No `--expose-gc` in our flags, but a snapshot GCs first. One heap owner per page: detach js-debugger first (its `debugger_profile` heap is the other route).
1. `pageId` (Setup step 0), then `navigate_page` `http://127.0.0.1:3456/` (`ignoreCache:true` after any edit); do NOT run `lighthouse_audit` on this page first (axe strings fake a leak).
2. Warm-up: `evaluate_script` `await __apex.race(id); __apex.go()` once, wait ~5 s (Setup above), then `take_heapsnapshot` A.
3. Repeat `await race(<same or other id>); go()` for the suspect races (fresh wait each), `take_heapsnapshot` B, then C.
4. `compare_heapsnapshots` A vs B and B vs C: growth that repeats in BOTH deltas is the leak; one-off growth is warm-up. Pass `classIndex` from the summary for one class; `get_heapsnapshot_class_nodes` (`id`) -> `get_heapsnapshot_retaining_paths` (`nodeId`) says who holds it; `close_heapsnapshot` each file when done. (`get_heapsnapshot_retainers` and the other heap extras are unlisted by the gateway, `UNLISTED_TOOLS` in `tools/mcp/output-level-mcp.mjs`; the listed `retaining_paths` is the route.)
5. Same-track repeat vs different-track answers "cache never evicts" vs "rebuild leaks" (track-switch numbers: `docs/research/CHROME-DEVTOOLS-MCP.md`). SwiftShader + one session = a lead, not a verdict. Record: snapshot paths, per-class delta (count, MB), retaining path head, then `navigate_page about:blank` + `chrome-stop`.
Frame cost instead of memory: `performance_start_trace {reload:false, autoStop:false, filePath}` -> repro -> `performance_stop_trace` -> `performance_analyze_insight`.

### A/B two trees on two ports — the strongest evidence this setup can give

A source guard proves a renderer **asked** for something; only pixels prove it
**got** it. Two `serve` roots on two ports turn "I think this fixes it" into a
measured before/after, in one command, with the browser held constant:

```sh
# A/B line kept on python http.server: tools/serve.mjs serves only this repo tree, and this A/B needs two other roots (-d) on two ports.
# each server as its own run_in_background task (AGENTS.md rule 4), not a shell `&`:
python3 -m http.server -b 127.0.0.1 3456 -d /the/pre-fix/tree   # control
python3 -m http.server -b 127.0.0.1 3466 -d /the/fixed/tree     # patch
for P in 3456 3466; do node tools/mcp/mcp-cli.mjs probe \
  --url http://127.0.0.1:$P/index.html --backend three \
  --wait 14000 --eval scratch/my-probe.js; done
```

Measured 2026-08-17 for the transparent-cars fix (`js/render/three/tlx.js` —
canvas alpha), reading composited alpha by `drawImage`-ing `canvas#game` onto a
cleared 2d canvas and histogramming the alpha byte:

| tree | `getContextAttributes().alpha` | min alpha | px < 255 |
| --- | --- | --- | --- |
| pre-fix `?v=1300` | `true` | 0 | 329160 (**100 %**) |
| fixed `?v=1306` | `false` | 255 | 0 |

Two things make this readable rather than lucky:

- **Report the identity of what you measured, not just the number.** The probe
  returns the `game.js?v=` it found alongside the pixels, so the row cannot be
  silently the same tree twice — the failure mode of every two-port A/B.
- **A WebGL drawing buffer is cleared after compositing.** GLX now sets
  `preserveDrawingBuffer: headlessUa` AND 2D-blits onto `#game-soft` under
  HeadlessChrome. A headed player has neither. `drawImage(#game)` on a
  headed tab is usually the CLEAR, not the frame; in HeadlessChrome, `#game`
  is opacity 0 and the visible still is `#game-soft`. Know which of the two
  you are asking before you trust the histogram.

### Reproducing the post-death path on purpose (WebGPU + SwiftShader)

`--backend three --tlx-webgpu` cannot render here — it dies inside **three's own**
buffer upload, the same SwiftShader limit that WGX had to route around:

```
[gfx] TLX: shadow pass failed — createBuffer failed, size (7692) is too large
      for the implementation when mappedAtCreation == true
[gfx] TLX: present failed — Cannot read properties of null (reading 'constructor')
```

Useless for parity, but it is the only place the **post-only death path** boots
on demand — `present failed`, repeatedly, with materials that were built while
post was alive. That is the exact state behind the transparent-cars report, so
it is where to point a probe when reasoning about what reaches the canvas after
the post chain gives up. It also means the desktop WebGPU half of any TLX fix
stays source-guarded only; say so rather than implying it was run.

### File writes and roots (measured 2026-08-12)

Heap / perf / lighthouse tools validate paths against MCP **roots**. A stdio
client that never answers `roots/list` only gets `/tmp` by default; any other
path fails with `Access denied: … not within any of the configured workspace
roots`. Per client:

- `cdmcp-cli.py` / `cdmcp-measure.py`: answer `roots/list` with the repo root, so
  `<repo>/artifacts/...` works.
- `probe-mcp.py`: no `roots/list` handler, so it cannot write repo paths: do not
  use it for file-writing tools.
- The session-attached `mcp__chrome-devtools__*` client: untested. Try
  `<repo>/artifacts/heap/...` first.

On `Access denied`, switch to a client that answers `roots/list` (`cdmcp-cli.py`);
never fall back to `/tmp` (AGENTS.md §Critical conventions).

Full recipes + measured LCP/heap/a11y numbers:
`docs/research/CHROME-DEVTOOLS-MCP.md`.

### When NOT to use it

Regression coverage, anything that must assert-and-gate, the full spec batch, or
anything in CI. It is one stateful browser driven by the model — no assertion
framework, no parallelism, no reporter. That is the PR's CI: groups for a change
from `node tools/ci/pick-tests.mjs`, the PR's own CI runs the browser shard
(no local spec runs, AGENTS.md rule 5; a whole group, `remote-group.mjs`, is Bryce's opt-in).

---

## pageId and frame hooks

The pinned chrome-devtools-mcp routes by page: every page-scoped tool takes a `pageId` (Setup step 0).

Frame stutter, before a trace: `__apex.perf({on:true,reset:true})`, play, then `__apex.perf()` (per-subsystem
p50/p95/p99 spans and LoAF), `__apex.frametimeBench("reset"|"snapshot")` and `__apex.renderScale().frameTimes`
(`docs/DEBUG-HOOKS.md`). `world()` holds no frame-time data.

## Census tools

Tools measured before/after for phone memory, heap growth, CPU-side
copies and GPU budgets: `tools/perf/vm-leak-census.mjs`, `tools/gfx/mem-census.mjs`
(track-switch heap compare; CDP counters via the `tools/perf/runtime-memory.mjs` library),
`tools/perf/mesh-census.mjs`, `tools/perf/garage-census.mjs` (flags: `--help` or file
header); `tools/perf/profile.mjs` / `query.mjs` for game-loop CPU; frame stutter: §pageId and frame hooks above. Record
track and backend (`__apex.diag().env.backend`) with every number, cite MB
deltas in the PR, and request `gpu-census.yml` on `macos-latest` for a real
GPU (push an edit of `.github/gpu-census-request.json`; a worker cannot dispatch it:
skill `renderer-debug` `references/phone-reports.md` §Requesting the census) — SwiftShader here is not player evidence.

## HTML5 drag-and-drop

chrome-devtools `drag` (`from_uid`, `to_uid`) returns success and delivers pointer
and mouse events only (`pointerdown`, `mousedown`, then `mouseup` on the target).
On the pinned server `chrome-devtools-mcp@1.11.0`
(`tools/mcp/chrome-devtools-mcp.sh`) it fires no HTML5 `dragstart`, `dragenter`,
or `drop`. HTML5 drag-and-drop needs Playwright `browser_drag`, or `DragEvent`s
dispatched through `evaluate_script`.

The game has no HTML5 drag-and-drop. `js/` has no `dragstart`, `ondrop`, or
`drop` listeners (`git grep -nE 'dragstart|ondrop|addEventListener\(.drop' js/`
is empty), so no game screen depends on `drag`.

## Cold playwright-official navigate

A first cold `browser_navigate` through playwright-official can throw
`TypeError: Cannot read properties of undefined (reading 'url')`. Retry that
call once. The same URL then navigates, and later navigations in the session do
not throw it. Recorded on one cold npx start (#8553) against the pin
`@playwright/mcp@0.0.79` (`tools/mcp/playwright-mcp.sh`).

## Private chat attachment (recovering the private chat MCP tunnel or gateway)

For existing-tunnel startup/recovery, namespaced gateway contracts and environment
checks, follow [free design tooling](../../../../docs/DESIGN-TOOLS.md). Local readiness
and live native chat verification are separate. Keep existing app identities,
credential references, and the configured upstream catalog.
