/* Apex 26 — DIJON scenery (data only), split out of js/circuits/dijon.js.
   LAZY_SCENERY (tools/manifest.cjs): no <script> tag.

   Real dressing for Circuit Dijon-Prenois, from docs/tracks/dijon.md §4.
   Block -> brief row:
     1  palette + guarded helpers     (§2 warm dry Burgundy, pale limestone)
     2  s=0.005 +1  pit garage row, race control, stores, pit wall, hoarding
     3  s=0.020 -1  main grandstand, base hoarding, camera tower, timing boxes
     4  s=0.055 +1  paddock: motorhomes, transporters, service boxes, apron
     5  s=0.105 -1  bare outfield: close armco, stock fence, billboard pair
     6  s=0.160 -1  spectator hill + upper terrace, hedge, isolated trees, farm
     7  s=0.210 +1  Double Droite de Villeroy (T1) inside: tyre wall, marshal post, billboard
     8  s=0.240 -1  Villeroy outside: run-off patch, armco, hill, horizon ridges
     9  s=0.300 +1  Combe de Pouilly drop: cut limestone ridges, hedge, trees
    10  s=0.365 -1  open valley: hedgerow fields, vineyard, hamlet, tree clumps
    11  s=0.420 +1  the long left (built 0.410-0.454): armco, tyre wall, timing boxes
    12  s=0.545 +1  esses: limestone spoil, hedge run, marshal, armco, gravel
    13  s=0.645 +1  Virage de la Bretelle: tyre wall, armco, camera tower
    14  s=0.846 -1  Parabolique outside (long right s 0.805-0.887): armco, tyre wall, hoarding, bank
    15  s=0.760 +1  inside of the s 0.716-0.748 right — deliberately empty
    16  s=0.880 +1  paddock entrance: apron, truck park, buildings, hedge, gate
    17  s=0.950 -1  approach to the line: second grandstand, support paddock
    18  lap-wide  continuous armco, marshal chain, ISOLATED hillside trees,
                  hedgerow field boundaries, crop-field patchwork, vineyard
                  blocks and scattered farmsteads (§6 open hillside, not forest)

   Everything set back past the front row goes through the spotClear/runClear
   guards below: the lap is only 3.8 km, so a far-side prop placed on a raw
   distance sweeps across another part of the circuit and is guard-dropped.
   Landforms stay SHORT and well-sited for the same reason. */
