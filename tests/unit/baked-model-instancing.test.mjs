// baked-model-instancing.test.mjs — a pack model placed N times is one batch.
//
// build-props' bakedModel() used to copy a model's triangles into the props
// soup once per placement. When the backend can draw instanced batches
// (G.createInstancedBatch — the graph's primitive models already go that way)
// it now RECORDS each placement and, once every call is in, keeps a key as one
// compacted geometry + N transforms (TrackGraph.meshModel / meshPlace, drawn
// through the same batches() record the backends upload) — or copies it as
// before when batching would not save vertices. Without the batch API (every
// VM sweep, verify-track) nothing changes, so this file injects the API into
// tools/lib/track-build-vm.cjs and pins:
//   * the soup loses exactly the instanced keys' triangles, nothing else;
//   * expanding a batch's matrix over its compacted geometry reproduces what
//     TrackGeom.addMesh would have copied, triangle for triangle (position,
//     normal, colour x tint, material);
//   * the record and the batch order are deterministic across rebuilds;
//   * the pack's own arrays are untouched (Assets hands out one object per id);
//   * `apex26.modelInst=0` restores the copies.
//
// Run: node --test tests/unit/baked-model-instancing.test.mjs   (~15 s: four Monza builds)

import { test } from "node:test";
import assert from "node:assert/strict";
import { nodeRun } from "../helpers/node-run.mjs";
import { createRequire } from "node:module";
import path from "node:path";
import fs from "node:fs";
import { ROOT } from "../helpers/root.mjs";

const require = createRequire(import.meta.url);
const { buildContext } = require(path.join(ROOT, "tools", "lib", "track-build-vm.cjs"));

// Monza: two repeated kit placements (construction barriers along the
// Rettifilo, cones) beside six one-off buildings — both branches in one build.
const ID = "monza";
// Read the shipped threshold from the build code instead of copying 1024 (review M1-19).
const MIN_SAVED = (() => {
  const m = /const MODEL_INST_MIN_SAVED = (\d+);/.exec(fs.readFileSync(path.join(ROOT, "js/track/scenery/baked-models.js"), "utf8"));
  assert.ok(m, "MODEL_INST_MIN_SAVED not found in baked-models.js: update this test's reader");
  return +m[1];
})();
const ctx = buildContext();
const stub = (geo, matrices, colors) => ({ geo, matrices, colors, instances: matrices.length / 16 });
const build = (opts) => {
  const o = opts || {};
  ctx.sandbox.GLX.createInstancedBatch = o.api === false ? undefined : stub;
  ctx.sandbox.localStorage = o.flag === false ? { getItem: (k) => (k === "apex26.modelInst" ? "0" : null) } : undefined;
  const T = ctx.Tracks;
  const t = T.build(T.LIST.find((d) => d.id === ID));
  ctx.trim(0);
  return t;
};
// The PACK's meshes: a sponsor wordmark (`mesh:ad|…`, #15313) is no pack model and is always a batch (ad-graphics.test.mjs).
const isPack = (b) => b.model.startsWith("mesh:") && !b.model.startsWith("mesh:ad|");
const meshBatches = (t) => t.graph.batches({ instancedOnly: true }).batches.filter(isPack);
const sum = (a) => a.reduce((x, y) => x + y, 0);

test("requested model height uses real mesh bounds and keeps sway materials", () => {
  const env = buildContext(), def = env.Tracks.LIST.find((d) => d.id === ID);
  const mesh = env.sandbox.Assets.modelSync("pine_lod0");
  const ys = Array.from(mesh.pos).filter((_, i) => i % 3 === 1);
  const height = Math.max(...ys) - Math.min(...ys), requested = 12;
  const materials = Array.from(mesh.mat);
  def.scenery = (api) => api.bakedModel("pine_lod0", 0, -1, 100, { height: requested, scale: 99 });
  const track = env.Tracks.build(def);
  const pine = track.modelInstances.pine_lod0;
  assert.ok(pine, "the real bakedModel path must place the requested tree");
  assert.equal(pine.n, 1);
  assert.equal(pine.xf[4], Math.fround(requested / height), "stored Float32 scale uses actual bounds and overrides scale");
  assert.deepEqual(Array.from(mesh.mat), materials, "source materials and v3 sway weights are untouched");
  assert.deepEqual(new Set(materials.map(m => Math.floor(m))), new Set([5, 6]), "whole-tree softness is valid only for WOOD/FOLIAGE vertices");
  assert.ok(materials.some(m => m > 6 && m < 6.5));
  env.trim(0); env.release(track);
});

