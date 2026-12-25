/* Apex 26 — SceneryFestive: strings of coloured bulbs hung on what a circuit already built (#15115).
   One generic pass, called once by build-props.js after the pit complex: it walks the span registry
   (fences, stand fronts), the gantry records and the floodlight masts, and hangs ONE instanced
   string model (a 3 m wire with five bulbs) through ctx.instance. Cosmetic only: no lamp record, no
   barrier, no light occluder, nothing over the road or the pit lane. The glow is the props draw's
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

  // The pass. env: { ctx, night, mobile, detail }. Records what it hung on track.festive.
  function hang(env) {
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
    // One string instance: `o` the wire's middle, `r/u/t` its frame (bulbs hang along -u), `len` its length.
    const put = (src, o, r, u, t, len, meta) => {
      if (segs >= maxSegs) return false;
      const sz = len / SEG, at = [];
      for (let i = 0; i < BULBS; i++) {
        const z = ((i + 0.5) * (SEG / BULBS) - SEG / 2) * sz;
        const x = o[0] + u[0] * DROP + t[0] * z, w = o[2] + u[2] * DROP + t[2] * z;
        if (ctx.onTrack(x, w, 0.5, 0.5) || inLane(meta.k, x, w)) return false;     // the road and the pit lane stay clear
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
    const out = ctx.out, geomOnly = out._geomOnly;
    out._geomOnly = true;              // no light-occluder record: a bulb shades nothing
    try {
      // 1. The start gantry and footbridges: up each leg that stands (track.posts is what was built).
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
      // 2. Fences and stand fronts, the ones nearest the start line first.
      const STANDS = { bleacher: 1, scaffoldStand: 1, terrace: 1, tieredBowl: 1 };
      const cands = [], seen = new Set();
      track.props.spans.forEach((sp, i) => {
        const fence = sp.kind === "fence" && sp.h >= 1.5, stand = STANDS[sp.kind] === 1;
        if (!fence && !stand) return;
        ctx.along(sp.s0, sp.s1, SEG, (k, spacing) => {
          const id = k + "|" + sp.side;
          if (seen.has(id)) return;
          seen.add(id);
          cands.push({ i, k, side: sp.side, gap: sp.gap, y: fence ? sp.h + 0.02 : 1.7, len: spacing || SEG, order: cands.length });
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
      }
      // 3. Floodlight masts, wound from head height down, with whatever the budget has left.
      for (const { l } of masts) {
        if (segs >= maxSegs) break;
        const p = ctx.anchor(l.k, l.side, l.dist);
        wind("m" + l.k + "|" + l.side, p, 2.0, l.y - p.c[1] - 1.2, 0.42, { kind: "festive", k: l.k, side: l.side });
      }
    } finally { out._geomOnly = geomOnly; }
    track.festive = { night: !!env.night, strings: sources.size, segs, bulbs: segs * BULBS, budget: total, cap: CAP, pos: new Float32Array(pos) };
    Log.info("track", `festive ${track.def.id}: ${sources.size} strings, ${segs * BULBS} bulbs (budget ${total})`);
    return track.festive;
  }

  return Object.freeze({ CAP, MODES, force, mode, resolve, wanted, inSeason, budget, hang });
})();
