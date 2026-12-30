/* wet-grip-ladder.test.mjs — WET_GRIP orders the treads the way treadFor picks them.
 *
 * TyreModel.treadFor sends a car to slicks below wetness 0.25, inters to 0.72,
 * full wets above, and its comment promises "the one that actually wins
 * there". Before this pin WET_GRIP gave the full wet MORE grip than the inter
 * at every wetness (wet row 0.94 vs 0.99), so an AI told to fit inters on a
 * drizzly road fitted the slower tyre. Real F1 (Pirelli, "When it's time to
 * change from slick to wet tyres in Formula 1"): inters beat full wets in the
 * damp, full wets win only in heavy standing water.
 *
 * Read through the game's own lerp (TyreModel.weatherGrip). The table is the
 * WHOLE price of a tread now (#5289): the catalog's dry stat rows used to be
 * multiplied in here as the player's "effective" grip, but a wet set no longer
 * carries them on any car (TyreModel.applyCompound fits it at the AI's cost),
 * and the dry-road cost moved into the table's dry knot, which player and AI
 * both pay.
 *
 * Run: node --test tests/unit/wet-grip-ladder.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { seedLog } from "../helpers/seed-log.mjs";
import { symbolSource } from "../helpers/game-source.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

const ctx = vm.createContext({ Math, console, Object, Array, Number, JSON, isFinite });
seedLog(ctx);
ctx.window = ctx;
for (const f of ["js/core/mat4.js", "js/physics/consts.js", "js/data/teams.js",
                 "js/car/parts.js", "js/physics/tyre-model.js"]) {
  vm.runInContext(readFileSync(join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
}
const T = vm.runInContext("TyreModel", ctx);
const PC = vm.runInContext("PhysicsConsts", ctx);

const grip = (t, w) => T.weatherGrip(t, w);
const eff = grip;   // no stat cost rides on a wet set any more (#5289): grip IS the effective grip

/** First wetness in (lo, hi] where tread b overtakes tread a under f. */
function crossover(f, a, b, lo = 0, hi = 1) {
  let prev = f(b, lo) > f(a, lo);
  for (let w = lo; w <= hi + 1e-9; w += 0.001) {
    const now = f(b, w) > f(a, w);
    if (now && !prev) return w;
    prev = now;
  }
  return NaN;
}

test("the slick column (a dry race on slicks cannot move); a grooved tyre pays on a dry road", () => {
  // Re-recorded for #15216 (was 0.82 / 0.72): the slick falls with the inter, or the crossover leaves treadFor's 0.25.
  assert.equal(PC.WET_GRIP.wet[0], 0.70);
  assert.equal(PC.WET_GRIP.rain[0], 0.52);
  assert.equal(grip(0, 0), 1, "a slick on a dry road");
  // Bryce 2026-11-11, "Grooved tyres lose dry grip" (#5289): the cost the catalog's
  // stat rows carried for the player alone, now in the table both sides read.
  assert.equal(grip(1, 0), 0.92, "an inter on a dry road");
  assert.equal(grip(2, 0), 0.90, "a full wet on a dry road");
});

test("the inter out-grips the full wet on a drizzly road, the full wet wins in rain", () => {
  assert.ok(grip(1, 0.5) > grip(2, 0.5),
    `wetness 0.5: inter ${grip(1, 0.5)} must beat full wet ${grip(2, 0.5)}`);
  assert.ok(grip(2, 1) > grip(1, 1), `wetness 1: full wet ${grip(2, 1)} must beat inter ${grip(1, 1)}`);
  assert.ok(grip(1, 0.5) > grip(0, 0.5) && grip(2, 1) > grip(0, 1), "a wet tread always beats a slick in the wet");
});

test("the inter→full crossover sits just under treadFor's 0.72 switch", () => {
  // A "with dry stat cost" bracket ([0.72, 0.85]) stood here: it priced the
  // player's catalog cornering stat, which no car carries on a wet set since
  // #5289. The table's wet and rain knots (where this crossover lives) did
  // not change, so this is the crossover the AI field has always raced on.
  const pure = crossover(grip, 1, 2, 0.3);
  assert.ok(pure >= 0.6 && pure <= 0.72, `grip-only crossover ${pure.toFixed(3)} not in [0.60, 0.72]`);
});

