/* ghost.test.mjs — unit tests for the Ghost recorder/player.
 *
 * Verifies:
 *   - Recording laps and forward-progress filtering
 *   - Pose lookup at(t) and interpolation with bounds safety
 *   - Inverse time lookup timeAt(s) with bounds safety and binary search
 *   - Best lap updates when time is beaten
 *   - Per-circuit persistence and migration
 *   - Clear functionality
 *
 * Run: node --test tests/unit/ghost.test.mjs
 */
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { seedLog } from "../helpers/seed-log.mjs";
import { seedSaveMigrate } from "../helpers/seed-save-migrate.mjs";
import { symbolSource } from "../helpers/game-source.mjs";


function createHarness(opts = {}) {
  const store = new Map(Object.entries(opts.disk || {}));
  const microtasks = [];
  const timers = [], timerMs = [];
  const mockLocalStorage = {
    getItem(k) { return store.has(k) ? store.get(k) : null; },
    setItem(k, v) {
      if (opts.failWrites) {
        const error = new Error("quota full");
        error.name = "QuotaExceededError";
        throw error;
      }
      store.set(k, String(v));
    },
    removeItem(k) { store.delete(k); },
    clear() { store.clear(); },
  };

  const sandbox = {
    localStorage: mockLocalStorage,
    module: { exports: {} },
    TextEncoder: opts.TextEncoder || TextEncoder,
    queueMicrotask: (fn) => { microtasks.push(fn); },
    console,
  };
  if (opts.json) sandbox.JSON = opts.json;
  if (opts.deferWrites) sandbox.setTimeout = (fn, ms) => { timers.push(fn); timerMs.push(ms); return timers.length; };
  const idles = [], listeners = {};
  if (opts.clock) sandbox.Date = { now: () => opts.clock.t };
  if (opts.idle) {
    sandbox.requestIdleCallback = (fn) => { idles.push(fn); return idles.length; };
    sandbox.addEventListener = (type, fn) => { (listeners[type] = listeners[type] || []).push(fn); };
    sandbox.document = { visibilityState: "visible", addEventListener: (type, fn) => { (listeners["doc:" + type] = listeners["doc:" + type] || []).push(fn); } };
  }
  const ctx = vm.createContext(sandbox);
  seedLog(ctx);
  seedSaveMigrate(ctx);
  vm.runInContext(readFileSync(join(ROOT, "js", "core", "store.js"), "utf8"), ctx);
  const src = readFileSync(join(ROOT, "js", "car", "ghost.js"), "utf8");
  vm.runInContext(src, ctx);
  return {
    Ghost: sandbox.module.exports || vm.runInContext("Ghost", ctx),
    GameStore: vm.runInContext("GameStore", ctx),
    store: mockLocalStorage,
    flushMicrotasks: () => { while (microtasks.length) microtasks.shift()(); },
    flushTimers: () => { while (timers.length) timers.shift()(); },
    timerMs,
    runIdle: (ms) => { const q = idles.splice(0); for (const f of q) f({ timeRemaining: () => ms, didTimeout: false }); },
    idleQueued: () => idles.length,
    fire: (type) => { for (const f of listeners[type] || []) f(); },
    hide: () => { sandbox.document.visibilityState = "hidden"; for (const f of listeners["doc:visibilitychange"] || []) f(); },
    disk: store,
  };
}

// #5783 I4: lap time is summed from fixed 1/60 steps. Resetting lastSampleT = t
// makes three steps land just under 1/HZ (float), so the recorder waits a fourth
// (~15 Hz). Advancing lastSampleT by the sample period keeps the average at 20.
test("Ghost.record averages 20 Hz on summed 1/60 physics steps (#5783 I4)", () => {
  const { Ghost } = createHarness();
  Ghost.setTrack("monza");
  Ghost.startLap();
  const dt = 1 / 60;
  let t = 0;
  // Issue evidence window: a ~126.7 s flying lap at 60 Hz physics.
  const lapS = 126.7;
  while (t < lapS) {
    Ghost.record(t, t * 40, 0);
    t += dt;
  }
  assert.equal(Ghost.finishLap(lapS), true);
  const n = Ghost.snapshot().t.length;
  const rate = n / lapS;
  assert.ok(rate >= 19.5 && rate <= 20.5,
    `stated HZ is 20; got ${n} samples over ${lapS}s (${rate.toFixed(2)} Hz)`);
  // Recipe from the hunt: 60 steps of 1/60 → 20 samples.
  Ghost.startLap();
  t = 0;
  for (let i = 0; i < 60; i++) {
    Ghost.record(t, i * 2, 0);
    t += dt;
  }
  assert.equal(Ghost.finishLap(1), true);
  assert.equal(Ghost.snapshot().t.length, 20, "60 steps of 1/60 → 20 samples");
});

// A stall in lapTime (a long frame, a tab switch) resyncs the sampler (#11206 g1).
// Period-advance alone left lastSampleT far behind t, so every following frame
// recorded a sample until the clock caught up: a burst of dense samples.
test("Ghost.record takes one sample for the frames after a stall, not a burst (#11206 g1)", () => {
  const { Ghost } = createHarness();
  Ghost.setTrack("monza");
  Ghost.startLap();
  for (const t of [0, 1.0, 1.0167, 1.0333]) Ghost.record(t, t * 40, 0);
  for (let i = 1; i <= 8; i++) Ghost.record(1 + i * 0.05, (1 + i * 0.05) * 40, 0);   // the cadence resumes a period after the resync
  assert.equal(Ghost.finishLap(1.4), true);
  const t = Array.from(Ghost.snapshot().t);
  assert.deepEqual(t.slice(0, 3), [0, 1, 1.05],
    "t=0, then one sample at 1.0 for the post-stall frames (not 1.0, 1.0167, 1.0333), then the next period");
  assert.ok(t.every((v, i) => !i || v - t[i - 1] >= 0.0495), `no burst: ${t.join(",")}`);
});

