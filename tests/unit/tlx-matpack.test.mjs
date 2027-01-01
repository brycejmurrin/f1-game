/* tlx-matpack.test.mjs — TLXMatPack (js/render/three/tlx-matpack.js, carved from tlx.js in #7875 PR B2, #7335 P3):
 * the placeholder arrays tsl-lit binds at factory time, the owned-texture release and placeholder rebind of
 * setMaterialMaps, materialMapState, the lit factory read at call time, tlx.js's wiring and the load order. The async
 * readback token over the real Assets loader is assets-pack.test.mjs's tlxPackRig; the strip release is
 * tlx-pack-decal-7460; the readback's partial-layer rule is tlx-hunt-5699 row 3. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import v8 from "node:v8";
import vm from "node:vm";
import { fileURLToPath, pathToFileURL } from "node:url";
import { ROOT } from "../helpers/root.mjs";
import { tlxUtil } from "../helpers/tlx-util-vm.mjs";

const rel = "js/render/three/tlx-matpack.js";
const SRC = fs.readFileSync(path.join(ROOT, rel), "utf8");
const TLX = fs.readFileSync(path.join(ROOT, "js/render/three/tlx.js"), "utf8");
const THREE = await import(pathToFileURL(path.join(ROOT, "vendor/three-0.187.0/three.core.min.js")).href);

const FACTORY = vm.runInThisContext("(function (localStorage, TLXUtil) {" + SRC + "\nreturn TLXMatPack;\n})", { filename: path.join(ROOT, rel) });
const load = () => FACTORY({ getItem: () => null }, tlxUtil());
const rig = ({ arrayNearest = false, lit = undefined, three = THREE } = {}) => {
  const st = { bound: [], lit: lit === undefined ? null : lit };
  if (lit === undefined) st.lit = { setMaterialMaps: (m) => st.bound.push(m), uniforms: { matTexScale: { array: new Float32Array([0, 2, 0, 1.5]) } } };
  const mp = load().create({ THREE: three, arrayNearest, anisotropy: () => 4, lit: () => st.lit });
  return { mp, st };
};
const tex = () => { const t = new THREE.DataArrayTexture(new Uint8Array(4 * 17), 1, 1, 17); let n = 0; t.addEventListener("dispose", () => n++); t.freed = () => n; return t; };

test("surface: create(), frozen; the instance's members", () => {
  const T = load();
  assert.deepEqual(Object.keys(T), ["create"]);
  assert.ok(Object.isFrozen(T));
  assert.deepEqual(Object.keys(rig().mp).sort(), ["createTextureArray", "maps", "materialMapState", "ownedAlbedo", "setMaterialMaps"]);
});

test("placeholders: 1×1×14 (one per MAT slot, #13669) mid-grey albedo / flat normal, sampled like createTextureArray (repeat, trilinear, anisotropy)", () => {
  const { mp } = rig();
  const { albedo, normal } = mp.maps;
  assert.ok(albedo.isDataArrayTexture && normal.isDataArrayTexture);
  assert.deepEqual([albedo.image.width, albedo.image.height, albedo.image.depth], [1, 1, 14]);
  assert.deepEqual([...albedo.image.data.subarray(0, 4)], [128, 128, 128, 255]);
  assert.deepEqual([...normal.image.data.subarray(52, 56)], [128, 128, 255, 255]);
  assert.equal(albedo.colorSpace, THREE.NoColorSpace);
  assert.equal(albedo.wrapS, THREE.RepeatWrapping);
  assert.equal(albedo.minFilter, THREE.LinearMipmapLinearFilter);
  assert.equal(albedo.anisotropy, 4);
  const near = rig({ arrayNearest: true }).mp.maps.albedo;
  assert.equal(near.wrapS, THREE.ClampToEdgeWrapping, "_arrayNearest keeps the DataTexture defaults");
  assert.equal(near.minFilter, THREE.NearestFilter);
});

test("placeholders: a THREE that cannot build them leaves maps null (tsl-lit compiles the baked path out)", () => {
  const broken = Object.assign({}, THREE, { DataArrayTexture: class { constructor() { throw new Error("no arrays"); } } });
  const { mp, st } = rig({ three: broken });
  assert.equal(mp.maps, null);
  mp.setMaterialMaps(null);
  assert.deepEqual(st.bound, [null], "no placeholders to restore: the lit factory is told null");
});

test("setMaterialMaps: owns the bound pack, releases it on replace / unload, rebinds placeholders for a missing slot", () => {
  const { mp, st } = rig();
  const a = tex(), n = tex();
  mp.setMaterialMaps({ albedo: a, normal: n, scales: [1] });
  assert.equal(st.bound.at(-1).albedo, a);
  assert.equal(mp.ownedAlbedo(), a);
  assert.deepEqual(mp.materialMapState(), { albedo: true, normal: true, layers: 2, scales: [0, 2, 0, 1.5] });
  const a2 = tex();
  mp.setMaterialMaps({ albedo: a2, normal: null });   // an albedo-only pack
  assert.equal(a.freed(), 1); assert.equal(n.freed(), 1);
  assert.equal(st.bound.at(-1).albedo, a2);
  assert.equal(st.bound.at(-1).normal, mp.maps.normal, "the missing slot samples the placeholder, not a freed texture");
  mp.setMaterialMaps({ albedo: a2, normal: null });   // re-passing an owned texture keeps it
  assert.equal(a2.freed(), 0);
  mp.setMaterialMaps(null);
  assert.equal(a2.freed(), 1);
  assert.deepEqual(st.bound.at(-1), { albedo: mp.maps.albedo, normal: mp.maps.normal }, "unload restores the placeholders");
  assert.equal(mp.ownedAlbedo(), null);
  assert.equal(mp.materialMapState().albedo, false);
});

test("a failed async material replacement keeps the bound normal and releases unbound arrays", async () => {
  const { mp, st } = rig();
  const albedo = tex(), normal = tex();
  mp.setMaterialMaps({ albedo, normal });
  async function fail(reuse) {
    const a = tex(), n = reuse ? normal : tex();
    const refs = [new WeakRef(a.image.data.buffer), new WeakRef(n.image.data.buffer)];
    a.pending = true;
    a.ready = Promise.resolve().then(() => {
      a.pending = false; a._freed = true; a.dispose();
      return false;
    });
    mp.setMaterialMaps({ albedo: a, normal: n });
    await a.ready;
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(a.freed(), 1);
    assert.equal(n.freed(), reuse ? 0 : 1);
    return refs;
  }
  await fail(true);
  const refs = await fail(false);
  v8.setFlagsFromString("--expose-gc");
  const collect = vm.runInNewContext("gc");
  for (let i = 0; i < 4; i++) { await new Promise(resolve => setImmediate(resolve)); collect(); }
  assert.deepEqual(refs.map(r => !!r.deref()), [false, false]);
  assert.equal(st.bound.length, 1);
  assert.equal(st.bound[0].normal, normal);
  mp.setMaterialMaps(null);
  assert.deepEqual([albedo.freed(), normal.freed()], [1, 1]);
});

test("the lit factory is read at call time: none yet is a no-op, a later one binds", () => {
  const { mp, st } = rig({ lit: null });
  const a = tex();
  mp.setMaterialMaps({ albedo: a, normal: null });
  assert.equal(mp.ownedAlbedo(), null, "no lit: nothing adopted");
  assert.deepEqual(mp.materialMapState(), { albedo: false, normal: false, layers: 0, scales: [] });
  const bound = [];
  st.lit = { setMaterialMaps: (m) => bound.push(m) };
  mp.setMaterialMaps({ albedo: a, normal: null });
  assert.equal(bound.length, 1); assert.equal(mp.ownedAlbedo(), a);
});

test("createTextureArray: no size or no images is null", () => {
  const { mp } = rig();
  assert.equal(mp.createTextureArray(0, []), null);
  assert.equal(mp.createTextureArray(2, null), null);
});

test("tlx.js wiring: placeholders built before the lit factory, the three members handed on, __tlx reads ownership", () => {
  const at = TLX.indexOf("const _mp = TLXMatPack.create({ THREE, arrayNearest: _arrayNearest, anisotropy: materialArrayAnisotropy, lit: () => lit });");
  assert.ok(at > 0);
  assert.ok(at < TLX.indexOf("const litCtx = {"), "the placeholders exist when tsl-lit binds its texture nodes");
  assert.match(TLX, /createTextureArray: _mp\.createTextureArray,\n\s*setMaterialMaps: _mp\.setMaterialMaps,\n\s*materialMapState: _mp\.materialMapState,/);
  assert.match(TLX, /matOwnedAlbedo: \{ get: \(\) => _mp\.ownedAlbedo\(\) \}/);
  for (const gone of ["function readbackTextureLayers(", "function fill2dLayer(", "apex26.tlxPackAsync", "_matBindGen", "matPlaceAlbedo"])
    assert.ok(!TLX.includes(gone), `${gone} lives in tlx-matpack.js now`);
});

test("the lit factory is handed the pack's own maps", () => {
  const handed = [];
  const shaders = { lit(_three, _tsl, ctx) { handed.push(ctx); return { setMaterialMaps() {} }; } };
  const ctx = vm.createContext({
    window: { TLXShaders: shaders }, TLXShaders: shaders, chunks: {},
    shadowSys: null, TSL: { mrt: null }, renderer: { setMRT() {} }, envRT: null,
    lampGrid: null, garageProbeRequested: false,
    _feat: () => false, _sharedUniforms: true, _apexTier: false, _gfxx: () => false,
    _tier: { lite: true }, LightBudget: { LITE: 16, tlxSlots: () => 16 },
    isMobile: false, isWebGPU: () => false, ENV_SIZE: 64, THREE, lit: null,
    TLXMatPack: load(), _arrayNearest: false, materialArrayAnisotropy: () => 4,
    Log: { warn() {} },
  });
  const mapsFrom = "      const _mp = TLXMatPack.create({ THREE, arrayNearest: _arrayNearest, anisotropy: materialArrayAnisotropy, lit: () => lit });";
  const mapsAt = TLX.indexOf(mapsFrom);
  const mapsEnd = TLX.indexOf("      const matMaps = _mp.maps;", mapsAt);
  assert.ok(mapsAt > 0 && mapsEnd > mapsAt, "matMaps binding moved — check this test, not the code");
  vm.runInContext(TLX.slice(mapsAt, mapsEnd + "      const matMaps = _mp.maps;".length) + "\nthis._mp = _mp; this.matMaps = matMaps;", ctx, { filename: "vm-snippet:tlx-matmaps-bind" });
  const from = "          const litCtx = {";
  const a = TLX.indexOf(from), b = TLX.indexOf("\n        }", a);
  assert.ok(a > 0 && b > a, "litCtx factory slice moved — check this test, not the code");
  vm.runInContext(TLX.slice(a, b), ctx, { filename: "vm-snippet:tlx-lit-maps" });
  assert.equal(handed.length, 1);
  assert.equal(handed[0].matMaps, ctx._mp.maps);
  assert.equal(handed[0].matMaps.albedo, ctx._mp.maps.albedo);
  assert.equal(handed[0].matMaps.normal, ctx._mp.maps.normal);
});

test("load order: tlx-matpack.js is in DEFERRED.three before tlx.js", async () => {
  const M = (await import(pathToFileURL(path.join(ROOT, "tools/manifest.cjs")).href)).default;
  const three = M.DEFERRED.three;
  assert.ok(three.indexOf(rel) >= 0 && three.indexOf(rel) < three.indexOf("js/render/three/tlx.js"));
});
