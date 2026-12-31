/* pace-consumers-vm.test.mjs — what js/game.js hands the audio and the smoke, driven at PACE other than 1 (#14929).
 *
 * PACE multiplies the accel curve, so a full-throttle pull is PACE x the standard one in raw m/s². The engine's
 * pull (driveAudio's axStd) and the launch smoke's 4.5 floor both read it through aStd(). With the raw value,
 * PACE 0.5 peaks near 3.2 m/s²: no wastegate, no load, and no getaway ever smokes. audio-tune.test.mjs hand-feeds
 * axStd, so only a driven car shows whether game.js converts it.
 * driveAudio also gates the DRIVING LINE's brake beep on its own switch (DrivingLineOpts.brakeCue(), ships OFF).
 *
 * The real js/game.js in the Node VM, rendered through the fake GLX; the audio sinks and Particles.tyreSmoke record.
 * Run: node --test tests/unit/pace-consumers-vm.test.mjs
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");

const PACES = [0.5, 1, 1.3];
let g = null, phys0 = null, clock = 1000;
const engine = [], smoke = [], beeps = [];

before(async () => {
  g = await createGame({
    carMeshes: false, storage: { sound: true, trackId: "monza" },
    // Particles is a frozen IIFE: trap its `var` assignment and swap tyreSmoke for a recorder of the intensity.
    onSandbox: (sb) => {
      let v;
      Object.defineProperty(sb, "Particles", { configurable: true, enumerable: true, get: () => v,
        set: (P) => { v = P && typeof P === "object" ? Object.assign({}, P, { tyreSmoke: (...a) => { smoke.push(a[5]); } }) : P; } });
    },
  });
  await g.race("monza", "day", "dry", { laps: 3 });
  g.apex.go();
  g.G.cars.forEach((c, i) => { if (!c.isPlayer) g.apex.retire(i, "bench"); });   // the player's smoke only
  g.G.headlessMode = false; g.G.soundOn = true;
  const A = g.sandbox.GameAudio;
  A.setSkid = () => {};
  A.setEngine = (...a) => { engine.push({ ax: a[5].ax, axStd: a[5].axStd }); };
  A.brakeCue = (u) => { beeps.push(u); };
  phys0 = { ...g.apex.tuning() };
});
after(() => { if (g) g.close(); });

function pump(n) {
  for (let i = 0; i < n; i++) { g.apex.setInput({ steer: 0, throttle: true }); clock += 1000 / 60; g.pumpFrame(clock); }
}
// A straight, full-throttle getaway from a crawl. Returns the smoke intensity frame by frame, from the first frame
// that smokes while under 3 m/s: past that the smoke also tapers with the real speed, which PACE does not scale.
function getaway(pace) {
  g.apex.setPhysics({ ...phys0, pace });
  g.apex.jump(0.02, 0.7 * pace, 0);
  g.G.player.axEstSm = 0;   // jump() keeps the smoothed pull of the drive before it
  engine.length = 0;
  const frames = [];
  for (let i = 0; i < 25; i++) {
    smoke.length = 0;
    pump(1);
    if (g.G.player.speed < 3 && smoke.length) frames.push(smoke[0]);
  }
  return frames;
}

test("the engine's pull is the car's acceleration on the standard scale, at any PACE", () => {
  for (const pace of PACES) {
    getaway(pace);
    assert.ok(engine.length > 0, `PACE ${pace}: setEngine ran`);
    const last = engine.at(-1);
    assert.ok(last.ax > 2, `PACE ${pace}: the car is pulling (${last.ax})`);
    for (const e of engine) assert.ok(Math.abs(e.axStd - e.ax / pace) < 1e-9, `PACE ${pace}: ax ${e.ax} gave axStd ${e.axStd}`);
  }
});

test("a full-throttle getaway smokes the tyres as hard at any PACE", () => {
  const ref = getaway(1);
  assert.ok(ref.at(-1) > 0.5, `premise: the standard getaway smokes (${ref})`);
  for (const pace of PACES) {
    const got = getaway(pace), n = Math.min(got.length, ref.length);
    assert.ok(n >= 5, `PACE ${pace}: only ${n} frames smoked under 3 m/s`);
    for (let i = 0; i < n; i++)
      assert.ok(Math.abs(got[i] - ref[i]) < 0.03, `PACE ${pace}, frame ${i}: smoke ${got[i].toFixed(3)} against ${ref[i].toFixed(3)} at PACE 1`);
  }
});

test("the DRIVING LINE brake beep sounds only with its switch ON", () => {
  g.apex.setPhysics(phys0);
  const opts = g.sandbox.DrivingLineOpts, was = opts.brakeCue();
  const drive = (on) => {
    opts.setBrakeCue(on);
    g.apex.jump(0.1, 80, 0);
    beeps.length = 0;
    pump(10);
    return beeps.length;
  };
  try {
    assert.ok(drive(true) > 0, "premise: ON, the cue is fed every frame");
    assert.equal(drive(false), 0, "OFF, the same drive never reaches GameAudio.brakeCue");
  } finally { opts.setBrakeCue(was); }
});
