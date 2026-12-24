/* storm-vm.test.mjs — the STORM weather in the real game (tools/lib/game-vm.cjs
 * runs js/game.js on an inert DOM): a storm race runs on rain's grip and,
 * with CAUTIONS on, starts behind the safety car (CAUTIONS off: green); the render frame's lightning strikes off the seeded schedule
 * and never flashes under REDUCED MOTION; a friend room may keep a storm
 * staged (js/net/lobby.js refuses the word and drops the whole SETTINGS).
 * The pure halves are tests/unit/storm-weather.test.mjs.
 *
 * Run: node --test tests/unit/storm-vm.test.mjs   (npm run test:game-vm)
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import vm from "node:vm";
const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");

let g;
// A remembered dry solo setup: RACE SETTINGS keeps the dry start these arcs are written from
// (a fresh store opens a solo GP on the owner draft, storm / dusk / mixed, RaceSettings.DEFAULT_DRAFT).
before(async () => { g = await createGame({ track: "monza", storage: { raceDraft: { weather: "dry", tod: "default", mixed: true, laps: "3" } } }); });
after(() => g?.close());

/** A race on `wx`; the agent's race() knows only the five pre-storm names, so a storm is set live before the green. */
async function race(wx) {
  await g.apex.race("monza", "day", wx === "storm" ? "rain" : wx);
  if (wx === "storm") g.apex.weather("storm");
  g.apex.go();
  g.apex.headless(true);
}

test("a storm race: rain's wetness and grip; the start behind the safety car only with CAUTIONS on", async () => {
  await race("rain");
  g.apex.step(1 / 60, 60);
  const rain = { w: g.G.trackWetness(), grip: g.G.gripMult({ tread: 0 }), wet: g.G.gripMult({ tread: 2 }) };
  await race("storm");
  g.apex.step(1 / 60, 60);
  assert.equal(g.G.raceWeather, "storm");
  assert.equal(g.G.trackWetness(), rain.w, "storm wetness = rain");
  assert.equal(g.G.gripMult({ tread: 0 }), rain.grip, "slick grip = rain");
  assert.equal(g.G.gripMult({ tread: 2 }), rain.wet, "full-wet grip = rain");
  const off = g.apex.caution();
  assert.equal(off.enabled, false, "CAUTIONS ships OFF");
  assert.equal(off.label, "GREEN", "CAUTIONS off: no storm safety car " + JSON.stringify(off));
  assert.equal(off.lowGrip, true, "and Overtake is off for low grip, as in rain");
  g.apex.caution(true);
  try {
    await race("storm");
    g.apex.step(1 / 60, 60);
    const c = g.apex.caution();
    assert.equal(c.label, "SAFETY CAR", JSON.stringify(c));
    assert.equal(c.cause, "STORM");
  } finally { g.apex.caution(false); }
});

/** Max flash seen over `secs` of race, rendering a frame every half second. */
function flashes(secs) {
  let max = 0, frames = 0;
  for (let t = 0; t < secs; t += 0.5) {
    g.apex.step(1 / 60, 30);
    g.apex.snapCam(true);
    if (g.G._ltFlash > 0) frames++;
    max = Math.max(max, g.G._ltFlash);
  }
  return { max, frames };
}

test("lightning strikes in a storm, and never flashes under REDUCED MOTION", async () => {
  const root = g.sandbox && g.sandbox.document ? g.sandbox.document.documentElement : (g.ctx && g.ctx.document && g.ctx.document.documentElement);
  assert.ok(root && root.dataset, "the VM DOM has a documentElement dataset");
  const motion = vm.runInContext("TitleFx", g.ctx, { filename: "storm-motion-preference-probe" });
  const previous = motion.choice();
  try {
    motion.setChoice("off");
    await race("storm");
    const on = flashes(90);
    assert.ok(on.max > 0.5, "a storm flashes within 90 s, max " + on.max);
    await race("storm");
    motion.setChoice("reduce");
    assert.equal(root.dataset.motion, "reduce", "the real preference updates the DOM too");
    g.G._ltFlash = 0;   // the last race's strike, still decaying, is not this one's
    const off = flashes(90);
    assert.equal(off.max, 0, "no flash under reduced motion");
  } finally { motion.setChoice(previous); }
});

test("LIGHTNING FLASH 0: the real frame's sky dome never flashes (#10819)", async () => {
  const LT = vm.runInContext("LightTune.LT", g.ctx);
  assert.ok(LT, "the game's LT knob table is reachable");
  const prev = LT.lightningFlash;
  try {
    await race("storm");
    LT.lightningFlash = 0;   // after the green: a race start re-applies the knob table
    g.G._ltFlash = 0;
    let strikes = 0, maxSky = 0;
    for (let t = 0; t < 90; t += 0.5) {
      g.apex.step(1 / 60, 30);
      g.apex.snapCam(true);
      if (g.G._ltFlash > 0) strikes++;
      maxSky = Math.max(maxSky, g.G.frameSky.lightning || 0);
    }
    assert.ok(strikes > 0, "strikes still land (the flash state runs)");
    assert.equal(maxSky, 0, "frameSky.lightning stays 0");
  } finally { LT.lightningFlash = prev; }
});

