/* Apex 26 — TYRE MODEL: wear, the grip it costs, and the fuel burn that argues
 * with it. This module makes a compound choice mean something over a race
 * distance; the pit lane that lets you do anything about it is the other half.
 *
 * WHY A MODULE AND NOT LINES IN game.js: tests/data/ratchets.json ratchets
 * game.js at its current size, and the grip seam there already takes external
 * scalars (DebrisWorld.marbleGrip). This follows js/race/reliability.js: a
 * small, mostly stateless rules module with an explicit LEVELS scale. The
 * shipped default is "real" (js/data/settings-defaults.js); create(env) seeds
 * from env.raceTyreWear so cold boot matches the store. The stateful half reads
 * ONLY that env — the narrow getter object js/game.js builds — never the G
 * façade (#7896): what this module needs from the game is the list below.
 *   env  raceTyreWear  track  session  lapsTarget  raceWeather  weatherArc
 *        trackWetness()  carWet(c)  night  aTop()  vTop()  LAT_REF
 *
 * THE NUMBER THAT MATTERS MOST IS NOT A PHYSICS NUMBER. Lap options are
 * 3/5/10/25/FULL, and a full Monza is 53 laps of ~124 s — 110 minutes. Real
 * degradation is ~0.06 s/lap, so over a 25-lap stint it accumulates ~1.5 s
 * against a ~21 s pit loss: at real-world rates a stop is never worth making at
 * any distance this game offers. So a compound's LIFE IS A FRACTION OF THE
 * SCHEDULED RACE DISTANCE, not a lap count — a soft is spent at ~67% of
 * whatever you selected and a hyper-soft at ~30% (each row's `life` in js/car/parts.js). That makes a 3-lap blast tyre-free (correct — it
 * should not be a strategy game), a 10-lap race a marginal one-stop, and
 * 25/FULL the classic shape. Research and the numbers behind every constant:
 * docs/research/TYRE-STRATEGY-DESIGN.md.
 *
 * THE ARC MUST NOT REACH THE DRIVER (AGENTS.md §Physics). Nothing here reads
 * the track's curvature LUT or the racing line. Wear integrates the forces the CAR
 * ACTUALLY MADE — lateral and longitudinal utilisation of the friction circle,
 * body slip, kerbs, off-track. That is also the correct physics: sliding wears
 * tyres and corners do not (docs/research/TYRE-STRATEGY-DESIGN.md §2.4).
 */
