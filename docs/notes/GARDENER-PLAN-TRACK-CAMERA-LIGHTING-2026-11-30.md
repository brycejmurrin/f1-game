# Gardener plan: js/track/ (the engine, not js/circuits/), js/camera/ and js/lighting/ 2026-11-30

Kind: design · Re-measure-by: 2026-12-30

Gardener plan (SURVEY, skill `gardener`) for js/track/ (the engine, not js/circuits/), js/camera/ and js/lighting/. Structure debt only; bugs go to their own issues. This issue is a staging list: it closes when every row is handed off (D-059). A CARVE starts only on Bryce's `ready` on a sub-issue or a `decision:` comment here.

**Census.** `node tools/check/ratchets.mjs --json` → `js/track/tracks.js lines 843/843 (slack 0)`; `js/game.js gMembers 280/280`, `topLets 122/122` (slack 0). Items 1, 3, 4 and 5 are what reopen tracks.js (≈ 130 + 60 + 45 + 85 lines).
**Known (not re-reported):** #7616 r1/r2/r6/r9/r15-18, #7493 r7, #7612 B1/B5/B6/D6/D7/P1, #6454 items 2 (photo-cam G state) and 3 (G.lightStore / GfxLatch), the deferred G.cam / G.light sub-façades (G-FACADE-REVIEW-2026-11-20), LEDGER §8 rows for themes.js and profiles.js. Landed and excluded: Tracks.terrainY single sampler (#7132), groundAt (#7333), M4.isNight/isWet (#7113), M4.wrapIndex + SceneryGuards.refuseOnRoad (#6640).
**Open-PR files in the slice (Collides):** #7648 and #7656 → `js/track/core/def.js`, `core/mesh.js`; #7650 → `js/track/scenery/build-props.js`; #7651 → `scenery/nature.js`, `scenery/stands.js`; #7659 → `js/lighting/lamp-bake.js`. No open PR touches tracks.js, the camera files or the rest of lighting.
**Verification.** Every row below was re-read by `finding-verifier` on the 2026-11-30 tree (31 rows: 26 CONFIRMED, 5 REFUTED and dropped or reshaped). Lines are the verifier's corrected ones.

## Ranked checklist (payoff ÷ risk)

- [ ] **1. Terrain height query out of the engine shell → `js/track/core/terrain-query.js`**
  - What/where: `js/track/tracks.js:664-799` (TRI_EPS :667, terrainGrid :671, _triLo :708, terrainCell :716, propTop :730, instTop :747, terrainY :768, _triY :787): about 136 lines of triangle-grid maths parked in the build shell.
  - Hurts: tracks.js sits at slack 0, so every engine change has to pay for lines elsewhere. The worker posts the grid (comment :670), so the code serves two owners.
  - Shape: a verbatim move into a `TrackTerrainQuery` IIFE. `Tracks.terrainY/propTop/instTop` stay as one-line aliases on the existing export list.
  - PRs: 1. Pin first: a terrainY/propTop/instTop fixture on one built track, including the off-grid null and the whole-cell edge (:718).
  - Frees: about 130 tracks.js lines, which reopens the ratchet; lower the ceiling in the same PR (a shrink only).
  - Risk: low-med. The new file needs a `tools/manifest.cjs` row ahead of tracks.js and must be in the worker's importScripts / TRACK_VM lists.
  - Evidence: lsp_references `Tracks.terrainY` = 24 refs / 10 files, all kept by the alias.
  - Collides: none.
- [ ] **2. Inline `((Math.round(k)%n)+n)%n` → `M4.wrapIndex`**
  - What/where: 11 inline sites in js/track/scenery: build-props.js 8 (:492, :535, :562, :925, :957, :1219 `-HKSHIFT`, :1969, :2077), api-wrap.js:101 (a `+shiftK` variant), nature.js:108, pits.js:65. `M4.wrapIndex` (core/mat4.js:34) is the same expression.
  - Hurts: the #6640 helper exists but the biggest file never adopted it.
  - Shape: re-point only the Math.round-shaped sites and leave the frac form at build-props.js:1564 alone. PR a: pits + api-wrap now; PR b: build-props + nature after #7650 and #7651 merge.
  - Pin first: `tools/track/verify-track.cjs` plus a scenery buffer hash on 2 circuits, before and after.
  - Frees: 11 hand-spelled copies.
  - Risk: low.
  - Evidence: lsp_references `M4.wrapIndex` files:true = 12 refs / 7 files, 0 in build-props.js.
  - Collides: #7650, #7651.