// Pre-fix sparse traces (~15 Hz / 0.1 s nodes) still interpolate; denser
// 20 Hz traces do too. Playback never assumes a fixed sample spacing.
test("Ghost.at interpolates both legacy-sparse and 20 Hz traces", () => {
  const { Ghost, store } = createHarness();
  const sparse = {
    time: 1,
    t: [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9],
    s: [0, 40, 80, 120, 160, 200, 240, 280, 320, 360],
    x: [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9],
    _used: 1,
  };
  store.setItem("apex26.ghost.v1", JSON.stringify({ monza: sparse }));
  Ghost.setTrack("monza");
  const mid = Ghost.at(0.15);
  assert.ok(Math.abs(mid.s - 60) < 1e-6, "legacy 0.1 s nodes still lerp");
  assert.equal(mid.done, false);

  Ghost.startLap();
  const dt = 1 / 60;
  let t = 0;
  for (let i = 0; i < 60; i++) {
    Ghost.record(t, t * 40, t);
    t += dt;
  }
  assert.equal(Ghost.finishLap(0.9), true);
  const dense = Ghost.at(0.5);
  assert.ok(Math.abs(dense.s - 20) < 0.5, "20 Hz trace interpolates near the recorded s");
  assert.equal(dense.done, false);
});

test("Ghost lap recording and playback basics", () => {
  const { Ghost } = createHarness();
  Ghost.setTrack("monza");
  assert.equal(Ghost.hasGhost(), false);
  assert.equal(Ghost.bestTime(), Infinity);

  Ghost.startLap();
  // Record at least 10 samples (MIN_SAMPLES = 8)
  for (let i = 0; i < 10; i++) {
    const t = i * 0.1;
    const s = i * 20;
    const x = i * 0.2;
    Ghost.record(t, s, x);
  }

  const beaten = Ghost.finishLap(1.0);
  assert.equal(beaten, true);
  assert.equal(Ghost.hasGhost(), true);
  assert.equal(Ghost.bestTime(), 1.0);

  // at(t) lookup
  const atStart = Ghost.at(0);
  assert.equal(atStart.s, 0);
  assert.equal(atStart.x, 0);
  assert.equal(atStart.done, false);

  const atMid = Ghost.at(0.45);
  assert.ok(atMid.s > 80 && atMid.s < 100);
  assert.equal(atMid.done, false);

  const atEnd = Ghost.at(2.0); // beyond end
  assert.equal(atEnd.done, true);
  assert.equal(atEnd.s, 180);

  // Negative time lookup safety
  const atNeg = Ghost.at(-1.0);
  assert.equal(atNeg.s, 0);
  assert.equal(atNeg.done, false);
});

// A parked car still samples at HZ (s never goes backwards), and with no best yet
// that lap became the ghost however long it was: past MAX_LAP_S it is dropped.
test("Ghost drops a lap left open past MAX_LAP_S; the next lap records", () => {
  const { Ghost } = createHarness();
  Ghost.setTrack("monza");
  assert.equal(Ghost._t.MAX_LAP_S, 600);
  Ghost.startLap();
  const dt = 1 / Ghost._t.HZ;
  for (let i = 0; i <= Ghost._t.MAX_LAP_S * Ghost._t.HZ + 2; i++) Ghost.record(i * dt, 120, 0);   // parked on the grid
  assert.equal(Ghost.finishLap(Ghost._t.MAX_LAP_S + 1), false, "the open lap was dropped, not saved");
  assert.equal(Ghost.hasGhost(), false);
  Ghost.startLap();
  for (let i = 0; i < 10; i++) Ghost.record(i * 0.1, i * 20, 0);
  assert.equal(Ghost.finishLap(1.0), true);
  assert.equal(Ghost.bestTime(), 1.0);
});

test("Ghost.snapshot returns a defensive shareable copy of the current PB", () => {
  const { Ghost } = createHarness();
  Ghost.setTrack("monza");
  Ghost.startLap();
  for (let i = 0; i < 10; i++) Ghost.record(i * 0.1, i * 20, i * 0.2);
  Ghost.finishLap(1, { medal: "gold" });

  const snap = Ghost.snapshot();
  assert.equal(snap.time, 1);
  assert.equal(snap.t.length, 10);
  assert.equal(snap.meta.medal, "gold");
  snap.t[0] = 999;
  snap.meta.medal = "bronze";
  assert.equal(Ghost.at(0).s, 0, "mutating an export cannot alter live replay data");
  assert.equal(Ghost.medal(), "gold");
});

test("Ghost.timeAt(s) inverse lookup with bounds protection", () => {
  const { Ghost } = createHarness();
  Ghost.setTrack("spa");
  Ghost.startLap();
  for (let i = 0; i < 10; i++) {
    Ghost.record(i * 0.5, i * 50, (i % 2) * 0.5);
  }
  Ghost.finishLap(5.0);

  // Inside range
  const tAt125 = Ghost.timeAt(125);
  assert.ok(Math.abs(tAt125 - 1.25) < 0.05);

  // At exact nodes
  assert.equal(Ghost.timeAt(0), 0);
  assert.equal(Ghost.timeAt(450), 4.5);

  // Outside / negative bounds
  assert.equal(Ghost.timeAt(-50), 0);
  assert.equal(Ghost.timeAt(9999), 4.5);
});

test("Ghost.at(NaN) / timeAt(NaN) return null and leave the pooled atOut untouched (#10995 G230)", () => {
  const { Ghost } = createHarness();
  Ghost.setTrack("spa");
  Ghost.startLap();
  for (let i = 0; i < 10; i++) Ghost.record(i * 0.5, i * 50, (i % 2) * 0.5);
  Ghost.finishLap(5.0);
  const pooled = Ghost.at(1.25);
  const before = { s: pooled.s, x: pooled.x, done: pooled.done };
  assert.ok(Number.isFinite(before.s));
  for (const bad of [NaN, undefined, Infinity, -Infinity]) {
    assert.equal(Ghost.at(bad), null, `at(${bad})`);
    assert.equal(Ghost.timeAt(bad), null, `timeAt(${bad})`);
  }
  assert.deepEqual({ s: pooled.s, x: pooled.x, done: pooled.done }, before, "atOut keeps its last finite sample");
});

