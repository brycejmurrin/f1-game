// Boot / race-entry idle prefetch: LazyBundles.raceAssets, TrackBuildClient spawn gating,
// renderer-boot adapter probe cap, Assets strip-decode yields.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import path from "path";
import vm from "vm";
import { createRequire } from "node:module";
import { absSrc } from "../helpers/abs-src.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";
import { loadDom } from "../helpers/dom-vm.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");

test("raceAssets schedules scenery on microtask and LAZY_RACE on idle", () => {
  const src = read("js/core/lazy-bundles.js");
  assert.match(src, /function scheduleIdle\(fn, timeoutMs\)/, "idle helper");
  assert.match(src, /requestIdleCallback\(fn, \{ timeout: ms \}\)/, "rIC with timeout");
  assert.match(src, /else setTimeout\(fn, ms\);/, "Safari timer fallback");
  assert.match(src, /function raceAssets\(\)/, "sync scheduler (not async await on critical path)");
  assert.match(src, /queueMicrotask\(kickScenery\)/, "scenery on microtask (game-vm rIC is a no-op)");
  assert.match(src, /scheduleIdle\(\(\) => \{ ensureLightPresets\(\); \}, 8000\)/, "lights on idle");
  assert.match(src, /function ensureLightPresets\(\) \{\s*if \(window\.LightPresets\) return/, "idle lights fetch is a no-op once the presets are resident");
  assert.doesNotMatch(src, /ensureCircuit\(deps\.getContext\(\)\.trackIdx\);\s*ensureScenery/,
    "no redundant ensureCircuit kick beside ensureScenery");
  // 3-F4 / R3-ASYNC-2: raceAssets may call idleWarm, but only with wantAgentSurface()
  // — a player's title never pays the TRACK_VM heap; build() still spawns on first use.
  assert.match(src.replace(/\/\/.*$/gm, ""), /TrackBuildClient\.idleWarm\(wantAgentSurface\(\)\)/,
    "agent-gated idleWarm from raceAssets");
});

test("raceAssets microtask kicks scenery; idle injects lights", async () => {
  const loader = read("js/core/script-loader.js");
  const bundles = read("js/core/lazy-bundles.js");
  const idles = [];
  let lightLoads = 0;
  const ctx = vm.createContext({
    ApexRoster: {
      DEFERRED: {}, DEFERRED_EDGES: [], LAZY_AGENT: [], LAZY_EDGES: [],
      LAZY_RACE: ["js/lighting/presets.js"], LAZY_AUDIO: [], LAZY_AUDIO_EDGES: [],
      LAZY_RACE_SESSION: [], LAZY_RACE_SESSION_EDGES: [],
      LAZY_TRACK_BUILD: [], LAZY_TRACK_BUILD_EDGES: [],
      // Avoid CIRCUITS_DIR + runInContext in this file (load-order scenery roster guard).
      SCENERY_DIR: "js/circuits/scenery", LAZY_SCENERY: [],
      LAZY_DATA: [], LAZY_DATA_EDGES: [], LAZY_NET: [], LAZY_NET_EDGES: [],
    },
    window: { __APEX_BUILD: "test", LightPresets: null },
    PitLane: { _stub: true },
    Tracks: {
      LIST: [{ id: "monza", custom: true, scenery: () => {} }],
      circuitPayloadResident: () => true,
      hydrate: () => true,
    },
    TrackScenery: { monza: () => {} },
    TrackBuildProps: { build() {} }, TrackModels: {}, TrackHiddenFaces: {},
    Assets: { modelsReady: () => Promise.resolve(0) },
    Log: { warn() {}, info() {} },
    els: { datahub: {} },
    queueMicrotask: (fn) => queueMicrotask(fn),
    requestIdleCallback(fn, opts) { idles.push({ fn, opts }); return idles.length; },
    setTimeout() { throw new Error("setTimeout fallback must not run when rIC exists"); },
    document: {
      createElement() { return { dataset: {}, remove() {} }; },
      head: { appendChild(node) {
        lightLoads++;
        queueMicrotask(() => {
          ctx.window.LightPresets = {};
          node.onload();
        });
      } },
    },
  });
  vm.runInContext(loader + "\n" + bundles + `
    const lb = LazyBundles.create({
      els, loadBackendScripts: ScriptLoader.create().load,
      getContext: () => ({ trackIdx: 0 }),
      applyLightTuneIfReady() {},
      bindAgent() {}, createNetwork() { return { wire() {} }; },
      onAudioReady() {},
    });
    globalThis.__raceAssets = lb.raceAssets;
  `, ctx);
  ctx.__raceAssets();
  assert.equal(idles.length, 4, "lights + race-session + results-sheet + audio-prefetch on idle");
  const lightIdle = idles.find((i) => i.opts && i.opts.timeout === 8000);
  assert.ok(lightIdle, "lights idle at 8000ms");
  assert.ok(idles.some((i) => i.opts && i.opts.timeout === 9000), "race-session idle at 9000ms");
  assert.ok(idles.some((i) => i.opts && i.opts.timeout === 12000), "audio HTTP prefetch idle at 12000ms");
  assert.ok(idles.some((i) => i.opts && i.opts.timeout === 9500), "results-sheet idle at 9500ms");
  await new Promise((r) => queueMicrotask(r));
  assert.equal(lightLoads, 0, "lights not yet");
  await lightIdle.fn();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(lightLoads, 1, "LAZY_RACE injected on idle");
  assert.ok(ctx.window.LightPresets, "presets global set after inject");
});

// #15623 B4: Safari has no requestIdleCallback; an 800 ms cap on the fallback fired every slot in one burst.
function safariTitle({ session, globals = {} }) {
  let now = 0;
  const timers = [], loads = [], roster = (o) => new Proxy(o, { get: (t, k) => (k in t ? t[k] : []) });
  const ctx = vm.createContext({
    ApexRoster: roster({ DEFERRED: {}, LAZY_RACE: ["js/lighting/presets.js", "js/data/garage-entrance-motion.js"],
      LAZY_RACE_SESSION: session, LAZY_AUDIO: ["js/audio/engine.js"], SCENERY_DIR: "js/circuits/scenery" }),
    window: { __APEX_BUILD: "test", LightPresets: null }, PitLane: { _stub: true },
    Tracks: { LIST: [{ id: "monza", custom: true, scenery: () => {} }], circuitPayloadResident: () => true, hydrate: () => true },
    TrackScenery: { monza: () => {} }, TrackBuildProps: { build() {} }, TrackModels: {}, TrackHiddenFaces: {},
    Assets: { modelsReady: () => Promise.resolve(0) }, Log: { warn() {}, info() {} },
    GameResults: { ensureLoaded: () => { loads.push([now, "results"]); return Promise.resolve(true); } },
    fetch: (url) => { loads.push([now, String(url).replace(/\?.*/, "")]); return Promise.resolve({ ok: true, arrayBuffer: async () => null }); },
    queueMicrotask: (fn) => queueMicrotask(fn),
    setTimeout(fn, ms) { timers.push({ fn, at: now + (ms || 0) }); return timers.length; }, clearTimeout() {},
    els: { datahub: {} }, ...globals,
  });
  ctx.loadBackendScripts = (files) => { for (const f of files) loads.push([now, f]); return Promise.resolve(true); };
  vm.runInContext(read("js/core/lazy-bundles.js") + `
    globalThis.__lb = LazyBundles.create({ els, loadBackendScripts, getContext: () => ({ trackIdx: 0 }),
      applyLightTuneIfReady() {}, bindAgent() {}, createNetwork() { return { wire() {} }; }, onAudioReady() {} });
  `, ctx, { filename: absSrc("js/core/lazy-bundles.js") });
  const lb = ctx.__lb, settle = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); };
  const runTo = async (t) => {
    for (;;) {
      timers.sort((a, b) => a.at - b.at);
      if (!timers.length || timers[0].at > t) break;
      const next = timers.shift(); now = next.at; next.fn(); await settle();
    }
    now = t;
  };
  return { ctx, lb, loads, settle, runTo };
}

