/* physics-rows-vm.test.mjs — five physics rows from the 2026-09-02 bug hunt
 * (round 2 "Not landed" → Physics), each replayed where it lives: four in the
 * Node VM (tools/lib/game-vm.cjs — the real js/game.js, no browser) and one in
 * the incident-gate style harness (js/physics/incident-sim.js whole, DebrisWorld
 * mocked). Every pin was red on the code before its fix (HEAD's file swapped
 * back in) and is green after; none moves physics-characterization-vm.
 *
 * Plus the 2026-09-04 drive-feel rows (turn-in triad, throttle ellipse,
 * downhill overspeed): source pins plus one behavioural probe each.
 * Plus the 2026-09-05 TLX M6 skid-stint premise (incidents off, |x|>8).
 *
 * Run: node --test tests/unit/physics-rows-vm.test.mjs   (npm run test:game-vm)
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { PhysicsConsts } from "../helpers/physics-consts.mjs";
import { ROOT } from "../helpers/root.mjs";

const require = createRequire(import.meta.url);
const { neutralMods, withMods } = require("./neutral-mods-vm.cjs");
const { createGame } = require("../../tools/lib/game-vm.cjs");

let g = null, PHYS0 = null;
// steerMode "touch" is inert until a test also makes Input report a coarse
// pointer — the other cases drive through setInput(), which bypasses it.
before(async () => { g = await createGame({ track: "monza", storage: { steerMode: "touch" } }); PHYS0 = { ...g.apex.tuning() }; });
// A second, lazily booted game with TYRE WEAR "real" (the harness pins it off,
// which closes the pit feature and makes the tyre's speed-cap term exactly 1):
// the pit-lane overtake scan, the tow and the worn-rubber top speed below.
let gw = null;
async function wearRace() {
  if (!gw) gw = await createGame({ track: "monza", carMeshes: false, storage: { tyreWear: "real" } });
  await gw.race("monza", "day", "dry");
  const G = gw.G, p = G.player;
  for (const c of G.cars) if (c !== p) c.retired = true;   // out of every scan until a test un-retires its rival
  return { h: gw, G, p, a: gw.apex, L: G.track.total, ai: G.cars.find((c) => !c.human) };
}
after(() => { if (g) g.close(); if (gw) gw.close(); });

async function startRace() {
  g.apex.setPhysics(PHYS0); g.apex.headless(false);
  await g.race("monza", "day", "dry");
}

// ---------------------------------------------------------------------------
// Row 1 — js/physics/incident-sim.js `_lapCross`: a lap counted under a takeover
// mirrors updateCar's crossing for the player's sector clock, and the lap it
// starts stays incident-invalid (the clock froze while Rapier drove).
// ---------------------------------------------------------------------------
test("a lap counted under a takeover resets the player's sector clock and keeps the new lap invalid", () => {
  const SRC = readFileSync(join(ROOT, "js/physics/incident-sim.js"), "utf8");
  const pose = { x: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, vx: 30, vz: 0, sleeping: false };
  const DebrisWorld = {
    active: () => true, rapierReady: () => true, worldGen: () => 1,
    promoteCarDynamic: () => true, demoteCarKinematic: () => {}, carBodyPose: () => pose,
  };
  const ctx = vm.createContext({ PhysicsConsts,
    Math, JSON, Object, Array, String, Number, Map, Set, Uint8Array, isNaN, isFinite, console,
    DebrisWorld, Tracks: { sample: () => {}, wallAt: () => 8 },
  });
  seedLog(ctx);
  vm.runInContext(readFileSync(join(ROOT, "js/core/mat4.js"), "utf8"), ctx, { filename: absSrc("js/core/mat4.js") });
  for (const file of ["js/physics/ai-start.js", "js/physics/ai-band.js", "js/physics/ai-drive.js", "js/physics/contact-geometry.js"])
    vm.runInContext(readFileSync(join(ROOT, file), "utf8"), ctx, { filename: absSrc(file) });
  vm.runInContext(readFileSync(join(ROOT, "js/race/race-control.js"), "utf8"), ctx, { filename: absSrc("js/race/race-control.js") });
  vm.runInContext(SRC, ctx, { filename: absSrc("js/physics/incident-sim.js") });
  const IncidentSim = vm.runInContext("IncidentSim", ctx);
  const mk = (s) => ({ px: 0, pz: 0, head: 0, speed: 40, s, x: 0, vLat: 0, yawRateCur: 0, prog: s,
                       lap: 3, lapTime: 80, finished: false, retired: false, human: true, isPlayer: true, local: true });
  const cars = [mk(4990), { ...mk(4993), human: false, isPlayer: false, local: false }];
  let footS = 4990;   // where trackFrom pins the Rapier body: before the line, then past it
  const G = { cars, player: cars[0], track: { total: 5000 }, PACE: 1, pace: { k: Math.max(1, 0.05) }, vTop: () => 72, lapsTarget: 10, raceT: 100,
              sectorIdx: 2, sectorStartT: 55,   // the player was in S3, split clock running
              worldFromTrack: () => ({ x: 0, z: 0 }),
              rescuePlayer: () => {}, smp: {} };
  const sim = IncidentSim.create(G, null, { trackFrom: () => ({ s: footS, x: 0 }) });
  sim.setFlags({ r2Airborne: true, r3Contact: false, c1Pileup: false });
  sim.notifyCar(cars[0], cars[1], 30);
  sim.preStep(1 / 60);
  assert.equal(sim.status().owned, 2, "both cars under the takeover window");
  assert.equal(cars[0].incidentInvalidLap, true, "promote invalidates the lap in progress");
  footS = 12;   // Rapier carried the player over s = 0
  sim.postStep(1 / 60);
  assert.equal(cars[0].lap, 4, "the crossing counted the lap");
  assert.equal(cars[0].lapTime, 0, "and zeroed the lap clock, as updateCar's crossing does");
  assert.equal(G.sectorIdx, 0, "sector clock re-armed at S1 for the player");
  assert.equal(G.sectorStartT, 0, "sectorStartT reset with the lap clock (was timed from the stale S3 entry)");
  // Decision, pinned: the lap begun under Rapier keeps the flag. updateCar
  // early-outs an owned car before `lapTime += dt`, so its clock is short —
  // clearing at handback would let it become a PB or the stored ghost.
  assert.equal(cars[0].incidentInvalidLap, true, "the lap begun under the takeover stays invalid");
});

// ---------------------------------------------------------------------------
// Row 2 — js/game.js `stoppedOnTrack`: the rescue's throttle gate is the
// DRIVER's pedal. On touch/tilt onThrottle is autoThrottle() (always true), so
// a phone player parked or boxed in a pile-up was teleported to x = 0 after 3 s.
// ---------------------------------------------------------------------------
test("touch auto-throttle never counts as a driver asking for a rescue; a pressed pedal still does", async () => {
  await startRace();
  const a = g.apex, I = g.sandbox.Input, p = g.G.player;
  const keep = { touchDrivingControls: I.touchDrivingControls, throttle: I.throttle, braking: I.braking };
  try {
    // A phone: coarse pointer + steerMode "touch" (seeded) → autoThrottle() true.
    I.touchDrivingControls = () => true; I.throttle = () => false; I.braking = () => false;
    a.clearInput();                       // live Input path, not a scripted input
    // The pace floor keeps the auto-throttled car under the 3 m/s gate for
    // longer than the 3 s rescue window (vmax = 72 * 0.05 = 3.6 m/s), which is
    // the boxed-in/pile-up shape without needing a pack to hold the car.
    a.setPhysics({ pace: 0.05 });
    a.jump(0.0, 0, 0); g.G.raceT = 10;
    let vMax = 0;
    for (let i = 0; i < 300; i++) { a.step(1 / 60, 1); vMax = Math.max(vMax, p.speed); }
    assert.ok(vMax < 3, `the scenario held the car under the rescue gate (peak ${vMax.toFixed(2)} m/s)`);
    assert.equal(p.rescueLastT, null, "auto gas is not a driver asking: no rescue fired in 5 s");
    // Positive control — the wedged-against-a-wall promise: the same car with
    // the driver's pedal DOWN is rescued. Pinned at a standstill, like Row 2b:
    // since #6546 P3 the stopped gate reads vStd (stopped FOR ITS PACE), and at
    // pace 0.05 a free car crawling at 0.3 m/s is already 6 m/s of pace-normal
    // speed — pulling away, not going nowhere. contactT > 0 shuts the touch
    // auto-gas branch, so only the pressed pedal can be what asks.
    I.throttle = () => true;
    a.jump(0.0, 0, 0); p.rescueT = 0;
    for (let i = 0; i < 300; i++) { p.speed = 0; p.contactT = 0.22; a.step(1 / 60, 1); }
    assert.ok(p.rescueLastT != null, "a pressed pedal on a car going nowhere still rescues");
  } finally {
    Object.assign(I, keep);
    p.contactT = 0;
    a.setPhysics(PHYS0);
  }
});

// ---------------------------------------------------------------------------
// Row 2b — and the other half of that gate. In TOUCH steering the GAS button is
// hidden (auto-throttle supplies the pedal), so there is no key, button or pad
// for Input.throttle() to read: gating purely on the driver's pedal made this
// rescue unreachable on exactly the devices whose players cannot press one, and
// it is the ONLY rescue covering a car wedged at |x| < hw where beached,
// wrongWay and wallT all stay false. Auto gas IS the driver asking there.
// ---------------------------------------------------------------------------
test("touch steering has no pedal to release, so auto gas rescues a wedged car — but never a car rubbing in a pack", async () => {
  await startRace();
  const a = g.apex, I = g.sandbox.Input, p = g.G.player;
  const keep = { touchDrivingControls: I.touchDrivingControls, throttle: I.throttle, braking: I.braking };
  try {
    I.touchDrivingControls = () => true; I.throttle = () => false; I.braking = () => false;
    a.clearInput();
    a.setPhysics(PHYS0);                  // full pace: vStd(speed) is speed
    // WEDGED: pinned by geometry the longitudinal model cannot represent, so the
    // car is held at a standstill while auto-throttle asks it to go. wallT stays
    // 0 (the driver is not steering into the barrier) and |x| < hw, which is
    // precisely the hole the other three stuck clauses leave open.
    a.jump(0.0, 0, 0); g.G.raceT = 10; p.rescueT = 0; p.rescueLastT = null;
    p.contactT = 0;
    for (let i = 0; i < 300; i++) { p.speed = 0; a.step(1 / 60, 1); }
    assert.ok(p.rescueLastT != null,
      "a touch-steer player wedged with auto gas on is rescued — there is no pedal for them to press");

    // RUBBING IN A PACK: same standstill, same auto gas, but in contact with
    // another car. That is a pile-up shuffle, not a wedge, and teleporting the
    // player out of it to x = 0 is the behaviour the original row removed.
    a.jump(0.0, 0, 0); p.rescueT = 0; p.rescueLastT = null;
    for (let i = 0; i < 300; i++) { p.speed = 0; p.contactT = 0.22; a.step(1 / 60, 1); }
    assert.equal(p.rescueLastT, null,
      "a car rubbing another car is shuffling in traffic, not wedged: no rescue");
  } finally {
    Object.assign(I, keep);
    p.contactT = 0;
    a.setPhysics(PHYS0);
  }
});

// ---------------------------------------------------------------------------
// Row 4 — js/game.js overtake proximity: the car ahead ON THE ROAD (docs/
// PHYSICS.md "within OT_GAP of the car ahead"), not ranked[rank-2]. Since the
// 2026 Overtake rule (B7.2.3(c), js/race/overtake-mode.js) that proximity is
// judged AT THE DETECTION LINE and the allowance is granted at the timing line.
// ---------------------------------------------------------------------------
test("overtake is earned on the car ahead on the road at the detection line: a backmarker 0.55 s ahead earns it, a finished car ahead in classification does not", async () => {
  await startRace();
  const a = g.apex, p = g.G.player, L = g.G.track.total;
  const det = 0.828;   // monza's otDetectFrac (entry T11; no scenery shift)
  const before = (m) => det - m / L;
  a.jump(before(40), 55, 0); a.setInput({ steer: 0, throttle: true });
  for (let i = 0; i < 5; i++) a.step(1 / 60, 1);
  const [ri] = a.rivals([{ dProg: 30, dx: 0, speed: 55 }]);
  const r = g.G.cars[ri];
  // rivals() queues the whole live field just up the road: only r may decide the earn.
  const rest = g.G.cars.filter((c) => c !== p && c !== r);
  for (const c of rest) c.retired = true;
  // The player LEADS on lap 3; the rival is a lap down, 30 m ahead on the road.
  p.lap = 3; p.prog = 3 * L + p.s;
  r.lap = 2; r.prog = p.prog + 30 - L;
  for (let i = 0; i < 120 && !(p.s > det * L + 2); i++) a.step(1 / 60, 1);
  assert.ok(p.s > det * L, `the player crossed the detection line (s=${p.s.toFixed(0)} of ${(det * L).toFixed(0)})`);
  assert.equal(p.rank, 1, "the player leads the classification");
  assert.ok(g.G.otEnabled(), "race-wide overtake gate open (leader past lap 1)");
  assert.equal(p.otEarned, true, "a backmarker ~0.55 s ahead on the road at the detection line earns OVERTAKE for the leader");
  assert.equal(p.otArmed, false, "not usable yet: the allowance is granted at the timing line");
  // The timing line: the lap counter ticks and the allowance lands.
  p.lap = 4; p.prog += L; r.prog += L;
  a.step(1 / 60, 1);
  assert.ok(Math.abs(p.otE - 0.125) < 1e-9, `0.5 MJ = 0.125 of the 4 MJ battery unit granted (otE=${p.otE})`);
  assert.equal(p.otArmed, true, "and armed for the lap");
  assert.equal(p.otEarned, false, "the earn is spent by the grant");

  // Same rival, now the car directly ahead in classification AND on the road —
  // but finished and stopped. Nothing to attack, so nothing is earned. Parked
  // 60 m on: the run-up is 42 m, so it is still ~0.3 s ahead at the line (at
  // 30 m the player had to shunt it over the line to keep it ahead).
  a.jump(before(40), 55, 0);
  p.lap = 4; p.prog = 4 * L + p.s;
  r.prog = p.prog + 60; r.lap = 4; r.finished = true; r.speed = 0;
  for (let i = 0; i < 120 && !(p.s > det * L + 2); i++) a.step(1 / 60, 1);
  assert.ok(p.s > det * L, "crossed the detection line again");
  assert.equal(r.rank, 1, "the finished car is one place up");
  assert.equal(p.otEarned, false, "a finished car ahead does not earn OVERTAKE");
  for (const c of rest) c.retired = false;
  a.clearInput();
});

// verify-physics #2 (2026-10-04): an AI car advanced its arc at speed·dt
// whatever its lateral offset, so the outside of a bend was free distance and
// the inside bought nothing; the player's trackFrom charges ground ÷ h, the
// Frenet stretch. Now the AI pays it too (an AI-only geometry read). h is
// recomputed here from Tracks.sample exactly as game.js frenetH does (±H_D).
test("an AI car advances its arc at speed·dt ÷ the Frenet stretch: no free distance round the outside", async () => {
  await startRace();
  const a = g.apex, G = g.G, T = g.sandbox.Tracks;
  const H_D = Number(readFileSync(join(ROOT, "js/game.js"), "utf8").match(/const H_D = ([0-9.]+);/)[1]);
  const A = { p: [0, 0, 0], t: [0, 0, 1], r: [1, 0, 0] }, B = { p: [0, 0, 0], t: [0, 0, 1], r: [1, 0, 0] };
  const fH = (s, x) => {
    const L = G.track.total, w = (v) => ((v % L) + L) % L;
    T.sample(G.track, w(s - H_D), A); T.sample(G.track, w(s + H_D), B);
    const cx = B.p[0] - A.p[0], cz = B.p[2] - A.p[2];
    return Math.hypot(cx + (B.r[0] - A.r[0]) * x, cz + (B.r[2] - A.r[2]) * x) / Math.hypot(cx, cz);
  };
  a.go(); a.jump(0.5, 0, 0);   // the player well away from T1
  const ai = G.cars.find((c) => !c.human);
  for (const c of G.cars) if (!c.human && c !== ai) c.retired = true;
  // Probe at T1's apex, found from the geometry: a hard-coded s on the entry
  // flank went flat when #2824 de-kinked the Rettifilo entry (h 1.03 -> 1.01).
  let sT1 = 480;
  for (let s = 480; s <= 640; s += 0.5) if (fH(s, -4) > fH(sT1, -4)) sT1 = s;
  const rows = [];
  for (const x of [-4, 4]) {   // monza T1 is a right-hander: -x is the OUTSIDE
    ai.s = sT1; ai.prog = 5000 + ai.s; ai.x = x; ai.speed = 25; ai._prevS = ai.s;
    const p0 = ai.prog, s0 = ai.s;
    a.step(1 / 60, 1);
    const h = fH(s0, ai.x);
    rows.push({ x, h, ds: ai.prog - p0, ratio: (ai.prog - p0) * h / (ai.speed / 60) });
  }
  retireReset();
  const [outside, inside] = rows;
  assert.ok(outside.h > 1.02 && inside.h < 0.98, `anti-vacuity: a bend (h ${outside.h.toFixed(4)} / ${inside.h.toFixed(4)})`);
  for (const r of rows) assert.ok(Math.abs(r.ratio - 1) < 1e-6, `x ${r.x}: arc·h / ground = ${r.ratio}`);
  assert.ok(outside.ds < inside.ds, `the outside line covers less arc per metre (${outside.ds.toFixed(4)} vs ${inside.ds.toFixed(4)})`);
  function retireReset() { for (const c of G.cars) c.retired = false; }
});

// verify-physics #15: a car in the PIT LANE (or retired) is not the car ahead
// ON THE ROAD. The default detection line (0.9 of the lap) is often where pit
// entry is, so diving into the pits within 1 s of a rival handed them the
// allowance. Behavioural: the REAL detection scan (Collide.scanOtAhead with
// game.js's _otSkipLane), observed through a pass-through spy, run for the
// player with a rival 15 m up the road — on the road (the control), in its box
// and on the lane (PitLane.inLane), and retired. A held allowance (otE > 0)
// makes updateCar run the scan anywhere, so the pose sits mid pit window,
// where PitLane.update keeps a hand-set lane/box state instead of clearing it
// (which it does outside the window — why this used to be a source pin).
// The wear-on boot (wearRace): the pit feature is closed with TYRE WEAR off.
test("the overtake scan skips pit-lane and retired cars", async () => {
  const { h, G, p, a, L, ai } = await wearRace();
  const C = h.sandbox.Collide, pit = G.track.pit;
  assert.ok(pit && !pit.painted, "anti-vacuity: monza has a pit window");
  const sMid = pit.sIn < pit.sOut ? (pit.sIn + pit.sOut) / 2 : ((pit.sIn + pit.sOut + L) / 2) % L;
  const orig = C.scanOtAhead, seen = [];
  C.scanOtAhead = function (c, ...rest) { const o = orig.call(this, c, ...rest); if (c === p) seen.push(o.ahead); return o; };
  const run = (mode) => {
    a.jump(((sMid - 15) % L + L) % L / L, 30, 0);
    a.setInput({ throttle: true, steer: 0 });
    Object.assign(ai, { retired: false, pitState: "none", pitArmed: false, pitT: 0 });
    ai.s = (p.s + 15) % L; ai.prog = p.prog + 15; ai.x = p.x; ai.speed = 30; ai._prevS = ai.s;
    if (mode === "box" || mode === "lane") Object.assign(ai, { pitState: mode, pitArmed: true, pitT: 100, pitFitted: false });
    if (mode === "retired") ai.retired = true;
    const lane = G.pits.inLane(ai);
    p.otE = 1;   // a held allowance: the scan runs whatever the detection line says
    seen.length = 0;
    h.step(1);
    return { lane, scans: seen.length, aheadIsRival: seen.length > 0 && seen[seen.length - 1] === ai };
  };
  try {
    const road = run("road");
    assert.equal(road.scans, 1, "anti-vacuity: the player's detection scan ran");
    assert.equal(road.lane, false);
    assert.equal(road.aheadIsRival, true, "control: a rival 15 m up the ROAD is the car ahead");
    for (const mode of ["box", "lane"]) {
      const r = run(mode);
      assert.equal(r.lane, true, `anti-vacuity: the rival reads as in the pit lane (${mode})`);
      assert.equal(r.scans, 1, `the scan ran (${mode})`);
      assert.equal(r.aheadIsRival, false, `a rival in the pit lane (${mode}) is not the car ahead on the road`);
    }
    const ret = run("retired");
    assert.equal(ret.scans, 1, "the scan ran (retired)");
    assert.equal(ret.aheadIsRival, false, "a retired rival is not the car ahead");
  } finally { C.scanOtAhead = orig; a.clearInput(); }
});

// ---------------------------------------------------------------------------
// Row 5 — js/game.js slip angles in reverse: slip is measured against |vx|.
// atan2(vLat, -4) put both axles on the tanh plateau with a sign that flipped
// on vLat ≈ 0 — a steady slide on a straight reverse with the wheel centred.
// ---------------------------------------------------------------------------
test("a straight reverse crawl with the wheel centred has no lateral response", async () => {
  await startRace();
  const a = g.apex, p = g.G.player;
  a.jump(0.02, 0, 0);                        // Monza start straight
  a.setInput({ steer: 0, brake: true });     // brake at a stop = reverse crawl
  for (let i = 0; i < 180; i++) a.step(1 / 60, 1);
  a.clearInput();
  assert.ok(p.speed < -4, `crawling in reverse (${p.speed.toFixed(2)} m/s)`);
  // Measured on the old code: vLat 0.149 m/s, yawRate 0.037 rad/s, both steady.
  assert.ok(Math.abs(p.vLat || 0) < 0.02, `no lateral slip with zero steer on a straight (vLat ${(p.vLat || 0).toFixed(3)})`);
  assert.ok(Math.abs(p.yawRateCur || 0) < 0.01, `no yaw with zero steer on a straight (yawRate ${(p.yawRateCur || 0).toFixed(3)})`);
});

// ---------------------------------------------------------------------------
// Row 3 — direction of the road's crossfall matters for grip demand and drift.
test("AI look-ahead keeps the sign of bank relative to turn direction", async () => {
  await startRace();
  const a = g.apex, T = g.sandbox.Tracks, AD = g.sandbox.AiDrive;
  const keepBank = T.bankAngle, keepGrip = AD.bankGrip;
  const seen = [];
  try {
    T.bankAngle = (track, s) => -0.35 * Math.sign(T.curvature(track, s));
    AD.bankGrip = (b) => { seen.push(b); return keepGrip(b); };
    for (const c of g.G.cars) c._lk = null;
    a.jump(0, 50, 0);
    a.step(1 / 60, 1);
  } finally {
    T.bankAngle = keepBank; AD.bankGrip = keepGrip;
  }
  assert.equal(Math.min(...seen), -0.35, "adverse banks reach the speed planner");
  assert.ok(seen.every(b => b <= 0), "a high inside edge never raises the corner speed budget");
});

test("mirroring crossfall reverses the player side force", async () => {
  const sideSpeed = async roll => {
    await startRace();
    const a = g.apex, T = g.sandbox.Tracks, sample = T.banking;
    try {
      T.banking = (_track, _s, x, out = {}) => {
        out.roll = roll; out.dy = x * Math.tan(roll); return out;
      };
      a.jump(0.02, 40, 0);
      a.setInput({ steer: 0, throttle: false });
      a.step(1 / 60, 1);
      return g.G.player.vLat;
    } finally { T.banking = sample; a.clearInput(); }
  };
  const left = await sideSpeed(0.1), flat = await sideSpeed(0), right = await sideSpeed(-0.1);
  assert.ok(left < flat - 0.01 && right > flat + 0.01, `vLat left/flat/right: ${left}, ${flat}, ${right}`);
});

test("rising and falling lane edges produce opposite longitudinal gravity", async () => {
  const laneSpeed = async edgeGrade => {
    await startRace();
    const a = g.apex, T = g.sandbox.Tracks, original = T.banking;
    a.jump(0.02, 40, 2);
    const start = g.G.player.s;
    try {
      T.banking = (_track, s, x, out = {}) => {
        out.dy = x * (s - start) * edgeGrade;
        out.roll = Math.atan((s - start) * edgeGrade);
        return out;
      };
      a.setInput({ steer: 0, throttle: false });
      a.step(1 / 60, 1);
      return g.G.player.speed;
    } finally { T.banking = original; a.clearInput(); }
  };
  const uphill = await laneSpeed(0.02), flat = await laneSpeed(0), downhill = await laneSpeed(-0.02);
  assert.ok(uphill < flat && downhill > flat, `speed up/flat/down: ${uphill}, ${flat}, ${downhill}`);
});

// ---------------------------------------------------------------------------
// Drive-feel 2026-09-04 — turn-in triad, throttle ellipse, downhill overspeed.
// Source pins fail closed if someone restores 0.89 / 0.7 / vmax-faded axFrac /
// the confiscating min(vmax*1.06) assign. Behavioural probes fail if the
// shipped numbers do not actually rotate more, spend the circle on power, or
// keep ERS/X leftover on a descent.
// ---------------------------------------------------------------------------
test("shipped turn-in is snappier than the understeer-safe 0.89 / 0.7 pair", async () => {
  const tune = readFileSync(join(ROOT, "js/physics/drive-tune.js"), "utf8");
  assert.match(tune, /FRONT_GRIP: 0\.94/, "FRONT_GRIP default must stay 0.94 (was 0.89)");
  assert.match(tune, /YAW_INERTIA: 0\.58/, "YAW_INERTIA default must stay 0.58 (was 0.7)");
  await startRace();
  const a = g.apex;
  const t = a.tuning();
  assert.equal(t.frontGrip, 0.94);
  // CAR WEIGHT is device-aware since 2026-09-08: a PHONE ships 10 (the owner's
  // own setting, where the steering is two thumb buttons) and a POINTER device
  // ships 5, which resolves to exactly the 0.58 this test's regex pins above.
  // The harness has no coarse pointer, so it is the desktop car that is
  // measured here — and the desktop car is still the snappy one the
  // 2026-09-04 drive-feel work set.
  assert.equal(t.yawInertia, 0.58, "a pointer device keeps CAR WEIGHT 5 -> YAW_INERTIA 0.58");
  const yawAt = (frontGrip, yawInertia) => {
    a.setPhysics({ frontGrip, yawInertia, pace: 1, roadFollow: 0 });
    a.jump(0.0, 40, 0);
    a.setInput({ steer: 1, throttle: false });
    const h0 = a.probe().angle;
    for (let i = 0; i < 12; i++) a.step(1 / 60, 1);
    const h1 = a.probe().angle;
    a.clearInput();
    return Math.abs(h1 - h0);
  };
  const old = yawAt(0.89, 0.7);
  const now = yawAt(0.94, 0.58);
  a.setPhysics(PHYS0);
  assert.ok(now > old * 1.04, `new triad must yaw more (now=${now.toFixed(4)} old=${old.toFixed(4)})`);
});

test("power-on spends the friction ellipse even when speed-limited", async () => {
  // Combined-slip / axThrDemand live in PlayerForces (carve-headroom A).
  const forces = readFileSync(join(ROOT, "js/physics/player-forces.js"), "utf8");
  const game = readFileSync(join(ROOT, "js/game.js"), "utf8");
  assert.match(forces + game, /THR_CAP[\s\S]{0,200}THR_FLOOR|THR_FLOOR[\s\S]{0,200}THR_CAP/, "throttle demand must be the named PhysicsConsts charge (THR_FLOOR/THR_CAP/THR_VK)");
  assert.match(forces, /axThrDemand/, "ellipse cost is throttle demand, not only faded axEst");
  assert.doesNotMatch(forces.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^[ \t]*\/\/.*$/gm, ""),
    /axFrac[\s\S]{0,180}clamp\(1 - c\.speed/,
    "do not restore vmax-faded axEst as the only ellipse cost");
  await startRace();
  const a = g.apex;
  a.setPhysics({ pace: 1, roadFollow: 0 });
  const sample = (throttle) => {
    a.jump(0.28, 70, 0);
    a.setInput({ steer: 0.5, throttle, brake: false });
    let slip = 1;
    for (let i = 0; i < 20; i++) {
      a.step(1 / 60, 1);
      slip = g.G.player.slipFactor ?? 1;
    }
    a.clearInput();
    return slip;
  };
  const coast = sample(false);
  const power = sample(true);
  a.setPhysics(PHYS0);
  assert.ok(coast > 0.97, `coasting must keep the circle (slipFactor=${coast})`);
  assert.ok(power < coast - 0.03, `throttle must spend the circle (power=${power} coast=${coast})`);
});

test("a descent does not confiscate existing overspeed; flat throttle bleeds it", async () => {
  const src = readFileSync(join(ROOT, "js/game.js"), "utf8");
  assert.doesNotMatch(src, /c\.speed = Math\.min\(vmax \* 1\.06, c\.speed \+ a \* dt\)/,
    "do not restore the confiscating downhill clamp");
  assert.match(src, /c\.speed < cap/, "downhill gravity only adds below the 6% margin");
  g.apex.setPhysics(PHYS0); g.apex.headless(false);
  await g.race("spa", "day", "dry");
  g.apex.setPhysics({ ...PHYS0, pace: 1, roadFollow: 0 });
  const a = g.apex;
  let dnAt = 0, dn = 0;
  // Steepest descent on a near-STRAIGHT stretch: the probe drives steer 0 for
  // 0.75 s, so a descent inside a bend (Spa's real profile drops into Eau
  // Rouge and Pouhon on curves) measures the car leaving the road, not the
  // downhill-overspeed rule this row pins.
  for (let i = 0; i < 300; i++) {
    const f = i / 300;
    a.jump(f, 40, 0); a.step(1 / 60, 1);
    const s = a.physState().slope;
    const bend = Math.max(...a.scan([0, 20, 40, 60]).map((p) => Math.abs(p.k)));
    if (bend < 0.003 && s < dn) { dn = s; dnAt = f; }
  }
  a.jump(dnAt, 40, 0);
  const vmax = a.physState().vmaxNow || 72;
  const over = vmax * 1.18;
  a.jump(dnAt, over, 0);
  a.setInput({ steer: 0, throttle: true });
  let minDn = over;
  for (let i = 0; i < 45; i++) {
    a.step(1 / 60, 1);
    minDn = Math.min(minDn, a.physState().speed);
  }
  assert.ok(minDn > vmax * 1.10, `descent must keep overspeed (min=${minDn.toFixed(2)} vmax=${vmax.toFixed(2)})`);
  // Bleed probe on Monza's start straight — Spa's flattest LUT node is not a
  // safe 85 m/s line (walls / grass eat the car and look like a teleport).
  await g.race("monza", "day", "dry");
  a.setPhysics({ ...PHYS0, pace: 1, roadFollow: 0 });
  a.jump(0.0, over, 0);
  a.setInput({ steer: 0, throttle: true });
  let flatEnd = over;
  for (let i = 0; i < 180; i++) {
    a.step(1 / 60, 1);
    flatEnd = a.physState().speed;
  }
  a.clearInput();
  a.setPhysics(PHYS0);
  assert.ok(flatEnd < over - 1, `flat throttle must bleed overspeed (end=${flatEnd.toFixed(2)} start=${over.toFixed(2)})`);
  assert.ok(flatEnd > vmax * 0.95, `bleed is a drag, not a teleport (end=${flatEnd.toFixed(2)})`);
});

// ---------------------------------------------------------------------------
// TLX M6 skid-batch premise — tests/specs/tlx-probes.spec.js. 55 frames of
// full-lock throttle from park(0.1)/jump(70) must still be off-road and
// moving so skids.stamp() can fire. First-contact sev is 37.8 ≥ R2_WALL_SEV
// 34; Rapier live (macos gfx) takes the player and pins x at wallAt≈7.58.
// Same incident({flags}) bypass as the wall rows above. Do not lower |x|>8.
// ---------------------------------------------------------------------------
test("TLX M6 skid stint still clears Monza hw with incidents off", async () => {
  await startRace();
  const a = g.apex;
  a.incident({ flags: { r2Airborne: false, r3Contact: false, c1Pileup: false } });
  a.headless(true);
  a.park(0.1);
  a.jump(0.1, 70);
  a.act({ steer: 1, throttle: true }, 1 / 60, 55);
  const p = a.physState();
  a.headless(false);
  a.incident({ flags: { r2Airborne: true, r3Contact: true, c1Pileup: true } });
  a.setPhysics(PHYS0);
  assert.ok(p.speed > 10, `speed ${p.speed} > 10`);
  assert.ok(Math.abs(p.x) > 8, `|x| ${p.x} > 8 (do not lower the TLX spec gate)`);
});

// ---------------------------------------------------------------------------
// 2026-09-16 tyre rows — the lateral curve lets go past its peak
// (TyreModel.lateralCurve) and axle friction is load-sensitive (LOAD_SENS). The
// probe reuses the TLX skid stint above: 55 frames of full-lock throttle from
// 70 m/s leaves the rear at x ≈ 2.0, past the peak (π/2) and on the plateau;
// the curve reaches its floor by x ≈ 5. The steady-corner characterisation
// rows are the other half of this pin.
// ---------------------------------------------------------------------------
test("past the peak the tyre lets go: a full-lock slide settles under the limit on the curve", async () => {
  await startRace();
  const a = g.apex, PC = g.ctx.PhysicsConsts, TM = g.ctx.TyreModel;
  a.setPhysics({ pace: Math.pow(1.06, -3) });   // the 70 m/s recipe was measured at notch 11
  a.incident({ flags: { r2Airborne: false, r3Contact: false, c1Pileup: false } });
  a.headless(true);
  a.park(0.1);
  a.jump(0.1, 70);
  // The NEUTRAL ×1 car (statMult only), the one this tyre-curve recipe was measured on: since #6705 the works
  // car keeps a grip reserve and full lock at 70 m/s no longer takes its rear past the peak.
  // withMods restores the shared car's mods in finally (#6731).
  const p = g.G.player;
  // #8151 (DOWNFORCE 1.3, c7336647999): the slide's slip oscillates, so a fixed 55th frame read x = 1.22, short of
  // the peak, on a phase. The probe now steps the same full-lock stint frame by frame (up to 80) and reads the
  // DEEPEST-slip frame (x = 2.74 at frame 58); the claim is unchanged.
  let xR = -1, util = 0, rearUtil = 0;
  withMods(p, neutralMods(g), () => {
    for (let f = 0; f < 80; f++) {
      a.act({ steer: 1, throttle: true }, 1 / 60, 1);
      const x = PC.CS_REAR * Math.abs(p.slipRear) / p.gripRear;   // normalised slip, DRIFT 0 so csR = CS_REAR
      if (x > xR) { xR = x; util = Math.abs(p.forceRear) / p.gripRear; rearUtil = p.rearUtil; }   // |F| / mu; rearUtil = x / peak
    }
  });
  a.headless(false);
  a.incident({ flags: { r2Airborne: true, r3Contact: true, c1Pileup: true } });
  a.setPhysics(PHYS0);
  assert.ok(p.speed > 3, `sp factor must be 1 (speed ${p.speed.toFixed(1)})`);
  assert.ok(xR > TM.CURVE_PEAK_X, `rear must be past its peak (x=${xR.toFixed(2)})`);
  const rear = (x) => Math.abs(TM.lateralCurve(x, TM.CURVE_FLOOR_R, TM.CURVE_FALL_W_R, TM.CURVE_HOLD_R));
  const want = rear(xR);
  assert.ok(Math.abs(util - want) < 0.02, `rear |F|/mu ${util.toFixed(3)} should follow the rear's curve (${want.toFixed(3)})`);
  assert.ok(rear(9) <= TM.CURVE_FLOOR_R + 0.01 && TM.CURVE_FLOOR_R <= 0.85, `far past the peak the rear must sit at its floor (${TM.CURVE_FLOOR_R}), under the limit`);
  assert.ok(Math.abs(TM.lateralCurve(5)) <= TM._t.CURVE_FLOOR + 0.01 && TM._t.CURVE_FLOOR < TM.CURVE_FLOOR_R, `the front falls further than the rear (${TM._t.CURVE_FLOOR} vs ${TM.CURVE_FLOOR_R})`);
  assert.ok(rearUtil > 1, `rearUtil is x / peak and must read past 1 here (${rearUtil.toFixed(3)})`);
});

test("load sensitivity: the loaded axle gains less grip than its load share, on the real PlayerForces", () => {
  // Runs the game VM's own PlayerForces.step at two weight-transfer states and
  // reads the axle µ it writes (c.gripFront / c.gripRear). The old row grepped
  // the formula and re-derived it in the test, so PlayerForces never ran
  // (#13155 m3). Neutral LOAD_SENS makes µ per unit load flat: this fails.
  const PF = vm.runInContext("PlayerForces", g.ctx), TM = vm.runInContext("TyreModel", g.ctx);
  const PC = g.ctx.PhysicsConsts, fw = PC.FRONT_WEIGHT, k = PC.LOAD_SENS;
  const api = PF.create(g.G);
  const tyres = TM.create({ get raceTyreWear() { return "off"; }, store: { get: () => "off", set: () => {} } });
  const tune = { PLAYER_GRIP: 1.15, FRONT_GRIP: 0.94, DRIFT: 0, YAW_INERTIA: 0.58, YAW_DAMP: 1.0, STEER_EXPO: 2.4 };
  const L = 3.2, ar = fw * L, af = L - ar;
  const perLoad = (wt) => {
    const lf = fw + wt, lr = 1 - fw - wt;
    const c = { human: true, isPlayer: false, speed: 40, axEstSm: 0, aeroX: 0, wake: 0, vLat: 0, yawRateCur: 0, head: 0,
      brakeStab: 1, rearUtil: 0, brakeBias: null, rollBalance: 0.5, lateralAccel: 0, offroad: false, tread: 0, flatSpot: 0 };
    api.step(c, { dt: 1 / 60, driverDelta: 0.05, assistDelta: 0, lineDelta: 0, onThrottle: false, throttleLvl: 0, gearMult: 1,
      deploy: 0, braking: false, surfaceMu: 1, kerbGrip: 1, bankMu: 1, modsCornering: 1, loadF: lf, loadR: lr, vertLoad: 0,
      af, ar, sp: 1, steer: 0.2, weatherGrip: 1, aeroDf: 1, dirtyMul: 1, coastCut: 0, vTopNow: 72, tyres, tune });
    return { f: c.gripFront / lf, r: c.gripRear / lr, sum: c.gripFront + c.gripRear };
  };
  assert.ok(k > 0, `LOAD_SENS must be live (${k})`);
  const rest = perLoad(0), brake = perLoad(0.18), accel = perLoad(-0.16);   // the WT_LONG clamp's ends (game.js)
  const fRatio = brake.f / rest.f, rRatio = accel.r / rest.r;
  assert.ok(fRatio < 0.99 && fRatio > 0.9, `front µ per unit load must fall as braking loads it (${fRatio.toFixed(4)})`);
  assert.ok(rRatio < 0.99 && rRatio > 0.9, `rear µ per unit load must fall as traction loads it (${rRatio.toFixed(4)})`);
  assert.ok(brake.r / rest.r > 1, "the unloaded rear gains µ per unit load");
  const lost = 1 - brake.sum / rest.sum;
  assert.ok(lost > 0.005 && lost < 0.05, `full braking costs a few % of total axle µ, got ${(100 * lost).toFixed(2)} %`);
});

// ---------------------------------------------------------------------------
// LOW GRIP (FIA 2026 B7.1.2(b) / B7.2.2(d)): in treaded-tyre conditions active
// aero is PARTIAL — half the straight-mode top-speed gain, half the downforce
// given up, half the coast-drag cut — and Overtake is off. The dry car's
// numbers are untouched (aeroWetK is exactly 1 on slicks).
// ---------------------------------------------------------------------------
test("low grip halves the active-aero trade and switches Overtake off; the dry car is untouched", async () => {
  const a = g.apex;
  a.setPhysics(PHYS0); a.headless(false);
  await g.race("monza", "day", "dry");
  a.go(); a.jump(0.1, 60, 0); a.step(1 / 60, 1);
  const dry = a.physState();
  assert.equal(g.G.cautionInfo().lowGrip, false);
  await g.race("monza", "day", "wet");
  a.go(); a.jump(0.1, 60, 0); a.step(1 / 60, 1);
  const wet = a.physState();
  assert.equal(g.G.cautionInfo().lowGrip, true, "a wet race is a low-grip race");
  assert.ok(Math.abs(wet.xVmaxGain - dry.xVmaxGain / 2) < 1e-4, `top-speed gain halved (${dry.xVmaxGain} -> ${wet.xVmaxGain})`);
  assert.ok(Math.abs(wet.xDfLoss - dry.xDfLoss / 2) < 1e-4, `downforce loss halved (${dry.xDfLoss} -> ${wet.xDfLoss})`);
  assert.equal(g.G.otEnabled(), false, "Overtake is disabled in low grip");
  await g.race("monza", "day", "dry");
});

// ---------------------------------------------------------------------------
// The PLAYER's speed target, executed (wear-on boot). The tow gate is DRIVER
// state (not braking, wheel near straight) and car positions — never the arc
// (AGENTS.md §Physics): the same two-car pose and input on a dead straight and
// at the tightest node of the lap give the same c.towing; a gate reading the
// static curvature table zeroes the corner. And updateCar's human branch takes
// `vmax *= trMul`, so the TERMINAL speed drops on a worn set, as the AI's does
// (perfMul only slows the climb to vmax, never the cap, so a converged run
// isolates the cap).
// ---------------------------------------------------------------------------
test("the player tows on car positions only: a straight and a corner give the same c.towing", async () => {
  const { h, G, p, a, L, ai } = await wearRace();
  const T = h.sandbox.Tracks;
  const k = (s) => Math.abs(T.curvature(G.track, ((s % L) + L) % L));
  // The tightest node of the lap, and the flattest 60 m window, both from the table.
  let sCorner = 0, sStraight = 0, kCorner = 0, kStraight = Infinity;
  for (let s = 0; s < L; s += 1) {
    if (k(s) > kCorner) { kCorner = k(s); sCorner = s; }
    let m = 0; for (let d = -30; d <= 30; d += 2) m = Math.max(m, k(s + d));
    if (m < kStraight) { kStraight = m; sStraight = s; }
  }
  assert.ok(kCorner > 0.03 && kStraight < 1e-3, `anti-vacuity: a real corner (k ${kCorner}) and a real straight (k ${kStraight})`);
  const towAt = (s) => {
    a.jump(s / L, 50, 0);
    a.setInput({ throttle: true, steer: 0 });
    ai.retired = false;
    ai.s = (p.s + 12) % L; ai.prog = p.prog + 12; ai.x = p.x; ai.speed = 50; ai._prevS = ai.s;
    h.step(1);
    const out = { towing: p.towing, wake: p.wake, k: k(p.s) };
    ai.retired = true;
    return out;
  };
  try {
    const straight = towAt(sStraight), corner = towAt(sCorner);
    assert.ok(corner.k > 0.03, `the corner pose is still in the corner after the step (k ${corner.k})`);
    assert.ok(straight.towing > 0, `anti-vacuity: 12 m behind on a straight tows (${straight.towing})`);
    assert.equal(corner.wake, straight.wake, "the wake is positions-only");
    assert.equal(corner.towing, straight.towing,
      `same positions, same input: the tow must not see the arc (straight ${straight.towing}, corner ${corner.towing})`);
  } finally { a.clearInput(); }
});

test("the player's top speed pays for worn rubber, as the AI's does", async () => {
  // Terminal speed on the flattest stretch: hold full throttle, and every
  // second put the car back at the same s with the speed it carried, so the
  // run never meets a corner. Wear is re-pinned each second (the model wears
  // it on, by a few thousandths).
  const terminal = async (wear) => {
    const { h, G, p, a, L } = await wearRace();
    const T = h.sandbox.Tracks;
    let sFlat = 0, best = Infinity;
    for (let s = 0; s < L; s += 2) {
      let m = 0; for (let d = 0; d <= 120; d += 4) m = Math.max(m, Math.abs(T.curvature(G.track, (s + d) % L)));
      if (m < best) { best = m; sFlat = s; }
    }
    a.setInput({ throttle: true, steer: 0 });
    let v = 80; const trace = [];
    try {
      for (let i = 0; i < 25; i++) {
        a.jump(sFlat / L, v, 0);
        p.tyreWear = wear;
        if (p.tyreWearF != null) { p.tyreWearF = wear; p.tyreWearR = wear; }
        h.step(60);
        v = p.speed; trace.push(v);
      }
    } finally { a.clearInput(); }
    const last = trace[trace.length - 1], prev = trace[trace.length - 2];
    assert.ok(Math.abs(last - prev) < 0.05, `wear ${wear}: converged (${trace.map((x) => x.toFixed(2)).join(" ")})`);
    return last;
  };
  const fresh = await terminal(0), worn = await terminal(1);
  assert.ok(fresh > 40, `anti-vacuity: a real terminal speed (${fresh.toFixed(2)} m/s)`);
  // Measured: fresh 62.22, worn 60.84 m/s (-2.2 %); with the cap term dropped both read 62.38.
  assert.ok(worn < fresh * 0.99,
    `a worn set must lower the player's terminal speed (fresh ${fresh.toFixed(2)}, worn ${worn.toFixed(2)} m/s)`);
});

test("player-forces reads PhysicsConsts directly: no dead typeof guard, no redundant VMAX fallback (#10723)", () => {
  const SRC = readFileSync(join(ROOT, "js/physics/player-forces.js"), "utf8");
  assert.doesNotMatch(SRC, /typeof\s+PhysicsConsts/, "the {} fallback could never work: every PC.* read would be undefined");
  assert.doesNotMatch(SRC, /PC\.VMAX\s*\?\?/, "PC is PhysicsConsts; a ?? PhysicsConsts.VMAX fallback is a no-op");
});

// ---------------------------------------------------------------------------
// #10914 — blue flags: no AI yield under a VSC / safety car (G199), and a lapper in the pit lane is no
// lapper on the road (G202).
// ---------------------------------------------------------------------------
test("an AI lapped car yields to the lapper under green, never under a VSC or safety car (#10914 G199)", async () => {
  await startRace();
  const a = g.apex, p = g.G.player, L = g.G.track.total;
  const run = (force) => {
    a.caution({ force: 0 });
    a.jump(0.88, 50, 0); a.setInput({ steer: 0, throttle: false });
    const [ri] = a.rivals([{ dProg: 25, dx: 0, speed: 40 }]);
    const r = g.G.cars[ri];
    p.lap = 3; p.prog = 3 * L + p.s;   // the player LAPS the rival, 25 m behind it on the road
    r.lap = 2; r.prog = p.prog + 25 - L; r.letPassT = 0;
    if (force) a.caution({ force });
    let peak = 0;
    // A forced flag reaches raceCtl.level on the race-control step after it: read from the second tick.
    for (let i = 0; i < 40; i++) { a.step(1 / 60, 1); if (i) peak = Math.max(peak, r.letPassT || 0); }
    return { peak, level: a.caution().level };
  };
  try {
    const green = run(0);
    assert.equal(green.level, 0);
    assert.ok(green.peak > 0.2, "anti-vacuity: under green the lapped car's blue-flag clock runs: " + green.peak);
    for (const force of [2, 3]) {
      const c = run(force);
      assert.equal(c.level, force, "the flag is flying");
      assert.equal(c.peak, 0, `no blue-flag clock under caution level ${force}: ${c.peak}`);
    }
  } finally { a.caution({ force: 0 }); a.clearInput(); }
});

// #14320: the caution cap binds the PLAYER. The cut vmax alone is only an acceleration ceiling (a car
// above it coasts down to 1.06 × the cap), so the car has to be braked to the cap itself.
test("the player at full throttle is held to the VSC, safety-car and red-flag speed", async () => {
  await startRace();
  const a = g.apex, G = g.G, p = G.player, L = G.track.total, T = g.sandbox.Tracks, RC = g.sandbox.RaceControl;
  const DT = 1 / 60;
  for (const c of G.cars) if (c !== p) c.retired = true;   // a clear road: no tow, no contact
  let sFlat = 0, best = Infinity;
  for (let s = 0; s < L; s += 2) {
    let m = 0; for (let d = 0; d <= 120; d += 4) m = Math.max(m, Math.abs(T.curvature(G.track, (s + d) % L)));
    if (m < best) { best = m; sFlat = s; }
  }
  const limitOf = (level) => {
    const rule = RC.carRule(level);
    return G.vTop() * (rule.queue ? RC.scQueueFrac(p, G.cars, L, G.ranked[0], G.vTop(), G.pits.outsideQueue) : rule.cap);
  };
  // Every second the car goes back to the straight with the speed it carried, so it never meets a corner.
  // The hook forces 0-3 only, so red is applied as race control does. Its procedure ends 14 s in
  // (RED_STOP 8 + RED_HOLD 6); the 12 s here read the speed before that, and the level check proves it.
  const run = (force) => {
    a.caution({ force: force === 4 ? 0 : force });
    if (force === 4) assert.ok(G.applyCaution({ level: 4, cause: "test" }), "the red flag is applied");
    let v = G.vTop() * 0.9; const trace = [];
    for (let i = 0; i < 12; i++) {
      a.jump(sFlat / L, v, 0);
      g.step(60, DT);
      v = p.speed; trace.push(v);
    }
    assert.equal(a.caution().level, force, "the flag is flying");
    // Green is still gaining: it only has to be over the limit.
    if (force) assert.ok(Math.abs(v - trace[trace.length - 2]) < 0.05, `level ${force}: settled (${trace.map((x) => x.toFixed(2)).join(" ")})`);
    return v;
  };
  a.setInput({ throttle: true, steer: 0 });
  try {
    const green = run(0);
    for (const level of [2, 3, 4]) {
      const v = run(level), limit = limitOf(level);
      assert.ok(limit > 0, `level ${level} has a limit`);
      // One step of full acceleration, and always finer than the 6 % coast band (red's limit is ~1.2 m/s).
      const margin = Math.min(G.aTop() * DT, limit * 0.03);
      assert.ok(green > limit + margin, `anti-vacuity: under green the player runs ${green.toFixed(2)} m/s, over ${limit.toFixed(2)}`);
      assert.ok(v <= limit + margin, `level ${level}: ${v.toFixed(2)} m/s is over the ${limit.toFixed(2)} m/s limit`);
      assert.ok(v > limit * 0.9, `level ${level}: the player still drives at the cap, not parked (${v.toFixed(2)} of ${limit.toFixed(2)} m/s)`);
    }
  } finally { G.applyCaution({ level: 0 }); a.caution({ force: 0 }); a.clearInput(); }
});

// #14893: the VSC limit is pinned in race-control.test.mjs; this pins that the AI cars are driven to it.
test("every AI car on the road slows to the VSC speed", async () => {
  await startRace();
  const a = g.apex, G = g.G, DT = 1 / 60;
  const limit = G.vTop() * 0.6, margin = G.aTop() * DT;   // one step of full acceleration
  const onRoad = () => G.cars.filter((c) => !c.human && !c.retired && !c.finished && (c.pitState || "none") === "none");
  const fastest = () => onRoad().reduce((m, c) => (c.speed > m.speed ? c : m));
  a.caution({ force: 0 });
  try {
    g.step(20 * 60, DT);   // off the grid and up to racing speed
    assert.equal(a.caution().level, 0, "green");
    assert.ok(fastest().speed > limit + margin, `anti-vacuity: under green an AI car runs ${fastest().speed.toFixed(2)} m/s, over ${limit.toFixed(2)}`);
    a.caution({ force: 2 });
    g.step(5 * 60, DT);   // time to slow down
    for (let i = 0; i < 10; i++) {
      g.step(60, DT);
      assert.equal(a.caution().level, 2, "the VSC is out");
      assert.ok(onRoad().length >= 10, `anti-vacuity: ${onRoad().length} AI cars are on the road`);
      const c = fastest();
      assert.ok(c.speed <= limit + margin, `${c.code}: ${c.speed.toFixed(2)} m/s is over the ${limit.toFixed(2)} m/s VSC limit`);
    }
  } finally { a.caution({ force: 0 }); }
});

test("a lapper in the pit lane never blue-flags a car on the road (#10914 G202)", () => {
  const AiDrive = g.sandbox.AiDrive, L = 5000;
  const c = { prog: 1000, x: 0 };
  const lapper = (extra) => Object.assign({ prog: 1000 + L - 20, x: 0.5, _snapSpeed: 60 }, extra);
  assert.equal(AiDrive.lapperBehind(c, [lapper({}), c], L, 80, false).o != null, true, "anti-vacuity: a lapper 20 m back on the road is found");
  for (const pitState of ["lane", "box", "out"]) {
    assert.equal(AiDrive.lapperBehind(c, [lapper({ pitState }), c], L, 80, false).o, null, `a lapper with pitState ${pitState} is not on the road`);
  }
});

test("AI indexed brake windows bypass the pooled sample reset", async () => {
  await startRace();
  const ai = g.sandbox.AiDrive;
  const { beginLook, lookWindow } = ai;
  let resets = 0, windows = 0;
  try {
    ai.beginLook = () => { resets++; return beginLook(); };
    ai.lookWindow = (...args) => { windows++; return lookWindow(...args); };
    g.apex.jump(0, 50, 0);
    g.apex.step(1 / 60, 1);
  } finally {
    ai.beginLook = beginLook;
    ai.lookWindow = lookWindow;
  }
  assert.ok(windows > 0, "the Monza grid uses indexed brake windows");
  assert.equal(resets, 0, "only dense tracks need the pooled list");
});
