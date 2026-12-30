/* ai-queue-reach-vm.test.mjs — #2565: an AI did not brake for a stationary car in its lane
 * until ~10 m. The queue/brake block was gated by qWin = max(16, followR + 6 + bonus), with no
 * closing-speed term. AiDrive.queueReach widens it to the braking distance of the closing rate;
 * the unit tests pin that it equals the old window when nothing is being caught (traffic is
 * unchanged), the VM test crawls the player round monza and releases one AI behind.
 * Run: node --test tests/unit/ai-queue-reach-vm.test.mjs */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { absSrc } from "../helpers/abs-src.mjs";

const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");

const BRAKE = 22, LCAR = 4.8;
const ctx = vm.createContext({ Math, console, Object, Array, Number, isFinite });
vm.runInContext("var Log={dbg(){},info(){},warn(){},err(){},error(){},ok(){}};", ctx);
ctx.window = ctx;
vm.runInContext(readFileSync(new URL("../../js/core/mat4.js", import.meta.url), "utf8"), ctx);
vm.runInContext(readFileSync(new URL("../../js/physics/consts.js", import.meta.url), "utf8"), ctx, { filename: absSrc("js/physics/consts.js") });
vm.runInContext(readFileSync(new URL("../../js/physics/ai-start.js", import.meta.url), "utf8"), ctx, { filename: absSrc("js/physics/ai-start.js") });
vm.runInContext(readFileSync(new URL("../../js/physics/ai-band.js", import.meta.url), "utf8"), ctx, { filename: absSrc("js/physics/ai-band.js") });   // AiDrive binds AiBand at eval (#9279)
vm.runInContext(readFileSync(new URL("../../js/physics/ai-drive.js", import.meta.url), "utf8"), ctx);
const A = vm.runInContext("AiDrive", ctx);

test("queueReach equals the base window when nothing is being caught (traffic unchanged)", () => {
  for (const base of [16, 22, 34]) {
    for (const [v, bv] of [[40, 40], [40, 50], [30, 0 + 30], [43, 40.5], [0, 0], [20, 17.1]])
      assert.equal(A.queueReach(base, v, bv, BRAKE, 1), base, `base ${base} v ${v} bv ${bv}`);
  }
  assert.equal(A.queueReach(16, 40, 0, 0, 1), 16, "no brake reference: base");
  // pack-racing closing rates stay inside the base window: 12 m/s closing needs only ~11 m
  assert.equal(A.queueReach(16, 62, 50, BRAKE, 1), 16);
});

test("queueReach grows with closing speed and never drops below the base", () => {
  const r42 = A.queueReach(16, 42, 0, BRAKE, 1), r54 = A.queueReach(16, 54, 0, BRAKE, 1);
  assert.ok(r42 >= 42 * 42 / (2 * BRAKE), `reach ${r42} covers the full-brake stopping distance`);
  assert.ok(r54 > r42 && r42 > 34);
  assert.ok(A.queueReach(80, 42, 0, BRAKE, 1) >= 80, "a wider base is kept");
});

test("the closing-rate floor rides the pace scale", () => {
  // a 3 m/s excess at pace-5 scale is 1.5 m/s at half scale: still 'not catching'
  assert.equal(A.queueReach(16, 1.4, 0, BRAKE, 0.5), 16);
  assert.ok(A.queueReach(16, 21, 0, BRAKE, 0.5) > 16);
});

let g = null;
before(async () => { g = await createGame({ track: "monza" }); });
after(() => { if (g) g.close(); });

// One AI `back` metres behind the player, 14 s. `crawl` holds the player at that forward speed; without it the
// held brake stops and then reverses it. Returns the speed reached, where braking began and the closest pass.
async function closeIn(back, crawl) {
  const P = g.apex;
  await g.race("monza");
  P.jump(0.1, 40, 0);
  P.headless(true);
  P.reset(0.3, 0, 0);
  const idx = P.rival(-back, 0).rival, me = g.G.cars.find((c) => c.human);
  let v0 = 0, onset = null, touched = null, clear = Infinity, ahead = 0;
  for (let i = 0; i < 60 * 14; i++) {
    if (crawl) me.speed = crawl;
    P.act({ steer: 0, throttle: false, brake: !crawl }, 1 / 60, 1);
    const cars = P.cars(), p = cars.find((c) => c.p), c = cars[idx];
    ahead = c.prog - p.prog;
    const gap = -ahead - LCAR;
    if (gap > 0 && c.speed > v0) v0 = c.speed;
    if (onset == null && v0 > 30 && gap > 0 && c.speed < v0 - 1.5) onset = { gap, v: v0 };
    if (Math.abs(ahead) < LCAR) clear = Math.min(clear, Math.abs(c.x - p.x));
    if (touched == null && (c.ct > 0 || p.ct > 0)) touched = c.speed;
  }
  P.headless(false);
  return { v0, onset, touched, clear, ahead };
}

test("an AI closing on a car crawling in its lane brakes from its stopping distance, with no contact", async () => {
  // A crawling car, not a parked one: since #14341 a parked car is driven round without braking (next test).
  const v = 5, r = await closeIn(150, v);
  assert.ok(r.v0 > 30, `the AI reached race speed (${r.v0.toFixed(1)} m/s)`);
  assert.ok(r.onset, "the AI braked at all");
  const need = (r.onset.v - v) ** 2 / (2 * BRAKE);   // without queueReach: 14.6 m, needs 23.3
  assert.ok(r.onset.gap >= need, `braking began at ${r.onset.gap.toFixed(1)} m, closing from ${r.onset.v.toFixed(1)} m/s needs ${need.toFixed(1)} m`);
  assert.equal(r.touched, null, `contact at ${r.touched} m/s`);
});

test("#14341: an AI closing on a stopped, then reversing player drives round it a lane clear", async () => {
  const r = await closeIn(300);   // before: it braked from 68 m, stopped on the player and touched it
  assert.ok(r.v0 > 30, `the AI reached race speed (${r.v0.toFixed(1)} m/s)`);
  assert.equal(r.touched, null, `contact at ${r.touched} m/s`);
  assert.ok(r.ahead > 20, `only ${r.ahead.toFixed(1)} m ahead after 14 s`);
  assert.ok(r.clear > 2.5, `passed ${r.clear.toFixed(2)} m to the side`);
});

test("on a wet road the AI sizes its braking behind another car on the brakes the road leaves it (#15216)", async () => {
  const D = g.sandbox.AiDrive, real = D.queueBrake, seen = [];
  D.queueBrake = (...a) => { seen.push(a[5]); return real(...a); };
  try {
    const refs = {};
    for (const wx of ["dry", "rain"]) {
      await g.race("monza", "day", wx); g.apex.headless(true); g.apex.go();
      seen.length = 0; g.step(600);
      assert.ok(seen.length > 0, `${wx}: some car queued`);
      refs[wx] = { min: Math.min(...seen), max: Math.max(...seen) };
    }
    assert.deepEqual(refs.dry, { min: BRAKE, max: BRAKE }, "dry: exactly the dry brake");
    assert.ok(refs.rain.max < BRAKE * 0.9, `rain: ${JSON.stringify(refs.rain)}`);
  } finally { D.queueBrake = real; }
});
