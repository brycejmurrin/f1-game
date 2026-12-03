# GARDEN-RENDER — structure survey of render, lighting, fx, camera

Kind: survey
Re-measure-by: 2027-01-06
Summary: Eight confirmed structure rows in js/render, js/lighting, js/fx and js/camera, ranked for later carves. No behaviour change in this note.

Issue: https://github.com/brycejmurrin/f1-game/issues/8332

Deploy tip read: `origin/claude/f1-game-project-26h3ng` at `6c07971e5dc9f22eabaf1ee1868f50f2a801da9c` (fetched 2026-12-03). The tree surveyed is checkout `a5a27ba0cf4625cabe6f68a56f191f9c4ab668d0`. `git diff --stat` of `js/render`, `js/lighting`, `js/fx` and `js/camera` between those two shas is empty.

Census: `node tools/check/ratchets.mjs --json` on that checkout. Slice rows at slack 0 (value equals ceiling): `js/render/glx/glx.js` lines 2926/2926, `js/render/three/tlx.js` 6981/6981, `js/render/three/tlx-post.js` 1993/1993, `js/render/three/tlx-shadow.js` 1393/1393, `js/render/three/tsl-lit.js` 3677/3677. Open batch #7926 already owns adding those TLX ceilings and the GLX materials / instanced / decal carves. This note does not re-open them.

Only CONFIRMED rows are ranked. A finding-verifier subagent re-read rows 1–6 and 8. Row 7’s job list is from the source return; its ceiling is the census row above (the verifier read `slackMax` and missed slack 0).

## Ranked checklist

### 1. Four camera lap-wraps, plus two more spellings

- What/where: `js/camera/flyby-seq.js:300`, `js/camera/trackside.js:22`, `js/camera/extra-rigs.js:35`, `js/camera/vantage.js:33` (`_vWrapS`), also `js/game.js:1020` and `js/track/core/line.js:651` (internal; `TrackLine.at` inlines the same rule again at `line.js:663`).
- Mechanism: same lap wrap, different edge behaviour. flyby-seq and trackside use `track.total || 1`. extra-rigs, vantage, game.js and `TrackLine.wrapS` modulo the raw total. flyby-seq uses `((s % total) + total) % total`; the others use `s %= L` then add `L` when negative. `lsp_symbols wrapS` lists the three camera defs plus game.js and line.js. `lsp_callers` at each camera def stays inside that file (flyby 15 uses, trackside 5, extra-rigs 11, vantage 16). `TrackLine`’s return at `line.js:676` does not export `wrapS`.
- Player impact: a negative `s` or a missing `total` can put a flyby, trackside or TV camera on the other side of the start line from chase. One helper makes those cameras agree.
- Fix/Shape: export one pure `wrapS(total, s)` and point the camera copies at it. Record the `|| 1` difference in the pin before any call site changes. Leave `js/game.js:1020` until #8294 lands.
- Pin first: a table of `(s, total)` including negative `s`, `total` 0 and missing `total`, one column per current function, committed before the move.
- Risk: medium. The copies disagree, so a silent unify changes the missing-total case.
- Collides: no open PR touches `js/camera/` or `js/track/core/line.js`. #8294 edits `js/game.js`.

### 2. Photo FOV 20–110 is spelled four times

- What/where: `js/camera/offsets.js:63` (`FOV_MIN` / `FOV_MAX`, exported on the CamTune return at `offsets.js:762`), `js/camera/free-cam.js:15`, `js/camera/photo-kit.js:51`, `js/camera/photo-cam.js:406`.
- Mechanism: free-cam repeats the constants and says they are photo mode’s range. photo-kit and photo-cam clamp with the literals `20` and `110`. `lsp_references CamTune.FOV_MIN files:true` is 3 refs, all in `offsets.js` (no other js file reads the export).
- Player impact: a saved photo mark and the free camera can clamp a different FOV from the tuner if one site moves.
- Fix/Shape: photo-cam, photo-kit and free-cam call `CamTune.FOV_MIN` / `FOV_MAX` (already exported). Roll ±45 (`free-cam.js:11` `ROLL_MAX`, `photo-kit.js:52`) can follow in the same pin, as a second constant, only if the FOV move stays behaviour-identical.
- Pin first: `tests/unit/free-cam.test.mjs` at 20 and 110, plus a photo-kit mark round-trip.
- Risk: low. Constants already match.
- Collides: no open PR edits `js/camera/`. #8294 edits photo-studio UI and `tests/unit/photomode-hold.test.mjs` / `tests/specs/photo-studio.spec.js`, so a pin that touches those tests waits.

