/* Apex 26 — STINT: TWO CURVES, the Fuel & Tyre Degradation drill (#6559 step 16, design #6554 §3). Over a stint the
   lap time is the sum of two opposite trends: the fuel burns off and the car gets faster, the set wears and it gets
   slower. A lap time alone cannot tell them apart; three runs of the same stint can.
   THE GAME. A 10-lap stint from the lights on one compound, your car on the AI (Bryce's decision 3). Before the run
   you call it: lap on lap, does this stint get FASTER or SLOWER? Then DrillFork (via SimDrill) runs THREE branches
   from the same saved world: REAL (both curves), WEAR ONLY (DrillFork.freeze {fuel}: the pace held at the start
   tank) and FUEL ONLY (DrillFork.freeze {wear}: the set never wears). The two add up to REAL within ~0.05 s/lap. Each curve's slope is a least-squares fit over
   that branch's own lap times, so "fuel gave you −x s/lap, the soft cost +y s/lap" is measured, never a formula.
   Three rounds, one per compound: the fuel slope barely moves, the wear slope does (#6554 §3.2). The Hungaroring:
   its laps are clean and every round's net is clear of TIE (measured 2026-12-04: fuel −0.05..−0.10 s/lap, the set
   +0.20..+1.0; on Montreal or Albert Park every net sits within ±0.02 s/lap, a coin toss).
   Score = rounds called right (0-3; the right call is the sign of the REAL branch's slope, a TIE either); medals bronze 1,
   silver 2, gold 3. Deterministic (#6567, #7169): no "±" (decision 4). Refs: tests/data/learn-drill-refs.json
   "stint" (tests/unit/drill-stint-vm.test.mjs).
   NOT YET (#6554 §3.3-4): the two predict sliders and the crossing-lap strip (slope-error medals); this round is the
   sign call on the shared two-button card (sim-drill.js), the reveal shows every measured slope.
   Writes to a car only in the round staging (park the player, fit the round's set) and the branch's own pit plan and
   freeze, set inside the branch (the next restore clears both). THE ARC NEVER REACHES THE DRIVER: no curvature, no
   racing line; the AI's own law drives. LAZY_LEARN: defined at eval when the registry is up. */
