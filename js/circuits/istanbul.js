/* Apex 26 — INTERCITY ISTANBUL PARK circuit definition (data only).
   SEASON circuit: last Turkish GP 2021, returning from 2027 and contracted
   through 2031 (five-year agreement announced 2026-04-24).
   Geometry from the OSM trace in `path` below. */
(function () {
  "use strict";
  (window.TrackDefs = window.TrackDefs || []).push(
  {
    id: "istanbul",
    revision: 3,
    reverse: false,
    // Start/finish line: trace vertex 0, on the pit straight ahead of the Turn 1
    // plunge (v0 convention; T1 measured LEFT, matches the real T1).
    // A start line is always on a straight: docs/tracks/START-LINES.md.
    // No sceneryStartFrac: the scenery is authored against this line (pit bays
    // 0.948-0.990, T1 gravel 0.055, T8 amphitheatre 0.395-0.515, T13 gravel
    // 0.905); a 0.98 sceneryStartFrac shifts all of it 0.925, paddock onto T12.
    startFrac: 0.0000,
    // The main grandstand (scenery grandstandEx 0.005, -1) is this circuit's own
    // pit-straight stand; the engine's generic 7-box one stood inside it.
    ownPitStraight: true,
    name: "ISTANBUL",
    gp: "Turkish GP",
    country: "Turkey",
    night: false,
    theme: "green",
    lengthKm: 5.3,
    tyreSeverity: 1.22,  // High lateral Istanbul Park; near Miami abrasion band
    baseHW: 7.5,
    sceneryCoordinates: "racing",
    terrainOuter: 120,
    dressingExclusions: [
      { kinds: ["foliage"], s0: 0.93, s1: 0.08 },  // pits
      { kind: "foliage", s0: 0.383, s1: 0.519 },            // the Turn 8 amphitheatre
    ],
    // Dry Thracian hillside: hazy warm sun, parched grass, pale limestone dust.
    pal: {
      zenith:        [0.24, 0.44, 0.74],
      horizon:       [0.80, 0.78, 0.70],
      sun:           [1.0,  0.95, 0.78],
      sunColor:      [1.0,  0.94, 0.76],
      ambientSky:    [0.50, 0.53, 0.58],
      ambientGround: [0.30, 0.28, 0.21],
      fogColor:      [0.76, 0.74, 0.66],
      grass:         [0.31, 0.39, 0.20],
      runoff:        [0.64, 0.58, 0.44],
      sunDir:        [0.46, 0.66, 0.30],
    },
    // METU thesis 12608091, §1.3, Fig. 1.1 and accompanying station deltas.
    // The 40 raised-cosine coefficients blend the measured climbs and T9
    // descent with 48 Open-Meteo terrain samples along the OSM racing loop.
    elevations: [-0.53, -0.49, -8.35, -11.6, -7.88, -1.52, 1.26, 8.56, 10.4, 3.2,
      1.85, -0.94, -4.76, -4.82, -8.73, -2.74, -3.07, 5.16, -0.95, 8.69,
      3.4, 3.63, -5.74, -6.45, -14.87, -16.53, -7.88, -4.86, -0.88, -12.38,
      -3.69, -7.11, -1.24, -8.41, -3.66, -6.01, -1.53, -3.31, -0.64, 0.45]
      .map((rise, i) => ({ s: i / 40, halfM: 262.54, rise })),
    hwZones: [
      { s0: 0.1077, s1: 0.1437, hw: 6.4, ease: 0.0096 },  // Turn 3-4 complex
      { s0: 0.7740, s1: 0.8198, hw: 6.4, ease: 0.0096 },  // Turn 9-10 (index; arc 0.599-0.634)
      { s0: 0.9042, s1: 0.9441, hw: 6.3, ease: 0.0096 },  // Turn 13-14
      { s0: 0.7200, s1: 0.7790, hw: 6.4, ease: 0.0220 },  // Turn 8 exit (index; arc 0.534-0.599)
    ],
    // Turn 8 is the famous one: a long, banked, quadruple-apex left taken flat.
    bankZones: [
      { frac: 0.050, angleDeg: -4.0, widthM: 130 },  // T1 tilts outward (METU §1.3); magnitude estimated
      // The real Turn 8 is one four-apex left. Its two main
      // peaks sit at 0.4386 and 0.4764. One bank covers both and the road between them.
      { frac: 0.457, angleDeg: 7.0, widthM: 300 },  // T8 continuous bank 0.4386-0.4764
      { turn: 12, angleDeg: 3.5, widthM: 130 },   // Turn 12 (turns[11] = 0.8819, left)
    ],

    // ── Per-circuit data (this def is its single home; the engine reads it off the built def) ──
    // sectors/turns: sector splits + turn apexes as RACING-LAP
    // fractions (post startFrac/reverse), never fmap'd — tools/track/rotate-markings.cjs
    // re-seats turns when the start line moves.
    // turns: one apex per real corner of THIS centreline in lap order, at the tightest
    // point of its arc. Turn 8 is one number for all four apexes (#14783).
    // No researched sectors — consumers fall back to thirds.
    sectors: [0.333, 0.667],  // ~1/3 and ~2/3, each snapped to the nearest straight (2026-10-04) — not FIA-published splits
    turns: [0.0569, 0.0813, 0.1866, 0.2229, 0.2504, 0.2684, 0.3594, 0.4764, 0.6234, 0.6364, 0.7342, 0.8819, 0.9014, 0.9224],
    furniture: { tree: "stonePine",   fol: [0.13, 0.30, 0.16], lamp: "post",  lc: [1.0, 0.90, 0.66], sparse: true },  // sparse Thracian hillside pine
    barrier: { a: [0.80, 0.10, 0.14], b: [0.94, 0.92, 0.88], c: [0.14, 0.30, 0.58], night: [0.18, 0.18, 0.22], tyre: [0.80, 0.10, 0.14] },   // tyre: the strap on the generic corner stacks (#15315)
    kit: { marshal: "kiosk",     rail: "armco",       fence: "panelled",  tyre: "stack",   board: "monopole",  gantry: "portal",     camera: "monopole",  hoarding: "panel" },
    standSet: ["sandstone", "crimson", "darkSteel"],  // pale Thracian stone, Turkish red, modern steel
    // Real centreline: OSM trace (bacinger/f1-circuits, ODbL) — [x,z] metres,
    // recentred, one lap, open loop. tools/track/import-circuit-path.mjs regenerates it.
    // Intercity Istanbul Park — Istanbul. Upstream tr-2005, stated 5338 m, projected 5313 m, trace winding CW.
    // T8 is refitted by hand (#16376): no 41 m kinks between 280-470 m stretches. The points overshoot on purpose: realPoints smooths them twice. Re-importing loses it.
    path: { len: 5313, pts: [[216,-561.4],[-10,-511.3],[-27.7,-503.2],[-36,-487.2],[-33.7,-474.1],[-19.1,-413.5],[-10.4,-381.7],[-10.4,-357.9],[-16.4,-324],[-36.9,-287.6],[-70.6,-255.2],[-138.7,-214.9],[-178.1,-198.5],[-227.1,-182.2],[-316.8,-165.1],[-374.1,-162.5],[-406.1,-162.1],[-451.7,-168.7],[-471.5,-165.9],[-493.1,-156.2],[-513.6,-135.8],[-524,-111.7],[-528.5,-88.2],[-518.8,-13.9],[-521.2,1.2],[-531.6,10.9],[-547.6,10.9],[-596,5],[-638.8,5],[-661.7,10.9],[-671.8,22.7],[-674.1,36.8],[-662.2,102.2],[-654.6,116.8],[-639.6,128.3],[-271.7,315.4],[-248.4,333.1],[-240.1,349.8],[-240.8,366.2],[-245.3,380.3],[-255.7,391.5],[-286.5,410.4],[-314.3,416.3],[-331.1,419],[-465.5,393.4],[-494.3,385.8],[-536.6,376],[-547.9,373.1],[-569.2,367.2],[-588.2,362.8],[-608.4,361],[-628.4,363.5],[-647.5,370.1],[-665.1,379.6],[-681.5,391.3],[-696,405.1],[-708.4,420.9],[-718,438.5],[-725,457.4],[-728.9,477.1],[-728.9,497.3],[-724.4,517],[-716.2,535.4],[-705.7,552.4],[-693.9,568.6],[-681.5,584.2],[-668.4,599.4],[-654.4,613.7],[-638.8,626.4],[-621,635.9],[-601.3,640.7],[-581.1,640.7],[-561.3,637.5],[-542,632.5],[-522.7,626.9],[-504,621.3],[-482.5,615.1],[-472.4,612.3],[-427,599.3],[-401.2,591.7],[-362,580.1],[-157.3,520.4],[-40.6,478.6],[-54.2,473.2],[-50.4,455.4],[-68.5,428.3],[-79.8,404.9],[-79.8,378.8],[68.7,-81.7],[87.1,-105.3],[116.1,-132.3],[717.6,-458.5],[724.4,-469.1],[731.2,-486.3],[715.9,-516.9],[702.7,-521.8],[662.7,-518.6],[651.6,-523.5],[646,-531.8],[647.4,-550.6],[660.9,-617.9],[659.3,-631.1],[642.2,-644.6],[631.4,-643.4]] },
  }
  );
})();
