/* Apex 26 — RELATIVE HUD rival energy read (#13574). A coarse FULL / OK / LOW
 * pip for the car directly ahead and behind on the road, from battery level and
 * recent deployment. Display-only: reads car.energy and deploy flags, writes no
 * car field. HudRelative paints the pip; RaceRadio may call on a LOW neighbour. */
const HudRelEnergy = (function () {
  "use strict";

  const MODES = Object.freeze(["off", "coarse", "exact"]);
  const STATES = Object.freeze(["full", "ok", "low"]);
  const DIRECT_AHEAD = 1;
  const DIRECT_BEHIND = 3;
  const LAP_DEPLOY_HEAVY = 0.18;
  const HOT_DECAY = 0.94;

  const st = new WeakMap();

  function cleanMode(m) { return MODES.indexOf(m) >= 0 ? m : "coarse"; }

  /** Road-order car directly ahead and behind `player` (HudRelative row indices 1 and 3). */
  function roadNeighbours(cars, player, total, relDist) {
    if (!relDist || !cars || !player || !total) return { ahead: null, behind: null };
    let ahead = null, aheadD = Infinity, behind = null, behindD = -Infinity;
    const n = cars.length;
    for (let i = 0; i < n; i++) {
      const o = cars[i];
      if (!o || o === player || o.retired) continue;
      const d = relDist(player.s, o.s, total);
      if (d > 0) {
        if (d < aheadD) { aheadD = d; ahead = o; }
      } else if (d < 0) {
        if (d > behindD) { behindD = d; behind = o; }
      }
    }
    return { ahead, behind };
  }

  function bag(car) {
    let b = st.get(car);
    if (!b) { b = { lap: -1, lap0: 0, used: 0, hot: 0, prev: null }; st.set(car, b); }
    return b;
  }

  /** One 10 Hz read per rival car (from HudRelative.tick). */
  function track(car) {
    if (!car || car.human) return;
    const e = car.energy;
    if (!Number.isFinite(e)) return;
    const b = bag(car);
    const lap = car.lap | 0;
    const deployNow = !!(car.deploying || (car.otT > 0));
    if (lap !== b.lap) { b.lap = lap; b.lap0 = e; b.used = 0; b.hot = 0; b.prev = e; return; }
    if (b.prev != null) {
      const drop = Math.max(0, b.prev - e);
      if (drop > 0) b.used += drop;
    }
    b.prev = e;
    if (deployNow) b.hot = 1;
    else if (b.hot > 0) b.hot *= HOT_DECAY;
  }

  function recentHeavy(b) {
    return !!b && (b.hot > 0.4 || b.used >= LAP_DEPLOY_HEAVY);
  }

  /** Map stored energy + recent deployment to FULL / OK / LOW. */
  function classify(car) {
    if (!car || !Number.isFinite(car.energy)) return null;
    const e = car.energy;
    const b = st.get(car);
    const hot = recentHeavy(b);
    if (e <= 0.28 || (hot && e <= 0.48)) return "low";
    if (e >= 0.72 && !hot) return "full";
    return "ok";
  }

  const LETTER = { full: "F", ok: "O", low: "L" };

  function pip(state, mode, energy) {
    mode = cleanMode(mode);
    if (mode === "off" || !state) return null;
    const letter = LETTER[state];
    if (mode === "exact" && Number.isFinite(energy)) {
      return { state, letter, text: String(Math.round(energy * 100)) };
    }
    return { state, letter, text: letter };
  }

  function stateLabel(state) {
    if (state === "full") return I18n.t("hud.rel.energy.full", null, "energy full");
    if (state === "low") return I18n.t("hud.rel.energy.low", null, "energy low");
    if (state === "ok") return I18n.t("hud.rel.energy.ok", null, "energy OK");
    return "";
  }

  function reset() { /* cars are new each race; WeakMap entries die with them */ }

  return Object.freeze({
    MODES, STATES, DIRECT_AHEAD, DIRECT_BEHIND,
    cleanMode, roadNeighbours, track, classify, pip, stateLabel, reset,
    LAP_DEPLOY_HEAVY, LETTER, recentHeavy,
  });
})();