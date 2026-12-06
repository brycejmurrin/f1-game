# iPhone 14 WebGPU menu first frames (#8841)

Kind: measurement · Re-measure-by: 2027-03-01 (after an iPhone Device Farm rerun with menuPrepReady + 3 s settle)

Investigation at deploy tip `f43a145280b613e3059474d8c78a3a0327a52072` (2026-12-05). No code change recommended on the evidence below.

## Device Farm symptom (apex-profiler, 2026-12-05 ~21:31–21:42 PT)

Live site `?apex=1`, `raceGrid` pinned to `tier`, fresh Safari profile.

| Leg | Menu sample (5 s) | Notes |
|-----|-------------------|--------|
| iPhone 14 WebGPU | 3.5 fps (17 frames / 6.3 s), p50 36 ms, **p95 and max 1628 ms**, 6 frames > 50 ms, 0 long tasks | “Menu ready” reported at **25.6 s** after navigation; sample started at **32.6 s** (~7 s later). Same session later drove at ~60 fps. |
| iPhone 14 WebGL2 | 55.3 fps, p95 27 ms, max 295 ms | Same suite position, later boot. |
| Pixel 10 WebGPU | 59.8 fps | Control. |
| Pixel 10 WebGL2 (after reload) | 7.3 fps, 11 long tasks (5.4 s total), max 1667 ms | Same class of “first window after boot” stall, not iPhone-only. |

