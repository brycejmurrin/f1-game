# GARDEN-EDITOR — js/editor and js/learn-drills structure

Read-only gardener survey. Deploy tip `a5a27ba0cf4625cabe6f68a56f191f9c4ab668d0` (2026-12-03). No behaviour change in this note. A copy that disagrees is recorded so a later carve can pin it; the numbers are not unified here.

Slice: `js/editor/` (21 files, 2636 of them in `designer.js`) and `js/learn-drills/` (17 files). Eight composer survey agents, one prior-art scout, one finding-verifier. Only rows re-read on this tip are ranked. Open PRs at survey time: 18. None of their file lists include `js/editor/` or `js/learn-drills/`. #8272 touches `js/ui/hud-layout-editor.js` only.

Closed #6885 (2026-11-26) already listed the designer god file, the wrap copies, the base64url copies, and a private mulberry32 in `shape.js`. There is no open tracking issue on this slice, so the rows that are still true are on this checklist with that provenance. #6559 stays the LEARN contract epic.

## Ranked checklist

Payoff against risk. Collides is "none" on every row (file lists above).

### 1. Charge medal function disagrees with `DrillCard.medalOf`

- What/where: `js/learn-drills/charge.js:35` `medals(r)` and `js/learn-drills/drill-card.js:19` `medalOf`. `js/learn-drills/registry.js:205` calls the function when `medals` is a function, otherwise `medalOf`.
- Hurts: Charge returns null unless `r.clean`. `medalOf` with the same tier object (`goldClean: true` at `charge.js:33`) still awards silver and bronze when the run is unclean. The comment at `charge.js:34` says the function replaced `cleanRequired`.
- Player impact: an unclean Charge lap that is fast enough for silver earns nothing today. Passing the `MEDALS` object instead of the function would start awarding it.
- Shape: keep one pure medal function. Add an explicit flag if every medal requires a clean run, and pin both behaviours. Do not delete `charge.js:35` in a "same ladder" carve.
- Pin first: a table of unclean + value inside the silver band, through `medals(r)` and through `medalOf(r, MEDALS)`.
- Risk: `apex26.learnMedals.v1` rows already stored.
- lsp: `lsp_symbols medals` (function defs in charge, dive, grip, telemetry). Bodies read at the lines above. Dive and grip and telemetry functions encode other rules (history, trail gate, fix-it); they are not this copy.

### 2. `designer.js` is still one IIFE for the whole screen

- What/where: `js/editor/designer.js:12`. 2636 lines. `lsp_outline` TrackDesigner `all:true` → 74 exported, 192 internal. Share counters `codeGeneration` / `shareGeneration` / `shareSession` at `:1266`. `encodeShareItem` at `:1274`. `cardCanvas` at `:2454`.
- Hurts: shell DOM, design rail, insight, elevation, share/import, share-card raster, and test-drive placement share one closure. Closed #6885 item 7 (then 2630 lines, same 74/192). No `editor/share-card.js` has landed.
- Payoff: the share-card raster (`cardCanvas`, `strokeOutline` `:2393`, `shareCard` `:2491`) can leave without touching the pointer rail.
- Shape: first carve `editor/share-card.js` via the existing `init` deps. Leave `build()` (`:784`) alone until that carve is green.
- Pin first: `TrackDesigner.state()` plus the APXT bytes of `encodeShareItem` for one fixture, and a pixel or path snapshot of `cardCanvas`.
- Risk: the card reads live design state. High if the carve closes over `G`.
- lsp: `lsp_outline file=js/editor/designer.js all:true`.

### 3. `track-themes.js` holds the catalog and the scenery factory

- What/where: `js/editor/track-themes.js:9`. 942 lines. `lsp_outline` → 13 exported, 108 internal. `PRESETS` `:24`, `DRESS` `:654`, `survey` `:457`, `sceneryFor` `:909`.
- Hurts: theme rows, look projection, a centreline survey, and per-theme dresser closures live in one IIFE. `ORDER` (`:15`) is the share-code theme index.
- Payoff: preset data can move without touching `sceneryFor`. A dresser change stops rewriting the catalog.
- Shape: first carve `ORDER` + `PRESETS` + `LOOK` into a data module. `TrackThemes` re-exports them. Do not reorder `ORDER`.
- Pin first: `tests/unit/track-themes-build.test.mjs`.
- Risk: share codes store the index. Append-only stays the rule.
- lsp: `lsp_outline file=js/editor/track-themes.js all:true`.

