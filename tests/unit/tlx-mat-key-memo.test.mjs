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
import { fileURLToPath } from "node:url";
import { ROOT } from "../helpers/root.mjs";
import { fnSource } from "../helpers/fn-source.mjs";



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
  const opts = { roughness: 0.2 }, first = {}, other = {};
  const cache = new Map([[buildMatKey(opts, false, 2), first], [buildMatKey({ roughness: 0.8 }, false, 2), other]]);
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
  opts.roughness = 0.8;
  assert.equal(append(geo, w, opts), false);
  assert.equal(other.__tlxFrame, 7);
  assert.equal(checks, 3);
});

// A value that is NOT its default for each field — so a compare that forgot
// the field returns the previous key and the fuzz below fails.
const VALUES = {
  emissive: 0.5, alpha: 0.25, roughness: 0.31, metalness: 0.77,
  specular: 0.11, detail: 3, clearcoat: 0.9, carPaint: 1,
  sparkle: 0.2, carFinish: true, doubleSided: true, noAlphaWrite: true,
  noDepthTest: true, depthBias: [2, 3],
};

// The fields come FROM buildMatKey's own source, not a hand list: a field
// added to the key (carFinish was, and the hand list never learned it) is
// fuzzed the moment it is read, or this fails naming the field to give a value.
const READS = [...new Set([...buildMatKey.toString().matchAll(/\bo\.(\w+)/g)].map((m) => m[1]))];
const FIELDS = READS.map((f) => [f, VALUES[f]]);

test("every field buildMatKey reads has a non-default fuzz value", () => {
  assert.ok(READS.length >= 12, `only ${READS.length} fields parsed out of buildMatKey: ${READS}`);
  assert.deepEqual(READS.filter((f) => !(f in VALUES)), [],
    "buildMatKey reads a field with no entry in VALUES — add a non-default value for it");
  for (const [f, v] of FIELDS) {
    const o = {};
    const base = buildMatKey(o, false, false);
    o[f] = v;
    assert.notEqual(buildMatKey(o, false, false), base, `VALUES.${f} is the key's default — pick another`);
  }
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
  const o = { roughness: 0.4 };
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
  const o = { roughness: 0.4, emissive: 0.2 };
  const a = memo.matKeyFor(o, false, false);
  assert.equal(memo.builds(), 1);
  for (let i = 0; i < 10; i++) assert.equal(memo.matKeyFor(o, false, false), a);
  assert.equal(memo.builds(), 1, "identical inputs must not rebuild");
  o.roughness = 0.7;
  assert.notEqual(memo.matKeyFor(o, false, false), a);
  assert.equal(memo.builds(), 2, "mutation rebuilds once");
  memo.matKeyFor(o, false, false);
  assert.equal(memo.builds(), 2);
});

test("stable prop options shared by instanced and chunked submissions build once per mode", () => {
  const memo = liftMemo(), props = { roughness: 0.73 };
  const modes = [[false, true], [false, 2], [true, false]];
  const draw = () => {
    for (const [chunked, instanced] of modes) {
      assert.equal(memo.matKeyFor(props, chunked, instanced), memo.buildMatKey(props, chunked, instanced));
    }
  };
  for (let frame = 0; frame < 60; frame++) draw();
  assert.equal(memo.builds(), modes.length);
  props.roughness = 0.57;
  draw();
  assert.equal(memo.builds(), modes.length * 2);
});

// #14260 T1: a weather cross-fade (WX_BLEND_S 25 s) moves GradeTint.carPaint's floats every frame. The key
// quantises them, so the REAL materialFor mints a bounded set of materials over a fade, not one a frame.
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

test("#14260 T1: 300 frames of a 1e-4/frame paint fade mint a bounded set of materials", () => {
  const R = liftMaterialFor();
  const paint = { roughness: 0.22, metalness: 0.12, specular: 0.85, clearcoat: 0.9, carPaint: 1, sparkle: 1, carFinish: true, doubleSided: true };
  for (let f = 0; f < 300; f++) {
    R.frame();
    paint.roughness -= 1e-4; paint.metalness += 1e-4; paint.specular += 1e-4; paint.clearcoat += 1e-4;
    R.materialFor(paint, false, false);
  }
  const s = R.stats();
  // 300 x 1e-4 = 0.03 of travel per field: ceil(0.03 x 128) + 1 = 5 key steps per field, all four moving
  // together can cross a step on different frames — at most 4 x 5 = 20 keys. Raw floats minted 300.
  assert.ok(s.miss <= 20, `misses ${s.miss} over a 300-frame fade (raw float keys: 300)`);
  assert.equal(s.evict, 0, "a fade alone never pushes the cache past MAT_CACHE_CAP");
  assert.equal(s.hit + s.miss, 300);
});

test("#14260 T1: a quantised key still separates values a step apart and keeps distinct enum values", () => {
  assert.notEqual(buildMatKey({ roughness: 0.22 }, false, false), buildMatKey({ roughness: 0.16 }, false, false));
  assert.equal(buildMatKey({ roughness: 0.22 }, false, false), buildMatKey({ roughness: 0.22 + 1e-4 }, false, false));
  assert.notEqual(buildMatKey({ detail: 2 }, false, false), buildMatKey({ detail: 3 }, false, false));
  assert.equal(buildMatKey({}, false, false), buildMatKey({ roughness: 0.7, metalness: 0, specular: 0.5, sparkle: 1 }, false, false),
    "an absent field keys as its default");
});
