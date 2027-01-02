// BenchRun (js/perf/bench-run.js): the BENCHMARK plan; BenchSummary (js/perf/bench-summary.js): its pure summary. The run itself reloads a real page
// across renderer paths; what a test can pin is the leg order, the path prefs and the arithmetic the file is read by.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";
import { seedSaveMigrate } from "../helpers/seed-save-migrate.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { makeStorage } from "../helpers/storage-faults.mjs";
import { loadDom } from "../helpers/dom-vm.mjs";
import { compare, report, unwrap } from "../../tools/perf/bench-compare.mjs";

const SRC = readFileSync(join(ROOT, "js/perf/bench-run.js"), "utf8");
const SPANS = readFileSync(join(ROOT, "js/perf/spans.js"), "utf8");
const SUMMARY = readFileSync(join(ROOT, "js/perf/bench-summary.js"), "utf8");
function bootPerf(ctx) {
  if (ctx.__perfSpansBooted) return;
  vm.runInContext(SPANS, ctx, { filename: absSrc("js/perf/spans.js") });
  vm.runInContext(SUMMARY, ctx, { filename: absSrc("js/perf/bench-summary.js") });
  ctx.__perfSpansBooted = true;
}
function benchIn(ctx) {
  vm.runInNewContext(SPANS, ctx, { filename: absSrc("js/perf/spans.js") });
  vm.runInNewContext(SUMMARY, ctx, { filename: absSrc("js/perf/bench-summary.js") });
  loadDom(ctx);   // Dom.paintPressed (#9652): dom.js loads long before this module
  return vm.runInNewContext(SRC + "\n;BenchRun", ctx, { filename: absSrc("js/perf/bench-run.js") });
}
function benchInContext(ctx) {
  bootPerf(ctx);
  loadDom(ctx);   // Dom.paintPressed (#9652): dom.js loads long before this module
  return vm.runInContext(SRC + "\n;BenchRun", ctx, { filename: absSrc("js/perf/bench-run.js") });
}
const load = () => benchIn({ performance: { now: () => 0 } });
const S = (() => { const ctx = { performance: { now: () => 0 } }; benchIn(ctx); return vm.runInNewContext("BenchSummary", ctx); })();
const J = (x) => JSON.parse(JSON.stringify(x));   // the VM's arrays and objects carry its realm's prototypes

const leg = (api, p50s, extra) => Object.assign({ path: api, api, state: "done",
  entry: { cold: { buildMs: 4000, goMs: 24000 }, warm: { buildMs: 900, goMs: 7000 } },   // entry = buildMs: goMs adds the start lights
  gpuTest: { reason: "complete", gpuTimer: { supported: false }, fill: { msPerFullFrame: 6 }, mirrorMs: 2,
    phases: [{ id: "default", p50: p50s[0], p95: p50s[0] + 4, fps: 60, links: 0, pipes: 0 }, { id: "s100", p50: p50s[1], p95: p50s[1] + 4, fps: 40, links: 1, pipes: 0 }] } }, extra);

test("bench-run: the path test alternates WebGPU, WebGL2, WebGL2, WebGPU and seeds 42; nothing runs at load", () => {
  const B = load();
  const paths = B.TESTS.find((t) => t.id === "paths");
  assert.deepEqual(J(paths.legs.map((l) => l.path)), ["webgpu", "webgl2", "webgl2", "webgpu"]);
  assert.ok(paths.legs.every((l) => l.kind === "gpu"));
  assert.equal(B.SEED, 42);
  const plan = B.newPlan("paths", { backend: null, threePath: null });
  assert.equal(plan.state, "running");
  assert.equal(plan.i, 0);
  assert.deepEqual(J(plan.legs.map((l) => l.state)), ["pending", "pending", "pending", "pending"]);
  assert.deepEqual(J(plan.prefs), { backend: null, threePath: null });
  assert.equal(B.newPlan("nope", {}).test, "paths");
});

test("bench-run: WEATHER & TRACKS and GARAGE run on the player's own renderer (no path switch)", () => {
  const B = load();
  const races = B.TESTS.find((t) => t.id === "races"), garage = B.TESTS.find((t) => t.id === "garage");
  assert.ok(races.legs.length >= 4 && races.legs.every((l) => l.kind === "race" && l.path === null && l.track && l.weather && l.tod));
  assert.ok(races.legs.some((l) => l.weather === "rain") && races.legs.some((l) => l.tod === "night"));
  assert.deepEqual(J(garage.legs.map((l) => [l.kind, l.path])), [["garage", null]]);
  const plan = B.newPlan("races", {});
  assert.equal(plan.legs[0].track, races.legs[0].track);
  assert.notEqual(plan.legs[0], races.legs[0]);   // a copy: running a plan never edits the test table
});

test("bench-run scenes: one row per race and per garage step; an unfinished leg keeps a row with its state", () => {
  const B = load();
  const st = (id, p50) => ({ id, p50, p95: p50 + 5, p99: p50 + 9, fps: 50, links: 0, pipes: 1 });
  const rows = J(S.scenes([
    { kind: "gpu", state: "done", gpuTest: { phases: [] } },
    { kind: "race", label: "Monza rain", state: "done", entry: { cold: { buildMs: 5000, goMs: 25000 } }, steps: [st("race", 22)] },
    { kind: "race", label: "Spa rain", state: "failed", reason: "race ended early: hidden" },
    { kind: "garage", label: "Garage", state: "done", entry: { cold: { goMs: 1200 } }, steps: [st("idle", 16.7), st("livery 1", 18)] },
  ]));
  assert.deepEqual(rows.map((r) => r.label), ["Monza rain", "Spa rain", "Garage · idle", "Garage · livery 1"]);
  assert.equal(rows[0].p99, 31);
  assert.equal(rows[0].coldMs, 5000);
  assert.deepEqual([rows[1].state, rows[1].reason], ["failed", "race ended early: hidden"]);
  assert.equal(rows[3].coldMs, 1200);
});

test("bench-run pathPrefs: three.js plus THREE PATH (tlxForceGL 0 = WebGPU, 1 = WebGL2); null keeps the player's", () => {
  const B = load();
  assert.deepEqual(J(B.pathPrefs("webgpu", null)), { backend: "three", threePath: "0" });
  assert.deepEqual(J(B.pathPrefs("webgl2", null)), { backend: "three", threePath: "1" });
  const mine = { backend: "webgl2", threePath: null };
  assert.equal(B.pathPrefs(null, mine), mine);
});

test("bench-run's median home PerfSpans.medianMean: odd, even, empty, and nulls skipped (#9200)", () => {
  const P = vm.runInNewContext(SPANS + ";PerfSpans", { performance: { now: () => 0 } }, { filename: absSrc("js/perf/spans.js") });
  assert.equal(P.medianMean([3, 1, 2]), 2);
  assert.equal(P.medianMean([4, 1, 2, 3]), 2.5);
  assert.equal(P.medianMean([]), null);
  assert.equal(P.medianMean([null, 5, undefined]), 5);
  // The upper-middle median the other perf readers share: even takes the higher of the middle pair.
  assert.equal(P.median([4, 1, 2, 3]), 3);
  assert.equal(P.median([3, 1, 2]), 2);
  assert.equal(P.median([]), null);
});

test("bench-run summarize: per bound api, medians over finished legs only; failed and reloaded legs do not count", () => {
  const B = load();
  const s = J(S.summarize([
    leg("webgpu", [17, 30]), leg("webgl2", [20, 40]), leg("webgl2", [22, 44]), leg("webgpu", [19, 34]),
    { path: "webgpu", state: "reloaded", reason: "the page reloaded during this leg" },
    leg("webgpu", [99, 99], { state: "failed" }),
  ]));
  assert.deepEqual(Object.keys(s).sort(), ["webgl2", "webgpu"]);
  assert.equal(s.webgpu.legs, 2);
  assert.equal(s.webgpu.phases.default.p50, 18);
  assert.equal(s.webgpu.phases.s100.p50, 32);
  assert.equal(s.webgl2.phases.default.p95, 25);
  assert.equal(s.webgl2.fill, 6);
  assert.equal(s.webgl2.coldMs, 4000);
  assert.equal(s.webgl2.warmMs, 900);
  assert.equal(s.webgl2.links, 2);
  assert.equal(s.webgpu.gpuTimer, false);
});

test("bench-run summarize: a leg that fell back is filed under the api that actually drew", () => {
  const B = load();
  const s = J(S.summarize([leg("webgl2", [20, 40], { path: "webgpu" })]));
  assert.deepEqual(Object.keys(s), ["webgl2"]);
});

test("bench-run: ONE LAP, QUICK PATHS and LIVERY EDIT plans; QUICK PATHS is one Monza lap per three.js path", () => {
  const B = load();
  const one = B.TESTS.find((t) => t.id === "lap"), quick = B.TESTS.find((t) => t.id === "quick"), liv = B.TESTS.find((t) => t.id === "livery");
  assert.deepEqual(J(one.legs.map((l) => [l.kind, l.path, l.track, l.weather])), [["lap", null, "monza", "dry"]]);
  assert.deepEqual(J(quick.legs.map((l) => [l.kind, l.path])), [["lap", "webgpu"], ["lap", "webgl2"]]);
  assert.deepEqual(J(liv.legs.map((l) => [l.kind, l.path])), [["livery", null]]);
  const plan = B.newPlan("quick", { backend: null, threePath: null });
  assert.deepEqual(J(plan.legs.map((l) => [l.state, l.label])), [["pending", "Lap WEBGPU"], ["pending", "Lap WEBGL2"]]);
  assert.deepEqual(J(B.pathPrefs(plan.legs[1].path, null)), { backend: "three", threePath: "1" });
});

test("bench-run: every test names its duration in its help line and keeps a short chip label", () => {
  const B = load();
  for (const t of B.TESTS) {
    assert.ok(/About \d+ min\.$/.test(t.help), t.id + " help names its duration: " + t.help);
    assert.ok(t.label.length <= 16, t.id + " label " + t.label);
  }
  assert.equal(new Set(B.TESTS.map((t) => t.id)).size, B.TESTS.length);
});

test("bench-run overs / growth: frames past 33 and 50 ms; counter growth only where both samples hold a number", () => {
  const B = load();
  assert.deepEqual(J(S.overs([16, 17, 34, 40, 51, 16, 16, 16, 16, 16])), { n33: 3, n50: 1, over33: 30 });
  assert.deepEqual(J(S.overs([])), { n33: 0, n50: 0, over33: null });
  assert.deepEqual(J(S.growth({ textures: 40, geometries: 70, texMB: 12.5, flapSets: null }, { textures: 40, geometries: 72, texMB: 12.25, flapSets: 2 })),
    { textures: 0, geometries: 2, texMB: -0.25 });
});

