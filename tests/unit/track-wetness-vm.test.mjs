/* track-wetness-vm.test.mjs — look=drive: frame.wetness follows trackWetness.
 *
 * Before A1, eighty dry LightPresets pinned LT.wetness (0.545–0.685) so the
 * road looked wet while gripMult stayed dry. Shipped presets must stay AUTO;
 * syncWetness (weather-arc) ramps frame.wetness to trackWetness even under
 * headless (render used to early-return before the ramp).
 *
 * Run: node --test tests/unit/track-wetness-vm.test.mjs
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { runInContext } from "node:vm";
const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");

let g;
before(async () => { g = await createGame({ track: "monza" }); });
after(() => g?.close());

async function raceDry() {
  g.G.daily.stop();
  g.G.timeTrial = true;
  g.G.raceWeather = "dry";
  await g.G.startRace();
  g.apex.go();
  g.apex.headless(true);
}

/** Saturate the wetness ramp without advancing a live weather arc (dt=0 → sync snaps). */
function settleWetness() {
  g.apex.step(0, 1);
}

test("trackWetness is on G (look=drive)", async () => {
  await raceDry();
  assert.equal(typeof g.G.trackWetness, "function");
  assert.equal(g.G.trackWetness(), 0);
  g.apex.weather("dry");
  settleWetness();
  assert.equal(g.G.frame.wetness, 0,
    "dry + AUTO must not leave a preset-pinned wet road under the car");
  assert.equal(g.G.gripMult({ tread: 0 }), 1);
});

test("rain settles frame.wetness to 1 with the same grip ladder", async () => {
  await raceDry();
  g.apex.weather("rain");
  settleWetness();
  assert.equal(g.G.trackWetness(), 1);
  assert.equal(g.G.frame.wetness, 1);
  assert.equal(g.G.gripMult({ tread: 0 }), 0.52);   // WET_GRIP.rain[0], re-recorded for #15216 (was 0.72)
});

test("a weather arc keeps look and grip on the continuous lerp", async () => {
  await raceDry();
  settleWetness();
  g.apex.weatherArc("dry", "rain", 60);
  g.G.weatherArc.t = 30;
  g.G.raceWeather = "wet";   // mid-arc stage flip (enum) while the ramp target is 0.5
  // The road LAGS the arc's ramp (WeatherArc wetAt: wets with τ 8 s), so half
  // way through it is a little short of 0.5 — continuous, never an enum pin.
  const w = g.G.trackWetness();
  assert.ok(w > 0.3 && w < 0.5, "lagged mid-arc wetness, got " + w);
  settleWetness();
  const pl = g.G.player;   // frame.wetness is the field under the view, (s, x); the drying line only shaves the lap value
  assert.ok(Math.abs(g.G.frame.wetness - g.G.trackWetness()) < 0.2, "frame.wetness follows the road's wetness, not a discrete wet/rain pin");
  assert.ok(Math.abs(g.G.gripMult({ tread: 0, s: pl.s, x: pl.x }) - g.ctx.TyreModel.weatherGrip(0, g.G.frame.wetness)) < 1e-6,
    "grip and frame.wetness agree at the same (s, x)");
  const grip = g.G.gripMult({ tread: 0 });
  const want = g.ctx.TyreModel.weatherGrip(0, g.G.trackWetness());
  assert.ok(Math.abs(grip - want) < 1e-6 && grip > g.ctx.PhysicsConsts.WET_GRIP.wet[0] && grip < 1, "grip at mid-arc wetness is the continuous slick value, got " + grip);
  g.apex.weather("dry");
});

test("A2: mid-arc enum flip cannot force rain FX or wet tread while lerp is dry", async () => {
  // Would fail before A2: isWetRoad/isRaining/treadFor(weather) followed the
  // discrete raceWeather stage flip even when trackWetness was still ~0.
  await raceDry();
  settleWetness();
  g.apex.weatherArc("dry", "rain", 100);
  g.G.weatherArc.t = 5;                 // lerp wetness = 0.05
  g.G.raceWeather = "wet";              // stage flip (enum ahead of lerp)
  assert.ok(g.G.trackWetness() < 0.25, "fixture: lerp still below inter threshold");
  assert.equal(g.G.wxArc.isWetRoad(), false, "road/FX wet gate follows wetness, not enum");
  assert.equal(g.G.viewRainfall(), 0.05, "falling rain follows the cloud ramp independently of tread advice");
  const TyreModel = g.ctx.TyreModel;
  assert.equal(TyreModel.treadFor(g.G.raceWeather, g.G.trackWetness()), 0,
    "tread advice mid-arc near dry must stay slicks despite enum=wet");
  assert.equal(TyreModel.treadFor(g.G.raceWeather), 1,
    "control: enum-only treadFor would wrongly ask for inters");
  g.apex.weather("dry");
});

