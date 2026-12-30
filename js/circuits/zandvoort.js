/* Apex 26 — ZANDVOORT circuit definition (data only).
   Retired circuit (`classic: true`): last Dutch GP 2026. On 2024-12-04 F1 and
   the promoter announced a one-year extension through 2026 and the promoter's
   decision not to continue beyond it. */
(function () {
  "use strict";
  (window.TrackDefs = window.TrackDefs || []).push(
  {
    id: "zandvoort",
    revision: 2,
    // Garages on the driver's RIGHT: the FIA 2026 Dutch GP "Circuit Map, Pit Lane
    // Drawing and Emergency Exits Map" (pit-lane drawing p.3: entry off T14, exit
    // into T1; map p.2: lane on the infield T2/T3 side). The garage row backs onto
    // Hugenholtz's outside (OSM 2026-12-02: Pitgebouw 18-46 m off the straight,
    // the hairpin 43 m); TrackMesh.buildTerrain levels that hairpin's ribbon down
    // to the apron where it overlaps the complex (#7920). verge 4: the exit wall
    // otherwise clips Tarzan's widened road envelope at 3.5% lap.
    pit: { side: 1, bands: { verge: 4 } },
    classic: true,
    reverse: false, // real-world CW/CCW direction
    // Start/finish line. Snapped to the real one: coord 0.4 m off centreline; = trace vertex 0 (timing line).
    // 0.3275 also measures straight (mean |k| 0.00356 over 120 m) but
    // is the wrong PART of the lap. See docs/tracks/START-LINES.md.
    startFrac: 0.0000,
    // Scenery / exclusions / boards are racing-from-THIS line (pits at 0,
    // Tarzan runoff ~0.04, Hugenholtz stand 0.205, Luyendyk 0.915 — T14
    // apex is 0.9105). Do not add sceneryStartFrac: 0.3275 there adds
    // _sceneryShift and parks the pit complex on the Hunserug/Scheivlak
    // stretch (the same shift once put 19° of bank on those sweeps).
    name: "ZANDVOORT",
    gp: "Dutch GP",
    country: "Netherlands",
    night: false,
    theme: "green",
    lengthKm: 4.259, // FIA 2026 competition notes, circuit map (centreline length)
    // The scenery's bankedKerbStrip spans ([s0, s1, side], as js/circuits/scenery/zandvoort.js
    // calls it): physics reads them as kerb, not grass (#7643). Keep the two in step;
    // tests/unit/kerb-strip-surface.test.mjs fails on a strip with no span here.
    kerbStrips: [
      [0.190, 0.230, -1], [0.194, 0.225,  1], [0.885, 0.955,  1], [0.890, 0.950, -1],
    ],
    tyreSeverity: 1.05,  // Banking adds vertical energy (Pirelli Dutch GP notes); no 2026 Chronicle rate — calendar band ~1.0
    gpLaps: 72,   // real race distance (4.259 km); the 3-dp lengthKm now derives the same 72
    baseHW: 7,
    sceneryCoordinates: "racing",
    terrainOuter: 120,
    dressingExclusions: [
      { kinds: ["foliage", "lighting"], s0: 0.25, s1: 0.80, side: 1 },
    ],
    // Hugenholtz + Arie Luyendyk: the two steeply banked corners get a raised
    // outer edge. Anchored to CURATED TURN APEXES, not lap fractions: the
    // fractions these were authored at predate the 7a173519 start-line
    // rotation, and compensating them by `_sceneryShift` landed both bowls on
    // the wrong corners — 19° on Scheivlak and 18° on Hunserug, both fast
    // sweeps, while Hugenholtz (28 m left hairpin) and Luyendyk (the final
    // corner) ran dead flat. Turn indices re-resolve through any future remap.
    // Dromo's T3 section increases from 4.5° inside to 19° outside.
    // https://studiodromo.it/portfolio/zandvoort/
    // The circuit operator gives 18° for the final Arie Luyendyk corner.
    banked: true,
    bankZones: [
      { turn: 3,  insideAngleDeg: 4.5, angleDeg: 19, widthM: 140 },  // Hugenholtz banked LEFT hairpin
      { turn: 14, angleDeg: 18, widthM: 140 },  // Arie Luyendyk banked final RIGHT
      { turn: 1,  angleDeg: 4.0, widthM: 200 },  // Tarzan
      { turn: 8,  angleDeg: 3.0, widthM: 110 },  // T8 right after the Scheivlak descent (was turn 7 before the FIA renumber)
      { turn: 12, angleDeg: 3.5, widthM: 140 },  // T12 left of the T11-T12 chicane (was turn 11 before the FIA renumber)
    ],
    hwZones: [   // s0/s1 are CONTROL-INDEX fractions (def.js applyHwZones); "racing arc" = where the narrowed nodes really sit
      { s0: 0.7310, s1: 0.8081, hw: 6.0, ease: 0.012 },  // racing arc 0.726-0.756 infield esses
      { s0: 0.0142, s1: 0.0785, hw: 6.0, ease: 0.012 },  // racing arc 0.075-0.102 Tarzan (T1 apex 0.086)
      { s0: 0.1745, s1: 0.2287, hw: 6.1, ease: 0.012 },  // racing arc 0.195-0.212 Hugenholtz (T3 apex 0.2084)
    ],
    pal: { zenith: [0.28, 0.41, 0.60], horizon: [0.82, 0.78, 0.70], grass: [0.42, 0.50, 0.25], runoff: [0.60, 0.52, 0.34], fog: [0.74, 0.73, 0.70], fogDensity: 0.0024, sunDir: [0.5597170785495562, 0.6492718111174852, 0.5149397122655918], sun: [1, 0.94, 0.80], sunColor: [1, 0.9, 0.74] },
    // Relative heights from Norris's 2023/2024 qualifying laps, OpenF1 sessions
    // 9145 and 9578. Align horizontal distance at the 14 MultiViewer corner XYs.
    // T4 crests, T5 dips and the highest point follows T6. Where banking is
    // strongest (T3/T14), constrain an approach-to-exit interpolation to measured
    // car height minus the possible lane lifts, avoiding a second high-line crest.
    // Fit overlapping cosine knots to the two laps' mean, relative to the line.
    elevations: [
      0.19, -0.12, 0.13, -0.19, 0.57, 0.69, 0.47, 0.24, -0.47, 0.05, -0.46, 0.02, 1.51, -1.14, 0.33, 3.49,
      3.07, 1.26, -1.06, -0.48, -0.65, -0.05, 2.41, 3.7, 2.69, -0.73, -0.7, 0.87, 1.05, 0.51, -0.22, -0.5,
      -0.95, -0.43, -0.78, -0.76, -0.7, -0.48, -0.36, -0.27, -0.21, -0.03, 0.11, 0.14, 1.34, 0.38, -0.59, -0.8,
      -1.7, -1.1, -1.13, -1.3, -1.16, -1.39, -0.97, -0.58, -0.72, 1.2, 0.26, 1.64, 1.64, -0.29, 0.36, -0.26
    ].map((rise, j) => ({ s: j / 64, halfM: 131.75, rise })),

    // ── Per-circuit data (this def is its single home; the engine reads it off the built def) ──
    // turns: one apex per corner of the FIA 2026 event-map numbering (FIA
    // "2026 Dutch Grand Prix - Circuit Map, Pit Lane Drawing and Emergency
    // Exits Map", p.2), T1..T14 in order, each at its built curvature peak, as
    // RACING-LAP fractions (post startFrac/reverse), never fmap'd —
    // tools/track/rotate-markings.cjs re-seats turns when the start line moves.
    // T1 Tarzan R, T2 Gerlach R, T3 Hugenholtz L, T4 Hunserug crest R, T5 L,
    // T6 R, T7 Scheivlak R, T8 R, T9 R, T10 L hairpin, T11 R, T12 L,
    // T13 R, T14 Arie Luyendyk R. sectors: approximate splits, not FIA-sourced.
    sectors: [0.32, 0.68],
    turns: [0.0860, 0.1667, 0.2084, 0.2505, 0.2957, 0.3368, 0.3953, 0.4845, 0.5338, 0.5889, 0.7312, 0.7558, 0.8327, 0.9105],
    furniture: { tree: "fir",   fol: [0.40, 0.45, 0.29], lamp: "none", sparse: true },  // coastal dune scrub — thin + pale
    barrier: { tyre: [0.96, 0.42, 0.02] },   // orange belts on the corner tyre stacks (#15316)
    kit: { marshal: "cabin",     rail: "armco",       fence: "palisade",  tyre: "stack",   board: "banner",    gantry: "box",        camera: "scaffold",  hoarding: "banner" },
    standSet: ["orange", "alu", "scaffold"],  // Oranje army; two-thirds of capacity is trucked in
    // Real centreline: OSM trace (bacinger/f1-circuits, ODbL) — [x,z] metres,
    // recentred, one lap, open loop. tools/track/import-circuit-path.mjs regenerates it.
    path: { len: 4257, pts: [[367.6,35.7],[258.5,298.8],[217.1,395.4],[207.7,406.1],[195,412.1],[181.2,413.9],[168.3,411.2],[156.2,403],[147.8,392.6],[143.3,379.7],[143,365.4],[155,337.5],[189.6,253.5],[200.7,214.4],[205.2,173.6],[202.8,135.4],[206.4,119.8],[214.9,109.4],[231.9,95.6],[250.2,88.3],[300.7,68.7],[313.6,58.9],[317.2,44.5],[317.7,31.5],[312.4,18.2],[302.6,8.8],[290.4,3.8],[271.7,4.2],[179.2,33.7],[136.3,41.7],[99.2,42.9],[66.5,40.5],[35.5,35.2],[13.4,28.4],[-22.7,20.8],[-56.1,17.9],[-79.7,22.8],[-108.2,30.2],[-142.4,47.5],[-182.7,73.7],[-209.9,86.6],[-234.2,93.6],[-266.2,97.1],[-291.4,96.6],[-396.5,90.1],[-420.7,84.6],[-443.2,73.3],[-459.2,59.7],[-469.4,45.1],[-479.4,28.4],[-484.7,9.2],[-486.4,-11.1],[-484.5,-31],[-478.7,-51.2],[-466,-73.2],[-417.7,-139],[-399.9,-168.3],[-359.6,-255.3],[-340.2,-262],[-316.3,-264.8],[-293.4,-263.7],[-266.4,-259.2],[-238.4,-249.6],[-208.5,-235.3],[-178.8,-214.2],[-160.4,-193.8],[-157.1,-181.4],[-160,-168.3],[-171.4,-151.8],[-187.8,-141.4],[-211.7,-132.6],[-252.7,-126.1],[-292.2,-116.2],[-328.2,-102.5],[-348.1,-88.5],[-355.6,-71.7],[-356.7,-53.3],[-350.2,-35.1],[-333.6,-18.6],[-318.6,-13.3],[-241,-3.9],[-162.8,-4.1],[-79.7,-14.1],[-9.4,-31.8],[34.1,-45.5],[82,-63.2],[127.9,-82.7],[165.3,-104.8],[179,-110.7],[188.8,-108.8],[197.9,-96.1],[207.7,-77.7],[221.2,-69.3],[238.4,-68.7],[255.3,-76.6],[264.3,-88.7],[268.4,-101.7],[264.3,-128.1],[226.6,-347.5],[225.8,-362.2],[229.9,-377.2],[236.6,-389.9],[243.1,-398],[259,-408.7],[276.1,-412.6],[348.4,-413.9],[363.1,-413.1],[384.6,-409.7],[406.8,-402.5],[425.1,-394.2],[449.4,-375.1],[465.2,-354],[476,-335.8],[483.9,-311.4],[486.4,-289.9],[484.2,-254.9],[477.5,-230],[373.2,22.6]] },
  }
  );
})();
