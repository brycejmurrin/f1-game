/* A·W50 (#3673, 2026-10-26): the last two pipelines the first race frame built synchronously on TLX WebGPU (lavapipe
 * census after the pipeline pin, Monza, full menu prep then START) were fx states the warm compiled differently:
 *  - the DRIVING LINE (tlx-fx-line-mrt) draws INDEXED, and three r186 keys a render pipeline on the geometry's index
 *    too (getGeometryCacheKey appends "index,"), so the warm's unindexed probe built a pipeline the race never used;
 *  - the per-record BLOB (tlx-fx-blob-mrt) drawn with a mirrored model (cw): the warm compiled it on neither winding.
 * After the fix the census reads 0 synchronous race-entry pipelines. Real three r186 over the fake WebGL2 context and
 * the real lineIndex source; a unit test is not device evidence (gpu-census.yml, then the Device Farm). */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { makeFakeGL, installThreeGlobals } from "../helpers/fake-webgl2.mjs";
import { ROOT } from "../helpers/root.mjs";



const TLX = fs.readFileSync(path.join(ROOT, "js/render/three/tlx.js"), "utf8");
const WARMPROBE = fs.readFileSync(path.join(ROOT, "js/render/three/tlx-warmprobe.js"), "utf8");   // lineIndex / _layoutKey since #9718 m3

installThreeGlobals();
const THREE = await import(pathToFileURL(path.join(ROOT, "vendor/three-0.187.0/three.webgpu.min.js")).href);

const tslice = (from, to, src = TLX) => {
  const a = src.indexOf(from), b = src.indexOf(to, a);
  assert.ok(a > 0 && b > a, `tlx.js block "${from.trim()}" moved — check this test, not the code`);
  return src.slice(a, b);
};
const lineIndex = new Function("THREE", `"use strict";
  ${tslice("    function lineIndex(slot) {", "    // The vertex-layout half", WARMPROBE)}
  return lineIndex;`)(THREE);

async function rig(t) {
  const fg = makeFakeGL(320, 180);
  const renderer = new THREE.WebGPURenderer({ canvas: fg.canvas, context: fg.gl, forceWebGL: true, antialias: false });
  await renderer.init();
  t.after(() => renderer.dispose());
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(); camera.position.set(0, 0, 5); camera.updateMatrixWorld();
  renderer.render(scene, camera);
  const mat = new THREE.MeshBasicNodeMaterial({ color: 0x33ff66, side: THREE.DoubleSide });
  // A stream geometry shaped like tlx.js's lineStream: an interleaved buffer, capacity 64 vertices.
  const stream = () => {
    const ib = new THREE.InterleavedBuffer(new Float32Array(64 * 7).fill(0.25), 7);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.InterleavedBufferAttribute(ib, 3, 0));
    geo.setAttribute("lineAlong", new THREE.InterleavedBufferAttribute(ib, 1, 3));
    return { geo, ib, cap: 64 };
  };
  // The geometry part of the render-pipeline key, read from three's own RenderObject (getGeometryCacheKey). WebGPU's
  // backend folds it into the pipeline key (getRenderCacheKey); the fake WebGL2 backend shares one GL program across
  // geometry keys, so a pipeline count here could not show the split the census saw on lavapipe WebGPU.
  const keys = [];
  const getForRender = renderer._pipelines.getForRender;
  renderer._pipelines.getForRender = function (ro, ...rest) { keys.push(ro.getGeometryCacheKey()); return getForRender.call(this, ro, ...rest); };
  const draw = (geo) => {
    const m = new THREE.Mesh(geo, mat); m.frustumCulled = false; m.updateMatrixWorld(); scene.add(m);
    keys.length = 0;
    renderer.render(scene, camera);
    scene.remove(m);
    return keys.find((k) => k.includes("lineAlong"));   // this mesh, not three's own output quad
  };
  return { fg, renderer, mat, stream, draw };
}

test("r187: unindexed and indexed share one geometry key (three dropped 'index,' from getGeometryCacheKey)", async (t) => {
  // r186 keyed the index, so the warm's unindexed probe and the race's indexed line built two pipelines (the census's
  // first-frame build). r187's getGeometryCacheKey keys attributes and morphs only; the indexed warm below stays as is.
  const h = await rig(t);
  const probe = h.stream(), race = h.stream();
  const a = h.draw(probe.geo);
  lineIndex(race);
  const b = h.draw(race.geo);
  assert.ok(a && a === b && !b.includes("index,"), `one geometry key for both (${a} vs ${b})`);
});

