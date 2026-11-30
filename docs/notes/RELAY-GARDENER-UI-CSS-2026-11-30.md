Kind: design

Gardener plan (SURVEY, skill `gardener`) for `js/ui/` and `css/`, on deploy tip `3f87fef6` (2026-11-30 02:43 PT; the brief named `fdabaa92`, and `3f87fef6` was the tip when this survey started). Structure debt only; bugs go to their own issues. This is a staging list that closes when every row is handed off (D-059). A CARVE starts only on Bryce's `ready` on a sub-issue or a `decision:` comment here.

**Prior art, re-measured.** #6548 (2026-11-25): items 1 (metrics block → fonts-hud.css), 2 (TrackMaps DRS/elev helpers), 3 (per-file ratchet rows), 5 (`Dom.isDesktop`), 8 (0.12s → `--dur-1`) and 12 (`--ink-on-accent`/`--ink-black`) have LANDED (#7051–#7054, #7208). Item 6 (res-row/PODIUM) has mostly landed; its remainder is row 11. Item 7 is partial; its remainder is the js/net/lobby-roster note under **Seen outside the slice**. Item 4 landed in data.css, and its tree-wide remainder is row 4. Item 10 has a ladder (`tokens.css:740-761`, 22 names), but only 34 of 112 `z-index` declarations use it; that is row 9. Item 11's seam was carved in-file (#7053).
**Known, not re-reported:** #7344 (Gardener js/ui 2026-11-27: HudWrite, HudFit, `--ui-scale` readers, `Dom.h`, settings-spec, photo-library, typeof guards, `clamp01` names, `thisDesktop`/`buttonProfileDesktop`); #7401 (UI-shell architecture: load-order checks, the settings→HUD apply path, screen state, the two HUD tables, **phase 13 one viewport reader**, §6 HUD CSS over layers, `!important` counts, two breakpoint systems); #6455 rows (light-theme block written twice, breakpoint drift, the `byId` copies, `_vpNow`); the UiShape (#7259) and HudLayout.WIDGETS (#7236) landings; hunts #7660 #7662 #7663 #7664 #7665; plans #7668 #7670; UI survey #7694.
**Census** (`node tools/check/ratchets.mjs --json`): slack 0 on css `carsetup` 2118, `data` 1633, `hud` 2545 / code 2277, `overlays` 2048, `tuner` 1565; js/ui `hud.js` 2236 / code 1433, `hud-layout.js` 1311, `photo-studio-ui.js` 1270, `select-screen.js` 1447, `settings-export-body.js` 1291; tree `cssClasses` 670, `rawColor` 275, `rawColorDistinct` 177, `rawSpacing` 302, `eagerScripts` 295 and `eagerCodeBytes` (exact). So a carve adds no class, no eager file and no raw colour.
**Open-PR files in the slice (Collides):** #7692 (for #7675) → `css/overlays.css`, `css/touch-button-colors.css`, `css/watch-transport.css`. #7696's worker → `js/ui/loading-card.js`, `js/ui/loading-screen.js`. No other open PR touches `js/ui/` or `css/` (`pulls/{n}/files` over every open PR).
**Verification.** `finding-verifier` re-read 15 claims on `3f87fef6`: 13 CONFIRMED (several with extra sites, used below) and 2 REFUTED on counts, which are corrected below. Rows marked PLAUSIBLE were not verified.

## Ranked checklist (payoff ÷ risk)