// #7923 row 7. One segment of length `span`, queried at its midpoint. valid() needs
// MIN_SAMPLES, so the earlier samples sit on s = 0 and the last pair is the segment.
// Recorded on tip 5f486952: 0.05 and 0.1 hold the earlier time; 0.2 blends.
test("timeAt holds a sample span of 0.1 and blends a longer one (#7923)", () => {
  const held = 0.3, blended = 0.3 + (10 - 0.3) * 0.5;
  const got = [0.05, 0.1, 0.2].map((span) => {
    const trace = {
      time: 10,
      t: [0, 0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 10],
      s: [0, 0, 0, 0, 0, 0, 0, span],
      x: [0, 0, 0, 0, 0, 0, 0, 0],
      _used: 1,
    };
    const { Ghost } = createHarness({ disk: { "apex26.ghost.v1": JSON.stringify({ monza: trace }) } });
    Ghost.setTrack("monza");
    return Ghost.timeAt(span / 2);
  });
  assert.deepEqual(got, [held, held, blended]);
  assert.equal(createHarness().Ghost.MIN_SAMPLE_SPAN, 0.1);
});

test("Ghost ignores non-beating laps", () => {
  const { Ghost } = createHarness();
  Ghost.setTrack("silverstone");
  Ghost.startLap();
  for (let i = 0; i < 10; i++) Ghost.record(i * 0.1, i * 10, 0);
  assert.equal(Ghost.finishLap(50.0), true);
  assert.equal(Ghost.bestTime(), 50.0);

  // Slower lap
  Ghost.startLap();
  for (let i = 0; i < 10; i++) Ghost.record(i * 0.1, i * 10, 0);
  assert.equal(Ghost.finishLap(55.0), false);
  assert.equal(Ghost.bestTime(), 50.0);

  // Faster lap
  Ghost.startLap();
  for (let i = 0; i < 10; i++) Ghost.record(i * 0.1, i * 10, 0);
  assert.equal(Ghost.finishLap(48.5), true);
  assert.equal(Ghost.bestTime(), 48.5);
});

test("Ghost clear and track switching", () => {
  const { Ghost } = createHarness();
  Ghost.setTrack("monaco");
  Ghost.startLap();
  for (let i = 0; i < 10; i++) Ghost.record(i * 0.1, i * 10, 0);
  Ghost.finishLap(40.0);
  assert.equal(Ghost.hasGhost(), true);

  Ghost.setTrack("suzuka");
  assert.equal(Ghost.hasGhost(), false);

  Ghost.setTrack("monaco");
  assert.equal(Ghost.hasGhost(), true);

  Ghost.clear("monaco");
  assert.equal(Ghost.hasGhost(), false);
});

test("finishLap meta rides with the ghost lap, survives a reload, and a slower lap keeps it", () => {
  const { Ghost } = createHarness();
  Ghost.setTrack("monza");
  const lap = (t) => { Ghost.startLap(); for (let i = 0; i < 12; i++) Ghost.record(i * t / 12, i * 100, 0); };
  lap(90);
  assert.equal(Ghost.finishLap(90, { medal: "silver", pole: 88 }), true);
  assert.equal(Ghost.medal(), "silver");
  assert.equal(Ghost.meta().pole, 88);
  lap(95);
  assert.equal(Ghost.finishLap(95, { medal: "bronze" }), false);
  assert.equal(Ghost.medal(), "silver", "a slower lap does not overwrite the medal");
  Ghost.setTrack("spa");
  assert.equal(Ghost.medal(), null);
  assert.equal(Ghost.meta(), null);
  Ghost.setTrack("monza");
  assert.equal(Ghost.medal(), "silver", "persisted beside the lap");
  lap(85);
  assert.equal(Ghost.finishLap(85), true);
  assert.equal(Ghost.medal(), null, "a lap saved without meta carries none");
});

test("a ghost store that is not a plain object starts empty and still saves", () => {
  // `JSON.parse(raw) || {}` accepted "5", "true" and "[]" (all truthy),
  // memoised them, and every later `store[id] = snap` threw (primitive) or
  // grew a stray array property for the rest of the session.
  for (const raw of ['"5"', "[]", "true"]) {
    const { Ghost, store } = createHarness();
    store.setItem("apex26.ghost.v1", raw);
    Ghost.setTrack("monza");
    assert.equal(Ghost.hasGhost(), false, `${raw}: no ghost from a corrupt store`);
    Ghost.startLap();
    for (let i = 0; i < 12; i++) Ghost.record(i * 90 / 12, i * 100, 0);
    assert.equal(Ghost.finishLap(90), true, `${raw}: the lap still becomes the ghost`);
    const saved = JSON.parse(store.getItem("apex26.ghost.v1"));
    assert.equal(Array.isArray(saved), false, `${raw}: the corrupt value is replaced by an object`);
    assert.equal(typeof saved, "object");
    assert.equal(saved.monza.time, 90, `${raw}: the ghost lap was written`);
  }
});

test("ghost persistence is capped by UTF-8 bytes and evicts the least-recently-used context", () => {
  const { Ghost, store, GameStore } = createHarness();
  const save = (id, context, marker) => {
    Ghost.setTrack(id, context);
    Ghost.startLap();
    for (let i = 0; i < 500; i++) Ghost.record(i * 0.1, i * 10, marker);
    assert.equal(Ghost.finishLap(1000 + marker), true);
  };

  for (let i = 0; i < 149; i++) save("track-" + i, "setup-" + i, i);
  const before = JSON.parse(store.getItem("apex26.ghost.v1"));
  const byUse = Object.keys(before).sort((a, b) => before[a]._used - before[b]._used);
  const touched = byUse[0];
  const nextOldest = byUse[1];
  const match = touched.match(/^v2:track-(\d+):setup-(\d+)$/);
  assert.ok(match, "the oldest stored context has the expected key shape");
  Ghost.setTrack("track-" + match[1], "setup-" + match[2]);
  save("track-149", "setup-149", 149);

  const raw = store.getItem("apex26.ghost.v1");
  assert.ok(Buffer.byteLength(raw, "utf8") <= 512 * 1024, "the complete stored blob stays within its byte budget");
  const saved = JSON.parse(raw);
  assert.ok(Object.keys(saved).length < 150, "old contexts are evicted once the budget is reached");
  assert.ok(saved[touched], "reading an old context refreshes its LRU position");
  assert.equal(saved[nextOldest], undefined, "the untouched least-recently-used context is evicted first");
  assert.ok(saved["v2:track-149:setup-149"], "the newest context remains");
  // #13723: the write reuses trimStore's JSON; after eviction it must still be the cached store's bytes.
  assert.equal(JSON.stringify(GameStore.store.get("ghost.v1")), raw, "disk holds exactly the evicted store");
});

