/* drill-aero-class-vm.test.mjs — the Aero drill in an F2, F3 or GT car (#14550): the cars start under the class's own top
 * speed, and "Brake for Turn 1" comes at that car's braking point. F1 is unchanged (drill-aero-golden-vm.test.mjs).
 *
 * Run: node --test tests/unit/drill-aero-class-vm.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";

import { handling } from "../../car-studio/handling.mjs";
import { drillGame } from "../helpers/drill-boot.mjs";
import { aeroDrill } from "../helpers/learn-drill-vm.mjs";

const CLASSES = ["F1", "F2", "F3", "GT"];
const top = (G, id) => G.vTop() * (handling[id]?.speed ?? 1);
const fit = (G, id) => { G.setupCam.raceModel = () => (handling[id] ? { drive: handling[id] } : null); };

for (const id of CLASSES) {
  test(`${id}: the drill places both cars at shares of the class's own top speed`, async () => {
    const g = await drillGame({ carMeshes: false });
    try {
      fit(g.G, id);
      const launched = await g.apex.drillLaunch("aero");
      assert.equal(launched.ok, true, JSON.stringify(launched));
      const up = await g.stepUntil(() => g.G.state === "race" && g.apex.drillState().staging === false, { maxSteps: 600 });
      assert.ok(up.ok, "the drill race never started");
      const G = g.G, p = G.player, rival = G.cars.find((c) => c !== p);
      assert.equal(p.tyreBaseMods.drive ?? null, handling[id] ?? null, "the drill keeps the picked class");
      assert.ok(Math.abs(p.speed - top(G, id) * 0.94) < 1e-6, `player ${p.speed}`);
      assert.ok(Math.abs(rival.speed - top(G, id) * 0.80) < 1e-6, `rival ${rival.speed}`);
    } finally { g.close(); }
  });
}

test("the Turn 1 cue sits within 10 m of each class's kinematic braking point, and one guide follows a class change", async () => {
  const run = await aeroDrill();
  try {
    const { g, G } = run, P = G.player, prev = G.setupCam.raceModel;
    const PC = g.sandbox.PhysicsConsts, DL = g.sandbox.DrivingLine;
    // game.js's drivingLineApi(track) with the class's own factors (it is not reachable from the VM).
    const api = (drive) => Object.assign(vm.runInContext(`(function (trk) { return { id: trk.def.id, total: trk.total, track: trk,
      sample: (s, o) => Tracks.sample(trk, s, o), curvature: (s) => Tracks.curvature(trk, s),
      lineAt: (s) => TrackLine.at(trk, s) }; })`, g.ctx)(G.track), { accel: G.aTop(), vTop: G.vTop(), grip: 1,
      latMax: PC.LAT_MAX * (drive?.cornering ?? 1), downforce: PC.DOWNFORCE * (drive?.aero ?? 1), brake: PC.BRAKE * (drive?.braking ?? 1) });
    const turnAt = G.track.def.turns[0] * G.track.total;
    // A guide whose instruction line (the card's <strong>) this test holds.
    const doc = g.ctx.document, make = doc.createElement;
    let task = null;
    doc.createElement = function (tag, ...rest) { const el = make.call(doc, tag, ...rest); if (tag === "strong") task = el; return el; };
    const guide = vm.runInContext("AeroDrill", g.ctx).descriptor().guide(G, null);
    doc.createElement = make;
    const marks = {};
    for (const id of [...CLASSES, "F1"]) {
      const drive = handling[id] ?? null;
      fit(G, id); G.recomputePlayerMods(); G.setupCam.raceModel = prev;
      assert.equal(P.tyreBaseMods.drive ?? null, drive, `${id}: the class is on`);
      DL.reset();   // as drivingLineApi does on a class change
      const line = api(drive);
      let mark = null;
      for (let s = 150; s < turnAt - 24; s++) {
        P.s = s;
        guide.draw({}, line, 1, true);
        if (/^Brake for Turn 1$/.test(task.textContent)) { mark = s + 14; break; }
      }
      const v = top(G, id), apex = DL.speedAt(turnAt);
      const own = turnAt - (v * v - apex * apex) / (2 * line.brake * DL.DEFAULTS.brakeMul);
      assert.ok(mark && Math.abs(mark - own) <= 10, `${id}: cue at ${mark} m, own braking point ${own.toFixed(1)} m`);
      if (marks[id]) assert.equal(mark, marks[id], "back in F1 the cue is F1's again");
      marks[id] = mark;
    }
    assert.deepEqual(marks, { F1: 476, F2: 476, F3: 480, GT: 468 });
  } finally { run.close(); }
});
