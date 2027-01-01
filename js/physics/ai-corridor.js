// @ts-check
/* AI-only reachable passing lanes. Read-only traffic inputs, no randomness. */
"use strict";
const AiCorridor = (function () {
  const R = PhysicsConsts.VMAX;
  // Restrict to the lateral overlap interval, then find the exact extrema
  // of longitudinal displacement under bounded observed acceleration. This
  // catches a rival accelerating into the lane without padding every gap.
  function crosses(s, x, vs, vx, seconds, accel = 0) {
    let enter = 0, leave = seconds;
    if (Math.abs(vx) < 1e-8) { if (Math.abs(x) >= 2.2) return false; }
    else {
      const a = (-2.2 - x) / vx, b = (2.2 - x) / vx;
      enter = Math.max(enter, Math.min(a, b)); leave = Math.min(leave, Math.max(a, b));
    }
    if (enter >= leave) return false;
    const first = s + vs * enter + .5 * accel * enter * enter;
    const last = s + vs * leave + .5 * accel * leave * leave;
    let lo = Math.min(first, last), hi = Math.max(first, last);
    if (Math.abs(accel) > 1e-8) {
      const turn = -vs / accel;
      if (turn > enter && turn < leave) { const p = s + vs * turn + .5 * accel * turn * turn; lo = Math.min(lo, p); hi = Math.max(hi, p); }
    }
    return lo < 5.2 && hi > -5.2;
  }
  // Sanity-limit collision impulses, not normal BRAKE-scale deceleration.
  // Bound each car independently: our braking can close a following rival.
  function acceleration(value) {
    return Number.isFinite(value) ? Math.max(-40, Math.min(20, value)) : 0;
  }
  // car -> a one-slot double cell, written in place: a number stored in the WeakMap itself is boxed every step (#15550).
  const snapAccel = new WeakMap();
  // game.js snapshots every car before any updateCar runs.
  function snapshotTraffic(car) {
    car._snapProg = car.prog;
    car._snapX = car.x;
    car._snapSpeed = car.speed;
    let cell = snapAccel.get(car);
    if (!cell) snapAccel.set(car, cell = new Float64Array(1));
    cell[0] = acceleration(car.corridorAccel);
  }
  // Callers without a field snapshot use live values.
  function snap(o, key, live) { const v = o[key]; return Number.isFinite(v) ? v : live; }
  function candidate(ctx, car, blocker, cars, total, clear, side, out) {
    const room = side > 0 ? Math.min(ctx.roomR, ctx.roadR) : Math.min(ctx.roomL, ctx.roadL);
    out.side = side; out.score = -Infinity; out.reason = "road too narrow";
    out.target = snap(blocker, "_snapX", blocker.x) + side * clear;
    if (room < clear || out.target < car.x - ctx.roadL || out.target > car.x + ctx.roadR) return;
    const lateral = out.target - car.x;
    const seconds = Math.max(.4, Math.min(1.6, Math.abs(lateral) / 2.4));
    out.seconds = seconds;
    const reach = Math.max(car.speed, 10) * 1.5;
    const blockerSpeed = snap(blocker, "_snapSpeed", blocker.speed);
    const passT = Math.min(8, ((ctx.blockerGap || 0) + 6.3) / Math.max((ctx.freeSpeed || car.speed) - (ctx.blockerVmax || blockerSpeed), (ctx.vTop || R) / R));
    const ownAccel = acceleration(car.corridorAccel);
    // FAR-CAR EARLY-OUT (#7931 m8), before the `%` wrap and the snapAccel lookup. Both accelerations are clamped to
    // [-40, 20], so |accel| <= 60: then |gap| - travel and |s2| - travel2 both exceed 5.2 m (crossPossible false)
    // once |gap| > |closing|·(seconds + .5) + 30·seconds·(seconds + 1) + 7.5 + 5.2, +1 m for rounding; past `reach`
    // too, aheadOk is false. Such a car changes nothing below, so skipping it is bit-identical; NaN never skips.
    const farBase = 30 * seconds * (seconds + 1) + 13.7, farSec = seconds + .5, lapOk = total > 0 && total < Infinity;   // else gap wraps to NaN
    // Indexed walk: for…of allocates an iterator per candidate call (2 sides ×
    // every AI that considers a pass). Far-gap reject is a necessary condition
    // for crosses() to stay false — bit-identical when it fires (D·DP7).
    for (let oi = 0; oi < cars.length; oi++) {
      const other = cars[oi];
      if (other === car || other.retired || other.finished) continue;
      const oProg = snap(other, "_snapProg", other.prog), oSpeed = snap(other, "_snapSpeed", other.speed);
      const raw = oProg - car.prog, closing = oSpeed - car.speed;
      const absRaw = raw < 0 ? -raw : raw, far = Math.max((closing < 0 ? -closing : closing) * farSec + farBase, reach);
      if (lapOk && absRaw > far && absRaw < total - far) continue;
      const oX = snap(other, "_snapX", other.x);
      const gap = lapOk ? ((raw + total / 2) % total + total) % total - total / 2 : raw;
      // Observed motion only: no privileged knowledge of another driver's input.
      const cell = snapAccel.get(other);
      const accel = (cell ? cell[0] : acceleration(other.corridorAccel)) - ownAccel;
      const absGap = gap < 0 ? -gap : gap;
      const absA = accel < 0 ? -accel : accel;
      const travel = (closing < 0 ? -closing : closing) * seconds + 0.5 * absA * seconds * seconds;
      // Second crosses() starts after `seconds` of observed motion (horizon 0.5 s).
      const s2 = gap + closing * seconds + .5 * accel * seconds * seconds;
      const absS2 = s2 < 0 ? -s2 : s2;
      const vs2 = closing + accel * seconds;
      const travel2 = (vs2 < 0 ? -vs2 : vs2) * 0.5 + 0.5 * absA * 0.25;
      // Necessary conditions: if the trajectory cannot enter ±5.2 m, crosses is false.
      const crossPossible = !(absGap - travel > 5.2) || !(absS2 - travel2 > 5.2);
      if (crossPossible) {
        if (crosses(gap, oX - car.x, closing, -lateral / seconds, seconds, accel)
          || crosses(s2, oX - out.target, vs2, 0, .5, accel)) {
          out.reason = other === blocker ? "cannot clear the blocker in time" : "traffic in the passing lane"; return;
        }
      }
      const aheadOk = !ctx.street && other !== blocker && gap > 0 && gap < reach;
      // LOOK DOWN THE LANE, not just beside it: a car ahead in the target lane
      // that we would catch before the pass is done (blocker gap + a car
      // length, at our closing rate on the blocker) is the next blocker — the
      // move pulls out only to queue again. Within 1.5 s of road.
      if (aheadOk && Math.abs(oX - out.target) < 2.2
        && gap - (car.speed - oSpeed) * passT < 6) { out.reason = "traffic ahead in the passing lane"; return; }
    }
    out.reason = "clear passing lane";
    out.score = Math.min(room, 8) * .25 - seconds + AiDrive.passSideBonus(ctx, side);
  }
  function choose(ctx, car, blocker, cars, total, clear, out = {}) {
    out.left = out.left || {}; out.right = out.right || {};
    candidate(ctx, car, blocker, cars, total, clear, -1, out.left);
    candidate(ctx, car, blocker, cars, total, clear, 1, out.right);
    const best = out.left.score > out.right.score ? out.left : out.right;
    out.side = Number.isFinite(best.score) ? best.side : 0;
    out.reason = out.side ? (out.side < 0 ? "pass left" : "pass right") : "follow: no reachable passing lane";
    out.of = blocker;   // the car this plan was made against (planAllows)
    return out;
  }
  // Unscored (no plan, or a plan for someone else) authorises no pull (#8342 r3).
  // planFor re-scores a new blocker on this tick, so a side-0 does not follow the car (W26).
  function planAllows(plan, blocker) {
    return !!plan && plan.of === blocker && !!plan.side;
  }
  // Re-score a blocker change, and a side-0, on this ask. A 0.5 s side-0 hold (9b7045d8)
  // put monza seed 1 race pace P20 at 7.58 % (bound 7.5). A scored side stands until then.
  function planFor(ctx, car, blocker, cars, total, clear) {
    const p = car.passPlan || (car.passPlan = {});
    if (p.of !== blocker || !p.side) choose(ctx, car, blocker, cars, total, clear, p);
    return planAllows(p, blocker);
  }
  return Object.freeze({ choose, planAllows, planFor, snapshotTraffic });
})();
Object.freeze(AiCorridor);
