---
name: garage-parts-livery
description: "Use when editing GARAGE parts catalog, liveries, paint, number/sponsor legibility, factory presets, ersProfile/aeroLoad, owned-part UI, car meshes, garage-angles shots. Not for: car studio → playwright-probe; handling → tune-physics."
---

# Garage — parts, livery, and car mesh

The GARAGE (`#carsetup`, `js/garage/setup-sheet.js`) is who you are, what you
drive (the `Parts.CATALOG` categories under the `Parts.BUDGET` cap), and how it looks. Catalog: `js/car/parts.js`.
Paint: `js/car/liveries.js` + `js/car/liverytex.js`. Geometry: `js/car/car3d.js`.
Deep reference: `../../../docs/CAREER.md`. Live ERS values: `physState()` ([agent-view state hooks](../agent-view/references/state.md)).

## Who owns which shot

This skill owns the GARAGE shots: `node tools/shot/garage-angles.mjs` (batch, `--serve --watch`, `--pair`), its BEFORE pack,
`tools/car/spine-station.mjs` and `tools/car/audit-parts.mjs`. Studio and car-only stills (`tools/car/render-car.mjs`,
`tools/car/carshot.mjs`, `tools/carview.html`, `node tools/shot/shot.mjs`) belong to [playwright-probe car studio](../playwright-probe/references/car-studio.md).

## When NOT to Use

- Pure driving feel → **tune-physics**. Career economy with no parts edit → **career-mode**.
- Garage CSS or layout → **css-play** (one element) or **survey-ui-matrix** (every screen). Race-track rendering → **renderer-debug**.
- Cache bump → `node tools/gen/gen-shell.mjs --check` ([shell/cache](../check-changes/references/bump.md)).
- A live, by-hand look at the Garage/LIVERY screen (not a batch `node tools/shot/garage-angles.mjs` run) → **mcp-probe** against
  the local server: [`chrome.md`](../mcp-probe/references/chrome.md), and the click-timeout and soft-present-wait
  gotchas in [`traps-chrome.md`](../mcp-probe/references/traps-chrome.md).

## Quick Reference

| Item | Contract |
|---|---|
| Catalog | Ordered category array; budget `Parts.BUDGET` (career: `Career.budget()`) |
| SIGNATURE | Same cost/stats as `equivalent`; mesh-only |
| FACTORY_PRESETS | AI build: mesh + aeroLoad/ERS (no stat `mods`) |
| `_resolve` | Ownership-blind (no `owned` set); supplier/team lock plus the career regulation via `isOptionAvailable` (the `_legal` predicate `Parts.setLegality` sets) |
| Owned gate | UI: `G.careerOwned()` → `Parts.isOptionAvailable` |
| ERS / aero | `Parts.ersProfile` / `Parts.aeroLoad` set 0..1 axes; `js/race/pace-math.js` (`drainFor`/`regenFor`/`otTimeFor`, X-mode gains) consumes them via game.js |
| Finish | `gloss` default; every other finish is a `FINISH_SURFACE` key in `js/car/car-materials.js` (satin, chrome, matte, carbon, pearl, …) |
| `--refl` | Studio dial — **not** in-game chrome finish |

```sh
node tools/car/garage-check.mjs [--base <ref>] [--plan]  # node: THE gate (garage-unit + ladder + factory + touched crest/cover/contrast)
node tools/car/spine-station.mjs --team=redbull [--logo=wrap] [--png=artifacts/spine]   # node: where the ink lands; --occlude: "clear" = under 5 % hidden (HIDDEN_PART)
node tools/shot/garage-angles.mjs --plan --team=redbull --spineLogo=wrap                # node: the shot matrix, no Chromium
node tools/shot/garage-angles.mjs --team=redbull --spineLogo=wrap                       # BROWSER
node tools/car/audit-parts.mjs [--cats=engine,aero]                                     # BROWSER (needs :3456)
```

`garage-check` is ~50 s on an idle box and minutes on a busy one: run it as ONE background task logging to
`artifacts/logs/` (AGENTS.md rule 4), never a bare foreground call. `node tools/ci/pick-tests.mjs` names the
groups the PR runs. A BROWSER line boots Chromium: one at a time, never in a subagent (AGENTS.md rules 5, 10).

**Gallery first (D-006):** before any visual change merges, gather references, then show Bryce ONE living gallery
whose shots visibly differ (close-up framing, a pixel diff), not only in metrics; publish it before `land`.

A NUMBER / MARK unreadable on its paint: the fix is in the ink pickers of `js/car/liverytex.js` or a team's
`logo3` in `js/data/teams.js`; `garage-check` runs `crest-marks` when you touch them.

## BEFORE pack — fetch, do not recapture

Never capture your own full-grid garage BEFORE pack (tens of minutes): fetch the
**Garage before** pack with `node tools/garage-angles-fetch.mjs`, then shoot
only AFTER angles → [references/before-pack.md](references/before-pack.md).

## Load on demand

- Adding a part, a wing look (`STYLES` row) or a visual field; ERS ids, ownership gate, node gates, mistakes → [references/workflow.md](references/workflow.md).
- Paint fields (fin/spine/cover/draft lockstep, `FINISH_SURFACE`, SIGNATURE / `FACTORY_PRESETS`) → [references/livery-fields.md](references/livery-fields.md).
- Paint design loop (spine-station → lit garage-angles → `--serve --watch` → `--pair` → paint guards) → [references/design-loop.md](references/design-loop.md).
- A PLACEMENT question (which surface answers it, what each is blind to) or the cover-design guards → [references/placement.md](references/placement.md).
- Any `node tools/shot/garage-angles.mjs` run beyond the lines above → [references/garage-angles.md](references/garage-angles.md); flag detail in [garage-angles-axes.md](references/garage-angles-axes.md); run contract in [shot-cli.md](references/shot-cli.md).
- Finding a garage file (sheet, bay, camera, arrival, prebuild, mesh) → [references/where-things-live.md](references/where-things-live.md).