test("ghost quota failures flow through GameStore persistence health", () => {
  const { Ghost, GameStore } = createHarness({ failWrites: true });
  Ghost.setTrack("monza");
  Ghost.startLap();
  for (let i = 0; i < 12; i++) Ghost.record(i * 0.1, i * 10, 0);
  assert.equal(Ghost.finishLap(40), true, "the current session still keeps the personal best");
  assert.equal(GameStore.store.broken, "QuotaExceededError", "persistState can report the failed ghost write");
});

test("circuit browsing checks the ghost store byte budget once per loaded store", () => {
  let checks = 0;
  class CountingEncoder extends TextEncoder {
    encode(value) { checks++; return super.encode(value); }
  }
  // One stored entry: each budget check encodes it once (empty punctuation needs no encoder).
  const one = (time) => JSON.stringify({ imola: { time, t: [0, 1, 2, 3, 4, 5, 6, 7], s: [0, 1, 2, 3, 4, 5, 6, 7], x: [0, 0, 0, 0, 0, 0, 0, 0] } });
  const h = createHarness({ TextEncoder: CountingEncoder, disk: { "apex26.ghost.v1": one(80) } });
  for (const circuit of ["spa", "monza", "silverstone"]) {
    h.Ghost.setTrack(circuit);
    h.flushMicrotasks();
  }
  assert.equal(checks, 1);
  h.store.setItem("apex26.ghost.v1", one(79));
  h.GameStore.store.onForeignWrite({ key: "apex26.ghost.v1" });
  h.Ghost.setTrack("spa");
  h.flushMicrotasks();
  assert.equal(checks, 2, "a replacement from another tab gets a new budget check");
});

test("loading an inherited over-budget store trims it before other saves compete for quota", () => {
  const inherited = {};
  for (let n = 0; n < 100; n++) {
    inherited["v2:track-" + n + ":setup-" + n] = {
      time: 100 + n,
      t: Array.from({ length: 500 }, (_, i) => i * 0.1),
      s: Array.from({ length: 500 }, (_, i) => i * 10),
      x: Array(500).fill(n),
      _used: n,
    };
  }
  for (const foreign of [false, true]) {
    const key = "apex26.ghost.v1";
    const json = JSON.stringify(inherited);
    const { Ghost, GameStore, store, flushMicrotasks } = createHarness({ disk: foreign ? {} : { [key]: json } });
    Ghost.setTrack("track-0");
    Ghost.setTrack("track-0", "setup-0");
    if (foreign) {
      flushMicrotasks();
      store.setItem(key, json);
      GameStore.store.onForeignWrite({ key });
    }
    flushMicrotasks();
    const raw = store.getItem(key);
    assert.ok(Buffer.byteLength(raw, "utf8") <= 512 * 1024);
    assert.ok(JSON.parse(raw)["v2:track-0:setup-0"], "the active rival survives local and foreign budget repair");
  }
});

// #13695 R1: the budget repair sized the whole store with JSON.stringify up to
// three times plus once per thinning pass. Per-entry sizes are cached, so one
// over-budget repair encodes each entry about once, and the result is unchanged.
test("an over-budget repair encodes each stored entry about once (#13695)", () => {
  let encoded = 0;
  class ByteCountingEncoder extends TextEncoder {
    encode(value) { const out = super.encode(value); encoded += out.byteLength; return out; }
  }
  const inherited = {};
  for (let n = 0; n < 100; n++) {
    inherited["v2:track-" + n + ":setup-" + n] = {
      time: 100 + n,
      t: Array.from({ length: 500 }, (_, i) => i * 0.1),
      s: Array.from({ length: 500 }, (_, i) => i * 10),
      x: Array(500).fill(n),
      _used: n,
    };
  }
  const json = JSON.stringify(inherited);
  assert.ok(Buffer.byteLength(json) > 512 * 1024, "the fixture starts over budget");
  const key = "apex26.ghost.v1";
  const { Ghost, store, flushMicrotasks } = createHarness({ TextEncoder: ByteCountingEncoder, disk: { [key]: json } });
  Ghost.setTrack("track-99", "setup-99");
  encoded = 0;
  flushMicrotasks();
  const raw = store.getItem(key);
  assert.ok(Buffer.byteLength(raw) <= 512 * 1024, "the repaired blob fits the budget");
  const saved = JSON.parse(raw);
  assert.ok(saved["v2:track-99:setup-99"], "the most recently used entry survives");
  assert.equal(saved["v2:track-0:setup-0"], undefined, "the least recently used entry is evicted");
  assert.ok(encoded < 1.2 * Buffer.byteLength(json), `encoded ${encoded} bytes for a ${Buffer.byteLength(json)}-byte store; a full-store stringify per step would be >= 2x`);
});

test("one oversized valid trace is thinned to fit instead of evicting its own personal best", () => {
  // A 4000 s trace can no longer be RECORDED (MAX_LAP_S drops it), but one saved
  // before that cap still sits on disk: the budget repair thins it, never evicts it.
  const n = 40_000, big = { time: 5000, t: [], s: [], x: [], _used: 1 };
  for (let i = 0; i < n; i++) { big.t.push(Math.round(i * 0.1 * 1000) / 1000); big.s.push(i * 10); big.x.push(i % 7); }
  const { Ghost, store, flushMicrotasks, GameStore } = createHarness({ disk: { "apex26.ghost.v1": JSON.stringify({ endurance: big }) } });
  Ghost.setTrack("endurance");
  flushMicrotasks();
  assert.equal(Ghost.bestTime(), 5000);

  const raw = store.getItem("apex26.ghost.v1");
  assert.ok(Buffer.byteLength(raw, "utf8") <= 512 * 1024, "the single trace respects the total budget");
  const saved = JSON.parse(raw).endurance;
  assert.ok(saved, "the newest personal best remains durable");
  assert.ok(saved.t.length >= 8 && saved.t.length < 40_000, "samples are thinned but remain a valid trace");
  assert.equal(saved.t[0], 0);
  assert.equal(saved.t.at(-1), 3999.9, "the finish sample survives thinning");
  assert.equal(saved.t.length, saved.s.length);
  assert.equal(saved.t.length, saved.x.length);
  assert.equal(JSON.stringify(GameStore.store.get("ghost.v1")), raw, "the thinned JSON handed to the write matches the store (#13723)");
});