test("bench-run scenes: a lap row carries its lap time; livery edits carry edit ms and a GPU growth row", () => {
  const B = load();
  const st = (id, extra) => Object.assign({ id, p50: 16.7, p95: 20, p99: 33, fps: 59, n33: 1, n50: 0, links: 0, pipes: 0 }, extra);
  const rows = J(S.scenes([
    { kind: "lap", label: "Lap WEBGPU", state: "done", entry: { cold: { buildMs: 3000, goMs: 20000 } }, steps: [st("lap", { lapS: 92.4 })] },
    { kind: "lap", label: "Lap WEBGL2", state: "failed", reason: "no timed lap in 4 min" },
    { kind: "livery", label: "Livery", state: "done", entry: { cold: { goMs: 250 } }, steps: [st("finish", { editMs: 41 }), { id: "sponsors (none)", editMs: null }],
      mem: { growth: { textures: 0, geometries: 3, texMB: 0.5 } } },
  ]));
  assert.deepEqual(rows.map((r) => r.label), ["Lap WEBGPU", "Lap WEBGL2", "Livery · finish", "Livery · sponsors (none)", "Livery · GPU growth"]);
  assert.deepEqual([rows[0].time, rows[0].n33, rows[0].coldMs], ["92.4 s", 1, 3000]);
  assert.equal(rows[1].state, "failed");
  assert.deepEqual([rows[2].time, rows[2].coldMs], ["41 ms", 250]);
  assert.equal(rows[3].time, null);
  assert.deepEqual([rows[4].state, rows[4].reason], ["growth", "textures 0 · geometries +3 · texture MB +0.5"]);
  assert.equal(J(S.scenes([{ kind: "livery", label: "Livery", state: "done", steps: [], mem: { growth: {} } }]))[0].reason, "no counters on this renderer");
});

test("bench-run: wake lock is held while a plan runs, re-acquired on visible, released on stop, silent without the API", async () => {
  const mk = (wakeLock, vis = "visible") => {
    const store = {}; const handlers = {}; const calls = [];
    const ctx = { performance: { now: () => 0 }, navigator: { wakeLock }, setTimeout: () => 0, Log: { info: (_c, m) => calls.push(m) },
      localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; }, removeItem: (k) => { delete store[k]; } },
      location: { reload() {} }, document: { visibilityState: vis, addEventListener: (n, f) => { handlers[n] = f; }, getElementById: () => null, querySelectorAll: () => [] } };
    const B = benchIn(ctx);
    return { B, ctx, handlers, calls };
  };
  const lockApi = () => { const s = { n: 0, released: 0, sentinels: [] };
    s.request = async (t) => { assert.equal(t, "screen"); s.n++; const x = { released: false, release: async () => { x.released = true; s.released++; } }; s.sentinels.push(x); return x; };
    return s; };
  const api = lockApi();
  const { B, ctx, handlers } = mk(api);
  B.create({});
  assert.equal(typeof handlers.visibilitychange, "function");
  B.run("current");
  await new Promise((r) => setTimeout(r, 0));
  await B.wake.acquire();   // run() already asked; the held lock is not requested twice
  assert.equal(api.n, 1);
  api.sentinels[0].released = true;   // the browser dropped it when the page hid
  handlers.visibilitychange();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(api.n, 2);
  B.stop();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(api.sentinels[1].released, true);
  void ctx;
});

test("bench-run: no wake lock API is silent; a refused request is logged and does not throw", async () => {
  const mk = (navigator) => { const logs = []; const store = {};
    const B = benchIn({ performance: { now: () => 0 }, navigator, Log: { info: (_c, m) => logs.push(m) },
      localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; }, removeItem() {} } });
    return { B, logs }; };
  const none = mk({});
  await none.B.wake.acquire(); none.B.wake.release();
  assert.deepEqual(none.logs, []);   // unsupported: nothing logged, nothing shown
  let asked = 0;
  const refuse = mk({ wakeLock: { request: async () => { asked++; throw Object.assign(new Error("x"), { name: "NotAllowedError" }); } } });
  await refuse.B.wake.acquire(); refuse.B.wake.release();
  assert.equal(asked, 1);
  assert.ok(refuse.logs.some((m) => /wake lock refused NotAllowedError/.test(m)));
});

// A quota-limited origin: GameStore.rawSet returns false past the quota (store.js catches and never throws).
function quotaRun(quota, keys = {}) {
  const ls = new Map(Object.entries(keys)), reloads = [], logs = [];
  const used = () => [...ls].reduce((n, [k, v]) => n + k.length + v.length, 0);
  const localStorage = { get length() { return ls.size; }, key: (i) => [...ls.keys()][i] ?? null,
    getItem: (k) => (ls.has(k) ? ls.get(k) : null), removeItem: (k) => { ls.delete(k); },
    setItem: (k, v) => { const was = ls.get(k); ls.set(k, String(v)); if (used() > quota) { if (was == null) ls.delete(k); else ls.set(k, was); throw new Error("QuotaExceededError"); } } };
  const full = (k) => (k.indexOf("apex26.") === 0 ? k : "apex26." + k);
  const store = { raw: (k) => localStorage.getItem(full(k)), rawDel: (k) => { localStorage.removeItem(full(k)); return true; },
    rawSet: (k, v) => { try { localStorage.setItem(full(k), v); return true; } catch (_) { return false; } } };
  const ctx = { performance: { now: () => 0 }, setTimeout: () => 0, localStorage, GameStore: { store }, Log: { info: (_c, m) => logs.push(m) },
    location: { reload() { reloads.push(1); } } };
  const B = benchIn(ctx);
  return { B, ls, reloads, logs };
}

test("bench-run: a refused plan write reloads nothing, pins no renderer and leaves no plan (#5006)", () => {
  const career = "x".repeat(3000);
  const r = quotaRun(4000, { "apex26.career.slot1": career, "apex26.gfxBackend": "glx" });
  assert.equal(r.B.run("quick"), false, "refused");
  assert.equal(r.reloads.length, 0, "no reload");
  assert.equal(r.ls.get("apex26.gfxBackend"), "glx", "the player's renderer is untouched");
  assert.equal(r.ls.has("apex26.tlxForceGL"), false);
  assert.equal(r.ls.has("apex26.benchRun"), false, "no half-written plan");
  assert.equal(r.ls.get("apex26.career.slot1"), career, "the save is untouched");
  assert.equal(r.logs.filter((m) => /refused/.test(m)).length, 1);
});

test("bench-run: a refused save whose restore rejects is logged and named in the notice (#13503 m1)", async () => {
  const career = "x".repeat(3000);
  const ls = new Map(Object.entries({ "apex26.career.slot1": career, "apex26.gfxBackend": "glx" }));
  const plain = makeStorage(ls);
  const used = () => [...ls].reduce((n, [k, v]) => n + k.length + v.length, 0);
  const localStorage = { get length() { return plain.length; }, key: (i) => plain.key(i),
    getItem: (k) => plain.getItem(k), removeItem: (k) => plain.removeItem(k),
    setItem: (k, v) => { const was = ls.get(k); plain.setItem(k, v); if (used() > 4000) { if (was == null) ls.delete(k); else ls.set(k, was); throw new Error("QuotaExceededError"); } } };
  const full = (k) => (k.indexOf("apex26.") === 0 ? k : "apex26." + k);
  const store = { raw: (k) => localStorage.getItem(full(k)), rawDel: (k) => { localStorage.removeItem(full(k)); return true; },
    rawSet: (k, v) => { try { localStorage.setItem(full(k), v); return true; } catch (_) { return false; } },
    write() {}, get: (_k, d) => d,
    mirrorFlush: async () => { throw new Error("mirror restore rejected"); } };
  const logs = [];
  const dom = makeDom(), doc = dom.document, timers = new Map();
  const panel = dom.byId("pm-panel-graphics"), dialog = dom.byId("bench");
  dialog.appendChild(dom.byId("bench-body")); dialog.appendChild(dom.byId("bench-back"));
  doc.getElementById = (id) => doc.querySelector("#" + id);
  const ctx = vm.createContext({ document: doc, performance: { now: () => 0 }, setTimeout(fn, ms) { timers.set(ms, fn); return 0; },
    localStorage, GameStore: { store }, Log: { info: (_c, m) => logs.push(m) }, location: { reload() {} } });
  vm.runInContext(SPANS, ctx, { filename: absSrc("js/perf/spans.js") });
  vm.runInContext(SUMMARY, ctx, { filename: absSrc("js/perf/bench-summary.js") });
  loadDom(ctx);
  vm.runInContext(SRC + "\nBenchRun.create({});", ctx, { filename: absSrc("js/perf/bench-run.js") });
  timers.get(400)();
  panel.querySelector("#pm-bench-open").click();
  const B = vm.runInContext("BenchRun", ctx);
  assert.equal(B.run("quick"), false, "refused");
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  assert.equal(logs.find((m) => m === "BenchRun refused: restore failed: mirror restore rejected"),
    "BenchRun refused: restore failed: mirror restore rejected", logs.join(" | "));
  assert.equal(dialog.querySelector('[role="status"]').textContent,
    "BENCHMARK needs free storage: nothing was run (restore failed: mirror restore rejected) (recorders failed: mirror restore rejected)");
});

test("bench-run: a post-finish restore whose mirrorFlush rejects is logged and still reloads", async () => {
  const B0 = load(), plan = B0.newPlan("quick", { backend: "glx", threePath: null });
  plan.state = "complete"; plan.show = false;
  plan.restoreAfter = { "apex26.gfxBackend": "glx" };
  const ls = new Map([["apex26.benchRun", JSON.stringify(plan)], ["apex26.gfxBackend", "three"]]);
  const localStorage = makeStorage(ls);
  const full = (k) => (k.indexOf("apex26.") === 0 ? k : "apex26." + k);
  const store = { raw: (k) => localStorage.getItem(full(k)), rawDel: (k) => { localStorage.removeItem(full(k)); return true; },
    rawSet: (k, v) => { localStorage.setItem(full(k), v); return true; },
    write: (k, v) => { if (v === undefined) localStorage.removeItem(full(k)); else localStorage.setItem(full(k), JSON.stringify(v)); return true; },
    get: (_k, d) => d, mirrorFlush: async () => { throw new Error("mirror restore rejected"); } };
  const logs = [], reloads = [], boot = [];
  const ctx = vm.createContext({ localStorage, performance: { now: () => 0 }, location: { reload: () => reloads.push(1) },
    document: { hidden: false, getElementById: () => null, addEventListener() {} }, setTimeout: (fn, ms) => { if (ms === 0) boot.push(fn); return 0; },
    Log: { info: (_c, m) => logs.push(m) }, GameStore: { store } });
  const B = benchInContext(ctx);
  B.create({ state: "menu" });
  ctx.setTimeout = (fn) => setImmediate(fn);
  boot.forEach((fn) => fn());
  for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r));
  assert.equal(logs.find((m) => m === "BenchRun restore failed: mirror restore rejected"),
    "BenchRun restore failed: mirror restore rejected", logs.join(" | "));
  assert.equal(reloads.length, 1, "the results reopen still reloads after a logged restore failure");
});

