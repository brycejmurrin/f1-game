/* perf-spans.test.mjs — js/perf/spans.js: the span ring, percentiles, the off
 * switch, and __apex.perf() on the real game booted in the Node VM.
 * Run: node --test tests/unit/perf-spans.test.mjs */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import fs from "node:fs";
import vm from "node:vm";
import { performance, PerformanceObserver } from "node:perf_hooks";
import { absSrc } from "../helpers/abs-src.mjs";

const require = createRequire(import.meta.url);
const src = fs.readFileSync(new URL("../../js/perf/spans.js", import.meta.url), "utf8");
const PerfSpans = vm.runInNewContext(src + ";PerfSpans", { performance: { now: () => 0 } });

function fake() { let t = 0; const ps = PerfSpans.create(() => t); return { ps, tick: (d) => { t += d; } }; }

test("PerfSpans.r2: two decimal places; null, NaN and non-finite → null", () => {
  assert.equal(PerfSpans.r2(1.234), 1.23);
  assert.equal(PerfSpans.r2(2.005), 2.01);
  assert.equal(PerfSpans.r2(-0.006), -0.01);
  assert.equal(PerfSpans.r2(null), null);
  assert.equal(PerfSpans.r2(undefined), null);
  assert.equal(PerfSpans.r2(NaN), null);
  assert.equal(PerfSpans.r2("3.1"), 3.1);
});

test("PerfSpans.pct: nearest-rank on a sorted array; empty → null", () => {
  const a = [16, 17, 18, 60];
  assert.equal(PerfSpans.pct(a, 0.5), 17);
  assert.equal(PerfSpans.pct(a, 0.99), 60);
  assert.equal(PerfSpans.pct([], 0.5), null);
});

test("PerfSpans.safe: returns value; undefined → default; throw → default; falsy kept", () => {
  const { safe } = PerfSpans;
  assert.equal(safe(() => 42, 0), 42);
  assert.equal(safe(() => undefined, 9), 9);
  assert.equal(safe(() => { throw new Error("x"); }, "d"), "d");
  assert.equal(safe(() => 0, 9), 0);
  assert.equal(safe(() => false, true), false);
  assert.equal(safe(() => "", "x"), "");
  assert.equal(safe(() => null, "x"), null);
});

test("off by default: begin/end record nothing", () => {
  const { ps, tick } = fake();
  ps.begin("a"); tick(5); ps.end("a");
  assert.equal(ps.isOn(), false);
  assert.equal(Object.keys(ps.stats()).length, 0);
});

test("on: durations land in p50/p95/p99/max", () => {
  const { ps, tick } = fake();
  ps.on(true);
  for (let i = 1; i <= 100; i++) { ps.begin("physics"); tick(i); ps.end("physics"); }
  const s = ps.stats().physics;
  assert.equal(s.n, 100);
  assert.equal(s.p50, 50); assert.equal(s.p95, 95); assert.equal(s.p99, 99); assert.equal(s.max, 100);
  assert.equal(s.mean, 50.5);
});

test("nested spans are independent; end without begin is ignored", () => {
  const { ps, tick } = fake();
  ps.on(true);
  ps.end("ghost");
  ps.begin("outer"); tick(2); ps.begin("inner"); tick(3); ps.end("inner"); tick(1); ps.end("outer");
  const s = ps.stats();
  assert.equal(s.inner.p50, 3); assert.equal(s.outer.p50, 6); assert.equal(s.ghost, undefined);
});

test("ring wraps: window caps at 512 while n keeps counting", () => {
  const { ps, tick } = fake();
  ps.on(true);
  for (let i = 0; i < 600; i++) { ps.begin("x"); tick(1); ps.end("x"); }
  const s = ps.stats().x;
  assert.equal(s.n, 600); assert.equal(s.window, 512);
});

test("reset clears spans; report is JSON-serialisable", () => {
  const { ps, tick } = fake();
  ps.on(true); ps.begin("x"); tick(1); ps.end("x");
  assert.doesNotThrow(() => JSON.stringify(ps.report()));
  ps.reset();
  assert.equal(Object.keys(ps.stats()).length, 0);
});

test("LoAF is feature-detected: unsupported env reports supported:false, no throw", () => {
  const { ps } = fake();
  ps.on(true);
  assert.equal(ps.loaf().supported, false);
  assert.equal(ps.loaf().entries.length, 0);
});

test("LoAF ring keeps top scripts per frame and wraps oldest entries at LOAF_CAP", () => {
  const loafCallbacks = [];
  class LoafObserver {
    static get supportedEntryTypes() {
      return ["long-animation-frame", "measure"];
    }
    constructor(cb) { this.cb = cb; }
    observe() { loafCallbacks.push(this.cb); }
    disconnect() {}
  }
  const Perf = vm.runInNewContext(src + ";PerfSpans", {
    performance: { now: () => 0 },
    PerformanceObserver: LoafObserver,
  }, { filename: absSrc("js/perf/spans.js") });
  const ps = Perf.create();
  ps.on(true);
  assert.equal(ps.loaf().supported, true);
  assert.equal(loafCallbacks.length, 1);

  const feed = (start, scriptDurations) => {
    const scripts = scriptDurations.map((duration, i) => ({
      sourceURL: "s" + i,
      sourceFunctionName: "fn" + i,
      duration,
    }));
    loafCallbacks[0]({
      getEntries: () => [{
        startTime: start,
        duration: 55,
        blockingDuration: 12,
        scripts,
      }],
    });
  };

  feed(1, [1, 5, 2, 8, 3, 7, 4, 6]);
  const one = ps.loaf().entries.at(-1);
  assert.equal(one.scripts.length, 4);
  const kept = one.scripts.map((s) => s.duration);
  assert.equal(kept.join(","), "8,7,6,5");

  ps.reset();
  for (let i = 1; i <= 33; i++) feed(i * 1000, [1]);
  const starts = ps.loaf().entries.map((e) => e.start);
  assert.equal(starts.length, 32);
  assert.equal(starts[0], 2000);
  assert.equal(starts.at(-1), 33000);
});