// #5253 (Bryce 2026-11-11, "Automatic set"): CHANGEABLE weather with TYRE WEAR off
// has no pit lane, and a player on their own garage slick stayed on it when the
// rain came — a slick's grip against a field on full wets, for the rest of the race. The set
// now follows the weather the way the AI field's does (TyreModel treadOf /
// followWeather), and back to the garage slick when the road dries. c.tread and
// c.mods do not move: they are the session-record key (session-records.js).
test("wear OFF: a player on the garage slick drives on the weather's tyre as the rain comes, and back when it dries (#5253)", async () => {
  const w = await createGame({ seat: "shipped", track: "silverstone", storage: { tyreWear: "off" } });
  try {
    await w.race("silverstone", "day", "dry", { laps: 5 }); w.apex.go(); w.apex.headless(true);
    w.apex.setPhysics({ roadFollow: 0.7 });
    const { G } = w, P = G.player, ai = G.cars.find((c) => !c.human);
    const drive = (s) => { for (let i = 0; i < 60 * s; i++) w.apex.act({ throttle: true }, 1 / 60, 1); };
    const key = JSON.stringify([P.tread, P.mods]);
    assert.equal(G.tyres.on(), false);
    assert.equal(P.tyre.tread, 0); assert.equal(G.gripMult(P), 1);
    w.apex.weatherArc("dry", "rain", 20); drive(60);
    assert.ok(!P.retired, "the player is still racing");
    assert.equal(P.tyre.code, "W", "the HUD letter follows the weather");
    assert.equal(G.gripMult(P), G.gripMult(ai), `player ${G.gripMult(P)} vs the field ${G.gripMult(ai)}`);
    assert.equal(G.gripMult(P), 0.75, "full wets in the rain: WET_GRIP.rain[2] (a slick reads 0.52)");
    w.apex.weatherArc("rain", "dry", 20); drive(240);
    assert.equal(P.tyre.tread, 0, "back on the garage slick on a dry road");
    assert.equal(P.tyre.id, P.tyreOpt.id);
    assert.equal(G.gripMult(P), 1);
    assert.equal(JSON.stringify([P.tread, P.mods]), key, "the session-record key never moved");
  } finally { w.close(); }
});

test("local Monza rain keeps slicks while blanket Silverstone rain calls for wets", async () => {
  for (const [track, local, expectedTread] of [["monza", true, 0], ["silverstone", false, 2]]) {
    const race = await createGame({ storage: { tyreWear: "real", reliability: "off" } });
    try {
      const { G, ctx } = race;
      G.seed = 1;
      G.raceChangeable = true;
      G.wxArcPlan = { to: "rain", dur: 150 };
      await race.race(track, "day", "dry", { laps: 6 });
      G.weatherArc.t = 160;
      race.step(1, 0);
      assert.equal(!!G.weatherArc.cell, local);
      assert.equal(G.trackWetness() > 0.25, true, "the old lap-mean threshold would book a stop");

      const pits = G.pits;
      const { sIn } = pits.zoneOf();
      const s = (sIn - 120 + G.track.total) % G.track.total;
      const player = { ...G.player, lap: 3, s };
      const engineer = ctx.RaceEngineer.create(G);
      const sense = engineer.senseOf(player);
      const call = engineer.callFor(sense)[0] || "";
      assert.equal(sense.wantTread, expectedTread);
      assert.match(call, local ? /STAY OUT/ : /BOX FOR WETS/);
      assert.equal(pits.cue(player)?.text ?? null, local ? null : "PIT 120m");
      assert.equal(pits.pickFor(player).tread, expectedTread);

      const ai = G.cars.find(car => !car.human);
      ai.lap = 3;
      ai.s = s;
      pits.think(ai);
      assert.equal(ai.pitArmed, !local, "AI pit booking must use that same recommendation");
      if (!local) assert.equal(ai.pitNext.tread, expectedTread);
    } finally { race.close(); }
  }
});