const TyreModel = (function () {
  "use strict";

  const clamp = M4.clamp;
  // A non-finite input (a corrupt rating, a hook handing back NaN) must cost one
  // neutral tick, not poison the wear integral: clamp() passes NaN through, and
  // 0 * Infinity is NaN. Finite values are returned untouched.
  const fin = (v, d) => (typeof v === "number" && isFinite(v) ? v : d);

  // What the TYRE WEAR race setting means, as a scale on the wear rate. OFF is
  // a TRUE no-op: gripMul/tractionMul/fuelMul all return exactly 1, so
  // tests/specs/physics-characterization.spec.js stays bit-identical with it
  // selected. It is NOT the shipped default any more — the default is "real",
  // and it lives in js/data/settings-defaults.js, NOT at the call site:
  // store.get's _def() makes SettingsDefaults outrank the fallback argument, so
  // the `store.get("tyreWear", ...)` literal in js/game.js decides nothing.
  // create(env) seeds `level` from env.raceTyreWear; game.js's G.raceTyreWear setter also pushes on
  // write. The browser fixtures still pin OFF so a physics baseline measures
  // the driving model rather than this month's default.
  // A set's life is nominal / LEVELS[level] laps — see planLaps().
  const LEVELS = { off: 0, light: 0.55, real: 1 };
  function isLevel(v) { return Object.prototype.hasOwnProperty.call(LEVELS, v); }

  // LATERAL FORCE CURVE — the shape of the tyre past its limit, for the
  // player's per-axle bicycle model in js/physics/player-forces.js (AI cars take the Frenet step
  // and never evaluate it). Input x = cs·α/mu (cornering stiffness times slip
  // angle over the axle's friction limit), output the normalised force in
  // [-1, 1], multiplied back by mu at the call site.
  //
  // Not tanh(x): that saturates at 1 and NEVER falls, so the front could be
  // driven to 16° of slip with the force still at 100 % and a flick at full
  // lock turned the car 2.4× as far as a moderate input at no cost.
  // Tyre feel is the plateau's WIDTH past the peak and the fall's STEEPNESS
  // (docs/notes/PLAYER-PHYSICS-RESEARCH-2026-09.md §4).
  //
  // FRONT (CS_* units): sin(x·k) to the peak at x = CURVE_PEAK_X_F ≈ 1.272 (force mu),
  // then a Gaussian fall to CURVE_FLOOR, width CURVE_FALL_W: ≥ 0.97 to x ≈ 1.8, 0.80
  // at x = 3, floor by x ≈ 4. REAR: gentler (below). Never oscillates, never negative, C¹ at the peak
  // — a Magic Formula with a sharpening E goes NEGATIVE at spin-sized slip
  // angles, which this model reaches every time a car goes round. The floor is
  // the "forgiving" end of the range shipped titles use (0.73 relative in
  // Vehicle Physics Pro's default curve; competition curves drop to ~0.55):
  // overdriving costs a quarter of the grip, enough to make smooth inputs
  // faster than flicks without turning the limit into a cliff on a keyboard.
  const CURVE_PEAK_X = Math.PI / 2;
  // Front peak abscissa (x = cs·α/μ); CURVE_PEAK_X stays π/2 (the rear's). frontUtil
  // reads against it (player-forces.js): ~8° vs ~10.5° of α at CS_FRONT 130.
  const CURVE_PEAK_X_F = (Math.PI / 2) * (8.5 / 10.5); // ~8.4° peak slip at CS_FRONT 130 (was ~10.5°)
  const CURVE_FLOOR = 0.75;
  const CURVE_FALL_W = 1.4;
  // The REAR's fall is gentler and shallower than the front's. Two reasons,
  // one physical and one for the hands on the controls: a rear tyre is the
  // wider, more progressive one, and a rear that lets go as sharply as the
  // front turns every yaw overshoot at a low-speed full-lock turn-in into a
  // spin nobody on a keyboard or a pad can feel coming (measured: 32 m/s, full
  // lock, coasting — rear 22° and gone with the front's parameters; held with
  // these). The front keeps the sharper fall: that is what makes a flick cost
  // grip and understeer legible. Both floors sit inside the "forgiving" range
  // shipped titles use (0.73–0.8 of peak).
  const CURVE_FLOOR_R = 0.80;
  const CURVE_FALL_W_R = 2.0;
  const CURVE_HOLD_R = 2.6;    // the rear holds its peak out to here before the fall starts (x; ≈ 11° at 30 m/s)
  // floor/fallW default to the front's CURVE_FLOOR/CURVE_FALL_W; `hold` picks the rear shape
  // (sine to CURVE_PEAK_X, a plateau to hold, then the fall). Production front callers pass none.
  function lateralCurve(x, floor, fallW, hold) {
    if (hold != null) {
      const ax = Math.abs(x);
      if (ax <= CURVE_PEAK_X) return Math.sin(x);
      if (ax <= hold) return x < 0 ? -1 : 1;
      const d = (ax - hold) / fallW;
      const g = floor + (1 - floor) * Math.exp(-d * d);
      return x < 0 ? -g : g;
    }
    const ax = Math.abs(x);
    const k = (Math.PI / 2) / CURVE_PEAK_X_F;
    if (ax <= CURVE_PEAK_X_F) return Math.sin(x * k);
    const fl = floor ?? CURVE_FLOOR, d = (ax - CURVE_PEAK_X_F) / (fallW ?? CURVE_FALL_W);
    const g = fl + (1 - fl) * Math.exp(-d * d);
    return x < 0 ? -g : g;
  }

  // ── COMPOUND LIFE ─────────────────────────────────────────────────────────
  // Life as a fraction of the scheduled race distance (see the header). Derived
  // from the catalog row's own `cornering` stat rather than authored per row, so
  // a new tyre in js/car/parts.js gets a sane life without a second edit — and
  // so the catalog's grip ladder and its durability ladder cannot drift apart.
  //
  // The curve is exponential because the catalog's cornering spread is
  // multiplicative (0.92 hard → 1.36 hyper-soft) and because a linear fit puts
  // the softest compound at a negative life. Anchored at LIFE_MID for a medium
  // (cornering 1.00) and tuned so the named compounds land where the real ones
  // do relative to each other:
  //
  //   hard 0.92 → 1.06   medium 1.00 → 0.88   soft 1.12 → 0.67   hyper 1.36 → 0.38
  //
  // These are the DERIVED values; the shipped hyper-soft row overrides to 0.30
  // (js/car/parts.js).
  //
  // THE SPREAD IS 2.9x, NOT THE CATALOG'S OWN 5x. Deriving straight off the
  // cornering stat gave the hyper-soft 0.22 of a distance — four stops in a
  // 25-lap race, which is a gimmick and not a strategy. The catalog's cornering
  // spread (0.92 → 1.36) is a CAREER PROGRESSION ladder wearing compound names,
  // about three times wider than a real compound range, so the curve is
  // deliberately flatter than the stat it reads. Real soft-vs-hard stint life is
  // roughly 15-25 laps against 40+, i.e. ~2.3x; at 25 laps the curve would land hyper-soft
  // on 9 (the shipped 0.30 runs 7.5), soft on 17, medium on 22 and hard on 26 — two stops, one stop, one
  // stop, none. That is the strategy space, and it is what these two numbers buy.
  //
  // Every row in js/car/parts.js carries its own `life` (authored from this
  // curve, so the ladder guard and the tool can both read it as plain data).
  // A row may override the curve: `endurance_tyre`, sold as "holds its shape
  // lap after lap", is the deliberate case (the derived value would make it an
  // ordinary mid-life tyre). tests/unit/tyre-model.test.mjs holds the catalog to
  // the trend and to "no grippier tyre also lasts longer".
  const LIFE_MID = 0.88;
  const LIFE_K = 2.31;
  const LIFE_MIN = 0.30, LIFE_MAX = 1.20;
  function deriveLife(cornering) {
    const c = Number(cornering);
    return clamp(LIFE_MID * Math.exp(LIFE_K * (1 - (isFinite(c) ? c : 1))), LIFE_MIN, LIFE_MAX);
  }
  function lifeOf(opt) {
    if (!opt) return LIFE_MID;
    return opt.life != null ? clamp(+opt.life, LIFE_MIN, LIFE_MAX) : deriveLife(opt.cornering);
  }

  // A stint shorter than this many laps is not a stint, it is a gimmick. The
  // floor clears the SHORTEST race the lap ladder offers (3 laps) with margin,
  // so a 3-lap blast on the softest compound finishes on one set however the
  // fraction works out — which is the failure the whole distance-fraction idea
  // exists to prevent. Five, not four: the fuel load (FUEL_LOAD, +22 % on a full
  // tank) took every car in a 5-lap race at a severe circuit past the cliff at
  // 4 (1.13-1.26 at the flag, measured); at 5 the softest set ends a 5-lap race
  // at ~0.95 — used up, not off the cliff.
  const MIN_LIFE_LAPS = 5;
  // Circuits without an authored tyreSeverity (create's severityAt) use this.
  const SEVERITY_DEFAULT = 1.0;
  // TYRE LIFE PER CIRCUIT (#15255): how much longer a set lasts there than its severity alone gives, for every car
  // alike, so a full-distance dry AI field plans the stop count the 2025 race had. Only circuits with a clean 2025
  // pattern the planner missed are listed; the rest are 1. Sources and method: docs/PHYSICS.md "Tyre lives".
  const LIFE_SCALE = Object.freeze({ singapore: 1.7, cota: 1.3, mexico: 1.3, miami: 1.55, abudhabi: 1.2, interlagos: 0.75 });

  // ── LOAD ──────────────────────────────────────────────────────────────────
  // How hard this car is working its tyres THIS TICK, normalised so that a
  // clean racing lap averages ~1.0 and `lifeLaps` therefore means what it says.
  //
  // THE PLAYER AND THE AI ARE MEASURED DIFFERENTLY, AND THAT IS FORCED BY THE
  // ENGINE, not a shortcut. Only human cars run the full bicycle model, so
  // vLat / yawRateCur / axFrac / skidIntensity exist for them and for nobody
  // else (game.js gates all four on `c.human`). An AI car carries its own
  // simpler state — accSm, the kerb and off-track flags — so it is scored on
  // that plus a per-driver style factor. The two are calibrated to the same
  // ~1.0 clean-lap mean, which is what keeps a strategy fight fair.
  // THE REFERENCE IS MEASURED, NOT GUESSED. `lifeLaps` only means what its name
  // says if a clean racing lap scores ~1.0, and the raw weighted sum does not:
  // driven by the autopilot controller (tests/specs/autopilot.spec.js) with this
  // model armed, the DISTANCE-WEIGHTED load of a clean lap came out at
  //
  //   monza 0.35        monaco 0.535        (2026-09-14, tools/lib/harness.mjs)
  //
  // — because lateral load is what wears a tyre and Monza is mostly straight.
  // The ordering is right and worth keeping, so the divisor is set near the
  // middle of that range rather than at either end. Re-measured over three laps
  // with the divisor in (the first pass was dragged down by the standing start
  // and its out-lap), a clean lap now scores:
  //
  //   monza 0.944       monaco 1.221
  //
  // (Re-anchored to 0.49 when the fuel term below landed: a lap now carries a
  // fuel multiplier averaging ~1.11 over a race, so the divisor absorbs it and
  // a MID-RACE clean lap is what scores ~1.0. A lap on full tanks scores more,
  // which is the point of the term.)
  //
  // which at 25 laps gives stints of 28 / 23 / 18 / 8 laps at Monza and
  // 22 / 18 / 14 / 6 at Monaco for hard / medium / soft / hyper-soft. That is
  // the strategy space: at Monza the harder half goes the distance and the soft
  // is a one-stopper; at Monaco everything stops.
  //
  // CAVEAT, and the reason `tyreSeverity` exists. This severity EMERGES from
  // geometry — a circuit with more cornering wears more — while the real thing
  // also turns on speed and surface, and by those Monaco is one of the LOWEST
  // deg circuits on the calendar (0.050 s/lap against Austria's 0.097). So the
  // emergent number is the right shape and the wrong ranking for the slow
  // street circuits, and their defs are where that gets corrected.
  const LOAD_REF = 0.49;
  const LOAD_IDLE = 0.30;    // a tyre rolling in a straight line still wears
  const W_LAT = 0.95;        // squared lateral utilisation — the dominant term
  const W_LONG = 0.30;       // squared longitudinal (braking + traction)
  const W_SLIDE = 0.90;      // body slip: sliding is what actually wears rubber
  const W_KERB = 0.35;
  const W_OFF = 1.20;
  const LOAD_MIN = 0.20, LOAD_MAX = 3.0;
  // OFF-ROAD IS ONE PRICE FOR EVERY CAR (#4936). W_OFF used to sit inside each path's
  // clamp, before that path's own divisor, so a metre of grass cost the player
  // W_OFF/LOAD_REF = 2.45 load units and the AI W_OFF/LOAD_AI_REF = 0.98: the
  // player's stint paid ~2.5x for the same excursion. It is now added AFTER the
  // divide, on the shared normalised scale, at the player's existing price, so the
  // player's load is unchanged to the bit and the AI pays the same for the same grass.
  // LOAD_MAX_N is the player's old ceiling on that scale, shared by both paths.
  const W_OFF_N = W_OFF / LOAD_REF;
  const LOAD_MAX_N = LOAD_MAX / LOAD_REF;

  // Squared, not linear, for two reasons: tyre energy is not linear in load, and
  // it is what makes a tidy lap materially cheaper than a scrappy one — the
  // thing this system exists to reward.
  function humanLoad(c, latRef) {
    const lat = clamp(Math.abs(fin(c.speed, 0) * fin(c.yawRateCur, 0)) / Math.max(1, fin(latRef, 1)), 0, 1.2);
    const lng = clamp(fin(c.axFrac, 0), 0, 1);
    const slide = clamp(fin(c.skidIntensity, 0), 0, 1);
    const raw = clamp(LOAD_IDLE + W_LAT * lat * lat + W_LONG * lng * lng + W_SLIDE * slide
      + (c.onKerb ? W_KERB : 0), LOAD_MIN, LOAD_MAX);
    return finishLoad(raw, LOAD_REF, c);
  }
  // The one finishing tail both load paths share (#4936): divide the clamped sum
  // onto the normalised scale, add the off-road price there, cap at LOAD_MAX_N.
  function finishLoad(clamped, ref, c) {
    return Math.min(LOAD_MAX_N, clamped / ref + (c.offroad ? W_OFF_N : 0));
  }

  // The AI has no slip angle to read, so its lateral term is implicit: a car
  // driving the line at racing pace is doing LOAD_AI_BASE of work by
  // definition, and what varies is how ragged the driver is. Consistency is the
  // right axis — js/physics/ai-drive.js already uses it for mistakes, and a
  // driver who misses braking points is the same driver who abuses tyres.
  //
  // These are authored DIRECTLY on the normalised scale (a mid-rated driver
  // scores ~1.03), which is why there is no LOAD_REF here: the player's raw sum
  // has to be divided into that scale, the AI's is simply written in it.
  // A FULL TANK EATS TYRES. A heavier car works its rubber harder, which is
  // both true and the thing that makes a strategy MIX — harder rubber early,
  // softer late (AiStrategy.stintPlan reads this constant as its FUEL_WEAR, so
  // the plan believes exactly what the sim does, #7896).
  // Applied to both load scales, so the player and the field pay it alike.
  const FUEL_LOAD = 0.22;

  const LOAD_AI_BASE = 0.92;
  const LOAD_AI_STYLE = 0.45;   // full spread across the consistency axis
  const LOAD_AI_LONG = 0.30;
  const LOAD_AI_CARE = 0.12;   // tyre care (#1566, AI-only style axis): ±12 % load
  // …AND THE AI NEEDS ITS OWN DIVISOR, for the reason the player has LOAD_REF.
  // The three constants above were authored to read ~1.03 for a mid driver, but
  // that is the base and the style term ALONE: the longitudinal term adds to
  // every lap, and `update()` then multiplies the whole thing by ~1.11 over a
  // race. LOAD_REF absorbed that fuel factor for the player when the fuel term
  // landed; nothing absorbed it here, so the field quietly ran a fifth hot and
  // `lifeLaps` stopped meaning what its name says on the AI side only.
  //
  // MEASURED (20-lap races, life-laps actually
  // consumed per racing lap, ~200 lap samples each):
  //
  //   monza 1.216      bahrain 1.231      monaco 1.248
  //
  // Tight, because unlike the player's path this one carries no geometry — only
  // consistency and longitudinal accel — so one divisor fits the calendar
  // instead of straddling a range the way LOAD_REF must. Divided AFTER the
  // clamp, exactly as humanLoad does, so the two paths stay the same shape; the
  // off-road price (W_OFF_N) is added after that divide on both (#4936).
  const LOAD_AI_REF = 1.23;
  // An AI car's SIGNED longitudinal accel. `accSm` is engine pull only: written
  // on the throttle branch, never below 0 and stale under the brake, so the
  // model never saw an AI car brake (Monza VM: accSm min 0, axle tilt pinned
  // at AXLE_REST). `corridorAccel` (game.js) is the observed accel, braking
  // and grass included; accSm stays the fallback for a car without one.
  // Measured 2026-10-10, Monza 22 cars, 80 s: mean aiLoad 0.852 -> 0.866 (+1.6 %),
  // inside the calendar spread LOAD_AI_REF was fitted to, so it stands.
  function aiLong(c) { return fin(c.corridorAccel, fin(c.accSm, 0)); }
  function aiLoad(c, aTop) {
    const cons = clamp(fin(c.consistency, 0.75), 0, 1);
    const lng = clamp(fin(Math.abs(aiLong(c)) / Math.max(1, aTop), 0), 0, 1);
    const care = 1 - LOAD_AI_CARE * clamp(fin(c.tyreCare, 0), -1, 1);
    return finishLoad(clamp((LOAD_AI_BASE + LOAD_AI_STYLE * (1 - cons) + LOAD_AI_LONG * lng * lng) * care,
      LOAD_MIN, LOAD_MAX), LOAD_AI_REF, c);
  }

  // ── GRIP ──────────────────────────────────────────────────────────────────
  // Piecewise: linear across the tyre's life, then a knee. The knee is the
  // "cliff" — real modern compounds mostly degrade linearly (Pirelli tried to
  // re-engineer a cliff for 2016 and failed), so the steep part is deliberately
  // only reachable by a driver who ignored every warning the HUD gave them.
  //
  // DROP_LIN is 5% of lateral grip across a full stint, which lands the
  // fresh-vs-worn delta at the 1-2 s/lap the real sport measures. DROP_CLIFF is
  // per unit of wear PAST life, so a lap or two over is survivable and five is
  // not. GRIP_FLOOR stops a forgotten set from turning the car into a boat.
  //
  // The cliff was 0.25 with a 0.70 floor, and a set run a whole life past its
  // end still had 70 % grip — "the tyres are gone" and nothing happened, which
  // is what players reported. 0.50 costs a quarter of the grip half a life
  // over, and the floor at 0.55 is a car that can still be nursed to the pits.
  const DROP_LIN = 0.05;
  const DROP_CLIFF = 0.50;
  const GRIP_FLOOR = 0.55;
  // A tyre that lost only CORNERING grip reads as a handling bug rather than a
  // worn tyre, so traction and braking take a share of the same drop — smaller,
  // because degradation really is mostly lateral.
  const LONG_SHARE = 0.45;

  function gripFor(wear) {
    const w = Math.max(0, wear || 0);
    return clamp(1 - DROP_LIN * Math.min(w, 1) - DROP_CLIFF * Math.max(0, w - 1), GRIP_FLOOR, 1);
  }

  // ── PER-AXLE ──────────────────────────────────────────────────────
  // One wear number makes every set go off the same way, and that is not how a
  // driver experiences a tyre: fronts going means the car stops turning in,
  // rears going means it steps out on exit. Those are opposite complaints with
  // opposite answers — brake earlier vs. get on the throttle later — so the
  // split is what turns "the tyres are done" into something you can drive
  // around (docs/research/TYRE-STRATEGY-DESIGN.md §5.4).
  //
  // It is a BIAS ON THE SAME INTEGRATION, not a second model. The two shares
  // average to exactly 1, so c.tyreWear — the number the strategy planner, the
  // AI, the HUD and the pit call all read — is untouched, and what differs is
  // only the grip each axle sees. Braking loads the front and brake bias says
  // how much; traction loads the rear; the resting split leans slightly front
  // because a car set up for a race is understeer-limited on purpose.
  //
  // Only the PLAYER consumes it: js/physics/player-forces.js runs the per-axle
  // bicycle model for human cars alone (muF/muR), so an AI car accumulates the two numbers for
  // telemetry and drives on the mean. Same asymmetry the load model documents.
  const AXLE_LONG = 0.55;   // a full-effort brake or traction event tips this far
  const AXLE_REST = 0.06;   // the front's tilt on a neutral, purely lateral lap
  const AXLE_BB = 1.8;      // brake bias authority over the braking tilt
  const BB_REF = PhysicsConsts.BB_REF;   // 0.56 — the split with no front/rear tilt

  /** Signed longitudinal effort: -1 full braking .. +1 full traction. */
  function longSigned(c, aTop) {
    if (c.human) return ((c.axEstSm || 0) < 0 ? -1 : 1) * clamp(fin(c.axFrac, 0), 0, 1);
    return clamp(fin(aiLong(c) / Math.max(1, aTop), 0), -1, 1);
  }
  /** The tilt d (front share 1 + d, rear 1 - d: averages to exactly 1): update()'s per-car-per-step read, no array. */
  function axleTilt(c, aTop) {
    const lng = longSigned(c, aTop);
    const bb = c.brakeBias != null && isFinite(c.brakeBias) ? c.brakeBias : BB_REF;
    // One expression for both directions: braking is lng < 0, so -lng tilts
    // front, and traction is lng > 0, so -lng tilts rear. Brake bias only gets
    // a say over the braking half — it does not move a traction event.
    const bias = lng < 0 ? clamp(1 + AXLE_BB * (bb - BB_REF), 0.3, 1.7) : 1;
    return clamp(AXLE_REST - lng * AXLE_LONG * bias, -0.9, 0.9);
  }
  const AXLE_EVEN = Object.freeze({ f: 1, r: 1 });

  // ── TEMPERATURE ───────────────────────────────────────────────────────────
  // TWO STATES, and the second one is not decoration. Real tyres fail in two
  // opposite ways that a single temperature cannot tell apart
  // (docs/research/TYRE-STRATEGY-DESIGN.md §2.2): GRAINING is SURFACE damage
  // from cold or sliding rubber, costs 0.1-0.3 s/lap, and drives itself clean
  // again; BLISTERING is BULK damage from a core that got too hot, costs
  // 1 s/lap or more, and never recovers. One state gives you one failure and
  // therefore no decision — with two, backing off is a real move.
  //
  // What this buys, in the order it matters:
  //   1. THE OUT-LAP. A fresh slick leaves the pits cold, and that costs about
  //      0.1 s on a soft (life 0.67), 0.3 s on a medium (0.88) and 0.5 s on a
  //      hard (1.05) against the same set held at its optimum (#15382; the
  //      conditions and spread: docs/PHYSICS.md, "A fresh slick"). It takes the
  //      edge off an undercut on a hard and hardly touches one on a soft.
  //   2. PUSH VS MANAGE. Overheat a set and it goes off NOW and comes back if
  //      you ease — the one tyre decision a 5-lap race can contain.
  //   3. COMPOUND CHARACTER. Softs reach their window in 10-30 s of the out-lap,
  //      hards in 24 s to over a lap, so the compound choice reaches it too.
  //
  // Degrees Celsius, because that is the unit the research is in and the unit a
  // HUD can show. Everything is 0/no-op while the setting is off.
  const T_AMBIENT = { dry: 30, overcast: 22, fog: 18, wet: 16, rain: 13, snow: -2 };
  // NIGHT (#15546): the air is cooler and, with no sun on it, the asphalt keeps only a share of its daytime lead over
  // the air. Applied on top of the day figure, so a weather arc blends as it does by day; coolFor keeps the DAY reference.
  const T_NIGHT_AIR = 4, NIGHT_TRACK_K = 0.25;
  const T_BLANKET = 70;      // slick blanket. FIA C10.8.4 specifies the heater, not the set-point
  const T_INTER_BLANKET = 60; // intermediates. A wet (tread 2) is not blanketed: it leaves at ambient
  function blanketTemp(tread, amb) { return tread === 2 ? amb : tread === 1 ? T_INTER_BLANKET : T_BLANKET; }
  // Optimum window, per compound. Real slicks want 90-140 C by compound and the
  // usable band between "too cold to grip" and "too hot to survive" is only
  // 15-20 C wide. Softer compounds work cooler, so the optimum is derived from
  // `life` — the same number the whole model is keyed on — rather than authored
  // twice. Soft (0.48) lands ~91 C, medium (0.88) 105 C, hard (1.05) ~111 C.
  // Treaded tyres work cold: own optimum by `tread` (1 inter, 2 wet), not the slick line (#7741).
  const T_OPT_MID = 105, T_OPT_SPAN = 35, T_WINDOW = 18;
  // Module-level tables, not a literal per call: optTemp/coolFor run per car per tick (hunt 2026-12-12 H5).
  const TREAD_OPT = Object.freeze([, 75, 60]), TREAD_WX = Object.freeze([, "wet", "rain"]);
  function optTemp(life, tread) { return TREAD_OPT[tread] || T_OPT_MID + T_OPT_SPAN * ((life == null ? LIFE_MID : life) - LIFE_MID); }

  // Heating is slip power: how hard the tyre is working times how fast the car
  // is going. Cooling is airflow toward ambient AND conduction toward the
  // track surface — asphalt runs warmer than air in the dry and near air when
  // wet (oxiphysics: Q_gen = slip_force·slip_speed, Q_cool = k·(T − T_sink);
  // docs.rs/oxiphysics-vehicle tire.rs TireTemperatureModel). Calibrated so a
  // clean racing lap settles inside the window from a 30 C ambient. Straight off
  // the blankets, at load 1.1 and 0.75 of vTop, a soft (life 0.67) reaches the
  // window in 5.5 s, a medium (0.88) in 12 s, a hard (1.05) in 21 s (unit-pinned).
  //
  // HEAT_ROLL is the free-rolling / load·speed term that kept clean-lap
  // equilibria; HEAT_SLIP adds the oxiphysics slip_force·slip_speed term on top
  // (slide × load × vFrac). Both are starters to tune. COOL_V is deliberately
  // small: cooling rises with airflow, but heating rises with speed too, and a
  // large COOL_V makes them cancel until temperature stops depending on pace
  // at all. At 1.5 a flat-out lap equilibrated at 144 C against a 100 C
  // optimum — measured, and the reason both this and HEAT_K came down.
  const HEAT_K = 7.8, HEAT_ROLL = 1.0, HEAT_SLIP = 0.55;
  // Safety-car weave (#13593): modest extra slip heat. Race control stamps
  // c._scWeave (0..1) under the SC; 0 leaves the thermal step bit-identical.
  const WEAVE_SLIDE = 0.35;
  // Caution wear (#16674): race control stamps c._scCaution at VSC and above.
  const CAUTION_WEAR = 0.40;
  const COOL_V = 0.8;
  // Fraction of the thermal sink that is the asphalt (rest is air). oxiphysics
  // cools toward one ambient; we blend air + track so a hot dry surface holds
  // heat and a wet/cold one pulls it down, without a second coefficient that
  // would break the coolFor equilibrium solve.
  const SINK_TRACK = 0.45;
  // Track surface above air temperature by weather. Dry asphalt under sun is
  // the biggest delta; rain closes the gap.
  const T_TRACK_DELTA = { dry: 18, overcast: 10, fog: 5, wet: 3, rain: 1, snow: 0 };
  /** Track/air temperature for the current conditions. While a weather arc
   *  runs it moves WITH the arc, as the road's wetness does (TyreModel
   *  wetness): read off raceWeather alone it jumped 30 -> 13 C on the tick
   *  the weather flipped, minutes before the road was wet. */
  const tAmb = (w) => T_AMBIENT[asRain(w)] ?? T_AMBIENT.dry;
  const tTrackDelta = (w) => T_TRACK_DELTA[asRain(w)] ?? T_TRACK_DELTA.dry;
  // Progress of the temperature blend. A local shower (arc.cell) outlives its ramp and then dries back to the
  // start weather with the arc's own drying lag (tauD, else weather-arc.js's TAU_DRY); holding f = 1 until the arc let go stepped the air 13 -> 30 C
  // and the asphalt 14 -> 48 C in one tick (R1, LIVE-DEBUGGER-RACE-2026-10-16).
  // WeatherArc.TAU_DRY is read at call time, never copied: weather-arc.js loads after this file, and a private
  // copy would drift from the road's own dry-back when that lag is retuned (#12621).
  function arcFrac(arc) {
    if (arc.cell && arc.t >= arc.cell.life) return Math.exp(-(arc.t - arc.cell.life) / (arc.tauD || WeatherArc.TAU_DRY));
    return clamp(arc.t / arc.dur, 0, 1);
  }
  // A re-targeted arc starts at amb0/trk0, the temperatures when armed (arcTemps of the arc it replaced, #9140 H3).
  // An arc's seeds are DAY figures (arcTemps passes no `night`): the night term goes on last, once.
  function ambientAt(arc, weather, night) {
    const drop = night ? T_NIGHT_AIR : 0;
    if (!(arc && arc.dur > 0 && arc.from && arc.to)) return tAmb(weather) - drop;
    const a0 = arc.amb0 ?? tAmb(arc.from);
    return a0 + (tAmb(arc.to) - a0) * arcFrac(arc) - drop;
  }
  /** `a` is the air temperature ambientAt gave for the same `night`. */
  function trackTempAt(arc, weather, a, night) {
    const k = night ? NIGHT_TRACK_K : 1;
    if (!(arc && arc.dur > 0 && arc.from && arc.to)) return a + tTrackDelta(weather) * k;
    const d0 = arc.trk0 != null && arc.amb0 != null ? arc.trk0 - arc.amb0 : tTrackDelta(arc.from);
    return a + d0 * k + (tTrackDelta(arc.to) - d0) * k * arcFrac(arc);
  }
  const arcTemps = (arc, amb0 = ambientAt(arc)) => ({ amb0, trk0: trackTempAt(arc, 0, amb0) });
  // The carcass follows the surface slowly and sheds heat slowly: a ~35 s time
  // constant against the surface's ~9 s. That gap IS the graining/blistering
  // distinction — the surface can be cold while the core is fine, and the core
  // can be cooking while the surface reads normal.
  const EXCH = 0.020, COOL_B = 0.008;
  // Softer compounds switch on faster (the seconds are at the calibration note above).
  function warmRate(life) { return clamp(1.35 - 0.4 * ((life == null ? LIFE_MID : life) / LIFE_MID), 0.7, 1.5); }

  // EACH COMPOUND EQUILIBRATES NEAR ITS OWN WINDOW at racing load, and that has
  // to be built in rather than hoped for. Scaling only the HEAT by warmRate made
  // a soft both heat faster AND want less heat, so it settled 19 C ABOVE its
  // window and was permanently overheating — measured at 128 C against a 91 C
  // optimum. Cooling is therefore solved for: given the reference lap below,
  // pick the cooling coefficient that puts equilibrium on the optimum. What
  // still differs between compounds is the TIME CONSTANT (both terms scale
  // together): softs switch on sooner than hards, the order the research gives,
  // but in seconds where it says laps.
  //
  // "Near": the solve omits tempInto's EXCH drain, so a dry slick settles 2-5 C UNDER it, inside T_WINDOW (unit-pinned).
  //
  // The reference SINK is fixed at dry air+track on purpose: solving against
  // the live weather would put every compound on its optimum in every weather,
  // and a cold track is supposed to give you a cold tyre. Reference assumes a
  // clean lap (slide ≈ 0) so HEAT_ROLL alone sets the equilibrium; HEAT_SLIP
  // only fires when the car is actually sliding. Inter/wet solve against wet/rain, so they run hot in the dry.
  const T_REF_LOAD = 1.10, T_REF_V = 0.95;
  function sinkOf(amb, track) {
    const tr = track != null && isFinite(track) ? track : amb;
    return (1 - SINK_TRACK) * amb + SINK_TRACK * tr;
  }
  function coolFor(life, tread) {
    const wx = TREAD_WX[tread] || "dry", refAmb = T_AMBIENT[wx];
    const refSink = sinkOf(refAmb, refAmb + T_TRACK_DELTA[wx]);
    const rise = Math.max(20, optTemp(life, tread) - refSink);
    return HEAT_K * warmRate(life) * HEAT_ROLL * T_REF_LOAD * T_REF_V / ((1 + COOL_V * T_REF_V) * rise);
  }

  /** One tick of the two-state thermal model, writing [surface, bulk] °C into `out`.
   *  `slide` is body-slip intensity 0..1 (human only); `track` is asphalt °C; `tread` 1 inter, 2 wet. */
  // update() passes one scratch pair per instance: 22 cars x 60 Hz of fresh arrays otherwise.
  // Both are computed from the OLD ts/tb before either is written, so passing
  // the car's own state in and assigning out[] after cannot alias.
  function tempInto(out, ts, tb, load, vFrac, amb, track, life, slide, dt, tread) {
    const w = warmRate(life);
    const v = clamp(vFrac, 0, 1);
    const ld = Math.max(0, load);
    const sl = clamp(slide || 0, 0, 1);
    // Q_gen ≈ rolling (load·v) + slip_force·slip_speed (slide·load·v).
    const heat = HEAT_K * w * (HEAT_ROLL * ld * v + HEAT_SLIP * sl * ld * v);
    const sink = sinkOf(amb, track);
    const cool = coolFor(life, tread) * (1 + COOL_V * v) * (ts - sink);
    const ns = ts + (heat - cool - EXCH * (ts - tb)) * dt;
    const nb = tb + (EXCH * (ts - tb) - COOL_B * (tb - amb)) * dt;
    // Finite guard: M4.clamp passes NaN through (comparisons are false), so a
    // pathological dt (or NaN heat term) would poison tyreTs/tyreTb forever
    // and take grip with it. Fall closed to the previous finite state / 0.
    out[0] = Number.isFinite(ns) ? clamp(ns, -40, 400) : (Number.isFinite(ts) ? ts : 0);
    out[1] = Number.isFinite(nb) ? clamp(nb, -40, 400) : (Number.isFinite(tb) ? tb : 0);
    return out;
  }

  // Grip against the window. Quadratic either side so the edges are forgiving
  // and the extremes are not; TEMP_FLOOR stops a stone-cold set from being
  // undriveable rather than merely slow.
  const COLD_PEN = 0.12, HOT_PEN = 0.12, TEMP_SPAN = 40, TEMP_FLOOR = 0.80;
  function tempGrip(ts, life, tread) {
    if (ts == null) return 1;
    const opt = optTemp(life, tread);
    const cold = Math.max(0, (opt - T_WINDOW) - ts) / TEMP_SPAN;
    const hot = Math.max(0, ts - (opt + T_WINDOW)) / TEMP_SPAN;
    return clamp(1 - COLD_PEN * cold * cold - HOT_PEN * hot * hot, TEMP_FLOOR, 1);
  }

  // HEAT WEARS (#15546): above its window a set wears faster, up to 1 + HOT_WEAR at TEMP_SPAN over the edge and
  // no more beyond; exactly 1 inside the window and below it.
  const HOT_WEAR = 0.6;
  function hotWear(ts, life, tread) {
    const over = ts - (optTemp(life, tread) + T_WINDOW);
    return over > 0 ? 1 + HOT_WEAR * Math.min(1, over / TEMP_SPAN) : 1;
  }

  // GRAINING accumulates when the SURFACE is below its window and the tyre is
  // sliding — cold rubber tears rather than keys into the road — and heals once
  // the surface is back in the window. Recoverable by construction.
  // BLISTERING accumulates when the BULK is over its limit and never heals.
  const GRAIN_RATE = 0.055, GRAIN_HEAL = 0.02, GRAIN_GRIP = 0.05;
  const BLIST_OVER = 35, BLIST_RATE = 0.0012, BLIST_GRIP = 0.14;
  function grainStep(grain, ts, life, slide, dt, tread) {
    const opt = optTemp(life, tread);
    const cold = clamp(((opt - T_WINDOW) - ts) / TEMP_SPAN, 0, 1);
    const g = (grain || 0) + (cold > 0 ? GRAIN_RATE * cold * clamp(slide, 0, 1) : -GRAIN_HEAL) * dt;
    return clamp(g, 0, 1);
  }
  function blisterStep(blister, tb, life, dt, tread) {
    const over = tb - (optTemp(life, tread) + T_WINDOW + BLIST_OVER);
    return clamp((blister || 0) + (over > 0 ? BLIST_RATE * over * dt : 0), 0, 1);
  }
  /** The two surface defects, as one grip multiplier. */
  function defectGrip(grain, blister) {
    return clamp(1 - GRAIN_GRIP * clamp(grain || 0, 0, 1) - BLIST_GRIP * clamp(blister || 0, 0, 1), 0.6, 1);
  }

  // ── FUEL ──────────────────────────────────────────────────────────────────
  // The counterweight, and the reason a stint has a SHAPE rather than a slope.
  // The car burns off fuel and gets faster while the tyre goes off and gets
  // slower; where those two curves cross is the pit window, and without this
  // term the crossing does not exist (docs/research/TYRE-STRATEGY-DESIGN.md §2.5).
  //
  // Scaled by the scheduled distance for the same reason life is: a 3-lap race
  // carries three laps of fuel, not a 305 km load. FUEL_ACCEL is the
  // acceleration penalty at a full tank. The tank drops by 1/n at each line
  // crossing (fuelFrac below counts COMPLETED laps), so the burn is a per-lap
  // staircase, not a linear drain: lap 1 runs at a full tank throughout and
  // the mean load over an n-lap race is (n+1)/(2n), not 1/2. LOAD_REF and
  // LOAD_AI_REF were measured on that staircase; smoothing it would move them.
  // A DESIGN SHORTCUT, kept by Bryce (#15213): a real 2026 car starts on ~70 kg, worth ~2.1-2.8 s a lap;
  // here a full tank costs ~0.3-0.7 s a lap at the start (docs/PHYSICS.md, "Fuel is a small effect").
  const FUEL_ACCEL = 0.060;
  const FUEL_VMAX = 0.012;
  // `c.lap` counts LINE CROSSINGS: the start crossing makes it 1 and the
  // winner takes the flag on lapsTarget + 1 (RaceControl.finishOrder). Laps
  // COMPLETED is one less. Reading the crossing count as laps done burned 1/n
  // of the fuel at the start and ran the whole final lap on an empty tank
  // (a 1-lap race was empty 14 m after the lights) — 2026-09-24.
  const lapsDone = (lap) => Math.max(0, (lap || 0) - 1);
  function fuelFrac(c, lapsTarget) {
    const n = Math.max(1, lapsTarget || 1);
    // `fuelLap` (race-control / red-flag restart) is a crossing count too: the
    // most crossings this car has physically driven, so a restart or a
    // backward crossing never refills the tank. Both read through lapsDone.
    return clamp(1 - lapsDone(c.fuelLap == null ? c.lap : c.fuelLap) / n, 0, 1);
  }

  // ── COUNTERFACTUAL FREEZES (the LEARN Stint drill, #6559 step 16) ───────────
  // A what-if branch holds one of the two curves still to show the other:
  // { fuel: true } holds the PACE at the tank it had when frozen (wear only;
  // the wear load still reads the real tank), { wear: true } stops the wear
  // integral (fuel only). ONLY
  // DrillFork.freeze writes it, inside a branch, and DrillFork's restore thaws
  // every car, so a live race never sees an entry: with nothing frozen every
  // lookup misses and every number is byte-identical.
  const frozen = new WeakMap();
  function freeze(c, spec) {
    if (!c || !spec || !(spec.fuel || spec.wear)) return thaw(c);
    frozen.set(c, Object.freeze({ fuelLap: spec.fuel ? (c.fuelLap == null ? c.lap : c.fuelLap) || 0 : null, wear: !!spec.wear }));
    return true;
  }
  function thaw(c) { if (c) frozen.delete(c); return false; }
  const frozenOf = (c) => (c ? frozen.get(c) || null : null);

  // ── COMPOUND RECORDS ──────────────────────────────────────────────────────
  // Every car carries the same shape whether its compound came from the garage
  // catalog (the player and the MY TEAM team-mate) or from an AI class draw.
  // `off` is the AI's pace offset ONLY: the player's compound pace already lives
  // in mods.cornering via the catalog stat, and adding it here would double-count.
  // THE WET CLASSES ARE NOT OPTIONAL. An AI field with only slicks cannot answer
  // a dry->rain arc: it pits for the weather, fits another slick, is still on
  // the wrong tyre, and pits again — measured as a stop every lap. The two wet
  // rows are what make the weather call terminate.
  // The HUD/strip letter for a compound, from its LIFE and tread. One
  // classifier, because there were two: AI_CLASS below codes its soft at life
  // 0.48 "S", while optionRecord's inline ladder cut at 0.40 — so every soft in
  // the player's catalog (Soft 0.67, Super Soft 0.50, Sprint Soft 0.44,
  // C5 0.52, P Zero Red 0.56) read "M" on the strip while an AI on a longer-
  // lived compound read "S". Only the two one-lap specials fell under 0.40.
  // The boundaries sit in the catalog's own gaps (parts.js): softs run
  // 0.30-0.67, mediums 0.76-0.88, hards 1.00 up.
  function codeForLife(life, tread) {
    if (tread === 2) return "W";
    if (tread === 1) return "I";
    return life < 0.70 ? "S" : life < 0.95 ? "M" : "H";
  }

  const AI_CLASS = {
    soft:   { code: "S", life: 0.48, off: 0.004,  tread: 0, colour: [0.92, 0.12, 0.10] },
    medium: { code: "M", life: 0.74, off: 0,      tread: 0, colour: [0.96, 0.80, 0.10] },
    hard:   { code: "H", life: 1.05, off: -0.004, tread: 0, colour: [0.90, 0.90, 0.93] },
    // No `mods` on a class: a treaded set is fitted at the AI's cost, 1 + off on speed (wetModsFor,
    // #5289), and a slick class's pace is its `off` (#11720 T1: authored wet mods never reached a car).
    inter:  { code: "I", life: 1.00, off: -0.010, tread: 1, colour: [0.10, 0.72, 0.24] },
    wet:    { code: "W", life: 1.10, off: -0.020, tread: 2, colour: [0.10, 0.40, 0.92] },
  };
  function classRecord(cls) {
    const t = AI_CLASS[cls] || AI_CLASS.medium;
    // `mods: null` keeps the record shape optionRecord returns (a catalog slick carries its row's mods).
    return { id: cls, code: t.code, life: t.life, off: t.off, tread: t.tread || 0, colour: t.colour, mods: null };
  }
  // Which tread the conditions ask for: slick / intermediate / full wet. The
  // same ladder js/physics/consts.js WET_GRIP is indexed by, so "the right tyre"
  // means the one that actually wins there.
  // Module scope, not an arrow built inside wetness(): gripMult() reads wetness for every car, several
  // times a step, and the closure was a fresh allocation each time (PERF-HUNT-2 S10).
  // STORM IS RAIN ON THE ROAD (js/race/storm.js asRain): standing water is
  // standing water, so every weather-keyed table here reads a storm as rain —
  // wetness, tread, ambient and track temperature. The tables had no "storm"
  // row, so a fixed STORM race read as DRY: wetness 0, slicks, 30 °C air.
  function asRain(w) { return w === "storm" ? "rain" : w; }
  // SNOW (#15113): a full-wet road with its own grip (weatherGrip) and temperature rows, so asRain never folds it into rain.
  function wetValue(w) { return w === "rain" || w === "storm" || w === "snow" ? 1 : w === "wet" ? 0.5 : 0; }
  // The `arc` lerp is not a production path: game.js always hands create() a
  // trackWetness (weather-arc.js's lagged road state) and every other caller
  // passes null. It serves create()'s followWeather fallback for an env with no
  // trackWetness (the unit harnesses) and the frozen arcs() rows in tyre-model.test.mjs.
  function wetness(weather, arc) {
    if (!arc) return wetValue(weather);
    const f = clamp(arc.t / Math.max(1, arc.dur), 0, 1);
    return wetValue(arc.from) + (wetValue(arc.to) - wetValue(arc.from)) * f;
  }
  // `weather` "snow" (#15113) reads the snow row; a caller that passes no id prices water.
  function weatherGrip(tread, w, weather) {
    const table = PhysicsConsts.WET_GRIP, t = Number.isInteger(tread) && tread >= 0 && tread <= 2 ? tread : 0;
    if (w === 0) return table.dry[t];
    w = clamp(fin(w, 0), 0, 1);
    const g = w <= 0.5 ? table.dry[t] + (table.wet[t] - table.dry[t]) * w * 2 : table.wet[t] + (table.rain[t] - table.wet[t]) * (w - 0.5) * 2;
    return weather !== "snow" ? g : w === 1 ? table.snow[t] : g * (1 + (table.snow[t] / table.rain[t] - 1) * w);
  }
  // THE WET LADDER (one home, #7434): wetness >= WET_ROAD is a wet road (inter
  // tread), >= RAIN is rain / standing water (full wet). game.js reads both.
  const WET_ROAD = 0.25, RAIN = 0.72;
  function treadFor(weather, wetness) {
    if (Number.isFinite(wetness)) return wetness >= RAIN ? 2 : wetness >= WET_ROAD ? 1 : 0;
    return weather === "rain" || weather === "storm" || weather === "snow" ? 2 : weather === "wet" ? 1 : 0;
  }
  // A TREADED TYRE ON A DRY ROAD WEARS OUT (#15546): with no water to cool and float them the tread blocks tear, the
  // full wet's deeper ones sooner. Extra wear by tread, exactly 1 at WET_ROAD and above, the full factor on a dry
  // road, linear between. The factors put a dry road's order at full wet, inter, then the AI's soft (docs/PHYSICS.md).
  const DRY_WEAR = Object.freeze([1, 2.5, 3.8]);
  function dryWear(tread, wetness) {
    const k = DRY_WEAR[tread] || 1;
    return k > 1 && wetness < WET_ROAD ? 1 + (k - 1) * (1 - Math.max(0, wetness) / WET_ROAD) : 1;
  }
  // WET TRACTION (#15216): the whole grip loss at a standstill, none by TRACTION_V (vStd), exactly 1 in the dry (docs/PHYSICS.md).
  const TRACTION_V = 40;
  function tractionMul(grip, wetness, speedStd) {
    if (!(wetness > 0) || !(speedStd < TRACTION_V)) return 1;
    return 1 - clamp(1 - grip, 0, 1) * Math.min(1, wetness / WET_ROAD) * (1 - speedStd / TRACTION_V);
  }
  function classForTread(tread) { return tread === 2 ? "wet" : tread === 1 ? "inter" : null; }
  function bestTread(w) {
    const g0 = weatherGrip(0, w), g1 = weatherGrip(1, w), g2 = weatherGrip(2, w);
    return g2 > g1 && g2 > g0 ? 2 : g1 > g0 ? 1 : 0;
  }
  // A car's grip tread: null = treadFor (the field); c.wxFollow = its one set (#5253).
  function treadOf(c, weather, wetness) {
    if (!c) return 0;
    if (c.wxFollow && c.tyre) return c.tyre.tread || 0;
    return c.tread == null ? treadFor(weather, wetness) : c.tread;
  }
  /** game.js gripMult(c): `mean` lap-mean wetness, `surface` the road under the car. */
  function carGrip(c, weather, mean, surface) {
    return blendedTreadGrip(c, treadOf(c, weather, mean), surface, null, 1, weather);
  }
  function blendedTreadGrip(c, tread, surface, speedStd = null, aquaMul = 1, weather) {
    const g = weatherGrip(tread, surface, weather) * aquaMul;
    if (!c || !c.wxFollow || !(c.wxMix < 1) || c.wxPrev == null) return g;
    // An automatic change blends each tread's effective grip at the same speed and surface.
    const oldAqua = speedStd == null ? 1 : aquaplane(speedStd, surface, c.wxPrev);
    const oldGrip = weatherGrip(c.wxPrev, surface, weather) * oldAqua;
    return oldGrip + (g - oldGrip) * clamp(c.wxMix, 0, 1);
  }

  // ── AQUAPLANING ───────────────────────────────────────────────────────────
  // Above a speed, a tyre in STANDING water rides up on a water wedge and the
  // contact patch goes — grip that WET_GRIP (a wet-road table, speed-blind)
  // never takes. NASA's Horne puts total dynamic hydroplaning of a smooth
  // tyre at Vc ≈ 9·√p knots (p in psi): ≈ 83–99 km/h at 25–35 psi
  // (https://ntrs.nasa.gov/api/citations/19690011094/downloads/19690011094.pdf);
  // tread delays it by draining the wedge, more so the more it can move —
  // Pirelli: an intermediate clears ~35–40 L/s at speed, a full wet about twice
  // that (https://www.pirelli.com/global/en-ww/race/when-it-s-time-to-change-from-slick-to-wet-tyres-in-formula-1).
  // So the ONSET is per tread: a slick goes early, an inter much later, a full
  // wet only near top speed. Horne's figure is for fully flooded pavement; a
  // race track's film is thinner and an F1 slick is wide and fast-rotating, so
  // the slick onset sits above it (an F1 slick in heavy rain is undriveable at
  // straight-line speed, not at 90 km/h). Numbers: docs/notes/WEATHER-ROADMAP-2026-10-14.md.
  //
  // ONLY IN STANDING WATER: below AQUA_WET (treadFor's full-wet threshold,
  // where the road is "rain") the multiplier is exactly 1, so a dry or damp
  // race — and the characterization baseline — is untouched to the bit. Depth
  // ramps from AQUA_WET to 1. Speeds are on the STANDARD scale (vStd), so the
  // onset rides OVERALL SPEED like every other speed threshold.
  //
  // NOT A CLIFF: loss = AQUA_LOSS · depth · r², r the fraction of AQUA_RAMP
  // past onset — zero slope at onset, the full loss AQUA_RAMP above it.
  const AQUA_WET = RAIN;                           // wetness where standing water starts (treadFor's full-wet line)
  const AQUA_ONSET = Object.freeze([140 / 3.6, 215 / 3.6, 290 / 3.6]);   // m/s std: slick / inter / full wet
  const AQUA_RAMP = 70 / 3.6;                      // m/s std from onset to the full loss
  const AQUA_LOSS = 0.5;                           // grip fraction lost at full depth, full ramp: floor 0.5
  const AQUA_AI = 0.1;                             // the loss an AI driver will accept before it lifts (aquaplaneSafeV)
  function aquaDepth(wetness) { return clamp((fin(wetness, 0) - AQUA_WET) / (1 - AQUA_WET), 0, 1); }
  function aquaTread(tread) { return Number.isInteger(tread) && tread >= 0 && tread <= 2 ? tread : 0; }
  /** Grip multiplier in (0, 1] for a tyre at `speedStd` (m/s, vStd scale) on a road at `wetness`. */
  function aquaplane(speedStd, wetness, tread) {
    const d = aquaDepth(wetness);
    if (!(d > 0)) return 1;
    const r = clamp((Math.abs(fin(speedStd, 0)) - AQUA_ONSET[aquaTread(tread)]) / AQUA_RAMP, 0, 1);
    return 1 - AQUA_LOSS * d * r * r;
  }
  /** The std speed above which aquaplaning costs more than AQUA_AI — where an
   *  AI driver lifts. Infinity when the water is never that deep. */
  function aquaplaneSafeV(wetness, tread) {
    const full = AQUA_LOSS * aquaDepth(wetness);
    if (!(full > AQUA_AI)) return Infinity;
    return AQUA_ONSET[aquaTread(tread)] + AQUA_RAMP * Math.sqrt(AQUA_AI / full);
  }
  // game.js's per-car read, pooled (it runs for every car every step): the
  // tread resolves exactly as its gripMult(c) does (carGrip) — a fitted set's
  // own, else the tread the LAP MEAN `mean` calls for; `wetness` (the surface
  // under the car) sets the water depth (#6611 RW6) and weather grip. No `mean`: wetness.
  // `grip` includes the automatic tread blend; `safeV` still reads the fitted tread.
  const _aq = { mul: 1, safeV: Infinity, grip: 1 };
  function aquaInto(c, speedStd, weather, wetness, mean) {
    const tread = treadOf(c, weather, mean ?? wetness);
    _aq.mul = aquaplane(speedStd, wetness, tread);
    _aq.safeV = aquaplaneSafeV(wetness, tread);
    _aq.grip = blendedTreadGrip(c, tread, wetness, speedStd, _aq.mul, weather);
    return _aq;
  }
  // The catalog row IS the compound (docs/research/TYRE-STRATEGY-DESIGN.md §6):
  // one axis, not a compound axis multiplied by an upgrade tier. The single
  // letter the HUD shows is derived from life rather than from the row's name,
  // so a signature-liveried clone reads as what it actually is.
  function optionRecord(opt) {
    if (!opt) return classRecord("medium");
    const life = lifeOf(opt);
    const tread = opt.wetTread || 0;
    return {
      id: opt.id, code: codeForLife(life, tread),
      life, off: 0, tread,
      colour: (opt.visual && opt.visual.band) || [0.9, 0.9, 0.93],
      // Fitted performance, separate from the rest of the build. game.js stores
      // a tyre-free base on a human car; applyCompound always rebuilds from it,
      // so repeated stops cannot multiply a compound into itself.
      mods: {
        speed: opt.speed == null ? 1 : opt.speed,
        accel: opt.accel == null ? 1 : opt.accel,
        cornering: opt.cornering == null ? 1 : opt.cornering,
        braking: opt.braking == null ? 1 : opt.braking,
      },
    };
  }

  const STAT_KEYS = ["speed", "accel", "cornering", "braking"];
  // A treaded set costs a human what it costs an AI: 1 + off on speed, wear on only (#5289).
  const _wetMods = { speed: 1, accel: 1, cornering: 1, braking: 1 };
  function wetModsFor(tread, wearOn) {
    const t = AI_CLASS[classForTread(tread)];
    _wetMods.speed = wearOn && t ? 1 + t.off : 1;
    return _wetMods;
  }
  function applyCompound(c, record, wearOn) {
    if (!c) return null;
    c.tyre = record || classRecord("medium");
    // `null` is the competent-field sentinel: ordinary AI is assumed to have
    // the right weather tyre. Player and MY TEAM cars carry an explicit tread,
    // which a real stop must replace. SO DOES AN AI WITH A STRATEGY: a pit
    // plan exists only with wear on (gridUp), and then the AI is fitted a real
    // set — the weather's at the lights, a weather stop when it turns — so it
    // runs on that set's tread exactly as the player does. Left null, an AI
    // still on slicks as the rain came in cornered on full wets until its stop.
    // Wear off (no plan) keeps the sentinel: that field cannot change tyres.
    if (c.tread !== null || (c.pitPlan && !c.human)) c.tread = c.tyre.tread || 0;
    if (c.tyreBaseMods) {
      const out = c.mods || (c.mods = {}), tm = c.tyre.tread > 0 ? wetModsFor(c.tyre.tread, !!wearOn) : c.tyre.mods || null;
      for (const k of STAT_KEYS) out[k] = c.tyreBaseMods[k] * (tm && tm[k] != null ? tm[k] : 1);
    }
    return c.tyre;
  }

  // An AI strategy owns its starting compound when wear is enabled. In
  // particular, a MY TEAM mate's saved garage tyre must not override the plan.
  // `tread` is what the weather wants at the lights (treadFor): the planner
  // sequences DRY classes only, so a wet race put the whole AI field on slicks
  // and every car was armed for the weather on the first tick — 21 cars into
  // the lane at the end of lap 1. The player's own set is theirs to choose.
  function startRecord(c, tread) {
    if (c && c.pitPlan && !c.human) {
      const wet = tread > 0 ? classForTread(tread) : null;
      return classRecord(wet || c.pitPlan.start);
    }
    return c && c.tyreOpt ? optionRecord(c.tyreOpt) : classRecord(c && c.tyreClass);
  }

  // ── SESSION ───────────────────────────────────────────────────────────────
  function create(env) {
    Log.info("game", "TyreModel.create");
    const _tT = [0, 0], _axOut = { f: 1, r: 1 };   // update()'s temperature pair and axleSplit's answer, reused
    // Cold-boot sync: env.raceTyreWear already holds the store / shipped default
    // (SettingsDefaults "real"). Starting at "off" left planLaps() on the
    // whole-race branch until the next setter write or gridUp — so the
    // STRATEGY preview on a fresh boot claimed "NO STOP" while the UI said
    // wear was on. The setter still pushes on write; this is the create half.
    let level = (env && isLevel(env.raceTyreWear)) ? env.raceTyreWear : "off";

    function on() { return LEVELS[level] > 0; }
    function setLevel(v) { if (isLevel(v)) level = v; return level; }
    // How many laps a set ACTUALLY lasts at the setting in force — the number a
    // STRATEGY has to plan against. The nominal, level-free life (life·laps,
    // floored) accrues wear at LEVELS[level]/life per lap, so a set survives
    // life / LEVELS[level] laps. The nominal life alone is only right at `real`
    // (1.0); at `light` (0.55) a set lasts 1.82x longer, and a plan blind to the
    // setting measured identical first stops (lap 7) at light and real. At `off` nothing wears, so the
    // honest answer is "the whole race".
    // …AND BY THE CIRCUIT. update() charges wear at load·severity()·level /
    // life, so a set lasts life / (level·severity) laps. Dividing by the
    // level alone, at Austria (1.97) a medium planned for 7.4 laps of a 10-lap
    // race is gone in 3.8 and the plan says NO STOP.
    // …AND THE FLOOR COMES AFTER THE CIRCUIT. Dividing a floored life by
    // severity took Austria's (1.97) sets in a 5-lap race to ~2 laps — the very
    // race MIN_LIFE_LAPS exists to cover. effLifeLapsAt is the one number both the
    // wear and the plan read, so they cannot disagree.
    function effLifeLapsAt(life, lapsTarget, sev) {
      return Math.max(MIN_LIFE_LAPS, (life || LIFE_MID) * Math.max(1, lapsTarget || 1) / sev);
    }
    function planLaps(life, lapsTarget) {
      const k = LEVELS[level];
      return k > 0 ? effLifeLapsAt(life, lapsTarget, severity()) / k : Math.max(1, lapsTarget || 1);
    }

    // Put a fresh set on a car. The ONLY place c.tyreWear is cleared, so a stop
    // and a re-grid cannot disagree about what "fresh" means.
    function fit(c, record) {
      if (!c) return;
      applyCompound(c, record, on());
      // Wear off (no pit lane): a garage slick follows the weather (#5253, followWeather).
      c.wxFollow = !on() && c.tread !== null && !!c.tyreOpt && !c.tyreOpt.wetTread;
      c.wxMix = 1; c.wxPrev = null;
      c.tyreWear = 0;
      c.tyreWearF = 0; c.tyreWearR = 0;
      if (c.tyre && c.tyre.tread > 0) dryLog.set(c, { x: 0, w: 0, k: dryWear(c.tyre.tread, meanWet()) }); else dryLog.delete(c);
      // A FRESH SET COMES OUT OF BLANKETS, not up to temperature. This one line
      // is the out-lap: about 0.1 s lost on a soft, 0.3 s on a medium and 0.5 s
      // on a hard (dry, AI car alone after a real stop; docs/PHYSICS.md, #15382).
      const t0 = blanketTemp(c.tyre && c.tyre.tread, ambient());
      c.tyreTs = t0; c.tyreTb = t0;
      if (quali()) { c.tyreTs = optTemp(c.tyre.life, c.tyre.tread); c.tyreTb = c.tyreTs; }   // …except a qualifying set: warmed on the out-lap
      c.tyreGrain = 0; c.tyreBlister = 0; c.flatSpot = 0;
      c.tyreLap0 = c.lap || 0;
      cautionLog.delete(c);   // #16674: caution distance on this set, cleared with the fit
      const physical = physicalLaps(c);
      c.tyrePhysicalOffset = physical == null ? null : physical - lapsDone(c.tyreLap0);
      // A box BEFORE the line fits mid-lap N: the next crossing reads N+1 but is only a partial lap on this
      // set, so lapsOn would run a lap ahead (replan's loadK, wetLapsToStop, the HUD's laps left).
      const len = env.track && env.track.total, at = physical == null ? c.s : c.prog - (c._progGift || 0);   // prog when the physical clock has it: a stale s on the grid says nothing
      c.tyreLapAdj = (c.lap || 0) >= 1 && len > 0 && (physical == null ? (at || 0) : at - physical * len) > len * 0.5 ? 1 : 0;
      c.tyreFitProg = physical == null ? null : at;   // the exact fit point: lapsLeft's driven distance (#6611 RW7)
      c.tyreStints = (c.tyreStints || 0) + 1;
      // THE STINT LOG, which is what the results sheet draws. Recorded HERE
      // because fit() is the only place a set is ever changed, so the log and
      // the car can never disagree about what was on it — the alternative,
      // reconstructing stints from the pit events afterwards, loses the grid
      // set entirely (nobody pits for it) and gets the lap numbers off by one
      // whenever a stop straddles the line. `lap1` stays null on the set the
      // car is on; closeStints() at the flag fills the last one in.
      // A pre-line box counts from the NEXT crossing, as lapsOn does, so that part lap stays on the old set (#10306).
      // Read off the ROAD (c.s), not tyreLapAdj's driven distance: a red flag's re-grid moves the car and rewinds
      // c.lap, and the two part ways from there (#16720).
      const log = c.tyreLog || (c.tyreLog = []);
      const last = log[log.length - 1], lap0 = (c.lap || 0) + ((c.lap || 0) >= 1 && len > 0 && (c.s || 0) > len * 0.5 ? 1 : 0);
      if (last && last.lap1 == null) last.lap1 = lap0;
      log.push({ code: c.tyre.code, id: c.tyre.id, colour: c.tyre.colour,
                 lap0, lap1: null });
    }
    /** Close the open stint at the flag, so the results strip has an end lap. */
    function closeStints(c) {
      const log = c && c.tyreLog;
      if (!log || !log.length) return;
      const last = log[log.length - 1];
      if (last.lap1 == null) last.lap1 = c.lap || 0;
    }
    /** The stint strip for one car: [{code, colour, lap0, lap1, laps}, …]. */
    function stints(c) {
      if (!c || !c.tyreLog) return [];
      // The log stores crossing counts (fit/closeStints stamp c.lap); the strip
      // shows laps COMPLETED, or a no-stop 5-lap race read "M 6 laps".
      const end = lapsDone(c.lap);
      return c.tyreLog.map(function (e) {
        const lap0 = lapsDone(e.lap0);
        const lap1 = e.lap1 == null ? end : lapsDone(e.lap1);
        return { code: e.code, id: e.id, colour: e.colour,
                 lap0, lap1, laps: Math.max(0, lap1 - lap0) };
      });
    }

    // The circuit's own tyre severity, 1.0 at the median. Authored per circuit
    // in js/circuits/<id>.js beside the other per-circuit tables; the real
    // spread is 0.022-0.097 s/lap (Austria highest, China lowest), normalised.
    // Circuits without an authored value use SEVERITY_DEFAULT (1.0) — the
    // calendar-neutral placeholder, NOT a guessed surface class. Authoring
    // more circuits is docs/notes/TYRE-SEVERITY-AUTHORING-2026-09-30.md; do not
    // invent per-track numbers here. SEVERITY_DEFAULT is module-scope (one copy).
    // The *At forms take env values as arguments: update() reads each getter once per car (PERF-HUNT-2 S4/S7).
    const night = () => on() && !!env.night;   // wear off: the day figures, as before
    function ambient() { return ambientAt(env.weatherArc, env.raceWeather, night()); }
    /** Asphalt temperature (°C): ambient plus a weather-keyed surface delta. */
    function trackTemp() { return trackTempAt(env.weatherArc, env.raceWeather, ambient(), night()); }

    function severity() { return severityAt(env.track); }
    function severityAt(track) {
      const def = track?.def;
      return clamp(fin(def?.tyreSeverity, SEVERITY_DEFAULT), 0.4, 2.0) / (LIFE_SCALE[def?.id] ?? 1);
    }

    // Wear from load × slip speed (oxiphysics TireWearModel): rolling load still
    // wears through lapFrac·load; sliding adds W_SLIP_SPD · slide on top. Slide
    // is already a soft term inside humanLoad (W_SLIDE); this is the explicit
    // slip-speed factor on the wear integral, kept modest so clean-lap life
    // stays near the planLaps numbers.
    const W_SLIP_SPD = 0.35;

    // Integrate one physics tick. Distance-based, not time-based: wear reaches
    // 1.0 after `lifeLaps` laps at load 1.0, which is what makes the constant
    // above mean what its name says regardless of pace, PACE or lap time.
    // A following car's record (HUD letter) moves to the best tread for the lap mean;
    // grip blends over WX_CHANGE_S, WX_HYST stops chatter. c.tread/c.mods never move.
    const WX_CHANGE_S = 3, WX_HYST = 0.002;
    function blendMix(c, dt) { if (c.wxMix < 1) c.wxMix = Math.min(1, c.wxMix + (dt > 0 ? dt : 0) / WX_CHANGE_S); }
    function followWeather(c, dt) {
      blendMix(c, dt);
      const w = env.trackWetness ? env.trackWetness() : wetness(env.raceWeather, env.weatherArc);
      const want = bestTread(w), cur = c.tyre ? c.tyre.tread || 0 : -1;
      if (cur === want || (cur >= 0 && weatherGrip(want, w) < weatherGrip(cur, w) + WX_HYST)) return;
      if (cur >= 0) { c.wxPrev = cur; c.wxMix = 0; }
      c.tyre = want > 0 ? classRecord(classForTread(want)) : optionRecord(c.tyreOpt);
    }
    function update(c, dt) {
      // Wear on without a refit keeps the set; a blend in flight finishes (#11838 P1).
      if (c && c.wxFollow && !c.retired) {
        if (!on()) followWeather(c, dt); else blendMix(c, dt);
      }
      if (!on() || !c || c.retired || c.finished) return;
      const track = env.track;
      if (!track || !(track.total > 0) || !(dt > 0)) return;
      if (!c.tyre) fit(c, classRecord("medium"));
      const aTop = env.aTop(), arc = env.weatherArc, weather = env.raceWeather;   // one env read each (see ambientAt)
      const load = (c.human ? humanLoad(c, env.LAT_REF) : aiLoad(c, aTop))
        * (1 + FUEL_LOAD * fuelOf(c));
      c._tyreLoad = load;    // debug/telemetry only — see __apex.tyres()
      // TEMPERATURE FIRST, and on the CLOCK rather than on distance. Heat is a
      // rate: a car held in its pit box at zero speed must cool, and a car
      // parked on the grid must not stay at blanket temperature forever. This
      // ran after the distance early-return at first, which meant a stationary
      // car's tyres never changed temperature at all — measured.
      const dark = !!env.night, amb = ambientAt(arc, weather, dark);
      const trk = trackTempAt(arc, weather, amb, dark);
      if (c.tyreTs == null) { c.tyreTs = amb; c.tyreTb = amb; }
      const vFrac = fin(Math.abs(fin(c.speed, 0)) / Math.max(1, env.vTop()), 0);
      // Graining needs a measured slide, which only human cars have (the same
      // asymmetry the load model documents). An AI car still heats, cools and
      // blisters; it just never grains, and the field is scored on one curve
      // either way because blistering is the bulk-temperature failure.
      const weave = (typeof c._scWeave === "number" && c._scWeave > 0) ? Math.min(1, c._scWeave) : 0;
      const slide = (c.human ? (c.skidIntensity || 0) : 0) + WEAVE_SLIDE * weave;
      const tread = c.tyre.tread, t = tempInto(_tT, c.tyreTs, c.tyreTb, load, vFrac, amb, trk, c.tyre.life, slide, dt, tread);
      c.tyreTs = t[0]; c.tyreTb = t[1];
      c.tyreGrain = grainStep(c.tyreGrain, c.tyreTs, c.tyre.life, c.human ? slide : 0, dt, tread);
      c.tyreBlister = blisterStep(c.tyreBlister, c.tyreTb, c.tyre.life, dt, tread);
      // WEAR is distance, so it stops when the car does. Slip-speed factor is
      // 1 when rolling (slide 0) and rises with body slip.
      const lapFrac = Math.abs(fin(c.speed, 0)) * dt / track.total;
      if (!(lapFrac > 0)) return;
      const slipMul = 1 + W_SLIP_SPD * clamp(slide, 0, 1);
      const dry = tread > 0 ? dryWear(tread, env.carWet ? env.carWet(c) : meanWet()) : 1;   // the road under THIS car
      const caution = (typeof c._scCaution === "number" && c._scCaution > 0) ? CAUTION_WEAR : 1;
      if (caution < 1) cautionLog.set(c, (cautionLog.get(c) || 0) + lapFrac);
      const dw = lapFrac * load * slipMul * LEVELS[level] / effLifeLapsAt(c.tyre.life, env.lapsTarget, severityAt(track))
        * hotWear(c.tyreTs, c.tyre.life, tread) * dry * caution;
      // Finite guard (temperature has one in tempInto): `x + NaN` is NaN and the
      // next tick's `c.tyreWear || 0` reads NaN as 0, so a single bad tick (a
      // NaN accSm through aiLoad) would wipe the set's accumulated wear.
      if (!Number.isFinite(dw)) return;
      const fz = frozenOf(c);
      if (fz && fz.wear) return;   // a drill branch's frozen set: fuel-only
      const w0 = c.tyreWear || 0;
      c.tyreWear = w0 + dw;
      if (tread > 0) {
        let d = dryLog.get(c);
        if (!d) dryLog.set(c, d = { x: 0, w: 0, k: dry });
        d.x = dryShare(d, w0, dry) + dw * (1 - 1 / dry);
        d.w = c.tyreWear;
        d.k += (dry - d.k) * Math.min(1, lapFrac);
      }
      const d0 = axleTilt(c, aTop);
      const d = Number.isFinite(d0) ? d0 : 0;
      c.tyreWearF = (c.tyreWearF || 0) + dw * (1 + d);
      c.tyreWearR = (c.tyreWearR || 0) + dw * (1 - d);
    }

    // The three multipliers game.js reads. Each is EXACTLY 1 when the setting is
    // off, which is what keeps the characterization baseline honest.
    // The three things that cost grip, multiplied: how worn the set is, how far
    // it is from its window, and what the surface and core have done to it.
    function gripMul(c) {
      if (!on() || !c) return 1;
      const t = c.tyre || {};
      return gripFor(c.tyreWear) * tempGrip(c.tyreTs, t.life, t.tread) * defectGrip(c.tyreGrain, c.tyreBlister);
    }
    // Traction and braking take a fixed SHARE (LONG_SHARE) of the whole grip
    // drop — a cold set is down on traction too, not only on cornering.
    function tractionMul(c) {
      if (!on() || !c) return 1;
      return 1 - (1 - gripMul(c)) * LONG_SHARE;
    }
    // The FRONT/REAR grip split, RELATIVE to gripMul. game.js already carries
    // the shared part in muBase, so handing it absolute axle grip would count
    // wear twice; a ratio is what the per-axle seam actually wants, and it
    // cancels the temperature and defect terms (both axles share them) down to
    // the one thing that really differs. Exactly 1/1 while the setting is off.
    // ONE scratch per instance: every reader (player-forces, engineer, the
    // debug report) takes .f/.r before its next call, and none keeps it.
    function axleSplit(c) {
      if (!on() || !c || c.tyreWearF == null) return AXLE_EVEN;
      const base = gripFor(c.tyreWear);
      _axOut.f = gripFor(c.tyreWearF) / base; _axOut.r = gripFor(c.tyreWearR) / base;
      return _axOut;
    }
    // QUALIFYING runs light and on a set its out-lap has brought into the
    // window. The session is one standing lap (lapsTarget 1), so the race's
    // fuel formula read a FULL tank for the whole timed lap and the set came
    // off the blankets cold, against a simulated field (QualiModel) that pays
    // for neither.
    function quali() { return env.session === "quali"; }
    function fuelOf(c) { return quali() ? 0 : fuelFrac(c, env.lapsTarget); }
    // The tank the PACE reads. A drill branch's held tank (wear only) holds the
    // pace at the start load while the wear still reads the real tank, so the
    // held branch's set wears exactly as the real stint's does.
    function paceFuel(c) {
      const fz = frozenOf(c);
      return fz && fz.fuelLap != null && !quali() ? fuelFrac({ lap: fz.fuelLap }, env.lapsTarget) : fuelOf(c);
    }
    function fuelAccelMul(c) {
      return on() && c ? 1 / (1 + FUEL_ACCEL * paceFuel(c)) : 1;
    }
    function fuelVmaxMul(c) {
      return on() && c ? 1 / (1 + FUEL_VMAX * paceFuel(c)) : 1;
    }

    // Laps this set has run, and how far through its life that is. `wearOf` is
    // the raw state; `spent` is what the HUD bar and the engineer read, because
    // "80% through the stint" is the thing a driver can act on.
    // Completed laps on this set: a grid set (tyreLap0 0) is not a lap old at the start crossing.
    function physicalLaps(c) {
      const length = env.track && env.track.total;
      return c && Number.isFinite(c.prog) && length > 0
        ? Math.floor(Math.max(0, c.prog - (c._progGift || 0)) / length) : null;
    }
    function lapsOn(c) {
      if (!c || !c.tyre) return 0;
      const physical = physicalLaps(c);
      // Teleports are not distance driven; tyreLap0 remains the public age baseline
      // used by historical race drop-ins and network strategy snapshots.
      return Math.max(0, physical != null && c.tyrePhysicalOffset != null
        ? physical - c.tyrePhysicalOffset - lapsDone(c.tyreLap0) - (c.tyreLapAdj || 0)
        : lapsDone(c.lap) - lapsDone(c.tyreLap0) - (c.tyreLapAdj || 0));
    }
    function spent(c) { return c ? clamp(c.tyreWear || 0, 0, 2) : 0; }
    function cautionLaps(c) {
      const n = c && cautionLog.get(c);
      return typeof n === "number" && n > 0 ? n : 0;
    }
    const meanWet = () => (env.trackWetness ? env.trackWetness() : wetness(env.raceWeather, env.weatherArc));
    // THE DRY-ROAD SHARE of a treaded set's wear, kept off the car (a field added mid-race splits the cars' shape):
    // x = the wear a wet road would not have cost, w = the wear when x was written, k = the dry factor over about
    // the last lap driven.
    const dryLog = new WeakMap();
    // Caution distance on the current set, kept off the car: one more own key drops the harness player
    // to dictionary mode when carRole adds netInput (#16674, car-fields-vm). fit() clears it.
    const cautionLog = new WeakMap();
    /** x for a set now at `wear`. Wear written from outside (a rewind, the host's row, a drop-in) keeps the share in
     *  proportion, or with none on record counts as driven at the factor `now`. */
    function dryShare(d, wear, now) {
      if (d && d.w > 0) return wear === d.w ? d.x : d.x * wear / d.w;
      return wear * (1 - 1 / now);
    }
    /** The factor to PROJECT a set at: the road's (the lap mean, as the laps to come cover the whole lap), and while
     *  the weather moves never less than the last lap cost: the mean hides a shower's dry half and the dry line. */
    function dryRate(c) {
      const tread = c.tyre ? c.tyre.tread : 0;
      if (!on() || !(tread > 0)) return 1;
      const now = dryWear(tread, meanWet()), d = dryLog.get(c);
      return env.weatherArc && d ? Math.max(now, d.k) : now;
    }
    /** Laps this set has left before the cliff, at the rate THIS car has been
     *  wearing it: wear per completed lap on the set, or — before a lap has
     *  been run on it — the planned life (planLaps, severity included). What
     *  the HUD shows beside the bar; null when wear is off or no set is on. */
    function lapsLeft(c) {
      if (!on() || !c || !c.tyre) return null;
      const w = spent(c), n = lapsOn(c);
      // WEAR IS CONTINUOUS, lapsOn IS WHOLE LAPS: n / w late in a lap divided n laps by the wear
      // of nearly n + 1, so the rate read up to (n + 1) / n high — 2.0 laps left on a set that had
      // 2.6 (measured, monaco rain, 5 laps: the whole AI field boxed wet-for-wet on it, and the
      // HUD's laps-left sawtoothed down through every lap). Count the part of this lap driven.
      // The fit's part lap is rounded into lapsOn (tyreLapAdj 0 or 1): a set fitted at 0.45 of a lap read
      // a whole lap at the next line, 1.8x its life (#6611 RW7). Measure from the exact fit point when it
      // is known for THIS set: then exact = n + tyreLapAdj + (this lap's part) - (the fit lap's part) to float
      // precision; a drop-in that sets tyreLap0 or the age by hand breaks that by whole laps and keeps the old read.
      const len = env.track && env.track.total, at = len > 0 && Number.isFinite(c.prog) ? Math.max(0, c.prog - (c._progGift || 0)) / len : 0;
      const f0 = len > 0 && Number.isFinite(c.tyreFitProg) ? c.tyreFitProg / len : NaN, part = at - Math.floor(at);
      const exact = at - f0, same = Math.abs(exact - (n + (c.tyreLapAdj || 0) + part - (f0 - Math.floor(f0)))) < 1e-6;
      const driven = exact >= 0 && same ? exact : n + part;
      // The measured rate WITHOUT its dry-road share, then the rate of the road as it is now: a stint that began in
      // the rain must not promise wet-road laps once the road has dried, nor the reverse (#15546).
      const k = dryRate(c), base = c.tyre.tread > 0 ? w - dryShare(dryLog.get(c), w, k) : w;
      const life = n >= 1 && w > 0.02 ? driven / base : planLaps(c.tyre.life, env.lapsTarget);
      return Math.max(0, life / k * (1 - Math.min(1, w)));
    }

    // The engineer needs only the cold-window deficit each physics step.
    // Keep info()'s tenth-degree rounding: raw temperatures move call thresholds.
    function belowWindow(c) {
      if (!c || !c.tyre || c.tyreTs == null) return 0;
      const tempS = +c.tyreTs.toFixed(1), tempOpt = +optTemp(c.tyre.life, c.tyre.tread).toFixed(1);
      return Math.max(0, (tempOpt - T_WINDOW) - tempS);
    }

    // The race HUD only needs the three display-temperature fields.
    function temperatureInfo(c, out = {}) {
      if (!c) return null;
      out.tempS = c.tyreTs != null ? +c.tyreTs.toFixed(1) : null;
      out.tempOpt = c.tyre ? +optTemp(c.tyre.life, c.tyre.tread).toFixed(1) : null;
      out.tempWindow = T_WINDOW;
      return out;
    }

    function info(c) {
      if (!c) return null;
      const t = c.tyre || null;
      return temperatureInfo(c, {
        level, on: on(),
        compound: t ? t.id : null,
        code: t ? t.code : null,
        life: t ? t.life : null,
        // The laps this set lasts here: planLaps (level, severity, floor), as STRATEGY plans it (#10142).
        // A treaded set on a drying road: at that road's rate.
        lifeLaps: t ? +(planLaps(t.life, env.lapsTarget) / dryRate(c)).toFixed(2) : null,
        wear: +spent(c).toFixed(4),
        wearF: c.tyreWearF != null ? +c.tyreWearF.toFixed(4) : null,
        wearR: c.tyreWearR != null ? +c.tyreWearR.toFixed(4) : null,
        lapsOn: lapsOn(c),
        stints: c.tyreStints || 0,
        load: +(c._tyreLoad || 0).toFixed(3),
        severity: +severity().toFixed(3),
        // Temperature and the two surface defects (see the TEMPERATURE block).
        tempB: c.tyreTb != null ? +c.tyreTb.toFixed(1) : null,
        ambient: ambient(),
        trackTemp: +trackTemp().toFixed(1),
        grain: +(c.tyreGrain || 0).toFixed(4),
        blister: +(c.tyreBlister || 0).toFixed(4),
        tempGrip: +tempGrip(c.tyreTs, t && t.life, t && t.tread).toFixed(4),
        defectGrip: +defectGrip(c.tyreGrain, c.tyreBlister).toFixed(4),
        grip: +gripMul(c).toFixed(4),
        traction: +tractionMul(c).toFixed(4),
        axleF: +axleSplit(c).f.toFixed(4),
        axleR: +axleSplit(c).r.toFixed(4),
        fuel: +fuelOf(c).toFixed(3),
      });
    }

    // A WET ROAD AT THE LIGHTS FITS THE WEATHER'S TREAD to a car that carries its
    // own garage slick (the player, a MY TEAM mate), as the field is fitted. The
    // garage does not show the race's weather when the set is chosen, and a slick
    // on a wet road is 0.52 grip against a field at 0.75: with wear off there is
    // no pit lane at all, and with wear on it was a forced stop on lap 1 that a
    // 3-lap race never recovers (Bryce's decision, #5251). A treaded set of their
    // own stays theirs; the garage slick comes back at a stop on a dry road.
    function sessionStartRecord(c, tread) {
      const rec = startRecord(c, tread);
      if (!(tread > 0) || !c || !c.tyreOpt || !rec || rec.tread > 0) return rec;
      return classRecord(classForTread(tread));
    }

    return {
      fit, update, gripMul, tractionMul, axleSplit, fuelAccelMul, fuelVmaxMul,
      stints, closeStints,
      lapsOn, spent, cautionLaps, lapsLeft, belowWindow, temperatureInfo, info, severity, ambient, trackTemp,
      level: () => level, setLevel, on, planLaps,
      classRecord, optionRecord, applyCompound: (c, record) => applyCompound(c, record, on()), startRecord: sessionStartRecord,
    };
  }

  // BRAKE STABILITY (PhysicsConsts.BRAKE_STAB*, the rear brake-by-wire): the
  // pedal's rear share `beta` (1 = both axles pay alike, every straight-line
  // stop) eases as the rear nears its cornering limit (last step's rearUtil),
  // damped as game.js's damp(prev ?? target, target, 12, dt) so a slide cannot
  // flip it tick to tick; brakeFront is the front's matching scale on the pedal.
  function brakeBeta(prev, rearUtil, dt) {
    const K = PhysicsConsts;
    const target = 1 - K.BRAKE_STAB * clamp(((rearUtil || 0) - K.BRAKE_STAB_LO) / (K.BRAKE_STAB_HI - K.BRAKE_STAB_LO), 0, 1);
    return prev == null ? target : dt > 0 ? M4.lerp(prev, target, 1 - Math.exp(-12 * dt)) : prev;   // dt <= 0 or NaN holds (#10995)
  }
  function brakeFront(beta, loadF, loadR) {
    const d = loadF + beta * loadR;   // no axle load or NaN: the neutral 1, never Infinity (#10995)
    return d > 1e-6 ? 1 + PhysicsConsts.BRAKE_STAB_SHIFT * (1 / d - 1) : 1;
  }

  // Every top-level export has a js/ reader, save three: treadOf (docs/PHYSICS.md §Deliberate AI / player
  // differences names it; rule-numbers-traits resolves it) and classRecord / optionRecord (js/ reads the
  // create() instance's; pit-think-cache, pit-pick-memo and rain-cells-vm read these). `_t` is test-only (#10142).
  return {
    isLevel, lateralCurve, CURVE_PEAK_X, CURVE_PEAK_X_F, CURVE_FLOOR_R, CURVE_FALL_W_R, CURVE_HOLD_R, MIN_LIFE_LAPS,
    freeze, thaw, optTemp, brakeBeta, brakeFront, arcTemps, T_WINDOW, BLIST_OVER,
    classRecord, optionRecord, startRecord, AI_CLASS, treadFor, treadOf, carGrip, classForTread, wetness, weatherGrip, tractionMul, RAIN,
    CAUTION_WEAR,
    aquaInto, DROP_LIN, DROP_CLIFF, LONG_SHARE, FUEL_LOAD,
    create,
    _t: Object.freeze({
      LEVELS, CURVE_FLOOR, CURVE_FALL_W, gripFor, humanLoad, aiLoad, fuelFrac, frozen: (c) => frozenOf(c),
      warmRate, coolFor, tempInto, tempGrip, grainStep, blisterStep, axleTilt, AXLE_LONG, AXLE_REST, BB_REF,
      T_AMBIENT, T_TRACK_DELTA, T_BLANKET, T_INTER_BLANKET, T_OPT_MID, HEAT_K, HEAT_ROLL, HEAT_SLIP, SINK_TRACK, SEVERITY_DEFAULT, LIFE_SCALE,
      GRAIN_GRIP, BLIST_GRIP, applyCompound, codeForLife, WET_ROAD,
      dryWear, DRY_WEAR, hotWear, HOT_WEAR, T_NIGHT_AIR, NIGHT_TRACK_K,
      aquaplane, aquaplaneSafeV, AQUA_WET, AQUA_ONSET, AQUA_RAMP, asRain, GRIP_FLOOR, LIFE_MIN, LIFE_MAX,
    }),
  };
})();
Object.freeze(TyreModel);