test("bench-run: with room the plan is saved before the leg pins its renderer, and skips the disposable caches", () => {
  const r = quotaRun(1e6, { "apex26.gfxBackend": "glx", "apex26.api.feed": "{}", "apex26.realrace.x": "{}", "apex26.hudLayout": "null" });
  assert.equal(r.B.run("quick"), true);
  assert.equal(r.reloads.length, 1);
  const plan = JSON.parse(r.ls.get("apex26.benchRun"));
  assert.deepEqual(Object.keys(plan.restore).sort(), ["apex26.gfxBackend", "apex26.hudLayout"]);
  assert.equal(plan.legs[0].state, "booting");
  assert.equal(r.ls.get("apex26.gfxBackend"), "three");
  assert.equal(r.ls.get("apex26.tlxForceGL"), "0", "first QUICK PATHS leg is WebGPU");
});

test("graphics check compares one setting at a time, bracketed by current settings in both scenes", () => {
  const B = load(), plan = B.newPlan("graphics", {});
  assert.deepEqual(J(plan.legs.map(l => l.variant)), ["base", "resolution", "mirror", "base", "base", "mirror", "resolution", "base"]);
  assert.ok(plan.legs.slice(0, 4).every(l => l.weather === "dry" && l.tod === "day"));
  assert.ok(plan.legs.slice(4).every(l => l.weather === "rain" && l.tod === "night"));
  const results = plan.legs.map(l => ({ ...l, state: "done", api: "webgpu", steps: [{
    frames: 900, p95: { base: 30, mirror: 20, resolution: 26 }[l.variant], tier: 2,
    scale: l.variant === "resolution" ? 0.75 : 1, mirror: l.variant !== "mirror",
  }] }));
  assert.match(S.graphicsAdvice(results), /rear-view mirror off.*10 ms.*10 ms/);
  results[4].steps[0].p95 = 45;
  assert.equal(S.graphicsAdvice(results), "Keep your current settings. Neither change showed a repeatable frame-time improvement across both scenes.");
  assert.equal(S.graphicsAdvice(results.filter(l => l.variant !== "base")), "Insufficient comparable samples. Try again with the game in the foreground.");
});

test("a graphics check survives the reload it initiated, and backgrounding a new leg cancels it", async () => {
  const data = new Map(), ls = { get length() { return data.size; }, key: i => [...data.keys()][i],
    getItem: k => data.get(k) ?? null, setItem: (k,v) => data.set(k,v), removeItem: k => data.delete(k) };
  const page = () => {
    const visibility = [];
    const document = { hidden: false, getElementById: () => null, addEventListener: (type, fn) => { if (type === "visibilitychange") visibility.push(fn); } };
    const hide = () => { document.hidden = true; visibility.forEach(fn => fn()); };
    const ctx = { localStorage: ls, document, location: { reload: hide }, setTimeout: () => 0 };
    const B = benchIn(ctx);
    B.create({ state: "menu" });
    return { B, hide };
  };
  assert.equal(page().B.run("graphics"), true);
  await new Promise(resolve => setImmediate(resolve));
  const plan = () => JSON.parse(ls.getItem("apex26.benchRun"));
  assert.equal(plan().state, "running");
  ls.setItem("apex26.phoneRec", "temporary");
  page().hide();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(plan().state, "stopped");
  assert.equal(ls.getItem("apex26.phoneRec"), null);
});

test("graphics check times 30 FPS draws on a 120 Hz display and so does an advanced race, which keeps the callback rate beside it (#15635 M11)", async () => {
  async function measureLeg(id, prefs = {}) {
    const game = { state: "menu", player: { lastLap: 0 } }, timers = new Map(), data = new Map(), lap = id === "lap";
    let raf, now = 0;
    const ctx = vm.createContext({
      performance: { now: () => now }, setTimeout: (cb, ms) => timers.set(ms, cb),
      requestAnimationFrame: cb => { raf = cb; },
      localStorage: { getItem: k => data.get(k), setItem: (k, v) => data.set(k, v) },
      SoakRun: { start() { game.state = "race"; return true; }, active: () => true, stop() {} },
      GLX: { getRenderScale: () => 1, setRenderScale() {} },
      PerfGov: { autoRes: () => true, tierHold: () => false, setTierHold() {}, setAutoRes() {}, tier: () => 0 },
      RendererPicker: { liveThreeApi: () => "webgpu" },
    });
    bootPerf(ctx);
    for (const module of ["render-rate", "gpu-test-run"]) {
      const source = "js/perf/" + module + ".js";
      vm.runInContext(readFileSync(absSrc(source), "utf8"), ctx, { filename: absSrc(source) });
    }
    const rate = vm.runInContext("RenderRate", ctx);
    rate.setMode("30");
    const B = benchInContext(ctx);
    const plan = B.newPlan(id, prefs);
    plan.legs = plan.legs.slice(0, 1);
    plan.legs[0].state = "booting";
    data.set(B.KEY, JSON.stringify(plan));
    for (let i = 0; i < 600; i++) {   // the rate gate has learned the screen's rate
      now += 1000 / 120;
      rate.gate(1 / 120, 1000 / 120, false, true);
    }
    B.create(game);
    timers.get(0)();
    await new Promise(resolve => setImmediate(resolve));
    if (!lap) timers.get(5000)();
    await new Promise(resolve => setImmediate(resolve));
    for (let i = 0; i < 2400; i++) {
      if (lap && i === 1200) { game.paused = true; raf(now += 2500); raf(now += 2500); game.paused = false; }
      now += 1000 / 120;
      rate.gate(1 / 120, 1000 / 120, false, true);
      raf(now);
    }
    game.player.lastLap = 80;
    timers.get(lap ? 100 : 20000)();
    await new Promise(resolve => setImmediate(resolve));
    const leg = JSON.parse(data.get(B.KEY)).legs[0];
    assert.equal(leg.backend, "three");
    return leg;
  }
  const graphics = (await measureLeg("graphics")).steps[0], advanced = (await measureLeg("races")).steps[0];
  assert.equal(graphics.n33ThresholdMs, 25);
  assert.equal((await measureLeg("graphics", { backend: "three", threePath: "1" })).rendererMismatch, true);
  assert.equal(graphics.p95, 33.33);
  assert.equal(graphics.fps, 30);
  assert.equal(graphics.n33, graphics.frames);
  assert.equal(advanced.p95, 33.33);
  assert.equal(advanced.fps, 30, "frames drawn, not the screen's 120 callbacks");
  assert.equal(advanced.frameBasis, "drawn");
  assert.deepEqual(advanced.callbacks, { n: 2400, fps: 120 });
  assert.deepEqual([advanced.renderRate.start.mode, advanced.renderRate.end.mode, advanced.renderRate.start.tier], ["30", "30", 30]);
  assert.deepEqual([advanced.renderRate.drawn, advanced.renderRate.skipped], [600, 1800]);
  const lap = (await measureLeg("lap")).steps[0];
  assert.deepEqual([lap.lapS, lap.frameBasis, lap.fps, lap.max], [80, "drawn", 30, 33.33], "a 5 s pause mid-lap is not a frame");
});

test("Graphics opens the real Benchmark dialog for arrangement without running a test", () => {
  const dom = makeDom(), doc = dom.document, timers = new Map(), writes = [];
  const panel = dom.byId("pm-panel-graphics"), dialog = dom.byId("bench");
  const header = doc.createElement("header");
  header.className = "sheet-head"; dialog.appendChild(header); dialog.ownerDocument = doc;
  dialog.appendChild(dom.byId("bench-body")); dialog.appendChild(dom.byId("bench-back"));
  doc.getElementById = id => doc.querySelector("#" + id);
  const ctx = vm.createContext({document:doc, setTimeout(fn, ms){timers.set(ms,fn);},
    GameStore:{store:{raw(){return null;}, rawSet(...args){writes.push(args);}}}});
  vm.runInContext(SPANS, ctx, { filename: absSrc("js/perf/spans.js") });
  vm.runInContext(SUMMARY, ctx, { filename: absSrc("js/perf/bench-summary.js") });
  loadDom(ctx);   // Dom.paintPressed (#9652): dom.js loads long before this module
  vm.runInContext(SRC + "\nBenchRun.create({});", ctx, { filename: absSrc("js/perf/bench-run.js") });
  timers.get(400)();
  panel.querySelector("#pm-bench-open").click();
  assert.equal(dialog.hidden,false);
  assert.ok(dialog.querySelector('[aria-label="Test"]'));
  assert.deepEqual(writes,[]);
});