"use strict";
(window.TrackScenery = window.TrackScenery || {})["dijon"] =
  function (api) {
      const { mountain, n, hash, every, anchor, onTrack, terrainYAt, groundAt,
        tree, bush, hedge, building, grandstandEx, spectatorHill,
        guardrail, fence, tyreWall, marshalPost, cameraTower,
        billboard, sponsorHoarding, groundPatch, ridge,
        modelGroup, seat, vadd, MAT, floodMast, landmarkKit, track, ds, addBox } = api;

      // 1. PALETTE — dry summer Burgundy. Pale limestone, bleached grass,
      //    hedgerow much darker than the open slope. Nothing here is glossy:
      //    the facility is spartan and everything else is farmland.
      const { K } = api;            // the contract's frac -> node index (normalised for negatives)
      // Wall and board colours (#15315): French blue, white and red, in blocks of 24 m or more with bare steel between.
      const BOARDS = [[0.12, 0.26, 0.60], [0.93, 0.92, 0.90], [0.80, 0.16, 0.16], [0.62, 0.63, 0.65]].flatMap((c) => [c, c, c]);
      const RAIL_ADS = { h: 1.0, step: 12, style: "barrierTop", palette: BOARDS };   // boards bolted on the armco
      const LIME   = [0.82, 0.78, 0.66];   // exposed limestone cutting
      const LIME2  = [0.86, 0.82, 0.70];   // fresh spoil, brighter
      const GRAVEL = [0.74, 0.71, 0.61];   // hardstanding / run-off
      const ASPH   = [0.30, 0.30, 0.31];   // paddock access road
      const HEDGE  = [0.17, 0.29, 0.13];
      const HEDGE2 = [0.20, 0.33, 0.16];
      const FOL    = [0.24, 0.37, 0.19];
      const FOL_D  = [0.19, 0.31, 0.15];
      const FOL_L  = [0.31, 0.43, 0.22];   // poplar / willow, lighter crown
      const FOL_Y  = [0.35, 0.41, 0.21];   // sun-bleached crown
      const FOLS   = [FOL, FOL_D, FOL_L, FOL_Y];
      const SLOPE  = [0.33, 0.38, 0.23];   // dry grass hillside
      const MEADOW = [0.37, 0.44, 0.25];   // watered meadow, greener
      const WHEAT  = [0.75, 0.68, 0.40];   // standing cereal
      const STUB   = [0.66, 0.60, 0.37];   // cut stubble
      const PLOUGH = [0.38, 0.31, 0.24];   // turned earth
      const RAPE   = [0.78, 0.73, 0.31];   // late rapeseed, the colour accent
      const VINE   = [0.27, 0.35, 0.19];   // vine rows
      const VINE_E = [0.46, 0.40, 0.31];   // earth between the rows
      const ARMCO  = [0.78, 0.78, 0.80];
      const CAP    = [0.86, 0.32, 0.15];   // tyre-wall caps
      const WALL   = [0.87, 0.86, 0.82];   // rendered blockwork
      const FARM1  = [0.80, 0.76, 0.65];   // rendered farmhouse
      const FARM2  = [0.72, 0.68, 0.57];   // weathered render
      const STONE  = [0.69, 0.66, 0.57];   // rubble-stone barn
      const STONE2 = [0.62, 0.59, 0.50];
      const STEEL  = [0.60, 0.62, 0.66];
      const WOOD   = [0.45, 0.37, 0.27];   // post-and-rail stock fence
      const GLASS  = [0.34, 0.42, 0.46];
      const FARMW  = [FARM1, FARM2, STONE, STONE2];

      // Ridge takes WORLD x/z, so resolve the spot off an anchor first.
      const ridgeAt = (s, side, dist, ang, len, w, h, col) => {
        const a = anchor(K(s), side, dist);
        const x = a.c[0], z = a.c[2];
        // null off the ribbon: 0 - 1.5 floated both ridges ~22 m (#7292). Raw on purpose:
        // a landform past the grid, not a foot; groundAt would count 4 (#7874).
        const gy = terrainYAt(x, z);
        ridge(x, z, (gy != null ? gy : a.c[1]) - 1.5, ang, len, w, h, col);
      };

      // DRAPE — terrain-fitted flat decals: api.drape / api.drapeRun (engine,
      // js/track/scenery/models.js drapeKit). One-height boxes left Dijon's crop
      // fields and vine rows up to 20 m under the hillside. Residue classes
      // here: crop field 0 / 0.09 (alternating per field), vine earth 0.03,
      // vine rows 0.06.
      const { drapeRun } = api;

      // --- guards ------------------------------------------------------
      // 3.8 km of lap means the far side of the circuit is only ~120 m away
      // across the infield. Anything placed past the front row is checked
      // against the road before it is emitted, so nothing needs a guard drop.
      const spotClear = (s, side, dist, r) => {
        const a = anchor(K(s), side, dist);
        return !onTrack(a.c[0], a.c[2], r);
      };
      const runClear = (s0, s1, side, gap, r) => {
        for (let i = 0; i <= 4; i++)
          if (!spotClear(s0 + (s1 - s0) * (i / 4), side, gap, r)) return false;
        return true;
      };
      const hedgeRun = (s0, s1, side, gap, h, col) => {
        if (runClear(s0, s1, side, gap, 12)) hedge(s0, s1, side, gap, h, col);
      };
      const fenceRun = (s0, s1, side, gap, h, col) => {
        if (runClear(s0, s1, side, gap, 11)) fence(s0, s1, side, gap, h, col);
      };
      const treeAt = (s, side, dist, h, col) => {
        if (spotClear(s, side, dist, 11)) tree(K(s), side, dist, h, col);
      };
      const bushAt = (s, side, dist, col) => {
        if (spotClear(s, side, dist, 8)) bush(K(s), side, dist, col);
      };
      const buildAt = (s, side, dist, w, h, d, opts) => {
        if (spotClear(s, side, dist, Math.max(w, d) * 0.6 + 11))
          building(K(s), side, dist, w, h, d, opts);
      };
      // Crop field. w is across-track, d along it; the guard radius covers
      // the footprint so a field never lies over the far side of the road.
      // Residue classes every 0.045 m across five slots so neighbouring
      // parcels cannot share a top plane (#3348 flatCoplanar field×field).
      // Keep widen: without it adjacent along() slabs share side faces and
      // grow the (non-flat) coplanar baseline.
      let fieldSeq = 0;
      const field = (s, side, gap, w, d, col) => {
        if (spotClear(s, side, gap, Math.max(w, d) * 0.5 + 8))
          drapeRun(s, side, gap, [w, 0.13, d], col, 0.045 * (fieldSeq++ % 5), null, { widen: 0.16 });
      };
      // Vine rows: thin strips stepping away up the slope, on their own
      // earth block, so the block reads as a planted parcel at distance.
      // The rows STAND 0.9 m proud: as groundPatch slabs their 0.9 m ran from
      // grade DOWN (a groundPatch top sits at the ground), so every row was a
      // buried decal, 130 of them wholly under the slope. The earth block now
      // spans the rows it carries (it began half a parcel out).
      // Earth residue 0.03 → 0.11 so it cannot nearly-plane with row tops at
      // 0.06 (coplanar-audit vineyard earth×row, #3348).
      const vineyard = (s, side, gap, rows, len, step, onEarthBed = true) => {
        if (!spotClear(s, side, gap + (rows * step) / 2, len * 0.5 + 10)) return;
        if (onEarthBed) drapeRun(s, side, gap - 3, [rows * step + 6, 0.12, len + 8], VINE_E, 0.11);
        for (let i = 0; i < rows; i++)
          drapeRun(s, side, gap + i * step, [2.6, 0.3, len], VINE, 0.06, len + 8, { h: 0.9 });
      };
      // A short line of poplars along a farm lane — five trees, never a rank.
      const poplarRow = (s, side, dist, count, step) => {
        for (let i = 0; i < count; i++)
          treeAt(s + i * step, side, dist, 12.0 + hash(i * 17 + 3) * 3.0, FOL_L);
      };
      // Limestone outcrop. SHORT only: a long infield landform on a 3.8 km
      // lap sweeps across the far side of the circuit and is guard-dropped.
      const outcrop = (s, side, dist, ang, len, w, h, col) => {
        if (spotClear(s, side, dist, len * 0.45)) ridgeAt(s, side, dist, ang, len, w, h, col);
      };
      // Burgundy farmstead: house + barn + shelter trees, each mass seated on
      // its own terrainYAt sample. No yard pad — a 24 m slab on this hillside
      // buried up to 5.5 m (ground-audit) and shared a bottom plane with the
      // house/barn (flatCoplanar). Barn is gapped along t so walls never kiss.
      // House + barn bodies, then their roofs (each prism ON its body top):
      // the landmarkKit farm family (#7874 m3).
      const ferme = (stage, b, foot, hs, hc, barn, bs, bc) => landmarkKit &&
        landmarkKit.farmstead(stage, {
          basis: b, mat: MAT.STONE, roofMat: MAT.ROOF,
          buildings: [
            { center: foot, size: hs, color: hc,
              roof: { size: [hs[0] + 0.3, 1.4, hs[2] + 0.3], color: [0.42, 0.28, 0.22] } },
            { center: barn, size: bs, color: bc,
              roof: { size: [bs[0] + 0.3, 1.2, bs[2] + 0.3], color: [0.38, 0.26, 0.20] } },
          ],
        });
      const farmstead = (s, side, dist, seed, opts) => {
        const h = hash(seed), h2 = hash(seed * 7 + 3);
        if (!spotClear(s, side, dist, 26)) return;
        const a = anchor(K(s), side, dist);
        const foot = a.c.slice();
        const gy = groundAt(foot[0], foot[2]);
        if (gy != null) foot[1] = gy + 0.05;
        const b = [a.r, a.u, a.t];
        const wall = FARMW[Math.floor(h * 4) & 3];
        const barnW = FARMW[(Math.floor(h2 * 4) + 2) & 3];
        const hw = 8 + h * 3, hh = 4.6 + h * 1.4, hd = 7 + h2 * 3;
        const bw = 6 + h2 * 2.5, bh = 3.8, bd = 12 + h * 4;
        const id = (opts && opts.id) || ("dijon-farm-" + seed);
        const req = !!(opts && opts.required);
        // Barn offset along-track with a clear air gap (half-depths + 2 m).
        const barn = vadd(foot, a.t, (hd + bd) * 0.5 + 2.2);
        const barnGy = groundAt(barn[0], barn[2]);
        if (barnGy != null) barn[1] = barnGy + 0.05;
        modelGroup(id, {
          center: vadd(foot, a.u, Math.max(hh, bh) * 0.55),
          size: [Math.max(hw, bw) + 8, Math.max(hh, bh) + 6, hd + bd + 14],
          basis: b,
        }, (stage) => ferme(stage, b, foot, [hw, hh, hd], wall, barn, [bw, bh, bd], barnW),
        req ? { required: true } : undefined);
        treeAt(s - 0.005, side, dist - 15, 8.4 + h * 3.0, FOLS[Math.floor(h * 4) & 3]);
        treeAt(s + 0.009, side, dist + 3, 7.2 + h2 * 3.4, FOLS[(Math.floor(h2 * 4) + 1) & 3]);
        bushAt(s + 0.002, side, dist - 8, FOL_D);
      };

      // 2. PIT BUILDING (the engine's garage row, +1) — the long low flat-roofed
      //    box row of the official 2015–16 pitbuilding (phase 2: "boxes and new
      //    reception areas"); 44 numbered boxes in one line from pit exit to
      //    pit entry (PCCF 2024 pit allocation sheet). Docs §4: spartan, no
      //    grandstand above it.
      //    It IS the pit building (`def.pit.building`): the engine keeps the
      //    lane, the twelve team bays and their door frames and drops its own
      //    garage shell, so this stands ON the bay row, read off `track.pit`
      //    — its lane face 0.6 m behind the garage line (the lane's keep-out
      //    is 0.3 m), hollow over the bays (their rooms show through the
      //    engine's doors). One module a bay: roof slab, back wall, paddock
      //    door; each takes the straight's own pitch (the row climbs 2.8 m).
      //    Past the last bay it runs on as six shut boxes on its own 10 m
      //    module (the row's 132 m is not the real 44 boxes), ending within
      //    5 m of where its exit end stood before, 24 m short of race control
      //    — so `pit.raceControl: false`: the generic block's ground is its.
      {
        const P = track.pit, row = P.row, L = track.total, S = P.side, G = P.off.workOut;
        const arc = (s) => ((s % L) + L) % L;
        const F = 0.6, BACK = 13.0, WALL_T = 0.3, EAVE = 0.6, TOP = 5.3, SLAB = 0.32;
        const MOD = 10, SHUT = 6, DOOR_W = 7.2, DOOR_H = 3.8, SEP = 0.03;
        const ROOF = [0.55, 0.56, 0.58], DOORS = [[0.22, 0.23, 0.24], STONE];
        const sA = row.s0 - WALL_T - EAVE, sShut = row.s1 + 0.1;
        const LEN = arc(sShut - sA) + SHUT * MOD + EAVE;
        // A frame ON the garage line at arc s: origin on the pit floor, pitched
        // with the straight. x runs back from the garage line, y up, z along.
        const frame = (s) => {
          const kf = arc(s) / ds, k = Math.round(kf), a = anchor(k, S, G);
          const o = vadd(vadd(a.c, a.t, (kf - k) * ds), a.u, 0.33), b = [a.r, a.u, a.t];
          return { b, at: (x, y, z) => vadd(vadd(vadd(o, a.r, S * x), a.u, y), a.t, z) };
        };
        const mid = frame(sA + LEN / 2);
        const garages = (stage) => {
          const slab = (f, x0, x1, y0, y1, z0, z1, col) =>
            addBox(stage, f.at((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2), [x1 - x0, y1 - y0, z1 - z0], col, f.b);
          // How far the ground lies under the floor along a wall line: the
          // pad is level under the bays and falls 2 m behind the shut boxes.
          const footing = (f, x, z0, z1) => {
            let drop = 0;
            for (let z = z0; z <= z1 + 0.01; z += (z1 - z0) / 6) {
              const p = f.at(x, 0, z), g = groundAt(p[0], p[2]);
              if (g != null) drop = Math.max(drop, p[1] - g);
            }
            return -(drop + 0.4);
          };
          // Over the engine's bays: every other module steps 3 cm up and back
          // so no two roofs or back walls share a plane (the engine's own rule).
          const boxes = row.boxes, half = row.pitch / 2;
          for (let i = 0; i < boxes.length; i++) {
            const f = frame(boxes[i].s), lift = (i & 1) * SEP, z0 = i ? -half : -half - WALL_T;
            slab(f, F, BACK + WALL_T + EAVE, TOP + lift, TOP + SLAB + lift, i ? z0 : z0 - EAVE, half, ROOF);
            slab(f, BACK + lift, BACK + WALL_T + lift, footing(f, BACK + WALL_T, z0, half), TOP + lift, z0, half, WALL);
            slab(f, BACK + 0.15, BACK + WALL_T + 0.12 + lift, 0, DOOR_H, -DOOR_W / 2, DOOR_W / 2, DOORS[i & 1]);
            // The entry end wall, 0.1 m clear of the first bay's room.
            if (!i) slab(f, F, BACK, footing(f, BACK, z0, -half), TOP, z0, -half, WALL);
          }
          // The shut boxes: one mass footed below the falling ground, a pier
          // closing the last bay's flank, a door a box on the lane face (the
          // paddock falls 2 m behind them, so no door on that one).
          const run = SHUT * MOD, f = frame(sShut + run / 2), h = run / 2;
          const base = footing(f, BACK + WALL_T, -h, h);
          slab(f, F + EAVE, BACK + WALL_T - 2 * SEP, base, TOP - SEP, -h, h, WALL);
          slab(f, F, F + EAVE, base, TOP - SEP, -h, 0.4 - h, WALL);
          slab(f, F, BACK + WALL_T + EAVE, TOP - SEP, TOP + SLAB - SEP, -h, h + EAVE, ROOF);
          for (let i = 0; i < SHUT; i++) {
            const z = (i + 0.5) * MOD - h;
            slab(f, F + EAVE - 0.12, F + EAVE + 0.15, 0, DOOR_H, z - DOOR_W / 2, z + DOOR_W / 2, DOORS[i & 1]);
          }
        };
        modelGroup("dijon-pit-garages", {
          center: mid.at(7.3, 1.2, 0), size: [13.5, 13, LEN + 0.6], basis: mid.b,
        }, garages, { required: true });
      }
      {
        // Race control / video-control annex at the pit-exit end (official
        // 2015 phase-1 priorities: video control room + medical + reception).
        // 20 m out, not 16: the engine's pit complex keeps the exit road to
        // ~18.8 m from the centreline here, so it stands just behind it.
        const a = anchor(K(0.0475), 1, 20);
        const foot = a.c.slice();
        // Seat on the LOWEST of centre + corners: the slope falls ~0.6 m
        // across the 9 x 10 m mass here, and a centre-only seat floated it.
        let gy = null;
        for (const [dr, dt] of [[0, 0], [4.5, 5], [-4.5, 5], [4.5, -5], [-4.5, -5]]) {
          const p = vadd(vadd(foot, a.r, dr), a.t, dt), g = groundAt(p[0], p[2]);
          if (g != null) gy = gy == null ? g : Math.min(gy, g);
        }
        if (gy != null) foot[1] = gy - 0.12;
        const b = [a.r, a.u, a.t];
        // Reserve the building's ground so the lap-wide scatter (§18) plants no tree in it.
        api.indexSolid(0.0475 - 0.0025, 0.0475 + 0.0025, 1, 13, 14);
        modelGroup("dijon-race-control", {
          center: vadd(foot, a.u, 5.0), size: [14, 14, 16], basis: b,
        }, (stage) => {
          seat.box(stage, foot, [9, 7.6, 10], WALL, b);
          stage._mat = MAT.GLASS;
          // Glass band proud of the track face (-4.62: faces at -4.77/-4.47
          // against the mass's -4.5; -4.35 put its outer face ON it).
          seat.box(stage, vadd(vadd(foot, a.r, -4.62), a.u, 5.2),
            [0.3, 3.6, 7.2], GLASS, b);
          stage._mat = MAT.METAL;
          seat.box(stage, vadd(foot, a.u, 7.75), [10.2, 0.35, 11],
            [0.52, 0.54, 0.56], b);
          seat.box(stage, vadd(vadd(foot, a.r, -5.15), a.u, 8.15),
            [0.28, 0.85, 9], STEEL, b);
          stage._mat = 0;
        }, { required: true });
      }
      sponsorHoarding(0.000, 0.046, 1, 12.2, { h: 1.6, step: 12, palette: BOARDS });  // fascia
      guardrail(0.972, 1.000, 1, 8.5, ARMCO);                      // pit wall
      guardrail(0.000, 0.064, 1, 8.5, ARMCO);
      marshalPost(K(0.060), 1, 12);                                // exit end
      groundPatch(K(0.028), 1, 22, [12, 0.14, 62], ASPH);          // service lane
      // Store: the one of the old three that ever shipped (s 0.034; the two
      // beside the bays were always inside the pit complex) stood where the
      // shut boxes now are, so it moves into the gap before race control.
      buildAt(0.0425, 1, 25, 6, 3.4, 7,
        { kind: "hall", wall: STONE, window: GLASS, floor: 1 });

      // 3. MAIN GRANDSTAND (s 0.020, -1, 12) — one open tier on a steel frame
      //    opposite the pits, half-full. shell/crowd are COLOURS: null lets
      //    the emitter pick a livery out of def.standSet. Timing and
      //    commentary boxes sit behind it, then the spectator car park.
      grandstandEx(0.020, -1, 12, 132, null, null,
        { livery: "steel", endWalls: false });
      sponsorHoarding(0.000, 0.056, -1, 10.4, { h: 1.5, step: 12, palette: BOARDS });
      cameraTower(K(0.004), -1, 18, { h: 13, col: STEEL });        // start line
      buildAt(0.012, -1, 34, 8, 4.4, 10,
        { kind: "hall", wall: WALL, window: GLASS, floor: 1 });
      buildAt(0.030, -1, 34, 7, 5.6, 8,
        { kind: "hall", wall: STONE, window: GLASS, floor: 1 });
      field(0.038, -1, 40, 30, 54, GRAVEL);                        // car park
      fenceRun(0.004, 0.058, -1, 52, 2.0, STEEL);
      hedgeRun(0.000, 0.052, -1, 60, 1.9, HEDGE2);
      // Permanent-facility floods: def furniture.lamp is "none", so night relies on
      // registered masts at the pit straight and main grandstand (catalunya idiom).
      if (typeof floodMast === "function") {
        for (const [s, side, gap] of [
          [0.012, 1, 30], [0.034, 1, 34], [0.018, -1, 26], [0.042, -1, 30],
          [0.958, -1, 28], [0.972, -1, 32],
        ]) floodMast(K(s), side, gap, { h: 36, cool: true, pool: false, arms: 2 });
      }

      // 4. PADDOCK BEHIND THE GARAGES (s 0.055, +1, 32) — service boxes on a
      //    pale gravel hardstanding, plus one camera tower overlooking the
      //    straight. Motorhome / transporter rows OMITTED: awning posts buried
      //    0.16–0.42 m into the paddock verge slope (ground-audit @204/@215).
      //    Mosport / Estoril made the same call; apron + service boxes remain.
      groundPatch(K(0.050), 1, 26, [46, 0.16, 120], GRAVEL);
      building(K(0.070), 1, 34, 11, 4.4, 9,
        { kind: "hall", wall: WALL, window: GLASS, floor: 1 });
      building(K(0.080), 1, 30, 8, 3.8, 8,
        { kind: "hall", wall: WALL, window: GLASS, floor: 1 });
      cameraTower(K(0.054), 1, 22, { h: 14, col: STEEL });
      buildAt(0.064, 1, 44, 9, 4.0, 8,
        { kind: "hall", wall: STONE, window: GLASS, floor: 1 });
      buildAt(0.042, 1, 46, 7, 3.6, 7,
        { kind: "hall", wall: STONE2, window: GLASS, floor: 1 });
      fenceRun(0.024, 0.088, 1, 54, 2.1, STEEL);

      // 5. BARE OUTFIELD ALONG THE STRAIGHT (s 0.105, -1, 9) — armco tight to
      //    the edge, a billboard pair angled at the oncoming cars, then open
      //    mown grass. NO tree line: the ground stays readable to the valley.
      //    Depth comes from a stock fence and worked fields, all of them low.
      guardrail(0.068, 0.152, -1, 9, ARMCO);
      billboard(K(0.096), -1, 12, 10, 3.4, STEEL);
      billboard(K(0.112), -1, 12, 10, 3.4, WALL);
      fenceRun(0.066, 0.156, -1, 15, 1.5, WOOD);
      field(0.082, -1, 42, 40, 60, STUB);
      field(0.118, -1, 46, 44, 66, WHEAT);
      field(0.100, -1, 88, 48, 70, PLOUGH);
      hedgeRun(0.070, 0.132, -1, 68, 1.8, HEDGE);

      // 6. SPECTATOR HILL (s 0.160, -1, 26) — a natural grass terrace, no
      //    structure, where the crowd stands for the run to the first corner.
      //    Hedge boundary behind it, two isolated trees breaking the skyline,
      //    then an upper bank and a farmstead well back off the slope.
      spectatorHill(0.126, 0.196, -1, 24,
        { rows: 6, rise: 1.2, depth: 2.4, density: 0.55, grass: SLOPE });
      hedge(0.120, 0.204, -1, 48, 2.2, HEDGE);
      tree(K(0.138), -1, 54, 9.5, FOL);
      tree(K(0.188), -1, 50, 8.2, FOL_D);
      spectatorHill(0.140, 0.184, -1, 36,
        { rows: 4, rise: 1.1, depth: 2.2, density: 0.30, grass: SLOPE });
      fenceRun(0.118, 0.208, -1, 44, 1.8, WOOD);
      treeAt(0.160, -1, 58, 10.4, FOL_L);
      treeAt(0.206, -1, 62, 7.6, FOL_Y);
      farmstead(0.172, -1, 92, 17);
      // Field pushed past the farmstead yard so the crop drape cannot share
      // a plane with the seated gravel pad (was flatCoplanar farmstead×field).
      field(0.150, -1, 138, 40, 54, WHEAT);
      vineyard(0.196, -1, 84, 5, 46, 7);

      // 7. COURBE DE POUAS (s 0.210, +1, 10) — the fast right closing the
      //    straight, taken over a crest. The inside stays LOW so the corner
      //    disappears over the rise: tyre wall, marshal post, one billboard,
      //    a pale apron and a stock fence. Nothing here breaks the skyline.
      // Villeroy (T1) inside: single short tyre stack (was two abutting runs —
      // flatCoplanar cap×cap @ frac 0.206, #3348).
      tyreWall(0.204, 0.216, 1, 10, CAP);
      marshalPost(K(0.192), 1, 13);
      billboard(K(0.218), 1, 16, 8, 2.8, STEEL);
      guardrail(0.182, 0.244, 1, 11, ARMCO);
      sponsorHoarding(0.190, 0.201, 1, 11, RAIL_ADS);   // bare rail through the tight bend: a 12 m board would stick out past it
      sponsorHoarding(0.2125, 0.2225, 1, 11, RAIL_ADS);
      tyreWall(0.236, 0.244, 1, 11, CAP);
      groundPatch(K(0.212), 1, 17, [14, 0.14, 62], GRAVEL);
      fenceRun(0.180, 0.248, 1, 20, 1.4, WOOD);
      bushAt(0.204, 1, 24, FOL_D);
      bushAt(0.236, 1, 26, FOL_D);

      // 8. OUTSIDE OF POUAS (s 0.240, -1, 22) — wide pale run-off, armco
      //    behind it, a hill rising away and a low ridge on the horizon.
      //    Behind the hill: stock fencing, a stone barn and worked fields.
      groundPatch(K(0.230), -1, 12, [30, 0.16, 110], GRAVEL);
      guardrail(0.194, 0.272, -1, 13, ARMCO);
      spectatorHill(0.214, 0.266, -1, 30,
        { rows: 5, rise: 1.3, depth: 2.4, density: 0.45, grass: SLOPE });
      ridgeAt(0.244, -1, 230, 0.55, 230, 50, 12, SLOPE);
      ridgeAt(0.168, -1, 340, 1.90, 250, 56, 13, [0.30, 0.35, 0.23]);
      fenceRun(0.208, 0.276, -1, 44, 1.8, WOOD);
      buildAt(0.252, -1, 74, 8, 4.6, 18,
        { kind: "hall", wall: STONE, window: GLASS, floor: 1 });
      treeAt(0.226, -1, 66, 9.8, FOL);
      treeAt(0.262, -1, 70, 8.0, FOL_L);
      field(0.238, -1, 110, 50, 70, STUB);
      field(0.274, -1, 96, 40, 56, MEADOW);
      hedgeRun(0.216, 0.286, -1, 88, 1.9, HEDGE);

      // 9. THE DROP TOWARD THE COMBE DE POUILLY (s 0.300, +1, 34) — a CUT
      //    limestone face on the inside, exposed rock rather than grass, with
      //    a hedge along its top and a scattered tree or two. Named Virage de
      //    la Combe on Driver61 / official maps; docs §4 asks for pale
      //    limestone. Wave-6: required modelGroup of short seated cut benches
      //    (a long infield landform on this 3.8 km lap sweeps the far side).
      {
        const a = anchor(K(0.308), 1, 52);
        const foot = a.c.slice();
        const gy = groundAt(foot[0], foot[2]);
        if (gy != null) foot[1] = Math.max(foot[1], gy - 0.2);
        const b = [a.r, a.u, a.t];
        modelGroup("dijon-combe-cut", {
          center: vadd(foot, a.u, 4.0), size: [40, 16, 90], basis: b,
        }, (stage) => {
          stage._mat = MAT.STONE;
          // Three staggered limestone benches with air gaps — flush joins
          // read as flatCoplanar (134 m²). Each on its own footing height.
          const benchHeight = 4.6;
          seat.box(stage, foot, [14, benchHeight, 36], LIME, b);
          const b2 = vadd(vadd(foot, a.t, 32), a.r, 8);
          const g2 = groundAt(b2[0], b2[2]);
          if (g2 != null) b2[1] = g2 + 0.08;
          seat.box(stage, b2, [12, 3.8, 28], LIME2, b);
          const b3 = vadd(vadd(foot, a.t, -30), a.r, 5);
          const g3 = groundAt(b3[0], b3[2]);
          if (g3 != null) b3[1] = g3 + 0.08;
          seat.box(stage, b3, [11, 3.2, 24], LIME, b);
          // Bed the spoil ledge into the main bench by 5 cm.
          seat.box(stage, vadd(vadd(foot, a.r, 2.5), a.u, benchHeight - 0.05),
            [10, 0.55, 28], LIME2, b);
          stage._mat = 0;
        }, { required: true });
      }
      groundPatch(K(0.306), 1, 30, [18, 0.14, 70], LIME);
      // Hedge kept short and offset so it does not self-fold on the curve
      // (was flatCoplanar @295).
      hedge(0.280, 0.320, 1, 58, 2.0, HEDGE);
      tree(K(0.286), 1, 62, 8.6, FOL);
      tree(K(0.332), 1, 66, 7.4, FOL_D);
      bush(K(0.312), 1, 46, FOL_D);
      groundPatch(K(0.280), 1, 26, [12, 0.14, 44], LIME2);
      groundPatch(K(0.334), 1, 28, [14, 0.14, 50], GRAVEL);
      treeAt(0.300, 1, 70, 9.2, FOL_Y);
      bushAt(0.296, 1, 40, FOL_D);
      bushAt(0.328, 1, 42, FOL);
      fenceRun(0.270, 0.344, 1, 44, 1.5, WOOD);

      // 10. OPEN VALLEY ON THE LOW SIDE (s 0.365, -1, 44) — field boundaries
      //     drawn as hedge lines meeting at angles, isolated tree clumps and
      //     a distant ridge. NOTHING TALL: the circuit has to be visible from
      //     across this valley, so the hamlet on the far slope is low, small
      //     and set right back, and the parcels between are crop colour.
      // Valley hedges omitted here — short runs on this fold still self-plane
      // (flatCoplanar). Lap-wide hedgeRun / fenceRun tier covers the parcels.
      // Valley tree clumps — wide spacing so crowns do not share a plane.
      for (const [s, d, h] of [[0.340, 54, 8.8], [0.352, 70, 6.9],
                               [0.370, 82, 9.4], [0.386, 98, 7.2],
                               [0.402, 68, 8.1], [0.418, 76, 6.4]]) {
        tree(K(s), -1, d, h, FOL);
      }
      bush(K(0.358), -1, 50, FOL_D);
      bush(K(0.398), -1, 66, FOL_D);
      ridgeAt(0.368, -1, 300, 0.15, 270, 60, 14, [0.31, 0.36, 0.23]);
      ridgeAt(0.336, -1, 360, 2.10, 250, 58, 12, [0.32, 0.37, 0.24]);
      field(0.348, -1, 58, 34, 48, WHEAT);
      field(0.372, -1, 62, 38, 54, PLOUGH);
      field(0.398, -1, 56, 32, 50, STUB);
      field(0.360, -1, 118, 54, 74, MEADOW);
      field(0.392, -1, 126, 50, 68, WHEAT);
      // 86.1 (was 86): at 86 two of its drapes stood 19 mm apart on the slope and
      // fought from 169 m at near 0.09 (coplanar-audit, #12290).
      vineyard(0.338, -1, 86.1, 6, 52, 7);
      vineyard(0.412, -1, 72, 5, 44, 7);
      // Valley hedges @ gap 132/138 omitted (#3348): on this 3.8 km lap they
      // land on the far-side clip corridor (severe addBox×addBox @ frac 0.466
      // / 0.609). Fence tier + nearer hedgeRuns keep the parcel read.
      fenceRun(0.336, 0.382, -1, 120, 1.5, WOOD);
      fenceRun(0.386, 0.430, -1, 124, 1.5, WOOD);
      // the hamlet across the valley — low roofs only, well back
      buildAt(0.362, -1, 176, 10, 5.2, 9, { wall: FARM1, window: GLASS });
      buildAt(0.368, -1, 188, 8, 4.6, 8, { wall: STONE, window: GLASS });
      buildAt(0.356, -1, 192, 9, 4.2, 16,
        { kind: "hall", wall: STONE2, window: GLASS, floor: 1 });
      buildAt(0.380, -1, 182, 7, 4.8, 7, { wall: FARM2, window: GLASS });
      treeAt(0.366, -1, 168, 9.6, FOL_D);
      treeAt(0.376, -1, 172, 8.2, FOL);
      // Hero farmstead on the valley shoulder — required landmark with a
      // LITERAL modelGroup id (BATCH-01 scans for modelGroup("…")). Burgundy
      // farmland surrounds Prenois (RacingCircuits.info; docs §1/§6). Exact
      // farm names UNCERTAIN — generic ferme silhouette only.
      {
        const s = 0.424, side = -1, dist = 92, seed = 29;
        const h = hash(seed), h2 = hash(seed * 7 + 3);
        if (spotClear(s, side, dist, 26)) {
          const a = anchor(K(s), side, dist);
          const foot = a.c.slice();
          const gy = groundAt(foot[0], foot[2]);
          if (gy != null) foot[1] = gy + 0.05;
          const b = [a.r, a.u, a.t];
          const hw = 8 + h * 3, hh = 4.6 + h * 1.4, hd = 7 + h2 * 3;
          const bw = 6 + h2 * 2.5, bh = 3.8, bd = 12 + h * 4;
          const barn = vadd(foot, a.t, (hd + bd) * 0.5 + 2.2);
          const barnGy = groundAt(barn[0], barn[2]);
          if (barnGy != null) barn[1] = barnGy + 0.05;
          modelGroup("dijon-prenois-ferme", {
            center: vadd(foot, a.u, Math.max(hh, bh) * 0.55),
            size: [Math.max(hw, bw) + 8, Math.max(hh, bh) + 6, hd + bd + 14],
            basis: b,
          }, (stage) => ferme(stage, b, foot, [hw, hh, hd], FARM1, barn, [bw, bh, bd], STONE),
          { required: true });
          treeAt(s - 0.005, side, dist - 15, 8.4 + h * 3.0, FOL_D);
          treeAt(s + 0.009, side, dist + 3, 7.2 + h2 * 3.4, FOL);
          bushAt(s + 0.002, side, dist - 8, FOL_D);
        }
      }
      treeAt(0.352, -1, 96, 10.2, FOL_L);
      treeAt(0.354, -1, 102, 7.8, FOL_D);
      treeAt(0.420, -1, 84, 9.0, FOL_Y);

      // 11. VILLEROY (s 0.420, +1, 12) — the centreline measures LEFT-handed
      //     here (+k, R 52-75 m, falling), so +1 is the OUTSIDE: armco through
      //     both peaks, tyre walls and marshal on the outside, gravel run-off
      //     outside, the timing box set back on the INSIDE (-1). The brief's
      //     "paired rights climbing away" matches the valley rights at
      //     s 0.341-0.370 instead (grade +2.5 %); dressing is NOT moved there
      //     (handedness unverifiable from osm-circuits.json, which holds only a bbox).
      guardrail(0.392, 0.474, 1, 12, ARMCO);
      guardrail(0.392, 0.474, -1, 13, ARMCO);
      tyreWall(0.406, 0.420, 1, 11, CAP);
      tyreWall(0.442, 0.464, 1, 11, CAP);
      marshalPost(K(0.430), 1, 15);
      building(K(0.424), -1, 30, 9, 4.2, 8,
        { kind: "hall", wall: WALL, window: GLASS, floor: 1 });
      buildAt(0.448, 1, 28, 7, 3.8, 7,
        { kind: "hall", wall: STONE, window: GLASS, floor: 1 });
      groundPatch(K(0.436), 1, 22, [12, 0.14, 56], GRAVEL);
      groundPatch(K(0.430), -1, 19, [16, 0.15, 72], GRAVEL);   // inside apron
      fenceRun(0.390, 0.478, 1, 34, 1.6, WOOD);
      fenceRun(0.390, 0.478, -1, 26, 1.6, WOOD);
      marshalPost(K(0.466), -1, 16);
      treeAt(0.410, 1, 48, 9.4, FOL);
      treeAt(0.462, 1, 52, 8.0, FOL_Y);
      bushAt(0.440, 1, 40, FOL_D);
      field(0.424, 1, 72, 34, 46, STUB);
      field(0.458, -1, 62, 36, 50, WHEAT);

      // 12. THE ESSES (s 0.545, +1, 15) — pale limestone spoil on the inside
      //     where the cutting was made, a short hedge run, marshal and armco,
      //     with a second spoil bench and gravel on the outside of the flick.
      // split spoil: ONE 90 m patch here reached the far side of the esses
      // and was guard-dropped, so the cutting spoil is two short benches.
      // Esses: spoil benches only — a hedge through the flick self-folds
      // (flatCoplanar). Boundary comes from the lap-wide hedgeRun tier.
      groundPatch(K(0.532), 1, 15, [22, 0.15, 40], LIME);
      groundPatch(K(0.564), 1, 15, [20, 0.15, 36], LIME);
      ridgeAt(0.552, 1, 40, 0.95, 70, 16, 6.0, LIME);
      marshalPost(K(0.556), 1, 16);
      guardrail(0.500, 0.600, 1, 14, ARMCO);
      guardrail(0.500, 0.600, -1, 14, ARMCO);
      ridgeAt(0.522, 1, 46, 0.70, 52, 12, 4.4, LIME2);
      groundPatch(K(0.576), 1, 18, [16, 0.14, 58], LIME2);
      groundPatch(K(0.532), -1, 18, [18, 0.15, 74], GRAVEL);
      marshalPost(K(0.520), -1, 15);
      fenceRun(0.498, 0.604, 1, 18, 1.6, WOOD);
      bushAt(0.508, 1, 30, FOL_D);
      bushAt(0.566, 1, 28, FOL);
      treeAt(0.540, 1, 58, 9.0, FOL_L);
      treeAt(0.588, 1, 54, 7.6, FOL_D);
      field(0.556, 1, 46, 26, 34, WHEAT);
      // Esses outside plough omitted (#3348) — overlapped lap-wide 0.486/0.524
      // wheat/stubble drapes (flatCoplanar field×field).

      // 13. VIRAGE DE LA BRETELLE (s 0.645, +1, 10) — the left where the
      //     extension rejoins the old circuit. The camera tower on the inside
      //     covers the Parabolique entry beyond it; a marshal hut and a
      //     boundary hedge give the inside some depth without clutter.
      tyreWall(0.632, 0.660, 1, 10, CAP);
      guardrail(0.612, 0.686, 1, 11, ARMCO);
      sponsorHoarding(0.612, 0.660, 1, 11, RAIL_ADS);
      cameraTower(K(0.650), 1, 20, { h: 15, col: STEEL });
      marshalPost(K(0.666), 1, 14);
      tyreWall(0.664, 0.678, 1, 11, CAP);
      buildAt(0.638, 1, 26, 5, 3.2, 5,
        { kind: "hall", wall: STONE, window: GLASS, floor: 1 });
      groundPatch(K(0.648), 1, 16, [14, 0.14, 60], GRAVEL);
      fenceRun(0.610, 0.690, 1, 30, 1.6, WOOD);
      treeAt(0.626, 1, 50, 8.8, FOL_Y);
      treeAt(0.682, 1, 46, 9.6, FOL);
      bushAt(0.658, 1, 36, FOL_D);
      field(0.644, 1, 72, 38, 50, STUB);

      // 14. OUTSIDE OF THE PARABOLIQUE (s 0.846, -1, 18) — deep armco with a
      //     tyre wall at the fastest point, hoarding behind it. Anchored on the
      //     longest sustained RIGHT (R 110-143 m, s 0.805-0.887, measured) that
      //     closes the lap; the shorter right at s 0.716-0.748 keeps its armco only (tri
      //     budget: the tyre wall moved with the corner). The Parabolique
      //     is the 1976–77 extension corner (official history; Wikipedia
      //     3.801 km GP layout); max slope 14 % (circuit site). Docs §4:
      //     spectator hill beyond following the curve. The bank sits at s 0.830:
      //     0.846+ leaves its tiers 2-6 m above falling terrain (ground-audit). Wave-6: required
      //     positive-rake bank modelGroup (spectatorHill alone had no id).
      guardrail(0.684, 0.796, -1, 12, ARMCO);
      guardrail(0.838, 0.852, -1, 12, ARMCO);
      tyreWall(0.830, 0.862, -1, 14, CAP);
      sponsorHoarding(0.806, 0.886, -1, 18, { h: 1.7, step: 12, palette: BOARDS });
      {
        const side = -1;
        const a = anchor(K(0.830), side, 27);
        const foot = a.c.slice();
        const gy = groundAt(foot[0], foot[2]);
        if (gy != null) foot[1] = Math.max(foot[1], gy - 0.15);
        const b = [a.r, a.u, a.t];
        modelGroup("dijon-parabolique-bank", {
          center: vadd(foot, a.u, 4.5), size: [18, 14, 90], basis: b,
        }, (stage) => {
          stage._mat = MAT.CONCRETE;
          // Six rising tiers facing the track — positive rake: rows rise
          // away from the road (side * back). stands probe: slope must be > 0.
          for (let row = 0; row < 6; row++) {
            const rise = 0.55 + row * 1.15;
            const back = 1.2 + row * 2.2;
            seat.box(stage, vadd(vadd(foot, a.r, side * back), a.u, rise),
              [1.4, 0.22, 78 - row * 4], SLOPE, b);
          }
          // Low steel fascia on the track face of the bank.
          stage._mat = MAT.METAL;
          seat.box(stage, vadd(vadd(foot, a.r, side * 0.4), a.u, 0.7),
            [0.35, 1.4, 80], STEEL, b);
          stage._mat = 0;
        }, { required: true });
      }
      fenceRun(0.806, 0.890, -1, 40, 1.8, WOOD);
      buildAt(0.850, -1, 66, 8, 4.0, 15,
        { kind: "hall", wall: STONE2, window: GLASS, floor: 1 });
      treeAt(0.704, -1, 56, 9.2, FOL);
      treeAt(0.752, -1, 60, 10.0, FOL_L);
      treeAt(0.874, -1, 54, 7.8, FOL_D);
      field(0.722, -1, 84, 44, 62, WHEAT);
      field(0.768, -1, 86, 38, 54, MEADOW);
      hedgeRun(0.700, 0.760, -1, 74, 1.8, HEDGE);
      marshalPost(K(0.730), -1, 20);
      marshalPost(K(0.850), -1, 20);

      // 15. PARABOLIQUE INFIELD (s 0.760, +1, 24) — DELIBERATELY EMPTY. The
      //     sweep has to read as width and speed, so this is open grass with
      //     one marshal post on the long radius and a billboard pair.
      marshalPost(K(0.760), 1, 24);
      billboard(K(0.740), 1, 26, 9, 3.0, STEEL);
      billboard(K(0.786), 1, 26, 9, 3.0, WALL);

      // 16. PARABOLIQUE EXIT ONTO THE PIT STRAIGHT (s 0.880, +1, 20) — gravel
      //     apron, paddock-entrance building, hedge screening. Motorhome /
      //     transporter park OMITTED: awning posts buried 0.08–0.39 m
      //     (ground-audit @446/@485) and clipped trees (clip-audit motorhome×tree).
      groundPatch(K(0.880), 1, 20, [34, 0.16, 110], GRAVEL);
      building(K(0.898), 1, 21, 10, 4.6, 9,
        { kind: "hall", wall: WALL, window: GLASS, floor: 1 });
      // Boundary fence only — a long hedge here self-folded (flatCoplanar).
      fence(0.842, 0.920, 1, 34, 2.0, STEEL);
      buildAt(0.916, 1, 24, 7, 4.0, 8,
        { kind: "hall", wall: STONE, window: GLASS, floor: 1 });
      buildAt(0.868, 1, 27, 6, 3.4, 7,
        { kind: "hall", wall: STONE2, window: GLASS, floor: 1 });
      groundPatch(K(0.928), 1, 26, [12, 0.14, 46], ASPH);          // gate road
      field(0.890, 1, 60, 36, 50, STUB);
      treeAt(0.852, 1, 52, 9.4, FOL);
      treeAt(0.926, 1, 48, 8.2, FOL_Y);

      // 17. APPROACH TO THE LINE (s 0.950, -1, 14) — the second, smaller
      //     grandstand opposite the pit exit, hoarding along the guardrail,
      //     camera tower outside and a marshal post at the line. A support
      //     paddock and its gravel apron sit behind the stand.
      grandstandEx(0.950, -1, 14, 88, null, null,
        { livery: "steel", endWalls: false });
      // Gap 10.9 (was 11): the lap-wide gap-12 marshal chain hangs its flag panel
      // at 11.0 m; at 11 the board stood 2 cm off it, fighting from 174 m at near 0.09 (#12290).
      sponsorHoarding(0.900, 0.986, -1, 10.9, { h: 1.5, step: 12, palette: BOARDS });
      cameraTower(K(0.964), -1, 20, { h: 13, col: STEEL });
      marshalPost(K(0.994), -1, 13);
      field(0.944, -1, 40, 30, 58, GRAVEL);
      buildAt(0.930, -1, 38, 8, 4.0, 9,
        { kind: "hall", wall: STONE, window: GLASS, floor: 1 });
      buildAt(0.958, -1, 40, 9, 4.4, 10,
        { kind: "hall", wall: WALL, window: GLASS, floor: 1 });
      // Support-paddock motorhomes omitted — same burial as the main paddock
      // (ground-audit @485). Apron gravel + service boxes remain.
      fenceRun(0.902, 0.990, -1, 50, 2.0, STEEL);
      hedgeRun(0.906, 0.984, -1, 62, 1.9, HEDGE2);

      // 18. LAP-WIDE — continuous armco (Dijon is barriered nearly all the way
      //     round), a marshal chain, and the hillside itself. The trees are
      //     ISOLATED and clumped, never a continuous rank: a dense tree line
      //     would hide the valley the circuit is meant to be seen across.
      for (const side of [-1, 1]) guardrail(0.0, 1.0, side, 11, ARMCO);
      for (let i = 0; i < 10; i++) marshalPost(Math.round((i / 10) * n), -1, 12);

      every(30, (k) => {
        const h = hash(k * 37);
        if (h < 0.50) return;                       // half the slots, no more
        const side = hash(k * 71) < 0.5 ? -1 : 1;
        const dist = 34 + hash(k * 13) * 54;        // well back off the road
        const a = anchor(k, side, dist);
        if (onTrack(a.c[0], a.c[2], 10)) return;
        tree(k, side, dist, 6.8 + h * 5.2, FOLS[Math.floor(hash(k * 91) * 4) & 3]);
        if (h > 0.88) tree(k, side, dist + 8, 5.4 + h * 3.2, FOL_D);  // clump
        if (h > 0.92) tree(k, side, dist - 6, 6.0 + h * 2.4, FOL);
        if (h > 0.80) bush(k, side, dist - 7, FOL_D);
      });

      // Hedgerow field boundaries out on the slope, in short angled runs so
      // they read as farmland edges rather than one continuous screen. Every
      // run is guarded: past ~85 m the far side of this 3.8 km lap is close
      // enough that an unguarded run crosses it and is dropped.
      // Wave-6: thinned — overlapping hedgeRuns shared a plane (flatCoplanar
      // hedgeRun×hedgeRun, 28 spots). Keep one tier of short angled runs.
      // #3348: drop/split runs that saturated clip severe (frac 0.466 / 0.609)
      // and flatCoplanar hedge self-planes (frac ~0.27 / 0.31 / 0.37). Long
      // along() boxes on hillside curves share top faces; short gapped runs
      // stay under the baseline (monza #3374 idiom).
      for (const [s0, s1, side, gap] of [
        [0.062, 0.100,  1, 58], [0.116, 0.158,  1, 74],
        // clip/coplanar corridors cleared — short stubs only away from curves
        [0.228, 0.248,  1, 66],
        [0.480, 0.498, -1, 54],
        [0.590, 0.612, -1, 68],
        [0.666, 0.710,  1, 58],
        [0.794, 0.844, -1, 64],
        [0.328, 0.348, -1, 80],
        [0.140, 0.190,  1, 96], [0.520, 0.568, -1, 58],
        [0.736, 0.782,  1, 64], [0.036, 0.082, -1, 90],
        [0.196, 0.246, -1, 100],
        [0.590, 0.606,  1, 78],
        [0.402, 0.420,  1, 66],
        [0.652, 0.698,  1,  48],
        [0.934, 0.980,  1,  62],
      ]) hedgeRun(s0, s1, side, gap, 1.7 + hash(Math.round(s0 * 1000)) * 0.6,
                  HEDGE2);

      // Second tier: fence-only (was mixed hedge — far hedges punched the
      // clip corridors on this short lap, #3348).
      for (const [s0, s1, side, gap] of [
        [0.048, 0.092,  1, 76], [0.172, 0.216, -1, 118],
        [0.264, 0.312,  1, 104],
        [0.436, 0.480,  1, 112],
        [0.500, 0.546, -1, 86], [0.576, 0.622,  1, 104],
        [0.640, 0.686, -1, 80], [0.788, 0.832,  1, 92],
        [0.842, 0.886, -1, 98], [0.108, 0.150,  1, 124],
        [0.386, 0.428, -1, 134], [0.728, 0.772,  1, 72],
        [0.876, 0.918,  1, 108],
      ]) {
        const h = 1.6 + hash(Math.round(s1 * 1000)) * 0.5;
        fenceRun(s0, s1, side, gap, h * 0.9, WOOD);
      }

      // Worked parcels between the boundaries — the colour variation that
      // makes the far side of a 3.8 km lap read as farmland at distance.
      // Dropped 0.486/0.524@-1 (overlap with esses plough / each other) and
      // 0.466@1 near the 0.41-0.45 left's drapes (#3348 flatCoplanar).
      for (const [s, side, gap, w, d, c] of [
        [0.058,  1,  86, 40, 56, WHEAT], [0.092,  1, 110, 44, 58, STUB],
        [0.130,  1,  86, 38, 52, PLOUGH], [0.188,  1,  78, 36, 50, MEADOW],
        [0.246,  1, 102, 42, 58, WHEAT], [0.292, -1, 108, 44, 60, STUB],
        [0.318,  1,  96, 40, 54, MEADOW],
        [0.586, -1,  92, 40, 56, PLOUGH], [0.620,  1,  88, 38, 52, WHEAT],
        [0.672, -1, 106, 44, 60, MEADOW], [0.714,  1,  94, 40, 54, STUB],
        [0.798, -1,  96, 42, 58, WHEAT], [0.824,  1, 100, 40, 54, PLOUGH],
        [0.866, -1,  88, 38, 52, MEADOW], [0.940,  1,  94, 42, 56, STUB],
        [0.014, -1,  96, 40, 54, PLOUGH], [0.416, -1,  90, 40, 54, MEADOW],
      ]) field(s, side, gap, w, d, c);

      // Vine parcels on the open slope — Burgundy, so the planted blocks are
      // part of the skyline read, but they are low and never continuous.
      for (const [s, side, gap, rows, len, onEarthBed] of [
        [0.086,  1,  68, 5, 44, false], [0.268,  1,  76, 6, 50],
        [0.494,  1,  60, 5, 46], [0.606, -1,  72, 6, 48, false],
        [0.744,  1,  78, 5, 44], [0.836, -1,  70, 6, 50],
        [0.156,  1, 110, 5, 42], [0.680, -1,  90, 5, 46],
      ]) vineyard(s, side, gap, rows, len, 7, onEarthBed);

      // Scattered farmsteads: house, barn, yard and shelter trees. These are
      // the distinct silhouettes that hold the middle distance together.
      // Wave-6: fewer sites (each is a seated modelGroup) — keep the ratchet.
      for (const [s, side, dist, seed] of [
        [0.122,  1,  96,  3], [0.284, -1, 104, 11], [0.478,  1,  92, 19],
        [0.694,  1, 92, 31], [0.816, -1, 108, 37], [0.038,  1, 118, 47],
      ]) farmstead(s, side, dist, seed);
 
 

      // Isolated field sheds and stone barns — single distinct silhouettes
      // between the farmsteads, so the middle distance is not all houses.
      for (const [s, side, dist, w, h, d, c] of [
        [0.148,  1,  84,  8, 4.2, 16, STONE],
        [0.302, -1,  96,  7, 3.8, 14, STONE2],
        [0.452,  1,  76,  9, 4.4, 15, FARM2],
        [0.574, -1, 102,  7, 4.0, 13, STONE],
        [0.762, -1, 118,  8, 4.2, 17, STONE2],
        [0.848,  1,  96,  7, 3.6, 12, FARM2],
      ]) buildAt(s, side, dist, w, h, d, { kind: "hall", wall: c, window: GLASS });

      // Rapeseed parcels: the one strong colour accent on the slope, used
      // sparingly so the patchwork still reads as dry summer Burgundy.
      // 0.144 sits at gap 78: from 104 it lay over the 0.150 wheat field in the
      // same drape residue, two tops in one plane (0.0 mm, coplanar-audit).
      for (const [s, side, gap, w, d] of [
        [0.144, -1,  78, 42, 56], [0.330,  1,  86, 38, 50],
        [0.520, -1, 118, 44, 58], [0.658,  1,  92, 40, 54],
        [0.882, -1, 112, 42, 56],
      ]) field(s, side, gap, w, d, RAPE);

      // Poplar lanes and small clumps — the only vertical accents out on the
      // slope, deliberately short so no continuous tree line ever forms.
      poplarRow(0.212, -1, 132, 5, 0.004);
      poplarRow(0.606,  1, 118, 5, 0.004);
      poplarRow(0.918, -1, 108, 4, 0.004);
      for (const [s, side, dist, seed] of [
        [0.096,  1,  70,  5], [0.278, -1,  84, 13], [0.502,  1,  88, 21],
        [0.688, -1,  92, 27], [0.780,  1,  72, 33], [0.854, -1,  86, 39],
      ]) {
        const h = hash(seed);
        treeAt(s, side, dist, 8.6 + h * 3.4, FOLS[Math.floor(h * 4) & 3]);
        treeAt(s + 0.004, side, dist + 7, 6.8 + h * 2.6, FOL_D);
        bushAt(s + 0.002, side, dist - 6, FOL_D);
      }

      // Pale limestone breaking the slope, as §2 asks — short benches only.
      outcrop(0.264, -1,  86, 0.80, 56, 13, 4.6, LIME2);
      outcrop(0.472,  1,  70, 1.20, 48, 12, 4.0, LIME);
      outcrop(0.700,  1,  74, 0.40, 52, 12, 4.2, LIME2);
 
        // ---------------------------------------------------------------- FAR HORIZON
      // Without a horizon the road rises and falls through a pancake-flat plane
      // that meets the sky at a hard edge: the road moves and nothing behind it
      // does, so the elevation reads as exaggerated.
      // These are the Burgundy plateau. Prenois is cut into the escarpment above the
      // Ouche: the tallest horizon of the four, and the one with a defined
      // shoulder rather than a smooth swell.
      // Placed off the lap by anchor() so they follow the circuit's own frame,
      // and seated on the terrain so they rise out of the ground rather than
      // float on it.
      // snowline ABOVE the summit: the default is 0.62, which put snow and
      // rock on the top 38% of hills this size — dry Burgundy plateau scrub
      // carries neither.
      const farHill = CircuitKit.farHill({
        anchor, K, mountain,
        rough: 0.24,
        forest: [0.24, 0.33, 0.19],
        ground: (a) => {
          const y = terrainYAt(a[0], a[2]); // raw on purpose: a 1 km backdrop, past the grid (#7874)
          return y === null ? a[1] : y;
        },
      });
      farHill(0.12, 1, 1116, 1804, 84, -37);
      farHill(0.34, -1, 1209, 1640, 69, -32);
      farHill(0.58, 1, 1302, 1967, 92, -40);
      farHill(0.8, -1, 1085, 1517, 63, -30);
      farHill(0.95, 1, 1178, 1722, 75, -35);
  };
