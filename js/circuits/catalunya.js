/* Apex 26 — CIRCUIT DE BARCELONA-CATALUNYA (data only). `classic: true` keeps it off the built-in calendar, but it IS a 2026 round: the Barcelona-Catalunya GP, 12–14 Jun (the Spanish GP moved to the Madring). */
(function () {
  "use strict";
  (window.TrackDefs = window.TrackDefs || []).push(
  {
    id: "catalunya",
    revision: 3,
    classic: true,
    reverse: false,
    // The trace opens on the ~990 m main straight (measured, curvature < 0.0008 from frac 0.935), and its first vertex IS the
    // Start/finish line. Snapped to the real one: coord 0.2 m off centreline; = trace vertex 0.
    // 0.03 also measures straight (mean |k| 0.00036 over 120 m) but
    // is the wrong PART of the lap. See docs/tracks/START-LINES.md.
    startFrac: 0.0000,
    // No sceneryStartFrac: the paddock and main straight are authored against
    // THIS line; a 0.03 makes a 0.138 shift that stands the pit block 0.055
    // short of T1 with pines down the pit lane. Tables tuned under that shift
    // keep their shipped engine fracs verbatim. docs/notes/DEFECT-LEDGER.md.
    name: "CATALUNYA",
    gp: "Spanish GP",
    country: "Spain",
    night: false,
    theme: "green",
    lengthKm: 4.657, // FIA 2026 competition notes, circuit map (centreline length)
    gpLaps: 66,   // real race distance (4.657 km); the 3-dp lengthKm now derives the same 66
    tyreSeverity: 2.00,  // Barcelona softs 0.247 s/lap (F1 Chronicle half-season) — heaviest 2026; clamped to model max
    baseHW: 7.5,
    sceneryCoordinates: "racing",
    // The main stand is the scenery's own grandstandEx(0.005, -1, 180 m); the
    // engine's generic 7-box pit-straight stand would stand inside it (Monza).
    ownPitStraight: true,
    terrainOuter: 115,
    dressingExclusions: [
      { kinds: ["foliage"], s0: 0.92, s1: 0.12 },  // pits + main straight
      { kind: "foliage", s0: 0.558, s1: 0.658 },            // the open infield bowl at Campsa
    ],
    // Dry Catalan light: hard sun, bleached scrub, dusty ochre runoff.
    pal: {
      zenith:        [0.20, 0.42, 0.76],
      horizon:       [0.80, 0.80, 0.72],
      sun:           [1.0,  0.96, 0.80],
      sunColor:      [1.0,  0.95, 0.78],
      ambientSky:    [0.50, 0.54, 0.60],
      ambientGround: [0.30, 0.27, 0.20],
      fogColor:      [0.76, 0.74, 0.66],
      grass:         [0.30, 0.40, 0.19],
      runoff:        [0.62, 0.48, 0.32],
      sunDir:        [0.40, 0.70, 0.28],
    },
    // OpenF1 2024 Spanish qualifying, session 9535, Norris lap 11. Relative height
    // every 1/64 of a closed XY racing lap. Two overlapping knot intervals smooth
    // the position feed. Half-amplitude weights sum to one around the lap.
    // F1 reports 29.6 m between the T1 low point and the crest after T12.
    elevations: [
      0, 0.1, -0, -0, -0.3, -1.1, -2.5, -4.2, -5.7, -6.6, -7.4, -8.3, -7.3, -4.4, -1.1, 1.9,
      4.4, 5.9, 6.9, 8, 9, 10, 11, 11.7, 12.8, 13.1, 12.2, 10.8, 8.8, 5.3, 0.8, -2.8,
      -5.2, -5.7, -4.6, -2.1, 2.2, 6.5, 10.8, 14.4, 16.4, 16.3, 15.5, 14.7, 13.8, 12.9, 12.1, 11.3,
      11.5, 13.1, 15.8, 18.7, 20.7, 21.5, 20.6, 17.9, 14.1, 10.5, 7, 4.5, 2.9, 1.9, 0.8, 0.1,
    ].map((height, i) => ({ s: i / 64, halfM: 4653 / 32, rise: height / 2 })),
    hwZones: [
      { s0: 0.2527, s1: 0.2919, hw: 6.4, ease: 0.0105 },  // Seat / Wurth chicane
      { s0: 0.6455, s1: 0.6847, hw: 6.3, ease: 0.0107 },  // La Caixa hairpin
      { s0: 0.9064, s1: 0.9912, hw: 6.5, ease: 0.0180 },  // final chicane complex (index; arc 0.905-0.955)
    ],
    bankZones: [
      { turn: 1, angleDeg: 3.5, widthM: 120 },   // Elf (FIA T1 = turns[0]); was turn: 2, which resolved onto the T2 left
      { turn: 4, angleDeg: 4.0, widthM: 130 },   // Repsol (FIA T4 = turns[3]); was frac: 0.3726, 128 m past the built apex on the exit
      { turn: 9, angleDeg: 4.5, widthM: 150 },   // Campsa (FIA T9 = turns[8])
      { turn: 14, angleDeg: 3.0, widthM: 120 },   // final corner (FIA T14 = turns[13])
    ],

    // ── Per-circuit data (this def is its single home; the engine reads it off the built def) ──
    // sectors/turns: RACING-LAP fractions (post startFrac/reverse), never fmap'd —
    // tools/track/rotate-markings.cjs re-seats turns when the start line moves.
    // turns: one apex per corner of the FIA 2026 event-map numbering (FIA "2026 Barcelona-Catalunya
    // Grand Prix - Competition Notes - Circuit Map, Pit Lane Drawing and Emergency Exits Map", 14 corners),
    // turns[0] = FIA T1, each at the curvature peak of that corner on THIS centreline: T1 Elf R, T2 L,
    // T3 long R, T4 Repsol R, T5 Seat L, T6 L, T7 L, T8 R, T9 Campsa R, T10 La Caixa L, T11 L, T12 R,
    // T13 R, T14 final R. FIA straight-mode zones start after T14, T3 exit, T5 and T9.
    sectors: [0.3341, 0.7073],   // FIA 2026 event-map lines on the built lap (#14782)
    otDetectFrac: 0.858,   // OVERTAKE detection line, FIA 2026 map: apex T13 (#14782)
    turns: [0.1582, 0.1823, 0.2261, 0.3448, 0.4325, 0.4841, 0.5254, 0.5451, 0.6088, 0.7266, 0.7549, 0.8057, 0.8581, 0.9226],
    // kerbs (#7915): per-corner kerb style; the apex keeps its flat kerb (TrackMesh.kerbTurnSpans).
    // Catalunya: sausage kerbs behind the exits of T10 (La Caixa) and T14.
    kerbs: [{ turn: 10, side: "exit", style: "sausage" }, { turn: 14, side: "exit", style: "sausage" }],
    furniture: { tree: "stonePine",   fol: [0.16, 0.32, 0.17], lamp: "none",  lc: [0.96, 0.96, 1.0], sparse: true },  // thin Catalan umbrella pine
    kit: { marshal: "kiosk",     rail: "wArmco",      fence: "leaning",   tyre: "tecpro",  board: "monopole",  gantry: "portal",     camera: "lattice",   hoarding: "panel" },
    standSet: ["pastel", "concrete", "terracotta"],  // bleached white render, warm Catalan trim
    // cityStyle: neon / dayPal name TrackSceneryData.NC / .DC colours
    cityStyle: { neon: ["gold", "red", "white", "orange"], bias: 0.14, fh: [8, 18], bh: [14, 30],
                 kinds: ["hall", "slab", "podium", "setback", "chevron", "fin"], neonKinds: [], tone: { n: [0.20, 0.19, 0.17], d: [0.80, 0.78, 0.70] },
                 dayPal: ["white", "cream", "sand", "terra", "ochre", "stone", "tan"] },
    // Real centreline: OSM trace (bacinger/f1-circuits, ODbL) — [x,z] metres,
    // recentred, one lap, open loop. tools/track/import-circuit-path.mjs regenerates it.
    // Circuit de Barcelona-Catalunya — Barcelona. Upstream es-1991, stated 4655 m, projected 4670 m, trace winding CCW.
    // 2.74-2.90 and 4.18-4.38 km are refitted by hand (#16376) so the AI no longer brakes for one vertex. The points overshoot on purpose: realPoints smooths them twice. Re-importing loses it.
    path: { len: 4670, pts: [[-303.6,105.5],[-144.8,-146.1],[-84.9,-242.9],[-11.3,-359.1],[63.1,-478.7],[88.7,-519.5],[96.9,-528.6],[104.2,-535.1],[110.6,-538],[121.9,-539.4],[132.2,-538.7],[139.9,-536.7],[147.3,-532.7],[173.1,-516.2],[181.3,-512.6],[195.9,-509.3],[207.8,-509.3],[224.7,-513],[234.2,-519],[305.9,-572.6],[315.9,-577.6],[326.2,-581.4],[340,-586],[353.1,-588],[364.5,-588],[376.9,-587.4],[390.7,-585.6],[404.1,-581.3],[420.3,-573.2],[428.6,-567.1],[436.3,-560.4],[443.2,-554.2],[461.5,-530.2],[470.5,-511.6],[477,-490.9],[478.7,-476.3],[480.3,-458.9],[479.9,-440.5],[477.2,-421.1],[469.4,-390.1],[460.9,-365.2],[451.8,-345.6],[441.9,-330.1],[317.5,-132.2],[310,-125.2],[299.6,-119.1],[280.2,-114.3],[267.9,-115.7],[257.9,-118.7],[246.4,-125.2],[233.4,-135.6],[225.1,-145.1],[215.1,-165.1],[211.5,-180.3],[210.5,-203.8],[211.3,-217.8],[214.8,-233.6],[221.6,-249.1],[234.1,-273],[324.4,-414.3],[326.9,-423.8],[327.1,-432.2],[324.9,-442.2],[320.7,-449.1],[316.1,-454.9],[308.9,-459.9],[300,-463],[293,-464.3],[281.6,-462],[276.4,-459.9],[140.5,-398.5],[121.7,-386.8],[103,-372.4],[84.2,-354.6],[70.8,-338.5],[16.8,-253.6],[11,-241],[8.5,-232.2],[10.7,-218.2],[17.6,-205.8],[28.3,-195.9],[52.9,-181.3],[66.3,-170.4],[73.6,-162.2],[81.4,-150.6],[83.9,-147.3],[124.2,-51],[143.6,-4.5],[150.8,13.9],[154.8,24.6],[159.4,39.2],[161.4,53.4],[160.6,67.9],[157.2,81.9],[151.6,95.3],[143.9,107.5],[133.7,117.9],[121.7,125.9],[109.1,132.9],[96.5,139.8],[83.9,146.8],[71.3,153.8],[58.8,160.3],[44.7,167.6],[37.1,171.6],[10.9,185.4],[-18.4,200.5],[4.9,188.6],[-270.6,330.3],[-340.5,367],[-334.2,368.1],[-341.4,378],[-341.7,387.3],[-338.7,398.4],[-333.6,407],[-326.3,414.2],[-315.6,422.3],[-298.4,429.9],[-287.7,432.4],[-273,434.4],[-260.3,435],[-247.6,434.2],[-233.7,430.6],[-214.3,421.3],[-201.1,413.6],[-182.6,397.4],[-164.3,384.2],[-151.6,378.5],[-132,377.1],[-120.4,379.7],[-106.5,386.8],[-95.3,396.1],[-88.4,407],[-82.8,419.3],[-81.1,432.8],[-80.6,439.1],[-84.4,456.9],[-91.2,469.6],[-101.9,480],[-204.9,564.8],[-215.1,573.4],[-227.9,580.9],[-239.6,585],[-255.8,587.6],[-271.8,588],[-286.5,585],[-298.4,579.9],[-322.8,564.4],[-349.8,547],[-373.6,530.5],[-387.5,522.6],[-443.9,486.5],[-440.4,488.6],[-455.6,477.5],[-464.3,467.6],[-471.6,455.1],[-476.5,441.9],[-479.5,428.1],[-480.9,414],[-479.9,399.8],[-476,386.1],[-469.8,373.5],[-462.7,361.2],[-455.6,349.1],[-448.5,336.8],[-441.3,325.1],[-433,311.7],[-429,305.2],[-412.1,277.9],[-400.2,259],[-391.1,244.2]] },
  }
  );
})();
