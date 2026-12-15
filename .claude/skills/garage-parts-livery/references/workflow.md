# Garage workflow, ERS ids, mistakes

Load this when adding a catalog option, wiring a SIGNATURE mesh, or chasing
career lock / ERS behaviour.

## Contents
- ERS is not a low/medium/high tier
- Career ownership is a write/UI gate
- Workflow
- Common mistakes

## ERS is not a low/medium/high tier

The `ers` category in `js/car/parts.js` is a flat list of named deploy maps.
There is **no option called "medium."** The ids are named deploy maps (`standard` is the 0-cost
baseline), plus one `SIGNATURE` clone per team, cost/stat-identical to its `equivalent`.
Signature ids are NOT a `sig_<team>_<category>` formula — they are named for
the thing (`sig_audi_quattro`, `sig_alpine_boost`), and the team segment is not
always the team id (`sig_rb_street`, `sig_aston_tunnel`).
Do not invent an id — grep `js/car/parts.js`, or point the
player at `cost`/`desc` ("cheapest recovery-biased option") instead of a name.

`Parts.ersProfile` only sets the 0..1 axes. Battery dynamics
(`drainFor`/`regenFor`/`otTimeFor` in `js/race/pace-math.js`, called from `js/game.js`) consume them.
Verify in-race via [agent-view state hooks](../../agent-view/references/state.md) / `__apex.physState()` (`ersDeploy`,
`ersRegen`, `drain`, `regen`, `otTime`). Measured deltas:
`../../../../docs/CAREER.md` (`harvest` vs `standard` vs `overcharge`).

## Career ownership is a write/UI gate

`Parts._resolve` / `getMods` / `getCost` are **ownership-blind** (`_resolve` still applies a career era's
regulation predicate `_legal` through `isOptionAvailable`). The garage greys
locked rows via `Parts.isOptionAvailable(opt, team, owned)` where `owned` comes
from `Career.owned()` / `G.careerOwned()`. Do not thread ownership into physics
resolution.

## Workflow

1. **Read the contract.** `../../../../docs/CAREER.md` and the category block in
   `js/car/parts.js`. New options need `visual` + registry if they change
   geometry; SIGNATURE entries must point at a valid `equivalent`.
2. **Edit catalog → derive, don't duplicate.** Stat multipliers flow through
   `resolveSetup`; ERS/aero axes re-scale from the category span. Do not add
   parallel battery or wing tables.
3. **Wire visuals.** Update `opt.visual` and confirm `Car3D` consumes the field.
   For SIGNATURE, the mesh differs but `getMods` matches the equivalent.
4. **Career UI only for ownership.** Locked-until-researched rows get the
   `locked` class via `Parts.isOptionAvailable(opt, team, G.careerOwned())` —
   not `_resolve` or a bare `Career.isOwned(...)`. Fitting still goes through
   `getTeamParts` / `saveTeamParts`; research through `Career.research(opt)`.
5. **Livery/finish.** Schemes in `js/car/liveries.js`; `fin`/`finArt` for the
   shark fin. Test chrome with `finish: "chrome"`, not `--refl=1` in the viewer
   (studio-only — see [playwright-probe car studio](../../playwright-probe/references/car-studio.md)).
