/* car-draw-frame-pin.test.mjs — characterization pin for #9284 m3 (the wheel
 * block carve out of js/car/car-draw.js and its read-only render view). ONE
 * frame of the real CarDraw seam over the recording renderer of
 * tests/helpers/car-draw-vm.mjs: the wheel phases, every car's planted wheels
 * (player, near and far rivals, a car in its box with its crew), the cockpit
 * rig, three mirror cars, the exhaust fx and the decal flush. The pin is the
 * draw-call count and a digest of what each draw was handed (mesh + world
 * matrix + opts), so a carve that reorders, drops or re-poses a draw fails it.
 * Taken on the pre-carve tip; a carve must leave both numbers identical. */
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { carDrawVm } from "../helpers/car-draw-vm.mjs";

const r4 = (x) => (typeof x === "number" ? Math.round(x * 1e4) / 1e4 : x);
const label = (m) => (m == null ? "null" : m.carMesh || (m.kind ? m.kind + (m.team ? ":" + m.team : "") + (m._field ? ":field" : "") : JSON.stringify(m).slice(0, 40)));

function oneFrame() {
  const v = carDrawVm({ cam: "cockpit" });
  const { G, ctx, carDraw } = v;
  ctx.CockpitOpts = { haloSize: () => 2, body: () => "standard", wheel: () => "f1", interior: () => "team",
    layout: () => ({ wheelS: 1, wheelY: 0.5, wheelZ: 0.4 }), wheelHasScreen: () => true };
  ctx.Car3D.cockpitMirrorGlass = () => [];
  Object.assign(G, { raceTimeOfDay: "day", track: { total: 5000, def: {} }, dashKph: (sp) => sp * 3.6, raceT: 3.25,
    STEER_SPEED_REF: 40, camEye: [0.3, 1.1, 100] });
  G.pits = { stopAnim: (c) => (c.pitState === "box" ? { lift: 0.05, off: 0.12 } : null) };
  const cars = v.field((_c, i) => 100 + i * 9);
  cars.forEach((c, i) => {
    c.speed = 40 + i * 3; c.steerVis = ((i % 5) - 2) * 0.2; c.kCur = (i % 3 - 1) * 0.004;
    c.brakeHeat = (i % 4) * 0.3; c.flatSpot = i % 6 === 0 ? 0.25 : 0; c.wheelLock = i % 7 === 0 ? 0.5 : 0;
    c.tyre = { colour: [i / 22, 0.5, 0.2] }; c.exhaustPop = i % 2 ? 0.4 : 0;
  });
  cars[3].pitState = "box"; cars[3].s = 101; cars[3].speed = 0;
  Object.assign(G.player, { gear: 3, rpm: 9000, energy: 0.5 });
  const draws = [];
  const gfx = G.gfx, rawDraw = gfx.draw;
  gfx.draw = (mesh, m, o) => {
    draws.push(label(mesh) + "|" + (m && m.length === 16 ? Array.from(m, r4).join(",") : "-") + "|" +
      (o ? Object.keys(o).sort().map((k) => k + "=" + r4(o[k])).join(";") : "-"));
    rawDraw(mesh, m, o);
  };
  const mat = (s, x) => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, s, 1]);
  const wheelOpts = { roughness: 0.55, metalness: 0.30, specular: 0.45, emissive: 0, doubleSided: true };

  carDraw.advanceWheelPhases(1 / 60);
  carDraw.beginDecals();
  for (const c of cars) {
    const m = mat(c.s, c.x || 0);
    carDraw.drawPlayerWheels(c, m, 1 / 60, wheelOpts, false, 0, 1, false);
    carDraw.drawPitCrew(c, m);
    carDraw.drawExhaustFx(c, m, !!c.isPlayer, true);
    carDraw.queueCarDecals(carDraw.paintTeam(c), m, c.num, false, !!c.isPlayer, c.visualSetup, c.visStamp);
  }
  carDraw.drawCockpitRig(G.player, mat(G.player.s, 0), 1 / 60, {});
  carDraw.drawPlayerWheels(G.player, mat(G.player.s, 0), 1 / 60, wheelOpts, true, 0.3, 1.4, false);
  for (const c of cars.slice(1, 4)) carDraw.drawMirrorCar(c, mat(c.s, 0), { carPaint: 1 }, false);
  carDraw.flushDecals(false);
  const crew = carDraw.pitCrewDrawn();
  return { count: draws.length, crew, digest: crypto.createHash("sha256").update(draws.join("\n")).digest("hex").slice(0, 16) };
}

test("one CarDraw frame: draw-call count and digest are pinned (#9284 m3 carve must not move them)", () => {
  const a = oneFrame(), b = oneFrame();
  assert.deepEqual(a, b, "the frame is deterministic");
  assert.equal(a.crew, 1, "the boxed car's crew draws once");
  assert.equal(a.count, PIN.count, "draw-call count");
  assert.equal(a.digest, PIN.digest, "draw sequence digest (mesh, matrix, opts)");
});

const PIN = { count: 350, digest: "1cf38478d9c05b63" };

test("the fixed hubs reuse wheel centres and axles without inheriting tyre spin", () => {
  const { G, field, ctx, rec, carDraw } = carDrawVm();
  field(() => 0);
  const base = new Float32Array([0.8, 0.36, 0.48, 0, 0, 0.8, -0.6, 0, -0.6, 0.48, 0.64, 0, 7, 3, 51, 1]);
  Object.assign(G.player, { speed: 59, steerVis: -0.72, wheelLock: 0.3, flatSpot: 0.4 });
  G.STEER_SPEED_REF = 0;
  carDraw.advanceWheelPhases(1 / 60);
  const mul = ctx.M4.mulTo;
  let calls = 0;
  ctx.M4 = { ...ctx.M4, mulTo(...args) { calls++; return mul(...args); } };
  carDraw.drawPlayerWheels(G.player, base, 0, {}, false, 0, 1.4, false);
  assert.equal(rec.mats.length, 8);
  for (let i = 0; i < 4; i++) {
    const angle = i < 2 ? G.player.steerVis * ctx.PhysicsConsts.WHEEL_STEER_VIS : 0;
    const s = Math.sin(angle), c = Math.cos(angle);
    const local = new Float32Array([c * 1.4, 0, -s * 1.4, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]);
    const expected = mul(new Float32Array(16), base, local);
    assert.deepEqual(rec.mats[i + 4].slice(0, 12), Array.from(expected.slice(0, 12)));
    assert.deepEqual(rec.mats[i + 4].slice(12), rec.mats[i].slice(12));
  }
  assert.ok(calls <= 4, `expected at most one full matrix product per wheel, got ${calls}`);
});
