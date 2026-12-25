/* contact-side-effects-6743.test.mjs — #6743 (#6546 P5, P7, P8): what a car-car contact does
 * BESIDE the separation.
 * P5 — js/physics/collide.js side-rub branch: AiDrive.sideYieldsA can pick a STATIC car (a parked
 *      retirement, invMass 0) as the yielder; it took the scrub and the flag while the moving car
 *      rubbed along the wreck at full speed. The moving car must pay (the rear branch's if (iA)/if (iB)).
 * P7 — js/physics/debris-world.js CAR_SEV_MIN / WALL_SEV_MIN gated on a RAW m/s closing speed, so the
 *      same shunt spawned debris or not by OVERALL SPEED. One std closing → one decision at any PACE,
 *      and the shipped default pace decides exactly as before.
 * P8 — collide.js orientedResponse fired DebrisWorld.carImpact and incidentSim.notifyCar on every
 *      relaxation pass; they take the once-per-pair-per-step firstPairFx gate, as the unoriented path.
 * #9202 row 6 (Gardener #9195) — characterization pins: the gate decisions at PACE 1 and 1.5, a hair
 *      either side of each edge, held through the move of paceSev onto G.pace.k.
 * #14892 member 3 — the severity an ANGLED hit hands the crash simulation (js/physics/collide.js).
 * Run: node --test tests/unit/contact-side-effects-6743.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { absSrc } from "../helpers/abs-src.mjs";
import { PhysicsConsts } from "../helpers/physics-consts.mjs";
import { ROOT } from "../helpers/root.mjs";

const DT = 1 / 60;

function solver() {
  const calls = { carImpact: {}, notifyCar: {}, closing: [] };   // per pair key "ab"; closing: every notifyCar severity
  const bump = (m, a, b) => { const k = a.id + b.id; m[k] = (m[k] || 0) + 1; };
  const ctx = vm.createContext({ PhysicsConsts, Math, Number, Object, WeakMap,
    Log: { info() {}, enabled: () => false }, Tracks: { wallAt: () => 100 },
    IncidentSim: { owns: () => false, notifyCar(a, b, closing) { bump(calls.notifyCar, a, b); calls.closing.push(closing); } },
    DebrisWorld: { active: () => true, carImpact(a, b) { bump(calls.carImpact, a, b); } } });
  for (const file of ["js/core/mat4.js", "js/physics/ai-start.js", "js/physics/ai-band.js", "js/physics/ai-drive.js", "js/physics/contact-geometry.js", "js/physics/collide.js"])
    vm.runInContext(readFileSync(join(ROOT, file), "utf8"), ctx, { filename: absSrc(file) });
  const G = { track: { total: 6000 }, player: null, netPlay: { owns: () => false }, PACE: 1, pace: { k: Math.max(1, 0.05) }, raceT: 0,
    wrapS: (s) => (s % 6000 + 6000) % 6000, worldFromTrack: (s, x) => ({ x, z: s }) };
  const CG = vm.runInContext("ContactGeometry", ctx);
  return { calls, CG, s: vm.runInContext("Collide", ctx).create(G, () => {}) };
}

// ── P5 ──────────────────────────────────────────────────────────────────────
for (const order of ["wreck first", "mover first"]) {
  test(`P5: a moving AI rubbing a parked retirement alongside is scrubbed and flagged (${order})`, () => {
    const { s } = solver();
    // Level on arc (|dProg| < SIDE_LEVEL) with the wreck OUTSIDE, so sideYieldsA names it the yielder.
    const wreck = { id: "w", human: false, retired: true, yawVis: 0, prog: 99.8, s: 99.8, x: 1.2, speed: 0, vLat: 0, kTurn: 0 };
    const mover = { id: "m", human: false, yawVis: 0, prog: 100, s: 100, x: 0, speed: 40, vLat: 0, kTurn: 0 };
    const cars = order === "wreck first" ? [wreck, mover] : [mover, wreck];
    s.resolveCollisions([], DT);
    const ct = s.pairContact(cars[0], cars[1]);
    assert.ok(ct && !ct.oriented && ct.sideContact, "the scenario must be an unoriented side rub");
    s.resolveCollisions(cars, DT);
    assert.ok(mover.speed < 40, `the moving car kept ${mover.speed} m/s rubbing along a wreck (no scrub)`);
    assert.ok(mover.contactT > 0, "the moving car must carry the contact flag");
    assert.equal(wreck.speed, 0);
  });
}

// ── P8 ──────────────────────────────────────────────────────────────────────
test("P8: a yawed (oriented) strike in a squeeze queues debris and an incident candidate at most once per pair per step", () => {
  const { s, calls } = solver();
  // A spun player (yawVis 0.5 rad) sliding left into one AI while another presses from the right:
  // the third car re-injects closing on every relaxation pass (the base queued the pair 4 times).
  const cars = [
    { id: "p", human: true, isPlayer: true, yawVis: 0.5, prog: 100, s: 100, x: 0, speed: 50, vLat: -30, yawRateCur: 0, kTurn: 0 },
    { id: "o", human: false, yawVis: 0, prog: 100.3, s: 100.3, x: 1.4, speed: 20, vLat: 0, kTurn: 0 },
    { id: "q", human: false, yawVis: 0, prog: 100, s: 100, x: -1.4, speed: 40, vLat: 0, kTurn: 0 },
  ];
  s.resolveCollisions([], DT);
  const ct = s.pairContact(cars[0], cars[2]);
  assert.ok(ct && ct.oriented, "the player-vs-q contact must take the oriented path");
  s.resolveCollisions(cars, DT);
  const worst = (m) => Math.max(0, ...Object.values(m));
  assert.ok(worst(calls.carImpact) <= 1, `DebrisWorld.carImpact per pair in one step: ${JSON.stringify(calls.carImpact)}`);
  assert.ok(worst(calls.notifyCar) <= 1, `incidentSim.notifyCar per pair in one step: ${JSON.stringify(calls.notifyCar)}`);
  assert.equal(calls.carImpact.pq, 1, "the p-q strike must still queue its debris once");
  assert.equal(calls.notifyCar.pq, 1, "the p-q strike must still queue its incident candidate once");
});

test("P8: a pass that only depenetrates does not spend the hooks' slot: a later impulse pass still queues them once", () => {
  const { s, calls } = solver();
  // Found by sweep (pr-reviewer finding 1): q starts a metre ahead, so the p-q contact's first
  // pass is correction only and the impulse arrives on a later pass (the base queued it 3 times).
  const cars = [
    { id: "p", human: true, isPlayer: true, yawVis: 0.9, prog: 100, s: 100, x: 0, speed: 50, vLat: -30, yawRateCur: 0, kTurn: 0 },
    { id: "o", human: false, yawVis: 0, prog: 100.3, s: 100.3, x: 1.2, speed: 20, vLat: 0, kTurn: 0 },
    { id: "q", human: false, yawVis: 0, prog: 101, s: 101, x: -1.2, speed: 40, vLat: 0, kTurn: 0 },
  ];
  s.resolveCollisions(cars, DT);
  assert.equal(calls.notifyCar.pq, 1, `incidentSim.notifyCar for p-q: ${JSON.stringify(calls.notifyCar)}`);
  assert.equal(calls.carImpact.pq, 1, `DebrisWorld.carImpact for p-q: ${JSON.stringify(calls.carImpact)}`);
});

// ── #14892 member 3 ─────────────────────────────────────────────────────────
for (const [speed, yaw] of [[50, 0.5], [35, 0.5], [50, 0.9]]) {
  test(`#14892: a hit at ${yaw} rad and ${speed} m/s hands the incident sim its closing speed`, () => {
    const { s, calls } = solver();
    const cars = [
      { id: "p", human: true, isPlayer: true, yawVis: yaw, prog: 100, s: 100, x: 0, speed, vLat: 0, yawRateCur: 0, kTurn: 0 },
      { id: "q", human: false, yawVis: 0, prog: 103.5, s: 103.5, x: 1.2, speed: 20, vLat: 0, kTurn: 0 },
    ];
    s.resolveCollisions([], DT);
    const ct = s.pairContact(cars[0], cars[1]);
    assert.ok(ct && ct.oriented, "the contact must take the oriented path");
    // The relative velocity along the contact normal, from the inputs: neither car is rotating.
    const closing = Math.abs((speed * Math.cos(yaw) - 20) * ct.nx + speed * Math.sin(yaw) * ct.ny);
    assert.ok(closing > 5, `the cars must be closing: ${closing}`);
    s.resolveCollisions(cars, DT);
    assert.equal(calls.closing.length, 1);
    assert.ok(Math.abs(calls.closing[0] - closing) < 1e-6, `sent ${calls.closing[0]}, closing at ${closing}`);
  });
}

// ── P7 ──────────────────────────────────────────────────────────────────────
// G mirrors the live façade: PACE and pace.k = max(PACE, 0.05) (js/race/pace-math.js).
function debris(PACE) { return debrisG({ cars: [], PACE, pace: { k: Math.max(PACE, 0.05) } }); }
function debrisG(G) {
  const ctx = vm.createContext({ PhysicsConsts,
    URL, document: {}, location: { href: "http://localhost/index.html" },
    GameStore: { store: { raw: () => "0" } }, localStorage: { getItem: () => null }, requestIdleCallback() {},
    setTimeout: () => 0, clearTimeout() {}, Log: { warn() {}, info() {} },
  });
  vm.runInContext(readFileSync(join(ROOT, "js/core/mat4.js"), "utf8") + "; this.M4 = M4;", ctx, { filename: absSrc("js/core/mat4.js") });   // M4.rng32 binds at eval
  // The gates live with the pools (js/physics/debris-pools.js, LAZY_DEBRIS); W is DebrisWorld's façade, cut to what they read.
  vm.runInContext(readFileSync(join(ROOT, "js/physics/debris-pools.js"), "utf8"), ctx, { filename: absSrc("js/physics/debris-pools.js") });
  const P = vm.runInContext("DebrisPools", ctx).create({ G, RAPIER: null });
  return { carImpact: P.carImpact, wallImpact: P.wallImpact, status: P.stats };
}
const DEF_PACE = Math.pow(1.06, -3);   // the shipped OVERALL SPEED notch (PhysicsConsts.SEV_PACE_REF)
const car = (speed) => ({ s: 10, x: 0, speed, num: 1 });
const carQueued = (pace, stdClosing) => { const M = debris(pace); M.carImpact(car(0), car(0), stdClosing * pace / DEF_PACE); return M.status().queued; };
const wallQueued = (pace, stdSpeed) => { const M = debris(pace); M.wallImpact(car(stdSpeed * pace / DEF_PACE), 1, 0); return M.status().queued; };

for (const std of [2.5, 4]) {
  test(`P7: a car-car closing of ${std} m/s (default-pace scale) makes the same debris call at any OVERALL SPEED`, () => {
    const at = [0.5, DEF_PACE, 1.34].map((p) => carQueued(p, std));
    assert.deepEqual(at, [at[1], at[1], at[1]], `queued at PACE 0.5 / default / 1.34: ${at.join(" / ")}`);
    assert.equal(at[1], std >= 3 ? 1 : 0, "the default pace keeps the shipped CAR_SEV_MIN = 3 decision");
  });
}
for (const std of [15, 25]) {
  test(`P7: a wall scrape at ${std} m/s (default-pace scale) makes the same debris call at any OVERALL SPEED`, () => {
    const at = [0.5, DEF_PACE, 1.34].map((p) => wallQueued(p, std));
    assert.deepEqual(at, [at[1], at[1], at[1]], `queued at PACE 0.5 / default / 1.34: ${at.join(" / ")}`);
    assert.equal(at[1], std * 0.15 >= 3 ? 1 : 0, "the default pace keeps the shipped WALL_SEV_MIN = 3 decision");
  });
}

// #8343 row 1: WallClamp hands DebrisWorld the lateral speed into the wall (overrun / dt), not
// the step's overrun (scaled *60 there), so 30 / 60 / 120 Hz make the same debris call.
test("#8343: DebrisWorld.wallImpact reads a lateral speed: same debris at 30, 60 and 120 Hz", () => {
  const sev = (vIn) => { const M = debris(DEF_PACE); M.wallImpact(car(0), 1, vIn); return M.status().queued; };
  for (const lat of [2, 3.5, 6]) {
    const at = [30, 60, 120].map((hz) => { const dt = 1 / hz, xOver = lat * dt; return sev(xOver / dt); });
    assert.deepEqual(at, [at[1], at[1], at[1]], `lateral ${lat} m/s queued at 30/60/120 Hz: ${at.join(" / ")}`);
  }
  assert.deepEqual([2, 4].map(sev), [0, 1], "WALL_SEV_MIN = 3 still splits at the default pace, as overrun*60 did at 60 Hz");
});

// ── #9202 row 6: characterization pins for the debris severity scale ─────────
// sev = v * REF / max(PACE, 0.05), REF the notch-11 anchor. REL sits far above float rounding and
// far below any real hit, so these hold the pre-carve gate decisions, not a last-bit spelling.
const REL = 1e-9, SEV_MIN = 3;   // CAR_SEV_MIN = WALL_SEV_MIN = 3 (debris-pools.js)
const carAt = (G, closing) => { const M = debrisG(G); M.carImpact(car(0), car(0), closing); return M.status().queued; };
const wallAt = (G, vIn, speed) => { const M = debrisG(G); M.wallImpact(car(speed), 1, vIn); return M.status().queued; };
const liveG = (pace) => ({ cars: [], PACE: pace, pace: { k: Math.max(pace, 0.05) } });
for (const pace of [1, 1.5, DEF_PACE]) {
  const edge = SEV_MIN * pace / DEF_PACE;   // the raw m/s that scores exactly the gate at this pace
  test(`#9202 pin: PACE ${pace.toFixed(4)} car-car debris gate at ${edge.toFixed(4)} m/s closing`, () => {
    const G = liveG(pace);
    assert.deepEqual([carAt(G, edge * (1 + REL)), carAt(G, edge * (1 - REL))], [1, 0]);
    const vs = [2, 3, 3.5, 4, 5, 8, 20];
    assert.deepEqual(vs.map((v) => carAt(G, v)), vs.map((v) => (v * DEF_PACE / pace >= SEV_MIN ? 1 : 0)));
  });
  test(`#9202 pin: PACE ${pace.toFixed(4)} wall debris gate reads vIn + 0.15·|speed| against ${edge.toFixed(4)}`, () => {
    const G = liveG(pace);
    assert.deepEqual([wallAt(G, edge * (1 + REL), 0), wallAt(G, edge * (1 - REL), 0)], [1, 0], "vIn alone");
    assert.deepEqual([wallAt(G, 0, edge / 0.15 * (1 + REL)), wallAt(G, 0, edge / 0.15 * (1 - REL))], [1, 0], "ground speed alone");
    assert.equal(wallAt(G, 1, -(edge - 1) / 0.15 * (1 + REL)), 1, "|speed|: a reversing car scores its magnitude");
  });
}
test("#9202 pin: a bare VM G (no PACE, no pace) scores on the anchor: the identity", () => {
  const G = { cars: [] };
  assert.deepEqual([carAt(G, SEV_MIN * (1 + REL)), carAt(G, SEV_MIN * (1 - REL))], [1, 0]);
  assert.deepEqual([wallAt(G, SEV_MIN * (1 + REL), 0), wallAt(G, SEV_MIN * (1 - REL), 0)], [1, 0]);
});
