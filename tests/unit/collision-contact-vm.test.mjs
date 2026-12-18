/* collision-contact-vm.test.mjs — what a car-to-car contact COSTS the player,
 * in the Node VM harness (tools/lib/game-vm.cjs). New behavioural gate; not a
 * twin of any browser spec.
 *
 * THE DEFECTS, measured on monza's start straight before the fixes
 * (scratch/collision-bench.mjs):
 *   - boxed between two AI cars at 40 m/s the player lost 18 m/s in ONE second
 *     with zero slip and zero lateral velocity: the resolver's side-rub scrub
 *     (0.995 a frame) ran on every one of the four relaxation passes — 2 % a
 *     frame, 48 m/s^2 — and the player was the car "behind" because the level
 *     band was ±0.5 m on a 4.8 m car, so an AI a bumper ahead made the player
 *     the yielder;
 *   - leaning on an AI for under a second cost 15 m/s for the same reason;
 *   - a rear-end impulse of 0.5 * relV / (invA + invB) is (1 + e) = 0.5, so the
 *     pair was STILL closing at half speed after it and penetration ate the
 *     rest over ~30 frames — a bump read as being pushed along.
 *
 * Fixes: the rub is a small absolute deceleration (ContactGeometry.rubDecel) taken once
 * a frame; "behind" is less than half a car alongside (AiDrive.sideYieldsA,
 * the FIA's "significant portion alongside"); the yielding AI keeps its full
 * steering authority when steering AWAY from the contact and targets the
 * LATERALLY nearest car; the impulse is (1 + e) * relV / (invA + invB) with a
 * real restitution (ContactGeometry.bumpRestitution) and a pace-scaled cap on the
 * player's forward punt (ContactGeometry.humanPuntCap).
 *
 * Run: node --test tests/unit/collision-contact-vm.test.mjs   (~20 s, one boot)
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import vm from "node:vm";

import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { absSrc } from "../helpers/abs-src.mjs";
import { evalRealRace } from "../helpers/eval-real-race.mjs";
import { PhysicsConsts } from "../helpers/physics-consts.mjs";
const ROOT_C = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");

let g = null;
before(async () => { g = await createGame({ track: "monza" }); });
after(() => { if (g) g.close(); });

const DT = 1 / 60;
// The start straight: frac 0 at the line, 600 m of straight road ahead.
async function straight(speed, x) {
  const A = g.apex;
  await g.race("monza");
  A.reset(0, speed, x);
  A.headless(true);
  A.go();
}
// Lane-keeper steer toward xT (the straight is straight; this is not a racing line).
function laneSteer(xT) {
  const p = g.apex.probe(); if (!p) return 0;
  const L = Math.max(8, Math.min(38, p.speed * 0.6));
  return Math.max(-1, Math.min(1, 2.2 * (Math.atan2(xT - p.x, L) - p.angle)));
}

test("boxed between two AI cars, the player keeps their speed", async () => {
  const A = g.apex;
  await straight(40, 0);
  // Overlapped from the first frame (WCAR is 2.0 m). Until 2026-09-08 the pair
  // started at ±2.3 and the position P-loop's overshoot pressed them into the
  // player; the heading-state controller settles them at the ±2.8 m clean gap
  // (AiDrive.minLatGap) and never touches — measured, scratch/sandwich.mjs —
  // so the contact this test prices has to be given, not waited for.
  const [l, r] = A.rivals([{ dProg: 0.3, dx: -1.8, speed: 40 }, { dProg: -0.3, dx: 1.8, speed: 40 }]);
  const cl = g.G.cars[l], cr = g.G.cars[r], p = g.G.player;
  let minV = 40, contact = 0;
  for (let i = 0; i < 120; i++) {
    A.act({ steer: laneSteer(0), throttle: true, brake: false }, DT, 1);
    minV = Math.min(minV, p.speed);
    if (p.contactT > 0) contact++;
  }
  A.headless(false);
  // Anti-vacuity: the overlap really registered as contact.
  assert.ok(contact > 0, "the sandwich never made contact — wrong scenario");
  // Measured before: 21.7 m/s at t=1 (a loss of 18). After: no loss at all.
  assert.ok(minV >= 38.5, `boxed player lost ${(40 - minV).toFixed(1)} m/s`);
  // Both AIs are still running — the rub is not a wall for them either.
  assert.ok(cl.speed > 38 && cr.speed > 38, `an AI stalled in the sandwich: ${cl.speed.toFixed(1)} / ${cr.speed.toFixed(1)}`);
});

test("leaning on an AI wheel to wheel is a rub, not a brake", async () => {
  const A = g.apex;
  await straight(45, -1.2);
  const r = A.rivals([{ dProg: 0, dx: 2.6, speed: 45 }])[0];
  const c = g.G.cars[r], p = g.G.player;
  let leaned = false, holdX = null, minV = 45, contact = 0;
  for (let i = 0; i < 180; i++) {
    if (p.contactT > 0) leaned = true;
    // Lean right into the AI until we touch, then hold the lane we are in.
    const steer = (!leaned && i < 60) ? laneSteer(-1.2) + 0.35 : laneSteer(holdX ?? (holdX = p.x));
    A.act({ steer, throttle: true, brake: false }, DT, 1);
    minV = Math.min(minV, p.speed);
    if (p.contactT > 0) contact++;
  }
  A.headless(false);
  assert.ok(contact > 0, "the lean never touched the AI — wrong scenario");
  // Measured before: 30.1 m/s (a loss of 14.9). After: none.
  assert.ok(minV >= 43, `a wheel-to-wheel lean cost ${(45 - minV).toFixed(1)} m/s`);
  assert.ok(c.speed > 40, `the AI was scrubbed to ${c.speed.toFixed(1)} m/s by a rub`);
});

test("a rear-end is a bump: the closing speed is gone after one frame of contact", async () => {
  const A = g.apex;
  await straight(50, 0);
  const r = A.rivals([{ dProg: 12, dx: 0, speed: 40 }])[0];
  const c = g.G.cars[r], p = g.G.player;
  c.tierV = 0.6;   // a slow car so it is the player who arrives
  let pre = null, post = null;
  for (let i = 0; i < 120 && post == null; i++) {
    const relBefore = p.speed - c.speed;
    A.act({ steer: laneSteer(0), throttle: true, brake: false }, DT, 1);
    // The bump is the frame the closing speed collapses (the contact flag is
    // gated on a real penetration and a pair at the slop distance has none).
    const relAfter = p.speed - c.speed;
    if (relBefore > 5 && relAfter < 0.6 * relBefore) { pre = relBefore; post = relAfter; }
  }
  A.headless(false);
  assert.ok(pre != null && pre > 5, `never arrived on the car ahead (closing ${pre})`);
  // Measured before: 55 % of the closing speed survived each pass. After: the
  // impulse takes all of it and a tenth back — the pair separates.
  assert.ok(post <= 0.15 * pre, `still closing at ${post.toFixed(2)} of ${pre.toFixed(2)} m/s after the bump`);
  // And the car ahead was punted, not stopped: it gained, the player lost.
  assert.ok(c.speed > 40.5, `the car ahead did not move on the bump: ${c.speed.toFixed(1)}`);
  assert.ok(p.speed < 50, "the player kept every m/s through a bump");
});

// Physics hunt 2026-10-10: the AI traffic scan skipped finished cars outright,
// so a running AI ran into a finisher coasting past the line at the floor.
// Measured before (AI at 25 m/s, finisher 30 m ahead): first contact at 1.28 s,
// 102 contact ticks in 3 s, the AI shoved down to 9.3 m/s behind it.
test("a finisher coasting past the line is a blocker to the AI behind, never a tow", async () => {
  const A = g.apex;
  await straight(0, -5);   // the player parked out of the lane
  const [b, f] = A.rivals([{ dProg: 100, dx: 1, speed: 25 }, { dProg: 130, dx: 1, speed: 13 }]);
  const cb = g.G.cars[b], cf = g.G.cars[f];
  cf.finished = true; cf._coastHeld = true;
  A.act({ steer: 0, throttle: false, brake: true }, DT, 1);
  const Collide = vm.runInContext("Collide", g.ctx);
  const s = Collide.scanTraffic(cb, g.G.track.total, 30, 60, 2.8, false, 9, 9);
  assert.equal(s.blocker, cf, "the finisher is the blocker");
  assert.notEqual(s.towCar, cf, "a coasting finisher gives no tow");
  let contact = 0;
  for (let i = 0; i < 180; i++) {
    A.act({ steer: 0, throttle: false, brake: true }, DT, 1);
    if (cb.contactT > 0) contact++;
  }
  A.headless(false);
  assert.equal(contact, 0, `the AI ran into the finisher (${contact} contact ticks)`);
});

/* ── the contact NORMAL is extent-scaled, not raw least penetration ────────
 *
 * Pure arithmetic — no boot. pairContact's classification is a function of
 * (dProg, dX) and the two extents, so the defect and the fix are both a table.
 *
 * Raw `penLat < penLong` is the minimum-translation rule. MTV is the right
 * answer to "which way do I push to separate with least movement" and the
 * WRONG answer to "which face did we hit" on a 4.8 x 2.0 box: it expands to
 * |dProg| < 2.8 + |dX|, so nose-to-tail at 2.5 m with zero lateral offset read
 * as a SIDE rub. Scaling each penetration by its own extent makes the test
 * |dX| > (WCAR/LCAR) * |dProg| — the contact bearing against the car's own
 * aspect ratio.
 */
