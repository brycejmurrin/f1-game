// @ts-check
/* Apex 26 — AI PACE BAND: gap-to-player catch-up vs race-scripted fixed pace.
 *
 * The default refuses the classic reverse-only rubber band (unfair catch-up).
 *
 * Modes (apex26.aiPace):
 *   scripted (default) — pace = tierV × skill × DIFF.ai × pacePhase only.
 *                        No live boost from the player's gap. Fair racing
 *                        driven by car/driver data and the difficulty ladder.
 *   catchup            — legacy reverse-only vmax (and corner) band: AI behind
 *                        the lead human get up to DIFF.band extra authority,
 *                        still gated off the start line and once lapped (a full
 *                        lap behind; past GAP_REF_M the band saturates, #5900).
 *
 * Pure factor/apply helpers; mode() is the live setting updateCar reads.
 * Also the AI trail push/yield (#2356, from ai-drive.js #9279; AiDrive re-exports it). */
const AiBand = (function () {
  "use strict";

  const clamp = M4.clamp, lerp = M4.lerp;

  const START_GUARD_S = 8;
  const GAP_REF_M = 700;
  let _mode = "scripted";

  function isMode(v) { return v === "scripted" || v === "catchup"; }
  function normalize(v) { return isMode(v) ? v : "scripted"; }
  function mode() { return _mode; }
  function setMode(v) { _mode = normalize(v); return _mode; }

  /**
   * Catch-up factor in [0, bandAuth]. Zero in scripted mode, with no human,
   * inside the start guard, a full lap or more behind, or when the AI is ahead.
   *
   * @param {{ mode?: string, leadProg?: number, carProg?: number,
   *           trackTotal?: number, raceT?: number, launchT0?: number,
   *           bandAuth?: number }} ctx
   */
  function factor(ctx) {
    if (!ctx) return 0;
    const m = ctx.mode != null ? normalize(ctx.mode) : _mode;
    if (m !== "catchup") return 0;
    const lead = /** @type {number} */ (ctx.leadProg), car = /** @type {number} */ (ctx.carProg), total = /** @type {number} */ (ctx.trackTotal);  // finite-checked below
    if (!(Number.isFinite(lead) && Number.isFinite(car) && Number.isFinite(total) && total > 0)) return 0;
    const gap = lead - car;
    // Reverse band only: human ahead of this AI by less than a full lap (gap is cumulative prog;
    // the old half-lap cut left the far cars with nothing, #5900 over #5783 JD5).
    if (!(gap > 0 && gap < total)) return 0;
    const t0 = ctx.launchT0 || 0;
    if ((ctx.raceT || 0) - t0 <= START_GUARD_S) return 0;
    const auth = Number.isFinite(ctx.bandAuth) ? Math.max(0, /** @type {number} */ (ctx.bandAuth)) : 0;
    return Math.min(gap / GAP_REF_M, 1) * auth;
  }

  /**
   * Scale vmax by the catch-up factor, capped so a banded easy car cannot beat
   * the top of the DIFF ladder (BAND_CEIL). Returns { vmax, bandNow }: `out`
   * when given (the per-step caller's scratch, so no object per AI car), else a fresh one.
   */
  function applyVmax(vmax, bandFactor, paceScale, bandCeil, out) {
    const r = out || { vmax: 0, bandNow: 0 };
    const f = Math.max(0, bandFactor || 0);
    if (f <= 0) { r.vmax = vmax; r.bandNow = 0; return r; }
    const scale = Math.max(1e-6, paceScale || 1);
    const ceil = Number.isFinite(bandCeil) ? bandCeil : 1;
    const bandCap = Math.max(1, ceil / scale);
    r.vmax = vmax * Math.min(1 + f, bandCap);
    r.bandNow = f;
    return r;
  }

  // PUSH TO PASS (#2356). The longest faster-behind-slower episodes were pairs
  // 30-45 m apart at ~0.9 s: outside the traffic scan, the tow and the latch,
  // with a 0.3-0.9 % edge that AiDrive.pacePhase (±0.5-1.6 %) swamps for
  // half of every period, so the quicker car never closed and no queue knob
  // ever reached it (docs/notes/AI-PASS-COMPLETION-TRAIL-YIELD-2026-10-19.md). A driver
  // stuck behind a slower car pushes: after TRAIL_T0 s within TRAIL_WIN_S of
  // the SAME scripted-slower car directly ahead, vmax rises to +TRAIL_PUSH by
  // TRAIL_T1. The extra pace also lifts paceVmax, so the hunger and concede
  // knobs gated on PASS_EDGE reach the pair once it closes. Permanents only
  // (streets keep their gates); a human ahead never triggers it; pace is the
  // scripted tierV x skill, so nothing derived from the arc goes in.
  const TRAIL_WIN_S = 1.2, TRAIL_EDGE = 0.0025, TRAIL_T0 = 6, TRAIL_T1 = 20, TRAIL_PUSH = 0.02;
  function trailCase(street, ourPace, aheadPace, gap, speed, aheadHuman) {
    if (street || aheadHuman || !(ourPace > 0) || !(aheadPace > 0)) return false;
    if (ourPace / aheadPace - 1 <= TRAIL_EDGE) return false;
    return gap > 0 && gap < TRAIL_WIN_S * Math.max(speed || 0, 1);
  }
  // The per-car step AiPace runs once per AI update (beside AiDrive.pacePhase):
  // `ahead` is the car directly ahead in rank, `open` the caller's session
  // gate (a green race, out of the pit lane). Writes c.trailT / c._trOf — the
  // same car must stay ahead or the timer restarts — and returns the push.
  function scriptPaceOf(o) { return o && o.tierV > 0 && o.skill > 0 ? o.tierV * o.skill : 0; }
  function trailStep(c, ahead, open, street, dt) {
    // A closed gate (caution, pit lane, flag) or a car ahead that is pitting
    // or done ends the trail at once: a bleed there kept a 32 s trail pushing,
    // and its yielder lifting under the caution cap, for ~8 s. Only a break in
    // the gap bleeds.
    if (!ahead || !open || ahead.finished || SportingRegs.inPit(ahead)) { c.trailT = 0; c._trOf = null; return 1; }
    // The gap reads the tick-start snapshot (game.js _snapProg), so a neighbour updated earlier this tick shows the same
    // pose as one updated later: update order must not decide (audit4 F3). A bare object (unit tests) falls back to prog.
    const on = trailCase(street, scriptPaceOf(c), scriptPaceOf(ahead), snapProg(ahead) - snapProg(c), c.speed, !!ahead.human);
    c.trailT = trailTime(ahead === c._trOf ? c.trailT : 0, on, dt);
    if (on || !c.trailT) c._trOf = on ? ahead : null;
    return trailPush(c.trailT, street);
  }
  function trailTime(prev, on, dt) { return on ? (prev || 0) + dt : Math.max(0, (prev || 0) - 3 * dt); }   // a flicker past the window bleeds, it does not reset
  function trailN(trailT, street) { return street || !(trailT > TRAIL_T0) ? 0 : clamp((trailT - TRAIL_T0) / (TRAIL_T1 - TRAIL_T0), 0, 1); }
  function trailPush(trailT, street) { return 1 + TRAIL_PUSH * trailN(trailT, street); }
  // ...and the backstop: a car the SAME quicker car has trailed for
  // TRAIL_YIELD_T s lets it by (game.js letPass: ease, pull aside, no cover),
  // so no faster-behind-slower episode outlives a minute on a permanent.
  const TRAIL_YIELD_T = 8;
  function trailYield(trailT, street) { return !street && trailT > TRAIL_YIELD_T; }
  // The car-side step (game.js, at letPass): `behind` is the car directly
  // behind in rank. Sets c._trYT (its trail time scaled by how close it is,
  // 0 = no yield) and c._trYS, the side to step to: AWAY from the move — the
  // latched pass side when it has one, else away from where it sits — never
  // just our freer side, which was the attacker's own side often enough to put
  // it in the run-off (silverstone BEA<PER, 8-10 m wide).
  // The yield is full with the trailer within TRAIL_NEAR_S and gone past
  // TRAIL_FAR_S: lifting for a car 1.2 s back cost the yielder 4-7 s a lap and
  // slowed the train behind it, with no pass on offer (quali-pace-parity,
  // monza PER for GAS 53-75 m back); the trailer's push closes that gap.
  const TRAIL_NEAR_S = 0.6, TRAIL_FAR_S = 1.2;
  // The snapshot fields start as NaN (CarFields.predeclare): a finite test, never `??`.
  function snapOr(v, live) { return Number.isFinite(v) ? v : live; }
  function snapProg(o) { return snapOr(o._snapProg, o.prog); }
  function trailYieldStep(c, behind, street) {
    const near = behind ? clamp((TRAIL_FAR_S - (snapProg(c) - snapProg(behind)) / Math.max(snapOr(behind._snapSpeed, behind.speed) || 0, 1)) / (TRAIL_FAR_S - TRAIL_NEAR_S), 0, 1) : 0;
    // A finished car (returns before trailStep) or a human one (never runs it) keeps a frozen latch: never yield to it.
    if (!(behind && !behind.finished && !behind.human && behind._trOf === c && trailYield(behind.trailT, street) && near > 0)) { c._trYT = 0; return false; }
    c._trYT = behind.trailT * near;
    c._trYS = behind.passOf === c ? -behind.passSide : (snapOr(c._snapX, c.x) >= snapOr(behind._snapX, behind.x) ? 1 : -1);
    return true;
  }
  // The blue-flag ease (letPassEase, 1-3.5 %) let the follower draw alongside
  // and lose it again off-line in the next corner (monza RUS<GAS: 1.7 m short
  // at T1, then 20 m down on the exit); past the patience the lift deepens to
  // 6 % over TRAIL_YIELD_RAMP s so the move completes on one straight.
  const TRAIL_YIELD_RAMP = 6, TRAIL_YIELD_EASE = 0.90;
  // passEase: AiDrive.letPassEase(t)
  function trailYieldEase(trailT, passEase) {
    if (trailT < TRAIL_YIELD_T) return lerp(1, passEase, clamp(trailT / TRAIL_YIELD_T, 0, 1));   // a far trailer: part of the blue-flag ease
    return lerp(passEase, TRAIL_YIELD_EASE, clamp((trailT - TRAIL_YIELD_T) / TRAIL_YIELD_RAMP, 0, 1)) * trailYieldDeep(trailT, TRAIL_DEEP_EASE);
  }
  // The lift is a vmax cap, so it only binds on the straights; the corners were
  // where the yielder kept pulling 15 m on every exit while the follower sat
  // off-line in its wake (silverstone). The yielder's corner authority eases
  // too, a third as deep, so the follower is still on its gearbox at the exit.
  const TRAIL_YIELD_CORNER = 0.965;
  function trailYieldCorner(trailT) {
    return lerp(1, TRAIL_YIELD_CORNER, clamp((trailT - TRAIL_YIELD_T) / TRAIL_YIELD_RAMP, 0, 1)) * trailYieldDeep(trailT, TRAIL_DEEP_CORNER);
  }
  // ...and if the trail outlives both ramps, the lift keeps deepening: a
  // further 6 % vmax and 4 % corner authority from TRAIL_DEEP_T0 to
  // TRAIL_DEEP_T1 s. At a full 10 % lift the follower still lost 15-20 m in
  // every slow corner, in the yielder's dirty air (silverstone LEC<ALO, +1 %,
  // 66 s). 15 seeds x 8 laps: silverstone longest 98 -> 57 s.
  const TRAIL_DEEP_T0 = 18, TRAIL_DEEP_T1 = 32, TRAIL_DEEP_EASE = 0.94, TRAIL_DEEP_CORNER = 0.96;
  function trailYieldDeep(trailT, floor) {
    return lerp(1, floor, clamp((trailT - TRAIL_DEEP_T0) / (TRAIL_DEEP_T1 - TRAIL_DEEP_T0), 0, 1));
  }

  try { Log.info("game", "AiBand ready"); } catch (_) { /* Log absent in isolated VM */ }
  return Object.freeze({
    isMode, mode, setMode, factor, applyVmax,
    TRAIL_WIN_S, TRAIL_NEAR_S, TRAIL_FAR_S,
    scriptPaceOf, trailStep, trailN, trailYieldStep, trailYieldEase, trailYieldCorner,
    // test-only pins, not API
    _t: Object.freeze({ normalize, trailCase, trailTime, trailPush, trailYield }),
  });
})();
Object.freeze(AiBand);
