// #7518 (hunt #7515 rows 2, 3, 6, 7, 11-16): game.js flags with an owner, a joined menu build that may fail, and
// per-step / per-frame scratch that must change no result. Each behavioural test below fails on the base it fixes.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { symbolSource, GAME_PATH } from "../helpers/game-source.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const turn = () => new Promise((r) => setImmediate(r));
const GAME = { filename: GAME_PATH };
const settle = async (n = 20) => { for (let i = 0; i < n; i++) await turn(); };

// M1 — row 2: a rejected joined menu build (prep.step) falls through to loadTrackStepped's rebuild instead of
// introBuild's catch (quitToMenu + "PREPARATION FAILED").
test("introBuild: a rejected joined menu build still reaches the stepped rebuild, no quitToMenu", async () => {
  const calls = { quit: 0, load: 0, announce: [] };
  let fail;
  const step = new Promise((_ok, no) => { fail = no; });   // the menu's stepped build, rejected once introBuild awaits it
  // Reject only once introBuild has attached its `.catch` (#8043: a fixed number of setImmediate turns can beat the
  // real setTimeout(0) hop before it, and the rejection then escapes unhandled on a busy runner).
  let joined; const awaited = new Promise((r) => { joined = r; });
  const stepCatch = step.catch.bind(step);
  step.catch = (f) => { joined(); return stepCatch(f); };
  const ctx = vm.createContext({
    Promise, performance, setTimeout, requestAnimationFrame: (f) => setImmediate(f),
    trackIdx: 3, _introRun: 0, state: "menu", flybyBuildTimer: 0, _menuFly: null,
    menuKey: (i) => "k" + i, buildKey: (i) => "b" + i, entrySettings: () => "s",
    _menuGate: { prep: { building: true, want: 3, bkey: "b3", step }, generation: 0, ready: "", track: null, warm: 0 },
    loadingInfo: () => ({}), introCover() {}, ensureScenery: async () => {}, awaitIntroWarm: async () => true,
    RaceEntryProfile: { afterPaint: async () => {}, spanAsync: (_n, f) => f(), mark() {}, noteFallback() {} },
    loadTrackStepped: async () => { calls.load++; return false; },
    quitToMenu: () => { calls.quit++; }, announce: (t) => calls.announce.push(t),
    Log: { warn() {}, info() {} }, afterGarageOut() {}, clearTimeout() {},
  });
  vm.runInContext(symbolSource("function introBuild(go) {") + "\nthis.run = introBuild;", ctx, GAME);
  assert.equal(ctx.run(() => {}), true);
  const reached = await Promise.race([awaited.then(() => true), new Promise((r) => setTimeout(() => r(false), 2000))]);
  assert.ok(reached, "introBuild awaits the joined menu build");
  fail(new Error("menu build failed"));
  for (let i = 0; i < 100 && !calls.load; i++) await new Promise((r) => setTimeout(r, 1));   // the stepped rebuild after it
  await settle();
  assert.equal(calls.quit, 0, "the failed menu build did not quit to the menu");
  assert.deepEqual(calls.announce, []);
  assert.equal(calls.load, 1, "the stepped build was attempted");
});

// M2a — row 3: two overlapping race-entry car warms (SessionEntry lets a newer key run at once). The superseded
// body's finally must not clear `busy` while the newer warm still runs.
test("carWarmed: a superseded warm's finally leaves the newer warm's busy flag set", async () => {
  const src = symbolSource("async function carWarmed(run) {");
  const ctx = vm.createContext({ _carWarm: { busy: false, gen: 0 } });
  vm.runInContext(src + "\nthis.run = carWarmed;", ctx, GAME);
  let endA, endB;
  const a = ctx.run(() => new Promise((r) => { endA = r; }));
  const b = ctx.run(() => new Promise((r) => { endB = r; }));
  assert.equal(ctx._carWarm.busy, true);
  endA(); await a;
  assert.equal(ctx._carWarm.busy, true, "the stale body did not clear the flag under the running warm");
  endB("v"); assert.equal(await b, "v", "the warm's result passes through");
  assert.equal(ctx._carWarm.busy, false, "the newest warm clears it");
  await assert.rejects(ctx.run(() => Promise.reject(new Error("x"))));
  assert.equal(ctx._carWarm.busy, false, "a throwing warm still clears its own flag");
});