test("without requestIdleCallback each title prefetch fires at its own time, and idle() waits for the last", async () => {
  const { lb, loads, settle, runTo } = safariTitle({ session: ["js/race/pit-lane.js"] });
  lb.raceAssets(); await settle(); loads.length = 0;   // the scenery microtask is not a slot
  await runTo(5999);
  assert.deepEqual(loads, [], "nothing is fetched before the first slot");
  await runTo(11999);
  assert.equal(lb.idle(), false, "the audio slot is still queued");
  await runTo(13000);
  const at = (f) => (loads.find(([, name]) => name === f) || [])[0];
  assert.deepEqual([at("js/data/garage-entrance-motion.js"), at("js/lighting/presets.js"), at("js/race/pit-lane.js"), at("results"), at("js/audio/engine.js")],
    [6000, 8000, 9000, 9500, 12000], "each slot at its own time");
  assert.equal(lb.idle(), true, "every slot has run and its load settled");
});

// The LEAVE preview's motion ships in the race-session bundle, whose slot is 9 s away: its panel must ask for it.
test("tapping GARAGE ENTER & LEAVE loads the LEAVE motion at once, without the race-session slot", async () => {
  const motion = ["js/data/garage-departure-motion.js", "js/garage/departure-wheels.js"];
  const { LAZY_RACE_SESSION } = createRequire(import.meta.url)("../../tools/manifest.cjs");
  assert.deepEqual(motion.filter((f) => !LAZY_RACE_SESSION.includes(f)), [], "the motion still ships in that bundle");
  const dom = makeDom(), panel = dom.byId("garrival");
  panel.hidden = true;
  const { ctx, lb, loads, settle, runTo } = safariTitle({ session: motion, globals: { document: dom.document } });
  loadDom(ctx);
  for (const f of ["js/core/mat4.js", "js/garage/crew-draw.js", "js/garage/arrival.js"]) vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  vm.runInContext("GarageArrival", ctx).bindSettings((id) => dom.byId(id), { get: () => null, set() {} });
  lb.raceAssets(); await settle(); await runTo(1000);
  const asked = () => loads.filter(([, f]) => motion.includes(f));
  assert.deepEqual(asked(), [], "nothing has asked for it a second into the title");
  dom.byId("pm-garrival").onclick();
  await settle(); await runTo(1000);
  assert.deepEqual(asked(), motion.map((f) => [1000, f]), "both files load on the tap");
  assert.equal(panel.hidden, false, "and the panel opened");
});

