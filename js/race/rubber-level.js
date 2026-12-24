/* Apex 26 — RubberLevel (#13588): how rubbered-in the racing line is, 0..1, from the field's lap counters. Pure, no G.
 * The renderer multiplies it into the band baked into the road (js/track/core/mesh.js, js/render/three/tsl-lit.js via
 * frame.rubberLevel): START (a green track, the session's first lap) to 1 (the field has run every lap). Render-only:
 * no car reads it (AGENTS.md §Physics). Deterministic: the same counters (or the same shared race clock) give the same
 * level on every netplay peer, quantised to STEPS so a peer one frame behind draws the same road. */
const RubberLevel = (function () {
  "use strict";

  const START = 0.4;     // lap 1 of a session: 40% of the baked band
  const STEPS = 64;      // quantum of progress (1/64 of the race)

  const clamp01 = (v) => (v > 0 ? (v < 1 ? v : 1) : 0);   // NaN -> 0

  /** Progress 0..1 -> level START..1, quantised down to 1/STEPS. */
  function fromProgress(p) {
    const q = Math.floor(clamp01(p) * STEPS + 1e-9) / STEPS;
    return START + (1 - START) * q;
  }

  /** Completed laps summed over the field, each car capped at totalLaps (a car on its cool-down lap adds nothing). */
  function fieldLaps(lapCounts, totalLaps) {
    if (!lapCounts || !(totalLaps > 0)) return 0;
    let sum = 0;
    for (let i = 0; i < lapCounts.length; i++) {
      const l = +lapCounts[i];
      if (l > 0) sum += l < totalLaps ? Math.floor(l) : totalLaps;
    }
    return sum;
  }

  /** The level from lap counters: { lapCounts: completed laps per car, totalLaps }. A new session's counters are 0, so
   *  it starts at START again (the session reset). */
  function level(o) {
    const n = o && o.lapCounts ? o.lapCounts.length : 0;
    const total = o && o.totalLaps > 0 ? o.totalLaps : 0;
    if (!n || !total) return START;
    return fromProgress(fieldLaps(o.lapCounts, total) / (n * total));
  }

  /** The level from the shared race clock: raceTime s into a race of totalLaps laps of refLapS s each. */
  function fromClock(raceTime, refLapS, totalLaps) {
    if (!(refLapS > 0) || !(totalLaps > 0)) return START;
    return fromProgress(raceTime / (refLapS * totalLaps));
  }

  /** frame.rubberLevel for the live field. c.lap is the lap being DRIVEN (0 on the grid, 1 from the first line
   *  crossing), so the completed laps are c.lap - 1. A lone car (qualifying, time trial) has no field to lay rubber:
   *  it keeps the bake, 1, so the road never changes under a timed lap. Every rendered frame: no allocation. */
  function forCars(cars, totalLaps) {
    const n = cars ? cars.length : 0;
    if (n === 1) return 1;
    if (!n || !(totalLaps > 0)) return START;
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const l = cars[i].lap - 1;
      if (l > 0) sum += l < totalLaps ? l : totalLaps;
    }
    return fromProgress(sum / (n * totalLaps));
  }

  return Object.freeze({ START, STEPS, fromProgress, fieldLaps, level, fromClock, forCars });
})();
