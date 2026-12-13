/* lazy-bundles-datahub-slow-7889.test.mjs — LazyBundles sticky flags (#7889 C, #7761 rows 1 and 6).
 *
 * 1. A DATA load that tripped the slow mark and then succeeded leaves no STILL LOADING for later taps.
 * 2. While the lighting presets keep failing, picking a RESIDENT circuit starts no presets fetch;
 *    loading a circuit payload still re-asks.
 * 3. A hung circuit payload, scenery closure or track-build toolkit shows SLOW CONNECTION once at the
 *    loader's slow mark (#10319 M2): these run over the REAL ScriptLoader with mocked timers.
 *
 * lazy-bundles.js runs alone in a VM with a fake loadBackendScripts dep.
 */
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { absSrc } from "../helpers/abs-src.mjs";

const bundlesSrc = readFileSync(new URL("../../js/core/lazy-bundles.js", import.meta.url), "utf8");
const turns = async (n = 20) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };
const RACE = ["js/lighting/presets.js"];
const DATA = ["js/data/tab-utils.js"];

function world({ load, resident = () => true }) {
  const ctx = vm.createContext({
    console, Promise, setTimeout, clearTimeout, queueMicrotask, URLSearchParams,
    ApexRoster: {
      DEFERRED: {}, DEFERRED_EDGES: [], LAZY_AGENT: [], LAZY_EDGES: [], LAZY_RACE: RACE,
      LAZY_DATA: DATA, LAZY_DATA_EDGES: [], LAZY_REAL_RACE: [], SCENERY_DIR: "js/circuits/scenery",
    },
    performance: { now: () => 0, mark() {} },
    localStorage: { getItem() { return null; } },
    navigator: { userAgent: "apex-game-vm" },
    location: { search: "", hostname: "example.com" },
    Log: { warn() {}, info() {}, error() {}, debug() {} },
    Tracks: { LIST: [{ id: "monza" }], circuitPayloadResident: resident, hydrate: () => true, fullRaw: (id, defs) => (defs || []).filter((d) => d.id === id && d.path).pop() || null },
    DataHub: { init() {} }, ScriptLoader: { retryMs: [] },
    document: { createElement() { return { dataset: {}, remove() {} }; }, head: { appendChild() {} } },
  });
  ctx.window = ctx;
  ctx.addEventListener = () => {};
  vm.runInContext(bundlesSrc + "\nthis.LazyBundles = LazyBundles;", ctx, { filename: absSrc("js/core/lazy-bundles.js") });
  return ctx.LazyBundles.create({ els: { datahub: {} }, loadBackendScripts: load, applyLightTuneIfReady() {}, onAudioReady() {}, getContext: () => null });
}

test("lazy-bundles: DATA after a slow but successful load opens without STILL LOADING", async () => {
  const lb = world({ load: async (files, _edges, opts) => { if (opts && opts.onSlow) opts.onSlow(); return true; } });
  let first = 0, later = 0;
  assert.equal(await lb.ensureDataHub({ onSlow: () => { first++; } }), true);
  assert.equal(first, 1, "the first, slow load did say STILL LOADING");
  assert.equal(await lb.ensureDataHub({ onSlow: () => { later++; } }), true);
  await turns();
  assert.equal(later, 0, "a tap after the hub loaded hears no STILL LOADING");
});

// #11566 C1: after a successful load the memo holds, so later taps took the early branch and pushed their onSlow
// into an array nothing drained. A slow mark that fires after the load (the captured markSlow) would call every
// callback still held: none may be.
test("lazy-bundles: DATA taps after the hub loaded neither call nor retain their onSlow", async () => {
  let markSlow = null;
  const lb = world({ load: async (files, _edges, opts) => { if (opts && opts.onSlow) markSlow = opts.onSlow; return true; } });
  assert.equal(await lb.ensureDataHub({ onSlow: () => {} }), true);
  assert.equal(typeof markSlow, "function", "the DATA load was handed its slow-mark callback");
  let later = 0;
  assert.equal(await lb.ensureDataHub({ onSlow: () => { later++; } }), true);
  assert.equal(await lb.ensureDataHub({ onSlow: () => { later++; } }), true);
  await turns();
  assert.equal(later, 0, "the two taps after the load heard no STILL LOADING");
  markSlow();
  await turns();
  assert.equal(later, 0, "a late slow mark reaches no tap: nothing retained their callbacks");
  assert.equal(await lb.ensureDataHub({ onSlow: () => { later++; } }), true);
  assert.equal(later, 0, "and the late mark did not latch STILL LOADING for the next tap");
});

// #11301: a REJECTED loader (not a false) must not latch the memo, or DATA never retries until reload.
test("lazy-bundles: a rejected DATA loader does not latch — the next ensureDataHub() retries", async () => {
  let dataLoads = 0, reject = true;
  const lb = world({ load: async (files) => {
    if (files[0] === DATA[0]) { dataLoads++; if (reject) throw new Error("injected loader rejection"); }
    return true;
  } });
  assert.equal(await lb.ensureDataHub(), false, "the rejection resolves false, never escapes unhandled");
  reject = false;
  assert.equal(await lb.ensureDataHub(), true, "the second tap loads");
  assert.equal(dataLoads, 2, "the second call re-ran the loader");
});