// #6638: the phone bridge's GitHub token is device-only (SaveSchemaRegistry). A benchmark must not copy it into its
// plan, and its restore must not write a token back that was revoked or forgotten while the run was going.
test("bench-run never snapshots or restores the device-only bridge token (#6638)", async () => {
  const REG = readFileSync(join(ROOT, "js/core/save-schema-registry.js"), "utf8");
  const run = async (legacy) => {
    const data = new Map([["apex26.bridgeToken", "ghp_secret"], ["apex26.gfxBackend", "glx"]]);
    const ls = { get length() { return data.size; }, key: i => [...data.keys()][i],
      getItem: k => data.get(k) ?? null, setItem: (k, v) => data.set(k, v), removeItem: k => data.delete(k) };
    const page = () => {
      const visibility = [];
      const document = { hidden: false, getElementById: () => null, addEventListener: (type, fn) => { if (type === "visibilitychange") visibility.push(fn); } };
      const ctx = vm.createContext({ localStorage: ls, document, location: { reload: () => { document.hidden = true; visibility.forEach(fn => fn()); } }, setTimeout: () => 0 });
      seedSaveMigrate(ctx);   // the registry reads SaveMigrate.SETUP.TEAM_ID at load (#16337)
      vm.runInContext(REG, ctx, { filename: absSrc("js/core/save-schema-registry.js") });
      const B = benchInContext(ctx);
      B.create({ state: "menu" });
      return { B, hide: () => ctx.location.reload() };
    };
    assert.equal(page().B.run("graphics"), true);
    await new Promise(resolve => setImmediate(resolve));
    const plan = JSON.parse(ls.getItem("apex26.benchRun"));
    assert.equal(plan.restore["apex26.gfxBackend"], "glx", "ordinary keys are still snapshotted");
    assert.equal("apex26.bridgeToken" in plan.restore, false, "the token is not copied into the plan");
    assert.doesNotMatch(ls.getItem("apex26.benchRun"), /ghp_secret/);
    if (legacy) { plan.restore["apex26.bridgeToken"] = "ghp_secret"; ls.setItem("apex26.benchRun", JSON.stringify(plan)); }
    ls.removeItem("apex26.bridgeToken");   // FORGET TOKEN (or a revoke) during the run
    page().hide();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual([JSON.parse(ls.getItem("apex26.benchRun")).state, ls.getItem("apex26.bridgeToken"), ls.getItem("apex26.gfxBackend")],
      ["stopped", null, "glx"], "a forgotten token stays gone" + (legacy ? " (older plan's snapshot)" : ""));
  };
  await run(false);
  await run(true);
});

// #9200 row 11 pin: bench-run's summary median is the MEAN of the middle pair on even lengths over the finite
// entries (saved even-length baselines must not shift when the copy moves to PerfSpans.medianMean).
test("bench-run summary median: odd → middle, even → mean of the middle pair, nulls skipped (#9200)", () => {
  const B = load();
  const one = (p50, mirrorMs) => ({ api: "webgl2", state: "done", entry: { cold: { buildMs: 4000 }, warm: { buildMs: 900 } },
    gpuTest: { fill: { msPerFullFrame: 6 }, mirrorMs, phases: [{ id: "default", p50, p95: p50 + 4, fps: 60 }] } });
  const run = (rows) => J(S.summarize(rows)).webgl2;
  assert.equal(run([one(20, 1), one(10, 2), one(13, 3)]).phases.default.p50, 13, "odd: the middle");
  assert.equal(run([one(20, 1), one(10, 2), one(13, 3), one(11, 4)]).phases.default.p50, 12, "even: mean of 11 and 13");
  assert.equal(run([one(10.001, 1), one(10.004, 2)]).phases.default.p50, 10, "rounded to 2 dp");
  assert.equal(run([one(10, null), one(11, 3), one(12, 5)]).mirrorMs, 4, "a null is skipped: even over [3, 5]");
  assert.equal(run([one(10, null)]).mirrorMs, null, "nothing finite: null");
});

// #9200 row 12 pin: the plan's save → load → clear round trip through GameStore.store's raw trio when the store
// exists, and straight localStorage when it does not; a blocked or corrupt store never throws.
test("bench-run plan storage round trip, GameStore present and absent (#9200)", async () => {
  const settle = () => new Promise((r) => setImmediate(r));
  const mk = (withStore, ls = new Map()) => {
    const localStorage = makeStorage(ls);
    const full = (k) => (k.indexOf("apex26.") === 0 ? k : "apex26." + k), via = [];
    const store = { raw: (k) => { via.push("raw"); return localStorage.getItem(full(k)); },
      rawSet: (k, v) => { via.push("rawSet"); localStorage.setItem(full(k), v); return true; },
      rawDel: (k) => { via.push("rawDel"); localStorage.removeItem(full(k)); return true; } };
    const ctx = { performance: { now: () => 0 }, setTimeout: () => 0, localStorage, Log: { info() {} }, location: { reload() {} } };
    if (withStore) ctx.GameStore = { store };
    return { B: benchIn(ctx), ls, via };
  };
  for (const withStore of [true, false]) {
    const r = mk(withStore);
    assert.equal(r.B.run("quick"), true, "saved");
    const plan = JSON.parse(r.ls.get("apex26.benchRun"));
    assert.equal(plan.state, "running");
    assert.equal(plan.legs[0].state, "booting");
    assert.equal(r.B.stop(), true, "loaded the running plan back");
    await settle();
    assert.equal(JSON.parse(r.ls.get("apex26.benchRun")).state, "stopped", "saved the stopped plan");
    assert.equal(r.B.stop(), false, "the stopped plan loads as not running");
    if (withStore) assert.ok(["raw", "rawSet"].every((k) => r.via.includes(k)), "through the store: " + r.via);
    else assert.deepEqual(r.via, []);
    // A corrupt plan loads as none (no throw).
    const bad = mk(withStore, new Map([["apex26.benchRun", "{"]]));
    assert.equal(bad.B.stop(), false);
  }
  // Blocked storage with no store: the plan write is refused, nothing throws, no plan is left.
  const ls = new Map();
  const blocked = { get length() { return ls.size; }, key: () => null, getItem: () => { throw new Error("SecurityError"); },
    setItem: () => { throw new Error("SecurityError"); }, removeItem: () => { throw new Error("SecurityError"); } };
  const B = benchIn({ performance: { now: () => 0 }, setTimeout: () => 0, localStorage: blocked, Log: { info() {} }, location: { reload() {} } });
  assert.equal(B.run("quick"), false);
  assert.equal(B.stop(), false);
  assert.equal(ls.size, 0);
});

// Characterization (#9276): the pure summary block, pinned on a recorded legs fixture before and after its carve.
test("bench-run summary block: summarize / scenes / overs / growth / graphicsAdvice match the recorded golden", async () => {
  const { LEGS, FRAMES, COUNTERS, graphicsResults } = await import("./fixtures/bench-legs.mjs");
  const GOLD = JSON.parse(readFileSync(join(ROOT, "tests/unit/fixtures/bench-summary-golden.json"), "utf8"));
  const B = load();
  assert.deepEqual(["overs", "growth", "summarize", "scenes", "graphicsAdvice"].filter((k) => k in B), [], "bench-run reads them through BenchSummary");
  assert.deepEqual(J(S.summarize(LEGS)), GOLD.summarize);
  assert.deepEqual(J(S.scenes(LEGS)), GOLD.scenes);
  // The third capture is all boundary values: 33.4 and an exact 50 now count as one and two missed refreshes (#15642).
  assert.deepEqual(J([0, 1, 3].map((i) => S.overs(FRAMES[i]))), [0, 1, 3].map((i) => GOLD.overs[i]));
  assert.deepEqual(J(S.overs(FRAMES[2])), { n33: 4, n50: 2, over33: 100 });
  assert.deepEqual(J(COUNTERS.map(([a, b]) => S.growth(a, b))), GOLD.growth);
  assert.deepEqual([S.graphicsAdvice(graphicsResults(B.newPlan("graphics", {}))), S.graphicsAdvice([])], GOLD.advice);
});

// One boot of a page whose localStorage holds `seed`: create() queues resume at 0 ms (the mount timers are dropped);
// every later sleep resolves on the next turn. Returns the page's reloads and the plan as resume() left it.
async function bootWith(seed, extra = {}) {
  const data = new Map(Object.entries(seed)), reloads = [];
  const ls = { get length() { return data.size; }, key: i => [...data.keys()][i],
    getItem: k => data.get(k) ?? null, setItem: (k, v) => data.set(k, v), removeItem: k => data.delete(k) };
  const boot = [];
  const ctx = vm.createContext(Object.assign({ localStorage: ls, performance: { now: () => 0 }, location: { reload: () => reloads.push(1) },
    document: { hidden: false, getElementById: () => null, addEventListener() {} }, setTimeout: (fn, ms) => { if (ms === 0) boot.push(fn); return 0; } }, extra));
  const B = benchInContext(ctx);
  B.create({ state: "menu" });
  ctx.setTimeout = (fn) => setImmediate(fn);
  boot.forEach((fn) => fn());
  for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r));
  return { B, ctx, reloads, ls, plan: () => JSON.parse(ls.getItem("apex26.benchRun")) };
}

test("bench-run: a force-quit run met two days later ends stopped, prefs back, no reload chain (#10519 T2)", async () => {
  const B = load(), plan = B.newPlan("quick", { backend: "glx", threePath: null });
  plan.startedAt = new Date(Date.now() - 2 * 86400000).toISOString();
  plan.legs[0].state = "booting";
  plan.restore = { "apex26.gfxBackend": "glx" };
  const r = await bootWith({ "apex26.benchRun": JSON.stringify(plan), "apex26.gfxBackend": "three", "apex26.tlxForceGL": "0" });
  assert.equal(r.plan().state, "stopped");
  assert.equal(r.plan().show, false, "no results sheet for a run the player walked away from");
  assert.equal(r.reloads.length, 0, "reload() is not called");
  assert.equal(r.ls.getItem("apex26.gfxBackend"), "glx", "the pinned renderer is put back for the next boot");
  assert.equal(r.plan().legs[0].state, "booting", "no leg ran");
});

test("bench-run: a livery edit that throws still removes the GPU hooks and stops the rAF loop (#10519 T3)", async () => {
  let hooked = 0, rafs = [];
  const el = (o = {}) => Object.assign({ hidden: false, disabled: false, click() {}, hasAttribute: () => false, classList: { contains: () => false } }, o);
  const input = el({ dispatchEvent() { throw new Error("tap threw"); } });
  const document = {
    hidden: false, addEventListener() {},
    getElementById: (id) => (["mb-garage", "carsetup", "cs-tab-livery"].includes(id) ? el() : null),
    querySelector: (sel) => (sel === 'input[data-liv-field="c1"]' ? input : el()),
    querySelectorAll: () => [],
  };
  const plan = load().newPlan("livery", {});
  plan.legs[0].state = "booting";
  const r = await bootWith({ "apex26.benchRun": JSON.stringify(plan) }, {
    document, Event: class { constructor(type) { this.type = type; } }, requestAnimationFrame: (fn) => { rafs.push(fn); return rafs.length; },
    RendererPicker: { liveThreeApi: () => "webgl2", liveBackend: () => "three" },
    SoakRun: { active: () => false },
    GpuTestRun: { watch: () => ({ note() {}, end: () => null }), hookCounts: () => { hooked++; return () => { hooked--; }; }, gpuReader: () => ({ note() {} }), windowStats: () => ({}) },
  });
  assert.equal(r.plan().legs[0].state, "failed");
  assert.equal(r.plan().legs[0].reason, "tap threw");
  assert.equal(hooked, 0, "every hookCounts was undone");
  const queued = rafs.length;
  rafs.slice().forEach((fn) => fn(16));
  assert.equal(rafs.length, queued, "the record loop requests no further frame");
});

