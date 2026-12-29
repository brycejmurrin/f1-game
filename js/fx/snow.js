/* Apex 26 — Snow: the snow VISUALS' two amounts (fall, cover), their lag, the debug override and the snow sky (#15114). */
"use strict";

// Lazy (LAZY_RACE_SESSION): game.js typeof-guards it in the frame-feed block and
// Atmosphere calls Snow.sky at the end of a settings pass. Render-only: nothing
// here is read by physics, tyres or AI (the sibling "Snow weather: core" issue
// owns those).
//   fall  0..1  flakes in the air      → frame.snow      (the particle field)
//   cover 0..1  white on the ground    → frame.snowCover (the lit shaders, js/render/shared/snow-cover.js)
// Both follow `weather === "snow"`. fall eases like frame.rain; cover is a slow
// first-order lag (it builds and melts, never pops). `force(k)` is the A/B
// switch behind __apex.snowFx(k): it pins both at k until force(null).
const Snow = (function () {
  const K = Object.freeze({
    FALL_RATE: 0.8,      // 1/s, the frame.rain ease
    COVER_TAU: 25,       // s, cover time constant
    DT_MAX: 0.1,         // s, a hitch or tab-back never teleports the amounts
    // The flake field is the rain field reseeded with this scale (Particles.rainIntensity):
    // more, slow (~1.5-2.3 m/s), short, bright; `snow` flips the white tint, the round
    // flake and the swirl in particles.js.
    FLAKES: Object.freeze({ count: 1.3, speed: 0.24, len: 0.3, alpha: 2.2, snow: 1 }),
    // The sky: a flat pale deck. [zenith, horizon, fog] at day; DUSK / NIGHT scale them.
    SKY: Object.freeze({ zenith: [0.70, 0.72, 0.76], horizon: [0.86, 0.87, 0.90], fog: [0.84, 0.86, 0.89],
      DUSK: 0.42, NIGHT: 0.085, CLOUD: 0.94, SUN: 0.45, AMB: 1.10, FOG_MUL: 2.4, FOG_MIN: 0.0016, FOG_MAX: 0.0075 }),
  });
  const clamp01 = (v) => Math.max(0, Math.min(1, v));
  let _fall = 0, _cover = 0, _forced = null, _seen = false, _flakes = false, _fresh = false;

  const target = (weather) => (_forced != null ? _forced : weather === "snow" ? 1 : 0);
  const state = () => ({ fall: _fall, cover: _cover, forced: _forced });

  /** Advance one frame. The first tick ever that already finds snow settles the
   *  cover (it has been snowing); after that it only eases. */
  function tick(dt, weather) {
    dt = dt > 0 ? Math.min(dt, K.DT_MAX) : 0;
    const t = target(weather);
    if (_forced != null) { _fall = _cover = t; }
    else if (!_seen && t > 0) { _fall = _cover = t; }
    else {
      _fall += (t - _fall) * Math.min(1, dt * K.FALL_RATE);
      _cover += (t - _cover) * Math.min(1, dt / K.COVER_TAU);
      if (t === 0 && _fall < 1e-3) _fall = 0;      // exact zero: the rain path and the shader gate come back
      if (t === 0 && _cover < 1e-3) _cover = 0;
    }
    _seen = true;
    return state();
  }

  /** __apex.snowFx(k): 0..1 pins fall and cover at k; null returns to the weather. */
  function force(k) {
    const was = _forced;
    _forced = k == null || !Number.isFinite(+k) ? null : clamp01(+k);
    _fresh = _forced != null;                        // a pin no frame has seen yet: this race's, so a race start keeps it
    if (_forced != null) _fall = _cover = _forced;
    else if (was != null) _fall = _cover = 0;      // back to the weather from a clean slate; tick eases from here
    return state();
  }
  /** A clean slate: no pin, no cover. _flakes stays, so the next frame() hands a flake field back to the rain. */
  function reset() { _fall = _cover = 0; _forced = null; _seen = _fresh = false; }

  /** frame.rain while it snows: no falling WATER, so no puddle rings and no lens droplets. */
  const rain = (r) => (_fall > 0 ? 0 : r);

  let _G = null;   // the game façade, kept from sky(): handBack asks its weather arc to reseed
  const field = () => (typeof Particles !== "undefined" ? Particles : null);
  /** Give the flake field back to the rain. wet: show (and reseed) rain now. */
  function handBack(P, weather, wet) {
    _flakes = false;
    P.rainIntensity(typeof Storm !== "undefined" ? Storm.rainK(weather) : null);
    const wx = _G && _G.wxArc;
    if (wet) { if (wx && wx.seedDrizzle) wx.seedDrizzle(); else P.rainSeed(false); }   // the game's own tier: drizzle or rain
    P.rainShow(!!wet);
  }
  /** Race start: game.js startRaceBody raises frame.snowNew ahead of its settings pass, so sky() gets
   *  here first, before the game seeds the new race's rain or drizzle; frame() is the fallback. No
   *  snowFx pin and no cover carry over, and a race that starts in snow starts covered. A pin no
   *  frame has seen yet (snowFx just before or after race()) belongs to the new race and stays.
   *  seeded: the game has already seeded its rain (the frame() path), so show it. */
  function newRace(fr, weather, seeded, wet) {
    if (!fr || !fr.snowNew) return;
    fr.snowNew = 0;
    const pin = _fresh ? _forced : null, P = field();
    if (_flakes && P) handBack(P, weather, seeded && wet);
    reset();
    if (pin != null) force(pin);
  }

  /** The frame feed (game.js): tick, then keep the particle field in the right
   *  mode. wet: the road is wet (what the rain field shows once snow has left).
   *  fr: game.js's frame; it gets frame.snow, frame.snowCover and a zeroed frame.rain while it snows. */
  function frame(dt, weather, wet, fr) {
    newRace(fr, weather, true, wet);
    _fresh = false;
    const s = tick(dt, weather);
    if (fr) { fr.rain = rain(fr.rain || 0); fr.snow = s.fall; fr.snowCover = s.cover; }
    const want = s.fall > 0, P = field();
    // Re-arm whenever the field is not showing flakes, not only on the edge: a race start or a live
    // weather change reseeds and hides the rain field behind our back.
    if (P && (want ? !P.rainSnow() : _flakes)) {
      if (want) { _flakes = true; P.rainIntensity(K.FLAKES); P.rainSeed(false); P.rainShow(true); }
      else handBack(P, weather, wet);
    }
    return s;
  }

  /** The snow sky, applied on top of a finished Atmosphere pass: a flat pale
   *  overcast with fog, at day, dusk and night. Absolute palette (not a
   *  multiply of the base weather), so it never compounds and reads the same
   *  whatever the weather under the override was. Lamps are untouched. */
  function sky(G, night) {
    if (G) { _G = G; newRace(G.frame, G.raceWeather, false, false); }
    if (!G || !G.frame || !G.frameSky || !(target(G.raceWeather) > 0)) return false;
    const S = K.SKY, tod = G.raceTimeOfDay;
    const l = night ? S.NIGHT : (tod === "dusk" || tod === "dawn" || tod === "sunset") ? S.DUSK : 1;
    const sc = (c) => c.map((v) => v * l);
    const fr = G.frame, fs = G.frameSky;
    fr.skyZenith = fs.zenith = sc(S.zenith);
    fr.skyHorizon = fs.horizon = sc(S.horizon);
    fr.fogColor = sc(S.fog);
    fs.cloud = S.CLOUD;
    if (fr.sunColor) fr.sunColor = fr.sunColor.map((v) => v * S.SUN);
    if (fs.sunColor) fs.sunColor = fs.sunColor.map((v) => v * S.SUN);
    if (!night) {
      if (fr.ambientSky) fr.ambientSky = fr.ambientSky.map((v) => Math.min(1, v * S.AMB));
      if (fr.ambientGround) fr.ambientGround = fr.ambientGround.map((v) => Math.min(1, v * S.AMB));
    }
    fr.fogDensity = Math.min(S.FOG_MAX, Math.max(fr.fogDensity || 0, S.FOG_MIN) * S.FOG_MUL);
    return true;
  }

  return { K, tick, frame, force, reset, rain, sky, state, fall: () => _fall, cover: () => _cover };
})();
Object.freeze(Snow);
