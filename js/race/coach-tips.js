/* The coach's tip classifier (CoachTips, LAZY_RACE_SESSION, #9577 m3): which tip a car state earns, read-only.
   The first leaf of DrivingCoachBody's create() closure (js/race/driving-coach.js, which loads after it and calls in at
   call time). Pure over the car and the façade reads it is handed (g.vTop(), g.LAT_MAX, g.track, g.cars): it writes
   nothing, and nothing here reaches a car, an assist or a force path. Pinned by
   tests/unit/coach-tips-characterization.test.mjs. */
"use strict";
const CoachTips = (function () {
  // Braking effort against the brake ceiling, the same scalar the engine's own
  // brakeFade/brakeYawDamp use. NOT c.axFrac: that is the friction-circle share,
  // and full braking in the dry plateaus at BRAKE/LONG_GRIP ≈ 0.64 (measured),
  // so an axFrac > 0.8 gate meant the braking tip could only ever fire in the wet.
  const brakeUse = c => Math.min(1, Math.max(0, -(c.axEstSm || 0) / PhysicsConsts.BRAKE));
  const loaded = (c, g) => (c.brakeDemand || 0) > 0.15 || Math.abs(c.lateralAccel || 0) > (g.LAT_MAX || 30) * 0.15;
  function following(c, g) {
    const total = g.track && g.track.total;
    if (!(total > 0) || !Number.isFinite(c.s)) return false;
    return (g.cars || []).some(other => {
      if (other === c || other.retired || (other.pitState && other.pitState !== "none")) return false;
      const ahead = ((other.s - c.s) % total + total) % total;
      return ahead < Math.max(10, c.speed) && Math.abs((other.x || 0) - (c.x || 0)) < 3;
    });
  }
  function tipFor(c, g) {
    if (!c || c.finished || c.retired || (c.pitState && c.pitState !== "none") || c.speed <= 0) return "";
    if (c.offroad) return "recovery";
    if (c.speed < g.vTop() * 0.2) return "";
    const brake = c.brakeDemand || 0, throttle = c.throttleDemand || 0;
    // Brake takes priority over throttle in the integrator. Auto-throttle can
    // legitimately leave both demand fields nonzero; that is not pedal overlap.
    const rearSliding = (c.rearUtil || 0) > 0.9 && Math.abs(c.slipRear || 0) > 0.06
      && (c.rearUtil || 0) > (c.frontUtil || 0) + 0.08;
    if (rearSliding) return brake > 0.1 ? "rearBrake" : throttle > 0.1 ? "power" : "rearCoast";
    if (brake > 0.1 && brakeUse(c) > 0.8 && Math.abs(c.steerAngle || 0) > 0.025) return "trail";
    // Explain measured wake loss only; assisted lock cannot establish driver error.
    if (!c._coachAssisted && !c.incidentInvalidLap && c.dnf !== "dns" && c.dnfWhy !== "dns"
        && brake <= .02 && throttle > .1 && (c.wake || 0) > .5 && c._dirtyAirMul < .98
        && c._dirtyAirMul > 0 && (c.aeroX || 0) < .1 && (c.frontUtil || 0) > .9
        && Math.abs(c.slipFront || 0) > .06 && Math.abs(c.steerAngle || 0) > .025) return "wake";
    if ((c.frontUtil || 0) > 0.9 && Math.abs(c.slipFront || 0) > 0.06 && Math.abs(c.steerAngle || 0) > 0.025) return "front";
    // Open flaps cost downforce exactly where the car is leaning on it (game.js
    // aeroGrip); auto aero closes them itself, so this only reaches a manual driver.
    if ((c.aeroX || 0) > 0.5 && Math.abs(c.lateralAccel || 0) > 6 && c.speed > g.vTop() * 0.4) return "xmode";
    if (brake <= 0.02 && throttle <= 0.02 && c.speed > g.vTop() * 0.4 && !loaded(c, g)
        && Math.abs(c.steerAngle || 0) < 0.025 && !following(c, g)) return "coasting";
    return "";
  }
  return { brakeUse, loaded, following, tipFor };
})();
Object.freeze(CoachTips);
