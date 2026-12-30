// #9282 m1 (#7151 Part A, #7142): characterization pin of the TLX per-chunk lamp-grid upload, written BEFORE
// setLampGrid / setLampGridColors move out of tsl-lit.js into tsl-lamp-grid.js. It drives the lit factory's public
// API (lit.setLampGrid, lit.setLampGridColors, lit.uniforms) with a small fixed grid and asserts every texel and
// uniform written, so the carve must leave the upload bit-identical. No GPU: three r187 builds the uniforms only.
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import vm from "node:vm";
import { pathToFileURL } from "node:url";
import { installThreeGlobals } from "../helpers/fake-webgl2.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT, read } from "../helpers/root.mjs";

installThreeGlobals();
globalThis.Log = globalThis.Log || { info() {}, warn() {}, error() {}, debug() {} };
const THREE = await import(pathToFileURL(path.join(ROOT, "vendor/three-0.187.0/three.webgpu.min.js")).href);
for (const f of ["js/render/shared/light-budget.js", "js/lighting/knobs.js", "js/render/shared/lamp-chunks.js",
  "js/render/three/tsl-chunks.js", "js/render/three/tsl-lamp-grid.js", "js/render/three/tsl-road-marks.js", "js/render/three/tsl-pbr.js", "js/render/three/tsl-lit.js"])
  vm.runInThisContext(read(f), { filename: absSrc(f) });

const LAMPS = 4, IDXW = 4, G = 4;
const dt = (n) => ({ image: { data: new Float32Array(n) }, needsUpdate: false });
const mkGrid = () => ({ lampTex: dt(LAMPS * 16), idxTex: dt(IDXW * IDXW * 5), gridTex: dt(G * G * 2), LAMPS, IDXW, G });
const mkLit = (lampGrid) => globalThis.TLXShaders.lit(THREE, THREE.TSL, { chunks: globalThis.TLXShaders.chunks(THREE, THREE.TSL),
  shadow: null, ssrTag: false, envCube: null, matMaps: null, lampGrid, sharedUniforms: true, maxLights: 16 });

// Two lamps, stride 15: pos 0..2, col 3..5, rad 6, dir 7..9, cone 10..12, 13..14 spare (LampBake reads them).
const LIGHTS = new Float32Array([
  1, 2, 3, 0.5, 0.25, 0.125, 40, 0, -1, 0, 0.9, 0.7, 0.3, 0, 7,
  -4, 5, -6, 0.75, 0.5, 0.375, 25, 0.5, -0.5, 0.25, 0.8, 0.6, 0.2, 1, 9]);
// A 3x2 grid of (offset, count) pairs at cell origin (1030, 1020); its concat holds the per-cell lamp ids.
const GRID = { gx0: 1030, gz0: 1020, gw: 3, gh: 2, data: new Float32Array([0, 1, 1, 2, 0, 0, 3, 1, 0, 2, 2, 1]),
  concat: new Float32Array([0, 0, 1, 1]) };
const INFO = { lights: LIGHTS, table: { concat: new Float32Array([0, 1]) }, grid: GRID, cell: 64 };

const uniformsOf = (U) => ({ on: U.lgOn.value, cell: U.lgCell.value, idxW: U.lgIdxW.value,
  origin: [U.lgOrigin.value.x, U.lgOrigin.value.y], size: [U.lgSize.value.x, U.lgSize.value.y] });
const f32 = (a) => Array.from(new Float32Array(a));

// The packed lampTex a correct upload writes: 4 RGBA texels per lamp, (pos,rad) (col,0) (dir,liveOnly) (rad,cone).
function expectedLampTex(L, liveOnly) {
  const out = new Array(LAMPS * 16).fill(0);
  for (let i = 0; i < L.length / 15; i++) {
    const o = i * 15, r = i * 16;
    [L[o], L[o + 1], L[o + 2], L[o + 6], L[o + 3], L[o + 4], L[o + 5], 0, L[o + 7], L[o + 8], L[o + 9], liveOnly(L, o),
      L[o + 6], L[o + 10], L[o + 11], L[o + 12]].forEach((v, k) => { out[r + k] = v; });
  }
  return f32(out);
}

