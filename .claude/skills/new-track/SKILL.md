---
name: new-track
description: "Use when adding a circuit or changing its layout, geometry, metadata, bridges or elevation (hill, crest, dip) in js/circuits/, or the in-game TRACK DESIGNER. Not corner/grade diagnosis → agent-view; matching the real place → survey-track; footbridge/gantry props → scenery-dress."
---

# Author or edit a track

Each circuit is a self-contained IIFE in `js/circuits/<id>.js` that pushes a plain
data object onto the global `window.TrackDefs` list — **the def is the single home
of everything about that circuit**: its real centreline (`path`), curated markings
(`sectors`/`turns`) and dressing rows (`barrier`, `furniture`, `kit`,
`standSet`, `cityStyle`); its `scenery(api)` closure is the second file of the
pair, `js/circuits/scenery/<id>.js`. Def factory: `js/track/core/def.js`
(`TrackDef.fromRaw`); `js/track/tracks.js` reads `TrackDefs`, builds a Catmull-Rom spline from `path` (a def without one is a build
error naming the circuit — there is no hand-authored fallback), and extrudes the
road, terrain, and prop meshes. Circuit loading, generated picker meta (built at deploy, never committed:
`npm run gen` or `node tools/gen/ensure-built.mjs` rebuilds `js/track/circuit-meta.js`), and the
manifest contract live in [AGENTS.md §Layout](../../../AGENTS.md#layout).

## Track-definition schema

Required keys: `id` (= filename), `name`, `gp`, `country`, `night`, `theme`,
`lengthKm`, `baseHW`, `tyreSeverity` (`tests/unit/tyre-model.test.mjs` reads it from every def file), and `path: { len, pts }` (the real centreline from
`tools/track/import-circuit-path.mjs`). Optional: `classic` (defaults false via `!!d.classic`), `reverse`/`startFrac`, `street`, `banked`,
`pal`, `sectors`/`turns` (racing-lap fracs), dressing rows (`furniture`, `kit`, `standSet`,
`barrier`, `cityStyle`), `bridges`, `elevations`. The annotated def with every field →
[references/schema.md](references/schema.md).

The dressing is not a def key, because the engine fetches it lazily per build. It is a second file — the `scenery(api)` closure
lives in `js/circuits/scenery/<id>.js` as
`(window.TrackScenery = window.TrackScenery || {})["<id>"] = function (api) {…}`
and is fetched per build (`LAZY_SCENERY` in `tools/manifest.cjs`). A circuit is
a PAIR of files; see the scenery-dress skill for the closure itself.

Coordinates are +Y up, arc position `s` in metres (0 → `track.total`), lateral
`x` in metres (+ = right of centreline). Orient a trace with `reverse` /
`startFrac`, never by editing `path.pts`; narrow a section with `hwZones`.

---

## Load on demand

- Every def field, annotated → [references/schema.md](references/schema.md).
- Add/edit workflow and the measured gotchas → [references/workflow.md](references/workflow.md). Start at its step 0: check the id is not already registered (madrid is). Step 2: run `node tools/track/new-circuit-checklist.mjs <id>` until it exits 0; it names every file a new circuit touches. A NEW circuit is the def + `scenery/<id>.js`, its id appended LAST in `CIRCUITS`; an OSM-sourced one also writes its reference feature with `node tools/track/stitch-osm-ring.mjs <id> --out tests/data/f1-circuit-reference.geojson` (step 1).
- The in-game TRACK DESIGNER (`js/editor/`: custom circuits, share codes, the WYSIWYG validator, themes/props) → [references/editor.md](references/editor.md).
- Headless verdict for any def edit: `node tools/track/audit-circuit.cjs <id> --json` runs verify, float, clip, coplanar, props, ground and groundAt in one call, against the baselines named in workflow.md.
