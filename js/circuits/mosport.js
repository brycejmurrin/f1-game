/* Apex 26 — MOSPORT circuit definition (data only). Retired circuit (`classic: true`).
   Canadian GP 1967, 1969, 1971-1974, 1976-1977 — eight World Championship races.
   Brabham, Ickx, Stewart twice, Revson, Fittipaldi, Hunt, Scheckter.

   THE ONLY VENUE LEFT THAT IS BOTH IMPORTABLE AND THE LAYOUT F1 ACTUALLY RACED.
   Of the ten remaining World Championship venues with usable OSM data, nine are
   modern rebuilds of a circuit Formula One would no longer recognise — Jarama is
   3.85 km where F1 ran 3.312, what OSM calls Aintree is the club circuit and not
   the 4.828 km Grand National perimeter. Mosport is the exception: its own
   infobox reads "Clockwise Grand Prix Circuit (1961-present)", and the 2001 work
   was a resurface and a widening to 13 m with the corner geometry deliberately
   preserved. So this trace needs none of the caveat brands_hatch and zolder carry.

   Centreline: OpenStreetMap (ODbL-1.0), stitched by tools/track/stitch-osm-ring.mjs
   and projected by tools/track/import-circuit-path.mjs. Nine ways, one clean cycle,
   no dangling ends. Stitched 3957 m researched vs 3948 m projected (-0.24%), the
   second-tightest delta of any OSM circuit here.

   With mont_tremblant and montreal already shipping, this completes the Canadian
   Grand Prix's entire venue history. */