test("a mat-less mesh stamped under MAT.FOLIAGE flushes with FOLIAGE, batched or copied (#9486 m3)", () => {
  // Every shipped pack model carries per-vertex mat, which wins over out._mat in addMesh and meshModel alike;
  // a mesh WITHOUT one takes the stamp-time out._mat at call time, so the deferred flush must replay that too.
  const env = buildContext(), def = env.Tracks.LIST.find((d) => d.id === ID), FOLIAGE = env.TrackGeom.MAT.FOLIAGE;
  const pos = [], nrm = [], col = [], idx = [];
  for (let i = 0; i < 400; i++) {             // 400 separate triangles: 1200 verts, well over the saving threshold
    pos.push(i * 0.01, 0, 0, i * 0.01 + 0.5, 1, 0, i * 0.01, 1, 0.5);
    nrm.push(0, 1, 0, 0, 1, 0, 0, 1, 0); col.push(0.2, 0.5, 0.2, 0.2, 0.5, 0.2, 0.2, 0.5, 0.2);
    idx.push(i * 3, i * 3 + 1, i * 3 + 2);
  }
  const fake = { pos: Float32Array.from(pos), nrm: Float32Array.from(nrm), col: Float32Array.from(col), idx: Uint32Array.from(idx) };
  const real = env.sandbox.Assets.modelSync;
  env.sandbox.Assets.modelSync = (id) => (id === "fake_bush" || id === "fake_once" ? fake : real(id));
  env.sandbox.GLX.createInstancedBatch = stub;
  def.scenery = (api) => {
    api.out._mat = FOLIAGE;
    for (const k of [0, 40, 80]) api.bakedModel("fake_bush", k, -1, 120);
    api.bakedModel("fake_once", 120, -1, 120);
    api.out._mat = 0;
  };
  const track = env.Tracks.build(def);
  const rec = track.modelInstances, bush = rec["fake_bush|m" + FOLIAGE], once = rec["fake_once|m" + FOLIAGE];
  assert.ok(bush && bush.inst && bush.n === 3, "the repeated stamp is batched under its material key");
  assert.equal(bush.mat, FOLIAGE);
  const b = meshBatches(track).find((x) => x.model === "mesh:fake_bush|m" + FOLIAGE);
  assert.ok(b && Array.from(b.geo.mat).every((m) => m === FOLIAGE), "the batched geometry carries FOLIAGE");
  assert.ok(once && !once.inst && once.mat === FOLIAGE, "the one-off copy is recorded with FOLIAGE");
  env.trim(0); env.release(track);
});

