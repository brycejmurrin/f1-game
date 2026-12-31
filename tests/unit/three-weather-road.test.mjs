// CPU uniforms and Three.js node builders. Rendered contrast needs an actual camera.
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { read } from "../helpers/root.mjs";
import { installThreeGlobals, makeFakeGL } from "../helpers/fake-webgl2.mjs";
import * as THREE from "../../vendor/three-0.187.0/three.webgpu.min.js";

installThreeGlobals();
globalThis.Log ||= { info() {}, warn() {}, error() {}, debug() {} };
for (const f of ["js/render/shared/light-budget.js", "js/lighting/knobs.js", "js/render/shared/post-common.js",
  "js/render/three/tsl-chunks.js", "js/render/three/tsl-road-marks.js", "js/render/three/tsl-pbr.js", "js/render/three/tsl-lit.js"])
  vm.runInThisContext(read(f), { filename: absSrc(f) });

function makeLit() {
  const { chunks, lit } = globalThis.TLXShaders;
  return lit(THREE, THREE.TSL, { chunks: chunks(THREE, THREE.TSL), weatherStyle: true, maxLights: 16, sharedUniforms: true });
}

test("two cloud-shadow projections share the regional wind, freeze, and clear on leaving the track", () => {
  const lit = makeLit(), { deckDrift, weatherAir } = lit.uniforms;
  const frame = { sunDir: [0, 1, 0], sunColor: [1, 1, 1], time: 125, cloudSpeed: 0.8 };
  const weatherStyle = { windX: -0.003, windZ: 0.001, offsetX: 7, offsetZ: -9, mist: 0.3, shaft: 0.6, mistBase: -12 };
  lit.updateFrame({ ...frame, weatherStyle });
  const scale = 360 * 0.0052 / 0.42;
  assert.deepEqual(deckDrift.value.toArray(), [6.7, -8.9, 7 - 0.3 * scale, -9 + 0.1 * scale]);
  assert.deepEqual(weatherAir.value.toArray(), [0.3, 0.6, -12, 1]);
  lit.updateFrame({ ...frame, weatherStyle, cloudSpeed: 0 });
  assert.deepEqual(deckDrift.value.toArray(), [7, -9, 7, -9]);
  lit.updateFrame(frame);
  assert.deepEqual(weatherAir.value.toArray(), [0, 0, 0, 0]);
  assert.deepEqual(deckDrift.value.toArray(), [100 * 0.0028, 100 * 0.0011, 1.2, 0.5]);
});

test("regional wet road, mist and cloud shadows build in GLSL and WGSL with either deck", async (t) => {
  const fg = makeFakeGL(), renderer = new THREE.WebGPURenderer({ canvas: fg.canvas, context: fg.gl, forceWebGL: true });
  await renderer.init();
  const g = new THREE.BufferGeometry();
  const prev = globalThis.GfxQuality;
  t.after(() => { globalThis.GfxQuality = prev; g.dispose(); renderer.dispose(); });
  renderer.backend.utils.getTextureSampleData = () => ({ primarySamples: 1 });
  for (const [n, k] of [["position", 3], ["normal", 3], ["color", 3], ["mat", 1], ["trk", 3]])
    g.setAttribute(n, new THREE.BufferAttribute(new Float32Array(k * 3), k));
  for (const high of [false, true]) {
    globalThis.GfxQuality = { feature: (n) => high && n === "cloudShadowHi" };
    for (const Builder of [THREE.GLSLNodeBuilder, THREE.WGSLNodeBuilder]) {
      // A layouted TSL function caches its first backend's generated code.
      const lit = makeLit(), m = lit.makeMaterial({});
      assert.equal(m.customProgramCacheKey(), high ? "tlx-lit+weather+cloud" : "tlx-lit+weather");
      const b = new Builder(new THREE.Mesh(g, m), renderer);
      b.scene = new THREE.Scene();
      b.camera = new THREE.PerspectiveCamera();
      b.build();
      for (const uniform of [lit.uniforms.weatherAir, lit.uniforms.deckDrift])
        assert.ok(b.uniforms.fragment.some((entry) => entry.node === uniform), "weather input bound to fragment shader");
      assert.doesNotMatch(b.fragmentShader, /NaN|undefined/);
      m.dispose();
    }
  }
});
