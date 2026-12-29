/* PitLane.pickFor memo: the 10 Hz HUD tick (planInfo → nextCode → nextFor →
 * pickFor) builds no tyre records while nothing changed, and every memo input
 * still moves the answer exactly as an uncached call does. Node VM, no browser.
 *
 * The file ends with the #9280 characterization pin of the tyre own/pick half.
 *
 * Run: node --test tests/unit/pit-pick-memo.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

function session() {
  const ctx = vm.createContext({ Math, console, Float32Array });
  seedLog(ctx);
  ctx.window = ctx;
  for (const path of ["js/core/mat4.js", "js/physics/consts.js", "js/data/teams.js",
    "js/car/parts.js", "js/physics/tyre-model.js", "js/physics/ai-strategy.js",
    "js/physics/ai-start.js", "js/physics/ai-band.js", "js/physics/ai-drive.js", "js/physics/ai-pitwall.js", "js/race/sporting-regs.js", "js/race/pit-geom.js", "js/race/session-kind.js", "js/race/pit-strategy.js", "js/race/pit-lane.js"]) {
    vm.runInContext(readFileSync(new URL("../../" + path, import.meta.url), "utf8"), ctx,
      { filename: absSrc(path) });
  }
  const T = vm.runInContext("TyreModel", ctx);
  const counts = { optionRecord: 0 };
  const state = { wetness: 0, lifeK: 1 };
  const G = {
    track: { total: 5386, n: 1346, def: {} }, vTop: () => 60, lapsTarget: 25,
    raceWeather: "dry", cars: [], ranked: [],
    trackWetness: () => state.wetness,
    tyres: {
      on: () => true, spent: (c) => c.tyreWear || 0,
      planLaps: (life, laps) => life * laps * state.lifeK, classRecord: T.classRecord,
      optionRecord: (o) => { counts.optionRecord++; return T.optionRecord(o); },
    },
  };
  const PitLane = vm.runInContext("PitLane", ctx);
  const rows = vm.runInContext("Parts", ctx).CATALOG.find((c) => c.id === "tyres").options.length;
  const player = {
    local: true, human: true, code: "YOU", speed: 40, s: 1000, x: 0, prog: 1000, lap: 3,
    tyre: T.classRecord("medium"), tyreWear: 0, pitState: "none", pitStops: 0, pitFitted: false,
    pitPlan: { stops: 1, seq: ["medium", "hard"], lapsAt: [12], pitLossLaps: 0.2 },
    tyreLog: [{ code: "M", lap0: 0, lap1: null }],
  };
  G.player = player; G.cars = [player];
  return { pits: PitLane.create(G), fresh: () => PitLane.create(G), G, state, counts, player, rows };
}

test("a warm AUTO pick checks tyre life only for the recommended tread", () => {
  const { pits, G, player, state } = session();
  const planLaps = G.tyres.planLaps;
  let calls = 0;
  G.tyres.planLaps = (...args) => { calls++; return planLaps(...args); };
  for (const wetness of [0.8, 0.3, 0]) {
    state.wetness = wetness;
    G.raceWeather = wetness ? "rain" : "dry";
    const pick = pits.pickFor(player);
    const want = pits.recommendedTread(player);
    assert.equal(pick.tread || 0, want);
    const eligible = pits.ownedTyres().filter(o => (o.wetTread || 0) === want);
    calls = 0;
    assert.equal(pits.pickFor(player), pick);
    assert.ok(calls <= eligible.length, `tread ${want}: ${calls} life checks for ${eligible.length} eligible sets`);
  }
});

test("AUTO notices a reach change at the final bit and beyond the mask", () => {
  for (const count of [32, 33, 53, 54]) {
    const { pits, G, player, state } = session();
    player.lap = 24; // two laps left
    player.pitPlan = null;
    player.tyreLog.push({ code: "H" });
    const rows = pits.ownedTyres();
    const sets = Array.from({ length: count }, (_, i) => ({ id: i, life: i === count - 1 ? 0.08 : 0.2 }));
    rows.splice(0, rows.length, ...sets);
    G.tyres.optionRecord = o => o;
    assert.equal(pits.pickFor(player).id, count - 1, "the shortest set just reaches");
    const planLaps = G.tyres.planLaps;
    let calls = 0;
    G.tyres.planLaps = (...args) => { calls++; return planLaps(...args); };
    assert.equal(pits.pickFor(player).id, count - 1);
    if (count <= 53) assert.equal(calls, count, "one reach check per matching set on a warm pick");
    state.lifeK = 0.9;
    assert.equal(pits.pickFor(player).id, 0, "only the last set falls short");
  }
});

test("100 unchanged HUD ticks build each tyre record at most once", () => {
  const s = session();
  assert.equal(s.pits.twoCompoundApplies(), true, "the fixture exercises the two-compound branch");
  let first = null;
  for (let i = 0; i < 100; i++) {
    const info = s.pits.planInfo(s.player);
    const next = s.pits.nextFor(s.player);
    if (!first) first = next;
    assert.equal(next, first, "the same record object while nothing changed");
    assert.equal(info.code, first.code);
  }
  assert.ok(s.counts.optionRecord <= s.rows, "optionRecord ran " + s.counts.optionRecord + " times for " + s.rows + " rows");
  assert.equal(first.code, "H", "the plan's letter, not the M already run");
});

test("every memo input moves the pick exactly as a fresh, uncached instance does", () => {
  const s = session(), p = s.player, ids = new Set();
  const same = (why) => {
    const memo = s.pits.pickFor(p), cold = s.fresh().pickFor(p);
    assert.deepEqual(memo, cold, why);
    ids.add(memo && memo.id);
  };
  same("baseline");
  p.pitStops = 1; same("pitStops: the plan slot moves past the last class");
  p.pitState = "box"; p.pitFitted = false; same("in the box before the fit: this stint's slot");
  p.pitState = "none"; p.pitStops = 0;
  p.lap = 24; same("laps to the flag");
  p.lap = 3; s.state.lifeK = 0.01; same("planLaps (wear level / circuit severity)");
  s.state.lifeK = 1;
  p.tyreLog.push({ code: "H", lap0: 3, lap1: null }); same("a new stint satisfies the two-compound rule");
  p.tyreLog = [{ code: "S", lap0: 0, lap1: null }]; same("a replaced stint log");
  s.G.lapsTarget = 5; same("a short race lifts the two-compound rule");
  s.G.lapsTarget = 25;
  p.pitPlan = { stops: 2, seq: ["medium", "soft", "soft"], lapsAt: [8, 16], pitLossLaps: 0.2 }; same("a replanned sequence");
  s.G.raceWeather = "rain"; s.state.wetness = 0.8; same("weather: the wet tread");
  s.state.wetness = 0.3; same("drying track");
  s.G.raceWeather = "dry"; s.state.wetness = 0; same("dry again");
  assert.ok(ids.size >= 3, "the steps exercised several distinct picks: " + [...ids].join(","));
});

test("choices() copies the memoised rows: its AUTO push never reaches the cache", () => {
  const s = session();
  s.G.raceWeather = "rain"; s.state.wetness = 0.9;   // AUTO appends its pick when it is not an owned row
  const a = s.pits.choices(s.player), b = s.pits.choices(s.player);
  assert.equal(a.length, b.length, "a second call is not one row longer");
  assert.deepEqual(a.map((r) => r.id), b.map((r) => r.id));
});

// ── #9280 characterization pin ──────────────────────────────────────────────────────────────────────────────────
// The tyre own/pick half (ownedTyres, pickFor, the AI class a stop fits) and the PitLane instance's member list,
// recorded on the code before that half moved from js/race/pit-lane.js into js/race/pit-strategy.js. Every row
// passed unchanged before and after the move.
function pinSession(owned) {
  const ctx = vm.createContext({ Math, console, Float32Array });
  seedLog(ctx);
  ctx.window = ctx;
  for (const path of ["js/core/mat4.js", "js/physics/consts.js", "js/data/teams.js",
    "js/car/parts.js", "js/physics/tyre-model.js", "js/physics/ai-strategy.js",
    "js/physics/ai-start.js", "js/physics/ai-band.js", "js/physics/ai-drive.js", "js/physics/ai-pitwall.js", "js/race/sporting-regs.js",
    "js/race/pit-geom.js", "js/race/session-kind.js", "js/race/pit-strategy.js", "js/race/pit-lane.js"]) {
    vm.runInContext(readFileSync(new URL("../../" + path, import.meta.url), "utf8"), ctx, { filename: absSrc(path) });
  }
  if (owned) ctx.Career = { owned: (id) => (id === "mine" ? new Set(owned) : null) };
  const T = vm.runInContext("TyreModel", ctx);
  const state = { wetness: 0 };
  const G = {
    track: { total: 5386, n: 1346, def: {} }, vTop: () => 60, lapsTarget: 25,
    raceWeather: "dry", cars: [], ranked: [],
    trackWetness: () => state.wetness,
    tyres: {
      on: () => true, spent: (c) => c.tyreWear || 0,
      planLaps: (life, laps) => life * laps, classRecord: T.classRecord, optionRecord: T.optionRecord,
      fit: (c, r) => { c.tyre = r; },
    },
  };
  const player = {
    local: true, human: true, code: "YOU", speed: 40, s: 1000, x: 0, prog: 1000, lap: 3,
    tyre: T.classRecord("medium"), tyreWear: 0, pitState: "none", pitStops: 0, pitFitted: false,
    pitPlan: { stops: 1, seq: ["medium", "hard"], lapsAt: [12], pitLossLaps: 0.2 },
    tyreLog: [{ code: "M", lap0: 0, lap1: null }],
  };
  G.player = player; G.cars = [player];
  if (owned) player.team = { id: "mine" };
  const PitLane = vm.runInContext("PitLane", ctx);
  return { pits: PitLane.create(G), G, T, state, player };
}

const id = (r) => (r ? r.id : null);
/** Run-length "a,a,b" → "a*2,b": the pinned tables stay readable. */
function rle(a) {
  const o = [];
  for (let i = 0, j; i < a.length; i = j) { for (j = i; j < a.length && a[j] === a[i];) j++; o.push(j - i > 1 ? a[i] + "*" + (j - i) : String(a[i])); }
  return o.join(",");
}

