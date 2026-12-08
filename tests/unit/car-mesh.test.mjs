// #9284 m2 characterization pin: ONE cockpit frame of the 2000s (retro) wheel, drawn through the public
// CarMesh surface in a node VM with a recording gfx. The draw-call count and a hash of every call (which
// mesh, by creation order; its matrix; its opts) must stay identical across the retro-telemetry move
// behind a facade. No browser (~0.1 s).
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { read } from "../helpers/root.mjs";

// The eager load order (tools/manifest.cjs FULL): the facade move adds its file here, nothing else.
const CAR_MESH_VM = ["js/core/mat4.js", "js/physics/consts.js", "js/car/cockpit-rig.js", "js/car/car-mesh.js"];
function loadMesh() {
  const made = [], draws = [];
  const ctx = { Log: { info() {}, warn() {}, error() {} }, AppearanceOpts: { speed: (n) => Math.round(n), units: () => "kph" } };
  ctx.window = ctx;
  vm.createContext(ctx);
  for (const f of CAR_MESH_VM) vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  vm.runInContext("this.CarMesh = CarMesh;", ctx);
  ctx.CarMesh.init({
    createMesh(d) { const m = { id: made.length, d }; made.push(m); return m; },
    freeMesh() {},
    draw(m, mat, opt) { draws.push({ id: m.id, mat: Array.from(mat, (v) => +v.toFixed(6)), opt: { ...opt } }); },
  });
  return { CarMesh: ctx.CarMesh, made, draws };
}
const MAT = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0.1, 0.9, 1.4, 1];
const digest = (draws) => crypto.createHash("sha256").update(JSON.stringify(draws)).digest("hex").slice(0, 16);

// One race frame and one all-lamps frame, as car-draw.js drawCockpitRig hands them over, then the preview's still frame.
function cockpitFrames(CarMesh) {
  CarMesh.drawRetroTelemetry(MAT, { gear: 6, energy: 0.55, rpm: 10500 }, 243, 12.3);
  CarMesh.drawRetroTelemetry(MAT, { gear: 7, energy: 0.9, rpm: 12400, deploying: true, aeroX: 0.6, otT: 0.5,
    throttleDemand: 0.8, brakeDemand: 0.2 }, 301, 40.05);
  CarMesh.drawRetroTelemetry(MAT, { gear: 1, speed: 0, energy: 1, rpm: 4000 }, 0, 0);
}

test("one retro cockpit frame: draw-call count and call hash are pinned", () => {
  const { CarMesh, made, draws } = loadMesh();
  cockpitFrames(CarMesh);
  assert.equal(draws.length, 26, "draw calls across the three pinned frames");
  assert.equal(made.length, 18, "meshes built for those frames");
  assert.equal(digest(draws), "d68de92ef9773002", "every call: mesh, matrix, opts");
});

test("primeRetroDigits draws each digit at four places", () => {
  const { CarMesh, draws } = loadMesh();
  CarMesh.primeRetroDigits(MAT);
  assert.equal(draws.length, 40);
  assert.equal(digest(draws), "64b947c272c43e99");
});