- [ ] **1. Focus target written four ways (`menu-nav` / `modal` / `screen-arranger` / `pad-menu`)**
  - What/where: `js/ui/menu-nav.js:40` `FOCUSABLE` is repeated byte-for-byte as `FOCUSABLE_FALLBACK` at `js/ui/modal.js:204` (read through `focusableSel()` :206). Two predicates answer "can focus land here": `modal.js:208` `usable()` (disabled, aria-hidden, `UiLayers.shown`) and `js/ui/screen-arranger.js:14-17` `restoreFocus`'s own `focusable()` (isConnected, disabled, getClientRects, `closest('[hidden],[inert],dialog:not([open]),[aria-disabled]')`) over a third selector, `"button,select,input,summary,[tabindex]"`. A fourth selector is `js/input/pad-menu.js:65` `FRAME_FOCUSABLE`.
  - Hurts: a pad, Tab and Escape-restore can disagree on what is focusable. #7401 lists focus ownership as not covered; this is that seam.
  - Shape: export one `MenuNav.usable(el)` next to `FOCUSABLE`. modal drops its string copy (it already reads `MenuNav.FOCUSABLE` lazily), and screen-arranger calls both. pad-menu's frame list stays separate (iframe scope) unless Bryce says otherwise.
  - PRs: 1. Pin first: a table of elements (disabled, aria-hidden, `[hidden]` ancestor, inert, `tabindex=-1`, zero-rect, closed `<dialog>`) through each of the three predicates as they are today. Where they disagree, record it and leave the choice to Bryce.
  - Risk: low-med (focus restore on the arranger).
  - Evidence: `lsp_symbols focusable` → menu-nav.js:40, modal.js:204/206, screen-arranger.js:15, pad-menu.js:65; `lsp_references MenuNav.FOCUSABLE` = 4 refs / 3 files (menu-nav def, modal.js:206, pad-menu.js:250 ×2).
  - Collides: none.