const LCAR_T = 4.8, WCAR_T = 2.0;
const rawSide  = (dProg, dX) => (WCAR_T - Math.abs(dX)) < (LCAR_T - Math.abs(dProg));
const scaled   = (dProg, dX) => (WCAR_T - Math.abs(dX)) * LCAR_T < (LCAR_T - Math.abs(dProg)) * WCAR_T;

test("nose-to-tail is never a side contact, at any following distance", () => {
  for (const dProg of [0.5, 1.0, 2.0, 2.5, 3.0, 4.0, 4.7]) {
    assert.equal(scaled(dProg, 0), false,
      `dProg ${dProg} with zero lateral offset must be a REAR contact`);
  }
  // and the rule it replaced got most of those wrong
  assert.equal(rawSide(2.5, 0), true, "the old rule called 2.5 m directly behind a side rub");
  assert.equal(rawSide(1.0, 0), true, "and 1.0 m too");
});

test("genuine side-by-side still classifies as a side contact", () => {
  for (const [dProg, dX] of [[0, 0.5], [0.2, 0.1], [0.5, 1.8], [1.0, 1.5]]) {
    assert.equal(scaled(dProg, dX), true, `dProg ${dProg} dX ${dX} is alongside`);
  }
});

test("the boundary is the car's own aspect ratio", () => {
  const k = WCAR_T / LCAR_T;                 // 0.41666...
  for (const dProg of [1, 2, 3, 4]) {
    assert.equal(scaled(dProg, k * dProg + 0.01), true,  "just outside the ratio => side");
    assert.equal(scaled(dProg, k * dProg - 0.01), false, "just inside  the ratio => rear");
  }
});

test("sgn-of-zero is unreachable: a side contact always has a real dX to sign", () => {
  // `sgn = dX >= 0 ? 1 : -1` is only meaningful when dX is genuinely non-zero.
  // Under the scaled rule a side contact requires |dX| > k*|dProg| >= 0, and at
  // dProg = 0 it requires |dX| > 0 strictly, so dX == 0 can never enter it.
  assert.equal(scaled(0, 0), false);
  for (const dProg of [0, 0.5, 2.5]) assert.equal(scaled(dProg, 0), false);
});

test("the shipped rule is the scaled one", () => {
  const src = readFileSync(join(ROOT_C, "js/physics/collide.js"), "utf8");
  // The constants became per-PAIR extents when the extents went yaw-aware
  // (eLong/eLat), so the shipped form scales by those. Same rule, same
  // cross-multiplication — and for an unyawed pair eLong/eLat ARE LCAR/WCAR.
  assert.match(src, /_ct\.sideContact = \(penLat \* eLong < penLong \* eLat\)/);
  assert.doesNotMatch(src, /_ct\.sideContact = penLat < penLong/,
    "raw least-penetration misclassifies nose-to-tail on a 2.4:1 box");
});

/* ── YAW-AWARE EXTENTS: the spun-car hole ─────────────────────────────────
 *
 * (prog, x) is a plane, and every car used to be axis-aligned in it — heading
 * relative to the tangent never entered the contact test. A car crossways is
 * 4.8 m across the road while the pair got 2.0 m of lateral reach, so a rival
 * passing at |dX| between 2.0 and 3.4 m drove through drawn bodywork.
 *
 * Pure arithmetic again: the extents are a function of psi alone, so the hole
 * and its closure are both a table. The blend is the REAL yawMix, evaluated
 * from the collide.js source slice (YAW_LO .. "Both cars can be human"), so a
 * retuned floor or ceiling there moves every number below.
 */
const HL_T = 2.4, WL_T = 1.0;
const COLLIDE_SRC = readFileSync(join(ROOT_C, "js/physics/collide.js"), "utf8");
const YAW_SLICE = COLLIDE_SRC.slice(COLLIDE_SRC.indexOf("  const YAW_LO ="), COLLIDE_SRC.indexOf("  // Both cars can be human"));
const yawCtx = vm.createContext({});
vm.runInContext(readFileSync(join(ROOT_C, "js/core/mat4.js"), "utf8"), yawCtx, { filename: absSrc("js/core/mat4.js") });
const { yawMix: mix } = vm.runInContext(
  YAW_SLICE + "\n({ yawMix });", yawCtx, { filename: absSrc("js/physics/collide.js") });
const eLongT = (p) => { const k = mix(p); return k === 0 ? HL_T : HL_T * (1 - k) + k * (HL_T * Math.abs(Math.cos(p)) + WL_T * Math.abs(Math.sin(p))); };
const eLatT  = (p) => { const k = mix(p); return k === 0 ? WL_T : WL_T * (1 - k) + k * (HL_T * Math.abs(Math.sin(p)) + WL_T * Math.abs(Math.cos(p))); };
const deg = (d) => d * Math.PI / 180;

test("an unyawed car measures exactly the old constants — the field is untouched", () => {
  // The whole safety argument: only a car past the blend floor changes at all,
  // so an ordinary race is bit-identical to before this existed.
  assert.equal(eLongT(0), HL_T);
  assert.equal(eLatT(0), WL_T);
  for (const d of [1, 5, 10, 15, 19.9]) {
    assert.equal(eLongT(deg(d)), HL_T, `psi ${d} deg is under the blend floor`);
    assert.equal(eLatT(deg(d)), WL_T, `psi ${d} deg is under the blend floor`);
  }
  // ...and cornering slip never reaches it. AI cars are pinned to psi = 0 by
  // the c.human gate in collide.js anyway (they have no real heading), which
  // the source assertion below pins.
});

test("a spun car is finally as wide as it is drawn", () => {
  // The hole, as metres of lateral reach the PAIR gets against a normal rival.
  const pairLat = (psi) => eLatT(psi) + WL_T;
  assert.equal(+pairLat(0).toFixed(2), 2.00);
  // TWO DIFFERENT NUMBERS, and conflating them is easy: the GEOMETRIC truth of
  // how wide the car is, and what the blend actually ships. The blend closes
  // the hole progressively so ordinary cornering is untouched, so at low yaw it
  // is a deliberate PARTIAL closure — the cost of the 20 deg floor.
  //
  //   psi     true reach   shipped   hole closed
  //    20°       2.76 m     2.00 m       0 %     (the floor: nothing yet)
  //    30°       3.07 m     2.17 m      16 %
  //    45°       3.40 m     2.96 m      68 %
  //    60°       3.58 m     3.58 m     100 %
  //    90°       3.40 m     3.40 m     100 %
  //
  // Full strength covers 60-90 deg, which is where the miss peaks — a car that
  // is properly sideways can no longer be driven through at all.
  const shipped = { 30: 2.17, 45: 2.96, 60: 3.58, 75: 3.58, 90: 3.40 };
  for (const d of Object.keys(shipped)) {
    assert.equal(+pairLat(deg(+d)).toFixed(2), shipped[d], `psi ${d} deg`);
    assert.ok(pairLat(deg(+d)) > 2.0, `psi ${d} deg must reach past the old 2.0 m`);
  }
  // At and past 60 deg the blend is done, so the shipped reach IS the geometry.
  for (const d of [60, 75, 90]) {
    const truth = HL_T * Math.abs(Math.sin(deg(d))) + WL_T * Math.abs(Math.cos(deg(d))) + WL_T;
    assert.ok(Math.abs(pairLat(deg(d)) - truth) < 1e-9, `psi ${d} deg must be the full geometry`);
  }
  // A rival at 2.8 m alongside a car spun 90 deg: through the bodywork before,
  // a contact now. This is the case the entry asked for.
  const GAP = 2.8;
  assert.ok(GAP > 2.0, "2.8 m is outside the OLD 2.0 m pair reach — no contact was reported");
  assert.ok(GAP < pairLat(deg(90)), "and inside the new reach, so it is a contact now");
});

