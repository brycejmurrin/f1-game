/* Comparable time-trial classes and lap configuration continuity. */
"use strict";
var SessionRecords = (function () {
  const PHYS = SessionPhys.PHYS;
  // #9564: the best TT medal per circuit × record class (the Ghost.contextKey class `key` below), apex26.ttMedals.v1 =
  // {"<circuit>": {"<class key>": "gold"}}. Kept apart from the ghost, so clearing or replacing a ghost keeps the medal;
  // never downgraded. Readers: CircuitDetailsPanel (title screen), ProgressBackup (SAVE FILE).
  const MEDALS_KEY = "ttMedals.v1", MEDAL_CLASSES_MAX = 48;
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const isObj = (v) => M4.isObj(v);   // read at call time: SessionRecords evaluates before some loaders seed M4
  const medalRank = (m) => (typeof m === "string" && own(Quali.MEDAL_RANK, m) ? Quali.MEDAL_RANK[m] : 0);
  // #14984: a newer build's tier is kept.
  const keepRank = (m) => (typeof m === "string" && m && !own(Quali.MEDAL_RANK, m) ? Infinity : medalRank(m));
  function medalsOf(store, circuit) {
    let all = null;
    try { all = store && store.get(MEDALS_KEY, null); } catch (_) { all = null; }
    all = isObj(all) ? all : {};
    return { all, row: typeof circuit === "string" && own(all, circuit) && isObj(all[circuit]) ? all[circuit] : {} };
  }
  /** Keep `medal` for circuit × class when it beats the stored one. True when it was written. */
  function recordMedal(store, circuit, cls, medal) {
    if (!store || !medalRank(medal) || typeof circuit !== "string" || !circuit || typeof cls !== "string" || !cls) return false;
    store.refreshLaps?.(MEDALS_KEY);   // another tab may have upgraded a medal before its storage event arrives
    const { all, row } = medalsOf(store, circuit);
    if (own(row, cls) && keepRank(row[cls]) >= medalRank(medal)) return false;
    const next = { ...row };
    delete next[cls];
    next[cls] = medal;
    // Bounded per circuit: past the cap the oldest of the lowest medals goes, never the one just won.
    for (let keys = Object.keys(next); keys.length > MEDAL_CLASSES_MAX; keys = Object.keys(next)) {
      const drop = keys.slice(0, -1).reduce((a, k) => (keepRank(next[k]) < keepRank(next[a]) ? k : a));
      delete next[drop];
    }
    try { store.set(MEDALS_KEY, { ...all, [circuit]: next }); return true; } catch (_) { return false; }   // never blocks the lap's ghost save
  }
  /** The best stored medal for a circuit, over `classes` (default: every class), or null. */
  function bestMedal(store, circuit, classes) {
    const { row } = medalsOf(store, circuit);
    let top = null;
    for (const k of classes || Object.keys(row)) if (own(row, k) && medalRank(row[k]) > medalRank(top)) top = row[k];
    return top;
  }
  const tape = () => (typeof InputGhost !== "undefined" ? InputGhost : null);   // absent in a build or harness without it
  // The wet physics (PhysicsConsts.WET_GRIP): kept here, not in consts.js, because the boot shell has no byte to spare.
  const WET_REVISION = "2026-12-wet-grip-2";
  const WET_WEATHER = ["wet", "rain", "storm", "snow"];   // the ids TyreModel.wetness() prices above 0
  function create(G) {
    let key = null, revision = -1, spoiled = false, dailyRestore = null, assistRestore = null;
    let comparedGuest = null, comparedKey = null;
    const classSession = new Map();
    function classFor(k) { return classSession.get(k) || { best: Infinity, newRecord: false, priorBest: Infinity }; }
    function acceptedBest() { return classFor(key).best; }
    function acceptedNewRecord() { return classFor(key).newRecord; }
    function acceptedPriorBest() { return classFor(key).priorBest; }
    // Keep the daily rules fixed so earlier daily records stay comparable.
    const STANDARD = { PACE: 0.84, DRIFT: 0, FRONT_GRIP: 0.94, PLAYER_GRIP: 1.15, ROAD_FOLLOW: 0,
      STEER_EXPO: 2.4, STEER_MAX_SLIP: 0.29, STEER_SPEED_REF: 41.7, WHEELBASE: 3.6, YAW_DAMP: 1, YAW_INERTIA: 0.58, raceLineAssist: 0 };
    function prepareDaily() {
      if (!dailyRestore) dailyRestore = Object.fromEntries([...PHYS, "teamIdx", "driverIdx", "difficulty"].map(k => [k, G[k]]));
      for (const [k, v] of Object.entries(STANDARD)) G[k] = v;
      G.teamIdx = SessionPhys.standardTeamIndex(); G.driverIdx = SessionPhys.DAILY_STANDARD.driverIdx; G.difficulty = SessionPhys.DAILY_STANDARD.difficulty;
      // GRIP STEER and WheelState are OFF in a standard daily too (#5024); session-only, never persisted.
      if (!assistRestore) assistRestore = { grip: typeof GripSteer !== "undefined" ? GripSteer.level() : 1, wheel: typeof WheelState !== "undefined" && WheelState.enabled() };
      if (typeof GripSteer !== "undefined") GripSteer.setLevel(1);
      if (typeof WheelState !== "undefined") WheelState.setEnabled(false, false);
    }
    function restoreDaily() {
      if (assistRestore) {
        if (typeof GripSteer !== "undefined") GripSteer.setLevel(assistRestore.grip);
        if (typeof WheelState !== "undefined") WheelState.setEnabled(assistRestore.wheel, false);
        assistRestore = null;
      }
      if (!dailyRestore) return;
      for (const [k, v] of Object.entries(dailyRestore)) G[k] = v;
      dailyRestore = null;
    }
    function config() {
      const c = G.player, t = G.track, vehicle = c?.tyreBaseMods?.drive?.id;
      return { physics: PhysicsConsts.REVISION, circuit: t && t.def.id, layout: t && [t.def.revision || 1, t.n, t.total],
        // Key the fitted powertrain, never the preview selection. Missing means
        // F1 so existing PBs, input ghosts and historical wear variants survive.
        ...(vehicle && vehicle !== "F1" ? { vehicle } : null),
        car: c && [c.team.id, c.tierV, c.mods, c.aeroLoad, c.ersDeploy, c.ersRegen, c.tread, c.brakeBias, c.rollBalance],
        tune: PHYS.map(k => G[k]), controls: G.recordControls(), weather: G.weatherArc ? G.weatherArc.from : G.raceWeather,
        weatherPlan: G.weatherArc ? [G.weatherArc.from, G.weatherArc.to, G.weatherArc.dur] : null,
        tyreWear: G.session === "tt" ? "off" : G.raceTyreWear, difficulty: G.difficulty, tod: G.raceTimeOfDay,
        // #5895: WIND OFF is its own class; the default REAL adds no field, so every older key stays valid.
        wind: typeof Wind !== "undefined" && Wind.level() === "off" ? "off" : undefined,
        ...(G.raceDamage ? { damage: true } : null),   // only when ON: every existing ghost key stays valid (#3971)
        // #16044: wet laps from before the wet grip cut are another class. No field in the dry, so dry keys stay valid.
        ...(wetSession() ? { wetPhysics: WET_REVISION } : null) };
    }
    /** A wet road at any time in the session: a MIXED plan counts by both of its ends. */
    function wetSession() {
      const a = G.weatherArc;
      return a ? WET_WEATHER.includes(a.from) || WET_WEATHER.includes(a.to) : WET_WEATHER.includes(G.raceWeather);
    }
    function current() { return Ghost.contextKey(config()); }
    // Only the hidden GP wear preference differed in these historical TT keys.
    // Probe through each module so its normal validation/compatibility still applies.
    // At the box, settings can change after the last crossing. Compare the same class as acceptedBest().
    function comparableKeys(cfg = key ? JSON.parse(key) : config()) {
      return G.session === "tt" ? ["off", "light", "real"].map(tyreWear => Ghost.contextKey({ ...cfg, tyreWear })) : [Ghost.contextKey(cfg)];
    }
    // CLEAR GHOST (#14888): the class of the ghost on the sheet and its historical wear keys, never the circuit's other
    // classes. Read from the ghost's own key: a setting changed since the lap began has moved config().
    function clearGhost() {
      const id = Ghost.track(), context = Ghost.context();
      return !!id && !!context && comparableKeys(JSON.parse(context)).every(k => Ghost.clear("v2:" + id + ":" + k));
    }
    function matchesContext(context) { return comparableKeys().includes(context); }
    function selectGhost(module, id, keys) {
      let selected = keys[0], best = Infinity;
      for (const candidate of keys) {
        module.setTrack(id, candidate);
        if ((!module.compatible || module.compatible(module.envelope())) && module.bestTime() < best) { best = module.bestTime(); selected = candidate; }
      }
      return selected;
    }
    // #14984: the ghost outlives a lost board.
    function ghostBest() { const t = Ghost.bestTime(); return Number.isFinite(t) && t > 0 ? t : Infinity; }
    function comparableBoard(id, refresh = false) {
      return comparableKeys().flatMap((context, i) => GameStore.ttBoard(id, context, refresh && i === 0)).sort((a, b) => a.t - b.t);
    }
    // The InputGhost lap meta: game.js restartTTRecorders calls it too (one builder, #10404). G.seed is simSeed().
    function inputMeta() {
      return {
        seed: G.seed >>> 0 || 1,
        physRev: PhysicsConsts.REVISION,
        build: (typeof window !== "undefined" && window.__APEX_BUILD) || 0,
        dt: PhysicsConsts.FIXED_DT,
      };
    }
    function begin(newSession = false) {
      if (newSession) {
        classSession.clear();
        comparedGuest = comparedKey = null;
      }
      key = current(); revision = G.store.rev; spoiled = false;
      const keys = comparableKeys();
      Ghost.setTrack(G.track.def.id, selectGhost(Ghost, G.track.def.id, keys));
      if (tape()) {
        InputGhost.setTrack(G.track.def.id, selectGhost(InputGhost, G.track.def.id, keys));
        InputGhost.startLap(inputMeta());
      }
      const b = comparableBoard(G.track.def.id);
      G.ttRecord = Math.min(b.length ? b[0].t : Infinity, ghostBest());
      const guest = typeof GhostShare !== "undefined" && GhostShare.guest?.();
      if (guest && (guest !== comparedGuest || key !== comparedKey)) {
        if (GhostShare.hasGuest(G.track.def.id)) {
          G.announce(GhostShare.contextNotice(keys.includes(guest.context) ? key : guest.context, key), 6, "info");
        } else if (guest.track === G.track.def.id) {
          G.announce("RIVAL GHOST HIDDEN — DIFFERENT CAR CLASS", 4, "info");
        }
        comparedGuest = guest; comparedKey = key;
      }
      return key;
    }
    // G.practice, not G.timeTrial. This was the reason checkpoints could not
    // leave Time Trial: outside one this was a NO-OP, so a rewound lap stayed
    // eligible for the ghost and the board. Practice spoils the session by
    // definition, whatever the session is.
    function invalidate() { if (G.practice) spoiled = true; }
    // A mid-lap settings write that changes the key spoils the lap.
    function syncRevision() { if (revision !== G.store.rev) { revision = G.store.rev; if (current() !== key) spoiled = true; } }
    function sampleInput(c, inp) {
      syncRevision();
      if (!spoiled && !c.incidentInvalidLap && typeof InputGhost !== "undefined") InputGhost.record(inp);
    }
    function sample(c, inp, inputRecorded) {
      syncRevision();
      if (!spoiled && !c.incidentInvalidLap) {
        Ghost.record(c.lapTime, c.s, c.x);
        if (!inputRecorded && inp) tape()?.record(inp);
      }
    }
    function accept() {
      const daily = G.daily.current();
      if (daily && daily.class === "standard" && (G.player?.team?.id !== SessionPhys.DAILY_STANDARD.teamId ||
          PHYS.some(k => G[k] !== STANDARD[k]) || Object.keys(SessionPhys.assists()).length)) {
        spoiled = true;
        G.announce("STANDARD DAILY SETTINGS CHANGED — RESTART DAILY", 3, "info");
        return false;
      }
      if (!spoiled && current() === key) return true;
      G.announce("SETTINGS CHANGED — NEXT LAP STARTS A NEW CLASS", 3, "info");
      begin(); Ghost.startLap();
      tape()?.startLap(inputMeta());
      return false;
    }
    // Keep refresh, comparison and persistence in one cross-tab critical section.
    // The active challenge and record class can change while the lock is queued.
    async function saveChallenge(time, context) {
      const daily = G.daily, plan = daily.current();
      let started = false;
      const write = () => {
        started = true;
        try { daily.record(time, context, plan); }
        catch (error) { Log.warn("game", "Challenge lap write failed", error); }
      };
      try {
        const locks = globalThis.navigator?.locks;
        if (locks) return await locks.request("apex26-challenge-lap", write);
      } catch (_) { /* denied storage access: use the synchronous session fallback */ }
      if (!started) write();
    }
    function finish(lapTime, laps, pole) {
      if (!accept()) return false;
      laps.push(lapTime);
      const c = G.player;
      const priorBest = Math.min(G.ttRecord, comparableBoard(G.track.def.id, true)[0]?.t ?? Infinity, ghostBest());
      // A THIS WEEKEND lap counts on its own sheet only (#13594): no board row, medal, ghost or Daily.
      if (typeof RealWeekend !== "undefined" && RealWeekend.running()) {
        if (lapTime < acceptedBest()) classSession.set(key, { best: lapTime, newRecord: false, priorBest });
        Ghost.startLap();
        tape()?.startLap(inputMeta());
        return true;
      }
      GameStore.ttBoardAdd(G.track.def.id, { t: lapTime, teamId: c.team.id, code: c.code, name: c.name, ts: Date.now(), context: key });
      // #5588 B: a ghost is only replaced by a FASTER lap, so it keeps the better of the held and the new medal.
      // #10895: platinum is time-trial only (#10754). A daily lap caps at gold; a stored platinum is not rewritten.
      const dailyOn = !!(G.daily && G.daily.isActive());
      const fresh = Quali.medalFor(lapTime, pole, { platinum: !dailyOn });
      const heldRaw = Ghost.medal();
      const held = dailyOn && heldRaw === "platinum" ? "gold" : heldRaw;
      const R = Quali.MEDAL_RANK, prev = Ghost.bestTime();
      const medal = (R[held] || 0) > (R[fresh] || 0) ? held : fresh;
      const raised = !!medal && recordMedal(G.store, G.track.def.id, key, medal);   // #9564: the held ghost's medal migrates in too
      // prevBest: the PB this lap replaced, so YOUR PB can show the gain (it read +0.000 on every record, #5672).
      const up = Ghost.finishLap(lapTime, { medal, pole: +pole.toFixed(3), context: key,
        pace: G.PACE, difficulty: G.difficulty, weather: G.raceWeather, prevBest: isFinite(prev) ? prev : null });
      if (tape()) {
        InputGhost.finishLap(lapTime, { medal, pole: +pole.toFixed(3), context: key,
          pace: G.PACE, difficulty: G.difficulty, weather: G.raceWeather });
        InputGhost.startLap(inputMeta());
      }
      Ghost.startLap();
      // ONE CARD FOR ONE LAP. A good lap can earn a medal AND beat the record,
      // and these were two announce() calls: the banner showed the medal, then
      // the record two and a half seconds later, five seconds of cards for one
      // line crossing — and before the queue took a second entry of equal
      // priority, one of them was simply eaten. They are one sentence now,
      // because they are one lap.
      // A raised class medal is announced without a PB, once (#11027).
      const won = medal && medal !== held && (up || raised) ? medal.toUpperCase() + " MEDAL" : "";
      if (G.daily.isActive()) saveChallenge(lapTime, key);
      const record = lapTime < priorBest;
      G.ttRecord = record ? lapTime : priorBest;
      G.ttNewRecord = record;
      if (lapTime < acceptedBest()) classSession.set(key, { best: lapTime, newRecord: record, priorBest });
      const line = record ? (won ? won + " — NEW RECORD " : "NEW RECORD ") + G.fmtTime(lapTime) : won;
      if (line) G.announce(line, record && won ? 2.6 : 2, "info");
      return true;
    }
    function board(id) { return id === Ghost.track() ? comparableBoard(id) : GameStore.ttBoard(id); }
    // The best medal ever won in this circuit × class (a TT's historic tyre-wear keys count as this class).
    function classMedal() {
      const m = G.track ? bestMedal(G.store, G.track.def.id, comparableKeys()) : null;
      // Display only (#10895): a daily class keeps a stored platinum and shows gold.
      return !!(G.daily && G.daily.isActive()) && m === "platinum" ? "gold" : m;
    }
    return { begin, current, config, sample, sampleInput, accept, board, invalidate, finish, prepareDaily, restoreDaily, inputMeta, key: () => key,
      acceptedBest, acceptedNewRecord, acceptedPriorBest, matchesContext, classMedal, clearGhost };
  }
  // PHYS stays on SessionPhys (boot) and is module-local here via SessionPhys.PHYS.
  return { create, MEDALS_KEY, recordMedal, bestMedal };
})();
Object.freeze(SessionRecords);
