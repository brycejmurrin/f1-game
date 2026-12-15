/* session-records-medal-keep.test.mjs — #5588 option B (Bryce, 2026-11-18: "B: never lose a medal by
 * going faster."). #5587 made the wet reference pole quicker (Monza wet 133.74 → 130.69 s), so a faster
 * lap can rate lower than the medal it replaces. When a faster lap replaces the ghost, the stored medal
 * is the better of the held one and the new one; a past wet daily's share text follows the new target.
 * Real Quali.medalFor and MEDAL_RANK (js/race/quali-model.js), real SessionRecords and DailyChallenge.
 * Run: node --test tests/unit/session-records-medal-keep.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { seedLog } from "../helpers/seed-log.mjs";
import { seedHash32 } from "../helpers/seed-hash32.mjs";
import { ensureM4 } from "../helpers/mat4-vm.mjs";
import { loadJs } from "../../tools/lib/game-vm.cjs";
import { ensureGameModes } from "../helpers/game-modes-vm.mjs";

const read = (f) => fs.readFileSync(new URL("../../" + f, import.meta.url), "utf8");
const run = (ctx, f) => loadJs(ctx, f);
const OLD_WET = 133.74, NEW_WET = 130.69, DRY = 80;   // Monza wet pole before / after #5587; a dry pole

function load(weather) {
  let ghost = null;                                    // { time, meta } — the stored best lap
  const announced = [];
  const Ghost = {
    contextKey: (c) => JSON.stringify(c), setTrack() {}, envelope: () => null, startLap() {}, record() {},
    bestTime: () => (ghost ? ghost.time : Infinity), medal: () => (ghost ? ghost.meta.medal : null),
    // js/car/ghost.js finishLap: only a FASTER lap replaces the stored one.
    finishLap: (t, meta) => { if (ghost && t >= ghost.time) return false; ghost = { time: t, meta }; return true; },
  };
  const G = { player: { team: { id: "mclaren" }, tierV: 1, code: "NOR", name: "Norris" },
    track: { def: { id: "monza" }, n: 1, total: 1 }, session: "tt", raceWeather: weather, difficulty: "normal",
    raceTimeOfDay: "day", store: { rev: 1 }, PACE: 0.84, ttRecord: Infinity, fmtTime: (t) => t.toFixed(3),
    recordControls: () => "keys", announce: (m) => announced.push(m),
    daily: { current: () => null, isActive: () => false, record() {} } };
  const ctx = vm.createContext({ G, Ghost, Teams: { LIST: [{ id: "mclaren" }] }, Input: { setSteerSpeedRef() {} },
    PhysicsConsts: { REVISION: 1 }, GameStore: { ttBoard: () => [], ttBoardAdd() {} } });
  seedLog(ctx);
  run(ctx, "js/race/quali-model.js");
  vm.runInContext("globalThis.Quali = Quali;", ctx);
  vm.runInContext(read("js/race/session-phys.js") + ";globalThis.SessionPhys = SessionPhys;", ctx, { filename: absSrc("js/race/session-phys.js") });
  ensureM4(ctx); run(ctx, "js/race/session-records.js");
  const rec = vm.runInContext("SessionRecords.create(G)", ctx);
  rec.begin();
  return { rec, announced, held: () => Ghost.medal(), seed: (time, medal) => { ghost = { time, meta: { medal } }; }, Quali: ctx.Quali };
}

test("#5588: the targets themselves — the old wet target rated these laps higher than the new one does", () => {
  const { Quali } = load("wet");
  assert.equal(Quali.medalFor(133.5, OLD_WET), "gold");
  assert.equal(Quali.medalFor(132.0, NEW_WET), "silver");
  assert.equal(Quali.medalFor(142.0, OLD_WET), "bronze");
  assert.equal(Quali.medalFor(130.5, NEW_WET), "gold");
});

test("#5588 B: a held wet GOLD (old target) + a faster lap the new target rates SILVER keeps GOLD", () => {
  const h = load("wet");
  h.seed(133.5, "gold");
  assert.equal(h.rec.finish(132.0, [], NEW_WET), true);
  assert.equal(h.held(), "gold");
  assert.deepEqual(h.announced, ["NEW RECORD 132.000"], "no medal card: the held medal did not change");
});

test("#5588 B: a held wet BRONZE + a faster lap rated GOLD stores GOLD and announces it", () => {
  const h = load("wet");
  h.seed(142.0, "bronze");
  assert.equal(h.rec.finish(130.5, [], NEW_WET), true);
  assert.equal(h.held(), "gold");
  assert.deepEqual(h.announced, ["GOLD MEDAL — NEW RECORD 130.500"]);
});

test("#5588 B: dry is unchanged — a faster lap gets the medal its time earns, a slower one replaces nothing", () => {
  const h = load("dry");
  h.seed(82.0, "silver");                              // 82.0 <= 80 * 1.03 = 82.4
  assert.equal(h.rec.finish(81.0, [], DRY), true);
  assert.equal(h.held(), "silver");
  assert.equal(h.rec.finish(79.9, [], DRY), true);
  assert.equal(h.held(), "gold");
  assert.equal(h.rec.finish(83.0, [], DRY), true);     // slower: the ghost keeps 79.9 and its gold
  assert.equal(h.held(), "gold");
  assert.deepEqual(h.announced, ["NEW RECORD 81.000", "GOLD MEDAL — NEW RECORD 79.900"]);
});

test("#5588 B: a past wet daily's share text follows the NEW target — its stored 132.000 reads SILVER", () => {
  const ctx = vm.createContext({ Math, JSON, Object, Array, String, Number, Date, isNaN, isFinite, console,
    Tracks: { LIST: [{ id: "monza", name: "MONZA" }], SEASON: [{ id: "monza", name: "MONZA" }] } });
  seedLog(ctx); seedHash32(ctx);
  run(ctx, "js/race/quali-model.js");
  vm.runInContext("globalThis.Quali = Quali;", ctx);
  ensureM4(ctx);
  ensureGameModes(ctx);
  run(ctx, "js/race/daily-challenge.js");
  const stored = new Map();
  const G = { store: { get: (k, d) => (stored.has(k) ? JSON.parse(stored.get(k)) : d), set: (k, v) => stored.set(k, JSON.stringify(v)) },
    fmtTime: (t) => t.toFixed(3), trackIdx: -1, raceWeather: "wet", raceTimeOfDay: "default",
    raceLaps: 3, seed: 1, flow: "gp", timeTrial: false, startRace() {}, referencePole: (k) => (k === "medal" ? NEW_WET : NaN) };
  const d = vm.runInContext("DailyChallenge", ctx).create(G, { ttDistance: 4 });
  d.open("2026-09-03");
  d.record(132.0);                                     // GOLD against the old 133.74 target
  assert.equal(d.shareResult().medal, "silver");
  assert.equal(d.shareText(), "APEX 26 DAILY 2026-09-03 · MONZA · 132.000 · SILVER · STREAK 1");
});

function loadPaceClass() {
  const boards = new Map();
  let ghost = null, daily = null;
  const dailyLaps = [];
  const Ghost = {
    contextKey: (c) => JSON.stringify(c), setTrack() {}, envelope: () => null, compatible: () => true,
    track: () => "monza", startLap() {}, record() {},
    bestTime: () => (ghost ? ghost.time : Infinity), medal: () => (ghost?.meta?.medal ?? null),
    finishLap: (t, meta) => { if (ghost && t >= ghost.time) return false; ghost = { time: t, meta }; return true; },
  };
  const G = {
    player: { team: { id: "mclaren" }, tierV: 1, code: "NOR", name: "Norris", mods: 0, aeroLoad: 1, ersDeploy: 0, ersRegen: 0, tread: 1, brakeBias: 0.5, rollBalance: 0.5, best: Infinity },
    track: { def: { id: "monza", revision: 1 }, n: 1, total: 5800 }, session: "tt", raceWeather: "dry", difficulty: "normal",
    raceTimeOfDay: "day", store: { rev: 1 }, PACE: 0.84, DRIFT: 0, FRONT_GRIP: 0.94, PLAYER_GRIP: 1.15, ROAD_FOLLOW: 0,
    STEER_EXPO: 2.4, STEER_MAX_SLIP: 0.29, STEER_SPEED_REF: 41.7, WHEELBASE: 3.6, YAW_DAMP: 1, YAW_INERTIA: 0.58, raceLineAssist: 0,
    ttRecord: Infinity, ttNewRecord: false, fmtTime: (t) => t.toFixed(3), recordControls: null, announce() {},
    daily: { current: () => daily, isActive: () => !!daily, record: (time, context) => dailyLaps.push({ day: daily.day, class: daily.class, time, context }) },
  };
  const ctx = vm.createContext({ G, Ghost, Teams: { LIST: [{ id: "ferrari" }, { id: "mclaren" }] }, Input: { setSteerSpeedRef() {} },
    PhysicsConsts: { REVISION: 1 },
    GameStore: {
      ttBoard: (id, context) => boards.get(id + "\0" + context) || [],
      ttBoardAdd: (id, row) => {
        const k = id + "\0" + row.context;
        boards.set(k, (boards.get(k) || []).concat(row));
      },
    } });
  seedLog(ctx);
  run(ctx, "js/race/quali-model.js");
  vm.runInContext("globalThis.Quali = Quali;", ctx);
  vm.runInContext(read("js/race/session-phys.js") + ";globalThis.SessionPhys = SessionPhys;", ctx, { filename: absSrc("js/race/session-phys.js") });
  G.recordControls = () => ctx.SessionPhys.controls({ autoThrottle: false, gearsManual: false, steerMode: "keys", aero: "auto" });
  ensureM4(ctx); run(ctx, "js/race/session-records.js");
  const rec = vm.runInContext("SessionRecords.create(G)", ctx);
  rec.begin();
  const laps = [];
  const pole = 90;
  return { ctx, G, rec, laps, pole, dailyLaps, setDaily: (mode) => { daily = { day: "2026-12-04", class: mode }; },
    ghostTime: () => (ghost ? ghost.time : Infinity), dropGhost: () => { ghost = null; } };
}

test("#8219: faster lap in class A then slower accepted lap in class B keeps per-class bests", () => {
  const h = loadPaceClass();
  assert.equal(h.rec.finish(70.133, h.laps, h.pole), true);
  assert.equal(h.rec.acceptedBest(), 70.133);
  assert.equal(h.rec.acceptedNewRecord(), true);
  h.G.PACE = 0.63;
  assert.equal(h.rec.accept(), false);
  h.G.ttRecord = 80;
  assert.equal(h.rec.finish(85.135, h.laps, h.pole), true);
  assert.equal(h.rec.acceptedBest(), 85.135);
  assert.equal(h.rec.acceptedNewRecord(), false);
  assert.equal(h.G.ttNewRecord, false);
});

test("#8219: A→B→A restores class A accepted best without a completed B lap", () => {
  const h = loadPaceClass();
  h.rec.finish(70.133, h.laps, h.pole);
  const keyA = h.rec.key();
  h.G.PACE = 0.63;
  h.rec.accept();
  h.G.PACE = 0.84;
  h.rec.accept();
  assert.equal(h.rec.key(), keyA);
  assert.equal(h.rec.acceptedBest(), 70.133);
  assert.equal(h.rec.acceptedNewRecord(), true);
});

test("Daily Standard forces McLaren and only scores its actual car while Open accepts a personal car", () => {
  const h = loadPaceClass();
  h.G.teamIdx = 0;
  h.setDaily("standard");
  h.rec.prepareDaily();
  assert.equal(h.G.teamIdx, 1);
  h.G.player.team = { id: "ferrari" };
  h.rec.begin(true);
  assert.equal(h.rec.finish(80, h.laps, h.pole), false, "a stable Ferrari class still cannot score Standard");
  assert.equal(h.rec.board("monza").length, 0);
  assert.equal(h.dailyLaps.length, 0);
  assert.equal(h.ghostTime(), Infinity);

  h.G.player.team = { id: "mclaren" };
  h.rec.begin(true);
  assert.equal(h.rec.finish(81, h.laps, h.pole), true);
  assert.equal(h.rec.board("monza")[0].teamId, "mclaren");
  assert.deepEqual(h.dailyLaps[0], { day: "2026-12-04", class: "standard", time: 81, context: h.rec.key() });

  h.setDaily("open");
  h.rec.restoreDaily();
  assert.equal(h.G.teamIdx, 0);
  h.G.player.team = { id: "ferrari" };
  h.rec.begin(true);
  assert.equal(h.rec.finish(82, h.laps, h.pole), true);
  assert.equal(h.rec.board("monza")[0].teamId, "ferrari");
  assert.notEqual(h.dailyLaps[1].context, h.dailyLaps[0].context);
  assert.deepEqual(h.dailyLaps[1], { day: "2026-12-04", class: "open", time: 82, context: h.rec.key() });
});

test("a full timed restart clears the recap while lap rearm keeps it and the board persists", () => {
  const h = loadPaceClass();
  assert.equal(h.rec.finish(76, h.laps, h.pole), true);
  assert.equal(h.rec.acceptedPriorBest(), Infinity, "the first comparable lap had no prior board PB");
  h.rec.begin();
  assert.equal(h.rec.acceptedBest(), 76, "Retry Lap leaves the accepted recap intact");
  assert.equal(h.rec.acceptedNewRecord(), true);

  h.rec.begin(true);
  assert.equal(h.rec.acceptedBest(), Infinity);
  assert.equal(h.ghostTime(), 76);
  assert.equal(h.G.ttRecord, 76);
  h.dropGhost();
  assert.equal(h.rec.finish(81, [], h.pole), true);
  assert.equal(h.rec.acceptedBest(), 81);
  assert.equal(h.rec.acceptedNewRecord(), false);
  assert.equal(h.rec.acceptedPriorBest(), 76, "a board-only PB is still a valid comparison");

  h.rec.begin(true);
  h.G.practice = true;
  h.rec.invalidate();
  assert.equal(h.rec.finish(74, [], h.pole), false);
  assert.equal(h.rec.acceptedBest(), Infinity);
  assert.equal(h.rec.acceptedNewRecord(), false);
  assert.equal(h.rec.acceptedPriorBest(), Infinity);
  assert.equal(h.G.ttRecord, 76);
});

// #11027 G422: a lap slower than the ghost can still earn a better medal (here the reference pole moved). The
// platinum is recorded for the class, so the banner announces it once; the faster ghost keeps its own medal.
test("#11027 G422: a slower lap that earns platinum over a held gold fires the banner once", () => {
  const h = loadPaceClass(), said = [], stored = new Map();
  h.G.announce = (m) => said.push(m);
  h.G.store.get = (k, d) => (stored.has(k) ? stored.get(k) : d);
  h.G.store.set = (k, v) => stored.set(k, v);
  assert.equal(h.rec.finish(89.5, h.laps, 90), true);          // 89.5 > 90 × 0.99: gold
  assert.deepEqual(said, ["GOLD MEDAL — NEW RECORD 89.500"]);
  h.G.ttRecord = 89.5;
  assert.equal(h.rec.finish(90.0, h.laps, 91), true);          // slower, but 90.0 <= 91 × 0.99: platinum
  assert.equal(h.ghostTime(), 89.5, "the faster ghost is kept");
  assert.equal(said.at(-1), "PLATINUM MEDAL", "the medal-tier upgrade is announced without a PB");
  assert.equal(h.rec.classMedal(), "platinum");
  assert.equal(h.rec.finish(90.05, h.laps, 91), true);
  assert.equal(said.length, 2, "the same tier on the next slower lap is not announced again");
});

test("overlapping Challenge finishes serialize the full read and write and retain their plan", async () => {
  let tail = Promise.resolve(), row = { best: 90, laps: 1 }, nested = false;
  const names = [], plans = [];
  const locks = { request(name, work) {
    names.push(name);
    tail = tail.then(work);
    return tail;
  } };
  const [a, b] = [loadPaceClass(), loadPaceClass()];
  for (const tab of [a, b]) {
    tab.ctx.navigator = { locks };
    tab.setDaily("open");
    tab.rec.begin();
    tab.G.daily.record = (time, context, plan) => {
      plans.push(plan);
      const previous = row;
      if (!nested) {
        nested = true;
        b.rec.finish(80, b.laps, b.pole);
      }
      row = { best: Math.min(time, previous.best), laps: previous.laps + 1 };
    };
  }
  const plan = a.G.daily.current();
  a.rec.finish(86, a.laps, a.pole);
  a.setDaily("standard");
  await tail;
  await tail;
  assert.deepEqual(row, { best: 80, laps: 3 });
  assert.equal(plans[0], plan);
  assert.equal(names.length, 2);
  assert.equal(names[0], names[1]);
});

test("a refused Challenge lock falls back once without losing the lap", async () => {
  const h = loadPaceClass();
  h.ctx.navigator = { locks: { request: () => Promise.reject(new Error("unavailable")) } };
  h.setDaily("open");
  h.rec.begin();
  h.rec.finish(86, h.laps, h.pole);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.dailyLaps.length, 1);
});
