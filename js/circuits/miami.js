/* Apex 26 — MIAMI circuit definition (data only). */
(function () {
  "use strict";
  (window.TrackDefs = window.TrackDefs || []).push(
  {
    id: "miami",
    revision: 2,
    pit: { side: -1 },   // the pit complex (TrackPit): left of the main straight
    reverse: false, // real-world CW/CCW direction
    // Start/finish line. Snapped to the real one: coord 0.7 m off centreline; = trace vertex 0.
    // A start line is always on a straight: docs/tracks/START-LINES.md.
    startFrac: 0.0000,
    // No sceneryStartFrac: the dressing is authored against THIS line (start
    // gantry K(0), pit building frac 0, T1 boards 0.06). The preserved 0.2325
    // origin shifted all of it 0.2008 of a lap onto the T4-T8 sweepers
    // (docs/notes/DEFECT-LEDGER.md, sceneryStartFrac audit). The elevation and
    // bank fracs below were re-keyed so the road surface did not move.
    name: "MIAMI",
    gp: "Miami GP",
    country: "USA",
    night: false,
    theme: "modern",
    lengthKm: 5.4,
    // Scenery kerbs past the painted band ([s0, s1, side, lo?, hi?], in js/circuits/scenery/miami.js's
    // frame, lo..hi m past the road edge): physics reads them as kerb, not grass (#7643, #7703).
    // Keep the two in step; tools/track/kerb-inventory.cjs and tests/unit/kerb-strip-surface.test.mjs
    // fail on a drawn kerb with no span here.
    kerbStrips: [[0.897, 0.923, 1], [0.899, 0.921, -1]],   // bankedKerbStrip (default band)
    // TYRE SEVERITY: what the SURFACE and the speeds do to a tyre, on top of the
    // work the LAYOUT already makes it do (js/physics/tyre-model.js derives that
    // emergently from the forces the car made). Real 2026 rate / the 0.0493 s/lap
    // mean of the seven measured circuits — docs/research/TYRE-STRATEGY-DESIGN.md §5.5.
    tyreSeverity: 1.22,  // Miami 0.060 s/lap
    baseHW: 7,
    sceneryCoordinates: "racing",
    flatTerrain: true,
    terrainOuter: 90,
    dressingExclusions: [
      { kinds: ["city", "foliage"], s0: 0.94, s1: 0.08 },
      { kinds: ["city", "foliage"], s0: 0.26, s1: 0.38, side: 1 },
      { kinds: ["city", "foliage"], s0: 0.60, s1: 0.72 },
      // The left verge at T10 holds three stands and their parking lots.
      { kinds: ["city"], s0: 0.416, s1: 0.512, side: -1 },
      // The Beach Club and its two ranks of hospitality buildings occupy this frontage.
      { kinds: ["city"], s0: 0.492, s1: 0.600, side: 1 },
      // Reserve the two banks of back-straight and final-sector stands with
      // their own cityFront facades; generic retail otherwise fills the gaps twice.
      { kinds: ["city"], s0: 0.752, s1: 0.860, side: -1 },
      { kinds: ["city"], s0: 0.870, s1: 0.935, side: -1 },
      { kinds: ["city"], s0: 0.115, s1: 0.128 },   // unnumbered right kink (0.1188) between T3 and T4, inside: retail boxes converge and interpenetrate
    ],
    pal: { zenith: [0.22, 0.5, 0.88], horizon: [0.80, 0.86, 0.90], grass: [0.20, 0.42, 0.18], runoff: [0.34, 0.33, 0.32], fogDensity: 0.0014, sunDir: [0.3131803839972462, 0.7933903061263571, 0.521967306662077], sun: [1, 0.96, 0.82], sunColor: [1, 0.94, 0.8] },
    elevations: [
      // 2024 qualifying, car 1 lap 14: OpenF1 z aligned at the T13–T17
      // MultiViewer corner markers. Both knots form the asymmetric chicane hill.
      { s: 0.6152, halfM: 93, rise: 3.13 },  // access-ramp crest between T14 and T15
      { s: 0.6322, halfM: 65, rise: 1.67 },  // still above datum at T16, then back down
    ],
    bankZones: [
      { frac: 0.0816, angleDeg: 3.0, widthM: 240 },   // T3
      { frac: 0.2783, angleDeg: 3.5, widthM: 240 },   // T8
      { frac: 0.5793, angleDeg: 3.0, widthM: 130 },   // T12
      { frac: 0.8796, angleDeg: 3.5, widthM: 200 },   // T17
      { frac: 0.9504, angleDeg: 3.0, widthM: 180 },   // T19
    ],

    // ── Per-circuit data (this def is its single home; the engine reads it off the built def) ──
    // sectors/turns: sector splits + turn apexes as RACING-LAP
    // fractions (post startFrac/reverse), never fmap'd — tools/track/rotate-markings.cjs
    // re-seats turns when the start line moves.
    // turns: the OFFICIAL F1/FIA 2026 T1-T19 numbering (F1 live-timing corner
    // markers, api.multiviewer.app circuits/151/2026, fitted onto this centreline;
    // FIA 2026 Miami GP circuit map), each on its curvature apex nearest the marker.
    // T9/T10 are sub-PEAK_K kinks (0.3770 kink; 0.4374 = max |k| of the long left).
    // sectors: the FIA 2026 timing lines (Miami event circuit map: INTERMEDIATE 1
    // [S1] 110 m after T8, [S2] 70 m after T16), placed from the official turns
    // below (2026-11-25, #5316 CIRC3-05; was [0.3, 0.641]). The FIA sector
    // lengths (1.866 / 1.730 / 1.816 km) run from the CONTROL line, which sits
    // well before this start line on the FIA map, so their fractions
    // (0.345 / 0.664) do not apply to a lap timed from here.
    sectors: [0.2978, 0.6463],
    turns: [0.0463, 0.0628, 0.0823, 0.1813, 0.2128, 0.2388, 0.2648, 0.2773, 0.3770, 0.4374, 0.5533, 0.5793, 0.5968, 0.6118, 0.6170, 0.6333, 0.8803, 0.9078, 0.9508],
    // vice pink/teal + sun gold. base/wraps/wrapM (#7912 m1): Miami is not a
    // `street` def, so the engine's panels never read them; scenery/miami.js
    // passes this object to its concrete wall() runs, which lay 30 m
    // one-colour sponsor blocks with every third bare concrete.
    barrier: { a: [0.97, 0.32, 0.56], b: [0.08, 0.74, 0.78], c: [0.97, 0.80, 0.22], night: [0.30, 0.10, 0.32], tyre: [0.97, 0.32, 0.56],
               base: [0.70, 0.70, 0.72], wraps: [[0.08, 0.62, 0.70], [0.92, 0.30, 0.54], [0.10, 0.16, 0.36], [0.92, 0.30, 0.54]], wrapM: 30 },
    furniture: { tree: "none",  fol: [0.20, 0.48, 0.22], lamp: "post",  lc: [1.0, 0.78, 0.85] },
    kit: { marshal: "kiosk",     rail: "armco",       fence: "chainlink", tyre: "tecpro",  board: "led",       gantry: "portal",     camera: "scaffold",  hoarding: "led" },
    standSet: ["pastel", "teal", "alu"],
    // cityStyle: neon / dayPal name TrackSceneryData.NC / .DC colours
    cityStyle: { neon: ["pink", "cyan", "teal", "orange", "purple"], bias: 0.44, fh: [6, 12], bh: [6, 18],
                 kinds: ["podium", "slab", "setback", "hall", "chevron", "drum"], neonKinds: ["clad", "screen"], tone: { n: [0.15, 0.14, 0.18], d: [0.58, 0.60, 0.64] },
                 dayPal: ["cream", "white", "peach", "pink", "aqua", "mint", "lemon"] },
    // Real centreline: OSM trace (bacinger/f1-circuits, ODbL) — [x,z] metres,
    // recentred, one lap, open loop. tools/track/import-circuit-path.mjs regenerates it.
    path: { len: 5421, pts: [[-38,163.7],[-241.2,37.1],[-243.1,31.4],[-245.4,17.2],[-239.3,5.5],[-195.6,-27],[-182,-41.7],[-177.5,-68.2],[-182,-96.3],[-177.7,-130.9],[-167.1,-153.1],[-127.5,-184.8],[-82.4,-200.4],[-53,-206.9],[-9.8,-207.9],[24.1,-201.8],[63.9,-184],[265.4,-63.1],[294.4,-45.6],[309.2,-43.1],[326.2,-41.7],[343.2,-44],[364.8,-50.8],[383,-61],[401.7,-76],[421.1,-88.9],[446.5,-93.2],[469.4,-91],[494,-79.1],[517.2,-58.4],[538.2,-37.6],[561.8,-25.9],[586.1,-21],[615.5,-26.1],[642.4,-34.6],[665,-45.3],[681.7,-60.8],[697.6,-85.7],[703.8,-112.2],[703.1,-134.4],[698.2,-149.3],[690.1,-159.5],[673.6,-168.5],[653.7,-168.5],[629.1,-163.1],[601.5,-163.2],[544.8,-175.2],[440.9,-196.2],[333.5,-193.1],[169.6,-186.3],[124.2,-200.7],[68.2,-220.7],[23,-236.7],[-37.6,-255.9],[-100.7,-266.5],[-164,-267.3],[-230.6,-256.4],[-291.4,-235],[-430.2,-184.3],[-510.8,-153.6],[-549.6,-136.4],[-648.9,-83.6],[-702.3,-49.4],[-713,-34.9],[-709.5,-22.9],[-699.8,-13.6],[-675.3,1.2],[-658.2,14],[-648.9,32.7],[-646.9,52.2],[-652.4,75.9],[-665.6,89.2],[-681.1,95.4],[-727,92.6],[-750,95.7],[-760.1,102.3],[-775.5,117.3],[-799.4,160.1],[-797.8,169.4],[-786.2,174.1],[-775.7,181.9],[-775.3,197.8],[-795.8,258.5],[-793.7,267.6],[-784.2,273.9],[-736.4,281],[-45.6,293.7],[496.9,337.4],[516.4,335.1],[526.4,310.5],[520.6,297.1],[500.4,280.8],[470.6,258.2],[438.7,241],[412.7,234.5],[389.8,236.3],[361.7,246.5],[296.4,277.2],[259.7,287],[214.7,290.9],[170.3,284.7],[128.3,267.2]] },
  }
  );
})();
