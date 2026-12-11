/* lazy-bundles-prefetch.test.mjs — the lazy-bundle loaders under a flaky network.
 *
 * Pins five defects found by the 2026-10 render/boot hunt, each reproduced against
 * the REAL js/core/lazy-bundles.js + script-loader.js (a fake <script> that
 * evaluates the real repo file, or a synthetic one where the real file needs a
 * browser):
 *   - raceAssets() prefetches the selected circuit's scenery on EVERY boot; a failed
 *     circuit payload rejected ensureCircuit and painted the red overlay on the title;
 *   - a partial LAZY_RACE_SESSION / LAZY_AUDIO failure was never repaired (one
 *     global tested, the rest never loaded, the on-ready hook never ran);
 *   - ensureNet's retry re-injected the 14 script-level-const files;
 *   - a failed agent surface latched for the session;
 *   - a post-load hook that throws latched a rejected memo (RACE! dead until reload);
 *   - a scenery fetch that failed was indistinguishable from one that landed.
 * Run: node --test tests/unit/lazy-bundles-prefetch.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { loadJs } from "../../tools/lib/game-vm.cjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";
import { seedLog } from "../helpers/seed-log.mjs";
import { seedStore } from "../helpers/seed-store.mjs";
import { makeStorage } from "../helpers/storage-faults.mjs";

const read = (rel) => readFileSync(path.join(ROOT, rel), "utf8");
const manifest = createRequire(import.meta.url)("../../tools/manifest.cjs");
const loaderSrc = read("js/core/script-loader.js");
const bundlesSrc = read("js/core/lazy-bundles.js");

const tick = () => new Promise((r) => setTimeout(r, 0));

/* A page whose <script> tags are fed by `body(rel)` (the source to evaluate) and
   `failOnce` (srcs whose first request errors). Counts every injection per src. */
function world({ roster = {}, failOnce = [], failTimes = {}, body, globals = {}, deps = {} }) {
  const injected = new Map(), evalErrors = [], logged = [], fail = new Set(failOnce), failLeft = new Map(Object.entries(failTimes));
  const ctx = vm.createContext({
    console, Promise, setTimeout, clearTimeout, queueMicrotask, URLSearchParams, TextEncoder, TextDecoder,
    ApexRoster: {
      DEFERRED: {}, DEFERRED_EDGES: [], LAZY_AGENT: [], LAZY_EDGES: [], LAZY_RACE: [],
      LAZY_RACE_SESSION: [], LAZY_RACE_SESSION_EDGES: [], LAZY_AUDIO: [], LAZY_AUDIO_EDGES: [],
      LAZY_TRACK_BUILD: [], LAZY_TRACK_BUILD_EDGES: [],
      LAZY_DATA: [], LAZY_DATA_EDGES: [], LAZY_NET: [], LAZY_NET_EDGES: [],
      SCENERY_DIR: "js/circuits/scenery", ...roster,
    },
    localStorage: { getItem() { return null; } },
    navigator: { userAgent: "apex-game-vm" },
    location: { search: "", hostname: "example.com" },
    Log: { warn() {}, info() {}, error(_ns, m) { logged.push(m); } },
    els: {},
    // Empty LAZY_TRACK_BUILD: stubs keep ensureScenery from failing the toolkit gate.
    TrackBuildProps: { build() {} }, TrackModels: {}, TrackHiddenFaces: {}, TrackGraph: {},
    FlybySeq: { solve() {} }, TrackTerrainQuery: {}, TrackBuildRun: {}, TrackStartLine: {},
    ...globals,
  });
  ctx.window = ctx;
  ctx.document = {
    createElement() { return { dataset: {}, remove() {} }; },
    head: { appendChild(el) {
      if (el.rel === "preload") return;   // ScriptLoader.preload: a fetch hint, not an inject
      const rel = el.src.replace(/\?.*$/, "");
      injected.set(rel, (injected.get(rel) || 0) + 1);
      setTimeout(() => {
        if (fail.delete(rel)) { el.onerror(); return; }
        if (failLeft.get(rel) > 0) { failLeft.set(rel, failLeft.get(rel) - 1); el.onerror(); return; }
        try { vm.runInContext(body(rel), ctx, { filename: absSrc(rel) }); }
        catch (e) { evalErrors.push(rel + ": " + e.message); }
        el.onload();
      }, 0);
    } },
  };
  vm.runInContext(loaderSrc + "\n" + bundlesSrc + "\nthis.ScriptLoader = ScriptLoader; this.LazyBundles = LazyBundles;", ctx);
  const sl = ctx.ScriptLoader.create();
  const lb = ctx.LazyBundles.create({ els: {}, loadBackendScripts: sl.load, getContext: () => ({}), ...deps });
  return { ctx, lb, injected, evalErrors, logged };
}

test("raceAssets: a circuit payload that cannot load never reaches the unhandled-rejection overlay", async () => {
  const rejections = [];
  const onRej = (e) => rejections.push(String((e && e.message) || e));
  process.on("unhandledRejection", onRej);
  try {
    // The offline / CDN-404 / stale-tab loader: every script request errors.
    const flaky = world({
      globals: { Tracks: { LIST: [{ id: "monza" }], circuitPayloadResident: () => false, hydrate: () => true } },
      body: () => "",
      deps: { applyLightTuneIfReady() {}, loadBackendScripts: async () => false, getContext: () => ({ trackIdx: 0 }) },
    });
    flaky.lb.raceAssets();
    await tick(); await tick(); await tick();
    await new Promise((r) => setTimeout(r, 50));   // unhandledRejection fires after the microtask drain
    assert.deepEqual(rejections, []);
  } finally { process.off("unhandledRejection", onRej); }
});

