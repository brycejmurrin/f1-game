/* #6559 step 18: run the seeded human lesson entries through the real host,
   the AI pit wall and DrillFork. No invented gaps or canned branch results. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import { bootDrill } from "../helpers/drill-boot.mjs";

const seeds = JSON.parse(readFileSync(new URL("../data/drill-seeds.json", import.meta.url))).pitDuel;
const names = ["earlier", "chosen", "later", "after"];

async function boot(entry) {
  const { G, g } = await bootDrill(entry.id, { game: { carMeshes: false }, headless: false,
    prep: ({ G }) => { G.raceTyreWear = "off"; } });
  const drill = vm.runInContext("UndercutDrill", g.ctx);
  const sim = vm.runInContext("SimDrill", g.ctx);
  sim.sync(true);
  await g.settleAsync(() => drill.state().phase !== "loading");
  return { G, g, drill, sim };
}

function resultOf(drill, pick, label) {
  assert.equal(drill.choose(pick), true, label + ": the call is available");
  const state = drill.drain();
  assert.equal(state.phase, "result", label + ": " + (state.why || ""));
  return state.result;
}

for (const entry of seeds) test("pit duel " + entry.track + " seed " + entry.seed, async () => {
  const { G, g, drill, sim } = await boot(entry);
  try {
    const label = entry.track + " seed " + entry.seed;
    const scenario = drill.SCENARIOS.find((s) => s.id === entry.id);
    assert.equal(scenario.seed, entry.seed, label);
    assert.equal(G.track.def.id, entry.track, label);
    assert.equal(G.tyres.severity(), entry.severity, label);
    assert.equal(G.cars.length, 4, label + ": the drill opted into two rival candidates");
    assert.equal(G.raceTyreWear, "real");
    assert.equal(G.store.get("tyreWear"), "off", "stage does not save tyre wear");
    const decision = drill.drain();
    assert.equal(decision.phase, "decide", label + ": " + (decision.why || ""));
    assert.equal(G.frozen, true, "the live race is frozen while the card waits");
    assert.ok(sim.shown()?.includes("Pit loss"), "the decision card uses the production pit loss");

    const measured = decision.samples.map((laps, i) => ({ i, avg: laps?.length >= 3 ? (laps.at(-2) + laps.at(-1)) / 2 : NaN }));
    const target = measured[decision.me].avg;
    const closest = measured.filter((x) => x.i !== decision.me && Number.isFinite(x.avg))
      .sort((a, b) => Math.abs(a.avg - target) - Math.abs(b.avg - target))[0];
    assert.equal(decision.rival, closest.i, label + ": rival closest to your two measured lap times");
    assert.equal(G.cars[decision.me].tyre.id, scenario.yours, label + ": the staged set stays on until you call the stop");

    const copy = entry.id === "pit-duel-high";
    const result = resultOf(drill, copy ? "copy" : "box", label);
    if (copy) assert.equal(result.lap, decision.copyLap, label + ": COPY used the lap following the rival's stop");
    assert.deepEqual(Object.keys(result.outcomes), names);
    const margins = names.map((n) => result.outcomes[n].margin);
    for (const n of names) {
      const row = result.outcomes[n];
      assert.ok(row.trace.length >= 4 && row.trace.every(Number.isFinite), label + ": complete split trace for " + n);
      assert.equal(row.trace.at(-1), row.margin, label);
    }
    assert.ok(Math.max(...margins) - Math.min(...margins) > 1 / 60, label + ": all four seeded outcomes tied");
    assert.equal(result.outcomes[result.best].margin, Math.max(...margins), label + ": fastest margin wins");
    assert.ok(result.outcomes.chosen.stop != null && result.outcomes.chosen.outLap > 0, label + ": the chosen branch completed its stop and out-lap");
    assert.ok(result.outcomes.chosen.rivalStop != null, label + ": the rival made a live pit call");
    if (entry.best) assert.equal(result.best, entry.best, label + ": the scenario changed its lesson");
    if (entry.overcut) {
      const overcut = result.outcomes[result.best];
      assert.ok(overcut.stop > overcut.rivalStop, label + ": the winning call is still an overcut");
      assert.ok(overcut.margin - result.outcomes.earlier.margin > 1 / 60, label + ": staying out no longer beats stopping earlier");
    }

    if (entry.id === "pit-duel") {
      assert.equal(drill.rivalOf(0, [[4, 86, 88], [2, 87], [1, 84, 85], [6, 88, 87], null]), 3,
        "pace selection ignores candidates without two complete laps");
      assert.equal(drill.rivalOf(0, [[4, 86], [2, 85, 86]]), -1, "the coached car needs two complete laps too");
      assert.deepEqual([drill.medal(0.5, 0.5), drill.medal(0.5, 0.9), drill.medal(-0.4, 0.5), drill.medal(-0.6, 0.5)],
        [3, 2, 1, 0], "medals reward position and time lost to the best branch");
      assert.equal(g.apex.drillRetry().ok, true);
      const again = drill.drain();
      assert.equal(again.phase, "decide", label + ": retry reopened the same decision");
      const replay = resultOf(drill, "box", label + " replay");
      assert.equal(JSON.stringify(replay), JSON.stringify(result), "the same seeded branches replay byte-for-byte");
    }
    assert.equal(drill.next(), true, "the host received the scored result");
    assert.equal(G.drills().lastResult().value, result.medal);
    assert.equal(g.apex.drillEnd().ok, true);
    assert.equal(G.frozen, false, "leaving releases the hold");
    assert.equal(G.raceTyreWear, "off", "leaving restores tyre wear");
  } finally { g.close(); }
});
