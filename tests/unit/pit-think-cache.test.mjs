/* PitLane strategy reads: lazy per-step weather/caution reuse, live dev calls,
 * tick invalidation and unchanged real AiDrive decisions. Node VM, no browser. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

function session({ level = 0, weather = "dry", wetness = 0, fallback = false } = {}) {
  const ctx = vm.createContext({ Math, console, Float32Array });
  seedLog(ctx);
  ctx.window = ctx;
  for (const path of ["js/core/mat4.js", "js/physics/consts.js", "js/data/teams.js",
    "js/car/parts.js", "js/physics/tyre-model.js", "js/physics/ai-strategy.js",
    "js/physics/ai-start.js", "js/physics/ai-band.js", "js/physics/ai-drive.js", "js/physics/ai-pitwall.js", "js/race/pit-geom.js", "js/race/race-control.js", "js/race/session-kind.js", "js/race/pit-strategy.js", "js/race/pit-lane.js"]) {
    vm.runInContext(readFileSync(new URL("../../" + path, import.meta.url), "utf8").replace(/^const RaceControl\b/m, "var RaceControl"), ctx,
      { filename: absSrc(path) });
  }
  const T = vm.runInContext("TyreModel", ctx);
  const counts = { caution: 0, wetness: 0, flag: 0 };
  const state = { level, wetness, flagged: false };
  ctx.RaceControl = { ...ctx.RaceControl, flagOut: () => { counts.flag++; return state.flagged; } };   // the real isOut (#7883 R2)
  const G = {
    track: { total: 5386, n: 1346, def: {} }, vTop: () => 60, lapsTarget: 25,
    raceWeather: weather, cars: [], ranked: [],
    trackWetness: () => { counts.wetness++; return state.wetness; },
    tyres: { on: () => true, spent: (c) => c.tyreWear || 0,
      planLaps: (life, laps) => life * laps, classRecord: T.classRecord },
  };
  if (fallback) G.cautionInfo = () => { counts.caution++; return { level: state.level }; };
  else G.cautionLevel = () => { counts.caution++; return state.level; };
  const pits = vm.runInContext("PitLane", ctx).create(G);
  const car = (props = {}) => ({
    local: false, human: false, speed: 40, s: 1000, x: 0, prog: 1000, lap: 3,
    tyre: T.classRecord("medium"), tyreWear: 0, pitState: "none", pitStops: 0,
    pitPlan: { stops: 1, seq: ["medium", "hard"], lapsAt: [12], pitLossLaps: 0.2 },
    ...props,
  });
  return { pits, G, state, counts, car, T, ctx };
}

test("one lazy weather/caution read serves the AI field in a step", () => {
  const s = session();
  s.pits.stepBegin();
  assert.deepEqual(s.counts, { caution: 0, wetness: 0, flag: 0 }, "begin is not an eager sample");
  for (let i = 0; i < 6; i++) assert.equal(s.pits.think(s.car()), "");
  assert.deepEqual(s.counts, { caution: 1, wetness: 1, flag: 1 });
  s.pits.stepEnd();
  assert.deepEqual(s.counts, { caution: 1, wetness: 1, flag: 1 }, "end is not a sample either");
});

test("outside the bracket, each call reads live weather and both caution sites", () => {
  const s = session();
  s.pits.stepBegin(); s.pits.think(s.car()); s.pits.stepEnd();
  assert.equal(s.pits.think(s.car()), "");
  assert.deepEqual(s.counts, { caution: 3, wetness: 2, flag: 2 });
  s.G.raceWeather = "rain"; s.state.wetness = 0.8;
  const wet = s.car();
  assert.equal(s.pits.think(wet), "weather");
  assert.equal(wet.pitNext.tread, 2, "a live dev call selects the actual wet class");
  s.state.level = 4;
  assert.equal(s.pits.think(s.car()), "", "a newly red flag is live too");
  assert.deepEqual(s.counts, { caution: 6, wetness: 3, flag: 4 });
});

test("a weather-only stop must pay with the remaining distance after service", () => {
  const { pits, G, T, car } = session({ weather: "wet", wetness: 0.5 });
  const freshWets = (lap) => car({
    lap, s: 0.94 * G.track.total, tyre: T.classRecord("wet"), pitStops: 1,
  });
  assert.equal(pits.think(freshWets(19)), "weather");
  const late = freshWets(20);
  assert.equal(pits.think(late), "");
  assert.equal(late.pitArmed, undefined);
});

test("each new step invalidates cached zeroes, wet weather and the fallback caution reader", () => {
  const s = session({ fallback: true });
  s.pits.stepBegin(); assert.equal(s.pits.think(s.car()), ""); s.pits.stepEnd();
  s.G.raceWeather = "rain"; s.state.wetness = 0.8;
  s.pits.stepBegin();
  for (let i = 0; i < 3; i++) assert.equal(s.pits.think(s.car()), "weather");
  s.pits.stepEnd();
  assert.deepEqual(s.counts, { caution: 2, wetness: 2, flag: 2 });
  s.state.level = 4;
  s.pits.stepBegin(); assert.equal(s.pits.think(s.car()), ""); s.pits.stepEnd();
  assert.deepEqual(s.counts, { caution: 3, wetness: 2, flag: 3 }, "red does not read tread");
  s.state.level = 0; s.G.raceWeather = "dry"; s.state.wetness = 0;
  s.pits.stepBegin(); assert.equal(s.pits.think(s.car()), ""); s.pits.stepEnd();
  assert.deepEqual(s.counts, { caution: 4, wetness: 3, flag: 4 });
});

test("early exits preserve lazy reads and cannot seed another AI's memo", () => {
  const s = session();
  s.pits.stepBegin();
  for (const c of [null, s.car({ pitPlan: null }), s.car({ human: true }),
    s.car({ pitArmed: true }), s.car({ lap: 25 })]) assert.equal(s.pits.think(c), "");
  assert.deepEqual(s.counts, { caution: 0, wetness: 0, flag: 0 });
  s.state.flagged = true;
  assert.equal(s.pits.think(s.car()), "");
  assert.deepEqual(s.counts, { caution: 0, wetness: 0, flag: 1 });
  s.pits.stepEnd();
  s.state.flagged = false;
  s.pits.stepBegin(); assert.equal(s.pits.think(s.car()), ""); s.pits.stepEnd();
  assert.deepEqual(s.counts, { caution: 1, wetness: 1, flag: 2 });
});

test("bracketed and live paths produce identical real strategy decisions and car writes", () => {
  let cases = 0, weatherPays = 0, weatherRefused = 0;
  const desiredTreads = new Set(), treadPairs = new Set();
  // Both sides and exact values of the real tyre thresholds, plus intermediate
  // and standing water. A dry-named race must still use its actual road state.
  for (const weather of ["dry", "rain"]) for (const wetness of [0.249, 0.25, 0.5, 0.719, 0.72, 0.8]) {
    for (const level of [0, 2, 3, 4]) {
      const s = session({ weather, wetness, level });
      const desired = s.T.treadFor(weather, wetness);
      desiredTreads.add(desired);
      for (const tread of [0, 1, 2]) for (const lap of [3, 12]) {
        const props = { lap, tyre: s.T.classRecord(["medium", "inter", "wet"][tread]) };
        const live = s.car(props), cached = s.car(props);
        const expected = s.pits.think(live);
        s.pits.stepBegin();
        assert.equal(s.pits.think(s.car(props)), expected, "first AI seeds this step lazily");
        const actual = s.pits.think(cached);
        s.pits.stepEnd();
        const row = `${weather}, wetness ${wetness}, caution ${level}, tread ${tread}, lap ${lap}`;
        assert.equal(actual, expected, row);
        assert.equal(JSON.stringify(cached), JSON.stringify(live), row + ": car writes");
        if (level === 4) assert.equal(actual, "", row + ": red never boxes");
        else if (desired !== tread) {
          // #7671: the wrong-tread stop must pay back in the laps left (AiStrategy.treadPays).
          const gain = 1 / Math.sqrt(s.T.weatherGrip(tread, wetness)) - 1 / Math.sqrt(s.T.weatherGrip(desired, wetness));
          if (gain > 0 && (s.G.lapsTarget - lap + 1) * gain >= 0.2) {
            assert.equal(actual, "weather", row);
            assert.equal(cached.pitNext.tread, desired, row + ": selected tread");
            weatherPays++;
          } else { assert.notEqual(actual, "weather", row + ": a stop that cannot pay"); weatherRefused++; }
        } else if (desired === 0 && lap === 12 && level === 0) assert.equal(actual, "plan", row);
        treadPairs.add(`${desired}:${tread}`);
        cases++;
      }
    }
  }
  assert.deepEqual([...desiredTreads].sort(), [0, 1, 2]);
  assert.equal(treadPairs.size, 9, "every desired/fitted tread match and mismatch pair");
  assert.ok(weatherPays > 0 && weatherRefused > 0, `both payback branches covered: ${weatherPays} paid, ${weatherRefused} refused`);
  assert.equal(cases, 288);
});

// #10721 R2: on lap 1 under a live shower cell every AI car on slicks asks recommendedTread for the reference lap
// (Quali.lapTime, a full-lap integration). One step of the field reads it once; answers match the live path.
test("one reference-lap read serves a lap-1 shower step for the whole field (#10721)", () => {
  const s = session({ weather: "rain", wetness: 0.8 });
  let poles = 0, pays = 0;
  s.ctx.WeatherArc = { showerStopPays: (arc, want, entry, finish) => { pays++; return finish - entry > 40; } };
  s.G.referencePole = () => { poles++; return 90; };
  s.G.weatherArc = { cell: {}, w0: 0.1, t: 0 };
  const field = Array.from({ length: 20 }, (_, i) => s.car({ lap: 1, lastLap: 0, s: 100 + i * 250, prog: 100 + i * 250 }));
  const live = field.map((c) => s.pits.recommendedTread(c));
  assert.equal(poles, 20, "outside the bracket each call is live");
  assert.equal(live.filter((t) => t === 2).length > 0, true, "the shower path ran and could pay");
  poles = 0; pays = 0;
  s.pits.stepBegin();
  for (const c of field) s.pits.think(c);
  s.pits.stepEnd();
  assert.ok(pays >= 20, `every car reached the shower check (${pays})`);
  assert.ok(poles <= 1, `20 AI cars, one step: ${poles} reference-lap reads`);
  s.pits.stepBegin();
  const cached = field.map((c) => s.pits.recommendedTread(c));
  s.pits.stepEnd();
  assert.deepEqual(cached, live, "recommendedTread answers as before");
  poles = 0;
  s.pits.stepBegin(); s.pits.recommendedTread(field[0]); s.pits.stepEnd();
  assert.equal(poles, 1, "a new step reads it afresh");
});
