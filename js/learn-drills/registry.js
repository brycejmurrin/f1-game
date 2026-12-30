/* Apex 26 — DrillRegistry: the one host for LEARN's on-track scenario drills (#6920 U4.1, #6559 step 0).
   A drill is a frozen descriptor, define({id, lesson, setup, begin, guide}): `setup` names the session it races
   (flow, session, track id, weather, changeable, grid, duel, dirtyAir, wind; optional laps and field size), `begin(G, port)` places the cars once
   the grid is up (false = could not start), `guide(G)` builds its render-only lesson cues ({draw, hide, car, remove}).
   create(G, hooks) is game.js's host: launch(id) snapshots the player's settings, writes the drill's and starts the
   race; end(reason) puts every one back (the flow through G's setter, MenuQuitTail.keepFlow last, #6713).
   active() and guide() are read every frame: they return stable references and allocate nothing. `staging` stays a
   plain field on the active drill, so game.js holds the countdown until begin() runs.
   A scored drill also names `goal` (the RaceInsights practice goal whose finish ends one run), `sample(G, acc, port, summary)` (a
   read-only accumulator, run by tick() while the run is live; summary is the tick's RaceInsights summary), `score(G, last, acc)` and `medals` (DrillCard.medalOf
   tiers); `stage(G)` (optional) sets a drill-scoped knob `setup` does not name and returns its undo, run by end().
   tick() turns each finished run into a result, persists it (DrillCard.record, apex26.learnMedals.v1) and
   shows the card: RETRY is retry() (the drill's pinned start, never the player's saved point), BACK TO LESSON quits the race, and end() then reopens
   the lesson with {type:"apex-learn-result"} posted into it (#6559 step 2, #7039). `variants` ([{id, label, cta?,
   dirtyAir?}], the first is the default) are runs of one drill scored and saved apart: the card's NEXT button is
   rerun(next id), which applies the variant's dirtyAir and retries in place (#6559 step 5, A6). `medals` is a tier
   object or a pure (r, history) function, history this launch's earlier results (#6559 §1a). `classes` (optional) is
   forCar()'s row per car class: its own medals and tier lines (#14699). `vary(G, variant)`
   (optional) sets the drill-scoped knob a variant names (the Dive Test's pitch scale) at launch and on every rerun();
   stage()'s undo puts it back.
   `reps: {n, next?(G, port), pick?}` (optional, n ≥ 2) makes one run n goal events: each rep is scored on its own
   fresh accumulator, next() (default toStart(), the drill's pinned start) arms the following one, and only the
   picked rep ("best" by its `better`, default, or "median"; clean reps first) settles, so medal tiers stay
   single-event numbers. A bare `reps: <number>` is inert. state().rep is {i, n, best} while a set is live.
   A kind "sim" drill (vsc.js, on sim-drill.js) has no goal: it hands its own score to port.result(scored), and its
   own retry(G, port) replays its rounds where RETRY would rewind the coach (#6559 steps 16-17).
   THE ARC NEVER REACHES THE DRIVER: nothing in js/learn-drills/ reads curvature or the racing line
   (tests/unit/drill-registry.test.mjs). Not MasteryStore.DRILLS (practice goals): a separate namespace.
   `brief` (optional; briefError() below) is the pre-start briefing DrillCard.brief shows: a LEARN door launch arms it
   (armBrief), brief() holds the countdown at `staging` until START, a NEXT variant and the HOW TO chip reopen it frozen.
   LAZY_LEARN; ensureDefined() registers every descriptor module once the bundle (or a test VM) has loaded it. */
