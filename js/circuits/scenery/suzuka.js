/* Apex 26 — SUZUKA scenery (data only), split out of js/circuits/suzuka.js.
   LAZY_SCENERY (tools/manifest.cjs): no <script> tag. game.js fetches the ONE
   circuit a session builds; all 40 together were 1,083 KB of the boot wall for
   a player who races one of them. tools/manifest.cjs and
   tests/unit/load-order.test.mjs hold the lockstep. */
"use strict";
(window.TrackScenery = window.TrackScenery || {})["suzuka"] =
  function (api) {
      const { K, lapBounds, out, track, n, px, py, pz, hw, pyMin, place, every,
              hash, mountain, tree, bush, grandstandEx, spectatorHill, terrace,
              bleacher, cypress, broadleafFall,
              building, tower, billboard,
              marshalPost, fence, guardrail, tyreWall, anchor, vadd,
              addBox, addCyl, addCone, addPrism, addPyramid, terrainYAt, groundAt, onTrack, forestEdge, backdrop, landmarkKit,
              MAT, modelGroup, overheadSpan, circuitKit, cameraTower, broadcastCompound, bakedModel } = api;

      // Pit side (def `pit.side`): the pits are on the driver's RIGHT of the main
      // straight, on the Esses side (FIA 2026 Japanese GP Circuit Map + Pit Lane
      // drawing). Race control, paddock and hospitality stand behind the garages
      // on the pit side; the main grandstand V1/V2 faces them across the straight on STAND.
      // Precedent: scenery/mexico.js. Motopia/hotel stay on -1 (not pit-keyed).
      const pitSide = SceneryGuards.pitSide(api.track), STAND = -pitSide;

      // ── Suzuka palette ──────────────────────────────────────────────────────
      const navy      = [0.18, 0.26, 0.46];
      const concrete  = [0.62, 0.63, 0.67];
      const steel     = [0.40, 0.42, 0.48];
      // Motopia theme-park accent palette — primaries pop against forested hills
      const parkCol   = [[0.88, 0.38, 0.36], [0.35, 0.64, 0.86], [0.92, 0.82, 0.32], [0.52, 0.80, 0.50], [0.80, 0.46, 0.84]];
      // Emissive-warm tones for lamp heads and lit windows (reads as glowing at night)
      const lampWarm  = [1.00, 0.95, 0.72];   // warm sodium-lamp white
      const lampHead  = SceneryLamps.lit(lampWarm, api.night);
      const litWin    = [0.96, 0.92, 0.62];   // lit window amber
      const neonRed   = [1.00, 0.22, 0.18];
      const neonBlue  = [0.18, 0.72, 1.00];
      const neonYel   = [1.00, 0.95, 0.12];
      // Sakura / cherry-blossom pinks
      const sakuraPink  = [0.96, 0.72, 0.80];
      const sakuraLight = [0.98, 0.80, 0.88];

      const stand = (s, side, gap, len, opts) => {
        grandstandEx(s, side, gap, len, null, null, opts || {});
      };
      const M = 1 / 5800;
      const openBank = (s, side, gap, lenM, opts) =>
        bleacher(s - lenM * M / 2, s + lenM * M / 2, side, gap, opts);

      const { cx, cz, radius: rad } = lapBounds();
      for (const [extra, wMin, wVar, hMin, hVar, count, seg, fc, rc, rough] of [
        // seg 8 + low rough read as flat-faced light-green pyramids beside the stands (survey 2026-10-15):
        // near/mid rings now use 11/10 facets, more rough, wider-and-lower profiles (slope ~0.25, was ~0.4).
        [160, 290, 100, 32, 32, 44, 11, [0.17, 0.34, 0.20], [0.30, 0.36, 0.28], 0.55],    // near base — low rolling green wall
        [310, 340, 120, 56, 54, 36, 10, [0.22, 0.38, 0.25], [0.36, 0.42, 0.32], 0.5],     // mid green ridge
        [500, 380, 140, 110, 85, 28, 8, [0.40, 0.50, 0.44], [0.45, 0.50, 0.45]],  // far hazed range
      ]) {
        const ring = rad + extra;
        for (let i = 0; i < count; i++) {
          const offset = (extra === 160 ? 0 : extra === 310 ? 0.5 : 1) / count;
          const a = (i + offset + extra * 0.003) / count * 6.2832, h = hash(i * 11 + extra);
          const mx = cx + Math.cos(a) * ring, mz = cz + Math.sin(a) * ring;
          // Lift the base only where the terrain stands over the foot skirt
          // (mountain() lays it at baseY-2, h*0.18 tall, top radius 0.42 w):
          // two near-ring skirts sat 15.8 / 3.8 m under the ground at pyMin
          // (ground-audit, #2210). Highest terrain over the skirt's top cap;
          // the PEAK stays at pyMin + h, so the skyline does not change.
          const mw = wMin + h * wVar, peak = pyMin + hMin + h * hVar;
          let ty = -Infinity;
          for (let j = 0; j < 17; j++) {
            const rr = j === 0 ? 0 : (j > 8 ? 0.42 : 0.21) * mw, aj = j * 0.7854;
            // Raw on purpose (#7874): a skirt-height probe; a miss is no ground to clear (1819 misses).
            const y = terrainYAt(mx + Math.cos(aj) * rr, mz + Math.sin(aj) * rr);
            if (y != null && y > ty) ty = y;
          }
          // skirt top = baseY - 2 + 0.18 (peak - baseY) >= ty, solved for baseY.
          const baseY = Math.max(pyMin, (ty + 2.1 - 0.18 * peak) / 0.82), mh = peak - baseY;
          if (mh < 6) continue;   // the ground already hides all but the tip
          mountain(mx, mz, baseY, mw, mh, {
            seg, seed: i * 17 + extra, snowline: 1.1, rough,
            forest: [fc[0] + h * 0.06, fc[1] + h * 0.05, fc[2] + h * 0.05], rock: rc,
          });
        }
      }

      for (let i = 0; i < 18; i++) {
        const frac = i / 18;
        const k = Math.round(frac * n) % n;
        const side = (i % 2 === 0) ? -1 : 1;
        const dist = 140 + hash(i * 13.7) * 80;   // 140–220 m — behind forestEdge
        backdrop(k, side, dist, [90 + hash(i * 5.3) * 40, 38 + hash(i * 7.1) * 22, 60 + hash(i * 9.9) * 30],
                 [0.22 + hash(i * 3.3) * 0.06, 0.40 + hash(i * 4.7) * 0.06, 0.20 + hash(i * 2.1) * 0.04]);
      }

      // Circuit Wheel (Motopia) — owns the Casio / final-corner / S/F skyline in
      // the day orbit survey (#3366). Radius 52 m (~109 m tip) beats the Motopia
      // hotel mass and the single drop tower; dist 96 m clears the near forest
      // edge and Casio stands so the teal rim reads as a disc, not a stub.
      // Shared ferrisWheel left legs clear of the Motopia drop (ground-audit
      // 2026-10-05); Zandvoort seat on max terrainYAt + required id for
      // landmarks/suzuka.json. Teal rim from Motopia photo (Commons Jupiter
      // Motopia). seg=12 (not shared 16) keeps props-tris under the 0.5 % ratchet.
      const WHEEL_FRAC = 0.015;
      const WHEEL_DIST = 96;
      const WHEEL_R = 52;
      const wheelK = Math.round(n * WHEEL_FRAC) % n;
      place(wheelK, -1, WHEEL_DIST, [22, 1.6, 22], [0.42, 0.44, 0.48]);
      {
        const radius = WHEEL_R;
        const a0 = anchor(wheelK, -1, WHEEL_DIST);
        let hi = a0.c[1];
        for (const alongT of [-6, -3, 0, 3, 6]) {
          for (const sideOff of [-4, 0, 4]) {
            const q = vadd(vadd(a0.c, a0.t, alongT), a0.r, sideOff);
            const g = groundAt(q[0], q[2]);
            if (g != null) hi = Math.max(hi, g);
          }
        }
        // Seat on the high point of the Motopia drop; +0.04 bites the pad.
        const lift = hi - a0.c[1] > 0.02 ? hi - a0.c[1] + 0.04 : 0.04;
        const a = Object.assign({}, a0, { c: vadd(a0.c, a0.u, lift) });
        const hub = vadd(a.c, a.u, radius + 5);
        // Brighter Motopia teal — readable against green hills in day orbit panels.
        const TEAL = [0.18, 0.72, 0.68];
        const TEAL_DK = [0.12, 0.52, 0.50];
        const RIM = [0.78, 0.86, 0.88];
        const buildWheel = (stage) => {
          const rim = [];
          const seg = 12;
          stage._mat = MAT.METAL;
          for (const alongT of [-5, 5]) {
            const foot = vadd(a.c, a.t, alongT);
            addBox(stage, vadd(foot, a.u, (radius + 5) / 2),
              [2.0, radius + 5, 2.0], [0.30, 0.32, 0.36], [a.r, a.u, a.t]);
          }
          // ±6 cm axis offset — landmarkKit.wheelStrut (structures.js ferris note).
          const strut = (p0, p1, thick, color, offset) =>
            landmarkKit.wheelStrut(stage, { p0, p1, thick, color, offset, radial: a.r });
          for (let i = 0; i < seg; i++) {
            const ang = i / seg * 6.2832;
            rim.push(vadd(vadd(hub, a.t, Math.cos(ang) * radius), a.u, Math.sin(ang) * radius));
          }
          const HUB_R = 2.6;
          for (let i = 0; i < seg; i++) {
            const d = [rim[i][0] - hub[0], rim[i][1] - hub[1], rim[i][2] - hub[2]];
            const L = Math.hypot(d[0], d[1], d[2]) || 1;
            const root = [hub[0] + d[0] / L * HUB_R, hub[1] + d[1] / L * HUB_R,
                          hub[2] + d[2] / L * HUB_R];
            // Thicker spokes/rim + larger cabins so the disc reads in full-lap orbits.
            strut(root, rim[i], 0.48, RIM, i % 2 ? 0.08 : -0.08);
            strut(rim[i], rim[(i + 1) % seg], 0.70, TEAL, i % 2 ? -0.08 : 0.08);
            addBox(stage, vadd(rim[i], a.u, -1.6), [3.2, 2.8, 3.2],
              i % 2 ? [0.92, 0.22, 0.22] : [0.96, 0.96, 0.98], [a.r, a.u, a.t]);
          }
          addBox(stage, hub, [4.2, 4.2, 4.2], TEAL_DK, [a.r, a.u, a.t]);
          stage._mat = 0;
        };
        modelGroup("suzuka-circuit-wheel", {
          center: hub,
          size: [16, radius * 2 + 16, radius * 2 + 16],
          basis: [a.r, a.u, a.t],
        }, buildWheel, { required: true });
      }

      // Single flanking accent tower — shorter + deeper so it does not fight the
      // Circuit Wheel silhouette from Casio / S/F orbits (#3366).
      tower(Math.round(n * 0.038) % n, -1, 130, 6, 28, { col: [0.80, 0.82, 0.86], seg: 7, cap: true, capCol: neonBlue, mast: 4 });

      {
        const g = anchor(K(0.055), -1, 52), gb = [g.r, g.u, g.t];
        const gc = vadd(g.c, g.u, 5.2);
        modelGroup("suzuka-motopia-arrival-gate", {
          center: gc, size: [14, 10.5, 4], basis: gb,
        }, (stage) => {
          // addBox is centre-anchored; these two passed g.c directly as the
          // centre with no height/2 lift, so each pillar's centre sat AT
          // grade — half its 8.5 m height buried, the standing half topping
          // out at 4.25 (measured via float-audit as floating 7-9 m clear
          // of ground, and disconnected from the crossbeam at 8.2 anyway).
          // Lifted to stand base-on-grade: centre = g.c + half-height.
          addBox(stage, vadd(vadd(g.c, g.r, -5.5), g.u, 8.5 / 2), [1.2, 8.5, 1.4], [0.92, 0.92, 0.94], gb);
          addBox(stage, vadd(vadd(g.c, g.r,  5.5), g.u, 8.5 / 2), [1.2, 8.5, 1.4], [0.92, 0.92, 0.94], gb);
          addBox(stage, vadd(g.c, g.u, 8.2), [13.2, 1.5, 2.2], neonRed, gb);
          addBox(stage, vadd(g.c, g.u, 9.22), [9.0, 0.55, 2.5], [0.96, 0.96, 0.94], gb);
        }, { required: true });
      }

      // ── Lamp posts ringing the wheel area — warm sodium emissive heads ────────
      for (let i = 0; i < 6; i++) {
        const lk = (wheelK + i - 3 + n) % n;
        const ldist = 48 + (i % 3) * 10;   // 48–68 m — clear of wheel at 96
        if (onTrack(px[lk] + track.rx[lk] * (-1) * (hw[lk] + ldist),
                    pz[lk] + track.rz[lk] * (-1) * (hw[lk] + ldist), 3)) continue;
        const lp = anchor(lk, -1, ldist), lb = [lp.r, lp.u, lp.t];
        addCyl(out, lp.c, 0.14, 9, steel, 5, lb);                          // pole
        addBox(out, vadd(lp.c, lp.u, 9.4), [1.6, 0.5, 1.0], lampHead, lb); // lamp head
      }

      // ── Amusement-park complex behind the wheel (sparse Motopia) ─────────────
      const parkA = Math.round(n * 0.995) % n;   // just before S/F, behind the wheel

      // Suzuka Circuit Hotel — official complex has multiple buildings with
      // motorsports-themed rooms (suzukacircuit.jp/eng/info_s/; Centrip Japan
      // notes three hotel buildings). Keep Motopia sparse: two blocks only,
      // deeper than the Ferris so the wheel owns the Casio/S/F skyline (#3366).
      building(Math.round(n * 0.005) % n, -1, 145, 30, 36, 18, { kind: "tiered", wall: [0.74, 0.74, 0.78], window: litWin, floor: 4 });
      building(Math.round(n * 0.022) % n, -1, 160, 22, 20, 20, { kind: "twin", wall: [0.72, 0.73, 0.77], window: litWin, floor: 3 });
      // Secondary pavilion / park restaurant block — clear of the wheel disc
      building(Math.round(n * 0.985) % n, -1, 150, 24, 26, 14, { kind: "twin", wall: [0.76, 0.76, 0.80], window: litWin, floor: 3 });

      // Domed pavilion / central gathering structure (deep behind wheel)
      {
        const pk = Math.round(n * 0.01) % n;
        const p = anchor(pk, -1, 168), b = [p.r, p.u, p.t];
        addCyl(out, p.c, 11, 11, [0.92, 0.92, 0.95], 12, b);
        addCone(out, vadd(p.c, p.u, 11), 12, 10, [0.88, 0.36, 0.38], 14, b);
        addCyl(out, vadd(p.c, p.u, 10), 11.8, 0.8, neonRed, 14, b);
      }

      // Sparse pavilion canopies — deeper than the Circuit Wheel so the disc
      // owns the Motopia skyline (#3366). Roofs MUST sit on the place() box top.
      for (let i = 0; i < 4; i++) {
        const kk = (parkA + i * 5 + 2) % n;
        const dist = 130 + i * 14;
        const sz = [11 + (i % 3) * 2.5, 7 + (i % 2) * 2.5, 13 + (i % 4) * 1.5];
        // i 0 stood inside the pit complex (float-audit); still skip.
        if (i === 0) continue;
        const placed = place(kk, -1, dist, sz, parkCol[i % parkCol.length]);
        if (!placed) continue;
        const { top, basis: b } = placed;
        // Cone base and valance on the box top (≤0.3 m overlap into the roof).
        addCone(out, vadd(top, b[1], 0.15), 7.5, 5, parkCol[(i + 2) % parkCol.length], 8, b);
        addCyl(out, vadd(top, b[1], -0.1), sz[0] / 2 + 0.4, 0.6,
               [parkCol[(i + 1) % parkCol.length][0], parkCol[(i + 1) % parkCol.length][1], parkCol[(i + 1) % parkCol.length][2]], 8, b);
      }

      // Flag-poles / ride masts — outside the wheel disc (was 42–66 m).
      for (let i = 0; i < 5; i++) {
        const kk = (parkA + i * 3 + 1) % n;
        const fdist = 118 + (i % 4) * 8;
        const p = anchor(kk, -1, fdist), b = [p.r, p.u, p.t];
        addCyl(out, p.c, 0.12, 10 + (i % 3) * 2.2, steel, 4, b);
        addBox(out, vadd(p.c, p.u, 9 + (i % 3)), [0.12, 1.6, 2.4], parkCol[i % parkCol.length], b);
      }

      // Small vendor kiosks — clear of the wheel footprint
      for (let i = 0; i < 3; i++) {
        const kk = (parkA + i * 6 + 3) % n;
        const dist = 125 + i * 16;
        place(kk, -1, dist, [8, 4, 8], [0.88, 0.76, 0.54]);
      }

      const carousel = (k, side, dist, rad) => {
        const p = anchor(k, side, dist), b = [p.r, p.u, p.t];
        if (onTrack(p.c[0], p.c[2], 4)) return;
        // Motopia sits on the SRTM hillside: sample the rim as well as the hub
        // so a sloping grade cannot bury the uphill seats (was 1.26 m deep).
        let grade = p.c[1];
        const sample = (x, z) => {
          // Raw on purpose (#7874): a miss keeps the anchor grade (5 misses).
          const gy = terrainYAt(x, z);
          if (gy != null) grade = Math.max(grade, gy);
        };
        sample(p.c[0], p.c[2]);
        for (let i = 0; i < 10; i++) {
          const a = i / 10 * 6.2832;
          sample(p.c[0] + p.r[0] * Math.cos(a) * rad + p.t[0] * Math.sin(a) * rad,
                 p.c[2] + p.r[2] * Math.cos(a) * rad + p.t[2] * Math.sin(a) * rad);
        }
        // Platform centre sits half-height above grade so the disc rests on it.
        const foot = [p.c[0], grade + 0.55, p.c[2]];
        addCyl(out, foot, rad + 0.6, 1.1, [0.86, 0.80, 0.62], 16, b);          // platform
        out._mat = MAT.METAL;
        addCyl(out, vadd(foot, p.u, 1.1), 0.5, 7.5, [0.90, 0.86, 0.70], 8, b); // centre pole
        out._mat = MAT.FABRIC;
        addCone(out, vadd(foot, p.u, 7.5), rad + 1.3, 3.6, neonRed, 16, b);    // canopy
        addCyl(out, vadd(foot, p.u, 7.5), rad + 1.5, 0.6, neonYel, 16, b);     // valance rim
        out._mat = MAT.METAL;
        addCone(out, vadd(foot, p.u, 11.1), 0.8, 1.6, neonBlue, 8, b);         // finial
        for (let i = 0; i < 10; i++) {
          const a = i / 10 * 6.2832;
          const off = vadd(vadd(foot, p.r, Math.cos(a) * rad), p.t, Math.sin(a) * rad);
          out._mat = MAT.METAL;
          addCyl(out, vadd(off, p.u, 1.1), 0.08, 6, [0.95, 0.92, 0.80], 4, b);
          out._mat = 0;
          addBox(out, vadd(off, p.u, 3.2), [0.55, 1.0, 1.4], parkCol[i % parkCol.length], b);
        }
        out._mat = 0;
      };

      const dropRide = (k, side, dist, h) => {
        const p = anchor(k, side, dist), b = [p.r, p.u, p.t];
        if (onTrack(p.c[0], p.c[2], 4)) return;
        out._mat = MAT.METAL;
        addCyl(out, p.c, 1.3, h, [0.90, 0.90, 0.94], 6, b);              // mast core
        for (const [ro, to] of [[-1.1, -1.1], [1.1, -1.1], [-1.1, 1.1], [1.1, 1.1]]) {
          addCyl(out, vadd(vadd(p.c, p.r, ro), p.t, to), 0.12, h, steel, 4, b);
        }
        const gY = h * 0.42;
        addCyl(out, vadd(p.c, p.u, gY), 3.1, 1.7, neonBlue, 12, b);      // gondola ring
        addCyl(out, vadd(p.c, p.u, gY - 0.25), 3.3, 0.4, neonYel, 12, b);
        addCone(out, vadd(p.c, p.u, h), 1.7, 3.0, neonRed, 8, b);        // beacon cap
        out._mat = 0;
        addBox(out, vadd(p.c, p.u, h + 3.0), [0.4, 1.6, 0.4], lampWarm, b);
        out._mat = 0;
      };

      carousel(Math.round(n * 0.992) % n, -1, 118, 8);
      // Drop tower sits deep + shorter than the Circuit Wheel rim tip (#3366).
      dropRide(Math.round(n * 0.040) % n, -1, 175, 42);

      // ── Lamp posts along the park perimeter ─────────────────────────────────
      for (let i = 0; i < 8; i++) {
        const lk2 = (parkA + i * 4) % n;
        const ldist2 = 36 + (i % 5) * 7;
        if (onTrack(px[lk2] + track.rx[lk2] * (-1) * (hw[lk2] + ldist2),
                    pz[lk2] + track.rz[lk2] * (-1) * (hw[lk2] + ldist2), 3)) continue;
        const lp2 = anchor(lk2, -1, ldist2), lb2 = [lp2.r, lp2.u, lp2.t];
        addCyl(out, lp2.c, 0.12, 8, steel, 5, lb2);
        addBox(out, vadd(lp2.c, lp2.u, 8.18), [1.4, 0.4, 0.9], lampHead, lb2);
      }

      const RC_GAP = 38, BC_GAP = 46, HOSP_GAP = 58;
      if (circuitKit) {
        // The pits are on the pit side (def `pit.side`); the engine's pit complex builds
        // the garages there, so the file's own kit pit building (always a no-op
        // under the complex) is dropped. Race control and the paddock stand
        // BEHIND the garages on the pit side, opposite the main grandstand.
        // Was style "tapered" [9, 30, 9]: a 9 m frustum shaft under a 7.7 m cap
        // slab, 12 m behind the garages with nothing round it once the
        // pit-paddock group below is superseded by the pit complex — from the
        // main straight it read as an orphaned grey T-column (parent TLX
        // capture, frac ~0.99). Now a stacked control BUILDING (4 levels,
        // 35 % setback) whose ground floor fronts the anchor plane, so it
        // reads as the paddock-side race-control block, not a lone pillar.
        circuitKit.raceControl({
          id: "kit:suzuka:race-control", frac: 0.995, side: pitSide, gap: RC_GAP,
          size: [14, 22, 26], levels: 4, required: true,
        });
      }
      {
        const rk = Math.round(n * 0.995) % n;
        const rc = anchor(rk, pitSide, RC_GAP), rb = [rc.r, rc.u, rc.t];
        // Top level (i = 3 of 4): 16.5–22 m, scale 1 - 3/4·0.35 → its
        // track-facing wall is set back 14·(1-0.7375)/2 = 1.84 m from the
        // ground-floor face at the anchor plane. Clock hangs on that wall.
        // rc.r is the track's right vector on either side: the setback runs
        // AWAY from the road (+pitSide), the clock parts stand TOWARD it (-pitSide).
        const faceC = vadd(vadd(rc.c, rc.u, 19.2), rc.r, pitSide * 1.84);
        modelGroup("kit:suzuka:race-control-clock", {
          center: faceC, size: [1.2, 5.4, 5.4], basis: rb,
        }, (stage) => {
          addBox(stage, vadd(faceC, rc.r, -pitSide * 0.05), [0.3, 5.0, 5.0], navy, rb);            // housing surround
          addCyl(stage, vadd(faceC, rc.r, -pitSide * 0.22), 2.3, 0.22, [0.96, 0.96, 0.94], 16, [rc.u, rc.r, rc.t]);  // white face
          addCyl(stage, vadd(faceC, rc.r, -pitSide * 0.45), 2.45, 0.14, navy, 16, [rc.u, rc.r, rc.t]);               // rim
          addBox(stage, vadd(faceC, rc.r, -pitSide * 0.32), [0.14, 0.32, 1.5], navy, rb);          // hour hand
          addBox(stage, vadd(faceC, rc.r, -pitSide * 0.32), [0.14, 1.85, 0.14], navy, rb);         // minute hand
        }, { required: true });
      }
      broadcastCompound(Math.round(n * 0.992) % n, pitSide, BC_GAP, { vans: 3, dishes: 2, mastH: 9 });
      if (circuitKit) {
        circuitKit.hospitality({
          id: "kit:suzuka:paddock-hospitality", frac: 0.975, side: pitSide, gap: HOSP_GAP,
          size: [18, 9, 34], modules: 5, required: true,
        });
        circuitKit.marshalShelter({
          id: "kit:suzuka:degner-marshal-shelter", frac: 0.315, side: 1, gap: 18,
          size: [6, 3.2, 5], required: true,
        });
      }
      guardrail(0.965, 0.04, STAND, 2.5, [0.88, 0.88, 0.90]);
      // Start gantry — teal/green "SUZUKA" identity bar (photo: dark teal span).
      overheadSpan({ id: "suzuka-start-gantry", frac: 0.0, clearance: 7.2, startLights: true,
        thickness: 0.9, depth: 1.8, supportGap: 2.8, supportWidth: 1.0,
        color: [0.08, 0.42, 0.40], required: true });
      // White brand / checkered cue on the RIGHT gantry tower (off the racing line).
      {
        const ga = anchor(K(0.0), 1, 3.2);
        const gb = [ga.r, ga.u, ga.t];
        if (!onTrack(ga.c[0], ga.c[2], 3)) {
          modelGroup("suzuka-start-gantry-brand", {
            center: vadd(ga.c, ga.u, 8.0), size: [3.2, 2.4, 6.5], basis: gb,
          }, (stage) => {
            addBox(stage, vadd(ga.c, ga.u, 8.0),
              [0.45, 1.4, 5.5], [0.94, 0.96, 0.94], gb);
            for (let ci = 0; ci < 4; ci++) {
              const chk = (ci % 2 === 0) ? [0.08, 0.08, 0.10] : [0.94, 0.94, 0.92];
              addBox(stage, vadd(vadd(ga.c, ga.t, -2.2 + ci * 1.15), ga.u, 8.0),
                [0.55, 1.2, 1.05], chk, gb);
            }
          }, { required: true });
        }
      }

      // ── Tall pit/paddock long grey box — wave-3 hero opposite main stand ──
      // Research: long low grey box + slab roof on the pit side. Sit BEHIND
      // the engine pit complex so we do not fight the garage footprint.
      {
        // Gap 68 (was 42 on -1, where the pit complex superseded it): on the pit side it
        // ships, and at 42 it stood inside race control (clip-audit 5.04 m at
        // frac 0.995), so it sits one race-control depth further back.
        const a = anchor(K(0.0), pitSide, 68);
        if (!onTrack(a.c[0], a.c[2], 28)) {
          const b = [a.r, a.u, a.t];
          const GREY = [0.62, 0.64, 0.68], GREY_D = [0.48, 0.50, 0.54], WHITE = [0.90, 0.91, 0.93];
          modelGroup("suzuka-pit-paddock", {
            center: vadd(a.c, a.u, 7), size: [22, 16, 110], basis: b,
          }, (stage) => {
            stage._mat = MAT.CONCRETE;
            addBox(stage, vadd(a.c, a.u, 5.5), [18, 11, 100], GREY, b);
            // Dark glass curtain band.
            stage._mat = MAT.GLASS;
            addBox(stage, vadd(a.c, a.u, 7.5), [18.3, 3.2, 96], [0.18, 0.28, 0.38], b);
            // Slab roof + rounded aerodynamic overhang at the front end.
            stage._mat = MAT.METAL;
            addBox(stage, vadd(a.c, a.u, 11.4), [19.5, 0.7, 102], WHITE, b);
            addBox(stage, vadd(vadd(a.c, a.t, -48), a.u, 10.2),
              [20, 2.4, 14], WHITE, b);
            // Vertical roof towers (timing / VIP cubes from the photo).
            for (const tOff of [-28, -8, 12, 32]) {
              addBox(stage, vadd(vadd(a.c, a.t, tOff), a.u, 15),
                [6, 7, 8], GREY_D, b);
            }
          }, { required: true });
        }
      }

      // Pit-straight lamp posts (grandstand side, clear of the pit lane)
      for (let i = 0; i < 8; i++) {
        const lk3 = Math.round(n * (0.97 + i * 0.007)) % n;
        const lp3 = anchor(lk3, STAND, 8), lb3 = [lp3.r, lp3.u, lp3.t];
        addCyl(out, lp3.c, 0.12, 9, steel, 5, lb3);
        addBox(out, vadd(lp3.c, lp3.u, 9.18), [1.4, 0.4, 0.9], lampHead, lb3);
      }

      // Pit-straight sponsor billboards (grandstand side)
      for (let i = 0; i < 5; i++) {
        billboard(Math.round(n * (0.0 + i * 0.012)) % n, STAND, 6, 8, 4, parkCol[i % parkCol.length]);
      }

      const footbridge = (id, s, deckH) => {
        const k = Math.round(s * n) % n;
        overheadSpan({ id, frac: s, clearance: deckH, thickness: 1.2, depth: 4.5,
          supportGap: 2.8, supportWidth: 2.2, color: [0.30, 0.50, 0.34],
          required: true });
        for (const side of [-1, 1]) {
          const a = anchor(k, side, 3.9), b = [a.r, a.u, a.t];
          const towerC = vadd(a.c, a.u, deckH / 2);
          modelGroup(`${id}-${side < 0 ? "left" : "right"}-tower`, {
            center: towerC, size: [2.2, deckH, 2.8], basis: b,
          }, (stage) => {
            addBox(stage, vadd(a.c, a.u, deckH / 2 - 0.03), [2.2, deckH + 0.06, 2.8], concrete, b);  // foot 6 cm under the span support's
            // Cap: foot 5 cm into the tower, top 10 cm over the deck's. At the
            // deck's own 1.2 m both its faces sat 15 mm off the deck's (flat
            // z-fight); 1.35 m keeps each >= 3 cm (MIN_SEP) clear.
            addBox(stage, vadd(a.c, a.u, deckH + 0.625), [3.2, 1.35, 3.4], steel, b);
          }, { required: true });
        }
      };
      footbridge("suzuka-esses-footbridge", 0.135, 8.0);
      footbridge("suzuka-hairpin-footbridge", 0.462, 7.5);   // was 0.500 = on the R19 apex beside the flex stand; 0.462 is a straight (R>4 km) clear of the 0.45 signs

      // ── Overhead camera / scoring gantries ───────────────────────────────────
      overheadSpan({ id: "suzuka-degner-gantry", frac: 0.30, clearance: 7.0,
        thickness: 0.8, depth: 1.6, supportGap: 2.4, color: steel, required: true });
      overheadSpan({ id: "suzuka-130r-gantry", frac: 0.86, clearance: 7.0,
        thickness: 0.8, depth: 1.6, supportGap: 2.4, color: steel, required: true });

      forestEdge(0.10, 0.24,  1, 14, { density: 0.72, hMin: 9, hMax: 16,
        col:  [0.13, 0.34, 0.15], col2: [0.16, 0.36, 0.14], pineFrac: 0.65 });
      forestEdge(0.10, 0.133, -1, 14, { density: 0.68, hMin: 8, hMax: 15,
        col:  [0.14, 0.35, 0.16], col2: [0.17, 0.37, 0.15], pineFrac: 0.60 });
      forestEdge(0.133, 0.175, -1, 8, { density: 0.60, hMin: 8, hMax: 14,
        col:  [0.14, 0.35, 0.16], col2: [0.17, 0.37, 0.15], pineFrac: 1 });
      forestEdge(0.175, 0.24, -1, 14, { density: 0.68, hMin: 8, hMax: 15,
        col:  [0.14, 0.35, 0.16], col2: [0.17, 0.37, 0.15], pineFrac: 0.60 });

      // Degner / back straight hillside — Japanese cedar + broadleaf mix
      forestEdge(0.24, 0.40,  1, 12, { density: 0.65, hMin: 8, hMax: 14,
        col:  [0.12, 0.33, 0.14], col2: [0.15, 0.35, 0.13], pineFrac: 0.58 });
      forestEdge(0.24, 0.40, -1, 12, { density: 0.62, hMin: 8, hMax: 14,
        col:  [0.13, 0.34, 0.15], col2: [0.16, 0.36, 0.14], pineFrac: 0.55 });

      // Hairpin / Spoon sector — denser hillside forest
      forestEdge(0.40, 0.55,  1, 12, { density: 0.70, hMin: 9, hMax: 15,
        col:  [0.12, 0.32, 0.14], col2: [0.15, 0.35, 0.13], pineFrac: 0.60 });
      forestEdge(0.55, 0.72, -1, 12, { density: 0.68, hMin: 8, hMax: 14,
        col:  [0.13, 0.33, 0.14], col2: [0.15, 0.35, 0.13], pineFrac: 0.58 });
      forestEdge(0.42, 0.54, -1, 34, { density: 0.34, hMin: 10, hMax: 17,
        col: [0.11, 0.30, 0.13], col2: [0.16, 0.36, 0.15], pineFrac: 0.66 });
      forestEdge(0.57, 0.70, 1, 34, { density: 0.32, hMin: 10, hMax: 16,
        col: [0.12, 0.31, 0.14], col2: [0.17, 0.37, 0.16], pineFrac: 0.62 });

      forestEdge(0.72, 0.805,  1, 12, { density: 0.65, hMin: 8, hMax: 13,
        col:  [0.13, 0.34, 0.15], col2: [0.16, 0.36, 0.14], pineFrac: 0.55 });
      forestEdge(0.83, 0.92,   1, 12, { density: 0.65, hMin: 8, hMax: 13,
        col:  [0.13, 0.34, 0.15], col2: [0.16, 0.36, 0.14], pineFrac: 0.55 });
      forestEdge(0.72, 0.805, -1, 12, { density: 0.62, hMin: 7, hMax: 13,
        col:  [0.12, 0.33, 0.14], col2: [0.15, 0.35, 0.13], pineFrac: 0.52 });
      forestEdge(0.83, 0.92,  -1, 12, { density: 0.62, hMin: 7, hMax: 13,
        col:  [0.12, 0.33, 0.14], col2: [0.15, 0.35, 0.13], pineFrac: 0.52 });

      forestEdge(0.92, 0.94,  -1, 20, { density: 0.55, hMin: 8, hMax: 14,
        col:  [0.14, 0.35, 0.16], col2: [0.17, 0.37, 0.15], pineFrac: 0.55 });
      // Thin Motopia left edge so the Circuit Wheel disc is not a green wall
      // from Casio / S/F day orbits (#3366). Keep a low hedge, not a canopy.
      forestEdge(0.99, 0.10,  -1, 28, { density: 0.28, hMin: 5, hMax: 9,
        col:  [0.14, 0.35, 0.16], col2: [0.17, 0.37, 0.15], pineFrac: 0.35 });

      {
        const essesSakura = [
          [0.175, 20, 7.5], [0.188, 24, 8.2], [0.200, 18, 7.0],
          [0.210, 26, 8.8], [0.220, 22, 7.8], [0.228, 28, 6.8],
        ];
        for (let i = 0; i < essesSakura.length; i++) {
          const [sf, dist, h] = essesSakura[i];
          const bk = Math.round(n * sf) % n;
          tree(bk, -1, dist, h, i % 2 ? sakuraLight : sakuraPink);
        }
        // One light echo at Degner / Spoon — not Motopia density
        tree(Math.round(n * 0.28) % n, 1, 24, 7, sakuraPink);
        tree(Math.round(n * 0.62) % n, -1, 22, 6.5, sakuraLight);
      }

      const SUGI  = [0.10, 0.27, 0.15], SUGI_D = [0.07, 0.21, 0.12];
      for (const [s0, side, gap, cnt, stepF] of [
        [0.262,  1, 20, 11, 0.0068],   // Degner descent
        [0.462, -1, 21,  9, 0.0072],   // Hairpin exit toward 200R
        [0.722,  1, 20, 10, 0.0070],   // back straight before the crossover break
        [0.596, -1, 22,  8, 0.0074],   // Spoon outfield
      ]) {
        for (let i = 0; i < cnt; i++) {
          const kk = Math.round(n * (s0 + i * stepF)) % n;
          cypress(kk, side, gap + (i % 2) * 2.5, 16 + hash(i * 4.3 + s0 * 90) * 5,
                  (i % 3) ? SUGI : SUGI_D, { slim: 0.72 });
        }
      }

      const MOMIJI_R = [0.62, 0.16, 0.14], MOMIJI_G = [0.24, 0.44, 0.20];
      for (const [s, side, gap, h, red] of [
        [0.163,  1, 15, 6.5, 1], [0.172,  1, 19, 7.5, 0], [0.181,  1, 16, 6.0, 1],
        [0.334, -1, 17, 7.0, 0], [0.345, -1, 21, 6.5, 1],
        [0.448,  1, 16, 6.0, 1], [0.457,  1, 20, 7.2, 0],
        [0.655, -1, 18, 6.8, 1], [0.666, -1, 22, 7.4, 0], [0.677, -1, 17, 6.2, 1],
        [0.905, -1, 20, 7.0, 0], [0.914, -1, 24, 6.4, 1],
      ]) {
        // The Esses trio (0.163-0.181) read as a bare trunk with a crown fragment (survey eye 0.17):
        // draw those with the generic tree() in the same autumn colours.
        if (s < 0.19) { tree(Math.round(n * s) % n, side, gap, h, red ? MOMIJI_R : MOMIJI_G); continue; }
        broadleafFall(Math.round(n * s) % n, side, gap, h,
                      red ? MOMIJI_R : MOMIJI_G,
                      { lobes: 4, spread: 1.25, barkCol: [0.32, 0.26, 0.22] });
      }

      const noboriCols = [neonRed, [0.98, 0.98, 0.96], navy, neonYel, [0.10, 0.52, 0.30]];
      const nobori = (kk, side, dist, i) => {
        const p = anchor(kk, side, dist), b = [p.r, p.u, p.t];
        if (onTrack(p.c[0], p.c[2], 1.2)) return;
        addCyl(out, vadd(p.c, p.u, -0.3), 0.07, 5.6, [0.24, 0.24, 0.27], 4, b);
        addBox(out, vadd(p.c, p.u, 5.1), [0.06, 0.08, 0.95], [0.24, 0.24, 0.27], b);  // top arm
        out._mat = MAT.FABRIC;
        addBox(out, vadd(vadd(p.c, p.u, 3.3), p.t, 0.42),
               [0.05, 3.4, 0.82], noboriCols[i % noboriCols.length], b);
        // White header band — a nobori is a coloured field under a plain cap.
        addBox(out, vadd(vadd(p.c, p.u, 4.85), p.t, 0.42),
               [0.07, 0.5, 0.82], [0.96, 0.96, 0.94], b);
        out._mat = 0;
      };
      for (let i = 0; i < 12; i++) nobori(Math.round(n * (0.955 + i * 0.0042)) % n, 1, 12, i);
      for (let i = 0; i < 8; i++)  nobori(Math.round(n * (0.045 + i * 0.0046)) % n, -1, 26, i + 2);
      for (let i = 0; i < 6; i++)  nobori(Math.round(n * (0.298 + i * 0.0055)) % n, -1, 11, i + 1);

      {
        const dunlopBlue = [0.05, 0.28, 0.62], dunlopYellow = [0.96, 0.80, 0.10];
        const dk = K(0.205);
        overheadSpan({ id: "suzuka-dunlop-arch", frac: 0.205, clearance: 7.4,
          thickness: 1.1, depth: 2.6, span: hw[dk] * 2 + 9,
          color: dunlopBlue, required: true });
        for (const side of [-1, 1]) {
          const da = anchor(dk, side, 3.2), db = [da.r, da.u, da.t];
          const postC = vadd(da.c, da.u, 4.1);
          modelGroup(`suzuka-dunlop-arch-post-${side < 0 ? "left" : "right"}`, {
            center: postC, size: [1.4, 8.2, 1.4], basis: db,
          }, (stage) => {
            addBox(stage, postC, [1.4, 8.2, 1.4], dunlopBlue, db);
            addBox(stage, vadd(da.c, da.u, 6.4), [1.6, 1.4, 1.6], dunlopYellow, db); // brand cap band
          }, { required: true });
        }
      }

      // ── Low shrub clusters at road margin (replaces over-close bush loops) ────
      every(40, (k) => {
        // The Spoon terrace supersedes this road-margin planting window.
        if (k >= K(0.611) && k <= K(0.629)) return;
        const s = hash(k * 61);
        if (s < 0.5) return;
        bush(k, s < 0.75 ? -1 : 1, 10 + s * 4, [0.21, 0.41, 0.21]);
        if (s > 0.72) bush(k, s > 0.75 ? -1 : 1, 12 + s * 3, [0.19, 0.39, 0.19]);
      });

      // ── Track furniture: catch fences, guardrails, tyre walls, marshal posts ─
      // T1-T2 outside (-1) is a deep gravel bed now (trackside block below):
      // the Esses fences start past T2 instead of standing 6 m off T1's apex.
      fence(0.155, 0.24,  1, 10.3, 4, [0.70, 0.72, 0.76]);   // Esses outer
      fence(0.155, 0.24, -1, 10.3, 4, [0.70, 0.72, 0.76]);   // Esses inner
      for (const [s0, s1, gap] of [[0.80, 0.8275, 10.3], [0.828, 0.8675, 7.5], [0.868, 0.90, 10.3]])
        fence(s0, s1, 1, gap, 4, [0.70, 0.72, 0.76]);   // 130R outer: on the ground beside the flyover
      // Behind the driving limit on open run-off; beside the flyover it keeps its line, clear of the crossover.
      // It starts past the crossover (0.845-0.850): there the only ground behind the limit is the road below's run-off.
      for (const [s0, s1, gap] of [[0.851, 0.861, 10.3], [0.8615, 0.919, 6], [0.9195, 0.925, 10.3]])
        fence(s0, s1, -1, gap, 4, [0.70, 0.72, 0.76]);
      fence(0.92, 0.98,  1, 10.3, 4, [0.70, 0.72, 0.76]);   // Casio chicane
      fence(0.92, 0.98, -1, 10.3, 4, [0.70, 0.72, 0.76]);
      // The FLYOVER: where `bridges` holds the road clear of the ground, racing ~4734-5118 m in nodes
      // about the crossing. Its edges are the parapet in the crossover block, never a prop on the
      // ground below (#16383).
      const kUp = Math.round(0.845 * n) % n, FLY_K0 = kUp - 40, FLY_K1 = kUp + 56, FLY_TECPRO = 4.5;
      guardrail(0.24, 0.36, -1, 3, [0.84, 0.84, 0.88]);  // Degner inner
      guardrail(0.55, 0.635, 1, 3, [0.84, 0.84, 0.88]);  // 200R exit to Spoon entry; Spoon itself is gravel + tyres
      // Hairpin inner tyreWall dropped: SRTM rise under the stack buried the
      // cap 0.71 m (ground-audit, the tyreWall cap instance in structures.js) and a wider gap still sat
      // in the bowl. Casio / 130R stacks stay.
      tyreWall(0.93, 0.96,  1, 2.5, [0.92, 0.92, 0.90]);   // Casio chicane outer (white covers)
      // No tyre wall at 130R: T15 sits on the raised flyover, and one laid here stands on the ground
      // 4-13 m below while it still stops the car on top. The flyover's parapet edges it (#16383).

      // ── Run-off and corner barriers, corner by corner (trackside pass 2026-11-30) ──
      // Keyed off def.turns (racing frame, FIA T1-T18) minus the scenery shift,
      // so each bed sits on its corner, not on a stale frac. Outside of a corner:
      // a right-hander's is LEFT (-1), a left-hander's RIGHT (+1).
      // Sources: 2025 works put gravel where grass was at the corners (Degner,
      // 130R) — gpblog.com/en/news/suzuka-circuit-modifications-formula-1-2025.html,
      // racingnews365.com/suzuka-track-undergoes-major-change-for-japanese-gp;
      // Degner 2 has minimal run-off and close tyre barriers —
      // tracinginsights.substack.com/p/all-you-need-to-know-2025-japanese-gp;
      // 130R: tarmac first, then a gravel trap (2003 rebuild) —
      // en.wikipedia.org/wiki/130R; TecPro on the left after T15 (2014) —
      // racingcircuits.info/asia/japan/suzuka.html. Brown gravel at the hairpin,
      // white tyre covers: researcher gallery claude.ai/artifact/LANhZFJSZFmA9cZzLgoinH.
      // The Casio escape road is asphalt.
      {
        const shift = api.def._sceneryShift || 0;
        const T = (i) => (((api.def.turns[i - 1] - shift) % 1) + 1) % 1;
        const GRAVEL = [0.58, 0.48, 0.36];   // brown Suzuka gravel (research gallery LANhZFJSZFmA9cZzLgoinH)
        const TARMAC = [0.30, 0.30, 0.31];
        const TYRE_CAP = [0.92, 0.92, 0.90];   // tyre walls under white covers
        // A painted bed of 9 m slabs (runoffApron's seating: the top clears the
        // highest of three ground samples by 3-15 cm). Each slab closes the pitch at
        // its far edge; where neighbours overlap they are never coplanar,
        // and a slab that would touch tarmac or the Esses footbridge is skipped.
        const kFoot = K(0.135);
        let slab = 0;
        const bed = (s0, s1, side, gap, depth, col) => api.along(s0, s1, 9, (k, spacing) => {
          if (Math.abs(k - kFoot) < 6) return;
          const a = anchor(k, side, gap + depth / 2);
          // Level basis: a flat top on the grid below, whatever the road's bank.
          const lr = Math.hypot(a.r[0], a.r[2]) || 1, lt = Math.hypot(a.t[0], a.t[2]) || 1;
          const b = [[a.r[0] / lr, 0, a.r[2] / lr], [0, 1, 0], [a.t[0] / lt, 0, a.t[2] / lt]];
          for (const [dr, dt] of [[-depth / 2, -4.5], [-depth / 2, 4.5], [depth / 2, -4.5], [depth / 2, 4.5]]) {
            const x = a.c[0] + a.r[0] * dr * side + a.t[0] * dt, z = a.c[2] + a.r[2] * dr * side + a.t[2] * dt;
            if (onTrack(x, z, 0.4)) return;
          }
          const gy = (d) => anchor(k, side, d).c[1] + 0.3;
          const g0 = gy(gap), g1 = a.c[1] + 0.3, g2 = gy(gap + depth);
          // Top on a 9 cm grid plus a 0/3/6 cm phase: two neighbours never share a plane.
          const top = Math.ceil((Math.max(g0, g1, g2) + 0.03) / 0.09) * 0.09 + (slab++ % 3) * 0.03;
          const h = Math.ceil(Math.max(0.3, top - Math.min(g0, g1, g2) + 0.05) / 0.09) * 0.09;   // bottom on the grid too
          // Long enough to close the pitch at the bed's FAR edge (the outside of
          // the bend fans out); the near edge overlaps its neighbour, a plane apart.
          const half = Math.max(1, Math.round((spacing || 9) / api.ds / 2));
          const e0 = anchor(k - half, side, gap + depth).c, e1 = anchor(k + half, side, gap + depth).c;
          const len = Math.max(spacing || 9, Math.hypot(e1[0] - e0[0], e1[2] - e0[2]) + 0.3);
          addBox(out, [a.c[0], top - h / 2, a.c[2]], [depth, h, len], col, b);
        });
        // T1-T2 (right, right): the long gravel bed on the outside, tyres behind it.
        bed(T(1) - 0.010, T(2) + 0.006, -1, 2.5, 22, GRAVEL);
        tyreWall(T(1) - 0.008, T(2) + 0.004, -1, 25, TYRE_CAP);
        // Esses T3-T6: narrow gravel on each outside (2025: gravel, not grass).
        for (const [t, sd] of [[3, 1], [4, -1], [5, 1], [6, -1]]) bed(T(t) - 0.004, T(t) + 0.004, sd, 2.5, 4.5, GRAVEL);
        // Degner 1 (right): gravel then tyres; Degner 2 (right): tight, tyres close.
        bed(T(8) - 0.005, T(8) + 0.007, -1, 2.5, 12, GRAVEL);
        tyreWall(T(8) - 0.003, T(8) + 0.007, -1, 15, TYRE_CAP);
        bed(T(9) - 0.003, T(9) + 0.005, -1, 2.5, 5, GRAVEL);
        tyreWall(T(9) - 0.002, T(9) + 0.006, -1, 8, TYRE_CAP);
        // Hairpin (left): gravel on the outside. Gap 2.1 (was 2.0): at 2.0 the bed's
        // inner face stood 2 cm off the barrier stack's footing (hw + 2.2 - 0.18) and
        // fought from 174 m at near 0.09 (coplanar-audit, #12290).
        bed(T(11) - 0.006, T(11) + 0.006, 1, 2.1, 16, GRAVEL);
        // Spoon (left, left): gravel then tyres on the outside.
        bed(T(13) - 0.006, T(14) + 0.006, 1, 2.5, 18, GRAVEL);
        tyreWall(T(13) - 0.004, T(14) + 0.006, 1, 21, TYRE_CAP);
        // 130R (left): no bed and no tyres — the road is the raised flyover here,
        // edged by its own parapet (crossover block below).
        // Toward Casio, driver's left: TecPro ahead of the fence, from where the road
        // is back on the ground and the parapet's flare has opened to this gap (#16383).
        tyreWall((FLY_K1 + 3) / n, T(16) - 0.010, -1, FLY_TECPRO, null, { style: "tecpro", tyreCol: [0.15, 0.30, 0.70] });
        // Casio (T16 right): the straight-on escape road is asphalt.
        bed(T(16) - 0.006, T(16) + 0.004, -1, 1.5, 8, TARMAC);
      }
      // Sponsor boards in 36 m one-colour blocks (#15316): the circuit's red and white, with blue.
      {
        const RED = [0.84, 0.08, 0.12], WHT = [0.94, 0.94, 0.93], BLU = [0.08, 0.24, 0.60], YEL = [0.96, 0.80, 0.10];
        for (const [s0, s1, side, gap, a, b] of [
          [0.968, 0.036, -1, 4, RED, WHT],   // main straight
          [0.04, 0.1, -1, 10.3, BLU, WHT],   // before T1
          [0.156, 0.182, 1, 10.3, RED, WHT],   // before T3
          [0.196, 0.228, -1, 10.3, WHT, BLU],   // T4, outside
          [0.488, 0.508, 1, 19.5, YEL, RED],   // T11, outside, behind the gravel
          [0.56, 0.628, 1, 4.6, RED, WHT],   // after T12
          [0.652, 0.684, 1, 22.6, BLU, WHT],   // T13, outside, behind the tyres
          [0.864, 0.9, 1, 10.3, RED, BLU],   // after T15
        ]) api.sponsorHoarding(s0, s1, side, gap, { h: 1.2, step: 12, style: "panel", palette: [a, a, a, b, b, b] });
      }
      for (const [s, sd] of [[0.12, 1], [0.28, -1], [0.43, 1], [0.58, -1], [0.72, 1], [0.895, 1], [0.95, -1]]) {   // 0.895, not 0.85: that hut stood under the flyover
        marshalPost(Math.round(n * s) % n, sd, 5);
      }
      if (circuitKit) {
        circuitKit.trackSigns({
          id: "kit:suzuka:degner-signs", frac: 0.335, side: -1, gap: 6,
          size: [2.4, 2.2, 30], count: 5, required: true,
        });
        circuitKit.trackSigns({
          id: "kit:suzuka:hairpin-approach-signs", frac: 0.45, side: 1, gap: 6,
          size: [2.4, 2.2, 26], count: 4, required: true,
        });
      }
      cameraTower(K(0.37), -1, 20, { h: 18 });
      // Trackside billboards
      for (const [s, sd] of [[0.20, 1], [0.46, 1], [0.63, -1], [0.88, 1]]) {
        const gap = s === 0.88 ? 14 : 7;
        billboard(Math.round(n * s) % n, sd, gap, 7, 3.5, parkCol[Math.round(s * 10) % parkCol.length]);
      }

      // ── Figure-8 crossover — soffit under the UPPER ribbon + green parapets ─
      // THE DECK GOES ON THE ROAD THAT PASSES UNDER: racing 0.437 (Degner→
      // hairpin, lower) and racing 0.845 (back straight, bridges-lifted upper).
      // Real overpass: the upper road IS the deck (Wikipedia / F1 circuit guide).
      //
      // Blow-by-blow (measured on ship tip after SRTM + bridges rise:10):
      //   lower py≈7.7, upper py≈20.1 (Δ≈12.3 m). A dark overheadSpan at
      //   clearance 5.5 topped out at y≈15 — a mid-gap floating slab ~5 m
      //   under the upper ribbon (the "blob on top of the bridge"). Abutments
      //   matched that mid height; cheek pier was onTrack-skipped.
      // Fix: seat the soffit immediately under the upper ribbon, raise piers
      // and abutments from terrain to that soffit, keep flush green parapets.
      const XOVER_GREEN = [0.12, 0.48, 0.28];
      const XOVER_GREEN_CAP = [0.18, 0.55, 0.32];
      const XOVER_DK    = [0.055, 0.075, 0.105];
      const kLo = Math.round(0.437 * n) % n;
      const XOVER_THICK = 1.7;
      const XOVER_DEPTH = 20;
      // Underside of soffit ≈ upper ribbon − small gap; keep ≥ 4.8 over lower.
      const xoverRise = Math.max(0, py[kUp] - py[kLo]);
      const xoverClear = Math.max(4.8, xoverRise - XOVER_THICK - 0.35);
      overheadSpan({ id: "suzuka-crossover-deck", frac: 0.437, clearance: xoverClear,
        minimumClearance: 4.8, thickness: XOVER_THICK, depth: XOVER_DEPTH,
        span: hw[kLo] * 2 + 8,
        supportGap: 2.8, supportWidth: 1.8, color: XOVER_DK,
        required: true });
      // The flyover's parapet (#16383, laid after the crossover below): the green spans are its middle.
      const PARA_OFF = 2.0, PARA_W = 0.7, PARA_H = 1.15;   // on the ribbon's edge (hw + 2), over the deck pillars
      // Green parapets ON the lifted ribbon (road IS the deck). Thin edge
      // beams via lateral offset — a full-width lid at clearance 8.6 used to
      // hang above the SRTM ribbon; clearance 0.05 keeps them flush.
      {
        const edgeOff = hw[kUp] + PARA_OFF;
        overheadSpan({
          id: "suzuka-crossover-green-span",
          frac: 0.845,
          clearance: 0.05,
          minimumClearance: 0.0,
          thickness: PARA_H,
          depth: 4 * track.total / n + 0.1,
          span: PARA_W,
          offset: -edgeOff,
          supports: false,
          color: XOVER_GREEN,
          required: true,
        });
        overheadSpan({
          id: "suzuka-crossover-green-span-right",
          frac: 0.845,
          clearance: 0.05,
          minimumClearance: 0.0,
          thickness: PARA_H,
          depth: 4 * track.total / n + 0.1,
          span: PARA_W,
          offset: edgeOff,
          supports: false,
          color: XOVER_GREEN,
        });
        // Terrain-seated cheek pier from grade up to the upper ribbon.
        // LEFT of racing sits inside the lower-road footprint of the figure-8
        // (onTrack always skips). RIGHT clears. Landmark id kept as
        // `…-cheek-left` for contract stability.
        //
        // anchor() at dist>2.2 returns terrainY (grade), NOT the elevated
        // ribbon — using pier.c[1] as the crown left the pier topping at
        // y≈13 while the upper road is at y≈20. Crown from py[k] instead.
        {
          const pier = anchor(K(0.845), 1, 8.0);
          if (!onTrack(pier.c[0], pier.c[2], 3.0)) {
            const pb = [pier.r, pier.u, pier.t];
            const footY = groundAt(pier.c[0], pier.c[2], { fallback: pier.c[1] });
            const roadY = py[pier.k];
            const topY = roadY + 0.55;
            // Pier stops 0.15 m under the cap centre so the crown plate does
            // not share a face with the pier top (was 9 m² flatCoplanar).
            const pierH = Math.max(6.0, topY - footY - 0.15);
            const midY = footY - 0.25 + pierH / 2;
            const midLift = midY - pier.c[1];
            const pc = vadd(pier.c, pier.u, midLift);
            const crownLift = topY - pier.c[1];
            modelGroup("suzuka-crossover-green-cheek-left", {
              center: pc, size: [2.4, pierH + 1.2, 6.0], basis: pb,
            }, (stage) => {
              addBox(stage, pc, [1.8, pierH, 5.0], XOVER_GREEN, pb);
              addBox(stage, vadd(pier.c, pier.u, crownLift),
                     [2.2, 0.5, 5.4], XOVER_GREEN_CAP, pb);
            }, { required: true });
          }
        }
      }
      {
        // Lower-road mouth reveal under the raised soffit. Height tracks
        // xoverClear so the portal reads as the underpass opening, not a
        // short stub beside a mid-air slab. Shifted out to avoid sharing a
        // plane with deck piers / abutments (flatCoplanar).
        // Crown from py[kLo] — anchor at dist 7.2 is terrain-seated.
        const pa = anchor(K(0.437), -1, 7.2), pb = [pa.r, pa.u, pa.t];
        const portalH = Math.min(xoverClear - 0.6, 9.5);
        const footY = pa.c[1];
        const midY = py[kLo] + portalH / 2;
        const midLift = midY - footY;
        const pc = vadd(pa.c, pa.u, midLift);
        modelGroup("suzuka-crossover-portal", {
          center: pc, size: [2.2, portalH + 0.8, 18], basis: pb,
        }, (stage) => {
          stage._mat = MAT.CONCRETE;
          addBox(stage, vadd(pa.c, pa.u, midLift), [1.5, portalH, 16], XOVER_DK, pb);
          stage._mat = MAT.METAL;
          addBox(stage, vadd(vadd(pa.c, pa.r, 0.82), pa.u, midLift),
                 [0.16, portalH + 0.08, 16.4], [0.12, 0.16, 0.22], pb);
          addBox(stage, vadd(pa.c, pa.u, (py[kLo] + portalH + 0.12) - footY),
                 [1.8, 0.28, 16.4], [0.08, 0.11, 0.15], pb);
        }, { required: true });
      }
      for (const side of [-1, 1]) {
        // Abutments climb from terrain to the soffit underside so the green
        // crown seats under the upper ribbon — not a mid-gap blob at y≈13.
        // anchor() at dist 9.2 is terrain-seated; crown from lower-road py.
        const ca = anchor(K(0.437), side, 9.2), cb = [ca.r, ca.u, ca.t];
        const footY = groundAt(ca.c[0], ca.c[2], { fallback: ca.c[1] });
        const crownY = py[kLo] + xoverClear - 0.15;
        const abutH = Math.max(6.0, crownY - footY);
        const midY = footY + abutH / 2;
        const midLift = midY - ca.c[1];
        const cc = vadd(ca.c, ca.u, midLift);
        const crownLift = (crownY + 0.22) - ca.c[1];
        modelGroup(`suzuka-crossover-abutment-${side < 0 ? "left" : "right"}`, {
          center: cc, size: [7.6, abutH + 1.2, 12.8], basis: cb,
        }, (stage) => {
          addBox(stage, cc, [6.5, abutH, 12], concrete, cb);
          // Green identity cap — stagger left/right crowns (flatCoplanar).
          addBox(stage, vadd(ca.c, ca.u, crownLift + (side < 0 ? 0 : 0.28)),
                 [7.0, 0.45, 12.5], XOVER_GREEN, cb);
          addBox(stage, vadd(vadd(ca.c, ca.r, side * 3.55), ca.u, midLift),
                 [0.35, Math.min(abutH * 0.55, 6.5), 10.5], steel, cb);
        }, { required: true });
      }

      // THE PARAPET (#16383). `bridges` lifts only the road, so its edge is a drop of up to 13 m and the
      // car's height follows the road at any distance: both edges are walled for the whole raised stretch,
      // and the driving limit is the parapet's own inner face. Panels are overheadSpans because addBox,
      // wall() and recordBarrier are height-blind: over the lower road they drop the panel AND its limit.
      const CAR_CLEAR = 1.1;   // a car's half-width and a little: build-props WALL_CLEAR
      const edgeAt = (k, side, off) => {
        const j = ((k % n) + n) % n, o = side * (hw[j] + off);
        return [px[j] + track.rx[j] * o, py[j], pz[j] + track.rz[j] * o];
      };
      const limitTo = (k, side, off) => {
        const j = ((k % n) + n) % n, bar = side > 0 ? track.barR : track.barL;
        bar[j] = Math.min(bar[j], hw[j] + off - PARA_W / 2 - CAR_CLEAR);
      };
      for (const side of [-1, 1]) {
        for (let k = FLY_K0; k <= FLY_K1; k++) limitTo(k, side, PARA_OFF);
        for (let k = FLY_K0 + 1; k < FLY_K1; k += 2) {   // a panel is two nodes long, centred on k
          if (Math.abs(k - kUp) <= 2) continue;   // the green span below stands here
          const a = edgeAt(k - 1, side, PARA_OFF), b = edgeAt(k + 1, side, PARA_OFF);
          overheadSpan({
            id: `suzuka-flyover-parapet-${side < 0 ? "left" : "right"}-${k}`, frac: k / n,
            clearance: 0.05, minimumClearance: 0, thickness: PARA_H,
            depth: Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) + 0.1, span: PARA_W,
            offset: side * (hw[k] + PARA_OFF), supports: false, color: concrete,
          });
        }
        // Its two ends flare out to the run-off (the TecPro's gap on the left exit), on the ground.
        // Under 1.5 m a node: a steeper step is feathered back into open ground (featherBarrierEnds).
        for (const [from, dir, to] of [[FLY_K0, -1, 10.45], [FLY_K1, 1, side < 0 ? FLY_TECPRO + PARA_W / 2 : 10.45]]) {
          const nodes = Math.ceil((to - PARA_OFF) / 0.95);
          for (let i = 0; i < nodes; i++) {
            const o0 = PARA_OFF + (to - PARA_OFF) * i / nodes, o1 = PARA_OFF + (to - PARA_OFF) * (i + 1) / nodes;
            const a = edgeAt(from + dir * i, side, o0), b = edgeAt(from + dir * (i + 1), side, o1);
            limitTo(from + dir * (i + 1), side, o1);
            const len = Math.hypot(b[0] - a[0], b[2] - a[2]), t = [(b[0] - a[0]) / len, 0, (b[2] - a[2]) / len];
            const mx = (a[0] + b[0]) / 2, mz = (a[2] + b[2]) / 2, road = (a[1] + b[1]) / 2;
            const foot = Math.min(road, groundAt(mx, mz, { fallback: road })) - 0.4, top = road + 0.05 + PARA_H;
            addBox(out, [mx, (foot + top) / 2, mz], [PARA_W, top - foot, len + 0.2], concrete, [[t[2], 0, -t[0]], [0, 1, 0], t]);
          }
        }
      }

      // ── Honda orange accent on main grandstand (start/finish STAND side, opposite the pits) ───────
      {
        const hk = Math.round(n * 0.00) % n;
        const ah = anchor(hk, STAND, 22.4);
        const bh = [ah.r, ah.u, ah.t];
        modelGroup("suzuka-main-stand-crown", {
          center: vadd(ah.c, ah.u, 17.5), size: [3.2, 5.0, 44], basis: bh,
        }, (stage) => {
          addBox(stage, vadd(ah.c, ah.u, 16), [3.2, 2.4, 44], [0.98, 0.52, 0.08], bh);
          addBox(stage, vadd(ah.c, ah.u, 18.8), [3.0, 1.2, 44], [0.92, 0.92, 0.94], bh);
        }, { required: true });
      }

      // ── Scenic towers on mid-lap hills (Spoon / back sector) ─────────────────
      tower(Math.round(n * 0.50) % n, 1, 160, 6, 19, { col: [0.78, 0.80, 0.84], seg: 6, cap: true, capCol: neonRed, mast: 3 });
      tower(Math.round(n * 0.62) % n, -1, 170, 6, 20, { col: [0.80, 0.82, 0.86], seg: 6, cap: true, capCol: neonBlue, mast: 4 });

      // ── Lamp posts along the main straight and key corners ───────────────────
      every(35, (k) => {
        const side = hash(k * 13) < 0.5 ? -1 : 1;
        const ldist = 10 + hash(k * 37) * 4;
        if (onTrack(px[k] + track.rx[k] * side * (hw[k] + ldist),
                    pz[k] + track.rz[k] * side * (hw[k] + ldist), 2)) return;
        const lp4 = anchor(k, side, ldist), lb4 = [lp4.r, lp4.u, lp4.t];
        addCyl(out, lp4.c, 0.13, 9, steel, 5, lb4);
        addBox(out, vadd(lp4.c, lp4.u, 9.18), [1.6, 0.4, 1.0], lampHead, lb4);
      });

      stand(0.00,  STAND, 15, 52, { livery: "navy", tiers: 2, roof: "cantilever",
        suites: true, endWalls: true, pylons: true }); // Main grandstand V1/V2 — STAND, opposite the pits; navy base under the Honda crown accent
      // Stepped dark-blue seating rows — wave-3 identity under the main canopy.
      {
        const a = anchor(K(0.0), STAND, 18);
        if (!onTrack(a.c[0], a.c[2], 16)) {
          const b = [a.r, a.u, a.t];
          const NAVY_A = [0.16, 0.24, 0.42], NAVY_B = [0.20, 0.28, 0.48];
          modelGroup("suzuka-main-stand-tiers", {
            center: vadd(a.c, a.u, 5), size: [14, 12, 48], basis: b,
          }, (stage) => {
            stage._mat = MAT.CONCRETE;
            for (let tier = 0; tier < 4; tier++) {
              const y0 = 1.2 + tier * 2.2;
              const w = 10 - tier * 0.8;
              addBox(stage, vadd(vadd(a.c, a.r, STAND * tier * 0.9), a.u, y0),
                [w, 1.8, 44 - tier * 2], (tier % 2) ? NAVY_A : NAVY_B, b);
            }
            // Flat white canopy over the top tier.
            stage._mat = MAT.METAL;
            addBox(stage, vadd(a.c, a.u, 10.4), [12, 0.55, 46], [0.92, 0.93, 0.94], b);
          }, { required: true });
        }
      }
      stand(0.15,  1, 15, 28, { livery: "steel", roof: "truss" });         // Esses — compact bank on the rising outside
      stand(0.28, -1, 9, 28,  { livery: "orange", roof: "flat" });      // Degner entry
      stand(0.45,  1, 9, 38,  { livery: "navy", tiers: 2, endWalls: true }); // Hairpin
      stand(0.94,  1, 9, 35,  { livery: "steel", roof: "truss", endWalls: true });  // Casio Triangle right
      stand(0.94, -1, 9, 35,  { livery: "navy", roof: "truss", endWalls: true });   // Casio Triangle left
      // Giant screens at Casio + main straight — Japan.gp grandstand map notes
      // large TV screens at the B/C and Q1/Q2 Casio stands
      // (https://www.japan.gp/en/map-of-the-grandstands-27). Exact screen size
      // UNCERTAIN; these are modest representative frames, not a measured LED wall.
      {
        const screen = (frac, side, gap, w, h) => {
          const a = anchor(K(frac), side, gap), b = [a.r, a.u, a.t];
          if (onTrack(a.c[0], a.c[2], Math.max(w, h) / 2)) return;
          out._mat = MAT.METAL;
          addBox(out, vadd(a.c, a.u, h / 2 + 3.2), [0.85, h, w], steel, b);
          out._mat = MAT.GLASS;
          addBox(out, vadd(vadd(a.c, a.u, h / 2 + 3.2), a.r, side * -0.5),
                 [0.35, h * 0.86, w * 0.9], [0.12, 0.55, 0.72], b);
          out._mat = MAT.METAL;
          for (const dz of [-w * 0.38, w * 0.38])
            addBox(out, vadd(vadd(a.c, a.u, 2.2), a.t, dz), [0.5, 4.4, 0.5], steel, b);
          out._mat = 0;
        };
        screen(0.94, 1, 22, 11, 6.5);
        screen(0.012, STAND, 26, 12, 7.0);   // was (0.02, +1, 36): on -1 there it met a forest tree (clip 0.85 m)
      }
      // Gap was 8 m — day orbit @ 0.50 sat inside this orange mass (#3366).
      stand(0.50,  1, 22, 24, { livery: "orange" });                   // Mid-circuit flex stand
      stand(0.8764, 1, 18, 24, { livery: "orange", endWalls: true }); // 130R exit terrace, where the end panel clears the rear shell

      openBank(0.205, 1, 20, 22, { rows: 9, rise: 0.70, setback: 0.92,
        frameCol: [0.58, 0.60, 0.64], plankCol: [0.66, 0.67, 0.70], density: 0.72 });
      openBank(0.750, 1,  8, 26, { rows: 7, rise: 0.72, setback: 0.95,
        frameCol: [0.56, 0.58, 0.62], plankCol: [0.64, 0.65, 0.68], density: 0.66 });

      const hillHalf = (lenM) => (lenM / 2) / track.total;
      terrace(0.611, 0.629, -1, 11, {
        rows: 4, rise: 0.72, depth: 1.8, density: 0.52, step: 10,
        conc: [0.50, 0.52, 0.55], concAlt: [0.42, 0.45, 0.50],
        crowd: [navy, steel, [0.78, 0.34, 0.12], [0.82, 0.82, 0.80]],
        retainer: true, backWall: true,
      });
      {
        // The shared terrace follows Spoon's arc; this compact rear spine gives
        // the complete landmark a required, stable diagnostic identity.
        const sa = anchor(K(0.62), -1, 20.5), sb = [sa.r, sa.u, sa.t];
        const sc = vadd(sa.c, sa.u, 1.7);
        modelGroup("suzuka-spoon-terrace", {
          center: sc, size: [4.4, 3.8, 32], basis: sb,
        }, (stage) => {
          stage._mat = MAT.CONCRETE;
          addBox(stage, sc, [3.8, 3.4, 30], [0.42, 0.45, 0.50], sb);
          stage._mat = MAT.METAL;
          addBox(stage, vadd(sa.c, sa.u, 3.48), [4.2, 0.28, 31], navy, sb);
          for (const z of [-12, -4, 4, 12])
            addBox(stage, vadd(vadd(sa.c, sa.t, z), sa.u, 2.1),
                   [4.1, 0.16, 0.22], steel, sb);
        }, { required: true });
      }
      spectatorHill(0.84 - hillHalf(36), 0.84 + hillHalf(36), 1, 8,
        { rows: 4, density: 0.5 });  // 130R
      {
        // A narrow vertical bank sits just behind the existing soft hill so it
        // reads from the flat-out approach without broadening the footprint.
        const ba = anchor(K(0.84), 1, 12.5), bb = [ba.r, ba.u, ba.t];
        const bc = vadd(ba.c, ba.u, 7.2);
        modelGroup("suzuka-130r-bank", {
          center: bc, size: [4.8, 14.8, 54], basis: bb,
        }, (stage) => {
          stage._mat = MAT.METAL;
          addBox(stage, bc, [3.4, 14.4, 52], navy, bb);
          addBox(stage, vadd(ba.c, ba.u, 14.45), [4.0, 0.45, 53], steel, bb);
          for (const z of [-21, -14, -7, 0, 7, 14, 21])
            addBox(stage, vadd(vadd(ba.c, ba.t, z), ba.u, 7.2),
                   [3.8, 14.4, 0.20], steel, bb);
          stage._mat = MAT.FABRIC;
          addBox(stage, vadd(vadd(ba.c, ba.r, -1.78), ba.u, 9.3),
                 [0.22, 4.6, 49], [0.16, 0.22, 0.38], bb);
        }, { required: true });
      }

      {
        const CULM   = [0.62, 0.66, 0.36];
        const CULM_D = [0.52, 0.58, 0.30];
        const LEAF   = [0.30, 0.52, 0.24];
        const LEAF_L = [0.38, 0.60, 0.28];
        for (const [sf, side, gap] of [
          [0.118, -1, 44], [0.152, -1, 52], [0.196,  1, 46],
          [0.335,  1, 58], [0.408, -1, 50], [0.523,  1, 42],
          [0.596, -1, 56], [0.678,  1, 48], [0.742, -1, 44],
          [0.878,  1, 54],
        ]) {
          const kk = K(sf);
          // A grove is 14-22 culms in a tight clump, not a scatter.
          const count = 14 + Math.floor(hash(kk * 13 + gap) * 9);
          for (let i = 0; i < count; i++) {
            const hv = hash(kk * 7 + i * 31 + gap);
            const hv2 = hash(kk * 11 + i * 17);
            const gx = (i % 5) - 2, gz = Math.floor(i / 5) - 1.5;
            const a = anchor(kk + Math.round(gx * 2.2 + (hv - 0.5) * 1.4),
                             side, gap + gz * 4.6 + (hv2 - 0.5) * 2.0);
            if (onTrack(a.c[0], a.c[2], 12)) continue;
            const b = [a.r, a.u, a.t];
            const ht = 11 + hv * 7;
            out._mat = MAT.WOOD;
            // The culm itself: very thin, very tall, faintly leaning.
            addCyl(out, a.c, 0.10 + hv2 * 0.05, ht,
                   hv < 0.5 ? CULM : CULM_D, 4, b);
            out._mat = MAT.FOLIAGE;
            // Foliage only in the top third — that is the whole silhouette.
            addCone(out, vadd(a.c, a.u, ht * 0.66), 0.85 + hv2 * 0.7, ht * 0.34,
                    hv2 < 0.5 ? LEAF : LEAF_L, 5, b);
            addCone(out, vadd(a.c, a.u, ht * 0.84), 0.6 + hv * 0.45, ht * 0.2,
                    LEAF_L, 5, b);
            out._mat = 0;
          }
        }
      }

      {
        const a = anchor(K(0.648), -1, 96);
        if (!onTrack(a.c[0], a.c[2], 24)) {
          const b = [a.r, a.u, a.t];
          const VERM  = [0.74, 0.18, 0.12];
          const TIMB  = [0.40, 0.28, 0.19];
          const ROOF  = [0.28, 0.30, 0.28];
          const WALL  = [0.80, 0.78, 0.72];
          modelGroup("suzuka-shrine", {
            center: vadd(a.c, a.u, 4.5), size: [22, 12, 14], basis: b,
          }, (stage) => {
            stage._mat = MAT.WOOD;
            for (const t of [-2.9, 2.9]) {
              addCyl(stage, vadd(a.c, a.t, t), 0.30, 5.2, VERM, 6, b);
            }
            addBox(stage, vadd(a.c, a.u, 5.35), [0.42, 0.40, 8.0], VERM, b);
            addBox(stage, vadd(a.c, a.u, 5.72), [0.56, 0.26, 8.9], [0.60, 0.14, 0.10], b);
            addBox(stage, vadd(a.c, a.u, 4.15), [0.34, 0.32, 6.6], VERM, b);
            // Stone steps climbing away from the torii to the honden.
            // +0.12 lift: ground-audit buried the bottom tread 0.08 m into the
            // Spoon-side rise (pre-pass shrine steps in this file).
            stage._mat = MAT.STONE;
            for (let i = 0; i < 6; i++) {
              addBox(stage, vadd(vadd(a.c, a.r, 2.2 + i * 1.5), a.u, 0.34 + i * 0.42),
                     [1.5, 0.44, 4.2], [0.72, 0.71, 0.66], b);
            }
            // A pair of stone lanterns flanking the approach.
            for (const t of [-3.4, 3.4]) {
              const lc = vadd(vadd(a.c, a.t, t), a.r, 1.4);
              addCyl(stage, lc, 0.24, 1.1, [0.70, 0.69, 0.64], 6, b);
              addBox(stage, vadd(lc, a.u, 1.5), [0.62, 0.62, 0.62], [0.76, 0.75, 0.70], b);
              addPyramid(stage, vadd(lc, a.u, 1.8), [1.0, 0.5, 1.0], [0.66, 0.65, 0.60], b);
            }
            stage._mat = MAT.WOOD;
            const hc = vadd(vadd(a.c, a.r, 12.5), a.u, 2.6);
            addBox(stage, hc, [6.0, 3.4, 8.0], WALL, b);
            for (const t of [-3.2, 3.2]) {
              addCyl(stage, vadd(vadd(hc, a.t, t), a.u, -1.7), 0.22, 3.4, TIMB, 5, b);
            }
            stage._mat = 0;
            // addPrism is BASE-anchored (js/track/core/geom.js addPrism note);
            // the wall box (hc, height 3.4) tops out at hc+1.7, so the old
            // hc+2.7 base left the roof 1.0 m clear of the wall it should
            // cap (measured via float-audit). Based at hc+1.5 — a 0.2 m
            // overlap into the wall/fascia, matching the fascia board
            // immediately below.
            addPrism(stage, vadd(hc, a.u, 1.5), [8.6, 2.6, 10.4], ROOF, b);
            addBox(stage, vadd(hc, a.u, 1.5), [8.8, 0.34, 10.6], TIMB, b);
          });
        }
      }
      // ── Racing Kit paddock furniture (CC0 k_ models, assets/pack; #1618) ──
      // bakedModel is a pure enhancement (false when the pack lacks the id) and
      // carries its own road guard; ids stay string literals so ensureScenery
      // fetches them. Tents behind the paddock, TV camera pods at the big corners.
      for (const s of [0.96, 0.985, 0.01]) bakedModel("k_tentlong", K(s), pitSide, 95, { scale: 2.4 });
      for (const [s, side] of [[0.1198, 1], [0.3404, 1], [0.4213, 1], [0.8549, 1], [0.9275, 1]])
        bakedModel("k_camera_exclusive", K(s), side, 13, { scale: 3 });
    };