test("the batch API on: repeated placements leave the soup, one-offs stay copies", () => {
  const on = build(), off = build({ flag: false });
  const rec = on.modelInstances;
  assert.ok(rec && Object.keys(rec).length >= 2, "no placements recorded");
  const inst = Object.values(rec).filter((r) => r.inst), copies = Object.values(rec).filter((r) => !r.inst);
  assert.ok(inst.length >= 1, "nothing was instanced");
  assert.ok(copies.length >= 1, "nothing was copied");
  for (const r of inst) assert.ok(r.n >= 2 && (r.n - 1) * r.verts >= MIN_SAVED, `${r.id} instanced below the saving threshold`);
  for (const r of copies) assert.ok(r.n < 2 || (r.n - 1) * r.verts < MIN_SAVED, `${r.id} copied above the saving threshold`);
  // The flag off restores the copies — and the record still says so.
  assert.ok(Object.values(off.modelInstances).every((r) => !r.inst), "apex26.modelInst=0 still instanced");
  assert.deepEqual([...Object.keys(off.modelInstances)], [...Object.keys(rec)], "the flag changed WHICH models were placed");
  // The soup lost exactly the instanced keys' triangles.
  const saved = sum(inst.map((r) => r.n * r.tris));
  assert.equal(off.propsGeo._hidden.trisBefore - on.propsGeo._hidden.trisBefore, saved,
    "props triangles did not move by the instanced keys' n x tris");
  // One batch per instanced key, in the uploaded set, with a colour per instance.
  const bs = meshBatches(on);
  // (host-realm copies: the VM's arrays fail deepStrictEqual on their prototype alone)
  assert.deepEqual([...bs.map((b) => b.model)].sort(), [...inst.map((r) => "mesh:" + Object.keys(rec).find((k) => rec[k] === r))].sort());
  for (const b of bs) {
    const r = rec[b.model.slice(5)];
    assert.equal(b.count, r.n); assert.equal(b.matrices.length, r.n * 16); assert.equal(b.colors.length, r.n * 3);
    assert.equal(b.geo.pos.length / 3, r.verts); assert.equal(b.geo.idx.length / 3, r.tris);
  }
  assert.ok(on.meshes.propBatches.some((p) => p.geo && p.geo.idx && bs.some((b) => b.geo === p.geo)), "the mesh batches were not uploaded");
  ctx.release(on); ctx.release(off);
});

test("a batch expands to what addMesh would have copied, triangle for triangle", () => {
  const on = build();
  const TG = ctx.TrackGeom, Assets = ctx.sandbox.Assets;
  for (const b of meshBatches(on)) {
    const r = on.modelInstances[b.model.slice(5)];
    const mesh = Assets.modelSync(r.id);
    for (let i = 0; i < r.n; i++) {
      const M = b.matrices.subarray(i * 16, i * 16 + 16);
      const ref = { pos: [], nrm: [], col: [], idx: [], mat: [] };
      const t = r.tint ? [r.tint[i * 3], r.tint[i * 3 + 1], r.tint[i * 3 + 2]] : null;
      TG.addMesh(ref, mesh, { x: r.xf[i * 5], y: r.xf[i * 5 + 1], z: r.xf[i * 5 + 2], rotY: r.xf[i * 5 + 3], scale: r.xf[i * 5 + 4], tint: t, mat: r.mat });
      assert.equal(ref.idx.length, b.geo.idx.length);
      const g = b.geo, c = b.colors.subarray(i * 3, i * 3 + 3);
      for (let k = 0; k < ref.idx.length; k++) {
        const a = ref.idx[k] * 3, d = g.idx[k] * 3;
        const px = g.pos[d], py = g.pos[d + 1], pz = g.pos[d + 2];
        const wx = M[0] * px + M[4] * py + M[8] * pz + M[12];
        const wy = M[1] * px + M[5] * py + M[9] * pz + M[13];
        const wz = M[2] * px + M[6] * py + M[10] * pz + M[14];
        assert.ok(Math.abs(wx - ref.pos[a]) < 1e-3 && Math.abs(wy - ref.pos[a + 1]) < 1e-3 && Math.abs(wz - ref.pos[a + 2]) < 1e-3,
          `${r.id}[${i}] corner ${k}: (${wx},${wy},${wz}) vs (${ref.pos[a]},${ref.pos[a + 1]},${ref.pos[a + 2]})`);
        // normals: mat3(M) / scale, as the lit shaders apply it
        const s = r.xf[i * 5 + 4], nx = g.nrm[d], ny = g.nrm[d + 1], nz = g.nrm[d + 2];
        const rx = (M[0] * nx + M[4] * ny + M[8] * nz) / s, ry = (M[1] * nx + M[5] * ny + M[9] * nz) / s, rz = (M[2] * nx + M[6] * ny + M[10] * nz) / s;
        assert.ok(Math.abs(rx - ref.nrm[a]) < 1e-4 && Math.abs(ry - ref.nrm[a + 1]) < 1e-4 && Math.abs(rz - ref.nrm[a + 2]) < 1e-4, `${r.id}[${i}] normal ${k}`);
        for (let q = 0; q < 3; q++) assert.ok(Math.abs(g.col[d + q] * c[q] - ref.col[a + q]) < 1e-6, `${r.id}[${i}] colour ${k}`);
        assert.equal(g.mat[g.idx[k]], ref.mat[ref.idx[k]], `${r.id}[${i}] material ${k}`);
      }
    }
  }
  ctx.release(on);
});