- [ ] **3. Paced-build lifecycle → `js/track/core/build-run.js`**
  - What/where: `tracks.js:444-489` (`_buildGen`/`_pacing` :444, freePartial :456, buildPaced :470, building :489, plus build/free): an async driver with no track maths.
  - Shape: move it, taking `buildSteps` as an argument (no cycle). PRs: 1, after item 1.
  - Pin first: `building()` is true during a paced build and false after abandon, and a newer build abandons an older paced one.
  - Frees: about 45-60 tracks.js lines.
  - Risk: med (build lifecycle).
  - Evidence: lsp_references `Tracks.buildPaced` = 3 refs / 2 files, one outside use (game.js:1942).
  - Collides: none.
- [ ] **4. Lazy-circuit registry out of tracks.js**
  - What/where: `tracks.js:591-662` (LIST/SEASON, circuitPayloadResident :627, hydrate :630, seasonIndex :659). It reads `window.TrackDefs` twice (:591, :643) and mutates it in place.
  - Shape: `js/track/core/registry.js` with one TrackDefs read. Not def.js, which #7648 and #7656 are editing.
  - Pin first: hydrate keeps object identity (SEASON and saved indexes hold) and the getter-copy note at :637 (Shanghai/Singapore/Suzuka); `circuit-def-fields.test.mjs`.
  - Frees: about 45 tracks.js lines.
  - Risk: med.
  - Evidence: lsp_references `Tracks.hydrate` = 3 refs / 2 files, one outside use (core/lazy-bundles.js:216).
  - Collides: none if it goes to a new file.
- [ ] **5. Start-line / gate / minimap emitters → `js/track/core/start-line.js`**
  - What/where: `tracks.js:506-589`: buildMap :506 (called only at :176 in buildCenterlineFresh), buildGate :521, buildStartLine :546 (called only at :427). These are pure geometry emitters.
  - Shape: a new file, not mesh.js (1627 lines, two open PRs). PRs: 1.
  - Pin first: `tests/unit/grid-boxes.test.mjs` (grid is the tail of the buffer) plus a startline/gate buffer hash on one track.
  - Frees: about 84 tracks.js lines.
  - Risk: low-med. `js/race/start-lights.js:22,81` reads the `track.startGate` field it produces, so keep that field.
  - Evidence: lsp_references `Tracks.buildStartLine` = 2 refs / 1 file (the declaration only).
  - Collides: none.
- [ ] **6. Geometry-buffer toolkit out of the model catalogue → `js/track/scenery/geo-buffers.js`**
  - What/where: `js/track/scenery/models.js:8-282` (makeAccum :18, lightTris :112, sealGeometry :143, boundsEscape :183, validateGeometry :261, …) needs no ctx. It shares a file with the `create(ctx)` catalogue (:283-820), drapeKit (from :821, ending before :949) and propsHi (:959).
  - Shape: a verbatim move plus a manifest row. Run `node tools/check/extract-module.mjs` for free names first.
  - Pin first: unit tests on validateGeometry/sealGeometry, and TrackModels' export list unchanged.
  - Frees: about 275 lines from models.js (984).
  - Risk: low.
  - Evidence: lsp_outline models.js all = 12 exported / 21 internal.
  - Collides: none.
- [ ] **7. Six camera copies of "wrap arclength onto [0, total)" → one helper**
  - What/where: js/camera/extra-rigs.js:31, flyby-seq.js:300 (`||1`), vantage.js:33 (`_vWrapS`, reads module state), trackside.js:22 (`||1`), plus js/game.js:1017 and js/track/core/line.js:651. They use two spellings.
  - Shape: `TrackSpace.wrapS(track, s)` with the `||1` zero-total guard, then re-point the 4 camera copies. game.js and line.js follow later; line.js waits on nothing.
  - Pin first: a table for wrap(-5), wrap(total), wrap(2·total+1) and total=0 on each copy. Record any copy that disagrees for Bryce rather than unifying it.
  - Risk: low.
  - Evidence: lsp_symbols `wrapS` = 10 defs repo-wide.
  - Collides: none.
