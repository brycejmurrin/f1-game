// Real TSL graphs on the Node builders. These check the shader and CPU uploads, not GPU pixels.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { pathToFileURL } from "node:url";
import { ROOT } from "../helpers/root.mjs";
import { makeFakeGL, installThreeGlobals } from "../helpers/fake-webgl2.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { seedTlxUtil } from "../helpers/tlx-util-vm.mjs";

seedTlxUtil();
installThreeGlobals();
const THREE = await import(pathToFileURL(path.join(ROOT, "vendor/three-0.187.0/three.webgpu.min.js")).href);
for (const src of ["js/render/three/tsl-chunks.js", "js/render/three/tsl-sky.js"]) {
  vm.runInThisContext(fs.readFileSync(path.join(ROOT, src), "utf8"), { filename: absSrc(src) });
}
const { sky, chunks } = globalThis.TLXShaders;
const weatherStyle = {
  windX: -0.003, windZ: 0.002, offsetX: 2, offsetZ: 7, bearingX: 0.6, bearingZ: -0.8,
  stretch: 2, tower: 0.88, dust: 0.11, humidity: 0.94, tintR: 0.8, tintG: 1.1, tintB: 1.2,
  highR: 0.79, highG: 1.08, highB: 1.22, lowR: 1.38, lowG: 0.92, lowB: 0.87,
  front: 0.93, curtain: 0.73, form: 0.59, glow: 0.63,
};

test("sky phase tracks the shadow field, separates local showers and clears the preceding track", (t) => {
  const nodes = [];
  const tsl = { ...THREE.TSL, uniform(value) {
    const u = THREE.TSL.uniform(value);
    nodes.push(u);
    return u;
  } };
  const dome = sky(THREE, tsl, { weatherStyle: true, chunks: chunks(THREE, tsl) });
  t.after(() => dome.dispose());
  const vecs = (x, y) => nodes.filter(({ value: v }) => v?.isVector2 && v.x === x && v.y === y);
  const frame = { time: 10, cloudSpeed: 2, cloud: 0.84, stars: 1, weatherStyle };
  dome.update(frame);
  const curtain = nodes.find(({ value }) => value === weatherStyle.curtain);
  assert.ok(curtain, "local rain weight reaches the shader");
  const bank = nodes.find(({ value: v }) => v?.isVector4 && v.y === 0.88);
  const tint = nodes.find(({ value: v }) => v?.isVector3 && v.x === 0.8 && v.z === 1.2);
  assert.deepEqual(bank.value.toArray(), [3 / Math.sqrt(2), 0.88, 0.11, 0.94]);
  assert.deepEqual(tint.value.toArray(), [0.8, 1.1, 1.2]);
  const deck = nodes.map(n => n.value).filter(v => v?.isVector3 && (v.x === 0.79 || v.x === 1.38));
  assert.deepEqual(deck.map(v => v.toArray()), [[0.79, 1.08, 1.22], [1.38, 0.92, 0.87]]);
  const [drift] = vecs(2 + 20 * weatherStyle.windX, 7 + 20 * weatherStyle.windZ);
  assert.ok(drift, "wind and phase share the cloud plane units");
  assert.equal(vecs(0.6, -0.8).length, 2, "curtain begins at the front");
  dome.update({ ...frame, cloudSpeed: 0, weatherStyle: { ...weatherStyle, curtainX: 0, curtainZ: -1 } });
  assert.deepEqual(drift.value.toArray(), [2, 7]);
  assert.equal(vecs(0.6, -0.8).length, 1);
  assert.equal(vecs(0, -1).length, 1);
  for (const weight of [0.31, 0.0005, 0]) {
    dome.update({ ...frame, cloudSpeed: 0, weatherStyle: { ...weatherStyle, curtainX: 0, curtainZ: -1, curtain: weight } });
    assert.equal(curtain.value, weight);
    assert.equal(vecs(0, -1).length, 1, "fading rain stays over the local cell");
    assert.deepEqual(drift.value.toArray(), [2, 7]);
  }
  dome.update({ ...frame, weatherStyle: { ...weatherStyle, stretch: 0.8, tower: 0.19 } });
  assert.deepEqual(bank.value.toArray(), [3 / Math.sqrt(0.8), 0.19, 0.11, 0.94]);
  dome.update({ time: 10 });
  assert.equal(curtain.value, 0);
  assert.deepEqual(bank.value.toArray(), [0, 0, 0, 0]);
  assert.deepEqual(tint.value.toArray(), [1, 1, 1]);
  assert.deepEqual(deck.map(v => v.toArray()), [[1, 1, 1], [1, 1, 1]]);
  assert.deepEqual(drift.value.toArray(), [10 * 0.0028, 10 * 0.0011]);
  assert.equal(vecs(0.6, -0.8).length + vecs(0, -1).length, 0);
});

