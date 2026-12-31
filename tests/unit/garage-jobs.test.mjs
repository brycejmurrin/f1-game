// Four manual service sequences. Check the live crew clock, including a
// return timed to a different car speed, rather than assuming wall time.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { load } from "../helpers/garage-hi-harness.mjs";
import { ROOT } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

function setup() {
  const read = f => fs.readFileSync(path.join(ROOT, f), "utf8");
  const { ctx, get } = load(read);
  for (const f of ["js/garage/garage-data.js", "js/garage/crew-choreo.js"])
    vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  const crew = get("GarageCrewChoreo");
  return { crew, arrival: get("GarageArrival"), cast: crew.actors() };
}

test("the jack advances only after parking and keeps its handle through both pump strokes", () => {
  const { crew, cast } = setup();
  for (const side of [1, -1]) {
    function jack(t) {
      assert.equal(crew.sample("jackin", t, side, cast), 4);
      const a = cast[0];
      assert.equal(a.prop, "jack");
      assert.equal(a.hold, 1);
      assert.ok(Math.abs(a.x) < .001 && Math.abs(a.yaw) < .001);
      return a;
    }
    assert.equal(jack(8.4).z, -4.84);
    for (const t of [8.75, 12]) {
      const feet=jack(t).feet;
      assert.ok(Math.max(feet[1],feet[4])>.10);
    }
    assert.equal(jack(9.4).z, -4.16);
    for (const [t, raised] of [[9.61, 9.99], [10.26, 10.71]]) {
      assert.ok(jack(t).handY < .67);
      assert.ok(jack(raised).handY > .88);
    }
    assert.equal(jack(12.65).z, -4.84);
  }
});

test("fan operators overlap, the release is delayed and the blanket handlers withdraw in pairs", () => {
  const { crew, cast } = setup();
  crew.sample("cooling", 10.71, 1, cast);
  assert.ok(cast[0].lean > .29 && cast[1].lean > .29);
  assert.ok(cast[0].z > 0 && cast[1].z < 0);
  crew.sample("releasepit", 2.3, 1, cast);
  assert.ok(cast[0].handY > 1.4 && cast[3].handY < 1);
  crew.sample("releasepit", 3.98, 1, cast);
  assert.ok(cast[0].handY < 1 && cast[3].handY > 1.35);
  crew.sample("tyrepull", 2.87, 1, cast);
  assert.ok(Math.abs(cast[0].x) > 2 && Math.abs(cast[1].x) > 1.9);
  assert.ok(Math.abs(cast[2].x) < 1.5 && Math.abs(cast[3].x) < 1.5);
});

test("each manual service crew is selectable and clears the car and camera rigs", () => {
  const { crew, arrival, cast } = setup();
  for (const [id, dir] of Object.entries({ cooling: "in", jackin: "in", releasepit: "out", tyrepull: "out" })) {
    const key = dir === "in" ? "enterCrew" : "leaveCrew";
    assert.ok(!crew.MIX[dir].includes(id));
    for (const angle of ["left", "right", ...arrival.RIG_IDS]) {
      const cfg = arrival.settings({ angle, [key]: id, sway: 0, carSpeed: 1.2 });
      const pose = arrival.poseFor(dir);
      for (let t = 0, end = arrival.duration(cfg, dir); t <= end; t += .05) {
        const car = pose(t, cfg, true), eye = car.eye;
        assert.equal(car.crew, id);
        const n = crew.sample(id, car.crewTime ?? t, car.side, cast, t, true);
        const c = Math.cos(car.yaw), s = Math.sin(car.yaw);
        for (let i = 0; i < n; i++) {
          const a = cast[i], dx = a.x-car.x, dz = a.z-car.z;
          const at = id+" "+angle+" "+i+" at "+t;
          assert.ok(Math.abs(dx*c-dz*s) >= 1.25 || Math.abs(dx*s+dz*c) >= 3.2, at+" car");
          assert.ok(Math.hypot(eye[0]-a.x, eye[2]-a.z, Math.max(0,eye[1]-1.8)) >= .8, at+" camera");
        }
      }
    }
  }
});
