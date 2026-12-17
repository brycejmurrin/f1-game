---
name: css-play
description: "Use when tweaking or polishing a menu/HUD element or screen look (padding, font size, safe area, tap target) with screenshots, or restructuring screens, DOM, tokens, duplicate classes (BEM/CUBE/ITCSS). Not for: cramped screen → ui-menu-a11y; whole-UI review → survey-ui-matrix; dead CSS → slim-bloat."
---

# Playing with menu / HUD CSS

Host the working tree, open **one** screen, dump structured DOM, edit `css/`,
hot-swap the stylesheet, screenshot. For cache behavior, read
[check-changes bump-cache and shell/cache](../check-changes/references/bump.md).

## When to Use

- "Tweak the settings sheet", "the garage tabs wrap", "try this token".
- Before/after pixels of a named menu, plus boxes / computed styles.
- Restructuring screens, the DOM or the class/token system (duplicate component
  families, a screen layer, splitting `index.html`, class counts) →
  [references/restructure.md](references/restructure.md) first.

A tweak on a NAMED element stays here; a screen that does not FIT or clips → **ui-menu-a11y** (it hands
back this loop); the whole matrix → **survey-ui-matrix**; canvas / 3D → **playwright-probe**; a JS dedupe or
carve → **gardener** (a CSS class family stays here).

## Command

```sh
node tools/ui/css-play.mjs --list
node tools/ui/css-play.mjs --screen settings
node tools/ui/css-play.mjs garage --sel "#cs-tabs" --css css/carsetup.css
./tools/mcp/playwright-mcp.sh play --screen settings
./tools/mcp/playwright-mcp.sh dom  --screen settings --sel .sheet
```

`--css css/menus.css` reloads that `<link>` as `?play=<mtime>` (server is
`no-store`). `--inject ".sheet{…}"` is an overlay. Output:
`artifacts/css-play/<screen>-<stamp>/{shot.png,dom.json,meta.json}`.

Unknown screen or a sub-panel: `--click "#mb-foo" --root "#id"`. Without `--root`,
`--click` runs EXTRA clicks after the catalog path; any `--root` (even beside `--screen`)
makes `--click` the WHOLE route, so give every click: settings DISPLAY panel =
`--click "#mb-settings,#pm-open-display" --root "#pm-panel-display" --sel ".tune-row"`.
Door and screen ids drift: read them from `--list` (catalog ids are a subset of
`SCREENS` in `tools/ui/menu-screens.mjs`), not from this file.
Every step here is a browser run: session only, never a subagent (AGENTS.md rule 10;
`launchChromium` throws under `APEX_SUBAGENT`), never beside a Playwright group.
`--help`/`--list`/`--print-collector` need none. The default is already Bryce's phone (852x393, touch);
only `--desktop` (1280x720 mouse) or `--viewport WxH` changes it.

Who owns a row (tune-row, set-row, the pause sheet and its chips): [references/loop.md §Who owns a row](references/loop.md#who-owns-a-row).
An edit that changes nothing on screen: a LATER `@layer` or a more specific rule wins (loop.md §3).

**Gallery first (D-006):** before a visual change merges, gather references, then show Bryce ONE living gallery
whose shots visibly differ (before/after at his 852x393 window), not only in box metrics.

## Hard don'ts

1. **Hide `#game` before shooting.** A live canvas starves the compositor (survey-ui-matrix).
2. **Open through the app's buttons**, never `hidden = false` on a dialog.
3. **One browser at a time** — [mcp-probe traps](../mcp-probe/references/traps-chrome.md).
4. **Do not run `layout-audit` per edit or for one screen.** That is the matrix: once, as a restructure's before-count only.
5. **A change to TYPE METRICS (font-size, tracking, weight, gap) invalidates a pixel golden: re-bless on the SAME
   PR before land**, from the red ready run's artifacts. How: [references/baseline.md](references/baseline.md).

Live MCP session (already on localhost): `browser_resize` → `browser_evaluate` the function
`node tools/ui/css-play.mjs --print-collector [--root SEL] [--sel SEL]` prints (no browser) →
`browser_take_screenshot`. Hide `#game` first.

Editing `tools/ui/css-play.mjs` itself: `node --test tests/unit/css-play.test.mjs` (node-only).

## Load on demand

- Screen catalog, DOM fields, hot-swap traps →
  [references/loop.md](references/loop.md).
- **Restructuring** — the before-numbers you must record (a restructure with no
  before/after count is an opinion), and the governing question *does it reduce
  a COUNT, or does it rename things?* →
  [references/restructure.md](references/restructure.md); the 15 checkable
  rules (screens/layers, CSS variation, DOM size, anti-methodology) in
  [references/restructure-screens-css-rules.md](references/restructure-screens-css-rules.md).

## Evidence handoff

Use `--tokens` for computed design-token/control evidence. Build offline screenshot
reviews from the `review.json` written beside `shot.png` (only when a shot was taken, never on a dump-only run) with `tools/ui/review-captures.mjs`.
Does each customization knob value change the picture? `node tools/ui/look-diff.mjs --touch` pixel-diffs every value against the default (DEAD / SUBTLE / VISIBLE, contact sheet).
See [free design tooling](../../../docs/DESIGN-TOOLS.md) for bounded manifests and
comparison controls. Accessibility scanning and interpretation stay with
**ui-menu-a11y**; existing browser ownership rules apply.
