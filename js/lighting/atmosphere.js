/* Apex 26 — session atmosphere for js/game.js: applyRaceSettings(), the
   lighting/weather/time-of-day monolith (sun + sky + ambient + fog branches
   for night/dawn/dusk/day and the palette-driven "default" mode, then
   weather overlays and live LightTune knob overrides on top). Everything is
   re-derived from its base on every call — never accumulated — because this
   re-runs on every tuner drag tick (see APPLY_RACE_IDS in
   js/lighting/profiles.js); accumulating would compound per tick instead of
   settling. One function by design (a continuous branch, not steps to
   split). */
const Atmosphere = (function () {
  "use strict";

/** @param {{ friend: boolean }} [room] game.js garageBuild: friend is true from a VS FRIEND start, before netPlay is active (#14476) */
function create(G, room) {
Log.info("game", "Atmosphere.create");
// Stable helpers from the game.js closure. Wet/rain atmosphere branches stay on
// the discrete raceWeather enum so a mid-arc stage flip updates sky/fog with
// the chip; road look / FX / grip use G.isWetRoad (wetness) elsewhere.
const { clamp, satAdjust, isFloodActiveSession,
        _nightAmbientBand, applyLightTune } = G;
// STORM (js/race/storm.js) is rain and then some: every rain branch applies,
// then the storm block in the wet branch darkens and thickens it.
// Weather group only (#7668 row 22): one snapshot per apply. Other G reads stay live.
function inputs(g) {
  const w = g.raceWeather;
  return { w, wet: M4.isWet(w), rain: M4.isRain(w), storm: M4.isStorm(w), overcast: w === "overcast", fog: w === "fog" };
}
const { LT, buildTrackLights } = LightTune;
const TUNE_DEFS = LightTune.TUNE_DEFS;

const CLEAR_FOG_SCALE = 0.45;
// FOG-weather EFFECTIVE density band (frame.fogDensity x LT.fogDensityMul, what the shaders
// and the chunk cull use) at the default FOG BOOST: the floor hazes 30 % at 100 m, 55 % at
// 150 m and 96 % at 300 m; the ceiling keeps ~36 % visibility at 150 m. Both scale with the
// boost knob. #2256: every shipped <track>|<tod>|fog row pins fogDensityMul ~2, so a
// pre-multiplier floor x3 boost ran 0.011-0.026 effective — the frame went white within
// ~150 m. The old 0.0042 floor (16 % at 100 m) read as overcast on Bryce's 2026-10-21
// matrices: day fog and day overcast were the same picture.
const FOG_WX_MIN_DENSITY = 0.006;
const FOG_WX_MAX_DENSITY = 0.0067;
const FOG_WX_DEF_BOOST = 1.5;

// The Three bundle arrives after Atmosphere.create. Never load it for GLX/WGX.
let weatherView;
function weatherStyle(localShowers) {
  if (typeof TLXUtil === "undefined") return null;
  if (!weatherView) weatherView = TLXUtil.createWeather(G);
  return weatherView.weatherStyle(localShowers);
}
function eyeGain(dt, active, sunlight, sheltered) {
  return weatherView ? weatherView.eyeGain(dt, active, sunlight, sheltered) : 1;
}

// ── Blended weather ──────────────────────────────────────────────────────────
// applyRaceSettings(blendS) cross-fades the session lighting from what the
// frame showed to what it computes, over blendS seconds, instead of cutting.
// The dynamic weather arc (js/race/weather-arc.js tick) asks for WX_BLEND_S so
// a front arrives as a darkening sky and a softening sun, the way the wetness
// ramp already brings the rain in; a chip, a slider or __apex.weather() passes
// nothing and keeps the instant switch (tests and the tuner read the frame
// right after). tick(dt), from js/game.js's update next to wxArc.tick, walks
// the fade and keeps the lightning's saved base (_ltBase) on the blended
// values so a strike restores to the look in flight, not the target.
//
// THE KNOBS FADE TOO (2026-10-04): a stage flip changes the LightStore key
// (track|tod|WEATHER), once a one-frame jump (keyMul 0.115 -> 0.76). The
// blended re-apply snapshots LT on both sides and tick() walks every knob on the
// same smoothstep, rounded to the knob's grid where the grid is whole numbers
// (counts, toggles). Two exceptions keep a flip from costing a frame:
//  - the lamp REBUILD knobs and bake inputs are HELD (LightStore.apply
//    holdRebuild), so the flip never nulls track._lights or re-bakes the pools
//    (tick() lands them at the fade's end, heldOnly);
//  - sunElev/sunAzim are keyed by track x tod (profiles.js keyFor), so the sun
//    never moves with the weather and needs no slerp.
// A knob someone else writes mid-fade (a tuner slider, __apex.lightTune) leaves
// the fade at once rather than being dragged back each frame.
const WX_BLEND_S = 25;
const WX_FRAME = ["sunColor", "ambientSky", "ambientGround", "fogColor", "fogDensity", "exposure", "groundMist"];
const WX_SKY = ["sunColor", "cloud", "zenith", "horizon", "cityGlow", "moon", "rainBand", "stormFront",
  "dampAir", "stratus", "fogBank", "firstLight", "lastLight"];
let _wx = null;   // { from, to, t, dur, lt } while a fade is in flight (lt: _ltMoving)
let _hold = false;   // true while a blended re-apply resolves LT (holds the lamp set)
const _pick = (o, keys) => { const r = {}; for (const k of keys) { const v = o[k]; r[k] = Array.isArray(v) ? v.slice() : v; } return r; };
const _snapLt = () => { const r = {}; for (const d of TUNE_DEFS) if (typeof LT[d.id] === "number") r[d.id] = LT[d.id]; return r; };
// A strike spikes frame.ambient*/exposure IN PLACE (game.js lightning block) on top of
// G._ltBase, so mid-strike the fade's SOURCE look is that base, not the spiked frame.
function _snapWx() {
  const f = _pick(G.frame, WX_FRAME), b = G._ltFlash > 0 && G._ltBase;
  if (b) { f.ambientSky = b.ambientSky.slice(); f.ambientGround = b.ambientGround.slice(); f.exposure = b.exposure; }
  return { frame: f, sky: _pick(G.frameSky, WX_SKY), lt: _snapLt() };
}
// Null endpoints are real for cityGlow (night dome → day/dusk/dawn clear). The
// old `b == null ? a` kept the FROM value for the whole fade AND at s=1, so a
// blended night→day left the light-pollution dome on forever; `_writeWx` also
// skipped null writes (`if (v != null)`), so even a corrected mix could not
// clear it. Fade RGB/scalars toward 0, then land on null when the target is
// absent — matches the cut path and the sky shaders' >0.001 gate.
// RGB mixes write into `out` when the caller already owns a vector of the
// right length that is not one of the fade snapshots. A weather blend ticks
// for WX_BLEND_S seconds; returning a.map() built a new array per colour per
// frame (sun included). Scalars and a missing/aliased out still allocate once.
// No closures (R2-4, #3104): the blend runs every frame for 25 s, and the old
// rgb(src, fn) helper minted two closures per key per frame.
const _vec = (out, n) => (out && out.length === n ? out : new Array(n));
const _mixv = (a, b, s, out) => {
  if (b == null) {
    if (a == null || s >= 1) return null;
    if (Array.isArray(a)) { const r = _vec(out, a.length); for (let i = 0; i < a.length; i++) r[i] = a[i] * (1 - s); return r; }
    return typeof a === "number" ? a * (1 - s) : a;
  }
  if (a == null) {
    if (s <= 0) return null;
    if (Array.isArray(b)) { const r = _vec(out, b.length); for (let i = 0; i < b.length; i++) r[i] = b[i] * s; return r; }
    return typeof b === "number" ? b * s : b;
  }
  if (Array.isArray(b)) {
    const r = _vec(out, b.length), arr = Array.isArray(a);
    const k = !arr && typeof a === "number" && isFinite(a) ? a : 0;
    for (let i = 0; i < b.length; i++) {
      const ai = arr ? a[i] : k;
      const a0 = typeof ai === "number" && isFinite(ai) ? ai : 0;
      r[i] = a0 + (b[i] - a0) * s;
    }
    return r;
  }
  return a + (b - a) * s;
};
// The live frame vector is safe to reuse only when it is not the snapshot
// itself (a slice() copy is a different array; an alias would corrupt `from`).
function _wxOut(live, a, b) {
  if (!Array.isArray(live) || live === a || live === b) return undefined;
  const src = Array.isArray(b) ? b : a;
  if (!Array.isArray(src) || live.length !== src.length) return undefined;
  return live;
}
function _writeWx(s) {
  const { from, to } = _wx;
  for (const k of WX_FRAME) {
    const a = from.frame[k], b = to.frame[k];
    const v = _mixv(a, b, s, _wxOut(G.frame[k], a, b));
    if (v != null) G.frame[k] = v;
  }
  for (const k of WX_SKY) {
    const a = from.sky[k], b = to.sky[k];
    const v = _mixv(a, b, s, _wxOut(G.frameSky[k], a, b));
    // cityGlow is the only sky field that is legitimately null (day/twilight);
    // other keys skip a null mix so a missing snap never blanks zenith/sun.
    if (v != null || k === "cityGlow") G.frameSky[k] = v;
  }
  G.frame.skyZenith = G.frameSky.zenith; G.frame.skyHorizon = G.frameSky.horizon;
  _writeLt(s);
  // #9061: the lightning base follows the blend in place, not a new object + 2 slices a frame.
  if (G._ltBase) G._ltBase = _ltBaseInto(G._ltBase, G.frame);
}
function _ltBaseInto(lb, f) {
  lb.ambientSky = _copyInto(lb.ambientSky, f.ambientSky);
  lb.ambientGround = _copyInto(lb.ambientGround, f.ambientGround);
  lb.exposure = f.exposure != null ? f.exposure : 1.0;
  return lb;
}
// dst refilled from src (a distinct array of src's length), else a fresh slice.
function _copyInto(dst, src) {
  if (!Array.isArray(dst) || dst === src || dst.length !== src.length) return src.slice();
  for (let i = 0; i < src.length; i++) dst[i] = src[i];
  return dst;
}
// The knobs that differ between the two ends, resolved once per fade: per frame
// the walk visits only those (84 of 191 for dawn dry -> wet) by index, not the
// whole registry by id with an `in` probe each (R2-4, #3104). The LT[id] write
// itself still boxes a heap number per moving knob: LT is the knob store.
function _ltMoving(from, to) {
  const m = [];
  for (const d of TUNE_DEFS) {
    const a = from.lt[d.id], b = to.lt[d.id];
    if (a !== undefined && b !== undefined && a !== b) m.push({ d, a, b });
  }
  return { m, last: new Float64Array(m.length), wrote: new Uint8Array(m.length) };
}
function _writeLt(s) {
  const { m, last, wrote } = _wx.lt;
  for (let i = 0; i < m.length; i++) {
    const e = m[i];
    if (!e) continue;
    const d = e.d, id = d.id, a = e.a, b = e.b;
    if (wrote[i] && LT[id] !== last[i]) { m[i] = null; continue; }   // written by someone else: theirs now
    let v = s >= 1 ? b : s <= 0 ? a : a + (b - a) * s;
    if (d.step >= 1 && s > 0 && s < 1) v = Math.min(Math.max(a, b), Math.max(Math.min(a, b), d.min + Math.round((v - d.min) / d.step) * d.step));
    LT[id] = v; last[i] = v; wrote[i] = 1;
  }
}
function tick(dt) {
  if (!_wx) { if (_arc) _arc.tick(); return; }
  _wx.t += dt > 0 ? dt : 0;
  const f = Math.min(1, _wx.t / _wx.dur);
  // The arc moves the fade's TARGET, then the fade writes over it: the frame never shows the arc unfaded (#14694).
  if (_arc && _arc.tick()) _wx.to = _snapWx();
  _writeWx(f * f * (3 - 2 * f));
  if (f < 1) return;
  _wx = null;
  _tune({ heldOnly: true });
  if (_arc) _arc.tick(true);   // land on the arc's own values at this distance
}

// SUNSET → NIGHT (#13589): the lazy SunsetProgress driver blends a night and a dusk apply by race
// distance for a solo-GP dusk session with the stored opt-in; any other session drops it, floods un-held.
let _arc = null;
function _applyArcAware() {
  if (G.flow === "gp" && G.store.get("sunsetArc", false) === true && typeof SunsetProgress !== "undefined"
    && (_arc = _arc || SunsetProgress.drive(G, { body: _applyRaceBody, tune: _tune, ltBaseInto: _ltBaseInto, room })).apply()) return;
  _arc = null; G.frame.floodHold = false; _applyRaceBody();
}
function wxBlend() { return _wx ? { t: _wx.t, dur: _wx.dur } : null; }

function applyRaceSettings(blendS) {
  if (blendS === true) blendS = WX_BLEND_S;
  const from = (blendS > 0 && G.frame && G.frame.sunColor && G.frameSky) ? _snapWx() : null;
  _hold = !!from;
  try { _applyArcAware(); } finally { _hold = false; }
  if (from) { const to = _snapWx(); _wx = { from, to, t: 0, dur: blendS, lt: _ltMoving(from, to) }; } else _wx = null;
  if (_wx) _writeWx(0);   // the first frame still shows the look the fade starts from
}

function _tune(opts) { if (typeof applyLightTune === "function") applyLightTune(true, opts || (_hold ? { holdRebuild: true } : undefined)); }
// tune: how the knobs resolve; the arc's night pass brings its own (SunsetProgress).
function _applyRaceBody(tune = _tune) {
  const wx = inputs(G);
  const twilightDeck = (G.raceTimeOfDay === "dusk" || G.raceTimeOfDay === "dawn") && (wx.wet || wx.overcast);
  G.frameSky.rainBand = wx.rain ? 1 : 0;
  G.frameSky.stormFront = wx.storm ? 1 : 0;
  G.frameSky.dampAir = wx.wet && !wx.rain ? 1 : 0;
  G.frameSky.stratus = wx.overcast ? 1 : 0;
  G.frameSky.fogBank = wx.fog ? 1 : 0;
  G.frameSky.firstLight = G.raceTimeOfDay === "dawn" ? 1 : 0;
  G.frameSky.lastLight = G.raceTimeOfDay === "dusk" ? 1 : 0;
  Log.info("game", "Atmosphere.applyRaceSettings tod=" + G.raceTimeOfDay + " wx=" + wx.w);
  tune();
  // The storm's heavier rain, for whichever caller reseeds the streaks next (startRace, a knob reinit).
  if (typeof Particles !== "undefined" && Particles.rainIntensity && typeof Storm !== "undefined") Particles.rainIntensity(Storm.rainK(wx.w));
  const isNightSession = M4.isNight(G.raceTimeOfDay, G.track && G.track.def);
  // City light-pollution SKYGLOW: at night the lit circuit domes the horizon —
  // strong + tinted over neon cities, a faint warm haze over flood-lit open
  // circuits. Cleared here so day/dusk skies never inherit it.
  if (isNightSession && G.track && G.track.def) {
    const _ct = G.track.def.theme === "street_night" || G.track.def.theme === "modern";
    G.frameSky.cityGlow = _ct ? [0.050, 0.038, 0.055] : [0.024, 0.018, 0.012];
    const _cgw = LT.cityGlowWarm || 0;
    if (_cgw) {
      const g = G.frameSky.cityGlow;
      G.frameSky.cityGlow = [
        Math.max(0, g[0] * (1 + 0.20 * _cgw)),
        Math.max(0, g[1] * (1 - 0.02 * Math.abs(_cgw))),
        Math.max(0, g[2] * (1 - 0.30 * _cgw)),
      ];
    }
  } else {
    G.frameSky.cityGlow = null;
  }
  // Pre-build the lamp set at race start so the first dark-session frame is
  // never unlit (the render path rebuilds it if empty as a fallback). Floodlights
  // are used on ANY track at night/dusk/dawn, so build whenever the scene is dark.
  // DAYTIME LAMPS (LT.floodDay > 0, resolved by applyLightTune above) light the
  // same set by day: the render loop gates on exactly (floodActive || floodDay).
  const floodLit = isFloodActiveSession() || LT.floodDay > 0;
  if (floodLit && G.track && (!G.track._lights || !G.track._lights.length)) G.track._lights = buildTrackLights(G.track);
  G.frame.lampPrime = floodLit;   // a flood hold's next frame builds the per-chunk table for that set (FrameLights, #14720)
  // ...and bake its ground pools now, not on the first lit frame (a hitch there).
  // Pre-race this bakes SYNC under the loading screen (a same-circuit restart with
  // new weather keeps the track but rebuilds _lights: the debounced path would
  // draw the OLD bake into the race). Mid-race (setWeatherLive swaps the preset
  // profile, whose rebuild knobs null _lights) it must never block: false keeps
  // the drawing bake while the new one is sliced over frames.
  const midRace = G.state === "race" || G.state === "count";
  if (floodLit && G.track && G.gfx && G.gfx.hasLampBake && LT.lampBake > 0 && !(LT.tailLightEmit > 0))
    LampBake.forTrack(G.track, G.track._lights, LT.lampNearClamp, undefined, !midRace, LampBake.budget(G.gfx));
  else if (G.gfx && G.gfx.hasLampBake) LampBake.release();   // gated off: no resident atlas (#11649 D2)
  if (G.raceTimeOfDay !== "default") {
    const night = G.raceTimeOfDay === "night";
    G.frameSky.stars = night ? 1 : 0;
    if (night) {
      G.frameSky.zenith = [0.01, 0.02, 0.05];
      G.frameSky.horizon = [0.04, 0.03, 0.06];
      G.frame.sunColor = [0.12, 0.14, 0.22];   // faint cool moonlight key (unified w/ default-night)
      // MOON key-light direction: reset from the shipped palette (or a fixed
      // high default) EVERY call: inheriting the previous time-of-day's
      // direction makes the sunElev/sunAzim tuner offsets applied further down
      // COMPOUND on each re-run (applyRaceSettings fires on every slider tick)
      // instead of offsetting a stable baseline, so the moon runs away while dragging.
      const _npal = G.track && G.track.def && G.track.def.palette;
      G.frame.sunDir = V3.norm(_npal && _npal.sunDir ? _npal.sunDir.slice() : [0.42, 0.66, 0.36]);
      G.frameSky.sunDir = G.frame.sunDir;
      // Re-derive the SKY sun tint from a stable base EVERY call (like dawn/dusk/
      // day do). This branch never set it, so the wet/overcast/fog multipliers
      // below (frameSky.sunColor *= 0.8/0.7) compounded on their own previous
      // output — dragging any night slider in a wet/foggy night race decayed the
      // moon/cloud/horizon tint toward black. Same palette base loadTrack uses.
      G.frameSky.sunColor = _npal && _npal.sun ? _npal.sun.slice() : [1.0, 0.95, 0.84];
      G.frame.ambientGround = [0.0012, 0.0015, 0.0045];
      G.frame.ambientSky = [0.0034, 0.0046, 0.0110];
      _nightAmbientBand();
      G.frame.fogColor = [0.015, 0.017, 0.035];
      G.frame.fogDensity = 0.004;
      // When raceTimeOfDay !== "default", sync sky colours to frame too
      G.frame.skyZenith  = G.frameSky.zenith;
      G.frame.skyHorizon = G.frameSky.horizon;
      // Moon: high visibility at night to give soft blue fill light
      G.frameSky.moon = 0.85;
      // Night skies: few scattered clouds (don't block stars)
      G._cloudBase = 0.22;
      G.frame.exposure = (G.track && G.track.def && G.track.def.theme === "street_night") ? 0.86 : 0.90;
    } else if (G.raceTimeOfDay === "dawn") {
      const _dwBias = G.track && G.track.def ? _trackAtmoBias(G.track.def) : 0;
      const _dwClr = Math.max(0, -_dwBias);   // 0 … 0.55 clearness
      const _dwOvc = Math.max(0, _dwBias);    // 0 … 0.85 overcast
      G.frameSky.zenith  = [0.07 + _dwOvc * 0.09, 0.12 + _dwOvc * 0.09, 0.27 + _dwOvc * 0.04 - _dwClr * 0.03];
      G.frameSky.horizon = [0.88 - _dwOvc * 0.26 + _dwClr * 0.08, 0.50 - _dwOvc * 0.06, 0.40 + _dwOvc * 0.12 - _dwClr * 0.06];
      G.frameSky.sunColor = [1.0, 0.74 - _dwClr * 0.06 + _dwOvc * 0.10, 0.44 - _dwClr * 0.08 + _dwOvc * 0.16];
      const _dawnAz = G.track && G.track.def ? ((_dwBias * 0.28) - 0.14) : 0;
      G.frameSky.sunDir  = _sunDirAz([-0.62, 0.08, 0.28], -_dawnAz);
      G.frame.sunDir     = G.frameSky.sunDir;
      G.frame.sunColor   = [1.0 - _dwOvc * 0.10, 0.80 - _dwClr * 0.04 + _dwOvc * 0.06, 0.50 - _dwClr * 0.08 + _dwOvc * 0.16];
      // Cool teal fill from the sky, soft warm rose bounce from the ground
      G.frame.ambientGround = [0.20 - _dwOvc * 0.03, 0.13 + _dwOvc * 0.02, 0.10 + _dwOvc * 0.04];
      G.frame.ambientSky    = [0.22 + _dwOvc * 0.05, 0.26 + _dwOvc * 0.05, 0.40 + _dwOvc * 0.03];
      G.frame.fogColor      = [0.52 + _dwOvc * 0.06 - _dwClr * 0.02, 0.36 + _dwOvc * 0.10, 0.34 + _dwOvc * 0.14 - _dwClr * 0.04];
      G.frame.fogDensity    = 0.0028 + _dwOvc * 0.0018 - _dwClr * 0.0012;
      G.frame.skyZenith     = G.frameSky.zenith;
      G.frame.skyHorizon    = G.frameSky.horizon;
      G.frameSky.moon = 0.30;   // fading moon still visible in the pre-dawn sky
      // Dawn: lingering cloud banks catch the first pink/gold light
      G._cloudBase = 0.56;
      G.frame.exposure = 1.08;
    } else if (G.raceTimeOfDay === "dusk") {
      const _dkBias = G.track && G.track.def ? _trackAtmoBias(G.track.def) : 0;
      const _dkClr = Math.max(0, -_dkBias);   // 0 … 0.55 clearness
      const _dkOvc = Math.max(0, _dkBias);    // 0 … 0.85 overcast
      G.frameSky.zenith  = [0.08 + _dkOvc * 0.08, 0.10 + _dkOvc * 0.08, 0.28 + _dkOvc * 0.03];
      G.frameSky.horizon = [0.72 - _dkOvc * 0.20 + _dkClr * 0.10, 0.34 + _dkOvc * 0.02, 0.08 + _dkOvc * 0.14 - _dkClr * 0.02];
      G.frameSky.sunColor = [1.0, 0.55 + _dkOvc * 0.10 - _dkClr * 0.05, 0.18 + _dkOvc * 0.16 - _dkClr * 0.05];
      const _duskAz = G.track && G.track.def ? ((_dkBias * 0.28) - 0.14) : 0;
      G.frameSky.sunDir  = _sunDirAz([0.50, 0.10, 0.22], _duskAz);
      G.frame.sunDir     = G.frameSky.sunDir;
      G.frame.sunColor   = [1.0 - _dkOvc * 0.12, 0.62 + _dkOvc * 0.04 - _dkClr * 0.05, 0.22 + _dkOvc * 0.14 - _dkClr * 0.06];
      // Warm amber ground bounce, cool sky fill from the blue zenith overhead
      G.frame.ambientGround = [0.28 - _dkOvc * 0.05, 0.16 + _dkOvc * 0.01, 0.06 + _dkOvc * 0.05];
      G.frame.ambientSky    = [0.32 + _dkOvc * 0.03, 0.22 + _dkOvc * 0.04, 0.28 + _dkOvc * 0.04];
      G.frame.fogColor      = [0.58 - _dkOvc * 0.08, 0.28 + _dkOvc * 0.06, 0.10 + _dkOvc * 0.14];
      G.frame.fogDensity    = 0.0022 + _dkOvc * 0.0014 - _dkClr * 0.0008;
      G.frame.skyZenith     = G.frameSky.zenith;
      G.frame.skyHorizon    = G.frameSky.horizon;
      G.frameSky.moon = 0;
      // Dusk: plenty of cloud to catch the orange light and set the sky alight
      G._cloudBase = 0.58;
      G.frame.exposure = 1.03;
    } else {
      const _bias = G.track && G.track.def ? _trackAtmoBias(G.track.def) : 0;
      const clr = Math.max(0, -_bias);    // 0 … 0.55 clearness
      const ovc = Math.max(0, _bias);     // 0 … 0.85 overcast
      G.frameSky.zenith  = [0.09 - clr * 0.04 + ovc * 0.28, 0.26 - clr * 0.10 + ovc * 0.26, 0.95 - ovc * 0.24];
      G.frameSky.horizon = [0.54 + ovc * 0.22, 0.68 + ovc * 0.12, 0.90 - clr * 0.02];
      const _dayAz = (G.track && G.track.def && G.track.def.sunAzimBias != null)
        ? G.track.def.sunAzimBias : _bias * 0.6;
      G.frameSky.sunDir = _sunDirAz([0.46, 0.58, 0.42], _dayAz);
      G.frame.sunDir    = G.frameSky.sunDir;
      G.frame.sunColor   = [1.13 + clr * 0.04, 0.95 - ovc * 0.05, 0.72 - clr * 0.12 + ovc * 0.12];
      G.frameSky.sunColor = [1.0, 0.95, 0.84];
      G.frame.ambientGround = [0.24 + clr * 0.04, 0.19, 0.12];
      G.frame.ambientSky    = [0.26 + ovc * 0.12, 0.33 + ovc * 0.10, 0.50 + ovc * 0.06];
      G.frame.fogColor      = [0.66 + ovc * 0.08, 0.74 + ovc * 0.05, 0.88 - clr * 0.05];
      G.frame.fogDensity    = 0.0008 + ovc * 0.0012;
      G.frame.skyZenith     = G.frameSky.zenith;
      G.frame.skyHorizon    = G.frameSky.horizon;
      G.frameSky.moon = 0;
      G._cloudBase = 0.44 + ovc * 0.42;     // modest broken cloud (sky shader adds the cumulus richness); overcast → heavy deck
      G.frame.exposure = 0.99 + clr * 0.05 - ovc * 0.08;
      // PALETTE TINT (survey: spa/nurburgring/silverstone/anderstorp/qatar ignored def.palette
      // under an explicit day): blend the circuit's own DAY sky (zenith/horizon/fog) in at
      // DAY_PAL_BLEND. A night/dusk-authored palette (horizon luminance < 0.45) is skipped.
      const _dp = G.track && G.track.def && G.track.def.palette;
      if (_dp && _dp.horizon && _dp.zenith && (0.2126 * _dp.horizon[0] + 0.7152 * _dp.horizon[1] + 0.0722 * _dp.horizon[2]) >= 0.45) {
        const _bl = (base, tgt) => base.map((v, i) => v + (tgt[i] - v) * DAY_PAL_BLEND);
        G.frameSky.zenith = _bl(G.frameSky.zenith, _dp.zenith);
        G.frameSky.horizon = _bl(G.frameSky.horizon, _dp.horizon);
        if (_dp.fog && G.frame.fogColor) G.frame.fogColor = _bl(G.frame.fogColor, _dp.fog);
        G.frame.skyZenith = G.frameSky.zenith; G.frame.skyHorizon = G.frameSky.horizon;
      }
    }
  } else {
    // "default" — the base sun/ambient come from the track palette (set ONCE at
    // load). Re-derive them from the palette HERE, every call, so the live tuner
    // offsets applied further down (sunElev/sunAzim/sunTemp/ambTemp/ambBalance/
    // cloudCover) never COMPOUND: applyRaceSettings fires on every slider input
    // event, and without this reset each event stacked its offset on the previous
    // result, so those knobs ran away in one direction regardless of drag
    // direction. The explicit-time branches above already rebuild their base.
    if (G.track && G.track.def && G.track.def.palette) {
      const _bp = G.track.def.palette;
      if (_bp.sunDir)        { G.frame.sunDir = V3.norm(_bp.sunDir); G.frameSky.sunDir = G.frame.sunDir; }
      if (_bp.sunColor)      G.frame.sunColor = _bp.sunColor.slice();
      if (_bp.ambientSky)    G.frame.ambientSky = _bp.ambientSky.slice();
      if (_bp.ambientGround) G.frame.ambientGround = _bp.ambientGround.slice();
      if (_bp.sun)           G.frameSky.sunColor = _bp.sun.slice();
      if (_bp.zenith)        G.frameSky.zenith  = _bp.zenith.slice();
      if (_bp.horizon)       G.frameSky.horizon = _bp.horizon.slice();
      G.frameSky.cloud = _bp.cloud !== undefined ? _bp.cloud : (isNightSession ? 0.22 : 0.4);
      if (_bp.fog) G.frame.fogColor = _bp.fog.slice();
      G.frame.fogDensity = _bp.fogDensity != null ? _bp.fogDensity : (isNightSession ? 0.004 : 0.0012);
    }
    G.frame.skyZenith = G.frameSky.zenith; G.frame.skyHorizon = G.frameSky.horizon;
    // "default" — driven by the track palette; set moon + stars for night tracks.
    // stars must be reset here symmetrically with moon: otherwise a live
    // explicit-night → default flip (any applyRaceSettings re-run without a
    // track reload) keeps stars in a day sky.
    G.frameSky.moon = isNightSession ? 0.85 : 0;
    G.frameSky.stars = isNightSession ? 1 : 0;
    if (isNightSession) G.frame.sunColor = [0.12, 0.14, 0.22];   // unified moonlight key (matches explicit-night)
    G._cloudBase = G.frameSky.cloud !== undefined ? G.frameSky.cloud
               : (isNightSession ? 0.22 : 0.44);   // modest cover; the sky shader carries the richer cumulus look

    if (isNightSession) _nightAmbientBand();

    if (G.track && G.track.def) {
      const _def  = G.track.def;
      const _pal  = _def.palette || {};   // built def carries `palette` (not `pal`);
      const _bias = _trackAtmoBias(_def);   // -1 (clear) … +1 (overcast)

      const _cloudNudge = _bias > 0 ? _bias * 0.20 : _bias * 0.18;
      G._cloudBase = Math.max(0.10, Math.min(isNightSession ? 0.45 : 0.80,
                            G._cloudBase + _cloudNudge));

      // Fog density: cloudy/misty circuits get a touch more atmospheric haze.
      if (_bias > 0.2 && _pal.fogDensity != null) {
        G.frame.fogDensity = Math.min(0.005, _pal.fogDensity * (1 + _bias * 0.30));
      }

      if (isNightSession) {
        // Low night exposure so the dark stays dark and the neon/floodlights punch.
        G.frame.exposure = (_def.theme === "street_night") ? 0.86 : 0.90;
      } else if (_def.theme === "desert") {
        // Daytime desert: very bright, slight exposure pull-back
        G.frame.exposure = 0.88;
      } else if (_bias > 0.3) {
        // Overcast / grey-sky circuits: lift exposure so the scene isn't muddy
        G.frame.exposure = 1.08;
      } else {
        G.frame.exposure = 1.0;
      }

      if (_pal.sunDir && !isNightSession) {
        const _sd = _pal.sunDir.slice();
        const _azOffset = _def.sunAzimBias != null ? _def.sunAzimBias * 0.2 : _bias * 0.12;
        // Rotate the horizontal (X,Z) components by _azOffset radians
        const _sx = _sd[0], _sz = _sd[2];
        const _cos = Math.cos(_azOffset), _sin = Math.sin(_azOffset);
        _sd[0] = _sx * _cos - _sz * _sin;
        _sd[2] = _sx * _sin + _sz * _cos;
        const _sdn = V3.norm(_sd);
        G.frame.sunDir = _sdn;
        G.frameSky.sunDir = _sdn;
      }
    }
  }
  // Baked HDRI ambient (assets/pack). AFTER every TOD base (palette default OR
  // explicit day/dusk/dawn) and BEFORE weather post-modifiers — so overcast/
  // rain/fog still scale measured values the same way they scale palette ones.
  // Skipped for night: night ambient is intentionally near-black so lamps carve
  // the scene; an HDRI fill would re-wash it to "dim day".
  // Keys: "<track>|<tod>" then "*|<tod>". Absent → leave the TOD base untouched.
  // A WILDCARD hit is the pack's one generic (procedural) environment, so it
  // may only fill in what nobody authored: on the "default" time of day the
  // palette's own ambientSky/ambientGround/zenith/horizon win. Until 2026-10-01
  // the wildcard replaced them, and the shipped pack carries ONLY wildcard
  // keys — so forty circuits' authored ambient was dead and Bahrain, Spa and
  // Monaco shared one grey (the second graphics-detail survey). An exact
  // "<track>|<tod>" key is a measurement of THAT circuit and still overrides.
  if (!isNightSession && typeof Assets !== "undefined" && G.track && G.track.def) {
    const _tod = G.raceTimeOfDay || "default";
    const _env = Assets.env(G.track.def.id, _tod);
    if (_env) {
      const _exact = _env !== Assets.env("*", _tod);
      const _pal = (_tod === "default" && !_exact && G.track.def.palette) || {};
      // Bryce, 2026-11-26 (#6910, "keep warm dusk/dawn"): a WILDCARD env never
      // replaces the warm formula ambient of an explicit dusk/dawn; only an exact key does.
      const _warm = !_exact && (_tod === "dusk" || _tod === "dawn");
      if (_env.ambientSky && !_pal.ambientSky && !_warm)       G.frame.ambientSky = _env.ambientSky.slice();
      if (_env.ambientGround && !_pal.ambientGround && !_warm) G.frame.ambientGround = _env.ambientGround.slice();
      if (_env.skyZenith && !_pal.zenith)   { G.frameSky.zenith  = _env.skyZenith.slice();  G.frame.skyZenith  = G.frameSky.zenith; }
      if (_env.skyHorizon && !_pal.horizon) { G.frameSky.horizon = _env.skyHorizon.slice(); G.frame.skyHorizon = G.frameSky.horizon; }
    }
  }
  // Wet / rain: overcast the sky and flatten the light (soft, diffuse, fewer
  // shadows) — clouds roll in and the sun is muted while ambient lifts. A full
  // storm ("rain") rolls in heavier cloud and mutes the sun more than a merely
  // damp track ("wet"), which sits between clear and storm.
  // WEATHER SUN MUTE knob: scale how deeply bad weather dims the direct sun.
  // Each branch below mutes the sun by a fixed factor f (<1); _mute reshapes that
  // as 1−(1−f)·knob so 0 = weather never mutes the sun, 1 = as-shipped, >1 = deeper
  // murk (floored at 0). No-op in clear/dry weather (branches skipped).
  // CLEAR-CONDITION HAZE PULL-BACK. Applied HERE, after every time-of-day branch
  // has set its base and before the weather branches add their own haze —
  // inside the "default mode only" per-track block it would never run for an
  // explicit time of day, a dead edit that measures as "no change".
  //
  // Why: the exp² falloff at the shipped densities erases the mid-distance.
  // MEASURED on Spa day/dry (no fogDensityMul preset, so this is the base), a
  // terrain band 300 m out renders (103,110,104) and the ground slab
  // (177,170,164) — both effectively neutral — against an unlit source colour of
  // (98,136,105). Everything past ~200 m converges on one tone, which is most of
  // what reads as a flat daytime scene. A straight A/B at 0.35x moved the frame
  // 16.9/255 and gave the distance its colour back.
  //
  // CLEAR WEATHER ONLY. Rain, wet, overcast and fog each set their own haze
  // below and are authored to be murky; they keep exactly what they were given.
  // The FOG DENSITY tuner still multiplies on top, so the full wash is one
  // slider away.
  if (!wx.wet && !wx.overcast && !wx.fog) {
    G.frame.fogDensity = (G.frame.fogDensity || 0.0016) * CLEAR_FOG_SCALE;
  }
  const _wsm = LT.weatherSunMute != null ? LT.weatherSunMute : 1;
  const _mute = (f) => Math.max(0, 1 - (1 - f) * _wsm);
  if (wx.wet) {
    const _storm = wx.rain;
    // Heavier cloud cover in the rain; cap at 0.96 to let the shader still vary
    G._cloudBase = Math.min(0.96, G._cloudBase + (_storm ? 0.52 : 0.32));
    G.frameSky.cloud = G._cloudBase;
    G.frame.sunColor = G.frame.sunColor.map((v) => v * _mute(_storm ? 0.5 : 0.68));
    G.frameSky.sunColor = G.frameSky.sunColor.map((v) => v * _mute(_storm ? 0.65 : 0.80));
    G.frame.ambientSky = G.frame.ambientSky.map((v) => Math.min(1, v * (_storm ? 1.08 : 1.06)));
    G.frame.ambientGround = G.frame.ambientGround.map((v) => Math.min(1, v * (_storm ? 1.08 : 1.06)));
    // The distance fades to the SKY the sky shader paints, not the clear one.
    // Every lit backend greys its horizon under cloud (wgsl-chunks.js SKY:
    // horizonO = mix(horizon, greyH, smoothstep(0.5, 1, cloud) * 0.60), greyH a
    // daylight grey or, at night, the night lid); until 2026-10-04 this branch
    // left fogColor at the TOD's clear value, so wet/rain terrain faded to a
    // blue (or dusk-orange) haze that met a grey horizon in a seam. Same grey,
    // same weight, same cloud value the sky uploads.
    if (G.frame.fogColor && !twilightDeck) {
      const _ov = _smooth(0.5, 1.0, clamp(G.frameSky.cloud + (LT.cloudCover || 0), 0, 1)) * 0.60;   // + the CLOUD COVER offset applied below
      const _gH = isNightSession && G.frameSky.zenith && G.frameSky.horizon
        ? G.frameSky.zenith.map((v, i) => (v + G.frameSky.horizon[i]) * 1.25)
        : [0.58, 0.58, 0.60].map((v) => v * _weatherDaylightScale());
      G.frame.fogColor = G.frame.fogColor.map((v, i) => v + (_gH[i] - v) * _ov);
    }
    // Wet + overcast: lift exposure to keep the scene moody but readable — BUT a
    // wet NIGHT must stay dark (lifting it to 1.10 greys out the night and kills
    // the lamp-pool contrast), so dark sessions only get a whisker of lift.
    G.frame.exposure = isNightSession
      ? (G.frame.exposure != null ? G.frame.exposure : 0.90)   // keep the night base, never lift it
      : Math.max(G.frame.exposure != null ? G.frame.exposure : 1.0, _storm ? 1.03 : 1.00);
    // STORM: night keeps the near-black deck and visibility cost; day stays
    // overcast daylight (grey deck, readable exposure) — never a night sky.
    // Scales the rain look above, so a tuned rain preset carries into it.
    if (wx.storm) {
      G._cloudBase = Math.min(0.98, G._cloudBase + 0.10);
      G.frameSky.cloud = G._cloudBase;
      if (isNightSession) {
        G.frame.sunColor = G.frame.sunColor.map((v) => v * _mute(0.55));
        G.frameSky.sunColor = G.frameSky.sunColor.map((v) => v * _mute(0.6));
        G.frame.ambientSky = G.frame.ambientSky.map((v) => v * 0.82);
        G.frame.ambientGround = G.frame.ambientGround.map((v) => v * 0.80);
        if (G.frameSky.zenith) G.frame.skyZenith = G.frameSky.zenith = G.frameSky.zenith.map((v) => v * 0.7);
        if (G.frameSky.horizon) G.frame.skyHorizon = G.frameSky.horizon = G.frameSky.horizon.map((v) => v * 0.78);
        if (G.frame.fogColor) G.frame.fogColor = G.frame.fogColor.map((v) => v * 0.78);
        G.frame.fogDensity = (G.frame.fogDensity || 0.0016) * 2.2;
        G.frame.exposure *= 0.86;
      } else {
        _dayWetGreyDeck(G, 0.88);
        // STORM vs RAIN (survey: mean frame diff ~5/255): a storm deck is DARK slate, not
        // rain's light grey. Darken the deck (never below the day-storm luminance guard), cut ambient, thicken the haze.
        const _dk = (c) => c.map((v) => v * STORM_DECK_DARK);
        // Guarded like the night branch (#9061).
        if (G.frameSky.zenith) G.frame.skyZenith = G.frameSky.zenith = _dk(G.frameSky.zenith);
        if (G.frameSky.horizon) G.frame.skyHorizon = G.frameSky.horizon = _dk(G.frameSky.horizon);
        if (G.frame.fogColor) G.frame.fogColor = _dk(G.frame.fogColor);
        G.frame.sunColor = G.frame.sunColor.map((v) => v * _mute(0.50));
        G.frameSky.sunColor = G.frameSky.sunColor.map((v) => v * _mute(0.60));
        G.frame.ambientSky = G.frame.ambientSky.map((v) => Math.min(1, v * 0.80));
        G.frame.ambientGround = G.frame.ambientGround.map((v) => Math.min(1, v * 0.80));
        G.frame.fogDensity = (G.frame.fogDensity || 0.0016) * 2.6;
        G.frame.exposure = Math.max(G.frame.exposure != null ? G.frame.exposure : 1.0, 1.0);
      }
    } else if (!isNightSession) {
      // Rain/wet daytime: nudge the palette toward the same grey deck as dry
      // overcast so heavy cloud reads as daylight, not a blue dusk under grey fog.
      _dayWetGreyDeck(G, _storm ? 0.72 : 0.48);
    }
  } else if (wx.overcast) {
    // Dry but heavy grey cloud: flat, soft, shadow-light. No rain, dry grip.
    G._cloudBase = Math.min(0.90, G._cloudBase + 0.50);
    G.frameSky.cloud = G._cloudBase;
    G.frame.sunColor = G.frame.sunColor.map((v) => v * _mute(0.7));
    G.frameSky.sunColor = G.frameSky.sunColor.map((v) => v * _mute(0.8));
    G.frame.ambientSky = G.frame.ambientSky.map((v) => Math.min(1, v * 1.06));
    G.frame.ambientGround = G.frame.ambientGround.map((v) => Math.min(1, v * 1.06));
    G.frame.fogDensity = (G.frame.fogDensity || 0.0016) * (LT.overcastFogMul != null ? LT.overcastFogMul : 1.7);
    // Flatten the palette horizon to the grey deck — but a NIGHT overcast keeps
    // a night horizon (the fog branch's guard, below): the seven night-default
    // circuits run "default" too, and the 0.74 daylight grey under the sky's
    // night lid painted a ~0.85 grey band round a night race.
    if (G.raceTimeOfDay === "default") {
      G.frameSky.horizon = isNightSession ? [0.05, 0.05, 0.07]
        : [0.74, 0.73, 0.74].map((v) => v * _weatherDaylightScale());
      G.frame.skyHorizon = G.frameSky.horizon;
    }
    // A night session must stay dark under overcast too — same guard the wet/fog
    // branches use. Without it the 0.86/0.90 night exposure was forced up to 1.0,
    // greying out the night and killing lamp-pool contrast.
    const _ovcFloor = isNightSession ? 0.86 : 1.0;   // 0.86 = lowest night base: never lifts it
    if (G.frame.exposure == null || G.frame.exposure < _ovcFloor) G.frame.exposure = _ovcFloor;
    // Daytime overcast: grey the ZENITH too. Only the horizon was flattened above (and
    // only for "default"), so an explicit day kept the clear-sky blue overhead -- the
    // 52-circuit weather survey saw a saturated blue band under overcast on every track.
    if (!isNightSession && G.raceTimeOfDay !== "dusk" && G.raceTimeOfDay !== "dawn") {
      _dayWetGreyDeck(G, 0.85);
      // The distance haze must match the grey deck it now meets: the TOD's clear-sky
      // blue fog colour tinted far ground and towers blue under a grey sky.
      if (G.frame.fogColor) G.frame.fogColor = G.frame.fogColor.map((v, i) => v + (G.frameSky.horizon[i] - v) * 0.85);
    }
  } else if (wx.fog) {
    // Low-visibility mist: dense pale fog, muted sun, moderate cloud. No rain, dry grip.
    G.frameSky.cloud = Math.min(0.85, G._cloudBase + 0.35);
    const _fogMul = LT.fogWxMul != null ? LT.fogWxMul : FOG_WX_DEF_BOOST;
    // BAND (2026-10-15 weather survey + gallery D #2256): a bright clear-day base is
    // ~0.0008, so far towers read crisp under "fog" without a floor; a misty dawn base
    // (Spa 0.0043) under the per-track fogDensityMul ~2 was a white wall without a
    // ceiling. Clamp the EFFECTIVE density (divide the preset multiplier back out), both
    // ends scaled by the FOG BOOST knob (1 = no extra haze stays honest).
    // Divide out the SHIPPED multiplier, not the live one: the renderers multiply by the
    // live LT.fogDensityMul each frame, so the player's FOG DENSITY scales the clamped
    // band (ratio live/shipped) and survives every re-apply and a reload. Dividing the
    // live value made the clamp swallow the slider at the next applyRaceSettings.
    {
      const _sh = typeof LightStore !== "undefined" && LightStore.shipped ? LightStore.shipped("fogDensityMul") : undefined;
      const _dmv = typeof _sh === "number" ? _sh : LT.fogDensityMul;
      const _dm = _dmv > 0 ? _dmv : 1;
      const _k = _fogMul / FOG_WX_DEF_BOOST;
      const _eff = (G.frame.fogDensity || 0.0017) * _fogMul * _dm;
      G.frame.fogDensity = clamp(_eff, FOG_WX_MIN_DENSITY * _k, FOG_WX_MAX_DENSITY * _k) / _dm;
    }
    // A NIGHT fog must stay night — the same guard, for the same reason, as the
    // exposure floor below. This pale daylight grey is ~20x the night horizon
    // band ([0.04,0.03,0.06]) and fogWxMul has just boosted the density on the
    // line above, so on a dark session it laid a bright grey sheet across the
    // whole distance and grey-washed exactly the night the exposure guard exists
    // to protect. The night value is a dim cool murk — lifted well clear of the
    // near-black clear-night base ([0.015,0.017,0.035]) so the fog still reads as
    // fog and catches the lamp glow, nowhere near daylight. Density is untouched:
    // a night fog is every bit as THICK, it just is not bright. The default-mode
    // horizon flatten below reads the same `fc`, so it follows automatically.
    //
    // Dusk and dawn are the same mistake in colour: the midday grey at boosted
    // density laid a pale daylight wall against an orange or pink horizon. A
    // twilight fog is the horizon's own light, desaturated: its luminance with
    // the slight cool lift of the day grey, keeping 35 % of the horizon's hue.
    const _twl = G.raceTimeOfDay === "dusk" || G.raceTimeOfDay === "dawn";
    const _hz = G.frameSky.horizon;
    const fc = isNightSession ? [0.09, 0.10, 0.13]
      : _twl && _hz ? _twilightFog(_hz)
      : [0.74, 0.76, 0.78].map((v) => v * _weatherDaylightScale());
    G.frame.fogColor = fc;
    if (G.raceTimeOfDay === "default") { G.frameSky.horizon = fc.slice(); G.frame.skyHorizon = G.frameSky.horizon; }
    G.frame.sunColor = G.frame.sunColor.map((v) => v * _mute(0.6));
    G.frameSky.sunColor = G.frameSky.sunColor.map((v) => v * _mute(0.7));
    G.frame.ambientSky = G.frame.ambientSky.map((v) => Math.min(1, v * 1.05));
    G.frame.ambientGround = G.frame.ambientGround.map((v) => Math.min(1, v * 1.05));
    // Lift for visibility in the murk — but a NIGHT fog must stay night: forcing
    // 1.08 over the 0.86-0.90 night base (+25%) grey-washed the dark and killed
    // the lamp-glow-in-fog mood. Dark sessions get a smaller floor.
    // Twilight keeps its own exposure (dusk 1.03, dawn 1.08): the 1.08 day floor
    // lifted a dusk fog brighter than a clear dusk.
    const _fogFloor = isNightSession ? 0.95 : _twl ? 1.03 : 1.08;
    if (G.frame.exposure == null || G.frame.exposure < _fogFloor) G.frame.exposure = _fogFloor;
    // Daytime fog: same -- the zenith stayed clear-sky blue above a grey wall of fog.
    if (!isNightSession && !_twl) {
      _dayWetGreyDeck(G, 0.85);
      // Seamless: the sky horizon IS the fog colour (default TOD already does it above).
      G.frameSky.horizon = fc.slice(); G.frame.skyHorizon = G.frameSky.horizon;
    } else if (_twl && G.frameSky.zenith) {
      // Twilight fog (#2257): a saturated clear-dawn zenith sat over the pale fog bank
      // with a hard seam. Horizon = fog colour; the zenith keeps 15 % of its hue.
      G.frameSky.zenith = G.frameSky.zenith.map((v, i) => v + (fc[i] - v) * 0.85);
      G.frameSky.horizon = fc.slice();
      G.frame.skyZenith = G.frameSky.zenith; G.frame.skyHorizon = G.frameSky.horizon;
    }
  } else {
    G.frameSky.cloud = G._cloudBase;
    // Guarantee frame.exposure always has a value (default = 1.0 if nothing set above)
    if (G.frame.exposure == null) G.frame.exposure = 1.0;
  }
  {
    let gm = 0;
    if (G.raceTimeOfDay === "dawn") gm = 0.40;
    else if (G.raceTimeOfDay === "dusk") gm = 0.22;
    else if (isNightSession) gm = 0.16;
    if (wx.wet) gm = Math.max(gm, wx.storm ? 0.30 : wx.rain ? 0.18 : 0.12);
    else if (wx.overcast) gm = Math.max(gm, 0.34);
    // Fog sits above the shaders' heavy-mist fill gate (1.1-1.5 x MIST DENSITY), so
    // fog reads close in on every circuit (Bryce 2026-10-21: "thicker close in").
    // A NIGHT fog keeps round 1's lighter mist (0.58): the heavy fill caught the
    // lamp glow and lifted night fog again (Monaco 50 -> 57); Bryce pulled it back.
    else if (wx.fog) gm = Math.max(gm, isNightSession ? 0.58 : 0.9);
    const _mb = G.track && G.track.def ? _trackAtmoBias(G.track.def) : 0;   // +overcast/humid, -arid
    gm *= 1.0 + clamp(_mb, -0.6, 0.6) * 0.5;
    G.frame.groundMist = clamp(gm, 0, wx.fog && !isNightSession ? 0.9 : 0.7);
  }
  // Live lighting-tuner overrides on the CONDITION-derived values
  // Re-derived fresh from the branch values every call (applyRaceSettings re-runs
  // whenever one of these knobs changes — see APPLY_RACE_IDS), so they never
  // compound. All default to a no-op.
  {
    // SUN / MOON WARMTH — white-balance the final direct key colour.
    const st = LT.sunTemp || 0;
    if (st && G.frame.sunColor) {
      const sr = 1 + Math.max(0, -st) * 0.18 - Math.max(0, st) * 0.12;
      const sb = 1 - Math.max(0, -st) * 0.30 + Math.max(0, st) * 0.20;
      G.frame.sunColor = [G.frame.sunColor[0] * sr, G.frame.sunColor[1] * (1 - Math.abs(st) * 0.02), G.frame.sunColor[2] * sb];
    }
    // SUN ELEVATION / AZIMUTH offset — rebuild sunDir from the default direction.
    if ((LT.sunElev || LT.sunAzim) && G.frame.sunDir) {
      const d = G.frame.sunDir;
      let el = Math.asin(clamp(d[1], -1, 1)) + (LT.sunElev || 0) * Math.PI / 180;
      let az = Math.atan2(d[0], d[2]) + (LT.sunAzim || 0) * Math.PI / 180;
      el = clamp(el, -1.54, 1.54);
      const ce = Math.cos(el);
      // el/az are already locals, so this may rewrite `d` when it is _sunDir.
      _sunDir[0] = ce * Math.sin(az); _sunDir[1] = Math.sin(el); _sunDir[2] = ce * Math.cos(az);
      G.frame.sunDir = _sunDir; G.frameSky.sunDir = _sunDir;
    }
    // CLOUD COVER offset (also drives cloud shadows via uCloudCover).
    if (LT.cloudCover) G.frameSky.cloud = clamp((G.frameSky.cloud != null ? G.frameSky.cloud : 0) + LT.cloudCover, 0, 1);
    // MOON BRIGHTNESS.
    if (G.frameSky.moon) G.frameSky.moon *= LT.moonBright;
    // CITY SKYGLOW (fresh array — never mutate the palette in place).
    if (G.frameSky.cityGlow && LT.cityGlowMul !== 1) G.frameSky.cityGlow = G.frameSky.cityGlow.map((v) => v * LT.cityGlowMul);
    const at = LT.ambTemp || 0, ab = LT.ambBalance || 0;
    if ((at || ab) && G.frame.ambientSky && G.frame.ambientGround) {
      const ar = 1 + Math.max(0, -at) * 0.16 - Math.max(0, at) * 0.10;
      const ag = 1 - Math.abs(at) * 0.02;
      const abb = 1 - Math.max(0, -at) * 0.24 + Math.max(0, at) * 0.16;
      const skyG = 1 + Math.max(0, ab) * 0.5, grdG = 1 + Math.max(0, -ab) * 0.5;
      G.frame.ambientSky = [G.frame.ambientSky[0] * ar * skyG, G.frame.ambientSky[1] * ag * skyG, G.frame.ambientSky[2] * abb * skyG];
      G.frame.ambientGround = [G.frame.ambientGround[0] * ar * grdG, G.frame.ambientGround[1] * ag * grdG, G.frame.ambientGround[2] * abb * grdG];
    }
    const _sat = LT.skyColorSat != null ? LT.skyColorSat : 1;
    if (_sat !== 1) {
      if (G.frameSky.zenith)  G.frameSky.zenith  = satAdjust(G.frameSky.zenith, _sat);
      if (G.frameSky.horizon) G.frameSky.horizon = satAdjust(G.frameSky.horizon, _sat);
      G.frame.skyZenith  = G.frameSky.zenith;
      G.frame.skyHorizon = G.frameSky.horizon;
    }
    // At low sun the sky can be orange behind an almost grey cloud bank.
    // Use the final deck after storm darkening, solar rotation and cloud
    // offsets, so distant silhouettes fade toward the visible horizon.
    // FOG COLOUR SATURATION and the shader's fog tint still apply on top.
    if (twilightDeck && G.frameSky.horizon && G.frame.fogColor) {
      const day = _smooth(0.35, 0.60, G.frameSky.sunDir[1] * 1.4);
      const light = 0.35 + 0.65 * day;
      const sheet = 0.60 * _smooth(0.5, 1, G.frameSky.cloud);
      G.frame.fogColor = G.frameSky.horizon.map((v, i) => v + ((i === 2 ? 0.60 : 0.58) * light - v) * sheet);
    }
    const _fsat = LT.fogColorSat != null ? LT.fogColorSat : 1;
    if (_fsat !== 1 && G.frame.fogColor) G.frame.fogColor = satAdjust(G.frame.fogColor, _fsat);
  }
  // Save base ambient + exposure so the lightning system can restore them each
  // frame. Exposure matters: the flash SETS frame.exposure from this base — the
  // old `frame.exposure +=` compounded ~+1.65 per strike and never restored, so
  // every strike left the whole scene permanently brighter (a stormy race washed
  // out to white over a few minutes).
  if (typeof Snow < "u") Snow.sky(G, isNightSession);   // the snow deck, before the lightning base is saved (js/fx/snow.js, lazy)
  G._ltBase = {
    ambientSky:    G.frame.ambientSky.slice(),
    ambientGround: G.frame.ambientGround.slice(),
    exposure:      G.frame.exposure != null ? G.frame.exposure : 1.0,
  };
  // Arm lightning timing — but only when no countdown is already pending:
  // applyRaceSettings re-runs on EVERY tuner drag tick for the APPLY_RACE_IDS
  // knobs, and re-arming there kept lightning from firing while a sun/ambient
  // slider was being dragged in the rain.
  if (!(G._ltNextT > 0)) { G._ltFlash = 0; G._ltNextT = 0; }   // a strike window opens at clock 0 — Storm.strikeIn is seeded, never Math.random (peers/replays agree)
  // Resolve the prop-emissive ramp NOW, not only on the next rendered frame:
  // stars/moon/ambient above land synchronously, and a read between a night→day
  // rebuild and the first day frame used to pair the day sky with the night's
  // floodEmit (qatar-foundation.spec, 2026-10-05: day 0.0858 == night 0.0858).
  G._lastFloodEmit = floodEmit(G.frame && G.frame.sunDir ? G.frame.sunDir[1] : null);
}

// Prop emissive (lit windows / signage / neon) — how strongly the buildings
// glow after dark. A full night session goes to full emissive REGARDLESS of the
// palette's sun elevation: many night palettes keep the sun above the horizon
// for the sky glow (sunY≈0.25), which would pin an elevation ramp near 0.10 and
// leave the glowing-glass towers reading as dark boxes. Dusk/dawn ramp by the
// (genuinely low) sun elevation; day stays dark. min(1): glsl-lit.js mix()
// EXTRAPOLATES past 1. The ONE formula: game.js's frame and the resolve above.
// The twilight factor peaks at 0.05 + 0.58 = 0.63, so its 0.70 cap never binds.
function floodEmit(sunY) {
  const tod = G.raceTimeOfDay;
  const night = M4.isNight(tod, G.track && G.track.def);
  if (sunY == null) sunY = night ? -1 : 1;
  return Math.min(1, LT.floodEmitMul * (night ? 0.78
    : (tod === "dusk" || tod === "dawn") ? Math.min(0.70, 0.05 + 0.58 * Math.max(LT.twilightFloor ?? 0.30, clamp(1 - sunY * (LT.twilightRamp ?? 6), 0, 1)))
    : 0));
}

// Daytime wet weather: blend the sky palette toward the dry-overcast grey deck
// (same targets as the overcast branch) so rain/storm never reads as night.
// Share of the circuit palette's sky blended into an explicit day sky.
const DAY_PAL_BLEND = 0.5;
// Day-storm deck/haze brightness vs rain's (1 = same as rain).
const STORM_DECK_DARK = 0.86;
// Match the sky shaders' non-night available-light factor. Weather resolves
// before the tuner rotates sunDir, so evaluate that same final elevation here
// without mutating the direction (and without applying the offset twice).
// The 0.35 floor is an authored twilight radiance, not a physical sky model;
// ordinary high-sun day stays at 1. Night uses its separate lid throughout.
function _weatherDaylightScale() {
  const d = G.frame.sunDir || G.frameSky.sunDir;
  const el = clamp(Math.asin(clamp(d ? d[1] : 1, -1, 1)) + (LT.sunElev || 0) * Math.PI / 180, -1.54, 1.54);
  const sunE = clamp(Math.sin(el) * 1.4, 0, 1);
  return 0.35 + 0.65 * _smooth(0.35, 0.60, sunE);
}
function _dayWetGreyDeck(G, mix) {
  if (!G.frameSky.zenith || !G.frameSky.horizon || mix <= 0) return;
  const w = clamp(mix, 0, 1);
  const light = _weatherDaylightScale();
  const deckZ = [0.58, 0.60, 0.64].map((v) => v * light);
  const deckH = [0.74, 0.73, 0.74].map((v) => v * light);
  G.frameSky.zenith = G.frameSky.zenith.map((v, i) => v + (deckZ[i] - v) * w);
  G.frameSky.horizon = G.frameSky.horizon.map((v, i) => v + (deckH[i] - v) * w);
  G.frame.skyZenith = G.frameSky.zenith;
  G.frame.skyHorizon = G.frameSky.horizon;
}

// The sky shader's smoothstep, for the overcast horizon weight above.
function _smooth(a, b, x) {
  const t = Math.min(1, Math.max(0, ((x != null ? x : 0) - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
// Twilight fog colour from the horizon: luminance with the day grey's cool
// lift ([0.74,0.76,0.78] is 1 : 1.03 : 1.05), mixed 35 % back toward the hue.
function _twilightFog(h) {
  const y = 0.2126 * h[0] + 0.7152 * h[1] + 0.0722 * h[2];
  const g = [y, y * 1.02, y * 1.05];
  return g.map((v, i) => v + (h[i] - v) * 0.35);
}

// Per-track sun AZIMUTH bias
// Apply a per-track azimuth (compass) bias to an authored sun direction as a TRUE
// XZ ROTATION — the same idiom the default-mode block below uses on _pal.sunDir.
// Folding the bias straight into x and then V3.norm-ing the result is NOT that:
// adding a scalar to x changes |v|, so normalising rescales y as well and a knob
// documented as HORIZONTAL silently moves the sun's ELEVATION. Measured on the
// shipped bias tables: Spa's DAY sun sinks 42.96° -> 30.28° while Bahrain's
// rises to 53.34° — a 23° elevation spread across the roster — and Qatar's DUSK
// sun climbs 10.37° -> 18.36°, right out of the "close to the deck" golden hour
// its branch is written for. `xBias` sets the compass angle; the elevation stays
// at the branch's authored base (dawn 6.71°, dusk 10.37°, day 42.96°). Holding
// y AND the horizontal length |xz| fixed is what makes a rotation a rotation.
// Published sun direction. _sunDirAz and the sunElev/sunAzim offset both write
// this same array; callers read its components before the next write.
const _sunDir = [0, 0, 0];
function _sunDirAz(base, xBias) {
  const az = Math.atan2(base[0] + xBias, base[2]);   // the compass angle, as shipped
  const h  = Math.hypot(base[0], base[2]);           // authored horizontal length — preserved
  const x = h * Math.sin(az), y = base[1], z = h * Math.cos(az);
  const l = Math.hypot(x, y, z) || 1;               // V3.norm, without a fresh array
  _sunDir[0] = x / l; _sunDir[1] = y / l; _sunDir[2] = z / l;
  return _sunDir;
}

// Specific well-known circuits first (highest priority) — module const, not a
// per-call literal: _trackAtmoBias runs several times per applyRaceSettings.
const _ATMO_BIAS = {
    // Notoriously overcast / changeable
    spa:        0.85,
    silverstone: 0.70,
    zandvoort:  0.60,
    interlagos: 0.55,
    // High-altitude / hazy
    mexico:    -0.10,
    // Crisp mountain air
    redbull:    0.10,
    // Mediterranean / sunny
    monaco:    -0.25,
    imola:     -0.20,
    // Asian circuits — moderate humidity but generally good visibility
    suzuka:     0.05,
    shanghai:   0.15,
    // Street circuits in sunny climates
    baku:      -0.10,
    jeddah:    -0.20,
    singapore:  0.10,   // humid but the night keeps it dark regardless
    vegas:     -0.30,   // desert night, very clear
    miami:     -0.05,
    madrid:    -0.15,
    montreal:   0.20,
    albert_park: 0.05,
    // Pure desert / very clear skies
    bahrain:   -0.50,
    qatar:     -0.55,
    abudhabi:  -0.45,
    cota:       0.10,
    hungaroring: 0.15,
};
function _trackAtmoBias(def) {
  if (!def) return 0;
  if (_ATMO_BIAS[def.id] !== undefined) return _ATMO_BIAS[def.id];
  // Fall back to theme
  if (def.theme === "desert") return -0.45;
  if (def.theme === "street_night") return -0.10;
  return 0;
}
// MENU LAMP PRE-BAKE (scheduleFlybyTrack): the lamp half of applyRaceSettings
// for the menu-built track and the chosen time/weather — the same resolved LT,
// the same _lights array, the same forTrack key — started as a sliced job
// (LampBake.prebake) so the sync forTrack on the RACE! tap is a cache hit.
// Returns step(ms) (true when done) or null when the session bakes nothing.
function prebakeLamps() {
  if (!G.track || !G.gfx || !G.gfx.hasLampBake) return null;
  _tune();
  if (!(isFloodActiveSession() || LT.floodDay > 0) || !(LT.lampBake > 0) || LT.tailLightEmit > 0) return null;
  if (!G.track._lights || !G.track._lights.length) G.track._lights = buildTrackLights(G.track);
  return LampBake.prebake(G.track, G.track._lights, LT.lampNearClamp, LampBake.budget(G.gfx));
}
return { applyRaceSettings, weatherStyle, eyeGain, prebakeLamps, floodEmit, tick, wxBlend, arcState: () => _arc && _arc.state(), WX_BLEND_S };
}

return { create };
})();