### 3. Unknown `apex26.gfxBackend` is normalised in one reader

- What/where: `js/render/gfx.js:70` (`Gfx.create`) and `js/render/renderer-boot.js:54` (`storedBackendPreference`).
- Mechanism: both read `apex26.gfxBackend`. Boot rewrites an unknown value to `webgl2` (`renderer-boot.js:64-66`) and treats null as unset `"three"`. `Gfx.create` treats null as `"three"` and sends any other string down the WebGPU attempt (`gfx.js:88-100`). Other readers (RendererPicker, apex bridge, XR) use the same key through GameStore or their own getItem.
- Player impact: a corrupt or experimental value can boot WebGL2 from the boot path and still attempt WebGPU from a direct `Gfx.create`.
- Fix/Shape: one `readBackendPref()` / `normalize()` shared by `Gfx.create` and `storedBackendPreference`. Leave the probe key `apex26.gfxBackendProbe` and the XR boot pick on their current owners.
- Pin first: `tests/unit/renderer-boot-timeout.test.mjs` cases for null, `three`, `webgl2`, `webgpu`, and an unknown string, asserted through both readers.
- Risk: medium. Boot order and the invalid-value rewrite are load-bearing.
- Collides: no open PR edits `gfx.js` or `renderer-boot.js`.

### 4. `mesh-detail.js` exports five geometry jobs from one IIFE

- What/where: `js/render/shared/mesh-detail.js:61`. Jobs: `weld` `:252`, `subdivide` `:570`, `bevel` `:763`, `simplify` `:1010`, `stats` `:1239`. `lsp_outline` lists 13 exports and 42 internals.
- Mechanism: one global owns weld, crease, Loop subdivision, bevel and simplify. `lsp_references MeshDetail.subdivide` and `MeshDetail.simplify` with `files:true` stay in this file (0 uses in other js files). Tests call `MD.subdivide` / `MD.simplify` from `tests/unit`.
- Player impact: indirect. A simplify edit sits in the same file as the weld the car meshes use, so a geometry mistake is easy to ship with an unrelated hunk.
- Fix/Shape: first carve moves `subdivide` (`:570-736`) behind the same `MeshDetail.subdivide` export. Later carves: simplify, then bevel. Keep `mesh` / `fromGeom` / `toGeom` on the façade.
- Pin first: `tests/unit/mesh-detail.test.mjs` and `tests/unit/mesh-detail-perf.test.mjs`, unchanged across the move.
- Risk: medium. Shared edge helpers (`buildEdges`, `weldCore`) have to stay visible to the new file.
- Collides: no open PR edits `js/render/shared/mesh-detail.js`.

### 5. Visor optics tick from the rain overlay, and the two overlays copy their shell