- [ ] **8. One "spot clear of road / pit" predicate owned by SceneryGuards**
  - What/where:
    - build-props.js:526: `preflight` returns a tri-state true / false / "pit".
    - build-props.js:534-537: `inPit` wraps `guards.inPitFootprint` and writes `_superseded.groundedSegments` as a side effect.
    - models.js:627: `ctx.onRoad` is height-blind.
    - models.js:741: `ctx.inPit || (() => false)`, so a missing predicate silently means clear.
    - guards.js:46/65/190: inPitFootprint, onRoadHit, refuseOnRoad.
  - Shape: `SceneryGuards.spotState(...) → {road, pit}`. The counter stays in the caller. The scenery(api) contract is unchanged (internal ctx only).
  - Pin first: the `_superseded` counts and the preflight tri-state on 2 circuits with a pit complex and an overpass.
  - Risk: med.
  - Evidence: lsp_symbols `onRoad` = 4 variable defs; lsp_symbols `inPit` → models.js:741, guards.js:46.
  - Collides: #7650.
- [ ] **9. flyby-seq.js (2109 lines, 54 exported + 227 internal) split along its jobs; first carve: the DEFAULT shot table**
  - What/where: js/camera/flyby-seq.js jobs: pose filters, landmark scoring (:205), corner binding (bindCorners :358), pose↔world (poseFromWorld :737), DEFAULT shots (:841-955), hero driving (driveHero :1005), per-frame solve (:1127), shot picker (select :2044).
  - Shape: FlybySeq stays the façade, the same cut as the FlybyClear extraction. Never split `solve`. PR 1 moves the shot table to a new flyby-shots data file; later PRs move corners and pose.
  - Pin first: `apex_frame_report` on 2 tracks plus a `FlybySeq.select` snapshot for a fixed seed.
  - Risk: med.
  - Evidence: lsp_outline flyby-seq.js all = 54 / 227.
  - Collides: none.
- [ ] **10. Weather predicates: `M4.isRain` / `M4.isStorm` beside `M4.isWet`**
  - What/where: js/lighting/atmosphere.js:22-24. `wxWet` uses M4.isWet, but `wxRain`/`wxStorm` compare string literals.
  - Hurts: the second spelling of the #7113 concept.
  - Pin first: a truth table over dry / wet / rain / storm / fog / overcast.
  - Risk: low.
  - Evidence: lsp_references `G.raceWeather` = 98 refs / 24 files. Grep the other literal spellings before re-pointing beyond atmosphere.
  - Collides: none.
- [ ] **11. Overhead-span clearance: one default, one normaliser**
  - What/where:
    - identity.js:27: defaults to 5.5.
    - circuit-kit.js:379: defaults to 5.5, with a 4.8 floor at :383/:393.
    - models.js:393: `Number(spec.clearance)`, no default; NaN means reject.
    - build-props.js:545 and :589: `spec.clearance || 5`, sizing the support legs and region box, re-decoding a spec that models.js validates.
  - Shape: CLEARANCE_DEFAULT / CLEARANCE_MIN in scenery/data.js plus `TrackModels.normaliseOverhead(spec)` used at the 3 decode sites.
  - Pin first: an overheadSpan characterization at clearance unset / 4.8 / 5 / 5.5.
  - Decision for Bryce: the 5 vs 5.5 split is latent. It is reachable only for a spec that models.js then rejects. Record it, don't unify it silently.
  - Risk: low.
  - Collides: #7650.
- [ ] **12. `hiDetail(track)` helper for the 4 guarded `TrackModels.propsHi` reads**
  - What/where: city.js:81, structures.js:16, pits.js:785, build-props.js:1405 all spell `typeof TrackModels !== "undefined" && TrackModels.propsHi(track)`.
  - Shape: `TrackSceneryData.hiDetail(track)` in data.js. Not a ctx member, which would touch the frozen contract.
  - Pin first: a VM test with TrackModels undefined → false.
  - Risk: low.
  - Collides: #7650.
- [ ] **13. Callers bypass `ctx.terrainYAt` and call `Tracks.terrainY` directly**
  - What/where: nature.js:695-696, 1331, 1344, 1373-1374 (typeof guard plus finite check); pits.js:841 (unguarded); structures.js:213-214 (finite check only). build-props.js:158/:523 already pass `terrainY: terrainYAt` in ctx.
  - Hurts: three guard styles for one sampler.
  - Shape: take ctx.terrainYAt.
  - Pin first: placed-prop y on 2 circuits, before and after.
  - Risk: low.
  - Collides: #7651 (nature).
