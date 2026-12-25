// #7883 R9 — G.raceWeather has one owner: game.js setRaceWeather, behind the façade setter. Every writer
// (race settings, deep link, daily, real race, drills, agent, soak) goes through it, so an id outside
// WeatherArc.IDS can no longer reach the sky, the tyres or the grip model.
// Run: node --test tests/unit/race-weather-owner-vm.test.mjs
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");

let g = null;
before(async () => { g = await createGame({ storage: { trackId: "monza" } }); });
after(() => { if (g) g.close(); });

test("every WeatherArc id passes through the setter unchanged", () => {
  const ids = g.sandbox.WeatherArc.IDS;
  assert.ok(ids.length >= 6, "WeatherArc.IDS is the weather list");
  for (const id of ids) {
    g.G.raceWeather = id;
    assert.equal(g.G.raceWeather, id);
  }
});

test("an unknown id reads dry, as WeatherArc.setWeatherLive does", () => {
  for (const bad of ["sleet", "", undefined, null, 3, "RAIN"]) {
    g.G.raceWeather = "rain";
    g.G.raceWeather = bad;
    assert.equal(g.G.raceWeather, "dry", "raceWeather = " + JSON.stringify(bad));
  }
});

test("a write still drops a plan derived from the old weather", () => {
  g.G.raceChangeable = true;
  const before = g.G.wxArcPlan;
  assert.ok(before, "a MIXED race derives a plan");
  assert.equal(g.G.wxArcPlan, before, "the derived plan is cached");
  g.G.raceWeather = before.to === "wet" ? "dry" : "wet";
  assert.notEqual(g.G.wxArcPlan, before, "the weather write dropped the cached plan");
  g.G.raceChangeable = false;
});
