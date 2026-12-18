# Runtime hunt PERF: race to menu still plateaus, 2026-12-18

Kind: measurement · Re-measure-by: 2027-02-16

Summary: Re-measure of Mode A (perf / leak) on tip `03d0825dd1` (`origin/claude/f1-game-project-26h3ng`). Phone-landscape Chromium, SwiftShader, TLX forced to WebGL2 (`apex26.gfxBackend=three`, `apex26.tlxForceGL=1`), viewport 852×393×3. Five Monaco race → pause → quit cycles, then Monaco ↔ Spa switches. GPU-handle, listener, timer, texture, mesh-pool and JS-heap counts plateau after the first race. Nothing new met the leak bar (monotone growth over ≥3 iterations of the same loop, a retainer path, and a file:line that adds without a remove). No ranked row. This does not re-open #7464 or the 2026-11-24 open rows.

## Method

Prior art: `prior-art-scout` (local ledger and hunt notes) plus open `tracking` + `source:hunt` issues. Do-not-re-report list is below. `apex-chrome-devtools` failed tool discovery, so the heap-snapshot compare did not run. Substitute on the same page: `debugger_profile` heap sampling (counts collected objects too).

Browser occupancy was clear (`apex_status`) before `node tools/mcp/debug-chrome.mjs start --headless-game --device phone-landscape`. The phone UA booted GLX (`lifecycle.api` `webgl2`, `tlxMem` unsupported). One reload with the TLX WebGL2 pins above, `?three-devtools=1`, then `__apex.headless(false)` before entry timings. js-debugger attached to the single page. Detached (`cleanupErrors: []`) and `debug-chrome.mjs stop` (`running: false`) before this note.

1. `node tools/perf/vm-leak-census.mjs --circuits monaco,spa --cycles 5 --steps 240` → `artifacts/perf/vm-leak-census.json` (browser-free).
2. Pass 1, js-debugger: `__apex.race(id)`, `go`, `headless(true)`, `step`, pause `#pausebtn`, `#pm-quit` twice, read `tlxMem`, `GLX.__tlx.memState`, `texCensus`, `frametimeBench('snapshot')`, `TLXShaders.memLedger.census()`, `debugger_listeners` on `window` and `document`.
3. CPU profile around a Monaco → Spa switch (`debugger_profile` `kind:cpu`). Heap sample around one Monaco race → quit (`kind:heap`).

Not run: three fresh-page cold starts; a restart-in-race loop separate from quit-to-menu; `take_heapsnapshot` / `compare_heapsnapshots` / retaining paths; real-GPU `gpu-census`; iPhone.

## What was already known (not re-filed)

- #7464 and `docs/notes/RUNTIME-HUNT-CIRCUIT-SWITCH-2026-11-27.md`: no leak across circuit switches on this box; the iPhone "slower each map" reading is still owed.
- `docs/archive/notes/RUNTIME-HUNT-PERF-2026-11-24.md`, still open there: garage exterior rebuild (`js/garage/setup-camera.js`), unsliced `scenery()` step, `startRace` garage prewarm, `drainDeferredCarWarm`, mesh-pool prune idle 600s (`js/render/three/tlx.js` `PRUNE_IDLE_MS`), `recordLongTasks` clipping `maxBlockMs`.
- #13054 R3–R5 (cockpit rebuild, exhaust colour array, `BoundedCache` stamp) and #13034 hud width writes. Those are static hunts, not this loop.
- `docs/notes/PERF-FINDINGS.md`: frame milliseconds and `profile-gameloop … render` lie on SwiftShader; count work instead. The ~30 MB/min TLX `mrt()` leak is fixed.

## Numbers

VM census, exact counts, cycles 3–5 match cycle 2. Verdict `clean`.

| phase | meshes | textures | batches | listeners (doc/win/el) | intervals | timers |
|---|---|---|---|---|---|---|
| boot | 44 | 23 | 14 | 642 (51/179/412) | 1 | 21 |
| monaco race, c2–c5 | 44 | 23 | 14 | 642 | 1 | 5–6 |
| monaco menu, c3–c5 | 44 | 23 | 14 | 642 | 1 | 3–4 |
| spa race, c2–c5 | 44 | 23 | 27 | 642 | 1 | 5–6 |
| spa menu, c2–c5 | 44 | 23 | 27 | 642 | 1 | 3 |

Browser, TLX WebGL2, menu after each Monaco quit (settle = two presents with `dropLater.now === 0`). Cycle 1's settle timed out (`presents` stuck at 10); cycles 3–5 are the plateau.

