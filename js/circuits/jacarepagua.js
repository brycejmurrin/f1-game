/* Apex 26 — AUTÓDROMO INTERNACIONAL NELSON PIQUET (JACAREPAGUÁ) definition (data only). Retired circuit (`classic: true`): last Brazilian GP 1989; the circuit its… */
(function () {
  "use strict";
  (window.TrackDefs = window.TrackDefs || []).push(
  {
    id: "jacarepagua",
    classic: true,
    // JAC-M2: the projected [x,z] trace winds CW because +z is south. In
    // east/north map coordinates that is the historic anticlockwise GP lap,
    // so reverse:false is intentional (the same projection mirror documented
    // by f1-track-accuracy.spec.js).
    reverse: false,
    startFrac: 0.0,
    name: "JACAREPAGUA",
    gp: "Brazilian GP",
    country: "Brazil",
    night: false,
    theme: "modern",
    // The trace builds 4.913 km. By length it is the 1996-2005 MODIFIED Grand
    // Prix circuit (4.933 km, 13 turns), not the 1978-95 original (5.031 km,
    // 11 turns) the upstream "stated" length names (#7920; the site is demolished,
    // so no current survey can settle it). lengthKm states the layout driven.
    lengthKm: 4.933,
    tyreSeverity: 1.12,  // Historic Rio abrasive permanent band
    baseHW: 7.5,
    sceneryCoordinates: "racing",
    terrainOuter: 120,
    dressingExclusions: [
      // JAC-M3: shared foliage is tall by construction. Keep it off this
      // exposed restinga plain; the scenery callback authors low scrub around
      // the lap and the only tall planting, coconut palms, on the lagoon shore.
      { kind: "foliage", s0: 0, s1: 1 },
      // Wave 6: exclude city — modern pack shared planes with place/GA (flatCoplanar 22→0); Pedra Branca + morro housing already read as Rio.
      { kind: "city", s0: 0, s1: 1 },
    ],
    pal: {
      zenith:        [0.24, 0.48, 0.80],
      horizon:       [0.86, 0.86, 0.82],
      sun:           [1.0,  0.97, 0.88],
      sunColor:      [1.0,  0.96, 0.86],
      ambientSky:    [0.56, 0.58, 0.62],
      ambientGround: [0.32, 0.30, 0.22],
      fogColor:      [0.84, 0.85, 0.84],
      fogDensity:    0.0034,
      grass:         [0.24, 0.44, 0.20],
      runoff:        [0.72, 0.68, 0.54],   // pale coastal sand
      sunDir:        [0.24, 0.86, 0.20],
    },
    elevations: [
      { s: 0.28, halfM: 380, rise: 2.0 },
      { s: 0.70, halfM: 360, rise: -1.8 },
    ],
    hwZones: [
      { s0: 0.180, s1: 0.225, hw: 6.3, ease: 0.012 },
      { s0: 0.600, s1: 0.645, hw: 6.2, ease: 0.012 },
      { s0: 0.860, s1: 0.905, hw: 6.4, ease: 0.012 },
    ],
    bankZones: [
      { turn: 2, angleDeg: 3.5, widthM: 120 },   // left after the long first right
      { turn: 6, angleDeg: 4.5, widthM: 200 },   // long lagoon-side sweep; apex frac 0.3460 (peak 0.345 is 4.9 m away; 0.47 was the old centre, 609 m off)
    ],

    // ── Per-circuit data (this def is its single home; the engine reads it off the built def) ──
    // sectors/turns: sector splits + turn apexes as RACING-LAP
    // fractions (post startFrac/reverse), never fmap'd — tools/track/rotate-markings.cjs
    // re-seats turns when the start line moves.
    // turns: one apex per built corner of THIS centreline in lap order (12 arcs, #14784).
    // Published counts (11 or 13) name no corner of this demolished layout.
    // No researched sectors — consumers fall back to thirds.
    sectors: [0.394, 0.679],  // ~1/3 and ~2/3, each snapped to the nearest straight (2026-10-04) — not FIA-published splits
    turns: [0.0611, 0.1435, 0.1906, 0.2775, 0.3200, 0.3460, 0.5757, 0.6588, 0.7109, 0.7660, 0.8420, 0.9105],
    furniture: { tree: "palm",  fol: [0.18, 0.44, 0.20], lamp: "post",  lc: [1.0, 0.88, 0.62] },  // Rio coconut palm over restinga
    barrier: { a: [0.10, 0.44, 0.24], b: [0.94, 0.80, 0.18], c: [0.10, 0.22, 0.52], night: [0.18, 0.18, 0.22], tyre: [0.10, 0.44, 0.24] },   // tyre: the strap on the generic corner stacks (#15315)
    kit: { marshal: "cabin",     rail: "cable",       fence: "mesh",      tyre: "stack",   board: "panel",     gantry: "box",        camera: "lattice",   hoarding: "banner" },
    standSet: ["concrete", "alu", "sandstone"],  // sun-bleached coastal concrete
    // Rio: saturated render over the Barra flats, nothing corporate anywhere.
    // cityStyle: neon / dayPal name TrackSceneryData.NC / .DC colours
    cityStyle: { neon: ["green", "gold", "cyan", "white"], bias: 0.16, fh: [8, 20], bh: [14, 34],
                 kinds: ["setback", "slab", "podium", "hall", "chevron", "tiered"], neonKinds: [], tone: { n: [0.18, 0.19, 0.17], d: [0.78, 0.74, 0.64] },
                 dayPal: ["cream", "white", "paleblue", "peach", "steel", "aqua", "coral"] },
    // Real centreline: OSM trace (bacinger/f1-circuits, ODbL) — [x,z] metres,
    // recentred, one lap, open loop. tools/track/import-circuit-path.mjs regenerates it.
    // Autódromo Internacional Nelson Piquet — Jacarepaguá. Upstream br-1977, stated 5031 m, projected 4967 m, trace winding CW.
    path: { len: 4967, pts: [[66.2,257.5],[-171.3,255.9],[-203.9,252],[-228.7,240.2],[-250.8,216.2],[-263.9,193.6],[-270.4,167.6],[-270.4,138.4],[-264.8,110.2],[-246.9,87.6],[-229.1,68.9],[-204.7,59.7],[-191.7,58.4],[-60.8,61.9],[-38.2,53.5],[-24.8,40.4],[-14.7,25.7],[-10.4,7],[-10,-150.4],[-16,-169.4],[-25.6,-183.3],[-37.8,-195.4],[-59.1,-206.8],[-78.2,-211.1],[-100.8,-212.5],[-117.4,-211.1],[-144.4,-196.3],[-294.3,-91.6],[-355.4,-29.1],[-368.9,-15.2],[-371.1,-3.8],[-370.6,168.1],[-378.4,186],[-400.6,197.2],[-429.3,200.3],[-463.2,186.3],[-485.4,178.4],[-508.9,176.7],[-527.6,191.5],[-541.1,218.5],[-540.2,245.8],[-525.4,269.3],[-504.5,286.3],[-486.3,293.7],[-314.1,329.8],[158.5,338.5],[456.7,329.8],[485,319.8],[508.5,304.1],[525,282.8],[534.6,258.4],[541.1,233.7],[540.7,212.8],[538.5,188.4],[534.6,166.7],[524.2,146.7],[509.8,126.3],[491.6,108.9],[470.3,94.6],[438.5,84.5],[397.6,75],[365.9,65.8],[355.5,55.2],[343.3,36],[341.3,19.2],[344,-2.1],[371,-148.7],[372.2,-163.8],[371.8,-183],[367.9,-197.3],[360.5,-213.8],[351.4,-227.7],[340,-236.8],[215.5,-332.5],[200.7,-338],[184.6,-338.5],[165.5,-333.7],[149.4,-323.3],[133.7,-303.7],[129,-286.8],[123.8,47.4],[130.2,63.4],[141.6,74.3],[158.9,83.9],[433.5,149.4],[449.2,162.9],[458.7,181.2],[462.7,200.3],[456.1,221.6],[447,238.2],[430.9,251.2],[407,258.5]] },
  }
  );
})();
