/* ai-pits-vm.test.mjs — the AI field makes its own pit stops, in the Node VM (tools/lib/game-vm.cjs).
 *
 * Tracker #14976 R24-R26: deleting the only `pits.think(c)` call, dropping the pit-lane limit for an AI, or fitting
 * the fallback compound instead of the plan's all stayed green, because every other test arms the stop, or calls
 * think(), by hand. Here nothing is armed by hand: 22 AI cars race 10 laps of Bahrain with TYRE WEAR on until the
 * whole field has stopped once, and the tests read what they did.
 *
 * R33 runs a second race with a safety car out before the planned stops.
 * #15005 (at the end): the cheaper pit tick against the code it replaced, one seeded race on each.
 *
 * Run: node --test tests/unit/ai-pits-vm.test.mjs   (~95 s, four races)
 */
import { test, before } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import vm from "node:vm";
import { join } from "node:path";
import { createRequire } from "node:module";
import { ROOT } from "../helpers/root.mjs";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const require = createRequire(import.meta.url);
const fs = require("node:fs");
const { createGame } = require("../../tools/lib/game-vm.cjs");

const SC_LAP = 3, SC_FRAC = 0.6;   // R33: the safety car comes out with the leader here, a lap before the first planned stops
const LAPS = 10, CAP_S = 760;   // the last planned stop is served near 680 s
const CODE = { soft: "S", medium: "M", hard: "H" }, CLASS = { S: "soft", M: "medium", H: "hard" };
let rows = [], limit = 0;

/** What AiStrategy.compoundFor would fit with no plan (the last lines of aiClassFor in js/race/pit-strategy.js). */
function fallbackFor(G, c, TyreModel, AiStrategy) {
  const left = Math.max(1, LAPS - c.lap + 1 - c.s / G.track.total);
  const dry = AiStrategy.compoundFor(left, (cls) => G.tyres.planLaps(TyreModel.AI_CLASS[cls].life, LAPS));
  return CLASS[c.tyre.code] === dry ? (dry === "medium" ? "hard" : "medium") : dry;
}

before(async () => {
  const g = await createGame({ track: "bahrain", carMeshes: false, storage: { tyreWear: "real" } });
  try {
    await g.race("bahrain", "day", "dry", { laps: LAPS });
    const { apex: a, G } = g;
    const { TyreModel, AiStrategy } = vm.runInContext("({ TyreModel, AiStrategy })", g.ctx);
    a.headless(true);
    a.carRole(G.cars.findIndex((c) => c.isPlayer), { human: false });   // a parked player ends the race early
    a.go();
    limit = G.pits.limit();
    rows = G.cars.filter((c) => c.pitPlan && c.pitPlan.stops > 0).map((c) => {
      c.dnfAt = null;   // no reliability retirements: every planned stop should happen
      return { c, code: c.code, grid: c.pitPlan.lapsAt[0], arm: null, boxed: false, done: false, laneTicks: 0, laneMax: 0, fitted: null };
    });
    for (let i = 0; i < CAP_S * 60 && rows.some((r) => !r.done); i++) {
      a.step(1 / 60, 1);
      for (const r of rows) {
        if (r.done) continue;
        const c = r.c;
        if (c.pitArmed && !r.arm) {
          r.arm = { lap: c.lap, why: c.pitWhy, due: c.pitPlan.lapsAt[0], planned: c.pitPlan.seq[1], next: c.pitNext && c.pitNext.code,
            fallback: fallbackFor(G, c, TyreModel, AiStrategy) };
        }
        if (c.pitState === "box") r.boxed = true;
        if (G.pits.inLane(c)) { r.laneTicks++; r.laneMax = Math.max(r.laneMax, c.speed); }
        else if (r.boxed) { r.done = true; r.fitted = c.tyre.code; }
      }
    }
  } finally { g.close(); }
});

const show = (list) => list.map((r) => `${r.code} ${JSON.stringify({ ...r, c: undefined })}`).join("\n");