// 3-F4: the default-ON build worker (multi-core, no stored key) imports all of
// TRACK_VM — every LAZY_CIRCUIT payload, ~1.36 MB, a ~20 MB heap — and only an
// in-session track switch (game.js loadTrackStepped, state race/count) posts to
// it. The title's idle prefetch must not spawn it.
test("the title's idle prefetch spawns no build worker on a multi-core device (3-F4)", async () => {
  const idles = [];
  let workers = 0;
  const ctx = vm.createContext({
    ApexRoster: {
      DEFERRED: {}, DEFERRED_EDGES: [], LAZY_AGENT: [], LAZY_EDGES: [],
      LAZY_RACE: [], LAZY_AUDIO: [], LAZY_AUDIO_EDGES: [],
      LAZY_RACE_SESSION: [], LAZY_RACE_SESSION_EDGES: [],
      LAZY_TRACK_BUILD: [], LAZY_TRACK_BUILD_EDGES: [],
      SCENERY_DIR: "js/circuits/scenery", LAZY_SCENERY: [],
      LAZY_DATA: [], LAZY_DATA_EDGES: [], LAZY_NET: [], LAZY_NET_EDGES: [],
      TRACK_VM: ["js/track/tracks.js"], TRACK_WORKER_EXTRA: [],
    },
    window: { __APEX_BUILD: "test", LightPresets: {} },
    navigator: { hardwareConcurrency: 4 },
    localStorage: { getItem: () => null, setItem() {} },   // no stored key: the worker's default is ON
    location: { href: "http://x/" }, URL,
    Worker: class { constructor() { workers++; } postMessage() {} terminate() {} },
    PitLane: { _stub: true },
    Tracks: { LIST: [{ id: "monza", custom: true, scenery: () => {} }], circuitPayloadResident: () => true, hydrate: () => true },
    TrackScenery: { monza: () => {} },
    TrackBuildProps: { build() {} }, TrackModels: {}, TrackHiddenFaces: {},
    Assets: { modelsReady: () => Promise.resolve(0) },
    Log: { warn() {}, info() {} },
    els: { datahub: {} },
    queueMicrotask: (fn) => queueMicrotask(fn),
    requestIdleCallback(fn, opts) { idles.push({ fn, opts }); return idles.length; },
    setTimeout(fn) { fn(); return 1; }, clearTimeout() {},
    document: {
      readyState: "complete", getElementById: () => null, addEventListener() {}, querySelectorAll: () => [],
      createElement() { return { dataset: {}, remove() {} }; },
      head: { appendChild(node) { queueMicrotask(() => node.onload && node.onload()); } },
    },
  });
  vm.runInContext(read("js/track/build-client.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/track/build-client.js") });
  assert.equal(ctx.TrackBuildClient.enabled(), true, "the worker is default ON here, as on every multi-core phone");
  vm.runInContext(read("js/core/script-loader.js") + "\n" + read("js/core/lazy-bundles.js") + `
    const lb = LazyBundles.create({
      els, loadBackendScripts: ScriptLoader.create().load,
      getContext: () => ({ trackIdx: 0 }),
      applyLightTuneIfReady() {},
      bindAgent() {}, createNetwork() { return { wire() {} }; },
      onAudioReady() {},
    });
    lb.raceAssets();
  `, ctx);
  for (let i = 0; i < 4; i++) {
    await new Promise((r) => setImmediate(r));
    for (const idle of idles.splice(0)) { try { await idle.fn(); } catch (_) { /* a stubbed bundle may refuse; only the worker count matters */ } }
  }
  assert.equal(workers, 0, "no Worker is constructed at the title");
});

