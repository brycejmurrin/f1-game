/* Apex 26 — JEDDAH circuit definition (data only). */
(function () {
  "use strict";
  (window.TrackDefs = window.TrackDefs || []).push(
  {
    id: "jeddah",
    revision: 2,
    reverse: false, // real-world CW/CCW direction
    // Start/finish on the pit straight AFTER the T27 hairpin, ~250 m before the
    // T1 apex (#5507; evidence docs/tracks/START-LINES.md §jeddah). The line needs
    // a control point, so path.pts[1] is one added ON the pts[0]-pts[2] chord
    // (re-add it, and re-derive both fracs, if the trace is ever re-imported).
    // 0.9160 (2026-10-18) was 288 m BEFORE T27: its "first left" was T27, not T1.
    // Still on the OLD authoring origin (index 146 of 152; the engine adds
    // _sceneryShift ~0.8676): bankZones { frac } rows, elevations[].s,
    // dressingExclusions s0/s1 and every bare frac in scenery/jeddah.js. On the
    // RACING (start-line) origin: sectors, turns and bankZones { turn } rows.
    startFrac: 0.00658,
    sceneryStartFrac: 0.9605,
    name: "JEDDAH",
    gp: "Saudi Arabian GP",
    country: "Saudi Arabia",
    night: true,
    theme: "street_night",
    street: true,
    // The pit complex (TrackPit): the STREET one on the left (-1), where
    // OSM way 1121870473 runs the real lane. bays: false is kept from the old
    // 190 m window (tests pin the bay-less row): the boxes are painted and the
    // kit building in scenery/jeddah.js stands behind the garage line.
    pit: { side: -1, bays: false },
    barrierGap: 3.4,
    terrainOuter: 28,
    sceneryCoordinates: "racing",
    dressingExclusions: [
      { kind: "city", s0: 0.05, s1: 0.66, side: 1 },
      // Inland (−1): generic neonTower rows at 13–25 m walled off landmarks; hand
      // cityFront sits at 60–90 m in scenery/jeddah.js instead.
      { kind: "city", s0: 0, s1: 1, side: -1 },
      { kind: "lamps", s0: 0, s1: 1 },
      { kind: "foliage", s0: 0.05, s1: 0.66, side: 1 },
      { kind: "foliage", s0: 0, s1: 1, side: -1 },
    ],
    // A street, not a park (#7912 m3): the verge between kerb and wall and the
    // ground behind it is Corniche pavement, so the terrain and the road's
    // outer edge columns lay MAT.CONCRETE (singapore/monaco precedent) and
    // pal.grass is a warm concrete grey, not the old brown "lawn".
    terrainMat: "CONCRETE",
    lengthKm: 6.2,
    tyreSeverity: 0.90,  // Fresh street surface vs Bahrain abrasive (Isola); high speed but lower abrasiveness
    baseHW: 6,
    pal: { horizon: [0.10, 0.08, 0.16], zenith: [0.05, 0.05, 0.15], sunColor: [0.65, 0.68, 0.82], ambientSky: [0.22, 0.22, 0.32], ambientGround: [0.20, 0.18, 0.24], fogColor: [0.08, 0.08, 0.14], fogDensity: 0.0018, runoff: [0.25, 0.24, 0.22], grass: [0.29, 0.28, 0.27] },
    bankZones: [
      { frac: 0.1825, angleDeg: 3.0, widthM: 90 },
      { frac: 0.2662, angleDeg: 3.0, widthM: 160 },
      { frac: 0.3188, angleDeg: 3.0, widthM: 160 },
      // T13 left hairpin. Tilke reports 12% crossfall (~7 degrees).
      { turn: 13, angleDeg: 7.0, widthM: 240 },
      // The sweeper after the banked left, by turn index: the old { frac: 0.5552 }
      // built 80 m past the T14 apex, inside this row's own 200 m width.
      { turn: 14, angleDeg: 6.0, widthM: 200 },       // banked sweeper
      { frac: 0.6110, angleDeg: 3.0, widthM: 120 },
      // The final hairpin by turn index (the authored { frac: 0.9981 } spot).
      { turn: 27, angleDeg: 6.0, widthM: 120 },       // banked final corner
    ],
    elevations: [
      { s: 0.16, halfM: 520, rise: 1.5 },
      { s: 0.30, halfM: 480, rise: -0.7 },
      { s: 0.62, halfM: 460, rise: 1.1 },
      { s: 0.84, halfM: 300, rise: -0.3 },
    ],

    // ── Per-circuit data (this def is its single home; the engine reads it off the built def) ──
    // sectors: idealised thirds from the line, never rotated (START-LINES.md §6).
    // turns[]: the FIA numbering (27 turns; F1 live-timing corner markers fitted
    // onto this centreline, rms 4.7 m), one built |k| peak per number
    // (tools/track/corner-frames.cjs), within 25 m of its marker except T5 (40 m,
    // the tighter of two rights) and the long sweeps T18 (60 m) and T20 (72 m).
    // T1-T2 the left-right chicane, T13 the banked left, T22-T24 the last esses,
    // T27 the final hairpin (r ~ 29 m). RACING fracs.
    sectors: [0.28, 0.62],
    turns: [0.0403, 0.0494, 0.0727, 0.1240, 0.1338, 0.1682, 0.1870, 0.1955, 0.2208, 0.2370, 0.2532, 0.2721, 0.3539, 0.4097, 0.4455, 0.4623, 0.4799, 0.5058, 0.5481, 0.5708, 0.6162, 0.6545, 0.6714, 0.6942, 0.7429, 0.7994, 0.8656],
    barrier: { a: [0.95, 0.95, 0.96], b: [0.05, 0.52, 0.28], c: [0.95, 0.80, 0.12], night: [0.42, 0.44, 0.48], tyre: [0.05, 0.52, 0.28],
               // Pale precast wall with long green / purple / gold wraps (#15314), every 3rd block bare.
               base: [0.74, 0.73, 0.70], wraps: [[0.04, 0.44, 0.24], [0.34, 0.13, 0.50], [0.04, 0.44, 0.24], [0.90, 0.70, 0.12]], wrapM: 36, fence: 3.5 },
    furniture: { tree: "none",  fol: [0.22, 0.44, 0.20], lamp: "arm",   lc: [1.0, 0.88, 0.60] },
    kit: { marshal: "hut",       rail: "armco",       fence: "chainlink",  tyre: "tecpro",  board: "led",       gantry: "portal",     camera: "monopole",  hoarding: "led" },
    standSet: ["scaffold", "sandstone", "darkSteel"],  // temporary tube on Corniche stone
    // cityStyle: neon / dayPal name TrackSceneryData.NC / .DC colours
    cityStyle: { neon: ["gold", "teal", "green", "white", "cyan", "amber"], bias: 0.46, fh: [16, 40], bh: [36, 78],
                 kinds: ["setback", "podium", "slab", "cylinder", "pyramid", "spire", "fin", "antenna", "arch"], neonKinds: ["screen", "clad"], tone: { n: [0.15, 0.14, 0.16], d: [0.50, 0.48, 0.42] },
                 dayPal: ["sand", "cream", "white", "ochre", "stone", "tan", "paleblue"] },
    // Real centreline: OSM trace (bacinger/f1-circuits, ODbL) — [x,z] metres,
    // recentred, one lap, open loop. tools/track/import-circuit-path.mjs regenerates it.
    path: { len: 6203, pts: [[-243,-878],[-184.7,-707.6],[-102.2,-466.3],[-98.3,-462],[-81.8,-457],[-55,-468.9],[-46.3,-466.8],[-38.6,-462.9],[-32.6,-454.7],[-29.3,-443.4],[-34.9,-411.6],[-58.6,-337.5],[-61.1,-326.7],[-61.6,-305.4],[-52.3,-246.8],[-20.8,-62],[-18.1,-24.5],[-11.5,-12.1],[21.2,0.8],[36.7,10.5],[48.8,20.9],[65.2,47.1],[74,73.2],[75.5,105.1],[71,129.8],[64.1,144.2],[41.5,178.4],[33.3,197.1],[29.5,216.6],[31.9,246.4],[43.6,296.6],[57.8,318.8],[66.8,326.4],[88.4,341.4],[99.3,349.5],[107.3,358.6],[113.3,381.4],[111.6,477.9],[108.3,498.9],[87.5,525.7],[71,537.1],[32.2,550.9],[21,556.9],[7.6,578.5],[0.3,621.3],[-6.3,655.2],[-21.3,703.7],[-32.5,733.7],[-40.5,783.6],[-43.2,817.3],[-41.8,855.3],[-36.7,1005],[-25.3,1198.5],[-20.9,1210.9],[-9.7,1226.6],[4.6,1236.4],[26.5,1244.1],[48.6,1240.7],[63.1,1233.1],[78,1223],[90.4,1199.7],[96.5,1167.7],[95,1139],[89.3,1115.9],[56.3,1058.1],[38.6,1030.8],[23.9,991.1],[18.2,966],[14.1,931],[15.2,903.8],[18.6,872.2],[29.5,839],[42.2,810.9],[59.6,777.1],[73.8,744.7],[80,709.2],[79.6,685],[79.6,666.2],[86.3,652.1],[96.5,640],[112.4,631],[146.8,620.8],[171,600.3],[182.2,581.9],[186.4,566.2],[192,534.9],[193.4,499.2],[193.4,474.9],[191.1,447.7],[186.8,418.8],[174.8,382.6],[143.8,315.9],[122.7,264.8],[111.8,221.4],[107,182.7],[108.6,145.4],[110.7,122.6],[110.3,73.6],[107.5,59.7],[104.3,37.2],[91.1,-3.1],[79.2,-28.6],[63,-55.9],[36.8,-97.7],[19.1,-129.5],[5.7,-163.2],[-8.2,-214.1],[-12.7,-251.7],[-14.9,-294],[-13.7,-332.7],[-9.3,-368],[-1,-415.1],[4.1,-431.5],[8.7,-446.4],[7.7,-459.9],[3.9,-473.6],[-6.4,-488.6],[-17.5,-498.5],[-43.6,-519.9],[-56.6,-535.8],[-68.6,-557.7],[-86.1,-638.3],[-86.3,-659.1],[-78.4,-683.2],[-61.4,-715],[-5.5,-824.4],[8.1,-858.2],[19,-897.2],[23,-924.8],[24.7,-949.8],[19.8,-1006.9],[5.2,-1063.7],[-4.3,-1098.3],[-13.9,-1131.6],[-26.5,-1172.9],[-45.7,-1216.7],[-74,-1268.6],[-93.9,-1297],[-119,-1329.7],[-154,-1370.1],[-199.5,-1410.5],[-242.1,-1439.3],[-331.3,-1501.6],[-355.9,-1511.8],[-372.3,-1507.3],[-386.7,-1498.1],[-395.8,-1482.3],[-394.9,-1465.6],[-371.5,-1361.3],[-326.7,-1145.8],[-303.5,-1063.2],[-281.8,-995]] },
  }
  );
})();