### 4. Storage caps are copied into the validator

- What/where: `js/editor/custom-tracks.js:22` `LIMITS` and `js/editor/validate.js:13` `LIMITS`. Shared keys at `validate.js:33`: `ptsMin: 8`, `ptsMax: 200`, `spacing: 8`, `hwMin: 5`, `hwMax: 8`, matching the registry. `validate.js:38` `MAP_HALF = 10000` is the registry `coord` written out again.
- Hurts: a storage edit and a RED edit are two edits. Judge-only keys (`lenMin`, `rMin`, `gradeRed`, start-straight metres) belong on the validator.
- Payoff: one edit moves the point cap, the spacing floor, and the map half-extent together.
- Shape: validate reads `CustomTracks.LIMITS` for those keys and keeps its own judge keys.
- Pin first: `tests/unit/track-validate-fleet.test.mjs` and `tests/unit/custom-tracks.test.mjs`.
- Risk: `fixes.js:29` already falls back to a third literal (`lenMin: 2500`, …) when `TrackValidate` is missing.
- lsp: both objects read. `lsp_outline` CustomTracks → 35 exported, 52 internal.

### 5. The 0.25 m lattice is four local functions

- What/where: `js/editor/designer.js:106` `lattice`, `js/editor/fixes.js:25` `q` and `:27` `lattice`, `js/editor/custom-tracks.js:46` `q`, `js/editor/elev-presets.js:9` `q`. `js/editor/profile.js:24` inlines the same `Math.round(v * 4) / 4`.
- Hurts: content ids and FIX ALL snaps depend on this grid (`custom-tracks.js:42` says storage and the share code share it). The four copies match today.
- Payoff: one `q` next to `CustomTracks.LIMITS`.
- Shape: export it from the registry (it already owns the lattice comment) and delete the locals.
- Pin first: codec round-trip and a FIX spacing remedy that leaves zone indices on the lattice (`tests/unit/track-codec.test.mjs`).
- Risk: low while the formula stays `* 4`.
- lsp: bodies read. `lsp_symbols lattice` from the designer survey: defs at `designer.js:106` and `fixes.js:27`.

### 6. Each on-track drill builds its own live card

- What/where: `js/learn-drills/dive.js:152` `guide` (hidden root, 280×148 canvas, `role=status`, RETRY → `port.retry()`). `js/learn-drills/charge.js:213` `draw` is the same chrome with a different paint. Survey `lsp_symbols guide` → 11 `function guide` defs under `js/learn-drills/` (charge, dive, grip, harvest, lines, rain-groove, taper, telemetry, torque, tyre-heat, wake) plus `createAeroGuide` in `aero.js`.
- Hurts: a focus, throttle, or RETRY change is eleven edits. Wake reuses aero's DOM ids (`learn-aero-guide`); that part was code-traced by the drill survey and is not re-ranked here.
- Payoff: one chrome factory; each drill keeps its paint function.
- Shape: `LearnWidget.create(G, port, { id, paint, tick })` beside `drill-card.js`. First carve: dive and charge.
- Pin first: `tests/unit/drill-registry.test.mjs` guide lifecycle (mount, hide, remove, RETRY).
- Risk: per-drill DOM ids and the 10 Hz versus one-frame paint loops.
- lsp: `lsp_symbols guide` (survey agent). Lead read `dive.js:152` and `charge.js:213`.

### 7. `insight.js` exports five jobs

- What/where: `js/editor/insight.js:15`. `lsp_outline` → 13 exported, 13 internal. Corners and speed (`bands` `:41`, `corners` `:129`), FIA (`fia` `:188`), track of the day (`totdSeed` `:284`), START FROM (`fromCircuit` `:289`), randomise scoring (`score` `:405`, `rate` `:414`).
- Hurts: a ToTD tweak and a corner-list tweak share the module. `TrackRandom` is the consumer of `rate` / `features` / `score`.
- Payoff: scoring can sit next to `js/editor/randomise.js`.
- Shape: move `features` / `score` / `rate` first. `TrackInsight` re-exports them for one release.
- Pin first: designer `designed()` / `TrackRandom.rank` on a fixed seed.
- Risk: `validate.js` also calls insight (`lsp_references` TrackInsight → validate, designer, insight, followup-tools; survey count 4 files).
- lsp: `lsp_outline file=js/editor/insight.js all:true`.

