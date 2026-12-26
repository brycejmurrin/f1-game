/* Apex 26 — FLYING START: qualifying and time trial begin at speed, the way a
   Data Hub JUMP IN does (js/race/real-race.js). No gantry over a standing car:
   on the first countdown frame the player's car is dropped in on the road
   BEFORE the line at the speed the AI would carry there (RealRace.dropSpeed),
   driven for the player for HANDOVER_S — counted down big on the lights plate
   (G.handoverCount) — and handed over with road to spare, on the battery it was
   dropped in with (the AI's BOOST in the run-up is refunded: giveBack, #14967). The run-up is never
   timed: the lap clock, the ghost and the records all start at the line
   crossing (js/game.js line-crossing block), so every timed lap is a flying lap,
   and js/race/quali-model.js no longer charges the simulated field a standing
   start either. One `create(G)`; the module never reaches into game.js. */
"use strict";

var FlyingStart = (function () {
  const HANDOVER_S = 3;      // s the AI drives the run-up before the wheel is yours
  const MARGIN_S = 2.5;      // s of road left to the line after GO, at drop speed
  const MIN_RUN_M = 150;     // m: never dropped in closer to the line than this
  const MAX_RUN_FRAC = 0.3;  // …nor more than this share of a lap back (a short circuit)
  const LINE_GUARD_S = 0.25; // give the next physics step room even if the run-up was faster than planned
  const GO_HOLD_S = 0.8;     // s the GO plate stays up after the hand-over
  // WHERE the wheel passes (#12269: Las Vegas handed it over mid-bend). The wheel passes only on a
  // CALM stretch: straight road behind and ahead, no braking zone begun. The stretch nearest the old
  // margin spot is chosen; on a circuit whose last corner sits inside the old run-up, that is the
  // straight before the corner (the corner becomes part of the untimed run-up).
  const K_STRAIGHT = 1 / 600;   // rad/m: tighter than R 600 m is a bend, not a straight, to a driver taking the wheel
  const CALM_BEHIND_M = 40;     // m of straight behind the spot: no corner exit still unwinding
  const CALM_AHEAD_S = 1.5;     // s of straight ahead of it at vTop, before any bend; also the least road left to the line
  const CALM_V_FRAC = 0.97;     // …and the AI's speed at its end still ~vTop: no braking zone begun
  const SCAN_M = 5;             // m: the scan and the run-up integration step
  const HOLD_MAX_S = 0.75;      // s the AI may keep the wheel past HANDOVER_S to reach the stretch (the whole run-up stays under 4 s)
  const OVERSHOOT_S = 0.25;     // s at vTop the aim stays inside the stretch's near end: the AI can run past vTop

  /** The flying-start plan, in metres before the line: the car is dropped in at `run`, and the wheel
   *  passes when HANDOVER_S is up and the car has reached the calm stretch that begins `far` m out
   *  (null: on the timer alone). `speedAt(s)` is the AI's drop speed there; `curv(s)` the road's curvature
   *  (null: every road reads straight). Both are read once, here, to place a car the AI drives;
   *  nothing reaches the player after the hand-over (docs/PHYSICS.md §Curvature channels, AI-only). Pure. */
  function plan(total, vTop, speedAt, curv, wrapS) {
    const at = (m) => wrapS(-m);
    const ahead = vTop * CALM_AHEAD_S, cap = total * MAX_RUN_FRAC;
    /** How bent the road is around a hand-over at m: the worst |k| from CALM_BEHIND_M behind to
     *  CALM_AHEAD_S ahead; Infinity once the AI must already be braking for what lies beyond. */
    const bend = (m) => {
      if (speedAt(at(m - ahead)) < CALM_V_FRAC * vTop) return Infinity;
      let k = 0;
      if (curv) for (let d = m + CALM_BEHIND_M; d >= m - ahead; d -= SCAN_M) k = Math.max(k, Math.abs(curv(at(d))));
      return k;
    };
    // HANDOVER_S of the AI's own ideal speed upstream of m (a slower corner there makes a shorter run).
    const runFrom = (m) => {
      let r = m, t = 0;
      while (t < HANDOVER_S) { r += SCAN_M; t += SCAN_M / Math.max(1, speedAt(at(r - SCAN_M / 2))); }
      return r;
    };
    const ho0 = MARGIN_S * speedAt(at(MARGIN_S * vTop));   // the margin rule's spot: the old hand-over
    const lo = Math.min(ho0, ahead);   // never closer to the line than CALM_AHEAD_S at vTop
    const ms = [], k = [];
    for (let m = lo; m < cap; m += SCAN_M) { ms.push(m); k.push(bend(m)); }
    // The calm station nearest ho0 (upstream wins a tie); none: the least bent station.
    let pick = -1, best = Infinity;
    for (let i = 0; i < ms.length; i++) {
      const d = Math.abs(ms[i] - ho0) - (ms[i] >= ho0 ? 0.5 : 0);
      if (k[i] <= K_STRAIGHT && d < best) { best = d; pick = i; }
    }
    const calm = pick >= 0;
    if (!calm) for (let i = 0; i < ms.length; i++) if (k[i] < best) { best = k[i]; pick = i; }
    // Braking everywhere in reach (or no road to scan): the margin rule, on the timer.
    if (pick < 0) return { run: Math.min(Math.max(MIN_RUN_M, runFrom(ho0)), cap), far: null };
    const calmAt = (i) => calm && k[i] <= K_STRAIGHT;
    let a = pick, b = pick;
    while (a > 0 && calmAt(a - 1)) a--;
    while (b < ms.length - 1 && calmAt(b + 1)) b++;
    const far = ms[b], target = Math.min(Math.max(ho0, ms[a] + OVERSHOOT_S * vTop), far);
    return { run: Math.min(Math.max(MIN_RUN_M, runFrom(target)), cap), far };
  }

  /** deps.realRace(): true while a Data Hub real race owns the session (it has its own start).
   *  deps.setPaused: handed to this start's RETRY LAP (js/race/lap-retry.js, #6965), created here so
   *  game.js (eager, at its byte budget) carries none of it; LapRetry lands later in this same bundle. */
  function create(G, deps) {
    const realRace = (deps && deps.realRace) || (() => false);
    let retry = null;
    let lastState = null;  // a countdown ENTERED this frame is a new start (RESTART / RACE AGAIN re-enter it)
    let handover = null;   // { c, t, said } while the AI holds the wheel
    let goHold = 0;
    let far = null;        // m before the line where place()'s calm stretch begins (null: the timer alone)

    function count(v) { if (G.handoverCount) G.handoverCount(v); }

    // G.practice is DERIVED (game.js isPractice): every time trial reads true,
    // so it only excludes a qualifying session with practice tools armed.
    function wanted() {
      return (G.timeTrial || (G.session === "quali" && !G.practice)) && !realRace()
        && G.player && G.track && G.track.total > 0;
    }

    function place(c) {
      const track = G.track, total = track.total, vTop = G.vTop();
      const speedAt = (s) => RealRace.dropSpeed(track, s, vTop, G.wrapS);
      const curv = typeof Tracks.curvature === "function" ? (s) => Tracks.curvature(track, s) : null;
      // One plan per drop: a slower station further back never pulls the drop forward into a
      // faster approach already ruled out (Madrid's last corner); the stretch decides (#12269).
      const p = plan(total, vTop, speedAt, curv, G.wrapS), run = p.run;
      far = p.far;
      const s = G.wrapS(-run);
      c.s = s; c._prevS = s; c.prog = -run; c.lap = 0;
      c.x = 0; c.xVis = 0; c.speed = speedAt(s);
      const w = G.worldFromTrack(s, 0);
      c.px = w.x; c.pz = w.z;
      const smp = { p: [0, 0, 0], t: [0, 0, 1], r: [1, 0, 0], hw: 7 };
      Tracks.sample(track, s, smp);
      c.head = Math.atan2(smp.t[0], smp.t[2]);
      c.vLat = 0; c.yawRateCur = 0; c.yawVis = 0; c.steerVis = 0;
      c.rPrevPx = c.px; c.rPrevPz = c.pz; c.rPrevS = c.s; c.rPrevX = c.x; c.rPrevHead = c.head; c.rPrevYawVis = 0;
      c.gear = 5;
      c.launch = null; c.launchOn = false;
      return run;
    }

    function arm() {
      const c = G.player;
      if (!G.goRolling || !G.setCarRole) return;
      G.setCarRole(c, false, true);   // the AI drives the run-up; the camera, HUD and audio stay on it
      const run = place(c);
      if (!G.goRolling()) { G.setCarRole(c, true, true); return; }
      runUp(c, run, "arm");
      if (retry) retry.capture();   // the drop-in: after goRolling, count flipped to race in this same frame
    }
    function runUp(c, run, why) {
      handover = { c, t: HANDOVER_S, said: HANDOVER_S, far, e: c.energy }; goHold = 0;
      count(HANDOVER_S);
      if (G.snapGameCam) G.snapGameCam();
      if (G.announce) G.announce(G.session === "quali" ? "QUALIFYING · FLYING LAP" : "TIME TRIAL · FLYING LAP", 2, "info");
      Log.info("game", "FlyingStart." + why + " run=" + run.toFixed(0) + "m handover=" + (far == null ? "timer" : "<" + far.toFixed(0) + "m") + " speed=" + (c.speed || 0).toFixed(1));
    }
    /** LAP RETRY (js/race/lap-retry.js): the world is back at the drop-in; place the
     *  car again and run the same HANDOVER_S run-up, the AI driving — no countdown. */
    function rearm() {
      const c = G.player;
      if (!c || !G.setCarRole || !G.track || !(G.track.total > 0)) return false;
      G.setCarRole(c, false, true);
      runUp(c, place(c), "rearm");
      return true;
    }

    /** The AI's BOOST drove the run-up (it sizes plan()'s distances); the lap's battery is the player's, so the
     *  wheel passes on the charge the car was dropped in with (#14967: Monza handed over 0.50 of 0.99). */
    function giveBack(h) { if (h.e > h.c.energy) h.c.energy = h.e; }

    function tick(dt) {
      if (goHold > 0 && (goHold -= dt) <= 0) count(null);
      if (!handover) return;
      handover.t -= dt;
      const left = Math.ceil(handover.t);
      if (left < handover.said && left > 0) { handover.said = left; count(left); }
      const c = handover.c;
      // A short run or acceleration can spend the available road before the timer.
      // update() runs ahead of physics, so hand over while there is still a step to the line.
      const reserve = Math.max(c.speed, G.vTop()) * Math.max(LINE_GUARD_S, 3 * dt);
      // The run-up was sized on the AI's ideal speed; a car still short of the chosen spot when the
      // count ends is held (the plate stays on 1) until it gets there, for at most HOLD_MAX_S.
      const short = handover.far != null && c.prog < -handover.far && handover.t > -HOLD_MAX_S;
      if ((handover.t > 0 || short) && G.track.total - c.s > reserve) return;
      G.setCarRole(c, true, true); giveBack(handover);
      RealRace.seatOnRoad(G.track, c);   // c.head is still the DROP heading: the AI never advances it
      c.launch = null; c.launchOn = false;
      if (typeof Input !== "undefined" && Input.calibrate) Input.calibrate();   // the gantry's first lamp did this; there is no gantry now
      count("GO"); goHold = GO_HOLD_S;
      const gas = Onboard.holdGas();   // a first-timer coasts otherwise
      if (G.announce) G.announce("YOU HAVE CONTROL" + (gas && " — " + gas), 1.5, "race");
      handover = null;
    }

    function release() {
      if (handover && handover.c) { G.setCarRole(handover.c, true, true); giveBack(handover); RealRace.seatOnRoad(G.track, handover.c); }
      if (handover || goHold > 0) count(null);
      handover = null; goHold = 0;
    }
    /** The session is over (quitToMenu) or the wheel is wanted now (__apex.go): hand it back and forget the
     *  last state, so the NEXT session's first countdown frame is a new start (update() never runs in the menu). */
    function stop() {
      release(); lastState = null;
      if (retry && G.state === "menu") retry.invalidate();   // the drop-in holds the track and grid (#15098); __apex.go stops mid-session and keeps it
    }

    /** Every frame, every state (next to realRace.update in js/game.js). */
    function update(dt) {
      const st = G.state, entered = st !== lastState;
      lastState = st;
      if (st === "menu" || st === "results") { if (handover || goHold > 0) release(); return; }
      // Entering the countdown is a new start, whatever came before it (RESTART goes race -> count).
      if (st === "count" && entered) { release(); if (wanted()) arm(); return; }
      if (st === "race") tick(dt);
    }

    const api = { update, stop, rearm, owns: (c) => !!(handover && handover.c === c), active: () => !!handover };
    if (typeof LapRetry !== "undefined") retry = LapRetry.create(G, { flyingStart: api, setPaused: deps && deps.setPaused, recompute: deps && deps.recompute });
    api.retry = retry;
    return api;
  }

  // plan() and the hand-over scalars stay module-local: create() owns placement;
  // no external caller reads the constants or the pure helper.
  return { create };
})();
Object.freeze(FlyingStart);