- What/where: `js/fx/droplets.js:323` calls `VisorOptics.tick`. `_low` at `droplets.js:119` and `js/fx/visor-optics.js:738`. `_lookup` at `droplets.js:133` and `visor-optics.js:760`.
- Mechanism: `lsp_callers VisorOptics.tick` is 1 use, in `Droplets.tick`, and that call sits above the dry-frame return so the shield still runs with no rain. The comment at `droplets.js:323` records that on purpose. `_low()` is the same `GfxQuality.current() === "low"` body in both files. `_lookup` is the same lazy canvas bootstrap with ids `fx-droplets` and `fx-visor` and different anchor elements. Occlusion (`visor-optics.js:159` `rayBox` through `smoothCoverage`) is a third job in the 1310-line visor file, separate from the known light/port/shell split.
- Player impact: a change that “only” stops the rain overlay also stops the visor, including on a dry helmet. The two low-quality skips can drift.
- Fix/Shape: first carve a tiny shared `_low` plus overlay-canvas lookup used by both files, keeping each canvas id. Move `VisorOptics.tick` to the render heartbeat only after #8294 stops editing `js/game.js`. Leave the known light/port/shell split on #7151.
- Pin first: `tests/unit/visor-optics.test.mjs` and a droplets tick with rain 0 that still calls the visor.
- Risk: low for the helper. Medium if the tick call moves, because order relative to the dry return is the behaviour.
- Collides: no open PR edits `js/fx/`. #8294 edits `js/game.js`.

### 6. WGX classifies software adapters with a private regex

- What/where: `js/render/webgpu/wgx.js:382` versus `js/render/shared/post-common.js:217` `SOFTWARE_RENDERER_RE` / `isSoftwareRenderer` (`post-common.js:218`).
- Mechanism: `lsp_references PostCommon.isSoftwareRenderer files:true` is 5 refs in 3 files (`post-common.js`, `tlx.js`, `glx.js:63`). Zero refs under `js/render/webgpu/`. WGX also checks `isFallbackAdapter` and a `HeadlessChrome` UA test. The shared regex adds `subzero` and `gdi generic`. The comment at `post-common.js:216` calls that regex the union of every backend’s old sniff.
- Player impact: SwiftShader, lavapipe and headless Chrome can take the soft-present path on one backend and the hardware path on another.
- Fix/Shape: keep the WGX adapter-flag and UA gates. Route the renderer-name half through `PostCommon.isSoftwareRenderer` only if a pin shows the classified set is unchanged. D-049 freezes WGX to crash and validation fixes, so this carve waits on a `decision:` before anyone edits `wgx.js`.
- Pin first: `tests/unit/renderer-soft-lifecycle.test.mjs` with the current WGX true/false set written down first.
- Risk: high. D-049, and the two predicates are not the same function today.
- Collides: no open PR edits `js/render/webgpu/`.

### 7. `tsl-lit.js` is one `lit()` at its line ceiling

- What/where: `js/render/three/tsl-lit.js:67` `lit`, return at `:3649`, plain-JS twin `matDetailMath` at `:3658`.
- Mechanism: `lsp_outline` shows two top-level names, `lit` and `matDetailMath`. The `lit` return hands back material construction (`makeMaterial`), per-frame CPU (`updateFrame`), lamp bake (`setLampBake`) and SSR MRT (`setSsrMrt`) from one closure. Census: lines 3677/3677, slack 0, slackMax 147. `matDetailMath` is already plain JS for node tests.
- Player impact: indirect. The file is on the ceiling, so a lighting-look edit either extracts or asks for a ratchet raise.
- Fix/Shape: first carve moves `matDetailMath` to its own file and re-exports it on `TLXShaders`. Do not split the TSL fragment builder in that PR. `setSsrMrt` here (`:3546`) and in `tsl-fx.js:92` share a name and differ in the material walk (per-material `sharedFragment` versus one tag node). Leave them as two functions.
- Pin first: the existing mat-detail unit test, asserted on `TLXShaders.matDetailMath` before and after the move.
- Risk: low for the math object. High for any carve inside `lit()`.
- Collides: no open PR edits `tsl-lit.js`. Open batch #7926 lists `js/render/three/*` (TSL leaves, shadow-math, softblit, post-discard). Wait if a #7926 PR takes this file. #8325 edits `tlx.js` and `tlx-shadow.js`. #8294 edits `tlx-post.js`.

### 8. Two `tlxSlots` functions are the lazy EXTREME seam