test("#9282 pin: setLampGrid packs lamps, indices and the row-strided grid, and switches the path on", () => {
  const grid = mkGrid(), lit = mkLit(grid);
  assert.equal(lit.uniforms.lgOn.value, 0);
  assert.equal(lit.setLampGrid(INFO), true);
  assert.deepEqual(f32(grid.lampTex.image.data), expectedLampTex(LIGHTS, () => 0), "LampBake absent: LIVE-ONLY 0");
  // idxTex (#15678): IDXW*IDXW slot records (the lamp's pos + radius per concat entry), then the ids themselves.
  const slots = [0, 0, 1, 1].flatMap((id) => [LIGHTS[id * 15], LIGHTS[id * 15 + 1], LIGHTS[id * 15 + 2], LIGHTS[id * 15 + 6]]);
  assert.deepEqual(f32(grid.idxTex.image.data), f32([...slots, ...new Array(IDXW * IDXW * 4 - 16).fill(0), 0, 0, 1, 1, ...new Array(IDXW * IDXW - 4).fill(0)]));
  const gt = new Array(G * G * 2).fill(0);
  for (let r = 0; r < GRID.gh; r++) for (let k = 0; k < GRID.gw * 2; k++) gt[r * G * 2 + k] = GRID.data[r * GRID.gw * 2 + k];
  assert.deepEqual(f32(grid.gridTex.image.data), f32(gt), "row stride G, never a linear copy");
  assert.equal(grid.lampTex.needsUpdate && grid.idxTex.needsUpdate && grid.gridTex.needsUpdate, true);
  assert.deepEqual(uniformsOf(lit.uniforms), { on: 1, cell: 64, idxW: IDXW, origin: [1030, 1020], size: [3, 2] });
});

test("#9282 pin: the LIVE-ONLY texel reads LampBake.liveOnlyAt when it is loaded; cell 0 falls back to 72", () => {
  const grid = mkGrid(), lit = mkLit(grid);
  globalThis.LampBake = { liveOnlyAt: (L, o) => L[o + 13] };
  try { assert.equal(lit.setLampGrid({ ...INFO, cell: 0 }), true); } finally { delete globalThis.LampBake; }
  assert.deepEqual(f32(grid.lampTex.image.data), expectedLampTex(LIGHTS, (L, o) => L[o + 13]));
  assert.equal(lit.uniforms.lgCell.value, 72);
});

test("#9282 pin: every refusal leaves lgOn 0; no lamp grid refuses without touching lgOn", () => {
  const lit = mkLit(mkGrid());
  const refuse = (info) => { lit.uniforms.lgOn.value = 1; assert.equal(lit.setLampGrid(info), false); assert.equal(lit.uniforms.lgOn.value, 0); };
  refuse(null);
  refuse({ ...INFO, grid: null });
  refuse({ ...INFO, lights: new Float32Array(0) });
  refuse({ ...INFO, lights: new Float32Array(15 * (LAMPS + 1)) });
  refuse({ ...INFO, grid: { ...GRID, concat: new Float32Array(IDXW * IDXW + 1) } });
  refuse({ ...INFO, grid: { ...GRID, gw: G + 1 } });
  refuse({ ...INFO, grid: { ...GRID, gh: 0 } });
  const bare = mkLit(null);
  bare.uniforms.lgOn.value = 1;
  assert.equal(bare.setLampGrid(INFO), false);
  assert.equal(bare.uniforms.lgOn.value, 1, "LGRID null returns before off()");
  assert.equal(bare.setLampGridColors(LIGHTS), false);
});

test("#9282 pin: setLampGridColors rewrites only texel 1 rgb, and only while the grid is on", () => {
  const grid = mkGrid(), lit = mkLit(grid);
  assert.equal(lit.setLampGridColors(LIGHTS), false, "grid off");
  assert.equal(lit.setLampGrid(INFO), true);
  const before = f32(grid.lampTex.image.data);
  grid.lampTex.needsUpdate = false;
  const tinted = LIGHTS.slice();
  for (let i = 0; i < 2; i++) for (let c = 3; c < 6; c++) tinted[i * 15 + c] *= 2;
  tinted[0] = 99;   // position is not a colour lane: must not move
  assert.equal(lit.setLampGridColors(tinted), true);
  assert.equal(grid.lampTex.needsUpdate, true);
  const want = before.slice();
  for (let i = 0; i < 2; i++) for (let c = 0; c < 3; c++) want[i * 16 + 4 + c] = Math.fround(tinted[i * 15 + 3 + c]);
  assert.deepEqual(f32(grid.lampTex.image.data), want);
  assert.equal(lit.setLampGridColors(null), false);
});

