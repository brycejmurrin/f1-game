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

function makeLit(options = {}) {
  const { chunks, lit } = globalThis.TLXShaders;
  return lit(THREE, THREE.TSL, { chunks: chunks(THREE, THREE.TSL), weatherStyle: true, maxLights: 16, sharedUniforms: true, ...options });
}

test("humid hollows collect mist below the circuit reference and leave the approach clear", () => {
  // Run the shader helpers on one colour channel with a neutral sky tint.
  const n = v => ({
    valueOf: () => v, toVar() { return this; },
    mul: b => n(v * b), add: b => n(v + +b), sub: b => n(v - b), oneMinus: () => n(1 - v),
  });
  function sample(y, { base = 0, humidity = 1, mist = 1, distance = 200, dust = 0, wind = 1 } = {}) {
    const TSL = {
      ...THREE.TSL, cameraPosition: { y: n(y) }, vec3: n,
      max: (a, b) => n(Math.max(a, b)), dot: (a, b) => n(a * b),
      mix: (a, b, t) => n(THREE.MathUtils.lerp(+a, +b, +t)),
      smoothstep: (a, b, t) => n(THREE.MathUtils.smoothstep(+t, +a, +b)),
    };
    const U = { weatherAir: { x: mist, z: base }, hazeFlow: { z: n(humidity), w: n(dust), xy: wind }, aerosol: { xyz: 1 } };
    const { valleyLayer, airLight } = globalThis.TLXShaders.pbr({ TSL, U });
    return { density: +valleyLayer(n(y), distance), glow: +airLight(n(1), { xz: 1 }, distance) };
  }
  for (const distance of [0, 55, 75])
    assert.deepEqual(sample(-10, { distance }), { density: 0, glow: 1 });
  const hollow = sample(-8), level = sample(0), slope = sample(8), ridge = sample(30);
  assert.ok(hollow.density > level.density && level.density > slope.density && slope.density > 0);
  assert.ok(hollow.density <= 0.46 && ridge.density === -0.28);
  assert.ok(hollow.glow < level.glow && level.glow < ridge.glow);
  assert.equal(sample(-8, { wind: -1 }).glow, 1);
  assert.equal(sample(-8, { humidity: 0 }).density, sample(0, { humidity: 0 }).density);
  assert.ok(sample(-8, { distance: 120 }).density < level.density);
  assert.ok(sample(30, { dust: 1 }).density > ridge.density);
  assert.deepEqual(sample(912, { base: 920 }), hollow);
  assert.equal(sample(-8, { mist: 0 }).density, 0);
});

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