// #10618 T4: a leg with no phases, fill, mirror or entry leaves every median null (BenchSummary mid()); the rendered
// summary rows read "–", never the literal "null".
test("bench-run summary rows render a leg with no phases without the text \"null\" (#10618)", () => {
  const ctx = { performance: { now: () => 0 } };
  const B = benchIn(ctx);
  const sum = vm.runInNewContext("BenchSummary", ctx).summarize([{ path: "webgl2", api: "webgl2", state: "done", gpuTest: { phases: [] } }]);
  const rows = J(B.summaryRows(sum));
  assert.ok(rows.length >= 6, "the fixed rows render");
  const cells = rows.flatMap(([, c]) => c);
  assert.deepEqual(cells.filter((c) => c.includes("null") || c.includes("undefined")), [], "no cell prints a missing median");
  assert.deepEqual(rows.find((r) => r[0] === "fill (ms per full frame)"), ["fill (ms per full frame)", ["–"]]);
  assert.deepEqual(rows.find((r) => r[0] === "race entry cold / warm (ms)"), ["race entry cold / warm (ms)", ["– / –"]]);
  // A real leg still prints its numbers.
  const real = J(B.summaryRows(S.summarize([leg("webgpu", [8, 12])])));
  assert.deepEqual(real.find((r) => r[0] === "default"), ["default", ["– / – / 60"]], "a run saved before #15642 has no missed count");
  assert.deepEqual(real.find((r) => r[0] === "default p50 / p95 ms"), ["default p50 / p95 ms", ["8 / 12"]]);
  assert.deepEqual(real.find((r) => r[0] === "fill (ms per full frame)"), ["fill (ms per full frame)", ["6"]]);
});

// #10997 G238: bench.html drives the game through the iframe's __apex, which loads only when
// wantAgentSurface() (js/core/lazy-bundles.js) opens. A player on github.io has no webdriver, no
// local host and no devApi flag, so the iframe URL itself must carry an opt-in the gate accepts.
// The gate is RUN on bench.html's own src expression, not pattern-matched against a copy of it.
test("bench.html's iframe URL opens wantAgentSurface() on github.io with no webdriver", () => {
  const bench = readFileSync(join(ROOT, "bench.html"), "utf8");
  const expr = bench.match(/frame\.src\s*=\s*([^;\n]+);/);
  assert.ok(expr, "bench.html sets frame.src");
  const src = vm.runInNewContext(expr[1], { Date: { now: () => 1234 } }, { filename: absSrc("bench.html") });
  const url = new URL(src, "https://brycejmurrin.github.io/f1-game/bench.html");
  assert.equal(url.pathname, "/f1-game/index.html");
  const lazy = readFileSync(join(ROOT, "js/core/lazy-bundles.js"), "utf8");
  const fn = lazy.match(/function wantAgentSurface\(\) \{[\s\S]*?\n\}/);
  assert.ok(fn, "js/core/lazy-bundles.js defines wantAgentSurface()");
  // One load of the real function; each call reads the context's location (github.io, no webdriver, empty storage).
  const page = { window: {}, navigator: { webdriver: false }, localStorage: makeStorage(),
    location: { search: "", hostname: url.hostname } };
  const want = vm.runInNewContext(fn[0] + "\n;wantAgentSurface", page, { filename: absSrc("js/core/lazy-bundles.js") });
  page.location.search = "?bench=1234";
  assert.equal(want(), false, "control: the bare cache-bust URL keeps the gate shut on github.io");
  page.location.search = url.search;
  assert.equal(want(), true, `bench.html's iframe URL ${src} must open the agent surface`);
});

// #10997 G241: Settings → Preview Cockpit loads cockpit-view.html in an iframe. Offline it needs the page in the
// service worker's precache, and sw.js's navigation cache-put stores a page only when its apex-build meta matches.
test("cockpit-view.html carries the apex-build meta and sw.js precaches it", () => {
  const page = readFileSync(join(ROOT, "cockpit-view.html"), "utf8");
  const build = JSON.parse(readFileSync(join(ROOT, "version.json"), "utf8")).build;
  // The same capture sw.js's navigation cache-put runs on the page body.
  const meta = /<meta name="apex-build" content="(\d+)"/.exec(page);
  assert.equal(meta && Number(meta[1]), build, "cockpit-view.html apex-build = version.json build");
  const sw = readFileSync(join(ROOT, "sw.js"), "utf8");
  const block = sw.match(/@gen-shell:sw-optional([\s\S]*?)\/@gen-shell:sw-optional/);
  assert.ok(block, "sw.js has the generated optional seed");
  const seeded = [...block[1].replace(/\/\/[^\n]*/g, "").matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(["cockpit-view.html"].filter((f) => !seeded.includes(f)), [], "cockpit-view.html is precached");
});

test("bench-run: two synchronous wakeAcquire calls share one request; a release mid-request frees the late lock (#12610 B2)", async () => {
  let n = 0; const made = []; let resolveReq;
  const wakeLock = { request: () => { n++; return new Promise((r) => { resolveReq = () => { const x = { released: false, release: async () => { x.released = true; } }; made.push(x); r(x); }; }); } };
  const B = benchIn({ performance: { now: () => 0 }, navigator: { wakeLock }, Log: { info() {} },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} } });
  const a = B.wake.acquire(), b = B.wake.acquire();
  assert.equal(n, 1, "the second call joins the in-flight request");
  resolveReq(); await a; await b;
  assert.equal(n, 1);
  await B.wake.acquire();   // held: not asked again
  assert.equal(n, 1);
  B.wake.release();
  assert.equal(made[0].released, true);
  const c = B.wake.acquire();
  assert.equal(n, 2);
  B.wake.release();   // released before the browser answered
  resolveReq(); await c;
  assert.equal(made[1].released, true, "the lock that arrived after release is released, not orphaned");
});

