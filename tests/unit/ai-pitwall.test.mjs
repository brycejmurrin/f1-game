/* ai-pitwall.test.mjs — #7930 member 6 (#7506 phase 9). One think from a hand-written world
 * record. Scripts are evaluated in a plain context; this does not boot the game VM.
 *
 * Run: node --test tests/unit/ai-pitwall.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

function load() {
  const ctx = vm.createContext({ Math, console, Object, Array, Number, JSON, isFinite });
  seedLog(ctx);
  ctx.window = ctx;
  for (const f of ["js/core/mat4.js", "js/physics/consts.js", "js/data/teams.js", "js/car/parts.js",
                   "js/core/hash32.js", "js/data/driver-ratings.js", "js/physics/tyre-model.js", "js/physics/ai-strategy.js", "js/race/race-control.js",
                   "js/physics/ai-pitwall.js"]) {
    vm.runInContext(readFileSync(join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
  }
  return vm.runInContext("AiPitWall", ctx);
}

const W = load();
const SRC = readFileSync(join(ROOT, "js/physics/ai-pitwall.js"), "utf8");

function car(over = {}) {
  return {
    pitArmed: false, pitState: "none", lap: 8, pitStops: 0, prog: 100, speed: 50, s: 100,
    tyre: { tread: 0, code: "M" },
    pitPlan: { stops: 1, seq: ["medium", "hard"], lapsAt: [8], pitLossLaps: 0.2, loadK: 1, scripted: false },
    ...over,
  };
}

function world(over = {}) {
  return {
    persona: "ai", laps: 20, flagOut: false, flyingOwns: false, caution: 0, wantTread: 0, wetness: 0,
    track: { total: 5000 }, cars: [], isOut: () => false,
    tyres: { spent: () => 0.1, planLaps: (life) => life, lapsOn: () => 3, lapsLeft: () => 8 },
    ...over,
  };
}

test("the module names no façade member", () => {
  assert.equal(/\bG\./.test(SRC), false);
});

// Split-newline counts, the same counter as tools/check/ratchets.mjs. Shrink-only: a shorter file lowers the number here.
test("pit-lane.js and pit-strategy.js only get shorter", () => {
  const n = (f) => readFileSync(join(ROOT, f), "utf8").split("\n").length;
  // #9280 carve: the tyre own/pick half (110 lines) moved pit-lane.js → pit-strategy.js; shrink-only from here.
  assert.equal(n("js/race/pit-lane.js"), 1287);   // #14136 arm/disarm edges (-2) + #14137 estimate floor (-1), was 1290
  assert.equal(n("js/race/pit-strategy.js"), 412);   // #10867: final-lap compound re-arm (was 404, #9771)
});

test("think from a hand-written world record boxes on the plan's lap", () => {
  assert.equal(W.think(car(), world()), "plan");
});

test("a driven real race keeps recorded wet stops even when the set could finish", () => {
  const c = car({ tyre: { tread: 2, code: "W" },
    pitPlan: { scripted: true, stops: 1, lapsAt: [8], seq: ["wet", "wet"] } });
  const rain = world({ wantTread: 2, wetness: 1 });
  rain.tyres.lapsLeft = () => 20;
  assert.equal(W.think(c, rain), "plan", "lap 8 is a recorded stop");
  c.pitPlan.scripted = false;
  assert.equal(W.think(c, rain), "", "an ordinary wet race still uses remaining tyre life");
});

test("wet wear cannot add a scripted stop, but a change of tread still can", () => {
  const c = car({ tyre: { tread: 2, code: "W" },
    pitPlan: { scripted: true, stops: 0, lapsAt: [], seq: ["wet"] } });
  const rain = world({ wantTread: 2, wetness: 1 });
  rain.tyres.lapsLeft = () => 1;
  rain.tyres.planLaps = () => 16;
  assert.equal(W.think(c, rain), "");
  assert.equal(W.think(c, world()), "weather", "the track dried");
  c.pitPlan.scripted = false;
  assert.equal(W.think(c, rain), "plan", "the wet set would normally trigger a stop");
});

test("a player persona never arms a stop", () => {
  assert.equal(W.think(car(), world({ persona: "player" })), "");
});

test("a red flag is not a pit window", () => {
  assert.equal(W.think(car(), world({ caution: 4 })), "");
});

test("a player replan on the wrong tread leaves the plan alone", () => {
  const c = car({ tyre: { tread: 0, code: "M", life: 20 } });
  const before = c.pitPlan.stops;
  assert.equal(W.replan(c, world({ persona: "player", wantTread: 2 })), false);
  assert.equal(c.pitPlan.stops, before);
});

// #10145 m1: the per-tick scratch record is born with every field think() writes, so the first call adds none.
test("the pit-call scratch keeps its key shape across the first think", () => {
  const fresh = load();
  const ctx = fresh._t.pitCtx;
  const before = Object.keys(ctx).join(",");
  fresh.think(car({ tyre: { tread: 0, code: "M" } }), world({ wantTread: 2, wetness: 0.6, treadLapsLeft: 6 }));
  assert.equal(Object.keys(ctx).join(","), before);
  assert.ok(Object.hasOwn(ctx, "treadGain") && Object.hasOwn(ctx, "treadLapsLeft"));
});

test("an extra weather stop does not consume a later recorded Real Race stop", () => {
  const c = car({ lap: 3, pitPlan: { scripted: true, stops: 2, lapsAt: [8, 14],
    seq: ["medium", "hard", "soft"], realFrom: [9, 15], pitLossLaps: 0.2 } });
  const rain = world({ wantTread: 2, wetness: 1 });
  assert.equal(W.think(c, rain), "weather");
  c.pitStops++;
  c.tyre = { tread: 2, code: "W" };
  W.alignPlan(c, rain.laps);
  c.lap = 8;
  assert.equal(W.think(c, rain), "plan", "the recorded lap 8 stop is still due");
  assert.deepEqual(c.pitPlan.lapsAt, [3, 8, 14]);
  assert.deepEqual(c.pitPlan.seq, ["medium", "wet", "hard", "soft"]);
  assert.deepEqual(c.pitPlan.realFrom, [9, 15], "jump-in history is the original recording");
  c.pitStops++;
  assert.equal(W.alignPlan(c, rain.laps), false, "a wet stop on its scheduled lap consumes the slot");
  c.lap = 14;
  assert.equal(W.think(c, rain), "plan");
});

test("scripted stops and a spent rival call skip the field scan without losing caution checks", () => {
  const c = car({ lap: 7, experience: 1, awareness: 1 });
  const boxed = car({ prog: 75, pitState: "box" });
  let reads = 0;
  const w = world({ cars: [c, boxed], isOut: () => { reads++; return false; } });
  w.tyres.spent = () => 0.6;
  w.tyres.planLaps = () => 20;
  assert.equal(W.think(c, w), "cover");
  assert.equal(reads, 1);
  c._rivalStop = true;
  assert.equal(W.think(c, w), "");
  w.caution = 3;
  assert.equal(W.think(c, w), "caution");
  w.tyres.planLaps = () => 5;
  assert.equal(W.think(c, w), "", "next set would not last");
  c._rivalStop = false;
  c.pitPlan.scripted = true;
  w.tyres.planLaps = () => 20;
  assert.equal(W.think(c, w), "");
  c.lap = 8;
  assert.equal(W.think(c, w), "plan");
  assert.equal(reads, 1, "only the eligible cover needed a field scan");
});

// #13060 B4: a pre-line box on lap 8 logs its set from lap 9 (lap0 = lap + tyreLapAdj), but lapsAt is the raw box
// lap. alignPlan (after every pit-stop fit) stamps the box lap; replan rebuilds the made stops from it.
function stopAt(c, lap, code, lap0) {
  const log = c.tyreLog || (c.tyreLog = [{ code: "M", lap0: 0, lap1: null }]);
  log[log.length - 1].lap1 = lap0;
  log.push({ code, lap0, lap1: null });
  c.lap = lap; c.pitStops++; c.tyre = { tread: 0, code, life: 1 };
  W.alignPlan(c, 30);
}
function wearing() {
  const w = world({ laps: 30 });
  w.tyres.spent = () => 0.6; w.tyres.lapsOn = () => 3; w.tyres.planLaps = () => 10;
  return w;
}

test("replan keeps a pre-line stop on its box lap, as alignPlan writes it", () => {
  const aligned = car({ lap: 8, pitStops: 1, tyreLapAdj: 1, tyre: { tread: 2, code: "W" },
    pitPlan: { stops: 1, seq: ["medium", "hard"], lapsAt: [12], pitLossLaps: 0.2, loadK: 1, scripted: false } });
  assert.equal(W.alignPlan(aligned, 30), true, "an off-plan wet stop joins the plan");
  assert.equal(aligned.pitPlan.lapsAt[0], 8, "alignPlan writes the raw box lap");

  const c = car({ pitStops: 0, pitPlan: { stops: 2, seq: ["medium", "hard", "hard"], lapsAt: [8, 14], pitLossLaps: 0.2, loadK: 1, scripted: false } });
  stopAt(c, 8, "H", 9);    // before the line: logged from lap 9
  stopAt(c, 14, "H", 14);  // after the line: logged from lap 14
  c.lap = 18;
  assert.equal(W.replan(c, wearing()), true, "the set cannot reach the flag: the plan moves");
  assert.deepEqual([...c.pitPlan.lapsAt.slice(0, 2)], [8, 14], `the made stops stay on their box laps: ${JSON.stringify(c.pitPlan.lapsAt)}`);
  assert.deepEqual([...c.pitPlan.stints.slice(0, 2)], [8, 6]);
});

// RealRace.refit rebuilds a jump-in's history with raw laps and never calls alignPlan: those entries read as logged.
test("replan reads an unstamped (refit or restored) log entry as logged", () => {
  const c = car({ lap: 12, pitStops: 1, tyreLapAdj: 1, tyre: { tread: 0, code: "H", life: 1 },
    tyreLog: [{ code: "M", lap0: 0, lap1: 8 }, { code: "H", lap0: 8, lap1: null }],
    pitPlan: { stops: 1, seq: ["medium", "hard"], lapsAt: [8], pitLossLaps: 0.2, loadK: 1, scripted: false } });
  assert.equal(W.replan(c, wearing()), true);
  assert.equal(c.pitPlan.lapsAt[0], 8, `a refit's raw lap is not shifted by the live tyreLapAdj: ${JSON.stringify(c.pitPlan.lapsAt)}`);
});

// #13060 B1: think() is the only door to rivalsOf and wetLapsToStop.
test("the export is replan, think and alignPlan", () => {
  assert.deepEqual(Object.keys(W).filter((k) => k !== "_t"), ["replan", "think", "alignPlan"]);
});

test("a wet replan announces a change of box lap only when the lap moves", () => {
  for (const oldLap of [8, 7, 9]) {
    const c = car({ lap: 5, tyre: { tread: 2, code: "W", life: 1.1 },
      pitPlan: { stops: 1, seq: ["medium", "hard"], lapsAt: [oldLap] } });
    const calls = [];
    const rain = world({ persona: "player", laps: 14, wantTread: 2, announce: (line) => calls.push(line) });
    rain.tyres.lapsLeft = () => 4;
    rain.tyres.planLaps = () => 12;
    assert.equal(W.replan(c, rain), true);
    assert.deepEqual([...c.pitPlan.seq], ["wet", "wet"]);
    assert.deepEqual([...c.pitPlan.lapsAt], [8]);
    if (oldLap === 8) assert.deepEqual(calls, []);
    else assert.match(calls[0], oldLap < 8 ? /EXTEND TO LAP 8/ : /BOX LAP 8/);
  }
});
