/* Fresh solo setup trials use normal race construction; never restore a world checkpoint. */
const SetupTrialSession = (() => {
  "use strict";
  // SessionPhys.PHYS is the comparable-session physics list. The records module
  // is lazy, so a title-time trial reads it from the boot module.
  const { PHYS, setupTrial: { STATIC, same } } = SessionPhys;
  const copy = value => JSON.parse(JSON.stringify(value));
  function create(G) {
    let generation = 0, operation = null, initial = null, lent = null;
    const current = op => operation === op && op.generation === generation && op.isCurrent();
    // `preseason`: the career PRE-SEASON TEST (#13578) may start from the career hub.
    // A picked DUEL is no bar: it stays set between races and a time trial ignores it (game.js duelOn, #15386).
    const restricted = (preseason) => G.flow !== "gp" && !(preseason && G.flow === "career") || G.session === "quali" ||
      G.daily.isActive() || G.netRoom || G.netPlay.active() || (G.realRace && G.realRace.status().active);
    const stable = () => (!G.raceChangeable || G.raceWeather === "snow") && !G.weatherArc;   // snow never arcs
    // The trial's own conditions (#15386): the picker's MIXED draft would refuse it, and a pre-season lap is
    // compared across years, so that test is always dry at the default time. A stable pick drives a garage trial.
    const OWN = { raceWeather: "dry", raceTimeOfDay: "default", raceChangeable: false };
    function stage(preseason) {
      if (!preseason && stable()) return;
      if (!lent) { lent = {}; for (const k in OWN) lent[k] = G[k]; }
      Object.assign(G, OWN);
    }
    // The player's picks come back when the session ends, unless a later start set conditions of its own.
    function giveBack() {
      const mine = lent; lent = null;
      if (mine && Object.keys(OWN).every(k => G[k] === OWN[k])) Object.assign(G, mine);
    }
    const physics = () => ({ revision: PhysicsConsts.REVISION, tuners: PHYS.map(k => G[k]) });
    function staticContext() {
      const c = G.player, t = G.track, phys = physics();
      const parts = c && c.team && G.getTeamParts(c.team.id), controls = G.recordControls();
      if (!c || !c.team || !(c.driverId || c.code) || !Number.isInteger(c.seat) ||
          !t || !t.def || !t.def.id || !Number.isFinite(t.total) || !Number.isFinite(t.n) ||
          !parts || typeof parts !== "object" || !controls || typeof controls !== "object" ||
          phys.revision == null || phys.tuners.some(v => !Number.isFinite(v))) return null;
      return copy({ physics: phys,
        car: { team: c.team.id, driver: c.driverId || c.code, seat: c.seat, tier: c.team.tier },
        parts, track: { id: t.def.id, revision: t.def.revision || 1, samples: t.n, length: t.total },
        weather: { selected: G.raceWeather, timeOfDay: G.raceTimeOfDay, changeable: G.raceChangeable, arc: G.weatherArc },
        assists: { controls, difficulty: G.difficulty } });
    }
    function staging(teamId) {
      const phys = physics();
      return copy({ team: G.teamIdx, driver: G.driverIdx, track: G.trackIdx, flow: G.flow, session: G.session,
        laps: G.raceLaps, physics: phys, parts: G.getTeamParts(teamId),
        tune: SetupTune.get(teamId), controls: G.recordControls(), difficulty: G.difficulty,
        weather: G.raceWeather, timeOfDay: G.raceTimeOfDay, changeable: G.raceChangeable });
    }
    function context() {
      if (!operation || !initial || !current(operation)) return null;
      const live = staticContext();
      if (!live) return null;
      const result = copy(initial);
      for (const field of STATIC) result[field] = live[field];
      result.unscored = !!G.practice && G.flow === "gp" && G.session === "tt" && G.cars.length === 1 && !restricted();
      result.stableWeather = stable();
      return result;
    }
    // A pre-season test hands back its best lap once, when the session ends.
    const bestLap = () => { const best = G.player && G.player.best; return Number.isFinite(best) && best > 0 ? best : null; };   // Infinity until a lap is timed
    function handOver(op) {
      try { op.onEnd(bestLap()); } catch (_) { /* the caller's record is best-effort */ }
    }
    // `restarting`: a new start replaces the session, so the staged conditions stay on until the quit.
    function cancel(restarting) {
      const op = operation;
      generation++; operation = null; initial = null;
      if (!restarting) giveBack();
      if (op && op.started && op.onEnd) handOver(op);
    }
    // Pause RESTART in a pre-season test (#14961): the same test again, or null when there is none to relaunch.
    function rerun() {
      const op = operation;
      if (!op || !initial || !op.parts || !current(op) || admissionIssue(true)) return null;
      if (op.onEnd && bestLap()) handOver(op);   // a lap already timed is kept
      return launch({ mode: "launch", teamId: op.teamId, tune: SetupTune.get(op.teamId), isCurrent: op.isCurrent,
        parts: op.parts, onEnd: op.onEnd }, op.prior);
    }
    // The build a pre-season test drives, only while that test owns the session:
    // G.getTeamParts reads this first, so the free-play garage comes back after it.
    function partsFor(teamId) {
      const op = operation;
      return op && op.parts && op.teamId === teamId && current(op) ? copy(op.parts) : null;
    }
    function admissionIssue(preseason) {
      const continuing = operation && initial && current(operation) && G.practice && G.session === "tt";
      if (restricted(preseason) || (G.state !== "menu" && !(continuing && ["count", "race"].includes(G.state))))
        return "Start setup trials from the solo menu or an existing setup trial.";
      // From the menu the launch stages stable weather itself; a running trial must still have it.
      return (G.state === "menu" ? !G.weatherArc : stable()) ? null : "Setup trials require stable selected weather.";
    }
    const restart = options => launch(options || {});
    async function launch(o, from) {
      if (o.mode !== "launch" || typeof o.isCurrent !== "function" || !o.isCurrent()) return { ok: false, reason: "Setup trial no longer owns this request." };
      const parts = o.parts && typeof o.parts === "object" ? copy(o.parts) : null;
      const reason = admissionIssue(!!parts);
      if (reason) return { ok: false, reason };
      const team = Teams.LIST.findIndex(t => t.id === o.teamId);
      if (team < 0 || !same(SetupTune.get(o.teamId), o.tune)) return { ok: false, reason: "The proposed team or setup changed." };
      // The pre-call seat and mode, handed back on every fail we own (#13993).
      // A restart that supersedes one still starting inherits ITS prior, not the TT seat that one just took.
      const prior = from || operation && !operation.started && operation.prior || { teamIdx: G.teamIdx, flow: G.flow, session: G.session };
      const op = { generation: ++generation, isCurrent: o.isCurrent, pending: true, prior,
        teamId: o.teamId, parts, onEnd: parts && typeof o.onEnd === "function" ? o.onEnd : null };
      operation = op; initial = null;
      const seat = p => { G.teamIdx = p ? p.teamIdx : team; GameModes[p ? "restore" : "enter"](G, p || "tt"); };
      seat(null); stage(!!parts);
      // A started TT we own ends first; its `then` re-seats after the quit tail resets flow/session.
      const fail = (reason, foreign) => {
        if (operation !== op) return { ok: false, reason };
        operation = initial = null;
        if (!foreign) giveBack();
        if (!foreign && !op.started) seat(prior);
        else if (!foreign) G.quitToMenu(() => { seat(prior); if (prior.flow === "career") G.openCareer(); G.announce(reason.toUpperCase(), 4, "warning"); });
        return { ok: false, reason };
      };
      try {
        if (!current(op)) return fail("Setup trial was cancelled.");
        const before = staging(o.teamId);
        const request = G.startRace();
        const outcome = request && request.outcome ? await request.outcome : await request;
        if (!current(op)) return fail("Setup trial was superseded.");
        if (outcome === false || (outcome && outcome.kind && outcome.kind !== "committed")) return fail("The fresh session did not start.");
        op.started = true;
        if (G.flow !== "gp" || G.session !== "tt") return fail("Another session now owns the game.", true);
        // Unscored from here; a rejected comparison is ended by fail().
        G.practice = true; G.records.invalidate();
        if (!same(before, staging(o.teamId)) || restricted() || !stable()) return fail("Setup, parts or session settings changed while starting.");
        const c = G.player, info = c && G.tyres.info(c), base = staticContext();
        if (!base || !c || c.team.id !== o.teamId || G.cars.length !== 1 || G.cars[0] !== c ||
            !["count", "race"].includes(G.state) || !Number.isFinite(c.speed) || Math.abs(c.speed) > 1 ||
            ![c.s, c.x, c.prog, c.lap, c.energy, c.tyreWear, c.fuelLap, c.fuelRestartLaps].every(Number.isFinite) ||
            !c.tyre || !c.tyre.id || !c.fuelId || !info || !Number.isFinite(info.fuel) || G.tyres.level() !== "off")
          return fail("Fresh standing grid, tyres or fuel could not be verified.");
        initial = copy({ ...base, point: { s: c.s, x: c.x, prog: c.prog, lap: c.lap, speed: c.speed },
          tyres: { level: G.tyres.level(), compound: c.tyre.id, tread: c.tread, wear: c.tyreWear,
            front: c.tyreWearF, rear: c.tyreWearR, surfaceTemperature: c.tyreTs, bulkTemperature: c.tyreTb,
            grain: c.tyreGrain, blister: c.tyreBlister, fittedLap: c.tyreLap0, stints: c.tyreStints },
          fuel: { id: c.fuelId, fraction: info.fuel, crossings: c.fuelLap, restarted: c.fuelRestartLaps, laps: G.lapsTarget },
          energy: { charge: c.energy, boost: c.boostOn, overtake: c.otE, overtakeTime: c.otT, aero: c.aeroX },
          assists: base.assists, unscored: true, stableWeather: true });
        if (!current(op) || !G.coach.beginSetupTrial()) return fail("The unscored launch drill could not be armed.");
        op.pending = false;
        return { ok: true, context: context() };
      } catch (_) { return fail("The setup trial could not start safely."); }
    }
    return Object.freeze({ restart, rerun, admissionIssue, context, cancel, partsFor,
      pending: () => !!(operation && operation.pending && current(operation)),
      active: () => !!(operation && initial && current(operation)) });
  }
  return Object.freeze({ create });
})();
