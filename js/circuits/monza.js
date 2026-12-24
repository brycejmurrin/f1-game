/* Apex 26 — MONZA circuit definition (data only). */
(function () {
  "use strict";
  (window.TrackDefs = window.TrackDefs || []).push(
  {
    id: "monza",
    revision: 2,
    reverse: false, // real-world CW/CCW direction
    // Start/finish line. Snapped to the real one: coord 3.9 m off centreline; = trace vertex 0.
    // A start line is always on a straight: docs/tracks/START-LINES.md.
    startFrac: 0.0000,
    name: "MONZA",
    gp: "Italian GP",
    country: "Italy",
    night: false,
    theme: "green",
    lengthKm: 5.8,
    // Scenery kerbs past the painted band ([s0, s1, side, lo?, hi?], in js/circuits/scenery/monza.js's
    // frame, lo..hi m past the road edge): physics reads them as kerb, not grass (#7643, #7703).
    // Keep the two in step; tools/track/kerb-inventory.cjs and tests/unit/kerb-strip-surface.test.mjs
    // fail on a drawn kerb with no span here.
    kerbStrips: [
      // Raised red/white chicane blocks (anchor 4.2, 0.95 wide): Rettifilo, Roggia, Ascari.
      [0.084, 0.114,  1, 3.7, 4.7], [0.087, 0.111, -1, 3.7, 4.7], [0.285, 0.320, -1, 3.7, 4.7],
      [0.290, 0.315,  1, 3.7, 4.7], [0.618, 0.658, -1, 3.7, 4.7], [0.623, 0.653,  1, 3.7, 4.7],
    ],
    tyreSeverity: 0.55,  // Pirelli: degradation 'rather limited', one-stop default — below Australia 0.61
    sceneryCoordinates: "racing",
    // Keep the royal-park terrain under the deep forest ranks and hero models.
    terrainOuter: 120,
    dressingExclusions: [
      { kind: "foliage", s0: 0.93, s1: 0.07 },          // pits / Tribuna Centrale
      { kinds: ["foliage"], s0: 0.20, s1: 0.27, side: -1 }, // west lake
      { kinds: ["foliage"], s0: 0.37, s1: 0.43, side: 1 },  // Villa lake
      { kind: "foliage", s0: 0.49, s1: 0.59, side: -1 }, // banking ruin sightline
      { kind: "foliage", s0: 0.69, s1: 0.77 },           // flyover approaches
    ],
    sunAzimBias: 0.16,   // royal-park afternoon: western sun raking through the trees onto the Curva Grande
    surfaceDetail: true,  // #6509 pilot: close-up kerb/aggregate/paint layers + rubbered-in line (desktop EXTREME, TLX)
    baseHW: 8,
    ownPitStraight: true,
    pal: {
      zenith:        [0.55, 0.74, 0.95],
      horizon:       [0.72, 0.83, 0.92],
      sun:           [1.0,  0.92, 0.66],
      sunColor:      [1.0,  0.88, 0.58],
      ambientSky:    [0.46, 0.50, 0.56],
      ambientGround: [0.24, 0.23, 0.17],
      fog:           [0.70, 0.78, 0.82],
      grass:         [0.20, 0.44, 0.18],
      sunDir:        [0.5, 0.55, 0.3],
    },
    // Two 2024 OpenF1 qualifying laps (Monza session 9586, drivers 4 and 16)
    // agree on 12.4 m of relief and the Serraglio dip before Ascari. Fit the
    // relative car heights by lap distance with overlapping raised cosines.
    // One knot every ~120 m; half-width spans two knots to keep the grade smooth.
    elevations: [0, 0.33, 0.63, 0.94, 1.23, 1.52, 1.85, 2.2, 2.58, 2.97, 3.21, 3.21,
      3.21, 3.49, 4.02, 4.57, 4.83, 4.68, 4.34, 4.1, 3.71, 3.21, 3.03, 2.99,
      2.75, 2.47, 2.69, 2.98, 1.79, -0.01, 0.14, 1.53, 2.02, 1.6, 1.25, 1.07,
      0.7, 0.28, -0.05, -0.37, -0.71, -1.03, -1.36, -1.55, -1.38, -1.04, -0.7, -0.36]
      .map((rise, i) => ({ s: i / 48, halfM: 241, rise })),
    hwZones: [   // s0/s1 are CONTROL-INDEX fractions (def.js applyHwZones); "racing arc" = where the narrowed nodes really sit
      { s0: 0.0155, s1: 0.0949, hw: 6.8, ease: 0.012 },  // racing arc 0.087-0.104 Rettifilo
      { s0: 0.2821, s1: 0.3460, hw: 7.0, ease: 0.012 },  // racing arc 0.295-0.315 Roggia
      { s0: 0.5960, s1: 0.7315, hw: 7.2, ease: 0.012 },  // racing arc 0.608-0.652 Ascari
    ],
    bankZones: [
      { turn: 3, angleDeg: 3.0, widthM: 240 },        // Curva Grande
      { frac: 0.3760, angleDeg: 6.0, widthM: 170 },   // T6 Lesmo 1, between both curvature peaks
      { frac: 0.4323, angleDeg: 6.0, widthM: 80 },    // Lesmo 2
      { frac: 0.6310, angleDeg: 3.5, widthM: 110 },   // Ascari
      { turn: 11, angleDeg: 4.0, widthM: 300 },       // Parabolica
    ],

    // ── Per-circuit data (this def is its single home; the engine reads it off the built def) ──
    // sectors/turns: sector splits + turn apexes as RACING-LAP
    // fractions (post startFrac/reverse), never fmap'd — tools/track/rotate-markings.cjs
    // re-seats turns when the start line moves.
    // FIA 2025 event map: S1 233 m before T4, S2 215 m before T8.
    // Racing-arc fractions: turns[3/7] - offset / built total 5773.466172 m (#14130 Lesmo 2 R65);
    // use the built lap, not path.len or control-index width-zone fractions.
    sectors: [0.26534296, 0.58046067],
    otDetectFrac: 0.828,   // OVERTAKE detection line, FIA 2026 map: entry T11 (#14782)
    // T3 is on the Curva Grande sweep, past the Rettifilo exit kink at 0.1288.
    // T7 is Lesmo 2 (the R65 fillet apex at 0.4321, #14130); it read 0.3827, the second
    // apex of Lesmo 1, until 2026-10-04 — board 7 stood on Lesmo 1's exit.
    turns: [0.0962, 0.1022, 0.1918, 0.3057, 0.3122, 0.3692, 0.4321, 0.6177, 0.6309, 0.6497, 0.8387],
    // kerbs (#7915): per-corner kerb style; the apex keeps its flat kerb (TrackMesh.kerbTurnSpans).
    // Monza: sausage kerbs behind the chicane exits, Rettifilo (T1, T2) and Roggia (T4, T5).
    kerbs: [{ turn: 1, side: "exit", style: "sausage" }, { turn: 2, side: "exit", style: "sausage" }, { turn: 4, side: "exit", style: "sausage" }, { turn: 5, side: "exit", style: "sausage" }],
    furniture: { tree: "stonePine", fol: [0.16, 0.34, 0.17], lamp: "none" },  // deep royal-park canopy
    kit: { marshal: "hut",       rail: "armco",       fence: "leaning",   tyre: "tecpro",  board: "arched",    gantry: "truss",      camera: "lattice",   hoarding: "panel" },
    standSet: ["crimson", "concrete", "steel"],  // tifosi red + old park concrete
    // Real centreline: OSM trace (bacinger/f1-circuits, ODbL) — [x,z] metres,
    // recentred, one lap, open loop. tools/track/import-circuit-path.mjs regenerates it.
    // Lesmo 2 (T7) hand-fix (#14130): the trace folded its 67° left into ~38 m (R≈31 m, AI 119 km/h vs
    // real 190). Vertices 59-64 are replaced by a tangent R=65 m arc, 10 m spacing, between the unchanged
    // Lesmo-straight and Serraglio lines; a re-import must re-apply it (corner-speeds.mjs --track monza).
    path: { len: 5787, pts: [[588.1,-292.9],[551.6,135.7],[535,315.4],[533.6,321.1],[532.1,323.6],[528,327],[521.7,328],[513.8,327],[506.4,326.4],[499.6,327],[494.9,330.6],[491.2,335.8],[490.3,340.5],[490.3,345.7],[516.1,443.8],[519.8,470.4],[521.2,494.5],[519.3,520.8],[509.7,648.6],[505.9,669.5],[501.3,688.9],[494.4,709.8],[485.2,732.4],[474.6,754.4],[459,779],[442.9,799.4],[421.2,822.5],[397.6,842.9],[371.4,861.7],[343.3,877.9],[311.5,893.7],[279.7,904.7],[244.7,914.6],[205,921.5],[164.5,925.2],[6.4,938.7],[-187.1,950.3],[-198.6,951.3],[-204.6,954.5],[-209.7,959.7],[-216.1,982.3],[-218.9,988.5],[-223.5,992.7],[-231.3,995.3],[-257.6,1000.1],[-286.2,1006.3],[-326.7,1019.4],[-507.8,1080.2],[-523.5,1083.9],[-538.2,1083.9],[-552.5,1081.2],[-562.6,1077.1],[-572.3,1071.3],[-581.5,1065],[-593.1,1052.4],[-599.5,1042.5],[-604.1,1030.4],[-606.4,1016.9],[-614.2,931],[-627.4,800.1],[-627.7,790.6],[-626.5,781.1],[-624,771.9],[-620.2,763.1],[-615.1,755],[-608.9,747.8],[-601.7,741.5],[-593.6,736.4],[-487.1,678.9],[-390.8,625],[-330.8,592],[-301.8,575.2],[-269.1,552.2],[-245.6,534.3],[-225.3,516.5],[-120.2,426.4],[-45.7,358.8],[112,220.6],[206.9,137.2],[219.8,124.1],[224.9,115.8],[225.8,107.5],[225.8,97.5],[222.5,75.5],[221.6,63.5],[221.6,46.1],[223,36.7],[226.7,24.7],[232.3,10.6],[241.5,-3.7],[253.9,-18.3],[268.2,-30.3],[279.7,-39.2],[285.7,-46.1],[290.3,-55.5],[294.5,-72.8],[304.1,-151.9],[314.3,-236.3],[392.6,-992.6],[395.8,-1019.9],[399,-1032.5],[405.5,-1045.5],[414.3,-1056.1],[424.4,-1065.5],[438.7,-1074.9],[454.3,-1080.6],[472.3,-1083.9],[487.6,-1082.8],[501.8,-1079.6],[518.4,-1073.3],[534.5,-1066],[546.5,-1057.6],[560.8,-1046.6],[576.9,-1029.3],[588,-1013.6],[597.6,-996.9],[606,-977],[613.8,-955],[619.8,-932.4],[622.6,-913.1],[625.8,-883.7],[626.2,-854.4],[626.7,-826.6],[628.1,-771.6],[629,-723.4],[628.1,-671],[622.1,-602.4],[599.5,-385.5]] },
  }
  );
})();