test("bench-run: the plan's snapshot omits a 600 KB apex26.phoneRec; the player's recording comes back and the run's is dropped (#12610 B3)", async () => {
  const run = async (had) => {
    const store = new Map();
    const ls = { get length() { return store.size; }, key: (i) => [...store.keys()][i], getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
    ls.setItem("apex26.gfxBackend", "glx");
    if (had) ls.setItem("apex26.phoneRec", "x".repeat(600000));
    const ss = new Map(), sessionStorage = { getItem: (k) => ss.get(k) ?? null, setItem: (k, v) => ss.set(k, v), removeItem: (k) => ss.delete(k) };
    const B = benchIn({ performance: { now: () => 0 }, localStorage: ls, sessionStorage, location: { reload() {} }, setTimeout: () => 0, Log: { info() {} },
      document: { visibilityState: "visible", addEventListener() {}, getElementById: () => null, querySelectorAll: () => [] } });
    B.create({ state: "menu" });
    assert.equal(B.run("current"), true);
    const plan = JSON.parse(ls.getItem(B.KEY));
    assert.equal(plan.restore["apex26.gfxBackend"], "glx", "ordinary keys are still snapshotted");
    assert.equal("apex26.phoneRec" in plan.restore, false, "the recorder blob is not copied into the plan");
    assert.ok(ls.getItem(B.KEY).length < 100000, "the plan stays small");
    ls.setItem("apex26.phoneRec", "the run's soak recording");
    B.stop();
    await new Promise((r) => setImmediate(r));
    assert.equal(ss.size, 0, "the stash is cleared");
    return ls.getItem("apex26.phoneRec");
  };
  assert.equal(await run(false), null, "a recording the run made is dropped: no trace");
  assert.equal(await run(true), "x".repeat(600000), "the player's own recording is put back");
});

test("bench-run: a benchmark started during a live recording copies no recorder block, and the whole recording comes back (#15640)", async () => {
  const REC = readFileSync(join(ROOT, "js/perf/phone-recorder.js"), "utf8");
  for (const refused of [false, true]) {
    const store = new Map(), ss = new Map();
    const ls = { get length() { return store.size; }, key: (i) => [...store.keys()][i], getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
    const sessionStorage = { getItem: (k) => ss.get(k) ?? null, setItem: (k, v) => ss.set(k, v), removeItem: (k) => ss.delete(k) };
    const ctx = { performance: { now: () => 0 }, localStorage: ls, sessionStorage, location: { reload() {} }, setTimeout: () => 0, Log: { info() {} },
      requestAnimationFrame: () => 0, document: { visibilityState: "visible", addEventListener() {}, getElementById: () => null, querySelectorAll: () => [],
        querySelector: () => null, createElement: () => ({ setAttribute() {} }), body: { appendChild() {} } } };
    const B = benchIn(ctx);
    const PR = vm.runInContext(REC + "\n;PhoneRecorder", ctx, { filename: absSrc("js/perf/phone-recorder.js") });
    B.create({ state: "menu" });
    const live = PR.create(PR.liveEnv());
    live.start(); for (let i = 0; i < 20; i++) live.sample("window");
    const blocks = () => [...store.keys()].filter((k) => k.startsWith("apex26.phoneRec."));
    assert.ok(blocks().length > 1, "the premise: the recording is in blocks");
    // A full origin refuses the fold's one whole copy.
    if (refused) ls.setItem = (k, v) => { if (k === "apex26.phoneRec") throw new Error("QuotaExceededError"); store.set(k, v); };
    assert.equal(B.run("current"), true);
    const plan = JSON.parse(ls.getItem(B.KEY));
    assert.deepEqual(Object.keys(plan.restore).filter((k) => k.startsWith("apex26.phoneRec")), [], "no recorder key in the plan");
    if (refused) {
      assert.equal(JSON.parse(store.get("apex26.phoneRec")).samples.length, 1, "the START copy outlives a refused fold");
      assert.equal(live.count(), 21, "and the page still holds every sample for SHARE");
      continue;
    }
    store.set("apex26.phoneRec", "the run's soak recording");
    B.stop();
    await new Promise((r) => setImmediate(r));
    const next = PR.create(PR.liveEnv());
    assert.equal(next.adopt(ls.getItem("apex26.phoneRec")), true);
    assert.equal(next.count(), 21, "START and all 20 samples");
  }
});

test("bench-run: a plan from before #12610 (phoneRec inside plan.restore) still puts the recording back", async () => {
  const store = new Map();
  const ls = { get length() { return store.size; }, key: (i) => [...store.keys()][i], getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
  const B = benchIn({ performance: { now: () => 0 }, localStorage: ls, location: { reload() {} }, setTimeout: () => 0, Log: { info() {} },
    document: { visibilityState: "visible", addEventListener() {}, getElementById: () => null, querySelectorAll: () => [] } });
  B.create({ state: "menu" });
  assert.equal(B.run("current"), true);
  const plan = JSON.parse(ls.getItem(B.KEY));
  delete plan.recorders; plan.restore["apex26.phoneRec"] = "player's old recording";
  ls.setItem(B.KEY, JSON.stringify(plan));
  ls.setItem("apex26.phoneRec", "the run's soak recording");
  B.stop();
  await new Promise((r) => setImmediate(r));
  assert.equal(ls.getItem("apex26.phoneRec"), "player's old recording");
});

test("benchmark separates three.js from direct renderers even under the same API", () => {
  for (const [api, direct] of [["webgpu", "wgx"], ["webgl2", "glx"]]) {
    const rows = [leg(api, [10, 20], { backend: "three" }), leg(api, [40, 80], { backend: api })];
    const sum = S.summarize(rows);
    assert.deepEqual(Object.keys(sum), ["tlx/" + api, direct + "/" + api]);
    assert.equal(sum["tlx/" + api].phases.default.p50, 10);
    assert.equal(sum[direct + "/" + api].phases.default.p50, 40);
    assert.equal(Object.keys(S.summarize([leg(api, [10, 20], { engine: "three.js r187 " + api }),
      leg(api, [40, 80], { engine: null })])).length, 2);
  }
});

test("graphics advice rejects fallbacks and renderer changes within or between scenes", async () => {
  const { graphicsResults } = await import("./fixtures/bench-legs.mjs");
  const results = graphicsResults(load().newPlan("graphics", {})).map(l => ({ ...l, backend: "three" }));
  const insufficient = S.graphicsAdvice([]);
  assert.equal(S.graphicsAdvice(results), S.graphicsAdvice(graphicsResults(load().newPlan("graphics", {}))));
  assert.notEqual(S.graphicsAdvice(results), insufficient);
  for (const mismatch of [{ backend: "webgpu" }, { path: "webgl2" }, { fallbackWhy: "boot failed" }, { rendererMismatch: true }, { api: null }]) {
    const mixed = results.map(l => l.variant === "base" ? l : { ...l, ...mismatch });
    assert.equal(S.graphicsAdvice(mixed), insufficient);
  }
  assert.equal(S.graphicsAdvice(results.map(l => l.weather === "rain" ? { ...l, backend: "webgpu" } : l)), insufficient);
});

// Was "strictly over 33 ms". A 33.3 ms frame reads 33 on Safari's whole-ms clock, so the strict rule dropped two in three.
test("benchmark counts frames in refreshes, so a floored 33 ms and an exact 50 ms are over (#15642)", () => {
  assert.deepEqual(J(S.overs([33, 33.01, 33.4, 33.5])), { n33: 4, n50: 0, over33: 100 });
  assert.deepEqual(J(S.overs([16, 17, 18, 50])), { n33: 1, n50: 1, over33: 25 });
});

// Intervals between whole-ms timestamps of a 60 Hz screen, as Safari's clock gives them; refreshes(i) = how many frame i took.
function floored(n, refreshes) {
  const d = [];
  for (let i = 0, at = 0; i < n; i++) { const next = at + refreshes(i); d.push(Math.floor(next * 1000 / 60) - Math.floor(at * 1000 / 60)); at = next; }
  return d;
}
test("missed frames on a floored 60 Hz clock: 23 dropped read 23, steady 60 reads 0, steady 30 one per drawn frame (#15642)", () => {
  const d = floored(1200, (i) => (i % 52 === 7 ? 2 : 1));
  assert.equal(d.filter((x) => x > 20).length, 23);
  const p = J(S.pacing(d));
  assert.equal(p.missed, 23);
  assert.ok(Math.abs(p.missedPerMin - 23 * 60 / (1223 / 60)) < 0.1, String(p.missedPerMin));
  assert.ok(Math.abs(p.hitchMsPerS - 1000 * 23 / 1223) < 0.1, String(p.hitchMsPerS));
  assert.deepEqual(J(S.pacing(floored(1200, () => 1))), { missed: 0, missedPerMin: 0, hitchMsPerS: 0 });
  assert.equal(S.pacing(floored(600, () => 2)).missed, 600);
  assert.equal(S.pacing(Array(240).fill(1000 / 120)).missed, 0, "a 120 Hz screen misses nothing");
  assert.deepEqual(J(S.pacing([])), { missed: 0, missedPerMin: null, hitchMsPerS: null });
});

// One race or lap leg run by the real BenchRun and GpuTestRun over a governor that records its state.
async function heldRun(id, { end = "finish" } = {}) {
  const gov = { hold: false, autoRes: true, scale: 0.9, boost: 3 }, own = { ...gov };
  let atStart = null, h = null;
  const game = { state: "menu", player: { lastLap: 0 } }, rafs = [];
  const plan = load().newPlan(id, {});
  plan.legs = plan.legs.slice(0, 1); plan.legs[0].state = "booting"; plan.legs[0].path = null;
  const gpuSrc = "js/perf/gpu-test-run.js";
  const extra = {
    requestAnimationFrame: (fn) => rafs.push(fn), RendererPicker: { liveThreeApi: () => "webgpu", liveBackend: () => "three" },
    RenderRate: { drawCount: () => 1 },
    PerfGov: { autoRes: () => gov.autoRes, setAutoRes: (v) => { gov.autoRes = v; }, tierHold: () => gov.hold, setTierHold: (v) => { gov.hold = v; }, tier: () => 2 },
    GLX: { getRenderScale: () => gov.scale, setRenderScale: (s) => { gov.scale = s; }, getDprBoost: () => gov.boost, setDprBoost: (n) => { gov.boost = n; } },
    SoakRun: { active: () => true, stop() {}, status: () => ({}), start() {
      atStart = { ...gov }; game.state = "race";
      if (end === "throw") throw new Error("start threw");
      if (end === "stop") { gov.scale = 0.5; gov.boost = 0; h.B.stop(); assert.deepEqual(gov, own, "STOP gives them back at once"); }
      game.player.lastLap = 80;
      return true;
    } },
  };
  // bootWith() creates the module with its own game object, so this run boots by hand.
  const data = new Map([["apex26.benchRun", JSON.stringify(plan)]]), boot = [];
  const ls = { get length() { return data.size; }, key: (i) => [...data.keys()][i], getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v), removeItem: (k) => data.delete(k) };
  const ctx = vm.createContext(Object.assign({ localStorage: ls, performance: { now: () => 0 }, location: { reload() {} },
    document: { hidden: false, getElementById: () => null, addEventListener() {} }, setTimeout: (fn, ms) => { if (ms === 0) boot.push(fn); return 0; } }, extra));
  bootPerf(ctx);
  vm.runInContext(readFileSync(absSrc(gpuSrc), "utf8"), ctx, { filename: absSrc(gpuSrc) });
  h = { B: benchInContext(ctx) };
  h.B.create(game);
  // The 5 min entry limit must lose to the start it races, so only the short waits resolve.
  ctx.setTimeout = (fn, ms) => (ms < 100000 ? setImmediate(fn) : 0);
  boot.forEach((fn) => fn());
  for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r));
  return { gov, own, atStart, leg: JSON.parse(data.get("apex26.benchRun")).legs[0] };
}
for (const id of ["races", "lap", "graphics"]) {
  test(`bench-run ${id}: a leg holds tier, scale and DPR boost from before the race and gives them back on finish, stop and throw (#15642)`, async () => {
    const r = await heldRun(id);
    assert.deepEqual([r.leg.state, r.atStart.hold, r.atStart.autoRes], ["done", true, false], r.leg.reason);
    assert.deepEqual(r.gov, r.own);
    const at = { tier: 2, scale: 0.9, autoRes: false }, st = r.leg.steps[0];
    assert.deepEqual(st.quality, { held: true, start: at, end: at, changes: 0 });
    assert.deepEqual(Object.keys(st.spans), ["unit", "frame", "physics", "render", "hud"]);
    for (const end of ["stop", "throw"]) {
      const x = await heldRun(id, { end });
      assert.equal(x.atStart.hold, true);
      assert.deepEqual(x.gov, x.own, end);
      assert.equal(x.leg.state, end === "stop" ? "stopped" : "failed");
    }
  });
}

test("benchmark phase statistics use nearest rank at exact percentile boundaries", () => {
  const ctx = vm.createContext({ performance: { now: () => 0 } });
  bootPerf(ctx);
  const path = "js/perf/gpu-test-run.js";
  vm.runInContext(readFileSync(absSrc(path), "utf8"), ctx, { filename: absSrc(path) });
  const stats = vm.runInContext("GpuTestRun", ctx).phaseStats(Array.from({ length: 100 }, (_, i) => 100 - i), [], {});
  assert.deepEqual([stats.p50, stats.p95, stats.p99], [50, 95, 99]);
});

test("BenchRun.create gives GPU TEST a live reader of the car's place on the lap (#15635 M10)", () => {
  let read = null;
  const game = { state: "menu", player: null, track: null };
  benchIn({ performance: { now: () => 0 }, GpuTestRun: { locate: (f) => { read = f; } } }).create(game);
  assert.throws(() => read(), "no race yet: GpuTestRun reads that as no position");
  Object.assign(game, { player: { s: 120 }, track: { total: 5793 } });
  assert.deepEqual(J(read()), { s: 120, total: 5793, paused: false });
  assert.equal(Object.assign(game, { paused: true }) && read().paused, true);
});

// #16222 row 7: a throw inside the timed window left record()'s rAF loop and its link/pipeline hooks running.
test("measure() ends its recording when the timed sleep throws (#16222)", async () => {
  const game = { state: "menu", player: { lastLap: 0 } }, timers = new Map(), data = new Map();
  let hooked = 0, ended = 0;
  const ctx = vm.createContext({
    performance: { now: () => 0 },
    setTimeout: (cb, ms) => { if (ms === 20000) throw new Error("timer refused"); timers.set(ms, cb); },
    requestAnimationFrame() {},
    localStorage: { getItem: k => data.get(k), setItem: (k, v) => data.set(k, v) },
    SoakRun: { start() { game.state = "race"; return true; }, active: () => true, stop() {} },
    PerfGov: { autoRes: () => true, tierHold: () => false, setTierHold() {}, setAutoRes() {}, tier: () => 0 },
    RendererPicker: { liveThreeApi: () => "webgpu" },
    GpuTestRun: { holdQuality: () => ({ end() {} }), drawCount: () => null, hookCounts: () => { hooked++; return () => { ended++; }; },
      watch: () => ({ note() {}, end: () => ({}) }), gpuReader: () => ({ note() {} }), windowStats: () => ({}) },
  });
  const B = benchInContext(ctx), plan = B.newPlan("races", {});
  plan.legs = plan.legs.slice(0, 1);
  plan.legs[0].state = "booting";
  data.set(B.KEY, JSON.stringify(plan));
  B.create(game);
  const settle = () => new Promise(resolve => setImmediate(resolve));
  timers.get(0)(); await settle();
  timers.get(5000)(); await settle();
  assert.equal(hooked, 1, "the recording started");
  assert.equal(ended, 1, "and was ended by the throw");
});