test("#14976 R24: every AI with a planned stop calls it on its planned lap and is served", () => {
  assert.ok(rows.length >= 20, `control: a field with planned stops (${rows.length})`);
  const missed = rows.filter((r) => !r.arm || !r.done);
  assert.equal(missed.length, 0, `never boxed:\n${show(missed)}`);
  const planned = rows.filter((r) => r.arm.why === "plan");
  assert.ok(planned.length > rows.length / 2, `${planned.length} of ${rows.length} stops are "plan" calls`);
  const wrongLap = planned.filter((r) => r.arm.lap !== r.arm.due || r.arm.due < 2);
  assert.equal(wrongLap.length, 0, `called off the planned lap:\n${show(wrongLap)}`);
  assert.ok(planned.some((r) => r.arm.due === r.grid), "control: some car kept the stop lap it was given on the grid");
});

test("#14976 R25: an AI holds the pit-lane limit from the entry line to the exit line", () => {
  assert.ok(limit > 10, `control: a real limit (${limit} m/s)`);
  const inLane = rows.filter((r) => r.laneTicks > 60);
  assert.ok(inLane.length >= 20, `control: ${inLane.length} cars were timed in the lane`);
  assert.ok(inLane.some((r) => r.laneMax > limit * 0.98), "control: the limit is what holds the cars, not something slower");
  const over = inLane.filter((r) => r.laneMax > limit + 0.1);
  assert.equal(over.length, 0, `over the ${limit.toFixed(2)} m/s limit:\n${show(over)}`);
});

test("#14976 R26: an AI fits its plan's compound, also where the no-plan rule would fit another", () => {
  const served = rows.filter((r) => r.arm && r.fitted);
  const differs = served.filter((r) => r.arm.planned !== r.arm.fallback);
  assert.ok(differs.length >= 3, `control: ${differs.length} cars planned a compound the fallback would not pick`);
  const wrong = served.filter((r) => r.arm.next !== CODE[r.arm.planned] || r.fitted !== CODE[r.arm.planned]);
  assert.equal(wrong.length, 0, `not the planned compound:\n${show(wrong)}`);
});

test("#14976 R33: a safety car brings an AI in before its planned lap, and that stop is served", async () => {
  const g = await createGame({ track: "bahrain", carMeshes: false, storage: { tyreWear: "real" } });
  try {
    await g.race("bahrain", "day", "dry", { laps: LAPS });
    const { apex: a, G } = g;
    a.headless(true);
    a.carRole(G.cars.findIndex((c) => c.isPlayer), { human: false });
    a.go();
    const cars = G.cars.filter((c) => c.pitPlan && c.pitPlan.stops > 0);
    for (const c of cars) c.dnfAt = null;
    const calls = new Map();
    const watch = () => {
      for (const c of cars) {
        if (c.pitArmed && !calls.has(c)) {
          calls.set(c, { code: c.code, lap: c.lap, due: c.pitPlan.lapsAt[0], why: c.pitWhy, from: c.tyre.code, planned: CODE[c.pitPlan.seq[1]], boxed: false, out: false });
        }
        const r = calls.get(c);
        if (!r || r.out) continue;
        if (r.inLap == null && G.pits.inLane(c)) r.inLap = c.lap;
        if (c.pitState === "box") r.boxed = true;
        else if (r.boxed && !G.pits.inLane(c)) { r.out = true; r.fitted = c.tyre.code; r.stops = c.pitStops; }
      }
    };
    for (let i = 0; i < 400 * 60 && !cars.some((c) => c.lap >= SC_LAP && c.s > SC_FRAC * G.track.total); i++) { a.step(1 / 60, 1); watch(); }
    assert.equal(calls.size, 0, `control: nobody was called in on green: ${show([...calls.values()])}`);
    G.holdCaution(3, "SAFETY CAR");
    const early = () => [...calls.values()].filter((r) => r.why === "caution" && r.lap < r.due);
    // 180 s covered the old caution wear. With the slower caution set, a call just
    // past pit entry needs a full lap at safety-car pace: the slowest early stop
    // left the lane 313.68 s after the caution (#16674). Cap is that time plus ~20%.
    for (let i = 0; i < 377 * 60 && !(early().length && early().every((r) => r.out)); i++) { a.step(1 / 60, 1); watch(); }
    assert.equal(G.cautionLevel(), 3, "control: the safety car is still out");
    assert.ok(early().length >= 3, `${early().length} cars were called in early by the safety car:\n${show([...calls.values()])}`);
    const unserved = early().filter((r) => !r.out || !(r.inLap < r.due) || r.stops !== 1 || r.fitted !== r.planned || r.fitted === r.from);
    assert.equal(unserved.length, 0, `called in early but not served as planned:\n${show(unserved)}`);
  } finally { g.close(); }
});

