// The track build Worker (js/track/build-worker.js + js/track/build-client.js),
// behind apex26.buildWorker (default ON when multi-core). Its promise is the stepped build's:
// NOTHING changes. The worker runs the unchanged Tracks.build against a
// recording gfx, its message crosses a structured clone (what postMessage
// does), and TrackBuildClient.replay issues the recorded uploads against the
// real backend — which must then have received exactly what a synchronous
// build() hands it, in the same order, and leave the same physics arrays.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import fs from "node:fs";
import vm from "node:vm";
import path from "node:path";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";
import { makeStorage } from "../helpers/storage-faults.mjs";
const require = createRequire(import.meta.url);
const { buildContext } = require("../../tools/track/verify-track.cjs");
const MANIFEST = require("../../tools/manifest.cjs");

const Tracks = buildContext(null, { quiet: true, instancing: true });
const main = Tracks._vmContext;
// FESTIVE LIGHTS (#15115): the client reads the knob for its build ask (festiveAsk) and the worker pins the mode
// through SceneryFestive. A page context here has no lighting stack, and a worker harness that loads no scripts has
// no scenery, so each gets the OFF knob or a dark stand-in.
const LIGHT_TUNE_OFF = { LT: { festive: 2 } };
const FESTIVE_DARK = { MODES: ["auto", "on", "off"], resolve: () => false, force() {} };
if (!main.LightTune) main.LightTune = LIGHT_TUNE_OFF;
// The replay paces itself on requestAnimationFrame, else setTimeout, and times slices: give the sandbox what a page has.
main.setTimeout = setTimeout; main.performance = performance;

