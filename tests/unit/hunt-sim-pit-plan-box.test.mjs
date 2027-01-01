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

const tyresAt = (wear) => ({ spent: () => wear, planLaps: (life, laps) => life * laps });
function session(over = {}) {
  const ctx = vm.createContext({ Math, console, Object, Array, Number, JSON, isFinite });
  ctx.window = ctx;
  ctx.M4 = { clamp: (v, a, b) => Math.max(a, Math.min(b, v)) };
  ctx.PitGeom = { STRAIGHT_V: 0.9 };
  ctx.TyreModel = { treadFor: () => 0, AI_CLASS: { medium: { code: "M" }, hard: { code: "H" }, soft: { code: "S" } } };
  ctx.AiStrategy = { cautionWindow: () => false, STRAT: { CAUTION_REACH: 6 } };
  vm.runInContext(readFileSync(join(ROOT, "js/physics/ai-pitwall.js"), "utf8"), ctx, { filename: absSrc("js/physics/ai-pitwall.js") });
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
  assert.match(i.text, /^BOX THIS LAP · M$/);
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

// #16039 P4: in the rain the engineer said "box for inters" while the chip said NO STOP.
test("the wrong tread for the road is BOX NOW whatever the plan says, until the last lap or a called stop", () => {
  const pits = session({ G: { lapsTarget: 25, wxArc: null }, lane: { nextFor: () => ({ code: "I" }) } });
  const want = pits.recommendedTread;
  const c = { local: true, lap: 5, pitStops: 0, pitState: "none", tyre: { code: "M", tread: 0 }, pitPlan: { stops: 0, seq: ["hard"], lapsAt: [] } };
  c.tyre.tread = want(c);
  assert.equal(pits.planInfo(c).text, "PLAN NO STOP", "the right tread keeps the plan");
  c.tyre.tread = want(c) + 1;
  const i = pits.planInfo(c);
  assert.deepEqual([i.text, i.state, i.next, i.lapsToStop], ["BOX NOW · I", "now", 5, 0]);
  c.pitArmed = true;
  assert.equal(pits.planInfo(c).text, "BOX THIS LAP · I", "called: the crew's set, this lap");
  c.pitArmed = false; c.lap = 25;
  assert.equal(pits.planInfo(c).text, "PLAN NO STOP", "no stop is worth making on the last lap");
});

// #16303 m3: online, a retired player read BOX NOW until the first car finished.
test("#16303: a retired car has no plan line, whatever tread it stopped on", () => {
  const pits = session({ G: { lapsTarget: 25, wxArc: null }, lane: { nextFor: () => ({ code: "I" }) } });
  const c = { local: true, lap: 5, pitStops: 0, pitState: "none", tyre: { code: "M", tread: 0 }, pitPlan: { stops: 0, seq: ["hard"], lapsAt: [] } };
  c.tyre.tread = pits.recommendedTread(c) + 1;
  assert.equal(pits.planInfo(c).state, "now", "anti-vacuity: running, it is called in");
  c.retired = true;
  assert.equal(pits.planInfo(c), null);
});

// #11847 P1: planInfo ran on every HUD tick and built cautionInfo() objects just to read .level.
test("planInfo reads the allocation-free caution level, never cautionInfo", () => {
  const G = { cautionInfo: () => { throw new Error("cautionInfo allocates every HUD tick"); }, cautionLevel: () => 2,
    lapsTarget: 25, tyres: tyresAt(0.6) };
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

// #14993: `marginS > 0` read "nobody behind" (null) as not cheap, and nothing read the wear or the next set's life.
test("#14993: CHEAPER STOP shows for the last car, and only on a used set whose replacement lasts", () => {
  const state = ({ wear = 0.6, marginS = null, life = 1, lap = 8, lapsAt = [10], level = 3, tread = 0, ranked = [], me = {} }) => {
    const pits = session({ G: { lapsTarget: 25, tyres: tyresAt(wear), cars: [], ranked }, cautionWindow: (lv) => lv >= 2 && lv < 4,
      lane: { cautionLevel: () => level, estimate: () => ({ lossS: 11, gapS: marginS, marginS }), nextFor: () => ({ code: "H", life, tread }) } });
    return pits.planInfo({ ...me, local: true, lap, pitStops: 0, pitState: "none",
      pitPlan: { stops: lapsAt.length, seq: ["medium", "hard", "soft"], lapsAt } }).state;
  };
  assert.equal(state({}), "cheap", "nobody behind on track");
  assert.equal(state({ marginS: 40 }), "cheap");
  assert.equal(state({ marginS: -3 }), "", "a car close behind gets past");
  assert.equal(state({ wear: 0.05, marginS: 40 }), "", "a fresh set");
  assert.equal(state({ level: 0 }), "", "green");
  // Lap 8 of 25, the stop due on lap 10: 18 laps to the flag, 12 to a second stop on lap 20.
  assert.equal(state({ life: 0.6 }), "", "the next set falls short of the flag");
  // …and to a car lapped four times (#16068), which has 15 laps to go rather than 18, it is long enough.
  assert.equal(state({ life: 0.6, ranked: [{ prog: 11.5 * 5000, lastLap: 90 }], me: { prog: 7.5 * 5000, lastLap: 90 } }), "cheap", "lapped");
  assert.equal(state({ life: 0.6, lapsAt: [10, 20] }), "cheap", "but reaches the stop after it");
  assert.equal(state({ life: 0.6, lapsAt: [10, 20], tread: 1 }), "", "a wet set owes the flag, not the dry plan's next stop");
});

// #14776: replan stops with <2 laps left, so a skipped stop keeps a stale lapsAt; planInfo must not BOX on the flag lap.
function session14776(over = {}) {
  const ctx = vm.createContext({ Math, console, Object, Array, Number, JSON, isFinite });
  ctx.window = ctx;
  ctx.M4 = { clamp: (v, a, b) => Math.max(a, Math.min(b, v)) };
  ctx.PitGeom = { STRAIGHT_V: 0.9 };
  ctx.TyreModel = {
    treadFor: () => 0,
    AI_CLASS: { medium: { code: "M" }, hard: { code: "H" }, soft: { code: "S" } },
  };
  ctx.AiStrategy = { cautionWindow: () => false, STRAT: { CAUTION_REACH: 6 } };
  vm.runInContext(readFileSync(join(ROOT, "js/race/sporting-regs.js"), "utf8"), ctx, { filename: absSrc("js/race/sporting-regs.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/race/race-control.js"), "utf8"), ctx, { filename: absSrc("js/race/race-control.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/race/session-kind.js"), "utf8"), ctx, { filename: absSrc("js/race/session-kind.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/physics/ai-pitwall.js"), "utf8"), ctx, { filename: absSrc("js/physics/ai-pitwall.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/race/pit-strategy.js"), "utf8"), ctx, { filename: absSrc("js/race/pit-strategy.js") });
  if (over.cautionWindow) ctx.AiStrategy.cautionWindow = over.cautionWindow;
  const G = {
    cautionInfo: () => ({ level: 0 }),
    cautionLevel: () => 0,
    raceWeather: "dry",
    trackWetness: () => 0,
    session: "race",
    vTop: () => 60,
    track: { total: 5000 },
    cars: [],
    ...over.G,
  };
  const nextSlot = (c, plan) => plan.seq[(c.pitStops || 0) + (c.pitState === "box" && !c.pitFitted ? 0 : 1)];
  const lane = {
    z: () => ({ lenM: 200, boxS: 22, entryRoadM: 50, exitRoadM: 50 }),
    enabled: () => true,
    limit: () => 22,
    estimate: () => null,
    nextFor: () => null,
    nextSlot,
    refreshAiNext() {},
    setNext() {},
    arm() {},
    toEntry: () => 0,
    cautionLevel: () => (G.cautionLevel ? G.cautionLevel() : 0),
    ...over.lane,
  };
  return { pits: vm.runInContext("PitStrategy", ctx).create(G, lane), G };
}

test("#14776: last lap with a skipped stop and no second compound owed reads as no box call", () => {
  const { pits } = session14776({ G: { lapsTarget: 7 } });
  const c = {
    local: true,
    lap: 7,
    pitStops: 0,
    pitState: "none",
    pitFitted: false,
    tyreLog: [{ code: "S", lap0: 0, lap1: null }],
    tyre: { code: "S", tread: 0 },
    pitPlan: { stops: 1, seq: ["soft", "medium"], stints: [6, 2], lapsAt: [6] },
  };
  const i = pits.planInfo(c);
  assert.deepEqual({ next: i.next, lapsToStop: i.lapsToStop, state: i.state }, { next: null, lapsToStop: null, state: "" });
});

test("#14776: last lap still says BOX when the second dry compound is owed (8+ lap race)", () => {
  const { pits, G } = session14776({ G: { lapsTarget: 8 } });
  const c = {
    local: true,
    lap: 8,
    pitStops: 0,
    pitState: "none",
    tyreLog: [{ code: "M", lap0: 0, lap1: null }],
    tyre: { code: "M", tread: 0 },
    pitPlan: { stops: 1, seq: ["medium", "hard"], stints: [4, 4], lapsAt: [4] },
  };
  assert.equal(pits.owesCompound(c), true, "anti-vacuity");
  const i = pits.planInfo(c);
  assert.deepEqual({ state: i.state, lapsToStop: i.lapsToStop }, { state: "now", lapsToStop: -4 });
  G.cars = [{ finished: true }];
  const flagged = pits.planInfo({ ...c, lap: 5 });
  assert.equal(pits.owesCompound({ ...c, lap: 5 }), true);
  assert.equal(flagged.state, "now", "after the leader flags, owed compound still boxes");
});

test("#14776: last lap under caution does not paint CHEAPER STOP when no compound is owed", () => {
  const { pits } = session14776({
    cautionWindow: (lv) => lv >= 2 && lv < 4,
    G: { lapsTarget: 7, cautionLevel: () => 2 },
    lane: { estimate: () => ({ lossS: 9.6, marginS: 4 }) },
  });
  const c = {
    local: true,
    lap: 7,
    pitStops: 0,
    pitState: "none",
    tyreLog: [{ code: "S", lap0: 0, lap1: null }],
    pitPlan: { stops: 1, seq: ["soft", "medium"], stints: [6, 2], lapsAt: [6] },
  };
  const i = pits.planInfo(c);
  assert.deepEqual({ next: i.next, state: i.state }, { next: null, state: "" });
});

// #16161: a lapped car is flagged laps before its own count reaches the distance, so a stop planned on or past that lap is never made.
test("#16161: planInfo calls no stop on or past a lapped car's own last lap", () => {
  const T0 = 5000;
  const at = ({ lap, stop, down = 2, compounds = ["M", "H"], tread = 0 }) => {
    const leader = { lap: lap + down, prog: (lap - 0.5 + down) * T0, lastLap: 90 };
    const c = { local: true, lap, prog: (lap - 0.8) * T0, lastLap: 90, pitStops: 0, pitState: "none",
      tyreLog: compounds.map((code) => ({ code, lap0: 0, lap1: null })), tyre: { code: "M", tread },
      pitPlan: { stops: 1, seq: ["medium", "hard"], lapsAt: [stop] } };
    const { pits } = session14776({ G: { lapsTarget: 50, cars: [leader, c], ranked: [leader, c] } });
    const i = pits.planInfo(c);
    return { left: pits.lapsToFlag(c), state: i.state, next: i.next, text: i.text };
  };
  // Two laps down: the leader's lap 50 is this car's lap 48.
  assert.equal(at({ lap: 47, stop: 49 }).left, 2, "anti-vacuity: laps 47 and 48");
  for (const [lap, stop] of [[47, 48], [48, 48], [48, 49], [48, 46], [46, 49]]) {
    const i = at({ lap, stop });
    assert.deepEqual([i.state, i.next], ["", null], `lap ${lap}, stop ${stop}: ${i.text}`);
    assert.match(i.text, /DONE/);
  }
  // A stop before that lap keeps both calls, and so does the lead lap.
  assert.equal(at({ lap: 46, stop: 47 }).state, "soon");
  assert.equal(at({ lap: 47, stop: 47 }).state, "now");
  assert.equal(at({ lap: 47, stop: 48, down: 0 }).state, "soon");
  assert.equal(at({ lap: 48, stop: 48, down: 0 }).state, "now");
  // A second dry compound still owed: the stop is worth its call to the flag.
  assert.equal(at({ lap: 47, stop: 48, compounds: ["M"] }).state, "soon");
  assert.equal(at({ lap: 48, stop: 48, compounds: ["M"] }).state, "now");
  // #16243: the wrong tread is worth a stop until the car's own last lap.
  assert.equal(at({ lap: 47, stop: 49, tread: 1 }).state, "now");
  assert.equal(at({ lap: 48, stop: 49, tread: 1 }).state, "");
  // #16243 m3: planned past that last lap, it is shown and called for it.
  for (const [lap, state] of [[46, ""], [47, "soon"], [48, "now"]]) {
    const i = at({ lap, stop: 49, compounds: ["M"] });
    assert.deepEqual([i.state, i.next], [state, 48], `lap ${lap}: ${i.text}`);
  }
});
