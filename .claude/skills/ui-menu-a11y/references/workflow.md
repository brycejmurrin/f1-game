# Menu / a11y implementation and mistakes

Load this when adding a screen, wiring Escape, or chasing a touch/zoom
geometry bug.

## Contents
- Workflow
  - Escape path / Escape does nothing
  - Pause settings overlay (back-stack: Escape closes too much)
  - A selected chip is not announced
  - Cramped single screen
  - Focus return and flows
- Common mistakes
- Reduced motion

## Workflow

1. **Identify the layer first.** If keys, wheel, or Escape go to the wrong
   place, inspect `UiLayers.top()` / `UiLayers.anyOpen()` before touching
   individual modules. New full-screen overlays must be added to the internal
   `DEFS` array in `js/ui/layers.js` (only `LAYER_IDS` is exported — do
   not assign `UiLayers.DEFS`). Modal rank comes from managed opening order,
   never `querySelectorAll` document order. Cost: `top()`, `anyOpen()` and `navOpen()`
   are all memoised behind `navDirty` (`NAV_MEMO_MS`, `js/ui/layers.js`); a new caller
   reads through them and never re-queries. A `top()` read can be up to one memo window
   stale when no observer has fired. Live read (parent only, AGENTS.md rule 10):
   `__apex.inputState()` (gate + focus) or chrome-devtools `UiLayers.top().id`.

2. **Use the declared close door.** For real dialogs, let `TopModal` mirror
   `hidden` to `showModal()`/`close()`. Add
   `data-esc-close="<button-id>"` to name the same action the visible back
   button uses; that id must EXIST (in `index.html`, or built by a declared
   dynamic owner) — `menu-a11y-audit` fails a door that names nothing. Use
   `data-esc="none"` only for screens that must refuse Escape. A named door that is
   missing or `disabled` STILL OWNS Escape: `onEscape` swallows the key with no click
   (so a screen that disables its back button while busy silently eats Escape).

3. **Respect the platform top layer.** A modal dialog has `z-index: auto`;
   do not sort it with `parseInt(zIndex)`. `UiLayers` treats `:modal` as
   above every z-index.

4. **Keep keyboard and wheel routing menu-local.** `MenuNav` owns desktop
   wheel redirect and arrow-key focus movement. Do not redirect a wheel that
   already landed on a scroll region. The photo/free-camera sub-layer is not
   a menu; arrows belong to the camera.

5. **Measure the actual thing CSS needs.** `SheetShape` classifies `.sheet`
   geometry and writes attributes for CSS. Do not replace it with viewport
   orientation: a portrait viewport can contain a wide sheet. Classify in the
   same tick a screen opens; waiting only for `ResizeObserver` creates a
   one-frame wrong layout.

6. **Make visual state audible.** If a group uses `.active`, `.on`, or
   an equivalent selected state, ensure `AriaState` observes that root/class
   or add explicit semantics (`aria-selected`, `aria-checked`, `role=option`,
   `role=tab`). Keep HUD roots out of broad observers.

7. **Handle touch/UI-scale geometry carefully.** `.sheet` uses
   `zoom: var(--ui-scale)`; `getBoundingClientRect()` returns the scaled box.
   On touch, `--ui-scale` defaults above 1.0, so raw-width arithmetic can be
   right on desktop and wrong on iPad. `(pointer: coarse)` is the primary
   pointer only; use `any-pointer` when the question is "does any attached
   input exist?"

8. **Verify.** Commands: SKILL.md §Quick Reference (specs `menu-keyboard`, `ui-button-touch`, `ui-scale` ride the `ui` group on CI).
   Shell/cache: [bump.md](../../check-changes/references/bump.md).

### Escape path / Escape does nothing

Where Escape goes, in order:
1. `window` CAPTURE, ahead of every `document` listener whatever the registration order:
   `js/ui/key-binds.js` `onKey` while a rebind is armed; the paint editor's CANCEL while a livery is being created
   (`js/garage/setup-sheet.js`, registered before and standing down for the GARAGE camera panel,
   `js/garage/setup-camera.js`); the TRACK DESIGNER's `onBack` (`js/editor/designer.js`, lets go of a selected
   point); the open arranger's `keydown` (`js/ui/screen-arranger.js`: ends the preview, else `finish(false)`); every `TopModal.claimEscape(fn)` claim, run by ONE listener in
   `js/ui/modal.js` (the peek in `js/ui/screen-looks.js`, the search clears in `js/ui/select-screen.js`
   and `js/ui/settings-search.js`, `js/editor/workspace.js`, the telemetry filter in `js/data/telemetry.js`, the
   options box in `js/data/telemetry-replay.js`, the ⋯ popover in `js/ui/watch-transport.js`). A screen's own "Escape ends this first"
   registers a claim, not a listener.
