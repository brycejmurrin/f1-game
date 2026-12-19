---
name: ui-menu-a11y
description: "Use when menus, settings, dialogs or the HUD misbehave: Escape/back, focus, keyboard nav, screen readers, scrolling, UI scale, touch layout, a cramped phone screen or a clipped label. Not for: styling → css-play; whole-UI review → survey-ui-matrix; input → input-controls."
---

# Menu / HUD accessibility

One shared layer question plus declared screen exits: ask `UiLayers` what is
on top, and route Escape/back through the same button path a player would use.

A screen that does not FIT or clips (short landscape phone, UI scale) is diagnosed
and fixed here; **css-play** supplies the edit loop and owns a tweak on one NAMED element.

## Where things live (HUD / menus / a11y)

| Area | Path | Symbols to open first |
|---|---|---|
| In-race HUD DOM | `js/ui/hud.js` | `GameHud.create(G)` → `updateHud`, `invalidateFit`, `syncPhoneFit`; `_dockL`/`_dockR`; `_sec.paintDelta` (`paintDelta` in `js/ui/hud-readouts.js`); flag chip via `cautionInfo()` (`js/game.js`) |
| HUD fit (dock/lane overlap, clip) | `js/ui/hud-fit.js` | `fitHud`, `phoneFitStampSync` |
| HUD layout prefs | `js/ui/hud-layout.js`, `js/ui/hud-elements.js`, `js/ui/dock-layout.js` | `HudLayout.apply`, `HudElements.apply` (both call `GameHud.invalidateFit()`) |
| Strategy/tyre HUD panels | `js/ui/hud-strategy.js`, `js/ui/hud-tyres.js` | Opt-in race panels — not the main tower |
| Layer / Escape gate | `js/ui/layers.js`, `js/ui/modal.js`, `js/ui/menu-nav.js`, `js/ui/settings-tabs.js` | `UiLayers.top()`, `anyOpen()`; `TopModal.claimEscape`; `MenuNav`; `back()` on the live `SettingsNav.create(…)` instance (`settingsNav`, `js/game.js`; the frozen `SettingsNav` has none); driving keys gated with **input-controls** |
| Shape / a11y state | `js/ui/sheet-shape.js`, `js/ui/aria-state.js`, `js/ui/scroll-fade.js` | `SheetShape` density, `AriaState.ROOTS`, `ScrollFade.SCREENS` |
| Agent probes (HUD/menu) | `js/agent/apex.js` | `__apex.render({what:"view"|…})`, `physState()`, `inputState()` (gate + focus), `agentHelp()` manifest |
| UI scale | `js/ui/scale.js` | the scale knob and `zoom` (workflow step 7) |
| Static HUD shell | `index.html` + `css/hud.css`, `css/touch-controls.css` | `#game` overlay ids (`#hud-*`, `.touchbtn`); class toggles from `hud.js` |

Menu-only work rarely needs `game.js`; race HUD numbers come from `G.player` / `G.cars` each `updateHud` tick.

## Default-first visual verification

Use Bryce’s saved settings and standard iPhone 15 landscape window (852×393 CSS px at 3×) first:
`node tools/ui/layout-audit.mjs --viewports=bryce-standalone --screens=<id>` (launches Chromium: parent only;
`--list` is browser-free and gives the screen ids, e.g. `settings` for `#pmsettings`).
Then test shipped settings and label stress cases separately. See
**survey-ui-matrix** `references/verification.md` §Default-first visual verification (one copy).
Screenshots and screen-flow maps of the **current** live UI:
https://brycejmurrin.github.io/f1-game-ui-archive/.

## Quick Reference

MCP: `apex_ui_fit` (browser, parent only; one screen × viewport, ~15 s) first for a cramped screen;
`apex_ui_inspect` (browser, parent only) one screen's DOM; `apex_ui_diff` (tree) two inspections' before/after.
`apex_ui_diff` takes `inspection.json` paths from `apex_ui_inspect`, not capture-tool JSON under `artifacts/agent-output/`.
`apex_ui_inspect` exits **75** when `loadavg >= 3`; retry once when load drops.

Layer gate, dialog seam, `data-esc-close` door, `MenuNav`, `SheetShape`, `AriaState`
and `ScrollFade` (all `js/ui/<kebab>.js`): contracts in workflow steps 1-6 below.

```sh
node tools/ci/pick-tests.mjs js/ui/layers.js js/ui/modal.js css/components.css   # the groups this edit needs
node --test tests/unit/menu-a11y-audit.test.mjs   # STATIC Escape/door/layer pins, no browser; behaviour needs the specs
# then the local floor (AGENTS.md rule 3)
# behaviour specs (menu-keyboard, ui-button-touch, ui-scale): the PR's own CI; a whole `ui` group is Bryce's opt-in
```

No browser spec runs locally (AGENTS.md rule 5): the PR run covers the picked groups. `tests/specs/ui-audit.spec.js`
(group `gallery`) asserts nothing — it is a capture harness; read its PNGs from the CI artifacts.
Focus after a close, and the scripted FLOWS check (`node tools/ui/flows.mjs`, parent-only browser), are in
[references/workflow.md](references/workflow.md) §Focus return and flows. First tap silent on iPhone → **audio-debug**.

## Load on demand

- Adding a screen, wiring Escape, "Escape does nothing", the pause-settings back-stack, an unannounced chip, a
  cramped screen, focus return, common mistakes → [references/workflow.md](references/workflow.md).
- "Escape does nothing": `node tools/ui/escape-owner.mjs --screen <id>` (parent only, launches Chromium) prints the top
  layer, data-esc/-close, door, nested :modal and what Escape will do.
- Proving feedback text or focus in an explorer replay (`--axe`, the `feedback` oracle, `rememberFocus` +
  `focus afterReplacement`) → [references/measurement-oracles.md](references/measurement-oracles.md). Automated
  results never replace the keyboard, touch, screen-reader, focus and scroll checks.
