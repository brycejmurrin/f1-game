// GpuTestRun (js/perf/gpu-test-run.js): the GPU TEST phase plan and its pure readers. The phone run itself
// needs a real GPU; what a test can pin is the arithmetic the shared JSON is read by.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { boot as bootMirror } from "../helpers/mirror-pass-rig.mjs";
import { ROOT } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const SRC = readFileSync(join(ROOT, "js/perf/gpu-test-run.js"), "utf8");
const SPANS = readFileSync(join(ROOT, "js/perf/spans.js"), "utf8");
const SUMMARY = readFileSync(join(ROOT, "js/perf/bench-summary.js"), "utf8");
const GOVERNOR = readFileSync(join(ROOT, "js/perf/governor.js"), "utf8");
const load = () => {
  const ctx = { performance: { now: () => 0 } };
  vm.runInNewContext(SPANS, ctx, { filename: absSrc("js/perf/spans.js") });
  vm.runInNewContext(SUMMARY, ctx, { filename: absSrc("js/perf/bench-summary.js") });
  return vm.runInNewContext(SRC + "\n;GpuTestRun", ctx, { filename: absSrc("js/perf/gpu-test-run.js") });
};
const J = (x) => JSON.parse(JSON.stringify(x));   // the VM's arrays and objects carry its realm's prototypes

test("gpu-test-run: the plan is default, the first boost, the 0.5/0.75/1.0 sweep around mirror off, default again, under 3 min", () => {
  const G = load();
  assert.deepEqual(J(G.PHASES.map((p) => p.id)), ["default", "boost", "s50", "mirrorOff", "s75", "s100", "again"]);
  assert.deepEqual(J(G.PHASES.filter((p) => p.stretch).map((p) => p.id)), ["default", "mirrorOff", "again"]);
  assert.deepEqual(J(G.PHASES.filter((p) => p.scale).map((p) => p.scale)), [0.5, 0.75, 1.0]);
  assert.ok(G.PHASES.length * (G.SETTLE_MS + G.MEASURE_MS) <= 180000);
  assert.equal(G.active(), false);
});

test("gpu-test-run phaseStats: nearest-rank percentiles, fps, share over 50 ms, GPU ms only when >= 0", () => {
  const G = load();
  const s = G.phaseStats([16, 17, 18, 60, 16], [-1, 4, 6], { links: 2, pipes: 0 });
  assert.equal(s.frames, 5);
  assert.equal(s.p50, 17);
  assert.equal(s.p99, 60);
  assert.equal(s.over50, 20);
  assert.equal(s.fps, Math.round(1000 * 5 / 127 * 100) / 100);
  assert.deepEqual(J(s.gpu), { n: 2, mean: 5, p50: 4, p95: 6 });
  assert.equal(s.links, 2);
  assert.equal(G.phaseStats([], [], { links: 0, pipes: 0 }).gpu, null);
});

test("hookCounts tallies createRenderPipelineAsync on the same pipes count as the sync call", () => {
  class GPUDevice {
    createRenderPipeline() { return { sync: true }; }
    createRenderPipelineAsync() { return Promise.resolve({ async: true }); }
  }
  const ctx = vm.createContext({ performance: { now: () => 0 }, GPUDevice, Promise });
  vm.runInContext(SPANS, ctx, { filename: absSrc("js/perf/spans.js") });
  vm.runInContext(SRC, ctx, { filename: absSrc("js/perf/gpu-test-run.js") });
  const out = vm.runInContext(`
    const c = { links: 0, pipes: 0 };
    const undo = GpuTestRun.hookCounts(c);
    const dev = new GPUDevice();
    dev.createRenderPipeline();
    const pending = dev.createRenderPipelineAsync();
    const during = c.pipes;
    const stillPromise = pending && typeof pending.then === "function";
    undo();
    dev.createRenderPipeline();
    dev.createRenderPipelineAsync();
    ({ during, after: c.pipes, stillPromise });
  `, ctx);
  assert.equal(out.during, 2, "three compileAsync and WGX warm both use the async create");
  assert.equal(out.stillPromise, true, "the wrap returns the pipeline promise");
  assert.equal(out.after, 2, "unhook restores both prototype methods");
});

test("gpu-test-run fillSlope: frame p50 against scale squared; frame times that agree within 0.5 ms are the screen's, not a zero slope (#16430)", () => {
  const G = load();
  // 10 ms of fixed cost + 20 ms per full-resolution frame of pixels.
  const rows = [0.5, 0.75, 1].map((scale) => ({ scale, p50: 10 + 20 * scale * scale }));
  assert.deepEqual(J(G.fillSlope(rows)), { msPerFullFrame: 20, interceptMs: 10, points: 3 });
  const at = (...ms) => J(G.fillSlope(ms.map((p50, i) => ({ scale: [0.5, 0.75, 1][i], p50 }))));
  assert.deepEqual(at(16.6, 16.7, 17.1), { limited: "limited by the screen", msPerFullFrame: null, interceptMs: null, points: 3 });
  assert.equal(at(16.6, 16.7, 17.2).limited, undefined, "0.6 ms apart is a slope");
  assert.ok(at(16.6, 16.7, 17.2).msPerFullFrame > 0);
  assert.equal(G.fillSlope([{ scale: 1, p50: 30 }]), null);
});

