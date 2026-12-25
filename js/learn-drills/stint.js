/* Apex 26 — STINT: TWO CURVES, the Fuel & Tyre Degradation drill (#6559 step 16, design #6554 §3). Over a stint the
   lap time is the sum of two opposite trends: the fuel burns off and the car gets faster, the set wears and it gets
   slower. A lap time alone cannot tell them apart; three runs of the same stint can.
   THE GAME. A 10-lap stint from the lights on one compound, your car on the AI (Bryce's decision 3). Before the run
   you predict the fuel slope, tyre slope and lap where tyre loss overtakes fuel gain. DrillFork runs THREE branches
   from the same saved world: REAL (both curves), WEAR ONLY (DrillFork.freeze {fuel}: the pace held at the start
   tank) and FUEL ONLY (DrillFork.freeze {wear}: the set never wears). The two add up to REAL within ~0.05 s/lap. Each curve's slope is a least-squares fit over
   that branch's own lap times, so "fuel gave you −x s/lap, the soft cost +y s/lap" is measured, never a formula.
   Three rounds, one per compound: the fuel slope barely moves, the wear slope does (#6554 §3.2). The Hungaroring:
   its laps are clean and every round's net is clear of TIE (measured refs in tests/data/learn-drill-refs.json
   "stint": fuel about −0.07/−0.06/−0.03 s/lap, wear about +1.13/+0.25/+0.20 s/lap soft/medium/hard; on Montreal
   or Albert Park every net sits within ±0.02 s/lap, a coin toss).
   The medal is the lowest tier earned across the three compounds. Refs: tests/data/learn-drill-refs.json
   "stint" (tests/unit/drill-stint-vm.test.mjs).
   Writes to a car only in the round staging (park the player, fit the round's set) and the branch's own pit plan and
   freeze, set inside the branch (the next restore clears both). THE ARC NEVER REACHES THE DRIVER: no curvature, no
   racing line; the AI's own law drives. LAZY_LEARN: defined at eval when the registry is up. */