const StintDrill = (function () {
  "use strict";

  const LAPS = 10;
  const FIT_FROM = 1;          // lapTimes index the slope fit starts at: index 0 is the lap out of the standing start
  const LAP_CAP_V = 38;        // m/s: a branch's seconds horizon is the stint at this floor speed (the AI laps at ~47)
  const TIE = 0.02;            // s/lap: a net slope this flat names no side, so either call is right (vsc.js callOf's tie)
  const PARK_X = 20;
  // The parked player's input: no pedal at all. SimDrill.PARK holds the brake, and the brake at a standstill is
  // reverse: the parked car backed onto the road and the AI met it every lap (measured: minV 0 on 3 laps of 7).
  const STILL = Object.freeze({ steer: 0, throttle: false, brake: false });
  const ROUNDS = Object.freeze([
    { id: "soft", compound: "soft", label: "SOFT" },
    { id: "medium", compound: "medium", label: "MEDIUM" },
    { id: "hard", compound: "hard", label: "HARD" },
  ]);
  const MEDALS = Object.freeze({ bronze: 1, silver: 2, gold: 3, goldClean: false });
  const BRANCHES = Object.freeze(["real", "wear", "fuel"]);   // wear = tank held (wear only); fuel = set frozen (fuel only)

  let run = null;

  const youOf = (G) => G.cars.find((c) => c !== G.player) || null;
  const sl = (s) => (s >= 0 ? "+" : "−") + Math.abs(s).toFixed(2) + " s/lap";

  /** Pure: the least-squares slope of y over its index, s per lap (0 under two points). */
  function slope(ys) {
    const n = ys.length;
    if (n < 2) return 0;
    const mx = (n - 1) / 2, my = ys.reduce((a, y) => a + y, 0) / n;
    let num = 0, den = 0;
    ys.forEach((y, i) => { num += (i - mx) * (y - my); den += (i - mx) * (i - mx); });
    return num / den;
  }

  function keepSaved(G, apply) {
    const st = G.store, had = st && st.get ? st.get("tyreWear", undefined) : undefined;
    apply();
    if (!st) return;
    if (had === undefined) { if (st.rawDel) st.rawDel("tyreWear"); } else if (st.set) st.set("tyreWear", had);
  }
  function stage(G) {
    const previous = G.raceTyreWear;
    if (previous !== "real") keepSaved(G, () => { G.raceTyreWear = "real"; });
    return () => {
      teardown(G);
      if (G.raceTyreWear !== previous) keepSaved(G, () => { G.raceTyreWear = previous; });
    };
  }
  function teardown(G) {
    const r = run;
    run = null;
    const safe = (f) => { try { f(); } catch (e) { Log.warn("ui", "stint drill teardown: " + (e && e.message || e)); } };
    safe(() => SimDrill.hide());
    if (r && r.sim) safe(() => r.sim.cancel());
    safe(() => { if (G.agentCtl) G.agentCtl.freeze(false); });
  }

  function failed(r, why) {
    Log.warn("ui", "stint drill: " + why);
    r.phase = "failed";
    r.why = why;
    try { r.sim.cancel(); } catch (_) { /* the panel below is the way out */ }
    SimDrill.panel({ title: "THE STINT DRILL COULD NOT RUN THAT ROUND", lines: [why],
      buttons: [{ label: "RETRY", key: "r", side: "left", run: () => retry() }, { label: "QUIT", key: "q", side: "right", run: () => r.G.quitToMenu() }] });
  }

  function begin(G, port) {
    const you = youOf(G);
    if (!G.track || !you || G.state !== "count" || !G.tyres || !G.tyres.on() || !G.coach.captureWorld) return false;
    if (!G.goRolling()) return false;
    G.agentCtl.freeze(true);   // the live race is held: the branches are the only ticks
    const sim = SimDrill.create(G);
    run = { G, port, sim, base: sim.capture(), round: 0, F: null, picks: [], results: [], phase: "loading" };
    const r = run;
    sim.ready().then((ok) => {
      if (run !== r) return;
      if (!ok) { failed(r, "The what-if service (DrillFork) did not load."); return; }
      r.phase = "ready";
      startRound(0);
    }).catch((e) => { if (run === r) failed(r, "Could not start: " + (e && e.message || e)); });
    return true;
  }

  /** Round k: the stint start (the drill's base world), the player parked, this round's fresh set on your car. */
  function startRound(k) {
    const r = run, G = r.G, sc = ROUNDS[k], you = youOf(G), p = G.player;
    r.round = k;
    r.sim.restore(r.base);
    p.x = p.xVis = p.rPrevX = PARK_X;
    p.speed = 0;
    G.tyres.fit(you, G.tyres.classRecord(sc.compound));
    r.F = r.sim.fork();
    r.phase = "decide";
    SimDrill.panel({
      title: "ROUND " + (k + 1) + "/" + ROUNDS.length + " · " + sc.label + " · " + LAPS + "-LAP STINT",
      lines: [
        "A full tank and a fresh " + sc.label + " (" + (you.code || "your car") + ", the AI drives: you make the call).",
        "The fuel burns off (faster) while the set wears (slower).",
        "Lap on lap, does this stint get FASTER or SLOWER?",
      ],
      buttons: [
        { label: "FASTER", key: "f", side: "left", run: () => choose("faster") },
        { label: "SLOWER", key: "s", side: "right", run: () => choose("slower") },
      ],
    });
  }

  /** The three branches of one round: the same stint with both curves, with the tank held, with the set frozen. */
  function branches(G) {
    const i = G.cars.indexOf(youOf(G));
    const until = { seconds: Math.ceil((LAPS + 1) * G.track.total / LAP_CAP_V) };
    const drive = (hold) => () => {
      const c = G.cars[i], plan = c.pitPlan || {};
      // No stop in the stint: the AI pit wall's plan, scripted so it never replans (restored with the branch).
      c.pitPlan = Object.assign({}, plan, { scripted: true, stops: 0, lapsAt: [], seq: [c.tyreClass || (plan.seq && plan.seq[0]) || "medium"] });
      if (hold) DrillFork.freeze(c, hold);
      return { step: () => STILL };
    };
    return [
      { key: "real", decisions: [], until, opts: { drive: drive(null) } },
      { key: "wear", decisions: [], until, opts: { drive: drive({ fuel: true }) } },
      { key: "fuel", decisions: [], until, opts: { drive: drive({ wear: true }) } },
    ];
  }

  /** Your car's stint laps in one branch (null: it did not run the whole stint). */
  function lapsOf(G, job) {
    if (!job || job.state !== "done") return null;
    const c = job.result.cars[G.cars.indexOf(youOf(G))];
    if (!c || c.stops > 0 || c.lapTimes.length < LAPS + 1) return null;
    return c.lapTimes.slice(1, LAPS + 1);
  }

  function choose(pick) {
    const r = run;
    if (!r || r.phase !== "decide") return false;
    r.phase = "running";
    r.picks[r.round] = pick;
    const k = r.round;
    SimDrill.panel({ title: "ROUND " + (k + 1) + " · YOU CALLED " + pick.toUpperCase(),
      lines: ["Running the stint three ways from the lights: real, tank held, set frozen…"] });
    r.sim.run(r.F, branches(r.G), (jobs) => roundDone(r, k, jobs));
    return true;
  }

  /** Pure: one round from the three branches' lap times (laps 1..LAPS of each). */
  function roundOf(id, pick, laps) {
    const s = {};
    for (const b of BRANCHES) s[b] = slope(laps[b].slice(FIT_FROM));
    const tie = Math.abs(s.real) < TIE, best = tie ? null : s.real > 0 ? "slower" : "faster";
    return { id, pick, best, tie, right: tie || pick === best, real: +s.real.toFixed(3), wear: +s.wear.toFixed(3), fuel: +s.fuel.toFixed(3),
      laps: { real: laps.real.map((t) => +t.toFixed(3)), wear: laps.wear.map((t) => +t.toFixed(3)), fuel: laps.fuel.map((t) => +t.toFixed(3)) } };
  }

  function roundDone(r, k, jobs) {
    if (run !== r) return;
    const G = r.G, laps = {};
    for (const b of BRANCHES) laps[b] = lapsOf(G, jobs[b]);
    if (BRANCHES.some((b) => !laps[b])) {
      failed(r, "A branch did not run the whole stint: " + JSON.stringify(BRANCHES.map((b) => { const j = jobs[b], c = j && j.result && j.result.cars[G.cars.indexOf(youOf(G))]; return j && [j.state, j.error, j.result && j.result.reason, c && c.lapTimes.length, c && c.stops, c && c.finished]; })));
      return;
    }
    r.sim.restore(r.base);
    const res = roundOf(ROUNDS[k].id, r.picks[k], laps);
    r.results[k] = res;
    r.phase = "result";
    const last = k === ROUNDS.length - 1, label = ROUNDS[k].label;
    SimDrill.panel({
      title: "ROUND " + (k + 1) + ": " + (res.tie ? "TIE" : res.right ? "RIGHT CALL" : "WRONG CALL") + " · " + label + " " + sl(res.real),
      lines: [
        "Fuel alone (set frozen): " + sl(res.fuel) + ". The " + label + " alone (tank held): " + sl(res.wear) + ".",
        "Together: " + sl(res.real) + ", lap " + (FIT_FROM + 1) + " to " + LAPS + ": " + (res.tie ? "the two curves cancel." : "the stint gets " + res.best.toUpperCase() + "."),
      ],
      buttons: [{ label: last ? "RESULT" : "NEXT ROUND", key: "enter", side: "right", run: () => next() }],
    });
  }

  function next() {
    const r = run;
    if (!r || r.phase !== "result") return false;
    if (r.round + 1 < ROUNDS.length) { startRound(r.round + 1); return true; }
    r.phase = "done";
    SimDrill.hide();
    r.port.result(score(r.results));
    return true;
  }

  /** The drill's result from the rounds: measured slopes only, one verdict from them. */
  function score(results) {
    const right = results.filter((x) => x.right).length;
    const metrics = results.map((x) => [x.id.toUpperCase(), (x.right ? "✓ " : "✗ ") + "fuel " + sl(x.fuel) + " · tyre " + sl(x.wear), "net " + sl(x.real)]);
    const verdict = right === results.length ? "Every call right: fuel pays back about the same on every set; the compound decides the wear."
      : "Fuel makes every stint faster by about the same; the softer the set, the faster its wear wins. Read the tyre, not the tank.";
    return { value: right, unit: "of " + results.length, better: "high", clean: true, metrics, verdict, rounds: results };
  }

  function retry() {
    const r = run;
    if (!r || r.phase === "loading") return false;
    r.sim.cancel();
    r.picks = [];
    r.results = [];
    try { startRound(0); } catch (e) { failed(r, "Could not restart: " + (e && e.message || e)); }
    return true;
  }

  const state = () => (run ? { phase: run.phase, round: run.round, picks: run.picks.slice(), results: run.results.slice(), why: run.why || null } : null);

  function define() {
    if (typeof DrillRegistry === "undefined") return;
    DrillRegistry.define({
      id: "stint", lesson: "stint", kind: "sim", title: "STINT: TWO CURVES",
      setup: { laps: LAPS, flow: "gp", session: "race", track: "hungaroring", weather: "dry", changeable: false, grid: "tier", duel: false, dirtyAir: "classic", wind: "off" },
      stage, begin, retry, medals: MEDALS,
    });
  }
  define();

  const drain = () => { if (run) run.sim.drain(); return state(); };

  return Object.freeze({ define, choose, next, drain, state, score, slope, roundOf, ROUNDS, MEDALS, LAPS });
})();