test("lazy-bundles: failed light presets are not re-fetched on a resident circuit pick", async () => {
  let resident = true;
  const raceLoads = [];
  const lb = world({
    resident: () => resident,
    load: async (files) => { if (files === RACE || files[0] === RACE[0]) raceLoads.push(files); return files[0] !== RACE[0]; },
  });
  assert.equal(await lb.ensureLightPresets(), false, "the presets fetch fails, so the flag is set");
  assert.equal(raceLoads.length, 1);
  await lb.ensureCircuit(0); await lb.ensureCircuit(0); await turns();
  assert.equal(raceLoads.length, 1, "two resident picks start no presets fetch");
  resident = false;
  await assert.rejects(lb.ensureCircuit(0), /not resident/, "the stub payload itself fails; only the re-ask matters");
  await turns();
  assert.equal(raceLoads.length, 2, "a circuit payload load still re-asks once");
});

// #10319 M2: the race-session and Data Hub loads passed onSlow; these three did not, so a hung file
// showed no note until the 25 s deadline. One script never fires load or error.
const loaderSrc = readFileSync(new URL("../../js/core/script-loader.js", import.meta.url), "utf8");
const SLOW_MS = Number(/SLOW_MS = (\d+)/.exec(loaderSrc)[1]);
const TOOLKIT = "js/track/build-client.js";   // any real path: the stub roster names it as the whole toolkit

function hungWorld({ resident, trackBuild = [] }) {
  const appended = [];
  let notices = 0;
  const timers = {
    setTimeout: (...a) => globalThis.setTimeout(...a),   // read at call time: mock.timers swaps the global
    clearTimeout: (...a) => globalThis.clearTimeout(...a),
  };
  const ctx = vm.createContext({
    console, Promise, queueMicrotask, URLSearchParams, ...timers,
    ApexRoster: {
      DEFERRED: {}, DEFERRED_EDGES: [], LAZY_AGENT: [], LAZY_EDGES: [], LAZY_RACE: [], LAZY_DATA: [], LAZY_DATA_EDGES: [],
      LAZY_REAL_RACE: [], LAZY_TRACK_BUILD: trackBuild, SCENERY_DIR: "js/circuits/scenery",
    },
    performance: { now: () => 0, mark() {} },
    localStorage: { getItem() { return null; } },
    navigator: { userAgent: "apex-game-vm" },
    location: { search: "", hostname: "example.com" },
    Log: { warn() {}, info() {}, error() {}, debug() {} },
    Tracks: { LIST: [{ id: "monza" }], circuitPayloadResident: resident, hydrate: () => true, fullRaw: (id, defs) => (defs || []).filter((d) => d.id === id && d.path).pop() || null },
    LoadingScreen: { slowNotice() { notices++; } },
    UpdateCheck: { prepareLazyLoad: async () => true, blocksLazyLoad: () => false },
    document: {
      getElementById: () => null,
      createElement: () => ({ dataset: {}, remove() {} }),
      head: { appendChild(el) { appended.push(el.src); } },   // HUNG: neither onload nor onerror ever fires
    },
  });
  ctx.window = ctx;
  ctx.__APEX_BUILD = "t";
  ctx.addEventListener = () => {};
  vm.runInContext(loaderSrc + "\nthis.ScriptLoader = ScriptLoader;", ctx, { filename: absSrc("js/core/script-loader.js") });
  vm.runInContext(bundlesSrc + "\nthis.LazyBundles = LazyBundles;", ctx, { filename: absSrc("js/core/lazy-bundles.js") });
  const { load } = ctx.ScriptLoader.create();
  const lb = ctx.LazyBundles.create({ els: {}, loadBackendScripts: load, applyLightTuneIfReady() {}, onAudioReady() {}, getContext: () => null });
  return { lb, appended, notices: () => notices };
}

async function hungLoadSaysSlowOnce(t, w, start, want) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const load = start(w.lb);
  await turns();
  assert.ok(w.appended.some((src) => src.startsWith(want)), `${want} was injected (got ${w.appended.join(", ")})`);
  t.mock.timers.tick(SLOW_MS - 1);
  await turns();
  assert.equal(w.notices(), 0, "no SLOW CONNECTION before the slow mark");
  t.mock.timers.tick(1);
  await turns();
  assert.equal(w.notices(), 1, "SLOW CONNECTION fires once at the slow mark");
  t.mock.timers.tick(SLOW_MS);
  await turns();
  assert.equal(w.notices(), 1, "and only once");
  const state = await Promise.race([load.then(() => "settled", (e) => "rejected: " + e.message), Promise.resolve("pending")]);
  assert.equal(state, "pending", "the hung load is still waiting: the note came before the deadline, not with a failure");
}

test("a hung circuit payload shows SLOW CONNECTION once after slowMs", async (t) => {
  await hungLoadSaysSlowOnce(t, hungWorld({ resident: () => false }), (lb) => lb.ensureCircuit(0), "js/circuits/monza.js");
});

test("a hung scenery closure shows SLOW CONNECTION once after slowMs", async (t) => {
  await hungLoadSaysSlowOnce(t, hungWorld({ resident: () => true }), (lb) => lb.ensureScenery(0), "js/circuits/scenery/monza.js");
});

test("a hung track-build toolkit shows SLOW CONNECTION once after slowMs", async (t) => {
  await hungLoadSaysSlowOnce(t, hungWorld({ resident: () => true, trackBuild: [TOOLKIT] }), (lb) => lb.ensureTrackBuild(), TOOLKIT);
});
