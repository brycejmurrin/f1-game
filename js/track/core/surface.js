/* Apex 26 — shared terrain ribbon and prop-grounding profile.
   Pure IIFE global; loaded before tracks.js. */
const TrackSurface = (function () {
  "use strict";

  const clamp01 = (v) => M4.clamp(v, 0, 1);
  const lerp = M4.lerp;
  const SHELF_END = 12, SHELF_BLEND = 30;   // metres past the road edge (run-off shelf)

  // BANKING (moved from core/mesh.js, #9330). surface.js loads before
  // core/spline.js, so TrackSpline is read at CALL time, never destructured
  // at eval; every caller runs after the whole eager shell has loaded.
  // Corner apexes: local maxima of |curvature| above thresh. Returns
  // [{k, sign, lo, hi}] — sign is the raw curvature sign: sign>0 = LEFT turn
  // (measured; see the bank-zone note below), so its inside is the -x side and
  // its outside +x. lo/hi = node span where curvature stays above ~half the apex.
  function findCorners(track, thresh) {
    const n = track.n, ds = track.total / n;
    const kv = new Float32Array(n), sg = new Float32Array(n);
    for (let k = 0; k < n; k++) {
      const c = TrackSpline.curvature(track, k * ds);
      kv[k] = Math.abs(c); sg[k] = Math.sign(c) || 1;
    }
    const sm = new Float32Array(n);
    for (let k = 0; k < n; k++) {
      const a = (k - 1 + n) % n, b = (k + 1) % n;
      sm[k] = 0.25 * kv[a] + 0.5 * kv[k] + 0.25 * kv[b];
    }
    const corners = [];
    for (let k = 0; k < n; k++) {
      const a = (k - 1 + n) % n, b = (k + 1) % n;
      if (sm[k] >= thresh && sm[k] >= sm[a] && sm[k] > sm[b]) {
        const half = sm[k] * 0.45;
        let lo = 0, hi = 0;
        while (lo < n / 4 && sm[(k - lo - 1 + n) % n] > half) lo++;
        while (hi < n / 4 && sm[(k + hi + 1) % n] > half) hi++;
        corners.push({ k, sign: sg[k], lo, hi });
      }
    }
    return corners;
  }

  // Curated-turn kerbs (#13751): findCorners(.006) skips gentle turns. Each def.turns apex (racing space) still bare
  // after the corner pass (`laid`) gets the nearest 0.0015 peak within 60 m, spans capped at 40 m. Surface only.
  function turnCorners(track, laid) {
    const turns = track.def && track.def.turns, n = track.n, ds = track.total / n, out = [];
    if (!turns) return out;
    const m = (x) => Math.round(x / ds), cap = Math.max(2, m(40)), w = (k) => ((k % n) + n) % n;
    const gap = (a, b) => Math.min(w(a - b), w(b - a));
    const any = (k0, k1, side) => { for (let k = k0; k <= k1; k++) if (laid(w(k), side)) return true; return false; };
    const low = findCorners(track, 0.0015);
    for (const t of turns) {
      const a = Math.round(TrackSpace.wrap01(t) * n) % n;
      let c = null;
      for (const p of low) if (gap(p.k, a) <= m(60) && (!c || gap(p.k, a) < gap(c.k, a))) c = p;
      const ins = c && (c.sign > 0 ? -1 : 1);
      if (c && !(any(c.k - m(20), c.k + m(20), ins) && any(c.k, c.k + m(80), -ins))) out.push({ k: c.k, sign: c.sign, lo: Math.min(c.lo, cap), hi: Math.max(2, Math.min(c.hi, cap)) });
    }
    return out;
  }

  // Below this the road is straight enough that its curvature SIGN carries no
  // information — the baked LUT ripples through zero on gentle sections, so a
  // sign read off it there is noise, not a direction. rad/m.
  const BANK_STRAIGHT_K = 0.004;
  const BANK_RESEAT_M = 60;
  const BANK_MAX_EDGE_GRADE = 0.05;

  // Author-driven banked corners. A track def can bank its corners three ways:
  //   • `bankZones: [{ turn, angleDeg, widthM }]` — anchor to a curated FIA
  //     turn apex (1-based index into def.turns). Already racing-space, so it
  //     takes NO rotation compensation and survives any future start-line
  //     remap. PREFER THIS: a lap fraction only means anything against the
  //     exact centreline it was measured on.
  //   • `bankZones: [{ frac, angleDeg, widthM }]` — an explicit fraction window
  //     in the pre-rotation authoring space (Madrid's La Monumental), OR
  //   • `banked: true` — WITHOUT bankZones, auto-pick the two highest-curvature
  //     corners and bank them at ~18° (legacy fallback). Beside bankZones it
  //     builds nothing extra — the zones win outright below — and only lights
  //     the picker's BANKED badge (js/ui/select-screen.js), which is how
  //     madrid and zandvoort carry both.
  // Returns null when neither is present; otherwise per-node arrays describing how
  // much the OUTER road edge rises (metres) and which side that outer edge is on.
  // The lift is cosine-ramped to zero over the corner span, exactly like the
  // localized BRIDGES bump on py — so the rest of the lap stays dead flat (no
  // global tilt). buildRoad and buildTerrain both read this so the banked road
  // edge and the terrain that meets it rise together; game.js makes the car,
  // shadow and camera ride the banked surface (height + roll) so nothing floats.
  function bankingProfile(track) {
    const def = track.def;
    const zones = def.bankZones;
    if (!def.banked && !(zones && zones.length)) return null;
    const n = track.n;
    const ds = track.total / n;
    if (!(ds > 0)) return null;   // zero-length loop: 12 / ds below would be an endless window
    const lift = new Float32Array(n);
    const bsign = new Float32Array(n);   // outer side: +1 = right edge, -1 = left

    // Smoothed curvature (~±12 m). Every direction decision below reads THIS,
    // never the raw LUT: raw curvature crosses zero repeatedly on gentle
    // sections, so a per-node sign taken off it would flap node to node.
    const SM = Math.max(1, Math.round(12 / ds));
    const ksm = new Float64Array(n);
    {
      const raw = new Float64Array(n);
      for (let k = 0; k < n; k++) raw[k] = TrackSpline.curvature(track, k * ds);
      for (let k = 0; k < n; k++) {
        let sum = 0;
        for (let j = -SM; j <= SM; j++) sum += raw[(k + j + n) % n];
        ksm[k] = sum / (2 * SM + 1);
      }
    }

    // Fractional increase in crossfall from the centre of the road to the high edge.
    const varying = zones && zones.some(z => Number.isFinite(z.insideAngleDeg)) ? new Float32Array(n) : null;

    function paint(kc, lo, hi, tanA, peak, variation = 0) {
      lo = Math.max(1, lo); hi = Math.max(1, hi);
      const span = lo + hi + 1;
      let dom = 0;
      for (let i = -lo; i <= hi; i++) dom += ksm[(kc + i + n) % n];
      const domSign = dom >= 0 ? 1 : -1;
      const signed = new Float64Array(span);
      for (let i = -lo; i <= hi; i++) {
        const k = (kc + i + n) % n, idx = i + lo;
        // cosine window: 1 at apex, 0 at the span edges
        const t = i <= 0 ? (i + lo) / lo : (hi - i) / hi;
        const w = 0.5 * (1 - Math.cos(Math.PI * Math.max(0, Math.min(1, t))));
        const mag = (peak != null ? peak : 2 * track.hw[k] * tanA) * w;
        // Outer edge is opposite the turn centre. +curv is a LEFT-hand turn
        // (measured: a zero-steer run through a +k corner drifts to POSITIVE
        // lateral, i.e. wide to the right), so its centre is left and its OUTER
        // edge is the right one.
        //
        // Read PER NODE. Taking it once at kc and smearing that one sign over
        // the whole window cambered the wrong way across every zone that spans
        // an inflection (65 of 190 shipped zones did), and on a zone centred on
        // a straight the single sample was pure LUT noise (37 more) — together
        // ~650 m of road that rolled the car toward the OUTSIDE of its turn.
        // Where the road is straight the sign means nothing, so the window's
        // dominant direction fills in: camber is only ever adverse to a turn.
        const kk = ksm[k];
        const dir = Math.abs(kk) >= BANK_STRAIGHT_K ? (kk > 0 ? 1 : -1) : domSign;
        signed[idx] = mag * dir;
      }
      for (let i = -lo; i <= hi; i++) {
        const k = (kc + i + n) % n, v = signed[i + lo], a = Math.abs(v);
        if (a > lift[k]) {
          lift[k] = a;
          bsign[k] = v >= 0 ? 1 : -1;
          if (varying) varying[k] = variation;
        }
      }
    }

    // Camber that reverses — inside a zone that spans an inflection, or between
    // two ADJACENT zones cambering opposite ways, where strongest-wins flips
    // the winner from one node to the next — must cross THROUGH flat rather
    // than snap between ±full lift, or the road edge gains a step no car can
    // track (measured 0.15 m/m at Mugello and 0.12 at Shanghai before this;
    // the code's cap is BANK_MAX_EDGE_GRADE = 0.05 — the 0.08 elsewhere is
    // the elevation-tracks spec's looser TOLERANCE, a different number).
    // Runs once on the assembled profile, so it catches
    // every transition regardless of which zone produced it. Each crossing
    // gets just enough run to hold BANK_MAX_EDGE_GRADE, and the blend may only
    // ever REDUCE a node's lift — it never invents banking anywhere.
    // The run starts from |a-b| (the step between the two samples that change
    // sign — max(|a|,|b|) halved it, #10881). A shoulder that is still climbing
    // leaves a seam against the first unsmoothed node, so the radius grows
    // until that seam holds the cap too.
    function relaxSignSteps() {
      const signed = new Float64Array(n);
      for (let k = 0; k < n; k++) signed[k] = lift[k] * bsign[k];
      const cuts = [];
      for (let k = 0; k < n; k++) {
        const a = signed[k], b = signed[(k + 1) % n];
        if (a === 0 || b === 0) continue;
        if ((a > 0) !== (b > 0)) cuts.push(k);
      }
      if (!cuts.length) return;
      const capDx = BANK_MAX_EDGE_GRADE * ds, limit = n >> 2;
      const radii = cuts.map((c) => Math.max(2, Math.ceil(Math.abs(signed[c] - signed[(c + 1) % n]) / (2 * capDx))));
      // A radius can exceed n on a tiny loop (only the extension search is capped by
      // `limit`), so every index wraps with a true modulo, never `(x + n) % n` (#11011 G346).
      const wrapK = (x) => ((x % n) + n) % n;
      const blend = (buf, c, R) => {
        for (let i = -R; i <= R; i++) {
          const k = wrapK(c + i);
          let sum = 0;
          for (let j = -R; j <= R; j++) sum += signed[wrapK(k + j)];
          const v = sum / (2 * R + 1);
          if (Math.abs(v) < Math.abs(buf[k])) buf[k] = v;
        }
      };
      const score = () => {
        const buf = Float64Array.from(signed);
        for (let ci = 0; ci < cuts.length; ci++) blend(buf, cuts[ci], radii[ci]);
        let worst = 0, at = 0;
        for (let ci = 0; ci < cuts.length; ci++) {
          for (let i = -radii[ci] - 1; i <= radii[ci]; i++) {
            const k = wrapK(cuts[ci] + i), g = Math.abs(buf[(k + 1) % n] - buf[k]);
            if (g > worst) { worst = g; at = k; }
          }
        }
        return { buf, worst, at };
      };
      // A wider window can raise the seam (its average is then the far peak, so
      // only-reduce keeps the step). Search a bounded extra run and keep the
      // radius whose blend is the gentlest, not the widest.
      const room = radii.map((r) => Math.min(limit, r + 24));
      let best = score(), chosen = radii.slice();
      for (let pass = 0; pass < 3 && best.worst > capDx; pass++) {
        for (let ci = 0; ci < cuts.length && best.worst > capDx; ci++) {
          for (let R = chosen[ci] + 1; R <= room[ci]; R++) {
            radii[ci] = R;
            const next = score();
            if (next.worst < best.worst) { best = next; chosen = radii.slice(); }
          }
          radii[ci] = chosen[ci];
        }
      }
      const out = best.buf;
      for (let k = 0; k < n; k++) {
        lift[k] = Math.abs(out[k]);
        if (out[k] !== 0) bsign[k] = out[k] > 0 ? 1 : -1;
      }
    }

    // Explicit authored zones take precedence over the curvature auto-pick.
    if (zones && zones.length) {
      // bankZones fracs were authored in the pre-rotation racing/arc space. The
      // 7a173519 start-line remap rotated racing space and compensated every
      // other frac-keyed dressing table via `def._sceneryShift` (see
      // buildCenterline's bridges/elevations) — but missed this one, so the
      // authored banks landed on whatever the rotation left at the raw frac
      // (Zandvoort's 19° Luyendyk bowl sat on a straight). Apply the same
      // shift, with the `sceneryLapMirror` negation racing-space anchors get in
      // TrackSpace.sceneryFrac: singapore's zones were authored against the
      // forward traversal like the rest of its dressing, and mirrored+shifted
      // 5 of its 6 land within 0.001 of the curated turn apexes (shift alone
      // moves two of them AWAY from their corners).
      const mirror = def.reverse && def.sceneryLapMirror ? -1 : 1;
      const turns = (def.turns && def.turns.length) ? def.turns : null;
      const wrap01 = TrackSpace.wrap01;
      const centre = new Array(zones.length).fill(null);
      const taken = new Set();

      // `turn:` anchors resolve straight off the curated apex table.
      zones.forEach((z, i) => {
        if (!turns || !Number.isFinite(z.turn)) return;
        const ti = ((Math.round(z.turn) - 1) % turns.length + turns.length) % turns.length;
        centre[i] = wrap01(turns[ti]);
        taken.add(ti);
      });

      // Frac anchors get the rotation compensation, then a sanity re-seat.
      // A zone whose compensated centre lands on a STRAIGHT more than
      // BANK_RESEAT_M from any apex has missed its corner outright — the
      // authored fraction no longer matches the centreline it was measured
      // against, and the bank ends up as a bump in the middle of nowhere
      // (Sochi, Watkins Glen, Estoril, Indianapolis and six more shipped that
      // way). Those move to the nearest unclaimed apex, closest pair first so
      // two zones never collapse onto one corner. A zone already ON a corner is
      // left exactly where it was authored: it may deliberately sit at entry
      // rather than apex, and re-seating it can only make it worse. It does
      // CLAIM its nearest apex, though, so a loose zone cannot be re-seated
      // onto a corner it already banks (strongest-wins would merge the two).
      // A LOOSE zone that stays put (≤ BANK_RESEAT_M from an apex) must NOT
      // claim that apex: it is banking the straight, not the corner, and a
      // farther loose zone that should re-seat there would be pushed onto the
      // wrong apex (measured: 50 m approach + far zone → far zone landed on
      // the opposite corner while the intended apex stayed flat).
      const loose = [];
      const apexGap = (tf, f) => { const d = Math.abs(wrap01(tf) - f); return d > 0.5 ? 1 - d : d; };
      zones.forEach((z, i) => {
        if (centre[i] !== null) return;
        // A `turn:` zone with no def.turns to resolve against: skip it (its frac would read 0, the start line).
        if (Number.isFinite(z.turn)) { try { Log.warn("track", "bankZones: " + def.id + " turn " + z.turn + " has no def.turns — skipped"); } catch (_) { /* bare VM */ } return; }
        const f = wrap01((z.frac || 0) * mirror + TrackSpace.sceneryOriginDelta(def));
        centre[i] = f;
        if (!turns) return;
        if (Math.abs(ksm[Math.round(f * n) % n]) < BANK_STRAIGHT_K) { loose.push({ i, f }); return; }
        let best = 0;
        turns.forEach((tf, ti) => { if (apexGap(tf, f) < apexGap(turns[best], f)) best = ti; });
        taken.add(best);
      });
      if (loose.length) {
        const cand = [];
        for (const p of loose) {
          turns.forEach((tf, ti) => cand.push({ i: p.i, ti, d: apexGap(tf, p.f) }));
        }
        cand.sort((a, b) => a.d - b.d);
        const seated = new Set();
        for (const c of cand) {
          if (seated.has(c.i) || taken.has(c.ti)) continue;
          seated.add(c.i);
          // Claim the apex only when we actually move onto it.
          if (c.d * track.total > BANK_RESEAT_M) {
            taken.add(c.ti);
            centre[c.i] = wrap01(turns[c.ti]);
          }
        }
      }

      zones.forEach((z, i) => {
        if (centre[i] === null) return;
        const half =Math.max(1, Math.round((z.widthM || 40) / ds / 2));
        const outer = Math.tan((z.angleDeg ?? 18) * Math.PI / 180);
        const inner = Number.isFinite(z.insideAngleDeg) ? Math.tan(z.insideAngleDeg * Math.PI / 180) : outer;
        const mean = (inner + outer) / 2;
        paint(Math.round(centre[i] * n) % n, half, half, mean, null, mean ? (outer - inner) / (2 * mean) : 0);
      });
      relaxSignSteps();
      return { lift, bsign, varying };
    }

    // Legacy auto-pick: the two highest-curvature corners, banked at 18°.
    const corners = findCorners(track, 0.006);
    if (!corners.length) return null;
    const scored = corners.map((c) => ({ c, k: Math.abs(TrackSpline.curvature(track, c.k * ds)) }));
    scored.sort((a, b) => b.k - a.k);
    const picks = scored.slice(0, 2).map((s) => s.c);
    const TAN18 = Math.tan(18 * Math.PI / 180);
    const RUN = 6;                       // extra run-in/out nodes each side
    for (const c of picks) {
      paint(c.k, c.lo + RUN, c.hi + RUN, TAN18, 2 * track.hw[c.k] * TAN18);
    }
    relaxSignSteps();
    return { lift, bsign };
  }

  // The road's ROLL at arc s (radians, signed as banking().roll: + = the
  // right edge raised). It once read the per-control-point tilt `track.bank[]`,
  // which no circuit sets (realPoints writes 0), so it was 0 everywhere — and
  // the AI brake planner (game.js pushLook) took its bank grip from here while
  // the executor took banking(): every AI planned Zandvoort's 19° bowl as flat
  // and arrived ~11 % under the speed it could carry.
  //
  // Same maths as banking() at x = 0 (lerp the signed lift and half-width,
  // then atan2). Inlined on purpose: pushLook calls this at every curvature
  // node in the look window for every AI car (~200×/step). Routing through
  // banking() paid for a scratch write, the smooth/catmull branch, and atan2
  // even on flat sections where the lift is 0. Measured in the game-vm on
  // monza / zandvoort (fixed seed, 200k node-aligned samples): ~7.6× less
  // time in bankAngle; ~10–13 % less wall time per physics step. Early-out
  // on !signedLift keeps flat nodes (almost all of monza) off atan2.
  function bankAngle(track, s, x = 0) {
    const bp = track.bankP;
    if (!bp) return 0;
    const n = track.n, L = track.total;
    const pos = (((s % L) + L) % L) / L * n;
    const k = Math.floor(pos) % n, j = (k + 1) % n, f = pos - Math.floor(pos);
    const sl0 = bp.lift[k] * bp.bsign[k], sl1 = bp.lift[j] * bp.bsign[j];
    const signedLift = sl0 + (sl1 - sl0) * f;
    if (!signedLift) return 0;
    const w0 = track.hw[k], w1 = track.hw[j];
    const w = w0 + (w1 - w0) * f;
    if (x < -w || x > w) return 0;
    if (x && bp.varying) {
      const change = lerp(bp.varying[k] * bp.lift[k], bp.varying[j] * bp.lift[j], f);
      return Math.atan2(signedLift + change * (x / w), 2 * w);
    }
    return Math.atan2(signedLift, 2 * w);
  }

  // `out` (optional): a reusable { dy, roll } scratch. When supplied it's written
  // in place and returned, so per-frame callers (once per car) avoid allocating a
  // fresh object each call. Still returns null on non-banked sections.
  // `smooth` (optional): interpolate the lift with Catmull-Rom instead of a
  // straight lerp. The lerp keeps the value continuous, which is all a CAR needs
  // — it rides the road mesh, and that mesh IS piecewise-linear through these
  // same nodes, so matching it exactly is correct. A CAMERA is different: it has
  // no obligation to the facets, and a C0 lift means its vertical velocity jumps
  // at every node. MEASURED in chase through Madrid's 24 % banked bowl, at stock
  // framing: worst vertical acceleration 27x its own rms, i.e. plainly
  // discontinuous, and 60x the size of the residue left on Monaco's climb after
  // the elevation was smoothed. Camera call sites opt in; nothing else changes.
  // Signed cross-track lift at node i. Hoisted out of banking() — see the call.
  function _signedLift(bp, i) { return bp.lift[i] * bp.bsign[i]; }
  function _variationLift(bp, i) { return bp.varying[i] * bp.lift[i]; }
  function banking(track, s, x, out, smooth) {
    const bp = track.bankP;
    if (!bp) return null;
    const n = track.n, L = track.total, cr = TrackSpline.cr;
    const pos = (((s % L) + L) % L) / L * n;
    const k = Math.floor(pos) % n, j = (k + 1) % n, f = pos - Math.floor(pos);
    // Interpolate the signed cross-track lift so cars and cameras do not jump
    // between the road mesh's ~4 m longitudinal nodes.
    // Module-level, not a closure over `bp`. This runs once per car per physics
    // step AND once per car in the render loop, plus both camera sites and
    // currentCarGroundMat — ~45 calls a frame, so a per-call arrow was ~2700
    // short-lived closures a second. The `out` scratch above was pooled for
    // exactly this reason; this was the allocation it left behind.
    const signedLift = smooth
      ? cr(_signedLift(bp, (k - 1 + n) % n), _signedLift(bp, k),
                _signedLift(bp, j), _signedLift(bp, (k + 2) % n), f)
      : lerp(_signedLift(bp, k), _signedLift(bp, j), f);
    if (!signedLift) return null;
    const w = smooth
      ? cr(track.hw[(k - 1 + n) % n], track.hw[k], track.hw[j], track.hw[(k + 2) % n], f)
      : lerp(track.hw[k], track.hw[j], f);
    const cx = x < -w ? -w : x > w ? w : x;
    const o = out || {};
    let laneLift = 0;
    if (bp.varying) {
      const change = smooth
        ? cr(_variationLift(bp, (k - 1 + n) % n), _variationLift(bp, k), _variationLift(bp, j), _variationLift(bp, (k + 2) % n), f)
        : lerp(_variationLift(bp, k), _variationLift(bp, j), f);
      laneLift = change * cx / w;
    }
    o.dy = (signedLift + laneLift / 2) * cx / (2 * w);
    // Beyond the asphalt the kerb and verge carry the edge lift across their width.
    o.roll = x === cx ? Math.atan2(signedLift + laneLift, 2 * w) : 0;
    return o;
  }

  function monotonicRails(def, outerW, street, flat, extra) {
    const seeds = (street
      ? [5, 10, 16, 22, outerW]
      : flat
        ? [2.2, outerW * 0.3, outerW * 0.55, outerW * 0.8, outerW]
        : [2.2, 7, 14, 48, outerW]).concat(extra || []).sort((x, y) => x - y);
    const clipped = [];
    for (const value of seeds) {
      const v = Math.max(0.25, Math.min(outerW, value));
      if (!clipped.length || v - clipped[clipped.length - 1] > 1e-6) clipped.push(v);
    }
    if (!clipped.length || Math.abs(clipped[clipped.length - 1] - outerW) > 1e-6)
      clipped.push(outerW);

    const rails = [];
    let previous = 0;
    for (const end of clipped) {
      const pieces = Math.max(1, Math.ceil((end - previous) / 16));
      for (let i = 1; i <= pieces; i++) rails.push(lerp(previous, end, i / pieces));
      previous = end;
    }
    return rails.filter((v, i, a) => i === 0 || v - a[i - 1] > 1e-6);
  }

  function profile(def, track) {
    def = def || {};
    Log.info("track", "surface profile " + def.id);
    const street = !!def.street;
    const flat = !!def.flatTerrain;
    const outerW = Math.max(0.5, Number(def.terrainOuter) || (street ? 28 : 120));
    const falloffStart = Number.isFinite(def.terrainFalloffStart) &&
      def.terrainFalloffStart >= SHELF_BLEND && def.terrainFalloffStart < outerW
      ? def.terrainFalloffStart : null;
    // The ribbon samples heightAt() only at its rails, and is linear between
    // them. The pit complex flattens the ground to its keep-out edge and eases
    // it back over 8 m (heightAt below), so the edges are rails too: sampled
    // at 14 and 25 m only, a circuit that falls 3 m beside its pit straight
    // (Catalunya) drew the ease as one chord and every prop grounded on the
    // closed form beside it floated 2 m over the mesh.
    const pit = track && track.pit && !track.pit.painted ? track.pit : null;
    const pitRails = pit ? [pit.off.outer + 0.3, pit.off.outer + 8.3,
                            pit.off.outer + 0.3 + pit.bay.depth + 3, pit.off.outer + 8.3 + pit.bay.depth + 3] : null;
    // The gravel band ends at the rail 22% of the way out the BASE rails (the
    // seeds without the pit's): an edge in metres, so the pit rails, which only
    // refine the ribbon for the pit ease, never move it (#7611 A1). The drawn
    // band (terrain mesh: rail index < gravelRails) ends on the rail nearest
    // the edge: the seeds are always rails, but an interpolated edge rail can
    // be replaced by pit rails, and adding it back costs 1-3 % of a circuit's
    // triangles (#7871 sweeps). The road mesh covers the first 2.2 m beside
    // the asphalt with its own verge.
    const rails = monotonicRails(def, outerW, street, flat, pitRails);
    const baseRails = pitRails ? monotonicRails(def, outerW, street, flat) : rails;
    const gravelIdx = Math.ceil(0.22 * (baseRails.length - 1));
    const gravelEdge = gravelIdx > 0 ? baseRails[gravelIdx - 1] : 0;   // one rail: no band
    let near = 0;
    for (let i = 1; i < rails.length; i++)
      if (Math.abs(rails[i] - gravelEdge) < Math.abs(rails[near] - gravelEdge)) near = i;
    const gravelRails = gravelIdx > 0 ? near + 1 : 0;
    const n = track.n;
    // pyMin must be the lowest point of the ROAD SURFACE, not of the centreline.
    // Banking pivots about the centre, so a banked node's low edge sits lift/2
    // BELOW py[k] — and floorY is the flat world slab every circuit is drawn on.
    // Measuring the centreline alone let that slab cover the bottom of a banked
    // corner: at Zandvoort the deepest banking (4.82 m lift) coincides with the
    // lowest part of the lap, putting the low edge 1.37 m under the floor, which
    // reads on screen as the ground swallowing the inside of the bank.
    const bp = track.bankP;
    let pyMin = Infinity;
    for (let k = 0; k < n; k++) {
      const lift = bp && bp.lift[k] > 0 ? bp.lift[k] / 2 : 0;
      pyMin = Math.min(pyMin, track.py[k] - lift);
    }
    const floorY = pyMin - 1;
    const ground = new Float32Array(track.py);

    // Bridges lift the deck but not the terrain beneath it.
    // The bridge fracs were authored in pre-rotation racing space; buildCenterline
    // raises the deck at `(b.s + def._sceneryShift) % 1` (tracks.js), so this carve
    // has to use the SAME shift or the flat-terrain window lands somewhere else on
    // the lap — on Suzuka (shift 0.6198) it carved a 13.5 m trench under plain road
    // at frac 0.817 and left the real crossover at 0.437 with zero clearance.
    // Same omission class as the bankZones fix (ed5a310f).
    if (def.bridges) {
      const ds = track.total / n;
      for (const b of def.bridges)
        TrackSpace.bumpWindow(ground, b.s + TrackSpace.sceneryOriginDelta(def), b.halfM, b.rise, ds, track.total, -1);
    }

    const bermLiftAt = (i, dist, side) => {
      if (!def.berms || flat || street || !bp) return 0;
      const lift = bp.lift[i] || 0;
      if (!(lift > 0.15)) return 0;
      const outer = bp.bsign[i] || 0;
      if (!outer || !side || side !== outer) return 0;
      // Peak just past the verge; hold to ~10 m, ease out by ~22 m.
      if (dist < 2.0 || dist > 22) return 0;
      const peak = Math.min(2.4, 0.55 + lift * 0.35);
      let w = 1;
      if (dist < 6) w = clamp01((dist - 2.0) / 4);
      else if (dist > 10) w = 1 - clamp01((dist - 10) / 12);
      const e = w * w * (3 - 2 * w);
      return peak * e;
    };

    const p = {
      outerW, rails, gravelRails, gravelEdge, street, flat, pyMin, floorY, ground,
      gravelAt(k, x) {
        if (street || def.terrainMat === "CONCRETE" || (pit && Math.sign(x) === pit.side && pit.w[k] > 0.01)) return false;
        const distance = Math.abs(x) - track.hw[k];
        return distance > 2.2 && distance <= gravelEdge;
      },
      heightAt(k, lateralDistance, side) {
        const i = ((Math.round(k) % n) + n) % n;
        const dist = Math.max(0, Math.abs(Number(lateralDistance) || 0));
        const base = ground[i];
        // Past outerW the ground is the floor on every side, a pit complex
        // wider than the terrain band included (#12419 M3).
        if (dist >= outerW) return floorY;
        // FLAT UNDER THE PIT COMPLEX. The lane, the apron and the garages sit
        // on the road plane, so on the pit side the ground holds level out to
        // the complex's edge and eases down to the normal profile over 8 m
        // beyond it — otherwise the apron floats over a slope that has fallen
        // half a metre by the garage line. `side` is the caller's lateral sign;
        // a call without one is the symmetric cross-section it always was.
        // Along the track it eases with the lane itself (`w`, 0 at the peel,
        // 1 in the window): a flattening that began at full depth on the
        // first node of the entry road stepped 3 m in one node at Catalunya,
        // and a hedge across that step floated over the far half of it.
        const pit = track && track.pit;
        if (pit && side === pit.side && pit.keep[i] > 0) {
          const edge = pit.keep[i], wk = pit.w[i], ew = wk * wk * (3 - 2 * wk);
          const level = lerp(p.heightAt(k, dist, 0), base - 0.03, ew);
          if (dist <= edge) return level;
          // The ease ends by outerW, where the ground is the floor (#11011 G342).
          const span = Math.min(8, outerW - edge);
          if (dist < edge + span) {
            const t = (dist - edge) / span, e = t * t * (3 - 2 * t);
            return lerp(level, p.heightAt(k, dist, 0), e);
          }
        }
        // BERMS ON BANKED CORNERS (designer / def.berms). A catch-fence mound
        // on the OUTER (high) side only — rise peaks ~6–10 m past the edge and
        // fades by ~22 m. Street / flatTerrain circuits skip berms (this branch
        // adds none); shipped defs without berms:true are unchanged.
        if (flat || street) {
          const shelf = base - 0.12 - dist * 0.004;
          const edgeStart = outerW * 0.72;
          if (dist <= edgeStart) return shelf;
          const t = clamp01((dist - edgeStart) / Math.max(0.01, outerW - edgeStart));
          const ease = t * t * (3 - 2 * t);
          return lerp(shelf, floorY, ease);
        }
        const t = clamp01(dist / outerW);
        const ease = t * t * (3 - 2 * t);
        const localFloor = Math.max(base - 10, Math.min(ground[i], pyMin));
        let slope = lerp(base - 0.3 - dist * 0.018, localFloor, ease);
        // RUN-OFF SHELF. A car off the tarmac rides the ROAD PLANE (render-
        // only; the grass verge is road mesh to hw + 2.2), so ground starting
        // 0.3 m under the verge's outer edge behind a vertical skirt leaves it
        // hanging 0.35 m over the gravel at 2 m and 0.6 m at 12 m. Meet the
        // verge 5 cm under its edge, hold nearly flat to SHELF_END, then ease
        // into the base fall-off by SHELF_BLEND so the far landscape is unchanged.
        if (dist < SHELF_BLEND) {
          const shelf = base - 0.08 - Math.max(0, dist - 2.2) * 0.004;
          const u = clamp01((dist - SHELF_END) / (SHELF_BLEND - SHELF_END));
          slope = lerp(shelf, slope, u * u * (3 - 2 * u));
        }
        slope += bermLiftAt(i, dist, side);
        // High-relief opt-in: distribute the outer drop over the remaining
        // ribbon, preserving the road shelf, rails and bank attenuation.
        // Both the visible mesh and grounding fallback use this profile.
        if (falloffStart !== null) {
          const edgeT = clamp01((dist - falloffStart) / (outerW - falloffStart));
          return lerp(slope, floorY, edgeT * edgeT * (3 - 2 * edgeT));
        }
        // Last 18% meets the universal floor exactly; no hanging ribbon edge.
        const edgeT = clamp01((t - 0.82) / 0.18);
        return lerp(slope, floorY, edgeT * edgeT * (3 - 2 * edgeT));
      },
    };
    return p;
  }

  return { profile, findCorners, turnCorners, bankingProfile, bankAngle, banking };
})();
Object.freeze(TrackSurface);