test("the peak miss is the three-quarters-on car, not the sideways one", () => {
  // The entry framed this as the sideways car and proposed blending to full by
  // 45 deg. Measured, the miss peaks at 60-75 deg, so the blend runs to 60.
  const miss = (d) => eLatT(deg(d)) + WL_T - 2.0;
  assert.ok(miss(60) > miss(90), "60 deg misses more than 90 deg");
  assert.ok(miss(75) > miss(90), "75 deg misses more than 90 deg");
  // ...and at 90 deg the LONGITUDINAL extent has shrunk below the old constant,
  // so this removes contacts there as well as adding them laterally. That shows
  // up in the characterization gate and is not a regression.
  assert.ok(eLongT(deg(90)) + HL_T < 4.8, "a sideways car is SHORTER along the track");
});

test("the broadphase can still see every pair the extents now reach", () => {
  // THE COMPANION EDIT, and the reason it is not optional. The bucket walk only
  // compares a bucket with itself and the next one, so it is correct exactly
  // while the bucket is at least as wide as the widest contacting pair. Widen
  // the extents without widening the bucket and the broadphase silently drops
  // the very pairs the change was made to catch.
  // One car can reach sqrt(2.4^2 + 1^2) = 2.6 (at 22.6 deg off the tangent);
  // the other is at most 2.4. Sample densely to show nothing EXCEEDS that — the
  // sampled peak lands just under it, which is the grid, not a looser bound.
  const analytic = Math.hypot(HL_T, WL_T);
  let worst = 0;
  for (let d = 0; d <= 180; d += 0.05) worst = Math.max(worst, eLongT(deg(d)));
  assert.ok(worst <= analytic + 1e-12, `sampled ${worst} exceeds the analytic bound ${analytic}`);
  assert.ok(worst > analytic - 1e-3, `sampled peak ${worst} is far below ${analytic} — wrong shape`);
  const widestPair = analytic + HL_T;
  assert.equal(+widestPair.toFixed(4), 5.0);

  const src = readFileSync(join(ROOT_C, "js/physics/collide.js"), "utf8");
  const m = src.match(/const LCAR_MAX = ([^;]+);/);
  assert.ok(m, "LCAR_MAX must exist");
  assert.ok(Function("HL", "WL", "return " + m[1])(2.4, 1) >= widestPair, `LCAR_MAX ${m[1]} is under the widest pair ${widestPair}`);
  assert.match(src, /const COL_BUCKET_M = LCAR_MAX;/,
    "the bucket must be the widened span, not LCAR");
  assert.match(src, /if \(adProg > LCAR_MAX && adProg < L - LCAR_MAX\) return null;/,
    "the cheap reject must use the widened span too");
});

test("only a car with a REAL heading is ever yawed", () => {
  // AI cars are kinematic: game.js writes head = atan2(tangent) for them and
  // their yawVis is a cosmetic lean of up to ~36 deg. Widening a car because it
  // LOOKS tilted would be the renderer entering the physics, and a genuine spin
  // is Rapier-owned and skipped by pairContact's callers entirely.
  const src = readFileSync(join(ROOT_C, "js/physics/collide.js"), "utf8");
  const helpers = src.slice(src.indexOf("  const YAW_LO ="), src.indexOf("  // Both cars can be human"));
  const { bodyAngle } = vm.runInNewContext(
    helpers + "\n({ bodyAngle });", {}, { filename: absSrc("js/physics/collide.js") });
  for (const yawVis of [-Math.PI, -Math.PI / 2, 0, Math.PI / 2, Math.PI, NaN, Infinity]) {
    assert.equal(bodyAngle({ human: false, yawVis }), 0, "AI cosmetic yaw must not widen extents or rotate bodies");
  }
  assert.equal(bodyAngle({ human: true, yawVis: Math.PI / 2 }), Math.PI / 2);
  assert.match(src, /const ea = bodyAngle\(a\), eb = bodyAngle\(b\);/,
    "both cars must use the gated yaw angle for extents");
});

// ---------------------------------------------------------------------------
// The solver's two order dependencies
// ---------------------------------------------------------------------------
/* Relaxation here is Gauss-Seidel: every pair is resolved against state the
 * pairs before it have already moved. That makes the ORDER part of the answer,
 * and the file had two places where the order leaked into the result.
 */

test("reversing the bucket sweep visits exactly the same pairs", () => {
  // The safety property behind alternating the sweep: the direction may change
  // WHICH ORDER pairs are resolved in, and must not change WHICH PAIRS exist.
  // Mirrors _colForBucketPairs: within a bucket i<j, then that bucket against
  // its forward neighbour only, wrap included.
  const walk = (buckets, nB, fwd) => {
    const ids = Object.keys(buckets).map(Number).sort((p, q) => p - q);
    const seen = [];
    for (let k = 0; k < ids.length; k++) {
      const id = ids[fwd === false ? ids.length - 1 - k : k];
      const A = buckets[id] || [];
      for (let i = 0; i < A.length; i++) for (let j = i + 1; j < A.length; j++) seen.push([A[i], A[j]]);
      if (nB < 2) continue;
      const B = buckets[(id + 1) % nB] || [];
      for (let i = 0; i < A.length; i++) for (let j = 0; j < B.length; j++) seen.push([A[i], B[j]]);
    }
    return seen;
  };
  const buckets = { 0: ["a", "b"], 1: ["c"], 3: ["d", "e", "f"] };
  const nB = 4;
  const key = (ps) => ps.map((p) => p.slice().sort().join("-")).sort().join(",");
  const f = walk(buckets, nB, true), r = walk(buckets, nB, false);
  assert.equal(f.length, r.length, "a reversed sweep must not add or drop a pair");
  assert.equal(key(f), key(r), "same pair set, different order");
  // Guard the guard: the orders really are different, or this proves nothing.
  assert.notEqual(f.map((p) => p.join("-")).join(","), r.map((p) => p.join("-")).join(","));
});

// The real solver in a bare VM (the pileup test's fixture, below): a straight
// 6000 m lap, walls out of reach, every hook a recorder. `fx` is the pair spy:
// a closing contact fires collideFx exactly once per pair per step
// (firstPairFx), so the pairs it names are the pairs the sweep resolved.
function bucketSolver() {
  const fx = [];
  const ctx = vm.createContext({ PhysicsConsts, Math, Number, Object, WeakMap,
    Log: { info() {}, enabled: () => false }, Tracks: { wallAt: () => 100 },
    IncidentSim: { owns: () => false, notifyCar() {} }, DebrisWorld: { active: () => false, carImpact() {} } });
  for (const file of ["js/core/mat4.js", "js/physics/ai-start.js", "js/physics/ai-band.js", "js/physics/ai-drive.js", "js/physics/contact-geometry.js", "js/physics/collide.js"])
    vm.runInContext(readFileSync(join(ROOT_C, file), "utf8"), ctx, { filename: absSrc(file) });
  const L = 6000;
  const G = { track: { total: L }, player: null, netPlay: { owns: () => false }, PACE: 1, pace: { k: 1 }, raceT: 0,
    wrapS: (s) => (s % L + L) % L, worldFromTrack: (s, x) => ({ x, z: s }) };
  const solver = vm.runInContext("Collide", ctx).create(G, (a, b) => fx.push([a.id, b.id]));
  return { solver, fx, L };
}
// The broadphase's bucket width (collide.js LCAR_MAX: two yawed cars can span it).
const COL_W = 2 * Math.hypot(4.8 / 2, 2.0 / 2);

