# Runtime hunt, mode A: picker track switches (2026-12-02)

Kind: measurement. Slice: load each circuit in turn (menu picker), texture and geometry lifetime. Not race restarts (#8335 owns that).

Tree run: `a5a27ba0cf4625cabe6f68a56f191f9c4ab668d0` (deploy branch HEAD). `version.json` build `1695` has no sha. Live Pages was not read (this container does not reach github.io).

Same slice as open issue **#7464**. This note does not re-file that issue's "no per-switch leak on the software box" row. It re-measures the **picker** path (TIME TRIAL → circuit row, no RACE start) and adds one ledger defect the earlier TT runs did not name.

## What was run

One debug Chromium, iPhone 15 landscape 852×393, TLX with WebGPU requested, headless game at `http://127.0.0.1:3456/`. Pass 1 only (js-debugger attached). No chrome-devtools heap snapshot (pass 2): `debugger_instances` forces a GC, and `performance.memory` after that GC is the heap number below.

Route: title already held a finished Bahrain flyby. Clicked `#mb-tt`, then `#select .track-row` for Monaco, Spa, Bahrain, Monaco, Bahrain. Each wait was `menuPrep().world && !building && done` except the hitch window, which ended with Monaco's world up and `done` still false.

| visit | circuit | heap MB after GC | tex count | tex MB | three total MB | home geos | home geo MB | home ledger live / stale | home gen |
|---|---|---|---|---|---|---|---|---|---|
| 1 | bahrain (boot) | 98 | 50 | 57.0 | 47.9 | 221 | 17.8 | 221 / 0 | (not read) |
| 2 | monaco | 101 | 48 | 57.1 | 45.8 | 353 | 37.5 | 353 / 345 | 3 |
| 3 | spa | 123 | 48 | 52.5 | 41.2 | 391 | 36.7 | 391 / 383 | 4 |
| 4 | bahrain | 108 | 50 | 57.0 | 45.7 | 368 | 35.0 | 368 / 359 | 5 |
| 5 | monaco, then bahrain | 108 | 50 | 57.0 | 45.7 | 368 | 35.0 | 368 / 359 | 7 |

Window listeners: 191 before any switch and 191 after visit 5 (same `byType` counts). Dirty heap during the Monaco build read 302 MB and fell to 101 MB after the forced GC.

rAF hitch capture across the Monaco click: 30 s, threshold 40 ms, 1801 frames, **0** gaps. The paced build finished inside that window. Software GL; not a phone frame-time.

Visit 4 and visit 5 match on every byte count. The step from visit 1 to visit 4 (heap 98→108, home geo 17.8→35 MB, geos 221→368) does not repeat. That is the already-known one-time steady state (chunked copies / first revisit), the class in `docs/notes/TRACK-SWITCH-LEAKS-2026-10-02.md` and `docs/notes/TRACK-SWITCH-METAL-2026-10-17.md`. Not a new row.

## Ranked

| # | What / where | Mechanism | Player impact | Fix sketch | Test | Risk | Collides |
|---|---|---|---|---|---|---|---|
| 1 | `js/game.js:2192` `menuFinish` calls `TLXShaders.memScope.set("home")` after `loadTrackStepped` (`js/game.js:2278`). `set` bumps the generation every call (`js/render/three/tlx-mem.js:92`). Geometries are owned at the ambient generation (`js/render/three/tlx.js:4710-4712`). The picker build never calls `set` (`loadTrack` at `js/game.js:1990` sets `"circuit"`; `loadTrackStepped` does not). | Trigger: each finished picker switch. Effect: home gen climbed 3→4→5→7 and `stale = live − 8` or `live − 9` every time, while geo bytes and texture counts plateaued (visit 4 = visit 5). The stale set is the world on screen, stamped before `set("home")`. `memLedger.release` has no caller outside `tlx-mem.js` (`lsp_references memLedger` = 5, all in that file), so nothing frees them today. | No extra map made this box slower or larger: heap 108 MB both Bahrain revisits, textures 50 / 57 MB, listeners 191. Payoff: `#7875`'s stale bit would mean "previous world still alive" on the path in #7464. A later `release(home, {staleOnly:true})` would dispose the world the player is looking at. | Open the home generation immediately before `Tracks.buildPaced` / worker replay on the menu path, and do not bump it again in `menuFinish`. | Node test: own a geometry, call `set("home")`, own another; census stale is only the first. Menu-order test: the geometry `loadTrackStepped` uploaded is the current home generation after `menuFinish`. | A `staleOnly` release wired before this order change deletes the visible circuit. | Open issue **#7875** (TLX resource scopes, claimed). No open PR titled `memScope` / `menuFinish` / `tlx-mem`. |

## Checked, not ranked

- `dropTrackWorld` (`js/game.js:1905`) does not call `FrameLights.release`. `_loadTrackBody` does (`js/game.js:2024`) on the success path. Comment at `js/lighting/frame-lights.js:680-684`: the strong hold is the lamp source array, and the track is only a `WeakRef`. Success-path heap plateaued, so this is not a surviving leak. An aborted stepped load (return before `_loadTrackBody`) was not run.
- `Assets._models` is one entry per manifest model id (28), not per visit. `js/assets/pack-index.mjs` holds no GPU cache. `js/workers/bitmap-decode-*.js` keeps no circuit map.
- `ensureCircuit` / `fetchScenery` call `loadBackendScripts` without `strict: true` (`js/core/lazy-bundles.js:232`, `:297`; skip only when `strict && evaluated.has`, `js/core/script-loader.js:283-284`). Happy-path switches did not show a second eval. Failure-path only.
- `Tracks.free` (`js/track/tracks.js:490-503`) frees the GPU meshes it uploaded. CPU `pos`/`idx` stay on the live track by `dropRibbonCpuIfReady` (`js/track/tracks.js:826-838`). That is the deferred #1647 mirror, not a second world: Bahrain's second and third visits hold the same 35 MB.
- Late slice reports, read against this run and not ranked. `BAY_CACHE` stops at 48 (`js/track/scenery/pits.js:18-22`). `previewCL` drops past two shells (`js/track/tracks.js:41`). The build worker's scenery-script set is the struck row in `docs/notes/RUNTIME-HUNT-CIRCUIT-SWITCH-2026-11-27.md`. `TrackScenery` / `TrackDefs` staying resident is that same struck row (eviction freed 0.2 MB). Spa and Silverstone scenery are plain functions (`js/circuits/scenery/spa.js:7`, `silverstone.js:7`); `build-props.js:2293-2297` already runs those inline and names the closure as perf hunt 7's biggest single step. Monaco, which does yield, had 0 rAF gaps at 40 ms. `prepareChunks` drains its generator in one loop (`js/render/three/tlx-chunked.js:538-542`). Driving-line streams only grow (`js/render/three/tlx.js:3135-3147`). None of these climbed on the Bahrain revisit.

## Hand-off

Still owed, same as #7464: a phone series and a Metal heap snapshot. This box cannot see jetsam or heat. Picker add-on for that run, after each circuit row settles (`menuPrep.done`) and a GC: `texCensus().ledger.home` (`live`, `stale`) and `byScope.home.geoBytes`. Rising `geoBytes` on a like-for-like revisit is a leak. `stale ≈ live` with flat `geoBytes` is row 1, not growth.

`gpu-census.yml`: not dispatched (orchestrator act). Useful inputs if someone runs it: `track` bahrain, `entry` menu, several circuits. It runs one circuit today, so it does not replace the phone series.

## Tools used: lsp 15 · grep 7 · read 20 · subagents 9

Subagents (composer-2.5, read-only), all nine back: prior-art, `js/assets` pack-index, `js/core/lazy-bundles.js`, `js/render/shared/assets.js`, `js/workers`, `js/game.js` `dropTrackWorld`, `js/track`, `js/render`, `js/circuits`. The three late reports are the bullet above. Their self-reported lsp/grep/read lines are not added into the counts above.
