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

// ── #15851: the wet road's braking loss at the sites #15216 left on dry brakes. Each wet row failed on tip 040c1c13;
// the dry rows pin that nothing moved there.
//   W1  at the top RACE PACE notch an AI car looked 1.7 s / 160 m ahead, less than a wet stop: it reached Monza's
//       corners up to 31 m/s over its own plan (dry 17).
//   W2  the caution shed braked at the dry rate on a slick that holds less.
//   W4  dropSpeed placed a car for a dry road in the rain.
//   W5  with the wheel state on, a slick's wet launch paid the wet loss, then the whole spin on top.
const DT = 1 / 60;

async function bootWet(t, wx, storage = {}) {
  const game = await createGame({ track: "monza", wx, tod: "day", pinCircuits: ["monza"], carMeshes: false, storage });
  t.after(() => game.close());
  game.apex.headless(true);
  return game;
}

/** The AI car alone on the road, every other retired. */
function soloAi(game) {
  const G = game.G, human = G.cars.findIndex((c) => c.human);
  game.apex.carRole(human, { human: false });
  game.apex.go();
  const me = G.cars.find((c, i) => i !== human);
  for (const c of G.cars) if (c !== me) c.retired = true;
  return me;
}

/** The player's car on a tread of its own choosing (not following the weather), rolling at `v`. */
function player(game, tread, v) {
  game.apex.go();
  game.apex.reset(0.02, v, 0);
  const p = game.G.cars.find((c) => c.human);
  for (const c of game.G.cars) if (c !== p) c.retired = true;
  p.wxFollow = false; p.tread = tread;
  return p;
}

test("#15851 W1: at the top pace an AI car sees far enough to stop on a wet road", { timeout: 120000 }, async (t) => {
  const game = await bootWet(t, "rain", { pace: 19 }), G = game.G, me = soloAi(game);
  const { AiDrive: AD, TrackLine, PhysicsConsts: PC } = game.sandbox;
  const wet = G.gripMult(me), pace = G.vTop() / PC.VMAX;
  let over = 0;
  for (let i = 0; i < 70 / DT; i++) {
    game.step(1, DT);
    if (me.launchOn || i % 4) continue;
    // The plan with 400 m of road in view, more than any stop needs.
    const samples = [];
    for (let d = 1; d < 400; d += 6) samples.push({ d, k: TrackLine.pathK(G.track, me.s + d) });
    const v = AD.brakeTarget({ traits: AD.traits(me), samples, latMax: PC.LAT_MAX, aeroLoad: me.aeroLoad, brake: PC.BRAKE * wet, grip: wet, pace, vmax: PC.VMAX, speed: me.speed });
    if (me.speed > v + 6) over += 4 * DT;
  }
  assert.ok(me.prog > 3500, `the car drove (${me.prog.toFixed(0)} m)`);
  assert.ok(over < 3, `${over.toFixed(1)} s well over the plan in 70 s of rain`);
});

test("#15851 W2: the caution shed asks no more than the wet tyre holds, and is unchanged where it holds half a pedal", { timeout: 120000 }, async (t) => {
  const shed = async (wx, tread) => {
    const game = await bootWet(t, wx), p = player(game, tread, 58);
    game.apex.caution(true);
    game.G._testInput = { steer: 0, throttle: false, brake: false };
    game.G.applyCaution({ level: 2, replay: true });
    game.step(3, DT);
    const v0 = p.speed;
    game.step(30, DT);
    return { a: (v0 - p.speed) / (30 * DT), grip: game.G.gripMult(p) };
  };
  const [dry, wets, slick] = [await shed("dry", 0), await shed("snow", 2), await shed("snow", 0)];
  assert.ok(slick.grip < 0.5 && wets.grip > 0.5, "the fixture straddles half a pedal");
  assert.ok(Math.abs(wets.a - dry.a) < 0.3, `full wets hold half a pedal: ${wets.a.toFixed(2)} vs dry ${dry.a.toFixed(2)}`);
  assert.ok(dry.a - slick.a > 1.2, `a slick on snow sheds slower: ${slick.a.toFixed(2)} vs dry ${dry.a.toFixed(2)}`);
});

