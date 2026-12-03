/* Apex 26 — PIT STRATEGY (#7883 R10): split from js/race/pit-lane.js, behaviour unchanged. The race state the stint
 * planner (AiStrategy) reads and the decisions it writes: the player's reference plan and its lap-by-lap re-cut, the
 * two-compound rule, the STRATEGY row's pin, the lane's priced loss, the weather call and the AI's per-tick box call.
 * PitLane.create(G) creates it with the lane reads it needs (the pit state machine stays in pit-lane.js) and puts
 * its members on the PitLane instance, so no caller changed. */
var PitStrategy = (function () {
  "use strict";

  const clamp = M4.clamp;
  const { STRAIGHT_V } = PitGeom;

  /** `lane`: the PitLane instance's own reads and writes this half calls (all hoisted declarations there). */
  function create(G, lane) {
    const { z, enabled, limit, estimate, nextFor, nextSlot, refreshAiNext, setNext, aiClassFor, arm, toEntry, cautionLevel } = lane;
    // ── STRATEGY ─────────────────────────────────────────────────────────────
    // The plan is AiDrive's (AiStrategy.stintPlan); what lives here is the race state it
    // needs and the state its decisions write. Kept in this module rather than
    // in game.js because the pit state machine is already here — and because
    // game.js is ratcheted and this is not game-loop work.

    /** Draw a stint plan for one AI car. PIT LOSS IS DERIVED FROM THE LANE, in
     *  laps, so a circuit whose lane costs more really does see fewer stops —
     *  which is the whole reason pit loss was kept emergent. */
    /** The lap the pit loss is measured against. `G.referencePole()` is the
     *  curvature-integrated lap (Quali.lapTime), so it knows Monaco from Monza;
     *  a flat `total / (0.55·vTop)` fraction of TOP speed cannot — it runs 2 %
     *  long at Monaco and 16 % at Spa, always making a stop look cheap. Race pace is a few per cent off a pole lap
     *  (fuel, tyres, no tow): 1.03 puts Bahrain at 123.9 s against a measured
     *  124.1. Falls back to that flat estimate where no pole model is wired. */
    const RACE_PACE = 1.03;
    function referenceLapS() {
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
    /** FIA 2026 SR B6.3.6: a DRY *Race* uses two dry compounds. Not below
     *  TWO_COMPOUND_MIN_LAPS — the game's short races (3-7 laps) would be
     *  one forced stop and nothing else — and never in a SPRINT: the article
     *  names the Race only, so a sprint leg of a season weekend forced a stop
     *  no real team makes. The PLAYER is held to it too: endRace disqualifies
     *  a car that ran one dry compound (js/race/sporting-regs.js), and
     *  compoundDue() is the engineer's warning with COMPOUND_WARN_LAPS left.
     *  Armed practice and a free-play DUEL are exempt too (#5775 R2). The
     *  session half is SessionKind's compoundRule (js/race/session-kind.js),
     *  which endRace's cmpOn reaches through twoCompoundApplies().
     *  Only where a stop is possible at all (enabled(): a lane and wear on). */
    const TWO_COMPOUND_MIN_LAPS = 8;
    function twoCompoundRule(laps) {
      return laps >= TWO_COMPOUND_MIN_LAPS
        && TyreModel.treadFor(G.raceWeather, G.trackWetness && G.trackWetness()) === 0
        && SessionKind.read(G).compoundRule;
    }
    const COMPOUND_WARN_LAPS = 5;
    function twoCompoundApplies() { return enabled() && twoCompoundRule(G.lapsTarget); }
    /** Racing laps still owed including the lap the car is ON.
     *  `c.lap` counts S/F crossings (grid 0; winner flags at lapsTarget+1), so
     *  remaining = lapsTarget - lap + 1. pickFor / think / wetLapsToStop once
     *  used lapsTarget - lap and were one short of the flag. think's fits
     *  guard adds this lap only when a stop is pulled forward of the plan. */
    function lapsToFlag(c) {
      return Math.max(0, (G.lapsTarget || 0) - ((c && c.lap) || 0) + 1);
    }
    /** The player still owes the second compound with the race nearly run. */
    function owesCompound(c) {
      return !!c && twoCompoundApplies() && typeof SportingRegs !== "undefined" && SportingRegs.compoundShort(c.tyreLog);
    }
    function compoundDue(c) {
      if (!c || !twoCompoundApplies() || typeof SportingRegs === "undefined") return false;
      return lapsToFlag(c) <= COMPOUND_WARN_LAPS && SportingRegs.compoundShort(c.tyreLog);
    }
    /** The STRATEGY row's pin for this circuit: a stop count, or null for AUTO. */
    function pinKey(id) { const t = G.track, d = t && t.def; return "pitPlan." + ((typeof id === "string" && id.trim() ? id : null) || (d && d.id) || (t && t.id) || "track"); }
    function pinnedStops(id) {
      const v = G.store && G.store.get ? G.store.get(pinKey(id), "auto") : "auto";
      return v == null || v === "auto" ? null : Math.max(0, Math.min(2, v | 0));
    }
    function setPinnedStops(v, id) { if (G.store && G.store.set) G.store.set(pinKey(id), v == null ? "auto" : (v | 0)); }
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
      const done = c.pitStops || 0, lap = c.lap || 0, stops = plan.stops || 0;
      const next = plan.lapsAt[done];
      const code = nextCode(c);
      const label = stops ? stops + "-STOP" : "NO STOP";
      if (next == null) return { text: "PLAN " + label + (stops ? " · DONE" : ""), state: "", stops, next: null, lapsToStop: null, code };
      const lapsToStop = next - lap;
      const caution = G.cautionInfo ? G.cautionInfo() : null;
      let est = null;
      if (caution && AiStrategy.cautionWindow(caution.level)) {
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
    /** Once per lap for the local player: re-cut the plan over the laps left,
     *  on the set that is on the car and the life it has left. Adopted only
     *  when the next stop moves by two laps or more — the stagger is a lap by
     *  design — and said once when it is. Advice, so it may change its mind.
     *  AN AI RE-CUTS TOO, silently and on its own taste (plan.roll): a set
     *  wearing slower than planned is run longer, a faster one is stopped
     *  sooner. How small a move it acts on is its temper — an alert wall
     *  (TEMPER.react) takes a one-lap change, the rest wait for two. It never
     *  re-cuts on a wet tread or in a wet race (think() owns those stops),
     *  nor while a stop is already armed, nor before two laps on the set. */
    function planBLine(oldNext, newNext) {
      if (newNext == null) return "PLAN B — NO MORE STOPS, MANAGE TO THE FLAG";
      if (oldNext == null) return "PLAN B — TYRES WON'T LAST, BOX LAP " + newNext;
      return newNext < oldNext ? "PLAN B — TYRES WEARING FAST, BOX LAP " + newNext
                               : "PLAN B — TYRES HOLDING UP, EXTEND TO LAP " + newNext;
    }
    function replan(c) {
      const plan = c.pitPlan, zz = z();
      if (!plan || !zz || !G.tyres || !c.tyre || typeof AiStrategy === "undefined") return false;
      const ai = !c.human;
      const wantTread = recommendedTread(c);
      // The weather call owns a tread change; do not price a stint on the wrong set.
      if (!ai && (c.tyre.tread || 0) !== wantTread) return false;
      if (ai && (c.pitArmed || (c.pitState && c.pitState !== "none") || (c.tyre.tread || 0) > 0
          || wantTread > 0
          || (G.tyres.lapsOn ? G.tyres.lapsOn(c) : 0) < 2
          || (c.lap || 0) - (c._recutLap || -99) < AiStrategy.STRAT.REPLAN_GAP)) return false;
      const done = c.pitStops || 0, lap = Math.max(1, c.lap || 1);
      const lapsLeft = lapsToFlag({ lap });
      const oldNext = plan.lapsAt[done];
      // NO `oldNext == null` EXIT. It sat here, so a plan that said NO STOP —
      // or whose stops were all served — could never be revised: tyres going
      // at twice the planned rate, the HUD still said "PLAN NO STOP".
      if (lapsLeft < 2) return false;
      /* THE RATE THIS DRIVER IS ACTUALLY WEARING THE SET AT. planLaps is a clean
         lap at load 1.0; kerbs, slides and a heavy right foot run well past it,
         and a plan priced at 1.0 told a player whose set was gone in 3 laps
         there was no stop. Measured wear per completed lap on this set gives
         the laps it has left; the ratio to the nominal is carried to the sets
         still to come (plan.loadK), and survives a stop, where the new set has
         no laps of its own to measure yet. */
      const fittedLife = Number.isFinite(c.tyre.life) ? c.tyre.life : TyreModel.AI_CLASS.medium.life;
      const nominal = G.tyres.planLaps(fittedLife, G.lapsTarget);
      const spent = G.tyres.spent(c);
      const onSet = G.tyres.lapsOn ? G.tyres.lapsOn(c) : 0;
      // …against the FUEL the set has carried: wear runs (1 + FUEL_WEAR·fuel)
      // faster on a full tank, and the planner re-applies that to every stint,
      // so a load factor that kept it read high early and sank as the tank
      // emptied — the stop crept a lap later every re-cut (9 AI re-cuts a car
      // in a 50-lap race, measured). The mean fuel over the laps on this set.
      const midFuel = clamp(1 - (lap - onSet / 2) / Math.max(1, G.lapsTarget), 0, 1);
      const fuelMul = 1 + AiStrategy.STRAT.FUEL_WEAR * midFuel;
      if (onSet >= 1 && spent > 0) plan.loadK = clamp(nominal * spent / (onSet * fuelMul), 0.6, 2.5);
      const loadK = plan.loadK || 1;
      const lifeLaps = (cls) => G.tyres.planLaps(TyreModel.AI_CLASS[cls].life, G.lapsTarget) / loadK;
      // Wet advice follows the fitted set's measured life, then the actual
      // next wet set. The dry planner cannot represent either wet class.
      const wetCls = c.tyre.tread > 0 ? TyreModel.classForTread(c.tyre.tread) : null;
      let wetRel = null;
      if (!ai && wetCls) {
        const next = nextFor(c) || c.tyre;
        const fresh = Math.max(1, G.tyres.planLaps(next.life, G.lapsTarget) / loadK);
        let left = lapsLeft, at = 0;
        let life = G.tyres.lapsLeft ? G.tyres.lapsLeft(c) : null;
        if (life == null) life = nominal / loadK * (1 - Math.min(1, spent));
        wetRel = { seq: [wetCls], lapsAt: [], stops: 0 };
        while (life < left) {
          const stint = Math.max(1, Math.floor(life));
          at += stint; left -= stint;
          wetRel.lapsAt.push(at); wetRel.seq.push(TyreModel.classForTread(next.tread));
          wetRel.stops++;
          // Integrate the falling fuel load across each replacement stint.
          // fresh is the zero-fuel budget: n laps consume n*(a-b*n).
          const n = Math.max(1, G.lapsTarget), k = AiStrategy.STRAT.FUEL_WEAR;
          const a = 1 + k * clamp(1 - (lap - 1 + at) / n, 0, 1), b = k / (2 * n);
          life = fresh >= left * (a - b * left) ? left : 2 * fresh / (a + Math.sqrt(a * a - 4 * b * fresh));
        }
        // Keep a requested extra stop where there is room; a pin cannot make
        // a worn wet set last longer, so safety may require more than the pin.
        const pinned = plan.pin == null ? 0 : Math.max(0, plan.pin - done);
        while (wetRel.stops < pinned && wetRel.stops < lapsLeft - 1) {
          const edges = [0].concat(wetRel.lapsAt, [lapsLeft]);
          let split = 0;
          for (let i = 1; i < edges.length - 1; i++) if (edges[i + 1] - edges[i] > edges[split + 1] - edges[split]) split = i;
          wetRel.lapsAt.splice(split, 0, Math.floor((edges[split] + edges[split + 1]) / 2));
          wetRel.seq.push(TyreModel.classForTread(next.tread)); wetRel.stops++;
        }
      }
      // `start` must be one of the planner's THREE classes — the alphabet
      // stintPlan sequences in — and a catalog set's letter IS its class. A
      // wet set uses wetRel above; firstLife belongs to the dry planner.
      const cls = wetCls || classOfCode(c.tyre.code);
      const firstLife = cls ? Math.max(1, nominal / loadK * (1 - spent)) : undefined;
      const stops = plan.pin != null ? Math.max(0, plan.pin - done) : null;
      // WHAT WAS RUN, not what was planned: the stint log. `used` was the plan's
      // own history, so a player who refitted the same letter was told "NO MORE
      // STOPS" by a re-cut that believed the rule already met. And a car that
      // has met it (or run a wet set) owes nothing: no constraint at all.
      const log = Array.isArray(c.tyreLog) ? c.tyreLog : [];
      const used = log.slice(0, -1).map((e) => classOfCode(e && e.code)).filter(Boolean);
      const owes = typeof SportingRegs === "undefined" || SportingRegs.compoundShort(log);
      const rel = wetRel || AiStrategy.stintPlan({ laps: lapsLeft, lifeLaps, pitLossLaps: plan.pitLossLaps || AiStrategy.STRAT.PIT_LOSS_FALLBACK, roll: ai && plan.roll != null ? plan.roll : 0.5,
                                      start: cls || undefined, firstLife, stops,
                                      twoCompound: twoCompoundRule(G.lapsTarget) && owes, used });
      if (!rel) return false;
      const newNext = rel.stops > 0 ? lap - 1 + rel.lapsAt[0] : null;
      // A re-cut is for a real surprise: two laps for the player and an alert
      // AI wall, three for the rest.
      const minMove = wetRel ? 1 : !ai ? 2 : AiStrategy.strategyTemper(c).react >= AiStrategy.STRAT.TEMPER.REACT_MIN ? 2 : 3;
      const sameTread = plan.seq[done] === cls && (!wetRel || plan.stops === done + rel.stops);
      if (sameTread && newNext != null && oldNext != null && Math.abs(newNext - oldNext) < minMove) return false;
      if (sameTread && newNext == null && oldNext == null) return false;
      plan.seq = plan.seq.slice(0, done).concat(cls ? [cls] : plan.seq.slice(done, done + 1)).concat(rel.seq.slice(1));
      // THE STOPS MADE, where they were made: the log's fit laps, not the plan's.
      // An early stop left lapsAt naming a lap that never happened, and the
      // re-cut's first stint counts only from THIS lap, so the strip stopped
      // summing to the race. The set on the car runs from its fit to its stop.
      const made = log.length === done + 1 ? log.slice(1).map((e) => e.lap0) : plan.lapsAt.slice(0, done);
      plan.lapsAt = made.concat(rel.lapsAt.map((k) => lap - 1 + k));
      const at = [0].concat(plan.lapsAt, [G.lapsTarget]);
      plan.stints = at.slice(1).map((v, i) => Math.max(0, v - at[i]));
      plan.stops = done + rel.stops;
      if (ai) { c.pitReplans = (c.pitReplans || 0) + 1; c._recutLap = c.lap || 0; return true; }
      // PLAN B, with the reason — the measured wear is why it changed, and a
      // driver told "tyres wearing fast" knows what to do with the next lap.
      if (G.announce) G.announce(planBLine(oldNext, newNext), 2.2, "info");
      return true;
    }

    /** Does this AI car call its stop this tick? The plan says WHEN; AiStrategy.pitNow
     *  owns the three reasons to ignore it, and this owns the state they read.
     *  A PLANNED stop arms the moment the lap counter turns — at the line,
     *  which is inside the window — and is served at the END of that lap, the
     *  next time round: "box on lap N". The lap in between costs nothing (an
     *  armed AI is only held to the pit side within APPROACH_M, and entryV is
     *  unbounded that far out), so the hunt counts it as h_armedAtLine, not
     *  as a stop that failed to happen. */
    /** The two cars a pit wall watches, in seconds at OUR pace (the measure
     *  engineer.js uses): `behind` — the car DIRECTLY behind, within
     *  COVER_GAP_S, is in the lane now (the undercut on us); `stuck` — a car
     *  within STUCK_GAP_S ahead, not yet stopped, on no fresher rubber
     *  (think() latches it: STUCK_LAPS of it before the undercut). */
    const _rivals = { behind: false, stuck: false };
    function rivalsOf(c) {
      _rivals.behind = false; _rivals.stuck = false;
      const v = Math.max(1, c.speed || 1), S = AiStrategy.STRAT;
      let next = null, nextGap = Infinity;
      let ahead = null, aheadGap = Infinity;
      for (const o of G.cars) {
        if (o === c || RaceControl.isOut(o)) continue;
        const gap = ((c.prog || 0) - (o.prog || 0)) / v;
        if (gap > 0 && gap < nextGap) { next = o; nextGap = gap; }
        else if (gap < 0 && -gap < aheadGap) { ahead = o; aheadGap = -gap; }
      }
      _rivals.behind = !!next && nextGap < S.COVER_GAP_S && !!(next.pitState && next.pitState !== "none");
      // The car DIRECTLY ahead, not whoever in the window happens to be last
      // in the array. A backmarker two seconds up the road was latching the
      // undercut while the car we were stuck behind had already stopped.
      if (ahead && aheadGap < S.STUCK_GAP_S) {
        const inLane = !!(ahead.pitState && ahead.pitState !== "none");
        if (!inLane && (ahead.pitStops || 0) <= (c.pitStops || 0)) _rivals.stuck = true;
      }
      return _rivals;
    }
    /** Laps to this car's stop on a WET set, from the wet class's life rather
     *  than the dry plan: 99 (no stop) when the set on the car reaches the
     *  flag (G.tyres.lapsLeft, measured, with the 1.1 margin `fits` uses);
     *  otherwise midway between the first lap a fresh wet reaches the flag and
     *  the lap this one is gone — the split that wastes least of either set. */
    function wetLapsToStop(c, tread) {
      // `left` is what the SET still has to cover. lapsToFlag counts the lap the car is on
      // WHOLE, and the set's life is measured off continuous wear: late in a lap the two
      // disagreed by most of a lap, so a wet that reached the flag read as short and the
      // whole field boxed wet-for-wet (measured: all 21 AI in a 5-lap rain race, Monaco
      // and Singapore, wear ~0.19 a lap). Take off the part of this lap already driven.
      const lap = c.lap || 0, len = G.track && G.track.total;
      const done = lap >= 1 && len > 0 ? Math.min(1, Math.max(0, (c.s || 0) / len)) : 0;
      const left = lapsToFlag(c) - done;
      if (!G.tyres.lapsLeft || !G.tyres.lapsOn) return 99;
      const fresh = G.tyres.planLaps(TyreModel.AI_CLASS[TyreModel.classForTread(tread)].life, G.lapsTarget) / (c.pitPlan.loadK || 1);
      // The measured rate only after two laps on the set (replan's rule): one
      // lap after a stop read 27 % and stopped two fresh wets again, measured.
      const n = G.tyres.lapsOn(c);
      let onSet = n >= 2 ? G.tyres.lapsLeft(c) : fresh * (1 - Math.min(1, G.tyres.spent(c)));
      // …and that rate was measured on the laps this set has RUN, on a heavier tank. Wear runs
      // (1 + FUEL_WEAR·fuel) (tyre-model update), so the laps still to come wear less a lap and
      // lapsLeft, a straight line through the laps run, reads short: 8 of 21 AI boxed wet-for-wet in
      // a 5-lap Singapore rain race on sets the 13 that stayed out took to the flag at 0.92-0.95
      // (#5252). The mean fuel over the laps run on the set against the mean over the laps to run,
      // in completed-lap units (replan's midFuel, the same correction on loadK).
      if (n >= 2 && onSet != null) {
        const N = Math.max(1, G.lapsTarget || 1), x = Math.max(0, lap - 1) + done, fw = AiStrategy.STRAT.FUEL_WEAR;
        const fuelAt = (mid) => 1 + fw * clamp(1 - (mid - 0.5) / N, 0, 1);
        onSet *= fuelAt(Math.max(0, x - n - done) / 2 + x / 2) / fuelAt((x + Math.max(x, N)) / 2);
      }
      if (onSet == null || onSet * 1.1 >= left) return 99;
      // SHORT OF THE FLAG IS NOT YET A STOP THAT PAYS (#5783 F2): Bahrain rain, 6 laps, 6 of 21 AI
      // boxed wet-for-wet with two laps left and lost 12-20 s on sets that would have ended near
      // wear 1. Price it as the worn rule does (AiStrategy.wornPays), at the wear the set would reach
      // the flag on: under the payback it runs on, and the worn rule still calls it in past 1.
      const spent = Math.min(1, G.tyres.spent(c));
      const endWear = spent + (1 - spent) * left / Math.max(0.05, onSet);
      if (!AiStrategy.wornPays({ lapsLeft: left, wear: endWear, pitLossLaps: c.pitPlan.pitLossLaps })) return 99;
      return Math.max(0, Math.round(((G.lapsTarget - fresh) + (lap + onSet)) / 2) - lap);
    }
    const _pitCtx = { stopsLeft: 0, lapsToStop: 0, rivalBehindBoxed: false, stuckBehind: false, rivalUsed: false, fits: true,
      react: 0, attack: 0, cautionLevel: 0, wear: 0, wrongTread: false, lapsLeft: 0, pitLossLaps: 0, scripted: false };
    // Born Double, values kept: the 0s are Smi fields, and the first fractional temper / wear split the map (PERF-HUNT-5).
    _pitCtx.react = _pitCtx.attack = _pitCtx.wear = 0.5; _pitCtx.react = _pitCtx.attack = _pitCtx.wear = 0;
    // RaceControl.flagOut(G.cars) once per step, not once per AI (perf plan C-2:
    // 21 scans of the field a step). game.js brackets its car loop with
    // stepBegin/stepEnd; nothing inside that loop finishes or retires a car
    // (finishes settle in settleLineStep after it), so every think() in it reads
    // the same answer. Outside the bracket (tests, dev hooks) it scans live.
    let _flagStep = false, _flagMemo = null, _pitReads = 0, _cautionMemo = 0, _treadMemo = 0, _wetLast = NaN;
    function stepBegin() { _flagStep = true; _flagMemo = null; _pitReads = 0; }
    function stepEnd() { _flagStep = false; _flagMemo = null; _pitReads = 0; }
    function flagNow() {
      if (_flagStep && _flagMemo !== null) return _flagMemo;
      const out = typeof RaceControl !== "undefined" && RaceControl.flagOut(G.cars);
      if (_flagStep) _flagMemo = out;
      return out;
    }
    // Weather and caution tick before the car loop. Read lazily so human,
    // finished and red-flag guards keep their short-circuits; dev calls stay live.
    function cautionNow() {
      if (_flagStep && (_pitReads & 1)) return _cautionMemo;
      const out = cautionLevel();
      if (_flagStep) { _cautionMemo = out; _pitReads |= 1; }
      return out;
    }
    function treadNow() {
      if (_flagStep && (_pitReads & 2)) return _treadMemo;
      const out = TyreModel.treadFor(G.raceWeather, _wetLast = G.trackWetness && G.trackWetness());
      if (_flagStep) { _treadMemo = out; _pitReads |= 2; }
      return out;
    }
    /** The same weather recommendation for the pit wall, auto fit and HUD. */
    function recommendedTread(c) {
      const want = treadNow();
      if (want === 0 || !c || !c.tyre || c.tyre.tread > 0) return want;
      const arc = G.weatherArc;
      if (!arc || !arc.cell || arc.w0 >= 0.25 || typeof WeatherArc === "undefined" || !WeatherArc.showerStopPays || !z()) return want;
      const lapS = c.lastLap > 0 ? c.lastLap : referenceLapS();
      const trackM = G.track.total;
      const progress = c.lap >= 1 ? clamp(c.s / trackM, 0, 1) : 0;
      const finish = arc.t + Math.max(0, lapsToFlag(c) - progress) * lapS;
      const entry = arc.t + toEntry(c) / trackM * lapS;
      const entryPaid = c.pitState === "lane" || c.pitState === "box";
      return WeatherArc.showerStopPays(arc, want, entry, finish, lossS(), entryPaid) ? want : 0;
    }
    // Laps/lap gained from tread `from` to `to` at treadNow's wetness (lap time ∝ 1/√grip, as showerStopPays).
    function treadGainPerLap(from, to) {
      const w = _wetLast;
      if (!Number.isFinite(w) || !TyreModel.weatherGrip) return null;
      return 1 / Math.sqrt(TyreModel.weatherGrip(from, w)) - 1 / Math.sqrt(TyreModel.weatherGrip(to, w));
    }
    function think(c) {
      const plan = c && c.pitPlan;
      if (c && c.pitNext && !c.human && !c.local) refreshAiNext(c);   // armed, before the early return below
      // A HUMAN's plan is advice (planFor): nothing here ever arms it.
      if (!plan || c.human || c.pitArmed || (c.pitState && c.pitState !== "none")) return "";
      // The flying-start run-up hands the player's car to the AI for a few
      // seconds (js/race/flying-start.js); its plan is still the player's.
      if (G.flyingStart && G.flyingStart.owns(c)) return "";
      // The last lap, or the leader already flagged: no stop pays (the player's
      // engineer has the same finalLap guard). Once the leader has flagged no car
      // boxes at all, a lapped one on the wrong tyre for the weather included.
      if ((G.lapsTarget > 0 && (c.lap || 0) >= G.lapsTarget) || flagNow()) return "";
      // A red flag (4) is not a pit window: the field is held and the restart clears arms.
      if (cautionNow() >= 4) return "";
      let stopsLeft = plan.stops - (c.pitStops || 0);
      const nextAt = plan.lapsAt[c.pitStops || 0];
      // WRONG TYRE FOR THE CONDITIONS, in either direction: slicks in the rain
      // AND wets on a drying track. This is the recourse docs/PHYSICS.md said a
      // dry->rain arc did not have.
      const wantTread = recommendedTread(c);
      const wrongTread = !!c.tyre && (c.tyre.tread || 0) !== wantTread;
      // ON THE RIGHT WET TYRE THE DRY PLAN'S LAPS MEAN NOTHING: plan.lapsAt was
      // cut for slicks, and every stop in a wet race refits the wet class
      // (below), so a 2-stop dry plan stopped a wet twice and a wet that could
      // reach the flag still came in on the slick's lap. The wet stint is
      // re-cut on the wet class's own life (wetLapsToStop).
      const wetRun = wantTread > 0 && !wrongTread;
      let lapsToStop = nextAt == null ? 99 : nextAt - (c.lap || 0);
      if (wetRun) { lapsToStop = wetLapsToStop(c, wantTread); stopsLeft = lapsToStop < 99 ? 1 : 0; }
      const wear = G.tyres.spent(c);
      // The cars around it, only when a rival rule could fire (a stop near, a
      // used set): the scan is a pass over the field, per AI per tick.
      // (AiStrategy.rivalReach: pitNow's own rival gate, one copy.)
      const near = AiStrategy.rivalReach(stopsLeft, lapsToStop, wear) ? rivalsOf(c) : null;
      const temper = near ? AiStrategy.strategyTemper(c) : null;
      // STUCK for a lap, not a corner: latched on the progress it started at.
      if (near && near.stuck) { if (c._stuckFrom == null) c._stuckFrom = c.prog || 0; }
      else c._stuckFrom = null;
      const stuckLong = c._stuckFrom != null && (c.prog || 0) - c._stuckFrom >= AiStrategy.STRAT.STUCK_LAPS * G.track.total;
      // Would the NEXT set carry the car from a stop now to its own planned
      // stop (or the flag)? A rival call that answers no is not taken — nor a
      // CAUTION stop: pulled up to CAUTION_REACH laps forward onto a set that
      // cannot reach the flag, the "free" stop bought a second one. Bahrain,
      // 12 laps, SC on lap 2: 19 of 21 one-stop plans ran two stops, 2 ran three.
      const caution = cautionNow();
      let fits = true;
      if (near || AiStrategy.cautionReach(caution, stopsLeft, lapsToStop)) {
        // (On a wet run the next set is the wet class, run to the flag.)
        const nextCls = wetRun ? TyreModel.classForTread(wantTread) : plan.seq[(c.pitStops || 0) + 1];
        const nextStop = wetRun ? null : plan.lapsAt[(c.pitStops || 0) + 1];
        const life = nextCls && TyreModel.AI_CLASS[nextCls] ? G.tyres.planLaps(TyreModel.AI_CLASS[nextCls].life, G.lapsTarget) / (plan.loadK || 1) : Infinity;
        // Plan units: a later stop is a c.lap index, and the flag closes at
        // lapsTarget (stints sum to it). Pulled FORWARD, the new set also
        // finishes the lap the car is already on, so the flag is lapsToFlag.
        // On the plan's own lap that lap is the stint the plan already priced
        // (Bahrain 12, stop lap 7, soft life 5: 5 ≤ 5.5, the safety car still
        // wins). Charging it again rejected that stop.
        const end = nextStop != null ? nextStop : (G.lapsTarget || 0);
        const need = end - (c.lap || 0) + (nextStop == null && lapsToStop > 0 ? 1 : 0);
        fits = need <= life * 1.1;
      }
      // ONE context, every field rewritten per call (pitNow is pure and keeps nothing):
      // a 13-field literal per AI per tick was ~1.3k objects/s of garbage.
      const q = _pitCtx;
      q.stopsLeft = stopsLeft;
      q.lapsToStop = lapsToStop;
      q.rivalBehindBoxed = !!(near && near.behind); q.stuckBehind = !!(near && near.stuck && stuckLong);
      q.rivalUsed = !!c._rivalStop; q.fits = fits;
      q.react = temper ? temper.react : 0; q.attack = temper ? temper.attack : 0;
      q.cautionLevel = caution;   // per AI per tick: the allocation-free read
      q.wear = wear;
      q.wrongTread = wrongTread;
      q.treadGain = wrongTread ? treadGainPerLap(c.tyre.tread || 0, wantTread) : null;
      // …so the worn rule can ask whether the stop has laps left to pay for
      // itself (AiStrategy.wornPays).
      q.lapsLeft = lapsToFlag(c);
      q.pitLossLaps = plan.pitLossLaps;
      q.scripted = !!plan.scripted;   // a real race's plan (js/race/real-race.js planFor)
      const why = AiStrategy.pitNow(q);
      if (!why) return "";
      const want = aiClassFor(c, wantTread, wrongTread);
      arm(c, true);
      setNext(c, G.tyres.classRecord(want));
      c.pitWhy = why;
      if (why === "cover" || why === "undercut") c._rivalStop = true;
      return why;
    }

    return { referenceLapS, planFor, twoCompoundRule, twoCompoundApplies, lapsToFlag, owesCompound, compoundDue,
             pinnedStops, setPinnedStops, lossS, lossAt, planInfo, nextCode, windowOf, replan,
             stepBegin, stepEnd, flagNow, recommendedTread, think };
  }

  return Object.freeze({ create });
})();
