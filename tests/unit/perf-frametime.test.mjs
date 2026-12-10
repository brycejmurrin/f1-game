import { test } from "node:test";
import assert from "node:assert/strict";
import { compareToBaseline, envOf, readPageEnv, runnerCpu, summariseFrameMs, REGRESSION, ENV_KEYS, BENIGN_MISMATCH_KEYS } from "../helpers/perf-frametime.mjs";

const ENV = envOf({ renderer: "webgl2", api: "webgl2", adapter: "SwiftShader", browser: "chromium", browserVersion: "140.0.7339.16", viewport: { width: 844, height: 390, dpr: 1 }, cpu: "AMD EPYC 7763 64-Core Processor x4" });

test("summariseFrameMs computes percentiles on a synthetic run", () => {
  const samples = Array.from({ length: 120 }, (_, i) => 16 + (i % 5));
  const s = summariseFrameMs(samples);
  assert.equal(s.ok, true);
  assert.ok(s.p50 >= 16 && s.p50 <= 21);
  assert.ok(s.p95 >= s.p50);
  assert.ok(s.p99 >= s.p95);
});

test("compareToBaseline flags only large regressions", () => {
  const baseline = { env: ENV, metrics: { p50: 20, p95: 28, p99: 35, longTasks: 2, heapUsedMB: 100 } };
  const ok = compareToBaseline({ p50: 21, p95: 30, p99: 36, longTasks: 3, heapUsedMB: 105 }, baseline, ENV);
  assert.equal(ok.regressions.length, 0);
  assert.equal(ok.outcome, "pass");

  const bad = compareToBaseline({ p50: 30, p95: 40, p99: 50, longTasks: 20, heapUsedMB: 140 }, baseline, ENV);
  assert.ok(bad.regressions.length >= 3);
  assert.equal(bad.outcome, "regressed");
  assert.ok(REGRESSION.p95Ratio > 1);
});

test("a run on another renderer, adapter, browser, viewport or runner CPU is not comparable: neither a pass nor a fail (#3665)", () => {
  const baseline = { env: ENV, metrics: { p50: 20, p95: 28, p99: 35, longTasks: 2, heapUsedMB: 100 } };
  const slow = { p50: 60, p95: 80, p99: 90, longTasks: 30, heapUsedMB: 200 };
  for (const [k, v] of [["renderer", "three"], ["api", "webgpu"], ["adapter", "Apple M2"], ["browser", "webkit 18"], ["viewport", "1280x720@2"], ["cpu", "Intel(R) Xeon(R) Platinum 8370C CPU @ 2.80GHz x4"]]) {
    const r = compareToBaseline(slow, baseline, { ...ENV, [k]: v });
    assert.equal(r.outcome, "not-comparable", k);
    assert.deepEqual(r.regressions, [], `${k}: no regression verdict across machines`);
    assert.equal(r.mismatches.length, 1);
    assert.match(r.mismatches[0], new RegExp("^" + k + ":"));
  }
  // Unknown is not "the same": an unrecorded field on either side compares nothing.
  assert.equal(compareToBaseline(slow, { metrics: baseline.metrics }, ENV).outcome, "not-comparable");
  assert.equal(compareToBaseline(slow, baseline, { ...ENV, adapter: null }).outcome, "not-comparable");
  assert.equal(compareToBaseline(slow, baseline).outcome, "not-comparable");
  assert.deepEqual(Object.keys(ENV), ENV_KEYS);
  assert.equal(ENV.browser, "chromium 140", "browser compares by name and major version");
  assert.equal(ENV.viewport, "844x390@1");
});

// #10405: STRICT read any env mismatch as not-comparable and returned green, so a lane whose env never matched never gated.
test("under STRICT, drift outside the benign set is a failing env-drift; a recorded cpu class change stays not-comparable", () => {
  const baseline = { env: ENV, metrics: { p50: 20, p95: 28, p99: 35, longTasks: 2, heapUsedMB: 100 } };
  const slow = { p50: 60, p95: 80, p99: 90, longTasks: 30, heapUsedMB: 200 };
  assert.deepEqual(BENIGN_MISMATCH_KEYS, ["cpu"], "widening the benign set needs a measured reason in the PR");
  const cpu = compareToBaseline(slow, baseline, { ...ENV, cpu: "AMD EPYC 9V74 80-Core Processor x4" }, { strict: true });
  assert.equal(cpu.outcome, "not-comparable");
  assert.deepEqual(cpu.mismatchKeys, ["cpu"]);
  assert.deepEqual(cpu.regressions, []);
  for (const [k, v] of [["renderer", "three"], ["api", "webgpu"], ["adapter", "Apple M2"], ["browser", "chromium 154"], ["viewport", "1280x720@2"]]) {
    const r = compareToBaseline(slow, baseline, { ...ENV, [k]: v }, { strict: true });
    assert.equal(r.outcome, "env-drift", k);
    assert.deepEqual(r.mismatchKeys, [k]);
    // Soft lanes keep the old verdict.
    assert.equal(compareToBaseline(slow, baseline, { ...ENV, [k]: v }).outcome, "not-comparable", k);
  }
  // cpu drift plus any other key is not benign; an unrecorded cpu is a blind read, not a class change.
  assert.equal(compareToBaseline(slow, baseline, { ...ENV, cpu: "other x4", adapter: "Apple M2" }, { strict: true }).outcome, "env-drift");
  assert.equal(compareToBaseline(slow, baseline, { ...ENV, cpu: null }, { strict: true }).outcome, "env-drift");
  assert.equal(compareToBaseline(slow, { env: { ...ENV, cpu: undefined }, metrics: baseline.metrics }, ENV, { strict: true }).outcome, "env-drift");
  // A matching env under STRICT still reaches the ratio verdict.
  assert.equal(compareToBaseline(slow, baseline, ENV, { strict: true }).outcome, "regressed");
});