test("the bucket broadphase resolves every pair an all-pairs scan finds in contact", () => {
  // P1-06 / T4 row 9. Over twelve cars resolveCollisions walks arc buckets one
  // car-length wide: each bucket against itself and its FORWARD neighbour, the
  // wrap edge (nB-1 -> 0) included. A pair straddling a bucket edge is found
  // only through that neighbour, so this field puts a contact on every kind of
  // edge and compares what the real sweep resolved with an all-pairs reference.
  const { solver, fx, L } = bucketSolver();
  const nB = Math.floor(L / COL_W);
  const car = (id, prog, speed, more) => ({ id, prog, s: ((prog % L) + L) % L, x: 0, speed, human: false, ...more });
  const edge = (k) => k * COL_W;
  const field = [
    car("edgeRear", edge(100) - 1.2, 43), car("edgeFront", edge(100) + 1.3, 40),          // across an edge
    car("inRear", edge(200) + 0.5, 43), car("inFront", edge(200) + 3.5, 40),              // inside one bucket
    car("wrapRear", edge(nB) - 0.6, 43), car("lapped", edge(nB) + 1.9 + L, 40),           // the wrap edge, a lap ahead
    car("chaser", edge(300) - 1.1, 45), car("finisher", edge(300) + 1.2, 40, { finished: true }),   // a finisher still blocks
    car("sideL", edge(500) - 0.2, 42, { x: -0.75 }), car("sideR", edge(500) + 0.2, 40, { x: 0.75 }),   // wheel to wheel on an edge
    car("missRear", edge(700) - 2.6, 43), car("missFront", edge(700) + 2.5, 40),          // 5.1 m apart: no contact
  ];
  for (let i = 0; i < 8; i++) field.push(car("far" + i, 4000 + i * 200, 40));
  assert.ok(field.length > 12, "the bucket path runs only over twelve cars");
  const bucket = (c) => Math.floor((((c.prog % L) + L) % L) / COL_W) % nB;
  const by = Object.fromEntries(field.map((c) => [c.id, c]));
  // Anti-vacuity: the edge pairs really sit in different (adjacent) buckets.
  for (const [a, b] of [["edgeRear", "edgeFront"], ["chaser", "finisher"], ["sideL", "sideR"]])
    assert.equal(bucket(by[b]), bucket(by[a]) + 1, `${a}/${b} straddle a bucket edge`);
  assert.deepEqual([bucket(by.wrapRear), bucket(by.lapped)], [nB - 1, 0], "the wrap pair spans the nB-1 -> 0 edge");
  assert.equal(bucket(by.inRear), bucket(by.inFront), "the control pair shares one bucket");

  // All-pairs reference on the real narrowphase. pairContact reads the track the
  // first resolve hands it, so prime the solver on an empty field.
  solver.resolveCollisions([], DT);
  const key = (a, b) => [a, b].sort().join("+");
  const want = [];
  for (let i = 0; i < field.length; i++) for (let j = i + 1; j < field.length; j++)
    if (solver.pairContact(field[i], field[j])) want.push(key(field[i].id, field[j].id));
  assert.deepEqual(want.sort(), [key("chaser", "finisher"), key("edgeFront", "edgeRear"), key("inFront", "inRear"),
    key("lapped", "wrapRear"), key("sideL", "sideR")].sort(), "the reference sees exactly the five seeded contacts");

  solver.resolveCollisions(field, DT);
  assert.deepEqual(fx.map(([a, b]) => key(a, b)).sort(), want, "the bucket sweep resolved a different pair set than all-pairs");
});

test("both solver paths alternate the sweep direction pass by pass", () => {
  // Relaxation is Gauss-Seidel, so the sweep direction biases a chain. Both the
  // all-pairs branch (twelve cars or fewer) and the bucket branch reverse on odd
  // passes. A three-car chain spread over three buckets is the smallest case the
  // order shows in; its settled poses are frozen from the tree that alternates
  // (recorded 2026-12-17). Walking forward on every pass moves the middle car
  // by ~6 mm on either path, far outside the 1e-9 m tolerance.
  const run = (fillers) => {
    const { solver } = bucketSolver();
    const base = 100 * COL_W, mk = (id, p) => ({ id, prog: p, s: p, x: 0, speed: 40, human: false });
    const cars = [mk("a", base - 0.2), mk("b", base + 4.0), mk("c", base + 8.2)];
    for (let i = 0; i < fillers; i++) cars.push(mk("far" + i, 3000 + i * 200));
    solver.resolveCollisions(cars, DT);
    return cars.slice(0, 3).map((c) => c.prog);
  };
  const near = (got, want, what) => got.forEach((v, i) => assert.ok(Math.abs(v - want[i]) < 1e-9, `${what} car ${i}: ${v} vs ${want[i]}`));
  // The two paths settle the chain identically: same pairs, same alternation.
  const CHAIN = [519.3928285055996, 523.98295969408, 528.62421180032];
  near(run(0), CHAIN, "all-pairs");
  near(run(12), CHAIN, "buckets");
});

test("bump bounciness is taken from a pre-step speed, the impulse from the live one", () => {
  // bumpRestitution is a RAMP over closing speed (0 below 1 m/s, 0.1 from 3),
  // so its input being order-dependent made it order-dependent too: in a
  // concertina a car already bumped earlier in the same pass presented a
  // different closing speed to its next pair, and how bouncy your bump was
  // depended on who happened to be behind you.
  //
  // Only the COEFFICIENT moves to the snapshot. The impulse keeps the live
  // relative velocity because that is momentum — it has to see the state it is
  // actually correcting.
  const src = readFileSync(join(ROOT_C, "js/physics/collide.js"), "utf8");
  assert.match(src, /for \(let i = 0; i < ranked\.length; i\+\+\) \{ const c = ranked\[i\]; if \(!ownsPose\(c\)\) c\._preColSpd = c\._nOk \? c\._nSpd : c\.speed; \}/,
    "local contact bodies need the snapshot, and a net car's reference is its predicted speed");
  assert.match(src, /const e = CG\.bumpRestitution\(relV0 > 0 \? relV0 : relV\);/,
    "the coefficient must read the pre-step closing speed");
  assert.match(src, /const jImp = \(1 \+ e\) \* relV \/ iSum;/,
    "the impulse must keep the LIVE relative velocity — that is momentum");
});

test("the ramp is why the reference matters", () => {
  // If restitution were a constant, none of the above would be worth doing.
  // It is not: over the band a concertina actually lives in, a modest shift in
  // the reference speed changes the coefficient by a large fraction.
  const rest = (v) => (v <= 1 ? 0 : v >= 3 ? 0.1 : 0.1 * (v - 1) / 2);
  assert.ok(Math.abs(rest(1.2) - 0.01) < 1e-9, `e at 1.2 m/s is ${rest(1.2)}`);
  assert.ok(rest(2.4) > 3 * rest(1.2), "a 1.2 m/s shift in the reference more than triples e");
  assert.equal(rest(0.9), 0, "and below the resting threshold it vanishes entirely");
});

// Actual contact and replay modules with a straight track; no renderer or
// physics integration can mask a solver overwrite of a recorded trace.
function replayContactFixture(count = 2) {
  let incidents = 0, debris = 0, effects = 0, writebacks = 0;
  const ctx = vm.createContext({ PhysicsConsts,
    Log: { info() {}, warn() {}, debug() {}, enabled: () => false },
    IncidentSim: { owns: () => false, notifyCar: () => { incidents++; } },
    DebrisWorld: { active: () => true, carImpact: () => { debris++; } },
    Tracks: {
      wallAt: () => 2,
      sample: (_track, s, out) => { out.p = [0, 0, s]; out.t = [0, 0, 1]; out.r = [1, 0, 0]; out.hw = 3; return out; },
    },
  });
  // pose() now retires through CarFields (#7930 m8b); the fixture has to load the leaf.
  // The shove-hold reads WallEndFace.FACE_DROP at call time (#10143 m2: one home).
  for (const file of ["js/core/mat4.js", "js/race/pace-math.js", "js/physics/ai-start.js", "js/physics/ai-band.js", "js/physics/ai-drive.js", "js/physics/contact-geometry.js", "js/physics/collide.js", "js/physics/wall-end-face.js", "js/race/car-fields.js", "js/race/real-replay.js"]) {
    vm.runInContext(readFileSync(join(ROOT_C, file), "utf8"), ctx, { filename: absSrc(file) });
  }
  const cars = Array.from({ length: count }, (_, i) => ({ code: "C" + i, human: false }));
  const G = {
    track: { total: 1000 }, cars, player: cars[0], raceT: 0, state: "race", PACE: 1, pace: { k: Math.max(1, 0.05) },
    netPlay: { owns: () => false }, wrapS: (s) => ((s % 1000) + 1000) % 1000,
    worldFromTrack: (s, x) => { writebacks++; return { x, z: s }; },
  };
  const drivers = cars.map((c, i) => ({ num: i + 1, code: c.code }));
  const traces = { frame: "track", cars: {} };
  for (let i = 0; i < count; i++) {
    const p = i < 2 ? 100 + 3 * i : 200 + 20 * i, speed = i === 0 ? 40 : 20;
    traces.cars[i + 1] = { t: [0, 1, 2], prog: [p, p + speed, p + 2 * speed], x: [4, 4, 4] };
  }
  const replay = vm.runInContext("RealReplay", ctx).create(G, { photoState: { mode: false } });
  assert.equal(replay.start({ script: { drivers }, traces, seats: new Map(cars.map((c, i) => [c, drivers[i]])), follow: "C0" }), true);
  replay.seek(0.1);
  // The replay now holds two posed bodies apart (#12754); restore the recorded overlap these solver tests probe.
  cars[0].x = cars[1].x = 4;
  const create = (owner) => vm.runInContext("Collide", ctx).create(G, () => { effects++; }, owner);
  return { ctx, G, replay, create, counters: () => ({ incidents, debris, effects, writebacks }) };
}

test("replay-owned overlapping and pit-lane poses survive both collision solver paths unchanged", () => {
  for (const count of [2, 14]) {
    const f = replayContactFixture(count), solver = f.create((c) => f.replay.owns(c));
    // Also exercise the human/player writeback and oriented-contact route.
    f.G.player.human = true; f.G.player.yawVis = Math.PI / 2;
    const before = JSON.stringify(f.G.cars);
    for (let step = 0; step < 3; step++) { f.G.raceT += DT; solver.resolveCollisions(f.G.cars, DT); }
    assert.equal(JSON.stringify(f.G.cars), before, `the ${count}-car solver changed a recorded pose or contact state`);
    assert.deepEqual(f.counters(), { incidents: 0, debris: 0, effects: 0, writebacks: 0 });
    assert.equal(solver.pairContact(f.G.cars[0], f.G.cars[1]), null, "a recorded puppet is not a local contact body");
    f.replay.stop();
  }
});

