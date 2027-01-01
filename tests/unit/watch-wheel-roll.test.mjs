// #12751 (Bryce, 2026-12-16): in WATCH & DRIVE, watching an AI from HELMET or COCKPIT, the steering wheel
// stood still. js/race/real-replay.js poses every car — the watched seat included — and game.js's updateCar
// returns early for a puppet, so steerVis and kCur were never written. The puppet now measures its arc from its
// posed heading (CarWheels.poseArc), and the visible steer (steerFrac) adds that arc for an AI or a puppet.
// The player's own wheel is unchanged: its damped input only, never the arc (docs/PHYSICS.md §Curvature channels).
// Runs the real js/car/car-wheels.js, the real cockpit rig (js/car/car-draw.js) and the camera rig's Tracks in VMs.
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { carDrawVm, runInVm } from "../helpers/car-draw-vm.mjs";
import { loadRig, makeTrack, BEND } from "../helpers/camera-rig.mjs";
import { gameSource } from "../helpers/game-source.mjs";
import { read } from "../helpers/root.mjs";

function carWheels() {
  const ctx = vm.createContext({ Math, Object, Array, Number, WeakMap, Map, Set, Float32Array });
  runInVm(ctx, "js/car/car-wheels.js");
  return ctx.CarWheels;
}

test("poseArc reads a posed car's bend with the road's sign and size, and re-anchors on a seek", () => {
  const { poseArc } = carWheels();
  const rig = loadRig(), track = makeTrack(BEND), T = rig.ctx.Tracks, smp = { p: [0, 0, 0], t: [0, 0, 1], r: [1, 0, 0] };
  const K = (s) => T.curvature(track, s);
  const memo = {};
  let k = 0;
  // This fixture's road is mirrored against the engine's (its right is (tz, -tx), Tracks.sample's is (-tz, tx)): flip x,
  // or the sign is blessed backwards, as it was until #16477. The real track pins it in net-ai-heading-vm.test.mjs.
  const at = (s) => { T.sample(track, s, smp); k = poseArc(memo, s, Math.atan2(-smp.t[0], smp.t[2]), k); return k; };
  // 50 m/s at 60 Hz: 0.83 m a frame, through the left bend (R 60), the straight, then the right bend (R 90).
  const seen = {};
  for (let s = 0; s < 1700; s += 50 / 60) {
    at(s);
    for (const probe of [480, 700, 1000]) if (Math.abs(s - probe) < 0.5) seen[probe] = k;
  }
  assert.ok(K(480) > 0.01 && K(1000) < -0.01, "fixture: a left bend, then a right one");
  assert.ok(Math.abs(seen[480] - K(480)) < 0.15 * Math.abs(K(480)), `left bend: ${seen[480]} vs the road's ${K(480)}`);
  assert.ok(Math.abs(seen[1000] - K(1000)) < 0.15 * Math.abs(K(1000)), `right bend: ${seen[1000]} vs the road's ${K(1000)}`);
  assert.ok(Math.abs(seen[700]) < 1e-3, `straight: ${seen[700]}`);
  // A seek back (or a lap wrap) re-anchors and keeps the last k for that frame: no spike from the jump.
  at(480); const kL = k;
  assert.equal(at(100), kL, "a backwards jump keeps the last arc");
  assert.equal(at(100.2), kL, "a sub-0.5 m step keeps it too");
  assert.ok(Math.abs(at(101)) < 1e-3, "then reads the straight it landed on");
  // A forward seek (the transport skips ahead) into the bend keeps the last k too, then reads the bend.
  assert.ok(Math.abs(at(470)) < 1e-3, "an 80 m+ jump forward is not averaged into a one-frame lock");
  assert.ok(Math.abs(at(471) - K(471)) < 0.15 * Math.abs(K(471)), "the next frame reads the bend it landed in");
  // Every tick, not just a moving one, calls it: the puppet branch of updateCar writes kCur from it.
  const src = gameSource();
  assert.match(src, /if \(realRace\.owns\(c\)\) \{[^}]*c\.kCur = CarWheels\.poseArc\(poseMemo\(c\), c\.s, c\.head \|\| 0, c\.kCur\);[^}]*return; \}/);
});

