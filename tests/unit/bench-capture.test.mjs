// BenchCapture (js/perf/bench-capture.js): the profiling record BENCHMARK writes per leg and per step. A real capture
// needs a phone; what a VM can pin is the caps, the sampling, the size budget, and that a page with none of the
// optional APIs records "unsupported" instead of throwing. Plus bench-run's schema bump keeps /1 readers working.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { makeStorage } from "../helpers/storage-faults.mjs";

const SRC = readFileSync(join(ROOT, "js/perf/bench-capture.js"), "utf8");
const RUN = readFileSync(join(ROOT, "js/perf/bench-run.js"), "utf8");
const SUMMARY = readFileSync(join(ROOT, "js/perf/bench-summary.js"), "utf8");
const SPANS = readFileSync(join(ROOT, "js/perf/spans.js"), "utf8");
const J = (x) => JSON.parse(JSON.stringify(x));
function load(extra) {
  const store = new Map();
  const ctx = Object.assign({
    performance: { now: () => 1000 },
    localStorage: makeStorage(store),
    setInterval: () => 1, clearInterval: () => {},
  }, extra);
  vm.runInNewContext(SPANS, ctx, { filename: absSrc("js/perf/spans.js") });
  vm.runInNewContext(SUMMARY, ctx, { filename: absSrc("js/perf/bench-summary.js") });
  const B = vm.runInNewContext(SRC + "\n;BenchCapture", ctx, { filename: absSrc("js/perf/bench-capture.js") });
  return { B, store, ctx };
}

test("bench-capture: logs keep every warn/error, sample info after the first CAP.info, cap the total and strip URL queries", () => {
  const { B } = load();
  const recs = [];
  for (let i = 0; i < 200; i++) recs.push({ id: i, t: i, ns: "gfx", level: i % 50 === 0 ? "warn" : "info", msg: "m" + i + " https://x.io/a.js?token=secret#h" });
  recs.push({ id: 999, t: 999, ns: "game", level: "debug", msg: "dropped" });
  const out = J(B.sampleLogs(recs));
  assert.ok(out.length <= B.CAP.logs);
  assert.ok(out.every((r) => r.level !== "debug"));
  assert.ok(out.every((r) => !/token|secret/.test(r.msg) && r.msg.includes("https://x.io/a.js")));
  const all = J(B.sampleLogs(recs.slice(0, 60)));
  assert.equal(all.filter((r) => r.level === "warn").length, 2);
  assert.equal(all.filter((r) => r.level === "info").length, B.CAP.info + 7);   // 58 info: 20 kept, then every 5th of 21..58 (25..55)
  assert.ok(J(B.sampleLogs([{ level: "error", msg: "x".repeat(5000) }]))[0].msg.length <= B.CAP.msg);
});

test("bench-capture: rAF gap buckets and per-render-call GPU times from three's timestamp uids", () => {
  const { B } = load();
  // A floored 33.3 ms gap reads 33 and an exact 50 is 50: both count (#15642).
  assert.deepEqual(J(B.gapStats([16, 17, 33, 50, 100])), { frames: 5, max: 100, missed: 8, over33: 3, over50: 2, over100: 1, over250: 0, over1000: 0 });
  assert.deepEqual(J(B.gapStats([16, 17, 40, 60, 120, 300, 1500])), { frames: 7, max: 1500, missed: 116, over33: 5, over50: 4, over100: 3, over250: 2, over1000: 1 });
  const ts = new Map([["r:0:5:f10", 1.5], ["r:1:6:f10", 3.25], ["c:0:7:f10", 0.5], ["r:0:5:f11", 2], ["r:1:6:f11", 4], ["junk", 9]]);
  const p = J(B.passTimes(ts));
  assert.equal(p.frame, 11);
  assert.equal(p.calls, 2);
  assert.equal(p.totalMs, 6);
  assert.deepEqual(p.top.map((r) => r.call), ["r1", "r0"]);
  assert.equal(B.passTimes(new Map()), null);
  assert.equal(B.passTimes(null), null);
});

test("bench-capture: compile stats split by window and kind", () => {
  const { B } = load();
  const list = [{ t: 10, kind: "pipeAsync", ms: 40 }, { t: 20, kind: "shader", ms: 2 }, { t: 900, kind: "pipeAsync", ms: 10 }];
  const entry = J(B.compileStats(list, 0, 500)), after = J(B.compileStats(list, 500, Infinity));
  assert.deepEqual([entry.n, entry.ms, entry.max], [2, 42, 40]);
  assert.deepEqual(entry.byKind.pipeAsync, { n: 1, ms: 40 });
  assert.deepEqual([after.n, after.ms], [1, 10]);
});