### 8. Control-polygon length is implemented twice

- What/where: `js/editor/custom-tracks.js:173` `polyLength` and `js/editor/shape.js:23` `polyLen`. Both sum `hypot` around the closed loop, closing chord included. `loopLength` at `custom-tracks.js:181` is the spacing-aware sibling and should stay.
- Hurts: the import pre-check and the geometry kit can drift by a chord.
- Payoff: `polyLength` becomes `TrackShape.polyLen(pts, true)`.
- Shape: that one-line switch. Leave `loopLength`.
- Pin first: `tests/unit/custom-tracks.test.mjs` length pre-check, including a loop that fails `LIMITS.spacing`.
- Risk: low. `polyLen` defaults `closed = true`.
- lsp: both bodies read.

### 9. Lap wrap still has local copies, and three `wrapS` signatures

- What/where: `M4.wrapMod` at `js/core/mat4.js:43` is `((v % n) + n) % n`. `lsp_references M4.wrapMod` → 7 refs in `pit-geom.js`, `mat4.js`, `race-control.js`, and zero under `js/editor/`. Editor locals: `js/editor/shape.js:14` `wrapI`, `js/editor/fixes.js:26` `wrap01`, `js/editor/zones.js:15` `wrap01`, `js/editor/insight.js:34` `wrapS(s, L)`. Elsewhere: `js/track/core/line.js:651` `wrapS(L, s)` and `js/game.js:1020` `wrapS(s)`.
- Hurts: closed #6885 item 5. The shared helper now exists; the editor did not move. Argument order differs across the three `wrapS` names.
- Payoff: editor call sites can use `M4.wrapMod` / `TrackShape.wrapI`. Do not rename `game.js` `wrapS`.
- Shape: `fixes.js` local `w` and `wrap01` first.
- Pin first: negative inputs and an `s` exactly equal to the lap length, through `wrapI`, `wrap01`, and `insight.wrapS`.
- Risk: `wrapIndex` at `mat4.js:41` rounds; `wrapMod` does not. A carve that picks `wrapIndex` changes indices.
- lsp: `lsp_references symbol=M4.wrapMod`; `lsp_definition` on the three `wrapS` sites.

### 10. Designer lap times use a different formatter than the HUD

- What/where: `js/editor/designer.js:108` `fmtLap`. Uses: `renderStats` `:1594` and `cardCanvas` `:2477` (`lsp_references` at that line → 3 rows, all in `designer.js`). `js/ui/dom.js:80` `Dom.fmtLap`.
- Hurts: designer rounds to tenths, always prints minutes, and returns `"—"` when `s` is not `> 0`. `Dom.fmtLap` rounds to thousandths and omits the minute when it is 0. `lsp_symbols fmtLap` → 6 defs (real-race-script, results alias, designer, phone-pad-codec, real-replay, dom).
- Player impact: the share card and the designer stats do not match the race HUD for the same number of seconds.
- Shape: one helper with an explicit empty token and an explicit decimal count. Do not point the card at `Dom.fmtLap` without a pin; the card text would change.
- Pin first: `0`, `NaN`, `45.1`, `59.9996`, `90.4` through both functions.
- Risk: share-card pixels and any test that snapshots the stats line.
- lsp: `lsp_definition` both bodies; `lsp_symbols fmtLap`; `lsp_references` designer.js:108.

### 11. `canvas.js` `create` is one 800-line closure

- What/where: `js/editor/canvas.js:52` `create` through the `return api` at `:858`. `thumb` at `:864` is already a separate export.
- Hurts: view transform, pointer state machine, heat paint, and the public API close over the same locals.
- Payoff: a `makeView` extract (the `toSX` block) is the smallest cut.
- Shape: that extract inside the file first. Do not split `render()` (do-not list).
- Pin first: existing designer canvas tests; insert-point index on a square loop.
- Risk: pointer capture and the mid-drag preview flag share the closure.
- lsp: `lsp_outline` DesignerCanvas → `create` `:52`, `thumb` `:864`. Verifier CONFIRMED the span.

### 12. Sample index is spelled two ways and they disagree on a thin set

