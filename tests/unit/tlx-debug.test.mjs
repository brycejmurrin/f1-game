/* tlx-debug.test.mjs — TLXDebug (js/render/three/tlx-debug.js, carved from tlx.js in #6821): pins the __tlx surface
 * (Object.keys, in order), that it reads the TLX.create closure LIVE through the scope bag tlx.js builds, and that
 * every *State() read is JSON data (#7451). */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath, pathToFileURL } from "node:url";
import { installThreeGlobals } from "../helpers/fake-webgl2.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";


const rd = (p) => fs.readFileSync(new URL("../../" + p, import.meta.url), "utf8");
const DBG = "js/render/three/tlx-debug.js";
const TD = new Function("localStorage", `${rd(DBG)}\nreturn TLXDebug;`)({ store: {}, setItem(k, v) { this.store[k] = v; }, removeItem(k) { delete this.store[k]; } });

const KEYS = ["renderer", "THREE", "TSL", "lit", "shadow", "sky", "fx", "post", "postState", "fxState", "clearFxState", "skyState",
  "chunkState", "postSubmit", "roadSplit", "geoCensus", "meshState", "coState", "lumaDbg", "envState", "envFailStack", "viz",
  "ctxLost", "swRaceShed", "backendState", "materialCacheSize", "matKeyOf", "memState", "shader"];

/** A scope where every name tlx.js hands over exists; `vals` overrides, reads are live (a getter per name). */
function scope(vals = {}) {
  const names = [...new Set(rd(DBG).match(/\bS\.([A-Za-z_$][\w$]*)/g).map((s) => s.slice(2)))];
  const S = {};
  for (const n of names) Object.defineProperty(S, n, { get: () => (n in vals ? vals[n] : undefined), set: (v) => { vals[n] = v; }, enumerable: true });
  return { S, vals };
}

test("the __tlx surface keeps its keys and their order", () => {
  assert.deepEqual(Object.keys(TD.create(scope().S)), KEYS);
  assert.deepEqual(Object.keys(TD), ["create", "timePasses"]);
  assert.ok(Object.isFrozen(TD));
});