test("the record and the batch order are deterministic; the pack's arrays are untouched", () => {
  const Assets = ctx.sandbox.Assets;
  const ids = Object.keys(JSON.parse(fs.readFileSync(path.join(ROOT, "assets", "pack", "manifest.json"), "utf8")).models);
  const before = {};
  for (const id of ids) { const m = Assets.modelSync(id); if (m) before[id] = [sum(m.pos), sum(m.col), sum(m.idx), m.pos.length]; }
  const a = build(), b = build();
  const strip = (t) => Object.fromEntries(Object.entries(t.modelInstances).map(([k, r]) =>
    [k, { ...r, xf: Array.from(r.xf), tint: r.tint && Array.from(r.tint) }]));
  assert.deepEqual(strip(a), strip(b));
  assert.deepEqual(meshBatches(a).map((x) => [x.model, x.count, Array.from(x.matrices)]), meshBatches(b).map((x) => [x.model, x.count, Array.from(x.matrices)]));
  for (const id of Object.keys(before)) { const m = Assets.modelSync(id); assert.deepEqual([sum(m.pos), sum(m.col), sum(m.idx), m.pos.length], before[id], id); }
  // No batch API (the VM default): every placement copies, as every sweep measures.
  const c = build({ api: false });
  assert.ok(Object.values(c.modelInstances).every((r) => !r.inst));
  assert.equal(c.graph.batches().batches.filter(isPack).length, 0);
  ctx.release(a); ctx.release(b); ctx.release(c);
});

// THE MODEL SET IS READ FROM TEXT. The per-circuit loader (Assets.modelIds / modelsReady) fetches only the pack ids it
// finds QUOTED in the text it is handed, so an id an ENGINE helper stamps was never fetched: Spa asks for baked pines
// (furniture.bakedPines) through nature.js; its closure names no pine. #6037 ships Spa with bakedPines on again.
// TrackDef.scenerySource is the one place the page and the build worker get that text, engine-implied ids included.
// The guard is behavioural: every id a build actually asks Assets for must be quoted in that circuit's text.
const quotedIn = (src, id) => src.includes('"' + id + '"') || src.includes("'" + id + "'") || src.includes("`" + id + "`");
function buildRecording(id, furniture) {
  const env = buildContext(), vm = require("node:vm");
  const TrackDef = vm.runInContext("TrackDef", env.sandbox);
  const registry = vm.runInContext("typeof TrackScenery !== 'undefined' ? TrackScenery : {}", env.sandbox);
  const base = env.Tracks.LIST.find((d) => d.id === id), asked = new Set(), real = env.sandbox.Assets.modelSync;
  // Optional furniture override for circuits that do not ship the flag (Monza in the pair below).
  const def = furniture ? { ...base, furniture: { ...base.furniture, ...furniture } } : base;
  env.sandbox.Assets.modelSync = (m) => { const got = real(m); if (got) asked.add(m); return got; };
  const track = env.Tracks.build(def);
  return { def, track, asked: [...asked], src: TrackDef.scenerySource(def, registry), closure: String(def.scenery || registry[id]), TrackDef };
}
test("Spa's model text names the baked pine its def asks for, and the build stamps it", () => {
  const spa = buildRecording("spa");
  assert.equal(!!(spa.def.furniture && spa.def.furniture.bakedPines), true, "Spa ships bakedPines after the #6037 crown rebake");
  assert.equal(quotedIn(spa.closure, "pine_lod0"), false, "the closure itself still names no pine: the engine helper does");
  assert.equal(quotedIn(spa.src, "pine_lod0"), true, "the text the loader scans quotes the pine");
  assert.equal(spa.src.startsWith(spa.closure), true, "and still carries the whole closure, so every id it names");
  assert.ok(spa.track.modelInstances.pine_lod0 && spa.track.modelInstances.pine_lod0.n > 1000, "the Spa build stamps it");
  assert.equal(Object.values(spa.TrackDef.ENGINE_MODELS).includes("pine_lod0"), true);
});
for (const id of ["spa", ID]) test(`every pack model the ${id} build asks for is quoted in the text its loader scans`, () => {
  const r = buildRecording(id);
  assert.ok(r.asked.length > 0, "the build placed pack models");
  assert.deepEqual(r.asked.filter((m) => !quotedIn(r.src, m)), [],
    "a model id spelled only in an engine helper is never fetched on a player's page: add its def flag to TrackDef.ENGINE_MODELS");
  if (id === ID) assert.equal(quotedIn(r.src, "pine_lod0"), false, "a circuit without the flag does not fetch the pine");
});