const CAPTURE_SRC = readFileSync(join(ROOT, "js/perf/bench-capture.js"), "utf8");
function lifecycle({ supported = true, initiallyOn = false, queryThrows = false, start = () => true, boost = null, gpuDevice = null, mirror = null, governed = false } = {}) {
  let now = 1000, next = 0, live = false, timerOn = initiallyOn;
  const callbacks = new Map(), writes = [], store = new Map();
  let samples = 0, sampleAt = -1, gpuMs = 4;
  const gfx = {
    gpuTimer(on) {
      if (on === undefined && queryThrows) throw new Error("query unavailable");
      if (on !== undefined) { writes.push(on); timerOn = supported && !!on; }
      return { supported, on: timerOn, samples, sampleAt };
    },
    getRenderScale: () => 1, setRenderScale() {}, gpuMs: () => timerOn ? gpuMs : -1,
  };
  const ctx = vm.createContext({
    performance: { now: () => now }, GLX: gfx,
    PerfGov: { autoRes: () => true, setAutoRes() {}, tier: () => 0 },
    SoakRun: {
      active: () => live, status: () => ({ state: live ? "racing" : "done" }),
      start: () => { live = true; return start(); }, stop: () => { live = false; },
      ...(boost ? { boost } : {}),
    },
    ...(mirror ? { MirrorPass: { instance: () => mirror } } : {}),
    ...(gpuDevice ? { GPUDevice: gpuDevice } : {}),
    requestAnimationFrame: (fn) => { callbacks.set(++next, fn); return next; },
    cancelAnimationFrame: (id) => callbacks.delete(id),
    setInterval: () => ++next, clearInterval() {},
    localStorage: { getItem: (k) => store.get(k) || null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) },
  });
  vm.runInContext(SPANS, ctx, { filename: absSrc("js/perf/spans.js") });
  if (governed) governGame(ctx, gfx);
  vm.runInContext(SUMMARY, ctx, { filename: absSrc("js/perf/bench-summary.js") });
  vm.runInContext(CAPTURE_SRC + "\n" + SRC, ctx, { filename: "vm-composite:bench-capture+gpu-test-run" });
  const { G, B } = vm.runInContext("({ G: GpuTestRun, B: BenchCapture })", ctx);
  function frame(ms = 0) {
    now += ms;
    const pending = [...callbacks.values()]; callbacks.clear();
    for (const fn of pending) fn(now);
  }
  function complete() {
    frame();
    for (let i = 0; i < G.PHASES.length; i++) { frame(G.SETTLE_MS + 1); frame(G.MEASURE_MS + 1); }
  }
  return { G, B, ctx, gfx, frame, complete, writes, timerOn: () => timerOn,
    sample(n, age = 0, ms = 4) { samples = n; sampleAt = now - age; gpuMs = ms; } };
}

// A car on a 5 km lap, for GpuTestRun.locate(): the measured frames of a stretch phase drive the same 600 m.
const lapCar = () => ({ player: { s: 0 }, track: { total: 5000 } });

// GPU TEST over the real MirrorPass: 20 ms frames, 15 ms with the mirror off.
async function mirrorRun(rig, { onPhase = () => {}, atFrame = () => {} } = {}) {
  const m = bootMirror({ mobile: true, ...rig }), h = lifecycle({ mirror: m.mp }), game = lapCar();
  h.G.locate(() => ({ s: game.player.s, total: game.track.total }));
  let result;
  assert.equal(await h.G.start({ onDone: (r) => { result = r; } }), true);
  h.frame();
  for (const ph of h.G.PHASES) {
    const ms = ph.id === "mirrorOff" ? 15 : 20;
    onPhase(ph, m);
    game.player.s = 100;
    m.render(); h.frame(h.G.SETTLE_MS);
    for (let i = 0; i < 60; i++) { atFrame(ph, i, m); game.player.s = 100 + i * 10; m.render(); h.frame(ms); }
    m.render(); h.frame(h.G.MEASURE_MS - 60 * ms);
  }
  assert.equal(result.reason, "complete");
  assert.equal(m.mp.mode(), rig.mode, "the player's mirror mode is restored");
  const drew = Object.fromEntries(result.phases.map((p) => [p.id, p.mirrorDrew]));
  return { ms: result.mirrorMs, drew };
}

test("GPU TEST: a mirror saved OFF has no mirror cost, whatever the two medians say (#15256)", async () => {
  const r = await mirrorRun({ mode: "off", cam: "helmet" });
  assert.equal(r.ms, null);
  assert.equal(r.drew.default, false);
});

test("GPU TEST: a mirror the default phase drew, ON or AUTO, costs default less mirror-off", async () => {
  // Tier 4 is the held-image rung: the mirror is up on frames that do not redraw it.
  for (const rig of [{ mode: "on", cam: "chase" }, { mode: "auto", cam: "helmet" }, { mode: "auto", cam: "helmet", tier: 4 }]) {
    const r = await mirrorRun(rig);
    assert.equal(r.ms, 5, JSON.stringify(rig));
    assert.deepEqual([r.drew.default, r.drew.mirrorOff], [true, false]);
  }
});

test("GPU TEST: an AUTO mirror that did not draw has no mirror cost", async () => {
  const r = await mirrorRun({ mode: "auto", cam: "chase" });
  assert.equal(r.ms, null);
  assert.equal(r.drew.default, false);
});

test("GPU TEST: a mirror up for part of the window, never redrawn, or still up in the off phase has no cost", async () => {
  const rig = { mode: "auto", cam: "helmet" };
  const partly = await mirrorRun(rig, { atFrame: (ph, i, m) => { if (ph.id === "default" && i < 2) m.mp.setMode(i ? "auto" : "off"); } });
  assert.deepEqual([partly.ms, partly.drew.default], [null, null]);
  const stale = await mirrorRun(rig, { atFrame: (ph, i, m) => { if (ph.id === "default") m.gfx.mirrorBegin = () => false; } });
  assert.deepEqual([stale.ms, stale.drew.default], [null, null]);
  const stuck = await mirrorRun(rig, { onPhase: (ph, m) => { if (ph.id === "mirrorOff") m.mp.setMode("on"); } });
  assert.deepEqual([stuck.ms, stuck.drew.mirrorOff], [null, true]);
});

