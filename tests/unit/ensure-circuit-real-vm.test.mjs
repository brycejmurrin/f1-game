/* ensure-circuit-real-vm.test.mjs — LazyBundles.ensureCircuit end to end on REAL modules (#13157 m1, m2).
 *
 * Every other unit ensureCircuit test fakes `Tracks` (hydrate: () => true, a re-implemented fullRaw), so a pick
 * that hydrated from the meta stub stayed green. Here the registry is the real one: the TRACK_VM engine prelude,
 * the GENERATED js/track/circuit-meta.js (meta-only TrackDefs, as the title boots) and js/track/tracks.js; the
 * loader is the real js/core/script-loader.js, whose <script> insert a fake document.head.appendChild answers by
 * evaluating the real js/circuits/<id>.js in the same context. One circuit, no build, no race loop.
 *
 * m1: ensureCircuit(monza) hydrates the LIST entry in place from the authored payload.
 * m2: a loader that answers `false` (a real 404 / offline) rejects with "not resident", warns from the `!ok`
 *     branch and hydrates nothing.
 */
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const manifest = require("../../tools/manifest.cjs");
const { trackSandbox, consoleStub, makeRunFile } = require("../../tools/lib/vm-sandbox.cjs");
const ROOT = new URL("../..", import.meta.url).pathname;
const CIRCUIT_META = "js/track/circuit-meta.js";

/** The real registry on meta-only TrackDefs, plus the real ScriptLoader + LazyBundles. */
function world({ loader } = {}) {
  const sandbox = trackSandbox({ createMesh: () => ({}), createChunkedMesh: () => ({}) }, consoleStub());
  const ctx = vm.createContext(sandbox);
  const runFile = makeRunFile(ctx, ROOT);
  const inserted = [], warns = [];
  Object.assign(ctx, {
    Promise, setTimeout, clearTimeout, queueMicrotask, URLSearchParams, Date, Error, Map, Set,
    performance: { now: () => 0, mark() {} },
    localStorage: { getItem() { return null; } },
    navigator: { userAgent: "apex-game-vm" },
    location: { search: "", hostname: "example.com" },
    DataHub: { init() {} },
    ApexRoster: { ...manifest, DEFERRED: {}, DEFERRED_EDGES: [] },
    document: {
      createElement: () => ({ dataset: {}, remove() {} }),
      getElementById: () => null,
      querySelector: () => null,
      head: {
        // The browser fetches and evaluates the <script>; here the repo file IS the response.
        appendChild(el) {
          if (!el.src) return;
          const rel = el.src.split("?")[0];
          inserted.push(rel);
          setTimeout(() => {
            try { runFile(rel); } catch (_) { el.onerror(); return; }
            el.onload();
          }, 0);
        },
      },
    },
  });
  ctx.addEventListener = () => {};
  // TRACK_VM in manifest order with "@circuits" swapped for the title's meta roster: no authored circuit is resident.
  for (const f of manifest.TRACK_VM) runFile(f === "@circuits" ? CIRCUIT_META : f);
  // The real js/core/log.js (TRACK_VM's first file) is the Log; record its warn lines without printing them.
  ctx.Log.warn = (_c, m) => { warns.push(String(m)); };
  runFile("js/core/script-loader.js");
  runFile("js/core/lazy-bundles.js");
  const real = ctx.ScriptLoader.create().load;
  const lb = ctx.LazyBundles.create({
    els: { datahub: {} },
    loadBackendScripts: loader || real,
    applyLightTuneIfReady() {}, onAudioReady() {}, getContext: () => null,
  });
  return { ctx, lb, inserted, warns };
}

const idxOf = (ctx, id) => ctx.Tracks.LIST.findIndex((t) => t && t.id === id);

test("m1: the real ensureCircuit hydrates monza's LIST entry from js/circuits/monza.js", async () => {
  const { ctx, lb, inserted } = world();
  const idx = idxOf(ctx, "monza");
  assert.ok(idx >= 0, "monza is on the meta roster");
  const entry = ctx.Tracks.LIST[idx];
  const stubPts = (entry.path && entry.path.pts && entry.path.pts.length) || 0;
  assert.equal(stubPts, 0, "the title boots monza as a meta stub (no path)");
  assert.equal(ctx.Tracks.circuitPayloadResident(entry), false, "a meta stub is not resident");
  assert.equal(ctx.Tracks.fullRaw("monza", ctx.TrackDefs), null, "no authored payload before the pick");

  await lb.ensureCircuit(idx);

  assert.deepEqual(inserted, ["js/circuits/monza.js"], "the real loader inserted exactly the circuit file");
  const after = ctx.Tracks.LIST[idx];
  assert.equal(after, entry, "hydrated IN PLACE: SEASON / saved indexes keep the same object");
  assert.ok(after.path.pts.length > stubPts, `monza path pts ${after.path.pts.length} > meta stub ${stubPts}`);
  assert.equal(ctx.Tracks.circuitPayloadResident(after), true, "Tracks.circuitPayloadResident after the pick");
  assert.equal(after._metaOnly, undefined, "the meta flag is gone");
  assert.equal(after.path, ctx.Tracks.fullRaw("monza", ctx.TrackDefs).path, "LIST holds the authored payload's path");

  await lb.ensureCircuit(idx);   // a resident pick fetches nothing
  assert.equal(inserted.length, 1, "a second pick of a resident circuit inserts no script");
});

test("m2: a loader that answers false rejects 'not resident' and hydrates nothing", async () => {
  const calls = [];
  const { ctx, lb, warns } = world({ loader: (files) => { calls.push([...files]); return Promise.resolve(false); } });
  const idx = idxOf(ctx, "monza");
  await assert.rejects(lb.ensureCircuit(idx), /not resident/);
  assert.deepEqual(calls, [["js/circuits/monza.js"]], "ensureCircuit asked the loader for the circuit file");
  assert.equal(ctx.Tracks.circuitPayloadResident(ctx.Tracks.LIST[idx]), false, "monza stays a meta stub");
  // The loader's `!ok` branch is the one fed (not the missing-path branch after a load that "succeeded").
  // Turning its `return false` into `return true` is an equivalent mutant: the residency recheck still rejects.
  assert.deepEqual(warns.filter((m) => /circuit payload/.test(m)), ["circuit payload failed to load: monza"]);
});
