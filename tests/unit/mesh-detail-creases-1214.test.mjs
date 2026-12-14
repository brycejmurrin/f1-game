/* mesh-detail-creases-1214.test.mjs — #11837: MeshDetail.subdivide crease bookkeeping.
 * R1: with nrm on the input, the returned .creases name index edges of the returned (normals-split) mesh.
 * R2: an angle crease spec welds with the caller's eps, so a sub-eps crack is no crease.
 * R3: keepBounds rescales to the bounds of the referenced surface, not of a stray vertex.
 *
 * Run: node --test tests/unit/mesh-detail-creases-1214.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";

const ctx = vm.createContext({
  Float32Array, Float64Array, Uint32Array, Uint8Array, Int32Array,
  Map, Math, Object, Array, Error, Infinity, isFinite, Number, ArrayBuffer,
});
for (const f of ["js/render/shared/mesh-detail-subdivide.js", "js/render/shared/mesh-detail.js"]) {
  vm.runInContext(readFileSync(absSrc(f), "utf8"), ctx, { filename: absSrc(f) });
}
const MD = vm.runInContext("MeshDetail", ctx);

function edgeSet(I) {
  const s = new Set();
  for (let t = 0; t < I.length; t += 3) for (let k = 0; k < 3; k++) {
    const a = I[t + k], b = I[t + (k + 1) % 3];
    s.add(a < b ? a + "," + b : b + "," + a);
  }
  return s;
}

function octahedron() {
  const pos = [1, 0, 0, -1, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 1, 0, 0, -1];
  const idx = [0, 2, 4, 2, 1, 4, 1, 3, 4, 3, 0, 4, 2, 0, 5, 1, 2, 5, 3, 1, 5, 0, 3, 5];
  return MD.mesh(pos, idx);
}

test("R1: subdivide of a mesh with nrm returns creases that are index edges of the result", () => {
  const n = MD.normals(octahedron(), { creaseAngle: 10 });
  assert.ok(n.attrs[MD.NRM], "input carries nrm");
  for (const levels of [1, 2]) {
    const r = MD.subdivide(n, { creases: 30, levels });
    assert.ok(r.attrs[MD.NRM], "output carries nrm");
    assert.ok(r.creases.count > 0, "the octahedron's 12 edges crease");
    const es = edgeSet(r.indices);
    for (let i = 0; i < r.creases.count; i++) {
      const a = r.creases.pairs[i * 2], b = r.creases.pairs[i * 2 + 1];
      assert.ok(es.has(a < b ? a + "," + b : b + "," + a), `levels ${levels}: pair ${a}-${b} is an index edge`);
    }
    // chaining: the returned set feeds the next subdivide and still creases the same (sharp) edges
    const r2 = MD.subdivide(r, { creases: r.creases });
    assert.ok(r2.creases.count > 0);
  }
});

test("R1: butterfly, eps, an open strip and a collapsed input triangle keep creases on index edges", () => {
  const oct = octahedron();
  // a duplicate of vertex 0 and a triangle that collapses on the weld
  const pos = Array.from(oct.positions).concat([1, 0, 0]);
  const withDup = MD.mesh(pos, Array.from(oct.indices).concat([0, 6, 2]));
  const strip = MD.mesh([0, 0, 0, 1, 0, 0, 2, 0.5, 0, 0, 1, 0, 1, 1, 0.4, 2, 1, 0], [0, 1, 4, 0, 4, 3, 1, 2, 5, 1, 5, 4]);
  const cases = [
    [oct, { scheme: "butterfly", creases: 30 }],
    [oct, { eps: 1e-3, creases: 30, levels: 2 }],
    [withDup, { creases: 30 }],
    [strip, { creases: 10 }],
    [strip, { scheme: "butterfly", creases: 10, levels: 2 }],
  ];
  for (const [m, opts] of cases) {
    const r = MD.subdivide(MD.normals(m, { creaseAngle: 10 }), opts);
    assert.ok(r.attrs[MD.NRM] && r.creases.count > 0, JSON.stringify(opts));
    const es = edgeSet(r.indices);
    for (let i = 0; i < r.creases.count; i++) {
      const a = r.creases.pairs[i * 2], b = r.creases.pairs[i * 2 + 1];
      assert.ok(es.has(a < b ? a + "," + b : b + "," + a), `${JSON.stringify(opts)}: pair ${a}-${b} is an index edge`);
    }
  }
});

test("R1: without nrm the returned creases are index edges too", () => {
  const r = MD.subdivide(octahedron(), { creases: 30 });
  const es = edgeSet(r.indices);
  for (let i = 0; i < r.creases.count; i++) {
    const a = r.creases.pairs[i * 2], b = r.creases.pairs[i * 2 + 1];
    assert.ok(es.has(a < b ? a + "," + b : b + "," + a), `pair ${a}-${b} is an index edge`);
  }
});

test("R2: an angle crease spec welds with eps: a 1e-4 crack under eps 1e-3 is no crease", () => {
  const g = 1e-4;
  const pos = [-1, -1, 0, 0, -1, 0, 0, 1, 0, -1, 1, 0, g, -1, 0, 1, -1, 0, 1, 1, 0, g, 1, 0];
  const idx = [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7];
  const r = MD.subdivide(MD.mesh(pos, idx), { eps: 1e-3, creases: 30 });
  const P = r.positions;
  let seam = 0;
  for (let i = 0; i < r.creases.count; i++) {
    const a = r.creases.pairs[i * 2], b = r.creases.pairs[i * 2 + 1];
    if (Math.abs(P[a * 3]) < 1e-3 && Math.abs(P[b * 3]) < 1e-3) seam++;
  }
  assert.equal(seam, 0, "no crease on the welded seam");
  assert.ok(r.creases.count > 0, "the outer boundary still creases");
});

test("R3: keepBounds ignores a stray far-away vertex", () => {
  const oct = octahedron();
  const pos = Array.from(oct.positions).concat([100, 100, 100]);
  const r = MD.subdivide(MD.mesh(pos, oct.indices), { levels: 2, keepBounds: true });
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (const v of r.indices) for (let k = 0; k < 3; k++) {   // the surface: referenced vertices only
    mn[k] = Math.min(mn[k], r.positions[v * 3 + k]); mx[k] = Math.max(mx[k], r.positions[v * 3 + k]);
  }
  for (let k = 0; k < 3; k++) {
    assert.ok(Math.abs(mn[k] + 1) < 1e-5, `min[${k}] ${mn[k]} ≈ -1`);
    assert.ok(Math.abs(mx[k] - 1) < 1e-5, `max[${k}] ${mx[k]} ≈ 1`);
  }
});