test("the PitLane instance exposes the expected members", () => {
  assert.deepEqual([...Object.keys(pinSession().pits)], PIN_KEYS);
});

test("pickFor over a table of cars, logs, plans, laps and weather", () => {
  const out = [];
  for (const weather of [["dry", 0], ["rain", 0.8], ["rain", 0.3]]) {
    for (const seq of [["medium", "hard"], ["medium", "soft", "soft"], null]) {
      for (const log of [["M"], ["S"], ["M", "H"], []]) {
        for (const lap of [3, 15, 24]) {
          for (const lapsTarget of [25, 5]) {
            const s = pinSession(), p = s.player;
            s.G.raceWeather = weather[0]; s.state.wetness = weather[1]; s.G.lapsTarget = lapsTarget;
            p.lap = lap; p.pitPlan = seq ? { stops: seq.length - 1, seq, lapsAt: [12, 18].slice(0, seq.length - 1), pitLossLaps: 0.2 } : null;
            p.tyreLog = log.map((code) => ({ code, lap0: 0, lap1: null }));
            out.push(id(s.pits.pickFor(p)));
          }
        }
      }
    }
  }
  assert.equal(rle(out), PIN_PICKS);
});

test("ownedTyres and pickFor honour a career's owned rows", () => {
  const all = [...pinSession().pits.ownedTyres().map(id)];
  assert.ok(all.length >= 4, "the quick-race answer is every catalog row");
  const two = ["soft", "endurance_tyre"];
  assert.ok(two.every((x) => all.includes(x)), "both owned rows are catalog rows");
  const s = pinSession(two);
  assert.deepEqual([...s.pits.ownedTyres().map(id)].sort(), [...two].sort());
  assert.equal(id(s.pits.pickFor(s.player)), PIN_OWNED_PICK);
  s.G.raceWeather = "rain"; s.state.wetness = 0.8;
  assert.equal(id(s.pits.pickFor(s.player)), PIN_OWNED_WET, "a garage with no wet set still gets one from the class ladder");
  assert.deepEqual([...s.pits.choices(s.player).map(id)], PIN_OWNED_CHOICES);
});

