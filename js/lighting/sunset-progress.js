/* Apex 26 — SunsetProgress: the SUNSET → NIGHT arc (#13589), pure maths only.
 * A long race starts at golden dusk and ends under floodlights: race progress
 * moves one arc fraction t from the DUSK snapshot (t = 0, lap 1) to the NIGHT
 * snapshot (t = 1, reached at NIGHT_AT of the distance, the last third at night).
 * The floods switch on once, when the sun drops below SWITCH_ON_SUN_Y.
 *
 * Visual only: nothing here reads a car, the track temperature or the physics,
 * and the arc is solo-only (a VS FRIEND room would need it carried in the lobby).
 * The two snapshots are whatever Atmosphere.applyRaceSettings resolves for
 * "dusk" and "night" on this circuit, so the arc reuses the shipped presets;
 * this file never owns a colour. It also holds the stored opt-in. Wiring (the
 * RACE SETTINGS TIME row, per-lap apply) is #13589's second PR. Loaded LAZY with the race session (tools/manifest.cjs). */
const SunsetProgress = (function () {
  "use strict";

  /** The RACE SETTINGS TIME id the menu will offer; G.raceTimeOfDay stays "dusk". */
  const TIME_ID = "sunset";
  const LABEL = "SUNSET → NIGHT";
  /** localStorage key (store prefixes apex26.). */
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
  /** Frame fields blended between the two snapshots (scalars or RGB arrays). */
  const FIELDS = Object.freeze([
    "zenith", "horizon", "sunColor", "skySunColor", "ambientSky", "ambientGround",
    "fogColor", "fogDensity", "exposure", "stars", "moon", "cloudBase",
  ]);

  const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
  const smooth = (t) => t * t * (3 - 2 * t);
  const lerp = (a, b, t) => a * (1 - t) + b * t;   // exact at both ends: t = 1 is the night snapshot itself

  /** Arc fraction from race progress. lapsDone counts completed laps plus the
   * fraction of the current one (0 on lap 1's start). A bad target reads dusk. */
  function progress(lapsDone, lapsTarget) {
    const n = Number(lapsTarget), d = Number(lapsDone);
    if (!(n > 0) || !Number.isFinite(d)) return 0;
    return clamp01(d / n / NIGHT_AT);
  }

  /** Sun elevation along the arc: eased so the sun lingers at golden hour and
   * slides fastest through sunset, the way a real one reads from the ground. */
  function sunY(t) { return lerp(DUSK_SUN_Y, NIGHT_SUN_Y, smooth(clamp01(t))); }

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

  /** Shadow length factor relative to the dusk sun (1 at dusk, grows as the
   * sun lowers, capped at 4×; 0 once the sun is below the horizon). */
  function shadowLen(t) {
    const y = sunY(t);
    if (y <= 0) return 0;
    return Math.min(4, (DUSK_SUN_Y / y));
  }

  function mixValue(a, b, t) {
    if (Array.isArray(a) && Array.isArray(b) && a.length === b.length) return a.map((v, i) => lerp(v, b[i], t));
    if (typeof a === "number" && typeof b === "number") return lerp(a, b, t);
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
   * no replay). Every fixed time of day is untouched. */
  function applies(o) {
    const s = o || {};
    return !!s.enabled && s.tod === "dusk" && !s.netRoom && !s.timeTrial && !s.replay;
  }

  /** The stored opt-in (G.store: get(key, def) / set(key, v)). It lives here,
   * not in the eager race-settings.js: the menu row (second PR) calls these. */
  const enabled = (store) => !!(store && store.get(STORE_KEY, false));
  function setEnabled(store, v) { if (store) store.set(STORE_KEY, !!v); return enabled(store); }

  return Object.freeze({
    TIME_ID, LABEL, STORE_KEY, NIGHT_AT, DUSK_SUN_Y, NIGHT_SUN_Y, SWITCH_ON_SUN_Y, SWITCH_OFF_SUN_Y, FIELDS,
    progress, sunY, switchOnT, floodsOn, shadowLen, blend, applies, enabled, setEnabled,
  });
})();