test("a car acquired by replay ownership cannot be rewound by the prior driving sweep", () => {
  const f = replayContactFixture(); f.replay.stop();
  const owned = new Set(), solver = f.create((c) => owned.has(c));
  const [a, b] = f.G.cars;
  Object.assign(a, { prog: 100, s: 100, x: 0, speed: 240 });
  Object.assign(b, { prog: 106, s: 106, x: 0, speed: 240 });
  solver.resolveCollisions(f.G.cars, DT);   // remember disjoint driving poses
  owned.add(a); owned.add(b);
  Object.assign(a, { prog: 106, s: 106 }); Object.assign(b, { prog: 100, s: 100 });
  const before = JSON.stringify(f.G.cars);
  f.G.raceT += DT; solver.resolveCollisions(f.G.cars, DT);
  assert.equal(JSON.stringify(f.G.cars), before, "the sweep must not roll traced cars back to its time of impact");
  assert.deepEqual(f.counters(), { incidents: 0, debris: 0, effects: 0, writebacks: 0 });
});

test("ordinary cars still exchange speed, separate and respect barriers with no ownership callback", () => {
  const f = replayContactFixture(); f.replay.stop();
  const solver = f.create(), [a, b] = f.G.cars;
  const aSpeed = a.speed, bSpeed = b.speed, gap = b.prog - a.prog;
  solver.resolveCollisions(f.G.cars, DT);
  assert.ok(a.speed < aSpeed && b.speed > bSpeed, "ordinary rear-end momentum exchange still runs");
  assert.ok(b.prog - a.prog > gap, "ordinary overlapping cars still separate");
  assert.equal(a.x, 2); assert.equal(b.x, 2);
  assert.ok(f.counters().writebacks > 0, "ordinary corrected poses still reach world coordinates");
});

// THE SWEEP READS EACH CAR'S MOTION ONCE (hunt3 5-F4): the pair loop did a
// WeakMap get for all 231 pairs of a full field before its arc reject threw
// almost every one away. One snapshot per car per step, same visiting order.
test("the swept-contact pass looks each car's motion up once a step, not once a pair", () => {
  const f = replayContactFixture(22); f.replay.stop();
  const solver = f.create();
  f.G.cars.forEach((c, i) => Object.assign(c, { prog: 10 + i * 44, s: 10 + i * 44, x: 0, speed: 20, yawVis: 0 }));
  solver.resolveCollisions(f.G.cars, DT);   // remember every car's pose
  for (const c of f.G.cars) { c.prog += c.speed * DT; c.s += c.speed * DT; }
  f.G.raceT += DT;
  f.ctx.__gets = 0;
  vm.runInContext("globalThis.__get = WeakMap.prototype.get; WeakMap.prototype.get = function (k) { __gets++; return __get.call(this, k); };", f.ctx);
  try { solver.resolveCollisions(f.G.cars, DT); }
  finally { vm.runInContext("WeakMap.prototype.get = __get;", f.ctx); }
  assert.ok(f.ctx.__gets < 60, `${f.ctx.__gets} WeakMap lookups for one 22-car step`);
});

test("paused WATCH keeps overlapping traces and ignores manual recover in the real game update", async () => {
  await g.race("monza");
  g.apex.headless(true);
  // One virtual clock for every frame: the game clamps dt to >= 0 against its last stamp, so a stamp taken from
  // the wall clock after a long virtual advance can land BEHIND it, run no update, and leave paused puppets un-zeroed.
  let clock = g.sandbox.performance.now();
  const frame = () => g.pumpFrame(clock += 1000 / 60);
  const advanceLoop = () => { for (let i = 1; i <= 240; i++) frame(); };
  advanceLoop();
  const pause = () => g.G.els.pausebtn.onclick();
  const instantReplayButton = () => g.sandbox.document.getElementById("pm-replay");
  pause();
  assert.equal(instantReplayButton().hidden, false, "the actual solo loop offers instant replay after three seconds");
  g.sandbox.document.getElementById("pm-resume").onclick();
  evalRealRace(g.ctx);
  const Script = vm.runInContext("DataRealRaceScript", g.ctx), Teams = vm.runInContext("Teams", g.ctx);
  const Tracks = vm.runInContext("Tracks", g.ctx), Real = vm.runInContext("RealRace", g.ctx);
  const fixture = JSON.parse(readFileSync(join(ROOT_C, "tests/fixtures/openf1-baku-2026-race.json"), "utf8"));
  const script = Script.build(fixture, (name) => Teams.LIST.find((t) => t.name === name) || null, Tracks.LIST);
  script.cautions = [{ from: 1, to: 1, level: 3, tFrom: 0, tTo: 8, cause: "WATCH REGRESSION" }];
  const line = (p, speed, x) => ({ t: [0, 2, 8], prog: [p, p + 2 * speed, p + 8 * speed], x: [x, x, x] });
  Real.launch(script, { seat: "STR", watch: true, traces: { frame: "track", cars: {
    63: line(100, 40, 0), 16: line(103, 20, 0), 18: line(400, 30, 12),
  } } });
  await g.settle(() => g.G.track?.def?.id === "baku" && ["count", "race"].includes(g.G.state), 8000);
  g.step(2); g.apex.go();
  const replay = Real.replay();
  try {
    // The preceding solo RESUME arms UiExperience.resumeHolding: nominal frames
    // include its countdown, not just replay time. Wait for the actual clock,
    // bounded at six virtual seconds, before testing the competing replay door.
    for (let i = 0; i < 360 && replay.status().T <= 3; i++) frame();
    assert.ok(replay.status().T > 3, "WATCH has run long enough to expose a competing instant-replay ring");
    pause();
    assert.equal(instantReplayButton().hidden, true, "WATCH reserves pose ownership and hides the competing replay door");
    g.sandbox.document.getElementById("pm-resume").onclick();
    replay.seek(0.1); replay.setPaused(true);
    const watched = ["RUS", "LEC", "STR"].map((code) => g.G.cars.find((c) => c.code === code));
    assert.ok(watched.every((c) => replay.owns(c)), "the actual game director owns all three traced cars");
    assert.equal(g.G.player.code, "STR");
    const liveDirector = vm.runInContext("Director.live()", g.ctx);
    g.G.setCamMode(0, { persist: false });
    for (const flag of ["retired", "finished"]) {
      watched[2][flag] = true;
      frame();
      assert.equal(g.G.camMode, 0, "a finished/retired WATCH seat retains the viewer's camera");
      assert.equal(g.G.dbgCam, null, "live TV cannot override the recorded broadcast picture");
      assert.equal(liveDirector.status().cuts, 0);
      watched[2][flag] = false;
    }
    // The trace sits 12 m right, past Baku's wall here (no pit lane): WATCH keeps the body inside it (#12754).
    assert.ok(watched[2].x > 2 && watched[2].x < Tracks.wallAt(g.G.track, watched[2].s, 1), "the replay keeps a past-the-wall trace inside the barrier");
    // Pose fields the collider / RECOVER must not rewrite. Speed is intentionally
    // zeroed while paused so engine/rival audio hear a standing car (real-replay
    // tick); reposing resumes it from the trace — do not assert speed here.
    const poses = () => watched.map((c) => ({ prog: c.prog, s: c.s, x: c.x, px: c.px, pz: c.pz,
      lap: c.lap, penalty: c.penalty, tyreWear: c.tyreWear }));
    // One deterministic update first: a paused replay stands its traced cars (RealReplay's
    // paused tick zeroes their speed), and the wall-clock pumpFrame above may or may not
    // have stepped after the flags cleared — on a fast runner it often does not.
    // (Also settles the seek's pose if a loaded runner pumped camera frames with no physics step.)
    g.step(1);
    assert.ok(watched.every((c) => c.speed === 0), "a paused WATCH stands every traced car");
    const before = poses();
    assert.equal(g.G.raceT, 0.1, "the replay seek synchronizes the game's HUD clock");
    vm.runInContext('Input.remoteEvent("recover")', g.ctx);   // the same action as keyboard R / gamepad RECOVER
    g.step(3);
    assert.equal(replay.status().T, 0.1, "the replay remains paused");
    assert.equal(g.G.raceT, 0.1, "ordinary simulation steps cannot advance the paused replay's HUD clock");
    assert.ok(watched.every((c) => c.speed === 0), "paused WATCH stands the puppets for audio");
    assert.deepEqual(poses(), before, "neither the collider nor manual recovery may rewrite paused replay puppets");
    assert.ok(watched.every((c) => c.speed === 0), "paused WATCH keeps audio standing while the pose stays frozen");

    replay.follow("LEC");
    const p = g.G.player, penalty = p.penalty;
    const field = watched.filter((c) => !c.retired);
    const Sporting = vm.runInContext("SportingRegs", g.ctx), control = Sporting.createPassWatch();
    g.step(1);   // the recorded safety car remains fixed at the paused replay clock
    assert.equal(g.G.cautionLevel(), 3, "the recorded safety-car window owns WATCH flags");
    control.tick(p, field, 3, DT); g.step(1);   // establish STR ahead under the safety car
    p.prog = 500;   // a recorded overtake/seek discontinuity must never become a driving offence
    let charged = 0;
    for (let i = 0; i < 360; i++) {
      const ev = control.tick(p, field, 3, DT);
      if (ev?.type === "penalty") charged += ev.sec;
      g.step(1);
    }
    assert.equal(charged, 10, "the real sporting watcher charges this same overtake to an ordinary driver");
    assert.equal(p.penalty, penalty, "WATCH must never accrue a simulated safety-car overtake penalty");
  } finally { g.G.quitToMenu(); }
});