- [ ] **2. Safe-area insets parsed by hand at 18 sites in 8 files**
  - What/where: `parseFloat(getComputedStyle(..).getPropertyValue("--sal|--sat|--sar|--sab")) || 0`:
    - `js/ui/dock-layout.js:103-106`;
    - `hud-layout.js:436-438`;
    - `hud-radio-lane.js:90-91, :328`;
    - `hud.js:653, :943, :1006, :1226, :1335, :1461`;
    - `screen-placement.js:99`;
    - `thumb-trainer.js:254`;
    - `js/agent/apex-bridge.js:314`.
  - The copies differ: `hud.js:943` alone keeps a value only if `Number.isFinite(v) && v >= 0`; every other site does `|| 0`. The try/catch guards differ too.
  - Hurts: the inset rule (the notch on Bryce's iPhone) has no one home. #7401 phase 13 plans a viewport reader but not an inset reader.
  - Shape: `Dom.safeInsets(root?) → {l,t,r,b}` in `dom.js` (eager, so no new file) with one guard. Then re-point one directory per PR; hud.js goes last.
  - PRs: 2 (non-HUD files, then hud.js + hud-radio-lane). Pin first: a VM table with the vars unset, `"12px"`, `"-3px"` and `"NaN"`, through each copy, recording the `:943` split.
  - Frees: about 10 hud.js lines (slack 0).
  - Risk: low.
  - Evidence: grep `"--sa[ltrb]"` over js/ = 18 sites / 8 files (a CSS custom-property string, so LSP has no symbol for it); verifier CONFIRMED.
  - Collides: none.
- [ ] **3. Add the missed viewport readers and subscriptions to #7401 phase 13 (scope note, not a new carve)**
  - What/where: phase 13 names `hud.js`, `hud-layout.js`, `hud-arrange.js` and `sheet-shape.js`. Five more private `clientWidth || innerWidth` readers: `dock-layout.js:107-109`, `screen-arranger.js:105`, `screen-placement.js:98`, `thumb-trainer.js:253`, `menu-nav.js:651`.
  - The copies differ: `dock-layout` falls back to a literal 390×844 when there is no `window`. Three use `> 0` and the rest use `||`.
  - `visualViewport` resize is subscribed 6 times: `dock-layout.js:417`, `hud-arrange.js:814` (+ scroll :815), `scale.js:267`, `sheet-shape.js:826`, `ui-shape.js:18`; hud.js keeps its own window listeners.
  - Shape: phase 13's `UiShape.viewport()` takes these 5 too, and a `UiShape.onViewport(cb)` replaces the 6 subscriptions in a follow-on PR.
  - Pin first: phase 13's viewport matrix plus the no-window case (the 390×844 literal).
  - Risk: low. Collides: none.
  - Evidence: `lsp_references GameHud.vp` = 5 refs / 3 files (the only shared reader). The other readers are text matches (`documentElement.clientWidth` has no symbol); verifier CONFIRMED all locations.
- [ ] **4. `selected chip` body still repeated 11× across 4 sheets (the #6548 item 4 remainder)**
  - What/where: `background: var(--plate-on); border-color: var(--red); color: var(--text)` at:
    - `css/data.css:764` (the landed `:is()`);
    - `overlays.css:490, :494, :498, :501, :1975`;
    - `photo-studio.css:83`;
    - `tuner.css:339, :438, :726, :747`.
  - Shape: join each file's copies into one `:is()` placed at the earliest site, the same rule as #6548 item 4 (keep later overrides winning). No new class (cssClasses slack 0). A cross-file shared rule would need one layer, so stay per file.
  - PRs: tuner + photo-studio now; overlays after #7692 lands.
  - Frees: about 6 lines on tuner.css (slack 0).
  - Pin first: a css-text test that each file has one rule carrying the body, before any later override in that file.
  - Risk: low.
  - Evidence: a multiline grep of the body = 11 (verifier REFUTED the first 2+5+1+4 split; data.css has 1).
  - Collides: #7692 (overlays.css).
- [ ] **5. `tuner.css` re-opens `@layer components` six times**
  - What/where: `css/tuner.css:1, :1405, :1434, :1451, :1477, :1500`, plus one `@layer hud` block at `:1421`, which the comment at :1411 says exists to beat hud.css's `#pc-toggle`.
  - Shape: fold the five re-opens into the first block, keeping their source order, since order within a layer decides ties. Keep the `hud` block and its comment. No cross-layer move; #7401 D3 owns that question.
  - Frees: about 8-10 lines on a slack-0 file.
  - Pin first: a test that extracts the tuner rules in cascade order (selector + declarations) before and after.
  - Risk: low.
  - Evidence: grep `^\s*@layer` css/tuner.css; verifier CONFIRMED.
  - Collides: none.
- [ ] **6. Garage dock chips written twice (`#cs-cam`/`#cs-photo` vs `#cs-aero`)**: structural half of #7694 row 2
  - What/where: `css/carsetup.css:1324` and `:1503` both carry `padding: 0 10px; border-radius: var(--r-sm); background: var(--plate-opaque); border: 1px solid var(--card-line); margin:0; display:flex; gap:6px`, and the same "no backdrop-filter" comment word for word. Font, weight and justify differ. `#cs-stack` overrides at `:1465-1466` restate parts of both.
  - Hurts: two docks hand-placed with `position:absolute` (10 in this file) and no shared chip rule. The #7694 overlap gets fixed in two places.
  - Shape: one `:is(#cs-cam, #cs-photo, #cs-aero)` chip-chrome rule at the earliest site. Each id keeps only what differs. No new class.
  - Frees: about 10 lines on carsetup.css (slack 0), which gives the #7694 row 2 fix room.
  - Pin first: the computed style of the three chips in the garage (CI spec) before and after.
  - Risk: low.
  - Evidence: verifier CONFIRMED the shared declarations.
  - Collides: none (do it before or with the #7694 row 2 fix).
- [ ] **7. Disclosure (`<summary>`) styling spelled per sheet**: candidate structural cause of #7694 row 10
  - What/where: `::-webkit-details-marker` is hidden on 11 lines in 9 sheets (data, race-setup, tuner, watch-transport, career ×2, settings ×2, experience, garage-experience). Hand-drawn `"\25BE"` carets appear at race-setup.css:686, tuner.css:618/1252, career.css:765/852, settings-controls.css:613 and garage-experience.css:117. components.css has no shared disclosure rule. `settings-controls.css:610-614` draws `::before` and sets `::after{content:none}`, a third convention.
  - Hurts: each new `<details>` picks a convention. The doubled arrow in #7694 row 10 (settingscontrols, settingsfiles) is one marker plus one custom caret, and the static trace did not find which rule leaves the native marker on. NEEDS-BROWSER for that site.
  - Shape: one zero-specificity `:where(details > summary)` rule in components.css (`list-style:none` + the webkit marker + one caret pseudo + `[open]` flip), then drop the per-sheet copies one file per PR. No new class.
  - Pin first: a css lint that every rule giving `summary::before/::after` a `content` also has `list-style:none` in scope.
  - Risk: low-med (the caret glyph and position move to one place).
  - Evidence: grep counts; verifier CONFIRMED (no unguarded site found statically).
  - Collides: #7692 (watch-transport.css). Skip that file until it lands.
- [ ] **8. `--plate-opaque` is translucent**: the token-level cause of the see-through rows in #7694 (2, 4, likely 3). This is a DECISION row.
  - What/where: `css/tokens.css:525` `--plate-opaque: color-mix(in oklab, var(--carbon) 74%, transparent)`. It is 74% in the dark default and `:973`; 86% light (`:844`, `:870`); 98% at `:946`/`:992`. It is read at 39 sites in 21 sheets, including `#ld-card` (`loading.css:35, :91`) and the garage dock chips (`carsetup.css:1330, :1508`).
  - Two families name a "surface": `--plate*` and `--surf-N`. Plus `--panel`.
  - Hurts: the name promises opaque, so a sheet that needs to hide the menu behind it picks it and ghosts over the canvas/menu. #7694 rows 2 (garage dock) and 4 (`#ld-card`) read it directly. #7694 row 3 `#standings` (`dialogs.css:60`) sets only `--sheet-w` and takes the `.sheet` fill (PLAUSIBLE same family). The #7694 row 1 dev-tools button (`data.css:214`, `position:absolute`, no background of its own) is the same shape. Its comment at `:206-207` cites an `!important` the rule no longer has (stale).
  - Shape: (a) neutral carve: rename `--plate-opaque` → a name that says what it is (e.g. `--plate-dense`) across the 39 sites, one PR, value unchanged. (b) For Bryce: should the floating sheets (#7694 rows 1-4) use a truly opaque surface (`--surf-3`), or stay glassy over the scene? (b) is a look change, so it rides the #7694 fix, never a gardener carve.
  - Pin first: a css test listing every `var(--plate-opaque)` reader, so the rename is mechanical.
  - Risk: (a) none; (b) visible.
  - Evidence: grep `var(--plate-opaque)` css/ = 39 / 21 files; verifier CONFIRMED.
  - Collides: #7692 (overlays.css sites). Run (a) after it lands.
- [ ] **9. z-index ladder adopted by a third of declarations (the #6548 item 10 remainder)**
  - What/where: 112 `z-index:` declarations in 25 sheets. 34 read `var(--z-*)`, 77 are numeric literals. The ladder is `tokens.css:740-761` (22 names, `--z-transport` 24 … `--z-arranger` 2147483646).
  - Shape: re-point only the literals equal to a ladder value (≥ 24) to its name. Local 1/2/3/-1 stay literal (the #6548 rule). One PR per 3-4 sheets.
  - Pin first: a css test that no literal ≥ 24 equals a ladder value, which ratchets the count down.
  - Risk: none (value-equal).
  - Evidence: node count over css/*.css (verifier, REFUTED the first 134/69 figure).
  - Collides: #7692 for overlays.css.
- [ ] **10. Transition durations 0.14s ×16 and 0.15s ×7 have no token**
  - What/where: `0.14s` appears in components.css ×12, tokens.css ×3 and select.css ×1. `0.15s` appears in career.css ×5, carsetup.css ×1 and data.css ×1. The tokens are `--dur-1` 120ms, `--dur-3` 320ms, `--dur-4` 600ms, `--dur-draw` 1400ms (`tokens.css:657-660`); there is no `--dur-2`.
  - Shape: add `--dur-2: 140ms` and re-point the 0.14s literals (value-neutral). 0.15s → 0.14s is a feel change, so it needs Bryce's call (record only).
  - Pin first: extend the #6548 item 8 test (no raw `0.14s` outside tokens.css).
  - Risk: none.
  - Evidence: grep; verifier CONFIRMED.
  - Collides: none.
- [ ] **11. results-sheet: four hand-built label/value pairs beside `buildRow` (the #6548 item 6 remainder)**
  - What/where: `js/ui/results-sheet.js:490-491, :677-679, :702-704, :722-725` each build a `res-name` + `res-pts` span pair with `style.width = "auto"`. `buildRow` (`:22`) is shared with `quali-sheet.js:43`.
  - Shape: a local `pair(label, value, {color})` in results-sheet.js (lazy bundle, so no eager bytes).
  - Pin first: an outerHTML snapshot of the TT head/ghost/medal block and the `:490` row.
  - Risk: low.
  - Evidence: `lsp_symbols PODIUM` = 1 def (results-sheet.js:13); `buildRow` refs per verifier.
  - Collides: none.
- [ ] **12. Small tidies (one small PR each)**
  - (a) `js/ui/select-screen.js:1402-1404` forwards `drsZoneWraps`/`drsZoneLapMetre`/`drsZoneRangeHtml` to TrackMaps. The only consumer is `tests/unit/select-screen-fixes.test.mjs:283-285`, which calls two of them; `drsZoneLapMetre` has none. Re-point the test to `TrackMaps.*` and drop the three, which frees 3 lines on a slack-0 file.
  - (b) Body-class probes that bypass `Dom.isDesktop` (`dom.js:68`): `hud-layout.js:843, :908` `has("desktop")` (`has` :273) and `hud-layout-editor.js:54-56` `h("desktop")`. The rest of hud-layout already calls `Dom.isDesktop(doc)` (:196, :668, :759). Pin the hud-layout-editor hidden-reason table for touch cockpit and helmet.
  - (c) The `data.css:206-207` comment cites an `!important` that the rule below it does not have. Fix the comment with item 8.
  - Evidence: `lsp_references` on the three forwarders (verifier CONFIRMED); grep `"desktop"` for (b).

**Seen outside the slice (not ranked):** `js/net/lobby-roster.js:90` `rgb3` and `:95` `cleanLivery` are a third livery sanitiser beside `settings-export.js:486/:527`. They are not identical: the lobby copy checks `length === 3` where settings-export checks `>= 3`. `lsp_symbols cleanLivery` = 3 defs. This is the #6548 item 7 remainder; it belongs to a js/net plan. The hunt #7662 owns net bugs.

**Dropped (do not re-file):**
- The light-theme token body written twice (`tokens.css:836-844` and `:862-870`): known #6455.
- Breakpoint off-by-one spellings (699/700, 760/761, 519/520 vs 500): known #6455 breakpoint drift and #7401 §6 (two breakpoint systems); re-measured, still stands.
- `!important` counts and HUD rules in two layers: #7401 §6.
- Per-screen ids styled from many sheets (`#carsetup` in 10, `#select` 9): #7401 §5 (shared DOM ownership).
- Dead selectors: none. All 670 classes have a token hit in js/ or index.html; string-built prefixes `adv-`, `res-`, `pm-files-`, `ps-look-`. Tokens defined and never read: none. `--surf-0` and `--fs-body` read but undefined: #7675 / #7692. `--ov-*` in screen-arranger.css:41-47 comes from the OBS page.
- #7694 row 11 (Data Hub left column) and row 6 (appearance tile clip): no structural cause found statically.

## Not covered
- js/ui bodies not read: most small screens (`results-boot`, `results-story`, `podium-beat`, `title-flow`, `home-world`, `platform-session`, `onboard`, `captions`, `deep-link`), `appearance-*`, `photo-studio*`, `*-opts`, `settings-search`, `settings-tabs`, `key-binds`, `hud-readouts`, `hud-minimap`, `hud-relative`, `hud-elements`, `hud-skin`, `screen-looks`, `screen-regions`, `layout-presets`, `dock-toolbar`, `css-zoom`, `layers`. No `G.<member>` fan-in by LSP and no `extract-module` free-name counts were run this round. The slice-B gardener ran out of budget after the re-measure.
- css/ sheets not read in full; all CSS figures are grep or script counts. NEEDS-BROWSER: which rule leaves the native marker on in #7694 row 10, and the paint of rows 1-4 after a surface change.
- `loading-card.js`/`loading-screen.js` (#7696) and `overlays.css`/`touch-button-colors.css`/`watch-transport.css` (#7692): their workers own them.

Re-measure-by: 2026-12-30

Tools used: lsp 23 · grep 68 · read 25 (parent and 5 agents: 2 gardener, 1 code-hunter on css, 1 finding-verifier, 1 prior-art-scout. The scout's 23 calls were not split and are counted under grep.)


---
_Generated by [Claude Code](https://claude.ai/code)_
