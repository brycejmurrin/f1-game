/* pit-replan-in-stop-vm.test.mjs — #8345 F3: a lap change during the player's
 * stop must not re-cut the plan that stop is serving (Node VM, Bahrain).
 *
 * The bug: pit-lane update() re-cut every plan once per lap; replan() bails for
 * an AI while pitState is not "none" but not for the player, so a line crossed
 * in the box re-cut the player's plan mid-stop (measured here: lapsAt [4] ->
 * [7], next set hard -> medium, while the hard was being fitted). The re-cut
 * now waits for the stop to end, then runs once.
 *
 * Run: node --test tests/unit/pit-replan-in-stop-vm.test.mjs
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");

let g = null;
before(async () => {
  g = await createGame({ track: "bahrain", storage: { tyreWear: "real" }, onSandbox({ document: d }) {
    // The VM supplies empty shell nodes. Give SettingRow its controls before the coach wires them.
    const row = d.getElementById("pm-pit-choice");
    for (const step of [-1, 0, 1]) {
      const el = d.createElement(step ? "button" : "select");
      el.id = "pm-pit-choice-" + (step < 0 ? "prev" : step ? "next" : "sel");
      if (step) el.setAttribute("data-step", step);
      row.appendChild(el);
    }
  } });
});
after(() => { if (g) g.close(); });

test("NEXT TYRES keeps the driver's preference but previews the set fitted on a dry track", async () => {
  await g.race("bahrain", "day", "dry", { laps: 8 });
  const { G, apex: a } = g, p = G.player;
  a.tyres({ level: "real" }); a.go(); a.rivals([]);
  G.coach.paint();
  const next = G.$("pm-pit-choice-next"), sel = G.$("pm-pit-choice-sel");
  assert.equal(next.disabled, false);
  for (let i = 0; i < sel.children.length && sel.value !== "intermediate"; i++) next.onclick();
  assert.equal(sel.value, "intermediate");
  assert.equal(p.pitNext.id, "intermediate");
  assert.equal(p.pitArmed, false);
  const help = G.$("pm-pit-help").textContent;
  // Park at the box and let the normal stop tick fit the tyres.
  const f = ((G.pits.zoneOf().sIn + G.pits.boxThroughFor(p)) % G.track.total) / G.track.total;
  a.jump(f, 0, 0); a.jump(f, 0, a.pit().laneX); a.pit({ arm: true });
  g.step(120);
  assert.equal(p.pitStops, 1);
  assert.equal(p.pitFitted, true);
  assert.equal("SMH".includes(p.tyre.code), true);
  assert.equal(help.split("(" + p.tyre.code + ")").length > 1, true, help + " vs fitted " + p.tyre.id);
  assert.equal(help.split("current conditions").length > 1, true);
  assert.equal(sel.value, "intermediate", "the selector keeps Intermediate");
});

test("the player's plan is not re-cut while it is in the box, and is re-cut once the stop is over", async () => {
  await g.race("bahrain", "day", "dry", { laps: 12 });
  const a = g.apex; a.tyres({ level: "real" }); a.go(); a.rivals([]);
  const G = g.G, p = G.player, pits = G.pits;
  assert.ok(p.pitPlan && p.pitPlan.lapsAt.length > 0, "a planned stop to serve");
  p.lap = 3; p._planLap = 3;
  // Worn harder than planned: a re-cut now WOULD move the stop and change the set.
  p.tyreWearF = p.tyreWearR = 0.8;
  const plan = JSON.stringify(p.pitPlan);
  p.pitState = "box"; p.pitT = 2; p.pitArmed = false; p.lap = 4;   // the line crossed mid-stop
  pits.update(p, 1 / 60);
  assert.equal(JSON.stringify(p.pitPlan), plan, "the plan the stop is serving is unchanged");
  assert.equal(p._planLap, 3, "the lap's re-cut is deferred, not spent");
  // The stop over and the car back on the road: the deferred re-cut runs.
  p.pitState = "none"; p.pitT = 0;
  pits.update(p, 1 / 60);
  assert.equal(p._planLap, 4, "re-cut once the stop is over");
});
