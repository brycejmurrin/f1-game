# js/circuits/ — circuit DATA only

One file per circuit (`ls js/circuits/*.js`). Engine behaviour lives in `js/track/` — if a fix
needs code, it goes there; these files carry layout, palette, theme and metadata;
the `scenery(api)` callback lives beside them in `js/circuits/scenery/<id>.js`,
lazy-loaded (reference: `docs/SCENERY-API.md`).

- **No `<script>` tag: `CIRCUITS` order in `tools/manifest.cjs` == `Tracks.LIST` ==
  picker order.** Append a new id LAST, never interleave (a saved `apex26.track` is a
  positional index); a full def hydrates per pick via `LAZY_CIRCUIT`. A new circuit is
  `<id>.js` + `scenery/<id>.js` + its registration rows (skill new-track, workflow steps 1-2).
- **Frac-keyed tables and `def._sceneryShift`**: write fracs in the def's own
  frame; the rule lives in `js/track/CLAUDE.md`.
- **A hero landmark is registered in `tests/data/landmarks/<id>.json`**
  (`{ "why": "...", "ids": [...] }`), one file per circuit: each id must be a
  `modelGroup("<id>", …, { required: true })` in `scenery/<id>.js` that
  the built scenery emits (footprint-rejected-baseline, `test:sweeps`: a pit-complex
  overlap or an outer `onTrack` guard drops it). Never a shared list — that is what made every
  scenery PR conflict with every other.
- **A pit building that is a landmark is named in the def**: `pit: { building: "<modelGroup id>" }`
  lets that one required group stand on the garage row and drops the engine's generic shell (the
  lane, bays and door frames stay). It must ship and cover every bay or the build fails; rules in
  `docs/SCENERY-API.md` §Collision and shared dressing (Estoril is the adopter).
- **Farm buildings use `api.landmarkKit.barn` / `farmstead` / `silo`**, not
  hand-rolled box + prism pairs (adopted by dijon, silverstone, redbull; #7874).
  Ferris-wheel lattice members use `api.landmarkKit.wheelStrut` (singapore,
  vegas, zandvoort; #7874). Far-horizon ridge rings use
  `api.landmarkKit.ridgeRing` (thirteen circuits; #7874).
- After ANY edit: `node tools/track/verify-track.cjs <id>` FIRST (seconds), then the
  groups `node tools/ci/pick-tests.mjs` names. A misplaced prop or terrain
  reading usually means a raw-frac mistake, not a geometry bug.