// 3-F4 / R3-ASYNC-2: idleWarm remains for the agent surface only; spawn() still
// refuses while the worker is off.
test("TrackBuildClient.idleWarm is agent-gated; spawn() no-ops when build worker is off", () => {
  const src = read("js/track/build-client.js");
  assert.match(src, /function idleWarm\(agentSurface\)/);   // R3-ASYNC-2: spawns only for the agent surface
  assert.match(src, /if \(!enabled\(\)\) return null/);
  assert.match(src, /requestIdleCallback\(kick, \{ timeout: 3000 \}\)/);
  const main = vm.createContext({
    localStorage: { getItem: () => "0", setItem() {} },
    document: { readyState: "complete", getElementById: () => null, addEventListener() {} },
    location: { href: "http://x/" },
    Worker: class { constructor() { throw new Error("must not spawn when off"); } },
    Log: { warn() {}, info() {} },
    performance: { now: () => 0 },
    requestIdleCallback(fn) { fn(); return 1; },
    setTimeout() {},
    URL,
  });
  vm.runInContext(read("js/track/build-client.js").replace(/^const\b/gm, "var"), main, { filename: absSrc("js/track/build-client.js") });
  assert.equal(typeof main.TrackBuildClient.idleWarm, "function");
  assert.equal(main.TrackBuildClient.idleWarm(true), null, "off: idleWarm reports nothing and does not spawn");
  assert.equal(main.TrackBuildClient.spawn(), null);
});

// Run the real gpuAdapterAvailable() (sliced out of renderer-boot.js by brace depth, then
// evaluated) against a fake navigator.gpu and fake timers, so the adapter race runs.
function adapterProbe({ requestAdapter, withTimers = true }) {
  const boot = read("js/render/renderer-boot.js");
  const at = boot.indexOf("let _adapterWhy");
  const fnAt = boot.indexOf("async function gpuAdapterAvailable()");
  assert.ok(at >= 0 && fnAt > at, "adapter probe not found in renderer-boot.js");
  let depth = 0, i = boot.indexOf("{", fnAt);
  for (; i < boot.length; i++) {
    if (boot[i] === "{") depth++;
    else if (boot[i] === "}" && --depth === 0) break;
  }
  const timers = [], cleared = [];
  // takeEarlyAdapter lives outside the slice (the eval-time request, A·H15): none is in flight here, so the probe asks.
  const sandbox = { navigator: { gpu: { requestAdapter } }, Promise, takeEarlyAdapter: () => null };
  if (withTimers) {
    sandbox.setTimeout = (fn, ms) => { timers.push({ fn, ms }); return timers.length; };
    sandbox.clearTimeout = (id) => { cleared.push(id); };
  }
  const ctx = vm.createContext(sandbox);
  const ask = boot.match(/^function askAdapter\(\) \{[\s\S]*?^\}/m);   // the real request, options and all (#16427)
  assert.ok(ask, "askAdapter not found in renderer-boot.js");
  vm.runInContext(ask[0] + "\n" + boot.slice(at, i + 1) + "\nthis.probe = async () => ({ ok: await gpuAdapterAvailable(), slow: _adapterSlow, why: _adapterWhy });", ctx,
    { filename: absSrc("js/render/renderer-boot.js") });
  return { probe: ctx.probe, timers, cleared };
}

