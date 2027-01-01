/* Apex 26 — AdaptiveAssists: step DRIVING HELP down after clean laps and back
   up after incidents. Writes only the existing drivingHelp setting; a given
   assist level keeps the same ROAD_FOLLOW and the same physics. */
const AdaptiveAssists = (function () {
  "use strict";

  const HELP = { low: 1, med: 5, high: 9 };
  const ORDER = ["low", "med", "high"];
  const TOAST = { low: "LOW", med: "MEDIUM", high: "HIGH" };
  const CLEAN_LAPS = 3;
  const INCIDENTS_UP = 2;
  const CORNER_K = 0.004;     // |kCur| above this is mid-corner: hold the step
  const SPIN_DEG = 60;
  const RECOVERED_DEG = 30;
  // Real m/s sideways, at every PACE: a nudge at rest and the flat -5 m/s reverse crawl do not scale with it.
  const SPIN_MIN_VLAT = 4;
  // vStd m/s forward before an incident closes. Above the vStd 3 under which game.js ticks rescueT on a car
  // pulling away, so a spin that ends stopped or backwards counts once at every PACE.
  const ROLLING_V = 5;
  const OFF_T = 0.5;

  let G = null;
  let applying = false;
  let cleanStreak = 0;
  let lapIncidents = 0;
  let incidentOpen = false;
  let pending = 0;            // -1 step down, +1 step up, 0 none
  let lastLap = null;

  function store() { return G && G.store; }
  function enabled() {
    const st = store();
    return !!(st && st.get("assistsAdaptive", false) === true);
  }
  function standardDaily() {
    const d = G && G.daily && G.daily.current && G.daily.current();
    return !!(d && d.class === "standard");
  }
  /** A live LEARN drill. Half of them run as a Time Trial session, so G.practice alone cannot tell; it is read first
      because DrillRegistry is LAZY_LEARN, and a race must not make the host. */
  function drilling() { return !!(G && G.practice && typeof DrillRegistry !== "undefined" && (DrillRegistry.thumbHostBusy() || DrillRegistry.registryHostBusy(G))); }
  function held() { return standardDaily() || drilling(); }
  function helpBand(v) {
    const n = +v;
    if (!(n > 1)) return "low";
    if (n <= 3) return "low";
    if (n <= 7) return "med";
    return "high";
  }
  function toastOf(band) { return "Driving help: " + (TOAST[band] || "LOW"); }
  function midCorner(c) {
    return !!(c && Math.abs(c.kCur || 0) > CORNER_K);
  }
  function rolling(c) {
    const v = c.speed || 0;
    return (G && G.pace ? G.pace.vStd(v) : v) > ROLLING_V;
  }
  /** Body slip angle in degrees from the live car (the drills' physOf formula). */
  function slipAngle(c) {
    return Math.abs(Math.atan2(c.vLat || 0, Math.max(1, c.speed || 0))) * 180 / Math.PI;
  }
  function spinning(c) {
    if (!c) return false;
    if (c.wrongWay) return true;
    if ((c.rescueT || 0) > 0) return true;
    return Math.abs(c.vLat || 0) >= SPIN_MIN_VLAT && slipAngle(c) >= SPIN_DEG;
  }
  function offTrack(c) {
    if (!c) return false;
    if (c.offCut) return true;
    return !!(c.offroad && (c.offT || 0) > OFF_T);
  }
  function recovered(c) {
    return c && rolling(c) && !c.offroad && !c.wrongWay && !((c.rescueT || 0) > 0) && slipAngle(c) < RECOVERED_DEG && !c.offCut;
  }

  function applyBand(band) {
    const st = store();
    if (!st || HELP[band] == null) return false;
    applying = true;
    try {
      st.set("drivingHelp", HELP[band]);
      SteerTuning.apply();
    } finally { applying = false; }
    if (G && G.announce) G.announce(toastOf(band), 3, "info");
    return true;
  }

  function queue(dir) {
    if (!dir) return;
    pending = dir;
    tryApply();
  }

  function tryApply() {
    if (!pending || !enabled() || held()) return false;
    const c = G && G.player;
    if (midCorner(c)) return false;
    const cur = helpBand(store().get("drivingHelp", 1));
    const i = ORDER.indexOf(cur);
    const next = ORDER[i + pending];
    pending = 0;
    if (!next || next === cur) return false;
    return applyBand(next);
  }

  function noteIncident(c) {
    if (incidentOpen) {
      if (recovered(c)) incidentOpen = false;
      return;
    }
    if (!(offTrack(c) || spinning(c))) return;
    incidentOpen = true;
    lapIncidents++;
    if (lapIncidents >= INCIDENTS_UP) {
      cleanStreak = 0;
      queue(1);
    }
  }

  function resetLap() {
    lapIncidents = 0;
    incidentOpen = false;
  }

  function resetAll() {
    cleanStreak = 0;
    pending = 0;
    lastLap = null;
    resetLap();
  }

  function tick() {
    if (!G || !enabled() || held()) return;
    if (G.paused || G.state !== "race") return;
    const c = G.player;
    if (!c || c.retired || c.finished) return;
    if (c.lap === 0 && lastLap !== 0) resetAll();
    lastLap = c.lap;
    noteIncident(c);
    tryApply();
  }

  function onLap(c) {
    if (!G || !c || !c.isPlayer) return;
    if (!enabled() || held()) { resetLap(); return; }
    if (lapIncidents === 0) cleanStreak++;
    else cleanStreak = 0;
    if (cleanStreak >= CLEAN_LAPS) {
      cleanStreak = 0;
      queue(-1);
    } else tryApply();
    resetLap();
    lastLap = c.lap;
  }

  function manual() {
    if (applying) return;
    const st = store();
    if (st && st.get("assistsAdaptive", false) === true) st.set("assistsAdaptive", false);
    pending = 0;
  }

  function create(ctx) {
    G = ctx;
    resetAll();
    return api;
  }

  const api = {
    create, tick, onLap, manual, enabled, midCorner, helpBand, toastOf,
    CLEAN_LAPS, INCIDENTS_UP, CORNER_K, SPIN_DEG, HELP,
    _state: () => ({ cleanStreak, lapIncidents, pending, incidentOpen, applying }),
  };
  return api;
})();
Object.freeze(AdaptiveAssists);