test("ensureRaceSession: a partial failure is repaired by the next call, and the hook runs once", async () => {
  let hooks = 0;
  const w = world({
    roster: { LAZY_RACE_SESSION: manifest.LAZY_RACE_SESSION, LAZY_RACE_SESSION_EDGES: manifest.LAZY_RACE_SESSION_EDGES },
    failOnce: ["js/race/engineer.js"],
    body: (rel) => read(rel),
    deps: { onRaceSessionReady() { hooks++; } },
  });
  vm.runInContext(read("js/core/mat4.js") + "\nthis.M4 = M4;", w.ctx, { filename: absSrc("js/core/mat4.js") });
  vm.runInContext(read("js/race/session-phys.js"), w.ctx, { filename: absSrc("js/race/session-phys.js") });
  vm.runInContext(read("js/race/session-stub.js"), w.ctx, { filename: absSrc("js/race/session-stub.js") });
  // FULL before the group, as in the shell: the coach body reads its façade's GOALS at eval (#4748).
  vm.runInContext(read("js/race/driving-coach-boot.js"), w.ctx, { filename: absSrc("js/race/driving-coach-boot.js") });
  vm.runInContext(read("js/race/car-fields.js"), w.ctx, { filename: absSrc("js/race/car-fields.js") });   // FULL: sim-state.js reads CarFields.SNAPSHOT at eval
  vm.runInContext(read("js/race/race-control.js"), w.ctx, { filename: absSrc("js/race/race-control.js") });   // FULL (eager): race-radio.js reads RaceControl.LEVEL at eval (#7930)
  // FULL (eager): last-out.js registers its results hook with GameModes at eval (#9563). The registry is all it needs here.
  vm.runInContext("var GameModes = { defineResults() {} };", w.ctx, { filename: absSrc("js/race/session-entry.js") });
  const stub = (g) => vm.runInContext(`${g}._stub`, w.ctx);
  assert.equal(await w.lb.ensureRaceSession(), false, "engineer.js failed once");
  assert.equal(hooks, 0, "no hook on an incomplete group");
  assert.equal(stub("RaceEngineer"), true);
  assert.equal(await w.lb.ensureRaceSession(), true, "the retry loads what is missing");
  assert.equal(hooks, 1);
  assert.equal(stub("RaceEngineer"), undefined, "engineer is now the real module");
  assert.equal(await w.lb.ensureRaceSession(), true);
  assert.equal(hooks, 1, "on-ready runs exactly once");
  assert.equal(w.injected.get("js/race/engineer.js"), 2);
  for (const f of manifest.LAZY_RACE_SESSION) {
    if (f !== "js/race/engineer.js") assert.equal(w.injected.get(f) || 0, 1, f + " was already real: no second inject");
  }
  assert.deepEqual(w.evalErrors, []);
});

for (const failing of ["js/net/lobby.js", "js/net/qr.js"]) {
  test(`ensureNet: a failed ${failing} retries without re-injecting the script-level consts that landed`, async () => {
    const w = world({
      roster: { LAZY_NET: manifest.LAZY_NET, LAZY_NET_EDGES: manifest.LAZY_NET_EDGES },
      failOnce: [failing],
      body: (rel) => read(rel),
      deps: { createNetwork: () => ({ wire() {} }) },
    });
    vm.runInContext(read("js/core/mat4.js") + "\nthis.M4 = M4;", w.ctx, { filename: absSrc("js/core/mat4.js") });
    assert.equal(await w.lb.ensureNet(), false);
    assert.equal(await w.lb.ensureNet(), true);
    assert.deepEqual(w.evalErrors, [], "no 'Identifier has already been declared'");
    for (const f of manifest.LAZY_NET) assert.equal(w.injected.get(f), f === failing ? 2 : 1, f);
  });
}

// #8656: a net file with no NET_READY row reads as ready the moment its <script> loads, so a response that
// landed without defining its global is marked evaluated and never re-injected. NetRtc (transport-rtc.js,
// peeled from transport.js in #8645) needs its row: removing it fails this test.
test("ensureNet: a transport-rtc.js that loaded without NetRtc is not ready, and the retry re-injects it", async () => {
  const rtc = "js/net/transport-rtc.js";
  let rtcBodies = 0;
  const w = world({
    roster: { LAZY_NET: manifest.LAZY_NET, LAZY_NET_EDGES: manifest.LAZY_NET_EDGES },
    body: (rel) => (rel === rtc && rtcBodies++ === 0 ? "" : read(rel)),   // first response: no NetRtc
    deps: { createNetwork: () => ({ wire() {} }) },
  });
  vm.runInContext(read("js/core/mat4.js") + "\nthis.M4 = M4;", w.ctx, { filename: absSrc("js/core/mat4.js") });
  assert.ok(manifest.LAZY_NET.includes(rtc), "fixture: transport-rtc.js is in LAZY_NET");
  assert.equal(await w.lb.ensureNet(), false, "a landed file without its global fails the strict group");
  assert.equal(await w.lb.ensureNet(), true);
  assert.equal(w.injected.get(rtc), 2, "the retry re-injects transport-rtc.js");
  assert.equal(vm.runInContext("typeof NetRtc", w.ctx), "object");
  assert.deepEqual(w.evalErrors, []);
});

