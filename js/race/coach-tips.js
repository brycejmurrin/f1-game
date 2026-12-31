/* The coach's tip classifier (CoachTips, LAZY_RACE_SESSION, #9577 m3): which tip a car state earns, read-only.
   The first leaf of DrivingCoachBody's create() closure (js/race/driving-coach.js, which loads after it and calls in at
   call time). Pure over the car and the façade reads it is handed (g.vTop(), g.LAT_MAX, g.track, g.cars): it writes
   nothing, and nothing here reaches a car, an assist or a force path. Pinned by
   tests/unit/coach-tips-characterization.test.mjs. drillGuide (#9661 m1) is the practice drill guide's text, pure too. */
"use strict";
const CoachTips = (function () {
  // Braking effort against the brake ceiling, the same scalar the engine's own
  // brakeFade/brakeYawDamp use. NOT c.axFrac: that is the friction-circle share,
  // and full braking in the dry plateaus at BRAKE/LONG_GRIP ≈ 0.64 (measured),
  // so an axFrac > 0.8 gate meant the braking tip could only ever fire in the wet.
  // With the façade `g` the ceiling is the wet road's (game.js wetBr, #15851), 1 in the dry: a full wet stop is full effort.
  const wetBrake = (c, g) => { const w = g && g.gripMult && g.trackWetness ? g.trackWetness() : 0; return w > 0 ? TyreModel.tractionMul(g.gripMult(c), w, 0) : 1; };
  const brakeUse = (c, g) => Math.min(1, Math.max(0, -(c.axEstSm || 0) / (PhysicsConsts.BRAKE * wetBrake(c, g))));
  const loaded = (c, g) => (c.brakeDemand || 0) > 0.15 || Math.abs(c.lateralAccel || 0) > (g.LAT_MAX || 30) * 0.15;
  function following(c, g) {
    const total = g.track && g.track.total;
    if (!(total > 0) || !Number.isFinite(c.s)) return false;
    const cars = g.cars || [], gap = Math.max(10, c.speed);
    for (let i = 0; i < cars.length; i++) {   // a loop, not a .some() closure per call (#11261 C5)
      const other = cars[i];
      if (other === c || other.retired || (other.pitState && other.pitState !== "none")) continue;
      const ahead = ((other.s - c.s) % total + total) % total;
      if (ahead < gap && Math.abs((other.x || 0) - (c.x || 0)) < 3) return true;
    }
    return false;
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
    if (brake > 0.1 && brakeUse(c, g) > 0.8 && Math.abs(c.steerAngle || 0) > 0.025) return "trail";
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
  // The practice drill guide (#9661 m1): the drill's instructions, the last attempt, this session's tally and the saved
  // best, each score in its drill's own unit. Pure text: paint() owns the #pm-drill-status write. Pinned by
  // tests/unit/coach-drill-guide-characterization.test.mjs.
  const GUIDE = { free: "Repeat any section at your own pace.", sector: "Finish the next sector without contact or leaving the track.",
    corner: "Drive through the next corner and out the other side. The result shows your time, minimum speed and exit speed.",
    lap: "Cross the start line to begin timing, then complete one full lap without contact or leaving the track. Practice laps are not saved, so this is how to time one.",
    braking: "Build speed before saving, then brake firmly and keep braking until the car stops. Coasting to a stop does not count.",
    trail: "Build speed before saving. Brake firmly, keep some brake on as the car turns in, then release it while the car is still turning.",
    grip: "Build speed before saving. Brake firmly for the next turn and turn in while you bleed the brake off; the run ends 150 m past the turn.",
    taper: "Save on a straight, then stay flat out for 400 m. Press BOOST once and see where the push lands: it is strongest at low speed.",
    harvest: "Brake firmly to a stop on the marker. The motor harvests until the store is full; then the discs do it all.",
    torque: "Save on a straight, then stay flat out from a slow exit. Press BOOST as you pick up the throttle: the timer stops where the taper begins.",
    cooling: "Tyre wear must be enabled. Save, then complete one clean lap from the line on the same set in stable weather. Shows measured grain and grip changes, without a recovery promise.",
    groove: "Drive the sector on the drier groove: on a part-wet road the rubbered-in line grips best. Stay on the track.",
    charge: "LEARN's Charge-Sustaining Lap: drive one fast, clean lap to the gate. In an F1 car, also plan DEPLOY, SAVE or MANUAL per sector and end with at least the energy you started with.",
    thermal: "LEARN's Tyre Thermal Lab: drive to the line keeping the tyre surface inside its working window. Load and speed heat it; a slide on a cold tyre grains it.",
    slalom: "Make six direction changes while moving: the car must change direction, not just the stick. Stay on the track and avoid contact.",
    launch: "Stop the car before saving, then launch to racing speed. Timed from your first throttle.",
    start: "Set this on the grid before the lights. The run ends at the first corner and scores the places you gained off the line.",
    slipstream: "Save behind the car ahead, then close the gap in its wake without contact or leaving the track.",
    overtake: "Save behind a similarly paced car, then pass it and hold clear without contact or leaving the track.",
    defend: "Save with a rival close behind, then hold your place under pressure without contact or leaving the track.",
    backmarkers: "Save before slower traffic, then clear three slower cars without contact or leaving the track.",
    apex: "Save on the straight before a turn, then drive it and carry on down the straight. The result shows your time, minimum speed and exit speed." };
  /** @param {string} mode @param {{last?: any, tries: any[], saved?: any, brakingRef: () => string, fmtTime: (t: number) => string}} info */
  function drillGuide(mode, { last, tries, saved, brakingRef, fmtTime }) {
    // start / slipstream / defend are stored NEGATED (mastery keeps the MINIMUM): undo the sign here, once, in each drill's own unit.
    const fmt = (m, s) => m === "braking" ? s.toFixed(0) + " m from " + brakingRef() : m === "lap" ? fmtTime(s) : m === "launch" ? s.toFixed(2) + "s"
      : m === "start" ? (-s >= 0 ? "+" : "") + (-s) + (Math.abs(s) === 1 ? " place" : " places")
      : m === "slipstream" ? Math.max(0, -s).toFixed(0) + " m closed" : m === "defend" ? Math.max(0, -s).toFixed(1) + "s held" : s.toFixed(1) + "s";
    const clean = tries.filter(a => a.clean);
    return GUIDE[mode]
      + (last && last.mode === mode ? " Last attempt: " + (last.clean ? "completed · " + last.text : "retry suggested · " + last.reason) + "." : "")
      + (tries.length ? " This session: " + tries.length + " attempt" + (tries.length === 1 ? "" : "s") + ", " + clean.length + " clean"
        + (clean.length && mode !== "cooling" ? ", best " + fmt(mode, Math.min(...clean.map(a => a.score))) : "") + "." : "")
      + (saved ? " Saved best: " + fmt(mode, saved.best) + " over " + saved.completed + " clean run" + (saved.completed === 1 ? "" : "s") + "." : "");
  }
  return { brakeUse, loaded, following, tipFor, drillGuide };
})();
Object.freeze(CoachTips);
