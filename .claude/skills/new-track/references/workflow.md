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
   projection the committed `path`s use (verify with `--self-check`
   before trusting a new entry):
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
   node tools/track/stitch-osm-ring.mjs <id>     # ad hoc instead: --bbox <s,w,n,e> --target <m>
   node tools/track/import-circuit-path.mjs --source artifacts/osm-rings.geojson <id>:<id>
   ```
   (header of `stitch-osm-ring.mjs`: its output file and the shape-error gate).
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

2. **Register it** (new tracks only; `node tools/track/new-circuit-checklist.mjs <id>` prints one ok/TODO/info row per
   touchpoint below, `--capture-golden` writes the def-factory hash): add the id to the `CIRCUITS` array in
   `tools/manifest.cjs` (the roster source of truth), then run `npm run gen`. A circuit
   has NO `<script>` tag: `gen-circuit-meta.mjs` (first step of `npm run gen`) rewrites the
   picker roster `js/track/circuit-meta.js`, and the full def hydrates per pick via
   `LAZY_CIRCUIT` / `ensureCircuit`. `circuit-meta.js` is BUILT, never committed (AGENTS.md
   rule 11): gitignored, never hand-edited; the test runners, SessionStart and the git hooks
   rebuild it, and the deploy renders it from source, so a circuit PR commits only its sources. Never hand-edit a `?v=` tag ([shell/cache](../../check-changes/references/bump.md): `?v=dev`, no bump).
   `CIRCUITS` order == `Tracks.LIST` == picker order:

   - **Always APPEND the id at the END of `CIRCUITS`**, never interleave: a stored
     `apex26.track` is a positional index, so an insert re-points every saved pick
     below it (the comment above `CIRCUITS` in `manifest.cjs`).
   - **`classic` decides SEASON membership, position does not.** `Tracks.SEASON` is
     `LIST.filter(t => !t.classic)` (istanbul and portimao already sit among the
     classics). Not a current-season round → set `classic: true` in the def; a
     missing flag adds a season round and breaks `SEASON.length`.
   - **The roster count is asserted.** It is a forcing function, not a budget — raise
     it deliberately, in the commit that adds the circuit, and say why. Adding a circuit
     means updating, in the same commit:
     1. `index.html`'s `<meta name="description">` "Drive N real circuits" AND `manifest.json`'s
        `description` "a N-round season plus M classic circuits" (plain copy, not `@gen-shell`;
        `tests/unit/circuit-count-shell.test.mjs` pins both to `Tracks.LIST` / `SEASON` / classics),
     2. `tests/specs/f1-track-accuracy.spec.js` — a `CIRCUIT_MAP` row AND a matching feature
        in `tests/data/f1-circuit-reference.geojson` (its count derives from the map). The spec
        asserts the game's circuits and the map are the same SET, so a circuit with no
        reference feature fails outright.
     3. `tools/check/offline-precache-check.cjs` derives the scenery-file count from disk: no edit (a browser tool: the parent runs it),
     4. `js/ui/flags.js` if the country is new — `tests/unit/flags.test.mjs`
        fails on a circuit whose country has no drawn flag,
     5. `tests/data/landmarks/<id>.json` for a hero landmark (`js/circuits/AGENTS.md`),
        and a `docs/tracks/<id>.md` note,
     6. the `tools/track/*-baseline.json` audits (clip, coplanar, float; props-tris is a ratchet) and the
        `"<id>"` rows of `tests/data/scenery-audit-baseline.json` (`ground-audit.cjs`; `tests/unit/scenery-ground-audit.test.mjs`)
        at EXACTLY the measured
        value. A cap above the measurement fails as loudly as one below, and an
        absent id means a cap of 0 — so a clean circuit needs no row (the shipped
        baselines also carry explicit 0 rows; both pass),
     7. `tests/data/def-factory-golden.json` `hashes` — one row per shipped circuit
        (`tests/unit/track-def-factory.test.mjs` fails "no golden row" and asserts rows ==
        shipped circuits). To capture it, add the row with a placeholder value, run that
        test, and paste the hash its `<id>: <hash> != golden …` line prints,
     8. the def-file count literal in `tests/unit/tyre-model.test.mjs` (its tyreSeverity test),
     9. nothing for `tools/shot/scenery-locations.json`: it is BUILT ON DEMAND and gitignored since 2026-11-11
        (`ON_DEMAND_PATHS`, `tools/lib/generated-paths.mjs`). Its next reader rebuilds it
        (`node tools/gen/ensure-built.mjs --with tools/shot/scenery-locations.json`, ~47 s), and the merge gate
        builds it on the merge: a viewpoint that no longer emits refuses the PR. Never commit or hand-edit it.
     Optional per-id tables (absent = the default; no unit test was found requiring a
     row on 2026-10-27): `js/lighting/presets.js` `"<id>|tod|wx"` rows, `js/data/circuit-lore.js`.
     Removing a circuit instead is a FOUR-file pass, not the three this file
     used to name: `js/circuits/<id>.js`, `js/circuits/scenery/<id>.js`, its
     `CIRCUITS` entry, and every row above; then `npm run gen` (circuit-meta).

3. **Headless build guard and generated-file sync** — the fast pre-push checks, no browser:
   ```sh
   node tools/track/verify-track.cjs <id>     # OK <id>: props X verts (road Y, terrain Z); --all for the fleet
   npm run gen:check                          # shell drift after a manifest change (?v=dev, no bump); rebuilds circuit-meta
   ```
   A non-zero `verify-track` exit means the spline/road/terrain build or the
   `scenery(api)` callback **threw** — which in the running game would strand the
   player on the menu. Common causes: a missing destructure (`out` not pulled
   from `api`), a node index out of range, or bad track data.

4. **Visual check** — `__apex.tracks()` lists the id; then load and screenshot it
   (the `playwright-probe` skill's `shot.mjs`; main session only — in a subagent list this step as not run, AGENTS.md rule 10):
   ```js
   await __apex.race("<id>"); __apex.park(0.1);    // stationary at 10% lap (unawaited, race() leaves the previous track)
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
node tools/track/audit-circuit.cjs <id> --json        # all of the below in one run (--checks verify,float,clip,coplanar,props,ground)
node tools/track/verify-track.cjs <id>                 # seconds; OK line + guard drops (a suppressed count is not a fail)
node tools/track/clip-audit.cjs <id>                   # severe-spot count vs tools/track/clip-baseline.json
node tools/track/coplanar-audit.cjs <id>               # z-fight count vs coplanar-baseline.json
node tools/track/float-audit.cjs <id>                  # floating props vs float-baseline.json (absent id = 0)
node tools/track/props-tris.cjs <id>                   # tris vs props-tris-baseline.json (ratchet: tests/unit/props-tri-ratchet.test.mjs)
node tools/track/ground-audit.cjs --all --gate         # buried/unsupported/flatCoplanar vs tests/data/scenery-audit-baseline.json (ratchet)
node tools/track/rotate-markings.cjs --check           # read-only proposed transformation; NOT a stale/fresh verdict and NOT idempotent
```
`rotate-markings.cjs --write` is denied in `.claude/settings.json` `permissions.deny`: verify the Turn 1/apex
evidence, then apply the `--check` proposal by editing the def's `turns`/`sectors` yourself.
Green = each count equals its `"<id>"` row in `tools/track/{clip,coplanar,float}-baseline.json` (an absent float row = 0) and in `tests/data/scenery-audit-baseline.json`; `props-tris-baseline.json` is a ratchet ceiling, so a lower measure is fine. Read the rows, never a number quoted in prose. Re-run after the edit;
a geometry/scenery edit that moves a count means updating that baseline row to the measured value, in the same commit,
and the merge gate builds `tools/shot/scenery-locations.json` from the merged circuits (step 2, item 9); nothing is committed for it.
`import-circuit-path.mjs --self-check` can exit 1 on a known committed-path drift row (see `docs/archive/plans/skilltest-content-pipeline.md`); a FAIL row for the circuit you touched is yours.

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
- **Audits that move** (no browser): `verify-track <id>` (throws); `clip-audit` and `coplanar-audit` (a bridge deck adds overhead faces: `--overhead`); `float-audit` and `props-tris` (pillars, re-seated props); `tests/unit/elevation-smoothness.test.mjs` (grade cap; baked ids only, skips bridge windows); `tests/unit/track-foundation.test.mjs` / `circuit-def-fields.test.mjs` (def shape, and the gate for an elevation edit: it pins where Spa's and Monaco's
  extremes fall and Spa's 18 % grade cap at Raidillon).
  - Baselines: the `"<id>"` rows of `tools/track/*-baseline.json` (props-tris is a ceiling; float absent = 0).
  - Node-VM twin (heavy: background it, AGENTS.md rule 4): `tests/unit/elevation-tracks-vm.test.mjs`.
  - Browser-only, in CI group `circuits` (the PR's own CI; a whole group is Bryce's opt-in): `terrain-over-road.spec.js`, `elevation-tracks.spec.js`, `circuit-foundation.spec.js` (APEX_CIRCUITS=<id> on a circuit-only PR).
  - `undulate` ripple is added after the bumps, so measure `py` from `Tracks.build(def)`, not the numbers you typed.
- **Reading heights/curvature with no browser:** `require("./tools/lib/track-build-vm.cjs")` (from the repo root).buildContext().Tracks.buildCenterline(def)` returns `{n,total,py,curv,...}` (`py[k]`, `curv[k]` per point; `__apex.trackProfile()` is the browser twin). Mutating `def.elevations` on the VM's def before the call previews a bump without editing the circuit; edit it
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
  line, re-seat them from `tools/track/rotate-markings.cjs --check`'s proposal, edited into the
  def by hand (`--write` is denied; once per circuit). A def without `turns` falls back to **curvature-peak**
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