- [ ] **14. Lazy editor-door factory**
  - What/where: js/camera/cam-tuner-boot.js and js/lighting/tuner-boot.js repeat ensure() then `opener.bind()` through `FlybyPanel.createEditorOpener` (flyby-panel.js:300). Call sites: cam-tuner-boot.js:21, flyby-panel.js:379, lighting/tuner-boot.js:20.
  - Shape: a `LazyEditorDoor.create({id, button, scripts, global, method})` factory, so each boot file becomes config and FlybyPanel stops owning the opener.
  - Pin first: a cancel-before-load test (the panel never opens) and that each opener fires once.
  - Risk: low.
  - Collides: none.
- [ ] **15. Pit-bay mesh cache → `js/track/scenery/pit-bays.js`**
  - What/where: pits.js:18-54 (BAY_CACHE :22, packBay :28, the `lowTier` GLX global read :36, bayMesh :37) sits beside an 805-line buildSteps (:55-860). bayCacheSize is exported at :867.
  - Pin first: a bayCacheSize characterization plus packBay bytes for one bay.
  - Risk: low.
  - Evidence: lsp_outline pits.js all = 4 exported / 14 internal.
  - Collides: none.
- [ ] **16. Lap-run dedupe out of the structures closure**
  - What/where: structures.js:57-89 (`laid`, `reLaidWarned`, `alreadyLaid`) uses only def/Log/M4 inside a 946-line `create` (:5-951). The sibling `walked`/`along` dedupe is at :101-102.
  - Shape: a small factory in guards.js, shared with the walked dedupe.
  - Pin first: okayama duplicate/coplanar counts via verify-track.
  - Risk: low.
  - Evidence: lsp_outline structures.js = 1 export, closure opaque.
  - Collides: none.
- [ ] **17. One "buried" predicate**
  - What/where: city.js:45-46: `sunk()` with the five-point TOP_P test, used at :62 and :470. nature.js:597 drops buried wedges ad hoc, identity.js:270 samples ground itself, and facade.js:37 skips rail i=0 by index.
  - Shape: a pure `SceneryGuards.sunk(o, bb, s, terrainYAt)`. Re-point city first; the others only with a characterization each.
  - Risk: low-med.
  - Collides: #7651 (nature).
- [ ] **18. buildSteps ground samplers → a sub-factory**
  - What/where: build-props.js:94-2345 is one ~2250-line generator. Its closure locals include groundYAt :500, frameAt :507, the models option bag :519+ and groundAt :680.
  - Shape: a ground-queries sub-factory taking one ctx, as SceneryPits/SceneryNature already are. Don't split buildSteps.
  - Pin first: verify-track plus buffer hashes on 3 circuits.
  - Risk: med. `TrackBuildProps.buildSteps` has a second consumer, js/garage/exterior-geometry.js:282 (`skipPits:true`), so pin a garage exterior too.
  - Evidence: lsp_references `TrackBuildProps.build` = 3 refs / 2 files.
  - Collides: #7650.
- [ ] **19. One `typedRibbon` for worker and main thread**
  - What/where: tracks.js:833-835 re-implements build-worker.js:155-166 `isU32`/`typedRibbon` (the comment at :833 names it). The worker also types nrm/col/uv/mat/trk and checks numbers; tracks.js types only pos/idx.
  - Shape: one helper in a core file both load. Record the field-set difference.
  - Pin first: a Float64/Uint32 round-trip, with a non-u32 idx left plain.
  - Risk: low.
  - Evidence: lsp_symbols `isU32` = 1 def.
  - Collides: none.