// #16430 member 1: COMPARE BUILDS and tools/perf/bench-compare.mjs.
test("COMPARE BUILDS: one discarded warm-up, then six equal 30 s races (#16430)", () => {
  const legs = J(load().newPlan("compare", {}).legs);
  assert.deepEqual(legs.map((l) => !!l.warmup), [true, false, false, false, false, false, false]);
  const same = ({ kind, path, track, weather, tod, ms }) => ({ kind, path, track, weather, tod, ms });
  for (const l of legs) assert.deepEqual(same(l), { kind: "race", path: null, track: "monza", weather: "dry", tod: "default", ms: 30000 });
});

const DRIVE = { droppedS: 0, raceS: 32.1, lap: 0, atM: 1510, lapM: 5793, cars: "2c253bb1", carsAtS: 30 };
const NOISE = [0, 0.1, -0.1, 0.05, -0.05, 0.02];
function compareRun(cpu, { sha = "a".repeat(40), labs = [], n = 6, noise = NOISE, fps = 60, preset = "high", field = 22, mirror = "auto", facts = {}, leg = {}, step = {}, drive = DRIVE } = {}) {
  const at = { tier: 0, scale: 1, autoRes: false };
  const one = (ms, extra) => ({ kind: "race", state: "done", track: "monza", weather: "dry", tod: "default", backend: "three", api: "webgpu",
    drive, made: { sha, labs, preset, field, mirror }, steps: [{ id: "race", frames: 1800, fps, missedPerMin: 0, spans: { frame: { n: 1800, mean: ms } },
      quality: { held: true, start: at, end: at, changes: 0 }, renderRate: { start: { mode: "60" }, end: { mode: "60" } }, ...step }], ...leg, ...extra });
  return { test: "compare", state: "complete", startedAt: "run " + ++began, facts: { ua: "iPhone", dpr: 3, screen: [852, 393], inner: [852, 393], ...facts },
    legs: [one(cpu + 50, { warmup: true }), ...Array.from({ length: n }, (_, i) => one(cpu + noise[i % noise.length]))] };
}
const NEW = "b".repeat(40);
let began = 0;

test("bench-compare: faster, slower and unknown, with the middle value and spread, the warm-up left out (#16430)", () => {
  const base = compareRun(8), same = [compareRun(8.05)];
  const fast = compare(base, compareRun(7, { sha: NEW }), same);
  assert.equal(fast.answer, "faster", fast.why);
  const { base: am, baseSpread, new: bm, change, smallest } = fast.rows.find((r) => r.id === "cpuMs");
  assert.deepEqual([am, baseSpread, bm, change, smallest], [8.01, 0.2, 7.01, -1, 0.2]);
  assert.match(report(fast), /^faster: game work per frame/);
  assert.equal(compare(base, compareRun(9, { sha: NEW }), same).answer, "slower");
  const near = compare(base, compareRun(7.9, { sha: NEW }), same);
  assert.deepEqual([near.answer, near.why], ["unknown", "run more: no change larger than the phone's own noise"]);
  assert.equal(compare(base, compareRun(7, { labs: ["dpr2"] }), same).answer, "faster", "a switch on one build is a change too");
  assert.equal(compare(base, compareRun(7, { sha: NEW, fps: 50 }), same).answer, "unknown", "one measure better, one worse");
});

test("bench-compare: a build's own drift is the smallest claim; without a second base run, or with five samples, nothing is claimed (#16430)", () => {
  const base = compareRun(8), next = compareRun(7, { sha: NEW });
  const drift = compare(base, next, [compareRun(9.5)]);
  assert.equal(drift.answer, "unknown"); assert.equal(drift.rows[0].smallest, 1.5);
  assert.deepEqual([compare(base, next).answer, compare(base, next).why.includes("--same")], ["unknown", true]);
  assert.equal(compare(base, compareRun(7, { sha: NEW, n: 5 }), [compareRun(8)]).why, "run more: a run needs 6 finished samples");
});

test("bench-compare: two runs of one build never read as faster, identical or drifted (#16430)", () => {
  for (const other of [8, 5, 12]) assert.equal(compare(compareRun(8), compareRun(other), [compareRun(8)]).answer, "unknown");
  assert.equal(compare(compareRun(8), compareRun(8, { sha: NEW }), [compareRun(8)]).answer, "unknown");
});

test("bench-compare refuses runs made under different conditions and names the difference (#16430)", () => {
  const base = compareRun(8), q = { start: { tier: 0, scale: 0.75 }, end: { tier: 0, scale: 0.75 }, changes: 0 };
  const no = (next, why, same = [compareRun(8)]) => { const r = compare(base, next, same); assert.equal(r.answer, "refused", String(why)); assert.match(r.why, why); };
  no(compareRun(7, { sha: NEW, preset: "low" }), /graphics preset/);
  no(compareRun(7, { sha: NEW, field: 20 }), /number of cars/);
  no(compareRun(7, { sha: NEW, facts: { dpr: 2 } }), /pixel ratio/);
  no(compareRun(7, { sha: NEW, mirror: "off" }), /mirror/);
  const px = (a, b = a) => ({ quality: { start: { tier: 0, scale: 1, px: a }, end: { tier: 0, scale: 1, px: b }, changes: 0 } });
  no(compareRun(7, { sha: NEW, step: px(3e6) }), /quality and resolution/);   // RESOLUTION MAX: scale 1 as well
  no(compareRun(7, { sha: NEW, step: px(3e6, 1e6) }), /moved while it was measured/);
  no(compareRun(7, { sha: NEW, step: { callbacks: { fps: 30 } } }), /refresh rate/, [compareRun(8, { step: { callbacks: { fps: 59.9 } } })]);
  no(compareRun(7, { sha: NEW, labs: ["unlisted"] }), /does not know/);
  no(compareRun(7, { sha: NEW }), /already given/, [base]);
  no(compareRun(7, { sha: NEW, leg: { api: "webgl2" } }), /renderer/);
  no(compareRun(7, { sha: NEW, step: { quality: q } }), /quality and resolution/);
  no(compareRun(7, { sha: NEW, step: { renderRate: { start: { mode: "30" }, end: { mode: "30" } } } }), /frame-rate mode/);
  no(compareRun(7, { sha: NEW, labs: ["dpr2"] }), /one at a time/);
  no(compareRun(7, { sha: null }), /which build/);
  no({ ...compareRun(7, { sha: NEW }), test: "quick" }, /not COMPARE BUILDS/);
  no({ ...compareRun(7, { sha: NEW }), facts: null }, /which device/);
  no(compareRun(7, { sha: NEW }), /not base's build/, [compareRun(8, { sha: "c".repeat(40) })]);
  const mixed = compareRun(7, { sha: NEW }); mixed.legs[3].made = { ...mixed.legs[3].made, sha: "c".repeat(40) };
  no(mixed, /mixed run/);
  assert.equal(unwrap({ ok: true, value: base }), base);
  assert.throws(() => unwrap({ ok: false }), /no legs/);
});

// #16430 member 2: a page per leg, each with its own build, as a deploy half way through a run gives.
test("a build change between legs marks the run mixed, and the result names its switches, preset and field (#16430)", async () => {
  const run = async (shaOf) => {
    let saved = JSON.stringify(Object.assign(load().newPlan("races", {}), {}));
    { const p = JSON.parse(saved); p.legs = p.legs.slice(0, 2); p.legs[0].state = "booting"; saved = JSON.stringify(p); }
    for (let i = 0; i < 2; i++) {
      const game = { state: "menu", cars: [] };
      const extra = {
        location: { reload() {}, search: "?apex=1&lab=postSubmit,<b>" }, URLSearchParams, requestAnimationFrame() {},
        document: { hidden: false, getElementById: () => null, addEventListener() {}, querySelector: (q) => (q.includes("apex-sha") ? { content: shaOf(i) } : null) },
        GfxQuality: { current: () => "high" }, MirrorPass: { instance: () => ({ mode: () => "auto" }) }, RendererPicker: { liveThreeApi: () => "webgpu" },
        PerfGov: { autoRes: () => true, tierHold: () => false, setTierHold() {}, setAutoRes() {}, tier: () => 0 },
        SoakRun: { start() { game.state = "race"; game.cars = Array(22).fill({}); return true; }, active: () => true, stop() {} },
      };
      const data = new Map([["apex26.benchRun", saved]]), boot = [];
      const ctx = vm.createContext({ localStorage: { get length() { return data.size; }, key: (k) => [...data.keys()][k], getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v), removeItem: (k) => data.delete(k) },
        performance: { now: () => 0 }, setTimeout: (fn, ms) => { if (ms === 0) boot.push(fn); return 0; }, ...extra });
      bootPerf(ctx);
      const gpu = "js/perf/gpu-test-run.js";
      vm.runInContext(readFileSync(absSrc(gpu), "utf8"), ctx, { filename: absSrc(gpu) });
      benchInContext(ctx).create(game);
      ctx.setTimeout = (fn, ms) => (ms < 100000 ? setImmediate(fn) : 0);
      boot.forEach((fn) => fn());
      for (let k = 0; k < 50; k++) await new Promise((r) => setImmediate(r));
      saved = data.get("apex26.benchRun");
    }
    return JSON.parse(saved);
  };
  const steady = await run(() => "a".repeat(40)), mixed = await run((i) => (i ? "b" : "a").repeat(40)), B = load();
  assert.deepEqual(steady.legs.map((l) => l.state), ["done", "done"], JSON.stringify(steady.legs.map((l) => l.reason)));
  assert.deepEqual(steady.legs[0].made, { sha: "a".repeat(40), labs: ["postSubmit", "unlisted"], preset: "high", field: 22, mirror: "auto" });
  assert.equal(steady.mixed, undefined);
  assert.deepEqual(J(B.madeNotes(steady)), ["Build aaaaaaaa · test switches: postSubmit, unlisted"]);
  assert.deepEqual(mixed.mixed, ["sha"]);
  assert.match(B.madeNotes(mixed)[0], /^Mixed run: the build changed between legs/);
});