test("directional air follows the shower, dust washes out, and road fill clears between views", () => {
  const lit = makeLit(), { aerosol, hazeFlow, nightSpill } = lit.uniforms;
  const frame = { sunDir: [0, 1, 0], sunColor: [1, 1, 1] };
  const weatherStyle = { windX: 0, windZ: 0, offsetX: 0, offsetZ: 0, mist: 1, shaft: 0, mistBase: 0,
    tintR: 1.2, tintG: 1, tintB: 0.8, dust: 0.5, humidity: 0.75, front: 0.5, night: 0,
    curtainX: 0, curtainZ: -1, curtain: 0.25, bearingX: 1, bearingZ: 0 };
  lit.updateFrame({ ...frame, weatherStyle });
  assert.deepEqual(hazeFlow.value.toArray(), [0.25, -0.25, 0.75, 0.5]);
  assert.deepEqual(aerosol.value.toArray(), [1.2, 1, 0.8, 0]);
  assert.deepEqual(nightSpill.value.toArray(), [0, 0]);
  const base = Object.freeze([1, 1, 1]);
  for (let i = 0; i < 2; i++) {
    lit.updateFrame({ ...frame, ambientSky: base, skyHorizon: base, cloud: 1, weatherStyle });
    assert.deepEqual(lit.uniforms.ambSky.value.toArray(), [1 + 0.49 * (1.2 - 1), 1, 1 + 0.49 * (0.8 - 1)]);
    assert.deepEqual(lit.uniforms.skyHorizon.value.toArray(), [1 + 0.52 * (1.2 - 1), 1, 1 + 0.52 * (0.8 - 1)]);
  }
  lit.updateFrame({ ...frame, rain: 1, weatherStyle: { ...weatherStyle, night: 1, roadFill: 0.034, curtainX: -1, curtainZ: 0 } });
  assert.deepEqual(hazeFlow.value.toArray(), [-0.25, 0, 0.75, 0]);
  assert.equal(aerosol.value.w, 0.034);
  assert.deepEqual(nightSpill.value.toArray(), [0.76 + 0.55 * 0.5, 1.75 + 0.85 * 0.5]);
  lit.updateFrame({ ...frame, rain: 1, weatherStyle: { ...weatherStyle, night: 1, front: 0, curtain: 0 } });
  assert.equal(hazeFlow.value.lengthSq(), 0.75 ** 2);
  assert.deepEqual(nightSpill.value.toArray(), [0.76, 1.75]);
  assert.equal(aerosol.value.w, 0);
  lit.updateFrame(frame);
  assert.deepEqual(aerosol.value.toArray(), [1, 1, 1, 0]);
  assert.deepEqual(nightSpill.value.toArray(), [0, 0]);
  assert.deepEqual(hazeFlow.value.toArray(), [0, 0, 0, 0]);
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
  for (const [high, lite] of [[false, true], [false, false], [true, false]]) {
    globalThis.GfxQuality = { feature: (n) => high && n === "cloudShadowHi" };
    for (const Builder of [THREE.GLSLNodeBuilder, THREE.WGSLNodeBuilder]) {
      // A layouted TSL function caches its first backend's generated code.
      const lit = makeLit({ lite, aerialPersp: high }), m = lit.makeMaterial({});
      assert.equal(m.customProgramCacheKey(), high ? "tlx-lit+weather+cloud" : "tlx-lit+weather");
      const b = new Builder(new THREE.Mesh(g, m), renderer);
      b.scene = new THREE.Scene();
      b.camera = new THREE.PerspectiveCamera();
      b.build();
      for (const uniform of [lit.uniforms.weatherAir, lit.uniforms.deckDrift, lit.uniforms.hazeFlow, lit.uniforms.aerosol, lit.uniforms.nightSpill])
        assert.ok(b.uniforms.fragment.some((entry) => entry.node === uniform), "weather input bound to fragment shader");
      assert.doesNotMatch(b.fragmentShader, /NaN|undefined/);
      m.dispose();
    }
  }
});

test("ground bounce is independent of zenith light and clears for the next unstyled view", () => {
  const lit = makeLit(), u = lit.uniforms, neutral = Object.freeze([1, 1, 1]);
  const frame = { sunDir: [0, 1, 0], sunColor: neutral, ambientSky: neutral, ambientGround: neutral, skyZenith: neutral, skyHorizon: neutral };
  const weatherStyle = { windX: 0, windZ: 0, offsetX: 0, offsetZ: 0, mist: 0, shaft: 0, mistBase: 0,
    highR: 0.8, highG: 1, highB: 1.1, lowR: 1.2, lowG: 0.9, lowB: 1, earthR: 1, earthG: 1.1, earthB: 0.8 };
  for (let i = 0; i < 2; i++) {
    lit.updateFrame({ ...frame, weatherStyle });
    assert.deepEqual(u.ambGround.value.toArray(), [1, 1.1, 0.8]);
    assert.deepEqual(u.skyZenith.value.toArray(), [0.8, 1, 1.1]);
    assert.deepEqual(u.skyHorizon.value.toArray(), [1.2, 0.9, 1]);
    assert.ok(u.ambSky.value.z > 1 && u.ambSky.value.x < 1);
    assert.deepEqual(u.sunColor.value.toArray(), neutral);
  }
  lit.updateFrame(frame);
  for (const v of [u.skyZenith, u.skyHorizon, u.ambSky, u.ambGround]) assert.deepEqual(v.value.toArray(), neutral);
});
