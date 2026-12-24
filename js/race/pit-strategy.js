/* Apex 26 — PIT STRATEGY (#7883 R10): the race state the stint planner reads and the weather call.
 * rivalsOf, wetLapsToStop, replan and think are AiPitWall (#7930 m6); this builds their world
 * record (persona, laps, flag, wetness, wanted tread, the field, tyre state, pit loss). The tyre own/pick half
 * (ownedTyres, pickFor, aiClassFor: the set a stop fits) moved here from PitLane (#9280).
 * PitLane.create(G) creates it with the lane reads it needs and puts its members on the
 * PitLane instance, so no caller changed. */
var PitStrategy = (function () {
  "use strict";

  const clamp = M4.clamp;
  const { STRAIGHT_V } = PitGeom;
  const _memoOf = new WeakMap();   // G → its newest PitStrategy's step memo: SimState "pitStep" reads stepMemo(G) (#10752)

  // A RISING LAP-WIDE ARC (#14766). `gain[k]` is the seconds full wets beat inters by (negative while the road is only
  // damp) from the arc's start to k steps in; `heavyAt` the second the road wants full wets, null if it never does.
  // One table per arc, built at the first wet read of it, so each car's price is two lookups.
  const RAMP_STEP = 2, rampMemo = new WeakMap();
  function rampOf(arc) {
    let r = rampMemo.get(arc);
    if (r && r.to === arc.to && r.dur === arc.dur && r.w0 === arc.w0) return r;
    const end = arc.dur + 8 * WeatherArc.TAU_WET, n = Math.ceil(end / RAMP_STEP), gain = new Float64Array(n + 1);
    let heavyAt = null, rate = 0;
    if (arc.w0 < TyreModel.RAIN && TyreModel.treadFor(null, WeatherArc.wetAt(arc, end)) === 2) {
      for (let k = 1; k <= n; k++) {
        const w = WeatherArc.wetAt(arc, (k - 0.5) * RAMP_STEP);
        rate = 1 / Math.sqrt(TyreModel.weatherGrip(1, w)) - 1 / Math.sqrt(TyreModel.weatherGrip(2, w));
        gain[k] = gain[k - 1] + rate * RAMP_STEP;
        if (heavyAt === null && TyreModel.treadFor(null, w) === 2) heavyAt = (k - 0.5) * RAMP_STEP;
      }
    }
    r = { to: arc.to, dur: arc.dur, w0: arc.w0, gain, heavyAt, rate };   // past the table the road is settled: `rate` holds
    rampMemo.set(arc, r);
    return r;
  }
  /** Full wets fitted at `entry` beat inters to `finish`, and beat inters plus a second stop when the road floods. */
  function wetsNowPay(arc, entry, finish, loss) {
    const r = rampOf(arc);
    if (r.heavyAt === null) return false;
    const at = (t) => { const k = Math.max(0, Math.round(t / RAMP_STEP)), n = r.gain.length - 1; return k <= n ? r.gain[k] : r.gain[n] + (k - n) * RAMP_STEP * r.rate; };
    return at(finish) > at(entry) && at(Math.min(entry, r.heavyAt)) - at(r.heavyAt) < loss;
  }

  /** `lane`: the PitLane instance's own reads and writes this half calls (all hoisted declarations there). */
  function create(G, lane) {
    const { z, enabled, limit, estimate, nextFor, nextSlot, refreshAiNext, setNext, arm, toEntry, toService, cautionLevel } = lane;
    // ── STRATEGY ─────────────────────────────────────────────────────────────
    // The plan is AiDrive's (AiStrategy.stintPlan); here is the race state it needs and the state its decisions
    // write, beside the pit state machine rather than in game.js (ratcheted, and this is not game-loop work).

    /** The lap the pit loss (in laps, so a costlier lane really sees fewer stops) is measured against.
     *  `G.referencePole()` is the curvature-integrated lap (Quali.lapTime), so it knows Monaco from Monza; a flat
     *  `total / (0.55·vTop)` runs 2 % long at Monaco and 16 % at Spa, always making a stop look cheap. Race pace
     *  is a few per cent off pole (fuel, tyres, no tow): 1.03 puts Bahrain at 123.9 s against a measured 124.1.
     *  Falls back to that flat estimate where no pole model is wired. */
    const RACE_PACE = 1.03;
    function referenceLapS() { return stepRead(4, "refLap", referenceLapLive); }   // per step: every lap-1 AI asks (#10752)
    function referenceLapLive() {
      const pole = G.referencePole ? G.referencePole() : 0;
      if (pole > 0) return pole * RACE_PACE;
      const t = G.track;
      return t && t.total > 0 ? t.total / Math.max(1, G.vTop() * 0.6) : 100;
    }

    /** The planner's class for a dry HUD letter (S/M/H), else null. A catalog
     *  set is not an AI_CLASS key, but its letter is its class (codeForLife). */
    const CLASS_OF_CODE = { S: "soft", M: "medium", H: "hard" };
    function classOfCode(code) { return CLASS_OF_CODE[code] || null; }

    function planFor(roll, player, laps, car) {
      const zz = z();
      if (!zz) return null;
      // ONE loss, the same one the STRATEGY row shows. A second formula here
      // priced a stop at 7.3 s while the player was told 9.0 and the race
      // charged 15.0 — measured, docs/research/PIT-NEXT-STEPS-2026-09.md §4f.
      const loss = lossS();
      const n = laps > 0 ? laps : G.lapsTarget;
      const lapRefS = referenceLapS();
      const pitLossLaps = clamp(loss / Math.max(1, lapRefS), 0.02, 0.9);
      // THE PLAYER'S plan is a REFERENCE — the plan the pit wall would run —
      // never executed (think() keeps its human guard): it honours the stop
      // count the STRATEGY row pinned for this circuit, if any.
      const pin = player ? pinnedStops() : null;
      // …and it starts on THE SET THE PLAYER IS ON. With no `start` every player
      // got one plan whatever was fitted — "hard, BOX L11" for a hypersoft that
      // is gone by lap 4 — and its two-compound guarantee was about a tyre the
      // car was not on. A wet set or no car: the planner picks, as before.
      const rec = player && car ? (G.tyres && G.tyres.startRecord ? G.tyres.startRecord(car, TyreModel.treadFor(G.raceWeather, G.trackWetness && G.trackWetness())) : TyreModel.startRecord(car)) : null;   // what gridUp is about to fit (c.tyre is last race's): the weather's tread on a wet grid (#5251)
      const start = rec && !(rec.tread > 0) ? classOfCode(rec.code) : null;
      // An AI's taste is its roll widened by its temper (AiStrategy.tasteRoll):
      // a rookie gambles, a veteran runs the book. Kept on the plan, so the
      // lap-by-lap re-cut keeps the same driver's taste.
      if (!player && car && AiStrategy.tasteRoll) roll = AiStrategy.tasteRoll(roll, car);
      const plan = AiStrategy.stintPlan({
        laps: n,
        lifeLaps: (cls) => G.tyres.planLaps(TyreModel.AI_CLASS[cls].life, n),
        pitLossLaps, roll, stops: pin, twoCompound: twoCompoundRule(n),
        start: start || undefined,
        firstLife: start && Number.isFinite(rec.life) ? G.tyres.planLaps(rec.life, n) : undefined,
      });
      if (plan) { plan.pitLossLaps = pitLossLaps; plan.pin = pin; plan.roll = roll; }
      return plan;
    }
    /** FIA 2026 SR B6.3.6: a DRY *Race* uses two dry compounds. Not below TWO_COMPOUND_MIN_LAPS (the game's
     *  3-7 lap races would be one forced stop and nothing else), never in a SPRINT (the article names the Race
     *  only; a real Sprint from the Data Hub too, #14471). The PLAYER is held to it: endRace disqualifies a car that ran one dry compound
     *  (js/race/sporting-regs.js); compoundDue() is the engineer's warning with COMPOUND_WARN_LAPS left. Armed
     *  practice and a free-play DUEL are exempt (#5775 R2): SessionKind's compoundRule (js/race/session-kind.js),
     *  which endRace's cmpOn reaches through twoCompoundApplies(). Only where a stop is possible (enabled()). */
    const TWO_COMPOUND_MIN_LAPS = 8;
    function twoCompoundRule(laps) {
      return laps >= TWO_COMPOUND_MIN_LAPS
        && TyreModel.treadFor(G.raceWeather, G.trackWetness && G.trackWetness()) === 0
        && SessionKind.read(G).compoundRule;
    }
    const COMPOUND_WARN_LAPS = 5;
    function twoCompoundApplies() { return enabled() && twoCompoundRule(G.lapsTarget); }
    // #9139 H1: endRace judges B6.3.6 on game.js's cmpAtFlag, the live rule the step the first car flags. Once a
    // flag is out this reads the rule latched at its first read here (a cache that clears whenever no flag is out),
    // and on a car's final lap it holds the rule once it bound, so the owed arm and compoundDue read what the
    // verdict will. Callers reach it only in the final laps: the flag test is a field scan outside a step.
    const _cmp = { latch: null, held: new WeakSet() };
    function compoundRuleFor(c) {
      const live = twoCompoundApplies();
      if (!flagNow()) _cmp.latch = null; else if (_cmp.latch === null) _cmp.latch = live;
      if (_cmp.latch !== null) return _cmp.latch;
      if (!(G.lapsTarget > 0) || (c.lap || 0) < G.lapsTarget) { _cmp.held.delete(c); return live; }
      if (live) _cmp.held.add(c); return live || _cmp.held.has(c);
    }
    /** Racing laps still owed including the lap the car is ON: `c.lap` counts S/F crossings (grid 0; the winner
     *  flags at lapsTarget+1). lapsTarget - lap was one short of the flag; think's fits guard adds this lap only
     *  when a stop is pulled forward of the plan. */
    function lapsToFlag(c) { return Math.max(0, (G.lapsTarget || 0) - ((c && c.lap) || 0) + 1); }
    /** The player still owes the second compound with the race nearly run. */
    function owesCompound(c) {
      // The log is the cheap half: a car that has already run two drys (or a
      // boot with no SportingRegs) must not sample the flag or the weather.
      return !!c && typeof SportingRegs !== "undefined" && SportingRegs.compoundShort(c.tyreLog) && compoundRuleFor(c);
    }
    function compoundDue(c) {
      if (!c || typeof SportingRegs === "undefined" || lapsToFlag(c) > COMPOUND_WARN_LAPS) return false;
      return compoundRuleFor(c) && SportingRegs.compoundShort(c.tyreLog);
    }
    /** The STRATEGY row's pin for this circuit: a stop count, or null for AUTO. */
    function pinnedStops(id) { return typeof GameStore === "undefined" ? null : GameStore.pitPlan.get(G, id); }
    function setPinnedStops(v, id) { if (typeof GameStore !== "undefined") GameStore.pitPlan.set(G, v, id); }
    /** The lane's net cost in seconds at racing speed — the number that makes
     *  a 2-stop at Monaco read as the mistake it is. `estimate` refines it
     *  under a caution; this is the plain figure the STRATEGY row shows. */
    // The limiter bleeds speed at BRAKE * 0.5 (game.js CAUTION_BRAKE), not full BRAKE: price the brake-down at that rate.
    const LIMITER_BRAKE = 0.5;
    function lossS() { return lossAt(STRAIGHT_V); }
    /** …at a given fraction of the envelope for the road outside the lane, so
     *  the caution estimate is the SAME formula at a slower road rather than a
     *  third copy of it (there were three, all different, all under). */
    function lossAt(roadFrac) {
      const zz = z();
      if (!zz) return 0;
      // THE WHOLE COMPLEX IS DRIVEN AT THE LIMIT, not just the lane: game.js
      // clamps the entry road and the exit road off the same number. Counting
      // only `lenM` charged Bahrain 256 m where the car is actually slow for
      // 406, and the planner then bought stops it could not afford.
      const p = G.track && G.track.pit;
      const slowM = p && !p.painted ? p.lenM + p.entryRoadM + p.exitRoadM : zz.lenM;
      // On track that span is taken at PIT-STRAIGHT speed. The lap average is
      // the wrong reference — the pit straight is one of the fastest parts of
      // any circuit, and using the average understates what the lane costs.
      const straight = Math.max(1, G.vTop() * roadFrac);
      // …and the stop also costs the brake down to the limit and the drive back
      // up, which happen OUTSIDE the span. Lost time for a speed change is
      // (v1-v2)^2 / (2*v1) per unit of accel, both ways.
      const aUp = G.aTop ? Math.max(1, G.aTop()) : 12, aDn = G.BRAKE ? Math.max(1, G.BRAKE * LIMITER_BRAKE) : 35;
      const dv = Math.max(0, straight - Math.max(1, limit()));
      const swing = (dv * dv) / (2 * straight) * (1 / aUp + 1 / aDn);
      return Math.max(zz.boxS, slowM / Math.max(1, limit()) + zz.boxS - slowM / straight + swing);
    }

    /** The player's plan, read for the HUD: the stops, the next box lap and
     *  how the race stands against it. Pure of the DOM; hud.js paints it. */
    function planInfo(c, readouts) {
      const plan = c && c.pitPlan;
      if (!plan || !enabled()) return null;
      // In the box before the fit pitStops already counts THIS stop (PitLane nextSlot, which nextCode reads): same shift here.
      const done = (c.pitStops || 0) - (c.pitState === "box" && !c.pitFitted && c.pitStops > 0 ? 1 : 0), lap = c.lap || 0, stops = plan.stops || 0;
      const next = plan.lapsAt[done], code = nextCode(c);
      const label = stops ? stops + "-STOP" : "NO STOP";
      if (next == null) return { text: "PLAN " + label + (stops ? " · DONE" : ""), state: "", stops, next: null, lapsToStop: null, code };
      const lapsToStop = next - lap;
      let est = null;
      const lvl = cautionLevel(); // #11847 P1: no per-tick cautionInfo alloc; green (0) is never a window
      if (lvl && AiStrategy.cautionWindow(lvl)) {
        // Optional synchronous HUD-tick reads; null is a computed result.
        if (readouts && readouts.player === c) {
          if (readouts.estimate === undefined) readouts.estimate = estimate(c);
          est = readouts.estimate;
        } else est = estimate(c);
      }
      const busy = !!c.pitArmed || (c.pitState && c.pitState !== "none");
      let state = "", text = "PLAN " + label + " · BOX L" + next + (code ? " " + code : "");
      if (busy) state = "";
      else if (est && est.marginS > 0 && lapsToStop <= AiStrategy.STRAT.CAUTION_REACH) {
        state = "cheap";
        const loss = est.lossS != null ? Math.round(est.lossS) : null;
        text = "CHEAPER STOP" + (loss != null ? " · ~" + loss + "s" : "") + " · BOX NOW" + (code ? " " + code : "");
      }
      else if (lapsToStop <= 0) { state = "now"; text = "BOX BOX BOX" + (code ? " · " + code : ""); }
      else if (lapsToStop === 1) { state = "soon"; text = "BOX NEXT LAP" + (code ? " · " + code : ""); }
      return { text, state, stops, next, lapsToStop, code };
    }
    /** The letter the next stop fits. For the local car that is what the crew
     *  WILL fit (nextFor — a selection, or AUTO's pick, which honours the plan
     *  and the two-compound rule); the plan's own letter otherwise. The HUD
     *  said "BOX L12 H" while AUTO bolted on an M. */
    function nextCode(c) {
      const plan = c && c.pitPlan;
      if (c && c.local) { const r = nextFor(c); if (r && r.code) return r.code; }
      const cls = plan && plan.seq ? nextSlot(c, plan) : null;
      return cls && TyreModel.AI_CLASS[cls] ? TyreModel.AI_CLASS[cls].code : "";
    }
    /** A rival's window, for the gap chips: "IN" while it is stopping, "P<lap>"
     *  when its planned stop is within three laps, else "". */
    function windowOf(o) {
      if (!o || !o.pitPlan) return "";
      if (o.pitState && o.pitState !== "none") return "IN";
      const n = o.pitPlan.lapsAt[o.pitStops || 0];
      if (n == null) return "";
      const d = n - (o.lap || 0);
      return d >= 0 && d <= 3 ? "P" + n : "";
    }
    /** Re-cut the plan. The decision lives in AiPitWall; this builds its world record. */
    function replan(c) {
      const plan = c.pitPlan, zz = z();
      if (!plan || !zz || !G.tyres || !c.tyre) return false;   // AiStrategy is FULL, as planFor reads it
      return AiPitWall.replan(c, {
        persona: c.human ? "player" : "ai",
        wantTread: recommendedTread(c),
        laps: G.lapsTarget,
        tyres: G.tyres,
        nextTyre: (car) => nextFor(car) || car.tyre,
        compoundRule: (n) => twoCompoundRule(n),
        announce: (line) => { if (G.announce) G.announce(line, 2.2, "info"); },
      });
    }
    // RaceControl.flagOut(G.cars) once per step, not once per AI (perf plan C-2:
    // 21 scans of the field a step). game.js brackets its car loop with
    // stepBegin/stepEnd; nothing inside that loop finishes or retires a car
    // (finishes settle in settleLineStep after it), so every think() in it reads
    // the same answer. Outside the bracket (tests, dev hooks) it scans live.
    // ONE record, owned by SimState's "pitStep" part (js/core/sim-state.js, #10752) through stepMemo(G).
    const blankStep = () => ({ flag: false, reads: 0, flagOut: false, caution: 0, tread: 0, wetLast: NaN, refLap: 0 });
    let _sm = blankStep();
    function stepBegin() { _sm.flag = true; _sm.reads = 0; }
    function stepEnd() { _sm.flag = false; _sm.reads = 0; }
    _memoOf.set(G, { capture: () => Object.assign({}, _sm), restore: (d) => { _sm = Object.assign(blankStep(), d, { flag: false, reads: 0 }); },
      clear: () => { _sm = blankStep(); } });
    /** One read per step inside the bracket (`bit` marks `key` read: 1 caution, 2 tread, 4 reference lap, 8 flag). */
    function stepRead(bit, key, live) {
      if (_sm.flag && (_sm.reads & bit)) return _sm[key];
      const out = live();
      if (_sm.flag) { _sm[key] = out; _sm.reads |= bit; }
      return out;
    }
    const flagLive = () => typeof RaceControl !== "undefined" && RaceControl.flagOut(G.cars);
    function flagNow() { return stepRead(8, "flagOut", flagLive); }
    // Weather and caution tick before the car loop. Read lazily so human,
    // finished and red-flag guards keep their short-circuits; dev calls stay live.
    function cautionNow() { return stepRead(1, "caution", cautionLevel); }
    const treadLive = () => TyreModel.treadFor(G.raceWeather, _sm.wetLast = G.trackWetness && G.trackWetness());
    function treadNow() { return stepRead(2, "tread", treadLive); }
    /** The same weather recommendation for the pit wall, auto fit and HUD. The road's own verdict, except where the
     *  arc makes it a wasted stop: a local shower that will not pay, or inters on a road about to want full wets. */
    function recommendedTread(c) {
      const want = treadNow();
      if (want === 0 || !c || !c.tyre) return want;
      const arc = G.weatherArc;
      if (!arc || typeof WeatherArc === "undefined") return want;
      const tread = c.tyre.tread || 0, shower = !!arc.cell;
      // A shower is priced only off slicks. A car already on inters keeps them until the road floods; one on wets
      // must not swap back to inters on the way up.
      if (shower ? tread > 0 || arc.w0 >= 0.25 || !WeatherArc.showerStopPays
        : want !== 1 || tread === 1 || arc.w0s || !Number.isFinite(arc.w0) || !(arc.dur > 0) || !WeatherArc.wetAt) return want;
      if (!z()) return want;
      const lapS = c.lastLap > 0 ? c.lastLap : referenceLapS();
      const trackM = G.track.total;
      const progress = c.lap >= 1 ? clamp(c.s / trackM, 0, 1) : 0;
      const finish = arc.t + Math.max(0, lapsToFlag(c) - progress) * lapS;
      const entryPaid = c.pitState === "lane" || c.pitState === "box";
      const entry = arc.t + (entryPaid && !shower ? 0 : toEntry(c)) / trackM * lapS;
      if (!shower) return wetsNowPay(arc, entry, finish, lossS()) ? 2 : want;
      return WeatherArc.showerStopPays(arc, want, entry, finish, lossS(), entryPaid) ? want : 0;
    }
    const aiWorld = { persona: "ai", laps: 0, flagOut: false, flyingOwns: false, caution: 0, wantTread: 0, wetness: 0,
      track: null, cars: null, isOut: (o) => RaceControl.isOut(o), tyres: null, treadLapsLeft: null };
    function think(c) {
      const plan = c && c.pitPlan;
      if (c && c.pitNext && !c.human && !c.local) refreshAiNext(c);   // armed, before the early return below
      // A HUMAN's plan is advice (planFor): nothing here ever arms it.
      if (!plan || c.human || c.pitArmed || (c.pitState && c.pitState !== "none")) return "";
      // The flying-start run-up hands the player's car to the AI for a few
      // seconds (js/race/flying-start.js); its plan is still the player's.
      if (G.flyingStart && G.flyingStart.owns(c)) return "";
      // Once the leader takes the flag, even lapped cars stop pitting — unless
      // this car still owes its second dry compound. pit-lane.js keeps that arm;
      // a late red flag clears it, and think() has to put it back (B6.3.6, #10867).
      const lastLap = (G.lapsTarget > 0 && (c.lap || 0) >= G.lapsTarget) || flagNow();
      if (lastLap && !owesCompound(c)) return "";
      // A red flag (4) is not a pit window: the field is held and the restart clears arms.
      if (cautionNow() >= 4) return "";
      const wantTread = recommendedTread(c);
      const wrongTread = !!c.tyre && (c.tyre.tread || 0) !== wantTread;
      const w = aiWorld;   // one scratch record refilled per call: think() only reads it, nothing keeps it (#9440)
      w.laps = G.lapsTarget; w.caution = cautionNow(); w.wantTread = wantTread; w.wetness = _sm.wetLast;
      w.track = G.track; w.cars = G.cars; w.tyres = G.tyres;
      const trackM = w.track && w.track.total;
      w.treadLapsLeft = wrongTread && trackM > 0
        ? Math.max(0, lapsToFlag(c) - (clamp(c.s, 0, trackM) + (toService ? toService(c) : 0)) / trackM) : null;
      let why = AiPitWall.think(c, w);
      // The wall's own final-lap guard is outside this file. The owed stop still
      // has to re-arm: the restart cleared it, and missing it is a DSQ.
      if (!why && lastLap && owesCompound(c) && !plan.scripted) why = "plan";
      if (!why) return "";
      const want = aiClassFor(c, wantTread, wrongTread);
      arm(c, true);
      setNext(c, G.tyres.classRecord(want));
      c.pitWhy = why;
      if (why === "cover" || why === "undercut") c._rivalStop = true;
      return why;
    }

    // ── ALLOCATION ───────────────────────────────────────────────────────────
    // Career purchases determine which compounds the player can fit at a stop.
    // Quick races allow the whole catalogue.

    /** The tyre rows this car may fit: everything, or what career says it owns. */
    let tyreCat;   // the catalog row never moves after load: one find per session
    function ownedTyres() {
      const cat = tyreCat || (tyreCat = Parts.CATALOG.find(function (x) { return x.id === "tyres"; }));
      const opts = (cat && cat.options) || [];
      const team = G.player && G.player.team;
      // Career.owned() is null outside a career, and null for another team's
      // car, so this is already the quick-race answer: every row is available.
      const own = team && typeof Career !== "undefined" && Career.owned
        ? Career.owned(team.id) : null;
      return own ? opts.filter(function (o) { return own.has(o.id); }) : opts;
    }

    // The HUD calls pickFor at 10 Hz through planInfo → nextCode → nextFor.
    // Rebuild records only when ownership or the tyre model changes. Cache
    // each car's pick separately. Fitting stores the shared record read-only.
    const recMemo = { tyres: null, rows: null, recs: null }, pickMemo = new WeakMap();
    function ownedRecords(tyres) {
      const rows = ownedTyres(), m = recMemo;
      let same = m.tyres === tyres && !!m.rows && m.rows.length === rows.length;
      for (let i = 0; same && i < rows.length; i++) same = m.rows[i] === rows[i];
      if (!same) { m.tyres = tyres; m.rows = rows.slice(); m.recs = rows.map(function (o) { return tyres.optionRecord(o); }); }
      return m.recs;
    }
    /** The set a stop should fit for this car — a TyreModel record, or null. */
    function pickFor(c) {
      const tyres = G.tyres;
      if (!tyres || !c) return null;
      const want = recommendedTread(c);
      const list = ownedRecords(tyres), log = c.tyreLog;
      const rule = want === 0 && twoCompoundApplies() && typeof SportingRegs !== "undefined";
      // pitStops already counts this box; until fitting, it is THIS stint.
      const plan = c.pitPlan, cls = plan && plan.seq ? nextSlot(c, plan) : null;
      const lapsLeft = Math.max(1, lapsToFlag(c));
      // Pack matching treads into the 53 exact integer bits of a Number.
      // Multiply to shift without truncating the mask to 32 bits.
      let mask = 0, candidates = 0;
      for (const r of list) {
        if ((r.tread || 0) !== want) continue;
        if (++candidates > 53) break;   // beyond a bit per candidate, pick uncached
        mask = mask * 2 + (tyres.planLaps(r.life, G.lapsTarget) >= lapsLeft ? 1 : 0);
      }
      const logLen = rule && log ? log.length : -1, logLast = logLen > 0 ? log[logLen - 1] && log[logLen - 1].code : null;
      let m = pickMemo.get(c);
      if (m && candidates <= 53 && m.recs === list && m.want === want && m.rule === rule && m.log === log && m.logLen === logLen
        && m.logLast === logLast && m.cls === cls && m.mask === mask) return m.out;
      const out = pickUncached(c, tyres, want, list, rule, log, cls, lapsLeft);
      if (!m) pickMemo.set(c, m = {});
      m.recs = list; m.want = want; m.rule = rule; m.log = log; m.logLen = logLen; m.logLast = logLast; m.cls = cls; m.mask = mask; m.out = out;
      return out;
    }
    function pickUncached(c, tyres, want, list, rule, log, cls, lapsLeft) {
      // TREAD FIRST, and it is not a preference. The wrong tread costs whole
      // seconds a lap and no compound choice makes that up. A career save that
      // owns no wet tyre still gets one, from the class ladder: the alternative
      // is a player who literally cannot respond to the weather, which is the
      // "no recourse" docs/PHYSICS.md warned about, reintroduced by an economy.
      let right = list.filter(function (r) { return (r.tread || 0) === want; });
      if (!right.length) {
        const tc = TyreModel.classForTread(want);
        return tc ? tyres.classRecord(tc) : (list[0] || null);
      }
      // THE RULE BEFORE THE STOPWATCH. A car that still owes its second dry
      // compound must not be refitted with the letter it has run: "the fastest
      // set that reaches the flag" picked a Super Soft off a Soft — "S" twice —
      // and endRace disqualified the player for obeying AUTO. Only when a set
      // of another letter is owned; a garage of one letter cannot comply.
      if (rule && SportingRegs.compoundShort(log)) {
        const ran = new Set((log || []).map(function (e) { return e && e.code; }));
        const fresh = right.filter(function (r) { return !ran.has(r.code); });
        if (fresh.length) right = fresh;
      }
      // …and THE PLAN'S LETTER, when it names one: the HUD and the engineer say
      // "BOX L12 H", so the crew fits an H unless the rule above forbids it.
      const code = cls && TyreModel.AI_CLASS[cls] ? TyreModel.AI_CLASS[cls].code : null;
      const planned = code ? right.filter(function (r) { return r.code === code; }) : [];
      if (planned.length) right = planned;
      // Then the strategist's rule: the FASTEST set that still reaches the
      // flag. Softer is faster and shorter-lived, so among the sets that go the
      // distance take the shortest-lived one; if nothing reaches, take the set
      // that gets closest and accept that there is another stop coming.
      const lasts = right.filter(function (r) {
        return tyres.planLaps(r.life, G.lapsTarget) >= lapsLeft;
      });
      const pool = lasts.length ? lasts : right;
      return pool.reduce(function (best, r) {
        if (!best) return r;
        return lasts.length ? (r.life < best.life ? r : best)
                            : (r.life > best.life ? r : best);
      }, null);
    }

    /** The AI class a stop fits. A weather stop fits what the WEATHER wants; any
     *  other stop follows the plan. Without the first branch a car pits, fits
     *  another slick, is still wrong, and pits again — a stop every lap. */
    function aiClassFor(c, wantTread, wrongTread) {
      const wetCls = TyreModel.classForTread(wantTread);
      const lifeLaps = (cls) => G.tyres.planLaps(TyreModel.AI_CLASS[cls].life, G.lapsTarget);
      const lapsLeft = Math.max(1, lapsToFlag(c));
      // In the box before the fit pitStops already counts THIS stop (pickFor / nextCode's own slot).
      const plan = c.pitPlan, planned = plan && plan.seq ? nextSlot(c, plan) : null;
      // A scripted wet slot can outlast the rain. Fit legal slicks if the road has dried by service.
      if (wetCls) return wetCls;
      if (!wrongTread && planned && !TyreModel.AI_CLASS[planned]?.tread) return planned;
      const dry = AiStrategy.compoundFor(lapsLeft, lifeLaps);
      if (planned && classOfCode(c.tyre?.code) === dry && owesCompound(c)) return dry === "medium" ? "hard" : "medium";
      return dry;
    }

    return { referenceLapS, planFor, twoCompoundRule, twoCompoundApplies, lapsToFlag, owesCompound, compoundDue,
             pinnedStops, setPinnedStops, lossS, lossAt, planInfo, nextCode, windowOf, replan,
             stepBegin, stepEnd, flagNow, recommendedTread, think, ownedTyres, ownedRecords, pickFor, aiClassFor };
  }

  return Object.freeze({ create, stepMemo: (G) => _memoOf.get(G) || null });
})();