// #2164: a VS FRIEND rival is POSED from its owner's packets, so the straight
// rear-end path must treat it as immovable, exactly as orientedResponse does
// (invMass 0). It used to split the impulse by the human:human masses, give the
// local car half the change and write the other half onto the remote's speed —
// which the next packet discards — leaving the pair closing ("welded" push).
function netRearEnd(localBehind) {
  const f = replayContactFixture(); f.replay.stop();
  const solver = f.create(() => false);
  const [local, remote] = f.G.cars;
  f.G.netPlay = { owns: (c) => c === remote };
  for (const c of [local, remote]) Object.assign(c, { human: true, yawVis: 0, x: 0, contactT: 0 });
  const [rear, front] = localBehind ? [local, remote] : [remote, local];
  Object.assign(rear, { prog: 100, s: 100, speed: 50 });
  Object.assign(front, { prog: 104.6, s: 104.6, speed: 40 });
  solver.resolveCollisions([], DT);   // binds track / netPlay for pairContact
  const ct = solver.pairContact(local, remote);
  assert.ok(ct && !ct.oriented && !ct.sideContact, "the scenario must take the straight rear-end path");
  const remoteBefore = { speed: remote.speed, contactT: remote.contactT };
  const localV0 = local.speed;
  solver.resolveCollisions(f.G.cars, DT);
  const e = vm.runInContext("ContactGeometry", f.ctx).bumpRestitution(10);
  return { dv: local.speed - localV0, e, remote, remoteBefore };
}

test("a straight rear-end into a net-owned rival gives the local car the full (1+e)·relV", () => {
  const { dv, e, remote, remoteBefore } = netRearEnd(true);
  assert.ok(Math.abs(dv + (1 + e) * 10) < 1e-6, `local Δv ${dv.toFixed(3)} m/s, want ${(-(1 + e) * 10).toFixed(3)}`);
  assert.equal(remote.speed, remoteBefore.speed, "the remote car's speed belongs to its owner");
  assert.equal(remote.contactT, remoteBefore.contactT, "the remote car's contact flag belongs to its owner");
});

test("rear-ended by a net-owned rival, the local car is punted no further than the full correction", () => {
  const { dv, e, remote, remoteBefore } = netRearEnd(false);
  // The punt cap (ContactGeometry.humanPuntCap() = 8 at PACE 1) still bounds each
  // relaxation pass; an immovable rear car keeps closing after the first, so
  // the later passes top the local car up until the pair stops closing.
  const capV = 8;
  assert.ok(dv >= (1 + e) * capV - 1e-6 && dv <= (1 + e) * 10 + 1e-6,
    `local Δv ${dv.toFixed(3)} m/s, want within [${((1 + e) * capV).toFixed(2)}, ${((1 + e) * 10).toFixed(2)}]`);
  assert.equal(remote.speed, remoteBefore.speed);
  assert.equal(remote.contactT, remoteBefore.contactT);
});

// Live debugger hunt 2026-10-16: the rear-end block gated collideFx, the debris
// hook and IncidentSim.notifyCar on the LAST relaxation pass. The restitution
// impulse leaves the pair separating after pass 0, so relV > 0 was never true on
// the last pass: a human closing at 80 m/s on a stationary car fired no hit
// count, no shake and no incident candidate (hits 0, notifyCar never reached).
test("a heavy rear-end fires the contact FX and the incident candidate once", async () => {
  const A = g.apex;
  await straight(83, 0);
  const r = A.rivals([{ dProg: 40, dx: 0, speed: 0 }])[0];
  const c = g.G.cars[r], p = g.G.player;
  c.tierV = 0.01;   // a stopped car, so it is the player who arrives at ~300 km/h
  const before = A.incident().rejected.inactive + A.incident().rejected.belowThreshold + A.incident().seq;
  const hits0 = p.hits | 0;
  for (let i = 0; i < 90; i++) A.act({ steer: 0, throttle: false, brake: false }, DT, 1);
  const st = A.incident();
  A.headless(false);
  assert.ok(p.speed < 60 && c.speed > 20, `the shunt never happened (player ${p.speed.toFixed(1)}, AI ${c.speed.toFixed(1)})`);
  assert.equal((p.hits | 0) - hits0, 1, "one shunt is one hit on the player (collideFx fired once)");
  assert.ok(st.rejected.inactive + st.rejected.belowThreshold + st.seq > before, "IncidentSim.notifyCar was never reached by the shunt");
});

test("a three-car pileup notifies every distinct unordered pair once per solver step", () => {
  const car = (id, prog, speed) => ({ id, prog, s: prog, speed, x: 0, human: false });
  const cluster = () => [car("front", 103, 0), car("middle", 102, 10), car("rear", 101, 80)];
  const run = (n) => {
    const fx = [], incident = [], debris = [];
    const ctx = vm.createContext({ PhysicsConsts, Math, Number, Object, WeakMap,
      Log: { info() {}, enabled: () => false }, Tracks: { wallAt: () => 100 },
      IncidentSim: { owns: () => false, notifyCar: (a, b, v) => incident.push([a.id, b.id, v]) },
      DebrisWorld: { active: () => true, carImpact: (a, b, v) => debris.push([a.id, b.id, v]) } });
    for (const file of ["js/core/mat4.js", "js/physics/ai-start.js", "js/physics/ai-band.js", "js/physics/ai-drive.js", "js/physics/contact-geometry.js", "js/physics/collide.js"])
      vm.runInContext(readFileSync(join(ROOT_C, file), "utf8"), ctx, { filename: absSrc(file) });
    const cars = cluster().slice(0, n).concat(Array.from({ length: Math.max(0, n - 3) }, (_, i) => car("other" + i, 200 + i * 200, 40)));
    const G = { track: { total: 6000 }, player: null, netPlay: { owns: () => false }, PACE: 1, pace: { k: Math.max(1, 0.05) }, raceT: 0,
      wrapS: s => (s % 6000 + 6000) % 6000, worldFromTrack: (s, x) => ({ x, z: s }) };
    const solver = vm.runInContext("Collide", ctx).create(G, (a, b, v) => fx.push([a.id, b.id, v]));
    solver.resolveCollisions(cars, DT);
    const contacts = [["front", "middle", 10], ["front", "rear", 74.5], ["middle", "rear", 34.525]].slice(0, n === 2 ? 1 : 3);
    assert.deepEqual(incident, contacts, n + " cars: every closing edge survives");
    assert.deepEqual(debris, incident, "debris and incident hooks receive the same distinct contacts");
    assert.deepEqual(fx.map(e => e.slice(0, 2)), incident.map(e => e.slice(0, 2)), "FX fires once per pair across relaxation passes");
    G.raceT += DT; solver.resolveCollisions(cars, DT);
    // Frozen pre-fix numeric outputs: notification bookkeeping must not change
    // Gauss-Seidel solver order, correction, impulse or contact flags.
    const expected = n === 3
      ? [[106.54182889242384, 106.54182889242439], [102.02587503816994, 102.02587503817013], [97.43229606940622, 97.43229606940548]]
      : [[106.54185929479536, 106.54185929479499], [102.02568503807743, 102.0256850380778], [97.43245566712721, 97.43245566712721]];
    const speeds = [46.475, 23.48875, 20.03625];
    if (n > 2) cars.slice(0, 3).forEach((c, i) => assert.deepEqual([c.s, c.prog, c.x, c.speed, c.contactT], [...expected[i], 0, speeds[i], 0.22], "physics unchanged"));
    assert.equal(incident.length, contacts.length, "separating pairs do not gain extra notifications");
    // Reuse these same car identities in a later step: generation marks expire.
    cluster().slice(0, n).forEach((c, i) => Object.assign(cars[i], c));
    G.raceT += DT; solver.resolveCollisions(cars, DT);
    assert.deepEqual(incident.slice(contacts.length), incident.slice(0, contacts.length), "later contacts of the same pairs notify again");
  };
  run(2); run(3); run(22);   // two-car control, all-pairs and arc-bucket paths
});

