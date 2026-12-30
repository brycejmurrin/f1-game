# Buddh International Circuit — Visual Design Brief

**Setting:** DAY, modern / green theme (Greater Noida plain). ~5.14 km, 16 turns, clockwise.

## 1. Setting

Tilke-designed on flat farmland outside Greater Noida, Uttar Pradesh (Jaypee Greens Sports City). Three Indian Grands Prix, 2011–2013, then lost to a tax dispute; MotoGP returned 2023. Wide, modern, and built with deliberate artificial elevation on an otherwise flat plain — the Turn 10–12 multi-apex sits at the bottom of a constructed drop.

**Sourced:** [Wikipedia — Buddh International Circuit](https://en.wikipedia.org/wiki/Buddh_International_Circuit); [RacingCircuits.info](https://www.racingcircuits.info/asia/india/buddh-international-circuit.html) (5.137 km GP length). Brief `lengthKm` 5.138 matches the authored def.

## 2. Atmosphere & palette

Hot, hazy, dust-shifted. The light is diffused by haze rather than clean. Grass is dry and patchy; earth is reddish. Brick kilns and a pylon line mark the Greater Noida plain behind the outfield.

## 3. Elevation

McLaren reports a 14 m rise between Turns 1 and 3. The built road rises 14.00 m there, then dips along the back straight before climbing into Turn 4. [McLaren race preview](https://www.pitpass.com/47662/Indian-GP-Preview-McLaren)

The paving report gives circuit-wide maxima of 12% superelevation (6.84°) and 10% downhill grade. The game reaches −3.82% downhill and currently has zero asphalt crossfall around the lap. Renault identifies a cambered Turn 10 and adverse camber at Turns 13–14. The cited sources leave the transverse angle at each corner and the location of the steepest descent unresolved. [Paving report, p. 12](https://vdbum-info.de/wp-content/uploads/INFOS/archiv/3_2012.pdf#page=12) · [Renault Sport](https://media.alpinecars.com/renault-sport-f1-preview-to-the-indian-gp/?lang=eng)

## 4. Landmarks & surroundings by lap position

Clockwise, so **+1 (right of travel) is the infield** — pits, paddock, broadcast.
The outfield (−1) is open farmland almost the whole way round.

The `s` column mixes two frames, so read it with the Frame column:

- `line`: laps past the real start line, the same as racing-lap fractions.
- `old`: the scenery file's own frame (`sceneryStartFrac: 0`), which starts in the
  middle of the back straight. `js/circuits/scenery/buddh.js` uses these numbers.

The Racing column gives every row as a racing-lap fraction. Turn numbers are
today's (`def.turns`).

| s | Frame | Racing | Side | Distance | Box description |
|---|---|---|---|---|---|
| 0.005 | line | 0.005 | +1 | 14 | Pit lane and the pit block: one long low modern `building` with a flat roof and a continuous glazed band, `guardrail` running the length of the pit wall, `marshalPost` at the exit. Keep it low and horizontal. |
| 0.022 | line | 0.022 | −1 | 24 | **Main grandstand** — required `modelGroup("buddh-main-grandstand")`: stepped seating rising away from the track under a **sea-wave aluminium cantilever** (steel truss bays at varying elevations). Camera tower at the northern end; sponsor band along the seating base. Everything else on the lap should read as smaller than this. |
| 0.060 | line | 0.060 | +1 | 45 | Paddock behind the pits: coach ranks, hospitality units, `broadcastCompound` at the far end. Hard flat concrete apron, no grass. |
| 0.108 | old | 0.395 | −1 | 32 | Braking zone into Turn 4: very wide pale `runoffApron`, `tyreWall` set well back, billboard pair beyond. |
| 0.125 | old | 0.412 | +1 | 20 | Inside of Turn 4, dusty: reddish earth, marshal post, low bush clumps. |
| 0.185 | old | 0.472 | −1 | 140 | First open outfield: cultivated strips, bunds, sparse field-boundary trees, low sheds / mud farmstead. |
| 0.235 | old | 0.522 | +1 | 26 | Infield through Turn 5–6: marshal post, sponsor hoarding, dry patchy grass. |
| 0.300 | old | 0.587 | −1 | 38 | Outside of Turn 7–8: modest open `scaffoldStand` (no canopy), tyre wall, pale runoff in front — scaffold gap kept clear of the apron plane. |
| 0.372 | old | 0.659 | +1 | 38 | Infield at Turn 9–10: marshal post, billboard, shallow graded earthwork bank. |
| 0.430 | old | 0.717 | −1 | 55 | Run down toward the double-apex: ridge shoulder on the outside holding the drop. |
| 0.495 | old | 0.782 | −1 | 40 | Spectator earth bank at the bottom of the drop (`spectatorHill`) — second landmark of the lap. |
| 0.515 | old | 0.802 | +1 | 24 | Inside the double apex: tyre wall, marshal post, low sponsor hoarding. |
| 0.565 | old | 0.852 | +1 | 28 | Turn 14 climbing out: camera tower on the infield, tree pair behind. |
| 0.720 | old | 0.007 | −1 | 900 | **The haze** — low ridge + flat silhouettes dissolved into dust. |
| 0.790 | old | 0.077 | −1 | 34 | East stand cluster at Turn 1, the end of the main straight: two `grandstandEx` blocks, tyre wall, widest runoff. |
| 0.870 | old | 0.157 | +1 | 26 | Turn 3 hairpin: marshal / billboard (pinched infield — sit slightly later). The pit-entry building end wall that shared this row is keyed to the line, at racing 0.940. |

## 5. Track features

- A long back straight into a heavy braking zone.
- The Turn 10–12 multi-apex right, taken at increasing radius.
- Very wide tarmac run-off throughout.

## 6. Modelling notes — sourced vs uncertain

**Sourced (build from these):**
- Sea-wave aluminium main-grandstand roof with steel trusses at different elevations — [ENR, 2011-05-23](https://www.enr.com/articles/5043-india-speeding-to-the-finish-on-its-first-formula-one-racetrack) (“roof is shaped like a sea wave, consisting of 56 trusses… 50,000-sq m aluminium roof”).
- Cantilever soffit cladding at ~40 m access height — [Eurosafe case study](https://www.eurosafeuk.com/knowledge/case-studies/buddh-int-circuit-new-delhi).
- Circuit length ~5.137 km, Tilke, opened Oct 2011, Greater Noida / Jaypee Sports City — Wikipedia / RacingCircuits.info.

**Local DETAIL (2026-10-06 scenery pass):**
- Closed pit complex `modelGroup("buddh-pit-complex")` with solid back + saffron/green fascia (replaces shared open-face `building()`).
- Far outfield temple-on-hill silhouette `modelGroup("buddh-temple-hill")` — Greater Noida plain cue, **not** a surveyed on-site temple.
- Midfield densify: denser scrub/trees + dirt service cuts; east stands set `endWalls:true` locally.

**UNCERTAIN — do not treat as surveyed fact (flagged in PR):**
- Exact stand height (slideshare 30 m vs ENR 50 m), length 138 m, 40 m cantilever projection, 56 truss count, 41 pit garages — slideshare single-source or conflicting. The in-game model uses a game-scale silhouette (~14 truss bays, ~140 m length cue) rather than those numbers as hard dimensions.
- Temple placement / form — invented silhouette for recognizability, not a named Greater Noida mandir survey.
