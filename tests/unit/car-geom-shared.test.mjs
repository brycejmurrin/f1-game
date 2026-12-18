// One closest-point-on-triangle and one ortho visibility mask. Pins the mesh
// results parts-sweep and the fit audit produced before those copies were
// shared (#7935 m13): a real McLaren, a shifted box, and an exterior sliver.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { analyse, closestOnTri, loadCar, buildCar, visibleMask, CAR_FILES, CAR_MODEL_SCRIPTS, runCarFiles } from "../../tools/car/lib/fit-geom.mjs";
import { compare, visibleTris } from "../../tools/car/parts-sweep.mjs";
import { ROOT } from "../helpers/root.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";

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
  // Re-pinned for #11492: the fit VM now loads CarShade (the shared CAR_FILES), so this is the rounded car the game
  // draws (22180 tris), not the flat one it measured before (18068). #12965 decision A's 2026 helmet parts add 170
  // tris (22350) and move both masks. #12966 drops the 8 endplate-fin triangles (22342).
  const car = buildCar(loadCar(ROOT), "mclaren");
  const A = analyse(car);
  const sweep = visibleTris(car, A.T);
  assert.equal(A.T.n, 22342);
  assert.equal(sha(A.vis), "f239f890412c95c392ac4687739e3cf0f9b575f0c2c2f26ba2ffc70f366522f7");
  assert.equal(sha(sweep), "94bfb463705ba56769e5620884b1deb7f34264964cf2dca08f1fbb69723e4001");
  const cmp = compare(car, car);
  assert.equal(cmp.dHaus, 1.4449317221683238e-12);
  assert.equal(cmp.dHausVis, 1.4449317221683238e-12);
  assert.equal(cmp.movedArea, 0);
  assert.equal(cmp.bboxMax, 0);
});

// #11492 m3: tri-census, the fit audit and the viewer each kept a hand-copied car-script list; they drifted (one
// lacked CarShade, one CockpitRig/CarMesh) and skipped a missing path in silence. One list now, from the manifest.
test("the shared car-VM list covers every manifest car-model script, in manifest order", () => {
  const { CARVIEW } = createRequire(import.meta.url)("../../tools/manifest.cjs");
  assert.deepEqual(CAR_MODEL_SCRIPTS.filter((f) => !CAR_FILES.includes(f)), [], "car-model scripts the shared list lacks");
  for (const f of ["js/car/car-shade.js", "js/car/cockpit-rig.js", "js/car/car-mesh.js", "js/car/crest-paths.js", "js/car/livery-stations.js"]) {
    assert.ok(CAR_FILES.includes(f), f);
  }
  const inManifest = CAR_FILES.filter((f) => CARVIEW.includes(f));
  assert.deepEqual(inManifest, CARVIEW.filter((f) => inManifest.includes(f)), "CARVIEW's relative order");
  assert.ok(CAR_FILES.indexOf("js/data/legends.js") < CAR_FILES.indexOf("js/car/liveries.js"), "Legends ahead of Liveries");
  for (const f of CAR_FILES) assert.ok(fs.existsSync(path.join(ROOT, f)), `${f} exists`);
});

test("a missing car script throws instead of being skipped", () => {
  const ctx = vm.createContext({});
  const ghost = ["js", "car", "absent-car-script.js"].join("/");   // built, so no source comment names a dead path
  assert.throws(() => runCarFiles(ctx, ROOT, [ghost]), /absent-car-script\.js is missing/);
  assert.throws(() => loadCar(mkTmpDir("car-files-")), /js\/core\/log\.js is missing/);
});