2. `document` CAPTURE: `TopModal`'s `onEscape` (`js/ui/modal.js`, BEFORE the native `cancel`), beside
   the edit modes `js/ui/dock-toolbar.js`, `js/ui/hud-arrange.js` and `js/ui/screen-arranger.js` (`cancelSwap`); the
   drill card's `onKey` (`js/learn-drills/drill-card.js`, `back.click()` unless paused); the cockpit preview
   (`js/camera/cockpit-preview.js`, closes it, `stopImmediatePropagation`).
3. `door.click()` on the layer's `data-esc-close` control.
4. Only when no screen claimed it: the pause switch in `js/input/input.js` (`window`, BUBBLE).

`onEscape`'s `stopPropagation` keeps the key from toggling pause behind a sheet: "Escape toggles pause
instead" starts in `modal.js`, not `input.js`.

"Escape does nothing" — suspects in `onEscape` order:
1. `e.defaultPrevented` or never reached: a window-capture listener or an `escClaims` claim took it (armed key-bind, garage camera panel, a search clear or look peek via `claimEscape`).
2. Alt/Ctrl/Meta held: `onEscape` returns without acting.
3. `UiLayers.top()` is null, or names another layer than the one on screen (step 1).
4. A nested `:modal` inside the layer stands aside (`topModalInside`, back-stack item 2).
5. The door is missing or `disabled` (step 2); native `cancel` (`wire()`) clicks a disabled door to no effect.
6. On a Settings sub-page, BACK pops to `home` and does not close — by design (`settingsNav.back()`).
Static pins only (SKILL.md §Quick Reference); behaviour needs `menu-keyboard` / `ui-button-touch` (`ui` group, CI).

### Pause settings overlay

Two settings dialogs: `#pmsettings` (title + pause, door `pm-settings-close`) and
`#race-settings` (door `rs-cancel`); read `UiLayers.top().id` before picking one. This section is `#pmsettings`.
Opening pause settings hides `#pausemenu` so only `#pmsettings` is visible.
Escape routes through `data-esc-close="pm-settings-close"` (browser ladder in
`tests/specs/ui-button-touch.spec.js`). Scroll region:
`#pmsettings-inner .sheet-body.pane`.

Back-stack (Escape/BACK goes to the wrong screen or closes TOO MUCH; does nothing → the list above). Suspects in order:
1. Held key: `onEscape` (`js/ui/modal.js`) swallows `e.repeat`, and `Input` ignores
   repeats for the pause switch, so a held Escape is one press. A repeat that got
   through walks BACK -> close -> RESUME.
2. Nested dialog: `topModalInside(layer)` makes the layer stand aside so an inner
   `showModal()` dialog (Data Hub telemetry popup) cancels itself; if the whole hub
   closes, that inner dialog is not a `:modal` inside the layer.
3. The chain: `TopModal` `cancel`/`onEscape` -> clicks the `data-esc-close` control
   (`#pm-settings-close`) -> `js/game.js` `if (settingsNav.back()) closeSettings()`.
   `settingsNav.back()` (`js/ui/settings-tabs.js`) pops a page to its parent (`stack`) and returns
   `false`; on `home`, or on a page opened by `showDirect` (`openSettingsPage`, the title menu), it returns `true`
   on the first Escape, and `closeSettings()` unhides
   `#pausemenu` **only if `paused`** (title settings, `#mb-settings`, closes to the
   title). The pause key takes the same path via `Input.init` `onPause`
   (`js/ui/platform-session.js` `initInput`).
4. Then `paused` / `state`, and whether `hidden` on `#pmsettings` was flipped by
   something other than the door.
5. Key-bind capture (CONTROLS rebind): `onKey` in `js/ui/key-binds.js` listens on
   `window` in the CAPTURE phase and, while `armed`, `preventDefault`s +
   `stopPropagation`s Escape and `disarm()`s — Escape cancels the capture and must
   never reach `TopModal`. If the dialog closes instead, check `armed` / `onScreen()`
   (an off-screen capture disarms without consuming) and that no listener sits ahead of it.
6. Native `<dialog>` `cancel`: a second Escape in a row fires a NON-cancelable
   `cancel`, so the dialog closes behind `preventDefault`; `wire()`'s `close`
   handler in `js/ui/modal.js` then presses the door. A double page-skip lives here.
