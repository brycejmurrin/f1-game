/* rain-cells-vm.test.mjs — LOCALIZED RAIN in the real game (tools/lib/game-vm.cjs runs js/game.js on an inert
 * DOM): under a shower over a window of the lap, gripMult(c) reads the SURFACE at the car's own s
 * (js/race/rain-cells.js; docs/PHYSICS.md classifies it), while the tread the conditions call for — the AI's
 * fitted tread, pit calls, engineer advice — reads the LAP MEAN, trackWetness(). The pure halves are
 * tests/unit/rain-cells.test.mjs.
 *
 * Run: node --test tests/unit/rain-cells-vm.test.mjs   (npm run test:game-vm)
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");

let g;
before(async () => {
  g = await createGame({ pinCircuits: ["monza"], track: "monza", carMeshes: false });
  await g.race("monza", "day", "dry");
  g.apex.headless(true);
});
after(() => g?.close());

/** A dry→rain arc with a stationary cell over [c0 − h, c0 + h], read `t` s in (a written arc.t re-bases the clock). */
function shower(h, t) {
  const G = g.G, L = G.track.total;
  G.weather("dry");   // drop any live arc: a re-target would carry the last shower's per-segment road
  const a = G.startWeatherArc("dry", "rain", 60);
  a.cell = { c0: 0.5, h, v: 0, life: 1e9, total: L };
  a.t = t;
  return { G, L, a };
}

test("gripMult differs by s: the car in the shower has wet grip, the car outside it dry grip", () => {
  const { G, L } = shower(0.1, 300);
  const inside = G.gripMult({ tread: 0, s: 0.5 * L }), outside = G.gripMult({ tread: 0, s: 0.05 * L });
  assert.equal(outside, 1, "dry road outside the cell");
  assert.ok(inside < 0.8, `slicks in the shower lose grip: ${inside}`);
  assert.ok(G.gripMult({ tread: 2, s: 0.5 * L }) > inside, "full wets beat slicks in the shower");
  // A car with no s (a probe) reads the lap mean.
  assert.ok(G.gripMult({ tread: 0 }) > inside && G.gripMult({ tread: 0 }) < 1);
  g.apex.step(1 / 60, 1);   // the arc tick publishes the sector picture on the arc
  // The shower reaches lap fraction 0.6, past Monza's sector 3 boundary.
  assert.deepEqual([...G.weatherArc.where], [2, 3], "the shower reaches sectors 2 and 3");
  assert.deepEqual([...G.weatherArc.sectors].map((o) => o.raining), [false, true, true]);
});

test("treadFor reads the LAP-WEIGHTED wetness — a narrow shower keeps slicks the call, a wide one wants inters", () => {
  const TM = g.sandbox.TyreModel;
  let { G, L } = shower(0.08, 300);
  const narrow = G.trackWetness();
  assert.ok(narrow < 0.25, `a 16 % shower: lap mean ${narrow}`);
  assert.equal(TM.treadFor(G.raceWeather, narrow), 0, "slicks for the lap");
  // No fitted set (wear off): gripMult picks the tread the LAP calls for, then reads the surface at s.
  assert.equal(G.gripMult({ tread: null, s: 0.5 * L }), G.gripMult({ tread: 0, s: 0.5 * L }));
  ({ G, L } = shower(0.2, 300));
  const wide = G.trackWetness();
  assert.ok(wide >= 0.25 && wide < 0.72, `a 40 % shower: lap mean ${wide}`);
  assert.equal(TM.treadFor(G.raceWeather, wide), 1, "inters for the lap…");
  assert.equal(G.gripMult({ tread: null, s: 0.05 * L }), G.gripMult({ tread: 1, s: 0.05 * L }), "…even on its dry part");
});

