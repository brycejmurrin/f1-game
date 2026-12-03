# BLOAT-HUNT-JS — dead JS in player bundles (2026-12-02)

Kind: measurement · Re-measure-by: 2027-01-06

Read-only hunt. Slice: unused JS under `js/` (zero live callers, unreachable branches, stale flags, duplicate eager code). Ranked rows are the ones re-checked with apex-lsp on this tree. Duplicate live helpers and export-only trims under ~200 bytes are not ranked.

Deploy tip read: `6c07971e5dc9f22eabaf1ee1868f50f2a801da9c` (origin/claude/f1-game-project-26h3ng, 2026-12-02 23:19 PT, merge of #8324). The four ranked files are unchanged between that tip and the survey checkout `a5a27ba0cf4625cabe6f68a56f191f9c4ab668d0`.

No open tracking issue already covered this slice. `MeshDetail.subdivide` / `simplify` are already row 4 of #8332, so they are not filed again.

## Ranked

### 1. SurveyHud parses on every page and returns immediately

- What/where: `js/ui/survey-hud.js:22`, `boot` at `:223`, script tag `index.html:4003`.
- Mechanism: `enabled()` is true only on a dev origin (`wantAgentSurface`, localhost). On the public site `boot()` hits `return false` at `:229`. The rest of the file still parses. `lsp_callers SurveyHud.boot` = 1, the call at `js/game.js:9642`.
- Payoff: 10686 bytes on every visit. The file is in `FULL` (the page shell). `FULL_TIERS` labels it `race`, which does not take it off `index.html`.
- Fix: move the fixture onto `LAZY_AGENT` (same gate as the agent surface). Leave the `game.js` call behind a `typeof` check, or a stub of a few lines.
- Test: `tests/unit/survey-hud.test.mjs` and `tests/unit/boot-load-budget.test.mjs`.
- Risk: the #5032 share-link gate lives in `devOrigin`. A move has to keep a hostile `APEX_SURVEY_HUD=1` link from hiding the menus.
- Collides: no open issue text names `survey-hud` (#8327, #8332, #8333 checked).

### 2. MedalLedger ships in the race-session bundle with no caller

- What/where: `js/race/medal-ledger.js:8` (the whole file). List: `tools/manifest.cjs:1202` (`LAZY_RACE_SESSION`).
- Mechanism: `lsp_references MedalLedger` = 2 rows, both in this file (definition and `Object.freeze`). `lsp_callers MedalLedger.tierFor` = 0. `lsp_callers MedalLedger.better` = 0. `session-records.js` still inlines the comparison the comment at `:24` points at.
- Payoff: 1537 bytes parsed on every race session. #6961 (the pure core) is closed. Nothing in `js/` calls it.
- Fix: call `tierFor` / `better` from `SessionRecords.finish`, or drop the file from `LAZY_RACE_SESSION` until that call exists. Keep `tests/unit/medal-ledger.test.mjs` with the module.
- Test: `tests/unit/medal-ledger.test.mjs`. A wiring change also needs the session-records medal-keep test.
- Risk: #6884 is still an open roadmap and the fourth tier id `apex` is marked provisional for it. Taking the file out of the player bundle is the safe cut. Deleting the math is not, if that roadmap item is about to use it.
- Collides: none found.

### 3. Car3D.buildComplete is only the body-style test

- What/where: `js/car/car3d.js:2897`.
- Mechanism: `lsp_callers Car3D.buildComplete` = 0 in `js/`. `lsp_references` = definition plus the export at `:2918`. `lsp_symbols buildComplete` = one function. The game uses `Car3D.build` (`lsp_callers` = 9 uses in 5 files). The caller outside `js/` is `tests/unit/body-styles.test.mjs:30`.
- Payoff: 984 bytes (lines 2897–2916). `car3d.js` is on the page shell (`FULL`, tier label `garage`). The flap builders stay; this function only appends them after `build()`.
- Fix: point the body-style audit at `build()`, or append flaps inside the test, and drop the export.
- Test: `tests/unit/body-styles.test.mjs`.
- Risk: that test audits every body through `buildComplete`, so the flaps have to already be in `build()` or the test mesh changes.
- Collides: none found.

### 4. SceneryThemes.variant has no caller

- What/where: `js/track/scenery/themes.js:74`.
- Mechanism: `lsp_callers SceneryThemes.variant` = 0 semantic uses. The `.variant` text hits are other objects. `SceneryThemes.resolve` is live (`js/track/scenery/build-props.js:601`). `Hash32.fnv1a` has 11 calls in other files, so deleting `variant` does not strand the hash.
- Payoff: 244 bytes. The file is `LAZY_TRACK_BUILD`, not the boot shell. The `THEMES` table is live through `resolve`. The ledger's "variants tables" note is this function, not the palette table.
- Fix: delete `variant` and drop it from the return.
- Test: scenery theme contract, plus one `verify-track` if a circuit theme resolves.
- Risk: low. A later deterministic model pick would add the function back at the call site.
- Collides: none found. Not on #8333.

## Checked, not ranked

- `MeshDetail.subdivide` (`js/render/shared/mesh-detail.js:570`, 4503 bytes) and `simplify` (`:1010`, 12272 bytes with `addPlane` / `qEval`) have 0 uses outside the file and ship in `LAZY_TRACK_BUILD`. Already #8332 row 4. `bevel` (`:763`) is live from `js/car/car-hero.js:192`. Shared helpers (`bbox`, `normals`, `wedges`) stay.
- `Puddles` (`js/render/shared/puddles.js`, 5240 bytes) has no `js/` caller. It is already `LAZY_AGENT` only, and the file header plus `tools/manifest.cjs:1042` say the shaders hand-copy it and the unit test pins `K`. Not a player byte.
- `Ghost.at`, `GhostShare.at`, `bestTime`, and `timeAt` are live. `js/game.js:8248` calls `replayGhost.at`, and `replayGhost` is `GhostShare.hasGuest() ? GhostShare : Ghost`. `js/ui/results-sheet.js:701` calls `replayGhost.bestTime()`. HUD delta uses `timeAt` on that same object.
- `CarMesh.getBoostFlame` is live at `js/car/car-draw.js:1151`. The ledger line that still calls it unused is stale.
- `LiveryTex.ALT_INSIDE` is an empty table on purpose (comment at `:626`). `CarMaterials.FINISH_RESERVED` is the finish-id contract. `ATTACH_WEBGPU = false` in `js/xr/xr-session.js:24` is the latch that keeps ENTER VR on WebGL2.
- `TrackGeom.lightIndex` (`js/track/core/geom.js:469`) and `TrackMesh.buildTerrain` (`js/track/core/mesh.js:1096`) have 0 external callers, but each is a thin wrapper. `lightBinSteps` and `buildTerrainSteps` are the live bodies.
- `js/audio/stub.js` is the boot stand-in until `ensureAudio()`. Not dead.
- Copied `carPark` / `emitOpenStand` helpers under `js/circuits/scenery/` are live per circuit and lazy. That is a gardener carve, not unused code.
- In-file exports (`Parts.worksMods`, `farRivalBodyReady`, `Scopes.ids`, `DevFlags.names`, `I18n.dir`, and the rest of the one-line unexports) do not remove a body a player runs.

Tools used: lsp 424 · grep 155 · read 169 · subagents 8
