/* Apex 26 — INTERLAGOS circuit definition (data only). */
(function () {
  "use strict";
  (window.TrackDefs = window.TrackDefs || []).push(
  {
    id: "interlagos",
    revision: 2,
    reverse: false, // real-world CW/CCW direction
    sceneryCoordinates: "racing",
    // startFrac defaults to 0 — Already correct per docs/tracks/START-LINES.md
    name: "INTERLAGOS",
    gp: "São Paulo GP",
    country: "Brazil",
    night: false,
    theme: "green",
    lengthKm: 4.3,
    // Scenery kerbs past the painted band ([s0, s1, side, lo?, hi?], in js/circuits/scenery/interlagos.js's
    // frame, lo..hi m past the road edge): physics reads them as kerb, not grass (#7643, #7703).
    // Keep the two in step; tools/track/kerb-inventory.cjs and tests/unit/kerb-strip-surface.test.mjs
    // fail on a drawn kerb with no span here.
    // Junção-side apex paint (red 0.5 m at 1.8, white 3 m at 3.0; 8 m long). Its twin at 0.6265 −1
    // K() seats a box on its rounded node and the mask rounds again, so a span is the box ± one 4 m node.
    // and the 0.7414 pair are 0.18 m boxes that place() buries whole: nothing drawn, no span.
    kerbStrips: [[0.6629 - 8 / 4285, 0.6629 + 8 / 4285, 1, 1.5, 4.5]],
    tyreSeverity: 0.92,  // Compact layout, moderate measured-era deg; above Japan 0.85 severity scale anchor
    baseHW: 7,
    terrainOuter: 120,
    dressingExclusions: [
      { kind: "city", s0: 0, s1: 1 },
      { kinds: ["foliage", "lighting"], s0: 0.30, s1: 0.42, side: -1 },
      // SRTM Senna-S plunge: a roadside palm at ~frac 0.02 / lat 30 m sat 13 m
      // above the valley floor once the cosine plateau went away.
      { kind: "foliage", s0: 0.01, s1: 0.04 },
      // Circuit Yard R4: generic plantRoadsideTrees sits at 8–22 m and fills
      // the chase/orbit lens at f08/f42/f75/f92. Authored forestEdge / every()
      // past CAM_NEAR own the green look — suppress the generic belt on the
      // hot camera windows (both sides).
      { kind: "foliage", s0: 0.02, s1: 0.14 },
      { kind: "foliage", s0: 0.36, s1: 0.50 },
      { kind: "foliage", s0: 0.68, s1: 0.82 },
      { kind: "foliage", s0: 0.86, s1: 1.0 },
      { kind: "foliage", s0: 0.0, s1: 0.02 },
    ],
    pal: { zenith: [0.34, 0.54, 0.78], horizon: [0.62, 0.70, 0.68], grass: [0.30, 0.55, 0.26], fog: [0.58, 0.65, 0.64], fogDensity: 0.0045, sunDir: [0.18032487743269374, 0.8214799971933825, 0.5409746322980812], sun: [1, 0.96, 0.84], sunColor: [1, 0.94, 0.82] },
    // Elevation from SRTM, locally fitted to qualifying traces through T4–T5.
    // (`node tools/gen/bake-elevation.mjs interlagos`). One authored cosine
    // bump left ~71% of the lap dead-flat between Senna S and the climb —
    // stair-step hills. hasRealElevation(id) ignores any elevations key here.
    bankZones: [
      { frac: 0.0663, angleDeg: 3.5, widthM: 120 },   // Senna S, first apex
      { frac: 0.1167, angleDeg: 7.0, widthM: 240 },   // Curva do Sol
      { frac: 0.4547, angleDeg: 4.0, widthM: 200 },   // Ferradura
      { frac: 0.6265, angleDeg: 3.0, widthM: 160 },   // Bico de Pato
      { frac: 0.6629, angleDeg: 4.0, widthM: 180 },   // Mergulho
      { frac: 0.7414, angleDeg: 3.5, widthM: 90 },    // Junção
      { frac: 0.8375, angleDeg: 6.0, widthM: 160 },   // Arquibancadas
    ],

    // ── Per-circuit data (this def is its single home; the engine reads it off the built def) ──
    // sectors: sector splits as RACING-LAP fractions (post startFrac/reverse).
    // turns: one apex per corner in the FIA 2026 event-map numbering ("2026 São Paulo
    // Grand Prix - Competition Notes - Circuit Map, Pit Lane Drawing, Emergency Exits
    // Map and Red Zone", T1..T15), turns[0] = FIA T1, each at the built curvature
    // peak: T1/T2 Senna S, T3 Curva do Sol, T4/T5 Descida do Lago, T6/T7 Ferradura,
    // T8 Laranjinha, T9 Pinheirinho, T10 Bico de Pato, T11 Mergulho (one FIA number
    // for the double-apex dip), T12 Junção, T13/T14 Subida dos Boxes, T15 the left
    // kink on the main straight. The mild right kink at 0.5985 between T9 and T10 is
    // unnumbered. Never fmap'd — tools/track/rotate-markings.cjs re-seats turns when
    // the start line moves.
    sectors: [0.2740, 0.7216],   // FIA 2026 event-map lines on the built lap (#14782)
    otDetectFrac: 0.746,   // OVERTAKE detection line, FIA 2026 map: 20 m after T12 (#14782)
    turns: [0.0654, 0.0896, 0.1167, 0.3137, 0.3557, 0.4547, 0.4865, 0.5285, 0.5528, 0.6275, 0.6639, 0.7414, 0.7722, 0.8375, 0.9113],
    // FIA 2026 pit-lane drawing + circuit map: the pit lane and garages sit on
    // the INSIDE of the anticlockwise lap, the driver's LEFT on the main straight
    // (the engine default is +1 = right). scenery/interlagos.js keys its paddock
    // and main stands off the same side (PIT / STAND).
    pit: { side: -1 },
    furniture: { tree: "palm",  fol: [0.26, 0.48, 0.20], lamp: "none", lc: [1.0, 0.86, 0.58], sparse: true },  // warm subtropical
    kit: { marshal: "cabin",     rail: "armco",       fence: "mesh",      tyre: "tecpro",  board: "panel",     gantry: "box",        camera: "lattice",   hoarding: "panel" },
    standSet: ["concrete", "sandstone", "terracotta"],  // sun-bleached tropical concrete, not three greys
    // Real centreline: OSM trace (bacinger/f1-circuits, ODbL) — [x,z] metres,
    // recentred, one lap, open loop. tools/track/import-circuit-path.mjs regenerates it.
    path: { len: 4298, pts: [[267.1,-228.2],[208.4,-455],[202.2,-478.9],[196,-492.6],[181.9,-513.5],[174.7,-519.4],[164.3,-523.7],[154,-523.8],[142.7,-521.4],[136.7,-518.3],[118.4,-501.4],[100.6,-481.6],[93.5,-476.4],[84.3,-473.2],[75.1,-472.6],[61.6,-477],[33.1,-494.4],[10.4,-503.8],[-6.4,-508.1],[-21.8,-510.1],[-35.8,-510.9],[-56.5,-508.4],[-72.3,-505],[-91.8,-498],[-110,-487.4],[-128.1,-473.3],[-142.7,-458],[-154.2,-441.6],[-162.7,-426.3],[-169.9,-409.1],[-197.8,-316.9],[-209.6,-270.7],[-229.8,-192.3],[-254.5,-92],[-297.8,72.2],[-313.4,131.5],[-324.4,173],[-329.5,192.4],[-331.4,204.6],[-330.2,216],[-327.4,223.8],[-321.1,233],[-309.9,240.8],[-296.9,246.3],[-278,250.2],[-221.6,261.3],[-199.6,263.7],[-186,262.7],[-169.3,260.4],[-153.5,255.7],[-139.5,247.5],[-126.2,239.7],[-113,228.8],[-100.2,214.7],[-82.8,192.6],[-25.5,115.4],[8.1,67.8],[36.7,27.1],[68.1,-14],[84.7,-36.9],[97.4,-54.1],[106.3,-63.9],[116.2,-70],[130.2,-75],[145.7,-77],[169,-76.5],[184.4,-73.9],[196.8,-70],[207.8,-65],[226.6,-54.8],[236,-46.5],[242.2,-38.2],[248.3,-26.3],[252.8,-10.2],[258.5,13.6],[263.2,35.3],[269.6,75.3],[270.8,91.9],[270.5,108.7],[266.5,121.5],[260.1,127.9],[255.6,130.2],[250,132.1],[242.3,133],[234.3,131],[225.8,127.7],[203,110.4],[193.8,104.9],[186.7,101.9],[179,100.4],[172,99.8],[164.3,100.8],[153.7,104.7],[141.1,115],[134.1,125.5],[130.3,136.9],[129.7,146.7],[131.2,158],[135.5,166.9],[145.3,181.3],[154.2,190.1],[185.5,220.7],[201.6,239.2],[212.7,255.6],[220.7,277.6],[226.9,304.9],[229.8,321.5],[231.3,336.4],[230.3,348.6],[225.5,357],[221.5,362],[215.1,364.1],[209.8,365.4],[203,364.3],[195,361.1],[156.8,317.6],[123.8,281.2],[118.1,276.5],[105.8,267.9],[94.4,262.9],[85.1,260.2],[73.5,258.3],[62.8,257],[50.5,256.9],[31.1,259.7],[16.4,264.5],[0.7,273.5],[-15.2,286.4],[-24.1,298.1],[-33.6,311.2],[-59,351.1],[-87,398],[-118.7,449.2],[-120.7,455.2],[-121.2,462.3],[-119.3,469.3],[-115.6,476.9],[-108.6,483.4],[-92,492.1],[-67.8,500.9],[-18.8,519.3],[-9.2,521.9],[3,523.8],[27.7,521.1],[49.3,517.4],[96.6,507.3],[112.3,502],[143.5,489],[158.9,482.2],[195.6,462.4],[210.1,452.5],[222.6,441.4],[235.2,429.7],[245.5,417.6],[254.7,403.4],[263,385.3],[269.8,366],[280.4,326.5],[291.9,276.8],[299.5,230],[312.7,180.1],[321.1,142.6],[328.5,116.6],[330.9,97.7],[331.4,72],[330,41.6],[326.6,18.8],[320.9,-7.8],[311,-46],[282.2,-167.1]] },
  }
  );
})();
