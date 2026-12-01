/* lazy-bundles-datahub-slow-7889.test.mjs — LazyBundles sticky flags (#7889 C, #7761 rows 1 and 6).
 *
 * 1. A DATA load that tripped the slow mark and then succeeded leaves no STILL LOADING for later taps.
 * 2. While the lighting presets keep failing, picking a RESIDENT circuit starts no presets fetch;
 *    loading a circuit payload still re-asks.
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
    Tracks: { LIST: [{ id: "monza" }], circuitPayloadResident: resident, hydrate: () => true },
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