// ── #15678 m1: one SLOT RECORD per concat entry, so the shader's range test is one texture read. ──
// Each record must be the matching lampTex texel 0 (pos, radius) BIT FOR BIT: the shader used to reach that texel
// through the id, and the picture may not move.
const bits = (a, at) => Array.from(new Uint32Array(a.buffer, a.byteOffset + at * 4, 4));
function assertSlots(grid, cat, idxW, what) {
  const it = grid.idxTex.image.data, lt = grid.lampTex.image.data;
  for (let k = 0; k < cat.length; k++) {
    assert.deepEqual(bits(it, k * 4), bits(lt, cat[k] * 16), `${what}: slot ${k} is lamp ${cat[k]}'s (pos, radius)`);
    assert.equal(it[idxW * idxW * 4 + k], cat[k], `${what}: id ${k} sits after the slot rows, four to a texel`);
  }
}
const lampsOf = (n, seed) => { const L = new Float32Array(15 * n); for (let i = 0; i < L.length; i++) L[i] = Math.fround(Math.sin(i * 12.9898 + seed) * 4373.17 + 0.1); return L; };

test("#15678: slot records equal lampTex texel 0 bit for bit — shared cells, awkward floats, then a shrinking list", () => {
  const big = { lampTex: dt(8 * 16), idxTex: dt(8 * 8 * 5), gridTex: dt(G * G * 2), LAMPS: 8, IDXW: 8, G };
  const lit = mkLit(big);
  const L = lampsOf(6, 1); L[0] = -0; L[1] = 1e-42; L[15 + 6] = 3.4028234663852886e38;   // -0, a denormal, FLT_MAX
  // A shared cell repeats its neighbours' lamps (LampChunks.buildGrid merges lists), so ids recur across slots.
  const cat = new Float32Array([0, 1, 2, 2, 1, 0, 5, 5, 5, 3, 4, 0, 1]);
  const info = { lights: L, table: { concat: new Float32Array([0]) }, grid: { ...GRID, concat: cat }, cell: 64 };
  assert.equal(lit.setLampGrid(info), true);
  assertSlots(big, cat, 8, "first bake");
  assert.ok(Object.is(big.idxTex.image.data[0], -0), "-0 survives as -0");
  // SHRINK: fewer lamps, a shorter concat, different positions. Every slot the new grid can reach is rewritten.
  const L2 = lampsOf(2, 7), cat2 = new Float32Array([1, 0, 1]);
  assert.equal(lit.setLampGrid({ ...info, lights: L2, grid: { ...GRID, concat: cat2 } }), true);
  assertSlots(big, cat2, 8, "after the shrink");
  // The table's own concat is the source when the grid carries none.
  const cat3 = new Float32Array([1, 1, 0, 0]);
  assert.equal(lit.setLampGrid({ ...info, lights: L2, table: { concat: cat3 }, grid: { ...GRID, concat: undefined } }), true);
  assertSlots(big, cat3, 8, "table concat");
});

test("#15678: the largest list allowed fills every slot row and every id row; one more entry falls back to the global lamps", () => {
  // tlx.js's real sizes: 1024 lamps, a 256-wide index texture of 256 slot rows + 64 id rows.
  const N = 1024, W = 256;
  const real = { lampTex: dt(N * 16), idxTex: dt(W * W * 5), gridTex: dt(256 * 256 * 2), LAMPS: N, IDXW: W, G: 256 };
  const lit = mkLit(real);
  const L = lampsOf(N, 3), cat = new Float32Array(W * W);
  for (let k = 0; k < cat.length; k++) cat[k] = (k * 7919) % N;
  const info = { lights: L, table: { concat: new Float32Array([0]) }, grid: { ...GRID, concat: cat }, cell: 72 };
  assert.equal(lit.setLampGrid(info), true);
  assertSlots(real, cat, W, "full list");
  assert.equal(real.idxTex.image.data.length, W * (W + W / 4) * 4, "256 x 320 RGBA: no texel past the id rows");
  lit.uniforms.lgOn.value = 1;
  assert.equal(lit.setLampGrid({ ...info, grid: { ...GRID, concat: new Float32Array(W * W + 1) } }), false);
  assert.equal(lit.uniforms.lgOn.value, 0, "oversized list: lgOn 0, every fragment keeps the global lamp set");
});

test("#15678: an index texture without room for the slot rows refuses the path; an id past the lamp list packs radius 0", () => {
  const small = { ...mkGrid(), idxTex: dt(IDXW * IDXW) };   // the pre-#15678 R32F size
  const lit = mkLit(small);
  lit.uniforms.lgOn.value = 1;
  assert.equal(lit.setLampGrid(INFO), false);
  assert.equal(lit.uniforms.lgOn.value, 0);
  const grid = mkGrid(), lit2 = mkLit(grid);
  assert.equal(lit2.setLampGrid({ ...INFO, grid: { ...GRID, concat: new Float32Array([1, 3]) } }), true);
  assert.deepEqual(f32(grid.idxTex.image.data.subarray(4, 8)), [0, 0, 0, 0], "lamp 3 of 2: out of every range, never a stale texel");
});