for (const initiallyOn of [false, true]) {
  test(`GPU TEST completion restores an enclosing BenchCapture timer (initially on=${initiallyOn})`, async () => {
    const h = lifecycle({ initiallyOn });
    h.B.legStart({ label: "WEBGPU" }, { gfx: h.gfx, state: "race" });
    assert.equal(h.timerOn(), true);
    assert.equal(await h.G.start(), true);
    h.complete();
    assert.equal(h.G.status().reason, "complete");
    assert.equal(h.G.status().phases, h.G.PHASES.length);
    assert.equal(h.timerOn(), true, "outer capture still owns the timer for its warm race");
    h.B.step();
    h.B.legEnd();
    assert.equal(h.timerOn(), initiallyOn, "capture restores its own prior state");
  });
}

for (const outcome of ["stopped", "refused", "rejected", "threw"]) {
  test(`GPU TEST restores a prior enabled timer when ${outcome}`, async () => {
    const h = lifecycle({ initiallyOn: true, start: () => {
      if (outcome === "refused") return false;
      if (outcome === "rejected") return Promise.reject(new Error("start failed"));
      if (outcome === "threw") throw new Error("start failed synchronously");
      return true;
    } });
    assert.equal(await h.G.start(), outcome === "stopped");
    if (outcome === "stopped") h.G.stop();
    assert.equal(h.G.active(), false);
    assert.equal(h.timerOn(), true);
  });
}

for (const config of [{}, { supported: false }, { queryThrows: true }]) {
  test(`GPU TEST safely restores standalone timer state (${JSON.stringify(config)})`, async () => {
    const h = lifecycle(config);
    assert.equal(await h.G.start(), true);
    h.complete();
    assert.equal(h.G.active(), false);
    assert.equal(h.timerOn(), false);
  });
}

for (const settle of ["refused", "accepted", "rejected"]) {
  test(`cancelled GPU TEST's late ${settle} start cannot finish a newer run`, async () => {
    let resolve, reject, starts = 0;
    const pending = new Promise((res, rej) => { resolve = res; reject = rej; });
    const h = lifecycle({ initiallyOn: true, start: () => ++starts === 1 ? pending : true });
    const first = h.G.start();
    assert.equal(h.G.stop(), true);
    assert.equal(h.timerOn(), true);
    assert.equal(await h.G.start(), true);
    if (settle === "rejected") reject(new Error("late failure"));
    else resolve(settle === "accepted");
    assert.equal(await first, false);
    assert.equal(h.G.active(), true, "the newer run retains lifecycle ownership");
    assert.equal(h.timerOn(), true);
    h.G.stop();
    assert.equal(h.timerOn(), true);
  });
}


test("GPU TEST counts new resolutions once, including equal-duration results, and excludes prior phases", async () => {
  const h = lifecycle(); let result;
  await h.G.start({ onDone: (value) => { result = value; } });
  h.sample(1); h.frame(); h.frame(h.G.SETTLE_MS + 1); // retained pre-window result
  h.sample(2); h.frame(1); // new resolved observation
  h.frame(100); // same serial cannot inflate n
  h.sample(3); h.frame(1); // an identical 4ms duration is independently fresh
  h.sample(4, 10000); h.frame(1); // delayed pre-window source result is excluded
  h.frame(h.G.MEASURE_MS); // finish first phase
  for (let i = 1; i < h.G.PHASES.length; i++) {
    h.frame(h.G.SETTLE_MS + 1); h.frame(h.G.MEASURE_MS + 1);
  }
  assert.equal(result.reason, "complete");
  assert.equal(result.phases[0].gpu.n, 2);
  assert.equal(result.phases[0].gpu.p50, 4);
  assert.equal(result.phases[0].gpuSampling.state, "fresh");
  assert.equal(result.phases[0].gpuSampling.basis, "resolved-during-window");
  for (const phase of result.phases.slice(1)) {
    assert.equal(phase.gpu, null);
    assert.equal(phase.gpuSampling.state, "no fresh sample");
  }
});

for (const mode of ["unsupported", "inactive", "missing-serial"]) {
  test(`GPU TEST labels ${mode} timing without counting cached readouts`, async () => {
    const h = lifecycle({ supported: mode !== "unsupported" }); let result;
    const timer = h.gfx.gpuTimer;
    h.gfx.gpuTimer = (on) => {
      const state = timer(on);
      if (mode === "inactive") state.on = false;
      if (mode === "missing-serial") delete state.samples;
      return state;
    };
    await h.G.start({ onDone: (value) => { result = value; } });
    h.complete();
    assert.equal(result.phases[0].gpu, null);
    assert.equal(result.phases[0].gpuSampling.state, mode === "unsupported" ? "unsupported"
      : mode === "inactive" ? "timer inactive" : "freshness unavailable");
  });
}