test("with no cell every position reads the one global wetness (the default is unchanged)", () => {
  const G = g.G, L = G.track.total;
  G.weather("dry");
  const a = G.startWeatherArc("dry", "rain", 60);
  a.t = 40;
  const w0 = G.gripMult({ tread: 0, s: 0.1 * L });
  for (const f of [0.3, 0.5, 0.9]) assert.equal(G.gripMult({ tread: 0, s: f * L }), w0);
  assert.equal(G.gripMult({ tread: 0 }), w0);
  g.apex.step(1 / 60, 1);
  assert.equal(G.weatherArc ? G.weatherArc.where : undefined, undefined, "no cell: no sector picture");
});

test("wear-off automatic tread change keeps deep-water braking continuous across the moving shower threshold", async () => {
  const game = await createGame({ pinCircuits: ["monza"], track: "monza", seat: "shipped", carMeshes: false, storage: { wind: "off", tyreWear: "off" } });
  try {
    const { apex, G, sandbox } = game;
    apex.seed(81);
    G.raceChangeable = true;
    G.wxArcPlan = { to: "rain", dur: 343 };
    await game.race("monza", "day", "dry", { laps: 5 });   // 5: the drying lag as written (#15545)
    apex.headless(true);
    const arc = G.weatherArc, car = G.player;
    assert.ok(arc.cell?.v, "the real weather plan generates a moving shower");

    const run = (speedFraction, { fixed = false, wear = "off" } = {}) => {
      G.raceTyreWear = wear;
      G.tyres.fit(car, sandbox.TyreModel.optionRecord(car.tyreOpt));
      assert.equal(car.tyre.tread, 0, "start on the garage slick");
      assert.equal(car.wxFollow, wear === "off");
      if (fixed) car.wxFollow = false;   // control: the same slick never auto-changes
      apex.jump(0.5, speedFraction * G.vTop(), -4);
      apex.setInput({ brake: true, brakeLevel: 0.3, steer: 0 });
      // Put the car inside the shower just before the lap mean reaches the auto-tread crossover.
      arc.t = 322.92;
      return Array.from({ length: 12 }, () => {
        const speed = car.speed;
        game.step(1);
        assert.equal(car.offroad, false);
        return {
          tread: car.tyre.tread, mix: car.wxMix, mean: G.trackWetness(),
          grip: car._cueConditionGrip, brakeLoss: speed - car.speed,
        };
      });
    };

    const fast = run(0.82), slow = run(0.32), slick = run(0.82, { fixed: true });
    const wearOn = run(0.82, { wear: "real" });
    const change = fast.findIndex((r) => r.tread === 1);
    // Where the inter beats the slick by followWeather's 0.002 hysteresis: 0.36 w - 0.08 = 0.002 on WET_GRIP (#15216; was 0.205).
    const CROSS = 0.082 / 0.36;
    assert.ok(change > 0, "the lap-mean wetness crosses from slick to intermediate");
    assert.ok(fast[change - 1].mean < CROSS && fast[change].mean >= CROSS);
    assert.equal(fast[change].mix, 0, "the first inter frame starts a new blend");
    assert.ok(slick[change].grip < 0.65, "the slick is aquaplaning in deep water at the crossover");
    assert.ok(Math.abs(fast[change].grip - slick[change].grip) < 0.001, "the first inter frame has the same grip as the slick");
    assert.ok(Math.abs(fast[change].brakeLoss - fast[change - 1].brakeLoss) < 0.002, "the same pedal command keeps braking smooth");
    assert.ok(fast.at(-1).mix > 0 && fast.at(-1).grip > slick.at(-1).grip + 0.004, "inter grip starts to come in");

    assert.equal(slow[change].tread, 1);
    for (const rows of [slow, slick, wearOn]) {
      assert.ok(Math.abs(rows[change].brakeLoss - rows[change - 1].brakeLoss) < 0.002);
    }
    for (const rows of [slick, wearOn]) assert.ok(rows.every((r) => r.tread === 0 && r.mix === 1));
  } finally {
    game.close();
  }
});
