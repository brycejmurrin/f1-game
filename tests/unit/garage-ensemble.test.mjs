// Exercise the real lazy garage assembly, including EXTREME build scopes.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";
import { load, badTriangle, LIV } from "../helpers/garage-hi-harness.mjs";

const ids = ["cooling", "jackin", "releasepit", "tyrepull", "coldstart", "practice", "qualifying", "wingtrim", "repair", "rainchange",
  "pushback", "scales", "doublebay", "victory", "retirement"];
const read = f => fs.readFileSync(path.join(ROOT, f), "utf8");

function build(dense) {
  const { ctx, gfx, meshes, warns, get } = load(read, { features: { crewHi: dense }, hi: true });
  for (const f of ["js/garage/garage-data.js", "js/garage/crew-choreo.js"])
    vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  const c = get("GarageCrewChoreo"), motion = get("GarageCrewMotion");
  const [rig, p] = get("GaragePrims").run("crew", () => [
    motion.create(gfx, LIV.c1, LIV.c2, get("GarageCrewDraw").body.helmet, "choreo"),
    c.createProps(gfx, LIV.c2, LIV.c1)
  ]);
  assert.deepEqual(warns, []);
  const draw = (id, t, side = 1, calm = false) => c.draw(rig, p, gfx, id, t, side, t, calm, {});
  return { c, p, gfx, meshes, draw, arrival: get("GarageArrival"), data: get("GarageData").CLIPS };
}

test("support tools upload once in the dense garage only and free once per handle", () => {
  for (const dense of [false, true]) {
    const { c, p, gfx, meshes, draw, data } = build(dense);
    const before = meshes.length, freed = [];
    assert.equal(badTriangle([meshes[p.blanket.id - 1]]), null);
    assert.equal(Boolean(p.camera && p.fieldKit), dense);
    if (dense) {
      const tools = [p.camera, p.fieldKit].map(h => meshes[h.id - 1]);
      assert.equal(badTriangle(tools), null);
      assert.ok(tools.reduce((n, m) => n + m.idx.length / 3, 0) < 1600);
    }
    for (const id of ids) {
      const n = draw(id, 1);
      assert.equal(n, data[id].actors.length + (dense ? id === "victory" ? 12 : 8 : 2), id);
    }
    assert.equal(draw("pushout", 1), data.pushout.actors.length + 2);
    assert.equal(draw("pit", 1), 10);
    assert.equal(meshes.length, before);
    gfx.freeMesh = h => freed.push(h);
    assert.equal(c.freeProps(p, gfx), dense ? 12 : 10);
    assert.equal(new Set(freed).size, freed.length);
    assert.equal(freed.length, dense ? 12 : 10);
  }
});

test("a seek restores the camera operator's grip, ear cue and planted boots", () => {
  const { p, draw, gfx } = build(true);
  const frame = (t, calm) => {
    const trace = [];
    gfx.draw = (mesh, m) => {
      assert.ok(mesh && m.every(Number.isFinite));
      trace.push([mesh.id, ...m]);
    };
    draw("coldstart", t, -1, calm);
    const film = p.watch[2], camera = trace.find(row => row[0] === p.camera.id);
    assert.ok(Math.abs(camera[13] - film.x - Math.sin(film.yaw) * film.reach) < 1e-6);
    assert.ok(Math.abs(camera[14] - film.handY) < 1e-6);
    assert.ok(Math.abs(camera[15] - film.z - Math.cos(film.yaw) * film.reach) < 1e-6);
    for (const a of p.watch.slice(0, 8)) {
      assert.ok(a.feet[0] - a.feet[3] > .35);
      assert.ok(Math.abs(a.feet[1] - .08) < 1e-6 && a.feet[1] === a.feet[4]);
    }
    return trace.slice(-(8 * 12 + 4));
  };
  const shot = frame(1.6, false);
  assert.equal(p.watch[0].listen, 1);
  assert.notDeepEqual(shot, frame(6, false));
  assert.deepEqual(shot, frame(1.6, false));
  assert.deepEqual(frame(1.6, true), frame(6, true));
  assert.equal(p.watch[0].listen, 0);
});

test("support marks clear foreground work, one another, car and moving cameras", () => {
  const { c, p, draw, arrival, data } = build(true), out = c.actors(12);
  for (const id of ids) {
    const { dir, result } = data[id], kind = result ? "home" : dir;
    const pose = result ? arrival.poseHome : dir === "in" ? arrival.pose : arrival.poseOut;
    const key = result ? "homeCrew" : dir === "in" ? "enterCrew" : "leaveCrew";
    for (const angle of ["left", "right", "cut", ...arrival.RIG_IDS]) {
      const cfg = arrival.settings({ angle, sway: 0, [key]: id, result });
      const side = pose(0, cfg, true).side;
      const n = draw(id, 0, side) - data[id].actors.length;
      for (let i = 0; i < n; i++) for (let j = 0; j < i; j++)
        assert.ok(Math.hypot(p.watch[i].x - p.watch[j].x, p.watch[i].z - p.watch[j].z) >= .95);
      for (let t = 0, end = arrival.duration(cfg, kind); t <= end; t += .05) {
        const car = pose(t, cfg, true), eye = car.eye;
        const count = c.sample(id, t, car.side, out, t, false);
        const cos = Math.cos(car.yaw), sin = Math.sin(car.yaw);
        for (let i = 0; i < n; i++) {
          const a = p.watch[i], dx = a.x - car.x, dz = a.z - car.z;
          const at = `${id} ${angle} t=${t.toFixed(2)} support ${i}`;
          assert.ok(Math.abs(dx * cos - dz * sin) >= 1.25 || Math.abs(dx * sin + dz * cos) >= 3.2, at + " car");
          assert.ok(Math.hypot(eye[0] - a.x, eye[2] - a.z, Math.max(0, eye[1] - 1.8)) >= .8, at + " camera");
          for (let j = 0; j < count; j++) assert.ok(Math.hypot(out[j].x - a.x, out[j].z - a.z) >= .95, at + " crew " + j);
        }
      }
    }
  }
});

test("manual jobs keep both feet ordered through mirrored approaches, lateral push and retreat", () => {
  const { c, data } = build(false), left = c.actors(), right = c.actors();
  for (const id of ids) {
    assert.equal(data[id].mix, false);
    for (let frame = 0; frame <= data[id].len*60; frame++) {
      const t = frame/60;
      const count = c.sample(id, t, 1, left);
      c.sample(id, t, -1, right);
      for (let i=0; i<count; i++) {
        const a = left[i], b = right[i];
        assert.equal(a.x, -b.x);
        assert.ok(a.turn === -b.turn);
        assert.ok(Math.abs(a.transfer + b.transfer)<1e-6);
        for (const p of [a,b]) {
          const span = p.feet[0]-p.feet[3];
          assert.ok(span>.29 && span<.78, id+" "+i+" t="+t+" stance="+span);
          assert.ok(Math.min(p.feet[1],p.feet[4])>=.07999);
        }
      }
    }
  }
});