test("GPU TEST boost phase: the session's first deploy, its worst frame and the pipelines built in its window", async () => {
  // Bryce, 2026-10-30: "anytime I hit the boost the first time the game stalls for a second" (TLX WebGPU, iPhone).
  // No container can run that path, so the phone's own GPU TEST reads it. The base tree has no boost phase.
  const calls = [];
  let deploying = false;
  class FakeDevice { createRenderPipeline() { return {}; } createRenderPipelineAsync() { return Promise.resolve({}); } }
  const h = lifecycle({ gpuDevice: FakeDevice, boost: (on) => { if (typeof on === "boolean") { calls.push(on); deploying = on; } return deploying; } });
  let result = null;
  assert.equal(await h.G.start({ onDone: (r) => { result = r; } }), true);
  h.frame();
  h.frame(h.G.SETTLE_MS + 1); h.frame(h.G.MEASURE_MS + 1);    // default
  assert.deepEqual(calls, [], "the default phase never boosts");
  h.frame(h.G.SETTLE_MS + 1); h.frame(16);                      // boost: settled, the measure window opens, BOOST goes on
  assert.deepEqual(calls, [true]);
  new FakeDevice().createRenderPipeline();                        // the first deploy builds one pipeline...
  h.frame(16); h.frame(940); h.frame(16);                         // ...and stalls one frame
  h.frame(h.G.BOOST_WINDOW_MS);                                   // past the window: its counts are fixed
  new FakeDevice().createRenderPipeline();                        // a later build is the phase's, not the first deploy's
  h.frame(h.G.MEASURE_MS);
  assert.deepEqual(calls, [true, false], "BOOST goes off when the phase ends");
  for (let i = 2; i < h.G.PHASES.length; i++) { h.frame(h.G.SETTLE_MS + 1); h.frame(h.G.MEASURE_MS + 1); }
  assert.equal(result.reason, "complete");
  const row = result.phases.find((p) => p.id === "boost");
  assert.deepEqual(J(row.boost), { deployed: true, firstMaxMs: 940, windowMs: h.G.BOOST_WINDOW_MS, links: 0, pipes: 1 });
  assert.equal(row.pipes, 2, "the whole phase still counts every build");
  assert.deepEqual(J(result.firstBoost), J(row.boost));
  assert.deepEqual(calls, [true, false], "no other phase touches BOOST");
});


// #15642: the real governor over a frame whose cost answers to scale, boost and tier, so an unheld run sheds all it can.
function governGame(ctx, gfx) {
  let scale = 1, boost = 3;
  Object.assign(gfx, { isMobile: true, getRenderScale: () => scale, setRenderScale: (s) => { s = Math.max(0.5, Math.min(1, s)); if (s === scale) return false; scale = s; return true; },
    getDprBoost: () => boost, setDprBoost: (n) => { if (n === boost) return false; boost = n; return true; } });
  ctx.window = { __APEX_BUILD: 1 };
  ctx.Log = { info() {}, warn() {} };
  ctx.GameStore = { store: { raw: () => null, rawSet: () => true, rawDel: () => true } };
  delete ctx.PerfGov;
  vm.runInContext(GOVERNOR, ctx, { filename: absSrc("js/perf/governor.js") });
  ctx.gov = vm.runInContext("PerfGov", ctx);
  ctx.gov.init(gfx);
  ctx.quality = () => ({ hold: ctx.gov.tierHold(), autoRes: ctx.gov.autoRes(), tier: ctx.gov.tier(), scale, boost });
}
const slow = (h, n = 3000) => { for (let i = 0; i < 600; i++) h.ctx.gov.tick(16.7); for (let i = 0; i < n; i++) { const q = h.ctx.quality(); h.ctx.gov.tick(i % 20 === 0 ? 12 : (q.boost ? 6 : 0) + 24 * q.scale - 2 * q.tier); } };
const OWN = { hold: false, autoRes: true, tier: 0, scale: 1, boost: 3 };

test("GPU TEST holds tier, scale and DPR boost through over-budget frames, and an unheld governor sheds them (#15642)", async () => {
  const free = lifecycle({ governed: true });
  slow(free);
  assert.equal(free.ctx.quality().boost, 0, "normal play still sheds the boost");
  assert.ok(free.ctx.quality().scale < 1 || free.ctx.quality().tier > 0, "and then the picture");

  let atStart = null;
  const h = lifecycle({ governed: true, start: () => { atStart = h.ctx.quality(); return true; } });
  let result;
  await h.G.start({ onDone: (r) => { result = r; } });
  assert.deepEqual([atStart.hold, atStart.autoRes], [true, false], "held before the race starts");
  slow(h);
  assert.deepEqual(h.ctx.quality(), { ...OWN, hold: true, autoRes: false });
  h.complete();
  assert.equal(result.reason, "complete");
  assert.deepEqual(h.ctx.quality(), OWN, "finish gives all of it back");
  for (const p of result.phases) {
    const at = { tier: 0, scale: h.G.PHASES.find((x) => x.id === p.id).scale || 1, autoRes: false };
    assert.deepEqual(J(p.quality), { held: true, start: at, end: at, changes: 0 }, p.id);
  }
});

for (const how of ["stop", "a thrown frame", "a refused start", "a thrown start"]) {
  test(`GPU TEST gives tier, scale and DPR boost back after ${how} (#15642)`, async () => {
    const h = lifecycle({ governed: true, start: () => { if (how === "a thrown start") throw new Error("no race"); return how !== "a refused start"; } });
    await h.G.start();
    if (how === "stop") { h.frame(); h.gfx.setRenderScale(0.5); h.gfx.setDprBoost(0); h.G.stop(); }
    if (how === "a thrown frame") { h.frame(); h.gfx.setRenderScale(0.5); h.ctx.SoakRun.status = () => { throw new Error("frame threw"); }; h.frame(16); }
    assert.equal(h.G.active(), false);
    assert.deepEqual(h.ctx.quality(), OWN);
    if (how === "a thrown frame") assert.equal(h.G.status().reason, "error");
  });
}

