/* Measured stint/energy advice, unscored drills and ordered race explanations. */
"use strict";
const RaceInsights = (function () {
  const DRILLS = Object.freeze({ free: "Free practice", sector: "Finish this sector cleanly", corner: "Drive through the next corner",
    lap: "One full lap from the line",
    apex: "Drive the next turn and on down the straight",   // js/learn-drills/lines.js
    cooling: "Measure a cooling lap on this tyre set", braking: "Brake to a controlled stop", trail: "Release the brake into a turn",
    taper: "Flat out down the straight to the gate",   // LEARN's Taper Hunt (js/learn-drills/taper.js) scores it
    harvest: "Brake to a stop on the marker",   // LEARN's Harvest Stop (js/learn-drills/harvest.js) scores it
    torque: "Flat out until the taper begins",   // LEARN's Torque Fill Exit (js/learn-drills/torque.js) scores it
    thermal: "Drive to the line with the tyres in their window",   // LEARN's Tyre Thermal Lab (js/learn-drills/tyre-heat.js) scores it
    charge: "One flying lap that ends with the store it started with",   // LEARN's Charge-Sustaining Lap (js/learn-drills/charge.js)
    grip: "Brake into the next turn and drive 150 m past it",   // LEARN's friction-circle drill (js/learn-drills/grip.js) scores it
    slalom: "Six clean direction changes", launch: "Standing start to racing speed",
    start: "Gain a place off the line",
    // LEARN's Wet Weather Lines (js/learn-drills/rain-groove.js): timed as `sector`, its own mastery key so a run on a
    // held wet road never sets a dry sector best.
    groove: "Wet sector in the groove",
    // THE RIVAL DRILLS. Every drill above judges the car against the road; these
    // three judge it against another car, which is a different and harder thing
    // to measure honestly — see PARITY and the notes on each branch below.
    slipstream: "Close on the car ahead in its wake", overtake: "Pass the car ahead",
    defend: "Hold your place under attack",
    // BACKMARKERS IS NOT AN OVERTAKING DRILL, and the goal text says so. A car
    // you are 6% quicker than is BY DEFINITION inside letPassCase's margin, so
    // it will concede on its own timer — which is a read of its awareness
    // rating, not of your racecraft. Scoring "did you out-drive him" would
    // therefore score the AI's stat sheet. What it scores instead is the thing
    // lapping traffic actually costs you in a race: TIME, with any contact
    // failing the attempt. That needs no per-pair identity (the engine has
    // none — c.contactT is a 0.22 s scalar with no idea whose fault it was),
    // because "I touched somebody while threading traffic" is the failure
    // whoever it was.
    backmarkers: "Clear three slower cars without contact" });
  const needsRivals = mode => ["start", "slipstream", "overtake", "defend", "backmarkers"].includes(mode);
  // A drill judges what the CAR did, never the stick. Lateral acceleration says
  // the car changed direction: a pad deflection of 0.35 reads 0.11 after the
  // steer expo, so stick thresholds silently fail every analog driver
  // (measured on monza: 7.2 m/s² of lateral accel at 0.11 of command). A stop
  // counts only when the brake did the slowing: a tap followed by a 10 s coast
  // must not pass as a controlled stop and bank mastery.
  const TURN_ACCEL = 3;        // m/s² (~0.3 g): the car is cornering, not twitching
  const FIRM_BRAKE = 0.5;      // pedal travel that counts as firm braking
  const HELD_FRACTION = 0.8;   // share of the slowing samples that must carry a firm brake
  // A corner opens after 0.3 s of sustained cornering and closes after 0.5 s
  // without it, so the brief unload through a chicane's flip stays one corner.
  const CORNER_IN = 3, CORNER_OUT = 5;
  // ── the rival drills' constants ────────────────────────────────────────────
  // Metres, all of them. The PACE rule governs SPEEDS — a metre is a metre at
  // every PACE — and these match the numbers the engine already races by:
  // TOW_RANGE 34 is where the wake starts (js/physics/consts.js), 12 is the
  // window an AI defends in and 9 the one it concedes in (js/game.js
  // letPassCase), 2.4 is AiDrive.sideLevel(), and 8 is inside the 6 m where the
  // wake saturates, so "you have the whole tow" is true rather than nearly true.
  const TOW_RANGE = 34, ATTACK_M = 12, SIDE_M = 2.4, WAKE_DONE_M = 8, LANE_M = 4;
  // PARITY IS NOT A FAIRNESS GESTURE — it is what makes the overtake real. An AI
  // concedes (js/game.js letPassCase) once a chaser holds +2.5·PACE m/s inside
  // 9 m for letPassDelay = lerp(4.2, 1.8, awareness) — 2.4 s at the default.
  // Against a rival within 4% of your own _vmaxNow you cannot hold that margin
  // for 2.4 continuous seconds, so the concession never fires and the drill
  // measures your move instead of the rival's awareness RATING. Delete this and
  // OVERTAKE quietly becomes a readout of an AI stat. Dimensionless: it is a
  // ratio of two _vmaxNow values, so PACE cancels top and bottom.
  const PARITY = 0.04, PARITY_MIN = 10;
  // DEFEND arms only against a car that could actually pass: a fraction of
  // vTop(), the same shape AiDrive.otWant uses for its own margin.
  const THREAT = 0.02;
  const APEX_RUNOUT = 670;     // m past the turn: the apex drill ends just past lines.js's gate
  const HOLD_CAP = 30;         // seconds of pressure that count as a full defence
  const GRIP_GATE = 150;       // m past the turn: the grip drill's finish gate (#6551 §2)
  const THERMAL_LINE = 150;    // m before the line: the Tyre Thermal Lab's finish gate (a 1-lap drill race ends at it)
  const CHARGE_LINE = 30;      // m before the line: the Charge-Sustaining Lap's gate (#6550 D2)
  const TAPER_RUN = 400;       // m: the Taper Hunt's straight, from its start to the gate (#6550 D1)
  const HARVEST_RUN = 430;     // m: the Harvest Stop's overrun gate, 100 m past its marker (#6550 D3a)
  const BRAKE_REF = 50;        // m/s: a braking score is the stop scaled to this entry speed (v², #5888)
  const SLOW = 0.06, TRAFFIC_N = 3;   // a "backmarker" is 6% down on your own _vmaxNow; three of them is a stint through traffic
  const CLEAR_S = 1.5;         // held clear before a pass is a pass
  // SPEED UNITS (js/ui/appearance-opts.js) is display-only; the drills still measure in m/s.
  // `dash` is G.dashKph: the speedometer's km/h (PACE-standardised), so a debrief
  // speed reads like the dial did; a G without it falls back to the raw m/s.
  const kmhOf = (dash, v) => {
    const k = dash ? dash(Math.abs(v)) : Math.abs(v) * 3.6;
    return typeof AppearanceOpts !== "undefined" ? AppearanceOpts.speed(k) : Math.round(k);
  };
  const unit = () => (typeof AppearanceOpts !== "undefined" && AppearanceOpts.units() === "mph" ? " mph" : " km/h");
  const median = (a) => { const s = a.slice().sort((x, y) => x - y); return s.length ? s[s.length >> 1] : null; };
  const boundedPush = (a, v, n) => { a.push(v); if (a.length > n) a.shift(); };
  const classOf = (circuit, team) => "c2|" + circuit + "|" + team;
  // A pre-#5888 key began with its TT class JSON: it moves to that class's circuit + team (min best, runs summed).
  function migrate(e) {
    const m = /^(\{.*\})(:[a-z]+:.*)$/.exec(e.key); let c = null;
    try { c = m && JSON.parse(m[1]); } catch (_) { /* not a class key */ }
    return c && typeof c.circuit === "string" && Array.isArray(c.car) ? { ...e, key: classOf(c.circuit, c.car[0]) + m[2] } : e;
  }
  function normalizeMasteryEntries(entries) {
    const out = new Map();
    for (const e of entries) {
      if (!e || typeof e.key !== "string") continue;
      const n = migrate(e), o = out.get(n.key), bests = o ? [o.best, n.best].filter(Number.isFinite) : null;
      out.set(n.key, o ? { key: n.key, best: bests.length ? Math.min(...bests) : null,
        completed: Math.min(9999, (Math.floor(o.completed) || 0) + (Math.floor(n.completed) || 0)) } : n);
    }
    return [...out.values()];
  }

  function create(G) {
    const kmh = (v) => kmhOf(G.dashKph, v), brakingRef = () => kmh(BRAKE_REF) + unit();
    let previous = null, events = [], sequence = 0, laps = [], sector = null, energy = [[], [], []];
    let lapEnergy = null, lastLapEnergy = null;
    let tyreStart = null, drill = null, lastDrill = null, distance = 0, lapClean = false, weather = null, attempts = {};
    const cur = {}, prevRow = {}, tyreRow = {};   // update()'s scratch rows (see update)
    let paceRef = null, paceWin = [];   // the car ahead, and the rolling pace read on it (samplePace)
    function event(kind, text) {
      boundedPush(events, { seq: ++sequence, time: G.raceT || 0, lap: G.player ? G.player.lap : 0, kind, text }, 128);
    }
    let runId = null, runs = 0;   // one id per session: settle() replaces its row rather than appending
    function reset() { lapEnergy = lastLapEnergy = null; runId = null; previous = sector = tyreStart = drill = lastDrill = null; events = []; sequence = distance = 0; lapClean = false; weather = null; laps = []; energy = [[], [], []]; attempts = {}; paceRef = null; paceWin = []; }
    // A drill that cannot start says why on screen, then refuses.
    const refuse = (msg) => (G.announce(msg, 2, "practice"), false);
    function startDrill(mode) {
      if (!Object.hasOwn(DRILLS, mode)) mode = "free";
      const c = G.player;
      if (!c) return false;
      if (drill) { paceRef = null; paceWin = []; }
      if (mode === "cooling" && (!G.practice || !G.tyres || !G.tyres.on() || !coolingSample(c))) {
        G.announce("COOLING LAP NEEDS UNSCORED PRACTICE AND TYRE WEAR", 3, "practice"); return false;
      }
      if (["braking", "trail", "grip"].includes(mode) && Math.abs(c.speed) < G.vTop() * .3) {
        return refuse("BUILD SPEED BEFORE SETTING THIS DRILL");
      }
      // ONE stopped-car test for both standing-start goals, so the absolute
      // speed literal is written once and carries one approval in
      // tests/unit/vstd-invariant.test.mjs rather than one per drill.
      if (["launch", "start"].includes(mode) && Math.abs(c.speed) > 1) { G.announce(mode === "start" ? "SET THIS ON THE GRID, BEFORE THE LIGHTS" : "STOP THE CAR BEFORE SETTING THIS DRILL", 2, "practice"); return false; }
      // …and a start drill also needs somebody to gain a place on.
      if (mode === "start" && placeOf(c) === 0) { return refuse("A START DRILL NEEDS OTHER CARS ON THE GRID"); }
      // ── the rival drills refuse loudly, because every refusal names the thing
      // the driver has to go and do before the drill means anything ───────────
      let rival = null;
      if (mode !== "start" && needsRivals(mode)) {
        if (placeOf(c) === 0) { return refuse("THIS DRILL NEEDS OTHER CARS ON TRACK"); }
        // A caution neutralises the whole field to a delta pace, so nothing
        // rival-relative measured under one means anything.
        if (G.cautionInfo && G.cautionInfo().level > 0) { return refuse("NO RACING UNDER A CAUTION"); }
        if (mode === "backmarkers") {
          // Any slower car up the road, not just the one in our lane — traffic
          // is traffic wherever it sits.
          const slower = (G.cars || []).filter(o => o !== c && !o.retired && !o.finished
            && (gapTo(o, c) || 0) > 0 && isBackmarker(o, c));
          if (!slower.length) { return refuse("NO SLOWER TRAFFIC AHEAD TO PASS"); }
          rival = slower[0];
        } else rival = mode === "defend" ? nearestBehind(c) : nearestAhead(c);
        const gap = rival ? Math.abs(gapTo(rival, c)) : Infinity;
        if (mode === "backmarkers") { /* the target list is the precondition; no gap test */ }
        else if (mode === "defend") {
          if (!rival || gap > ATTACK_M) { return refuse("NOBODY IS ATTACKING YOU YET"); }
          // "Could actually pass" as a fraction of top speed — the AiDrive.otWant
          // shape. NOT a c.speed-against-a-literal compare, which would be a
          // PACE-rule violation (tests/unit/vstd-invariant.test.mjs) and wrong.
          if (!((rival._vmaxNow || 0) >= (c._vmaxNow || 0) + THREAT * G.vTop())) {
            return refuse("HE IS NOT QUICK ENOUGH TO DEFEND FROM");
          }
        } else {
          if (placeOf(c) === 1) { return refuse("YOU ARE LEADING — THERE IS NOBODY TO PASS"); }
          if (!rival || gap > TOW_RANGE) { return refuse(mode === "overtake" ? "CLOSE ON THE CAR AHEAD FIRST" : "GET INTO THE WAKE OF THE CAR AHEAD"); }
        }
        if (mode === "slipstream" && gap < WAKE_DONE_M) { return refuse("ALREADY THERE — DROP BACK FIRST"); }
        if (mode === "overtake") {
          const par = paceParity();
          if (par == null) { return refuse("HOLD THIS GAP A MOMENT LONGER"); }
          if (Math.abs(par - 1) > PARITY) { return refuse("NOT ON YOUR PACE — NOT A FAIR FIGHT"); }
        }
      }
      previous = sector = tyreStart = null; laps = []; energy = [[], [], []]; lapClean = false;
      drill = { mode, time: G.raceT, sector: G.sectorIdx, startProg: c.prog, lap: c.lap,
        changes: 0, side: 0, brakeSeen: false, brakeProg: c.prog, brakeSpeed: 0, slowing: 0, held: 0, turnSeen: false,
        phase: 0, turnRun: 0, straightRun: 0, minSpeed: Infinity, exitSpeed: 0, peakDecel: 0, launchT: null, lapStart: null, lapDone: false,
        place0: placeOf(c), placeNow: placeOf(c), startProg0: c.prog,
        // THE RIVAL FIELDS. `rival` is the car OBJECT, not an index: restoreWorld
        // mutates the cars in place and G.cars order never changes, so the
        // reference survives a rewind and still points at the right car.
        rival, rivalCode: rival ? rival.code || "RIVAL" : "", rivalX0: rival ? rival.x || 0 : 0,
        gap0: rival ? Math.abs(gapTo(rival, c)) : 0, gapMin: Infinity, gapNow: 0,
        towS: 0, wakeS: 0, closed: 0, pressT: 0, escapeT: 0, clearT: 0, phase2: 0, lastT: null,
        attacked: false, conceded: false, gifted: false, gaveUp: false, cleared: 0,
        passing: new Set(), clearedIds: new Set(),
        clean: true, reason: "", done: false };
      // GRIP: the next curated turn (track.def.turns, racing-lap fractions as the thumb drill reads them: metadata,
      // never the curvature table) and a gate GRIP_GATE m past it, in the car's own cumulative arc.
      if (mode === "grip") {
        const L = G.track && G.track.total, turns = (G.track && G.track.def && G.track.def.turns) || [];
        const ahead = L > 0 ? Math.min(...turns.map(f => ((f * L - c.s) % L + L) % L).filter(d => d > 1)) : Infinity;
        if (!Number.isFinite(ahead)) { G.announce("NO TURN AHEAD TO BRAKE FOR", 2, "practice"); drill = null; return false; }
        drill.apexProg = c.prog + ahead; drill.gateProg = drill.apexProg + GRIP_GATE;
      }
      // APEX: the next curated turn (def.turns metadata, never the arc), finished APEX_RUNOUT m past it.
      if (mode === "apex") {
        const L = G.track && G.track.total, turns = (G.track && G.track.def && G.track.def.turns) || [];
        const ahead = L > 0 ? Math.min(...turns.map(f => ((f * L - c.s) % L + L) % L).filter(d => d > 1)) : Infinity;
        if (!Number.isFinite(ahead)) { drill = null; return false; }
        drill.endProg = c.prog + ahead + APEX_RUNOUT;
      }
      // THERMAL: one run to a gate THERMAL_LINE m before the timing line, in the car's own cumulative arc.
      if (mode === "thermal" || mode === "charge") { const L = G.track && G.track.total; drill.gateProg = c.prog + (L > 0 ? ((L - c.s) % L + L) % L : 0) - (mode === "charge" ? CHARGE_LINE : THERMAL_LINE); }
      if (mode === "taper") drill.gateProg = c.prog + TAPER_RUN;
      if (mode === "harvest") drill.gateProg = c.prog + HARVEST_RUN;
      if (mode === "cooling") drill.cooling = { car: c, track: G.track, tyre: c.tyre,
        stint: c.tyreStints || 0, compound: c.tyre && c.tyre.id, wet: G.trackWetness ? G.trackWetness() : 0, start: null };
      event("practice", DRILLS[mode] + " — unscored");
      return true;
    }
    // The first failure is the one the driver needs to hear; later ones follow from it.
    function failDrill(reason) { if (drill && !drill.done && drill.clean) { drill.clean = false; drill.reason = reason; } }
    // The player's 1-based place by cumulative arc (as the classification and apex.js count it); 0 with no field.
    function placeOf(c) {
      const cars = G.cars;
      if (!c || !Array.isArray(cars) || cars.length < 2) return 0;
      let ahead = 0;
      for (const o of cars) if (o !== c && !o.retired && (o.prog || 0) > (c.prog || 0)) ahead++;
      return ahead + 1;
    }
    // #5888: circuit + team in EVERY session (G.records.key() is the TT class: null or stale in a race).
    // Braking scores are speed-scaled (`:v2`); a raw-metre legacy best stays stored, never compared.
    const masteryKey = (mode, sectorIdx) => {
      const key = classOf(G.track && G.track.def && G.track.def.id || "", G.player && G.player.team && G.player.team.id || "")
        + ":" + mode + ":" + (mode === "sector" ? sectorIdx : "all") + (mode === "braking" ? ":v2" : "");
      if (mode !== "sector") return key;
      // A moved timing line is a different comparison; unversioned sector scores never match.
      const splits = G.track && G.track.def && G.track.def.sectors || [1 / 3, 2 / 3];
      return key + ":splits:" + JSON.stringify(splits);
    };
    // METRES UP THE ROAD, signed: + is ahead of us, − is behind. placeOf() sorts
    // by CUMULATIVE arc and is right for a POSITION; it is useless for a gap,
    // because a car a lap down sorts behind while sitting on your gearbox. Same
    // wrap the AI's own traffic scan uses.
    function gapTo(o, c) {
      const L = G.track && G.track.total;
      if (!o || !c || !(L > 0)) return null;
      const d = (o.prog || 0) - (c.prog || 0);
      return ((d + L / 2) % L + L) % L - L / 2;
    }
    // The arming filter for BACKMARKERS, shared with the clear count: a car 6% down on our own pace.
    const isBackmarker = (o, c) => (o._vmaxNow || 0) > 0 && (c._vmaxNow || 0) > 0 && (o._vmaxNow / c._vmaxNow) < 1 - SLOW;
    // Nearest car in our lane, one direction. Positions only — no curvature, no
    // racing line, nothing the arc rule forbids reaching the driver.
    function nearestIn(c, sign) {
      const cars = G.cars;
      if (!c || !Array.isArray(cars)) return null;
      let best = null, bestGap = Infinity;
      for (const o of cars) {
        if (o === c || o.retired || o.finished) continue;
        if (Math.abs((o.x || 0) - (c.x || 0)) > LANE_M) continue;
        const g = gapTo(o, c);
        if (g == null || Math.sign(g) !== sign || Math.abs(g) >= bestGap) continue;
        best = o; bestGap = Math.abs(g);
      }
      return best;
    }
    const nearestAhead = (c) => nearestIn(c, 1);
    const nearestBehind = (c) => nearestIn(c, -1);
    // Rolling pace of the car in front from _vmaxNow (the AI's own comparison); a MEDIAN, so one tow frame cannot move it.
    function samplePace(c) {
      const ah = nearestAhead(c);
      if (ah !== paceRef) { paceRef = ah; paceWin = []; }
      if (ah && ah._vmaxNow > 0 && c._vmaxNow > 0) boundedPush(paceWin, ah._vmaxNow / c._vmaxNow, 20);
    }
    const paceParity = () => (paceWin.length >= PARITY_MIN ? median(paceWin) : null);
    function masteryEntries() {
      const raw = G.store.get("circuitMastery", null);
      return raw && raw.version === 1 && Array.isArray(raw.entries) ? normalizeMasteryEntries(raw.entries).slice(-63) : [];
    }
    function mastery(mode) {
      const found = masteryEntries().find(e => e.key === masteryKey(mode, G.sectorIdx));
      return found && Number.isFinite(found.best) ? { best: found.best, completed: Math.max(0, Math.floor(found.completed) || 0) } : null;
    }
    function finishDrill(current, c) {
      drill.done = true;
      const seconds = Math.max(0, G.raceT - drill.time), stop = Math.max(0, current.prog - drill.brakeProg), mode = drill.mode;
      // Scored by what the driver can act on: braking from the first firm brake, launch from the
      // first throttle, a lap by the line's exact time; the rest by time.
      const lapTime = Number.isFinite(c._lapTimeAtLine) && c._lapTimeAtLine > 0 ? c._lapTimeAtLine : drill.lapStart == null ? seconds : G.raceT - drill.lapStart;
      // Mastery keeps the MINIMUM, so "more is better" scores (places gained, metres closed,
      // seconds held) are stored NEGATED; the display edge undoes the sign once.
      const placed = (drill.place0 || 0) - (drill.placeNow || 0);
      const score = mode === "braking" ? stop * (BRAKE_REF / Math.max(1, drill.brakeSpeed)) ** 2 : mode === "launch" && drill.launchT != null ? G.raceT - drill.launchT
        : mode === "lap" ? lapTime : mode === "start" ? -placed
        : mode === "slipstream" ? -Math.max(0, drill.closed)
        : mode === "defend" ? -Math.min(HOLD_CAP, drill.pressT) : seconds;
      // v²/2a at the hardest deceleration the car actually produced: the distance
      // this stop WOULD have taken had the driver held that from the first brake.
      // The gap is what modulation cost, in metres, and it is the one number a
      // braking drill can give that a stopwatch cannot.
      const limit = mode === "braking" && drill.peakDecel > 1 && drill.brakeSpeed > 1
        ? (drill.brakeSpeed * drill.brakeSpeed) / (2 * drill.peakDecel) : null;
      const slack = limit == null ? null : Math.max(0, stop - limit);
      const text = mode === "braking" ? "stopped " + stop.toFixed(0) + " m after braking from " + kmh(drill.brakeSpeed) + unit()
          + (slack >= 1 ? " · " + slack.toFixed(0) + " m of it below your hardest braking" : "")
          + " · " + score.toFixed(0) + " m from " + brakingRef()
        : mode === "slalom" ? seconds.toFixed(1) + "s · " + drill.changes + " direction changes"
        : mode === "corner" ? seconds.toFixed(1) + "s · min " + kmh(drill.minSpeed) + unit() + " · exit " + kmh(drill.exitSpeed) + unit()
        : mode === "launch" ? "0 to " + kmh(G.vTop() * .5) + unit() + " in " + score.toFixed(2) + "s"
        : mode === "start" ? (placed > 0 ? "gained " + placed + (placed === 1 ? " place" : " places") : placed < 0 ? "lost " + (-placed) + (placed === -1 ? " place" : " places") : "held position")
          + " — P" + drill.place0 + " to P" + drill.placeNow
        // Tow-seconds are reported, not scored: below vmax the tow buys nothing; metres closed is the effect.
        : mode === "slipstream" ? "closed " + Math.max(0, drill.closed).toFixed(0) + " m in " + drill.towS.toFixed(1) + "s of tow · nearest " + (Number.isFinite(drill.gapMin) ? drill.gapMin.toFixed(0) : "—") + " m"
        : mode === "overtake" ? "passed " + drill.rivalCode + " in " + seconds.toFixed(1) + "s · closed from " + drill.gap0.toFixed(0) + " m" + (drill.gifted ? " · he moved over" : "")
        // "he gave up the move": the AI's commitment also decays on its own cooldown.
        : mode === "defend" ? "held P" + drill.place0 + " for " + Math.min(HOLD_CAP, drill.pressT).toFixed(1) + "s under attack"
          + (drill.attacked ? "" : " — he never committed") + (drill.gaveUp ? " · he gave up the move" : "")
        : mode === "backmarkers" ? "cleared " + drill.cleared + " of " + TRAFFIC_N + " in " + seconds.toFixed(1) + "s"
        : mode === "lap" ? "lap " + G.fmtTime(score) : seconds.toFixed(1) + "s";
      lastDrill = { mode, seconds, clean: drill.clean, changes: drill.changes, reason: drill.reason, score, text,
        limit: limit == null ? null : +limit.toFixed(1), slack: slack == null ? null : +slack.toFixed(1) };
      boundedPush(attempts[mode] || (attempts[mode] = []), { time: G.raceT, clean: drill.clean, score, text, reason: drill.reason }, 10);
      let improved = false;
      if (drill.clean && mode !== "free") {
        // Mastery is separate from lap records and never awards career currency.
        const entries = masteryEntries(), key = masteryKey(mode, drill.sector);
        const found = entries.find(e => e.key === key);
        improved = !!(found && Number.isFinite(found.best) && score < found.best);
        const best = found && Number.isFinite(found.best) ? Math.min(found.best, score) : score;
        G.store.set("circuitMastery", { version: 1, entries: entries.filter(e => e.key !== key).concat({ key, best, completed: Math.min(9999, (found && Number.isFinite(found.completed) ? Math.max(0, Math.floor(found.completed)) : 0) + 1) }) });
      }
      event("practice", (drill.clean ? "Completed: " : "Retry suggested: ") + DRILLS[mode] + " · " + (drill.clean ? text : drill.reason + " · " + text));
      // The verdict goes on screen where the drive happened, not only in the pause menu.
      G.announce(drill.clean ? "PRACTICE DONE — " + text.toUpperCase() + (improved ? " · NEW BEST" : "")
        : "PRACTICE — TRY AGAIN: " + drill.reason.toUpperCase(), 3, "practice");
      paceRef = null; paceWin = [];
    }
    // Cooling is a measured comparison, never a time/mastery competition.
    function coolingSample(c) {
      const grip = G.tyres && G.tyres.gripMul && G.tyres.gripMul(c);
      return Number.isFinite(c.tyreGrain) && Number.isFinite(c.tyreBlister) && Number.isFinite(grip) && grip > 0
        ? { grain: c.tyreGrain, blister: c.tyreBlister, grip } : null;
    }
    function finishCooling(current, c) {
      const a = drill.cooling.start, b = coolingSample(c);
      if (!a || !b) failDrill("tyre measurement unavailable");
      const recovery = drill.clean ? { grainStart: a.grain, grainEnd: b.grain, gripStart: a.grip, gripEnd: b.grip,
        grainChangePP: 100 * (b.grain - a.grain), gripChangePct: 100 * (b.grip / a.grip - 1),
        blisterStart: a.blister, blisterEnd: b.blister } : null;
      const signed = n => (n >= 0 ? "+" : "") + n.toFixed(1);
      const text = recovery ? (recovery.grainChangePP < -.05 && recovery.gripChangePct > .05 && b.blister <= b.grain ? "Measured recovery · " : "No recovery measured · ")
        + "Grain " + signed(recovery.grainChangePP) + "pp; grip " + signed(recovery.gripChangePct) + "%"
        + (b.blister > b.grain && b.blister > 0 ? " · Blistering remains" : "") : "No valid recovery measurement";
      drill.done = true;
      lastDrill = { mode: "cooling", seconds: Math.max(0, G.raceT - (drill.lapStart ?? drill.time)), clean: drill.clean,
        changes: 0, reason: drill.reason, score: null, text, recovery };
      boundedPush(attempts.cooling || (attempts.cooling = []), { time: G.raceT, clean: drill.clean, score: null, text, reason: drill.reason }, 10);
      event("practice", "Cooling lap · " + (drill.clean ? text : drill.reason));
      G.announce(drill.clean ? text.toUpperCase() : "COOLING LAP INVALID — " + drill.reason.toUpperCase(), 4, "practice");
    }
    function observeCooling(c, current) {
      const m = drill.cooling, wet = G.trackWetness ? G.trackWetness() : 0;
      if (!G.practice || !G.tyres || !G.tyres.on()) failDrill("practice or tyre wear ended");
      if (c !== m.car || G.track !== m.track) failDrill("session changed");
      if (c.tyre !== m.tyre || (c.tyre && c.tyre.id) !== m.compound || (c.tyreStints || 0) !== m.stint || (previous && current.wear < previous.wear)) failDrill("tyre set changed");
      if (!Number.isFinite(wet) || Math.abs(wet - m.wet) > .05) failDrill("weather changed");
      if (!coolingSample(c)) failDrill("tyre measurement unavailable");
      // A reset's invalid partial lap may clear at the first line; only the
      // measured full lap must be uninterrupted, on track and under green.
      if (m.start && (current.contact || current.off || current.invalid || current.pit !== "track"
          || current.retired || c.finished || (G.cautionLevel && G.cautionLevel() > 0))) failDrill("lap interrupted");
      if (!drill.clean) { finishCooling(current, c); return; }
      if (current.lap > drill.lap) {
        if (current.lap !== drill.lap + 1) { failDrill("timing line skipped"); finishCooling(current, c); return; }
        drill.lap = current.lap;
        if (m.start) { finishCooling(current, c); return; }
        if (current.contact || current.off || current.invalid || current.pit !== "track" || current.retired || c.finished
            || (G.cautionLevel && G.cautionLevel() > 0)) return;
        m.start = coolingSample(c); drill.lapStart = G.raceT;
        G.announce("COOLING LAP MEASUREMENT STARTED", 2, "practice");
      } else if (current.lap < drill.lap) { failDrill("crossed the line backwards"); finishCooling(current, c); }
    }
    function observeDrill(c, current) {
      if (!drill || drill.done) return;
      if (drill.mode === "cooling") { observeCooling(c, current); return; }
      if (current.contact) failDrill("car contact");
      if (current.off) failDrill("left the track");
      if (current.retired) failDrill("car retired");
      const v = Math.abs(c.speed), brake = c.brakeDemand || 0, throttle = c.throttleDemand || 0, lat = c.lateralAccel || 0;
      const turning = Math.abs(lat) > TURN_ACCEL, moving = v > G.vTop() * .15, now = G.raceT;
      if (brake > FIRM_BRAKE && v > 1 && !drill.brakeSeen) { drill.brakeSeen = true; drill.brakeProg = current.prog; drill.brakeSpeed = v; }
      if (drill.brakeSeen && v > 1) {
        drill.slowing++; if (brake > FIRM_BRAKE) drill.held++;
        // The car's OWN hardest braking this attempt, measured rather than
        // modelled: tyres, weather, car mods and the surface are all already in
        // it, so the reference needs no constant and cannot drift from the sim.
        if (brake > FIRM_BRAKE) drill.peakDecel = Math.max(drill.peakDecel, -(c.axEstSm || 0));
      }
      if (drill.brakeSeen && brake > .05 && turning) drill.turnSeen = true;
      if (turning && moving) { const side = Math.sign(lat); if (drill.side && side !== drill.side) drill.changes++; drill.side = side; }
      if (turning) { drill.turnRun++; drill.straightRun = 0; } else { drill.straightRun++; drill.turnRun = 0; }
      if (drill.phase === 0 && drill.turnRun >= CORNER_IN) drill.phase = 1;
      if (drill.phase === 1) { drill.minSpeed = Math.min(drill.minSpeed, v); if (drill.straightRun >= CORNER_OUT) { drill.phase = 2; drill.exitSpeed = v; } }
      if (throttle > .5 && drill.launchT == null) drill.launchT = now;
      if (current.lap > drill.lap) {
        drill.lap = current.lap;
        if (drill.lapStart != null) drill.lapDone = true;
        else { drill.lapStart = now; if (drill.mode === "lap") { event("practice", "Lap timing started at the line"); G.announce("LAP TIMING STARTED", 1.5, "practice"); } }
      } else if (current.lap < drill.lap) { drill.lap = current.lap; failDrill("crossed the line backwards"); }
      if (drill.mode === "sector" || drill.mode === "groove") {
        if (current.sector !== drill.sector && current.prog - drill.startProg > 10) finishDrill(current, c);
      } else if (drill.mode === "corner") {
        if (drill.phase === 2 && moving) finishDrill(current, c);
        else if (v < 1) { failDrill(drill.phase ? "stopped in the corner" : "stopped before the corner"); finishDrill(current, c); }
      } else if (drill.mode === "lap") {
        if (drill.lapDone) finishDrill(current, c);
      } else if (drill.mode === "launch") {
        if (v >= G.vTop() * .5) finishDrill(current, c);
      } else if (drill.mode === "start") {
        // Tracked every sample, so the result is where you ARE when the run
        // ends, not a single late reading that a shuffle could flatter.
        drill.placeNow = placeOf(c) || drill.placeNow;
        // THE RUN ENDS AT THE FIRST CORNER, which is what a start IS: the drag
        // to the braking zone and the place you hold through it. Phase 2 is the
        // corner-drill's own "through it and out the other side" detector, so
        // the two agree on where a corner ends rather than inventing a second
        // rule. The distance floor keeps a twitch on the grid from ending it.
        if (drill.phase === 2 && moving && current.prog - drill.startProg0 > 40) finishDrill(current, c);
        // A start that never starts is not a result. The launch drill has the
        // same shape (it waits for speed); this one also has to survive the car
        // simply stopping — a stall, or a first-corner shunt that ends the run.
        else if (v < 1 && now - drill.time > 6) { failDrill("the car never got away"); finishDrill(current, c); }
      } else if (drill.mode === "braking") {
        if (v < 1) {
          if (!drill.brakeSeen) failDrill("stopped without firm braking");
          else if (drill.held < HELD_FRACTION * drill.slowing) failDrill("brake released before the stop");
          finishDrill(current, c);
        }
      } else if (drill.mode === "trail") {
        if (drill.turnSeen && brake < .05 && turning && moving) finishDrill(current, c);
        else if (v < 1) { failDrill("stopped before releasing the brake"); finishDrill(current, c); }
      } else if (drill.mode === "grip") {
        if (current.prog >= drill.gateProg) finishDrill(current, c);
        else if (v < 1) { failDrill("stopped before the gate"); finishDrill(current, c); }
      } else if (drill.mode === "apex") {
        if (current.prog >= drill.endProg) finishDrill(current, c);
        else if (v < 1) { failDrill("stopped before the gate"); finishDrill(current, c); }
      } else if (drill.mode === "taper") {
        if (current.prog >= drill.gateProg) finishDrill(current, c);
        else if (v < 1) { failDrill("stopped before the gate"); finishDrill(current, c); }
      } else if (drill.mode === "harvest") {
        if (v < 1) { if (!drill.brakeSeen) failDrill("stopped without firm braking"); finishDrill(current, c); }
        else if (current.prog >= drill.gateProg) { failDrill("ran 100 m past the marker"); finishDrill(current, c); }
      } else if (drill.mode === "torque") {
        if (v * PhysicsConsts.VMAX >= PhysicsConsts.TAPER_LO * G.vTop()) finishDrill(current, c);   // vStd reached the taper's start
        else if (v < 1) { failDrill("stopped before the taper"); finishDrill(current, c); }
      } else if (drill.mode === "thermal" || drill.mode === "charge") {
        if (current.prog >= drill.gateProg) finishDrill(current, c);
        else if (v < 1 && now - drill.time > 3) { failDrill("the car stopped"); finishDrill(current, c); }
      } else if (drill.mode === "slalom" && drill.changes >= 6) finishDrill(current, c);
      else if (drill.rival) observeRival(c, current, v, moving, now);
    }
    // THE RIVAL BRANCHES. Two rules bind all three: everything read here is a
    // car POSITION, a car SPEED or a stashed field another system already wrote
    // (towing, wake, letPassT, passOf) — never Tracks.curvature and never the
    // racing line, so no part of a drill's verdict can reach the player's
    // physics. And nothing here writes to a car: drills only read.
    function observeRival(c, current, v, moving, now) {
      const r = drill.rival, mode = drill.mode;
      // REAL elapsed seconds, not a per-tick constant. update() is driven at
      // roughly 10 Hz today, but an accumulator that assumed it would silently
      // score a tenth of the truth the day that cadence changed — and would be
      // wrong by the same factor in any test that ticks at its own rate.
      const step = Math.max(0, now - (drill.lastT != null ? drill.lastT : drill.time));
      drill.lastT = now;
      // BACKMARKERS is scored against a LIST of slower cars (see the target-list
      // precondition above and the cleared-count branch below), so the car that
      // happens to be stashed in drill.rival is not what it measures — and
      // failing the whole drill because that arbitrary car retired ended a run
      // the player was still completing. Every other rival mode does score
      // against exactly this car, so the guard stays for them.
      if (mode !== "backmarkers" && (r.retired || r.finished)) {
        failDrill("the rival dropped out"); finishDrill(current, c); return;
      }
      if (G.cautionInfo && G.cautionInfo().level > 0) { failDrill("a caution neutralised the fight"); finishDrill(current, c); return; }
      const gap = gapTo(r, c);
      if (gap == null) return;
      drill.gapNow = gap;
      drill.gapMin = Math.min(drill.gapMin, Math.abs(gap));
      // c.towing is the tow the player is ACTUALLY getting: js/game.js already
      // gates it on driver state (not braking, not steering) rather than on
      // curvature, so reading it here inherits that argument instead of asking
      // "am I on a straight?" — which would drag the arc toward the driver.
      drill.towS += step * (c.towing || 0);
      drill.wakeS += step * (c.wake || 0);
      if (mode === "slipstream") {
        drill.closed = drill.gap0 - Math.abs(gap);
        if (gap > 0 && Math.abs(gap) <= WAKE_DONE_M) { finishDrill(current, c); return; }
        if (gap < -SIDE_M) { finishDrill(current, c); return; }   // went by: not the goal, not a failure
        if (Math.abs(gap) > TOW_RANGE) { failDrill("dropped out of the wake"); finishDrill(current, c); return; }
        if (!moving) { failDrill("the car stopped"); finishDrill(current, c); return; }
        if (now - drill.time > 45) { failDrill("never closed the gap"); finishDrill(current, c); }
        return;
      }
      if (mode === "overtake") {
        // THE GIFT WATCH. letPassT is the AI's own concession timer; past its
        // delay it has decided to move over, and a pass handed to you is not a
        // pass. Parity makes this nearly unreachable, which is the point — this
        // catches the case where it happens anyway.
        const delay = 4.2 + (1.8 - 4.2) * (r.awareness != null ? r.awareness : 0.75);
        if ((r.letPassT || 0) > delay && !drill.conceded) { drill.conceded = true; failDrill("he let you through"); }
        if (drill.phase2 === 0 && Math.abs(gap) < SIDE_M) drill.phase2 = 1;
        // A lateral proxy, and a deliberately WEAK one. js/game.js concedes room
        // to a human at the aim point with no timer and no trace on the car, so
        // this cannot be detected exactly — only suspected. It annotates the
        // result instead of failing it, because a drill that refused every pass
        // the player really earned would be worse than one that occasionally
        // credits a gift.
        if (drill.phase2 === 1 && Math.abs((r.x || 0) - drill.rivalX0) > 0.6) drill.gifted = true;
        if (gap < -SIDE_M) { drill.clearT += step; if (drill.clearT >= CLEAR_S) { finishDrill(current, c); return; } }
        else drill.clearT = 0;
        if (gap > TOW_RANGE) { drill.escapeT += step; if (drill.escapeT > 3) { failDrill("lost touch with the car ahead"); finishDrill(current, c); return; } }
        else drill.escapeT = 0;
        if (now - drill.time > 60) { failDrill("never got the move done"); finishDrill(current, c); }
        return;
      }
      if (mode === "backmarkers") {
        // Count a car as cleared when it goes from ahead of us to behind us and
        // stays there. `passing` latches the one being worked on so a car
        // weaving either side of the boundary cannot be counted twice.
        // A SET, not a single latch: you are past one car while alongside the
        // next, which is what makes traffic traffic. A car counts once, when it
        // goes from clearly ahead to clearly behind — the SIDE_M band between
        // the two keeps a car weaving either side of the line from scoring
        // twice. `clearedIds` keeps a re-lapped opponent from banking mastery
        // three times for one car.
        for (const o of (G.cars || [])) {
          if (o === c || o.retired || o.finished) continue;
          const g = gapTo(o, c);
          if (g == null) continue;
          if (g > SIDE_M) {
            // a quicker car crossing the half-lap wrap flips ahead->behind without being passed
            if (isBackmarker(o, c) && !drill.clearedIds.has(o)) drill.passing.add(o);
          } else if (g < -SIDE_M && drill.passing.delete(o) && !drill.clearedIds.has(o)) {
            drill.clearedIds.add(o);
            drill.cleared++;
          }
        }
        if (drill.cleared >= TRAFFIC_N) { finishDrill(current, c); return; }
        if (now - drill.time > 90) { failDrill("ran out of time in traffic"); finishDrill(current, c); }
        return;
      }
      // DEFEND. passOf is the identity of the car an AI has committed to passing
      // and passFailOf the one it gave up on — the only per-pair identity in the
      // engine, and the difference between "I defended" and "nobody tried".
      if (r.passOf === c) drill.attacked = true;
      if (r.passFailOf === c) drill.gaveUp = true;
      if (gap > -ATTACK_M) drill.pressT += step;   // time with the rival out of range does not count as pressure survived
      drill.placeNow = placeOf(c) || drill.placeNow;
      if (drill.pressT >= HOLD_CAP) { finishDrill(current, c); return; }
      // Losing the place to a genuinely faster car is a RESULT, not a failure:
      // the seconds you survived still bank.
      if (drill.placeNow > drill.place0) { finishDrill(current, c); return; }
      if (Math.abs(gap) > TOW_RANGE) { drill.escapeT += step; if (drill.escapeT > 3) { finishDrill(current, c); return; } }
      else drill.escapeT = 0;
      // A defence against a car that never tried is not a result. Same shape as
      // the start drill's "the car never got away".
      if (!drill.attacked && drill.pressT > 10) { failDrill("he never attacked"); finishDrill(current, c); }
    }
    function update(c) {
      if (!c || !G.track || G.state !== "race") return;
      // `current` is one scratch row filled in place; `previous` and `tyreStart` outlive the call, so they are copies.
      const now = G.raceT, current = cur;
      current.time = now; current.prog = c.prog; current.lap = c.lap; current.sector = G.sectorIdx;
      current.energy = c.energy; current.wear = c.tyreWear || 0; current.stint = c.tyreStints || 0; current.tyre = c.tyre && c.tyre.id;
      current.penalty = c.penalty || 0; current.warnings = c.cutWarn || 0; current.invalid = !!c.incidentInvalidLap;
      current.pit = !c.pitState || c.pitState === "none" ? "track" : c.pitState; current.contact = (c.contactT || 0) > 0; current.off = !!c.offroad; current.retired = !!c.retired;
      if (previous && (now < previous.time || current.prog < previous.prog - 10)) { previous = null; sector = tyreStart = null; laps = []; energy = [[], [], []]; lapEnergy = lastLapEnergy = null; lapClean = false; failDrill("position jumped"); }
      if (!previous) {
        previous = Object.assign(prevRow, current); tyreStart = Object.assign(tyreRow, current); sector = { ...current, valid: false };
        // The first sample cannot measure a sector, but its inputs and contact
        // still belong to the attempt; discarding it could award dirty mastery.
        observeDrill(c, current); return;
      }
      const wet = G.trackWetness ? G.trackWetness() : 0;
      if (weather != null && Math.abs(wet - weather) > .05) { laps = []; energy = [[], [], []]; lapEnergy = lastLapEnergy = null; sector.valid = false; tyreStart = Object.assign(tyreRow, current); weather = wet; }
      if (weather == null) weather = wet;
      const dt = now - previous.time, ds = current.prog - previous.prog;
      if (dt <= 0) return;
      if (ds >= 0 && ds <= Math.max(20, Math.abs(c.speed) * dt * 2)) distance += ds;
      else { sector.valid = false; lapClean = false; lapEnergy = lastLapEnergy = null; tyreStart = Object.assign(tyreRow, current); failDrill("position jumped"); }
      if (current.penalty > previous.penalty) event("penalty", "+" + (current.penalty - previous.penalty) + "s time penalty");
      if (current.warnings > previous.warnings) event("limits", "Track-limits warning " + current.warnings);
      if (current.invalid && !previous.invalid) {
        const why = current.contact ? "car contact" : current.off ? "left the track" : current.warnings > previous.warnings ? "track limits"
          : current.penalty > previous.penalty ? "penalty" : "incident or practice reset";
        event("invalid", "Lap invalidated: " + why);
      }
      if (current.contact && !previous.contact) event("contact", "Car contact");
      if (current.off && !previous.off) event("surface", "Left the track");
      if (current.retired && !previous.retired) event("retirement", "Car retired");
      if (current.pit !== previous.pit) {
        event("pit", "Pit phase: " + current.pit);
        if (current.pit !== "track") { energy = [[], [], []]; lapEnergy = lastLapEnergy = null; sector.valid = false; }
      }
      if (current.tyre !== previous.tyre || current.stint !== previous.stint || current.wear < previous.wear) {
        tyreStart = Object.assign(tyreRow, current); laps = []; energy = [[], [], []]; lapEnergy = lastLapEnergy = null; sector = { ...current, valid: false }; event("tyres", "New stint: " + (current.tyre || "unknown compound"));
      }
      const underCaution = (G.cautionLevel ? G.cautionLevel() : 0) > 0;
      if (current.contact || current.off || current.invalid || current.pit !== "track" || underCaution) { sector.valid = false; lapClean = false; lapEnergy = lastLapEnergy = null; }
      if (current.sector !== previous.sector) {
        if (current.sector === (previous.sector + 1) % 3 && sector.valid && ds > 0 && now - sector.time > 1 && Number.isFinite(current.energy) && Number.isFinite(sector.energy)) {
          const used = sector.energy - current.energy;
          boundedPush(energy[previous.sector], { seconds: now - sector.time, used }, 6);
          if (!lapEnergy || lapEnergy.lap !== previous.lap) lapEnergy = { lap: previous.lap, sectors: [null, null, null] };
          lapEnergy.sectors[previous.sector] = used;
        } else lapEnergy = lastLapEnergy = null;
        sector = { ...current, valid: !current.invalid && !current.off && !current.contact && current.pit === "track" && !underCaution };
      }
      if (current.lap > previous.lap) {
        lastLapEnergy = current.lap === previous.lap + 1 && lapEnergy && lapEnergy.lap === previous.lap && lapEnergy.sectors.every(Number.isFinite)
          ? { lap: previous.lap, sectors: lapEnergy.sectors.slice(), netUsed: lapEnergy.sectors.reduce((a, b) => a + b, 0) } : null;
        lapEnergy = null;
        if (lapClean && c.lastLap > 0) boundedPush(laps, { seconds: c.lastLap, wear: current.wear, stint: current.stint }, 12);
        lapClean = !current.invalid && !current.off && current.pit === "track";
      }
      // The pace read runs whether or not a drill is armed — OVERTAKE needs a
      // second of history on the car ahead BEFORE it can judge whether the
      // fight is fair, and asking for it at arming time would be too late.
      samplePace(c);
      observeDrill(c, current);
      previous = Object.assign(prevRow, current);
    }
    function forecast() {
      const c = G.player, total = G.track && G.track.total;
      if (!c || !(total > 0)) return null;
      const observed = tyreStart ? (c.prog - tyreStart.prog) / total : 0;
      const wearOn = G.tyres && G.tyres.on();
      const wearRate = wearOn && observed >= .5 ? ((c.tyreWear || 0) - tyreStart.wear) / observed : null;
      const lapsLeft = Math.max(0, G.lapsTarget - (c.prog / total));
      const remaining = wearRate > 0 ? Math.max(0, (1 - (c.tyreWear || 0)) / wearRate) : null;
      const estimate = G.pits && G.pits.estimate(c);
      // Fit degradation from completed laps of this stint, never from a guessed compound offset.
      const same = laps.filter(l => l.stint === (c.tyreStints || 0)), first = same[0], last = same[same.length - 1];
      const degradation = wearOn && same.length >= 3 && last.wear - first.wear > .01
        ? Math.max(0, (last.seconds - first.seconds) / (last.wear - first.wear)) : null;
      const saving = degradation == null ? null : degradation * (c.tyreWear || 0);
      const sectorForecast = energy.map(a => a.length ? { samples: a.length, used: a.reduce((s,v)=>s+v.used,0)/a.length,
        spread: Math.max(...a.map(v=>v.used))-Math.min(...a.map(v=>v.used)) } : null);
      const lapUse = sectorForecast.every(Boolean) ? sectorForecast.reduce((s,v)=>s+v.used,0) : null;
      return { observedLaps: Math.max(0, observed), remainingLaps: remaining, lapsLeft,
        reachesFinish: remaining == null ? null : remaining >= lapsLeft,
        pitLossS: estimate ? estimate.lossS : null, freshTyreGainS: saving,
        paybackLaps: saving > .05 && estimate ? estimate.lossS / saving : null,
        sectors: sectorForecast, energyPerLap: lapUse,
        lastLapEnergy: lastLapEnergy ? { ...lastLapEnergy, sectors: lastLapEnergy.sectors.slice() } : null,
        energyLaps: lapUse > .001 ? Math.max(0, c.energy / lapUse) : null,
        confidence: same.length >= 5 && observed >= 2 ? "moderate" : "low" };
    }
    function network() {
      const n = G.netPlay && G.netPlay.status ? G.netPlay.status() : null;
      if (!n) return null;
      if (!n.active) return n.reason && n.reason !== "local" ? { text: "Disconnected — return to the lobby to reconnect", connected: false } : null;
      const timing = (n.remotes || []).map(r=>r.timing).filter(Boolean);
      const delay = timing.length ? Math.max(...timing.map(t=>t.delayMs || 0)) : null;
      const rtt = n.net && n.net.rtt;
      return { connected: !!(n.net && n.net.alive), rttMs: rtt, delayMs: delay,
        text: n.net && !n.net.alive ? "Connection lost — return to the lobby" : "Online" + (Number.isFinite(rtt) ? " · RTT " + Math.round(rtt) + "ms" : "") + (delay == null ? "" : " · buffer " + Math.round(delay) + "ms") };
    }
    // THE ROUND DEBRIEF. `journal()` is the full event stream — up to 128 rows,
    // useful to a tool and useless on a results sheet. This condenses it to the
    // few kinds a driver can act on, each with a count and the laps it happened
    // on, so the career's race-craft percentage is shown next to WHAT COST IT
    // rather than as a bare number. Ordered by how much craft the kind is worth
    // (js/career/career.js), not by when it happened: the biggest cause first.
    // `pit`, `tyres` and `invalid` are deliberately absent — a stop is strategy,
    // not craft, and an invalidated lap is already counted as whatever caused it.
    const DEBRIEF = [["limits", "Track-limits warnings"], ["penalty", "Time penalties"],
      ["contact", "Car contact"], ["surface", "Off the track"], ["retirement", "Retired"]];
    function debrief() {
      const out = [];
      for (const [kind, label] of DEBRIEF) {
        const rows = events.filter((e) => e.kind === kind);
        if (!rows.length) continue;
        // `c.lap` IS the lap number the driver saw: the HUD prints
        // `Math.min(player.lap || 1, lapsTarget)` (js/ui/hud.js), so the only
        // adjustment is the same floor of 1 for an event before the first
        // crossing. De-duplicated, because three warnings on one lap is still
        // one lap to go and look at.
        const laps = [...new Set(rows.map((e) => Math.max(1, e.lap | 0)))];
        out.push({ kind, label, count: rows.length, laps });
      }
      return out;
    }
    // THE INCIDENT/PENALTY TIMELINE. The journal's penalty, limits, invalid-lap, contact and retirement rows,
    // ordered by seq, persisted under apex26.incidentLog (last 5 sessions). Re-settling the same session
    // replaces its row, so showing the results twice never duplicates an entry.
    const LOG_KINDS = ["penalty", "limits", "invalid", "contact", "retirement"];
    function settle() {
      const rows = events.filter((e) => LOG_KINDS.includes(e.kind)).map((e) => ({ seq: e.seq, time: e.time, lap: e.lap, kind: e.kind, text: e.text }));
      if (!rows.length) return rows;
      if (!runId) runId = G.records.key() + "@" + Date.now() + "#" + (++runs);
      const raw = G.store.get("incidentLog", null);
      const kept = raw && Array.isArray(raw.sessions) ? raw.sessions.filter((x) => x && x.id !== runId) : [];
      G.store.set("incidentLog", { version: 1, sessions: kept.concat({ id: runId, entries: rows.slice(-40) }).slice(-5) });
      return rows;
    }
    function summary() { return { distance, drill: drill ? { mode: drill.mode, done: drill.done, clean: drill.clean, changes: drill.changes, reason: drill.reason, phase: drill.phase, apexProg: drill.apexProg, gateProg: drill.gateProg } : null, lastDrill: lastDrill ? { ...lastDrill, ...(lastDrill.recovery ? { recovery: { ...lastDrill.recovery } } : {}) } : null }; }
    return { update, _scratch: () => cur, reset, event, settle, startDrill, forecast, network, summary, mastery, debrief, journal: () => events.map(e=>({...e})),
      attempts: mode => (attempts[mode] || []).map(a => ({ ...a })), brakingRef };
  }
  return Object.freeze({ create, DRILLS, needsRivals, normalizeMasteryEntries });
})();
Object.freeze(RaceInsights);
