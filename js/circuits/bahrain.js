/* Apex 26 — BAHRAIN circuit definition (data only). */
(function () {
  "use strict";
  (window.TrackDefs = window.TrackDefs || []).push(
  {
    id: "bahrain",
    revision: 4,
    // The pit complex (TrackPit) sits on the start straight, on its RIGHT (east):
    // OSM pit-lane way 187123422 measures 9.5-11.8 m right of the built
    // centreline, the main grandstand (way 187123419) 39 m left.
    pit: { side: 1 },
    // The scenery's two main tribunas are the pit-straight stands on -1; the
    // engine's generic 7-box stand stood in front and hid their seats (#15311).
    ownPitStraight: true,
    reverse: false,  // driving direction flipped (manual override of the GPS-trace auto-audit)
    // Start/finish on the real pit straight (docs/tracks/START-LINES.md, bahrain):
    // the start coordinate 26.0325N 50.5106E snaps 3.8 m off the trace's own
    // vertex 0 (runner-up branch 186 m), the OSM pit-lane way runs alongside
    // the same straight, and the first apex after it is the T1 RIGHT hairpin.
    // 0.2250 put the line on a 370 m diagonal whose first apex was a LEFT.
    startFrac: 0.0000,
    // The scenery (js/circuits/scenery/bahrain.js), dressingExclusions,
    // elevations and fractional bankZones keep their authored 0.2250 frame.
    sceneryStartFrac: 0.2250,
    name: "BAHRAIN",
    gp: "Bahrain GP",
    country: "Bahrain",
    night: true,
    theme: "desert",
    sceneryTheme: "desert",
    lengthKm: 5.4,
    tyreSeverity: 1.55,  // Sakhir 'most abrasive of the championship' (Pirelli Isola) — between Miami 1.22 and Austria 1.97
    sunAzimBias: -0.36,   // art-directed day-sun yaw offset (rad, atmosphere.js) — not a solar computation
    baseHW: 7,
    sceneryCoordinates: "racing",
    dressingExclusions: [
      { kinds: ["foliage", "lighting"], s0: 0, s1: 1 },
    ],
    // Sakhir's infield and verges are compacted sand and gravel, not lawn: on
    // MAT.GRASS the brown pal.grass still rendered as green turf (survey
    // bc-cb8a7eff). SAND carries pal.grass (now a sand tan) onto the verge
    // columns and the terrain beyond them; the far ground plane reads it too.
    terrainMat: "SAND",
    pal: { horizon: [0.20, 0.10, 0.05], zenith: [0.06, 0.05, 0.16], sunColor: [0.80, 0.62, 0.40], ambientSky: [0.30, 0.22, 0.16], ambientGround: [0.28, 0.18, 0.10], fogColor: [0.16, 0.10, 0.06], fogDensity: 0.0028, sunDir: [0.5, 0.14, 0.4], runoff: [0.24, 0.23, 0.22], grass: [0.44, 0.37, 0.26] },
    // F1 lists 16.9 m of relief and a ~15 m climb from the main straight to T4.
    // OpenF1 Bahrain qualifying 9468, Verstappen lap 16, 48 periodic height knots.
    // The scenery origin shifts source stations forward 0.035949 lap on this trace.
    elevations: [-0.03, -0.03, -0.06, 0, 0.25, 1.3, 1.73, 0.41, 1.54, 4.14, 5.02, 5.8,
      7.04, 8.41, 8.09, 6.93, 6.53, 5.95, 3.74, 0.37, -0.44, 1.87, 3.46, 2.02,
      0.46, 0.86, 1.1, 0.88, 0.97, 0.98, 0.78, 1.23, 2.88, 5.06, 6.95, 7.98,
      7.81, 6.32, 5.55, 6.17, 5.12, 2.69, 2.15, 2.84, 1.84, 0.24, -0.13, -0.04]
      .map((rise, i) => ({ s: (i / 48 + 1 - 0.035949) % 1, halfM: 224.46, rise })),
    bankZones: [
      { turn: 1, angleDeg: 3.0, widthM: 120 },
      { turn: 4, angleDeg: 3.0, widthM: 100 },
      { turn: 6, angleDeg: 4.0, widthM: 360 },   // T5-T7 sweep: one taper across the three apexes
      { frac: 0.4064, angleDeg: 3.5, widthM: 190 },   // T12, outside-high: + _sceneryShift builds 12 m past its apex (#10483)
      // F1 describes this left-hander as off-camber. Keep the authored
      // nominal magnitude, anchored to the numbered turn with adverse roll.
      { turn: 10, angleDeg: -3.0, widthM: 130 },
      { turn: 15, angleDeg: 3.0, widthM: 100 },
    ],

    // ── Per-circuit data (this def is its single home; the engine reads it off the built def) ──
    // sectors/turns: sector splits + turn apexes as RACING-LAP
    // fractions (post startFrac/reverse), never fmap'd — tools/track/rotate-markings.cjs
    // re-seats turns when the start line moves.
    sectors: [0.28, 0.62],
    // GP layout, F1 2025 map: https://www.formula1.com/en/racing/2025/bahrain
    // Matched to this built trace (2026-10-19), not a scale-normalised length
    // survey. T5/6/7 are the L/R/L esses, T8 the next right hairpin, T9/10
    // the two lefts before the back straight; T14/15 are BOTH final rights.
    // Racing arc fractions: do not apply _sceneryShift to these markings.
    // The T9 and T15 curvature peaks lie within 16 m of the foundation world
    // anchors (tests/specs/foundation/bahrain.js officialTurns, ≤25 m).
    // T6 and T7 retain the world anchors: snapping them to |k| peaks moved
    // them 28–32 m off the pins (#6121 CI). Corner-frames still lists them.
    turns: [0.1038, 0.1213, 0.1413, 0.2503, 0.2992, 0.3244, 0.3474, 0.3875, 0.4573, 0.4744, 0.6073, 0.6652, 0.7313, 0.8783, 0.8938],
    // Sakhir: sparse desert — cool-white lamps, thin palm line (not oasis green)
    furniture: { tree: "palm",  fol: [0.30, 0.40, 0.18], lamp: "arm",   lc: [0.88, 0.94, 1.0], sparse: true },
    barrier: { a: [0.78, 0.10, 0.16], b: [0.94, 0.93, 0.90], c: [0.80, 0.62, 0.26], night: [0.18, 0.18, 0.22], tyre: [0.78, 0.10, 0.16] },   // tyre: the strap on the generic corner stacks (#15315)
    kit: { marshal: "container", rail: "wArmco",      fence: "panelled",  tyre: "stack",   board: "monopole",  gantry: "portal",     camera: "monopole",  hoarding: "panel" },
    standSet: ["sandstone", "steel", "alu"],
    // Real centreline: OSM trace (bacinger/f1-circuits, ODbL) — [x,z] metres,
    // recentred, one lap, open loop. tools/track/import-circuit-path.mjs regenerates it.
    // +6 chord control points (2026-10 TE-1): short-spaced points 20-90 m either side of the tight hairpins so the
    // uniform Catmull-Rom stops overshooting (node radius korea 2.2 m / buddh 4.8 m / bahrain 5.2 m before; tools/track/verify-track.cjs).
    path: { len: 5419, pts: [[379.4,31.2],[370,368],[364.3,508.7],[362.3,558.6],[361.1,588.6],[356.9,598.5],[348.1,600.1],[338.6,597.5],[331.5,592.3],[313.9,574.5],[285.9,546.2],[273.5,541.5],[259.9,542.5],[180.6,568.2],[161.6,570.3],[144.4,569.2],[-375.9,468.6],[-393.8,463.4],[-403.3,453.5],[-405.6,440.8],[-403.8,428.8],[-397.9,415.2],[-386.7,401.6],[-373.6,390.6],[-355.8,376.9],[-293.1,330.3],[-242.7,278],[-230.3,265.9],[-220.3,248.7],[-197.8,197.8],[-190.1,186.8],[-178.2,179],[-166.4,172.6],[-147.5,170.5],[-90.6,180],[-75.2,179.4],[-59.3,176.3],[-46.2,169.5],[-30.3,154.9],[85.3,8.7],[96.5,-1.3],[112.5,-3.8],[122.5,3.9],[126.1,19.7],[125.5,43.7],[97.7,209.3],[81.7,313],[79.3,333.5],[82.3,352.3],[86.4,366.5],[94.7,380.6],[123.2,405.2],[142.1,421.5],[148.6,424.6],[155.7,422.6],[159.8,415.2],[163.8,385.5],[169.1,345.8],[177,287.3],[181.7,202],[190,48.5],[195.9,-111.9],[201.9,-258],[199.5,-282],[190,-296.2],[175.2,-304],[154.5,-308.2],[133.2,-306.7],[106.6,-301.4],[79.3,-288.3],[56.3,-272.1],[33.8,-249.1],[20.1,-226.5],[-5.4,-160.5],[-19.6,-132.7],[-33.2,-116.5],[-51,-101.9],[-72.3,-88.7],[-101.9,-81.4],[-134.4,-80.8],[-157.5,-86.2],[-188.3,-100.9],[-269.4,-141.1],[-286,-153.2],[-300.2,-167.3],[-307.3,-180.4],[-316.1,-195.1],[-316.1,-208.2],[-309,-221.8],[-294.8,-235.4],[-275.3,-250.1],[339.2,-593.7],[350.4,-599.5],[368.2,-600.1],[375.9,-592.7],[403.2,-535],[405.6,-512],[405,-468.6],[397.3,-230.2]] },
  }
  );
})();