// M2b — row 6: menuPrep().done must not outlive the world menuFinish ran for.
test("dropTrackWorld and loadTrack clear _menuGate.done beside ready", () => {
  const gate = { track: {}, ready: "k1", warm: 2, done: "k1" };
  const photoRaceLens = { visit: 1 };
  const ctx = vm.createContext({ _menuGate: gate, _menuFly: {}, shadowPass: { reset() {} }, freeTrackMeshes() {},
    track: {}, builtTrackId: "x", gfx: null, photoRaceLens });
  vm.runInContext(symbolSource("function dropTrackWorld() {") + "\nthis.run = dropTrackWorld;", ctx, GAME);
  ctx.run();
  assert.equal(gate.done, "", "dropTrackWorld: menuPrep().done is false until menuFinish re-runs");
  assert.equal(gate.ready, "");
  assert.equal(photoRaceLens.visit, -1, "dropTrackWorld invalidates the recorded race lens");

  const g2 = { track: {}, ready: "k1", warm: 2, done: "k1" };
  const ctx2 = vm.createContext({ _menuGate: g2, globalThis: {}, Tracks: { LIST: [{ id: "a", custom: true }] },
    raceArmedSentinel: () => false, PerfGov: { sentinelArm() {} }, _loadTrackBody: () => "built" });
  vm.runInContext(symbolSource("function loadTrack(idx) {") + "\nthis.run = loadTrack;", ctx2, GAME);
  assert.equal(ctx2.run(0), "built");
  assert.equal(g2.done, "", "loadTrack clears done");
});

// M2c — row 7: freeing a superseded build must not null the live world's driving-line api.
test("freeTrackMeshes nulls _dlApi only for the world it pins", () => {
  const live = { meshes: [] }, foreign = { meshes: [] }, freed = [];
  const _dlApi = { track: live, sample: () => 0, curvature: () => 0, lineAt: () => 0 };
  const ctx = vm.createContext({ _dlApi, Tracks: { free: (t) => freed.push(t) }, gfx: {} });
  vm.runInContext(symbolSource("function freeTrackMeshes(t) {") + "\nthis.run = freeTrackMeshes;", ctx, GAME);
  ctx.run(foreign);
  assert.equal(_dlApi.track, live, "a foreign build left _dlApi.track");
  assert.equal(typeof _dlApi.sample, "function");
  assert.deepEqual(freed, [foreign]);
  ctx.run(live);
  assert.equal(_dlApi.track, null, "freeing the pinned world releases its closures");
  assert.equal(_dlApi.sample, null);
});

// M3 — rows 11-16: indexed loops and scratch bags change no result. finishDelay's values and `post` mutations are
// pinned per scenario (measured on the for-of base, cbec4492).
function raceControl() {
  const ctx = vm.createContext({ Math, JSON, Object, Array, Number, DebrisWorld: {}, Log: { info() {}, warn() {} } });
  vm.runInContext(readFileSync(join(ROOT, "js/race/race-control.js"), "utf8"), ctx, { filename: absSrc("js/race/race-control.js") });
  return vm.runInContext("RaceControl", ctx);
}
test("finishDelay / finishPending: same value and same post mutation per scenario", () => {
  const RC = raceControl();
  const car = (o) => ({ finished: false, retired: false, human: false, finishT: 0, penalty: 0, ...o });
  const cases = [
    ["nobody finished", [car({ human: true }), car({}), null], 100, { since: 5, solo: true }, 0, -1],
    ["human retired", [car({ human: true, retired: true }), car({})], 100, { since: -1, solo: true }, 0, 100],
    ["AI finished", [car({ human: false, finished: true, finishT: 90 }), car({}), car({ _nHuman: true })], 100, { since: -1 }, 0, -1],
    ["AI only finished", [car({ finished: true, finishT: 90 }), car({})], 100, { since: -1 }, 3.5, -1],
    ["time cap", [car({ human: true }), car({ finished: true, finishT: 10 })], 3 * 360 + 1, { since: -1 }, 0.1, -1],
    ["penalty pending", [car({ human: true, finished: true, finishT: 99, penalty: 5 }), car({})], 100, { since: -1 }, 0, -1],
  ];
  for (const [name, cars, t, post, want, since] of cases) {
    assert.equal(RC.finishDelay(cars, t, 3, 0, post), want, name + ": delay");
    assert.equal(post.since, since, name + ": post.since");
  }
  assert.equal(RC.finishPending(undefined, 1, 3, 0), false, "no cars: nothing pending");
  assert.equal(RC.finishDelay(undefined, 1, 3, 0, null), RC.finishDelay([], 1, 3, 0, null), "undefined cars reads as []");
});
