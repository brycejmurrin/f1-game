/* Verify actual rig transforms against the floor and prop targets. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

function setup() {
  const ctx = vm.createContext({});
  for (const name of ["core/mat4", "track/core/geom", "track/core/pit", "garage/scene-prims", "garage/crew-draw", "garage/crew-motion",
    "garage/crew-service", "garage/garage-data", "garage/crew-choreo"]) {
    const f = "js/" + name + ".js";
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
  }
  const [motion, body, clips, service] = vm.runInContext(
    "[GarageCrewMotion, GarageCrewDraw.body, GarageCrewChoreo, GarageCrewService]", ctx);
  const draws = [], gfx = { createMesh: data => data, draw: (mesh, m) => draws.push(Array.from(m)) };
  const rig = motion.create(gfx, [.8, .1, .1], [.1, .1, .1], body.helmet, "choreo");
  const actors = clips.actors(12), people = service.layout({});
  return {
    boot: rig.mesh.boot.pos,
    sample(role, t, calm, side) {
      if (role === "in" || role === "out")
        return service.layout({ serviceTime: t, seconds: t, direction: role, calm }, people);
      clips.sample(role, t, side, actors, t, calm);
      return actors;
    },
    draw(a, i) {
      draws.length = 0;
      motion.draw(rig, gfx, a.x, a.z, a.yaw, a, i, {});
      return draws;
    },
  };
}

test("swinging boots clear the floor and roll through each straight stride without moving the ankle", () => {
  const { boot, sample, draw } = setup();
  for (const role of ["pushout", "inspect", "in", "out"]) for (const calm of [false, true]) {
    let toe = 0, heel = 0;
    for (let frame = 0; frame <= (role === "inspect" ? 390 : 180); frame++) {
      const actors = sample(role, frame / 30, calm, -1);
      for (let i = 0; i < (role === "pushout" ? 2 : 4); i++) {
        const a = actors[i];
        if (!a.feet || a.roll || a.footYaw) continue;
        const m = draw(a, i);
        for (let k = 0; k < 2; k++) {
          const ankle = m[4 + 5*k], y = a.feet[3*k + 1], pitch = -ankle[9];
          assert.ok(Math.abs(ankle[13] - y) < 1e-6);
          if (calm || y <= .080001) assert.ok(Math.abs(pitch) < .00001);
          if (pitch > .05) toe++;
          if (pitch < -.05) heel++;
          let sole = Infinity;
          for (let j = 0; j < boot.length; j += 3)
            sole = Math.min(sole, ankle[13] + ankle[5]*boot[j+1] + ankle[9]*boot[j+2]);
          assert.ok(sole >= -.0001 && (y > .080001 || Math.abs(sole) < .0001), role + " sole " + sole);
        }
      }
    }
    if (!calm) assert.ok(toe > 0 && heel > 0, role + " toe and heel lead");
  }
});

test("tyre handlers counter-swing unloaded arms, then lock both wrists to the blanket", () => {
  const { sample, draw } = setup();
  for (const role of ["in", "out"]) for (const calm of [false, true]) {
    const swing = [0, 0, 0, 0], grips = [0, 0, 0, 0];
    for (let f = 0; f <= 360; f++) {
      const people = sample(role, f / 60, calm, 1);
      for (let i = 0; i < 4; i++) {
        const a = people[i], m = draw(a, i);
        if (calm) assert.equal(Math.abs(a.swing) + Math.abs(a.twist), 0);
        if (!a.coverAttached && Math.abs(a.swing) > .04) {
          swing[i]++;
          assert.ok(a.swing * (a.feet[2] - a.feet[5]) < 0);
        }
        if (!a.coverAttached) continue;
        grips[i]++;
        for (const k of [0, 1]) {
          const fore = m[6 + 5*k];
          const dx = fore[12] + .30*fore[4] - a.x, dz = fore[14] + .30*fore[6] - a.z;
          const forward = Math.sin(a.yaw)*dx + Math.cos(a.yaw)*dz;
          const lateral = Math.cos(a.yaw)*dx - Math.sin(a.yaw)*dz;
          assert.ok(Math.abs(forward - (a.coverReach - .215)) < .00001);
          assert.ok(Math.abs(lateral - (k ? -.22 : .22)) < .00001);
          assert.ok(Math.abs(fore[13] + .30*fore[5] - (a.coverY + .35)) < .00001);
        }
      }
    }
    assert.ok(grips.every(n => n > 0));
    if (!calm) assert.ok(swing.every(n => n > 0));
  }
});

test("working legs stay connected and lateral push steps stay at walking pace", () => {
  const { sample, draw } = setup();
  for (const id of ["wingtrim", "repair", "rainchange", "pushback"]) for (const side of [1, -1]) {
    const last = [];
    for (let frame = 0; frame <= 13*60; frame++) {
      const t = frame/60, crew = sample(id, t, false, side);
      for (let i=0; i<4; i++) {
        const a = crew[i];
        if (a.prop !== "gun" && !(id === "pushback" && i < 2)) continue;
        const m = draw(a, i);
        for (let k=0; k<2; k++) {
          const hip = m[2+5*k], boot = m[4+5*k], index = 2*i+k;
          const span = Math.hypot(hip[12]-boot[12], hip[13]-boot[13], hip[14]-boot[14]);
          assert.ok(span <= .871, id+" hip to ankle "+span+" at "+t);
          if (id === "pushback" && t >= 7.74 && t <= 8.54)
            assert.ok(60*Math.abs(boot[14]-last[index]) < 2.6, "lateral speed at "+t);
          last[index] = boot[14];
        }
      }
    }
  }
});
