/* car-mirror-hotpath — two mirror hot-path bounds from #10148. No browser.
 * m1: CarMesh's mirror-lamp meshes are capped and freed (a distinct mirror scale per
 *     car used to leak one GPU mesh each, forever).
 * m2: CarDraw.mirrorBodyContext reads body.classList "bc-on" once per frame, not once
 *     per rival. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadParts } from "../../tools/car/parts-sweep.mjs";
import { carDrawVm } from "../helpers/car-draw-vm.mjs";

test("mirror lamps: 200 distinct mirror scales keep at most 32 live meshes", () => {
  const M = loadParts();
  let created = 0, freed = 0;
  const live = new Set();
  M.CarMesh.init({
    createMesh: (d) => { created++; const m = { d }; live.add(m); return m; },
    freeMesh: (m) => { assert.ok(live.delete(m), "each mesh freed once"); freed++; },
    draw() {},
  });
  const mat = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  // Car3D clamps the scale to 0.85..1.35 and keys on 3 decimals: 200 steps of 0.0025 are 200 keys.
  for (let i = 0; i < 200; i++) M.CarMesh.drawMirrorLights(mat, M.Car3D.mirrorLightAnchors("ferrari", 0.85 + i * 0.0025));
  assert.equal(created, 200, "every scale is a distinct anchors result");
  assert.ok(created - freed <= 32, `createMesh − freeMesh = ${created - freed}, cap 32`);
  // The cap does not cost the hit path: a repeat of the newest scale is still one mesh.
  const a = M.Car3D.mirrorLightAnchors("ferrari", 0.85 + 199 * 0.0025);
  const before = created;
  M.CarMesh.drawMirrorLights(mat, a); M.CarMesh.drawMirrorLights(mat, a);
  assert.equal(created, before, "a cached scale builds nothing");
});

// The mirror-body LOD rig of mirror-pass-carbuild.test.mjs, trimmed: opt-in mirrorBodyLod,
// a MirrorPass stub that is drawing, and a G.frame with the mirror camera.
function rig() {
  const v = carDrawVm();
  v.field((c, i) => (c.isPlayer ? 1000 : 800 - i));
  v.G.store.set("mirrorBodyLod", 1);
  v.mirror({ drawWorldMeshes: (f) => { v.G.frame = f; } });
  v.carDraw.warmCarAssets();
  let reads = 0;
  const cl = v.ctx.document.body.classList, contains = cl.contains;
  cl.contains = (c) => { if (c === "bc-on") reads++; return contains(c); };
  const snapshot = { shown: true, rect: [0, 0, 400 / 1280, 114 / 720], pip: { shown: false } };
  v.ctx.MirrorPass.instance = () => ({ drawing: () => true, state: () => snapshot });
  const proj = new Float32Array(16); proj[0] = proj[5] = 1;
  const view = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1]);
  const vp = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, -1, 0, 0, 0, 0]);
  const mat = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -100, 1]);
  // One mirror frame: the frame's first call re-arms the view read, then every rival draws.
  const frame = (rivals) => {
    v.carDraw.advanceWheelPhases(0);
    v.G.frame = { view, viewProj: vp, proj, mirrorLite: false };
    reads = 0;
    for (const c of rivals) v.carDraw.drawMirrorCar(c, mat, {}, false);
    return reads;
  };
  return { v, frame };
}

test("mirror bodies: one bc-on classList read per frame, whatever the rival count", () => {
  const { v, frame } = rig();
  const rivals = v.G.cars.filter((c) => !c.isPlayer);
  assert.ok(rivals.length >= 6);
  for (const n of [1, 6, rivals.length]) assert.equal(frame(rivals.slice(0, n)), 1, `${n} rivals`);
  // Broadcast on: still one read, and every rival falls back to its detailed body.
  v.classes.add("bc-on");
  assert.equal(frame(rivals), 1, "bc-on: one read");
});
