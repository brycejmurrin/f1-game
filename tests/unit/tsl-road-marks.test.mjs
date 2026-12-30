// #9724 m1 (#7151): characterization pin of TLX's painted road markings, first written before `roadMarkings` moved
// from tsl-lit.js into tsl-road-marks.js. roadMarkings is a TSL Fn without a layout, so it inlines into every non-chunked
// lit fragment that has a `trk` attribute. The pin builds that program with real three r187 TSL and hashes the
// generated fragment text in BOTH languages (WGSL, and GLSL for the forceWebGL leg) for a fixed (trk, albedo, rough):
// the road material id, its vertex albedo and the `trk` attribute. A carve that changes even one token changes a hash.
// The paint constants checked first prove the pinned text holds the markings at all; a one-token edit of the white
// (0.97 -> 0.971) moved both hashes when the pin was written.
import { createHash } from "node:crypto";
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import vm from "node:vm";
import { pathToFileURL } from "node:url";
import { makeFakeGL, installThreeGlobals } from "../helpers/fake-webgl2.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT, read } from "../helpers/root.mjs";

installThreeGlobals();
globalThis.Log = globalThis.Log || { info() {}, warn() {}, error() {}, debug() {} };
const THREE = await import(pathToFileURL(path.join(ROOT, "vendor/three-0.187.0/three.webgpu.min.js")).href);
const LOAD = ["js/render/shared/light-budget.js", "js/lighting/knobs.js", "js/render/shared/post-common.js",
  "js/render/three/tsl-chunks.js", "js/render/three/tsl-road-marks.js", "js/render/three/tsl-pbr.js", "js/render/three/tsl-lit.js"];
for (const f of LOAD) vm.runInThisContext(read(f), { filename: absSrc(f) });

// The carve preserved both 3421ced2 hashes. #9731 changes only the emitted marking guard from width > 0.5 to
// width > 0.0 in each language, so any positive width at a fold-clamped edge can carry paint.
// nodeVar / nodeUniform ids stripped, the text from the "// codes" marker on.
const PIN = {
  // #10215: +1e-5 half-vector / pow clamp moved both pins (a5abf9bc → 08ee4201, ac5984a7 → 21e0c301).
  // #13588: the rubber rescale in tsl-lit.js changed the non-chunked road fragment (08ee4201 → a1351072, 21e0c301 → 8e367883; the ground-id decode, not surfaceId, for surface-id-parity).
  // #14251: the envBlend probe tap reuses the clearcoat tap (one shared graph, so the road text moves; no road token
  // changed: a13510726 → 9c12f88f, 8e367883 → a1c9dc19).
  // #14249: analytic ground/paint noise gradients in tsl-lit.js, merged over #14251 (9c12f88f → a30c72f3, a1c9dc19 → 4a448fa0).
  // #15586: the painted pit-lane block went; the emitted text differs by that deletion alone (ba80b2bd → b057ab95, cb9ced2a → 15ebe4f3).
  wgsl: "b057ab951b91255de95181c3109ae3ab40c8df82f3d7fad8aa38898dae406ecc",
  glsl: "15ebe4f3608b75039e7a936f020cb5cd6daf22bc8887522db5070607b457bd48",
};

const norm = (src, marker) => {
  const s = (src || "").replace(/nodeVar\d+/g, "NV").replace(/nodeUniform\d+/g, "NU");
  const at = s.indexOf(marker);
  return at >= 0 ? s.slice(at) : s;
};

async function roadFragment(lang) {
  const fg = makeFakeGL(64, 64);
  const renderer = new THREE.WebGPURenderer({ canvas: fg.canvas, context: fg.gl, forceWebGL: true, antialias: false });
  await renderer.init();
  const lit = globalThis.TLXShaders.lit(THREE, THREE.TSL, { chunks: globalThis.TLXShaders.chunks(THREE, THREE.TSL),
    shadow: null, ssrTag: false, envCube: null, matMaps: null, lampGrid: null, maxLights: 16 });
  const g = new THREE.BufferGeometry();
  // Fixed inputs: a road triangle (mat 0 = asphalt) with grey vertex albedo and trk = (s, x, hw) on the surface.
  for (const [n, k, data] of [["position", 3, [0, 0, 0, 1, 0, 0, 0, 0, 1]], ["normal", 3, [0, 1, 0, 0, 1, 0, 0, 1, 0]],
    ["color", 3, new Array(9).fill(0.3)], ["mat", 1, [0, 0, 0]], ["trk", 3, [12.5, -5.8, 6, 13, 0.1, 6, 14, 5.9, 6]]])
    g.setAttribute(n, new THREE.BufferAttribute(new Float32Array(data), k));
  const mat = lit.makeMaterial({});
  const mesh = new THREE.Mesh(g, mat);
  mesh.frustumCulled = false;
  renderer.backend.utils.getTextureSampleData = () => ({ primarySamples: 1 });
  const Builder = lang === "wgsl" ? THREE.WGSLNodeBuilder : THREE.GLSLNodeBuilder;
  const builder = new Builder(mesh, renderer);
  builder.camera = new THREE.PerspectiveCamera();
  builder.scene = new THREE.Scene();
  builder.build();
  const text = norm(builder.fragmentShader, "// codes");
  mat.dispose(); g.dispose(); renderer.dispose();
  return text;
}

const sha = (s) => createHash("sha256").update(s).digest("hex");

for (const lang of ["wgsl", "glsl"]) {
  test(`the non-chunked TLX road fragment (${lang}) matches its roadMarkings pin`, async () => {
    const text = await roadFragment(lang);
    // The markings are in the pinned text: the dash period, and the edge band.
    for (const lit of ["0.95", "0.97", "7.0"]) assert.ok(text.includes(lit), `${lang} road fragment lost ${lit}`);
    if (process.env.PIN_PRINT) console.log(lang, sha(text));
    assert.equal(sha(text), PIN[lang], `${lang} emitted road fragment changed`);
  });
}
