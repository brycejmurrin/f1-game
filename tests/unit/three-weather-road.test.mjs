// CPU uniforms and Three.js node builders. Rendered contrast needs an actual camera.
import { tlxUtil } from "../helpers/tlx-util-vm.mjs";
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
    curtainX: 0, curtainZ: -1, curtain: 0.25, bearingX: 1, bearingZ: 0, side: 0.4 };
  lit.updateFrame({ ...frame, weatherStyle });
  assert.deepEqual(lit.uniforms.sideLight.value.toArray(), [0.4, 0]);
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
  assert.deepEqual(lit.uniforms.sideLight.value.toArray(), [0, 0]);
  assert.deepEqual(hazeFlow.value.toArray(), [0, 0, 0, 0]);
});

// Evaluate the actual film branch with scalar inputs at a single asphalt sample.
test("storm spray softens the film only on the nearby unpooled road", () => {
  const flag = v => ({ v, and: b => flag(v && b.v) });
  const n = v => ({
    v, valueOf() { return this.v; }, toVar() { return this; },
    mul(b) { return n(this * b); }, add(b) { return n(+this + +b); }, sub(b) { return n(this - b); },
    mulAssign(b) { this.v *= b; }, addAssign(b) { this.v += +b; },
    oneMinus() { return n(1 - this); }, negate() { return n(-this); }, abs() { return n(Math.abs(this)); },
    greaterThan(b) { return flag(this > b); }, lessThan(b) { return flag(this < b); }, equal(b) { return flag(+this === b); },
  });
  const TSL = {
    ...THREE.TSL, float: n, If: (cond, body) => { if (cond.v) body(); },
    dot: (a, b) => n(a * b),
    smoothstep: (lo, hi, x) => n(THREE.MathUtils.smoothstep(+x, lo, hi)),
  };
  function sample({ rain = 1, humidity = 1, front = 0.85, pool = 0, distance = 10, id = 16,
    lateral = 0, repair = false, enabled = 1, wet = 1 } = {}) {
    const U = { rain, hazeFlow: { xy: front, z: humidity }, weatherAir: { w: enabled }, silverstoneSurface: n(+repair) };
    const { dryFilm } = TLXShaders.pbr({ TSL, U, vnoise: () => n(1) });
    const sheen = n(wet);
    const rough = dryFilm({ xz: n(0) }, { y: n(lateral), z: n(6) }, sheen, n(pool), n(distance), n(id), repair && n(0.22));
    return [+sheen, +rough];
  }
  const [storm, broad] = sample(), [rain, narrow] = sample({ front: 0.4 });
  assert.ok(storm >= 0.82 && storm < rain && rain < 0.87);
  assert.ok(0.30 < narrow && narrow < broad && broad <= 0.345);
  assert.ok(sample({ humidity: 0.6 })[0] > storm);
  for (const opts of [{ rain: 0 }, { rain: 0.35 }, { humidity: 0 }, { id: 0 }, { lateral: 7 }])
    assert.deepEqual(sample(opts), [0.87, 0.30]);
  assert.deepEqual(sample({ repair: true }), [0.87, 0.22]);
  assert.deepEqual(sample({ wet: 0 }), [0, 0.30]);
  for (const opts of [{ pool: 1 }, { distance: 115 }, { enabled: 0 }])
    assert.deepEqual(sample(opts), [1, 0.30]);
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
      const lit = makeLit({ lite, aerialPersp: high, circuitSurfaces: high }), m = lit.makeMaterial({});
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

for (const lite of [false, true]) test(`rain suppresses lamp scatter and tints the veil only without airLight, lite=${lite}`, () => {
  const lit = makeLit({ lite }), { lampFog, fogColor, groundMist } = lit.uniforms;
  const fog = Object.freeze([0.3, 0.2, 0.4]);
  const frame = { sunDir: [0, 1, 0], sunColor: [1, 1, 1], lampFog: 1, groundMist: 1, fogColor: fog };
  const style = { windX: 0, windZ: 0, offsetX: 0, offsetZ: 0, shaft: 0, mistBase: 0, mist: 1,
    front: 1, glow: 1, tintR: 0.7, tintG: 1, tintB: 1.2, downpour: 1 };
  lit.updateFrame(frame);
  const base = groundMist.value;
  for (let i = 0; i < 2; i++) {
    lit.updateFrame({ ...frame, weatherStyle: style });
    assert.ok(Math.abs(lampFog.value - 0.4) < 1e-6);
    assert.ok(Math.abs(groundMist.value - base * 0.58) < 1e-6);
    if (lite) assert.ok(fogColor.value.x < fog[0] && fogColor.value.z > fog[2]);
    else assert.deepEqual(fogColor.value.toArray(), fog);
    assert.equal(fogColor.value.y, fog[1]);
  }
  lit.updateFrame({ ...frame, weatherStyle: { ...style, downpour: 0 } });
  assert.equal(lampFog.value, 1);
  assert.equal(groundMist.value, base);
  assert.deepEqual(fogColor.value.toArray(), fog);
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

test("wet sky reflection uses road metres and forgets the tunnel on a track change", () => {
  const shader = makeLit();
  const frame = { sunDir: [0, 1, 0], sunColor: [1, 1, 1], wetness: 1 };
  shader.updateFrame({ ...frame, weatherStyle: { boreStart: 1500, boreEnd: 1750, windX: 0, windZ: 0, offsetX: 0, offsetZ: 0 } });
  assert.deepEqual(shader.uniforms.bore.value.toArray(), [1500, 1750]);
  shader.updateFrame(frame);
  assert.deepEqual(shader.uniforms.bore.value.toArray(), [0, 0]);
});

// Verify camera-relative sky and ground light at selected corners without changing night brightness.
// Space apexes apart on a straight to isolate each camera envelope.
for (const [id, bright, shaded] of [
  ["spa", [4], [2]], ["suzuka", [3, 5], [4, 6]], ["zandvoort", [3, 14], []],
  ["monza", [], [6, 7]], ["silverstone", [13], [11]],
]) test(`${id} corner light follows the camera and preserves neutral luminance`, () => {
  const turns = Array.from({ length: 14 }, (_, i) => (i + 1) / 16);
  const track = { def: { id, turns }, n: 16, total: 8000, px: Array.from({ length: 16 }, (_, i) => i * 500), pz: Array(16).fill(0) };
  const G = { track, camEye: [0, 2, 0], frameSky: { cloud: 0.8 }, clamp: (x, a, b) => Math.max(a, Math.min(b, x)) };
  const { weatherStyle } = tlxUtil().createWeather(G);
  function at(turn, distance) {
    G.camEye[0] = track.px[turn];
    G.camEye[2] = distance;
    return { ...weatherStyle() };
  }
  for (const turn of [...bright, ...shaded]) {
    for (const sky of [{}, { stratus: 1 }, { firstLight: 1 }, { lastLight: 1 }]) {
      G.frameSky = { cloud: 0.8, ...sky };
      const far = at(turn, 400), near = at(turn, 70), apex = at(turn, 0);
      for (const k of ["side", "shaft"]) {
        const sign = bright.includes(turn) ? 1 : -1;
        assert.ok(sign * (apex[k] - near[k]) > 0 && sign * (near[k] - far[k]) > 0);
      }
      for (const lobe of ["high", "low", "earth"]) {
        const [r, g, b] = ["R", "G", "B"].map(c => apex[lobe + c]);
        assert.ok([r, g, b].every(c => c >= 0.5 && c <= 1.5));
        assert.ok(Math.abs(0.2126 * r + 0.7152 * g + 0.0722 * b - 1) < 1e-12);
        assert.notEqual(r, far[lobe + "R"]);
      }
      assert.deepEqual(at(turn, 400), far);
    }
    G.frameSky = { cloud: 0.8, stars: 1 };
    assert.deepEqual(at(turn, 0), at(turn, 400));
  }
});

test("Monaco returns wet-night light to the road and clears it on weather and track changes", () => {
  const G = { track: { def: { id: "monaco" } }, frameSky: { stars: 1 }, clamp: (x, a, b) => Math.max(a, Math.min(b, x)) };
  const { weatherStyle } = tlxUtil().createWeather(G);
  const dry = weatherStyle().roadFill;
  G.frameSky.dampAir = 1;
  assert.ok(weatherStyle().roadFill > dry);
  G.frameSky.dampAir = 0;
  assert.equal(weatherStyle().roadFill, dry);
  G.track = { def: { id: "singapore" } };
  const street = weatherStyle().roadFill;
  G.frameSky.dampAir = 1;
  assert.equal(weatherStyle().roadFill, street);
});

test("Paul Ricard fills gaps between lamps only under the selected night skies", () => {
  const G = { track: { def: { id: "paul_ricard" } }, frameSky: {}, clamp: (x, a, b) => Math.max(a, Math.min(b, x)) };
  const { weatherStyle } = tlxUtil().createWeather(G);
  const road = (sky) => {
    G.frameSky = sky;
    return weatherStyle().roadFill;
  };
  const dry = road({ stars: 1 });
  const wet = road({ stars: 1, dampAir: 1 });
  const overcast = road({ stars: 1, stratus: 1 });
  const fog = road({ stars: 1, fogBank: 1 });
  assert.ok(wet > overcast && overcast > fog && fog > dry);
  assert.equal(road({ dampAir: 1, stratus: 1, fogBank: 1 }), road({}));
  assert.equal(road({ stars: 1 }), dry);
});

test("Brands Hatch dawn return fades with clear sky and resets on a circuit change", () => {
  const G = { track: { def: { id: "brands_hatch" } }, frameSky: {}, clamp: (x, a, b) => Math.max(a, Math.min(b, x)) };
  const { weatherStyle } = tlxUtil().createWeather(G);
  const road = (sky) => {
    G.frameSky = sky;
    return weatherStyle().roadFill;
  };
  const clear = road({ firstLight: 1 });
  const wet = road({ firstLight: 1, dampAir: 1 });
  assert.ok(clear > wet);
  assert.ok(Math.abs(road({ firstLight: 1, dampAir: 0.5 }) - (clear + wet) / 2) < 1e-8);
  assert.equal(road({ firstLight: 1, rainBand: 0.5, stratus: 0.5 }), wet);
  assert.equal(road({ firstLight: 1, rainBand: 1, stormFront: 1 }), wet);
  assert.equal(road({}), 0);
  G.track = { def: { id: "spa" } };
  assert.equal(road({ firstLight: 1 }), wet);
});

test("Baku returns extra pavement light in night fog and releases it when fog clears", () => {
  const G = { track: { def: { id: "baku" } }, frameSky: { stars: 1 }, clamp: (x, a, b) => Math.max(a, Math.min(b, x)) };
  const { weatherStyle } = tlxUtil().createWeather(G);
  const dry = weatherStyle().roadFill;
  G.frameSky.fogBank = 1;
  assert.ok(Math.abs(weatherStyle().roadFill - dry - 0.018) < 1e-8);
  G.frameSky = { fogBank: 1 };
  assert.equal(weatherStyle().roadFill, 0);
  G.frameSky = { stars: 1 };
  assert.equal(weatherStyle().roadFill, dry);
});