test("an invalid selected entry is discarded before valid ghosts during budget repair", () => {
  const inherited = {
    broken: { time: 10, t: [], s: [], x: [], pad: "x".repeat(600_000), _used: Number.MAX_SAFE_INTEGER },
    sound: { time: 10, t: [0, 1, 2, 3, 4, 5, 6, 7], s: [0, 1, 2, 3, 4, 5, 6, 7],
      x: [0, 0, 0, 0, 0, 0, 0, 0], _used: 1 },
  };
  const { Ghost, store, flushMicrotasks } = createHarness({
    disk: { "apex26.ghost.v1": JSON.stringify(inherited) },
  });
  Ghost.setTrack("broken");
  flushMicrotasks();
  const repaired = JSON.parse(store.getItem("apex26.ghost.v1"));
  assert.equal(repaired.broken, undefined);
  assert.ok(repaired.sound, "valid history wins space over a malformed preferred entry");
});

test("a pending PB rebases onto a foreign tab's newer ghost blob", () => {
  const trace = (time, x = 0) => ({
    time,
    t: [0, 1, 2, 3, 4, 5, 6, 7],
    s: [0, 10, 20, 30, 40, 50, 60, 70],
    x: [x, x, x, x, x, x, x, x],
    _used: 1,
  });
  const { Ghost, GameStore, store, flushTimers } = createHarness({
    disk: { "apex26.ghost.v1": JSON.stringify({ monza: trace(50) }) },
    deferWrites: true,
  });
  Ghost.setTrack("monza");
  Ghost.startLap();
  for (let i = 0; i < 12; i++) Ghost.record(i, i * 10, 0);
  assert.equal(Ghost.finishLap(40), true);

  store.setItem("apex26.ghost.v1", JSON.stringify({ monza: trace(35), spa: trace(60, 1) }));
  GameStore.store.onForeignWrite({ key: "apex26.ghost.v1" });
  assert.equal(Ghost.bestTime(), 35, "the other tab's faster same-context PB wins immediately");
  flushTimers();

  const saved = JSON.parse(store.getItem("apex26.ghost.v1"));
  assert.equal(saved.monza.time, 35, "the pending slower PB cannot overwrite the newer durable one");
  assert.equal(saved.spa.time, 60, "unrelated ghosts written by the other tab survive the local save");
});

test("a foreign site-data clear cancels pending PBs instead of recreating the ghost blob", () => {
  const { Ghost, GameStore, store, flushTimers } = createHarness({ deferWrites: true });
  Ghost.setTrack("monza");
  Ghost.startLap();
  for (let i = 0; i < 12; i++) Ghost.record(i, i * 10, 0);
  Ghost.finishLap(40);

  store.clear();
  GameStore.store.onForeignWrite({ key: null });
  assert.equal(Ghost.hasGhost(), false);
  flushTimers();
  assert.equal(store.getItem("apex26.ghost.v1"), null, "the cancelled callback leaves cleared storage clear");
});

test("reload keeps the faster and unrelated ghosts saved before a queued storage event", () => {
  const initial = createHarness({ deferWrites: true });
  initial.Ghost.setTrack("monza");
  initial.Ghost.startLap();
  for (let i = 0; i < 12; i++) initial.Ghost.record(i, i * 10, 0);
  assert.equal(initial.Ghost.finishLap(40), true);

  const other = createHarness();
  for (const [track, time] of [["monza", 35], ["spa", 60]]) {
    other.Ghost.setTrack(track);
    other.Ghost.startLap();
    for (let i = 0; i < 12; i++) other.Ghost.record(i, i * 10, 0);
    assert.equal(other.Ghost.finishLap(time), true);
  }
  initial.store.setItem("apex26.ghost.v1", other.store.getItem("apex26.ghost.v1"));
  // Reload runs the flush while this document's storage event is still queued.
  initial.Ghost.flush();

  const { Ghost } = createHarness({ disk: Object.fromEntries(initial.disk) });
  Ghost.setTrack("monza");
  assert.equal(Ghost.bestTime(), 35);
  Ghost.setTrack("spa");
  assert.equal(Ghost.bestTime(), 60);
});

test("clearing one ghost cancels its pending PB before a foreign merge", () => {
  const trace = { time: 60, t: [0, 1, 2, 3, 4, 5, 6, 7], s: [0, 10, 20, 30, 40, 50, 60, 70],
    x: [0, 0, 0, 0, 0, 0, 0, 0], _used: 1 };
  const { Ghost, GameStore, store, flushTimers } = createHarness({ deferWrites: true });
  Ghost.setTrack("monza");
  Ghost.startLap();
  for (let i = 0; i < 12; i++) Ghost.record(i, i * 10, 0);
  Ghost.finishLap(40);
  Ghost.clear("monza");

  store.setItem("apex26.ghost.v1", JSON.stringify({ spa: trace }));
  GameStore.store.onForeignWrite({ key: "apex26.ghost.v1" });
  flushTimers();
  const saved = JSON.parse(store.getItem("apex26.ghost.v1"));
  assert.equal(saved.monza, undefined, "the cleared pending PB is not merged back");
  assert.equal(saved.spa.time, 60);
});

