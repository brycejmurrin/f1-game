/* phone-recorder.test.mjs — PhoneRecorder sampler, serializer and SHARE/COPY, in a VM.
 *
 * Contract: nothing runs until start(); facts are captured once; samples land on
 * the 2 min timer and every 2048 frames; the file is valid JSON with a schema
 * tag; a long soak is capped; SHARE prefers navigator.share({files}) and falls
 * back to a download link; COPY falls back to a textarea; the live readers
 * never throw without the game and never touch the GPU timer.
 *
 * Run: node --test tests/unit/phone-recorder.test.mjs   (npm run test:tooling-fast)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";
const SRC = readFileSync(join(ROOT, "js/perf/phone-recorder.js"), "utf8");
const SPANS = readFileSync(join(ROOT, "js/perf/spans.js"), "utf8");
const RATE_SRC = readFileSync(join(ROOT, "js/perf/render-rate.js"), "utf8");

function renderRate(mode) {
  const R = vm.runInNewContext(RATE_SRC + ';RenderRate', { localStorage: { getItem: () => mode } }, { filename: absSrc("js/perf/render-rate.js") });
  R.init({ isMobile: true });
  return R;
}

const perfR2 = (n) => (n != null && Number.isFinite(+n) ? Math.round(+n * 100) / 100 : null);
const perfPct = (sorted, q) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))] : null);
const perfSafe = (fn, d) => { try { const v = fn(); return v === undefined ? d : v; } catch (_) { return d; } };
const perfMedian = vm.runInNewContext(SPANS + ";PerfSpans.median", { performance: { now: () => 0 } }, { filename: absSrc("js/perf/spans.js") });

function load(extra) {
  const { PerfSpans: perfStub, ...rest } = extra || {};
  const sandbox = Object.assign({ Math, JSON, Object, Array, String, Number, Date, Promise, Blob, File, Map, isFinite, setTimeout }, rest);
  sandbox.globalThis = sandbox;
  sandbox.__perfSpansStub = Object.assign({ r2: perfR2, pct: perfPct, median: perfMedian, safe: perfSafe,
    rawStore: (k) => ({ get: () => perfSafe(() => sandbox.localStorage.getItem(k), null), set: (t) => perfSafe(() => { sandbox.localStorage.setItem(k, t); return true; }, false),
      del: () => perfSafe(() => { sandbox.localStorage.removeItem(k); return true; }, false) }) }, perfStub || {});
  vm.runInNewContext("const PerfSpans = __perfSpansStub;", sandbox, { filename: "vm-snippet:perf-spans-stub" });
  return vm.runInNewContext(SRC + "\n;PhoneRecorder", sandbox, { filename: absSrc("js/perf/phone-recorder.js") });
}

function fakeEnv() {
  const e = { t: 1000, facts: 0, samples: 0, saved: [] };
  e.env = {
    now: () => e.t, wall: () => Date.UTC(2026, 9, 17, 10, 30, 0) + e.t,
    facts: () => { e.facts++; return { ua: "test", dpr: 3 }; },
    sample: () => { e.samples++; return { frame: { p50: 16.7, p95: 20, p99: 30 }, renderScale: 1, tier: 0 }; },
    save: (txt) => e.saved.push(txt), load: () => e.saved[e.saved.length - 1] || null,
  };
  return e;
}

test("nothing runs until start()", () => {
  const PR = load();
  const f = fakeEnv();
  const r = PR.create(f.env);
  r.frame(1000); r.frame(1016);
  assert.equal(r.isOn(), false);
  assert.equal(f.facts + f.samples, 0);
  assert.equal(r.serialize(), "");
});

test("start captures facts once, then samples on 2048 frames and on the 2 min timer", () => {
  const PR = load();
  const f = fakeEnv();
  const r = PR.create(f.env);
  assert.equal(r.start(), true);
  assert.equal(r.start(), false);
  assert.equal(f.facts, 1);
  let t = f.t;
  for (let i = 0; i < PR.WINDOW_FRAMES; i++) { t += 16.7; f.t = t; r.frame(t); }
  const rec = r.record();
  assert.deepEqual(JSON.parse(JSON.stringify(rec.samples.map((s) => s.trigger))), ["start", "window"]);
  assert.equal(rec.cadence.frames, PR.CADENCE_FRAMES);
  assert.ok(rec.cadence.hz > 59 && rec.cadence.hz < 60.5, "60 Hz cadence: " + rec.cadence.hz);
  f.t += PR.SAMPLE_MS; r.frame(f.t);
  assert.equal(rec.samples[rec.samples.length - 1].trigger, "timer");
  assert.equal(f.facts, 1, "facts are captured once per recording");
  r.stop();
  assert.equal(rec.samples[rec.samples.length - 1].trigger, "stop");
  assert.ok(rec.endedAt && rec.durationMin > 1.9);
});

// PerfGov.tick() keeps drawn frames only, as this stand-in does; both 100 ms gaps end on a skipped draw.
test("a stall that ends on a skipped draw is in the recorded intervals (#15256)", () => {
  const PerfGov = { ring: [], tick(ms, drawn) { if (drawn) this.ring.push(ms); }, frameStats() {
    const a = this.ring.slice().sort((x, y) => x - y); return { frames: a.length, p99: a.at(-1), maxMs: a.at(-1), droppedSimS: 0 }; } };
  const PR = load({ PerfGov }), f = fakeEnv();
  f.env.sample = PR.liveEnv().sample;
  const r = PR.create(f.env); r.start(); r.frame(f.t);
  for (let i = 1; i <= 200; i++) {
    const ms = i === 60 || i === 140 ? 100 : 10;
    f.t += ms; PerfGov.tick(ms, i % 2 === 1); r.frame(f.t);
  }
  r.stop();
  assert.equal(PerfGov.frameStats().maxMs, 10, "the premise: drawn-only history misses both stalls");
  const { frame } = JSON.parse(r.serialize()).samples.at(-1);
  assert.deepEqual(frame, { droppedSimS: 0, metric: "raf-interval", frames: 200, p50: 10, p95: 10, p99: 10, max: 100 });
});

test("the interval ring keeps the newest window, empties on start(), and never allocates per frame", () => {
  let made = 0;
  const PR = load({ Float64Array: class extends Float64Array { constructor(...a) { super(...a); made++; } } }), f = fakeEnv();
  const r = PR.create(f.env);
  const run = (n, ms) => { for (let i = 0; i < n; i++) { f.t += ms; r.frame(f.t); } };
  r.start(); r.frame(f.t); run(1, 500); run(100, 10);
  const before = made; run(PR.WINDOW_FRAMES - 200, 10);
  assert.equal(made, before, "no typed array per frame");
  assert.equal(r.sample("mid").frame.max, 500);
  run(200, 10);
  const full = r.sample("full").frame;
  assert.equal(full.frames, PR.WINDOW_FRAMES);
  assert.equal(full.max, 10, "the oldest interval fell out of the window");
  r.stop(); r.start();
  assert.equal(r.record().samples[0].frame.frames, 0);
  assert.equal(r.record().samples[0].frame.max, null);
});

test("time with the page hidden is not recorded as a stall", () => {
  const PR = load(), f = fakeEnv(), r = PR.create(f.env);
  r.start(); r.frame(f.t);
  f.t += 10; r.frame(f.t); r.visibility("hidden");
  f.t += 60000; r.visibility("visible"); r.frame(f.t);
  f.t += 10; r.frame(f.t);
  const s = r.sample("back");
  assert.equal(s.frame.frames, 2);
  assert.equal(s.frame.max, 10);
  assert.deepEqual(Array.from(r.record().events, (e) => e.state), ["hidden", "visible"]);
});

test("the page's visibilitychange listener breaks the interval across a hidden page", () => {
  let now = 1000, raf = null, onVis = null;
  const el = () => ({ setAttribute() {} });
  const document = { visibilityState: "visible", body: { appendChild() {} }, createElement: el, getElementById: () => null, querySelector: () => null,
    addEventListener: (type, fn) => { if (type === "visibilitychange") onVis = fn; } };
  const PR = load({ document, setTimeout() {}, performance: { now: () => now }, requestAnimationFrame: (fn) => { raf = fn; return 1; },
    localStorage: { getItem: () => null, setItem() {} } });
  const frame = (ms) => { now += ms; const fn = raf; raf = null; fn(now); };
  PR.start(); frame(10); frame(10);
  document.visibilityState = "hidden"; onVis();
  now += 60000; document.visibilityState = "visible"; onVis();
  frame(10); frame(10);
  PR.stop();
  const { frame: got } = JSON.parse(PR.json()).samples.at(-1);
  assert.deepEqual([got.frames, got.max], [2, 10]);
});

test("a 30 Hz page (Low Power Mode) reads as 30 Hz", () => {
  const PR = load();
  const f = fakeEnv();
  const r = PR.create(f.env);
  r.start();
  let t = f.t;
  for (let i = 0; i < 130; i++) { t += 33.3; r.frame(t); }
  assert.ok(r.record().cadence.hz > 29 && r.record().cadence.hz < 31);
});

test("phone recordings distinguish rAF callbacks from forced render-gate rates and auto halving", () => {
  for (const [mode, hz, approvedHz] of [["off", 60, 60], ["30", 60, 30], ["45", 60, 45], ["auto", 120, 60]]) {
    const R = renderRate(mode), dt = 1000 / hz;
    for (let i = 0; i < 240; i++) { R.observe(dt); R.gate(dt / 1000, dt, false, true); }
    const PR = load(), f = fakeEnv(); f.env.renderRate = () => R.state();
    const r = PR.create(f.env); r.start();
    for (let i = 0; i < hz * 10; i++) { f.t += dt; R.observe(dt); R.gate(dt / 1000, dt, false, true); r.frame(f.t); }
    r.stop();
    const record = JSON.parse(r.serialize()), end = record.samples.at(-1);
    assert.equal(record.cadence.metric, "raf-callback");
    assert.ok(Math.abs(record.cadence.hz - hz) < 0.1);
    assert.equal(end.rafCallbacks, hz * 10);
    assert.equal(end.renderGate.metric, "render-gate-approvals");
    assert.equal(end.renderRate.mode, mode);
    assert.equal(end.renderGate.approvedHz, approvedHz);
    assert.equal(end.renderGate.drawn, approvedHz * 10);
    assert.equal(end.renderGate.skipped, (hz - approvedHz) * 10);
  }
});

test("phone recordings retain render-rate transitions and identify counter resets", () => {
  const R = renderRate("off"), PR = load(), f = fakeEnv(); f.env.renderRate = () => R.state();
  const r = PR.create(f.env); r.start();
  for (let i = 0; i < 200; i++) { f.t += 16.7; R.gate(.0167, 16.7, false, true); r.frame(f.t); }
  r.sample("before-change"); R.setMode("30");
  f.t += 16.7; r.frame(f.t);
  assert.equal(r.record().events.at(-1).kind, "render-rate");
  assert.equal(r.record().events.at(-1).mode, "30");
  R.init({ isMobile: true }); f.t += 16.7;
  const sample = r.sample("after-reset");
  assert.equal(sample.renderGate.reset, true);
  assert.equal(sample.renderGate.drawn, null); assert.equal(sample.renderGate.approvedHz, null);
});

test("frame() compares render-rate fields and builds an event only on a change (#12617)", () => {
  let stringifies = 0;
  const countingJSON = { parse: JSON.parse, stringify: (...a) => { stringifies++; return JSON.stringify(...a); } };
  const PR = load({ JSON: countingJSON }), f = fakeEnv();
  let calls = 0, mode = "auto";
  // A fresh object per call, like RenderRate.state(): identity never matches, only the fields do.
  f.env.renderRate = () => { calls++; return { mode, tier: 0, half: false, active: true, drawn: calls, skipped: 0 }; };
  const r = PR.create(f.env); r.start();
  const before = stringifies, eventsBefore = r.record().events.length;
  for (let i = 0; i < 1000; i++) {
    if (i === 300) mode = "30";
    if (i === 700) mode = "60";
    f.t += 0.01; r.frame(f.t);
  }
  assert.equal(calls - 1, 1000, "renderRate is read once per frame (plus the start sample)");
  const events = r.record().events.slice(eventsBefore).filter((e) => e.kind === "render-rate");
  assert.deepEqual(Array.from(events, (e) => e.mode), ["30", "60"], "one event per change, none on a steady rate");
  assert.equal(stringifies - before, 0, "no JSON.stringify per frame");
});

test("Device Farm rAF samplers label callback cadence and retain gate counters at forced rates", () => {
  const farm = readFileSync(join(ROOT, "tools/perf/devicefarm-iphone.mjs"), "utf8");
  const declaration = (start, end) => farm.slice(farm.indexOf(start), farm.indexOf(end, farm.indexOf(start)));
  const shared = declaration('const HITCH_JS =', '// Page-side probes.') +
    declaration('const RENDER_RATE_SAMPLE =', 'const HITCH_ARM =');
  const scripts = vm.runInNewContext(shared +
    declaration('const HITCH_ARM =', '// Best effort: Settings') +
    declaration('const SAMPLE =', 'async function tracksScenario') +
    declaration('const WIN_FOR =', 'async function sampleWin') +
    ';[HITCH_ARM, SAMPLE, WIN_FOR(20000, 3000)]', {}, { filename: "vm-snippet:devicefarm-sampler-declarations" });
  for (const [index, script] of scripts.entries()) for (const [mode, hz] of [["off", 60], ["30", 30], ["45", 45]]) {
    const R = renderRate(mode); for (let i = 0; i < 240; i++) R.gate(1 / 60, 1000 / 60, false, true);
    let next = null, now = 1000;
    const sb = { RenderRate: R, __apex: { info: () => ({ state: "race" }) }, performance: { now: () => now }, requestAnimationFrame: fn => { next = fn; } };
    sb.window = sb;
    vm.runInNewContext('(() => {' + script + '})()', sb, { filename: "vm-snippet:devicefarm-callback-sampler" });
    for (let i = 0; i < 2000 && next; i++) {
      now += 1000 / 60; R.gate(1 / 60, 1000 / 60, false, true);
      const callback = next; next = null; callback(now);
    }
    const result = sb[index === 0 ? '__dfFrames' : index === 1 ? '__dfSample' : '__dfWin'];
    assert.ok(result, 'bounded sampler completed');
    assert.equal(result.metric, 'raf-callback');
    assert.ok(Math.abs(result.callbackHz - 60) < 0.2);
    assert.equal(result.renderRate.metric, 'render-gate-approvals');
    assert.equal(result.renderRate.start.mode, mode); assert.equal(result.renderRate.end.mode, mode);
    assert.ok(Math.abs(result.renderRate.approvedHz - hz) < 0.2);
    if ('fps' in result) assert.equal(result.fps, result.callbackHz, 'deprecated alias is explicitly callback cadence');
  }
});

test("serialize is valid JSON, mirrored to storage after each sample, and re-adoptable", () => {
  const PR = load();
  const f = fakeEnv();
  const r = PR.create(f.env);
  r.start(); f.t += 60000; r.stop();
  const o = JSON.parse(r.serialize());
  assert.equal(o.schema, PR.SCHEMA);
  assert.equal(o.facts.dpr, 3);
  assert.equal(o.samples.length, 2);
  assert.equal(o.samples[1].min, 1);
  assert.equal(f.saved.length, 3, "a mirror write per sample, plus the final ended-at write");
  assert.ok(JSON.parse(f.saved[2]).endedAt);
  const r2 = PR.create(f.env);
  assert.equal(r2.adopt(f.saved[f.saved.length - 1]), true);
  assert.equal(r2.count(), 2);
  assert.equal(r2.adopt("{not json"), false);
  assert.equal(r2.adopt(JSON.stringify({ schema: PR.SCHEMA })), false);
  assert.equal(r2.count(), 2, "a malformed mirror leaves the readable recording in place");
});

// A fake device store with a slot per block, read back by a second recorder as the next boot does.
function storedEnv(blob = 1500) {
  const f = fakeEnv(), slots = new Map(), writes = [], key = (slot) => (slot == null ? "full" : slot);
  Object.assign(f.env, {
    sample: () => ({ frame: {}, blob: "x".repeat(blob) }),
    save: (txt, slot) => { slots.set(key(slot), txt); writes.push([key(slot), txt.length]); return true; },
    load: (slot) => slots.get(key(slot)) ?? null, drop: (slot) => slots.delete(key(slot)),
  });
  return { f, slots, writes, stored: () => [...slots.values()].reduce((a, t) => a + t.length, 0) };
}

test("a periodic persist writes one block, not the recording: flat from sample 10 to sample 300 (#15640)", () => {
  const PR = load(), { f, writes } = storedEnv(), r = PR.create(f.env);
  r.start();
  const size = [];
  for (let n = 1; n <= 300; n++) { f.t += 34000; const from = writes.length; r.sample("window"); size[n] = writes.slice(from).reduce((a, w) => a + w[1], 0); }
  assert.ok(writes.slice(1).every(([slot]) => slot !== "full"), "no periodic write is the whole recording");
  const block = Math.max(...size.slice(10, 19));
  assert.ok(Math.max(...size.slice(10)) <= block + 100, `largest ${Math.max(...size.slice(10))} vs one block ${block}`);
  assert.ok(r.serialize().length > 20 * block, "the premise: the recording itself is many blocks long");
});

test("a recording killed before stop() is adopted whole on the next boot, and its blocks are folded in (#15640)", () => {
  const PR = load(), { f, slots } = storedEnv(), r = PR.create(f.env);
  r.start();
  r.record().facts.webgpuF16 = true;   // lands after START's write
  for (let n = 1; n <= 30; n++) { f.t += 34000; if (n === 20) r.event("render-rate", { mode: "30" }); r.sample("window"); }
  assert.ok(slots.size > 2);
  const next = PR.create(f.env);
  assert.equal(next.adopt(f.env.load()), true);
  assert.equal(next.serialize(), r.serialize(), "every sample, event and late fact came back");
  assert.deepEqual([...slots.keys()], ["full"], "the next boot leaves one stored copy");
  const again = PR.create(f.env);
  assert.equal(again.adopt(f.env.load()), true);
  assert.equal(again.serialize(), r.serialize());
});

test("stop() leaves one whole copy, and a new recording never picks up an old one's blocks (#15640)", () => {
  const PR = load(), { f, slots } = storedEnv(), r = PR.create(f.env);
  r.start(); for (let n = 0; n < 20; n++) { f.t += 34000; r.sample("window"); }
  r.stop();
  assert.deepEqual([...slots.keys()], ["full"]);
  assert.equal(slots.get("full"), r.serialize());
  const stale = JSON.stringify(Object.assign(JSON.parse(slots.get("full")), { block: 1 }));
  f.t += 1000; r.start(); slots.set(1, stale); f.t += 34000; r.sample("window");
  const next = PR.create(f.env);
  assert.equal(next.adopt(f.env.load()), true);
  assert.equal(next.count(), 2, "START and one window; the other recording's block is ignored");
});

test("a second tab's boot mid-recording leaves no sample twice and no false gap (#15640)", () => {
  const PR = load(), { f } = storedEnv(), r = PR.create(f.env);
  r.start(); for (let n = 0; n < 12; n++) { f.t += 34000; r.sample("window"); }
  assert.equal(PR.create(f.env).adopt(f.env.load()), true);   // the other tab folds the live blocks
  for (let n = 0; n < 3; n++) { f.t += 34000; r.sample("window"); }
  const next = PR.create(f.env);
  assert.equal(next.adopt(f.env.load()), true);
  assert.deepEqual(Array.from(next.record().samples, (s) => s.n), Array.from({ length: 16 }, (_, i) => i));
  assert.equal(next.record().truncated, false);
});

test("a refused STOP write is retried smaller, so the run is not lost with its blocks (#15640)", () => {
  const PR = load(), { f, slots } = storedEnv(), r = PR.create(f.env), save = f.env.save;
  r.start(); for (let n = 0; n < 40; n++) { f.t += 34000; r.sample("window"); }
  f.env.save = (txt, slot) => (slot == null && txt.length > 40000 ? false : save(txt, slot));
  r.stop();
  const last = JSON.parse(slots.get("full"));
  assert.ok(last.endedAt);
  assert.equal(last.samples.at(-1).trigger, "stop");
  assert.equal(last.mirroredSamples, last.samples.length);
});

test("a refused write does not shrink a later one that has room (#15640)", () => {
  const PR = load(), { f, slots } = storedEnv(), r = PR.create(f.env), save = f.env.save;
  r.start(); for (let n = 0; n < 40; n++) { f.t += 34000; r.sample("window"); }
  f.env.save = () => false;
  r.attach("gpuTest", { ok: true });
  f.env.save = save;
  r.stop();
  assert.equal(slots.get("full"), r.serialize(), "every sample, not the refused write's cut");
});

test("on a full origin a refused block replaces the oldest one, so the newest samples survive a kill (#15640)", () => {
  const PR = load(), { f, slots, stored } = storedEnv(), r = PR.create(f.env), save = f.env.save;
  f.env.save = (txt, slot) => (stored() - (slots.get(slot ?? "full") || "").length + txt.length > 60000 ? false : save(txt, slot));
  r.start(); for (let n = 0; n < 60; n++) { f.t += 34000; r.sample("window"); }
  const next = PR.create(f.env);
  assert.equal(next.adopt(f.env.load()), true);
  assert.equal(next.record().samples.at(-1).n, 60);
  assert.equal(next.record().truncated, true);
});

test("a whole copy that fills the storage budget does not stop the next block (#15640)", () => {
  const PR = load(), { f, slots } = storedEnv(), r = PR.create(f.env);
  r.start(); r.attach("gpuTest", "x".repeat(600000 - r.serialize().length - 100));
  assert.ok(slots.get("full").length > 599000, "the premise: the whole copy was stored, just under the budget");
  r.sample("window");
  assert.equal(JSON.parse(slots.get(0)).samples.at(-1).n, 1);
});

test("a recording saved by a build before the blocks is adopted unchanged (#15640)", () => {
  const PR = load(), { f, slots } = storedEnv();
  const old = { schema: PR.SCHEMA, startedAt: "2026-12-01T00:00:00.000Z", endedAt: null, facts: {}, cadence: null, samples: [{ n: 0 }, { n: 1 }], events: [], truncated: false };
  slots.set("full", JSON.stringify(old));
  const r = PR.create(f.env);
  assert.equal(r.adopt(f.env.load()), true);
  assert.equal(r.serialize(), JSON.stringify(old));
});

test("the live store keeps each block under its own key and clears them at stop() (#15640)", () => {
  const m = new Map();
  const localStorage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) };
  const PR = load({ localStorage }), r = PR.create(PR.liveEnv());
  r.start(); r.sample("window");
  assert.deepEqual([...m.keys()], ["apex26.phoneRec", "apex26.phoneRec.0"]);
  const next = PR.create(PR.liveEnv());
  assert.equal(next.adopt(PR.liveEnv().load()), true);
  assert.equal(next.count(), 2);
  r.stop();
  assert.deepEqual([...m.keys()], ["apex26.phoneRec"]);
});

test("a long soak is capped, not unbounded", () => {
  const PR = load();
  const f = fakeEnv();
  const r = PR.create(f.env);
  r.start();
  for (let i = 0; i < PR.MAX_SAMPLES + 20; i++) r.sample("timer");
  assert.equal(r.record().samples.length, PR.MAX_SAMPLES);
  assert.equal(r.record().truncated, true);
});

test("numericLeaves keeps numbers and booleans, flattens one level, drops strings", () => {
  const PR = load();
  const o = PR.numericLeaves({ a: 1.234, b: "x", c: true, d: { e: 2, f: "y", g: { h: 3 } }, i: NaN });
  assert.deepEqual(JSON.parse(JSON.stringify(o)), { a: 1.23, c: true, "d.e": 2 });
});

test("a nested renderer census and a trailing scalar share the 80-field limit", () => {
  const PR = load();
  const textures = Object.fromEntries(Array.from({ length: 79 }, (_, i) => ["slot" + i, i]));
  const fields = PR.numericLeaves({ active: true, textures, allocations: 175 });
  assert.equal(Object.keys(fields).length, 80);
  assert.equal(fields["textures.slot78"], 78);
  assert.equal(Object.hasOwn(fields, "allocations"), false);
});

test("live readers never throw without the game and never touch the GPU timer", () => {
  const PR = load();
  const env = PR.liveEnv();
  const s = env.sample();
  assert.equal(s.frame.droppedSimS, null);
  assert.equal(s.renderScale, null);
  assert.doesNotThrow(() => env.facts());
  let touched = false;
  const PR2 = load({ __apex: { gpuTimer() { touched = true; throw new Error("no"); }, info: () => ({ track: "monza" }), weather: () => "wet" } });
  const s2 = PR2.liveEnv().sample();
  assert.equal(touched, false);
  assert.equal(s2.circuit, "monza");
  assert.equal(s2.weather, "wet");
});

test("live sample reads PerfGov and GLX but writes neither", () => {
  const calls = [];
  const PerfGov = {
    frameStats: () => ({ frames: 2048, p50: 16.6, p95: 22.1, p99: 33.4, maxMs: 80, droppedSimS: 0.25 }),
    fpsEMA: () => 16.7, floorMs: () => 16.7, tier: () => 2, userTier: () => 1, autoShed: () => 1,
    autoRes: () => true, scaleFutile: () => false, tierFutile: () => false,
    setAutoRes() { calls.push("set"); }, setUserTier() { calls.push("set"); },
  };
  const GLX = { getRenderScale: () => 0.8, __tlx: { memState: () => ({ mats: 40, progs: 12, mirror: { sweeps: 3 }, name: "x" }) } };
  const s = load({ PerfGov, GLX, GfxQuality: { current: () => "medium" } }).liveEnv().sample();
  assert.deepEqual(JSON.parse(JSON.stringify(s.frame)), { droppedSimS: 0.25 }, "the drawn-only percentiles stay out of the file (#15256)");
  assert.equal(s.renderScale, 0.8);
  assert.equal(s.tier, 2);
  assert.equal(s.preset, "medium");
  assert.deepEqual(JSON.parse(JSON.stringify(s.mem)), { mats: 40, progs: 12, "mirror.sweeps": 3 });
  assert.deepEqual(calls, []);
});

test("share: files via navigator.share, download fallback, cancel is not an error", async () => {
  const PR = load();
  let got = null;
  const ok = await PR.share("{}", "a.json", { nav: { canShare: () => true, share: async (d) => { got = d; } } });
  assert.equal(ok.how, "share");
  assert.equal(got.files[0].name, "a.json");
  assert.equal(got.files[0].type, "application/json");
  const abort = await PR.share("{}", "a.json", { nav: { share: async () => { const e = new Error("x"); e.name = "AbortError"; throw e; } } });
  assert.equal(abort.how, "cancelled");
  const anchors = [];
  const doc = { createElement: () => { const a = { style: {}, click() { anchors.push(a); }, remove() {} }; return a; }, body: { appendChild() {} } };
  const URLc = { createObjectURL: () => "blob:x" };
  const dl = await PR.share("{}", "a.json", { nav: { canShare: () => false, share: async () => {} }, doc, URL: URLc });
  assert.equal(dl.how, "download");
  assert.equal(dl.url, "blob:x");
  assert.equal(anchors[0].download, "a.json");
  const none = await PR.share("{}", "a.json", { nav: {}, doc: null, URL: null });
  assert.equal(none.how, "none");
});

test("copy: clipboard first, textarea + execCommand second", async () => {
  const PR = load();
  let wrote = "";
  assert.equal(await PR.copy("abc", { nav: { clipboard: { writeText: async (t) => { wrote = t; } } } }), true);
  assert.equal(wrote, "abc");
  let cmd = "";
  const doc = {
    createElement: () => ({ style: {}, setAttribute() {}, select() {}, remove() {} }),
    body: { appendChild() {} }, execCommand: (c) => { cmd = c; return true; },
  };
  assert.equal(await PR.copy("abc", { nav: { clipboard: { writeText: async () => { throw new Error("denied"); } } }, doc }), true);
  assert.equal(cmd, "copy");
  assert.equal(await PR.copy("abc", { nav: {}, doc: null }), false);
});

test("file name carries the start stamp; how-to is six lines", () => {
  const PR = load();
  assert.equal(PR.fileName({ startedAt: "2026-10-17T10:30:00.000Z" }), "apex26-soak-20261017-103000.json");
  assert.equal(PR.HOWTO.length, 6);
});

test("quick mode records facts and stops itself at 30 s with start and stop samples only", () => {
  const PR = load();
  const f = fakeEnv();
  const flips = [];
  f.env.spans = (v) => flips.push(v);
  const r = PR.create(f.env);
  r.start({ quick: true });
  let t = f.t;
  for (let i = 0; i < 2000; i++) { t += 16.7; f.t = t; r.frame(t); if (!r.isOn()) break; }
  assert.equal(r.isOn(), false);
  assert.equal(r.record().mode, "quick");
  assert.deepEqual(JSON.parse(JSON.stringify(r.record().samples.map((s) => s.trigger))), ["start", "stop"]);
  assert.ok(r.record().durationMin >= 0.5 && r.record().durationMin < 0.6);
  assert.deepEqual(flips, [true, false], "PerfSpans is ON only while recording");
});

test("each live sample carries the renderer path and per-subsystem span ms", () => {
  const PerfSpans = { stats: () => ({ render: { mean: 4.6, p50: 4.1, p95: 9.2, p99: 12, n: 5, max: 14 }, ai: { p50: 0.6, p95: 1.1 } }) };
  const GLX = { __tlx: { backendState: () => ({ api: "webgl2", path: "webgl", pin: null }) } };
  const s = load({ PerfSpans, GLX, RendererPicker: { liveBackend: () => "three" } }).liveEnv().sample();
  assert.deepEqual(JSON.parse(JSON.stringify(s.spans)), { render: { mean: 4.6, n: 5, p50: 4.1, p95: 9.2, p99: 12 }, ai: { p50: 0.6, p95: 1.1 } });
  assert.deepEqual(JSON.parse(JSON.stringify(s.path)), { pick: "three", api: "webgl2", path: "webgl", pin: null });
  const bare = load().liveEnv().sample();
  assert.equal(bare.spans, null);
});

test("reads game modules that are top-level consts, not window properties (the real page shape)", () => {
  const ctx = vm.createContext({ Math, JSON, Object, Array, String, Number, Date, Promise, Map, isFinite, setTimeout });
  ctx.globalThis = ctx;
  // `const` at script top level is lexical: invisible as ctx.PerfGov, visible to bare-name lookups.
  vm.runInContext(`const PerfGov = { frameStats: () => ({ frames: 77, droppedSimS: 0.5 }), fpsEMA: () => 16.7, floorMs: () => 16.7,
    tier: () => 1, userTier: () => 0, autoShed: () => 0, autoRes: () => true, scaleFutile: () => false, tierFutile: () => false };
    const GLX = { getRenderScale: () => 0.9 }; const GfxQuality = { current: () => "high" };`, ctx);
  assert.equal(ctx.PerfGov, undefined, "the premise: not a property of the global object");
  vm.runInContext(SPANS, ctx, { filename: absSrc("js/perf/spans.js") });
  const PR = vm.runInContext(SRC + "\n;PhoneRecorder", ctx, { filename: absSrc("js/perf/phone-recorder.js") });
  const s = PR.liveEnv().sample();
  assert.equal(s.frame.droppedSimS, 0.5);
  assert.equal(s.renderScale, 0.9);
  assert.equal(s.tier, 1);
  assert.equal(s.preset, "high");
});

test("repeated recorder downloads release superseded blobs and keep the current link valid", () => {
  const timers = [];
  const PR = load({ setTimeout: (fn, ms) => { timers.push({ fn, ms }); } }), live = new Map(), revoked = [], anchors = [];
  let serial = 0;
  const URLc = {
    createObjectURL(blob) { const url = 'blob:recorder-' + ++serial; live.set(url, blob); return url; },
    revokeObjectURL(url) { revoked.push(url); live.delete(url); },
  };
  const doc = { createElement: () => { const a = { style: {}, click() { anchors.push(a.href); }, remove() {} }; return a; }, body: { appendChild() {} } };
  let latest;
  for (let i = 0; i < 40; i++) latest = PR.download('recording ' + i, 'run.json', { doc, URL: URLc });
  assert.equal(live.size, 40, 'give asynchronous browser downloads time to read the old URL');
  assert.equal(revoked.length, 0);
  assert.equal(timers.length, 39);
  for (const timer of timers.splice(0)) { assert.equal(timer.ms, 10000); timer.fn(); }
  assert.equal(live.size, 1, 'after the read window, only the current fallback link stays alive');
  assert.equal(revoked.length, 39);
  assert.equal(live.has(latest.url), true, 'do not revoke the still-visible download link');
  assert.equal(anchors.at(-1), latest.url);
  // Revocation belongs to the URL provider that allocated it, even when the
  // next export gets a different dependency (e.g. an embedded host).
  PR.download('next', 'next.json', { doc, URL: { createObjectURL: () => 'blob:other', revokeObjectURL() {} } });
  assert.equal(live.size, 1);
  timers.shift().fn();
  assert.equal(live.size, 0);
  assert.equal(revoked.length, 40);
});

// #9200 row 11 pin: the cadence median takes the UPPER-middle delta of its even window, not the mean.
// Real PerfSpans (not the stub) so the pin reads the same before and after the copy moves there.
test("cadence median: an even window takes the upper-middle delta (#9200)", () => {
  const box = { Math, JSON, Object, Array, String, Number, Date, Promise, Map, isFinite, setTimeout, performance: { now: () => 0 } };
  box.globalThis = box;
  vm.createContext(box);
  vm.runInContext(SPANS, box, { filename: absSrc("js/perf/spans.js") });
  const PR = vm.runInContext(SRC + "\n;PhoneRecorder", box, { filename: absSrc("js/perf/phone-recorder.js") });
  let t = 1000;
  const r = PR.create({ now: () => t, wall: () => Date.UTC(2026, 11, 8) + t, facts: () => ({}), sample: () => ({}), save: () => {}, load: () => null });
  r.start(); r.frame(t);
  for (let i = 0; i < PR.CADENCE_FRAMES; i++) { t += i % 2 ? 20 : 10; r.frame(t); }
  const c = r.record().cadence;
  assert.equal(PR.CADENCE_FRAMES % 2, 0, "the window is even, so this pins the even rule");
  assert.equal(c.medianMs, 20, "upper-middle of 60×10 and 60×20 (the mean would be 15)");
  assert.equal(c.hz, 50);
});

// #11695: a second flash keeps its own 4 s hold; the first flash's timer must not wipe it.
test("a second status flash is not wiped by the first flash's timer", () => {
  let now = 0, seq = 0;
  const timers = new Map();
  const setT = (fn, ms) => { timers.set(++seq, { fn, at: now + ms }); return seq; };
  const clearT = (id) => { timers.delete(id); };
  const advance = (ms) => {
    const end = now + ms;
    for (;;) {
      const due = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      timers.delete(due[0]); now = due[1].at; due[1].fn();
    }
    now = end;
  };
  const el = (tag) => ({
    tagName: tag, style: {}, dataset: {}, children: [], textContent: "", disabled: false,
    setAttribute(k, v) { if (k === "role") this.role = v; }, addEventListener(type, fn) { if (type === "click") this.click = () => fn({ stopPropagation() {} }); },
    appendChild(c) { this.children.push(c); return c; },
  });
  const byId = new Map(), host = el("div");
  const document = {
    body: el("body"),
    getElementById: (id) => byId.get(id) || null,
    querySelector: (sel) => (sel === "#pm-metrics-details .pm-metrics-sub-body" ? host : null),
    createElement: (tag) => { const e = el(tag); return new Proxy(e, { set(t, k, v) { t[k] = v; if (k === "id") byId.set(v, t); return true; } }); },
    addEventListener() {},
  };
  const PR = load({
    setTimeout: setT, clearTimeout: clearT, document, Dom: { paintPressed() {} },
    performance: { now: () => now }, localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  });
  assert.equal(PR.mount(), true);
  const rec = byId.get("pm-phonerec-rec"), status = host.children[0].children.find((c) => c.role === "status");
  rec.click();                                   // flash A: "recording — …"
  assert.equal(status.dataset.msg, "1");
  advance(3000);
  rec.click();                                   // flash B: "stopped · …"
  advance(1500);                                 // past flash A's 4 s, inside flash B's
  assert.equal(status.dataset.msg, "1", "flash B is still held");
  advance(3000);                                 // past flash B's 4 s
  assert.equal(status.dataset.msg, undefined, "flash B releases after its own 4 s");
});

test("phone test steps name the live settings pages and options (#15800)", () => {
  const PR = load();
  assert.equal(PR.HOWTO[2], "3. Pause > SETTINGS > HUD & CAMERA > METRICS > RECORD. Resume and race 15 min.");
  assert.equal(PR.HOWTO[4], "5. Optional repeats (SETTINGS > GRAPHICS): GRAPHICS MEDIUM; RESOLUTION MED with UPSCALE ON.");
});