6. **Visual verify** (BROWSER; `audit-parts` needs a server on 3456):
   ```sh
   # Own static server; dead DISPLAY cleared by launchChromium (tools/lib/harness.mjs; see shot-cli.md)
   node tools/shot/garage-angles.mjs --team=ferrari --views=spine --out=scratch/renders/garage-ferrari
   node tools/car/audit-parts.mjs --cats=aero
   ```
   `--preset=` overrides `--views=` — do not combine them. A studio or car-only still (`render-car.mjs`,
   `carview.html`) is playwright-probe's ([car studio](../../playwright-probe/references/car-studio.md)).

   **`garage-angles` is a MATRIX, and the boot is what costs** (the browser boot dwarfs each extra shot). So
   compare inside ONE run rather than across runs — every axis takes a comma
   list and the walk nests team → paint → parts → view → framing, cheapest
   innermost:
   ```sh
   node tools/shot/garage-angles.mjs --team=ferrari,mclaren --part.engine=all \
     --livery=default --spine-side=logo,duo --views=hero,side --zoom=0,8 --plan
   ```
   `--plan` prints the matrix as JSON and exits before Chromium — do that
   first, the product multiplies fast. (It is `--plan`, not `--dry-run`: any bare unknown flag,
   `--dry-run` included, exits 2 before Chromium. A `--field=value` or `--part.*` typo is rejected in
   Node by `--plan` (`invalid part.aero: …`, exit 1) — so run `--plan` first.)
   Parts are `--part.<category>=<id>[,<id>]`, one flag per category, with
   `--part.<category>=all` expanding to the catalog; ids are checked against
   `isOptionAvailable` for the team being shot, because a part locked to
   another team resolves to the DEFAULT
   silently (the trap that made an early audit report 100+ dead options).
   A `--spine-side` design is applied on top of the `--livery` it is crossed
   with, so a design can be seen on every paint job, not just the team default.
   **There is no "rear wing" category.** Wings live in the `aero` option list;
   a new rear-wing part is an `aero` row (`cost`, stat multipliers, `visual`
   with `rearSweep`/`rearTaper`/`beam`/`swan`/`tvane`, `visualTier`) that
   `Car3D.build` (`js/car/car3d.js`, `car-mesh.js`) reads. The node proof that it builds a distinct mesh is
   `parts-distinct-mesh` (in `garage-check`); a studio wing still is playwright-probe's `render-car.mjs --preset=wing`.
   **Front wing** is also the `aero` category (`frontSweep`/`frontTaper`/`frontRise` in `visual`).
   **Look-only vs new stats — decide first.** A new wing LOOK (no physics change) is a `STYLES` row in
   `js/car/parts.js` — a 6-tuple `[category, equivalent, id, label, desc, visualOverrides]` that copies
   cost and all stats from its `equivalent` and is open to every team (`style_aero_spoon`,
   `style_aero_twinplane` are the pattern). BROWSER-only preview (`--sheet` implies PNG `--shots`; without
   `--cars` it builds every car): `node tools/viewer/build-viewer.mjs --cars=<team> --sheet=parts:aero:<team>
   --match='^style_'`. Only NEW stats mean a full `CATALOG` row, which is a balance
   change `parts-ladder` judges.
   **A new visual field** (say a new `fw*` key) needs THREE edits: an entry in
   `VISUAL_FIELD_REGISTRY.geometry.<category>` (`parts.js`), a consumer in `car-body-geom.js`/`car3d.js`,
   and a row in the `PREVIEW` list of `tests/unit/aero-preview-fields.test.mjs` (absent = the shipped mesh).
   **A part carries no finish**: finish (`gloss`/`satin`/`chrome`) is a livery/team field
   (`Car3D.FINISH_SURFACE`, livery-fields.md) — do not invent a per-part finish field.
   New-option checklist: `id`, `label`, `cost`, `desc`, stat multipliers, `visual` (fields in
   `VISUAL_FIELD_REGISTRY`), `visualTier`; a team SIGNATURE clone needs `equivalent` (same cost/stats).
   Browser shots below: AFTER angles only (SKILL.md § BEFORE pack).
7. **Node gates before any browser** (no server; all of them in one call,
   `node tools/car/garage-check.mjs [--base <ref>] [--all] [--plan]`, ~50 s idle and minutes on a busy box
   (2m15s at loadavg 26, 2026-12-14), so ONE background task logging to `artifacts/logs/`, AGENTS.md rule 4): `npm run test:garage-unit`
   (its file list is `test:garage-unit` in `tests/groups.json`; it includes `parts-distinct-mesh` — every option must
   change the hashed mesh); plus
   `node --test tests/unit/parts-ladder.test.mjs` (a new-stats row must be worth buying: not dominated on
   all four stats) and `factory-ai-setup`. `parts-visual-distinctness` (the STYLE/SIGNATURE cost-and-stat
   parity pin) runs only in `test:sweeps-parts`.
   Browser specs: `tests/specs/parts-catalog.spec.js` (the category tabs),
   `parts-physics.spec.js` (mesh-hash collision) — the PR's CI (AGENTS.md rule 5).
8. **Test and ship.** `node tools/ci/pick-tests.mjs` names the groups the PR runs. Check the shell via `node tools/gen/gen-shell.mjs --check` ([shell/cache](../../check-changes/references/bump.md): `?v=dev`, no bump)
   before commit.

## Common mistakes

- Treating `Parts.CATALOG` as keyed by id — order matters; iterate the array.
- Giving SIGNATURE options different cost or stat multipliers (`parts-visual-distinctness` fails, sweeps tier only).
- Hand-writing a full `aero` CATALOG row for a look-only wing — that is a `STYLES` row (step 6).
- Treating `FACTORY_PRESETS` as mesh-only — AI cars take their aeroLoad and ERS deploy/regen from it
  (`factoryParts` in `js/game.js`'s field build; `factory-ai-setup.test.mjs`), so a preset edit moves AI
  pace; only the stat `mods` stay human-only (`modsFor`).
- Threading `owned` into `_resolve` / `getMods` — breaks non-career callers.
- Adding ERS/aero literals instead of deriving from catalog spans.
- Forgetting `visual` registry → silent geometry drift or
  `tests/specs/parts-physics.spec.js` failure.
- Confusing `--refl` (viewer studio gloss) with `finish: "chrome"`.
- Setting `finArt` equal to `fin` — tail graphic disappears.
- Using livery id `chrome` as chrome finish — it is a gloss palette named
  "Chrome".
