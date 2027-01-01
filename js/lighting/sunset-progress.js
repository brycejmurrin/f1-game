/* Apex 26 — SunsetProgress: the SUNSET → NIGHT arc (#13589).
 * Race progress drives arc fraction t from the DUSK snapshot (lap 1) to NIGHT
 * (at NIGHT_AT of the distance). Pure helpers (progress, blend, applies) are
 * maths-only; drive() reads G.frame / G.frameSky for dusk|night snapshots and
 * writes the blended look back each tick (Atmosphere's lazy hook).
 * Floods switch once when the sun drops below SWITCH_ON_SUN_Y. Solo GP + stored
 * opt-in only (race-settings, frame.floodHold, FrameLights). LAZY:
 * tools/manifest.cjs. */
const SunsetProgress = (function () {
  "use strict";

  /** The RACE SETTINGS TIME id the menu will offer; G.raceTimeOfDay stays "dusk". */
  const TIME_ID = "sunset";
  const LABEL = "SUNSET → NIGHT";
  /** The opt-in's store key (apex26.sunsetArc): the RACE SETTINGS TIME row writes it
   * (js/race/race-settings.js); registered in SaveSchemaRegistry. */
  const STORE_KEY = "sunsetArc";
  /** Share of the race distance at which full night is reached. */
  const NIGHT_AT = 2 / 3;
  /** Sun elevation (unit sunDir.y) at the two ends of the arc. Dusk matches the
   * shipped dusk sunDir [0.50, 0.10, 0.22] normalised; night sits below the horizon. */
  const DUSK_SUN_Y = 0.18;
  const NIGHT_SUN_Y = -0.12;
  /** The floods snap on below this sun elevation and only go off again above
   * SWITCH_OFF_SUN_Y (hysteresis: a sun that never rises never flickers them). */
  const SWITCH_ON_SUN_Y = 0.04;
  const SWITCH_OFF_SUN_Y = 0.07;
  // The weather fade samples its destination after each moving sunset tick.
  // Restore these weights from the arc, never from the last partial fade.
  const skyWeights = ["rainBand", "stormFront", "dampAir", "stratus", "fogBank", "firstLight", "lastLight"];
  const skyFields = ["zenith", "horizon", "stars", "moon", "cloud", "cityGlow", ...skyWeights];
  /** Frame fields blended between the two snapshots (scalars or RGB arrays). */
  const FIELDS = Object.freeze([
    "zenith", "horizon", "sunColor", "skySunColor", "ambientSky", "ambientGround",
    "fogColor", "fogDensity", "exposure", "stars", "moon", "cloud", "cityGlow", "groundMist",
    ...skyWeights,
  ]);

  const { clamp01, lerp } = M4, smooth = M4.smoothstep;

  /** Arc fraction from race progress. lapsDone counts completed laps plus the
   * fraction of the current one (0 on lap 1's start). A bad target reads dusk. */
  function progress(lapsDone, lapsTarget) {
    const n = Number(lapsTarget), d = Number(lapsDone);
    if (!(n > 0) || Number.isNaN(d)) return 0;
    if (d === Infinity) return 1;   // a finished race reads night, not dusk
    if (!Number.isFinite(d)) return 0;
    return clamp01(d / n / NIGHT_AT);
  }

  /** Sun elevation along the arc: eased so the sun lingers at golden hour and
   * slides fastest through sunset, the way a real one reads from the ground. */
  function sunY(t) {
    const k = clamp01(t);
    return k >= 1 ? NIGHT_SUN_Y : lerp(DUSK_SUN_Y, NIGHT_SUN_Y, smooth(k));   // exact at the night end
  }

  /** Arc fraction at which the floods switch on (sunY crosses SWITCH_ON_SUN_Y). */
  function switchOnT() {
    let lo = 0, hi = 1;
    for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (sunY(m) > SWITCH_ON_SUN_Y) lo = m; else hi = m; }
    return hi;
  }

  /** Floods on? wasOn carries the last answer so a sun hovering at the
   * threshold switches them once, not every frame. */
  function floodsOn(y, wasOn) {
    if (!Number.isFinite(y)) return !!wasOn;
    return wasOn ? y <= SWITCH_OFF_SUN_Y : y < SWITCH_ON_SUN_Y;
  }

  /** Floods on at arc t with no history: a rewind (LapRetry, a restart) has no
   * honest wasOn to carry, so it recomputes from the descending sun alone. */
  function floodsAt(t) { return sunY(t) < SWITCH_ON_SUN_Y; }

  /** Shadow length factor relative to the dusk sun (1 at dusk, grows as the
   * sun lowers, capped at 4×), faded to 0 over the last SHADOW_FADE_Y of sun
   * height so the shadows thin out at the horizon instead of vanishing at once. */
  const SHADOW_FADE_Y = 0.03;
  function shadowLen(t) {
    const y = sunY(t);
    if (y <= 0) return 0;
    return Math.min(4, DUSK_SUN_Y / y) * smooth(clamp01(y / SHADOW_FADE_Y));
  }

  function mixValue(a, b, t) {
    // t = 1 hands back the night value itself (lerp is a + (b - a)·t, off by an ulp there).
    if (Array.isArray(a) && Array.isArray(b) && a.length === b.length) return a.map((v, i) => (t >= 1 ? b[i] : lerp(v, b[i], t)));
    if (typeof a === "number" && typeof b === "number") return t >= 1 ? b : lerp(a, b, t);
    return t < 0.5 ? a : b;   // a field only one side has: hold it, then hand over at the midpoint
  }

  /** Blend two frame snapshots ({zenith, horizon, …, exposure}) at arc t. The
   * sky and exposure follow the eased sun, so they match sunY(t). Pure: the
   * inputs are never written. A field missing from both stays missing. */
  function blend(dusk, night, t) {
    const k = smooth(clamp01(t)), out = {};
    for (const f of FIELDS) {
      const a = dusk ? dusk[f] : undefined, b = night ? night[f] : undefined;
      if (a === undefined && b === undefined) continue;
      out[f] = a === undefined ? b : b === undefined ? a : mixValue(a, b, k);
    }
    out.sunY = sunY(t);
    return out;
  }

  /** Solo-only gating: the arc runs only when the setting is on, the session
   * starts at dusk, and it is a solo race (no VS FRIEND room, no time trial,
   * no replay or qualifying: a replay re-renders at whatever lighting the frame
   * holds; qualifying stays at plain dusk while the stored pick is kept —
   * #14560). Every fixed time of day is untouched. */
  function applies(o) {
    const s = o || {};
    return !!s.enabled && s.tod === "dusk" && !s.netRoom && !s.timeTrial && !s.replay && !s.qualifying;
  }

  /* The race driver (Atmosphere hands it its body and _ltBaseInto). apply() resolves the
   * circuit's NIGHT look (once per circuit|weather in a race, afresh before one, and again when a
   * light setting changed since: the edit lands on the DUSK profile, so it is carried over), then its
   * DUSK look, and writes the blend for the player's distance; false = the arc does not
   * apply (Atmosphere then runs the plain body). tick() re-blends every ARC_STEP (true =
   * it wrote; a weather fade re-aims at that write, and forces one as it ends). The
   * floods stay dark (frame.floodHold, FrameLights) until the switch-on, then warm up.
   * A paused race (the photo studio) never ticks, so the arc holds where it stopped. */
  const ARC_STEP = 0.004;   // ~250 writes a race: smooth, never a re-blend every frame
  const nights = new Map();   // circuit|weather -> { base, sig, snap }: module-level, so a new driver reuses it
  function drive(G, deps) {
    let st = null;   // { dusk, night, dir, t, floods }
    const racing = () => G.state === "race" || G.state === "count";
    const snap = () => {
      const f = G.frame, s = G.frameSky, c = (v) => (Array.isArray(v) ? v.slice() : v);
      const snapshot = { zenith: c(s.zenith), horizon: c(s.horizon), sunColor: c(f.sunColor), skySunColor: c(s.sunColor), ambientSky: c(f.ambientSky),
        ambientGround: c(f.ambientGround), fogColor: c(f.fogColor), fogDensity: f.fogDensity, exposure: f.exposure, stars: s.stars, moon: s.moon,
        cloud: s.cloud, groundMist: f.groundMist, cityGlow: c(s.cityGlow) || [0, 0, 0] };   // no dome at dusk: black, so it fades in, not pops (#14646)
      for (const k of skyWeights) snapshot[k] = s[k];
      return snapshot;
    };
    const arcT = () => {   // 0 outside a race: a menu or flyby never reads the last race's distance
      const p = G.player, tr = G.track;
      return racing() && p && tr && tr.total > 0 ? progress(Math.max(0, +p.prog || 0) / tr.total, G.lapsTarget) : 0;
    };
    function write(t) {
      const b = blend(st.dusk, st.night, t), f = G.frame, s = G.frameSky;
      for (const k of ["sunColor", "ambientSky", "ambientGround", "fogColor", "fogDensity", "exposure", "groundMist"]) if (b[k] !== undefined) f[k] = b[k];
      for (const k of skyFields) if (b[k] !== undefined) s[k] = b[k];
      if (b.skySunColor) s.sunColor = b.skySunColor;
      f.skyZenith = s.zenith; f.skyHorizon = s.horizon;
      const d = st.dir, y = b.sunY, h = Math.sqrt(1 - y * y), l = Math.hypot(d[0], d[2]) || 1;   // the dusk azimuth at the arc's height
      f.sunDir = s.sunDir = [d[0] / l * h, y, d[2] / l * h];
      if (G._ltBase) deps.ltBaseInto(G._ltBase, f);
      // A rewind (a restart) has no honest history: recompute from the sun alone.
      st.floods = st.t == null || t < st.t ? floodsAt(t) : floodsOn(y, st.floods);
      st.t = t; f.floodHold = !st.floods;
    }
    function apply() {
      if (!G.track || !G.track.def) return false;
      const np = G.netPlay, rr = G.realRace;
      if (!applies({ enabled: true, tod: G.raceTimeOfDay, netRoom: !!deps.room?.friend || !!(np && np.active()), timeTrial: !!G.timeTrial, replay: !!(rr && rr.isActive()), qualifying: G.session === "quali" })) return false;
      const key = G.track.def.id + "|" + G.raceWeather;
      if (!racing()) nights.clear();
      deps.tune();
      const LT = LightTune.LT, now = {}, edits = {};   // now: the dusk knobs as they resolve now; edits = moved since this race first lit this weather
      for (const d of LightTune.TUNE_DEFS) now[d.id] = LT[d.id];
      let n = nights.get(key);
      // A knob back at its shipped value (RESET) is no edit: the night keeps its own.
      if (n) for (const id in now) if (now[id] !== n.base[id] && now[id] !== LightStore.shipped(id)) edits[id] = now[id];
      const sig = JSON.stringify(edits);
      if (!n || n.sig !== sig) {
        const tod = (v) => { G.raceTimeOfDay = v; };   // the night pass runs the body as a night session
        // It holds the lamp set (never a rebuild on a slider tick) and lays the edits over the night profile.
        const tune = () => { deps.tune({ holdRebuild: true }); Object.assign(LT, edits); };
        tod("night");
        try { deps.body(tune); nights.set(key, n = { base: n ? n.base : now, sig, snap: snap() }); } finally { tod("dusk"); }
      }
      deps.body();
      st = { dusk: snap(), night: n.snap, dir: G.frame.sunDir.slice(), t: st && st.t, floods: !!(st && st.floods) };
      write(arcT());
      return true;
    }
    function tick(force) {
      if (!st) return false;
      const t = arcT(), due = !!force || Math.abs(t - st.t) >= ARC_STEP || (t >= 1) !== (st.t >= 1);
      if (due) write(t);
      return due;
    }
    return { apply, tick, state: () => st && { t: st.t, sunY: G.frame.sunDir[1], floods: st.floods } };
  }

  return Object.freeze({
    TIME_ID, LABEL, STORE_KEY, NIGHT_AT, DUSK_SUN_Y, NIGHT_SUN_Y, SWITCH_ON_SUN_Y, SWITCH_OFF_SUN_Y, FIELDS,
    progress, sunY, switchOnT, floodsOn, floodsAt, shadowLen, blend, applies, drive,
  });
})();