test("ensureAudio: a panel.js that failed after engine.js went real is loaded by the next call", async () => {
  let hooks = 0;
  const defs = {
    "js/audio/engine.js": "var GameAudio = { _stub: false, init() {}, setEnabled() {}, setMusicVolume() {}, setSfxVolume() {} };",
    "js/audio/panel.js": "var AudioPanel = { create() {} };",
  };
  const w = world({
    roster: { LAZY_AUDIO: Object.keys(defs), LAZY_AUDIO_EDGES: [["js/audio/engine.js", "js/audio/panel.js"]] },
    failOnce: ["js/audio/panel.js"],
    body: (rel) => defs[rel],
    globals: {
      GameAudio: { _stub: true, init() {} },
      AudioPanel: { init() {} },   // the title's unmarked stub
    },
    deps: { onAudioReady() { hooks++; } },
  });
  assert.equal(await w.lb.ensureAudio(), false);
  assert.equal(hooks, 0);
  assert.equal(await w.lb.ensureAudio(), true, "GameAudio was already real, panel.js was not");
  assert.equal(hooks, 1);
  assert.equal(await w.lb.ensureAudio(), true);
  assert.equal(hooks, 1, "onAudioReady runs once");
  assert.equal(w.injected.get("js/audio/engine.js"), 1);
  assert.equal(w.injected.get("js/audio/panel.js"), 2);
});

test("loadAgentSurface: a failed load does not latch; a complete one is memoised", async () => {
  let binds = 0;
  const files = ["fixture-agent-a.js", "fixture-agent-b.js"];
  const w = world({
    roster: { LAZY_AGENT: files, LAZY_EDGES: [] },
    failOnce: ["fixture-agent-b.js"],
    body: () => "",
    globals: { NetPlay: {}, NetLobby: {} },
    deps: { bindAgent() { binds++; }, createNetwork: () => ({ wire() {} }) },
  });
  await w.lb.loadAgentSurface();
  assert.equal(binds, 1);
  await w.lb.loadAgentSurface();   // METRICS asks again on its next open
  assert.equal(w.injected.get("fixture-agent-a.js"), 1, "a landed file is not re-injected");
  assert.equal(w.injected.get("fixture-agent-b.js"), 2, "the failed one is retried");
  await w.lb.loadAgentSurface();
  assert.equal(w.injected.get("fixture-agent-b.js"), 2, "now complete: memoised");
});

// A STALE SHELL'S SRI REFUSAL (2026-11-02, live build 24284 during the 24286 roll):
// Pages ignores ?v=, so an older shell's key answered with the newer deploy's bytes,
// Chrome refused agentview-raster.js on integrity, the non-strict graph still evaluated
// agentview.js / apex.js, and bindAgent's ApexApi.create threw "AgentRaster is not
// defined". That rejection escaped loadAgentSurface, latched _agentLoad for the session,
// aborted game.js's boot tail after `await bootAgentSurface()` and painted the red
// overlay. The surface must fail soft, stay null, and be asked again later.
test("loadAgentSurface: a refused file that makes bindAgent throw fails soft and does not latch", async () => {
  let binds = 0, refuse = true;
  const files = ["fixture-agent-raster.js", "fixture-agent-api.js"];
  const w = world({
    roster: { LAZY_AGENT: files, LAZY_EDGES: [] },
    // An SRI refusal is an onerror on EVERY attempt of the first ask (the in-place
    // retries re-key the URL, and Pages answers each key with the same newer bytes).
    failTimes: { "fixture-agent-raster.js": 3 },
    body: () => "",
    globals: { NetPlay: {}, NetLobby: {} },
    deps: {
      bindAgent() { binds++; if (refuse) throw new ReferenceError("AgentRaster is not defined"); w.ctx.window.__apex = {}; },
      createNetwork: () => ({ wire() {} }),
    },
  });
  const rejections = [];
  const onRej = (e) => rejections.push(String((e && e.message) || e));
  process.on("unhandledRejection", onRej);
  try {
    await assert.doesNotReject(w.lb.loadAgentSurface(),
      "a bind that throws must not reject the loader (game.js awaits it at boot)");
    refuse = false;
    await w.lb.loadAgentSurface();   // METRICS / a later ask: not latched on the failure
    assert.equal(w.injected.get("fixture-agent-raster.js"), 2, "strict: one refused attempt (no in-place re-inject of a maybe-evaluated file), then a later ask fetches it again");
    assert.equal(w.injected.get("fixture-agent-api.js"), 1, "a landed file is not re-injected");
    assert.equal(binds, 2);
    await w.lb.loadAgentSurface();
    assert.equal(binds, 2, "now complete: memoised");
    await tick(); await tick();
    assert.deepEqual(rejections, []);
  } finally { process.off("unhandledRejection", onRej); }
});

