// #8034 (umbrella G13, TLX GPU B): the shader cuts of #7942 m1 and #7943 m1-m2, pinned on the WGSL three r187
// generates over the fake WebGL2 context. (#7942 m2's far-cascade pin lives in tlx-csm-lampx.test.mjs beside the
// cascades; #7943 m3's skid cache in skidmarks-quad-cache.test.mjs.) No GPU here: this proves which reads each program
// carries and where, not what they cost or how the frame looks (that is the #7149 device row).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath, pathToFileURL } from "node:url";
import { makeFakeGL, installThreeGlobals } from "../helpers/fake-webgl2.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT, read } from "../helpers/root.mjs";




installThreeGlobals();
globalThis.Log = globalThis.Log || { info() {}, warn() {}, error() {}, debug() {} };
const THREE = await import(pathToFileURL(path.join(ROOT, "vendor/three-0.187.0/three.webgpu.min.js")).href);
for (const f of ["js/render/shared/light-budget.js", "js/lighting/knobs.js", "js/render/shared/lamp-chunks.js",
  "js/render/three/tsl-chunks.js", "js/render/three/tsl-lamp-grid.js", "js/render/three/tsl-road-marks.js", "js/render/three/tsl-pbr.js", "js/render/three/tsl-lit.js"])
  vm.runInThisContext(read(f), { filename: absSrc(f) });

const fg = makeFakeGL();
const renderer = new THREE.WebGPURenderer({ canvas: fg.canvas, context: fg.gl, forceWebGL: true, antialias: false });
await renderer.init();
renderer.backend.utils.getTextureSampleData = () => ({ primarySamples: 1 });
test.after(() => renderer.dispose());

const dt = (data, w, h, fmt) => { const x = new THREE.DataTexture(data, w, h, fmt, THREE.FloatType); x.needsUpdate = true; return x; };
const mkGrid = () => ({ lampTex: dt(new Float32Array(64), 4, 4, THREE.RGBAFormat), idxTex: dt(new Float32Array(16), 4, 4, THREE.RedFormat),
  gridTex: dt(new Float32Array(32), 4, 4, THREE.RGFormat), LAMPS: 4, IDXW: 4, G: 4 });
function mkLit(lampGrid) {
  return globalThis.TLXShaders.lit(THREE, THREE.TSL, { chunks: globalThis.TLXShaders.chunks(THREE, THREE.TSL), shadow: null,
    ssrTag: false, envCube: null, matMaps: null, lampGrid, sharedUniforms: true, maxLights: 16 });
}
function frag(lit, opts = {}) {
  const g = new THREE.BufferGeometry();
  for (const [n, k] of [["position", 3], ["normal", 3], ["color", 3], ["mat", 1], ["trk", 3]])
    g.setAttribute(n, new THREE.BufferAttribute(new Float32Array(k * 3), k));
  const b = new THREE.WGSLNodeBuilder(new THREE.Mesh(g, lit.makeMaterial(opts)), renderer);
  b.scene = new THREE.Scene(); b.camera = new THREE.PerspectiveCamera(); b.build();
  return b.fragmentShader;
}

// ── #7942 m1: the per-chunk lamp loop rejects on the radius packed into texel 0's .w; texel 3 (cone geometry) is
// fetched only for a lamp inside its radius. Was: texels 0 and 3 both before the reject (3 loads per rejected lamp
// counting the idx fetch, now 2; an accepted lamp still reads 5).
test("#7942 m1: setLampGrid packs each lamp's radius into texel 0 .w, bit-identical to texel 3 .x", () => {
  const grid = mkGrid(), lit = mkLit(grid);
  const L = new Float32Array(15 * 3);
  for (let i = 0; i < 3; i++) for (let k = 0; k < 15; k++) L[i * 15 + k] = Math.fround(i * 17.3 + k * 1.37 + 0.1);
  const ok = lit.setLampGrid({ lights: L, table: { concat: new Float32Array([0, 1, 2]) },
    grid: { gx0: 0, gz0: 0, gw: 1, gh: 1, data: new Float32Array([0, 3]) }, cell: 72 });
  assert.equal(ok, true, "the grid installs");
  const lt = grid.lampTex.image.data;
  for (let i = 0; i < 3; i++) {
    assert.ok(Object.is(lt[i * 16 + 3], lt[i * 16 + 12]), `lamp ${i}: texel 0 .w === texel 3 .x`);
    assert.ok(Object.is(lt[i * 16 + 3], L[i * 15 + 6]), `lamp ${i}: the record's radius`);
  }
});

