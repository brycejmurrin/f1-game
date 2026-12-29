/* Apex 26 — SceneryAds: sponsor wordmarks on the track walls and ad boards (#15313).
   Each invented sponsor is ONE flat mesh (a logo mark and block letters, two
   triangles a stroke) drawn by the pack-mesh instancing, tinted per placement:
   one draw a name, no texture, lit and fogged as the board behind it. A backend
   with no instancing draws the plain board. Names: js/car/liverytex.js's own
   invented list, never a real brand (ad-graphics.test.mjs pins the six).
   A mark no driver can see (a wall stands before it) is not laid. */
const SceneryAds = (function () {
  "use strict";
  const __M = Math;

  const NAMES = ["APEXFIN", "NEXUS", "VOLTARC", "MERIDIAN", "HYPERGRID", "QUANTA"];
  const PER_CIRCUIT = 3;      // sponsors a circuit carries: the draw-call bill
  const RUN_M = 180;          // metres one sponsor holds before the next takes over
  const LITE_M = 24;          // at detail 0, metres of road between two names on one side (the triangle bill)
  // Clear of the board face: 6 cm keeps 24-bit depth apart to 300 m at the
  // 0.09 m cockpit near plane (coplanar-audit fightDist; MIN_SEP holds to 213 m),
  // and the seventh clears the guardrails standing 4 cm off Miami's walls.
  const PROUD = 0.07;
  const INK_LIGHT = [0.95, 0.95, 0.95], INK_DARK = [0.06, 0.06, 0.08];

  // ── Letters: convex polygons in a cell 1 high, 0.7 wide, y up ──
  const W = 0.7, S = 0.2, GAP = 0.18;
  const bar = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  // A stroke S wide from x0 at y0 up to x1 at y1 (left edges).
  const slant = (x0, y0, x1, y1) => [[x0, y0], [x0 + S, y0], [x1 + S, y1], [x1, y1]];
  const L = bar(0, 0, S, 1), R = bar(W - S, 0, W, 1);
  const TOP = bar(S, 0.82, W, 1), BOT = bar(S, 0, W, 0.18);
  const TOP_IN = bar(S, 0.82, W - S, 1), BOT_IN = bar(S, 0, W - S, 0.18);
  const BOWL = [L, TOP, bar(S, 0.42, W, 0.6), bar(W - S, 0.6, W, 0.82)];
  const RING = [L, R, TOP_IN, BOT_IN];
  const GLYPH = {
    A: [slant(0, 0, 0.25, 1), slant(0.5, 0, 0.25, 1), bar(0.18, 0.2, 0.52, 0.36)],
    C: [L, TOP, BOT],
    D: [L, TOP_IN, BOT_IN, bar(W - S, 0.12, W, 0.88)],
    E: [L, TOP, bar(S, 0.41, 0.6, 0.59), BOT],
    F: [L, TOP, bar(S, 0.41, 0.6, 0.59)],
    G: [L, TOP, BOT, bar(W - S, 0.18, W, 0.54), bar(0.36, 0.38, W - S, 0.54)],
    H: [L, R, bar(S, 0.41, W - S, 0.59)],
    I: [L],
    L: [L, BOT],
    M: [L, bar(0.7, 0, 0.9, 1), slant(0.35, 0.3, 0.1, 1), slant(0.35, 0.3, 0.6, 1)],
    N: [L, R, slant(W - S, 0, 0, 1)],
    O: RING,
    P: BOWL,
    Q: RING.concat([slant(0.6, -0.14, 0.38, 0.3)]),
    R: BOWL.concat([slant(W - S, 0, 0.24, 0.42)]),
    S: [TOP, bar(0, 0.41, S, 1), bar(S, 0.41, W, 0.59), bar(W - S, 0, W, 0.41), bar(0, 0, W - S, 0.18)],
    T: [bar(0, 0.82, W, 1), bar(0.25, 0, 0.45, 0.82)],
    U: [L, R, BOT_IN],
    V: [slant(0.25, 0, 0, 1), slant(0.25, 0, 0.5, 1)],
    X: [slant(0, 0, 0.5, 1), slant(0.5, 0, 0, 1)],
    Y: [slant(0.25, 0.42, 0, 1), slant(0.25, 0.42, 0.5, 1), bar(0.25, 0, 0.45, 0.42)],
  };
  const WIDTH = { I: S, M: 0.9 };
  // The detail-0 letters (every phone): a diagonal is one wedge and a bowl one bent
  // stroke, so a name costs 10 to 19 % fewer triangles.
  const bowl = (y0, y1) => { const m = (y0 + y1) / 2, a = S * 0.95;
    return [[[S, y1], [W, m], [W - a, m], [S, y1 - 0.19]], [[W, m], [S, y0], [S, y0 + 0.19], [W - a, m]]]; };
  const LITE = Object.assign({}, GLYPH, {
    A: [[[0, 0], [0.23, 0], [0.37, 1]], [[0.47, 0], [0.7, 0], [0.33, 1]], GLYPH.A[2]],
    D: [L].concat(bowl(0, 1)),
    G: [L, TOP, BOT, bar(W - S, 0.18, W, 0.54)],
    M: [L, bar(0.7, 0, 0.9, 1), [[0, 1], [0.27, 1], [0.46, 0.2]], [[0.63, 1], [0.9, 1], [0.44, 0.2]]],
    P: [L].concat(bowl(0.38, 1)),
    R: [L].concat(bowl(0.38, 1), [[[0.45, 0], [0.7, 0], [0.24, 0.5]]]),
    S: [TOP, BOT, [[0, 1], [0, 0.74], [W, 0], [W, 0.26]]].map((q, i) => i ? q : bar(0, 0.82, W, 1)),
    V: [[[0, 1], [0.24, 1], [0.37, 0]], [[0.46, 1], [0.7, 1], [0.33, 0]]],
    Y: [[[0, 1], [0.24, 1], [0.42, 0.34]], [[0.46, 1], [0.7, 1], [0.28, 0.34]], bar(0.25, 0, 0.45, 0.42)],
  });
  // The mark before the name, in the same 1-high cell.
  const LOGO = {
    APEXFIN: [[[0, 0], [0.9, 0], [0.75, 1]]],
    NEXUS: [slant(0.35, 0.5, 0, 1), slant(0, 0, 0.35, 0.5), slant(0.7, 0.5, 0.35, 1), slant(0.35, 0, 0.7, 0.5)],
    VOLTARC: [[[0.3, 1], [0, 0.42], [0.5, 0.42], [0.62, 1]], [[0.14, 0], [0.7, 0.58], [0.26, 0.58]]],
    MERIDIAN: [bar(0.2, 0.78, 0.7, 1), bar(0, 0.39, 0.9, 0.61), bar(0.2, 0, 0.7, 0.22)],
    HYPERGRID: [bar(0, 0, 0.22, 0.4), bar(0.34, 0, 0.56, 0.7), bar(0.68, 0, 0.9, 1)],
    QUANTA: [[[0.25, 0], [0.75, 0], [1, 0.5], [0.75, 1], [0.25, 1], [0, 0.5]]],
  };

  /** One sponsor's mesh: centred on the origin in the XY plane, 1 high, facing
   *  +Z and reading along +X. `w` is its width. */
  function wordmark(name, lite) {
    const polys = [];
    let x = 0;
    const cell = (shape, w) => { for (const p of shape) polys.push(p.map((v) => [v[0] + x, v[1]])); x += w + GAP; };
    cell(LOGO[name], __M.max(...LOGO[name].flat().map((v) => v[0])) + 0.1);
    for (const ch of name) cell((lite ? LITE : GLYPH)[ch], WIDTH[ch] || W);
    const w = x - GAP, pos = [], nrm = [], col = [], idx = [];
    for (const p of polys) {
      const v0 = pos.length / 3;
      let area = 0;
      for (let i = 0; i < p.length; i++) {
        const a = p[i], b = p[(i + 1) % p.length];
        area += a[0] * b[1] - b[0] * a[1];
        pos.push(a[0] - w / 2, a[1] - 0.5, 0); nrm.push(0, 0, 1); col.push(1, 1, 1);
      }
      for (let i = 2; i < p.length; i++) idx.push(v0, v0 + (area > 0 ? i - 1 : i), v0 + (area > 0 ? i : i - 1));
    }
    return { pos, nrm, col, idx, w };
  }
  const _marks = new Map();
  const markOf = (name, lite) => {
    const key = (lite ? "lite|" : "") + name;
    return _marks.get(key) || _marks.set(key, wordmark(name, lite)).get(key);
  };

  const lin = (u) => { const c = __M.max(0, __M.min(1, u)); return c <= 0.04045 ? c / 12.92 : __M.pow((c + 0.055) / 1.055, 2.4); };
  const lum = (c) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
  /** The ink that reads on `bg` (WCAG contrast). `dim` is the night dimming the
   *  board's own paint took: the light ink takes it too. At `night` that ink also stays
   *  at the board's brightest channel, or at 0.5, where the props glow starts. */
  function inkOn(bg, dim, night) {
    const k = night ? __M.min(dim || 1, __M.max(0.5, ...bg) / __M.max(...INK_LIGHT)) : dim || 1;
    const light = INK_LIGHT.map((c) => c * k), b = lum(bg) + 0.05;
    return (lum(light) + 0.05) / b >= b / (lum(INK_DARK) + 0.05) ? light : INK_DARK;
  }

  /** The sponsors one circuit carries, fixed by its id. */
  function sponsorsOf(id) {
    let h = 0;
    for (const ch of String(id || "")) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return Array.from({ length: PER_CIRCUIT }, (_, i) => NAMES[(h + i) % NAMES.length]);
  }

  const BOX = 18;             // numbers a record holds: LIGHT_STRIDE in js/track/core/geom.js
  const STEP = 24;            // sightline tests in one step of the paced build
  const NEAR = 8;             // metres round a mark searched for the walls that hide it
  // Does the segment from `p` along `d` (its whole length) cross box record `n` (TrackGeom.lightBox)?
  function crosses(b, n, p, d) {
    let lo = 0, hi = 1;
    for (let a = n + 3; a < n + 12; a += 3) {
      const o = b[a] * (p[0] - b[n]) + b[a + 1] * (p[1] - b[n + 1]) + b[a + 2] * (p[2] - b[n + 2]);
      const v = b[a] * d[0] + b[a + 1] * d[1] + b[a + 2] * d[2];
      if (__M.abs(v) < 1e-12) { if (o < -1 || o > 1) return false; continue; }
      lo = __M.max(lo, __M.min((-1 - o) / v, (1 - o) / v)); hi = __M.min(hi, __M.max((-1 - o) / v, (1 - o) / v));
      if (lo > hi) return false;
    }
    return true;
  }

  /** @param {{ graph: any, def: any, ds: number, night: boolean, terrainYAt: Function, track: any, lite: boolean }} env
   *  `lite`: detail 0, the lighter letters and LITE_M between names. */
  function create(env) {
    const { graph, def, ds, night, terrainYAt, track, lite } = env;
    const names = sponsorsOf(def && def.id), queue = [];
    // A wrap colour is a sponsor's own, so every block of that colour is its;
    // elsewhere a sponsor holds RUN_M of road, the two sides a name apart.
    function nameAt(f) {
      const seen = [];
      for (const c of f.wraps || []) { const q = c.join(","); if (!seen.includes(q)) seen.push(q); }
      const own = f.wrap ? seen.indexOf(f.wrap.join(",")) : -1;
      return names[(own >= 0 ? own : __M.floor(f.k * ds / RUN_M) + (f.side > 0 ? 1 : 0)) % names.length];
    }
    /** Lay one wordmark on a board face. `c` is the centre of the face (a point
     *  ON it), `n` the unit normal toward the track, `u` / `t` its up and along
     *  axes, `w` x `h` its size, `bg` its colour, `k` / `side` where it stands.
     *  `wrap` + `wraps`: the block's own colour and the list it came from. */
    function adMark(f) {
      const name = nameAt(f), m = markOf(name, lite), u = f.u, n = f.n;
      if (terrainYAt(f.c[0], f.c[2]) > f.c[1]) return false;   // a buried board shows no face
      const cap = __M.min(f.h * 0.6, f.w * 0.86 / m.w);
      if (!(cap > 0.12)) return false;      // too small to read
      // Drivers read a wall at a shallow angle, so real ones are painted long.
      const wide = __M.min(cap * 1.4, f.w * 0.86 / m.w);
      // Reading direction = up x toward-the-viewer, along the board either way.
      const cx = u[1] * n[2] - u[2] * n[1], cy = u[2] * n[0] - u[0] * n[2], cz = u[0] * n[1] - u[1] * n[0];
      const d = cx * f.t[0] + cy * f.t[1] + cz * f.t[2] < 0 ? -wide : wide;
      queue.push({ name, m, k: f.k, side: f.side, cap, n, o: f.c.map((v, a) => v + n[a] * PROUD), x: f.t.map((v) => v * d), y: u.map((v) => v * cap),
        ink: inkOn(f.bg, f.dim, night) });
      return true;
    }
    /** Place the queued marks a driver can see; call once every prop stands. `boxes`: the build's solid
     *  box records (TrackGeom.lightBox), `count` numbers. A mark stays when, from the cockpit or the
     *  chase camera on the road around it, five of six points over the name are clear
     *  and no slab lies across a corner of it. A generator, for Tracks.buildSteps: the marks
     *  are placed in the last step. */
    function* flushMarks(boxes, count) {
      const cell = (x, z) => __M.floor(x / NEAR) * 65536 + __M.floor(z / NEAR);
      const near = new Map();
      for (const q of queue) for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) near.set(cell(q.o[0] + i * NEAR, q.o[2] + j * NEAR), []);
      for (let b = 0; b < count; b += BOX) {
        if (b % (BOX * 8192) === 0) yield;
        const list = near.get(cell(boxes[b], boxes[b + 2]));
        if (list && (boxes[b + 9] || boxes[b + 10] || boxes[b + 11])) list.push(b);   // a zero last row is a lone triangle
      }
      const hop = __M.max(1, __M.round(6 / ds));
      const seen = (q) => {
        const solid = [], p = [0, 0, 0], d = [0, 0, 0];
        for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) solid.push(...near.get(cell(q.o[0] + i * NEAR, q.o[2] + j * NEAR)));
        for (const a of [-0.5, 0.5]) for (const c of [-0.5, 0.5]) {
          for (let i = 0; i < 3; i++) { p[i] = q.o[i] - q.n[i] * 0.02 + q.x[i] * q.m.w * a + q.y[i] * c; d[i] = q.n[i] * 0.04; }
          if (solid.some((b) => crosses(boxes, b, p, d))) return false;
        }
        for (const h of [1, 2.6]) for (const s of [0, -1, 1, -3, 3, -6, 6]) {
          const k = (((q.k + s * hop) % track.n) + track.n) % track.n, e = [track.px[k], track.py[k] + h, track.pz[k]];
          let lost = 0;
          for (const a of [0, -0.35, 0.35]) for (const c of [-0.3, 0.3]) {
            if (lost > 1) break;
            for (let i = 0; i < 3; i++) { p[i] = q.o[i] + q.x[i] * q.m.w * a + q.y[i] * c; d[i] = e[i] - p[i]; }
            if (d[0] * q.n[0] + d[1] * q.n[1] + d[2] * q.n[2] <= 0) { lost++; continue; }
            const h = solid.findIndex((b) => crosses(boxes, b, p, d));
            if (h < 0) continue;
            lost++;
            if (h) solid.unshift(solid.splice(h, 1)[0]);   // what hid one point most likely hides the next
          }
          if (lost < 2) return true;
        }
        return false;
      };
      // The phone build spaces the names out, the biggest boards first, lap order between equals.
      const lap = track.n * ds, kept = [];
      const close = (o, q) => { const m = __M.abs(o.k - q.k) * ds; return o.side === q.side && __M.min(m, lap - m) < LITE_M; };
      const size = (q) => __M.round(10 * q.cap);
      const order = lite ? queue.slice().sort((a, b) => size(b) - size(a) || a.k - b.k) : queue;
      let tests = 0;
      yield;
      for (const q of order) {
        if (lite && kept.some((o) => close(o, q))) continue;
        if (seen(q)) kept.push(q);
        if (++tests % STEP === 0) yield;
      }
      // A sponsor crowded off the lap takes its best board back from the marks beside it.
      for (const name of lite ? names : []) {
        if (kept.some((o) => o.name === name)) continue;
        for (const q of order) {
          if (q.name !== name) continue;
          if (++tests % STEP === 0) yield;
          if (!seen(q)) continue;
          kept.splice(0, kept.length, ...kept.filter((o) => !close(o, q)), q);
          break;
        }
      }
      for (const q of kept) {
        graph.meshModel("ad|" + q.name, q.m, 0);
        graph.meshPlace("ad|" + q.name, q.o[0], q.o[1], q.o[2], 0, 1, q.ink, [q.x, q.y, q.n]);
      }
      queue.length = 0;
      yield;
    }
    return { adMark, flushMarks };
  }

  return { NAMES, PROUD, LITE_M, wordmark, inkOn, sponsorsOf, create };
})();
Object.freeze(SceneryAds);
