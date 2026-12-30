/* Apex 26 — AUTÓDROMO DO ESTORIL circuit definition (data only).
   Retired circuit (`classic: true`): last Portuguese GP 1996.
   Geometry from the OSM trace in `path` below. */
(function () {
  "use strict";
  (window.TrackDefs = window.TrackDefs || []).push(
  {
    id: "estoril",
    revision: 2,
    classic: true,
    // Upstream pt-1972 already runs clockwise, matching the racing direction.
    reverse: false,
    // The pit straight is Estoril's long one, famous for the slipstreaming drag
    // to the line, and the trace's first vertex opens it.
    // Start/finish line. Snapped to the real one: v0 convention; T1 measured RIGHT, matches the real T1.
    // A start line is always on a straight: docs/tracks/START-LINES.md.
    startFrac: 0.0000,
    // No sceneryStartFrac — see the note above the pit block in js/circuits/scenery/estoril.js.
    name: "ESTORIL",
    gp: "Portuguese GP",
    country: "Portugal",
    night: false,
    theme: "green",
    lengthKm: 4.163,  // operator’s 11-corner Tanque layout; the smoothed game trace builds 4.138 km
    tyreSeverity: 0.98,  // Historic Portuguese permanent; near-neutral
    baseHW: 7,
    // The pit complex on the driver's right; the official 30-box terrace is its building (scenery/estoril.js),
    // so the engine builds no generic garage shell here (docs/SCENERY-API.md, `pit.building`).
    pit: { side: 1, building: "estoril-pit-terrace" },
    sceneryCoordinates: "racing",
    terrainOuter: 110,
    dressingExclusions: [
      { kinds: ["foliage"], s0: 0.92, s1: 0.10 },
      { kind: "foliage", s0: 0.34, s1: 0.46 },
    ],
    pal: {
      zenith:        [0.24, 0.46, 0.78],
      horizon:       [0.82, 0.82, 0.76],
      sun:           [1.0,  0.96, 0.82],
      sunColor:      [1.0,  0.95, 0.80],
      ambientSky:    [0.54, 0.56, 0.60],
      ambientGround: [0.32, 0.29, 0.22],
      fogColor:      [0.80, 0.80, 0.76],
      fogDensity:    0.0030,
      grass:         [0.31, 0.40, 0.20],
      runoff:        [0.62, 0.52, 0.38],
      sunDir:        [0.40, 0.70, 0.30],
    },
    // Centreline heights use the Tanque SRTM terrain bake.
    hwZones: [
      { s0: 0.190, s1: 0.230, hw: 6.0, ease: 0.012 },
      { s0: 0.480, s1: 0.520, hw: 6.0, ease: 0.012 },
      { s0: 0.760, s1: 0.800, hw: 6.1, ease: 0.012 },
    ],
    bankZones: [
      { turn: 1, angleDeg: 3.5, widthM: 110 },  // re-seated frac 0.075 (was 158 m off any apex)
      // The long left hairpin at the top of the climb (turns[5] = T6;
      // was turn: 7 when the table split it into three apexes).
      { turn: 6, angleDeg: 3.0, widthM: 110 },
      // Parabolica Ayrton Senna — the long final right onto the pit straight.
      // ANCHORED BY TURN, not frac: authored 0.900 compensates to engine 0.7562,
      // which is the entry of the left before it (R 161 m), one corner early — and the re-seat guard
      // (bankingProfile, js/track/core/surface.js) deliberately leaves it there because it IS on a corner, so nothing
      // caught it. `turn:` resolves straight off the curated apex table and
      // cannot drift when the start line moves again.
      { turn: 11, angleDeg: 5.0, widthM: 200 },  // turns[10] (was turn: 14 before the duplicates were folded)
    ],

    // ── Per-circuit data (this def is its single home; the engine reads it off the built def) ──
    // sectors/turns: turn apexes as RACING-LAP fractions (post startFrac/reverse),
    // never fmap'd — tools/track/rotate-markings.cjs re-seats turns when the start
    // line moves. No FIA document exists for Estoril's F1 era (1984-1996).
    // LAYOUT THIS TRACE FOLLOWS (measured 2026-11-10 against the operator's own
    // circuit outline, https://www.circuito-estoril.pt/wp-content/uploads/2023/02/cover-track.png,
    // and its technical data, https://www.circuito-estoril.pt/dados-tecnicos/ :
    // 4,182.72 m centreline, 13 corners): the post-2000 Curva 1 and Parabolica,
    // but NOT the Gancho/Variante hook between the top right-hander and the
    // Parabolica — the trace takes the straight Tanque line there (one fast
    // right, turns[8]). That is neither the 1984-1996 F1 layout nor the 13-corner
    // GP layout; the operator’s 2025 ANPAC Tanque map gives 4.163 km and 11 turns.
    // Built lap 4,138 m.
    // turns: ONE apex per physical corner of THIS centreline (11), lap order, each
    // at its curvature peak. The operator publishes a corner count and a width
    // table by corner number but no numbered map, so these indices are our own
    // sequence, NOT official corner numbers (names other than Curva 1-3 and the
    //   Parabolica unverified):
    //   T1 Curva 1 (R)  T2 Curva 2 (R)  T3 Curva 3 hairpin (R)  T4 hairpin (L)
    //   T5 climb kink (R)  T6 hairpin (L)  T7 hairpin at the foot of the
    //   descent (R)  T8 top right-hander (R)  T9 Tanque line (R, ~31 deg;
    //   operator history: the 1994 Variante replaced the curva do Tanque)  T10 left
    //   before the Parabolica (L)  T11 Parabolica Ayrton Senna (R).
    // T11 (0.8225) is the Parabolica, a 337 m constant-radius right (R 122 m
    // at its middle, 69 m at its tightest kink at 0.8605). Seated at the
    // CURVATURE-WEIGHTED CENTROID rather than the kink: the kink is 28 m from the
    // straight and would mark the exit, not the corner. The straight it leads
    // onto is 1019 m to T1's apex against the operator's 985.686 m main straight.
    sectors: [0.334, 0.665],  // ~1/3 and ~2/3, each snapped to the nearest straight (2026-10-04) — not FIA-published splits
    turns: [0.1132, 0.1750, 0.2321, 0.2882, 0.3685, 0.4923, 0.6122, 0.6905, 0.7379, 0.7631, 0.8225],
    furniture: { tree: "broad", fol: [0.29, 0.36, 0.19], lamp: "none", sparse: true, treeCrown: "vase" },  // grey-olive cork oak between the parasol pines
    barrier: { a: [0.10, 0.40, 0.22], b: [0.82, 0.16, 0.16], c: [0.94, 0.80, 0.18], night: [0.18, 0.18, 0.22], tyre: [0.10, 0.40, 0.22] },   // tyre: the strap on the generic corner stacks (#15315)
    kit: { marshal: "cabin",     rail: "armco",       fence: "mesh",      tyre: "stack",   board: "trivision", gantry: "box",        camera: "scaffold",  hoarding: "panel" },
    standSet: ["scaffold", "terracotta", "pastel"],  // period tube stands + one masonry terrace
    // Estoril: Atlantic resort town — whitewash and terracotta, low and bright.
    // cityStyle: neon / dayPal name TrackSceneryData.NC / .DC colours
    cityStyle: { neon: ["white", "gold", "teal", "rose"], bias: 0.12, fh: [8, 16], bh: [12, 26],
                 kinds: ["setback", "chevron", "hall", "podium", "dome", "tiered"], neonKinds: [], tone: { n: [0.21, 0.20, 0.18], d: [0.86, 0.82, 0.72] },
                 dayPal: ["white", "cream", "peach", "terra", "sand", "paleblue", "pink"] },
    // Real centreline: OSM trace (bacinger/f1-circuits, ODbL) — [x,z] metres,
    // recentred, one lap, open loop. tools/track/import-circuit-path.mjs regenerates it.
    // Autódromo do Estoril — Estoril. Upstream pt-1972, stated 4349 m, projected 4171 m, trace winding CCW.
    path: { len: 4171, pts: [[-61.9,-156.5],[107.3,-532.1],[117.6,-538.4],[128.6,-543.8],[139.5,-541.5],[149.5,-533.6],[184.2,-476.9],[247.2,-421.3],[298,-380.5],[308.4,-367.6],[312.1,-355.7],[310.5,-338.9],[285.1,-253.4],[252.4,-159.8],[244.1,-149.1],[231,-143.3],[214.7,-145.1],[200.7,-153.3],[190.9,-167.5],[187.8,-184.8],[191.2,-216.5],[216.6,-322],[215.3,-335.5],[213.2,-346.8],[204.1,-359.6],[190.7,-366.7],[179.4,-369.1],[162.6,-367],[149.4,-358.2],[139.9,-344.9],[135.6,-331.8],[88.8,-102.1],[84.5,-92],[76.3,-81.3],[-208.1,278.8],[-213.9,292.6],[-214.9,304.6],[-210.8,315.5],[-201.6,329],[-192.4,336.4],[-176.2,342.8],[-159.3,345.8],[-142.2,345.8],[-128.2,342.8],[-112.2,335.8],[-99.7,326.6],[110,65.1],[120.5,58.9],[135.2,55.6],[146.5,56.5],[159.1,60.2],[168.2,66.8],[178.4,77.6],[185.4,92.6],[190.3,109.1],[215.1,318.2],[214.7,331.3],[212.3,344.3],[207.1,357.9],[193.9,371.8],[174.4,384.7],[117.4,406.4],[46.7,426],[14.9,425.1],[-44.1,407.3],[-61.2,406.8],[-75.2,413.3],[-86.9,430.4],[-109.2,492.5],[-122.6,510.9],[-143.8,528],[-164.6,539.1],[-195.5,544],[-220.9,540],[-249.6,528.9],[-272.6,512.1],[-291,491],[-302.9,470.8],[-310.2,442.7],[-312.1,420],[-308.8,393],[-299.2,367.3]] },
  }
  );
})();