test("clearing a track removes every context and pending write without prefix collisions", () => {
  const h = createHarness({ deferWrites: true });
  const save = (track, context, time) => {
    h.Ghost.setTrack(track, context);
    h.Ghost.startLap();
    for (let i = 0; i < 12; i++) h.Ghost.record(i, i * 10, 0);
    assert.equal(h.Ghost.finishLap(time), true);
  };
  save("custom-a", "ctx1", 41);
  save("custom-a", "ctx2", 40);
  save("custom-a-long", "ctx1", 39);

  h.Ghost.clear("custom-a");
  assert.equal(h.Ghost.hasGhost(), true, "the selected prefix-collision track stays active");
  h.flushTimers();

  const saved = JSON.parse(h.store.getItem("apex26.ghost.v1"));
  assert.equal(saved["v2:custom-a:ctx1"], undefined);
  assert.equal(saved["v2:custom-a:ctx2"], undefined);
  assert.equal(saved["v2:custom-a-long:ctx1"].time, 39,
    "another track and its pending write survive track-wide cleanup");
});

test("clearing an exact context key preserves sibling contexts and clears the selected ghost", () => {
  const h = createHarness();
  const save = (context, time) => {
    h.Ghost.setTrack("monza", context);
    h.Ghost.startLap();
    for (let i = 0; i < 12; i++) h.Ghost.record(i, i * 10, 0);
    assert.equal(h.Ghost.finishLap(time), true);
  };
  save("wet", 42);
  save("dry", 40);
  h.Ghost.clear("v2:monza:dry");
  assert.equal(h.Ghost.hasGhost(), false);

  const saved = JSON.parse(h.store.getItem("apex26.ghost.v1"));
  assert.equal(saved["v2:monza:dry"], undefined);
  assert.equal(saved["v2:monza:wet"].time, 42);
});

// #12459 H5: clear(id) called id.startsWith on any non-null id, so a number threw.
test("clear() with a non-string id throws nothing and changes no store (#12459 H5)", () => {
  const h = createHarness({ deferWrites: true });
  h.Ghost.setTrack("monza", "dry");
  recordLap(h.Ghost, 42);
  h.Ghost.flush();
  recordLap(h.Ghost, 40);   // a pending, faster PB
  const disk = JSON.stringify([...h.disk]);
  for (const id of [5, {}, true]) assert.equal(h.Ghost.clear(id), false, String(id));
  assert.equal(JSON.stringify([...h.disk]), disk, "nothing written");
  assert.equal(h.Ghost.bestTime(), 40, "the selected ghost stays");
  h.Ghost.flush();
  const cold = createHarness({ disk: Object.fromEntries(h.disk) });
  cold.Ghost.setTrack("monza", "dry");
  assert.equal(cold.Ghost.bestTime(), 40, "the pending save survived");
});

test("refused ghost deletion preserves the disk PB and a faster pending lap until retry", () => {
  for (const id of ["monza", "v2:monza:dry", null]) {
    const opts = { deferWrites: true };
    const h = createHarness(opts);
    const coldBest = () => {
      const cold = createHarness({ disk: Object.fromEntries(h.disk) });
      cold.Ghost.setTrack("monza", "dry");
      return cold.Ghost.bestTime();
    };
    h.Ghost.setTrack("monza", "dry");
    recordLap(h.Ghost, 42);
    h.Ghost.flush();
    recordLap(h.Ghost, 40);
    opts.failWrites = true;
    assert.equal(h.Ghost.clear(id), false);
    assert.equal(h.Ghost.bestTime(), 40, "the pending PB is still playable");
    assert.equal(coldBest(), 42, "the prior durable PB survives reload");
    opts.failWrites = false;
    h.Ghost.flush();
    assert.equal(coldBest(), 40, "the refused clear preserved the pending save");
    assert.equal(h.Ghost.clear(id), true);
    h.flushTimers();
    assert.equal(h.Ghost.hasGhost(), false);
    assert.equal(coldBest(), Infinity, "retry commits the clear through reload");
  }
});

function recordLap(Ghost, time) {
  Ghost.startLap();
  for (let i = 0; i < 10; i++) Ghost.record(i * 0.1, i * 20, i * 0.2);
  return Ghost.finishLap(time);
}
const ghostOnDisk = (h) => { for (const k of h.disk.keys()) if (/ghost/i.test(k)) return true; return false; };

test("refused idle and off-race saves remain retryable on a later ordinary flush", () => {
  for (const first of ["idle", "flush", "timer"]) {
    const opts = { idle: first !== "timer", deferWrites: first === "timer", failWrites: true };
    const h = createHarness(opts);
    h.Ghost.setTrack("monza");
    recordLap(h.Ghost, 1);
    if (first === "idle") h.runIdle(40);
    else if (first === "timer") h.flushTimers();
    else h.Ghost.flush();
    h.Ghost.flush();
    assert.equal(ghostOnDisk(h), false, `${first}: repeated refusals keep the PB in memory`);
    assert.equal(h.Ghost.bestTime(), 1);
    assert.equal(h.GameStore.store.failedKeys()[0].key, "ghost.v1");

    opts.failWrites = false;
    h.Ghost.flush();
    const reloaded = createHarness({ disk: Object.fromEntries(h.disk) }).Ghost;
    reloaded.setTrack("monza");
    assert.equal(reloaded.bestTime(), 1, `${first}: ordinary flush persists after recovery`);
    assert.equal(h.GameStore.store.failedKeys().length, 0);
  }
});

test("manual SAVE RETRY persists a refused pose PB and leaves ordinary flush safe", () => {
  const opts = { idle: true, failWrites: true };
  const h = createHarness(opts);
  h.Ghost.setTrack("monza"); recordLap(h.Ghost, 1); h.Ghost.flush();
  opts.failWrites = false;
  assert.equal(h.GameStore.store.retryFailed().durable, true);
  assert.equal(JSON.parse(h.store.getItem("apex26.ghost.v1")).monza.time, 1);
  h.Ghost.flush(); h.runIdle(40);
  assert.equal(JSON.parse(h.store.getItem("apex26.ghost.v1")).monza.time, 1);
});