test("twilight arch, upper night gradient and cirrus obey the sky, fog and cloud controls", (t) => {
  const vectors = [];
  const tsl = { ...THREE.TSL, uniform(value) {
    if (value?.isVector4) vectors.push(value);
    return THREE.TSL.uniform(value);
  } };
  const dome = sky(THREE, tsl, { weatherStyle: true, chunks: chunks(THREE, tsl) });
  t.after(() => dome.dispose());
  const frame = { sunDir: [0.98, 0.18, 0], stars: 0, cloud: 0.35, weatherStyle };
  dome.update(frame);
  const layers = vectors.find(v => v.y > 0 && v.z === 0 && v.w > 0);
  assert.ok(layers, "low sun over broken clouds");
  const arch = layers.y, high = layers.w;
  dome.update({ ...frame, fogBank: 0.5 });
  assert.equal(layers.y, arch / 2);
  assert.equal(layers.w, high / 2);
  dome.update({ ...frame, stars: 1 });
  assert.equal(layers.y + layers.w, 0);
  assert.ok(layers.z > 0);
  const fullNight = layers.z;
  dome.update({ ...frame, stars: 0.5 });
  assert.equal(layers.z, fullNight / 2);
  dome.update({ ...frame, cloud: 1 });
  assert.equal(layers.y + layers.z + layers.w, 0);
  dome.update({ ...frame, cloud: 0 });
  assert.equal(layers.w, 0);
  dome.update({ ...frame, cloudDef: 0 });
  assert.equal(layers.w, 0);
  dome.update({ ...frame, sunDir: [0, 1, 0] });
  assert.equal(layers.y + layers.z, 0);
  assert.ok(layers.w > 0);
  dome.update({ ...frame, weatherStyle: null });
  assert.equal(layers.lengthSq(), 0);
});

test("sunlit openings share the aerial shaft envelope and close under fog, fronts and night", (t) => {
  const nodes = [];
  const tsl = { ...THREE.TSL, uniform(value) {
    const u = THREE.TSL.uniform(value);
    nodes.push(u);
    return u;
  } };
  const dome = sky(THREE, tsl, { weatherStyle: true, chunks: chunks(THREE, tsl) });
  t.after(() => dome.dispose());
  const style = { ...weatherStyle, shaft: 0.76, front: 0 };
  const frame = { time: 8, cloud: 0.5, cloudSpeed: 0, sunDir: [0.6, 0.8, 0], weatherStyle: style };
  dome.update(frame);
  const clear = style.shaft * 0.85;
  const light = nodes.find(({ value: v }) => v?.isVector2 && v.y === clear * 0.14).value;
  const width = light.x;
  assert.ok(width > 0 && width < 1);
  dome.update({ ...frame, sunDir: [0.99, 0.15, 0] });
  assert.ok(light.y > clear * 0.14, "low sun brightens the edges");
  dome.update({ ...frame, fogBank: 1 });
  assert.ok(light.x < width * 0.2);
  style.front = 1;
  dome.update(frame);
  assert.deepEqual(light.toArray(), [0, 0]);
  style.front = 0;
  dome.update(frame);
  assert.equal(light.x, width);
  for (const override of [{ stars: 1 }, { weatherStyle: null }, { cloudDef: 0 }]) {
    dome.update({ ...frame, ...override });
    assert.deepEqual(light.toArray(), [0, 0]);
  }
});