// ── #15005 R1-7, R1-17, R2-21, R2-22: the cheaper pit tick ──
// The same seeded 22-car race runs on the shipped source and on the code those rows replaced (BEFORE). Every primitive
// car field, the plan, the next set and the tyre log must match bit for bit at each sample, and each cost must be lower. The one field allowed to differ is `_stuckFrom`
// on a driver who can make no rival call: only the undercut reads it. If an edit moves one of the shipped texts, update
// it here with the same meaning, or drop that row's pair with a reason. PIT_TICK_PRINT=1 prints the counts.
const WALL = "js/physics/ai-pitwall.js", STRATEGY = "js/race/pit-strategy.js", LANE = "js/race/pit-lane.js";

/** [file, the shipped text, the text it replaced]. */
const BEFORE = [
  // R1-7: the field walk ran before the temper was read.
  [WALL, "const near = temper ? rivalsOf(c, world) : null;",
    "const near = !plan.scripted && !c._rivalStop && AiStrategy.rivalReach(stopsLeft, lapsToStop, wear) ? rivalsOf(c, world) : null;\n" +
    "    temper = near ? AiStrategy.strategyTemper(c) : null;"],
  // R1-17: the pit loss was priced per car.
  [STRATEGY, 'function lossS() { return stepRead(16, "loss", lossAt); }', "function lossS() { return lossAt(STRAIGHT_V); }"],
  // R2-21: boxHeld walked the field through boxBusy and again for the lane; update() asked boxBusy all down the lane.
  [LANE, "function boxBusy(c) { return boxHeld(c, -Infinity); }", `function boxBusy(c) { globalThis.__pitTick.boxWalk++;
      const zz = z(), t = G.track;
      if (!zz || !t || !c) return false;
      const cars = G.cars;
      if (!cars || cars.length < 2) return false;
      const mine = boxThroughFor(c, zz, t.total);
      for (let i = 0; i < cars.length; i++) {
        const o = cars[i];
        if (o === c || !o || o.retired || o.pitState !== "box") continue;
        if (Math.abs(boxThroughFor(o, zz, t.total) - mine) < 1e-6) return true;
      }
      return false;
    }`],
  [LANE, "if (!cars || !zz || !t) return false;\n", `const busy = boxBusy(c); if (busy || !cars || !zz || !t) return busy;
      for (let i = 0; i < cars.length; i++) {
        const o = cars[i], g = o && o !== c && !o.retired && o.pitState === "lane" ? toBox(o) : NaN;
        if ((g >= 0 || (g >= -BOX_TOL * 2 && Math.abs(o.speed || 0) > G.vTop() * BOX_SPEED_FRAC * 0.05)) && g < togo && Math.abs(boxThroughFor(o, zz, t.total) - boxThroughFor(c, zz, t.total)) < 1e-6) return true;
      }
      return false;
`],
  [LANE, "// Asked only where a car could latch:", "globalThis.__pitTick.latchAsk++; if (boxBusy(c)) return;\n      // Asked only where a car could latch:"],
  // R2-22: the road was looked up before the car was known to be guided.
  [LANE, 'if (st !== "lane" && st !== "box" && st !== "out" && (c.human || !c.pitArmed)) return want;', ""],
];

/** Counters put into both builds, so the cost is a count and not a clock. */
const COUNT = [
  [WALL, "function rivalsOf(c, world) {", "rivalScan"],
  [STRATEGY, "function lossAt(roadFrac = STRAIGHT_V) {", "lossPriced"],
  [LANE, "function boxHeld(c, togo) {", "boxWalk"],
  [LANE, "Math.abs(c.speed) < G.vTop() * BOX_SPEED_FRAC) {", "latchAsk"],   // update()'s own boxBusy ask, apart from the walks
  [LANE, "function boxThroughFor(c, zz, L) {", "boxLookup"],
  [LANE, "function roadOf(c) {", "roadLookup"],
];

function swap(src, file, from, to) {
  assert.equal(src.split(from).length, 2, `${file} holds this text exactly once: ${from.slice(0, 90)}`);
  return src.replace(from, () => to);
}