test("GPU TEST: auto-resolution turned back on mid-run is off again from the next phase, and still restored (#15642)", async () => {
  const h = lifecycle({ governed: true }); let result;
  await h.G.start({ onDone: (r) => { result = r; } });
  h.frame(); h.ctx.gov.setAutoRes(true);
  for (let i = 0; i < h.G.PHASES.length; i++) { h.frame(h.G.SETTLE_MS + 1); h.frame(h.G.MEASURE_MS + 1); }
  assert.deepEqual(J(result.phases.slice(0, 2).map((p) => p.quality.start.autoRes)), [true, false]);
  assert.deepEqual(h.ctx.quality(), OWN);
});

test("a measured window stores each span's mean and count inside the window, and counts quality changes (#15642)", () => {
  const h = lifecycle({ governed: true }), S = vm.runInContext("PerfSpans", h.ctx);
  let at = 0; h.ctx.performance.now = () => at;
  const span = (name, ms) => { S.begin(name); at += ms; S.end(name); };
  S.on(true);
  for (let i = 0; i < 10; i++) span("render", 9);   // before the window
  const w = h.G.watch();
  for (let i = 0; i < 10; i++) { span("render", i < 6 ? 1 : 0); span("hud", 2); }
  h.gfx.setRenderScale(0.8); w.note(); w.note();
  const r = J(w.end());
  assert.deepEqual(r.spans, { unit: "CPU ms", frame: { n: 0, mean: null }, physics: { n: 0, mean: null }, render: { n: 10, mean: 0.6 }, hud: { n: 10, mean: 2 } });
  assert.deepEqual(r.quality, { held: false, start: { tier: 0, scale: 1, autoRes: true }, end: { tier: 0, scale: 0.8, autoRes: true }, changes: 1 });
  assert.equal(S.isOn(), true, "a recorder's spans stay on");
  S.on(false);
  h.G.watch().end();
  assert.equal(S.isOn(), false, "spans the window turned on go off again");
});

test("compareStretch: bins both phases drove, each weighed once; other road, thin bins and no position never count (#15635 M10)", () => {
  const G = load(), of = (o) => new Map(Object.entries(o).map(([k, [n, ms]]) => [+k, Array(n).fill(ms)]));
  // Bin 9 is 40 ms in both: the first phase sat there for 200 frames, which must not hide the 4 ms elsewhere.
  const a = of({ 1: [10, 20], 2: [10, 20], 3: [10, 20], 9: [200, 40], 20: [50, 90] }), b = of({ 1: [10, 16], 2: [10, 16], 3: [10, 16], 9: [10, 40], 30: [50, 5], 20: [2, 1] });
  assert.deepEqual(J(G.compareStretch(a, b)), { ms: -3, sharedM: 400, frames: [230, 40], why: null });
  assert.deepEqual(J(G.compareStretch(a, of({ 1: [10, 16], 2: [10, 16] }))), { ms: null, sharedM: 200, frames: [20, 20], why: "too little shared road" });
  assert.equal(G.compareStretch(a, new Map()).why, "no track position");
  assert.equal(G.compareStretch(undefined, a).ms, null);
});

// A whole run at 50 m/s on a 4 km lap whose frames cost 20 ms, 30 ms past the 2 km mark, and 5 ms less with the mirror off.
async function lapRun({ stuck = false } = {}) {
  const m = bootMirror({ mobile: true, mode: "auto", cam: "helmet" }), h = lifecycle({ mirror: m.mp }), game = { player: { s: 3900 }, track: { total: 4000 } };
  h.G.locate(() => ({ s: game.player.s, total: game.track.total }));
  let result = null, at = 0;
  await h.G.start({ onDone: (r) => { result = r; } });
  for (let i = 0; i < 60000 && !result; i++) {
    const cost = (game.player.s > 2000 ? 30 : 20) - (m.mp.mode() === "off" ? 5 : 0);
    if (!stuck || at < 26000) game.player.s = (game.player.s + 0.05 * cost) % 4000;
    at += cost; m.render(); h.frame(cost);
  }
  return { result, at, h };
}
test("GPU TEST: mirror off and the repeat wait for the default phase's stretch, so slow road elsewhere is not a cost or a drift (#15635 M10)", async () => {
  const { result, h } = await lapRun();
  assert.equal(result.reason, "complete");
  const by = Object.fromEntries(result.phases.map((p) => [p.id, p]));
  assert.equal(by.default.track.waitedMs, 0);
  for (const id of ["mirrorOff", "again"]) {
    const gap = (by[id].track.fromM - by.default.track.fromM + 4000) % 4000;
    assert.ok(gap <= by.default.track.lenM / 4 + 5, id + " starts on the stretch, " + gap + " m in");
  }
  assert.ok(by.again.track.waitedMs > 0 || by.mirrorOff.track.waitedMs > 0);
  assert.equal(result.mirrorMs, 5);
  assert.equal(result.driftMs, 0);
  assert.ok(result.mirrorTrack.sharedM >= 600 && result.mirrorTrack.why === null, JSON.stringify(result.mirrorTrack));
  assert.equal(h.G.active(), false);
});

test("GPU TEST: a car that never comes round ends the wait and reports no figure, with the reason (#15635 M10)", async () => {
  const { result, h } = await lapRun({ stuck: true });
  assert.equal(result.reason, "complete");
  assert.deepEqual([result.mirrorMs, result.driftMs], [null, null]);
  assert.equal(result.driftTrack.why, "too little shared road");
  assert.ok(result.phases.find((p) => p.id === "again").track.waitedMs >= h.G.RETURN_MS);
});