test("__apex.perf() on the booted game: ai/collide spans fill from step()", async () => {
  const { createGame } = require("../../tools/lib/game-vm.cjs");
  const g = await createGame({ track: "monza" });
  try {
    const off = g.apex.perf();
    assert.ok("frameTimes" in off, "the renderScale() shape must survive"); assert.equal(off.spans, undefined);
    g.apex.perf({ on: true, reset: true });
    g.apex.setInput({ throttle: true });
    g.step(30);
    const r = g.apex.perf();
    assert.equal(r.on, true); assert.ok("frameTimes" in r);
    assert.ok(r.spans.ai && r.spans.ai.n >= 30, "ai span n=" + (r.spans.ai && r.spans.ai.n));
    assert.ok(r.spans.ai.max > 0, "ai span is zero");
    assert.ok(r.spans.collide && r.spans.collide.n >= 30);
    assert.ok(r.spans.audio && r.spans.audio.n >= 1, "audio span");
    assert.ok("gpu" in r);
    g.apex.perf({ on: false });
  } finally { g.close(); }
});

test("measure(true) tags each phase with a detail.devtools track-entry; off emits nothing", () => {
  const calls = [];
  const PerfSpans = vm.runInNewContext(src + ";PerfSpans", { performance: { now: () => 0, measure: (n, o) => calls.push([n, o]) } });
  let t = 0; const ps = PerfSpans.create(() => t);
  ps.on(true);
  ps.begin("audio"); t += 2; ps.end("audio");
  assert.equal(calls.length, 0, "measure is a separate opt-in");
  ps.measure(true);
  ps.begin("audio"); t += 2; ps.end("audio");
  ps.begin("custom"); t += 1; ps.end("custom");
  assert.equal(calls.length, 2);
  assert.equal(calls[0][0], "apex:audio");
  const d = calls[0][1].detail.devtools;
  assert.equal(d.dataType, "track-entry"); assert.equal(d.track, "audio"); assert.equal(d.trackGroup, "Apex 26");
  assert.equal(calls[1][1].detail.devtools.track, "custom");
  assert.ok(calls[1][1].detail.devtools.color, "unknown phases fall back to a colour");
  ps.on(false); ps.begin("audio"); t += 1; ps.end("audio");
  assert.equal(calls.length, 2, "off = no measure");
});

test("trace measures stay bounded without losing observer entries or unrelated timeline data", () => {
  const PerfSpans = vm.runInNewContext(src + ";PerfSpans", { performance }, { filename: absSrc("js/perf/spans.js") });
  const ps = PerfSpans.create();
  const observer = new PerformanceObserver(() => {});
  observer.observe({ type: "measure" });
  const outside = "other:perf-spans-test", untouched = "apex:untouched-test";
  const name = "retention-test", own = "apex:" + name;
  performance.measure(outside);
  performance.measure(untouched);
  try {
    ps.on(true); ps.measure(true);
    for (let i = 0; i < 1300; i++) {
      ps.begin(name); ps.end(name);
      assert.ok(performance.getEntriesByName(own).length < 512, "own browser entries are bounded per phase");
    }
    const queued = observer.takeRecords().filter((e) => e.name === own);
    assert.equal(queued.length, 1300, "named clears leave the active observer's queue intact");
    assert.equal(queued[0].detail.devtools.track, name, "trace metadata survives clearing");
    assert.equal(queued[0].detail.devtools.trackGroup, "Apex 26");
    assert.equal(ps.stats()[name].n, 1300, "clearing timeline entries preserves span statistics");
    ps.on(false);
    assert.equal(performance.getEntriesByName(own).length, 0, "stopping releases the partial batch");
    assert.equal(ps.measure(), true, "stopping preserves the chosen trace setting");
    assert.equal(performance.getEntriesByName(outside).length, 1);
    assert.equal(performance.getEntriesByName(untouched).length, 1, "never clear a phase this recorder did not emit");
  } finally {
    ps.on(false); observer.disconnect();
    performance.clearMeasures(outside); performance.clearMeasures(untouched); performance.clearMeasures(own);
  }
});

test("reset and disabling trace measures release partial batches without disabling span recording", () => {
  const PerfSpans = vm.runInNewContext(src + ";PerfSpans", { performance }, { filename: absSrc("js/perf/spans.js") });
  const ps = PerfSpans.create();
  const names = ["reset-test", "toggle-test"];
  const emit = (name) => { ps.begin(name); ps.end(name); };
  try {
    ps.on(true); ps.measure(true);
    for (const name of names) emit(name);
    ps.reset();
    for (const name of names) assert.equal(performance.getEntriesByName("apex:" + name).length, 0);
    assert.equal(Object.keys(ps.stats()).length, 0);
    for (const name of names) emit(name);
    ps.measure(false);
    for (const name of names) assert.equal(performance.getEntriesByName("apex:" + name).length, 0);
    assert.equal(ps.isOn(), true);
    emit(names[0]);
    assert.equal(ps.stats()[names[0]].n, 2, "span recording continues without trace allocation");
    assert.equal(performance.getEntriesByName("apex:" + names[0]).length, 0);
  } finally {
    ps.on(false);
    for (const name of names) performance.clearMeasures("apex:" + name);
  }
});
