"use strict";
// PhysicsConsts — the driving model's immutable numbers, moved out of
// js/game.js with the rationale that tunes them. Values only: everything a
// pause-menu slider or the setPhysics harness can change stays a `let` in
// game.js, and every function that reads these stays with the model it
// belongs to. game.js destructures this object once at the top of its
// physics block, so load order matters (a HARD_EDGES entry in
// tools/manifest.cjs).
window.PhysicsConsts = {
  REVISION: "2026-12-snow-grip-1", // increment when comparable lap physics changes
  VMAX: 72,            // m/s base (~259 km/h) — F1 race pace; scales all speeds
                       //   (PACE and the vTop()/vStd() normalisers live in js/race/pace-math.js)
  ACCEL: 7,            // m/s^2 at low speed
  BRAKE: 22,
  BB_REF: 0.56,        // brake bias (% front / 100) at which the friction-ellipse split is 1/1 — see SetupTune
  REVERSE_MAX: -5,     // m/s — top reverse crawl speed (brake held at a stop)
  REVERSE_ACCEL: 5,    // m/s^2 — how quickly the reverse crawl builds
  COAST_DRAG: 6,       // m/s^2 deceleration when off the throttle
  GRAVITY_SLOPE: 9,    // m/s^2 along-slope pull on elevation (~g, arcade-tuned)
  LAT_MAX: 18.25,      // m/s^2 cornering grip at rest (mechanical); the lateral mu is speed-keyed,
                       //   LAT_MAX * (1 + DOWNFORCE * min(1, (v/vTop())^2)), player AND AI (DOWNFORCE below)
  LAT_REF: 22,         // m/s^2 the fixed lateral SCALE other systems divide by (weight transfer, tyre load, roll,
                       //   the aero-less cue and line speeds). Never grip: a LAT_MAX retune must not move it (#14295)
  STEER_VMAX: 15,      // lateral m/s at full lock, full speed (AI)

  FRONT_WEIGHT: 0.47,  // static front-axle load fraction (F1 is rear-biased)
  CS_FRONT: 130,       // front cornering stiffness (accel per rad of slip)
  CS_REAR: 175,       // rear stiffer than front → understeer in the linear range too
  WT_LONG: 0.22,       // longitudinal load transfer (braking loads the front axle)
  // BRAKE STABILITY (the rear brake-by-wire of a real F1 car). If both axles pay
  // the same pedal share of their grip circle, braking at the cornering limit
  // takes the rear's grip twice (the pedal's share AND the load moving forward)
  // and the car spins toward the apex ("if I slam the brake while in a turn it
  // pulls me towards the apex"). Once the
  // rear is loaded past _LO of its tyre peak (last step's rearUtil), its pedal
  // share falls toward (1 - BRAKE_STAB) by _HI, and the front takes on
  // BRAKE_STAB_SHIFT of that relief (all of it = the same total braking, load
  // weighted). In a straight line the rear is unloaded and nothing changes.
  // Measured on six corners at Monza and Spa (a closed-loop hold, then the
  // wheel frozen and full brake vs coast for 0.6 s): near the limit the extra
  // slip fell 27 -> 13 deg and the worst path 2.8x -> 1.5x tighter than
  // coasting. It is a trade: shifting ALL the relief forward (SHIFT 1) takes
  // both to ~1.0x, but a hard trail-brake turn-in then rotates LESS than a
  // coast (tests/unit/player-dynamics-vm.test.mjs pins it at >1.05x; this
  // setting keeps 1.10x, from 1.94x).
  BRAKE_STAB: 0.8,
  BRAKE_STAB_LO: 0.55,
  BRAKE_STAB_HI: 0.8,
  BRAKE_STAB_SHIFT: 0.5,
  // COAST YAW DAMP (lift-off snap mid-corner). BRAKE_STAB only eases the
  // PEDAL's rear share; pure coast still charges the rear via engine braking
  // and forward weight transfer, so a near-limit lift-off grew yaw 1.66× in
  // 0.75 s (pinned Monza straight, lock 0.8, 45 m/s — scratch/steer-feel-audit).
  // Extra yaw damping while coasting (not throttle, not brake) once rearUtil
  // clears COAST_YAW_LO, full by _HI. Keeps intentional lift-off rotation
  // (player-dynamics >1.05×) without the snap. Evidence in PR / audit JSON.
  COAST_YAW_DAMP: 1.5,
  COAST_YAW_LO: 0.65,
  COAST_YAW_HI: 1.10,
  // TYRE PEAK: the lateral curve (peak, plateau, floor) lives in
  // js/physics/tyre-model.js as TyreModel.lateralCurve — see there.
  // LOAD SENSITIVITY. Friction linear in axle load would let weight transfer
  // move balance without ever costing total grip. A real tyre's
  // friction coefficient falls as its load rises: the loaded axle gains less
  // than its share, the unloaded one loses less, and the pair under full braking
  // has ~1.3 % less lateral grip than at rest. Static balance is untouched (the
  // factor is 1 at each axle's static load).
  LOAD_SENS: 0.1,

  // AERODYNAMIC DOWNFORCE rises with v² (~1.9 g at rest, ~5.4 g at vTop(): LAT_MAX 18.25
  // × 2.88 = 52.6 m/s²). Grip is 1 + DOWNFORCE·aeroDf·min(1,(v/vTop())²), keyed on
  // SPEED only, never on curvature (docs/PHYSICS.md §Curvature channels): for the player
  // (js/physics/player-forces.js) and the AI (AiDrive.lateralScale reads this same
  // number). 0.65 -> 1.3 (#7922, #6563 fix 1): Suzuka Spoon 157 -> 176 km/h against a
  // real 186, Stowe 196 -> 233 against 239 (tools/check/corner-speeds.mjs, PACE 1).
  // LAT_MAX 22 -> 18.25 and DOWNFORCE 1.3 -> 1.88 (#14132): slow corners ran 1.16x real; now 1.07x (fast 0.93x).
  // The pair keeps the grip at 45 m/s (notch 11), so lift-off, trail braking and the 60 m/s skidpad hold.
  DOWNFORCE: 1.88,     // extra grip fraction at VMAX (0 = no wings)
  DF_BOUND: 3,         // sanity ceiling the brake cue clamps DOWNFORCE to; keep it above DOWNFORCE
  AI_WING_GRIP: 0.08,  // AI only: the wing's share of corner grip (docs/PHYSICS.md, #5791)

  X_VMAX_GAIN_LO: 0.055,  // top-speed gain at full X-mode, smallest wing
  X_VMAX_GAIN_HI: 0.155,  // ...and the biggest (more drag to shed)
  X_DF_LOSS_LO: 0.42,     // fraction of the DOWNFORCE term given up, smallest wing
  X_DF_LOSS_HI: 0.78,     // ...and the biggest (more downforce to lose)
  X_COAST_CUT_LO: 0.28,   // fraction of COAST_DRAG shed while coasting, smallest wing
  X_COAST_CUT_HI: 0.55,   // ...and the biggest

  X_OPEN_RATE: 2.6,    // aeroX per second opening (~0.385 s, inside the 400 ms cap)
  X_CLOSE_RATE: 8,    // aeroX per second closing (~0.125 s back to Z — well inside the cap)
  X_MIN_SPEED: 25,     // m/s (a vStd() threshold) — no X-mode at crawl speed
  // Overtake's own crawl floor, and a vStd() threshold for exactly the same
  // reason X_MIN_SPEED is one. Named rather than inline so the next reader can
  // see it is the sibling of the constant above and is measured on the same scale.
  OT_MIN_SPEED: 15,    // m/s (a vStd() threshold) — no overtake at crawl speed
  OFF_GRIP: 0.42,      // fraction of tarmac lateral grip on grass/gravel

  // s²/m. The speed² term in the DRIVING-HELP steer assist, so the help grows
  // with speed rather than staying a constant nudge: it reads as an effective
  // wheelbase (WHEELBASE + ASSIST_KUS*v², game.js's assistDelta), 2.6x stronger
  // at 80 m/s than at rest. Assist OFF is the shipped default.
  ASSIST_KUS: 0.0008,

  // Gain on the RACING LINE assist's pure-pursuit steer term (see the assist block
  // in updateCar). 1 = textbook pursuit — reach the line in exactly one look-ahead
  // distance; 2.6 times that so the slider's top notch has real authority
  // without the assist ever outrunning the front tyre.
  LINE_PURSUIT: 2.6,

  LONG_GRIP: 34,
  // LOCK-UP (render + feel only; js/physics/player-forces.js). Gated on the
  // brake-bias-scaled front fraction afF, not raw axFracF, so a forward bias
  // can push a hard stop over the threshold while BB_REF dry peaks (~0.638 afF)
  // stay below it. Onset eases at high vStd (vAbs·VMAX/vTop) and rises at crawl
  // speed so a full pedal at town speeds does not grow flat spots. Rain raises
  // axFracF and will lock more aggressively — by design.
  WHEEL_LOCK_ONSET: 0.66,
  WHEEL_LOCK_RANGE: 0.05,
  WHEEL_LOCK_ONSET_SLOW: 0.022,   // extra onset when vStdNow < WHEEL_LOCK_V_HIGH
  WHEEL_LOCK_V_HIGH: 45,          // m/s on the vStdNow scale used in player-forces
  // Power-on friction-circle cost, charged to the DRIVEN (rear) axle only —
  // the undriven front spends nothing on the throttle, so a planted pedal on a
  // slow exit lightens the rear's lateral grip and the car rotates (power-on
  // oversteer), while the front keeps turning. The charge is a fraction of
  // LONG_GRIP: traction-limited at low speed (THR_CAP, reached at
  // vStd ≤ THR_VK / THR_CAP ≈ 23 m/s: 78 % of rear lateral grip left with the
  // pedal planted), power-limited above it (THR_VK / vStd, an engine's P/v),
  // never below THR_FLOOR so planting the throttle mid-corner spends grip even
  // when speed-limited. Full brake is still the bigger bill
  // (BRAKE / LONG_GRIP ≈ 0.65, both axles by bias).
  THR_FLOOR: 0.34,
  THR_CAP: 0.62,
  THR_VK: 14,          // m/s (a vStd() scale) — charge = THR_VK / vStd above the cap

  // Wet road grip by TREAD CLASS [slick, inter, full wet], indexed by the compound's
  // `wetTread`. gripMult(c) in game.js: tread == null → treadFor(weather, lap-mean
  // wetness) (TyreModel.treadOf); wxFollow cars and, with wear on, AI use their fitted
  // set (TyreModel.applyCompound). No car = slick column. Dry, overcast, fog: no row, grip 1.
  //
  // THE SLICK COLUMN IS THE OLD WEATHER-ONLY gripMult() VERBATIM. That is the
  // point: before this table the model read the weather and never the tyre, so
  // the two wet compounds were a pure penalty — you paid ~10% of the car to fit
  // a full wet and the rain treated you exactly like a slick. Keeping 0.82/0.72
  // makes the fix purely additive: wets gain, nothing else moves, and the
  // characterization baselines stay honest instead of being re-cut.
  //
  // A full wet in a storm (0.97) is worth 1.35x a slick's grip, so a correct
  // call roughly matches the AI field and a wrong one costs about a quarter of
  // your cornering. These are a design choice, not a measurement.
  //
  // THE INTER OWNS THE DAMP (Pirelli: inters are quicker than full wets on a
  // damp or drizzly track; the full wet wins only in standing water). A full
  // wet on a merely wet road (0.88) runs hot and squirms below the inter (0.94),
  // and only passes it toward heavy rain. Through weatherGrip's lerp the
  // inter/full crossover is wetness ~0.68, just under TyreModel.treadFor's 0.72
  // switch; the slick/inter crossover is ~0.20 (treadFor: 0.25), set by the
  // dry row below. tests/unit/wet-grip-ladder.test.mjs pins the ordering.
  // dry: a grooved tyre's dry-road cost, paid by player and AI (#5289; docs/PHYSICS.md).
  WET_GRIP: {
    dry:  [1.00, 0.92, 0.90],
    wet:  [0.82, 0.94, 0.88],
    rain: [0.72, 0.86, 0.97],
    // SNOW (#15113): below rain on every tread, at full cover (TyreModel.weatherGrip).
    snow: [0.42, 0.58, 0.68],
  },

  // Visual animation (render-only, never touches physics): the chassis leans into
  // corners (roll ∝ lateral g) and pitches to the road gradient, and the wheels
  // spin with speed + steer with input — all on a smoothed visual layer, the way
  // SuperTuxKart keeps a rigid physics body and animates only the model.
  // (chassis cornering-lean cap now lives in js/physics/body-attitude.js as ROLL_MAX)
  WHEEL_R: 0.34,         // wheel radius (m) — matches Car3D geometry, for spin rate
  WHEEL_STEER_VIS: 0.5,  // rad of visible front-wheel steer at full lock

  GRASS_V: 18,         // crawl speed on grass
  // Sustained kerb rumble trauma (was inline 0.3): the FLOOR the camera shake
  // is held at for as long as the cue hold below is running, so riding a kerb
  // is one continuous rumble rather than a per-node re-arm.
  KERB_SHAKE: 0.22,
  // s — bridges the ~20 Hz per-node flicker of the raw TrackMesh.onKerb flag
  // (a ~4 m node lookup, so it strobes at speed while the car straddles the
  // kerb line): rumble, shake and haptics run off this sticky hold instead.
  KERB_CUE_HOLD: 0.1,

  DEPLOY_A: 3,        // extra accel from electric deploy
  TAPER_LO: 41, TAPER_HI: 53,  // deploy tapers toward TAPER_FLOOR across this speed band (see PaceMath.taperAt)
                                       //   (a vStd() band — pace-normalised, so the
                                       //   taper sits at the same place on the dial).
                                       //   GAME BALANCE, not the 2026 curve (flat to
                                       //   ~290 km/h, then to 0 at ~345): 41 m/s is
                                       //   about 148 km/h. See docs/PHYSICS.md.

  TAPER_FLOOR: 0.35,   // deploy never tapers below this — see PaceMath.taperAt (js/race/pace-math.js)

  DRAIN_LO: 0.14, DRAIN_HI: 0.26,    // energy/s while boosting: best -> worst deploy. Real seconds, no PACE
                                     //   term (game.js: c.energy -= drainFor(c)·dt), so a full battery lasts
                                     //   1/0.26 ≈ 3.8 s to 1/0.14 ≈ 7.1 s of deploy (5.0 s at ersDeploy 0.5).
  REGEN_LO: 0.085, REGEN_HI: 0.155,  // energy/s recovered: worst -> best regen
  REGEN_FULL_V: 20,   // m/s (standard pace): recovery reaches its full rate here, fading to 0 at a stop
  REGEN_BRAKE_MUL: 1.6,   // braking harvest = coast rate × this × min(1, REGEN_PEDAL_K·brakeLvl):
  REGEN_PEDAL_K: 1.5,     //   0.2 pedal → 0.3 of it, ≥ 2/3 pedal → all of it; the player only, the AI keeps 1 (#7922 m3)
  OT_TIME_LO: 3.2, OT_TIME_HI: 5.2,  // seconds of push a full Overtake allowance buys: worst -> best deploy
  OT_GAP: 1.0,         // s behind the car ahead AT THE DETECTION LINE (B7.2.3(c))
  OT_MJ: 0.5,          // the Overtake allowance, MJ, spent over the following lap
  ES_MJ: 4,            // the Energy Store window c.energy 0..1 stands for (js/race/overtake-mode.js)
  // The slipstream window, shared by the AI scan, the player scan and
  // DirtyAir.wakeOf() (PhysicsConsts.DirtyAir): a car 0.5–TOW_RANGE m ahead
  // and within TOW_HALF_W m laterally; CLASSIC mode fades over the last
  // TOW_FADE m of that range. CFD mode uses its own λ / lateral sigma.
  // BLOCKER_HALF_W is the narrower lane box the AI queues behind.
  TOW_RANGE: 34, TOW_FADE: 28, TOW_HALF_W: 4,
  BLOCKER_HALF_W: 2.2,

  // GEARBOX. 8-speed with realistic PROGRESSIVE ratios (real F1 gearboxes space
  // the ratios so the steps shrink in the higher gears): GEAR_TOP is each
  // gear's top speed as a fraction of the speed ENVELOPE (game.js gearHi()
  // scales it by vTop(), so all eight stay reachable at any OVERALL SPEED).
  // F1 V6 turbo: idle ~5k, rev limit 15k. Read by game.js (rpmFor, the
  // limiter), js/ui/hud.js (the tach) and js/agent/apex.js (reset).
  GEARS: 8,
  GEAR_TOP: [0.095, 0.16, 0.25, 0.36, 0.50, 0.66, 0.83, 1.0],
  IDLE_RPM: 5000, MAX_RPM: 15000,

  // DIFFICULTY presets — the AI field's pace scale (`ai`, a ground-speed
  // multiplier on TIER_V) and the catch-up rubber-band tolerance (`band`,
  // used only when Race Settings › AI PACE is CATCH-UP; scripted mode ignores
  // it). Keyed by the
  // settings value; read by game.js (makeCars), js/race/quali-model.js (the modelled
  // field's lap) and js/career/career-ui.js (the guide lists the keys).
  // The AI reads the racing line's own curvature for its corner speed when it
  // is ON the line (js/track/core/line.js pathK); the scales sit 1 % lower so
  // each level's lap time holds (solo lap: monza 124.97 -> 123.30 s, monaco
  // 86.05 -> 85.03). A car on the line gains in the corners and pays on the
  // straights, a car fighting off-line the reverse.
  // NOT re-scaled for the relaxed line and the heading-state controller: that
  // drift is CIRCUIT-DEPENDENT (normal: monza +0.4 %, spa -0.1 %, monaco
  // -1.35 %), so a global multiplier would fix one circuit and break two, and
  // it sits well inside the 1.8-3.5 % per-level separation.
  // Evidence: docs/notes/RACING-LINE-RESEARCH.md §8.
  // AiDrive.lateralScale (planner AND actuator) carries DOWNFORCE: an aero
  // planner over an aero-less actuator outran the car and cost 0.60 m of apex
  // depth at a short monza corner (docs/notes/AI-FIELD-RESEARCH.md).
  // game.js's BAND_CEIL caps a rubber-banded AI at this table's top scale,
  // or a fully banded easy (0.95 x 1.18) would out-run the player's own scale.
  // `corner` is the SECOND dimension of difficulty. As one number, every level
  // braked, defended, deployed and erred identically and differed only in top
  // speed, the one lever players can catch a same-spec car using. `corner`
  // scales the AI's corner-speed target, so an easier field genuinely drives
  // further from the limit instead of just being slower down the straight.
  // EASY and NORMAL stay at or below 1.0, the AI's own grip model; HARD corners
  // past it on purpose (docs/notes/AI-HARD-PACE-2026-11-25.md).
  // `err` scales AiDrive.mistakeChance. The base rate was measured (2026-09-22,
  // docs/notes/AI-FIELD-RESEARCH.md) at under one mistake for the WHOLE FIELD
  // over a default 3-lap race; re-measured 2026-11-18 it is about 8x that at
  // hard (0.159 per car per 100 s, tools/check/ai-field.mjs; docs/PHYSICS.md,
  // #5783 JD1), each costing 0-0.12 s a lap, so it still reads as "the AI never
  // messes up" at every level including hard, where a low rate is
  // deliberate (docs/PHYSICS.md "F1 22's two or three lock-ups a race was
  // what players called too many"). Since W26 the rate is linear in `err`
  // (hard:normal:easy = 1 : 1.8 : 3.5; it was ~err²). The rubber band (`band`, above) must NOT touch `err`:
  // mistakes are a difficulty-ladder axis on their own, not a banded one, so
  // this stays monotonic (easy >= normal >= hard = 1) independent of band.
  // EASY needed more than a straight ratio of its rank to NORMAL: a slower,
  // looser field (lower `ai`/`corner`) draws less following pressure, so its
  // PRE-scaling base rate measured lower than normal's even though both
  // rounded to the same 0.020/100s at n=5 (docs/PHYSICS.md's before/after
  // table) — 2.5x left EASY's median mistake count at n=15 exactly where
  // NORMAL's unscaled baseline sat, so EASY's multiplier compensates for that
  // lower base, not just for the same 1.4x gap NORMAL:HARD implies.
  // RE-CENTRED 2026-11-25 (#6565 AI1) on the player-envelope reference lap (the AI controller on the player's
  // grip and top speed; tests/unit/ai-difficulty-pace-vm). Fastest car, best of 2 solo laps, Monza / Red Bull
  // Ring / Suzuka: NORMAL +3.2 / +3.5 / +4.0 % (target +3 to +4; was +9.1-10.1), EASY +7.7 / +7.7 / +8.6 %
  // (target +7 to +9; was +13.7-15.2), HARD +1.0 %. NORMAL drives just inside the AI's own grip envelope (corner
  // 0.995, see its row) just under HARD's straight-line ceiling (ai 1.025 < 1.030, see there); HARD alone
  // corners past 1, at the player's grip. Mistakes (`err`) stay the third axis.
  DIFF: {
    easy:   { ai: 0.959, band: 0.18, corner: 0.95, err: 3.5 },   // was ai 0.851, corner 0.93; then 0.95, 0.96 (#14132: 7.4 % off the reference at Monza, 6.6 % at Red Bull Ring)
    // corner 0.995 (#8470, Bryce pick 2, c7394335278): the linked-esses line gain reached NORMAL more than HARD
    // (HARD sits power- and lag-limited through Ascari), closing Monza HARD->NORMAL to 1.14 %; 0.995 restores 1.54 %
    // (Red Bull Ring 1.90 %). Measured on tests/unit/ai-difficulty-pace-vm (0.99 overshot NORMAL's band).
    normal: { ai: 1.025, band: 0.08, corner: 0.995, err: 1.8 },   // was ai 0.911, corner 0.97, then 1.0
    // 1.030 is a ceiling, not a taste: the fastest team's TIER_V is 0.9695 and
    // the best driver's skill clamps at 1.0, so 0.9695 x 1.030 = 0.9986 keeps
    // even the quickest AI just under the player's own top-speed scale. A
    // same-spec car out-dragging the player down a straight is the one cheat
    // players reliably catch, so the straight stays theirs.
    // ONE FORMAT OPTS OUT, by request: a LEGEND duel scales the rival's tierV
    // (js/race/duel.js LEGEND_CAR) so the benchmark can out-drag the player on
    // the straight too. It is scoped to that one rival — every other AI car on
    // every grid, including an ordinary duel's, still sits under the ceiling
    // this comment describes.
    // corner 1.072 = sqrt(PLAYER_GRIP): the player's envelope, never past it (AiDrive.diffCorner).
    hard:   { ai: 1.03, band: 0.02, corner: 1.072, err: 1 },  // band was 0.03 — smarter OT/ERS/brake cuts rubber-band need
  },
};
// The fixed physics step. game.js's accumulator (PHYS_DT) runs on it and the
// modules that step alongside the loop (collide, incident-sim, debris-world,
// brake-cue) fall back to it when handed no dt. ONE number: it was typed as
// `1 / 60` in seven places, which would have drifted apart the day a
// higher-rate mode changed the loop's step.
window.PhysicsConsts.FIXED_DT = 1 / 60;
// One fixed-step bank for every caller: the rAF loop (tickBody, cap 5) and
// __apex step()/act() (ApexLobby.simSteps, cap one simulated hour). `state.acc`
// is that caller's leftover seconds; this function is the only writer, so the
// two loops cannot grow a second copy of the count. `onStep(index, last)` runs
// once per emitted FIXED_DT step (last is the step this call actually takes).
// overCap, when more than maxSteps are due:
//   "keep" — drop whole steps of backlog, keep the sub-step remainder (rAF
//            spiral-of-death; Fix Your Timestep)
//   "drop" — zero the bank (the agent hour cap; the cut time is not carried)
// The count is floor(acc/FIXED_DT + 1e-9): a bank one ulp under a step still
// fires, which is the rule step()/act() already used for a whole-second lump.
// Past the cap, the dropped whole steps are (due - cap) and the kept fraction
// is the part floor() did not count. A bulk subtract of only the steps we run
// leaves that next step a hair under FIXED_DT, so `remainder >= FIXED_DT`
// would keep it and the next frame would take it (the old while loop dropped it).
window.PhysicsConsts.fixedStep = function fixedStep(state, dt, maxSteps, onStep, overCap) {
  const DT = window.PhysicsConsts.FIXED_DT;
  const cap = maxSteps > 0 ? Math.floor(maxSteps) : 0;
  // NaN/Infinity/negative dt is 0; a non-finite bank restarts (#9442)
  state.acc = (Number.isFinite(state.acc) ? state.acc : 0) + (dt >= 0 && dt < Infinity ? dt : 0);
  const banked = state.acc;
  let due = Math.floor(banked / DT + 1e-9);
  if (due < 0) due = 0;
  const steps = due > cap ? cap : due;
  if (onStep) for (let i = 0; i < steps; i++) onStep(i, i === steps - 1);
  let dropped = 0;
  let capped = false;
  if (due > cap) {
    capped = true;
    if (overCap === "drop") {
      dropped = banked - steps * DT;
      if (dropped < 0) dropped = 0;
      state.acc = 0;
    } else {
      let fraction = banked - due * DT;
      if (fraction < 0) fraction = 0;
      dropped = (due - cap) * DT;
      if (fraction >= DT) {
        dropped += fraction - fraction % DT;
        fraction %= DT;
      }
      state.acc = fraction;
    }
  } else {
    state.acc = banked - steps * DT;
    if (state.acc < 0) state.acc = 0;
  }
  const alpha = state.acc <= 0 ? 0 : Math.min(1, state.acc / DT);
  return { steps: steps, dt: DT, alpha: alpha, leftover: state.acc, dropped: dropped, capped: capped };
};
// The |vx| floor (m/s) under every slip angle: PlayerForces' atan2(vLat, vx)
// and GripSteer's β read this ONE number so the assist's slip matches the model.
window.PhysicsConsts.SLIP_VX_FLOOR = 4;
// Where the lateral tyre curve peaks (x = cs·α/μ): the rear's CURVE_PEAK_X or
// the front's earlier CURVE_PEAK_X_F. Read at CALL time, so load order never
// matters; the one typeof guard for a bare VM without TyreModel (nominal π/2).
window.PhysicsConsts.tyrePeakX = function tyrePeakX(rear) {
  if (typeof TyreModel === "undefined") return Math.PI / 2;
  return (rear ? TyreModel.CURVE_PEAK_X : TyreModel.CURVE_PEAK_X_F) || Math.PI / 2;
};
// Contact SEVERITY on the pace-normalised scale (#9202): closing speed v (m/s) at pace
// floor k (G.pace.k = max(PACE, 0.05)), anchored at the slider default the impacts
// were calibrated at (notch 11), so a default-pace hit scores v itself and the same
// shunt scores the same at any OVERALL SPEED. collide.js and debris-pools.js read it.
window.PhysicsConsts.SEV_PACE_REF = Math.pow(1.06, -3);
window.PhysicsConsts.paceSev = (v, k) => v * (window.PhysicsConsts.SEV_PACE_REF / k);
// The difficulty row (#7883 R6): an unknown key (an imported file) reads NORMAL.
window.PhysicsConsts.diffRow = (key) => window.PhysicsConsts.DIFF[key] || window.PhysicsConsts.DIFF.normal;
// The top of that ladder: the fastest pace scale ANY level reaches with its
// rubber band fully wound on. Derived rather than written down so it tracks the
// table above; game.js's band block caps a banded AI here so the difficulty dial
// stays monotonic. Lives with DIFF because it is a property of DIFF.
window.PhysicsConsts.BAND_CEIL = (() => {
  const top = Object.values(window.PhysicsConsts.DIFF).reduce((a, d) => (d.ai > a.ai ? d : a));
  // …and never above the player's own scale: with `ai` past 1.0 the derived
  // value would license a rubber-banded easy car to out-run the player outright.
  return Math.min(1, top.ai * (1 + top.band));
})();

