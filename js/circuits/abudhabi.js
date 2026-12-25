/* Apex 26 — ABU DHABI circuit definition (data only). */
(function () {
  "use strict";
  (window.TrackDefs = window.TrackDefs || []).push(
  {
    id: "abudhabi",
    revision: 2,
    reverse: false, // real-world CW/CCW direction
    // Start/finish line. Snapped to the real one: coord 0.2 m off centreline; = trace vertex 0.
    // A start line is always on a straight: docs/tracks/START-LINES.md.
    startFrac: 0.0000,
    sceneryStartFrac: 0.0750,
    name: "ABU DHABI",
    gp: "Abu Dhabi GP",
    country: "UAE",
    night: true,
    theme: "desert",
    lengthKm: 5.3,
    tyreSeverity: 0.88,  // Smooth Yas Marina one-stop band; near Britain/Silverstone cluster (Pirelli)
    baseHW: 8,
    sceneryCoordinates: "racing",
    // The pit straight is authored in scenery/abudhabi.js (stands, garages, fascia, screens at
    // the real line). Without this the engine's generic 7-box grandstand fallback also stands at nodes 0-28.
    ownPitStraight: true,
    dressingExclusions: [
      { kinds: ["city", "foliage"], s0: 0.50, s1: 0.76 },
      { kinds: ["city", "foliage"], s0: 0.76, s1: 0.92 },
      { kinds: ["foliage", "lighting"], s0: 0.44, s1: 0.50 },
      { kinds: ["city", "foliage"], s0: 0.14, s1: 0.23, side: 1 },
      { kinds: ["city", "foliage"], s0: 0.97, s1: 0.08, side: 1 },
      { kind: "lamps", s0: 0.855, s1: 0.895 },
    ],
    // Yas palette: pale sand + paved run-off (not muddy brown); marina water is scenery.
    pal: { horizon: [0.62, 0.48, 0.34], zenith: [0.10, 0.06, 0.24], sunColor: [0.95, 0.78, 0.48], ambientSky: [0.42, 0.36, 0.32], ambientGround: [0.55, 0.46, 0.34], fogColor: [0.42, 0.34, 0.26], fogDensity: 0.0016, sunDir: [0.55, 0.15, 0.32], runoff: [0.58, 0.59, 0.60], grass: [0.82, 0.74, 0.58] },
    // bankZones fracs are in the SCENERY frame (+0.1015 lap to racing, sceneryStartFrac above);
    // racing frac / corner in brackets, from the measured corner table (survey 2026-10-15).
    bankZones: [
      // (removed 2026-11-18, #5652: frac 0.0425 = racing 0.144 sat on T3,
      //  the opening right sweep, which has no measured bank.)
      { frac: 0.1509, angleDeg: 3.0, widthM: 120 },   // [racing 0.252] T5 north hairpin (left)
      { frac: 0.5777, angleDeg: 5.0, widthM: 240 },   // [racing 0.679] T9 banked long left (4 deg measured)
      { frac: 0.7453, angleDeg: 3.0, widthM: 110 },   // [racing 0.847] T14 left
      { frac: 0.8446, angleDeg: 3.0, widthM: 100 },   // [racing 0.946] T16 right (reads -2.1 deg: right-hander)
      { frac: 0.9500, angleDeg: 2.5, widthM: 90 },    // [racing 1.052 = 0.052] T1 left (2.4 deg measured)
    ],
    // OpenF1 session 9658, Norris lap 15, checked against Piastri lap 15.
    // XY-registered car positions fit 48 overlapping raised cosines (220 m
    // half-width); these are additive coefficients in metres, not station heights.
    // The summit at racing fraction 0.138 is the real Turn 3 sweep.
    elevations: [-0.16, 0.54, 0.32, 0.98, 4.42, 5.84, 5.74, 3.62, 1.57, 1.05, 1.88, 2.27,
      0.09, 1.01, 1.74, 1.1, 1.5, 1.26, 1.69, 0.7, 0.22, 0.09, 0.48, 2.28,
      1.15, 0.36, 0.77, 0.56, 0.68, 0.42, 0.74, 0.19, 0.47, 1.36, 0.44, 0.31,
      0.55, 0.33, 0.39, 0.76, 0.38, 0.13, 1.26, 0.96, 1.07, 0.78, -0.32, 0.21]
      .map((rise, i) => ({ s: i / 48, halfM: 220, rise })),

    // ── Per-circuit data (this def is its single home; the engine reads it off the built def) ──
    // sectors/turns: sector splits + turn apexes as RACING-LAP
    // fractions (post startFrac/reverse), never fmap'd — tools/track/rotate-markings.cjs
    // re-seats turns when the start line moves.
    sectors: [0.2052, 0.6506],   // FIA 2026 event-map lines on the built lap (#14782)
    // turns: FIA 2026 event-map numbers (Doc 8), one apex per corner. T4 and T8 are the
    // map's flat left kinks; T5 is the north hairpin and T9 the long marina left (#14785).
    turns: [0.0515, 0.0975, 0.1448, 0.1835, 0.2510, 0.4800, 0.4920, 0.5224, 0.6795, 0.7530, 0.7780, 0.8040, 0.8250, 0.8470, 0.9035, 0.9460],
    // Yas Marina: teal / magenta / amber accents on pale rails
    barrier: { a: [0.90, 0.92, 0.94], b: [0.00, 0.72, 0.68], c: [0.92, 0.18, 0.55], night: [0.10, 0.18, 0.22], tyre: [1.00, 0.62, 0.18] },
    furniture: { tree: "palm",  fol: [0.26, 0.42, 0.20], lamp: "arm",   lc: [1.0, 0.82, 0.50] },
    kit: { marshal: "kiosk",     rail: "safer",       fence: "panelled",  tyre: "airfence", board: "led",      gantry: "truss",      camera: "monopole",  hoarding: "led" },
    standSet: ["darkSteel", "teal", "sandstone"],
    // Real centreline: OSM trace (bacinger/f1-circuits, ODbL) — [x,z] metres,
    // recentred, one lap, open loop. tools/track/import-circuit-path.mjs regenerates it.
    path: { len: 5299, pts: [[13,68.8],[-226.8,101.3],[-239.5,105.5],[-249,115.4],[-255.6,129.1],[-256.8,142.7],[-253.3,156.9],[-214.9,320.1],[-208.3,337.9],[-199.3,351.1],[-184.3,363.7],[-171.7,369.9],[-103.7,391],[-81.1,402.5],[-64.3,414],[-49.1,428.3],[-37.7,441.8],[-29.2,453],[-18.8,477.8],[-15.1,496.6],[-14.8,517.1],[-18.9,541.3],[-26.6,566.8],[-43.5,631.7],[-49.5,679.8],[-50.1,714],[-47.1,743.6],[-28.3,895.9],[-15.9,991.8],[-13.5,1003],[-11.1,1012],[-3.9,1021.2],[8.3,1031.4],[15.7,1033.9],[24.2,1034.8],[32.3,1033.5],[41.1,1030],[47.5,1023.4],[51.5,1017.3],[56.5,1007.1],[71.4,962.8],[85.5,898.7],[205.5,541],[252.3,402.5],[278.2,325.2],[297.7,265.4],[318,191],[360.8,54.1],[401.7,-69.3],[406.4,-81.3],[407.6,-90.3],[406.4,-95.5],[401.9,-100.8],[391.5,-101.1],[353.3,-96.5],[344.9,-96.5],[338.1,-104.7],[316.4,-187],[312,-202.5],[298.3,-236.7],[285.8,-261.2],[259,-300.3],[228.4,-335.9],[189.9,-368.9],[26.7,-497.7],[-10.5,-527.9],[-39.8,-548.8],[-78.9,-574.1],[-112.4,-593.5],[-166.7,-619.6],[-216.2,-641.9],[-289.9,-676.7],[-321.4,-689.4],[-339.1,-689.5],[-357.8,-685.8],[-375,-675.9],[-384.1,-667.1],[-390.2,-658.4],[-396.2,-645.6],[-399.7,-633.1],[-401.7,-621.5],[-400.1,-602.4],[-396.2,-588.5],[-390.8,-575],[-382.8,-563],[-371.4,-552.1],[-357.3,-542.6],[-342.4,-536],[-320.8,-532.9],[-148.9,-519.1],[-127.7,-516.3],[-118.6,-514.3],[-109,-510.9],[-16.7,-453.2],[-7.4,-446.2],[-1.1,-438.2],[5.6,-421],[27.1,-320.5],[25.7,-312.6],[20.7,-307.3],[9.2,-295.5],[-63.4,-293.7],[-72.4,-289.9],[-78.2,-286.9],[-84.3,-280.7],[-90.4,-269.2],[-91.8,-255.1],[-92,-185.5],[-86.4,-173.6],[-79.5,-166.5],[-69.1,-162.4],[-54.8,-159.3],[-42.3,-157.7],[-25.7,-157.1],[-9.3,-158.3],[150.6,-182.9],[164.4,-183.9],[181.9,-183.3],[199,-180.3],[210.8,-176.4],[218.6,-169.2],[226.7,-160.6],[270.5,-80.8],[293.2,-44.2],[298,-33.4],[301.4,-19.1],[302.5,-6.8],[302.7,7.9],[300.2,17.9],[294.4,25.1],[287.1,28.8],[270.3,31.8]] },
  }
  );
})();
