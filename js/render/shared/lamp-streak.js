/* Apex 26 — LampStreak: wet-night lamp streaks (#13587) — the analytic stretched reflection TLX's road shader draws where SSR is shed. */
"use strict";

// WET-NIGHT LAMP STREAKS (#13587). Floodlights and tail-lights stretching into
// long reflections on a wet road are the signature "wet race at night" image.
// Wet SSR draws them on desktop, but the governor shortens the march at tiers
// 2-3, phones run the LOW road budget, and an overload tier 4 drops it. This is
// the cheap stand-in: for a handful of lights (the brightest few of the frame's
// culled set plus the nearest tail-lights) the road shader adds one analytic
// glossy lobe per light, tight across the view and long along it, so a lamp
// reads as a vertical streak. No pass, no target, a few ALU per wet road pixel.
//
//  - Fade: the streak weight is 1 - SSR strength. A full-quality wet march
//    (desktop ULTRA, tier 0) is exactly 0, so the shader skips the block and
//    the picture is unchanged; a phone on the LOW road budget gets most of it.
//  - Mask: max(wetSheen, puddle) — the sealed water film and the standing-water
//    pools (js/render/shared/puddles.js). A dry road, porous ground and cars are
//    0, so nothing changes there.
//  - Shape: the reflection vector R of the FINAL normal (the rain ripples tilt
//    it, which breaks the streak up for free) against the direction to the
//    light. The miss splits into a lateral part (across the view: tight) and a
//    vertical part (along the view: long); both widen with roughness. That miss
//    cannot tell a lamp ahead from its mirror image behind the fragment, so
//    facing() drops the ones R points away from (#14361).
//  - Pick: a light owns its slot. It fades in on it, fades with view depth as the
//    camera passes it, and only a slot faded to 0 takes a new light, so a change
//    of the picked set never pops (#14361).
//  - Level: WET MIRROR scales it (0 = off). A lamp record is an inverse-square
//    intensity (thousands), not radiance: lampLevel() bounds it per lamp, before
//    the lobe, so a brighter lamp never widens or blows out its streak (#14361).
//
// The JS half (pick, pack, fade) and streak(), the scalar reference of the TSL
// node tslBind() builds for TLX tsl-lit.js (TLX only for now: GLX/WGX parity is
// a follow-up). tests/unit/puddles.test.mjs §LAMP STREAKS samples both (the node on numbers). Render
// only: no physics reads it.
const LampStreak = (function () {
  const K = Object.freeze({
    MAX: 6,                  // packed slots (vec4 pairs): 4 lamps + 2 tail-lights
    LAMPS_MOBILE: 4,         // brightest frame lights on the phone tier
    LAMPS: 4,                // and elsewhere (same: the streak only shows when SSR is shed)
    TAILS: 2,                // nearest tail-lights (the frame.glowLights tail range)
    // SSR strength per road-SSR budget (PostCommon.roadReflection's ssrQuality
    // 0 full / 1 medium / 2 low) and the overload drop (autoTier >= 4).
    SSR_Q: Object.freeze([1.0, 0.55, 0.25]),
    FADE_UP: 2.5, FADE_DOWN: 5.0,   // per-second slew of the fade (in slower than out)
    WL0: 0.012, WL_R: 0.10,  // lateral half-width at rough 0, + per unit roughness
    WV0: 0.10, WV_R: 0.90,   // vertical (along-view) half-width: the stretch
    FILM: 0.82, POOL: 0.14, SPREAD: 0.42,  // aspect: a long sheet, a calmer pool, raindrops widening both
    SKIRT: 0.27, SPLASH: 0.16,             // rain scatters more on the deeper standing water
    GAIN: 0.35,              // streak radiance per unit of packed light level
    LAMP_MAX: 200,           // ceiling of a lamp's packed level (lampLevel); tail-lights (~5) pack as they are
    LAMP_HALF: 1000,         // lamp record at half that ceiling: real ones are ~2300 (street) to ~20000 (flood bank)
    DIST: 0.004,             // distance falloff 1 / (1 + DIST d²), d in metres (light → fragment)
    MIN_LUM: 0.02,           // a record dimmer than this (max channel) is skipped
    FACE: 0.35,              // dot(light dir, R) at which a lamp counts as fully in front of the mirror ray
    AHEAD: 20, AHEAD_TAIL: 4,   // metres of view depth over which a lamp / a tail-light the camera passes fades out
    IN_S: 0.35, OUT_S: 0.2,  // seconds a light takes to fade in on its slot, and out once it leaves the pick
    KEEP: 1.25,              // score bonus of a light already on a slot: near-equal lamps do not trade places
    CUT: 50,                 // metres the eye moves in one frame that count as a camera cut (snap, no fade)
    EYE_TOL: 0.05,           // metres: the same eye, float32 matrix rounding included
  });
  const STRIDE = 15;         // frame.lights record (js/lighting/frame-lights.js)
  const { clamp, smoothstep: smooth } = M4;   // js/core/mat4.js (eager, loads first)

  /** SSR strength 0..1 the wet road march has this frame, from the inputs
   *  PostCommon.roadReflection reads (game.js): dry → 0 (no march; the mask is 0
   *  anyway), WET MIRROR knob 0 → 0, overload (autoTier >= 4 or the tier-4 floor)
   *  → 0, else the budget weight: tier >= 3 or the phone LITE budget → low,
   *  tier 2 → medium, else full. */
  function ssrStrength(o) {
    if (!o || !(o.wetness > 0.01)) return 0;
    if (o.knob != null && !(o.knob > 0)) return 0;
    if (o.emergency || (o.autoTier | 0) >= 4) return 0;
    const t = o.tier | 0;
    return K.SSR_Q[(t >= 3 || o.mobile) ? 2 : t >= 2 ? 1 : 0];
  }
  /** Streak weight from SSR strength: exact 0 at full SSR. */
  function fade(ssr) { return clamp(1 - (ssr || 0), 0, 1); }
  /** WET MIRROR as a streak scale: 0 = no streak, 1 (the def, or absent) = 1; a
   *  square root, so the night presets' 0.34 keeps most of the look. */
  function knobScale(knob) { return knob == null ? 1 : Math.sqrt(Math.max(0, +knob || 0)); }
  /** Side test for a light along Ld: 0 when R points away from it. */
  function facing(ldDotR) { return smooth(ldDotR / K.FACE); }
  /** A lamp record's max channel → packed level: monotone, never above LAMP_MAX. */
  function lampLevel(lum) { return K.LAMP_MAX * lum / (lum + K.LAMP_HALF); }
  /** Wet modulation: the water film or a pool; 0 on a dry road. */
  function wetMask(wetSheen, puddle) { return Math.max(wetSheen || 0, puddle || 0); }
  /** One light's lobe for e = Ld - R split into lat (across the view) and vert. */
  function lobe(lat, vert, rough, rain = 0, puddle = 0) {
    const r = clamp(rough || 0, 0, 1);
    const drops = clamp(rain, 0, 1), pool = clamp(puddle, 0, 1);
    // Reciprocal stretches preserve the lobe area. On impact the broad
    // skirt has twice the integral of its squared (narrow) core, hence
    // the 1 + scatter divisor. A downpour spreads light without adding it.
    // The wet chip already carries half rain. Keep the film elongated
    // there and let the broadest spray arrive with sustained rain.
    const aspect = K.FILM + K.POOL * pool + K.SPREAD * drops * drops;
    const scatter = drops * (K.SKIRT + K.SPLASH * pool);
    const a = lat / ((K.WL0 + K.WL_R * r) * aspect), b = vert * aspect / (K.WV0 + K.WV_R * r);
    const skirt = Math.exp(-0.5 * (a * a + b * b));
    return skirt * (skirt + (1 - skirt) * scatter) / (1 + scatter);
  }
  /** The per-light scalar the node adds (× the light's packed rgb): lobe ×
   *  facing × Schlick water Fresnel × distance falloff × wet mask × fade × WET
   *  MIRROR × GAIN. */
  function streak(o) {
    const m = wetMask(o.wetSheen, o.puddle), f = fade(o.ssr) * knobScale(o.knob);
    if (!(m > 0) || !(f > 0)) return 0;
    const x = 1 - clamp(o.nov == null ? 0.2 : o.nov, 0, 1);
    const d = o.dist || 0;
    return lobe(o.lat || 0, o.vert || 0, o.rough, o.rain, o.puddle) * facing(o.facing == null ? 1 : o.facing)
      * (0.02 + 0.98 * x * x * x * x * x) * m * f * K.GAIN / (1 + K.DIST * d * d);
  }

  // ── per-frame pick + pack ────────────────────────────────────────────────
  const _pick = [];          // [score, offset, ahead] triples, reused; never shrunk (length = 0 drops the storage)
  const _view = new Float64Array(4);   // unit view direction and its eye offset
  const len3 = (x, y, z) => Math.sqrt(x * x + y * y + z * z);   // V8 allocates on 3-arg Math.hypot (#7478)
  const EYE_TOL2 = K.EYE_TOL * K.EYE_TOL;
  /** An env-probe face? It swaps frame.eye, not invViewProj, whose eye (the point it
   *  maps clip (0, 0, 1, 0) to) then disagrees. Not viewProj: in VR that is the union
   *  frustum of both eyes. A face must not pick or use up the dt. */
  function probeFace(f) {
    const e = f && f.eye, m = f && f.invViewProj;
    if (!e || !m || !m[11]) return false;
    const dx = m[8] / m[11] - e[0], dy = m[9] / m[11] - e[1], dz = m[10] / m[11] - e[2];
    return dx * dx + dy * dy + dz * dz > EYE_TOL2;
  }
  /** View direction and eye offset from frame.invViewProj. */
  function _setView(m, ex, ey, ez) {
    if (!m) return false;
    const w0 = 1 / m[15], w1 = 1 / (m[15] + 0.5 * m[11]);
    const x = (m[12] + 0.5 * m[8]) * w1 - m[12] * w0, y = (m[13] + 0.5 * m[9]) * w1 - m[13] * w0,
      z = (m[14] + 0.5 * m[10]) * w1 - m[14] * w0, l = len3(x, y, z);
    if (!(l > 0)) return false;
    _view[0] = x / l; _view[1] = y / l; _view[2] = z / l; _view[3] = _view[0] * ex + _view[1] * ey + _view[2] * ez;
    return true;
  }
  /** Is the light record at L[o] already on one of st's slots s0..s1? Takes the offset and
   *  compares squares: doubles as arguments and Math.hypot box per lit lamp per frame (#15221). */
  function _onSlot(st, s0, s1, tol, L, o) {
    const B = st.slot, tol2 = tol * tol;
    for (let i = s0; i < s1; i++) {
      if (!(st.lv[i] > 0)) continue;
      const b = i * 8, x = B[b] - L[o], y = B[b + 1] - L[o + 1], z = B[b + 2] - L[o + 2];
      if (x * x + y * y + z * z < tol2) return true;
    }
    return false;
  }
  function _best(L, o0, nRec, ex, ey, ez, n, out, want, near, view, st) {
    let np = 0;              // used entries of _pick; anything past it is an older frame's
    for (let i = 0; i < nRec; i++) {
      const o = o0 + i * STRIDE;
      const lum = Math.max(L[o + 3], L[o + 4], L[o + 5]);
      if (!(lum > K.MIN_LUM)) continue;
      if (!near && L[o + 14] === 0) continue;   // no visible lamp (fill / neon / start bar)
      const dx = L[o] - ex, dy = L[o + 1] - ey, dz = L[o + 2] - ez;
      // A lamp beside or behind the camera is behind every road fragment on screen.
      const ahead = view ? smooth((_view[0] * L[o] + _view[1] * L[o + 1] + _view[2] * L[o + 2] - _view[3]) / (near ? K.AHEAD_TAIL : K.AHEAD)) : 1;
      if (!(ahead > 0)) continue;
      const keep = st && _onSlot(st, near ? K.LAMPS : 0, near ? K.MAX : K.LAMPS, near ? st.tol : 0.5, L, o) ? K.KEEP : 1;
      _pick[np++] = (near ? 1 : lum) * keep * ahead / (1 + K.DIST * (dx * dx + dy * dy + dz * dz));
      _pick[np++] = o; _pick[np++] = ahead;
    }
    for (let k = 0; k < want && n < K.MAX; k++) {
      let best = -1, bs = 0;
      for (let j = 0; j < np; j += 3) if (_pick[j] > bs) { bs = _pick[j]; best = j; }
      if (best < 0) break;
      const o = _pick[best + 1], b = n * 8, lum = Math.max(L[o + 3], L[o + 4], L[o + 5]);
      const w = (near ? 1 : lampLevel(lum) / lum) * _pick[best + 2];
      out[b] = L[o]; out[b + 1] = L[o + 1]; out[b + 2] = L[o + 2]; out[b + 3] = L[o + 6];
      out[b + 4] = L[o + 3] * w; out[b + 5] = L[o + 4] * w; out[b + 6] = L[o + 5] * w; out[b + 7] = 0;
      n++;
      _pick[best] = 0;
    }
    return n;
  }
  let _nLamps = 0;           // how many of select()'s last picks are lamps
  const _tgt = new Float32Array(K.MAX * 8), _used = new Uint8Array(K.MAX);
  function _take(B, i, t) { for (let c = 0; c < 8; c++) B[i * 8 + c] = _tgt[t * 8 + c]; _used[t] = 1; }
  /** Slots s0..s1 follow this frame's picks t0..t1 (in _tgt): a light keeps its
   *  slot while picked, else fades out where it was; a slot at 0 takes a new one. */
  function _follow(st, s0, s1, t0, t1, tol, dt) {
    const B = st.slot, lv = st.lv;
    _used.fill(0, t0, t1);
    for (let i = s0; i < s1; i++) {
      if (!(lv[i] > 0)) continue;
      const b = i * 8;
      let best = -1, bd = tol * tol;
      for (let t = t0; t < t1; t++) {
        if (_used[t]) continue;
        const o = t * 8, x = _tgt[o] - B[b], y = _tgt[o + 1] - B[b + 1], z = _tgt[o + 2] - B[b + 2], d = x * x + y * y + z * z;
        if (d < bd) { bd = d; best = t; }
      }
      if (best >= 0) { _take(B, i, best); lv[i] = Math.min(1, lv[i] + dt / K.IN_S); }
      else lv[i] = Math.max(0, lv[i] - dt / K.OUT_S);
    }
    for (let i = s0, t = t0; i < s1; i++) {
      if (lv[i] > 0) continue;
      while (t < t1 && _used[t]) t++;
      if (t >= t1) break;
      _take(B, i, t); lv[i] = Math.min(1, dt / K.IN_S);
    }
  }
  /** Fill st.buf (compact, slot level applied) from the frame; return the count. */
  function _pack(st, frame, nLamps, dt) {
    const e = frame.eye, ex = e ? e[0] : 0, ey = e ? e[1] : 0, ez = e ? e[2] : 0;
    // Metres a tail-light can move in a frame, capped so a long frame does not match the next car.
    st.tol = 1.5 + 100 * Math.min(dt, 0.05);
    // A cut snaps; so does a move under a held clock (__apex.renderClock), where no fade can run.
    const moved = len3(ex - st.ex, ey - st.ey, ez - st.ez);
    const view = _setView(frame.invViewProj, ex, ey, ez);
    const turned = view ? 1 - (_view[0] * st.vx + _view[1] * st.vy + _view[2] * st.vz) : 0;
    if (!(moved < K.CUT) || (dt === 0 && (moved > K.EYE_TOL || turned > 1e-6))) { dt = Infinity; st.lv.fill(0); }
    st.vx = _view[0]; st.vy = _view[1]; st.vz = _view[2];
    st.ex = ex; st.ey = ey; st.ez = ez;
    const n = select(frame, e, nLamps, K.TAILS, _tgt, st, view), nL = _nLamps;
    _follow(st, 0, K.LAMPS, 0, nL, 0.5, dt);
    _follow(st, K.LAMPS, K.MAX, nL, n, st.tol, dt);
    let m = 0;
    for (let i = 0; i < K.MAX; i++) {
      if (!(st.lv[i] > 0)) continue;
      const b = i * 8, o = m++ * 8;
      for (let c = 0; c < 8; c++) st.buf[o + c] = st.slot[b + c] * (c > 3 ? st.lv[i] : 1);
    }
    return m;
  }
  /** Pick up to nLamps of the brightest lamps (max channel over 1 + DIST·d²)
   *  and the nTails nearest tail-lights, both ahead of the camera (f.invViewProj;
   *  absent = no depth test); pack pos.xyz, radius / rgb × pick level (lamps through lampLevel), 0 pairs into
   *  out (Float32Array(MAX * 8)); return the count. Lamps are frame.lights before
   *  tailStart. The tail-lights are glow[tailStart ..]: with TAIL-LIGHT EMIT on
   *  glow IS lights and its last brakeSpillCount records are the player's own
   *  brake spill (not a tail); in paint mode glow is the copy that holds them
   *  (tailCount stays 0 there) and the spill went to lights instead. */
  function select(f, eye, nLamps, nTails, out, st, hasView) {
    const L = f.lights, G = f.glowLights, ts = f.tailStart | 0;
    const ex = eye ? eye[0] : 0, ey = eye ? eye[1] : 0, ez = eye ? eye[2] : 0;
    const nRec = L ? L.length / STRIDE | 0 : 0;
    const view = hasView !== undefined ? hasView : _setView(f.invViewProj, ex, ey, ez);
    let n = L ? _best(L, 0, ts > 0 ? Math.min(ts, nRec) : nRec, ex, ey, ez, 0, out, nLamps, false, view, st) : 0;
    _nLamps = n;
    const nTail = !G || ts <= 0 ? 0 : G === L ? (f.tailCount | 0) - (f.brakeSpillCount | 0)
      : (G.length / STRIDE | 0) - ts;
    if (nTail > 0) n = _best(G, ts * STRIDE, nTail, ex, ey, ez, n, out, nTails, true, view, st);
    return n;
  }

  /** A renderer's per-frame state; update() fills it from the frame (lights,
   *  glowLights, tailStart / tailCount / brakeSpillCount, eye, wetness and its
   *  per-sector slots, time) and the governor (PerfGov, read at call time). */
  function state() {
    return { buf: new Float32Array(K.MAX * 8), n: 0, fade: 0, t: NaN,
      slot: new Float32Array(K.MAX * 8), lv: new Float32Array(K.MAX), tol: 0, ex: NaN, ey: NaN, ez: NaN, vx: 0, vy: 0, vz: 0 };
  }
  const _ssrIn = { wetness: 0, mobile: false, knob: null, tier: 0, autoTier: 0, emergency: false };
  function update(st, frame, mobile, gov, knob) {
    const G = gov || (typeof PerfGov !== "undefined" ? PerfGov : null);
    let wet = frame && frame.wetness || 0;
    const segs = frame && frame.wetnessSegs;   // a wet sector ahead counts (tsl-lit's wetMax)
    if (segs) for (let i = 0; i < segs.length; i++) if (segs[i] > wet) wet = segs[i];
    _ssrIn.wetness = wet; _ssrIn.mobile = !!mobile; _ssrIn.knob = knob;
    _ssrIn.tier = G && G.tier ? G.tier() : 0; _ssrIn.autoTier = G && G.autoTier ? G.autoTier() : 0;
    _ssrIn.emergency = !!(G && G.tierFloor && G.tierFloor() >= 4);
    const ssr = ssrStrength(_ssrIn);
    const target = frame && frame.lights && wet > 0.01 ? fade(ssr) * knobScale(knob) : 0;
    const t = frame && Number.isFinite(frame.time) ? frame.time : NaN;
    const dt = Number.isFinite(st.t) && Number.isFinite(t) ? clamp(t - st.t, 0, 0.25) : Infinity;
    st.t = t;
    st.fade = target > st.fade ? Math.min(target, st.fade + K.FADE_UP * dt) : Math.max(target, st.fade - K.FADE_DOWN * dt);
    if (st.fade > 0) st.n = _pack(st, frame, mobile ? K.LAMPS_MOBILE : K.LAMPS, dt);
    else { st.n = 0; st.ex = NaN; }   // the next lit frame starts at full levels: the fade is its ramp
    return st;
  }

  /** TLX: register U.streakL / streakN / streakW on the lit factory's uniform set
   *  (before its renderGroup loop) and return { sync(frame), node(args), state }.
   *  node() is streak() as TSL: the vec3 the road adds, inside a UNIFORM gate
   *  (streakW 0 at a full wet march: desktop ULTRA unchanged) and the per-fragment
   *  mask (0 dry, porous, cars). No derivatives inside. */
  function tslBind(THREE, TSL, U, mobile) {
    const { If, Loop, Break, uniform, uniformArray, float, int, vec3, dot, cross, clamp: cl, exp, sqrt, max, normalize,
      length, reflect, select: sel, smoothstep } = TSL;
    const v4 = Array.from({ length: K.MAX * 2 }, () => new THREE.Vector4());
    U.streakL = uniformArray(v4); U.streakN = uniform(0.0); U.streakW = uniform(0.0);
    const st = state();
    function sync(frame) {
      if (probeFace(frame)) return;
      const T = frame && frame.tune;   // the resolved WET MIRROR knob; absent → the shipped def (on)
      update(st, frame, mobile, null, T && T.ssrWetMul != null ? T.ssrWetMul : null);
      const b = st.buf;
      for (let i = 0; i < st.n * 2; i++) {
        const v = v4[i], o = i * 4;
        if (v.x !== b[o] || v.y !== b[o + 1] || v.z !== b[o + 2] || v.w !== b[o + 3]) v.set(b[o], b[o + 1], b[o + 2], b[o + 3]);
      }
      U.streakN.value = st.n;
      U.streakW.value = st.n > 0 ? st.fade : 0;
    }
    function node(a) {
      const acc = vec3(0.0).toVar();
      const mask = max(a.wetSheen, a.puddle);
      If(U.streakW.greaterThan(0.0).and(mask.greaterThan(0.0)), () => {
        const R = reflect(a.V.negate(), a.N).toVar();
        const Tc = cross(R, vec3(0.0, 1.0, 0.0)).toVar(), tl = length(Tc);
        const T = sel(tl.greaterThan(1e-4), Tc.div(max(tl, 1e-4)), vec3(1.0, 0.0, 0.0)).toVar();
        const B = normalize(cross(T, R)).toVar();
        const rr = cl(a.rough, 0.0, 1.0);
        // Same continuous rainfall as the ripple normals. Compute both
        // inverse widths once per fragment, independent of light count.
        const drops = cl(U.rain || float(0), 0, 1), pool = cl(a.puddle, 0, 1);
        const aspect = pool.mul(K.POOL).add(K.FILM).add(drops.mul(drops).mul(K.SPREAD)).toVar();
        const scatter = pool.mul(K.SPLASH).add(K.SKIRT).mul(drops).toVar();
        const iw = float(1).div(rr.mul(K.WL_R).add(K.WL0).mul(aspect)).toVar();
        const ih = aspect.div(rr.mul(K.WV_R).add(K.WV0)).toVar();
        const x = a.NoV.oneMinus(), x2 = x.mul(x);
        Loop({ start: int(0), end: int(K.MAX), type: "int", condition: "<" }, ({ i }) => {
          If(float(i).greaterThanEqual(U.streakN), () => { Break(); });
          const p = U.streakL.element(i.mul(int(2))), c = U.streakL.element(i.mul(int(2)).add(int(1)));
          const LP = p.xyz.sub(a.wp).toVar(), d2 = dot(LP, LP).toVar();
          const Ld = LP.div(sqrt(max(d2, 1e-6))).toVar();
          const ea = dot(Ld, T).mul(iw), eb = dot(Ld, B).mul(ih);   // T and B are square to R: these are the parts of Ld - R
          const skirt = exp(ea.mul(ea).add(eb.mul(eb)).mul(-0.5)).toVar();
          const shape = skirt.mul(skirt.add(skirt.oneMinus().mul(scatter)));
          acc.addAssign(c.xyz.mul(shape).mul(smoothstep(0.0, K.FACE, dot(Ld, R))).div(d2.mul(K.DIST).add(1.0)));
        });
        acc.mulAssign(mask.mul(U.streakW).mul(x2.mul(x2).mul(x).mul(0.98).add(0.02)).mul(K.GAIN).div(scatter.add(1)));
      });
      return acc;
    }
    return { sync, node, state: st };
  }

  return { K, ssrStrength, fade, knobScale, facing, lampLevel, probeFace, wetMask, lobe, streak, select, state, update, tslBind };
})();
Object.freeze(LampStreak);