/* DIRTY-AIR WAKE MODEL (nested on PhysicsConsts — one file, one global). A
 * following car loses front downforce from the car ahead. Positions only —
 * never curvature. Levels: off / classic (default, linear fade + 0.35 loss,
 * FIA-aligned) / cfd (exp(-gap/λ) × lateral falloff, ~67 % SAE 2017-01-1546
 * close-spacing ceiling). See docs/PHYSICS.md §Slipstream. */
window.PhysicsConsts.DirtyAir = (function () {
  "use strict";
  // Inline Math.max/min — do not bind a private `clamp` (shared-math) and do
  // not touch M4 here: many unit VMs load consts.js without mat4.js.
  const LOSS = { off: 0, classic: 0.35, cfd: 0.67 };
  // CFD starters to tune: streamwise λ (m) and lateral sigma (m).
  const CFD_LAMBDA = 12;
  const CFD_LAT = 3.5;
  const GAP_MIN = 0.5;
  function isLevel(v) { return Object.prototype.hasOwnProperty.call(LOSS, v); }
  function wakeOf(gap, dx, mode, tow) {
    const g = Math.max(GAP_MIN, gap || 0);
    const x = dx || 0;
    if (mode === "cfd") {
      const long = Math.exp(-g / CFD_LAMBDA);
      const lat = Math.exp(-(x * x) / (2 * CFD_LAT * CFD_LAT));
      return Math.max(0, Math.min(1, long * lat));
    }
    // No `tow` (the learn drills): the race's own TOW_* window, read at call time so a retune reaches them (#12621).
    const P = window.PhysicsConsts;
    const range = tow && tow.range != null ? tow.range : P.TOW_RANGE;
    const fade = tow && tow.fade != null ? tow.fade : P.TOW_FADE;
    const halfW = tow && tow.halfW != null ? tow.halfW : P.TOW_HALF_W;
    return Math.max(0, Math.min(1, (range - g) / fade))
      * Math.max(0, Math.min(1, 1 - Math.abs(x) / halfW));
  }
  function mul(wake, speed, mode, downforce, vTop) {
    if (!wake || mode === "off") return 1;
    const loss = LOSS[mode] != null ? LOSS[mode] : LOSS.classic;
    if (!loss) return 1;
    const aeroShare = downforce / (1 + downforce);
    const q = Math.min(1, Math.abs(speed || 0) / Math.max(1, vTop || 1)) ** 2;
    return 1 - loss * wake * aeroShare * q;
  }
  return {
    LOSS, CFD_LAMBDA, CFD_LAT, GAP_MIN, isLevel, wakeOf, mul,
    defaultLevel: "classic",
  };
})();
