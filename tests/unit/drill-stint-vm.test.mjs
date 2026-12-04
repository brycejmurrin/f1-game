/* drill-stint-vm.test.mjs — LEARN's STINT: TWO CURVES drill (js/learn-drills/stint.js, #6559 step 16, design #6554 §3)
 * on the real game in the Node VM, through game.js's own host (tests/helpers/stint-drill-vm.mjs).
 *
 * Pins (the #6559 step 16 row):
 *   - the FUEL-ONLY branch (DrillFork.freeze {wear}) gets faster lap on lap and the WEAR-ONLY branch
 *     (DrillFork.freeze {fuel}) slower, on every compound;
 *   - additivity: the two single-curve slopes add up to the REAL branch's slope within ADD_TOL;
 *   - every round's right call matches tests/data/learn-drill-refs.json "stint", so the rounds still teach after a retune;
 *   - medals through learnMedals.v1: three right calls is gold under "stint|classic";
 *   - no freeze outlives its branch (DrillFork's restore thaws every car), and end() restores the player's settings.
 * The unfrozen model's byte-identity is tyre-model.test.mjs §3c (thaw is exact) plus physics-characterization in CI.
 *
 * Run: node --test tests/unit/drill-stint-vm.test.mjs   (~45 s, one boot)
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { stintDrill, REFS } from "../helpers/stint-drill-vm.mjs";

const refs = JSON.parse(readFileSync(REFS, "utf8")).stint;
const ADD_TOL = 0.08;   // s/lap: measured |real − (wear + fuel)| ≤ 0.045 on all three compounds (2026-12-04)
let d = null, res = null;
before(async () => { d = await stintDrill(); });
after(() => { if (d) d.close(); });

const anyFrozen = () => d.G.cars.some((c) => vm.runInContext("TyreModel", d.g.ctx).frozen(c));

test("a 10-lap drill race with your car on the AI, the player's car parked, wear real", () => {
  const { G } = d;
  assert.equal(G.lapsTarget, 10, "setup.laps reaches the drill race");
  assert.equal(G.cars.length, 2);
  assert.equal(G.frozen, true, "the live race is held while the drill decides");
  assert.equal(d.V.state().phase, "decide");
  assert.equal(/FASTER[^]*SLOWER/.test(d.S.shown() || ""), true, "the decision card is up with FASTER and SLOWER");
  assert.notEqual(d.before.tyreWear, "real", "the saved wear starts off real, or a stage() write would be invisible");
  assert.equal(G.raceTyreWear, "real");
  assert.equal(G.store.get("tyreWear", null), d.before.tyreWear, "stage() does not save tyre wear");
});

test("three rounds: fuel-only faster lap on lap, wear-only slower, the two add up, gold saved", () => {
  res = d.play(refs.rounds.map((x) => x.best || "slower"));
  assert.ok(res, "the host shows a result");
  assert.equal(res.rounds.length, 3);
  res.rounds.forEach((x, k) => {
    const why = x.id + " " + JSON.stringify({ real: x.real, wear: x.wear, fuel: x.fuel });
    assert.equal(x.id, refs.rounds[k].id);
    assert.ok(x.fuel < 0, "the fuel-only branch gets faster lap on lap: " + why);
    assert.ok(x.wear > 0, "the wear-only branch gets slower lap on lap: " + why);
    const f = x.laps.fuel, w = x.laps.wear;
    assert.ok(f[f.length - 1] < f[1], "fuel only: the last lap beats lap 2: " + f.join(" "));
    assert.ok(w[w.length - 1] > w[1], "wear only: the last lap is slower than lap 2: " + w.join(" "));
    assert.ok(Math.abs(x.real - (x.wear + x.fuel)) <= ADD_TOL, "additivity: real ≈ wear + fuel: " + why);
    assert.equal(x.best, refs.rounds[k].best, "round " + (k + 1) + " right call moved: " + why);
    assert.equal(x.right, true);
  });
  assert.ok(res.rounds[0].wear > res.rounds[2].wear, "the soft's wear slope is steeper than the hard's");
  assert.equal(res.value, 3);
  assert.equal(res.medal, "gold");
  const saved = d.G.store.get("learnMedals.v1", {})["stint|classic"];
  assert.ok(saved && saved.medal === "gold" && saved.best === 3, "learnMedals.v1 row: " + JSON.stringify(saved));
  assert.equal(anyFrozen(), false, "no freeze outlives its branch");
});

test("slope, roundOf and score are pure; a flat net is a tie either call wins", () => {
  const V = d.V;
  assert.equal(V.slope([1, 2, 3, 4]), 1);
  assert.equal(V.slope([5]), 0);
  assert.ok(Math.abs(V.slope([3, 2.5, 2, 1.5]) + 0.5) < 1e-12);
  const laps = (a) => ({ real: a, wear: a, fuel: a });
  const up = V.roundOf("x", "faster", laps([90, 90, 90.5, 91, 91.5]));
  assert.equal(up.best, "slower");
  assert.equal(up.right, false);
  const flat = V.roundOf("x", "faster", laps([90, 90, 90.01, 90, 90.01]));
  assert.equal(flat.tie, true);
  assert.equal(flat.right, true);
  const s = V.score([up, flat]);
  assert.equal(s.value, 1);
  assert.equal(s.better, "high");
  assert.ok(s.metrics.length <= 6);
  assert.deepEqual({ ...V.MEDALS }, { bronze: 1, silver: 2, gold: 3, goldClean: false });
  assert.deepEqual(refs.tiers, { bronze: 1, silver: 2, gold: 3 });
});

test("end(): no freeze, no hold, no card; the player's tyre wear is restored", () => {
  const { G, g } = d;
  assert.ok(d.retry(), "RETRY");
  assert.equal(d.V.state().phase, "decide");
  const end = g.apex.drillEnd();
  assert.equal(end.ok, true, JSON.stringify(end));
  assert.equal(G.frozen, false);
  assert.equal(G.headlessMode, false);
  assert.equal(d.V.state(), null);
  assert.equal(d.S.shown(), null, "the decision card is gone");
  assert.equal(anyFrozen(), false);
  assert.equal(G.raceTyreWear, d.before.tyreWear, "stage()'s tyre wear is undone");
  assert.equal(G.store.get("tyreWear", null), d.before.tyreWear);
});