A fixed back-stack bug gets a pin in `tests/unit/menu-a11y-audit.test.mjs`.
Node-level pins (no browser, run singly):
`node --test tests/unit/menu-a11y-audit.test.mjs` (Escape/door lockstep, "repeated
keyboard Escape advances one dialog page"), `tests/unit/ui-improve-pass.test.mjs`
(SettingsNav on mini-DOM: BACK pops to home, then reports close),
`tests/unit/uilayers-modal-order.test.mjs` (`top()` ranking).

### A selected chip is not announced (track picker and kin)

Two paths, check which the control is on. (a) Hand-built groups set
`aria-pressed` themselves and toggle it in place: `js/ui/select-screen.js`
filter chips (`data-filter`), `#sel-daily`, and `.track-row` tiles (the click
handler re-writes `aria-pressed` on every tile; `aria-label` = circuit name, so
the compact strip that hides `.track-row-name` still speaks). `AriaState`
deliberately leaves these alone (`claimed()`: existing `aria-pressed` not in its
`labelled` set). (b) Class-only groups (`.active`/`.on`, no attribute) are
labelled by `AriaState` inside a `#`-root of `ROOTS`, after `setTimeout 0`, and
only once one sibling is on. No live region is involved: the state is read on
focus, and `#announce-live` (polite, `role=status`) is for `G.announce` text
only. Suspect in order: a rebuilt row that skipped the `aria-pressed` write;
a chip whose parent is not the button group (`syncGroup` walks direct children);
a root missing from `ROOTS`. Pins (no browser): `menu-a11y-audit.test.mjs`
("ScrollFade.SCREENS and AriaState.ROOTS cover every UiLayers layer",
"#announce is a live region", MenuNav landing on `aria-pressed='true'`, "circuit tiles
announce the chosen one" for `.track-row` on path (a)); the browser ladder is
`tests/specs/menu-keyboard.spec.js`. A fix there
should add a source-regex pin to that unit file.

### Cramped single screen (phone shape, UI scale)

Static route: `SheetShape` writes `data-density="compact"` on the sheet
(`#sel-inner`); `css/select.css` `#sel-inner[data-density="compact"] ...` drops
row names, elevation, and the `.track-row` `min-height` (deliberately below the
`--tap` rung, flags-only strip). Rungs: `css/tokens.css` (`--tap`, `--chip-h`). Pins: `menu-a11y-audit.test.mjs` (tap/chip rungs
and the `.sel-chip` boxes), `ui-improve-pass.test.mjs` ("compact catalogue
pans and labels repeated flags"), `sheetshape-density-scale.test.mjs` (zoom-aware
density). Measured fit is BROWSER-only (`tools/ui/layout-audit.mjs`;
`--safe=L,T,R,B` simulates notch insets;
`ui-scale.spec.js`; `tools/ui/ui-scale-axis.mjs` is the helper library the scale tools import, no CLI); record the cell (viewport, scale,
pointer — `ios-iphone-landscape-844` touch first; that is the generic iPhone cell, Bryce's own are `bryce-standalone` / `bryce-safari` in `layout-audit --list`) and the unrun tool in the PR.

### Focus return and flows

Focus after a close is `js/ui/modal.js`: the `lastFocus` / `opener` WeakMaps. `onLayerShow` takes the opener from
`document.activeElement` and `onLayerHide` restores it. iOS does not focus a tapped button and Chromium does, so a
tap-opened layer can have no opener on a phone. Check this before blaming the close path.

`node tools/ui/flows.mjs [--checks=…] [--diff=<old flows.json>]` scripts door/Escape, double-tap bleed, focus return,
Back, persistence, search reset, rotation and D-pad reach at 844×390 touch (the generic cell, not Bryce's 852×393:
his are `bryce-standalone` / `bryce-safari` in `layout-audit`). It needs a browser, so only the parent
runs it (`--list` and `--help` launch none). Pass `--diff` with an earlier run's json to see what a change moved.
Deep refs: `docs/research/PLATFORM-INPUT-NOTES.md`, `docs/notes/ARCHITECTURE-REVIEW.md`.

## Common mistakes

Pinned by `node --test tests/unit/menu-a11y-audit.test.mjs` (run it rather than
re-reading a list): a screen missing from `ScrollFade`/`AriaState`, a second
Escape path beside the `data-esc-close` control, a door id that does not exist.
Not pinned: closing a dialog via `open`/`close()` instead of `hidden`; ranking a
`<dialog>` by z-index; orientation as a proxy for sheet shape; forgetting that
`zoom` changes layout boxes; `requestAnimationFrame` for non-visual ARIA/scroll
bookkeeping that must also run while rendering is suspended.

## Reduced motion

Check OS `prefers-reduced-motion` and the in-game MOTION setting separately.
Inspect view transitions, looping HUD cues and programmatic focus scrolling.
The tokens.css reduced-motion declarations are static evidence; native animation
and scroll behavior still require the parent browser check.