test("bench-capture: a page with none of the optional APIs captures a leg without throwing and says unsupported", () => {
  const { B } = load();
  assert.equal(B.active(), false);
  assert.equal(B.step(), null);
  assert.equal(B.legEnd(), null);
  assert.equal(B.legStart({ label: "Monza dry" }, { state: "menu" }), true);
  assert.equal(B.active(), true);
  const st = J(B.step());
  assert.equal(st.heap, "unsupported");
  assert.equal(st.gpuPasses, null);
  const c = J(B.legEnd());
  assert.equal(B.active(), false);
  assert.equal(c.v, B.VERSION);
  assert.equal(c.start.heapMB, "unsupported");
  assert.equal(c.longTasks, "unsupported");
  assert.equal(c.loaf, "unsupported");
  assert.equal(c.gpu.timer, "unsupported");
  assert.equal(c.gpu.passes, "unsupported");
  assert.equal(c.entry, "unsupported");
  assert.equal(c.warm, "unsupported");
  assert.equal(c.device.thermal, "unavailable");
  assert.equal(c.device.battery, "unsupported");
  assert.ok(String(c.uaMemory).startsWith("unsupported"));
  assert.ok(JSON.stringify(c).length < 8000);
});

test("bench-capture: performance.memory, Log and the device-loss breadcrumb", () => {
  const recs = [{ id: 1, t: 5, ns: "gfx", level: "warn", msg: "before" }];
  const Log = { records: (f) => recs.filter((r) => !f || !f.since || r.id > f.since) };
  const { B, store } = load({ performance: { now: () => 1000, memory: { usedJSHeapSize: 50 * 1048576, totalJSHeapSize: 60 * 1048576, jsHeapSizeLimit: 4096 * 1048576 } }, Log });
  B.legStart({ label: "Spa rain" }, null);
  recs.push({ id: 2, t: 6, ns: "gfx", level: "error", msg: "TLX GPU error #1" });
  const st = J(B.step());
  assert.equal(st.heap, 50);
  const c = J(B.legEnd());
  assert.deepEqual(c.logs.map((r) => r.msg), ["TLX GPU error #1"]);   // the line before legStart is not this leg's
  assert.equal(c.end.heapLimitMB, 4096);
  store.set(B.CRUMB, JSON.stringify({ v: B.VERSION, label: "Spa rain", logs: [] }));
  assert.equal(J(B.recover()).label, "Spa rain");
  assert.equal(store.has(B.CRUMB), false);
  assert.equal(B.recover(), null);
});

test("a shared GPU loss promise watches only the active benchmark leg", async () => {
  function fakeDevice() {
    let resolve, subscriptions = 0;
    const lost = new Promise(r => { resolve = r; });
    return { device: { lost: { then(fn) { subscriptions++; return lost.then(fn); } } },
      count: () => subscriptions, lose: () => resolve({ reason: "destroyed", message: "reset" }) };
  }
  const first = fakeDevice(), second = fakeDevice(), renderer = { backend: { device: first.device } };
  const { B, store } = load({ GLX: { inspectorHost: () => ({ renderer }) } });
  for (let i = 0; i < 12; i++) {
    B.legStart({ label: "completed " + i });
    B.legEnd();
  }
  assert.equal(first.count(), 1, "completed legs share a loss watcher");
  renderer.backend.device = second.device;
  B.legStart({ label: "current" });
  first.lose();
  await Promise.resolve();
  assert.equal(store.has(B.CRUMB), false, "losing a former device cannot resurrect a breadcrumb");
  second.lose();
  await Promise.resolve();
  assert.equal(JSON.parse(store.get(B.CRUMB)).label, "current");
  assert.deepEqual(J(B.legEnd().errors).map(e => e.kind), ["device-lost"]);
  assert.equal(store.has(B.CRUMB), false);
});