// A hook that throws must not latch a rejected promise: the call resolves false, the memo
// is cleared, and the next call (hook fixed) runs it again and reports true.
test("ensureAudio: a throwing onAudioReady resolves false, clears the memo, and is retried", async () => {
  let calls = 0, boom = true;
  const w = world({
    roster: { LAZY_AUDIO: ["js/audio/engine.js"], LAZY_AUDIO_EDGES: [] },
    body: () => "var GameAudio = { _stub: false, init() {}, setEnabled() {}, setMusicVolume() {}, setSfxVolume() {} };",
    globals: { GameAudio: { _stub: true, init() {} } },
    deps: { onAudioReady() { calls++; if (boom) throw new Error("panel exploded"); } },
  });
  assert.equal(await w.lb.ensureAudio(), false, "the throw is a miss, not a rejection");
  assert.equal(calls, 1);
  assert.ok(w.logged.some((m) => /panel exploded/.test(m)), "logged through Log.error");
  boom = false;
  assert.equal(await w.lb.ensureAudio(), true, "the memo was cleared: the retry runs the hook");
  assert.equal(calls, 2);
  assert.equal(w.injected.get("js/audio/engine.js"), 1, "the landed file is not re-injected");
  assert.equal(await w.lb.ensureAudio(), true);
  assert.equal(calls, 2, "fired once it succeeded: memoised from here");
});

test("ensureRaceSession: a throwing onRaceSessionReady resolves false and the next call runs the hook again", async () => {
  let calls = 0, boom = true;
  const w = world({
    roster: { LAZY_RACE_SESSION: ["js/race/pit-lane.js"], LAZY_RACE_SESSION_EDGES: [] },
    body: () => "var PitLane = { go() {} };",
    globals: { PitLane: { _stub: true } },
    deps: { onRaceSessionReady() { calls++; if (boom) throw new Error("session exploded"); } },
  });
  assert.equal(await w.lb.ensureRaceSession(), false);
  assert.equal(calls, 1);
  assert.ok(w.logged.some((m) => /session exploded/.test(m)));
  boom = false;
  assert.equal(await w.lb.ensureRaceSession(), true);
  assert.equal(calls, 2, "a hook that threw was not counted as fired");
  assert.equal(await w.lb.ensureRaceSession(), true);
  assert.equal(calls, 2);
});

test("ensureDataHub: a throwing DataHub.init resolves false and a later tap retries", async () => {
  const w = world({
    roster: { LAZY_DATA: ["js/data/hub.js"], LAZY_DATA_EDGES: [] },
    body: () => "const DataHub = { init() { if (++initCalls === 1) throw new Error('hub exploded'); } };",
    globals: { initCalls: 0 },
  });
  assert.equal(await w.lb.ensureDataHub(), false);
  assert.ok(w.logged.some((m) => /hub exploded/.test(m)));
  assert.equal(await w.lb.ensureDataHub(), true);
  assert.equal(vm.runInContext("initCalls", w.ctx), 2);
  assert.equal(w.injected.get("js/data/hub.js"), 1, "the const is not re-injected on retry");
});

test("ensureNet: a throwing createNetwork / wire resolves false and a later call retries", async () => {
  let wires = 0, boom = true;
  const w = world({
    roster: { LAZY_NET: ["js/net/lobby.js"], LAZY_NET_EDGES: [] },
    body: () => "var NetPlay = {}; var NetLobby = {};",
    deps: { createNetwork: () => ({ wire() { wires++; if (boom) throw new Error("wire exploded"); } }) },
  });
  assert.equal(await w.lb.ensureNet(), false);
  assert.ok(w.logged.some((m) => /wire exploded/.test(m)));
  boom = false;
  assert.equal(await w.lb.ensureNet(), true);
  assert.equal(wires, 2);
  assert.equal(await w.lb.ensureNet(), true);
  assert.equal(wires, 2, "wired once it succeeded");
});

// ensureScenery tells the caller whether the closure is resident: ONE fetch per
// ask (a failed script is a completed request with fallback scenery, and
// session-entry-vm holds that request to prove a start survives it), no
// negative cache, so the next ask fetches again.
test("ensureScenery: a custom circuit's inline scenery closure fetches nothing", async () => {
  let fetches = 0;
  const w = world({
    globals: { Tracks: { LIST: [{ id: "custom-abc", custom: true, scenery() {} }], circuitPayloadResident: () => true } },
    body: () => "",
    deps: { loadBackendScripts: async () => { fetches++; return true; } },
  });
  await w.lb.ensureScenery(0);
  assert.equal(fetches, 0, "no scenery file request: the def carries its closure");
});

test("ensureScenery: a failed fetch resolves false after one attempt; the next call fetches again; a landed one is true", async () => {
  let fetches = 0, land = false;
  const w = world({
    globals: { Tracks: { LIST: [{ id: "monza" }], circuitPayloadResident: () => true } },
    body: () => "",
    deps: {
      loadBackendScripts: async (files) => {
        fetches++;
        assert.deepEqual([...files], ["js/circuits/scenery/monza.js"]);   // spread: the VM realm's array
        if (land) { w.ctx.TrackScenery = { monza() {} }; return true; }
        return false;   // the real loader RESOLVES false on an error
      },
    },
  });
  assert.equal(await w.lb.ensureScenery(0), false, "not resident: the caller can tell");
  assert.equal(fetches, 1, "one attempt per ask: a held retry would hang a start (session-entry-vm)");
  assert.equal(await w.lb.ensureScenery(0), false);
  assert.equal(fetches, 2, "no negative cache: every ask fetches again");
  land = true;
  assert.equal(await w.lb.ensureScenery(0), true);
  assert.equal(fetches, 3);
  assert.equal(await w.lb.ensureScenery(0), true);
  assert.equal(fetches, 3, "resident: nothing to fetch");
});