test("#7942 m1: the grid lamp loop reads texel 0 before the range reject and texel 3 only after it", () => {
  const src = frag(mkLit(mkGrid()));
  // The lamp texture is the one sampled at columns 0..3 with i32( k.0 ).
  const loads = [...src.matchAll(/textureLoad\( (\w+), vec2<i32>\( \( object\.\w+ \* vec3<f32>\( vec2<f32>\( vec2<i32>\( i32\( ([0-3])\.0 \)/g)];
  assert.ok(loads.length >= 4, `the lamp texel loads are found (${loads.length})`);
  const tex = loads[0][1];
  assert.ok(loads.every((m) => m[1] === tex), "one lamp texture");
  const at = (col) => loads.filter((m) => m[2] === String(col)).map((m) => m.index);
  for (const c of [0, 1, 2, 3]) assert.equal(at(c).length, 1, `texel ${c} is loaded once per iteration`);
  const reject = /if \( \( dot\( (\w+), \1 \) < \( (\w+)\.w \* \2\.w \) \) \) \{/.exec(src);
  assert.ok(reject, "the range reject squares the packed .w radius");
  assert.ok(at(0)[0] < reject.index, "texel 0 (position + radius) precedes the reject");
  for (const c of [3, 1, 2]) assert.ok(at(c)[0] > reject.index, `texel ${c} sits behind the reject`);
  // The fallback half of the select (a grid draw on an empty cell) packs the uniform position and lampGeo's radius.
  assert.match(src, /vec4<f32>\( \w+\.value\[ i \]\.xyz, \w+\.value\[ i \]\.x \)/, "the uniform fallback carries lampGeo.x as .w");
});

test("#7942 m1: the global and instanced routes keep the uniform reads (no lamp texture, radius from lampGeo.x)", () => {
  for (const [name, lit, opts] of [["global", mkLit(null), {}], ["instanced+grid", mkLit(mkGrid()), { instanced: true }]]) {
    const src = frag(lit, opts);
    assert.doesNotMatch(src, /i32\( 3\.0 \)/, `${name}: no lamp texel load`);
    assert.match(src, /if \( \( dot\( (\w+), \1 \) < \( (\w+\.value\[ i \])\.x \* \2\.x \) \) \) \{/, `${name}: the reject reads a geo .x`);
  }
});

// ── #7943 m1 / m2: the vertex motion gates. Same geometry rig, the vertex stage.
function vert(lit, opts = {}) {
  const g = new THREE.BufferGeometry();
  for (const [n, k] of [["position", 3], ["normal", 3], ["color", 3], ["mat", 1], ["trk", 3], ["instanceTint", 3],
    ["iM0", 4], ["iM1", 4], ["iM2", 4], ["iM3", 4]])
    g.setAttribute(n, new THREE.BufferAttribute(new Float32Array(k * 3), k));
  const b = new THREE.WGSLNodeBuilder(new THREE.Mesh(g, lit.makeMaterial(opts)), renderer);
  b.scene = new THREE.Scene(); b.camera = new THREE.PerspectiveCamera(); b.build();
  return b.vertexShader;
}

test("#7943 m1: crowd codes decode legs to part 0, torso 1, arms 2 on both facings; only parts > 0.5 take the motion", () => {
  // tsl-lit.js crowdMotionNode's decode, replayed in f32 on TrackDetail.crowdMat's codes (0.02 + 0.06 x part, + 0.2
  // facing -x). Legs (part 0) have upper = arm = 0, so their offset was 0 before the gate too.
  const f = Math.fround;
  for (const flip of [0, 0.2]) for (const part of [0, 1, 2]) {
    const mfr = f(f(7 + 0.02 + 0.06 * part + flip) - 7);
    const neg = mfr > 0.18, p = Math.floor(f(f(f(mfr - (neg ? f(0.2) : 0)) - f(0.02)) / f(0.06)) + 0.5);
    assert.equal(p, part, `code ${mfr} (flip ${flip})`);
    assert.equal(p > 0.5, part > 0, "the gate passes torso and arms, never legs");
  }
});

test("#7943 m1: the crowd program runs its hash / wave / bob / stand sines only behind the part > 0.5 gate", () => {
  const src = vert(mkLit(null), { instanced: true, crowd: true });
  const branch = /if \( \( \( (\w+) == 7\.0 \) && \( \w+ > 0\.01 \) \) \) \{/.exec(src);
  assert.ok(branch, "the crowd branch");
  const part = /(\w+) = floor\( \( \( \( \( \w+ - \w+ \) - 0\.02 \) \/ 0\.06 \) \+ 0\.5 \) \);/.exec(src);
  assert.ok(part && part.index > branch.index, "the part decode sits in the crowd branch");
  const gate = src.indexOf(`if ( ( ${part[1]} > 0.5 ) ) {`);
  assert.ok(gate > part.index, "the part gate follows the decode");
  const sins = [...src.matchAll(/\bsin\(/g)].map((m) => m.index);
  assert.ok(sins.length >= 8, `the crowd sines are emitted (${sins.length})`);
  assert.ok(sins.every((i) => i > gate), "no crowd sine before the gate");
  assert.ok(!/iM3/.test(src.slice(branch.index, gate)), "the instance origin (the per-figure seed) is read only behind it");
});

test("#7943 m2: foliage sway skips exactly still air; the flag ripple keeps no wind condition", () => {
  for (const [name, opts] of [["ordinary", {}], ["instanced", { instanced: true }], ["chunked", { chunked: true }]]) {
    const src = vert(mkLit(null), opts);
    const flag = /if \( \( (\w+) == 15\.0 \) \) \{/.exec(src);
    assert.ok(flag, `${name}: the flag branch keeps its plain id test`);
    const fol = /if \( \( \( \( (\w+) == 6\.0 \) && \( \w+ > 0\.002 \) \) && \( render\.(\w+)\.z != 0\.0 \) \) \) \{/.exec(src);
    assert.ok(fol && fol[1] === flag[1], `${name}: foliage gates on wind speed != 0 (the uniform's .z)`);
    assert.ok(fol.index > flag.index, `${name}: foliage stays the flag's else-if`);
  }
});