- [ ] **20. Lighting tuner reads raw latches (refines #6454 item 3)**
  - What/where: js/lighting/tuner-panel.js:27 and :33 read `localStorage` apex26.envProbeOff/perChunkOff, and :35-37 restate the PerfGov autoShed tiers. agent/apex.js:1308-1309 repeats the same check; G.envProbeOff/G.perChunkOff already exist (game.js:6724-6725).
  - Shape: ride the GfxLatch owner carve. The panel renders a state, it does not derive it.
  - Pin first: gateNote output for latch on/off × tier 0/1/2.
  - Risk: low.
  - Collides: none.
- [ ] **21. Active camera mode by id, not raw index**
  - What/where: lsp_references `G.camMode` = 79 refs / 18 files (mode-switch 26, extra-rigs 9, …). camera/tuner-panel.js:17-18 re-derives `(CAM_MODES[G.camMode] || CAM_MODES[0]).id/.label`.
  - Shape: pin first, then `CamModes.activeId()` for the tuner panel, cam-picker and director. The wider move is the deferred G.cam sub-façade (E-then-A).
  - Pin first: a spec that sets each index and reads the id back.
  - Risk: med (wide).
  - Collides: none.
- [ ] **22. atmosphere.js: one per-frame input snapshot**
  - What/where: js/lighting/atmosphere.js (862 lines) reads `G.` 251 times by grep. The next highest file in camera+lighting is mode-switch.js at 33.
  - Shape: an `inputs(G)` struct at the top of the update, then migrate reads one group per PR. This is the G.light sub-façade precursor and follows E-then-A.
  - Pin first: a VM tick per weather state with an output snapshot.
  - Risk: med.
  - Collides: none.
- [ ] **23. build-client.js does four jobs**
  - What/where: js/track/build-client.js has localStorage prefs at :43-57, `?lab=` parsing at :63-77 and the settings-row wiring (`SettingRow.wire("pm-buildworker")`) at :79-91, all beside the worker RPC.
  - Shape: `TrackBuildClient.prefs` split off.
  - Pin first: the `enabled()` truth table (storage × Worker × cores) and `cold()` with the lab flag.
  - Risk: low.
  - Evidence: lsp_outline = 10 exported / 25 internal.
  - Collides: none.
- [ ] **24. Inline `((x%1)+1)%1` in the engine → `TrackSpace.wrap01`**
  - What/where: tracks.js:152 and :614, core/def.js:54, core/line.js:387. wrap01 is defined at core/space.js:6 and used at tracks.js:98.
  - Shape: also move surveyHeights (tracks.js:593-617) next to elevationAt. The same shape appears at 50+ sites outside the slice, which are out of scope here.
  - Pin first: an elevation-profile hash on suzuka/dijon/nurburgring (the :596 comment notes 9.8 % knife-edge regressions).
  - Risk: low.
  - Evidence: lsp_symbols `wrap01` = 3 defs + 2 aliases.
  - Collides: #7648/#7656 for def.js, so do tracks.js and line.js first.
- [ ] **25. FlybySeq re-exports six FlybyClear forwards (two public homes)**
  - What/where: flyby-seq.js:159-167 forwards, and :2099 re-exports clearEye, floorEye, insideProp, blockers, isSolid and onRoadPose. boxGrid, nearBoxes and groundAt stay internal. External callers by grep: apex-cam.js, cam-avoid.js, extra-rigs.js, trackside.js, flyby-sight.js, home-world.js, tools/lib/flyby-audit.cjs and tests.
  - Shape: re-point to FlybyClear, then drop the re-exports.
  - Pin first: lsp_references per name shows 0 FlybySeq.<name> callers before deleting.
  - Risk: low.
  - Collides: none.
- [ ] **26. "Current track id" resolved three ways**
  - What/where: camera/tuner-panel.js:20 `G.track.def.id || G.track.id || G.store.get("trackId", null)`.
  - Shape: one `Tracks.currentId(G)`-style reader. lighting/tuner-panel.js:76 is a name lookup and only loosely related.
  - Pin first: G.track unset / id only / store fallback.
  - Risk: low.
  - Collides: none.

**Dropped by the verifier (REFUTED):**
- camera vs lighting tuner formatters: fmtCt and fmtTune differ beyond the decimals line.
- lamp-bake.js:83 `smoothstep`: a 3-arg edge wrapper over M4.smoothEdge, not a copy of M4.smoothstep.
- G._ltFlash/_ltBase "private to atmosphere": the state is owned by js/race/storm-flash.js, and game.js:3209-3210 holds the G forwarders.
- nature.js `anchor`: it is the ctx anchor.
- the original cite list of item 13 (re-measured above).

**Bugs seen in passing (not filed here, not verified):** none player-facing. camera/tuner-panel.js:8 and cam-tuner-boot.js:9 both log "CamTunerPanel.create" (cosmetic).

**Not covered** (left for the next survey):
- not read: js/camera vantage.js, offsets.js, flyby-editor.js, replay-buf.js, flyby-sight.js; js/lighting frame-lights.js, track-lights.js, lamp-bake.js (open #7659); js/track/core spline/hidden-faces/pit/line/surface/geom (wc only); scenery stands/landmark-kit/venue/region/facade/detail.
- partly read: graph.js and pits.js bodies; tracks.js:250-440.

Re-measure-by: 2026-12-30

Tools used: lsp 55 · grep 50 · read 59 (parent and 7 agents as reported; the prior-art scout's 29 Glob/Grep/Read calls are not split and not counted)