// #12615: the rear-end branch gated DebrisWorld.carImpact on the first-pair fx
// flag alone, while its notifyCar and the oriented path also skip retired and
// net-owned cars. A rear-end bump into a wreck spawned debris; the same contact
// through orientedResponse did not. Both hooks now share one gate.
test("a rear-end into a retired or net-owned car fires no debris and no incident candidate", () => {
  const run = (mark) => {
    const fx = [], incident = [], debris = [];
    const ctx = vm.createContext({ PhysicsConsts, Math, Number, Object, WeakMap,
      Log: { info() {}, enabled: () => false }, Tracks: { wallAt: () => 100 },
      IncidentSim: { owns: () => false, notifyCar: (a, b, v) => incident.push([a.id, b.id, v]) },
      DebrisWorld: { active: () => true, carImpact: (a, b, v) => debris.push([a.id, b.id, v]) } });
    for (const file of ["js/core/mat4.js", "js/physics/ai-start.js", "js/physics/ai-band.js", "js/physics/ai-drive.js", "js/physics/contact-geometry.js", "js/physics/collide.js"])
      vm.runInContext(readFileSync(join(ROOT_C, file), "utf8"), ctx, { filename: absSrc(file) });
    const front = { id: "front", prog: 102, s: 102, speed: 0, x: 0, human: false };
    const rear = { id: "rear", prog: 101, s: 101, speed: 20, x: 0, human: false };
    let owned = null;
    if (mark === "retired") front.retired = true;
    if (mark === "net") owned = front;
    const G = { track: { total: 6000 }, player: null, netPlay: { owns: (c) => c === owned }, PACE: 1, pace: { k: 1 }, raceT: 0,
      wrapS: s => (s % 6000 + 6000) % 6000, worldFromTrack: (s, x) => ({ x, z: s }) };
    vm.runInContext("Collide", ctx).create(G, (a, b, v) => fx.push([a.id, b.id, v])).resolveCollisions([front, rear], DT);
    return { fx, incident, debris };
  };
  const live = run(null);
  assert.equal(live.debris.length, 1, "control: a live 20 m/s rear-end queues its debris");
  assert.equal(live.incident.length, 1, "control: and its incident candidate");
  for (const mark of ["retired", "net"]) {
    const r = run(mark);
    assert.equal(r.fx.length, 1, mark + ": the contact still fires its FX");
    assert.deepEqual(r.debris, [], mark + ": DebrisWorld.carImpact must not fire");
    assert.deepEqual(r.incident, [], mark + ": incidentSim.notifyCar must not fire");
  }
});

// #2565, live-verified 2026-10-16: an AI car hitting a PARKED human sheds almost
// all its closing speed in one tick while the human gains only the capped punt.
// That is deliberate (the AI behind pays its whole share, the human is never
// launched); this pins it so a "momentum fix" is a decision, not an accident.
test("an AI striker into a parked player: the AI pays the whole share, the player is not launched", async () => {
  const A = g.apex;
  await straight(0, 0);
  // 12 m back at 54 m/s: stopping takes ~66 m, so the strike is unavoidable. From 90 m the AI
  // now brakes for the parked car (AiDrive.queueReach, #2565) and never hits it.
  const r = A.rivals([{ dProg: -12, dx: 0, speed: 54 }])[0];
  const c = g.G.cars[r], p = g.G.player;
  c.tierV = 5;
  let worstDrop = 0, maxHuman = 0;
  for (let i = 0; i < 240; i++) {
    const s0 = c.speed;
    A.act({ steer: 0, throttle: false, brake: false }, DT, 1);
    worstDrop = Math.max(worstDrop, s0 - c.speed);
    maxHuman = Math.max(maxHuman, p.speed);
  }
  A.headless(false);
  assert.ok(worstDrop > 40, `the AI never hit the parked car (worst one-tick drop ${worstDrop.toFixed(1)} m/s)`);
  assert.ok(maxHuman < 10, `the parked player was launched to ${maxHuman.toFixed(1)} m/s`);
  assert.ok(Number.isFinite(c.speed) && Number.isFinite(p.speed), "non-finite speed after the strike");
});

// #5894 (clean-room audit A15): the human punt cap was applied per relaxation PASS, and
// resolveCollisions runs four, so an AI rear-ending the player at 50 vs 20 m/s gave
// +4.79 m/s against the 2.93 m/s cap. The cap now holds over the whole step.
test("an AI rear-end punts the player no further than the cap over all four passes", () => {
  const ctx = vm.createContext({ PhysicsConsts, Math, Number, Object, WeakMap, Log: { info() {}, enabled: () => false },
    Tracks: { wallAt: () => 100 }, IncidentSim: { owns: () => false, notifyCar() {} }, DebrisWorld: { active: () => false } });
  for (const file of ["js/core/mat4.js", "js/physics/ai-start.js", "js/physics/ai-band.js", "js/physics/ai-drive.js", "js/physics/contact-geometry.js", "js/physics/collide.js"])
    vm.runInContext(readFileSync(join(ROOT_C, file), "utf8"), ctx, { filename: absSrc(file) });
  const p = { id: "p", prog: 104.6, s: 104.6, speed: 20, x: 0, human: true, yawVis: 0 };
  const ai = { id: "ai", prog: 100, s: 100, speed: 50, x: 0, human: false };
  const G = { track: { total: 6000 }, player: p, netPlay: { owns: () => false }, PACE: 1, pace: { k: Math.max(1, 0.05) }, raceT: 0,
    wrapS: s => (s % 6000 + 6000) % 6000, worldFromTrack: (s, x) => ({ x, z: s }) };
  const solver = vm.runInContext("Collide", ctx).create(G, () => {});
  solver.resolveCollisions([], DT);   // binds track / netPlay for pairContact
  const ct = solver.pairContact(ai, p);
  assert.ok(ct && !ct.oriented && !ct.sideContact, "the scenario must take the straight rear-end path");
  const CG = vm.runInContext("ContactGeometry", ctx);
  const cap = ct.iB * (1 + CG.bumpRestitution(30)) * CG.humanPuntCap() / ct.iSum;   // the designed one-shove ceiling
  solver.resolveCollisions([ai, p], DT);
  const gain = p.speed - 20;
  assert.ok(gain > 0, "the player was punted");
  assert.ok(gain <= cap + 1e-9, `player gained ${gain.toFixed(2)} m/s in one step, cap ${cap.toFixed(2)}`);
  ai.speed = 50; p.speed = 20; ai.s = ai.prog = 100; p.s = p.prog = 104.6;
  G.raceT += DT; solver.resolveCollisions([ai, p], DT);
  assert.ok(p.speed - 20 <= cap + 1e-9, "the next step gets its own cap, no more");
});

// Clean-room fix 34: the cap above lived only on the straight rear-end path. A human yawed past
// ~20° takes the ORIENTED path, which applied the full impulse: +17.8 m/s in one step for a yawed
// player rear-ended at 70 m/s (measured on the pre-fix module). It now shares the per-step budget.
function miniSolver(G, cg) {
  const ctx = vm.createContext({ PhysicsConsts, Math, Number, Object, WeakMap, Log: { info() {}, enabled: () => false },
    Tracks: { wallAt: () => 100, postLimits() {} }, IncidentSim: { owns: () => false, notifyCar() {} }, DebrisWorld: { active: () => false } });
  for (const file of ["js/core/mat4.js", "js/physics/ai-start.js", "js/physics/ai-band.js", "js/physics/ai-drive.js"].concat(cg ? [] : ["js/physics/contact-geometry.js"]))
    vm.runInContext(readFileSync(join(ROOT_C, file), "utf8"), ctx, { filename: absSrc(file) });
  if (cg) ctx.ContactGeometry = cg(ctx);
  vm.runInContext(readFileSync(join(ROOT_C, "js/physics/collide.js"), "utf8"), ctx, { filename: absSrc("js/physics/collide.js") });
  return { ctx, solver: vm.runInContext("Collide", ctx).create(G, () => {}) };
}
const miniG = (p) => ({ track: { total: 6000 }, player: p, netPlay: { owns: () => false }, PACE: 1, pace: { k: Math.max(1, 0.05) }, raceT: 0,
  wrapS: s => (s % 6000 + 6000) % 6000, worldFromTrack: (s, x) => ({ x, z: s }) });

