# New-track workflow and gotchas

Load from the SKILL.md index when the task needs this detail.

## Contents
- Workflow
- Editing an existing circuit (no browser)
- Adding a bridge or an elevation bump to an existing def
- Gotchas

## Workflow

0. **Already registered?** Before adding anything:
   `ls js/circuits/<id>.js; grep -n '"<id>"' tools/manifest.cjs; grep -n '<id>' tools/track/import-circuit-path.mjs`
   and read `docs/tracks/<id>.md` if it exists. If the id is present (madrid, for one), skip to
   "Editing an existing circuit" below.

1. **Create / edit** `js/circuits/<id>.js` with the schema above. Copy a similar
   existing track (`js/circuits/spa.js` for a green/forest road course,
   `js/circuits/monaco.js` for a street circuit, `js/circuits/monza.js` for a parkland
   layout) and adapt it — don't start from a blank file.

   **Real-world centreline (OSM) — `path` is REQUIRED.** `tools/track/import-circuit-path.mjs`
   pulls the centreline from `bacinger/f1-circuits` (ODbL-1.0) in the same
   projection the committed `path`s use. `--self-check` fetches bacinger (network) and covers the bacinger ids
   only (`COMMITTED` + `CLASSICS`; an OSM id reads "Unsupported self-check circuits"):
   ```sh
   node tools/track/import-circuit-path.mjs --self-check            # re-projects the ids in COMMITTED + CLASSICS, not every circuit
   node tools/track/import-circuit-path.mjs <gameId>:<featureId>     # emit one new `path:` line
   node tools/track/import-circuit-path.mjs --classics               # emit every CLASSICS trace at once
   ```
   **Not in bacinger (e.g. Portimão)?** every bacinger feature already ships,
   so a further circuit comes from OpenStreetMap: add a row to
   `tools/track/osm-circuits.json` `circuits` (`name`, `country`, `bbox`
   `[s,w,n,e]`, `target` = the real lap length in metres of the configuration
   F1 raced, from its Wikipedia infobox — a wrong number picks a wrong layout; where the
   venue was rebuilt the row's `_doc` says to use the CURRENT length — plus `location` and `gp` years), then
   ```sh
   node tools/track/stitch-osm-ring.mjs <id> --out tests/data/f1-circuit-reference.geojson   # ad hoc: --bbox <s,w,n,e> --target <m>
   node tools/track/import-circuit-path.mjs --source tests/data/f1-circuit-reference.geojson <id>:<id>
   ```
   Writing straight into the reference geojson is the only route for an OSM feature
   (`node tools/track/refresh-f1-circuit-reference.mjs` is bacinger-only): the merge keeps the header and every other
   feature byte for byte, and the accuracy spec fails a circuit with no feature. Then add `<id>: "<id>"`
   to `OSM` in `tools/lib/circuit-features.cjs`. The accuracy gate for an OSM circuit is the stitch's
   `OK` line (stitched vs researched length, 2 % bar), not `--self-check`; record it in the def header.
   `bake-elevation.mjs` reads the same row for an SRTM profile.

   Paste the emitted `path: { len, pts }` line into the new def. Then author
   `turns` (and `sectors` if researched), `furniture`, `kit`, `standSet` and —
   for street/modern circuits — `barrier` / `cityStyle`; copy a sibling's rows
   as the starting point.

   **1b. The scenery file — a circuit is a PAIR.** `LAZY_SCENERY` in `tools/manifest.cjs` maps EVERY
   `CIRCUITS` id to `js/circuits/scenery/<id>.js`, so create it in the same commit: copy a sibling's
   scenery file and rename its `(window.TrackScenery = window.TrackScenery || {})["<id>"]` key. The
   body (trees, stands, barriers) → skill scenery-dress. Seat feet with `groundAt`, not the sibling's raw
   `terrainYAt`: a new file is allowed 0 raw calls (`scenery-terrainyat-ratchet`, #7333).

   **Designer presets from TUMFTM (optional, not a shipped def).** For layouts
   Apex does not carry (Norisring, Moscow Raceway, Oschersleben, Nürburgring
   DTM), convert the LGPL [racetrack-database](https://github.com/TUMFTM/racetrack-database)
   CSV into a TRACK DESIGNER import envelope — do **not** paste it into
   `js/circuits/` without a full authoring pass:
   ```sh
   node tools/track/tumftm-import.mjs --missing
   node tools/track/tumftm-import.mjs Norisring --fetch -o artifacts/tumftm/
   ```
   Licence, overlap table, and why racelines stay offline:
   `docs/notes/TUMFTM-RACETRACK-DATABASE.md`.

2. **Register it** (new tracks only). Append the id to `CIRCUITS` in `tools/manifest.cjs` (the roster source of
   truth), run `npm run gen`, then run the checklist until it exits 0:
   ```sh
   node tools/track/new-circuit-checklist.mjs <id>                   # one ok|TODO|info row per touchpoint; exit 1 on a TODO
   node tools/track/new-circuit-checklist.mjs <id> --capture-golden  # writes the tests/data/def-factory-golden.json row
   ```
   Its rows are the touchpoint list (def + scenery pair, `CIRCUITS`, `CIRCUIT_MAP` in `tools/lib/circuit-features.cjs`,
   the reference feature, the shell count, the flag, the golden hash, the tyre-model def count, landmark/track-note,
   the audit baselines); read a row's own text for the fix, not a copy here. A circuit has NO `<script>` tag:
   `npm run gen` rewrites the picker roster `js/track/circuit-meta.js`, BUILT and never committed (AGENTS.md rule 11),
   and the full def hydrates per pick via `LAZY_CIRCUIT` / `ensureCircuit`. No `?v=` edit
   ([shell/cache](../../check-changes/references/bump.md): `?v=dev`, no bump). The WHY the checklist cannot carry:

   - **APPEND the id at the END of `CIRCUITS`**, never interleave: a stored `apex26.track` is a positional index
     into `CIRCUITS` == `Tracks.LIST` == picker order, so an insert re-points every saved pick below it.
   - **`classic` decides SEASON membership, position does not.** `Tracks.SEASON` is
     `LIST.filter(t => !t.classic)`. Not a current-season round → `classic: true` in the def; a missing flag adds a
     season round and breaks `SEASON.length`.
   - **The roster count is a forcing function, not a budget**: raise it in the commit that adds the circuit and say
     why. The shell row reads only `index.html`; `manifest.json`'s `description` ("a N-round season plus M classic
     circuits") moves too (`tests/unit/circuit-count-shell.test.mjs` pins both).
   - **Baselines at EXACTLY the measured value** (`node tools/track/audit-circuit.cjs <id> --json`): a cap above the measurement fails
     as loudly as one below; an absent row is a cap of 0, so a clean circuit needs none (the checklist says `info`).

   Not on the checklist: the foundation case module (step 5), the `tools/track/osm-circuits.json` row for an OSM
   circuit (step 1), and the optional per-id tables `js/lighting/presets.js` `"<id>|tod|wx"` rows and
   `js/data/circuit-lore.js`. `tools/shot/scenery-locations.json` needs nothing: it is built on demand, gitignored,
   and the merge gate rebuilds it. Removing a circuit is the same pass in reverse: both files, the `CIRCUITS` entry,
   every row the checklist reads, then `npm run gen`.

3. **Headless build guard and generated-file sync** — the fast pre-push checks, no browser:
   ```sh
   node tools/track/verify-track.cjs <id>     # OK <id>: props X verts (road Y, terrain Z); --all for the fleet
   npm run gen:check                          # shell drift after a manifest change (?v=dev, no bump); rebuilds circuit-meta
   ```
   A non-zero `verify-track` exit means the spline/road/terrain build or the
   `scenery(api)` callback **threw** — which in the running game would strand the
   player on the menu. Common causes: a missing destructure (`out` not pulled
   from `api`), a node index out of range, or bad track data.

4. **Geometry check** — headless first (Node VM, no browser, a few seconds; fine in a subagent):
   ```sh
   node tools/shot/agent.mjs <id> track --what corners --vm    # also sectors (lengthM vs realLengthKm) | profile | all
   ```
   Then the visual check, main session only (in a subagent list it as not run, AGENTS.md rule 10):
   `__apex.tracks()` lists the id; load and screenshot it (the `playwright-probe` skill's `node tools/shot/shot.mjs`):
   ```js
   await __apex.race("<id>"); __apex.park(0.1);    // stationary at 10% lap; await race(): an un-awaited park() acts on the previous track
   __apex.orbit(0.1, 45, 15, 40);                  // inspect from all sides
   __apex.trackProfile();                          // [{frac,y,k,hw,slope}] elevation/curvature sanity
   ```

5. **Tests** — `node tools/ci/pick-tests.mjs` names the groups; browser specs never run locally
   (AGENTS.md rule 5). The `test:circuits` group holds the circuit foundations — one spec,
   `tests/specs/circuit-foundation.spec.js`, registering a case module per circuit
   (`tests/specs/foundation/<id>.js`, the file name IS the id; the ADAPTED albert-park, cota and imola keep
   their own `<id>-foundation.spec.js`) — plus `f1-track-accuracy.spec.js` and `terrain-over-road.spec.js`;
   the PR run covers it; a whole `circuits` group (`remote-group.mjs`) is Bryce's opt-in.
   A NEW circuit's foundation is `tests/specs/foundation/<id>.js` (`export default function register()`
   holding its `test(...)` calls) plus its import and `REGISTER` entry in circuit-foundation.spec.js; no
   `tests/groups.json` row (the group globs `tests/specs/*-foundation.spec.js`). Not every circuit has one
   (madrid does not). Check the wiring locally, without a browser, with
   `node --test tests/unit/foundation-roster.test.mjs` (it fails if the spec and the case modules disagree).

## Editing an existing circuit (no browser)

Before an edit, read `docs/tracks/<id>.md` (and `docs/tracks/START-LINES.md`); a hero-landmark edit also touches
`tests/data/landmarks/<id>.json` (rules in `js/circuits/AGENTS.md`). Then:
```sh
node tools/track/audit-circuit.cjs <id> --json   # ~30 s: verify, float, clip, coplanar, props, ground, groundAt; --checks <subset>
```
To drill into one count, each check is its audit's own single-track mode (`verify-track`, `float-audit`, `clip-audit`,
`coplanar-audit`, `props-tris`, `ground-audit` under `tools/track/`); the `node tools/track/audit-circuit.cjs` header maps check → command → baseline.
Green = each count equals its `"<id>"` row in `tools/track/{clip,coplanar,float}-baseline.json` (an absent float row = 0) and in `tests/data/scenery-audit-baseline.json` (groundAt: `tests/data/ground-fallback-baseline.json`); `props-tris-baseline.json` is a ratchet ceiling, so a lower measure is fine. Read the rows, never a number quoted in prose. Re-run after the edit;
a geometry/scenery edit that moves a count means updating that baseline row to the measured value, in the same commit,
and the merge gate builds `tools/shot/scenery-locations.json` from the merged circuits (step 2); nothing is committed for it.
`node tools/track/import-circuit-path.mjs --self-check` can exit 1 on a known committed-path drift row (see `docs/archive/plans/skilltest-content-pipeline.md`); a FAIL row for the circuit you touched is yours.

## Adding a bridge or an elevation bump to an existing def

Both are cosine bumps `{ s, halfM, rise }` (full width 2 x halfM, peak `rise` m), added to the road height in `buildCenterline` (`js/track/tracks.js` (`buildCenterline`)).
- **`elevations`** — terrain follows the road.
  - Silently DROPPED (`js/track/core/def.js` `fromRaw`) when the id has a profile in `js/track/circuit-elevations.js` (SRTM bake).
  - Then edit the bake (`tools/gen/bake-elevation.mjs`), not the def. Check first: `grep -c "^    <id>:" js/track/circuit-elevations.js`.
- **`bridges`** — the road lifts.
  - `profile()` in `js/track/core/surface.js` (`if (def.bridges)`) carves the ground back flat under the deck.
  - The `const brs = def.bridges` block in `js/track/scenery/build-props.js` adds four pillar pairs.
  - Only suzuka has one; pick `s` from the real crossover (a bridge over nothing is a bare hump), and keep `halfM` short.
- **`s` frame:** authored against `sceneryStartFrac` (else `startFrac`), remapped to racing frac by `materializeListPoints`, then shifted by `def._sceneryShift` at every consumer (road, ground carve, pillars).
  - `_sceneryShift` is nonzero ONLY when the def names `sceneryStartFrac`; with none, `s` is a plain racing-lap fraction.
  - With it: `racing = authored + _sceneryShift - sceneryStartFrac` (read imola's def for a worked case).
  - Never add `sceneryStartFrac` to compensate; never read `b.s`/`e.s` raw in new code, add `+ (def._sceneryShift || 0)`.
- **Audits that move** (no browser): `verify-track <id>` (throws); `clip-audit`; `coplanar-audit` (a bridge deck adds overhead faces: `--overhead`, a coplanar-audit flag only); `float-audit` and `props-tris` (pillars, re-seated props); `tests/unit/elevation-smoothness.test.mjs` (grade cap; baked ids only, skips bridge windows); `tests/unit/track-foundation.test.mjs` (~1 min: background it, AGENTS.md rule 4) / `circuit-def-fields.test.mjs` (def shape, and the gate for an elevation edit: it pins where Spa's and Monaco's
  extremes fall and Spa's 18 % grade cap at Raidillon).
  - Baselines: the `"<id>"` rows of `tools/track/*-baseline.json` (props-tris is a ceiling; float absent = 0) and of
    `tests/data/scenery-audit-baseline.json` (its gate `tests/unit/scenery-ground-audit.test.mjs` is heavy: background it).
  - Node-VM twin (heavy: background it, AGENTS.md rule 4): `tests/unit/elevation-tracks-vm.test.mjs`.
  - Browser-only, in CI group `circuits` (the PR's own CI; a whole group is Bryce's opt-in): `terrain-over-road.spec.js`, `elevation-tracks.spec.js`, `circuit-foundation.spec.js` (APEX_CIRCUITS=<id> on a circuit-only PR).
  - The `undulate: true` ripple is added after the bumps inside `Tracks.buildCenterline(def)` (no full build needed), so
    measure `py` from it (next row), not the numbers you typed.
- **Reading heights/curvature with no browser:** `const { Tracks } = require("./tools/lib/track-build-vm.cjs").buildContext(); const def = Tracks.LIST.find((d) => d.id === "<id>"); Tracks.buildCenterline(def)` (from the repo root) returns `{n,total,py,curv,...}` (`py[k]`, `curv[k]` per point; `__apex.trackProfile()` is the browser twin). Mutating `def.elevations` on the VM's def before the call previews a bump without editing the circuit; edit it
  before the first build (the lazy `points` getter re-maps `elevations[].s` in place, so a value written after it, or on a
  shallow copy of a cold def, lands ~0.0125 lap off).
- **Hand-off note** to leave in the PR: which key, `s`/`halfM`/`rise`, the measured audit counts before and after, and which baseline rows you updated.

## Gotchas

- **Never edit `path.pts` by hand.** `realPoints()` keeps the trace index-for-index and `startFrac` counts in it, so a
  hand edit shifts every fraction. Orient with `reverse`/`startFrac`, narrow with `hwZones`.
- **Cloning a track:** copy the whole def — `path`, `turns`, `furniture`,
  `kit`, `standSet` and the rest come with it, because the def is the single
  home. Nothing in `js/track/` is keyed by circuit id.
- **`turns` are RACING-LAP fractions**, never fmap'd: when `startFrac` moves the
  line, re-seat them by measuring (`node tools/shot/agent.mjs <id> track --what corners --vm`) and editing the def.
  `tools/track/rotate-markings.cjs` is NOT that tool: it acts only on a def that carries `sceneryStartFrac` (a plain
  def gets no proposal) and is not idempotent (an already-rotated circuit gets a second, wrong rotation). Use it only
  when a circuit first opts into `sceneryStartFrac`, always `--check <id>`, and hand-edit its proposal into the def
  (`--write` is denied in `.claude/settings.json`). A def without `turns` falls back to **curvature-peak**
  `__apex.corners()` for corner boards — not the curated FIA apexes. The
  `classic: true` circuits carry `turns` (the N strongest curvature peaks,
  N = the real turn count). Every def now carries `sectors`; where no FIA
  split was researched they sit at ~1/3 and ~2/3, snapped to the nearest
  straight (a missing key still falls back to thirds). (`import-circuit-path --classics` covers only
  the subset that tool holds traces for, not the classic roster.)
- **`apex26.track` is a positional index** into `Tracks.LIST` (same order as
  `tools/manifest.cjs` `CIRCUITS`). Do not reorder the circuit block casually —
  saved track picks and season routing will point at the wrong def.
- **`street: true` removes the terrain ribbon** — barriers must line the edge or
  the road floats over the floor slab.
- For the `scenery(api)` body (trees, buildings, barriers, mountains), use the
  dedicated **scenery-dress** skill.