test("local haze and grid light follow the camera, with no history across sector or circuit cuts", () => {
  const track = { def: { id: "spa" }, n: 4, total: 5000,
    px: [0, 700, 1200, 500], py: [25, 0, 80, 45], pz: [0, 0, 900, 800] };
  const G = { track, frameSky: { stars: 1, rainBand: 1 }, clamp: (v, a, b) => Math.min(b, Math.max(a, v)) };
  const { weatherStyle } = globalThis.TLXUtil.createWeather(G);
  const at = (x, z) => {
    G.camEye = [x, 4, z];
    return { ...weatherStyle() };
  };
  const grid = at(0, 0), hollow = at(700, 0), ridge = at(1200, 900);
  assert.ok(hollow.humidity > ridge.humidity && hollow.mist > ridge.mist);
  assert.ok(hollow.tintR < ridge.tintR);
  assert.ok(grid.glow > ridge.glow);
  assert.deepEqual(at(700, 0), hollow);
  assert.deepEqual(at(0, 0), grid);
  assert.ok(Math.abs(at(-549, 0).glow - at(-551, 0).glow) < 0.00001);
  G.track = { ...track, def: { id: "singapore" }, py: [0, 0, 0, 0] };
  assert.equal(at(700, 0).humidity, at(1200, 900).humidity);
  assert.ok(at(0, 0).tintR > at(1200, 900).tintR);
  G.track = track;
  assert.deepEqual(at(0, 0), grid);
});

for (const vol of [false, true]) test(`weather sky builds for both backends, volumetric = ${vol}`, async (t) => {
  const fg = makeFakeGL();
  const renderer = new THREE.WebGPURenderer({ canvas: fg.canvas, context: fg.gl, forceWebGL: true });
  await renderer.init();
  t.after(() => renderer.dispose());
  renderer.backend.utils.getTextureSampleData = () => ({ primarySamples: 1 });
  const prev = globalThis.GfxQuality;
  globalThis.GfxQuality = { feature: (key) => vol && (key === "skyAtmo" || key === "cloudsVol") };
  t.after(() => { if (prev === undefined) delete globalThis.GfxQuality; else globalThis.GfxQuality = prev; });
  for (const Builder of [THREE.WGSLNodeBuilder, THREE.GLSLNodeBuilder]) {
    // Three caches parsed layout functions on the graph. Give each language a fresh factory.
    const dome = sky(THREE, THREE.TSL, { chunks: chunks(THREE, THREE.TSL), cache: vol, cacheSize: 64, weatherStyle: true });
    const material = new THREE.MeshBasicNodeMaterial(), geometry = new THREE.PlaneGeometry();
    t.after(() => { dome.dispose(); material.dispose(); geometry.dispose(); });
    material.fragmentNode = dome.node;
    const builder = new Builder(new THREE.Mesh(geometry, material), renderer);
    builder.camera = new THREE.PerspectiveCamera();
    builder.scene = new THREE.Scene();
    builder.build();
    assert.equal(builder.fragmentShader.includes("apexSkyCloudVol"), vol);
    assert.match(builder.fragmentShader, /0\.024/, "shelf edge");
    assert.match(builder.fragmentShader, /0\.032/, "rain veil");
    assert.doesNotMatch(builder.fragmentShader, /NaN|undefined/);
  }
});

test("regional sky optics separate dry dust, high terrain and low-sun showers", (t) => {
  const nodes = [];
  const tsl = { ...THREE.TSL, uniform(value) {
    const u = THREE.TSL.uniform(value);
    nodes.push(u);
    return u;
  } };
  const dome = sky(THREE, tsl, { weatherStyle: true, chunks: chunks(THREE, tsl) });
  t.after(() => dome.dispose());
  const G = { clamp: (v, a, b) => Math.min(b, Math.max(a, v)) };
  const { weatherStyle: resolve } = globalThis.TLXUtil.createWeather(G);
  function view(id, weather = {}, height = 0) {
    G.track = { def: { id }, n: 2, py: [0, height] };
    G.frameSky = { cloud: 0.44, sunDir: [0.96, 0.28, 0], ...weather };
    dome.update({ ...G.frameSky, weatherStyle: resolve() });
  }
  view("bahrain", { stratus: 1 });
  const v = nodes.find(({ value: a }) => a?.isVector3 && a.x === 1 && a.y === 0 && a.z === 0).value;
  const off = () => assert.deepEqual(v.toArray(), [0, 0, 0]);
  view("qatar");
  assert.ok(v.x > 0 && v.x < 1);
  view("singapore", { stratus: 1 }); off();
  view("fuji", {}, 70);
  assert.ok(v.y > 0.5 && !v.x);
  view("redbull", {}, 60);
  assert.ok(v.y > 0.5);
  view("fuji"); off();
  view("sepang", { rainBand: 0.6 });
  assert.ok(v.z > 0.9 && !v.x && !v.y);
  for (const change of [{ stars: 1 }, { sunDir: [0, 1, 0] }, { stormFront: 1 }, { fogBank: 1 }]) {
    view("sepang", { rainBand: 0.6, ...change }); off();
  }
  view("bahrain", { rainBand: 1, stormFront: 1 }); off();
  dome.update({ cloud: 0.5 }); off();
});