// The worker: its own context, importScripts reading the repo, postMessage kept.
// postMessage clones WITH the worker's transfer list, as a real one does: the
// worker's own buffers are detached by the post (hunt 2 T7), so a build that
// transferred a buffer it still caches would meet it detached on its NEXT build
// in the same worker — which the two-builds test below would catch (hunt 3 X7).
function spawnWorker({ importScripts: importHook } = {}) {
  const posted = [], transferred = [], transferredTerrain = [], imports = [];
  const ctx = vm.createContext({ performance, console, URL, setTimeout, clearTimeout, postMessage: (m, t) => {
    transferred.push((t || []).length);
    const grid = m.track?._terrGrid;
    if (grid) transferredTerrain.push(["start", "list", "lo"].map((k) => (t || []).includes(grid[k].buffer)));
    posted.push(structuredClone(m, { transfer: t || [] }));
  } });
  ctx.self = ctx;
  const loadFiles = (...files) => {
    for (const f of files) {
      const rel = f.replace(/^https?:\/\/[^/]+\//, "").replace(/\?.*$/, "");
      vm.runInContext(fs.readFileSync(path.join(ROOT, rel), "utf8"), ctx, { filename: absSrc(rel) });
    }
  };
  ctx.importScripts = (...files) => {
    imports.push(...files);
    if (importHook) importHook(ctx, ...files); else loadFiles(...files);
  };
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/track/build-worker.js"), "utf8"), ctx, { filename: absSrc("js/track/build-worker.js") });
  return { send: async (m) => { await ctx.onmessage({ data: m }); }, posted, transferred, transferredTerrain, imports, ctx };
}
const vmFiles = MANIFEST.TRACK_VM.flatMap((e) => (e === "@circuits" ? MANIFEST.CIRCUITS.map((id) => MANIFEST.circuitPath(id)) : [e]));

// A gfx that records every upload, hashing its buffers, and frees a chunked
// upload's source channels the way glx/chunked.js and wgx-chunked.js do.
function recorder() {
  const log = [];
  const h = (a) => createHash("sha1").update(a && a.length ? Buffer.from(Float64Array.from(a).buffer) : Buffer.alloc(0)).digest("hex").slice(0, 16);
  const geo = (kind, g, extra) => {
    log.push([kind, g && g.pos ? g.pos.length : 0, h(g && g.pos), h(g && g.nrm), h(g && g.col), h(g && g.idx), h(g && g.mat), h(g && g.trk), extra || ""].join(" "));
    return { kind };
  };
  return {
    log,
    gfx: {
      createMesh: (g) => geo("mesh", g),
      createChunkedMesh: (g, cell) => {
        const r = geo("chunked", g, "cell=" + cell);
        if (!g._keepPositions) { g.pos = null; g.idx = null; }
        return { kind: "chunked", chunks: [1] };
      },
      createInstancedBatch: (g, m, c) => geo("inst", g, h(m) + "/" + h(c)),
    },
  };
}
const PHYS = ["px", "py", "pz", "hw", "barL", "barR", "lineX", "lineK"];
const physics = (t) => PHYS.filter((k) => t[k]).map((k) => k + ":" + createHash("sha1").update(Buffer.from(Float64Array.from(t[k]).buffer)).digest("hex").slice(0, 16));

vm.runInContext(fs.readFileSync(path.join(ROOT, "js/track/build-client.js"), "utf8").replace(/^const\b/gm, "var"), main, { filename: absSrc("js/track/build-client.js") });
const worker = spawnWorker();
await worker.send({ type: "init", files: vmFiles.map((f) => "http://x/" + f + "?v=1") });

test("the worker loads the page's build modules and answers ready", () => {
  assert.deepEqual(worker.posted.map((m) => m.type), ["ready"]);
  const ready = worker.posted[0];
  assert.equal(ready.files, vmFiles.length);
  assert.equal(ready.warmMs, 0, "no fetch in this VM: nothing to warm");
  assert.ok(ready.importMs >= 0);
});

test("a multi-file init fetches every script before the first importScripts", async () => {
  const order = [];
  const w = spawnWorker({
    importScripts(_ctx, ...files) { order.push("import:" + files.join(",")); },
  });
  w.ctx.fetch = async () => {
    order.push("fetch");
    return { ok: true, status: 200, arrayBuffer: async () => new ArrayBuffer(1) };
  };
  await w.send({ type: "init", files: ["http://x/a.js?v=1", "http://x/b.js?v=1", "http://x/c.js?v=1"] });
  const firstImport = order.findIndex((s) => s.startsWith("import:"));
  assert.equal(order.slice(0, firstImport).filter((s) => s === "fetch").length, 3, order.join(" "));
  assert.deepEqual(order.slice(firstImport), ["import:http://x/a.js?v=1", "import:http://x/b.js?v=1", "import:http://x/c.js?v=1"]);
  assert.equal(w.posted.at(-1).type, "ready");
  assert.ok(w.posted.at(-1).warmMs >= 0);
});

test("importScripts retries transient scenery failures with a cache-busted URL", async () => {
  const sceneryPath = MANIFEST.sceneryPath("okayama");
  const attempts = [];
  const w = spawnWorker({
    importScripts(ctx, ...files) {
      for (const f of files) {
        attempts.push(f);
        const rel = f.replace(/^https?:\/\/[^/]+\//, "").replace(/\?.*$/, "");
        if (rel === sceneryPath && !/retry=/.test(f)) throw Object.assign(new Error("503"), { name: "NetworkError" });
        vm.runInContext(fs.readFileSync(path.join(ROOT, rel), "utf8"), ctx, { filename: absSrc(rel) });
      }
    },
  });
  await w.send({ type: "init", files: vmFiles.map((f) => "http://x/" + f + "?v=1") });
  const t0 = Date.now();
  await w.send({
    type: "build", seq: 99, idx: MANIFEST.CIRCUITS.indexOf("okayama"), id: "okayama",
    opts: { chunkRibbons: true, retainGraph: false }, scenery: "http://x/" + sceneryPath + "?v=1",
  });
  assert.ok(Date.now() - t0 >= 350, "scenery import waits before retry");
  assert.ok(attempts.some((u) => /retry=1/.test(u)), "the retry asks for a fresh URL");
  assert.equal(w.posted.at(-1).type, "built", w.posted.at(-1).message);
});

for (const id of ["monza", "vegas"]) {
  test(`${id}: worker build + replay uploads exactly what build() uploads`, async () => {
    const def = Tracks.LIST.find((d) => d.id === id);
    const a = recorder();
    const tA = Tracks.build(def, { gfx: a.gfx, chunkRibbons: true, retainGraph: false });

    worker.posted.length = 0;
    const wIdx = MANIFEST.CIRCUITS.indexOf(id);
    await worker.send({ type: "build", seq: 1, idx: wIdx, id, opts: { chunkRibbons: true, retainGraph: false }, scenery: "http://x/" + MANIFEST.sceneryPath(id) + "?v=1" });
    const msg = worker.posted[0];
    assert.equal(msg.type, "built", msg.message);
    assert.ok(msg.recs.length > 5 && msg.ms > 0);
    // Road and terrain cross as typed arrays (transferred, not cloned element
    // by element on the page; hunt 2 T7) — and still upload the same bytes.
    for (const g of [msg.track.roadGeo, msg.track.terrainGeo]) {
      for (const k of ["pos", "nrm", "col", "mat", "idx"]) assert.ok(ArrayBuffer.isView(g[k]), k + " is typed in the post");
      assert.ok(g.idx instanceof Uint32Array);
    }
    const grid = msg.track._terrGrid;
    assert.deepEqual(worker.transferredTerrain.at(-1), [true, true, true], "terrain grid channels are on the transfer list");
    assert.equal(grid.geo, msg.track.terrainGeo, "the packed grid still identifies its terrain geometry");
    for (const [k, Type] of [["start", Int32Array], ["list", Uint32Array], ["lo", Float64Array]]) {
      assert.ok(grid[k] instanceof Type, `${k} kept its width across the worker post`);
      assert.deepEqual(Buffer.from(grid[k].buffer), Buffer.from(tA._terrGrid[k].buffer), `${k} bytes match the main-thread grid`);
    }
    for (const r of msg.recs) {
      const g = r.args && r.args[0];
      if (!g) continue;
      for (const k of ["pos", "nrm", "col", "uv", "idx"]) {
        const a = g[k];
        if (a && a.length > 32) assert.ok(ArrayBuffer.isView(a), id + " rec " + k + " len " + a.length + " still a plain array");
      }
    }
    assert.ok(ArrayBuffer.isView(msg.track.roadGeo.trk), "the road's track coords are typed too");

    const b = recorder();
    const tB = await main.TrackBuildClient.replay(msg, def, b.gfx);
    assert.deepEqual(b.log, a.log, "every upload, in order, byte-identical");
    assert.deepEqual(physics(tB), physics(tA), "the physics arrays match");
    assert.equal(tB.total, tA.total);
    assert.equal(tB.def, def, "the page's own def is re-attached");
    assert.deepEqual(Object.keys(tB.meshes).sort(), Object.keys(tA.meshes).sort());
    for (const [k, v] of Object.entries(tB.meshes)) {
      const flat = Array.isArray(v) ? v : [v];
      assert.ok(flat.every((x) => !x || x.__rec === undefined), k + " holds a real handle, not a token");
    }
    for (let s = 0; s < tA.total; s += tA.total / 37) {
      assert.equal(tB.surface.heightAt ? tB.surface.heightAt(s, 0) : 0, tA.surface.heightAt ? tA.surface.heightAt(s, 0) : 0, "surface sampler rebuilt at s=" + s);
    }
  });
}

test("a second build in the SAME worker, after its buffers were transferred, still uploads exactly what build() uploads", async () => {
  // The worker above has built monza and vegas, each post transferring its buffers.
  for (const [seq, id] of [[11, "monza"], [12, "monza"]]) {
    worker.posted.length = 0;
    const before = worker.transferred.length;
    await worker.send({ type: "build", seq, idx: MANIFEST.CIRCUITS.indexOf(id), id, opts: { chunkRibbons: true, retainGraph: false }, scenery: "http://x/" + MANIFEST.sceneryPath(id) + "?v=1" });
    const msg = worker.posted[0];
    assert.equal(msg.type, "built", msg.message);
    assert.ok(worker.transferred[before] > 0, "the post carried a transfer list");
    const def = Tracks.LIST.find((d) => d.id === id);
    const a = recorder(), tA = Tracks.build(def, { gfx: a.gfx, chunkRibbons: true, retainGraph: false });
    const b = recorder(), tB = await main.TrackBuildClient.replay(msg, def, b.gfx);
    assert.deepEqual(b.log, a.log, `build ${seq}: every upload, in order, byte-identical`);
    assert.deepEqual(physics(tB), physics(tA), `build ${seq}: the physics arrays match`);
  }
});

test("replay stamps _keepPositions when the page asked for trackGeometry", async () => {
  const def = Tracks.LIST.find((d) => d.id === "monza");
  worker.posted.length = 0;
  await worker.send({ type: "build", seq: 91, idx: MANIFEST.CIRCUITS.indexOf("monza"), id: "monza", opts: { chunkRibbons: true, retainGraph: false, retainGeometry: true } });
  const msg = worker.posted[0];
  assert.equal(msg.type, "built", msg.message);
  // Foundation specs call __apex.trackGeometry(true) before race; the worker's
  // own Tracks copy never sees that flag — replay must stamp it.
  assert.equal(typeof main.Tracks.keepGeometry, "function");
  assert.equal(main.Tracks.setKeepGeometry(true), true);
  const b = recorder();
  const tB = await main.TrackBuildClient.replay(msg, def, b.gfx);
  assert.ok(tB.propsGeo && tB.propsGeo.pos && tB.propsGeo.pos.length > 0,
    "props.pos survives createChunkedMesh when keepGeometry is on");
  assert.equal(tB.propsGeo._keepFullGeometry, true);
  main.Tracks.setKeepGeometry(false);
});

test("a ribbon the backend did not chunk is re-seated as tracks.js does it", async () => {
  const def = Tracks.LIST.find((d) => d.id === "monza");
  worker.posted.length = 0;
  await worker.send({ type: "build", seq: 2, idx: MANIFEST.CIRCUITS.indexOf("monza"), id: "monza", opts: { chunkRibbons: true, retainGraph: false } });
  const msg = worker.posted[0];
  const ribbons = Object.keys(msg.track.meshes).filter((k) => k.endsWith("Chunked") && msg.track.meshes[k]);
  assert.ok(ribbons.length > 0, "the worker chunked at least one ribbon");
  const small = recorder();
  small.gfx.createChunkedMesh = (g) => ({ kind: "small", chunks: null });   // under a chunk: a plain mesh
  const t = await main.TrackBuildClient.replay(msg, def, small.gfx);
  for (const k of ribbons) {
    assert.equal(t.meshes[k], null, k + " cleared");
    assert.equal(t.meshes[k.slice(0, -7)].kind, "small", k.slice(0, -7) + " holds the plain mesh");
  }
  assert.equal(await main.TrackBuildClient.replay(msg, def, small.gfx), null, "a message is replayed once");
});

test("chunkedTrackCoords: false reaches the worker's gfx: the road is one mesh, not chunks (#15404)", async () => {
  worker.posted.length = 0;
  await worker.send({ type: "build", seq: 3, idx: MANIFEST.CIRCUITS.indexOf("monza"), id: "monza", chunkedTrackCoords: false, opts: { chunkRibbons: true, retainGraph: false } });
  const msg = worker.posted[0];
  assert.equal(msg.type, "built", msg.message);
  const { road, roadChunked, terrainChunked } = msg.track.meshes;
  assert.ok(terrainChunked, "control: this build does chunk ribbons");
  assert.ok(!roadChunked, "no chunked road");
  assert.equal(msg.recs[road.__rec].op, "mesh");
});

test("a worker error answers an error message, never a throw", async () => {
  worker.posted.length = 0;
  await worker.send({ type: "build", seq: 3, idx: 0, id: "not-a-circuit", opts: {} });
  assert.equal(worker.posted[0].type, "error");
  assert.equal(worker.posted[0].seq, 3);
});

test("BUILD IN BACKGROUND's write flips exactly what enabled() (and loadTrackStepped) reads", () => {
  const mem = new Map();
  main.localStorage = makeStorage(mem);
  main.Worker = main.Worker || class {};
  main.navigator = { hardwareConcurrency: 4 };
  const C = main.TrackBuildClient;
  assert.equal(C.enabled(), true, "unset reads ON when Worker + multi-core");
  main.navigator = { hardwareConcurrency: 1 };
  assert.equal(C.enabled(), false, "unset reads OFF on a single logical core");
  main.navigator = { hardwareConcurrency: 4 };
  C.set(false); assert.equal(mem.get("apex26.buildWorker"), "0"); assert.equal(C.enabled(), false);
  mem.set("apex26.buildWorker", "1"); assert.equal(C.enabled(), true, "\"1\" is on");
  mem.set("apex26.buildWorker", "0"); assert.equal(C.enabled(), false);
  delete main.localStorage;
});

// Turning BUILD IN BACKGROUND off left the worker (a whole TRACK_VM heap, ~20 MB)
// alive for the session: only a spawn or worker error terminated it.
test("turning BUILD IN BACKGROUND off terminates the worker; on spawns a fresh one", async () => {
  const mem = new Map([["apex26.buildWorker", "1"]]);
  const made = [];
  const ctx = vm.createContext({ Promise, Map, URL, setTimeout, console, LightTune: LIGHT_TUNE_OFF,
    Log: { info() {}, warn() {}, debug() {} }, window: { __APEX_BUILD: 1 }, location: { href: "http://x/index.html" },
    document: { querySelectorAll: () => [], readyState: "loading", addEventListener() {} },
    localStorage: makeStorage(mem),
    ApexRoster: { TRACK_VM: ["js/track/core/geom.js"], TRACK_WORKER_EXTRA: [] },
    Worker: class { constructor() { this.terminated = 0; this.posted = []; made.push(this); }
      postMessage(m) { this.posted.push(m.type); } terminate() { this.terminated++; } } });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/track/build-client.js"), "utf8"), ctx, { filename: absSrc("js/track/build-client.js") });
  const C = vm.runInContext("TrackBuildClient", ctx);
  C.set(true);
  assert.equal(made.length, 1, "on: the worker spawns and parses the build modules now");
  assert.deepEqual(made[0].posted, ["init"]);
  C.set(false);
  assert.equal(made[0].terminated, 1, "off: the worker is terminated, not kept for the session");
  C.set(false);
  assert.equal(made[0].terminated, 1, "a second off is a no-op");
  C.set(true);
  assert.equal(made.length, 2, "on again spawns a fresh worker");
  assert.equal(made[1].terminated, 0);
});

test("a replay whose upload throws frees the handles it had already made", async () => {
  const def = Tracks.LIST.find((d) => d.id === "monza");
  worker.posted.length = 0;
  await worker.send({ type: "build", seq: 3, idx: MANIFEST.CIRCUITS.indexOf("monza"), id: "monza", opts: { chunkRibbons: true, retainGraph: false } });
  const msg = worker.posted[0];
  const made = [], freed = [];
  let n = 0;
  const make = (kind) => { const h = { kind, chunks: kind === "chunked" ? [1] : undefined }; made.push(h); return h; };
  const gfx = {
    createMesh: () => { if (++n === 3) throw new RangeError("Array buffer allocation failed"); return make("mesh"); },
    createChunkedMesh: () => make("chunked"),
    createInstancedBatch: () => make("inst"),
    freeMesh: (h) => freed.push(h), freeChunkedMesh: (h) => freed.push(h), freeInstancedBatch: (h) => freed.push(h),
  };
  await assert.rejects(main.TrackBuildClient.replay(msg, def, gfx), /allocation/);
  assert.ok(made.length >= 2, "uploads landed before the throw");
  assert.deepEqual(made.filter((h) => !freed.includes(h)), [], "every handle the failed replay made was freed");
});

// ── THE SAME WORLD, WITH WHAT A PAGE HAS (2026-10-04) ──────────────────────
// Everything above runs both sides WITHOUT the baked model pack, PitSigns or a
// player's MY TEAM — so it could not see that the worker built a different
// world: no baked models (assets.js was not in its list), no bay signs
// (replay never uploaded them) and the default MY TEAM bay (the page's row
// lives in localStorage). Here the PAGE context has all three, the worker is
// driven through TrackBuildClient.build (a bridged Worker, structured clones
// both ways), and the replayed world must equal a synchronous build's.
const diskFetch = (needAbsolute) => async (u) => {
  const s = String(u);
  // A real worker resolves "assets/pack/…" against js/track/build-worker.js:
  // refuse relative URLs there, so the page-base shim is what makes it work.
  if (needAbsolute && !/^https?:\/\//.test(s)) return { ok: false, status: 404 };
  const rel = s.replace(/^https?:\/\/[^/]+\//, "").replace(/\?.*$/, "");
  let b;
  try { b = fs.readFileSync(path.join(ROOT, rel)); } catch (_) { return { ok: false, status: 404 }; }
  return { ok: true, json: async () => JSON.parse(b.toString("utf8")), arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) };
};
// Pack URLs carry ?h=<md5> (L3): compare the path, not the query.
const bare = (u) => String(u).replace(/\?.*$/, "");
const tick = () => new Promise((r) => setTimeout(r, 0));
// seed: false strips the page's decoded models from each build post (#7885 member 4), so a
// test of the worker's OWN model fetch and id check still sees one.
function pageWithWorker({ workerPack = true, workerRefuses = () => false, seed = true } = {}) {
  const T = buildContext(null, { quiet: true, instancing: true });
  const page = T._vmContext;
  Object.assign(page, { setTimeout, clearTimeout, performance, URL, fetch: diskFetch(false), LightTune: page.LightTune || LIGHT_TUNE_OFF,
    location: { href: "http://x/index.html" }, document: { querySelectorAll: () => [], readyState: "complete" },
    localStorage: { getItem: (k) => (k === "apex26.buildWorker" ? "1" : null), setItem() {} },
    ApexRoster: { TRACK_VM: vmFiles, TRACK_WORKER_EXTRA: MANIFEST.TRACK_WORKER_EXTRA } });
  for (const f of ["js/render/shared/assets.js", "js/track/build-client.js"])
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8").replace(/^const\b/gm, "var"), page, { filename: absSrc(f) });
  const posts = [], workerFetched = [], workers = [];
  page.Worker = class {
    constructor() {
      const me = this;
      const wctx = vm.createContext({ performance, console, URL, setTimeout, clearTimeout,
        fetch: workerPack ? async (u) => { workerFetched.push(String(u)); return workerRefuses(String(u)) ? { ok: false, status: 404 } : diskFetch(true)(u); }
          : async () => ({ ok: false, status: 404 }),
        postMessage: (m) => { const d = structuredClone(m); setTimeout(() => me.onmessage && me.onmessage({ data: d }), 0); } });
      wctx.self = wctx;
      wctx.importScripts = (...files) => {
        for (const f of files) {
          const rel = f.replace(/^https?:\/\/[^/]+\//, "").replace(/\?.*$/, "");
          vm.runInContext(fs.readFileSync(path.join(ROOT, rel), "utf8"), wctx, { filename: absSrc(rel) });
        }
      };
      vm.runInContext(fs.readFileSync(path.join(ROOT, "js/track/build-worker.js"), "utf8"), wctx, { filename: absSrc("js/track/build-worker.js") });
      this.wctx = wctx;
      workers.push(this);
    }
    postMessage(m) { posts.push(m.type); const d = structuredClone(m); if (!seed) delete d.models; setTimeout(() => this.wctx.onmessage({ data: d }), 0); }
    terminate() {}
  };
  // The player's saved team, spliced in the way custom-team.js does it.
  const mine = Object.assign(JSON.parse(JSON.stringify(page.Teams.DEFAULT_CUSTOM)),
    { name: "ZEPHYR RACING", short: "ZEP", color: [0.9, 0.1, 0.5] });
  page.Teams.LIST.push(mine);
  // Bay signs: the real painter needs a canvas, so record what it was handed.
  page.PitSigns = {
    upload(G, t) {
      if (!t.pitSigns) return false;
      t.meshes.pitSigns = G.createMesh({ pos: t.pitSigns.pos, nrm: t.pitSigns.nrm, idx: t.pitSigns.idx });
      t.meshes.pitSignTex = "atlas:" + t.pit.row.boxes.map((b) => b.name).join("|");
      return true;
    },
    free() {},
  };
  return { T, page, posts, workerFetched, workers };
}
// The baked-model ids a circuit's scenery closure names (its per-circuit set).
const circuitIds = (page, id) => page.Assets.modelIds(String(page.TrackScenery[id]));

test("worker world == main-thread world WITH baked models, pit signs and MY TEAM", async () => {
  const { T, page } = pageWithWorker();
  const id = "monza", def = T.LIST.find((d) => d.id === id);
  const resident = await page.Assets.loadModels();
  assert.ok(resident > 20, `premise: the page holds the baked pack (${resident} models)`);
  const a = recorder();
  const tA = T.build(def, { gfx: a.gfx, chunkRibbons: true, retainGraph: false });
  assert.match(String(tA.meshes.pitSignTex), /ZEPHYR RACING/, "premise: the page's own build carries MY TEAM's bay");

  const b = recorder();
  const msg = await page.TrackBuildClient.build(MANIFEST.CIRCUITS.indexOf(id), def,
    { chunkRibbons: true, retainGraph: false }, b.gfx, MANIFEST.sceneryPath(id));
  assert.ok(msg, "the worker answered a world");
  assert.deepEqual([...msg.models].sort(), [...circuitIds(page, id)].sort(), "the worker holds every model this circuit names, by id");
  const tB = await page.TrackBuildClient.replay(msg, def, b.gfx);
  assert.deepEqual(b.log, a.log, "every upload — baked models and the bay-sign mesh included — in order, byte-identical");
  assert.equal(tB.meshes.pitSignTex, tA.meshes.pitSignTex, "the bay signs carry the page's MY TEAM row");
  assert.deepEqual(physics(tB), physics(tA), "the physics arrays match");

  // And the pack is what made the difference: an asset-less build differs.
  const bare = buildContext(null, { quiet: true, instancing: true });
  const c = recorder();
  bare.build(bare.LIST.find((d) => d.id === id), { gfx: c.gfx, chunkRibbons: true, retainGraph: false });
  assert.notDeepEqual(c.log, a.log, "premise: the baked models change the uploads");
});

test("the worker's reply carries the terrain lookup grid as flat typed arrays (perf hunt #3113 F3)", async () => {
  const { T, page } = pageWithWorker();
  const id = "monza", def = T.LIST.find((d) => d.id === id);
  await page.Assets.loadModels();
  const msg = await page.TrackBuildClient.build(MANIFEST.CIRCUITS.indexOf(id), def, { chunkRibbons: true, retainGraph: false }, recorder().gfx, MANIFEST.sceneryPath(id));
  assert.ok(msg, "the worker answered a world");
  // Bug-hunt 6.7 dropped the grid when it was arrays of arrays (structured-cloned
  // element by element); the CSR form transfers, and the page must not rebuild it.
  const grid = msg.track._terrGrid, tp = msg.track.terrainGeo.pos;
  assert.ok(grid, "_terrGrid rides along in the post");
  for (const k of ["start", "list", "lo"]) assert.ok(ArrayBuffer.isView(grid[k]), k + " is a typed array (transferable)");
  assert.equal(grid.geo, msg.track.terrainGeo, "the clone keeps grid.geo === terrainGeo, so terrainGrid() reuses it");
  const y = page.Tracks.terrainY(msg.track, tp[0], tp[2]);
  assert.ok(Number.isFinite(y), "terrainY answers at a terrain vertex");
  assert.equal(msg.track._terrGrid, grid, "the first page-side terrainY did not rebuild the grid");
  console.log("props.list size on " + id + ": " + (msg.track.props && msg.track.props.list ? msg.track.props.list.length : "n/a"));
});

test("a worker holding fewer models than the page answers null (build in steps)", async () => {
  const { T, page } = pageWithWorker({ workerPack: false, seed: false });
  await page.Assets.loadModels();
  const def = T.LIST.find((d) => d.id === "vegas");
  const msg = await page.TrackBuildClient.build(MANIFEST.CIRCUITS.indexOf("vegas"), def, { chunkRibbons: true }, recorder().gfx, MANIFEST.sceneryPath("vegas"));
  assert.equal(msg, null, "a poorer world is refused, not adopted");
});

// #908 + #915: the worker fetches only THIS circuit's models (never the whole
// pack), and the page compares the answer BY ID: a worker that hit its cap
// holding many models — but not the circuit's — must not pass on a count.
test("the worker fetches only the circuit's own models, none at init", async () => {
  const { T, page, workerFetched } = pageWithWorker({ seed: false });
  const id = "monza", def = T.LIST.find((d) => d.id === id);
  await page.Assets.modelsReady(0, String(page.TrackScenery[id]));
  const want = circuitIds(page, id);
  assert.ok(want.length > 0 && want.length < page.Assets.models().length, `premise: ${id} names a strict subset of the pack (${want.length})`);
  assert.equal(await page.TrackBuildClient.spawn(), true);
  assert.deepEqual(workerFetched.filter((u) => /\.ax26|models\//.test(u)), [], "init prefetches no model");
  const msg = await page.TrackBuildClient.build(MANIFEST.CIRCUITS.indexOf(id), def, { chunkRibbons: true, retainGraph: false }, recorder().gfx, MANIFEST.sceneryPath(id));
  assert.ok(msg, "the worker answered a world");
  const man = JSON.parse(fs.readFileSync(path.join(ROOT, "assets/pack/manifest.json"), "utf8"));
  const files = new Set(want.map((m) => man.models[m].file));
  const modelFetches = workerFetched.filter((u) => Object.values(man.models).some((r) => bare(u).endsWith("/" + r.file)));
  assert.ok(modelFetches.length > 0, "premise: the worker fetched its models");
  for (const u of modelFetches) assert.ok([...files].some((f) => bare(u).endsWith("/" + f)), "fetched only this circuit's model: " + u);
  assert.deepEqual([...msg.models].sort(), [...want].sort());
});

// #7885 member 4 (hunt #7387 row 15): the page already fetched and decoded the
// circuit's models (ensureScenery awaits them), so it posts them with the build
// and the worker seeds its Assets instead of fetching every file a second time.
// A rebuild in the same worker posts none: the worker reported holding them.
test("the worker seeds the page's authored and EXTREME tree models and fetches none", async () => {
  const { T, page, workerFetched, workers } = pageWithWorker();
  const man = JSON.parse(fs.readFileSync(path.join(ROOT, "assets/pack/manifest.json"), "utf8"));
  const id = "monza", def = T.LIST.find((d) => d.id === id);
  const pageFetched = [];
  const diskPage = page.fetch;
  page.fetch = (u) => { pageFetched.push(String(u)); return diskPage(u); };
  page.GfxQuality = { detail: () => 2, feature: (name) => name === "treesHi" };
  const source = vm.runInContext("TrackDef", page).scenerySource(def, page.TrackScenery, true);
  await page.Assets.modelsReady(0, source);
  const want = [...circuitIds(page, id), "pine_lod0", "tree_lod0", "palm_lod0", "pine_lod1"];
  const isModel = (u) => Object.values(man.models).some((r) => bare(u).endsWith("/" + r.file));
  assert.equal(pageFetched.filter(isModel).length, want.length, "premise: the page fetched each of the circuit's models once");
  const sent = [];
  const realPost = page.Worker.prototype.postMessage;
  page.Worker.prototype.postMessage = function (m) { if (m.type === "build") sent.push(m.models); return realPost.call(this, m); };
  const idx = MANIFEST.CIRCUITS.indexOf(id), go = () => page.TrackBuildClient.build(idx, def, { chunkRibbons: true, retainGraph: false }, recorder().gfx, MANIFEST.sceneryPath(id));
  const msg = await go();
  assert.ok(msg, "the worker answered a world");
  assert.deepEqual(Object.keys(sent[0] || {}).sort(), [...want].sort(), "the build post carries the page's decoded models");
  assert.deepEqual(workerFetched.filter(isModel), [], "the worker fetched no model file");
  assert.deepEqual([...msg.models].sort(), [...want].sort(), "and still holds every model the circuit names");
  assert.equal(workers.length, 1);
  assert.ok(await go(), "a rebuild answers a world");
  assert.equal(sent[1], null, "a rebuild in the same worker posts no models: it reported holding them");
  assert.deepEqual(workerFetched.filter(isModel), [], "and the worker still fetched none");
});

test("Assets.seedModels takes well-formed decoded records only, never over a resident one", () => {
  const { page } = pageWithWorker();
  const A = page.Assets;
  const rec = () => ({ pos: new Float32Array(9), nrm: new Float32Array(9), col: new Float32Array(9), mat: new Float32Array(3), idx: new Uint16Array(3) });
  const a = rec(), b = rec();
  A.seedModels({ "x-a": a, "x-bad": { pos: [0, 0, 0] }, "x-null": null });
  assert.equal(A.modelSync("x-a"), a);
  assert.equal(A.modelSync("x-bad"), null, "a malformed record is left for the fetch");
  assert.equal(A.modelSync("x-null"), null);
  A.seedModels({ "x-a": b });
  assert.equal(A.modelSync("x-a"), a, "a resident model is not replaced");
  A.seedModels(null);
});

test("a worker missing a tier-selected tree model answers null, whatever its count", async () => {
  const man = JSON.parse(fs.readFileSync(path.join(ROOT, "assets/pack/manifest.json"), "utf8"));
  const id = "monza";
  const treeId = "pine_lod0";
  const { T, page, workers } = pageWithWorker({ seed: false, workerRefuses: (u) => bare(u).endsWith("/" + man.models[treeId].file) });
  const def = T.LIST.find((d) => d.id === id);
  page.GfxQuality = { detail: () => 2, feature: (name) => name === "treesHi" };
  const source = vm.runInContext("TrackDef", page).scenerySource(def, page.TrackScenery, true);
  await page.Assets.modelsReady(0, source);
  const want = page.Assets.modelIds(source);
  assert.ok(want.every((m) => page.Assets.modelSync(m)), "premise: the page holds all of the circuit's models");
  // The worker stopped at its cap with a pile of OTHER circuits' models: more
  // than the page's count, so the old count check (#908) would have passed it.
  assert.equal(await page.TrackBuildClient.spawn(), true);
  const W = workers[0].wctx.Assets, others = Object.keys(man.models).filter((m) => !want.includes(m));
  await Promise.all(others.map((m) => W.model(m)));
  const have = W.models().filter((m) => W.modelSync(m)).length;
  assert.ok(have >= want.length, `premise: the worker's count (${have}) is not below the circuit's (${want.length})`);
  const msg = await page.TrackBuildClient.build(MANIFEST.CIRCUITS.indexOf(id), def, { chunkRibbons: true }, recorder().gfx, MANIFEST.sceneryPath(id));
  assert.equal(msg, null, "the missing id is refused; the page builds in steps");
});

test("a custom circuit never goes to the worker", async () => {
  const { page, posts } = pageWithWorker();
  const msg = await page.TrackBuildClient.build(60, { id: "my-loop", custom: true }, {}, recorder().gfx, null);
  assert.equal(msg, null);
  assert.deepEqual(posts, [], "no init, no build: the round-trip is skipped");
  await tick();
});

// MODEL INSTANCING off (apex26.modelInst "0", build-props.js) is a page-only switch: the worker has no
// localStorage, so it would build an instanced world for a page that asked for a stepped, uninstanced one.
test("a page with MODEL INSTANCING off never goes to the worker", async () => {
  const { page, posts } = pageWithWorker();
  page.localStorage.getItem = (k) => (k === "apex26.buildWorker" ? "1" : k === "apex26.modelInst" ? "0" : null);
  const def = page.Tracks.LIST.find((d) => d.id === "monza");
  const msg = await page.TrackBuildClient.build(MANIFEST.CIRCUITS.indexOf("monza"), def, { chunkRibbons: true }, recorder().gfx, MANIFEST.sceneryPath("monza"));
  assert.equal(msg, null);
  assert.deepEqual(posts, [], "refused before the worker is spawned");
  await tick();
});

// LAB coldBuild (?lab=coldBuild, default OFF): the first build of a circuit may go to the worker too.
// use(inSession) is the one question loadTrackStepped asks; with the lab off it is today's rule.
test("coldBuild is OFF by default, use() keeps the in-session-only rule, and cold(on) flips it for the session", () => {
  const { page } = pageWithWorker();
  page.requestIdleCallback = () => 0;   // cold(true) warms the worker at idle: not under test here
  const C = page.TrackBuildClient;
  assert.equal(C.cold(), false);
  assert.equal(C.use(false), false, "menu prep and cold race entry stay on the paced build");
  assert.equal(C.use(true), true, "an in-session switch still posts");
  assert.equal(C.cold(true), true);
  assert.equal(C.use(false), true, "under the lab the first build posts too");
  assert.equal(C.cold(false), false);
  assert.equal(C.use(false), false);
  const lab = pageWithWorker().page;
  lab.URLSearchParams = URLSearchParams; lab.location.search = "?lab=postSubmit,coldBuild";
  assert.equal(lab.TrackBuildClient.cold(), true, "?lab=coldBuild turns it on, beside other labs");
  page.localStorage.getItem = () => "0";
  assert.equal(C.cold(true), false, "BUILD IN BACKGROUND off wins: no worker, no lab");
});

function smallClient(extra = {}) {
  const ctx = vm.createContext({ URL, performance, setTimeout, clearTimeout, LightTune: LIGHT_TUNE_OFF,
    location: { href: "https://apex.test/index.html" },
    document: { readyState: "complete", querySelectorAll: () => [] },
    localStorage: { getItem: () => "1" }, ApexRoster: { TRACK_VM: ["missing.js"] },
    Log: { info() {}, warn() {} }, TrackSurface: { profile: () => ({}) }, ...extra });
  ctx.window = ctx;
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/track/build-client.js"), "utf8"), ctx, { filename: absSrc("js/track/build-client.js") });
  return ctx.TrackBuildClient;
}

test("single-chunk replay release preserves ownership and errors", async () => {
  const client = smallClient();
  const uploadError = new Error("plain upload failed");
  const releaseError = new Error("chunk release failed");
  for (const row of [
    { name: "empty chunk replacement", expected: ["chunk", "plain", "free chunk", "flush"] },
    { name: "replacement without flush", noFlush: true, expected: ["chunk", "plain", "free chunk"] },
    { name: "replacement release throws", releaseThrows: true, error: releaseError,
      expected: ["chunk", "plain", "free chunk", "free plain"] },
    { name: "failed upload", uploadThrows: true, error: uploadError,
      expected: ["chunk", "plain", "free chunk", "flush"] },
    { name: "failed upload without chunk release", uploadThrows: true, noChunkFree: true, error: uploadError,
      expected: ["chunk", "plain", "free as mesh"] },
    { name: "cleanup release throws", uploadThrows: true, releaseThrows: true, error: uploadError,
      expected: ["chunk", "plain", "free chunk"] },
  ]) {
    const events = [], releaseReceivers = [];
    const chunk = { chunks: row.uploadThrows ? [1] : [] };
    const plain = {};
    const gfx = {
      createChunkedMesh() { events.push("chunk"); return chunk; },
      createMesh() {
        events.push("plain");
        if (row.uploadThrows) throw uploadError;
        return plain;
      },
      freeMesh(handle) {
        events.push(handle === plain ? "free plain" : handle === chunk ? "free as mesh" : "free unknown");
      },
    };
    if (!row.noChunkFree) gfx.freeChunkedMesh = function (handle) {
      events.push(handle === chunk ? "free chunk" : "free unknown chunk");
      releaseReceivers.push(this);
      if (row.releaseThrows) throw releaseError;
    };
    if (!row.noFlush) gfx.flushChunkedOwnership = function () {
      events.push("flush");
      releaseReceivers.push(this);
    };
    const track = { meshes: { props: { __rec: 0 } } };
    const recs = [{ op: "chunked", args: [{}, 6] }];
    if (row.uploadThrows) recs.push({ op: "mesh", args: [{}] });
    const replay = client.replay({ track, recs }, { id: "fixture" }, gfx);
    if (row.error) await assert.rejects(replay, (err) => err === row.error, row.name);
    else assert.equal((await replay).meshes.props, plain, row.name);
    assert.deepEqual(events, row.expected, row.name);
    assert.ok(releaseReceivers.every((receiver) => receiver === gfx), row.name);
  }
});

test("caught worker import failure settles the build, drops the worker and allows a retry", async () => {
  const workers = [];
  class Bridge {
    constructor() {
      workers.push(this);
      const me = this, failImport = workers.length === 1;
      this.ctx = vm.createContext({
        importScripts() { if (failImport) throw new Error("import unavailable"); }, SceneryFestive: FESTIVE_DARK,
        postMessage(data) { queueMicrotask(() => me.onmessage({ data })); },
      });
      this.ctx.self = this.ctx;
      vm.runInContext(fs.readFileSync(path.join(ROOT, "js/track/build-worker.js"), "utf8"), this.ctx, { filename: absSrc("js/track/build-worker.js") });
    }
    postMessage(data) { void this.ctx.onmessage({ data }); }
    terminate() { this.terminated = true; }
  }
  const c = smallClient({ Worker: Bridge });
  const build = c.build(0, { id: "monza" }, {}, {}, null);
  assert.equal(c.busy(), true);
  // Let the actual worker's caught, unsequenced error reach the page. Checking
  // settlement before awaiting keeps this regression from hanging the suite.
  let settled = false;
  build.then(() => { settled = true; });
  await tick();
  assert.equal(settled, true, "initialization error must release the main-thread fallback");
  assert.equal(await build, null);
  assert.equal(c.busy(), false);
  assert.equal(workers[0].terminated, true);
  assert.equal(await c.spawn(), true, "a later request can initialize a fresh worker");
  workers[0].onerror({ message: "late old error" });
  assert.equal(workers[1].terminated, undefined, "an obsolete worker cannot drop its replacement");
});

test("synchronous init post failure and unreadable replies also settle readiness", async () => {
  for (const failure of ["post", "decode"]) {
    let worker;
    const c = smallClient({ Worker: class {
      constructor() { worker = this; }
      postMessage() {
        if (failure === "post") throw new Error("post refused");
        queueMicrotask(() => this.onmessageerror());
      }
      terminate() { this.terminated = true; }
    } });
    assert.equal(await c.build(0, { id: "monza" }, {}, {}, null), null);
    assert.equal(c.busy(), false);
    assert.equal(worker.terminated, true);
  }
});

test("build postMessage failure clears pending timers, falls back and permits a later request", async () => {
  const workers = [], timers = new Map();
  let nextTimer = 0;
  const c = smallClient({
    setTimeout(fn, ms) { const id = ++nextTimer; timers.set(id, ms); return id; },
    clearTimeout(id) { timers.delete(id); },
    Worker: class {
      constructor() { workers.push(this); }
      postMessage(data) {
        if (data.type === "init") queueMicrotask(() => this.onmessage({ data: { type: "ready" } }));
        else if (workers.length === 1) throw new Error("DataCloneError: build refused");
        else queueMicrotask(() => this.onmessage({ data: { type: "built", seq: data.seq, id: data.id } }));
      }
      terminate() { this.terminated = true; }
    },
  });
  assert.equal(await c.build(0, { id: "monza" }, {}, {}, null), null, "send failure uses the stepped fallback");
  assert.equal(c.busy(), false);
  assert.equal(timers.size, 0, "both initialization and answer timers are disposed");
  assert.equal(workers[0].terminated, true);
  const answer = await c.build(0, { id: "monza" }, {}, {}, null);
  assert.equal(answer.type, "built", "later request uses a fresh worker");
  assert.equal(workers.length, 2);
  assert.equal(c.busy(), false);
  assert.deepEqual([...timers.values()], [60000], "only the idle stop is left (#15623 T9)");
  workers[0].onmessage({ data: { type: "built", seq: 1 } });
  workers[0].onerror({ message: "late failed worker error" });
  assert.equal(workers[1].terminated, undefined, "old worker events cannot disturb the replacement");
});

for (const failure of ["fallback", "surface", null]) {
  test(`replay owns fallback resources through reconstruction (${failure || "success"})`, async () => {
    const made = [], freed = [];
    const c = smallClient({ TrackSurface: { profile() {
      if (failure === "surface") throw new Error("surface allocation");
      return {};
    } } });
    const make = (kind) => { const h = { kind, chunks: kind === "chunked" ? [] : undefined }; made.push(h); return h; };
    let meshes = 0;
    const gfx = {
      createMesh() { if (++meshes === 2 && failure === "fallback") throw new Error("fallback allocation"); return make("mesh"); },
      createChunkedMesh: () => make("chunked"),
      freeMesh: (h) => freed.push(h), freeChunkedMesh: (h) => freed.push(h),
    };
    const msg = { track: { meshes: { props: { __rec: 0 }, roadChunked: { __rec: 1, chunks: [1] } }, buildProfile: [] },
      recs: [{ op: "mesh", args: [{}] }, { op: "chunked", args: [{}] }], ms: 1 };
    if (failure) {
      await assert.rejects(c.replay(msg, { id: "monza" }, gfx), new RegExp(failure + " allocation"));
      assert.deepEqual(new Set(freed), new Set(made), "all earlier and replacement handles are freed");
      assert.equal(freed.length, made.length, "each handle is freed exactly once");
    } else {
      const t = await c.replay(msg, { id: "monza" }, gfx);
      assert.deepEqual(freed, [made[1]], "only the replaced empty chunk is released on success");
      assert.equal(t.meshes.road, made[2]);
      assert.equal(t.meshes.props, made[0]);
      assert.equal(t.meshes.roadChunked, null);
    }
  });
}


for (const stage of ["circuit", "scenery"]) {
  test(`a build canceled during a ${stage} retry skips downstream loads`, async () => {
    const loads = [];
    let retry;
    const w = spawnWorker({ importScripts(_ctx, url) {
      if (!retry) throw Object.assign(new Error("offline"), { name: "NetworkError" });
      if (url.startsWith("scenery.js") && stage === "circuit") loads.push("scenery");
    } });
    w.ctx.setTimeout = fn => { retry = fn; };
    w.ctx.Tracks = {
      LIST: [{ id: "spa" }], circuitPayloadResident: () => stage !== "circuit" || !!retry,
      fullRaw: () => null,
    };
    w.ctx.Assets = { seedModels() { loads.push("seed"); }, modelsReady() { loads.push("models"); } };
    const pending = w.send({ type: "build", seq: 1, idx: 0, id: "spa", checkLive: true,
      circuit: "circuit.js", scenery: "scenery.js", models: {} });
    await tick();
    assert.equal(typeof retry, "function");
    await w.send({ type: "buildPermit", seq: 1, live: false });
    retry();
    await pending;
    assert.deepEqual(w.posted, []);
    assert.deepEqual(loads, []);
  });
}

test("opt-in liveness cancels obsolete init/model waits without canceling independent owners", async () => {
  let bridge;
  const gates = new Map(), built = [], posts = [];
  class Bridge {
    constructor() {
      bridge = this;
      const me = this;
      this.ctx = vm.createContext({ performance, importScripts() {},
        // This harness loads no scripts. The worker still types posted channels
        // through TrackGeoBuffers, which a real init gets from TRACK_VM.
        TrackGeoBuffers: { typedRibbon() {} }, SceneryFestive: FESTIVE_DARK,
        Tracks: { LIST: ["a", "b", "c"].map(id => ({ id })), circuitPayloadResident: () => true,
          build(def) { built.push(def.id); return {}; } },
        Assets: { modelsReady() { return new Promise(resolve => gates.set(me.currentId, resolve)); } },
        postMessage(data) { queueMicrotask(() => me.onmessage({ data })); },
      });
      this.ctx.self = this.ctx;
      vm.runInContext(fs.readFileSync(path.join(ROOT, "js/track/build-worker.js"), "utf8"), this.ctx);
    }
    postMessage(data) {
      posts.push(data);
      if (data.type === "init") { this.init = data; return; }
      this.currentId = data.id;
      this.ctx.onmessage({ data });
    }
    ready() { return this.ctx.onmessage({ data: this.init }); }
    terminate() { this.terminated = true; }
  }
  const client = smallClient({ Worker: Bridge });
  let owner = "a";
  const request = (id, live) => client.build(["a", "b", "c"].indexOf(id), { id }, {}, {}, null, live);
  const a = request("a", () => owner === "a");
  owner = "b"; const b = request("b", () => owner === "b");
  owner = "c"; const cLive = () => owner === "c";
  const c = request("c", cLive), duplicateC = request("c", cLive);
  await bridge.ready(); await tick();
  assert.equal(await a, null); assert.equal(await b, null);
  assert.deepEqual(posts.filter(p => p.type === "build").map(p => p.id), ["c"], "obsolete requests never post after init");
  gates.get("c")(); assert.equal((await c).id, "c");
  assert.equal((await duplicateC).id, "c", "same owner/key callers share the request");
  assert.deepEqual(built, ["c"]);
  owner = "a"; const stale = request("a", () => owner === "a"); await tick();
  owner = "b"; const current = request("b", () => owner === "b"); await tick();
  assert.equal(await stale, null);
  gates.get("a")(); gates.get("b")();
  assert.equal((await current).id, "b");
  assert.deepEqual(built, ["c", "b"], "canceled model wait does not build");
  owner = "a"; const backedOut = request("a", () => owner === "a"); await tick();
  owner = "none"; gates.get("a")();
  assert.equal(await backedOut, null, "post-readiness permit refuses a caller that backed out without a newer request");
  const independent = ["a", "b", "c"].map(id => request(id)); await tick();
  gates.get("b")(); gates.get("c")(); gates.get("a")();
  assert.deepEqual((await Promise.all(independent)).map(m => m.id), ["a", "b", "c"]);
  assert.equal(client.busy(), false); assert.equal(bridge.terminated, undefined);
});


test("a rejected liveness permit send settles its owner and permits worker recovery", async () => {
  const workers = [];
  class Bridge {
    constructor() { workers.push(this); }
    postMessage(data) {
      if (data.type === "init") queueMicrotask(() => this.onmessage({ data: { type: "ready" } }));
      if (data.type === "build") {
        queueMicrotask(() => this.onmessage({ data: workers.length === 1
          ? { type: "buildReady", seq: data.seq }
          : { type: "built", seq: data.seq, id: data.id, models: [] } }));
      }
      if (data.type === "buildPermit") throw new Error("permit transport rejected");
    }
    terminate() { this.terminated = true; }
  }
  const c = smallClient({ Worker: Bridge });
  assert.equal(await c.build(0, { id: "a" }, {}, {}, null, () => true), null);
  assert.equal(c.busy(), false); assert.equal(workers[0].terminated, true);
  const fresh = c.build(0, { id: "b" }, {}, {}, null, () => true);
  workers[0].onmessage({ data: { type: "buildReady", seq: 1 } });
  assert.equal((await fresh).id, "b");
  assert.equal(workers[1].terminated, undefined, "retired worker cannot affect replacement permits");
});


test("a ready result cannot post an old request to a same-turn replacement worker", async () => {
  const workers = [], posts = [];
  class Bridge {
    constructor() { workers.push(this); }
    postMessage(data) {
      posts.push({ worker: this, data });
      if (data.type === "build") queueMicrotask(() => this.onmessage({ data: { type: "built", seq: data.seq, id: data.id, models: [] } }));
    }
    terminate() { this.terminated = true; }
  }
  const c = smallClient({ Worker: Bridge });
  const old = c.build(0, { id: "old" }, {}, {}, null);
  workers[0].onmessage({ data: { type: "ready" } });
  c.set(false); c.set(true); // retire and replace before the old await continuation
  const fresh = c.build(1, { id: "fresh" }, {}, {}, null);
  await tick();
  assert.equal(await old, null);
  assert.equal(posts.filter(p => p.data.type === "build").length, 0, "replacement must finish its own init first");
  workers[1].onmessage({ data: { type: "ready" } });
  assert.equal((await fresh).id, "fresh");
  assert.deepEqual(posts.filter(p => p.data.type === "build").map(p => p.data.id), ["fresh"]);
  assert.equal(c.busy(), false);
});

test("partial import retry evaluates the successful const prefix once", async () => {
  const attempts = [];
  const w = spawnWorker({ importScripts(ctx, ...urls) {
    for (const url of urls) {
      attempts.push(url);
      if (url.includes("second") && !url.includes("retry=")) throw Object.assign(new Error("503"), { name: "NetworkError" });
      vm.runInContext(url.includes("first") ? "const alreadyLoaded = 1" : "const recovered = 2", ctx, { filename: "vm-import:fixture" });
    }
  } });
  await w.send({ type: "init", files: ["first.js", "second.js"] });
  assert.equal(w.posted.at(-1).type, "ready");
  assert.deepEqual(attempts, ["first.js", "second.js", "second.js?retry=1"]);
});

test("import evaluation errors are terminal without reexecuting a changed global", async () => {
  for (const name of ["SyntaxError", "Error"]) {
    let calls = 0;
    const w = spawnWorker({ importScripts(ctx) { calls++; vm.runInContext("const changed = 1", ctx); throw Object.assign(new Error("evaluation failed"), { name }); } });
    await w.send({ type: "init", files: ["bad.js"] });
    assert.equal(w.posted.at(-1).type, "error");
    assert.equal(calls, 1);
  }
});

test("worker prepares immutable TLX buffers after build and transfers raw fallback inputs once", async () => {
  const w = spawnWorker();
  await w.send({ type: "init", files: ["js/track/scenery/festive-lights.js", "js/track/scenery/geo-buffers.js", "js/render/shared/frustum.js", "js/render/shared/chunk-bins.js", "js/render/three/tlx-util.js", "js/render/three/tlx-chunked.js"] });
  const config = w.ctx.TLXShaders.chunkPrepareConfig(true);
  // Real worker protocol; isolate the sealed-record boundary from track generation.
  vm.runInContext(`
    const geometry = {pos: new Float64Array([71.9999999,0,0,71.9999999,1,0,71.9999999,0,1]), idx: new Uint32Array(6000)};
    for (let i=0; i<6000; i++) geometry.idx[i]=i%3;
    self.Tracks = { LIST:[{id:"fixture"}], build(def,opts) {
      const token=opts.gfx.createChunkedMesh(geometry,72);
      return {meshes:{props:token},buildProfile:[{n:"props",k:"geo",ms:80},{n:"props",k:"up",ms:20}]};
    }};
  `, w.ctx);
  await w.send({ type: "build", seq: 71, idx: 0, id: "fixture", opts: {}, prepare: config });
  const msg = w.posted.at(-1);
  assert.equal(msg.type, "built", msg.message);
  assert.equal(msg.seq, 71);
  const { prepared, args } = msg.recs[0];
  assert.equal(prepared.attributes.position.array[0], 72, "F32 conversion precedes binning");
  assert.equal(prepared.lampCells[0].gx, 1025, "rounded positions choose the positive neighbour cell");
  assert.equal(args[0].pos[0], 71.9999999, "raw doubles remain available for a config change or old receiver");
  assert.ok(msg.prepareMs >= 0);
  assert.equal(w.transferred.at(-1), 5, "raw and prepared storage transfer once each; absent channels share their zero buffer");
  assert.equal(vm.runInContext("geometry.pos.byteLength", w.ctx), 0, "transfer releases the worker's raw ownership");
});

test("worker profile summary counts elapsed worker CPU once and records main replay CPU", async () => {
  let clock = 0;
  const c = smallClient({ performance: { now: () => clock }, PitSigns: { upload() { clock += 7; } } });
  const msg = { track: { meshes: { props: { __rec: 0 } }, buildProfile: [{n:"props",k:"geo",ms:80},{n:"props",k:"up",ms:20}] },
    recs: [{ op: "mesh", args: [{}] }], ms: 100, prepareMs: 25 };
  const track = await c.replay(msg, { id: "fixture" }, { createMesh() { clock += 13; return {}; } });
  const src = fs.readFileSync(path.join(ROOT,"tools/gfx/gpu-game-check.mjs"),"utf8");
  const start = src.indexOf("    const p = window.__apex && window.__apex.buildProfile"), end = src.indexOf('  }), 20000, "build-profile");', start);
  const summarize = new Function("window", src.slice(start,end));
  const summary = summarize({__apex:{buildProfile:()=>track.buildProfile}});
  assert.equal(summary.workerCpuMs,125);
  assert.equal(summary.workerPrepareMs,25);
  assert.equal(summary.mainCpuMs,20);
  assert.equal(summary.totalMs,145,"worker detail rows must not duplicate worker elapsed");
  assert.equal(summary.upMs,20,"main finalize CPU includes uploads and sign/surface finish");
  assert.equal(summary.gpuWaitMs,null,"replay call duration is not GPU wait");
  const main = summarize({__apex:{buildProfile:()=>[{n:"props",k:"geo",ms:80},{n:"props",k:"up",ms:20}]}});
  assert.equal(main.totalMs,100); assert.equal(main.geoShare,0.8);
  const legacy = summarize({__apex:{buildProfile:()=>[{n:"props",k:"geo",ms:80},{n:"props",k:"up",ms:20},{n:"worker",k:"off",ms:100}]}});
  assert.equal(legacy.totalMs,100); assert.equal(legacy.mainCpuMs,null);
});

test("worker preparation admits Monaco-sized props ahead of earlier terrain within its cumulative budget",async()=>{
  const w=spawnWorker();
  await w.send({type:"init",files:["js/track/scenery/festive-lights.js","js/track/scenery/geo-buffers.js","js/render/shared/frustum.js","js/render/shared/chunk-bins.js","js/render/three/tlx-util.js","js/render/three/tlx-chunked.js"]});
  vm.runInContext(`
    self.Tracks={LIST:[{id:"fixture"}],build(def,opts){
      const mesh=(vertices,indices)=>opts.gfx.createChunkedMesh({pos:new Float32Array(vertices*3),idx:new Uint32Array(indices)},72);
      return {meshes:{terrain:mesh(100000,140001),props:mesh(334708,538128),glass:mesh(1000,3000)},buildProfile:[]};
    }};
  `,w.ctx);
  await w.send({type:"build",seq:72,idx:0,id:"fixture",opts:{},prepare:w.ctx.TLXShaders.chunkPrepareConfig(true)});
  const msg=w.posted.at(-1);
  assert.equal(msg.type,"built",msg.message);
  assert.deepEqual(msg.recs.map(r=>r.args[0].pos.length),[300000,1004124,3000],"record/replay order stays unchanged");
  assert.equal(msg.recs[0].prepared,undefined,"earlier terrain uses the cooperative fallback");
  assert.ok(msg.recs[1].prepared,"actual Monaco-sized largest props record receives worker CPU preparation");
  assert.ok(msg.recs[2].prepared,"small records can use the remaining budget");
  assert.ok(msg.preparationBytes<=64*1048576,"admission remains bounded across the complete reply");
});

// Fence pick: this file is the existing worker VM for OWNED build-worker.js.
// No open PR touches it, and it is not on a sibling lane's list.
test("two overlapping builds import one scenery file once", async () => {
  const seen = [];
  const w = spawnWorker({
    importScripts(_ctx, ...files) {
      for (const f of files) if (String(f).indexOf("circuits/scenery/") >= 0) seen.push(String(f));
    },
  });
  const scenery = "http://x/js/circuits/scenery/okayama.js?v=1";
  const msg = (seq) => ({ type: "build", seq, idx: 0, id: "okayama", scenery });
  await Promise.all([w.send(msg(1)), w.send(msg(2))]);
  assert.equal(w.posted.length, 2, "both builds answered");
  assert.equal(seen.length, 1, "overlapping builds share one scenery import, saw " + seen.length);
});

test("transferables reads a plain number array once and still transfers nested buffers", () => {
  let indexReads = 0;
  const numeric = (k) => {
    if (typeof k !== "string" || !k.length) return false;
    for (let i = 0; i < k.length; i++) {
      const c = k.charCodeAt(i);
      if (c < 48 || c > 57) return false;
    }
    return true;
  };
  const nums = new Proxy([1, 2, 3, 4, 5, 6, 7, 8], {
    get(target, key, receiver) {
      if (numeric(key)) indexReads++;
      return Reflect.get(target, key, receiver);
    },
  });
  const made = vm.runInContext("(() => { const buried = new ArrayBuffer(32); const view = new Float64Array(buried); view[0] = 4; return { buried, view }; })()", worker.ctx);
  const buried = made.buried;
  const view = made.view;
  const list = worker.ctx.transferables({
    nums,
    recs: [{ op: "mesh", args: [{ pos: view }] }],
  });
  let buriedHit = false;
  for (let i = 0; i < list.length; i++) if (list[i] === buried) buriedHit = true;
  assert.equal(buriedHit, true, "a typed array nested in a record list still transfers");
  assert.equal(indexReads, 1, "a plain number array is probed at [0], not walked element by element");
});

test("a built circuit transfers the same buffers after number arrays are left unwalked", async () => {
  const w = spawnWorker();
  const oracle = vm.runInContext(`(function (root) {
    const out = new Set(), seen = new Set(), stack = [root];
    while (stack.length) {
      const o = stack.pop();
      if (!o || typeof o !== "object" || seen.has(o)) continue;
      seen.add(o);
      if (ArrayBuffer.isView(o)) { if (o.buffer instanceof ArrayBuffer) out.add(o.buffer); continue; }
      if (o instanceof ArrayBuffer) { out.add(o); continue; }
      for (const k in o) stack.push(o[k]);
    }
    return out;
  })`, w.ctx);
  let msg = null, listed = null;
  const prev = w.ctx.postMessage;
  w.ctx.postMessage = (m, t) => {
    if (m && m.type === "built") { msg = m; listed = t || []; }
    prev(m, t);
  };
  await w.send({ type: "init", files: vmFiles.map((f) => "http://x/" + f + "?v=1") });
  const id = "okayama";
  await w.send({
    type: "build", seq: 7, idx: MANIFEST.CIRCUITS.indexOf(id), id,
    opts: { chunkRibbons: true, retainGraph: false },
    scenery: "http://x/" + MANIFEST.sceneryPath(id) + "?v=1",
  });
  assert.equal(msg && msg.type, "built", msg && msg.message);
  const expect = oracle(msg);
  assert.equal(listed.length, expect.size, "transfer list length");
  for (const b of listed) assert.ok(expect.has(b), "posted buffer is reachable by a full walk");
  const again = w.ctx.transferables(msg);
  assert.equal(again.length, expect.size);
  for (const b of again) assert.ok(expect.has(b));
});

// ONE CIRCUIT PER BUILD (#7918 m8, #7492 P6): the worker inits with the picker stubs, never every
// js/circuits/ file, and each build posts its own circuit's URL — the world stays byte-identical.
test("the worker inits without the circuit files and builds 3 circuits byte-identical from one file each", async () => {
  const { T, page } = pageWithWorker();
  await page.Assets.loadModels();   // the page holds the pack, as a player's does (the worker's answer is refused otherwise)
  const init = [];
  const Real = page.Worker;
  page.Worker = class extends Real { postMessage(m) { if (m.type === "init") init.push(...m.files); super.postMessage(m); } };
  for (const id of ["monza", "vegas", "spa"]) {
    const def = T.LIST.find((d) => d.id === id);
    const a = recorder(), tA = T.build(def, { gfx: a.gfx, chunkRibbons: true, retainGraph: false });
    const b = recorder();
    const msg = await page.TrackBuildClient.build(MANIFEST.CIRCUITS.indexOf(id), def, { chunkRibbons: true, retainGraph: false }, b.gfx, MANIFEST.sceneryPath(id));
    assert.ok(msg, id + ": the worker answered a world");
    const tB = await page.TrackBuildClient.replay(msg, def, b.gfx);
    assert.deepEqual(b.log, a.log, id + ": every upload, in order, byte-identical");
    assert.deepEqual(physics(tB), physics(tA), id + ": the physics arrays match");
  }
  const rel = init.map((u) => u.replace(/^https?:\/\/[^/]+\//, "").replace(/\?.*$/, ""));
  assert.deepEqual(rel.filter((f) => f.startsWith("js/circuits/")), [], "no circuit file at init");
  assert.equal(rel.filter((f) => f === "js/track/circuit-meta.js").length, 1, "the picker stubs stand in for them, once");
});

test("a meta-only worker previews a circuit from its one posted file", async () => {
  const w = spawnWorker();
  await w.send(metaInit());
  w.imports.length = 0;
  const idx = MANIFEST.CIRCUITS.indexOf("suzuka");
  assert.ok(vm.runInContext("Tracks", w.ctx).LIST[idx]._metaOnly, "premise: the worker holds a stub");
  const circuit = "http://x/" + MANIFEST.circuitPath("suzuka") + "?v=1";
  await w.send({ type: "preview", seq: 7, idx: String(idx), id: "suzuka", circuit,
    scenery: "http://x/" + MANIFEST.sceneryPath("suzuka") + "?v=1" });
  assert.deepEqual(w.imports, [circuit], "preview hydrates the circuit but ignores scenery");
  const msg = w.posted.at(-1);
  assert.equal(msg.type, "preview", msg.message);
  assert.ok(msg.track && msg.track.n > 100, "the hydrated def answers a centreline");
  const def = Tracks.LIST.find((d) => d.id === "suzuka"), cl = Tracks.buildCenterline(def, { line: false, banking: false });
  assert.equal(msg.track.total, cl.total, "the same centreline as the page's full def");
});

// #8426 review follow-up (#7918 m8): the three nits, each pinned.
const metaInit = () => {
  const meta = vmFiles.filter((f) => !f.startsWith("js/circuits/"));
  meta.splice(vmFiles.findIndex((f) => f.startsWith("js/circuits/")), 0, "js/track/circuit-meta.js");
  return { type: "init", files: meta.map((f) => "http://x/" + f + "?v=1") };
};
const okayamaBuild = (seq, circuitId = "okayama") => ({
  type: "build", seq, idx: MANIFEST.CIRCUITS.indexOf("okayama"), id: "okayama",
  opts: { chunkRibbons: true, retainGraph: false },
  scenery: "http://x/" + MANIFEST.sceneryPath("okayama") + "?v=1",
  circuit: circuitId ? "http://x/" + MANIFEST.circuitPath(circuitId) + "?v=1" : undefined,
});

test("worker build and preview keep their error replies and import order for invalid circuit requests", async () => {
  const idx = MANIFEST.CIRCUITS.indexOf("okayama");
  const cases = [
    { idx, id: "monza", message: `worker track list differs at ${idx} (okayama != monza)` },
    { idx: undefined, id: "okayama", message: "worker track list differs at undefined (undefined != okayama)" },
  ];
  let seq = 30;
  for (const { message, ...request } of cases) {
    for (const type of ["build", "preview"]) {
      const w = spawnWorker();
      await w.send(metaInit());
      w.imports.length = 0;
      w.posted.length = 0;
      const m = { ...okayamaBuild(seq++), ...request, type };
      await w.send(m);
      assert.deepEqual(w.imports, type === "build" ? [m.scenery] : [], "a bad index/id never imports its circuit");
      assert.deepEqual(w.posted, [{ type: "error", seq: m.seq, message }]);
    }
  }
});

test("F2: a circuit file that pushes no path for the id answers a loud error, never a stub-def world", async () => {
  const w = spawnWorker();
  await w.send(metaInit());
  w.imports.length = 0;
  const m = okayamaBuild(1, "monza");   // the wrong file: it pushes monza, not okayama
  await w.send(m);
  assert.deepEqual(w.imports, [m.circuit], "failed circuit hydration stops the build before scenery");
  const msg = w.posted.at(-1);
  assert.equal(msg.type, "error", "no built world from a stub def");
  assert.equal(msg.message, "circuit file pushed no path for okayama");
  assert.ok(vm.runInContext("Tracks", w.ctx).LIST[MANIFEST.CIRCUITS.indexOf("okayama")]._metaOnly, "the stub was not half-hydrated");
});

test("F2: a build that posts no circuit file to a meta-only worker answers an error while preview returns null", async () => {
  const w = spawnWorker();
  await w.send(metaInit());
  w.imports.length = 0;
  const m = okayamaBuild(2, null);
  await w.send(m);
  assert.deepEqual(w.posted.at(-1), { type: "error", seq: 2,
    message: "worker holds only the picker stub for okayama (no circuit file posted)" });
  assert.deepEqual(w.imports, [m.scenery]);
  w.imports.length = 0;
  await w.send({ ...m, type: "preview", seq: 3 });
  assert.deepEqual(w.posted.at(-1), { type: "preview", seq: 3, id: "okayama", track: null });
  assert.deepEqual(w.imports, []);
});

test("F3: a custom (designer) def posts no circuit URL, even when its id shadows a shipped circuit", async () => {
  for (const def of [{ id: "my-loop", custom: true }, { id: "monza", custom: true, path: { pts: [[0, 0], [1, 0], [1, 1]] } }]) {
    const { page, posts } = pageWithWorker();
    page.Tracks.LIST.push(def);
    assert.equal(await page.TrackBuildClient.build(page.Tracks.LIST.length - 1, def, {}, recorder().gfx, null), null);
    assert.equal(await page.TrackBuildClient.previewMap(def), false);
    assert.deepEqual(posts, [], def.id + ": no init, no build, no preview reaches the worker");
    await tick();
  }
  // Positive control: the same fixture DOES post a shipped def, with its circuit file.
  const { page } = pageWithWorker(), sent = [];
  const Real = page.Worker;
  page.Worker = class extends Real { postMessage(m) { if (m.type === "preview") sent.push(m.circuit); super.postMessage(m); } };
  const monza = page.Tracks.LIST.find((d) => d.id === "monza");
  await page.TrackBuildClient.previewMap(monza);
  assert.equal(sent.length, 1, "the fixture reaches the worker: one preview, with its circuit file");
  assert.equal(sent[0].replace(/^https?:\/\/[^/]+\//, "").replace(/\?.*$/, ""), MANIFEST.circuitPath("monza"));
});

test("F4: two builds of one circuit share one import and one hydrate, and answer in post order", async () => {
  const circuitFile = MANIFEST.circuitPath("okayama");
  let imports = 0, hydrates = 0, lookups = 0;
  const w = spawnWorker({
    importScripts(ctx, ...files) {
      for (const f of files) {
        const rel = f.replace(/^https?:\/\/[^/]+\//, "").replace(/\?.*$/, "");
        if (rel === circuitFile) imports++;
        vm.runInContext(fs.readFileSync(path.join(ROOT, rel), "utf8"), ctx, { filename: absSrc(rel) });
      }
    },
  });
  await w.send(metaInit());
  const T = vm.runInContext("Tracks", w.ctx), real = T.hydrate;
  T.hydrate = (d) => { hydrates++; return real(d); };
  const realRaw = T.fullRaw;   // #10626 R2: the worker finds the pushed def through the shared lookup
  T.fullRaw = (id, defs) => { lookups++; return realRaw(id, defs); };
  w.posted.length = 0;
  w.imports.length = 0;
  const m = okayamaBuild(11);
  await Promise.all([w.send(m), w.send(okayamaBuild(12))]);
  assert.deepEqual(w.imports, [m.circuit, m.scenery], "build hydrates the circuit before importing scenery");
  assert.deepEqual(w.posted.map((m) => m.type + ":" + m.seq), ["built:11", "built:12"], w.posted.map((m) => m.message).join(" "));
  assert.equal(imports, 1, "one import of the circuit file");
  assert.equal(hydrates, 1, "one hydrate of the stub");
  assert.equal(lookups, 1, "one Tracks.fullRaw lookup for the shared flight");
  assert.equal(w.posted[0].recs.length, w.posted[1].recs.length, "both builds saw the same hydrated def");
});

test("F2: a circuit-file NetworkError past the retries is not memoised; the next build fetches and hydrates", async () => {
  const circuitFile = MANIFEST.circuitPath("okayama");
  let down = true, attempts = 0;
  const w = spawnWorker({
    importScripts(ctx, ...files) {
      for (const f of files) {
        const rel = f.replace(/^https?:\/\/[^/]+\//, "").replace(/\?.*$/, "");
        if (rel === circuitFile && (attempts++, down)) { const e = new Error("offline"); e.name = "NetworkError"; throw e; }
        vm.runInContext(fs.readFileSync(path.join(ROOT, rel), "utf8"), ctx, { filename: absSrc(rel) });
      }
    },
  });
  await w.send(metaInit());
  await w.send(okayamaBuild(21));
  assert.equal(w.posted.at(-1).type, "error", "the network failure answers an error");
  const tried = attempts;
  down = false;
  await w.send(okayamaBuild(22));
  assert.ok(attempts > tried, "the second build fetched the circuit file again");
  assert.equal(w.posted.at(-1).type, "built", w.posted.at(-1).message);
});

test("a built reply after the caller went not-live settles null without a 'build worker failed' warning (#9056)", async () => {
  const warns = [], workers = [];
  class Bridge {
    constructor() { workers.push(this); }
    postMessage(data) {
      if (data.type === "init") queueMicrotask(() => this.onmessage({ data: { type: "ready" } }));
      if (data.type === "build") queueMicrotask(() => this.onmessage({ data: { type: "buildReady", seq: data.seq } }));
      if (data.type === "buildPermit" && data.live) this.permitted = data.seq;
    }
    terminate() { this.terminated = true; }
  }
  const c = smallClient({ Worker: Bridge, Log: { info() {}, warn: (_c, m) => warns.push(m) } });
  let live = true;
  const p = c.build(0, { id: "a" }, {}, {}, null, () => live);
  while (workers[0]?.permitted == null) await new Promise((r) => setTimeout(r, 0));
  live = false;   // the caller moved on while the worker was building
  workers[0].onmessage({ data: { type: "built", seq: workers[0].permitted, id: "a", models: [] } });
  assert.equal(await p, null, "a not-live caller gets no message");
  assert.deepEqual(warns.filter((m) => /failed/.test(m)), [], "no false failure warning");
  assert.equal(c.busy(), false);
});

test("a props/glass upload the backend failed (chunks:[]) is replayed as a plain mesh (#9056)", async () => {
  const def = Tracks.LIST.find((d) => d.id === "monza");
  worker.posted.length = 0;
  await worker.send({ type: "build", seq: 41, idx: MANIFEST.CIRCUITS.indexOf("monza"), id: "monza", opts: { retainGraph: false } });
  const msg = worker.posted[0];
  const failed = recorder(), freed = [];
  failed.gfx.createChunkedMesh = () => ({ kind: "empty", chunks: [] });
  failed.gfx.freeChunkedMesh = (h) => freed.push(h);
  const t = await main.TrackBuildClient.replay(msg, def, failed.gfx);
  assert.equal(t.meshes.props.kind, "mesh", "props falls back to one plain mesh");
  assert.equal(t.meshes.glass.kind, "mesh", "glass falls back to one plain mesh");
  assert.ok(freed.length >= 2 && freed.every((h) => h.kind === "empty"), "the empty chunk handles are released");
});
