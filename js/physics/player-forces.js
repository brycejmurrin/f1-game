/* Apex 26 — PLAYER FORCES: combined-slip budget, axle grip circle, soft tyre
 * forces and the human rigid-body yaw/lateral integrate. Extracted from
 * updateCar so wheel-slip / tyre workstreams edit this file instead of growing
 * saturated js/game.js. The Frenet world writeback (px/pz → s,x) stays in
 * game.js — this module never invents a physics state struct.
 *
 * The driving-feel tunables (PLAYER_GRIP, FRONT_GRIP, DRIFT, YAW_*, STEER_EXPO)
 * arrive with the per-tick locals in the explicit ctx bag, as ctx.tune: the
 * live DriveTune object sliders write (js/physics/drive-tune.js). No G reads.
 * Behavior-identical to the pre-extract inline block.
 *
 * Plan: carve-headroom Slice A (docs/plans/, 2026-09-30).
 */
const PlayerForces = (function () {
  "use strict";

  const clamp = M4.clamp;
  const PC = PhysicsConsts;
  const YL = PC.COAST_YAW_LO, YH = PC.COAST_YAW_HI, YD = PC.COAST_YAW_DAMP;
  const SLIP_VX_FLOOR = PC.SLIP_VX_FLOOR;

  // Soft-saturating lateral tyre force (accel units). Hoisted so the human
  // path does not allocate a closure every physics step (~60/s).
  function tyreSat(cs, a, mu, floor, fallW, hold) {
    return -mu * TyreModel.lateralCurve(cs * a / mu, floor, fallW, hold);
  }

  // DIRTY AIR → AERO GRIP (#12417 M1). dirtyMul (DirtyAir.mul) scales a Z-mode car's
  // whole grip, 1 + aeroZ; applied whole it cut MECHANICAL grip too (wake + X-mode
  // ~0.80). Taken off the aero term as the Z-mode fraction it removes: Z-mode is
  // unchanged (1 + aeroZ·(1 − frac) = dirtyMul·(1 + aeroZ)), the result never < 1.
  function wakeAeroGrip(aeroZ, aeroDf, dirtyMul) {
    if (!(aeroZ > 0)) return 1;
    const loss = 1 - dirtyMul;   // NaN or < 0 (no wake value, mul > 1): clear air
    const frac = loss > 0 ? Math.min(1, loss * (1 + aeroZ) / aeroZ) : 0;
    return 1 + aeroZ * aeroDf * (1 - frac);
  }
  // The share of its clear-air grip a car keeps in its wake now (#12434): wakeAeroGrip / clearGrip, from the
  // same inputs step() used (|speed| / vTop, aeroDfMult, the stashed c._dirtyAirMul). The LEARN drills' "grip
  // lost" is 1 − this; raw 1 − _dirtyAirMul is exact only in Z-mode and overstates the X-mode loss.
  function wakeGripRatio(c, vTop, aeroDf) {
    const m = c && c._dirtyAirMul;
    if (!Number.isFinite(m)) return 1;
    const aeroZ = PC.DOWNFORCE * Math.min(1, (Math.abs(c.speed || 0) / Math.max(vTop || 0, 0.05)) ** 2);
    const r = wakeAeroGrip(aeroZ, aeroDf, m) / (1 + aeroZ * aeroDf);
    return Number.isFinite(r) ? r : 1;   // a NaN vTop/aeroDf never poisons a drill's peak
  }

  // Pooled scratch for DebrisWorld.tyreMarble (read-only inside that hook).
  const _marbleArg = { lock: 0, slip: 0, speed: 0 };

  let G = null;
  function create(g) {
    G = g;
    Log.info("game", "PlayerForces.create");
    return { step, recoverBlocked, assistYawEase };   // tyreSat stays a module export only (#11251 H13)
  }
  function hapticsPaused() { return !!(G && G.paused); }

  // M42 pit-lane guard: RECOVER and the stuck auto-rescue snap the car to x = 0 (the racing
  // surface), so a car in the lane or serving a stop in its box is never recovered — it would
  // be thrown across the lane while its pitState stays lane/box. `inLane` comes from pits.inLane.
  function recoverBlocked(c, inLane) {
    return !!inLane || c.pitState === "box";
  }

  // DRIVING-HELP over-rotation ease (game.js assistDelta): 1 unless the car already yaws INTO the
  // corner faster than the road needs (rNeed = v·kPath). +k is LEFT and +r is nose RIGHT, so the
  // into-corner ratio is -r/rNeed (#5022: the unsigned ratio fired on countersteer instead).
  function assistYawEase(r, rNeed) {
    const ratio = rNeed !== 0 ? -(r || 0) / rNeed : 0;
    return ratio > 1 ? Math.min(1, Math.max(0.3, 1 - (ratio - 1) * 0.6)) : 1;
  }

  // Combined slip → axle µ → Fy → yaw/vLat/head. Writes force fields on `c`.
  // ctx (all required unless noted):
  //   dt, driverDelta, assistDelta, lineDelta, onThrottle, throttleLvl, gearMult, deploy, braking,
  //   surfaceMu, kerbGrip, bankMu, modsCornering, loadF, loadR, vertLoad,
  //   af, ar, sp, steer, weatherGrip, aeroDf, dirtyMul, coastCut, vTopNow, tyres,
  //   tune (the live DriveTune bag: PLAYER_GRIP, FRONT_GRIP, DRIFT, YAW_*, STEER_EXPO)
  //   damage (optional: js/race/damage-handling.js factors, null = no effect)
  //   modsBraking (optional: car braking mod, non-finite = 1), axTarget (optional: wanted
  //   long. accel for the WheelState shortfall back-force, non-finite = 0)
  //   classBraking (optional: class braking factor, as brakeFade; bad = 1)
  //   pedalWet (optional: the tyre's grip on a wet road, 1 in the dry; bad = 1)
  //   thrustWet (optional: the wet share of the drive axTarget already carries, 1 in the dry; bad = 1)
  //   drive (optional: a car-studio class's handling bag; coast scales COAST_DRAG,
  //   inertia scales YAW_INERTIA; null = F1)
  //   — every ctx.<name> read in this file is listed here (tests/unit/player-forces.test.mjs)
  // delta is derived after muF via GripSteer.forPlayer (identity at OFF).
  function step(c, ctx) {
    if (!Number.isFinite(c.speed)) c.speed = 0;   // clamp() passes NaN: head/vLat/yawRateCur would stay poisoned (#11218 H2)
    const dt = ctx.dt;
    const onThrottle = ctx.onThrottle;
    const throttleLvl = ctx.throttleLvl;
    const gearMult = ctx.gearMult;
    const deploy = ctx.deploy;
    const braking = ctx.braking;
    const loadF = ctx.loadF, loadR = ctx.loadR;
    const vertLoad = ctx.vertLoad;
    const surfaceMu = ctx.surfaceMu;
    const kerbGrip = ctx.kerbGrip;
    const bankMu = ctx.bankMu;
    const modsCornering = ctx.modsCornering;
    const af = ctx.af, ar = ctx.ar;
    let delta = 0;   // filled after muF — GripSteer then + assist/line
    // A NaN driverDelta (or dt) from an upstream spike must not poison
    // vLat / yawRate / head for the rest of the session — clamp() passes NaN.
    const driverDelta = Number.isFinite(ctx.driverDelta) ? ctx.driverDelta : 0;
    if (!(Number.isFinite(dt) && dt > 0)) return;
    const assistDelta = ctx.assistDelta || 0;
    const lineDelta = ctx.lineDelta || 0;
    const sp = ctx.sp;
    const steer = ctx.steer;
    const weatherGrip = ctx.weatherGrip;
    const aeroDf = ctx.aeroDf;
    const dirtyMul = ctx.dirtyMul;
    const coastCut = ctx.coastCut;
    const vTopNow = ctx.vTopNow;
    const tyres = ctx.tyres;
    const tune = ctx.tune;

    const LONG_GRIP = PC.LONG_GRIP;
    const THR_VK = PC.THR_VK, THR_FLOOR = PC.THR_FLOOR, THR_CAP = PC.THR_CAP;
    const COAST_DRAG = PC.COAST_DRAG * (ctx.drive?.coast ?? 1);
    const DOWNFORCE = PC.DOWNFORCE;
    const LAT_MAX = PC.LAT_MAX;
    const LOAD_SENS = PC.LOAD_SENS;
    const FRONT_WEIGHT = PC.FRONT_WEIGHT;
    const CS_FRONT = PC.CS_FRONT, CS_REAR = PC.CS_REAR;
    const BRAKE = PC.BRAKE;
    const PLAYER_GRIP = tune.PLAYER_GRIP;
    const FRONT_GRIP = tune.FRONT_GRIP;
    const DRIFT = tune.DRIFT;
    const YAW_INERTIA = tune.YAW_INERTIA * (ctx.drive?.inertia ?? 1);
    const YAW_DAMP = tune.YAW_DAMP;

    // --- combined slip (traction circle), PER AXLE: grip already spent
    // braking or accelerating is unavailable for cornering, and each axle pays
    // for what IT does. Braking charges both axles (split by brake bias below;
    // 1/1 at BB_REF) from the smoothed deceleration axEstSm, so easing off the
    // pedal hands grip back continuously and trail-braking rotates the car.
    // Engine braking (the coast part of that deceleration) and the THROTTLE
    // charge the driven rear only: the undriven front spends nothing on the
    // pedal, so a planted throttle on a slow exit lightens the rear's lateral
    // grip and the car rotates — power-on oversteer, emergent. The throttle
    // charge is a fraction of LONG_GRIP: traction-limited at low speed
    // (THR_CAP), power-limited above (THR_VK / vStd, an engine's P/v), floored
    // at THR_FLOOR so planting the pedal mid-corner spends grip even when
    // speed-limited (THR_* in js/physics/consts.js). Weather thins the
    // longitudinal budget too, so braking bites grip in the wet. Weight
    // transfer still uses faded axEstSm (no fake unload at vmax).
    // vStd via ctx.vTopNow: pace-scaled threshold for the THR_VK / |v| term.
    const vAbs = Math.abs(c.speed);
    // One floored divisor for every vTopNow ratio below (#7399 row 13): a no-op on
    // every reachable value (vTop() floors PACE at 0.05), a finite answer at 0.
    const vTopSafe = Math.max(vTopNow, 0.05);
    const vStdNow = vAbs * PC.VMAX / vTopSafe;
    // BRAKING WINS over the throttle, exactly as it does in game.js's speed
    // integrator and axEstTarget: a held pedal (auto-throttle, tilt/touch, or W
    // under the brake) makes no drive thrust while braking, so it must not
    // charge the driven rear's grip either — it defeated the rear brake-by-wire
    // (BRAKE_STAB): measured at 30 m/s, 0.75 lock, axFracR 0.39 -> 0.62.
    const thrOn = onThrottle && !braking;
    const axThrDemand = thrOn
      ? clamp(THR_VK / Math.max(vStdNow, 1), THR_FLOOR, THR_CAP)
          * (c.human ? throttleLvl : 1) * gearMult + Math.max(0, deploy) / LONG_GRIP
      : 0;
    const longBudget = Math.max(LONG_GRIP * weatherGrip, 1e-6);   // divided below; > 0.3 in play (#7399 row 13)
    const decel = Math.max(0, -(c.axEstSm ?? 0));
    const cdNow = COAST_DRAG * (1 - coastCut * (c.aeroX || 0));
    // The pedal's share of a deceleration: 0 while coasting (engine braking
    // only), 1 from 1.5× coast drag up. Continuous, so a brush of the brake
    // never steps the front's grip.
    const brakeMix = clamp((decel - cdNow) / (0.5 * cdNow), 0, 1);
    // Kits with mods.braking > 1 pull harder than PhysicsConsts.BRAKE. Billing
    // that absolute decel against fixed LONG_GRIP / BRAKE saturated the ellipse
    // (shipped axFracF≈0.98) and brakeYawDamp at 2.4× (turn-in yaw −0.224).
    // Scale the PEDAL bill and (when the pedal is in) the yaw-damp denominator
    // by max(1, mods.braking) so full pedal still costs ~BRAKE/LONG_GRIP of
    // the circle; engine/coast share and coast yaw damp stay on the base
    // constants (lift-off / coast turn-in untouched).
    const brakeScale = Math.max(1, (c.mods && c.mods.braking) || 1);
    const pedal = decel * brakeMix / (longBudget * brakeScale), engine = (decel - decel * brakeMix) / longBudget, beta = (c.brakeStab = TyreModel.brakeBeta(c.brakeStab, c.rearUtil, dt));   // BRAKE STABILITY: the loaded rear eases its pedal share (PhysicsConsts.BRAKE_STAB)
    const axFracF = Math.min(1, pedal * TyreModel.brakeFront(beta, loadF, loadR)), axFracR = Math.min(1, Math.max(pedal * beta + engine, axThrDemand));
    const axFrac = Math.max(axFracF, axFracR);
    c.axFrac = axFrac;
    c.axFracF = axFracF; c.axFracR = axFracR;
    // --- friction limit per axle (the grip circle). Everything scales with the
    // same surface/weather grip the rest of the sim uses.
    // Aero load (rises with v²) sets the speed dependence, and the surface the
    // car is actually on scales lateral grip — see DOWNFORCE / OFF_GRIP.
    // ACTIVE AERO pays for its straight-line speed HERE, and only here: the
    // aero-load term is scaled by aeroDfMult (1 in Z-mode; 1 - xDfLoss·aeroX,
    // so about 0.58–0.22 dry at full X by wing size — PaceMath.aeroDfMult).
    // Carrying X-mode into a fast corner is therefore a genuine
    // loss of grip at exactly the speed where aero load is doing the most work.
    // ...and the same wake penalty the AI pays (dirtyAirMul): following costs
    // downforce for everyone, or the assist is a cheat in one direction.
    // The wake comes off the aero term only, never mechanical grip (wakeAeroGrip).
    const aeroGrip = wakeAeroGrip(DOWNFORCE * Math.min(1, (vAbs / vTopSafe) ** 2), aeroDf, dirtyMul);
    c._dirtyAirMul = dirtyMul;      // read-only coach evidence: actual applied wake multiplier
    c._coachAssisted = Math.abs(assistDelta) + Math.abs(lineDelta) > 1e-6;
    c._aeroGrip = aeroGrip;          // see c._vmaxNow — the other half of the trade
    // DAMAGE → HANDLING (#1578, opt-in; js/race/damage-handling.js). ctx.damage is null with the
    // setting OFF and both axle ratios are exactly 1. ON, a broken wing scales ITS axle's share of
    // the aero-load term above (so it bites at speed), and a suspension knock costs mechanical grip.
    const dmg = ctx.damage;
    let dmgF = 1, dmgR = 1;
    if (dmg) {
      const load = DOWNFORCE * aeroDf * Math.min(1, (vAbs / vTopSafe) ** 2);
      dmgF = (1 + load * dmg.aeroF) / (1 + load) * dmg.grip;
      dmgR = (1 + load * dmg.aeroR) / (1 + load) * dmg.grip;
    }
    if (dmg) { dmg.axF = dmgF; dmg.axR = dmgR; }   // applied ratios, kept on the pooled record (no car fields)
    const surfMu = surfaceMu;
    // B3 (marbles-affect-grip, flag apex26.marbleGrip): an EXTERNAL grip scalar
    // for a player sitting on a settled off-line marble cluster, fed in ALONGSIDE
    // gripMult()/kerbGrip/bankMu here — the existing mu-scaling seam. It NEVER
    // touches LONG_GRIP or slipFactor (computed above, untouched) and never moves
    // the car; it is a pure function of deterministic marble positions and returns
    // 1.0 (a true no-op) off-path. Subtle by construction (≤7% via MARBLE_GRIP_MIN).
    const marbleMu = (typeof DebrisWorld !== "undefined" && DebrisWorld.active()) ? DebrisWorld.marbleGrip(c) : 1;
    // TYRE WEAR (js/physics/tyre-model.js), fed in at the same seam and on the
    // same terms as marbleMu above: an external grip scalar, a pure function of
    // deterministic per-car state, exactly 1.0 when the setting is off — which
    // is what keeps tests/specs/physics-characterization.spec.js honest. It is
    // NOT arc-derived: wear integrates the forces this car actually made.
    const tyreMu = tyres.gripMul(c);
    // Advisory telemetry only: predictive cues may opt into a conservative
    // condition estimate. No curvature read or force consumer depends on it.
    c._cueConditionGrip = clamp(weatherGrip * tyreMu, 0.25, 1);
    c._cueCornering = clamp(modsCornering, 0.25, 1);
    c._cueBraking = Number.isFinite(ctx.modsBraking) ? clamp(ctx.modsBraking, 0.25, 1) : 1;
    // …and the FRONT/REAR half of it. muBase already carries the shared drop,
    // so this is the ratio each axle differs by: worn fronts stop the car
    // turning in, worn rears let it step out. Exactly 1/1 with the setting off.
    const tyreAx = tyres.axleSplit(c);
    // Brake bias re-splits the PEDAL's share of each axle's charge, gated on
    // smoothed deceleration so pedal release is continuous. At BB_REF both
    // scales are exactly 1 and the per-axle fractions above stand as they are.
    const bbOn = (c.axEstSm ?? 0) < 0 && c.brakeBias != null && c.brakeBias !== SetupTune.BB_REF;
    const bb = bbOn ? SetupTune.bbScales(c.brakeBias) : null;
    // (bbSlip*, not slipF/slipR — those names are the axles' SLIP ANGLES below.)
    const afF = bb ? Math.min(1, axFracF * bb.f) : axFracF;
    const afR = bb ? Math.min(1, Math.max(engine + pedal * beta * bb.r, axThrDemand)) : axFracR;
    // LOCK-UP (render + feel only): uses afF after the setup brake-bias split so
    // forward bias can reach the threshold while BB_REF dry peaks (~0.64 axFracF)
    // stay below it. Onset eases at high vStdNow and rises at crawl speed; easing
    // the pedal drops afF and wheelLock together (recoverable). On a wet road the foot
    // still asks for the dry stop of a tyre that holds only pedalWet of it (1 in the
    // dry), so the wet locks more readily (#15216). Not the grip model — flat spot heals
    // at dt/90 while rolling.
    const pedalWet = ctx.pedalWet > 0 ? ctx.pedalWet : 1;
    const lockOn = pedalWet * (PC.WHEEL_LOCK_ONSET
      + PC.WHEEL_LOCK_ONSET_SLOW * clamp(1 - vStdNow / Math.max(PC.WHEEL_LOCK_V_HIGH, 1), 0, 1));
    const lockRange = PC.WHEEL_LOCK_RANGE * pedalWet;
    c.wheelLock = braking && c.speed > 0 && afF > lockOn
      ? clamp((afF - lockOn) / lockRange, 0, 1) : 0;
    const bbSlipF = Math.sqrt(Math.max(0, 1 - afF * afF));
    const bbSlipR = Math.sqrt(Math.max(0, 1 - afR * afR));
    c.slipFactor = bbSlipR;   // the DRIVEN axle's circle: setEngine() reads it for slip01; unassigned it read a constant 1
    // When WheelState is ON, long/lat ellipse spend comes from κ (latScale below),
    // not from the legacy axFrac→bbSlip term — keep that term at 1 so OFF stays
    // the only path that multiplies bbSlip into mu (byte-identical tip).
    const useWheel = typeof WheelState !== "undefined" && WheelState.enabled();
    const ellipseF = useWheel ? 1 : bbSlipF;
    const ellipseR = useWheel ? 1 : bbSlipR;
    const muBase = LAT_MAX * PLAYER_GRIP * aeroGrip * surfMu * kerbGrip * weatherGrip * modsCornering * bankMu * (1 + vertLoad) * marbleMu * tyreMu;
    const rollAx = SetupTune.axleGrip(c.rollBalance, c.lateralAccel || 0, loadF);
    const muF = Math.max(0.5, muBase * ellipseF * loadF * (1 - LOAD_SENS * (loadF / FRONT_WEIGHT - 1)) * FRONT_GRIP * tyreAx.f * rollAx.f * dmgF);   // load-sensitive: the loaded axle gains less than its share (LOAD_SENS)
    // Grip steer: own-state driverDelta cap (js/physics/grip-steer.js). Identity at OFF.
    const og = Vehicle.grip;
    og.muF = muF; og.csFront = CS_FRONT; og.af = af; og.ar = ar;
    og.braking = braking; og.shaped = Math.sign(steer) * Math.pow(Math.abs(steer), tune.STEER_EXPO); og.dt = dt;   // the SHAPED lock (game.js shaped), GripSteer's contract
    const gripped = (typeof GripSteer !== "undefined" && GripSteer.forPlayer)
      ? GripSteer.forPlayer(driverDelta, c, og)
      : driverDelta;
    delta = clamp(gripped + assistDelta + lineDelta, -0.7, 0.7);
    const muR = Math.max(0.5, muBase * ellipseR * loadR * (1 - LOAD_SENS * (loadR / (1 - FRONT_WEIGHT) - 1)) * (1 - DRIFT * 0.55) * tyreAx.r * rollAx.r * dmgR);
    const csR = CS_REAR * (1 - DRIFT * 0.40);            // looser rear also softens its stiffness
    // --- slip angles: each axle's lateral travel (body frame) vs its forward
    // travel, minus the steer it's pointed at. vx is floored so the atan stays
    // well-conditioned at low speed.
    // |speed| floored at SLIP_VX_FLOOR (4) so the atan stays well-conditioned at low speed. A
    // tyre's lateral force opposes its lateral velocity in REVERSE too, so slip
    // is measured against |vx|: atan2(vLat, -4) parked both axles on the tanh
    // plateau with a sign that flipped on vLat ≈ 0 (a steady slide on a straight
    // reverse, measured). Only the steer term changes sign with direction.
    // Soft-blend that sign through standstill: a hard `speed < 0 ? -1 : 1`
    // snapped the steer term by ~2·δ in one tick (measured: slipFront −0.182 →
    // +0.491 when speed 0 → −0.083 at full lock — 38.6°, exactly 2·δ). Full
    // reverse authority is unchanged above DIR_BLEND; the |vx| floor stays.
    const DIR_BLEND = 1;   // m/s — ~12 reverse-accel ticks; REVERSE_ACCEL·dt ≈ 0.083
    const vx = Math.max(vAbs, SLIP_VX_FLOOR), dirS = clamp(c.speed / DIR_BLEND, -1, 1);
    const slipF = Math.atan2((c.vLat || 0) + af * (c.yawRateCur || 0), vx) - dirS * delta;
    const slipR = Math.atan2((c.vLat || 0) - ar * (c.yawRateCur || 0), vx);
    // WHEEL STATE (opt-in, default OFF — tip path skips this block entirely).
    // Torque-balanced κ replaces heuristic wheelLock / axFrac telemetry and
    // scales Fy by the long/lat ellipse. Demand and capacity bill the SAME
    // circle as axFracF/axFracR above (LONG_GRIP x weather; brakeFront, beta and
    // the bias split), so a dry BB_REF stop sits at ~0.64 and never locks; the
    // capacity adds the surface/kerb/wear/marble/aero grip that the legacy
    // pedal never saw. What a running-away (locked / spinning) axle fails to
    // deliver goes back into c.speed and the weight-transfer estimate (#1628).
    let latScaleF = 1, latScaleR = 1;
    if (useWheel) {
      const bF = TyreModel.brakeFront(beta, loadF, loadR) * (bb ? bb.f : 1) / pedalWet;
      const bR = beta * (bb ? bb.r : 1) / pedalWet;
      const capG = longBudget * surfMu * kerbGrip * tyreMu * marbleMu * aeroGrip;
      const ow = Vehicle.wheel;
      ow.dt = dt; ow.braking = braking; ow.thrOn = thrOn;
      ow.aReqF = -pedal * bF * longBudget;
      ow.aReqR = thrOn ? axThrDemand * LONG_GRIP : -(pedal * bR + engine) * longBudget;
      ow.muLongF = capG * tyreAx.f; ow.muLongR = capG * tyreAx.r;
      ow.slipF = slipF; ow.slipR = slipR; ow.csFront = CS_FRONT; ow.csRear = csR;
      ow.muLatF = muF; ow.muLatR = muR;
      const ws = WheelState.stepPlayer(c, ow);
      latScaleF = ws.latScaleF;
      latScaleR = ws.latScaleR;
      // Fx → speed. axTarget is game.js's longitudinal target this tick
      // (−brakeDecel under the pedal, the drive accel on the throttle), so the
      // returned shortfall scales exactly what the integrator applied.
      // Rolling forwards only, blended in over the first 0.5 m/s (a division,
      // not a speed literal): brake-held reverse and a standstill pay nothing.
      const aT = Number.isFinite(ctx.axTarget) ? ctx.axTarget : 0;
      let q = ws.shortfall;
      // aT already carries the wet road: bill only what a slide loses against the tyre's own peak, not the over-asked pedal.
      if (braking && pedalWet !== 1) {
        const f = pedal * bF * longBudget, r = (pedal * bR + engine) * longBudget;
        const peak = Math.min(f, Math.max(f * pedalWet, capG * tyreAx.f)) + Math.min(r, Math.max(r * pedalWet, capG * tyreAx.r));
        q = peak > 1e-6 ? clamp(1 - (1 - q) * (f + r) / peak, 0, 1) : 0;
      }
      // The throttle likewise (#15851): the wet launch loss is in aT, so a spinning slick pays the spin alone.
      const thrustWet = ctx.thrustWet > 0 ? ctx.thrustWet : 1;
      if (thrOn && thrustWet !== 1) {
        const want = ow.aReqR, peak = Math.min(want, Math.max(want * thrustWet, ow.muLongR));
        q = peak > 1e-6 ? clamp(1 - (1 - q) * want / peak, 0, 1) : 0;
      }
      const fwd = clamp(c.speed / 0.5, 0, 1);
      const back = fwd * (braking ? Math.max(0, -aT) * q : (thrOn ? -Math.max(0, aT) * q : 0));
      if (back !== 0) {
        c.speed = braking ? c.speed + back * dt : Math.max(0, c.speed + back * dt);
        c.axEstSm = (c.axEstSm ?? 0) + back * (1 - Math.exp(-10 * dt));
      }
    }
    // Flat spot integrates the FINAL lock: the heuristic above with WheelState
    // OFF, the κ lock stepPlayer wrote with it ON (#7733).
    c.flatSpot = clamp((c.flatSpot || 0) + c.wheelLock * dt * 0.4 - dt / 90, 0, 1);
    // Lock-up rumble reads the same FINAL lock (#10141): before stepPlayer it
    // buzzed on the heuristic and missed real κ locks.
    if (c.isPlayer && !hapticsPaused() && c.wheelLock > 0.25 && (c.lockHapT = (c.lockHapT || 0) - dt) <= 0) {
      Input.rumble(0.25 + c.wheelLock * 0.45, 90, "brake");
      c.lockHapT = 0.14;
    }
    // Debris side-world (A2): shed tyre marbles under lock-up / slide. Reads the
    // already-computed combined-slip signals READ-ONLY. Shedding changes no
    // grip here; the one way back is DebrisWorld.marbleGrip() (settled marbles
    // near the car, bounded, `apex26.marbleGrip`), folded in at muBase.
    if (typeof DebrisWorld !== "undefined" && DebrisWorld.active()) {
      // Prefer live c.axFrac (κ-based when WheelState is ON; legacy otherwise).
      _marbleArg.lock = c.axFrac != null ? c.axFrac : axFrac;
      _marbleArg.slip = Math.max(Math.abs(slipF), Math.abs(slipR));
      _marbleArg.speed = c.speed;
      DebrisWorld.tyreMarble(c, _marbleArg);
    }
    // Soft-saturating lateral tyre force (accel units): linear slope = stiffness
    // near centre, smoothly capped at the friction limit — how real tyres behave
    // and far more controllable on a noisy tilt signal than a hard clamp.
    const Fyf = tyreSat(CS_FRONT, slipF, muF) * sp * latScaleF;
    const Fyr = tyreSat(csR, slipR, muR, TyreModel.CURVE_FLOOR_R, TyreModel.CURVE_FALL_W_R, TyreModel.CURVE_HOLD_R) * sp * latScaleR;   // the rear's wider limit zone and gentler fall
    const cosD = Math.cos(delta);
    // Where each axle sits on its tyre curve: x = cs·α/mu, the curve's own
    // abscissa (peak at TyreModel.CURVE_PEAK_X for the rear, CURVE_PEAK_X_F for
    // the front — its curve is rescaled to peak earlier). MONOTONIC in slip, unlike
    // |Fy|/mu, which peaks at 1 and FALLS past the peak — a consumer keyed on
    // "utilisation > 0.9" would go quiet exactly when the driver has overdriven
    // most. So frontUtil/rearUtil below are x / peak: 1.0 = at the peak, above
    // it = past (the coach and obs() read them).
    const sat = Math.abs(CS_FRONT * slipF) / Math.max(muF, 1e-3);
    const satR = Math.abs(csR * slipR) / Math.max(muR, 1e-3);
    // Front saturation cue: feedback only; never writes the driving state.
    if (c.isPlayer && !c.offroad && sp > 0.5 && typeof Input !== "undefined") {
      const asking = Math.abs(steer) > 0.15;
      // A DWELL of one extra tick before the first pulse. Placing the car
      // (jump/rescue/an incident handback) starts it with zero lateral
      // velocity and zero yaw rate, so full lock puts the whole steer angle
      // into the front's slip on tick one and `sat` spikes over the trigger
      // before the slide has actually begun — measured at 1.18, then settling
      // to 0.94 for nine ticks while the car starts to rotate, and only then
      // climbing for real. A single frame over a threshold is not information;
      // it is a discontinuity, and it left a pulse stranded ahead of the
      // cue's own cadence (tests/specs/understeer-cue.spec.js's bounded-rate
      // row measured the 16-tick hole it opened). Two consecutive qualifying
      // ticks is 33 ms — under the pulse's own 70 ms — so a real slide is
      // announced no later than before.
      const hot = sat > 1.15 && asking;
      c.uslipDwell = hot ? Math.min((c.uslipDwell || 0) + 1, 3) : 0;
      if (!hapticsPaused() && c.uslipDwell >= 2 && (c.uslipHapT = (c.uslipHapT || 0) - dt) <= 0) {
        const bite = clamp((sat - 1.15) / 0.85, 0, 1);   // 0 at onset, 1 well past
        // Safari throws from vibrate() outside a user gesture and some engines
        // throw on an out-of-range pattern. A cue the driver may not even feel
        // is not worth interrupting the physics frame for, so it is ignored on
        // purpose — the same call is retried a tenth of a second later anyway.
        Input.vibrate(10 + (bite * 18) | 0);
        Input.rumble(0.18 + bite * 0.32, 70);
        c.uslipHapT = 0.16 - bite * 0.06;                // firmer slide = tighter pulse
      }
      // …and the REAR — but only when the rear is the end that is going. Each
      // axle is measured against where ITS OWN grip starts to fall (the front
      // at its peak, the rear at the end of its longer plateau), and the cue
      // fires when the rear is further past its own edge than the front is
      // past theirs. An absolute rear threshold is useless: the rear's
      // x = cs·slip/mu runs ABOVE the front's through ordinary understeer
      // (CS_REAR > CS_FRONT, muR < muF), so it buzzed through every fast
      // corner and broke tests/specs/understeer-cue.spec.js's "no other
      // haptic" premise (measured). With the relative rule it is silent
      // through understeer, a held drift and a lift-off, and speaks where the
      // rear actually goes light — trail braking (measured: 55 m/s, 0.75
      // lock). Slower and heavier than the front's pulse so a pad or a phone
      // can tell the two ends apart. Feedback only: reads slip, writes nothing.
      const pastR = satR / TyreModel.CURVE_HOLD_R, pastF = sat / TyreModel.CURVE_PEAK_X_F;
      if (!hapticsPaused() && pastR > 1 && pastR > pastF && (c.oslipHapT = (c.oslipHapT || 0) - dt) <= 0) {
        const bite = clamp(pastR - 1, 0, 1);
        Input.vibrate(18 + (bite * 22) | 0);
        Input.rumble(0.30 + bite * 0.40, 110, "throttle");
        c.oslipHapT = 0.24 - bite * 0.08;
      }
    }
    // --- rigid-body equations of motion (per unit mass). kz2 = yaw inertia/mass.
    const ay = Fyf * cosD + Fyr;                         // body lateral accel
    c.lateralAccel = ay;
    c.slipFront = slipF; c.slipRear = slipR; c.steerAngle = delta;
    c.gripFront = muF; c.gripRear = muR; c.forceFront = Fyf; c.forceRear = Fyr;
    c.frontUtil = sat / TyreModel.CURVE_PEAK_X_F; c.rearUtil = satR / TyreModel.CURVE_PEAK_X;
    // Floored: setPhysics({yawInertia:0}) would otherwise make the rdot below
    // divide by zero and NaN the whole car state.
    const kz2 = Math.max(1e-3, af * ar * YAW_INERTIA);   // yaw inertia / mass (scaled)
    // Under hard braking the front axle is heavily loaded and the rear goes light,
    // so the yaw moment (af·Fyf − ar·Fyr) drives the nose into the corner faster
    // than the baseline damping can check — that's the "snap to the inside" on a
    // high-speed stop. Scale yaw damping up with braking effort so the rotation is
    // arrested at the limit; gentle/trail braking (small decel) is barely affected,
    // preserving the rotation that helps the car turn in.
    // COAST_YAW_*: same idea for a mid-corner lift-off — engine braking + forward
    // transfer unload the rear while BRAKE_STAB only gates the pedal share, so
    // yaw used to run away (1.66× in 0.75 s). Extra damp only while coasting
    // near the rear's limit; throttle and brake paths are untouched.
    const coastYaw = (!onThrottle && !braking)
      ? YD * clamp(
          ((c.rearUtil || 0) - YL) /
            Math.max(YH - YL, 1e-3),
          0, 1)
      : 0;
    // Speed-scaled yaw damp (local): identity at ≤50 m/s, smoothstep to
    // 1+EXTRA by 65 m/s. Step-steer overshoot grew with speed (8%→19% from
    // 50→83 m/s at lock 0.5) because YAW_DAMP alone has no speed term; this
    // keeps the 220–300 km/h band near 8–12% without slowing ≤50 m/s turn-in
    // or touching COAST_YAW_*/the speed equation.
    // RAW m/s ON PURPOSE, not vStdNow: the overshoot it damps grows with REAL speed
    // (the bicycle model carries no PACE term). Keyed to vStd (anchored at the
    // default notch so it stays bit-identical there), a lock-0.5 step at vStd 60
    // and pace 1.338 overshot 47 % against 16 % raw (VM, 2026-10-10); a plain
    // vStdNow moves the dry characterization, which is pinned to pace 0.840.
    const SPEED_YAW_LO = 50, SPEED_YAW_HI = 65, SPEED_YAW_EXTRA = 5;
    const _syT = clamp((vAbs - SPEED_YAW_LO) / (SPEED_YAW_HI - SPEED_YAW_LO), 0, 1);
    const speedYawDamp = 1 + SPEED_YAW_EXTRA * M4.smoothstep(_syT);
    // A class stops at BRAKE × its braking factor; bill against that or it never reaches F1's 2.4× (#13058).
    const yawBrakeCap = BRAKE * (ctx.classBraking > 0 ? ctx.classBraking : 1) * (1 + (brakeScale - 1) * brakeMix) * (ctx.pedalWet > 0 ? ctx.pedalWet : 1);
    const brakeYawDamp = 1 + 1.4 * clamp(decel / yawBrakeCap, 0, 1) + coastYaw;
    // BRAKE OVER-ROTATION (#6573). Braking at the limit mid-corner unloads the
    // rear (load transfer), and with factory parts at ×1.0 (#6572) no car has
    // the grip reserve that hid it: the rear slid past the front and the nose
    // snapped to the apex (rear slip 18.2°, yaw +29 % on the shipped seat).
    // While the pedal is in, an extra yaw damp engages as the rear's slip angle
    // runs past the front's (0 up to 0.35° beyond, full at 1°), so the car
    // pushes wide instead of spinning in. A braked TURN-IN stays inside that
    // 0.35° and keeps its rotation (see ONSET below). Own state only: the two
    // axles' slip angles, never the road's curvature (PHYSICS.md §Curvature
    // channels). Applied implicitly (÷(1 + D·dt)) so a stiff gain cannot flip
    // the yaw rate's sign; exactly 1 when off (coast, throttle, straight line).
    // ONSET 0.35° (#8153): at DOWNFORCE 1.3 a full-pedal turn-in (55 m/s, lock
    // 0.75) reaches αR ≈ αF by 0.4 s, and an onset at 0° clamped it there
    // (brake/coast yaw 0.964). From 0.35° past the front it reads 1.049, the
    // mid-corner stamp keeps rear 6.7°, yaw −4 % (player-dyn, neutral car), and
    // every GRIP drill reference run stays on the track (0.5° gave 1.069 but
    // the hardest trail run, 33/16/128, left it).
    const BRAKE_OVER_K = 80, BRAKE_OVER_LO = .35, BRAKE_OVER_HI = 1;   // 1/s per YAW_DAMP; degrees of αR − αF (57.29578 = 180/π)
    const brakeOver = braking
      ? YAW_DAMP * BRAKE_OVER_K * brakeMix
        * clamp(((Math.abs(slipR) - Math.abs(slipF)) * 57.29578 - BRAKE_OVER_LO) / (BRAKE_OVER_HI - BRAKE_OVER_LO), 0, 1)
      : 0;
    // Capture body-frame state for the longitudinal couple BEFORE yaw/vLat
    // integrate — couple below still reads the pre-integrate (vLat0, r0).
    const vLat0 = c.vLat || 0;
    const r0 = c.yawRateCur || 0;
    const u0 = c.speed;
    // Low-speed yaw/vLat explicit Euler chatters at full lock (period-2 Δr of
    // ~0.21 rad/s pin / ~0.40 shipped at 3–4 m/s, 58/58 ticks). Substep the
    // slip→force→integrate loop only below LOW_YAW_V with a smooth blend so
    // the ≥LOW_YAW_V path is the original single step, bit-identical. rdot's
    // multiplication order ((YAW_DAMP*brake)*speed)*r is unchanged on that
    // fast path.
    const LOW_YAW_V = 8;   // m/s — above this: one Euler step, identical to tip
    const LOW_YAW_SUBS = 4;
    if (vAbs >= LOW_YAW_V) {
      const rdot = (af * Fyf * cosD - ar * Fyr) / kz2 - YAW_DAMP * brakeYawDamp * speedYawDamp * (c.yawRateCur || 0);
      c.vLat = clamp(vLat0 + (ay - u0 * r0) * dt, -40, 40);
      // No Coulomb bleed here: sp = clamp(|speed|/3, 0, 1) is 1 at vAbs >= LOW_YAW_V, so the
      // standstill bleed lives on the slow path only (#7676).
      c.yawRateCur = clamp((r0 + rdot * dt) / (1 + brakeOver * dt), -4, 4);
      // Increasing head = CCW / left; +yaw rate = nose right, so SUBTRACT.
      c.head -= c.yawRateCur * dt;
    } else {
      // Single-step reference (same formulae as the fast path) for the blend.
      const rdot1 = (af * Fyf * cosD - ar * Fyr) / kz2 - YAW_DAMP * brakeYawDamp * speedYawDamp * r0;
      let v1 = clamp(vLat0 + (ay - u0 * r0) * dt, -40, 40);
      if (sp < 1 && v1) v1 = Math.sign(v1) * Math.max(0, Math.abs(v1) - muBase * (1 - sp) * dt);
      const r1 = clamp((r0 + rdot1 * dt) / (1 + brakeOver * dt), -4, 4);
      const head1 = c.head - r1 * dt;
      // N substeps with refreshed slip/Fy each half-step — kills the period-2
      // mode. Smoothstep weight → 0 as vAbs → LOW_YAW_V so the blend meets the
      // fast path continuously (and is unused at/above it).
      const h = dt / LOW_YAW_SUBS;
      let vL = vLat0, r = r0, head = c.head;
      for (let si = 0; si < LOW_YAW_SUBS; si++) {
        const sF = Math.atan2(vL + af * r, vx) - dirS * delta;
        const sR = Math.atan2(vL - ar * r, vx);
        const FyfI = tyreSat(CS_FRONT, sF, muF) * sp * latScaleF;
        const FyrI = tyreSat(csR, sR, muR, TyreModel.CURVE_FLOOR_R, TyreModel.CURVE_FALL_W_R, TyreModel.CURVE_HOLD_R) * sp * latScaleR;
        const ayI = FyfI * cosD + FyrI;
        const rdotI = (af * FyfI * cosD - ar * FyrI) / kz2 - YAW_DAMP * brakeYawDamp * speedYawDamp * r;
        vL = clamp(vL + (ayI - u0 * r) * h, -40, 40);
        if (sp < 1 && vL) vL = Math.sign(vL) * Math.max(0, Math.abs(vL) - muBase * (1 - sp) * h);
        r = clamp((r + rdotI * h) / (1 + brakeOver * h), -4, 4);
        head -= r * h;
      }
      const w = M4.smoothstep((LOW_YAW_V - vAbs) / LOW_YAW_V);
      c.vLat = (1 - w) * v1 + w * vL;
      c.yawRateCur = (1 - w) * r1 + w * r;
      c.head = (1 - w) * head1 + w * head;
    }
    // Lateral→longitudinal coupling (planar bicycle, per unit mass).
    // Body ˙u = Fx/m − Fyf·sin(δ) + v·r. Drive/brake/drag already landed in
    // game.js; add the missing front-tyre steer projection and Coriolis terms
    // here. Fyf is already accel units. Skip below COUPLE_V_MIN so low-speed
    // explicit Euler does not NaN or reverse through zero.
    const COUPLE_V_MIN = 3;
    if (vAbs >= COUPLE_V_MIN) {
      const couple = vLat0 * r0 - Fyf * Math.sin(delta);
      if (Number.isFinite(couple)) {
        // Clamp through standstill via u0 (pre-couple speed), not c.speed </> 0 —
        // those sign tests are vstd-lint allowlisted sites; do not add new ones.
        let u1 = u0 + couple * dt;
        if (u0 > 0) u1 = Math.max(0, u1);
        else if (u0 < 0) u1 = Math.min(0, u1);
        c.speed = u1;
      }
    }
  }

  return { create, tyreSat, wakeAeroGrip, wakeGripRatio };   // recoverBlocked/assistYawEase are instance-only (#11600)
})();
Object.freeze(PlayerForces);
