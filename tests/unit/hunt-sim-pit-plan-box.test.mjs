/* hunt-sim-pit-plan-box.test.mjs — planInfo names THIS stop while the car is in its box.
 *
 * pit-lane.js counts the stop on arrival in the box (pitStops + 1) and fits the set a moment later
 * (pitFitted). nextSlot() already shifts its index for that window, so nextCode() names the compound of
 * the stop in progress; planInfo() read plan.lapsAt[pitStops] unshifted and so paired that compound with
 * the FOLLOWING stop's lap ("BOX L20 M" during the lap-10 stop), or "DONE" on the last stop.
 *
 * Run: node --test tests/unit/hunt-sim-pit-plan-box.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

function session(over = {}) {
  const ctx = vm.createContext({ Math, console, Object, Array, Number, JSON, isFinite });
  ctx.window = ctx;
  ctx.M4 = { clamp: (v, a, b) => Math.max(a, Math.min(b, v)) };
  ctx.PitGeom = { STRAIGHT_V: 0.9 };
  ctx.TyreModel = { AI_CLASS: { medium: { code: "M" }, hard: { code: "H" }, soft: { code: "S" } } };
  ctx.AiStrategy = { cautionWindow: () => false, STRAT: { CAUTION_REACH: 6 } };
  vm.runInContext(readFileSync(join(ROOT, "js/race/pit-strategy.js"), "utf8"), ctx, { filename: absSrc("js/race/pit-strategy.js") });
  if (over.cautionWindow) ctx.AiStrategy.cautionWindow = over.cautionWindow;
  const G = { cautionInfo: () => ({ level: 0 }), vTop: () => 60, track: { total: 5000 }, ...over.G };
  // The lane half's nextSlot, verbatim (js/race/pit-lane.js): the rule planInfo must agree with.
  const nextSlot = (c, plan) => plan.seq[(c.pitStops || 0) + (c.pitState === "box" && !c.pitFitted ? 0 : 1)];
  const lane = { z: () => null, enabled: () => true, limit: () => 22, estimate: () => null, nextFor: () => null,
    nextSlot, refreshAiNext() {}, setNext() {}, arm() {}, toEntry: () => 0, cautionLevel: () => 0, ...over.lane };
  return vm.runInContext("PitStrategy", ctx).create(G, lane);
}

test("in the box before the fit, planInfo reads the stop in progress, not the one after it", () => {
  const pits = session();
  const plan = { stops: 2, seq: ["soft", "medium", "hard"], stints: [10, 10, 10], lapsAt: [10, 20] };
  const c = { local: false, lap: 10, pitStops: 0, pitState: "none", pitFitted: false, pitPlan: plan };
  assert.equal(pits.planInfo(c).next, 10, "before the stop: the first planned lap");
  // Arrival in the box: pit-lane.js counts the stop before the crew fits the set.
  c.pitState = "box"; c.pitStops = 1;
  let i = pits.planInfo(c);
  assert.equal(i.code, "M", "nextCode names the set this stop fits");
  assert.equal(i.next, 10, "…and the lap is the same stop's, not the second stop's lap 20");
  assert.match(i.text, /BOX L10 M$/);
  assert.equal(i.lapsToStop, 0);
  // The set is on: from here the plan looks ahead to the second stop.
  c.pitFitted = true; i = pits.planInfo(c);
  assert.equal(i.next, 20); assert.equal(i.code, "H");
});

test("the last stop is not DONE until its set is fitted", () => {
  const pits = session();
  const c = { local: false, lap: 12, pitStops: 1, pitState: "box", pitFitted: false,
    pitPlan: { stops: 1, seq: ["medium", "hard"], stints: [12, 13], lapsAt: [12] } };
  assert.doesNotMatch(pits.planInfo(c).text, /DONE/, "the crew is still fitting it");
  c.pitFitted = true;
  assert.match(pits.planInfo(c).text, /DONE/);
});

// #11847 P1: planInfo ran on every HUD tick and built cautionInfo() objects just to read .level.
test("planInfo reads the allocation-free caution level, never cautionInfo", () => {
  const G = { cautionInfo: () => { throw new Error("cautionInfo allocates every HUD tick"); }, cautionLevel: () => 2 };
  const pits = session({ G, cautionWindow: (lv) => lv >= 2 && lv < 4,
    lane: { cautionLevel: () => (G.cautionLevel ? G.cautionLevel() : G.cautionInfo().level),
      estimate: () => ({ lossS: 9.6, marginS: 4 }) } });
  const c = { local: true, lap: 8, pitStops: 0, pitState: "none", pitPlan: { stops: 1, seq: ["medium", "hard"], stints: [10, 15], lapsAt: [10] } };
  const i = pits.planInfo(c);
  assert.equal(i.state, "cheap", "a VSC two laps from the planned stop reads as the cheaper stop");
  assert.equal(i.text, "CHEAPER STOP · ~10s · BOX NOW H");
  G.cautionLevel = () => 0;
  assert.equal(pits.planInfo(c).state, "", "green: the plain plan line");
});