- What/where: `js/editor/profile.js:82` and `js/editor/canvas.js:883` use `Math.round(s / total * n)`. `js/editor/fixes.js:145` uses `Math.round(s / (tr.total / tr.n))`. `fixes.js:382` matches the fixes spelling (`ds = tr.total / n`).
- Hurts: at `total = 2500.1`, `n = 1000`, `s = 3.7501499999999997` the wrapped indices are 1 and 2. A uniform draw of 1e6 samples in `[0, total)` produced 0 disagreements. A structured sweep (`step = total/8000` over six lengths and seven `n`) produced 21. The verifier's probe used the rounded literal `3.75015`, where both sides return 2, and reported REFUTED. The exact value above still splits.
- Player impact: a FIX and the elevation profile can point at neighbouring samples for the same arc position, rarely.
- Shape: one `sampleIndex(s, total, n)` with a golden table that includes this triple. Record which spelling the table freezes.
- Pin first: that triple, plus `s = 0` and `s = total`.
- Risk: freezing the wrong spelling moves a FIX target by one node.
- lsp: n/a (arithmetic). Bodies read. Lead `node -e` probe.

## Also confirmed, lower

- `fmtKm`: `js/editor/designer.js:107`, `js/editor/profile.js:27`, and `km` at `js/editor/fixes.js:28` are the same `(m / 1000).toFixed(2) + " km"`. `lsp_symbols fmtKm` → those two `fmtKm` defs. Pin a 999 m and a 2500 m string.
- Kerbs: `js/editor/codec.js:33` owns its own `KERB_STYLES` array. `js/editor/custom-tracks.js:41` is the frozen export. `js/editor/designer.js:113` already prefers `CustomTracks.KERB_STYLES` and keeps the same three names as a fallback. Carve the codec array only. Pin `tests/unit/track-codec.test.mjs` surface byte. Risk: the byte is an index.
- Grade numbers, do not collapse: `js/editor/elev-presets.js:12` `GRADE_MAX = 0.12` on control-polygon chords; `js/editor/validate.js:21` `gradeRed: 0.15` over `gradeWindowM: 40`. The preset comment already says the 15% red is a different measure. Name them in one module if a carve touches either.
- Two drill hosts: `DrillRegistry.create` (`registry.js:72`, `lsp_references` → `game.js` and the registry) and `ThumbDrill.launch` (`thumb-drill.js:122`) with `DrillRegistry.hold` (`registry.js:45`). Each snapshots flow, session, track, and practice goal. `js/ui/learn-door.js:230` `defineDrills` lists every `define()` again; `aero.js` does not call `define()` at eval and is registered only at `learn-door.js:238`. #6559 remains the contract epic. Pin `tests/unit/drill-registry.test.mjs` and `tests/unit/thumb-drill.test.mjs`.
- `custom-tracks.js` also owns storage, `Tracks.LIST` sync, collection import, and the title-door `create(G)` (`:685`). The limits carve (row 4) is the first cut; a file split waits on it.

## Still live from closed #6885, not re-ranked as new

- Item 3: `js/editor/codec.js:89` `b64url` / `:99` `unb64url` are still local. Verifier CONFIRMED they do not call `js/net/bytes.js`. Bad-input contracts still differ across share-code, bytes, and ghost-share (the #6885 note). Pin APXT round-trip before any move.
- Item 5: row 9 above.
- Item 7: row 2 above.
- Item 6 is stale: `js/editor/shape.js:343` is `return M4.rng32((seed >>> 0) || 1)`. The mulberry32 loop lives only at `js/core/mat4.js:31`. Seed 0 still maps to 1 on purpose (saved designs).

## Known, not ranked

- `designer.js` is a non-`create(G)` entry. The designer survey counted 23 `G.` text uses. G-FACADE-REVIEW already records this. A sub-façade needs a lane decision.
- Hunted bugs stay off this list: `remapZones` start-line slide, pit-opening window, clearance first-pair, stamp chord versus the validator, title-door ghost tap, UNDO dropping country.
- `js/editor/custom-tracks.js:37` now has `loopMax`. The old "no loopMax" note is stale.
- Open #6559 is the drills epic. This list does not re-file it.

## Not covered

Middle of `fixes.js` remedies, `randomise.js` after line 80, `stamps.js` after line 130, `torque.js` and `lines.js` beyond outline, full `props.js` `placeOne` tail. Ratchet file `tests/data/ratchets.json` has no `js/editor` or `js/learn-drills` row.

Re-measure-by: 2027-01-03
Tools used: lsp 236 · grep 86 · read 115 · subagents 18
(Sum of each agent's own tools-used line plus the lead's calls. The same symbol was queried more than once.)