test("mixedIn: a mirror change counts; a race that never started has no grid to differ (#16430)", () => {
  const B = load(), m = (o) => ({ made: { sha: "a", labs: [], preset: "high", field: 22, mirror: "auto", ...o } });
  assert.deepEqual([J(B.mixedIn([m(), m({ field: null, mirror: null })])), J(B.mixedIn([m(), m({ mirror: "off" })]))], [[], ["mirror"]]);
});

test("the results page says limited by the screen and the headroom, and is silent for a run saved before either (#16430)", () => {
  const B = load(), leg = (h) => ({ label: "GPU TEST", gpuTest: { fill: { limited: "limited by the screen" }, headroom: h } });
  assert.deepEqual(J(B.madeNotes({ legs: [leg({ score: 3.01, atLeast: true })] })), ["GPU TEST: limited by the screen, headroom at least 3.01 megapixels"]);
  assert.deepEqual(J(B.madeNotes({ legs: [{ label: "GPU TEST", gpuTest: { fill: { msPerFullFrame: 3 } } }] })), []);
});

test("the results page says why there is no headroom score and names the steps not measured (#16683)", () => {
  const B = load(), note = (g) => J(B.madeNotes({ legs: [{ label: "GPU TEST", gpuTest: g }] }));
  assert.deepEqual(note({ headroom: { score: null, why: "the screen is being held at 30" }, notMeasured: [] }), ["GPU TEST: no headroom score, the screen is being held at 30"]);
  assert.deepEqual(note({ headroom: { score: 2, atLeast: false }, notMeasured: ["boost", "s75"] }),
    ["GPU TEST: not measured, no frame was drawn (paused?): boost, s75", "GPU TEST: headroom 2 megapixels"]);
});

test("bench-compare: every race of one build at 30 updates a second and the other at 60 is a possible slowdown, never a pass (#16683)", () => {
  const at = (fps, o = {}) => compareRun(8, { step: { callbacks: { fps } }, ...o }), slowDrive = { ...DRIVE, droppedS: 4 };
  const r = compare(at(60), at(30, { sha: NEW, fps: 30, drive: slowDrive }), [at(59.5)]);
  assert.equal(r.answer, "possible slowdown", r.why);
  const why = "every finished race of new ran at 30 screen updates a second and every one of the other build at 60. new may be much slower, or Low Power Mode was on for it. Check Low Power Mode is off, then run each build once more, in turn";
  assert.equal(report(r), `possible slowdown: ${why}\nbase aaaaaaaa, new bbbbbbbb`);
  assert.equal(compare(at(60), at(30, { sha: NEW })).answer, "possible slowdown", "with one base run");
  const other = compare(at(30), at(60, { sha: NEW }), [at(30)]);
  assert.deepEqual([other.answer, /base may be much slower, or Low Power Mode/.test(other.why)], ["unknown", true], other.why);
  const refused = (x) => assert.deepEqual([x.answer, /refresh rate/.test(x.why)], ["refused", true], x.why);
  refused(compare(at(60), at(30, { sha: NEW }), [at(30)]));   // base's own runs disagree
  refused(compare(at(60), at(30), [at(60)]));                 // one build
  const some = at(30, { sha: NEW }); some.legs[3].steps[0].callbacks = { fps: 60 };
  refused(compare(at(60), some, [at(60)]));
});

// #16442 member 1: two runs are only comparable when both drove the same race.
const withLeg = (run, i, drive) => { run.legs[i].drive = { ...run.legs[i].drive, ...drive }; return run; };
test("bench-compare refuses a pair when one leg lost race time, or its cars or finishing place differ (#16442)", () => {
  const base = compareRun(8), same = [compareRun(8.05)], next = () => compareRun(7, { sha: NEW });
  assert.equal(compare(base, next(), same).answer, "faster", "the same race everywhere");
  const no = (r, why) => { assert.deepEqual([r.answer, why.test(r.why)], ["refused", true], r.why); };
  no(compare(base, withLeg(next(), 4, { droppedS: 1.2 }), same), /new, race 4, .*race time lost to slow frames \(0 s and 1.2 s\)/);
  no(compare(withLeg(compareRun(8), 2, { droppedS: 1.2 }), next(), same), /base, race 2/);
  no(compare(base, next(), [withLeg(compareRun(8), 6, { droppedS: 1.2 })]), /same 1, race 6/);
  no(compare(base, withLeg(next(), 1, { cars: "0000beef" }), same), /where the cars were after 30 s/);
  no(compare(base, withLeg(next(), 1, { atM: 1600 }), same), /where the race ended on the track \(lap 0, 1510 m and lap 0, 1600 m\)/);
  no(compare(base, withLeg(next(), 1, { lap: 1 }), same), /lap 1, 1510 m/);
  const line = (lap, atM) => compareRun(8, { sha: lap ? NEW : undefined, drive: { ...DRIVE, lap, atM } });
  assert.equal(compare(line(0, 5790), line(1, 5), [line(0, 5790)]).answer, "unknown", "8 m apart, either side of the line");
  assert.equal(compare(base, withLeg(next(), 1, { droppedS: 0.1, atM: 1525 }), same).answer, "faster", "the stop itself has some slack");
  assert.equal(compare(base, withLeg(next(), 0, { droppedS: 3 }), same).answer, "faster", "the warm-up is thrown away");
});

test("bench-compare: an old result, or a leg missing a value, reads as cannot tell, never as the same race (#16442)", () => {
  const base = compareRun(8), same = [compareRun(8.05)];
  for (const [name, r] of [["new", compare(base, compareRun(7, { sha: NEW, drive: null }), same)], ["base", compare(compareRun(8, { drive: null }), compareRun(7, { sha: NEW }), same)],
    ["same 1", compare(base, compareRun(7, { sha: NEW }), [compareRun(8, { drive: null })])], ["new", compare(base, withLeg(compareRun(7, { sha: NEW }), 3, { droppedS: null }), same)],
    ["new", compare(base, withLeg(compareRun(7, { sha: NEW }), 3, { cars: null }), same)]]) {
    assert.equal(r.answer, "unknown", r.why);
    assert.ok(r.why.startsWith("cannot tell: " + name + " "), r.why);
    assert.equal(r.rows.length > 0, true, "the numbers are still shown");
  }
});

test("a race leg saves the race it drove and its GPU readings (#16442)", async () => {
  const game = { state: "menu", player: { lastLap: 0 }, cars: [] }, timers = new Map(), data = new Map(), raf = [];
  let now = 0, samples = 0, marked = null, stopped = false, timerOn = false;
  const ctx = vm.createContext({
    performance: { now: () => now }, setTimeout: (cb, ms) => { timers.set(ms, cb); }, requestAnimationFrame: (f) => raf.push(f),
    localStorage: { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v), removeItem: (k) => data.delete(k) },
    location: { reload() {} },
    GLX: { gpuTimer: (on) => { if (on !== undefined) timerOn = on; return { supported: true, on: timerOn, samples, sampleAt: now }; }, gpuMs: () => samples % 2 ? 4 : 5 },
    SoakRun: { start(o) { marked = o.markS; game.state = "race"; return true; }, active: () => !stopped, stop() { stopped = true; }, fingerprint: () => (stopped ? null : DRIVE) },
    PerfGov: { autoRes: () => true, tierHold: () => false, setTierHold() {}, setAutoRes() {}, tier: () => 0 }, RendererPicker: { liveThreeApi: () => "webgpu" },
  });
  bootPerf(ctx);
  vm.runInContext(readFileSync(absSrc("js/perf/gpu-test-run.js"), "utf8"), ctx, { filename: absSrc("js/perf/gpu-test-run.js") });
  const B = benchInContext(ctx), plan = B.newPlan("compare", {});
  plan.legs = plan.legs.slice(0, 1); plan.legs[0].state = "booting";
  data.set(B.KEY, JSON.stringify(plan));
  B.create(game);
  const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };
  const frame = () => { now += 20; samples++; for (const f of raf.splice(0)) f(now); };
  timers.get(0)(); await settle();
  timers.get(5000)(); await settle();
  for (let i = 0; i < 4; i++) frame();
  game.paused = true; frame(); game.paused = false;   // a reading taken under the pause sheet is not the race's
  timers.get(30000)(); await settle();
  const leg = JSON.parse(data.get(B.KEY)).legs[0];
  assert.equal(leg.state, "done", leg.reason);
  assert.equal(marked, 30);
  assert.deepEqual(leg.drive, DRIVE, "read before the soak stops");
  assert.deepEqual(leg.steps[0].gpu, { n: 4, mean: 4.5, p50: 4, p95: 5 });
  assert.deepEqual([leg.steps[0].gpuSampling.state, timerOn], ["fresh", false], "the timer is off again");
});

// #16442 member 3: the id in a `?bench=` link is untrusted.
test("fromLink starts a known test once, when the title is up; any other id plans nothing (#16442)", () => {
  const data = new Map(), timers = [];
  let reloads = 0, up = false;
  const B = benchIn({ performance: { now: () => 0 }, setTimeout: (f, ms) => { timers.push([f, ms]); return 0; }, location: { reload() { reloads++; } },
    localStorage: { get length() { return data.size; }, key: (i) => [...data.keys()][i] ?? null, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v), removeItem: (k) => data.delete(k) } });
  const ready = () => up;
  for (const id of ["nope", "__proto__", "constructor", "COMPARE", "compare ", "", undefined, null]) { up = true; B.fromLink(id, ready); assert.equal(B.run(id), false); }
  assert.deepEqual([timers.length, reloads, data.has(B.KEY)], [0, 0, false]);
  up = false; B.fromLink("compare", ready);
  assert.deepEqual([timers.length, reloads], [1, 0], "a layer over the title: it waits");
  up = true; timers.shift()[0]();
  assert.deepEqual([reloads, JSON.parse(data.get(B.KEY)).test], [1, "compare"]);
  B.fromLink("quick", ready);
  assert.deepEqual([reloads, JSON.parse(data.get(B.KEY)).test], [1, "compare"], "a run under way is not replaced");
});

test("the farm tool books time for the longest test (#16442)", () => {
  const longest = Math.max(...load().TESTS.map((t) => t.legs.length));
  assert.ok(readFileSync(absSrc("tools/perf/devicefarm-iphone.mjs"), "utf8").includes(`const MOST_LEGS = ${longest};`), `longest is ${longest}`);
});