const modelUsageCli = path.join(ROOT, "tools", "track", "track-model-usage.cjs");
const { trackModelUsage } = require(modelUsageCli);

test("track model usage distinguishes missing lookups, recorded placements, and unused pack entries", () => {
  const models = {
    delta_unused: { file: "models/delta.bin", md5: "delta-digest" },
    charlie_unplaced: { file: "models/charlie.bin", md5: "charlie-digest" },
    bravo_placed: { file: "models/bravo.bin", md5: "bravo-digest" },
  };
  const assets = { modelSync(id) { return Object.hasOwn(models, id) ? {} : null; } };
  const originalLookup = assets.modelSync;
  let builds = 0, trims = 0, releases = 0, broken = false;
  const context = {
    sandbox: { Assets: assets },
    Tracks: {
      LIST: [{ id: "spa" }],
      build(def) {
        assert.equal(def.id, "spa");
        builds++;
        assets.modelSync("charlie_unplaced");
        for (let i = 0; i < 3; i++) assets.modelSync("bravo_placed");
        assets.modelSync("alpha_missing");
        assets.modelSync("alpha_missing");
        if (broken) throw new Error("fixture build failed");
        return { modelInstances: {
          bravo_placed: { id: "bravo_placed", n: 1 },
          "bravo_placed|m3": { id: "bravo_placed", n: 2 },
        } };
      },
    },
    mark: () => 0,
    trim(mark) { assert.equal(mark, 0); trims++; },
    release() { releases++; },
  };
  const run = options => trackModelUsage({ track: "spa", ...options },
    { createContext: () => context, readManifest: () => ({ models }) });

  const observed = run();
  assert.equal(observed.total, 3);
  assert.equal(observed.fallback, "unmeasured");
  assert.deepEqual(observed.summary, {
    requestedModels: 3, resolvedModels: 2, placedModels: 1, unresolvedModels: 1, unusedModels: 1,
    requests: 6, resolved: 4, unresolved: 2, placements: 3,
  });
  assert.deepEqual(observed.rows, [
    { modelId: "alpha_missing", requests: 2, resolved: 0, unresolved: 2, placements: 0,
      status: "unresolved", packedFile: null, manifestMd5: null },
    { modelId: "bravo_placed", requests: 3, resolved: 3, unresolved: 0, placements: 3,
      status: "placed", packedFile: "models/bravo.bin", manifestMd5: "bravo-digest" },
    { modelId: "charlie_unplaced", requests: 1, resolved: 1, unresolved: 0, placements: 0,
      status: "resolved_unplaced", packedFile: "models/charlie.bin", manifestMd5: "charlie-digest" },
  ]);
  assert.equal(builds, 1, "one request runs only one track build");
  const first = run({ includeUnused: true, limit: 2 });
  assert.equal(first.total, 4);
  assert.equal(first.nextOffset, 2);
  assert.deepEqual(first.rows, observed.rows.slice(0, 2));
  const second = run({ includeUnused: true, limit: 2, offset: first.nextOffset, expectedVersion: first.inventoryVersion });
  assert.equal(second.nextOffset, null);
  assert.equal(second.inventoryVersion, first.inventoryVersion);
  assert.equal(second.paginationBinding, "version_bound");
  assert.deepEqual(second.summary, observed.summary);
  assert.deepEqual(second.rows, [
    observed.rows[2],
    { modelId: "delta_unused", requests: 0, resolved: 0, unresolved: 0, placements: 0,
      status: "unused", packedFile: "models/delta.bin", manifestMd5: "delta-digest" },
  ]);
  broken = true;
  assert.throws(() => run(), /fixture build failed/);
  assert.equal(assets.modelSync, originalLookup, "restore the real lookup even on a failed build");
  assert.equal(builds, 4);
  assert.equal(trims, 4);
  assert.equal(releases, 3);
});

