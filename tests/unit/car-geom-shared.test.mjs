// One closest-point-on-triangle and one ortho visibility mask. Pins the mesh
// results parts-sweep and the fit audit produced before those copies were
// shared (#7935 m13): a real McLaren, a shifted box, and an exterior sliver.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { analyse, closestOnTri, loadCar, buildCar, visibleMask } from "../../tools/car/lib/fit-geom.mjs";
import { compare, visibleTris } from "../../tools/car/parts-sweep.mjs";
import { ROOT } from "../helpers/root.mjs";

const sha = (buf) => createHash("sha256").update(Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength)).digest("hex");

function boxMesh(sections) {
  const m = { pos: [], nrm: [], col: [], mat: [], idx: [], parts: [] };
  const quad = (a, b, c, d, col) => {
    const base = m.pos.length / 3;
    for (const p of [a, b, c, d]) { m.pos.push(...p); m.col.push(...col); m.mat.push(20); m.nrm.push(0, 0, 0); }
    m.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };
  for (const [name, items] of sections) {
    const from = m.pos.length / 3;
    for (const it of items) {
      const col = it.col || [0.5, 0.5, 0.5];
      if (it.degen) {
        const base = m.pos.length / 3;
        for (let k = 0; k < 3; k++) { m.pos.push(...it.degen); m.col.push(0.2, 0.2, 0.2); m.mat.push(1); m.nrm.push(0, 1, 0); }
        m.idx.push(base, base + 1, base + 2);
        continue;
      }
      const [x0, y0, z0, x1, y1, z1] = it.box;
      quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], col);
      quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], col);
      quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], col);
      quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], col);
      quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], col);
      quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], col);
    }
    m.parts.push({ name, vertices: m.pos.length / 3 - from, from, to: m.pos.length / 3 });
  }
  return m;
}

const BODY = { box: [-0.3, 0, -1, 0.3, 0.3, 1] };

test("closestOnTri is the Ericson point: face, vertex and edge", () => {
  const T = { a: new Float64Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), n: 1 };
  const out = [0, 0, 0, 0];
  assert.equal(closestOnTri(T, 0, 0.25, 0.25, 1, out), 1);
  assert.deepEqual([...out], [0.25, 0.25, 0, 0]);
  assert.equal(closestOnTri(T, 0, -1, -1, 0, out), Math.hypot(1, 1));
  assert.deepEqual([...out], [0, 0, 0, 1]);
  assert.equal(closestOnTri(T, 0, 0.5, -1, 0, out), 1);
  assert.deepEqual([...out], [0.5, 0, 0, 2]);
  assert.throws(() => visibleMask({ pos: [], idx: [] }, { a: new Float64Array(0), n: 0 }, "nope"), /unknown resolution/);
});

test("sweep and fit masks keep their pinned bytes on a box, a sliver and a 17 mm shift", () => {
  const mesh = boxMesh([
    ["chassis", [BODY, { degen: [0.01, 0.15, 0.01] }]],
    ["rib", [{ box: [-0.05, 0.05, -0.05, 0.05, 0.12, 0.05] }]],
  ]);
  const moved = { ...mesh, pos: mesh.pos.slice() };
  for (let i = 0; i < moved.pos.length; i += 3) moved.pos[i] += 0.017;
  const cmp = compare(mesh, moved);
  assert.equal(cmp.dHaus, 0.017000000000000015);
  assert.equal(cmp.dHausVis, 0.017000000000000015);
  assert.equal(cmp.movedArea, 1.2140000000000002);
  assert.equal(cmp.bboxMax, 0.017000000000000015);
  assert.equal(cmp.colArea, 0);
  assert.equal(cmp.matArea, 0);
  assert.equal(cmp.dCorr, 0.017000000000000015);
  assert.equal(cmp.where, "chassis,rib");

  const ext = boxMesh([["chassis", [BODY, { degen: [0, 0.5, 0] }]]]);
  const A = analyse(ext);
  const sweep = visibleTris(ext, A.T);
  assert.equal(visibleTris(ext, A.T), sweep, "the sweep mask is cached on the mesh");
  assert.deepEqual([...A.vis], [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0]);
  assert.deepEqual([...sweep], [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1]);
  assert.deepEqual([...visibleMask(ext, A.T, "fit", A.area)], [...A.vis]);
  assert.deepEqual([...visibleMask(ext, A.T, "sweep")], [...sweep]);
});

test("a factory McLaren keeps the pinned visibility masks and self-Hausdorff", () => {
  const car = buildCar(loadCar(ROOT), "mclaren");
  const A = analyse(car);
  const sweep = visibleTris(car, A.T);
  assert.equal(A.T.n, 18068);
  assert.equal(sha(A.vis), "e0f968c32fcb8d07553f9dd6298e99963ca169ecc055870cbb7dbbb8ae47c5bf");
  assert.equal(sha(sweep), "8cbc9c09389d73aead8c3f206b5c01ad9ebe17f466be8f78fc387793298ffe03");
  const cmp = compare(car, car);
  assert.equal(cmp.dHaus, 1.4449317221683238e-12);
  assert.equal(cmp.dHausVis, 1.4449317221683238e-12);
  assert.equal(cmp.movedArea, 0);
  assert.equal(cmp.bboxMax, 0);
});
