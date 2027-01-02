/* Apex 26 — SPORTING REGULATIONS the player is held to, as pure rules.
 *
 * Four 2026 articles the AI already obeyed by construction and the player
 * could ignore for free. Each is a small rule over car state, so it lives here
 * rather than in game.js (ratcheted) and is unit-tested without a browser:
 *
 *  1. TWO DRY COMPOUNDS (FIA 2026 SR B6.3.6). A dry Race must use at least two
 *     different dry specifications; breaking it is a disqualification, or 30 s
 *     when the race was suspended and not resumed. Whether the rule APPLIES
 *     (race length, dry, not a sprint, pits available) is PitLane's
 *     twoCompoundApplies() (its private twoCompoundRule) — one test, shared
 *     with the AI's planner.
 *  2. NO PASSING UNDER THE SAFETY CAR OR VSC (B5.12.2(c), B5.13.2(c)). A place
 *     gained under a caution must be given back; the 2026 Penalty Guidelines
 *     price one kept place at 10 s. Two and more are priced here at a
 *     drive-through and a stop-and-go equivalent (20 s / 30 s) — the game has
 *     no served penalties, only time added at the flag. A car that is retired,
 *     finished or in the pit lane is fair game (the regs' own exceptions), so
 *     is one slowed or stopped by an obvious problem (the caller's `troubled`
 *     predicate: an incident takeover, a car stuck or beached), and
 *     a place TAKEN BACK from a car that passed you under the caution is not a
 *     new offence. A lapped car never changes places here: order is by
 *     cumulative progress, so lapping is not a position change. After a safety
 *     car the rule runs on until this car next crosses the line; the caller hands
 *     tick() RaceControl.passLevel, which says so.
 *  3. GRID IN CHAMPIONSHIP ORDER when no qualifying is held (B2.5.4(a),
 *     B2.3.4(a)). Before anyone has scored there is no order to use, and the
 *     caller keeps its own default; drivers still on zero keep the pace order.
 *  4. FALSE START at a standing start (FIA 2026 SR B5.11.1): the grid holds the
 *     car until lights-out; a breach is throttle already engaged at the green
 *     (clutch-style early release) or meaningful speed before the minimum human
 *     reaction window (~0.2 s). Priced at +5 s (2026 Penalty Guidelines).
 *  5. BLUE FLAGS for a car being lapped (ISC App. H 2.5.5(e), App. L Ch. IV
 *     2(a); 2026 Driving Standards §K; Penalty Guidelines Flag Signals). The
 *     caught driver must let the lapping car through at the first opportunity;
 *     §K treats failing to do so by the next straight as a likely breach, and
 *     eight consecutive light panels as almost certain. The 2026 Penalty
 *     Guidelines price a race breach at 5 s / 10 s / drive-through (0 pts) —
 *     the game has no served penalties, so the first sustained hold-up is +5 s
 *     at the flag after a warning, one penalty per blue-flag episode.
 *
 * OVERALL SPEED: any speed or gap threshold here is a fraction of the caller's
 * envelope (`vRef` = vTop()) or a TIME gap (metres / max(speed, floor·vRef)).
 * Never a literal m/s — PACE is a ground-speed scale, so a raw 9 m/s gate would
 * fire at every OVERALL SPEED setting differently.
 *
 * Sources: FIA 2026 F1 Sporting Regulations, Section B, Issue 09 (2026-10-01),
 *   https://www.fia.com/system/files/documents/fia_2026_f1_regulations_-_section_b_sporting_-_iss_09_-_2026-10-01.pdf
 * the 2026 Penalty Guidelines,
 *   https://www.fia.com/sites/default/files/2026_f1_penalty_guidelines.pdf
 * and the 2026 Driving Standards Guidelines §K (Blue Flags),
 *   https://api.fia.com/sites/default/files/2026_f1_driving_standards_guidelines.pdf
 *
 *  6. THE PENALTY LEDGER: addPenalty, the one writer of `c.penalty`.
 *
 * Deterministic: no clock, no RNG. Writes nothing but what a caller hands it.
 */
