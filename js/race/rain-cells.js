/* Apex 26 — LOCALIZED RAIN (RainCells): a shower that covers a WINDOW of the lap and drifts along it, instead of
 * F1 24/25's uniform "blanket" rain. Pure maths — no G, no clock of its own: WeatherArc (js/race/weather-arc.js)
 * owns the arc and hands this module its constants and the shared race clock.
 *
 * WHY LOCAL: real circuits dry in one sector while another is still wet.
 * Notes: docs/notes/WEATHER-ROADMAP-2026-10-14.md.
 *
 * THE CELL is { c0, h, v, life, total }: its centre starts at lap fraction c0, it covers ±h of the lap, drifts at
 * v m/s along the arc coordinate (signed) and rains for `life` seconds of the arc, after which every segment dries.
 * It is drawn ONLY from data both peers of a friend race already share — the weather the race starts on, the
 * HOST's MIXED plan {to, dur} (it rides the lobby's wxArc) and the built track's length — so a guest derives the
 * same cell with no lobby change. Solo, `dur` is drawn from the sim seed (WeatherArc.planFor), so the cell is
 * deterministic per seed too. A third of MIXED plans that WET the road go local (LOCAL_ODDS); the rest stay global.
 *
 * THE ROAD per SEGMENT keeps WeatherArc's exact closed-form first-order lag (τ 8 s wetting / the arc's own drying lag,
 * 36 s in a short race): a segment under the cell chases the arc's linear target ramp, one outside it chases the dry base. The cell's edges
 * move linearly, so the instants a segment's centre enters or leaves the window are solved exactly and the lag is
 * integrated piecewise in closed form between them — a pure function of the clock, identical on every peer and at
 * every frame rate. With the cell covering the whole lap (h ≥ 0.5) it is one piece and equals wetAt to rounding.
 */
