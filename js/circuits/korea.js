/* Apex 26 — KOREA circuit definition (data only). Retired circuit (`classic: true`).
   Korean GP 2010-2013. Tilke layout on reclaimed land by the Yeongam tidal flats; runs anti-clockwise.

   Centreline: OpenStreetMap (ODbL-1.0), stitched by tools/track/stitch-osm-ring.mjs
   and projected by tools/track/import-circuit-path.mjs. The bacinger/f1-circuits
   file the other 40 circuits come from carries exactly 40 features and the game
   already had all of them, so this one had to be recovered from OSM directly —
   tools/track/osm-circuits.json holds the bbox and the researched lap length,
   and re-running the stitch reproduces this trace.
   Stitched 5615 m researched vs 5613 m projected (-0.04%). */
(function () {
  "use strict";
  (window.TrackDefs = window.TrackDefs || []).push(
  {
    id: "korea",
    // The pit complex (TrackPit) on the RIGHT of the main straight (+1, the
    // outfield side of this anticlockwise lap), where scenery/korea.js builds
    // its pit wall, garages and paddock; the main grandstand faces it from the
    // left (infield). Evidence: OpenStreetMap (ODbL, fetched 2026-12-19), with
    // the oneway raceway ways drawn in race direction: "GP Pit Lane" (way
    // 234767156) ~10 m, "Paddock/Garage" ~37 m, "GP Control Centre" ~36 m and
    // the 16 "Team Building" blocks ~83 m RIGHT of the straight; "Main
    // Grandstand" (way 234773685) ~39 m and Stand K ~29 m LEFT. The previous
    // `side: -1` had them mirrored. Entry and exit stay engine-placed: the
    // real exit road runs on round the outside of Turns 1-2 (OSM way
    // 1291666918) and rejoins near built frac 0.09; the game's lane exits
    // before Turn 1.
    // The pale garage run is the pit building (scenery/korea.js): it stands on
    // the bay row and the engine builds no generic garage shell there
    // (docs/SCENERY-API.md, `pit.building`). The engine's race control stays.
    pit: { side: 1, building: "korea-pit-complex" },
    classic: true,
    // Yeongam runs ANTICLOCKWISE, and so does the built lap with reverse:false:
    // the built centreline integrates to +2π of curvature (+k = LEFT, so net
    // left-hand = anticlockwise). Measured 2026-11-10: sum of curv*ds over the
    // built lap (verify-track buildContext) = +6.28.
    reverse: false,
    // SRTM surveyed the tidal flats in 2000, ten years before the circuit
    // opened. The zero-relief bake describes the site before construction.
    // Keep the flat fallback until road heights are available.
    undulate: false,
    // v0 sits mid the longest straight, placed by the stitcher. Not yet checked
    // against the real start/finish line — see docs/tracks/START-LINES.md.
    startFrac: 0.0000,
    name: "KOREA",
    gp: "Korean GP",
    country: "South Korea",
    night: false,
    // "green", NOT "modern". `theme: "modern"` is not a palette hint — it puts
    // build-props.js's GENERIC SKYLINE EMITTER (the street_day/street_night/modern
    // branch) around the whole lap, ringing Yeongam in tower blocks. The real
    // circuit sits on reclaimed tidal flats beside an unfinished marina: the
    // emptiness IS the venue, and its own scenery() authors that backdrop
    // (channel beacon, shuttered podiums, the stalled waterfront).
    theme: "green",
    lengthKm: 5.613,
    tyreSeverity: 1.38,  // Historic Yeongam abrasive + heat band
    baseHW: 8,
    sceneryCoordinates: "racing",
    terrainOuter: 110,
    pal: {
      zenith:        [0.28, 0.42, 0.60],
      horizon:       [0.66, 0.68, 0.68],
      sun:           [0.96, 0.92, 0.84],
      sunColor:      [0.94, 0.90, 0.82],
      ambientSky:    [0.48, 0.52, 0.56],
      ambientGround: [0.26, 0.26, 0.24],
      fogColor:      [0.64, 0.66, 0.66],
      fogDensity:    0.0022,
      grass:         [0.50, 0.50, 0.42],
      runoff:        [0.40, 0.41, 0.42],
      sunDir:        [0.56, 0.62, 0.40],
    },

    // ── Per-circuit data (this def is its single home; the engine reads it off the built def) ──
    // sectors/turns: sector splits + turn apexes as RACING-LAP
    // fractions (post startFrac/reverse), never fmap'd — tools/track/rotate-markings.cjs
    // re-seats turns when the start line moves.
    // turns: the 18 strongest curvature peaks of THIS centreline in lap order,
    // 18 being the researched real turn count. No researched sectors — consumers
    // fall back to thirds.
    sectors: [0.334, 0.68],  // ~1/3 and ~2/3, each snapped to the nearest straight (2026-10-04) — not FIA-published splits
    // Re-seated 2026-11-10 onto the built smoothed-|k| peaks (the previous table
    // sat 8-28 m early on every row after control points were added).
    turns: [0.0670, 0.0864, 0.3024, 0.4341, 0.4593, 0.4766, 0.5508, 0.5911, 0.6314, 0.6652, 0.7127, 0.7250, 0.7408, 0.7624, 0.7991, 0.8409, 0.8668, 0.8877],
    // tree "none": the brief's identity is bare salt fill. "broad" asked the
    // generic scatter for a tree line the engine then dropped (131 of them).
    furniture: { tree: "none", fol: [0.24, 0.40, 0.22], lamp: "none", lc: [0.90, 0.96, 1.0] },
    barrier: { a: [0.78, 0.14, 0.20], b: [0.93, 0.93, 0.94], c: [0.10, 0.24, 0.56], night: [0.18, 0.18, 0.22], tyre: [0.78, 0.14, 0.20] },   // tyre: the strap on the generic corner stacks (#15315)
    kit: { marshal: "kiosk", rail: "wArmco", fence: "panelled", tyre: "stack", board: "monopole", gantry: "truss", camera: "monopole", hoarding: "panel" },
    standSet: ["alu", "steel", "darkSteel"],
    // Colinear sample 40 m before the 682 m chord into Turn 4. Clears the fold
    // at s 0.428. Apexes stay within 0.5 m. The other four folds do not clear
    // inside the 2 m budget.
    // +18 chord control points (2026-10 TE-1): short-spaced points 20-90 m either side of the tight hairpins so the
    // uniform Catmull-Rom stops overshooting (node radius korea 2.2 m / buddh 4.8 m / bahrain 5.2 m before; tools/track/verify-track.cjs).
    path: { len: 5613, pts: [[-233.9,-430],[-562.5,-554.5],[-609.2,-572.3],[-637.3,-582.9],[-646.9,-584],[-653.6,-578.9],[-655.8,-570.4],[-656.4,-545.4],[-657,-520.4],[-657.6,-492.6],[-654.2,-477.4],[-644.4,-463.9],[-622.5,-443.4],[-586.1,-409.1],[149.1,281.3],[185.5,315.6],[207.4,336.1],[210.7,339.7],[212.8,349],[207.5,356.9],[201.8,358.7],[171.9,360.7],[122,364],[-358.9,396.2],[-408.8,399.5],[-438.69,401.53],[-478.6,404.2],[-492,409.7],[-499.3,417.6],[-502.4,428.7],[-499.7,438.8],[-494.1,447.6],[-482.8,454.2],[-390.9,468.5],[-383.6,470.9],[-377.5,476.4],[-373.9,483.9],[-374.2,492.4],[-398.1,556.8],[-399.6,565.9],[-393.8,578.9],[-384.4,584],[-237.9,578.5],[-188.8,571],[-154,562],[-116.7,549.4],[-26.8,505.3],[-5.2,500.8],[6.7,501.4],[27,506.8],[111.8,554.6],[130.1,562.1],[148.9,566.6],[168.1,568.1],[202.8,563.5],[218.4,557.5],[232.7,550],[371.1,455.7],[383.3,442.5],[388.4,433.7],[392.8,422.9],[394.2,400.6],[380.7,347],[369.8,303.3],[363.7,279.1],[358.8,259.7],[358.9,251],[361.6,246.9],[376.1,242.3],[396.1,242.5],[421.1,242.7],[466.1,243.1],[494.9,243.3],[591.9,229],[612.9,220.5],[629.4,208.7],[648.7,183.5],[655.8,162.7],[657.6,149.6],[656.3,129],[649.2,95.4],[640.3,79.8],[627.6,68.1],[611.2,59.9],[593.9,57.6],[567.3,58.7],[556.3,56.5],[535.4,43.2],[522.2,22.1],[518.3,-1.2],[536.6,-138],[533.9,-165],[524.9,-179.8],[515.8,-187.8],[341.9,-278],[334.8,-285.4],[329.8,-299.1],[329.7,-308.3],[342.9,-357.6],[346.7,-393],[346.6,-418.4],[344.9,-425.3],[338.1,-434.3],[328.1,-439.4],[311.5,-438.6],[229.7,-426.2],[221.8,-419.9],[194.6,-357.9],[181.8,-336.3],[173.2,-326],[149.9,-306.4],[137.6,-300.5],[110.6,-292.1],[92,-290.7],[78.7,-291.2],[60.4,-295.5],[40,-304.2],[21.8,-315.3],[-0.6,-337.3],[-13.6,-346.5],[-241.4,-432.9]] },
  }
  );
})();