test("track model inventory continuations bind all rows and the effective query", () => {
  let ids = ["d", "b", "c"];
  const assets = { modelSync() { return {}; } };
  let builds = 0;
  const run = options => trackModelUsage({ track: "spa", ...options }, {
    readManifest: () => ({ models: Object.fromEntries(ids.map(id => [id, { md5: `${id}-declared` }])) }),
    createContext: () => ({
      sandbox: { Assets: assets },
      Tracks: {
        LIST: [{ id: "spa" }, { id: "monza" }],
        build() {
          builds++;
          for (const id of ids) assets.modelSync(id);
          return {};
        },
      },
      mark: () => 0, trim() {}, release() {},
    }),
  });
  const first = run({ limit: 1 });
  const digest = Buffer.from(first.inventoryVersion.slice(7), "hex");
  assert.equal(digest.length, 32);
  assert.equal(first.inventoryVersion, `sha256:${digest.toString("hex")}`);
  assert.equal(first.paginationBinding, "first_page");
  assert.deepEqual(first.rows.map(row => row.modelId), ["b"]);

  ids.reverse(); // Input order changes, but the complete returned inventory is sorted.
  const next = run({ offset: first.nextOffset, limit: 2, expectedVersion: first.inventoryVersion });
  assert.equal(next.inventoryVersion, first.inventoryVersion);
  assert.equal(next.paginationBinding, "version_bound");
  assert.deepEqual(next.rows.map(row => row.modelId), ["c", "d"]);
  const empty = run({ offset: first.total, expectedVersion: first.inventoryVersion });
  assert.equal(empty.inventoryVersion, first.inventoryVersion);
  assert.deepEqual(empty.rows, []);
  assert.equal(empty.nextOffset, null);

  for (const options of [{ track: "monza" }, { includeUnused: true }]) {
    const otherQuery = run(options);
    assert.equal(otherQuery.total, first.total);
    assert.deepEqual(otherQuery.rows.slice(0, 1), first.rows);
    assert.equal(run({ ...options, offset: first.nextOffset, expectedVersion: first.inventoryVersion }).error,
      "inventory_version_mismatch");
  }
  const unknown = run({ expectedVersion: `sha256:${"0".repeat(64)}` });
  assert.equal(unknown.error, "inventory_version_mismatch");
  const buildsBeforeInvalid = builds;
  assert.equal(run({ expectedVersion: "bad" }).error, "bad_args");
  assert.equal(builds, buildsBeforeInvalid, "invalid tokens do not start the track VM");

  ids = ["a", "b", "d"]; // Same total and source, but offset 1 would now repeat the old first row.
  const changed = run({ offset: first.nextOffset, expectedVersion: first.inventoryVersion });
  assert.equal(changed.error, "inventory_version_mismatch");
  assert.equal(changed.expectedVersion, first.inventoryVersion);
  assert.deepEqual(changed.source, first.source);
  assert.notEqual(changed.inventoryVersion, first.inventoryVersion);
  assert.equal(Object.hasOwn(changed, "rows"), false);
  assert.equal(Object.hasOwn(changed, "nextOffset"), false);
  const unbound = run({ offset: first.nextOffset, limit: 1 });
  assert.equal(unbound.paginationBinding, "unbound");
  assert.equal(unbound.total, first.total);
  assert.deepEqual(unbound.rows, first.rows);
  assert.equal(unbound.inventoryVersion, changed.inventoryVersion);
});

