/* Chunk floodlight shadow (#7919 R16). Desktop per-chunk surfaces sample the mapped
 * floodlight: lampShadowIdx is a frame.lights slot, the chunk idx tex stores track
 * ids, and lampTrackIndex joins them by the verbatim position. A phone builds no
 * lamp map, so its chunked lit graph stays the pre-change program.
 *
 * Run: node --test tests/unit/chunk-floodlight-shadow.test.mjs
 */
import { createHash } from "node:crypto";
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { pathToFileURL } from "node:url";
import { makeFakeGL, installThreeGlobals } from "../helpers/fake-webgl2.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { withTlxUtil } from "../helpers/tlx-util-vm.mjs";
import { ROOT, read } from "../helpers/root.mjs";

function loadShaders(ctx) {
  for (const f of ["js/lighting/knobs.js", "js/render/shared/post-common.js", "js/render/shared/light-budget.js",
    "js/render/three/tlx-shadow.js", "js/render/three/tsl-road-marks.js", "js/render/three/tsl-pbr.js", "js/render/three/tsl-lit.js"])
    vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  return ctx;
}

test("lampTrackIndex maps a frame slot onto the track set; a tail or a miss does not", () => {
  const ctx = loadShaders(vm.createContext(withTlxUtil({ window: {}, Math, Number })));
  const { lampTrackIndex, chunkSlotFor } = ctx.window.TLXShaders;
  const all = new Float32Array(10 * 15);
  all[4 * 15] = 30; all[4 * 15 + 1] = 8; all[4 * 15 + 2] = -4;
  all[9 * 15] = 1; all[9 * 15 + 1] = 2; all[9 * 15 + 2] = 3;
  const frame = new Float32Array(6 * 15);
  frame[0] = 99; frame[1] = 99; frame[2] = 99;
  frame[2 * 15] = 30; frame[2 * 15 + 1] = 8; frame[2 * 15 + 2] = -4;
  frame[5 * 15] = 30; frame[5 * 15 + 1] = 8; frame[5 * 15 + 2] = -4;
  assert.equal(lampTrackIndex(all, frame, 2, 0), 4);
  assert.equal(lampTrackIndex(all, frame, 0, 0), -1, "a frame lamp with no track twin");
  assert.equal(lampTrackIndex(all, frame, 5, 4), -1, "a tail slot is not a track lamp");
  assert.equal(lampTrackIndex(null, frame, 2, 0), -1);
  // Fixed slot table: local index -> track id. Slot 1 holds the mapped lamp.
  const table = [9, 4, 2];
  assert.equal(chunkSlotFor(table, 4), 1);
  assert.equal(chunkSlotFor(table, 7), -1);
  assert.equal(table[chunkSlotFor(table, lampTrackIndex(all, frame, 2, 0))], 4,
    "the chunk fragment on that slot reads row == lampShadowTrack, so the shadow sample runs");
  assert.notEqual(table[0], lampTrackIndex(all, frame, 2, 0), "a neighbour slot is a different lamp");
});

