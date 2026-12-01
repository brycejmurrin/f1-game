/* Apex 26 — braking CUE: pulse RATE that says when to brake, never brakes for you.
   BrakeCue.create(G). Consumes Tracks + PhysicsConsts at call time (not eval).
   Research: docs/research/DRIVING-CONTROLS-RESEARCH.md (Forza BDA pulse rate). */
const BrakeCue = (function () {
  "use strict";

  // The loop's fixed step (js/physics/consts.js FIXED_DT); the literal is the
  // fallback for a bare test VM that loads this file without PhysicsConsts.
  const FIXED_DT = (typeof PhysicsConsts !== "undefined" && PhysicsConsts.FIXED_DT) || 1 / 60;

  const LOOK_LO = 0.7, LOOK_HI = 2.3;   // seconds of lookahead at notch 2 / 10
  const URGENCY_GATE = 0.12;            // below this the corner is already made
  const PERIOD_LO = 0.55, PERIOD_HI = 0.09;
  const SAMPLES = 4;
  const clamp = M4.clamp;

  // v1 = OFF. v2..10 = CUE on, lookahead linear in seconds.
  function fromSlider(v) {
    const n = +v;
    if (!(n > 1)) return { on: false, lookSec: 1.4 };
    return { on: true, lookSec: LOOK_LO + (LOOK_HI - LOOK_LO) * (n - 2) / 8 };
  }
  function labelOf(v) { return v <= 1 ? "OFF" : "CUE " + v; }

  // The corner speed with the aero load the car carries at it: k·v² = lat·(1 + df·(v/vTop)²),
  // the AI planner's envelope (AiDrive.cornerSpeed), flat past vTop. df 0 is the bare sqrt(lat·R).
  function aeroCornerSpeed(radius, latMax, df, vTop) {
    const L = Math.max(latMax, 1), R = Math.min(radius, 2000), den = 1 / R - L * df / (vTop * vTop);
    if (den > 0) { const vc = Math.sqrt(L / den); if (vc <= vTop) return vc; }
    return Math.sqrt(L * (1 + df) * R);
  }

  // Pure: how hard you still need to slow for a corner of curvature k in `dist`
  // metres, given current speed and the braking you are already doing.
  // aNeed = (v² − vCorner²) / (2s); vCorner = sqrt(LAT * min(1/|k|, 2000)).
  function urgencyOf(speed, k, dist, axEstSm, latMax, brake, df, vTop) {
    const v = Math.abs(speed || 0);
    if (v < 8 || !(dist > 0)) return 0;
    const radius = 1 / Math.max(Math.abs(k || 0), 1e-5);
    const vC = df > 0 && vTop > 0 ? aeroCornerSpeed(radius, latMax, df, vTop)
      : Math.sqrt(Math.max(latMax, 1) * Math.min(radius, 2000));
    if (v <= vC + 0.8) return 0;
    const aNeed = (v * v - vC * vC) / (2 * Math.max(dist, 8));
    const already = Math.max(0, -(axEstSm || 0));
    const remain = Math.max(0, aNeed - already * 0.85);
    return clamp(remain / Math.max(brake, 1), 0, 1);
  }

  // Shared sensory-only estimate for the two predictive cue producers. The
  // live force model publishes condition scalars; no track sampling occurs
  // here. The condition scalars only ever LOWER grip (never banking, an
  // upgraded setup or PLAYER_GRIP); `df` is the car's base aero load
  // (PhysicsConsts.DOWNFORCE), which the corner-speed solve applies at the
  // corner's own speed, so a corner the car takes flat stays quiet in the rain.
  // Calibrated against AiDrive.brakeTarget: docs/notes/BRAKE-CUE-CALIBRATION-2026-10-27.md.
  function conditionCapacity(player, pc, state, dt) {
    const bounded = (v) => Number.isFinite(v) ? clamp(v, 0.25, 1) : 1;
    const grip = bounded(player && player._cueConditionGrip);
    const latTarget = grip * bounded(player && player._cueCornering);
    const brakeTarget = grip * bounded(player && player._cueBraking);
    const alpha = 1 - Math.exp(-clamp(dt || 0, 0, 0.1) / 0.6);
    state.lat = (state.lat == null ? 1 : state.lat) + (latTarget - (state.lat == null ? 1 : state.lat)) * alpha;
    state.brake = (state.brake == null ? 1 : state.brake) + (brakeTarget - (state.brake == null ? 1 : state.brake)) * alpha;
    // One result object per state, refilled each tick: the cue runs every frame (#7676).
    const o = state.o || (state.o = {});
    o.lat = (pc.LAT_MAX || 22) * state.lat; o.brake = (pc.BRAKE || 22) * state.brake; o.df = clamp(pc.DOWNFORCE || 0, 0, 1);
    return o;
  }

  let inst = null;

  function create(G) {
    let level = 6;          // slider notch; 1 = OFF
    let cfg = fromSlider(level);   // recomputed only when the slider moves
    let nextT = 0;
    let lastMs = 0;
    let lastU = 0;
    let conditionAware = !(G && G.store && G.store.get("conditionCues", true) === false);   // default ON (#2177)
    const capacity = {};
    function setConditionAware(on) { conditionAware = on === true; delete capacity.lat; delete capacity.brake; }

    function setLevel(v) {
      if (typeof v === "number" && isFinite(v)) { level = clamp(v, 1, 10); cfg = fromSlider(level); }
    }

    function tick() {
      if (!cfg.on || !G || G.paused || G.state !== "race") { nextT = 0; lastU = 0; lastMs = 0; return; }
      const now = (typeof performance !== "undefined" ? performance.now() : Date.now());
      const dt = lastMs ? Math.min(0.1, (now - lastMs) / 1000) : FIXED_DT;
      lastMs = now;
      const p = G.player, track = G.track;
      if (!p || !track || typeof Tracks === "undefined" || p.finished || p.retired) {
        lastU = 0; return;
      }
      const PC = window.PhysicsConsts || {};
      const estimate = conditionAware ? conditionCapacity(p, PC, capacity, dt) : null;
      const lat = estimate ? estimate.lat : PC.LAT_MAX || 22, brake = estimate ? estimate.brake : PC.BRAKE || 22, df = estimate ? estimate.df : 0;
      // The bounds are METRES, so they ride the OVERALL SPEED scale: ground
      // speed carries PACE while `brake` is absolute, which puts braking
      // distance on PACE². A bare 120 m ceiling stops the sample loop short of
      // the braking point at pace > 1 and clips the top notches at pace 1, where
      // lookSec 2.3 wants 165 m. HI is the full stopping distance from top
      // speed (117.8 m at PACE 1).
      const vt = (G.vTop ? G.vTop() : 0) || (PC.VMAX || 72);
      const lookLo = 28 * Math.max(vt / (PC.VMAX || 72), 0.05);
      const lookHi = Math.max(lookLo, vt * vt / (2 * Math.max(brake, 1)));
      // Condition-aware, the lookahead keeps its SECONDS of warning before the braking point: a
      // wet stop is longer by BRAKE/brake, so the same lookSec would see the corner that much later.
      const reach = estimate ? (PC.BRAKE || 22) / Math.max(brake, 1) : 1;
      const look = clamp(Math.abs(p.speed) * cfg.lookSec * reach, lookLo, lookHi);
      const L = track.total || 1;
      // Sample DENSITY, not count: 4 fixed samples over a pace-2 lookahead are
      // 118 m apart and step straight over a corner. Hold the ~30 m spacing the
      // pace-1 lookahead has always had, capped so the per-tick cost stays flat.
      const nS = clamp(Math.round(look / 30), SAMPLES, 16);
      let u = 0;
      for (let i = 1; i <= nS; i++) {
        const dist = look * i / nS;
        const s = ((p.s + dist) % L + L) % L;
        const k = Tracks.curvature(track, s);
        const ui = urgencyOf(p.speed, k, dist, p.axEstSm, lat, brake, df, vt);
        if (ui > u) u = ui;
      }
      lastU = u;
      if (u < URGENCY_GATE) { nextT = 0; return; }
      nextT -= dt;
      if (nextT > 0) return;
      nextT = PERIOD_LO + (PERIOD_HI - PERIOD_LO) * u;
      if (G.soundOn && (typeof GameAudio !== "undefined") && GameAudio.brakeCue) GameAudio.brakeCue(u);
      // Both haptic channels go through Input so the HAPTICS slider reaches
      // them — a bare navigator.vibrate here would ignore a player who turned
      // haptics off and kept buzzing at every corner.
      if ((typeof Input !== "undefined") && Input.vibrate) Input.vibrate(8 + (u * 16) | 0);
      if ((typeof Input !== "undefined") && Input.rumble) Input.rumble(0.10 + u * 0.22, 45);
      if (window.Log && Log.enabled && Log.enabled("game", Log.DEBUG))
        Log.debug("game", "brake cue u=" + u.toFixed(2));
    }

    function debug() {
      return { level, on: fromSlider(level).on, lookSec: +fromSlider(level).lookSec.toFixed(2), urgency: +lastU.toFixed(3), conditionAware, capacity: Object.assign({}, capacity) };
    }

    inst = { tick, setLevel, setConditionAware, debug, fromSlider, urgencyOf, on: () => cfg.on };
    return inst;
  }

  return {
    URGENCY_GATE,
    create,
    fromSlider,
    urgencyOf,
    conditionCapacity,
    labelOf,
    tick() { if (inst) inst.tick(); },
    // The slider cue owns GameAudio.brakeCue while it is on; the driving line's
    // cue (game.js) stands down so one producer drives the pulse clock.
    on() { return !!inst && inst.on(); },
    debug() { return inst ? inst.debug() : null; },
    setLevel(v) { if (inst) inst.setLevel(v); },
    setConditionAware(on) { if (inst) inst.setConditionAware(on); },
  };
})();
Object.freeze(BrakeCue);
