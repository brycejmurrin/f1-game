/* replay-class-voice-vm.test.mjs — the shipped game.js hands the replay each car's own gearbox and voice (#16306).
 *
 * Run: node --test tests/unit/replay-class-voice-vm.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { handling } from "../../car-studio/handling.mjs";
import { field } from "../../car-studio/series.mjs";
import { drillGame } from "../helpers/drill-boot.mjs";

for (const id of ["F2", "F3", "GT", "F1"]) test(`${id}: paused frames pass the field's drives and the live gearbox mode`, async () => {
  const g = await drillGame({ carMeshes: false });
  try {
    const { G } = g, grids = [], noop = () => {};
    if (handling[id]) G.setupCam.raceModel = () => new Proxy({ drive: handling[id], series: { key: () => id, start(cars, player) {
      const grid = { get: field(cars, player, id, "mixed"), model: () => null, hud: noop, release: noop, lap: noop, finish: noop, report: noop };
      grids.push(grid); return grid;
    } } }, { get: (o, k) => (k in o ? o[k] : noop) });
    await g.race("monza", "day", "dry", { laps: 3 });
    const live = [], replay = [];
    let clock = 0;
    const frames = (n) => { for (let i = 0; i < n; i++) { clock += 1000 / 60; g.pumpFrame(clock); } };
    G.headlessMode = false; G.soundOn = true;
    const GA = g.sandbox.GameAudio;
    GA.setSkid = noop; GA.setEngine = (...a) => { live.push({ ...a[5] }); }; GA.feedReplayScrub = (...a) => { replay.push(a[8]); }; g.apex.jump(0.02, 40, 0); frames(5);
    G.cmd.pause(true, "test"); frames(3);
    const v = replay.at(-1);
    assert.ok(live.length && v, "both paths ran");
    assert.equal(v.drive(G.player) ?? null, handling[id] ?? null);
    assert.equal(v.drive(G.player) ?? null, live.at(-1).powertrain ?? null, "the live path's powertrain");
    assert.equal(v.manual(), live.at(-1).manual, "and its gearbox mode");
    const rivals = G.cars.filter((c) => c !== G.player), ids = new Set(rivals.map((c) => v.drive(c)?.id ?? "F1"));
    if (id === "F1") assert.deepEqual([...ids], ["F1"]);
    else { assert.ok(ids.size > 1, "a mixed field"); for (const c of rivals) assert.equal(v.drive(c), grids.at(-1).get(c)); }
  } finally { g.close(); }
});