test("renderer-boot: a never-resolving requestAdapter hits the 4 s cap and reads as SLOW, not absent", async () => {
  const h = adapterProbe({ requestAdapter: () => new Promise(() => {}) });
  const p = h.probe();
  await new Promise((r) => setImmediate(r));
  assert.equal(h.timers.length, 1, "the hang timer was armed");
  assert.equal(h.timers[0].ms, 4000, "seconds-scale hang cap");
  h.timers[0].fn();
  const r = await p;
  assert.equal(r.ok, false);
  assert.equal(r.slow, true, "a slow adapter is not an absent one (#2285)");
  assert.deepEqual(h.cleared, [1], "the hang timer is cleared on the way out");
});

test("renderer-boot: an adapter that settles first wins, clears the timer, and null reads as absent", async () => {
  const good = adapterProbe({ requestAdapter: async () => ({}) });
  const g = await good.probe();
  assert.deepEqual({ ok: g.ok, slow: g.slow }, { ok: true, slow: false });
  assert.deepEqual(good.cleared, [1]);
  const none = adapterProbe({ requestAdapter: async () => null });
  const n = await none.probe();
  assert.deepEqual({ ok: n.ok, slow: n.slow }, { ok: false, slow: false });
  assert.match(n.why, /returned null/);
  const noTimers = adapterProbe({ requestAdapter: async () => ({}), withTimers: false });
  assert.equal((await noTimers.probe()).ok, true, "a VM harness without timers still awaits the adapter");
});

test("renderer-boot idle-preloads the three vendor island on an idle slice", () => {
  const boot = read("js/render/renderer-boot.js");
  assert.match(boot, /requestIdleCallback\(kick, \{ timeout: 800 \}\)/,
    "three modulepreload waits for an idle slice");
  assert.match(boot, /rel = "modulepreload"/);
});

test("Assets strip decode gives a future task a turn between successive layers", async () => {
  for (const schedulerAvailable of [true, false]) {
    const turns = [], decoded = [], closed = [];
    let uploads = 0, microtasks = 0, installed = 0;
    const defer = (kind) => new Promise((resolve) => turns.push({ kind, run: resolve }));
    const ctx = vm.createContext({
      Log: { info() {}, enabled: () => false },
      queueMicrotask(fn) { microtasks++; queueMicrotask(fn); },
      setTimeout(fn, delay) { assert.equal(delay, 0); turns.push({ kind: "timer", run: fn }); return turns.length; },
      ...(schedulerAvailable ? { scheduler: { yield: () => defer("scheduler") } } : {}),
      fetch: async (url) => url.endsWith("manifest.json")
        ? { ok: true, json: async () => ({ materials: { size: 1, albedo: "albedo.png",
          layers: [{ mat: 1, scale: 1 }, { mat: 2, scale: 1 }, { mat: 4, scale: 1 }] } }) }  // GLASS 3 has no slot (#13669)
        : { ok: true, blob: async () => ({ size: 3 }) },
      createImageBitmap: async (_, x, y) => { decoded.push(y); return { close() { closed.push(y); } }; },
    });
    const assets = vm.runInContext(read("js/render/shared/assets.js") + ";Assets", ctx, { filename: absSrc("js/render/shared/assets.js") });
    assets.init({ createTextureArray() { uploads++; return {}; }, setMaterialMaps() { installed++; } });
    const pending = assets.load();
    const settle = () => new Promise(setImmediate);
    await settle();
    assert.deepEqual(decoded, [1], "only the first layer may decode before another task runs");
    assert.equal(uploads, 0);
    const ys = [1, 2, 4];
    for (const layer of [2, 3]) {
      assert.equal(turns.length, 1, "one continuation awaits a real task boundary");
      const turn = turns.shift();
      assert.equal(turn.kind, schedulerAvailable ? "scheduler" : "timer", "prefer scheduler; timer fallback must beat a microtask");
      turn.run(); await settle();
      assert.deepEqual(decoded, ys.slice(0, layer));
      if (layer === 2) assert.equal(uploads, 0, "do not upload a partially decoded strip");
    }
    assert.equal(await pending, true);
    assert.equal(microtasks, 0, "microtask-only continuation would drain all layers before the next task");
    assert.equal(uploads, 1); assert.equal(installed, 1);
    assert.deepEqual(closed, ys, "decoded owners close exactly once after the completed upload");
    assert.equal(turns.length, 0);
  }
});

