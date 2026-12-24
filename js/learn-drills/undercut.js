/* Apex 26 — the LEARN pit duel (#6559 step 18 / #6554 §2). The AI drives both
   cars. A clean two-lap pace sample picks the rival, then the four counterfactuals
   use the same DrillFork world. Only your pit call changes. After bronze, take
   the wheel at the chosen branch's pit exit and compare with its AI time. */
const UndercutDrill = (function () {
  "use strict";

  const LAPS = 11, FIRST = 4, OPEN = 5, LAST = 7;
  const PIT_LEAD_M = 330, WARMUP_SPEED = 34;
  const OPTIONS = ["earlier", "chosen", "later", "after"];
  const SCENARIOS = Object.freeze([
    { id: "pit-duel", track: "hungaroring", seed: 117, label: "Hungaroring · Soft versus medium", yours: "soft", theirs: "medium", wear: 0.6, rivalWear: 0.85, gap: 1.2, rivalLap: 6 },
    { id: "pit-duel-high", track: "redbull", seed: 271, label: "Austria · High degradation", yours: "medium", theirs: "medium", wear: 0.55, rivalWear: 0.65, gap: -0.9, rivalLap: 6 },
    { id: "pit-duel-low", track: "monza", seed: 619, label: "Monza · Low degradation", yours: "soft", theirs: "soft", wear: 0.05, rivalWear: 0.78, gap: -1.5, rivalLap: FIRST },
  ]);
  // Every AI car is this one, whatever team and difficulty the player has: the car, its driver's ratings and the race's
  // own dice (game.js makeCars, DriverRatings, gridUp). The scenarios are tuned on it so that the winning call wins for every
  // team. The other calls can still score differently: each team's pit box is its own, and that changes who the cars meet.
  const CAR = Object.freeze({ tier: 1, tierV: 0.9674, aeroLoad: 0.8148, ersDeploy: 0.5848, ersRegen: 0.5214, skill: 0.9694, craft: 0.74,
    awareness: 0.71, experience: 0.62, consistency: 0.9, aggression: -0.3333, optimism: -0.2667, composure: 0.5333, tyreCare: 0.5333,
    ersBias: -0.1333, phaseRoll: 0.7965, raceHash: 3420420324, lane: 0.101, lanePref: 0.101, seat: 0,
    houseStats: Object.freeze({ speed: 85, accel: 85, cornering: 85, braking: 85 }) });
  const DIFFICULTY = "hard";
  let run = null;

  const ms = (v) => +v.toFixed(3);
  const sec = (v) => v.toFixed(1) + " s";
  const marginText = (v) => v === 0 ? "level" : sec(Math.abs(v)) + (v > 0 ? " ahead" : " behind");
  // The first crossing is a part lap. Require two subsequent timed laps.
  const pace = (laps) => laps && laps.length >= 3 ? (laps.at(-2) + laps.at(-1)) / 2 : NaN;

  /** Last two measured laps, not team or rating. Keep grid order on a tie. */
  function rivalOf(me, samples) {
    const target = pace(samples[me]);
    if (!Number.isFinite(target)) return -1;
    let best = -1, diff = Infinity;
    for (let i = 0; i < samples.length; i++) {
      if (i === me || !Number.isFinite(pace(samples[i]))) continue;
      const d = Math.abs(pace(samples[i]) - target);
      if (d < diff) { best = i; diff = d; }
    }
    return best;
  }

  /** Drop the live run (its card, queued branches, wheel and freeze); the staged wear stays. Pause RESTART and a
   *  second begin() call it: an orphaned run kept pumping branches into the new race (#11026 G407). */
  function abort(G) {
    const r = run;
    if (!r) return;
    run = null;
    SimDrill.teardown(G, r, { tag: "pit duel", release: releaseWheel });
  }

  function stage(G) {
    const unwear = SimDrill.stageRealWear(G);
    // The drill reseeds the sim; the player's next GP or career race must not inherit it (#11026 G411).
    const seed = G.simSeed(), stream = G.simSeed(undefined, true);
    const difficulty = G.difficulty;
    G.difficulty = DIFFICULTY;
    return () => {
      G.difficulty = difficulty;
      const r = run;
      run = null;
      // cancel runs before releaseWheel, on its own: a throwing releaseWheel left the queued fork jobs alive (#10220 L6)
      SimDrill.teardown(G, r, { tag: "pit duel", release: releaseWheel, unwear });
      G.simSeed(seed, stream);
    };
  }

  function failed(r, why) {
    if (r !== run) return;
    r.phase = "failed";
    r.why = why;
    Log.warn("ui", "pit duel: " + why);
    r.sim.cancel();
    SimDrill.panel({ title: "THE PIT DUEL COULD NOT RUN", lines: [why], buttons: [
      { label: "RETRY", key: "r", side: "left", run: retry },
      { label: "QUIT", key: "q", side: "right", run: () => r.G.quitToMenu() },
    ] });
  }

  // Only your pit wall is on manual while you make the call. The rival's pit
  // wall in a scored branch is live, including the production cover logic.
  function manual(G, c) {
    G.pits.arm(c, false);
    c.pitPlan = { ...c.pitPlan, scripted: true, stops: 0, lapsAt: [], seq: [c.tyreClass] };
  }

  function begin(G, port, scenario) {
    if (G.state !== "count" || !G.track || G.cars.length < 4 || !G.tyres.on() || !G.coach.captureWorld) return false;
    abort(G);
    if (!G.goRolling()) return false;
    // One rival from another team (a team-mate drives to team orders), the rest slower: the pace sample always lands on it.
    const field = G.cars.filter((c) => c !== G.player), rival = field.find((c) => c.team !== field[0].team);
    for (const c of field) Object.assign(c, CAR, c === field[0] || c === rival ? null : { skill: CAR.skill - 0.02 });
    G.agentCtl.freeze(true);
    // A branch that throws ends on the failure card (RETRY / QUIT), never on RUNNING (#10640 L2).
    const sim = SimDrill.create(G, { onFail: (e) => { if (run && run.sim === sim) failed(run, "A branch threw: " + (e && e.message || e)); } });
    const r = run = { G, port, sim, scenario, me: G.cars.findIndex((c) => c !== G.player), rival: -1,
      phase: "loading", result: null, base: sim.capture() };
    sim.ready().then((ok) => {
      if (run !== r) return;
      if (!ok) failed(r, "The what-if service did not load.");
      else measure(r);
    }).catch((e) => failed(r, e?.message || String(e)));
    return true;
  }

  function measure(r) {
    const { G, sim } = r;
    r.phase = "measuring";
    SimDrill.panel({ title: "MEASURING THE FIELD", lines: ["The AI drives two timed laps to find a rival on your pace."] });
    G.simSeed(r.scenario.seed);
    SimDrill.place(G, G.cars[r.me], { lap: 1, wear: 0, beforePitM: PIT_LEAD_M });
    // Start every candidate at the same point, staggered to sample pace
    // without making the first-corner grid traffic the selection metric.
    G.cars.forEach((c, i) => {
      if (c !== G.player && i !== r.me) SimDrill.place(G, c, { lap: 1, wear: 0, beforePitM: PIT_LEAD_M + 125 * i });
    });
    const setup = () => {
      for (const car of G.cars) if (car !== G.player) manual(G, car);
      return { step: () => SimDrill.PARK };
    };
    sim.run(sim.fork(), [{ key: "pace", decisions: [], until: { seconds: Math.ceil(2.3 * G.track.total / WARMUP_SPEED) },
      opts: { drive: setup } }], ({ pace: job }) => {
      if (run !== r) return;
      if (job.state !== "done") return failed(r, job.error || "The pace sample did not finish.");
      r.samples = job.result.cars.map((c) => c.isPlayer ? null : c.lapTimes);
      r.rival = rivalOf(r.me, r.samples);
      if (r.rival < 0) return failed(r, "No rival completed two timed laps.");
      startRound(r);
    });
  }

  /** The lap a car came in on, known once it is in its box. Some teams' boxes are past the line, where c.lap is already the next lap. */
  function stopOf(c, stop, seen) {
    if (stop != null) return stop;
    if (c.pitState === "lane") seen.set(c, seen.get(c) ?? c.lap);
    else if (c.pitState !== "box") seen.delete(c);
    return c.pitState === "box" ? seen.get(c) ?? c.lap : null;
  }

  function startRound(r) {
    try { stageRound(r); }
    catch (e) { failed(r, e?.message || String(e)); }
  }

  function stageRound(r) {
    const { G, sim, scenario: sc } = r;
    sim.restore(r.base);
    G.simSeed(sc.seed);
    const you = G.cars[r.me], rival = G.cars[r.rival];
    const v = 0.8 * G.vTop();
    // Start the initial counterfactual on the road, far enough from the lane
    // for the cars to settle before their first chance to stop.
    const beforePitM = G.pits.zoneOf().sIn - 420;
    G.cars.forEach((c, i) => {
      if (c === G.player || i === r.me || i === r.rival) return;
      SimDrill.place(G, c, { lap: FIRST, wear: 0.55, beforePitM: beforePitM + 165 + i * 55 });
    });
    G.tyres.fit(you, G.tyres.classRecord(sc.yours));
    G.tyres.fit(rival, G.tyres.classRecord(sc.theirs));
    you.tyreClass = sc.yours;
    rival.tyreClass = sc.theirs;
    SimDrill.place(G, you, { lap: FIRST, wear: sc.wear, beforePitM });
    SimDrill.place(G, rival, { lap: FIRST, wear: sc.rivalWear, beforePitM: beforePitM - sc.gap * v });
    you.tyreWearF = you.tyreWearR = sc.wear;
    rival.tyreWearF = rival.tyreWearR = sc.rivalWear;
    if (sc.rivalLap != null) {
      // The rival enters with a plan, then production may react to the traffic
      // and to your call. Do not script the rival's stop in the fork.
      rival.pitPlan = { ...rival.pitPlan, stops: 1, lapsAt: [sc.rivalLap], scripted: false };
      rival._planLap = FIRST;
    }
    r.F = sim.fork();
    r.phase = "scouting";
    r.decisions = new Map();
    r.copyLap = null;
    r.exit = r.driveResult = null;
    SimDrill.panel({ title: "ADVANCING TO THE PIT WINDOW", lines: [sc.label] });
    let rivalStop = null;
    const seen = new Map();
    const observe = () => {
      manual(G, G.cars[r.me]);
      return { step() {
        const c = G.cars[r.me], other = G.cars[r.rival];
        rivalStop = stopOf(other, rivalStop, seen);
        if (c.lap >= OPEN && c.lap <= LAST && !r.decisions.has(c.lap)) {
          r.decisions.set(c.lap, sim.capture());
        }
        return SimDrill.PARK;
      } };
    };
    sim.run(r.F, [{ key: "scout", decisions: [], until: { seconds: horizon(r, LAST - 1) },
      opts: { drive: observe } }], ({ scout }) => {
      if (run !== r) return;
      if (scout.state !== "done" || !r.decisions.has(OPEN)) return failed(r, scout.error || "The pit window was not reached.");
      r.copyLap = rivalStop == null ? null : Math.max(OPEN, rivalStop + 1);
      showDecision(r, OPEN);
    });
  }

  function horizon(r, lap) {
    const slowest = Math.max(pace(r.samples[r.me]), pace(r.samples[r.rival]));
    return Math.ceil((lap - FIRST + 1) * slowest + 2 * r.G.pits.lossS() + 18);
  }

  function showDecision(r, lap) {
    const { G, sim } = r, world = r.decisions.get(lap);
    if (!world) return failed(r, "Could not reach lap " + lap + ".");
    sim.restore(world);
    r.lap = lap;
    r.phase = "decide";
    const c = G.cars[r.me], other = G.cars[r.rival];
    const loss = G.pits.estimate(c).lossS;
    const gap = (other.prog - c.prog) / Math.max(c.speed, 0.26 * G.vTop());
    const size = (car) => {
      const left = G.tyres.lapsLeft(car);
      const age = Math.max(0, car.lap - (car.tyreLap0 || 1));
      return (car.tyre?.id || "Tyres") + ", " + age + " laps old" + (Number.isFinite(left) ? ", ~" + left.toFixed(1) + " laps left" : "");
    };
    const cue = HudStrategy.undercut({ hasRival: true, rivalInPit: G.pits.inLane(other),
      rivalLapped: Math.abs(other.prog - c.prog) >= G.track.total, stopLeft: true, gapS: gap, lossS: loss,
      rivalWear: G.tyres.spent(other), myWear: G.tyres.spent(c) });
    const buttons = [{ label: "BOX", key: "b", side: "left", run: () => choose("box") }];
    if (lap < LAST && r.decisions.has(lap + 1)) buttons.push({ label: "STAY", key: "s", side: "right", run: () => choose("stay") });
    if (r.copyLap != null && r.copyLap >= lap && r.copyLap <= LAST) buttons.push({ label: "COPY", key: "c", side: "right", run: () => choose("copy") });
    const el = SimDrill.panel({ title: "LAP " + lap + " · UNDERCUT OR OVERCUT?",
      lines: [r.scenario.label + " · " + marginText(-gap) + " vs " + other.code + " · Pit loss " + sec(loss),
        "You: " + size(c) + " · " + other.code + ": " + size(other),
        cue ? "UNDERCUT cue: the rival ahead is on the older set." : "Box on this lap, or compare a later stop.",
        r.copyLap != null && r.copyLap >= lap && r.copyLap <= LAST ? "COPY: stop the lap after your rival." : "Copy is unavailable in this pit window."], buttons });
    const copy = el?.querySelector?.('[data-sim-key="c"]');
    if (copy && buttons.length === 3) {
      copy.style.left = "50%";
      copy.style.right = "auto";
      copy.style.transform = "translateX(-50%)";
      for (const btn of el.querySelectorAll("button")) {
        btn.style.minWidth = "min(132px, 25vw)";
        btn.style.paddingInline = "8px";
      }
    }
  }

  function choose(pick) {
    const r = run;
    if (!r || r.phase !== "decide") return false;
    if (pick === "stay" && r.lap < LAST && r.decisions.has(r.lap + 1)) { showDecision(r, r.lap + 1); return true; }
    if (pick !== "box" && !(pick === "copy" && r.copyLap != null && r.copyLap >= r.lap && r.copyLap <= LAST)) return false;
    const lap = pick === "copy" ? r.copyLap : r.lap;
    const settle = lap + 2;
    r.phase = "running";
    SimDrill.panel({ title: "RUNNING THE PIT CALLS", lines: ["Comparing lap " + lap + " with the laps on either side and waiting for your rival."] });
    const samples = {};
    const branch = (key, stopLap) => {
      const { G } = r;
      const sample = samples[key] = { stop: null, rivalStop: null }, seen = new Map();
      const after = key === "after";
      const drive = () => {
        manual(G, G.cars[r.me]);
        G.cars[r.me].pitNext = G.tyres.classRecord(r.scenario.yours === "medium" ? "hard" : "medium");
        return { step() {
          const c = G.cars[r.me], rival = G.cars[r.rival];
          sample.stop = stopOf(c, sample.stop, seen);
          sample.rivalStop = stopOf(rival, sample.rivalStop, seen);
          if (key === "chosen") sampleExit(r, sample, c);
          if (after && sample.stop == null && sample.rivalStop != null && !c.pitArmed &&
              c.pitState === "none" && c.lap < settle && G.pits.toEntry(c) >= 85) G.pits.arm(c, true);
          return SimDrill.PARK;
        } };
      };
      return { key, decisions: after ? [] : [{ car: r.me, lap: stopLap - FIRST, action: "box" }],
        until: { seconds: horizon(r, settle) }, opts: { drive } };
    };
    const branches = [branch("earlier", lap - 1), branch("chosen", lap), branch("later", lap + 1), branch("after")];
    r.sim.run(r.F, branches, (jobs) => finishRound(r, lap, settle, pick, samples, jobs));
    return true;
  }

  function readBranch(r, job, sample, settle) {
    if (!job || job.state !== "done") return null;
    const a = job.result.cars[r.me], b = job.result.cars[r.rival];
    // Compare the time each car crossed the same line. The live distance gap
    // at one wall-clock instant would compare their speeds as well as times.
    const count = settle - FIRST + 1;
    if (a.lapTimes.length < count || b.lapTimes.length < count || a.retired || b.retired) return null;
    const trace = [];
    let gap = 0;
    for (let i = 0; i < count; i++) {
      gap += b.lapTimes[i] - a.lapTimes[i];
      trace.push(ms(gap));
    }
    const outLap = sample.stop != null ? a.lapTimes[sample.stop - FIRST + 1] : null;
    return { margin: trace[count - 1], trace, stop: sample.stop, rivalStop: sample.rivalStop,
      outLap: Number.isFinite(outLap) ? ms(outLap) : null };
  }

  // Keep the post-stop world from the same chosen branch used on the strategy
  // card. Start when the exit blend ends and finish at the scored out-lap line.
  function sampleExit(r, sample, c) {
    const exit = sample.exit;
    if (exit) {
      if (exit.ai == null && c.lap >= exit.line && !c.retired) exit.ai = elapsed(r.G, c, exit);
    } else if (sample.leftBox && c.pitState === "none" && !c.retired) {
      sample.exit = { world: r.sim.capture(), start: r.G.raceT, line: Math.max(c.lap + 1, sample.stop + 2), ai: null };
    } else if (sample.stop != null && c.pitState === "out") sample.leftBox = true;
  }

  // RaceControl keeps the post-crossing remainder in lapTime, so crossings
  // keep their exact time even when one frame runs several simulation steps.
  const elapsed = (G, c, exit) => ms(G.raceT - c.lapTime - exit.start);

  /** One sim tick is the timing resolution. Bronze rewards a close loss. */
  function medal(margin, best) {
    const lost = best - margin;
    if (margin > 0) return lost <= 1 / 60 + 0.001 ? 3 : 2;
    return lost <= 1 ? 1 : 0;
  }

  /** The best call of the round: a stop on a lap the card offers, made before the lap the round is scored on. The runs on
   *  laps 4 and 8 are shown but never offered, and a car still on its in-lap has not paid the pit loss (#14721). */
  const offered = (row) => row.stop != null && row.stop >= OPEN && row.stop <= LAST;
  function bestOf(outcomes, settle) {
    return OPTIONS.filter((k) => k === "chosen" || (offered(outcomes[k]) && outcomes[k].stop < settle))
      .reduce((k, x) => outcomes[x].margin > outcomes[k].margin ? x : k);
  }

  function addGapChart(panel, called, best, lastLap) {
    const card = panel?.firstChild;
    if (!card || !document.createElementNS) return;
    const ns = "http://www.w3.org/2000/svg";
    const node = (tag, attributes) => {
      const el = document.createElementNS(ns, tag);
      for (const [key, value] of Object.entries(attributes)) el.setAttribute(key, value);
      return el;
    };
    const low = Math.min(-1, ...called, ...best), high = Math.max(1, ...called, ...best);
    const y = (gap) => 4 + 36 * (high - gap) / (high - low);
    const plot = (gaps, colour) => node("polyline", { fill: "none", stroke: colour, "stroke-width": 2,
      points: gaps.map((gap, i) => (6 + i * 268 / (gaps.length - 1)) + "," + y(gap)).join(" ") });
    const chart = node("svg", { viewBox: "0 0 280 44", width: "280", height: "44", role: "img",
      "aria-label": "Gap in seconds, laps " + FIRST + " through " + lastLap + ". Your call: " + called.join(", ") +
        ". Best call compared: " + best.join(", ") + ". Positive is ahead." });
    chart.style.maxWidth = "100%";
    chart.append(node("line", { x1: 6, x2: 274, y1: y(0), y2: y(0), stroke: "#a0a7b5", "stroke-dasharray": "4 3" }),
      plot(best, "#fff"), plot(called, "#74c2ff"));
    card.appendChild(chart);
  }

  function finishRound(r, lap, settle, pick, samples, jobs) {
    if (run !== r) return;
    const outcomes = Object.fromEntries(OPTIONS.map((key) => [key, readBranch(r, jobs[key], samples[key], settle)]));
    if (OPTIONS.some((key) => !outcomes[key])) return failed(r, "One of the pit calls did not reach lap " + settle + ".");
    const best = bestOf(outcomes, settle);
    const chosen = outcomes.chosen.margin;
    const result = { id: r.scenario.id, pick, lap, best, rival: r.G.cars[r.rival].code, outcomes,
      medal: medal(chosen, outcomes[best].margin) };
    r.result = result;
    r.exit = samples.chosen.exit;
    r.phase = "result";
    const names = { earlier: "Lap " + (lap - 1), chosen: "Your call · Lap " + lap, later: "Lap " + (lap + 1), after: "Wait for rival" };
    const lines = OPTIONS.map((k) => {
      const row = outcomes[k];
      const name = names[k] + (k === "chosen" || offered(row) ? ": " : " (not one of your calls): ");
      if (row.stop == null) return name + "no stop by lap " + settle;
      return name + marginText(row.margin) + " · Out-lap " + (row.outLap == null ? "—" : sec(row.outLap)) +
        " · Rival " + (row.rivalStop == null ? "stayed out" : "boxed L" + row.rivalStop);
    });
    lines.push("Gap by lap · Blue: your call · White: best call compared");
    const panel = SimDrill.panel({ title: marginText(chosen).toUpperCase(), lines,
      buttons: [{ label: "RESULT", key: "enter", side: "right", run: next }] });
    addGapChart(panel, outcomes.chosen.trace, outcomes[best].trace, settle);
  }

  function next() {
    const r = run;
    if (!r || r.phase !== "result") return false;
    r.phase = "done";
    SimDrill.hide();
    const { best, medal: value, outcomes } = r.result;
    const metrics = [["Your call", marginText(outcomes.chosen.margin), ""], ["Best call compared", marginText(outcomes[best].margin), ""],
      ["Time lost to the best call compared", sec(outcomes[best].margin - outcomes.chosen.margin), ""]];
    const unlocked = value >= 1 || DrillCard.bestMedal(r.port.store, [r.scenario.id]);
    const canDrive = unlocked && r.exit?.ai > 0;
    r.port.result({ value, unit: "of 3", better: "high", clean: true, metrics, pitDuel: r.result,
      verdict: "Compare where you crossed the line after the stops. The fastest out-lap does not always win the position." },
      canDrive ? { label: "DRIVE OUT-LAP", run: () => { if (r.phase === "done") driveOutLap(r); } } : undefined);
    return true;
  }

  function driveOutLap(r) {
    if (run !== r || (r.phase !== "done" && r.phase !== "out-lap-result") || !(r.exit?.ai > 0)) return;
    const { G, sim, exit } = r;
    r.phase = "out-lap";
    r.driveResult = null;
    try {
      const world = sim.capture();
      if (!world) throw new Error("The strategy world could not be saved.");
      const attempt = r.wheel = { parked: G.player, world, frame: null };
      if (!sim.restore(exit.world)) throw new Error("The pit exit could not be restored.");
      const you = G.cars[r.me];
      G.followCar(you);
      // The original car remains parked on the same neutral input as in the
      // AI branch, without sharing the selected car's live controls.
      G.setCarRole(attempt.parked, true, false);
      G.setCarRole(you, true, true);
      RealRace.seatOnRoad(G.track, you);
      G.snapGameCam();
      SimDrill.panel({ title: "DRIVE THE OUT-LAP", lines: ["Take the wheel from pit exit. Cross the line to compare with the AI."] });
      G.agentCtl.freeze(false);
      const watch = () => {
        if (run !== r || r.wheel !== attempt) return;
        // A new race owns the seats: end the attempt with no time and no card over it (#11663 H3: never a stale "out-lap").
        if (!G.cars.includes(attempt.parked)) { releaseWheel(r); SimDrill.hide(); r.phase = "out-lap-result"; r.driveResult = null; }
        else if (G.player !== you || G.state !== "race" || you.retired ||
            G.raceT < exit.start || G.raceT - exit.start > Math.max(180, exit.ai * 3)) finishOutLap(r, null);
        else if (you.lap >= exit.line) finishOutLap(r, elapsed(G, you, exit));
        else attempt.frame = requestAnimationFrame(watch);
      };
      attempt.frame = requestAnimationFrame(watch);
    } catch (e) {
      Log.warn("ui", "pit duel out-lap: " + (e?.message || String(e)));
      finishOutLap(r, null);
    }
  }

  function releaseWheel(r) {
    const attempt = r.wheel;
    if (!attempt) return;
    r.wheel = null;
    if (attempt.frame != null) cancelAnimationFrame(attempt.frame);
    const { G } = r;
    if (!G.cars.includes(attempt.parked)) return;   // a new race no longer owns these seats
    G.followCar(attempt.parked);
    G.setCarRole(attempt.parked, true, true);
    if (G.state === "race") {
      r.sim.restore(attempt.world);
      G.snapGameCam();
    }
  }

  function finishOutLap(r, time) {
    const { G, exit } = r;
    G.agentCtl.freeze(true);
    releaseWheel(r);
    r.phase = "out-lap-result";
    const valid = Number.isFinite(time) && time > 0;
    const delta = valid ? ms(time - exit.ai) : null;
    r.driveResult = valid ? { time, ai: exit.ai, delta } : null;
    const difference = delta === 0 ? "Same time" : valid ? sec(Math.abs(delta)) + (delta < 0 ? " faster" : " slower") : "";
    SimDrill.panel({ title: valid ? "OUT-LAP COMPLETE" : "OUT-LAP INCOMPLETE",
      lines: valid ? ["You " + sec(time) + " · AI " + sec(exit.ai), difference + " from the same pit exit."]
        : ["No out-lap time was recorded. Retry from the same pit exit."],
      buttons: [
        { label: "RETRY OUT-LAP", key: "r", side: "left", run: () => driveOutLap(r) },
        { label: "BACK TO LESSON", key: "enter", side: "right", run: () => G.quitToMenu() },
      ] });
  }

  function retry() {
    const r = run;
    if (!r || r.phase === "loading") return false;
    r.why = null;   // a failed round's reason must not outlive the retry (#10293)
    r.G.agentCtl.freeze(true);
    releaseWheel(r);
    r.sim.cancel();
    r.result = null;
    if (r.rival >= 0) startRound(r);
    else {   // a failed load left no fork: ready() again, else the failure card (#11026 G408: fork() threw)
      r.phase = "loading";
      r.sim.ready().then((ok) => {
        if (run !== r) return;
        if (!ok) return failed(r, "The what-if service did not load.");
        r.sim.restore(r.base);
        measure(r);
      }).catch((e) => failed(r, e?.message || String(e)));
    }
    return true;
  }

  const state = () => run && { phase: run.phase, lap: run.lap, copyLap: run.copyLap,
    result: run.result, driveResult: run.driveResult, why: run.why, rival: run.rival, me: run.me, samples: run.samples };
  const drain = () => { if (run) run.sim.drain(); return state(); };

  function define() {
    for (const scenario of SCENARIOS) DrillRegistry.define({ id: scenario.id, lesson: "pit-duel", kind: "sim", title: scenario.label,
      brief: {   // the pre-start briefing card (DrillCard.brief; registry.js briefError)
        title: scenario.label,
        goal: "Beat your rival on strategy: undercut, overcut or copy their stop, then drive the out-lap.",
        steps: [
          "11 laps, 4 cars; the AI drives.",
          "Each lap, call BOX (b), STAY (s) or COPY (c).",
          "Then DRIVE OUT-LAP: take the wheel from pit exit.",
        ],
        scoring: "Your call against your rival, and against the best call compared.",
        tiers: { bronze: "Lose 1 s or less to the best call compared", silver: "Beat your rival", gold: "Beat your rival with the best call compared" },
      },
      setup: { laps: LAPS, field: 4, flow: "gp", session: "race", track: scenario.track, weather: "dry",
        changeable: false, grid: "tier", duel: false, dirtyAir: "classic", wind: "off" },
      stage, abort, begin: (G, port) => begin(G, port, scenario), retry, medals: { bronze: 1, silver: 2, gold: 3, goldClean: false } });
  }

  return Object.freeze({ define, choose, next, drain, state, rivalOf, medal, SCENARIOS });
})();
