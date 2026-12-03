# Runtime hunt A: race entry and restarts, 2026-12-02

Kind: measurement · Re-measure-by: 2027-02-28

Summary: On deploy tip `6c07971e5dc9f22eabaf1ee1868f50f2a801da9c` a phone-viewport TLX/WebGPU page showed no restart leak. Two clean RACE AGAIN clicks reached the countdown in 139 ms with `maxBlockMs` 0. Heap stayed 139–140 MB and `texCensus` stayed 84.2–84.3 MB / 51 textures across those samples, and `window` listeners stayed 192 for the whole session. Menu → race still spends its time in `loadTrack` and `programWarm` (a 268–374 ms long task). That is the same first-use pipeline compile already recorded in `docs/notes/HITCH-MEM-LOAD-2026-11-18.md` and `docs/notes/RUNTIME-HUNT-PERF-2026-11-24.md`. No new defect cleared the leak bar.

The tree executed is that git tip, served at `http://127.0.0.1:3456/` after `git checkout` of `origin/claude/f1-game-project-26h3ng`. `https://brycejmurrin.github.io/f1-game/version.json` at the same time was `{ "build": 32341 }` and does not carry a sha. This container has no real GPU: frame times are relative. `diag().env.backendState` reported `api: webgpu`, `softAdapter: false`, `softwareGL: false`, `mobileTier: true`, `headless: false`, viewport 852×393 @3×.

## Method

- Pass 1, js-debugger on `apex_debug_chrome` (`phone-landscape`, WebGPU). `__apex.race(id)`, `#pm-restart` / `#pm-quit` after `GameStore.store.set("pauseConfirm", "off")`. With confirm left ON, a script `click()` is swallowed (`js/ui/pause-opts.js:265-269`), so the first loop's "restarts" never left the original entry.
- `__apex.inspector(false)` before the numbers below. On `127.0.0.1` the three.js inspector defaults ON (`js/perf/three-inspector.js:30-39`) and is OFF on the deployed site and under `navigator.webdriver`. A 188 s CPU profile taken while it was ON spent 33.3% in `vendor/three-0.187.0/addons/inspector/tabs/Console.js` `addMessage` and 31.8% in `CanvasCssSize.read` (`js/render/shared/canvas-css-size.js:30`), called every frame from `tlx.js` `begin` → `resizeNow` (`js/render/three/tlx.js:6175`). The same `read` was 0.8% of an 8.4 s profile after the inspector was turned off. Not a shipped-site defect. A localhost hunt that leaves it on will rank the inspector.
- Pass 2 (chrome-devtools heap compare) was not run. Heap and `texCensus` did not climb across restart samples, so there was no grown retainer to chase.
- Tracks: monaco (street) and monza (big). One page, not a fresh document per cold start.

## Numbers

### Menu → race (`await __apex.race(id)`, inspector off)

| track | ms to count | loadTrack | programWarm | warmCarAssets | maxBlockMs | worst long task |
| --- | --- | --- | --- | --- | --- | --- |
| monaco | 1,477 | 878 | 107 | (under 30) | 374 | 374 |
| monza | 903 | 668 | 150 | (under 30) | 52 | 52 |
| monaco (CPU profile) | 2,198 | 1,125 | 447 | 446 | 268 | 268 |

The profiled monaco hitch window (348 ms) topped at `(program)` native, not a JS function. Inclusive time in that 8.4 s capture sat on `buildPaced` / `buildSteps` (`js/track/tracks.js:470`) and `getCarDecalTexture` → `createTexture` (`js/car/car-draw.js:863`, `js/render/three/tlx.js:5438`). Heap read 146 MB on the menu and 255 MB in that countdown, then later samples were back at 139–140 MB. The spike is not retained.

The first monaco entry, taken before the inspector was turned off, was 1,928 ms with `programWarm` 677 and `maxBlockMs` 150. Treat that profile as inspector-contaminated.

### RACE AGAIN (`#pm-restart`, confirm off)

Two clicks that actually reached `state === "count"` with a new entry window:

| run | ms | windowMs | maxBlockMs | heap MB | texCensus |
| --- | --- | --- | --- | --- | --- |
| 1 | 139 | 109 | 0 | 153 | 83.7 MB / 51 |
| 2 | 139 | 110 | 0 | 140 | 84.2 MB / 51 |

Other restart clicks in the same scripts were sampled while the wait still matched the previous `race` state, or they sat out a 6 s wait. They are not timings. Across the clean samples and the menu after quit, heap stayed 139–140 MB on the second series. `texCensus` went 51 textures in race to 48 on the menu (84.2 MB), a drop, not growth.