test("#15851 W2: the pit lane's limiter asks no more than the wet tyre holds either", { timeout: 120000 }, async (t) => {
  const shed = async (wx, tread) => {
    const game = await bootWet(t, wx), p = player(game, tread, 58), G = game.G, a = game.apex;
    const at = G.wrapS(game.sandbox.PitLane.zoneOf(G.track).sIn + 10) / G.track.total;
    a.jump(at, 58, 0); a.jump(at, 58, a.pit().laneX);
    p.wxFollow = false; p.tread = tread;
    G._testInput = { steer: 0, throttle: false, brake: false };
    game.step(3, DT);
    const v0 = p.speed;
    game.step(20, DT);
    return { a: (v0 - p.speed) / (20 * DT), inLane: G.pits.inLane(p) || G.pits.onClosedLane(p) };
  };
  const [dry, wets, slick] = [await shed("dry", 0), await shed("snow", 2), await shed("snow", 0)];
  assert.ok(dry.inLane && wets.inLane && slick.inLane, "the limiter has the car");
  assert.ok(Math.abs(wets.a - dry.a) < 0.3, `full wets hold half a pedal: ${wets.a.toFixed(2)} vs dry ${dry.a.toFixed(2)}`);
  assert.ok(dry.a - slick.a > 1.2, `a slick on snow sheds slower: ${slick.a.toFixed(2)} vs dry ${dry.a.toFixed(2)}`);
});

test("#15851 W2: a yellow's queue cap is a speed the wet car can still brake from", { timeout: 120000 }, async (t) => {
  const game = await bootWet(t, "rain"), G = game.G, RC = game.sandbox.RaceControl;
  const me = soloAi(game), o = G.cars.find((c) => c !== me);
  game.apex.caution(true);
  game.step(Math.round(12 / DT), DT);
  o.retired = false; o.human = false;
  const wet = G.gripMult(me), B = game.sandbox.PhysicsConsts.BRAKE;
  G.applyCaution({ level: 1, sector: 0, replay: true });
  let worst = -Infinity, seen = 0;
  for (let i = 0; i < 6 / DT; i++) {
    const at = me.prog + Math.max(20, 110 - i * 0.3);   // a slow car ahead, off our line, coming back to us
    o.prog = at; o.s = G.wrapS(me.s + at - me.prog); o.x = me.x > 0 ? -5 : 5; o.speed = 8;
    game.step(1, DT);
    const gap = o.prog - me.prog;
    if (i > 90 && gap > 15) { seen++; worst = Math.max(worst, me.speed - Math.sqrt(64 + 2 * B * wet * gap)); }
  }
  assert.ok(RC && seen > 30, `held behind it (${seen})`);
  assert.ok(worst < 1.5, `${worst.toFixed(1)} m/s over what the wet brakes can shed`);
});

test("#15851 W4: a car dropped in on a wet road starts at a speed the wet road allows; dry is unchanged", { timeout: 120000 }, async (t) => {
  const drops = async (wx) => {
    const game = await bootWet(t, wx), G = game.G, v = [];
    for (let s = 0; s < G.track.total; s += 100) v.push(game.sandbox.RealRace.dropSpeed(G.track, s, G.vTop(), G.wrapS));
    return v;
  };
  const [dry, wet] = [await drops("dry"), await drops("rain")];
  assert.ok(wet.every((v, i) => v <= dry[i] + 1e-9), "never faster in the rain");
  assert.ok(Math.max(...wet.map((v, i) => dry[i] - v)) > 5, "much slower into a corner");
  assert.equal(Math.max(...wet), Math.max(...dry), "a straight is still top speed");
});

test("#15851 W5: wheel state on, a slick's wet launch pays the spin once, not the wet loss again", { timeout: 120000 }, async (t) => {
  const launch = async (wx, tread, on) => {
    const game = await bootWet(t, wx);
    game.sandbox.WheelState.setEnabled(on, false);
    const p = player(game, tread, 0);
    game.G._testInput = { steer: 0, throttle: true, brake: false };
    game.step(120, DT);
    return p.speed;
  };
  const cost = async (wx, tread) => 1 - (await launch(wx, tread, true)) / (await launch(wx, tread, false));
  const slick = await cost("rain", 0);
  assert.ok(slick > 0.05 && slick < 0.25, `spin costs a slick ${(slick * 100).toFixed(0)} % of its launch (was 32 %)`);
  assert.ok(Math.abs(await cost("rain", 2)) < 0.01, "a full wet does not spin");
  assert.ok(Math.abs(await cost("dry", 0)) < 1e-9, "dry: identical");
});