test("bench-capture: budget() trims logs, then timelines, then step captures, until the plan fits", () => {
  const { B } = load();
  const big = (n) => Array.from({ length: n }, (_, i) => ({ t: i, ns: "gfx", level: i % 3 ? "info" : "warn", msg: "x".repeat(150) }));
  const leg = () => ({ capture: { logs: big(60), timeline: big(120), end: { heapMB: 1 } }, steps: [{ p50: 17, cap: { logs: big(30) } }] });
  const plan = { legs: [leg(), leg(), leg()] };
  const before = JSON.stringify(plan).length;
  const small = J(B.budget(plan, 10 * 1e6));
  assert.deepEqual(small.trimmed, []);
  assert.equal(small.bytes, before);
  const r = J(B.budget(plan, 30000));
  assert.ok(r.bytes <= 30000, "fits: " + r.bytes);
  assert.ok(r.trimmed.length >= 1 && r.trimmed[0] === "logs");
  assert.ok(JSON.stringify(plan).length <= 30000);
  assert.equal(plan.legs[0].steps[0].p50, 17);   // frame stats are never trimmed
});

test("bench-run: schema /2 with the capture hooks; /1 plans still resume and summarize/scenes read /2 legs unchanged", () => {
  const ctx = { performance: { now: () => 0 } };
  vm.runInNewContext(SPANS, ctx, { filename: absSrc("js/perf/spans.js") });
  const S = vm.runInNewContext(SUMMARY + "\n;BenchSummary", ctx, { filename: absSrc("js/perf/bench-summary.js") });
  const R = vm.runInNewContext(RUN + "\n;BenchRun", ctx, { filename: absSrc("js/perf/bench-run.js") });
  assert.equal(R.SCHEMA, "apex26.bench/2");
  assert.deepEqual(J(R.SCHEMAS), ["apex26.bench/1", "apex26.bench/2"]);   // resume() reads both
  const st = (id) => ({ id, p50: 17, p95: 18, p99: 21, fps: 60, links: 0, pipes: 0 });
  const v1 = { kind: "garage", label: "Garage", state: "done", entry: { cold: { goMs: 247 } }, steps: [st("idle")] };
  const v2 = Object.assign({}, v1, { capture: { v: 1 }, steps: [Object.assign(st("idle"), { cap: { heap: "unsupported" } })] });
  assert.deepEqual(J(S.scenes([v2])), J(S.scenes([v1])));
  assert.deepEqual(J(S.summarize([v2])), J(S.summarize([v1])));
});

function timedCapture({ on = true, frame = 10, supported = true } = {}) {
  let at = 1000;
  const timestamps = new Map([["r:1:5:f10", 3]]);
  const renderer = { info: { frame }, backend: { timestampQueryPool: { render: { timestamps } } } };
  const gfx = { inspectorHost: () => ({ renderer }), gpuTimer(value) {
    if (value !== undefined) on = supported && !!value;
    return { supported, on };
  } };
  const { B } = load({ GLX: gfx, performance: { now: () => at } });
  return { B, gfx, renderer, timestamps, time(ms) { at += ms; } };
}

test("bench-capture: retained timestamps and delayed prior-window rows are not fresh step measurements", () => {
  const h = timedCapture();
  h.B.legStart({}, { gfx: h.gfx });
  let step = h.B.step();
  assert.equal(step.gpuPasses, null);
  assert.equal(step.gpuSample.state, "no fresh resolved frame");
  h.renderer.info.frame = 12; h.time(100);
  h.timestamps.set("r:1:5:f12", 4);
  step = h.B.step();
  assert.equal(step.gpuPasses.frame, 12);
  assert.equal(step.gpuSample.state, "fresh");
  assert.equal(step.gpuSample.timerOn, true);
  assert.equal(step.gpuSample.capturedAtMs, 100);
  h.renderer.info.frame = 14;
  assert.equal(h.B.step().gpuPasses, null, "re-reading frame12 is not another sample");
  h.timestamps.set("r:1:5:f13", 5);
  assert.equal(h.B.step().gpuPasses, null, "frame13 was already submitted at this window's boundary");
  h.gfx.gpuTimer(false);
  step = h.B.step();
  assert.equal(step.gpuPasses, null);
  assert.equal(step.gpuSample.state, "timer inactive");
  const capture = h.B.legEnd();
  assert.equal(capture.gpu.passes, "timer inactive");
});

test("bench-capture: leg end samples before releasing its timer and excludes earlier legs", () => {
  const h = timedCapture({ on: false });
  h.B.legStart({}, { gfx: h.gfx });
  h.renderer.info.frame = 11;
  h.timestamps.set("r:1:5:f11", 4);
  const capture = h.B.legEnd();
  assert.equal(capture.gpu.passes.frame, 11);
  assert.equal(capture.gpu.sample.state, "fresh");
  assert.equal(capture.gpu.sample.scope, "leg");
  assert.equal(h.gfx.gpuTimer().on, false, "capture still releases only its own timer");
  h.B.legStart({}, { gfx: h.gfx });
  assert.equal(h.B.legEnd().gpu.passes, "no fresh resolved frame", "the prior leg's retained map is not this leg");
});