test("a friend room keeps a storm staged: the lobby accepts it", () => {
  g.G.raceWeather = "storm";
  g.made.RaceSettings.setNetRoom(true);
  try {
    assert.equal(g.G.raceWeather, "storm", "setNetRoom no longer coerces a solo STORM pick");
    g.G.openRaceSettings("select");
    assert.equal(g.G.raceWeather, "storm", "the room's sheet keeps storm");
  } finally { g.made.RaceSettings.setNetRoom(false); }
});

test("MIXED: the sheet's FORECAST line shows the plan the green arms, and STABLE hides it", async () => {
  await g.apex.race("monza", "day", "dry", { laps: 3 });
  g.G.endWeatherSession();
  const doc = g.sandbox ? g.sandbox.document : g.ctx.document;
  g.G.raceLaps = 4; g.G.raceChangeable = true;
  g.G.openRaceSettings("select");
  const line = doc.getElementById("rs-forecast");
  assert.ok(line && !line.hidden && /^FORECAST: /.test(line.textContent), "MIXED shows a FORECAST line: " + (line && line.textContent));
  await g.G.startRace();
  const arc = g.G.weatherArc;
  const Forecast = (g.sandbox || g.ctx).Forecast;
  const expect = Forecast.compute({ plan: { to: arc.to, dur: arc.dur }, from: "dry", lapS: g.G.track.total / 45, seed: g.G.simSeed() });
  assert.equal(line.textContent, "FORECAST: " + expect.text, "the sheet's line is the forecast of the plan armed at the green");
  g.G.endWeatherSession();
  g.G.raceChangeable = false;
  g.G.openRaceSettings("select");
  assert.ok(doc.getElementById("rs-forecast").hidden, "STABLE has no forecast");
});

test("a local storm ends as WET then DRY: no WEATHER: RAIN as its rain stops (#14764)", async () => {
  const { RainCells } = g.sandbox || g.ctx, was = g.G.announce;
  const said = [];
  try {
    await g.apex.race("monza", "day", "dry", { laps: 3 });
    g.G.endWeatherSession();
    let dur = 120;
    while (!RainCells.forPlan("dry", "storm", dur, g.G.track.total, (w) => (w === "dry" ? 0 : 1))) dur++;
    g.G.raceChangeable = true; g.G.wxArcPlan = { to: "storm", dur };
    await g.G.startRace();
    g.apex.go();
    g.apex.headless(true);
    const arc = g.G.weatherArc;
    assert.ok(arc && arc.cell && arc.to === "storm", "a local storm is armed");
    g.G.announce = (msg, ...rest) => { if (/^WEATHER: /.test(msg)) said.push({ msg, t: arc.t }); return was(msg, ...rest); };
    // The road is closed-form on arc.t, so a written clock (which re-bases t0) skips the driving between samples.
    for (let t = 1; g.G.weatherArc === arc && t < 2000; t += 1) {
      arc.t = t;
      g.apex.step(1 / 60, 1);
    }
    const { life } = arc.cell, after = said.filter((x) => x.t >= life).map((x) => x.msg);
    assert.ok(said.some((x) => x.msg === "WEATHER: STORM" && x.t < life), JSON.stringify(said));
    assert.deepEqual(after, ["WEATHER: WET", "WEATHER: DRY"], JSON.stringify(said) + " life " + life);
  } finally {
    g.G.announce = was;
    g.G.endWeatherSession(); g.G.raceChangeable = false; g.G.wxArcPlan = null;
  }
});

test("Forecast: stated event times never run out of timeline order, over seeds (#10851 B13b)", () => {
  const Forecast = (g.sandbox || g.ctx).Forecast;
  let pairs = 0;
  for (const [from, to] of [["dry", "storm"], ["dry", "rain"], ["storm", "dry"], ["rain", "dry"]]) {
    for (const dur of [20, 60, 240]) {
      for (let seed = 0; seed < 200; seed++) {
        const f = Forecast.compute({ arc: { from, to, dur, t: 0 }, raceT: 0, seed });
        const ev = f ? f.events : [];
        for (let i = 1; i < ev.length; i++, pairs++)
          assert.ok(ev[i].in >= ev[i - 1].in, `${from}->${to} dur ${dur} seed ${seed}: ${ev[i - 1].kind} ${ev[i - 1].in}s, ${ev[i].kind} ${ev[i].in}s`);
      }
    }
  }
  assert.ok(pairs > 1000, "the sweep compared event pairs: " + pairs);
});