test("GPU TEST counts frames drawn at a 30 render rate, keeps the callback rate and the mode, and stores draws per frame (#15635 M11, M34)", async () => {
  const h = lifecycle();
  vm.runInContext(readFileSync(join(ROOT, "js/perf/render-rate.js"), "utf8"), h.ctx, { filename: absSrc("js/perf/render-rate.js") });
  const rate = vm.runInContext("RenderRate", h.ctx);
  rate.setMode("30");
  h.gfx.__tlx = { renderer: { info: { render: { calls: 9000, drawCalls: 420 } } } };
  let result = null;
  await h.G.start({ onDone: (r) => { result = r; } });
  for (let i = 0; i < 20000 && !result; i++) { rate.gate(1 / 60, 1000 / 60, false, true); h.frame(1000 / 60); }
  assert.equal(result.reason, "complete");
  for (const p of result.phases) {
    assert.deepEqual([p.fps, p.p50, p.frameBasis, p.drawCallsPerFrame], [30, 33.33, "drawn", 420], p.id);
    assert.ok(Math.abs(p.callbacks.fps - 60) < 0.2, String(p.callbacks.fps));
    assert.deepEqual([p.renderRate.start.mode, p.renderRate.end.tier], ["30", 30]);
    assert.ok(Math.abs(p.renderRate.drawn - p.renderRate.skipped) <= 2);
  }
});

test("GPU TEST: a pause inside a window is not one long frame (#15635 M11)", async () => {
  const h = lifecycle(), place = { s: 100, total: 5000, paused: false };
  let result = null, n = 0;
  vm.runInContext("var RenderRate", h.ctx);
  h.ctx.RenderRate = { drawCount: () => n, state: () => ({ mode: "60" }) };
  h.G.locate(() => place);
  await h.G.start({ onDone: (r) => { result = r; } });
  for (let i = 0; i < 20000 && !result; i++) {
    if (i === 600) { place.paused = true; h.frame(2500); h.frame(2500); place.paused = false; }
    n++; h.frame(20);
  }
  assert.equal(result.reason, "complete");
  for (const p of result.phases) assert.equal(p.max, 20, p.id);
});

test("headroom: the largest picture below the first that came late; a 30 cap allows two refreshes (#16430)", () => {
  const G = load(), h = (...rows) => J(G.headroom(rows.map(([px, late]) => ({ px, late }))));
  assert.deepEqual(h([2e6, 0.01], [1e6, 0], [3e6, 0.2], [4e6, 0.01]), { score: 2, unit: "megapixels", atLeast: false, missedAt: 3,
    steps: [{ mpx: 1, late: 0 }, { mpx: 2, late: 0.01 }, { mpx: 3, late: 0.2 }, { mpx: 4, late: 0.01 }], why: null });
  assert.deepEqual([h([1e6, 0], [2e6, 0]).score, h([1e6, 0], [2e6, 0]).atLeast], [2, true]);
  assert.deepEqual([h([1e6, 0.5]).score, h([1e6, 0.5]).why], [0, "frames already come late at the smallest picture"]);
  assert.equal(h([0, 0], [1e6, null]).score, null);
  assert.deepEqual([G.lateShare([16.7, 33.3, 33.3, 50], 60), G.lateShare([16.7, 33.3, 33.3, 50], 30), G.lateShare([], 60)], [0.75, 0.25, null]);
});

// A phone at 852 x 393 CSS px on a 60 Hz screen: a frame costs `perMpx` ms per megapixel on top of 4 ms, shown on the next refresh.
async function pinnedRun(perMpx, { ua = "test", boost = 0, dpr = 3, setter = true, stopAt = null, base = 4 } = {}) {
  const h = lifecycle();
  let scale = 1, own = boost;
  const cap = () => Math.min(dpr, Math.max(1.5, own)), px = (s = scale) => Math.round(852 * cap() * s) * Math.round(393 * cap() * s);
  // The upscaler keeps the canvas at full size below scale 1, so the canvas alone does not say what was rendered.
  Object.assign(h.gfx, { getRenderScale: () => scale, setRenderScale: (s) => { scale = s; }, getDprBoost: () => own, setDprBoost: (n) => { own = n; } });
  if (!setter) { delete h.gfx.getDprBoost; delete h.gfx.setDprBoost; }
  h.G.locate(null, () => ({ width: px(1), height: 1 }));
  h.ctx.window = { devicePixelRatio: dpr };
  h.ctx.navigator = { userAgent: ua, platform: "x", maxTouchPoints: 5 };
  let result = null, n = 0;
  await h.G.start({ onDone: (r) => { result = r; } });
  for (let i = 0; i < 30000 && !result; i++) { if (stopAt && own >= stopAt) { h.G.stop(); break; } h.sample(++n, 0, 60); h.frame(1000 / 60 * Math.ceil((base + perMpx * px() / 1e6) / (1000 / 60))); }
  if (!stopAt) assert.equal(result.reason, "complete");
  return { result, scale: () => scale, boost: () => own };
}
test("GPU TEST on a screen-limited phone ramps the picture until frames come late; a cheaper frame scores higher (#16430)", async () => {
  const dear = await pinnedRun(8), cheap = await pinnedRun(5), free = await pinnedRun(1);
  for (const r of [dear, cheap, free]) {
    assert.equal(r.result.fill.limited, "limited by the screen");
    assert.deepEqual([r.scale(), r.boost()], [1, 0], "the player's own resolution comes back");
  }
  const H = (r) => r.result.headroom;
  assert.ok(H(cheap).score > H(dear).score, H(cheap).score + " > " + H(dear).score);
  assert.ok(H(dear).score > 0.7 && H(dear).missedAt > H(dear).score && !H(dear).atLeast);
  assert.deepEqual([H(free).atLeast, H(free).missedAt, H(free).score], [true, null, 3.01]);
  assert.ok(H(free).score > H(cheap).score);
  assert.equal(dear.result.phases.at(-1).late, 1, "the ramp stops at the first late step");
  assert.ok(dear.result.phases.length < free.result.phases.length);
});