function build(file, src, before) {
  if (before) for (const [f, now, was] of BEFORE) if (f === file) src = swap(src, file, now, was);
  for (const [f, head, name] of COUNT) if (f === file) src = swap(src, file, head, `${head} globalThis.__pitTick.${name}++;`);
  return src;
}

/** Runs `fn` with the three modules served patched, whoever reads them through node:fs. */
async function withSources(before, fn) {
  const real = fs.readFileSync, served = new Set();
  fs.readFileSync = function (path, ...rest) {
    const out = real.call(this, path, ...rest);
    const file = typeof out === "string" && [WALL, STRATEGY, LANE].find((f) => String(path).replaceAll("\\", "/").endsWith("/" + f));
    if (!file) return out;
    served.add(file);
    return build(file, out, before);
  };
  try { return await fn(served); } finally { fs.readFileSync = real; }
}

/** Every primitive field of every car, exact (a double prints to its shortest round-trip form; -0 is kept apart). */
function state(G, canUndercut) {
  return G.cars.map((c) => Object.keys(c).sort().map((k) => {
    const v = c[k];
    if (k === "_stuckFrom" && !canUndercut(c)) return "";
    if (v !== null && typeof v === "object") return "";
    if (typeof v === "function") return "";
    return k + "=" + (Object.is(v, -0) ? "-0" : String(v));
  }).join(";") + "|" + JSON.stringify([c.pitPlan, c.pitNext, c.tyreLog])).join("\n");
}

/** AiPitWall alone, on the real strategy and ratings modules. */
function wall(before) {
  const ctx = vm.createContext({ Math, console, Float32Array });
  seedLog(ctx);
  ctx.window = ctx;
  ctx.__pitTick = { rivalScan: 0 };
  for (const f of ["js/core/mat4.js", "js/core/hash32.js", "js/data/driver-ratings.js", "js/physics/consts.js", "js/data/teams.js", "js/car/parts.js",
    "js/physics/tyre-model.js", "js/physics/ai-strategy.js", "js/physics/ai-start.js", "js/physics/ai-band.js", "js/physics/ai-drive.js", WALL, "js/race/race-control.js"]) {
    const src = fs.readFileSync(join(ROOT, f), "utf8");
    vm.runInContext(f === WALL ? build(f, src, before) : src, ctx, { filename: absSrc(f) });
  }
  return { think: vm.runInContext("AiPitWall", ctx).think, n: ctx.__pitTick };
}

// The race below makes planned and weather calls only, so the two RIVAL calls are compared here.
test("R1-7: over 6000 seeded cars the wall makes the same call, cover and undercut included, on fewer field walks", () => {
  const TRACK_M = 5000, LAPS = 20, was = wall(true), now = wall(false), why = {};
  let seed = 15005;
  const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  const pick = (list) => list[Math.floor(rnd() * list.length)];
  for (let i = 0; i < 6000; i++) {
    const lap = 6 + Math.floor(rnd() * 5), stop = lap + pick([0, 1, 2, 2, 3]), speed = 30 + rnd() * 40, prog = lap * TRACK_M + rnd() * TRACK_M;
    const c = { speed, prog, s: prog % TRACK_M, lap, pitStops: 0, pitState: "none", pitArmed: false, _rivalStop: rnd() < 0.1, _stuckFrom: null,
      craft: 0.6 + rnd() * 0.4, experience: 0.5 + rnd() * 0.5, awareness: 0.5 + rnd() * 0.5, tyre: { tread: 0, code: "M" }, tyreWear: rnd() * 1.1,
      pitPlan: { stops: 1, seq: ["medium", "hard"], lapsAt: [stop], pitLossLaps: 0.2, loadK: 1, scripted: rnd() < 0.05 } };
    const field = [-1, -1, 1, 1].map((side) => ({ prog: prog + side * rnd() * 3 * speed, pitStops: pick([0, 0, 0, 1]), pitState: pick(["none", "none", "lane", "box"]) }));
    const caution = pick([0, 0, 0, 0, 2, 3]), life = 8 + rnd() * 14;
    const run = (w) => {
      const car = structuredClone(c), cars = [car, ...structuredClone(field)], calls = [];
      for (let k = 0; k < 3; k++) {   // half a lap apart: the stuck latch has to carry over
        calls.push(w.think(car, { persona: "ai", laps: LAPS, flagOut: false, flyingOwns: false, caution, wantTread: 0, wetness: 0, track: { total: TRACK_M }, cars,
          isOut: () => false, treadLapsLeft: null, arc: null, refLapS: () => 90, tyres: { spent: (o) => o.tyreWear, planLaps: (l) => l * life } }));
        for (const o of cars) o.prog += TRACK_M / 2;
      }
      return calls;
    };
    const a = run(was), b = run(now);
    assert.deepEqual(b, a, `car ${i}: ${JSON.stringify(c)}`);
    for (const r of b) why[r] = (why[r] || 0) + 1;
  }
  for (const r of ["cover", "undercut", "caution", "plan"]) assert.ok(why[r] > 20, `anti-vacuity: ${r} calls are in the sample (${JSON.stringify(why)})`);
  if (process.env.PIT_TICK_PRINT) console.log("PIT_WALL", was.n.rivalScan, now.n.rivalScan, JSON.stringify(why));
  assert.ok(now.n.rivalScan < was.n.rivalScan, `field walks: ${was.n.rivalScan} before, ${now.n.rivalScan} after`);
});