test("failed pose retries honor supersede, exact clear and foreign faster or clear controls", () => {
  for (const control of ["supersede", "clear", "foreign-faster", "foreign-clear"]) {
    const opts = { idle: true, failWrites: true };
    const h = createHarness(opts);
    h.Ghost.setTrack("monza", "dry"); recordLap(h.Ghost, 2); h.runIdle(40);
    opts.failWrites = false;
    if (control === "supersede") recordLap(h.Ghost, 1);
    if (control === "clear") h.Ghost.clear("v2:monza:dry");
    if (control === "foreign-faster") {
      const fast = h.Ghost.snapshot(); fast.time = 1;
      h.store.setItem("apex26.ghost.v1", JSON.stringify({ "v2:monza:dry": fast }));
      h.GameStore.store.onForeignWrite({ key: "apex26.ghost.v1" });
    }
    if (control === "foreign-clear") {
      h.store.clear(); h.GameStore.store.onForeignWrite({ key: null });
    }
    h.Ghost.flush(); h.runIdle(40); h.Ghost.flush();
    const saved = JSON.parse(h.store.getItem("apex26.ghost.v1") || "{}");
    assert.equal(saved["v2:monza:dry"]?.time,
      control === "supersede" || control === "foreign-faster" ? 1 : undefined, control);
  }
});

test("a new record is written in a LONG idle slot only, never a short mid-race one", () => {
  const h = createHarness({ idle: true });
  h.Ghost.setTrack("monza");
  assert.equal(recordLap(h.Ghost, 1.0), true);
  assert.equal(h.Ghost.bestTime(), 1.0, "visible at once, before the write");
  assert.equal(ghostOnDisk(h), false);
  h.runIdle(8);                                  // a frame's idle tail: too short
  assert.equal(ghostOnDisk(h), false, "no 5-30 ms store write inside an 8 ms slot");
  assert.equal(h.idleQueued(), 1, "re-queued for a longer slot");
  h.runIdle(40);                                 // pause / menu / results
  assert.equal(ghostOnDisk(h), true);
  assert.equal(h.idleQueued(), 0);
});

test("a record waits for a long idle slot, but not forever: a 60 Hz loop never offers one", () => {
  const clock = { t: 1000 };
  const h = createHarness({ idle: true, clock });
  h.Ghost.setTrack("monza");
  recordLap(h.Ghost, 1.0);
  for (let i = 0; i < 50; i++) { clock.t += 16; h.runIdle(8); }
  assert.equal(ghostOnDisk(h), false, "still preferring a long slot");
  clock.t += 6000;
  h.runIdle(8);
  assert.equal(ghostOnDisk(h), true, "the PB only ever lived in memory");
});

test("a record still pending when the page goes away is flushed on pagehide", () => {
  const h = createHarness({ idle: true });
  h.Ghost.setTrack("monza");
  recordLap(h.Ghost, 1.0);
  h.runIdle(8);
  assert.equal(ghostOnDisk(h), false);
  h.fire("pagehide");
  assert.equal(ghostOnDisk(h), true, "the new ghost must not die with the tab");
});

test("the render loop never leaves a long idle slot: flush() and a HIDDEN tab write the record", () => {
  // requestAnimationFrame runs on menus too, so idle tails stay < 16 ms and the
  // 25 ms slot the deferred write waits for never comes while the game is open.
  const h = createHarness({ idle: true });
  h.Ghost.setTrack("monza");
  recordLap(h.Ghost, 1.0);
  for (let i = 0; i < 50; i++) h.runIdle(8);
  assert.equal(ghostOnDisk(h), false, "fifty frames of short idle tails: still pending");
  h.Ghost.flush();                               // pause / results / quit (js/game.js)
  assert.equal(ghostOnDisk(h), true, "the game's off-race moments write it");

  const h2 = createHarness({ idle: true });
  h2.Ghost.setTrack("monza");
  recordLap(h2.Ghost, 1.0);
  h2.runIdle(8);
  h2.hide();                                     // a phone swiping the app away fires this, not pagehide
  assert.equal(ghostOnDisk(h2), true, "a hidden tab writes the record before it can be killed");
});