const RainCells = (function () {
  "use strict";

  const SEGS = 24;           // the lap's wetness grid: ~290 m segments at Spa, ~140 m at Monaco
  const LOCAL_ODDS = 0.35;   // the share of road-wetting MIXED plans that arrive as a local shower

  // 32-bit FNV-1a of the key, then the forecast mixer, → [0, 1). Forecast draws through RainCells.h01 too (the
  // former WxHash.fnv01). Not Hash32.unit: that finaliser differs, and these draws are pinned. No Math.random.
  function h01(str) {
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d) >>> 0; h ^= h >>> 12;
    return (h >>> 0) / 4294967296;
  }

  /** The cell a MIXED plan brings, or null for the global (blanket) behaviour. `wetOf` maps a weather to its
   *  wetness (WeatherArc's own). Only a plan that WETS the road can be local: a drying arc stays global. */
  function forPlan(from, to, dur, total, wetOf) {
    if (!(total > 0) || !(dur > 0) || !(wetOf(to) > wetOf(from))) return null;
    const key = [from, to, dur | 0, Math.round(total)].join("|");
    if (h01(key + "|local") >= LOCAL_ODDS) return null;
    const width = 0.22 + 0.20 * h01(key + "|w");                   // 22–42 % of the lap under the cloud
    const speed = 5 + 8 * h01(key + "|v");                          // 5–13 m/s, a convective cell's drift
    return {
      c0: h01(key + "|c"), h: width / 2,
      v: (h01(key + "|d") < 0.5 ? -1 : 1) * speed,
      life: Math.round(dur + 90 + 240 * h01(key + "|l")),          // rains past the ramp, then passes
      total,
    };
  }

  /** A distance in laps, the short way round. */
  const near = (d) => Math.abs(d - Math.round(d));
  /** How far lap fraction `frac` is from the cell's centre, `t` s into the arc. */
  const dist = (cell, frac, t) => near(frac - (cell.c0 + cell.v * t / cell.total));

  const NONE = { c0: 0, h: 1, v: 0, life: 1e99, total: 1 };   // no cell = global rain: the whole lap, for good
  /** Is lap fraction `frac` under the cell `t` s into the arc? */
  function covered(cell, frac, t) {
    if (t >= cell.life) return false;
    if (cell.h >= 0.5) return true;
    return dist(cell, frac, t) <= cell.h;
  }

  /** Falling rain has a soft fringe and eases away as the cloud dissipates.
   *  Surface water still uses covered()/segWet(): it remains after the cloud. */
  function strength(cell, frac, t) {
    if (!cell) return 1;
    if (t >= cell.life) return 0;
    let edge = 1;
    if (cell.h < 0.5) edge = M4.smoothstep((cell.h - dist(cell, frac, t)) / Math.max(0.001, Math.min(0.02, cell.h * 0.2)));
    return edge * M4.smoothstep((cell.life - t) / Math.max(1, Math.min(10, cell.life * 0.1)));
  }

  /** Insert v into the ascending a[0..n), by index: length = 0 plus Array#sort allocated on every segment (#15031). */
  function insert(a, n, v) {
    let j = n;
    while (j > 0 && a[j - 1] > v) a[j] = a[--j];
    a[j] = v;
    return n + 1;
  }

  /** The instants in (0, min(T, life)) at which `frac` enters or leaves the cell, ascending. The window's
   *  edges move linearly, so q(t) = frac − c0 + h − r·t is covered iff frac(q) < 2h; the flips are where q
   *  crosses an integer or an integer + 2h. _edge: the first b not reached yet (what a later T would add first). */
  const _edge = [0];
  function flips(cell, frac, T, out) {
    let n = 0;
    if (cell.h >= 0.5) return n;
    const r = cell.v / cell.total, end = Math.min(T, cell.life);
    if (!r || !(end > 0)) return n;
    const q0 = frac - cell.c0 + cell.h, q1 = q0 - r * end;
    const lo = Math.min(q0, q1), hi = Math.max(q0, q1);
    let e = hi + 9;
    for (let k = Math.floor(lo) - 1; k <= Math.ceil(hi); k++) {
      for (let j = 0; j < 2; j++) {
        const b = k + j * 2 * cell.h;
        if (b > lo && b < hi) n = insert(out, n, (q0 - b) / r);
        else if (r > 0 ? b <= lo : b >= hi && b < e) e = b;
      }
    }
    _edge[0] = e;
    return n;
  }

  /** Road wetness at lap fraction `frac`, `t` s into an arc. p = { rs (this segment's wetness at the arc's
   *  start), w1 (the destination's wetness), dur, wOut (what an uncovered segment chases), cell, tauW, tauD }.
   *  Under the cell the target is the arc's ramp rs → w1 over dur (then w1); outside it, wOut. Each piece is
   *  the exact solution of dw/dt = (target − w)/τ, wetting at tauW and drying at tauD — WeatherArc.wetAt's rule.
   *  `m` at `o` (grid's memo, optional) receives [ta, w] at the last cut, the next edge, the t solved at and rs. */
  const _cuts = [];
  function segWet(p, frac, t, m, o) {
    let w = p.rs, ta = 0;
    if (!(t > 0)) return w;
    const cuts = _cuts, c = p.cell || NONE;
    let n = flips(c, frac, t, cuts);
    if (p.dur < t) n = insert(cuts, n, p.dur);
    if (c.life < t) n = insert(cuts, n, c.life);
    for (let i = 0; i < n; i++) {
      const tb = cuts[i];
      if (tb > ta) { w = piece(p, frac, w, ta, tb); ta = tb; }
    }
    if (m) m.set([ta, w, _edge[0], t, p.rs], o);
    return t > ta ? piece(p, frac, w, ta, t) : w;
  }
  /** One piece of it: the road at `tb` from `w` at `ta`, with no cut between them. */
  function piece(p, frac, w, ta, tb) {
    const mid = (ta + tb) / 2, cov = covered(p.cell || NONE, frac, mid), s = (p.w1 - p.rs) / p.dur;
    if (cov && mid < p.dur) {
      const tau = s >= 0 ? p.tauW : p.tauD;
      const Ra = p.rs + s * ta, Rb = p.rs + s * tb;
      return Rb - s * tau + (w - Ra + s * tau) * Math.exp(-(tb - ta) / tau);
    }
    const T = cov ? p.w1 : p.wOut, tau = T >= w ? p.tauW : p.tauD;
    return T + (w - T) * Math.exp(-(tb - ta) / tau);
  }

  // WETTING, for the drying line (WeatherArc.grooveOf): a segment under the rain whose target is wetter, until its
  // water is within STEADY_W of that target. A ramp slower than STEADY_RATE (1/s) is a road held steady.
  const STEADY_W = 0.005, STEADY_RATE = 1e-5;
  const _wcuts = [];
  /** ln x for x > 1, by Newton on exp from above: exact over the few seconds of a window (x < 2). Past that it reads
   *  high, which puts the instant before the window, where it is anyway. */
  const lnUp = (x) => { let y = x - 1; for (let i = 0; i < 6; i++) y += x * Math.exp(-y) - 1; return y; };
  /** Seconds of the last `win`, up to `t` s into the arc, in which `frac` was getting wetter. Exact, and continuous
   *  in t. The arc's own start bounds the window. */
  function wettingS(p, frac, t, win) {
    if (!(t > 0) || !((p.w1 - p.rs) / p.dur >= STEADY_RATE)) return 0;
    const cuts = _wcuts, lo = Math.max(0, t - win), c = p.cell || NONE;
    let n = flips(c, frac, t, cuts);
    cuts[n++] = Math.min(t, Math.max(lo, c.life));   // past the shower's life nothing wets
    let sum = 0, ta = lo;
    for (let i = 0; i < n; i++) {
      const tb = cuts[i];   // one before the window is never > ta
      if (tb > ta && covered(c, frac, (ta + tb) / 2)) {
        let end = tb;
        // Past the ramp the gap decays by exp(-t / tauW): solve for the second it reached STEADY_W.
        const gap = tb > p.dur ? p.w1 - segWet(p, frac, tb) : STEADY_W;
        if (gap < STEADY_W) end = gap > 0 ? Math.max(p.dur, tb - p.tauW * lnUp(STEADY_W / gap)) : p.dur;
        if (end > ta) sum += end - ta;
      }
      ta = Math.max(ta, tb);
    }
    return sum;
  }

  /** The centre of segment i as a lap fraction. */
  const segFrac = (i, n) => (i + 0.5) / (n || SEGS);

  /** segWet of every segment at `t` into `out`, bit for bit, cheap while the clock moves forward (#15005 R2-20).
   *  `rs` = per-segment starts, or null for p.rs. `m` = the caller's Float64Array(9 + 5n): the arc it was solved for
   *  (every p but tauW, a constant), then segWet's five per segment. The solve is a fold over the cuts before t, then one piece to t, and the float
   *  tests that admit a cut are monotone in t: while t has not gone back and the same tests admit no further cut, the
   *  fold up to the last cut is the one already done. Otherwise segWet solves it in full. */
  function grid(p, rs, t, out, m) {
    const n = out.length, c = p.cell || NONE, key = [p.w1, p.wOut, p.dur, p.tauD, c.c0, c.h, c.v, c.life, c.total];
    for (let i = 0; i < 9; i++) if (m[i] !== key[i]) { m.fill(1e99, 9); m[i] = key[i]; }   // 1e99: solved at no t yet
    for (let i = 0; i < n; i++) {
      if (rs) p.rs = rs[i];
      const o = 9 + i * 5, frac = segFrac(i, n), ta = m[o], at = m[o + 3];
      out[i] = at <= t && t > ta && m[o + 4] === p.rs && p.dur < t === p.dur < at && c.life < t === c.life < at &&
        !((m[o + 2] - (frac - c.c0 + c.h - c.v / c.total * Math.min(t, c.life))) * c.v > 0)
        ? piece(p, frac, m[o + 1], ta, t) : segWet(p, frac, t, m, o);
    }
  }

  /** Linear read of a segment grid at lap fraction `frac` (between segment centres, wrapping), so grip has no
   *  step at a segment edge. */
  function sample(segs, frac) {
    const n = segs.length;
    let x = (frac - Math.floor(frac)) * n - 0.5;
    const i0 = Math.floor(x), f = x - i0;
    const a = segs[(i0 % n + n) % n], b = segs[((i0 + 1) % n + n) % n];
    return a + (b - a) * f;
  }

  /** Per-sector picture: the mean wetness of each timing sector and whether the cell is over any of it now.
   *  `bounds` = the circuit's two sector splits as lap fractions (def.sectors), else thirds. 1-based sectors. */
  function sectors(segs, cell, t, bounds) {
    const b = bounds && bounds.length === 2 ? bounds : [1 / 3, 2 / 3];
    const out = [0, 1, 2].map((k) => ({ sector: k + 1, wet: 0, raining: false, n: 0 }));
    for (let i = 0; i < segs.length; i++) {
      const fr = segFrac(i, segs.length), k = fr < b[0] ? 0 : fr < b[1] ? 1 : 2, o = out[k];
      o.wet += segs[i]; o.n++;
    }
    // Rain covers a continuous interval. Use the nearest periodic copy of the
    // cell centre to each sector's midpoint, including across start/finish.
    if (cell && t >= 0 && t < cell.life && cell.h > 0) {   // t < 0: the shower has not started
      const centre = cell.c0 + cell.v * t / cell.total;
      const edges = [0, b[0], b[1], 1];
      for (let k = 0; k < out.length; k++) {
        const start = edges[k], end = edges[k + 1];
        out[k].raining = near(centre - (start + end) / 2) < cell.h + (end - start) / 2;
      }
    }
    for (const o of out) { o.wet = o.n ? o.wet / o.n : 0; delete o.n; }
    return out;
  }

  return { SEGS, forPlan, strength, segWet, wettingS, segFrac, grid, sample, sectors, h01 };
})();
Object.freeze(RainCells);
