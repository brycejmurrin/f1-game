/* Apex 26 — AI PIT WALL (#7930 m6): rivalsOf, wetLapsToStop, replan and think, each on one plain world record.
 * persona is "player" or "ai". No façade reads. PitStrategy builds the record and keeps the side effects. */
var AiPitWall = (function () {
  "use strict";

  const clamp = M4.clamp;
  const CLASS_OF_CODE = { S: "soft", M: "medium", H: "hard" };
  function classOfCode(code) { return CLASS_OF_CODE[code] || null; }

  /** A car's pace, s a lap: its last lap time, but not a slow one (over SLOW x) from a stop or a caution. A second slow
   *  time in a row is the new pace: rain, damage, old tyres. A stop can slow two laps, in and out, so it holds for two.
   *  A lap counts when its TIME changes: an invalid lap, or a guest's pose crossing first, repeats the old one (#16343). */
  const SLOW = 1.1, paces = new WeakMap();
  function paceOf(c) {
    const t = c.lastLap, stops = c.pitStops || 0;
    if (!(t > 0)) { paces.delete(c); return 0; }
    let m = paces.get(c);
    if (!m) paces.set(c, m = { seen: t, at: t, slow: 0, stops });
    if (t === m.seen) return m.at;
    m.seen = t;
    if (t > m.at * SLOW && ++m.slow <= (stops !== m.stops ? 2 : 1)) return m.at;
    m.at = t; m.slow = 0; m.stops = stops;
    return t;
  }

  /** Racing laps still owed, including the lap the car is on. A car a lap down on the ROAD takes the flag at its first
   *  crossing after the leader's, so its count ends there, at both cars' pace. The radio counts by it too (RaceFacts' toGo). A car not
   *  yet a lap down is due to be lapped only inside the leader's last DUE_LAPS (sooner, a slow lap or the leader's own
   *  stop to come upsets it), if its share of the leader's distance so far says so too, and then only once (#16243). */
  const DUE_LAPS = 3;
  function lapsRemaining(c, laps, leader, lapM) {
    const own = Math.max(0, (laps || 0) - (c.lap || 0) + 1), prog = c.prog || 0;
    if (!(own > 1) || !(lapM > 0) || !leader || leader === c || c.finished) return own;
    if (leader.finished) return 1;
    const pL = paceOf(leader), pC = paceOf(c), lead = leader.prog || 0;
    if (!pL || !pC) return own;
    let at = prog + Math.max(0, laps * lapM - lead) * pL / pC;
    if (lead - prog < lapM) { if (!(lead > prog) || laps * lapM - lead > DUE_LAPS * lapM) return own; at = Math.max(at, prog * laps * lapM / lead, (laps - 2) * lapM); }
    return Math.max(1, Math.min(own, Math.floor(at / lapM) - Math.floor(prog / lapM) + 1));
  }

  /** The lap a planned stop will really be made on, `toFlag` = lapsRemaining. A stop on or past the car's own last lap is
   *  never made (null), unless `owes(c)`, its second compound: then that last lap is the latest it can be (#16243). */
  function stopLap(stop, toFlag, c, owes) {
    if (stop == null) return null;
    const lap = c.lap || 0, last = lap + Math.max(1, toFlag) - 1;
    if (Math.max(stop, lap) < last) return stop;
    return owes && owes(c) ? Math.min(stop, last) : null;
  }

  function planBLine(oldNext, newNext) {
    if (newNext == null) return "PLAN B — NO MORE STOPS, MANAGE TO THE FLAG";
    if (oldNext == null) return "PLAN B — TYRES WON'T LAST, BOX LAP " + newNext;
    return newNext < oldNext ? "PLAN B — TYRES WEARING FAST, BOX LAP " + newNext
                             : "PLAN B — TYRES HOLDING UP, EXTEND TO LAP " + newNext;
  }

  function restint(plan, laps) {
    const at = [0].concat(plan.lapsAt, [laps || 0]);
    plan.stints = at.slice(1).map((v, i) => Math.max(0, v - at[i]));
  }

  /**
   * A RECORDED STOP THE PLAYER DROVE PAST (#14706). A stop one lap late is still that slot (alignPlan), so a slot
   * goes two laps on, or as soon as the slot after it is due: one stop must never leave a second one overdue. A stop
   * already called holds it. The later slots keep their laps and sets. Returns true when a slot went.
   */
  const MISSED_LAPS = 2;
  function dropMissed(c, laps) {
    const plan = c.pitPlan, i = c.pitStops || 0, lap = c.lap || 0;
    if (c.pitArmed) return false;
    let gone = 0;
    while (plan.lapsAt[i] != null && (lap >= plan.lapsAt[i] + MISSED_LAPS || lap >= plan.lapsAt[i + 1])) {
      const cls = TyreModel.AI_CLASS[plan.seq[i + 1]], tread = cls ? cls.tread || 0 : 0;
      // The recording changed sets here and the car did not: alignPlan's recTread.
      plan.recTread = tread === ((c.tyre && c.tyre.tread) || 0) ? null : tread;
      plan.lapsAt = plan.lapsAt.slice(0, i).concat(plan.lapsAt.slice(i + 1));
      plan.seq = plan.seq.slice(0, i + 1).concat(plan.seq.slice(i + 2));
      gone++;
    }
    if (!gone) return false;
    plan.stops = Math.max(0, (plan.stops || 0) - gone);
    restint(plan, laps);
    return true;
  }

  /**
   * Re-cut one car's plan. `world`: { persona, wantTread, laps, leader, track, tyres, nextTyre(car), compoundRule(laps), announce(line) }.
   * Returns true when the plan moves. The caller has already required a zone and a tyre model.
   */
  function replan(c, world) {
    const plan = c && c.pitPlan;
    if (!plan || !world || !world.tyres || !c.tyre) return false;
    // A scripted plan is the record, the player's seat included: a re-cut would drop its stops (#14651).
    // Only a stop the player has missed leaves it.
    // A RED FLAG'S FREE CHANGE (#16720) is a set on the log that is not a counted stop. The pinned stop count was for the
    // race before it, and a player's recorded plan with no stop left is cut afresh. Only a recording (it has realFrom):
    // a drill also fits a set with no stop, and its scripted plan never moves.
    const ai = world.persona === "ai", done = c.pitStops || 0;
    const freed = (Array.isArray(c.tyreLog) ? c.tyreLog.length : 1) - 1 > done, pin = freed ? null : plan.pin;
    if (plan.scripted && (ai || !freed || !plan.realFrom || plan.lapsAt[done] != null)) return !ai && dropMissed(c, world.laps);
    if (!ai && c.pitArmed) return false;   // the stop is called: no "extend to lap 23" over BOX BOX (#16039)
    const wantTread = world.wantTread;
    const tyres = world.tyres;
    // The weather call owns a tread change; do not price a stint on the wrong set.
    if (!ai && (c.tyre.tread || 0) !== wantTread) return false;
    if (ai && (c.pitArmed || (c.pitState && c.pitState !== "none") || (c.tyre.tread || 0) > 0
        || wantTread > 0
        || (tyres.lapsOn ? tyres.lapsOn(c) : 0) < 2
        || (c.lap || 0) - (c._recutLap || -99) < AiStrategy.STRAT.REPLAN_GAP)) return false;
    const lap = Math.max(1, c.lap || 1);
    const lapsLeft = lapsRemaining(c, world.laps, world.leader, world.track && world.track.total);
    const oldNext = plan.lapsAt[done];
    // NO `oldNext == null` EXIT. A plan that said NO STOP could never be revised.
    if (lapsLeft < 2) return false;
    /* THE RATE THIS DRIVER IS ACTUALLY WEARING THE SET AT. planLaps is a clean
       lap at load 1.0; kerbs, slides and a heavy right foot run well past it. */
    const fittedLife = Number.isFinite(c.tyre.life) ? c.tyre.life : TyreModel.AI_CLASS.medium.life;
    const nominal = tyres.planLaps(fittedLife, world.laps);
    const spent = tyres.spent(c);
    const onSet = tyres.lapsOn ? tyres.lapsOn(c) : 0;
    // …against the FUEL the set has carried, so the stop does not creep later every re-cut.
    const midFuel = clamp(1 - (lap - onSet / 2) / Math.max(1, world.laps), 0, 1);
    const fuelMul = 1 + AiStrategy.STRAT.FUEL_WEAR * midFuel;
    // Caution laps wear less (#16674). Count that distance at the reduced wear so loadK stays the racing rate.
    const cautionLap = tyres.cautionLaps ? tyres.cautionLaps(c) : 0;
    const lapN = onSet - cautionLap * (1 - TyreModel.CAUTION_WEAR);
    if (onSet >= 1 && spent > 0 && lapN > 0) plan.loadK = clamp(nominal * spent / (lapN * fuelMul), 0.6, 2.5);
    const loadK = plan.loadK || 1;
    const lifeLaps = (cls) => tyres.planLaps((!ai && world.lifeOf && world.lifeOf(cls)) || TyreModel.AI_CLASS[cls].life, world.laps) / loadK;   // the player: the catalogue, as planFor cut it
    const wetCls = c.tyre.tread > 0 ? TyreModel.classForTread(c.tyre.tread) : null;
    let wetRel = null;
    if (!ai && wetCls) {
      const next = world.nextTyre ? world.nextTyre(c) : c.tyre;
      const fresh = Math.max(1, tyres.planLaps(next.life, world.laps) / loadK);
      let left = lapsLeft, at = 0;
      let life = tyres.lapsLeft ? tyres.lapsLeft(c) : null;
      if (life == null) life = nominal / loadK * (1 - Math.min(1, spent));
      wetRel = { seq: [wetCls], lapsAt: [], stops: 0 };
      while (life < left) {
        const stint = Math.max(1, Math.floor(life));
        at += stint; left -= stint;
        wetRel.lapsAt.push(at); wetRel.seq.push(TyreModel.classForTread(next.tread));
        wetRel.stops++;
        const n = Math.max(1, world.laps), k = AiStrategy.STRAT.FUEL_WEAR;
        const a = 1 + k * clamp(1 - (lap - 1 + at) / n, 0, 1), b = k / (2 * n);
        life = fresh >= left * (a - b * left) ? left : 2 * fresh / (a + Math.sqrt(a * a - 4 * b * fresh));
      }
      const pinned = pin == null ? 0 : Math.max(0, pin - done);
      while (wetRel.stops < pinned && wetRel.stops < lapsLeft - 1) {
        const edges = [0].concat(wetRel.lapsAt, [lapsLeft]);
        let split = 0;
        for (let i = 1; i < edges.length - 1; i++) if (edges[i + 1] - edges[i] > edges[split + 1] - edges[split]) split = i;
        wetRel.lapsAt.splice(split, 0, Math.floor((edges[split] + edges[split + 1]) / 2));
        wetRel.seq.push(TyreModel.classForTread(next.tread)); wetRel.stops++;
      }
    }
    const cls = wetCls || classOfCode(c.tyre.code);
    const firstLife = cls ? Math.max(1, nominal / loadK * (1 - spent)) : undefined;
    const stops = pin != null ? Math.max(0, pin - done) : null;
    const log = Array.isArray(c.tyreLog) ? c.tyreLog : [];
    const used = log.slice(0, -1).map((e) => classOfCode(e && e.code)).filter(Boolean);
    const owes = typeof SportingRegs === "undefined" || SportingRegs.compoundShort(log);
    const cut = (firstRan, tank, most) => AiStrategy.stintPlan({ laps: lapsLeft, lifeLaps, pitLossLaps: plan.pitLossLaps || AiStrategy.STRAT.PIT_LOSS_FALLBACK, roll: ai && plan.roll != null ? plan.roll : 0.5,
                                    start: cls || undefined, firstLife, stops: most == null ? stops : most, firstRan, tank,
                                    twoCompound: world.compoundRule ? world.compoundRule(world.laps) && owes : false, used });
    let rel = wetRel || cut();
    if (ai && firstLife) {
      // A RIVAL'S RE-CUT (#16674). It adds a stop only when the stops it has planned would run a set past its life.
      const owed = Math.max(0, plan.stops - done), tank = lapsLeft / Math.max(1, world.laps);
      const fits = (p) => {
        let from = 0;
        return p.stints.every((n, i) => {
          const load = 1 + AiStrategy.STRAT.FUEL_WEAR * tank * (1 - (from + n / 2) / lapsLeft);
          from += n;
          return n * load <= (i ? lifeLaps(p.seq[i]) : firstLife);
        });
      };
      if (rel.stops > owed) { const keep = cut(undefined, undefined, owed); if (fits(keep)) rel = keep; }
      // And its stop goes later only on the price that counts the laps already on the set: without it each re-cut
      // found the worn set cheap to keep. Where that price would stop sooner than planned, the plan stands.
      if (oldNext != null && (rel.stops === 0 || lap - 1 + rel.lapsAt[0] > oldNext)) {
        const ran = Math.max(0, nominal / loadK - firstLife), most = Math.max(rel.stops, owed);
        let held = cut(ran, tank);
        if (held.stops > most) held = cut(ran, tank, most);
        if (fits(held) || !fits(rel)) {
          if (held.stops > 0 && lap - 1 + held.lapsAt[0] < oldNext) return false;
          if (!(rel.stops > 0 && held.stops > 0 && held.lapsAt[0] > rel.lapsAt[0])) rel = held;
        }
      }
    }
    if (!rel) return false;
    // OVERDUE (#16068): the player is on or past the box lap, on the set the stop was for. A re-cut can never stop
    // before this lap, so a worn set read as "HOLDING UP" every second lap. The stop is due THIS lap, each lap it is
    // missed (the panel and the engineer read a lap in the past as no call), and the stops after it move. On the box lap itself a set that does reach the new lap may still extend.
    const reach = wetRel ? rel.lapsAt[0] : nominal / loadK * (1 - spent);
    const overdue = !ai && rel.stops > 0 && oldNext != null && (!cls || plan.seq[done] === cls)
      && (lap > oldNext ? onSet > lap - oldNext : lap === oldNext && reach < rel.lapsAt[0]);
    if (overdue) rel.lapsAt[0] = 1;
    const newNext = rel.stops > 0 ? lap - 1 + rel.lapsAt[0] : null;
    const minMove = wetRel ? 1 : !ai ? 2 : AiStrategy.strategyTemper(c).react >= AiStrategy.STRAT.TEMPER.REACT_MIN ? 2 : 3;
    const sameTread = plan.seq[done] === cls && (!wetRel || plan.stops === done + rel.stops);
    if (sameTread && !overdue && newNext != null && oldNext != null && Math.abs(newNext - oldNext) < minMove) return false;
    if (sameTread && newNext == null && oldNext == null) return false;
    plan.seq = plan.seq.slice(0, done).concat(cls ? [cls] : plan.seq.slice(done, done + 1)).concat(rel.seq.slice(1));
    const made = log.length === done + 1 ? log.slice(1).map(boxLap) : plan.lapsAt.slice(0, done);
    plan.lapsAt = made.concat(rel.lapsAt.map((k) => lap - 1 + k));
    restint(plan, world.laps);
    plan.stops = done + rel.stops;
    if (ai) { c.pitReplans = (c.pitReplans || 0) + 1; c._recutLap = c.lap || 0; return true; }
    // A tread change can replace the plan without moving the next stop.
    if (world.announce && !overdue && (newNext == null || newNext !== oldNext)) world.announce(planBLine(oldNext, newNext));
    return true;
  }

  /* THE LAP A STOP WAS MADE ON (#13060 B4). lapsAt holds the raw box lap (c.lap), but a stint log's lap0 counts
     from the next crossing: a pre-line box on lap 8 logs its set from lap 9. alignPlan runs after every pit-stop fit and
     stamps the raw lap on that log entry; an entry it never saw (RealRace.refit's rebuilt history, already raw; a
     restored log) reads its lap0. Keyed by the entry object, so the log keeps its shape on the wire. */
  const boxedAt = new WeakMap();
  function boxLap(e) { return boxedAt.has(e) ? boxedAt.get(e) : e.lap0; }

  /**
   * An OFF-PLAN stop joins the plan (#9139 H2). The box latch counts every stop and every reader indexes
   * `lapsAt[pitStops]` (PitStrategy planInfo/windowOf, think, replan), so a wet stop on L3 against BOX L8 was
   * counted as the L8 stop, NEXT jumped to the second slot, and an AI does not re-cut on wets. Off-plan: the fitted
   * tread is not the slot's, and the slot was not yet due. A dry-for-dry stop pulled forward (caution, undercut)
   * and a weather stop on or after its slot are the planned stop. Called after the fit; returns true when it wrote.
   */
  function alignPlan(c, laps) {
    const log = c && c.tyreLog, fitted = Array.isArray(log) ? log[log.length - 1] : null;
    if (fitted && typeof fitted === "object") boxedAt.set(fitted, (c && c.lap) || 0);
    const plan = c && c.pitPlan, t = c && c.tyre, i = ((c && c.pitStops) | 0) - 1;
    if (!plan || !t || i < 0 || !Array.isArray(plan.lapsAt) || !Array.isArray(plan.seq)) return false;
    const slot = plan.lapsAt[i], planned = TyreModel.AI_CLASS[plan.seq[i + 1]], lap = c.lap || 0;
    // A scripted AI can box early only for weather. Keep every future recorded
    // stop even when it calls for the same tread. realFrom stays the jump-in history.
    // A human's early stop on the slot's tread is that slot (#14651), unless it only undoes an off-plan weather stop:
    // plan.recTread is the tread the recording is on while the car is off it, else null.
    const own = plan.scripted && c.human, tread = t.tread || 0, want = planned ? planned.tread || 0 : null;
    if (slot != null && lap >= slot) { if (own) plan.recTread = want === tread ? null : want; return false; }
    if (plan.scripted && !c.human ? slot == null : planned && want === tread && !(own && plan.recTread === tread)) {
      if (own) plan.recTread = null;
      return false;
    }
    if (own) {
      const was = TyreModel.AI_CLASS[plan.seq[i]], rec = plan.recTread != null ? plan.recTread : was ? was.tread || 0 : 0;
      plan.recTread = rec === tread ? null : rec;
    }
    const cls = (t.tread || 0) > 0 ? TyreModel.classForTread(t.tread) : classOfCode(t.code);
    plan.lapsAt = plan.lapsAt.slice(0, i).concat([lap], plan.lapsAt.slice(i));
    plan.seq = plan.seq.slice(0, i + 1).concat([cls || plan.seq[i]], plan.seq.slice(i + 1));
    plan.stops = (plan.stops || 0) + 1;
    restint(plan, laps);
    return true;
  }

  /** The two cars a pit wall watches. `world.cars` is the field; `world.isOut(car)` drops a car that is out. */
  const _rivals = { behind: false, stuck: false };
  function rivalsOf(c, world) {
    _rivals.behind = false; _rivals.stuck = false;
    const v = Math.max(c.speed || 0, (world.vTop || 0) * 0.26, 1), S = AiStrategy.STRAT;
    const isOut = world.isOut || (() => false);
    let next = null, nextGap = Infinity;
    let ahead = null, aheadGap = Infinity;
    for (const o of world.cars) {
      if (o === c || isOut(o)) continue;
      const gap = ((c.prog || 0) - (o.prog || 0)) / v;
      if (gap > 0 && gap < nextGap) { next = o; nextGap = gap; }
      else if (gap < 0 && -gap < aheadGap) { ahead = o; aheadGap = -gap; }
    }
    _rivals.behind = !!next && nextGap < S.COVER_GAP_S && !!(next.pitState && next.pitState !== "none");
    if (ahead && aheadGap < S.STUCK_GAP_S) {
      const inLane = !!(ahead.pitState && ahead.pitState !== "none");
      if (!inLane && (ahead.pitStops || 0) <= (c.pitStops || 0)) _rivals.stuck = true;
    }
    return _rivals;
  }

  /** Laps to this car's stop on a wet set: 99 when the set reaches the flag. */
  function wetLapsToStop(c, tread, world) {
    const lap = c.lap || 0, len = world.track && world.track.total;
    const done = lap >= 1 && len > 0 ? Math.min(1, Math.max(0, (c.s || 0) / len)) : 0;
    const owed = lapsRemaining(c, world.laps, world.leader, len), left = owed - done, end = lap - 1 + owed;   // end: the lap this car is flagged on
    const tyres = world.tyres;
    if (!tyres.lapsLeft || !tyres.lapsOn) return 99;
    const fresh = tyres.planLaps(TyreModel.AI_CLASS[TyreModel.classForTread(tread)].life, world.laps) / (c.pitPlan.loadK || 1);
    const n = tyres.lapsOn(c);
    let onSet = n >= 2 ? tyres.lapsLeft(c) : fresh * (1 - Math.min(1, tyres.spent(c)));
    if (n >= 2 && onSet != null) {
      const N = Math.max(1, world.laps || 1), x = Math.max(0, lap - 1) + done, fw = AiStrategy.STRAT.FUEL_WEAR;
      const fuelAt = (mid) => 1 + fw * clamp(1 - (mid - 0.5) / N, 0, 1);
      onSet *= fuelAt(Math.max(0, x - n - done) / 2 + x / 2) / fuelAt((x + Math.max(x, end)) / 2);
    }
    if (onSet == null || onSet * 1.1 >= left) return 99;
    const spent = Math.min(1, tyres.spent(c));
    const endWear = spent + (1 - spent) * left / Math.max(0.05, onSet);
    if (!AiStrategy.wornPays({ lapsLeft: left, wear: endWear, pitLossLaps: c.pitPlan.pitLossLaps })) return 99;
    return Math.max(0, Math.round(((end - fresh) + (lap + onSet)) / 2) - lap);
  }

  const _pitCtx = { stopsLeft: 0, lapsToStop: 0, rivalBehindBoxed: false, stuckBehind: false, rivalUsed: false, fits: true,
    react: 0, attack: 0, cautionLevel: 0, wear: 0, wrongTread: false, treadGain: null, lapsLeft: 0, treadLapsLeft: null,
    pitLossLaps: 0, scripted: false };
  // Born Double, values kept: the 0s are Smi fields, and the first fractional temper / wear split the map (PERF-HUNT-5).
  _pitCtx.react = _pitCtx.attack = _pitCtx.wear = 0.5; _pitCtx.react = _pitCtx.attack = _pitCtx.wear = 0;
  // treadGain / treadLapsLeft hold a number or null: seeded here so the first think() adds no fields, the 0.5 then
  // null generalises their representation once at load, not on a tick (#10145).
  _pitCtx.treadGain = _pitCtx.treadLapsLeft = 0.5; _pitCtx.treadGain = _pitCtx.treadLapsLeft = null;

  function treadGainPerLap(from, to, wetness) {
    if (!Number.isFinite(wetness) || !TyreModel.weatherGrip) return null;
    return 1 / Math.sqrt(TyreModel.weatherGrip(from, wetness)) - 1 / Math.sqrt(TyreModel.weatherGrip(to, wetness));
  }

  /**
   * One AI box call. `world`: { persona, laps, leader, flagOut, flyingOwns, caution, wantTread, wetness,
   * track, cars, vTop, isOut, tyres, owes(car) }. Returns the reason string, or "". Arming the stop stays
   * with the lane. Sets the stuck latch on the car.
   */
  function think(c, world) {
    const plan = c && c.pitPlan;
    if (!plan || !world || world.persona !== "ai" || c.pitArmed || (c.pitState && c.pitState !== "none")) return "";
    if (world.flyingOwns) return "";
    if ((world.laps > 0 && (c.lap || 0) >= world.laps) || world.flagOut) return "";
    if ((world.caution || 0) >= 4) return "";
    const wantTread = world.wantTread;
    const wrongTread = !!c.tyre && (c.tyre.tread || 0) !== wantTread;
    const wetRun = wantTread > 0 && !wrongTread;
    let stopsLeft = plan.stops - (c.pitStops || 0);
    const lapsLeft = lapsRemaining(c, world.laps, world.leader, world.track && world.track.total);
    let nextAt = plan.lapsAt[c.pitStops || 0];
    if (!plan.scripted && !wetRun && nextAt != null && world.laps > 0) {   // no caution or rival pulls forward a stop never made
      nextAt = stopLap(nextAt, lapsLeft, c, world.owes);
      if (nextAt == null) stopsLeft = 0;
    }
    let lapsToStop = nextAt == null ? 99 : nextAt - (c.lap || 0);
    if (wetRun && !plan.scripted) { lapsToStop = wetLapsToStop(c, wantTread, world); stopsLeft = lapsToStop < 99 ? 1 : 0; }
    const wear = world.tyres.spent(c);
    // Scripted stops ignore rivals and cautions. An ordinary wall can react to a rival only once.
    // The temper first: pitNow gives a cover only to react >= REACT_MIN and an undercut only to attack >= ATTACK_MIN, so
    // a driver with neither skips the field walk (and never latches _stuckFrom, which only the undercut reads).
    const T = AiStrategy.STRAT.TEMPER;
    let temper = !plan.scripted && !c._rivalStop && AiStrategy.rivalReach(stopsLeft, lapsToStop, wear) ? AiStrategy.strategyTemper(c) : null;
    if (temper && !(temper.react >= T.REACT_MIN || temper.attack >= T.ATTACK_MIN)) temper = null;
    const near = temper ? rivalsOf(c, world) : null;
    if (near && near.stuck) { if (c._stuckFrom == null) c._stuckFrom = c.prog || 0; }
    else c._stuckFrom = null;
    const stuckLong = c._stuckFrom != null && (c.prog || 0) - c._stuckFrom >= AiStrategy.STRAT.STUCK_LAPS * (world.track ? world.track.total : Infinity);
    const caution = world.caution;
    let fits = true;
    if (near || (!plan.scripted && AiStrategy.cautionReach(caution, stopsLeft, lapsToStop))) {
      const nextCls = wetRun ? TyreModel.classForTread(wantTread) : plan.seq[(c.pitStops || 0) + 1];
      const nextStop = wetRun ? null : plan.lapsAt[(c.pitStops || 0) + 1];
      const life = nextCls && TyreModel.AI_CLASS[nextCls] ? world.tyres.planLaps(TyreModel.AI_CLASS[nextCls].life, world.laps) / (plan.loadK || 1) : Infinity;
      const end = nextStop != null ? nextStop : (c.lap || 0) - 1 + lapsLeft;
      const need = end - (c.lap || 0) + (nextStop == null && lapsToStop > 0 ? 1 : 0);
      fits = need <= life * 1.1;
    }
    const q = _pitCtx;
    q.stopsLeft = stopsLeft;
    q.lapsToStop = lapsToStop;
    q.rivalBehindBoxed = !!(near && near.behind); q.stuckBehind = !!(near && near.stuck && stuckLong);
    q.rivalUsed = !!c._rivalStop; q.fits = fits;
    q.react = temper ? temper.react : 0; q.attack = temper ? temper.attack : 0;
    q.cautionLevel = caution;
    q.wear = wear;
    q.wrongTread = wrongTread;
    q.treadGain = wrongTread ? treadGain(c, world, c.tyre.tread || 0, wantTread) : null;
    q.lapsLeft = lapsLeft;
    q.treadLapsLeft = world.treadLapsLeft;
    q.pitLossLaps = plan.pitLossLaps;
    q.scripted = !!plan.scripted;
    return AiStrategy.pitNow(q) || "";
  }

  // ── THE TREAD, PRICED ON THE ROAD AHEAD ──
  // A RISING LAP-WIDE ARC (#14766). `gain[k]` is the seconds full wets beat inters by (negative while the road is only
  // damp) from the arc's start to k steps in; `heavyAt` the second the road wants full wets, null if it never does.
  // `slick` is the same table for full wets against slicks. Built once per arc, at the first wet read of it.
  // MAX_ARC_S bounds the tables: the arc length comes from outside (a host's plan, a dev hook).
  const MAX_ARC_S = 36000, RAMP_STEP = 2, rampMemo = new WeakMap();
  const lapWide = (arc) => !arc.w0s && Number.isFinite(arc.w0) && arc.dur > 0 && arc.dur <= MAX_ARC_S;
  function rampOf(arc) {
    let r = rampMemo.get(arc);
    if (r && r.to === arc.to && r.dur === arc.dur && r.w0 === arc.w0) return r;
    const end = arc.dur + 8 * WeatherArc.TAU_WET, n = Math.ceil(end / RAMP_STEP), gain = new Float64Array(n + 1), slick = new Float64Array(n + 1);
    let heavyAt = null;
    if (arc.w0 < TyreModel.RAIN && TyreModel.treadFor(null, WeatherArc.wetAt(arc, end)) === 2) {
      for (let k = 1; k <= n; k++) {
        const w = WeatherArc.wetAt(arc, (k - 0.5) * RAMP_STEP);
        gain[k] = gain[k - 1] + treadGainPerLap(1, 2, w) * RAMP_STEP;
        slick[k] = slick[k - 1] + treadGainPerLap(0, 2, w) * RAMP_STEP;
        if (heavyAt === null && TyreModel.treadFor(null, w) === 2) heavyAt = (k - 0.5) * RAMP_STEP;
      }
    }
    r = { to: arc.to, dur: arc.dur, w0: arc.w0, gain, slick, heavyAt };
    rampMemo.set(arc, r);
    return r;
  }
  /** A table read at `t` seconds. Past its end the road is settled, so the last step's rate holds; before the change
   *  starts (t < 0, a late MIXED start) the road is the one it starts from, so the first step's does. */
  function rampAt(table, t) {
    if (t < 0) return t / RAMP_STEP * table[1];
    const k = Math.max(0, Math.round(t / RAMP_STEP)), n = table.length - 1;
    return k <= n ? table[k] : table[n] + (k - n) * (table[n] - table[n - 1]);
  }
  /** Full wets fitted at `entry` beat inters to `finish`, and beat inters plus a second stop when the road floods.
   *  A car already on wets keeps them unless the slower laps until then cost more than the stop to swap. */
  function wetsNowPay(arc, tread, entry, finish, loss) {
    const r = rampOf(arc), g = r.gain;
    if (r.heavyAt === null) return false;
    const until = tread === 2 ? Math.min(r.heavyAt, finish) : r.heavyAt;
    const cheap = rampAt(g, Math.min(entry, until)) - rampAt(g, until) < loss;
    return cheap && (tread === 2 || rampAt(g, finish) > rampAt(g, entry));
  }
  // A DRYING LAP-WIDE ARC (#16437): the same kind of table for each change to a drier tread, and `slickAt`, the second
  // the road first wants slicks (null if it never does). null for an arc that is not drying.
  const dryMemo = new WeakMap();
  function dryOf(arc) {
    let r = dryMemo.get(arc);
    if (r && r.to === arc.to && r.dur === arc.dur && r.w0 === arc.w0) return r.dry;
    const n = Math.ceil((arc.dur + 8 * (arc.tauD || WeatherArc.TAU_DRY)) / RAMP_STEP), wet = (k) => WeatherArc.wetAt(arc, (k - 0.5) * RAMP_STEP);
    const table = (from, to) => {
      const gain = new Float64Array(n + 1);
      for (let k = 1; k <= n; k++) gain[k] = gain[k - 1] + treadGainPerLap(from, to, wet(k)) * RAMP_STEP;
      return gain;
    };
    let dry = null;
    if (wet(n) < arc.w0) {
      let k = 1;
      while (k <= n && TyreModel.treadFor(null, wet(k)) > 0) k++;
      dry = { interWet: table(2, 1), slickWet: table(2, 0), slickInter: table(1, 0), slickAt: k <= n ? (k - 0.5) * RAMP_STEP : null };
    }
    r = { to: arc.to, dur: arc.dur, w0: arc.w0, dry };
    dryMemo.set(arc, r);
    return dry;
  }
  /** The mean gain of a change to a drier tread over the `s` seconds left. Inters off wets are worth only what they add
   *  to the slicks that follow: a car that will stop for slicks anyway stays on its wets until then. */
  function dryGain(dry, from, to, t, s, loss) {
    const finish = t + s, over = (table, a) => rampAt(table, finish) - rampAt(table, a);
    if (to === 0) return over(from === 2 ? dry.slickWet : dry.slickInter, t) / s;
    const inters = over(dry.interWet, t), at = dry.slickAt;
    if (at === null || at >= finish) return inters / s;
    const swap = Math.max(t, at);
    return (inters + Math.max(0, over(dry.slickInter, swap) - loss) - Math.max(0, over(dry.slickWet, swap) - loss)) / s;
  }
  /** What a lap on `to` gains over `from`, for the payback test. Wets called ahead of the flood are paid back by the
   *  road to come, so they are priced on its mean over the laps left, once stopping this lap beats stopping next lap
   *  (wets beat slicks over the lap ahead). A drier tread on a drying road is priced on the road to come too. */
  function treadGain(c, world, from, to) {
    const wet = world.wetness, now = treadGainPerLap(from, to, wet), arc = world.arc, laps = world.treadLapsLeft;
    if (to < from && laps > 0 && arc && !arc.cell && lapWide(arc)) {
      const dry = dryOf(arc), lapS = c.lastLap > 0 ? c.lastLap : world.refLapS(), s = laps * lapS;
      return dry && s >= RAMP_STEP ? dryGain(dry, from, to, arc.t, s, (c.pitPlan.pitLossLaps || 0) * lapS) : now;
    }
    if (from !== 0 || to !== 2 || !arc || arc.cell || !(wet < TyreModel.RAIN) || !(laps > 0)) return now;
    const lapS = c.lastLap > 0 ? c.lastLap : world.refLapS(), s = laps * lapS, table = rampOf(arc).slick, here = rampAt(table, arc.t);
    return s >= RAMP_STEP && rampAt(table, arc.t + lapS) > here ? (rampAt(table, arc.t + s) - here) / s : now;
  }
  /** Can the arc change the road's own verdict `want`? A local shower is priced only off slicks. Lap-wide, a car
   *  already on inters keeps them until the road floods; one on wets must not swap back on the way up. */
  function looksAhead(c, arc, want) {
    if (want === 0 || !c || !c.tyre || !arc || typeof WeatherArc === "undefined") return false;
    const tread = c.tyre.tread || 0;
    if (arc.cell) return tread === 0 && !(arc.w0 >= 0.25) && !!WeatherArc.showerStopPays;
    return want === 1 && tread !== 1 && lapWide(arc) && !!WeatherArc.wetAt;
  }
  /** The tread to fit once looksAhead() says the arc matters; times on the arc's clock, `loss` one stop in seconds. */
  function treadAhead(arc, tread, want, entry, finish, loss, entryPaid) {
    if (arc.cell) return WeatherArc.showerStopPays(arc, want, entry, finish, loss, entryPaid) ? want : 0;
    return wetsNowPay(arc, tread, entry, finish, loss) ? 2 : want;
  }
  /** Does a set picked by hand stand against the automatic one? On its tread, or inters on a road that still wants
   *  inters where treadAhead would already fit wets. */
  function pickStands(selected, automatic, weather, wetness) {
    const s = selected.tread || 0, a = automatic.tread || 0;
    return s === a || (s === 1 && a === 2 && TyreModel.treadFor(weather, wetness) === 1);
  }

  return Object.freeze({ lapsRemaining, stopLap, replan, think, alignPlan, looksAhead, treadAhead, pickStands,
    // test-only pin, not API
    _t: Object.freeze({ pitCtx: _pitCtx }) });
})();
Object.freeze(AiPitWall);
