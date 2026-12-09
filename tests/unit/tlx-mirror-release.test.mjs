/* tlx-mirror-release.test.mjs — characterization pin for TLX's releaseGeoMirrors (the static-geometry CPU-mirror
 * release both sweeps call), written BEFORE it moved out of tlx.js into its own TLXMirrorRelease module (#9718 m2,
 * #7151). Fake geometries and a fake backend: the WebGPU keep, the bounds gate, the Instanced / Dynamic / Stream skips,
 * the not-yet-uploaded keep (no __tlxFreed, so the next sweep retries), the NULL drop and its byte count, the index left
 * alone, the ledger note, and the renderer read at call time (TLX.create assigns it after the function exists).
 * rig()'s loader is the only part that knows where the function lives (since the move: TLXMirrorRelease.create, given
 * the getter TLX.create passes); the move re-pointed the loader alone, and every test body is unchanged across it. */
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { read } from "../helpers/root.mjs";

const THREE = { StaticDrawUsage: 35044, DynamicDrawUsage: 35048, StreamDrawUsage: 35040 };

function rig({ webgpu = false } = {}) {
  const noted = [];
  const ledger = { note(a) { noted.push(a); } };
  const isWebGPU = () => webgpu;
  let renderer;
  const rel = "js/render/three/tlx-mirror-release.js";
  const ctx = vm.createContext({ Math, Object });
  vm.runInContext(read(rel) + "\nglobalThis.TLXMirrorRelease = TLXMirrorRelease;", ctx, { filename: absSrc(rel) });
  const h = { release: ctx.TLXMirrorRelease.create({ THREE, isWebGPU, renderer: () => renderer, ledger }).release,
    setRenderer: (r) => { renderer = r; } };
  return { release: h.release, setRenderer: h.setRenderer, noted };
}

// A backend whose get(attr) answers what XB.createAttribute left: { buffer } once uploaded, {} before.
function backend(uploaded) {
  return { get: (a) => (uploaded.has(a) ? { buffer: {} } : {}) };
}
function attr(n, opts = {}) {
  return { array: new Float32Array(n), usage: opts.usage ?? THREE.StaticDrawUsage, isInstancedBufferAttribute: !!opts.inst };
}
function geo(attributes, opts = {}) {
  const g = {
    attributes, index: opts.index ?? null, boundingSphere: null, boundingBox: null, sphereCalls: 0,
    computeBoundingSphere() {
      this.sphereCalls++;
      if (opts.throws) throw new Error("no positions");
      this.boundingSphere = opts.sphere ?? { radius: 2, center: { x: 1, y: 2, z: 3 } };
    },
    computeBoundingBox() { this.boundingBox = { min: {}, max: {} }; },
  };
  return g;
}

test("on the WebGPU backend it frees nothing, marks the geometry kept, and never computes bounds", () => {
  const { release, setRenderer, noted } = rig({ webgpu: true });
  const pos = attr(9);
  const g = geo({ position: pos });
  setRenderer({ backend: backend(new Set([pos])) });
  assert.equal(release(g), 0);
  assert.equal(g.__tlxFreed, true);
  assert.equal(g.__tlxKept, true);
  assert.equal(g.sphereCalls, 0, "the gate comes before the bounds");
  assert.equal(pos.array.length, 9);
  assert.equal(noted.length, 0);
});

test("null or already-freed geometry returns 0", () => {
  const { release, setRenderer } = rig();
  setRenderer({ backend: backend(new Set()) });
  assert.equal(release(null), 0);
  const g = geo({ position: attr(9) }); g.__tlxFreed = true;
  assert.equal(release(g), 0);
  assert.equal(g.sphereCalls, 0);
});

test("unmeasurable bounds: a throwing computeBoundingSphere or a NaN sphere frees nothing", () => {
  const { release, setRenderer, noted } = rig();
  const a = attr(9), b = attr(9);
  setRenderer({ backend: backend(new Set([a, b])) });
  const thrower = geo({ position: a }, { throws: true });
  assert.equal(release(thrower), 0);
  assert.equal(a.array.length, 9);
  assert.notEqual(thrower.__tlxFreed, true);
  const nan = geo({ position: b }, { sphere: { radius: NaN, center: { x: 0, y: 0, z: 0 } } });
  assert.equal(release(nan), 0);
  assert.equal(b.array.length, 9);
  const nanC = geo({ position: attr(3) }, { sphere: { radius: 1, center: { x: 0, y: NaN, z: 0 } } });
  assert.equal(release(nanC), 0);
  assert.equal(noted.length, 0);
});