test("clean-room 34: a YAWED player rear-ended by an AI is punted no further than the cap", () => {
  let worst = 0, oriented = 0, cap = 0;
  for (const yaw of [0.4, 0.7, 1.0]) for (const dx of [-1, 0, 1]) for (const vA of [40, 70]) {
    const p = { id: "p", prog: 104, s: 104, speed: 20, x: dx, human: true, yawVis: yaw, vLat: 0, yawRateCur: 0 };
    const ai = { id: "ai", prog: 100, s: 100, speed: vA, x: 0, human: false, yawVis: 0 };
    const { ctx, solver } = miniSolver(miniG(p));
    solver.resolveCollisions([], DT);
    const ct = solver.pairContact(ai, p);
    if (!ct || !ct.oriented) continue;
    oriented++;
    const inv = vm.runInContext("AiDrive", ctx).humanInvMass(false);
    cap = Math.max(cap, inv * 1.1 * vm.runInContext("ContactGeometry", ctx).humanPuntCap() / (inv + 1));
    const v0 = Math.hypot(p.speed, p.vLat);
    solver.resolveCollisions([ai, p], DT);
    worst = Math.max(worst, Math.hypot(p.speed, p.vLat) - v0);
  }
  assert.ok(oriented >= 6, `the yawed scenarios must take the oriented path (${oriented})`);
  assert.ok(worst <= cap + 1e-6, `a yawed player gained ${worst.toFixed(2)} m/s in one step, cap ${cap.toFixed(2)}`);
});

// #11365 R1: pairContact's nest-edge `closing` gate read raw m/s against 0.5, so the SAME pace-relative approach
// (a human behind, nosed into an AI's rear corner) was a forced rear-end at PACE 1.34 and a side rub at 0.7.
test("#11365 R1: the rear/side call on a nest-edge approach is the same at every OVERALL SPEED", () => {
  const kinds = {};
  for (const k of [0.7, 1, 1.34]) for (const rel of [0.4, 0.6]) {
    const p = { id: "p", prog: 100, s: 100, speed: 40 * k + rel * k, x: 0, human: true, yawVis: 0 };
    const ai = { id: "ai", prog: 103, s: 103, speed: 40 * k, x: 1.7, human: false, yawVis: 0 };   // penLong 1.8, penLat 0.3
    const G = miniG(p); G.PACE = k; G.pace.k = k;
    const { solver } = miniSolver(G);
    solver.resolveCollisions([], DT);
    const ct = solver.pairContact(ai, p);
    assert.ok(ct && !ct.oriented, `k ${k}: an unyawed nest-edge contact`);
    (kinds[rel] ||= []).push(ct.sideContact);
  }
  assert.deepEqual(kinds[0.6], [false, false, false], "closing 0.6 m/s at PACE 1 is a rear-end at every PACE");
  assert.deepEqual(kinds[0.4], [true, true, true], "closing 0.4 m/s at PACE 1 is a side contact at every PACE");
});

// Clean-room fix 35: the post-contact wall clamp called wallLimits without the car's pre-shove
// pose, so a push just past the pit wall face read as "in the pit lane" and snapped the car
// there (an AI then drove the lane at 155 km/h with no pit state; 4 of 7 staged Bahrain setups).
test("clean-room 35: the post-contact wall clamp classifies each car from its pre-shove pose", () => {
  const seen = [];
  const p = { id: "p", prog: 100, s: 100, speed: 30, x: 0.4, human: true, yawVis: 0, vLat: 0, yawRateCur: 0 };
  const ai = { id: "ai", prog: 101, s: 101, speed: 30, x: 1.6, human: false, yawVis: 0 };
  const { solver } = miniSolver(miniG(p), (ctx) => {
    vm.runInContext(readFileSync(join(ROOT_C, "js/physics/contact-geometry.js"), "utf8").replace(/^const ContactGeometry\b/m, "var ContactGeometry"), ctx, { filename: absSrc("js/physics/contact-geometry.js") });
    const real = ctx.ContactGeometry;
    return Object.assign({}, real, { wallLimits(track, s, x, out, post, prev) {
      seen.push(prev ? { s: prev.s, x: prev.x } : null); return real.wallLimits(track, s, x, out, post, prev); } });
  });
  const pre = { p: { s: p.s, x: p.x }, ai: { s: ai.s, x: ai.x } };
  solver.resolveCollisions([ai, p], DT);
  assert.ok(p.x !== pre.p.x || ai.x !== pre.ai.x, "the pair was shoved apart");
  assert.equal(seen.length, 2, "one clamp per car");
  assert.ok(seen.every(Boolean), "every clamp got the pre-shove pose");
  assert.deepEqual(seen.map((v) => v.x).sort(), [pre.ai.x, pre.p.x].sort(), "the pose from BEFORE the contact, not after");
});

test("clean-room 39: parkedAhead never reports a car as its own hazard", () => {
  const { ctx } = miniSolver(miniG(null));
  const C = vm.runInContext("Collide", ctx), me = { s: 100, x: 0 }, other = { s: 150, x: 1 };
  assert.equal(C.parkedAhead(me, [me], 6000, 200), null, "a stopped AI is on the list it reads");
  assert.equal(C.parkedAhead(me, [me, other], 6000, 200), other);
});

// #7147: the side-rub scrub is a deceleration at the STANDARD scale, so the ground rate rides PACE.
// The same rub at two paces must cost the same fraction of vStd; at PACE 1 it is exactly rubDecel x dt.
test("side-rub scrub bleeds the same fraction of vStd at any PACE", () => {
  const rub = (pace) => {
    const ctx = vm.createContext({ PhysicsConsts, Math, Number, Object, WeakMap, Log: { info() {}, enabled: () => false },
      Tracks: { wallAt: () => 100, postLimits() {} }, IncidentSim: { owns: () => false, notifyCar() {} }, DebrisWorld: { active: () => false } });
    for (const file of ["js/core/mat4.js", "js/physics/ai-start.js", "js/physics/ai-band.js", "js/physics/ai-drive.js", "js/physics/contact-geometry.js", "js/physics/collide.js"])
      vm.runInContext(readFileSync(join(ROOT_C, file), "utf8"), ctx, { filename: absSrc(file) });
    const v0 = 40 * pace;
    const a = { id: "a", prog: 100, s: 100, speed: v0, x: 0, human: false };
    const b = { id: "b", prog: 100, s: 100, speed: v0, x: 1.2, human: false };
    const G = { track: { total: 6000 }, player: null, netPlay: { owns: () => false }, PACE: pace, pace: { k: Math.max(pace, 0.05) }, raceT: 0,
      wrapS: s => (s % 6000 + 6000) % 6000, worldFromTrack: (s, x) => ({ x, z: s }) };
    const solver = vm.runInContext("Collide", ctx).create(G, () => {});
    solver.resolveCollisions([a, b], DT);
    const CG = vm.runInContext("ContactGeometry", ctx);
    return { frac: (v0 - Math.min(a.speed, b.speed)) / v0, drop: v0 - Math.min(a.speed, b.speed), expect: CG.rubDecel(false) * DT };
  };
  const r1 = rub(1), r6 = rub(0.6);
  assert.ok(r1.drop > 0, "the rub scrubbed someone — wrong scenario");
  assert.ok(Math.abs(r1.drop - r1.expect) < 1e-12, "PACE 1 is rubDecel x dt");   // drop = v0 - v1 carries float noise
  assert.ok(Math.abs(r6.frac - r1.frac) < 1e-12, `notch 8 ${r6.frac} vs notch 14 ${r1.frac}`);
});

// Hunt 2026-12-12 H6: pairContact's shared _ct scratch is born with every field
// it will ever carry, so the first oriented/exact contact adds no property (no
// hidden-class transition mid-race). Key ORDER is the shape, so compare arrays.
test("the _ct contact scratch keeps one shape across a straight and an oriented contact", () => {
  const f = replayContactFixture(); f.replay.stop();
  const solver = f.create(() => false);
  const [a, b] = f.G.cars;
  solver.resolveCollisions([], DT);   // binds track / netPlay for pairContact
  Object.assign(a, { human: true, yawVis: 0, prog: 100, s: 100, x: 0, speed: 30, vLat: 0, yawRateCur: 0 });
  Object.assign(b, { human: true, yawVis: 0, prog: 100.4, s: 100.4, x: 1.5, speed: 30, vLat: 0, yawRateCur: 0 });
  const straight = solver.pairContact(a, b);
  assert.ok(straight && !straight.oriented, "an unyawed overlap is the closed-form contact");
  const keysBefore = Object.keys(straight);
  a.yawVis = 0.9;   // ≈ 52°, past the blend floor
  const yawed = solver.pairContact(a, b);
  assert.ok(yawed && yawed.oriented, "a spun car's overlap is the oriented/exact contact");
  assert.equal(yawed, straight, "one shared scratch");
  assert.ok(Number.isFinite(yawed.depth) && Number.isFinite(yawed.nx) && Number.isFinite(yawed.ny));
  assert.deepEqual(Object.keys(yawed), keysBefore, "an oriented contact added or reordered a _ct field");
});