The harness waited on game `state === "menu"` (per issue #8841), **not** on `menuPrepReady()` (`world && done && warmFrames === 0 && !warming`), and took **no settle** before the 5 s frame window (a later harness revision adds ~3 s settle).

## What the game means by “menu ready”

Two different signals:

1. **`__apex.info().state === "menu"`** — true for essentially the whole title / picker / race-settings idle (initial `state` is `"menu"` in `js/game.js`).
2. **`menuPrepReady()`** (used by `tools/lib/census-entry.mjs` and Device Farm `coldrace`) — `menuPrep()` reports the selected world **built**, `menuFinish` finished (`done`), hidden warm frames drawn (`warmFrames === 0`), and TLX **not** compiling (`!warming`). Exposed as `__apex.menuPrep()`; boot mark `menuWarm:done` is set only when `menuFinish` completes.

Cold path on the **title** (A·W50 `TitleWarm`): once the title has been quiet for `MENU_IDLE_MS` (1200 ms, the same gate `menuIdle` uses in race settings), `TitleWarm` calls `scheduleFlybyTrack(true)`, which runs the stepped track build, `menuFinish` (car assets → `warmPrograms()` → lamp bake → flyby plan slices → optional second warm), then `garagePrewarm`. The title garage poll’s separate `QUIET_MS` (3000 ms in `js/garage/prebuild.js`) governs speculative **garage** prebuild on the title, not when `TitleWarm` arms. Frames are **veiled** (`menuBlank` in `render()`); main-thread work still blocks `requestAnimationFrame` and shows up in harness fps.

Relevant code: `menuPrep()` / `_menuGate` / `menuFinish` in `js/game.js`; `RaceEntryProfile` stage labels in `js/perf/race-entry-profile.js`; TLX warm stages via `gfx.warmStage()` / `GLX.__tlx.memState().warm` in `js/render/three/tlx.js` and `tlx-debug.js`.

## Software repro (backend `three`, rankings only — not phone fps)

Probe: `scratch/menu-first-frames-probe.mjs` (not shipped). Cold load `?apex=1`, `apex26.forceMobileTier=1`, `apex26.raceGrid=tier`, preset track `monza`, iPhone 15 landscape viewport. Two 10 s rAF windows: (A) immediately after `state === "menu"`, (B) after `menuPrepReady()`.

Artifacts (this run): `/opt/cursor/artifacts/menu-first-frames-swgl.json`, `/opt/cursor/artifacts/menu-first-frames-swgpu.json`.

### TLX on three’s **WebGL2** path (SwiftShader)

| Window | fps | p50 | p95 | max | >50 ms |
|--------|-----|-----|-----|-----|--------|
| After `state === "menu"` (10 s) | 51.0 | 17 | 33 | 287 | 9 |
| After `menuPrepReady()` (10 s) | 58.2 | 17 | 17 | 133 | 1 |

Gap **state → menuPrepReady**: ~10.1 s (boot to `menuPrepReady` ~14 s wall).

### TLX **WebGPU** on SwiftShader (closest mechanism match to iPhone WebGPU)

| Window | fps | p50 | p95 | max | >50 ms |
|--------|-----|-----|-----|-----|--------|
| After `state === "menu"` (10 s) | 43.3 | 17 | 17 | **1650** | 7 |
| After `menuPrepReady()` (10 s) | 33.2 | 17 | 17 | 4433* | 1 |

\*Post-ready 4.4 s spike is SwiftShader/WebGPU noise on this VM; steady-state p50 stays 17 ms once warm history shows `done: true`.

**Single ~1.65 s frame** (after `state === "menu"`, t ≈ 6.9 s into the sample): snapshot at that instant:

- `menuPrep`: `world: true`, `warmed: true`, `warmFrames: 0`, `warming: false`, **`done: false`**, `garageReady: true`
- `bootMarks`: `menuWarm:done` still **null**
- TLX `warm.history`: one completed `where: "menu"` warm (total **661 ms** measured in warm record: scene 302, post 83, garageScene 227, rig 299 ms, …)

So the hitch landed **after** the main program warm completed but **before** `menuFinish` set `done` / `menuWarm:done` — consistent with remaining `menuFinish` legs (flyby `FlybySeq.planSteps` slices, lamp bake tail, or car-asset work), not sustained render cost. That matches one **blocking main-thread episode** (~1.6 s) depressing average fps over a short window, not a 1.6 s per-frame menu render cost.

Earlier in the same window, `menuPrep` stayed `world: false` for several seconds while TitleWarm’s build had not finished — any sample in that phase sees low frame counts even though `state` is already `"menu"`.

## Relation to prior art

- **#3673** — first-race >100 ms frames after entry; menu/title warm was later moved ahead of RACE! (#3713 / ledger row 29). #8841 is the **menu idle / harness sample** layer, not the grid countdown entry path (out of scope: #8840).
- **#7706 / #6609** — title idle should speculatively prep; title warm is intentional; finishing behind the loading veil is by design (`render()` `menuBlank` / `_menuGate.warm`).
- **Pixel WebGL2 7.3 fps** — same “sample too early after reload” pattern as iPhone WebGPU 3.5 fps; suggests **measurement timing**, not a WebGPU-only regression.

## Conclusion

| Question | Answer |
|----------|--------|
| Blocking compile/upload on first menu frames? | **Yes, on the main thread** during the cold title→prep window: TLX `gfx.warm()` / program warm and tail of `menuFinish` can produce **one multi‑hundred‑ms to ~1.6 s** frame on WebGPU (reproduced 1650 ms software). Work is largely **behind the menu veil**, not visible jank on the title card. |
| Can we “fix” without changing forbidden surfaces? | **Not clearly.** Moving warm off the title path would fight #7706; delaying `state === "menu"` or shortening the loading/title timeline is **out of scope** (forbidden). Deferring flyby plan out of `menuFinish` might shave CPU but needs product/test proof and does not address harness using the wrong ready signal. |
| Harness too early? | **Yes.** Sampling on `state === "menu"` alone captures **seconds** of speculative prep (`world: false` then `done: false` while warmed). Average fps over 5–6 s with one ~1.6 s frame ≈ **3.5 fps** (17 frames / 6.3 s reported). |

**Recommendation:** Treat #8841 as **harness / methodology** unless a device rerun with the capture list below still shows bad fps **after** `menuPrepReady()` **plus** ≥3 s settle.

## iPhone rerun capture list (for DAD / Device Farm)

On a **fresh** unit, WebGPU leg, same pins as the failing run:

1. Wall times: navigation → `title:shown` → `backend:bound` → first `state === "menu"` → **`menuPrepReady()`** → `bootMarks()["menuWarm:done"]` (each from `__apex.bootMarks()` / `menuPrep()` polling).
2. **Sample A (repeat failing harness):** 5 s rAF starting when `state === "menu"` (no settle).
3. **Sample B (recommended):** wait `menuPrepReady()`, then **3 s settle**, then 5 s rAF.
4. Each sample: fps, p50, p95, max, frames >50 ms; **and** one `menuPrep()` JSON + `GLX.__tlx.memState().warm` + `gfx.warmStage()` if warming.
5. Install `prepTimelineStart` / `prepTimelineRead` pattern from `tools/lib/census-entry.mjs` on the race-settings path, or log `RaceEntryProfile` marks if the probe arms a window.
6. If max frame **>500 ms** in sample B, capture long-animation-frame or longtask attribution (Device Farm script already has patterns in `tools/perf/devicefarm-iphone.mjs`).

## Local rerun

```sh
python3 -m http.server -b 127.0.0.1 3456
node scratch/menu-first-frames-probe.mjs --webgpu --json=artifacts/menu-first-frames.json
```

Label software WebGPU/GL numbers as **mechanism rank**, not phone targets.