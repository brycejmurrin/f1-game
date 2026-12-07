/* Apex 26 — FieldLod: distance level-of-detail for the RIVAL cars, draw-side
   only (nothing here reads or writes physics). One frozen threshold table and
   the pure selectors the shared per-car loop (js/game.js render), the planted
   wheels (js/car/car-draw.js), the shadow caster pool
   (js/render/shared/shadow-pass.js) and the rear-view mirror
   (js/render/shared/mirror-pass.js) consult, so GLX, TLX and WGX take the same
   cuts. The player's own car (c.isPlayer: also the replay hero, followCar) is
   never reduced; the garage / studio previews never reach the per-car loop.
   Why: a bunched field at the start issued ~20-30 pooled draws per rival
   (body, decal, 8 wheel layers, stripes, spin discs, rings, flaps, lights,
   flame) plus a full ~22k-vert sun caster each, and the mirror redrew every
   rival within 260 m — ~500 extra TLX objects a frame while the cars are in view.
   A/B: localStorage apex26.fieldLod = 0 restores the previous behaviour
   exactly (read once at boot, CarDraw.create -> init(store)). */
"use strict";

const FieldLod = (function () {
  // LodLadder.car when this file loads after quality-preset.js (the page: boot, then the race
  // bundle). A realm with no GfxQuality (a unit that loads this file alone) keeps the same literal.
  function carM(key, fallback) {
    try {
      const v = GfxQuality.LodLadder.car[key];
      if (typeof v === "number") return v;
    } catch (_) { /* no ladder in this realm */ }
    return fallback;
  }
  const T = Object.freeze({
    WHEEL_EXTRAS_M: carM("wheel", 50),   // beyond: drop spin discs; keep the fixed disc/caliper + compound stripe (open-rim fill) until NO_DECAL_M
    FLAPS_M: carM("flaps", 80),          // MOVING active-aero flaps within (was 150); beyond, one static set (never none)
    FLAME_M: carM("flame", 60),          // throttle-lift exhaust flame within (was ungated)
    NO_DECAL_M: carM("decal", 120),      // beyond: no livery decal (body + the 4 rotating wheels). Past here rivals
                          // also draw ONE shared low-poly body mesh (CarDraw.sharedRivalBodyMesh),
                          // not a per-seat teamBodyMesh — pre-building a whole car per rival cost
                          // ~5 s of CPU at track build (game-vm).
    FAR_BODY_M: carM("far", 250),      // beyond: the shared body is the decimated silhouette (<= ~1.5k tris, CarGeometry.decimate)
    SHADOW_CAST_M: carM("shadow", 50),   // sun / lamp shadow-map caster within (blob shadow unchanged)
    MIRROR_CARS: carM("mirror", 6),       // nearest rivals the rear-view mirror / PiP redraws
    LEGACY_FLAPS_M: 150,  // the off-switch's flap gate (not a ladder cut)
  });
  const sq = (m) => m * m;
  // Squared metres for a LodLadder.car key (car-draw's lodDrop). ring / flare are draw cuts, not T rows.
  // The ladder is frozen at boot, so the first read of a key is the one the frame loop keeps.
  const _m2 = {};
  function m2(key) {
    if (Object.prototype.hasOwnProperty.call(_m2, key)) return _m2[key];
    const fb = key === "flame" ? T.FLAME_M : key === "decal" ? T.NO_DECAL_M : key === "ring" ? 40 : key === "flare" ? 240 : 0;
    return (_m2[key] = sq(carM(key, fb)));
  }
  let on = true;
  let reach = 1, rk2 = 1;   // desktop ULTRA: every cut sits 2x further out

  let adaptive = false, modelK2 = 1, sampleMs = 0, goodMs = 0;
  // Off when the stored value is 0 / "0" / false; anything else (unset) is on.
  function init(store) {
    let v = 1;
    try { v = store && store.get ? store.get("fieldLod", 1) : 1; } catch (_) { v = 1; }
    on = !(v === 0 || v === "0" || v === false);
    try { const preset = GfxQuality.detail() > 0; reach = (GfxQuality.option ? GfxQuality.option("rivalLod", preset) : preset) ? 2 : 1; } catch (_) { reach = 1; }
    adaptive = typeof GfxQuality !== "undefined" && !!GfxQuality.feature?.("adaptiveModels")
      && !(typeof GLX !== "undefined" && GLX.isMobile) && GfxQuality.option?.("rivalLod", true) === true;
    modelK2 = 1; sampleMs = goodMs = 0;
    rk2 = 1 / (reach * reach);
    return on;
  }
  function setEnabled(v) { on = !!v; }
  // Only main-view models earn extra reach. Shadows, mirrors and effects keep their own budgets.
  // Evaluate twice a second, require four seconds of spare capacity to promote, and withdraw
  // on the first overloaded sample. The per-car lens thresholds below still have their own hysteresis.
  function updateModelBudget(dtMs, height, gov) {
    if (!adaptive || !on || !(dtMs > 0)) return;
    if (dtMs > 100) { modelK2 = 1; goodMs = sampleMs = 0; return; }
    sampleMs += dtMs;
    if (sampleMs < 500) return;
    const elapsed = sampleMs;
    sampleMs = 0;
    const frame = gov.fpsEMA(), floor = gov.floorMs(), gpu = gov.gpuMs();
    const budget = Math.min(1000 / 60, floor);
    if (!(budget > 0) || gov.autoTier() || gov.extrasShed() || height <= 720 ||
        frame > budget + 2.3 || gpu > budget * 0.9) {
      goodMs = 0; modelK2 = 1; return;
    }
    if (frame <= budget + 0.6 && (gpu < 0 || gpu <= budget * 0.7)) goodMs += elapsed;
    else goodMs = 0;
    // At equal field of view a car occupies twice as many vertical pixels at 1440p as at 720p.
    // Cap the extra reach at 1.5× so a 4K view cannot draw the entire field at near detail.
    if (goodMs >= 4000 || modelK2 < 1) modelK2 = 1 / Math.min(1.5, height / 720) ** 2;
  }
  // Camera distance² of a car at world `p` from `eye`; the player is always 0.
  function d2(p, eye, isPlayer) {
    if (isPlayer) return 0;
    const dx = p[0] - eye[0], dy = p[1] - eye[1], dz = p[2] - eye[2];
    return dx * dx + dy * dy + dz * dz;
  }
  // THE LENS. The thresholds are camera metres at the REFERENCE field of view
  // (60° vertical, the chase camera's neighbourhood). What a cut has to preserve
  // is how big the car is ON SCREEN, and that goes as 1/(d·tan(fov/2)): the
  // trackside / TV cameras close to FOV 18° past ~50 m (js/camera/trackside.js),
  // where a rival 130 m away fills the frame like one 36 m away at 60° — and
  // lost its whole livery at 120 m. lensK2(fovY) is the factor on d² that turns
  // a camera distance into the reference-lens distance with the same projected
  // size; 1 for a missing or nonsensical fov (callers that do not know it).
  const REF_HALF_TAN = Math.tan(Math.PI / 6);   // tan(60° / 2)
  function lensK2(fovY) {
    if (!(fovY > 0.01 && fovY < 3.1)) return rk2;
    const k = Math.tan(fovY * 0.5) / REF_HALF_TAN;
    return k * k * rk2;
  }
  // HYSTERESIS. A car hovering at a threshold flipped its decal on and off
  // every few frames. With `car` given, its last tier is kept on it (car._lodTier)
  // and a boundary is crossed outward only past +10 % of its distance and back
  // inward only inside -10 %. Without `car`, the plain table (tests, __apex).
  const HYST_OUT = 1.1 * 1.1, HYST_IN = 0.9 * 0.9;
  function crossed(d2, m, beyond, sticky) {
    if (!sticky) return d2 > sq(m);
    return beyond ? d2 >= sq(m) * HYST_IN : d2 > sq(m) * HYST_OUT;
  }
  // 0 full detail, 1 lite wheels (beyond WHEEL_EXTRAS_M: no spin discs; fixed
  // disc/caliper + compound stripe stay for the open-rim look), 2 lite wheels
  // and no decal (beyond NO_DECAL_M: rotating wheels only) — in reference-lens
  // metres when fovY is given.
  function tier(dist2, fovY, car) {
    if (!on) return 0;
    const d2 = dist2 * lensK2(fovY) * modelK2;
    const prev = car ? car._lodTier : undefined, sticky = prev === 0 || prev === 1 || prev === 2;
    const t = crossed(d2, T.NO_DECAL_M, prev === 2, sticky) ? 2
      : crossed(d2, T.WHEEL_EXTRAS_M, prev >= 1, sticky) ? 1 : 0;
    if (car) car._lodTier = t;
    return t;
  }
  // FAR BODY: past FAR_BODY_M (reference-lens metres, same ±10 % stickiness as tier(), kept in _farOf, not on the car: one more CarFields key tips
  // the cars out of V8 fast-properties mode, hunt-apex-aiplace-reset-vm) a
  // rival is 1-3 px tall, so it draws the decimated silhouette body (CarDraw.sharedRivalBodyMesh(true)).
  const _farOf = new WeakMap();   // car -> last far verdict
  function farBody(dist2, fovY, car) {
    if (!on) return false;
    const d2 = dist2 * lensK2(fovY) * modelK2, was = car ? _farOf.get(car) === true : false;
    const far = car ? crossed(d2, T.FAR_BODY_M, was, _farOf.has(car)) : d2 > sq(T.FAR_BODY_M);
    if (car) _farOf.set(car, far);
    return far;
  }
  // Share the main camera's hysteretic body decision with its wheel draw.
  function farWheels(car) { return on && car._lodTier === 2 && _farOf.get(car) === true; }
  function wheelsLite(dist2, fovY) { return on && dist2 * lensK2(fovY) * modelK2 > sq(T.WHEEL_EXTRAS_M); }
  function flapsM() { return on ? T.FLAPS_M * reach : T.LEGACY_FLAPS_M; }
  // lensK2 carries rk2 (the ULTRA reach), so flame / shadow scale by both.
  function flame(dist2, fovY) { return !on || dist2 * lensK2(fovY) < sq(T.FLAME_M); }
  function castsShadow(dist2, fovY) { return !on || dist2 * lensK2(fovY) < sq(T.SHADOW_CAST_M); }
  function mirrorCap() { return on ? T.MIRROR_CARS * reach : Infinity; }
  // Keep the `cap` smallest of dist2s[0..n): writes keep[i] = 1/0 and returns
  // how many are kept. `force` (an index, or -1) is always kept first — the
  // PiP's subject. Allocation-free; n is the field (<= 22), cap 6.
  function nearest(dist2s, n, cap, keep, force) {
    for (let i = 0; i < n; i++) keep[i] = 0;
    let kept = 0;
    if (force >= 0 && force < n) { keep[force] = 1; kept = 1; }
    while (kept < cap && kept < n) {
      let best = -1, bd = Infinity;
      for (let i = 0; i < n; i++) if (!keep[i] && dist2s[i] < bd) { bd = dist2s[i]; best = i; }
      if (best < 0) break;
      keep[best] = 1; kept++;
    }
    return kept;
  }
  // What a rival at dist2 draws — the table above as one record (tests, __apex).
  // Lite (tier 1) keeps the fixed brake disc/caliper layer and the compound
  // sidewall stripe so open-rim spokes do not read hollow past WHEEL_EXTRAS_M;
  // spin discs stay near-only. Far (tier 2) drops fixed + compound again.
  function parts(dist2, isPlayer) {
    const t = isPlayer ? 0 : tier(dist2), lite = !isPlayer && wheelsLite(dist2);
    const keepFixed = isPlayer || t < 2;   // tiers 0+1; far (2) = rotating wheels only
    return {
      tier: t, body: true, cheapBody: !isPlayer && on && t >= 2, decal: t < 2, wheels: true,
      fixedWheels: keepFixed,
      spinDisc: !lite && (isPlayer || dist2 < sq(T.NO_DECAL_M)),
      // Near (tier 0): compound within FLAME_M (60 m; long-lens near can sit past 50 m).
      // Lite (tier 1): always — the open-rim sidewall cue at mid range.
      compound: keepFixed && (isPlayer || t > 0 || dist2 < sq(T.FLAME_M)),
      flaps: isPlayer || dist2 < sq(flapsM()), flapSet: true,   // flaps: can MOVE; the set: always drawn
      flame: isPlayer || flame(dist2),
      castsShadow: isPlayer || castsShadow(dist2),
    };
  }
  return { T, m2, init, setEnabled, updateModelBudget, get on() { return on; }, d2, lensK2, tier, farBody, farWheels, wheelsLite, flapsM, flame, castsShadow, mirrorCap, nearest, parts };
})();
Object.freeze(FieldLod);