// #5903: the same sha read p50 1.84x in one runner VM and green in another; llvmpipe's frame cost is the CPU's.
test("runnerCpu names the host CPU model and logical core count; no model is unknown, not a match", () => {
  assert.equal(runnerCpu([{ model: "AMD EPYC  7763 64-Core Processor " }, { model: "x" }, { model: "x" }, { model: "x" }]),
    "AMD EPYC 7763 64-Core Processor x4");
  assert.equal(runnerCpu([]), null);
  assert.equal(runnerCpu([{ model: "" }]), null);
  // A baseline blessed before #5903 records no cpu: unknown compares nothing until it is re-blessed.
  const old = { env: { ...ENV, cpu: undefined }, metrics: { p50: 20, p95: 28, p99: 35 } };
  const r = compareToBaseline({ p50: 40, p95: 56, p99: 70 }, old, ENV);
  assert.equal(r.outcome, "not-comparable");
  assert.deepEqual(r.mismatches, ["cpu: the baseline records none"]);
});

// #5732 decision A: the page env read must record the BOUND backend's api. It read a bare `gfx`, which is not a
// page global, so every CI run wrote `api: null` and no baseline could match on that field.
test("readPageEnv records the bound backend's api, renderer and adapter from the page (exact values)", () => {
  const fakeGl = {
    RENDERER: 0x1f01,
    getExtension: (n) => (n === "WEBGL_debug_renderer_info" ? { UNMASKED_RENDERER_WEBGL: 0x9246 } : n === "WEBGL_lose_context" ? { loseContext() {} } : null),
    getParameter: (p) => (p === 0x9246 ? "llvmpipe (LLVM 19.1.7, 256 bits)" : "WebKit WebGL"),
  };
  const metas = { "apex-build": "2026.11.18-1", "apex-sha": "abc1234" };
  const w = {
    __apex: { lifecycle: () => ({ api: "webgl2", state: "race" }) },
    RendererPicker: { liveBackend: () => "glx" },
    sessionStorage: { getItem: () => "three" },
    document: {
      querySelector: (sel) => { const m = /name="([^"]+)"/.exec(sel); return m && metas[m[1]] ? { content: metas[m[1]] } : null; },
      createElement: () => ({ getContext: (k) => (k === "webgl2" ? fakeGl : null) }),
    },
    navigator: { userAgent: "UA/1" },
    innerWidth: 844, innerHeight: 390, devicePixelRatio: 1,
  };
  assert.deepEqual(readPageEnv(w), {
    build: "2026.11.18-1", sha: "abc1234", renderer: "glx", api: "webgl2",
    adapter: "llvmpipe (LLVM 19.1.7, 256 bits)", userAgent: "UA/1",
    viewport: { width: 844, height: 390, dpr: 1 },
  });
  // The compared shape keeps the api (the field that was always null).
  assert.equal(envOf({ ...readPageEnv(w), browser: "chromium", browserVersion: "140.0.1" }).api, "webgl2");
  // TLX on WebGPU reports its own api; no picker falls back to the bound-backend session key.
  const tlx = { ...w, __apex: { lifecycle: () => ({ api: "webgpu" }) }, RendererPicker: undefined };
  assert.equal(readPageEnv(tlx).api, "webgpu");
  assert.equal(readPageEnv(tlx).renderer, "three");
  // A page without the hook (or one that throws) records null, never a guess.
  assert.equal(readPageEnv({ ...w, __apex: { lifecycle: () => { throw new Error("boot"); } } }).api, null);
  assert.equal(readPageEnv({ ...w, __apex: undefined }).api, null);
});
