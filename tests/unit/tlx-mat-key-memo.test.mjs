// TLX's material cache key must be memoised WITHOUT ever going stale.
//
// WHY THIS EXISTS. matCache.get(key) needs the key string to exist before the
// lookup, so tlx.js built it on every materialFor() call — about fifteen
// intermediate strings, at 150-400 draws a frame. Every caller passes a
// long-lived scratch object it mutates in place, so the same object arrives
// frame after frame usually carrying identical values and producing an
// identical string. The memo skips the rebuild behind a field-by-field
// compare.
//
// The failure mode that memo introduces is the dangerous one in this file: a
// STALE key returns the wrong material, and the wrong material is a visible
// defect (a matte car, a car-paint road, an alpha-written decal) that no
// counter would flag. A compare that misses one field is silent until someone
// looks at the screen.
//
// So this fuzzes the real source. It lifts buildMatKey and matKeyFor straight
// out of js/render/three/tlx.js and evaluates them, then asserts the invariant
// that matters — the memoised key is ALWAYS the key a fresh build would
// produce — across every single-field mutation of every field the builder
// reads, on the same object identity, which is the only path on which a memo
// can go stale.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { ROOT } from "../helpers/root.mjs";
import { fnSource } from "../helpers/fn-source.mjs";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";



const SRC = fs.readFileSync(path.join(ROOT, "js/render/three/tlx.js"), "utf8");

/** Lift the memo pair out of the IIFE they live in. They close over nothing
 *  else, which is what makes this legitimate rather than a re-implementation —
 *  a re-implementation would test the test. */