test("track model usage CLI reports Spa's engine-implied pines and refuses unbounded inputs", () => {
  const cli = (...args) => nodeRun(modelUsageCli, args, {}, { timeout: 30000 });
  const help = cli("--help");
  assert.equal(help.status, 0, help.stderr);
  assert.equal(help.stdout.split("\n")[0], "Usage: node tools/track/track-model-usage.cjs --track ID [--limit 1..100] [--offset 0..100000] [--include-unused] [--expected-version VERSION]");
  for (const args of [[], ["--track", "typo"], ["--track", "spa", "--limit", "101"],
    ["--track", "spa", "--offset", "100001"], ["--track", "spa", "--extra"],
    ["--track", "spa", "--expected-version", "invalid"], ["--track", "spa", "--expected-version"]]) {
    const refused = cli(...args);
    assert.equal(refused.status, 2, refused.stderr);
    assert.equal(JSON.parse(refused.stdout).error, "bad_args");
  }
  const result = cli("--track", "spa", "--limit", "100", "--include-unused");
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const report = JSON.parse(result.stdout);
  assert.equal(report.browser, false);
  assert.equal(report.track, "spa");
  assert.equal(report.mode, "track_vm");
  assert.equal(report.source.kind, "working_tree");
  assert.equal(report.nextOffset, null);
  const pine = report.rows.find(row => row.modelId === "pine_lod0");
  assert.equal(pine.status, "placed");
  assert.ok(pine.placements > 1000);
  assert.ok(pine.resolved >= pine.placements);
  assert.equal(pine.unresolved, 0);
  assert.equal(pine.packedFile, "models/pine_lod0.bin");
  const declared = require("../../tools/lib/pack-assets.cjs").manifest().models.pine_lod0;
  assert.equal(pine.manifestMd5, declared.md5);
});