test("the cockpit wheel rolls with a watched puppet's or an AI's bend; the player's wheel shows only the input", () => {
  const v = carDrawVm({ cam: "cockpit", damp: (_a, b) => b });   // settle at once: the roll IS the target
  const { ctx, G } = v;
  ctx.CockpitOpts = Object.assign({}, ctx.CockpitOpts || {}, {
    haloSize: () => 2, body: () => "standard", wheel: () => "gt", interior: () => "carbon", wheelHasScreen: () => false,
    layout: () => ({ wheelS: 1, wheelY: 0.6, wheelZ: 0.4 }),
  });
  ctx.Car3D.cockpitMirrorGlass = () => [];
  ctx.VisorOptics = { setCockpitOccluder() {} };
  // Identity roll curve: the drawn roll IS the damped steer fraction (_whlVis).
  ctx.CarMesh = new Proxy({}, { get: (_o, k) => k === "WHEEL_ROLL_LAMBDA" ? 12 : k === "cockpitWheelRoll" ? (x) => x
    : () => ({ carMesh: String(k) }) });
  Object.assign(G, { raceTimeOfDay: "day", track: { total: 5000, def: {} }, dashKph: (sp) => sp * 3.6, raceT: 0 });
  v.field(() => 1000);
  const base = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  let wheelM = null;
  G.gfx.draw = (mesh, m) => { if (mesh && mesh.carMesh === "getCockpitWheel") wheelM = Array.from(m); };
  const puppets = new Set();
  G.realRace = { owns: (c) => puppets.has(c) };
  const roll = (c) => {
    c._whlVis = 0;
    v.carDraw.drawCockpitRig(c, base, 1 / 60, {});
    assert.ok(wheelM, "the wheel draws");
    return Math.atan2(wheelM[1], wheelM[0]);
  };
  const LEFT_R60 = 1 / 60;   // +k is a LEFT bend; +steer is RIGHT
  const seat = G.player;
  Object.assign(seat, { gear: 3, rpm: 9000, speed: 50, energy: 0.5, human: true, steerVis: 0, kCur: LEFT_R60 });

  // The player driving: an untouched stick keeps the wheel straight through a bend (the arc never reaches the driver)…
  assert.ok(Math.abs(roll(seat)) < 1e-6, "the player's wheel ignores the bend");
  // …and the input turns it exactly as before: the damped, clamped steerVis.
  seat.steerVis = 0.4;
  assert.ok(Math.abs(roll(seat) - 0.4) < 1e-3, "the player's wheel shows the input (0.4)");
  seat.steerVis = 2;
  assert.ok(Math.abs(roll(seat) - 1) < 1e-3, "clamped to full lock");

  // WATCH: the same seat, now a replay puppet (steerVis stays 0): its wheel turns LEFT into the left bend.
  seat.steerVis = 0; puppets.add(seat);
  const want = -Math.atan(3.3 * LEFT_R60) / 0.5;   // atan(L·k) of the drawn wheelbase over WHEEL_STEER_VIS
  const p = roll(seat);
  assert.ok(p < -0.05, `the watched puppet's wheel rolls left, got ${p}`);
  assert.ok(Math.abs(p - want) < 0.05, `by the bend's Ackermann fraction ${want}, got ${p}`);
  seat.kCur = -LEFT_R60;
  assert.ok(roll(seat) > 0.05, "and right into a right bend");

  // A friend's car posed off the wire (#16477): human, no input here, so its bend too; the local player still not.
  puppets.clear(); G.netPlay = { owns: (c) => puppets.has(c) };
  assert.ok(Math.abs(roll(seat)) < 1e-6, "in a friend race the player's own wheel still ignores the bend");
  puppets.add(seat); G.realRace = { owns: () => false };
  assert.ok(roll(seat) > 0.05, "a friend's wheels turn right into a right bend");
  seat.kCur = LEFT_R60;
  assert.ok(roll(seat) < -0.05, "and left into a left one");
  seat.kCur = 0;
  assert.ok(Math.abs(roll(seat)) < 1e-6, "straight on a straight");

  // An AI car watched from the cockpit (not human) turns the same way, puppet or not.
  puppets.clear(); seat.human = false; seat.kCur = LEFT_R60;
  assert.ok(roll(seat) < -0.05, "an AI's wheel rolls with its bend");
});

test("the front wheels and the cockpit wheel share one visible steer", () => {
  const src = read("js/car/car-wheels.js"), draw = read("js/car/car-draw.js");
  assert.match(src, /let steerA = steerFrac\(c\) \* WSV;/, "the front wheels read steerFrac");
  assert.match(src, /if \(!arcSteered\(c\) && G\.STEER_SPEED_REF > 0\) steerA \/= /, "a driven car keeps the lock taper");
  assert.match(draw, /c\._whlVis = deps\.damp\(c\._whlVis == null \? 0 : c\._whlVis, steerFrac\(c\), CarMesh\.WHEEL_ROLL_LAMBDA, dt\);/);
});
