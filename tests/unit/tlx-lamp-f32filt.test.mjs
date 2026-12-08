/* #9568 m1: the one-lamp L1 shadow map on a WebGPU adapter without float32-filterable.
 * makeDepthTarget(…, floatDepth) makes the map depth32float (THREE.FloatType); three's WGSL builder then
 * declares no comparison sampler for it and every lit program is invalid. The static lamp cache is the only
 * reason the map is float, so without the feature the cache stays off and the map keeps the default type.
 * The REAL shadowSys with the vendored three r187 classes and a stub renderer; no GPU, no browser. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { seedTlxUtil } from "../helpers/tlx-util-vm.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import * as THREE from "../../vendor/three-0.187.0/three.webgpu.min.js";

const read = (rel) => fs.readFileSync(new URL(`../../${rel}`, import.meta.url), "utf8");
const mk = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => 0 : k === "then" ? undefined : mk()), apply: () => mk(), construct: () => mk(), set: () => true });

function boot({ webgpu = true, filt = false, mobile = false, lampStatic = null } = {}) {
  const renderer = { backend: webgpu ? { isWebGPUBackend: true } : {}, getRenderTarget: () => null, setRenderTarget() {}, render() {},
    autoClear: true, copyTextureToTexture() {}, hasFeature: (n) => filt && n === "float32-filterable" };
  const store = lampStatic == null ? {} : { "apex26.tlxLampStatic": lampStatic };
  const ls = { getItem: (k) => (k in store ? store[k] : null) };
  const ctx = vm.createContext({ window: {}, localStorage: ls, Log: { warn() {} },
    Float32Array, Math, Array, Object, WeakMap, Map, Set, Number });
  seedTlxUtil(ctx, ls);
  vm.runInContext(read("js/render/three/tlx-shadow-math.js"), ctx, { filename: absSrc("js/render/three/tlx-shadow-math.js") });
  vm.runInContext(read("js/render/three/tlx-shadow.js"), ctx, { filename: absSrc("js/render/three/tlx-shadow.js") });
  return ctx.window.TLXShaders.shadowSys(THREE, mk(), { renderer, isWebGPU: () => webgpu, isMobile: mobile, softwareGL: false });
}

test("WebGPU without float32-filterable: the lamp map is not depth32float and the static lamp cache is off", () => {
  const s = boot({ filt: false });
  assert.ok(s.lampTex, "desktop still builds the lamp map");
  assert.notEqual(s.lampTex.type, THREE.FloatType);
  assert.equal(s.lampStaticOn, false);
  assert.equal(s.S.lampEnabled, true, "lamp shadows stay on; only the cache goes");
});

test("apex26.tlxLampStatic=1 cannot force the float map onto an adapter that cannot filter it", () => {
  const s = boot({ filt: false, lampStatic: "1" });
  assert.notEqual(s.lampTex.type, THREE.FloatType);
  assert.equal(s.lampStaticOn, false);
});

test("WebGPU with float32-filterable: the float map and the static cache are unchanged", () => {
  const s = boot({ filt: true });
  assert.equal(s.lampTex.type, THREE.FloatType);
  assert.equal(s.lampStaticOn, true);
});

test("a phone builds no lamp map at all", () => {
  const s = boot({ filt: true, mobile: true });
  assert.equal(s.lampTex, null);
  assert.equal(s.lampStaticOn, false);
});
