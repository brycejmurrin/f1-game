# iOS 26+ Home Screen app: the bottom strip and the standalone fill height (2026-12-02)

Kind: fix plan + pending measurement · Re-measure-by: 2027-03-01 · Issue #8113

## Symptom
Bryce's iPhone 15, Home Screen app, portrait (GARAGE): the game paints under the status bar but a ~59 CSS px black band
runs along the bottom. 59 px is the iPhone 15's TOP inset, not its bottom one (34).

## Cause (research, not yet device-measured)
WebKit 301108 / 301994: from iOS 26, a standalone page with `viewport-fit=cover` and the `black-translucent` status
bar is painted from the top of the screen while its layout viewport is shorter by the top inset. `innerHeight`,
`100%`, `100dvh` and `100svh` all read short; `position:fixed; inset:0` ends one top inset above the screen bottom.

## Fix (this branch)
One token, `--vp-fill-h` (css/tokens.css): `100%` everywhere; under `@media (display-mode: standalone)` it is
`min(100lvh, calc(100% + env(safe-area-inset-top)))`. `#game`, `#fx-droplets` and `.screen` (css/components.css,
`:root .screen` to beat `dialog.screen` in the later-loading css/dialog-platform.css) are top-anchored with that
height; so are the title menu `#overlay` and the rotate card `#rotate-device` (fixed full-screen layers outside
`.screen`, ruled from the tokens.css standalone block with `:root` so css/title.css and css/overlays.css stay
untouched); `html` gets it as `min-height`. Bottom UI is untouched (HUD, touch controls, sheet pad on `--safe-b`).
- Safari tab, desktop, Android browser tab: media query false, token is 100%: no change.
- An unaffected standalone (older iOS, or a WebKit that fixes the bug): 100% already equals the screen, `min()` with
  100lvh caps the sum, no overshoot. Risk: if a WebKit reports 100lvh short too, the fix is a no-op (no regression).
- Landscape: the top inset is 0, so nothing changes.
- `#game-soft` (no-GPU containers only) keeps its inline style; it does not exist on the phone.
- Bottom-anchored HUD, touch controls and `#ios-install` stay on the short viewport's bottom (`--safe-b`), so in the
  buggy case they sit ~59 px higher than strictly needed: clear of the home indicator, not flush. Deliberate: the
  bottom inset is all they should need, and moving them depends on the device numbers.
- `html { min-height }` makes the root up to one top inset taller than the viewport; `overflow:hidden` still allows a
  programmatic scroll (focus, scrollIntoView). Every layer is position:fixed, so a scroll should not move them; the
  device check reads `documentElement.scrollTop` after opening a sheet with a text field.

## Device check (orchestrator, Claude Link from the Home Screen app)
Bridge `geom` now reports `fill`: `{ fillH, screenH, innerH, gameBottom, shellBottom, shellId, gap }`. Pass: portrait
`gap` 0 (gameBottom == 852) on a cold start and after a rotation round trip; landscape unchanged (gap 0, 393);
`insets.bottom` still 34 portrait / 21 landscape and the bottom HUD/touch buttons clear the home indicator.
Ledger (fill in from the phone): iOS version, `inner`, `visualViewport.h`, `units.{svh,dvh,lvh}`, `insets`, `fill`.
If `gap` stays 59 with `units.lvh` == 793, fallback B (status-bar style `black`, index.html) is Bryce's call.
