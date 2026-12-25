/* snow-weather.test.mjs — the SNOW weather id (#15113): an opt-in seventh WeatherArc id that is a full-wet road for
 * every wetness rule, grips below a storm on every tread, sits on the coldest temperature rows, has no falling rain
 * (so no rain bed, thunder or lightning) and is never drawn by an arc, a forecast or the daily challenge.
 * The real game in a Node VM (tools/lib/game-vm.cjs runs js/game.js on an inert DOM): no browser.
 * The look of snow is the sibling visuals issue; this file pins the id, the physics and the calls.
 *
 * Run: node --test tests/unit/snow-weather.test.mjs   (npm run test:game-vm)
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");

let g;
const glob = (name) => (g.sandbox || g.ctx)[name];
before(async () => { g = await createGame({ track: "monza", storage: { raceDraft: { weather: "dry", tod: "default", mixed: false, laps: "3" } } }); });
after(() => g?.close());

async function race(wx, opts) {
  await g.apex.race("monza", "day", wx, opts);
  g.apex.go();
  g.apex.headless(true);
}

test("snow is a weather id: the canonical list, the race sheet, and a friend room carry it (a ghost link: ghost-share.test.mjs)", () => {
  const WA = glob("WeatherArc");
  assert.equal(WA.IDS.indexOf("snow"), 6, "snow is the seventh id: " + [...WA.IDS]);
  const opt = glob("RaceSettings").weatherOpts().find((o) => o[0] === "snow");
  assert.equal(opt && opt[1], "❄ SNOW", "the race sheet's weather row offers SNOW: " + JSON.stringify(opt));
  const room = glob("LobbySettings").normaliseSettings({ weather: "snow" });
  assert.equal(room && room.weather, "snow", "a friend room accepts snow in SETTINGS");
});

test("setRaceWeather and the __apex setters accept snow; an unknown id still reads dry", async () => {
  g.G.raceWeather = "snow";
  assert.equal(g.G.raceWeather, "snow", "setRaceWeather keeps snow");
  g.G.raceWeather = "sleet";
  assert.equal(g.G.raceWeather, "dry");
  await race("snow");
  assert.equal(g.G.raceWeather, "snow", "__apex.race(…, 'snow') starts a snow race");
  await race("dry");
  assert.equal(g.apex.weather("snow"), "snow", "__apex.weather('snow') switches live");
  assert.equal(g.G.raceWeather, "snow");
  g.apex.weather("dry");
});

test("snow is a full-wet road: wetness 1, treadFor the full wet, wet road predicates true", async () => {
  const TM = glob("TyreModel");
  assert.equal(TM.wetness("snow", null), 1);
  assert.equal(TM.treadFor("snow", null), 2, "by id");
  assert.equal(TM.treadFor("snow", TM.wetness("snow", null)), 2, "by wetness");
  await race("snow");
  g.apex.step(1 / 60, 30);
  assert.equal(g.G.trackWetness(), 1);
  assert.equal(g.G.wxArc.isWetRoad(), true);
});

test("grip: snow is below a storm on every tread, and full wet > intermediate > slick", async () => {
  const TM = glob("TyreModel"), T = glob("PhysicsConsts").WET_GRIP;
  assert.ok(Array.isArray(T.snow) && T.snow.length === 3, "PhysicsConsts.WET_GRIP has a snow row");
  for (let t = 0; t < 3; t++) {
    assert.ok(T.snow[t] < T.rain[t], "table, tread " + t + ": " + T.snow[t] + " < " + T.rain[t]);
    assert.ok(T.snow[t] < Math.min(T.dry[t], T.wet[t]), "tread " + t + " is worst in snow");
    assert.equal(TM.weatherGrip(t, 1, "snow"), T.snow[t], "weatherGrip reads the row at full cover");
    assert.equal(TM.weatherGrip(t, 1, "storm"), T.rain[t], "a storm is rain's row");
    assert.equal(TM.aquaInto({ tread: t }, 0, "snow", 1, 1).grip, T.snow[t], "aquaInto, every car's physics read, at rest");
    assert.equal(TM.carGrip({ tread: t }, "snow", 1, 1), T.snow[t], "carGrip");
    assert.equal(TM.weatherGrip(t, 0, "snow"), T.dry[t], "a dry patch under a snow sky is a dry road");
  }
  assert.ok(T.snow[2] > T.snow[1] && T.snow[1] > T.snow[0], "wet > inter > slick: " + T.snow);
  assert.ok(T.snow[0] < 0.5, "slicks are close to undriveable: " + T.snow[0]);
  // The live game: the same cars, a storm then snow.
  const grip = async (wx) => {
    await race(wx === "storm" ? "rain" : wx);
    if (wx === "storm") g.apex.weather("storm");
    g.apex.step(1 / 60, 30);
    return [0, 1, 2].map((tread) => g.G.gripMult({ tread }));
  };
  const storm = await grip("storm"), snow = await grip("snow");
  for (let t = 0; t < 3; t++) assert.ok(snow[t] < storm[t], "live gripMult, tread " + t + ": " + snow[t] + " < " + storm[t]);
  assert.ok(snow[2] > snow[1] && snow[1] > snow[0], "live order: " + snow);
  assert.deepEqual(await grip("storm"), storm, "leaving snow restores the storm's grip exactly");
  await race("dry");
  assert.equal(g.G.gripMult({ tread: 0 }), T.dry[0], "and the dry road");
});

test("snow's temperature rows are the coldest", () => {
  const { T_AMBIENT: A, T_TRACK_DELTA: D } = glob("TyreModel")._t, WA = glob("WeatherArc");
  assert.ok(Number.isFinite(A.snow) && Number.isFinite(D.snow), "snow has its own rows");
  for (const id of WA.IDS) {
    if (id === "snow") continue;
    const k = id === "storm" ? "rain" : id;   // a storm reads rain's rows (TyreModel asRain)
    assert.ok(A.snow < A[k], "air: snow " + A.snow + " < " + id + " " + A[k]);
    assert.ok(A.snow + D.snow < A[k] + D[k], "track: snow < " + id);
    assert.ok(D.snow < D[k], "track delta: snow < " + id);
  }
});

test("opt-in only: the random arc, a career or season weekend, the forecast and the daily challenge never produce snow", async () => {
  const WA = glob("WeatherArc"), Forecast = glob("Forecast"), Daily = glob("DailyChallenge");
  assert.equal(WA.TARGETS.indexOf("snow") + WA.LADDER.indexOf("snow"), -2, "snow is no arc target and not on the ladder");
  await race("dry", { laps: 5 });
  g.G.endWeatherSession();
  // The MIXED plan is drawn from (seed, round, start weather): a career weekend and a Season draw through the same
  // function with their own seed, so the sweep over seeds and rounds covers them.
  const seed0 = g.G.simSeed(), seen = new Set();
  try {
    for (let seed = 1; seed <= 400; seed++) {
      g.G.simSeed(seed * 7919);
      for (const from of WA.IDS) {
        const p = g.G.wxArc.previewPlan({ from, laps: 5 + (seed % 40) });
        seen.add(p.to);
        const f = Forecast.compute({ plan: p, from, lapS: 80, seed });
        assert.equal(f.text.toLowerCase().indexOf("snow"), -1, "forecast text " + from + " -> " + p.to + ": " + f.text);
        assert.notEqual(f.to, "snow", "forecast " + from + " -> " + p.to + ": " + f.text);
      }
    }
  } finally { g.G.simSeed(seed0); }
  assert.ok(!seen.has("snow"), "drawn targets: " + [...seen]);
  assert.ok(seen.size >= 5, "the sweep drew a real spread: " + [...seen]);
  const day = new Date(Date.UTC(2026, 0, 1));
  for (let i = 0; i < 800; i++) {
    const key = day.toISOString().slice(0, 10);
    for (const p of [Daily.plan(key), Daily.eveningPlan(key), Daily.weeklyPlan(key)]) assert.notEqual(p.weather, "snow", key);
    day.setUTCDate(day.getUTCDate() + 1);
  }
});

test("snow is stable: a MIXED race started in snow arms no arc and keeps its grip", async () => {
  g.G.raceChangeable = true;
  try {
    await race("snow", { laps: 5 });
    const grip = g.G.gripMult({ tread: 2 });
    g.apex.step(1 / 60, 600);
    assert.equal(g.G.weatherArc, null, "no arc from snow");
    assert.equal(g.G.raceWeather, "snow");
    assert.equal(g.G.gripMult({ tread: 2 }), grip);
    assert.equal(glob("LobbySettings").raceRuleRows(g.G).map((r) => JSON.stringify(r)).join("").indexOf("→"), -1, "the room's rules show no walk from snow");
  } finally { g.G.endWeatherSession(); g.G.raceChangeable = false; }
});

test("no rain in snow: the rain audio level is 0, nothing falls, and no storm rule fires", async () => {
  const levels = [], GA = glob("GameAudio"), was = GA.setRainLevel;
  await race("snow");
  GA.setRainLevel = (k) => { levels.push(k); };
  try {
    g.apex.weather("snow");
    g.apex.step(1 / 60, 120);
    g.G.wxArc.syncWetness(1 / 60, false);
  } finally { GA.setRainLevel = was; }
  assert.equal(g.G.wxArc.viewRainfall(), 0, "the view's rainfall, which is what the rain bed is levelled from");
  assert.equal(g.G.wxArc.rainfallAt(100), 0);
  assert.ok(levels.length > 0, "the rain bed was levelled while it snowed");
  assert.equal(Math.max(...levels), 0, "every rain level set in snow is 0: " + levels.slice(0, 8));
  const Storm = glob("Storm");
  assert.equal(Storm.is("snow"), false, "snow is not a storm: no lightning schedule, no storm safety car");
  assert.equal(Storm.rainK("snow"), Storm.rainK("rain"), "and no heavier streaks");
  assert.equal(Storm.sprayK("snow"), Storm.sprayK("rain"), "car spray is a full-wet road's");
  const line = glob("AnnouncerScript").rows({ weather: "snow", laps: 5 }).map((x) => x.text).join(" ");
  assert.equal(line, "Welcome to Apex 26. Snow on the circuit, and almost no grip. 5 laps. Let's go racing.", "the announcer has its own snow line: " + line);
});

test("an AI field started in snow is on full wets and makes no slick call over a stint", async () => {
  g.apex.tyres({ level: "real" });
  try {
    await race("snow", { laps: 8 });
    const ai = () => g.G.cars.filter((c) => c !== g.G.player);
    const dist = () => ai().reduce((m, c) => m + c.lap * g.G.track.total + c.s, 0), d0 = dist();
    assert.ok(ai().length > 5, "a field");
    for (const c of ai()) assert.equal(c.tyre && c.tyre.tread, 2, "grid: car " + c.idx + " starts on " + JSON.stringify(c.tyre && c.tyre.id));
    let bad = null;
    for (let s = 0; s < 240 && !bad; s++) {   // 240 s of racing: past two laps of Monza in snow
      g.apex.step(1 / 60, 60);
      for (const c of ai()) {
        if ((c.tyre && c.tyre.tread) !== 2) bad = "t=" + s + " car " + c.idx + " on tread " + (c.tyre && c.tyre.tread);
        else if (g.G.pits.recommendedTread(c) !== 2) bad = "t=" + s + " car " + c.idx + " is told tread " + g.G.pits.recommendedTread(c);
      }
    }
    assert.equal(bad, null, "no slick or inter call in snow");
    assert.ok((dist() - d0) / ai().length > 3000, "the field drove: " + Math.round((dist() - d0) / ai().length) + " m a car");
  } finally { g.apex.tyres({ level: "off" }); g.apex.weather("dry"); }
});