const STEPS = 640 * 60, EVERY = 20, RAIN_AT = 520 * 60;   // the planned stops, then rain on a field that is on slicks

async function race(before) {
  return withSources(before, async (served) => {
    const g = await createGame({ carMeshes: false, storage: { tyreWear: "real" }, search: "?seed=1" });
    try {
      const n = { rivalScan: 0, lossPriced: 0, boxWalk: 0, latchAsk: 0, boxLookup: 0, roadLookup: 0 };
      vm.runInContext("(n) => { globalThis.__pitTick = n; }", g.ctx)(n);
      await g.race("redbull", "day", "dry", { laps: 10 });
      assert.deepEqual([...served].sort(), [WALL, LANE, STRATEGY].sort(), "the VM ran the patched modules");
      const { apex: a, G } = g, S = vm.runInContext("AiStrategy", g.ctx);
      const canUndercut = (c) => S.strategyTemper(c).attack >= S.STRAT.TEMPER.ATTACK_MIN || S.strategyTemper(c).react >= S.STRAT.TEMPER.REACT_MIN;
      a.headless(true); G.player.human = false; a.go();
      const marks = [], why = {}, was = new Map();
      let stops = 0, laneTogether = 0;
      for (let i = 0; i < STEPS; i += EVERY) {
        if (i === RAIN_AT) a.weatherArc("dry", "rain", 120);
        g.step(EVERY);
        marks.push(crypto.createHash("sha256").update(state(G, canUndercut)).digest("hex"));
        let lane = 0;
        for (const c of G.cars) {
          if (c.pitArmed && !was.get(c)) why[c.pitWhy] = (why[c.pitWhy] || 0) + 1;
          was.set(c, c.pitArmed);
          if (c.pitState === "lane" || c.pitState === "box") lane++;
        }
        laneTogether = Math.max(laneTogether, lane);
      }
      for (const c of G.cars) stops += c.pitStops | 0;
      return { n: { ...n }, marks, why, stops, laneTogether, cautious: G.cars.filter((c) => !canUndercut(c)).length };
    } finally { g.close(); }
  });
}

test("the cheaper pit tick runs the same race, bit for bit, on fewer scans, prices, walks and lookups", async () => {
  const was = await race(true), now = await race(false);
  if (process.env.PIT_TICK_PRINT) console.log("PIT_TICK", JSON.stringify({ was: was.n, now: now.n, why: now.why, stops: now.stops, laneTogether: now.laneTogether, cautious: now.cautious }));
  const at = was.marks.findIndex((m, i) => m !== now.marks[i]);
  assert.equal(at, -1, `the two races part by step ${(at + 1) * EVERY}`);
  assert.equal(was.marks.length, now.marks.length);
  assert.ok(now.stops >= 10 && now.laneTogether >= 2, `anti-vacuity: the field stops, several at once (${now.stops} stops, ${now.laneTogether} together)`);
  assert.ok(now.why.plan > 0 && now.why.weather > 0, `anti-vacuity: planned and weather calls (${JSON.stringify(now.why)})`);
  assert.ok(now.cautious >= 1, "anti-vacuity: the grid has drivers who can use no rival call");
  for (const k of Object.keys(now.n)) {
    assert.ok(now.n[k] < was.n[k], `${k}: ${was.n[k]} before, ${now.n[k]} after`);
  }
});
