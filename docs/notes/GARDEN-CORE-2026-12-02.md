# GARDEN-CORE — structure survey of physics, car, input, core

Kind: gardener survey (no behaviour change) · 2026-12-02 · read-only

Deploy tip read: `a5a27ba0cf4625cabe6f68a56f191f9c4ab668d0` (`claude/f1-game-project-26h3ng`, merge of #8322).

Slice: `js/physics`, `js/car`, `js/input`, `js/core`. Focus: coupling through `G`, state on the wrong owner, copied helpers, a file doing many jobs. Not bugs, perf, or dead code.

Filed as a comment on the open gardener backlog **#7151** (the folded home of #6454, #6482, #6483, #6608). No open issue carries `source:gardener`. Rows already on #7151 are under Known, not re-ranked.

Only rows re-read on this tip rank. A number about a JS symbol cites the apex-lsp query.

## Ranked

Payoff is structure pain removed. Risk is a behaviour change hiding in the move. An open PR on the file waits.

### 1. One ink rule for livery paint

- What/where: `js/car/liverytex.js:174-180` (`lin`, `lum`, `contrast`) and `js/car/livery-design.js:54-71` (`lumArr`, `contrastArr`, `pickOnArr`). The design file's comment says it repeats the liverytex WCAG floor so it can avoid editing `liverytex.js`, citing closed #3455.
- Hurts: two luminance stacks. The ratio line matches (`(max+0.05)/(min+0.05)`). `lumArr` returns null for a short array; `lum` does not. `pickOn` (`liverytex.js` worst-score loop) and `pickOnArr` filter candidates differently.
- Payoff: the next ink tweak lands once. Player-visible only if a later edit updates one copy.
- Shape: one helper module beside `js/car/liverytex.js`, or export `lum` / `contrast` from `LiveryTex` and pass them into `LiveryDesign`. Keep the null guard. Do not silently drop it.
- Pin first: cover-legibility / livery layout tests on a fixed RGB pair, including a short array.
- Risk: med. The null guard is a real difference.
- Collides: no open PR touches these files (18 open PRs checked 2026-12-03).

### 2. Parts catalog is not the resolver

- What/where: `js/car/parts.js:8` `CATALOG` through the option tables; `resolveSetup` at `js/car/parts.js:893`; `getMods` follows. File is 1079 lines.
- Hurts: a data table and the legality/setup resolver share one module, so a catalog edit rebuilds the resolver's home.
- Payoff: career and garage data changes stop landing in the resolution functions.
- Shape: a new catalog module beside `js/car/parts.js` holds `CATALOG`, `STYLES`, `DEFAULTS`, `FACTORY_PRESETS`, `VISUAL_FIELD_REGISTRY`. `parts.js` keeps `resolveSetup` / `getMods` and reads the catalog.
- Pin first: `tests/unit/career-parts-regs.test.mjs` and the existing parts-resolution tests, before the move.
- Risk: med. Visual-tier fields and `equivalent` lookup sit on the catalog objects the resolver walks.
- Collides: none.

### 3. Debris mesh builders still live in the physics world

- What/where: `js/physics/debris-world.js:1211-1242` (`shardGeom`, `marbleGeom`, `coneGeom`, `panelGeom`, `_pools`). `draw` at `:1243` already calls `DebrisDraw.drawPool`.
- Hurts: the Rapier/WASM module still owns the box/cone meshes. `lsp_references shardGeom files:true` = 2 refs, both in `debris-world.js` (the def and `_pools`).
- Payoff: `debris-draw.js` becomes the only mesh home; the world module keeps bodies and the gameplay reads (`marbleGrip`, `hazards`).
- Shape: move the four geom builders and `_pools` into `debris-draw.js`. `DebrisWorld.draw` passes the body lists and the tier cap.
- Pin first: debris instancing / pool-cap tests (draw counts, not a screenshot).
- Risk: med. `draw` also reads `G.gfx` for the cap. Pass the cap in; do not add a new `G` member.
- Collides: none.

### 4. `passSideBonus` is scored only by the corridor

- What/where: `js/physics/ai-drive.js:1615` `passSideBonus`. Caller: `js/physics/ai-corridor.js:89` (`AiDrive.passSideBonus`). `lsp_callers passSideBonus files:true` = 1 use in 1 file.
- Hurts: the lane score lives on the 1737-line drive module. `otSide` (`ai-drive.js:1598`) does **not** move with it: `lsp_references` at `:1598` = 4 refs, all in `ai-drive.js` (`otPull` at `:774`, `passSideBonus` at `:1618`, export at `:1726`).
- Payoff: corridor scoring sits with `candidate` / `choose`. `otSide` stays for `otPull`.
- Shape: move `passSideBonus` into `ai-corridor.js`; call `AiDrive.otSide`.
- Pin first: a corridor `choose` characterization (left/right score with and without `kTurn`).
- Risk: low for the move. The bonus weights (0.8 / 0.3) stay byte-identical.
- Collides: no open PR on these files. Serial with unlaunched #7151 lines #7125 and #7126, which edit other regions of `ai-drive.js`. This range is `:1598-1619`, outside the #7126 trail block (`873-1130`).

### 5. `aeroCornerSpeed` is copied byte for byte

- What/where: `js/physics/brake-cue.js:26-29` and `js/audio/driving-cues.js:35-38`.
- Hurts: `lsp_symbols aeroCornerSpeed` = 2 defs. `lsp_definition body:true` on both: same four lines (`latMax` floor, radius cap 2000, the downforce denominator, the `sqrt` fallback).
- Payoff: one corner-speed formula. Small, and safe.
- Shape: one function on `PhysicsConsts` (or a tiny pace helper both already can see). Each file keeps a one-line wrapper if the local name matters.
- Pin first: a unit table of `(radius, latMax, df, vTop)` including `den <= 0` and `vc > vTop`.
- Risk: low. Bodies match.
- Collides: none. #7151 line #7125 names other lines in both files (`brake-cue.js:94-106`, `driving-cues.js:187-192`). Do this in that batch or after it, not as a conflicting diff.

### 6. Two ghost validators, on purpose different

- What/where: `js/car/ghost.js:215` `valid` and `js/car/ghost-share.js:31` `validGhost`.
- Hurts: the share check adds `MAX_SAMPLES`, time slack, `MAX_S` / `MAX_AVG_SPEED`, lap-length bounds, `MAX_T`, and `MAX_X`. The local check is monotonic arrays and a positive time. Same shape, stricter guest path.
- Payoff: one monotonic-array helper, with the share caps staying in `validGhost`. Stops a "cleanup" from rejecting stored ghosts or accepting a hostile link.
- Shape: `validatePoseTrace(g)` for the shared array/time checks. `validGhost(g, def)` calls it, then the caps. Do not make `valid` run the caps.
- Pin first: ghost-share envelope tests plus a local ghost that would fail `MAX_X` / lap bounds and must still load.
- Risk: med if the two get merged into the strict one.
- Collides: none.

### 7. Wheel settings and wheel dynamics are one module

- What/where: `js/physics/wheel-state.js:39-44` `readFlag` / `writeFlag` (`localStorage` for `apex26.wheelAssist`, `brakeThermal`, `wheelState`). Axle torque is `axleStep` at `:195`.
- Hurts: assist persistence and the per-axle step share the module. The flags bypass `GameStore` (that raw-`localStorage` spread is already #7151 / #6454 row 7; this row is the job split, not a new gateway).
- Payoff: a settings edit stops sitting in the torque step.
- Shape: a new settings module beside `js/physics/wheel-state.js` for the three keys and `assistLevel`. `wheel-state.js` keeps `axleStep` / `stepPlayer`. Key strings stay.
- Pin first: `tests/unit/wheel-state.test.mjs`.
- Risk: med. Boot reads the flags before the first step.
- Collides: none. Serial with #7151 line #7124, which also edits `wheel-state.js` (smoothstep re-point).

### 8. `FACE_DROP` is typed twice

- What/where: `js/physics/collide.js:287` and `js/physics/wall-end-face.js:19`, both `const FACE_DROP = 1.5`. The collide comment calls it WallEndFace's threshold. `WallEndFace` returns only `{ apply }` (`wall-end-face.js:57`), so the constant is not shared.
- Hurts: `lsp_symbols FACE_DROP` = 2 defs. Values match today.
- Payoff: the end-face threshold has one home.
- Shape: export `FACE_DROP` from `WallEndFace`. Collide reads it. Do not fold the post-shove logic in the same PR.
- Pin first: pit-entry / end-face characterization (Monaco, Monza). The constant stays 1.5.
- Risk: low.
- Collides: none. Serial with #7124, which edits `collide.js`.

### 9. CAM hold is 340 ms in three places

- What/where: `js/camera/mode-switch.js:42` `HOLD_MS = 340`. `js/input/input.js:58` `CAM_MENU_HOLD_MS = 340` (comment: "mode-switch.js HOLD_MS's twin"). `js/input/phone-pad-page.js:11` the same literal (comment names `HOLD_MS`).
- Hurts: a text twin, three sites. Changing the picker hold means finding all three.
- Payoff: one constant. No player change while it stays 340.
- Shape: export `HOLD_MS` from `CamModes` / `mode-switch.js`. Input and the phone pad read it.
- Pin first: CAM tap cycles, CAM hold opens the picker (existing mode-switch coverage) on pad and on the phone page.
- Risk: low.
- Collides: none. #7151 input lines #7136–#7138 also edit `input.js` and `phone-pad-page.js`. Land this with #7138 or after it.

### 10. Traits default literal is copied, and the header is stale

- What/where: `js/physics/ai-drive.js:14-17` `_traits` and `js/physics/ai-strategy.js:11-14` the unbound `traitsOf` fallback. Ten fields, same numbers. `ai-strategy.js:2-3` still says AiDrive re-exports the strategy names.
- Hurts: the fallback comment (`ai-strategy.js:8-9`) says a missed `bindTraits` must not invent a third grid, so the copy is deliberate. The header is not: `lsp_references AiStrategy.bindTraits files:true` = 3 refs in 2 files (`ai-strategy.js`, one use in `ai-drive.js`). Strategy is not re-exported back.
- Payoff: one frozen default object. The stale sentence stops the next reader undoing #7247.
- Shape: `TRAITS_DEFAULT` owned next to `traits()`. Strategy's fallback returns a copy of it. Fix the header comment in the same PR. Do not change the numbers.
- Pin first: `tests/unit/ai-drive.test.mjs` on `traits({})` and on strategy before `bindTraits`.
- Risk: low.
- Collides: none. Same serial note as row 4 (`ai-drive.js` is on #7125 / #7126).

### 11. `shortKey` dropped the string guard

- What/where: `js/core/store.js:345` `k.indexOf("apex26.")` with no `typeof` check. `js/core/save-schema-registry.js:10-11` requires `typeof k === "string"` first. `lsp_symbols shortKey` = 2 defs.
- Hurts: two prefix strippers. A non-string throws in the store and is returned unchanged by the registry.
- Payoff: one `normalizeKey`. Small.
- Shape: store calls the registry helper (it already calls `SaveSchemaRegistry.family`). Keep the `typeof` guard.
- Pin first: `tests/unit/save-sections-6602.test.mjs` plus a non-string key.
- Risk: low if every store caller passes a string. Confirm before deleting the guard.
- Collides: **#8300** touches `js/core/store.js`. Do not start until it lands.
- Left beside it, not a second row: `LEGACY_MIRROR` (`store.js:462`) and `LEGACY_AUTHORED` (`:469`) are the documented fallback for a key the registry does not know (`store.js:353-356`), pinned equal on registry keys by `save-sections-6602.test.mjs`. Do not delete them in the `shortKey` PR.

### 12. `snapProg` is two predicates — pin this, do not open a PR

- What/where: `js/physics/ai-drive.js:924` `o._snapProg ?? o.prog`. `js/race/race-control.js:754` `Number.isFinite(o._snapProg) ? o._snapProg : o.prog`. `lsp_symbols snapProg` = the function and the const (plus the unrelated `_snapProg` stamp fields).
- Hurts: `??` keeps `NaN`. `Number.isFinite` does not. A non-finite stamp would move the AI trail and the safety-car queue differently.
- Payoff: the #7126 extraction (`ai-drive.js` 873-1130, which already contains `:924`) must not "tidy" this into one spelling without a recorded choice.
- Shape: no new carve. Add a pin to the #7126 line: both readers, one `NaN` input, both current results written down. Unifying is a behaviour change and is Bryce's call.
- Pin first: that table, in the #7126 characterization commit.
- Risk: high if unified silently. Low if it stays a pin.
- Collides: **#8278** and **#8282** both touch `js/race/race-control.js`.

## Known, still the live shape (not re-filed)

- #7136 `input.js` pad-calibrate carve and the missing per-file ratchet. #7137 one edge-action table. #7138 one digital axis and one OneEuro. #6482 row 12 four pad predicates whose throttle order differs: record, do not unify.
- #7124 `M4.smoothstep`, tyre `finishLoad`, wall-scrub into `WallClamp`. #7125 one `V0` / `inPits` / `PC` fallback names. #7126 trail/yield/hazard block. #7127 `TyreThermal` and the wet/aquaplane block out of `tyre-model.js`.
- #6483 row 4 `Car3D.AXLES` / `CarWheels` radius (still `WHEEL_R = 0.34` at `js/car/car-wheels.js:7`, literal `0.34` still passed in `car3d.js` `buildOne`). Row 5 `car-mesh.js` telemetry block (still inline; `_retroMotionReduced` at `car-mesh.js:975` sits inside it). Row 11 car-draw wheel block ~1850-2191. Refreshed: the same wheel-opts literal (`roughness: 0.55`) is at `car-draw.js:1616`, `:2190`, and `:2317`. `:2190` is inside that row; the other two are the same object just outside it. **#8325** has `car-draw.js` open, so do not start it.
- #6454 row 12 `car3d.js` `buildOne` is still one function (`car3d.js:245` through the end of the ~2929-line file).
- #6482 row 7 `lazy-bundles.js` `*Loaded` sets and ready flags. **#8281** has `lazy-bundles.js` open.
- #7130 one-consumer `G` callbacks (`incident-sim.js` and the named five). `champGrid` stays a getter.
- `M4.clamp` / `lerp` / `isObj` are already consolidated. Do not reopen them.

## Looked at, not a row

- `DrivingCues.create` from `js/input/steer-tuning.js:172` and `js/game.js:91`. `driving-cues.js:112-114` says the steer-tuning call lands on the LAZY_AUDIO stub and `onAudioReady` is the real module's first `create`. That is the documented handoff, not a second live owner, until a boot trace shows the real `create` running twice.
- `PhysicsConsts.tyrePeakX` (`js/physics/consts.js:293-295`) reads `TyreModel.CURVE_PEAK_X` at call time. The comment is the load-order and bare-VM guard. Leave it.
- `PlayerForces.step` is the tyre integration `updateCar` was not supposed to be split into. Not a carve.
- `js/car/ghost.js` and `js/car/input-ghost.js` both name `byteLength`, `loadStore`, and `scheduleSave`. Bodies do not match (`GameStore` vs `localStorage`, different save arming). Not a copy.
- `steer-tuning.js` writing `G.PACE` / `G.YAW_*` / `G.STEER_*` is the settings bridge onto the game.js tunables. Those stay `let`s in game.js. `lsp_references G.PACE files:true` was reported as 6 files by the check pass, so it is not one module's private state.
- Reduced-motion is spelled in `game.js` (~912), `car-draw.js:1602`, and `car-mesh.js:975`. The car-mesh site is inside the known telemetry row. `car-draw.js` is open on #8325. `game.js` is open on #8278, #8281, and #8294.

## Census

`node tools/check/ratchets.mjs --json` was not run. Slack-0 on `car3d.js` is the existing #6454 row 12 fact, not a new measurement.

Re-measure-by: 2027-01-03

Tools used: lsp 158 · grep 89 · read 120 · subagents 9