test("game.js flushes the ghost at its off-race moments", () => {
  const game = readFileSync(join(ROOT, "js", "game.js"), "utf8");
  assert.match(symbolSource("function endRace(forcedOrder, quitting)"), /Ghost\.flush\(\);/);
  const quit = symbolSource("function quitToMenu()");
  assert.match(quit, /pendingFinishQuit = false;\s*clearRaceEntrySoften\(\);\s*Ghost\.flush\(\);/, "normal quit teardown flushes after finish settlement");
  assert.match(game, /if \(p\) \{ Ghost\.flush\(\);/, "pause writes it too");
});

test("a same-circuit rebuild does not re-key the ghost (sameCircuit reads the id from BEFORE the reset)", () => {
  // loadTrack nulls builtTrackId before the build (a throwing build must not
  // leave the old id claiming a freed world), so comparing against it made
  // sameCircuit always false and a day<->dark TIME preview dropped the lap.
  const src = readFileSync(join(ROOT, "js/game.js"), "utf8");
  const body = src.slice(src.indexOf("function _loadTrackBody("));
  const a = body.indexOf("const prevTrackId = built ? builtPrevId : builtTrackId;");
  const b = body.indexOf("track = null; builtTrackId = null;");
  assert.ok(a > 0 && a < b, "prevTrackId is captured before the reset");
  // ...and the stepped build (loadTrackStepped) captures it before ITS reset, for _loadTrackBody's builtPrevId.
  const st = src.slice(src.indexOf("async function loadTrackStepped("), src.indexOf("function loadTrack(idx)"));
  assert.ok(st.indexOf("prevId = builtTrackId;") > 0 && st.indexOf("prevId = builtTrackId;") < st.indexOf("dropTrackWorld();"), "the stepped build captures it before its own reset");
  assert.match(src, /function dropTrackWorld\(\) \{[\s\S]{0,200}track = null; builtTrackId = null;/, "…which is dropTrackWorld's");
  assert.match(st, /_loadTrackBody\(idx, def, built, prevId, \{ sessionDark, wantSlots \}\);/);
  assert.match(src, /const sameCircuit = prevTrackId === def\.id;/);
});

test("Ghost.record drops non-finite samples so a NaN frame cannot become the best lap (live debugger hunt C1)", () => {
  const { Ghost } = createHarness();
  Ghost.setTrack("monza");
  Ghost.startLap();
  for (let i = 0; i < 12; i++) {
    // frame 5 carries NaN in each channel in turn
    Ghost.record(i === 5 ? NaN : i * 0.1, i === 6 ? NaN : i * 20, i === 7 ? NaN : 0);
  }
  assert.equal(Ghost.finishLap(1.2), true);
  const g = Ghost.snapshot();
  assert.ok(g.t.length >= 8, "the finite frames are kept");
  assert.ok([...g.t, ...g.s, ...g.x].every(Number.isFinite), "no NaN reaches the stored trace");
  assert.ok(Number.isFinite(Ghost.at(0.55).s), "playback lookup stays finite");
});

test("Ghost.finishLap refuses a trace that fails validation", () => {
  const { Ghost } = createHarness();
  Ghost.setTrack("monza");
  Ghost.startLap();
  for (let i = 0; i < 10; i++) Ghost.record(i * 0.1, i * 20, 0);
  assert.equal(Ghost.finishLap(Infinity), false);
  assert.equal(Ghost.hasGhost(), false);
});

// iOS Safari has no requestIdleCallback. A 0 ms timer ran the store write in the task right behind the
// lap-line frame of a PB lap; the fallback waits as long as the idle path's cap instead.
test("without requestIdleCallback a PB write waits seconds, not for the next task", () => {
  const { Ghost, store, flushTimers, timerMs } = createHarness({ deferWrites: true });
  Ghost.setTrack("monza");
  Ghost.startLap();
  for (let i = 0; i < 12; i++) Ghost.record(i, i * 10, 0);
  Ghost.finishLap(40);
  assert.equal(timerMs.length, 1, "one deferred write");
  assert.ok(timerMs[0] >= 5000, `the write is armed ${timerMs[0]} ms out`);
  assert.equal(store.getItem("apex26.ghost.v1"), null, "nothing written on the lap-line task");
  flushTimers();
  assert.ok(store.getItem("apex26.ghost.v1"), "the timer writes the PB");
});

test("a layout revision segregates saved laps: a revision-1 ghost is not the revision-2 class's ghost", () => {
  // #5316 CIRC2-05: Kyalami flipped direction with n and total unchanged, so
  // only def.revision (the first `layout` entry, js/race/session-records.js)
  // tells the two laps apart.
  const { Ghost } = createHarness();
  const cfg = (rev) => Ghost.contextKey({ circuit: "kyalami", layout: [rev, 1120, 4480.07], physics: 1 });
  const old = cfg(1), now = cfg(2);
  assert.notEqual(old, now);
  assert.equal(Ghost.layoutRevision(old), 1);
  assert.equal(Ghost.layoutRevision(now), 2);
  assert.equal(Ghost.layoutRevision(null), 1, "a legacy row with no class was driven on revision 1");
  assert.equal(Ghost.layoutRevision("not json"), 1);
  Ghost.setTrack("kyalami", old);
  Ghost.startLap();
  for (let i = 0; i <= 40; i++) Ghost.record(i, i * 10, 0);
  Ghost.finishLap(40);
  assert.equal(Ghost.hasGhost(), true);
  Ghost.setTrack("kyalami", now);
  assert.equal(Ghost.hasGhost(), false, "the clockwise lap is not offered on the anticlockwise layout");
  Ghost.setTrack("kyalami", old);
  assert.equal(Ghost.hasGhost(), true, "and it is still stored, untouched");
});

// #13723: trimStore already serialised the store; the write reuses that JSON instead of a second full stringify.
test("a PB save serialises its own lap, never the other circuits' (#13723, #15620 A2)", () => {
  const seen = [], parsed = [];
  const json = { parse: (t) => { parsed.push(t); return JSON.parse(t); }, stringify: (...a) => { const out = JSON.stringify(...a); seen.push(out); return out; } };
  const key = "apex26.ghost.v1", t = Array.from({ length: 400 }, (_, i) => i / 20);
  const other = (n) => ({ time: 90 + n, t, s: t.map((v) => v * 60), x: t.map(() => n), _used: n });
  const disk = { [key]: JSON.stringify({ spa: other(1), imola: other(2), 'a "b" é': other(3) }) };
  const h = createHarness({ json, disk });
  h.Ghost.setTrack("monza"); h.flushMicrotasks();   // the budget check at load reads each entry once
  for (const lap of [2.0, 1.0]) {
    seen.length = parsed.length = 0;
    assert.equal(recordLap(h.Ghost, lap), true);
    h.flushMicrotasks();
    const raw = h.disk.get(key), saved = JSON.parse(raw);
    assert.equal(saved.monza.time, lap);
    assert.equal(raw, JSON.stringify(saved), "the joined text is what JSON.stringify writes");
    assert.deepEqual(Object.keys(saved), ["spa", "imola", 'a "b" é', "monza"]);
    assert.equal(parsed.length, 0, "an unchanged store is not parsed again");
    const big = seen.filter((s) => s && s.length > 5000);
    assert.equal(big.length, 0, `no other circuit is serialised again (${big.length} long texts)`);
  }
  // Another tab's write is still read back before ours lands on top.
  const foreign = JSON.parse(h.disk.get(key)); foreign.suzuka = other(4); h.disk.set(key, JSON.stringify(foreign));
  assert.equal(recordLap(h.Ghost, 0.9), true); h.flushMicrotasks();
  const last = JSON.parse(h.disk.get(key));
  assert.equal(last.suzuka.time, 94); assert.equal(last.monza.time, 0.9);
});

test("a foreign lap written before our first read of the disk survives a cached store.get (#15620 A2)", () => {
  const key = "apex26.ghost.v1", h = createHarness();
  const lap = (time) => ({ time, t: [0, 1, 2, 3, 4, 5, 6, 7], s: [0, 1, 2, 3, 4, 5, 6, 7], x: Array(8).fill(0), _used: 1 });
  h.disk.set(key, JSON.stringify({ spa: lap(80) }));
  h.GameStore.store.get("ghost.v1", null);   // another reader fills GameStore's cache
  h.disk.set(key, JSON.stringify({ spa: lap(80), suzuka: lap(90) }));   // the other tab writes; its event is still queued
  h.Ghost.setTrack("monza");
  assert.equal(recordLap(h.Ghost, 1.0), true); h.flushMicrotasks();
  assert.deepEqual(Object.keys(JSON.parse(h.disk.get(key))).sort(), ["monza", "spa", "suzuka"]);
});
