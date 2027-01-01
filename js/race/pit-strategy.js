/* Apex 26 — PIT STRATEGY (#7883 R10): the race state the stint planner reads and the weather call.
 * rivalsOf, wetLapsToStop, replan and think are AiPitWall (#7930 m6); this builds their world
 * record (persona, laps, flag, wetness, wanted tread, the field, tyre state, pit loss). The tyre own/pick half
 * (ownedTyres, pickFor, aiClassFor: the set a stop fits) moved here from PitLane (#9280).
 * PitLane.create(G) creates it with the lane reads it needs and puts its members on the
 * PitLane instance, so no caller changed. */
var PitStrategy = (function () {
  "use strict";

  const clamp = M4.clamp;
  const { STRAIGHT_V, BOX_BRAKE } = PitGeom;
  const _memoOf = new WeakMap();   // G → its newest PitStrategy's step memo: SimState "pitStep" reads stepMemo(G) (#10752)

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

    /** The planner's class for a dry HUD letter (S/M/H), else null. A catalog set is not an AI_CLASS key, but its letter is its class (codeForLife). */
    const CLASS_OF_CODE = { S: "soft", M: "medium", H: "hard" };
    function classOfCode(code) { return CLASS_OF_CODE[code] || null; }

    function planFor(roll, player, laps, car) {
      const zz = z();
      if (!zz) return null;
      // ONE loss, the same one the STRATEGY row shows: a second formula here priced a stop at 7.3 s while the
      // player was told 9.0 and the race charged 15.0 (measured, docs/research/PIT-NEXT-STEPS-2026-09.md §4f).
      const loss = lossS();
      const n = laps > 0 ? laps : G.lapsTarget;
      const lapRefS = referenceLapS();
      const pitLossLaps = clamp(loss / Math.max(1, lapRefS), 0.02, 0.9);
      // THE PLAYER'S plan is a REFERENCE, the plan the pit wall would run, never executed (think() keeps its human
      // guard): it honours the stop count the STRATEGY row pinned for this circuit, if any.
      const pin = player ? pinnedStops() : null;
      // …and it starts on THE SET THE PLAYER IS ON. With no `start` every player got one plan whatever was fitted
      // ("hard, BOX L11" for a hypersoft gone by lap 4), and its two-compound guarantee was about a tyre the car
      // was not on. A wet set or no car: the planner picks, as before.
      const rec = player && car ? (G.tyres && G.tyres.startRecord ? G.tyres.startRecord(car, TyreModel.treadFor(G.raceWeather, G.trackWetness && G.trackWetness())) : TyreModel.startRecord(car)) : null;   // what gridUp is about to fit (c.tyre is last race's): the weather's tread on a wet grid (#5251)
      const start = rec && !(rec.tread > 0) ? classOfCode(rec.code) : null;
      // An AI's taste is its roll widened by its temper (AiStrategy.tasteRoll): a rookie gambles, a veteran runs
      // the book. Kept on the plan, so the lap-by-lap re-cut keeps the same driver's taste.
      if (!player && car && AiStrategy.tasteRoll) roll = AiStrategy.tasteRoll(roll, car);
      const plan = AiStrategy.stintPlan({
        laps: n,
        // The player fits CATALOGUE sets (medium 0.88), an AI its class (0.74): each plan on its own lives.
        lifeLaps: (cls) => G.tyres.planLaps((player && catalogueLife(cls)) || TyreModel.AI_CLASS[cls].life, n),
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
     *  which endRace's cmpOn reaches through twoCompoundApplies(). Never in a friend race (#16372). Only where a stop is possible (enabled()). */
    const TWO_COMPOUND_MIN_LAPS = 8;
    function twoCompoundRule(laps) {
      return laps >= TWO_COMPOUND_MIN_LAPS
        && TyreModel.treadFor(G.raceWeather, G.trackWetness && G.trackWetness()) === 0
        && SessionKind.read(G).compoundRule && !G.netPlay?.friendRace?.();
    }
    const COMPOUND_WARN_LAPS = 5;
    function twoCompoundApplies() { return enabled() && twoCompoundRule(G.lapsTarget); }
    // #9139 H1: endRace cmpAtFlag latch; flag scan clears when green; final lap holds the rule the verdict will use.
    const _cmp = { latch: null, held: new WeakSet() };
    function compoundRuleFor(c) {
      const live = twoCompoundApplies();
      if (!flagNow()) _cmp.latch = null; else if (_cmp.latch === null) _cmp.latch = live;
      if (_cmp.latch !== null) return _cmp.latch;
      if (!(G.lapsTarget > 0) || (c.lap || 0) < G.lapsTarget) { _cmp.held.delete(c); return live; }
      if (live) _cmp.held.add(c); return live || _cmp.held.has(c);
    }
    /** Racing laps still owed including the lap the car is ON: `c.lap` counts S/F crossings (grid 0; the winner
     *  flags at lapsTarget+1). A lapped car's count ends at its first crossing after the leader's flag (AiPitWall.lapsRemaining, #16068). */
    function lapsToFlag(c) { return c ? AiPitWall.lapsRemaining(c, G.lapsTarget, G.ranked && G.ranked[0], G.track && G.track.total) : 0; }
    /** The player still owes the second compound with the race nearly run. */
    function owesCompound(c) {
      // The log is the cheap half: a car that has already run two drys (or a boot with no SportingRegs) must not sample the flag or the weather.
      return !!c && typeof SportingRegs !== "undefined" && SportingRegs.compoundShort(c.tyreLog) && compoundRuleFor(c);
    }
    function compoundDue(c) {
      if (!c || typeof SportingRegs === "undefined" || lapsToFlag(c) > COMPOUND_WARN_LAPS) return false;
      return compoundRuleFor(c) && SportingRegs.compoundShort(c.tyreLog);
    }
    /** The STRATEGY row's pin for this circuit: a stop count, or null for AUTO. */
    function pinnedStops(id) { return typeof GameStore === "undefined" ? null : GameStore.pitPlan.get(G, id); }
    function setPinnedStops(v, id) { if (typeof GameStore !== "undefined") GameStore.pitPlan.set(G, v, id); }
    /** The lane's net cost in seconds at racing speed, the figure the STRATEGY row shows; `estimate` refines it under a
     *  caution. The limiter bleeds speed at BRAKE * 0.5 (game.js CAUTION_BRAKE): the brake-down is priced at that rate. */
    const LIMITER_BRAKE = 0.5;
    /** What a wet road leaves of the brakes on the tread it calls for (game.js wetBr), 1 in the dry; 0.05 steps, so a drying road re-walks rarely. */
    const wetBrake = (w = Math.round((G.trackWetness ? G.trackWetness() : 0) * 20) / 20) => w > 0 ? TyreModel.tractionMul(TyreModel.weatherGrip(TyreModel.treadFor(G.raceWeather, w), w, G.raceWeather), w, 0) : 1;
    function lossS() { return stepRead(16, "loss", lossAt); }   // takes no car: one price per step
    /** THE ROAD THE CAR WOULD BE ON INSTEAD, walked once per track, pace and `frac` from LEAD_M before the slow span to LEAD_M past it with the AI's
     *  own corner speeds, a pull fading as 1 - v/vTop, and full braking: `v` where the span starts, `spanS` the seconds staying out takes over it,
     *  `climbS` what a car leaving it at the limit then loses. A caution caps it at `frac` of the envelope, and with no corner model (stubs) it is a
     *  flat `frac`. Prices the stop only: no car's speed, force or steering reads it (docs/PHYSICS.md §Curvature channels). */
    const ROAD_STEP = 8, LEAD_M = 1200;
    const _road = { t: null, vT: 0, aUp: 0, lim: 0, brake: 0, slowM: 0, by: new Map() };
    function roadWalk(from, slowM, frac, vT, aUp, lim, wet) {
      const t = G.track, brake = (G.BRAKE || 35) * wet, m = _road;
      if (!m.t || m.t.deref() !== t || m.vT !== vT || m.aUp !== aUp || m.lim !== lim || m.brake !== brake || m.slowM !== slowM) {
        m.t = t ? new WeakRef(t) : null; m.vT = vT; m.aUp = aUp; m.lim = lim; m.brake = brake; m.slowM = slowM; m.by.clear();   // weak: never pins the track
      }
      return m.by.get(frac) || walkRoad(t, brake, from, slowM, frac, vT, aUp, lim);
    }
    function walkRoad(t, brake, from, slowM, frac, vT, aUp, lim) {   // the miss path, apart: its closures cost a hit nothing
      const L = t && t.total > 0 ? t.total : 1, corners = t && G.LAT_MAX > 0 && !!G.pace, top = corners && frac >= STRAIGHT_V ? vT : vT * frac;
      const n = Math.round((2 * LEAD_M + slowM) / ROAD_STEP), i0 = Math.round(LEAD_M / ROAD_STEP), i1 = Math.round((LEAD_M + slowM) / ROAD_STEP);
      const caps = Float64Array.from({ length: n }, (_, i) => corners ? Math.min(top,
        AiDrive.cornerSpeed(Math.abs(Tracks.curvature(t, M4.wrapMod(from - LEAD_M + i * ROAD_STEP, L))), G.LAT_MAX, G.pace.k, PhysicsConsts.VMAX)) : top);
      const drive = (at, v0) => {
        const v = caps.slice(); v[at] = Math.min(v0, v[at]);
        for (let i = at; i < n - 1; i++) v[i + 1] = Math.min(v[i + 1], Math.sqrt(v[i] * v[i] + 2 * aUp * Math.max(0, 1 - v[i] / vT) * ROAD_STEP));
        for (let i = n - 2; i >= at; i--) v[i] = Math.min(v[i], Math.sqrt(v[i + 1] * v[i + 1] + 2 * brake * ROAD_STEP));
        return v;
      };
      const road = drive(0, top), out = drive(i1, lim), r = { v: road[i0], spanS: 0, climbS: 0 };
      for (let i = i0; i < i1; i++) r.spanS += slowM / (i1 - i0) / road[i];
      for (let i = i1; i < n; i++) r.climbS += ROAD_STEP / out[i] - ROAD_STEP / road[i];
      _road.by.set(frac, r); return r;
    }
    /** …at a given fraction of the envelope for the road outside the lane: a caution is the SAME formula, a slower road. */
    function lossAt(roadFrac = STRAIGHT_V) {
      const zz = z(); if (!zz) return 0;
      // THE WHOLE COMPLEX IS DRIVEN AT THE LIMIT, not just the lane: game.js clamps the entry and exit roads off it too.
      const p = G.track && G.track.pit, built = !!p;
      const slowM = built ? p.lenM + p.entryRoadM + p.exitRoadM : zz.lenM, lim = Math.max(1, limit());
      const aUp = G.aTop ? Math.max(1, G.aTop()) : 12, wet = wetBrake(), aDn = G.BRAKE ? Math.max(1, G.BRAKE * Math.min(LIMITER_BRAKE, wet)) : 35;
      const road = roadWalk(zz.sIn - (built ? p.entryRoadM : 0), slowM, roadFrac, Math.max(1, G.vTop()), aUp, lim, wet);
      // Down to the limit: a speed change loses the integral of (1 - v / V) / a against a car holding V.
      const dv = Math.max(0, road.v - lim), down = (dv * dv) / (2 * road.v * aDn);
      // Into the box (the AI's envelope) and out: in the lane the limit IS top speed, so the pull fades as 1 - v/lim.
      const box = lim / (2 * BOX_BRAKE) + lim / aUp;
      return Math.max(zz.boxS, slowM / lim + zz.boxS - road.spanS + down + box + road.climbS);
    }

    /** The cheaper stop a caution offers, ONE rule for planInfo, the pit cue and the engineer (#14993; each adds its own test of when a stop
     *  is due): VSC or safety car out, the set part used, the next set lasts, nobody close enough behind to pass (null: nobody at all). `est`: this tick's. */
    function cheapStop(c, est) {
      if (est === null || !AiStrategy.cautionWindow(cautionLevel()) || !(G.tyres.spent(c) >= 0.35) || !nextSetFits(c)) return false;
      const e = est || estimate(c);
      return !!e && (e.marginS == null || e.marginS > 0);
    }
    /** Fitted now, does the next set last to the stop after it, or (always, on a wet one) to the flag? AiPitWall.think's own test. */
    function nextSetFits(c) {
      const next = nextFor(c), plan = c.pitPlan, lap = c.lap || 0, due = plan ? plan.lapsAt[c.pitStops || 0] : null;
      const after = plan && next && !(next.tread > 0) ? plan.lapsAt[(c.pitStops || 0) + 1] : null;
      const need = after != null ? after - lap : lapsToFlag(c) - 1 + (due == null || due > lap ? 1 : 0);
      return !next || !(next.life > 0) || need <= G.tyres.planLaps(next.life, G.lapsTarget) / ((plan && plan.loadK) || 1) * 1.1;
    }
    /** The player's plan, read for the HUD: the stops, the next box lap and how the race stands against it. Pure of the DOM; hud.js paints it. */
    function planInfo(c, readouts) {
      const plan = c && c.pitPlan;
      if (!plan || c.retired || !enabled()) return null;
      // In the box before the fit pitStops already counts THIS stop (PitLane nextSlot, which nextCode reads): same shift here.
      const done = (c.pitStops || 0) - (c.pitState === "box" && !c.pitFitted && c.pitStops > 0 ? 1 : 0), lap = c.lap || 0, stops = plan.stops || 0;
      let next = G.lapsTarget > 0 ? AiPitWall.stopLap(plan.lapsAt[done], lapsToFlag(c), c, owesCompound) : plan.lapsAt[done], code = nextCode(c);
      const label = "PLAN " + (stops ? stops + "-STOP" : "NO STOP"), crew = code, fit = crew ? " " + crew : "";
      let box = crew ? " · " + crew : "";
      const idle = !c.pitState || c.pitState === "none", now = { stops, next: lap, lapsToStop: 0, code };
      if (c.pitArmed || c.pitState === "lane" || (c.pitState === "box" && !c.pitFitted)) return { text: "BOX THIS LAP" + box, state: "", ...now, called: true };   // the plan until its set is on (#16039)
      if (idle && c.tyre && (c.tyre.tread || 0) !== recommendedTread(c) && !(G.lapsTarget > 0 && lapsToFlag(c) <= 1) && !flagNow()) return { text: "BOX NOW" + box, state: "now", ...now };   // NO STOP too (#16039)
      // Rain stated on or before that stop: the lap and the letter the radio names (RaceEngineer.rainStop, #16645).
      const rain = idle && next != null && c._eng ? RaceEngineer.rainStop(c) : null;
      if (rain && rain.lap > lap && rain.lap <= next) { next = rain.lap; code = rain.code; box = " · " + code; }
      const lapsToStop = next - lap;
      if (next == null || (lapsToStop <= 0 && flagNow() && !owesCompound(c)))   // stopLap: no stop on or past this car's own last lap (#16161, #16243)
        return { text: label + (stops ? " · DONE" : ""), state: "", stops, next: null, lapsToStop: null, code };
      let est = null;   // #11847 P1: only in a caution window, and shared through the HUD tick's optional reads (null is a computed result)
      if (cautionLevel() && AiStrategy.cautionWindow(cautionLevel())) {
        const own = readouts && readouts.player === c; est = own && readouts.estimate !== undefined ? readouts.estimate : estimate(c); if (own) readouts.estimate = est;
      }
      let state = "", text = "BOX L" + next + box;   // lap and tyre first: a narrow chip cuts the tail (#15752)
      if (!idle) return { text, state, stops, next, lapsToStop, code };
      if (lapsToStop <= AiStrategy.STRAT.CAUTION_REACH && cheapStop(c, est)) { state = "cheap"; text = "CHEAPER STOP · ~" + Math.round(est.lossS) + "s · BOX NOW" + fit; code = crew; }
      else if (lapsToStop <= 0) { state = "now"; text = "BOX BOX BOX" + box; }
      else if (lapsToStop === 1) { state = "soon"; text = "BOX NEXT LAP" + box; } else text += " · " + stops + "-STOP";
      return { text, state, stops, next, lapsToStop, code };
    }
    /** The letter the next stop fits. For the local car that is what the crew WILL fit (nextFor: a selection, or AUTO's
     *  pick, which honours the plan and the two-compound rule); the plan's own letter otherwise. */
    function nextCode(c) {
      const plan = c && c.pitPlan;
      if (c && c.local) { const r = nextFor(c); if (r && r.code) return r.code; }
      const cls = plan && plan.seq ? nextSlot(c, plan) : null;
      return cls && TyreModel.AI_CLASS[cls] ? TyreModel.AI_CLASS[cls].code : "";
    }
    /** A rival's window, for the gap chips: "IN" while stopping, "P<lap>" within three laps of its planned stop, else "". */
    function windowOf(o) {
      if (!o || !o.pitPlan) return "";
      if (o.pitState && o.pitState !== "none") return "IN";
      const n = o.pitPlan.lapsAt[o.pitStops || 0], d = n - (o.lap || 0);
      return n != null && d >= 0 && d <= 3 ? "P" + n : "";
    }
    /** Re-cut the plan. The decision lives in AiPitWall; this builds its world record. */
    function replan(c) {
      const plan = c.pitPlan, zz = z();
      if (!plan || !zz || !G.tyres || !c.tyre) return false;   // AiStrategy is FULL, as planFor reads it
      return AiPitWall.replan(c, {
        persona: c.human ? "player" : "ai", lifeOf: catalogueLife,
        wantTread: recommendedTread(c),
        laps: G.lapsTarget, leader: G.ranked && G.ranked[0], track: G.track,
        tyres: G.tyres,
        nextTyre: (car) => nextFor(car) || car.tyre,
        compoundRule: (n) => twoCompoundRule(n),
        announce: (line) => { if (G.announce) G.announce(line, 2.2, "info"); },
      });
    }
    // RaceControl.flagOut(G.cars) once per step, not once per AI (perf plan C-2: 21 scans of the field a step).
    // game.js brackets its car loop with stepBegin/stepEnd; nothing inside it finishes or retires a car (finishes
    // settle in settleLineStep after it), so every think() reads the same answer. Outside it (tests, hooks): live.
    // ONE record, owned by SimState's "pitStep" part (js/core/sim-state.js, #10752) through stepMemo(G).
    const blankStep = () => ({ flag: false, reads: 0, flagOut: false, caution: 0, tread: 0, wetLast: NaN, refLap: 0, loss: 0 });
    let _sm = blankStep();
    function stepBegin() { _sm.flag = true; _sm.reads = 0; }
    function stepEnd() { _sm.flag = false; _sm.reads = 0; }
    _memoOf.set(G, { capture: () => Object.assign({}, _sm), restore: (d) => { _sm = Object.assign(blankStep(), d, { flag: false, reads: 0 }); },
      clear: () => { _sm = blankStep(); } });
    /** One read per step inside the bracket (`bit` marks `key` read: 1 caution, 2 tread, 4 reference lap, 8 flag, 16 pit loss). */
    function stepRead(bit, key, live) {
      if (_sm.flag && (_sm.reads & bit)) return _sm[key];
      const out = live();
      if (_sm.flag) { _sm[key] = out; _sm.reads |= bit; }
      return out;
    }
    const flagLive = () => typeof RaceControl !== "undefined" && RaceControl.flagOut(G.cars);
    function flagNow() { return stepRead(8, "flagOut", flagLive); }
    // Weather and caution tick before the car loop. Read lazily so human, finished and red-flag guards keep their short-circuits; dev calls stay live.
    function cautionNow() { return stepRead(1, "caution", cautionLevel); }
    const treadLive = () => TyreModel.treadFor(G.raceWeather, _sm.wetLast = G.trackWetness && G.trackWetness());
    function treadNow() { return stepRead(2, "tread", treadLive); }
    /** The same weather recommendation for the pit wall, auto fit and HUD: the road's, priced ahead by AiPitWall; with `stated` (RaceEngineer.statedArc), at the first stop after that onset. */
    function recommendedTread(c, stated) {
      const want = stated ? 1 : treadNow(), arc = stated ? stated.arc : G.weatherArc, now = stated ? stated.now : arc && arc.t;
      if (!AiPitWall.looksAhead(c, arc, want) || !z()) return want;
      const lapS = c.lastLap > 0 ? c.lastLap : referenceLapS(), trackM = G.track.total;
      const progress = c.lap >= 1 ? clamp(c.s / trackM, 0, 1) : 0;
      const finish = now + Math.max(0, lapsToFlag(c) - progress) * lapS;
      const entryPaid = c.pitState === "lane" || c.pitState === "box";
      let entry = now + (entryPaid && !arc.cell ? 0 : toEntry(c)) / trackM * lapS;
      if (stated && entry < stated.onset) entry += Math.ceil((stated.onset - entry) / lapS) * lapS;
      return AiPitWall.treadAhead(arc, c.tyre.tread || 0, want, entry, finish, lossS(), entryPaid);
    }
    const aiWorld = { persona: "ai", laps: 0, flagOut: false, flyingOwns: false, caution: 0, wantTread: 0, wetness: 0,
      track: null, cars: null, vTop: 0.5, leader: null, isOut: (o) => RaceControl.isOut(o), tyres: null, treadLapsLeft: null, arc: null, refLapS: referenceLapS, owes: owesCompound };
    function think(c) {
      const plan = c && c.pitPlan;
      if (c && c.pitNext && !c.human && !c.local) refreshAiNext(c);   // armed, before the early return below
      // A HUMAN's plan is advice (planFor): nothing here ever arms it.
      if (!plan || c.human || c.pitArmed || (c.pitState && c.pitState !== "none")) return "";
      // The flying-start run-up lends the player's car to the AI (js/race/flying-start.js); its plan is still the player's.
      if (G.flyingStart && G.flyingStart.owns(c)) return "";
      // On a car's last lap (a lapped one's, #16243; a scripted plan keeps its stops) or after the leader flags, no pit unless B6.3.6 still owes the second dry (#10867).
      const lastLap = (G.lapsTarget > 0 && (plan.scripted ? (c.lap || 0) >= G.lapsTarget : lapsToFlag(c) <= 1)) || flagNow();
      if (lastLap && !owesCompound(c)) return "";
      // A red flag (4) is not a pit window: the field is held and the restart clears arms.
      if (cautionNow() >= 4) return "";
      const wantTread = recommendedTread(c);
      const wrongTread = !!c.tyre && (c.tyre.tread || 0) !== wantTread;
      const w = aiWorld;   // one scratch record refilled per call: think() only reads it, nothing keeps it (#9440)
      w.laps = G.lapsTarget; w.caution = cautionNow(); w.wantTread = wantTread; w.wetness = _sm.wetLast;
      w.track = G.track; w.cars = G.cars; w.vTop = G.vTop(); w.leader = G.ranked && G.ranked[0]; w.tyres = G.tyres; w.arc = G.weatherArc;
      const trackM = w.track && w.track.total;
      w.treadLapsLeft = wrongTread && trackM > 0
        ? Math.max(0, lapsToFlag(c) - (clamp(c.s, 0, trackM) + (toService ? toService(c) : 0)) / trackM) : null;
      let why = AiPitWall.think(c, w);
      // Owed compound still re-arms after a restart cleared it (#10867).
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
    // Career purchases decide which compounds a stop may fit; a quick race allows the whole catalogue.
    let tyreCat;   // the catalog row never moves after load: one find per session
    function tyreRows() {
      const cat = tyreCat || (tyreCat = Parts.CATALOG.find(function (x) { return x.id === "tyres"; }));
      return (cat && cat.options) || [];
    }
    /** The catalogue life of the player's own soft / medium / hard (the row whose id is the class), else 0. */
    function catalogueLife(cls) {
      const row = tyreRows().find(function (o) { return o.id === cls; });
      return row && row.life > 0 ? row.life : 0;
    }
    /** The tyre rows this car may fit: everything, or what career says it owns. */
    function ownedTyres() {
      const opts = tyreRows();
      const team = G.player && G.player.team;
      // Career.owned() is null outside a career, and null for another team's car, so this is already the quick-race answer: every row is available.
      const own = team && typeof Career !== "undefined" && Career.owned ? Career.owned(team.id) : null;
      return own ? opts.filter(function (o) { return own.has(o.id); }) : opts;
    }

    // The HUD calls pickFor at 10 Hz (planInfo → nextCode → nextFor): records are rebuilt only when ownership or the tyre
    // model changes, and each car's pick is cached separately. Fitting stores the shared record read-only.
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
      // Pack matching treads into the 53 exact integer bits of a Number. Multiply to shift without truncating the mask to 32 bits.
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
      // TREAD FIRST, and it is not a preference: the wrong tread costs whole seconds a lap and no compound makes that
      // up. A career save that owns no wet tyre still gets one, from the class ladder: the alternative is a player who
      // literally cannot respond to the weather, the "no recourse" docs/PHYSICS.md warned about.
      let right = list.filter(function (r) { return (r.tread || 0) === want; });
      if (!right.length) {
        const tc = TyreModel.classForTread(want);
        return tc ? tyres.classRecord(tc) : (list[0] || null);
      }
      // THE RULE BEFORE THE STOPWATCH. A car that still owes its second dry compound must not be refitted with the letter
      // it has run: "the fastest set that reaches the flag" picked a Super Soft off a Soft ("S" twice) and endRace
      // disqualified the player for obeying AUTO. Only when a set of another letter is owned.
      if (rule && SportingRegs.compoundShort(log)) {
        const ran = new Set((log || []).map(function (e) { return e && e.code; }));
        const fresh = right.filter(function (r) { return !ran.has(r.code); });
        if (fresh.length) right = fresh;
      }
      // …and THE PLAN'S LETTER, when it names one: the HUD and the engineer say "BOX L12 H", so the crew fits an H unless the rule above forbids it.
      const code = cls && TyreModel.AI_CLASS[cls] ? TyreModel.AI_CLASS[cls].code : null;
      const planned = code ? right.filter(function (r) { return r.code === code; }) : [];
      if (planned.length) right = planned;
      // Then the strategist's rule: the FASTEST set that still reaches the flag. Softer is faster and shorter-lived, so
      // take the shortest-lived set that goes the distance; if none does, the closest, with another stop coming.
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

    /** The AI class a stop fits. A weather stop fits what the WEATHER wants, any other the plan: without the first branch a
     *  car fits another slick, is still wrong, and pits again, a stop every lap. */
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
      if (owesCompound(c) && classOfCode(c.tyre?.code) === dry) return dry === "medium" ? "hard" : "medium";
      return dry;
    }

    return { referenceLapS, planFor, twoCompoundRule, twoCompoundApplies, lapsToFlag, owesCompound, compoundDue,
             pinnedStops, setPinnedStops, lossS, lossAt, cheapStop, planInfo, nextCode, windowOf, replan,
             stepBegin, stepEnd, flagNow, recommendedTread, think, ownedTyres, ownedRecords, pickFor, aiClassFor };
  }

  return Object.freeze({ create, stepMemo: (G) => _memoOf.get(G) || null });
})();