// A BAKED TREE MUST HAVE A CROWN (#6035 / #6037). #5782 made the page fetch pine_lod0 at Spa, and the old pack pine
// was a 0.64 m square trunk (8.2 m^2 of WOOD) with six leaf slivers (1.8 m^2 of FOLIAGE): every Spa pine became a
// brown post. #6037 rebaked pine/tree with a real crown (foliage ≥ wood, crown width ≥ ~30 % of height). Any tree
// model an ENGINE_MODELS flag stamps must still carry at least as much foliage surface as bark before a shipped
// circuit may set that flag; geometry, not pixels, so it holds on every backend.
const { parseModel } = require(path.join(ROOT, "tools", "lib", "pack-assets.cjs"));
function surfaceByMat(id) {
  const b = fs.readFileSync(path.join(ROOT, "assets", "pack", "models", id + ".bin"));
  const { pos: P, mat: M, idx: I } = parseModel(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
  const area = { wood: 0, foliage: 0 };
  for (let t = 0; t < I.length; t += 3) {
    const a = I[t] * 3, b1 = I[t + 1] * 3, c = I[t + 2] * 3;
    const u = [P[b1] - P[a], P[b1 + 1] - P[a + 1], P[b1 + 2] - P[a + 2]];
    const v = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]];
    const A = Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
    const m = Math.floor(M[I[t]]);   // AX26 v3 packs sway into the fraction; the base id is WOOD 5 / FOLIAGE 6
    if (m === 5) area.wood += A; else if (m === 6) area.foliage += A;
  }
  return area;
}
function crownExtents(id) {
  const b = fs.readFileSync(path.join(ROOT, "assets", "pack", "models", id + ".bin"));
  const { pos: P } = parseModel(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
  let yMin = 1e9, yMax = -1e9, xMin = 1e9, xMax = -1e9, zMin = 1e9, zMax = -1e9;
  for (let i = 0; i < P.length; i += 3) {
    xMin = Math.min(xMin, P[i]); xMax = Math.max(xMax, P[i]);
    yMin = Math.min(yMin, P[i + 1]); yMax = Math.max(yMax, P[i + 1]);
    zMin = Math.min(zMin, P[i + 2]); zMax = Math.max(zMax, P[i + 2]);
  }
  const height = yMax - yMin, width = Math.max(xMax - xMin, zMax - zMin);
  return { height, width, ratio: width / height };
}
const hasCrown = (id) => { const a = surfaceByMat(id); return a.foliage >= a.wood; };
test("pine_lod0 has a real crown (#6037): foliage ≥ wood and width ≥ 30% height", () => {
  const a = surfaceByMat("pine_lod0");
  const e = crownExtents("pine_lod0");
  assert.ok(a.foliage >= a.wood, `pine_lod0 needs a canopy: ${JSON.stringify(a)}`);
  assert.equal(hasCrown("pine_lod0"), true);
  assert.ok(e.ratio >= 0.3, `crown too skinny: ${JSON.stringify(e)}`);
});
test("baked pine/tree LODs keep a crown under the triangle caps (#6037)", () => {
  for (const id of ["pine_lod0", "pine_lod1", "tree_lod0", "tree_lod1"]) {
    const a = surfaceByMat(id);
    const e = crownExtents(id);
    assert.ok(a.foliage >= a.wood, `${id} foliage < wood: ${JSON.stringify(a)}`);
    assert.ok(e.ratio >= 0.3, `${id} crown width < 30% height: ${JSON.stringify(e)}`);
  }
});
test("no circuit sets an ENGINE_MODELS flag whose baked tree has no crown", () => {
  const env = buildContext(), vm = require("node:vm");
  const TrackDef = vm.runInContext("TrackDef", env.sandbox);
  const bad = [];
  for (const def of env.Tracks.LIST) {
    const f = def.furniture || {};
    for (const flag in TrackDef.ENGINE_MODELS) {
      const id = TrackDef.ENGINE_MODELS[flag];
      if (f[flag] && !hasCrown(id)) bad.push(`${def.id}: furniture.${flag} stamps ${id} (${JSON.stringify(surfaceByMat(id))})`);
    }
  }
  assert.deepEqual(bad, [], "a baked tree with more bark than foliage renders as a post: rebake it with a crown first");
});

test("meshModel reports a cache hit whose mat differs from the registered one (#12402)", () => {
  const env = buildContext(), g = env.sandbox.TrackGraph.create({});
  const mesh = { pos: Float32Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0]), idx: Uint32Array.from([0, 1, 2]) };
  const a = g.meshModel("k", mesh, 3);
  assert.equal(g.meshModel("k", mesh, 3), a, "same key + same mat is a silent hit");
  assert.equal(g.stats().meshMatMismatch, 0);
  assert.equal(g.meshModel("k", mesh, 5), a, "the hit still returns the first record");
  assert.equal(g.meshModel("k", mesh), a);
  assert.equal(g.stats().meshMatMismatch, 2, "both differing mats are reported");
  assert.ok(Array.from(a.geo.mat).every((m) => m === 3), "the registered geometry keeps its first mat");
});
