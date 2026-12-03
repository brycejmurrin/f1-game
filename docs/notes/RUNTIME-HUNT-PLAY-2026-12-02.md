# Runtime hunt (play) — 2026-12-02

Kind: measurement · Re-measure-by: 2027-03-02

Mode B scripted play on menus, garage tabs, race weekend entry, and career.
One headless Chromium (debug Chrome, iPhone 15 landscape 852×393, SwiftShader).
Clicks went through the real `index.html` ids. Findings only: no game code was changed.

Played tree: `a5a27ba0cf4625cabe6f68a56f191f9c4ab668d0`.
Deploy tip read from https://brycejmurrin.github.io/f1-game/ : `apex-sha` `6c07971e5dc9f22eabaf1ee1868f50f2a801da9c`, `apex-build` 32341.
Local `version.json` is the unstamped source (`build` 1695).

## Harness

`apex_status` (lock free) → `apex_debug_chrome` start `--headless-game` → js-debugger attach on `http://127.0.0.1:3456/`.
Exception log (uncaught) ran for the whole session: **0 throws**. Chrome stopped at the end.

## Flows

| Flow | Result |
|---|---|
| Title doors: RACE, TIME TRIAL, SEASON, GARAGE, CAREER, SETTINGS, HOW TO PLAY, DATA HUB, PHOTO, WATCH, PRACTICE, SAVES, VS, DAILY, DESIGNER, VISUAL | Each opened its screen. SETTINGS categories each showed a panel. BACK closed settings. |
| Garage tabs (`#cs-tab-team` → `#cs-tab-engine`) | `#cs-options` changed (compound → power unit). Not dead. |
| Garage BACK | “RETURNING Please wait” for about 4.8 s, then the title. Cover cleared. |
| Photo Studio | Escape closed it (`data-esc-close` is `#ps-close`). |
| `?go=thumbs` | `#thumb-trainer` opened. The one-shot lesson was consumed, not dropped, on this load. |
| Career: `__apex.career({flavour:'driver', teamId:'haas'})`, season round forced to 99, END OF SEASON | Offers opened (`#career-offers`, button became SIGN A CONTRACT). Save succeeded, so the silent `rollover() == null` branch was not reached. |
| Race: `__apex.race('bahrain','day','dry',{laps:1})` → pause → SETTINGS → BACK → QUIT twice | On the grid in 2.2 s (`state` `count`). Pause and settings opened. Quit returned `state` `menu`. |

## Ranked findings

### 1 — Find a setting for “night” focuses Mix environments

- **Repro:** title → `#mb-settings` → the FIND A SETTING box, type `night`, click the chip `Home scene · APPEARANCE`. `document.activeElement` text is `Mix environments`. The same group contains a `Night garage` button and it is not focused.
- **Where:** `js/ui/settings-search.js:174` (`reveal` takes the first enabled button inside a non-control target) and `js/ui/appearance-studio.js:245` (Home scene aliases include `night`, target `#as-homeScene`).
- **Mechanism:** the catalog row points at the whole scene group. `reveal` does not match the query to a chip label, so “night” lands on Mix environments. Verifier: CONFIRMED. Played on this tree.
- **Player impact:** a player who searches for the night garage is left on the wrong chip and can change the wrong option.
- **Fix sketch:** if a button inside the group has a label that contains the query, focus that button.
- **Test:** extend `tests/unit/settings-search.test.mjs` so a “night” result focuses the Night garage chip, not Mix environments.
- **Risk:** low. Focus only.
- **Collides:** no open PR on `js/ui/settings-search.js` or `js/ui/appearance-studio.js`.

## Not ranked

- Qualifying blank screen when `quali-sheet.js` fails to load is already `#8216`, with `#8281` open. The lazy `wrap` at `js/ui/results-boot.js:47` and `loadingScreen.stop()` before `qualiSheet.open` at `js/game.js:9026` are still the same shape. Not re-filed. Not re-played with a 404.
- `#6390` (frozen TT garage) is fixed in this tree: `js/game.js:7342` returns early in `results` only when `!setupPreviewOn`. The pit-box END SESSION calibration was not driven (the car never reached `pitState === "box"`).
- `js/career/career-ui.js:1882` still does `build(); return` with no `saveRefused()` when `rollover()` returns null (verifier CONFIRMED). A played END OF SEASON saved and opened offers, so that branch did not run. `Career` is frozen, so the hunt could not stub `rollover`.
- Garage null-checks on `#cs-cam` / `#cs-view-spin` were REFUTED: those ids are in `index.html`.
- Overlay stale sector cells (`js/overlay/render.js:140`) were not played. `overlay.html` is a second page and this session kept one browser on the game.

## Hand-off

No GPU-census inputs. This pass did not measure frame time. `diag().env.backendState.presents` read null on the SwiftShader race, so a present-delta was not available; pause and quit were judged from `info().state` and the open screens.

Tools used: lsp 46 · grep 137 · read 107 · subagents 8
