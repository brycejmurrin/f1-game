/* input-ghost.test.mjs — unit tests for the deterministic input ghost recorder.
 *
 * Pose Ghost (ghost.test.mjs) stays the visual/PB path. This module records
 * steer/throttle/brake at FIXED_DT with seed + physRev + build, and refuses a
 * replay when the physics/build stamp no longer matches.
 *
 * Run: node --test tests/unit/input-ghost.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "../helpers/root.mjs";
import vm from "node:vm";
import { seedLog } from "../helpers/seed-log.mjs";
import { seedSaveMigrate } from "../helpers/seed-save-migrate.mjs";

// The stored tape, decoded the way a replay would read it (the in-module
// replay cursor was test-only and was removed, #3109 row 15).
function stepAt(IG, i) {
  const g = IG.envelope();
  if (!g || !IG.compatible(g) || !g.steer.length) return null;
  const n = g.steer.length, k = i < 0 ? 0 : (i >= n ? n - 1 : i | 0);
  const s = IG.decodeStep(g.steer[k], g.flags[k], g.v >= 2 ? g.throttle[k] : undefined, g.v >= 2 ? g.brake[k] : undefined);
  if (g.v === 3) Object.assign(s, { steer: g.rawSteer[k], throttleLevel: g.rawThrottle[k], brakeLevel: g.rawBrake[k] });
  return s;
}


function createHarness(opts = {}) {
  const store = opts.store || new Map(Object.entries(opts.disk || {}));
  const listeners = new Map();
  const mockLocalStorage = {
    getItem(k) {
      if (opts.failReads && opts.failReads()) throw new Error("dummy storage read unavailable");
      return store.has(k) ? store.get(k) : null;
    },
    setItem(k, v) {
      if (opts.failWrites && opts.failWrites()) throw new Error("dummy storage unavailable");
      store.set(k, String(v));
    },
    removeItem(k) { store.delete(k); },
    clear() { store.clear(); },
  };
  const sandbox = {
    localStorage: mockLocalStorage,
    module: { exports: {} },
    TextEncoder,
    console,
    window: {
      __APEX_BUILD: opts.build != null ? opts.build : 42,
      addEventListener(type, listener) { listeners.set(type, listener); },
    },
    PhysicsConsts: { REVISION: opts.physRev || "test-rev-1", FIXED_DT: 1 / 60 },
  };
  if (opts.ua != null) sandbox.navigator = { userAgent: opts.ua };
  if (opts.deferWrites) sandbox.requestIdleCallback = () => {};
  const ctx = vm.createContext(sandbox);
  seedLog(ctx);
  seedSaveMigrate(ctx);
  vm.runInContext(readFileSync(join(ROOT, "js", "core", "mat4.js"), "utf8"), ctx);
  vm.runInContext(readFileSync(join(ROOT, "js", "core", "store.js"), "utf8"), ctx);
  vm.runInContext(readFileSync(join(ROOT, "js", "car", "input-ghost.js"), "utf8"), ctx);
  return {
    InputGhost: sandbox.module.exports || vm.runInContext("InputGhost", ctx),
    GameStore: vm.runInContext("GameStore", ctx),
    disk: store,
    sandbox,
    storageEvent(key) { listeners.get("storage")({ key }); },
    pagehide() { listeners.get("pagehide")?.(); },
  };
}

function driveLap(IG, n, lapTime) {
  IG.startLap({ seed: 7, physRev: "test-rev-1", build: 42, dt: 1 / 60 });
  for (let i = 0; i < n; i++) {
    IG.record({
      steer: Math.sin(i / 10) * 0.5,
      throttle: i % 5 !== 0,
      brake: i % 17 === 0,
    });
  }
  return IG.finishLap(lapTime);
}

test("pagehide saves a completed input ghost before the idle write runs", () => {
  const session = createHarness({ deferWrites: true });
  session.InputGhost.setTrack("monza");
  assert.equal(driveLap(session.InputGhost, 60, 42), true);
  assert.equal(session.disk.has("apex26.inputGhost.v1"), false);
  session.pagehide();

  const { InputGhost } = createHarness({ store: session.disk });
  InputGhost.setTrack("monza");
  assert.equal(InputGhost.bestTime(), 42);
  assert.equal(InputGhost._t.steps(), 60);
});

test("InputGhost records fixed-timestep inputs with seed and version", () => {
  const { InputGhost: IG } = createHarness();
  IG.setTrack("monza");
  assert.equal(IG._t.hasGhost(), false);
  assert.equal(driveLap(IG, 60, 12.345), true);
  assert.equal(IG._t.hasGhost(), true);
  assert.equal(IG.bestTime(), 12.345);
  assert.equal(IG._t.steps(), 60);
  const env = IG.envelope();
  assert.equal(env.kind, "input-ghost");
  assert.equal(env.seed, 7);
  assert.equal(env.physRev, "test-rev-1");
  assert.equal(env.build, 42);
  assert.equal(env.dt, 1 / 60);
  assert.equal(IG.compatible(env), true);
});

// A lap left open (parked, stuck, AFK) grew two arrays per physics step with no
// bound, and with no best yet an hour-long lap became the ghost: past MAX_LAP_S
// the lap is dropped, as an invalid one is.
test("InputGhost drops a lap left open past MAX_LAP_S; a lap under it still records", () => {
  const { InputGhost: IG } = createHarness();
  IG.setTrack("monza");
  const cap = IG._t.MAX_LAP_S * 60;
  assert.equal(IG._t.MAX_LAP_S, 600);
  assert.equal(driveLap(IG, cap + 1, IG._t.MAX_LAP_S + 1 / 60), false, "one step past the cap: no ghost");
  assert.equal(IG._t.hasGhost(), false);
  assert.equal(driveLap(IG, cap, IG._t.MAX_LAP_S), true, "exactly at the cap still records");
  assert.equal(IG._t.steps(), cap);
  assert.equal(driveLap(IG, 60, 12.3), true, "the next lap records as usual");
});

test("the stored tape decodes the quantized open-loop inputs", () => {
  const { InputGhost: IG } = createHarness();
  IG.setTrack("monza");
  driveLap(IG, 40, 8);
  assert.equal(IG.compatible(IG.envelope()), true);
  assert.ok(stepAt(IG, 0));
  // Quantization stays inside [-1, 1] and round-trips within 1/127.
  for (let i = 0; i < 40; i++) {
    const inp = stepAt(IG, i);
    assert.ok(Math.abs(inp.steer) <= 1 + 1e-9);
    assert.equal(typeof inp.throttle, "boolean");
    assert.equal(typeof inp.brake, "boolean");
  }
});

test("InputGhost refuses a replay when physRev or build drifts", () => {
  const { InputGhost: IG, sandbox } = createHarness();
  IG.setTrack("spa");
  driveLap(IG, 36, 9.1);
  assert.equal(IG.compatible(IG.envelope()), true);
  sandbox.PhysicsConsts.REVISION = "other-rev";
  assert.equal(IG.compatible(IG.envelope()), false);
  assert.equal(stepAt(IG, 0), null, "an incompatible tape decodes to nothing");
  sandbox.PhysicsConsts.REVISION = "test-rev-1";
  sandbox.window.__APEX_BUILD = 99;
  assert.equal(IG.compatible(IG.envelope()), false);
});

// #6860 phase 4a: Math.* may differ by an ulp between JS engines, so a tape
// names the engine family that recorded it and replays only on that family.
const UA = {
  iphone: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
  iphoneChrome: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0 Mobile/15E148 Safari/604.1",
  mac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15",
  chrome: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  firefox: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:133.0) Gecko/20100101 Firefox/133.0",
  node: "Node.js/22",
};

test("currentEngine names the JS engine family from the user agent", () => {
  const want = { iphone: "jsc", iphoneChrome: "jsc", mac: "jsc", chrome: "v8", firefox: "spidermonkey", node: "v8" };
  for (const [k, engine] of Object.entries(want))
    assert.equal(createHarness({ ua: UA[k] }).InputGhost._t.currentEngine(), engine, k);
  assert.equal(createHarness().InputGhost._t.currentEngine(), "v8", "no navigator (Node VM) is V8");
});

test("a tape replays only on the engine family that recorded it", () => {
  const { InputGhost: IG, sandbox } = createHarness({ ua: UA.iphone });
  IG.setTrack("monza");
  assert.equal(driveLap(IG, 60, 30), true);
  assert.equal(IG.envelope().engine, "jsc");
  assert.equal(IG._t.snapshot().engine, "jsc");
  assert.equal(IG.compatible(IG.envelope()), true);
  sandbox.navigator.userAgent = UA.chrome;
  assert.equal(IG.compatible(IG.envelope()), false, "a JSC tape on V8");
  assert.equal(stepAt(IG, 0), null);
  assert.equal(IG.valid(Object.assign({}, IG.envelope(), { engine: "rhino" })), false, "an unknown family is malformed");
});

test("a tape saved before the engine stamp still loads and replays on any engine", () => {
  const session = createHarness({ ua: UA.chrome });
  session.InputGhost.setTrack("monza");
  assert.equal(driveLap(session.InputGhost, 60, 30), true);
  session.InputGhost.flush();
  const key = "apex26.inputGhost.v1", disk = JSON.parse(session.disk.get(key));
  for (const g of Object.values(disk)) { assert.equal(g.engine, "v8"); delete g.engine; }
  session.disk.set(key, JSON.stringify(disk));
  for (const ua of [UA.iphone, UA.firefox, UA.chrome]) {
    const { InputGhost: IG } = createHarness({ store: session.disk, ua });
    IG.setTrack("monza");
    assert.equal(IG.bestTime(), 30, ua);
    assert.equal(IG.envelope().engine, undefined);
    assert.equal(IG.compatible(IG.envelope()), true, ua);
    assert.ok(stepAt(IG, 0));
  }
});

test("InputGhost keeps the faster lap and persists under GameStore", () => {
  const { InputGhost: IG, GameStore } = createHarness();
  IG.setTrack("monza", '{"physics":"test-rev-1"}');
  assert.equal(driveLap(IG, 40, 20), true);
  assert.equal(driveLap(IG, 40, 25), false);   // slower — rejected
  assert.equal(IG.bestTime(), 20);
  assert.equal(driveLap(IG, 40, 18), true);
  assert.equal(IG.bestTime(), 18);
  IG.flush();
  const raw = GameStore.store.get("inputGhost.v1", null);
  assert.ok(raw && typeof raw === "object");
  const keys = Object.keys(raw);
  assert.ok(keys.length >= 1, "expected a stored input ghost");
  assert.equal(raw[keys[0]].time, 18);
  assert.equal(raw[keys[0]].seed, 7);
});

// A recording from before a physics/build bump is refused for replay, and used to
// stay `best` for the record test too: every later lap that was not faster than a
// lap set on the OLD physics returned false, so the circuit never got a usable
// input ghost again.
test("an incompatible stored ghost does not block the record test (REVISION flip)", () => {
  const { InputGhost: IG, sandbox } = createHarness();
  IG.setTrack("monza");
  assert.equal(driveLap(IG, 40, 9.0), true);
  IG.flush();
  sandbox.PhysicsConsts.REVISION = "rev-2";
  IG.setTrack("monza");
  assert.equal(IG._t.hasGhost(), true, "the stale entry is still there");
  assert.equal(IG.compatible(IG.envelope()), false);
  assert.equal(stepAt(IG, 0), null, "an incompatible tape decodes to nothing");
  IG.startLap({ seed: 7, physRev: "rev-2", build: 42, dt: 1 / 60 });
  for (let i = 0; i < 40; i++) IG.record({ steer: 0.1, throttle: true });
  assert.equal(IG.finishLap(10.0), true, "a slower lap on the new revision is the record");
  assert.equal(IG.bestTime(), 10);
  assert.equal(IG.compatible(IG.envelope()), true);
  assert.ok(stepAt(IG, 0));
  // The compatible record still guards itself.
  assert.equal(driveLap(IG, 40, 11), false);
});

// Unlike pose Ghost, InputGhost cached the whole store object forever and wrote
// all of it back, so a second tab's input ghost was overwritten.
test("a foreign tab's input ghost survives this tab's save (two harnesses, one disk)", () => {
  const disk = new Map();
  const A = createHarness({ store: disk }), B = createHarness({ store: disk });
  B.InputGhost.setTrack("spa");                       // B loads the (empty) store
  A.InputGhost.setTrack("monza");
  assert.equal(driveLap(A.InputGhost, 40, 20), true);
  A.InputGhost.flush();
  assert.deepEqual(Object.keys(JSON.parse(disk.get("apex26.inputGhost.v1"))), ["monza"]);
  B.GameStore.store.onForeignWrite({ key: "apex26.inputGhost.v1" });   // the storage event
  assert.equal(driveLap(B.InputGhost, 40, 21), true);
  B.InputGhost.flush();
  const saved = JSON.parse(disk.get("apex26.inputGhost.v1"));
  assert.deepEqual(Object.keys(saved).sort(), ["monza", "spa"], "B's save keeps A's monza ghost");
  assert.equal(saved.monza.time, 20);
  // A foreign write to this tab's own circuit re-picks `best`; a pending lap rebases onto it.
  A.InputGhost.setTrack("spa");
  B.InputGhost.setTrack("monza");
  assert.equal(B.InputGhost.bestTime(), 20);
  assert.equal(driveLap(A.InputGhost, 40, 15), true);
  A.InputGhost.flush();
  B.GameStore.store.onForeignWrite({ key: "apex26.inputGhost.v1" });
  assert.equal(B.InputGhost.bestTime(), 20, "B is on monza; A's spa PB is not its best");
  B.InputGhost.setTrack("spa");
  assert.equal(B.InputGhost.bestTime(), 15, "the other tab's spa PB is read, not B's stale cache");
  B.GameStore.store.onForeignWrite({ key: null });
  assert.equal(B.InputGhost._t.hasGhost(), false, "a foreign storage.clear() drops the cached ghost");
});

test("flush preserves a faster foreign PB over a pending local lap through reload", () => {
  const disk = new Map();
  const A = createHarness({ store: disk, deferWrites: true });
  const B = createHarness({ store: disk, deferWrites: true });
  for (const h of [A, B]) h.InputGhost.setTrack("monza", "dummy-class");
  assert.equal(driveLap(A.InputGhost, 1200, 20), true);
  assert.equal(driveLap(B.InputGhost, 1140, 19), true);
  B.InputGhost.flush();
  A.storageEvent("apex26.inputGhost.v1");
  assert.equal(A.InputGhost.bestTime(), 19);
  A.InputGhost.flush();
  const reloaded = createHarness({ store: disk });
  reloaded.InputGhost.setTrack("monza", "dummy-class");
  assert.equal(reloaded.InputGhost.bestTime(), 19);
  assert.equal(reloaded.InputGhost._t.steps(), 1140);
});

test("flush keeps a foreign save even before its storage event reaches this tab", () => {
  const disk = new Map();
  const A = createHarness({ store: disk, deferWrites: true });
  const B = createHarness({ store: disk });
  A.InputGhost.setTrack("monza");
  driveLap(A.InputGhost, 40, 20);
  B.InputGhost.setTrack("spa");
  driveLap(B.InputGhost, 40, 21);
  A.InputGhost.flush();
  const saved = JSON.parse(disk.get("apex26.inputGhost.v1"));
  assert.deepEqual(Object.keys(saved).sort(), ["monza", "spa"]);
});

test("clearing a track before a storage event preserves the other tab's new tape", () => {
  const disk = new Map();
  const A = createHarness({ store: disk });
  const B = createHarness({ store: disk });
  A.InputGhost.setTrack("monza");
  driveLap(A.InputGhost, 40, 20);
  B.InputGhost.setTrack("spa");
  driveLap(B.InputGhost, 40, 21);
  A.InputGhost.clear("monza");
  assert.equal(A.InputGhost._t.hasGhost(), false);
  assert.deepEqual(Object.keys(JSON.parse(disk.get("apex26.inputGhost.v1"))), ["spa"]);
});

test("a refused clear stays cleared after a foreign save and retries without losing it", () => {
  const disk = new Map();
  let refuse = false;
  const A = createHarness({ store: disk, failWrites: () => refuse });
  const B = createHarness({ store: disk });
  A.InputGhost.setTrack("monza");
  driveLap(A.InputGhost, 40, 20);
  refuse = true;
  A.InputGhost.clear("monza");
  assert.equal(A.InputGhost._t.hasGhost(), false);
  B.InputGhost.setTrack("spa");
  driveLap(B.InputGhost, 40, 21);
  A.storageEvent("apex26.inputGhost.v1");
  assert.equal(A.InputGhost._t.hasGhost(), false);
  refuse = false;
  A.InputGhost.flush();
  assert.deepEqual(Object.keys(JSON.parse(disk.get("apex26.inputGhost.v1"))), ["spa"]);
});

test("a blocked write-boundary read retains other locally cached tapes", () => {
  let blockReads = false;
  const h = createHarness({ deferWrites: true, failReads: () => blockReads });
  h.InputGhost.setTrack("monza");
  driveLap(h.InputGhost, 40, 20);
  h.InputGhost.flush();
  h.InputGhost.setTrack("spa");
  driveLap(h.InputGhost, 40, 21);
  blockReads = true;
  h.InputGhost.flush();
  assert.deepEqual(Object.keys(JSON.parse(h.disk.get("apex26.inputGhost.v1"))).sort(), ["monza", "spa"]);
});

test("a failed flush retains pending laps across a foreign write for a later retry", () => {
  const disk = new Map();
  let refuse = true;
  const A = createHarness({ store: disk, deferWrites: true, failWrites: () => refuse });
  A.InputGhost.setTrack("monza");
  driveLap(A.InputGhost, 1200, 20);
  A.InputGhost.flush();
  assert.equal(disk.has("apex26.inputGhost.v1"), false);
  const B = createHarness({ store: disk });
  B.InputGhost.setTrack("spa");
  driveLap(B.InputGhost, 1260, 21);
  A.storageEvent("apex26.inputGhost.v1");
  assert.equal(A.InputGhost.bestTime(), 20, "unsaved PB survives foreign cache invalidation");
  refuse = false;
  A.InputGhost.flush();
  const reloaded = createHarness({ store: disk });
  reloaded.InputGhost.setTrack("monza");
  assert.equal(reloaded.InputGhost.bestTime(), 20);
  reloaded.InputGhost.setTrack("spa");
  assert.equal(reloaded.InputGhost.bestTime(), 21);
});

test("clear(track) removes all contexts and their pending writes but preserves other tracks", () => {
  const h = createHarness({ deferWrites: true });
  const save = (track, context, time) => {
    h.InputGhost.setTrack(track, context);
    assert.equal(driveLap(h.InputGhost, 40, time), true);
  };
  save("custom-a", "ctx1", 21);
  save("custom-a", "ctx2", 20);
  save("custom-a-long", "ctx1", 19);

  h.InputGhost.clear("custom-a");
  assert.equal(h.InputGhost._t.hasGhost(), true, "the selected prefix-collision track stays active");
  h.InputGhost.flush();

  const saved = JSON.parse(h.disk.get("apex26.inputGhost.v1"));
  assert.equal(saved["v2:custom-a:ctx1"], undefined);
  assert.equal(saved["v2:custom-a:ctx2"], undefined);
  assert.equal(saved["v2:custom-a-long:ctx1"].time, 19,
    "another track and its pending write survive track-wide cleanup");
});

test("clear supports exact context keys and drops a cleared active ghost", () => {
  const h = createHarness();
  h.InputGhost.setTrack("monza", "wet");
  assert.equal(driveLap(h.InputGhost, 40, 22), true);
  h.InputGhost.flush();
  h.InputGhost.setTrack("monza", "dry");
  assert.equal(driveLap(h.InputGhost, 40, 20), true);
  h.InputGhost.flush();

  h.InputGhost.clear("v2:monza:dry");
  assert.equal(h.InputGhost._t.hasGhost(), false);

  const saved = JSON.parse(h.disk.get("apex26.inputGhost.v1"));
  assert.equal(saved["v2:monza:dry"], undefined);
  assert.equal(saved["v2:monza:wet"].time, 22);
});

test("clear() removes every pending input ghost", () => {
  const h = createHarness({ deferWrites: true });
  h.InputGhost.setTrack("monza", "dry");
  assert.equal(driveLap(h.InputGhost, 40, 20), true);

  h.InputGhost.clear(null);
  h.InputGhost.flush();
  assert.equal(h.InputGhost._t.hasGhost(), false);
  assert.deepEqual(JSON.parse(h.disk.get("apex26.inputGhost.v1")), {});
});

// #12459 H5: clear(5) ran storeForWrite() and then threw on id.startsWith.
test("clear() with a non-string id throws nothing and changes no store (#12459 H5)", () => {
  const h = createHarness({ deferWrites: true });
  h.InputGhost.setTrack("monza", "dry");
  assert.equal(driveLap(h.InputGhost, 40, 20), true);
  h.InputGhost.flush();
  assert.equal(driveLap(h.InputGhost, 40, 18), true);   // a pending, faster lap
  const disk = JSON.stringify([...h.disk]);
  for (const id of [5, {}, true]) h.InputGhost.clear(id);
  assert.equal(JSON.stringify([...h.disk]), disk, "nothing written");
  assert.equal(h.InputGhost.bestTime(), 18, "the selected ghost stays");
  h.InputGhost.flush();
  const cold = createHarness({ store: new Map(h.disk) });
  cold.InputGhost.setTrack("monza", "dry");
  assert.equal(cold.InputGhost.bestTime(), 18, "the pending save survived");
});

test("quantizeSteer / packFlags are stable helpers", () => {
  const { InputGhost: IG } = createHarness();
  assert.equal(IG._t.quantizeSteer(1), 127);
  assert.equal(IG._t.quantizeSteer(-1), -127);
  assert.equal(IG._t.quantizeSteer(0), 0);
  assert.equal(IG._t.packFlags({ throttle: true, brake: false }), 1);
  assert.equal(IG._t.packFlags({ throttle: false, brake: true }), 2);
  assert.equal(IG._t.packFlags({ throttle: true, brake: true }), 3);
  const d = IG.decodeStep(64, 3);
  assert.ok(Math.abs(d.steer - 64 / 127) < 1e-12);
  assert.equal(d.throttle, true);
  assert.equal(d.brake, true);
});

test("game.js and session-records wire InputGhost beside pose Ghost", () => {
  const game = readFileSync(join(ROOT, "js", "game.js"), "utf8");
  const rec = readFileSync(join(ROOT, "js", "race", "session-records.js"), "utf8");
  assert.match(game, /restartTTRecorders/);
  assert.match(game, /records\.sample\(c, inp, true\)/);
  assert.match(rec, /InputGhost\.setTrack/);
  assert.match(rec, /InputGhost\.record\(inp\)/);
  assert.match(rec, /InputGhost\.finishLap/);
  const man = readFileSync(join(ROOT, "tools", "manifest.cjs"), "utf8");
  assert.match(man, /js\/car\/input-ghost\.js/);
});

 test("v2 pedal travel survives serialization and legacy v1 remains binary", () => {
  const { InputGhost: IG } = createHarness();
  IG.setTrack("analog"); IG.startLap({ seed: 7 });
  for (let i = 0; i < 40; i++) IG.record({ steer: 0, throttle: true, brake: true, throttleLevel: .25, brakeLevel: .2 });
  IG.finishLap(8);
  const env = IG.envelope();
  assert.equal(env.v, 2);
  assert.equal(stepAt(IG, 0).throttleLevel, 64 / 255);
  assert.equal(stepAt(IG, 0).brakeLevel, 51 / 255);
  assert.equal(IG.valid(JSON.parse(JSON.stringify(IG._t.snapshot()))), true);
  env.v = 1;
  env.throttle = { 0: NaN }; env.brake = ["invalid"];
  assert.equal(IG.compatible(env), true);
  assert.equal(stepAt(IG, 0).throttleLevel, 1);
  assert.equal(stepAt(IG, 0).brakeLevel, 1);
  assert.equal(IG._t.snapshot().throttle, undefined, "legacy extra fields are ignored on export");
  assert.equal(IG._t.snapshot().brake, undefined);
});


function nativeTape(IG, n, seconds, varyingPedals = false) {
  IG.startLap({ seed: 7, physRev: "test-rev-1", build: 42, dt: 1 / 60 });
  for (let i = 0; i < n; i++) IG.record({ native: true, steer: Math.sin(i / 17) * 0.017321,
    throttle: true, brake: false,
    throttleLevel: varyingPedals ? (Math.sin(i / 13) + 1) / 2 : 0.37123456,
    brakeLevel: varyingPedals ? (Math.cos(i / 11) + 1) / 2 : 0,
    ...(i === 0 ? { initialState: { car: { s: 10, x: 0, speed: 55 }, seed: 7, rngState: 7, raceT: 0 } } : {}) });
  return IG.finishLap(seconds);
}

// A refused snapshot was dropped silently while the pose Ghost still updated (#11206 g2).
test("a v3 lap with no initialState is refused with a logged reason", () => {
  const { InputGhost: IG, sandbox } = createHarness(); IG.setTrack("monza", "no-start");
  const warns = [];
  const log = vm.runInContext("Log", vm.createContext(sandbox));
  const warn = log.warn;
  log.warn = (tag, msg, ...rest) => { warns.push(String(msg)); return warn.call(log, tag, msg, ...rest); };
  IG.startLap({ seed: 7, physRev: "test-rev-1", build: 42, dt: 1 / 60 });
  for (let i = 0; i < 60; i++) IG.record({ native: true, steer: 0.01, throttle: true, brake: false, throttleLevel: 0.5, brakeLevel: 0 });
  assert.equal(IG.finishLap(1), false, "an invalid v3 snapshot is refused");
  assert.equal(IG._t.hasGhost(), false);
  assert.ok(warns.some((m) => /input-ghost recording refused/.test(m) && /initialState/.test(m)), `warned: ${JSON.stringify(warns)}`);
  assert.equal(IG._t.persistence().reason, "invalid recording");
});

test("150-second native v3 tape persists losslessly inside unchanged 256KiB budget", (t) => {
  const { InputGhost: IG, disk } = createHarness(); IG.setTrack("monza", "native-persistence");
  assert.equal(nativeTape(IG, 9000, 150), true);
  assert.equal(IG._t.persistence().durable, true);
  const saved = disk.get("apex26.inputGhost.v1");
  t.diagnostic(`native9000 snapshot=${Buffer.byteLength(JSON.stringify(IG._t.snapshot()))} bytes; durableStore=${Buffer.byteLength(saved)} bytes; budget=${256 * 1024}`);
  assert.ok(Buffer.byteLength(saved) < 256 * 1024, `compact storage bytes ${Buffer.byteLength(saved)}`);
  const loaded = createHarness({ store: disk }).InputGhost; loaded.setTrack("monza", "native-persistence");
  assert.equal(loaded._t.hasGhost(), true); assert.equal(loaded._t.steps(), 9000);
  const roundTrip = loaded._t.snapshot();
  assert.deepEqual(Array.from(roundTrip.rawSteer), Array.from(IG._t.snapshot().rawSteer));
  assert.deepEqual(Array.from(roundTrip.rawThrottle), Array.from(IG._t.snapshot().rawThrottle));
  assert.deepEqual(Array.from(roundTrip.rawBrake), Array.from(IG._t.snapshot().rawBrake));
  for (const i of [0, 4512, 8999]) {
    assert.equal(stepAt(loaded, i).steer, Math.sin(i / 17) * 0.017321);
    assert.equal(stepAt(loaded, i).throttleLevel, 0.37123456); assert.equal(stepAt(loaded, i).brakeLevel, 0);
  }
  const corrupt = JSON.parse(saved); Object.values(corrupt)[0].packedV3.steer = "AAAA";
  const brokenDisk = new Map([["apex26.inputGhost.v1", JSON.stringify(corrupt)]]);
  const bad = createHarness({ store: brokenDisk }).InputGhost; bad.setTrack("monza", "native-persistence");
  assert.equal(bad._t.hasGhost(), false, "malformed packed channel rejected");
});

test("oversize native tape is refused before evicting a persisted best; quota is explicitly session-only", () => {
  const { InputGhost: IG, disk } = createHarness(); IG.setTrack("monza", "bounded-native");
  assert.equal(nativeTape(IG, 60, 2), true); const previous = disk.get("apex26.inputGhost.v1");
  assert.equal(nativeTape(IG, 18000, 1, true), false, "encoded single entry exceeds supported disk budget");
  assert.equal(IG.bestTime(), 2); assert.equal(disk.get("apex26.inputGhost.v1"), previous);
  assert.equal(IG._t.persistence().reason, "recording exceeds storage budget");
  const quotaDisk = new Map();
  const set = quotaDisk.set.bind(quotaDisk);
  quotaDisk.set = (key, value) => { if (key === "apex26.inputGhost.v1") throw new Error("quota"); return set(key, value); };
  const q = createHarness({ store: quotaDisk }).InputGhost; q.setTrack("monza", "quota-native");
  assert.equal(nativeTape(q, 60, 1), true); assert.equal(q._t.hasGhost(), true);
  assert.equal(q._t.persistence().durable, false); assert.match(q._t.persistence().reason, /quota|unavailable/);
  const reload = createHarness({ store: quotaDisk }).InputGhost; reload.setTrack("monza", "quota-native");
  assert.equal(reload._t.hasGhost(), false);
});


test("150-second mixed analog lap keeps all channels exact with sparse braking/coast storage", (t) => {
  const { InputGhost: IG, disk } = createHarness(); IG.setTrack("monza", "mixed-native");
  IG.startLap({ seed: 7, physRev: "test-rev-1", build: 42, dt: 1 / 60 });
  const expected = { steer: [], throttle: [], brake: [] };
  for (let i = 0; i < 9000; i++) {
    const phase = i % 600;
    const steer = Math.sin(i / 17) * 0.017321;
    const throttle = phase < 360 ? 0.5 + 0.5 * Math.sin(i / 17) : 0;
    const brake = phase >= 420 && phase < 540 ? 0.3 + 0.2 * Math.sin(i / 11) : 0;
    expected.steer.push(steer); expected.throttle.push(throttle); expected.brake.push(brake);
    IG.record({ native: true, steer, throttle: throttle > 0, brake: brake > 0, throttleLevel: throttle, brakeLevel: brake,
      ...(i === 0 ? { initialState: { car: { s: 10, x: 0, speed: 55 }, seed: 7, rngState: 7, raceT: 0 } } : {}) });
  }
  assert.equal(IG.finishLap(150), true); assert.equal(IG._t.persistence().durable, true);
  const saved = disk.get("apex26.inputGhost.v1"), bytes = Buffer.byteLength(saved);
  t.diagnostic(`mixedNative9000 durableStore=${bytes} bytes; budget=${256 * 1024}`);
  assert.ok(bytes < 256 * 1024);
  const loaded = createHarness({ store: disk }).InputGhost; loaded.setTrack("monza", "mixed-native");
  assert.equal(loaded._t.hasGhost(), true); const tape = loaded._t.snapshot();
  assert.deepEqual(Array.from(tape.rawSteer), expected.steer);
  assert.deepEqual(Array.from(tape.rawThrottle), expected.throttle);
  assert.deepEqual(Array.from(tape.rawBrake), expected.brake);
  // Signed zero stays in a binary literal, including adjacent positive zeros.
  IG.setTrack("monza", "signed-zero");
  IG.startLap({ seed: 7, physRev: "test-rev-1", build: 42, dt: 1 / 60 });
  for (let i = 0; i < 60; i++) IG.record({ native: true, steer: i < 30 ? -0 : 0, throttle: false, brake: false, throttleLevel: -0, brakeLevel: 0,
    ...(i === 0 ? { initialState: { car: { s: 10, x: 0, speed: 55 }, seed: 7, rngState: 7, raceT: 0 } } : {}) });
  assert.equal(IG.finishLap(1), true);
  const signed = createHarness({ store: disk }).InputGhost; signed.setTrack("monza", "signed-zero");
  assert.ok(Object.is(stepAt(signed, 0).steer, -0)); assert.ok(Object.is(stepAt(signed, 30).steer, 0));
  assert.ok(Object.is(stepAt(signed, 0).throttleLevel, -0));
});

test("a PB write waits for a long idle slot, and the cap still writes it (#3109)", () => {
  const h = createHarness();
  const queued = [];
  h.sandbox.requestIdleCallback = (fn) => queued.push(fn);
  const IG = h.InputGhost;
  IG.setTrack("monza");
  assert.equal(driveLap(IG, 60, 12.5), true);
  const key = "apex26." + IG._t.STORE_KEY;
  assert.equal(queued.length, 1);
  queued.shift()({ timeRemaining: () => 4 });
  assert.equal(h.disk.has(key), false, "a short idle tail must not take the write");
  assert.equal(queued.length, 1, "the write re-queues for the next idle slot");
  queued.shift()({ timeRemaining: () => 40 });
  assert.equal(h.disk.has(key), true);
  assert.equal(IG._t.persistence().reason, "saved");
});

test("the trimmed store on disk is byte-identical to a fresh whole-store pack (#3109)", () => {
  const h = createHarness();
  const IG = h.InputGhost;
  for (let k = 0; k < 4; k++) { IG.setTrack("t" + k); assert.equal(driveLap(IG, 600, 30 - k), true); }
  const key = "apex26." + IG._t.STORE_KEY;
  const onDisk = h.disk.get(key);
  // A second harness decodes the disk copy and re-packs it from scratch: the
  // cached packing must have produced exactly those bytes.
  const h2 = createHarness({ store: new Map(h.disk) });
  h2.InputGhost.setTrack("t0");
  h2.InputGhost.flush();
  h2.InputGhost.clear("nope");
  const repacked = h2.disk.get(key);
  const strip = (s) => JSON.stringify(Object.fromEntries(Object.entries(JSON.parse(s)).map(([id, g]) => [id, Object.assign({}, g, { _used: 0 })])));
  assert.equal(strip(repacked), strip(onDisk));
});

function compactTape(v = 2, count = 36000) {
  return {
    v, time: 600, seed: 7, physRev: "test-rev-1", build: 42, dt: 1 / 60, _used: 1,
    ...(v === 3 ? { context: "native", initialState: { car: { s: 1, x: 0, speed: 55 }, seed: 7, rngState: 7, raceT: 0 },
      packedV3: { count, steer: -0.017321, flags: 17, throttle: 0.37123456, brake: 0 } }
      : { packedV2: { count, steer: 255, flags: 1, throttle: 123, brake: 0 } }),
  };
}

function observeLongChannels(h) {
  const lengths = [];
  // Count explicit channel allocations, not heap usage or elapsed time. This
  // small fixture represents twenty long tapes without allocating their steps.
  h.sandbox.Array = new Proxy(Array, {
    apply(target, receiver, args) {
      if (args.length === 1 && args[0] >= 36000) lengths.push(args[0]);
      return Reflect.apply(target, receiver, args);
    },
    get(target, key, receiver) {
      if (key === "from") return (source, ...rest) => {
        if (source.length >= 36000) lengths.push(source.length);
        return Array.from(source, ...rest);
      };
      return Reflect.get(target, key, receiver);
    },
  });
  return lengths;
}

test("twenty unselected 36000-step compact tapes stay packed on load, foreign refresh and save", () => {
  const key = "apex26.inputGhost.v1";
  const tapes = Object.fromEntries(Array.from({ length: 20 }, (_, i) => ["tape" + i, compactTape(i % 2 ? 3 : 2)]));
  const h = createHarness({ disk: { [key]: JSON.stringify(tapes) } });
  const lengths = observeLongChannels(h);
  h.InputGhost.setTrack("missing");
  assert.equal(h.InputGhost._t.hasGhost(), false);
  assert.deepEqual(lengths, [], "unrelated constant channels never expand at initial load");
  h.disk.set(key, JSON.stringify(tapes)); h.storageEvent(key);
  assert.deepEqual(lengths, [], "foreign refresh also leaves unrelated tapes compact");
  h.InputGhost.clear("absent");
  assert.deepEqual(JSON.parse(h.disk.get(key)), tapes, "unselected payloads and access stamps survive exactly");
  assert.deepEqual(lengths, [], "persistence never decodes unrelated tapes");

  h.InputGhost.setTrack("tape0");
  assert.equal(h.InputGhost._t.steps(), 36000);
  assert.equal(stepAt(h.InputGhost, 35999).steer, -1 / 127);
  assert.equal(stepAt(h.InputGhost, 35999).throttleLevel, 123 / 255);
  assert.equal(lengths.length, 4, "only the selected v2 tape expands its four packed channels");
  h.InputGhost.setTrack("tape1");
  assert.equal(lengths.length, 8, "only the newly selected v3 tape expands its four packed channels");
  assert.equal(stepAt(h.InputGhost, 35999).steer, -0.017321);
  assert.equal(stepAt(h.InputGhost, 35999).throttleLevel, 0.37123456);
  h.InputGhost.clear("absent");
  const saved = JSON.parse(h.disk.get(key));
  for (const [id, original] of Object.entries(tapes)) {
    assert.deepEqual(saved[id], { ...original, _used: saved[id]._used });
    if (id !== "tape0" && id !== "tape1") assert.equal(saved[id]._used, original._used);
  }
  assert.ok(saved.tape1._used > saved.tape0._used, "selected contexts retain LRU promotion");
  const reloaded = createHarness({ store: h.disk }).InputGhost;
  reloaded.setTrack("tape0"); assert.equal(stepAt(reloaded, 35999).steer, -1 / 127);
  reloaded.setTrack("tape1"); assert.equal(stepAt(reloaded, 35999).throttleLevel, 0.37123456);
});

test("compact LRU trimming keeps valid unrelated tapes and enforces the exact byte cap", () => {
  const key = "apex26.inputGhost.v1";
  const tapes = Object.fromEntries(Array.from({ length: 20 }, (_, i) => ["tape" + i,
    { ...compactTape(i % 2 ? 3 : 2), _used: i + 1, meta: { padding: "x".repeat(14000) } }]));
  const h = createHarness({ disk: { [key]: JSON.stringify(tapes) } });
  const lengths = observeLongChannels(h);
  h.InputGhost.setTrack("tape0");
  h.InputGhost.clear("absent");
  const raw = h.disk.get(key), saved = JSON.parse(raw);
  assert.ok(Buffer.byteLength(raw) <= 256 * 1024);
  assert.ok(Object.keys(saved).length > 1, "fitting valid compact history is not discarded as invalid");
  assert.ok(saved.tape0, "selected oldest tape is promoted before eviction");
  assert.equal(saved.tape1, undefined, "untouched least recently used tape is evicted first");
  assert.ok(saved.tape19);
  assert.equal(lengths.length, 4, "budget trimming does not decode unselected tapes");
});

test("foreign compact merges preserve compatible winners, stamps and pending retry payloads", () => {
  const key = "apex26.inputGhost.v1";
  for (const foreignWins of [true, false]) {
    let refuse = true;
    const h = createHarness({ deferWrites: true, failWrites: () => refuse });
    h.InputGhost.setTrack("monza"); assert.equal(driveLap(h.InputGhost, 40, 20), true);
    const local = JSON.stringify(h.InputGhost._t.snapshot());
    h.InputGhost.flush();
    const foreign = { ...compactTape(), time: 19, _used: Date.now() + 100000,
      physRev: foreignWins ? "test-rev-1" : "incompatible" };
    const unrelated = compactTape(3);
    h.disk.set(key, JSON.stringify({ monza: foreign, unrelated })); h.storageEvent(key);
    assert.equal(h.InputGhost.bestTime(), foreignWins ? 19 : 20);
    refuse = false; h.InputGhost.flush();
    const saved = JSON.parse(h.disk.get(key));
    assert.deepEqual(saved.unrelated, unrelated);
    if (foreignWins) assert.equal(saved.monza._used, foreign._used, "winner keeps the latest access stamp");
    const loaded = createHarness({ store: h.disk }).InputGhost;
    loaded.setTrack("monza");
    assert.equal(loaded.bestTime(), foreignWins ? 19 : 20);
    if (foreignWins) assert.equal(stepAt(loaded, 35999).throttleLevel, 123 / 255);
    else assert.deepEqual(JSON.parse(JSON.stringify(loaded._t.snapshot())), JSON.parse(local));
  }
});

test("#14986: SAVE RETRY flushes InputGhost so a foreign input tape is not overwritten", () => {
  const disk = new Map();
  let refuse = true;
  const h = createHarness({ store: disk, deferWrites: true, failWrites: () => refuse });
  const source = readFileSync(join(ROOT, "js/ui/select-screen.js"), "utf8");
  const begin = source.indexOf("const retrySave = () => {");
  const end = source.indexOf("let recoveryExporting", begin);
  assert.ok(begin >= 0 && end > begin);
  const { InputGhost, GameStore } = h;
  const ctx = h.sandbox;
  ctx.store = GameStore.store;
  ctx.G = { announce() {}, season: null };
  ctx.SeasonCal = { writeConflict: () => false };
  ctx.hideSaveWarning = () => {};
  ctx.showSaveWarning = () => {};
  vm.runInContext(source.slice(begin, end) + ";globalThis.retrySaveAction=retrySave", ctx,
    { filename: join(ROOT, "js/ui/select-screen.js") });
  const key = "apex26.inputGhost.v1";
  InputGhost.setTrack("monza");
  driveLap(InputGhost, 40, 20);
  InputGhost.flush();
  assert.equal(disk.has(key), false);
  assert.ok(GameStore.store.writeFailed());
  const B = createHarness({ store: disk });
  B.InputGhost.setTrack("spa");
  driveLap(B.InputGhost, 40, 21);
  B.InputGhost.flush();
  refuse = false;
  ctx.retrySaveAction();
  const saved = JSON.parse(disk.get(key));
  assert.equal(saved.monza.time, 20);
  assert.equal(saved.spa.time, 21);
});

test("a stored tape decodes once across repeated setTrack on the same packed entry (#11368)", () => {
  const session = createHarness();
  session.InputGhost.setTrack("monza");
  assert.equal(driveLap(session.InputGhost, 60, 42), true);
  session.InputGhost.flush();
  const { InputGhost: IG } = createHarness({ store: session.disk });
  for (let i = 0; i < 4; i++) { IG.setTrack("monza"); assert.equal(IG.bestTime(), 42); }
  assert.equal(IG._t.unpacks(), 1, "one base64 decode for four loads of the same tape");
  assert.equal(IG._t.steps(), 60);
});