const DrillRegistry = (function () {
  "use strict";

  const SETUP = ["flow", "session", "track", "weather", "changeable", "grid", "duel", "dirtyAir", "wind"];
  const SETUP_OPT = ["laps", "field"];   // optional race length and number of cars, including the player
  const defs = new Map();
  let lastFailure = "";   // the last refused or failed LEARN drill start, the host's reason (#12914)

  /** Why a descriptor's `brief` is malformed, "" when it is absent or fits the card (DrillCard.brief; no scroll at
   *  852x393). Text limits are characters. variants: keyed by the descriptor's own variant ids. */
  function briefError(b, desc) {
    if (b === undefined) return "";
    const txt = (v, max) => typeof v === "string" && v.trim().length > 0 && v.length <= max;
    if (!b || typeof b !== "object") return "not an object";
    if (!txt(b.title, 60)) return "title";
    if (!txt(b.goal, 200)) return "goal";
    if (!Array.isArray(b.steps) || b.steps.length < 1 || b.steps.length > 5 || !b.steps.every(x => txt(x, 110))) return "steps";
    if (!txt(b.scoring, 200)) return "scoring";
    if (!b.tiers || !["bronze", "silver", "gold"].every(m => txt(b.tiers[m], 110))) return "tiers";
    if (b.controls !== undefined && !(b.controls && txt(b.controls.touch, 120) && txt(b.controls.keys, 120))) return "controls";
    if (b.variants !== undefined) {
      const ids = (desc.variants || []).map(v => v.id);
      if (!b.variants || typeof b.variants !== "object" || Object.keys(b.variants).some(k => !ids.includes(k) || !txt(b.variants[k], 140))) return "variants";
    }
    return "";
  }

  /** The drill as the picked car runs it: `classes` ({F3: {medals, tiers}}) swaps the medal cutoffs and the brief's
   *  tier lines where F1's are out of that class's reach (#14699). F1, and a class with no row, keep the drill's own.
   *  carClass keys that class's own saved best: its scores do not compare with F1's. */
  function forCar(G, d) {
    const carClass = G.player?.tyreBaseMods?.drive?.id, c = d.classes?.[carClass];
    return c ? { ...d, carClass, medals: c.medals, brief: { ...d.brief, tiers: c.tiers } } : d;
  }

  function define(desc) {
    if (!desc || typeof desc.id !== "string" || !desc.id || typeof desc.begin !== "function" || !desc.setup ||
        SETUP.some(k => !(k in desc.setup)) ||
        Object.keys(desc.setup).some(k => !SETUP.includes(k) && !SETUP_OPT.includes(k)) ||
        ("laps" in desc.setup && !(Number.isInteger(desc.setup.laps) && desc.setup.laps >= 1)) ||
        ("field" in desc.setup && !(Number.isInteger(desc.setup.field) && desc.setup.field >= 2 && desc.setup.field <= 22)))
      throw new Error("DrillRegistry.define: bad descriptor " + (desc && desc.id));
    const bad = briefError(desc.brief, desc);
    if (bad) throw new Error("DrillRegistry.define: bad brief (" + bad + ") " + desc.id);
    for (const [k, c] of Object.entries(desc.classes || {}))
      if (!c.medals || briefError({ ...desc.brief, tiers: c.tiers }, desc)) throw new Error("DrillRegistry.define: bad class " + k + " " + desc.id);
    if (defs.has(desc.id)) return defs.get(desc.id);   // idempotent: the lazy definer runs on every LEARN open
    const d = Object.freeze({ ...desc, setup: Object.freeze({ ...desc.setup }), ...(desc.brief ? { brief: Object.freeze({ ...desc.brief }) } : {}) });
    defs.set(d.id, d);
    return d;
  }
  let cardUp = () => false;   // create() sets it: the live host's medal card is on screen (js/race/retired-card.js reads it without making a host)
  let briefArmed = false;
  /** The LEARN door's launch only (learn-door.js): armBrief(true) around it, so launch() wants the briefing. __apex
   *  drill launches and VM specs leave it off and start at once. */
  const armBrief = on => { briefArmed = !!on; return briefArmed; };
  let foreign = false;
  /** @type {null | (() => boolean)} */
  let foreignLive = null;
  /** The Thumb drill host: hold(true, live) while it is live so registry launch() refuses (one foreign host). live():
   *  the host still runs; a hold it outlived (its stop() never ran) refused every LEARN drill until a reload (#9174). */
  const hold = (on, live) => { foreign = !!on; foreignLive = foreign && typeof live === "function" ? live : null; };
  function thumbHostBusy() {
    if (foreign && foreignLive && !foreignLive()) { Log.warn("ui", "DrillRegistry: releasing a stale Thumb hold"); hold(false); }
    return foreign;
  }
  /** The registry drill host from game.js (create/launch): a live descriptor drill blocks the Thumb host. */
  function registryHostBusy(G) {
    const host = G.drills?.();
    return !!(host && host.active());
  }
  /** #9174: LAZY_LEARN is injected with no edges, so its files evaluate in ARRIVAL order. A descriptor module that
   *  evaluated before this file found no registry and its eval-time define() returned null: on a phone's network
   *  that was most of them, and TRY IN THE CAR did nothing. Each is defined here when its id is still missing. */
  const LATE = {   // a bare name of a file not evaluated yet throws a ReferenceError: ensureDefined skips only that (no typeof ladder)
    aero: () => ({ define: () => define(AeroDrill.descriptor()) }), lines: () => LinesDrill, "tyre-heat": () => TyreHeatDrill, taper: () => TaperDrill, grip: () => GripDrill, torque: () => TorqueDrill,
    wake: () => WakeDrill, telemetry: () => TelemetryDrill, harvest: () => HarvestDrill, charge: () => ChargeDrill, rain: () => RainDrill,
    dive: () => DiveDrill, vsc: () => VscDrill, stint: () => StintDrill,
    "pit-duel": () => UndercutDrill,   // a const (no globalThis property, #11401 D2); its define() registers all three pit duels
  };
  /** Idempotent. Aero (its descriptor()) and Undercut make no eval-time call; the rest call define() at eval, and again here if that ran too early. */
  function ensureDefined() {
    for (const id in LATE) {
      if (defs.has(id)) continue;
      try { LATE[id]().define(); } catch (e) {   // #11401 D1: only "not evaluated yet" is silent; a bad descriptor is logged
        if (!(e instanceof ReferenceError)) Log.warn("ui", "DrillRegistry: drill " + id + " define() threw: " + (e && e.message || e));
      }
    }
  }
  const get = id => defs.get(id) || null;
  const ids = () => [...defs.keys()];
  const forLesson = lesson => [...defs.values()].filter(d => d.lesson === lesson);
  /** The named variant, else the drill's first; a drill with none runs as "classic". */
  const variantOf = (d, id) => (d.variants || []).find(v => v.id === id) || (d.variants || [])[0] || { id: "classic" };

  /** The drills' read of the player's car: the __apex.physState() fields a drill uses (js/agent/apex.js), with its
   *  rounding, built from G alone so a scored drill runs on a build without the agent surface (#7342). axFrac is
   *  AgentView.slipBudget's (player-forces' stored share, the axEstSm estimate before the first tick). Pinned equal to
   *  __apex.physState() by tests/unit/drill-grip-vm.test.mjs. Read-only; no curvature, no racing line. */
  function physOf(G) {
    const p = G.player;
    if (!p || p.px == null) return null;
    if (!G.track) return { error: "no track" };
    const axFrac = p.axFrac ?? Math.min(1, Math.abs(p.axEstSm ?? 0) / (G.LONG_GRIP * G.gripMult()));
    return {
      prog: p.prog, speed: p.speed, yawRate: p.yawRateCur || 0,
      slipDeg: Math.atan2(p.vLat || 0, Math.max(1, p.speed)) * 180 / Math.PI, wrongWay: !!p.wrongWay,
      axEstSm: +(p.axEstSm ?? 0).toFixed(2), axFrac: +axFrac.toFixed(3),
      frontUtil: p.frontUtil || 0, rearUtil: p.rearUtil || 0, wheelLock: p.wheelLock || 0, brakeStab: p.brakeStab ?? 1, brakeDemand: p.brakeDemand || 0,
    };
  }

  /** hooks: { retry() (the coach's RETRY LAP), setDirtyAir(level) (raceDirtyAir is a game.js let), insights() (the
   *  coach's RaceInsights), reopenLesson?(lesson, result, notice) (default LearnDoor.reopen; notice: why a start failed) }. The host builds the DrillPort
   *  (types/game-ctx.d.ts) a drill's begin() and guide() get: G's own members plus the host's retry, never all of G. */
  function create(G, hooks) {
    const { setDirtyAir } = hooks;
    const port = Object.freeze({
      startRace: () => G.startRace(),
      goRolling: () => G.goRolling(),
      retry: () => retry(),
      rerun: (variant) => rerun(variant),   // a variant chip: that variant's run from the checkpoint
      physState: () => physOf(G),   // the player's car, read here: __apex is LAZY_AGENT, absent on a player's Pages build (#7342)
      variant: () => (current ? current.variant : null),   // the variant being run and scored (rerun() moves it, the card's NEXT included)
      announce: (msg, dur, kind) => G.announce(msg, dur, kind),
      store: G.store,
      result: (scored, action) => settle(scored, action),   // a sim drill hands in its own score and optional card action
    });
    let current = null;
    cardUp = () => !!(current && current.result);
    const card = () => (typeof DrillCard !== "undefined" ? DrillCard : null);   // DrillCard is LAZY_LEARN
    const hideCard = () => card()?.hide(), briefUi = () => card()?.brief || null;
    let briefMode = null;   // the briefing on screen: "start" | "next" | "howto" | null (state())
    let briefFroze = false;   // this host froze the race for a "next"/"howto" card (a sim drill's own freeze is left alone)
    const thaw = () => { briefMode = null; if (briefFroze) { briefFroze = false; G.agentCtl?.freeze(false); } };
    /** The briefing over a running drill (a NEXT variant, the HOW TO chip): the race frozen while it is up. RESUME
     *  thaws; BACK TO LESSON thaws and quits. False with no brief (or no card module). */
    function briefOver(mode) {
      const a = current, ui = briefUi();
      if (!a || !a.d.brief || !ui) return false;
      if (!briefFroze && !G.frozen && G.agentCtl) { G.agentCtl.freeze(true); briefFroze = true; }
      briefMode = mode;
      ui.show(forCar(G, a.d), a.variant, { mode, paused: () => !!G.paused,
        start: () => { if (current === a) thaw(); },
        back: () => { if (current === a) { thaw(); G.quitToMenu(); } } });
      return true;
    }
    let lastResult = null;
    let failure = "";   // why the last launch() returned false, for the title's announce (#9174)
    const refuse = (why) => { failure = lastFailure = why; return false; };   // #12914: LEARN reads the reason (lastFailure)

    // Preserve the original teammate and player for the default two-car drills.
    function field(cars, player) {
      const count = current?.d.setup.field || 2;
      const rival = cars.find(c => c !== player && c.team === player?.team) || cars.find(c => c !== player);
      const others = count > 2 ? cars.filter(c => c !== player && c !== rival).slice(0, count - 2) : [];
      return [rival, ...others, player].filter(Boolean);
    }

    // Share the condition setters between launch and rollback, keeping each independently restorable.
    function setWeather(weather) { G.raceWeather = weather; }
    function setTimeOfDay(time) { G.raceTimeOfDay = time; }

    // Use the production race, wind, aero and checkpoint code. These settings
    // belong to the drill and are restored when its race ends or cannot start.
    /** opts.reopen(lesson, result, notice) (optional) replaces the LEARN lesson reopen at end(): BEAT THE STEWARD returns
     *  to the daily picker instead (js/race/steward-daily.js, #14056). */
    function launch(id, variant, opts) {
      const d = defs.get(id);
      failure = !d ? "NO DRILL " + id : G.netPlay.active() ? "A MULTIPLAYER SESSION IS OPEN" : G.state !== "menu" ? "THE GAME IS NOT AT THE TITLE"
        : current || thumbHostBusy() ? "ANOTHER DRILL IS STILL RUNNING" : "";
      lastFailure = "";
      if (failure) return refuse(failure);
      const s = d.setup;
      const track = Tracks.LIST.findIndex(def => def.id === s.track);
      if (track < 0) return refuse("NO TRACK " + s.track);
      const previous = {
        flow: G.flow, session: G.session, track: G.trackIdx, weather: G.raceWeather, timeOfDay: G.raceTimeOfDay,
        changeable: G.raceChangeable, grid: G.raceGrid,
        duel: G.duel, dirtyAir: G.raceDirtyAir, wind: Wind.level(), goal: G.coach.practiceGoal(),
      };
      // The quit tail runs after restore(): it gets the player's flow (#6713).
      const quitFlow = { flow: G.flow, session: G.session };
      let guide = null;
      try { guide = d.guide ? d.guide(G, port) : null; }
      catch (e) {   // #10220 L2: nothing is staged yet, so there is nothing to roll back
        Log.warn("ui", "drill " + id + " guide threw: " + (e && e.stack || e));
        return refuse("ERROR: " + String(e && e.message || e).slice(0, 80));
      }
      /** @type {null | (() => void)} */
      let undo = null;   // stage(G)'s own undo: a drill-scoped knob outside `setup` (the Thermal Lab's tyre wear)
      lastResult = null;
      current = {
        id,
        d,
        guide,
        reopen: opts?.reopen || null,   // end()'s return, null = the lesson
        staging: false,
        start: null,     // the coach's pin on begin()'s checkpoint {own}: own false = the live run started elsewhere
        run: null,       // {acc, prog}: the live run's accumulator, made on its first tick
        reps: null,      // a multi-rep set in progress {list: scored reps, events: goal finishes}, null between sets
        result: null,    // the last finished run's result, while its card is up ({voided: true} under the NOT SCORED card)
        attempt: 0,
        failed: false,
        variant: variantOf(d, variant).id,
        history: [],     // this launch's finished results, oldest first (a medal function's second argument)
        tickWarned: false,   // tick() warns once per launch/RETRY: a persistent throw reruns every frame (#12614)
        wantsBrief: briefArmed && !!d.brief,   // a LEARN door launch: the briefing before the first countdown
        briefDone: false,
        /** @type {null | Promise<boolean>} */
        briefP: null,
        /** @type {null | ((go: boolean) => void)} */
        briefRes: null,
        /** game.js awaits this at `staging`, before begin(): true at once when no briefing is due (or it was read: a
         *  pause RESTART), else ONE shared promise, START → true, BACK → false (game.js then quits). */
        brief() {
          const ui = briefUi();
          if (!this.wantsBrief || this.briefDone || !ui) return Promise.resolve(true);
          if (this.briefP) return this.briefP;
          const a = this;
          const done = go => { const r = a.briefRes; a.briefRes = null; a.briefP = null; briefMode = null; if (go) a.briefDone = true; if (r) r(go); };
          this.briefP = new Promise(res => { a.briefRes = res; });
          briefMode = "start";
          ui.show(forCar(G, d), this.variant, { mode: "start", paused: () => !!G.paused, start: () => done(true), back: () => done(false) });
          return this.briefP;
        },
        begin() {
          this.staging = false;
          this.tickWarned = false;
          if (guide) guide.hide();
          const ok = d.begin(G, port);
          if (!ok) this.failed = true;   // game.js quits; end() then reopens nothing
          else this.start = G.coach.mark?.({ drill: true }) || null;
          if (ok && this.wantsBrief) briefUi()?.chip(() => { if (!briefMode) briefOver("howto"); });   // HOW TO: the briefing again, mid-run
          return ok;
        },
        restore() {
          // Each write on its own (#11663 H2, SimDrill.teardown's shape): a throw in GameModes.restore must not leave
          // any of the player's settings at the drill's values. The first throw is rethrown below.
          let err = null;
          const steps = [
            () => { if (guide) guide.remove(); },
            () => GameModes.restore(G, previous),   // through the setter: re-engages Career and SeasonCal for the player's own flow
            () => { G.trackIdx = previous.track; },
            () => setWeather(previous.weather),
            () => setTimeOfDay(previous.timeOfDay),
            () => { G.raceChangeable = previous.changeable; },
            () => { G.raceGrid = previous.grid; },
            () => { G.duel = previous.duel; },
            () => setDirtyAir(previous.dirtyAir),
            () => Wind.setLevel(previous.wind),
            () => G.coach.setPracticeGoal(previous.goal),
          ];
          try {
            for (const f of steps) {
              try { f(); } catch (e) { Log.warn("ui", "drill restore: " + (e && e.message || e)); if (!err) err = e; }
            }
            if (err) throw err;
          } finally {   // #10640 L1: the stage undo releases the freeze, the hold and the card; a throw above must not skip it
            try { if (undo) undo(); }
            finally { if (typeof MenuQuitTail !== "undefined") MenuQuitTail.keepFlow(quitFlow.flow, quitFlow.session); }
          }
        },
      };
      let racing = false;
      try {   // #9478: a throw from here on left `current` set, and the guard above refused every later drill
        UiExperience.leavePracticePick();
        GameModes.restore(G, s);   // the drill's own {flow, session}
        G.trackIdx = track;
        setWeather(s.weather);
        setTimeOfDay("day");   // LEARN and Beat the Steward share the same lighting, even after Evening Run.
        G.raceChangeable = s.changeable;
        G.raceGrid = s.grid;
        G.duel = s.duel;
        setDirtyAir(variantOf(d, variant).dirtyAir || s.dirtyAir);
        Wind.setLevel(s.wind);
        if (typeof d.stage === "function") undo = d.stage(G) || null;   // a stage() that throws part-way undoes itself
        if (typeof d.vary === "function") d.vary(G, current.variant);
        racing = true;
        port.startRace();
      } catch (e) {
        const a = current;
        current = null;   // first: quitToMenu's end("quit") then reopens nothing (the LEARN door does)
        refuse("ERROR: " + String(e && e.message || e).slice(0, 80));
        Log.warn("ui", "drill " + id + " launch threw: " + (e && e.stack || e));
        // #11026 G416: end()'s order, restore() first and on its own, so a throwing quit never skips it
        try { a.restore(); } catch (r) { Log.warn("ui", "drill " + id + " rollback threw: " + (r && r.message || r)); }
        try { if (racing) G.quitToMenu(); }   // startRace's sync head already showed the loading screen and set practice
        catch (r) { Log.warn("ui", "drill " + id + " rollback quit threw: " + (r && r.message || r)); }
        return false;
      }
      return true;
    }

    /** The drill's race ended or could not start (game.js quitToMenu): restore first, forget it, then reopen its
     *  lesson with the last result (#6555 A2). A start whose begin() could not place the cars reopens it with a
     *  notice saying so (#12914): it reopened nothing, and on the title the HUD's announce is hidden, so the player
     *  saw nothing happen. A quit before begin() (backing out of the loading screen) is the player's: no notice. */
    function end(reason) {
      if (!current) return false;
      const a = current, { d, failed } = a, result = lastResult;
      hideCard();
      const ui = briefUi();
      if (ui) { ui.hide(); ui.chip(null); }
      thaw();
      try { a.restore(); }
      finally {   // #10220 L1: a throwing restore left `current` set, and launch() refused every later drill
        current = null;
        lastResult = null;
        const r = a.briefRes;   // a start still waiting on its briefing: game.js's await sees false (and a stale entry)
        a.briefRes = a.briefP = null;
        if (r) r(false);
      }
      if (reason !== "stale") {   // "stale": the LEARN door clears a leftover, then launches (#9174)
        const notice = failed || reason === "place-failed" ? "COULD NOT START THE DRILL — ITS CARS COULD NOT BE PLACED" : "";
        if (notice) lastFailure = notice;
        const reopen = a.reopen || hooks.reopenLesson || ((lesson, r, n) => typeof LearnDoor !== "undefined" && LearnDoor.reopen(lesson, r, n));
        reopen(d.lesson, result ? { id: d.id, result } : null, notice);
      }
      return true;
    }

    /** Pause RESTART (game.js): the drill races again from its countdown. A sim drill's abort(G) drops its live run
     *  (queued branches, card, freeze), which begin() would otherwise only orphan (#11026 G407). */
    function restart() {
      const a = current;
      if (!a) return false;
      hideCard();
      const ui = briefUi();   // a pending START card stays: the restarted entry awaits the same brief() promise
      if (ui && briefMode && briefMode !== "start") { ui.hide(); briefMode = null; }
      briefFroze = false;   // pm-restart holds `frozen` itself until the new start commits: never thaw under it
      a.result = null;
      a.run = null;
      a.reps = null;
      try { a.d.abort?.(G); } catch (e) { Log.warn("ui", "drill " + a.d.id + " abort threw: " + (e && e.message || e)); }   // #12614: RESTART still runs
      return true;
    }

    /** Back to begin()'s checkpoint, never to a point the player saved since (#14488 R2). */
    const toStart = () => (current && current.start ? G.coach.retry({ drill: true }) : hooks.retry());

    /** RETRY (the card, the guide's chip): back to the begin() checkpoint, a fresh run.
     *  A drill with vary() reapplies it first, so the Dive Test's higher run asks for a new prediction. */
    function retry() {
      if (!current) return false;
      hideCard();
      current.result = null;
      current.run = null;
      current.reps = null;   // RETRY starts a fresh set of reps
      current.tickWarned = false;
      if (typeof current.d.vary === "function") current.d.vary(G, current.variant);   // the one call per rerun() too (#11792)
      if (typeof current.d.retry === "function") return !!current.d.retry(G, port);   // a sim drill replays its own rounds
      return !!toStart();
    }

    /** NEXT VARIANT (the card): the variant's dirty-air level, then a fresh run from the begin() checkpoint. */
    function rerun(variant) {
      if (!current || !current.d.variants) return false;
      const v = variantOf(current.d, variant);
      if (v.id !== variant) return false;
      current.variant = v.id;
      setDirtyAir(v.dirtyAir || current.d.setup.dirtyAir);
      return retry();   // retry() applies vary(G, variant) once (#11792)
    }

    /** One finished run: score, medal, save, card. */
    function finish(last) {
      const a = current;
      return settle(a.d.score(G, last, a.run.acc, a.variant, a.history.slice()));   // history: a drill that compares runs (the Dive Test)
    }
    /** A scored run (finish()'s, or a sim drill's port.result) → medal, save, card. */
    function settle(scored, action) {
      const a = current;
      if (!a || !scored) return null;
      const d = forCar(G, a.d);
      const r = { id: d.id, variant: a.variant, title: d.title || d.id, attempt: ++a.attempt, ...scored };
      r.medal = typeof d.medals === "function" ? d.medals(r, a.history.slice()) : DrillCard.medalOf(r, d.medals);
      a.history.push(r);
      const saved = DrillCard.record(G.store, d.id + "|" + r.variant + (d.carClass ? "@" + d.carClass : ""), r);
      r.best = saved.row ? saved.row.best : undefined;
      r.improved = saved.improved;
      a.result = lastResult = r;
      a.run = null;
      Log.info("ui", "drill " + d.id + " " + Number(r.value).toFixed(1) + " " + r.unit + " " + (r.medal || "no medal"));
      const vs = d.variants || [], k = vs.findIndex(v => v.id === a.variant), nv = vs.length > 1 ? vs[(k + 1) % vs.length] : null;
      // The click took the card down: `result` goes with it, or the race would be held for a card nobody sees (#14490).
      const next = action
        ? { label: action.label, run: () => { if (current === a && a.result === r) { a.result = null; action.run(); } } }
        : nv ? { label: nv.cta || "TRY " + nv.label.toUpperCase(), run: () => { if (rerun(nv.id) && a.wantsBrief) briefOver("next"); } } : null;
      DrillCard.show(r, { retry, back: () => G.quitToMenu(), next, paused: () => !!G.paused });
      return r;
    }

    /** A finished run that did not start at the drill's start (a REWIND, a saved point): no score, no medal, no save,
     *  and lastResult stays the last scored run's. The card holds the race as a medal card does (#14513). */
    function voidRun(a) {
      a.run = null;
      a.result = { voided: true };
      DrillCard.show({ title: a.d.title || a.d.id, voided: true,
        verdict: "This run did not go all the way from the drill's start. RETRY for a full run." },
      { retry, back: () => G.quitToMenu(), paused: () => !!G.paused });
    }

    /** Called where the coach updates (game.js). Samples the live run read-only; a finished run becomes a result.
     *  A run is the goal's RaceInsights drill, finished once after this host saw it live: RETRY, the RECOVER key and
     *  REWIND restart it, and a backward jump in progress starts a new accumulator. Only a run from begin()'s checkpoint
     *  is scored: one from a REWIND or a saved starting point ends on the NOT SCORED card, and a rep of a set is driven again (#14488). */
    function tick() {
      try { return drillTickBody(); } catch (e) {
        if (!current || !current.tickWarned) Log.warn("ui", "drill tick failed: " + (e && e.message || e));
        if (current) { current.run = null; current.tickWarned = true; }   // drop the run: the next tick starts a fresh accumulator
        return null;
      }
    }
    function drillTickBody() {
      const a = current;
      if (!a || !a.d.goal || G.state !== "race" || !hooks.insights) return null;
      const insights = hooks.insights(), p = G.player;
      const s = insights && insights.summary();
      if (!p || !s || !s.drill || s.drill.mode !== a.d.goal) return null;
      if (!s.drill.done) {
        if (!a.run || p.prog < a.run.prog - 10) {
          if (a.result) hideCard();   // a new run took the card's place
          a.result = null;
          a.run = { acc: {}, prog: p.prog };
        }
        a.run.prog = p.prog;
        if (a.d.sample) a.d.sample(G, a.run.acc, port, s);   // s: this tick's summary, reused (#12619)
        return null;
      }
      if (!a.run || !s.lastDrill) return null;
      const set = repsOf(a.d), partial = !!a.start && a.start.own === false;
      if (partial && !set) { voidRun(a); return null; }
      if (!set) return finish(s.lastDrill);
      // One rep of a multi-rep run: score it on its own accumulator, bank it, re-arm until n are banked.
      // history: settled results only, never this set's earlier reps.
      const rep = partial ? null : a.d.score(G, s.lastDrill, a.run.acc, a.variant, a.history.slice());
      const set1 = { list: (a.reps ? a.reps.list : []).concat(rep ? [rep] : []), events: (a.reps ? a.reps.events : 0) + (partial ? 0 : 1) };
      a.run = null;   // the next live tick starts a fresh accumulator; the done summary is never counted twice
      a.reps = set1;   // banked before next(): a throwing next() keeps it
      if (set1.events < set.n) {
        let armed = false;
        try { armed = set.next ? set.next(G, port) : toStart(); }
        catch (e) { Log.warn("ui", "drill " + a.d.id + " reps.next threw: " + (e && e.message || e)); }
        if (current !== a) return null;   // next() ended or replaced the drill
        a.reps = set1;   // a next() through port.retry() cleared the set
        if (armed !== false) { port.announce((partial ? "NOT SCORED — " : "") + "REP " + (set1.events + 1) + "/" + set.n, 1.5, "practice"); return null; }
      }
      a.reps = null;   // n goal events, or next() could not re-arm: the banked reps settle
      return set1.list.length ? settle(pickRep(set1.list, set.pick)) : null;
    }

    return {
      launch,
      field,
      begin: () => (current ? current.begin() : false),
      end,
      restart,
      tick,
      retry,
      rerun,
      lastResult: () => lastResult,
      failure: () => failure,
      active: () => current,
      laps: () => (current ? current.d.setup.laps || 1 : 0),   // the live drill's race length (pit duel 11), 0 with none (#11401 D3)
      guide: () => (current ? current.guide : null),
      state: () => (current ? { id: current.id, variant: current.variant, staging: current.staging, attempt: current.attempt, live: !!current.run, brief: briefMode,
        ...(current.result?.voided ? { voided: true } : {}), result: current.result && !current.result.voided ? { value: current.result.value, medal: current.result.medal } : null, ...repState(current) } : null),
    };
  }

  /** A descriptor's active rep set ({n ≥ 2, next?, pick}), else null: a bare number or n < 2 is inert. */
  function repsOf(d) {
    const r = d.reps;
    if (!r || typeof r !== "object" || !Number.isInteger(r.n) || r.n < 2) return null;
    return { n: r.n, next: typeof r.next === "function" ? r.next : null, pick: r.pick === "median" ? "median" : "best" };
  }
  /** Scored reps, best first by `better` (one drill: one direction), clean ones ahead of failed ones. "median" on an
   *  even pool takes the better of the two middle reps. Pure. */
  function rankReps(reps) {
    const hi = (reps[0] && reps[0].better) !== "low";
    return reps.slice().sort((x, y) => (!!y.clean - !!x.clean) || (hi ? y.value - x.value : x.value - y.value));
  }
  /** A finished set → the result it settles as: "best" the top rep, "median" the middle clean rep (the middle of all
   *  when none is clean), with the set's tally appended to its card rows. Pure. */
  function pickRep(reps, how) {
    const ranked = rankReps(reps), clean = ranked.filter(r => r.clean), pool = clean.length ? clean : ranked;
    const pick = how === "median" ? pool[Math.floor((pool.length - 1) / 2)] : ranked[0];
    const mean = reps.reduce((t, r) => t + (+r.value || 0), 0) / reps.length;   // every rep, failed ones too
    return { ...pick, reps: reps.length, metrics: (pick.metrics || []).concat([
      ["Clean reps", clean.length + " of " + reps.length, ""], ["Rep average", mean.toFixed(1), pick.unit || ""]]) };
  }
  /** state()'s rep progress while a multi-rep drill is active: {rep: {i (1-based, the rep being run), n, best}}. */
  function repState(a) {
    const set = repsOf(a.d);
    if (!set) return {};
    const done = a.reps ? a.reps.list : [], top = done.length ? rankReps(done)[0] : null;
    return { rep: { i: Math.min((a.reps ? a.reps.events : 0) + 1, set.n), n: set.n, best: top ? top.value : null } };
  }

  return { define, briefError, forCar, armBrief, get, ids, forLesson, create, physOf, hold, thumbHostBusy, registryHostBusy, ensureDefined, lastFailure: () => lastFailure, cardUp: () => cardUp() };
})();
Object.freeze(DrillRegistry);