test("GPU TEST: no ramp when the sweep shows a slope, or when the player already has the largest picture (#16430)", async () => {
  const slope = await pinnedRun(30);
  assert.equal(slope.result.fill.limited, undefined);
  assert.equal(slope.result.phases.length, 7);
  assert.equal(slope.result.headroom.atLeast, false);
  const max = await pinnedRun(1, { boost: 3 });
  assert.deepEqual([max.result.phases.length, max.boost(), max.result.headroom.score, max.result.headroom.atLeast], [7, 3, 3.01, true]);
});

test("GPU TEST: a stop mid-ramp gives the resolution back; a renderer with no boost has no ramp; late everywhere is not the screen (#16430)", async () => {
  const cut = await pinnedRun(1, { stopAt: 2 });
  assert.deepEqual([cut.scale(), cut.boost()], [1, 0]);
  const wgx = await pinnedRun(1, { setter: false });
  assert.deepEqual([wgx.result.phases.length, wgx.result.fill.limited, wgx.result.headroom.atLeast], [7, "limited by the screen", true]);
  const cpu = await pinnedRun(1, { base: 20 });
  assert.deepEqual([cpu.result.phases.length, cpu.result.fill.limited, cpu.result.headroom.score], [7, "late at every picture size", 0]);
});

test("GPU TEST labels a GPU time relative on iOS, and only there (#16430)", async () => {
  const ios = await pinnedRun(1, { ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X)" }), other = await pinnedRun(1);
  assert.deepEqual([ios.result.phases[0].gpu.p50, ios.result.phases[0].gpu.scale], [60, "relative"]);
  assert.equal(other.result.phases[0].gpu.scale, undefined);
});

// #16442 member 2: a browser may round GPU times to 1 ms; only the average of many readings shows a smaller change.
test("gpu-test-run: 1,200 readings rounded to 1 ms still show a 0.3 ms change in the average (#16442)", () => {
  const G = load();
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const run = (ms) => G.phaseStats([16, 16], Array.from({ length: 1200 }, () => Math.round(ms + (rnd() + rnd() - 1) * 1.5)), {}).gpu;
  const a = run(6.1), b = run(6.4);
  assert.equal(a.n, 1200);
  assert.equal(a.p50, b.p50, "the middle value cannot see it");
  assert.ok(Math.abs(b.mean - a.mean - 0.3) < 0.1, `mean moved ${b.mean - a.mean}`);
});

// #16683: a screen that calls back every `ms`, with `cpu` ms of work in each frame and a GPU timer reading `gpu` ms (null: no timer).
async function heldRun({ ms = 1000 / 30, cpu = 4, gpu = 5, ua = "test", tier = 60, pausedIn = [], whole = true, stall = 0 } = {}) {
  const h = lifecycle({ supported: gpu !== null }), S = vm.runInContext("PerfSpans", h.ctx), clock = h.ctx.performance.now;
  let scale = 1, own = 0, off = 0, draws = 0, n = 0, result = null;
  const place = { s: 100, total: 5000, paused: false };
  Object.assign(h.gfx, { getRenderScale: () => scale, setRenderScale: (s) => { scale = s; }, getDprBoost: () => own, setDprBoost: (b) => { own = b; } });
  if (whole) h.gfx.__tlx = {};
  h.ctx.performance.now = () => clock() + off;
  h.G.locate(() => place, () => ({ width: 1e6 * Math.max(1.5, own), height: 1 }));
  Object.assign(h.ctx, { window: { devicePixelRatio: 3 }, navigator: { userAgent: ua, platform: "x", maxTouchPoints: 5 } });
  vm.runInContext("var RenderRate", h.ctx);
  h.ctx.RenderRate = { drawCount: () => draws, state: () => ({ mode: String(tier), tier, drawn: draws, skipped: 0 }) };
  await h.G.start({ onDone: (r) => { result = r; } });
  for (let i = 0; i < 30000 && !result; i++) {
    place.paused = pausedIn.some((id) => h.G.status().state.endsWith(" " + id));
    if (!place.paused) draws++;
    S.begin("frame"); off = cpu; S.end("frame"); off = 0;
    if (gpu !== null) h.sample(++n, 0, gpu);
    h.frame(stall && i % 300 === 299 ? stall : ms);
  }
  assert.equal(result.reason, "complete");
  return J(result);
}

test("GPU TEST on a screen held at 30 with short frame work names Low Power Mode and gives no score (#16683)", async () => {
  for (const tier of [60, 45]) {
    const r = await heldRun({ tier });
    assert.equal(r.headroom.why, "the screen is being held at 30 updates a second. Low Power Mode may be on: turn it off and run again", String(tier));
    assert.deepEqual([r.headroom.score, r.headroom.atLeast, r.headroom.missedAt, r.fill.limited, r.phases.length], [null, false, null, "held at 30 by the screen", 7]);
  }
});

test("GPU TEST: long CPU or GPU time at 30 keeps the slow verdict; 60, and a chosen 30, are unchanged (#16683)", async () => {
  for (const work of [{ cpu: 25 }, { gpu: 25 }, { cpu: 25, gpu: null }, { cpu: 25, gpu: 60, ua: "iPhone" }]) {
    const { headroom, fill } = await heldRun(work);
    assert.deepEqual([headroom.score, headroom.why, fill.limited], [0, "frames already come late at the smallest picture", "late at every picture size"], JSON.stringify(work));
  }
  const ok = await heldRun({ ms: 1000 / 60 });
  assert.deepEqual([ok.headroom.score, ok.headroom.atLeast, ok.fill.limited, ok.notMeasured], [3, true, "limited by the screen", []]);
  assert.equal((await heldRun({ tier: 30 })).headroom.atLeast, true);
});

test("GPU TEST at 30 says it cannot tell when the work is not known to fit one refresh (#16683)", async () => {
  for (const work of [{ gpu: null }, { gpu: 60, ua: "iPhone" }, { cpu: 12, gpu: 12 }, { whole: false }]) {
    const { headroom, fill } = await heldRun(work);
    assert.deepEqual([headroom.score, fill.limited], [null, "at 30 at every picture size"], JSON.stringify(work));
  }
  assert.equal((await heldRun({ gpu: 9, ua: "iPhone" })).fill.limited, "held at 30 by the screen", "a GPU time that reads too long and is still short");
  assert.equal((await heldRun({ stall: 1500 })).fill.limited, "held at 30 by the screen", "a stall in each window");
  assert.equal((await heldRun({ gpu: 25, whole: false })).headroom.score, 0, "part of the frame is already too long");
});

test("screenHold needs every measured size at 30, the smallest among them (#16683)", () => {
  const G = load(), row = (id, fps, late = 1) => ({ id, late, p50: 1000 / fps, callbacks: { fps }, spans: { frame: { n: 99, mean: 4 } }, gpu: { n: 99, mean: 4 } });
  assert.ok(G.screenHold([row("s50", 30), row("s75", 30.9), row("s100", 29.1)]));
  assert.equal(G.screenHold([row("s50", 60), row("s75", 30), row("s100", 30)]), null);
  assert.equal(G.screenHold([row("s50", 30), row("s75", 30), row("s100", 20)]), null);
  assert.equal(G.screenHold([row("s50", 30, null), row("s75", 30), row("s100", 30)]), null);
  assert.equal(G.screenHold([]), null);
});

test("GPU TEST names a step paused all the way through, and no score rests on it (#16683)", async () => {
  const top = await heldRun({ ms: 1000 / 60, pausedIn: ["s100", "default"] });
  assert.deepEqual([top.notMeasured, top.phases.find((p) => p.id === "s100").late], [["default", "s100"], null]);
  assert.equal(top.headroom.score, 3, "larger pictures kept up");
  const slow = await heldRun({ cpu: 25, pausedIn: ["s50"] });
  assert.deepEqual([slow.notMeasured, slow.headroom.score, slow.fill.limited], [["s50"], null, "late at every picture size"]);
  assert.equal(slow.headroom.why, "a picture smaller than the first late one was not measured (s50)");
  const G = load(), h = (...rows) => G.headroom(rows.map(([id, px, late]) => ({ id, px, late })));
  assert.equal(h(["a", 1e6, 0], ["b", 2e6, null], ["c", 3e6, 1]).score, null, "the answer may be b");
  assert.equal(h(["a", 1e6, 0], ["b", 2e6, 1], ["c", 3e6, null]).score, 1, "c is past the first late one");
  assert.equal(h(["a", 1e6, 0], ["b", 2e6, null], ["b2", 2e6, 0], ["c", 3e6, 1]).score, 2, "measured another time");
});

test("GPU TEST skips a ramp step that does not enlarge the canvas, and does not call it unmeasured (#16683)", async () => {
  const h = lifecycle();
  let own = 0, result = null;
  Object.assign(h.gfx, { getDprBoost: () => own, setDprBoost: (n) => { own = n; } });
  h.G.locate(null, () => ({ width: 1e6 * Math.min(2, Math.max(1.5, own)), height: 1 }));   // the canvas stops growing at 2
  h.ctx.window = { devicePixelRatio: 3 };
  await h.G.start({ onDone: (r) => { result = r; } });
  for (let i = 0; i < 30000 && !result; i++) h.frame(1000 / 60);
  assert.deepEqual(J(result.phases.slice(7).map((p) => p.id)), ["ramp 1.75", "ramp 2"]);
  assert.deepEqual([J(result.notMeasured), result.headroom.score, result.headroom.atLeast, own], [[], 2, true, 0]);
});

test("GPU TEST whose race never starts ends with no steps, no score and the holds released (#16683)", async () => {
  const h = lifecycle({ governed: true });
  let result = null, state = "loading";
  h.ctx.SoakRun.status = () => ({ state, reason: state === "done" ? "no-race" : null });
  await h.G.start({ onDone: (r) => { result = r; } });
  for (let i = 0; i < 100; i++) h.frame(1000);
  assert.deepEqual([result, h.G.status().state], [null, "starting"]);
  state = "done"; h.frame(16);
  assert.deepEqual([result.reason, result.phases.length, result.fill, result.headroom.score], ["soak-no-race", 0, null, null]);
  assert.deepEqual([J(result.notMeasured), h.G.active()], [[], false]);
  assert.deepEqual(h.ctx.quality(), OWN);
});