### Listeners

`debugger_listeners` on `window`: 192 at the first countdown and 192 at the end, same `byType` counts (`resize` 26, `keydown` 16, `pointerup` 20, …). `document`: 65 during the first countdown, 55 later. No per-restart climb.

### Quit vs `RaceEntryProfile.armed()`

Quit from a live race: `armed()` false, `readbackCover()` false (`js/game.js:9429` → `quitToMenu`). Quit in the same turn as `__apex.race("monaco")`: still `menu`, `armed()` false. The code path that skips `end()` is only the outcome handler's `if (!owns()) return` (`js/perf/race-entry-profile.js:424-425`), which needs `sessionEntry.cancel()` before `prepare()` sets the owner. That window was not hit.

## Findings (ranked)

No new row. A leak row needs monotone growth over at least three iterations, a retainer, and an add without a remove. None of those three showed up.

| # | Repro | file:line | What the run showed | Player impact | Verdict |
| --- | --- | --- | --- | --- | --- |
| — | `#pm-restart` ×2, confirm off, monaco | `js/game.js:9428` | 139 ms to count, `maxBlockMs` 0, heap and texCensus flat | RACE AGAIN is not the hitch | reconfirmed clean |
| — | `debugger_listeners` at first count and at the end | `window` / `document` | 192 window listeners, unchanged `byType` | no listener leak on this page | reconfirmed clean |
| — | `await __apex.race` from the menu, CPU profile | `js/render/three/tlx.js:3733` `runProgramWarmStages`; `js/game.js:1989` `loadTrack` | 268–374 ms long task; hitch top `(program)` | same pipeline-compile entry cost as the Nov 18 / Nov 24 hunts | known, not re-filed |
| — | 188 s CPU profile with the dev inspector on, then 8.4 s with it off | `js/perf/three-inspector.js:33-39` | 33% `Console.addMessage` and 32% `CanvasCssSize.read` while ON; `read` 0.8% while OFF | deployed site keeps the inspector off | measurement hazard, not a shipped defect |

Not ranked after a code trace (no matching runtime growth, or already owned):

- `Particles.clear` is only `startRaceBody` (`js/game.js:2666`) and `quitToMenu` (`js/game.js:4440`). `endRace` calls `Particles.rainShow(false)` (`js/game.js:2935`) and the results path returns without redrawing when the results camera is idle (`js/game.js:7346`). Smoke life is about 0.55–1.0 s (`js/fx/particles.js:183`). Not a restart leak.
- `memLedger.release` is still unwired in `js/`. That drain is open issue #7875. `texCensus` did not climb here.
- `FlybySeq.solve` from `countdownCamera` (`js/race/start-lights.js:113-118`) recomputes a cached plan (`js/camera/flyby-seq.js:1127`). No per-frame hitch was attributed to it.
- `FrameLights.release` is not called from `quitToMenu` (`js/lighting/frame-lights.js:687`, caller `js/game.js:2024`). Counts above did not grow, so this stays a cache, not a demonstrated leak.
- Nov 24 rows (garage exterior rebuild, unsliced `scenery()`, entry exterior prewarm, `drainDeferredCarWarm` #8210, mesh-pool re-mint, clipped `recordLongTasks`) and the fixed drive-out / flyby budgets are not repeated.

## Hand-off

Real GPU and the phone are the orchestrator's. This box cannot say what `programWarm` costs on Metal.

1. `gpu-census.yml` on `macos-latest`, one dispatch per track. Inputs: `track=monaco` then `track=monza`, `images=macos-latest`, `entry=menu`, `mem_cycles=5`, `relaunch=true`. Read `programWarm` / `maxBlockMs` on the cold and warm game-checks, and `game-memcycles-*.json` for RACE > QUIT buffer growth. `entry=api` is what this note measured.
2. Phone (bridge), cold page, then a second run without reload. `raceEntryStages` and `raceEntryProfile` after a menu entry, and heap / `texCensus` if the bridge returns them (heap reads 0 on iOS; the stage table does not):

```
{"cmd":"batch","args":{"steps":[{"cmd":"nav","args":{"flow":"tt","track":"monaco","weather":"dry","tod":"day","entry":"setup"}},{"cmd":"call","args":{"method":"raceEntryStages"}},{"cmd":"call","args":{"method":"raceEntryProfile"}}]}}
```

Tools used: lsp 145 · grep 70 · read 116 · subagents 10