test("bench-capture: missing frame identity is unavailable rather than a claimed fresh GPU measurement", () => {
  const h = timedCapture({ frame: undefined });
  delete h.renderer.info.frame;
  h.B.legStart({}, { gfx: h.gfx });
  assert.equal(h.B.step().gpuSample.state, "freshness unavailable");
  assert.equal(h.B.legEnd().gpu.passes, "freshness unavailable");
});

// #9200 row 12: with GameStore.store present the breadcrumb goes through its raw trio, not localStorage.
test("bench-capture breadcrumb through GameStore.store when present (#9200)", async () => {
  const raw = new Map(), via = [];
  const store = { raw: (k) => { via.push("raw"); return raw.has(k) ? raw.get(k) : null; },
    rawSet: (k, v) => { via.push("rawSet"); raw.set(k, v); return true; }, rawDel: (k) => { via.push("rawDel"); raw.delete(k); return true; } };
  let lose;
  const device = { lost: new Promise((r) => { lose = r; }) };
  const { B, store: ls } = load({ GameStore: { store }, GLX: { inspectorHost: () => ({ renderer: { backend: { device } } }) } });
  B.legStart({ label: "Monza" });
  lose({ reason: "destroyed", message: "reset" });
  await Promise.resolve(); await Promise.resolve();
  assert.equal(JSON.parse(raw.get(B.CRUMB)).label, "Monza", "the crumb was written through rawSet");
  assert.equal(J(B.recover()).label, "Monza");
  assert.equal(raw.has(B.CRUMB), false, "recover cleared it through rawDel");
  assert.equal(ls.size, 0, "localStorage untouched");
  assert.ok(["raw", "rawSet", "rawDel"].every((k) => via.includes(k)), String(via));
});

test("bench-capture: rAF gaps live in a fixed-size ring; 25000 pushes keep the newest GAP_CAP and the summary (#12610 B1)", () => {
  const { B } = load();
  const r = B.gapRing(), all = [];
  const buf = r.buf;
  for (let i = 0; i < 25000; i++) { const g = 16 + ((i * 7919) % 1200) * (i % 97 === 0 ? 1 : 0.01); all.push(g); B.gapPush(r, g); }
  assert.equal(r.buf, buf, "the store is the same buffer: no reallocation");
  assert.equal(r.buf.length, B.GAP_CAP);
  assert.equal(r.n, B.GAP_CAP);
  assert.deepEqual(J(B.gapStats(r)), J(B.gapStats(all.slice(-B.GAP_CAP))), "the ring's summary is the old newest-20000 array's");
  const small = B.gapRing(); [16, 17, 40, 60, 120, 300, 1500].forEach((g) => B.gapPush(small, g));
  assert.deepEqual(J(B.gapStats(small)), { frames: 7, max: 1500, missed: 116, over33: 5, over50: 4, over100: 3, over250: 2, over1000: 1 });
});

test("bench-capture keeps legacy calls and distinguishes cumulative renders from frame draws", () => {
  const h = timedCapture();
  const render = h.renderer.info.render = { calls: 124, drawCalls: 731 };
  h.gfx.memState = () => ({ calls: render.calls, draws: 91 });
  h.B.legStart({}, { gfx: h.gfx });
  const step = h.B.step();
  assert.deepEqual([step.calls, step.renderCallsTotal, step.drawCallsPerFrame], [124, 124, 731]);
  render.calls += 3; render.drawCalls = 0;
  const end = h.B.legEnd().end;
  assert.deepEqual([end.calls, end.draws, end.renderCallsTotal, end.drawCallsPerFrame], [127, 91, 127, 0]);
});

test("bench-capture stores the mirror, shadow and finishing timers per step, and calls a GPU time relative on iOS (#16430)", () => {
  const h = timedCapture(), passMs = { mirror: 1, shadow: 0.5, post: 2 };
  h.gfx.memState = () => ({ presentMs: 4, passMs });
  h.B.legStart({}, { gfx: h.gfx });
  const step = J(h.B.step()), out = J(h.B.legEnd());
  assert.deepEqual([step.presentMs, step.passMs, out.end.passMs, out.gpu.scale], [4, passMs, passMs, undefined]);
  const { B } = load({ GpuTestRun: { relativeGpu: () => true } });
  B.legStart({}, null);
  assert.equal(J(B.legEnd()).gpu.scale, "relative");
});
