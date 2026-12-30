/* Apex 26 — AUTÓDROMO OSCAR Y JUAN GÁLVEZ (BUENOS AIRES) definition (data only).
   Retired circuit (`classic: true`): last Argentine GP 1998.
   Geometry from the OSM trace in `path` below. */
(function () {
  "use strict";
  (window.TrackDefs = window.TrackDefs || []).push(
  {
    id: "buenos_aires",
    revision: 2,
    classic: true,
    // Upstream ar-1952 already runs clockwise, matching the racing direction.
    reverse: false,
    startFrac: 0.0,
    name: "BUENOS AIRES",
    gp: "Argentine GP",
    country: "Argentina",
    night: false,
    theme: "green",
    lengthKm: 4.3,
    // The 1995-98 Argentine GPs ran 72 laps of 4.259 km (grandprix.com 1998
    // race report, https://www.grandprix.com/gpe/rr617.html); 4.3 derived 71.
    gpLaps: 72,
    tyreSeverity: 0.98,  // Historic permanent; near-neutral proxy
    baseHW: 7.5,
    sceneryCoordinates: "racing",
    terrainOuter: 115,
    dressingExclusions: [
      { kinds: ["foliage"], s0: 0.92, s1: 0.10 },
      { kind: "foliage", s0: 0.38, s1: 0.48 },
    ],
    pal: {
      zenith:        [0.26, 0.46, 0.74],
      horizon:       [0.80, 0.80, 0.74],
      sun:           [1.0,  0.96, 0.82],
      sunColor:      [1.0,  0.95, 0.80],
      ambientSky:    [0.52, 0.55, 0.60],
      ambientGround: [0.28, 0.29, 0.22],
      fogColor:      [0.78, 0.78, 0.74],
      grass:         [0.24, 0.46, 0.21],
      sunDir:        [0.40, 0.72, 0.30],
    },
    // Buenos Aires municipal metre contours cross the 6-S route at 16 stations.
    // Two shallow valleys lead to the first right-hander and the infield bend.
    elevations: [
      { s: 0.0894, halfM: 461, rise: -3.41 },
      { s: 0.3580, halfM: 651, rise: -4.30 },
    ],
    hwZones: [
      { s0: 0.185, s1: 0.230, hw: 6.3, ease: 0.012 },
      { s0: 0.500, s1: 0.545, hw: 6.2, ease: 0.012 },
      { s0: 0.830, s1: 0.875, hw: 6.4, ease: 0.012 },
    ],
    bankZones: [
      { turn: 6, angleDeg: 5.0, widthM: 240 },  // re-seated frac 0.38 (was 114 m off any apex)
      { turn: 1, angleDeg: 3.0, widthM: 110 },  // re-seated frac 0.07 (was 81 m off any apex)
    ],

    // ── Per-circuit data (this def is its single home; the engine reads it off the built def) ──
    // sectors/turns: sector splits + turn apexes as RACING-LAP
    // fractions (post startFrac/reverse), never fmap'd — tools/track/rotate-markings.cjs
    // re-seats turns when the start line moves.
    // turns: the N strongest curvature peaks of THIS centreline in lap order, N = the
    // researched real turn count. No researched sectors — consumers fall back to thirds.
    sectors: [0.378, 0.686],  // ~1/3 and ~2/3, each snapped to the nearest straight (2026-10-04) — not FIA-published splits
    turns: [0.0890, 0.1030, 0.1945, 0.2050, 0.2610, 0.3530, 0.5545, 0.5640, 0.5985, 0.6195, 0.6580, 0.7450, 0.7585, 0.7790, 0.8600, 0.8675, 0.8810, 0.8885],
    // Single roadside trees complement the two hand-planted avenues without overlapping crowns.
    furniture: { tree: "plane", sparse: true, fol: [0.30, 0.50, 0.24], lamp: "globe", lc: [1.0, 0.90, 0.68] },  // plátano avenues, city-park globes
    barrier: { a: [0.44, 0.68, 0.86], b: [0.94, 0.93, 0.90], c: [0.10, 0.28, 0.52], night: [0.18, 0.18, 0.22], tyre: [0.44, 0.68, 0.86] },   // tyre: the strap on the generic corner stacks (#15315)
    kit: { marshal: "cabin",     rail: "cable",       fence: "palisade",  tyre: "stack",   board: "arched",    gantry: "box",        camera: "lattice",   hoarding: "panel" },
    standSet: ["concrete", "scaffold", "pastel"],  // 1950s mass concrete + temporary tube
    // Real centreline: OSM trace (bacinger/f1-circuits, ODbL) — [x,z] metres,
    // recentred, one lap, open loop. tools/track/import-circuit-path.mjs regenerates it.
    // Autódromo Oscar y Juan Gálvez — Buenos Aires. Upstream ar-1952, stated 4322 m, projected 4299 m, trace winding CCW.
    path: { len: 4299, pts: [[56,80.5],[-97.4,309.2],[-140.4,364.9],[-155.8,373.4],[-176.6,370.4],[-195.3,355.6],[-208.6,334.3],[-212.2,316.4],[-212.4,219.3],[-207.3,199.3],[-191.1,175.3],[-59.3,36.1],[-54.1,20.6],[-52.5,9.5],[-56,-2.7],[-63,-13.7],[-79.1,-23.4],[-91.8,-26],[-106.2,-23.9],[-278.3,65.7],[-290,81.3],[-295.4,93.5],[-299.6,115.8],[-296.6,141],[-282.1,171.7],[-277.4,190.9],[-275.3,207.2],[-283.7,289.5],[-292.4,312.6],[-313.2,334.8],[-339.6,344.8],[-367.3,344.4],[-391.7,334],[-411.5,315.9],[-423,286.4],[-422.1,269.5],[-374.6,-163.9],[-363.7,-192.8],[-346.3,-222.1],[-327.6,-243.1],[-301.4,-263.7],[-263.5,-282.1],[-70,-310],[-49.7,-306],[-39.4,-298.3],[-32.2,-282.6],[-35.7,-263.7],[-45.3,-251],[-60.7,-245],[-130.3,-236.3],[-142.9,-229.1],[-159.1,-212.3],[-172.4,-203.5],[-190.4,-200.8],[-238.6,-196.9],[-256,-187.9],[-267.8,-172.5],[-274.6,-155.4],[-279.5,-74.6],[-275,-57.7],[-265.7,-45.3],[-253.8,-37.2],[-238.6,-34.2],[-222.6,-34.2],[59.9,-184.1],[67.6,-195.1],[70.2,-209.1],[64.1,-219.6],[52.4,-231.1],[34.6,-242.8],[28.9,-254.5],[36.1,-271.8],[71,-311.8],[86.6,-326.3],[110.4,-334.8],[394.4,-373.4],[409.2,-371.6],[419.7,-358.3],[423,-339.1],[416.9,-322.4],[405.4,-311.4],[380.2,-296.4],[367.1,-295.9],[353.3,-306.1],[342.4,-307.8],[327.3,-303.6],[312.9,-293.7],[295.3,-275],[249.3,-212.1]] },
  }
  );
})();
