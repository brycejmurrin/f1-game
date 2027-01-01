/* Apex 26 — CHARGE-SUSTAINING LAP: LEARN's hybrid lesson on track (#6559 step 13, #6550 D2). The store is a stock;
   deploy and harvest are flows. A 1-lap Monza race (a race, not a Time Trial: EnergyPlan ignores the plan in TT), the
   player rolling 20 m past the line at 0.8 vTop with 2.0 Apex MJ in the store (half of ES_MJ 4), the one rival placed
   well up the road. The card's three sector chips cycle the per-sector plan MANUAL -> DEPLOY -> SAVE
   (EnergyPlan.setPlan, the very plan game.js acts on at each sector entry; BOOST still overrides mid-sector), and the
   widget draws the store over the lap: EnergyPlan.forecast's line against the actual trace. The run is RaceInsights'
   "charge" goal and ends at a gate CHARGE_LINE m before the line.
   SCORE: the lap's mean speed in dash km/h (standard pace, so the same at every PACE; higher is better: the gate is a
   fixed distance, so it orders laps as the lap time does). It counts only if the lap is CHARGE-SUSTAINING (the store
   at the gate >= the store at the start): a lap that borrowed gets no medal (MEDALS.allClean) and the card says by
   how much. Medal tiers come from VM rollouts of every plan (tests/data/learn-drill-refs.json "charge",
   tests/unit/drill-charge-vm.test.mjs).
   THE LEDGER (#6550 addition 2, display-only): each sample takes the change in the player's energy and attributes it
   from flags already on the car (deploying -> deploy; brakeDemand > 0.05 -> brake; throttleDemand 0 -> coast; else
   part-load), per timing sector, and times the braking spent at a full store (harvest a full battery clipped). It is
   a sum of the measured deltas, so the four columns add up to the real change. Physics reads none of it.
   Units: in-car numbers are Apex MJ (a full store is ~5 s of BOOST), never the FIA allowance (the lab teaches that).
   THE ARC NEVER REACHES THE DRIVER: sample(), score() and the widget read the player's energy, pedals, deploy flag,
   sector index and speed, never curvature or the racing line. begin() is the only car write (placement and the
   store); stage() sets a neutral plan and its undo restores the player's own. LAZY_LEARN: defined at eval when the
   registry is up, else by LearnDoor.defineDrills. */