test("updateFrame uploads the mapped lamp's track id from the fixed position match", async () => {
  const THREE = await import(pathToFileURL(`${ROOT}/vendor/three-0.187.0/three.core.min.js`).href);
  const ctx = vm.createContext(withTlxUtil({
    window: {}, Log: { warn() {} }, Float32Array, Math, Array, Object, Number,
  }));
  loadShaders(ctx);
  const mk = () => new Proxy(function () {}, {
    get: (t, k) => (k === Symbol.toPrimitive ? () => 0 : k === "then" ? undefined : mk()),
    apply: () => mk(), construct: () => mk(), set: () => true,
  });
  const holder = (value) => ({ value, setGroup() { return this; } });
  const TSL = new Proxy({}, { get: (t, k) => (k === "uniform" || k === "uniformArray" ? holder : mk()) });
  const S = {
    enabled: true, carEnabled: false, lampEnabled: true, lampArmed: true, lampIdx: 2, pcssEnabled: false,
    lightVP: new Float32Array(16), carLightVP: new Float32Array(16), lampLightVP: new Float32Array(16),
  };
  const lit = ctx.window.TLXShaders.lit(THREE, TSL, {
    chunks: { hash21: mk(), vnoise: mk(), vnoiseGrad: mk(), ignoise: mk(), smoothstepDown: mk(), luma601: mk() },
    shadow: { S, sunTex: {}, lampTex: {}, sunSize: 2048, lampSize: 512 }, maxLights: 16,
  });
  const all = new Float32Array(10 * 15);
  all[4 * 15] = 30; all[4 * 15 + 1] = 8; all[4 * 15 + 2] = -4;
  const lights = new Float32Array(3 * 15);
  lights[2 * 15] = 30; lights[2 * 15 + 1] = 8; lights[2 * 15 + 2] = -4;
  lit.updateFrame({ sunDir: [0, 1, 0], sunColor: [1, 1, 1], lights, allLights: all, tune: null });
  assert.equal(lit.uniforms.lampShadowIdx.value, 2);
  assert.equal(lit.uniforms.lampShadowTrack.value, 4, "desktop upload: frame slot 2 is track lamp 4");
  // #9568 m2: the hoisted _trackOf(frame, idx) reads each call's frame, never a stale one.
  const all2 = new Float32Array(10 * 15);
  all2[7 * 15] = 30; all2[7 * 15 + 1] = 8; all2[7 * 15 + 2] = -4;
  lit.updateFrame({ sunDir: [0, 1, 0], sunColor: [1, 1, 1], lights, allLights: all2, tune: null });
  assert.equal(lit.uniforms.lampShadowTrack.value, 7, "a second frame maps against its own track set");
  lit.updateFrame({ sunDir: [0, 1, 0], sunColor: [1, 1, 1], lights, allLights: all, tune: null });
  assert.equal(lit.uniforms.lampShadowTrack.value, 4, "and back");
});

// Normalized fragment-code hash of the phone chunked lit program (sun map, no lamp map,
// lamp grid on), taken at 5f486952 before this change. nodeVar / nodeUniform ids stripped.
// Re-pinned for #5777 R24 (the wet env base is gated on porous columns in tsl-lit.js; lamp path untouched).
// #10215: +1e-5 half-vector / pow clamp moved this pin (f348187a → 7f69aedb).
// #14251: the envBlend probe tap reuses the clearcoat tap (lamp path untouched; 7f69aedb → e26d1838).
// #14249: analytic ground/paint noise gradients in tsl-lit.js, merged over #14251 (lamp path untouched; e26d1838 → 52dbd2a7).
// #15678: this program is the change. The lamp loop tests range on a per-slot record (one read) and the chunked
// variant drops the car-surface branches; the lamp SHADOW gate this file pins is asserted below (6b25e3d8 → c45dfc56).
const PHONE_CHUNK_HASH = "c45dfc5671cc66e953981353448d94e23240cfe535ce4f539fb169140ca59fc7";
const OLD_DESK_CHUNK_HASH = "0c66571f5b4cd386009aa9b95f73258049d4cec96e03d640fa31156d49da24b5";

installThreeGlobals();
globalThis.Log = globalThis.Log || { info() {}, warn() {}, error() {}, debug() {} };
const THREE = await import(pathToFileURL(`${ROOT}/vendor/three-0.187.0/three.webgpu.min.js`).href);
vm.runInThisContext(read("js/render/shared/light-budget.js"), { filename: absSrc("js/render/shared/light-budget.js") });
vm.runInThisContext(read("js/lighting/knobs.js"), { filename: absSrc("js/lighting/knobs.js") });
vm.runInThisContext(read("js/render/shared/post-common.js"), { filename: absSrc("js/render/shared/post-common.js") });
vm.runInThisContext(read("js/render/three/tsl-chunks.js"), { filename: absSrc("js/render/three/tsl-chunks.js") });
vm.runInThisContext(read("js/render/three/tsl-road-marks.js"), { filename: absSrc("js/render/three/tsl-road-marks.js") });
vm.runInThisContext(read("js/render/three/tsl-pbr.js"), { filename: absSrc("js/render/three/tsl-pbr.js") });
vm.runInThisContext(read("js/render/three/tsl-lit.js"), { filename: absSrc("js/render/three/tsl-lit.js") });

