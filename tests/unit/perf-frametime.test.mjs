import { test } from "node:test";
import assert from "node:assert/strict";
import { compareToBaseline, envOf, readPageEnv, runnerCpu, summariseFrameMs, REGRESSION, MIN_PERCENTILE_FRAMES, EXACT_COUNT_KEYS, ENV_KEYS, ENV_ID_KEYS, pickBaselineEntry, upsertBaselineEntry, ungatedNotice, assertBaselineUpdateAllowed, referenceCounts, countRegressions, loadBaseline } from "../helpers/perf-frametime.mjs";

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

  const bad = compareToBaseline({ p50: 30, p95: 40, p99: 50, frames: 220, longTasks: 20, heapUsedMB: 140 }, baseline, ENV);
  assert.ok(bad.regressions.length >= 3);
  assert.equal(bad.outcome, "regressed");
  assert.ok(REGRESSION.p95Ratio > 1);
});

test("a run on another renderer, api, browser or viewport is not comparable; another adapter or runner CPU has no baseline: neither is a pass nor a fail (#3665)", () => {
  const baseline = { env: ENV, metrics: { p50: 20, p95: 28, p99: 35, longTasks: 2, heapUsedMB: 100 } };
  const slow = { p50: 60, p95: 80, p99: 90, longTasks: 30, heapUsedMB: 200 };
  for (const [k, v] of [["adapter", "Apple M2"], ["cpu", "Intel(R) Xeon(R) Platinum 8370C CPU @ 2.80GHz x4"]]) {
    const r = compareToBaseline(slow, baseline, { ...ENV, [k]: v });
    assert.equal(r.outcome, "no-baseline", k);
    assert.deepEqual(r.regressions, [], `${k}: no regression verdict across machines`);
  }
  for (const [k, v] of [["renderer", "three"], ["api", "webgpu"], ["browser", "webkit 18"], ["viewport", "1280x720@2"]]) {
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
test("under STRICT, drift inside the run's environment entry is a failing env-drift", () => {
  const baseline = { env: ENV, metrics: { p50: 20, p95: 28, p99: 35, longTasks: 2, heapUsedMB: 100 } };
  const slow = { p50: 60, p95: 80, p99: 90, longTasks: 30, heapUsedMB: 200 };
  for (const [k, v] of [["renderer", "three"], ["api", "webgpu"], ["browser", "chromium 154"], ["viewport", "1280x720@2"]]) {
    const r = compareToBaseline(slow, baseline, { ...ENV, [k]: v }, { strict: true });
    assert.equal(r.outcome, "env-drift", k);
    assert.deepEqual(r.mismatchKeys, [k]);
    // Soft lanes keep the old verdict.
    assert.equal(compareToBaseline(slow, baseline, { ...ENV, [k]: v }).outcome, "not-comparable", k);
  }
  // An unrecorded cpu or adapter is a blind read, not another environment: it compares to the first entry and drifts.
  assert.equal(compareToBaseline(slow, baseline, { ...ENV, cpu: null }, { strict: true }).outcome, "env-drift");
  assert.equal(compareToBaseline(slow, baseline, { ...ENV, adapter: null }, { strict: true }).outcome, "env-drift");
  assert.equal(compareToBaseline(slow, { env: { ...ENV, cpu: undefined }, metrics: baseline.metrics }, ENV, { strict: true }).outcome, "env-drift");
  // A matching env under STRICT still reaches the ratio verdict.
  assert.equal(compareToBaseline(slow, baseline, ENV, { strict: true }).outcome, "regressed");
});

// #10477: one Xeon baseline made every EPYC leg not-comparable, so frame time was ungated on most CI legs.
test("each leg compares against its own (adapter, cpu) entry; an unknown environment is no-baseline, never a pass or a red", () => {
  assert.deepEqual(ENV_ID_KEYS, ["adapter", "cpu"]);
  const XEON = { ...ENV, adapter: "ANGLE (Mesa, llvmpipe (LLVM 21.1.8 256 bits), OpenGL 4.5)", cpu: "Intel(R) Xeon(R) 6975P-C x4" };
  const EPYC = { ...ENV, adapter: "ANGLE (Mesa, llvmpipe (LLVM 20.1.2 256 bits), OpenGL 4.5)", cpu: "AMD EPYC 7763 64-Core Processor x4" };
  const file = {
    env: XEON, metrics: { p50: 500, p95: 3700, p99: 4700, frames: 220, longTasks: 22, heapUsedMB: 72 },
    environments: [{ env: EPYC, metrics: { p50: 900, p95: 5000, p99: 6000, frames: 220, longTasks: 30, heapUsedMB: 72 }, blessed: { reason: "epyc" } }],
  };
  const epycRun = { p50: 950, p95: 5100, p99: 6100, frames: 220, longTasks: 31, heapUsedMB: 73 };
  // The EPYC leg reads EPYC's numbers: a pass that the Xeon entry would have called a regression.
  assert.equal(pickBaselineEntry(file, EPYC).blessed.reason, "epyc");
  const epyc = compareToBaseline(epycRun, file, EPYC, { strict: true });
  assert.equal(epyc.outcome, "pass");
  assert.equal(epyc.environment, `${EPYC.adapter} | ${EPYC.cpu}`);
  assert.equal(epyc.baseline.p50, 900);
  // ... and a real EPYC regression is red under STRICT.
  assert.equal(compareToBaseline({ ...epycRun, p50: 1500 }, file, EPYC, { strict: true }).outcome, "regressed");
  // The Xeon leg still reads the top-level (first) entry.
  assert.equal(compareToBaseline(epycRun, file, XEON, { strict: true }).outcome, "regressed");
  assert.equal(compareToBaseline({ ...epycRun, p50: 510, p95: 3700, p99: 4700, longTasks: 22 }, file, XEON).outcome, "pass");
  // The same cpu on another llvmpipe build (train #10790: LLVM 20 vs a LLVM 21 entry) is another environment.
  for (const env of [{ ...XEON, adapter: EPYC.adapter }, { ...EPYC, cpu: "AMD EPYC 9V74 80-Core Processor x4" }]) {
    for (const strict of [false, true]) {
      const r = compareToBaseline({ p50: 99999, p95: 99999, p99: 99999 }, file, env, { strict });
      assert.equal(r.outcome, "no-baseline", `${env.cpu} strict=${strict}`);
      assert.deepEqual(r.regressions, []);
      assert.deepEqual(r.deltas, {}, "no ratio is computed against another environment");
      assert.equal(r.baseline, null);
    }
  }
});

// #10894: a runner class the file does not name is ungated. The notice says so; the leg stays green.
test("a recorded environment with no entry is no-baseline under strict and not, and the notice names the key, says UNGATED, and names the bless step", () => {
  const XEON = { ...ENV, adapter: "ANGLE (Mesa, llvmpipe (LLVM 21.1.8 256 bits), OpenGL 4.5)", cpu: "Intel(R) Xeon(R) 6975P-C x4" };
  const OTHER = { ...XEON, cpu: "AMD EPYC 9V74 80-Core Processor x4" };
  const file = { env: XEON, metrics: { p50: 500, p95: 3700, p99: 4700, longTasks: 22, heapUsedMB: 72 } };
  const measured = { p50: 99999, p95: 99999, p99: 99999, longTasks: 99, heapUsedMB: 200 };
  const key = `${OTHER.adapter} | ${OTHER.cpu}`;
  const bless = "bless this runner class (the existing CI bless job)";
  for (const strict of [false, true]) {
    const report = compareToBaseline(measured, file, OTHER, { strict });
    assert.equal(report.outcome, "no-baseline", `strict=${strict}`);
    assert.notEqual(report.outcome, "pass");
    assert.deepEqual(report.regressions, []);
    assert.deepEqual(report.deltas, {});
    const notice = ungatedNotice(report);
    assert.ok(notice);
    // Exact lines: the key, UNGATED on the summary, the bless step, and no "pass" verdict word.
    assert.equal(notice.warning, `::warning title=perf-frametime ungated::${key}: no baseline entry; frame time NOT compared; ${bless}`);
    assert.equal(notice.summary, `UNGATED ${key}: no baseline entry; frame time NOT compared; ${bless}`);
    assert.equal(notice.summary.slice(0, "UNGATED".length), "UNGATED");
  }
  const same = { p50: 500, p95: 3700, p99: 4700, longTasks: 22, heapUsedMB: 72 };
  const pass = compareToBaseline(same, file, XEON, { strict: true });
  assert.equal(pass.outcome, "pass");
  assert.equal(ungatedNotice(pass), null, "a pass is not reported as ungated");
  assert.equal(ungatedNotice({ outcome: "regressed", environment: key }), null);
  assert.equal(ungatedNotice({ outcome: "env-drift", environment: key }), null);
  assert.equal(ungatedNotice({ outcome: "not-comparable", environment: key }), null);
  assert.equal(ungatedNotice(null), null);
  // The notice does not widen a tolerance: the ratios stay the ones this file shipped.
  assert.deepEqual(
    [REGRESSION.p50Ratio, REGRESSION.p95Ratio, REGRESSION.p99Ratio, REGRESSION.longTasksDelta, REGRESSION.heapRatio],
    [1.2, 1.25, 1.35, 8, 1.3],
  );
});

test("a bless upserts only its own environment's entry and stamps the file", () => {
  const stamp = (data, reason) => ({ sha: "s", reason, at: "t", hash: JSON.stringify(data).length });
  const XEON = { ...ENV, cpu: "Intel(R) Xeon(R) 6975P-C x4" };
  const prev = { scenario: { track: "monza" }, env: XEON, metrics: { p50: 500 }, _blessed: { sha: "old", reason: "xeon", at: "t0", hash: "h" } };
  // A new environment is appended; the first entry and its provenance are kept.
  const a = upsertBaselineEntry(prev, { scenario: { track: "monza" }, env: ENV, metrics: { p50: 900 } }, "epyc", stamp);
  assert.deepEqual([a.env, a.metrics, a.blessed], [XEON, { p50: 500 }, { sha: "old", reason: "xeon", at: "t0" }]);
  assert.deepEqual(a.environments, [{ env: ENV, metrics: { p50: 900 }, blessed: { sha: "s", reason: "epyc", at: "t" } }]);
  assert.equal(a._blessed.reason, "epyc", "bless-artifacts reads the run's reason at the top level");
  // A re-bless of a known environment replaces its row in place.
  const b = upsertBaselineEntry(a, { scenario: { track: "monza" }, env: ENV, metrics: { p50: 880 } }, "epyc again", stamp);
  assert.equal(b.environments.length, 1);
  assert.equal(b.environments[0].metrics.p50, 880);
  assert.equal(b.metrics.p50, 500);
  // Re-blessing the first environment rewrites the top level and keeps the others.
  const c = upsertBaselineEntry(b, { scenario: { track: "monza" }, env: XEON, metrics: { p50: 520 } }, "xeon again", stamp);
  assert.equal(c.metrics.p50, 520);
  assert.equal(c.blessed.reason, "xeon again");
  assert.equal(c.environments[0].metrics.p50, 880);
  // No file yet: the run's entry is the first.
  const d = upsertBaselineEntry(null, { scenario: {}, env: ENV, metrics: { p50: 1 } }, "first", stamp);
  assert.deepEqual([d.env, d.metrics, d.environments], [ENV, { p50: 1 }, undefined]);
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
// #16440: short samples do not fail on tail percentiles; exact counts gate every runner; bless cannot sneak slower numbers.
test("16440 — 49 frames cannot fail on p99; raised draws fail; unknown runner fails raised draws; bless without acceptedGrowth fails", () => {
  assert.equal(MIN_PERCENTILE_FRAMES, 200);
  assert.deepEqual(EXACT_COUNT_KEYS, ["draws", "passes", "shaderBuilds"]);
  const baseline = {
    env: ENV,
    counts: { draws: 400, passes: 12, shaderBuilds: 30 },
    metrics: { p50: 20, p95: 28, p99: 35, max: 40, frames: 49, longTasks: 2, heapUsedMB: 100, draws: 400, passes: 12, shaderBuilds: 30 },
  };
  const awfulTail = { p50: 20, p95: 99, p99: 99, max: 99, frames: 49, longTasks: 2, heapUsedMB: 100, draws: 400, passes: 12, shaderBuilds: 30 };
  const tail = compareToBaseline(awfulTail, baseline, ENV);
  assert.equal(tail.outcome, "pass", "49 frames: p99 is trend-only");
  assert.equal(tail.trendOnly, true);

  const moreDraws = { ...awfulTail, draws: 401 };
  const drawFail = compareToBaseline(moreDraws, baseline, ENV);
  assert.equal(drawFail.outcome, "regressed");
  assert.ok(drawFail.regressions.some((r) => r.includes("draws 401 > cap 400")));

  const OTHER = { ...ENV, cpu: "AMD EPYC 9V74 80-Core Processor x4" };
  const file = { env: ENV, counts: baseline.counts, metrics: baseline.metrics };
  const unknownRaised = { p50: 20, p95: 28, p99: 35, frames: 49, draws: 500, passes: 12, shaderBuilds: 30 };
  const unk = compareToBaseline(unknownRaised, file, OTHER);
  assert.equal(unk.outcome, "regressed", "no time baseline still judges counts");
  assert.equal(unk.outcome, "regressed");

  const prev = { metrics: { p50: 20, p95: 28, p99: 35, frames: 220, longTasks: 2, heapUsedMB: 100, draws: 400 } };
  const slower = { p50: 30, p95: 28, p99: 35, frames: 220, longTasks: 2, heapUsedMB: 100, draws: 400 };
  assert.equal(assertBaselineUpdateAllowed(prev, slower).ok, false);
  assert.equal(assertBaselineUpdateAllowed({ ...prev, acceptedGrowth: { p50: true } }, slower).ok, true);
  assert.deepEqual(referenceCounts(file), baseline.counts);
  assert.deepEqual(countRegressions({ draws: 401 }, baseline.counts), ["draws 401 > cap 400 (exact count)"]);
  const committed = loadBaseline();
  assert.ok(committed.counts && committed.counts.draws > 0);
  assert.ok(countRegressions({ draws: committed.counts.draws + 1, passes: 1, shaderBuilds: 1 }, referenceCounts(committed)).length > 0);
  const blessGate = assertBaselineUpdateAllowed({ metrics: committed.metrics }, { ...committed.metrics, p50: committed.metrics.p50 + 1 });
  assert.equal(blessGate.ok, false, "33-frame blessed entry: any slower p50 without acceptedGrowth is rejected");
  const countBless = assertBaselineUpdateAllowed(committed, { ...committed.metrics, draws: committed.counts.draws + 1 }, { baseline: committed });
  assert.equal(countBless.ok, false, "bless cannot raise file-level draws without acceptedGrowth");
});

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
