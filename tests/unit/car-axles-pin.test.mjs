// car-axles-pin — characterization pin for #9284 m1 (wheel radius and axle copies onto Car3D.AXLES).
// The car body, the three wheel builders and the garage turntable's wheel transforms must hash identically
// before and after the copies in car-wheels.js read Car3D.AXLES. Real js/car sources in a node vm, no browser.
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const ctx = { console, Math, Object, Array, Float32Array, Uint16Array, Uint32Array, JSON, Number, String, Boolean, isFinite, isNaN, WeakMap, Map, Set };
ctx.globalThis = ctx; ctx.window = ctx; vm.createContext(ctx);
for (const f of ["js/core/log.js", "js/core/mat4.js", "js/data/teams.js", "js/car/parts.js", "js/car/liveries.js", "js/car/helmets.js", "js/car/car-geometry.js", "js/car/car-wheels.js", "js/car/car-material-shade.js", "js/car/car-materials.js", "js/car/car-shade.js", "js/car/car-body-geom.js", "js/car/car3d.js", "js/physics/consts.js"])
  vm.runInContext(read(f), ctx, { filename: absSrc(f) });
const { Car3D, CarWheels, PhysicsConsts } = vm.runInContext("({ Car3D, CarWheels, PhysicsConsts: window.PhysicsConsts })", ctx);

const hash = (m) => crypto.createHash("sha256")
  .update(JSON.stringify({ pos: Array.from(m.pos), nrm: Array.from(m.nrm), col: Array.from(m.col), mat: Array.from(m.mat), idx: Array.from(m.idx) }))
  .digest("hex").slice(0, 16);

test("one wheel radius: CarWheels.WHEEL_R, Car3D.AXLES.wheelY and PhysicsConsts.WHEEL_R agree", () => {
  assert.equal(CarWheels.WHEEL_R, Car3D.AXLES.wheelY);
  assert.equal(PhysicsConsts.WHEEL_R, Car3D.AXLES.wheelY);
});

test("car body and wheel meshes hash identically (pinned before the axle carve)", () => {
  const BAND = [0.85, 0.10, 0.08], CAL = [0.9, 0.2, 0.1];
  const got = {
    body: hash(Car3D.build([0.8, 0.05, 0.05], [0.1, 0.1, 0.1])),
    wheel: hash(Car3D.buildWheel(0.32, BAND, CAL)),
    wheelDefaultW: hash(Car3D.buildWheel(0, BAND, CAL)),
    layersRot: hash(Car3D.buildWheelLayers(0.38, BAND, CAL).rotating),
    layersFixed: hash(Car3D.buildWheelLayers(0.38, BAND, CAL).fixed),
    far: hash(Car3D.buildFarWheel(0.36)),
  };
  assert.deepEqual(got, PIN);
});

test("garage turntable wheel transforms are identical (pinned before the axle carve)", () => {
  const draws = [];
  let n = 0;
  const gfx = { createMesh: () => ({ id: n++ }), freeMesh() {}, draw: (mesh, world) => draws.push([mesh.id, ...Array.from(world, (v) => +v.toFixed(6))]) };
  const g = CarWheels.createGarage(gfx);
  g.prepare("pin", null, { tyres: 1, brakes: 1 });
  const base = new Float32Array(16); base[0] = base[5] = base[10] = base[15] = 1;
  g.draw(base, 1.234, 0.2, null);
  assert.equal(draws.length, 8);
  assert.equal(crypto.createHash("sha256").update(JSON.stringify(draws)).digest("hex").slice(0, 16), GARAGE_PIN);
});

// body re-pinned for #12965 (2026 helmet parts on the full-paint lid; wheels and garage transforms unchanged)
const PIN = { body: "a3e2033afcaf3c2a", wheel: "3bfcd8da868d2725", wheelDefaultW: "708b6896d41435c5",
  layersRot: "d268864eea99f9ea", layersFixed: "93b2015dd52b0b7a", far: "cd8a3f10d3e95936" };
const GARAGE_PIN = "6ff78bf576708ad9";