| menu cycle | heap MB | tex MB / n | pool | rObj | rGeo | geoLive | race tex MB / n |
|---|---|---|---|---|---|---|---|
| 2 | 160.8 | 76.5 / 45 | 614 | 799 | 296 | 455 | 6.75 / 14 |
| 3 | 134.5 | 74.6 / 45 | 614 | 801 | 293 | 442 | 6.75 / 14 |
| 4 | 137.4 | 74.6 / 45 | 615 | 802 | 293 | 442 | 6.75 / 14 |
| 5 | 139.4 | 74.3 / 45 | 611 | 798 | 289 | 442 | 6.75 / 14 |

`poolNew` climbed ~45–55 per Monaco cycle and `poolPruned` stayed 0. Live `pool` did not. `dropLater.held` is a cumulative counter (`tlx-debug.js`); `dropLater.now` was 0 after settle.

Listeners: `window` 196 at the TLX menu, 199 after the first quit, still 199 after five Monaco cycles. `document` 60 → 59. `AudioNode` and `AudioBuffer` 0. `#game-soft` is created by the soft blit and was absent at the menu readings; the canvas in `index.html` is `#game`.

Track switch, `__apex.race` wall time and the `loadTrack` leg:

| visit | entry ms | loadTrack ms | maxBlockMs | menu heap MB |
|---|---|---|---|---|
| Monaco first | 3065 | 1436.6 | 215 | 168.8 |
| Monaco again, same resident world | 648, later 532 | 8.5 on the profiled one | 63–70 | 126.7 after GC |
| Spa first | 1683 | 1099.4 | 185 | 270.9 (no GC yet) |
| Spa again, world still resident | 127 | 0.9 | 295 | 274.1 |
| Monaco after Spa | 3206 | 2825.6 | 339 | 202.8 |
| Spa after Monaco (profiled) | 2765 | 2189.5 | 188 | — |

The ~2× wall time on a rebuild is not filed. The CPU profile of the Spa rebuild (`debugger_profile` cpu, 12059 ms window, 19201 samples) put 84% in `(idle)` and 747 ms inclusive on `buildPaced` (`js/track/core/build-run.js:40`), which yields to `requestAnimationFrame` between slices. On SwiftShader those yields dominate wall time. Same-circuit re-entry while the world is still up is 127–648 ms, inside the 2026-11-24 warm band (211–902 ms).

`memLedger.census()` at the menu matches the in-race `race` row (quit does not drop it; the menu keeps the last circuit). `stale` stepped 171 → 251 on one Spa build and then held across the next Monaco build. It is not monotone over three iterations. `set()` bumps the scope generation (`js/render/three/tlx-mem.js:95`), so a reused mesh reads stale without a new allocation. Heap after a later Monaco quit plus GC was 124.0 MB, in line with the post-GC 126.7 MB menu, not a climb.

Heap sample during one Monaco race → quit (3655 samples, 135842 kb attributed, collected objects included): top sites are car build (`smooth` `js/car/car-shade.js:824`, `getAeroFlapSet` `js/car/car-mesh.js:799`, `weld` `js/car/car-geometry.js:368`) and the garage prebuild (`framingHull` `js/garage/scene.js:1542` from `prebuild` `js/garage/setup-camera.js:1710`). Those are the 2026-11-24 open rows, not a new retainer.

## Findings (ranked)

Ranked by player impact: crash/black > freeze/hitch > leak growth > log noise. Only finding-verifier CONFIRMED rows rank. No row met the leak bar, and no defect claim was sent to `finding-verifier`.

| # | Repro (exact calls) | file:line | Mechanism (trigger → effect) | Player impact | Fix sketch | Test that would catch it |
|---|---|---|---|---|---|---|

## Needs the browser (not settled)

- Retaining paths for the `race` ledger at the menu. `apex-chrome-devtools` returned `namespaceStatus: error` ("failed during live tool discovery"), so `take_heapsnapshot` → `compare_heapsnapshots` → `get_heapsnapshot_retaining_paths` did not run. In-page counts did not grow across five Monaco quits or the Spa switches, which is why this is not ranked.
- Real-GPU frame time and the iPhone "slower each map" report. Unchanged from #7464. Not re-filed.

## Hand-off

```handoff
note: docs/notes/RUNTIME-HUNT-PERF-2026-12-18.md
sha: 03d0825dd1a5991ad1fd68fdcbcf71356a69ed49
branch: cursor/runtime-hunt-perf-80c5
gpu-census: not requested — no new leak row. Phone "slower each map" stays on #7464.
apex-cmd: {"cmd":"frames","args":{"seconds":20}}
tracking-issue: (filed with this note; source:hunt area:perf)
passes-skipped: chrome-devtools heap compare (MCP discovery error); 3 fresh-page cold starts; restart-in-race loop
```
