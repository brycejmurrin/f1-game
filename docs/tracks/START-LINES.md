# Start/finish lines — the derivation, the values, and what moving them touches

Campaign closed — this doc is the campaign record; each `js/circuits/<id>.js` def is the truth for `startFrac`
(vegas and kyalami have moved since the table below). It positions the
start/finish line, and 22 of the 40 circuits of that campaign put it inside a corner. This is the fix and the evidence.

---

## Result

| | before | after |
|---|---|---|
| start lines inside a corner | **22 / 40** | **0 / 40** |
| Turn-1 hand vs six undisputed corners | — | **6 / 6** |
| `turns[0]` is the first apex after the line | — | **38 / 40** |
| circuits building (`verify-track --all`) | 40 | **40** |

**jeddah** moved `0.9625 → 0.9160` on 2026-10-18 and that move was WRONG: it
went 288 m backwards onto the straight BEFORE the T27 hairpin, and the "first
apex LEFT at 256 m" it reported was T27, not T1. Corrected on 2026-11-15
(#5507, §jeddah below): the line is on the T27 → T1 pit straight, first apex
LEFT (the real T1) at 248 m. The two turn tables that still disagree with the measured first apex
are **sochi** and **jacarepagua** — neither circuit's `startFrac` nor turns were
touched here, so that mismatch is pre-existing.

Reproduce:

```sh
node tools/track/startline-snap.cjs                       # the coordinate -> startFrac derivation
node tools/track/startline-probe.cjs --calibrate          # the two checks, sign-calibrated first
node tools/track/rotate-markings.cjs --check              # the turn-table rotation
node tools/track/track-verts.cjs --diff before.json       # did the dressed world move?
```

---

## The method

`startFrac` is an **index fraction**, not an arc-length fraction: `resolve()`
uses `round(wrap01(startFrac) * points.length)` as a node index, so racing node 0
*is* source control point `round(startFrac * N)`, under both the forward and the
`reverse: true` branch. `realPoints()` keeps the def's `path.pts`
index-for-index (it maps and smooths in place, never resamples), so

```
startFrac = ptsIndex / pts.length
```

Three corrections to the method as the handoff wrote it, each of which changed
answers:

- **Project onto the nearest SEGMENT, not the nearest vertex.** Vertex spacing
  runs 21–70 m and is not uniform, so a line sitting mid-segment reads as wildly
  off-circuit. The Red Bull Ring measured "126 m from the centreline" purely as
  an artefact; on segment projection it is **2.3 m**. All 22 researched
  coordinates are 0.1–6.8 m from the centreline once measured properly.
- **Monaco's committed trace is stored REVERSED** (`committed[i] ===
  projected[n-1-i]`) — the only one of 40. The handoff listed Monaco among the
  circuits where a 1:1 geojson↔pts index had been "verified"; assuming that puts
  its line on the mirror-image position. Storage order is now re-derived per
  circuit on every run rather than hard-coded.
- **Nearest-point snapping picks the nearest BRANCH.** Several circuits run
  alongside themselves — at Zandvoort the track 750 m past the line passes
  within ~60 m of the main straight — so a coordinate with 50 m of error lands
  on the wrong one. Zandvoort and Hungaroring both did. The tool now reports the
  runner-up branch distance and flags `AMBIGUOUS`; no circuit trips it now, the
  closest being Monaco at 63 m against a 0.5 m winner.

### The second estimator: the trace's own vertex 0

Measured, and not previously known: **the upstream `bacinger/f1-circuits` traces
begin at the start/finish line.** 39 of 40 are dead straight at their own vertex
0 — mean |curvature| ~0.00002 rad/m, two orders of magnitude under the bar — and
19 of the 22 researched coordinates land within two nodes of it. The repo
already half-knew this: `js/circuits/paul_ricard.js` said *"The trace's first
vertex opens the pit straight."*

The single exception is **monaco**, which is the reversed-stored trace, so its
committed index 0 is the upstream trace's *last* vertex. The two facts explain
each other exactly.

Two independent estimators. Where they agree (19 circuits) the value is settled;
where they disagree the falsifiable checks below break the tie.

---

## Verification that can fail

Neither check re-derives the answer; both can reject it.

1. **The line must sit on a straight.** Mean `|curvature|` over the 120 m centred
   on racing s=0; `> 0.004` rad/m (a 250 m radius held right across the line)
   means it is still in a corner. This vetoed the researched shanghai coordinate.
2. **The first apex must match the real Turn 1's hand.** `+k = LEFT`, but that
   label has shipped backwards before, so `--calibrate` scores the measure
   against six circuits whose Turn 1 is not in dispute *before* any other hand is
   worth reading: cota L, montreal L, monza R, silverstone R, singapore L, spa R.
   **6/6.** Montreal is in that set on purpose — its Turn 1 is a LEFT although
   the circuit runs clockwise, so a sign error cannot hide behind "well, it's a
   clockwise track".

An instrument limitation worth knowing: at Monaco the first peak above the
0.008 rad/m bar is the gentle left kink on Boulevard Albert 1er (|k| 0.012), not
Sainte Dévote (|k| 0.054, 36 m later). The probe finds the first *corner-like*
thing, not the first *numbered* corner.

---

## The values

`old -> new`. `coord` = snapped to the researched coordinate; `v0` = the trace's
own first vertex.

| circuit | old | new | decided by |
|---|---|---|---|
| abudhabi | 0.075 | 0.0000 | coord 0.2 m off centreline, = v0 |
| albert_park | 0.0925 | 0.0000 | coord 2.5 m, = v0 |
| catalunya | 0.03 | 0.0000 | coord 0.2 m, = v0 |
| cota | 0.515 | 0.0000 | coord 0.8 m, = v0 |
| estoril | 0.96 | 0.0000 | v0; T1 measured R, matches the real T1 |
| hungaroring | 0.9825 | 0.0000 | coord 1.7 m, = v0 |
| imola | 0.495 | 0.0000 | coord 6.3 m, = v0 (timing line) |
| indianapolis | 0.05 | 0.0000 | v0; T1 measured R, matches the real T1 |
| istanbul | 0.98 | 0.0000 | v0; T1 measured L, matches the real T1 |
| mexico | 0.635 | 0.0000 | coord 1.6 m, = v0 |
| miami | 0.2325 | 0.0000 | coord 0.7 m, = v0 |
| monaco | 0.28 | 0.2516 | coord 0.5 m; trace stored REVERSED, so v0 is not the line |
| montreal | 0.915 | 0.0198 | coord 0.1 m, 2 nodes past v0 |
| monza | 0.0125 | 0.0000 | coord 3.9 m, = v0 |
| mugello | 0.05 | 0.0000 | v0; T1 measured R, matches San Donato |
| paul_ricard | 0.03 | 0.0000 | v0; T1 measured L, matches the Verrerie left-right |
| portimao | 0.96 | 0.0000 | v0; T1 measured R, matches the real T1 |
| qatar | 0.8 | 0.0000 | coord 0.3 m, = v0 |
| redbull | 0.1875 | 0.0000 | coord 2.3 m, = v0 (timing line) |
| sepang | 0.95 | 0.0000 | v0; T1 measured R, matches the real T1 |
| shanghai | 0.1525 | 0.0000 | **v0; the coordinate was rejected** — see below |
| silverstone | 0.64 | 0.5224 | coord 1.2 m at the Wing; **v0 is the OLD National pit straight, 1.3 km away** |
| singapore | 0.5075 | 0.0000 | coord 6.8 m, = v0 |
| spa | 0.9875 | 0.0000 | coord 1.9 m, = v0 |
| suzuka | 0.6125 | 0.9942 | coord 1.3 m, 1 node before v0 |
| vegas | 0.8575 | 0.9899 | coord 0.3 m, 1 node before v0 (timing line) |
| zandvoort | 0.3275 | 0.0000 | coord 0.4 m, = v0 (timing line) |

**Left alone deliberately, and already straight:** `nurburgring` 0.02, `kyalami`
0.01, `magny_cours` 0.99 — each within a node or three of v0 and passing both
checks. Changing them is churn with no measured benefit.

## The eleven OSM-recovered circuits (2026-09-14)

These did not come from the upstream trace file — `tools/track/stitch-osm-ring.mjs`
recovered them from OpenStreetMap — so there was no "already begins at the line"
property to inherit. The stitcher instead rotates the ring so vertex 0 sits mid
the LONGEST STRAIGHT RUN, which is the pit straight on all eleven, and every one
shipped `startFrac: 0.0000` (several have since moved; the defs are the truth).

That is a placement rule, not a surveyed line. It satisfies the convention's own
straightness check — mean |curvature| over the 120 m centred on s=0, bar 0.004
rad/m — on ten of the eleven, and the first apex's hand matches the real Turn 1
on all eleven:

| circuit | mean \|k\| at s=0 | T1 hand | real T1 |
|---|---|---|---|
| fuji | 0.00000 | R | R, the long right at the end of the 1.5 km straight |
| okayama | 0.00004 | R | R |
| korea | 0.00001 | L | L — the lap runs anti-clockwise |
| jerez | 0.00002 | R | R, Expo '92. Re-surveyed 2026-11-10 (#5078): v0 is NOT the pit straight (it is two corners early), so jerez ships `startFrac: 0.2169` on the real 600 m straight, first apex R at 364 m |
| donington | 0.00040 | R | R, Redgate — **stale (line now 0.2551, on the real Wheatcroft straight): see "donington, brands_hatch — MOVED"** |
| anderstorp | 0.00011 | R | R |
| brands_hatch | **0.00619** | R | R, Paddock Hill Bend — **stale (line now 0.2736, on the real Brabham straight): see "donington, brands_hatch — MOVED"** |
| zolder | 0.00015 | R | R — **line surveyed at control index 24/107: see "Zolder: surveyed start line"** |
| dijon | 0.00001 | R | R |
| buddh | 0.00002 | R | R |
| mont_tremblant | 0.00087 | R | R |

### Donington, Brands Hatch and Zolder

The table above describes v0. A later "MEASURED" pass moved these three lines
off v0 (onto the nearest straight holding R >= 1500 m across the grid). The
2026-11-09 audit (W12) read each as landing on the WRONG straight: donington
0.9072 on the Starkey straight before the Esses, brands_hatch 0.1226 on the
Stirlings-Clearways link, zolder 0.1226 "before the final chicane".

**Zolder: surveyed start line (#6223).** The painted stripe at 50.989037 N,
5.255728 E projects to world (128.36, −151.64) in the committed trace frame.
The orthophoto and current circuit diagram put it on the straight from Jacky
Ickx to Eerste Linkse. The earlier 0.1226 origin was before Jacky Ickx, about
464 m upstream. The new built origin is (128.36, −150.83), 0.81 m from the
stripe. One control point on the source chord allows for centreline smoothing.
A small entry correction at Jacky Ickx removes a kink exposed by the new
sampling origin.

The grid fits the preceding straight, with pole 14 m and slot 24 at 198 m
before the line. OSM’s pit-lane way 179267542 runs on the driver’s right at
the stripe. The game’s standard pit lane rejoins on the straight before
Eerste Linkse. The real pit exit continues beyond that bend. [Flemish orthophoto](https://geo.api.vlaanderen.be/OMWRGBMRVL/wms) · [Circuit diagram](https://www.racingcircuits.info/europe/belgium/zolder.html) · [Pit-lane way](https://www.openstreetmap.org/way/179267542)

**donington, brands_hatch — MOVED onto the located real lines (#5316 leftovers): donington 2026-11-11; brands_hatch 2026-11-18, on Bryce's `decision: Brands Hatch A` (#5316, after the first build was reverted in #5506).**
Both coordinates are from the driver61 circuit guides' "Start / Finish Line" GPS
rows, projected with `tools/track/import-circuit-path.mjs` `project()` into the
committed trace's frame (each OSM ring re-stitched with
`tools/track/stitch-osm-ring.mjs`; both index-identical to the committed `pts`):

- **brands_hatch** 51°21'37.1"N 0°15'37.2"E ([driver61](https://driver61.com/circuit-guide/brands-hatch-indy))
  lands 0.9 m from node 29/106: `startFrac` 0.1226 → **0.2736** (the node measured
  in the earlier pass). Pit wall on the driver's right approaching the line, and the
  def's default `pit.side` +1 is already the infield right.
- **donington** 52°49'47.3"N 1°22'46.4"W ([driver61](https://driver61.com/circuit-guide/donington/))
  lands 3.8 m off the 491 m segment 24→25 at t = 0.402, 294 m before node 25 (the
  earlier candidate 0.2577). One collinear point was added there (`pts[25]`, ≤ 0.01 m
  off the chord) and `startFrac` 0.9072 → **0.2551** (25/98).
  **Pit side fixed 2026-11-21 (#5316):** `pit: { side: -1 }` — driver's LEFT
  (ukCircuits / oversteer48 / driver61). Scenery frontage re-dress is #6007.

The scenery stays on its authored frame (`sceneryStartFrac` 0); only the
line-anchored frontage was re-fitted so no clip, coplanar, ground or props count
rose (brands: one house, the tents, a burger van, the Westfield post, a hedge, and
the Kentagon out from gap 38 to 50 so the moved pit complex does not supersede it;
donington: half the garage block, a grass bank, one tree row on steep ground).

**Brands Hatch is over the bar and that is correct.** Its pit straight genuinely
curves right as it runs to the rim before the track drops into Paddock Hill —
there is no 120 m of straight anywhere near the line to find. The real start
line would fail the same check. Left as measured rather than moved somewhere
straighter and wrong.

What is still owed on all eleven is the real coordinate: none has been checked
against a surveyed start/finish position the way the 22 researched circuits
above were. `tools/track/startline-snap.cjs` is the tool, and it needs a
`FEATURE` row plus a `START` lat/lon per circuit.

**Already correct:** baku, interlagos, madrid, hockenheim, sochi, watkins_glen,
buenos_aires, jacarepagua — all 0.0, confirmed by both estimators.

### The three judgement calls

- **shanghai** — its coordinate is 0 m off the centreline but snaps two nodes
  early and lands **in a corner** (mean |k| 0.0057, over the bar), while v0 is
  dead straight (0.00002) with T1 measured R, matching the real long right. Its
  sources disagree by 175 m, which covers the 78 m gap. The straightness check
  vetoing a coordinate is the check doing its job.
- **silverstone** — the only genuine half-lap disagreement. Both candidates are
  straight, so straightness cannot decide; the coordinate can. It sits 1.2 m from
  the centreline at upstream vertex 70 (52.06787, −1.02395, the Silverstone Wing)
  and 1298 m from vertex 0 (52.07879, −1.01535, the **old National pit
  straight**). Silverstone's trace is the one that does not begin at the modern
  line.
- **suzuka / vegas** — one node before v0 each. The coordinate is more precise
  than the convention, so it wins, but the difference is inside the method's
  resolution either way.

### Not located — do not guess

**jeddah** — see §jeddah (2026-11-15) below; the 2026-10-18 move in
`docs/notes/JEDDAH-START-2201-2026-10-18.md` is superseded. **bahrain moved 0.2250 → 0.0000 on
2026-10-04** (`sceneryStartFrac: 0.2250` keeps its dressing in place):

- 0.225 sat on a 370 m diagonal after a hairpin, first apex a LEFT; the real
  T1 is a right. The start coordinate 26.0325,50.5106 snaps to vertex 0, 3.8 m
  off the centreline (runner-up branch 186 m); OSM pit lane way 187123422
  (26.02985,50.51052 → 26.03420,50.51071) lies 9.5–11.8 m RIGHT of that same
  straight, fracs 0.958 → 0.048, and main grandstand way 187123419
  (26.03207,50.51014) 39 m LEFT at 0.003. That straight is the lap's longest
  (1052 m, heading N), followed by R hairpin / L / R kink / 524 m / R = T1–T4.
  `pit.side` flipped −1 → +1 to match; turns re-seated by the
  rotate-markings formula (shift 0.27027); sectors left alone (see §6).
- jeddah: no usable source found then; its 0.9625 measured **in a corner**
  (mean |k| 0.0173). Superseded twice: 0.9160 on 2026-10-18 (wrong straight),
  then the pit straight on 2026-11-15 (§jeddah).

### jeddah (2026-11-15, #5507) — bounded, not a surveyed coordinate

No source gives the line's lat/lon (OSM has no `raceway=start/finish` node
there), so it is placed from four independent bounds that agree. Distances are
metres along the built lap from the OLD 0.9160 line:

| evidence | where the line is |
|---|---|
| F1 live-timing corner markers (`tools/track/official-corners.cjs jeddah`, fit rms 4.7 m) | T27 at 268 m, T1 at 1356 m: the line is between them |
| OSM main grandstand way 1154622779 (right of the straight) | 868 – 1148 m |
| OSM pit lane way 1121870473 (left): entry 556 m, tunnel 1228 m, exit after T2 | 556 – 1228 m |
| OpenF1 car position at each lap's `date_start`, 2025 race, 8 laps | 884 – 908 m; the same method reads 0 – 270 m EARLY on six circuits with a located line, so 856 – 1160 m |
| published run to Turn 1: 168 m pole → T1 braking point (F1, 2025), 220 m grid → T1 (FIA/RaceFans) | ~1070 – 1130 m |

The line is at **1108 m** (248 m before the T1 apex). `startFrac` is a
control-point index and the trace had none between 920 m and 1355 m, so
`path.pts[1]` is a point ADDED on that chord (`[-184.7, -707.6]`; index
fractions re-derived: `startFrac 0.00658` = 1/152, `sceneryStartFrac 0.9605` =
146/152, the same physical authoring origin as before). The extra point also
shortens the spline tangent into T1: the road moves ≤ 1.1 m over 150 m of
T1's approach and T1's minimum radius goes 6.8 → 9.0 m. A re-import of the
trace drops the point — re-add it and re-derive both fractions.

`turns` is now the FIA numbering (27, one built |k| peak per marker, within
25 m except T5, 40 m, and the long sweeps T18 and T20, 60 and 72 m); the sweeper's bank row
is `{ turn: 14 }` (its frac built 80 m past that apex); `bankZones { turn: 27 }` is the real final hairpin again; sectors
untouched (§6). In `scenery/jeddah.js` everything that belongs to the line
goes through `sl()`: pit building, hospitality, S/F stands, both gantries and
the pit-side canyon gap; the +1 `waterBand` now starts at T1 (it put the sea
on the main-stand side of the pit straight).

For the record and not as an instruction: the v0 convention — 39/40 straight,
19/22 coordinate-confirmed — predicts **0.0** for both, and both measure dead
straight there (bahrain 0.00011 with T1 R; jeddah 0.00003 with T1 L). That is a
convention, not a located line, so the call belongs to whoever owns the data.

---

## What moving a start line touches

**This is the part the handoff did not have, and it is most of the work.**
`startFrac` does not just move a line — it rotates RACING space, and six
different things are written in racing fractions.

### 1. Authored scenery — `sceneryStartFrac`

A circuit's `scenery()` anchors, its `dressingExclusions` and its corner boards
are racing fractions, so moving the line drags the whole dressed world round the
lap. Measured with `tools/track/track-verts.cjs`: COTA −6 583 prop vertices, Istanbul
+34 318, and **seven circuits failed `verify-track --all`** outright on required
landmarks pushed off their footprints and into the road — Marina Bay Sands, the
Katara Towers, the Pudong skyline, the KLIA skyline, the Hungaroring lake, the
Miami Turnpike overpass, the Silverstone Wing facade.

The dressing is not re-derivable from the line. It was placed circuit by circuit
against whatever s=0 that def defined, tuned by eye, and it is **inconsistent**
about it: most briefs put the pit building at lap 0.95–1.00 as though s=0 were
the real line, while Silverstone's Wing sits at 0.45 and its brief says *"S=0.0
at start/finish on the National pit straight"* — a straight 1.3 km from the real
one, and a claim untrue even of its own def. No reinterpretation of those numbers
is globally right, so the only safe transformation is to keep every landmark
exactly where it is and move the line alone.

`sceneryStartFrac` records the startFrac a circuit's scenery was authored
against. `TrackSpace.sceneryOriginDelta` turns it into a post-rotation applied in
`sceneryFrac` / `sceneryNode` / `sceneryRange`. Absent, it is a strict no-op —
verified by diffing all 40 circuits before any of them opted in.

**Two traps, both of which cost a full debugging pass:**

- **The remap was never running.** `transformSceneryApi` only applied when
  `def.reverse || def.sceneryCoordinates === "source"`. Forward racing-space defs
  — most of the grid — took neither branch, because racing space *is* the
  identity remap. The condition needs the shift as a third case.
- **The shift is NOT `startFrac - sceneryStartFrac`.** Those are CONTROL-POINT
  index fractions; an authored scenery fraction is an ARC-LENGTH fraction, and
  the control points are nowhere near arc-uniform (Monaco 21 m, Baku 70 m).
  Subtracting one from the other looked plausible everywhere and was still
  moving 34 k vertices at Istanbul. The right shift is the arc-length fraction at
  which the OLD origin sits in the NEW lap — a lookup into `dlen` inside
  `buildCenterline` (control point *j* opens at dense sample `j*SUB`), stashed as
  `_sceneryShift` beside the existing `_startFrac`. It needs no forward/reverse
  branch: a point that was `f` past the old line is `shift + f` past the new one,
  whichever way the lap runs.

### 2. Six emitters the remap never covered

`transformSceneryApi` remaps a hard-coded list of names, and six entry points
that take a node index or a lap fraction were absent from it:

| emitter | signature | circuits |
|---|---|---|
| `groundPatch` | `(k, side, gap, sz, col, opts)` | 35 |
| `overheadSpan` | `(spec)` with `spec.frac` | 16 |
| `circuitKit` | every method takes `spec.frac`, routed through `frameAt` | 16 |
| `groundedSegments` | `(spec)` with `points[].k` | 10 |
| `waterField` | `(k, side, gap0, gap1, …)` | monaco |
| `frameAt` | `(frac)` | the shared lookup |

That gap is why Miami's Turnpike overpass and Singapore's kit-built pit building
were the last two required models left in the road. They now take a **shift-only**
remap — origin shift, no side flip, no reverse/mirror handling — deliberately,
because the same emitters are unremapped on the four reversed circuits (monaco,
kyalami, paul_ricard, singapore) *today*, and giving them the full treatment
would silently move already-shipped geometry on circuits this change has no
business touching.

`frameAt` is wrapped at the API boundary rather than at its definition: `models/`
and the kits hold the raw one and resolve fractions the caller already handed
them, so shifting it at source would apply the shift twice.

**That latent gap is confirmed live, not just theoretical — three of the four
reversed circuits (monaco, paul_ricard, singapore) now carry a nonzero shift,
and the shift-only wrap is measurably wrong for them.** Evidence, from
Monaco: `tools/track/float-audit.cjs monaco --why` names `waterField`/`grandstandEx`/
`cameraTower`/yacht call sites, and floating clusters went **29 → 48** after
the shift landed; `tools/track/coplanar-audit.cjs monaco --why --raw` found pairs
with byte-identical bounding boxes at two different harbour locations — not
near-misses, the exact same box twice.

The mechanism: `waterField`'s raw `k` (like every non-reverse-aware emitter,
historically) was always passed straight through with no space conversion at
all — not even the reverse flip the STANDARD group (`place`, `anchor`, …) has
always applied via `TrackSpace.sceneryNode`. A reversed circuit's own `K()`
helper (monaco's is `(s) => Math.round(s * n) % n`, tracks.js:91) was tuned by
its author to compensate for exactly that absence — which means the fractions
authored for `waterField` and the fractions authored for `place`/`anchor` are
**not necessarily in the same space**, even within one circuit file, and there
is no way to tell which is which without checking each call site. Adding
`sceneryStartFrac`'s shift on top of an authored-space mismatch that was
previously invisible (because the shift was always zero) is what surfaced it.

Not fixed here: closing it correctly requires reading every `groundPatch`/
`overheadSpan`/`groundedSegments`/`waterField`/`circuitKit` call in the three
affected circuit files and determining, per call, which space its fraction was
actually authored in — guessing wrong moves already-shipped geometry rather
than fixing it. `tools/track/coplanar-baseline.json`, `tools/track/clip-baseline.json` and
`tools/track/float-baseline.json` were only LOWERED where this round's measurement
showed genuine improvement; monaco/paul_ricard/singapore's grown counts were
left as failing baselines rather than raised, so `npm run test:sweeps` stays
red on exactly this until the six-emitter gap gets its own pass.

### 3. The generic scatter — `HK` and the phased `every()`

The engine's own dressing draws from `hash(nodeIndex)` — which tree, which lamp
style, which side, which building kind — and walks the lap with `every(m, fn)` in
fixed steps **from the start line**. Both are origin-relative, so moving the line
rerolled the entire scatter and stepped it onto different physical points. That
is not cosmetic: it took same-facing coplanar faces past their baseline on
**thirteen** circuits (miami 11 → 19 spots, monaco 5 → 9), manufacturing
z-fighting out of nothing but a renumbering.

Two changes fix it, both keyed on the same shift:
- `HK(k)` — the origin-invariant alias of a node, used as the hash **seed only**,
  never as a position.
- `every()` is **phased** by the shift so it revisits the same physical nodes.

Together the draw and its positions hold still. Both are zero for any circuit
that has not moved its line, so untouched circuits are bit-for-bit unchanged.

### 4. Elevation and bridge anchors — the road surface itself

The three fixes above hold the DRESSING still. They do not touch the ROAD:
`def.elevations`/`def.bridges` are cosine bumps keyed by lap fraction, and
`resolve()` remapped `e.s` through `toRacingFrac(def, e.s)` — the same
`startFrac`-keyed transform used for the control points. That is index algebra
(`toRacingFrac` subtracts an index fraction), but `buildCenterline` then reads
the result as an ARC fraction (`e.s * total`) — the exact
index-fraction-vs-arc-fraction conflation section 1 above already named once,
recurring in a second place because the two remaps are textually distant and
nothing forced them to agree.

Invisible while `startFrac` never moved: an index-vs-arc mismatch at a FIXED
origin is just a differently-labelled correct answer. Moving the origin turned
it into a bug — measured with a same-physical-point elevation diff between the
old and new build, mean vertical drift ranged 0.3–10.7 m and **peaked at 42.97 m
at Spa**, while the horizontal (X/Z) drift at the same points stayed under 0.9 m
everywhere. The road climbed and dropped in places it never used to, out from
under scenery that had not moved — which is what "floating cluster" means, and
is why the grounding ratchet read 29 → 44 at Monaco and 3 → 15 at Vegas even
after fixes 1–3 above landed.

The fix separates two questions that had been sharing one variable: WHERE the
bumps sit in the authored trace (an index-fraction question — unchanged, still
`toRacingFrac`, still evaluated at the AUTHORING origin `sceneryStartFrac`, not
the corrected `startFrac`) from WHERE that lands in the built lap (an
arc-length question — the same `_sceneryShift` computed for the scenery in
fix 1, applied to `e.s`/`b.s` in `buildCenterline` exactly like a scenery
fraction is). The fine-surface undulation ripple is phased by the same shift
for the same reason: it is `sin(lapFraction * cycles)`, so an unphased origin
change slides its 0.14–0.42 m amplitude to different physical corners.

One more spot needed the same distinction: `resolve()`'s `hwZones` remap is
control-point-index-native — already origin-independent — but ran unconditionally
whenever `def.reverse || phi`. On a def with `phi === 0` (a straight pass-through
identity) it still wrapped an authored `s1 === 1` down to `0`, which would have
blanked a full-lap zone. Guarded to skip when there is no remap to do.

### 5. A full-lap barrier is `0 → 1`, not `shift → shift`

`recordBarrier(0, 1, side, gap)` means "the whole lap" — `scanBarrier` recovers
that intent from `|s1 - s0| >= 1`, a check the origin shift in `sceneryRange`
was breaking: rotating both ends by the same amount and wrapping collapses
`0, 1` to `shift, shift`, a ONE-NODE barrier instead of a 471-node one. Caught
by `tests/unit/shared-track-foundation-characterization.test.cjs`'s
`recordBarrier` fixture, which expected 471 wrapped nodes and measured 1.
Fixed by special-casing the full-lap span in `sceneryRange` to pass through
unrotated — rotating a full circle onto itself is a no-op by definition, so the
only correct answer was already sitting there before the shift was added.

### 6. Turn tables — `tools/track/rotate-markings.cjs`

A def's `turns` apexes are racing fractions and deliberately never
fmap'd, so the same physical apex acquires a new fraction when the line moves.
They are rotated by the same arc shift and then **re-sorted**, which is the whole
point: the array is consumed by index (`signBoard(..., idx + 1)`), so index 0 must
be the first apex after the line for Turn 1 to mean Turn 1. That is what fixes
albert_park and silverstone sorting their FINAL turn before T1 — both now have
`turns[0]` within 2 m of the measured first apex.

**The tool never rotates sectors.** Most circuits carry idealised thirds, i.e.
"about a third of a lap from the line", which are line-relative by construction
and already correct against a corrected line. Rotating them produced
`[0.7160, 0.0360]` at COTA and `[0.9953, 0.3453]` at Qatar (thirds at the time),
breaking the sectors' own `0 < s1 < s2 < 1` contract.

**Published timing lines are the exception.** The circuits in the tool's
`TIMING_LINE_SECTORS` list (the twelve FIA-line circuits of #14782, plus Imola,
Kyalami, Miami, Monaco, Montreal, Monza and Mugello) name places on the tarmac.
If one of those start lines moves, its sector lines must move with it: re-seat
them by hand from the event map. The tool prints a `WARNING` naming each one.

---

## What this unblocks

- **Turn numbering.** `turns[0]` is now the first apex after the line on 38 of
  40 circuits (the two exceptions are pre-existing and unrelated).
- **The albert_park / silverstone ordering**, where the final turn sorted before
  T1.
- **Turn-keyed aero-zone authoring — landed.** The handoff records that
  authoring zones as `(fromTurn, toTurn)` pairs failed — 35 of 68 spans came
  out short or curved — because `def.turns` numbered corners as "the N
  strongest curvature peaks in lap order" against a line in the wrong place.
  With that repaired, `js/physics/aero-zones.js`'s `AERO_ZONE_TURNS` now names the
  bounding turns for 21 of the 22 circuits with a published zone count (all
  but `monaco`, which is 0 zones and needs none). Deliberately NOT a fresh
  corner-by-corner re-research: each pair is derived from — and verified
  byte-identical to — the already-sourced `ZONE_COUNT` selection (the N
  longest qualifying straights), via `tools/track/aero-zone-turns.cjs` and
  `tests/unit/aero-zones-turns.test.mjs`. So today it changes nothing about
  WHICH straight is selected; what it buys is a selection that is ROBUST to a
  future geometry change (a new curvature-scan parameter would otherwise
  silently re-sort `runs` and move a zone) and a real per-corner DRS-zone
  citation to check future corrections against, instead of a bare distance.
  `bahrain` and `jeddah` are excluded from `AERO_ZONE_TURNS`: bahrain's line
  was never re-derived, and jeddah (turns FIA-numbered since #5507) is not a
  2026 round, so there is no FIA 2026 zone document to cite — it keeps the
  length-only `ZONE_COUNT` fallback.

## Tools

| tool | what it does |
|---|---|
| `tools/track/startline-snap.cjs` | start-line coordinate → `startFrac`; re-derives trace storage order per circuit, projects onto segments, flags ambiguous branch snaps |
| `tools/track/startline-probe.cjs` | the two falsifiable checks, with `--calibrate`, `--snap`, `--frac id=v` |
| `tools/track/rotate-markings.cjs` | rotates + re-sorts turn tables onto the corrected line |
| `tools/track/track-verts.cjs` | per-circuit vertex + diagnostics dump for exact before/after diffing |