// Perf hunt 2 T8: the closure's fetch needs only def.id, so it goes out
// BESIDE the circuit payload rather than after it lands — one round trip on a
// first visit, not two — and the post-payload read joins it (one fetch per ask).
test("ensureScenery: the scenery closure is requested beside the circuit payload, not after it", async () => {
  const asked = [], held = new Map();
  let resident = false;
  const w = world({
    globals: { Tracks: { LIST: [{ id: "monza" }], circuitPayloadResident: () => resident, hydrate: () => { resident = true; return true; }, fullRaw: (id, defs) => (defs || []).filter((d) => d.id === id && d.path).pop() || null } },
    body: () => "",
    deps: {
      loadBackendScripts: (files) => new Promise((res) => { const f = [...files][0]; asked.push(f); held.set(f, res); }),
    },
  });
  w.ctx.TrackDefs = [{ id: "monza", path: { pts: [[0, 0, 0]] } }];
  const p = w.lb.ensureScenery(0);
  await tick();
  assert.deepEqual(asked.slice().sort(), ["js/circuits/monza.js", "js/circuits/scenery/monza.js"],
    "both requests are in flight before either answers");
  // the payload lands first, the closure after: the post-payload read must
  // wait on the request already out, not ask again
  held.get("js/circuits/monza.js")(true);
  await tick(); await tick();
  assert.equal(asked.length, 2, "no second scenery request while the first is in flight");
  w.ctx.TrackScenery = { monza() {} };
  held.get("js/circuits/scenery/monza.js")(true);
  assert.equal(await p, true);
  assert.equal(asked.length, 2, "one fetch each");
});

// The closure's model ids are known as soon as it is resident. Waiting for the
// track-build toolkit to finish evaluating first left the model fetch idle
// through that download and eval.
test("ensureScenery asks for baked models while the track-build toolkit is still loading", async () => {
  let releaseBuild;
  const buildHeld = new Promise((res) => { releaseBuild = res; });
  const calls = [];
  const w = world({
    roster: { LAZY_TRACK_BUILD: ["js/track/scenery/build-props.js"], LAZY_TRACK_BUILD_EDGES: [] },
    globals: {
      TrackBuildProps: undefined, TrackModels: undefined, TrackHiddenFaces: undefined, TrackGraph: undefined, TrackTerrainQuery: undefined, TrackBuildRun: undefined, TrackStartLine: undefined,
      Tracks: { LIST: [{ id: "monza" }], circuitPayloadResident: () => true, hydrate: () => true },
      TrackScenery: { monza() {} },
      Assets: { modelsReady: () => { calls.push("models"); return Promise.resolve(1); } },
    },
    deps: {
      loadBackendScripts: (files, _edges, opts) => {
        const name = [...files][0];
        calls.push("load:" + name);
        if (name.indexOf("build-props") >= 0) return buildHeld.then(() => {
          for (const f of files) opts.loaded.add(f);   // the real loader records each file a strict load evaluated
          w.ctx.TrackBuildProps = { build() {} };
          w.ctx.TrackModels = {};
          w.ctx.TrackHiddenFaces = {};
          w.ctx.TrackGraph = {};
          w.ctx.FlybySeq = { solve() {} };
          w.ctx.TrackTerrainQuery = {};
          w.ctx.TrackBuildRun = {};
          w.ctx.TrackStartLine = {};
          return true;
        });
        return Promise.resolve(true);
      },
    },
  });
  const p = w.lb.ensureScenery(0);
  await tick();
  // findIndex/some (not includes/indexOf): assertPinsAll counts ok/equal+includes|indexOf.
  assert.ok(calls.some((c) => c === "models"), "models start before the toolkit resolves: " + calls.join(","));
  assert.ok(
    calls.findIndex((c) => c === "models") >
      calls.findIndex((c) => c === "load:js/track/scenery/build-props.js"),
  );
  releaseBuild();
  assert.equal(await p, true);
});

