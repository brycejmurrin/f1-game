/* Apex 26 — REAL REPLAY (RealReplay.create(G)) Recreates a real Grand Prix from OpenF1's car positions: every car posed each frame where it really was (x/y traces fitted onto the circuit), so the field can be WATCHED from any lap or as a HIGHLIGHTS reel (every pass, stop, retirement and flag cut together, team radio at the moment it was sent), with the camera on any car. The director in js/race/real-race.js starts and stops it. */
const RealReplay = (function () {
  "use strict";

  const clamp = M4.clamp;   // js/core/mat4.js — bound at eval (HARD_EDGES pair in tools/manifest.cjs)

  // ── The reel and the clock ───────────────────────────────────────────────
  const SPEEDS = [0.25, 0.5, 1, 2, 4, 8];   // replay speeds the +/- keys step through
  const LEAD_S = 8;       // a highlight starts this many real seconds before its moment
  const HOLD_S = 5;       // and holds this long after it
  const RADIO_LINK_S = 15;   // the transport's link to a team radio clip's source stays up this long after the message
  const CAPTION_S = 3;    // a caption stays this long; an event further back than this on a seek is not re-announced
  const SPOKEN_RATE_MAX = 2;   // replay RATE (1x, 2x...), not m/s: above it the commentator cannot keep up, captions do
  const ENDED_S = 3;      // a trace with no sample this long is a stopped car
  const PARK_STEP_M = 5;   // the search along the lap for a place to park a stopped car: a car length
  const FINISH_S = 6;     // the results come this long after the winner's last sample
  // 1:21.163, 0:45.100, "—"; +t keeps "58.4" → 0:58.400 (pin: replay-fmtlap-pin.test.mjs)
  const fmtLap = (t) => Dom.fmtLap(+t, "—", 3, true);
  const REEL_KINDS = { pass: 1, out: 1, sc: 1, ending: 1, green: 1, fastest: 1, pit: 1 };
  const REEL_PIT_TOP = 8;   // a stop makes the reel only for the top classified drivers
  const KEY_SKIP = "KeyN", KEY_CONTROLS = Object.freeze({ Equal: "faster", Minus: "slower", Period: "ahead", Comma: "behind", Space: "play" });

  // The same controls on a standard gamepad: A, the D-pad and LB / RB (js/input/input.js replayPadPoll sends the button).
  const PAD_CONTROLS = Object.freeze({ ok: "play", 12: "faster", 13: "slower", 14: "prev", 15: "next", 4: "behind", 5: "ahead" });

  // ── Frame fit (pure): OpenF1's x/y onto the circuit's centreline ─────────
  // The feed's frame is track-local metres with an unknown origin, rotation and
  // handedness, so a rigid transform (rotation, translation, optional mirror —
  // never a scale: the game circuit is built from the same real geometry) is
  // fitted by ICP against the centreline from sixteen starts, keeping the one
  // that runs the lap FORWARD with the least residual.
  const ICP_ITERS = 25;
  function fitFrame(track, pts) {
    const n = track.n, total = track.total;
    const stepC = Math.max(1, Math.ceil(n / 800)), stepP = Math.max(1, Math.ceil(pts.length / 300));
    const C = [];
    for (let i = 0; i < n; i += stepC) C.push([track.px[i], track.pz[i], i * total / n]);
    const S = [];
    for (let i = 0; i < pts.length; i += stepP) S.push([pts[i][0], pts[i][1]]);
    if (S.length < 8 || C.length < 8) return null;
    const centroid = (P) => { let x = 0, y = 0; for (const p of P) { x += p[0]; y += p[1]; } return [x / P.length, y / P.length]; };
    // Build once for all sixteen starts and their ICP iterations. Keep the
    // original indices: equal-distance matches must still choose the first
    // centreline point, as the exhaustive scan did (including lap direction).
    function index(ids, axis) {
      if (!ids.length) return null;
      ids.sort((a, b) => C[a][axis] - C[b][axis] || a - b);
      const mid = ids.length >> 1;
      return { i: ids[mid], axis, left: index(ids.slice(0, mid), 1 - axis), right: index(ids.slice(mid + 1), 1 - axis) };
    }
    const root = index(C.map((_, i) => i), 0);
    let nearest = 0, nearestD2 = Infinity;
    function visit(node, x, y) {
      if (!node) return;
      const p = C[node.i], dx = p[0] - x, dy = p[1] - y, d = dx * dx + dy * dy;
      if (d < nearestD2 || (d === nearestD2 && node.i < nearest)) { nearestD2 = d; nearest = node.i; }
      const delta = node.axis ? y - p[1] : x - p[0];
      const first = delta <= 0 ? node.left : node.right, other = delta <= 0 ? node.right : node.left;
      visit(first, x, y);
      // Equality can contain an earlier index; non-finite queries also retain
      // the scan's fallback rather than pruning an unordered distance.
      if (!(delta * delta > nearestD2)) visit(other, x, y);
    }
    const near = (x, y) => { nearest = 0; nearestD2 = Infinity; visit(root, x, y); return nearest; };
    const cs = centroid(S), ct = centroid(C);
    const mapper = (refl, th, tx, ty) => {
      const cos = Math.cos(th), sin = Math.sin(th);
      return (p) => { const x = p[0], y = refl * p[1]; return [cos * x - sin * y + tx, sin * x + cos * y + ty]; };
    };
    let best = null;
    for (const refl of [1, -1]) for (let k = 0; k < 8; k++) {
      let th = k * Math.PI / 4;
      let cos = Math.cos(th), sin = Math.sin(th);
      const cs2 = [cs[0], refl * cs[1]];
      let tx = ct[0] - (cos * cs2[0] - sin * cs2[1]), ty = ct[1] - (sin * cs2[0] + cos * cs2[1]);
      let map = mapper(refl, th, tx, ty), rms = Infinity;
      for (let it = 0; it < ICP_ITERS; it++) {
        // Pair every source point with its nearest centreline point, then the closed-form rigid fit (Kabsch, 2-D).
        const T = S.map((p) => { const q = map(p); return C[near(q[0], q[1])]; });
        const ctp = centroid(T);
        let a11 = 0, a12 = 0, a21 = 0, a22 = 0;
        for (let i = 0; i < S.length; i++) {
          const ax = S[i][0] - cs[0], ay = refl * S[i][1] - refl * cs[1], cx = T[i][0] - ctp[0], cy = T[i][1] - ctp[1];
          a11 += cx * ax; a12 += cx * ay; a21 += cy * ax; a22 += cy * ay;
        }
        th = Math.atan2(a21 - a12, a11 + a22); cos = Math.cos(th); sin = Math.sin(th);
        tx = ctp[0] - (cos * cs2[0] - sin * cs2[1]); ty = ctp[1] - (sin * cs2[0] + cos * cs2[1]);
        map = mapper(refl, th, tx, ty);
        let err = 0;
        for (let i = 0; i < S.length; i++) { const q = map(S[i]); err += (q[0] - T[i][0]) ** 2 + (q[1] - T[i][1]) ** 2; }
        const r = Math.sqrt(err / S.length);
        if (Math.abs(r - rms) < 1e-3) { rms = r; break; }
        rms = r;
      }
      // Direction: the mapped trace must run the lap forward (a mirrored fit can lie on the ring the wrong way round).
      let fwd = 0, back = 0, sPrev = null;
      for (const p of S) { const q = map(p); const s = C[near(q[0], q[1])][2]; if (sPrev != null) { let d = s - sPrev; if (d > total / 2) d -= total; else if (d < -total / 2) d += total; if (d > 0.5) fwd++; else if (d < -0.5) back++; } sPrev = s; }
      if (back > fwd) continue;
      if (!best || rms < best.rms) best = { refl, th, tx, ty, rms, n: S.length };
    }
    return best;
  }
  // ── Traces (pure with Tracks): a feed trace → progress along the circuit ──
  /** raw: Float32Array [t, x, y, …] (t seconds from lights out; x, y feed metres).
   *  Returns {t, prog, x, n, end}: prog is the unwrapped arc length so a lap is
   *  prog/total, x the lateral offset (+right). A car behind the line on the
   *  grid starts at a negative prog (lap 0, as gridUp lays it). lapStart (optional,
   *  the driver's recorded lap start times) anchors a trace that begins mid-race. */
  function trackTrace(track, fit, raw, lapStart) {
    const n = raw.length / 3 | 0, total = track.total;
    const t = new Float32Array(n), prog = new Float32Array(n), x = new Float32Array(n);
    const cos = Math.cos(fit.th), sin = Math.sin(fit.th);
    let hint = null, p = 0, speed = 0;
    const radius = 16 * total / track.n;
    const arcDelta = (s) => { const d = s - hint; return d - total * Math.round(d / total); };
    for (let i = 0; i < n; i++) {
      const xx = raw[i * 3 + 1], yy = fit.refl * raw[i * 3 + 2];
      const wx = cos * xx - sin * yy + fit.tx, wz = sin * xx + cos * yy + fit.ty;
      let pr = Tracks.project(track, wx, wz, hint);
      const dt = i ? raw[i * 3] - raw[(i - 1) * 3] : 0;
      // A hint searches only ±16 nodes. Validate its edge/residual and search
      // overlapping windows over the distance the car could have travelled.
      // Keep the search tied to the previous arc: a global nearest query can
      // switch decks at Suzuka's crossing. Near geometric ties favour motion
      // predicted from the last accepted interval, including across the seam.
      if (i && dt > 0 && radius > 0 && (pr.dist > 8 || Math.abs(arcDelta(pr.s)) >= radius * 0.85 || speed * dt > radius)) {
        const expected = speed * dt;
        const score = (q) => q.dist * q.dist + Math.pow((arcDelta(q.s) - expected) * 0.02, 2);
        const predicted = Tracks.project(track, wx, wz, hint + expected);
        if (score(predicted) < score(pr)) pr = predicted;
        let best = score(pr);
        const ahead = Math.min(total / 2 - radius, dt * 120 + radius);
        for (let offset = -Math.min(30, dt * 10); offset <= ahead; offset += radius * 1.5) {
          const candidate = Tracks.project(track, wx, wz, hint + offset);
          const value = score(candidate);
          if (value < best) { best = value; pr = candidate; }
        }
        const refined = Tracks.project(track, wx, wz, pr.s);
        if (score(refined) < best) pr = refined;
      }
      if (i === 0) p = pr.s > total / 2 ? pr.s - total : pr.s;
      else { const d = arcDelta(pr.s); p += d; if (dt > 0) speed = clamp(d / dt, 0, 120); }
      hint = pr.s;
      t[i] = raw[i * 3]; prog[i] = p; x[i] = pr.lat;
    }
    // Anchor at lights out: the trace begins in the garage or on the formation
    // lap, so the unwrapped arc there is a lap or more; at t = 0 a car on the
    // grid (just behind the line) reads lap 0, one already past it (a pit-lane
    // start) reads lap 1 — the same convention gridUp lays the field in.
    if (n) {
      let i0 = 0;
      while (i0 < n - 1 && t[i0] < 0) i0++;
      const m = ((prog[i0] % total) + total) % total;
      // A trace that joins mid-race: the arc alone cannot count laps, so take
      // the lap from the recorded timing and the place in it from the arc —
      // the wrap nearest where the lap's elapsed time puts the car.
      let L = -1;
      if (Array.isArray(lapStart)) for (let k = 1; k < lapStart.length; k++) if (lapStart[k] != null && lapStart[k] <= t[i0]) L = k;
      let want = m > total / 2 ? m - total : m;
      if (L >= 1) {
        const next = lapStart[L + 1], prev = lapStart[L - 1];
        const dur = next != null && next > lapStart[L] ? next - lapStart[L] : prev != null && lapStart[L] > prev ? lapStart[L] - prev : 0;
        const guess = L * total + (dur > 0 ? clamp((t[i0] - lapStart[L]) / dur, 0, 1) * total : 0);
        want = m + total * Math.round((guess - m) / total);
      }
      const shift = prog[i0] - want;
      if (shift) for (let i = 0; i < n; i++) prog[i] -= shift;
    }
    return { t, prog, x, n, end: n ? t[n - 1] : 0 };
  }
  /** A trace already in the track frame ({t, prog, x} arrays): the test and probe form. */
  function fromTrack(o) {
    const t = Float32Array.from(o.t), prog = Float32Array.from(o.prog), x = Float32Array.from(o.x || new Array(t.length).fill(0));
    return { t, prog, x, n: t.length, end: t.length ? t[t.length - 1] : 0 };
  }
  /** The car at time tt: out.prog, out.x, out.speed (m/s), out.before (not yet in the data), out.ended (its data ran out). */
  function sampleAt(tr, tt, out, cursor) {
    out = out || {};
    const n = tr.n;
    out.before = false; out.ended = false; out.speed = 0; out.speedKnown = false; out.gap = false;
    if (!n) { out.ended = true; out.prog = 0; out.x = 0; return out; }
    if (tt <= tr.t[0]) { out.before = tt < tr.t[0]; out.prog = tr.prog[0]; out.x = tr.x[0]; return out; }
    if (tt >= tr.end) { out.ended = tt > tr.end + ENDED_S; out.prog = tr.prog[n - 1]; out.x = tr.x[n - 1]; return out; }
    // Playback usually remains between the same two recorded positions for several frames.
    let lo = cursor ? cursor.sampleIndex : 0, hi = lo + 1;
    if (!(tr.t[lo] <= tt && tt < tr.t[hi])) {
      lo = 0; hi = n - 1;
      while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (tr.t[mid] <= tt) lo = mid; else hi = mid; }
      if (cursor) cursor.sampleIndex = lo;
    }
    const dt = tr.t[hi] - tr.t[lo] || 1e-3, a = (tt - tr.t[lo]) / dt;
    out.prog = tr.prog[lo] + (tr.prog[hi] - tr.prog[lo]) * a;
    out.x = tr.x[lo] + (tr.x[hi] - tr.x[lo]) * a;
    out.speed = Math.max(0, (tr.prog[hi] - tr.prog[lo]) / dt);
    // A gap in the data (a garage stop, a red flag) is a parked car, not a teleport.
    if (dt > ENDED_S * 3) { out.speed = 0; out.prog = tr.prog[lo]; out.x = tr.x[lo]; out.gap = true; }
    else out.speedKnown = true;
    return out;
  }

  // ── Lateral fit (pure with Tracks): the real road's width onto the game's (#12754) ──
  // A trace's lateral offset is measured from the GAME centreline, but the real road is wider in
  // places and the frame fit leaves metres of residual (Baku 2024: rms 4.7 m), so the raw offset
  // put a sixth of Baku's field inside the barriers. Per WIDTH_BIN_M of arc, the field's own
  // spread (the WIDTH_TRIM..1-WIDTH_TRIM quantiles of every racing sample) is squeezed into, or
  // moved inside, the band the game lets a car centre use: the road less EDGE_IN, inside the wall
  // limits less WALL_IN.
  const WIDTH_BIN_M = 25, WIDTH_TRIM = 0.03, WIDTH_MIN_N = 24, WIDTH_GAP_M = 2;
  const EDGE_IN = 0.3, WALL_IN = 0.15;
  const PIT_BEYOND_M = 3;   // a sample this far past both the field's spread and the band, beside a pit lane, is in the lane
  /** {total, nb, lo, hi}: the field's lateral spread per arc bin, from every trace sample after lights out; null when no bin has enough. */
  function widthMap(total, traces) {
    const nb = Math.max(1, Math.ceil(total / WIDTH_BIN_M));
    const bins = Array.from({ length: nb }, () => []);
    for (const tr of traces) for (let i = 0; i < tr.n; i++) {
      if (tr.t[i] < 0 || !Number.isFinite(tr.x[i])) continue;
      const s = ((tr.prog[i] % total) + total) % total;
      bins[Math.min(nb - 1, Math.floor(s / total * nb))].push(tr.x[i]);
    }
    const lo = new Float32Array(nb), hi = new Float32Array(nb), ok = new Uint8Array(nb);
    for (let b = 0; b < nb; b++) {
      const all = bins[(b + nb - 1) % nb].concat(bins[b], nb > 2 ? bins[(b + 1) % nb] : []).sort((p, q) => p - q);
      if (all.length < WIDTH_MIN_N) continue;
      // The pit lane and the garages are not the road: keep the run of samples round the median
      // with no empty WIDTH_GAP_M strip across it (a pit wall leaves one), drop the rest.
      let i0 = all.length >> 1, i1 = i0;
      while (i0 > 0 && all[i0] - all[i0 - 1] < WIDTH_GAP_M) i0--;
      while (i1 < all.length - 1 && all[i1 + 1] - all[i1] < WIDTH_GAP_M) i1++;
      const m = i1 - i0 + 1;
      if (m < WIDTH_MIN_N) continue;
      lo[b] = all[i0 + Math.floor(WIDTH_TRIM * (m - 1))]; hi[b] = all[i0 + Math.ceil((1 - WIDTH_TRIM) * (m - 1))]; ok[b] = 1;
    }
    // A bin too thin to read takes the line between the nearest bins that could, round the lap:
    // the spread never steps where the data thins (a step there is a sideways jump on screen).
    const have = [];
    for (let b = 0; b < nb; b++) if (ok[b]) have.push(b);
    if (!have.length) return null;
    for (let k = 0; k < have.length; k++) {
      const a = have[k], z = have[(k + 1) % have.length], gap = ((z - a + nb - 1) % nb) + 1;
      for (let m = 1; m < gap; m++) {
        const b = (a + m) % nb, w = m / gap;
        lo[b] = lo[a] + (lo[z] - lo[a]) * w; hi[b] = hi[a] + (hi[z] - hi[a]) * w;
      }
    }
    return { total, nb, lo, hi };
  }
  /** The field's spread at s, lerped between bin centres into `out` ({lo, hi}); false with no map. */
  function spreadAt(map, s, out) {
    if (!map) return false;
    const nb = map.nb, f = (((s % map.total) + map.total) % map.total) / map.total * nb - 0.5;
    const i = ((Math.floor(f) % nb) + nb) % nb, j = (i + 1) % nb, w = f - Math.floor(f);
    out.lo = map.lo[i] + (map.lo[j] - map.lo[i]) * w; out.hi = map.hi[i] + (map.hi[j] - map.hi[i]) * w;
    return true;
  }
  const _spread = { lo: 0, hi: 0 }, _lim = { r: 0, l: 0, laneMin: 0, side: 0 }, _post = { r: 0, l: 0, minOut: 0, side: 0 }, _lane = {};
  /** A raw lateral offset → the car centre's x on the game road at s (smp: Tracks.sample at s). Fills
   *  `band` ({l, r}: the half-widths a car centre may use there) and returns x inside it, or in the pit lane. */
  function fitLateral(map, track, s, x, smp, band) {
    let r = smp.hw - EDGE_IN, l = smp.hw - EDGE_IN;
    if (track.barR) {   // a built circuit (race tier: ContactGeometry is loaded); a test stub track has none
      ContactGeometry.wallLimits(track, s, 0, _lim, _post);
      r = Math.min(r, _lim.r - WALL_IN); l = Math.min(l, _lim.l - WALL_IN);
    }
    band.l = l; band.r = r; band.pit = false;
    if (spreadAt(map, s, _spread)) {
      const lane = (x > Math.max(_spread.hi, r) + PIT_BEYOND_M || x < Math.min(_spread.lo, -l) - PIT_BEYOND_M) && Tracks.pitLaneAt
        ? Tracks.pitLaneAt(track, s, _lane) : null;
      if (lane && Math.sign(lane.centre) === Math.sign(x)) { band.pit = true; return lane.centre; }
      // A spread wider than the band is squeezed into it; a narrower one is only moved inside it
      // (never stretched: that would turn the data's noise into weaving).
      const k = Math.min(1, (l + r) / Math.max(1e-3, _spread.hi - _spread.lo));
      const lo = _spread.lo * k, hi = _spread.hi * k;
      x = x * k + Math.max(0, -l - lo) + Math.min(0, r - hi);
    }
    return clamp(x, -l, r);
  }

  // ── Bodies apart (pure): the data's noise never puts two cars in one place (#12754) ──
  // Every car is posed from its own recording, so position noise and the lateral fit can lay two
  // bodies over each other. Cars within CAR_L along the road are held CAR_W apart across it (the
  // contact box, js/physics/contact-geometry.js); the gap fades out to SEP_FADE_L so nothing jumps.
  // Each pair keeps the side it held last frame, so two lines that cross in the data never swap
  // through each other. Moves stay inside each car's band.
  // A push lets go at most SEP_RELEASE m per replay second: a partner that braked away (or whose
  // data stopped) must not snap its neighbour sideways (Monza lap 1: 3.8 m in a quarter second).
  const CAR_L = 4.8, CAR_W = 2.05, SEP_FADE_L = 6.5, SEP_ITERS = 12, SEP_RELEASE = 4;
  /** list: [{prog, x, l, r, pit, prev, sep}] (prev: last frame's x, sep: last frame's push; NaN for none);
   *  moves x and writes sep. total: the lap length; dT: replay seconds since the last pose (0: a cut). */
  function separate(list, n, total, dT) {
    for (let i = 0; i < n; i++) list[i].fit = list[i].x;
    for (let it = 0; it < SEP_ITERS; it++) {
      let moved = false;
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
        const a = list[i], b = list[j];
        if (a.pit || b.pit) continue;
        let ds = b.prog - a.prog;
        ds -= total * Math.round(ds / total);   // a lapped car beside its leader shares the road too
        const ads = Math.abs(ds);
        if (ads >= SEP_FADE_L) continue;
        const need = CAR_W * clamp((SEP_FADE_L - ads) / (SEP_FADE_L - CAR_L), 0, 1);
        const dx = b.x - a.x;
        if (Math.abs(dx) >= need) continue;
        const pdx = b.prev - a.prev;
        const dir = Number.isFinite(pdx) && Math.abs(pdx) > 0.05 ? Math.sign(pdx) : dx ? Math.sign(dx) : (ds >= 0 ? 1 : -1);
        const want = need - dx * dir;   // how much further apart, along dir
        let pa = want / 2, pb = want / 2;
        // Each takes its half; a car at its band edge hands the rest to the other.
        const roomA = dir > 0 ? a.x + a.l : a.r - a.x, roomB = dir > 0 ? b.r - b.x : b.x + b.l;
        if (pa > roomA) { pb += pa - Math.max(0, roomA); pa = Math.max(0, roomA); }
        if (pb > roomB) { pa = Math.min(Math.max(0, roomA), pa + pb - Math.max(0, roomB)); pb = Math.max(0, roomB); }
        a.x -= dir * pa; b.x += dir * pb;
        moved = true;
      }
      if (!moved) break;
    }
    const k = SEP_RELEASE * dT;
    for (let i = 0; i < n; i++) {
      const f = list[i];
      let off = f.x - f.fit;
      if (k > 0 && Number.isFinite(f.sep) && Math.abs(off) < Math.abs(f.sep)) off = f.sep + clamp(off - f.sep, -k, k);
      f.x = f.pit ? f.x : clamp(f.fit + off, -f.l, f.r);
      f.sep = f.x - f.fit;
    }
    return list;
  }

  // ── The highlights (pure): every moment of the race, in time order ───────
  /** [{t, lap, kind, text, num, url?}] from a v4 script (real-race-tab.js). */
  function highlightsFor(script) {
    const out = [];
    const byNum = {};
    for (const d of script.drivers || []) byNum[d.num] = d;
    const code = (num) => (byNum[num] ? byNum[num].code : "#" + num);
    const compoundAfter = (d, lap) => { const st = (d.stints || []).find((s) => s.from === lap + 1); return st ? st.c : ""; };
    for (const p of script.passes || []) if (p.t != null) out.push({ t: p.t, lap: p.lap, kind: "pass", num: p.by, over: p.over, pos: p.pos, text: code(p.by) + " PASSES " + code(p.over) + (p.pos ? " FOR P" + p.pos : "") });
    for (const d of script.drivers || []) {
      (d.pits || []).forEach((lap, i) => { const t = d.pitT && d.pitT[i]; if (t != null) { const c = compoundAfter(d, lap); out.push({ t, lap, kind: "pit", num: d.num, pos: d.pos, text: d.code + " PITS" + (c ? " · " + c : "") }); } });
      if (d.dnf && !d.dns && !d.dsq && d.outT != null) out.push({ t: d.outT, lap: (d.lapsDone | 0) + 1, kind: "out", num: d.num, text: d.code + " OUT" + (d.outWhere ? " · " + d.outWhere : "") });
    }
    for (const w of script.cautions || []) {
      const cause = w.cause || (w.level >= 4 ? "RED FLAG" : w.level === 3 ? "SAFETY CAR" : "VIRTUAL SAFETY CAR");
      if (w.tFrom != null) out.push({ t: w.tFrom, lap: w.from, kind: "sc", num: null, level: w.level, text: cause });
      // The warning precedes clearance: keep both moments, so commentary cannot
      // mistake an active safety car's "in this lap" for a green flag.
      if (w.tEnding != null) out.push({ t: w.tEnding, lap: w.to, kind: "ending", num: null, text: cause + " IN THIS LAP" });
      if (w.tTo != null) out.push({ t: w.tTo, lap: w.to, kind: "green", num: null, text: "GREEN FLAG" });
    }
    if (script.fastest && script.fastest.t != null) out.push({ t: script.fastest.t, lap: script.fastest.lap, kind: "fastest", num: script.fastest.num, dur: script.fastest.dur, text: "FASTEST LAP · " + code(script.fastest.num) + " " + fmtLap(script.fastest.dur) });
    for (const r of script.radio || []) if (r.t != null) out.push({ t: r.t, lap: r.lap || 0, kind: "radio", num: r.num, url: r.url, text: "RADIO · " + code(r.num) });
    out.sort((a, b) => a.t - b.t);
    return out;
  }
  /** The reel: the highlights worth a cut, no two closer than the hold. */
  function reelFor(list) {
    const reel = [];
    for (const h of list) {
      if (!REEL_KINDS[h.kind]) continue;
      if (h.kind === "pit" && !(h.pos != null && h.pos <= REEL_PIT_TOP)) continue;
      const last = reel[reel.length - 1];
      if (last && h.t - last.t < HOLD_S && last.kind === h.kind) continue;
      reel.push(h);
    }
    return reel;
  }
  // Sorted highlights keep their original equal-time order. A discontinuity
  // restarts at the caption window; forward ticks only visit newly crossed events.
  function eventCursor(list, T) {
    let lo = 0, hi = list.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (list[mid].t < T - CAPTION_S) lo = mid + 1; else hi = mid; }
    return lo;
  }

  // ── Traces for a whole field ──────────────────────────────────────────────
  /** Build every car's track trace (pure with Tracks and Log): one frame fit on the reference lap, then a projection per sample. */
  function buildTraces(track, script, traces) {
    const out = new Map(), cars = traces.cars || {};
    if (traces.frame === "track") {
      for (const k of Object.keys(cars)) out.set(+k, fromTrack(cars[k]));
      return { fit: null, byNum: out, width: widthMap(track.total, [...out.values()]) };
    }
    let fit = traces.fit || null;
    if (!fit) {
      // Try the best-classified driver's reference lap first. A partial feed may
      // miss that lap even when another driver's recording can fit the frame.
      const candidates = (script.drivers || []).slice().sort((a, b) => (a.pos || 99) - (b.pos || 99));
      for (const ref of candidates) {
        const raw = cars[ref.num];
        if (!raw || raw.length <= 300) continue;
        let from = 60, to = 180;
        if (Array.isArray(ref.lapStart) && Array.isArray(ref.laps) && script.fastest && script.fastest.num === ref.num && ref.lapStart[script.fastest.lap - 1] != null) {
          from = ref.lapStart[script.fastest.lap - 1]; to = from + (ref.laps[script.fastest.lap - 1] || 120);
        } else if (Array.isArray(ref.lapStart) && ref.lapStart[2] != null && ref.lapStart[3] != null) { from = ref.lapStart[2]; to = ref.lapStart[3]; }
        const pts = [];
        for (let i = 0; i < raw.length; i += 3) if (raw[i] >= from && raw[i] <= to) pts.push([raw[i + 1], raw[i + 2]]);
        if (pts.length < 8) continue;
        fit = fitFrame(track, pts);
        if (!fit) continue;
        Log.info("game", "RealReplay.fit ref=" + ref.code + " pts=" + pts.length + " rms=" + fit.rms.toFixed(2) + "m rot=" + (fit.th * 180 / Math.PI).toFixed(1) + " refl=" + fit.refl);
        break;
      }
      if (!fit) return null;
    }
    for (const k of Object.keys(cars)) { const d = (script.drivers || []).find((x) => +x.num === +k); out.set(+k, trackTrace(track, fit, cars[k], d && d.lapStart)); }
    return { fit, byNum: out, width: widthMap(track.total, [...out.values()]) };
  }

  /** The clock at the start of real lap n: the winner's, else the field's first car to start it, else
   *  between the nearest laps the feed does have (OpenF1 can omit a lap row or its date_start); null with none. */
  function lapStartAt(script, n) {
    const drivers = script.drivers || [], lead = drivers.find((d) => d.pos === 1) || drivers[0];
    const own = lead && Array.isArray(lead.lapStart) ? lead.lapStart[n - 1] : null;
    if (own != null) return own;
    const first = (lap) => {
      let t = Infinity;
      for (const d of drivers) { const v = Array.isArray(d.lapStart) ? d.lapStart[lap - 1] : null; if (v != null && v < t) t = v; }
      return t;
    };
    let lo = n, hi = n;
    while (lo > 1 && first(lo) === Infinity) lo--;
    while (hi < (script.laps | 0) && first(hi) === Infinity) hi++;
    const a = first(lo), b = first(hi);
    if (a === Infinity) return b === Infinity ? null : b;
    return b === Infinity || hi === lo ? a : a + (b - a) * (n - lo) / (hi - lo);
  }
  /** Every lap's start (lap n at n - 1) on lapStartAt's clock, so what follows the lap agrees with where WATCH enters it.
   *  Null outside the laps the feed has: lapStartAt holds its last known time there, which would start them all at once. */
  function lapStarts(script) {
    const rows = (script.drivers || []).map((d) => Array.isArray(d.lapStart) ? d.lapStart : []);
    const n = Math.max(0, ...rows.map((r) => r.length)), known = (i) => rows.some((r) => r[i] != null);
    let lo = 0, hi = n - 1;
    while (lo < n && !known(lo)) lo++;
    while (hi > lo && !known(hi)) hi--;
    return lo === n ? [] : Array.from({ length: hi + 1 }, (_, i) => i < lo ? null : lapStartAt(script, i + 1));
  }

  // ── The engine ────────────────────────────────────────────────────────────
  function create(G, deps) {
    const { photoState } = deps;
    let run = null;   // {script, cars: Map car->{num, tr, d}, T, speed, follow, reel, reelIdx, list, fired, fit, finished, onKey}
    let captionGeneration = 0;
    let /** @type {ReturnType<typeof WatchTransport.create> | null} */ transport = null;
    const smp = { p: [0, 0, 0], t: [0, 0, 1], r: [1, 0, 0], hw: 7 };
    const at = {};
    // The replay broadcast: the timing tower and, with camera "auto", the director.
    const bc = typeof ReplayBroadcast !== "undefined" ? ReplayBroadcast.create(G, { follow: (w) => follow(w), setFollow: (c) => setFollow(c), cameraOwner: () => run && run.cameraOwner, cameraSpeed }) : null;
    // What it reads each frame — one object for the run, the lists computed only when asked.
    const bcState = {
      get script() { return run.script; }, get T() { return run.T; }, get speed() { return run.speed; },
      get list() { return run.list; }, get reel() { return onReel(); }, get follow() { return run.follow; },
      get followNum() { const f = run.follow && run.cars.get(run.follow); return f ? f.num : null; },
      nameOf: (car) => run.cars.get(car)?.d?.name,
      kphOf: (car) => run.cars.get(car)?.traceKph,
      get cameraLabel() { return typeof CamModes !== "undefined" ? CamModes.CAM_MODES[G.camMode]?.label : ""; },
      missingFootage: (num) => { const f = entryOfNum(num)?.[1]; return !f?.tr || f.parked; },
      carOf: (num) => entryOfNum(num)?.[0] ?? null,
      canFeature: (num) => onTrack(carOfNum(num)),
      field: runningOrder,
      codeOf: (c) => { const f = run.cars.get(c); return f && f.d ? f.d.code : null; },   // the REAL driver's code (a seat car can wear another)
      colourOf: (num) => { const c = entryOfNum(num)?.[0]; return c?.team && G.cssCol ? G.cssCol(Teams.ink(c.team)) : ""; },
      // A paused follow change refreshes the inset while audio holds c.speed at zero. Keep the sampled battle gaps.
      running: () => runningOrder().map((c) => ({ key: c, prog: c.prog, speed: cameraSpeed(c) })),
    };

    /** start({script, traces, seats: Map car->driver, startLap, follow, rate, reel, camera}) — false when no trace fits. */
    function start(o) {
      stop();   // release the previous replay camera before taking ownership again
      const script = o.script, track = G.track;
      if (!script || !track || !o.traces) return false;
      const built = buildTraces(track, script, o.traces);
      if (!built) { Log.warn("game", "RealReplay.start: the positions do not fit " + script.trackId); return false; }
      const cars = new Map();
      for (const c of G.cars) {
        const d = o.seats.get(c);
        const tr = d ? built.byNum.get(d.num) : null;
        cars.set(c, { num: d ? d.num : null, d, tr: tr && tr.n ? tr : null, posed: false, parked: false, offRoad: false, sampleIndex: 0, cameraSpeed: 0 });
      }
      if (![...cars.values()].some((f) => f.tr)) return false;
      const traces = [...cars.values()].filter((f) => f.tr).map((f) => f.tr);
      const startT = Math.max(-30, Math.min(0, ...traces.map((tr) => tr.t[0])));
      const duration = Math.max(0, ...traces.map((tr) => tr.end));
      // The script can outlast a partial positions download. Only offer moments
      // whose footage exists, before nearby-event suppression chooses the cuts.
      const list = highlightsFor(script).filter((h) => {
        if (h.t < startT || h.t > duration) return false;
        if (h.num == null) return true;
        const tr = built.byNum.get(h.num);
        return !!(tr && tr.n && h.t >= tr.t[0] && h.t <= tr.end);
      });
      // A timing event still belongs in commentary, but a gap in its subject's footage
      // must not take a chapter away from a nearby event we can actually show.
      const playable = list.filter(h => h.num == null || !sampleAt(built.byNum.get(h.num), h.t, at).gap);
      const events = reelFor(playable), reel = o.reel && events.length ? events : null;
      let T = 0;
      if (o.startLap > 1) T = lapStartAt(script, o.startLap) ?? 0;
      if (reel && reel.length) T = reel[0].t - LEAD_S;
      T = clamp(T, startT, duration);
      run = { script, cars, T, speed: o.rate > 0 ? clamp(o.rate, SPEEDS[0], SPEEDS[SPEEDS.length - 1]) : 1, paused: false, follow: null, reel, reelIdx: 0, reelDone: false, deferredHighlight: null, cutItem: null, list, eventCursor: eventCursor(list, T), fit: built.fit, width: built.width, posed: [], finished: false, onKey: null };
      run.startT = startT; run.duration = duration; run.events = events; run.onTimeline = o.onTimeline;
      run.savedCamera = G.camMode;
      run.cameraOwner = {};
      const modes = typeof CamModes !== "undefined" ? CamModes.CAM_MODES : [];
      const auto = o.camera === "auto";   // the TV director cuts the shots (Broadcast)
      const camera = modes.findIndex((m) => m.id === (auto ? Broadcast.SHOTS[0] : o.camera));
      if (G.setCamMode) G.setCamMode(camera >= 0 ? camera : G.camMode, { persist: false, owner: run.cameraOwner, priority: 10 });
      // Pose before snapping: a mid-race start must frame the new position, not the grid.
      pose(true);
      if (run.onTimeline) run.onTimeline(run.T);
      // Every car is a puppet — the seat too: the camera and HUD follow it, nobody drives it.
      const running = runningOrder();
      const follow = running.find(c => cars.get(c).d.code === o.follow) || running[0]
        || [...cars].find(([, f]) => f.tr)?.[0];
      setFollow(follow);
      if (bc) { bc.start({ auto, tower: o.tower !== false }); bc.refresh(bcState); }
      if (reel && reel.length) cutTo(reel[0]);
      // THE COMMENTARY (js/race/race-radio.js): the replay's highlights are the
      // news, told with the REAL drivers' names. Real team radio is caption-only
      // (docs/DECISIONS.md D-032): nothing of the broadcast audio is fetched or played.
      if (G.raceRadio && G.raceRadio.setWatching) G.raceRadio.setWatching({
        nameOf: (c) => { const f = run && run.cars.get(c); return f && f.d ? (RealRacePace.surnameOf(f.d) || f.d.code || "").toUpperCase() || null : null; },
        paused: () => !!(run && run.paused),
      });
      run.onKey = (e) => onKey(e);
      try { window.addEventListener("keydown", run.onKey, true); Input.setReplayPad(onPad); } catch (e) { /* no window: a VM */ }
      pose();
      if (transport) transport.start();
      Log.info("game", "RealReplay.start T=" + T.toFixed(1) + " cars=" + [...cars.values()].filter((f) => f.tr).length + " reel=" + (reel ? reel.length : 0) + " follow=" + (follow ? follow.code : "-"));
      return true;
    }

    function stop() {
      if (!run) return;
      captionGeneration++;
      if (transport) transport.stop();
      try { if (run.onKey) window.removeEventListener("keydown", run.onKey, true); Input.setReplayPad(null); } catch (e) { /* no window */ }
      if (bc) bc.stop();
      if (G.raceRadio && G.raceRadio.setWatching) G.raceRadio.setWatching(null);
      if (G.setCamMode && run.savedCamera != null) G.setCamMode(run.savedCamera, { persist: false, owner: run.cameraOwner, release: true });
      run = null;
      Log.info("game", "RealReplay.stop");
    }

    /** HIGHLIGHTS is on air: a reel, not yet scrubbed past its last item (after that it is ordinary WATCH). */
    function onReel() { return !!run.reel && !run.reelDone; }
    function owns(c) { return !!run && run.cars.has(c); }
    // The lens and look-ahead stay at the sampled pace while the audio sees a stopped car.
    function cameraSpeed(c) { return (run && !run.finished ? run.cars.get(c)?.cameraSpeed : undefined) ?? (c?.speed || 0); }

    function onTrack(car) {
      return !!run.cars.get(car)?.cameraReady && !car.retired;
    }
    function runningOrder() { return [...run.cars.keys()].filter(onTrack).sort((a, b) => b.prog - a.prog); }

    function recoverSubject(paint = false) {
      if (!bc?.autoOn() || onTrack(run.follow) || bc.xrPicture()) return false;
      const next = runningOrder()[0];
      if (!next) return false;
      setFollow(next, false);
      bc.onCut("recover");
      if (paint) {
        bc.refresh(bcState);
        if (G.snapGameCam) G.snapGameCam();
      }
      return true;
    }

    // A seek can skip every frame before a retirement. Order the traces at the
    // last instant the subject was running, using the same stable progress order.
    function retirementOrder(subject) {
      const tr = run.cars.get(subject)?.tr;
      if (!tr) return [];
      const t = tr.end + ENDED_S, order = [];
      for (const [car, f] of run.cars) {
        if (!f.tr) continue;
        const point = sampleAt(f.tr, t, at);
        if (!point.ended) order.push({ car, prog: point.prog });
      }
      return order.sort((a, b) => b.prog - a.prog).map((entry) => entry.car);
    }
    // The nearest car still running in direction d from the retired subject's slot in the order at its retirement.
    // Cars that retired since drop out of that order instead of shifting a rank into `running`.
    function retiredNeighbour(subject, d, running) {
      const order = retirementOrder(subject), i = order.indexOf(subject), n = order.length;
      if (i < 0 || !d) return null;
      const step = d > 0 ? 1 : -1;
      for (let k = 1, left = Math.abs(d); k <= n; k++) {
        const car = order[((i + k * step) % n + n) % n];
        if (running.includes(car) && --left === 0) return car;
      }
      return null;
    }

    function setFollow(c, snap = true) {
      if (!run || !c) return;
      run.follow = c;
      if (G.followCar) G.followCar(c);
      if (snap && bc) bc.refresh(bcState);   // paused follow changes must update the tower and remove a self-following inset before the camera
      if (snap && G.snapGameCam) G.snapGameCam();
      if (G.refreshHud) G.refreshHud(true);
    }
    /** follow(+1 / -1): the next car up or down the running order; follow("VER"): by code. */
    function follow(want) {
      if (!run) return null;
      const running = runningOrder();
      if (!running.length) return null;
      let c = null;
      if (typeof want === "string") c = running.find((x) => run.cars.get(x).d && run.cars.get(x).d.code === want) || null;
      else {
        const i = running.indexOf(run.follow), d = want | 0;
        if (i >= 0) c = running[((i + d) % running.length + running.length) % running.length];
        else c = retiredNeighbour(run.follow, d, running) || running[0];
      }
      if (c) setFollow(c);
      return c ? followCode() : null;   // the driver a remapped seat wears, as status().follow reports
    }
    function setSpeed(v) { if (run && v > 0) { run.speed = clamp(v, SPEEDS[0], SPEEDS[SPEEDS.length - 1]); } return run ? run.speed : 0; }
    function stepSpeed(dir) {
      if (!run) return 0;
      let i = SPEEDS.findIndex((s) => s >= run.speed - 1e-6); if (i < 0) i = SPEEDS.length - 1;
      return setSpeed(SPEEDS[clamp(i + dir, 0, SPEEDS.length - 1)]);
    }
    function seek(t) {
      seekTo(t, null);
    }
    function seekTo(t, highlight) {
      if (!run || !Number.isFinite(t)) return;
      // An explicit event jump takes precedence over a scrub queued before it.
      if (highlight) transport?.cancelScrub();
      const T = clamp(t, run.startT, run.duration);
      if (run.reel) {
        // NEXT/PREV names its item: findIndex would land on an earlier one still in its hold, and its skip() rewinds.
        const k = highlight ? run.reel.indexOf(highlight) : -1;
        // Only a scrub holds the shot on air (#7637): a named item (NEXT/PREV, a chapter) always cuts.
        if (highlight) run.cutItem = null;
        const i = k >= 0 ? k : run.reel.findIndex((h) => h.t + HOLD_S >= T);
        run.reelIdx = i < 0 ? Math.max(0, run.reel.length - 1) : i;
        run.reelDone = i < 0;   // scrubbed past the last item: the recording plays on to its end, cut by the TV director
        // A scrub keeps its clock but cuts to the item ahead, so its event is on camera (#2196).
        if (!highlight && i >= 0) highlight = run.reel[i];
      }
      // The main loop draws every frame unless the outer pause menu holds it: paint only then (#7637).
      reposition(T, highlight, !!G.paused);
    }
    // Discontinuities release timeline history. An automatic overlapping clip
    // only changes the picture: its clock and event cursor keep running.
    function reposition(t, highlight, paint = false, continuous = false) {
      run.deferredHighlight = null;
      if (!continuous) {
        captionGeneration++;
        run.T = t; run.eventCursor = eventCursor(run.list, t); run.radio = null;
        pose(true);
        if (G.raceT != null) G.raceT = Math.max(0, run.T);
        if (run.onTimeline) run.onTimeline(run.T);
        if (bc) bc.resetTiming();
      }
      if (highlight) {
        const c = carOfNum(highlight.num);
        if (c && !bc?.viewerOwnsPicture()) {
          const ready = onTrack(c);
          if (ready && (c === run.follow || !bc?.xrPicture())) setFollow(c, false);
          // Wait for usable footage or for XR to release its cockpit subject.
          else if (ready || run.T < highlight.t) run.deferredHighlight = { car: c, highlight };
        }
        // A seek inside the item on air repositions its shot; only a new item, or SHOT_MIN_S, cuts (#7637).
        const sameItem = !continuous && highlight === run.cutItem;
        run.cutItem = highlight;
        if (!recoverSubject() && bc) bc.onCut(highlight.kind, sameItem);
      } else if (!continuous) recoverSubject();
      if (!continuous && G.raceRadio && G.raceRadio.resetTimeline) G.raceRadio.resetTimeline();
      if (bc) bc.refresh(bcState, !continuous);
      if (G.refreshHud) G.refreshHud(true);
      if (G.snapGameCam) G.snapGameCam(paint);
      if (transport) transport.paint();
    }
    function followDeferredHighlight() {
      const pending = run.deferredHighlight;
      if (!pending) return;
      if (bc?.viewerOwnsPicture() || run.T > Math.min(run.duration, pending.highlight.t + HOLD_S)) {
        run.deferredHighlight = null;
      } else if (onTrack(pending.car) && !bc?.xrPicture()) {
        reposition(run.T, pending.highlight, false, true);
      }
    }
    function setPaused(v) {
      if (!run) return false;
      run.paused = !!v;
      if (transport) transport.paint();
      return run.paused;
    }
    function setAuto(v) {
      if (!bc || !run) return false;
      if (v && bc.autoOn()) { recoverSubject(true); return true; }
      const enabled = bc.setAuto(v);
      if (enabled) {
        // Reels and paused playback do not tick the director. Take its shot
        // now through setCamMode so the camera, HUD and audio agree on ownership.
        if (!recoverSubject()) bc.onCut(null);
        bc.refresh(bcState);
        // Playback pause still renders each frame. Only the outer pause menu
        // needs an explicit paint; otherwise let the normal frame draw the cut.
        if (G.snapGameCam) G.snapGameCam(!!G.paused);
      }
      return enabled;
    }
    function setCamera(id) {
      if (id === "tv") return setAuto(true);
      if (!run || !G.setCamMode || typeof CamModes === "undefined") return false;
      const index = CamModes.CAM_MODES.findIndex(camera => camera.id === id);
      if (index < 0) return false;
      G.setCamMode(index, { owner: run.cameraOwner, priority: 10, persist: false });
      if (bc) { bc.setLocked(true); bc.refresh(bcState); }
      if (G.snapGameCam) G.snapGameCam(!!G.paused);
      return true;
    }
    function seekEvent(index) {
      const h = run && Number.isInteger(index) && run.events[index];
      if (!h) return null;
      seekTo(h.t - LEAD_S, h);
      return h.text;
    }
    function eventStep(dir) {
      if (!run) return null;
      const list = run.events;
      const h = dir < 0 ? list.slice().reverse().find((e) => Math.max(run.startT, e.t - LEAD_S) < run.T - 1) : list.find((e) => Math.max(run.startT, e.t - LEAD_S) > run.T + 1);
      if (!h) return null;
      seekTo(h.t - LEAD_S, h);
      return h.text;
    }

    function cutTo(h) {
      reposition(clamp(h.t - LEAD_S, run.startT, run.duration), h);
    }
    function skip() {
      if (!run || !onReel()) return;   // scrubbed past the last item it is ordinary WATCH: nothing to skip to
      transport?.cancelScrub();
      run.reelIdx++;
      if (run.reelIdx < run.reel.length) cutTo(run.reel[run.reelIdx]); else finish();
    }

    function advanceReel() {
      // A large playback step can exhaust several holds. Consume each once;
      // never replay an expired item's lead-in or reset already crossed news.
      do { run.reelIdx++; }
      while (run.reelIdx < run.reel.length && run.T > Math.min(run.duration, run.reel[run.reelIdx].t + HOLD_S));
      if (run.reelIdx >= run.reel.length) { finish(); return; }
      const h = run.reel[run.reelIdx];
      const lead = clamp(h.t - LEAD_S, run.startT, run.duration);
      if (lead > run.T) {
        const cursor = run.eventCursor;
        cutTo(h);
        run.eventCursor = Math.max(cursor, run.eventCursor);
      } else reposition(run.T, h, false, true);
    }

    function onKey(e) {
      if (!run || G.state !== "race" || G.paused || photoState.mode || !e || e.repeat) return;
      // Ctrl/Cmd/Alt chords belong to the browser (Ctrl+Plus/Minus zoom, Ctrl+N, Alt+arrows):
      // the replay keys are the bare keys, and Shift stays theirs (Shift+= is "+").
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target, tag = t && t.tagName;
      // THE TRANSPORT'S BUTTONS, TIMELINE AND DISCLOSURES keep the replay keys: a click
      // leaves focus there, and the keys went dead until something else took
      // focus. Space / Enter stay the focused control's (press it, not pause).
      // Text fields and selects keep every key (typing, type-ahead).
      const ctl = t && typeof t.closest === "function" && t.closest(".watch-transport") &&
        (tag === "BUTTON" || tag === "SUMMARY" || (tag === "INPUT" && t.type === "range"));
      if (ctl ? (e.code === "Space" || e.code === "Enter" || e.code === "NumpadEnter")
          : (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || tag === "BUTTON")) return;
      if (e.code === KEY_SKIP && onReel()) skip();
      else if (!Object.hasOwn(KEY_CONTROLS, e.code)) return;
      else control(KEY_CONTROLS[e.code]);
      e.preventDefault(); e.stopPropagation();
    }
    /** One replay control, from a key or a gamepad: driver, speed or play/pause, and the card that says the new state. */
    function control(id) {
      if (id === "ahead" || id === "behind") { if (follow(id === "ahead" ? -1 : 1) !== null && bc) bc.manual(); }
      else if (id === "faster" || id === "slower") stepSpeed(id === "faster" ? 1 : -1);
      else setPaused(!run.paused);
      if (G.announce) G.announce(followCode() + " · " + run.speed + "×", 1.2, "info");
    }
    /** A gamepad press during the replay (#14759), true when it was one of PAD_CONTROLS and is taken. NEXT in
     *  HIGHLIGHTS skips as the N key does; elsewhere PREV / NEXT step the race events as the bar's buttons do. */
    function onPad(button) {
      if (!run || run.finished || G.state !== "race" || G.paused || photoState.mode || !Object.hasOwn(PAD_CONTROLS, button)) return false;
      const id = PAD_CONTROLS[button];
      if (id === "next" && onReel()) skip();
      else if (id === "next" || id === "prev") eventStep(id === "next" ? 1 : -1);
      else control(id);
      return true;
    }

    // The code the viewer knows the followed car by: a seat car can wear another driver
    // (mapField), so the seat's real driver wins over the roster car's own code.
    function followCode() {
      const f = run.follow && run.cars.get(run.follow);
      return f && f.d && f.d.code ? f.d.code : (run.follow ? run.follow.code : "");
    }

    // A standing puppet for the audio feeds. game.js voices the engine and rivals from c.speed × c.replayRate -> c.rpm, but a
    // retired (parked) car returns from updateCar before it recomputes c.rpm, so a car whose data ended would
    // keep its last revs for the rest of the replay: park it at idle.
    function idle(c) {
      c.speed = 0;
      if (typeof PhysicsConsts !== "undefined" && PhysicsConsts.IDLE_RPM > 0) c.rpm = PhysicsConsts.IDLE_RPM;
    }
    /** Stand car c at its own s, x across the road, with no glide from where it was. */
    function stand(c, x) {
      Tracks.sample(G.track, c.s, smp);
      const rl = Math.hypot(smp.r[0], smp.r[2]) || 1;
      c.x = c.xVis = c.rPrevX = x; c.rPrevS = c.s;
      c.px = c.rPrevPx = smp.p[0] + smp.r[0] / rl * x; c.pz = c.rPrevPz = smp.p[2] + smp.r[2] / rl * x;
      c.head = c.rPrevHead = Math.atan2(smp.t[0], smp.t[2]);
    }
    /** Where car c can park across the road at s: off the surface, inside the barrier, clear of the pit lane's
     *  traffic and of the cars already parked; null with no such place. A car that stopped in the pit lane
     *  (inPit) goes to the boxes; any other goes to the side away from the lane, else to the verge beside it. */
    function parkSpot(c, s, inPit) {
      const track = G.track, body = 2 * ContactGeometry.HALF_WIDE;
      Tracks.sample(track, s, smp);
      const lane = Tracks.pitLaneAt(track, s), laneSide = lane ? Math.sign(lane.centre) : 0;
      const verge = smp.hw + ContactGeometry.HALF_WIDE + 0.1, room = (sd) => Tracks.wallAt(track, s, sd) - 0.6;
      const clear = (x) => {
        if (Math.abs(x) > room(Math.sign(x)) || (lane && Math.abs(x - lane.centre) <= body + 0.05)) return false;
        for (const [o, f] of run.cars) {
          if (o === c || !f.offRoad) continue;
          const ds = o.s - s;
          if (Math.abs(ds - track.total * Math.round(ds / track.total)) < CAR_L && Math.abs(o.x - x) < CAR_W) return false;
        }
        return true;
      };
      if (inPit) return lane && clear(lane.workCentre) ? lane.workCentre : null;
      const first = laneSide ? -laneSide : c.x >= 0 ? 1 : -1;
      for (const side of [first, -first]) {
        const x = side * (side === laneSide ? verge : Math.max(verge, room(side) - 1));
        if (clear(x)) return x;
      }
      return null;
    }
    // A car that is not racing (no positions, or its recording ended) leaves the road, or the field drives through
    // it every lap: beside where it stands, else at the nearest place along the lap with room (a street circuit's
    // barriers can leave none for kilometres: Baku has room at about one place in twelve).
    function parkOffRoad(c, inPit = false) {
      const track = G.track, from = c.s;
      if (!track.barR) { if (c.x != null) stand(c, c.x); return; }   // a test stub track has no walls to park against
      // A circuit with no bays beside its pit lane has no boxes to go to: the verge, then.
      for (const boxes of inPit ? [true, false] : [false]) for (let k = 0, n = Math.ceil(track.total / PARK_STEP_M); k < n; k++) {
        const off = (k & 1 ? 1 : -1) * ((k + 1) >> 1) * PARK_STEP_M;
        const s = (((from + off) % track.total) + track.total) % track.total, x = parkSpot(c, s, boxes);
        if (x == null) continue;
        c.s = s; stand(c, x); run.cars.get(c).offRoad = true;
        return;
      }
      stand(c, c.x);
    }
    /** Pose every car at the clock. */
    function pose(discontinuous) {
      const track = G.track, total = track.total, posed = run.posed;
      let n = 0, followMoved = false;
      for (const [c, f] of run.cars) {
        if (!f.tr) { if (!f.parked) { f.parked = true; CarFields.retire(c, f.d && f.d.dns ? "dns" : f.d && f.d.dnf ? "dnf" : null); idle(c); parkOffRoad(c); } continue; }
        sampleAt(f.tr, run.T, at, f);
        f.cameraSpeed = Number.isFinite(at.speed) ? at.speed : 0;
        f.traceKph = at.speedKnown ? at.speed * 3.6 : undefined;
        // A held sample and the first position after a recording hole are not neighbouring poses.
        f.resumed = !discontinuous && f.inGap && !at.gap;
        f.inGap = at.gap;
        f.cameraReady = !at.before && !at.ended && !at.gap;
        if (at.before && !discontinuous) { f.prev = NaN; f.sep = NaN; if (f.posed) { idle(c); } continue; }   // a seek before the trace reposes its first sample
        if (at.ended && !discontinuous && f.parked) continue;
        if (discontinuous || f.resumed || !f.posed) { f.prev = NaN; f.sep = NaN; } else f.prev = f.x;
        f.posed = true; f.parked = f.offRoad = false;
        const lap = Math.floor(at.prog / total) + 1;
        const s = at.prog - (lap - 1) * total;
        Tracks.sample(track, s, smp);
        f.prog = at.prog; f.x = fitLateral(run.width, track, s, at.x, smp, f);   // on the game's road, not the real one (#12754)
        c.lap = lap; c.prog = at.prog; c.s = s;
        // c.speed is the trace's m/s during playback. Only the engine note uses c.speed × c.replayRate
        // (rpmFor caps redline), and transport pause silences it without changing the sampled camera pace.
        c.speed = at.speed; c.replayRate = run.speed;
        c.finished = false;
        const v = at.speed / (G.vTop ? G.vTop() : PaceMath.V_FALLBACK);   // a fraction of the top speed: the tacho reads the real car's pace, whatever PACE the sim runs at
        c.gear = v > 0.7 ? 8 : v > 0.45 ? 6 : v > 0.2 ? 4 : 2;
        c.braking = false;
        if (at.ended) {
          f.parked = true; CarFields.retire(c, f.d && f.d.dnf ? "dnf" : null); idle(c);
          // Off the road while others still run (#14534). One that stopped with the last of them is in nobody's
          // way: it is posed (and kept clear of) with the rest, so the closing shot does not jump.
          if (f.tr.end + ENDED_S < run.duration) { c.x = f.x; parkOffRoad(c, f.pit); if (c === run.follow) followMoved = !discontinuous; continue; }
        } else CarFields.unretire(c);
        f.car = c; posed[n++] = f;
      }
      posed.length = n;
      separate(posed, n, total, discontinuous || run.poseT == null ? 0 : Math.abs(run.T - run.poseT));
      run.poseT = run.T;
      for (let i = 0; i < n; i++) {
        const f = posed[i], c = f.car, x = f.x;
        Tracks.sample(track, c.s, smp);
        c.x = x; c.xVis = x;
        const rl = Math.hypot(smp.r[0], smp.r[2]) || 1;
        c.px = smp.p[0] + smp.r[0] / rl * x; c.pz = smp.p[2] + smp.r[2] / rl * x;
        c.head = Math.atan2(smp.t[0], smp.t[2]);
        if (f.resumed && c === run.follow) followMoved = true;
        if (discontinuous || f.resumed || c.rPrevPx === undefined) { c.rPrevPx = c.px; c.rPrevPz = c.pz; c.rPrevS = c.s; c.rPrevX = c.x; c.rPrevHead = c.head; }
      }
      if (followMoved && G.snapGameCam) G.snapGameCam();   // a cut to where it parked, not a sweep across the circuit
    }

    function fire() {
      const list = run.list;
      while (run.eventCursor < list.length) {
        const h = list[run.eventCursor];
        if (h.t > run.T) break;
        run.eventCursor++;
        if (h.t < run.T - CAPTION_S) continue;   // seeked past: not news any more
        // TEAM RADIO IS CAPTION-ONLY (D-032): the card names the driver and the
        // transport links out to the source; the recording is never fetched or played.
        if (h.kind === "radio") { caption(h.text, "info"); run.radio = h; continue; }
        // SPOKEN when the commentator can keep up (<= 2x): the commentary card
        // carries the words. A caption instead would pre-empt that card and cut
        // the voice mid-word (radio-voice stops a line an unspoken card replaces).
        const rr = G.raceRadio;
        if (rr && rr.replayEvent && rr.commentates && rr.commentates() && run.speed <= SPOKEN_RATE_MAX) {
          if (rr.replayEvent(h, carOfNum(h.num), h.over != null ? carOfNum(h.over) : null)) continue;
        }
        caption("L" + h.lap + " · " + h.text, "race");
      }
    }
    // Accepted cards may wait in the game's announcement queue beyond a seek
    // or reel cut. Keep their lifetime local to this replay timeline.
    function caption(text, kind) {
      const generation = captionGeneration;
      if (G.announce) G.announce(text, CAPTION_S, kind, () => !!run && !run.finished && generation === captionGeneration);
    }
    // Raw broadcast lookups also match vacant and malformed seat numbers.
    function entryOfNum(num) {
      for (const entry of run.cars) if (entry[1].num === num) return entry;
      return null;
    }
    function carOfNum(num) { return num == null ? null : bcState.carOf(num); }
    function finish() {
      if (!run || run.finished) return;
      run.finished = true;
      // A position feed ending says nothing about the sporting result. Restore
      // the published classification, including drivers whose download failed.
      // The real codes and names are already on the cars: real-race.js arm().
      for (const [c, f] of run.cars) {
        const d = f.d;
        c.speed = 0; c.finished = false; c.finishT = null; c.penalty = 0; c.dsq = null;
        if (!d || d.dnf || d.dns) CarFields.retire(c, !d || d.dns ? "dns" : "dnf");
        else CarFields.unretire(c);
        if (!d) continue;
        if (d.dsq) { CarFields.unretire(c); c.dsq = "real race classification"; }
        const done = d.lapsDone > 0 ? d.lapsDone | 0 : (d.laps || []).filter((t) => t > 0).length;
        if (done) c.lap = done + 1;
        if (!c.retired && !d.dsq && d.pos > 0) {
          c.finished = true;
          const last = done - 1, starts = d.lapStart || [], laps = d.laps || [];
          c.finishT = last >= 0 && starts[last] != null && laps[last] > 0 ? starts[last] + laps[last] : null;
        }
      }
      const order = [...run.cars.keys()].sort((a, b) => {
        const da = run.cars.get(a).d, db = run.cars.get(b).d;
        const pa = da && da.pos > 0 ? da.pos : Infinity, pb = db && db.pos > 0 ? db.pos : Infinity;
        return pa - pb || (b.prog || 0) - (a.prog || 0);
      });
      Log.info("game", "RealReplay.finish T=" + run.T.toFixed(1));
      if (G.endRace) G.endRace(order);
    }

    function tick(dt) {
      if (!run || run.finished) return;
      if (G.state !== "race" && G.state !== "count") return;
      if (transport) transport.tick(dt);
      // Paused (Space / the transport): the cars stand, so the engine, rival and SFX feeds must read a standing
      // car too, not the last posed speed; playing again re-poses from the trace.
      // The broadcast director is not ticked either: its wall clock (manual hold, place arrows, PiP hold) stands
      // with the race, so a viewer's picked shot still has its full hold on resume (pin: real-replay-broadcast).
      if (run.paused) { for (const [c, f] of run.cars) if (f.tr && !c.retired) c.speed = 0; return; }
      if (G.state === "race") run.T += dt * run.speed;
      pose();
      if (run.onTimeline) run.onTimeline(run.T);
      if (G.state !== "race") return;
      if (G.raceT != null) G.raceT = Math.max(0, run.T);
      followDeferredHighlight();
      fire();
      recoverSubject(true);
      if (bc) bc.tick(dt, bcState);
      if (onReel()) {
        const h = run.reel[run.reelIdx];
        if (!h || run.T > Math.min(run.duration, h.t + HOLD_S)) advanceReel();
        return;
      }
      // A missing or truncated winner download must not end another driver's
      // usable replay early, or leave a replay running beyond all its positions.
      if (run.T > run.duration + FINISH_S) finish();
    }

    function status() {
      if (!run) return null;
      const followed = run.follow && run.cars.get(run.follow);
      return { T: +run.T.toFixed(2), duration: run.duration, paused: run.paused, speed: run.speed, follow: followed && followed.d ? followed.d.code : null, reel: onReel() ? run.reel.length : 0, reelIdx: run.reelIdx,
               highlights: run.list.length, fit: run.fit ? { rms: +run.fit.rms.toFixed(2), refl: run.fit.refl } : null, finished: run.finished,
               cars: [...run.cars.values()].filter((f) => f.tr).length, broadcast: bc ? bc.status() : null,
               // The last team radio message as text plus its source link (caption-only, D-032).
               radio: run.radio && run.T - run.radio.t <= RADIO_LINK_S ? { text: run.radio.text, lap: run.radio.lap, url: run.radio.url || "" } : null };
    }

    const api = { start, stop, owns, cameraSpeed, tick, follow, setSpeed, stepSpeed, seek, skip, status, setPaused, eventStep, seekEvent, isRunning: () => !!run,
             isPausedAt: (t) => !!run && run.paused && run.T === t,
             describe: () => run ? { name: run.script.name || run.script.circuit || "REAL RACE", startT: run.startT, drivers: [...run.cars.entries()].filter(([, f]) => f.tr && f.d).map(([c, f]) => ({ code: f.d.code, name: f.d.name, get available() { return !!run && onTrack(c); } })), events: run.events, speeds: SPEEDS } : null,
             setLocked: (v) => (bc && run ? bc.setLocked(v) : false),
             // The in-game AUTO camera (js/camera/mode-switch.js): hand the picture to the
             // TV director, ask who has it, or take it (a shot picked by the viewer).
             setAuto, setCamera, autoOn: () => !!(bc && run && bc.autoOn()),
             takePicture: () => { if (bc && run) bc.manual(); } };
    if (typeof WatchTransport !== "undefined") transport = WatchTransport.create(G, api);
    return api;
  }

  return { create, fitFrame, trackTrace, buildTraces, sampleAt, widthMap, fitLateral, separate, highlightsFor, reelFor,
    lapStarts, fmtLap,
    LEAD_S, HOLD_S, ENDED_S };
})();
Object.freeze(RealReplay);
