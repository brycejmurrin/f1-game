/* Apex 26 — SceneryIdentity: the shared circuit-identity toolkit of the buildProps composite models — underpass portals, flood masts (+ ring), LED facade bands, c… */
const SceneryIdentity = (function () {
  "use strict";

  /** @param {SceneryCtx} ctx */
  function create(ctx) {
    const { out, track, n, hw, px, py, pz, NIGHT,
            addBox, addCyl, addFrustum, RAW, rejBox, rejRad, blockAt,
            recordBarrier, overheadSpan, every, hash, upOf, vadd,
            anchor, along, building, indexSolid } = ctx;
    Log.info("scenery", "scenery-identity dress " + (ctx.def && ctx.def.id));

    // Cross-track composite helpers. Footprints that must stay OFF the racing
    // line use rejBox / full-box tests. Overhead decks that cars intentionally
    // pass under (gantry beam, underpass slab, sail/gridshell spanning the
    // track) emit via RAW.addBox so the guarded wrappers do not cull them.

    // A lattice member that MAY legitimately overhang the track (a sail
    // canopy's underside, a gridshell strut) draws via RAW there instead of
    // being dropped outright; clear of the tarmac it goes through the normal
    // guarded path so an off-track mis-placement still gets culled.
    const overheadBox = (c, sz, col, b) =>
      rejBox(c, sz, b) ? RAW.addBox(out, c, sz, col, b) : addBox(out, c, sz, col, b);

    function basisAlong(dir, refUp) {
      const span = Math.hypot(dir[0], dir[1], dir[2]) || 1;
      const axis = [dir[0] / span, dir[1] / span, dir[2] / span];
      let r = [
        refUp[1] * axis[2] - refUp[2] * axis[1],
        refUp[2] * axis[0] - refUp[0] * axis[2],
        refUp[0] * axis[1] - refUp[1] * axis[0],
      ];
      let rlen = Math.hypot(r[0], r[1], r[2]);
      if (rlen < 1e-9) r = [1, 0, 0];
      else r = [r[0] / rlen, r[1] / rlen, r[2] / rlen];
      const f = [
        axis[1] * r[2] - axis[2] * r[1],
        axis[2] * r[0] - axis[0] * r[2],
        axis[0] * r[1] - axis[1] * r[0],
      ];
      return [r, axis, f];
    }

    const underpassPortal = (s, opts) => {
      opts = opts || {};
      const k = M4.wrapIndex(s * n, n);
      const clearH = opts.h != null ? opts.h : 5.5;
      const thick = opts.thick != null ? opts.thick : 1.4;
      const col = opts.col || [0.10, 0.10, 0.12];
      const pierGap = opts.pierGap != null ? opts.pierGap : 1.4;
      const pierW = opts.pierW != null ? opts.pierW : 1.6;
      const depth = opts.depth != null ? opts.depth : 14;
      const r = [track.rx[k], track.ry[k], track.rz[k]];
      const t = [track.tx[k], track.ty[k], track.tz[k]];
      const u = upOf(track, k);
      const b = [r, u, t];
      // Overhead slab intentionally spans tarmac (cars pass under) → RAW.
      const span = hw[k] * 2 + (pierGap + pierW) * 2 + 1.5;
      // A refused deck (invalid frame, supportClear) returns false: no piers and
      // no soffit either, or they stand under a deck that never stood (#12627 A2,
      // #12687). The deck goes first so a refusal returns before any emission.
      if (!overheadSpan({
        id: `underpass-${k}`, frac: s, clearance: clearH,
        thickness: thick, depth, span, color: col,
      })) return;
      // Piers sit beyond the road edge — full-footprint guard (not single-point).
      for (const side of [-1, 1]) {
        const a = anchor(k, side, pierGap + pierW / 2);
        const pierSz = [pierW, clearH + thick * 0.5, depth * 0.55];
        if (rejBox(a.c, pierSz, [a.r, a.u, a.t])) {
          ctx.noteSuppressed("underpassPortal", `underpassPortal pier SUPPRESSED at s=${s} side=${side}`);
          continue;
        }
        addBox(out, vadd(a.c, a.u, pierSz[1] / 2), pierSz, col, [a.r, a.u, a.t]);
        blockAt(k, side, pierGap, depth * 0.25);
      }
      // Underside soffit — slightly lighter so the portal mouth reads. It
      // hangs just BELOW the deck (the deck occupies clearance..+thickness);
      // centred inside the slab it could never render.
      const soff = [Math.min(1, col[0] * 1.35 + 0.04), Math.min(1, col[1] * 1.35 + 0.04), Math.min(1, col[2] * 1.4 + 0.05)];
      RAW.addBox(out, [px[k] + u[0] * (clearH - 0.09), py[k] + u[1] * (clearH - 0.09), pz[k] + u[2] * (clearH - 0.09)],
                 [span * 0.96, 0.18, depth * 0.92], soff, b);
    };

    const floodMast = (k, side, dist, opts) => {
      opts = opts || {};
      const h = opts.h != null ? opts.h : 36;
      const cool = opts.cool !== false;
      const pool = opts.pool !== false;
      const arms = opts.arms != null ? opts.arms : 2;
      const light = opts.light !== false;
      const poleCol = [0.14, 0.14, 0.17];
      const lens = cool
        ? (NIGHT ? [1.22, 1.28, 1.40] : [4.53, 4.72, 5.00])   // day: over white, as lamps.js dayLens
        : (NIGHT ? [1.30, 1.18, 0.88] : [5.00, 4.71, 4.02]);
      const a = anchor(k, side, dist), b = [a.r, a.u, a.t];
      const foot = [2.8, h, 2.8];
      if (rejBox(a.c, foot, b)) {
        ctx.noteSuppressed("floodMast", `floodMast SUPPRESSED at k=${k} side=${side}: dist=${dist}`);
        return;
      }
      addCyl(out, a.c, 0.45, h, poleCol, 6, b);
      const top = vadd(a.c, a.u, h);
      // Dual (or multi) arms reaching toward the track (−side along r).
      let lensPos = null;
      for (let i = 0; i < arms; i++) {
        const armOff = (i - (arms - 1) / 2) * 1.8;
        const arm = vadd(vadd(top, a.t, armOff), a.r, -side * 1.6);
        addBox(out, arm, [3.4, 0.35, 0.55], poleCol, b);
        const head = vadd(arm, a.r, -side * 1.3);
        addBox(out, head, [1.6, 0.55, 1.1], lens, b);
        // One emitter per mast at the bank centre (middle arm, or sole arm).
        if (i === (arms >> 1)) lensPos = head;
      }
      // Crossbar / bank housing
      addBox(out, top, [1.2, 0.9, arms * 1.9 + 0.6], [0.22, 0.22, 0.26], b);
      if (pool) {
        const poolCol = cool ? [0.72, 0.78, 0.88] : [0.82, 0.78, 0.62];
        addBox(out, vadd(a.c, a.u, 0.10), [7.5, 0.18, 7.5], poolCol, b);
      }
      blockAt(k, side, dist - 0.6, 2);
      const register = ctx.registerMastLamp;
      if (light && typeof register === "function" && lensPos) {
        // A stadium mast THROWS much further than a verge lamp, and the theme
        // radius in buildTrackLights is sized for the latter (~30-36 m). This
        // bank's lens stands `h` up and `dist` out, so its lens->road distance
        // is 40-60 m on a ring like Sakhir's — past the radius, where the
        // (1-(d/r)^4)^2 window is exactly 0, so the pool never lands and the
        // circuit renders unlit under fully-modelled floodlights (measured:
        // bahrain lit 2 of 135 centreline samples). Carry the real throw so the
        // pool can land. buildTrackLights treats a MAST record's radius as a
        // FLOOR over the theme value (lampRadius), never as an override, so a
        // short mast still gets the tuned theme radius — and the hand-placed
        // luminaires that legitimately want a SMALL radius (Monaco's tunnel
        // soffits at 21-27 m) come through lampPost, a different list, untouched.
        const kk = M4.wrapIndex(k, n);
        const throwR = Math.hypot(lensPos[0] - px[kk], lensPos[1] - py[kk], lensPos[2] - pz[kk]);
        register({
          pos: [lensPos[0], lensPos[1], lensPos[2]],
          k, side,
          kind: cool ? "flood_bank" : "halogen",
          radius: Math.min(110, throwR * 1.5),
        });
      }
    };

    const floodMastRing = (stepM, opts) => {
      opts = opts || {};
      const dist = opts.dist != null ? opts.dist : 14;
      every(stepM || 55, (k) => {
        floodMast(k, -1, dist, opts);
        floodMast(k, 1, dist, opts);
      });
    };

    const ledFacadeBands = (c, h, opts) => {
      opts = opts || {};
      const r0 = opts.r != null ? opts.r : 8;
      const bands = opts.bands != null ? opts.bands : 10;
      const cols = opts.cols || [[1.4, 0.35, 0.08], [1.5, 0.55, 0.12], [1.2, 0.18, 0.05], [1.6, 0.85, 0.20]];
      const seg = opts.seg != null ? opts.seg : 8;
      const basis = opts.basis || null;
      const bh = h / bands;
      // Guard widest frustum footprint once — if base covers track, skip all bands.
      if (rejRad(c, r0, h, basis)) {
        ctx.noteSuppressed("ledFacadeBands", `ledFacadeBands SUPPRESSED at [${c[0]|0},${c[2]|0}]`);
        return;
      }
      // addFrustum anchors at its BASE: each band starts at c + i*bh along the
      // basis up axis (it was handed the band MIDPOINT, so the stack rode half
      // a band high and overshot Miami's 44 m core by ~1.4 m), and the taper is
      // one line rAt(y) from r0 at the foot to 0.45 r0 at h, so a band's top
      // radius is the next band's base radius scaled to the same line.
      const up = basis ? basis[1] : [0, 1, 0];
      const rAt = (y) => r0 * (1 - 0.55 * y / h);
      const bandH = bh * 0.92;
      for (let i = 0; i < bands; i++) {
        const y0 = i * bh;
        const col = cols[i % cols.length];
        const foot = [c[0] + up[0] * y0, c[1] + up[1] * y0, c[2] + up[2] * y0];
        addFrustum(out, foot, rAt(y0), Math.max(0.4, rAt(y0 + bandH)), bandH, col, seg, basis);
      }
    };

    const concreteCanyon = (s0, s1, side, gap, opts) => {
      opts = opts || {};
      const h = opts.h != null ? opts.h : 2.4;
      const thick = opts.thick != null ? opts.thick : 0.55;
      const col = opts.col || [0.72, 0.73, 0.76];
      const stripeCol = opts.stripeCol || null;
      const stripeH = opts.stripeH != null ? opts.stripeH : 0.35;
      const stripeEvery = opts.stripeEvery != null ? opts.stripeEvery : 2;
      recordBarrier(s0, s1, side, gap);
      let stripeI = 0;
      along(s0, s1, 5.5, (k, spacing) => {
        const p = anchor(k, side, gap);
        const sz = [thick, h, spacing];
        if (rejBox(p.c, sz, [p.r, p.u, p.t])) {
          ctx.noteSuppressed("concreteCanyon", `concreteCanyon SUPPRESSED at k=${k} side=${side}: gap=${gap}`);
          return;
        }
        addBox(out, vadd(p.c, p.u, h / 2), sz, col, [p.r, p.u, p.t]);
        if (stripeCol && (stripeI++ % stripeEvery === 0)) {
          addBox(out, vadd(p.c, p.u, h * 0.55), [thick + 0.08, stripeH, spacing * 0.55], stripeCol, [p.r, p.u, p.t]);
        }
        // The seam tag deliberately leaves stripeCol out: a colour-blocked run
        // (jeddah's six Saudi blocks) differs between blocks ONLY in the accent,
        // and it is the plain wall slab underneath that duplicates at the seam.
        // Keyed on the accent, every seam would still emit twice.
      }, `canyon|${side}|${gap}|${thick}|${h}|${col.join(",")}`);
    };

    const sailCanopy = (c, basis, opts) => {
      opts = opts || {};
      const rad = opts.rad != null ? opts.rad : 18;
      const lift = opts.h != null ? opts.h : 14;
      const col = opts.col || [0.92, 0.90, 0.84];
      const ribs = opts.ribs != null ? opts.ribs : 8;
      const thick = opts.thick != null ? opts.thick : 0.55;
      const b = basis || [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
      const u = b[1], r = b[0], f = b[2];
      // Mast / hub under sail — guard footprint so the support never sits on tarmac.
      const hub = [c[0], c[1], c[2]];
      if (rejBox(hub, [3.5, lift, 3.5], b)) {
        ctx.noteSuppressed("sailCanopy", `sailCanopy SUPPRESSED at [${c[0]|0},${c[2]|0}]`);
        return;
      }
      addCyl(out, hub, 0.55, lift, [0.28, 0.28, 0.32], 6, b);
      const crown = vadd(hub, u, lift);
      // Sail disc as a flat wide box (ellipse approximated by axis sizes).
      const rx = opts.rx != null ? opts.rx : rad;
      const rz = opts.rz != null ? opts.rz : rad * 0.72;
      const sailC = vadd(crown, u, thick / 2);
      overheadBox(sailC, [rx * 2, thick, rz * 2], col, b);
      for (let i = 0; i < ribs; i++) {
        const a = (i / ribs) * Math.PI * 2;
        const ox = Math.cos(a) * rx * 0.85, oz = Math.sin(a) * rz * 0.85;
        const tip = vadd(vadd(crown, r, ox), f, oz);
        const ribDir = [tip[0] - crown[0], tip[1] - crown[1], tip[2] - crown[2]];
        const ribLen = Math.hypot(ribDir[0], ribDir[1], ribDir[2]) || 1;
        const mid = [(crown[0] + tip[0]) / 2, (crown[1] + tip[1]) / 2 - 0.4, (crown[2] + tip[2]) / 2];
        const ribBasis = basisAlong(ribDir, u);
        addBox(out, mid, [0.22, ribLen, 0.22], [0.35, 0.35, 0.40], ribBasis);
      }
    };

    const gridshellCanopy = (c, basis, opts) => {
      opts = opts || {};
      const w = opts.w != null ? opts.w : 40;
      const depth = opts.depth != null ? opts.depth : 28;
      const peakH = opts.h != null ? opts.h : 22;
      const cols = opts.cols != null ? opts.cols : 7;
      const rows = opts.rows != null ? opts.rows : 5;
      const ledCols = opts.ledCols || [[0.2, 1.1, 1.2], [1.2, 0.25, 0.7], [1.1, 0.85, 0.25]];
      const strutCol = opts.strutCol || [0.08, 0.09, 0.12];
      const b = basis || [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
      const r = b[0], u = b[1], f = b[2];
      // Support feet at the four corners — full-box guard, all checked before any emits.
      const feet = [];
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        const foot = vadd(vadd(c, r, sx * w * 0.42), f, sz * depth * 0.42);
        if (rejBox(foot, [2.2, peakH * 0.4, 2.2], b)) {
          ctx.noteSuppressed("gridshellCanopy", `gridshellCanopy foot SUPPRESSED`);
          return;
        }
        feet.push(foot);
      }
      for (const foot of feet) addCyl(out, foot, 0.5, peakH * 0.45, strutCol, 5, b);
      for (let j = 0; j <= rows; j++) {
        const zt = j / rows - 0.5;
        let prev = null;
        for (let i = 0; i <= cols; i++) {
          const xt = i / cols - 0.5;
          const arch = Math.cos(xt * Math.PI) * 0.55 + 0.45;   // peak at centre
          const lift = peakH * arch * (0.75 + 0.25 * Math.cos(zt * Math.PI));
          const node = vadd(vadd(vadd(c, u, lift), r, xt * w), f, zt * depth);
          const col = ledCols[(i + j) % ledCols.length];
          overheadBox(node, [2.2, 1.2, 2.0], col, b);
          if (prev) {
            const mid = [(prev[0] + node[0]) / 2, (prev[1] + node[1]) / 2, (prev[2] + node[2]) / 2];
            const strutDir = [node[0] - prev[0], node[1] - prev[1], node[2] - prev[2]];
            const span = Math.hypot(strutDir[0], strutDir[1], strutDir[2]) || 1;
            overheadBox(mid, [0.35, span, 0.35], strutCol, basisAlong(strutDir, u));
          }
          prev = node;
        }
      }
    };

    const runoffApron = (k, side, gap, sz, col) => {
      let depth, thick, len;
      if (Array.isArray(sz)) { depth = sz[0]; thick = sz[1] != null ? sz[1] : 0.35; len = sz[2] != null ? sz[2] : 24; }
      else { depth = sz || 18; thick = 0.35; len = 24; }
      const dist = gap + depth / 2;
      const a = anchor(k, side, dist), b = [a.r, a.u, a.t];
      // A painted surface, not a model: it must SHOW. anchor() sinks its point
      // 0.3 m for flat-based models on a slope, which left a 0.16 m slab wholly
      // under the ground once the run-off shelf flattened the first 12 m
      // (paul_ricard's Blue Zone: 639 buried prims, was 203). Sample the ground
      // at both edges and the centre; the top clears the highest by 3 cm and
      // the slab reaches 5 cm under the lowest, so neither edge floats.
      const gy = (d) => anchor(k, side, d).c[1] + 0.3;
      const g0 = gy(gap), g1 = a.c[1] + 0.3, g2 = gy(gap + depth);
      const top = Math.max(g0, g1, g2) + 0.03, h = Math.max(thick, top - Math.min(g0, g1, g2) + 0.05);
      // Where the raised slab would reach over the tarmac (the inside of a
      // corner, the pit straight), fall back to the slab and the guard test
      // this helper always had.
      let box = [depth, h, len], c = vadd(a.c, a.u, top - h / 2 - a.c[1]);
      if (rejBox(c, box, b)) {
        box = [depth, thick, len]; c = vadd(a.c, a.u, thick / 2);
        if (rejBox(c, box, b)) {   // test the box where it draws (#12437 M3)
          ctx.noteSuppressed("runoffApron", `runoffApron SUPPRESSED at k=${k} side=${side}: gap=${gap}`);
          return;
        }
      }
      addBox(out, c, box, col || [0.42, 0.40, 0.38], b);
    };

    const bankedKerbStrip = (s0, s1, side, opts) => {
      opts = opts || {};
      const kerbRed = opts.kerbRed || [0.86, 0.12, 0.14];
      const kerbWht = opts.kerbWht || [0.94, 0.94, 0.92];
      const saferCol = opts.saferCol || [0.76, 0.78, 0.80];
      const saferGap = opts.saferGap != null ? opts.saferGap : 7.0;
      const doSafer = opts.safer !== false;
      let stripe = 0;
      const kerbMsg = () => `kerb SUPPRESSED on side=${side}`, saferMsg = () => `saferStrip SUPPRESSED on side=${side}`;
      along(s0, s1, opts.step || 3.2, (k, spacing) => {
        const col = (stripe++ & 1) ? kerbWht : kerbRed;
        const a = anchor(k, side, 1.35);
        if (SceneryGuards.refuseOnRoad(ctx, "kerb", a.c[0], a.c[2], 1.1, kerbMsg)) return;
        const b = [a.r, a.u, a.t];
        const SINK = 0.3;
        addBox(out, vadd(a.c, a.u, 0.16 + SINK), [1.05, 0.26, spacing * 0.90], col, b);
        // INSET, not flush. At 0.38 this box's outer face landed at 1.890 while
        // the slab above ends at 1.875 — 15 mm apart, same outward normal, and
        // both front-facing, so they z-fight beyond ~275 m in cockpit view. The
        // pair ran continuously down both sides of every circuit using this
        // ribbon (106 of Qatar's 208 same-facing coplanar pairs). 0.30 puts the
        // outer face at 1.81, a clear 65 mm BEHIND the slab edge — it reads the
        // same, and it can never become a new proud lip the way flush would.
        addBox(out, vadd(vadd(a.c, a.r, side * 0.30), a.u, 0.30 + SINK),
               [0.32, 0.42, spacing * 0.90], col, b);
      });
      if (!doSafer) return;
      along(s0, s1, opts.saferStep || 4.0, (k, spacing) => {
        const a = anchor(k, side, saferGap);
        if (SceneryGuards.refuseOnRoad(ctx, "saferStrip", a.c[0], a.c[2], 1.4, saferMsg)) return;
        const b = [a.r, a.u, a.t];
        addBox(out, vadd(a.c, a.u, 0.55), [0.58, 1.10, spacing * 0.94], saferCol, b);
        addBox(out, vadd(a.c, a.u, 1.14), [0.62, 0.12, spacing * 0.94], kerbRed, b);
        addCyl(out, vadd(a.c, a.r, side * 0.42), 0.10, 1.25,
               [0.34, 0.34, 0.37], 5, b);
      });
    };

    const bowlSeatWall = (s0, s1, side, gap, opts) => {
      opts = opts || {};
      const h = opts.h != null ? opts.h : 5.8;
      const thick = opts.thick != null ? opts.thick : 3.4;
      const shell = opts.shell || [0.55, 0.54, 0.56];
      const crowdCols = opts.crowdCols || [
        [0.92, 0.28, 0.55], [0.95, 0.45, 0.12], [0.18, 0.72, 0.42],
        [0.98, 0.82, 0.10], [0.94, 0.94, 0.92], [0.22, 0.42, 0.78], [0.90, 0.30, 0.24],
      ];
      // Solid seating mass — index it so foliage cannot grow through the bowl.
      indexSolid(s0, s1, side, gap - thick / 2, thick);
      const bowlMsg = () => `bowlSeatWall SUPPRESSED on side=${side} gap=${gap}`;
      along(s0, s1, opts.step || 7, (k, spacing) => {
        const p = anchor(k, side, gap);
        if (SceneryGuards.refuseOnRoad(ctx, "bowlSeatWall", p.c[0], p.c[2], thick / 2 + 2, bowlMsg)) return;
        const bv = [p.r, p.u, p.t];
        addBox(out, vadd(p.c, p.u, h * 0.48), [thick, h * 0.95, spacing * 0.94], shell, bv);
        // crowd outer face = 0.38*thick + 0.275 meets the shell face (thick/2) near thick 2.3 m;
        // stand it 6 cm proud there so the two same-facing faces never share a plane.
        const crowdOff = thick * 0.38 + (Math.abs(thick * 0.38 + 0.275 - thick / 2) < 0.05 ? 0.06 : 0);
        addBox(out, vadd(vadd(p.c, p.u, h * 0.55), p.r, -side * crowdOff),
               [0.55, h * 0.72, spacing * 0.88],
               crowdCols[Math.floor(hash(k * 11 + side) * crowdCols.length) % crowdCols.length], bv);
      });
    };

    const broadcastCompound = (k, side, gap, opts) => {
      opts = opts || {};
      const vans = Math.max(1, Math.min(8, Math.round(opts.vans != null ? opts.vans : 3)));
      const dishes = Math.max(0, Math.min(6, Math.round(opts.dishes != null ? opts.dishes : 2)));
      const spacing = opts.spacing != null ? opts.spacing : 4.6;
      const vanCol = opts.vanCol || [0.82, 0.83, 0.86];
      const dishCol = opts.dishCol || [0.90, 0.90, 0.92];
      const dark = [0.20, 0.21, 0.24];
      const p = anchor(k, side, gap), b = [p.r, p.u, p.t];
      const span = vans * spacing + dishes * 3.4 + 2;
      const mastH = opts.mastH != null ? opts.mastH : 9;
      if (rejBox(vadd(p.c, p.u, mastH / 2), [9, mastH, span], b)) {
        ctx.noteSuppressed("broadcastCompound", `broadcastCompound SUPPRESSED at k=${k} side=${side}: gap=${gap}`);
        return;
      }
      // Each truck, dish and the mast is seated on the terrain under ITS OWN
      // spot (sunk 0.3 m, as anchor() sinks p.c) whenever that is BELOW the
      // compound's one anchor point: the row spans 15-40 m, and on a hillside
      // (interlagos, the nurburgring) the downhill end stood 1-10 m in the air,
      // with the mast and its lamp head detached from any support. Dishes and
      // the mast take the lowest of centre + corners; trucks their centre
      // (at the corners a redbull truck sank 1.5 m into a hedge). Pieces are
      // never raised, and off the terrain mesh keep the anchor height.
      const seatAt = (c, hr, ht) => {
        if (!ctx.terrainYAt) return c;
        let lo = Infinity;
        for (const q of [[0, 0], [-1, -1], [1, -1], [-1, 1], [1, 1]]) {
          const x = c[0] + p.r[0] * q[0] * hr + p.t[0] * q[1] * ht;
          const z = c[2] + p.r[2] * q[0] * hr + p.t[2] * q[1] * ht;
          const g = ctx.terrainYAt(x, z);
          if (g != null && g < lo) lo = g;
        }
        return lo === Infinity ? c : [c[0], Math.min(c[1], lo - 0.3), c[2]];
      };
      const start = out.pos.length;
      let trucks = 0;
      // OB truck row — box body on a darker chassis band, parked nose-in.
      for (let i = 0; i < vans; i++) {
        const off = (i - (vans - 1) / 2) * spacing;
        const c = seatAt(vadd(p.c, p.t, off), 0, 0);   // centre only (see seatAt)
        if (addBox(out, vadd(c, p.u, 1.95), [7.2, 3.1, 2.5], vanCol, b) === false) continue;
        trucks++;
        addBox(out, vadd(c, p.u, 0.42), [7.0, 0.7, 2.6], dark, b);
        // roof AC/cable box, so the row is not four identical bricks
        if (hash(k * 3.1 + i * 5.7 + side) > 0.45)
          addBox(out, vadd(vadd(c, p.u, 3.7), p.r, side * 1.2), [1.6, 0.5, 1.0], dark, b);
      }
      if (!trucks) return;
      // Uplink dishes, set behind the trucks.
      for (let i = 0; i < dishes; i++) {
        const off = (i - (dishes - 1) / 2) * 3.4 + (vans * spacing) / 2 + 2.2;
        const base = seatAt(vadd(vadd(p.c, p.t, off), p.r, side * 3.4), 1.0, 1.0);
        addBox(out, vadd(base, p.u, 0.5), [2.0, 1.0, 2.0], dark, b);          // skid
        // Pedestal rises out of the skid (0.9 < its 1.0 top) to the dish at
        // 2.7: it started 0.5 m above the skid, held up only by whatever the
        // compound's single anchor height happened to touch.
        addCyl(out, vadd(base, p.u, 0.9), 0.18, 1.8, [0.42, 0.43, 0.46], 6, b); // pedestal
        const dc = vadd(base, p.u, 2.5);
        const tilt = [p.u[0] * 0.72 + p.r[0] * side * 0.69,
                      p.u[1] * 0.72,
                      p.u[2] * 0.72 + p.r[2] * side * 0.69];
        addFrustum(out, dc, 1.45, 0.5, 0.55, dishCol, 9, [p.r, tilt, p.t]);
        // Feed horn on a boom from inside the dish bowl out to the focus
        // (0.9-1.4 along the axis): the bare horn floated 0.35 m off the
        // 0.55 m-deep bowl, an unsupported prim at every dish.
        addCyl(out, vadd(dc, tilt, 0.3), 0.12, 1.1, dark, 5, [p.r, tilt, p.t]);  // feed horn
      }
      // Link mast with a warning lamp — the compound's vertical accent.
      const mast = seatAt(vadd(vadd(p.c, p.t, -(vans * spacing) / 2 - 1.6), p.r, side * 2.6), 0.16, 0.16);
      addCyl(out, vadd(mast, p.u, -0.4), 0.16, mastH + 0.8, [0.46, 0.47, 0.50], 5, b);
      addBox(out, vadd(mast, p.u, mastH), [0.9, 0.35, 0.7], dark, b);
      addBox(out, vadd(mast, p.u, mastH + 0.4), [0.26, 0.26, 0.26],
             NIGHT ? [1.60, 0.28, 0.20] : [0.72, 0.16, 0.12], b);
      ctx.reserveEmittedSolid(out, start, b);
    };

    const pastelStreetRow = (s0, s1, side, gap, opts) => {
      opts = opts || {};
      const pal = opts.palette || [[0.92, 0.86, 0.72], [0.86, 0.72, 0.48]];
      const minH = opts.minH != null ? opts.minH : 12;
      const maxH = opts.maxH != null ? opts.maxH : 22;
      const depth = opts.depth != null ? opts.depth : 10;
      const step = opts.step != null ? opts.step : 40;
      const win = opts.window || [0.35, 0.42, 0.52];
      along(s0, s1, step, (k) => {
        const hv = hash(k * 5.3 + side * 0.9);
        const w = 10 + hv * 8;
        const h = minH + hash(k * 9.1 + side) * (maxH - minH);
        const g = gap + hash(k * 2.7) * 1.5;
        building(k, side, g, w, h, depth,
          { wall: pal[Math.floor(hash(k * 3.1) * pal.length) % pal.length],
            window: win, floor: opts.floor != null ? opts.floor : (3.5 + hv),
            lit: opts.lit !== false, windowCol: opts.windowCol || [0.95, 0.88, 0.55] });
      });
    };

    return { underpassPortal, floodMast, floodMastRing, ledFacadeBands,
             concreteCanyon, sailCanopy, gridshellCanopy, runoffApron,
             bankedKerbStrip, bowlSeatWall, pastelStreetRow, broadcastCompound };
  }

  return { create };
})();
Object.freeze(SceneryIdentity);