function depthTex(size) {
  const t = new THREE.DepthTexture(size, size);
  t.compareFunction = THREE.LessEqualCompare;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  return t;
}
function lampGrid() {
  const mk = (data, w, h, fmt) => {
    const tex = new THREE.DataTexture(data, w, h, fmt, THREE.FloatType);
    tex.minFilter = tex.magFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    tex.colorSpace = THREE.NoColorSpace;
    tex.needsUpdate = true;
    return tex;
  };
  return {
    lampTex: mk(new Float32Array(16), 4, 1, THREE.RGBAFormat),
    idxTex: mk(new Float32Array(16), 2, 2, THREE.RGBAFormat),
    gridTex: mk(new Float32Array(8), 2, 2, THREE.RGFormat),
  };
}
async function chunkWgsl(lamp) {
  const fg = makeFakeGL(64, 64);
  const renderer = new THREE.WebGPURenderer({ canvas: fg.canvas, context: fg.gl, forceWebGL: true, antialias: false });
  await renderer.init();
  const chunks = globalThis.TLXShaders.chunks(THREE, THREE.TSL);
  const shadow = {
    S: {
      enabled: true, carEnabled: false, lampEnabled: !!lamp, lampArmed: !!lamp, lampIdx: lamp ? 2 : -1,
      pcssEnabled: false, lightVP: new Float32Array(16), carLightVP: new Float32Array(16), lampLightVP: new Float32Array(16),
    },
    sunTex: depthTex(lamp ? 8 : 4), lampTex: lamp ? depthTex(4) : null, sunSize: lamp ? 2048 : 1024, lampSize: 512,
  };
  const lit = globalThis.TLXShaders.lit(THREE, THREE.TSL, { chunks, shadow, ssrTag: false, maxLights: 16, lampGrid: lampGrid() });
  const g = new THREE.BufferGeometry();
  for (const [n, k, data] of [["position", 3, [0, 0, 0, 1, 0, 0, 0, 1, 0]], ["normal", 3, [0, 1, 0, 0, 1, 0, 0, 1, 0]],
    ["color", 3, new Array(9).fill(0.5)], ["mat", 1, [0.5, 0.5, 0.5]]])
    g.setAttribute(n, new THREE.BufferAttribute(new Float32Array(data), k));
  const mat = lit.makeMaterial({ chunked: true });
  const mesh = new THREE.Mesh(g, mat);
  mesh.frustumCulled = false;
  renderer.backend.utils.getTextureSampleData = () => ({ primarySamples: 1 });
  const builder = new THREE.WGSLNodeBuilder(mesh, renderer);
  builder.camera = new THREE.PerspectiveCamera();
  builder.scene = new THREE.Scene();
  builder.build();
  const wgsl = builder.fragmentShader || "";
  const norm = wgsl.replace(/nodeVar\d+/g, "NV").replace(/nodeUniform\d+/g, "NU");
  const code = norm.slice(norm.indexOf("// codes"));
  mat.dispose(); g.dispose(); renderer.dispose();
  let compares = 0;
  for (let at = wgsl.indexOf("textureSampleCompare"); at >= 0; at = wgsl.indexOf("textureSampleCompare", at + 1)) compares++;
  return { hash: createHash("sha256").update(code).digest("hex"), compares };
}

test("phone chunked graph is unchanged; desktop still samples the lamp map under the new gate", async () => {
  const phone = await chunkWgsl(false);
  assert.equal(phone.hash, PHONE_CHUNK_HASH, "phone (no lamp map) builds the same fragment program");
  assert.equal(phone.compares, 8, "phone: sun taps only, no lamp shadow branch");
  const desk = await chunkWgsl(true);
  assert.equal(desk.compares, 12, "desktop: the four lamp PCF taps are in the chunked program");
  assert.notEqual(desk.hash, OLD_DESK_CHUNK_HASH, "desktop chunk gate is no longer the skip-on-PC.use program");
  assert.notEqual(desk.hash, phone.hash);
});