test("cold and warm scenery request the same authored and EXTREME tree models", async () => {
  const treeIds = ["pine_lod0", "tree_lod0", "palm_lod0", "pine_lod1"];
  const authoredId = "k_pylon";
  for (const [tier, expected] of [["extreme", [authoredId, ...treeIds]], ["high", [authoredId, "pine_lod0"]]]) {
    let releaseBuild;
    const buildHeld = new Promise((resolve) => { releaseBuild = resolve; });
    const calls = [];
    const detailFile = "js/track/scenery/detail.js";
    const w = world({
      roster: { LAZY_TRACK_BUILD: [detailFile] },
      globals: {
        TrackBuildProps: undefined,
        TrackGeom: {},
        GfxQuality: { detail: () => tier === "extreme" ? 2 : 0, feature: (name) => name === "treesHi" && tier === "extreme" },
        Tracks: { LIST: [{ id: "spa", furniture: { bakedPines: true } }], circuitPayloadResident: () => true },
        TrackScenery: { spa(api) { api.bakedModel("k_pylon"); } },
        Assets: { modelsReady(timeout, source) {
          calls.push({ timeout, ids: [...new Set([...source.matchAll(/"([^"]+)"/g)].map((m) => m[1]))] });
          return Promise.resolve();
        } },
      },
      deps: {
        loadBackendScripts: (files, _edges, opts) => buildHeld.then(() => {
          loadJs(w.ctx, detailFile);
          w.ctx.TrackBuildProps = {};
          for (const f of files) opts.loaded.add(f);
          return true;
        }),
      },
    });
    const defFile = "js/track/core/def.js";
    vm.runInContext(read(defFile), w.ctx, { filename: absSrc(defFile) });
    const cold = w.lb.ensureScenery(0);
    await tick();
    assert.deepEqual(calls, [{ timeout: 0, ids: expected }], tier + ": one complete request before TrackDetail loads");
    releaseBuild();
    assert.equal(await cold, true);
    assert.equal(await w.lb.ensureScenery(0), true);
    assert.deepEqual(calls, [{ timeout: 0, ids: expected }, { timeout: 0, ids: expected }], tier + ": same request after TrackDetail loads");
  }
});

// ---- R3-ASYNC-2 / R3-PHONE-8 (hunt3 train) --------------------------------

const ROOT_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const readPath = (rel) => fs.readFileSync(path.join(ROOT_PATH, rel), "utf8");
function boot({ agent = false, lazyV = null, audio = ["js/audio/engine.js"], status = () => 200 } = {}) {
  const idles = [], workers = [], links = [], fetches = [];
  const ctx = vm.createContext({
    ApexRoster: {
      DEFERRED: {}, DEFERRED_EDGES: [], LAZY_AGENT: [], LAZY_EDGES: [],
      LAZY_RACE: ["js/lighting/presets.js"], LAZY_AUDIO: audio, LAZY_AUDIO_EDGES: [],
      LAZY_RACE_SESSION: [], LAZY_RACE_SESSION_EDGES: [],
      LAZY_TRACK_BUILD: [], LAZY_TRACK_BUILD_EDGES: [],
      SCENERY_DIR: "js/circuits/scenery", LAZY_SCENERY: [],
      LAZY_DATA: [], LAZY_DATA_EDGES: [], LAZY_NET: [], LAZY_NET_EDGES: [],
      TRACK_VM: ["js/track/core/geom.js"], TRACK_WORKER_EXTRA: [],
    },
    window: { __APEX_BUILD: 4100, LightPresets: {}, __TEST_MODE: agent },
    TrackBuildProps: { build() {} }, TrackModels: {}, TrackHiddenFaces: {}, TrackGraph: {},
    FlybySeq: { solve() {} }, TrackTerrainQuery: {}, TrackBuildRun: {}, TrackStartLine: {},
    PitLane: { _stub: true },
    Tracks: { LIST: [{ id: "monza", custom: true, scenery: () => {} }], circuitPayloadResident: () => true },
    Assets: { modelsReady: () => Promise.resolve(0) },
    Log: { warn() {}, info() {}, debug() {} },
    els: { datahub: {} }, URL, Promise, Map, Set,
    queueMicrotask: (fn) => queueMicrotask(fn),
    requestIdleCallback(fn, opts) { idles.push({ fn, opts }); return idles.length; },
    setTimeout, clearTimeout,
    fetch(url, init) { fetches.push({ url, init }); return Promise.resolve({ ok: status(url) < 300, status: status(url), arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)) }); },
    localStorage: { getItem: () => null, setItem() {} },
    location: { href: "https://apex.example/index.html", hostname: "apex.example", search: "" },
    navigator: { hardwareConcurrency: 8, userAgent: "phone" },
    Worker: class { constructor(u) { workers.push(u); } postMessage() {} terminate() {} },
    document: {
      readyState: "complete", querySelectorAll: () => [], querySelector: () => null,
      getElementById: (id) => (id === "apex-lazy-v" && lazyV ? { textContent: JSON.stringify(lazyV) } : null),
      createElement: () => ({ dataset: {}, remove() {} }),
      head: { appendChild(el) { links.push(el); } },
    },
  });
  vm.runInContext(readPath("js/core/script-loader.js") + "\n" + readPath("js/track/build-client.js") + "\n" + readPath("js/core/lazy-bundles.js") + `
    globalThis.__lb = LazyBundles.create({
      els, loadBackendScripts: ScriptLoader.create().load,
      getContext: () => ({ trackIdx: 0 }), applyLightTuneIfReady() {},
      bindAgent() {}, createNetwork() { return { wire() {} }; }, onAudioReady() {},
    });
  `, ctx);
  return { ctx, idles, workers, links, fetches };
}
async function drain(idles) {
  await new Promise((r) => setTimeout(r, 0));   // the scenery microtask
  for (let i = 0; i < idles.length; i++) await idles[i].fn();   // every idle callback, including ones queued meanwhile
  await new Promise((r) => setTimeout(r, 0));
}

test("a player's title idle spawns no track-build Worker (R3-ASYNC-2)", async () => {
  const { ctx, idles, workers } = boot({ agent: false });
  ctx.__lb.raceAssets();
  await drain(idles);
  assert.deepEqual(workers, [], "no Worker constructed by raceAssets()");
});

test("the agent surface still warms the worker at title idle", async () => {
  const { ctx, idles, workers } = boot({ agent: true });
  ctx.__lb.raceAssets();
  await drain(idles);
  assert.equal(workers.length, 1, "warmed for __apex track switches");
});

test("the idle audio prefetch asks for the content-hash key the loader will inject (R3-PHONE-8)", async () => {
  const hashed = boot({ lazyV: { "js/audio/engine.js": "abcdef012345" } });
  hashed.ctx.__lb.raceAssets();
  await drain(hashed.idles);
  assert.deepEqual(hashed.fetches.map((f) => f.url), ["js/audio/engine.js?v=abcdef012345"]);
  assert.equal(vm.runInContext('ScriptLoader.url("js/audio/engine.js")', hashed.ctx), "js/audio/engine.js?v=abcdef012345");
  assert.equal(vm.runInContext('ScriptLoader.url("js/audio/panel.js")', hashed.ctx), "js/audio/panel.js?v=4100", "a file the map does not name keeps the build");
  const dev = boot();
  dev.ctx.__lb.raceAssets();
  await drain(dev.idles);
  assert.deepEqual(dev.fetches.map((f) => f.url), ["js/audio/engine.js?v=4100"], "no map (dev shell): the build, as before");
});

// iOS Safari ships <link rel=prefetch> disabled (caniuse link-rel-prefetch), so the idle
// warm is a low-priority CORS fetch: the request a <script crossorigin=anonymous> makes.
test("the idle audio prefetch is one low-priority fetch per LAZY_AUDIO file, no rel=prefetch link (#4219)", async () => {
  const files = ["js/audio/engine.js", "js/audio/panel.js", "js/audio/announcer.js"];
  const w = boot({ audio: files });
  w.ctx.__lb.raceAssets();
  await drain(w.idles);
  w.ctx.__lb.raceAssets();   // a second title idle: no second download
  await drain(w.idles);
  assert.deepEqual(w.fetches.map((f) => f.url), files.map((f) => f + "?v=4100"));
  for (const f of w.fetches) {
    assert.deepEqual({ ...f.init }, { priority: "low", credentials: "same-origin", mode: "cors" }, f.url);
  }
  assert.deepEqual(w.links.filter((l) => l.rel === "prefetch"), [], "iOS ignores rel=prefetch");
});

// #9138 M2: the in-flight mark latched a 503 for the page's life, so no later idle re-warmed the cache.
test("a failed idle audio prefetch (503) is re-issued by the next idle; a landed one is not (#9138 M2)", async () => {
  let code = 503;
  const w = boot({ status: () => code });
  w.ctx.__lb.raceAssets();
  await drain(w.idles);
  assert.equal(w.fetches.length, 1, "the first idle asks once");
  code = 200;
  w.ctx.__lb.raceAssets();
  await drain(w.idles);
  assert.equal(w.fetches.length, 2, "the 503 was not marked prefetched: the next idle asks again");
  w.ctx.__lb.raceAssets();
  await drain(w.idles);
  assert.equal(w.fetches.length, 2, "the 200 is marked: no third download");
});

test("a malformed or hostile map falls back to the build key", () => {
  for (const bad of ['{"js/core/log.js":"../../evil"}', "not json", '{"js/core/log.js":123}']) {
    const ctx = vm.createContext({ window: { __APEX_BUILD: 9 },
      document: { getElementById: () => ({ textContent: bad }) } });
    vm.runInContext(readPath("js/core/script-loader.js"), ctx, { filename: absSrc("js/core/script-loader.js") });
    assert.equal(vm.runInContext('ScriptLoader.url("js/core/log.js")', ctx), "js/core/log.js?v=9", bad);
  }
});

test("awaitPackSettled: yields until the pack uploads, then resolves true", async () => {
  const w = world({ body: () => "" });
  let pack = { supported: true, uploaded: false, error: null, tier: null };
  let yields = 0;
  const done = w.lb.awaitPackSettled({
    getState: () => pack,
    yieldFn: async () => { yields++; if (yields >= 2) pack = { supported: true, uploaded: true, error: null, tier: "high" }; },
    timeoutMs: 5000,
  });
  assert.equal(await done, true);
  assert.ok(yields >= 2, "waited across yields while uploading");
});

test("awaitPackSettled: respects stale and timeout without hanging", async () => {
  const w = world({ body: () => "" });
  const pack = { supported: true, uploaded: false, error: null, tier: null };
  let stale = false;
  const p = w.lb.awaitPackSettled({
    getState: () => pack,
    stale: () => stale,
    yieldFn: async () => { stale = true; },
    timeoutMs: 5000,
  });
  assert.equal(await p, false, "stale abort leaves unsettled");
  const timed = await w.lb.awaitPackSettled({
    getState: () => pack,
    yieldFn: async () => {},
    timeoutMs: 0,
  });
  assert.equal(timed, false, "zero timeout exits unsettled");
});

test("startRace awaits the LAZY_RACE light presets before its first applyRaceSettings", () => {
  // A race started inside the idle prefetch window lit itself from TUNE_DEFS defaults,
  // then re-lit seconds in when presets.js landed (photo-studio-conditions, #3441:
  // Bahrain's day sun read sunY 0.681, then 0.819 after RESET).
  const game = read("js/game.js");
  const start = game.indexOf("async function startRaceBody(");
  assert.ok(start > 0, "startRaceBody found");
  const wait = game.indexOf("if (!window.LightPresets) { await ensureLightPresets();", start);
  const firstApply = game.indexOf("applyRaceSettings();", start);
  assert.ok(wait > start, "startRace awaits ensureLightPresets()");
  assert.ok(wait < firstApply, "the await lands before startRace's first applyRaceSettings()");
  // Behaviour: the real LazyBundles.create surface exposes ensureLightPresets (not a source pin).
  const w = world({ body: () => "" });
  assert.equal(typeof w.lb.ensureLightPresets, "function", "lazy-bundles exports ensureLightPresets");
});

// Hunt #5779 (1): a throwing applyLightTuneIfReady after the presets landed
// rejected ensureLightPresets; ensureCircuit fires it and forgets → overlay.
// Now the chain ends in .catch(() => false): it can resolve false, never reject.
test("ensureLightPresets: a throwing tune hook never rejects (no unhandled rejection overlay)", async () => {
  const rejections = [];
  const onRej = (e) => rejections.push(String((e && e.message) || e));
  process.on("unhandledRejection", onRej);
  try {
    let fail = true;
    const w = world({
      globals: { Tracks: { LIST: [{ id: "monza" }], circuitPayloadResident: () => true } },
      body: () => "",
      deps: {
        applyLightTuneIfReady() { throw new Error("tune boom"); },
        // First ask fails (lightFailed), the second lands the presets.
        loadBackendScripts: async () => { if (fail) { fail = false; return false; } w.ctx.LightPresets = {}; return true; },
      },
    });
    assert.equal(await w.lb.ensureLightPresets(), false, "the failed fetch");
    w.lb.ensureLightPresets();   // the re-ask, fire-and-forget (#7889: a resident circuit pick no longer re-asks)
    await tick(); await tick();
    await new Promise((r) => setTimeout(r, 50));
    assert.ok(w.ctx.LightPresets, "the retry landed");
    assert.equal(await w.lb.ensureLightPresets(), true);
    assert.deepEqual(rejections, []);
  } finally { process.off("unhandledRejection", onRej); }
});

// Hunt #5779 (2): a REJECTED circuit load stayed memoised, so the circuit was
// stuck until reload. The rejection still reaches the caller.
test("ensureCircuit: a rejected payload load rejects, is not memoised, and the next ask retries", async () => {
  let calls = 0, resident = false;
  const w = world({
    globals: {
      Tracks: { LIST: [{ id: "monza" }], circuitPayloadResident: () => resident, hydrate: () => { resident = true; return true; }, fullRaw: (id, defs) => (defs || []).filter((d) => d.id === id && d.path).pop() || null },
      TrackDefs: [],
    },
    body: () => "",
    deps: {
      applyLightTuneIfReady() {},
      loadBackendScripts: async () => {
        calls++;
        if (calls === 1) throw new Error("network down");
        w.ctx.TrackDefs.push({ id: "monza", path: { pts: [[0, 0]] } });
        return true;
      },
    },
  });
  await assert.rejects(w.lb.ensureCircuit(0), /network down/);
  await w.lb.ensureCircuit(0);
  assert.equal(calls, 2, "the second ask fetched again");
  assert.equal(resident, true);
});

// #7233 (#7230 row 1): blocking payload loads keep the cache-busted transient retry; only the idle lighting prefetch opts out.
test("ensureCircuit resolves on the retry after one transient script error", async () => {
  let resident = false;
  const w = world({
    failTimes: { "js/circuits/monza.js": 1 },
    globals: {
      Tracks: { LIST: [{ id: "monza" }], circuitPayloadResident: () => resident, hydrate: () => { resident = true; return true; }, fullRaw: (id, defs) => (defs || []).filter((d) => d.id === id && d.path).pop() || null },
      TrackDefs: [],
    },
    body: () => "TrackDefs.push({ id: 'monza', path: { pts: [[0, 0]] } });",
  });
  await w.lb.ensureCircuit(0);
  assert.equal(resident, true);
  assert.equal(w.injected.get("js/circuits/monza.js"), 2, "one failure, one retry");
});

test("the idle lighting prefetch still makes a single attempt (pinned)", async () => {
  const w = world({
    roster: { LAZY_RACE: ["fixture-light.js"] },
    failTimes: { "fixture-light.js": 1 },
    globals: { Tracks: { LIST: [] } },
    body: () => "",
  });
  await w.lb.ensureLightPresets?.();
  assert.equal(w.injected.get("fixture-light.js"), 1, "no cache-busted retry for the idle prefetch");
});

// #10483: the page prefetches models with GfxQuality.feature("treesHi") (lazy-bundles.js sceneryModels) while the
// worker build gets TrackDetail.config().detailFeatures.treesHi (build-client.js postBuild). Two sources: pin that
// they agree for every preset, desktop and phone, with and without the apex26.gfxx.treesHi override.
test("treesHi: the page prefetch and the worker build config agree at every quality tier", () => {
  for (const mobile of [false, true]) for (const preset of ["low", "medium", "high", "ultra", "extreme", "apex"]) for (const o of [null, "0", "1"]) {
    const seed = { "apex26.gfxPreset": JSON.stringify(preset) };
    if (o) seed["apex26.gfxx.treesHi"] = o;
    const ctx = vm.createContext({ localStorage: makeStorage(seed), GLX: { isMobile: mobile } });
    ctx.window = ctx;
    seedLog(ctx); seedStore(ctx);
    vm.runInContext(read("js/perf/quality-preset.js") + "\n;this.GfxQuality = GfxQuality;", ctx, { filename: absSrc("js/perf/quality-preset.js") });
    vm.runInContext(read("js/track/scenery/detail.js") + "\n;this.TrackDetail = TrackDetail;", ctx, { filename: absSrc("js/track/scenery/detail.js") });
    const page = ctx.GfxQuality.feature("treesHi"), worker = !!ctx.TrackDetail.config().detailFeatures.treesHi;
    const at = `${mobile ? "phone" : "desktop"} ${preset} override=${o}`;
    assert.equal(typeof page, "boolean", at);
    assert.equal(worker, page, at);
    if (o === "0") assert.equal(page, false, at);
    if (o === "1") assert.equal(page, true, at);
    if (!o && preset === "extreme") assert.equal(page, !mobile, at + ": EXTREME turns it on, a phone never");
  }
});