// #3110: Save-Data or a 2G link skips the title's idle lighting, race-session
// and audio prefetches (startRace awaits all three); the selected circuit's
// scenery still loads. A normal link keeps all.
test("raceAssets skips the lighting, race-session and audio prefetches under Save-Data or 2G, keeps them otherwise (#3110)", async () => {
  const loader = read("js/core/script-loader.js");
  const bundles = read("js/core/lazy-bundles.js");
  const run = async (connection) => {
    const idles = [];
    let sceneryKicks = 0;
    const ctx = vm.createContext({
      ApexRoster: {
        DEFERRED: {}, DEFERRED_EDGES: [], LAZY_AGENT: [], LAZY_EDGES: [],
        LAZY_RACE: [], LAZY_AUDIO: [], LAZY_AUDIO_EDGES: [],
        LAZY_RACE_SESSION: [], LAZY_RACE_SESSION_EDGES: [],
        LAZY_TRACK_BUILD: [], LAZY_TRACK_BUILD_EDGES: [],
        SCENERY_DIR: "js/circuits/scenery", LAZY_SCENERY: [],
        LAZY_DATA: [], LAZY_DATA_EDGES: [], LAZY_NET: [], LAZY_NET_EDGES: [],
      },
      navigator: connection === undefined ? { userAgent: "test" } : { userAgent: "test", connection },
      window: { __APEX_BUILD: "test", LightPresets: null },
      PitLane: { _stub: true },
      Tracks: {
        LIST: [{ id: "monza", custom: true, scenery: () => {} }],
        circuitPayloadResident: () => { sceneryKicks++; return true; },
        hydrate: () => true,
      },
      TrackScenery: { monza: () => {} },
      TrackBuildProps: { build() {} }, TrackModels: {}, TrackHiddenFaces: {},
      Assets: { modelsReady: () => Promise.resolve(0) },
      Log: { warn() {}, info() {} },
      els: { datahub: {} },
      queueMicrotask: (fn) => queueMicrotask(fn),
      requestIdleCallback(fn, opts) { idles.push(opts && opts.timeout); return idles.length; },
      setTimeout() { throw new Error("setTimeout fallback must not run when rIC exists"); },
      document: { createElement() { return { dataset: {}, remove() {} }; }, head: { appendChild() {} } },
    });
    vm.runInContext(loader + "\n" + bundles + `
      globalThis.__lb = LazyBundles.create({
        els, loadBackendScripts: ScriptLoader.create().load,
        getContext: () => ({ trackIdx: 0 }),
        applyLightTuneIfReady() {}, bindAgent() {}, createNetwork() { return { wire() {} }; }, onAudioReady() {},
      });
    `, ctx);
    ctx.__lb.raceAssets();
    await new Promise((r) => setTimeout(r, 0));
    return { idles: idles.sort((a, b) => a - b), sceneryKicks };
  };
  assert.deepEqual((await run(undefined)).idles, [8000, 9000, 9500, 12000], "no Network Information API: unchanged");
  assert.deepEqual((await run({ saveData: false, effectiveType: "4g" })).idles, [8000, 9000, 9500, 12000], "a normal link prefetches");
  assert.deepEqual((await run({ saveData: false, effectiveType: "3g" })).idles, [8000, 9000, 9500, 12000], "3G still prefetches");
  const sd = await run({ saveData: true, effectiveType: "4g" });
  // #3110 F2: the lights skip too — startRace awaits ensureLightPresets when they are absent.
  assert.deepEqual(sd.idles, [], "Save-Data: no idle prefetch at all");
  assert.ok(sd.sceneryKicks > 0, "the selected circuit's scenery still kicks under Save-Data");
  assert.deepEqual((await run({ saveData: false, effectiveType: "slow-2g" })).idles, [], "slow-2g: no idle prefetch");
  assert.deepEqual((await run({ saveData: false, effectiveType: "2g" })).idles, [], "2g: no idle prefetch");
});
