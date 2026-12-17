# Fix a floating / sunk prop

Steps 1-2 in one call: `node tools/track/scenery-triage.cjs <id> [--force]` audits, runs `--why` on a FAIL and prints
each emitting line with its source; the fix stays yours.

1. Find it: `node tools/track/float-audit.cjs <id> --why` names each unsupported cluster's emitting
   source line (reports a prop base > `THRESH` above ground that nothing beneath supports; the constants,
   `THRESH` among them, sit at the top of the tool, so a hover under `THRESH` reads clean). Buried/unsupported prims:
   `node tools/track/ground-audit.cjs <id> --why`. A floater float-audit calls clean (a stand on a cantilever or a gap) shows only as
   ground-audit's `footprintSupport` advisory: `WARN <id> unsupportedFootprint <gap>m … @circuits/scenery/<id>.js:<line>`
   (the line may be a helper lambda: read its caller).
2. Read the call in `js/circuits/scenery/<id>.js` (grep the helper name at that frac).
3. Footing: `place`/`prop`/`anchor` use raycast terrain, else `groundYAt`; `grandstandEx`
   (`js/track/scenery/stands.js`) seats its shell with `groundYAt(k, gap + offset)` at the stand's CENTRE node,
   so a long stand on a cross-slope or a crest does not follow the ground. Try a smaller `gap` or `len`,
   split into two stands, or `anchor()` + `c[1]`.
   **A floating `forestEdge` treeline is different:** the call is DEFERRED (`nature.js` pushes it to
   `deferredFoliage`; `build-props.js` runs `forestEdgeNow` after `scenery()` returns) and the ENGINE seats
   each crown, so `gap`/`len`/`anchor()` do not reach it. On steep ground (Spa's Eau Rouge climb) crowns
   plant at trackside height and hang over the valley: END the `forestEdge` span before the slope and
   plant that stretch per tree — an `along()` loop calling the wrapped `pine()`, which seats each tree
   itself; skip a tree whose crown footprint spans a drop, testing the ground across it with `groundAt`
   (never a raw `terrainYAt` foot: SKILL.md §Helper families). `js/circuits/scenery/spa.js` is the model:
   grep `Eau Rouge / Raidillon climb is too steep`, then `forestRank` → `plantPine` → `crownClear`.
   Never reuse one ground sample across a wide span: Trap B in `docs/SCENERY-API.md` §Grounding.
4. Done = SKILL.md "Grounded". If the cause is the helper itself (`js/track/scenery/*.js`), the fix hits
   every circuit, and the fleet is CI's job, not a local run (AGENTS.md rule 3): the `sweeps` job
   (`.github/workflows/ci.yml`, group `test:sweeps`) runs the float, clip, coplanar and ground audits on every
   circuit (`scenery-grounding`, `prop-clipping`, `coplanar-faces`, `scenery-ground-audit` tests) on a ready PR
   only (a draft's fast tier skips it). Locally run ONE
   dense circuit: `node tools/track/audit-circuit.cjs <id>` and `node tools/track/props-tris.cjs <id>` (no gate),
   each a background task (AGENTS.md rule 4).