(function () {
  "use strict";
  (window.TrackDefs = window.TrackDefs || []).push(
  {
    id: "mosport",
    revision: 2,
    // Keep the short pit exit's wall outside Turn 1's widened road envelope.
    // The club garage run is the pit building (scenery/mosport.js), so the engine builds no generic
    // garage shell here (docs/SCENERY-API.md, `pit.building`). No generic race-control block either:
    // the brief allows no tower on the pit block, and CTMP's race control sits in the Event Centre,
    // which this circuit ships as its own landmark (`mosport-event-centre`).
    pit: { side: 1, bands: { verge: 4 }, building: "mosport-pit-garages", raceControl: false },
    classic: true,
    // Projected trace winding is CCW for a clockwise circuit — the x axis is
    // negated by the projection, so it mirrors handedness. Calibrated against
    // monza/suzuka/zandvoort (all real-CW, all projected CCW, all reverse:false).
    // Mosport is clockwise, and the stitch projected CCW, so this holds.
    reverse: false,
    // MEASURED TWICE, INDEPENDENTLY, AND THEY AGREE. The ring's own v0 puts the
    // 182 m starting grid on a 67 m radius — the same grid-in-a-corner defect the
    // other five OSM circuits shipped with. Searching the control points for the
    // section holding the largest radius across the whole grid zone lands on lap
    // fraction 0.671 (R = 2672 m). Projecting OSM's NAMED "Pit Lane" way onto the
    // ring — a completely separate method, from the research note — puts the real
    // start/finish at 0.664. Two unrelated measurements, 28 m apart, so this is
    // the real line and not merely a convenient straight.
    //
    // startFrac is an INDEX fraction into the control points, not an arc
    // fraction, and the points are not arc-uniform: 0.5943 is the control point
    // whose arc position is that 0.671.
    startFrac: 0.5943,
    name: "MOSPORT",
    gp: "Canadian GP",
    country: "Canada",
    night: false,
    theme: "green",
    lengthKm: 3.948,
    tyreSeverity: 1.02,  // Canadian permanent classic; near-neutral
    baseHW: 6.5,
    sceneryCoordinates: "racing",
    terrainOuter: 120,
    pal: {
      zenith:        [0.34, 0.46, 0.62],
      horizon:       [0.68, 0.72, 0.74],
      sun:           [0.96, 0.95, 0.90],
      sunColor:      [0.96, 0.93, 0.85],
      ambientSky:    [0.48, 0.53, 0.58],
      ambientGround: [0.24, 0.27, 0.22],
      fogColor:      [0.64, 0.68, 0.70],
      fogDensity:    0.0028,
      grass:         [0.20, 0.40, 0.19],
      // Sandy-green verge: the engine default runoff [0.55,0.42,0.28] rendered ~20 m of bare tan
      // dirt both sides, against the brief's "almost no run-off, sandy shoulders".
      runoff:        [0.40, 0.41, 0.25],
      sunDir:        [0.48, 0.54, 0.44],
    },

    // ── Per-circuit data (this def is its single home; the engine reads it off the built def) ──
    // turns: one apex per numbered corner of the operator's Grand Prix Track map
    // (Canadian Tire Motorsport Park facility map, cdn.shopify.com/s/files/1/1566/0845/
    // files/CTMP_Map.png, linked from canadiantiremotorsportpark.com, 2023 upload),
    // T1..T10 in its order. Each is this centreline's curvature peak inside that
    // corner, matched by registering the trace onto the map (~1.1 m/px). Sub-labels
    // are one turn each: T2/2a is Clayton (apex T2; 2a is its exit, ~0.18),
    // T5a/5b/5c is Moss (apex 5b, the hairpin), T8 opens the Esses. T6 and T7 are
    // the Mario Andretti Straightaway kinks, flat: each sits on the built local
    // |k| maximum of its kink (8 m smoothed, 2026-11-11: T6 0.5961 |k| 0.00054,
    // ~3.6 deg right; T7 0.7040 |k| 0.0037, ~13 deg right), both under
    // corner-frames' PEAK_K 0.004, so that audit finds no peak there and measures
    // them to 0.529 and T8 (0.7996) instead. T6 is not the left
    // flicks at 0.505 / 0.529 (~38 deg together): read here as 5c, Moss exit.
    // T4 takes the left at the Chevrolet bridge (map marker), not the equal
    // left at ~0.417 just before Moss. No researched sectors — consumers fall back to thirds.
    //
    // Cross-check: projecting OSM's named corner ways onto this ring puts Clayton
    // at 0.185, Quebec at 0.307, Moss at 0.491, the Esses at 0.873 and Whites at
    // 0.937 — each within ~80 m of the apex carrying its map number below.
    sectors: [0.334, 0.666],  // ~1/3 and ~2/3, each snapped to the nearest straight (2026-10-04) — not FIA-published splits
    turns: [0.0183, 0.1495, 0.2787, 0.3856, 0.4812, 0.5961, 0.7040, 0.8016, 0.8820, 0.9176],
    furniture: { tree: "broad", fol: [0.22, 0.40, 0.20], lamp: "none" },
    barrier: { tyre: [0.76, 0.12, 0.13] },   // red belts on the corner tyre stacks (#15316)
    kit: { marshal: "cabin", rail: "armco", fence: "mesh", tyre: "stack", board: "panel", gantry: "box", camera: "lattice", hoarding: "panel" },
    standSet: ["steel", "concrete", "darkSteel"],
    path: { len: 3948, pts: [[-406.2,-235.4],[-219.6,-386],[-204.4,-401.8],[-189.8,-418.9],[-169.6,-452.4],[-159.2,-473.8],[-151.2,-491.6],[-144.6,-515.9],[-143,-537.2],[-145.5,-573.9],[-151.9,-616.3],[-157.6,-646.7],[-158.8,-663.1],[-153.1,-679],[-143,-695.4],[-130.4,-704.3],[-112,-708.7],[-84.8,-708.7],[-72.8,-702.4],[-65.2,-689.7],[-63.3,-672.6],[-62.6,-648.6],[-62.6,-629],[-60.7,-610],[-55.1,-589.7],[-45.6,-563.1],[-35.4,-539.1],[-21.5,-513.8],[-6.7,-496.8],[159.5,-296.7],[242.4,-177.3],[339.2,-21.5],[360.7,17.8],[377.1,54.5],[388.3,84.2],[460,330.3],[467,370.2],[468.1,395.8],[468.2,398.7],[465.1,421.5],[458.1,442.3],[442.9,469.1],[424,493.6],[406.9,508.1],[373.3,528.4],[348.7,535.4],[325.2,539.8],[303.1,539.8],[270.8,542.3],[254.4,549.3],[237.3,560],[224.6,573.9],[218.3,586],[210.1,613.8],[193.1,665.4],[184.6,685.7],[179.2,695],[172.7,701.8],[162,706.8],[147.4,708.7],[132,707.9],[103.1,699.2],[-67,650],[-153.8,621.4],[-168.4,615.4],[-189.8,604.9],[-203.1,592.9],[-209.9,585.1],[-221.1,568.6],[-231.4,549.4],[-236.4,529.8],[-239.9,510.6],[-240.3,495.2],[-238.3,479.5],[-234.1,460.3],[-223.7,438.4],[-203.4,399.9],[-158.4,328.7],[-108.4,240.8],[-84.9,196.9],[-77.8,179.8],[-72.6,155.1],[-72.1,132.3],[-75.3,115.2],[-82.9,92.4],[-93,67.7],[-108.2,42.4],[-124.7,22.2],[-142.4,8.1],[-163.3,-3.1],[-189.8,-10.7],[-224.3,-16.5],[-372.1,-25.3],[-389.8,-26.5],[-406.6,-31.8],[-425.2,-40.5],[-439.8,-51.2],[-451.7,-67.8],[-458.8,-79.7],[-466.3,-99.2],[-468.2,-112],[-464.7,-138.9],[-459.4,-160.5],[-446.7,-186],[-430.3,-211.9],[-417.3,-226.4]] },  // mosport
  }
  );
})();
