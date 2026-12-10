/* drill-stage-wear-vm.test.mjs — #10293: the pit duel's retry clears a failed round's reason (L5), and
   SimDrill.stageRealWear, the tyre drills' one copy of "real wear, never saved" (L4), guards a partial store. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import { bootDrill } from "../helpers/drill-boot.mjs";

const entry = JSON.parse(readFileSync(new URL("../data/drill-seeds.json", import.meta.url))).pitDuel
  .find((e) => e.id === "pit-duel");

test("pit duel: fail, retry, succeed leaves state().why null", async () => {
  const { G, g } = await bootDrill(entry.id, { game: { carMeshes: false }, headless: false,
    prep: ({ G }) => { G.raceTyreWear = "off"; } });
  try {
    const drill = vm.runInContext("UndercutDrill", g.ctx);
    const sim = vm.runInContext("SimDrill", g.ctx);
    sim.sync(true);
    await g.settleAsync(() => drill.state().phase !== "loading");
    assert.equal(drill.drain().phase, "decide");

    // The next round's staging throws once: the drill shows its failure card.
    const zoneOf = G.pits.zoneOf;
    G.pits.zoneOf = () => { G.pits.zoneOf = zoneOf; throw new Error("staged failure"); };
    assert.equal(g.apex.drillRetry().ok, true);
    const failed = drill.state();
    assert.deepEqual([failed.phase, failed.why], ["failed", "staged failure"]);

    assert.equal(g.apex.drillRetry().ok, true);
    const again = drill.drain();
    assert.equal(again.phase, "decide", "the retry reached the decision");
    assert.equal(again.why, null, "the earlier failure reason is cleared by the retry");
    assert.equal(g.apex.drillEnd().ok, true);
  } finally { g.close(); }
});

test("SimDrill.stageRealWear: live real wear, saved option untouched, undo restores", async () => {
  const { G, g } = await bootDrill(entry.id, { game: { carMeshes: false }, headless: false,
    prep: ({ G }) => { G.raceTyreWear = "off"; } });
  try {
    const sim = vm.runInContext("SimDrill", g.ctx);
    assert.equal(G.raceTyreWear, "real", "the drill staged real wear");
    assert.equal(G.store.get("tyreWear"), "off", "and did not save it");
    assert.equal(g.apex.drillEnd().ok, true);
    assert.equal(G.raceTyreWear, "off");

    // A host with a partial store (no rawDel/set) and one with none: the guards hold.
    const writes = [];
    let live = "off";
    const fake = { get raceTyreWear() { return live; }, set raceTyreWear(v) { live = v; writes.push(v); },
      store: { get: () => undefined } };
    const undo = sim.stageRealWear(fake);
    assert.equal(live, "real");
    undo();
    assert.deepEqual(writes, ["real", "off"]);
    const sets = [];
    const noDel = { raceTyreWear: "off", store: { get: () => undefined, set: (k, v) => sets.push([k, v]) } };
    sim.stageRealWear(noDel)();
    assert.deepEqual([noDel.raceTyreWear, sets], ["off", []], "nothing saved and no rawDel: nothing is written back");
    const bare = { raceTyreWear: "real" };
    sim.stageRealWear(bare)();
    assert.equal(bare.raceTyreWear, "real", "already real: nothing to stage or undo");
    const none = { raceTyreWear: "off" };
    const undoNone = sim.stageRealWear(none);
    assert.equal(none.raceTyreWear, "real");
    undoNone();
    assert.equal(none.raceTyreWear, "off");
  } finally { g.close(); }
});