test("local shower strategy charges only the stops the car still has to make", () => {
  const strategy = runInContext("WeatherArc", g.ctx);
  const rain = runInContext("RainCells", g.ctx);
  const tyres = g.ctx.TyreModel;
  const cell = rain.forPlan("dry", "rain", 150, 3500, w => tyres.wetness(w, null));
  assert.ok(cell, "a naturally drawn local shower");
  const arc = { from: "dry", to: "rain", w0: 0, dur: 150, cell };

  assert.equal(strategy.showerStopPays(arc, 1, 150, 280, 22.5, false), false);
  assert.equal(strategy.showerStopPays(arc, 1, 150, 280, 22.5, true), true);
  assert.equal(strategy.showerStopPays(arc, 1, 150, 600, 22.5, true), false, "the return to slicks still costs a stop");
});

// #15216: braking carried the ratio to a slick on the SAME wet road, so a full wet in rain out-braked a dry slick.
test("a standing start is slower on a wet road, for the player and for an AI-driven car", async () => {
  const w = await createGame({ pinCircuits: ["monza"], track: "monza", carMeshes: false, storage: { tyreWear: "off", wind: "off" } });
  try {
    const { G, apex } = w; let pull = 0;
    const launch = async (wx, tread, human) => {
      await w.race("monza", "day", wx, { laps: 3 }); apex.headless(true); apex.go();
      const c = G.player;
      if (!human) { G.setCarRole(c, false, true); for (const o of G.cars) if (o !== c) o.retired = true; }
      apex.jump(0.02, 0, 0); apex.setInput({ throttle: human, brake: false, steer: 0 });
      for (let i = 0; i < 120; i++) { c.wxFollow = false; c.tread = tread; c.energy = 0; w.step(1); if (i === 20) pull = c.axEstSm; }
      return c.speed;
    };
    for (const human of [true, false]) {
      const who = human ? "player" : "AI", dry = await launch("dry", 0, human), dryPull = pull;
      assert.ok(dry > 8, `${who}: pulled away in the dry, got ${dry}`);
      for (const [wx, tread] of [["wet", 1], ["rain", 2], ["rain", 0]]) {
        const wet = await launch(wx, tread, human);
        if (human) assert.ok(pull > 0 && pull < dryPull * 0.97, `${who}, ${wx}: the load transfer feels the weaker pull too, ${pull} against ${dryPull}`);
        assert.ok(wet > 3 && wet < dry * 0.97, `${who}, ${wx}, tread ${tread}: ${wet.toFixed(2)} m/s after 2 s against ${dry.toFixed(2)} dry`);
      }
    }
  } finally { w.close(); }
});

test("every tread brakes softer on a wet road than a slick does in the dry, for the player and for an AI-driven car", async () => {
  const w = await createGame({ pinCircuits: ["monza"], track: "monza", carMeshes: false, storage: { tyreWear: "off", wind: "off" } });
  try {
    const { G, apex } = w;
    // The hardest one-step speed loss: a held pedal (player), and T1's braking zone taken by the AI driver.
    const brake = async (wx, tread, human) => {
      await w.race("monza", "day", wx, { laps: 3 }); apex.headless(true); apex.go();
      const c = G.player; c.mods = { ...c.mods, braking: 1 };
      if (!human) G.setCarRole(c, false, true);
      apex.jump(human ? 0.02 : 0.09, 60, 0); apex.setInput({ brake: human, steer: 0 });
      let most = 0;
      for (let i = 0; i < (human ? 10 : 240); i++) {
        c.wxFollow = false; c.tread = tread;
        const v = c.speed; w.step(1); if (v > 15) most = Math.max(most, (v - c.speed) * 60);
      }
      return most;
    };
    for (const human of [true, false]) {
      const who = human ? "player" : "AI", dry = await brake("dry", 0, human);
      assert.ok(dry > 15, `${who}: a real stop in the dry, got ${dry}`);
      for (const [wx, tread] of [["wet", 0], ["wet", 1], ["wet", 2], ["rain", 0], ["rain", 1], ["rain", 2], ["snow", 2]]) {
        const wet = await brake(wx, tread, human);
        assert.ok(wet > 3 && wet < dry * 0.9, `${who}, ${wx}, tread ${tread}: ${wet.toFixed(1)} m/s2 against ${dry.toFixed(1)} dry`);
      }
    }
  } finally { w.close(); }
});
