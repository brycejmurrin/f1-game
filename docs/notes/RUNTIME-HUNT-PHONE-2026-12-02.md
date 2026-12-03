# Runtime hunt (phone) — 2026-12-02

Kind: measurement · Re-measure-by: 2027-03-02

Runtime hunter, Mode B, phone and touch slice. One Chromium, chrome-devtools `emulate`,
working tree `a5a27ba0cf` (local HEAD). Live Pages tip read from
`https://brycejmurrin.github.io/f1-game/` meta: `apex-sha` `6c07971e5dc9f22eabaf1ee1868f50f2a801da9c`,
`apex-build` `32341`. `js/input`, `css/touch-controls.css`, `css/menus.css`, `js/ui/title-layout.js`
and `js/game.js` did not differ between `a5a27ba0cf` and that tip (the tip-only delta is
settings-export / update-check). Findings only. No game code changed.

## Harness

- `python3 -m http.server -b 127.0.0.1 3456`, page `http://127.0.0.1:3456/`.
- iPhone UA. Viewports from `tests/data/phone-windows.json`: landscape `852x393x3,mobile,touch,landscape`,
  portrait `393x852x3,mobile,touch`, Safari-short `852x283x3,mobile,touch,landscape`. DPR 3, coarse pointer.
- `env(safe-area-inset-*)` stayed `0px` under this emulate tool. Landscape race controls were remeasured
  with `--sal/--sar: 59px` and `--sab: 20px` set on the root. Those overrides were removed before the title measure.
- Race: `await __apex.race("monza"); __apex.go()`. Log line captured: `Race paused why=rotate-block state=race raceT=35.8`.

## Ranked findings

Only rows confirmed on this run. Prior-art KNOWN rows (portrait HUD fit, #8166 pitwall, #8170 hold boost,
#8140 phone preset, throttle-latch fixes) are not repeated.

| # | Repro (exact calls) | file:line | Mechanism (trigger → effect) | Player impact | Fix sketch | Test that would catch it |
|---|---|---|---|---|---|---|
| 1 | Landscape race, then emulate `393x852`, then `#rotate-race.click()` | `js/game.js:4317` | Portrait shows `#rotate-device`. `syncRotateBlocker` pauses with `why=rotate-block` and hides `#pausemenu`. RACE IN PORTRAIT (`js/game.js:8847` → `setPortraitOk`) clears the blocker while `paused` stays true, so the card is un-hidden (`js/game.js:4318`) and `TopModal` opens `#pausemenu`. `UiLayers.anyOpen()` then zeros on-screen throttle (`js/input/input.js:2234`). | A phone that starts a race upright, or rotates in and taps RACE IN PORTRAIT, lands on PAUSED instead of driving. RESUME works. Gas does nothing until then. | If the only pause reason is `rotate-block`, dismissing the blocker (portrait opt-in, or a return to landscape) should resume. Keep the card when the player had already paused (`why=button`). | Spec at 393×852: `race` + `go`, click `#rotate-race`, assert `#pausemenu` is not `:modal` and a gas `pointerdown` makes `inputState().throttle` true. |
| 2 | Title at `852x283` after quit, settled fit | `js/ui/title-layout.js:207` | On the measured Safari-short window, `floorTier` sets `data-home-floor=off` and `fit()` writes `--tf: 0.901` (`js/ui/title-layout.js:239`, `FIT_MIN` 0.1 at `:119`). `#menu-buttons` zoom is `calc(var(--ui-compact-scale) * var(--tf))` (`css/menus.css:843`). Painted boxes: `#mb-race` 29.6px, `#mb-settings` / `#mb-phonepad` / `#mb-saves` 26.7px. The 44px floor comment at `title-layout.js:152` does not hold. Same title in portrait 393×852 paints `#mb-race` at 46px. | On a short landscape Safari tab the title doors are under a thumb: RACE is ~30px and the bottom row ~27px, with no scroll (`#overlay` overflow hidden). Mis-taps hit the neighbour. | Stop the post-floor shrink at a painted door height of 44px and scroll the column, or drop a row before crossing that floor. `#5150` wanted every door on screen; this cell cannot have both. | Pin `852x283` from `tests/data/phone-windows.json` `safari-short`. Assert `#mb-race` border-box height ≥ 44, or assert `data-home-floor` is not `off`. |
| 3 | Read `ApexBridge.press` against `wireTap` | `js/agent/apex-bridge.js:576` | `press()` dispatches a touch `PointerEvent` with no `clientX`, `clientY`, or `pointerId` (they default to 0), then calls `el.click()`. `wireTap` (`js/input/hold-buttons.js:326`) fires on that `pointerdown`, and its `click` listener fires again when `detail === 0` (`hold-buttons.js:331`). Gesture `pointerup` handlers that require the point inside the button (`touch-button-actions.js:97`, `hudTouchTap` `inside` at `hold-buttons.js:366`) reject 0,0. | A phone-bridge tap of BOOST, OT, AERO, or a shift paddle runs the action twice. A tap whose only path is pointerup-inside never sees the finger. | Put the button center and a stable `pointerId` on both pointer events. Do not also `click()` when the pointerdown already fired. | Unit: `press()` on a stub wired like `wireTap` asserts one `fire`. Assert the event's `clientX/Y` lie inside the button rect. |

## Checked, not filed

- Landscape 852×393 race, steer-buttons, insets injected: gas/brake/boost/aero/steer/pause sit inside the safe rect and do not overlap. `#drag-anchor` is parked at −22,−22 with opacity 0 and `pointer-events: none` (`css/touch-controls.css:274`).
- `#btn-ot` carried `class=touchbtn dead` and `aria-disabled=true` at race start (`pointer-events: none`). Disabled control, not a dead hit target.
- A synthetic gas `pointerdown` set `btn.throttleVal` to 1 and released on `pointerup` and `pointercancel`. Combined `throttle` stayed false only while the pause card was open.
- Pause sheet at 852×283 clips REWIND until the inner `.sheet-body` scrolls (`scrollHeight` 432, `clientHeight` 269, `touch-action: manipulation`). Scrolling reveals it.
- `__apex.awaitPresent(10000)` timed out. `viewState` was already `race` with a live eye. Same SwiftShader soft-blit wait as `RUNTIME-HUNT-PLAY-2026-11-24`. Not re-filed.
- `#6390` black time-trial garage was not run.
- Slice reports were re-read. Left unranked: pause `data-pause-short` is 500px (`js/ui/pause-opts.js:364`) while `UiShape.shortLandscapeMedia` is 519px (`js/ui/ui-shape.js:46`); `css/dialogs.css:256` already keys the phone pause card on compact+wide, not that raw query. `portraitNarrow` uses `innerWidth` (`js/ui/ui-shape.js:38`) and `HudLayout` rotation listens only to `resize` (`js/ui/hud-layout.js:1328`); not reproduced. Portrait `--btn-room` uses `100vh` (`css/touch-controls.css:450`); the cited safari-short window is landscape, and the portrait race controls fit. Second-finger steer steal is the seq rule with resting fingers excluded (`js/input/input.js:1527` and `:1578`). `onScreenRotate` dropping holds (`js/input/input.js:2574`) is the comment's layout reset.

## Could not run

- Real `env()` insets (emulation reports 0). Device confirmation of rows 1 and 2.
- Phone-bridge on a handset. browserstack is not mounted. Row 3 is the bridge code path, not a live tap.
- `#6390`.

Tools used: lsp 20 · grep 13 · read 32 · subagents 7
