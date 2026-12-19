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
//    vertical part (along the view: long); both widen with roughness.
//
// The JS half (pick, pack, fade) and streak(), the scalar reference of the TSL
// node tslBind() builds for TLX tsl-lit.js (TLX only for now: GLX/WGX parity is
// a follow-up). tests/unit/puddles.test.mjs §LAMP STREAKS samples both. Render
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
    GAIN: 0.35,              // streak radiance per unit light record intensity
    DIST: 0.004,             // distance falloff 1 / (1 + DIST d²), d in metres (light → fragment)
    MIN_LUM: 0.02,           // a record dimmer than this (max channel) is skipped
  });
  const STRIDE = 15;         // frame.lights record (js/lighting/frame-lights.js)
  const clamp = M4.clamp;   // js/core/mat4.js (eager, loads first)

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
  /** Wet modulation: the water film or a pool; 0 on a dry road. */
  function wetMask(wetSheen, puddle) { return Math.max(wetSheen || 0, puddle || 0); }
  /** One light's lobe for e = Ld - R split into lat (across the view) and vert. */
  function lobe(lat, vert, rough) {
    const r = clamp(rough || 0, 0, 1);
    const a = lat / (K.WL0 + K.WL_R * r), b = vert / (K.WV0 + K.WV_R * r);
    return Math.exp(-(a * a + b * b));
  }
  /** The per-light scalar the node adds (× the light's rgb): lobe × Schlick
   *  water Fresnel × distance falloff × wet mask × fade × GAIN. */
  function streak(o) {
    const m = wetMask(o.wetSheen, o.puddle), f = fade(o.ssr);
    if (!(m > 0) || !(f > 0)) return 0;
    const x = 1 - clamp(o.nov == null ? 0.2 : o.nov, 0, 1);
    const d = o.dist || 0;
    return lobe(o.lat || 0, o.vert || 0, o.rough) * (0.02 + 0.98 * x * x * x * x * x) * m * f * K.GAIN / (1 + K.DIST * d * d);
  }

  // ── per-frame pick + pack ────────────────────────────────────────────────
  const _pick = [];          // [score, offset] pairs, reused
  function _best(L, o0, nRec, ex, ey, ez, n, out, want, near) {
    _pick.length = 0;
    for (let i = 0; i < nRec; i++) {
      const o = o0 + i * STRIDE;
      const lum = Math.max(L[o + 3], L[o + 4], L[o + 5]);
      if (!(lum > K.MIN_LUM)) continue;
      const dx = L[o] - ex, dy = L[o + 1] - ey, dz = L[o + 2] - ez, d2 = dx * dx + dy * dy + dz * dz;
      _pick.push(near ? -d2 : lum / (1 + K.DIST * d2), o);
    }
    for (let k = 0; k < want && n < K.MAX; k++) {
      let best = -1, bs = -Infinity;
      for (let j = 0; j < _pick.length; j += 2) if (_pick[j] > bs) { bs = _pick[j]; best = j; }
      if (best < 0) break;
      const o = _pick[best + 1], b = n * 8;
      out[b] = L[o]; out[b + 1] = L[o + 1]; out[b + 2] = L[o + 2]; out[b + 3] = L[o + 6];
      out[b + 4] = L[o + 3]; out[b + 5] = L[o + 4]; out[b + 6] = L[o + 5]; out[b + 7] = 0;
      n++;
      _pick[best] = -Infinity;
    }
    return n;
  }
  /** Pick up to nLamps of the brightest lamps (max channel over 1 + DIST·d²)
   *  and the nTails nearest tail-lights; pack pos.xyz, radius / rgb, 0 pairs into
   *  out (Float32Array(MAX * 8)); return the count. Lamps are frame.lights before
   *  tailStart. The tail-lights are glow[tailStart ..]: with TAIL-LIGHT EMIT on
   *  glow IS lights and its last brakeSpillCount records are the player's own
   *  brake spill (not a tail); in paint mode glow is the copy that holds them
   *  (tailCount stays 0 there) and the spill went to lights instead. */
  function select(f, eye, nLamps, nTails, out) {
    const L = f.lights, G = f.glowLights, ts = f.tailStart | 0;
    const ex = eye ? eye[0] : 0, ey = eye ? eye[1] : 0, ez = eye ? eye[2] : 0;
    const nRec = L ? L.length / STRIDE | 0 : 0;
    let n = L ? _best(L, 0, ts > 0 ? Math.min(ts, nRec) : nRec, ex, ey, ez, 0, out, nLamps, false) : 0;
    const nTail = !G || ts <= 0 ? 0 : G === L ? (f.tailCount | 0) - (f.brakeSpillCount | 0)
      : (G.length / STRIDE | 0) - ts;
    if (nTail > 0) n = _best(G, ts * STRIDE, nTail, ex, ey, ez, n, out, nTails, true);
    return n;
  }

  /** A renderer's per-frame state; update() fills it from the frame (lights,
   *  glowLights, tailStart / tailCount / brakeSpillCount, eye, wetness and its
   *  per-sector slots, time) and the governor (PerfGov, read at call time). */
  function state() { return { buf: new Float32Array(K.MAX * 8), n: 0, fade: 0, t: NaN }; }
  function update(st, frame, mobile, gov, knob) {
    const G = gov || (typeof PerfGov !== "undefined" ? PerfGov : null);
    let wet = frame && frame.wetness || 0;
    const segs = frame && frame.wetnessSegs;   // a wet sector ahead counts (tsl-lit's wetMax)
    if (segs) for (let i = 0; i < segs.length; i++) if (segs[i] > wet) wet = segs[i];
    const ssr = ssrStrength({
      wetness: wet, mobile: !!mobile, knob,
      tier: G && G.tier ? G.tier() : 0, autoTier: G && G.autoTier ? G.autoTier() : 0,
      emergency: !!(G && G.tierFloor && G.tierFloor() >= 4),
    });
    const target = frame && frame.lights && wet > 0.01 ? fade(ssr) : 0;
    const t = frame && Number.isFinite(frame.time) ? frame.time : NaN;
    const dt = Number.isFinite(st.t) && Number.isFinite(t) ? clamp(t - st.t, 0, 0.25) : Infinity;
    st.t = t;
    st.fade = target > st.fade ? Math.min(target, st.fade + K.FADE_UP * dt) : Math.max(target, st.fade - K.FADE_DOWN * dt);
    st.n = st.fade > 0 ? select(frame, frame.eye, mobile ? K.LAMPS_MOBILE : K.LAMPS, K.TAILS, st.buf) : 0;
    return st;
  }

  /** TLX: register U.streakL / streakN / streakW on the lit factory's uniform set
   *  (before its renderGroup loop) and return { sync(frame), node(args), state }.
   *  node() is streak() as TSL: the vec3 the road adds, inside a UNIFORM gate
   *  (streakW 0 at a full wet march: desktop ULTRA unchanged) and the per-fragment
   *  mask (0 dry, porous, cars). No derivatives inside. */
  function tslBind(THREE, TSL, U, mobile) {
    const { If, Loop, Break, uniform, uniformArray, float, int, vec3, dot, cross, clamp: cl, exp, sqrt, max, normalize,
      length, reflect, select: sel } = TSL;
    const v4 = Array.from({ length: K.MAX * 2 }, () => new THREE.Vector4());
    U.streakL = uniformArray(v4); U.streakN = uniform(0.0); U.streakW = uniform(0.0);
    const st = state();
    function sync(frame) {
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
        const wl = rr.mul(K.WL_R).add(K.WL0).toVar(), wv = rr.mul(K.WV_R).add(K.WV0).toVar();
        const x = a.NoV.oneMinus(), x2 = x.mul(x);
        Loop({ start: int(0), end: int(K.MAX), type: "int", condition: "<" }, ({ i }) => {
          If(float(i).greaterThanEqual(U.streakN), () => { Break(); });
          const p = U.streakL.element(i.mul(int(2))), c = U.streakL.element(i.mul(int(2)).add(int(1)));
          const LP = p.xyz.sub(a.wp).toVar(), d2 = dot(LP, LP).toVar();
          const e = LP.div(sqrt(max(d2, 1e-6))).sub(R).toVar();
          const ea = dot(e, T).div(wl), eb = dot(e, B).div(wv);
          acc.addAssign(c.xyz.mul(exp(ea.mul(ea).add(eb.mul(eb)).negate())).div(d2.mul(K.DIST).add(1.0)));
        });
        acc.mulAssign(mask.mul(U.streakW).mul(x2.mul(x2).mul(x).mul(0.98).add(0.02)).mul(K.GAIN));
      });
      return acc;
    }
    return { sync, node, state: st };
  }

  return { K, ssrStrength, fade, wetMask, lobe, streak, select, state, update, tslBind };
})();
Object.freeze(LampStreak);
