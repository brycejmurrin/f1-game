/* Apex 26 — DIJON circuit definition (data only). Retired circuit (`classic: true`).
   French GP 1974-1984 and the 1982 Swiss GP. Fast, blind, and steeply undulating over Burgundy hillside.

   Centreline: OpenStreetMap (ODbL-1.0), stitched by tools/track/stitch-osm-ring.mjs
   and projected by tools/track/import-circuit-path.mjs. The bacinger/f1-circuits
   file the other 40 circuits come from carries exactly 40 features and the game
   already had all of them, so this one had to be recovered from OSM directly —
   tools/track/osm-circuits.json holds the bbox and the researched lap length,
   and re-running the stitch reproduces this trace.
   Stitched 3801 m researched vs 3727 m projected (-1.95%). */
(function () {
  "use strict";
  (window.TrackDefs = window.TrackDefs || []).push(
  {
    id: "dijon",
    revision: 2,
    classic: true,
    // Projected trace winding is CCW for a clockwise circuit — the x axis is
    // negated by the projection, so it mirrors handedness. Calibrated against
    // monza/suzuka/zandvoort (all real-CW, all projected CCW, all reverse:false).
    reverse: false,
    // v0 sits mid the longest straight, placed by the stitcher. Not yet checked
    // against the real start/finish line — see docs/tracks/START-LINES.md.
    startFrac: 0.0000,
    name: "DIJON",
    gp: "French GP",
    country: "France",
    night: false,
    theme: "green",
    lengthKm: 3.727,
    // The 1982 Swiss GP and the 1979 French GP ran 80 laps of the 3.8 km
    // layout (autosport.com "Grand Prix Gold: 1982 Swiss GP"); 3.727, the
    // projected trace, derived 82.
    gpLaps: 80,
    tyreSeverity: 0.95,  // Historic French permanent; slightly below neutral
    baseHW: 7,
    // The official box row is the pit building (scenery/dijon.js), so the engine builds no generic garage
    // shell here; and no generic race control: the circuit's own stands past the exit end (docs/SCENERY-API.md).
    pit: { building: "dijon-pit-garages", raceControl: false },
    sceneryCoordinates: "racing",
    terrainOuter: 110,
    // IGN transverse sections through the Courbe de Pouas.
    bankZones: [
      { frac: 0.853, angleDeg: -5.4, widthM: 185 }, // T12, Courbe de Pouas
    ],
    pal: {
      zenith:        [0.38, 0.48, 0.60],
      horizon:       [0.66, 0.70, 0.72],
      sun:           [0.94, 0.94, 0.90],
      sunColor:      [0.94, 0.92, 0.86],
      ambientSky:    [0.50, 0.54, 0.58],
      ambientGround: [0.26, 0.28, 0.24],
      fogColor:      [0.62, 0.66, 0.68],
      fogDensity:    0.0030,
      grass:         [0.18, 0.38, 0.18],
      sunDir:        [0.50, 0.52, 0.42],
    },

    // ── Per-circuit data (this def is its single home; the engine reads it off the built def) ──
    // sectors/turns: sector splits + turn apexes as RACING-LAP
    // fractions (post startFrac/reverse), never fmap'd — tools/track/rotate-markings.cjs
    // re-seats turns when the start line moves.
    // turns: the 12 strongest curvature peaks of THIS centreline in lap order,
    // 12 being the researched real turn count. No researched sectors — consumers
    // fall back to thirds.
    sectors: [0.329, 0.612],  // ~1/3 and ~2/3, each snapped to the nearest straight (2026-10-04) — not FIA-published splits
    // Named corners along the peaks (docs/tracks/dijon.md; #5316 CIRC1-10): T1
    // Double Droite de Villeroy, esses, the long left (~0.418 — not Villeroy),
    // Parabolique climb, Virage de la Bretelle, Virage de la Combe, closing
    // Courbe de Pouas (T12). turns[4] snapped to built |k| peak (#5316).
    // T12 Pouas right sits in the 0.775–0.900 band at the IGN transverse peak.
    turns: [0.2087, 0.2273, 0.2422, 0.4178, 0.4392, 0.5252, 0.5477, 0.6342, 0.6502, 0.7163, 0.7342, 0.8495],
    furniture: { tree: "broad", fol: [0.22, 0.38, 0.20], lamp: "none" },
    barrier: { a: [0.12, 0.26, 0.60], b: [0.93, 0.92, 0.90], c: [0.80, 0.16, 0.16], night: [0.18, 0.18, 0.22], tyre: [0.12, 0.26, 0.60] },   // tyre: the strap on the generic corner stacks (#15315)
    kit: { marshal: "cabin", rail: "armco", fence: "mesh", tyre: "stack", board: "panel", gantry: "box", camera: "lattice", hoarding: "panel" },
    standSet: ["sandstone", "concrete", "steel"],  // "stone" was not a STAND_LIVERIES key: it fell through to the steel default, so the trio rendered as a two-way rotation with double-weight grey
    path: { len: 3727, pts: [[214.9,-39.6],[-67.1,242.1],[-229.2,406.6],[-278.9,454.9],[-342.3,518.2],[-362.7,532.9],[-380.7,540.2],[-402.9,542.8],[-424.6,539.2],[-442.1,532.4],[-454.5,524.1],[-470,508.8],[-482.3,491.8],[-489.4,473.8],[-494.5,455.3],[-497.3,436.5],[-498,419.4],[-495.9,403.7],[-492.3,389.5],[-484.9,372],[-476.6,358.1],[-465.5,342.7],[-454,329.2],[-428.6,304.9],[-413.9,288],[-403.9,272.1],[-397.2,256.2],[-393.3,241.3],[-386.8,199.5],[-382.4,178.3],[-377.2,160],[-371,146.3],[-362.8,130.5],[-355.1,120.3],[-346.3,110],[-334.4,98.6],[-318.6,86.6],[-302.9,78],[-288.2,72.1],[-270.4,66.4],[-245.9,62.3],[-222,60.1],[-158.4,58.1],[-148.3,56.7],[-135.7,51.1],[-126.3,45.1],[-115,33.4],[-107.7,17.5],[-105.2,3.8],[-104.9,-7.5],[-106.2,-20.5],[-109.6,-31.1],[-114.4,-42.3],[-124.1,-57.3],[-134.1,-69.2],[-172.8,-106.9],[-194.1,-128.3],[-216.9,-153.8],[-237.7,-179.2],[-267.3,-222],[-283.7,-247.3],[-288.5,-259.2],[-291,-270.3],[-290.9,-280.7],[-288.7,-289.2],[-285.4,-297.7],[-280.9,-306.6],[-272.4,-314.8],[-261.1,-321.1],[-249.7,-324.6],[-238.1,-325.6],[-226.2,-323.5],[-215.5,-319],[-134.8,-267.6],[4.8,-175.5],[24,-162.8],[35.4,-157.5],[45.8,-157.8],[81.7,-173.6],[87.6,-176.6],[91.8,-179.9],[101.7,-192.4],[112,-215.8],[119.5,-236.9],[124.6,-260.2],[127.5,-280.2],[128.6,-298.4],[128.9,-319.9],[126.4,-343.3],[123.7,-357.3],[110.2,-399.8],[108.3,-407.5],[107.2,-414.9],[107.3,-432.8],[110.8,-451.3],[116.2,-464.9],[121.6,-475.8],[126.6,-482.8],[134.2,-490.7],[144.7,-500.1],[157.7,-508.9],[174.1,-516.5],[192.2,-521.7],[260.6,-533.5],[326.8,-541.8],[352.2,-542.8],[371.4,-541.9],[392.3,-537.7],[410.8,-531.4],[434,-519.2],[453.1,-505.4],[465.8,-490.4],[476.3,-476.1],[485.3,-458.2],[491.9,-441],[496.1,-421.1],[498,-399.4],[496.7,-377.5],[491.1,-355.7],[484.3,-339],[469.4,-308.8],[458.2,-292.8],[445.6,-276.9],[438.5,-268.4],[412.8,-240.9],[327.8,-153.4]] },
  }
  );
})();
