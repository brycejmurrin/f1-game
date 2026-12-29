/* lazy-track-build.test.mjs — LAZY_TRACK_BUILD is not eager; ensureScenery loads it before build. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import { join } from "node:path";
import { symbolSource } from "../helpers/game-source.mjs";
import { ROOT } from "../helpers/root.mjs";

const require = createRequire(import.meta.url);
const M = require(join(ROOT, "tools/manifest.cjs"));
const src = (f) => readFileSync(join(ROOT, f), "utf8");

const TRACK_BUILD = [
  "js/render/shared/mesh-detail-subdivide.js",
  "js/render/shared/mesh-detail.js",
  "js/track/scenery/graph.js",
  "js/track/scenery/geo-buffers.js",
  "js/track/scenery/models.js",
  "js/track/scenery/themes.js",
  "js/track/scenery/landmark-kit.js",
  "js/track/scenery/circuit-kit.js",
  "js/track/core/hidden-faces.js",
  "js/track/core/terrain-query.js",
  "js/track/core/build-run.js",
  "js/track/core/start-line.js",
  "js/track/core/pit-mesh.js",
  "js/track/scenery/landforms.js",
  "js/track/scenery/nature.js",
  "js/track/scenery/stands.js",
  "js/track/scenery/structures.js",
  "js/track/scenery/facade.js",
  "js/track/scenery/city.js",
  "js/track/scenery/identity.js",
  "js/track/scenery/pit-bays.js",
  "js/track/scenery/pits.js",
  "js/track/scenery/venue.js",
  "js/track/scenery/guards.js",
  "js/track/scenery/api-wrap.js",
  "js/track/scenery/region.js",
  "js/track/scenery/detail.js",
  "js/track/scenery/cell-grid.js",
  "js/track/scenery/lamps.js",
  "js/track/scenery/festive-lights.js",
  "js/track/scenery/water.js",
  "js/track/scenery/baked-models.js",
  "js/track/scenery/ad-graphics.js",
  "js/track/scenery/build-props.js",
  // The shot table and the menu flyby ride this fetch (#7965, #7927 m4a). Neither is a
  // build-harness file, so TRACK_VM does not eval them. The table is immediately before
  // the sequencer: FlybySeq reads FlybyShotsData.DEFAULT while the file evaluates.
  "js/camera/flyby-shots-data.js",
  "js/camera/flyby-marks.js", // landmarks / corners, also read by flyby-seq at eval (#9278 m1)
  "js/camera/flyby-seq.js",
];

test("manifest pins LAZY_TRACK_BUILD off FULL and on TRACK_VM", () => {
  assert.deepEqual(M.LAZY_TRACK_BUILD, TRACK_BUILD);
  for (const f of TRACK_BUILD) {
    assert.ok(!M.FULL.includes(f), `${f} must not be eager`);
    if (!f.startsWith("js/camera/flyby-")) assert.ok(M.TRACK_VM.includes(f), `${f} must remain in TRACK_VM`);
  }
  assert.ok(Array.isArray(M.LAZY_TRACK_BUILD_EDGES));
  assert.ok(M.LAZY_TRACK_BUILD_EDGES.length >= 1);
});

test("ensureScenery awaits ensureTrackBuild before returning", () => {
  const body = src("js/core/lazy-bundles.js");
  assert.match(body, /function ensureTrackBuild\(/);
  const ensure = body.slice(body.indexOf("async function ensureScenery"), body.indexOf("// LAZY_DATA"));
  assert.match(ensure, /ensureTrackBuild\(/);
  assert.match(ensure, /await buildP/);
});

test("loadTrackStepped and lazyTrackEnsure gate on the track-build toolkit", () => {
  // game.js via symbolSource — source-pin-hygiene forbids raw reads under tests/.
  assert.match(symbolSource("async function loadTrackStepped("), /ensureTrackBuild\(/);
  const apex = src("js/agent/apex.js");
  const lazy = apex.slice(apex.indexOf("function lazyTrackEnsure"), apex.indexOf("return o;\n}\n\n// Clear the starting-lights"));
  assert.match(lazy, /lb\.trackBuildResident\(\)/, "the loader's own residency check (#7147 row 6)");
});

test("ensureTrackBuild injects LAZY_TRACK_BUILD and marks TrackBuildProps resident", async () => {
  const loader = src("js/core/script-loader.js");
  const bundles = src("js/core/lazy-bundles.js");
  const loaded = [];
  let flyby = false, pit = false;
  const ctx = vm.createContext({
    ApexRoster: {
      DEFERRED: {}, DEFERRED_EDGES: [], LAZY_AGENT: [], LAZY_EDGES: [],
      LAZY_RACE: [], LAZY_RACE_SESSION: [], LAZY_RACE_SESSION_EDGES: [],
      LAZY_TRACK_BUILD: ["js/camera/flyby-seq.js", "js/track/scenery/build-props.js", "js/track/core/pit-mesh.js"], LAZY_TRACK_BUILD_EDGES: [],
      LAZY_AUDIO: [], LAZY_AUDIO_EDGES: [],
      // Empty scenery roster — this file must not name CIRCUITS_DIR (load-order guard).
      SCENERY_DIR: "", LAZY_SCENERY: [], LAZY_DATA: [], LAZY_DATA_EDGES: [],
      LAZY_NET: [], LAZY_NET_EDGES: [],
    },
    window: { __APEX_BUILD: "test" },
    TrackBuildProps: undefined,
    TrackModels: undefined,
    TrackHiddenFaces: undefined,
    TrackGraph: undefined,
    Tracks: {
      LIST: [{ id: "monza", custom: true, scenery: () => {} }],
      circuitPayloadResident: () => true,
      hydrate: () => true,
    },
    TrackScenery: { monza: () => {} },
    Assets: { modelsReady: () => Promise.resolve() },
    Log: { warn() {}, info() {} },
    els: {},
    queueMicrotask: (fn) => queueMicrotask(fn),
    requestIdleCallback() { return 1; },
    setTimeout() {},
    document: {
      createElement() { return { dataset: {}, remove() {} }; },
      head: { appendChild(node) {
        loaded.push(node.src);
        ctx.TrackBuildProps = { build() {} };
        ctx.TrackModels = { create() {} };
        ctx.TrackHiddenFaces = { strip() {} };
        ctx.TrackGraph = { create() {} };
        ctx.TrackTerrainQuery = { terrainY() { return 0; } };
        ctx.TrackBuildRun = { create() {} };
        ctx.TrackStartLine = {};
        if (flyby) ctx.FlybySeq = { solve() {} };
        if (!pit && node.src.includes("pit-mesh.js")) queueMicrotask(() => node.onerror());
        else queueMicrotask(() => node.onload());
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
    globalThis.__ensureBuild = lb.ensureTrackBuild;
    globalThis.__resident = lb.trackBuildResident;
    globalThis.__ensureScenery = lb.ensureScenery;
  `, ctx);
  assert.equal(ctx.__resident(), false);
  assert.equal(await ctx.__ensureBuild(), false, "FlybySeq missing fails the bundle");
  assert.equal(ctx.__resident(), false);
  flyby = true;
  ctx.FlybySeq = { solve() {} };   // every probed global is up, but the retry's files are still in flight
  const retry = ctx.__ensureBuild();
  assert.equal(ctx.__resident(), false, "not resident while the bundle's own load has files outstanding (train #8601)");
  assert.equal(await retry, false, "pit-mesh still missing");
  assert.equal(ctx.__resident(), false, "failed sibling must keep sync builds gated after the retry settles");
  pit = true;
  assert.equal(await ctx.__ensureBuild(), true);
  assert.equal(ctx.__resident(), true);
  assert.ok(loaded.some((u) => String(u).includes("build-props.js")));
  assert.ok(loaded.some((u) => String(u).includes("flyby-seq.js")));
  assert.equal(await ctx.__ensureScenery(0), true);
});
