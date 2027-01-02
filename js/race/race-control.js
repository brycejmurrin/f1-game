/* Apex 26 — RACE CONTROL (RaceControl.create(G)) The flag state: green / local yellow / VSC / safety car / red flag, and the one rule that reads off it (whether OVERTAKE is … */
const RaceControl = (function () {
  "use strict";

  // Result countdown policy. A winner crossing the line is not permission to
  // remove a human who is still racing: single-player AI can finish first, and
  // multiplayer humans can be separated by much more than 3.5 seconds. The
  // hard cap remains the bounded escape hatch for an unfinished/stale human.
  // AI-only harnesses retain the old "shortly after the winner" behaviour.
  // `raceT0`: where the clock started — a Data Hub JUMP IN seeds it to the real
  // race's time at the lap you join, which alone could pass the cap at once.
  // SOLO (`post = { solo, since }`, game.js owns the bag): the player being done
  // does not end the race while an AI is still on track — the field takes the
  // flag at its next crossings and the result is a real classification, not a
  // progress snapshot. Bounded by POST_FINISH_CAP s of race time from the
  // player's finish OR retirement (`since`) — a DNF no longer ends the race for
  // everyone, so season/career points use the real classification — then endRace
  // classifies as before (RaceControl.shortRun when no car ever took the flag).
  // NET (`post.net`, #5989 A1): the same POST_FINISH_CAP s, counted from the
  // FIRST human's finish (`post.first`); a friend still on track is then
  // classified by laps done instead of holding the finished screen to the
  // 360 s/lap hard cap.
  // TT, quali and the AI-only harnesses pass no `post` and keep the rules below.
  const POST_FINISH_CAP = 75;
  // THE "car is out" predicate, finished or retired (#7883 R2); a DSQ alone is not out.
  function isOut(c) { return !!(c.finished || c.retired); }
  // THE CLASSIFIED CLOCK (#7930 m4): a finisher's flag time plus its time
  // penalty, the one spelling of the sum. `at` overrides the flag time (a
  // reader's own fallback, e.g. race-facts' observed crossing); guards on a
  // missing or non-finite finishT stay with each reader.
  function classifiedT(c, at) { return (at === undefined ? c.finishT : at) + (c.penalty || 0); }
  // The hard cap: past it nobody is waited for.
  const overCap = (raceT, lapsTarget, raceT0) => raceT - (raceT0 > 0 ? raceT0 : 0) > 360 * lapsTarget;
  // A finisher whose classified time the race clock has not reached yet.
  const owesClock = (c, raceT) => !!(c.finished && !c.retired && raceT < classifiedT(c, c.finishT || 0));
  function finishPending(cars, raceT, lapsTarget, raceT0) {
    if (overCap(raceT, lapsTarget, raceT0)) return false;
    let running = false, pending = false;
    for (let i = 0, n = cars ? cars.length : 0; i < n; i++) {
      const c = cars[i]; if (!c) continue;
      if (!isOut(c)) running = true;
      if (owesClock(c, raceT)) pending = true;
    }
    return running && pending;
  }
  function finishDelay(cars, raceT, lapsTarget, raceT0, post) {
    const capped = overCap(raceT, lapsTarget, raceT0);
    let anyHuman = false, humansDone = true, anyFinished = false, running = false, humanFinished = false, owes = false;
    for (let i = 0, n = cars ? cars.length : 0; i < n; i++) {
      const c = cars[i]; if (!c) continue;
      if (c.finished) { anyFinished = true; if (owesClock(c, raceT)) owes = true; }
      else if (!c.retired) running = true;
      if (!c.human && !c._nHuman) continue;
      anyHuman = true;
      if (c.finished && !c.retired) humanFinished = true;
      if (!isOut(c)) humansDone = false;
    }
    // A time penalty is served on the CLOCK (classification sorts finishers by
    // finishT + penalty, game.js endRace), so a finisher carrying one is not
    // settled until every car still on track has had that long to cross.
    // Without this the 2.2 s countdown ran from the player's crossing, and a
    // rival 3 s back with a +5 s penalty against it was filed as "still
    // running" — behind, on a result it had won. Bounded by the penalty
    // itself; the hard cap below still wins.
    // The penalty window and the wait for the field run concurrently. Only
    // settlement waits on corrected time, even if that exceeds the usual cap.
    // finishPending's verdict, from the walk above: this runs every step of the race.
    const pending = !capped && running && owes;
    const done = anyHuman && humansDone;
    if (post && (post.solo || !pending)) {
      if (!done) post.since = -1;
      else if (post.since < 0) post.since = raceT;
    }
    if (post?.net) {
      if (!humanFinished) post.first = -1;
      else if (!(post.first >= 0)) post.first = raceT;
    }
    if (pending) return 0;
    if (done && post?.solo && running) return raceT - post.since < POST_FINISH_CAP ? 0 : 0.1;
    if (humanFinished && !done && post?.net) return raceT - post.first < POST_FINISH_CAP ? 0 : 0.1;
    if (done) return 2.2;
    if (!anyHuman && anyFinished) return 3.5;
    if (capped) return 0.1;
    return 0;
  }

  // THE CHEQUERED FLAG IS OUT once any classified car has taken it: every
  // other car finishes at its NEXT line crossing (a lapped car does not drive
  // the leader's distance), and classification is laps completed, then time.
  function flagOut(cars, at = Infinity) {
    for (const c of cars || []) if (c && c.finished && !c.retired && (c.finishT || 0) <= at) return true;
    return false;
  }

  // Motion owners integrate independently, but the flag follows the CLOCK,
  // never roster order. Keep lap clocks immediate; settle finishes and their
  // presentation after every owner has reported its crossings for this step.
  let lineCars = null, flagFell = false, allowFlag = true;   // flagFell: a car took the flag this step (#8139)
  const lineEntries = [];
  // Per-car caution mark (#16674): VSC and above. Clear 0 only if already set,
  // so a green race does not grow a new car key.
  // NO PASSING UNTIL THE LINE (#16707, B5.13.2(c)): under the safety car scLap holds each car's lap. Once the flag drops
  // the mark stays until the step after that lap ends at the line, so a pass made in the crossing step is judged.
  // Kept beside the cars: one more key on a car turns it into a V8 dictionary (car-fields.js MUTABLE).
  const scLap = new WeakMap();
  function stampCaution(cars) {
    if (!cars) return;
    const sc = isSC(scLive.level);
    const mark = neutralNow ? 1 : 0;
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i];
      if (!c) continue;
      if (mark) c._scCaution = 1;
      else if (c._scCaution) c._scCaution = 0;
      if (sc) scLap.set(c, c.lap || 0);
      else if (scLive.tail && (c.lap || 0) > scLap.get(c)) scLap.delete(c);   // not on a lap taken back in reverse
    }
  }
  /** A car the last safety car still holds to its place: the flag is down, the car is not yet over the line. */
  function lineHeld(c) { return scLive.tail && !isSC(scLive.level) && scLap.has(c); }
  /** The level a car's passing is judged at: the flag's own, or the safety car's until the line. */
  function passLevel(c, level) { return !isNeutral(level) && lineHeld(c) ? LEVEL.SC : level; }
  function beginLineStep(cars, canRaiseFlag = true) { lineCars = cars; lineEntries.length = 0; ringCars = cars; ringTotal = NaN; scLive.at = -1; scLive.led = false; flagFell = false; allowFlag = canRaiseFlag; stampCaution(cars); }
  function takeFlagFell() { const f = flagFell; flagFell = false; return f; }   // ring*: scQueueFrac's per-step order
  function settleLine(e, canRaiseFlag = true) {
    const { c, cross, time, target, cars } = e;
    // Temporary AI motion cannot declare a connected owner finished or raise the flag.
    // A red flag suspends the first chequered flag. One already out still stands.
    const takes = target > 0 && ((canRaiseFlag && c.lap > target) || (c.lap > 1 && flagOut(cars, time)));
    cross.flagged = takes && !c._nFallback;
    if (cross.flagged) flagFell = true;
    // …but it is remembered: a friend who never comes back is filed on it (NetPlay fileStandIn, #16385).
    if (!takes || c.finished || (c._nFallback && c._nStandIn)) return;
    // The pit machine can still fit a set while a flagged car clears its box. Freeze sporting compliance
    // and the published stints (#8147) once, at this car's actual flag.
    const fin = { finished: true, finishT: time, lap: c.lap, stintsAtFlag: c.tyreLog ? c.tyreLog.length : 0 };
    if (typeof SportingRegs !== "undefined") fin.compoundShortAtFinish = SportingRegs.compoundShort(c.tyreLog);
    if (cross.flagged) Object.assign(c, fin); else c._nStandIn = fin;
  }
  function deferLine(c, cross, newS, callback) {
    if (!lineCars || !cross || cross.direction < 0) return false;
    const e = lineEntries.find((e) => e.cross === cross);
    if (!e) return false;
    e.callback = callback; e.newS = newS;
    return true;
  }
  // At an exact tie the full-distance crossing raises the flag first. Module scope:
  // settleLineStep runs twice per physics step, almost always with no entries, and
  // an inline arrow allocated a closure each time.
  const byCrossing = (a, b) => (a.time - b.time) || ((b.c.lap > b.target) - (a.c.lap > a.target));
  function settleLineStep() {
    if (lineEntries.length > 1) lineEntries.sort(byCrossing);
    for (const e of lineEntries) settleLine(e, allowFlag);
  }
  function endLineStep() {
    lineCars = null;
    settleLineStep();
    for (const e of lineEntries) if (e.callback) e.callback(e.c, e.cross, e.newS);
    lineEntries.length = 0;
  }

  // One line-crossing transition for every motion owner. updateCar normally
  // advances a car, but IncidentSim temporarily owns the same (s, lap, clock,
  // finish) state; keeping a smaller copy there lost the chequered-flag rule and
  // the backward undo. Presentation/timing side effects stay with each caller.
  //
  // `dt` (optional) is the step the caller ALREADY added to c.lapTime / raceT
  // before this call (updateCar does). The line falls part-way through that
  // step, at frac = (total - oldS) / ds of it, so the lap and the finish are
  // timed to the crossing and the remainder dt·(1-frac) opens the next lap —
  // up to 16.7 ms per lap otherwise, on the leaderboard and between two cars
  // crossing in the same step. A caller that did not advance the clock this
  // step (IncidentSim's takeover) omits it and gets the step-quantised time.
  // GREEN LAPS (FIA 2026 A2.2.1: no points unless the leader completed two laps
  // with no SC or VSC). The live instance publishes the flag here: neutralNow,
  // and neutralSeq, bumped on each rise into isNeutral and on its reset(). The
  // count is stamped on the CARS, because endRace resets race control before
  // shortRun's readers run. A lap is green when it began and ended at the same
  // seq with no flag out; a lap begun neutralised never is (_glSeq -1).
  // Only a race that never saw the flag is judged on it: one that reaches the
  // chequered flag pays full points by design, however few laps were green
  // (Bryce, 2026-12-29, #15212); shortRun returns null for it.
  // The two laps must be in a row (A2.2.2): `greenAt` holds which crossings closed a green lap, car → { lap: bool }.
  // reset() must NOT empty it (endRace resets first); a car's record starts afresh at its first crossing of a race.
  const greenAt = new WeakMap();
  let neutralNow = false, neutralSeq = 0;
  function noteLevel(level) {
    const n = isNeutral(level);
    scLive.level = level;
    if (isSC(level)) scLive.tail = true; else if (isRed(level)) scLive.tail = false;   // a red flag restarts from the grid
    if (n && !neutralNow) neutralSeq++;
    neutralNow = n;
  }
  function stampGreen(c) {
    c._glGot = c.lap > 1 && c._glSeq === neutralSeq && !neutralNow;
    // undefined: a lap seeded mid-race, whose earlier laps are taken as green.
    let got = greenAt.get(c);
    if (!got || c.lap <= 1 || c._glSeq === undefined) {
      greenAt.set(c, got = {});
      for (let n = 2; n < c.lap; n++) got[n] = true;
    }
    got[c.lap] = got[c.lap] || c._glGot;   // a red-flag restart re-crosses a line already crossed: a green lap stays green
    c.greenLaps = c.lap <= 1 ? 0 : c._glSeq === undefined ? c.lap - 2 : (c.greenLaps || 0) + (c._glGot ? 1 : 0);
    c._glSeq = neutralNow ? -1 : neutralSeq;
  }
  /** The leader's longest run of green laps in a row, up to its crossing into `lap`. */
  function greenRun(c, lap) {
    const got = greenAt.get(c);
    if (!got) return Math.min(lap - 1, c.greenLaps);   // a car never stamped here
    let best = 0, run = 0;
    for (let n = 2; n <= lap; n++) best = Math.max(best, run = got[n] ? run + 1 : 0);
    return best;
  }
  // THE RESULT OF A RACE THAT ENDS UNDER A RED (FIA 2026 SR B5.14.2): "taken at the end of the penultimate lap before
  // the lap during which the signal to suspend" was given. Signal on lap N: the end of lap N - 2, the leader's crossing
  // into lap N - 1. `lineTimes` holds each car's race clock at its crossing into lap n (a re-run lap overwrites its
  // own); `backLaps` the result taken, for shortRun's points. reset() empties both.
  const lineTimes = new Map(), backLaps = new Map();
  function stampLine(c, t) {
    const at = lineTimes.get(c);
    if (at) at[c.lap] = t; else lineTimes.set(c, { [c.lap]: t });
  }
  /** The lap a counted-back result judged this car on; null when the result was not taken back. */
  function resultLap(c) { return backLaps.has(c) ? backLaps.get(c) : null; }
  /** Map car → { lap, t } as at that moment, every car flagged at its first crossing from then on; `signal` is
   *  game.js's redOrder (car → its lap when the red came out). Null when there is nothing to count back to: a flag
   *  already taken, a red in the first two laps, or a leading car dropped in later than that (a JUMP IN). */
  function countback(cars, signal) {
    let n = 0;
    for (const c of cars) n = Math.max(n, (signal && signal.get(c) || c).lap || 0);
    if (n < 3 || flagOut(cars)) return null;
    const at = (c, lap) => { const t = lineTimes.get(c); return t && t[lap] !== undefined ? t[lap] : Infinity; };
    let t0 = Infinity;
    for (const c of cars) {
      if ((c.lap || 0) < n - 1) continue;
      const t = at(c, n - 1);
      if (t === Infinity) return null;
      t0 = Math.min(t0, t);
    }
    const back = new Map();
    for (const c of cars) {
      let lap = Math.min(c.lap || 0, n - 1);
      while (lap > 1 && at(c, lap - 1) !== Infinity && at(c, lap - 1) >= t0) lap--;
      back.set(c, { lap, t: at(c, lap) >= t0 ? at(c, lap) : Infinity });
    }
    return back;
  }
  /** THE FREE SET UNDER A RED FLAG (FIA 2026 SR B5.14.4(a) vii), behind PitLane's redFlagFit. Fitted as a stop fits it,
   *  but it is not a stop: pitStops holds and the plan is not aligned. The player gets their chosen set or AUTO, an AI
   *  the next class its plan names, or one it still owes B6.3.6. Call after clearArm() and the re-grid. False with tyre
   *  wear off. `lane`: the PitLane internals it needs. */
  const RED_REACH = 3;   // laps: a recorded stop this close to the restart is the change the real team made under its red
  function freeSet(c, G, lane) {
    if (!c || !G.tyres || !G.tyres.on()) return false;
    const plan = c.pitPlan, i = c.pitStops || 0, ai = !c.human && !c.local, rec = ai && !!plan && !!plan.scripted;
    // A recorded rival (RealRace) keeps its later stops: fresh rubber of the set it is on.
    const keep = rec && !(plan.lapsAt[i] - (c.lap || 0) <= RED_REACH);
    if (ai) lane.setNext(c, G.tyres.classRecord(freeClass(c, lane, plan, keep ? plan.seq[i] : null)));
    lane.serviceCar(c, true);
    c._recutLap = null;   // a new set: the plan may be re-cut as soon as it has run its two laps
    if (!keep) spendStop(c, plan, i, rec, G.lapsTarget || 0);
    return true;
  }
  function freeClass(c, lane, plan, kept) {
    const A = TyreModel.AI_CLASS, want = lane.recommendedTread(c), wrong = !!c.tyre && (c.tyre.tread || 0) !== want;
    if (kept && A[kept] && (A[kept].tread || 0) === want) return kept;
    const cls = lane.aiClassFor(c, want, wrong);
    if (want > 0 || !lane.owesCompound(c)) return cls;
    const fresh = (k) => !!A[k] && !(A[k].tread > 0) && !(c.tyreLog || []).some((e) => e && e.code === A[k].code);
    return [cls].concat(plan ? plan.seq.slice((c.pitStops || 0) + 1) : [], "medium", "hard").find(fresh) || cls;
  }
  /** The set just fitted is one the plan was to stop for: the stops up to it are done, or the car pits for the tyre it is
   *  on (#4938). An unscripted plan gets a stop back from replan() if the set will not last. `due`: the recorded stop,
   *  whatever was fitted. */
  function spendStop(c, plan, i, due, laps) {
    if (!plan || !plan.seq) return;
    const A = TyreModel.AI_CLASS, j = due ? i + 1 : plan.seq.findIndex((k, n) => n > i && !!A[k] && A[k].code === c.tyre.code);
    if (j < 0 || plan.lapsAt[j - 1] == null) return;
    plan.seq = plan.seq.slice(0, i).concat(plan.seq.slice(j));
    plan.lapsAt = plan.lapsAt.slice(0, i).concat(plan.lapsAt.slice(j));
    plan.stops = Math.max(0, (plan.stops || 0) - (j - i));
    plan.stints = plan.lapsAt.concat(laps).map((v, k) => Math.max(0, v - (k ? plan.lapsAt[k - 1] : 0)));
  }
  function lineTransition(c, oldS, newS, ds, total, lapsTarget, cars, raceT, dt) {
    if (!c || c.finished || !(total > 0)) return null;
    if (ds > 0 && oldS > total * 0.5 && newS < total * 0.5) {
      let over = 0;
      if (dt > 0 && Number.isFinite(dt)) {
        const frac = (total - oldS) / ds;
        if (Number.isFinite(frac)) over = dt * (1 - Math.min(1, Math.max(0, frac)));
      }
      const lapDone = Math.max(0, (c.lapTime || 0) - over);
      // A crossing that follows a backward undo re-crosses a line the lap was
      // ALREADY timed at: the caller must not record it a second time (a Time
      // Trial reverse-and-recross put a lap nobody drove on the leaderboard).
      const recross = !!c._recross;
      c._recross = false;
      c.lap = (c.lap || 0) + 1;
      stampGreen(c);
      // A red-flag restart rewinds the classification lap but burns another
      // physical lap. Backward line crossings do not refund fuel either.
      c.fuelLap = Math.max(c.fuelLap || 0, c.lap + (c.fuelRestartLaps || 0));
      c._lapTimeAtLine = lapDone;
      c.lapTime = (c.lapTime || 0) - lapDone;   // the post-line remainder (0 without dt)
      const cross = { direction: 1, changed: true, lapDone, flagged: false, recross };
      const e = { c, cross, target: Number(lapsTarget), cars,
        time: Number.isFinite(raceT) ? Math.max(0, raceT - over) : 0 };
      if (!recross) stampLine(c, e.time);   // the first crossing stands
      if (lineCars === cars) lineEntries.push(e);
      else settleLine(e);
      return cross;
    }
    if (ds < 0 && oldS < total * 0.5 && newS > total * 0.5) {
      if (!(c.lap > 0)) return { direction: -1, changed: false, lapDone: null, flagged: false };
      c.lap--;
      // Undo the stamp: the recross re-judges the lap (a lap that was not green stays not).
      if (c._glGot) { c.greenLaps--; greenAt.get(c)[c.lap + 1] = false; }
      else if (c._glSeq !== undefined) c._glSeq = -1;
      c._glGot = false;
      c.lapTime = c._lapTimeAtLine != null ? c._lapTimeAtLine : c.lapTime;
      c._recross = true;
      return { direction: -1, changed: true, lapDone: null, flagged: false };
    }
    return null;
  }
  // Classification comparator for finishers: more laps first, then the clock
  // (finishT + penalty). `lap` counts crossings, so it is the same metric for
  // the winner (lapsTarget + 1) and a car flagged a lap down. Non-finite
  // finishT (null / NaN) ranks LAST — raw `null + 0 === 0` put a missing clock
  // first among same-lap finishers; undefined penalty → NaN broke the sort.
  function finishOrder(a, b) {
    const clock = (c) => {
      const t = c && c.finishT;
      return Number.isFinite(t) ? classifiedT(c, t) : Infinity;
    };
    return ((b.lap || 0) - (a.lap || 0)) || (clock(a) - clock(b));
  }

  // Classification comparator for cars STILL RUNNING at the flag: progress,
  // with a time penalty served on the road — its seconds at `vRef` (the
  // race's average speed, m/s) come off the car's metres. Without it a
  // running car's +5 s was shown on the sheet and never applied.
  function runOrder(vRef) {
    return (a, b) => (b.prog - (b.penalty || 0) * vRef) - (a.prog - (a.penalty || 0) * vRef);
  }

  // Lap length from a car with a stamped lap counter (prog is whole race
  // distance, s is metres on the current lap). Used when nobody took the flag.
  function trackLenFrom(c) {
    const lap = c.lap | 0;
    if (lap < 2 || !Number.isFinite(c.prog) || !Number.isFinite(c.s)) return 0;
    const L = (c.prog - c.s) / (lap - 1);
    return L > 0 && isFinite(L) ? L : 0;
  }
  function trackLenFromField(list) {
    let L = 0;
    for (let i = 0, n = list ? list.length : 0; i < n; i++) {
      const v = trackLenFrom(list[i]); if (v > L) L = v;
    }
    return L;
  }

  // THE CLASSIFICATION ORDER from endRace's three piles: `fin` (flagged, clock
  // order), `run` (running, runOrder), `out` (retired, furthest first).
  // LAPS FIRST (FIA 2026 SR B2.5.5(a)): a car still running when the race ends
  // takes the flag on its next crossing, so it counts one more lap — a lapped
  // car that crossed is not put ahead of a lead-lap car on its last lap. Stable
  // sort: within a lap count, finishers keep the clock order, runners progress.
  // 90 % OF THE WINNER'S LAPS IS CLASSIFIED (B2.5.5(b)), RETIRED OR NOT: a last-lap
  // failure scores where it stopped, and a car still RUNNING below the line
  // (stuck, rescued) is not classified either — it was paid P2 at half
  // distance. c.lap is the lap a car is ON, so a retirement completed lap - 1
  // and a runner completes lap at its flag. With no finisher (the only human
  // retired) use the leader still running, or the non-DSQ retired leader if none remain. Sets c.classified for
  // every car (SeasonCal.award, career settlement, the sheet's NC); the
  // unclassified — runners, retirements and flagged finishers a lap or more
  // short alike (a finisher missing from `order` had finPos 0) — follow by
  // laps, then distance.
  // `back`: countback()'s map, for a race that ended under a red flag. Every car is judged on the lap it had then,
  // the runners in the order they crossed (the clock plus their penalties); a retirement is never ahead of them.
  function classify(cars, fin, run, out, back) {
    if (back) {
      for (const [c, b] of back) backLaps.set(c, b.lap);
      const clock = (c) => classifiedT(c, back.get(c).t);
      run = run.slice().sort((a, b) => (back.get(b).lap - back.get(a).lap) || (clock(a) === clock(b) ? 0 : clock(a) - clock(b)));
    }
    // FLAG-TAKERS RANK AHEAD on equal laps: a retirement has no pending crossing,
    // so it sorts at its lap count behind every finisher there (stable sort), and
    // never past the flag: the leader takes it.
    const flagLap = fin.length ? Math.max(...fin.map((c) => c.lap || 0)) : Infinity;
    const flagged = flagOut(cars);
    const ref = fin.length || run.length ? fin.concat(run) : out.filter((c) => !c.dsq);
    const chequered = flagOut(cars);
    const trackLen = !chequered ? Math.max(trackLenFromField(cars), trackLenFromField(ref)) : 0;
    const lapsAt = (c) => {
      if (back) return back.get(c).lap;
      if (c.finished) return (c.lap || 0);
      if (c.retired) return Math.min(c.lap || 0, flagLap);
      if (!chequered && trackLen > 0 && Number.isFinite(c.prog)) {
        return Math.floor(c.prog / trackLen) + 1;
      }
      return flagged ? (c.lap || 0) + 1 : (c.lap || 0);
    };
    const done = (c) => (c.retired && !back ? (c.lap || 0) - 1 : lapsAt(c) - 1);
    // A DSQ can leave only lapped finishers. A runner can win on its pending
    // crossing, so measure the cutoff by the same lapsAt as the order (#10304).
    const winDone = ref.length ? Math.max(...ref.map(lapsAt)) - 1 : 0;
    const cut = Math.floor(0.9 * winDone);
    for (const c of cars) c.classified = !c.dsq && (winDone > 0 ? done(c) >= cut : !c.retired);
    const all = fin.concat(run, out);
    // Unclassified on equal laps: fin (finish order) > run > out, then distance (#10995).
    const bucket = (c) => (fin.includes(c) ? 0 : run.includes(c) ? 1 : 2);
    return all.filter((c) => c.classified).sort((a, b) => lapsAt(b) - lapsAt(a))
      .concat(all.filter((c) => !c.classified && !c.dsq)
        .sort((a, b) => (lapsAt(b) - lapsAt(a)) || (bucket(a) - bucket(b)) ||
          (bucket(a) ? (b.prog || 0) - (a.prog || 0) : 0)));
  }

  // A RACE THAT NEVER SAW THE FLAG (the only human retired, or the time cap):
  // `{ laps, greenLaps, of }` — laps the leader completed (non-DSQ if all retired), its longest run
  // of green laps in a row, of the scheduled distance — for the shortened-race points scale (SeasonCal.payTable); null once any car
  // took the chequered flag, which is a completed race whatever came after.
  function shortRun(cars, lapsTarget) {
    if (!(lapsTarget > 0) || !cars || cars.some((c) => c.finished && !c.retired)) return null;
    const lapOf = (c) => (backLaps.has(c) ? backLaps.get(c) : c.lap || 0);   // ended under a red: the laps of its result
    const live = cars.filter((c) => !c.retired && !c.dsq);
    const ref = live.length ? live : cars.filter((c) => !c.dsq);
    // The leader by laps, then progress: callers pass cars, the order or G.cars.
    let lead = null;
    for (const c of ref) if (!lead || lapOf(c) > lapOf(lead) ||
      (lapOf(c) === lapOf(lead) && (c.prog || 0) > (lead.prog || 0))) lead = c;
    const laps = lead ? Math.max(0, lapOf(lead) - 1) : 0;
    // greenLaps only once the leader is stamped (lineTransition), else { laps, of } as before.
    return lead && lead.greenLaps != null ? { laps, greenLaps: greenRun(lead, lapOf(lead)), of: lapsTarget } : { laps, of: lapsTarget };
  }

  // THE FLAG VOCABULARY (#7930 m5, #7506 phase 5): a level is an integer 0..4,
  // named here once. LABEL is the broadcast word, ID the CSS/HUD token. Readers
  // compare through LEVEL or the predicates, never a bare number (the shrink-only
  // tests/unit/flag-level-census.test.mjs counts what is left).
  const LEVEL = Object.freeze({ GREEN: 0, YELLOW: 1, VSC: 2, SC: 3, RED: 4 });
  const LABEL = Object.freeze(["GREEN", "YELLOW", "VSC", "SAFETY CAR", "RED FLAG"]);
  const ID = Object.freeze(["green", "yellow", "vsc", "sc", "red"]);
  /** The field is neutralised (VSC, safety car or red flag): no racing, delta or queue. */
  function isNeutral(level) { return level >= LEVEL.VSC; }
  function isSC(level) { return level === LEVEL.SC; }
  function isRed(level) { return level === LEVEL.RED; }
  /** A cheap pit stop is on (VSC or safety car); the red flag runs its own procedure. */
  function pitWindowOpen(level) { return level >= LEVEL.VSC && level < LEVEL.RED; }
  const YELLOW_MIN = 3;    // settled hazards in ONE sector -> local yellow
  const VSC_MIN = 6;       // total settled hazards on the surface -> VSC
  const SC_MIN = 10;       // a big pile -> full safety car
  // RED FLAG: a pile the marshals cannot clear under a safety car. The
  // procedure runs on its own clock — STOPPING (the field halts), HELD, then
  // one restart request game.js consumes (redFlagRestart: surface cleared,
  // field re-gridded in race order, standing restart — the 2026 procedure
  // once the track is clear). Exempt from the SC cap; solo only in v1.
  const RED_MIN = 16;
  const RED_STOP = 8;      // s for the field to come to a halt once red is shown
  const RED_HOLD = 6;      // s the flag holds before the restart is called
  const MIN_HOLD = 6;      // s a caution holds once raised (anti-flicker)
  const SC_HOLD = 45;      // s an SC holds: debris despawns in 4 s, so 6 s never let the field bunch (#5893)
  const YELLOW_MAX = 30;   // s hard cap on a local yellow
  const SC_MAX = 90;       // s hard cap on VSC/SC — bounded, ~a lap or two
  const CAP_REARM_HOLD = 45;  // s of green after a cap-forced drop before the
                              // same stale hazard picture may re-raise a flag
  const QUERY_EVERY = 0.25;   // s — hazards() at ~4 Hz, not per frame

  const NO_HAZARDS = { total: 0, redTotal: 0, sectors: [0, 0, 0], worst: { sector: -1, count: 0, frac: 0 } };
  // ONE HAZARD RECORD (#7930 m5h). Debris and a stopped-car picture both feed
  // this shape; the tick calls it and does not re-spell the ladder.
  // DebrisWorld proves a RED-worthy picture has at least two source cars.
  // `total` deliberately remains the lower-caution/HUD count: one scraping
  // car can still need a safety car, but cannot cause a standing restart.
  function resolveHazards(hz, stopPic, networked) {
    const src = hz || NO_HAZARDS;
    const redTotal = src.redTotal == null ? src.total : src.redTotal;
    let level = 0, sector = -1, frac = 0, cause = "";
    if (redTotal >= RED_MIN) { level = LEVEL.RED; cause = "RED FLAG"; }
    else if (src.total >= SC_MIN) { level = LEVEL.SC; cause = "SAFETY CAR"; }
    else if (src.total >= VSC_MIN) { level = LEVEL.VSC; cause = "VSC"; }
    else if (src.worst.count >= YELLOW_MIN) {
      level = LEVEL.YELLOW; sector = src.worst.sector; frac = src.worst.frac; cause = "YELLOW";
    }
    // Stopped cars fly only above what debris asks for.
    const fromStop = !!stopPic && stopPic.level > level;
    if (fromStop) { level = stopPic.level; sector = stopPic.sector; frac = stopPic.frac; cause = stopPic.cause; }
    const total = src.total + (stopPic ? stopPic.n : 0);
    // v1: a networked race never goes red — the standing restart needs the
    // host to name the moment (netplay hostStart) — it holds a SAFETY CAR.
    if (level === LEVEL.RED && networked) { level = LEVEL.SC; cause = "SAFETY CAR"; }
    return { level, sector, frac, cause, total, fromStop };
  }
  function blank() {
    // The return line is the m-caution-two-sectors needle, and it stays inside
    // this function so the extracted machine typechecks. The ending cue rides
    // the caution so reset() rebuilds it without a new state-object key.
    const row = (function () {
      return { level: 0, sector: -1, frac: 0, total: 0, sectors: [0, 0, 0], sinceT: 0, cause: "", phase: "" };
    })();
    row.endCued = false; row.endNotBefore = 0;
    return row;
  }

  function logFlag(prev, next) {
    if (prev === next) return;
    Log.info("game", "RaceControl flag " + LABEL[prev] + " -> " + LABEL[next]);
  }

  // Compatibility boundary: only this adapter sees G. Scalars stay live across
  // session/lazy-service replacement; the original store remains captured.
  /** @param {GameCtx} G */
  function create(G) {
    const { store } = G;
    let /** @type {ReturnType<typeof StoppedCars.create> | null} */ stopSrc = null;
    const playerHeld = () => !!G.player && !isOut(G.player) && lineHeld(G.player);
    return createControl(Object.freeze({
      get state() { return G.state; }, get session() { return G.session; },
      get timeTrial() { return G.timeTrial; }, get practice() { return !!G.practice; },
      get _s8Stamp() { return G._s8Stamp; },
      get raceT() { return G.raceT; }, get raceWeather() { return G.raceWeather; },
      get leaderLap() { const leader = G.ranked && G.ranked[0]; return leader ? leader.lap : null; },
      seed: () => (typeof G.simSeed === "function" ? G.simSeed() : (G.seed || 1)),
      readCaution: () => store.get("caution", false), writeCaution: (on) => { store.set("caution", on); },
      networkActive: () => G.netPlay.active(), ownsRaceControl: () => G.netPlay.ownsRaceControl(),
      reportCaution: (d) => G.netPlay.reportCaution(d),
      announce: (text, seconds, kind) => typeof G.announce !== "function" ? false : text !== scLive.note ? G.announce(text, seconds, kind)
        : playerHeld() && G.announce(text, seconds, kind, playerHeld),   // dropped from the queue once it is no longer true
      wetness: () => typeof G.trackWetness === "function" ? G.trackWetness() : undefined,
      // W34, lazy: StoppedCars, RetiredCard.
      stopped: (step) => (typeof StoppedCars !== "undefined" ? stopSrc || (stopSrc = StoppedCars.create()) : null)?.picture(G.cars, G.track, step) ?? null,
      stoppedReset: () => stopSrc?.reset(),
      playerWait: () => { if (typeof RetiredCard !== "undefined") RetiredCard.tickG(G); },
      tyresOn: () => (G.tyres && typeof G.tyres.on === "function" ? G.tyres.on() : store.get("tyreWear", "real") !== "off"),
    }));
  }


  // RACE CONTROL'S STATE IS ONE OBJECT (#7397 P3, #7931 member 1). Every field
  // a race resets lives here, so reset() is `st = blankState()` and cannot
  // forget one (a hand-written reset shipped a miss: lowGripNoted, RACE AGAIN in
  // the wet). snapshot()/load() copy it whole. Four closure lets stay OUT on
  // purpose, and the census test (sim-state-coverage.test.mjs) lists them:
  // `enabled` (the player's CAUTIONS setting, read from the store, survives a
  // reset), `_s8Done` (the once-per-display-frame stamp), and `gripWin` /
  // `gripMemo` (the one-read-per-step memo stepGrip brackets).
  function blankState() {
    return {
      caution: blank(),
      queryT: 0,
      // Stopped cars: own cadence (runs with DEBRIS off), picture, raised-the-flag.
      stopQueryT: 0, stopPic: null, stopOwned: false,
      capHoldT: 0,       // remaining re-arm suppression after a cap-forced drop
      capHoldLevel: 0,   // the level that capped; escalations ABOVE it still fly
      // The hard cap's EPISODE clock (#5715): time under any flag since the last
      // GREEN. `sinceT` resets on every level change, so a picture hovering at a
      // threshold (SC<->VSC, VSC<->YELLOW) restarted the cap each flip and held
      // the race neutralised for good. Resets only on green, or on an escalation
      // above the episode's peak (a real pile-up gets its own full cap).
      flagAgeT: 0, flagPeak: 0,
      raced: false,           // update() has run a racing tick since the last reset
      replayOwned: false,     // recorded flags are pictures, not live race-control procedures
      restartWanted: false,   // one-shot: the red procedure has run its course
      // OVERTAKE after a neutralisation (Art. B7.2.2c): disabled while the Safety
      // Car is out, re-enabled only once the field has crossed the Line after it
      // comes in — approximated by the LEADER's next crossing. The leader's lap
      // at the hand-back; null = no hold. A red flag's standing restart
      // (redFlagRestart) re-grids the leader on its lap at the flag less one and
      // says so (rewound(lap)), moving the hold to it, so the first crossing after the resumption
      // re-enables it (B7.2.2b). A declined restart (a car has finished) rewinds
      // nothing, so the hold stays at the leader's lap (#2166).
      otHoldLap: null,
      lowGripNoted: false,   // the "LOW GRIP — OVERTAKE OFF" banner has run this race
      // A SCRIPTED flag (js/race/real-race.js replays a real race's safety-car
      // windows): while `held` is above GREEN the flag flies at least that high
      // regardless of the hazard picture, exempt from the SC cap and the MIN_HOLD
      // drop. Escalations above it (a real pile-up going RED) still fly; releasing
      // it (hold(0)) hands the flag back to the hazard loop, which lowers it at
      // its next query. Never the red flag: that runs its own procedure.
      held: 0, heldCause: "",
      // `held` is the MAX of two holders: the script's (hold()) and the STORM's
      // (stormTick). Each keeps its own level; rehold() combines them.
      scriptHeld: 0, scriptCause: "", wxHeld: 0,
      // The hold is what keeps the flag up (#6628): set when a hold RAISES it, kept while the
      // hazard picture alone would fly it lower, cleared on GREEN and when the picture
      // carries it. rehold() steps down only an owned flag: a hazard SC stays out.
      holdOwned: false,
      // STORM: the shared race clock when the storm arrived, and whether it was
      // there at the start (a storm START runs behind the SC for SC_START_S; one
      // rolling in mid-race is neutralised until it eases back to rain, capped
      // at SC_ROLL_S). null = no storm now.
      stormSince: null, stormAtStart: false, stormLastT: 0,
      // #8171/#10304: the storm's "SC IN THIS LAP" cue. > 0: cued, the hold's
      // release time; -1: owed to a SC another holder still carries; 0: none.
      wxR: 0,
      // Last state broadcast to a guest, so only CHANGES are sent. Cleared on a
      // reset, or the next race's first flag looks like a repeat and is never sent.
      sent: "",
    };
  }
  // A plain deep copy: every value in the state is a primitive, a plain object
  // or an array (caution, caution.sectors, the stopped-cars picture).
  function copyState(v) {
    if (v === null || typeof v !== "object") return v;
    if (Array.isArray(v)) return v.map(copyState);
    const out = {};
    for (const k of Object.keys(v)) out[k] = copyState(v[k]);
    return out;
  }

  /** @param {RaceControlPort} port */
  function createControl(port) {
    Log.info("game", "RaceControl.create");
    let st = blankState();
    function episode(level) {
      if (level > st.flagPeak) { st.flagPeak = level; st.flagAgeT = 0; }
    }
    // LEVEL.SC is the level the storm's easing cue (st.wxR) precedes (#10304).
    const SC = LEVEL.SC;
    const savedCaution = port.readCaution();
    let enabled = !(savedCaution === false || savedCaution === 0 || savedCaution === "0");

    function reset() {
      st = blankState();
      lineTimes.clear(); backLaps.clear();
      scLive.level = LEVEL.GREEN; scLive.tail = false;
      neutralNow = false; neutralSeq = 0;   // fixed, not ++: a replay must stamp the same _glSeq (CarFields clears it on newRace)
      clearScLive();
      port.stoppedReset?.();
    }
    // The whole race-control state, copied (#7397 P3). load() takes a copy
    // too, so a snapshot can be loaded twice. SimState's "raceControl" part
    // (#7931 member 2) is life "continues": D2 A keeps RETRY LAP and the
    // practice rewind from rewinding a deployed safety car, so it captures
    // nothing and only its clear() (the episode reset) calls reset().
    function snapshot() { return copyState(st); }
    function load(s) {
      if (!s || typeof s !== "object" || !s.caution) return false;
      st = Object.assign(blankState(), copyState(s));
      // StoppedCars timers live outside st (#12891).
      port.stoppedReset?.();
      return true;
    }

    // Every level change inside the machine goes through here: the log line,
    // and the Overtake hold when a Safety Car (3) or red flag (4) ends.
    function flag(prev, next) {
      logFlag(prev, next);
      noteLevel(next);
      // A step DOWN that stays a VSC or a safety car keeps the withdrawal cue
      // (#5715). An escalation is a new call, not a restart (#14989).
      if (prev !== next && (next < LEVEL.VSC || prev < LEVEL.VSC || next > prev)) {
        st.caution.endCued = false; st.caution.endNotBefore = 0;
      }
      if (prev >= LEVEL.SC && next < LEVEL.SC) {
        const lap = port.leaderLap;
        st.otHoldLap = lap === null ? null : (lap | 0);
      }
      // Passing stays off past the flag: say so, so the penalty is never a surprise (#16707). create(G) keeps it from a player already over the line.
      if (scLive.tail && isNeutral(prev) && !isNeutral(next) && !st.replayOwned) port.announce(scLive.note, 4, "warning");
    }

    // Turning it OFF also DROPS a flying flag and publishes it (#11612), or the
    // HUD and guests keep a safety car nothing maintains.
    function setEnabled(on) {
      enabled = !!on;
      port.writeCaution(enabled);
      // …not a RED: its procedure still owes the restart (#8345 F4).
      // …and a script hold outlives it: real-race re-holds only on a change (#10720).
      // …but neutralSeq lives on: cars' _glSeq stamps hold it (#13094 m1).
      // …and a guest's flag is the host's: dropped here, it read GREEN until the host's next change (#16274).
      if (!enabled && !mirrors() && !isRed(st.caution.level)) { const h = st.scriptHeld, c = st.scriptCause, seq = neutralSeq; reset(); neutralSeq = seq; st.scriptHeld = h; st.scriptCause = c; rehold(); publish(); }
      return enabled;
    }

    /** A networked guest: its flag mirrors the host's. */
    const mirrors = () => port.networkActive() && !port.ownsRaceControl();

    function publish() {
      if (!port.networkActive() || !port.ownsRaceControl()) return;
      // total/sectors ride in the payload, so they must be in the change key —
      // an evolving hazard picture at a constant level went un-republished and
      // froze the guest's counts.
      // stormSince / wxHeld / capHoldLevel ride the key too (#8342 row 1): a storm
      // that starts under a debris safety car, or a window that ends while the
      // level stays put, must still leave the host. capHoldT and stormLastT stay
      // out — both move every frame, and a guest ages the hold itself.
      const key = st.caution.level + "|" + st.caution.sector + "|" + st.caution.cause + "|" + st.caution.phase +
        "|" + st.caution.total + "|" + (st.caution.sectors ? st.caution.sectors.join(",") : "") +
        "|" + (st.stormSince == null ? "" : st.stormSince) + "|" + (st.stormAtStart ? 1 : 0) +
        "|" + st.wxHeld + "|" + st.capHoldLevel + "|" + (st.caution.endCued ? 1 : 0) + "|" + st.wxR;
      if (key === st.sent) return;
      st.sent = key;
      port.reportCaution({
        level: st.caution.level, sector: st.caution.sector, frac: st.caution.frac,
        cause: st.caution.cause, total: st.caution.total, sectors: st.caution.sectors,
        sinceT: st.caution.sinceT, phase: st.caution.phase,
        // #8342 row 1: the storm clock and the cap hold ride this snapshot, so a
        // peer that takes race control over does not seed them again in stormTick.
        stormSince: st.stormSince, stormAtStart: st.stormAtStart, stormLastT: st.stormLastT,
        wxHeld: st.wxHeld, capHoldT: st.capHoldT, capHoldLevel: st.capHoldLevel,
        endCued: !!st.caution.endCued, wxR: st.wxR,
        flagAgeT: st.flagAgeT, flagPeak: st.flagPeak,   // the cap clock (#15595)
      });
    }

    // Reset the live caution fields to GREEN in place (never `caution = blank()`,
    // which would also wipe `total`/`sectors` that callers still need to read).
    function dropToGreen() {
      const prev = st.caution.level;
      st.caution.level = 0; st.caution.sector = -1; st.caution.frac = 0;
      st.caution.cause = ""; st.caution.sinceT = 0; st.caution.phase = "";
      st.flagAgeT = 0; st.flagPeak = 0;
      st.stopOwned = false; st.holdOwned = false;
      clearScLive();
      flag(prev, 0);
    }


    // B5.12.4 / B5.13.6 (#10588): "VSC ENDING" and "SAFETY CAR IN THIS LAP" go
    // out while that flag is still showing, and only when the neutralisation
    // itself is ending (yellow or green — a step between VSC and SC is not
    // the withdrawal). A foreseeable end is cued early so the hold and the
    // hard cap do not grow. A picture that clears only after the hold waits
    // END_LEAD_S. A scripted window and the hard cap drop on their own clocks
    // (the message rides that tick). The storm path has its own cue (wxR).
    const END_LEAD_S = 15;
    function cueEnd(lv, notBefore) {
      if (st.caution.endCued) return;
      port.announce(lv === LEVEL.SC ? "SAFETY CAR IN THIS LAP" : "VSC ENDING", 3, "info");
      st.caution.endCued = true; st.caution.endNotBefore = notBefore;
      publish();
    }
    function preemptEnd(desired) {
      const lv = st.caution.level;
      if (lv < LEVEL.VSC || lv > LEVEL.SC) return;
      if (lv === LEVEL.SC && st.wxR > 0) return;
      // A hold is exempt from the cap, so nothing ends under it, whoever owns the flag (#15501).
      if (covered()) { st.caution.endCued = false; st.caution.endNotBefore = 0; return; }
      const age = st.flagAgeT;
      const cap = isNeutral(Math.max(st.flagPeak, lv)) ? SC_MAX : YELLOW_MAX;
      const capLead = age >= cap - END_LEAD_S;
      // A sample that wanted out, then a picture that is still a VSC or a
      // safety car, was not the withdrawal. Leave the cue in place only for
      // the hard cap, which drops whether or not the picture clears.
      if (desired >= LEVEL.VSC && !capLead) {
        st.caution.endCued = false; st.caution.endNotBefore = 0;
        return;
      }
      if (st.caution.endCued) return;
      if (desired < LEVEL.VSC) {
        const hold = lv === LEVEL.SC ? SC_HOLD : MIN_HOLD;
        // Past the hold the lead runs from the call (#14989).
        if (st.caution.sinceT >= hold) cueEnd(lv, st.caution.sinceT + END_LEAD_S);
        else if (st.caution.sinceT >= hold - END_LEAD_S) cueEnd(lv, hold);
        else if (capLead) cueEnd(lv, st.caution.sinceT + cap - age);
      } else if (capLead) cueEnd(lv, st.caution.sinceT + cap - age);
    }
    function endLeadClear(next) {
      const lv = st.caution.level;
      if (next >= LEVEL.VSC || lv < LEVEL.VSC || lv > LEVEL.SC) return true;
      if (lv === LEVEL.SC && st.wxR > 0) return true;
      const age = st.flagAgeT;
      const cap = isNeutral(Math.max(st.flagPeak, lv)) ? SC_MAX : YELLOW_MAX;
      if (age >= cap || (st.holdOwned && next <= st.held)) {
        if (!st.caution.endCued) cueEnd(lv, age);
        return true;
      }
      if (!st.caution.endCued) cueEnd(lv, st.caution.sinceT + END_LEAD_S);
      return st.caution.sinceT >= st.caution.endNotBefore - 1e-6;
    }

    function picture(hz) {
      const pic = resolveHazards(hz, st.stopPic, port.networkActive());
      // Practice (#12246, #11255 A5 decision A): real FP flies yellows, VSC and
      // red flags but never a safety car, so an SC-worthy picture holds at VSC.
      // RED is kept (the session can still be stopped).
      if (port.practice && pic.level === LEVEL.SC) { pic.level = LEVEL.VSC; pic.cause = "VSC"; }
      return pic;
    }
    // Does a hold fly at least this flag? Nothing caps or ends it then.
    const covered = () => st.held > LEVEL.GREEN && st.caution.level <= st.held;
    // Is this level still under the re-arm hold a capped flag left?
    const masked = (level) => st.capHoldT > 0 && level <= st.capHoldLevel;

    // The hard-cap drop, shared by the live-query path and the debris-inactive
    // freeze path. Returns true when the flag just dropped to GREEN.
    function capDropIfExpired() {
      if (st.caution.level === LEVEL.GREEN || isRed(st.caution.level)) return false;   // red runs its own procedure
      // The episode's PEAK sets the cap: an SC stepping down to a VSC is still
      // one neutralisation, capped at SC_MAX from when it was raised.
      const cap = isNeutral(Math.max(st.flagPeak, st.caution.level)) ? SC_MAX : YELLOW_MAX;
      if (st.flagAgeT < cap) return false;
      if (!endLeadClear(LEVEL.GREEN)) return false;
      st.capHoldLevel = Math.max(st.flagPeak, st.caution.level);   // the episode's peak capped — see the re-raise gate below
      dropToGreen();
      st.capHoldT = CAP_REARM_HOLD;
      publish();
      return true;
    }

    // PERF-HUNT-2 S8: game.js flushes once per display frame (port._s8Stamp). A
    // second update with the same stamp is a no-op; tests that omit the stamp
    // keep the per-call behaviour.
    let _s8Done = null;
    function update(dt) {
      const stamp = port._s8Stamp;
      if (stamp != null && stamp === _s8Done) return;
      if (stamp != null) _s8Done = stamp;   // after the match check; call sites pass finite dt
      // Before any gate, so the card hides once the race is over.
      if (typeof port.playerWait === "function") port.playerWait();
      // State reset BEFORE the ownership gate (a guest's mirror would keep the
      // last flag after the race). A lone lap (TT, quali) has no field to
      // protect: its own cones raised a VSC there. Same reset as "not racing".
      if ((port.state !== "race" && !(st.replayOwned && port.state === "count")) || port.timeTrial || port.session === "quali") {
        // `raced`: a race that ended GREEN still leaves storm, Overtake-hold, stopped-car
        // and lap-stamp state (#16220). Once per race, so a hold() set while waiting stays.
        if (st.raced || st.caution.level !== LEVEL.GREEN || st.capHoldT || st.replayOwned) reset();
        st.lowGripNoted = false;
        noteLevel(LEVEL.GREEN);
        return;
      }
      st.raced = true;
      if (st.replayOwned) return;   // WATCH owns the whole flag snapshot, including GREEN and RED
      noteLevel(st.caution.level);   // every peer, before the ownership gate (a guest's applied flag)
      // The LOW GRIP note, once a race, on every peer (it is read off the
      // shared weather, not the flag): the one place the player is told why the
      // Overtake button went dead in the wet. Retried until the banner takes it.
      if (!st.lowGripNoted && lowGrip()) {
        st.lowGripNoted = port.announce("LOW GRIP — OVERTAKE OFF", 3, "warning") !== false;
        if (st.lowGripNoted) Log.info("race", "Overtake disabled why=low-grip raceT=" + (+port.raceT || 0).toFixed(1));
      }
      // Aged on a guest too (#7077 K6): apply() lands only on a change.
      // The hold is exempt from the cap: its time is not the hazard's (#15501).
      if (st.caution.level !== LEVEL.GREEN) { st.caution.sinceT += dt; if (!covered()) st.flagAgeT += dt; }
      // Same reason for the re-arm hold (#7077 K5, #8342 row 1). It is not in
      // the publish key, so the peer who has been in the session already holds
      // the host's remainder when race control changes hands.
      if (st.capHoldT > 0) {
        st.capHoldT = Math.max(0, st.capHoldT - dt);
        if (st.capHoldT === 0) st.capHoldLevel = 0;
      }
      syncScSkill();   // every peer: guests still run scQueueFrac/holdCap
      if (!port.ownsRaceControl()) return;
      // CAUTIONS off means no flag the local sim raises, the storm's included
      // (Bryce 2026-10-23: a storm SC flew with the row OFF). setEnabled(false)
      // resets wxHeld; this keeps a storm from raising it again. A hold a dropped host left (apply()) still has to
      // run out here: nothing else can end it, the hard cap skips a held flag (#16043 N5).
      if (enabled || st.wxHeld) stormTick();
      // A SCRIPTED held flag flies whether or not the hazard loop is switched
      // on: the player's CAUTIONS setting governs the sim, not a race replayed by script.
      if (st.held > st.caution.level && !isRed(st.caution.level)) {
        const prev = st.caution.level;
        st.caution.level = st.held; st.caution.sector = -1; st.caution.frac = 0;
        st.caution.cause = st.heldCause; st.caution.sinceT = 0; st.caution.phase = "";
        episode(st.held);
        st.holdOwned = true;
        flag(prev, st.held);
        publish();
      }
      // After the hold can raise the SC, so the first flying tick already arms.
      syncScSkill();
      // A RED FLAG RUNS ITS PROCEDURE WHATEVER THE SWITCH SAYS: apply() can land
      // one with CAUTIONS off, and a red that never ages never restarts.
      if (isRed(st.caution.level)) {
        // The red procedure: no hazard query, no cap — it ends in exactly ONE
        // restart request. The re-arm hold then keeps the same (not yet
        // cleared) picture from raising a second flag before game.js clears
        // the surface on the restart.
        st.caution.phase = st.caution.sinceT < RED_STOP ? "stopping" : "held";
        if (st.caution.sinceT >= RED_STOP + RED_HOLD) {
          st.restartWanted = true;
          st.capHoldLevel = LEVEL.RED; st.capHoldT = CAP_REARM_HOLD;
          dropToGreen();
        }
        publish();
        return;
      }
      // CAUTIONS off: no hazard loop, but a flag already flying (a host's,
      // applied before the guest took race control back on a disconnect) must
      // still age out at the hard cap, or its safety car stays out forever.
      if (!enabled) {
        if (!covered()) capDropIfExpired();
        return;
      }
      st.stopQueryT += dt;
      if (st.stopQueryT >= QUERY_EVERY) { st.stopQueryT -= QUERY_EVERY; st.stopPic = port.stopped ? port.stopped(QUERY_EVERY) : null; }
      const debrisOn = DebrisWorld.active();
      if (!debrisOn && !st.stopPic && !st.stopOwned) {
        // Debris inactive mid-flag: the LEVEL freezes (test-asserted), counts clear (#11612),
        // it keeps AGEING, so the hard cap fires (a trapped Rapier world pinned an SC).
        if (st.caution.total) { st.caution.total = 0; st.caution.sectors = [0, 0, 0]; publish(); }
        if (!covered()) capDropIfExpired();
        return;
      }
      st.queryT += dt;
      if (st.queryT < QUERY_EVERY) return;
      // Subtract, don't zero: resetting to 0 made the real cadence
      // ceil(0.25/dt)·dt and the capHold debit ~6% short at 60/30 fps.
      st.queryT -= QUERY_EVERY;

      const hz = debrisOn ? DebrisWorld.hazards() : NO_HAZARDS;
      const pic = picture(hz);
      let desired = pic.level, dsector = pic.sector, dfrac = pic.frac, dcause = pic.cause;
      const fromStop = pic.fromStop;
      st.caution.total = pic.total;
      st.caution.sectors = hz.sectors.slice();

      // HARD CAP: a flag flown for its full cap drops to GREEN even while the
      // hazard picture persists (one never-despawning shard held an SC all race).
      // capHold stops an instant re-raise from the SAME stale picture; new
      // hazards re-arm after it expires.
      const lifted = st.held > LEVEL.GREEN && desired < st.held;
      if (lifted) { desired = st.held; dsector = -1; dfrac = 0; dcause = st.heldCause; }
      if (!covered() && capDropIfExpired()) return;
      preemptEnd(desired);

      if (desired > st.caution.level) {
        // The hold suppresses a re-raise from the SAME stale picture, but must
        // never mask an ESCALATION: debris growing from a local yellow into a
        // safety-car pile has to fly, or the race runs green through a real
        // SC-worthy event for the length of the hold.
        if (masked(desired) && desired !== st.held) { publish(); return; }
        const prev = st.caution.level;
        st.caution.level = desired; st.caution.sector = dsector; st.caution.frac = dfrac;
        st.caution.cause = dcause; st.caution.sinceT = 0;
        st.caution.phase = desired === LEVEL.RED ? "stopping" : "";
        episode(desired);
        st.stopOwned = fromStop;
        flag(prev, desired);
      } else if (desired < st.caution.level) {
        if (st.caution.sinceT >= (isSC(st.caution.level) ? SC_HOLD : MIN_HOLD) && endLeadClear(desired)) {
          const prev = st.caution.level;
          st.caution.level = desired;
          if (desired !== LEVEL.YELLOW) st.caution.sector = -1;
          else if (dsector >= 0) st.caution.sector = dsector;
          else if (hz.worst && hz.worst.sector >= 0) st.caution.sector = hz.worst.sector;
          else st.caution.sector = 0;
          st.caution.frac = dfrac; st.caution.cause = dcause; st.caution.sinceT = 0;
          st.stopOwned = fromStop && desired > LEVEL.GREEN;
          if (desired === LEVEL.GREEN) { st.flagAgeT = 0; st.flagPeak = 0; }   // ends the episode (#8569)
          flag(prev, desired);
        }
      } else {
        // Ownership follows the source at an equal level too (#7088 F2: a stale yellow).
        st.stopOwned = fromStop && desired > LEVEL.GREEN;
        if (desired === LEVEL.YELLOW && dsector >= 0) { st.caution.sector = dsector; st.caution.frac = dfrac; }   // track the worst sector
      }
      // A masked picture carries nothing, even at the hold's own level (#15501).
      st.holdOwned = covered() && (lifted || masked(pic.level));
      publish();
      syncScSkill();
    }

    // The host's word, off the wire: every field is coerced, because info()
    // runs sinceT.toFixed() for the HUD every frame and a single CAUTION with
    // `sinceT: "x"` would throw there until LoopHealth killed the loop.
    const num = (v) => (Number.isFinite(v) ? v : 0);
    function apply(d) {
      if (!d || typeof d !== "object") return false;
      st.replayOwned = d.replay === true;   // an ordinary apply releases recorded ownership
      st.holdOwned = false;   // the host's flag, not a local hold's
      const prev = st.caution.level, since = st.caution.sinceT;
      st.caution.level = Math.max(0, Math.min(4, d.level | 0));
      st.caution.sector = Number.isInteger(d.sector) && d.sector >= -1 ? d.sector : -1;
      st.caution.frac = num(d.frac);
      st.caution.cause = typeof d.cause === "string" ? d.cause.slice(0, 64) : "";
      st.caution.total = Math.max(0, num(d.total));
      if (Array.isArray(d.sectors)) st.caution.sectors = d.sectors.slice(0, 3).map(num);
      st.caution.sinceT = Math.max(0, num(d.sinceT));
      st.caution.phase = typeof d.phase === "string" ? d.phase.slice(0, 16) : "";
      // The episode clock off the wire: at least the host's time at this level
      // (a guest that takes race control over keeps capping from there).
      if (st.caution.level === LEVEL.GREEN || prev === LEVEL.GREEN) { st.flagAgeT = 0; st.flagPeak = 0; }
      if (st.caution.level > st.flagPeak) { st.flagPeak = st.caution.level; st.flagAgeT = 0; }
      // Not the time under a hold, which sinceT counts too: at an unchanged level only the drift is added (#15501).
      if (!covered() && !((d.wxHeld | 0) >= st.caution.level)) {
        st.flagAgeT = prev === st.caution.level ? st.flagAgeT + Math.max(0, st.caution.sinceT - since) : Math.max(st.flagAgeT, st.caution.sinceT);
      }
      // The host's own cap clock when it is sent: a storm's time cannot be told from sinceT (#15595). An older peer sends none.
      if (st.caution.level > LEVEL.GREEN && Number.isFinite(d.flagAgeT) && d.flagAgeT >= 0) {
        st.flagAgeT = d.flagAgeT;
        if (Number.isInteger(d.flagPeak)) st.flagPeak = Math.max(st.caution.level, Math.min(LEVEL.RED, d.flagPeak));
      }
      flag(prev, st.caution.level);
      // Same snapshot (#8342 row 1). A field that is absent leaves the local
      // clock alone, so an older payload cannot wipe a storm this peer seeded.
      if ("stormSince" in d) {
        const n = d.stormSince == null ? null : +d.stormSince;
        st.stormSince = n == null || !Number.isFinite(n) ? null : n;
      }
      if ("stormAtStart" in d) st.stormAtStart = !!d.stormAtStart;
      if ("stormLastT" in d) st.stormLastT = Math.max(0, Number.isFinite(+d.stormLastT) ? +d.stormLastT : 0);
      if ("wxHeld" in d) {
        st.wxHeld = Math.max(0, Math.min(LEVEL.SC, d.wxHeld | 0));
        rehold();
        // The host's storm hold is now this peer's: easing must be able to drop it.
        if (st.wxHeld > LEVEL.GREEN && st.caution.level <= st.wxHeld && !isRed(st.caution.level)) st.holdOwned = true;
      }
      if ("capHoldT" in d) st.capHoldT = Math.max(0, Math.min(CAP_REARM_HOLD, Number.isFinite(+d.capHoldT) ? +d.capHoldT : 0));
      if ("capHoldLevel" in d) st.capHoldLevel = Math.max(0, Math.min(LEVEL.RED, d.capHoldLevel | 0));
      if ("endCued" in d) st.caution.endCued = !!d.endCued;   // after flag()
      if ("wxR" in d) st.wxR = Number.isFinite(+d.wxR) ? +d.wxR : 0;
      syncScSkill();
      return true;
    }

    // Fly a flag by script (level 1-3; 0 releases). Returns the held level.
    // Lowering or releasing takes effect NOW: the script's windows are laps,
    // not hazard flicker, so a flag the hold itself raised (level <= the old
    // hold) steps straight down to the new level rather than waiting on the
    // hazard loop — which with debris off, or the switch off, never lowers it.
    function hold(level, cause) {
      st.scriptHeld = Math.max(0, Math.min(3, level | 0));
      st.scriptCause = st.scriptHeld ? (typeof cause === "string" && cause ? cause.slice(0, 64) : LABEL[st.scriptHeld]) : "";
      if (st.scriptHeld) Log.info("game", "RaceControl hold " + LABEL[st.scriptHeld] + " (" + st.scriptCause + ")");
      rehold();
      return st.scriptHeld;
    }
    // Combine the two holders into `held`, and step a flag the OLD hold raised
    // straight down to the new one (hold()'s rule, for either holder).
    function rehold() {
      const prevHeld = st.held;
      st.held = Math.max(st.scriptHeld, st.wxHeld);
      st.heldCause = !st.held ? "" : st.scriptHeld >= st.wxHeld ? st.scriptCause : "STORM";
      if (st.holdOwned && st.held < st.caution.level && st.caution.level <= prevHeld && !isRed(st.caution.level)) {
        // A lower hazard can outlive the hold: hand off to it directly, with no green gap until the next query (#15457).
        const pic = enabled && port.ownsRaceControl() ? picture(DebrisWorld.active() ? DebrisWorld.hazards() : NO_HAZARDS) : null;
        const hazard = pic && pic.level > st.held && !masked(pic.level) ? pic : null;
        // Never up from here: a picture that outgrew the flag keeps it, and the hazard loop escalates.
        const next = hazard ? Math.min(hazard.level, st.caution.level) : st.held;
        if (next < LEVEL.VSC && !endLeadClear(st.held)) return st.held;
        if (next === LEVEL.GREEN) dropToGreen();
        else {
          const prev = st.caution.level;
          st.caution.level = next; st.caution.sector = hazard ? hazard.sector : -1; st.caution.frac = hazard ? hazard.frac : 0;
          st.caution.cause = !hazard ? st.heldCause : hazard.level > next ? LABEL[next] : hazard.cause; st.caution.sinceT = 0; st.caution.phase = "";
          // A new episode, as the green drop made it: the hold is exempt from the cap, so its time is not the hazard's.
          if (hazard) { st.holdOwned = false; st.stopOwned = hazard.fromStop; st.flagAgeT = 0; st.flagPeak = next; }
          flag(prev, next);
        }
        publish();
      }
      return st.held;
    }

    // STORM → SAFETY CAR (js/race/storm.js). Heavy rain takes the drivers'
    // VISIBILITY, so race control does what the FIA does: a race STARTED in a
    // storm runs behind the safety car (2025 Belgian GP — formation lap, red
    // for visibility, restart behind the SC), and a storm rolling in mid-race
    // brings it out until the storm eases back to rain. Bounded both ways
    // (Storm.SC_START_S / SC_ROLL_S) so a race that STAYS a storm still races.
    // Read off raceWeather — on the shared clock in a friend race — and only on
    // the race-control owner, so it is deterministic and a guest mirrors it.
    // The existing hold machinery flies it: exempt from the SC cap; the AI
    // queue and the Overtake rule (B7.2.2c) follow the level as for any safety
    // car. OFF raises no flag: update() then calls it only to end an inherited hold.
    function stormTick() {
      const S = typeof Storm !== "undefined" ? Storm : null;
      const t = typeof port.raceT === "number" && Number.isFinite(port.raceT) ? port.raceT : 0;
      // A practice rewind (driving-coach restoreWorld) sets raceT back: carry the storm's start with it, or the
      // window measures t - stormSince across the jump and the SC stays out for the rewound span again (R2).
      if (t < st.stormLastT - 0.5) {
        const b = st.stormLastT - t;
        if (st.stormSince != null) st.stormSince -= b;
        if (st.wxR > 0) st.wxR -= b;   // a pending release rides the rewind too
      }
      st.stormLastT = t;
      const storm = S && S.is(port.raceWeather);
      // #10304: the cue goes out while the SC is still out, BEFORE the level
      // drops. st.wxR > 0 is the release time of a cued storm hold; -1 is a cue
      // owed to a SC a hazard or script hold still carries (#8171), paid on the
      // tick that holder lets the level go. An ease (not known ahead) holds a
      // carried SC 0.5 s past its cue; a window end (known) is cued 15 s ahead.
      // An owed cue is the holder's own end cue (cueEnd, still at SC), so it is
      // settled, never announced, once the level leaves SC: RED replaced that
      // SC (G022), or it has already come in (#11564 A6).
      if (st.wxR < 0 && st.caution.level !== SC) st.wxR = 0;
      if (!storm) {
        if (st.stormSince != null) Log.info("race", "storm eased raceT=" + t.toFixed(1));
        st.stormSince = null;
        if (st.wxHeld) {
          if (!(st.wxR > 0) && wxCarries()) wxCue(t + 0.5);
          if (!(st.wxR > 0) || t >= st.wxR) wxRelease();
        }
        return;
      }
      if (st.stormSince == null) {
        st.stormSince = t; st.stormAtStart = t < 2;
        // Practice holds a VSC, never an SC (#12246); the window and release are the same.
        const fp = !!port.practice;
        st.wxHeld = fp ? LEVEL.VSC : LEVEL.SC; st.wxR = 0; rehold();
        Log.info("race", "storm " + (fp ? "VSC" : "SC") + " deployed start=" + st.stormAtStart + " raceT=" + t.toFixed(1));
        port.announce(fp ? "STORM — VIRTUAL SAFETY CAR" : st.stormAtStart ? "STORM — START BEHIND THE SAFETY CAR" : "STORM — SAFETY CAR DEPLOYED", 3, "warning");
        return;
      }
      const end = st.stormSince + (st.stormAtStart ? S.SC_START_S : S.SC_ROLL_S);
      if (st.wxHeld && !(st.wxR > 0) && t >= end - 15 && wxCarries()) wxCue(end);
      if (st.wxHeld && t >= end) {
        wxRelease();
        Log.info("race", "storm " + (port.practice ? "VSC" : "SC") + " in (visibility window over) raceT=" + t.toFixed(1));
      }
    }
    // Would letting the storm hold go bring the SC in? rehold()'s step-down
    // rule for the storm holder: an owned storm SC no script hold carries.
    const wxCarries = () => st.holdOwned && st.wxHeld >= SC && st.caution.level === SC && st.scriptHeld < SC;
    function wxCue(r) { st.wxR = r; port.announce("STORM EASING — SAFETY CAR IN THIS LAP", 3, "info"); publish(); }
    // Drop the storm hold. Uncued while another holder keeps the SC: owe the cue (-1).
    function wxRelease() { const owe = !(st.wxR > 0); st.wxHeld = 0; rehold(); st.wxR = owe && st.caution.level === SC ? -1 : 0; }

    // The one-shot restart request at the end of a red-flag procedure.
    function takeRestart() { const r = st.restartWanted; st.restartWanted = false; return r; }

    // The re-arm hold exists for the SAME uncleared hazard picture. game.js
    // clears the surface on the very tick it consumes the restart (both the
    // re-grid and the declined path), so it drops the hold there: otherwise
    // capHoldLevel 4 masked every lower level too, and — the countdown never
    // ticking update() — all 45 s of it landed on the green running after the
    // restart, where a lap-1 pile-up got no yellow, VSC or SC.
    function clearHold() { st.capHoldT = 0; st.capHoldLevel = 0; port.stopped?.(-1); st.stopQueryT = 0; st.stopPic = null; st.stopOwned = false; }   // the restart re-grids: stale dwell must not flag it (#5557), nor a wreck already dealt with (#14778)
    // game.js redFlagRestart re-gridded the leader on `lap`: a pending hold follows it (#14989).
    function rewound(lap) {
      if (st.otHoldLap == null) return;
      st.otHoldLap = Number.isFinite(lap) ? (lap | 0) : st.otHoldLap - 1;
    }

    // OVERTAKE (Art. B7.2.2, Issue 09): disabled before the start or resumption
    // of a race and enabled once the leader has crossed the Detection Line for
    // the first time after it (b); disabled while the SAFETY CAR is deployed and
    // enabled after all cars have crossed the Control Line once it has entered
    // the pit entry (c). A local yellow or a VSC does not take it away
    // (game.js holds the CAR's use of it under a VSC, as BOOST is held). THE
    // GAME'S SIMPLIFICATION: the timing line stands in for both lines — the
    // start enables it once the leader is past lap 1, and both holds (a red
    // flag's resumption and the safety car) end at the leader's next crossing
    // (otHoldLap, set in flag()).
    // LOW GRIP (B7.1.2(b) / B7.2.2(d)): the conditions call for treaded tyres.
    // Overtake is off and active aero only partial (game.js aeroWetK). Read
    // live, so a weather arc that dries the track hands both back.
    // ONE READ PER STEP (#7070, #6506 row 2): every paceVmax / xVmaxGain of every
    // car asked this through aeroWetK. game.js brackets its per-car loop with
    // stepGrip(true/false) AFTER wxArc.tick, and nothing in that loop moves the
    // weather, so the first read inside the window answers all of it. Outside
    // a window (HUD, agent hooks, tests) it stays live.
    let gripWin = false, gripMemo = -1;
    function lowGrip() {
      if (gripWin && gripMemo >= 0) return gripMemo === 1;
      const on = typeof TyreModel !== "undefined" && port.raceWeather != null && TyreModel.treadFor(port.raceWeather, port.wetness()) > 0;
      if (gripWin) gripMemo = on ? 1 : 0;
      return on;
    }
    function stepGrip(on) { gripWin = on; gripMemo = -1; }
    // May a car EARN Overtake at the Detection Line now? Not under the Safety
    // Car or red flag (a bunched queue would all earn it for the restart lap),
    // nor in low grip. The lap-1 / after-SC line hold is otEnabled's, at use;
    // an allowance GRANTED while otEnabled is false is held by OvertakeMode
    // (lines/arm, _otHold) until it is true again (#6546 P9).
    function otDetectOpen() { return st.caution.level < LEVEL.SC && !lowGrip(); }
    function otEnabled() {
      // Time Trial is a solo game mode, not an FIA session: Overtake stays off.
      // Qualifying is an LTCS (B7.2.3(b)): on whenever it is enabled, including
      // lap 1. A race keeps the leader-lap and post-SC holds (B7.2.2).
      if (port.timeTrial) return false;
      if (st.caution.level >= LEVEL.SC || lowGrip()) return false;
      if (port.session === "quali") return true;
      const lap = port.leaderLap;
      if (!(lap > 1)) return false;
      // Never cleared here: a red flag's regrid rewinds the lap AFTER the drop,
      // so a read in between must not spend the hold. Laps only rise otherwise.
      return st.otHoldLap == null || lap > st.otHoldLap;
    }

    function info() {
      return {
        level: st.caution.level, label: LABEL[st.caution.level] || "GREEN",
        sector: st.caution.sector, frac: st.caution.frac, total: st.caution.total,
        sectors: st.caution.sectors, sinceT: +st.caution.sinceT.toFixed(2),
        cause: st.caution.cause, phase: st.caution.phase, enabled, lowGrip: lowGrip(),
      };
    }

    // SC restart / unlap flags (#13593). The machine never sees the grid: queue
    // and hold (already handed cars by game.js) read scLive. CAUTIONS off clears.
    function syncScSkill() {
      if (!(enabled || mirrors()) || !isSC(st.caution.level)) { if (scLive.on) clearScLive(); return; }
      scLive.on = true;
      scLive.seed = (typeof port.seed === "function" ? port.seed() : 1) >>> 0 || 1;
      const restart = !!(st.caution.endCued || st.wxR > 0);
      if (restart && !scLive.restart) { scLive.restartU = restartU(scLive.seed); scLive.cueSet = false; }
      scLive.restart = restart;
      if (st.caution.sinceT >= UNLAP_AFTER_S) scLive.unlap = true;
      // Called only once a running car is a full lap down (#14774).
      if (scLive.unlap && !scLive.unlapCued && scLive.lapped) {
        port.announce("LAPPED CARS MAY NOW OVERTAKE", 3, "info");
        scLive.unlapCued = true;
      }
      if (!scLive.tyreCued && port.tyresOn()) {
        port.announce("TYRES COOLING, WEAVE", 3, "info");
        scLive.tyreCued = true;
      }
    }

    return {
      update, apply, reset, snapshot, load, setEnabled, otEnabled, otDetectOpen, lowGrip, stepGrip, info, hold,
      get level() { return st.caution.level; },
      get sector() { return st.caution.sector; },
      get restartQueued() { return st.restartWanted; },
      takeRestart, clearHold, rewound,
      get enabled() { return enabled; },
    };
  }
  // SAFETY CAR QUEUE (B5.13: every car queues up behind the Safety Car, no
  // more than ten car lengths apart). One flat 0.45 × vTop cap for all would
  // FREEZE the gaps, so a stop under the SC would save nothing. The LEADER runs
  // the SC pace, and a car more than SC_QUEUE_GAP s (measured
  // at that pace) behind the car ahead ON THE ROAD may run up to SC_CATCH until
  // it has closed, blended over the next second so the cap never chatters.
  // Returns a FRACTION of vTop() — the caller multiplies, so it rides PACE.
  const SC_PACE = 0.45, SC_CATCH = 0.6, SC_QUEUE_GAP = 1.0;
  // Restart window (#13593): after "SAFETY CAR IN THIS LAP" the leader sets
  // pace inside [RESTART_LO, RESTART_HI] until the control line. An AI leader
  // draws the punch-it point from the race seed, never simRnd (draw-count
  // contract). Punch-it is a fraction of the 15 s cue at SC pace. Followers may
  // match the leader once it goes (restartFollowPace). Unlapping
  // lets a car a lap down run UNLAP_PACE past the queue.
  const RESTART_LO = 0.38, RESTART_HI = 0.58, UNLAP_PACE = 0.72, UNLAP_AFTER_S = 8, RESTART_LEAD_S = 15;
  const WEAVE_STEER = 0.22, AI_WEAVE = 0.65;
  // Live SC-skill flags for the module-level queue/hold rules. A const bag, not
  // a `let`: the SimState census counts lets, and reset()/dropToGreen clear it.
  const scLive = {
    on: false, restart: false, unlap: false, playerLeads: false,
    aiPace: SC_PACE, seed: 1, restartU: 0, cueProg: 0,
    unlapCued: false, tyreCued: false, leaderLap: 0, cueSet: false,
    level: 0, tail: false,     // noteLevel's: the flag now, and a safety car flew since the last red or reset (lineHeld)
    note: "NO PASSING UNTIL THE LINE",
    total: 0, lapped: false,   // scQueueFrac's: the lap length, and whether a running car is lapped
    // Per step: cars[] slot of the last scQueueFrac caller (-1 = field not stamped), the leader it was stamped for, byLead built.
    at: -1, atLeader: null, led: false,
  };
  function hash32(str) {
    let h = 0x811c9dc5;
    const s = String(str);
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    return h >>> 0;
  }
  function restartU(seed) { return hash32(String(seed >>> 0) + ":sc-restart") / 4294967296; }
  function clampLeaderPace(frac) {
    const f = typeof frac === "number" && isFinite(frac) ? frac : SC_PACE;
    return Math.min(RESTART_HI, Math.max(RESTART_LO, f));
  }
  // Lapped = a full lap down by PROGRESS (#14774). Lap counters differ for the whole field each time the
  // leader starts a lap. A lapped car that has passed the leader is no longer lapped: it catches up the queue.
  function lappedOf(c, leader) {
    return !!(c && leader && c !== leader && scLive.total > 0 && snapProg(leader) - snapProg(c) >= scLive.total);
  }
  function unlapOrder(cars, leader) {
    const live = [];
    for (let i = 0, n = cars ? cars.length : 0; i < n; i++) {
      const c = cars[i]; if (c && !isOut(c)) live.push(c);
    }
    const lead = [], lapd = [];
    for (const c of live) (lappedOf(c, leader) ? lapd : lead).push(c);
    const byProg = (a, b) => (b.prog || 0) - (a.prog || 0);
    lead.sort(byProg); lapd.sort(byProg);
    return lead.concat(lapd);
  }
  function clearScLive() {
    const cars = scLive.cars;
    scLive.on = false; scLive.restart = false; scLive.unlap = false;
    scLive.playerLeads = false; scLive.aiPace = SC_PACE;
    scLive.restartU = 0; scLive.cueProg = 0;
    scLive.unlapCued = false; scLive.tyreCued = false; scLive.leaderLap = 0;
    scLive.cueSet = false;
    scLive.cars = null; scLive.total = 0; scLive.lapped = false; scLive.at = -1;
    if (cars) for (let i = 0; i < cars.length; i++) if (cars[i]) cars[i]._scWeave = 0;
  }
  function aiRestartPace(leader, vTop) {
    const point = 0.22 + 0.56 * scLive.restartU;
    const gone = Math.max(0, (snapProg(leader) || 0) - scLive.cueProg);
    const window = Math.max(80, (vTop > 0 ? vTop : 90) * SC_PACE * RESTART_LEAD_S);
    const need = window * point;
    if (gone < need) return SC_PACE;
    const t = Math.min(1, (gone - need) / Math.max(1, window * 0.12));
    return SC_PACE + (RESTART_HI - SC_PACE) * t;
  }
  // The pace a follower may match in the restart window (#14774): an AI leader's drawn cap, or the speed a
  // leading player is really doing. SC_PACE until the leader goes; never past the top of the band.
  function restartFollowPace(leader, vTop) {
    if (!scLive.restart || !leader) return SC_PACE;
    if (!leader.human) return aiRestartPace(leader, vTop);
    return Math.max(SC_PACE, clampLeaderPace((snapSpeed(leader) || 0) / Math.max(1, vTop)));
  }
  // Other cars' pose from the per-tick traffic snapshot game.js stamps on every car
  // before any updateCar runs (as ai-corridor.js does), so a rival already moved this
  // tick does not shift the verdict with its place in cars[]. Live when unstamped.
  const snapProg = (o) => (Number.isFinite(o._snapProg) ? o._snapProg : o.prog);
  const snapSpeed = (o) => (Number.isFinite(o._snapSpeed) ? o._snapSpeed : o.speed);
  const outOr = (o, skip) => isOut(o) || (skip && skip(o));
  // THE FORWARD-GAP SEARCH, ONCE PER STEP (#3109 row 12): scored per car against the whole field it was
  // O(n²) a step under the SC. The snapshot is frozen for the step (stamped before beginLineStep), so the
  // first call sorts the field once by snapshot place on the lap and each car walks that ring forward from
  // its own place. Bit-identical: every candidate is still scored by the same `d` with the LIVE out()/self
  // checks (a car may pit or finish mid-loop), and the walk stops only once no later place can beat the
  // best d (RING_EPS ≫ the rounding between a place difference and d). Direct callers that did not
  // beginLineStep this `cars`, or a field with an unstamped car, take the plain scan.
  const RING_EPS = 1e-6;
  let ringCars = null, ringTotal = NaN, ringOk = false;
  const ring = [], ringKey = [];
  const lapPlace = (p, total) => M4.wrapMod(p, total);
  function ringFor(cars, total) {
    if (cars !== ringCars) return false;
    if (ringTotal === total) return ringOk;
    ringTotal = total; ringOk = false; ring.length = 0; ringKey.length = 0;
    for (let i = 0; i < cars.length; i++) {
      const o = cars[i], k = Number.isFinite(o._snapProg) ? lapPlace(o._snapProg, total) : NaN;
      if (!Number.isFinite(k)) return false;
      let j = ring.length;   // insertion sort: ~22 cars, no allocation
      while (j > 0 && ringKey[j - 1] > k) { ring[j] = ring[j - 1]; ringKey[j] = ringKey[j - 1]; j--; }
      ring[j] = o; ringKey[j] = k;
    }
    return (ringOk = true);
  }
  // THE OTHER TWO FIELD WALKS OF scQueueFrac, ONCE PER STEP (#15005 R1-4, R1-5), on the same armed step as the
  // ring (scLive.at / atLeader / led).
  const byLead = [], lappedCars = [];
  // The first car by snapshot progress that is not out, cars[] order on a tie. The order is frozen for the step,
  // out() is not (a car crosses into the lane mid-loop), so the walk asks it live, front first.
  function queueLeader(cars, total, skip) {
    let lead = null;
    if (!ringFor(cars, total)) {
      for (const o of cars) if (!outOr(o, skip) && (!lead || snapProg(o) > snapProg(lead))) lead = o;
      return lead;
    }
    if (!scLive.led) {
      scLive.led = true; byLead.length = 0;
      for (let i = 0; i < cars.length; i++) {
        const o = cars[i]; let j = byLead.length;
        while (j > 0 && byLead[j - 1]._snapProg < o._snapProg) { byLead[j] = byLead[j - 1]; j--; }
        byLead[j] = o;
      }
    }
    for (let i = 0; i < byLead.length; i++) if (!outOr(byLead[i], skip)) return byLead[i];
    return null;
  }
  function stampWeave(o) {
    if (isOut(o)) { o._scWeave = 0; return; }
    if (o.human) {
      const steer = Math.abs(o.steerCommand || 0);
      o._scWeave = steer >= WEAVE_STEER ? Math.min(1, steer) : 0;
    } else o._scWeave = AI_WEAVE;
  }
  // Every car's weave, and whether a running car is lapped, as of this call. A car's steer and out flags change
  // only in its own updateCar, which runs in cars[] order: a later call restamps the slots from the last caller
  // to this one. A new leader, an out-of-order caller or an unarmed step stamps the whole field.
  function stampField(c, cars, total, leader) {
    scLive.cars = cars; scLive.total = total;
    const armed = ringFor(cars, total);
    let at = -1;
    if (armed && scLive.at >= 0 && scLive.atLeader === leader) {
      for (let i = scLive.at; i < cars.length; i++) if (cars[i] === c) { at = i; break; }
      if (at >= 0) for (let i = scLive.at; i <= at; i++) stampWeave(cars[i]);
    }
    if (at < 0) {
      lappedCars.length = 0;
      for (let i = 0; i < cars.length; i++) {
        const o = cars[i];
        if (!o) continue;
        stampWeave(o);
        if (lappedOf(o, leader)) lappedCars.push(o);
        if (o === c) at = i;
      }
    }
    scLive.lapped = false;
    for (let i = 0; i < lappedCars.length; i++) if (!isOut(lappedCars[i])) { scLive.lapped = true; break; }
    scLive.at = armed ? at : -1; scLive.atLeader = leader;
  }
  // THE CAUTION RULE PER CAR (#7930 m5, #7506 phase 6): what each flag level asks
  // of a car on track, by level. `cap` is the speed cap as a fraction of vTop
  // (0 = none); `queue` caps through scQueueFrac's SC train instead; `hold` keeps
  // an AI in its place behind the car ahead (holdCap). game.js updateCar reads it.
  // Per level GREEN, YELLOW (local, no cap; its hold is per sector, so game.js asks aiYellowHold), VSC (a flat 0.6·vTop() cap, no delta: docs/PHYSICS.md), SC (the queue), RED (walking pace: every fade stays finite).
  const rule = (cap, queue, hold) => Object.freeze({ cap, queue, hold });
  const CAR_RULE = Object.freeze([rule(0, false, false), rule(0, false, false), rule(0.6, false, true), rule(0, true, true), rule(0.02, false, false)]);
  function carRule(level) { return CAR_RULE[level] || CAR_RULE[LEVEL.GREEN]; }
  function scQueueFrac(c, cars, total, leader, vTop, skip) {
    // A leader in the pit lane (or out) is not the front of the queue: the
    // first car still on track by cumulative prog is. Otherwise that car's
    // forward gap search wrapped to the tail of the field a lap away and it
    // ran SC_CATCH while it should be setting the SC pace.
    if (leader && outOr(leader, skip)) leader = queueLeader(cars, total, skip);
    if (!c || !(total > 0)) return SC_PACE;
    if (scLive.on && cars) stampField(c, cars, total, leader);
    // Any caller marks the cue: a guest never asks for a leader the host drives, and cars[] order must not matter.
    if (scLive.restart && !scLive.cueSet && leader) { scLive.cueProg = snapProg(leader) || 0; scLive.cueSet = true; }
    if (c === leader) {
      if (scLive.restart) {
        if (c.human) return RESTART_HI;
        scLive.aiPace = aiRestartPace(leader, vTop);
        return scLive.aiPace;
      }
      return SC_PACE;
    }
    if (scLive.unlap && lappedOf(c, leader)) return UNLAP_PACE;
    let gap = Infinity;
    if (ringFor(cars, total)) {
      const n = ring.length, kc = lapPlace(c.prog, total), from = kc - RING_EPS;
      let lo = 0, hi = n;   // first place >= from
      while (lo < hi) { const m = (lo + hi) >> 1; if (ringKey[m] < from) lo = m + 1; else hi = m; }
      for (let m = 0; m < n; m++) {
        const j = lo + m < n ? lo + m : lo + m - n;
        const w = ringKey[j] - kc + (lo + m < n ? 0 : total);   // non-decreasing along the walk
        if (w - RING_EPS >= gap) break;
        const o = ring[j];
        if (o === c || outOr(o, skip) || (scLive.unlap && lappedOf(o, leader))) continue;
        const d = ((snapProg(o) - c.prog) % total + total) % total;   // forward, on the road
        if (d > 0 && d < gap) gap = d;
      }
    } else {
      for (const o of cars) {
        if (o === c || outOr(o, skip) || (scLive.unlap && lappedOf(o, leader))) continue;
        const d = ((snapProg(o) - c.prog) % total + total) % total;   // forward, on the road
        if (d > 0 && d < gap) gap = d;
      }
    }
    const pace = restartFollowPace(leader, vTop);
    if (!Number.isFinite(gap)) return pace;
    const gapS = gap / Math.max(1, SC_PACE * vTop);   // seconds at the SC pace
    const t = Math.min(1, Math.max(0, gapS - SC_QUEUE_GAP));
    return Math.max(pace, SC_PACE + (SC_CATCH - SC_PACE) * t);
  }

  // NO PASSING UNDER A CAUTION — FOR THE AI TOO. The VSC/SC cap is a TOP speed,
  // not an order: cars on different lines through a corner simply drive past
  // each other (monza, measured in the Node VM: ~12 clean passes a
  // minute under VSC, up to 12 under the SC, the pass latch never engaged). So
  // the car ahead IN THE RUNNING ORDER — `ranked` is by cumulative prog, so a
  // lapped car is never "ahead" — is a speed ceiling once it is within HOLD_M:
  // never faster than it, easing off inside half that. A car the regs let you
  // pass (`fair`: finished, retired, pitting, stricken) is looked past to the
  // next one. Infinity = no car to hold behind.
  const HOLD_M = 12;
  // Beyond HOLD_M the ceiling is the speed that braking brings down to the car ahead's: at equal pace it never
  // binds, only behind a slow car. A local yellow (no delta cap to bound the closing speed) passes full
  // braking in `dec`, down to where that car is now. Under a VSC / SC (no `dec`) it is down to HOLD_M:
  // with no limit there a car 30 m back at the delta met one crawling out of a chicane at 6 m/s and ran past
  // it (#15518). v / 4 m/s² is gentle behind a crawler, which may still be slowing, and ~10 at the SC pace, so
  // a car catching the train (scQueueFrac) is not held up; gap / 50 frees a car too far back to need it yet.
  function holdCap(c, ranked, fair, dec) {
    // Unlapping (#13593): a car a lap down may pass the queue; lead-lap cars
    // look past those lapped cars so the train stays closed.
    const leader = ranked?.[0];
    if (scLive.unlap && lappedOf(c, leader)) return Infinity;
    // c.rank is its slot in `ranked` this step (game.js stamps it); indexOf only when it is not (#3109 row 12).
    let j = ranked ? ranked[c.rank - 1] === c ? c.rank - 1 : ranked.indexOf(c) : -1;
    while (--j >= 0) {
      const o = ranked[j];
      if (isOut(o) || fair?.(o) || (scLive.unlap && lappedOf(o, leader))) continue;
      const gap = snapProg(o) - c.prog, v = snapSpeed(o) || 0;
      return gap < HOLD_M ? Math.max(0, v * (gap < HOLD_M / 2 ? 0.9 : 1))
        : Math.sqrt(v * v + 2 * (dec * gap || (gap - HOLD_M) * (v / 4 + gap / 50)));
    }
    return Infinity;
  }

  // HOLD_M / SC_* / POST_FINISH_CAP stay module-local: holdCap, scQueueFrac and
  // finishDelay own the thresholds; no external caller reads the constants.
  const scSkill = Object.freeze({
    SC_PACE, RESTART_LO, RESTART_HI, UNLAP_PACE, UNLAP_AFTER_S,
    clampLeaderPace, restartU, unlapOrder, lappedOf,
    live: () => ({ on: scLive.on, restart: scLive.restart, unlap: scLive.unlap,
      playerLeads: scLive.playerLeads, aiPace: scLive.aiPace, restartU: scLive.restartU }),
  });
  return { RED: 4, create, blankState, resolveHazards, LEVEL, LABEL, ID, isNeutral, isSC, isRed, pitWindowOpen, carRule, isOut, classifiedT, finishDelay, finishPending, flagOut, beginLineStep, takeFlagFell, deferLine, settleLineStep, endLineStep, lineTransition, finishOrder, runOrder, countback, resultLap, freeSet, classify, shortRun, scQueueFrac, holdCap, lineHeld, passLevel, scSkill };
})();
Object.freeze(RaceControl);