function liftMemo() {
  const start = SRC.indexOf("const _matKeyMemo = ");
  assert.notEqual(start, -1, "the memo declaration moved — update this test, do not delete it");
  const marker = "\n      function materialFor(opts, chunked, instanced, fx, crowd, key) {";
  const end = SRC.indexOf(marker, start);
  assert.notEqual(end, -1, "materialFor no longer follows the memo — update this test");
  const body = SRC.slice(start, end);
  assert.match(body, /function buildMatKey\(/, "buildMatKey is not in the lifted range");
  assert.match(body, /function matKeyFor\(/, "matKeyFor is not in the lifted range");
  // eslint-disable-next-line no-new-func
  return new Function(`"use strict";${body};
    let builds = 0;
    const originalBuild = buildMatKey;
    // matKeyFor calls buildMatKey through this binding, so the wrapper counts its
    // builds. Return the ORIGINAL function: callers that read its source (the
    // field list parsed from buildMatKey.toString()) must see the real builder.
    buildMatKey = (...args) => { builds++; return originalBuild(...args); };
    return { buildMatKey: originalBuild, matKeyFor, builds: () => builds };`)();
}

const { buildMatKey, matKeyFor } = liftMemo();

test("a coalesced draw checks mutable material fields once, including when a run opens or falls back", () => {
  const opts = { detail: 0.2 }, first = {}, other = {};
  const cache = new Map([[buildMatKey(opts, false, 2), first], [buildMatKey({ detail: 0.8 }, false, 2), other]]);
  let checks = 0;
  const append = new Function("matKeyFor", "matCache", `"use strict";
    const _drawMatMode = 0, lit = true, vizMat = null, _coOn = true, _matFrame = 7;
    const _coStat = { recs: 0, inst: 0, fall: 0 }, CO_CAP = 4, CO_STRIDE = 19;
    const run = { rec: -1, ib: { array: new Float32Array(76) } }, drawList = { n: 0 };
    const skipBatches = () => false, fxFor = () => false, drawEm = () => 0, _coRun = () => run;
    let _matHit = 0;
    function setRange0() {}
    function pushRec(g, m, mat, em) { drawList[drawList.n++] = { mat, em, instanced: run }; }
    ${fnSource(SRC, "function materialFor(opts, chunked, instanced, fx, crowd")}
    ${fnSource(SRC, "function _coAppend(geo, w, opts) {")}
    return _coAppend;`)((...args) => { checks++; return matKeyFor(...args); }, cache);
  const w = new Float32Array(16), geo = {};
  assert.equal(append(geo, w, opts), true);
  assert.equal(first.__tlxFrame, 7);
  assert.equal(append(geo, w, opts), true);
  opts.detail = 0.8;
  assert.equal(append(geo, w, opts), false);
  assert.equal(other.__tlxFrame, 7);
  assert.equal(checks, 3);
  // #15649: the four paint terms are not in the key, but one run is one draw, so a mismatch falls back too.
  opts.detail = 0.2;
  assert.equal(append(geo, w, opts), true);
  for (const f of ["roughness", "metalness", "specular", "clearcoat"]) {
    opts[f] = 0.33;
    assert.equal(append(geo, w, opts), false, `a run took a draw with another ${f}`);
    delete opts[f];
  }
});

// A value that is NOT its default for each field — so a compare that forgot
// the field returns the previous key and the fuzz below fails.
const VALUES = {
  alpha: 0.25, detail: 3, carPaint: 1,
  sparkle: 0.2, carFinish: true, doubleSided: true, noAlphaWrite: true,
  noDepthTest: true, depthBias: [2, 3],
};

// The fields come FROM buildMatKey's own source, not a hand list: a field
// added to the key (carFinish was, and the hand list never learned it) is
// fuzzed the moment it is read, or this fails naming the field to give a value.
// #15701: read only for a coalesced run (instanced === 2) and fixed for a bag's life, so the memo need not compare them.
const RUN_ONLY = ["fade", "pairBase"];
const READS = [...new Set([...buildMatKey.toString().matchAll(/\bo\.(\w+)/g)].map((m) => m[1]))].filter((f) => !RUN_ONLY.includes(f));
const FIELDS = READS.map((f) => [f, VALUES[f]]);

test("every field buildMatKey reads has a non-default fuzz value", () => {
  // Exact, not a floor: roughness, metalness, specular and clearcoat are per-draw uniforms (#15649). One back in the
  // key mints a material a frame through a weather fade; a field missing here draws with another draw's state.
  assert.deepEqual([...READS].sort(), ["alpha", "carFinish", "carPaint", "depthBias", "detail", "doubleSided",
    "noAlphaWrite", "noDepthTest", "sparkle"], "the fields parsed out of buildMatKey");
  assert.deepEqual(READS.filter((f) => !(f in VALUES)), [],
    "buildMatKey reads a field with no entry in VALUES — add a non-default value for it");
  for (const [f, v] of FIELDS) {
    const o = {};
    const base = buildMatKey(o, false, false);
    o[f] = v;
    assert.notEqual(buildMatKey(o, false, false), base, `VALUES.${f} is the key's default — pick another`);
  }
});

test("#15701: a pair run and a fade run key their own materials, and only as runs", () => {
  const keys = [{}, { pairBase: {} }, { fade: true }].map((o) => buildMatKey(o, false, 2));
  assert.equal(new Set(keys).size, 3);
  assert.equal(buildMatKey({ fade: true, alpha: 1 }, false, 2), buildMatKey({ fade: true, alpha: 0.4 }, false, 2), "a fade run blends whatever its first alpha is");
  for (const o of [{ pairBase: {} }, { fade: true }]) assert.equal(buildMatKey(o, false, false), buildMatKey({}, false, false), "per record: today's material");
});

test("the memo never returns a key a fresh build would not", () => {
  // ONE object identity throughout: a fresh object gets a fresh memo, so only
  // mutation in place can expose a stale compare — and mutation in place is
  // exactly how every caller uses these.
  const o = {};
  for (const [chunked, instanced] of [[false, false], [true, false], [false, true]]) {
    assert.equal(matKeyFor(o, chunked, instanced), buildMatKey(o, chunked, instanced));
    for (const [field, value] of FIELDS) {
      o[field] = value;
      assert.equal(matKeyFor(o, chunked, instanced), buildMatKey(o, chunked, instanced),
        `setting ${field} did not invalidate the memo`);
      delete o[field];
      assert.equal(matKeyFor(o, chunked, instanced), buildMatKey(o, chunked, instanced),
        `clearing ${field} did not invalidate the memo`);
    }
  }
});

test("depthBias is compared by VALUE — the array is mutated in place too", () => {
  // The one field that is an object. Comparing the array by identity would
  // hold a key across a caller writing new numbers into the same array, which
  // is how a scratch object carries a depth bias.
  const db = [1, 1];
  const o = { depthBias: db };
  assert.equal(matKeyFor(o, false, false), buildMatKey(o, false, false));
  db[0] = 4;
  assert.equal(matKeyFor(o, false, false), buildMatKey(o, false, false), "depthBias[0] change missed");
  db[1] = 9;
  assert.equal(matKeyFor(o, false, false), buildMatKey(o, false, false), "depthBias[1] change missed");
});

test("the chunked and instanced flags are part of the compare, not just the key", () => {
  // The same opts object is passed with different flags by draw() and
  // drawChunked() in the SAME frame. A memo keyed on the object alone would
  // hand the chunked draw the unchunked material.
  const o = { detail: 0.4 };
  const plain = matKeyFor(o, false, false);
  const chunk = matKeyFor(o, true, false);
  const inst = matKeyFor(o, false, true);
  assert.notEqual(plain, chunk);
  assert.notEqual(plain, inst);
  assert.equal(plain, buildMatKey(o, false, false));
  assert.equal(chunk, buildMatKey(o, true, false));
  assert.equal(inst, buildMatKey(o, false, true));
  // ...and back again, which is the case an alternating memo would get wrong.
  assert.equal(matKeyFor(o, false, false), plain);
});

test("unchanged input skips the key builder; mutation rebuilds exactly once", () => {
  // Primitive strings compare by value. Count actual production builder calls,
  // so an always-rebuild implementation returning equal strings cannot pass.
  const memo = liftMemo();
  const o = { detail: 0.4, emissive: 0.2 };
  const a = memo.matKeyFor(o, false, false);
  assert.equal(memo.builds(), 1);
  for (let i = 0; i < 10; i++) assert.equal(memo.matKeyFor(o, false, false), a);
  assert.equal(memo.builds(), 1, "identical inputs must not rebuild");
  o.detail = 0.7;
  assert.notEqual(memo.matKeyFor(o, false, false), a);
  assert.equal(memo.builds(), 2, "mutation rebuilds once");
  memo.matKeyFor(o, false, false);
  assert.equal(memo.builds(), 2);
});

test("stable prop options shared by instanced and chunked submissions build once per mode", () => {
  const memo = liftMemo(), props = { detail: 0.73 };
  const modes = [[false, true], [false, 2], [true, false]];
  const draw = () => {
    for (const [chunked, instanced] of modes) {
      assert.equal(memo.matKeyFor(props, chunked, instanced), memo.buildMatKey(props, chunked, instanced));
    }
  };
  for (let frame = 0; frame < 60; frame++) draw();
  assert.equal(memo.builds(), modes.length);
  props.detail = 0.57;
  draw();
  assert.equal(memo.builds(), modes.length * 2);
});

// #14260 T1 / #15649: a weather cross-fade (WX_BLEND_S 25 s) moves GradeTint.carPaint's floats every frame. The four
// it moves are per-draw uniforms, so the REAL materialFor mints ONE material over a fade, not one a frame.
function liftMaterialFor() {
  const a = SRC.indexOf("      const matCache = new Map();");
  const b = SRC.indexOf("      // POOLED DRAW RECORDS", a);
  assert.ok(a > 0 && b > a, "the matCache..materialFor block moved — update this test");
  const made = [];
  const lit = { makeMaterial: (o) => { const m = { o: { ...o } }; made.push(m); return m; }, releaseMaterial() {} };
  const api = new Function("lit", `"use strict";
    const _drawMatMode = 0, vizMat = null, unlitMat = {}, unlitInstancedMat = {}, rawUnlitMat = {};
    let _aiDefault = null; const _aiOf = (m) => m, _attrInst = (m) => m;
    ${SRC.slice(a, b)}
    return { materialFor, stats: () => ({ hit: _matHit, miss: _matMiss, evict: _matEvict, size: matCache.size }),
      frame: () => { _matFrame++; } };`)(lit);
  return { ...api, made };
}

/** The shipped paint knobs for one condition, resolved by the real LightStore over the real presets. */
function shippedLT(track, tod, weather) {
  const ctx = vm.createContext({ window: {}, GLX: { isMobile: false }, Tracks: { LIST: [{ id: track }] },
    Math, JSON, Object, Array, Number, isFinite, console });
  seedLog(ctx);
  for (const f of ["js/lighting/presets.js", "js/lighting/knobs.js"])
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
  vm.runInContext("var LightTune = LightKnobs;", ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/lighting/profiles.js"), "utf8"), ctx, { filename: absSrc("js/lighting/profiles.js") });
  const G = { store: { get: (_k, d) => d, set() {} }, clamp: (v, lo, hi) => Math.min(hi, Math.max(lo, v)),
    track: { def: { id: track } }, raceTimeOfDay: tod, raceWeather: weather, state: "race", applyRaceSettings() {},
    wxArc: { isWetRoad: () => weather === "wet", isWetAt: () => false, seedDrizzle() {} } };
  ctx.G = G;
  vm.runInContext("LightStore.create(G).apply()", ctx);
  return JSON.parse(vm.runInContext("JSON.stringify(LightTune.LT)", ctx));
}
const GRADE = vm.runInNewContext(fs.readFileSync(path.join(ROOT, "js/fx/grade-tint.js"), "utf8") + ";GradeTint",
  { M4: { clamp: (v, lo, hi) => Math.min(hi, Math.max(lo, v)) }, Math, Object }, { filename: absSrc("js/fx/grade-tint.js") });

for (const [name, track, tod, from, to, base] of [
  ["dawn dry -> wet", "monza", "dawn", "dry", "wet", "PAINT_DRY_DAY"],
  ["Monaco night wet -> dry", "monaco", "night", "wet", "dry", "PAINT_DRY_NIGHT"],
]) test(`#15649: the shipped ${name} fade mints a handful of materials, not one every few frames`, () => {
  const a = shippedLT(track, tod, from), b = shippedLT(track, tod, to);
  const R = liftMaterialFor(), LT = {}, paints = new Set();
  const N = 25 * 60;   // WX_BLEND_S at 60 Hz
  for (let f = 0; f <= N; f++) {
    const t = f / N, s = t * t * (3 - 2 * t);   // atmosphere.js tick
    for (const k in a) LT[k] = a[k] + (b[k] - a[k]) * s;
    R.frame();
    const p = GRADE.carPaint(GRADE[base], LT);
    paints.add([p.roughness, p.metalness, p.specular, p.clearcoat].map((v) => Math.round(v * 128)).join());
    R.materialFor(p, false, false);
  }
  assert.ok(paints.size > 100, `the fade must really travel (${paints.size} distinct 1/128 paints)`);
  const s = R.stats();
  assert.ok(s.miss < 10, `${s.miss} materials minted over one fade`);
  assert.equal(s.evict, 0);
  assert.equal(s.hit + s.miss, N + 1);
});

test("#14260 T1: a quantised key still separates values a step apart and keeps distinct enum values", () => {
  assert.notEqual(buildMatKey({ detail: 0.22 }, false, false), buildMatKey({ detail: 0.16 }, false, false));
  assert.equal(buildMatKey({ detail: 0.22 }, false, false), buildMatKey({ detail: 0.22 + 1e-4 }, false, false));
  assert.notEqual(buildMatKey({ detail: 2 }, false, false), buildMatKey({ detail: 3 }, false, false));
  assert.equal(buildMatKey({}, false, false), buildMatKey({ detail: 0, carPaint: 0, sparkle: 1 }, false, false),
    "an absent field keys as its default");
});

// #15649: out of the key means the cached material holds SOME draw's paint. Follow a draw's own values the whole way:
// the real pushRec -> acquireMesh / _showInstanced -> the real per-object uniform callback the shader reads.
test("#15649: each draw's own roughness/metalness/specular/clearcoat reaches the shader through a shared material", () => {
  const LIT = fs.readFileSync(path.join(ROOT, "js/render/three/tsl-lit.js"), "utf8");
  class Vector4 {
    constructor(x = 0, y = 0, z = 0, w = 0) { this.set(x, y, z, w); }
    set(x, y, z, w) { this.x = x; this.y = y; this.z = z; this.w = w; return this; }
    clone() { return new Vector4(this.x, this.y, this.z, this.w); }
    setComponent(i, v) { this["xyzw"[i]] = v; }
  }
  const la = LIT.indexOf("    const _PACK_A_DEF = "), lb = LIT.indexOf("    const _sharedGraph = ", la);
  assert.ok(la > 0 && lb > la, "perDrawUniforms moved — update this test");
  let update = null;
  const uniform = (value) => { const n = { value, onObjectUpdate(fn) { update = fn; return n; } }; return n; };
  const U = new Function("THREE", "uniform", `"use strict";${LIT.slice(la, lb)} return perDrawUniforms();`)({ Vector4 }, uniform);
  const T = new Function("THREE", "mat", `"use strict";
    const unlitMat = {}, fallbackMat = () => unlitMat, meshByGeo = new Map(), meshPool = [], _roadSplitOn = false, _instStamp = 1, _r6 = false, scene = { add() {} }, poolRoot = {}, _kidBatch = 0;
    const chunkSlots = []; let chunkCount = 0, _poolBatch = 1, _poolNow = 0;
    const drawList = []; const _recPool = drawList; drawList.n = 0;
    ${fnSource(SRC, "function pushRec(")}
    ${fnSource(SRC, "function acquireMesh(geo, matrixArr, material, rec) {")}
    ${fnSource(SRC, "function _showInstanced(rec, order) {")}
    return { drawList, pushRec, acquireMesh, _showInstanced };`)({
    Mesh: class { constructor(g, m) { this.geometry = g; this.material = m; this.userData = {}; this.matrixWorld = {}; this.matrix = {}; } } });

  // The material was minted by the first draw of the fade.
  const mat = { userData: { tlxEmissive: 0, tlxAlpha: 1, tlxPackA: new Vector4(0.9, 0.9, 0.9, 3), tlxPackB: new Vector4(0.9, 1, 0.5, 1) } };
  const read = (object) => {
    update({ object, material: mat });
    const a = U.pA.value, b = U.pB.value;
    return [a.x, a.y, a.z, a.w, b.x, b.y, b.z, b.w];
  };
  const geo = { userData: {} };
  const paint = { roughness: 0.2, metalness: 0.3, specular: 0.4, clearcoat: 0.6 };   // the caller's one scratch
  T.pushRec(geo, null, mat, 0, 1, 0, null, null, paint);
  Object.assign(paint, { roughness: 0.25, metalness: 0.35, specular: 0.45, clearcoat: 0.65 });
  T.pushRec(geo, null, mat, 0, 1, 0, null, null, paint);
  T.pushRec(geo, null, mat, 0, 1, 0, null, null, {});
  T.pushRec(geo, null, mat, undefined, undefined, 0, null, null);
  const [m0, m1, m2, m3] = [0, 1, 2, 3].map((i) => T.acquireMesh(geo, null, mat, T.drawList[i]));
  assert.deepEqual(read(m0), [0.2, 0.3, 0.4, 3, 0.6, 1, 0.5, 1], "the first draw keeps the values it was submitted with");
  assert.deepEqual(read(m1), [0.25, 0.35, 0.45, 3, 0.65, 1, 0.5, 1], "a second draw on the same material has its own");
  assert.deepEqual(read(m2), [0.7, 0, 0.5, 3, 0, 1, 0.5, 1], "an absent field is the default, never the minting draw's value");
  assert.deepEqual(read(m3), [0.9, 0.9, 0.9, 3, 0.9, 1, 0.5, 1], "a record with no options reads the material's own packs");
  assert.deepEqual(read(m0), [0.2, 0.3, 0.4, 3, 0.6, 1, 0.5, 1], "the shared material's packs were not written");

  const imesh = { userData: {} };
  T.pushRec(null, null, mat, 0, 1, 0, null, { imesh, instances: 1 }, paint);
  T._showInstanced(T.drawList[4], 0);
  assert.deepEqual(read(imesh), [0.25, 0.35, 0.45, 3, 0.65, 1, 0.5, 1], "instanced and coalesced draws carry them too");
});

test("#15649: every lit submission hands pushRec its options", () => {
  const calls = SRC.split("\n").join(" ").match(/pushRec\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)/g).filter((c) => /materialFor\(|drawEm\(/.test(c));
  assert.equal(calls.length, 5, "a lit pushRec call was added or removed: check it passes opts");
  assert.deepEqual(calls.filter((c) => !c.endsWith(", opts)")), []);
});

test("#15649: the mirror's own instanced mesh is warmed with the main mesh's per-draw values", () => {
  const src = { tlxEmissive: 0.1, tlxAlpha: 1, tlxRoughness: 0.2, tlxMetalness: 0.3, tlxSpecular: 0.4, tlxClearcoat: 0.6 };
  const view = { userData: {} }, main = { visible: true, material: {}, count: 1, userData: { ...src, tlxBatch: { geo: {} } } };
  new Function("_instRegistry", "_mirOf", `"use strict"; const _mirSwapped = [], _instShow = () => {};
    ${fnSource(SRC, "function _mirWarmSwap() {")} _mirWarmSwap();`)([main], () => ({ imesh: view }));
  assert.deepEqual(view.userData, src);
});
