/* Apex 26 — VEGAS scenery (data only), split out of js/circuits/vegas.js.
   LAZY_SCENERY (tools/manifest.cjs): no <script> tag. game.js fetches the ONE
   circuit a session builds; all 40 together were 1,083 KB of the boot wall for
   a player who races one of them. tools/manifest.cjs and
   tests/unit/load-order.test.mjs hold the lockstep. */
"use strict";
(window.TrackScenery = window.TrackScenery || {})["vegas"] =
  function (api) {
      const { K, lapBounds, out, MAT, seat, pyMin, place, backdrop, addBox, addCyl,
        addFrustum, groundPatch, along, anchor, vadd, onTrack, building, tower, billboard, grandstandEx, marshalPost, gantry, palm, wall, tyreWall, hash,
        cityFront, modelGroup, overheadSpan, waterSurface, circuitKit, landmarkKit, broadcastCompound, cameraTower,
        bakedModel, groundAt, foundation } = api;

      const ferrisWheel = (k, side, dist, radius) => {
        const a = anchor(k, side, dist);
        const hub = vadd(a.c, a.u, radius + 5);
        modelGroup("vegas-high-roller", {
          center: hub,
          size: [10, radius * 2 + 14, radius * 2 + 14],
          basis: [a.r, a.u, a.t],
        }, (stage) => {
          const rim = [];
          const seg = 16;
          stage._mat = MAT.METAL;
          for (const along of [-4, 4]) {
            const foot = vadd(a.c, a.t, along);
            addBox(stage, vadd(foot, a.u, (radius + 5) / 2),
              [1.4, radius + 5, 1.4], [0.22, 0.22, 0.25], [a.r, a.u, a.t]);
          }
          // Axis offset ±6 cm — landmarkKit.wheelStrut. A flat wheel puts
          // all 32 members on one plane (structures.js ferrisWheel note).
          for (let i = 0; i < seg; i++) {
            const ang = i / seg * 6.2832;
            rim.push(vadd(vadd(hub, a.t, Math.cos(ang) * radius), a.u, Math.sin(ang) * radius));
          }
          const HUB_R = 2.0;
          for (let i = 0; i < seg; i++) {
            const d = [rim[i][0] - hub[0], rim[i][1] - hub[1], rim[i][2] - hub[2]];
            const L = Math.hypot(d[0], d[1], d[2]) || 1;
            const root = [hub[0] + d[0] / L * HUB_R, hub[1] + d[1] / L * HUB_R,
                          hub[2] + d[2] / L * HUB_R];
            landmarkKit.wheelStrut(stage, {
              p0: root, p1: rim[i], thick: 0.28, color: [0.34, 0.36, 0.42],
              offset: i % 2 ? 0.06 : -0.06, radial: a.r,
            });
            landmarkKit.wheelStrut(stage, {
              p0: rim[i], p1: rim[(i + 1) % seg], thick: 0.38, color: [0.82, 0.90, 1.00],
              offset: i % 2 ? -0.06 : 0.06, radial: a.r,
            });
            const cabCol = [CYAN, MAGENTA, GOLD, LIME][i % 4];
            addBox(stage, vadd(rim[i], a.u, -1.2), [2.4, 2.2, 2.4], cabCol, [a.r, a.u, a.t]);
          }
          addBox(stage, hub, [3.5, 3.5, 3.5], [0.72, 0.78, 0.88], [a.r, a.u, a.t]);
        }, { required: true });
      };

      // Neon night palette — hyper-saturated Vegas colours
      const WARM = [1.0, 0.85, 0.45];     // casino gold glow / tungsten uplighting
      const GOLD = [1.0, 0.70, 0.20];     // hotter gold spotlights
      const MAGENTA = [1.0, 0.10, 0.70]; // hot neon magenta
      const CYAN = [0.20, 0.90, 1.00];    // bright neon cyan / aqua
      const VIOLET = [0.75, 0.20, 1.00];  // vivid neon purple / indigo
      const LIME = [0.60, 1.00, 0.35];    // neon lime green
      const ROSE = [1.00, 0.25, 0.55];    // hot rose / pink
      const BLUE = [0.25, 0.55, 1.00];    // neon blue
      const RED = [1.00, 0.15, 0.25];     // neon red
      const LED = [0.98, 0.98, 1.0];      // bright white LED facade / pixel lights
      const DARKROCK = [0.16, 0.06, 0.05];
      const NEON = [MAGENTA, CYAN, VIOLET, LIME, WARM, GOLD, ROSE, BLUE, RED];  // expanded palette

      const LOT_ASPHALT = [0.10, 0.10, 0.12];
      const LOT_STRIPE = [0.86, 0.82, 0.44];
      const TUBE = [0.62, 0.63, 0.66], PLANK = [0.74, 0.75, 0.78];
      const LOT_FANS = [
        [0.11, 0.12, 0.16], [0.16, 0.16, 0.21], [0.13, 0.14, 0.18], [0.20, 0.19, 0.24],
        [0.11, 0.12, 0.16], [2.4, 2.2, 1.9], [0.34, 0.20, 0.30], [0.18, 0.22, 0.32],
      ];
      const lotBleacher = (id, s, side, gap, bays, opts) => {
        opts = opts || {};
        const rows = opts.rows || 7, pitch = 6.8, len = bays * pitch;
        const ribbon = opts.ribbon || NEON[Math.round(s * 31) % NEON.length];
        const k = K(s), a0 = anchor(k, side, gap + 8), b = [a0.r, a0.u, a0.t];
        const IN = -side;                       // +1 along a.r faces the track
        const topH = 2.2 + rows * 1.38;
        // The lot is 16 m deep: one anchor sample left its far half, and every
        // stall line, up to 1.7 m under the verge rising behind it (ground-
        // audit buried, 117 prims). Lift the whole rig to the HIGHEST ground
        // under the lot and stand it on a plinth down to the lowest.
        const lotSz = [17, len + 3];
        const hi = groundAt(a0.c[0], a0.c[2], { size: lotSz, basis: b, pick: "hi", fallback: a0.c[1] });
        const lift = hi - a0.c[1] > 0.03 ? hi - a0.c[1] + 0.02 : 0;
        const a = Object.assign({}, a0, { c: vadd(a0.c, a0.u, lift) });
        modelGroup(id, {
          center: vadd(a.c, a.u, (topH + 2.5) / 2),
          size: [17, topH + 2.5, len + 4], basis: b,
        }, (stage) => {
          // The lot itself, stall lines still painted on it.
          if (lift) foundation(stage, { center: a.c, size: [15.9, len + 2.9], top: a.c[1],
                                        basis: b, col: [0.30, 0.30, 0.33], embed: 0.3 });
          addBox(stage, vadd(a.c, a.u, 0.08), [16, 0.16, len + 3], LOT_ASPHALT, b);
          for (let i = 0; i * 2.8 < len + 2; i++)
            addBox(stage, vadd(vadd(a.c, a.t, -len / 2 - 1 + i * 2.8), a.r, IN * 6.6),
              [3.2, 0.04, 0.14], LOT_STRIPE, b);
          stage._mat = MAT.METAL;
          for (let i = 0; i <= bays; i++) {
            const p = vadd(a.c, a.t, (i - bays / 2) * pitch);
            seat.cyl(stage, vadd(p, a.r, IN * 5.0), 0.14, 2.2, TUBE, 5, b);
            seat.cyl(stage, vadd(p, a.r, -IN * 5.0), 0.16, topH, TUBE, 5, b);
            // Scaffold lifts read as horizontal ledgers; one per 2.4 m.
            for (let y = 2.2; y < topH; y += 2.4)
              addBox(stage, vadd(p, a.u, y), [10.2, 0.11, 0.11], TUBE, b);
          }
          for (let t = 0; t < rows; t++) {
            const lat = IN * (4.5 - t * 1.28), y = 1.4 + t * 1.38;
            seat.box(stage, vadd(vadd(a.c, a.r, lat), a.u, y), [1.28, 0.14, len], PLANK, b);
            seat.box(stage, vadd(vadd(a.c, a.r, lat), a.u, y + 0.14), [0.9, 0.7, len - 1.4],
              [0.60, 0.61, 0.64], b);
            stage._mat = MAT.FABRIC;
            // Crowd = one continuous dark BAND plus sparse speckle, never one
            // box per seat. At ~1 m spacing this loop was emitting ~30 bodies
            // per row on every row of every bleacher, and Vegas is already the
            // heaviest circuit in the fleet. A night crowd reads as an unbroken
            // dark mass anyway — the individual bodies were invisible; what the
            // eye actually picks up is the scatter of phone screens on top of
            // it, which is what the speckle below is for.
            seat.box(stage, vadd(vadd(a.c, a.r, lat), a.u, y + 0.80),
              [0.58, 0.80, len - 2.2], LOT_FANS[0], b);
            // Speckle stands PROUD of the band — taller, and nudged trackward so
            // it is never coplanar with it. Buried inside the band it would cost
            // vertices and show nothing.
            const cnt = Math.min(13, Math.floor(len / 4.4));
            for (let j = 0; j < cnt; j++) {
              const h2 = hash(k * 19 + t * 53 + j * 41);
              if (h2 < 0.46) continue;
              seat.box(stage,
                vadd(vadd(vadd(a.c, a.r, lat + IN * 0.08), a.t,
                  (j / (cnt - 1) - 0.5) * (len - 4)), a.u, y + 1.06),
                [0.50, 1.12, 1.5], LOT_FANS[Math.floor(h2 * 53) % LOT_FANS.length], b);
            }
            stage._mat = MAT.METAL;
          }
          // Bolt-on stair tower at one end — the giveaway that this is rented.
          {
            const e = vadd(a.c, a.t, -(len / 2 + 2.0));
            // Foot 0.1 m under the lot's: flush, the undersides z-fought.
            seat.box(stage, vadd(vadd(e, a.r, -IN * 1.5), a.u, -0.1), [7.4, topH + 0.1, 3.4], [0.30, 0.31, 0.34], b);
            for (let f = 0; f * 2.4 < topH; f++)
              addBox(stage, vadd(vadd(e, a.r, -IN * 1.5), a.u, 1.2 + f * 2.4),
                [7.6, 0.16, 3.6], TUBE, b);
          }
          stage._mat = 0;
          addBox(stage, vadd(vadd(a.c, a.r, IN * 5.4), a.u, 1.6), [0.2, 1.5, len], ribbon, b);
          addBox(stage, vadd(vadd(a.c, a.r, IN * 5.5), a.u, 0.55), [0.12, 0.3, len],
            [0.06, 0.06, 0.09], b);
        });
      };

      // RACING-frame helper. File s = 0 is the scenery origin
      // (sceneryStartFrac), not the start line — see gantry comment below.
      const sl = (f) => (((f + CircuitKit.startFrac(api.def)) % 1) + 1) % 1;

      // The debris fence is the engine's (def.barrier.fence, #8183); no scenery fence runs here.
      // Tyre walls use sceneryRange (authored + _sceneryShift). Pass sl() so
      // the Sphere chicane stack sits at racing T7/T8, not mid-Koval.
      tyreWall(sl(0.305), sl(0.345), -1, 1.2, MAGENTA);             // Sphere chicane apex
      tyreWall(sl(0.955), sl(0.985), 1, 1.2, CYAN);                // Harmon chicane apex
      // Lit hoarding band on the barrier top — continuous neon advertising.
      for (const [s0, s1, side] of [
        [0.00, 0.32,  1], [0.34, 0.64,  1], [0.66, 0.98,  1],
        [0.02, 0.121, -1], [0.192, 0.33, -1], [0.35, 0.65, -1], [0.67, 0.97, -1],
      ]) wall(s0, s1, side, 2.4, 1.5,
              NEON[Math.round(s0 * 13) % NEON.length], 0.35);

      // Marshal posts dotted around the lap (off the tarmac via clearance guard)
      for (const [s, side] of [[0.12, 1], [0.22, -1], [0.33, 1], [0.49, -1],
                               [0.62, 1], [0.78, -1], [0.92, 1]]) {
        marshalPost(K(s), side, 4.5);
      }
      // Start/finish + DRS gantries spanning the track. The start one stands
      // over the REAL line, re-keyed through sl() (the brands_hatch idiom):
      // this file's s = 0 is the scenery origin (sceneryStartFrac 0.8575), not
      // the racing start line — bare K(0.30) put the Sphere on Koval (~racing
      // 0.14) and the Strip canyon densify on Sands Ave. sl(r) maps a racing
      // fraction r onto the authored frame. Measured 2026-10-05 (apex-eval
      // overhead frac + orbit shots): strip-gateway authored 0.66 → racing
      // 0.503; Sphere at authored 0.30 visible from racing 0.143, not 0.30.
      gantry(sl(0.005), 9.5, [0.12, 0.12, 0.16], { spanSupports: false }); // portal supplies both masts
      gantry(sl(0.50), 8.5, [0.12, 0.12, 0.16]);                      // DRS detection on Strip
      gantry(sl(0.80), 8.5, [0.12, 0.12, 0.16]);

      const { cx, cz, radius: trad } = lapBounds();
      // Far desert ring — keep it as hinterland, not the day-orbit hero (#3363).
      // Fewer, lower, further mounds so Strip hotel massing reads first.
      const ring = trad + 680;
      const desertN = 12;
      for (let i = 0; i < desertN; i++) {
        const a = i / desertN * 6.2832, h = hash(i * 7 + 3), h2 = hash(i * 13 + 2);
        const mx = cx + Math.cos(a) * ring, mz = cz + Math.sin(a) * ring;
        if (onTrack(mx, mz, 60)) continue;
        const mh = 22 + h * 34, baseR = 120 + h2 * 90;
        const rock = [DARKROCK[0] * (0.9 + h * 0.4), DARKROCK[1] * (0.9 + h * 0.4), DARKROCK[2] * (0.95 + h * 0.5)];
        addFrustum(out, [mx, pyMin - 4, mz], baseR * 1.5, baseR * 0.95, mh * 0.42, [rock[0] * 1.1, rock[1] * 1.1, rock[2] * 1.1], 6);
        addFrustum(out, [mx, pyMin - 4 + mh * 0.30, mz], baseR, baseR * 0.58, mh * 0.7, rock, 6);
      }

      // Far skyline — day-readable hotel glass / cream (not neon-washed grey
      // ziggurats). Neon crown bands stay for night; walls must read by day.
      {
        const sky = trad + 300;
        const skyN = 44;
        // Cream / copper / cool-glass hotel skins (day orbit identity).
        const SKYWALL = [
          [0.72, 0.68, 0.58], [0.58, 0.62, 0.70], [0.66, 0.58, 0.50],
          [0.62, 0.66, 0.72], [0.70, 0.64, 0.56], [0.54, 0.58, 0.66],
        ];
        for (let i = 0; i < skyN; i++) {
          const a = i / skyN * 6.2832, h = hash(i * 11 + 17), h2 = hash(i * 23 + 5);
          const rr = sky + (hash(i * 31 + 9) - 0.5) * 160;
          const mx = cx + Math.cos(a) * rr, mz = cz + Math.sin(a) * rr;
          if (onTrack(mx, mz, 80)) continue;
          const slim = (i % 5 === 1) ? 0.62 : (i % 5 === 3) ? 1.18 : 1.0;
          const bh = 50 + h * 130, bw = (34 + h2 * 30) * slim, bd = (34 + h2 * 26) * (2.0 - slim * 0.5);
          const skin = SKYWALL[i % SKYWALL.length];
          const baseH = bh * 0.78;
          addBox(out, [mx, pyMin + baseH / 2, mz], [bw, baseH, bd], skin);
          // thin dark floor spandrels — storey rhythm without the checker
          const floors = Math.max(3, Math.round(baseH / 18));
          for (let f = 1; f < floors; f++) {
            addBox(out, [mx, pyMin + f * (baseH / floors), mz], [bw * 1.02, 0.9, bd * 1.02], [0.22, 0.20, 0.18]);
          }
          // Setback crown (box, not frustum) — hotel top, not a desert ziggurat.
          const crownCol = [skin[0] * 0.88, skin[1] * 0.88, skin[2] * 0.90];
          addBox(out, [mx, pyMin + baseH + (bh - baseH) / 2, mz],
            [bw * 0.72, bh - baseH, bd * 0.72], crownCol);
          const neon = NEON[i % NEON.length];
          addBox(out, [mx, pyMin + bh - 2, mz], [bw * 0.55, 3, bd * 0.55], neon);   // bright crown band
          // spires on the taller landmark towers
          if (h > 0.55) {
            addCyl(out, [mx, pyMin + bh, mz], 0.4, 6 + h * 16, [0.5, 0.5, 0.56], 4);
            addBox(out, [mx, pyMin + bh + 6 + h * 16, mz], [1.2, 1.2, 1.2], RED);  // beacon
          }
        }
      }

      const lampPost = (k, side, dist) => {
        const a = anchor(k, side, dist), b = [a.r, a.u, a.t];
        // Slim mast
        // A culled mast (pit keep-out / on-road guard) takes its arm and head with it.
        if (addCyl(out, a.c, 0.22, 12, [0.28, 0.28, 0.32], 5, b) === false) return;
        // Cobra arm reaches inward across the verge.
        const armPt = vadd(a.c, a.u, 12);
        addBox(out, vadd(armPt, a.r, -side * 1.5), [3.0, 0.2, 0.2], [0.30, 0.30, 0.34], b);
        const headPt = vadd(vadd(armPt, a.r, -side * 3.0), a.u, -0.3);
        addBox(out, headPt, [2.8, 0.5, 1.8], SceneryLamps.lit([0.98, 0.95, 0.82], api.night), b);
      };

      // Lamp posts along the pit straight / paddock sector (racing 0.965–0.05):
      // bare authored K(s) stood ~0.157 lap early, on the Harmon approach.
      for (let s = 0.965; s <= 1.045; s += 0.018) {
        lampPost(K(sl(s)), -1, 11);
        lampPost(K(sl(s + 0.009)), 1, 11);
      }
      // Lamp posts around T1–T5 sector (racing 0.055–0.115)
      for (let s = 0.055; s <= 0.115; s += 0.022) {
        lampPost(K(sl(s)), (s < 0.085 ? 1 : -1), 12);
      }
      // Lamp posts along the full Strip (racing 0.48–0.82) — setback clears neonTower.
      for (let s = 0.48; s <= 0.82; s += 0.022) {
        lampPost(K(sl(s)), -1, 16);
        lampPost(K(sl(s + 0.011)), 1, 16);
      }
      // Lamp posts on the final straight / Harmon approach (racing 0.83–0.97)
      for (let s = 0.83; s <= 0.97; s += 0.020) {
        lampPost(K(sl(s)), 1, 12);
        lampPost(K(sl(s + 0.010)), -1, 12);
      }

      {
        // One neon strip run: sideOf / poolOf pick the side and NEON entry per
        // step (the three runs below kept different formulas; output unchanged).
        const stripNeon = (s0, s1, step, gap, sideOf, poolOf) => {
          let j = 0;
          for (let s = s0; s <= s1; s += step, j++) {
            const side = sideOf(s, j);
            const a = anchor(K(sl(s)), side, gap);
            const poolNeon = NEON[poolOf(s, j, side)];
            const dimN = [poolNeon[0] * 0.55, poolNeon[1] * 0.55, poolNeon[2] * 0.55];
            // Narrow lateral footprint (3.2 m) kept well past the edge; long along-track
            addBox(out, vadd(a.c, a.u, 0.12), [3.2, 0.18, 14], dimN, [a.r, a.u, a.t]);
          }
        };
        // pit/paddock verge (racing fracs via sl, like the plaza)
        stripNeon(0.97, 1.04, 0.028, 3.2, (s, j) => (j % 2) ? 1 : -1,
          (s, j, side) => (j * 3 + (side > 0 ? 1 : 0)) % NEON.length);
        // Strip + Harmon verges: racing fracs via sl() so neon follows the Blvd.
        stripNeon(0.485, 0.815, 0.022, 3.0, (s) => (Math.round(s * 50) % 2) ? 1 : -1,
          (s) => Math.round(s * 40) % NEON.length);
        stripNeon(0.83, 0.96, 0.028, 3.2, (s) => (Math.round(s * 40) % 2) ? 1 : -1,
          (s) => Math.round(s * 37) % NEON.length);
      }

      const grandPrixPlaza = (k, side, gap) => {
        const W = 42, LEN = 118, H = 38;             // overall lateral / along-track / height envelope
        const dist = gap + W / 2;                    // podium CENTRE clearance (matches building()'s convention)
        const a = anchor(k, side, dist), b = [a.r, a.u, a.t];
        const GLASS = [0.14, 0.30, 0.46];             // cool glazed curtain wall — a landmark, not a casino
        const GLASS_LIT = [0.55, 0.85, 1.10];         // HDR-bright lit tier band / roof accents
        const FRAME = [0.22, 0.23, 0.27];
        modelGroup("vegas-grand-prix-plaza", {
          center: vadd(a.c, a.u, H / 2),
          size: [W + 4, H + 2, LEN + 4],
          basis: b,
        }, (stage) => {
          // Level 1-2: wide glass podium (the "300,000 sq ft" base).
          addBox(stage, vadd(a.c, a.u, 9), [W, 18, LEN], GLASS, b);
          addBox(stage, vadd(a.c, a.u, 18.4), [W + 0.6, 0.8, LEN + 0.6], FRAME, b);
          // Projecting hospitality box with a folded blue canopy overlooking
          // the pit straight. Frames run to the deck beneath the upper floor.
          const at = (x, y, z) => vadd(vadd(vadd(a.c, a.r, x), a.u, y), a.t, z);
          addBox(stage, at(21.55, 10.96, 0), [1.83, 7.4, 68], [0.26, 0.48, 0.56], b);
          addBox(stage, at(21.65, 14.92, 0), [2.58, 0.62, 71], [0.82, 0.84, 0.87], b);
          for (let i = -3; i <= 3; i++)
            addBox(stage, at(22.56, 11.04, i * 11), [0.4, 7.62, 0.53], FRAME, b);
          // Level 3: setback upper floor (recedes from the street-facing edge).
          const l3 = LEN * 0.74;
          const c3 = vadd(vadd(a.c, a.r, side * 3), a.u, 24);
          addBox(stage, c3, [W * 0.82, 10, l3], GLASS, b);
          addBox(stage, vadd(vadd(a.c, a.r, side * 3), a.u, 29.2), [W * 0.82 + 0.5, 0.6, l3 + 0.5], FRAME, b);
          // Level 4: further-setback penthouse.
          const l4 = LEN * 0.5;
          const c4 = vadd(vadd(a.c, a.r, side * 6), a.u, 32.5);
          addBox(stage, c4, [W * 0.6, 6, l4], GLASS_LIT, b);
          // Roof deck: flat slab + lit rooftop-terrace accents.
          addBox(stage, vadd(vadd(a.c, a.r, side * 6), a.u, 36), [W * 0.62, 0.5, l4 + 1], FRAME, b);
          for (const off of [-l4 * 0.42, 0, l4 * 0.42])
            addBox(stage, vadd(vadd(vadd(a.c, a.r, side * 6), a.u, 37), a.t, off), [1.4, 1.6, 1.4], GLASS_LIT, b);
          for (const rs of [-1, 1])
            addBox(stage, vadd(vadd(a.c, a.r, rs * (W / 2 + 0.2)), a.u, 3), [0.6, 1.4, LEN], GLASS_LIT, b);
        }, { required: true });
      };
      // THE PIT/PADDOCK FRONTAGE IS RE-KEYED THROUGH sl() (the gantry idiom
      // above): this file's s = 0 is the scenery origin (sceneryStartFrac
      // 0.8575), so K(0.012) stood the Plaza at engine frac ~0.855, on the
      // Harmon approach ~900 m before the engine pit lane (0.96-0.03, LEFT,
      // `pit.side: -1`). sl(f) lands at engine frac f. The Plaza IS the pit
      // building on the infield, so it now stands on the LEFT, behind the
      // street pit lane; the main stand, light masts and broadcast compound
      // keep the right.
      grandPrixPlaza(K(sl(0.012)), -1, 34);
      grandstandEx(sl(0.05), 1, 20, 82, null, null,
        { livery: "darkSteel", tiers: 3, roof: "truss", suites: true, endWalls: true, pylons: true });
      lotBleacher("vegas-lot-bleacher-paddock", sl(0.0745), -1, 16, 9,
        { rows: 8, ribbon: MAGENTA });
      // pit-lane light masts — bright LED headlights (supplement engine's generic posts)
      for (let i = 0; i < 4; i++) {
        const a = anchor(K(sl(0.01 + i * 0.012)), 1, 9);
        addCyl(out, a.c, 0.28, 15, [0.35, 0.35, 0.38], 6, [a.r, a.u, a.t]);
        addBox(out, vadd(a.c, a.u, 15), [3.5, 1.2, 1.2], SceneryLamps.lit(LED, api.night), [a.r, a.u, a.t]); // bright light head
      }
      if (circuitKit) {
        // No hospitality kit: the paddock strip has no clean slot (measured
        // 2026-10-15). gap 30 clips a back-row neonTower; 44+ is "footprint
        // rejected"; 42 culls the canopy (invalid emission); 34-41 and fracs
        // 0.035-0.050 emit but clip paddock boxes (1-2 severe spots).
        // The full service row sits beyond the terrain shelf at the paddock edge.
        circuitKit.serviceCompound({
          id: "kit:vegas:paddock-service", frac: sl(0.022),
          side: -1, gap: 25, size: [22, 5, 34], vehicles: 8,
        });
      }
      broadcastCompound(K(sl(0.09)), 1, 44, { vans: 4, dishes: 3, mastH: 11 });
      cameraTower(K(sl(0.002)), -1, 34, { h: 20, boom: 1.4 });

      {
        // Strip-side Racing Kit modules (#1617 Slice C). The kit has no
        // skyscraper, so that slot stays a procedural lit tower; the rest
        // place pits / tents where the synthetic commercial boxes stood.
        const pads = [
          // dist 95 clears the neonTowerBody that sat on the old kenney_ box at 62 m (#1617 CI clip).
          ["k_pitsoffice", 0.085, 1, 95, 2.4],
          ["k_pitsgarageclosed", 0.11, -1, 70, 2.4],
          ["k_tentlong", 0.20, -1, 72, 2.4],
        ];
        for (const [id, s, side, dist, sc] of pads) {
          const ks = K(sl(s));
          if (!bakedModel(id, ks, side, dist, { scale: sc }))
            building(ks, side, dist, 20, 16, 18,
              { kind: "tiered", wall: [0.16, 0.17, 0.20], window: [0.30, 0.38, 0.48], floor: 8, lit: true });
        }
        {
          const ks = K(sl(0.16));
          building(ks, 1, 64, 20, 67, 18,
            { kind: "tiered", wall: [0.16, 0.17, 0.20], window: [0.30, 0.38, 0.48], floor: 8, lit: true });
        }
      }

      building(K(sl(0.03)), -1, 58, 34, 128, 30, { kind: "notch", wall: [0.07, 0.08, 0.13], window: [0.10, 0.22, 0.42], floor: 11, lit: true });
      place(K(sl(0.03)), -1, 24, [10, 1.0, 26], [0.15, 0.30, 0.55]);   // cool blue base uplight
      // The 90 m tower yields silently to a generic city unit (massBlocked; also dropped before this PR); every
      // other slot within 100 m is blocked or over the Koval bend, so only the megascreen board below stands here.
      building(K(sl(0.062)), -1, 64, 30, 90, 26, { kind: "screen", wall: [0.14, 0.14, 0.18], window: LED, floor: 15, lit: true });
      place(K(sl(0.062)), -1, 48, [2.5, 16, 30], LED);                // giant LED megascreen

      const BOH_WALL = [0.16, 0.17, 0.20];   // flat concrete-grey, no warm cast
      const BOH_WIN  = [0.30, 0.38, 0.48];   // cool dim office glass, not neon
      // Prominent hotel towers either side of the track around T5 (RACING 0.096 / 0.136 via sl(), ~80 m before and ~165 m past
      // the T5 apex at 0.1093; nudged ~25 m so the generic city rows do not take the footprint first; docs/tracks/vegas.md §4
      // puts the tall towers at the pit, neon billboards on the final straight). Bare K(0.10) had drifted ~0.16 lap
      // onto the Harmon approach when startFrac moved (7a173519); the S/F approach keeps its billboards, grandstand and low rows.
      building(K(sl(0.096)), -1, 58, 30, 46, 30, { kind: "twin", wall: BOH_WALL, window: BOH_WIN, floor: 8, lit: true });
      building(K(sl(0.136)), 1, 55, 26, 40, 26, { kind: "tiered", wall: BOH_WALL, window: BOH_WIN, floor: 8, lit: true });
      // gap 58+: low back-of-house rows behind a forecourt band. cityFront takes AUTHORED fracs (not sl()): 0.12-0.20
      // lands on RACING 0.963-0.04, the S/F approach, on purpose - the hotels above stay at the pit.
      cityFront(0.12, 0.20, -1, 58, { minH: 6, maxH: 14, depth: 18, step: 32,
        palette: [[0.18, 0.18, 0.20], [0.19, 0.19, 0.20]], lit: true, windowCol: BOH_WIN });
      cityFront(0.12, 0.20,  1, 52, { minH: 6, maxH: 12, depth: 16, step: 32,
        palette: [[0.18, 0.18, 0.20], [0.17, 0.18, 0.21]], lit: true, windowCol: BOH_WIN });
      // Mid-sector service massing — re-keyed through sl(); pushed back off the barrier.
      // 0.264 (was 0.26): at 0.26 a ground-floor detail sank 1.2 m into the dip behind T5-T6 once the pit row was back (#6922).
      building(K(sl(0.264)), 1, 62, 30, 40, 28, { kind: "tiered", wall: BOH_WALL, window: BOH_WIN, floor: 8, lit: true });

      // Wynn / Encore — copper twin towers on Sands Ave approach just before
      // Venetian Strip entry (racing ~0.445, LEFT). Closed solid cores —
      // not shared building() open-face path. Gap 62 clears cityFront / Venetian.
      {
        const a = anchor(K(sl(0.445)), -1, 62);
        const b = [a.r, a.u, a.t];
        const COPPER = [0.55, 0.28, 0.18];
        const COPPER_D = [0.38, 0.18, 0.12];
        const WIN_C = [1.0, 0.72, 0.35];
        modelGroup("vegas-wynn-encore", {
          center: vadd(a.c, a.u, 55),
          size: [52, 118, 70],
          basis: b,
        }, (stage) => {
          // Twin offset slabs + shared podium.
          seat.box(stage, a.c, [40, 12, 58], COPPER_D, b);
          for (const [toff, hgt] of [[-14, 96], [14, 88]]) {
            const c = vadd(vadd(a.c, a.t, toff), a.u, 12);
            seat.box(stage, c, [22, hgt, 28], COPPER, b);
            stage._mat = MAT.GLASS;
            addBox(stage, vadd(c, a.u, hgt * 0.45), [23, hgt * 0.72, 26], WIN_C, b);
            stage._mat = 0;
            addBox(stage, vadd(c, a.u, hgt + 1), [14, 3.5, 16], [1.0, 0.55, 0.22], b);
          }
          // Shared neon canopy over the porte-cochère.
          addBox(stage, vadd(vadd(a.c, a.r, -18), a.u, 8), [8, 1.2, 40], [1.0, 0.45, 0.18], b);
        }, { required: true });
      }

      {
        // MSG Sphere — inside the loop the circuit wraps around the venue
        // (Wikipedia circuit map; RaceFans track walk); a landmark set ~125 m
        // off the edge, not a corner kit. Re-keyed 2026-10-05: bare K(0.30)/side -1 sat on Koval
        // (~racing 0.14). Loop centroid is ~racing 0.28, RIGHT, ~125 m past
        // the edge (track-build node scan); side -1 / dist 132 there rejected
        // the footprint against the far side of the loop.
        const a = anchor(K(sl(0.28)), 1, 125);
        // Real venue: 112 m high x 157 m wide (Wikipedia "Sphere (venue)"; Las Vegas
        // Review-Journal, 2023-08-02), a truncated sphere: R = 78.5 m wide at the
        // equator, flat base, so the vertical axis is squashed to H = 112 m.
        const R = 78.5, H = 112;
        const baseY = a.c[1];
        // Day panel skin (dark LED matrix) + brighter night bands: the orb must
        // read as a sphere in daylight, not only when neon emissives fire (#3363).
        const SPHERE = [0.10, 0.28, 0.42];
        const SPHERE_HI = [0.28, 0.72, 0.92];
        const SPHERE_EQ = [0.92, 0.28, 0.78];
        const RIB = [0.14, 0.16, 0.20];
        modelGroup("vegas-sphere", {
          center: [a.c[0], baseY + H / 2, a.c[2]],
          size: [R * 2.08, H * 1.04, R * 2.08],
        }, (stage) => {
          // 14 cos-spaced latitude bands of an ellipsoid, flat-based (phi from
          // P0) and capped near the pole, so the silhouette reads as an orb, not
          // stacked buckets. Dark/bright alternate for day contrast; equator magenta.
          const P0 = 0.62, P1 = Math.PI - 0.12, bands = 14;
          const yAt = (ph) => baseY + H * (Math.cos(P0) - Math.cos(ph)) / (Math.cos(P0) - Math.cos(P1));
          for (let i = 0; i < bands; i++) {
            const ph0 = P0 + (P1 - P0) * i / bands, ph1 = P0 + (P1 - P0) * (i + 1) / bands;
            const mid = (ph0 + ph1) / 2;
            const tint = Math.abs(mid - Math.PI / 2) < 0.12 ? SPHERE_EQ : (i % 2 ? SPHERE_HI : SPHERE);
            addFrustum(stage, [a.c[0], yAt(ph0), a.c[2]], R * Math.sin(ph0), R * Math.sin(ph1),
              yAt(ph1) - yAt(ph0), tint, 28, null);
          }
          // Meridian ribs — day silhouette of the LED panel grid (MSG Sphere).
          const eqY = yAt(Math.PI / 2);
          for (let m = 0; m < 12; m++) {
            const ang = (m / 12) * Math.PI * 2;
            const rr = R * 0.98;
            addBox(stage,
              [a.c[0] + Math.cos(ang) * rr, eqY, a.c[2] + Math.sin(ang) * rr],
              [2.2, H * 0.72, 2.2], RIB, null);
          }
          // Bright polar cap + dark pedestal ring on grade (ground-seated).
          addCyl(stage, [a.c[0], yAt(P1) - 0.5, a.c[2]], R * Math.sin(P1) + 1.5, 1.5, SPHERE_HI, 16, null);
          seat.frustum(stage, [a.c[0], baseY, a.c[2]], R * Math.sin(P0) + 3, R * Math.sin(P0) + 1, 4.2,
            [0.18, 0.20, 0.24], 24, null);
          // Plaza apron under the Sphere so the cluster seats on grade in day orbit.
          seat.box(stage, [a.c[0], baseY, a.c[2]], [R * 1.15, 1.6, R * 1.15], [0.28, 0.28, 0.32], null);
        }, { required: true });
        // Cyan / lime runoff stripe near the Sphere.
        groundPatch(K(sl(0.292)), -1, 4.5, [10, 0.16, 42], [0.12, 0.55, 0.62],
          { id: "vegas-sphere-runoff-cyan", samples: 5 });
        groundPatch(K(sl(0.318)), -1, 5.0, [9, 0.15, 36], [0.18, 0.62, 0.32],
          { id: "vegas-sphere-runoff-lime", samples: 5 });
        // Painted decals, not solids: place() seats a box at ground + h/2 - 0.8,
        // so these 0.22/0.18 m slabs sat wholly underground while still
        // moving the driving limit in to 5-6.5 m. Same footprint (inner edge
        // = old centre dist - width/2), now grounded and non-colliding.
        groundPatch(K(sl(0.305)), -1, 5, [6, 0.22, 28], [0.15, 0.70, 0.75],
          { id: "vegas-sphere-runoff-cyan-inner", samples: 3 });
        groundPatch(K(sl(0.325)), -1, 6.5, [5, 0.18, 22], [0.25, 0.75, 0.35],
          { id: "vegas-sphere-runoff-lime-inner", samples: 3 });
        // Approach neon pylons + sparse crowd band (no plaza groundPatch —
        // flat-coplanar with Sphere runoff decals when samples overlapped).
        for (let p = 0; p < 6; p++) {
          const ps = 0.268 + p * 0.008;
          const pa = anchor(K(sl(ps)), 1, 38 + (p % 2) * 6);
          const pb = [pa.r, pa.u, pa.t];
          const ncol = NEON[p % NEON.length];
          addCyl(out, pa.c, 0.35, 9, [0.22, 0.22, 0.26], 5, pb);
          addBox(out, vadd(pa.c, pa.u, 9.2), [1.6, 1.4, 1.6], ncol, pb);
        }
        {
          const ca = anchor(K(sl(0.278)), 1, 48), cb = [ca.r, ca.u, ca.t];
          out._mat = MAT.FABRIC;
          addBox(out, vadd(ca.c, ca.u, 0.9), [4.5, 1.6, 48], LOT_FANS[0], cb);
          out._mat = 0;
        }
      }

      backdrop(K(sl(0.45)), 1, 240, [180, 30, 120], DARKROCK);

      // Venetian / Palazzo — warm-cream tower cluster + campanile at Strip entry
      // (racing ~0.49 / T12). Re-keyed 2026-10-05; bare 0.49 sat on Sands Ave.
      building(K(sl(0.49)), -1, 68, 38, 92, 36, { kind: "twin", wall: [0.72, 0.66, 0.54], window: [1.0, 0.85, 0.35], floor: 9, lit: true });
      building(K(sl(0.505)), -1, 78, 30, 70, 30, { kind: "tiered", wall: [0.68, 0.62, 0.50], window: [0.98, 0.80, 0.30], floor: 8, lit: true });
      // Campanile beside the hotel, not inside it: the twin's second slab spans lateral 69-106 and
      // 3-17 m along (75 m tall), so the tower stands ~31 m further along, clear of both slabs.
      tower(K(sl(0.495)), -1, 82, 16, 62, { col: [0.62, 0.48, 0.36], seg: 6, cap: true, capCol: [1.0, 0.82, 0.20], mast: true });
      place(K(sl(0.49)), -1, 14, [8, 1.8, 28], [1.0, 0.85, 0.25]);

      // Wheel plane lateral 127-137: clear of the screen building (38-68) and of Strip tower j=1 (68-96).
      ferrisWheel(K(sl(0.55)), -1, 132, 65);
      billboard(K(sl(0.56)), -1, 16, 16, 10, CYAN);
      building(K(sl(0.55)), -1, 38, 30, 18, 28, { kind: "screen", wall: [0.24, 0.24, 0.28], window: [0.15, 0.80, 1.00], floor: 4 });
      place(K(sl(0.55)), -1, 14, [22, 0.65, 22], [0.12, 0.38, 0.58]);
      // Pedestrian skywalks over Las Vegas Blvd (Flamingo / mid-Strip).
      overheadSpan({
        id: "vegas-flamingo-ped-bridge", frac: sl(0.548), clearance: 5.8,
        thickness: 0.42, depth: 3.2, span: 32, color: [0.34, 0.35, 0.38], supportGap: 3,
      });
      overheadSpan({
        id: "vegas-midstrip-ped-bridge", frac: sl(0.612), clearance: 6.4,
        thickness: 0.36, depth: 2.6, span: 26,
        color: [0.32, 0.33, 0.36], supportGap: 3,
      });

      // Caesars Palace — ivory portico and hotel tower (racing ~0.62, RIGHT).
      {
        const a = anchor(K(sl(0.62)), 1, 72);
        const b = [a.r, a.u, a.t];
        const IVORY = [0.78, 0.74, 0.64];
        const IVORY_D = [0.62, 0.58, 0.48];
        const GOLD_UP = [1.0, 0.82, 0.38];
        modelGroup("vegas-caesars", {
          center: vadd(a.c, a.u, 40),
          size: [48, 86, 72],
          basis: b,
        }, (stage) => {
          const front = vadd(a.c, a.r, -22.2), gable = [a.t, a.u, a.r];
          const glass = [0.34, 0.36, 0.41], stone = [0.91, 0.87, 0.76];
          seat.box(stage, a.c, [40, 18, 64], IVORY, b);
          seat.box(stage, vadd(a.c, a.u, 17.8), [38, 52.2, 58], IVORY_D, b);
          stage._mat = MAT.GLASS;
          addBox(stage, vadd(a.c, a.u, 8), [40.6, 11.2, 64.6], glass, b);
          for (let f = 0; f < 12; f++)
            addBox(stage, vadd(a.c, a.u, 21 + 4 * f), [38.7, 2.6, 58.7], glass, b);
          stage._mat = 0;
          // A continuous step carries a freestanding, tapered colonnade.
          seat.box(stage, vadd(vadd(front, a.r, 1), a.u, -0.2), [5.4, 1.7, 56], IVORY_D, b);
          for (const off of [-24, -15, -6, 6, 15, 24]) {
            const foot = vadd(front, a.t, off);
            addFrustum(stage, vadd(foot, a.u, 1.4), 1.35, 1, 12.8, stone, 8, b);
            addBox(stage, vadd(foot, a.u, 14.6), [3, 1.3, 3.5], GOLD_UP, b);
            seat.box(stage, vadd(vadd(foot, a.r, 3.2), a.u, 17.5), [2.6, 52, 2.2], IVORY, b);
          }
          for (const end of [-1, 1]) for (const r of [-14, 0, 14])
            seat.box(stage, vadd(vadd(vadd(a.c, a.t, end * 30.5), a.r, r), a.u, 0.3),
              [3.2, 69, 5], IVORY, b);
          // Stack two pediments facing the Strip, with gold tympana proud of the stone.
          // Bronze door leaves and fan-like stepped reveals sit behind
          // the colonnade. The shoulder wings project on the approach.
          const at = (x, y, z) => vadd(vadd(vadd(a.c, a.r, x), a.u, y), a.t, z);
          for (const side of [-1, 1]) {
            addBox(stage, at(-18.82, 71.96, side * 24), [4.8, 3.18, 9.6], stone, b);
            api.addPrism(stage, at(-18.82, 73.55, side * 24), [10.43, 3.82, 5.3], GOLD_UP, gable);
            for (const z of [1.8, 3.95])
              addBox(stage, at(-20.55, 5.08, side * z), [0.52, 5.14, 0.24], GOLD_UP, b);
          }
          addBox(stage, at(-21.81, 8.03, 0), [3.72, 0.78, 9.42], stone, b);
          api.addPrism(stage, at(-21.81, 8.41, 0), [9.37, 2.32, 3.68], GOLD_UP, gable);
          addBox(stage, vadd(vadd(front, a.r, 1), a.u, 16.6), [5.5, 3.2, 56.5], stone, b);
          api.addPrism(stage, vadd(vadd(front, a.r, 1.2), a.u, 18.1), [44, 6.5, 5.4], IVORY, gable);
          api.addPrism(stage, vadd(vadd(front, a.r, -1.4), a.u, 18.5), [33, 4.5, 0.6], GOLD_UP, gable);
          addBox(stage, vadd(a.c, a.u, 70), [41, 2.4, 67], stone, b);
          addBox(stage, vadd(a.c, a.u, 73), [36, 4, 53], IVORY_D, b);
          addBox(stage, vadd(a.c, a.u, 75.2), [38, 1, 55], GOLD_UP, b);
          api.addPrism(stage, vadd(a.c, a.u, 75.6), [54, 7, 37], IVORY, gable);
          api.addPrism(stage, vadd(vadd(a.c, a.r, -18.5), a.u, 76.3), [42, 4.9, 0.8], GOLD_UP, gable);
        }, { required: true });
        place(K(sl(0.62)), 1, 16, [8, 2.4, 44], [1.0, 0.88, 0.30]);
        place(K(sl(0.62)), 1, 14, [10, 1.2, 50], [0.95, 0.75, 0.15], 0.3);   // deeper foot: not coplanar with the strip above
      }

      // Bellagio + fountain lake — cream Italianate mass + blue reflective pool.
      // Day walls must read without neon (#3363); crown gold stays for night.
      {
        const a = anchor(K(sl(0.68)), 1, 70);
        const b = [a.r, a.u, a.t];
        const BEL = [0.78, 0.72, 0.60];
        const BEL_D = [0.68, 0.62, 0.50];
        const BEL_WIN = [0.29, 0.41, 0.52];
        modelGroup("vegas-bellagio", {
          center: vadd(a.c, a.u, 36),
          size: [48, 78, 120],
          basis: b,
        }, (stage) => {
          seat.box(stage, a.c, [40, 14.4, 108], BEL, b);   // 14.4: the base top stays off the lake plane (#6922 grade)
          seat.box(stage, vadd(a.c, a.u, 14), [36, 52, 100], BEL_D, b);
          // Wrap the wings and both approach faces with paired storeys.
          const lake = vadd(a.c, a.r, -19), drum = vadd(a.c, a.r, -12);
          const trim = [0.92, 0.86, 0.70], gold = [1.0, 0.78, 0.28];
          stage._mat = MAT.GLASS;
          for (let f = 0; f < 13; f++)
            addBox(stage, vadd(a.c, a.u, 18 + f * 3.4), [36.6, 2.25, 100.6], BEL_WIN, b);
          // Arcade colonnade facing the lake. Each blind arch uses a
          // flat glazed fan with a gold keystone instead of a full drum.
          const at = (x, y, z) => vadd(vadd(vadd(a.c, a.r, x), a.u, y), a.t, z);
          for (const bay of [-38, -20, 0, 20, 38]) for (const dx of [-4.2, 4.2]) {
            const z = bay + dx;
            const window = (y, t) => at(-20.09, y, z + t);
            const edge = (j) => window(7.3 + Math.sin(j * Math.PI / 6) * 3.1,
              Math.cos(j * Math.PI / 6) * 3.1);
            TrackGeom.emit(stage, [window(0.8, -3.1), window(0.8, 3.1), edge(0), edge(6)], BEL_WIN, a.c);
            for (let j = 0; j < 6; j++)
              TrackGeom.emit(stage, [window(7.3, 0), edge(j), edge(j + 1)], BEL_WIN, a.c);
            TrackGeom.emit(stage, [window(10.51, -0.44), window(10.51, 0.44),
              window(11.92, 0.67), window(11.92, -0.67)], gold, a.c);
          }
          stage._mat = MAT.CONCRETE;
          for (const bay of [-38, -20, 0, 20, 38]) {
            addBox(stage, at(-20.55, 6.48, bay), [1.44, 11.85, 1.22], trim, b);
            addBox(stage, at(-21.18, 5.97, bay), [3.26, 0.41, 15.4], gold, b);
          }
          // Twin belvederes mark the ends of the lakefront silhouette.
          for (const end of [-43, 43]) {
            addBox(stage, at(-7, 71.07, end), [9.1, 2.55, 9.3], BEL_WIN, b);
            api.addPyramid(stage, at(-7, 72.31, end), [10.5, 2.5, 10.66], gold, b);
          }
          stage._mat = 0;
          for (const off of [-47, -29, -11, 11, 29, 47])
            seat.box(stage, vadd(vadd(lake, a.t, off), a.u, 0.3), [3.6, 61, 2.8], BEL, b);
          for (const end of [-1, 1]) {
            const wing = vadd(a.c, a.t, end * 43);
            for (const r of [-12, 0, 12])
              seat.box(stage, vadd(vadd(vadd(a.c, a.t, end * 50), a.r, r), a.u, 14.1), [2.4, 50, 2], BEL, b);
            seat.box(stage, vadd(wing, a.u, 65.8), [30, 3.4, 12], BEL, b);
            addBox(stage, vadd(wing, a.u, 69.3), [31, 1.1, 13], gold, b);
          }
          addBox(stage, vadd(lake, a.u, 13), [4.6, 1.8, 104], trim, b);
          addBox(stage, vadd(lake, a.u, 61), [4.4, 2.4, 102], trim, b);
          addBox(stage, vadd(a.c, a.u, 66), [37, 1.5, 103], gold, b);
          // The central bay rises through the eave into a glazed lantern.
          seat.cyl(stage, vadd(drum, a.u, 14.2), 9.6, 56, BEL, 12, b);
          for (const y of [17, 30.6, 44.2, 58])
            addCyl(stage, vadd(drum, a.u, y), 10, 1.25, trim, 12, b);
          stage._mat = MAT.GLASS;
          addCyl(stage, vadd(drum, a.u, 66.8), 9.8, 2.8, BEL_WIN, 12, b);
          stage._mat = 0;
          addCyl(stage, vadd(drum, a.u, 69.6), 10.2, 0.8, trim, 12, b);
          addFrustum(stage, vadd(drum, a.u, 70.4), 10.2, 6, 2.6, [1.0, 0.82, 0.35], 12, b);
          api.addCone(stage, vadd(drum, a.u, 73), 6, 1.9, gold, 12, b);
        }, { required: true });
        // Forecourt apron between the kerb and the lake-edge posts (lateral 4-14): a thin painted verge strip —
        // place() built a collidable 2 m-tall, 95 m-long gold wall here (survey 2026-10-15).
        groundPatch(K(sl(0.68)), 1, 4, [3, 0.16, 95], [0.85, 0.62, 0.16],
          { id: "vegas-bellagio-apron", samples: 6 });
        // Lake-edge balustrade posts (no shore groundPatch — was flat-coplanar
        // with the existing pool-strip / apron decals).
        for (let i = 0; i < 6; i++) {
          const s = 0.664 + i * 0.007;
          const ba = anchor(K(sl(s)), 1, 15);
          addCyl(out, ba.c, 0.18, 1.4, [0.55, 0.52, 0.48], 5, [ba.r, ba.u, ba.t]);
          addBox(out, vadd(ba.c, ba.u, 1.45), [0.55, 0.18, 0.55], [0.95, 0.85, 0.45], [ba.r, ba.u, ba.t]);
        }
      }
      // Fountain jets — white/cyan water columns that read by day (neon accents stay sparse).
      const bellagioJets = 18;
      const jetCols = [LED, [0.55, 0.82, 0.95], CYAN, LED, [0.40, 0.70, 0.95], LED, [0.60, 0.88, 1.00], CYAN];
      for (let i = 0; i < bellagioJets; i++) {
        const s = 0.663 + (i / (bellagioJets - 1)) * 0.046;
        const a = anchor(K(sl(s)), 1, 26 + hash(i * 4.7) * 10);
        const jetH = 10 + hash(i * 9.3 + 2) * 18;
        addBox(out, vadd(a.c, a.u, jetH / 2), [1.0, jetH, 1.0], jetCols[i % jetCols.length], [a.r, a.u, a.t]);
      }
      waterSurface(K(sl(0.672)), 1, 18, [118, 1.4, 160], [0.04, 0.18, 0.32],
        { id: "vegas-bellagio-lake-east", required: true });
      waterSurface(K(sl(0.702)), 1, 18, [110, 1.4, 145], [0.04, 0.16, 0.30],
        { id: "vegas-bellagio-lake-west" });
      groundPatch(K(sl(0.685)), 1, 16, [22, 0.14, 96], [0.08, 0.28, 0.48],
        { id: "vegas-bellagio-pool-strip", samples: 6 });

      // Paris / Eiffel + Montgolfier balloon (racing ~0.74, LEFT).
      tower(K(sl(0.74)), -1, 74, 22, 130, { col: [0.55, 0.48, 0.35], seg: 4, cap: true, capCol: [1.0, 0.85, 0.4], mast: true });
      {
        // Gold plaza plinth 0.7 m proud. As a place() its top sat 0.1 m under
        // the ground (0.8 m sink): invisible. Raw box from 0.3 m under grade,
        // no blockAt — the pylon base above already bounds the car at 15 m.
        const a = anchor(K(sl(0.74)), -1, 26);
        const b = [a.r, a.u, a.t];
        addBox(out, vadd(a.c, a.u, 0.65), [14, 1.3, 14], [0.95, 0.75, 0.20], b);
        // Base rings at the TOWER foot (gap 68) — grounded, no mid-air lattice.
        const tw = anchor(K(sl(0.74)), -1, 74);
        const tb = [tw.r, tw.u, tw.t];
        out._mat = MAT.METAL;
        for (const y of [8, 22, 40]) {
          addBox(out, vadd(tw.c, tw.u, y), [14 - y * 0.08, 0.7, 14 - y * 0.08], [0.62, 0.52, 0.36], tb);
        }
        out._mat = 0;
        // Lit tip seated on the tower mast height (connected, not a free float).
        addBox(out, vadd(tw.c, tw.u, 132), [2.4, 4, 2.4], [1.0, 0.85, 0.35], tb);
      }
      // Keep the whole hotel plinth beyond the sloping edge of the Strip verge.
      building(K(sl(0.73)), -1, 32, 36, 55, 34, { wall: [0.72, 0.66, 0.54], window: [1.0, 0.82, 0.30], floor: 7 });
      {
        // Paris Montgolfier as a PLAZA SIGN beside the hotel — not a sky-dominating
        // hot-air balloon in the day orbit panel (#3363). Landmark id kept.
        const a = anchor(K(sl(0.748)), -1, 38), b = [a.r, a.u, a.t];
        const RED   = [0.72, 0.12, 0.14], RED_D = [0.56, 0.09, 0.11];
        const GOLD  = [0.94, 0.74, 0.24], BLUE_RIB = [0.16, 0.22, 0.52];
        modelGroup("vegas-paris-balloon", {
          center: vadd(a.c, a.u, 9), size: [14, 22, 14], basis: b,
        }, (stage) => {
          seat.box(stage, a.c, [8, 3.2, 10], [0.20, 0.18, 0.22], b);
          addBox(stage, vadd(vadd(a.c, a.r, -4.0), a.u, 2.0), [0.4, 2.6, 8], GOLD, b);
          const bc = vadd(a.c, a.u, 3.6);
          // Compact envelope (~14 m tall) so the Eiffel silhouette owns Paris by day.
          const bands = [
            [0.0,  2.8,  5.0, 3.2, RED],
            [3.2,  5.0,  6.2, 3.0, GOLD],
            [6.2,  6.2,  5.4, 2.8, RED_D],
            [9.0,  5.4,  3.6, 2.6, GOLD],
            [11.6, 3.6,  1.2, 2.0, RED],
          ];
          for (const [y, r0, r1, h, col] of bands) {
            seat.frustum(stage, vadd(bc, a.u, y), r0, r1, h, col, 14, b);
          }
          for (let i = 0; i < 6; i++) {
            const ang = (i / 6) * Math.PI * 2;
            const rr = 5.8;
            addBox(stage, vadd(vadd(vadd(bc, a.r, Math.cos(ang) * rr),
                                     a.t, Math.sin(ang) * rr), a.u, 6.5),
                   [0.35, 6.0, 0.35], BLUE_RIB, b);
          }
          const gc = vadd(a.c, a.u, 2.4);
          seat.box(stage, gc, [3.2, 2.2, 3.2], [0.46, 0.30, 0.16], b);
          addBox(stage, vadd(gc, a.u, 2.3), [3.6, 0.35, 3.6], GOLD, b);
          stage._mat = MAT.METAL;
          for (const [dx, dz] of [[-1.4, -1.4], [1.4, -1.4], [-1.4, 1.4], [1.4, 1.4]]) {
            seat.cyl(stage, vadd(vadd(vadd(gc, a.r, dx), a.t, dz), a.u, 2.2),
                   0.06, 1.8, [0.62, 0.55, 0.34], 4, b);
          }
          stage._mat = 0;
        }, { required: true });
      }

      for (const [side, col1, col2] of [[-1, MAGENTA, CYAN], [1, CYAN, MAGENTA]]) {
        billboard(K(sl(0.85)), side, 26, 20, 12, col1);
        billboard(K(sl(0.87)), side, 26, 18, 11, col2);
        billboard(K(sl(0.89)), side, 26, 16, 10, [col1[2], col1[0], col1[1]]); // rotated hue
        place(K(sl(0.86)), side, 16, [10, 1.4, 10], col1);
        place(K(sl(0.88)), side, 20, [12, 1.0, 8], col2);
      }

      grandstandEx(sl(0.965), 1, 16, 70, null, null,
        { livery: "crimson", tiers: 2, roof: "cantilever", suites: true, endWalls: true });
      // Gap 30 (was 16): stair tower vs neonTower severe 3.40 m @ racing 0.895
      // once Harmon bleachers were re-keyed onto the racing frame.
      lotBleacher("vegas-lot-bleacher-harmon", sl(0.90), -1, 30, 9, { rows: 8, ribbon: CYAN });
      grandstandEx(sl(0.945), 1, 20, 40, null, null,
        { livery: "alu", tiers: 1, roof: "none" });
      // Both Harmon hotel foundations stand beyond the raised terrain shelf.
      building(K(sl(0.93)), 1, 34, 28, 52, 26, { wall: [0.22, 0.18, 0.24], window: VIOLET, floor: 7, lit: true });
      building(K(sl(0.97)), -1, 34, 26, 46, 24, { wall: [0.20, 0.18, 0.22], window: ROSE, floor: 7, lit: true });
      billboard(K(sl(0.94)), -1, 18, 18, 11, CYAN);
      billboard(K(sl(0.96)), 1, 17, 16, 10, MAGENTA);

      {
        // Strip canyon densify — racing 0.485..0.815 (Blvd southbound). Bare
        // authored 0.485..0.815 landed on Sands→mid-Strip and left the real
        // Strip straight thin (PR #928 follow-up / Shanghai-style frac drift).
        const s0 = sl(0.485), s1 = sl(0.815);
        const span = ((s1 - s0) + 1) % 1 || (s1 - s0);

        const STEP = 0.009;
        // Day hotel canyon — cream / terracotta / glass, not near-black blocks (#3363).
        const backdropCols = [[0.70, 0.64, 0.54], [0.58, 0.62, 0.70], [0.66, 0.56, 0.48]];
        let idx = 0;
        for (let s = 0.485; s <= 0.815; s += STEP, idx++) {
          const k = K(sl(s));
          for (const side of [-1, 1]) {
            const h1 = hash(idx * 5 + (side > 0 ? 13 : 71));
            const neon = NEON[(idx + (side > 0 ? 4 : 1)) % NEON.length];
            const fh = 80 + h1 * 100;
            // 46 / 48 m long, not 50 / 52: on the #6922 centreline the inside of the Strip curve
            // packs the 0.009 steps closer, and full-length boxes met end to end (flat-coplanar feet).
            backdrop(k, side, 185, [46, fh, 30], backdropCols[idx % 3], { followGrade: true });
            // Bright neon band at street level — backdrop() always stands on
            // the ground, so the "crown" never reached the top. Now a 3 m
            // strip against the tower's front face (170 m) instead of a slab
            // round its foot sharing its underside (63 flat-coplanar pairs).
            backdrop(k, side, 168.5, [48, 7.0, 3], neon);
          }
        }

        // Two left-side shop plots, not scale models of the resorts. The
        // Venetian's arcade and Paris's balcony rooms read above the wall.
        const promenade = (a, b, len, venice) => {
          // Leave the cross-street cyan board behind the first column.
          const foot = venice ? vadd(a.c, a.t, 4.4) : a.c;
          const at = (x, y, z = 0) => vadd(vadd(vadd(foot, a.r, x), a.u, y), a.t, z);
          const ivory = [0.92, 0.82, 0.65], slate = [0.10, 0.17, 0.28];
          const glass = venice ? [0.09, 0.26, 0.30] : [0.16, 0.22, 0.35];
          const bay = len * 0.3, half = len / 2;
          modelGroup(venice ? "vegas-canal-arcade" : "vegas-paris-balconies", {
            center: at(1.4, 7), size: [6.4, 15, len + 1], basis: b,
          }, (stage) => {
            // Only the outer skins for the street and approach glazing.
            const panel = (x, y, z, w, h, col) => {
              const l = z - w / 2, r = z + w / 2;
              TrackGeom.emit(stage, [at(x, y, l), at(x, y, r), at(x, y + h, r), at(x, y + h, l)], col, foot);
            };
            const cornice = venice ? 11 : 9;
            stage._mat = MAT.CONCRETE;
            addBox(stage, at(0, cornice / 2 - 0.12), [3.2, cornice + 0.24, len],
              venice ? [0.80, 0.47, 0.32] : ivory, b);
            stage._mat = MAT.GLASS;
            for (const z of [-bay, 0, bay]) {
              panel(1.64, 0.32, z, bay - 0.32, 3.7, glass);
              panel(1.64, 4.76, z, bay - 0.85, 2.45, glass);
              if (venice) {
                const w = (bay - 0.85) / 2;
                TrackGeom.emit(stage, [at(1.64, 7.21, z - w), at(1.64, 7.21, z + w),
                  at(1.64, 8.46, z)], glass, foot);
              }
            }
            const end = (x, y) => at(x, y, -half - 0.04);
            TrackGeom.emit(stage, [end(-1.13, 4.76), end(1.13, 4.76), end(1.13, 7.21), end(-1.13, 7.21)], glass, foot);
            stage._mat = MAT.METAL;
            // A blade marquee perpendicular to the street: a stack of
            // diamonds on the canal walk, cabaret chevrons at Paris.
            const blade = (x, y) => at(x, y, -half + 0.34);
            addBox(stage, at(2.58, 7.57, -half + 0.56), [2.15, 5.66, 0.36], slate, b);
            for (const y of [5.92, 7.57, 9.22]) {
              if (venice) {
                TrackGeom.emit(stage, [blade(1.8, y), blade(2.58, y + 0.71),
                  blade(3.36, y), blade(2.58, y - 0.71)], GOLD, foot);
              } else {
                for (const i of [-1, 1])
                  TrackGeom.emit(stage, [blade(2.58, y - 0.66), blade(2.58, y),
                    blade(2.58 + i * 0.87, y + 0.69), blade(2.58 + i * 0.87, y + 0.03)], ROSE, foot);
              }
            }
            addBox(stage, at(2.94, 4.31), [2.88, 0.43, len - 0.3], venice ? ivory : [0.76, 0.09, 0.16], b);
            panel(4.42, 4.27, 0, len - 0.43, 0.16, venice ? WARM : ROSE);
            if (venice) {
              // Open loggia, polychrome diamond frieze and stepped parapet.
              stage._mat = MAT.CONCRETE;
              for (const i of [-1.5, -0.5, 0.5, 1.5])
                seat.cyl(stage, at(3.94, -0.2, i * bay), 0.28, 4.36, ivory, 5, b);
              addBox(stage, at(0, 11.15), [3.55, 0.44, len + 0.46], ivory, b);
              addBox(stage, at(0, 12), [2.74, 1.36, bay * 1.28], [0.84, 0.53, 0.34], b);
              for (let i = -3; i <= 3; i++) {
                const z = i * bay * 0.43;
                TrackGeom.emit(stage, [at(1.64, 9, z), at(1.64, 9.8, z + 0.63),
                  at(1.64, 10.6, z), at(1.64, 9.8, z - 0.63)], i % 2 ? ivory : GOLD, foot);
              }
            } else {
              // Zinc mansard slopes to a narrower flat ridge. The upper
              // windows open onto a projecting terrace with a gilt handrail.
              const eave = (x, z) => at(x * 1.6, 9, z * half);
              const ridge = (x, z) => at(x * 0.71, 12.3, z * (half - 1));
              const roof = (...points) => TrackGeom.emit(stage, points, slate, at(0, 10));
              for (const i of [-1, 1]) {
                roof(eave(i, -1), eave(i, 1), ridge(i, 1), ridge(i, -1));
                roof(eave(-1, i), eave(1, i), ridge(1, i), ridge(-1, i));
              }
              roof(ridge(-1, -1), ridge(1, -1), ridge(1, 1), ridge(-1, 1));
              for (const z of [-bay, 0, bay]) {
                addBox(stage, at(1.32, 9.65, z), [0.92, 1.76, 1.54], ivory, b);
                panel(1.82, 9.2, z, 0.95, 1.04, slate);
              }
              addBox(stage, at(4.09, 5.07), [0.16, 1.17, len - 0.68], slate, b);
              panel(4.21, 5.45, 0, len - 0.67, 0.19, GOLD);
              for (const z of [-1, 1])
                addBox(stage, at(2.78, 5.08, z * (half - 0.42)), [2.58, 1.22, 0.18], slate, b);
            }
          });
        };
        // Street-level storefront pods — closed solid cores (NOT building()).
        // Gap ~10.5 sits between barrier neon (~3) and palms (15) / cityFront
        // (19). Thin depth avoids neonTower / signature-tower clips.
        const stripShop = (sRacing, side, gap) => {
          const k = K(sl(sRacing));
          const a = anchor(k, side, gap);
          const b = [a.r, a.u, a.t];
          const h = hash(Math.round(sRacing * 997) + (side > 0 ? 41 : 7));
          const neon = NEON[Math.floor(h * 97) % NEON.length];
          const along = 10 + h * 5;
          if (sRacing === 0.500 || sRacing === 0.755) {
            promenade(a, b, along, sRacing === 0.500);
            return;
          }
          const depth = 3.2;
          const H = 10 + h * 4;
          // Day-readable shop fronts (warm plaster), neon fascia for night.
          const wall = [0.42, 0.36, 0.30];
          addBox(out, vadd(a.c, a.u, H / 2), [depth, H, along], wall, b);
          addBox(out, vadd(vadd(a.c, a.r, -side * (depth / 2 + 0.32)), a.u, H * 0.84),
            [0.45, 1.8, along * 0.94], neon, b);
          addBox(out, vadd(vadd(a.c, a.r, -side * (depth / 2 + 1.5)), a.u, 3.6),
            [2.6, 0.32, along * 0.9], neon, b);
          out._mat = MAT.GLASS;
          addBox(out, vadd(vadd(a.c, a.r, -side * (depth / 2 + 0.18)), a.u, 2.6),
            [0.22, 3.6, along * 0.72],
            [neon[0] * 0.7 + 0.2, neon[1] * 0.7 + 0.15, neon[2] * 0.7 + 0.15], b);
          out._mat = 0;
          const pyl = vadd(vadd(a.c, a.t, along * 0.52), a.r, -side * 0.35);
          addCyl(out, pyl, 0.32, 16, [0.16, 0.16, 0.18], 6, b);
          addBox(out, vadd(pyl, a.u, 12.5), [0.55, 8.5, 3.6], neon, b);
        };
        // Sparse, clip-safe placements (avoid neonTower hotspots ~0.53 / 0.60 / 0.69).
        for (const [s, side, gap] of [
          [0.500, -1, 11.4], [0.512, 1, 11.7], [0.545, -1, 11.4], [0.558, 1, 11.7],
          [0.635, -1, 11.4], [0.648, 1, 11.7], [0.728, 1, 11.7],
          [0.755, -1, 11.4], [0.770, 1, 11.7],
        ]) stripShop(s, side, gap);
        // Street-level Strip billboards (gap 16 clears shop pylons at ~10.5–14).
        for (const [s, side, col] of [
          [0.503, 1, MAGENTA], [0.546, 1, CYAN], [0.557, -1, WARM],
          [0.637, 1, MAGENTA], [0.715, -1, CYAN], [0.757, 1, VIOLET],
        ]) billboard(K(sl(s)), side, 16, 16, 11, col);
        // Two short sidewalk pads well clear of Bellagio pool patches (flat-
        // coplanar ratchet); denser apron runs exceeded the flatCoplanar cap.
        for (const [s, side] of [[0.508, -1], [0.508, 1], [0.760, -1], [0.760, 1]]) {
          groundPatch(K(sl(s)), side, 8.0, [6, 0.14, 16], LOT_ASPHALT,
            { id: `vegas-strip-sidewalk-${side > 0 ? "r" : "l"}-${Math.round(s * 1000)}`, samples: 3 });
        }
        // Tall signature casino towers — cream / copper / ivory day walls so the
        // Strip reads as hotels by day, not grey blocks (#3363). Neon windows stay.
        const casinoDayWall = [
          [0.74, 0.68, 0.56], [0.62, 0.58, 0.68], [0.70, 0.60, 0.48], [0.68, 0.66, 0.58],
          [0.58, 0.62, 0.70], [0.72, 0.64, 0.52], [0.66, 0.60, 0.54], [0.60, 0.56, 0.48],
        ];
        for (let j = 0; j < 8; j++) {
          const s = 0.485 + (j + 0.5) / 8 * 0.33, side = (j % 2) ? -1 : 1;
          const windowCol = [WARM, CYAN, MAGENTA, GOLD, VIOLET][j % 5];
          // A 30 m body keeps the wrapping crown proud of its facade rails.
          building(K(sl(s)), side, 68, 30, 120 + hash(j * 17) * 65, 36,
            { wall: casinoDayWall[j], window: windowCol, floor: 16, lit: true });
        }

        // Strip-side neon billboards (spaced, not every step — avoids overdraw)
        for (let j = 0; j < 8; j++) {
          const s = 0.485 + (j + 0.3) / 8 * 0.33, side = (j % 2) ? 1 : -1;
          billboard(K(sl(s)), side, 16, 16 + hash(j * 3) * 6, 10, NEON[(j + 2) % NEON.length]);
        }
        for (let j = 0; j < 22; j++) {
          const s = 0.485 + (j + 0.2) / 22 * 0.33, side = (j % 2) ? 1 : -1;
          palm(K(sl(s)), side, 22, 11 + hash(j * 23) * 4, LIME);
          if (j % 3 === 0)
            palm(K(sl(s + 0.004)), -side, 24, 10 + hash(j * 29) * 3, LIME);
        }
        for (let j = 0; j < 40; j++) {
          const s = 0.485 + (j + 0.6) / 40 * 0.33, side = (j % 2) ? -1 : 1;
          billboard(K(sl(s)), side, 9, 11 + hash(j * 7.3) * 5, 4.6, NEON[j % NEON.length]);
        }
        const vegasStandLiveries = ["scaffold", "alu", "crimson"];
        for (let j = 0; j < 10; j++) {
          const s = sl(0.485 + (j + 0.35) / 10 * 0.33), side = (j % 2) ? 1 : -1;
          if (j % 3 === 1) {
            lotBleacher(`vegas-lot-bleacher-${j}`, s, side, 42, 8,
              { rows: j > 5 ? 8 : 6 });
            continue;
          }
          grandstandEx(s, side, 42, 56, null, null, {
            livery: vegasStandLiveries[j % vegasStandLiveries.length],
            tiers: (j % 3 === 0) ? 2 : 1,
            roof: (j % 2) ? "truss" : "cantilever",
            endWalls: (j % 4) === 0,
            pylons: true,
          });
        }
      }

      for (const [s, side] of [[0.02, 1], [0.08, -1], [0.95, -1]]) {
        palm(K(sl(s)), side, 22, 10 + hash(s * 100) * 3, LIME);
        palm(K(sl(s + 0.006)), side, 26, 9 + hash(s * 131) * 3, LIME);
      }
      billboard(K(sl(0.34)), -1, 24, 16, 10, VIOLET);
      billboard(K(sl(0.58)), 1, 17, 16, 10, GOLD);
      billboard(K(sl(0.67)), 1, 16, 14, 9, LIME);
      billboard(K(sl(0.18)), 1, 18, 14, 9, ROSE);
      billboard(K(sl(0.26)), -1, 18, 14, 9, BLUE);

      // Inner desert foothills — low hinterland only (day Strip must not read as sand).
      for (let j = 0; j < 4; j++) {
        const a = j / 4 * 6.2832 + 0.4, h = hash(j * 13 + 5);
        const mx = cx + Math.cos(a) * (ring - 120), mz = cz + Math.sin(a) * (ring - 120);
        if (onTrack(mx, mz, 60)) continue;
        const mw = 140 + h * 100, mh = 10 + h * 14;
        addFrustum(out, [mx, pyMin, mz], mw * 0.5, mw * 0.3, mh, DARKROCK, 5, null);
      }
      overheadSpan({
        id: "vegas-finish-halo", frac: sl(0.98), clearance: 7.2,
        thickness: 0.8, depth: 1.4, color: MAGENTA, required: true,
      });

      {
        // Strip mid-gateway — racing 0.66 (was bare 0.66 → racing 0.503).
        const k = K(sl(0.66));
        const aL = anchor(k, -1, 3.5), aR = anchor(k, 1, 3.5);
        // Width from the two ANCHORED piers, not hw[k]: k is an authored-frame
        // node (K() is unshifted; anchor() applies the 0.8575 origin shift), so
        // hw[k] read the half-width ~0.14 lap away from where the gateway
        // stands. The piers stand 3.5 m off each road edge, so their spacing
        // is 2*hw + 7 at the anchored node; + 3 keeps the old 2*hw + 10.
        const span = Math.hypot(aL.c[0] - aR.c[0], aL.c[2] - aR.c[2]) + 3;
        // Piers
        for (const [sd, a] of [[-1, aL], [1, aR]]) {
          const b = [a.r, a.u, a.t];
          out._mat = MAT.METAL;
          addBox(out, vadd(a.c, a.u, 6), [2.6, 12, 2.6], [0.10, 0.10, 0.14], b);
          out._mat = 0;
          addBox(out, vadd(a.c, a.u, 6), [2.8, 10, 0.8], sd > 0 ? CYAN : MAGENTA, b);   // neon strip
        }
        overheadSpan({
          id: "vegas-strip-gateway", frac: sl(0.66), clearance: 12.5,
          thickness: 1.4, depth: 1.8, span: span * 0.96,
          color: MAGENTA, required: true,
        });
      }

      // #7911 member 2: painted run-off behind the street wall on the OUTSIDE of
      // Vegas T1, T3 and T14 (blue/teal). def.turns are racing-frame fracs; the wrapped runoffApron wants an
      // authored node and side, so convert (origin shift, lap mirror, reverse).
      // Bounded visual estimates: depth and length are not surveyed.
      // [turn, side (racing frame), length m]
      for (const [t, side, len] of [[1, 1, 44], [3, -1, 36], [14, 1, 36]]) {
        const eng = Math.round(api.def.turns[t - 1] * api.n) % api.n;
        api.runoffApron(TrackSpace.sceneryNodeToAuthored(api.def, eng, api.n),
          api.def.reverse ? -side : side, 1.8, [6, 0.2, len], [0.10, 0.50, 0.62]);
      }
    };