- What/where: `js/render/shared/light-budget.js:34` and `js/render/shared/gfx-hi.js:37`.
- Mechanism: `LightBudget.tlxSlots` calls `GfxHi.tlxSlots` when the hi gate is on. `GfxHi.tlxSlots` returns `HI_MAX` or `LightBudget.MAX`. `lsp_references` puts each name in those two files, plus a `tlx.js` use of `LightBudget.tlxSlots`. `gfx-hi.js:1-4` documents `LAZY_GFX_HI`: phones never load it. Merging the functions into the eager module would load EXTREME policy on every boot.
- Player impact: a reader who calls the wrong `tlxSlots` either caps EXTREME at 48 lights or asks for GfxHi when the bundle is absent.
- Fix/Shape: rename the GfxHi function so `LightBudget.tlxSlots` is the only `tlxSlots`. Do not merge the modules.
- Pin first: the GfxHi-absent boot test plus a lightsHi slot count on desktop TLX.
- Risk: low if the rename is the whole diff. High if the modules are merged.
- Collides: no open PR edits `gfx-hi.js` or `light-budget.js`. `LightBudget.tlxSlots` is called from `tlx.js`, which #8325 edits, so the call-site rename in `tlx.js` waits.

### 9. The light-profile key is assembled three times

- What/where: `js/lighting/profiles.js:48` `key()`, `:113` `condLayer()`, `:211` `garageLamps()`.
- Mechanism: each site maps `default` time-of-day through `night ? "night" : "day"`, and `key` / `garageLamps` both turn `storm` into the `rain` preset suffix. `condLayer` rebuilds `"*|" + tod` from the same defaulting rule.
- Player impact: a garage lamp preview and the race preset can pick different profiles when the default-night or storm rule changes in only one site.
- Fix/Shape: one `resolveSessionTod` and one `profileWeather` inside `profiles.js`, used by all three.
- Pin first: a LightStore key test for default-on-a-night-track, explicit dusk, and storm, plus `garageLamps` for the same three inputs.
- Risk: low. The three sites match today.
- Collides: no open PR edits `js/lighting/`.

### 10. GLX scalar uniform caches are two functions

- What/where: `js/render/glx/glx.js:352` `uf1(loc, cache, key, v)` and `js/render/glx/post.js:93` `uf1(loc, key, v)` over a closed `_compUf`. `uf3` / `uf4` sit beside the post copy (`post.js:97`, `:105`).
- Mechanism: `lsp_symbols uf1` is 3 defs. The third, `js/render/three/tsl-lit.js:395`, writes `u.value` on a TSL node. Same skip-if-unchanged idea, different API. `ufM4` in `glx.js:375` copies sixteen floats because callers mutate the matrix in place. That one stays put.
- Player impact: a cache that skips a real uniform change leaves last frame’s grade or light on screen.
- Fix/Shape: one GLX helper that takes the cache object, used by lit `begin` and by post. Leave the TSL `uf1` and `ufM4` alone.
- Pin first: a present() that sets a grade scalar, presents twice with the same value, then changes it. The second present uploads once.
- Risk: medium. A wrong cache key drops a GL upload.
- Collides: no open PR edits `js/render/glx/`. Open batch #7926 lists GLX carves in this file (materials range, gpu-timer). Wait if that PR takes `glx.js`.

### 11. Shadow depth shaders live in the post shader file

- What/where: `js/render/glx/shaders/glsl-post.js:1547` `DEPTH_VS`. `js/render/glx/shadow.js:9` destructures `DEPTH_VS`, `DEPTH_FS`, `BLOCKER_FS` from `GLXShaders`.
- Mechanism: `lsp_symbols DEPTH_VS` is 1 def, in the post shader module, plus the shadow.js alias. `GLXShadow` already owns the shadow passes. The shader source is still bundled with bloom and composite.
- Player impact: indirect. A post-shader edit can break shadow depth without touching `shadow.js`.
- Fix/Shape: move the depth and blocker template strings next to `GLXShadow`, and keep the `GLXShaders` names so `init` still links them.
- Pin first: `GLXShadow.init` still links `DEPTH_VS` / `DEPTH_FS` / `BLOCKER_FS`. No link-name change.
- Risk: medium. GLX is the safe-mode backend. A bad shader string fails the shadow link.
- Collides: no open PR edits these files. #7926’s GLX shadow row is `makeDepthTarget` / `makeBlockerTarget` in `shadow.js`, not this move.