test("slicks win when dry and lose to inters near treadFor's 0.25 switch", () => {
  assert.ok(eff(0, 0) > eff(1, 0) && eff(1, 0) > eff(2, 0), "dry: slick > inter > full wet");
  const x = crossover(eff, 0, 1);
  assert.ok(x >= 0.2 && x <= 0.3, `slick→inter crossover ${x.toFixed(3)} not in [0.20, 0.30]`);
});

test("away from the crossovers, treadFor's tread is the effective-grip winner", () => {
  for (const w of [0, 0.1, 0.18, 0.35, 0.5, 0.6, 0.9, 1]) {
    const best = [0, 1, 2].reduce((b, t) => (eff(t, w) > eff(b, w) ? t : b), 0);
    assert.equal(T.treadFor("dry", w), best, `wetness ${w}: treadFor ${T.treadFor("dry", w)}, fastest ${best}`);
  }
});

test("a car with no fitted set (wear off) grips on the tread the conditions call for, not a hard-coded full wet", () => {
  // game.js gripMult defaulted `tread == null` to 2 (full wet). With the damp row now
  // favouring inters that cost the wear-off AI field ~6% grip on a wet road.
  const m = symbolSource("function gripMult(").match(/^function gripMult\(c\) \{ return (.+?); \}/m);
  // wxArc unset: no local shower, so the surface read (carWet, #7068) falls back to trackWetness() (js/race/rain-cells.js).
  const w = symbolSource("function carWet(").match(/^function carWet\(c\) \{ return (.+?); \}/m);
  assert.ok(m && w, "gripMult or carWet moved — re-point this test");
  const carWet = new Function("c", "wxArc", "trackWetness", `return ${w[1]};`);
  const gripMult = (TyreModel, raceWeather, trackWetness, c, wxArc) => new Function("TyreModel", "raceWeather", "trackWetness", "c", "wxArc", "carWet", `return ${m[1]};`)(
    TyreModel, raceWeather, trackWetness, c, wxArc, (cc) => carWet(cc, wxArc, trackWetness));
  for (const [wx, w] of [["wet", 0.5], ["rain", 1], ["dry", 0]]) {
    const got = gripMult(T, wx, () => w, {});
    const want = grip(T.treadFor(wx, w), w);
    assert.equal(got, want, `${wx} @ ${w}: no-set car uses treadFor's pick`);
  }
  assert.equal(gripMult(T, "wet", () => 0.5, { tread: 2 }), grip(2, 0.5), "a fitted set still wins");
});

test("the right tyre has less grip in rain than in the damp, and snow is the slowest on every tread (#15216)", () => {
  assert.ok(grip(2, 1) < grip(1, 0.5), `rain ${grip(2, 1)} must be below damp ${grip(1, 0.5)}`);
  for (const t of [0, 1, 2]) for (const w of [0.5, 1]) assert.ok(T.weatherGrip(t, 1, "snow") < grip(t, w), `tread ${t}, wetness ${w}`);
});

test("traction: exactly 1 on a dry road and at speed, the whole grip loss at a wet standstill, no step as water arrives", () => {
  for (const v of [0, 10, 80]) for (const g of [0.92, 1]) assert.equal(T.tractionMul(g, 0, v), 1, "a dry road never moves");
  assert.equal(T.tractionMul(0.75, 1, 0), 0.75);
  assert.equal(T.tractionMul(0.75, 1, 40), 1);
  assert.ok(T.tractionMul(0.75, 1, 10) < T.tractionMul(0.75, 1, 20));
  assert.ok(T.tractionMul(0.92, 1e-6, 0) > 0.9999, "a grooved tyre's first drop of water");
  assert.equal(T.tractionMul(1, 1, 0), 1);
});