test("every circuit has a distinct downpour palette at each time and resets on clearing", () => {
  const G = { clamp: (x, a, b) => Math.max(a, Math.min(x, b)), frameSky: {} };
  const { weatherStyle } = globalThis.TLXUtil.createWeather(G);
  const files = fs.readdirSync(path.join(ROOT, "js/circuits")).filter(f => f.endsWith(".js"));
  const palette = s => [s.tintR, s.tintG, s.tintB];
  for (const sky of [{}, { firstLight: 1 }, { lastLight: 1 }, { stars: 1 }]) {
    const rain = new Set(), storms = new Set();
    for (const file of files) {
      G.track = { def: { id: file.slice(0, -3) } };
      G.frameSky = { ...sky };
      const clear = palette(weatherStyle());
      for (const weight of [0.25, 0.5, 0.75, 1]) {
        G.frameSky.rainBand = weight;
        assert.equal(weatherStyle().downpour, weight);
        assert.ok(palette(weatherStyle()).every(v => v >= 0.6 && v <= 1.4));
      }
      const shower = palette(weatherStyle());
      rain.add(shower.join("/"));
      G.frameSky.stormFront = 1;
      const storm = palette(weatherStyle());
      assert.notDeepEqual(shower, storm, file);
      storms.add(storm.join("/"));
      G.frameSky = { ...sky };
      assert.deepEqual(palette(weatherStyle()), clear);
      assert.equal(weatherStyle().downpour, 0);
    }
    assert.equal(rain.size, files.length);
    assert.equal(storms.size, files.length);
  }
});

test("rain adds no lamp hue to the tint, warms dusty circuits and greens humid ones", () => {
  const G = { clamp: (x, a, b) => Math.max(a, Math.min(x, b)), frameSky: {} };
  const { weatherStyle } = globalThis.TLXUtil.createWeather(G);
  let compared = 0;
  for (const id of ["singapore", "vegas", "spa", "bahrain", "monaco"]) {
    G.track = { def: { id } };
    const at = sky => { G.frameSky = sky; const s = weatherStyle(); return [s.tintR, s.tintG, s.tintB]; };
    const day = at({}), wetDay = at({ rainBand: 0.5 }), night = at({ stars: 1 }), wetNight = at({ stars: 1, rainBand: 0.5 });
    for (let i = 0; i < 3; i++) {
      if ([day, wetDay, night, wetNight].some(c => c[i] <= 0.6 || c[i] >= 1.4)) continue;
      compared++;
      assert.ok(Math.abs((wetDay[i] - day[i]) - (wetNight[i] - night[i])) < 1e-9, `${id} channel ${i}`);
    }
  }
  assert.ok(compared >= 10, `${compared} unclamped channels`);
  const shift = id => {
    G.track = { def: { id } };
    G.frameSky = {};
    const { tintR, tintG } = weatherStyle();
    G.frameSky = { rainBand: 1 };
    const s = weatherStyle();
    return [s.tintR - tintR, s.tintG - tintG];
  };
  const desert = shift("bahrain"), forest = shift("sepang");
  assert.ok(desert[0] > 0, `Bahrain red ${desert[0]}`);
  assert.ok(forest[0] < 0 && forest[1] > desert[1] + 0.05, `Sepang ${forest}, Bahrain ${desert}`);
});