### 12. Lamp ranking is its own job inside frame-lights

- What/where: `js/lighting/frame-lights.js:462` `_rankSet`. The file header names `setFrameLights` and `appendCarTailLights`. `lsp_outline` is 7 exports and 89 internals.
- Mechanism: `_rankSet` distance-ranks one viewpoint. The comment at `:457-461` says the forward camera and the mirror each pass their own state `S` so they do not trample. Tail-light emit and brake spill sit above it (`:15-45`). An extract of `:462-665` reports 16 free names.
- Player impact: indirect. The ranker runs every lit frame and for the mirror. A tail-light edit should not have to land in that function.
- Fix/Shape: move `_rankSet` and its viewpoint state behind the same `FrameLights` exports. Leave tail lights in this file for that PR.
- Pin first: `rankStats` before and after, for a forward eye and a mirror eye, on a fixed lamp list.
- Risk: medium. This is the per-frame light cull.
- Collides: no open PR edits `js/lighting/`.

## Looked at and left

- Open #7151 already tracks the folded gardener plans (#6454, #6858, #7341 and the rest): ChunkBins, half-float copies, mirror-pass’s five jobs, localStorage readers, `mobileTier` versus `isMobile`, `G.lightStore`, cull/glow/`ENV_CULL_M` triplets, night/wet predicates, `M4.clamp` / `M4.isNum`, flyby-seq’s monolith, `_photoPrevScale`, the `G.cam` and `G.light` sub-façades, visor light/port/shell. Those stay there.
- Open #7926 already tracks the GLX materials range (`js/render/glx/glx.js:1316-1442`), gpu-timer, shadow targets, instanced/decal/env-probe (member 9, after P5), `isWebGPU()`, TSL `smoothstepDown` / `luma601` / `luma709`, and the TLX line ceilings. `glx.js` instancing (`createInstancedBatch` at `:2117`) is that member 9, not a new row. `lsp_outline` on `js/lighting/presets.js` is 1062 exported data keys and 0 functions: a data table, left as-is. `js/lighting/lighting.js` is a barrel over knobs, track lights and frame lights.
- `js/render/shared/puddles.js:1-8` documents the hand-ported hash/vnoise copies and pins them in `tests/unit/puddles.test.mjs`.
- `wgx.js` `create` is one large boot function. D-049 freezes WGX, so this survey does not propose splitting it.
- `DrivingLine.draw` versus backend `drawDrivingLine` is the frozen backend surface (`docs/backend-surface.txt`). This survey does not propose dropping the backend method.
- `M4.isNight` (`js/core/mat4.js:26`) is `tod === "night"` or default-on-a-night-track. `js/lighting/atmosphere.js:226` runs only when the time of day is explicit, so `=== "night"` matches `isNightSession` there. Circuit humidity `_ATMO_BIAS` at `atmosphere.js:809` is data inside `create`. Moving that table is optional and smaller than splitting `create`.
- GLX env-probe and instancing stay on #7926 member 9. `tsl-lit.js` `uf1` is not the GLX uniform helper. Two `vnoise` strings in `glsl-chunks.js` are the documented sky versus surface pair (`puddles.js`).

## Coverage

Subagents (composer-2.5, read-only): prior-art on #6454 / #7151 / #7926 and `docs/notes/G-FACADE-REVIEW-2026-11-20.md`; gardeners for `js/render/glx`, `js/render/three` (tlx and tsl), `js/render/webgpu`, `js/render/shared` plus `gfx.js` / `renderer-boot.js`, `js/lighting`, `js/fx`, `js/camera`; one finding-verifier on the first eight claims. Rows 9–12 were checked by the lead after the GLX and lighting gardeners returned.

Tools used: lsp 248 · grep 90 · read 121 · subagents 10
