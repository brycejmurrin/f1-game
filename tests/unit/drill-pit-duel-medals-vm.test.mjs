/* drill-pit-duel-medals-vm.test.mjs — every call the LEARN pit duel offers, played in the real game VM (#14721).
 * In each scenario the best offered call must earn gold and at least one worse call must earn less: a medal no call can
 * win teaches nothing. A real stop must win it, so the winning margin is over a rival that has made its own stop too.
 *
 * Run: node --test tests/unit/drill-pit-duel-medals-vm.test.mjs */
import assert from "node:assert/strict";
import { test } from "node:test";
import { pitDuel } from "../helpers/undercut-drill-vm.mjs";

for (const id of ["pit-duel", "pit-duel-high", "pit-duel-low"]) test(`${id}: the best offered call wins gold, a worse one does not`, async () => {
  const d = await pitDuel(id);
  try {
    const calls = d.sweep(), table = JSON.stringify(calls);
    assert.deepEqual([...new Set(calls.filter((c) => c.pick === "box").map((c) => c.lap))], [5, 6, 7], "BOX is offered on every lap of the window");
    // Each round is scored two laps after its own stop, so margins compare within a round, not between rounds: the best
    // offered call is the lap the first card's round ranks best.
    const bestLap = calls[0].stops[calls[0].best], top = calls.find((c) => c.pick === "box" && c.lap === bestLap);
    assert.equal(top?.medal, 3, "the best offered call earns gold: " + table);
    assert.ok(top.margins.chosen > 0 && top.stops.chosen != null && top.rivalStops.chosen != null, "gold is a pass with both stops made: " + table);
    assert.ok(calls.some((c) => c.medal < 3), "a worse call earns less: " + table);
    // Laps 4 and 8 are run and shown, but were never calls: the card has to say so.
    if (id === "pit-duel") for (const [picks, lap] of [[["box"], 4], [["stay", "stay", "box"], 8]]) {
      d.card();
      for (const p of picks) d.drill.choose(p);
      d.drill.drain();
      assert.ok(d.sim.shown().includes("Lap " + lap + " (not one of your calls): "), "the card marks the lap " + lap + " run: " + d.sim.shown());
    }
    // The medal is measured only against stops the card offers: laps 5 to 7, never a run that has not stopped.
    for (const c of calls) assert.ok(c.stops[c.best] >= 5 && c.stops[c.best] <= 7, "the best call is one on offer: " + table);
  } finally { d.close(); }
});
