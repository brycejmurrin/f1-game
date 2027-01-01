/* race-rules-10867.test.mjs — three race-rule pins (#10867).
 *
 * G017: only the car on this screen is judged for a jump start. A remote human
 *   (human, not local) must not be fined from the host's auto-throttle or pedal.
 * G020: an AI that still owes its second dry compound can re-arm on the final lap
 *   and under the leader's flag. pit-lane.js keeps that arm; think() has to put
 *   it back after a late red flag clears it, or the flag is a DSQ (FIA B6.3.6).
 * G115: an AI handed back while still rolling backwards floors at 0. A human keeps
 *   the reverse crawl (REVERSE_MAX). Same split as the anomaly handback.
 *
 * Run: node --test tests/unit/race-rules-10867.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";
import { PhysicsConsts } from "../helpers/physics-consts.mjs";
import { loadJs } from "../../tools/lib/game-vm.cjs";

const runFile = (ctx, rel) => loadJs(ctx, rel, { constToVar: true });

function bootJump({ auto = false, pedal = 1, penS = null } = {}) {
  const ctx = vm.createContext({
    Math, Number, Object, isFinite,
    Input: { throttleLevel: () => pedal },
    GameAudio: { penalty() {} },
  });
  seedLog(ctx);
  runFile(ctx, "js/race/sporting-regs.js");
  if (penS != null) ctx.SportingRegs = Object.freeze({ ...ctx.SportingRegs, JUMP_START_PEN_S: penS });
  runFile(ctx, "js/race/jump-start-penalty.js");
  const announced = [];
  const G = {
    session: "race", practice: false, track: {}, raceT: 0.05, resultT: 1,
    vTop: () => 90, announce(text) { announced.push(text); return true; },
  };
  const jsp = vm.runInContext("JumpStartPenalty", ctx).create(G, {
    autoThrottle: () => auto, inputOf: (c) => c._inp || null, launchT0: () => 0,
    soundOn: () => false, isQuali: () => false, isTimeTrial: () => false,
  });
  return { jsp, announced };
}

test("G017: a remote human is not fined from the host's pedal or auto-throttle", () => {
  const remote = { human: true, local: false, isPlayer: false, code: "RIV", speed: 40, penalty: 0,
    launchOn: true, launch: { react: 1 } };
  const hostPedal = bootJump({ auto: false, pedal: 1 });
  hostPedal.jsp.tickAtGreen(remote);
  hostPedal.jsp.tickReaction(remote);
  assert.equal(remote.penalty || 0, 0, "host throttle held at green must not fine the rival");
  assert.equal(remote.jumpStartFined, undefined);

  const hostAssist = bootJump({ auto: true, pedal: 0 });
  const remoteFast = { human: true, local: false, isPlayer: false, code: "RIV", speed: 40, penalty: 0,
    launchOn: true, launch: { react: 1 } };
  hostAssist.jsp.tickAtGreen(remoteFast);
  hostAssist.jsp.tickReaction(remoteFast);
  assert.equal(remoteFast.jumpStartFined, undefined, "the host's auto-throttle neither fines nor exempts a rival, and the AI launch path does not take the rival");

  const me = { human: true, local: true, isPlayer: true, code: "ME", speed: 0, penalty: 0 };
  bootJump({ auto: false, pedal: 1 }).jsp.tickAtGreen(me);
  assert.equal(me.penalty, 5, "the local driver is still fined for throttle at green");

  const ai = { human: false, local: false, code: "AI", speed: 40, penalty: 0, launchOn: true, launch: { react: 1 } };
  bootJump({ auto: true }).jsp.tickReaction(ai);
  assert.equal(ai.penalty, 0, "an AI has no thrust before its react: speed there is contact, never a false start");
});

test("#14176: an AI pushed to speed before its react (zero launch multiplier) is not fined", () => {
  const ctx = vm.createContext({ Math, Number,
    M4: { clamp: (v, a, b) => Math.min(b, Math.max(a, v)), lerp: (a, b, t) => a + (b - a) * t } });
  loadJs(ctx, "js/physics/ai-start.js", { constToVar: true });
  const AiStart = vm.runInContext("AiStart", ctx);
  const launch = { react: 0.1, grip: 1 };
  assert.equal(AiStart.launchMul(0.05, launch), 0, "precondition: the AI's own launch multiplier is zero at t=0.05");
  const ai = { human: false, local: false, code: "AI", speed: 5, penalty: 0, launchOn: true, launch };
  const { jsp } = bootJump({ auto: false, pedal: 0 }); // G.raceT 0.05, launchT0 0: t = 0.05
  jsp.tickReaction(ai);
  assert.equal(ai.penalty, 0, "5 m/s > 0.04·vTop came from contact, not a launch");
  assert.equal(ai.jumpStartFined, undefined);
});

test("G017: a player named only by isPlayer is still the local driver", () => {
  const me = { human: true, isPlayer: true, code: "ME", speed: 30, penalty: 0 };
  bootJump({ auto: false, pedal: 0 }).jsp.tickReaction(me);
  assert.equal(me.penalty, 5, "isPlayer is the alias of local");
});

function bootPits() {
  const ctx = vm.createContext({ Math, console, Float32Array, isFinite });
  seedLog(ctx);
  ctx.window = ctx;
  for (const rel of ["js/core/mat4.js", "js/physics/consts.js", "js/data/teams.js",
    "js/car/parts.js", "js/physics/tyre-model.js", "js/physics/ai-strategy.js",
    "js/physics/ai-start.js", "js/physics/ai-band.js", "js/physics/ai-drive.js",
    "js/physics/ai-pitwall.js", "js/race/pit-geom.js", "js/race/race-control.js",
    "js/race/session-kind.js", "js/race/sporting-regs.js", "js/race/pit-strategy.js",
    "js/race/pit-lane.js"]) runFile(ctx, rel);
  const T = vm.runInContext("TyreModel", ctx);
  const state = { flagged: false };
  const RC = vm.runInContext("RaceControl", ctx);
  ctx.RaceControl = { ...RC, flagOut: () => state.flagged };
  const G = {
    session: "race", track: { total: 5386, n: 1346, def: {} }, vTop: () => 60, lapsTarget: 10,
    raceWeather: "dry", cars: [], ranked: [],
    trackWetness: () => 0,
    tyres: { on: () => true, spent: () => 0, lapsOn: () => 1, lapsLeft: () => 20,
      planLaps: (life) => life, classRecord: T.classRecord },
  };
  const pits = vm.runInContext("PitLane", ctx).create(G);
  const SR = vm.runInContext("SportingRegs", ctx);
  const owes = (c) => pits.twoCompoundApplies() && SR.compoundShort(c.tyreLog);
  const car = (props = {}) => ({
    local: false, human: false, speed: 40, s: 1000, x: 0, prog: 1000, lap: 10,
    tyre: T.classRecord("soft"), tyreWear: 0, pitState: "none", pitStops: 0,
    tyreLog: [{ code: "S", lap0: 0 }],
    pitPlan: { stops: 1, seq: ["soft", "medium"], lapsAt: [6], pitLossLaps: 0.2 },
    ...props,
  });
  return { pits, G, state, car, owes };
}

test("G020: an AI owing its second dry compound re-arms on the final lap", () => {
  const { pits, car, owes } = bootPits();
  const owed = car();
  assert.equal(owes(owed), true, "one dry letter on a dry race of 10 laps");
  assert.equal(pits.think(owed), "plan");
  assert.equal(owed.pitArmed, true, "the cleared arm comes back, so the flag is not a DSQ");

  const met = car({ tyreLog: [{ code: "S", lap0: 0 }, { code: "M", lap0: 6 }] });
  assert.equal(owes(met), false);
  assert.equal(pits.think(met), "");
  assert.notEqual(met.pitArmed, true, "a car that has run two drys still stops pitting on the last lap");
});

test("G020: the same debt re-arms a lapped car once the leader has taken the flag", () => {
  const { pits, state, car, owes } = bootPits();
  state.flagged = true;
  const lapped = car({ lap: 8 });
  assert.equal(owes(lapped), true);
  assert.equal(pits.think(lapped), "plan");
  assert.equal(lapped.pitArmed, true);
});

test("#16068: a lapped player hears the second-compound warning on the leader's count", () => {
  const { pits, G, car } = bootPits(), L = G.track.total;
  G.lapsTarget = 60;
  const p = car({ human: true, local: true, lap: 54, prog: 53.5 * L, lastLap: 95 });
  G.ranked.push({ lap: 58, prog: 57.5 * L, lastLap: 92 }, p);
  assert.equal(pits.compoundDue(p), true, "leader on 58 of 60: three or four laps are left, not seven");
  G.ranked.shift();
  assert.equal(pits.compoundDue(p), false, "leading on lap 54 of 60, seven laps are left");
});

// #16243 m2: the lap count alone let a lapped AI box on the lap that ends its race.
test("#16243: a lapped AI arms no planned stop on its own last lap, unless it owes the compound", () => {
  const { pits, G, car } = bootPits(), L = G.track.total;
  G.lapsTarget = 60;
  const run = (stop, over = {}, plan = {}) => {
    const c = car({ lap: 57, prog: 56.3 * L, lastLap: 92, tyreLog: [{ code: "S", lap0: 0 }, { code: "M", lap0: 20 }],
      pitPlan: { stops: 1, seq: ["soft", "medium"], lapsAt: [stop], pitLossLaps: 0.2, ...plan }, ...over });
    G.ranked.length = 0; G.ranked.push({ lap: 60, prog: 59.6 * L, lastLap: 90 }, c);
    const why = pits.think(c);
    return { why, armed: !!c.pitArmed };
  };
  assert.deepEqual(run(57), { why: "", armed: false }, "the leader finishes on this lap");
  assert.deepEqual(run(58, { tyreLog: [{ code: "S", lap0: 0 }] }), { why: "plan", armed: true }, "a second compound owed, planned past the flag");
  assert.deepEqual(run(57, { prog: 58.9 * L, lap: 59 }).why, "plan", "not on its last lap: an overdue stop is still made");
  assert.equal(run(57, {}, { scripted: true }).why, "plan", "a scripted plan is the record");
});

test("G020: a human plan is still advice, and a red flag is still not a pit window", () => {
  const { pits, G, car } = bootPits();
  const human = car({ human: true, local: true, isPlayer: true, lap: 6 });
  assert.equal(pits.think(human), "");
  assert.notEqual(human.pitArmed, true);
  G.cautionLevel = () => 4;
  const held = car({ lap: 6 });
  assert.equal(pits.think(held), "", "caution 4 holds the field; the arm waits for the restart");
  assert.notEqual(held.pitArmed, true);
});

const INC_SRC = readFileSync(join(ROOT, "js/physics/incident-sim.js"), "utf8");

function loadIncident(over = {}) {
  const pose = over.pose || null;
  const ctx = vm.createContext({
    PhysicsConsts, Math, JSON, Object, Array, String, Number, Map, Set, Uint8Array, isNaN, isFinite, console,
    DebrisWorld: {
      active: () => true, rapierReady: () => true, worldGen: () => 1,
      promoteCarDynamic: () => true, demoteCarKinematic: () => {}, carBodyPose: () => pose,
    },
    TrackPit: { EXIT_WALL_W: 0.35 },
    Tracks: { sample: over.sample || (() => {}), wallAt: () => 8, postLimits: () => {} },
  });
  seedLog(ctx);
  vm.runInContext(readFileSync(join(ROOT, "js/core/mat4.js"), "utf8"), ctx, { filename: absSrc("js/core/mat4.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/race/race-control.js"), "utf8").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/race/race-control.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/physics/contact-geometry.js"), "utf8"), ctx, { filename: absSrc("js/physics/contact-geometry.js") });
  vm.runInContext(INC_SRC, ctx, { filename: absSrc("js/physics/incident-sim.js") });
  const mkCar = (s) => ({ px: 0, pz: 0, head: 0, speed: 40, s, x: 0, vLat: 0,
    yawRateCur: 0, prog: s, finished: false, retired: false, human: false });
  const cars = [mkCar(100), mkCar(103)];
  const G = { cars, player: cars[0], track: { total: 5000 },
    PACE: 1, pace: { k: Math.max(1, 0.05) }, vTop: () => 72,
    worldFromTrack: () => ({ x: 0, z: 0 }), rescuePlayer: () => {}, smp: {} };
  const sim = vm.runInContext("IncidentSim", ctx).create(G, null, { trackFrom: () => ({ s: 100, x: 0 }) });
  return { sim, cars };
}

function runToHandback(sim, cars) {
  sim.notifyCar(cars[0], cars[1], 30);
  sim.preStep(1 / 60);
  let n = 0;
  while (sim.status().owned > 0 && n < 400) { sim.postStep(1 / 60); n++; }
  assert.equal(sim.status().owned, 0, "handed back");
  return n;
}

test("G115: an AI still rolling backwards is handed back at 0, a human at the reverse crawl", () => {
  const pose = { x: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, vx: 0, vz: -20 };
  const ai = loadIncident({ pose });
  const nAi = runToHandback(ai.sim, ai.cars);
  assert.ok(nAi >= 170, `the window closed on a backward roll, not a settle (${nAi} steps)`);
  assert.equal(ai.cars[0].speed, 0, "an AI moves on s, so a backward roll comes back stopped");

  const human = loadIncident({ pose });
  human.cars[0].human = true;
  const nH = runToHandback(human.sim, human.cars);
  assert.ok(nH >= 170, `the window closed on a backward roll, not a settle (${nH} steps)`);
  assert.equal(human.cars[0].speed, -5, "a human keeps the reverse crawl (REVERSE_MAX)");
});

test("#11698 R2: the false-start banner reads the regs' penalty, not a hardcoded +5s", () => {
  const me = { human: true, local: true, isPlayer: true, code: "ME", speed: 0, penalty: 0 };
  const { jsp, announced } = bootJump({ auto: false, pedal: 1, penS: 10 });
  jsp.tickAtGreen(me);
  assert.equal(me.penalty, 10, "the stubbed JUMP_START_PEN_S is the fine");
  assert.deepEqual(announced, ["+10s FALSE START"], "the banner names the same seconds the fine charged");
});
