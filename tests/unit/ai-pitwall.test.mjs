/* ai-pitwall.test.mjs — #7930 member 6 (#7506 phase 9). One think from a hand-written world
 * record. Scripts are evaluated in a plain context; this does not boot the game VM.
 *
 * Run: node --test tests/unit/ai-pitwall.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

function load(extra = []) {
  const ctx = vm.createContext({ Math, console, Object, Array, Number, JSON, isFinite });
  seedLog(ctx);
  ctx.window = ctx;
  for (const f of ["js/core/mat4.js", "js/physics/consts.js", "js/data/teams.js", "js/car/parts.js",
                   "js/core/hash32.js", "js/data/driver-ratings.js", "js/physics/tyre-model.js", "js/physics/ai-strategy.js", "js/race/race-control.js",
                   "js/race/rain-cells.js", "js/race/weather-arc.js", "js/physics/ai-pitwall.js", ...extra]) {
    vm.runInContext(readFileSync(join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
  }
  return vm.runInContext("({ W: AiPitWall, Arc: WeatherArc, Tyre: TyreModel, A: AiStrategy, Race: RaceControl })", ctx);
}

const M = load(), W = M.W;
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
  assert.equal(n("js/race/pit-lane.js"), 1246);   // #15005 boxBusy is boxHeld (-1), #15586 painted lane (-39), #14993 (-1), #14136 arm/disarm edges (-2) + #14137 estimate floor (-1), was 1290
  assert.equal(n("js/race/pit-strategy.js"), 407);   // #14766 tread carve + #14776 final-lap no-BOX (was 412, #10867)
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

test("a called stop holds the player's plan: no plan B over BOX BOX (#16039)", () => {
  const said = [], mk = (over) => car({ tyre: { tread: 0, code: "S", life: 10 }, lap: 8, ...over });
  const w = () => world({ persona: "player", nextTyre: () => ({ code: "M", life: 20 }), compoundRule: () => false, announce: (l) => said.push(l) });
  const open = mk();
  W.replan(open, w());
  assert.notEqual(open.pitPlan.lapsAt[0], 8, "uncalled, these tyres re-cut the plan");
  const n = said.length, called = mk({ pitArmed: true }), before = JSON.stringify(called.pitPlan);
  assert.equal(W.replan(called, w()), false);
  assert.equal(JSON.stringify(called.pitPlan), before);
  assert.equal(said.length, n, "and nothing is announced");
});

// #10145 m1: the per-tick scratch record is born with every field think() writes, so the first call adds none.
test("the pit-call scratch keeps its key shape across the first think", () => {
  const fresh = load().W;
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

// #14651: the player's seat in a Real Race. The box latch counts the stop, then alignPlan runs after the fit.
function seat(plan = {}) {
  return car({ human: true, local: true, pitPlan: { scripted: true, stops: 2, lapsAt: [8, 14],
    seq: ["medium", "hard", "soft"], realFrom: [9, 15], pitLossLaps: 0.2, ...plan } });
}
function box(c, lap, tread, code) {
  c.lap = lap; c.pitStops++; c.tyre = { tread, code };
  return W.alignPlan(c, 20);
}
const nextStop = (c) => c.pitPlan.lapsAt[c.pitStops];

test("a player's early weather stop keeps the next recorded stop", () => {
  const c = seat();
  assert.equal(box(c, 3, 2, "W"), true);
  assert.equal(nextStop(c), 8, "the recorded lap 8 stop is still next");
  assert.deepEqual([...c.pitPlan.lapsAt], [3, 8, 14]);
  assert.deepEqual([...c.pitPlan.seq], ["medium", "wet", "hard", "soft"]);
  assert.deepEqual([...c.pitPlan.stints], [3, 5, 6, 6]);
  assert.equal(c.pitPlan.stops, 3);
  assert.equal(box(c, 5, 0, "M"), true, "back to slicks early is a weather stop too");
  assert.equal(nextStop(c), 8);
  assert.equal(box(c, 7, 0, "H"), false, "then a dry-for-dry early stop is the lap 8 stop");
  assert.equal(nextStop(c), 14);
});

test("the lap-by-lap re-cut leaves a player's recorded stops alone", () => {
  const c = seat();
  box(c, 3, 2, "W");
  c.lap = 4; c.tyre.life = 30;
  const said = [], rain = world({ persona: "player", wantTread: 2, announce: (line) => said.push(line) });
  assert.equal(W.replan(c, rain), false);
  assert.equal(nextStop(c), 8);
  assert.deepEqual(said, []);
  c.pitPlan.scripted = false;
  assert.equal(W.replan(c, rain), true, "an ordinary race's plan is still re-cut");
});

// #14706: replan is the once-a-lap call. A slot the player drove past goes; the rest of the recording stays put.
function drive(c, lap, over = {}) {
  c.lap = lap;
  return W.replan(c, world({ persona: "player", ...over }));
}

test("a recorded stop the player skipped expires, and the next recorded stop keeps its lap and set", () => {
  const c = seat();
  assert.equal(drive(c, 8), false, "due now");
  assert.equal(drive(c, 9), false, "one lap late is still that stop");
  assert.equal(nextStop(c), 8);
  assert.equal(drive(c, 10), true, "two laps on it is missed");
  assert.deepEqual([...c.pitPlan.lapsAt], [14]);
  assert.deepEqual([...c.pitPlan.seq], ["medium", "soft"]);
  assert.deepEqual([...c.pitPlan.stints], [14, 6]);
  assert.equal(c.pitPlan.stops, 1);
  assert.deepEqual([...c.pitPlan.realFrom], [9, 15], "jump-in history is the original recording");
  assert.equal(drive(c, 11), false);
  assert.equal(drive(c, 16), true, "the last one can be skipped too");
  assert.equal(nextStop(c), undefined, "none is due");
  assert.equal(c.pitPlan.stops, 0);
});

test("a stop one lap late, or already called, is still the recorded stop", () => {
  const late = seat();
  drive(late, 9);
  assert.equal(box(late, 9, 0, "H"), false);
  assert.equal(nextStop(late), 14);
  const called = seat();
  called.pitArmed = true;
  assert.equal(drive(called, 10), false);
  assert.equal(nextStop(called), 8);
});

test("two missed recorded stops in a row never leave a second one overdue", () => {
  const both = seat({ stops: 3, lapsAt: [6, 8, 14], seq: ["medium", "hard", "medium", "soft"] });
  assert.equal(drive(both, 10), true);
  assert.deepEqual([...both.pitPlan.lapsAt], [14], "both went at once");
  assert.deepEqual([...both.pitPlan.seq], ["medium", "soft"]);
  assert.equal(both.pitPlan.stops, 1);
  const close = seat({ lapsAt: [8, 9] });
  assert.equal(drive(close, 9), true, "the lap 9 stop is due, so the lap 8 one is gone");
  assert.equal(nextStop(close), 9);
  box(close, 9, 0, "S");
  assert.equal(nextStop(close), undefined, "one stop clears the call");
});

test("a skipped stop made after an earlier one keeps the stops already made", () => {
  const c = seat();
  box(c, 8, 0, "H");
  assert.equal(drive(c, 16), true);
  assert.deepEqual([...c.pitPlan.lapsAt], [8]);
  assert.deepEqual([...c.pitPlan.seq], ["medium", "hard"]);
  assert.equal(c.pitPlan.stops, 1);
});

test("a late change to the skipped stop's tread keeps the next recorded stop, and the change back is it", () => {
  const c = seat({ seq: ["medium", "wet", "hard"] });
  assert.equal(drive(c, 10, { wantTread: 2 }), true, "rain does not hold the expiry");
  assert.equal(box(c, 11, 2, "W"), true);
  assert.equal(nextStop(c), 14);
  assert.equal(box(c, 13, 0, "H"), false, "the recorded change back, a lap early");
  assert.equal(nextStop(c), undefined);
});

test("an AI car's recorded stops never expire", () => {
  const c = seat();
  c.human = c.local = false; c.lap = 12;
  assert.equal(W.replan(c, world()), false);
  assert.deepEqual([...c.pitPlan.lapsAt], [8, 14]);
  assert.equal(W.think(c, world()), "plan");
});

test("a player's early stop on the recorded tread uses up its recorded stop", () => {
  const dry = seat();
  assert.equal(box(dry, 6, 0, "H"), false);
  assert.equal(nextStop(dry), 14);
  assert.deepEqual([...dry.pitPlan.lapsAt], [8, 14]);
  const rain = seat({ seq: ["medium", "wet", "hard"] });
  assert.equal(box(rain, 7, 2, "W"), false, "the recorded change to wets, a lap early");
  assert.equal(nextStop(rain), 14);
  assert.equal(box(rain, 12, 0, "H"), false, "the recorded change back, two laps early");
  assert.equal(nextStop(rain), undefined);
});

test("a player's weather stop on the recorded lap is that stop, and the early return to slicks is extra", () => {
  const c = seat();
  assert.equal(box(c, 8, 2, "W"), false);
  assert.equal(nextStop(c), 14);
  assert.equal(box(c, 11, 0, "M"), true);
  assert.equal(nextStop(c), 14, "the recorded lap 14 stop is still next");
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
test("the export is the plan calls and the tread look-ahead", () => {
  assert.deepEqual(Object.keys(W).filter((k) => k !== "_t"), ["lapsRemaining", "stopLap", "replan", "think", "alignPlan", "looksAhead", "treadAhead", "pickStands"]);
});

// #14895 R3: the player's re-cut stays on the catalogue lives planFor used; an AI's stays on AI_CLASS even when offered them.
test("a player's re-cut prices a medium on the catalogue life, an AI's on its class life", () => {
  const catalogue = { soft: 0.67, medium: 0.88, hard: 1.06 };
  const asked = (persona) => {
    const lives = new Set(), w = world({ persona, lifeOf: (cls) => catalogue[cls] });
    w.tyres.planLaps = (life) => { lives.add(life); return life * 20; };
    W.replan(car({ lap: 5, tyre: { tread: 0, code: "H", life: 1.06 } }), w);
    return lives;
  };
  const player = asked("player"), ai = asked("ai");
  assert.ok(player.has(0.88) && !player.has(0.74), "player: " + [...player]);
  assert.ok(ai.has(0.74) && !ai.has(0.88), "AI: " + [...ai]);
});

// #16068 T1: a re-cut can never stop before this lap, so a worn set driven past its box lap read as "HOLDING UP".
function staysOut(rate, { laps = 57, box = 24, to = 50, wet = false } = {}) {
  const said = [], c = car({ lap: 1, tyreLog: [{ code: "M", lap0: 0, lap1: null }], tyre: { tread: wet ? 2 : 0, code: wet ? "W" : "M", life: 0.88 },
    pitPlan: { stops: 2, seq: wet ? ["wet", "wet", "wet"] : ["medium", "hard", "medium"], lapsAt: [box, 40], pitLossLaps: 0.2, loadK: 1, scripted: false } });
  const w = world({ persona: "player", laps, wantTread: wet ? 2 : 0, nextTyre: (o) => o.tyre, compoundRule: () => false, announce: (l) => said.push(l) });
  w.tyres = { spent: () => Math.min(2, (c.lap - 1) * rate), planLaps: (life) => life * 28, lapsOn: () => c.lap - 1,
    lapsLeft: () => Math.max(0, 1 / rate - (c.lap - 1)) };
  const boxAt = [];
  for (c.lap = box; c.lap <= to; c.lap++) { W.replan(c, w); boxAt.push(c.pitPlan.lapsAt[0] - c.lap); }
  return { c, w, said, boxAt };
}

test("#16068: a worn set driven past its box lap keeps the box call and is never told it is holding up", () => {
  for (const wet of [false, true]) {
    const { c, said, boxAt } = staysOut(0.043, { wet });
    assert.deepEqual([...new Set(boxAt)], [0], `wet ${wet}: due this lap, every lap: ${boxAt}`);
    assert.deepEqual(said.filter((l) => /HOLDING UP/.test(l)), [], `wet ${wet}`);
    assert.ok(c.pitPlan.lapsAt.slice(1).every((n) => n > 50), `the stops after it still move: ${JSON.stringify(c.pitPlan.lapsAt)}`);
  }
});

test("#16068: a set that does reach the new lap may still extend on the box lap, and a fresh one after it", () => {
  const nursed = staysOut(0.02, { to: 24 });
  assert.ok(nursed.boxAt[0] > 0, "half worn on lap 24: " + nursed.boxAt);
  assert.ok(nursed.said.some((l) => /HOLDING UP/.test(l)), nursed.said.join());
  const { c, w } = staysOut(0.043, { to: 28 });
  c.lap = 32; w.tyres.lapsOn = () => 3; w.tyres.spent = () => 0.1;   // a red flag's free change on lap 29
  W.replan(c, w);
  assert.notEqual(c.pitPlan.lapsAt[0], 32, "a fresh set is planned afresh: " + JSON.stringify(c.pitPlan.lapsAt));
});

// #16068 T3: a lapped car takes the flag at its first crossing after the leader's.
test("#16068: laps to go end at the leader's flag for a car a lap down on the road", () => {
  const L = 5000, at = (lap, into, over = {}) => ({ lap, prog: (lap - 1 + into) * L, lastLap: 90, ...over });
  const togo = (c, leader) => W.lapsRemaining(c, 60, leader, L);
  assert.equal(togo(at(54, 0.5), at(58, 0.6)), 3, "the leader has 2.4 laps left: this lap and two more");
  assert.equal(togo(at(54, 0.5, { lastLap: 180 }), at(58, 0.6)), 2, "half the pace: 1.2 laps");
  assert.equal(togo(at(57, 0.9), at(58, 0.1)), 4, "one lap number apart on the line, not a lap down");
  assert.equal(togo(at(54, 0.5), at(61, 0.1, { finished: true })), 1, "the flag is out");
  assert.equal(togo(at(54, 0.5, { lastLap: 0 }), at(58, 0.6)), 7, "no lap time yet: its own count");
  assert.equal(togo(at(54, 0.5), null), 7);
  assert.equal(W.lapsRemaining({ lap: 0 }, 20, null, L), 21);
});

// #16243 m1: due to be lapped, but not yet a lap down on the road.
test("#16243: a car due to be lapped counts to the leader's flag before it is a lap down", () => {
  const L = 5000, at = (lap, into, lastLap) => ({ lap, prog: (lap - 1 + into) * L, lastLap });
  const togo = (c, leader) => W.lapsRemaining(c, 60, leader, L);
  assert.equal(togo(at(57, 0.52, 91.6), at(58, 0.5, 90)), 3, "0.98 of a lap down and losing 2 % a lap: laps 57, 58 and 59");
  assert.equal(togo(at(57, 0.02, 92), at(58, 0, 90)), 3, "the same with exactly three laps to run");
  assert.equal(togo(at(50, 0.6, 90), at(50, 0.9, 90)), 11, "on the pace: its own count");
  assert.equal(togo(at(20, 0.4, 115), at(20, 0.7, 90)), 41, "one slow lap (a stop) writes nothing off");
  assert.equal(togo(at(5, 0.1, 112), at(5, 0.5, 90)), 56, "a slow lap early on writes nothing off");
  assert.equal(togo(at(4, 0.5, 105), at(5, 0, 94)), 57, "half a lap down and 11 s a lap slower, the leader's stop to come: too soon to call");
  assert.equal(togo(at(50, 0.9, 92), at(50, 0.6, 90)), 11, "ahead of the leader on the road: its own count");
});

// #16243 m2, the wall's half: a caution must not pull forward a stop the race never reaches.
test("#16243: no caution stop for a slot past a lapped AI's own last lap", () => {
  const leader = { lap: 18, prog: 17.5 * 5000, lastLap: 90 };
  const why = (stop, over = {}) => W.think(car({ lap: 15, prog: 14.4 * 5000, lastLap: 90, pitPlan: {
    stops: 1, seq: ["medium", "hard"], lapsAt: [stop], pitLossLaps: 0.2, loadK: 1, scripted: false } }),
  world({ leader, caution: 3, tyres: { spent: () => 0.5, planLaps: () => 20, lapsOn: () => 9, lapsLeft: () => 9 }, ...over }));
  assert.equal(why(18), "", "its last lap is 17");
  assert.equal(why(17), "", "on it is as late");
  assert.equal(why(16), "caution", "a stop before it still takes the cheap window");
  assert.equal(why(18, { owes: () => true }), "caution", "a second compound still owed is worth the window");
});

test("#16068: a lapped AI prices its stop on the laps it will drive", () => {
  const leader = { lap: 19, prog: 18.5 * 5000, lastLap: 90 }, c = car({ lap: 15, prog: 14.4 * 5000, lastLap: 90, pitPlan: {
    stops: 1, seq: ["medium", "hard"], lapsAt: [15], pitLossLaps: 0.2, loadK: 1, scripted: false } });
  W.think(c, world({ leader }));
  assert.equal(W._t.pitCtx.lapsLeft, 2);
  W.think(car({ lap: 15 }), world());
  assert.equal(W._t.pitCtx.lapsLeft, 6);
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

test("a car stuck behind another with no world.track does not throw (#16221)", () => {
  const ahead = { prog: 120, speed: 50, pitStops: 0, pitState: "none", lap: 8 };
  const c = car({ _stuckFrom: 0, prog: 1e6, lap: 8, awareness: 1, aggression: 1 });
  const seen = [];
  for (const track of [null, undefined]) {
    c._stuckFrom = 0; ahead.prog = c.prog + 20;
    assert.doesNotThrow(() => W.think(c, world({ track, cars: [c, ahead], tyres: { spent: () => 0.6, planLaps: (l) => l, lapsOn: () => 9, lapsLeft: () => 8 } })));
    seen.push(c._stuckFrom);
  }
  assert.deepEqual(seen, [0, 0], "anti-vacuity: the latch was held, so the lap length was read");
  assert.equal(W._t.pitCtx.stuckBehind, false, "no lap length, no verdict");
});

// #16343 m1: laps by lap time, both cars. Each car's progress is straight-line inside a lap; the count is read as the
// counted car starts each lap, until it crosses after the leader's flag. `last` is the count on its real last lap.
const LAP_M = 5000;
function counts({ laps = 30, down = 1.25, leaderLap, carLap, pits = {} }) {
  const mk = (lapS, head) => ({ lapS, lap: 1, prog: head * LAP_M, lastLap: 0, pitStops: 0, from: 0, s0: head });
  const L = mk(leaderLap, down), C = mk(carLap, 0);
  const seen = [], dt = 0.25;
  // The leader starts `down` laps up the road: a lapped car from the first lap, as in the issue's example.
  L.lap = Math.floor(down) + 1;
  const step = (c, who) => {
    const was = c.lap;
    c.prog += LAP_M / c.lapS(c.lap) * dt;
    c.lap = Math.floor(c.prog / LAP_M) + 1;
    if (c.lap === was) return false;
    c.lastLap = c.lapS(was);
    if ((pits[who] || []).includes(was)) c.pitStops++;
    return true;
  };
  for (let t = 0; t < 1e5; t += dt) {
    if (step(L, "leader") && L.lap > laps) L.finished = true;
    if (!step(C, "car")) continue;
    if (L.finished || C.lap > laps) return { seen, last: seen.at(-1) };
    seen.push(W.lapsRemaining(C, laps, L, LAP_M));
  }
  throw new Error("the race never ended");
}
const oneLower = (seen) => seen.slice(1).every((n, i) => n === seen[i] - 1);

test("#16343 m1: one stop by either car never makes a lapped car's laps to go rise or skip", () => {
  const clean = () => 90, stopOn = (lap) => (n) => (n === lap ? 112 : 90);
  assert.ok(oneLower(counts({ leaderLap: clean, carLap: clean }).seen), "control: no stop");
  for (const lap of [10, 20, 23]) {
    const a = counts({ leaderLap: stopOn(lap), carLap: clean, pits: { leader: [lap] } });
    assert.ok(oneLower(a.seen) && a.last === 1, `the leader stops on lap ${lap}: ${a.seen}`);
    const b = counts({ leaderLap: clean, carLap: stopOn(lap), pits: { car: [lap] } });
    assert.ok(oneLower(b.seen) && b.last === 1, `the lapped car stops on lap ${lap}: ${b.seen}`);
  }
});

test("#16343 m1: a stop that slows both its in-lap and its out-lap is still not pace", () => {
  const r = counts({ leaderLap: (n) => (n === 20 || n === 21 ? 101 : 90), carLap: () => 90, pits: { leader: [20] } });
  assert.ok(oneLower(r.seen) && r.last === 1, `${r.seen}`);
});

test("#16343 m1: a car that slows for good is counted at its new pace, and its real last lap reads 1", () => {
  for (const from of [12, 18, 24, 26]) {
    // Lap times never repeat to the last digit in a race, and the rule reads a repeated one as no new lap.
    const r = counts({ leaderLap: () => 90, carLap: (n) => (n >= from ? 112 + n / 100 : 90) });
    assert.equal(r.last, 1, `slow from lap ${from}: ${r.seen}`);
  }
});

test("#16343: a lap time read again on the next lap is not a second slow lap", () => {
  // A guest's pose crosses the line before the lap time arrives, and an invalid lap leaves the old time standing.
  const L = { lap: 20, prog: 19.5 * LAP_M, lastLap: 90 }, C = { lap: 18, prog: 17.9 * LAP_M, lastLap: 90 };
  const before = W.lapsRemaining(C, 30, L, LAP_M);
  L.lastLap = 112;
  assert.equal(W.lapsRemaining(C, 30, L, LAP_M), before);
  L.lap = 21;
  assert.equal(W.lapsRemaining(C, 30, L, LAP_M), before, "the same 112 s, one lap on");
});

// #16437 m1: a drier tread on a drying road is priced on the road to come, not on the road now.
function dryingStops({ laps, dur, from = "rain", tread = 2, lapS = 90, loss = 0.25 }) {
  const arc = { from, to: "dry", dur, t: 0, w0: from === "rain" ? 1 : 0.5, tauD: M.Arc.tauDFor(laps) };
  const c = car({ lap: 1, lastLap: lapS, tyre: { tread, code: "W" }, pitPlan: { stops: 0, seq: ["wet"], lapsAt: [], pitLossLaps: loss, loadK: 1, scripted: false } });
  const stops = [];
  for (; arc.t < laps * lapS; arc.t += lapS / 30) {
    const done = arc.t / lapS, wetness = M.Arc.wetAt(arc, arc.t), wantTread = M.Tyre.treadFor(null, wetness);
    c.lap = 1 + Math.floor(done); c.prog = done * 5000;
    const why = W.think(c, world({ laps, arc, wetness, wantTread, treadLapsLeft: laps - done, refLapS: () => lapS }));
    if (why !== "weather") continue;
    stops.push({ lap: +done.toFixed(2), to: wantTread });
    c.tyre = { tread: wantTread, code: "I" };
  }
  return stops;
}

test("#16437: on a drying road a car on wets chooses slicks once, never inters and then slicks", () => {
  for (const laps of [10, 22, 50]) for (const dur of [120, 200, 300]) {
    const stops = dryingStops({ laps, dur });
    assert.deepEqual(stops.map((s) => s.to), [0], `${laps} laps, dry in ${dur} s: ${JSON.stringify(stops)}`);
  }
});

test("#16437: inters that hold for many laps before the slicks still pay", () => {
  const stops = dryingStops({ laps: 60, dur: 4000 });
  assert.deepEqual(stops.map((s) => s.to), [1, 0], JSON.stringify(stops));
  assert.ok(stops[1].lap - stops[0].lap > 5, JSON.stringify(stops));
});

test("#16437: a damp road about to dry pays for slicks as soon as it wants them, and a stop too late to pay is not made", () => {
  const stops = dryingStops({ laps: 10, dur: 200, from: "wet", tread: 1 });
  assert.deepEqual(stops.map((s) => s.to), [0], JSON.stringify(stops));
  assert.deepEqual(dryingStops({ laps: 2, dur: 170, from: "wet", tread: 1, loss: 0.6 }), []);
});

// #16720 m3: a road that first wants slicks after this car's flag. The slicks it never fits must not make inters pay.
test("#16720: no late stop for inters is priced on slicks the car will not reach", () => {
  for (const [laps, dur, loss] of [[8, 1870, 0.15], [10, 2160, 0.15], [12, 2590, 0.15], [12, 3020, 0.25]]) {
    assert.deepEqual(dryingStops({ laps, dur, loss }), [], `${laps} laps, dry in ${dur} s, a stop costs ${loss} laps`);
  }
});

test("#16674: caution laps do not lower the learned racing wear rate", () => {
  const rate = 0.08, cautionWear = 0.40, racingLaps = 2, cautionLaps = 2;
  const learn = (spent, cautionLap) => {
    const c = car({
      lap: 8, _recutLap: -99,
      pitPlan: { stops: 1, seq: ["medium", "hard"], lapsAt: [12], pitLossLaps: 0.2, loadK: 1, scripted: false },
    });
    W.replan(c, world({
      laps: 20,
      tyres: { spent: () => spent, planLaps: () => 20, lapsOn: () => racingLaps + cautionLaps, lapsLeft: () => 8, cautionLaps: () => cautionLap },
    }));
    return c.pitPlan.loadK;
  };
  const racing = learn(rate * (racingLaps + cautionLaps), 0);
  const mixed = learn(rate * racingLaps + rate * cautionWear * cautionLaps, cautionLaps);
  assert.notEqual(racing, 1, "the racing set updates loadK");
  assert.ok(Math.abs(mixed - racing) < 1e-12, `caution laps changed loadK: ${mixed} vs racing ${racing}`);
});

// #16674 m2: a whole race of once-a-lap re-cuts, on sets that wear at `rate` x the plan's own figure. The tyre model's
// own lives and the two-compound rule, no game VM.
const R = load(["js/race/sporting-regs.js"]), CODE = { soft: "S", medium: "M", hard: "H" };
function driveRace(persona, { laps, severity, rate, roll, loss }) {
  const m = R.Tyre.create({ lapsTarget: laps, track: { def: { tyreSeverity: severity } } });
  m.setLevel("real");
  const life = (cls) => R.Tyre.AI_CLASS[cls].life, set = (cls) => ({ tread: 0, code: CODE[cls], life: life(cls) });
  const plan = R.A.stintPlan({ laps, lifeLaps: (cls) => m.planLaps(life(cls), laps), pitLossLaps: loss, roll, twoCompound: laps >= 8 });
  Object.assign(plan, { pitLossLaps: loss, pin: null, roll });
  const c = { lap: 1, pitStops: 0, pitArmed: false, pitState: "none", tyre: set(plan.seq[0]), tyreLog: [{ code: CODE[plan.seq[0]], lap0: 1 }], pitPlan: plan };
  let wear = 0, on = 0;
  const grid = plan.lapsAt.slice(), made = [], trail = [];
  const w = { persona, laps, wantTread: 0, track: { total: 5000 }, compoundRule: (n) => n >= 8,
    tyres: { planLaps: m.planLaps, spent: () => wear, lapsOn: () => on, cautionLaps: () => 0 } };
  for (let lap = 1; lap <= laps; lap++) {
    c.lap = lap;
    if (lap > 1) R.W.replan(c, w);
    trail.push(`${plan.seq}@${plan.lapsAt}`);
    wear += rate * (1 + R.A.STRAT.FUEL_WEAR * (1 - (lap - 0.5) / laps)) / m.planLaps(c.tyre.life, laps);
    on++;
    if (plan.lapsAt[c.pitStops] != null && plan.lapsAt[c.pitStops] <= lap && lap < laps) {
      made.push(lap); c.pitStops++;
      c.tyre = set(plan.seq[c.pitStops]); c.tyreLog.push({ code: c.tyre.code, lap0: lap });
      wear = 0; on = 0;
    }
  }
  return { grid, made, trail, end: wear };
}
const ROLLS = [0.1, 0.3, 0.5, 0.7, 0.9];

test("#16674: a rival on a set that lasts well does not put its first stop off to the last laps", () => {
  for (const [laps, severity] of [[53, 1], [52, 1.3]]) for (const rate of [0.5, 0.65, 0.8]) for (const roll of ROLLS) {
    const r = driveRace("ai", { laps, severity, rate, roll, loss: 0.25 }), at = `${laps} laps, wear x${rate}, roll ${roll}: grid ${r.grid}, made ${r.made}`;
    assert.ok(r.made.length >= 1 && r.made.length <= r.grid.length, `no stop is added: ${at}`);
    assert.ok(r.made[0] < laps * 0.75, at);
    assert.ok(r.end < 1, `${at}, wear at the flag ${r.end.toFixed(2)}`);
  }
});

test("#16674: a rival's set wearing as planned keeps the grid plan to the flag", () => {
  const races = [[53, 1, 1], [52, 1.3, 1], [25, 1, 1], [25, 1, 0.8]];
  for (const rate of [0.5, 0.8, 1]) races.push([5, 1, rate], [10, 1, rate]);
  for (const [laps, severity, rate] of races) for (const roll of ROLLS) {
    const r = driveRace("ai", { laps, severity, rate, roll, loss: 0.25 });
    assert.equal(r.made.join(), r.grid.join(), `${laps} laps, severity ${severity}, wear x${rate}, roll ${roll}`);
  }
});

test("#16674: the player's strategy panel re-cuts exactly as before", () => {
  // Recorded on ccfec430, before the rivals' price: every plan the panel showed, lap by lap, over 75 races.
  const all = [];
  for (const [laps, severity] of [[53, 1], [52, 1.3], [25, 1], [10, 1], [10, 2]]) for (const rate of [0.5, 0.8, 1.2])
    for (const roll of ROLLS) all.push(driveRace("player", { laps, severity, rate, roll, loss: 0.25 }).trail);
  assert.ok(all.some((t) => new Set(t).size > 1), "anti-vacuity: the panel's plan does move");
  assert.equal(createHash("sha256").update(JSON.stringify(all)).digest("hex").slice(0, 16), "54c6857ebb0fc7cc");
});

test("#16674: a rival's set going off early still brings the stop forward", () => {
  for (const roll of [0.5, 0.7, 0.9]) {
    const r = driveRace("ai", { laps: 12, severity: 1, rate: 1.25, roll, loss: 0.25 });
    assert.ok(r.made[0] < r.grid[0] && r.end < 1, `roll ${roll}: grid ${r.grid}, made ${r.made}, wear at the flag ${r.end.toFixed(2)}`);
  }
});

test("#16674: a rival's re-cut adds no stop its sets can do without", () => {
  for (const [laps, severity] of [[53, 1], [57, 1.55]]) for (const rate of [0.9, 1.1, 1.25]) for (const roll of [0.1, 0.3, 0.5]) for (const loss of [0.2, 0.25]) {
    const r = driveRace("ai", { laps, severity, rate, roll, loss });
    assert.ok(r.made.length <= r.grid.length && r.end < 1, `${laps} laps, wear x${rate}, roll ${roll}, loss ${loss}: grid ${r.grid}, made ${r.made}, wear at the flag ${r.end.toFixed(2)}`);
  }
});

// #16720 m1: a red flag's free change (RaceControl.freeSet, the real one) is a set on the log, not a counted stop.
function redFlagRace({ laps, red, seq, lapsAt, pin = null, scripted = false, human = true, fitted = seq[1] }) {
  const m = R.Tyre.create({ lapsTarget: laps, track: { def: { tyreSeverity: 1 } } });
  m.setLevel("real");
  const life = (cls) => R.Tyre.AI_CLASS[cls].life, set = (cls) => ({ tread: 0, code: CODE[cls], life: life(cls) });
  const plan = { stops: lapsAt.length, seq, lapsAt, stints: [], pitLossLaps: 0.25, loadK: 1, pin, roll: 0.5, scripted };
  if (scripted) plan.realFrom = lapsAt.map((n) => n + 1);   // what a Real Race recording carries (RealRacePace)
  const c = { lap: red, human, pitStops: 0, pitArmed: false, pitState: "none", tyre: set(seq[0]), tyreLog: [{ code: CODE[seq[0]], lap0: 0, lap1: null }], pitPlan: plan };
  let wear = 0, on = 0;
  const w = { persona: human ? "player" : "ai", laps, wantTread: 0, track: { total: 5000 }, compoundRule: (n) => n >= 8,
    tyres: { planLaps: m.planLaps, spent: () => wear, lapsOn: () => on, cautionLaps: () => 0 } };
  R.Race.freeSet(c, { lapsTarget: laps, tyres: { on: () => true, classRecord: set } }, {
    aiClassFor: () => fitted, owesCompound: () => false, recommendedTread: () => 0, setNext() {},
    serviceCar: (o) => { o.tyre = set(fitted); o.tyreLog.push({ code: CODE[fitted], lap0: red, lap1: null }); } });
  const after = [...plan.lapsAt], made = [], shown = [];
  for (let lap = red; lap <= laps; lap++) {
    c.lap = lap;
    if (lap > red) R.W.replan(c, w);
    shown.push([...plan.lapsAt]);
    wear += (1 + R.A.STRAT.FUEL_WEAR * (1 - (lap - 0.5) / laps)) / m.planLaps(c.tyre.life, laps);
    on++;
    if (plan.lapsAt[c.pitStops] != null && plan.lapsAt[c.pitStops] <= lap && lap < laps) {
      made.push(lap); c.pitStops++;
      c.tyre = set(plan.seq[c.pitStops]); c.tyreLog.push({ code: c.tyre.code, lap0: lap, lap1: null });
      wear = 0; on = 0;
    }
  }
  return { after, made, shown, end: wear };
}
const SHORT = { laps: 12, red: 5, seq: ["medium", "hard"], lapsAt: [6] }, LONG = { laps: 53, red: 10, seq: ["hard", "medium"], lapsAt: [30] };

test("#16720: after a free change that meets the rule, the player's pinned stop is not asked for again", () => {
  for (const how of [{ pin: 1 }, { scripted: true }]) {
    const r = redFlagRace({ ...SHORT, ...how });
    assert.deepEqual(r.made, [], `${JSON.stringify(how)}: ${JSON.stringify(r.shown)}`);
  }
});

test("#16720: after a free change early in a long race, the player is given the stops the new set needs", () => {
  for (const how of [{ pin: 1 }, { pin: 0 }, { scripted: true }]) {
    const r = redFlagRace({ ...LONG, ...how }), at = `${JSON.stringify(how)}: after the red ${r.after}, made ${r.made}, wear at the flag ${r.end.toFixed(2)}`;
    assert.deepEqual(r.after, [], `the free change was the planned stop: ${at}`);
    assert.ok(r.made.length >= 1 && r.end < 1, at);
  }
});

test("#16720: a recorded plan with a stop still to come is left alone after a free change, and so is a rival's", () => {
  const two = { ...LONG, scripted: true, seq: ["hard", "medium", "hard"], lapsAt: [25, 40] };
  const mine = redFlagRace(two);
  assert.deepEqual(mine.after, [40]);
  assert.deepEqual(mine.made, [40], JSON.stringify(mine.shown));
  const rival = redFlagRace({ ...LONG, scripted: true, human: false, lapsAt: [12] });   // its recorded stop, spent on the free set
  assert.deepEqual(rival.after, []);
  assert.deepEqual(rival.made, [], "a rival's recording is never re-cut");
  const later = redFlagRace({ ...two, human: false, fitted: "hard" });
  assert.deepEqual(later.made, [25, 40], "nor are the stops it still has");
});

test("#16720: a drill's scripted plan never moves, though its fresh set is no counted stop", () => {
  const c = car({ lap: 4, human: true, tyre: { tread: 0, code: "S", life: 0.5 }, tyreLog: [{ code: "M", lap0: 0, lap1: 1 }, { code: "S", lap0: 1, lap1: null }],
    pitPlan: { stops: 0, seq: ["soft"], lapsAt: [], pitLossLaps: 0.2, loadK: 1, scripted: true } });
  const said = [], w = world({ persona: "player", laps: 53, announce: (line) => said.push(line) });
  w.tyres.planLaps = (life) => life * 20;
  assert.equal(W.replan(c, w), false);
  assert.deepEqual([...c.pitPlan.lapsAt], []);
  assert.deepEqual(said, []);
  c.pitPlan.realFrom = [];
  assert.equal(W.replan(c, w), true, "anti-vacuity: the same car on a recording is given a stop");
});

test("#16720: a pin still holds when no free change was made", () => {
  const c = car({ lap: 5, tyre: { tread: 0, code: "M", life: 0.74 }, tyreLog: [{ code: "M", lap0: 0, lap1: null }],
    pitPlan: { stops: 2, seq: ["medium", "hard", "hard"], lapsAt: [8, 14], pitLossLaps: 0.2, loadK: 1, pin: 2, scripted: false } });
  const w = world({ persona: "player" });
  w.tyres.planLaps = () => 30;
  W.replan(c, w);
  assert.equal(c.pitPlan.stops, 2, JSON.stringify(c.pitPlan));
});