const ChargeDrill = (function () {
  "use strict";

  const START_M = 20;          // arc metres past the line
  const START_K = 0.8;         // of vTop(): a flying lap down the main straight
  const STORE = 0.5;           // c.energy at the start: 2.0 Apex MJ of ES_MJ 4
  const RIVAL_AHEAD = 1500;    // m: the drill race's one other car, well up the road and quicker
  const CLASSES = Object.freeze(["deploy", "brake", "coast", "part"]);
  const LABEL = Object.freeze({ manual: "MANUAL", deploy: "DEPLOY", save: "SAVE" });
  // Mean-speed tiers (km/h) from the VM rollouts of every plan (tests/data/learn-drill-refs.json "charge"; the rule in
  // its "rule" field). allClean: a lap that ends with less store than it started earns no medal however quick
  // (DrillCard.medalOf, the one tier rule, #8338 m3).
  const MEDALS = Object.freeze({ bronze: 202.2, silver: 202.5, gold: 202.9, goldClean: true, allClean: true });
  // F2, F3 and GT cannot make F1's numbers: these are F1's cutoffs scaled by what the same reference driver does in each
  // class (tests/data/learn-drill-refs.json "classes", tests/helpers/drill-class-vm.mjs; #14699).
  const row = (bronze, silver, gold) => Object.freeze({ medals: Object.freeze({ ...MEDALS, bronze, silver, gold }),
    tiers: Object.freeze({ bronze: bronze + " km/h, clean", silver: silver + " km/h, clean", gold: gold + " km/h, clean" }) });
  const BY_CLASS = Object.freeze({ F2: row(191.9, 192.2, 192.6), F3: row(178.9, 179.2, 179.6), GT: row(166.5, 166.8, 167.1) });
  /** The picked F2, F3 or GT class, null in an F1 car. Those cars never deploy (game.js), so their task is a fast, clean
   *  lap: no store chart, sector chips or energy advice (#15477). */
  const noDeploy = G => G.player?.tyreBaseMods?.drive || null;
  const kmhOf = (G, v) => (G.dashKph ? G.dashKph(Math.abs(v)) : Math.abs(v) * 3.6);
  /** The mph display of a km/h value (DrillCard display, #7342), null in km/h. */
  const mph = () => { const AO = AppearanceOpts; return AO && AO.units && AO.units() === "mph" ? { unit: "mph", k: 1 / 1.609344 } : null; };
  const ES = () => PhysicsConsts.ES_MJ || 4;
  const mj = (v, sign) => (sign && v >= 0 ? "+" : "") + (v * ES()).toFixed(2);

  // ── the ledger (display-only) ───────────────────────────────────────────────
  /** A fresh ledger: per sector the energy (0..1 store) each class moved, and the clipped-harvest seconds. */
  const ledger = () => ({ e: null, t: null, sec: [0, 1, 2].map(() => ({ deploy: 0, brake: 0, coast: 0, part: 0 })), clippedS: 0, lastSec: 0 });
  /** Which flow the car is in, from flags it already carries. */
  function classOf(c) {
    if (c.deploying) return "deploy";
    if ((c.brakeDemand || 0) > 0.05) return "brake";
    if (!(c.throttleDemand > 0)) return "coast";
    return "part";
  }
  /** One sample: the measured change since the last one, attributed to the class and sector the car is in now. */
  function ledgerAdd(L, c, t) {
    const sec = c._secIdx >= 0 && c._secIdx < 3 ? c._secIdx : 0, e = +c.energy || 0;
    if (L.e != null) {
      L.sec[sec][classOf(c)] += e - L.e;
      if ((c.brakeDemand || 0) > 0.05 && e >= 1 - 1e-6) L.clippedS += Math.max(0, t - L.t);
    }
    L.lastSec = sec;
    L.e = e;
    L.t = t;
    return L;
  }
  const sectorNet = (row) => CLASSES.reduce((a, k) => a + row[k], 0);
  /** "S2 · deploy −1.10 · brake +0.70 · coast +0.10 · part +0.20 MJ" */
  const strip = (L, sec) => "S" + (sec + 1) + " · " + CLASSES.map(k => k + " " + mj(L.sec[sec][k], true)).join(" · ") + " MJ";

  // ── the run ─────────────────────────────────────────────────────────────────
  /** Read-only accumulator, one call per host tick (registry.js tick). */
  function sample(G, acc) {
    const c = G.player;
    if (!c) return;
    if (!acc.L) {
      acc.L = ledger();
      acc.e0 = +c.energy || 0;
      acc.plan = EnergyPlan.plan();
      acc.fc = EnergyPlan.forecast(acc.e0, 0, !!c.boostOn).rows.map(r => r.end);
      acc.prog0 = c.prog;
    }
    acc.prog = c.prog;
    ledgerAdd(acc.L, c, G.raceT);
  }

  /** The result: mean speed over the lap, the ledger, net store, one verdict. last is RaceInsights' lastDrill. */
  function score(G, last, acc) {
    const L = acc.L || ledger(), e0 = acc.e0 == null ? STORE : acc.e0;
    const eEnd = L.e == null ? e0 : L.e, net = eEnd - e0, sustaining = net >= -1e-9;
    const secs = +(last.seconds || 0), dist = Math.max(0, (acc.prog || 0) - (acc.prog0 || 0));
    const kmh = secs > 0 && dist > 0 ? +kmhOf(G, dist / secs).toFixed(1) : 0;
    // value, best and the medal tiers stay km/h; the card prints them in the player's unit (DrillCard display, #7342).
    const display = mph(), energy = !noDeploy(G);
    const clean = !!last.clean && sustaining;
    // A lap the medal rule rejects saves no best either (#8330 row 8, as taper/torque #7713): kmh keeps the measurement.
    const value = clean ? kmh : 0;
    const reason = !last.clean ? (last.reason || "lap not clean") : sustaining ? "" : "borrowed " + (-net * ES()).toFixed(2) + " MJ";
    const verdict = !last.clean ? "The lap ended: " + reason + ". Drive the lap clean to the gate."
      : !energy ? "Clean lap. Your mean speed sets the medal. Energy planning needs an F1 car."
      : !sustaining ? "Fast, but the lap borrowed " + (-net * ES()).toFixed(2) + " Apex MJ from the next one. Swap a DEPLOY for SAVE or MANUAL and keep the store level."
      : L.clippedS > 0.5 ? "Charge-sustaining, +" + mj(net) + " MJ, but " + L.clippedS.toFixed(1) + " s of braking hit a full store: that harvest was lost. DEPLOY earlier to make room."
      : "Charge-sustaining: the store ended " + mj(net, true) + " MJ. Spend any surplus where the push is strongest, and the lap gets quicker.";
    return {
      value, kmh, unit: "km/h", display, better: "high", clean, reason, lapS: +secs.toFixed(2), netMJ: +(net * ES()).toFixed(3),
      metrics: [
        ["Lap to the gate", secs.toFixed(2), "s"],
        ...(!energy ? [] : [["Store start / end", mj(e0) + " / " + mj(eEnd), "MJ"],
        ...[0, 1, 2].map(s => ["S" + (s + 1) + " " + (LABEL[(acc.plan || [])[s]] || "") + " net (forecast)",
          mj(sectorNet(L.sec[s]), true) + (acc.fc ? " (" + mj(acc.fc[s] - (s ? acc.fc[s - 1] : e0), true) + ")" : ""), "MJ"]),
        ["Braking at a full store", L.clippedS.toFixed(1), "s"]]),
      ],
      ledger: L.sec.map(row => ({ ...row })), clippedS: +L.clippedS.toFixed(2), verdict,
    };
  }

  function begin(G) {
    const track = G.track, player = G.player, rival = G.cars.find(c => c !== player);
    if (!player || !track || G.state !== "count") return false;
    const place = (c, s, speed, gear) => {
      c.s = c._prevS = c.prog = c.rPrevS = G.wrapS(s);
      c.lap = 1;
      c.x = c.xVis = c.rPrevX = TrackLine.at(track, c.s).x;
      c.speed = speed;
      c.gear = gear;
      RealRace.seatOnRoad(track, c);
    };
    place(player, START_M, G.vTop() * START_K, 7);
    player.energy = STORE;
    player.boostOn = false;
    if (rival) place(rival, START_M + RIVAL_AHEAD, G.vTop() * 0.85, 7);
    if (!G.goRolling()) return false;
    G.snapGameCam();
    G.coach.setPracticeGoal("charge");
    return G.coach.mark();
  }

  /** A neutral plan for the drill (the chips start at MANUAL); the undo restores the player's own plan. */
  function stage() {
    const previous = EnergyPlan.plan();
    EnergyPlan.setPlan(EnergyPlan.NEUTRAL);
    return () => EnergyPlan.setPlan(previous);
  }

  /** The live card: the store over the lap (forecast line, actual trace), the three plan chips, the sector's ledger
   *  strip and RETRY. Render-only: its own ledger reads the car; a chip writes only the plan. A class that cannot
   *  deploy gets its mean speed against gold instead. */
  function guide(G, port) {
    const { root, scope, ctx, task, readout, retry, copy } = DrillCard.liveCard("charge", port);
    const chips = document.createElement("div");
    chips.id = "learn-charge-chips";
    const chip = [0, 1, 2].map(sec => {
      const b = document.createElement("button");
      b.type = "button";
      b.id = "learn-charge-s" + (sec + 1);
      b.addEventListener("click", () => {
        const p = EnergyPlan.plan(), POL = EnergyPlan.POLICIES;
        p[sec] = POL[(POL.indexOf(p[sec]) + 1) % POL.length];
        EnergyPlan.setPlan(p);
        label();
      });
      chips.append(b);
      return b;
    });
    const label = () => {
      const off = !!noDeploy(G);
      scope.hidden = off;
      EnergyPlan.plan().forEach((p, s) => {
        chip[s].disabled = off;
        chip[s].textContent = "S" + (s + 1) + " " + (off ? "F1 ONLY" : LABEL[p]);
        chip[s].dataset.policy = p;
      });
    };
    label();
    chips.append(retry);
    copy.append(chips);
    const W = scope.width, H = scope.height, PAD = 10;
    const xOf = f => PAD + Math.min(1, Math.max(0, f)) * (W - 2 * PAD);
    const yOf = e => H - PAD - Math.min(1, Math.max(0, e)) * (H - 2 * PAD);
    let L = ledger(), trace = [], e0 = null, prog0 = 0, t0 = 0, lastProg = -Infinity, lastT = Infinity, next = 0;
    function paint(c, frac) {
      ctx.clearRect(0, 0, W, H);
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = "rgba(255,255,255,.35)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(PAD, yOf(e0)); ctx.lineTo(W - PAD, yOf(e0));   // the start store: end at or above it
      for (const f of [1 / 3, 2 / 3]) { ctx.moveTo(xOf(f), PAD); ctx.lineTo(xOf(f), H - PAD); }
      ctx.stroke();
      ctx.setLineDash([]);
      const fc = EnergyPlan.forecast(e0, 0, false).rows;
      ctx.strokeStyle = "rgba(255,255,255,.8)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(xOf(0), yOf(e0));
      fc.forEach((r, i) => ctx.lineTo(xOf((i + 1) / 3), yOf(r.end)));
      ctx.stroke();
      ctx.strokeStyle = "#00dcff";
      ctx.beginPath();
      trace.forEach(([f, e], i) => (i ? ctx.lineTo(xOf(f), yOf(e)) : ctx.moveTo(xOf(f), yOf(e))));
      ctx.stroke();
      ctx.fillStyle = c.deploying ? "#00dcff" : "#ffffff";
      ctx.beginPath(); ctx.arc(xOf(frac), yOf(c.energy), 5, 0, Math.PI * 2); ctx.fill();
    }
    function draw() {
      if (G.state !== "race") { root.hidden = true; return false; }
      const now = performance.now();
      if (now < next) return false;
      next = now + 100;   // 10 Hz is enough for a ledger
      const c = G.player, track = G.track;
      if (!c || !track) return false;
      if (G.raceT < lastT || c.prog < lastProg - 10 || e0 == null) { L = ledger(); trace = []; e0 = c.energy; prog0 = c.prog; t0 = G.raceT; label(); }   // RETRY: a new run
      lastT = G.raceT;
      lastProg = c.prog;
      const cls = noDeploy(G);
      if (cls) {
        root.hidden = false;
        const u = mph() || { unit: "km/h", k: 1 }, secs = G.raceT - t0, text = v => (v * u.k).toFixed(1) + " " + u.unit;
        task.textContent = "Drive a fast, clean lap to the gate.";
        readout.textContent = "Mean " + (secs > 0 ? text(kmhOf(G, (c.prog - prog0) / secs)) : "—")
          + " · gold " + text((BY_CLASS[cls.id]?.medals || MEDALS).gold);
        return false;
      }
      ledgerAdd(L, c, G.raceT);
      const frac = ((c.s % track.total) + track.total) % track.total / track.total;
      trace.push([frac, c.energy]);
      if (trace.length > 1200) trace.shift();
      paint(c, frac);
      root.hidden = false;
      const net = c.energy - e0;
      task.textContent = "End the lap with at least " + mj(e0) + " MJ. Net now " + mj(net, true) + " MJ.";
      const status = strip(L, L.lastSec || 0);
      if (readout.textContent !== status) readout.textContent = status;
      return false;   // no road markings
    }
    // guide() is built before stage() sets NEUTRAL: begin()'s hide() relabels, so the first click is not a no-op (#11026 G412)
    return { draw, car: () => null, hide() { root.hidden = true; label(); }, remove() { root.remove(); } };
  }

  function define() {
    if (typeof DrillRegistry === "undefined") return null;   // LAZY_LEARN has no edges: js/ui/learn-door.js defines it again once the registry is up
    return DrillRegistry.define({
      id: "charge", lesson: "hybrid", title: "Charge-Sustaining Lap",
      brief: {   // the pre-start briefing card (DrillCard.brief; registry.js briefError)
        title: "Charge-Sustaining Lap",
        goal: "Drive a fast, clean lap. In F1, also finish with at least the energy you started with.",
        steps: [
          "F1 only: the lap starts with 2.0 MJ in the store.",
          "F1 only: set each sector's chip to MANUAL, DEPLOY or SAVE. BOOST overrides the plan.",
          "F1 only: cross the gate with the store at or above where it started.",
          "F2, F3 and GT: no energy to deploy, so drive the whole lap fast and clean.",
        ],
        scoring: "Mean speed over a clean lap. In F1 it counts only if the store at the gate is at or above the start.",
        tiers: { bronze: "202.2 km/h, clean", silver: "202.5 km/h, clean", gold: "202.9 km/h, clean" },
      },
      setup: { flow: "gp", session: "race", track: "monza", weather: "dry", changeable: false, grid: "tier", duel: false, dirtyAir: "classic", wind: "off" },
      stage, begin, guide, goal: "charge", sample, score,
      medals: MEDALS, classes: BY_CLASS,
    });
  }
  define();

  return Object.freeze({ define, sample, score, begin, stage, ledger, ledgerAdd, classOf, strip, sectorNet, MEDALS, STORE, START_K, START_M });
})();