const SportingRegs = (function () {
  "use strict";

  // ── 1. TWO DRY COMPOUNDS ────────────────────────────────────────────────
  // The HUD letter IS the compound class (TyreModel.codeForLife): S/M/H are the
  // dry specifications, I/W the wet ones. The stint log (TyreModel.fit) is the
  // one record of what a car actually ran, grid set included.
  const SUSPENDED_PEN_S = 30;
  const DSQ_WHY = "one dry compound";
  const SUSPENDED_WHY = DSQ_WHY + " (race suspended)";

  // Each id → its specification: 1..3 dry (a planner class names the same spec as
  // its HUD code; AiStrategy.stintPlan sequences in classes), 0 a wet-weather set.
  const SPEC = Object.freeze({ S: 1, M: 2, H: 3, soft: 1, medium: 2, hard: 3, I: 0, W: 0, inter: 0, wet: 0 });
  /** B6.3.6, ONE predicate for the planner's filter and the verdict at the flag
   *  (#7506 phase 11): met when `used` holds a wet-weather set (running one lifts
   *  the obligation) or two distinct dry specifications. Entries are compound ids
   *  (S/M/H/I/W or soft/medium/hard/inter/wet) or stint-log rows carrying `.code`.
   *  No allocation: the planner calls it per sequence. */
  function compoundRuleMet(used) {
    let first = 0;
    for (let i = 0; i < (used ? used.length : 0); i++) {
      const e = used[i], id = typeof e === "string" ? e : e && e.code;
      const s = Object.hasOwn(SPEC, id) ? SPEC[id] : -1;
      if (s === 0) return true;
      if (s > 0) { if (!first) first = s; else if (s !== first) return true; }
    }
    return false;
  }
  /** True when this stint log breaks B6.3.6 (compoundRuleMet, negated). */
  function compoundShort(log) {
    return !compoundRuleMet(log);
  }
  /** The verdict for ONE car at the flag: null, {dsq}, or {penaltyS}.
   *  `o.applies`: the race is one the rule covers; `o.suspended`: it ended
   *  under a red flag and was not resumed. A retired car is not judged — it
   *  was never going to make the stop it had planned. */
  function compoundVerdict(c, o) {
    if (!c || !o || !o.applies || c.retired) return null;
    const short = c.finished && typeof c.compoundShortAtFinish === "boolean" ? c.compoundShortAtFinish : compoundShort(c.tyreLog);
    if (!short) return null;
    return o.suspended ? { penaltyS: SUSPENDED_PEN_S } : { dsq: DSQ_WHY };
  }
  /** Apply the verdict to every car: `c.dsq` names the reason, a suspended
   *  race adds the time instead. Returns the disqualified cars. */
  function applyCompoundRule(cars, o) {
    const out = [];
    for (const c of cars || []) {
      if (c) delete c.dsq;
      const v = compoundVerdict(c, o);
      if (!v) continue;
      if (v.dsq) { c.dsq = v.dsq; out.push(c); }
      else addPenalty(c, "suspended-race", v.penaltyS, SUSPENDED_WHY);
    }
    return out;
  }

  // ── 2. NO PASSING UNDER A CAUTION ───────────────────────────────────────
  const GIVE_BACK_S = 5;
  const CAUTION_MIN = 2;   // RaceControl levels: 2 VSC, 3 SC, 4 red
  const RED_LEVEL = 4;
  /** Seconds for places kept: 10 for one, a drive-through (20) for two, a
   *  stop-and-go equivalent (30) for more. */
  function passPenaltyS(n) { return n <= 0 ? 0 : n === 1 ? 10 : n === 2 ? 20 : 30; }
  /** THE in-pits predicate (#7930 m9): entry lane, box or out lane, i.e. any `pitState` but "none"; an absent
   *  state or car reads false. RaceFacts and RaceRadio call it; tests/unit/in-pits-leaf.test.mjs pins it. */
  const inPit = c => !!c?.pitState && c.pitState !== "none";
  /** A car it is legal to pass under a caution. */
  function exempt(o) { return !o || !!o.retired || !!o.finished || inPit(o); }

  /** One watcher per race, for ONE car (the local player). tick() returns an
   *  event or null: {type:"warn", n} when a place is gained (the window
   *  opens), {type:"cleared"} when every place is back, {type:"penalty", n,
   *  sec} when the window runs out. Allocation-free per tick. `troubled(o)`,
   *  optional, names a car slowed by an obvious problem — passing it is legal,
   *  and it is read at the moment of the pass. */
  function createPassWatch(windowS, troubled) {
    return makePassWatch(windowS, troubled, false);
  }

  // Local yellow and SC/VSC judge the same changes of place, including the
  // last racing sample. Yellow receives a sector-active boolean and has a flat tariff.
  // tick()'s optional 5th argument is the numeric caution level so a yellow
  // debt can freeze under RED the same way an SC debt already does (#14990).
  function makePassWatch(windowS, troubled, yellow) {
    const tariff = yellow ? () => YELLOW_PEN_S : passPenaltyS;
    const WIN = windowS > 0 ? windowS : GIVE_BACK_S;
    const fair = typeof troubled === "function" ? (o) => exempt(o) || !!troubled(o) : exempt;
    // Counted arrays, not Sets: Set.clear() mints a new backing table and the
    // refill grows it again, every step (#5057), and `length = 0` drops an
    // array's store the same way. Field order is kept (a Set's insertion order);
    // a scan over ~21 cars is cheaper than the rehash.
    let ahead = [], now = [], nA = 0, nN = 0, primed = false, finished = false;
    const owed = [], owedT = [], lostTo = [];
    // The same cars in the same order as the last tick: no place changed hands, so there is nothing to judge.
    const sameField = () => { if (nA !== nN) return false; for (let i = 0; i < nN; i++) if (ahead[i] !== now[i]) return false; return true; };
    const has = (list, n, o) => { for (let i = 0; i < n; i++) if (list[i] === o) return true; return false; };
    const dropOwed = (i) => { owed.splice(i, 1); owedT.splice(i, 1); };
    const minOwedT = () => { let m = owedT[0]; for (let i = 1; i < owedT.length; i++) if (owedT[i] < m) m = owedT[i]; return m; };
    function reset() { ahead.fill(null); now.fill(null); nA = nN = 0; primed = false; finished = false; owed.length = 0; owedT.length = 0; lostTo.length = 0; }
    function drop(list, o) { const i = list.indexOf(o); if (i >= 0) list.splice(i, 1); }
    function tick(p, field, level, dt, cautionLevel) {
      if (!p || p.retired) { reset(); return null; }   // a retired car owes no place and can take no penalty
      // Yellow ticks a sector boolean; the freeze and the RED debt rule need the
      // numeric RaceControl level (#14990). SC/VSC already pass that level.
      const flagLevel = yellow ? (typeof cautionLevel === "number" ? cautionLevel : 0) : level;
      const red = flagLevel >= RED_LEVEL;
      nN = 0;
      const finishPass = p.finished && !finished;
      for (let i = 0, f = field || []; i < f.length; i++) {   // indexed: tick runs every step
        const o = f[i];
        if (!o || o === p || o.retired) continue;
        const aheadNow = finishPass && o.finished && (o.lap || 0) === (p.lap || 0)
          && Number.isFinite(p.finishT) && Number.isFinite(o.finishT)
          ? o.finishT < p.finishT : o.prog > p.prog;
        if (aheadNow) now[nN++] = o;
      }
      let ev = null, gained = false;
      // The first finished sample still contains the final racing step. A
      // pass made on that step must be charged before post-flag coasting.
      // RED is not a passing caution: the re-grid undoes any place taken while
      // the field brakes, so a new debt would charge a pass that cannot stand.
      const active = yellow ? level : (level >= CAUTION_MIN && !red);
      const caution = active && !finished && !inPit(p);
      // RED holds every car under stricken()'s 0.05 vTop line. Dropping a
      // carried debt for that low-speed "problem" would forgive the place.
      // Retired, finished and pit still end a give-back that cannot happen.
      const dropFair = red ? exempt : fair;
      if (primed && caution && !sameField()) {
        for (let i = 0; i < nA; i++) {
          const o = ahead[i];
          // Two cars can take the flag in this same sample: the later finisher
          // was still racing when passed, not an already-finished exemption.
          const justBehind = finishPass && o.finished && (o.lap || 0) === (p.lap || 0) && !o.retired && !inPit(o)
            && Number.isFinite(p.finishT) && o.finishT >= p.finishT && !(typeof troubled === "function" && troubled(o));
          if (has(now, nN, o) || (fair(o) && !justBehind)) continue;
          if (lostTo.indexOf(o) >= 0) { drop(lostTo, o); continue; }   // taking back what was taken
          if (owed.indexOf(o) < 0) { owed.push(o); owedT.push(WIN); gained = true; }
        }
        // A car that came past US under the caution: re-passing it is not an offence.
        for (let i = 0; i < nN; i++) {
          const o = now[i];
          if (!has(ahead, nA, o) && !fair(o) && owed.indexOf(o) < 0 && lostTo.indexOf(o) < 0) lostTo.push(o);
        }
      }
      if (!active) lostTo.length = 0;
      if (owed.length) {
        // A passed car that pits, retires, finishes or is then STRICKEN (beached,
        // mid-incident, being rescued) can no longer be given its place back:
        // the debt drops, the same test that made passing it legal.
        for (let i = owed.length - 1; i >= 0; i--) {
          const o = owed[i];
          // A simultaneous finish is a give-back only on confirmed crossing
          // order. A rival coasting ahead after our flag does not count.
          if (p.finished ? o.finished && o.lap === p.lap
              && Number.isFinite(o.finishT) && Number.isFinite(p.finishT) && o.finishT < p.finishT
              : has(now, nN, o) || dropFair(o)) dropOwed(i);
        }
        if (gained) ev = { type: "warn", n: owed.length };
        if (!owed.length) ev = { type: "cleared" };
        // FINISHED WITH PLACES OWED: the give-back window can no longer run
        // (the result countdown is shorter than it), and a passed car coasting
        // by the finished player must not clear the debt. Charge it now. It freezes in the pit lane (#8569) and under RED.
        else if (p.finished) {
          const n = owed.length;
          owed.length = 0; owedT.length = 0;
          ev = { type: "penalty", n, sec: tariff(n) };
        } else if (!inPit(p) && flagLevel < RED_LEVEL) {
          let n = 0;
          for (let i = owedT.length - 1; i >= 0; i--) {
            if ((owedT[i] -= dt) <= 0) { dropOwed(i); n++; }
          }
          if (n) ev = { type: "penalty", n, sec: tariff(n) };
        }
      }
      const sw = ahead; ahead = now; now = sw; nA = nN;
      primed = true; finished = !!p.finished;
      return ev;
    }
    /** The open give-back window, for the HUD's flag chip: places owed, the
     *  seconds left, and the code of the first car to let by (null if none). */
    function info() { return { owed: owed.length, t: +Math.max(0, owed.length ? minOwedT() : 0).toFixed(2), code: owed.length ? owed[0].code || null : null }; }
    /** Places owed, allocation-free (the race step's blue gate, #6630). */
    function owedN() { return owed.length; }
    /** THE WINDOW CANNOT RUN ON (#10711 R4): a red-flag restart grids the field in its order at the
     *  flag, so a place taken under the caution and not yet given back would stand for free once
     *  reset() drops the debt. Charge it as the window would have, then clear. Null when nothing is owed. */
    function settle() {
      const n = owed.length;
      reset();
      return n ? { type: "penalty", n, sec: tariff(n) } : null;
    }
    return { tick, reset, info, owedN, settle };
  }

  // ── 3. CHAMPIONSHIP-ORDER GRID ─────────────────────────────────────────
  /** Cars in championship order, or null when nobody has scored (the caller's
   *  default grid stands). `cmp(idA, idB)` is the standings comparator
   *  (SeasonCal.rank), `ptsOf(id)` the points it ranks. Drivers on zero keep
   *  the pace order (`tier`, then driverId) behind every scorer. */
  function champOrder(cars, cmp, ptsOf) {
    const list = Array.isArray(cars) ? cars : [];
    const scored = list.filter((c) => (ptsOf(c.driverId) || 0) > 0);
    if (!scored.length) return null;
    const rest = list.filter((c) => !((ptsOf(c.driverId) || 0) > 0));
    scored.sort((a, b) => cmp(a.driverId, b.driverId));
    rest.sort((a, b) => ((a.tier || 0) - (b.tier || 0)) || (String(a.driverId) < String(b.driverId) ? -1 : 1));
    return scored.concat(rest);
  }

  // ── 4. BLUE FLAGS (being lapped) ───────────────────────────────────────
  // Time gap that shows the flag (same window as HudReadouts.BLUE_S). Floor is
  // a fraction of vRef so the gate rides OVERALL SPEED with the HUD.
  const BLUE_GAP_S = 1.2;
  const BLUE_VFLOOR = 0.26;          // · vRef — matches hud.js's G.vTop() * 0.26
  // §K: breach almost certain after 8 consecutive light panels. Without a
  // marshalling board we count sustained hold-up TIME at that scale: warn at
  // half (4 s), then +5 s (Penalty Guidelines race tariff, first step) at 8 s.
  const BLUE_WARN_S = 4;
  const BLUE_HOLD_S = 8;
  const BLUE_PEN_S = 5;
  const BLUE_KEEP_S = 1.6;   // a held lapper's flag stays out to this (HudReadouts.blueFlag reads it)

  /** No blue flag shows under any caution (yellow included) or a give-back
   *  owed: the gate hud.js speakHud and the watch share (#6630). */
  function blueSuppressed(level, owed) {
    return (level | 0) > 0 || (owed | 0) > 0;
  }

  // ── 5. FALSE START (standing start, at lights-out) ───────────────────────
  // The grid holds cars until green; detection is throttle-at-green or a launch
  // faster than the minimum reaction window (fraction of vRef, not literal m/s).
  const JUMP_START_PEN_S = 5;
  const JUMP_START_WHY = "false start";
  const JUMP_START_THROTTLE = 0.12;
  const JUMP_START_REACT_S = 0.2;
  const JUMP_START_SPEED_VREF = 0.04;

  /** Throttle already engaged when the lights go out (auto-throttle exempt). */
  function jumpStartEarlyThrottle(throttleLevel, autoThrottleOn) {
    if (autoThrottleOn) return false;
    const t = typeof throttleLevel === "number" && isFinite(throttleLevel) ? throttleLevel : 0;
    return t > JUMP_START_THROTTLE;
  }

  /** Meaningful speed inside the minimum reaction window after green. */
  function jumpStartFastLaunch(tSinceGreen, speed, vRef) {
    if (!(vRef > 0) || !(tSinceGreen >= 0) || tSinceGreen >= JUMP_START_REACT_S) return false;
    const v = typeof speed === "number" && isFinite(speed) ? speed : 0;
    return v > vRef * JUMP_START_SPEED_VREF;
  }

  /** The lapping car the blue flag is shown for, or null. `o.total` is lap
   *  length, `o.vRef` the envelope (vTop) or `o.vFloor` the floor. Time gap,
   *  never m/s. Shared with HudReadouts.blueFlag; `held` keeps to `holdS`. */
  function blueFlagCar(p, field, o, held, holdS) {
    const floor = o && o.vFloor > 0 ? o.vFloor : o && o.vRef > 0 ? o.vRef * BLUE_VFLOOR : 0;
    if (!p || !o || !(o.total > 0) || !(floor > 0)) return null;
    if (p.finished || p.retired || inPit(p)) return null;
    const L = o.total, keep = holdS > BLUE_GAP_S ? holdS : BLUE_GAP_S;
    let best = null, bestD = Infinity;
    for (const c of field || []) {
      if (!c || c === p || c.retired || c.finished || inPit(c)) continue;
      const up = (c.prog || 0) - (p.prog || 0);
      if (!(up > L * 0.5)) continue;
      const back = (((p.prog || 0) - (c.prog || 0)) % L + L) % L;
      if (!(back > 0) || back >= bestD) continue;
      if (back / Math.max(c.speed || 0, floor) <= (c === held ? keep : BLUE_GAP_S)) { best = c; bestD = back; }
    }
    return best;
  }

  /** One watcher per race, for the local player. tick() returns an event or
   *  null: {type:"warn", code} once the blue has been held past BLUE_WARN_S,
   *  {type:"penalty", sec, code} once past BLUE_HOLD_S. Hold time is per
   *  lapping car (a new lapper restarts the clock, #2163). The penalty latches
   *  on that car until it is ahead on the road (#8342 row 2, #11004): a tick
   *  with no lapper does not clear it. A new car or lap is a new episode.
   *  `ctx`: {total, vRef, caution, owed, race}. Exemptions: blueSuppressed
   *  (any caution, a local yellow included, or a give-back owed; #6630),
   *  pit lane / finished / retired (on either car), quali/TT (`race` false),
   *  and a player the caller's `troubled` predicate names (stuck / stricken). */
  function createBlueFlagWatch(troubled) {
    const bad = typeof troubled === "function" ? troubled : () => false;
    // pen: 0, or the laps up `who` was when charged (prog is cumulative, #11004).
    let hold = 0, warned = false, pen = 0, code = null, who = null;
    const lead = (p, car) => (car.prog || 0) - (p.prog || 0);
    const stillBehind = (p, car, total) => !!car && total > 0 && lead(p, car) < total * pen;
    function reset() { hold = 0; warned = false; pen = 0; code = null; who = null; }
    function tick(p, field, ctx, dt) {
      if (!p || !ctx || !ctx.race || p.finished || p.retired || inPit(p)
          || blueSuppressed(ctx.caution, ctx.owed) || bad(p)) {
        reset();
        return null;
      }
      const lapper = blueFlagCar(p, field, ctx, who, BLUE_KEEP_S);
      if (!lapper) {
        // Outside the keep band is not the end of the spell (#8342 row 2): `pen`
        // stays on `who` until that car is ahead on prog. A different car below
        // starts a new episode.
        if (pen && stillBehind(p, who, ctx.total)) return null;
        reset();
        return null;
      }
      const up = Math.round(lead(p, lapper) / ctx.total);
      if (who !== lapper || (pen && up !== pen)) { hold = 0; warned = false; who = lapper; pen = 0; }
      code = lapper.code || null;
      hold += dt > 0 ? dt : 0;
      if (!warned && hold >= BLUE_WARN_S) {
        warned = true;
        return { type: "warn", code };
      }
      if (!pen && hold >= BLUE_HOLD_S) {
        pen = Math.max(1, up);
        return { type: "penalty", sec: BLUE_PEN_S, code };
      }
      return null;
    }
    function info() {
      return { hold: +Math.max(0, hold).toFixed(2), warned, pen: !!pen, code };
    }
    return { tick, reset, info };
  }

  // ── LOCAL YELLOW (#10588 C2, B1.8.4 / ISC App. H): a place gained in the
  // yellow sector is warned, then +10 s (2026 Penalty Guidelines, single yellow in
  // the race: "10s Penalty or Drive-Through"; one tariff, not the SC/VSC scale).
  // `troubled(o)` is the same legal pass as under an SC (a stricken car).
  // A car that came past us may be re-passed: that is the place coming back.
  // Each pass can be charged; reset() is the new race and the red-flag restart.
  const YELLOW_PEN_S = 10;
  function createYellowWatch(windowS, troubled) {
    return makePassWatch(windowS, troubled, true);
  }

  // ── 6. THE PENALTY LEDGER (#7930 member 3, #7506 phase 3, decision D2) ─
  // The one writer of a time penalty: every source adds through addPenalty, so
  // `c.penalty` stays the sum every reader (classification, saves, the wire)
  // already uses, and `c.penaltyWhy` names each distinct reason once, joined by
  // "; " (the results sheet and the radio show it); a second false start after a
  // red-flag re-grid is listed again. `kind` is one of PENALTY_KINDS.
  // Track limits (ISC App. L Ch. IV; 2026 Penalty Guidelines): a time penalty on
  // the 4th strike and on each one after it.
  const TRACK_LIMITS_PEN_S = 5, TRACK_LIMITS_STRIKES = 4;
  const PENALTY_KINDS = Object.freeze(["track-limits", "caution-pass", "blue-flags", "false-start", "suspended-race"]);
  function addPenalty(c, kind, sec, why) {
    if (!PENALTY_KINDS.includes(kind)) throw Error("addPenalty: " + kind);
    c.penalty = (c.penalty || 0) + sec;   // `|| 0`: a stub car without the field must not NaN the total
    // A reason is named once, except a false start: one per start (a red-flag re-grid can earn another).
    const w = c.penaltyWhy;
    if (why && !(w && w.includes(why) && kind !== "false-start")) c.penaltyWhy = w ? w + "; " + why : why;
    return c.penalty;
  }

  // Compound / caution / blue-flag scalars stay module-local. compoundVerdict
  // and passPenaltyS stay module-local too: the short/apply/watch APIs own them.
  return Object.freeze({
    compoundRuleMet, compoundShort, applyCompoundRule,
    exempt, inPit, createPassWatch, createYellowWatch, champOrder,
    createBlueFlagWatch, blueFlagCar, blueSuppressed, BLUE_KEEP_S,
    jumpStartEarlyThrottle, jumpStartFastLaunch,
    JUMP_START_THROTTLE, JUMP_START_REACT_S, JUMP_START_SPEED_VREF,
    JUMP_START_PEN_S, JUMP_START_WHY,
    addPenalty, PENALTY_KINDS, TRACK_LIMITS_PEN_S, TRACK_LIMITS_STRIKES,
  });
})();