const StintDrill = (function () {
  "use strict";

  const LAPS = 10;
  const FIT_FROM = 1;          // lapTimes index the slope fit starts at: index 0 is the lap out of the standing start
  const LAP_CAP_V = 38;        // m/s: a branch's seconds horizon is the stint at this floor speed (the AI laps at ~47)
  const TIE = 0.02;            // s/lap: a net slope this flat counts as level in the measured references
  const MAX_SLOPE = 2;
  const SLOPE_STEP = 0.05;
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
  const TIER_NAMES = Object.freeze(["NO MEDAL", "BRONZE", "SILVER", "GOLD"]);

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

  function stage(G) {
    const unwear = SimDrill.stageRealWear(G);
    return () => {
      const r = run;
      run = null;
      SimDrill.teardown(G, r, { tag: "stint drill", unwear });
    };
  }

  /** Drop the live run (card, queued branches, freeze); the staged wear stays. Pause RESTART and a
   *  second begin() call it: an orphaned run kept pumping branches into the new race (#11026 G407). */
  function abort(G) {
    const r = run;
    if (!r) return;
    run = null;
    SimDrill.teardown(G, r, { tag: "stint drill" });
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
    abort(G);
    if (!G.goRolling()) return false;
    G.agentCtl.freeze(true);   // the live race is held: the branches are the only ticks
    // A branch that throws ends on the failure card (RETRY / QUIT), never on RUNNING (#10640 L2).
    const sim = SimDrill.create(G, { onFail: (e) => { if (run && run.sim === sim) failed(run, "A branch threw: " + (e && e.message || e)); } });
    run = { G, port, sim, base: sim.capture(), round: 0, F: null, picks: [], results: [], phase: "loading" };
    load(run);
    return true;
  }

  /** ready(), then round 1; a miss ends on the failure card, whose RETRY loads again (#11663 H1). */
  function load(r) {
    SimDrill.reload(r, () => run === r, () => { r.phase = "ready"; startRound(0); }, (why) => failed(r, why));
  }

  function slider(parent, name) {
    const label = document.createElement("label");
    label.style.cssText = "display:block;";
    const readout = document.createElement("span");
    const input = document.createElement("input");
    input.type = "range";
    input.min = String(-MAX_SLOPE);
    input.max = String(MAX_SLOPE);
    input.step = String(SLOPE_STEP);
    input.value = "0";
    input.style.cssText = "display:block;width:100%;height:44px;margin:0;accent-color:#75c6ff;";
    input.setAttribute("aria-label", name);
    const update = () => { readout.textContent = name + " " + sl(Number(input.value)); };
    input.addEventListener("input", update);
    update();
    label.append(readout, input);
    parent.appendChild(label);
    return input;
  }

  /** The same lap strip shows the prediction choices and the measured reveal. */
  function lapStrip(parent, name, select) {
    const strip = document.createElement("div");
    strip.setAttribute("role", "group");
    strip.setAttribute("aria-label", name);
    strip.style.cssText = "display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:4px;margin:4px 0;";
    const cells = new Map();
    for (let n = 1; n <= LAPS + 1; n++) {
      const lap = n <= LAPS ? n : null;
      const cell = document.createElement(select ? "button" : "span");
      cell.textContent = lap === null ? "NO CROSSING" : String(lap);
      cell.style.cssText = "display:grid;place-items:center;border:1px solid #a2b8cc;border-radius:6px;color:#fff;" +
        "background:#263744;padding:0;font:inherit;" + (lap === null ? "grid-column:1/-1;" : "");
      const desc = lap === null ? "No crossing" : "Lap " + lap;
      cell.setAttribute("aria-label", desc);
      if (select) {
        cell.type = "button";
        cell.style.minHeight = "44px";
        cell.setAttribute("aria-pressed", "false");
        cell.addEventListener("click", () => select(lap));
      }
      cells.set(lap, cell);
      strip.appendChild(cell);
    }
    parent.appendChild(strip);
    return cells;
  }

  function predictionForm(box, submit) {
    box.style.maxHeight = "calc(100svh - 36px - var(--sat) - var(--sab))";
    box.style.overflowY = "auto";
    box.style.pointerEvents = "auto";
    const form = document.createElement("form");
    form.style.cssText = "display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,170px),1fr));gap:8px 14px;" +
      "width:min(480px,calc(100vw - 64px));margin-top:8px;pointer-events:auto;";
    form.tabIndex = -1;   // focusable by the keydown handler below, not a Tab stop
    const slopes = form.appendChild(document.createElement("div"));
    const laps = form.appendChild(document.createElement("div"));
    const fuel = slider(slopes, "Fuel effect"), wear = slider(slopes, "Tyre effect");
    const prompt = laps.appendChild(document.createElement("div"));
    prompt.textContent = "When does tyre loss overtake fuel gain?";
    const reveal = form.appendChild(document.createElement("button"));
    reveal.type = "submit";
    reveal.textContent = "REVEAL";
    reveal.disabled = true;
    reveal.style.cssText = "grid-column:1/-1;min-height:44px;background:#1d4f91;color:#fff;border:1px solid #fff;border-radius:6px;font:inherit;";
    let crossing;
    const cells = lapStrip(laps, "Predict the crossing lap", (lap) => {
      crossing = lap;
      for (const [n, cell] of cells) {
        Dom.paintPressed(cell, n === lap);
        cell.style.background = n === lap ? "#1d4f91" : "#263744";
      }
      reveal.disabled = false;
    });
    const submitPrediction = () => {
      if (crossing !== undefined) submit({ fuel: Number(fuel.value), wear: Number(wear.value), crossing });
    };
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      submitPrediction();
    });
    let pausedOn = null;   // the slider a pause was pressed on
    form.addEventListener("focus", () => {   // RESUME: the closing pause dialog hands focus back to the form
      const back = pausedOn;
      pausedOn = null;
      if (back) back.focus();
    });
    form.addEventListener("keydown", (e) => {
      if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
      const onLap = [...cells.values()].includes(e.target), onSlider = e.target === fuel || e.target === wear;
      // Read per key: PAUSE can be rebound from the pause menu while this form is up. A slider keeps its own keys.
      const pauses = e.key === "Escape" || (Input.keyBindings().find((a) => a.id === "pause").codes.includes(e.code) &&
        !(onSlider && /^(Arrow|Home|End|Page)/.test(e.key)));
      if (/^[0-9]$/.test(e.key)) {
        e.preventDefault();
        const cell = cells.get(Number(e.key) || LAPS);
        if (onLap) cell.focus();   // else Enter would act on the lap button left behind
        cell.click();
      } else if (pauses) {
        // The game's own key handler pauses, but it ignores keys on an INPUT: a slider hands focus to the form first,
        // and gets it back on RESUME (the focus listener above).
        if (onSlider) {
          pausedOn = null;   // still set if the last RESUME did not focus the form (by way of SETTINGS)
          form.focus();
          pausedOn = e.target;
        }
        return;
      } else if (e.key === "Enter" && crossing !== undefined && !(onLap && e.target !== cells.get(crossing))) {
        // On a lap not yet chosen, Enter is that button's own click. A held Enter must not choose and then submit.
        e.preventDefault();
        if (!e.repeat) submitPrediction();
      }
      e.stopPropagation();
    });
    box.appendChild(form);
    fuel.focus();
  }

  function measuredStrip(box, { crossing }) {
    const cells = lapStrip(box, "Measured crossing lap");
    const marker = cells.get(crossing);
    marker.style.background = "#1d4f91";
    marker.style.fontWeight = "700";
    marker.setAttribute("aria-current", "true");
  }

  /** Round k: the stint start (the drill's base world), the player parked, this round's fresh set on your car. */
  function startRound(k) {
    const r = run, G = r.G, sc = ROUNDS[k], you = youOf(G), p = G.player;
    r.round = k;
    r.sim.restore(r.base);
    p.x = p.xVis = p.rPrevX = PARK_X;
    p.speed = 0;
    RealRace.seatOnRoad(G.track, p);   // the bicycle reads px/pz: unseated, tick 1 put the car back on its grid pose (#11026 G410)
    G.tyres.fit(you, G.tyres.classRecord(sc.compound));
    r.F = r.sim.fork();
    const fork = r.F;
    r.phase = "decide";
    SimDrill.panel({
      title: "ROUND " + (k + 1) + "/" + ROUNDS.length + " · " + sc.label + " · " + LAPS + "-LAP STINT",
      lines: [
        "A full tank and a fresh " + sc.label + " (" + (you.code || "your car") + ", the AI drives: you make the call).",
        "The fuel burns off (faster) while the set wears (slower).",
        "Predict each effect in seconds per lap. Use lap 2 as the comparison point.",
      ],
      mount: (box) => predictionForm(box, (prediction) => { if (run === r && r.F === fork) choose(prediction); }),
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
    if (!pick || ![pick.fuel, pick.wear].every((x) => Number.isFinite(x) && Math.abs(x) <= MAX_SLOPE)) return false;
    if (pick.crossing !== null && (!Number.isInteger(pick.crossing) || pick.crossing < 1 || pick.crossing > LAPS)) return false;
    r.phase = "running";
    r.picks[r.round] = { fuel: pick.fuel, wear: pick.wear, crossing: pick.crossing };
    const k = r.round;
    SimDrill.panel({ title: "ROUND " + (k + 1) + " · MEASURING YOUR STINT",
      lines: ["Running the stint three ways from the lights: real, tank held, set frozen…"] });
    r.sim.run(r.F, branches(r.G), (jobs) => roundDone(r, k, jobs));
    return true;
  }

  /** Compare the measured changes from lap 2; a lead must change sides to count as a crossing. */
  function crossingLap(laps) {
    const { fuel, wear } = laps;
    const baseline = fuel[FIT_FROM] + wear[FIT_FROM];
    let fuelLed = false;
    for (let i = FIT_FROM + 1; i < fuel.length; i++) {
      const wearMinusFuelGain = fuel[i] + wear[i] - baseline;
      if (wearMinusFuelGain < -1e-9) fuelLed = true;
      if (fuelLed && wearMinusFuelGain > 1e-9) return i + 1;
    }
    return null;
  }

  function predictionTier(pick, measured, crossing) {
    if (!(pick.fuel < 0 && pick.wear > 0)) return 0;
    // A nearest slider setting is as precise as the player can get, even if 25% is smaller than half a step.
    const relativeError = (predicted, actual) => {
      const error = Math.abs(predicted - actual);
      return Math.sign(predicted) === Math.sign(actual) && error <= SLOPE_STEP / 2 + 1e-9 ? 0 : error / Math.abs(actual);
    };
    const error = Math.max(relativeError(pick.fuel, measured.fuel), relativeError(pick.wear, measured.wear));
    const lapError = pick.crossing === crossing ? 0 : pick.crossing === null || crossing === null ? Infinity : Math.abs(pick.crossing - crossing);
    if (error <= 0.25 && lapError <= 1) return MEDALS.gold;
    if (error <= 0.5 && lapError <= 2) return MEDALS.silver;
    return MEDALS.bronze;
  }

  /** Pure: one round from the three branches' lap times (laps 1..LAPS of each). */
  function roundOf(id, pick, laps) {
    const s = {};
    for (const b of BRANCHES) s[b] = slope(laps[b].slice(FIT_FROM));
    const tie = Math.abs(s.real) < TIE, best = tie ? null : s.real > 0 ? "slower" : "faster";
    const crossing = crossingLap(laps);
    return { id, pick, best, tie, crossing, tier: predictionTier(pick, s, crossing), real: +s.real.toFixed(3), wear: +s.wear.toFixed(3), fuel: +s.fuel.toFixed(3),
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
      title: "ROUND " + (k + 1) + " · " + label + " · " + TIER_NAMES[res.tier],
      lines: [
        "Your estimates: fuel " + sl(res.pick.fuel) + ", tyre " + sl(res.pick.wear) + ", " +
          (res.pick.crossing === null ? "no crossing." : "crossing on lap " + res.pick.crossing + "."),
        "Fuel alone (set frozen): " + sl(res.fuel) + ". The " + label + " alone (tank held): " + sl(res.wear) + ".",
        "Together: " + sl(res.real) + " over laps " + (FIT_FROM + 1) + "–" + LAPS + ".",
        res.crossing === null ? "The measured effects did not cross after lap " + (FIT_FROM + 1) + "."
          : "Tyre loss overtook fuel gain on lap " + res.crossing + ".",
      ],
      mount: (box) => measuredStrip(box, res),
      buttons: [{ label: last ? "RESULT" : "NEXT ROUND", key: "enter", side: "right", run: () => next() }],
    });
  }

  function next() {
    const r = run;
    if (!r || r.phase !== "result") return false;
    const k = r.round + 1;
    if (k < ROUNDS.length) {   // retry()'s shape: a throw in restore/place/fork shows failed(), not a stale panel (#12614)
      try { startRound(k); } catch (e) { failed(r, "Could not start round " + (k + 1) + ": " + (e && e.message || e)); }
      return true;
    }
    r.phase = "done";
    SimDrill.hide();
    r.port.result(score(r.results));
    return true;
  }

  /** The final tier is the tier the driver reached on every compound. */
  function score(results) {
    const tier = results.reduce((lowest, x) => Math.min(lowest, x.tier), MEDALS.gold);
    const metrics = results.map((x) => [x.id.toUpperCase(), "fuel " + sl(x.fuel) + " · tyre " + sl(x.wear),
      x.crossing === null ? "no crossing" : "crossing lap " + x.crossing]);
    const verdict = "Your medal reflects your lowest-scoring compound. Compare your estimates with the measured fuel and tyre effects.";
    return { value: tier, unit: "of " + MEDALS.gold, better: "high", clean: true, metrics, verdict, rounds: results };
  }

  function retry() {
    const r = run;
    if (!r || r.phase === "loading") return false;
    r.sim.cancel();
    r.picks = [];
    r.results = [];
    r.why = null;   // a failure's reason belongs to that attempt; state().why must not outlive it (#10372)
    if (!r.sim.loaded()) load(r);   // the load failed: no fork to restart from, so load again
    else try { startRound(0); } catch (e) { failed(r, "Could not restart: " + (e && e.message || e)); }
    return true;
  }

  const state = () => (run ? { phase: run.phase, round: run.round, picks: run.picks.slice(), results: run.results.slice(), why: run.why || null } : null);

  function define() {
    if (typeof DrillRegistry === "undefined") return;
    DrillRegistry.define({
      id: "stint", lesson: "stint", kind: "sim", title: "STINT: TWO CURVES",
      brief: {   // the pre-start briefing card (DrillCard.brief; registry.js briefError)
        title: "Stint: Two Curves",
        goal: "Read a stint: split the lap time into fuel burn and tyre wear, and find the lap where they cross.",
        steps: [
          "Hungaroring, 10 laps, one round per compound.",
          "Set the fuel slope and tyre slope sliders (±2 s/lap).",
          "Set the crossing lap.",
          "Submit with REVEAL or Enter.",
        ],
        scoring: "Your medal is your lowest round across the compounds.",
        tiers: { bronze: "Fuel slope negative and tyre slope positive", silver: "Within 50 % and ±2 laps", gold: "Within 25 % and ±1 lap" },
      },
      setup: { laps: LAPS, flow: "gp", session: "race", track: "hungaroring", weather: "dry", changeable: false, grid: "tier", duel: false, dirtyAir: "classic", wind: "off" },
      stage, abort, begin, retry, medals: MEDALS,
    });
  }
  define();

  const drain = () => { if (run) run.sim.drain(); return state(); };

  return Object.freeze({ define, choose, next, drain, state, score, slope, roundOf, ROUNDS, MEDALS, LAPS });
})();