test("an armed AI whose tread no longer matches is re-chosen from its class ladder", () => {
  const out = [];
  for (const [weather, wet] of [["rain", 0.8], ["rain", 0.3], ["dry", 0]]) {
    for (const fitted of ["medium", "inter", "wet"]) {
      for (const armed of ["medium", "inter", "wet"]) {
        for (const seq of [["medium", "hard"], null]) {
          const s = pinSession(), T = s.T;
          const ai = { local: false, human: false, code: "AI", lap: 6, s: 100, pitStops: 0, pitState: "none",
            tyre: T.classRecord(fitted), pitNext: T.classRecord(armed),
            pitPlan: seq ? { stops: 1, seq, lapsAt: [12], pitLossLaps: 0.2 } : null };
          s.G.cars.push(ai); s.G.raceWeather = weather; s.state.wetness = wet;
          out.push(id(s.pits.nextFor(ai)));
        }
      }
    }
  }
  assert.equal(rle(out), PIN_AI);
});

const PIN_KEYS = [
  "zoneOf", "releaseTrack", "limit", "approachV", "entryV", "exitV", "stopAnim", "inLane", "onClosedLane", "held", "outsideQueue",
  "arm", "update", "reset", "clearArm", "info", "serviceCar", "planFor", "think", "stepBegin", "stepEnd", "pickFor",
  "recommendedTread", "ownedTyres", "choices", "selectNext", "estimate", "commitFrac", "toEntry", "cue",
  "worthStopping", "cheapStop", "canWork", "addWork", "workS", "cueM", "boxCueM", "moveM", "boxTol", "squareByM", "squareLat",
  "servedS", "lastCue", "planInfo", "nextCode", "nextFor", "windowOf", "replan", "lossS", "pinnedStops",
  "setPinnedStops", "twoCompoundApplies", "compoundDue", "laneEdge", "laneCentre", "laneDrive", "laneUniform",
  "boxUniform", "laneX", "inLaneLat", "inBoxLat", "boxSquare", "boxThroughFor",
];
// #10400: compound_c3's life fell 0.92 -> 0.80 (it outlasted slick_track while
// gripping harder), so its four long-life picks went to endurance_tyre (1.00).
const PIN_PICKS =
  "endurance_tyre*24,soft*2,sprint_soft,hypersoft*3,endurance_tyre,soft,compound_c4,hypersoft,compound_c4," +
  "hypersoft,soft*2,sprint_soft,hypersoft*3,soft*2,sprint_soft,hypersoft*3,endurance_tyre,soft," +
  "sprint_soft,hypersoft*3,endurance_tyre,soft,compound_c4,hypersoft,compound_c4,hypersoft,endurance_tyre," +
  "soft,sprint_soft,hypersoft*3,endurance_tyre,soft,sprint_soft,hypersoft*3,wet_full*72,intermediate*72";
const PIN_OWNED_PICK = "endurance_tyre";
const PIN_OWNED_WET = "wet";
const PIN_OWNED_CHOICES = ["soft", "endurance_tyre", "wet"];
const PIN_AI = "wet*18,inter*18,medium*2,hard*4,medium*2,hard*4,medium*2,hard*4";