test("every scope name tlx-debug reads is provided by tlx.js's _dbgScope", () => {
  const used = new Set(rd(DBG).match(/\bS\.([A-Za-z_$][\w$]*)/g).map((s) => s.slice(2)));
  const bag = rd("js/render/three/tlx.js").split("const _dbgScope = Object.defineProperties({}, {")[1].split("\n      });")[0];
  const given = new Set([...bag.matchAll(/(?:^|[ ,])([A-Za-z_$][\w$]*): \{ get:/g)].map((m) => m[1]));
  assert.deepEqual([...used].filter((n) => !given.has(n)), [], "names used but not handed over");
  assert.deepEqual([...given].filter((n) => !used.has(n)), [], "names handed over but unused");
});

test("getters are live: the surface follows the closure variable, not a snapshot", () => {
  const { S, vals } = scope({ lit: "A", fx: null, _chunkLast: { total: 3, visible: 2 }, chunkedSys: {} });
  const t = TD.create(S);
  assert.equal(t.lit, "A");
  vals.lit = "B"; assert.equal(t.lit, "B");
  assert.equal(t.fx, null); vals.fx = {}; assert.equal(t.fx, vals.fx);
  assert.deepEqual(t.chunkState(), { on: true, total: 3, visible: 2 });
});

test("postSubmit / roadSplit write through to the closure; roadSplit persists the arm", () => {
  const store = {};
  const TDs = new Function("localStorage", `${rd(DBG)}\nreturn TLXDebug;`)({ setItem: (k, v) => { store[k] = v; }, removeItem: (k) => { delete store[k]; } });
  const { S, vals } = scope({ _postSubmitOn: false, _roadSplitOn: true });
  const t = TDs.create(S);
  assert.equal(t.postSubmit(), false); assert.equal(t.postSubmit(true), true); assert.equal(vals._postSubmitOn, true);
  assert.equal(t.roadSplit(false), false); assert.equal(vals._roadSplitOn, false); assert.equal(store["apex26.tlxRoadSplit"], "0");
  t.roadSplit(true); assert.equal(vals._roadSplitOn, true); assert.equal("apex26.tlxRoadSplit" in store, false);
});

test("backendState and memState name their draw counts alike: drawCallsPerFrame is one number, the lifetime count another (#15635 M34)", () => {
  const info = { render: { calls: 9000, drawCalls: 420 }, memory: {} };
  const { S } = scope({ isWebGPU: () => true, skipBatches: () => false, _lineDiag: () => null, _forceHw: {}, _fxFrame: {}, renderer: { info }, matCache: new Map(), meshPool: [], drawList: { n: 1 }, meshByGeo: new Map(), _dropLater: [], _dropStat: {}, acquireMesh: {}, prunePool: {},
    partStreams: [], skidStream: {}, lineStream: {}, glowStream: {}, _mirrorStat: {}, _matMissLog: [], _presentMs: 0, _warmStages: {}, _warmHistory: [], _pinnedPipes: new Map(), _geoReg: [], _gpuRecentErrors: [] });
  const t = TD.create(S), b = t.backendState(), m = t.memState();
  assert.deepEqual([b.drawCallsPerFrame, m.drawCallsPerFrame, m.renderCallsTotal], [420, 420, 9000]);
  assert.deepEqual([b.calls, m.calls], [420, 9000], "older readers' fields are unchanged");
});

test("state probes read their counters", () => {
  const { S } = scope({ fx: {}, _fxLast: { shadows: 1, marks: 2, skidVerts: 3, glow: 4, particles: 5, decals: 6 }, _meshMade: { mesh: 7, chunked: 8, tex: 9 },
    _texStat: { made: 1, reused: 2, retired: 3, disposed: 4 }, _texPoolM: { size: () => 5 }, matCache: new Map([["k", "m"]]) });
  const t = TD.create(S);
  assert.deepEqual(t.fxState(), { on: true, shadows: 1, marks: 2, skidVerts: 3, glow: 4, particles: 5, decals: 6 });
  assert.deepEqual(t.meshState(), { mesh: 7, chunked: 8, tex: 9, texMade: 1, texReused: 2, texRetired: 3, texDisposed: 4, texPooled: 5 });
  assert.equal(t.materialCacheSize(), 1); assert.equal(t.matKeyOf("m"), "k"); assert.equal(t.matKeyOf("x"), null);
  assert.deepEqual(t.postState(), { on: false, hdr: false, blocks: {}, targets: [0, 0] });
});

test("load order: lazy (not eager) and before tlx.js", () => {
  const m = createRequire(import.meta.url)("../../tools/manifest.cjs");
  const three = m.DEFERRED.three;
  assert.ok(three.indexOf(DBG) >= 0 && three.indexOf(DBG) < three.indexOf("js/render/three/tlx.js"));
  assert.ok(!m.FULL.includes(DBG));
});

// #7451: every __tlx.*State() read is plain JSON data. The census harness (tools/gfx/gpu-game-check.mjs) stringifies
// them; a live THREE object in one (cacheState().tex, #7299) is circular and killed both TLX census legs.
installThreeGlobals();
globalThis.Log = globalThis.Log || { info() {}, warn() {}, error() {}, debug() {} };

const THREE = await import(pathToFileURL(path.join(ROOT, "vendor/three-0.187.0/three.webgpu.min.js")).href);
const TSL = THREE.TSL;

/** Plain data only: no cycles, nothing but Object/Array/primitives, and JSON round-trips it unchanged. */
function assertPlain(v, where, seen = new Set()) {
  if (v === null || typeof v !== "object") {
    assert.notEqual(typeof v, "function", `${where} is a function`);
    return;
  }
  assert.ok(!seen.has(v), `${where} is circular`);
  seen.add(v);
  const proto = Object.getPrototypeOf(v);
  assert.ok(proto === Object.prototype || proto === Array.prototype || proto === null,
    `${where} is a ${v.constructor && v.constructor.name} — debug reads return scalars, not live objects`);
  for (const [k, x] of Object.entries(v)) assertPlain(x, `${where}.${k}`, seen);
  seen.delete(v);
  assert.doesNotThrow(() => JSON.stringify(v), `${where} stringifies`);
}

function bareScope(vals) {
  const names = [...new Set(rd(DBG).match(/\bS\.([A-Za-z_$][\w$]*)/g).map((s) => s.slice(2)))];
  const S = {};
  for (const n of names) Object.defineProperty(S, n, { get: () => vals[n], enumerable: true });
  return S;
}

test("skyState() with the real tsl-sky cache is JSON data, live and after retire", () => {
  for (const f of ["js/render/three/tsl-chunks.js", "js/render/three/tsl-sky.js"]) vm.runInThisContext(rd(f), { filename: absSrc(f) });
  const sky = globalThis.TLXShaders.sky(THREE, TSL, { chunks: globalThis.TLXShaders.chunks(THREE, TSL), cache: true, cacheSize: 0 });
  const t = TD.create(bareScope({ sky, skyMesh: { visible: true, material: 1 }, skyMatFull: 1, skyMatFallback: 1 }));
  const live = t.skyState();
  assert.ok(live.cache, "the cache exists");
  assertPlain(live, "skyState()");
  sky.dispose();
  const retired = t.skyState();
  assert.equal(retired.cache.texIsPlaceholder, true);
  assertPlain(retired, "skyState() after retire");
});

test("every __tlx.*State() that answers on a bare scope answers with JSON data", () => {
  const t = TD.create(bareScope({}));
  const reads = Object.keys(t).filter((k) => /State$/.test(k) && typeof t[k] === "function" && k !== "clearFxState");
  assert.ok(reads.length >= 8, `found the State reads: ${reads}`);
  for (const k of reads) {
    let v;
    try { v = t[k](); } catch (_) { continue; }   // needs a live renderer; the sky read above covers the real objects
    assertPlain(v, `${k}()`);
  }
});

test("memState times the mirror, shadow and finishing passes apart from presentMs, and tlx.js feeds each one (#16430)", () => {
  const passMs = { mirror: 1.23456, shadow: 0, post: 2 };
  const { S } = scope({ isWebGPU: () => true, matCache: new Map(), meshPool: [], drawList: { n: 1 }, meshByGeo: new Map(), _dropLater: [], _dropStat: {}, acquireMesh: {}, prunePool: {},
    partStreams: [], skidStream: {}, lineStream: {}, glowStream: {}, _mirrorStat: {}, _matMissLog: [], _presentMs: 4, _passMs: passMs, _warmStages: {}, _warmHistory: [], _pinnedPipes: new Map(), _geoReg: [], _gpuRecentErrors: [] });
  const m = TD.create(S).memState();
  assert.deepEqual([m.presentMs, m.passMs], [4, { mirror: 1.235, shadow: 0, post: 2 }]);
});

test("timePasses: each pass's time lands on its own timer once per present, a rebuilt finishing chain included, and the calls are untouched (#16430)", () => {
  let now = 0; const seen = [];
  const T = new Function("localStorage", "performance", `${rd(DBG)}\nreturn TLXDebug;`)({}, { now: () => now });
  const call = (name, ms) => function (a, b) { seen.push([name, a, b, this === backend || this === S.post]); now += ms; return name; };
  const S = { _passMs: { mirror: 0, shadow: 0, post: 0 }, post: { present: call("post", 20) } };
  const backend = { mirrorEnd: call("mirrorEnd", 10), shadowEnd: call("shadowEnd", 30), carShadowEnd: call("car", 10), present(o) { now += 500; S.post.present(o, "f"); return "drawn"; } };
  T.timePasses(backend, S);
  const frame = () => { backend.mirrorEnd(); backend.shadowEnd(); backend.carShadowEnd(); return backend.present("opts"); };
  assert.equal(frame(), "drawn");
  assert.deepEqual(S._passMs, { mirror: 1, shadow: 4, post: 2 });
  assert.deepEqual(seen.at(-1), ["post", "opts", "f", true]);
  S.post = { present: call("post", 20) };
  for (let i = 0; i < 200; i++) frame();
  assert.deepEqual(Object.values(S._passMs).map(Math.round), [10, 40, 20]);
  assert.equal(backend.lampStaticEnd, undefined, "a call the backend lacks is not invented");
  assert.ok(rd("js/render/three/tlx.js").includes("TLXDebug.timePasses(backend, _dbgScope);"));
});
