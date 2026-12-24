/* drill-aero-gap-vm.test.mjs — gold on the tow alone in every class (#14639): the Aero drill's rival drives the picked
 * class, so a flat-out player closes to gold inside the first 4 s, long before either car brakes for Turn 1. With an
 * F1 rival the F3 and GT gap bottomed out at 14.3 m and 15.8 m and then grew. The stored RACE FIELD choice (F1 RIVALS,
 * MULTICLASS) does not reach the drill, and every other drill builds no class field, as before.
 *
 * Run: node --test tests/unit/drill-aero-gap-vm.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";

import { handling } from "../../car-studio/handling.mjs";
import { createSeries } from "../../car-studio/series.mjs";
import { drillGame } from "../helpers/drill-boot.mjs";

const TOW_S = 4;   // Turn 1 braking starts ~7 s in: a gap closed later is the rival braking, not the tow

/** Boot with class `id` picked and RACE FIELD set to `choice`, on the garage's own series (car-studio/series.mjs).
 *  Its settings row and car models need a page, so those are inert. grids: one entry per class field game.js built. */
async function boot(id, choice) {
  const g = await drillGame({ carMeshes: false }), G = g.G, grids = [];
  let row = null, model = null;
  if (handling[id]) {
    const keep = { SettingRow: globalThis.SettingRow, document: globalThis.document };
    globalThis.SettingRow = { build: () => ({ row: { append() {} } }), wire: (_, c) => { row = c; }, paint() {} };
    globalThis.document = { createElement: () => ({}), querySelector: () => null };
    try {
      const series = createSeries({ after() {} }, { game: {}, fixed: () => false });
      model = { id, drive: handling[id] };
      series.fit(model, {});
      row.write(choice);
      model.series = { ...series, start(...args) {
        const grid = { ...series.start(...args), model: () => null };
        grids.push(grid);
        return grid;
      } };
    } finally { Object.assign(globalThis, keep); }
  }
  G.setupCam.raceModel = () => model;
  return { g, G, grids, choice: () => row?.read() };
}

async function launch(g, drill) {
  const launched = await g.apex.drillLaunch(drill);
  assert.equal(launched.ok, true, drill + " " + JSON.stringify(launched));
  const up = await g.stepUntil(() => g.G.state === "race" && g.apex.drillState().staging === false, { maxSteps: 900 });
  assert.ok(up.ok, drill + ": the drill race never started");
}

const RUNS = [["F1", "same"], ...["F2", "F3", "GT"].flatMap((id) => ["same", "open", "mixed"].map((c) => [id, c]))];
for (const [id, choice] of RUNS) {
  test(`${id}, race field "${choice}": a flat-out car holding the tow closes far enough for gold`, async () => {
    const run = await boot(id, choice), { g, G, grids } = run;
    try {
      await launch(g, "aero");
      const player = G.player, rival = G.cars.find((c) => c !== player);
      const gold = vm.runInContext("DrillRegistry.get('aero').medals.gold", g.ctx);
      const start = rival.prog - player.prog;
      let nearest = start;
      for (let i = 0; i < 60 * TOW_S; i++) {
        g.apex.act({ throttle: true, brake: false, steer: 0 }, 1 / 60, 1);
        nearest = Math.min(nearest, rival.prog - player.prog);
      }
      assert.ok(start - nearest >= gold, `closed ${(start - nearest).toFixed(2)} m, gold ${gold} m`);
      assert.deepEqual(grids.map((grid) => grid.get(rival)), handling[id] ? [handling[id]] : [], "the rival's class");
      g.apex.drillEnd();
      if (handling[id]) assert.equal(run.choice(), choice, "the stored choice is the player's own again");
    } finally { g.close(); }
  });
}

test("every other drill builds no class field in a GT car: its rivals stay F1 cars", async () => {
  const { g, G, grids } = await boot("GT", "same");
  try {
    await launch(g, "aero");
    g.apex.drillEnd();
    assert.equal(grids.length, 1, "the Aero drill builds one");
    const ids = [...vm.runInContext("DrillRegistry.ids().filter(id => id !== 'aero' && DrillRegistry.get(id).setup?.session === 'race')", g.ctx)];
    assert.ok(ids.includes("wake") && ids.length >= 4, ids.join());
    for (const id of ids) {
      await g.settle(() => G.state === "menu", 600);
      await launch(g, id);
      assert.ok(G.cars.length > 1, id + " has a rival");
      assert.equal(grids.length, 1, id + " built a class field");
      g.apex.drillEnd();
    }
  } finally { g.close(); }
});
