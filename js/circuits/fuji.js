/* Apex 26 — FUJI circuit definition (data only). Retired circuit (`classic: true`).
   Japanese GP 2007-2008. Mount Fuji to the west (bearing 266.1°); the 1.475 km pit straight is the longest in the set.

   Centreline: OpenStreetMap (ODbL-1.0), stitched by tools/track/stitch-osm-ring.mjs
   and projected by tools/track/import-circuit-path.mjs. The bacinger/f1-circuits
   file the other 40 circuits come from carries exactly 40 features and the game
   already had all of them, so this one had to be recovered from OSM directly —
   tools/track/osm-circuits.json holds the bbox and the researched lap length,
   and re-running the stitch reproduces this trace.
   Stitched 4563 m researched vs 4554 m projected (-0.20%). */
(function () {
  "use strict";
  (window.TrackDefs = window.TrackDefs || []).push(
  {
    id: "fuji",
    revision: 2,
    planarScenerySpacing: true,
    classic: true,
    // Projected trace winding is CCW for a clockwise circuit — the x axis is
    // negated by the projection, so it mirrors handedness. Calibrated against
    // monza/suzuka/zandvoort (all real-CW, all projected CCW, all reverse:false).
    reverse: false,
    // v0 sits mid the longest straight, placed by the stitcher. Not yet checked
    // against the real start/finish line — see docs/tracks/START-LINES.md.
    startFrac: 0.0000,
    name: "FUJI",
    gp: "Japanese GP",
    country: "Japan",
    night: false,
    theme: "green",
    lengthKm: 4.554,
    tyreSeverity: 1,  // Permanent Fuji; calendar-neutral proxy
    baseHW: 8,
    sceneryCoordinates: "racing",
    terrainOuter: 110,
    // GSI 1 m laser DEM, right-minus-left sections across 8 m of asphalt.
    bankZones: [
      { turn: 1, angleDeg: 1.2, widthM: 130 },
      { turn: 6, angleDeg: 4.2, widthM: 180 },   // ADVAN hairpin
      { turn: 10, angleDeg: 2.0, widthM: 100 },  // Dunlop
    ],
    pal: {
      zenith:        [0.38, 0.48, 0.60],
      horizon:       [0.66, 0.70, 0.72],
      sun:           [0.94, 0.94, 0.90],
      sunColor:      [0.94, 0.92, 0.86],
      ambientSky:    [0.50, 0.54, 0.58],
      ambientGround: [0.26, 0.28, 0.24],
      fogColor:      [0.62, 0.66, 0.68],
      // 0.0022 (was 0.0030): at 0.003 the fog wall is ~1 km and the compressed
      // Mount Fuji cone washed into sky haze on every main-straight survey.
      fogDensity:    0.0022,
      // Green grass + green runoff (dayPal default runoff is brown dirt
      // [0.55,0.42,0.28] — that was the brown infield on the before survey).
      grass:         [0.16, 0.40, 0.18],
      runoff:        [0.22, 0.34, 0.18],
      sunDir:        [0.50, 0.52, 0.42],
    },

    // ── Per-circuit data (this def is its single home; the engine reads it off the built def) ──
    // sectors/turns: sector splits + turn apexes as RACING-LAP
    // fractions (post startFrac/reverse), never fmap'd — tools/track/rotate-markings.cjs
    // re-seats turns when the start line moves.
    // turns: the 16 numbered turns (WEC/sim-guide numbering), each on its own
    // curvature peak of THIS centreline: T1 TGR, T2 kink, T3 Coca-Cola, T4-T5 the
    // 100R double apex, T6 ADVAN hairpin, T7 its left exit, T8 120R, T9 300R,
    // T10-T12 Dunlop chicane, T13 the off-camber right (30R), T14 the long left
    // (45R), T15 the tight left (GR Supra 25R), T16 Panasonic. The built radii
    // match the operator's (Dunlop 15R built R15, 25R built R21, 30R built R37).
    // #5652 survey: the old list counted 100R three times, skipped 120R/300R and
    // put a spare T13 on the 45R exit. No researched sectors — consumers fall
    // back to thirds.
    sectors: [0.333, 0.667],  // ~1/3 and ~2/3, each snapped to the nearest straight (2026-10-04) — not FIA-published splits
    turns: [0.2502, 0.2823, 0.3718, 0.4397, 0.4708, 0.5248, 0.5464, 0.5950, 0.6384, 0.7073, 0.7202, 0.7388, 0.7702, 0.8077, 0.8337, 0.8972],
    furniture: { tree: "fir", fol: [0.16, 0.32, 0.20], lamp: "none" },
    barrier: { a: [0.82, 0.10, 0.14], b: [0.95, 0.95, 0.94], c: [0.12, 0.12, 0.14], night: [0.18, 0.18, 0.22], tyre: [0.82, 0.10, 0.14] },   // tyre: the strap on the generic corner stacks (#15315)
    kit: { marshal: "cabin", rail: "wArmco", fence: "panelled", tyre: "stack", board: "monopole", gantry: "portal", camera: "monopole", hoarding: "panel" },
    standSet: ["steel", "alu", "concrete"],
    // One colinear sample 40 m before the 300R hairpin (the 247 m chord into
    // it). realPoints smooths each point toward its neighbours unweighted, so
    // that chord's Catmull-Rom tangent folded the racing surface at s 0.706.
    // Start and every turns apex stay within 0.3 m; lap within 0.02%.
    path: { len: 4554, pts: [[444,-185.8],[-560.9,621.5],[-583,641.3],[-597.2,647.5],[-605.9,647.1],[-616.8,642.2],[-626.9,627.5],[-628.1,615.2],[-615.3,521.2],[-608.5,495.1],[-602.1,483.8],[-374.9,197.3],[-368.1,182.1],[-369.5,167.6],[-374.1,152],[-419.7,59.5],[-430.2,20.6],[-432.4,-11],[-428.9,-49.4],[-419.9,-84.6],[-407.5,-111.1],[-386.3,-132.5],[-349.5,-150],[-331.2,-155.9],[-303.5,-160.7],[-284,-160.1],[-269.3,-156],[-245.3,-144.1],[-228.5,-130.5],[-129.4,3.2],[-121.6,7.8],[-110.3,9.8],[-96,4.8],[-86.2,-5.2],[-71.4,-28.5],[-60.6,-56.6],[-55.7,-83.5],[-56.1,-131.8],[-68.9,-246.5],[-64.4,-286.7],[-54.6,-313.1],[12.7,-449.5],[33.1,-477.5],[58.3,-502.3],[226.53,-623.34],[259,-646.7],[267.5,-647.5],[273.7,-644],[276.1,-640.1],[278.4,-630.8],[280.1,-598.6],[284.2,-590.9],[291.6,-584.1],[305,-580.3],[344.8,-588.8],[373.6,-585.8],[433,-552.7],[465,-524.6],[476.3,-509.6],[479.3,-497.5],[479.2,-487.7],[476.2,-476.8],[470.1,-465.7],[452.3,-450.6],[408.1,-426.9],[394.2,-417.1],[376.5,-399.8],[365.4,-378.5],[361.9,-352],[367,-323.4],[379.8,-297.8],[394.4,-278.9],[399.3,-276.1],[412.7,-275.3],[424.3,-281.7],[483.2,-346],[509.9,-367.5],[531.9,-381.2],[547.6,-388.3],[555.9,-390.8],[570.8,-391.6],[601.2,-385.7],[614.5,-378.9],[626,-363],[628.1,-345.9],[625.5,-336],[619.2,-326.5]] },
  }
  );
})();
