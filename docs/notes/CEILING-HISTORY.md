# Ceiling history — the module-size ratchet, 2026-08 → 2026-09-03

## 2027-01-02 — PR #<n> (cursor/menu-dpad-carry-16506): Issue #16506 menu D-pad carry and phone tilt handoff

`(tree) eagerCodeBytes` 4215544 → **4215852** (+308). Deliberate raise past the absorb: menu-close consume for remapped standard D-pad drive bindings, roll-less remote sample and remote expiry clearing the shared tilt filter (#16506).
Fragment: `ratchets.d/cursor--menu-dpad-carry-16506.json`.

## 2027-01-02 — PR #16686 (cursor/sc-tyre-wear-16674): #16674 caution wear, the declared mark, and the racing loadK

`(tree) eagerCodeBytes` grows by **731 B**. Inside the 5,000 B absorb (D-036): caution wear in the tyre model, the declared `_scCaution` mark, and the racing `loadK` learned in `replan` (#16674).
Fragment: `ratchets.d/cursor--sc-tyre-wear-16674.json`.

## 2027-01-01 — PR #<n> (cursor/grouped-pause-16675): optional grouped Pause menu (#16675)

`(tree) eagerCodeBytes` 4206144 → **4209688** (+3544). Inside the 5,000 B absorb (D-036): the MENU row, arrange of the real pause buttons, and the finger-down guard in `js/ui/pause-opts.js`, plus the `pauseMenu` setting in Appearance Studio and its backup row in `js/ui/settings-export.js`.
Fragment: `ratchets.d/cursor--grouped-pause-16675.json`.

## 2027-01-01 — PR #16608 (claude/grouped-home-16462): optional grouped Home menu (#16462)

`(tree) eagerCodeBytes` 4192103 → **4195468** (+3365). Inside the 5,000 B absorb (D-036): the door moves and their finger-down guard in `js/ui/title-menu.js`, the setting in `js/ui/appearance-studio.js` and its backup row in `js/ui/settings-export.js`, and the two scripts in `index.html` that load `css/home-grouped.css` and arrange Home before first paint. The blocking CSS ceiling did not move: that sheet loads only when Grouped is on.
Fragment: `ratchets.d/claude--grouped-home-16462.json`.

## 2026-01-01 — PR #16368 (cursor/tuner-footer-chips-16352-f739): #16352 editor-workspace static DONE, 4-tap floor, chip wrap

`css/tuner.css lines` 1590 → **1672** (+82). Deliberate raise past the absorb: lighting/camera edit keeps FOG WARM/COOL above static DONE at atmosphere scroll top; rows keep a 4-tap floor; portrait lighting/camera EDIT stays 46svh so free-camera controls clear at UI SIZE 150; preset/copy chips wrap at `--tap-paint` (#16352).
Fragment: `ratchets.d/cursor--tuner-footer-chips-16352-f739.json`.

## 2026-12-31 — PR #16519 (claude/livery-camera-practice-hint-16458): livery tabs frame their area, and the checkpoint hint (#16458)

`(tree) eagerCodeBytes` 4174968 → **4175115** (+147). Deliberate raise past the absorb: the checkpoint panel's hint naming ARM PRACTICE, in `js/ui/experience.js` (#16458 m3).
Fragment: `ratchets.d/claude--livery-camera-practice-hint-16458.json`.

## 2026-12-31 — PR #16467 (cursor/free-cam-valuetext-16322): #16322 free-cam slider aria-valuetext

`(tree) assertPinsAll` 11754 → **11755** (+1). Deliberate raise past the absorb: one assert in the new free-cam a11y unit test (#16322).
`(tree) eagerCodeBytes` 4173250 → **4173298** (+48). Deliberate raise past the absorb: `paintSlider` sets `aria-valuetext` from the visible label (#16322).
Fragment: `ratchets.d/cursor--free-cam-valuetext-16322.json`.

## 2026-12-31 — PR #16277 (cursor/track-designer-message-16203): a failed Track Designer load is told on its title door (#16203 U1)

`(tree) eagerCodeBytes` 4171403 → **4172111** (+708). The door shows COULD NOT OPEN — TAP TO RETRY on its own label, speaks it, and puts the label back on the next tap or a load by another route (`doorFail` in `js/editor/custom-tracks.js`). `#announce` is painted under the title, and a saved cinematic camera drops its lines.
`(tree) assertPins` 9010 → **9011** (+1), `(tree) assertPinsAll` 11746 → **11747** (+1). The screen-reader name of the door after a failed load.
Fragment: `ratchets.d/cursor--track-designer-message-16203.json`.
## 2026-12-31 — PR #16358 (cursor/guest-safety-car-16274-e0f6): guest SC skill follows host when local CAUTIONS off (#16274 R1)

`(tree) eagerCodeBytes` 4171403 → **4171454** (+51). Deliberate raise past the absorb: syncScSkill keeps host SC state for networked guests when local CAUTIONS is off.
Fragment: `ratchets.d/cursor--guest-safety-car-16274-e0f6.json`.
## 2026-12-31 — PR #<n> (cursor/photo-studio-fit-16188): Photo Studio panel-aware car frame offset (#16188 P2)

`js/ui/photo-studio-ui.js lines` 1198 → **1232** (+34). Deliberate raise past the absorb: `viewRect`, `frameFreePane`, and `carFrameSideMeters` for circuit framing against the live panel (#16188).
`(tree) typeofGuards` 2408 → **2409** (+1). Deliberate raise past the absorb: export the frame helpers on `PhotoStudioBody` for unit tests (#16188).
Fragment: `ratchets.d/cursor--photo-studio-fit-16188.json`.

## 2026-12-30 — PR #15858 (cursor/ci-wait-guard-w23-e93-6d4b12): 15756 brief ROOM line pins ci-watch --once

`(tree) assertPins` 8960 → **8962** (+2). Deliberate raise past the absorb: brief-sizing ROOM/orchestrator-brief pins for `--once --failures-only --tests` (#15756 review).
`(tree) assertPinsAll` 11687 → **11689** (+2). Deliberate raise past the absorb: same brief guard carve-out pins (#15756).
Fragment: `ratchets.d/cursor--ci-wait-guard-w23-e93-6d4b12.json`.

## 2026-12-30 — PR #<n> (cursor/settings-rival-energy-tear-81c01d): 15659: settings search rival energy page, TEAR aliases, helmet visor help

`(tree) assertPins` 8966 → **8970** (+4). Deliberate raise past the absorb: settings-search and cockpit-wheels pins for rival energy routes, TEAR search, and helmet visor help (#15659).
`(tree) assertPinsAll` 11686 → **11690** (+4). Deliberate raise past the absorb: same (#15659).
`(tree) eagerCodeBytes` 4114882 → **4115071** (+189). Deliberate raise past the absorb: settings-export search tuples and helmet visor help copy (#15659).
Fragment: `ratchets.d/cursor--settings-rival-energy-tear-81c01d.json`.
## 2026-12-30 — PR #<n> (cursor/drill-card-boost-17320c): phone drill cards clear the touch dock

`css/overlays.css lines` 2105 → **2122** (+17). Deliberate raise past the absorb: phone dock stand-off for LEARN / steward drill cards (#15665; three short selectors).
Fragment: `ratchets.d/cursor--drill-card-boost-17320c.json`.

## 2026-12-25 — PR #<n> (cursor/agent-instructions-15016-3b3e): #15016 Codex shell guard reason passthrough + delegate exit-2 assertion

`(tree) assertPins` 8947 → **8949** (+2). Booked unbooked pins: cross-tool-guards Codex shell adapter reason asserts (#15016).
`(tree) assertPinsAll` 11656 → **11659** (+3). Booked unbooked pins: same guard delegation tests (#15016).
Fragment: `ratchets.d/cursor--agent-instructions-15016-3b3e.json`.
## 2026-12-25 — PR #<n> (cursor/overtake-chip-14970-5882): #14970 OT chip reasons and pit-lane grant hold

`js/ui/hud.js codeLines` 850 → **856** (+6). Deliberate raise past the absorb: Time Trial, qualifying, and held-grant Overtake chip readout branches (#14970 R9–R10).
`js/ui/hud.js lines` 1279 → **1286** (+7). Deliberate raise past the absorb: same OT chip reason ladder and aria paths (#14970).
`(tree) assertPinsAll` 11652 → **11653** (+1). Deliberate raise past the absorb: three hud-feel pins and one overtake-mode pit-grant pin (#14970).
`(tree) eagerCodeBytes` 4102644 → **4103052** (+408). Deliberate raise past the absorb: hud.js chip ladder, overtake-mode raceGate arm split, game.js arm arg (#14970 R11).
Fragment: `ratchets.d/cursor--overtake-chip-14970-5882.json`.
## 2026-12-26 — PR #<n> (cursor/restore-career-formatting-15183-p2): Restore remaining career/custom-team newlines after #15168 join (#15183 p2)

`(tree) eagerCodeBytes` 4104867 → **4105099** (+232). Deliberate raise past the absorb: re-expanded joined lines in `js/career/career.js` and `js/career/custom-team.js` with identical acorn token streams to deploy tip (#15183 part 2).
Fragment: `ratchets.d/cursor--restore-career-formatting-15183-p2.json`.

## 2026-12-25 — PR #<n> (cursor/restore-career-formatting-15183): Restore career.js and custom-team.js whitespace after PR #15168 line-join ratchet trim (#15183)

`(tree) eagerCodeBytes` 4102388 → **4102505** (+117). Deliberate raise past the absorb: re-expanded pre-join newlines and comments in `js/career/career.js` and `js/career/custom-team.js` with identical acorn token streams (#15183).
Fragment: `ratchets.d/cursor--restore-career-formatting-15183.json`.

## 2026-12-25 — PR #<n> (cursor/desktop-polish-14958-c50e): desktop polish copy, cursors, HUD sizes (#14958)

`(tree) eagerCodeBytes` 4099029 → **4099009** (−20). Fine-pointer wording stayed inside the eager wall after shortening key-bind idle notes (#14958).
Fragment: `ratchets.d/cursor--desktop-polish-14958-c50e.json`.
## 2026-12-25 — PR #<n> (claude/pit-signs-inert-upload-15102): pit-sign repaint keeps the old signs when a WGX upload fails (#15102)

`(tree) eagerCodeBytes` 4104750 → **4104808** (+58). Deliberate raise past the absorb: one check in pit-signs.js `repaint` that refuses WGX's inert token before the old atlas is freed (#15102).
Fragment: `ratchets.d/claude--pit-signs-inert-upload-15102.json`.

## 2026-12-25 — PR #<n> (cursor/layout-newer-guard-947d): Two behaviour tests for #15166 newer layout guards

`(tree) assertPins` 8947 → **8949** (+2). Deliberate raise past the absorb: VM behaviour tests for layout-preset and Appearance Studio newer-layout keeps (#15166).
`(tree) assertPinsAll` 11652 → **11654** (+2). Deliberate raise past the absorb: same two tests (#15166).
Fragment: `ratchets.d/cursor--layout-newer-guard-947d.json`.
## 2026-12-25 — PR #15148 (cursor/layout-future-version-14985): Keep newer-build title, screen, and HUD layouts and tell the player when an edit cannot overwrite them (#14985).

`(tree) eagerCodeBytes` 4102644 → **4103891** (+1247). Within the commit hook's absorb of 5000: future-version guards and player notices in title-layout, screen-placement, hud-layout, hud-arrange, and hud-layout-editor, plus restoring the shipped title paint after a refused newer-layout save (#14985).
`(tree) typeofGuards` 2398 → **2403** (+5). Within the commit hook's absorb of 10: `typeof Log` / `typeof LiveRegion` guards on those same notices (#14985).
Fragment: `ratchets.d/cursor--layout-future-version-14985.json`.

## 2026-12-25 — PR #<n> (cursor/hot-path-alloc-15031-c60a): hot-path alloc #15031: game.js helper+pooled cam ctx, rain-cells cut list, allocation tests

`js/game.js codeLines` 5677 → **5689** (+12). Deliberate raise past the absorb: indexed `rescueCarNear` helper so `updateCarAdvance` allocates no closure Context, plus pooled camera-tuner `{ track, car }` (#15031).
`js/game.js lines` 9818 → **9832** (+14). Deliberate raise past the absorb: same helper and pooled camera context (#15031).
`(tree) eagerCodeBytes` 4099029 → **4099275** (+246). Deliberate raise past the absorb: game.js helper/pool and rain-cells index-write cut list (#15031).
Fragment: `ratchets.d/cursor--hot-path-alloc-15031-c60a.json`.
## 2026-12-26 — PR #<n> (cursor/exit-latches-14962-645c): endRace typeof-guarded VisualShiftCues.clear() beside Droplets.clear() (#14962)

`(tree) eagerCodeBytes` 4102644 → **4102708** (+64). Deliberate raise past the absorb: typeof-guarded `VisualShiftCues.clear()` in `endRace` so a latched shift cue does not survive into results (#14962).
`(tree) typeofGuards` 2398 → **2399** (+1). Deliberate raise past the absorb: the same `typeof VisualShiftCues` guard in `endRace` (#14962).
Fragment: `ratchets.d/cursor--exit-latches-14962-645c.json`.
## 2026-12-25 — PR #<n> (cursor/ers-audio-14969-c0c9): ERS audio Overtake on empty pack and harvest headroom (#14969)

`js/audio/engine.js lines` 2670 → **2671** (+1). Deliberate raise past the absorb: full-pack `decelTarget` clip and replay `otOn` (#14969).
`(tree) eagerCodeBytes` 4096947 → **4096973** (+26). Deliberate raise past the absorb: `ErsLayer` Overtake deploy liveness and harvest headroom (#14969).
Fragment: `ratchets.d/cursor--ers-audio-14969-c0c9.json`.
## 2026-12-25 — PR #<n> (cursor/energy-aero-madrid-14973-ea6e): comment/docs sync and Madrid AERO_ZONE_TURNS (#14973)

`js/agent/agentview.js lines` 2388 → **2401** (+13). Deliberate raise past the absorb: `ersTradeoffText()` builds objective ERS copy from `PhysicsConsts` (#14973 R19).
`js/game.js lines` 9818 → **9819** (+1). Deliberate raise past the absorb: active-aero comment correction only (#14973 R18).
`(tree) eagerCodeBytes` 4096947 → **4096970** (+23). Deliberate raise past the absorb: the agentview helper and comment edits on eager scripts (#14973).
Fragment: `ratchets.d/cursor--energy-aero-madrid-14973-ea6e.json`.
## 2026-12-25 — PR #<n> (cursor/fix-15029-private-copies-442e): TitleFx.mode() owner checks and Dom.fmtLap folds for #15029

`(tree) eagerCodeBytes` 4096947 → **4097348** (+401). TitleFx.mode() owner checks at the REDUCE MOTION copies, plus Dom.fmtLap folds (#15029).
`(tree) typeofGuards` 2386 → **2393** (+7). Same owner checks (`typeof TitleFx`) and Dom presence guards (#15029).
Fragment: `ratchets.d/cursor--fix-15029-private-copies-442e.json`.
## 2026-12-25 — PR #<n> (cursor/desktop-settings-14957-738b): #14957 desktop settings rows (keyboard LATCH, UPSCALE MAX, HUD sample)

`(tree) eagerCodeBytes` 4096947 → **4097613** (+666). Deliberate raise past the absorb: `setThrottleLatch` maps desktop drivers to keyboard gas TOGGLE holdMode (#14957).
Fragment: `ratchets.d/cursor--desktop-settings-14957-738b.json`.
## 2026-12-25 — PR #<n> (cursor/season-lossy-save-notice-0c05): lossy season UPDATE REQUIRED / SESSION ONLY notices, SAVE RETRY read-only refusals, unknown stored season rules (#14981)

`js/game.js codeLines` 5677 → **5686** (+9). Deliberate raise past the absorb: endRace names a refused lossy season save on the results sheet (#14981).
`js/game.js lines` 9818 → **9829** (+11). Deliberate raise past the absorb: same session-only results notice (#14981).
`js/ui/select-screen.js lines` 1473 → **1480** (+7). Deliberate raise past the absorb: season-entry UPDATE REQUIRED and SAVE RETRY skips ended/lossy refusals (#14981).
`(tree) assertPins` 8944 → **8946** (+2). Deliberate raise past the absorb: two new season-cal cases for unknown rules and the visible notice (#14981).
`(tree) assertPinsAll` 11645 → **11647** (+2). Deliberate raise past the absorb: same two season-cal asserts (#14981).
`(tree) eagerCodeBytes` 4098730 → **4099724** (+994). Deliberate raise past the absorb: lossy-rule detection, retry skip, the season notices, and an optional lastLoadLossy call for picker stubs (#14981).
Fragment: `ratchets.d/cursor--season-lossy-save-notice-0c05.json`.
## 2026-12-25 — PR #<n> (cursor/give-back-red-retire-14990): RED give-back freeze, no new debt at red, and retired yellow-watch tick (#14990)

`(tree) eagerCodeBytes` 4096947 → **4097164** (+217). Deliberate raise past the absorb: pass-watch RED freeze, no new debt at level 4, and the yellow-watch caution-level argument (#14990).
Fragment: `ratchets.d/cursor--give-back-red-retire-14990.json`.

## 2026-12-25 — PR #<n> (cursor/issue-14955-desktop-ui-4abc): #14955 desktop title UI fixes

`(tree) assertPins` 8944 → **8945** (+1). Deliberate raise past the absorb: whole-percent `sizeRow` behaviour pin in phone-touch-surface.test.mjs (#14955 R15).
`(tree) assertPinsAll` 11641 → **11642** (+1). Deliberate raise past the absorb: same pin.
`(tree) eagerCodeBytes` 4096558 → **4096552** (−6). Slack tightened on measured tree shrink (no new eager script bytes in this PR).
Fragment: `ratchets.d/cursor--issue-14955-desktop-ui-4abc.json`.
## 2026-12-25 — PR #<n> (cursor/career-planning-14948): #14948 career planning cap, PRESS mateRel, shared sponsor maths

`(tree) eagerCodeBytes` 4096947 → **4096914** (−33). Lowered after sharing sponsor quote/end helpers and dropping the dead PRESS mateRel write (#14948).
Fragment: `ratchets.d/cursor--career-planning-14948.json`.

## 2026-12-25 — PR #15145 (cursor/career-planning-14948): #14948 factory note predicate for capped last season

`(tree) eagerCodeBytes` 4096914 → **4097010** (+96). Deliberate raise past the absorb: exported `excludesFutureInventory()` so the factory hub note uses the same gate as `factory()` on a capped last season (#14948).
Fragment: `ratchets.d/cursor--career-planning-14948.json`.

## 2026-12-25 — PR #<n> (cursor/energy-readouts-14971): Fix rival battery pip and ERS bar during Overtake (#14971)

`(tree) eagerCodeBytes` 4096984 → **4096983** (−1). Rival recent-deploy decay and Overtake-gated ERS bars, paid for by dropping the unused `lap0` field in `hud-rel-energy.js` (#14971).
Fragment: `ratchets.d/cursor--energy-readouts-14971.json`.
## 2026-12-25 — PR #<n> (cursor/photo-studio-storage-14979-0c8c): Photo Studio IndexedDB open timeout, best-effort menu background write, music library reconcile after close (#14979)

`(tree) eagerCodeBytes` 4096558 → **4096595** (+37). Quiet `rawSet` third argument for the menu background write; photo open deadline and MusicLib reconcile stay off the eager wall (#14979).
Fragment: `ratchets.d/cursor--photo-studio-storage-14979-0c8c.json`.
## 2026-12-25 — PR #15108 (cursor/hud-bottom-empty-12a3): #15082 pit strip sync on pit-button tick

`js/ui/hud.js` fragment +codeLines/+lines: `dep.HudLayout?.syncBottomStrip?.()` only when pit WORK/END visibility changes (not every HUD tick; orchestrator ack).
Fragment: `ratchets.d/cursor--hud-bottom-empty-12a3.json` (same file, values grown).
## 2026-12-25 — PR #15108 (cursor/hud-bottom-empty-12a3): #15082 helmet empty bottom strip collapse

`css/hud.css codeLines` 2445 → **2447** (+2). Deliberate raise past the absorb: `.hud-bottom[data-empty]` collapse rule (#15082).
`css/hud.css lines` 2743 → **2746** (+3). Deliberate raise past the absorb: same strip plate fix.
`js/ui/hud-layout.js lines` 1266 → **1292** (+26). Deliberate raise past the absorb: `bottomStripEmptySync()` after layout apply (#15082).
`(tree) eagerCodeBytes` 4094861 → **4095617** (+756). Deliberate raise past the absorb: bottom-strip occupancy sync and unit harness.
`js/ui/hud.js codeLines` fragment +1 / `lines` +1: `dep.HudLayout?.syncBottomStrip?.()` only when pit WORK/END hidden state changes (#15082 orchestrator ack).
Fragment: `ratchets.d/cursor--hud-bottom-empty-12a3.json`.
## 2026-12-25 — PR #<n> (cursor/issue-14986-fav-input-ghost-253f): #14986 favStored + InputGhost.flush on SAVE RETRY

`js/ui/select-screen.js lines` 1471 → **1473** (+2). Deliberate raise past the absorb: `favStored()` split from display-only `favList()` and `InputGhost.flush()` beside pose Ghost on SAVE RETRY (#14986).
`(tree) eagerCodeBytes` 4096558 → **4096648** (+90). Deliberate raise past the absorb: same select-screen durability and favourites fix.
`(tree) typeofGuards` 2386 → **2387** (+1). Deliberate raise past the absorb: `InputGhost` typeof guard in `retrySave`.
Fragment: `ratchets.d/cursor--issue-14986-fav-input-ghost-253f.json`.
## 2026-12-25 — PR #<n> (cursor/garage-storage-14983-5e97): #14983 garage storage: session livery pick, setup-trial recover guard, custom livery read sanitiser

`(tree) eagerCodeBytes` 4096558 → **4096871** (+313). Deliberate raise past the absorb: `saveLiveryId` session write path, `getCustomLiveries` read sanitiser, and setup-trial recover key guard (#14983).
`(tree) typeofGuards` 2386 → **2387** (+1). Deliberate raise past the absorb: `SettingsExport._core.cleanLivery` typeof guard on the custom-liveries read path (#14983).
Fragment: `ratchets.d/cursor--garage-storage-14983-5e97.json`.
## 2026-12-25 — PR #<n> (cursor/daily-share-class-15121): #15121 evening/weekly guard on APXC1 ~open

`(tree) eagerCodeBytes` 4097196 → **4097246** (+50). Deliberate raise past the absorb: refuse `~open` without a day in `lapBody` and only encode class when `shareOpts.day` is set (#15121).
Fragment: `ratchets.d/cursor--daily-share-class-15121.json` (combined +299 on branch).

## 2026-12-25 — PR #<n> (cursor/daily-share-class-15121): #15121 APXC1 lap link ~open for open-setup Daily share card

`(tree) eagerCodeBytes` 4096947 → **4097196** (+249). Deliberate raise past the absorb: optional fourth `~open` field on APXC1 lap codes and openDaily mode in `share-code.js` / results-sheet encode (#15121).
Fragment: `ratchets.d/cursor--daily-share-class-15121.json`.

## 2026-12-25 — PR #<n> (cursor/myteam-season-goal-14946-9530): #14946 MY TEAM season goal, promise, and team tier

`(tree) eagerCodeBytes` 4094861 → **4094762** (−99). Lowered after MY TEAM winter goal redraw, start ambition lock, and identity-tier deal pricing, paid for by sharing `copyOwn` and equivalent shorter copies in `career.js`.
Fragment: `ratchets.d/cursor--myteam-season-goal-14946-9530.json`.
## 2026-12-25 — PR #15110 (cursor/xr-backend-pin-stash-444a): #14987 damaged VR renderer stash and ENTER VR rollback

`(tree) eagerCodeBytes` 4096558 → **4096874** (+316). Deliberate raise past the absorb: the damaged-stash check, the shared `readPins()` and the rollback of a half-written pin in `xr-boot.js` (#14987).
Fragment: `ratchets.d/cursor--xr-backend-pin-stash-444a.json`.
## 2026-12-25 — PR #<n> (cursor/pause-haptics-physics-5c9d): VS FRIEND pause gates wall/lock-up/rear-slide haptics (#15033)

`(tree) eagerCodeBytes` 4094861 → **4095033** (+172). Deliberate raise past the absorb: `_wallCtx.paused` wiring plus pause haptic gates in `player-forces.js` / `wall-clamp.js` (#15033).
Fragment: `ratchets.d/cursor--pause-haptics-physics-5c9d.json`.

## 2026-12-25 — PR #<n> (cursor/suppress-sc-tyre-cue-14992-1e14): RaceControl tyresOn port + syncScSkill wear gate (#14992)

`(tree) eagerCodeBytes` 4082668 → **4082789** (+121). Deliberate raise past the absorb: `tyresOn` on the RaceControl port and the safety-car weave cue guard in `race-control.js` (#14992).
Fragment: `ratchets.d/cursor--suppress-sc-tyre-cue-14992-1e14.json`.
## 2026-12-25 — PR #15035 (cursor/race-hud-desktop-hover-14951): #14951 race HUD desktop hover and key-bound titles

`css/hud.css codeLines` 2422 → **2434** (+12). Deliberate raise past the absorb: fine-pointer hover/active and mirror outline rules (#14931 R1–R3).
`css/hud.css lines` 2718 → **2730** (+12). Deliberate raise past the absorb: same hud-layer chrome cues.
`(tree) assertPins` 8933 → **8938** (+5). Deliberate raise past the absorb: #14951 title and boot-order pins in `hud-feel.test.mjs`.
`(tree) assertPinsAll` 11625 → **11631** (+6). Deliberate raise past the absorb: same.
`(tree) eagerCodeBytes` 4082668 → **4085223** (+2555). Deliberate raise past the absorb: HUD hover/title helpers and `refreshHudChromeTitlesFromKeys` on `setKeyMap`.
`(tree) typeofGuards` 2378 → **2383** (+5). Deliberate raise past the absorb: CamModes/MirrorPass typeof guards in title refresh hooks.
Fragment: `ratchets.d/cursor--race-hud-desktop-hover-14951.json`.
## 2026-12-25 — PR #15084 (cursor/pit-garage-team-identity-14964): the built pit row is compared with MY TEAM (#14964)

`(tree) eagerCodeBytes` +1342. Deliberate raise past the absorb: `rowRev()` / `rowStale()` in custom-team.js, read by `builtWorldFits`, `menuKey` and `buildKey`, and the pit-sign atlas repaint on a logo or SPEED UNITS change (#14964).
Fragment: `ratchets.d/cursor--pit-garage-team-identity-14964.json`.
## 2026-12-25 — PR #<n> (cursor/results-lap-suffix-14995): #14995 results lap suffix with no finisher

`(tree) assertPinsAll` 11625 → **11626** (+1). Deliberate raise past the absorb: classify progress regression in `race-control.test.mjs` (#14995).
`(tree) eagerCodeBytes` 4082668 → **4083223** (+555). Deliberate raise past the absorb: progress-based laps-down in results sheet and `RaceControl.classify` (#14995), including `flagOut` guard for DSQ flag-takers.
Fragment: `ratchets.d/cursor--results-lap-suffix-14995.json`.
## 2026-12-24 — PR #15072 (cursor/governor-maxrenderscale-3f6e): #15057 governor maxRenderScale typeof guard

`(tree) eagerCodeBytes` 4082668 → **4082718** (+50). Deliberate raise past the absorb: `_climbTop` typeof guard in `governor.js` and GLX restore-climb unit test (#15057).
Fragment: `ratchets.d/cursor--governor-maxrenderscale-3f6e.json`.
## 2026-12-25 — PR #<n> (cursor/garage-desktop-panel-14959-92c7): 14959 garage desktop CSS unit checks (camera cap, panel gate, appearance sheet-w)

`(tree) assertPins` 8933 → **8934** (+1). Deliberate raise past the absorb: #14959 desktop garage layout pins (camera cap ≥ five rows, 1728 panel gate, appearance sheet-w wide tier).
`(tree) assertPinsAll` 11625 → **11626** (+1). Deliberate raise past the absorb: same.
Fragment: `ratchets.d/cursor--garage-desktop-panel-14959-92c7.json`.
## 2026-12-24 — PR #<n> (cursor/give-back-per-place-timer-14991-97a0): per-place give-back timers #14991

`(tree) eagerCodeBytes` 4082668 → **4082973** (+305). Deliberate raise past the absorb: per-place `owedT` timers in `sporting-regs.js` and #14991 regression test.
Fragment: `ratchets.d/cursor--give-back-per-place-timer-14991-97a0.json`.


## 2026-12-24 — PR (claude/career-parts-count-14941): #14941 career parts count, next cap, FREE labels

`(tree) eagerCodeBytes` 4082073 → **4082385** (+312). `Career.partsCount()` (the hub's team-scoped Parts owned row), `state().budgetNext` and the FREE / UNLIMITED branches on four price labels; comments already trimmed and `totalOptions` removed, nothing left to extract. `(tree) assertPinsAll` 11625 → **11626** (+1): the garage label test reads two slices of `setup-sheet.js` and runs them in a VM.
Fragment: `ratchets.d/claude--career-parts-count-14941.json`.
## 2026-12-24 — PR #<n> (cursor/daily-grid-share-14884): #14884 daily result grid sector guard and share-code future-day copy

`(tree) eagerCodeBytes` 4081941 → **4082520** (+579). Deliberate raise past the absorb: `bestLapSectors()` PB match gate in daily-challenge and future-daily share toast in share-code (#14884).
Fragment: `ratchets.d/cursor--daily-grid-share-14884.json`.


## 2026-12-24 — PR (cursor/overlay-sectors-order-go-14805): #14805 standingsOrder, go guard, overlay sectors

`js/agent/agentview.js lines` 2369 → **2388** (+19). Deliberate raise past the absorb: `standingsOrder()` for post-flag `field()` / `world()` classification parity.
`js/agent/apex.js codeLines` 1659 → **1661** (+2). Deliberate raise past the absorb: `standingsOrder` wiring and `go()` menu guard (#14805).
`js/agent/apex.js lines` 2384 → **2386** (+2). Deliberate raise past the absorb: same.
`(tree) eagerCodeBytes` 4074979 → **4075014** (+35). Deliberate raise past the absorb: agentview + apex lobby/publisher edits.
`(tree) typeofGuards` 2375 → **2376** (+1). Deliberate raise past the absorb: `RaceControl` guard in `standingsOrder`.
Fragment: `ratchets.d/cursor--overlay-sectors-order-go-14805.json`.
## 2026-12-24 — PR #<n> (cursor/share-firstlap-garage-wording-14806-d932): #14806 hash-retention and garage merge tests

`(tree) assertPins` 8929 → **8931** (+2). Deliberate raise past the absorb: refused #share= retention and garage merge/title pins (#14806).
`(tree) assertPinsAll` 11616 → **11619** (+3). Deliberate raise past the absorb: same three tests plus slotted-career returning case.
`(tree) eagerCodeBytes` 4074996 → **4075063** (+67). Deliberate raise past the absorb: first-lap career slot scan for returning detection.
Fragment: `ratchets.d/cursor--share-firstlap-garage-wording-14806-d932.json`.
## 2026-12-24 — PR (cursor/recover-redflag-leftover-load-14644): #14644 vertLoad/kerbGripSm RESETS rows and VM pins

`(tree) eagerCodeBytes` 4074996 → **4075016** (+20). Deliberate raise past the absorb: RESETS row edits and #14644 VM regression tests in `car-fields-lifetimes-vm.test.mjs`.
Fragment: `ratchets.d/cursor--recover-redflag-leftover-load-14644.json`.

## 2026-12-24 — PR #<n> (cursor/cross-tab-settings-sync-14807): store-cross-tab #14807 foreign-write UI harness

`(tree) eagerCodeBytes` 4074979 → **4077393** (+2414). Deliberate raise past the absorb: five VM-backed foreign-write regression cases in `tests/unit/store-cross-tab.test.mjs` for appearance, a11y, pause, captions and post-fx opts (#14807).
`(tree) typeofGuards` 2375 → **2376** (+1). Deliberate raise past the absorb: the same harness loads five UI modules in isolated contexts.
`(tree) vmSrcLoads` 593 → **594** (+1). Deliberate raise past the absorb: one additional attributed module load in the new tests.
Fragment: `ratchets.d/cursor--cross-tab-settings-sync-14807.json`.

## 2026-12-24 — PR #<n> (cursor/cross-tab-settings-sync-14807): store-cross-tab #14807 foreign-write UI harness

`(tree) eagerCodeBytes` 4074979 → **4077393** (+2414). Deliberate raise past the absorb: five VM-backed foreign-write regression cases in `tests/unit/store-cross-tab.test.mjs` for appearance, a11y, pause, captions and post-fx opts (#14807).
`(tree) typeofGuards` 2375 → **2376** (+1). Deliberate raise past the absorb: the same harness loads five UI modules in isolated contexts.
`(tree) vmSrcLoads` 593 → **594** (+1). Deliberate raise past the absorb: one additional attributed module load in the new tests.
Fragment: `ratchets.d/cursor--cross-tab-settings-sync-14807.json`.

## 2026-12-24 — PR (cursor/career-backup-null-slots-14609-3a33): #14609 save-file-read null-slot regression pins

`(tree) assertPins` 8925 → **8926** (+1). Deliberate raise past the absorb: regression tests for EXPORT ALL null career rows (#14609).
`(tree) assertPinsAll` 11599 → **11600** (+1). Deliberate raise past the absorb: same new test file asserts.
Fragment: `ratchets.d/cursor--career-backup-null-slots-14609-3a33.json`.
## 2026-12-24 — PR (cursor/pitwall-same-stop-announce-14622): 14622 wet replan same-stop announcement regression

`(tree) assertPins` 8925 → **8926** (+1). Booked: one regression loop in `tests/unit/ai-pitwall.test.mjs` for silent 8→8 wet replan.
`(tree) assertPinsAll` 11599 → **11600** (+1). Same test block.
Fragment: `ratchets.d/cursor--pitwall-same-stop-announce-14622.json`.

## 2026-12-24 — PR (cursor/driving-line-wet-grip-14523): driving line wet grip (#14523): WET_GRIP on the existing grip field

`js/game.js codeLines` 5675 → **5677** (+2). Within the 20-line absorb: `drivingLineApi` reads stepped wetness and `TyreModel.weatherGrip`.
`js/game.js lines` 9816 → **9818** (+2). Same two lines.
`(tree) eagerCodeBytes` 4069764 → **4069912** (+148). Within the 5000 absorb: the wet-grip lookup in `drivingLineApi`.
Fragment: `ratchets.d/cursor--driving-line-wet-grip-14523.json`.

## 2026-12-18 — PR #13763 (cursor/paddock-mini-league-13585): Paddock off the boot wall

`js/social/paddock.js` moved to LAZY_RESULTS_SHEET (the title door and `#paddock=` links await `GameResults.ensureLoaded()`; `G.paddock` is a getter). The two entries below are superseded: fragment now `eagerCodeBytes` +1104 (inside the 5000 absorb), `eagerScripts` +0, `typeofGuards` +6 (inside the 10 absorb), `js/game.js` +1 line / +1 gMember.
`(tree) shellNodes` 2356 → **2361** (+5). The one raise left, pending Bryce's `ratchet-raise`: the PADDOCK title door (`button`, icon `svg` + `path`, two label `span`s), the same shape as every other Play row.

## 2026-12-18 — PR #13763 (cursor/paddock-mini-league-13585): Paddock post/join review fixes

`(tree) eagerCodeBytes` 4154287 → **4154785** (+498). Deliberate raise past the absorb: invite staging, local apply on POST TO PADDOCK, review-driven paths in `paddock.js` / results / title-flow.
`(tree) typeofGuards` 2328 → **2329** (+1). Deliberate raise past the absorb: guarded `Paddock.decodeResult` in results sheet.
Fragment: `ratchets.d/cursor--paddock-mini-league-13585.json`.

## 2026-12-18 — PR (cursor/paddock-mini-league-13585): feat(social): Paddock mini-league via links (#13585)

`js/game.js codeLines` 5618 → **5620** (+2). Deliberate raise past the absorb: `G.paddock` getter on the façade.
`js/game.js gMembers` 254 → **255** (+1). Deliberate raise past the absorb: same façade member.
`js/game.js lines` 9745 → **9747** (+2). Deliberate raise past the absorb: `paddock` instance beside `daily`.
`tools/ci/pick-tests.mjs blanketOnlyRoutes` 2 → **3** (+1). Deliberate raise past the absorb: `tools/manifest.cjs` change widens tooling-fast to the full suite.
`(tree) eagerCodeBytes` 4130527 → **4147514** (+16987). Deliberate raise past the absorb: eager `js/social/paddock.js` (logic + dialog UI) plus title/results wiring.
`(tree) eagerScripts` 297 → **298** (+1). Deliberate raise past the absorb: paddock module on the boot wall.
`(tree) gWrites` 293 → **295** (+2). Deliberate raise past the absorb: results/title paddock UI writes.
`(tree) shellNodes` 2356 → **2361** (+5). Deliberate raise past the absorb: PADDOCK title door and paddock CSS/JS tags.
`(tree) typeofGuards` 2318 → **2324** (+6). Deliberate raise past the absorb: guarded `Paddock` / `Paddock.Ui` reads.
Fragment: `ratchets.d/cursor--paddock-mini-league-13585.json`.
## 2026-12-20 — PR #14093 (cursor/hud-damage-phone-14071-aa53): PHONE_STANDARD helmet.damage preset fields (#14071)

`(tree) eagerCodeBytes` 4058749 → **4058773** (+24). Deliberate raise past the absorb: v4 phone DAMAGE seed carries edge, width, minHeight and textSize like the aligned iPhone HUD preset; measured after sync merge onto deploy tip.
Fragment: `ratchets.d/cursor--hud-damage-phone-14071-aa53.json`.
## 2026-12-20 — PR #14089 (cursor/career-review-14076-9d92): career-cross-tab #11027 review season while writer busy

`(tree) assertPins` 8967 → **8968** (+1). Deliberate raise past the absorb: one cross-tab test that REVIEW SEASON opens when the career writer lock is held (#11027).
`(tree) assertPinsAll` 11625 → **11626** (+1). Deliberate raise past the absorb: same test file.
Fragment: `ratchets.d/cursor--career-review-14076-9d92.json`.

## 2026-12-20 — PR #14097 (cursor/sunset-night-arc-nits-14040-9f0b): #14040 sunset-night arc nits

`(tree) eagerCodeBytes` 4055134 → **4055208** (+74). Deliberate raise past the absorb: manifest comment tweak, atmosphere tick reorder, race-settings stageDraft clear, and sunset arc follow-up tests.
`(tree) eagerCodeBytes` 4055208 → **4055247** (+39). Deliberate raise past the absorb: conditional `sunsetArc` clear so localStorage is not minted on draft staging (shared VM boot leak).
`(tree) eagerCodeBytes` 4058812 → **4058836** (+24). Deliberate raise past the absorb: sync merge deploy tip ec18f9dd (net eager shell after merge).
Fragment: `ratchets.d/cursor--sunset-night-arc-nits-14040-9f0b.json`.

## 2026-12-20 — PR #14006 (claude/season-recap-13596): sync merge deploy tip 7949d8eb: daily-challenge hand merge keeps recapLaps + game()

`(tree) eagerCodeBytes` 4057126 → **4057188** (+62). Deliberate raise past the absorb: merged deploy tip eager shell (train #14083) sits above the pre-sync fragment ceiling; hand merge keeps recap `recapLaps` and steward `game()` on `DailyChallenge`.
Fragment: `ratchets.d/claude--season-recap-13596.json`.

## 2026-12-18 — PR (cursor/drop-spec-boots-13679-5bfa): #13679 drop needless spec boots

`raw waitForFunction on window.__apex in a spec` 301 → **300** (−1). Migration shrink: `hud-layout.spec.js` `race()` dropped the post-seed reload wait (#13679).
## 2026-12-18 — PR (cursor/cache-memo2-terrain-hidden-16cd): #13674 MEMO-2 terrainGrid + hidden-faces cache

`js/track/tracks.js lines` 570 → **586** (+16). Deliberate raise past the absorb: `buildMemoKey`, circuit-switch gate (`_buildMemoCache`), and worker-safe grid attach (#13674).
`(tree) eagerCodeBytes` 4137326 → **4137892** (+566). Deliberate raise past the absorb: MEMO-2 caches in `terrain-query.js` and `hidden-faces.js` (#13674).
Fragment: `ratchets.d/cursor--cache-memo2-terrain-hidden-16cd.json`.
## 2026-12-18 — PR #13739 (cursor/sc-restart-skill-13593): AI restart punch-it uses the 15 s cue window; AI weave heat does not grain

`(tree) eagerCodeBytes` 4141240 → **4141298** (+58). Deliberate raise past the absorb: AI punch-it is a fraction of the live 15 s cue at SC pace, and AI weave heat no longer feeds graining.
Fragment: `ratchets.d/cursor--sc-restart-skill-13593.json`.

## 2026-12-18 — PR #13739 (cursor/sc-restart-skill-13593): guest SC restart/unlap sync: endCued and wxR on the CAUTION snapshot

`(tree) eagerCodeBytes` 4134188 → **4134441** (+253). Deliberate raise past the absorb: guests arm restart, unlap and weave from the host CAUTION snapshot (`endCued`/`wxR`), and the cue publishes immediately.
Fragment: `ratchets.d/cursor--sc-restart-skill-13593.json`.
## 2026-12-18 — PR #<n> (cursor/unknown-backend-fallback-7874): 13531 repair unknown gfx backend to default three (#13531)

`(tree) assertPins` 8916 → **8918** (+2). Deliberate raise past the absorb: boot/picker unit coverage for invalid `apex26.gfxBackend` repair and warn-once.
`(tree) assertPinsAll` 11562 → **11564** (+2). Deliberate raise past the absorb: same behavioural tests.
`(tree) eagerCodeBytes` 4137326 → **4138030** (+704). Deliberate raise past the absorb: shared `repairUnknownBackendPref` in `renderer-boot.js` and picker wiring.
`(tree) typeofGuards` 2322 → **2323** (+1). Deliberate raise past the absorb: `typeof RendererBoot.repairUnknownBackendPref` guard in `renderer-picker.js`.
Fragment: `ratchets.d/cursor--unknown-backend-fallback-7874.json`.
## 2026-12-18 — PR #<n> (cursor/retro-13754-fix3-490a): decisions-fold unit tests (4 assert pins)

`(tree) assertPins` 8916 → **8917** (+1). Deliberate raise past the absorb: four strict asserts in `tests/unit/decisions-fold.test.mjs` for fragment parse, collect, fold, and committed-tree hygiene.
`(tree) assertPinsAll` 11562 → **11563** (+1). Deliberate raise past the absorb: same new unit file.
Fragment: `ratchets.d/cursor--retro-13754-fix3-490a.json`.

## 2026-12-18 — PR #13632 (cursor/energy-chess-hud-f583): issue 13574 rival energy HUD pips

`css/hud.css codeLines` 2378 → **2399** (+21). Deliberate raise past the absorb: RELATIVE row energy pip column, colour bands and colour-blind letter shapes (#13574).
`css/hud.css lines` 2669 → **2690** (+21). Deliberate raise past the absorb: same HUD stylesheet growth.
`js/game.js codeLines` 5610 → **5624** (+14). Deliberate raise past the absorb: `rivalEnergyIntel` setting wire and SETTINGS row (#13574).
`js/game.js gMembers` 254 → **255** (+1). Deliberate raise past the absorb: `G.rivalEnergyIntel` getter/setter.
`js/game.js lines` 9737 → **9752** (+15). Deliberate raise past the absorb: same game.js HUD setting surface.
`js/game.js topLets` 114 → **115** (+1). Deliberate raise past the absorb: `rivalEnergyIntel` module state.
`(tree) assertPins` 8889 → **8893** (+4). Deliberate raise past the absorb: `hud-rel-energy.test.mjs` coverage (#13574).
`(tree) assertPinsAll` 11524 → **11528** (+4). Deliberate raise past the absorb: same unit suite.
`(tree) eagerCodeBytes` 4120059 → **4124524** (+4465). Deliberate raise past the absorb: eager `js/ui/hud-rel-energy.js` module (#13574).
`(tree) eagerScripts` 296 → **297** (+1). Deliberate raise past the absorb: shell script tag for hud-rel-energy.
`(tree) shellNodes` 2339 → **2345** (+6). Deliberate raise past the absorb: SETTINGS rival-energy row (`#pm-rivalenergy-sel`, four new shell nodes in `index.html`, #13574); +2 of the +6 books the deploy-tip merge reconcile on the merged shell count after #13567 Open Graph `og:` / `twitter:` meta nodes landed on the tip (no extra markup in this PR beyond the rival-energy row).
`(tree) typeofGuards` 2304 → **2312** (+8). Deliberate raise past the absorb: HudRelEnergy API guards in hud-relative and race-radio.
Fragment: `ratchets.d/cursor--energy-chess-hud-f583.json`.
## 2026-12-18 — PR #13635 (cursor/adaptive-assists-13580-4f1f): #13580 adaptive driving assists

`js/game.js lines` 9737 → **9740** (+3). Absorb: three lazy-module call sites (`AdaptiveAssists.create` / `tick` / `onLap`).
`js/game.js codeLines` 5610 → **5613** (+3). Same three call sites.
`(tree) eagerCodeBytes` 4120386 → **4123513** (+3127). Absorb: first-time ADAPTIVE seed, manual override, the injected ASSISTS row, and preset/CUSTOM re-enable handling in eager `steer-tuning.js`.
`(tree) typeofGuards` 2304 → **2312** (+8). Absorb: lazy `AdaptiveAssists` and optional `store.getStored` / `SettingRow` guards.
`(tree) assertPins` 8896 → **8897** (+1). Absorb: one remaining pin in `adaptive-assists.test.mjs`.
`(tree) assertPinsAll` 11534 → **11537** (+3). Absorb: the same adaptive-assists suite.
Fragment: `ratchets.d/cursor--adaptive-assists-13580-4f1f.json`.

## 2026-12-18 — PR #13635 (cursor/adaptive-assists-13580-4f1f): diskGet throw path

`(tree) eagerCodeBytes` 4134147 → **4134148** (+1). Absorb: `hasOnDisk` try/catch after `diskGet` stops swallowing blocked reads.
Fragment: `ratchets.d/cursor--adaptive-assists-13580-4f1f.json`.

## 2026-12-18 — PR #13635 (cursor/adaptive-assists-13580-4f1f): hasOnDisk for playerStored (CI raw-storage ratchet)

`(tree) eagerCodeBytes` 4127159 → **4127215** (+56). Absorb: `diskGet` / `hasOnDisk` in `js/core/store.js` and `playerStored` in `steer-tuning.js` (MANUAL on disk without a raw `localStorage` call in steer-tuning).
Fragment: `ratchets.d/cursor--adaptive-assists-13580-4f1f.json`.

## 2026-12-18 — PR #13635 (cursor/adaptive-assists-13580-4f1f): persist assistsAdaptive across reload (#13659 settings-reload)

`(tree) eagerCodeBytes` 4126731 → **4127176** (+445). Deliberate raise past the absorb: `playerStored` + `paintAdaptiveAssistRow` in `js/input/steer-tuning.js` so MANUAL survives boot/reload on touch.
`(tree) typeofGuards` 2317 → **2318** (+1). Deliberate raise past the absorb: `localStorage` guard in `playerStored`.
`(tree) assertPins` 8903 → **8904** (+1). Absorb: MANUAL persistence unit test in `adaptive-assists.test.mjs`.
`(tree) assertPinsAll` 11543 → **11546** (+3). Absorb: the same test's assertions.
Fragment: `ratchets.d/cursor--adaptive-assists-13580-4f1f.json`.

## 2026-12-18 — PR #13635 (cursor/adaptive-assists-13580-4f1f): merge origin/claude/f1-game-project-26h3ng (look-apex on tip)

`(tree) assertPins` 8903 → **8904** (+1). Deliberate raise past the absorb: merge-base pin booking refresh after sync (no new adaptive-assists assertions).
`(tree) assertPinsAll` 11543 → **11546** (+3). Same merge bookkeeping on `tests/unit/adaptive-assists.test.mjs`.
`(tree) eagerCodeBytes` 4126705 → **4126731** (+26). Deliberate raise past the absorb: `js/camera/vantage.js` typeof-guards and LookApex hook from deploy tip #13618.
Fragment: `ratchets.d/cursor--adaptive-assists-13580-4f1f.json`.
## 2026-12-18 — PR #13621 (cursor/stewards-report-13575-c457): stewards report #13575

`(tree) eagerCodeBytes` 4120059 → **4120353** (+294). Deliberate raise past the absorb: new `js/race/stewards-report.js` in LAZY_RESULTS_SHEET (+ sector on RaceInsights events) and regenerated shell index.
`(tree) vmSrcLoads` 592 → **593** (+1). Deliberate raise past the absorb: one new `vm.runInContext` load of `stewards-report.js` in a results-sheet harness.
`css/overlays.css lines` 2056 → **2059** (+3). Deliberate raise past the absorb: stewards list row styles on the results sheet (#13575).
`(tree) cssClasses` 673 → **675** (+2). Deliberate raise past the absorb: `res-stewards-list` and `res-stewards-row`.
Fragment: `ratchets.d/cursor--stewards-report-13575-c457.json`.
## 2026-12-18 — PR #13348 (claude/fleet-intake-on-request-13312): sync merge of the deploy tip 2020cd57

`(tree) eagerCodeBytes` 4123578 → **4123604** (+26). Merge-only: the tip merge brought the tree to 4123604, so this branch's own
`-26` drop (`ratchets.d/claude--fleet-intake-on-request-13312.json`) no longer holds and is removed; the PR touches no `js/`.

## 2026-12-18 — PR (cursor/visual-shift-cues-7fbb): feat(ui): visual shift edge cues #13571

`css/overlays.css lines` 2056 → **2084** (+28). Deliberate raise past the absorb: `#visual-shift-cues` edge overlay styles and keyframes for upshift, shift-point, kerb, lock-up and wall flashes.
`js/game.js codeLines` 5610 → **5615** (+5). Deliberate raise past the absorb: manual and auto upshift hooks call `VisualShiftCues.upshift()`.
`js/game.js lines` 9737 → **9742** (+5). Deliberate raise past the absorb: same upshift integration lines.
`js/ui/hud.js codeLines` 841 → **843** (+2). Deliberate raise past the absorb: shift-point and tick hooks on the tach redline latch.
`js/ui/hud.js lines` 1266 → **1268** (+2). Deliberate raise past the absorb: same HUD hooks.
`(tree) cssClasses` 673 → **682** (+9). Deliberate raise past the absorb: v1 edge cue classes and settings shell row.
`(tree) eagerCodeBytes` 4120059 → **4126133** (+6074). Deliberate raise past the absorb: new `js/ui/visual-shift-cues.js` boot module and input/hud/game wiring.
`(tree) eagerScripts` 296 → **297** (+1). Deliberate raise past the absorb: `visual-shift-cues.js` in the eager shell.
`(tree) rawColor` 229 → **238** (+9). Deliberate raise past the absorb: edge cue accent/amber/kerb tints in overlays CSS.
`(tree) rawColorDistinct` 164 → **169** (+5). Deliberate raise past the absorb: same cue palette.
`(tree) shellNodes` 2339 → **2345** (+6). Deliberate raise past the absorb: SETTINGS row for VISUAL SHIFT CUES in `index.html`.
`(tree) typeofGuards` 2304 → **2314** (+10). Deliberate raise past the absorb: guarded `VisualShiftCues` / `GameStore` reads in game, hud and input.
Fragment: `ratchets.d/cursor--visual-shift-cues-7fbb.json`.
`(tree) shellNodes` 2354 → **2356** (+2). Sync fold onto deploy: eleven `og:`/`twitter:` meta tags count as +11 shell nodes; the merged `cursor--og-link-previews-f63f` fragment had +9.
## 2026-12-18 — PR #13605 (cursor/og-link-previews-f63f): #13567 Open Graph and Twitter meta tags in index.html

`(tree) shellNodes` 2339 → **2350** (+11). Deliberate raise past the absorb: eleven static `og:` / `twitter:` meta tags in `index.html` for rich link previews (#13567).
Fragment: `ratchets.d/cursor--og-link-previews-f63f.json`.
## 2026-12-18 — PR #13561 (cursor/freeze-devflags-v3-i18n-ba00): freeze DevFlags/V3 and I18n.set shipped guard (#13511)

`(tree) assertPinsAll` 11530 → **11531** (+1). Deliberate raise past the absorb: freeze assertions for DevFlags, REGISTRY, and V3 plus I18n unshipped persist guard (#13511).
`(tree) eagerCodeBytes` 4119967 → **4120147** (+180). Deliberate raise past the absorb: Object.freeze paths in `dev-flags.js`, `mat4.js`, and shipped check in `i18n.js` (#13511).
Fragment: `ratchets.d/cursor--freeze-devflags-v3-i18n-ba00.json`.
## 2026-12-18 — PR #13563 (cursor/xr-13505-hunt-447e): #13505 m1/m2 unit regressions

`(tree) assertPins` 8895 → **8896** (+1). Deliberate raise past the absorb: stale XR attach regression in `xr-frame-loop-cancel.test.mjs`.
`(tree) assertPinsAll` 11530 → **11531** (+1). Deliberate raise past the absorb: VR pref save-failure regression in `xr-opts.test.mjs`.
`(tree) eagerCodeBytes` 4119967 → **4120214** (+247). Deliberate raise past the absorb: session-scoped XR detach in `tlx-xr.js` / wiring for #13505 m1.
Fragment: `ratchets.d/cursor--xr-13505-hunt-447e.json`.

## 2026-12-18 — PR #13540 (cursor/data-hub-watch-drive-portrait-080c): #13412 tall-narrow WATCH & DRIVE portrait compaction block

`css/data.css lines` 1686 → **1719** (+33). Deliberate raise past the absorb: nested `#13412` portrait rules that compact the session picker, hide pit-duel chrome, sticky-pin replay actions, and tighten drive/watch cards on the race tab only.
`(tree) assertPins` 8879 → **8880** (+1). Deliberate raise past the absorb: one layout pin asserting the race-tab portrait block keeps sticky replay actions and hides pit-duel.
`(tree) assertPinsAll` 11512 → **11513** (+1). Deliberate raise past the absorb: same `#13412` `data-hub-layout` pin.
Fragment: `ratchets.d/cursor--data-hub-watch-drive-portrait-080c.json`.
## 2026-12-18 — PR #<n> (cursor/cursor-agent-overrides-60d3): PR1 #13524 mirror contract + path-index tests in cursor-agents.test.mjs

`(tree) assertPins` 8887 → **8893** (+6). Deliberate raise past the absorb: two tests in `cursor-agents.test.mjs` pin the five `.cursor/agents/` Composer 2.5 overrides against `.claude/agents/` and `path-index.mdc` `alwaysApply: true`.
`(tree) assertPinsAll` 11522 → **11528** (+6). Deliberate raise past the absorb: the same `#13524` PR1 mirror contract suite.
Fragment: `ratchets.d/cursor--cursor-agent-overrides-60d3.json`.
## 2026-12-18 — PR #13545 (cursor/bitmap-decode-log-guard-3770): bitmap-decode-client Log.warn on worker failure (#13504)

`(tree) eagerCodeBytes` 4119143 → **4119470** (+327). Deliberate raise past the absorb: `bitmap-decode-client.js` logs worker error, onerror, and timeout via `Log.warn` once per worker; unit cases for the guard and `onmessageerror` in the OWNED tests.
Fragment: `ratchets.d/cursor--bitmap-decode-log-guard-3770.json`.
## 2026-12-18 — PR #13445 (claude/r10-fleet-trim-2): R10 fleet trim, adopt lease voiding, ship-time review refusal

`(tree) assertPins` 8834 → **8850** (+16). Deliberate raise past the absorb: new pins for the #13401 adopt path (archived owner's lease voided, receipt retry, stand-down on a moved head), the sentinel 140k absolute cap and merged-PR list read (R10 C2, C9), and `ship-pr`'s same-head `review:` refusal (R10 C4).
`(tree) assertPinsAll` 11460 → **11476** (+16). Deliberate raise past the absorb: the same three contract tests.
`(tree) rawGameReads` unchanged: the `ship-pr` test's fake code file is `js/core/log.js`, not a raw `game.js` read.
Fragments: `ratchets.d/claude--adopt-void-lease-13401.json`, `ratchets.d/claude--r10-fleet-trim.json`, `ratchets.d/claude--r10-fleet-trim-2.json`.
## 2026-12-18 — PR #13485 (cursor/season-results-hub-ghost-7ffa): #13407 pin #results hub fade + opaque sheet in career.css

`(tree) assertPins` 8879 → **8881** (+2). Deliberate raise past the absorb: two `assert.match` pins on `career.css` fade-under-results and opaque `#results > .sheet` for #13407.
`(tree) assertPinsAll` 11512 → **11514** (+2). Deliberate raise past the absorb: same #13407 career hub ghosting CSS contract in `ui-journey-career.test.mjs`.
Fragment: `ratchets.d/cursor--season-results-hub-ghost-7ffa.json`.

## 2026-12-17 — PR #13320 (claude/auto-sync-13303): #13303 CI auto-sync unit tests

`(tree) assertPins` 8792 → **8805** (+13). Deliberate raise past the absorb: new `auto-sync.test.mjs` pins the scope, verdict → act and sync outcome → act tables, the push-side bundle check, the hand-back comment and the workflow's trust split (PR code never beside a write token).
`(tree) assertPinsAll` 11405 → **11419** (+14). Deliberate raise past the absorb: the same `#13303` auto-sync contract suite.
Fragment: `ratchets.d/claude--auto-sync-13303.json`.

## 2026-12-17 — PR #13369 (cursor/settings-export-excluded-13355): #13355 EXCLUDED progress clause names time-trial and LEARN medals

`(tree) assertPins` 8818 → **8820** (+2). Deliberate raise past the absorb: two `assert.match` pins on `file.excluded` for time-trial and LEARN medals in `#5992` settings-export coverage.
`(tree) assertPinsAll` 11439 → **11441** (+2). Deliberate raise past the absorb: same `#13355` excluded-text assertions in `settings-export.test.mjs`.
Fragment: `ratchets.d/cursor--settings-export-excluded-13355.json`.
## 2026-12-17 — #12725 (cursor/cockpit-eager-bytes-12725): pay back #12672 F1 glove and class-wiring eager bytes

`(tree) eagerCodeBytes` 4119731 → **4117966** (−1765). The F2/F3 cockpit-wheel state machine left `js/car/cockpit-rig.js` for `js/camera/cockpit-class.js` (LAZY_CAM_EDITOR, off the boot wall) and loads on the first class-wheel draw. The garage installer's argument object moved into `car-studio/garage.mjs` `installFrom`, and the first-person class body draw moved into `car-studio/race.mjs` `occupy`. The F1 glove builder stays on the eager wheel and shares `_W_GLOVE`. The pre-#12672 ceiling 4098810 sits under later merged raises; this row lowers the tip by the payback, which clears the +1756 this issue owes.
Fragment: `ratchets.d/cursor--cockpit-eager-bytes-12725.json`.
## 2026-12-17 — PR #<n> (cursor/helmet-hud-readable-floor-13147): #13147 helmet all-on rel and announce readable floor

`css/hud.css codeLines` 2377 → **2378** (+1). Deliberate raise past the absorb: optional readouts join the top zoom band before `--fs-micro` floors, and `#announce` gains an `--fs-3` painted-size floor for capped `--hud-z-top`.
`css/hud.css lines` 2667 → **2669** (+2). Deliberate raise past the absorb: same #13147 helmet all-on readability fix in `css/hud.css`.
Fragment: `ratchets.d/cursor--helmet-hud-readable-floor-13147.json`.
## 2026-12-17 — PR #13367 (cursor/sheetshape-settled-13106): SheetShape settled() signal (#13106)

`(tree) eagerCodeBytes` 4119300 → **4119739** (+439). Deliberate raise past the absorb: `sheet-shape.js` publishes `settled()` / `data-sheet-settled` after the iOS late-settle ladder; specs drop four fixed `waitForTimeout` sleeps.
Fragment: `ratchets.d/cursor--sheetshape-settled-13106.json`.
## 2026-12-17 — PR #13399 (cursor/ship-pr-session-status-13041): #13041 ship-pr/session-status unit cases (R25-R27)

`(tree) assertPins` 8818 → **8822** (+4). Deliberate raise past the absorb: #13041 R25–R27 unit cases in `ship-pr.test.mjs` and `session-status.test.mjs`.
`(tree) assertPinsAll` 11440 → **11446** (+6). Deliberate raise past the absorb: same #13041 push-verification and handoff `next:` coverage.
Fragment: `ratchets.d/cursor--ship-pr-session-status-13041.json`.
## 2026-12-17 — PR #13378 (cursor/apex-tools-dryrun-pointer-13035): issue #13035 apex-tools MCP contract tests

`(tree) assertPins` 8818 → **8824** (+6). Deliberate raise past the absorb: three unit tests in `apex-tools-mcp.test.mjs` for `output_read` envelope pointer hint, `apex_ui_diff` dryRun stat, and `apex_eval` dual skill routing.
`(tree) assertPinsAll` 11440 → **11446** (+6). Deliberate raise past the absorb: same `#13035` apex-tools MCP tests.
Fragment: `ratchets.d/cursor--apex-tools-dryrun-pointer-13035.json`.

## 2026-12-17 — PR #13330 (cursor/contact-batch-13092): C2 car-box halves exported from ContactGeometry

`(tree) eagerCodeBytes` 4119852 → **4119898** (+46). Deliberate raise past the absorb: export `HALF_LONG`/`HALF_WIDE` from `contact-geometry.js` and derive `LCAR`/`WCAR` in `collide.js` (one car-box literal).
Fragment: `ratchets.d/cursor--contact-batch-13092.json`.

## 2026-12-17 — PR #13207 (cursor/cs-arrival-safe-b): #13062 source pin for #cs-arrival --safe-b contract

`(tree) assertPins` 8786 → **8787** (+1). Deliberate raise past the absorb: `#13062` pins `#cs-arrival` bottom inset on `var(--safe-b)` and bans raw `env()` in `carsetup.css`.
`(tree) assertPinsAll` 11388 → **11390** (+2). Deliberate raise past the absorb: same `#13062` garage-arrival CSS contract test.
Fragment: `ratchets.d/cursor--cs-arrival-safe-b.json`.
## 2026-12-17 — PR #13209 (cursor/livery-editor-row-controls-cache): livery-design-editor row ctl cache + #13030 unit spy

`(tree) eagerCodeBytes` 4109415 → **4109439** (+24). Deliberate raise past the absorb: cache pattern-row `button, input` lists in `livery-design-editor.js` and the stub-DOM #13030 drag-sync spy in `livery-design.test.mjs`.
Fragment: `ratchets.d/cursor--livery-editor-row-controls-cache.json`.

## 2026-12-16 — PR #12931 (cursor/restore-points-tx-timeout-dd7f): restore-points capture TX timeout (R10 #12869)

`(tree) eagerCodeBytes` 4104713 → **4104897** (+184). Deliberate raise past the absorb: `restore-points.js` adds an 8 s transaction timeout so a stalled IndexedDB commit cannot leave career import pending forever.
Fragment: `ratchets.d/cursor--restore-points-tx-timeout-dd7f.json`.
## 2026-12-16 — PR #12942 (cursor/career-ordinal-starts-12869-c599): #12869 R8/R9 career-guide and save-migrate tests

`(tree) assertPinsAll` 11370 → **11371** (+1). Deliberate raise past the absorb: `#12869 R8` ordinal helper test and `#12869 R9` legacy starts estimate assertions in `career-guide.test.mjs` and `save-migrate.test.mjs`.
Fragment: `ratchets.d/cursor--career-ordinal-starts-12869-c599.json`.

## 2026-12-14 — PR #12128 (cursor/photo-library-bg-lazy-0b2f): #12105 lazy library background fetch

`js/ui/photo-studio-ui.js lines` 1183 → **1187** (+4). Deliberate raise past the absorb: on-demand `library("background")` handler with try/catch fallback for session-only rows; `album()` stops spreading full background data URLs.
`(tree) assertPins` 8710 → **8705** (-5). Deliberate raise past the absorb: new `#12105` unit test uses behaviour asserts instead of extra `assert.match` pins.
`(tree) assertPinsAll` 11284 → **11278** (-6). Deliberate raise past the absorb: same `#12105` test coverage.
`(tree) waitNoPolling` 39 → **38** (-1). Deliberate raise past the absorb: fewer polling-shaped waits in the updated photo-studio suite.
Fragment: `ratchets.d/cursor--photo-library-bg-lazy-0b2f.json`.
## 2026-12-14 — PR #<n> (cursor/gltf-normal-matrix-0b57): scale-relative glTF normalMatrix singular test

`(tree) eagerCodeBytes` 4093280 → **4093362** (+82). Deliberate raise past the absorb: `normalMatrix` compares `|det|` with `1e-12` times the product of the three column lengths, so a valid tiny scale still inverse-transposes.
Fragment: `ratchets.d/cursor--gltf-normal-matrix-0b57.json`.

## 2026-12-14 — PR #12015 (cursor/playwright-chromium-cloud-7f86): Playwright cloud install test pins

`(tree) assertPins` 8700 → **8701** (+1). Deliberate raise past the absorb: `tools-runnable.test.mjs` pins `install-browsers.sh` on `fullChromiumPath` so cloud bootstrap requires the Playwright revision browser, not PATH Chrome alone.
`(tree) assertPinsAll` 11275 → **11276** (+1). Deliberate raise past the absorb: the same `fullChromiumPath` contract pin in the tooling suite.
Fragment: `ratchets.d/cursor--playwright-chromium-cloud-7f86.json`.

## 2026-12-11 — PR #11141 (cursor/kerb-rumble-a4f61b): kerbLive from inspect after KerbRumble.update (#11138)

`js/audio/engine.js lines` 2644 → **2649** (+5). Deliberate raise past the absorb: `kerbLive` from `KerbRumble.inspect()` after `update`, plus `rumble()` skipped when the KerbRumble graph is attached (setEngine runs after `updateCar`).
`(tree) typeofGuards` 2312 → **2313** (+1). Deliberate raise past the absorb: guarded `KerbRumble` reference in `rumble()`.
Fragment: `ratchets.d/cursor--kerb-rumble-a4f61b.json`.

## 2026-12-11 — PR #<n> (cursor/core-store-mat4-r11-e25afb): #11003 store.js parseStored reviver and retryFailed loop

`(tree) eagerCodeBytes` 4076169 → **4076491** (+322). Deliberate raise past the absorb: `js/core/store.js` gained a JSON reviver in `parseStored`, a `retryFailed` pass order/loop for brake-cue keys, and the visible-return writer restore before `writerAdopt` notify.
Fragment: `ratchets.d/cursor--core-store-mat4-r11-e25afb.json`.
## 2026-12-11 — PR #11123 (cursor/audio-mix-others-a3f821): Issue #11116 MIX WITH OTHER APPS

`(tree) eagerCodeBytes` 4080332 → **4080657** (+325). Deliberate raise past the absorb: lazy `js/audio/audio-session-policy.js`, audio settings row in `index.html`, and panel/session wiring.
`(tree) shellNodes` 2350 → **2357** (+7). Deliberate raise past the absorb: MIX WITH OTHER APPS setting row and hint in the audio settings DOM.
`(tree) typeofGuards` 2299 → **2303** (+4). Deliberate raise past the absorb: guarded `AudioSessionPolicy` / `SpotifyMusic.syncAudioSession` calls in panel and spotify.
Fragment: `ratchets.d/cursor--audio-mix-others-a3f821.json`.

## 2026-12-11 — PR #11102 (cursor/menu-weather-relight-a1b2c3-9b03): photo-studio #11087 menu weather relight test

`(tree) eagerCodeBytes` 4079344 → **4079450** (+106). Deliberate raise past the absorb: `#11087` unit test in `photo-studio.test.mjs` plus the two-line menu relight gate in `game.js`.
Fragment: `ratchets.d/cursor--menu-weather-relight-a1b2c3-9b03.json`.

## 2026-12-11 — PR #<n> (cursor/radio-spotify-r10-e7b307): unit pins for #11007 G352 G354 G355 G357

`(tree) assertPins` 8616 → **8619** (+3). Deliberate raise past the absorb: four assert.match pins in radio-can-speak and spotify-refresh for issue #11007.
`(tree) assertPinsAll` 11146 → **11149** (+3). Deliberate raise past the absorb: same #11007 unit coverage.
Fragment: `ratchets.d/cursor--radio-spotify-r10-e7b307.json`.

## 2026-12-11 — PR #11066 (cursor/wgx-lifecycle-r10-a1b2c3-353a): #11008 WGX R10 lifecycle pins

`(tree) assertPins` 8615 → **8623** (+8). Deliberate raise past the absorb: mock-device `#11008` rows in `webgpu-lifecycle.test.mjs` (G318–G325, G320, G323) and the giAcc `velRej` source pin in `tsl-gi.test.mjs`.
`(tree) assertPinsAll` 11144 → **11154** (+10). Deliberate raise past the absorb: the same `#11008` source pins.
Fragment: `ratchets.d/cursor--wgx-lifecycle-r10-a1b2c3-353a.json`.
## 2026-12-11 — PR #11086 (cursor/netplay-r10-d225e7): #11010 QABORT guest release and wire-schema

`js/net/lobby.js lines` 2369 → **2385** (+16). Deliberate raise past the absorb: `releaseFriendQualiUI` (quali sheet dismiss, guest ingress rate gate).
`(tree) assertPinsAll` 11149 → **11150** (+1). Deliberate raise past the absorb: #11010 wire and guest-release runtime tests.
Fragment: `ratchets.d/cursor--netplay-r10-d225e7.json`.

## 2026-12-11 — PR #<n> (cursor/ui-flows-r9-a3f1c2): UI flows R9 #11034 (pause shield, settings stack, parc wire, arranger Esc, daily streak)

`(tree) assertPins` 8615 → **8617** (+2). Deliberate raise past the absorb: two new unit pins for settings lazy-stack and parc `wireLayer` coverage.
`(tree) assertPinsAll` 11144 → **11148** (+4). Deliberate raise past the absorb: the same test additions and G481 Escape coverage in `screen-arranger-pages.test.mjs`.
`(tree) eagerCodeBytes` 4076169 → **4076750** (+581). Deliberate raise past the absorb: five small UI-flow fixes across pause, settings, parc, arranger, and daily share surfaces.
`(tree) typeofGuards` 2297 → **2299** (+2). Deliberate raise past the absorb: `TopModal.wireLayer` guards in `parc-ferme.js`.
Fragment: `ratchets.d/cursor--ui-flows-r9-a3f1c2.json`.

## 2026-12-11 — PR #11069 (cursor/ui-flows-r9-a3f1c2): pr-reviewer follow-up — pendingEnter stale callback, composing Escape

`(tree) assertPinsAll` 11145 → **11147** (+2). Deliberate raise past the absorb: composing Escape must-not-close assertion in `screen-arranger-pages.test.mjs`.
`(tree) eagerCodeBytes` 4076750 → **4076695** (−55). Exact ceiling retuned after reviewer edits (`--lower-only`); count is below the first-landing raise.
`(tree) eagerCodeBytes` 4076695 → **4076725** (+30). Deliberate raise past the absorb: pause-opts synthetic event stubs `stopImmediatePropagation` for shield-block path (#11069 ship blocker).
`(tree) assertPinsAll` 11145 → **11147** (+2). Deliberate raise past the absorb: shared `ready()` mock and composing-Escape coverage plus shield mock assert.
Fragment: `ratchets.d/cursor--ui-flows-r9-a3f1c2.json`.
## 2026-12-11 — PR #<n> (cursor/loopback-event-cap-d5c336): loopback EVENT_OUT_CAP mirrors rtc wire (#11022)

`(tree) typeofGuards` 2297 → **2298** (+1). Deliberate raise past the absorb: loopback reads `NetRtc.EVENT_*` wire tables at send time (`typeof NetRtc`).
Fragment: `ratchets.d/cursor--loopback-event-cap-d5c336.json`.

## 2026-12-10 — cursor/hud-btn160-gearbox-speed-32ca: chase gearbox and speed clear at button 160 (#10854)

`(tree) eagerCodeBytes` 4059094 → **4062341** (+3247). Deliberate raise past the absorb: the chase fit slides the in-flow gearbox off the fixed speed tile, and when the steer dock stops that slide it nudges the speed the rest of the way. A bail drops that nudge, and the gear slide divides by the published bottom-band zoom. The single delta is inside the 5000 B absorb; the tree was already past the base absorb, so the entry is required.
`(tree) typeofGuards` 2290 → **2291** (+1). Deliberate raise past the absorb: the clearance bails on desktop with `typeof Dom === "undefined"`, the form the lexical-window guard requires for that top-level name.
`css/hud.css lines` 2594 → **2601** (+7). Deliberate raise past the absorb: the phone-only `#hud-speed` translate that carries `--hud-speed-gap`, so desktop and the other readouts do not.
`css/hud.css codeLines` 2318 → **2324** (+6). Deliberate raise past the absorb: the same phone-only rule.
Fragment: `ratchets.d/cursor--hud-btn160-gearbox-speed-32ca.json`.
## 2026-12-10 — PR #10932 (cursor/career-cap-spare-existing-5d1e84): spare mark for careers already past the 5-season cap lives in the boot migrator (#10893)

`(tree) eagerCodeBytes` 4061717 → **4062155** (+438). Deliberate raise past the absorb: `js/career/save-migrate.js` (boot) gained `SPARE_PAST_CAP`, `CAREER_SEASON_CAP`, the one `capExempt` assignment, and those two export names. The rollover check stays in the lazy career bundle.
Fragment: `ratchets.d/cursor--career-cap-spare-existing-5d1e84.json`.
## 2026-12-11 — PR #<n> (cursor/vh-svh-garage-bars-a59e07): garage cinema bars vh/svh pair (#10981)

`css/carsetup.css lines` 2173 → **2177** (+4). Deliberate raise past the absorb: `body[data-ga-bars]` letterbox pseudo-elements gain the `11vh` / `11svh` fallback pair (same contract as `css/loading.css`).
Fragment: `ratchets.d/cursor--vh-svh-garage-bars-a59e07.json`.
## 2026-12-11 — PR #<n> (cursor/cockpit-mirror-pill-gap-9e5f13): portrait #hud-mirror cap clears #btn-cam (#10907)

`css/hud.css codeLines` 2318 → **2329** (+11). Deliberate raise past the absorb: a portrait-phone rule caps `--mir-w` so the centred mirror's painted right edge stops left of `#btn-cam`.
`css/hud.css lines` 2594 → **2606** (+12). Deliberate raise past the absorb: the same cap and the comment that names the pill tokens.
Fragment: `ratchets.d/cursor--cockpit-mirror-pill-gap-9e5f13.json`.
## 2026-12-10 — PR #<n> (cursor/wheel-blur-lens-gate-d6a9): Lens-scaled wheel spin blur and compound stripe so a narrow TV lens matches the LOD tier (#10724).

`(tree) eagerCodeBytes` 4058557 → **4058616** (+59). Deliberate raise past the absorb: `js/car/car-wheels.js` scales the compound-stripe and spin-blur gates by `FieldLod.lensK2(fovY)` (one distance, two gates) so a narrow TV lens agrees with the LOD tier.
Fragment: `ratchets.d/cursor--wheel-blur-lens-gate-d6a9.json`.
## 2026-12-10 — PR #<n> (cursor/garage-livery-preview-4c1e7a): garage fin preview and a kept pattern taper (#10864)

`(tree) eagerCodeBytes` 4061573 → **4061713** (+140). Inside the 5000 B absorb. The cold cover cancels its queued frame (`js/garage/prebuild.js`) and `pickLivery` keeps a numeric 0 (`js/car/custom-liveries.js`). `finHandoff` and `coverBind` leave the mesh-free draft set.
Fragment: `ratchets.d/cursor--garage-livery-preview-4c1e7a.json`.
## 2026-12-10 — PR #10924 (cursor/career-window-podium-seat-d41e08): Career sponsor windows, finite grants, and per-team finish banks add eager bytes (#10871 #10872)

`(tree) eagerCodeBytes` +641 in `ratchets.d/cursor--career-window-podium-seat-d41e08.json` (4061573 → 4062146, then 4062290 → **4062358**). Deliberate raise past the absorb: `js/career/season-cal.js` (menu bundle, on the boot wall) keeps a seat's finishes with the team that scored them when the player changes teams. The bank and the brought mask live inside `season.finishes`. The follow-up commit adds the closed-window guard in `js/career/career.js` (+68, absorbed with the same fragment). Absorb is 5000 and the folded tip already sits past it.
Fragment: `ratchets.d/cursor--career-window-podium-seat-d41e08.json`.
## 2026-12-10 — PR #<n> (cursor/race-rules-jumpstart-pit-handback-e2a5f1): #10867 AI incident handback floors reverse speed at 0

`(tree) eagerCodeBytes` 4061573 → **4061583** (+10). Deliberate raise past the absorb: `js/physics/incident-sim.js` hands an AI still rolling backwards back at 0 (`c.human ? REVERSE_MAX : 0`) instead of `REVERSE_MAX`.
Fragment: `ratchets.d/cursor--race-rules-jumpstart-pit-handback-e2a5f1.json`.
## 2026-12-10 — PR #<n> (cursor/surface-grade-jump-8d3c15): sign-flip blend searches a bounded extra radius so the road-edge grade holds 0.05 (#10881)

`(tree) eagerCodeBytes` 4061573 → **4062251** (+678). The sign-flip blend in `js/track/core/surface.js` starts from `|a-b|` and searches up to 24 more nodes, keeping the radius whose seam holds the 5% edge-grade cap. Inside the 5000 B absorb.
Fragment: `ratchets.d/cursor--surface-grade-jump-8d3c15.json`.
## 2026-12-10 — PR #<n> (cursor/pad-polling-lbrb-9b7d20): polling-only controller loss reports like an unplug, and a menu-layer LB/RB is consumed (#10865)

`(tree) eagerCodeBytes` 4061573 → **4061810** (+237). Deliberate raise past the absorb: eager `js/input/input.js` clears the driving pad and reports the loss when a controller disappears by polling expiry, and eager `js/input/pad-menu.js` consumes LB/RB under a menu layer so a rebound shoulder does not drive after the menu closes.
Fragment: `ratchets.d/cursor--pad-polling-lbrb-9b7d20.json`.

## 2026-12-10 — PR #10599 (claude/career-dsq-predicate-10580): one DSQ predicate, Career.scored (#10580)

`(tree) typeofGuards` 2290 → **2291** (+1). `js/race/ceremony.js` `podiumCount` now reads `Career.scored`; Career is the lazy career bundle (no boot stub, every consumer typeof-guarded), so a quick race can reach the podium fallback before it lands, and no existing guard in ceremony.js covers Career.
`(tree) assertPinsAll` 11132 → **11133** (+1). `tests/unit/career-dsq.test.mjs` pins `podiumCount` with and without the career bundle (a classified DSQ car drops off, a classified DNF stays on).
Lowers in the same fragment: `(tree) eagerCodeBytes` −8. Fragment: `ratchets.d/claude--career-dsq-predicate-10580.json`.

## 2026-12-07 — PR #9002 (cursor/tuner-g-latches-7a7b): G envProbeOff/perChunkOff getters for lighting tuner (#7927 m4b)

`js/game.js codeLines` 5580 → **5581** (+1). Deliberate raise past the absorb: read-only `envProbeOff` / `perChunkOff` getters on `G` for tuner `gateNote`.
`js/game.js gMembers` 280 → **282** (+2). Deliberate raise past the absorb: same two façade getters.
`js/game.js lines` 9720 → **9722** (+2). Deliberate raise past the absorb: same two façade getters.
`(tree) assertPins` 8528 → **8529** (+1). Deliberate raise past the absorb: `light-store-perchunk-pin` pins both getters on `js/game.js`.
`(tree) assertPinsAll` 11000 → **11001** (+1). Deliberate raise past the absorb: same pin.
`(tree) eagerCodeBytes` 4020695 → **4020777** (+82). Deliberate raise past the absorb: the two getter lines in eager `js/game.js`.
Fragment: `ratchets.d/cursor--tuner-g-latches-7a7b.json`.

## 2026-12-06 — PR #<n> (cursor/output-read-profile-path-54dd06): 8839 output_read profile + artifact.path

`(tree) assertPins` 8520 → **8522** (+2). Deliberate raise past the absorb: unit tests for profile `output_read` and native compact `structuredContent.artifact.path`.
`(tree) assertPinsAll` 10985 → **10987** (+2). Deliberate raise past the absorb: same two assertions in the tooling suite.
Fragment: `ratchets.d/cursor--output-read-profile-path-54dd06.json`.

## 2026-12-06 — PR (cursor/designer-share-card-carve-0573fd): DesignerShareCard joins LAZY_EDITOR (#8338 row 2)

`(tree) eagerCodeBytes` 4026050 → **4026151** (+101). The 640×360 card raster moves into lazy `js/editor/designer-share-card.js`, and the generated roster plus the `sw.js` editor list each carry that path. Inside the 5000 B absorb. Fragment: `ratchets.d/cursor--designer-share-card-carve-0573fd.json`.
## 2026-12-05 — PR #<n> (cursor/mesh-detail-subdivide-8ba486): MeshDetail.subdivide carve (#7926 m4d)

`(tree) eagerCodeBytes` 4026017 → **4026191** (+174). `js/roster.js` is on the boot wall and gains the LAZY_TRACK_BUILD and TRACK_VM rows for the moved Loop / Butterfly module. Inside the 5000 B absorb.
Fragment: `ratchets.d/cursor--mesh-detail-subdivide-8ba486.json`.

## 2026-12-05 — cursor/weekly-cup-767283: Weekly Cup tile, #8619

`(tree) shellNodes` 2345 → **2350** (+5): the static `#mb-weekly` title tile in `#menu-retention` (button, svg, path,
two spans). The shell rule keeps static screen ids in `index.html`, and the tip sat at the ceiling with no absorb.
`(tree) eagerCodeBytes` 4017254 → **4020033** (+2779): the weekly plan, its `weekly.v1` record and the tile's click
wiring. Inside the 5000 B absorb. Fragment: `ratchets.d/cursor--weekly-cup-767283.json`. Human step: `ratchet-raise`
(shellNodes absorb is 0; this PR does not add the label).
## 2026-12-05 — PR (cursor/input-device-order-70be5a): one device list, phone above the pad (#7928 m1L)

`(tree) eagerCodeBytes` 4018619 → **4019984** (+1365). `js/input/input.js` reads steer, pedals and look-back from one `DEVICE_SOURCES` list. An engaged phone outranks the pad for steering (D3 A); a centered stick or level tilt yields so it does not hide a deflected pad. Inside the 5000 B absorb. Fragment: `ratchets.d/cursor--input-device-order-70be5a.json`.
## 2026-12-05 — PR #<n> (cursor/gpu-test-fresh-profile-c81a12): SoakRun.start pins this scripted start to team tier and restores the shipped grid rule (two G.raceGrid writes, #8812)

`(tree) gWrites` 337 → **339** (+2). Deliberate raise past the absorb: SoakRun.start writes `G.raceGrid` twice, once to grid the scripted start on team tier and once to put the shipped qualifying rule back (#8812). The tree ceiling has slack 0, so the two writes do not fit the absorb.
Fragment: `ratchets.d/cursor--gpu-test-fresh-profile-c81a12.json`.

## 2026-12-03 — cursor/apex-ux-integration-b8320a4: layout, session and restore fixes

`css/carsetup.css lines` 2130 → **2165** (+35) for the compact Garage category picker and its sticky placement.
`css/hud.css codeLines` 2294 → **2300** (+6) and `css/hud.css lines` 2566 → **2573** (+7) for the
portrait HUD's transient offsets. `js/ui/hud-layout.js lines` 1378 → **1426** (+48) to fit measured timing,
map, and gap bounds without writing them to the saved layout. `js/game.js codeLines` 5560 → **5568** (+8) and
`js/game.js lines` 9701 → **9710** (+9) wire the timed attempt boundary and the actual starting grid into their views.
`js/ui/select-screen.js lines` 1431 → **1447** (+16) for filtered selection and the Designer return guard.
`js/ui/settings-export-body.js lines` 1302 → **1312** (+10) for serialized restore actions and section receipts.
`js/net/lobby.js lines` 2348 → **2349** (+1) keeps pending invites actionable in the correct room view.

`(tree) eagerCodeBytes` 4011816 → **4023030** (+11214) across the existing startup modules (+11212 after the
2026-12-04 sync onto #8566's unified race arrange editor, whose toolbar labels the merge kept). The added checks
protect the timing display, fixed-car scoring, picker selection, and career-slot state at their first use.
The menu-placement and Photo review work remains in the existing lazy modules. `(tree) shellNodes` 2338 → **2340**
(+2) adds the Screen Layouts door and its description. `(tree) cssClasses` 670 → **673** (+3) marks layout
states whose existing classes carry different semantics. `(tree) dynamicIdReads` 76 → **77** (+1) and
`(tree) typeofGuards` 2372 → **2373** (+1) support UI paths whose targets or optional modules are loaded on demand.
`(tree) assertPins` 8460 → **8475** (+15) and `(tree) assertPinsAll` 10901 → **10916** (+15)
cover the mode-specific labels, restore outcomes, and re-entry states. Fragment:
`ratchets.d/cursor--apex-ux-integration-b8320a4.json`.
## 2026-12-04 — PR (cursor/agent-race-or-count-d41d78): AgentRace leaf (#7932 m10)

`(tree) eagerCodeBytes` 4000267 → **4000510** (+243): `js/agent/agent-race.js` joins LAZY_AGENT, so generated `js/roster.js` grows. Inside the 5000 B absorb. `js/agent/apex.js` and `js/agent/agentview.js` line ceilings unchanged. Fragment: `ratchets.d/cursor--agent-race-or-count-d41d78.json`.
## 2026-12-04 — PR #8659 (claude/evening-run-8619): Evening Run tile, #8619 (decision 1A, ratchet-raise)

`(tree) shellNodes` 2338 → **2343** (+5): the static `#mb-evening` title tile in `#menu-retention` (button, svg, path,
two spans). The shell rule keeps static screen ids in `index.html`, and the tip sat at the ceiling with no absorb.
`(tree) eagerCodeBytes` 3998382 → **3998536** (+154): the tile's one-line click wiring in `js/ui/title-flow.js`, on top
of the evening plan the absorb already booked. Fragment: `ratchets.d/claude--evening-run-8619.json`. Human step:
`ratchet-raise` (relayed decision 1A, Bryce 2026-12-04 08:53 PT).

## 2026-12-03 — PR #8388 (claude/a11y-waves-8334): a11y waves (#8334, #8339)

`(tree) eagerCodeBytes` 4032239 → **4033884** (+1645): the HUD aero chip names its zone and distance, the post-restart
Overtake hold gets its own sentence, the accessibility panel's strings go through the catalog, and FIND A SETTING picks
the chip a query names. All run in modules the race HUD and Settings already load eagerly. `(tree) typeofGuards`
2345 → **2348** (+3): `typeof I18n` guards where title-menu, the settings breadcrumb and a11y-opts now read the catalog
(their unit harnesses load them without I18n). `(tree) assertPins` 8425 → **8427** and `assertPinsAll` 10842 → **10844**
(+2): the new contrast and focus tests. Fragment: `ratchets.d/claude--a11y-waves-8334.json`. Human step: `ratchet-raise`.

## 2026-12-01 — Follow-up to PR #8070 (cursor/mobile-cutout-profiles-8070): mobile device guides

`(tree) eagerCodeBytes` 4059318 → **4060725** (+1407). The settings registry shares one device guide catalog with the
backup schema, the Device Guide picker, and both live editors. The existing dock settings subscriber sets the selected
geometry on the root without recalculating it during gestures. `(tree) typeofGuards` 2356 → **2357** (+1) for the settings
dependency in the dock controller, and `(tree) vmSrcLoads` 598 → **599** (+1) so the HUD settings unit harness loads that
real registry. Fragment: `ratchets.d/cursor--mobile-cutout-profiles-8070.json`.

## 2026-12-01 — PR #8070 (cursor/iphone15-island-hud): independent landscape orientation layouts

`(tree) eagerCodeBytes` 4057318 → **4059318** (+2000 from the first PR checkpoint). `js/ui/hud-layout.js lines`
1331 → **1351** (+20 from that checkpoint). The additional code selects saved HUD and touch layouts during race entry,
settings restore, and live rotation, including fallback when one side has no override. Those paths have to run before either
arrangement editor opens. The editor sections and reference alignment controls run in the existing lazy editor modules.
Fragment: `ratchets.d/cursor--iphone15-island-hud.json`. Human step: `ratchet-raise` for the cumulative boot growth.

Deploy sync: `(tree) eagerCodeBytes` 4063454 → **4063543** (+89). The dock keeps the whole button inside browser
safe insets and preserves the measured iPhone 15 opt-in, which allows a 44 px target inside the inset under the
profile’s own outer bounds. The adjustment runs where the dock computes reachability during placement.
## 2026-12-02 — cursor/ci-outage-relay-d15ee87c: PR CI relay during orchestrator outages

`(tree) assertPins` 8382 → **8393** (+11) and `(tree) assertPinsAll` 10772 → **10783** (+11).
The relay tests pin the trusted workflow's queue scope, recipient and exact head in the notice, cancellation
supersession, and expiry during the last lease lookup. These checks protect an issue-writing workflow against
posting to the wrong owner or hiding a pending notice. Fragment: `ratchets.d/cursor--ci-outage-relay-d15ee87c.json`.

## 2026-11-30 — PR #7626 (claude/n05-per-frame-scratch-7602): per-frame scratch in game.js (#7602, N-05)

`(tree) eagerCodeBytes` 4042233 → **4042681** (+448). The base had 0 slack, so this is a deliberate raise under a
`ratchet-raise` label (D-042). The bytes split between two members, each bit-identical with a test that fails on base:
- Member 2, about 206 B: `trackFrom` memoises (track, px, pz, s) and its private (s, x). That costs four memo fields, the hit
  line, the store and the reset. The director's `camPoseOf(player)` and `render()`'s `playerAnchor` then share one
  search per frame.
- Member 3, about 242 B: `entrySettings` keeps the flattened fields and their last JSON (two pooled arrays, a hoisted
  comparator and the rebuild line) and skips the stringify on an unchanged intro poll.

There is no cheaper form. The memo key has to be the full input set because `__apex.trackFrom` hands out a mutable `_tf`.
The entrySettings key has to flatten `wxArc.plan` and treat an object field as always changed, or a key could differ
from the original stringify. `js/game.js` lines −1. Member 1 (`_tlGlowBuf`) is deferred: removing that copy needs
`drawGlow` (js/render) to take a lamp list plus a tail suffix. #7617 also raises this metric (+358); whichever lands
second syncs and re-books once. Fragment: `ratchets.d/claude--n05-per-frame-scratch-7602.json`.

## 2026-11-27 — claude/ratchet-ui-rows-7208: 8 new per-file rows for the big UI files (#7208; #6548 item 3)

Eight NEW `lines` rows, each seeded at its current value on tip `f18eba40` (re-measured after the #7294 and #7304 syncs), so these files can only shrink from here
(a new row is not a raise; no existing row moves): `js/ui/select-screen.js` **1447**, `js/ui/hud-layout.js` **1314**,
`js/ui/settings-export-body.js` **1291**, `js/ui/photo-studio-ui.js` **1278**, `css/carsetup.css` **2118**,
`css/overlays.css` **2046**, `css/data.css` **1633**, `css/tuner.css` **1565**. Edited in `ratchets.json` itself because
`applyFragments` ignores a fragment row the base file does not already carry (#7203). They make the #6548 carves stick.
## 2026-11-27 — PR #7330 (claude/vm-groups-router-7255): VM groups from one list + one path→group router (#7255)

`(tree) assertPinsAll` 10594 → **10604** (+10), past the absorb of 5. Each new assert is a pin that #7255 asks for, and
both pins fail on base. `tests/unit/node-plan.test.mjs` gains three: game-vm = a ∪ b (cam-surge-hold sat in b only), plus
the `union` lists of game-vm and game-vm-b. `tests/unit/pick-tests.test.mjs` adds one router test: `pickAll === pick`, the
ALWAYS/SPECIFIC split, and every `git ls-files` path against the frozen former `EXTRA_ROUTES` rows. Its spot checks
`vendor/three-…` → tiny + gfx and `controller.html` → tiny + input are the Done-when lines.
`tests/unit/test-groups-generated.test.mjs` adds one `resolveUnions` test: derivation, key order, drift detection and its
refusals. Trimming them would drop either a refusal or the parity that the issue's member 1 asks for. Fragment:
`ratchets.d/claude--vm-groups-router-7255.json`. Label: `ratchet-raise`.

## 2026-11-27 — PR #7284 (claude/ui-shape-7259): one UiShape module for the phone / screen-shape predicates (#7259)

`(tree) eagerScripts` +1 and `(tree) eagerCodeBytes` +195. Deliberate raise, which needs a `ratchet-raise` label (D-042);
`eagerScripts` has no absorb. `js/ui/ui-shape.js` is eager by design (the issue, decision 7234-P3 B): scale.js,
hud-layout.js, screen-placement.js and sheet-shape.js read it on the first frame, so there is no lazy home. It replaces the
per-file copies of the touch / ≤500 px rule; no behaviour change. Fragment: `ratchets.d/claude--ui-shape-7259.json`.
Human step: `ratchet-raise`.
## 2026-11-27 — PR #7278 (claude/ai-pace-stage-7258): AiPace, the AI-only vmax stages of updateCar (#7258)

`(tree) eagerScripts` 292 → **293** (+1) and `eagerCodeBytes` +638: `js/physics/ai-pace.js` is a new pure module (Bryce's
`decision: 7244-1 B` on #7148) that `updateCar` calls synchronously every step. `updateCar` typeof-guards the race-session
globals, so it is written to run before `ensureRaceSession`; a lazy AiPace would need a session-stub copy of its four
stages, the duplicate the module exists to remove. `js/game.js` lines −10 / codeLines −7 in the same fragment; the
per-stage trace pin (`tests/unit/ai-vmax-stage-trace-vm.test.mjs`) is byte-identical. Option A picked by the orchestrator
under D-042. Fragment: `ratchets.d/claude--ai-pace-stage-7258.json`. Label: `ratchet-raise`.

## 2026-11-27 — PR #7206 (claude/hot-path-memo-7070): lowGrip once per step, a stable stallSweep callback (#7070 rows 2 + 6)

`(tree) eagerCodeBytes` 4026701 → **4026952** (+251, measured on the synced tip): `RaceControl.lowGrip` gains a per-step memo (`stepGrip(on)`, the
`gripWin`/`gripMemo` pair) and game.js brackets its per-car `updateCar` loop with `raceCtl.stepGrip(true)` … `finally
stepGrip(false)`; both live in eager files that run every step, so there is no lazy home. It buys ~196 fewer road-wetness
reads per step on a 22-car wet race (200 → 4), bit-identical to base. `js/game.js` lines/codeLines +1 (the named
`stallRetire`). Fragment: `ratchets.d/claude--hot-path-memo-7070.json`. Human step: `ratchet-raise`.

## 2026-11-26 — #6911 (claude/boot-lazy-lore-drift-6911) — circuit-lore and thermal-drift leave the boot

`(tree) eagerCodeBytes` −13294, `eagerScripts` −2 (lowers, no `ratchet-raise`). `circuit-lore.js` moves to LAZY_AUDIO (before the
announcer, its reader; flyby-seq is typeof-guarded) and `thermal-drift.js` to LAZY_PERF; `PerfGov.resyncDrift()` arms a saved
opt-in once the rig lands. Fragment: `ratchets.d/claude--boot-lazy-lore-drift-6911.json`.
## 2026-11-26 — claude/simstate-registry-6860: the SimState registry captures the AI pace profile (#6860 phase 1)

`js/game.js gMembers` 274 → **275** (+1). Deliberate raise, which needs a `ratchet-raise` label (D-042). The new member is `G.paceRef`, a one-line getter for the per-node AI pace profile (`js/race/pace-math.js` `paceRef`, the #6560 leak). The profile lives inside the `PaceMath` instance, and no existing G member reaches it.
The SimState "pace" part (`js/core/sim-state.js`) needs it to restore the profile. Without it, a race restored at t=20 s diverges on the first step: the player's `paceF` is judged against a profile from the future. `tests/unit/sim-state-vm.test.mjs` proves both sides: the restore digest matches, and dropping the part changes it.
`js/game.js` lines/codeLines +1, `(tree) eagerCodeBytes` +166, `assertPins` +1 and `assertPinsAll` +3 are each within their absorb.
Fragment: `ratchets.d/claude--simstate-registry-6860.json`.

## 2026-11-23 — PR #6246 (cursor/photo-panel-focus-b27e) — camera focus and pedal calibration boot code

`(tree) eagerCodeBytes` 3987306 → **3994771** (+7465) on merge train #6306.
Photo Studio and Lighting focus handling adds 4090 bytes in #6246. Pedal handoff and calibration adds 3375 bytes in #6245.
The focus code releases held controls and restores focus when a camera panel closes. The pedal code applies the selected pedal response and dead zone before driving resumes.
Each PR stays within its own absorb. The train reports the sum of their existing fragments.

## 2026-11-22 — Helmet camera controls (codex/helmet-camera-controls)

`(tree) eagerCodeBytes` 3965656 → **3969867** (+4211). The camera needs the saved eye position and vibration scale while driving.
The visor shares its opening geometry across the bezel, reflections and refraction map. The settings panel and camera-settings export share the saved choices. Changing the opening retains the reflection canvas.
Fragment: `ratchets.d/codex--helmet-camera-controls.json`.

## 2026-11-20 — PR #6017 (claude/port-cleanroom-46-53-5973): clean-room fix 45, the two-dry-compound rule in HOW TO PLAY

`(tree) shellNodes` 2321 → **2323** (+2). Deliberate raise past the absorb, on Bryce's `ratchet-raise` (decision issue
#6016). The game disqualifies a driver who finishes a dry race of eight laps or more on one compound
(`SportingRegs.applyCompoundRule`), but HOW TO PLAY never said so. One `dt`/`dd` pair under PIT STOPS is the
two nodes; `tests/unit/help-rules-facts.test.mjs` reads the figures in it from the code that enforces them.
Fragment: `ratchets.d/claude--port-cleanroom-46-53-5973.json (folded)`.
## 2026-11-20 — PR #6024 (claude/ratchet-pin-absorb): pin counts get a 5-pin absorb (Bryce's "Pin slack", D-037)

`(tree) assertPins` ceiling **8140** and `(tree) assertPinsAll` ceiling **10366** are unchanged; each entry gains
`absorb: 5`, the mechanism `eagerCodeBytes` already uses. A branch's own growth of up to 5 pin-shaped asserts since its
merge base is then the commit hook's fragment with no label, and past 5 it still needs Bryce's `ratchet-raise`. Why: with the tip
exactly at both ceilings, #5959, #5966, #5686 and #6014 each added one pin, passed CI, and were refused by merge-gate's
ratchets row at land (each a full CI run wasted). `ratchets.mjs --base` reads the widened absorb as a LOOSEN; this
entry is the recorded reason that lets that one loosen pass (`historyNamesTree`), and the gate's raise row still asks
for `ratchet-raise` on this PR.

## 2026-11-20 — PR #5788 (claude/render-caster-position-only-1118): car shadow casters position-only

`(tree) eagerCodeBytes` 4018312 → **4018390** (+78, stripped code bytes; inside the 5,000 B absorb).
Deliberate raise of the exact boot-wall ceiling; it still needs Bryce's `ratchet-raise` label on the PR.
The growth is this PR's eager `js/car/car-draw.js` and `js/car/car3d.js`. The code is the `_casterOnly`
flag on the two depth-only builds (the team caster and the first-person caster), which lets TLX allocate
position + index alone (about 8 to 10 MB of `carSh` geometry saved per race). The earlier `eagerBytes`
+224 raise (2026-11-19) lapsed when the tip moved to `eagerCodeBytes`.
Fragment: `ratchets.d/claude--render-caster-position-only-1118.json (folded)`.

## 2026-11-19 — PR #5782 (claude/perf-assets-flow-1118): Spa's baked pine fetched; offline note checks only on screen

## 2026-11-19 — PR #5971 (claude/lsp-tool-fixes-1120): apex-lsp factory typing and the G hand-off (#5964, #5965)

`(tree) eagerBytes` 7972011 → **7974642** (+2631). Deliberate raise past the absorb: 54 comment-only
`/** @type {ReturnType<typeof M.create> | null} */` annotations on null-initialised factory variables in eager
files (+2,027; member reads on them resolve 0/626 → 610/626 for apex-lsp, docs/notes/LSP-AND-TOOL-USAGE-2026-11-20.md),
and the one game.js line that hands `G` to `VisorOptics.bind` and getters to `RaceEntryProfile.bindGame` (+604):
their `typeof G` reads never saw game.js's IIFE-local const. Bryce chose to keep the comments (`decision: A` on #5971,
2026-11-20 07:58Z) and applied `ratchet-raise`.
`js/game.js codeLines` 5417 → **5418** (+1). Deliberate raise past the absorb: the bind line above.
`js/game.js lines` 9594 → **9595** (+1). Deliberate raise past the absorb: the bind line above.
Fragment: `ratchets.d/claude--lsp-tool-fixes-1120.json`.

## 2026-11-20 — PR #5953 (claude/batch-5896-5878-5877): share-link undo, repair stop, season points; absorbs #5954 records and drills (#5896, #5878, #5877, #5895, #5888)

`(tree) eagerBytes` 7,972,011 → **7,974,059** (+2,048 B), measured exact on the merge with tip
`fb12c549`. Deliberate raise; Bryce decided the fixes (`decision: A` on #5896, `decision: A` on
#5878, `decision: B` on #5877, 2026-11-20 ~06:36Z) and the orchestrator chose the raise over pruning
unrelated comments (06:56Z); the tree-wide ceiling still needs his `ratchet-raise` label on the PR.
The growth is the fixes' own code in three FULL (eager) files, after trimming their comments:
`js/ui/share-code.js` +1,145 (`importValues` keeps the player's pre-link values across links),
`js/career/season-cal.js` +925 (`seatPlayer`, the seat move) and `js/game.js` +124 (its one-line
call in `makeCars`; also `js/game.js` codeLines/lines +1). The repair-only stop (#5878) is in the
lazy `js/race/pit-lane.js`. #5954 (WIND OFF record class, per-circuit drill bests), folded in on the
orchestrator's call (07:30Z), nets −146 in the eager `js/race/race-insights.js` (comments tightened);
its own fragment is folded into this one. Fragment:
`ratchets.d/claude--batch-5896-5878-5877.json (folded)`.
`(tree) eagerBytes` 8015286 → **8016541** (+1255). Deliberate raise of the exact boot-wall ceiling;
it still needs Bryce's `ratchet-raise` label on the PR. The growth is this PR's eager
`js/track/core/def.js`, `js/ui/platform-session.js`, `js/core/lazy-bundles.js` and `js/track/build-client.js`
(+1793 after the sync onto dec94440; shorter wording of the PR's own new comments took it to +1255).
The code is `TrackDef.scenerySource` + `ENGINE_MODELS`, the one text the page and the build worker read a
circuit's pack-model set from (Spa built procedural pines because `pine_lod0` was spelled only inside an
engine helper), and the IntersectionObserver gate that stops the offline note costing about 620 worker
cache lookups on every boot. Fragment: `ratchets.d/claude--perf-assets-flow-1118.json (folded)`.

## 2026-11-20 — boot wall counts stripped code (Bryce's B+D, D-036)

`(tree) eagerBytes` 7,972,011 (raw source) is **retired** for `(tree) eagerCodeBytes` **4,018,312** (`slack: 0`,
`absorb: 5000`), first measured on tip `d35f2e29` at 4,035,289, re-seeded at 4,037,486 on the sync with `6555994c`
(#5786, #5782, #5902 grew eager code) and at 4,018,312 on the sync with `0dc58899` (#5957's lazy moves, #5721): the same 309 eager scripts with comments and spare whitespace stripped by
`tools/lib/js-strip.mjs` (terser, which Pages ships, reads 3,325,036; the gap is unmangled local names). Comments
were 2,847,130 B (35.7 %) of the old count. A branch's own growth up to 5000 B is the commit hook's fragment with no
label; past it, `ratchet-raise` as before. Open fragments' `eagerBytes` deltas are inert from here (applyFragments
skips a metric ratchets.json no longer names). Evidence: docs/notes/RATCHET-REVIEW-2026-11-20.md.

### PR #5296 (2026-11-20) (claude/audit-fix-hud-perf-covers): eagerCodeBytes for the same W22 growth

`(tree) eagerCodeBytes` 4018312 → **4019863** (+1551), re-measured +1518 on the merge of tip eef0e45f (33 B now shared with the tip). The tip retired `eagerBytes` for
`eagerCodeBytes` (stripped code, #5975), so this branch's `eagerBytes` +1225 fragment
(the 2026-11-19 entry below) is dropped and replaced by this one. Same code, measured on
the merge of tip 322c63a3: the W22 stall/readback covers (race-entry-profile, governor,
loop-health), onboard `resetControls`, css-zoom's ancestor zoom product, tv-graphics and
broadcast fastest-lap, sporting-regs `blueFlagCar`; no new eager module. Extraction was
declined for a 142-file combined PR (orchestrator, 2026-11-20 12:59Z, option A).

### PR #5296 (2026-11-19) (claude/audit-fix-hud-perf-covers): audit W22/W25/W32 fixes on eager scripts

`(tree) eagerBytes` 8015286 → **8016511** (+1225). Deliberate raise past the absorb; the
tree-wide ceiling still needs Bryce's `ratchet-raise` label on the PR. Measured on the
sync merge c48f7b1e against tip dec94440, the growth is this PR's own net change to eager
scripts: onboard +727 (REPEAT CONTROL REMINDERS keeps harvest and races), css-zoom +502
(local-rect zoom product), race-entry-profile +473 (`bindGame` + `readbackCover`),
tv-graphics +445 and broadcast +386 (fastest-lap banner), sporting-regs +180
(`blueFlagCar` export), game +162, governor +112, loop-health +109,
save-schema-registry +67; offset by hud −1081, announce-banner −391, hud-readouts −322,
visor-optics −144. An earlier head had already trimmed the hud.js comment block
(6bd07fa1: +2,693 → +1,225 B); the remaining added comments are short. Fragment:
`ratchets.d/claude--audit-fix-hud-perf-covers.json`.
## 2026-11-19 — PR #5721 (claude/hunt4-fixes-5694): hunt #5694 season and replay fixes

`(tree) eagerBytes` 8,015,286 → **8,017,013** (+1,727 B). Deliberate raise past the absorb; the
tree-wide ceiling still needs Bryce's `ratchet-raise` label on the PR. The growth is the PR's own
fix code in three FULL (eager) files, measured on the sync merge with tip `dec94440`:
`js/career/season-ui.js` +1,022 (Season calendar edits, presets and the stale-tab note spoken
through `LiveRegion`; a removed round drops its sprint mark), `js/career/season-cal.js` +376
(`normalize` keeps sprintIds a set over the calendar) and `js/camera/replay-buf.js` +329 (a field
replaced mid-scrub ends the scrub; `at/apply(NaN)` refused). The data-hub and real-race hunks are
already lazy (LAZY_DATA, LAZY_REAL_RACE) and cost nothing. Fragment:
`ratchets.d/claude--hunt4-fixes-5694.json (folded)`.
## 2026-11-19 — PR #5778 (claude/gameplay-hunt-1118): gameplay-hunt fixes 1–6

`(tree) eagerBytes` 8015286 → **8017662** (+2376), measured on the merge with tip `9db4870f`.
A deliberate raise: the ceiling has been exact (slack 0) since #5819, so any eager growth
needs Bryce's own `ratchet-raise` label on the PR. The growth is this PR's eager code from its
merge base: `js/career/save-migrate.js` +874 (import range clamps), `js/physics/collide.js` +518
(pace-normalised contact severity), `js/career/career-ui.js` +358 (NEW CAREER code check),
`js/input/steer-tuning.js` +355 (DRIVING HELP reads OFF only at gain 0), and
`js/physics/aero-zones.js` +264, `js/physics/consts.js` +190 and `js/physics/ai-band.js` +175
(fix 6, the stale-text corrections). About +1379 of it is whole-line comments, which carry
fix 6's corrected facts. Fragment: `ratchets.d/claude--gameplay-hunt-1118.json`.

## 2026-11-19 — PR #5786 (claude/quali-model-refit-1118): qualifying-model refit, option 1

`(tree) eagerBytes` 8015286 → **8019119** (+3833), measured on the merge with tip `9db4870f`.
A deliberate raise: the ceiling has been exact (slack 0) since #5819, so any eager growth
needs Bryce's own `ratchet-raise` label on the PR. The growth is option 1 of the qualifying
refit (Bryce's `decision: 1`, 2026-11-19 07:36:21Z), in two eager files:
`js/race/quali-model.js` +3469 (the wing term in `carLap`, the human-neutral wing and the
generated `@gen-quali-calib` per-circuit factor block) and `js/physics/ai-drive.js` +364 (the
shared `aeroGrip` / `AERO_GRIP_K` helper the model and the AI's lateral and brake reads now
share). Not taken: a lazy split of the calibration table behind the race-session bundle.
It is unmeasured. Fragment: `ratchets.d/claude--quali-model-refit-1118.json`.
2026-11-20, on the merge with tip `3fd508b5` (#5854 merged first and its `ai-drive.js` side won the
conflict, so the +364 is gone): `eagerBytes` 7968494 → **7971963** (+3469), the `quali-model.js` growth
alone. The fragment was narrowed from +3833 to +3469; nothing was raised beyond what Bryce labelled.
## 2026-11-19 — PR #5747 sync onto 734d0a2d (comments cut so the wall does not rise)

`(tree) eagerBytes` 8,015,949 → **8,015,807** (−142 B). The hunt rows stay; the comments that
explained them were the bytes over the tip, so they were cut and the fragment records the
lowering. No tree-wide raise, so no `ratchet-raise`. `js/track/tracks.js` lines 847 → 848 (+1),
inside the absorb. Fragment: `ratchets.d/cursor--hunt2-rest-5699-c7e1.json (folded)`.
inside the absorb. Fragment: `ratchets.d/cursor--hunt2-rest-5699-c7e1.json (folded)`.
## 2026-11-19 — PR #5679 (claude/picker-outline-centre-5656): select preview outline centred

`(tree) eagerBytes` 8,015,938 → **8,017,320** (+1,382 B). Deliberate raise past the absorb by
Bryce's `decision: A` on #5679 (2026-11-19 18:29Z); the tree-wide ceiling still needs his
`ratchet-raise` label. Measured on the sync merge with tip `99c7832f`: the PR grew eager
`js/ui/select-screen.js` +2,057; trimming its own new comments took back 675. The rest is the fix's
code: the pure `previewMapBand` (free band between caption and stats row), `fitPreviewMapBand`
(pads and centres the map button), its export, and `previewMapSlot` now applying on every layout.
Fragment: `ratchets.d/claude--picker-outline-centre-5656.json (folded)`.

## 2026-11-19 — PR #5738 (claude/appearance-shapes-4529): PORTRAIT & LANDSCAPE, garage PANEL HEIGHT

`(tree) eagerBytes` 8,015,949 → **8,018,824** (+2,875 B). Deliberate raise past the absorb; the
tree-wide ceiling still needs Bryce's `ratchet-raise` label on the PR (needs-decision comment
7013692231). The growth is #4529's own feature code in four FULL (eager) files, measured on the sync
merge with tip `734d0a2d`: `js/ui/appearance-studio.js` +1,687 (the orientation watcher, which must
run at boot to see a settled rotation; on SHARED, the default, it returns at once),
`js/ui/settings-export.js` +569 (the `appearanceShapes` save/backup row), `js/ui/screen-looks.js`
+340 (PANEL WIDTH 60–150 and the new PANEL HEIGHT knob) and `js/ui/settings-tabs.js` +279
(`SettingsNav.presets()`, the lazy loader the swap calls). The swap and the PORTRAIT & LANDSCAPE
row stay lazy in `js/ui/layout-presets.js`. Fragment:
`ratchets.d/claude--appearance-shapes-4529.json (folded)`.
## 2026-11-20 — PR #6003 (claude/desktop-tiers-followup-5951): #5951 folded in; EXTREME code moved lazy (LAZY_GFX_HI)

`(tree) eagerCodeBytes` 3989027 → **4001631** (+12604). Deliberate raise past the 5,000 B absorb, under Bryce's
`ratchet-raise`. The two entries below were raw `eagerBytes` (+49775, +15432), retired by #5975; those deltas are
dropped from both fragments. Bryce's B for this PR (2026-11-20, relayed by the orchestrator): move the tier code into
a lazy bundle rather than raise. Measured stripped growth went from +34,372 to +12,604. The EXTREME / CINEMA code now
lives in lazy files: `js/car/car-hero.js` and `js/render/shared/gfx-hi.js` (the new LAZY_GFX_HI, fetched beside the
backend only when `GfxQuality.detail() >= 2`, never on a phone), `js/garage/hi-prims.js` and
`js/track/scenery/detail.js`. What stays eager, and why:
- the ULTRA (detail 1) code every desktop ULTRA boot runs, about 4.3 KB: car meshHi tessellation (`withDetail`, the
  FOIL_T_HI grid, 48-segment wheels, helmet `hi`, `liveryHi`, the field-lod reach, the car-draw detail keys) and the
  governor's upper shed ladder (`js/perf/governor.js` +1,690, gated on `detail() > 0`, sheds raysHi / ssaoHi /
  superSample);
- `js/perf/quality-preset.js` +2,207: the EXTREME row, `detail()` / `feature()` / FEATURES, which every seam and the
  GRAPHICS setting read;
- one guarded hook per EXTREME seam (car ~2.35 KB, render ~1.6 KB, garage ~0.6 KB, track ~0.3 KB), plus the loader
  (`renderer-boot.js` +285, `js/roster.js` +337), the TLX dev-flag keys (`save-schema-registry.js` +268), `game.js` +172
  (`setCinema`) and `lazy-bundles.js` +128.

`assertPins` +52 / `assertPinsAll` +64 come from the follow-up's tier tests (tier-record 15, tlx-mat-detail 12,
assets-pack 8, tsl-gi 6, …): source pins on TSL shader wiring and the tier record's `ran:` fields, which no Node test
can check by behaviour (no GPU). `vmSrcLoads` +8 are the new unit files' VM loads. Fragment:
`ratchets.d/claude--desktop-tiers-followup-5951.json (folded)`.

## 2026-11-20 — PR #6003 (claude/desktop-tiers-followup-5951): follow-ups to the desktop tiers, real-GPU tier gate

`(tree) eagerBytes` 8021786 → **8037218** (+15432), on top of #5951's ceiling. Deliberate raise past the
absorb, under Bryce's chat ask for the follow-up (2026-11-20: "in follow up pr fix more and implement the
test") and his earlier "Increase budget or remove comments"; the tree-wide ceiling still needs his own
`ratchet-raise` label on the PR. What is eager: the car follow-ups in `js/car/*` (loft UVs, bevels, garage hero
copy, the nearest-rival 2048 livery cycle: most of the growth), the tier record in
`js/perf/gfx-debug-overlay.js` and its three one-line accessors, the crowd flag and re-chunk kerb geometry in
`js/track/tracks.js`, one reset key in `js/perf/renderer-picker.js`. Shadows, motion vectors, temporal SSGI,
AgX and the crowd shader are in lazy files. Other ceilings in the fragment: `js/car/car3d.js` lines +36,
`js/track/tracks.js` lines +7, `assertPins` +21, `assertPinsAll` +27, `vmSrcLoads` +1. Fragment:
`ratchets.d/claude--desktop-tiers-followup-5951.json (folded)`.

## 2026-11-20 — PR #5951 (claude/trusting-clarke-01d9ui): desktop graphics tiers above ULTRA

`(tree) eagerBytes` 7972011 → **8021786** (+49775). Deliberate raise past the absorb, asked for
by Bryce in chat (2026-11-20: "Increase budget or remove comments"); the tree-wide ceiling still
needs his own `ratchet-raise` label on the PR. The new render, mesh and garage code is in lazy
files (`tsl-aa.js`, `tsl-gi.js`, `tsl-carsurf.js`, `mesh-detail.js`, `track/scenery/detail.js`,
`garage/hi-prims.js`); what is eager is the code that must sit in files the shell already boots:
the `GfxQuality` detail seam (`quality-preset.js`), the governor's upper shed ladder
(`governor.js`), cascades and extra lamp maps (`shared/shadow-pass.js`), the light budget and lamp
grid (`light-budget.js`, `lamp-chunks.js`, `frame-lights.js`), the HD pack tier (`shared/assets.js`),
the mirror cap (`mirror-pass.js`), the track build's detail fields (`tracks.js`, `build-client.js`)
the garage's dense-primitive scope (`js/garage/*`) and the car detail tiers (`js/car/*`: segment
counts, the hero-car refine pass and the modelled parts, about +24 KB). Other ceilings in the same fragment:
`js/car/car3d.js` lines +36, `js/track/tracks.js` lines +25, `js/game.js` lines +1 / codeLines +1 (one `setCinema` line),
`assertPins` +28, `assertPinsAll` +34, `vmSrcLoads` +5 (the new unit files). Fragment:
`ratchets.d/claude--trusting-clarke-01d9ui.json (folded)`.

`ratchets.d/claude--appearance-shapes-4529.json (folded)`.
## 2026-11-19 — PR #5576 (claude/pack-tier-follows-quality-5561): pack tier follows the GRAPHICS preset

`(tree) eagerBytes` 8,015,949 → **8,017,580** (+1,631 B). Deliberate raise; Bryce chose it with
`decision: A` on #5576 (2026-11-19T15:08Z), and the tree-wide ceiling still needs his
`ratchet-raise` label on the PR. The growth is #5561's feature code in two FULL (eager) files,
measured on the sync merge with tip `734d0a2d` after trimming the PR's own comments to one line
each: `js/perf/quality-preset.js` +943 (`syncPack` and its pause/race `MutationObserver`, called
from the eager `GfxQuality.set`) and `js/render/shared/assets.js` +688 (`followQuality` and the
forced-tier `_pinned` flag). A lazy bundle (option B) was declined: both hook the eager preset
path. Fragment: `ratchets.d/claude--pack-tier-follows-quality-5561.json (folded)`.

## 2026-11-19 — PR #5793 (claude/tt-garage-pit-end): TIME TRIAL pit lane and END TIME TRIAL (#5789)

`(tree) eagerBytes` 8015286 → **8016346** (+1060), measured on the merge with tip `dec94440`.
A deliberate raise: the ceiling has been exact (slack 0) since #5819, so any eager growth
needs Bryce's own `ratchet-raise` label on the PR. The growth is the END TIME TRIAL hook in
eager files: `js/game.js` `endTimeTrialFromBox` and the WORK ON CAR slot's TT branch,
`js/garage/setup-camera.js` `startPitIn` (the pit drive-in with a hand-back),
`js/ui/hud.js` the END TIME TRIAL label, and `js/garage/arrival.js` the SKIP label option. This
PR's own comments were trimmed first (−242 B). The pit-lane changes live in the lazy
`js/race/pit-lane.js` and cost no boot bytes. A lazy split would need new seams into
setup-camera's closure and game.js locals, so it was not taken. Fragment: `ratchets.d/claude--tt-garage-pit-end.json`.
## 2026-11-19 — PR #5706 (claude/replay-follow-rank-5653): rollback re-lands, replay and share card

`(tree) eagerBytes` 8,015,286 → **8,016,355** (+1,069 B). Deliberate raise past the absorb; the
tree-wide ceiling still needs Bryce's `ratchet-raise` label on the PR. The growth is the PR's own
re-landed fix code (#5653 step 2) in six FULL (eager) files, measured on the sync merge with tip
`dec94440`: `js/share/share-card-data.js` +302 and `js/share/share-card-layout.js` +258 (share
links kept intact, the STREAK line stops short of the QR; both eager because a HARD_EDGES pair has
`daily-challenge.js` read them at eval), `js/ui/hud-skin.js` +243 (a custom accent's ink reaches
4.5:1), `js/camera/replay-buf.js` +215 (a NaN pose keeps the previous sample),
`js/ui/results-story.js` +33 (a classified retiree keeps its podium tile) and
`js/physics/wall-end-face.js` +18 (reverse travel held at the face). The real-replay, real-race,
share-card-chips, transport and XR hunks are already lazy. Fragment:
`ratchets.d/claude--replay-follow-rank-5653.json (folded)`.

## 2026-11-10 — PR #5276 (claude/audit-fix-credits-notices): Settings › ABOUT & CREDITS (audit W13)

`(tree) shellNodes` 2256 → **2322** (+66). Deliberate raise past the 40-line absorb; the
tree-wide ceiling still needs Bryce's `ratchet-raise` label on the PR. The growth is
the new Settings page the audit asked for (door + section, 3 nodes) and its 63
generated rows (`<!-- @gen-notices:credits -->`, written by `desktop/scripts/notices.mjs`
from the vendor licence/MANIFEST files and assets CREDITS files): the third-party
notices must be visible, static rows that `gen:check` keeps in step with what ships.
The `<b>` wrappers were dropped and the new CSS uses id/attribute selectors, so
`cssClasses` is unchanged. Fragment: `ratchets.d/claude--audit-fix-credits-notices.json`.
Summary: Why every size-ratchet number moved, 2026-08 → 2026-09-03; the live numbers are `tests/data/ratchets.json`.

## 2026-10-20 — PR #3164 (cursor/design-aero-d3c-7e2a): concept-sheet wings + floors (B·D3c/D3d)

`js/car/car3d.js` lines 2630 → **2693** (+63). Deliberate raise past the 40-line absorb.
The growth is the opt-in consumers of the four concept-sheet aero rows (Terrace /
Flatline / Updraft / Swell) and four diffuser floor rows: front endplate accent tips
(epTip 2/3), the rear tip fins and Flatline's trailing-edge stripes, the rwPlanes 1
single-flap wing (no DRS pod/rail where no DRS plane exists — a pod there floats
73–84 mm), Flatline's rwGap main plane (`rearMainOf`) and the pylon / swan-neck seats
that keep single-flap wings on their mounts (car-fit-audit: 11 floating-wing GAP rows
gone), and the `diffShape` tunnel/fence variants. Every block is gated on a recipe key
absent from shipped rows: 671 deploy-tip builds hash-identical. The geometry helpers
live in `js/car/car-body-geom.js` (not ratcheted). Fragment delta:
`ratchets.d/cursor--design-aero-d3c-7e2a.json` (+62 lines vs the merge base).

## 2026-10-19 — PR #2924 (cursor/body-styles-r8n5): concept body silhouette pass

`js/car/car3d.js` lines 2218 → **2259** (+41). Deliberate raise past the 40-line absorb.
Growth is the BODY_STYLES table (`coverLift`, amplified needle/anteater/arched/wedge
nose/pod/cover knobs so side and 3/4 clear DAD's SUBTLE_PCT), `ALLOW_TEAM_BODY_SWAP`
gate (team chassis stay out of the picker until a dedicated pass), and the short
comments that document the silhouette contract. Companion geometry lives in
`js/car/car-body-geom.js` (not ratcheted). Fragment delta:
`ratchets.d/cursor--body-styles-r8n5.json (folded)`.
## 2026-10-19 — PR #2839 (cursor/parts-style-m7q3): STYLE reskins readable after DAD review

`js/car/car3d.js` lines 2218 → **2289** (+71). Deliberate raise past the 40-line absorb.
The growth is the STYLE readability consumers Bryce's MERGE-HOLD asked for: taller
floor fences (fenceCap scales with fenceH; edgeLip to 2), sealed Full Disc path
helpers live in `car-wheels.js`, painted gearbox strakes / Smooth Case belly plate,
larger fuel `capBig`, Fenced Halo crest vanes + brow, thicker ERS LED strip, taller
exhaust stacks, and skirt tiering. Fragment delta:
`ratchets.d/cursor--parts-style-m7q3.json (folded)` (+71 lines). No wholesale
replacement — each block is gated on an existing STYLE recipe key.

## 2026-10-18 — PR #2856 (cursor/captions-comfort-d9e8): captions wave 1 (#1597)

`css/hud.css` codeLines 2193 → **2239** (+46), lines 2428 → **2475** (+47). Deliberate raise past the
40-line absorb. The growth is the `#captions` strip (position/size/background tokens, speaker tint,
spotter line, reduced-motion), plus `index.html` shell nodes for the HUD caption root. Tree metrics
`cssClasses` (+7), `dynamicIdReads` (+1), `rawColor` (+2), `shellNodes` (+7) move with the new markup
and loading-card caption line. Fragment delta: `ratchets.d/cursor--captions-comfort-d9e8.json (folded)`.

## 2026-10-15 — PR #1922 (cursor/host-remove-guest-7951): host removes a guest from VS Friend

`js/net/lobby.js` lines 2194 → **2306** (+112). Deliberate raise past the 40-line absorb. The growth is
the feature: the seat roster (`rosterSeatRow`, player count, ready dot with `role="img"`), the host's
single Remove button (`hostRemoveRow`; `verifyRow` no longer adds a second one), the evict path that keeps
the host in the waiting room and rotates the room code (`rotateRoomAfterEvict`), and the ack-before-close
eviction (`LEFT { evicted }`, the guest closes its own end, `EVICT_GRACE_MS` fallback) so the guest reads
"The host removed you" rather than "The host left". Tree `cssClasses` / `rawColor` / `shellNodes` move with
the roster markup; the dead `.vs-ready` and `[data-verify-remove]` rules are deleted against it.
## 2026-10-15 — PR #1928 ship merge `e8f052304`: HUD caps catch-up (footprint audit)

Merge `claude/f1-game-project-26h3ng` into `cursor/footprint-audit-7c2d` to refresh the
branch before ready; no OWNED footprint/tool edits in the HUD files. `css/hud.css` codeLines
2122 → **2165** (+43), lines 2346 → **2393** (+47); `js/ui/hud.js` codeLines 1594 → **1596**
(+2), lines 2652 → **2654** (+2); `js/game.js` codeLines 5137 → **5138** (+1). Deliberate
`tests/data/ratchets.json` remeasure on the merged tree so Structural guards `--base` clears;
the footprint feature commit `62005ca73` is unchanged.

## 2026-10-14 — sync #1501 onto ship tip `151cc6569`: absorb game.js +1

`js/game.js` codeLines 5099 → **5100**, lines 9376 → **9377**. Sync of `cursor/hud-announce-stack-577d` onto ship after #1462/#1469/#1486/#1497; ship tip alone grew past both ceilings by 1. Deliberate sync absorb (`ratchets.mjs --update`) — not an OWNED extraction. Also took ship lower on `js/lighting/presets.js` lines 8341 → **8251**.
## 2026-10-14 — title retention icons (cursor/title-tile-icons-a2a1)

`shellNodes` 2173 → **2181** (+8). CONTINUE and DAILY TIME TRIAL were the last
title tiles without Lucide `.btn-ico` strokes; the two inline SVGs add eight
tags (`circle-play` = svg+circle+polygon, `calendar` = svg+3×path+rect). No
markup elsewhere grew. Deliberate raise so every title door matches the
play-now / explore / rooms icon pattern.

## 2026-10-14 — PR #1460 (cursor/hud-adapt-3f9a): the phone HUD sizing pass, two rounds

`js/ui/hud.js` codeLines 1424 → **1445** (+21), lines 2426 → **2489** (+63); `css/hud.css` codeLines
1960 → **2019** (+59), lines 2158 → **2226** (+68). Deliberate raise past the 40-line absorb. The code
growth is the fixes themselves — the cluster span that skips the dock-anchored TYRES (the dock cap bit to
0.70 at the shipped settings on every chase phone), the right column as one stack with one zoom, the
BUTTON SIZE floor token, `data-flag-low`, the RELATIVE drop mask, the OVERTAKE gate order, the pit arrow
cache, the DELTA refit — and the rest is the comments that carry the hud-mock measurements each fix was
judged by (168 cells before / after: 86 → 22 red cells, 40 → 0 capped docks, 56 → 0 sub-10px text;
`docs/archive/notes/HUD-ADAPT-2026-10-14.md`). Nothing in either file was replaced wholesale, so there was nothing
to delete against it; the structural shrink is the band allocator (`HUD-PHONE-LAYOUT-PLAN-2026-10-10.md`),
which replaces the fit's hand-stacked offsets in one PR.

## 2026-10-11 — sync #1385 again: HUD caps to current ship tip

`js/ui/hud.js` → **1411 / 2399**; `css/hud.css` → **1960 / 2158** (ship tip after further HUD merges; same measure as #1437 tip). Catch-up absorb already on this branch. Source-pin raw `game.js` reads 351 → **357** (ship unit growth). Doc floors README/TESTING 550+ → **600+** (605 unit suites on disk).


## 2026-10-11 — sync #1385: re-measure HUD caps after ship #1386/#1387/#1395

`js/ui/hud.js` codeLines 1345 → **1393**, lines 2281 → **2377**; `css/hud.css` codeLines 1926 → **1953**, lines 2120 → **2150**. Ship tip after the visual-spotter / give-back / layout-cache HUD merges grew past both ceilings without a raise (same measure as open #1437). Deliberate sync cure on `cursor/r3-touch-hud-db7b` — not an extraction; no OWNED hud.js growth in this PR beyond the ship union. Also ports #1437's `--base` absorb catch-up in `tools/check/ratchets.mjs`: a ceiling raise past 40 fails only when the SOURCE file metric also grew past absorb since the base (ceiling-only remeasure → warning).


The line-count ratchet on the big modules lived in the `module-size` unit test
from 2026-08 until 2026-09-03, when it became `tests/data/ratchets.json` +
`tools/check/ratchets.mjs` (Phase 1-lite of `docs/research/TREE-RESTRUCTURE-2026-09.md`).
Every raise and lower was recorded as a comment beside its number; those comments
are preserved here verbatim, per file, as the record of WHY each number moved.
The live numbers are in `ratchets.json`; nothing here is asserted.

2026-10-11 third re-measure after ship #1351 (phone HUD overlaps) landed on tip
`bdbfa191a`: hud.js **1411 / 2399**, hud.css **1960 / 2158**. Prior #1437 snap to
1393 / 2377 was already short once the merge tree carried #1351's growth.

2026-10-10 the HUD joins the ratchet: `js/ui/hud.js` (codeLines **1330**, lines
**2246**) and `css/hud.css` (codeLines **1917**, lines **2109**), at ship `107d232f1`.
Every open HUD branch was growing the pair (the band-allocator refactor +474 net,
#1316 +76, #1351 +56, #1366 +55) because each phone bug got its own repair pass on
top of the last. Owner decision: a HUD replacement deletes what it replaces in the
same PR, and growth past the 40-line absorb says why
(`docs/notes/HUD-CODE-AUDIT-2026-10-10.md` §net-lines rule).
Re-measured on the merged tree before landing: #1366 (Phase 0 top-band fix) merged
first and grew the pair, so the ceilings start at **1345 / 2281** (hud.js) and
**1926 / 2120** (hud.css), ship `325100c05`.

2026-09-15 UI integration: shell nodes 1568 → 1519 after consolidating Driving
under Settings, removing duplicate pause controls and simplifying Help markup.
The newer practice goals and session review remain. Shell slack is tightened to 25.

2026-09-22 the portrait drawing: `shellNodes` 1751 → **1790**, a second SVG and
the groups of a second picture. The title art is now TWO drawings: the
landscape one is the car mesh through the garage orbit, the portrait one is the
same pair from behind, driving up the frame with their marks trailing down it.
A tall phone had been getting the landscape drawing cropped or shrunk to a
strip, which is the shape problem no crop solves — the subject is 3.3x wider
than it is tall and the slot is the other way round. The portrait half is
TRACED off a real render rather than projected (the reason is on sceneTop), so
it costs far fewer groups than the projected attempt it replaced, and it drops
the bleed and ambient passes so the raise stays inside the commit hook's 40-node
absorb — CI's ratchet-vs-base check fails a bigger raise on a direct push,
which has no PR body to carry the reason. Only one of the two is ever rendered
(display:none, not opacity), so the cost is bytes in the shell, not paint on
the phone.

2026-09-22 title framing: `shellNodes` 1750 → **1751**, one `<g id="tc-frame">`
around the generated title art. The phone shapes need different framing of the
same drawing — portrait off the left edge, landscape smaller and lower so the
trail clears the button column — and a transform on `#title-car` itself counts
toward `#overlay`'s scrollWidth, which is what took `ui-scale > portrait` red.
One node inside the svg buys both, and the svg viewport clips what it moves out.

2026-09-22 coverage ratchets (Track B): three new `tree` metrics, each a way a
suite can look larger than it is. `zeroRefModules` = 0 (the census found one,
`js/physics/body-attitude.js`; `tests/unit/body-attitude.test.mjs` closed it, and
the ceiling starts at zero so it stays closed). `implicitAsserts` = 40 (spec tests
whose only assertion is a `waitForFunction`; a timeout there reads as a hang, not
a wrong value — convert as touched). `twinDebt` = 7, the portable browser specs
still on the browser gate after the first `ADAPTED` batch (7 specs, each with a
proven mutant; 40 before it, 22 while 16 specs briefly imported `test` from the
fixtures — reverted, the import changes their browser run); `BROWSER_ONLY` in
`tools/ci/twinned-specs.mjs` names the ones that must stay (with the reason), so
this can reach zero. All three `slack: 0`: lower them, never bank headroom.

# Ceiling history — the module-size ratchet, 2026-08 → 2026-09-03

## 2026-12-25 — PR #<n> (cursor/daily-share-class-15121): #15121 evening/weekly guard on APXC1 ~open

`(tree) eagerCodeBytes` 4097196 → **4097246** (+50). Deliberate raise past the absorb: refuse `~open` without a day in `lapBody` and only encode class when `shareOpts.day` is set (#15121).
Fragment: `ratchets.d/cursor--daily-share-class-15121.json` (combined +299 on branch).

## 2026-12-25 — PR #<n> (cursor/daily-share-class-15121): #15121 APXC1 lap link ~open for open-setup Daily share card

`(tree) eagerCodeBytes` 4096947 → **4097196** (+249). Deliberate raise past the absorb: optional fourth `~open` field on APXC1 lap codes and openDaily mode in `share-code.js` / results-sheet encode (#15121).
Fragment: `ratchets.d/cursor--daily-share-class-15121.json`.

The line-count ratchet on the big modules lived in the `module-size` unit test
from 2026-08 until 2026-09-03, when it became `tests/data/ratchets.json` +
`tools/check/ratchets.mjs` (Phase 1-lite of `docs/research/TREE-RESTRUCTURE-2026-09.md`).
Every raise and lower was recorded as a comment beside its number; those comments
are preserved here verbatim, per file, as the record of WHY each number moved.
The live numbers are in `ratchets.json`; nothing here is asserted.

2026-10-10 the HUD joins the ratchet: `js/ui/hud.js` (codeLines **1330**, lines
**2246**) and `css/hud.css` (codeLines **1917**, lines **2109**), at ship `107d232f1`.
Every open HUD branch was growing the pair (the band-allocator refactor +474 net,
#1316 +76, #1351 +56, #1366 +55) because each phone bug got its own repair pass on
top of the last. Owner decision: a HUD replacement deletes what it replaces in the
same PR, and growth past the 40-line absorb says why
(`docs/notes/HUD-CODE-AUDIT-2026-10-10.md` §net-lines rule).
Re-measured on the merged tree before landing: #1366 (Phase 0 top-band fix) merged
first and grew the pair, so the ceilings start at **1345 / 2281** (hud.js) and
**1926 / 2120** (hud.css), ship `325100c05`.
2026-10-11 #1389 tip-red: pit leaveGarage before closeRaceSheets (2-F2); keep
1a-F3 (no G.replayBuf expando — trap create in race-flow test). game.js ceilings
unchanged after the follow-up.
2026-10-11 #1389 sync onto ship `986462257` (#1378 quitToMenu close + openQualiBody
lights): hand-union kept hunt3 `closeRaceSheets` with ship's advanced/lighting/audioset
hide and `els.lights.hidden`. game.js ceilings **4977 / 9188** (+1 code / +1 lines).
2026-10-11 third re-measure on ship `2e1725b34` (sync of #1382 ci-health onto the
squash absorb of #1351/#1381/#1408/#1411/#1420/#1432): round-3 HUD PRs (#1395,
#1387, #1386) then #1351 phone-HUD overlaps merged without their planned raises,
so ship read OVER (hud.js +66 code / +118 lines, hud.css +34 / +38) and Structural
guards stayed red on every PR. New ceilings: hud.js **1411 / 2399**, hud.css
**1960 / 2158**. Same `--update` lowered game.js 4976 → 4974 code / 9195 → 9186
lines. `compareToBase` now clears a raise past the 40-line absorb when this file
also moved (written reason = the gate; #1437 was stuck red without that).
2026-10-10 second re-measure, ship `33ea003c1`: #1375 landed first, then the round-3
HUD PRs (#1395 viewport cache, #1387 give-back countdown, #1386 visual spotter) merged
without the raises they had planned, so ship read OVER by hud.js +48 code / +96 lines
and hud.css +27 / +30 and Structural guards went red on every PR. New ceilings:
hud.js **1393 / 2377**, hud.css **1953 / 2150**. The same update lowered game.js
4976 → 4974 code / 9195 → 9186 lines (it had shrunk). Owner decision: raises with a
stated reason are fine; the allocator's own raise follows when it lands. (#1380 sync
onto ship absorbed the same raise as #1437 so the merge commit could land.)
2026-10-11 third re-measure after ship tip `23641805f` (PR merge trees for #1380):
#1351 and later HUD work grew past the second-remeasure ceilings, so Structural guards
failed on the merge ref (hud.js +18 code / +22 lines, hud.css +7 / +8). New ceilings:
hud.js **1411 / 2399**, hud.css **1960 / 2158**. Unit-suite floor 550+ → 600+ (605 on disk).

stated reason are fine; the allocator's own raise follows when it lands.
2026-10-11 third re-measure (PR #1376 sync onto ship after #1351/#1394/#1430):
hud.js **1411 / 2399**, hud.css **1960 / 2158**. Same catch-up policy as below —
source files unchanged on this docs PR; ceilings track already-landed ship size.

2026-10-11 absorb catch-up (`tools/check/ratchets.mjs --base`): a ceiling raise
past 40 lines fails only when the SOURCE file's metric also grew past 40 since
the base. A re-measure that tracks size already on the tree (file delta ≤ 40) is
a warning, not a red — #1386/#1387/#1395 grew HUD without raising the #1375 caps,
and every PR that re-snapped hit Structural guards with no CI override for a
stated reason. Real source growth past absorb still fails on the PR run.

2026-10-11 #1431 sync onto ship after #1437: `js/game.js` codeLines 4974→4977 /
lines 9186→9189. Not merge duplication — the only game.js delta vs ship is the
#1435 NEW FRIEND ROOM `resMenu.onclick` (quit then open VS FRIEND). sync-pr's
union-budget guard saw mine=0/+2 against a stale base after #1437 lowered the
ship caps; hand-resolved ratchets via --update on the clean merge.

2026-10-11 #1431 sync onto ship after #1313+#1398: `js/game.js` codeLines
4990→**4994** / lines 9207→**9211**. Same NEW FRIEND ROOM delta; sync-pr union
budget was 4990+3 / 9207+3 and measure was one over — hand `--update` on the
clean merge (not duplication).

2026-10-11 third re-measure after ship #1351 (phone HUD overlaps) landed on tip
`bdbfa191a`: hud.js **1411 / 2399**, hud.css **1960 / 2158**. Prior #1437 snap to
1393 / 2377 was already short once the merge tree carried #1351's growth.

2026-10-11 re-measure on sync of #1403 onto ship (after #1351 phone HUD overlaps):
hud.js **1411 / 2399**, hud.css **1960 / 2158**. Same update lowered game.js
4976 → 4974 code / 9195 → 9186 lines. Unblocks Structural guards on the merge
tree; #1437 carries the same HUD snap for ship.
2026-10-11 re-measure on ship after #1386/#1387/#1395 (and later HUD merges) grew
the pair without raising the ceilings: hud.js **1411 / 2399**, hud.css **1960 /
2158** (`ratchets.mjs --update` on the #1392 sync tree). Unblocks Structural
guards on every PR whose CI merge pulls the grown HUD.
2026-10-11 ship catch-up + F-01 (#1409): after #1375, round-3 HUD PRs (#1395
viewport cache, #1387 give-back, #1386 spotter) and then #1351 (phone HUD
overlaps) landed without their planned raises, so ship tip / PR merge refs
read OVER (Structural guards red). Re-measure on the synced #1409 tree
(ship `23641805f` + F-01 `zoomDiv` feature-detect): hud.js **1412 / 2403**
(+1 code / +4 lines over the ship-only remeasure of 1411 / 2399 — the F-01
`_noCssZoom` const and its comment), hud.css **1960 / 2158**. Sibling #1437
owns the ship-only remeasure; this tip needs the F-01 +1 as well. Also
reworded four comment `game.js's` hits (source-pin ≤351). After #1437
merged, a later sync keeps hud.js at **1412 / 2403** over ship's
**1411 / 2399** and takes the suite floor **600+**.
2026-10-11 absorb catch-up (`tools/check/ratchets.mjs --base`): a ceiling raise
past 40 lines fails only when the SOURCE file's metric also grew past 40 since
the base. A re-measure that tracks size already on the tree (file delta ≤ 40) is
a warning, not a red — #1386/#1387/#1395 grew HUD without raising the #1375 caps,
and every PR that re-snapped hit Structural guards with no CI override for a
stated reason. Real source growth past absorb still fails on the PR run.

2026-10-11 ship sync on #1384: HUD re-measured after merge with ship tip
(post-#1408/#1351 growth): `js/ui/hud.js` → codeLines **1411** / lines **2399**,
`css/hud.css` → codeLines **1960** / lines **2158**. Ceiling catch-up in
`ratchets.mjs --base` (same day) keeps Structural guards green. Source-pin
raw `game.js` reads ceiling 351 → **356** (merge brought more canary pins).
2026-10-11 third re-measure after ship #1351 (phone HUD overlaps) landed on tip
`bdbfa191a`: hud.js **1411 / 2399**, hud.css **1960 / 2158**. Prior #1437 snap to
1393 / 2377 was already short once the merge tree carried #1351's growth.
2026-10-11 HUD catch-up remeasure (#1378 steward): ship tip was OVER after
#1375 landed caps then #1386/#1387/#1395 grew HUD without raises. Remeasured
on this tip via `ratchets.mjs --update`: **js/ui/hud.js** 1345/2281 → **1393/2377**,
**css/hud.css** 1926/2120 → **1953/2150**; game.js lowered 4976/9195 → 4974/9186.
Paired with the `--base` absorb catch-up so Structural guards can go green.

2026-10-11 HUD remeasure after ship sync (#1378): PR merge-ref CI saw ship-grown
HUD past the prior tip caps (Structural guards tooling A). Remeasured on the
synced tree: **js/ui/hud.js** 1393/2377 → **1411/2399**, **css/hud.css** 1953/2150 →
**1960/2158**. Also raise docs/TESTING.md unit-suite floor 550 → 600 (disk 605).
2026-10-10 ship tip catch-up (#1416): after #1386 / #1387 / #1383 / #1395 landed
HUD features without ceiling snaps, ship `33ea003c1` measured **OVER**
(`hud.js` lines 2377 > 2281, codeLines 1393 > 1345; `hud.css` lines 2150 > 2120,
codeLines 1953 > 1926) — Structural guards tooling-A red on the deploy branch
itself (run `38062352465`). Snap ceilings to the merged tree:
`hud.js` **1393 / 2377**, `hud.css` **1953 / 2150**; `game.js` lowered slightly
(4976→4974 codeLines, 9195→9186 lines). Past the 40-line absorb on purpose:
this is the net-lines catch-up the audit required, not new HUD code in #1416
(tools-only: hud-mock + ui-mock-core).

2026-10-11 ship tip re-snap (#1416): after #1351 (phone HUD overlaps) and further
ship merges, tip `2e1725b34` measures `js/ui/hud.js` codeLines **1411**, lines
**2399** and `css/hud.css` codeLines **1960**, lines **2158** (still OVER the
#1375 caps). Ceilings snapped to those values so a PR merge with current ship
passes absolute ratchets. `ratchets --base` past-absorb raises clear when this
file documents the path + new ceiling (machine-checked reason).

2026-09-15 UI integration: shell nodes 1568 → 1519 after consolidating Driving
under Settings, removing duplicate pause controls and simplifying Help markup.
The newer practice goals and session review remain. Shell slack is tightened to 25.

2026-09-22 the portrait drawing: `shellNodes` 1751 → **1790**, a second SVG and
the groups of a second picture. The title art is now TWO drawings: the
landscape one is the car mesh through the garage orbit, the portrait one is the
same pair from behind, driving up the frame with their marks trailing down it.
A tall phone had been getting the landscape drawing cropped or shrunk to a
strip, which is the shape problem no crop solves — the subject is 3.3x wider
than it is tall and the slot is the other way round. The portrait half is
TRACED off a real render rather than projected (the reason is on sceneTop), so
it costs far fewer groups than the projected attempt it replaced, and it drops
the bleed and ambient passes so the raise stays inside the commit hook's 40-node
absorb — CI's ratchet-vs-base check fails a bigger raise on a direct push,
which has no PR body to carry the reason. Only one of the two is ever rendered
(display:none, not opacity), so the cost is bytes in the shell, not paint on
the phone.

2026-09-22 title framing: `shellNodes` 1750 → **1751**, one `<g id="tc-frame">`
around the generated title art. The phone shapes need different framing of the
same drawing — portrait off the left edge, landscape smaller and lower so the
trail clears the button column — and a transform on `#title-car` itself counts
toward `#overlay`'s scrollWidth, which is what took `ui-scale > portrait` red.
One node inside the svg buys both, and the svg viewport clips what it moves out.

2026-09-22 coverage ratchets (Track B): three new `tree` metrics, each a way a
suite can look larger than it is. `zeroRefModules` = 0 (the census found one,
`js/physics/body-attitude.js`; `tests/unit/body-attitude.test.mjs` closed it, and
the ceiling starts at zero so it stays closed). `implicitAsserts` = 40 (spec tests
whose only assertion is a `waitForFunction`; a timeout there reads as a hang, not
a wrong value — convert as touched). `twinDebt` = 7, the portable browser specs
still on the browser gate after the first `ADAPTED` batch (7 specs, each with a
proven mutant; 40 before it, 22 while 16 specs briefly imported `test` from the
fixtures — reverted, the import changes their browser run); `BROWSER_ONLY` in
`tools/ci/twinned-specs.mjs` names the ones that must stay (with the reason), so
this can reach zero. All three `slack: 0`: lower them, never bank headroom.

## Why a ratchet (the original header)

```
module-size.test.mjs — a RATCHET on the files that only ever grow.
docs/ARCHITECTURE.md records that the July reorg took js/game.js from 8,955
lines to ~4,700, and that it is back over 8,000: "extraction moved code out
once and nothing stopped it accumulating again, because no guard bounds the
file."
This session watched that happen in miniature. Two extractions
(js/physics/aero-zones.js, js/fx/skidmarks.js) took 91 lines out of game.js,
and a concurrent branch put 130 back in over the same period. Nobody did
anything wrong — there was simply nothing that would notice, and the net
direction of an unbounded file is always up.
So: a ceiling per file, and the rule that you LOWER it when you extract.
Raising one is allowed — this is a ratchet, not a cap on doing work — but it
has to be a deliberate edit here with a reason in the commit message, which
is the whole point. A number nobody can raise gets deleted the first time it
is inconvenient; a number you must look at gets thought about.
Same idiom as tools/track/clip-baseline.json and tools/track/coplanar-baseline.json, and
as the FLOOR in tools/ci/fixture-consumer-audit.mjs.
```

## `js/game.js` — last ceiling 9235

- The monolith. Every line removed here is the point of the extraction work;
- js/game/ is where it goes. Do not raise this to land a feature — put the
- feature in a module. (7970 -> 7975 in the 2026-08 audit fix train: net +3
- after dead-code removals, from comments explaining real fixed bugs at
- their sites — the quali-Escape guard, the DRIZZLE gates, the vLat basis
- label. Bug-explaining comments are the one growth the ratchet tolerates.)
- Lowered from 7975 after the R1 audio-panel extraction (AUDIT-SYNTHESIS)
- took the MUSIC & SOUND panel out — the ratchet follows the file down.
- 7795 -> 7804 for aTop(): the ground-truth acceleration next to vTop(), plus
- the comment recording the mismatch it fixes (js/race/quali-model.js modelled the
- field at pace-5 acceleration into a pace-scaled ceiling). It belongs beside
- vTop()/vStd()/aStd() and nowhere else, so this is a bug-explaining growth of
- exactly the kind the note above tolerates — not a feature.
- 7804 -> 7810 for the G.netNow accessor + backing store + the comment saying
- why: netplay/apex wrote G.netNow at four sites and this file declared it
- NOWHERE, so it existed only as an expando (the countT bug's shape, and what
- would make an Object.seal(G) throw). Declaring a member the façade already
- pretends to own is the ratchet-tolerated growth, not a feature.
- 7810 -> 7826 for the garage turntable's fit-to-visible-region distance, plus
- the comment recording what was wrong: SP_DIST_DEF framed the car against the
- WHOLE frustum while the docked panel covers a third of it, so every broadside
- swing ran the wings off both edges. The lens shift that creates the visible
- region already lives here, three lines up, and the fit is the same
- measurement — splitting them would put two halves of one framing rule in two
- files. Bug-explaining growth at the site of the bug, not a feature.
- 7896 -> 7912 for the ACTIVE AERO flap distance gate, plus the comment
- recording why its radius differs from the brake rings' 40 m twelve lines
- above. The flaps were the one per-car detail draw with no distance test —
- ~84 draws a frame for the field, each a VAO bind the cache always misses,
- because every flap element is its own mesh. The gate belongs beside the
- draw it guards and beside the ring gate it mirrors; moving it out would
- separate two halves of one "how far do small car details stay worth
- drawing" rule. Bug-explaining growth at the site of the bug.
- game.js: concurrent camera/preview work + wheel-to-wheel racecraft.
- 7896 -> 7928 for the bug-hunt fix train: the sector-PB incident-invalid gate,
- the offT grace-sentinel two-sided decay, the ghost-recorder reset on a backward
- line crossing, the G.seasonRound accessor (quali round resolved as reliability
- does), the reliability `networked` build-relief opt, and the aero-flap livery
- finish thread — each landed with the comment recording the bug it fixes at its
- site, the one growth this ratchet tolerates.
- Merged with the ACTIVE AERO flap distance gate from the other branch;
- the file carries both sets of lines, so neither side's number fits it.
- Set from the merged file: 7944.
- 7944 -> 7949 for the lighting tuner's COPY ALL: two more thin passes through
- to js/lighting/profiles.js (copyToTracks/restore) beside the four that were
- already here, plus the comment saying what the two modes mean. The operation
- itself is 40 lines and landed in the store, which is the shape this ratchet
- is asking for — what stayed is the façade line the other five files reach.
- 7949 -> 7955 for the applyScale() clamp fix: the CSS custom property that
- actually sets the on-screen UI/HUD size was reading the RAW stored percentage
- instead of the already-clamped one computed two lines above it for the
- slider's own label, so an out-of-range apex26.uiScale/hudScale applied
- unclamped on every boot while the slider quietly showed something else.
- 7955 -> 7970 for UI/HUD SIZE step 0.5: scaleSnap / scaleLabel / SCALE_STEP
- beside applyScale so the slider lattice and the stored value stay one
- function (and the clamp comment above still applies — snap is the clamp).
- 7980 -> 7997: RENDER DISTANCE knob threading farPlane/cullDist, the
- moonGate escape hatch for MOON SHADOWS above 0.5 (prop + car shadow night
- gates), and the SHADOW DISTANCE-scaled car shadow box — all tightly
- coupled to the existing camera/shadow-pass code already in this file.
- 7997 -> 8002: threading a carBoxScale ratio (cBox/42) through to
- gfx.carShadowBegin so lit.js can scale the dynamic car-shadow depth bias
- with it — the SHADOW DISTANCE-scaled car shadow box above widens the car
- shadow map's real-world texel size at a fixed 1024² resolution, and the
- bias wasn't scaling with it, which produced visible self-shadow acne on
- the car above the default SHADOW DISTANCE (confirmed via MCP screenshot,
- not caught by the numeric-only apex-eval.mjs check from the prior pass).
- 8003 -> 8009: PER-CHUNK LAMPS hands the renderer frame.allLights (the full
- baked lamp list) beside the globally-culled frame.lights, so GLXChunked can
- bind each chunk its own nearest-32. Six lines at the existing setFrameLights
- call site, which is where the frame's light state is already assembled.
- 8009 -> 8015: recording frame.tailStart/tailCount around the
- appendCarTailLights call, so PER-CHUNK LAMPS can add the per-frame car
- tail-lights to each chunk's set. They are appended to frame.lights AFTER
- the static cull, so a set built from track._lights alone silently dropped
- them — a regression the knob introduced. Sits at the call site that already
- assembles the frame's light state.
- 8013 -> 8035: PER-CHUNK ROAD. The road is a single mesh, so it can only
- carry the one global set of 32 lamps — the reason the far road stays dark
- while the buildings beside it light up. Drawing it chunked routes it
- through the same GLXChunked per-chunk path. Lazy-built at the existing road
- draw site (nothing else knows the knob state at build time), and the
- comment records why _keepPositions is mandatory: createChunkedMesh nulls
- its source arrays and debrisworld.js + __apex.geo() still read roadGeo.
- 8035 -> 8036: one comment line at the po.lampVol assignment, paying for a
- TIER-4 CORRECTNESS FIX rather than a feature. lampVol was shed only by the
- hard !gfx.mobileTier gate where _lampVol is derived, so the BOTTOM rung of
- the feature ladder did not actually drop the heaviest night pass on a
- struggling DESKTOP: haveGR is `sunGR || lampVol > 0`, so a non-zero lampVol
- kept the whole half-res god-ray march + 4 blurs alive after po.godray had
- already gone to 0.
- 8036 -> 8018: LOWERED, not raised. The mobile-only GRAPHICS toggle (22
- lines of button wiring + the apex26.gfxHigh boot bit) moved out to
- js/perf/quality-preset.js, which owns #pm-gfx for every device now. This is
- the direction the ratchet exists to push: a feature landed and game.js got
- SMALLER, because the preset's tier floor goes into PerfGov.tier()'s max()
- instead of rewriting the eight PerfGov.tier() gates in the render path.
- 8018 -> 8033 to take the synchronous track build OFF the boot path. Boot's
- last statement was `loadTrack(trackIdx)` — a Tracks.build() measured at
- 938 ms (monaco) to 3284 ms (vegas), mean ~2.1 s over 8 circuits, inside a
- measured DCL of 4712 ms. It now calls scheduleFlybyTrack(), the deferral
- this file already used for every other menu track change, and render()'s
- (previously dead) null-track branch returns instead of presenting a clear.
- 8033 -> MERGED: PerfTry.skyLate landed on the other branch over the same
- period. The reorder is two edited lines; the rest is the comment recording
- the GLOW hazard, which is why it could not be a one-line move — drawGlow is
- additive with depthMask off, so it writes no depth and leaves the
- background at 1.0 where it painted, which a later depth-1.0 sky with blend
- OFF would erase. The sky-late path draws the world WITHOUT glow, then the
- sky, then the glow. Neither branch's number fits the merged file; this one
- is set FROM it, the same way the earlier flap-gate merge above was.
- 8050 -> 8064: pooling the DebrisWorld.tyreMarble argument. The literal was
- built per car per physics step on BOTH the player and AI paths -- 20 cars x
- 60 Hz, ~1200 short-lived objects/s -- and tyreMarble discards it on the
- speed gate, the hot gate, or the 0.25 rate limit, so nearly all of them at
- cruising speed. A measured CPU profile put the collector at 2.8% of physics
- time; this is one of the sites paying into it. The growth is the pooled
- declaration plus the comment recording why sharing one object is safe (the
- callee is read-only and spawnMarble retains nothing) -- the ratchet-tolerated
- kind, since the alternative is a reader re-deriving that safety argument.
- 8064 -> 8079: an EXACT cheap reject in pairContact before the wrap. The
- wrap-normalise ran for every ordered pair on every relaxation pass (20 cars
- = 190 pairs x 5 passes = ~950 calls per physics step) and a 3M-pair
- equivalence sweep put acceptance at 0.18%, so ~99.8% of those two float
- modulos existed only to prove "not touching". The growth is the comment
- carrying the proof -- that |wrapped| <= LCAR iff |dProg| <= LCAR or
- |dProg| >= L - LCAR, hence the new test discards exactly the same pairs in
- the same order. Without that written down the next reader cannot tell an
- exact reject from a conservative pre-filter, and this sits inside collision
- resolution where a wrong guess changes racing.
- Merged the range-pass branch (SCALE consts + comments) with deploy's
- 8050-era work — the file carries both sides' lines, so neither side's
- number fits it. Set from the merged file: 8054.
- MERGED AGAIN: both lineages raised this over the same window (8079 here
- for the pairContact proof, 8054 on the deploy side for the range-pass
- work). The file carries both sides' lines, so neither number fits it —
- set FROM the merged file, the resolution this file already records twice.
- -> 8122: two render-path gates from the 2026-08-14 hunt, both of the
- "work multiplied by zero" kind this ratchet's header calls the tolerated
- growth. (a) The STATIC SUN SHADOW producer now matches its consumer:
- lit.js opens sampleShadow with `if (uShadowStr <= 0.0) return 1.0;`, so on
- an overcast/wet/foggy night nothing reads the map, yet the frame still paid
- a 2048² clear + the full terrain and road ribbons cast unchunked (44,826
- verts on vegas) + a 512² PCSS blocker pass, 300+ times a lap. (b) Car
- shadow CASTERS are now distance-culled against the volume's corner radius.
- Both comments carry the reasoning that makes the gate reviewable — the
- shadow one records WHY the snap cache must be invalidated when the gate
- closes, and the caster one records why the radius is hypot(cBox, 170) and
- not cBox, which is the difference between a correct cull and deleting long
- low-sun shadows.
- -> 8145: two more of the same "work multiplied by zero" kind. (a) po.contact
- now sheds at tier 4 alongside po.ssao — glx/post.js arms the SSAO pass on
- `aoStr > 0 || contactStr > 0`, so a tier-4 daytime frame kept running the
- pass and both its blurs after po.ssao had already gone to zero. This is
- literally the bug the line above it records being fixed for lampVol against
- haveGR's identical `||`; the SSAO half was missed. (b) The LAMP shadow pass
- now distance-culls its car casters, the twin of (and cross-referenced from)
- the sun pass's _csR — the sun comment already says the field pays the caster
- cost twice at night, and this was the untouched half. The comment there
- carries the load-bearing part: the bound is the lamp RADIUS on a
- shadow-rays-travel-outward argument, NOT the frustum, whose 149-degree far
- corners reach ~5x its far plane and would make a frustum-radius cull wrong.
- -> 8150: PER-CHUNK LAMPS stops being a toggle. frame.perChunkLights now
- carries the knob's 0..1 VALUE instead of `? 1 : 0`, because the feature
- genuinely delivers more light per fragment (each chunk binds 32 lamps that
- actually reach it, instead of the whole scene sharing one global 32) and so
- needs a dimmer to be usable at the shipped LAMP LEVEL — reported from the
- live game as "all the lamps are way too powerful". Five lines are the
- comment recording why the value must not be coerced here, which is exactly
- the mistake the old line made.
- -> 8178: PER-CHUNK LAMPS joins the PerfGov shed ladder at tier 1. It was
- the ONE discretionary renderer feature with no tier gate at all, and its
- cost is per-fragment and unbounded rather than a fixed pass, so it needs
- the earliest rung rather than the latest. The comment carries the measured
- evidence — cockpit + night + perChunk held 380% CPU for 22 minutes on 40
- frames where every other camera mode did 20 frames in seconds — and the
- reason a GPU watchdog reset presents to a player as a crash rather than as
- slowness. That is the bug-explaining growth this ratchet tolerates: the
- gate is one line, the rest is why it is at tier 1 and not tier 4.
- -> 8186: the _perChunkOff latch, read beside _envProbeOff and consumed in
- the same expression as the tier gate. It is the LOOP-BREAKER the crash
- sentinel cannot be — that ledger is mobile-only by design (perf.js gates
- it on gfx.isMobile so the desktop suite never enters safe mode), so on
- desktop a GPU context loss leaves no trace and the persisted knob comes
- straight back into the configuration that just killed the context. The
- comment records why the tier gate alone is insufficient: it needs PerfGov
- to have WATCHED slow frames, and a watchdog reset can land in one.
- 8186 -> 8199: the chase-camera fore/aft jitter fix. Exponential damping
- toward a moving target lags v/lambda - v*dt/2, so the car-to-camera
- distance breathed with frame time (28.7 cm at 320 km/h under a 16-38 ms
- wobble). Damping the OFFSET in the car's frame cancels it to 0.0000 cm.
- Bug-explaining growth at the site of the bug — the one kind this tolerates.
- -> 8231 on the career/race branch: three DEFECT fixes, mostly the comment
- explaining the rule each restores. (1) MY TEAM's second car now runs the
- career build — `mate` in makeCars plus buildPace(), folding the four parts
- axes into the one scalar tierV already carries, so no AI gains a parts
- branch on the physics path (the guide claimed "Both cars run your build"
- all along). (2) Track limits are three warnings, one penalty, RESET: the
- old rule charged +5s for every cut from the fourth on and stopped
- announcing past three, and it feeds the career `clean` objective — `cutWarn`
- sits beside `cuts` because `cuts` is the lifetime total the objective reads.
- (3) FULL race distance is the circuit's own gpLaps, not a flat 57 on all
- forty, plus the clamp that keeps a chip lit when FULL moves with the track.
- -> 8243 on the deploy merge: BOTH lineages' additions land in one file — the
- chase-camera OFFSET damping and the three career/race fixes — so neither
- side's number fits the union. Set from the merged file: 8244 (split-newline count, the ceiling test's own measure). Both sides are
- bug-explaining growth, not a feature in the wrong file.
- -> 8246 for the frame.exposure initialiser and the two comment lines saying
- why: loadTrack()'s frame literal had no `exposure`, applyRaceSettings() is its
- ONLY writer and runs at startRace(), so the MENU FLYBY uploaded
- `undefined * exposureMul` = NaN and the composite's `c *= uExposure` rendered
- the attract screen BLACK. Measured either side of the one-word fix by wrapping
- GLX.present() and reading the framebuffer: centre-64px mean luminance
- 1.06/255 -> 84.39. Exactly the "bug-explaining comment at its site" growth the
- header above says this ratchet tolerates; the fix itself is a single field.
- 8246 -> 8259 for the sun shadow anchor's bias DIRECTION: it followed the camera
- look vector, so uShadowCtr swung around a 2*fBias circle on a pure yaw and the
- shader's distance fade changed a stationary shadow's strength when the player
- only turned. Measured on bahrain/day with the eye pinned and the aim swept +-40
- degrees: a shadow 70 m ahead swung edgeFade 0.625..0.986, 58% of its strength,
- while 40 m and 60 m were flat. One line of code (bias along the car's heading
- instead) plus the comment recording the measurement and why the coverage
- guarantee is untouched — the same bug-explaining growth the header tolerates.
- 8259 -> 8242: RENDERER cycle extracted to gfx-quality.js (same home as
- GRAPHICS). game.js keeps the boot canary; the button is DOMContentLoaded.
- 8242 -> 8251: Safari WebGPU create-fail must not persist webgl2 (session
- claim-fail skip, disarm leftover probe, keep the user's THREE/WEBGPU pick).
- 8251 -> 8258: the claim-fail reload now reads the session skip BACK before
- reloading — with sessionStorage blocked the old path removed the probe
- (killing the canary revert) and reloaded into the identical claim-and-die
- boot forever. Bug-explaining growth at the site of the bug.
- 8201 -> 8210: three lighting/graphics fixes from the mechanism-sliced survey,
- three lines of "why" each. (1) The god-ray horizon cutoff was a STEP off
- 2.26x its own midday strength, so one 0.1-degree notch of SUN ELEVATION
- deleted full-strength shafts in a single frame; now a fade. (2) The fog
- scenery cull read the raw frame.fogDensity while the shader renders that
- times FOG DENSITY, so at FOG DENSITY 0 ("off") a night-fog preset still
- hard-culled chunked scenery at 250 m with no fog drawn at all. (3)
- PER-CHUNK ROAD gated on the raw knob instead of the tier- and latch-resolved
- state, building a second GPU copy of the road ribbon on every device where
- per-chunk lamps are held off. Same category as the two entries above: growth
- at the site of the bug, explaining the bug. No extraction is worth 9 lines.
- -> 8257 on this merge: the deploy lineage (frame.exposure/menu-flyby) and the
- lighting-survey lineage (god-ray fade, fog cull, per-chunk road) both grew the
- file, so neither 8246 nor 8210 fits their union. Measured on the merged tree
- with the ceiling test's own metric (split-newline count), per the deploy-merge
- rule that baselines are re-measured on the union and never inherited.
- -> 8270 on this merge: both lineages grew game.js again (their sun-shadow
- aim fix and TLX/WGX parity work; my god-ray fade, fog cull and per-chunk
- road gate), so neither 8259 nor 8257 fits the union. Re-measured on the
- merged tree with the ceiling test's own metric, per the deploy-merge rule.
- -> 8270 on this merge: both lineages grew game.js again (their sun-shadow
- aim fix and TLX/WGX parity work; my god-ray fade, fog cull and per-chunk
- road gate), so neither 8259 nor 8257 fits the union. Re-measured on the
- merged tree with the ceiling test's own metric, per the deploy-merge rule.
- -> 8293 PERF-FINDINGS Δprog 5.01% / sand audit (pre-reject, cull hoist, shared player anchor, invert/LED gates).
- -> 8311 PERF-FINDINGS shadow ribbon chunk: road+terrain castShadowChunked vs
- sun ortho (~89% tris culled; depth bit-identical) + freeChunkedMesh on reload.
- -> 8333 perf-hunt: S3 propBatches draw/free/shadow + envCull road chunk.
- -> 8321 bug-hunt: qualiRivalDriverIds() before NetPlay hand-off (+10).
- -> 8361 smarter AI drivers: wire AiDrive (OT/ERS/brake/lane + rating axes)
- into updateCar. Decision math lives in js/physics/ai-drive.js (188 lines);
- this raise is call-site glue + nearbyN / soft brakeLvl path.
- -> 8377 deploy∪perf-hunt∪WGX-present: AiDrive + energy short-circuit +
- propBatches/envCull + WGX software-present merge (split-newline count).
- -> 8451 GLX survey bugs: lit/env terrainChunked (roadChunked mirror) +
- _castPropBatchesShadow (light-frustum cull before castShadowInstanced).
- -> 8475 merge(deploy): survey∪soft-present∪render-audit (split-newline).
- -> 8467 merge-conflict cleanup (dedupe terrain chunk block).
- -> 8470 deploy∪TLX-load: their 8467 plus park()/frozen env-probe cadence
- (one cube face per frame when physics is frozen). Re-measured on the
- union with the ceiling test's own split-newline metric.
- -> 8544 collision arc-bucket broadphase (helpers + bucketed pair walks).
- -> 8547 deploy∪TLX-load∪collision: 8544 plus the frozen env-face gate.
- -> 8584 TLX/WGX deferred IIFEs load as a DAG (BACKEND_EDGES) plus
- modulepreload of the three vendor when the pick is already "three".
- -> 8593 field cars share the player world-pose + planted-wheel draw path
- (drop the leftover xVis 16/s lag; AI no longer draws baked wheels on
- the chassis attitude matrix). Split-newline count after the pose mirror
- moved to the end of updateCar so it follows the s advance.
- -> 8606 factory-signature field wheels (tyre/brake/rim from getFactorySetup)
- on the planted spinning path — the old baked AI look, without gluing
- tyres to chassis attitude.
- -> 8607: startRace refuses a requested quali grid that quali.order() cannot
- map (roster mismatch) instead of gridUp's silent P12 tier shuffle.
- 8607 -> 8601: deploy dropped PerfTry; leftover hunt stayed same-line.
- 8601 -> 8604: HUD refreshHud for headless teleport (deploy).
- 8604 -> 8605: title quit closes the camera picker and cancels friend-quali
- instead of abortQuali-unhiding the lobby.
- 8605 -> 8599: extract street OT/defend/tow/queue-brake/sep/wall into AiDrive.
- 8599 -> 8601: union with leftover hunt (skip finished neighbours + idle re-buckets).
- 8601 -> 8600: factory aero/ERS on AI + houseStyle call sites (net −1).
- Union with snapGameCam soft-present invalidate measured 8600.
- 8600 -> 8635: lazy AGENT_FILES / wantAgentSurface() / bootAgentSurface.
- The three files left FULL (~350 KB) so github.io players never parse them;
- the loader table + gate have to live next to BACKEND_FILES (same DAG
- injector). window.__apex = null is the eval-time latch the global
- registry pins on this file; ApexApi.create stays call-time after the
- inject. Bug-explaining growth at the boot site, not a feature.
- 8635 -> 8512: UI SIZE / HUD SIZE + RESOLUTION moved to js/ui/scale.js
- (UiScale.create(G)). 0 new physics; one deferred G.updateTrackPreview
- beside buildSelect. Comments moved with the block.
- 8512 -> 8533: pool the 8 AiDrive ctx literals in updateCar onto reused
- scratches (_aiBoost / _aiOtFire / _aiBr / _aiLane / _aiWantX / _aiOtPull /
- _aiDefend / _aiBoxed). Same pairContact/_ct contract; ~8 × 20 cars × 60 Hz
- objects gone. simRnd() stays behind the otArmed short-circuit. The growth
- is the pooled declarations plus the field-fills that replace the literals
- — the ratchet-tolerated kind, since the alternative is a reader re-deriving
- that the callee is read-only.
- 8533 -> 8548: AI car 8 m frustum-sphere cull after the behind-camera /
- near-eye tests. Player never culled. Same planes as propBatches.
- 8548 -> 8550: side-frustum continue moved AFTER _shadowCount++ so an
- off-FOV rival still casts into the ±42 m car map (look-wrong the first
- hoist introduced). Growth is the relocated block plus the shadow-keep
- comment — bug-explaining, the ratchet-tolerated kind.
- Union with d6614cf (env probe 4-frame cadence, car/lamp shadow skip,
- drawGlow PerfGov gate): 8550 + 7 = 8557 on the merged tree.
- 8557 -> 8558: 0d973bf cadences instanced prop sun shadows (skip the
- snap-cached sun/moon `_castPropBatchesShadow` on odd frames at
- PerfGov.tier() >= 1). One gate line at the function it belongs to.
- Remeasured on the e9d847b union (split-newline count).
- 8558 -> 8574: merge of G.setTimeOfDay + G.weather on the façade (16 lines)
- into the deploy lineage (setTimeOfDay was already added on that side as the
- same fix; union takes the larger).
- 8574 -> 8577: pass slip/ax/onKerb/wet to GameAudio.setEngine for
- traction-load character, brake intake growl, and wet-surface tyre audio.
- 8577 -> 8580: syncRotateBlocker reads the blocker's computed display
- instead of duplicating css/responsive.css's portrait+coarse+743px
- condition — the two copies could drift (blocker painting while
- aria-hidden). Three lines of why at the site of the de-duplication.
- 8580 -> 8621: the menus-UX round pays for three wiring sites that cannot
- leave this file — armConfirm (the shared career DELETE? idiom, exposed
- through G to setup-ui/season-ui, so the assembly and the helper both
- live where G is built), czPreview's live-3D draft override plus its
- clear on save/cancel (livDraftOverride is closure-local here), and the
- quali .q-done Escape flash (the handler is here). All three fix
- recorded UX defects at their existing sites. 8621 -> 8627: the vt()
- View-Transition wrap of the title/select/garage spine — the swap
- handlers live here, the helper in js/ui/select-screen.js.
- 8627 -> 8635: syncRotateBlocker learns the pause-card/blocker exclusion
- (one line + the bug comment): #pausemenu is a modal <dialog> now, so an
- open card out-layers the z-9000 blocker and refuses focus to its
- buttons — rotation-recovery's OPEN CONTROLS roundtrip caught it.
- 8635 -> 8658 for the perf/bug round: the race-start Input.clearEdges (the
- RESUME latch bug's menu→race seam), the pooled setEngine arg, the
- els.lighting/camtune cache, the shadow-basis up consts, the seam-sliver
- collision-bucket floor (with its adjacency-guarantee why), the endRace
- raceCtl.reset (the unreachable in-update reset), and the measured noseIn
- sign flip with its live-verification record — every line a fix plus the
- comment recording the bug at its site, not a feature.
- 8658 -> 8670: the audio-identity round — GameAudio.setVoice(player.team
- .engine) at both engine-start seams, ERS deploy/energy/ersDeploy through
- the pooled setEngine arg (the continuous deploy whine + low-battery sag
- live in audio.js), and the X-mode latch click on the local flap command.
- + the deploy side's per-chunk frame-fields clear (allLights/perChunkLights/
- tailStart/tailCount reset every frame before the flood branch: `frame`
- outlives a night->day ToD flip, so chunked geometry kept binding
- per-chunk night lamps in daylight).
- + the TLX-fix side's claim-fail ONE-reload bound (a latch already set at
- boot start means the previous reload's GLX.init failed too — measured
- 236 reloads/64 s before the guard; falls through to #nogl).
- Three lineages grew the file, so no side's number fits the union —
- re-measured on the merged tree (split-newline count): 8675.
- 8675 -> 8694 for the total-audit fix train (all bug-explaining comments at
- the site of the bug, the one growth this ratchet tolerates): the pace-0
- NaN floor on the throttle integrator, DebrisWorld.reset() in startRace so
- a same-circuit restart stops inheriting last race's shards, the stranded
- netStart cleared in quitToMenu (a solo race after an aborted countdown ran
- with no lamps), Array.isArray on the host's RESULT payload, and the
- paused-at-the-flag clear in endRace.
- 8694 -> 8715: the garage-preview fix — SP_CAR_CTR (orbit and aim were
- DIFFERENT points, so the turntable swung the car across the frame instead
- of rotating it, and both sat behind the measured car centre), plus the
- studio backdrop colour, the floor draw and its material opts. The floor
- MESH itself went to js/car/car-mesh.js, which is where the geometry
- belongs and which this ratchet does not bound. Measured 8709.
- 8715 -> 8721: frame.roadChunkLamps, the RESOLVED per-chunk-road state.
- PER-CHUNK ROAD could not change any outcome before it: the road is drawn
- chunked on most devices for the cull alone, and chunked.js bound per-chunk
- lamps to anything chunked. The field carries the knob to the backends so
- the lamps follow it while the culling stays put.
- 8721 -> 8727: the LAMPS controls now reach chunked geometry — the per-chunk
- knob is resolved BEFORE setFrameLights (it feeds the scaled full-set build)
- and allLights is left null when the feature is off instead of handing out
- the raw baked list.
- 8727 -> 8728: wet tyres reach the physics. gripMult() reads the fitted
- compound as well as the weather (WET_GRIP), cars carry a `tread` class, and
- braking gets the tread ratio it never had. Net +2 code lines and +3 comment
- for a whole system, because the rationale went to docs/PHYSICS.md "Weather
- and tyres" instead of into the file.
- 8727 -> 8760: the per-wheel draw loop drew rotating-then-fixed per wheel,
- giving the VAO sequence F,FFixed,F,FFixed,R,RFixed,R,RFixed — every
- consecutive pair different, so bindVAO collapsed NOTHING. Two runs now,
- measured 92 -> 84.2 bindVertexArray/frame in a pack with drawElements
- unchanged. The same restructure FIXES A RENDERING BUG: brake rings are
- blended with no depth write and were interleaved with opaque geometry, so
- a later car's opaque draw passed LEQUAL and painted over a ring already
- drawn. Bug-explaining growth at the site of the bug — the one growth the
- note at the top of this entry tolerates.
- 8727 -> 8760 for czSyncMarkRows and its two callers: MY TEAM's mark rows
- now describe whichever mark is ACTUALLY drawn. Uploading an emblem takes
- buildAtlas down the drawLogoImage branch, whose signature is
- (ctx, img, R, tint, halo, outline) — no parameter for a monogram box — so
- the dialog was showing a MONOGRAM BOX picker that could not reach a pixel,
- and a MONOGRAM label over what is really a tint on arbitrary art. Hiding
- the row then had to surface the legacy `logo3 || logo2` rim, or the
- fallback would paint from a row nobody can see.
- Bug-explaining growth at the site of the bug, with the labelling RULE in
- js/car/liverytex.js markSlots where both editors read it — the garage
- builds its rows from that function and needed no lines at all. What is
- left here is this dialog's static markup being told the answer.
- MERGED: both sides raised this to 8760 for different work — their
- two-pass wheel draws, this side's czSyncMarkRows — and the file now
- carries BOTH sets of lines, so neither number fits it. Re-measured on
- the merged tree at 8793, as the ACTIVE AERO merge above had to be.
- (`lines()` splits on \n, so it reads one MORE than wc -l on a
- newline-terminated file — 8792 there is 8793 here.)
- MERGED AGAIN (this session): their 8760 and this side's 8728 were raised for
- different work — their two-pass wheel draws and czSyncMarkRows, this side's
- wet-tyre grip path — and the union carries both sets of lines, so neither
- number fits. Re-measured on the merged tree at 8797, the same way the
- ACTIVE AERO and czSyncMarkRows merges above had to be.
- 8793 -> 8803: this lineage's RACE IN PORTRAIT opt-in handler and its
- restore-on-boot read (10 lines). Portrait racing was blocked by one CSS
- rule, never by logic — PERF-FINDINGS 5a. Re-measured on the MERGED tree,
- not added on paper: `lines()` reads 8803 here.
- MERGED a third time: their 8797 (wet-tyre grip) and this side's 8803 (the
- RACE IN PORTRAIT opt-in) each fit their own lineage and neither fits the
- union, which carries both. Re-measured on THIS tree: 8807.
- 8727 -> 8749 for the LAZY_RACE loader: RACE_FILES + raceAssets(), which sit
- beside AGENT_FILES / loadBackendScripts because they ARE that mechanism
- (same injector, second roster) — splitting them into js/game/ would put the
- boot loader a module away from the boot code that calls it. 17 of the 22
- lines are the comment explaining why the fetch is deliberately un-awaited
- and why an absent file is a legal state; that is the growth the note above
- tolerates. The change takes 338 KB OFF the boot script wall.
- 8749 -> 8787 for the LAZY_SCENERY gate: ensureScenery()/sceneryResident()
- plus the awaits in startRace/openQuali and the flyby debounce. It has to
- live here because Tracks.build() is synchronous and every loadTrack()
- caller uses `track` on the next line, so the closure must be resident
- BEFORE the call — there is no seam further down to push this into. Most of
- the 38 lines are the comment explaining exactly that. Takes 1,083 KB off
- the boot script wall.
- MERGED a fourth time: the two entries just above are this lineage's deltas
- measured against ITS base (8727 -> 8749 -> 8787); deploy meanwhile reached
- 8807 on work of its own. Neither number fits the union, which carries both
- sets of lines. Re-measured on THIS tree with the suite's own split-newline
- metric (not grep -c, which is one short on a file with no trailing newline): 8870.
- 8870 -> 8921 for the LAZY_DATA loader (2026-09-01): DATA_FILES, the derived
- DATA_EDGES, ensureDataHub() and the DATA button's await, minus the
- DataHub.init(els.datahub) line this deletes from the boot-restore block.
- Same argument as the two lazy loaders above — it sits beside AGENT_FILES /
- RACE_FILES because it IS that mechanism with a third roster, and the button
- it gates is wired here. Takes 154,412 B off the boot script wall (3,628 ->
- 3,477 KB), which is ~3,027 B of payload per line of game.js.
- 8921 -> 9015 for the LAZY_NET split (2026-09-01). The 94 lines are mostly
- the two INERT STUBS, and they are the point rather than overhead: netPlay
- is called at 20 sites here and only three are guarded, so the alternative
- was 17 new `netPlay && …` guards spread through the frame loop and the
- result path — more lines, in worse places, where one miss is a crash
- mid-race instead of a red guard. The rest is NET_FILES / NET_EDGES (a real
- dependency graph, not derivable the way the data hub's is) and ensureNet().
- Takes 242,020 B off the boot script wall (3,477 -> 3,241 KB), ~2.6 KB per
- line. tests/unit/net-stub-surface.test.mjs pins the stubs' surface AND
- their values against js/net/netplay.js.
- 8870 -> 8878: eight lines, all comment, for a one-word fix — `if (soundOn)`
- became `if (soundOn && player)`. The words are worth more than the guard:
- startRace already tolerates a null player and says so, but this block
- dereferenced it, and startRace is now ASYNC (it awaits ensureScenery), so a
- real window exists where update() ticks before makeCars has run. A throw
- there escapes tick() before the rAF re-schedule, so the render loop dies for
- the session — measured at ZERO draws a frame, permanently. PERF-FINDINGS 2i.
- 8878 -> 8885: the OTHER half of that finding. The comment above describes a
- transient fault killing the session, and fixes the one instance; round 14
- fixes the policy. tick() now tolerates a bounded run of consecutive faults
- that any clean frame pays back, and stops at the cap exactly as before. The
- policy, the caps and the heartbeat live in the new js/perf/loop-health.js
- precisely so game.js pays seven lines and not eighty — six of the seven are
- the comment saying which half is here. PERF-FINDINGS 2k.
- MERGED, three lineages deep. Each block above is a delta measured against
- ITS own base (lazy loaders 8870 -> 8921 -> 9015; loop-health 8870 -> 8878 ->
- 8885; this side's rear-light strobe gate +1 on top of its own 8892). No such
- number fits the union, which carries every one of those line sets, so this is
- RE-MEASURED on the merged tree with the suite's own split-newline metric
- rather than added on paper.
- 9054 -> 9056: round 2 — the speed cap became a rate (2 lines), a net-owned
- finished rival takes no local coast, every comment paid down to hold it.
- 9056 -> 9087: R19, four defects found by a code read and paid for in place.
- (a) car tail-lights excluded from the lamp-shadow contest by RANGE, not by a
- radius literal a shipped slider crosses; (b) the garage framing hull cached
- across colour-only rebuilds — it was 16 ms per frame of a livery colour drag
- for the same silhouette; (c) the menu flyby's sky follows the session TIME OF
- DAY instead of the circuit's authored default. Each carries the measurement
- and the failing input in a comment, which is most of the 30.
- 
- 9056 -> 9093 (the other branch, same base): three fixes and the reasons they
- each needed written down.
- (1) the touch-steering rescue — the GAS button is hidden when auto-throttle
- is on, so gating on the driver's pedal made the only wedge rescue
- unreachable on a phone; the two narrowings that keep the pack case out are
- subtle enough to earn their lines. (2) _castPropBatchesShadow lost its
- frame-parity gate, and the note says why a cadence skip on a snap-cached
- pass corrupts maps instead of saving work. (3) _backendBound, because the
- boot canary armed from the saved pick and two boots deliberately keep a
- pick while running GLX. Net behaviour is four lines; the rest is the record.
- 
- MERGED: both rounds branched from 9056 and both landed, so the ceiling is
- the merged file, not either number above. RE-MEASURED with the suite's own
- metric, not added on paper.
- 
- 9093 -> 9102 (the other branch, same base): the props-cast parity gate MOVED
- rather than died. Removing
- it outright was wrong and the note says why: the gate does fire on frames
- the function runs (every snap-cell rebuild), so dropping it added an
- instanced prop cast to half of them. It now defers the whole rebuild
- instead, which keeps the saving and never publishes a half-built map.
- ^ THE "KEEPS THE SAVING" HALF OF THAT IS WRONG, and the correction is the
- 9193 -> 9202 row below. The snap keys are written inside the rebuild block,
- so a deferred trigger is still true on the next frame and the rebuild runs
- in full. N triggers cost N rebuilds with the gate or without it.
- 9102 -> 9144: the shadow KEEP contract (the producer now says which skips
- are cadence, so the lamp shadow stops being a one-frame-per-cell flicker
- and a parked car keeps its own), plus the boot canary holding across a RUN
- of frames instead of one present. Both are small in code and long in
- reasoning, and the reasoning is the part that stops the next round undoing
- them: present() clearing the flags is CORRECT for a stop and wrong for a
- cadence skip, and one presented frame was never proof a backend works.
- MERGED and RE-MEASURED at 9175. Three rounds branched from 9056 and all
- three landed, so the ceiling is the merged file and not any of the three
- numbers above it. This branch's share is the shadow KEEP contract (the
- producer now says which skips are cadence, so the lamp shadow stops being a
- one-frame-per-cell flicker and a parked car keeps its own) plus the boot
- canary holding across a RUN of frames rather than one present. Small in
- code, long in reasoning, and the reasoning is the part that stops the next
- round undoing it: present() clearing the flags is CORRECT for a stop and
- wrong for a cadence skip, and one presented frame was never proof.
- 9175 -> 9193: _disarmProbeOnLeave. Holding the boot probe across
- PROVE_FRAMES widened the arm from one frame to ~5 s, and with it the FALSE
- POSITIVE window: a player who quit inside those 5 s was reverted to WebGL2
- on the next boot. A hidden or closing tab is not a crash — the same rule
- PerfGov's sentinel already states three lines below the new handler.
- 9193 -> 9202 (this branch): the two reverts of my own regressions from this
- same day, and the reasons, which are the whole point of the lines. (1) The
- lamp shadow keep: its gate compares a SLOT into a per-frame re-sorted
- array, so it cannot see a lamp handover, and the lamp map rasterises cars
- the gate knows nothing about — arming turned two latent bugs into a visible
- wrong-mast shadow. (2) The props-cast parity gate is gone rather than
- moved, because deferring a level-triggered predicate by one frame saves
- nothing; the note also prices the snap-cell coarsening that would work.
- 
- -> 9209 (a third branch): the title-screen flyby was drawing the PREVIOUS
- race's grid. quitToMenu resets state but never clears cars/player, and the
- car loop's only guard is a 550 m cull against the player every parked car
- passes; skids.draw had the same shape. Both now gate on state.
- 
- -> 9202 (deploy branch): the lamp clause in _wantRoadChunk gated on tier(),
- which made it DEAD CODE ((A && t<1) || (t<3) === t<3) and silently disabled
- PER-CHUNK ROAD on GRAPHICS: LOW.
- 
- 
- -> (a fourth branch): the display-reset latch clear was keyed on
- perChunkLights alone while tuner.js offers the retry note on BOTH chunk
- sliders, so following it on PER-CHUNK ROAD cleared nothing.
- MERGED: FOUR branches off the same base all landed, so the ceiling is the
- merged tree's own count, re-measured with this suite's metric — never any
- one side's number, and never the deltas added on paper.
- 9228 -> 9269 (this branch): the lamp shadow keep, done on the key it should
- always have had. The reverted version keyed on (slot into frame.lights,
- 12 m eye cell) and BOTH terms were wrong — the slot cannot see a lamp
- handover, and the eye cell is not an input at all, because the props cast is
- culled to the LAMP's frustum. The key is now the two things the content
- depends on: the lamp's world position and a quantised key over the cars in
- the map. Most of the growth is the note explaining why the car-only defer
- here DOES save where the sun pass's identical-looking one did not (the
- skipped frame arms and does no work, instead of re-triggering next frame).
- -> 9233 (deploy branch): the display-reset retry.
- MERGED and RE-MEASURED on the union.
- 9274 -> 9307 (deploy side): the garage auto-fit cap (SP_FIT_DIST_MAX) and
- the effective framing published for __apex.garageCam(). The fit diverged
- on a narrow viewport and pinned on the MANUAL zoom ceiling, orbiting the
- camera outside the bay; the note also records the vertical term that was
- tried and measured WRONG, so the next round does not re-add it.
- 9307 -> 9235: LOWERED, re-measured on the merged tree (split-newline
- count). The five hand-mirrored lazy rosters (BACKEND_FILES /
- BACKEND_EDGES / AGENT_* / RACE_FILES / DATA_* / NET_*) are now one
- generated global, ApexRoster (js/roster.js, from tools/manifest.cjs via
- tools/gen/gen-shell.mjs). The loader logic stays; only the copies left.

## `js/agent/apex.js` — last ceiling 2600

- Cohesive-today files (a dev API, an agent view, a procedural mesh), so
- these are drift alarms rather than extraction targets. Note game.js is NOT
- the largest file in the repo — js/lighting/presets.js is (see below).
- 3050 -> 3055 for __apex.lightCopy, the headless door onto that same COPY ALL
- — a dev-API hook growing the dev API is the file doing its job.
- 3055 -> 3060 for lightState.bakedLights/lampPosts — MCP dens=1 vs dens=2 was
- a false no-op when it only read numLights (nearest-N cull).
- 3060 -> 3075 for lightState.meanLampRGB (lampTemp warmth probe / cdmcp-lamps-tune).
- 3075 -> 3080 for lightState.cullDist/moonK/moonGate/lampCull — direct reads
- of the internal gates RENDER DISTANCE / SHADOW DISTANCE / MOON SHADOWS
- actually drive, so an MCP session can confirm a slider's effect numerically
- instead of only eyeballing a screenshot (which cost a lot of back-and-forth
- chasing a black-frame red herring that was actually a broken canvas-readback
- sampler, not a render bug).
- 3080 -> 3106 for lazyTrackEnsure: the boot deferral above means window.__apex
- can exist with G.track === null, and ~180 hooks (plus 105 of 112 spec files)
- assume the synchronous world boot used to guarantee. One wrapper at the API
- boundary restores it for the dev API only — the alternative was a guard at
- every staging hook, which is the shape that rots. Not a new hook, so nothing
- joins docs/DEBUG-HOOKS.md. Nine of the 26 lines are the wrapper; the rest
- record the placement constraint, which is real: quoting the api literal's
- opening text in that comment moved hooks-documented.test.mjs's slice point
- and invented a hook called `for`.
- -> 3109 perf-hunt: __apex.perf() + autoTier/userTier on renderScale report.
- -> 3112 carAt exposes craft/awareness/experience/lane for AI racecraft probes.
- -> 3115 deploy∪perf-hunt merge (split-newline count).
- 3115 -> 3119: carAt AI intent peek (stuckT/deploying) for probes.
- 3120 -> 3128: openf1/jolpica missing-path guards (typed {ok:false} instead
- of fetching a garbage URL / throwing on HTML 404) + fetchTrackOutline
- comment moved onto the function it describes.
- Lowered after trim-comments pass (measured 2419 / 2433).
- 2429 -> 2444: lightState now reports the RESOLVED per-chunk lamp state and
- names the gate holding it (backend / tier / latch / day). Three gates could
- each silently zero the feature and nothing outside the renderer could see
- which — "per-chunk lamps do nothing on my machine" was undiagnosable, and
- the probe written to verify the PER-CHUNK ROAD fix could not observe it
- either. The hook is the assertable surface the repo prefers over pixels.
- 2444 -> 2456: lightState reports the RESOLVED per-chunk lamp state and
- which of the three gates is holding it, plus meanPerChunkRGB — the twin of
- meanLampRGB for the set chunked meshes are lit from. Both exist because
- 'the sliders do nothing' was undiagnosable from outside the renderer.
- 2456 -> 2471: netLoopback's far end was a BARE transport endpoint, which
- answers no PINGs, so the game's session never reached synced(), every
- snapshot sat in heldState and net().buffered stayed 0 — six of the fourteen
- reds in the `net` browser group. The fix is two lines (autoPong the peer,
- pump the session at t0); the rest is the comment saying why a stand-in for
- a peer has to speak the clock protocol and why the first PING cannot wait
- for the caller's first netTick. Bug-explaining growth at the site.
- 2471 -> 2475: a `seed` on netLoopback, threading NetTransport.seededRnd, so
- a spec that configures packet loss can re-run the SAME loss. Unseeded, the
- lossy-link spec fails a few runs in a hundred because the clock handshake
- loses both legs of every attempt — indistinguishable from the defect it is
- meant to catch.
- 2475 -> 2484: netTick pumps the FAKE PEER as well as the session. Only
- netPeerSend/netPeerEvent did, so a test that merely ticks — a clock
- warm-up, an idle stretch — delivered nothing to the far end and its
- responder never saw a PING. transport.js is explicit that both endpoints
- must pump every frame; a live peer does, because it is running its own
- loop. Nine lines, eight of them the why.
- 2484 -> 2505: the FAKE LOBBY PEER now stays alive — autoPong plus a 25 ms
- pump, torn down with lobbyFake(false). A bare endpoint answers no pings and
- sends none, so the lobby's session heard nothing after the last thing a
- test pushed and closed on its own 6 s timeout, losing the peer with no user
- action: a watch-only probe held peerReady true through t+5.5 s and lost it
- at t+6.0 s. Four room/seat specs failed on exactly that. Same shape as the
- netLoopback fix above; the comment records the measurement so the next
- reader does not have to re-find the six seconds.
- 2505 -> 2506 for carEffects()'s gridLights/gridStrobe. The pre-race rear
- lights were drawn from a predicate no hook reported, so the only way to
- check them was a pixel — and a light that is ON but frozen looks identical
- to one that is strobing. A dev API growing by the one field that makes a
- new visual assertable is the file doing its job.
- 2506 -> 2566. __apex.repro(), the capture/restore of a player's exact
- frame: circuit, conditions, camera MODE plus CAMERA TUNER offsets, and
- every car's position on track. Most of the 57 lines are the comment
- explaining WHY it exists — a reported cockpit artefact cost six rounds
- because every reproduction guessed at the camera, the team and the
- traffic, so each round "fixed" whatever happened to be in the guessed
- frame. A screenshot says what is wrong; this says where to stand.
- 2566 -> 2576. repro() restored every car by cars[] INDEX, and game.js says
- above setCarRole that "cars[] index is not an identity" — makeCars() walks
- Career.gridDrivers(), so grid order differs between sessions and the netcode
- already stopped trusting it. Ten lines to match on identity instead and to
- COUNT what could not be placed; the alternative is a replay that silently
- hands cars each other's positions.
- 2576 -> 2579: setPhysics floors its knobs (a NaN car from expo:-1 had no
- way back) — the one `fl` helper plus a two-line why.
- +11: careerSim's inline championship award now also writes the countback
- histogram. It reimplemented endRace()'s award and omitted season.finishes,
- so a points tie in a simulated season fell through SeasonCal.rank to a
- STRING compare on driver id — the exact defect the histogram exists to fix.
- 2590 -> 2595 (split-newline count) diag().env.gpuErrors/backendState — the bound backend's own account (api, first GPU/WGSL error) for phone reports · deploy side: +5: garageCam reports effDist/fitD/panelFrac — the auto path is the one that can misframe, and the hook reported a distance the camera does not use

## `js/agent/agentview.js` — last ceiling 2452

- +9: the parts hook reports the CAREER cap, not the free-play 780. A career
- at a team whose factory build costs 1,500 was reported as remaining: -720
- for a perfectly legal setup.

## `js/car/car3d.js` — last ceiling 3582

- 2700 -> 2711: the cockpit build needed its own monocoque rear station. The
- shared span's closed rear cap at z 0.05 sat 0.23 m from the driver's eye and
- covered 55% of the steering wheel (depth-raster measured); ckpt now ends the
- monocoque at z 0.45 and drops the seat-surround span. Raised deliberately.
- 2711 -> 2723: the OPT-IN cockpit halo (SETTINGS > COCKPIT, default OFF).
- It could not reuse the chase hoop — that geometry sits below a seated eye
- — so the ckpt branch carries its own ring + pillar built against the eye,
- plus the comment recording why the two cannot share. A real feature behind
- a real switch, raised deliberately.
- 2723 -> 2734: a cockpit-only front wing. The shared cascade is invisible
- from a seated eye (12.9 deg down, under the hood crest at 9.8 — 0.01% of
- frame), and the first-person body is its own mesh, so it carries its own
- wing at a height the driver can actually see. Raised deliberately.
- 2734 -> 2739: the cockpit wing's placement is now a recorded measurement
- (screen rect at canvas res + what ate the other 13k px), not a guess.
- 2739 -> 2741: lifecycle Log.info at car mesh build (ns "car").
- 2741 -> 2757: sharper wing foil (knife-TE sample + outboard span split) and
- beveled endplates/canards — same mesh for GLX/WGX/TLX, paid from the 2.4k
- default-body headroom. Raised deliberately.
- 2757 -> 2766: thinner foil sections (~25%) + foil T-wing + beveled vanes.
- 2766 -> 2800: 2026 realism — extra sidepod stations, floor LE teeth,
- underwing fences, reverse-P inlet, beveled halo. Still under 2400/1500.
- 2800 -> 2851: recipe-gated duct / wakeboard / floor-slot kits.
- 2851 -> 2887: recipe-gated 2026 halo furniture (beveled blade, winglet,
- T-cam stalks, windscreen fairing). Defaults stay 0 / 2392 body.
- 2887 -> 3322: recipe-gated part-realism (exhaust lip/shield, fuel hatch/vent,
- gearbox casing, floor plank/gurney/scroll, ERS blister, engine scoopLip,
- faired wishbones, wheel gun-nut / tyre fillet, Brembo caliper).
- Lowered after trim-comments pass (measured 2652).
- 2662 -> 2850: the ROUND halo — addTube (smooth swept tube, the addDome
- pattern along a polyline) + sampleCurve (Catmull through the regulation
- datums), both hoops (chase + first-person) rebuilt as tubes, and six new
- recipe-gated knobs (cockpit halo profile/fences, headrest, front-wheel
- deflector, ERS cooler intake, fuel breather, tyre sidewall rings).
- Defaults stay 0; measured 2834 on the raise. Raised deliberately.
- 2850 -> 2860: the pillar V-brace — the real halo strut splits into a V
- at the top, meeting the ring either side of the apex (two beams + the
- why). Measured 2853.
- 2895 -> 2925: the endplate/suspension detail round — front-plate gills and
- the plate-to-plane fillet (both gated on plate >= 2, so the DEFAULT body is
- untouched) and the inboard damper/rocker-link hardware on the existing
- `rocker` knob. Measured 2915.
- 2860 -> 2895: the accuracy round — SEG 24 tyres (comment), regulation
- mirror housing (toe cant block, winglet, outer stay), and the PLATE
- rolled-top outwash row with its curled-lip span. Measured 2883.
- 2925 -> 2947: the cockpit pale-surface round. A near-white livery accent
- (ferrari c2 is [1,1,1]) turned every cockpit trim element into a flat pale
- slab; the fix is _ckAcc at the one point livery colours are derived, plus
- a !ckpt gate on the pale sponsor board and dark glass for the cockpit
- mirror face. Each carries the measurement that justifies it — cockpit view
- rays landing on a pale surface went 96 -> 0 (artifacts/pale-sweep.mjs) and
- every EXTERNAL build hashes byte-identical (artifacts/build-parity.mjs).
- 2947 -> 2960: FINISH_SURFACE grew from two rows to six (matte, brushed,
- pearl, carbon) plus the note explaining that a finish costs a SURFACE ID
- in the shaders' 20-30 classification chain rather than a material uniform.
- 3004 -> 3032. +20 for the exhaust heat-stain sleeve and its heatOf() blend:
- the fuel `flame` key reached only three ~2 cm glaze pips (0.0028 m2), which
- tools/car/parts-sweep.mjs --clamp-scan reads as a dead key. +8 for threading the
- brakes `rim` colour into the rim faces, which was computed and never read.
- 3032 -> 3068. +36 for the DIFFUSER, which was one closed loft and read as
- a featureless grey slab from directly behind — the view a chase camera
- holds for most of a lap (scratch/renders/car/rb4-diffuser.png). Now two
- tunnels with a ramped ceiling, outer walls, strakes and a trailing gurney.
- 3068 -> 3077 for the addPodFlankSpan TRAP note: its `proud` offset is
- measured off the loft control width, not the rendered pod surface, and
- the two diverge by up to 99 mm. Two flank-crease attempts rendered as no
- change at all before that was measured; the next person gets the answer.
- UNION with the deploy tip, which added +6 for the cockpit accent dimming
- reaching every livery paint in the driver's view (nose, pod, halo, stripe,
- noseStripe), not just c2/accent/wing/fin: 32 of 152 shipped liveries put a
- pale non-body surface in the cockpit before it, 0 after. Neither lineage's
- number fits the file that carries both, so this is RE-MEASURED on the union.
- 3087 -> 3121. Two shipping defects, both found by measuring rather than
- looking: the SHARK FIN base was frozen at y 0.7935 while the engine cover
- it stands on moves 0.776-0.915 with engine.coverHeight, so it floated 17 mm
- with daylight under it on a low cover and was buried 121 mm on a high one;
- and the HOOD accent stripe was a flat bar cantilevered up to 124 mm above
- the deck it is meant to lie on. Both fixes are comment-heavy because the
- fin one is only safe in the lowering direction.
- 3121 -> 3164. Two NEW part knobs, both measured live against the range the
- catalog ships (tools/car/parts-sweep.mjs --clamp-scan): cockpit.mirror moves the
- widest element of the upper body 170 mm, and aero.fin 291 mm on the largest
- flat plate at the highest point of the car. Neither section read a recipe at
- all before. The fin comment carries its weight: its scale has to reach the
- livery decal AND keep the crown level, and getting either wrong walks the
- graphic off the blade.
- UNION with the session branch, which added +13 for the SECOND cockpit slab
- report — and not a pale one. With a red car the monocoque span under the
- wheel is one unbroken block of body paint (rear cap a closed wall 0.65 m
- from the eye, deck running out under the hood); CARBON on the ckpt branch
- only, +1 line of code and the twelve recording why the tub is dark while
- the hood above it stays painted. Measured on ferrari: lower-field rays on
- body paint under the wheel 1073 -> 658 of 13430. Re-measured on the union.
- 3320 -> 3378: second detail pass — T-cam pod, driveshafts, splitter/tea-tray,
- turning-vane footplates, six-point harness. Measured 3372 on the raise.
- 3378 -> 3510: the PROPORTIONS pass, and it is nearly all comment. Seven
- measured defects, each fixed by moving numbers rather than adding geometry
- (the body and cockpit triangle counts did not move at all): the nose tip
- overhung the front wing's leading edge by 460 mm and made the car 5.87 m
- long on a 3.30 m wheelbase; the front-wing endplate cluster measured
- x 1.045, outside the 1900 mm width the tyres are already drawn to; the
- principal roll structure (C12.4.1, Z 968) did not exist, so the car's
- highest point was its rear wing; the sidepod had no undercut aft of the
- inlet; the engine cover was a zero-width knife ridge with every
- cover-mounted detail floating up to 0.21 m off it; and every suspension arm
- started 0.10-0.16 m outboard of the chassis it bolts to. The comments carry
- the regulation citations and the measured before/after, which is the only
- way the next pass can argue with them. Plus the tyre-shoulder ladder, the
- one change that did add triangles and the one that had to be re-spaced when
- the sweep caught its first rung collapsing under the optical floor.
- Measured 3512 on the raise.
- 3177 -> 3203 for FRONT_TYRE_OUTER / FW_SPAN and the note that derives them.
- The front wing was wider than the car: the widest vertex in the whole build
- was the endplate footplate at ±1.045 against a 0.950 tyre face, so the car
- measured 2.09 m at the wing and 1.90 m — exactly the 2026 maximum — at the
- wheels. The lines are the MEASUREMENT that fixes it: which option is widest
- (outwash_max, not the default), what its endplate adds, and why calibrating
- on the default left two specs 5 mm proud. Bug-explaining growth at the site
- of the bug, and the invariant itself lives in a test, not a comment.
- MERGED: both lineages found the SAME defect — the front wing standing proud
- of the tyre, both measuring the widest vertex at ±1.045 — and both grew this
- file explaining it. The deploy side's FW_SPAN is what ships (calibrated on
- the widest option, guarded by car-front-wing-width.test.mjs); this side's
- proportions pass is the rest of the growth. The union carries both sets of
- lines, so neither ceiling fits: re-measured at 3540.
- 3540 -> 3566: the nose running lights. Eleven of the 26 are geometry (three
- anchored boxes and their loop); the rest is the provenance note, which is
- worth its lines here — the emitter this restores was lost silently once
- already, and the comment is what stops the literal z coming back.
- 3566 -> 3575. Nine comment lines on the dash coaming: the second slab under
- the wheel, the box coordinates that identify it, and why _ckAcc could never
- have caught it (it dims only colours whose MIN channel is >= 0.45, and
- Ferrari red is [0.863, 0, 0]). The colour change itself is one token.
- 3575 -> 3582. Seven lines to gate the livery CREST STRIPE out of the cockpit
- build. The change is two `if (!ckpt)` tokens; the lines are the measurement
- that identifies it — 739 of 24045 view rays, starting AT the 0.30 m near
- plane, wholly inside the steering wheel's own angular window — and the
- reason the far nose run must NOT be gated with it. That stripe was reported
- as a slab three separate times and looked at for six rounds without being
- found, because every probe built the car without opts.livery.

## `js/track/tracks.js` — last ceiling 2399

- Raised 2600 -> 2670 for the start-line origin shift: buildCenterline's
- arc-length lookup, the dressingExclusions shift, and the shift-only remaps
- for the six emitters transformSceneryApi never covered (groundPatch,
- overheadSpan, circuitKit, groundedSegments, waterField, frameAt). Mostly
- the comments explaining why the shift is an ARC-LENGTH fraction and not
- `startFrac - sceneryStartFrac` — the trap that cost a full debugging pass.
- Raised again 2670 -> 2725: elevation/bridge anchors were remapped against
- `startFrac` instead of the authoring origin, sliding the road surface
- vertically under its own dressing (measured up to 43 m at Spa) — fixed by
- freezing that remap at `sceneryStartFrac` and rotating the bumps and the
- undulation ripple by the same arc-length shift in buildCenterline.
- Raised again 2725 -> 2750: floodMast/floodMastRing registered fixtures as
- customLamps only, so circuits that skip the generic floodlights pass
- (Singapore, Bahrain) fell back to synthetic lights with no matching mast.
- registerMastLamp() gives those masts their own 512-cap budget, separate
- from the 96-cap tunnel/soffit customLamps list.
- -> 2785 (+18, net of a deleted accumulator): barrierClear()'s grid sweep no
- longer widens by the index's largest half-width. barGridInsert already
- buckets every record by its INFLATED bounds, so the allowance was counted on
- both sides of the lookup and the sweep ran 4-9 cells where 1-4 suffice — on
- clearTreeDist's up-to-9 walk-outs per tree and hedge()'s per-step probe. All
- 18 lines are the proof that reach = r misses nothing; it is an equivalence
- claim, so it is the kind that has to be written down and tested as one.
- Verified: prop-clipping + coplanar-faces + scenery-grounding all pass over
- the 40-circuit build INCLUDING their anti-vacuity guards, which assert the
- baseline caps are tight — i.e. the placement counts are exactly unchanged.
- Lowered after trim-comments pass (measured 2309).
- 2319 -> 2350: tri-state verdict cache on the six guarded emitters (the
- graph fuse replay reuses dry-run guard verdicts; vegas build 1.66 -> 1.51 s,
- 40/40 graph parity). Gates compressed to 2 lines each before raising.
- 2350 -> 2349: R6 truth pass deleted the dead `remapK` (the sceneryLapMirror
- helpers that stay shift-only do so ON PURPOSE — singapore's KOLD legend).
- 2350 -> 2355 on the deploy side for the sign-safe seam wrap in
- scanBarrier/indexSolid (the negative-k silent no-op, 10 circuits hit it).
- Union re-measured: 2354.
- 2354 -> 2358 (R9): the pit-straight crowd tint read the AUTHORED def.night
- instead of the build's NIGHT override that every neighbouring branch uses,
- so a day race at a night circuit (or the reverse) wore the wrong tint. The
- four lines are the comment recording it at the site — bug-explaining growth.
- 2359 -> 2377 for the LAZY_SCENERY resolution: the bespoke closure now comes
- from window.TrackScenery[def.id] (def.scenery still wins, so a harness probe
- and any unsplit circuit keep working), plus the warn that makes a
- MISSING closure loud. Building bare is a legal state and an almost
- invisible one — road and terrain, no dressing — so it says so rather than
- failing silently, which is the one real risk of the split.
- 2359 -> 2360 on the other lineage for the one call that appends the painted
- grid boxes to the start-line decal. The 77 lines of box geometry went to
- js/track/core/mesh.js, which this ratchet does not bound and which already owns
- buildRoad and upOf; tracks.js pays only for the call, and riding the
- existing startline mesh is what keeps that to a single line instead of a
- mesh registration, a draw call, a free path and a hideMeshes key.
- Neither 2381 nor 2360 fits the union, which carries both — re-measured on
- the merged tree with the ceiling test's own metric, per the deploy rule.
- 2382 -> 2387: bakedModel joins the (k, side) scenery transform (why, 4
- lines) and modelDiagnostics.suppressedCounts for tests/unit/scenery-guards.
- 2387 -> 2399: the backdrop guard now records its drops through
- noteSuppressed, and carries the measured reason its margin is left
- alone (an oriented test suppresses MORE — PERF-FINDINGS 2u).

## `js/lighting/presets.js` — last ceiling 15508

- ── Round-6 additions: the unguarded giants, set AT measured (test metric,
- split-newline count) so any growth is a deliberate raise here. Each line
- says why the file is its size today; none is an extraction target yet.
- THE largest file in the repo: ~8.6k lines of it are data (per-track
- lighting presets exported by the bake-lighting skill), not logic.
- 8683 -> 8689: per-chunk lamps went from the ULTRA-night-only rung to every
- lit condition, so the conditional layer gained dusk/dawn/day keys beside
- night. Data, not logic — this file is ~8.6k lines of baked per-track values.
- 2026-08-29: 8689 -> 15508, the largest single raise this pin has taken, and
- all of it DATA: a player's hand-tuned dusk-wet and dawn-wet look (plus two
- Monaco nights) baked in from a COPY VALUES paste — 82 conditions, 7,447
- knobs, 183 KB -> 346 KB. The condition count did not move (805 before and
- after); the existing profiles simply went from ~8 knobs each to ~90.
- THE DUPLICATION IS FORCED, not sloppy. ~34 of those conditions are the same
- look repeated per circuit, which belongs in one "*|<tod>" key — except
- LightStore.condLayer gates that layer on gfx.hasPerChunkLights, and three.js
- cannot bind per-chunk sets, so a wildcard key is invisible on the default
- backend. An ungated "*|<tod>|<wx>" layer is where these lines come back;
- until then per-track keys are the only encoding that reaches every player.

## `js/render/webgpu/wgx.js` — last ceiling 6037

- 5821 -> 5905: the WebGPU road markings. The LUT that WGX reconstructs
- (s, lateral x, half-width) from — because it cannot read the per-vertex trk
- GLX reads — was baked as a BAND rather than a centreline, and a full cell
- dropped every later pass over the same ground. trkFromWorld builds the track
- frame from the two NEAREST samples, so both defects handed it a pair that
- was not along-track: the tangent ran ACROSS the road, and a LUT miss on a
- road draw zeroes trk, so the centre line painted down the LENGTH of the
- ribbon. Two small loops (collapse per station, evict the farthest from a
- full cell) plus the baked sample spacing; the rest is the measurement,
- because the numbers are what ruled out the folding theory everyone reaches
- for first (monza, no folds at all, was the worst circuit at 33.9%).
- The whole WGX backend in one IIFE by design (deferred inject, no tag).
- 5179 -> 5365 on the deploy union: their half-res SSR + chunk-AABB
- lamp-mask cull rounds landed on the other lineage (re-measured).
- 5365 -> 5423 (deploy lineage): the road's shared vertex buffer. Per-piece
- buffers made drawChunked's run merge (keyed on buffer identity) dead code
- for the road, so it paid one setVertexBuffer + one draw per visible chunk
- in every pass. The added lines are the single-buffer staging loop and the
- three reasons the merge is allowed to fire (contiguous, vertex_index dead,
- no lamp mask bound) — each one is load-bearing and documented where it sits.
- 5365 -> 5453 (R8 lineage): overflow sentinel remembered, per-chunk hoisted
- above the !cull fast path, SSR consume lanes gated on _ssrRan, lampVol mist
- gate ported from GLX/TLX, full-res depth texel for the SSR normal stride,
- both merge-run paths pooled to module scope, lamp masks generation-cached,
- and the F7 packed-upload deferral written where dead DRAW_FLOATS used to be.
- UNION: the file carries BOTH sets, so neither lineage's number fits it.
- Re-measured on the merged tree (AGENTS.md: re-measure, never max).
- 5516 -> 5523: the road half of the PER-CHUNK ROAD gate (frameRoadChunkLamps
- + the surfaceId-16 test), mirroring the GLX side.
- 5523 -> 5532: the per-chunk light upload separates a SET change (identity or
- knob — may reset the chunk-segment allocator) from a VALUES change
- (allLightsGen — flicker/sliders — must not), plus the road lamp gate.
- 5532 -> 5549: the same upload stops keying on the raw knob. PER-CHUNK
- LAMPS is step 0.001 over 0..1 but capFor() has <=17 outputs, so a drag
- re-packed and re-uploaded 64 KB per input event for identical bytes;
- keying on the cap splits the allocator reset out of the upload block
- (a cap-only change must still reset it). Plus a memo for the
- armed-shadow-lamp scan, which walked up to 1024 baked records every
- frame and again per env-probe face for a value only the caster moves.
- 5549 -> 5567: _tlScratch packs its THIRTEEN static lanes once per source
- array instead of all sixteen every frame. Gen moves every frame under
- flicker or the warm-up ramp, so up to 1024 records were being rewritten
- to change three lanes each. The split needs its own branch plus the note
- recording that the UPLOAD cannot shrink with it (rgb is interleaved
- 3-in-16, so the changed bytes are not a contiguous range).
- 5567 -> 5574: a measured verdict replaces an unmeasured assertion at the
- per-chunk merge site. The sentence "adjacent chunks almost never share an
- index list" justified BOTH backends forfeiting a 76-87% draw reduction and
- had never been counted; it holds (3 shared non-empty pairs of 909), but the
- 79.5% that share by being EMPTY are a trap worth naming in place. Detail is
- in PERF-FINDINGS.md 2b — only the pointer and the headline live here,
- which is why this is +7 and not the +15 the first draft cost.
- 5574 -> 5581: WGX gains gpuErrors/gpuFirstError on its INSTANCE surface
- (it had them only on the module factory), so the backend-parity contract
- holds now that GLX has a real counter. PERF-FINDINGS 2e.
- 5581 -> 5590: `updateInstances: undefined` and the note saying why it is
- DECLARED rather than omitted. An absent name lets descriptor-copy keep
- GLX's own closure on a WGX-bound gfx, so DebrisWorld's feature test would
- pass here and then call GLX with no device (backend-surface-parity).
- Nine lines to keep a wrong-backend call impossible. PERF-FINDINGS 2h.
- 5761 -> 5780: _shadowEncoderBegin now submits ANY pending encoder, and the
- 19 lines are the reason written where the next person will hit it. The
- shadow passes already had their own instance buffer (below); what they did
- NOT have was their own submit, and shadowInstBuf is per BATCH, not per
- LIGHT — so one deferred encoder let the lamp's upload land before the sun's
- recorded draw executed, and the sun map came from the lamp's culled set.
- 5821 -> 5835: _setIB joins _setPipe/_setBG0/_setVB0/_setVB1. setIndexBuffer was the one state call outside the redundancy filter the doctrine comment above those helpers says EVERY state call must route through, and createChunkedMesh gives every chunk of a mesh the same index buffer — so the per-chunk-lamp path and castShadow's chunk loop re-set an identical buffer once per visible chunk. drawDecal's raw call routes through it too, since a bare one beside the cache desyncs it.
- 5835 -> MEASURED: R22, the WebGPU road markings. The LUT WGX reconstructs
- (s, lateral x, half-width) from was baked as a BAND rather than a
- centreline, and a full cell dropped every later pass over the same ground.
- trkFromWorld builds the track frame from the two NEAREST samples, so both
- handed it a pair that was not along-track: the tangent ran ACROSS the road,
- and a LUT miss on a road draw zeroes trk, so the centre line painted down
- the LENGTH of the ribbon. Two small loops plus the baked sample spacing;
- the rest is the measurement, because the numbers are what ruled out the
- folding theory (monza, no folds at all, was worst at 33.9%).
- MERGED: both lineages landed; re-measured with this suite's own metric.
- 5944 -> 6037 (split-newline count) 2026-09-03 audit: hidden device loss keeps the rung; error cap spans 3 frames; per-mesh attr storage buffer dropped once the road LUT exists; createMesh/_makeAttrBG/_capEncode release on failure; gpuReadBuf always unmaps; COPY_SRC only when capture is on; env probe off on LITE; backendState   // MERGED and RE-MEASURED on the union (5943 lines), not added on paper. This branch: +18 litPipelineStats — the hook that EXCLUDED lazy pipeline compilation as the "WebGPU lags at first, then runs fine" cause (8 of 9 variants exist before the first frame, none minted while driving; PERF-FINDINGS.md §2x). Kept so the hypothesis cannot come back without re-running the measurement. Deploy side: +7 (this branch): lampShadowKeep returns, keyed by the caller on the map's CONTENT (lamp world position + a quantised key over the cars in it) rather than on a slot into a per-frame re-sorted array; _shadowRendered stays OUT of envProbeReset (that reset shipped and came back out — loadTrack already nulls the sun snap keys before the call, and the tier-shed caller cannot re-arm the latch it clears)// +15: _shadowRendered joins envProbeReset. It gated the light VP the LIT pass and the god-ray march both sample, and had no reset on track change, tier change, resize or quit — a latch with no invalidation is how the shadow-flag class of bug starts.   // +26: carShadowKeep/lampShadowKeep and the armed flag in the state hooks (the flag the shader reads was unobservable, which is why the strobe was invisible)   // 2026-09-02 R17: COPY_SRC on sceneTex, uniform maxTextureDimension2D clamp, 4-row output probe, freeTexture/freeChunkedMesh teardown (PERF-FINDINGS 2v)   // 2026-09-02 R16: settle window in _cssSize (PERF-FINDINGS 2u); earlier bug hunt: the shadow pass packs into its OWN instance buffer (frame-order bug: the camera cull rewrote instBuf before the deferred shadow submit); earlier: cell-set cull key ported from GLX + DebrisWorld updateInstances (audit round)

## `js/render/three/tlx.js` — last ceiling 3132

- 5821 -> 5835 (deploy branch): _setIB joins _setPipe/_setBG0/_setVB0/_setVB1. setIndexBuffer was the one state call outside the redundancy filter the doctrine comment above those helpers says EVERY state call must route through, and createChunkedMesh gives every chunk of a mesh the same index buffer — so the per-chunk-lamp path and castShadow's chunk loop re-set an identical buffer once per visible chunk. drawDecal's raw call routes through it too, since a bare one beside the cache desyncs it.
- -7 (this branch): _shadowRendered LEAVES envProbeReset. That reset shipped this morning and came back out — loadTrack already nulls the sun snap keys BEFORE this call, so the track-change motivation was void, while the tier-shed caller clears the latch with no way to re-arm it (sun shadows off until the eye crosses a 20 m cell, indefinitely for a parked car). lampShadowKeep goes with the producer that called it.
- MERGED and RE-MEASURED on the union, not added on paper.
- TLX backend shell; grows only with GLX-parity features.
- 2095 -> 2099 on the union: deploy's hasPerChunkLights:false backend flag
- (descriptor-copy would inherit GLX's true) + the TLX-fix side's dropTo
- instanced-rung retarget with its fallbackMat-contract comment.
- 2099 -> 2111: the deferred material dispose() unlocked by the vendored
- #33952 backport (_matDispose queue + present() flush + the PATCHES.md
- pointer note) — the eviction paths stopped leaking instead of skipping
- dispose, each line beside the eviction it completes.
- 2111 -> 2123 for the apex26.tlxForceBatches escape + skipBatches(): the
- instanced-draw skips were gated on softGpu(), so the code path REAL GPUs
- take was the one nothing in CI ever executed — the three.js WebGPU black
- screen shipped through that hole. The switch lets a software run exercise
- the real-GPU path against the same Dawn, with the comment recording why.
- 2123 -> 2155 for the GPU error capture WGX has always had and this backend
- never did: onuncapturederror + the tally + gpuErrors()/gpuFirstError()
- exports, with the comment recording that a black WebGPU frame was chased
- for a session against probes that could only ever report null.
- 2155 -> 2159: the soft blit and capturePixels ask presentedTarget() so the
- ?viz= bisect reads the RT the frame actually wrote — viz writes its image
- to the blit dest and never touches ldrRT, so every viz mode showed a stale
- frame on the one backend the bisect exists to debug.
- 2159 -> 2232 (R6): the whole reason a real-GPU black frame was
- unreproducible in CI. apex26.tlxForceHw=<sky|env|chunked|batches|shadow>
- turns each software CONTENT skip back into the path a player's GPU takes,
- one gate at a time; the env-probe face that throws is no longer counted
- (six swallowed throws latched envReady over a cube nothing wrote); and
- attachKey() puts the fragment-output count back into the node cache key
- the compile-storm fix had stripped — without it Dawn rejected the
- 2-target scene program in the 1-target probe pass (290 uncaptured errors,
- measured 2026-08-28) and every probe face came back black. Each addition
- carries the measurement that found it.
- 2232 -> 2270 (R7): Dawn does not THROW when it rejects a pipeline, so the
- faceOk guard above cannot see a discarded probe. The probe now baselines
- the uncaptured-error tally at its first face and refuses to bind the cube
- when errors landed during the capture, standing down after three passes
- instead of lighting the world from black forever. envState() reports it,
- because the overlay is the only way a player can tell us.
- 2270 -> 2278 (R8): PRESENTATION and CONTENT stop sharing a gate. softGpu()
- folds in _softBlit — a blit is needed whenever the swapchain is not
- composited, headless included — and content skips inherited it, so headless
- Chromium on a REAL Apple/Metal GPU ran the software half of every skip. The
- one machine that could test a player's path was testing the other one.
- 2278 -> 2296 (R9): _softAdapter classifies the ADAPTER again. Headless was
- treated as software — but headless Chromium on a real GPU is hardware, and
- that clause made macos-latest (Apple/Metal, measured anyHardware:true) take
- the software half of every content skip, so the only machine that can test
- a player's path tested the other one. Headless moved to _softBlit, where a
- non-compositing swapchain is the actual reason. And an empty adapter.info
- is no longer a software verdict on its own: browsers trim those fields, so
- a player with no vendor string was being handed the degraded path on real
- hardware. The tie-break is measured limits (8192/1 GiB software vs
- 16384/2 GiB Apple), and each addition carries that measurement.
- 2296 -> 2322 (R9): the real-GPU reproduction. releaseMirrors() nulls
- attribute.array once a lit present has drawn a chunk, on the premise that
- nothing walks the arrays later — true of drawing, false of three's node
- builder, which types attributes from array.constructor whenever it
- compiles a program for a NEW pass. The env probe is a new pass, so every
- face threw on hardware (41 WebGL2 / 81 WebGPU on macos-latest/Metal) and
- the world had no environment reflections at all. The release now waits for
- the probe to latch, and a probe that cannot succeed gives up instead of
- throwing once a frame forever.
- 2322 -> 2326: the same `updateInstances: undefined` declaration and its
- reason, for the same descriptor-copy hazard. PERF-FINDINGS 2h.
- 2326 -> 2331: five lines, all comment, passing maxLights through the lit
- factory under the SAME _liteGpu gate that already downgrades samples and
- outputType for mobile/WebKit. See tsl-lit.js for the row arithmetic.
- 2331 -> 2348: the phone decline (six lines of code) plus ten of comment
- carrying the measurement that justifies it and the disproved alternative,
- so the next round does not rebuild the CPU-array release and crash twice
- rediscovering why it cannot work. Evidence: PERF-FINDINGS.md 2m.
- 2348 -> 2418: the geometry census (__tlx.geoCensus, the instrument that
- found where the retained bytes actually were — the streaming plan they
- were assumed to be in would have freed 1.24 MB) plus routing
- buildGeometry through TLXShaders.packAttr. Evidence: PERF-FINDINGS 2n.
- 2418 -> 2437: __tlx.memState(), the hook that found the real leak. A race
- soak showed the heap climbing ~30 MB/min while geoCensus's registry AND
- attribute bytes stayed flat; memState reported material cache, mesh pool
- and three's own counters ALSO flat, which is what pointed the hunt at the
- renderer's render-object cache. PERF-FINDINGS 2o.
- 2437 -> 2496: the mesh pool keyed on (geometry, material) plus its clock-
- based prune. Measured against the flat pool it was replacing:
- createRenderObject allocations -45%, _createBindings -27%, 2-minute race
- drift -28%. A PARTIAL fix, not a cure — PERF-FINDINGS 2o says so.
- 2548 -> 2562: their occurrence-keyed mesh pool (the collapse fix) merged
- with the SSR MRT node hoisted out of present() into a memoised factory.
- That one line was the whole of 2o's leak — a new mrt() per frame meant a
- new mrt.id, a new render-context cache key, and a permanent RenderContext
- every frame. 4-minute race drift +124 MB -> +4.5 MB (GLX +1.3).
- PERF-FINDINGS 2n (their pack sites) and 2p (the MRT node).
- 2562 -> 2572: apex26.tlxShadowOff, a MEMORY lever and sibling of
- envProbeOff/perChunkOff, plus the eight comment lines carrying the
- measurement that earns it. iPhone profile, montreal, in race, lite ladder
- engaged (liteGpu+isMobile true, WebGL2): TLX 149.0 MB -> 108.6 MB with the
- shadow pass off. 40.4 MB from one knob — nearly twice what the whole
- attribute pack won (2n, 21 MB) — and the residue three.js#32409's reporter
- traced on r185 after #33682 to shadow.camera -> RenderList -> render item
- -> geometry. GLX on the same profile is 48.0 MB, so this does NOT by
- itself make the phone default flippable. Evidence: PERF-FINDINGS 2q.
- 2572 -> 2582: ten lines correcting the releaseMirrors gate's own comment,
- which still said the release "nulls attribute.array" and justified the
- env-probe hold on that. It assigns a zero-length array of the same class
- now, so .constructor resolves and .count (a plain property set once in the
- BufferAttribute constructor) is untouched. The gate is kept, but a reader
- is told it is belt-and-braces, not the thing standing between them and 81
- dead probe faces — a stale justification is how a correct guard gets
- deleted by the next person who checks whether it is still needed.
- 2582 -> 2588: the tlxShadowOff comment re-cited after checking the source.
- It credited "#32409's reporter" with a traced diagnosis; the quote is
- yisky's on PR #33682, they call it "a tentative observation rather than a
- confirmed diagnosis", and it is a WebGPURenderer report while our 40.4 MB
- is measured on three's WebGL2 path. The knob is justified by the
- measurement, not the thread, and the comment now says so - a borrowed
- upstream diagnosis reads as a cause and would have sent the next round
- hunting a RenderList that may hold nothing on this path.
- 2548 -> 2562 (theirs): the SSR MRT node hoisted out of present() into a
- memoised factory — one mrt() per frame was the whole of 2o's leak (a new
- mrt.id, a new render-context cache key, a permanent RenderContext every
- frame; 4-minute race drift +124 MB -> +4.5 MB). PERF-FINDINGS 2p.
- -> 2577 on the merge with the 2026-09-02 bug hunt: env give-up gate,
- per-face error window, geoReg compaction, and the WebGPU vertex-format
- rule at both pack sites (PERF-FINDINGS 2n).
- MERGE 2026-09-02: both lineages raised this ceiling for different work, so
- the union is neither side's number — 2603 is MEASURED on the merged file
- (mine 2588 + their 2577 both stale against it).
- 2603 -> 2715: the mirror-release lever, MEASURED at -20.6 MB on the iPhone
- profile (JSArrayBufferData 49.58 -> 28.96, usedJSHeap 97.01 -> 76.38,
- montreal in race) and worth every line of the reasoning it carries. Two
- parts. (a) releaseGeoMirrors() + a throttled sweep extends the release from
- chunked meshes to props, tex meshes and instanced BASE geometry — the heap
- snapshot in PERF-FINDINGS 2r says typed-array data is 63% of TLX's excess
- over GLX while three's whole object graph is 7%. (b) _envNeverComing():
- the gate `envReady || _envGaveUp || !envRT` can never open on a phone,
- because game.js gates the probe on PerfGov.tier() < 1 and so envFaceBegin
- is never called — measured gate "--T", 23 drains, 0 sweeps. That had
- silently disabled the CHUNKED release too, on exactly the devices it
- exists for. The comments are long because two earlier attempts at this
- same lever freed ZERO bytes (2m's frame counter; an inverted batch test
- this session) and the counters that caught them are the reason a third
- one landed.
- 2715 -> 2723: the index-release recall. gpu-census run 26 on macos-latest
- failed the REAL-GPU GATE with 8 uncaptured errors — "Index range (first: 0,
- count: 15, format: IndexFormat::Uint32) does not fit in index buffer size
- (0)". three's WebGPU backend sizes the index buffer from the array's byte
- length, so a zero-length index array is a ZERO-BYTE buffer. The WebGL2
- control leg reported 0 errors, which is exactly why a tlxForceGL=1
- measurement in-container looked clean. The comment is the price of not
- re-freeing them next round.
- + R16: the CSS-size cache re-check in resize() and the ResizeObserver
- moved outside the addEventListener check (PERF-FINDINGS 2u).
- 2745 -> 2763. Two sessions raised this in the same minutes and the union is
- neither number: theirs (2757) is the a63cab7 revert alone, mine adds the
- A/B knob's env-gate bypass on top. MEASURED on the merged file.
- 
- Why a revert RAISED a ceiling: it restored the shipped gate but kept the
- reasoning for why the term went in AND why it came out, because the fact
- that motivated it — the env probe is tier-gated off on phones, so that gate
- can never open there — is TRUE, and the next round will rediscover it and
- draw the same wrong conclusion without the note.
- 
- It was pushed urgently without running this guard. The red run skipped the
- deploy job, so a fix for a player's broken phone could not publish because
- of a line-count ceiling. Run the guard even when reverting — especially
- when reverting fast.
- 2763 -> 2779: the chunk-release A/B knob, the chunked-release counter, and
- the null-vs-zero-length finding written where the next person will hit it.
- three sizes a buffer as `array ? array.byteLength : count*itemSize*4` — an
- explicit fallback for a NULL array. A zero-length typed array is truthy,
- takes the first branch and yields a ZERO-BYTE buffer. Nulling was correct
- by design; changing it to zero-length was mine and it is the general case
- behind the Metal index refusal, not an index quirk.
- MERGE 2026-09-02 (third in a row on this one line): 2779 vs 2788. Theirs is
- the revert plus the A/B knob plus the null-vs-zero-length fix; mine is
- caching the bounds before the free and refusing the sweep on a phone. The
- union carries all of it and is neither number — re-measured at 2810 on the
- merged tree with this test's own metric, per the deploy rule.
- 2819 -> 2901 (deploy branch): the see-through car on three.js. forceWebGL was
- decided on `navigator.gpu` EXISTING, a presence check — an adapter can
- refuse and a webgpu canvas context can fail while it stays true, and on both
- paths three binds WebGL WITHOUT throwing, so the opaque-context path keyed
- on that flag was skipped and the canvas came up alpha-composited.
- 
- +14 (same base): the keep pass-throughs armed in the state hooks, and the
- boot-canary re-arm on a context loss that sends the tab back to WebGL2 —
- TLX had no post-proof re-arm at all, so the jetsam-mid-race its own comment
- names was the one case the canary did not cover.
- 
- +6 (deploy branch): the instance TINT was marked dirty outside the branch
- that writes it. `col` always exists but `colors` is null on every
- updateInstances call (DebrisWorld) and every batch built without node
- colours, so an unchanged all-ones buffer was re-uploaded every frame.
- 
- (this branch): the canary re-arm behind gfxClaimFail is OUT — skipClaim
- blocks the revert that would clear the probe, so it survived the whole GLX
- session and fired on an unrelated COLD boot, discarding the player's pick
- after one context loss. lampShadowKeep goes out with its producer.
- 
- MERGED: THREE lineages landed in this file, so the ceiling is the merged
- tree's own count, re-measured with this suite's metric. Note 2915 was itself
- a merge resolution that could not see the deploy branch's +6 — which is why
- the rule is re-measure, never add either side's number on paper.
- 2924 -> 3077 (split-newline count) 2026-09-03: placeholder material arrays carry the pack's sampling state (three compiles textureLoad+clamp from a Nearest placeholder — the phone unlit-track defect); WGSL compile capture; AUTO self-heal to three-WebGL2 on early GPU errors; phones never 'software'; soft-present stale-read guard; backendState on the façade; hidden device loss defers its reload   // +1: lampShadowKeep returns on the corrected key

## `js/render/glx/glx.js` — last ceiling 2259

- GLX core (passes live in glx/, shaders in shaders/) — the core stays thin.
- 1929 -> 1936: the comment recording why the per-chunk knob is no longer a
- brightness multiplier — it was compensating for the missing lamp transform
- and, applied to the global set, made a tier shed step the whole night.
- 1936 -> 1928: the per-chunk lamp DIMMER is gone. setFrameLights already
- scaled the baked set like the culled one, so _lampScale was pinned at 1
- and its three multiplies were identity — but the machinery survived the
- retirement: a per-lamp inFrameTail test, four comparisons for every lamp
- of every chunk of every chunked mesh, feeding a scale that could not
- matter. Lowered per the rule above: the ratchet follows the file down.
- 1928 -> 1963: the opt-in instance CELL-SET cull cache. cullInstances
- memoises on frustum-plane equality and three callers use three frusta a
- frame, so while driving it never hits and props are repacked and
- re-uploaded 2-3x — measured 426.7 KiB/frame (tools/gfx/glx-call-census.mjs).
- Keying on the surviving cell set takes -23.4% of that (-48% in a pack). The
- existing plane path is left intact beside it (the canary pins it), which is
- why this ADDS rather than replaces. Detail: PERF-FINDINGS 2c.
- 1963 -> 1961: the four uLightA..D arrays and their four scratch buffers
- collapse into one interleaved uLight[]/_luL — one uniform4fv per chunk
- instead of four. The ratchet follows the file down (PERF-FINDINGS 2d).
- 1961 -> 1958: the instancing gate stops being bracketed per instanced draw
- and is declared through the redundancy cache in litMaterial (PERF-FINDINGS 2e).
- 1958 -> 1975: GLX gains a real gpuErrors()/gpuFirstError() counter. The
- real-GPU workflow gated on gpuErrors and GLX never defined it, so that
- clause read null and passed forever (PERF-FINDINGS 2e). A deliberate
- raise: the gate is worth more than the lines.
- 1975 -> MEASURED, two lineages that found the same defect independently and
- one that found a second. Re-measured on the union, not summed from either.
- 
- THEIRS: the uNumLights redundancy cache (_luNL) plus the note that makes it
- safe to keep. 3 lines of code; the other 12 record WHY it is not cleared per
- frame like the _mat* caches beside it (a WebGL uniform is per-PROGRAM state,
- so it survives every unbind and only a relink invalidates it) and the
- measurement that justified it — 111 uploads a frame for 53.7 distinct
- values. uniform1i 146.4 -> 87.9.
- 
- MINE: ufM4, the mat4 twin of uf1, so uModel stops re-uploading a matrix the
- program already holds — 103.2 -> 50.3 a frame, because drawChunked calls
- litMaterial once per chunk RUN and every run of one mesh shares its matrix.
- It COPIES the sixteen floats because callers pass scratch matrices they
- mutate in place, and that comment is worth more than the line it costs.
- Plus updateInstances, which lets a caller hand a batch its own packed
- instance set — turning DebrisWorld's four per-body loops into four draws.
- (My ufi was dropped on the merge: it did what _luNL already does.)
- PERF-FINDINGS 2h.
- 2038 -> 2078. uf3, the vec3 twin of uf1/ufM4, plus the frozen fallback
- vec3s and the comment recording why its store is a PLAIN array: written
- with Float32Array(3) it skipped 0 of 17.5 calls a frame, because a
- Float32Array rounds on store and the compare was float32-vs-float64. The
- 40 lines buy uniform3fv 31.5 -> 16.3 per frame (vegas night, full field,
- tools/gfx/glx-call-census.mjs) with every other counter unchanged.
- 2150 -> 2156: carShadowKeep/lampShadowKeep pass-throughs, and `armed` added
- to the two shadow state hooks. The state hooks returned only the LIFETIME
- arms counter, which stays true straight through a strobe — that is why a
- 30 Hz car-shadow flicker and a lamp shadow that vanished while parked were
- invisible to every test in the suite.
- 2156 -> 2259 (split-newline count) 2026-09-03 audit: hidden context loss defers its reload; env-probe FBO completeness check; compare-mode depth dummy on unit 0 when shadows are off; sampler-unit ints and light VPs cached; MAX_FRAGMENT_UNIFORM_VECTORS warning; drain 30; CSS recheck 8   // 2026-09-02 R16: cssSize() distrusts its cache after a viewport change + the canWatchCss fallback (PERF-FINDINGS 2u); earlier bug hunt: drain re-arm on track switch, env-face re-entrancy restore; earlier: gated per-present getError drain (audit round)

## `js/render/webgpu/wgsl-chunks.js` — last ceiling 1934

- 1907 -> 1934: trkFromWorld's along-track window. best2 exists only to give
- best a tangent, so it must be best's neighbour along the LAP — spatial
- distance cannot tell that apart from a sample on another part of the
- circuit. Belt-and-braces rather than load-bearing once the bake is fixed
- (measured: 3 points on baku, NO_SWIN=1 in tools/gfx/road-lut-census.mjs A/Bs
- it), which is exactly why the number is written down instead of assumed.
- 2026-09-01: trkFromWorldIf uniform gate (largest WGX-only fragment cost)

## `js/render/three/tsl-lit.js` — last ceiling 1777

- three.js TSL lit-material port; tracks lit.js feature-for-feature.
- 1725 -> 1768: the same four finishes, the pearlescent term and the carbon
- weave, in TSL.
- 1768 -> 1777: nine lines, all comment, for one device-aware constant.
- MAX_LIGHTS was hard-coded 48; a uniform array is VERTICAL in WebGL2, so the
- four lamp arrays cost 4 x 48 = 192 of the 224-row fragment floor and the lit
- shader failed to LINK on iOS Safari — every lit surface drew nothing while
- textured/emissive ones kept drawing. The comment carries the arithmetic and
- its source, because the number 48 looks harmless and the failure is silent.

## `js/net/lobby.js` — last ceiling 1685

- Multiplayer lobby UI + flow; all of js/net/'s DOM lives here.
- 1618 -> 1624 (R8): the peer-close handler closes the transport BEFORE the
- map delete, with the leak-class comment — bug-explaining growth.
- 1624 -> 1672 (R8): every lobby timer gained an owner (codeReopen stored +
- cleared with its generation captured outside; the connect deadline applies
- while the transport never materialises; grace timers tracked via
- clashDrop/clashClear) and the seat-clash move is pinned in-memory-only —
- bug-explaining growth, no new features.
- 1672 -> 1678 (2026-09-01): resolveSeatClash treats a CUSTOM (MY TEAM) car as
- a seat that cannot be kept, whatever the player's rank — a peer's grid holds
- no slot or wireId for it, so the rival sat frozen with no error. Six lines,
- one of them the message that says why the car changed.
- 2026-09-02 bug hunt: finishStart awaits the async startRace (+7, the comment says why)

## 2026-09-03 (renderer session, merged into Phase 1-lite)

Recorded here because these four moved on `claude/rendering-bugs-optimizations-3pstxj`
while this file was being created on the deploy branch; the numbers themselves
live in `ratchets.json`.

- `js/render/three/tlx.js` 3144 -> **3138** (LOWER): the reverted
  `_envNeverComing()` term's dead body and its two write-only latches removed
  (added and reverted 2026-09-02; zero callers). The reverted design is
  preserved in `gfx-backend-canary.test.mjs`.
- `js/render/glx/glx.js` 2259 -> **2271**: `envFaceBegin` re-tests the disable
  latch AFTER the lazy `envInit()`, and `envFaceEnd` lowers `_envActive`
  before its early return. Without both, a driver whose probe FBO is
  incomplete left `_envActive` armed against a null framebuffer and the
  player got a permanently black canvas with a 64-pixel corner. Bug-fixing
  growth, pinned in the canary.
- `js/render/three/tsl-lit.js` 1777 -> **1794**: `apexMatBumpHeight`
  `setLayout` (three inlined the 15-branch chain at all six call sites — 31 KB
  of the 99 KB lit fragment) plus the `carbonFinish` metalness parity fix.
- `js/render/webgpu/wgx.js` 6060 -> **6068**: `device.lost` disarms
  `envProbeOff` as well as `perChunkOff`, matching GLX and TLX — both are
  shared cross-backend keys and WGX wrote only one.
- `js/render/webgpu/wgx.js` 6068 -> **6086** (2026-09-03): the SAVE SCREENSHOT
  reconfigure moves out of `_capEncode` (which runs after the frame is encoded
  and one statement before submit, so `ctx.configure()` expired a texture the
  submit still referenced) into the top of `begin()`. Bug-fixing growth; the
  comment is the reason.
- `js/render/three/tlx.js` 3138 -> **3152** (2026-09-03): the AUTO self-heal
  counts DISTINCT PRESENTS carrying an error, not raw errors — one rejected
  pipeline is dozens of errors in one frame, one transient is one error, and
  `> 0` reloaded the healthy tab. Mirrors WGX's `GPU_ERR_ESCALATE_FRAMES`.
- `js/render/webgpu/wgx.js` 6086 -> **6093** (2026-09-03): the desktop MSAA cap
  read `apex26.gfxHigh`, which `GfxQuality.syncBootTier()` only ever writes on a
  PHONE — so on desktop the read never saw "0" and every preset shipped 4x,
  the opposite of the block's purpose. Now reads `apex26.gfxPreset`. Same
  defect and same fix in `js/render/glx/post.js`.
- `js/game.js` 9235 -> **9245** lines / 5053 -> **5057** code (2026-09-03): the
  env-probe latch (`apex26.envProbeOff`) gets the same 0-and-back-on reset the
  chunk latch has had — before this the only clear was RESET RENDERER, which
  also discards the renderer pick; and the visibilitychange handler re-arms the
  crash sentinel with `sentinelResume()` instead of `sentinelArm(true)`, which
  was resetting the derived frame budget on every tab return.
- `js/render/webgpu/wgx.js` 6093 -> **6110** (2026-09-03): `envInit()` releases
  what it made on a partial failure and latches `_envInitFailed`; before, a
  throw after `envCubeTex` was assigned satisfied the re-entry guard with an
  empty `envFaceViews` and every probe cycle passed an undefined view to
  beginRenderPass — one GPU error per cycle for the life of the tab.
- `js/game.js` 9245 -> **9246** lines / 5057 -> **5058** code / 221 -> **222** G
  members (2026-09-03): `_skyHold` — `__apex.renderClock(t, true)` freezes the
  render clock. `tests/specs/image-grade-visual.spec.js` diffs two screenshots
  of one scene, and cloud drift between them was the Metal-CI flake; a clock
  that can only be SET, not held, could not pin it (a software runner renders
  <1 FPS, so one frame is a second of drift).
- `js/render/webgpu/wgsl-chunks.js` 1934 -> **1951** (2026-09-03): the sky's
  cloud-deck shading ported term for term from GLX SKY_FS — overcast clamp and
  grey mixes, golden-hour tops and pink undersides, the daytime cap/base
  contrast, twilight wash, moon silver. The largest remaining WGX visual gap
  (overcast read flatter and brighter than GLX/TLX); a parity port is paid for
  in lines, not extracted.
- `js/game.js` 9246 -> **9286** lines / 5058 -> **5083** code (2026-09-03): the
  boot audit's three cheapest wins — `ensureScenery` memoised on its in-flight
  promise (four callers used to inject the same 28–58 KB closure while the
  first fetch was in flight), `decalKeyPrefix` memoised on `store.rev` (a
  store read per drawn car per frame), and `warmCarAssets()` at the end of
  `startRace()` so the 11 meshes + 22 atlases build in the load stall instead
  of on the first countdown frame.
- `js/car/car3d.js` 3582 -> **3588** (2026-09-03): one-entry last-args cache in
  front of `aeroFlapsGeom`'s Map — the key concat was the last per-car-per-frame
  allocation on the flap path.
- `js/render/glx/glx.js` 2271 -> **2297** (2026-09-03): KHR_parallel_shader_compile.
  `link()` read LINK_STATUS right after linkProgram, so every compile had to
  finish before the next was issued — the eight core programs in strict
  series. `beginLinks()`/`resolveLinks()` issue the batch first and read the
  statuses after; the extension is requested in init(); without it nothing
  changes. Pinned on the mock's call order (`bootGlx({ parallel: true })`).
- `js/game.js` 9286 -> **9290** (2026-09-03): the TIME chip calls
  `scheduleFlybyTrack()` so a pick that flips sessionDark rebuilds the flyby
  track in menu idle instead of making GO pay a second full `Tracks.build`.
- `js/game.js` 9290 -> **9305** lines / 5083 -> **5095** code / 222 -> **223** G
  members (2026-09-03): `fieldSectorBests` — every car's forward sector
  crossing is timed so the HUD's PURPLE is the timing screen's session best
  (the FIELD's), not the player's own; the player's curated split logic is
  untouched. Green = personal best, yellow = slower, white = no reference.
- `js/game.js` 9305 -> **9345** lines / 5095 -> **5120** code (2026-09-03):
  player SLIPSTREAM. The AI had towed since day one (their traffic scan sets
  `towCar`); the human never did, so a whole racing mechanic was AI-only. The
  player block scans the same 0.5–34 m / |dx|<4 window with the same
  `AiDrive.towGain`, gated on DRIVER state (not braking, wheel near straight)
  rather than the AI's curvature lookahead, so the arc stays off the driver.
  Plus render-only lock-up (`wheelLock` freezes the fronts at the top of the
  friction budget, `flatSpot` wobbles them once per rev and heals over 90 s)
  and after-fire for every car, not only the player.
- `js/agent/apex.js` 2600 -> **2601** lines / 1975 -> **1976** code (2026-09-03):
  `physState().towing` — the player's slipstream 0..1, so a harness can tell
  a tow apart from an X-mode gain in `vmaxNow` (aero-zones-vm parks the field
  half a lap away and asserts it is 0 before reading the ratio).
- `js/game.js` 9345 -> **9401** lines / 5120 -> **5149** code / 223 -> **225** G
  members, `js/net/lobby.js` 1684 -> **1692** (2026-09-03): the GRID RULE.
  `raceQuali` (a boolean) becomes a view of `raceGrid` — tier | quali | rev10
  (Formula 2's reversed top ten) | revchamp | random — applied by
  `gridOrderFor()` to the order the session produced; the chips say where
  each rule comes from. The lobby ships and validates `grid` beside `quali`
  so an older peer's boolean still means what it meant. Plus the classified
  fastest lap handed to `SeasonCal.award()` for the 2019–2024 point, and
  `referencePole` on the façade for the time-trial medal sheet.
- `js/game.js` 9400 -> **9449** lines / 5149 -> **5189** code / 225 -> **228** G
  members / 147 -> **150** top-level lets, `js/net/lobby.js` 1692 -> **1712**
  (2026-09-03): CHANGEABLE conditions (the MIXED chip — `raceChangeable`,
  `wxArcPlan`, `_wxBase`; the arc target and length come from the sim seed
  and race counter, or from the HOST over SETTINGS `wxArc`, validated) and
  the DAILY CHALLENGE handle (`js/race/daily-challenge.js`, `G.daily`,
  `G.ttDistance`) — the day's time trial staged from the select screen's
  TODAY chip, recorded per UTC day with a streak.
- `js/game.js` 9449 -> **9492** lines / 5189 -> **5221** code / 229 -> **230** G
  members / 150 -> **151** top-level lets, `js/agent/apex.js` 2601 -> **2609**
  (2026-09-03): the RED FLAG. `redFlagRestart()` clears the surface and
  re-grids the field in race order on the boxes with laps, the race clock,
  best laps and penalties kept (`restartPending` makes lights-out resume the
  clock instead of zeroing it); RaceControl level 4 runs the procedure and
  hands over one restart request. `__apex.redFlag()` drives it for the VM.
- `js/game.js` 9492 -> **9506** lines / 5221 -> **5226** code, `js/agent/apex.js`
  2609 -> **2610** (2026-09-03): the SETUP SHEET (`js/garage/setup-tune.js`).
  Anti-roll bars fold into the four-channel contract through
  `Parts.getMods(setup, team, tune)` and rake into `Parts.aeroLoad(…, tune)`;
  BRAKE BIAS splits the friction ellipse per axle under braking (`bbSlipF` /
  `bbSlipR` against `BB_REF`, exactly the single `slipFactor` at the works
  bias, and AI/remote cars carry no `brakeBias` at all). `physState().brakeBias`
  reports the split. Every funnel edit is in place; the works sheet is identity.
- `js/game.js` 9506 -> **9509** lines / 5226 -> **5229** code / 230 -> **231** G
  members (2026-09-03): the first-run COACH MARKS (`js/ui/onboard.js`) — a
  `create` line, the per-frame `onboard.tick(dt)` beside `BrakeCue.tick()`, and
  `G.announceBusy` so a mark can never stomp LIGHTS OUT! or a sector split.
- `js/game.js` 9499 -> **9502** lines / 5219 -> **5222** code (2026-09-04):
  settings BACK pops the page stack (`settingsNav.back()`) before
  `closeSettings()`, on both the foot button and the pause-key path. Raised
  rather than packed: the extra lines are the stack, not leftover.
- `js/game.js` 9611 -> **9614** lines / 5274 -> **5277** code, tree
  `shellNodes` 1065 -> **1062** (2026-09-04): re-measured on the union with
  `claude/f1-game-project-26h3ng`. The +3 is the settings BACK stack on top
  of their HUD pack; the shell-node drop is tabs → door index.
- `js/game.js` 9629 -> **9632** lines / 5292 -> **5295** code, tree
  `shellNodes` 1071 -> **1068** (2026-09-04): second union (camera-hud
  defaults landed on deploy while we merged). Same +3 / −3 shape.
- tree `shellNodes` 1071 -> **1073**, `rawSpacing` 315 -> **314**
  (2026-09-04): DISPLAY HUD / RENDERER headings (`#pm-hud-h`,
  `#pm-renderer-h`). Overlay dock reused existing 8/12/44/80/120 px
  so the spacing count dropped one.
- tree `shellNodes` 1076 -> **1077** (2026-09-04): those reprint
  headings came out; the RENDERER fold (`#pm-display-adv` + summary +
  body) moved into the shell so RESOLUTION / GRAPHICS live with the
  picker. Net +1 (details+summary+div − two h3s).

## Tree-wide ratchets (moved into `tests/data/ratchets.json` scope `tree`, 2026-09-03)

These four numbers lived as `const CEILING = N` beside their assertions in
three unit files — `css-class-ratchet.test.mjs` and `silent-catch.test.mjs`
(both DELETED here, their whole content being those ratchets) and the surviving
`tests/unit/wait-polling.test.mjs`, which keeps its lint-behaviour tests — each
with its own slack rule and its own copy of the walk. The measurement moved to
`tools/check/tree-counts.mjs`, the number to `ratchets.json`, and the reason for
every raise and lowering is kept below.

**Every one of the four rules was TIGHTER than the shared `max(60, 4%)`
default.** That is why a ratchet entry may declare its own `slack`, and why a
slack looser than the default is refused outright: folding five mechanisms into
one must not quietly widen any of them.

| metric | ceiling | slack it kept | was |
|---|---|---|---|
| `cssClasses` | 534 | 5 | `CLASS_CEILING - classes > 5` |
| `shellNodes` | 1064 | 25 | `NODE_CEILING - nodes > 25` |
| `bareCatches` | 173 | 15 | `BARE_CEILING - total <= 15` |
| `waitNoPolling` | 57 | 39 | `n > CEILING - 40` |

### `cssClasses` — distinct class tokens across `css/`

```
LOWER THESE WHEN YOU CONSOLIDATE. Raising one is allowed — this is a ratchet,
not a cap on doing work — but it must be a deliberate edit here with the
reason in the commit message, which is the entire mechanism.

543 was the count at install time (STRUCTURE-REDECISION-2026-08 §Q5), and is
the figure SKILL.md rule 8 quotes as "the whole finding".
541 after the mb-prefix family collapsed onto #mb-career / #mb-career-sub.
538 after the garage preview bar's two chip variants became --vb-fs / --vb-pad
on the buttons' own ids, and .cs-cam-lbl (a duplicate of an inherited value)
went entirely.
537 after .sel-section (one element, one declaration) became #sel-track-section.
UI redesign: the one-off Last Race heading moved from a class to a stable ID.
536 → 534: unused .ui-panel / .ui-kicker / .ui-value / .ui-muted
placeholders (no html/js consumer) removed from css/menus.css.
534 → 532: .menu-status-item / .menu-status-label left with the
title-screen dashboard chrome.
532 → 534: ScrollFade's sideways "more this way" edges (.sf-l / .sf-r),
the horizontal twin of the existing .sf-t / .sf-b pair. No new host class.
2026-08-27 round 12: 536 -> 533. The live tab's row-main class folded into
the standings' identical .dh-cons-main (the wrap floor became a context
override on the class board), buying real headroom instead of sitting as
a duplicate recipe.
2026-08-27 round 12 (second lowering): 533 -> 532. The camera panel's row
class left the shell — its five rows are the panel's only direct div
children, so the id scopes them without a class repeated five times.
2026-08-28: 532 -> 533. +1 for .cs-liv-pal, the strip of already-used colours
under each livery colour row. It cannot be a custom property on a context
selector (SKILL.md rule 8's usual answer): this is a NEW flex container with
its own wrap behaviour, not a variation of an existing box. The chips inside
it deliberately reuse .cs-liv-ed-none rather than adding a second class.
533 -> 534: body.rotate-ok, the RACE IN PORTRAIT opt-in. Reuses the
existing rotate- family (rotate-inner/-icon/-help-open) so no new family.
```

### `shellNodes` — `index.html` tag occurrences, less `<script>`/`<link>`

```
1,133 at install time. Lighthouse warns at ~800 nodes and errors at ~1,400;
SKILL.md rule 13's ruling (do not split the shell) rests on staying under
that error band, so this ceiling is where the ruling's premise is kept true.
Growth points named by STRUCTURE-REDECISION §Q1: #advanced (106 nodes),
#vsfriend (95).
1152 = the count MEASURED on the merged tree, not either lineage's arithmetic:
the deploy branch and the season branch each raised this in parallel and both
numbers are stale the moment they meet.
1160 = category-based Settings navigation: tab buttons + panels.
Still well below 1,400. The PERF tab / PerfTry script were removed
when those switches baked ON; NODE_CEILING stays a max, not a target.
+3 2026-08-18: five How-to-Play landmark links and their labelled navigation
replace the former undifferentiated long sheet without adding wrapper headings.
+8 2026-08-18: Adaptive Buttons OFF/ON in Advanced → BUTTON INPUT (h3 +
label + opt-row + two buttons + help). Reuses existing classes.
+30 2026-08-18: How to Play CONTROLS grew a CONTROLLER row and accurate
keyboard / phone / camera copy (key chips + the missing pad mapping).
Still well under Lighthouse's ~1,400 error band.
+10 2026-08-18: title-screen #menu-status season chips (3 items).
+8 2026-08-18: Adaptive Buttons moved onto the simple sheet; BRAKE CUE
slider + How-to-Play key chips + brake-cue.js script tag. Still under ~1400.
−10 2026-08-18: #menu-status chips removed with the dashboard chrome.
+1 2026-08-19: <script> block for iOS double-tap zoom cancel (gesturestart/
touchend handlers). Needed for Safari which ignores viewport maximum-scale.
+1 2026-08-19: four separate pm-metrics* buttons injected into DISPLAY panel.
+2 2026-08-26: #sel-map-btn (the display:contents button making CIRCUIT
DETAIL keyboard-reachable) + #sel-detail-chip (the fallback door on tiny
sheets where the canvas is display:none — hiding it used to make the whole
screen unreachable).
+4 2026-08-26: #pm-hud-sample and its hud-box — the HUD SIZE slider's live
sample; every real cluster is hidden while the settings sheet is open, so
the slider had zero visible effect.
+1 2026-08-27: the js/render/shared/lamp-chunks.js script tag (new-file lockstep —
the shared per-chunk lamp bake consumed by GLX and WGX).
+8 2026-08-27: mode sublines on the title 2x2 (RACE / TIME TRIAL / RACE A
FRIEND / SEASON each gain a stack span + sub span answering "what is
this?"), the round-10 judged ask. The label itself is an anonymous flex
item — no third span. Hidden at compact density, so the measured 390px
landscape clearance is untouched.
1227 on the deploy union (both lineages' adds; re-measured per the
deploy-merge rule).
1228 -> 1229: one <script> tag for js/perf/gfx-debug-overlay.js, the ?gfxdebug=1
overlay. A node is the honest price of the only channel a player with no
console has for telling us what their GPU did.
1234 -> 1238: +4 for the MY TEAM customizer's LOGO OUTLINE row (label +
colour input + NONE button + their row div). The outline stopped sharing a
picker with the mark's second SHAPE — on Red Bull that one row was labelled
SUN DISC and moved a rim, which is the report this raise answers — so it
needs a row of its own in both editors. The GARAGE editor builds its rows
from LiveryTex.markSlots at runtime and costs the shell nothing; this dialog
is static markup, and two editors disagreeing about a paint slot is worse
than four nodes.
1238 -> 1239: the RACE IN PORTRAIT button in #rotate-device (PERF-FINDINGS
5a) — one node, and the opt-in it carries is what makes the portrait touch
dock reachable at all.
1239 -> 1064 (2026-09-03): shellNodes() stopped counting <script>/<link> tags
— they are a projection of tools/manifest.cjs written by gen-shell, not DOM
the page renders, and counting them made every new js file a ratchet edit.
1059 real body nodes at the switch; 5 of headroom.
```

### `bareCatches` — empty, uncommented `catch` blocks in `js/`

```
Silent failure is this codebase's most-repeated defect shape, and the register
in docs/notes/ARCHITECTURE-REVIEW.md says so in several places. The 2026-08 cleanup
hit a live one: js/core/store.js swallowed a localStorage write failure while
its cache went on answering reads, so on iOS Safari Private Browsing (quota
ZERO) a whole career saved perfectly, read back correctly all session, and was
gone on reload with nothing in the console.

MEASURING IT PROPERLY CHANGED THE PICTURE. The register framed this as "469
catch blocks against 59 Log call sites", which counts as swallowing every
catch that converts an exception into a typed error return — and js/net/ does
that deliberately and well (js/net/rendezvous.js turns nearly all of its
catches into ERR("timeout"|"offline"|…) so the lobby can fall back rather than
throw). The real numbers, by parsing each catch body:

    344  catch blocks in js/          (2026-08 census — the ratchet below
                                       holds the live bare-catch number)
    151  do something with the error
     26  are empty but carry a COMMENT saying why
    167  are bare `catch (e) {}`

So the honest target is the 167, not the 469, and the honest fix is not a mass
rewrite — plenty of those are legitimate best-effort probes (feature
detection, an optional API, a localStorage read that may be blocked).

THE ESCAPE HATCH IS A COMMENT, on purpose. An empty catch with a comment
explaining why passes. That is not a loophole: writing "ignored — the probe is
allowed to fail on Safari" is the entire thing that was missing, and demanding
a sentence is a far better filter than demanding a Log call nobody wants in a
hot path. Add `Log` where a user would notice; add a comment where they would
not; the ratchet stops the population growing either way.

Run: node tools/check/ratchets.mjs   (metric `bareCatches`)


The bare-catch population as of the pass that added this guard. LOWER it.
Measured 2026-08-19: 173 bare blocks (ceiling was 167 but count had grown
across several merges without being updated). Raised to the measured count;
the target is still to drive this toward zero, not raise it further.
```

### `waitNoPolling` — a declared timeout that cannot fire

```
Measured 2026-08-18 after moving every unambiguous option object into argument
three: 370 correctly-positioned timeouts still use rAF polling. LOWER this as
call sites are fixed; raising it needs a reason, and "I added a new wait" is
not one.
370 -> 57 (2026-08-27): EVERY waitForFunction under tests/ now carries
{ polling: 100 } — the rAF-starved timeouts were the recurring red class in
every loaded run (dev-tools, new-hooks, camera-driving-hooks, the
foundation specs, tiny). The 57 that remain are all tools/ CLIs, which
never gate a suite; fix them as they are touched.
Far enough below and the ratchet has stopped ratcheting — the same trap
tools/ci/fixture-consumer-audit.mjs records, where a floor sat at 31 while real
adoption was 54.
```
- `tree.cssClasses` 534 -> **535** (2026-09-03, on the deploy union): one class,
  `#hud-flag.flag-red` — the HUD state RaceControl level 4 paints while a red
  flag is out. The counter moved into `tests/data/ratchets.json` on the deploy
  branch while this was in flight, so the raise is recorded here rather than in
  the retired `css-class-ratchet.test.mjs`.
- `js/game.js` 9499 -> **9546** lines / 5219 -> **5227** code (2026-09-03,
  post-audit): five defect fixes the adversarial sweep found in the same day's
  batches. The red-flag re-grid now BANKS the prog the teleport credits
  (`_progGift`) so `checkRetirements`, which reads prog as a fraction of race
  distance, cannot park a cluster of cars on the restart; the field's S1
  reference resets with `lapTime` at the line (it was measured across the
  reset, so `fieldSectorBests[0]` was frozen and S1 could never show purple);
  `startRace` restores the weather chip's pick before re-arming, so a
  pause-menu RESTART mid-arc no longer keeps the arc's weather; the player
  slipstream skips retired cars; and the tow cue is cleared on both exits that
  skip the block that used to clear it. (9546 -> **9552** / 5227 -> **5228** on
  the follow-up: the weather restore in `startRace` is spelled out inline
  rather than calling `endChangeable()`, because that also drops `wxArcPlan` —
  and a HOST's plan for the race about to start is set before `startRace` runs,
  so calling it there threw the plan away. Caught by the game-VM suite.)

### `waitForTimeout` — fixed sleeps in the suite (added 2026-09-10)

```
Measured 2026-09-10: 157 `waitForTimeout(` sites under tests/specs and
tests/helpers, none of them linted. A sleep is a guess about the machine:
tests/helpers/track-helpers.js slept 2.5 s + 1.8 s per lap position to "let
the pose present", which is two frames on an idle SwiftShader box and none on
a loaded one — the non-determinism the file's own header documents. Those two
became condition waits on __apex.renderClock() advancing (a rendered frame,
however long it takes), so the ceiling is set at the resulting 155 with the
default slack. LOWER it as sites are converted to `__apex`-state waits with
{ polling: 100 }; a raise needs a reason at the call site.
```

## CSS token adoption (moved into `tests/data/ratchets.json` scope `tree`, 2026-09-04)

Four counts left `tests/unit/css-token-adoption.test.mjs` for the one ratchet
mechanism: `subFloorFontSize` 5, `rawSpacing` 314, `rawColor` 326,
`rawColorDistinct` 181. All four carry `slack: 0` — they have always asserted
EXACT equality ("lower it to lock the win in"), which the ratchet expresses as a
slack of zero rather than as a second mechanism. The measurements moved verbatim
into `tools/check/tree-counts.mjs` and reproduce every frozen number exactly;
`node tools/check/tree-counts.mjs --offenders` prints the per-file breakdown and
the colour-fork groups that the old assertion messages carried inline.

The scans' own history, moved out of the ceiling comments:

```
  // font-size declarations written as a raw px literal below --fs-micro.
  // 2026-08-13: was 126 (menus 40, tuner 28, overlays 16, hud 15, data 10,
  // track-detail 8, responsive 4, carsetup 3, career 2) — all migrated onto
  // var(--fs-micro) in the same pass that added this guard. Now ZERO, which is
  // the one number that needs no justification.
  // 2026-08-14: 0 -> 3, and the count is only 3 because the check was widened in
  // the same pass to read px literals inside min()/clamp() (see below). Two of
  // the three predate this: the `clamp(11px, …)` / `clamp(12px, …)` viewport
  // ramps in css/responsive.css, whose lower bound is a floor for a phone, not a
  // chosen size. The third is `.hud-gaps` in css/hud.css: the ahead/behind gap
  // readout is a peripheral glance during a lap rather than menu chrome a
  // stopped player reads, and at --fs-micro it rendered as a banner beside the
  // minimap. Same class of exception as #hud-speed's raw 34px.
  // 2026-08-18: 1a3975c5 briefly added two 10px #subtitle eyebrows (3→5);
  // eedad021 restored the color system and those decls left (back to 3).
  // 2026-08-18: 3 → 4. 8d82b062 menu-hierarchy redesign added `#subtitle`
  // `font-size: 11px` on the title eyebrow (already red on deploy tip).
  // 2026-08-18: 4 → 5. 0ccd1b4c dashboard/season menu composition added another
  // sub-floor literal on the union.
  // 2026-08-18: 5 → 3. 864f5b32 / 8e01353c tokenised the title-screen menu
  // and locked the win back to the pre-redesign floor.
  // 2026-08-19: 3 → 4. adaptive-ui / audio work (build 1515) added one more
  // sub-floor literal (measured on deploy tip c3df0ee1).
  // 2026-08-27: 4 → 5, deliberate. The garage stacked-grid chip labels cap
  // at min(8px, --fs-micro - 3px): the relative form alone was written
  // against an 11px token and broke to 11px when the token moved to 14px
  // (labels ellipsised below tap size). 8px is measured against the 7-column
  // grid — SUSPENSION needs 47px in a 47px column interior at 852x393. The
  // comment at the declaration carries the measurement.
  // padding / gap / margin declarations containing a raw px literal.
  // POLICY (rewritten 2026-08-26, deliberately — user-approved): a raw px
  // spacing value converts when it has an EXACT token form, including
  // division forms (22/11 -> --pad; 12/24/18/9/6/3 -> --gap multiples;
  // 2/4/8/14/16 -> --gap sixths, thirds, two-thirds, 7/6, 4/3 written as
  // calc(var(--gap) / 3) style divisions so the arithmetic stays exact).
  // What stays literal: values with NO exact form (5/7/10px), measured
  // pairs whose comments record px arithmetic, position ANCHORS, and any
  // declaration inside a compact/rail-tier rule — those operate at
  // --gap: 8, where a 12-derived multiple is wrong at the rule's only
  // operating point. The old "a hairline should stay a hairline" rule was
  // retired when the tuner migration showed the density ladder SHOULD
  // tighten hairlines with everything else — that was the goal, not noise.
  // 2026-08-13: 529 -> 479. The four sheets that read NO spacing token at all
  // (data, hud, overlays, track-detail) were migrated in the same pass, for
  // exact simple ratios only (the division forms came 2026-08-26).
  // 2026-08-14: 475 -> 474. `.hud-gaps` lost an inert `gap: 4px` (it was never
  // a flex container) when the widget was resized in the HUD SIZE pass.
  // 2026-08-18: 471 -> 470. Data Hub Last Race column-hide rules lost a
  // duplicate landscape `padding` when they moved onto body[data-width].
  // 2026-08-18: 470 -> 467. Short-landscape HUD shrink left responsive.css
  // (`padding`/`gap` on .hud-box / .hud-top / #hud-sectors).
  // 2026-08-18: 467 → 476. Same 8d82b062 title-menu block added nine raw
  // padding/gap/margin decls (brand clamp, #subtitle, #menu-meta, button stacks).
  // 2026-08-18: 476 → 490. 0ccd1b4c dashboard/season menu block (+14 in menus.css).
  // 2026-08-18: 490 → 467. Title-screen tokenisation restored the 467 lock.
  // 2026-08-18: 467 → 481. Deploy `45dc6cb1` short-landscape / mid-width
  // menu compress (css/menus.css) added 14 raw padding/gap/margin decls
  // and did not remasure the ceiling; the union is 481.
  // 2026-08-18: 481 → 467. Tokenised that short-landscape / mid-width
  // compress onto --gap / --pad so density and UI SIZE still scale it.
  // 2026-08-18: 467 → 466. Settings remodel moved the 620px control pad
  // onto --pad so the list rows follow the density ladder.
  // 2026-08-19: 466 → 467. adaptive-ui / audio work (build 1515) added one
  // raw px spacing decl (measured on deploy tip c3df0ee1).
  // 2026-08-26: 467 → 466. Round-7 consistency sweep — one raw spacing decl
  // fell out with the token conversions (alpha-band / plate-family pass).
  // 2026-08-26: 466 → 453. Tuner spacing migration, the policy-safe set only:
  // 13 declarations with exact token ratios (6/3/9 -> --gap halves, quarters,
  // three-quarters) converted so the density ladder finally reaches the
  // lighting/camera panel's own layout. The hairline set (2/4/5/8/10px), the
  // measured pairs, the compact/rail tiers (already at --gap:8, so a 12-based
  // multiple is wrong at their only operating point), and the .lt-tabs
  // full-bleed triple stay raw per the policy note below.
  // 2026-08-26: 453 → 422. The 1b division set under the rewritten policy
  // above: 29 more tuner declarations onto exact --gap fractions (thirds,
  // sixths, two-thirds, 7/6, 4/3). Still raw in tuner.css: the .lt-tabs
  // full-bleed triple (next commit, atomic), the measured pairs, the
  // .adv-item 11px/7px inversion pair, and every compact/rail-tier value.
  // 2026-08-26: 422 → 419. The .lt-tabs full-bleed triple, atomically: the
  // panel's 18px inline pad and the strip's -18px margin + 18px re-pad are
  // ONE number three ways; all three are calc(var(--gap) * 1.5) now, so the
  // bleed stays exact at every density instead of only at --gap: 12.
  // 2026-08-26: 419 → 418. The track-detail close button's bespoke rule
  // (its padding: 0 among them) was deleted when the button joined the
  // shared .dh-close recipe.
  // 2026-08-27: 418 -> 363. css/data.css executed the division-form policy
  // (55 declarations; the hub was the largest single-file share). The three
  // negative pull-up margins (-2/-4 on the map legend, legend and delta
  // readouts) stay raw deliberately: they are optical anchors against a
  // canvas edge, the exclusion the policy names for anchors, and the tree
  // has no negative-division precedent to copy.
  // 2026-08-27: 363 -> 325. css/hud.css and css/overlays.css in one pass —
  // they share the HUD component (the hud-unit and gearbox sibling overrides
  // live across both), so migrating one alone would have split a single
  // widget's ladder across two densities. --btn-gap stays literal: it is a
  // token DEFINITION inside the measured --btn-pitch touch-dock pair, and
  // converting it would make the dock slot pitch density-dependent — a
  // behaviour change, not a spelling one. The centring anchors
  // (margin: -17px style) stay as anchors.
  // 2026-08-27: 325 -> 324. The career pressable-card carve deduplicated the
  // teamtile/seat padding pair into one shared declaration.
  // 2026-08-27: 324 -> 323. Round-13 season-row de-buttoning dropped the
  // rows' raw margin-bottom (the hairline grammar needs no stacking gap).
  // 2026-09-03: 323 -> 322. Compact-wide title dropped a redundant
  // `#menu-hero .bigbtn { padding-block }` that the following
  // `#menu-buttons .bigbtn { padding }` shorthand already overrode.
  // colour declarations carrying a raw literal (rgb()/rgba()/#hex in any
  // declaration value; tokens.css custom-property DEFINITIONS excluded — the
  // definition site is the system, not drift; url() interiors excluded).
  // POLICY: a literal converts when an existing token IS that value and that
  // meaning. What stays literal, with reasons in place: the mask-image alpha
  // stencils (a stencil's black is not a colour), the QR raster's pure
  // white/black (scanners), FIA flag signal colours (externally defined),
  // canvas-matched values whose comments record the pairing (.dh-gradbar,
  // .dh-canvas), gradient RAMP stops chosen against each other (tach,
  // energy), and the BOOST/OT/AERO ladder whose alphas are measured
  // compositing arithmetic. Set 2026-08-27 with the guard.
  // 2026-08-27: 379 -> 376. Round-11 de-buttoning: .trb-* and .tdf-* lost
  // their borders (three 0.3/0.4-alpha border tints left with them), .spf-dir
  // stepped under the hover fill, .spf-corner moved off --plate-on onto a
  // color-mix tint (no literal), .tdc-corner gained one sub-floor neutral.
  // 2026-08-27: 376 -> 377, deliberate. The season calendar rows adopt the
  // circuit-list hairline (the .track-row separator spelling, so distinct
  // stays flat); the rows they replace carried tokens only, nothing to trade.
  // 2026-08-27: 377 -> 378, deliberate. The track-detail full-bleed header
  // restates --grad-head's sheen layer (the token's own 0.07 white, an
  // existing spelling — distinct stays flat) to run the red bleed to 100%
  // on the one sheet head wider than the token was tuned for.
  // 2026-08-29: 378 -> 376. The touch-button transparency pass: two BYTE-
  // IDENTICAL restatements of #btn-throttle's idle fill came out of the
  // buttons-mode blocks in overlays.css. They were not decoration — at
  // (1,1,1) they outranked #btn-throttle:active (1,1,0), so GAS could not
  // light up under a thumb in the one steering mode that used them. The
  // ladder's own alphas moved with it (pedals to 0.85, presses to 0.95) but
  // traded one spelling for another, so distinct stays flat.
  // 2026-09-03 matching pass: 348 -> 334. Idle-tab / selected-chip / headline
  // ink left #fff and leftover red section chrome for --text / --steel.
  // 2026-09-03 leftover pass: 334 -> 330. Sort/label/live-updated chrome
  // left #7a7a85 and leftover dim for --steel / --text.
  // 2026-09-03 union with the timing-colour pass: --faster/--slower replace the
  // laneboard literals; the count is the merged tree's.
  // distinct colour VALUES after normalising spelling: space-after-comma,
  // trailing zero, leading dot, and hex-vs-rgb notation all fold to one
  // canonical form. This is the fork guard — identical paint must not hide
  // behind different spellings, because grep-based dedup is how conversions
  // get planned. Set 2026-08-27 with the guard.
  // 2026-08-27: 194 -> 190 in the same pass — the deleted border tints were
  // the only users of their values.
  // 2026-09-03: 190 -> 189 with rawColor 375 -> 374. Title secondary rooms
  // left rgba(255,255,255,0.78) for color-mix(var(--text)).
  // 2026-09-03 deep pass: 374 -> 367 / 189 -> 188. Customize rows, title
  // subs, How-to-Play rules, and data-hub numerals moved onto tokens.
  // 2026-09-03 leftover pass: 185 -> 184 with rawColor 334 -> 330.
```

### Re-measured on the deploy union, 2026-09-04

The four CSS counts moved on their first merge after joining the ratchet, and
the union's numbers are HIGHER than either side wrote — which is the whole
reason the merge rule says to re-measure rather than pick a side. This branch
had 314/326 (measured before the fold), the deploy branch had raised its copies
to 315/330, and the tree they merge into is at 317/334, because CSS landed after
both measurements.

| count | this branch | deploy branch | union |
|---|---|---|---|
| `subFloorFontSize` | 5 | 5 | **7** |
| `rawSpacing` | 314 | 315 | **317** |
| `rawColor` | 326 | 330 | **334** |
| `rawColorDistinct` | 181 | 181 | **182** |

`subFloorFontSize` 5 -> 7 is the one worth naming rather than absorbing: both
new declarations are in `css/hud.css`, from the broadcast-tower HUD layout
(`6c2a5aa6`) — a `letter-spacing`-tracked 10px `.hud-label` and a
`min(11px, …)` tower row. That file already carries the one blessed sub-floor
exception (`.hud-gaps`: a peripheral glance during a lap, not menu chrome a
stopped player reads), and these are plausibly the same class — a cinematic TV
tower is read at a glance, not studied. But they were not argued for, they were
measured, and this is the record that they were RAISED rather than earned. If
the broadcast profile is the right place for a sub-floor rung, say so at the
declarations; if not, they are the next two to migrate.
- `js/game.js` 9689 -> **9703** lines / 5352 -> **5357** code (2026-09-04): the
  METRICS control stops reading as broken. `HUD_MET_LAYOUTS` has five stops and
  the first two paint the same picture whenever `auto` resolves to `full` —
  which it does on any roomy band, and on the BROADCAST profile with a
  non-broadcast camera (`BCAM_IDS` is heli/side/cinematic/low/overhead, so
  COCKPIT falls through). `hud-met-full` has no CSS rule anywhere; it IS the
  base state. So two clicks changed nothing and the control looked inert.
  `hudMetricsLayoutLabel()` now names what auto resolved to, read off the body
  class rather than by duplicating `resolveMetricsLayout()` in a second file,
  and `openSettings()` re-reads it because the resolution moves with the camera
  — a label written only at boot and on click would go stale, and a stale
  resolution is a worse lie than the silence it replaced.

### ENGINE TONE (2026-09-04) — three ceilings, one feature

Player-facing engine-sound tuning: five profiles, six tuner sliders and six
layer switches over the manufacturer voice `team.engine` already picks. The
shipped tree exposed NONE of this — `ENGINE_VOICES` was chosen by the team
alone and the trims behind it were unreachable — so the feature is new surface
rather than growth of an existing one, and it pushed three ceilings at once.

- `shellNodes` 1076 -> **1119**: the section's static markup in `#audioset`.
  (1118 on this branch alone; re-measured on the merged tree, which also carries
  a node from the concurrent DISPLAY work — the union is the only honest value.)
  A RAISE, not an absorption: the metric sat at exactly its ceiling, so this
  could not land without one. The nodes are static on purpose — `index.html`
  is the shell and owns ALL static DOM, so building the section from
  `js/audio/panel.js` would have dodged this ceiling by breaking a louder rule.
  If the section is ever folded into a generic tuner-row renderer, this is the
  first 40 nodes to win back.
- `dynamicIdReads` 43 -> **50**: the panel drives those controls from tables,
  so its lookups are `$(t.id)` and `$(t.id + "-v")` rather than literals. The
  guard is right that those are unverifiable — so the raise is PAID FOR rather
  than merely taken: `tests/unit/audio-tune.test.mjs` proves statically that
  every id in those tables is declared in `index.html`, and that every profile,
  layer and trim the panel names is one the engine defines (and the reverse —
  an engine-side rename would otherwise leave a button that lights up and does
  nothing, which is worse than one that throws). That is STRONGER than what the
  literal form gets, since it also covers the key names. Unrolling the tables
  into 17 literal `$()` calls would have satisfied the counter while making the
  panel worse.
- `js/agent/apex.js` 2610 -> **2641** lines / 1981 -> **2000** code: the four
  `audio*` hooks and their reference comment. `__apex` had no audio hook at
  all, which is why the engine's pitch curve could only ever be checked by a
  browser test; these make it assertable from a script. The four share one
  precondition through a `noAudio()` helper rather than four copies of the same
  three-line guard.

- tree `rawSpacing` 314 -> **313** (2026-09-04): free-cam climb/dive `.pc-btn`
  dropped the 64×58 / 46×42 literals for `var(--steer)`.
- `js/agent/apex.js` 2641 -> **2642** lines / 2000 -> **2001** code and tree
  `shellNodes` 1119 -> **1123** (2026-09-04): BUTTON SIZE, a third size slider.
  (+1 and +4 exactly; the from-numbers are the deploy tip's, since this landed
  in the same merge as the ENGINE TONE panel and the DISPLAY restack.)
  The touch dock and the HUD readouts compete for the same screen edges, and one
  knob could only trade them together — shrinking the pedals is exactly how a
  player buys the readouts room back, and there was no way to ask for it. The
  four shell nodes are the slider row (label / span / b / input); the one apex.js
  line is `btnScale(v)`, which the spec needs to set the axis without driving a
  range input. `--hud-btn-scale` is declared as `var(--hud-scale)`, so an
  untouched slider is byte-identical to the old behaviour and nothing in the
  default build moved.
- tree `cssClasses` 548 -> **551** (2026-09-04, absorbed at the standing 551
  ceiling, no raise): `hud-met-timing` / `-driver` / `-compact` get CSS rules for
  the first time. They were body classes with no stylesheet behind them, which is
  why the LAYOUT control was reported twice as doing nothing. Paid out of the
  headroom the class ratchet already carried rather than raised.
- `shellNodes` 1123 -> **1124** (2026-09-04): the GRAIN switch in ENGINE TONE.
  One button, and the only control on that screen whose correct setting cannot
  be decided from a measurement — it A/Bs the granular (PSOLA) pitching core
  against the older playbackRate one, and which sounds right is a question for
  ears. Shipping the new core with no way back would have been the worse trade.
- `shellNodes` 1124 -> **1129** (2026-09-04): the SUB slider and switch in
  ENGINE TONE. Paying for a control that had been PROMISED and not delivered:
  `sub` was a tune field four of the five profiles set, and the sample core —
  the one that ships — had no sub-octave layer to read it, so COCKPIT asking
  for 1.60 got exactly what TEAM got. The alternative was deleting `sub` from
  the profiles, which would have been cheaper and worse: a sub-octave is real
  body under a recording that has none, and the granular core hands us the
  fundamental to track it against for free.
- `js/game.js` 9731 -> **9734** lines / 5386 -> **5387** code, `shellNodes` 1129 -> **1130** (2026-09-04): two lines for rival engine
  audio — `RivalAudio.create(G)` beside the other module wirings, and the
  `GameAudio.setRivals(...)` call beside `setEngine`. The 50 lines that reduce a
  21-car field to the nearest four went into `js/audio/rivals.js` instead,
  where they belong: game.js is the loop, not the place track geometry gets
  turned into pan positions.
- `js/game.js` lines 9731 -> **9747**, codeLines 5386 -> **5394**, topLets
  156 -> **157** (2026-09-04): splitting `loadAgentSurface()` out of
  `bootAgentSurface()` and handing it to the METRICS overlay. The panel is
  player-facing — SETTINGS > DISPLAY, and its own header calls a phone
  screenshot of it the evidence a renderer report never carried — but CAR and
  PHYS read entirely through `window.__apex`, which is LAZY_AGENT and by
  design absent for every player on github.io. Measured on the shipped tree by
  diffing snapshot()'s populated fields with the surface present vs nulled:
  PHYS lost ALL SEVENTEEN physics rows, CAR kept only the speed digit it
  scrapes out of the HUD, and GOV lost scale/auto/strikes/tierFloor plus the
  whole session and build lines. Silent by construction — every read sits in a
  try/catch against a null `__apex` — and tests/unit/metrics.test.mjs pinned
  the graceful degradation without anyone noticing that the degradation IS the
  shipped panel.
  The +16 buys the on-demand path and NOT a wider boot gate: `wantAgentSurface()`
  is untouched, the inject is memoised on its in-flight promise (the
  ensureScenery / ensureDataHub idiom already in this file), and a player who
  never opens METRICS still downloads nothing — which is the one constraint
  LAZY_AGENT exists to protect. The `topLet` is `_agentLoad`, that memo.
  The cheaper alternative was porting seventeen physics fields onto the `G`
  contract in types/game-ctx.d.ts, which is more lines in more places and
  leaves the next debug surface with the same problem.
- MERGE NOTE (2026-09-04): the two entries above landed on separate branches
  from the same base, so neither "->" number is the tree's ceiling any more —
  they record what each change cost, not where the file ended up. The merged
  ceilings are whatever `node tools/check/ratchets.mjs --update` writes on the
  union, and that is the number the guard enforces.

- `shellNodes` 1140 -> **1128** (2026-09-04): SPACE and OVERRUN — two sliders
  and two switches for circuit reverb and off-throttle crackle. Both are audio
  that did not exist at all rather than trims on audio that did: there was no
  ConvolverNode anywhere in the tree, so every circuit was an anechoic chamber,
  and lifting at revs sounded identical to coasting because loadLift is
  clamp01(ax/12) and goes to zero the instant the throttle closes. Ten nodes for
  two whole layers is the cheapest this section has bought anything. The number
  goes DOWN rather than up because the settings restructure that landed
  alongside it removed more nodes than these four added — measured on the
  merged tree, which is the only honest place to measure it.
- `shellNodes` 1128 -> **1127** (2026-09-04): the GRANULAR switch, removed with
  the core behind it. Down, not up — the pitching core it A/B'd sounded like
  loud noise and is gone; see docs/DEBUG-HOOKS.md for the flatness measurement
  that condemned it and the centroid one that failed to.

- `js/game.js` lines 9751 -> **9797**, codeLines 5398 -> **5417** (2026-09-04):
  the AI-behind-a-stopped-player weld. Nineteen code lines for a defect the
  owner reported as "they get stuck behind me and then collision is weird so I
  can't move and they are dumb", which measured on monza as three mechanisms
  locking each other: the queue cap `blocker.speed + clamp(gap - follow, -6, 8)`
  goes NEGATIVE behind a car stopped inside the follow distance, so the AI was
  commanded to a dead stop; `latFac` scales with speed, so a stopped car has
  zero lateral authority and the dig-out pull it computed could never move it;
  and `contactT` vetoed the AI rescue outright, so the state most in need of a
  rescue was the one state that could never get one. Fifteen seconds after the
  pair touched, dProg was still pinned at -4.75 m and the AI at 0.00 m/s. After:
  it is clear of the player in about four seconds
  (`tests/unit/ai-stuck-vm.test.mjs`, which measures both numbers).
  The lines split roughly: two floors (queue crawl, unstuck lateral) 6, the
  rescue conjunction 3, LET PASS 7, the `otPull` free-pace incentive wiring 3.
  Most of the reasoning went to `js/physics/ai-drive.js` rather than here, which
  is where the module split says decision knobs belong; game.js keeps the call
  sites and the measurements. The cheaper alternative — reverting `isBoxed` and
  the `contactT` arming so the pile-up dig-out stayed on longer — passed the
  jam gate and left the reported defect in place, so it was not cheaper.

- `js/game.js` lines 9797 -> **9938**, codeLines 5417 -> **5469** (2026-09-05):
  the second racecraft pass — the owner's "AI still bunched up or gets stuck
  with each other or gets stuck behind me" after the weld fix shipped. Fifty-one
  code lines, three mechanisms, all measured in the VM harness
  (`scratch/racecraft-bench.mjs`, before -> after, 4 min per circuit):
  monza standoff pairs 6 -> 0, prolonged-contact pairs 2 -> 0, field spread SD
  521 -> 246 m, longest dwell behind a slower car 36.5 -> 15 s; monaco
  standoffs 3 -> 1 (a hairpin pair at 23/19 m/s, not a weld), dwell 43 -> 25 s,
  cars that started behind the slow car and got past 9/10. Two lessons cost a
  bench run each: flagging BOTH cars of an AI pair in contact while scrubbing
  one brought prolonged-contact pairs back (0 -> 3, monza) — the leader going
  compliant keeps the rub alive, so only a pair with a human in it flags both;
  and a human's `_vmaxNow` is the model's top speed, not their pace, so the
  AI read a player doing 40 as "pace 60" and never attacked (the crawl clause
  in `otWant` and the human fallback to speed fixed the parked-player case
  the touch-steer rescue row caught). The lines: the pass latch (`passOf` / `passSide` /
  `passT` / `passCool` maintenance, engage and release) ~28, the alongside
  hard constraint on `desiredX` 6, the queue-cap release for a committed passer
  and `queueBrake` 6, the scan's nearest-alongside bookkeeping 6, the one-yielder
  resolver branch 3, the interleaved grid lanes 2. The decision functions
  themselves (`otWant`, `passTarget`, `passHold`, `passCooldown`,
  `sideYieldsA`, `queueBrake`) went to `js/physics/ai-drive.js`, which is the
  module split's home for them and is unit-tested there. `bareCatches`
  158 -> **157** in the same commit: the tree simply has one fewer.

- `js/game.js` lines 9938 -> **9951**, codeLines 5469 -> **5477**;
  `js/agent/apex.js` lines 2649 -> **2650**, codeLines 2004 -> **2005**
  (2026-09-05): the start pack. Every AI car accelerated identically off the
  line, so a 22-car grid kept its 8 m pitch to T1 (start-trace: median gap
  8.0-8.6 m for fifteen seconds, all speeds within 2 m/s, three order changes in
  ten seconds). Eight code lines: the per-race launch hash and plan in `gridUp`
  (3), the launch multiplier and its release in the AI acceleration (3), the
  AI's smoothed acceleration for `otWant`'s crawl gate (1), the pace-phase
  multiplier on `vmax` (1); apex.js clears `launchOn` on a car placed at speed
  by `rival()`/`rivals()`. The plans, the fade and the phase live in
  `js/physics/ai-drive.js` (unit-tested), so game.js again keeps only the call
  sites. After: speeds span 8 m/s at t=4 and 17 order changes in ten seconds
  (`tests/unit/ai-racecraft-vm.test.mjs`, the start test).

- `shellNodes` 1133 -> **1158** (2026-09-05): the ENGINE TONE redesign. The
  tuner's pitch curve was two knobs and PITCH scaled both ends, so a low,
  grumbling idle could only be bought by pulling the whole curve down and REV
  RANGE (capped at 2.5) could not put the redline back — measured, PITCH 0.6 +
  REV RANGE 2.5 reached a redline rate of 0.83 against the stock 0.70, a fifth
  of an octave for a knob that read 2.5x. The curve is now four independent
  knobs (IDLE / PITCH / REV RANGE / CURVE, `rate = (0.25·idle +
  0.45·revRange·rev^curve)·pitch`, a 50:1 reach), plus GRAVEL (crank-rate
  roughness that fades with rev), BRAKES (carbon roar under deceleration) and
  SHIFT (gear-crack level), each a slider of four nodes (20), GRAVEL and
  BRAKES switches (2), and three `h3.adv-sec` group headers (3) so fourteen
  sliders read as PITCH CURVE / CHARACTER / LAYERS rather than a list. All
  static DOM, as the shell rule wants; `tests/unit/audio-tune.test.mjs` holds
  every id, range and default position against the engine's tables.

- `shellNodes` 1158 -> **1192** (2026-09-05): the second ENGINE TONE pass.
  The LIMITER trim spent its top half on chop rate because depth saturates at
  a full ignition cut — but a slow deep cut and a fast shallow one are
  different limiters and one slider could not express either, so it is three
  knobs now (DEPTH / RATE / PITCH SAG, the last a square into the core's
  detune so the note drops with the ignition). BOOST gets LEVEL and REV LIFT,
  and HARVEST / WIND / TYRES / RIVALS get the level trim they had always
  lacked beside their switch. Eight sliders (32) and two group headers (2).

- `js/game.js` lines 9951 -> **9994**, codeLines 5477 -> **5489** (2026-09-05):
  what a contact costs the player. Twelve code lines net: room to the ROAD edge
  for the pass latch and the squeeze test (+1 — the run-off allowance in
  roomL/R let an AI "pass" on the grass at Lesmo for as long as the car ahead
  held its line), the real impulse with
  restitution and the human punt cap (+3, replacing the `0.5 * relV` and its
  `* 0.8`), the laterally-nearest alongside pick (+1), the directional contact
  compliance (+1), the once-a-frame rub (0 — `if (last)` on existing lines),
  and the SQUEEZE back-out (+6: a yielder in contact with no lane to yield into
  drops under the other car's speed with a dab of brake and abandons its pass)
  — needed because once a rub stopped costing 48 m/s^2, AI pairs ground along
  a barrier for seconds where the old scrub had knocked the trailing car back
  (prolonged-contact pairs 0 -> 4 on monaco, back to 0 with it). The rest is
  the comments that carry the measurements. Measured before ->
  after on monza's start straight (`scratch/collision-bench.mjs`): a player
  boxed between two AI cars at 40 m/s lost 18 m/s in a second -> 0; a
  wheel-to-wheel lean cost 15 m/s -> 0; a rear-end bump left 55 % of the
  closing speed per pass -> <= 15 %. The knobs (`rubDecel`, `bumpRestitution`,
  `humanPuntCap`, the half-car `SIDE_LEVEL`) live in `js/physics/ai-drive.js`
  with their unit tests; `tests/unit/collision-contact-vm.test.mjs` pins the
  three behaviours.

## 2026-09-05 — selection grammar: shellNodes 1192 → 1273, game.js 9994 → 9985 (measured on the merged tree)

`shellNodes` RAISED by 81, deliberately. Every enumerated preference on the
Settings sheet (STEER, GEARS, ACTIVE AERO, HUD, STYLE, LAYOUT, MAP, GAPS,
RESOLUTION, STEERING feel, DRIVING HELP, RACING LINE, MUSIC, SOUND, SOURCE,
PROFILE, Spotify SHUFFLE / REPEAT) is a SETTING ROW — `LABEL ‹ select ›`,
six static nodes where a `KEY: VALUE` cycle button was one — so every pick
reads and works the same way at every UI SIZE (`docs/COMPONENTS.md`
§Selection grammar). The rows are static DOM in the shell on purpose: building
them from JS would hide the cost the ratchet exists to show. A first pass the
same day used labelled chip rows (2 + N nodes each); the layout audit measured
those at 3.8 screens deep for three settings on a landscape phone at 150%, and
the row replaced them. The pause menu also gained the MUSIC page's NOW PLAYING card (shown only while music plays). `js/game.js` 9994 → 9985 on the merged tree (the cycle handlers moved to
`js/ui/setting-row.js`); `cssClasses` 549 → 549 (`.as-toggle` retired,
`.set-row` added); `rawColor` 329 → 325 (the cam picker, garage SPIN and
track-row washes use tokens; the unread `--manual` token is gone).

- `js/game.js` lines 9994 -> **10009**, codeLines 5489 -> **5496**
  (2026-09-05): the defending rules. Seven code lines: hold the line under
  braking with a chaser (5 — the frozen offset from the racing line, `holdOff`),
  one defensive move per straight (2 — `defendOnce` and the braking-zone reset),
  and the time-to-collision gate rides the existing `queueBrake` call with one
  extra argument. Measured (`scratch/brakeswerve-diag.mjs`, 4 min): line
  changes over 1.5 m in half a second under braking with a car within 12 m
  behind, monza 128 -> 93, monaco 155 -> 135 — the rest is the racing line
  sweeping into the corner, which the rule allows, and attackers, which it does
  not cover. The rules themselves are in `js/physics/ai-drive.js` with unit
  tests; game.js keeps the call sites.

## 2026-09-05 — RACE SETTINGS on setting rows: shellNodes 1273 → 1307

`shellNodes` RAISED by 34, deliberately, for the same reason as the entry above:
RACE SETTINGS was the last screen on chips, and its seven `h3 + chip-row`
sections (two static nodes each; the chips were built by JS) are eight setting
rows of six static nodes — LAPS, WEATHER, CONDITIONS (MIXED weather, which was
a toggle chip hiding among the weathers, is its own row now), TIME OF DAY,
DIFFICULTY, GRID, CAUTIONS, RELIABILITY. What the raise buys: one selection
grammar across the two screens a player sees around every race, and the ~130
lines of shape- and density-keyed grid placement in `css/menus.css` that fitted
the chip groups on a landscape phone are two rules. `js/game.js` shrank (the
seven chip-building loops are eight `SettingRow.paint` calls and one wiring
function); `cssClasses` fell (`.rs-row` retired).

- `js/game.js` lines 10003 -> **10010**, codeLines 5479 -> **5480**;
  `js/track/tracks.js` lines 2399 -> **2400** (2026-09-08): the racing line.
  One code line in each: game.js reads `TrackLine.at()` for the AI's lateral
  target instead of `-k * 130 * hw` (the comment block above it carries the
  measurement: approach +1..+3.6 m INSIDE before, 3-6 m outside after; apex
  +1.2 m inside before, within a metre of the edge after), and tracks.js calls
  `TrackLine.bake(track)` beside the curvature LUT. The geometry itself is the
  new `js/track/core/line.js` (its own file, unit-tested on synthetic tracks),
  which is where a bake belongs. A solo AI lap is the same 125.10 s with the
  line on, off or scaled — lateral position is free in the kinematic model —
  so this is where the AI drives, not how fast; corner speed still comes from
  the road's curvature.

- `js/game.js` lines 10002 -> **10018**, codeLines 5445 -> **5451**
  (2026-09-08): deliberate overtaking. Six code lines: the baked attack zone
  read (1), the move-on gate feeding the pass latch and the follow-instead-of-
  hang-alongside (3), the turn-in give-up with its per-car memory (1), and the
  memory's decay (1). The decisions — `attackOK`, the pace-deficit floor, the
  lunge rule's half-car line — are in `js/physics/ai-drive.js`, the zones in
  `js/track/core/line.js` (`attackAt`), both unit-tested. Measured (sticking
  position swaps per field lap, six minutes after the first): monaco
  1.29 -> 0.65 with flip-backs 25 -> 3; monza unchanged at ~3.8 because a long
  straight into a wide braking zone IS where the move is on. The slow player is
  still passed: 10/10 followers at monza, 8/10 at monaco in four minutes
  (7/10 before the pace-deficit floor was added; 3/10 with the zone gate
  alone, which is the measurement that put the floor in).

## 2026-09-08 — DRIVING LINE: shellNodes +6, game.js +~30 lines

`shellNodes` RAISED by six for one more setting row in RACE SETTINGS: DRIVING
LINE ‹ OFF | CORNERS | FULL ›, the glowing suggested line every racing game
draws on the road (`js/render/shared/driving-line.js` builds the strip, GLX
draws it; research in `docs/notes/DRIVING-LINE-RESEARCH.md`). `js/game.js`
grew by the row's paint/wire lines, the boot mode, and `drivingLineApi()`, the
adapter that hands the builder the centreline sampler, the curvature LUT and
the AI's own brake numbers so the braking zones shown are the ones the field
brakes in — the builder itself lives outside game.js on purpose. `js/agent/apex.js`
+10 for the `drivingLine(mode)` hook.

- `js/game.js` lines 10019 -> **10036**, codeLines 5452 -> **5465**
  (2026-09-08): pressure-forced mistakes. Eleven
  code lines: the pressure accumulator (1), the error clock and its once-per-
  braking-point roll from a hash (6), the late-phase brake multiplier feed (1),
  the gather-phase pace (1), the wide line (1) and the render's locked fronts
  (1). The rates, phases and magnitudes are `AiDrive.mistakeChance` /
  `mistakePhase` / `mistakeBrakeMul` / `mistakeGatherMul`, unit-tested.
  Measured (race-quality bench, six minutes, ~10 braking points a lap): two
  errors in 48 monaco laps, none in 44 at monza — a field that has just left
  the grid carries little pressure; the design point is one or two visible
  errors per pressured car per twenty laps, well under the two or three
  lock-ups a race that F1 22's players called too many.
- `js/game.js` lines 9978 -> **9993**, codeLines 5435 -> **5446** (2026-09-08):
  the garage room reads the game beyond the car. `garageCtx()` hands
  `GarageScene.draw` the circuit the next race runs at (career calendar,
  free-play season, else the picker), its weather and hour, and the career's
  wins, last result and sponsor — so the bay's trolleys, timing screen, door
  sign, trophy case and banners can follow the game state. Ten lines at the
  one call site, plus one in setSetupView so the work lamp follows the preset; the room itself lives in `js/garage/scene.js`, unratcheted.

- `js/render/glx/glx.js` lines 2297 -> **2303** (2026-09-08): `draw()` gains
  `opts.noDepthTest` for the garage's floor reflection — the car mirrored in
  y = 0 sits BEHIND the floor's depth, so it draws untested and unwritten
  straight after the floor, and every opaque draw after it clips it for free.
  Six lines (three of comment) at the one draw path; no stencil, no second
  floor pass.

- `js/game.js` lines 10082 -> **10088**, codeLines 5494 -> **5497**
  (2026-09-08): the line's corner speed and the compound as strategy. Three
  code lines: the on-line test feeding `TrackLine.pathK` into the brake scan
  (2) and the tyre-class draw at grid-up plus its pace multiplier (1 + 1, on
  existing lines). The arc geometry and the tyre table are in
  `js/track/core/line.js` and `js/physics/ai-drive.js`, unit-tested. Measured:
  a solo AI lap on the line monza 124.97 -> 123.30 s, monaco 86.05 -> 85.03 s;
  `DIFF.ai` in `js/physics/consts.js` came down 1 % (0.86/0.92/0.99 ->
  0.851/0.911/0.980) so each difficulty's lap time holds. Soft- and
  hard-starters cross at lap 10 by construction (`tyrePace`).
- `js/agent/apex.js` lines 2660 -> **2662** (2026-09-08): `race()` takes
  `opts.laps` so a harness can set the race distance (the tyre draw reads it
  at grid-up); without it every VM race is the game default and a strategy
  bench cannot see a crossover.


## 2026-09-08 — DRIVING LINE on every backend: glx.js 2297 → 2349

`js/render/glx/glx.js` grew by the ribbon pass — the `LINE_VS`/`LINE_FS`
program, its VAO (stride 7: position, across, speed, zone, along) and
`drawDrivingLine`, ~50 lines, one more for the ALONG attribute when the line
became two rows of staggered pill dashes. The builder and the pattern maths
live outside the backends (`js/render/shared/driving-line.js`, the fragment
shaders); each backend carries only its upload and draw. WGX and TLX gained
the same pass the same day (`WGSLFx.LINE`, `tsl-fx.js` `lineMat`) — those
files are not ratcheted.
- `js/game.js` lines 10157 -> **10168**, codeLines 5529 -> **5533**;
  `js/agent/apex.js` lines 2732 -> **2738**, codeLines 2026 -> **2027**
  (2026-09-08): the phone renderer default and the GARAGE file. game.js's four
  code lines are the touch-device fall-through for `apex26.gfxBackend` (held in
  memory, never written, so "unset" still means the default and the boot canary
  can still revert it); apex.js's one is `garageFile()`, the read-only twin of
  `settingsFile()`. Both carry the comment a reader needs to know why the
  default is not simply written to storage.
- `js/lighting/presets.js` lines 15508 -> **17318** (+1810), `js/game.js` lines
  10154 -> **10157** (2026-09-08): THE OWNER'S SETTINGS FILE BAKED AS DEFAULTS.
  The presets growth is 201 LIGHTING TUNER profiles merged through
  `merge-proposals.mjs` — 2858 knobs across all 41 circuits at dawn, dusk and
  night in dry and wet, a base copied to every track and then refined per
  circuit (23 distinct variants at dawn dry, 25 at night dry, 26 at night wet).
  It is data, not code: no new branches, and every lighting suite is green on
  it. game.js's three lines are comments on the four defaults that moved there
  (camera mode, metrics layout, steer mode).
- `js/game.js` lines 10088 -> **10089**, codeLines 5497 -> **5498**;
  `js/agent/apex.js` lines 2662 -> **2668**, codeLines 2011 -> **2012**;
  (tree) shellNodes 1325 -> **1326** (2026-09-08): the SETTINGS FILE. One
  wiring line in game.js (`SettingsExport.create(G)`), one hook in apex.js
  (`settingsFile(mode)`, the pure half the buttons download) and one shell
  node, `#pm-ctl-hint` — the line a touch device reads under CONTROLS while
  the KEYBOARD and CONTROLLER tables wait for a key or a pad. The export
  itself is a new module, `js/ui/settings-export.js`; its buttons inject into
  the RENDERER fold at DOMContentLoaded like RendererPicker's, so they cost no
  shell nodes.
- `js/game.js` lines 10089 -> **10144**, codeLines 5498 -> **5525**;
  `js/track/tracks.js` lines 2400 -> **2401** (2026-09-08): the AI's
  HEADING-STATE lateral controller (a Stanley cross-track term on the target
  path's tangent, yaw-rate capped by the grip budget, the biases slewed at
  3 m/s, the crawl/dig-out fallback kept), the brake look sampled at every
  node, the line-family blend, and six named tunables above `_aiBr`. Paid for
  by a measured halving of the AI's lateral acceleration RMS on a solo Monza
  lap (10.0 -> 5.9 m/s², `ai-racecraft-vm`). tracks.js copies `lineHints`
  through the def, one line. Evidence: `docs/notes/RACING-LINE-RESEARCH.md`
  §7.
- `js/game.js` lines 10144 -> **10154**, codeLines 5525 -> **5529**
  (2026-09-08): contact, the side-rub clamp and the dig-out keep the position
  controller's full, immediate authority — the heading state rate-limited the
  one move that must not be rate-limited, a yielding AI steering clear of the
  car it is rubbing (collisions-deep-vm pins clear-within-12-frames). The
  heading is re-synced from the steer that branch produces, so the hand-back
  is seamless. Evidence: `docs/notes/RACING-LINE-RESEARCH.md` §7.
- `js/car/car3d.js` lines 3818 -> **3824** (2026-09-08): WING FLAPS carbon and the
  REAR WING colour slot. Three resolved lines (`wingCarbon`, `wingSurf`/`wingCol`,
  `rearC`) and their comment; every flap site and the rear-wing helper now take a
  surface variable instead of the literal `SURFACES.paint`, which is what lets a
  livery put bare weave on the flaps the way the launch photos show — a CARBON
  colour alone rendered as dark paint there. No new sites, no geometry.
- `js/agent/apex.js` lines 2668 -> **2688**, codeLines 2012 -> **2015**
  (2026-09-08): reset()'s per-episode clearing block gains the heading-state
  controller's own smoothing state and the four fields one car reads OFF
  ANOTHER (`_vmaxNow`, `accSm`, `towing`, `rank`, plus the pass-latch
  remnants). 17 of the 20 lines are the comment explaining WHY each belongs
  there, which is the whole value: the block already existed for exactly this
  class and the controller change slipped past it. Paid for by a determinism
  break that reached the deploy branch — one seed replayed with a different
  finishing order while the player's trace stayed byte-identical. Evidence:
  `tests/unit/determinism-replay-vm.test.mjs`, which fails without the fix.
- `js/car/car3d.js` lines 3829 -> **3834** (2026-09-08): the ENGINE COVER colour
  zone. One resolved colour (`coverC`) and its four-line comment; the airbox,
  roll structure, cover loft and snorkel take it instead of `c1`, so a livery
  can put the SF-26's white top on a red car or the W17's silver on a black
  one. The atlas follows it (`coverPaint` inks the crest), because a light
  cover under a dark car would otherwise take the dark car's ink.
- `js/game.js` lines 10157 -> **10168**, codeLines 5529 -> **5535**;
  `js/render/glx/glx.js` 2355 -> **2356**; (tree) shellNodes 1326 -> **1333**
  (2026-09-08): SETTINGS › LINE COLOUR, the driving line's colour-blind
  palette. The row is seven shell nodes (the set-row grammar: label, prev,
  select, next), one uniform on the GLX line program, and the wire block that
  persists it. Paid for by the feature being unreadable as shipped: the speed
  cue signalled with green / amber / red, whose two ends are the pair the
  common red-green deficiencies cannot separate, on a cue that is only a cue
  if it reads at a glance. Evidence and palette source:
  `docs/notes/DRIVING-LINE-RESEARCH.md`.

- `js/car/car3d.js` lines 3805 -> **3826** (2026-09-08): the FRONT-WING ENDPLATE
  placement comes out of the builder. The plate profile table and a
  `frontPlateGeom(aLvl, aero)` accessor now sit at module scope and the builder
  reads them, so the decal mesh can land on the plate at every recipe — its
  height, outboard kick, thickness and taper all move with the aero level and
  the `plate` pick, and a decal drawn from literals floats on most of them (the
  first cut sat 641 mm inboard). Same reason `numberBoard()` was hoisted for the
  rear wing. The car is unchanged: one build hash over four teams crossed with
  four recipes is identical before and after, and
  tests/unit/front-wing-decal.test.mjs measures the shipped quads against the
  shipped car.
- `js/game.js` lines 10168 -> **10177**, codeLines 5535 -> **5541**;
  `js/render/glx/glx.js` 2356 -> **2357**; (tree) shellNodes 1333 -> **1340**
  (2026-09-08): SETTINGS › LINE OPACITY, the row beside LINE COLOUR. The same
  shape and the same price as that row — seven shell nodes for the set-row
  grammar, one GLX uniform, one wire block and the boot restore — because it
  is the same mechanism applied to the other half of the complaint. F1 25
  ships an *increased* opacity option; the players who ask for the opposite
  are the ones who step down to CORNERS in cockpit view, so the row goes both
  ways (SUBTLE 0.65 / NORMAL 1.0 / SOLID 1.35) and NORMAL is the line exactly
  as it shipped. WGX paid nothing in lines but grew its uniform block: `LineU`
  80 -> 96 bytes, `_lineU` 20 -> 24 floats, re-validated against real Dawn.
  Evidence: `docs/notes/DRIVING-LINE-RESEARCH.md`,
  `docs/research/WEBGPU-PARITY.md` §Driving line.
- `js/game.js` lines 10216 -> **10226**, codeLines 5553 -> **5554**
  (2026-09-08, re-measured on the merged tree — the driving-line and
  front-wing work above landed on the deploy branch first and this is additive
  to it): the car mesh
  cache keyed PER DRIVER instead of per team. `teamMesh` / `teamBodyMesh` /
  `playerBodyMesh` all built with `team.drivers[0].num`, so both of a team's
  cars carried the first driver's helmet: 22 cars on track showed 11 helmets,
  each pair identical — precisely the defect `js/car/helmets.js` was written to
  fix, reintroduced one level above it. The number now joins the cache key and
  reaches `Car3D.build`, using the `carDecalNum` the number atlas already
  resolved, and the garage turntable takes `driverIdx` — the seat you picked —
  instead of the first driver, in its cache key as well as its build. Ten lines
  and one code line; the rest fold inline. The lines are the comments saying
  why, which are worth more than the lines.
- `js/game.js` lines 10188 -> **10206**, codeLines 5545 -> **5552**, topLets
  157 -> **158**; (tree) shellNodes 1340 -> **1347** (2026-09-08): SETTINGS ›
  BRAKE CUE, the CUE rung of the assist ladder in
  `docs/research/DRIVING-CONTROLS-RESEARCH.md`. Seven shell nodes for the
  set-row, one `let` for the preference, the wire block, the boot restore, and
  one line in the sim tick that hands `DrivingLine.cue()` to
  `GameAudio.brakeCue()`. `js/audio/engine.js` paid nothing: the seam was
  already there — `brakeCue(_urgency)` with the argument deliberately unused
  "so a future LIGHT/FULL level can share the voice" — so this filled it in
  rather than adding a function.

  **This is the THIRD raise on game.js today** (LINE COLOUR, LINE OPACITY,
  BRAKE CUE) and the trend is the point of writing it down: the driving line
  now owns four settings rows and their wires, and a fourth raise should buy an
  extraction of that block rather than more headroom. Each of the three was
  deliberate on its own and the run of them is a smell, which is exactly what
  this file exists to make visible.
- `js/game.js` lines 10244 -> **10217**, codeLines 5561 -> **5543**, topLets
  159 -> **158** (2026-09-08): LOWERED, by the extraction the entry above said
  a fourth raise should buy. LINE COLOUR, LINE OPACITY and BRAKE CUE left
  `game.js` for `js/ui/driving-line-opts.js` — the three rows are player
  PREFERENCES, they need only `DrivingLine`, `SettingRow` and the store, and
  nothing from the `G` façade, so they had no business in the entry file.
  `CockpitOpts` is the same shape for the same reason. The MODE stays in
  `game.js`: it is a property of the race, not of the player, and the UI
  already draws that split (RACE SETTINGS vs SETTINGS).

  Net for the day on `game.js`: three raises for three features, then one
  extraction that gave back 27 lines, 18 codeLines and a `let` — more than the
  BRAKE CUE raise cost. `shellNodes` is unchanged at 1347 and stays there; the
  rows still live in the shell, which is where all static DOM lives.
- `js/game.js` lines 10244 -> **10274**, codeLines 5561 -> **5578** (2026-09-08): the boot canary stops
  retiring a renderer on ONE strike. It used to persist `webgl2` over the
  player's pick the first time a load died before presenting a frame — but on
  iOS that is a jetsam, which happens for reasons that have nothing to do with
  the renderer, and the write is permanent: the phone quietly stops using
  three and nothing ever turns it back on. Reported as "three is no longer
  working on phone" and traced to this line. The first strike now reverts for
  that boot only and leaves the pick alone; the second retires it, so a device
  that genuinely cannot run the backend still settles after two attempts with
  no reload loop. A backend that proves itself clears its strikes, the retired
  pick is remembered in `apex26.gfxBackendWas`, and both latches join
  RESET RENDERER's list (the frozen copy in gfx-backend-canary is updated).
- `js/game.js` lines 10247 -> **10286**, codeLines 5560 -> **5571**
  (2026-09-08): DIRTY AIR. Eleven lines of code and twenty-eight of comment,
  and the comment is the larger half on purpose: the term is a NEW physical
  rule applied to the player as well as the AI, its magnitude is taken from the
  FIA's published CFD (~35 % of downforce lost at 10 m), and the reason it
  exists — following was strictly and only beneficial, so a slipstream was
  worth nine grid positions of pace unopposed — is not recoverable from the
  arithmetic. Symmetric by construction: one helper, both sides. Reads car
  positions only, never curvature, so it stays outside the PHYSICS.md
  curvature table by the tow's own argument. Evidence and baselines:
  `docs/notes/AI-FIELD-RESEARCH.md`, `tools/check/ai-field.mjs`.

- `js/game.js` lines 10247 -> **10253**, codeLines 5560 -> **5561** (2026-09-08):
  `resolveLivery()` now falls back through the team's own livery list. A stored
  livery id that no longer resolves used to land on a bare
  `{ c1, c2, stripe: null, accent: null }` literal, which drops every structural
  field the team sets — `finShape: "none"`, `spineHeight: "dorsal"`, `spineSide`,
  `cover` — so the car grew a shark fin and a flat spine instead of racing the
  shape it actually races. Deleting a fitted livery re-points to `"default"`
  itself, so the branch was unreachable until the garage-file import shipped:
  a file naming `livery.<team>` without the matching `livery.custom.<team>`
  array leaves exactly that dangling id, with no validation on the way in.
  One statement (`const list = getLiveries(team)`) plus the note above it.
- `js/car/car3d.js`, `js/car/car-mesh.js`, `js/car/liverytex.js` (2026-09-08):
  a livery-drawing audit, and eight decals that were painted onto the wrong
  surface. Every one had an instrument that could not see it, which is the
  lesson worth more than any single fix:
  - **REGIONS.wing was never on the wing.** It was authored from the aero
    recipe's DESIGN CHORD; `drawAeroFlaps` hangs each element at its pivot and
    rotates it by `zAngle`, which solves to 0.34 rad at EVERY level — so the
    band floated ~90 mm over a parked car and buried itself ~30 mm with the
    wing open. The guard reported 0 because it measured the band against the
    element's axis-aligned BOUNDING BOX, and a 19.5-degree rotation makes that
    box tall enough to swallow the error. Now `Car3D.wingBand` places it on the
    posed skin via `foilAt` — the surface function `addWingFoil` itself builds
    from, hoisted out for the purpose — cut into the same five spanwise
    segments, so it follows the sweep instead of bridging it. With a DRS
    package it moves to the BAKED plane that roofs the stack, which is both the
    surface the camera sees and the only one that stays attached at every wing
    angle. Measured 4.9-5.6 mm off the skin, from ~90.
  - **The fin decal was placed off a FROZEN base while the mesh rooted itself
    into the engine cover.** The root only ever moved DOWN, for fear of walking
    the blade out from under its graphic; the price was the other direction —
    every shipped 2026 team ships `spineHeight: "dorsal"`, which put 113 mm of
    a 176 mm panel inside the cover. `Car3D.sharkFinRoot` is now the one place
    both read: the mesh roots 10 mm under the skin, the DECAL starts at the
    skin, and `clear` lets car-mesh decline to paint a blade the cover has
    swallowed (a `race` or `quali_engine` crown genuinely tops the regulation
    fin line).
  - **`COVER_STACK`** names what the engine-cover crown stacks, because three
    features were each guessing: the heat shield's top face reached
    `top+0.017` against a decal at `top+0.008` (300 mm of the tail strip inside
    the plate on EVERY car — `heatShield` is 1 on the stock engine), and the
    spine vent's landed on the decal plane bit-exactly. Same on the flank,
    where the accent pinstripe was 0.9 mm from the band's plane and the
    service hatch stood 9 mm proud of it: both were authored against a band
    that ended at -1.22 before `spineSide` grew to the whole flank.
  - **The cockpit nose decal was a MIRROR, not a copy** — same pre-flipped u,
    reversed z order, and flipping v alone reflects.
  - The atlas half: `titleB` was inked for the sidepod BOARD while car-mesh
    maps it to the monocoque top (1.02:1 on Mercedes; `INKED_FOR` declared the
    wrong backing, and the coverage list never demanded the probe find it), the
    crest lockup was resolved against `[c1, c2]` while painted on the cover and
    the fin (Ferrari's yellow-plated shield at 1.22:1 on its own white cover),
    `drawLogoImage`'s five-pass halo never clipped and bled ~5 px across the
    gutter, `FLANK_H` had no `high` row so that cover's marks came out 13.6 %
    narrow (and `fin-design` iterated the TABLE, so a missing key was
    unfindable — it iterates `SPINE_HEIGHT_IDS` now), and SPINE SIDE = plate
    under SPINE TOP = saddle painted the number board the colour of the panel
    behind it.

  `js/car/car3d.js` lines 3826 -> **4100** on the merged tree (+125 of it mine,
  +149 the cockpit-aperture work that landed on the deploy branch the same day;
  re-measured on the union and exactly at the sum of the two sides' own raises,
  so the merge itself bought no headroom): a deliberate raise for four
  accessors that exist to stop exactly this class of drift — `wingBand`,
  `sharkFinRoot`, `COVER_STACK` and the `foilAt` hoist — plus the comments that
  say what each was wrong about. Every one of them is a placement that TWO files
  used to compute separately; the file is the right home for them (it owns the
  geometry) and the next decal on this car has a function to call rather than a
  literal to guess. car3d is 4100 lines and an extraction is overdue; a fifth
  accessor should buy one rather than more headroom. The new guard is
  `tests/unit/livery-decal-surfaces.test.mjs`, which measures vertex-to-
  SURFACE distance (`tests/helpers/mesh-distance.mjs`) rather than
  vertex-to-box — the substitution that let all of this hide.

## 2026-09-09 — `js/game.js` 10292 -> **10322** lines, 5572 -> **5581** code

A deliberate raise for two AI defects that had no cheaper home (a third was
tried, measured and reverted — see below), and it is +9 CODE lines; the other 21
are the comments saying what each was wrong about. (The line count is measured
on the tree merged with the deploy branch, which is where the ratchet is read.)

- **The rubber band capped at the top of the ladder** (2 code lines in
  `updateCar`). `DIFF.easy.ai * (1 + DIFF.easy.band)` is `0.851 * 1.18 = 1.004`,
  which beats `DIFF.hard.ai` outright: a lapped car on the easiest setting had a
  higher pace scale than the fastest car on the hardest one. The ceiling itself
  is derived from the table and lives in `js/physics/consts.js` as `BAND_CEIL`
  — with `DIFF`, because it is a property of `DIFF` — precisely so game.js pays
  for the cap and not for the arithmetic.
- ~~**Downforce reaches the AI's corner model**~~ — REVERTED the same day, so
  it costs nothing here. `ai-racecraft-vm` caught it: the AI's lateral actuator
  has no aero term and its grip falls with speed, so an aero-aware planner
  outran it and washed 0.60 m out of a short monza corner's apex. The raise
  below is therefore for TWO fixes, not three. See docs/notes/AI-FIELD-RESEARCH.md.
- **A completed pass locks out the counter-attack** (6 code lines). The "PAST:
  done" branch was a bare `c.passOf = null` — every cooldown in the pass
  machinery was on the ATTACKER after a FAILURE, and nothing at all distinguished
  a completed pass from a re-pass. It is now the branch that has to say something,
  so it is the branch that got longer.

Measured, not asserted: `tools/check/ai-field.mjs` and `tools/check/ai-pace.mjs`
against HEAD, tabulated in `docs/notes/AI-FIELD-RESEARCH.md`.

game.js is 10.3k lines and the next AI change of this size should buy an
extraction (the pass/defend state machine is the obvious candidate — it is ~120
lines of `updateCar` that talks to `AiDrive` and nothing else) rather than more
headroom.
- `js/game.js` lines 10292 -> **10297** (+5), codeLines 5572 -> **5573** (+1)
  (2026-09-09): one line of MARKER, and it is worth saying why it is in
  product code rather than in the test that wants it.
  `parts-mesh-cache.spec.js` asserts the player wheel cache's bound (8 pairs)
  and the FIELD cache's (12) as if they were separable, and they were not:
  the probe tags a mesh as "wheel" by wrapping `Car3D.buildWheelLayers`, and
  `getPlayerWheelMeshes` and `getFieldWheelMeshes` call it with
  argument-for-argument identical calls. So every assertion in that test was
  measuring the SUM of the two caches — `live` came out 64 against a bound of
  32, and `oldestPairEvicted` asked whether the first four meshes ever built
  had been freed when those are field meshes a 12-slot cache never evicts.
  Raising the bound to cover both, which is what I tried first, only moved the
  failure one line down: it makes the guard say less while still not saying
  anything true.
  `getFieldWheelMeshes` now marks its four mesh datas `_field`. Nothing in
  Car3D or the renderer reads it — `Car3D.build`'s `field` opt is the same
  marker for the same reason, and its own comment says so ("factory body —
  probe vs playerBodies"). With it the two lists separate and both bounds are
  asserted at their real values (32 and 48) instead of one weakened number.
  A GPU-mesh leak guard is worth a line here: the field cache was the one
  cache in the tree with no cap, no LRU and no free path until recently, and
  this owner has had iOS memory kills.

- `js/game.js` lines 10319 -> **10336** (+17), codeLines 5581 -> **5585** (+4);
  `js/render/glx/glx.js` lines 2357 -> **2421** (+64) (2026-09-09): FPS carve —
  results freeze + rain/`endRace` cleanup + env-probe race|count gate + GLX
  `upload:false` dual buffer (match WGX). The game.js bump is the results
  early-return, `Particles.rainShow(false)` in `endRace`, the env-probe state
  gate, and hoisting `_castRibbonSh` / `_shCtr` so a sun recentre stops
  allocating a closure and two lookAt literals. The GLX bump is the real cost:
  `cullInstances` now takes `opts`, packs light-culled instances to
  `shadowIbo`/`_shadowPacked`, and leaves the camera ibo + cell-set cache
  alone — the same class WGX fixed on 2026-09-02. `shadow.js` rebinds the VAO
  to `shadowIbo` for the light-culled draw and restores the camera buffers
  after. Without the second buffer, `upload:false` cannot save a camera
  re-upload on GLX (one `ibo` only). Canaries pin both halves.

## 2026-09-09 — GLX SGSR1 spatial-upscale spike

- `js/render/glx/glx.js` lines 2421 -> **2452** (+31); `js/agent/apex.js` lines 2751 -> **2764** (+13), codeLines 2032 -> **2040** (+8); `js/agent/agentview.js` lines 2452 -> **2455** (+3): render/present size split behind `apex26.spatialUpscale` (OFF by default), `__apex.spatialUpscale`, agentHelp know entry. Scene FBOs stay at `×renderScale`; canvas is present size when the flag is on, scale < ~1, and SGSR linked (`PST.spatialOk`). Post chain + SGSR_FS live in `post.js` / `glsl-post.js` (not ratchet-capped). See `docs/research/UPSCALING-2026-09.md` §6.
## 2026-09-09 — cssClasses 545 -> 546

One class, `.cs-liv-ed-sec`: the zone headings that group the paint editor's
colour rows (BODY / ENGINE COVER / WINGS & TAIL / TEAM MARK / COCKPIT). The
sheet reached twenty-three colour rows when the five formerly-derived surfaces
became picks, and a flat run that long stops being a list — "which of these is
the one on the cover crown?" should be answered by the order, not by hovering
every row for its tooltip.

Reusing `.cs-liv-ed-row` was tried first and does not work: a heading needs the
full grid width, and `.cs-liv-ed-lbl` is `flex: 0 0 68px`, so "ENGINE COVER"
clips. The heading also carries a rule and spans `1 / -1` so it can never share
a line with a row — neither is expressible with the row classes.

The element is inert by construction: `role="presentation"`, no focus, no
pointer target. It changes the reading of the sheet and nothing else.
## 2026-09-09 — shadow casters drop helmet paint-splits

`js/game.js` 10322 -> **10328** lines / 5581 -> **5585** code; `js/car/car3d.js`
4100 -> **4107**. The 24h helmet work fused a paint-edge-split lid into the
body VAO (default 5360 tris, McLaren #1 6398). Colour draws need that. The
sun/lamp **shadow** path binds `teamMesh(team)` with no car — a depth map —
and was rasterising the same split geometry (~25k verts/caster, comment still
said 11k). `Helmets.build({ maxSplit: 0 })` plus skipping the in-tub torso
on `opts.silhouette` brings the default caster to 7948 tris / 21974 verts
(measured). The colour body is unchanged. The raise is the wiring
(`silhouette: !car`, a distinct `:sh` cache key so a ghost cannot inherit the
cheap lid) and the `sil` branch in car3d; helmets.js grew comments only.

## 2026-09-09 — GLX HeadlessChrome soft-present

`js/render/glx/glx.js` lines 2357 -> **2482** (+125). HeadlessChrome / SwiftShader
leaves the WebGL canvas uncomposited for CDP screenshots even with
`preserveDrawingBuffer`: `readPixels` has the car, `chrome_take_screenshot`
is a black gap. GLX now 2D-blits onto `#game-soft` under the same UA sniff
WGX already used (`softPresent` / `softPresentState` / `awaitSoftPresent`).
The overlay and the blit live in the presenter — there is no second file
that owns "what the garage capture sees". TLX already had the blit; this
raise is GLX catching up so garage shots on the default renderer are not
black.

## 2026-09-09 — GLX awaitSoftPresent waiter/timeout

`js/render/glx/glx.js` lines 2482 -> **2487** (+5). The first HeadlessChrome
blit shipped `push(wrap)` with timeout `indexOf(waiter)`, so a timeout left
the waiter on the list forever, and an early return on `gen>0` made
SAVE SCREENSHOT after a camera move identical to the previous still. Matching
TLX (wait for `gen > start`, push the same function the timeout splices)
costs five split-newline lines, mostly comments naming the two defects.


## 2026-09-09 — UPSCALE SettingRow (+6 shell nodes)

- (tree) shellNodes 1347 -> **1353** (+6): SETTINGS > DISPLAY > RENDERER gains `#pm-upscale` ON/OFF (`SettingRow`) beside RESOLUTION for SGSR spatial upscale (UPSCALING-2026-09 §7).
## 2026-09-09 — hunt-fix remainder (seat, waiters, capture, apex)

`js/game.js` lines 10342 -> **10355** (+13) / codeLines 5589 -> **5600** (+11).
Shadow casters pass `teamMesh(team, car, true)` so P2 wears its own helmet in
the depth map without rebuilding painted lids; cockpit/garage decals follow
`carDecalNum` / `garageSeat()`; field wheels use `putBoundedMesh` hit
promotion; beached additive floor scales with `PACE`; `driverIdx` clamps
against `Career.gridDrivers()`.

`js/render/glx/glx.js` lines 2582 -> **2589** (+7). Waiters return true/false
so `keep[]` can re-queue when a dim skip never notifies; `awaitSoftPresent`
rejects `"no display ctx"` instead of resolving as success.

`js/agent/apex.js` lines 2764 -> **2772** (+8) / codeLines 2040 -> **2046** (+6).
`save` returns `{ ok, bytes }`; `repro` invalid input is `{ ok: false }`;
`netPeerSend` refuses a `cars[]` index as a wire id; `carInput` distinguishes
a missing car (`false`) from a clear (`{ ok: true, cleared: true }`).

## 2026-09-09 — union hunt-fix remainder + garage/soft-present deploy

`js/game.js` lines 10355 -> **10363** (+8) / codeLines 5600 -> **5604** (+4).
Union of dual-car seat / `garageSeat()` with their garage SETUP class,
pair-at floor, and landscape `#cs-cam-panel`.

`js/render/glx/glx.js` lines 2589 -> **2606** (+17). Union of waiter `keep[]`
with their `invalidateSoftPresent` (force `SOFT_BLIT_EVERY` so `snapCam`
sees a post-camera blit) and HeadlessChrome blit throttle.

## 2026-09-09 — soft-present under Playwright webdriver

`js/render/glx/glx.js` lines 2606 -> **2610** (+4). `navigator.webdriver` also
arms soft-present / preserveDrawingBuffer — Playwright's Desktop Chrome
project spoofs a headed UA (no `HeadlessChrome`), which left smoke on a
minutes-long CDP capture after the soft-first helper change.

## 2026-09-09 — the cover's own trim yields to a crown that moved the design

`js/car/car3d.js` lines 4107 -> **4121** (+14). The pinstripe (-1.26) and the
service hatches (-1.36) were stationed to clear a flank mark at f 0.19. The
wrap fix moves the whole side design into the mid-flank out to `FLANK_SEEN`, so
both landed inside it — measured from the garage side camera, the pinstripe
crossed the first sponsor row and a hatch took the last two letters of the
second in white ink on lit metal. `trimAft` derives the station from
`LiveryTex.FLANK_SEEN` rather than a third hand-picked literal, and three of
the four comment blocks it touches were consolidated (two were layered
corrections about a band that is now the whole flank) to pay part of the cost.
## 2026-09-09 — share :sh casters + field helmet maxSplit 0

`js/game.js` lines 10363 -> **10368** (+5) / codeLines 5604 -> **5609** (+5).
Seat-keyed `:sh` casters were bit-identical between teammates (depth cannot
see paint); one `:sh` per team(+parts) again. `TEAM_MESH_CACHE_MAX` 48→40
(still ≥ 12×(2 painted + 1 `:sh`) = 36).

`js/car/car3d.js` lines 4107 -> **4111** (+4). Field AI bodies (`opts.field`,
already set from `noWheels` factory bodies) pass `Helmets.build({ maxSplit: 0 })`
— paint-edge splits stay on player/garage/cockpit lids only.


## 2026-09-09 — cache / renderer hygiene

`js/game.js` lines 10368 -> **10385** (+17) / codeLines 5609 -> **5618** (+9). `loadCarModel` clears `fieldWheelOrder` with the cache; `cz-save` merges structural `DEFAULT_CUSTOM.livery`; foreign-tab `customTeam` re-runs `syncCustomTeam`.

`js/render/glx/glx.js` lines 2610 -> **2615** (+5). Soft-blit sizes from `drawingBufferWidth/Height` so spatial-upscale presents fill `#game-soft`.

## 2026-09-09 — js/game.js +5 lines / +1 code line: garageNow()

`GarageScene.live()` was handed `performance.now()` at both call sites (the lit
pass and drawGlow). The bay's door-end washer flickers on three incommensurate
sines of that clock — `on` lands on 0.30, 0.72 or 1 for that fixture, a 3.3x
swing on one wall — so a HELD render clock did not hold the garage, which is the
one thing `__apex.renderClock(t, true)` exists to promise. Two captures taken at
different wall instants lit the room differently, and that is half of why
`tools/shot/garage-angles.mjs` could not reproduce a shot across runs.

`garageNow()` returns the frame clock while held and `performance.now()`
otherwise, so a live UI still flickers and a pinned capture does not. Verified
as a run pair on identical config: side 42.9% -> 0.15% and rear -> 0.31% of
bytes differing.

Paid rather than extracted: it is one ternary that both call sites must agree
on, and a duplicated expression at two sites is what the named function exists
to prevent. The remaining nondeterminism (a global lighting state that flips
once per run) is NOT fixed by this and is written up in the tool's header and
`.claude/skills/garage-parts-livery/references/placement.md`.
## 2026-09-09 — czPreview / WGX claim order / foreign logo

`js/game.js` lines 10385 -> **10422** (+37) / codeLines 5618 -> **5644** (+26). `czLivFromDialog` shared by save+preview; foreign `customLogo` subscribe; stripe/finish refresh the live draft.

## 2026-09-09 — resolveLivery copies every editor tint

`js/game.js` lines 10422 -> **10428** (+6) / codeLines 5644 -> **5648** (+4). `sunTint` / `crestInk` / `bandTint2` / `plateTint` / `plateInk` pass through both resolveLivery branches so those garage rows reach the atlas.

## 2026-09-10 — merge deploy into spine-zones-bind

`js/game.js` lines 10303 -> **10307** (+4) / codeLines 5586 -> **5590** (+4);
`js/car/car3d.js` lines 4135 -> **4137** (+2). Union of spine-zones
`resolveFinPaint` / airbox mesh wiring with deploy's `bodySplit` path — the
merge left ratchets.json at deploy's ceilings while the sources held both
sides' lines. `node tools/check/ratchets.mjs --update` re-measured the union
(bounded well under the pre-merge spine-zones tip of 10428/5648).

## 2026-09-10 — re-merge deploy (save-migrate / race-settings)

`js/game.js` lines -> **9910** / codeLines -> **5322**;
`js/car/car3d.js` lines -> **4137**. Second deploy merge into
spine-zones-bind; `ratchets.mjs --update` after conflict in ceilings.
## 2026-09-10 — shellNodes +6: the DEBRIS set-row

`(tree) shellNodes` 1353 -> **1359** (+6). One `SettingRow` in the DISPLAY
panel's renderer block costs exactly six shell nodes — the `set-row` div, its
`tune-label` span, the wrapper div, two chevron buttons and the select — and
that is the shape every other row in the sheet already pays.

The switch itself is not new: `js/physics/debris-world.js` has read
`apex26.debris` since it landed, and `__apex.debris(false)` has always turned
the Rapier side-world off. What was missing is that it is a PERF LEVER on a
handset (a WASM physics world stepping every frame for spall, marbles and
trackside furniture) reachable only from a console. The iPhone measurements on
2026-09-09 put the phone at 26 ms/frame against the 16.7 it needs, and the two
levers that moved it — renderer and driving line — were both already rows.
This is the third.

Paid, not avoided: there is no way to add a settings row without shell nodes,
and folding it into an existing row would make one control mean two things.

## 2026-09-10 — the whole-tree audit pass

`js/game.js` 9915 → 9609 lines (5323 → 5123 code lines): the car-car contact
resolver moved to `js/physics/collide.js`. `js/render/glx/glx.js` 2609 → 2601
(post helpers shared through `PostCommon`). `bareCatches` 156 → 145.

Raised, each for a reason that is the change itself: `js/track/tracks.js`
2401 → 2433 (`api.K` / `api.lapBounds()` replace 37 per-circuit copies, and
`dressingExcluded` now goes through `TrackSpace.sceneryRange`);
`js/net/lobby.js` 1712 → 1753 (quali coercion, parts budget check, HELLO rate
limit, `makeAnswer` re-entry guard, `stopScan` on every exit);
`js/agent/agentview.js` 2455 → 2456 and `js/car/car3d.js` 4135 → 4136 (one
`Object.freeze` tail line each — `tests/unit/frozen-globals.test.mjs`).
New tree ratchet `waitForTimeout` at 155 (fixed sleeps in specs and helpers;
the two track-helper sleeps became frame waits).
## 2026-09-10 — re-merge deploy (renderer / garage-angles)

`js/game.js` lines -> **9916** / codeLines -> **5324**;
`js/car/car3d.js` lines -> **4137**. Third deploy merge into
spine-zones-bind after CI green; `ratchets.mjs --update` after ceiling conflict.

## 2026-09-10 — re-merge deploy (garage-angles port)

`js/game.js` lines -> **9919** / codeLines -> **5327** / gMembers -> **238**;
`js/agent/apex.js` lines -> **2812** / codeLines -> **2092**. Fourth deploy
merge into spine-zones-bind (PR #96 garage-angles rollup on deploy tip
`9cdde031`). `ratchets.mjs --update` after ceiling conflict — union carries
spine-zones bind fields plus garage-angles G members.

## 2026-09-10 — selector preparation generations

`js/game.js` gains 14 code lines for guarded, single-world selector preparation:
reject stale scenery completions, wait for renderer compilation ownership,
reuse matching preparation, and handle failed optional loads. No new facade
members or top-level lets; the existing flyby scheduler owns this lifecycle.
Ceilings remeasured with `ratchets.mjs --update` for this added behavior.

2026-09-10 — `js/game.js` gMembers 238 -> **239**: `recomputePlayerMods` joins
the façade so `__apex.garageParts` can refit parts on a RUNNING race. The two
mesh-cache eviction specs walked the garage sheet and booted a race per part
(23-29 s per click under SwiftShader; 258 s and 391 s alone against 240 s and
360 s budgets); one boot plus the hook is the whole test now. Lines unchanged
(the member joins an existing list line).
## 2026-09-10 — incremental selector car assets

`js/game.js` gains 37 code lines to prepare car body/cockpit meshes and livery
atlases one driver per yielded menu task, cancel stale selection/store/model
work, and log selector versus race-time CPU preparation cost. It uses existing
bounded caches and visual-only descriptors; no live field or simulation RNG is
changed. Ceilings remeasured with `ratchets.mjs --update`; no new facade members
or top-level lets. GPU program compilation remains race-owned and unmeasured.

2026-09-10 — `js/agent/apex.js` lines 2812 -> **2814**, codeLines 2089 -> **2090**:
`garageFrame` takes ABSOLUTE `az` / `el` / `dist` and a metre `pan` beside the
counted clicks, and a `free` view that keeps the current camera. That is what
lets `tools/shot/garage-angles.mjs` walk cameras as lists (views × az × el ×
dist × zoom × pan × viewport) instead of five fixed presets; two lines of hook
for a tool that no longer needs a preset per question.
Same change, `js/game.js` lines 9656 -> **9657**, codeLines 5175 -> **5176**, gMembers 239 -> **240**:
`nudgeSetupCam` joins the façade (the same one-line spelling PR #124 adds) so
`garageFrame` can set an absolute azimuth / elevation instead of only zoom.

2026-09-10 — `js/game.js` lines 9678 -> **9679**, codeLines 5183 -> **5184**,
gMembers 240 -> **241**; `js/agent/apex.js` lines 2814 -> **2819**, codeLines
2090 -> **2093**: `setSetupAim` joins the façade and `garageFrame` takes a
car-space `target` and a `lamp`, `garageTeam` a `seat`. That is the whole
production cost of letting `garage-angles` aim at the crown / fin / wall from
any orbit, walk the inspection lamp and the driver seat as axes, instead of a
preset for each — the tool owns every name; the game owns three numbers.
## 2026-09-10 — car-draw extraction

`js/game.js` 9656 → 9041 lines (codeLines 5175 → 4739, topLets 153 → 146):
the car-drawing seam moved to `js/car/car-draw.js` (`CarDraw.create(G, deps)`)
— the bounded mesh / livery-atlas caches, the player's resolved wheel spec and
cosmetic key, the decal queue and its flush, the cockpit rig, the planted
wheels, the warm-ups and the optional GLB body. game.js keeps the render
loop, the shadow batches and the ground/attitude matrices and reaches the
caches only through the module's surface. No new façade members. Ceilings
lowered with `ratchets.mjs --update`.

## 2026-09-10 — shadow-pass extraction

`js/game.js` 9041 → 8589 lines (codeLines 4739 → 4559, topLets 146 → 141):
the three shadow-map passes moved to `js/render/shared/shadow-pass.js`
(`ShadowPass.create(G, deps)`) — the snap-cached sun map, the per-frame car
map, the night lamp map, their light-space matrices and snap keys, the
caster pools and the blob flush. The render loop keeps the live player
transform (resolved into `shadowPass.livePlayerMat`) and calls beginFrame /
pushCaster / sunPass / lampPass / flushBlobs; loadTrack calls reset. No new
façade members. Ceilings lowered with `ratchets.mjs --update`.

## 2026-09-10 — `__apex.govHold` (governor tier pin for two-capture specs)

`js/agent/apex.js` 2812 → 2824 lines (codeLines 2088 → 2092): one hook,
`govHold(on?)`, over `PerfGov.setTierHold`. Raised deliberately: the hook is
the only way a spec that diffs two captures of one scene can hold the feature
ladder at one tier (image-grade tonal tests, lighting-ab fog glow — Metal run
3469 read a tier shed as a grade curve), and `renderScale(v)` cannot be
widened to do it without changing what the tuner's pinned modes mean.

## 2026-09-10 — skid stamp moved ahead of the cockpit branch

`js/game.js` 8589 → 8593 lines (codeLines unchanged): the player's
`skids.stamp` moved from after the body draw to before the cockpit rig's
`continue`, with four comment lines saying why — in cockpit view (the shipped
default camera) the stamp was never reached, found by tlx-probes M6's timeout
diag. Raised deliberately for the comment.

## 2026-09-10 — `softPresentState().post` (the post chain's per-present path)

`js/render/glx/glx.js` 2601 → 2602 lines: one field on an existing accessor,
so a two-capture spec can prove both captures came off the same post chain
(image-grade "shadows" on Metal attached a crisp, bloomless baseline and a
soft, bloomed changed frame — run 3497 — with nothing in the diag to say
which passes ran for which capture). Raised deliberately by one line; the
record itself lives in `js/render/glx/post.js` (`_lastPath`), not ratcheted.
## 2026-09-10 — merge: car-draw extraction × garage-angles axes

`js/game.js` lines 9062 / codeLines 4745 / gMembers 241 / topLets 146 on the
merged tree (the extraction's 9054 / 4748 / 240 plus `setSetupAim` and the
`migrateLivery` fold from the livery branch); `js/agent/apex.js` 2819 / 2093
(the deploy side's 2827 / 2101 were the pre-merge PR 124 values, superseded).
Set with `ratchets.mjs --update` after the conflict resolution; nothing raised.

## 2026-09-10 — free garage orbit for survey shots

`js/game.js` +6 lines / gMembers 241 → 242 (`setSetupFree`): a dev-only flag
lifts the player's el ≥ 0 and per-view `minDist` floors for one framing
(`__apex.garageFrame({clamp:false})`, an explicit `eye`/`look`, the
garage-angles stations inside 4.6 m and `--path` dollies); the next preset
restores them. `js/agent/apex.js` +12 lines for the eye → orbit terms.
Ceilings snapped to the new values with `ratchets.mjs --update` (game.js
lines 9062 → 9068, codeLines 4745 → 4748; apex.js 2819 → 2831, codeLines
2093 → 2102).

## 2026-09-14 — P4: per-axle tyre wear reaches the bicycle model

`js/game.js` lines 8633 → 8637 (+4). The tyre model gained a front/rear split
and the grip seam had to receive it: one `tyres.axleSplit(c)` read beside the
existing `tyres.gripMul(c)`, three comment lines saying why it is a RATIO
rather than absolute axle grip, and the two `muF`/`muR` expressions each take
one more factor. `codeLines` is unchanged at 4614 — the added lines are the
comment plus the one const, and the two mu lines were edited in place. All of
the weight is in `js/physics/tyre-model.js`, which is not ratcheted, exactly as
the module's header argues it should be.

Also lowered in the same pass: `js/track/tracks.js` 2442 → 2432, banked from an
earlier change rather than paid for by this one.

## 2026-09-14 — P5: the race engineer, the stint strip and tyre allocation

`js/game.js` lines 8637 → 8650 (+13), codeLines 4614 → 4619 (+5), topLets 144 →
145 (+1). The new `let engineer` is the topLet; the rest is the module's three
call sites (`create`, the per-tick `update`, the `reset` beside `pits.reset`)
plus the arm announcement now naming the compound the crew has ready, and the
`closeStints` sweep in `endRace` so a retired car's strip ends where the CAR
stopped rather than where the leader is. `gMembers` is UNCHANGED at 245: the
engineer reads `announce`, `tyres`, `pits`, `cautionInfo`, `weatherArc` and
`raceWeather`, all of which the façade already carried — a module that needed
new façade members would have been the wrong shape.

Everything else lives in `js/race/engineer.js`, which is not ratcheted, and the
allocation logic in `js/race/pit-lane.js`, which is not either.

`(tree) cssClasses` 547 → 549 (+2): `.res-stints` and `.res-stint`, the results
stint strip. It is a proportional butted bar rather than a row of gapped chips,
which is both the better read (one long segment is a car that went to the end;
three short ones is a car that could not) and the reason it adds ZERO to
`rawSpacing` and `rawColor` — no gap, no padding, and the segment colours are
the compound's own band written inline from the tyre record, so they cannot
drift from the HUD's. Those three counts carry `slack: 0` and are untouched at
295 / 315 / 175.

`js/track/tracks.js` 2432 → 2439 (+7) in the same pass: `tyreSeverity` joins the
family of fields that are READ OFF THE COPIED DEF and so have to be copied onto
it, plus the six comment lines saying so. It was authored on seven circuits and
read as `undefined` at every one of them — silently, because the model's
fallback is a legitimate 1.0, so all seven simply behaved like the median.
`tests/unit/circuit-def-fields.test.mjs` caught it, which is exactly the trap
that guard was written for and the seventh time it has bitten.

## 2026-09-14 — the pit cue: a gesture nobody can see is not a control

`(tree) shellNodes` 1478 → 1481 (+3) and `js/game.js` +1 line / +1 codeLine.

Removing the pit button left the stop called by STEERING INTO THE ENTRY — at a
lane that is 450 m of arc with nothing drawn on it, on a side with no marking.
The commitment dwell already filled the compound chip, but that only says the
gesture is registering, not where or which way to try; the control was
undiscoverable. `#hud-pit` + its arrow and text span are those three nodes, and
the one game.js line is their `els` entry.

The rules live in `PitLane.cue()`, not here: when to appear at all (a used set,
the wrong tread, or a free stop under a caution — never every lap, or it becomes
wallpaper), the countdown, and the four phases. The HUD only paints what it
returns, which is why three nodes and one line is the whole cost.

Zero added to `rawSpacing` / `rawColor` / `rawColorDistinct`, all three of which
carry `slack: 0`: the rule uses `var(--gap)`, `var(--you)`, `var(--text)` and
`var(--fs-micro)` throughout and defines no literal of its own.

## 2026-09-14 — L2: the pit lane is PAINTED, across three shading languages

`js/game.js` 8757 → 8763 (+6 lines, +1 codeLine) and `js/render/glx/glx.js`
2648 → 2655 (+7). Both are the producer side of one uniform: game.js puts
`frame.pitLane` (entry s, window length, side, lap length) on the frame, glx.js
uploads it as `uPitLane`. The rest of the cost is in files that are not
ratcheted — the three lit shaders, `wgx.js`'s packer and `pit-lane.js`.

The lane is a fragment-shader MARKING, not geometry, and that is the whole
reason this is cheap. Two earlier attempts built it: one forced the road
boundary open and put it through Monaco's buildings (lap distance jumped 250 m),
the other went looking for room beyond the edge and found 2.4 m at Monza,
because the scenery puts a pit WALL there. Painting `roadMarkings()` from the
`(s, x, hw)` the road already carries adds no vertices, moves no boundary and
leaves the car on tarmac, so neither failure can return.

WGX's frame uniform grew with it: `FRAME_UNIFORM_BYTES` 576 → 592 for the
`pitLane` vec4 at offset 576. That number is pinned by
`tests/unit/webgpu-lifecycle.test.mjs` in three places, which is exactly the
guard a fixed-layout buffer should have.

## 2026-09-14 — L3: the lane becomes a PLACE to stop, not only a state

`js/game.js` 8773 → 8777 (+4 lines, +1 codeLine). One statement, at the very end
of the AI's lateral chain:

```js
if (pits) desiredX = pits.laneX(c, hw, desiredX);
```

It is LAST on purpose. `desiredX` is the accumulated racing line plus overtake,
defence, separation, hold-line and yield biases, and any of those would
otherwise pull a car that is serving a stop back across the painted line with
the limiter on. `laneX` returns its argument untouched for every car that is not
in the lane, so the racing field pays one null call.

This closes the KNOWN GAP `js/race/pit-lane.js` has carried since P2: a car held
in the box sat on the racing surface, because there was nowhere to put it.
Painting the lane (L2, above) made somewhere — 2.4-3.2 m of real tarmac on the
pit side — so the AI is steered into it and the box will not latch outside it.
Everything else is in `pit-lane.js`, which is not ratcheted: `laneX`,
`inLaneLat`, the box's new lateral condition and the cue's KEEP LEFT/RIGHT.

The player is NOT steered, and that asymmetry is the design rather than an
omission: the lane is driven (PitLane's COMMIT block), so the car is never taken
off you. What asks the player for the lane is the box's own condition — stop on
the racing line and the stop does not happen.

## 2026-09-15 — `js/game.js` 8764 → 8772: REDUCE MOTION, then THROTTLE = LATCH

Two raises on the same file on the same day, which is worth saying out loud
because that is the pattern the ratchet exists to catch. Both are settings, and
a setting in this tree costs game.js the same four things every time: the `let`
that holds it, the `store.get` at boot, the `SettingRow.wire` block, and the
re-read in `onAssistBundle`. That is the floor, not the feature.

- REDUCE MOTION (+10, tightened twice from +15): `prefers-reduced-motion` now
  zeroes the camera OFFSET at speed. Moving it to `js/ui/scale.js` or a new
  comfort IIFE was considered and rejected — scale.js is about UI scale, and a
  new module plus manifest entry plus `gen-shell` run for seven lines is worse
  than the ten lines.
- THROTTLE = LATCH (+8, `topLets` +1): the middle rung between HOLD and AUTO
  that XAG 107 names for the fatigue case. The BEHAVIOUR is entirely in
  `js/input/input.js`, which is not ratcheted — the toggle, the full-travel
  read, the drop on the everything-off path and the `.on` / `aria-pressed`
  paint are all there. What game.js pays for is the setting itself: the option,
  the store round-trip, the three-value row, and telling Input at boot and on an
  assist-bundle change. No third value could be cheaper than that.

If a third setting lands in game.js before an extraction does, the right answer
is the extraction: a `js/ui/settings-*.js` that owns the `let` + store + wire
triple for the comfort options would take all of this back out.
## 2026-09-15 — a deliberate headroom raise, at the owner's direction

`js/game.js` 8777 → 9000 lines and 4729 → 4900 codeLines; `js/render/glx/glx.js`
2655 → 2750 lines.

THIS ONE IS NOT PAID FOR BY A CHANGE, and that is the honest thing to record.
Every other entry above was a specific diff buying a specific number of lines.
This is a policy decision: the owner asked for headroom after L3 needed a raise
for a single statement. So a future reader comparing a ceiling against the git
history will not find a commit that "earned" these lines — there isn't one.

WHAT IS AND IS NOT RAISED. The two SIZE metrics, plus glx.js because it is the
producer side of any new frame uniform and the deferred pit-box marking needs
one. `gMembers` (246) and `topLets` (147) are deliberately left AT their
ceilings: they are not size, they are coupling surface — every G member is a new
thing a module may reach for, and every top-level `let` is closure state an
extraction has to move. Those two are what make game.js hard to carve up, and
cheap growth there is the kind that cannot be undone later.

The headroom is bounded by the slack rule itself, which is the point: a ceiling
more than max(60, 4%) above its value reads as LOOSE and must be lowered. So
this banks ~220 lines, not an open licence — the ratchet keeps ratcheting, just
from a higher floor.

THE LEVER THAT ACTUALLY BUYS ROOM is still an extraction: pull a subsystem out
and `ratchets.mjs --update` lowers the ceiling to match, locking the win in.
`updateCar`'s lateral-control chain is the standing candidate — a few hundred
lines with one clean seam, which is where L3's own hook had to go.

## 2026-09-15 — the pit lane becomes real tarmac: js/track/tracks.js 2452 → 2600

+78 lines (mostly the reasoning), for `pitWindow()` and `pitWiden()`: the road is
now WIDENED by the lane's width across the pit window, so the lane is tarmac
beyond where the edge used to be instead of 3.2 m bitten out of the racing
surface. On a narrow circuit that meant racing on less road because a pit lane
existed; now the racing surface is untouched and the painted line lands exactly
on the old edge.

It has to live here. `hw` is ONE symmetric half-width per node and the mesh,
kerbs, banking, sampling and projection all build from ±hw — so the widening has
to happen at the seam in `buildCenterline` where the curvature LUT is already
baked (the window is derived from the arc) but the mesh is not yet built. That
is also why the widening is symmetric: a one-sided one needs a centreline-offset
array threaded through every one of those consumers, which is a different and
much larger change. Real pit straights are wide, so the extra room on the far
side reads as the start/finish straight getting the width it should have had.

STREET CIRCUITS ARE EXEMPT and keep the painted-on-road lane. They author their
barriers hard against the road — that is what makes them street circuits — so
barL/barR do not follow a widened hw there. Measured: widening pushed baku to
-1.07 m of clearance, vegas to -0.26 and singapore to -0.22 (baku and vegas were
already negative beforehand). With the exemption, 0 of 47 widened circuits have
road past a barrier.

The measurement that started this corrected a claim carried in pit-lane.js's
header and repeated for most of a session: that fitting a lane beyond the road
edge "gives no lane anywhere — 2.4 m at Monza". Monza actually has 8.99 m to its
driving boundary, the most of any circuit; 44 of 52 have the 3.2 m a full lane
needs. The header's number was measured against solid scenery rather than the
boundary, which is a different question — but it was being used to rule out an
approach nobody had tried.

## 2026-09-15 — teaching the pit stop: shellNodes 1568 → 1640

+29 shell nodes for a PIT STOPS section in HOW TO PLAY, and headroom for the
rest of it.

It is paying off a debt rather than adding a feature. The pit button was removed
in favour of a GESTURE — hold the car in the lane at the entry — and the gesture
was never taught anywhere: the only mention of pitting in the whole shell was an
HTML comment players never see. Asked how to use the pit lane, the honest answer
was "you cannot find out from the game", which is a fault in the thing I shipped
and not in the person asking.

The section leads with TYRE WEAR shipping OFF, because that gates the entire
feature — lane, prompt, stop and AI strategy all vanish with it — and someone
looking for a pit lane that does not exist needs that sentence before any other.

## 2026-09-15 — teaching the practice goals: shellNodes 1602 → 1613

+11 shell nodes in HOW TO PLAY: three new coach tips (coasting, X-mode in a
corner, track limits) in WHAT THE TIPS MEAN, three new practice goals (corner,
full lap, launch) in PRACTICE GOALS, and the RECOVER key named as TRY AGAIN.
Text only — `<b>`, `<br>` and `<span class="key">` inside the existing lists; no
new control, screen or class. The DRIVING page itself is unchanged because
SettingRow fills the goal list from js/race/driving-coach.js.

## 2026-09-15 — where the lap went: shellNodes 1613 → 1616

+3 shell nodes: `#pm-lap-report`, one `<p>` under the coach's latest tip on the
DRIVING page, and the `<br><b>` pair that gives its HOW TO PLAY entry the same
labelled-paragraph shape every other entry in that section already uses.

It is the readout for the only question the coach could not answer. Every tip
is an absolute threshold — this axle is at 90% of its grip, this brake is at
80% of its ceiling — so the coach could say the car was at its limit and never
where the driver was slow. The lap report differences elapsed time against the
saved best lap at the same ARC POSITION and attributes the difference to the
corner that caused it, which is the mechanism every telemetry coaching tool is
built on.

A node rather than more text in `#pm-coach-summary`: that paragraph counts tips
and says it is not a score, and a per-corner time analysis is a different claim
about a different lap. Folding them into one sentence would have made both
harder to read.


## 2026-09-22 — `js/game.js` 9594 → 9599 (+1 code, +1 G member), `js/track/tracks.js` 2751 → 2755, `js/render/glx/glx.js` 2689 → 2714, `js/net/lobby.js` 1761 → 1791

The player-visible bug batch (`claude/bugs-desync-fps`). Every raise is under the
40-line auto-absorb and almost all of it is the comment that stops the bug
coming back.

**`game.js` +5, +1 G member** — `get/set raceRound`, the bare passthrough to the
private `raceIndex` that VS FRIEND now publishes with the host's settings
(`js/net/lobby.js` publishSettings). Reliability DNFs, the weather arc and the
AI restart/skill rolls hash on `(seed, round)`; neither was on the wire, so two
peers retired different cars on different laps. `PHYS_DT` now reads
`PhysicsConsts.FIXED_DT` (one number, was `1 / 60` in seven files).

**`lobby.js` +30** — the `seed`/`round` fields on the settings payload, their
validators, and the paragraph explaining why the old "peers do not share a sim
seed" comment fixed one consumer (the weather plan) and left three; then +8
for `NetHandshake.peekCode` in both answer steps — the code's SHAPE is checked
before a transport is required, so junk pasted while join() still waits on the
ICE prefetch is refused as junk (the answer-step spec raced that fetch).

**`glx.js` +25** — the drawing-buffer ceiling: init() queries
MAX_TEXTURE_SIZE / MAX_RENDERBUFFER_SIZE / MAX_VIEWPORT_DIMS once and resize()
clamps `presentW/H` UNIFORMLY before `rw/rh` are derived, because post.js
allocates from the render size. WGX and TLX-on-WebGPU already did this; a 6K
panel at DPR 2 asked GLX for a ~12000 px backing store.

**`tracks.js` +4** — `api.K` normalised for negative fracs (JS `%` keeps the
sign), which let the eleven circuit-local copies retire; the scenery files
shrank but are not ratcheted.

## 2026-09-16 — `js/game.js` 8790 → 8803, `js/agent/apex.js` 2928 → 2936 (+4 code)

Two unrelated changes, both of which had to live in `game.js` because that is
where the field they touch is written.

**+7 in `updateCar`'s AI brake look** — the deletion is one character
(`(c.s + 12)` → `c.s`) and the rest is the comment that stops it coming back.
The 12 m floor meant the nearest lookahead sample sat 12 m in front of the car,
and `brakeTarget` admits a sample at `sqrt(vC² + 2·brake·0.85·d)`, so every AI
had a standing `sqrt(vC² + 449)` allowance at the apex and never had to reach
`vC` at all. Measured at Monza it was worth 8.2% of lap time — more than the
whole easy→hard range was — and it bit hardest in slow corners, exactly where
the constraint is supposed to. The difficulty ladder was re-cut against the
corrected pace (`js/physics/consts.js`, `DIFF.corner`).

**+6 for race craft** — one field-reset on `gridUp`'s existing line, two counts
in `collideFx` (player-only and already debounced at 0.35 s, so a shunt counts
once rather than once per relaxation pass), one in the wall model, and their
comments. `js/career/career.js` scores them into reputation and never into
money; `js/agent/apex.js` draws the same fields for a simulated round from the
awareness prior it already draws cuts from, or a simulated career and a driven
one would diverge on reputation alone.

## 2026-09-16 — `cssClasses` 555 → 556

One class: `.res-settle-row.craft`, the round debrief under the race-craft line
on a career results sheet. The craft percentage on its own is a score with no
explanation, which is the thing this sheet already got wrong once; the debrief
is the same events `RaceInsights` logged all race (track limits, penalties,
contact, offs, a retirement) condensed to the ones that cost craft, with the
laps to go and look at. A faultless race renders none of it.

It is a modifier on a row that already exists rather than a new block, and it
carries no raw px: the indent is `padding-left: var(--gap)`, so the shorthand on
`.res-settle-row` keeps the vertical rhythm and `rawSpacing` is unchanged.

## 2026-09-16 — `cssClasses` 556 → 557

One class: `.cr-obj-pick`, the round's three briefs on the career hub. The brief
used to be dealt, which makes a round something that happens to you; three makes
it a decision — the safe points brief in a bad car, the finish brief when it is
quick. They are drawn purely from the career seed exactly as the single one was,
and only the player's pick is stored, so `settleRound` still recomputes the brief
instead of reading `career.obj` and the settlement cannot disagree with the hub.

Buttons rather than rows, because a line you can press has to look like one; the
chosen one keeps the `.cr-obj-line` weight so the card reads as it always did.
No raw px: the vertical padding is `calc(var(--gap) / 2)`.
## 2026-09-24 — track build-state release

`js/game.js` 9232 → 9233 lines and 4847 → 4848 code lines; `js/track/tracks.js` 824 → 843 lines (post build-props peel). The new call-site flag releases the large scenery graph after upload in production, while dev/test sessions retain it. Track code finalizes prop counts instead of retaining build-local closures; ribbon source channels keep authored precision so late TLX chunking does not shift snorm16 normals by 1 LSB. The growth pays for a measured retained-heap reduction on Vegas (source-VM graph release: 62.41 → 38.00 MiB after explicit GC); no frame-time gain is claimed.

## 2026-09-25 — closing-chord coplanar seam fixes

Closing-chord centerline interpolation shifted start-seam props on indy/madrid/watkins (+1 coplanar spot each). Fixed at source: Indy outer-bay gap +MIN_SEP near s≈0 (city carve unmasked an intentional upper-tier shell floater), madrid `ownPitStraight` (bespoke grandstandEx owns the pit straight), watkins hoarding gap 6.5→6.0. Lowered stale caps that measured better (coplanar istanbul/jerez/silverstone; props-tris indy/madrid; monza hidden-face STRIP after count).

## 2026-10-01 — Merge #710 modelsReady await

`js/game.js` lines 9691 → 9697 and codeLines 5312 → 5313. Ship tip after Merge #710 (`modelsReady` join in `ensureScenery` so a track build waits for the baked model pack) grew past both ceilings (measure: lines 9697, codeLines 5313; prior tip ~9690/9691). First snap to 9696 alone still failed PR CI — the lines metric counts a trailing empty split, and codeLines also moved +1. Deliberate raise for the intentional boot fix — not an extraction.

## 2026-10-04 — VS FRIEND lobby teardown + sync-pr ratchet cure (`js/net/lobby.js`, `js/game.js`)

`js/net/lobby.js` lines 1884 → **1887** on the feature tip (+3: two comment lines and `_peers.clear(); _ready.clear(); clashClear(); myRank = Infinity` when the room ends so relayed guest profiles do not survive into the next room), then 1891 → **1894** after syncing the deploy tip (base had already absorbed other lobby growth to 1891; the union is base + the three teardown lines).

A later sync onto the deploy tip also moved `js/game.js` codeLines 4795 → **4798** and lines 8946 → **8943**, and `js/track/tracks.js` 703 → **702** (measure of the merged tree — take the base's ceilings where they lowered, raise codeLines for ship-tip growth). Deliberate lobby raise for the intentional onClose clear; the game.js codeLines raise is the sync cure, not an extraction.

## 2026-10-11 — ship sync on #1398: HUD caps after #1386/#1387/#1395 (same remeasure as #1437)

`js/ui/hud.js` codeLines 1345 → **1393** (+48) and lines 2281 → **2377** (+96); `css/hud.css` codeLines 1926 → **1953** (+27) and lines 2120 → **2150** (+30). Ship tip `1a980f907` carried the larger HUD files without the raise (#1386/#1387/#1395), so Structural guards was OVER. This branch synced ship to clear CONFLICTING and re-snapped the ceilings to the measured tree — intentional remeasure, not extraction. Parallel intentional raise: #1437.
## 2026-10-11 — menus-hunt #1405 ship sync HUD catch-up

`js/ui/hud.js` lines **2377 → 2399**, codeLines **1393 → 1411**; `css/hud.css`
lines **2150 → 2158**, codeLines **1953 → 1960**. Re-measure after merging ship
(incl. #1351 phone HUD overlaps). This branch does not edit the HUD sources —
ceilings track already-landed size via the catch-up absorb in `compareToBase`
(same policy as #1437 / #1384).
## 2026-10-11 — HUD remeasure after #1386/#1387/#1395 (+ ship tip growth)

Ship Structural guards went red after #1375 landed the HUD ratchet, then
round-3 HUD PRs (#1395 viewport cache, #1387 give-back countdown, #1386 visual
spotter) and later tip merges grew past the ceilings without planned raises.

Measured on the synced tip (ship `2e1725b` + MCP #1400):
- `js/ui/hud.js` → `{codeLines 1411, lines 2399}` (was 1345 / 2281)
- `css/hud.css` → `{codeLines 1960, lines 2158}` (was 1926 / 2120)

Deliberate `--update` remeasure so every PR's merge-with-ship Structural
guards can pass. Past-absorb raise is allowed because this history entry
moves with `tests/data/ratchets.json` (`ratchets.mjs --documented` / CI).

## 2026-10-13 — perf hunt 2 GLX lane (#1448): glx.js +60 for the lamp-map reach / shadow-pack key / depth VAO and per-pass instance buffers

`js/render/glx/glx.js` lines 2910 → **2970** (+60). Two mechanisms the three.js backend already had
(TLX C3 / A1 in #1446) ported to GLX in `cf27b607a` (G5: `opts.reach` cull for the night lamp map, a
shadow-pack cell-set key so an unchanged set skips the repack + upload, a per-batch depth VAO) and
`be1bb385f` (G8: `gfx.instPerPass`, the mirror pass culls and draws through its own instance buffer
and VAO instead of ping-ponging the main pass's). Deliberate raise past the 40-line absorb; the
evidence is `docs/notes/PERF-HUNT-2-2026-10-13.md` §C and the PR's frozen GLX A/B.
## 2026-10-13 — perf hunt 2 SIM + FRAME lanes (#1448): game.js +81 lines / +59 code lines

`js/game.js` lines 9259 → **9340**, codeLines 5021 → **5080**. The SIM lane's S1 split `updateCar`
into five file-scope parts through one pooled scratch (statements moved verbatim, +34 lines of
signatures and scratch plumbing; `updateCar` bytecode 42,644 → 9,812 B so TurboFan keeps it
optimised), S4/S6 hoisted per-car-step invariants and the AI look-ahead cache, and the FRAME lane's
F5/F6/F9 added the once-per-frame comfort read, the shared track sample and the env-probe latch
(+17). Deliberate raise past the 40-line absorb; the measured gates are in
`docs/notes/PERF-HUNT-2-2026-10-13.md` (§A, §B) and the PR body.

## 2026-10-14 — HUD announce/status stack phoneL 150% (queue item 1)

`css/hud.css` lines 2226 → **2247**, codeLines 2019 → **2037**; `js/ui/hud.js` lines 2489 → **2529**,
codeLines 1445 → **1476**; tree `cssClasses` 642 → **643** (`body.hud-tyre-stack`). Publishes
`--hud-gaps-b` / `--hud-tyre-top` / `--hud-cluster-y`, stacks TYRES under the left column when the
dock-top anchor would cover the map or LIMITS-left, STRATEGY under REL, and height-caps the radio
card above the bottom cluster. Within the 40-line absorb per file; intentional for the measured
phoneL broadcast @150% overlaps (22 → target 0 on announce/flag/limits/tyre/rel).

## 2026-10-16 — VS FRIEND lobby settings revisions + peer state bursts (#2342, split 6/8 of #1776)

`js/net/lobby.js` lines 2334 → **2400** (+66; a delta, since folded into `tests/data/ratchets.json`).
Deliberate raise past the 40-line absorb: settings are acknowledged by revision (revisionless peers may only
confirm the initial rules), READY/GO carry the revision, and the guest-side `rosterEvent` keeps each
attributed peer's latest hello/ready after a burst (~30 lines of per-peer window + timer state). Extraction
was weighed and not done in this PR: `rosterEvent` closes over `role`, `id`, `sessions`, `made` and
`underRate`, so a separate module would need a new manifest entry, a gen-shell change and a many-parameter
factory for roughly 10 net lines. Revisit when the other net-lobby hunt PRs (#2410, #2420) have landed.

## 2026-10-16 — surveyed phone UI accessibility fixes

`js/game.js` codeLines 5318 → **5330**, lines 9624 → **9637**; tree
`shellNodes` 2179 → **2182**. The small helper refreshes the selected throttle
mode's concise help after initialization, mode changes and rookie presets.
The three shell elements provide a native expandable comparison while keeping
selected-mode help visible. These are intentional UI additions, not extra slack;
`node tools/check/ratchets.mjs --update --fragment --reason="surveyed phone UI accessibility fixes"`
records the measured sizes without folding another branch's fragment or changing
the shared baseline. Native browser tests
cover all three throttle modes and opening/closing the disclosure.

## 2026-10-20 — design integration wave 2 (#3169)

`js/car/car3d.js` lines 2548 → **2618** (+70). Deliberate raise past the 40-line absorb: wave 2
merges six design lanes Bryce approved one by one, each under the absorb on its own branch, and the
union crosses it. Net lines per lane in car3d.js: D6b rounded exhaust tip +20, D9b floor rail
smoothing and vertical fence ends +17, D1c body styles via #3160 +23, D8b shrunk rounded nose camera
+16, D7b flush fuel hatch −7, D5c livery stations ±0 (its geometry lives in
`js/car/livery-stations.js`). Extraction was weighed and not done here: each is a few lines of
geometry inside `build`'s own emit closure, and a new car module needs a `tools/manifest.cjs` entry,
which is a shared contract outside this integration PR's scope.

## 2026-10-20 — #3162 + #3177 landed back to back: car3d.js +6 lines

`js/car/car3d.js` lines 2686 → 2692. Each PR fit the ceiling on its own; merged one after the other
(7165753a #3162 D1d concept bodies/aero, then e27a17a9 #3177 post-Bundle-A fit rows: single-pipe
root cap, DRS pod tail cut, Smooth Case notch, Hooded Exit visor post) their deltas summed past it,
and the deploy tip went red on `ratchets.test.mjs`. Raised on Bryce's in-session answer to L25
("Raise ceiling", 2026-10-20); #3177's own hunks had already been compacted by 7 lines to fit, so
the +6 is the overlap of the two merges, not new geometry. No extraction here: both sets of lines
sit inside `build`'s emit closures beside the parts they shape. The same `--update` also records
the tree's `dynamicIdReads` falling 74 → 73 (a measured lowering, not a raise).

- 2026-10-20 `dynamicIdReads` 72 -> 73 (+1): double-counted auto-lower from two fragments measured off the same base 74; restoring the true count 73, no code growth.

## 2026-10-20 — #3172 sculpted concepts: car3d.js +66 lines

`js/car/car3d.js` lines 2764 → **2830** (+66), measured against deploy tip 3d3345f7 after the sync.
This is the PR's own growth from two branch fragments: `cursor--sculpted-concepts-rename-8c41`
(+24) and `cursor--complete-concept-meshes-3d82` (+42). No other branch's raise is stacked in it.
It covers four STYLE recipes (Auralis, Cevora, Vantrel, Orynth), the `podSculpt` flank-paint cuts
in the sidepod emit, and curved nose paint that follows `anchors.noseStops`. The shell geometry
itself lives in `js/car/car-body-geom.js`. Each new line hooks the emit closures inside `build`,
so it stays there and is not extracted.
## 2026-10-20 — PR #3188 (cursor/garage-research-surfaces-7b41): six study body profiles

`js/car/car3d.js` +40 via `ratchets.d/cursor--garage-shape-refinement-3c9a.json (folded)` (the
branch's lineage name). The PR's own geometry, +37 net on the tip after #3151: curved-nose paint
carried into the shared chassis, seated nose strips, the noseCurve arm and its wing-mounted foot,
and the clean-wing carbon gates for caldra/rovik/senzo/talven/orvex/nacrel. No extraction: each
hunk sits in `build`'s emit closures beside the part it shapes.

## 2026-10-20 — car-body train (#3172 + #3188): concept shaping on for every body

`js/car/car3d.js` +9 (commit-hook absorb). `withConceptDefaults` gives every BODY_STYLES entry the
fit/seat/sculpt/curved-nose/spine paths with one shared recipe (CONCEPT_SCULPT) where a body sets
none. The `noseCurve` arm guard keeps each nose recipe's own seated arm. TEAM_STYLE is untouched.
The shared recipe is `sparse` and `sculptSparse` (half the nose, roof and cover stations), so every
default-shaped body stays under the pre-train triangle caps: rounded 14,872 and flat complete 17,092.

## Boot wall — `eagerScripts` / `eagerBytes` (from `tests/unit/boot-load-budget.test.mjs`)

Moved verbatim from the test's `MAX_EAGER_SCRIPTS` / `MAX_EAGER_BYTES` comments on 2026-11-19, when the two ceilings
became `tests/data/ratchets.json` `tree` entries (docs/notes/BUDGET-RATCHETS-2026-11-19.md). Seeded on tip 1cb36d81
at its measurement: 310 scripts (the test's cap was 313; the freed slots are not headroom) and 8,017,936 B, slack 0.
Lowered to 8,017,877 B before landing: #5798 (−27 B) and #5820 (−32 B) merged after that measurement and freed bytes
with no fragment yet; tip 38b20bcd measures 8,017,877.

```js
// 325: tip PedalTravel + GarageCrewDraw + AiStrategy (323) + OverlayBridge + OverlayPublisher (#4056).
// 326: + EnergyPlan (#1580, PR #3981): game.js reads it every frame and the Settings ERS rows at boot, so it
// cannot be lazy without a redesign (Bryce, 2026-10-29: "Raise to 326").
// 323: #4978 rows 1+4 moved overlay/render.js (OVERLAY_PAGE), three-inspector (LAZY_AGENT) and
// gfx-debug-overlay (LAZY_DEV) off the wall (326 → 323); the freed slots are not headroom for new eager files.
// 322: #4748 moved career-backup into LAZY_CAREER_UI (tip 320 → 319 tags).
// 317: #4978 row 2 moved the perf rig (bench-run, bench-capture, phone-recorder, gpu-test-run, soak-run) to LAZY_PERF (319 → 314).
// 314: #4978 row 6 moved watch-transport, real-replay, real-race-pace and the real-race body to LAZY_REAL_RACE
// behind a FULL stub (js/race/real-race-boot.js) (314 → 311).
// 313: deploy red (#5714 + #5634 overlap) moved share-card-chips.js into LAZY_RESULTS_SHEET (tip 311 → 310 tags).
const MAX_EAGER_SCRIPTS = 313;
// 8.25 MB: raised from 8.20 MB by Bryce's grant (2026-10-30 ~16:51Z, quoted via the dispatcher: "Raise budget +50 KB").
// Cause: #4260 grew js/ui/screen-looks.js +8.6 KB (tip 8,209,755); #3981's ERS sector plan adds ~6 KB next.
// 8.22 MB: lowered by #4978 rows 1+4 (tip 8,228,695 → 8,198,163 raw, −30.5 KB).
// 8.18 MB: lowered by #4748 career-backup → LAZY_CAREER_UI (tip 8,213,577 → 8,159,200 raw, −54.4 KB).
// 8.15 MB: the cap came down from 8,220,000 with #5468 (#4748 career-backup → LAZY_CAREER_UI, #4978 row 2 perf rig →
// LAZY_PERF). 8,150,000 is the owner's decision of 2026-11-11 (issue #5523, brycejmurrin "decision: 8150000",
// 16:37:17Z), a deliberate exception to the "freed bytes are not headroom" default. Measured after #5468:
// 314 scripts, 8,048,913 raw bytes (tip 240426c6) → 101,087 B of room.
// 8,127,215: lowered by #4978 row 3 METRICS painter → LAZY_PERF metrics-panel.js (#5489): tip 7974edf7 8,053,745 →
// 8,030,960 raw (−22,785), so the room stays the owner's 8,150,000 decision and the freed bytes are not handed out.
// 8,018,484: lowered by #4978 row 6 real-race family → LAZY_REAL_RACE behind the FULL stub js/race/real-race-boot.js
// (#5515): tip 2de6f5eb 8,076,221 → 7,967,490 raw (−108,731), so the room stays what the owner's decision left.
// 8,014,025: deploy red — #5714 (ROUTE SHEETS watcher in eager lazy-bundles.js) + #5634 (eager ui/race growth) ate
// the room; tip 9b75df12 8,022,147 raw (over by 3,663). share-card-chips.js → LAZY_RESULTS_SHEET: 8,022,147 →
// 8,014,025 (−8,122). Zero room: growth spent the owner's room, and freed bytes are not handed out.
// 8,017,936: tip 08886fdb boots 8,017,936 raw against 8,014,025 (+3,911). #5815 merged before re-measure; growth
// from #5582 and other merges onto the red tip (8a9d0796: 8,026,058 raw before the move). Still under Bryce's
// 8,018,484; no room added. Bryce chose cap = measurement (2026-11-19 ~01:15Z, relayed by the orchestrator).
const MAX_EAGER_BYTES = 8_017_936;
```

## 2026-11-20 — contextual screen arrangement (cursor/screen-arrangement-f8970a)

PR #5976 (with #5977 folded in). The in-context region editor raises five tree ceilings past the absorb. Everything else was lowered back to the tip in the fold. The 9 assertion pins became a parsed-declaration check and live dialog checks in `appearance-orientation.spec.js`. The extra VM load is gone. The 13 theme colors are now `--endurance-*` / `--drafting-*` tokens in `css/tokens.css`. One dynamic id read is now literal `$()` calls. eagerCodeBytes is 2,475 B under the tip, because ARRANGE HUD now loads lazily.

`(tree) cssClasses` 665 → **670** (+5). Deliberate raise past the absorb: the region editor's own classes `.screen-arranger`, `.arrange-selection`, `.arrange-tools`, `.arrange-row` and `.screen-arrange-entry` (the per-screen "Arrange this screen" door).
`(tree) dynamicIdReads` 73 → **75** (+2). Deliberate raise past the absorb: `js/ui/screen-regions.js` opens each screen's editor through its registry row (`door`, `routes[key][1]`). The ids are data in `ScreenRegions`, one per registered screen, so a literal lookup would mean one branch per screen.
`(tree) rawColor` 323 → **326** (+3). Deliberate raise past the absorb: `css/screen-arranger.css` maps the standalone OBS overlay's palette (`--bg`, `--surf-1`, `--surf-3`). `overlay.html` loads no `tokens.css`, so these three cannot be tokens.
`(tree) rawColorDistinct` 179 → **182** (+3). Deliberate raise past the absorb: the same three overlay colors.
`(tree) shellNodes` 2321 → **2322** (+1). Deliberate raise past the absorb: `#title-arrange-entry`, the title screen's "Arrange this screen" button, which the shell owns so it is there before first paint.
Fragment: `ratchets.d/cursor--screen-arrangement-f8970a.json`.
**Raise, 2026-11-19 — `eagerBytes` +3,894, re-snapped to +3,166 on 2026-11-20, then +2,980 when #5948 and #6009 were combined in (fragment `claude--ai-pace-calibration-5330.json`).**
Retired with `eagerBytes` (#5975): on the sync onto 322c63a3 the branch's `eagerCodeBytes` growth is +3,448, inside its 5,000 B absorb (the commit hook's fragment).
Cause: #5686 (#5330), so AI solo pace follows team tier and then driver skill. It adds `aiErs`,
`paceTrim`, `laneClear` and `slowHazard` to the eager `js/physics/ai-drive.js`, plus their call sites in
`js/game.js`.

Trim first, then raise:
- The merge with tip 734d0a2d measured +6,151 B.
- Condensing the PR's own new comments (facts kept, no code change) freed 2,257 B.
- Only the remainder, +3,894 B, is raised.
- The merge with tip 357821a7 (after #5791) dropped `aeroDragMul` and measured 7,971,419 B: the fragment is snapped to
  that exact value, +3,166 B.

Bryce chose "A, trim then raise" (orchestrator session, about 15:08Z) and typed `decision: A` on #5686
(comment 7013079936, 15:09:10Z). The raise lands under his `ratchet-raise`.

## 2026-11-21 — PR #6131 (codex/pitlane-neighbor-garages): pit workshop lighting

`(tree) eagerCodeBytes` 3956234 → **3957854** (+1620). The fallback garage renders overhead fixtures, the lighting profile store resolves lamp settings for the selected circuit, and the setup camera supplies them to the exterior renderer on arrival and departure. The detached circuit lamp selection and mesh upload remain in the lazy exterior bundle.
Fragment: `ratchets.d/codex--pitlane-neighbor-garages.json`.

## 2026-11-22 — PR #6159 (codex/desktop-scene-detail): Race scene detail controls

`(tree) eagerCodeBytes` 3962979 → **3972113** (+9134). The race renderer selects rival wheel detail, applies brake lighting, and emits gravel particles as the car moves. The shared renderer and lighting paths also read the desktop graphics controls.
Fragment: `ratchets.d/codex--desktop-scene-detail.json`.
## 2026-11-21 — PR #6157 (codex/tt-pit-end-session): Garage animation previews

`(tree) eagerCodeBytes` 3962285 → **3962612** (+327). The editor selects the pit release camera and matches its playback speed, including after a settings edit.
`(tree) shellNodes` 2325 → **2327** (+2). The Pit exit and Race end buttons are present when the editor mounts, before the garage data loads.
Fragment: `ratchets.d/codex--tt-pit-end-session.json`.

## 2026-11-21 — PR #6157 (codex/tt-pit-end-session): Individual garage animation settings

`(tree) eagerCodeBytes` 3958534 → **3960549** (+2015). The garage resolves each moment’s settings and blends its camera across shot boundaries.
`(tree) shellNodes` 2327 → **2335** (+8). A labelled selector exposes the four editable animations.
Fragment: `ratchets.d/codex--tt-pit-end-session.json`.

## 2026-11-22 — PR #6157 garage camera sampling

`(tree) eagerCodeBytes` 3960549 → **3960800** (+251). Sampling the previous camera shot exits before writing car and crew poses, which removes allocations during camera transitions.
Fragment: `ratchets.d/codex--tt-pit-end-session.json`.

## 2026-11-22 — PR #6179 helmet visor rendering

`(tree) eagerCodeBytes` 3994421 → **3995081** (+660). Cached visor lighting and bead directions replace repeated paint-time calculations. The visor also skips neutral displacement texels and defers layer lookup until the renderer can use it. Reading the live lighting registry removes the cached developer snapshot.
Fragment: `ratchets.d/codex--mobile-visor-paint-cost.json`.

## 2026-11-23 — cursor/telemetry-mobile-1124: mobile telemetry track view

`(tree) assertPins` 8162 → **8163** (+1) and `assertPinsAll` 10409 → **10410** (+1):
regression coverage verifies track focus preserves its existing map and cursor.
Fragment: `ratchets.d/cursor--telemetry-mobile-1124.json`.

## 2026-11-25 — claude/fmtgap-6504: Dom.fmtGap, the timing-sheet gap's one home (#6504)

`(tree) eagerCodeBytes` 4036065 → **4036179** (+114): `Dom.fmtGap` lives in the eager
`js/ui/dom.js`; the `results.js` copy it replaces is lazy, so its removal frees no boot
bytes. `assertPinsAll` 10454 → **10455** (+1): the pin asserts `results.js` keeps no copy.
Fragment: `ratchets.d/claude--fmtgap-6504.json`.
## 2026-11-25 — claude/issue-5496-damage-reland: DAMAGE: HANDLING room rule re-land (#5496)

`js/game.js gMembers` 279 → **280** (+1) and `js/game.js lines` 9666 → **9667** (+1): the `G.raceDamage` accessor pair
from the #4884 re-land. LobbySettings RULES snapshot and restore read `G[prop]`, so the rule has to be a façade member.
Bryce's grant, 2026-11-25 ~05:56Z ("Raise the budget", then "Launch #5496 now"): raise exactly what the re-land uses.
`(tree) assertPins` / `assertPinsAll` +1 and `eagerCodeBytes` +175 are inside the commit hook's absorb.
Fragment: `ratchets.d/claude--issue-5496-damage-reland.json`.

## 2026-11-25 — claude/issue-6496-net-relays: gardener carve 1, net relays off G (#6496)

`js/game.js gMembers` 280 → **274** (−6), `lines` 9667 → **9660** (−7), `codeLines` 5530 → **5524** (−6) and
`(tree) eagerCodeBytes` 4036240 → **4035951** (−289): the six relay rows `setNetRoom`, `openRaceSetup`, `onPeerQuali`,
`onPeerQualiLive`, `openQualiForNet` and `refreshQualiGate` left G; `NetLobby.create` and `NetPlay.create` take
`raceSettings` / `qualiNet` directly. Bryce's D1 (#6495, ~06:44Z): lower by the full amount, no slot held back.
`js/net/lobby.js lines` +1 (the deps helper) is inside the commit hook's absorb.
Fragment: `ratchets.d/claude--issue-6496-net-relays.json`.

## 2026-11-26 — claude/livery-colours-6875: livery colour fixes (#6875)

`(tree) eagerCodeBytes` 4045854 → **4046469** (+615) and `js/car/car3d.js lines` +1. The bytes are the SWAP COLOURS
fix in `js/garage/livery-design-editor.js` (hex↔rgb helpers plus the `designPair` seed, ~470 B), the `designPair`
export (~12 B), helmet `alt` (~9 B) and the `_ckAcc` colour guard (~110 B incl. the +1 line). They buy: a swapped
lightning / twoTone / keylineSplit design no longer vanishes into the body colour (H1), a shifted helmet keeps its
accent (H2), and a string colour slot no longer gives NaN cockpit colours (H4); #6864. The editor cannot reuse
`livDraftTo`/`hexToArr` (they live in setup-sheet.js, a global the editor never reaches, and its VM test loads it
alone), so the small parse/format helpers stay local. Fragment: `ratchets.d/claude--livery-colours-6875.json`.
## 2026-11-26 — claude/hud-tyres-aria-memo-6752: HUD tyres aria-label memo (#6752 row 5, #6506 row 5)

`(tree) eagerCodeBytes` 4045914 → **4046097** (+183, exactly the measured overage: the entry is slack 0; the first cut was +147, and the pr-reviewer's two accepted findings, a null-laps key collision and a missing locale in the key, added 36 B): `HudTyres.paint` builds a joined key
of what `label()` reads and skips the label rebuild while it is unchanged, so the 10 Hz HUD paint stops running
`I18n.t` four times a frame. `js/ui/hud-tyres.js` is eager, so the key code is boot bytes. Bryce's answers on #6752,
2026-11-26 04:35Z (comments 7182675899, 7182732066): "Raise ~+400 B, ship it" and "Raise ~140 B"; the raise stays far under the +400 B he allowed.
Fragment: `ratchets.d/claude--hud-tyres-aria-memo-6752.json`. Human step: `ratchet-raise` (Bryce's own click).

## 2026-11-26 — claude/scopes-race-6949: Scopes lifecycle scope bus, race scope migrated (#6949, #6920 U2.1)

`(tree) eagerScripts` 298 → **299** (+1; the base moved 299 → 297 → 298 while this PR waited): `js/core/scopes.js` is a new boot-tier file. game.js calls
`Scopes.register` at eval, so it cannot be lazy, and global-registry rule 1 (one file, one global) keeps it out of
log.js / dev-flags.js. This cuts against D-052 D4(b) (eager shell down to 2.8 MB) by one small file; there is no
smaller seam.
`(tree) eagerCodeBytes` 4060755 → **4065441** (+4686): the bus (~3.3 KB stripped), its `scopes` Log namespace, plus the race-scope registration
block in game.js, net of the nine hand-written reset lines it replaces.
`js/game.js lines` 9675 → **9688** (+13) and `codeLines` 5535 → **5543** (+8): the registration block (four
registrants with their `on` filters and snapshots) replaces nine reset lines at seven sites.
Fragment: `ratchets.d/claude--scopes-race-6949.json`. Human step: `ratchet-raise` (Bryce's or the orchestrator's click).
## 2026-11-26 — claude/u42-ai-start: AiStart split from eager AiDrive (#6920 U4.2, #6960)

`(tree) eagerScripts` 297 → **298** (+1) and `eagerCodeBytes` +320 (the IIFE wrapper, the freeze list and the destructure in
`ai-drive.js`). `js/physics/ai-start.js` holds the AI launch plan and lap-1 calm policy, moved byte for byte out of the
1,789-line `ai-drive.js` so the #6884 B1 lap-1 headway tuning edits a ~50-line file. It must be eager, not lazy:
`AiDrive` is eager and binds `AiStart` at eval time, so a lazy file would throw a ReferenceError at boot. The same-length
wrapper through call-time reads would still need the file loaded. Verified move-only: `ai-spread` (bahrain, 10 laps, 3 seeds)
byte-identical before and after. Fragment: `ratchets.d/claude--u42-ai-start.json`. Human step: `ratchet-raise`.

## 2026-11-26 — claude/issue-6953-owner-commands: owner commands for core G state (#6953, #6920 U2.4)

`js/game.js gMembers` 274 → **276** (+2): `G.cmd` and `G.agentCtl` are the new owner-command objects; `state`, `frozen`, `paused`
and `skyViewOverride` become getter-only (a write is a TypeError / TS2540), so game.js owns the four writes. `js/game.js lines`
+8 and `codeLines` +7 (the two command objects, net of the four dropped setters); `js/agent/apex.js` lines -2 (park is one line).
`(tree) eagerCodeBytes` +33, inside its absorb. Fragment: `ratchets.d/claude--issue-6953-owner-commands.json`.

## 2026-11-26 — claude/issue-6944-u0r-ratchets: U0 counters registered as tree ratchets (#6920 U0.R, #6944)

`(tree) sourceSliceTests` seeded at **79**, `typeofGuards` at **2296** (with `absorb: 10`, Bryce 2026-11-26) and `gWrites` at **348**,
all `slack: 0`, shrink-only. Seeded with `--seed=<metric> --slack=0`, not raised: a new key is not a raise.
## 2026-11-26 — claude/issue-6822-shared-render-rules: shared render rules (#6822, #6607 rows 2+4, #6479 row 3)

`(tree) eagerCodeBytes` 4061221 → **4061540** (+319): `Assets.matScale` / `Assets.mipCount` and `PostCommon.sunShadowStrength` become the
one home in the EAGER shell (assets.js, post-common.js); the pasted copies they replace live in the deferred glx.js, wgx.js and
tsl-lit.js bundles, so the eager total can only grow. `(tree) assertPins` +2 and `assertPinsAll` +5: the new
`render-shared-rules.test.mjs` pins. glx.js lines 2937 → 2926. Fragment: `ratchets.d/claude--issue-6822-shared-render-rules.json`.
Human step: `ratchet-raise`.

## 2026-11-27 — claude/pocket-weekend-7042: POCKET WEEKEND preset (#7042, #6884 D4)

`(tree) eagerCodeBytes` 4053762 → **4055240** (+1478): `RaceSettings.pocketApply/pocketRestore/isPocket` and the sheet toggle
(`togglePocket`, `paintPocket`) live in the eager race-settings.js; the sheet is built at boot, so there is no lazy home. `(tree) shellNodes`
2335 → **2337** (+2): the `#rs-pocket` button and its `<small>`. Fragment: `ratchets.d/claude--pocket-weekend-7042.json`.
Human step: `ratchet-raise`.

`(tree) eagerCodeBytes` 4039481 → **4039508** (+27): `js/roster.js` is eager and lists every lazy file, so the new LAZY_LEARN file
`js/learn-drills/aero.js` (the Aero drill moved out of the lazy learn-door.js, #6997 U4.1b) costs one roster line; no eager script is added
and `eagerScripts` is unchanged. Fragment: `ratchets.d/claude--aero-drill-move-6997.json`.
Human step: `ratchet-raise`.
## 2026-11-27 — claude/frame-defaults-classifier-7141: frame defaults + one software-renderer classifier (#7141, #6479 rows 2+4)

`(tree) eagerCodeBytes` 4026247 → **4026864** (+617): `PostCommon.FRAME_DEFAULTS` / `frameDefault` / `isSoftwareRenderer` become the one home in
the EAGER post-common.js; the pasted defaults and regexes they replace live in the deferred glx.js, tlx.js and tsl-lit.js bundles, so the
eager total can only grow. `(tree) assertPins` +4 / `assertPinsAll` +6: `render-frame-defaults.test.mjs`. `(tree) rawGameReads` +1: its
producer scan reads game.js. Fragment: `ratchets.d/claude--frame-defaults-classifier-7141.json`. Human step: `ratchet-raise`.
## 2026-11-27 — PR #7193 (claude/career-refused-calendar-7069): #7069: career tally.starts keeps Race starts under each season's own calendar (+176 eager code bytes, career.js/save-migrate.js)

`(tree) eagerCodeBytes` 4026247 → **4026423** (+176). Deliberate raise past the absorb: `rolloverApply` stamps `tally.starts` and `cleanTally` keeps it, so "Race starts" no longer re-reads today's calendar; the eager shell had ~0 bytes of headroom.
Fragment: `ratchets.d/claude--career-refused-calendar-7069.json`.

## 2026-11-27 — PR #7262 (claude/racing-lines-drill-6559): Racing Lines apex-choice drill (#6559 step 10)

`(tree) typeofGuards` 2324 → **2327** (+3): `LinesDrill` is LAZY_LEARN and loads in bare VMs (learn-curriculum, drill-lines-vm), so its `AppearanceOpts`, `performance` and `DrillRegistry` reads are guarded; `learn-door.js` guards its `LinesDrill.define()` call (bundle order is not evaluation order). `(tree) eagerCodeBytes` +551: the `apex` mode lives in the eager `race-insights.js`. Within the absorbs (10 guards, 5000 B), so no label. Fragment: `ratchets.d/claude--racing-lines-drill-6559.json`.

## 2026-11-27 — claude/g-pace-7129: one `G.pace` member (#7129 a; #6483 row 1)

`js/game.js gMembers` 279 → **280** (+1, at slack 0): `G.pace`, PaceMath's vStd/aStd/vScale/k as ONE façade member (Bryce D2 b, on #6495) in place of the four #6483 proposed. A deliberate raise, Bryce's to accept (#7129: "at slack 0 the +1 is a Bryce raise"). Lowers in the same fragment: `(tree) eagerCodeBytes` −31, `typeofGuards` −3 (the `typeof PhysicsConsts` guards at the re-pointed vScale sites). Fragment: `ratchets.d/claude--g-pace-7129.json`.
## 2026-11-27 — PR #7279 (claude/tlx-post-rt-lifetimes-7229): TLX post render-target lifetimes (#7229, #7219 R5/R6/R7)

`(tree) assertPins` +8 / `assertPinsAll` +11, past the absorb of 5: the new `tests/unit/tlx-post-rt-lifetimes.test.mjs`. The pins are
the only node-side canaries for three live behaviours the CI gfx-probe (`--tlx-webgpu --lavapipe`, gpuErrors 0) cannot isolate:
R6 `cinemaPost` allocates no closure on its live path (no arrow, no `next(`, the two `cineA/cineB` swaps); R5 the capture RTs
(`cap8RT`, `fxaaCaptureRT`) shed only after `SHED_FRAMES` presents AND `CAP_HOLD_MS` (30000) since the last request, with the idle
reset ahead of the 8-bit early return and both `dropRT` sites; R7 the TAA history resize goes through `ctx.rtSetSize` so `rtResizes`
counts it. Trimming to the absorb would drop one of the three. Fragment: `ratchets.d/claude--tlx-post-rt-lifetimes-7229.json`.
Human step: `ratchet-raise`.

## 2026-11-30 — PR #7617 (claude/issue-7518-game-flags-scratch): game.js owned flags, joined menu build, per-step scratch (#7518, hunt #7515)

`(tree) eagerCodeBytes` 4042233 → **4042572** (+339). The base had 0 bytes of slack. M1+M2 bug fixes are +179: the joined menu build may fail, `carWarmed` generation token, `_menuGate.done` cleared beside `ready`, `_dlApi` nulled only for its own world. M3 per-step scratch is +160: indexed loops in `RaceControl.finishPending`/`finishDelay` and `samePartStyles`, and the render `fitFovY` option bag. The `applyLookShed` bag stays a literal: `post-fx-opts.test.mjs` forbids a `po.flareMul =` write, so the ceiling holds headroom. No cheaper form: `quali.order` is impure (`restoreFromSeason`); carWet-once and the indexed car loop are source-pinned by five suites, so both were dropped. `js/game.js lines`/`codeLines` +1, within the absorb. Fragment: `ratchets.d/claude--issue-7518-game-flags-scratch.json`. Human step: `ratchet-raise`.

## 2026-12-01 — PR #7949 (claude/career-save-7876): #7876 review: deleteSlot owns the live-pointer repoint now that load() is pure

`(tree) eagerCodeBytes` ceiling 4056565 → **4056693** (+128; re-measured after the 2026-12-01 deploy-tip sync, first measured 4052732 → 4052860). Deliberate raise past the absorb: the #7949 review blocker (career-ui.js:308 delete card, apex.js:972 `careerSlotDelete`): with `load()` pure, deleting the live career slot left the persisted `careerSlot` naming the deleted slot until the next boot, so `Career.deleteSlot` now repoints the live pointer to the slot `load()` lands on, pinned by `tests/unit/career-cross-tab.test.mjs`. Fragment: `ratchets.d/claude--career-save-7876.json`. Human step: `ratchet-raise`.

## 2026-12-04 — PR #8579 (claude/race-control-batch-8569): #8569 race-control batch (natural green, pit-lane give-back, guest penalty reason)

`(tree) eagerCodeBytes` 4013048 → **4013189** (+141), `(tree) assertPins` 8466 → **8467** (+1), `(tree) assertPinsAll` 10911 → **10912** (+1). The bytes are the three fixes themselves, all in eager modules: the GREEN reset of `flagAgeT`/`flagPeak` in the `RaceControl` lowering branch, the `!inPit(p)` freeze on the `createPassWatch` give-back countdown, and the host penalty reason `w` on the RESULT wire row (`game.js` reportResult and adopt, `results-sheet.js` `sourceOf`, `wire-schema.js` `RESULT_KEYS`). No cheaper form: each is a one-expression change at the site the hunt named, and comments are already trimmed to one short tag each. The pin is the guest results-sheet `assert.match` on the YOUR RACE card. Fragment: `ratchets.d/claude--race-control-batch-8569.json`. Human step: `ratchet-raise`.

## 2026-12-04 — PR #8660 (claude/7927-m1c-registry-fold): #7927 m1c, the circuit registry folds into core/def.js (shape B)

`(tree) eagerCodeBytes` 4033480 → **4033603** (+123, measured on #8643's head after its −1734 fragment; the stack is net −1611 against the deploy tip's ceiling 4035214). The bytes are the wrapper around a verbatim move: `DEFS`, `LIST`, `circuitPayloadResident`, `hydrate`, `SEASON` and `seasonIndex` leave `js/track/tracks.js` for `TrackDef.circuitRegistry(forgetPreviewCenterline)` in the eager `core/def.js`, and `Tracks` spreads its result into the export. The +123 is the function header, its return line and the spread call. No cheaper form: the first cut, a destructure, cost +238, and shape A (a new eager `core/registry.js`) costs a whole `eagerScripts` slot at 294/294. The pin is `tests/unit/track-registry.test.mjs`. Fragment: `ratchets.d/claude--7927-m1c-registry-fold.json`. Human step: `ratchet-raise` (orchestrator, D-042).

## 2026-12-05 — cursor/hud-layout-pack-146271: #7923 m7 HudLayoutPack eager carve

`(tree) eagerScripts` 294 → **295** (+1). The phone 150% packer moves into `js/ui/hud-layout-pack.js`, which loads before `hud-layout.js` so `HudLayout` can destructure `HudLayoutPack` at eval. eagerScripts is exact (slack 0, no absorb). Bryce, 11:10 PM PT Dec 5: "Yes, ratchet-raise eagerScripts 294 to 295 for #7923 m7" (https://github.com/brycejmurrin/f1-game/issues/7923#issuecomment-7453493025). Fragment: `ratchets.d/cursor--hud-layout-pack-146271.json`. Human step: `ratchet-raise`.

`(tree) eagerCodeBytes` 4026017 → **4026601** (+584). The verbatim move's net is the IIFE wrapper. Inside the 5000-byte absorb, so this metric is not a separate raise. `js/ui/hud-layout.js` lines 1448 → 1270 (−178) in the same fragment.

## 2026-12-07 — cursor/hud-fit-362b: #7923 m2a HudFit eager carve

`(tree) eagerScripts` 295 → **296** (+1). The wide fit pass moves into `js/ui/hud-fit.js`, which loads before `hud.js` so `GameHud.create` can call `HudFit.create` at eval. eagerScripts is exact (slack 0, no absorb). The same carve wave already raised this slot once for HudLayoutPack (#7923 m7, Bryce 11:10 PM PT Dec 5: https://github.com/brycejmurrin/f1-game/issues/7923#issuecomment-7453493025). Fragment: `ratchets.d/cursor--hud-fit-362b.json`. Human step: `ratchet-raise`.

`(tree) eagerCodeBytes` 4021411 → **4023859** (+2448). The verbatim move's net is the IIFE wrapper plus the `fitLets` prefixes a strict script needs so the shared lets stay one binding (the fit's own `const live` is the CSS zoom, so the bag cannot share that name). Inside the 5000-byte absorb, so this metric is not a separate raise. `js/ui/hud.js` lines 2258 → 1506 and codeLines 1447 → 1000 in the same fragment.

## 2026-12-10 — PR #<n> (cursor/lastout-chip-hud-tables-c974): LAST OUT tower part and ARRANGE selector (#10466)

`(tree) eagerCodeBytes` 4058557 → **4058580** (+23). Deliberate raise past the absorb: the timing-tower `lastout` part and the ARRANGE editor's `#hud-lastout` box selector in the eager HUD scripts. The +23 sits inside the 5000-byte absorb, so this is not a `ratchet-raise`. Fragment: `ratchets.d/cursor--lastout-chip-hud-tables-c974.json`.

## 2026-12-12 — PR #11433 (claude/race-sessions-batch-11262): #11262 B2+B3 fixes

`(tree) eagerCodeBytes` 4085129 → **4085548** (+419). Deliberate raise past the absorb: two eager bug fixes. `js/race/setup-trial-session.js` (+220) hands a refused start's team, flow and session back, so Time Trial mode no longer leaks. `js/race/forecast.js` (+199) times a re-targeted local arc off its lap mean, which matters on a mixed-direction "wet" re-target (about 10 s). Orchestrator decision under Bryce's chat delegation, about 12:28 PT: https://github.com/brycejmurrin/f1-game/issues/11262#issuecomment-7659299491. Fragment: `ratchets.d/claude--race-sessions-batch-11262.json`. Human step: `ratchet-raise`.

## 2026-12-14 — PR #<n> (claude/ui-shell-u1-u3-11854): #11854 UI shell rebuild U1-U3

`(tree) shellNodes` 2357 → **2358** (+1). Deliberate raise: the static `<button id="mb-learn">` in `#menu-explore` (#11854 U1). `js/ui/title-menu.js` now fetches the shell's door instead of building it after the grid paints, so LEARN no longer lands late under the thumb. Human step: `ratchet-raise`.
`(tree) assertPins` 8700 → **8703** (+3) and `(tree) assertPinsAll` 11274 → **11277** (+3). The issue's Done-when asserts: two `font-size: max(16px` CSS pins in the new `tests/unit/screen-arranger-ios-zoom.test.mjs` (U3) and the `#mb-learn` shell pin in `tests/unit/title-menu-even.test.mjs` (U1). Inside the 5-pin absorb.
`(tree) eagerCodeBytes` 4093225 → **4093802** (+577). `js/ui/setting-deps.js` `watch()` (per-screen observers instead of one on `documentElement`, U2), the older-shell fallback around the static door, and `TitleMenu.openLesson` (the door's owner API that `LearnDoor.reopen` now calls, so learn-door.js no longer names an id inside `#overlay`) in `title-menu.js`. Inside the 5000-byte absorb. Fragment: `ratchets.d/claude--ui-shell-u1-u3-11854.json`.
## 2026-12-14 — PR #12022 (cursor/harness-wave2-rules-drift-3da2): harness wave 2 gate-card readonly CreateAgent tests

`(tree) assertPins` 8700 → **8703** (+3). The +3 is `tests/unit/cursor-agents.test.mjs` and `tests/unit/agent-surface.test.mjs` flipping the Cursor gate cards to require `readonly: true` and `CreateAgent` wording instead of forbidding Task-era `readonly` (DAD batch-1 harness audit). Inside the 5-pin absorb, so no `ratchet-raise` label.
`(tree) assertPinsAll` 11275 → **11276** (+1). The extra pin is the new `assert.match(…CreateAgent…)` on each gate card in `cursor-agents.test.mjs`. Inside the 5-pin absorb.
Fragment: `ratchets.d/cursor--harness-wave2-rules-drift-3da2.json`.

## 2026-12-14 — PR #12120 (cursor/tlx-post-fallback-hoist-26dd): #12102 hoist six frozen fallback constants in tlx-post present()

`js/render/three/tlx-post.js lines` 1944 → **1950** (+6). Deliberate raise past the absorb: six `Object.freeze` module defaults replace per-frame `F.* || […]` literals when the frame lacks sun/eye/sky vectors (#12102).
`(tree) assertPins` 8710 → **8711** (+1). Deliberate raise past the absorb: one source pin in `tests/unit/tlx-recovery-lifecycle.test.mjs` that forbids regressing to per-frame fallback arrays.
`(tree) assertPinsAll` 11284 → **11286** (+2). The same test's `doesNotMatch`/`match` pair; inside the 5-pin absorb.
Fragment: `ratchets.d/cursor--tlx-post-fallback-hoist-26dd.json`.

## 2026-12-16 — PR #12672 (codex/class-studio): playable F2, F3 and GT cars (pick A, #12672); payback #12725

Measured on 7ab5201a merged with tip 0529c9e7 (net, whole PR). Bryce's `ratchet-raise` (2026-12-16 09:49Z) was first recorded as `eagerCodeBytes` +1756 and game.js +1/+2; Bryce approved the full raise below through the orchestrator's AskUserQuestion (~16:30Z, recorded in #12672 comment 7778117929), which is the class feature's eager integration.
`(tree) eagerCodeBytes` 4097973 → **4103526** (+5553). The eager hooks the lazy `car-studio/` modules plug into: game.js +2098 (class drive hooks in `updateCar`/longitudinal/bicycle for six-speed gearing, braking, coast, lock and aero; `classOn()`/`raceModel()` gate; per-class parts owner; player model draw), `js/garage/setup-camera.js` +1526 (lazy model-picker loader, bay concept preview and departure), `js/car/car-draw.js` +641 (class body shadow, decals and cockpit), `js/garage/setup-sheet.js` +472 (per-model paint catalogue swap), the rest ≤ 175 each (vantage seat, save schema, settings export, custom liveries, select screen, player-forces, brake-cue, store, car-mesh). Payback: #12725.
`js/game.js codeLines` 5570 → **5594** (+24); `lines` 9700 → **9729** (+29). The same game.js hooks.
`css/hud.css codeLines` 2363 → **2365** (+2); `lines` 2648 → **2651** (+3). The `data-powertrain` HUD rule: no energy or overtake readout on F2/F3/GT, no aero readout on GT's fixed wing.
`js/audio/engine.js lines` 2662 → **2663** (+1). Class powertrain engine sound: pitch, six-speed top gear, no ERS regen or hybrid layer.
`js/ui/select-screen.js lines` 1465 → **1466** (+1). The picked class name on the Race Settings car button and its label.
The earlier `js/car/car3d.js lines` +14 row is dropped: the merged tree needs no car3d raise.
Fragment: `ratchets.d/codex--class-studio.json`.
## 2026-12-16 — PR #12767 (cursor/hunt-12620-quit-stall-96e9): Refs #12620 Q1–Q2 quit guard and stallWatch(null)

`(tree) eagerCodeBytes` 4095912 → **4096215** (+303). Inside the 5000-byte absorb: the 180 s `MenuTeardown` guard clears `quitInProgress` and carried quit tails after `performance.now()` reaches the deadline (re-arms for the remaining delay when the host clock lags); `LoopHealth.stallWatch(null)` removes the storage key so auto default is restored. Fragment: `ratchets.d/cursor--hunt-12620-quit-stall-96e9.json`.
## 2026-12-17 — PR #13334 (claude/phone-commands-13328): #13328 Bryce's phone commands

`(tree) assertPins` 8794 → **8806** (+12) and `(tree) assertPinsAll` 11408 → **11421** (+13). The new tests for `orch-successor.mjs` (+5), `status-board.mjs` statusCard (+4), `orch-cycle.mjs` trainCard (+2) and `orch-restore.mjs` asks (+1) pin the printed card and prompt lines: those lines ARE the output Bryce reads on his phone, so the text is the behaviour. Fragment: `ratchets.d/claude--phone-commands-13328.json`.

## 2026-12-17 — PR #13397 (cursor/queue-depth-serial-gets-13118): Refs #13118 — parallel queue-depth job GETs and --interval guard

`(tree) assertPins` 8818 → **8819** (+1). Deliberate raise past the absorb: one behaviour test for `REQUEST_CONCURRENCY` batch waves in `tests/unit/queue-depth.test.mjs` (#13118).
`(tree) assertPinsAll` 11440 → **11441** (+1). The same test file’s CLI and batching cases.
Fragment: `ratchets.d/cursor--queue-depth-serial-gets-13118.json`.
## 2026-12-17 — PR #13396 (cursor/check-status-hints-13040): Refs #13040 check-status output fixes

`(tree) assertPins` 8818 → **8819** (+1). Deliberate raise past the absorb: unit cases for merged PR push hint, `pr.head.ref` on the PR line, and `liveVerdict` shallow compare fallback in `tests/unit/check-status.test.mjs`.
`(tree) assertPinsAll` 11440 → **11441** (+1). Same test file assertions; inside the 5-pin absorb.
Fragment: `ratchets.d/cursor--check-status-hints-13040.json`.

## 2026-12-18 — PR #13542 (cursor/lazy-bundles-swallow-errors-7207): #13510 lazy-bundles swallowed-error logs and apply/BridgeLink catch

`(tree) assertPins` 8884 → **8885** (+1). Deliberate raise past the absorb: two VM behaviour tests in `tests/unit/lazy-bundles-load-memos.test.mjs` for `applyLightTuneIfReady` throws and BridgeLink door `.catch` (#13510 m1/m2).
`(tree) assertPinsAll` 11517 → **11518** (+1). The same tests' warn/text/unhandled-rejection assertions.
`(tree) eagerCodeBytes` 4119143 → **4119610** (+467). Error logging on lighting/garage/saves load rejects; `try/catch` around `applyLightTuneIfReady`; BridgeLink door `.catch` in `js/core/lazy-bundles.js`.
Fragment: `ratchets.d/cursor--lazy-bundles-swallow-errors-7207.json`.
## 2026-12-17 — PR #13512 (cursor/pause-landscape-heading-e211): #13411 landscape PAUSED label regression pin

`css/overlays.css lines` 2047 → **2056** (+9). Deliberate raise past the absorb: compact `#pm-race-context::before` PAUSED label and comment on the phone pause card (#13411).
`(tree) assertPins` 8879 → **8880** (+1). Deliberate raise past the absorb: source pin that the landscape status cell exposes a PAUSED label while `.sheet-head` stays hidden.
`(tree) assertPinsAll` 11512 → **11513** (+1). The same assertion in `tests/unit/pause-hud-layout.test.mjs`.
Fragment: `ratchets.d/cursor--pause-landscape-heading-e211.json`.
`(tree) assertPins` 8905 → **8909** (+4). Deliberate raise past the absorb: the lane-contract tests pin the brief ADOPT line, the bare ship-pr/send forms and the widened tooling-fast route (`tests/unit/brief-r2.test.mjs` +2, `tests/unit/lane-contract.test.mjs` +1, `tests/unit/tooling-fast-widen.test.mjs` +1; #13433).
`(tree) assertPinsAll` 11545 → **11550** (+5). The same assertions counted with their non-pin siblings (#13433).
Fragment: `ratchets.d/claude--r10-lane-contract.json`.

## 2026-12-19 — PR #13883 (claude/ratchet-pins-13547): #13547 seed pureScanFiles and jsSourcePins (Retro H5)

`(tree) pureScanFiles` new → **80** (slack 0, no absorb). tests/unit files that read js/ or css/ text and run none of it (`node tools/check/tree-counts.mjs --offenders`).
`(tree) jsSourcePins` new → **3140** (slack 0, no absorb). Pin-shaped asserts whose subject is a js/ read. Both shrink-only; `assertPinsAll` stays for history. The daily fold now runs `--update --lower-only` after `--fold`, so a drop locks in (Retro H2).

## 2026-12-19 — PR #13914 (claude/monaco-tunnel-audio-13572): #13572 Monaco tunnel send

`(tree) eagerCodeBytes` 4160753 → **4160880** (+127). The generated boot roster lists the new lazy module `js/audio/tunnel-send.js` (+80; no extraction removes a roster path) and `js/core/lazy-bundles.js` gains its one-line live-G bind (+47). Orchestrator pick A under Bryce's grant, with `ratchet-raise` (#13572 comment 7866149775).
## 2026-12-19 — PR (claude/lamp-streak-13587): #13587 wet-night lamp streaks (TLX)

`js/render/three/tsl-lit.js lines` 3455 → **3459** (+4), `(tree) eagerCodeBytes` 4047789 → **4047824** (+35), `(tree) typeofGuards` 2362 → **2364** (+2). Within the commit hook's absorb: tsl-lit's three LampStreak hook lines, the generated sw.js render list naming the new deferred `js/render/shared/lamp-streak.js`, and its two optional-global guards (`LampStreak`, `PerfGov`). Orchestrator ruling (a) on #13587.
Fragment: `ratchets.d/claude--lamp-streak-13587.json`.

## 2026-12-20 — PR (cursor/car-effects-14052-da3c): carEffects brake-ring exports (#14052)

`js/agent/apex.js codeLines` 1655 → **1659** (+4). `carEffects()` reports `CarWheels` brake-ring gate and emissive/alpha ramp instead of a copied threshold.
`js/agent/apex.js lines` 2378 → **2383** (+5). Same hook seam for #14037 member 3.
`(tree) eagerCodeBytes` 4055466 → **4055790** (+324). Exported `brakeRingOk` / ramp helpers on `CarWheels` and the matching `carEffects` fields; no extraction removes a eager path.
Fragment: `ratchets.d/cursor--car-effects-14052-da3c.json`.

## 2026-12-25 — PR #<n> (cursor/ers-parts-14968-5848): #14968 ERS regen axes, garage battery chips, unit tests

`(tree) assertPinsAll` 11645 → **11647** (+2). Deliberate raise past the absorb: #14968 R4/R5/R6 unit pins in parts-copy and factory-parts-parity.
`(tree) eagerCodeBytes` 4096558 → **4096980** (+422). Deliberate raise past the absorb: explicit ERS regen axes in parts.js and BOOST/OT/RECOVERY chips in setup-sheet.js (#14968).
Fragment: `ratchets.d/cursor--ers-parts-14968-5848.json`.

## 2026-12-25 — PR #15135 (cursor/desktop-hover-data-chips-garage-14953-c950): #14953 desktop hover fills

`css/carsetup.css lines` +7 (fragment). Fine-pointer hover for garage tabs, options, and livery editor controls (#14953).
`css/data.css lines` +7 (fragment). Data Hub chip/transport/tab hover scoped above `background:none` (#14953).
Four cascade tests in `hud-feel.test.mjs` cover hover rules; no `jsSourcePins` / `pureScanFiles` growth after dropping the comment-only test.
Fragment: `ratchets.d/cursor--desktop-hover-data-chips-garage-14953-c950.json`.
## 2026-12-25 — PR #<n> (cursor/garage-wheel-designer-menu-14956-1822): #14956 menu-nav carsetup wheel guard, proportional garage zoom, designer ctx menu under td-zoom

`(tree) eagerCodeBytes` 4096558 → **4097058** (+500). Deliberate raise past the absorb: setupWheelZoomMul helper and showCtx zoom/offset math in eager js/.
Fragment: `ratchets.d/cursor--garage-wheel-designer-menu-14956-1822.json`.

## 2026-12-31 — PR #16085 (claude/garage-room-16029): #16029 R1, R2, R3, R7 garage list room on a phone held sideways

`css/carsetup.css lines` 2229 → **2283** (+54). One landscape-phone block folds four chrome rows into two, so the list grows from 189 to 243 px at UI 100.
`(tree) eagerCodeBytes` 4142048 → **4142252** (+204). Apply and delete questions name the setup; the camera drawer joins ScrollFade.
Fragment: `ratchets.d/claude--garage-room-16029.json`.

## 2026-12-31 — PR #16240 (cursor/photo-studio-fit-16188): REVIEW frame FOV/crop framing (#16188)

`js/ui/photo-studio-ui.js lines` 1232 → **1248** (+16). Deliberate raise past the absorb: frameFovY (focal-length render match), frameAimPane (export crop ∩ free pane), paintedRect helper and GarageExperience.freePane wiring for car side offset.
`(tree) typeofGuards` 2409 → **2412** (+3). Deliberate raise past the absorb: CssZoom, GarageExperience, and PhotoStudio guards on the framing helpers.
Fragment: `ratchets.d/cursor--photo-studio-fit-16188.json`.
## 2026-12-31 — PR #16151 (cursor/learn-hint-contrast-16082-00ee): #16082 M1 LEARN scroll hint without scrolling

`(tree) eagerCodeBytes` 4162396 → **4162403** (+7). Deliberate raise past the absorb: js/ui/scroll-fade.js watches #learn; js/ui/learn-door.js calls ScrollFade.refresh on open and lesson list ↔ lesson.
`(tree) jsSourcePins` 3109 → **3110** (+1). Deliberate raise past the absorb: tests/unit/scroll-fade-scoped.test.mjs pins #learn in SCREENS with assert.ok (repo pin policy).
Fragment: `ratchets.d/cursor--learn-hint-contrast-16082-00ee.json`.