test("cached bounds are kept: a geometry that already has a sphere and box is not re-measured", () => {
  const { release, setRenderer } = rig();
  const pos = attr(9);
  const g = geo({ position: pos });
  g.boundingSphere = { radius: 1, center: { x: 0, y: 0, z: 0 } }; g.boundingBox = { min: {}, max: {} };
  setRenderer({ backend: backend(new Set([pos])) });
  assert.equal(release(g), 36);
  assert.equal(g.sphereCalls, 0);
});

test("uploaded static attributes are NULLED, counted in bytes and noted; the index is never touched", () => {
  const { release, setRenderer, noted } = rig();
  const pos = attr(9), nrm = attr(9), uv = attr(6);
  const index = { array: new Uint32Array(3) };
  const g = geo({ position: pos, normal: nrm, uv }, { index });
  setRenderer({ backend: backend(new Set([pos, nrm, uv])) });
  assert.equal(release(g), (9 + 9 + 6) * 4);
  assert.equal(pos.array, null, "NULL, not a zero-length array (gpu-census 26 vs 27)");
  assert.equal(nrm.array, null);
  assert.equal(uv.array, null);
  assert.equal(index.array.length, 3, "the index keeps its array");
  assert.deepEqual(noted, [pos, nrm, uv]);
  assert.equal(g.__tlxFreed, true);
  assert.ok(g.boundingSphere && g.boundingBox, "bounds cached before the free");
  assert.equal(release(g), 0, "a freed geometry is done");
});

test("Instanced, Dynamic and Stream attributes keep their arrays and do not block __tlxFreed", () => {
  const { release, setRenderer, noted } = rig();
  const pos = attr(9), inst = attr(16, { inst: true }), dyn = attr(9, { usage: THREE.DynamicDrawUsage }),
    str = attr(9, { usage: THREE.StreamDrawUsage });
  const g = geo({ position: pos, iMat: inst, dyn, str });
  setRenderer({ backend: backend(new Set([pos, inst, dyn, str])) });
  assert.equal(release(g), 36);
  assert.equal(pos.array, null);
  assert.equal(inst.array.length, 16);
  assert.equal(dyn.array.length, 9);
  assert.equal(str.array.length, 9);
  assert.deepEqual(noted, [pos]);
  assert.equal(g.__tlxFreed, true);
});

test("an attribute without its GPU buffer is kept and leaves the geometry open for the next sweep", () => {
  const { release, setRenderer, noted } = rig();
  const pos = attr(9), nrm = attr(9);
  const g = geo({ position: pos, normal: nrm });
  setRenderer({ backend: backend(new Set([pos])) });   // depth-only first draw: POSITION alone uploaded
  assert.equal(release(g), 36);
  assert.equal(pos.array, null);
  assert.equal(nrm.array.length, 9, "no buffer yet: the mirror is what createAttribute will read");
  assert.notEqual(g.__tlxFreed, true, "a kept array retries");
  assert.deepEqual(noted, [pos]);
});

test("bufferGPU counts as uploaded; a throwing backend.get counts as not uploaded", () => {
  const { release, setRenderer } = rig();
  const a = attr(3), b = attr(3);
  const g = geo({ a, b });
  setRenderer({ backend: { get: (x) => { if (x === b) throw new Error("gone"); return { bufferGPU: {} }; } } });
  assert.equal(release(g), 12);
  assert.equal(a.array, null);
  assert.equal(b.array.length, 3);
  assert.notEqual(g.__tlxFreed, true);
});

test("empty and missing arrays are skipped without counting as kept", () => {
  const { release, setRenderer } = rig();
  const g = geo({ e: { array: new Float32Array(0), usage: THREE.StaticDrawUsage }, n: { array: null }, z: null });
  setRenderer({ backend: backend(new Set()) });
  assert.equal(release(g), 0);
  assert.equal(g.__tlxFreed, true);
});

test("the renderer is read at call time: before it exists nothing is uploaded, so everything is kept", () => {
  const { release, setRenderer } = rig();
  const pos = attr(9);
  const g = geo({ position: pos });
  assert.equal(release(g), 0, "no renderer: nothing counts as uploaded");
  assert.equal(pos.array.length, 9);
  assert.notEqual(g.__tlxFreed, true);
  setRenderer({ backend: backend(new Set([pos])) });
  assert.equal(release(g), 36, "the renderer assigned later is the one it reads");
  assert.equal(pos.array, null);
});
