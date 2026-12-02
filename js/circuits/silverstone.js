/* Apex 26 — SILVERSTONE circuit definition (data only). */
(function () {
  "use strict";
  (window.TrackDefs = window.TrackDefs || []).push(
  {
    id: "silverstone",
    revision: 2, // measured longitudinal profile changes comparable lap times
    reverse: false, // real-world CW/CCW direction
    // Start/finish line. Snapped to the real one: coord 1.2 m off centreline at the Wing; vertex 0 is the OLD National pit straight, 1.3 km away.
    // A start line is always on a straight: docs/tracks/START-LINES.md.
    startFrac: 0.5224,
    // Scenery frame: the dressing is authored from the National-straight origin
    // (the retired `segs` layout). 0.02 is the best single fit over 11 landmarks
    // (shift 0.5233; Copse/Wing/Abbey/Loop/Brooklands on their corners); 0.64
    // puts the paddock on Maggotts. bankZones/elevations are keyed to match.
    sceneryStartFrac: 0.0200,
    name: "SILVERSTONE",
    gp: "British GP",
    country: "UK",
    night: false,
    theme: "green",
    sceneryTheme: "permanent",
    // Hamilton Straight's authored stand replaces the generic seven shells.
    ownPitStraight: true,
    pit: {
      architecture: {
        // Populous (opened 2011): continuously changing angular Wing roof.
        // https://populous.com/showcases/silverstone-circuit
        // Built photographs inspected; exact photo years/heights unknown.
        // Stylized above the existing garage row, not its real 360 m length.
        // u runs Club/arrival end -> Abbey/departure end of the built row.
        roofProfile: [
          [0, 12.0, 15.2], [0.22, 9.8, 10.4], [0.42, 10.8, 13.2],
          [0.60, 9.8, 10.4], [0.79, 11.2, 14.2], [1, 9.8, 10.4],
        ],
        // Cool-biased: MAT.ROOF's baked layer is a tan herringbone and multiplies the albedo (x2), so the old near-white [0.88,0.90,0.92] rendered as an orange parquet slab (survey f00); [0.50,0.72,1.0] lands near neutral grey.
        roofColor: [0.50, 0.72, 1.0], fasciaColor: [0.94, 0.93, 0.90],
        soffitColor: [0.94, 0.93, 0.90], edgeColor: [0.22, 0.24, 0.27],
      },
    },
    lengthKm: 5.9,
    // Scenery kerbs past the painted band ([s0, s1, side, lo?, hi?], in js/circuits/scenery/silverstone.js's
    // frame, lo..hi m past the road edge): physics reads them as kerb, not grass (#7643, #7703).
    // Keep the two in step; tools/track/kerb-inventory.cjs and tests/unit/kerb-strip-surface.test.mjs
    // fail on a drawn kerb with no span here.
    kerbStrips: [   // bankedKerbStrip: Copse, Maggotts–Becketts (default band)
      [0.025, 0.055,  1], [0.028, 0.052, -1], [0.095, 0.145,  1], [0.100, 0.155, -1],
    ],
    // TYRE SEVERITY: what the SURFACE and the speeds do to a tyre, on top of the
    // work the LAYOUT already makes it do (js/physics/tyre-model.js derives that
    // emergently from the forces the car made). Real 2026 rate / the 0.0493 s/lap
    // mean of the seven measured circuits — docs/research/TYRE-STRATEGY-DESIGN.md §5.5.
    tyreSeverity: 0.89,  // Britain 0.044 s/lap
    sunAzimBias: 0.28, // art-directed day-sun yaw offset (rad, atmosphere.js) — not a compass bearing
    baseHW: 8,
    sceneryCoordinates: "racing",
    terrainOuter: 110,
    flatTerrain: true,
    dressingExclusions: [
      { kinds: ["foliage", "lighting"], s0: 0.18, s1: 0.28 },
      { kinds: ["foliage"], s0: 0.42, s1: 0.52, side: 1 },
    ],
    // British overcast (ATM.britishOvercast) — pale grey-blue sky, lush grass, soft fog.
    pal: { zenith: [0.55, 0.62, 0.72], horizon: [0.72, 0.76, 0.82], grass: [0.16, 0.40, 0.18], runoff: [0.26, 0.36, 0.21], fog: [0.68, 0.72, 0.78], fogDensity: 0.0020, sunDir: [0.42010419876354255, 0.5521369469463703, 0.7201786264517872], sun: [0.92, 0.94, 0.96], sunColor: [0.92, 0.94, 0.96], ambientSky: [0.58, 0.62, 0.70], ambientGround: [0.30, 0.34, 0.28] },
    // Closed-loop fit to OpenF1 2024 British qualifying car Z, session 9554:
    // fastest completed laps for Russell, Hamilton and Norris, interpolated by
    // distance and combined by median. F1 reports 11.3 m relief and a drop
    // from Stowe to Vale. These 36 overlapping cosine knots are source-frame
    // heights about the lap mean. https://api.openf1.org/v1/laps?session_key=9554&driver_number=63
    elevations: [
      1.16, 1.06, 1.75, 2.91, 1.05, 1.62, 1.76, -0.63, 0.07, -0.8, -0.77, -2.51,
      -1.24, 1.73, -2.27, -3.04, -1.9, -3.59, -3.64, -2.36, -1.03, -0.5, 0.86, 1.22,
      1.73, 1.77, 1.62, 1.6, 1.94, 1.03, -0.62, 1.07, -0.44, -0.7, -0.03, 0.13,
    ].map((rise, j) => ({ s: j / 36, halfM: 324.76, rise })),
    bankZones: [
      { frac: 0.6536, angleDeg: 4.0, widthM: 110 },   // Loop
      { frac: 0.8391, angleDeg: 3.5, widthM: 190 },   // Luffield
      { frac: 0.9992, angleDeg: 4.5, widthM: 150 },   // Copse
      { frac: 0.1628, angleDeg: 3.5, widthM: 150 },   // Becketts
      { frac: 0.3333, angleDeg: 4.0, widthM: 200 },   // Stowe
      { frac: 0.4270, angleDeg: 3.5, widthM: 200 },   // Vale/Club
      { frac: 0.5468, angleDeg: 3.0, widthM: 100 },   // Abbey
    ],

    // ── Per-circuit data (this def is its single home; the engine reads it off the built def) ──
    // sectors: sector splits; turns: one apex per corner in the FIA 2026 event-map
    // numbering (FIA "2026 British Grand Prix - Circuit Map, Pit Lane Drawing, Emergency
    // Exits Map and Red Zone", p.2, T1 Abbey .. T18), turns[0] = T1, each at the built
    // centreline curvature peak (Copse T9: midpoint of its twin peaks). RACING-LAP
    // fractions (post startFrac/reverse), never fmap'd — tools/track/rotate-markings.cjs
    // re-seats turns when the start line moves.
    sectors: [0.3, 0.62],
    turns: [0.0705, 0.1095, 0.1533, 0.1766, 0.2101, 0.3415, 0.3628, 0.4203, 0.5229, 0.6146, 0.6324, 0.6605, 0.6865, 0.7118, 0.8569, 0.9384, 0.9507, 0.9808],  // T1 Abbey, T2 Farm, T3 Village, T4 Loop, T5 Aintree, T6 Brooklands, T7 Luffield, T8 Woodcote, T9 Copse, T10 Maggotts, T11-T13 Becketts, T14 Chapel, T15 Stowe, T16 Vale, T17-T18 Club
    // kerbs (#7915): per-corner kerb style; the apex keeps its flat kerb (TrackMesh.kerbTurnSpans).
    // Silverstone: sausage kerbs behind the exits of Village (T3) and Vale (T16).
    kerbs: [{ turn: 3, side: "exit", style: "sausage" }, { turn: 16, side: "exit", style: "sausage" }],
    furniture: { tree: "broad", fol: [0.28, 0.45, 0.22], lamp: "none", treeCrown: "vase" },  // English oak copses, mid-green. 22% of "broad" crowns turn autumn gold/rust (build-props.js plantTree); set furniture.autumn: 0 once PR #2075 lands. Every other species costs +2.6% props tris (over the ratchet).
    kit: { marshal: "cabin",     rail: "armco",       fence: "mesh",      tyre: "tecpro",  board: "panel",     gantry: "truss",      camera: "lattice",   hoarding: "panel" },
    standSet: ["navy", "steel", "alu"],  // Silverstone blue
    // Real centreline: OSM trace (bacinger/f1-circuits, ODbL) — [x,z] metres,
    // recentred, one lap, open loop. tools/track/import-circuit-path.mjs regenerates it.
    path: { len: 5879, pts: [[-97.6,840.8],[-284.3,857],[-317.5,855],[-343,846.5],[-359.6,835.5],[-379.5,812.5],[-392,786.3],[-402.1,753.3],[-416.4,697.3],[-430.9,642.3],[-439.4,581.5],[-443.1,543.3],[-447.9,450.6],[-450,371.5],[-453.2,340.6],[-465,311.7],[-487.2,271.3],[-496.6,248.3],[-496.2,231],[-492,210.7],[-460.5,127.3],[-458.5,93.7],[-463.3,69.7],[-474.7,49.3],[-505.9,5.8],[-513.1,-14.2],[-513.9,-37.7],[-508.7,-59.2],[-489.7,-82.7],[-465.4,-100.1],[-432.1,-119.4],[-406.2,-134.6],[-388,-152.4],[-367,-187.5],[-325.6,-265],[-98.4,-682.5],[-23.9,-798.3],[-2.8,-826.7],[14.2,-841.8],[34,-851.8],[54.7,-857],[73.7,-855.4],[94.8,-850.7],[112.6,-842.9],[128.4,-830.3],[141.8,-810.3],[145.8,-802.5],[166.1,-758.5],[188.7,-719.2],[213,-686.7],[229.6,-666.8],[248.2,-646.4],[281.1,-612.8],[354.4,-525.4],[361.7,-520.7],[371.8,-519.6],[381.9,-524.4],[412.7,-552.2],[423.2,-555.8],[433.7,-554.7],[442.6,-551],[455.2,-539],[468.6,-525.4],[485.2,-503.4],[497.3,-479.8],[505.9,-455.7],[513.1,-428.5],[513.9,-417.5],[511.9,-406.5],[505.9,-396],[491.3,-372.9],[267.7,-81.7],[217.5,-17.3],[207,-5.2],[188.7,6.8],[166.9,12.1],[149,12.6],[124.3,10.5],[55.5,0.1],[32.8,-2.6],[9.3,-3.6],[-17.4,0.1],[-41.7,6.3],[-63.6,18.4],[-206.2,131.5],[-215.5,137.7],[-226.8,143.5],[-238.5,144.6],[-247.4,141.4],[-255.6,134.1],[-260.4,125.7],[-284.7,40.8],[-292,28.8],[-302.1,21.5],[-313.9,20.9],[-326.9,26.7],[-334.9,37.2],[-340.2,48.2],[-350.3,76],[-358.4,99.5],[-364.5,122.6],[-367.7,145.1],[-369.8,168.8],[-368.1,193.3],[-363.3,204.3],[-350.7,218.4],[111.4,639.6],[123.9,647.5],[141.4,656.4],[162.8,659.5],[185.1,657],[207.7,646],[215.9,636],[221.6,621.3],[230.9,544.8],[236.1,529.2],[247.4,516.5],[264.5,508.2],[283.1,505.5],[303.7,510.8],[318.3,520.7],[327.2,532.3],[334.1,545.8],[335.4,560.5],[332.5,576.3],[321.2,601.9],[261.7,719.7],[242.6,742.3],[224,761.2],[197.2,784.2],[175.4,799.4],[147.8,811],[123.9,818.8],[73.3,825.1]] },
  }
  );
})();
