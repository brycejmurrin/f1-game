/* Apex 26 — SceneryFestive: strings of coloured bulbs hung on what a circuit already built (#15115).
   One generic pass, called once by build-props.js after the pit complex: the roof edges of the pit
   building and of the grandstands nearest the start line (#16045), then the gantry records, the
   fences and the floodlight masts, all with ONE instanced string model (a 3 m wire with five
   bulbs) through ctx.instance. Cosmetic only: no lamp record, no barrier, no light occluder,
   nothing over the road or the pit lane. The glow is the props draw's
   over-white vertex colour (the lamp-lens path, lamps.js LENS_NIGHT) under the existing bloom.
   wanted() is the one home of the date rule (AUTO = 1 December to 6 January, device-local) and of
   "never under automation". LAZY_TRACK_BUILD and TRACK_VM, before build-props.js. */
const SceneryFestive = (function () {
  "use strict";

  const SEG = 3, BULBS = 5;          // one string model: SEG metres of wire, BULBS bulbs
  const CAP = 2000;                  // bulbs a circuit may carry, any tier (400 instances)
  // red, green, gold, blue, warm white. Night is over-white on the lit channel so the bulb glows.
  const NIGHT_COL = [[1.60, 0.20, 0.16], [0.20, 1.45, 0.30], [1.55, 1.10, 0.25], [0.25, 0.50, 1.70], [1.45, 1.25, 0.85]];
  const DAY_COL = [[0.85, 0.12, 0.10], [0.10, 0.60, 0.18], [0.95, 0.72, 0.12], [0.12, 0.30, 0.85], [1.00, 0.93, 0.75]];
  const WIRE = [0.07, 0.08, 0.07];
  const BULB = [0.20, 0.26, 0.20], DROP = -0.16;
  const MODES = ["auto", "on", "off"];

  let _force = null;
  /** Pin the mode for the builds that follow ("auto" | "on" | "off"); null hands it back to the setting. */
  function force(m) { const was = _force; _force = MODES.includes(m) ? m : null; return was; }

  /** 1 December to 6 January, by the given Date's local fields. */
  function inSeason(d) {
    const m = d.getMonth(), day = d.getDate();
    return m === 11 || (m === 0 && day <= 6);
  }
  // A driven browser, a worker, a VM or the test shell (__TEST_MODE): AUTO stays dark there so no baseline moves in December.
  function automated() {
    const nav = globalThis.navigator;
    return !nav || !!nav.webdriver || !globalThis.window || !!globalThis.__TEST_MODE;
  }
  /** The setting: force() first, then the FESTIVE LIGHTS knob (0 AUTO, 1 ON, 2 OFF); "off" where there is no knob. */
  function mode() {
    if (_force) return _force;
    const v = typeof LightTune !== "undefined" && LightTune.LT ? LightTune.LT.festive : null;
    return v === 0 ? "auto" : v === 1 ? "on" : "off";
  }
  /** Does `m` light the circuit? opts.clock () => Date and opts.automated are injectable. */
  function resolve(m, opts) {
    if (m === "on") return true;
    if (m !== "auto") return false;
    const auto = opts && opts.automated != null ? !!opts.automated : automated();
    return !auto && inSeason(opts && opts.clock ? opts.clock() : new Date());
  }
  const wanted = () => resolve(mode());
  /** Bulbs this build may hang: fewer on a phone, more on the desktop DETAIL levels. */
  const budget = (mobile, detail) => Math.min(CAP, mobile ? 800 : detail > 0 ? 2000 : 1400);

  const model = (cols) => (rec) => {
    rec.mat(0);
    rec.box([0, 0, 0], [0.03, 0.03, SEG], WIRE);
    for (let i = 0; i < BULBS; i++) rec.box([0, DROP, (i + 0.5) * (SEG / BULBS) - SEG / 2], BULB, cols[i]);
  };

  const __M = Math;   // a global read per call is slow in the build VM (graph.js does the same)
  // ── Roof edges (#16045) ─────────────────────────────────────────────────────────────────────────
  // No record says where a roof ends: a main stand is a grandstandEx, a row of generic shells or a circuit's own
  // modelGroup, and a pit building is the engine's row or the circuit's. So the edge is MEASURED off the triangles
  // that were built. A window is a box beside node `k` on `side`: metres along the node's tangent (a0..a1, in `m`
  // segments) and out from its centreline (lo..hi). Each segment is cut by a plane across the track at every bulb, and in
  // each cut the point seen highest from the middle of the road is the building's skyline: its roof edge. All the
  // geometry in the window lies under that line of sight, so what stands ON the edge is never inside it.
  // The cuts, as parts of a segment's length: at each bulb's middle and two ends, and further to either side of it.
  const BESIDE = [-0.09, -0.03, 0, 0.03, 0.09], CUTS = Array.from({ length: BULBS * 5 }, (_, i) => (Math.floor(i / 5) + 0.5) / BULBS - 0.5 + BESIDE[i % 5]);
  const EYE = 1.5, STRAIGHT = 0.15;  // the eye above the road; how far a bulb's cut may leave its segment's line (m)
  const LOW = 1, TALL = 34;          // an edge this far over the eye is a roof: under it a wall, over it a tower behind
  const LIE = 0.03;                  // a wire on a roof edge lies this far over it
  const EDGE_SEG = 4, NEAR_M = 400;  // a roof string's length; how far from the line a named stand is looked for
  const CELL = 16;                   // the windows' ground grid (m)
  const STAND_SHARE = 0.3;           // of the budget: the grandstands' part
  const STAND_ID = /stand|tribun|bleacher|deck/i, PIT_ID = /pit-building|control|garage/i, STAND_SPAN = { bleacher: 1, scaffoldStand: 1, terrace: 1, tieredBowl: 1 };

  // The pass runs in steps (hangSteps), so a paced build paints between them: one yield per this many soup indices or
  // instance corners walked, and per PUT_STEP strings tried.
  const TRI_STEP = 3 * 16384, PUT_STEP = 24;

  /** Measure every window's roof edge: w.best[segment * CUTS.length + cut] = [out, y], or null where nothing stands. */
  function* skylines(ctx, wins) {
    const { px, py, pz, track, out } = ctx, P = out.pos._data || out.pos, I = out.idx._data || out.idx, count = out.idx.length;
    let X0 = Infinity, X1 = -Infinity, Z0 = Infinity, Z1 = -Infinity;
    for (const w of wins) {
      const k = w.k, rl = w.side / (__M.hypot(track.rx[k], track.rz[k]) || 1), tl = 1 / (__M.hypot(track.tx[k], track.tz[k]) || 1);
      Object.assign(w, { x: px[k], z: pz[k], eye: py[k] + EYE, qx: track.rx[k] * rl, qz: track.rz[k] * rl,
        tx: track.tx[k] * tl, tz: track.tz[k] * tl, step: (w.a1 - w.a0) / w.m, at: [], best: [], x0: Infinity, x1: -Infinity, z0: Infinity, z1: -Infinity });
      for (let j = 0; j < w.m; j++) for (const c of CUTS) { w.at.push(w.a0 + (j + 0.5 + c) * w.step); w.best.push(null); }
      for (const a of [w.a0, w.a1]) for (const q of [w.lo, w.hi]) {
        const x = w.x + w.tx * a + w.qx * q, z = w.z + w.tz * a + w.qz * q;
        w.x0 = __M.min(w.x0, x); w.x1 = __M.max(w.x1, x); w.z0 = __M.min(w.z0, z); w.z1 = __M.max(w.z1, z);
      }
      X0 = __M.min(X0, w.x0); X1 = __M.max(X1, w.x1); Z0 = __M.min(Z0, w.z0); Z1 = __M.max(Z1, w.z1);
    }
    // The windows by ground cell. A box no larger than a cell needs only the list of the cell its low corner is in: a
    // window is listed one cell early on both axes. This runs over the whole soup at race entry, so it has to be cheap.
    const NONE = [], nx = __M.max(1, __M.ceil((X1 - X0) / CELL) + 2), nz = __M.max(1, __M.ceil((Z1 - Z0) / CELL) + 2), cells = new Array(nx * nz).fill(NONE);
    for (const w of wins) {
      const i1 = __M.floor((w.x1 - X0) / CELL) + 1, j1 = __M.floor((w.z1 - Z0) / CELL) + 1;
      for (let i = __M.floor((w.x0 - X0) / CELL); i <= i1 && i < nx; i++) for (let j = __M.floor((w.z0 - Z0) / CELL); j <= j1 && j < nz; j++) {
        const c = i * nz + j;
        if (cells[c] === NONE) cells[c] = [w]; else cells[c].push(w);
      }
    }
    const at0 = (x0, x1, z0, z1) => {
      if (x1 < X0 || x0 > X1 || z1 < Z0 || z0 > Z1) return NONE;
      if (x1 - x0 > CELL || z1 - z0 > CELL) return wins;
      return cells[((x0 - X0 + CELL) / CELL | 0) * nz + ((z0 - Z0 + CELL) / CELL | 0)] || NONE;
    };
    // One triangle, at offsets a, b and c of P. A cut is a segment (q0, y0)-(q1, y1), from the two sides that cross the
    // plane; the window clips it, and its end seen highest from the road counts.
    const tri = (P, a, b, c) => {
      const ax = P[a], az = P[a + 2], bx = P[b], bz = P[b + 2], cx = P[c], cz = P[c + 2];
      const x0 = ax < bx ? (ax < cx ? ax : cx) : (bx < cx ? bx : cx), x1 = ax > bx ? (ax > cx ? ax : cx) : (bx > cx ? bx : cx);
      const z0 = az < bz ? (az < cz ? az : cz) : (bz < cz ? bz : cz), z1 = az > bz ? (az > cz ? az : cz) : (bz > cz ? bz : cz);
      const near = at0(x0, x1, z0, z1);
      for (let i = 0; i < near.length; i++) {
        const w = near[i];
        if (x1 >= w.x0 && x0 <= w.x1 && z1 >= w.z0 && z0 <= w.z1) slice(w, ax - w.x, P[a + 1], az - w.z, bx - w.x, P[b + 1], bz - w.z, cx - w.x, P[c + 1], cz - w.z);
      }
    };
    const slice = (w, ax, ay, az, bx, by, bz, cx, cy, cz) => {
      const aq = ax * w.qx + az * w.qz, bq = bx * w.qx + bz * w.qz, cq = cx * w.qx + cz * w.qz;
      if ((aq < w.lo && bq < w.lo && cq < w.lo) || (aq > w.hi && bq > w.hi && cq > w.hi)) return;
      const aa = ax * w.tx + az * w.tz, ba = bx * w.tx + bz * w.tz, ca = cx * w.tx + cz * w.tz;
      const lo = aa < ba ? (aa < ca ? aa : ca) : (ba < ca ? ba : ca), hi = aa > ba ? (aa > ca ? aa : ca) : (ba > ca ? ba : ca);
      const at = w.at, seg = __M.floor((lo - w.a0) / w.step);
      for (let j = seg > 0 ? seg * CUTS.length : 0; j < at.length && at[j] < hi; j++) {
        const s = at[j];
        if (s <= lo) continue;
        const A = aa < s, B = ba < s, C = ca < s;
        let q0 = 0, y0 = 0, q1 = 0, y1 = 0, f = 0;     // one corner stands alone on its side of the plane: the cut runs between its two sides
        if (B === C) { f = (s - aa) / (ba - aa); q0 = aq + (bq - aq) * f; y0 = ay + (by - ay) * f; f = (s - aa) / (ca - aa); q1 = aq + (cq - aq) * f; y1 = ay + (cy - ay) * f; }
        else if (A === C) { f = (s - ba) / (aa - ba); q0 = bq + (aq - bq) * f; y0 = by + (ay - by) * f; f = (s - ba) / (ca - ba); q1 = bq + (cq - bq) * f; y1 = by + (cy - by) * f; }
        else { f = (s - ca) / (aa - ca); q0 = cq + (aq - cq) * f; y0 = cy + (ay - cy) * f; f = (s - ca) / (ba - ca); q1 = cq + (bq - cq) * f; y1 = cy + (by - cy) * f; }
        if ((q0 < w.lo && q1 < w.lo) || (q0 > w.hi && q1 > w.hi)) continue;
        const flat = __M.abs(q1 - q0) < 1e-6, top = y0 > y1 ? y0 : y1, d = flat ? 0 : (y1 - y0) / (q1 - q0);
        for (let e = 0; e < 2; e++) {
          const tip = e ? q1 : q0, q = tip < w.lo ? w.lo : tip > w.hi ? w.hi : tip, y = flat ? top : y0 + d * (q - q0), best = w.best[j];
          if (!best || (y - w.eye) * best[0] > (best[1] - w.eye) * q) w.best[j] = [q, y];
        }
      }
    };
    for (let i = 0; i < count;) {
      for (const end = __M.min(count, i + TRI_STEP); i < end; i += 3) tri(P, I[i] * 3, I[i + 1] * 3, I[i + 2] * 3);
      yield;
    }
    // In the game the seated crowd, its risers and the other instanced props are not in the soup: they are batches.
    const { batches } = track.graph.batches({ instancedOnly: true });
    yield;
    let walked = 0;
    for (const { geo, matrices: M } of batches) {
      const L = geo.pos, J = geo.idx, V = new Float64Array(L.length);
      let far = 0;
      for (let v = 0; v < L.length; v += 3) far = __M.max(far, __M.hypot(L[v], L[v + 1], L[v + 2]));
      for (let m = 0; m < M.length; m += 16) {
        const R = far * __M.sqrt(__M.max(M[m] ** 2 + M[m + 1] ** 2 + M[m + 2] ** 2, M[m + 4] ** 2 + M[m + 5] ** 2 + M[m + 6] ** 2, M[m + 8] ** 2 + M[m + 9] ** 2 + M[m + 10] ** 2));
        const x = M[m + 12], y = M[m + 13], z = M[m + 14];
        // One window at least has to be in reach: at0 answers a box wider than a cell with every window there is.
        if ((walked += 16) > TRI_STEP) { walked = 0; yield; }
        if (!at0(x - R, x + R, z - R, z + R).some((w) => x + R >= w.x0 && x - R <= w.x1 && z + R >= w.z0 && z - R <= w.z1)) continue;
        walked += J.length;
        for (let v = 0; v < L.length; v += 3) {
          const lx = L[v], ly = L[v + 1], lz = L[v + 2];
          V[v] = M[m] * lx + M[m + 4] * ly + M[m + 8] * lz + x;
          V[v + 1] = M[m + 1] * lx + M[m + 5] * ly + M[m + 9] * lz + y;
          V[v + 2] = M[m + 2] * lx + M[m + 6] * ly + M[m + 10] * lz + z;
        }
        for (let i = 0; i < J.length; i += 3) tri(V, J[i] * 3, J[i + 1] * 3, J[i + 2] * 3);
      }
    }
  }

  /** The windows, best places first: the pit building, one window a garage bay so the string follows a curving row,
      then the grandstands by their distance from the start line, until `standSegs` segments are asked for twice over. */
  function edgeWindows(ctx, standSegs) {
    const { track, n, hw, px, pz, out } = ctx, ds = track.total / n, pit = track.pit, wins = [], stands = [];
    const wrap = (k) => ((k % n) + n) % n, own = track.def && track.def.pit && track.def.pit.building;
    const lateral = (k, x, z) => (x - px[k]) * track.rx[k] + (z - pz[k]) * track.rz[k];
    if (pit && pit.row && pit.off && pit.w) for (const box of pit.row.boxes) {
      // From just outside the lane's 0.2 m of slack (inLane): the canopy over the working lane carries nothing. A
      // circuit's own building may stand deeper than the engine's row does.
      const k = box.k, lo = hw[k] + pit.off.outer * pit.w[k] + 0.3, deep = pit.bay.depth + (own || !pit.hasBays ? 11 : 1);
      const d = box.s - k * ds, mid = Math.abs(d) > track.total / 2 ? d - Math.sign(d) * track.total : d, half = pit.row.pitch / 2;
      wins.push({ on: "pit", src: "pit", k, side: pit.side, a0: mid - half, a1: mid + half, m: Math.max(1, Math.round(2 * half / EDGE_SEG)), lo, hi: lo + deep });
    }
    const stand = (src, k, side, a0, a1, lo, hi) => {
      const s = (k > n / 2 ? k - n : k) * ds, near = Math.max(0, s + a0, -(s + a1));
      if (a1 - a0 >= 3 && lo > hw[k]) stands.push({ on: "stand", src, k, side, a0, a1, m: Math.max(1, Math.round((a1 - a0) / EDGE_SEG)), lo, hi, near });
    };
    // Seat banks (grandstand, grandstandEx, the generic shells): the front riser says where the stand starts, and
    // its roof reaches 2.9 m in front of that (stands.js) and stands 1 m longer than the riser at each end.
    const banks = new Set();
    for (const nd of track.graph.nodes) {
      const m = nd.meta, id = m && m.kind === "crowdRiser" ? m.k + "|" + m.side : null;
      if (!id || banks.has(id)) continue;
      banks.add(id);
      const k = wrap(m.k), front = lateral(k, nd.o[0], nd.o[2]) * m.side, half = nd.s[2] / 2 + (nd.s[2] > 16 ? 1 : 0);
      stand("b" + id, k, m.side, -half, half, Math.max(hw[k] + 0.6, front - 3.1), front + 16);
    }
    // A circuit's own stands: the modelGroup blocks near the line, by name, at the extent they were built to. Where
    // the engine builds no garage row its pit buildings are found the same way.
    const P = out.pos._data || out.pos;
    for (const b of out.__blocks || []) {
      const isPit = !!(b.id && pit && !pit.hasBays && PIT_ID.test(b.id));
      if (!b.id || b.id === own || !(isPit || STAND_ID.test(b.id))) continue;
      let x = 0, z = 0, k = -1, bd = 80 * 80, a0 = Infinity, a1 = -Infinity, lo = Infinity, hi = -Infinity;
      for (let v = b.base; v < b.base + b.count; v++) { x += P[v * 3] / b.count; z += P[v * 3 + 2] / b.count; }
      for (let j = -Math.ceil(NEAR_M / ds); j <= NEAR_M / ds; j++) {
        const kk = wrap(j), d = (x - px[kk]) ** 2 + (z - pz[kk]) ** 2;
        if (d < bd) { bd = d; k = kk; }
      }
      if (k < 0) continue;
      const side = lateral(k, x, z) > 0 ? 1 : -1;
      for (let v = b.base; v < b.base + b.count; v++) {
        const vx = P[v * 3], vz = P[v * 3 + 2], a = (vx - px[k]) * track.tx[k] + (vz - pz[k]) * track.tz[k], q = lateral(k, vx, vz) * side;
        a0 = Math.min(a0, a); a1 = Math.max(a1, a); lo = Math.min(lo, q); hi = Math.max(hi, q);
      }
      if (!isPit) stand("m" + b.id, k, side, a0, a1, lo - 0.1, hi + 0.1);
      else if (side === pit.side && lo > hw[k]) wins.push({ on: "pit", src: "pit", k, side, a0, a1, m: Math.max(1, Math.round((a1 - a0) / EDGE_SEG)), lo: lo - 0.1, hi: hi + 0.1 });
    }
    // Stands recorded as spans, in lengths short enough to follow the road.
    track.props.spans.forEach((sp, i) => {
      if (STAND_SPAN[sp.kind] !== 1) return;
      const len = ((((sp.s1 - sp.s0) % 1) + 1) % 1) * track.total, parts = Math.max(1, Math.ceil(len / 24)), half = len / parts / 2;
      for (let j = 0; j < parts; j++) {
        const k = wrap(Math.round(sp.s0 * n + (j + 0.5) * len / parts / ds)), lo = hw[k] + sp.gap;
        stand("s" + i, k, sp.side, -half, half, lo - 1, lo + 18);
      }
    });
    let asked = 0;
    stands.map((w, i) => ({ w, i })).sort((a, b) => a.w.near - b.w.near || a.w.lo - b.w.lo || a.i - b.i)
      .every(({ w }) => { wins.push(w); asked += w.m; return asked < standSegs * 2; });
    return wins;
  }

  // The pass, as steps. env: { ctx, night, mobile, detail }. Records what it hung on track.festive once it is whole.
  function* hangSteps(env) {
    const ctx = env.ctx, track = ctx.track, n = ctx.n, hw = ctx.hw;
    const total = budget(!!env.mobile, env.detail | 0), maxSegs = Math.floor(total / BULBS);
    const key = "festive|" + (env.night ? "n" : "d"), build = model(env.night ? NIGHT_COL : DAY_COL);
    const ds = track.total / n, pos = [], sources = new Set();
    let segs = 0;
    // The pit lane's tarmac at node k (fast lane in to working lane out, track.pit.off), with 0.2 m of slack: a
    // mast on the wall platform keeps the runs that face the track and loses the ones that lean over the lane.
    const pit = track.pit, lane = pit && pit.keep && pit.off && pit.v && pit.w;
    const inLane = (k, x, z) => {
      if (!lane || !(pit.keep[k] > 0)) return false;
      const c = ((x - ctx.px[k]) * track.rx[k] + (z - ctx.pz[k]) * track.rz[k]) * pit.side - hw[k];
      return c > pit.off.fastIn * pit.v[k] - 0.2 && c < pit.off.outer * pit.w[k] + 0.2;
    };
    const overRoad = (x, z) => {
      for (let k = 0; k < n; k++) { const dx = x - ctx.px[k], dz = z - ctx.pz[k], r = hw[k] + 0.5; if (dx * dx + dz * dz < r * r) return true; }
      return false;
    };
    // One string instance: `o` the wire's middle, `r/u/t` its frame (bulbs hang along -u), `len` its length.
    const put = (src, o, r, u, t, len, meta) => {
      if (segs >= maxSegs) return false;
      const sz = len / SEG, at = [];
      for (let i = 0; i < BULBS; i++) {
        const z = ((i + 0.5) * (SEG / BULBS) - SEG / 2) * sz;
        const x = o[0] + u[0] * DROP + t[0] * z, w = o[2] + u[2] * DROP + t[2] * z;
        // The road and the pit lane stay clear. ctx.onTrack counts the whole pit complex, whose roof the pit's own
        // strings lie on: they ask for the road alone.
        if ((meta.on === "pit" ? overRoad(x, w) : ctx.onTrack(x, w, 0.5, 0.5)) || inLane(meta.k, x, w)) return false;
        at.push(x, o[1] + u[1] * DROP + t[1] * z, w);
      }
      if (!ctx.instance(key, { o, r, u, t, s: [1, 1, sz] }, build, meta, { unguarded: true })) return false;
      for (const v of at) pos.push(v);
      segs++; sources.add(src);
      return true;
    };
    // A string wound up a pole: stacked vertical runs, each a third of a turn on.
    const wind = (src, p, y0, y1, radius, meta) => {
      const runs = Math.max(1, Math.min(3, Math.floor((y1 - y0) / SEG))), len = Math.min(SEG, y1 - y0);
      if (len < 1.5) return;
      for (let j = 0; j < runs; j++) {
        const a = 0.7 + j * 2.1, ca = Math.cos(a), sa = Math.sin(a), y = 0.3 + y0 + len * (j + 0.5);
        const rad = [p.r[0] * ca + p.t[0] * sa, p.r[1] * ca + p.t[1] * sa, p.r[2] * ca + p.t[2] * sa];
        const perp = [p.t[0] * ca - p.r[0] * sa, p.t[1] * ca - p.r[1] * sa, p.t[2] * ca - p.r[2] * sa];
        const o = [p.c[0] + p.u[0] * y + rad[0] * radius, p.c[1] + p.u[1] * y + rad[1] * radius, p.c[2] + p.u[2] * y + rad[2] * radius];
        put(src, o, perp, [-rad[0], -rad[1], -rad[2]], p.u, len, meta);
      }
    };
    const nearStart = (k) => Math.min(k, n - k);
    // A string lying on the roof edge that segment j of window w measured, its bulbs standing up on it (`r` and `u`
    // both turned over: the same handedness, so the same instanced batch). False where the edge is broken or taken.
    const strung = [], hung = { pit: 0, stand: 0 };
    const edge = (w, j) => {
      const all = w.best.slice(j * CUTS.length, (j + 1) * CUTS.length), rise = (p) => (p ? (p[1] - w.eye) / p[0] : -Infinity);
      const top = (from, to) => Array.from({ length: BULBS }, (_, i) => all.slice(i * 5 + from, i * 5 + to).reduce((a, b) => (rise(b) > rise(a) ? b : a)));
      return lay(w, j, top(1, 4)) || lay(w, j, top(0, 5));      // the wider cut bridges a slatted roof and the seam between two bays
    };
    const lay = (w, j, cuts) => {
      if (cuts.some((p) => !p || p[1] < w.eye + LOW || p[1] > w.eye + TALL)) return false;
      const a = cuts[0], c = cuts[BULBS - 1], part = (BULBS - 1) / BULBS;
      const over = cuts.map((p, i) => p[1] - a[1] - (c[1] - a[1]) * i / (BULBS - 1));    // each cut over the first-to-last line
      if (over.some((d) => Math.abs(d) > STRAIGHT) || cuts.some((p, i) => Math.abs(p[0] - a[0] - (c[0] - a[0]) * i / (BULBS - 1)) > STRAIGHT)) return false;
      const dq = (c[0] - a[0]) / part, dy = (c[1] - a[1]) / part, len = Math.hypot(w.step, dq, dy);
      if (len > w.step * 1.3) return false;
      const at = w.a0 + (j + 0.5) * w.step, q = (a[0] + c[0]) / 2, y = (a[1] + c[1]) / 2 + Math.max(...over);
      const t = [(w.tx * w.step + w.qx * dq) / len, dy / len, (w.tz * w.step + w.qz * dq) / len];
      const u = TrackGeom.norm(TrackGeom.cross([w.qx * w.side, 0, w.qz * w.side], t)), r = TrackGeom.cross(t, u);
      const o = [w.x + w.tx * at + w.qx * q + u[0] * LIE, y + u[1] * LIE, w.z + w.tz * at + w.qz * q + u[2] * LIE];
      let k = w.k, bd = Infinity;
      for (let i = -Math.ceil(Math.abs(at) / ds) - 3; i <= Math.ceil(Math.abs(at) / ds) + 3; i++) {
        const kk = (w.k + i + n) % n, d = Math.hypot(o[0] - ctx.px[kk], o[2] - ctx.pz[kk]);
        if (d < bd) { bd = d; k = kk; }
      }
      // Already strung, or out of sight behind a roof that is: a stand behind the main one gets nothing.
      const high = (y - w.eye) / q, twin = (p) => Math.hypot(p.o[0] - o[0], p.o[1] - o[1], p.o[2] - o[2]) < len * 0.7;
      if (strung.some((p) => twin(p) || (p.on === w.on && p.side === w.side && (p.k === k || (p.k + 1) % n === k || (k + 1) % n === p.k) && p.q < q - 2 && p.high >= high))) return false;
      if (!put(w.src, o, [-r[0], -r[1], -r[2]], [-u[0], -u[1], -u[2]], t, len, { kind: "festive", k, side: w.side, on: w.on })) return false;
      strung.push({ o, k, q, high, on: w.on, side: w.side }); hung[w.on]++;
      return true;
    };
    const out = ctx.out, geomOnly = out._geomOnly;
    out._geomOnly = true;              // no light-occluder record: a bulb shades nothing
    try {
      // 1. The pit building, then the grandstands nearest the start line, each from its end nearest the line.
      const standSegs = Math.floor(maxSegs * STAND_SHARE), wins = edgeWindows(ctx, standSegs);
      yield;
      yield* skylines(ctx, wins);
      let tried = 0;
      const due = (k) => (tried += k) >= PUT_STEP && !(tried = 0);
      for (const w of wins) {
        const far = (j) => Math.abs((w.k > n / 2 ? w.k - n : w.k) * ds + w.a0 + (j + 0.5) * w.step);
        for (const j of Array.from({ length: w.m }, (_, i) => i).sort((a, b) => far(a) - far(b) || a - b))
          if (w.on === "pit" || hung.stand < standSegs) { edge(w, j); if (due(1)) yield; }
      }
      yield;
      // 2. The start gantry and footbridges: up each leg that stands (track.posts is what was built).
      const posts = track.posts || [];
      for (const rec of track.props.list) {
        if (rec.kind !== "gantry" || !Number.isFinite(rec.k)) continue;
        const k = ((rec.k % n) + n) % n, top = rec.lamp ? rec.lamp[1] : rec.y + rec.h / 2;
        for (const side of [-1, 1]) {
          const leg = posts.some((q) => q.side === side && Math.abs(q.lat - hw[k] - 1.5) < 0.2 &&
            Math.min(Math.abs(q.s - k * ds), track.total - Math.abs(q.s - k * ds)) < 3);
          if (!leg) continue;
          const p = ctx.anchor(k, side, 1.5);
          wind("g" + k + "|" + side, p, 1.0, top - p.c[1] - 0.8, 0.45, { kind: "festive", k, side });
        }
      }
      yield;
      // 3. Fences, the ones nearest the start line first.
      const cands = [], seen = new Set();
      track.props.spans.forEach((sp, i) => {
        if (sp.kind !== "fence" || !(sp.h >= 1.5)) return;
        ctx.along(sp.s0, sp.s1, SEG, (k, spacing) => {
          const id = k + "|" + sp.side;
          if (seen.has(id)) return;
          seen.add(id);
          cands.push({ i, k, side: sp.side, gap: sp.gap, y: sp.h + 0.02, len: spacing || SEG, order: cands.length });
        });
      });
      const masts = (track.lampPosts || []).filter((l) => Number.isFinite(l.dist) && !l.pit)
        .map((l, i) => ({ l, i })).sort((a, b) => nearStart(a.l.k) - nearStart(b.l.k) || a.i - b.i);
      const mastShare = Math.min(masts.length * 3, Math.floor(maxSegs * 0.35));
      const lineSegs = Math.max(0, maxSegs - segs - mastShare);
      const picked = cands.slice().sort((a, b) => nearStart(a.k) - nearStart(b.k) || a.order - b.order)
        .slice(0, lineSegs).sort((a, b) => a.order - b.order);
      let laid = 0;
      for (const c of picked) {
        const p = ctx.anchor(c.k, c.side, c.gap), off = -c.side * 0.16;
        const o = [p.c[0] + p.u[0] * c.y + p.r[0] * off, p.c[1] + p.u[1] * c.y + p.r[1] * off, p.c[2] + p.u[2] * c.y + p.r[2] * off];
        if (laid < lineSegs && put("s" + c.i, o, p.r, p.u, p.t, c.len, { kind: "festive", k: c.k, side: c.side })) laid++;
        if (due(1)) yield;
      }
      // 4. Floodlight masts, wound from head height down, with whatever the budget has left.
      for (const { l } of masts) {
        if (segs >= maxSegs) break;
        const p = ctx.anchor(l.k, l.side, l.dist);
        wind("m" + l.k + "|" + l.side, p, 2.0, l.y - p.c[1] - 1.2, 0.42, { kind: "festive", k: l.k, side: l.side });
        if (due(3)) yield;   // a mast takes up to three
      }
    } finally { out._geomOnly = geomOnly; }
    track.festive = { night: !!env.night, strings: sources.size, segs, bulbs: segs * BULBS, hung, budget: total, cap: CAP, pos: new Float32Array(pos) };
    Log.info("track", `festive ${track.def.id}: ${sources.size} strings, ${segs * BULBS} bulbs (budget ${total}), pit ${hung.pit}, stands ${hung.stand}`);
    return track.festive;
  }

  return Object.freeze({ CAP, MODES, force, mode, resolve, wanted, inSeason, budget, hangSteps, _test: Object.freeze({ skylines }) });
})();
