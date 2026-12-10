/* wet-predicates-pin.test.mjs — characterization pin for #9198 row 5 (the wetness
 * predicates move from game.js onto the WeatherArc instance).
 *
 * Pins, on the real booted game: TyreModel's WET_ROAD / RAIN ladder; the road
 * gate (isWetRoad = lap-mean wetness >= WET_ROAD) across a dry→rain arc; the
 * per-car gate (isWetAt = the surface under that car >= WET_ROAD); the drizzle
 * reseed rule (static wet road below RAIN, no arc → the drizzle tier). The `W()`
 * accessor reads the predicates wherever they live, so the assertions run
 * unchanged before and after the move.
 *
 * Run: node --test tests/unit/wet-predicates-pin.test.mjs
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { createRequire } from "node:module";
const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");

let g;
// Record every Particles.rainSeed(drizzle) argument (the global is wrapped as it evaluates).
function spyRainSeed(rel, ctx) {
  if (rel !== "js/fx/particles.js") return;
  vm.runInContext(`globalThis.__seeds = []; Particles = Object.assign({}, Particles, { __rs: Particles.rainSeed,
    rainSeed(d) { __seeds.push(!!d); return Particles.__rs(d); } })`, ctx, { filename: "wet-predicates-pin:spy" });
}
before(async () => { g = await createGame({ track: "monza", onEval: spyRainSeed }); });
after(() => g?.close());

/** The three predicates, wherever they live (G before the move, the WeatherArc instance after). */
const W = () => g.G.wxArc || { isWetRoad: () => g.G.isWetRoad(), isWetAt: (c) => g.G.isWetAt(c), seedDrizzle: () => g.G.initRainDrops() };
const seeds = () => vm.runInContext("__seeds", g.ctx);

async function raceDry() {
  g.G.daily.stop();
  g.G.timeTrial = true;
  g.G.raceWeather = "dry";
  await g.G.startRace();
  g.apex.go();
  g.apex.headless(true);
  g.apex.step(0, 1);
}

test("TyreModel's wet ladder: WET_ROAD 0.25 (inters), RAIN 0.72 (full wets)", () => {
  const TM = g.ctx.TyreModel;
  assert.equal(TM._t.WET_ROAD, 0.25);
  assert.equal(TM.RAIN, 0.72);
  assert.deepEqual([0, 0.2499, 0.25, 0.7199, 0.72, 1].map((w) => TM.treadFor("dry", w)), [0, 0, 1, 1, 2, 2]);
});

test("isWetRoad is the lap-mean wetness against WET_ROAD across a dry→rain arc", async () => {
  await raceDry();
  g.apex.weatherArc("dry", "rain", 100);
  const seen = new Set();
  for (let t = 0; t <= 100; t += 2.5) {
    g.G.weatherArc.t = t;
    const w = g.G.trackWetness(), wet = W().isWetRoad();
    if (Math.abs(w - 0.25) > 1e-9) assert.equal(wet, w >= 0.25, `t=${t} wetness=${w}`);
    seen.add(wet);
  }
  assert.deepEqual([...seen].sort(), [false, true], "the sweep crosses WET_ROAD");
  g.apex.weather("dry");
});

test("isWetAt reads the surface under the car (its grip), not the lap mean", async () => {
  await raceDry();
  const TM = g.ctx.TyreModel, gTh = TM.weatherGrip(0, 0.25), cars = g.G.cars;
  g.apex.weatherArc("dry", "rain", 100);
  const seen = new Set();
  for (let t = 0; t <= 100; t += 5) {
    g.G.weatherArc.t = t;
    for (const c of cars.slice(0, 6)) {
      const grip = g.G.gripMult({ tread: 0, s: c.s, x: c.x }), wet = W().isWetAt(c);
      if (Math.abs(grip - gTh) > 1e-9) assert.equal(wet, grip < gTh, `t=${t} car s=${c.s} grip=${grip}`);
      seen.add(wet);
    }
  }
  assert.deepEqual([...seen].sort(), [false, true], "the sweep crosses WET_ROAD under the cars");
  g.apex.weather("dry");
  g.apex.step(0, 1);
  assert.equal(W().isWetAt(g.G.player), false, "static dry: dry under the player");
  g.apex.weather("rain");
  g.apex.step(0, 1);
  assert.equal(W().isWetAt(g.G.player), true, "static rain: wet under the player");
  g.apex.weather("dry");
});

test("the drizzle reseed: static wet road below RAIN with no arc is the drizzle tier; rain, dry or a live arc is not", async () => {
  await raceDry();
  const seed = () => { const n = seeds().length; W().seedDrizzle(); const s = seeds(); assert.equal(s.length, n + 1, "one rainSeed per call"); return s[s.length - 1]; };
  const at = (weather) => { g.apex.weather(weather); g.apex.step(0, 1); assert.equal(g.G.weatherArc, null, "fixture: static weather, no arc"); return seed(); };
  assert.equal(at("wet"), true, "static wet: drizzle");
  assert.equal(at("rain"), false, "static rain: the full tier");
  assert.equal(at("dry"), false, "static dry: not drizzle");
  g.apex.weatherArc("dry", "rain", 100);
  g.G.weatherArc.t = 60;
  const w = g.G.trackWetness();
  assert.ok(w >= 0.25 && w < 0.72, "fixture: a live arc on a wet-not-raining road, got " + w);
  assert.equal(seed(), false, "a live arc reserves the full pool");
  g.apex.weather("dry");
});
