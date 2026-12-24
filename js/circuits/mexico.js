/* Apex 26 — MEXICO CITY circuit definition (data only). */
(function () {
  "use strict";
  (window.TrackDefs = window.TrackDefs || []).push(
  {
    id: "mexico",
    revision: 3,
    reverse: false, // real-world CW/CCW direction
    // Start/finish line. Snapped to the real one: coord 1.6 m off centreline; = trace vertex 0.
    // 0.6350 also measures straight (mean |k| 0.00211 over 120 m) but
    // is the wrong PART of the lap. See docs/tracks/START-LINES.md.
    startFrac: 0.0000,
    // No sceneryStartFrac: the dressing is authored against startFrac 0 (pit
    // garages 0.005-0.05, S/F gantry 0.00, Peraltada terrace 0.892-0.952). The
    // preserved 0.635 origin (shift 0.724) had put the paddock and gantry on the
    // straight before Foro Sol and the stadium bowl on the T4-T6 hairpins.
    // docs/notes/DEFECT-LEDGER.md "mexico — FIXED".
    name: "MEXICO CITY",
    gp: "Mexico City GP",   // the official event name; the announcer reads this aloud, so a change re-bakes the voice packs (tests/unit/voice-pack.test.mjs)
    country: "Mexico",
    night: false,
    theme: "modern",
    lengthKm: 4.3,
    // Scenery kerbs past the painted band ([s0, s1, side, lo?, hi?], in js/circuits/scenery/mexico.js's
    // frame, lo..hi m past the road edge): physics reads them as kerb, not grass (#7643, #7703).
    // Keep the two in step; tools/track/kerb-inventory.cjs and tests/unit/kerb-strip-surface.test.mjs
    // fail on a drawn kerb with no span here.
    // kerb(s, side, len): red 0.5 m at 2, white 2.6 m at 3.6 → hw+1.75..4.9, len m long.
    // K() seats a box on its rounded node and the mask rounds again, so a span is the box ± one 4 m node.
    kerbStrips: [[0.257, 1, 9], [0.266, -1, 8], [0.20, -1, 7], [0.205, 1, 7], [0.42, 1, 10],
      [0.76, -1, 8], [0.80, 1, 8], [0.2776, -1, 8], [0.2891, 1, 8], [0.4531, -1, 8],
      [0.5066, 1, 8], [0.5836, -1, 8], [0.6721, 1, 8], [0.9346, 1, 8]]
      .map(([s, side, len]) => [s - (len / 2 + 4) / 4287, s + (len / 2 + 4) / 4287, side, 1.75, 4.9]),
    tyreSeverity: 1.08,  // Altitude rear-limited wear; moderate-high calendar band (Pirelli Mexico previews)
    baseHW: 8,
    sceneryCoordinates: "racing",
    terrainOuter: 120,
    // The main stand (boundedStand 0.972-0.026, left, 16/34 m) is this circuit's
    // own pit-straight stand; the engine's generic 7-box stand (left, 14 m)
    // would stand inside it.
    ownPitStraight: true,
    dressingExclusions: [
      // The generic city pass is off for the whole lap, as contiguous windows
      // (terrain-over-road.spec.js pins the first two verbatim). Park first:
      // 0.02-0.30 (Magdalena Mixiuhca park, T1 -> Esses) stood 20-50 m towers
      // 25-30 m off both edges (measured 44 props h > 20 within 60 m);
      // 0.48-0.94 is the park's sports-facility side (27 towers 20-45 m tall
      // 23-32 m off the road). The windows below close the gaps that were left:
      // the pit straight 0.94-0.02 and T3 -> Horquilla 0.30-0.48 put brick towers
      // 15-30 m off the road, with neon bands from cityStyle at night on a daytime
      // circuit. The skyline is the scenery file's own: far ring, backdrop,
      // cityFront facades and three towers.
      { kind: "city", s0: 0.02, s1: 0.30 },
      { kind: "city", s0: 0.48, s1: 0.94 },
      { kind: "city", s0: 0.30, s1: 0.48 },
      { kind: "city", s0: 0.94, s1: 1.0 },
      { kind: "city", s0: 0.0, s1: 0.02 },
      { kinds: ["foliage", "lighting"], s0: 0.70, s1: 0.89 },
    ],
    pal: { zenith: [0.56, 0.72, 0.92], horizon: [0.68, 0.72, 0.78], grass: [0.34, 0.52, 0.26], runoff: [0.52, 0.38, 0.24], fog: [0.70, 0.74, 0.80], fogDensity: 0.0022, sunDir: [0.24111167647565865, 0.8639835073711102, 0.44203807353870755], sun: [1, 0.98, 0.88], sunColor: [1, 0.96, 0.86] },
    // Racing-lap arc fractions, like the elevations below (no sceneryStartFrac
    // shift); the banks land on the curated apexes above. MEASURED via
    // Tracks.bankAngle: max 5.99 deg at 0.693 (T11), 3.5 deg at 0.892-0.930
    // (T16), none after 0.93. docs/tracks/mexico.md still says 6 deg at ~0.97.
    bankZones: [
      { frac: 0.9102, angleDeg: 3.5, widthM: 200 },   // T16 (was 0.1866 + shift 0.7236)
      { frac: 0.5044, angleDeg: 3.0, widthM: 80 },    // T6
      { frac: 0.6070, angleDeg: 3.0, widthM: 90 },    // T8
      { turn: 9, angleDeg: 3.0, widthM: 100 },        // T9 (was frac 0.6275, which built on T8 at 0.6073)
      { frac: 0.6928, angleDeg: 6.0, widthM: 120 },   // T11
      { frac: 0.7311, angleDeg: 5.0, widthM: 140 },   // T11-T12 link
    ],
    // Smooth centerline fit to Sainz's 2024 qualifying lap 20, checked against
    // Verstappen's lap 17. Heights are relative metres. Both laps span 2.8 m.
    // https://api.openf1.org/v1/location?session_key=9621&driver_number=55&date%3E2024-10-26T22:03:53.895&date%3C2024-10-26T22:05:09.841
    elevations: [
      0.08, -0.69, -0.03, -0.56, -0.31, -0.40, -0.45, -0.54,
      -0.43, -0.65, -0.41, -0.82, -0.32, -0.63, -0.40, -0.21,
      -0.52, 0.10, -0.08, 0.92, 0.72, 0.47, 0.09, -0.55,
      0.13, -0.61, -0.18, -0.52, -0.20, -0.47, -0.21, -0.47,
      -0.29, -0.29, -1.03, 0.48, -1.21, -0.09, -0.99, -0.51,
    ].map((rise, i) => ({ s: i / 40, halfM: 214.34, rise })),

    // ── Per-circuit data (this def is its single home; the engine reads it off the built def) ──
    // sectors/turns: sector splits + turn apexes as RACING-LAP
    // fractions (post startFrac/reverse), never fmap'd — tools/track/rotate-markings.cjs
    // re-seats turns when the start line moves.
    sectors: [0.4216, 0.7701],   // FIA 2026 event-map lines on the built lap (#14782)
    // FIA 2026 numbering (live-timing corner markers, circuits/65/2026, + FIA
    // 2026 MEX circuit map, 17 turns): Foro Sol = T12-T16 (T15 the left flick
    // at the 0.8909 peak, R~106 m), Peraltada = T17 (one apex, peak 0.9356;
    // its 0.9487 tail peak is the same corner, not a numbered turn).
    turns: [0.2571, 0.2776, 0.2891, 0.4531, 0.4701, 0.5066, 0.5836, 0.6076, 0.6276, 0.6721, 0.6926, 0.8261, 0.8681, 0.8821, 0.8909, 0.9101, 0.9356],
    barrier: { a: [0.05, 0.55, 0.26], b: [0.95, 0.95, 0.96], c: [0.90, 0.12, 0.14], night: [0.09, 0.20, 0.11], tyre: [0.05, 0.55, 0.26] },  // flag green/white/red
    furniture: { tree: "broad", fol: [0.32, 0.44, 0.18], lamp: "post",  lc: [1.0, 0.86, 0.55] },
    kit: { marshal: "hut",       rail: "armco",       fence: "chainlink",  tyre: "tecpro",  board: "led",       gantry: "portal",     camera: "scaffold",  hoarding: "led" },
    standSet: ["navy", "concrete", "steel"],  // Foro Sol blue buckets
    // cityStyle: neon / dayPal name TrackSceneryData.NC / .DC colours
    // "slab" holds the slot "cross" had (same hash picks for every other kind):
    // neonTower's cross emits two full-height slabs sharing top AND underside
    // planes (ground-audit flatCoplanar) — an engine defect in
    // js/track/scenery/city.js (kind === "cross").
    cityStyle: { neon: ["pink", "green", "orange", "gold", "cyan"], bias: 0.34, fh: [12, 34], bh: [28, 64],
                 kinds: ["setback", "slab", "podium", "cylinder", "tiered", "chevron", "slab", "ziggurat", "drum"], neonKinds: ["clad", "screen"], tone: { n: [0.16, 0.15, 0.16], d: [0.58, 0.56, 0.53] },
                 dayPal: ["terra", "ochre", "cream", "coral", "sand", "brick", "tan"] },
    // Real centreline: OSM trace (bacinger/f1-circuits, ODbL) — [x,z] metres,
    // recentred, one lap, open loop. tools/track/import-circuit-path.mjs regenerates it.
    path: { len: 4307, pts: [[485.1,390.6],[126.7,340.8],[10.5,325.6],[-111.9,314.6],[-170.9,307.2],[-323.2,285.7],[-588.5,246.3],[-643.2,235.3],[-652.6,231.6],[-657.5,227.4],[-660,220.6],[-660.6,214.4],[-650.7,148.7],[-651.9,142.9],[-655.1,137.7],[-683,122.5],[-691.1,118.3],[-695.4,111.5],[-695.4,105.2],[-689.8,64.2],[-681.1,27.5],[-667.5,-8.2],[-651.9,-40.2],[-530.1,-246.9],[-384.1,-476.3],[-374.7,-492],[-373.5,-501.4],[-375.4,-509.3],[-379.8,-515.1],[-423.2,-541.8],[-427,-546.3],[-428.2,-552.8],[-425.1,-558.6],[-417.7,-565.4],[-336.2,-626.9],[-328.1,-630.5],[-321.3,-631.6],[-315.1,-629.4],[-300.2,-620],[-297.7,-611.8],[-297.7,-601.2],[-334.9,-310.4],[-334.4,-301.5],[-330.6,-293.1],[-325.1,-286.2],[-316.4,-280],[-272.9,-253.2],[-257.3,-239],[-248,-229.6],[-238.7,-211.8],[-228.7,-185.5],[-218.8,-169.8],[-207.6,-158.8],[-195.2,-150.9],[-178.4,-143.5],[-44.1,-123],[-29.2,-118.4],[-19.9,-110.5],[-15.5,-105.2],[-11.9,-97.9],[5.6,-43.9],[11.1,-33.3],[19.8,-23.4],[41.6,-10.3],[141,43.3],[169.7,55.3],[211.3,65.3],[544.4,113.6],[549.5,115.6],[554.9,120.4],[558.1,127.2],[558.7,136.1],[564.3,221.7],[571.1,280.9],[573.6,287.7],[578.5,292.5],[585.4,295.6],[594.1,294.6],[603.4,286.2],[615.3,268.4],[622.1,263.1],[630.2,260],[639.4,260.5],[650,265.2],[662.4,271],[674.3,274.7],[730.8,280.9],[740.1,284.1],[744.5,287.7],[748.2,294.6],[748.8,301.4],[745.2,317.7],[737.1,339.2],[726.5,357.1],[710.9,378.6],[692.9,393.3],[669.9,404.8],[648.8,410.5],[628.3,411.1],[598.5,407.4]] },
  }
  );
})();