test("fixed: the warm gives the probe the race's index, so the race's line reuses the warmed pipeline", async (t) => {
  const h = await rig(t);
  const probe = h.stream(), race = h.stream();
  lineIndex(probe);
  const a = h.draw(probe.geo);
  lineIndex(race);
  assert.equal(h.draw(race.geo), a, "the same geometry key: the race's line reuses the warmed pipeline");
});

test("lineIndex: (i, i+1, i+2) at full capacity, built once (no orphaned index buffer per re-upload)", () => {
  const geo = new THREE.BufferGeometry(), slot = { geo, cap: 6 };
  lineIndex(slot);
  assert.deepEqual(Array.from(geo.index.array), [0, 1, 2, 1, 2, 3, 2, 3, 4, 3, 4, 5]);
  const first = geo.index;
  lineIndex(slot);
  assert.equal(geo.index, first, "a second call keeps the same BufferAttribute");
  slot.cap = 8; lineIndex(slot);
  assert.notEqual(geo.index, first, "a grown stream gets a bigger index");
  assert.equal(geo.index.count, 18);
});

test("line indices fit 16 bits up to the WebGL2 primitive restart boundary", () => {
  for (const [cap, IndexArray] of [[4096, Uint16Array], [65535, Uint16Array], [65536, Uint32Array], [65537, Uint32Array]]) {
    const slot = { geo: new THREE.BufferGeometry(), cap };
    lineIndex(slot);
    const index = slot.geo.index.array;
    assert.ok(index instanceof IndexArray);
    assert.equal(index.byteLength, (cap - 2) * 3 * IndexArray.BYTES_PER_ELEMENT);
    assert.deepEqual(Array.from(index.slice(-3)), [cap - 3, cap - 2, cap - 1]);
  }
});

test("tlx.js wiring: drawDrivingLine and the fx warm share lineIndex; the per-record blob warms both windings", () => {
  const draw = tslice("        drawDrivingLine(verts, vertCount, dirty, opts) {", "          fx.lineSpeed.value = ");
  assert.ok(draw.includes("lineIndex(lineStream);"), "the race's line index comes from the helper");
  const warm = tslice("      async function warmFxPrograms() {", "        await _coWarm();");
  const idx = warm.indexOf("if (stream === lineStream) lineIndex(stream);"), probe = warm.indexOf("await compileWarmProbe(stream.geo, mat, 1, stream === skidStream);");
  assert.ok(idx > 0 && idx < probe, "the line probe is indexed before it compiles");
  assert.ok(warm.includes("for (const sx of [1, -1]) await compileWarmProbe(getFxQuad(), fx.shadowMat, sx);"), "blob on both signs");
});

// #7510 (hunt #7459 row 15): warmLateLit dedupes the pool by _layoutKey, one compile per key. r187's
// getGeometryCacheKey has no index term, so an index term in _layoutKey split one three pipeline into two warm entries.
const layoutKey = new Function(`"use strict";
  ${tslice("    function _layoutKey(g) {", "    return { compileWarmProbe", WARMPROBE)}
  return _layoutKey;`)();

test("#7510: _layoutKey gives Uint16- and Uint32-indexed geometries with the same attributes one key, as three does", () => {
  const geo = (IndexArray) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(9), 3));
    g.setAttribute("normal", new THREE.BufferAttribute(new Int8Array(9), 3, true));
    g.setIndex(new THREE.BufferAttribute(new IndexArray([0, 1, 2]), 1));
    return g;
  };
  const g16 = geo(Uint16Array), g32 = geo(Uint32Array);
  assert.equal(layoutKey(g16), layoutKey(g32), "the index array type is not part of the layout key");
  const bare = new THREE.BufferGeometry();
  bare.setAttribute("position", g16.attributes.position); bare.setAttribute("normal", g16.attributes.normal);
  assert.equal(layoutKey(bare), layoutKey(g16), "an unindexed geometry shares the key too");
  const other = geo(Uint16Array); other.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(9), 3));
  assert.notEqual(layoutKey(other), layoutKey(g16), "a different attribute format still splits the key");
});
