/* tlx-util.test.mjs — TLXUtil (js/render/three/tlx-util.js, carved from tlx.js in #6821): characterization of the
 * three helpers that moved verbatim, the release funnel (#7334; tlx-release-funnel.test.mjs), and the load-order contract
 * that keeps them out of eagerScripts. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { createRequire } from "node:module";
import { absSrc } from "../helpers/abs-src.mjs";
import { makeStorage } from "../helpers/storage-faults.mjs";

const rel = "js/render/three/tlx-util.js";
const doc = { createElement: () => ({ width: 0, height: 0 }) };
const store = new Map();
const localStorage = makeStorage(store);
const ctx = vm.createContext({ Math, WeakSet, Promise, Error, Uint8ClampedArray, performance, setTimeout, document: doc, localStorage });
vm.runInContext(fs.readFileSync(new URL("../../" + rel, import.meta.url), "utf8") + "\nglobalThis.__u = TLXUtil;", ctx, { filename: absSrc(rel) });
const U = ctx.__u;

test("exports exactly the TLX renderer helpers", () => {
  assert.deepEqual(Object.keys(U).sort(), ["createWeather", "dropRenderObject", "gfxFeature", "gfxOption", "installUboRangeMerge", "isWebGPU", "isWebGPUBackend", "latchOn", "latchTri", "latchUnless1",
    "parseChunkMergeLevels", "parseCsmDither", "parseForceHw", "parseLampStatic", "parseMirMips", "parseScene11",
    "pumpAnimation", "readGlCapture", "releaseObject", "safeDispose", "storageGet", "tagDiscardOn", "texStandIn",
    "webkitGlLatchActive"]);
});

test("storage latches: onUnless0 / offUnless1 / triBool polarities (#7151 row 6)", () => {
  localStorage.clear();
  assert.equal(U.latchOn("apex26.tlxRoadSplit"), true);
  localStorage.setItem("apex26.tlxRoadSplit", "0");
  assert.equal(U.latchOn("apex26.tlxRoadSplit"), false);
  assert.equal(U.latchUnless1("apex26.tlxShadowOff"), false);
  localStorage.setItem("apex26.tlxShadowOff", "1");
  assert.equal(U.latchUnless1("apex26.tlxShadowOff"), true);
  assert.equal(U.latchTri("apex26.tlxWarmPlus"), null);
  localStorage.setItem("apex26.tlxWarmPlus", "0");
  assert.equal(U.latchTri("apex26.tlxWarmPlus"), false);
  localStorage.setItem("apex26.tlxWarmPlus", "1");
  assert.equal(U.latchTri("apex26.tlxWarmPlus"), true);
  assert.equal(U.parseChunkMergeLevels(3), 3);
  localStorage.setItem("apex26.tlxChunkMerge", "2");
  assert.equal(U.parseChunkMergeLevels(3), 2);
});

test("pumpAnimation: parks one callback per tick and drains it once; null on a foreign renderer", () => {
  assert.equal(U.pumpAnimation(null), null);
  assert.equal(U.pumpAnimation({ _animation: {} }), null);
  const calls = [];
  let pump = null;
  const anim = { stop() { calls.push("stop"); }, setContext(p) { pump = p; calls.push("ctx"); }, start() { calls.push("start"); pump.requestAnimationFrame(() => calls.push("tick")); } };
  const p = U.pumpAnimation({ _animation: anim });
  assert.deepEqual(calls, ["stop", "ctx", "start"]);
  p.drain(); assert.deepEqual(calls.slice(3), ["tick"]);
  p.drain(); assert.equal(calls.length, 4, "drained callback does not run twice");
  p.requestAnimationFrame(() => calls.push("x")); p.cancelAnimationFrame(); p.drain(); assert.equal(calls.length, 4);
});

test("texStandIn is one shared 1x1 canvas", () => {
  const a = U.texStandIn();
  assert.equal(a.width, 1); assert.equal(a.height, 1);
  assert.equal(U.texStandIn(), a);
});

test("readGlCapture refuses a zero-size frame and a second read on the same context", async () => {
  await assert.rejects(U.readGlCapture({}, 0, 4), /no frame size/);
  const gl = { createBuffer: () => null };
  await assert.rejects(U.readGlCapture(gl, 4, 4), /capture buffer unavailable/);
  // the guard is released after a failure, so the same context can be read again
  await assert.rejects(U.readGlCapture(gl, 4, 4), /capture buffer unavailable/);
});

test("load order: tlx-util is lazy (not eager) and precedes tlx.js", () => {
  const m = createRequire(import.meta.url)("../../tools/manifest.cjs");
  const three = m.DEFERRED.three;
  assert.ok(three.indexOf(rel) >= 0 && three.indexOf(rel) < three.indexOf("js/render/three/tlx.js"));
  assert.ok(!m.FULL.includes(rel));
});

test("gfxFeature: GfxQuality absent / throwing / returning 1 / returning true, both truth tests (#10700)", () => {
  const rows = [
    // [label, GfxQuality, truthy (!!), strict (=== true)]
    ["absent", undefined, false, false],
    ["no feature()", {}, false, false],
    ["throwing", { feature() { throw new Error("boom"); } }, false, false],
    ["returning 1", { feature: () => 1 }, true, false],
    ["returning true", { feature: () => true }, true, true],
    ["returning false", { feature: () => false }, false, false],
  ];
  try {
    for (const [label, gq, loose, strict] of rows) {
      if (gq === undefined) delete ctx.GfxQuality; else ctx.GfxQuality = gq;
      assert.equal(U.gfxFeature("x"), loose, label + ": !!");
      assert.equal(U.gfxFeature("x", { strict: true }), strict, label + ": === true");
    }
    const seen = [];
    ctx.GfxQuality = { feature(...a) { seen.push(a); return true; } };
    U.gfxFeature("a"); U.gfxFeature("b", { arg: true });
    assert.deepEqual(JSON.parse(JSON.stringify(seen)), [["a"], ["b", true]], "arg is passed only when given");
  } finally { delete ctx.GfxQuality; }
});

test("source pin: no inline GfxQuality.feature try/catch left in the tsl-* gates (#10700)", () => {
  for (const f of ["tsl-carsurf.js", "tsl-gi.js", "tsl-lit.js", "tsl-pbr.js", "tsl-sky.js"]) {
    const src = fs.readFileSync(new URL("../../js/render/three/" + f, import.meta.url), "utf8");
    const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    assert.doesNotMatch(code, /try\s*\{[^}]*GfxQuality\.feature\(/, f + ": inline try/catch gate");
  }
});
