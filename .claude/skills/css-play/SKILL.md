---
name: css-play
description: "Use when tweaking one menu or HUD element (padding, font size, safe area, tap target) with screenshots, or restructuring screens, DOM or design tokens (BEM/CUBE/ITCSS). Not for: a cramped screen → ui-menu-a11y; the whole-UI review → survey-ui-matrix; dead CSS → slim-bloat."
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

Routing rule (the same in both descriptions): a visual tweak on a NAMED element (more padding on
the pause chips, a bigger font) stays here; a screen that does not FIT or clips (short landscape
phone, UI scale) → **ui-menu-a11y**, which owns the diagnosis and hands back this edit loop.
Whole matrix → **survey-ui-matrix**.
One Escape/a11y bug → **ui-menu-a11y**.
Canvas / 3D → **playwright-probe**.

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

Unknown screen or a sub-panel: `--click "#mb-foo" --root "#id"`. With `--screen`,
`--click` runs EXTRA clicks after the catalog path; only with `--root` (no catalog
id) does it REPLACE the path, so give the whole route: settings DISPLAY panel =
`--click "#mb-settings,#pm-open-display" --root "#pm-panel-display" --sel ".tune-row"`.
Door and screen ids drift: read them from `--list` (catalog ids are a subset of
`SCREENS` in `tools/ui/menu-screens.mjs`), not from this file.
Every step here is a browser run (Chromium via harness.mjs): session only, never a
subagent (AGENTS.md rule 10; no hook names this CLI, but `launchChromium` throws under `APEX_SUBAGENT`), never beside a Playwright group.
`--help`/`--list` need none. The default viewport is a phone touch shape (`--help`);
Bryce's own is `--viewport 852x393` — shoot that first. `--desktop` is the exception.

Who owns a row (tune-row, set-row, the pause sheet and its chips): [references/loop.md §Who owns a row](references/loop.md#who-owns-a-row).
An edit that changes nothing on screen: a LATER `@layer` or a more specific rule wins (loop.md §3).

## Hard don'ts

1. **Hide `#game`.** A live canvas starves the compositor (survey-ui-matrix).
2. **Open through the app's buttons**, never `hidden = false` on a dialog.
3. **One browser at a time** — [mcp-probe traps](../mcp-probe/references/traps-chrome.md).
4. **Do not run `layout-audit` per edit or for one screen.** That is the matrix: once, as a restructure's before-count only.
5. **A change to TYPE METRICS invalidates a pixel golden — re-bless in the SAME
   commit.** `tests/specs/menu-baseline.spec.js` holds the blessed PNGs (`ls tests/specs/menu-baseline.spec.js-snapshots`),
   pixel-compared at a tight tolerance (the spec). A font-size, tracking, weight or
   gap change relays text and blows that budget. CI group `baseline` proves it; which
   sheets select it is code, not prose: `node tools/ci/pick-tests.mjs`. Never run the
   spec locally (AGENTS.md rule 5). No PR run executes it: the nightly `baseline-trial` job does, on the
   platform the goldens were captured on (SwiftShader; the spec header says why), so name it not-run in the PR.
   A whole-group dispatch (`remote-group.mjs baseline --gl swiftshader`) is Bryce's opt-in.

   No CI job writes goldens. On a red, download the shard's `playwright-artifacts-baseline-*`
   artifact (`gh run download`), REVIEW each `-actual`/`-diff` PNG, never accept it blind,
   copy only the moved `-actual` over its golden, commit it with the CSS, and ask for the group again (`needs-decision`).
   Skipping the re-bless has left `menu-baseline` red on the deploy branch and blocked Pages.

Live MCP session (already on localhost): `browser_resize` →
`browser_evaluate` the `collectDomInfo` body from `css-play.mjs` →
`browser_take_screenshot`. Hide `#game` first.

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
