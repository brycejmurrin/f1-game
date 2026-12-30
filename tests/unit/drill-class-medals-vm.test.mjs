/* drill-class-medals-vm.test.mjs — every medal of the Wake, Charge and Tyre heat drills can be won in an F2, F3 or GT
 * car (#14699). Before: a flat-out F3 or GT car fell over the 30 m leash behind an F1 rival (no Wake medal), and
 * Charge and Tyre heat held those cars to F1's lap speed and tyre heat. Now the Wake rival drives the picked class, and
 * the other two have cutoffs per class from tests/data/learn-drill-refs.json "classes" (tests/helpers/drill-class-vm.mjs).
 *
 * Run: node --test tests/unit/drill-class-medals-vm.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

import { REFS } from "../helpers/drill-boot.mjs";
import { wakeDrill } from "../helpers/wake-drill-vm.mjs";
import { chargeDrill } from "../helpers/charge-drill-vm.mjs";
import { thermalDrill } from "../helpers/tyre-heat-drill-vm.mjs";
import { CLASSES, CHARGE_PUSH, chargeClassTiers, classDriver, heatClassTiers } from "../helpers/drill-class-vm.mjs";

const refs = JSON.parse(readFileSync(REFS, "utf8")), { classes } = refs;
const best = (runs) => runs.filter((r) => r.clean).reduce((a, r) => (r.value > a.value ? r : a));

test("the class cutoffs follow from the recorded runs by the documented rule", () => {
  for (const cls of CLASSES) {
    const c = classes.charge[cls], h = classes["tyre-heat"][cls];
    assert.ok(c.run.clean && classes.charge.F1.run.clean, cls + ": the charge laps are clean");
    assert.deepEqual(c.tiers, chargeClassTiers(refs.charge.tiers, classes.charge.F1.run.value, c.run.value), cls);
    assert.deepEqual(h.tiers, heatClassTiers(refs["tyre-heat"].tiers, h.runs), cls);
    for (const t of [c.tiers, h.tiers]) assert.ok(0 < t.bronze && t.bronze < t.silver && t.silver < t.gold, cls + " " + JSON.stringify(t));
  }
});

const ENERGY = /\b(MJ|store|energy|DEPLOY|SAVE|MANUAL|BOOST|net|charge|harvest)\b/i;
/** #15477: F2, F3 and GT cannot deploy. Every energy line of Charge's briefing is marked F1's, and the live card and the
 *  result set a fast, clean lap. */
function noEnergyTask({ g, host }, brief, r, gold) {
  host.guide().draw();
  const el = (id) => g.ctx.document.getElementById(id), lines = [brief.goal, ...brief.steps, brief.scoring];
  const said = lines.flatMap((l) => (l.startsWith("F1 only:") ? [l] : l.split(/(?<=\.) /)));
  assert.deepEqual(said.filter((s) => ENERGY.test(s) && !/^(F1 only:|In F1\b|F2, F3 and GT: no )/.test(s)), [], "energy lines not marked F1's");
  assert.equal(brief.goal.split(". ")[0], "Drive a fast, clean lap");
  assert.ok(brief.steps.some((s) => /^F2, F3 and GT: .*clean/.test(s)), "the other classes are told what to do");
  const guide = el("learn-charge-guide"), [scope, copy] = guide.children, [task, readout] = copy.children;
  assert.equal(scope.hidden, true, "no store chart");
  assert.equal(task.textContent, "Drive a fast, clean lap to the gate.");
  const [live, goldText] = readout.textContent.split(" · "), mean = parseFloat(live.replace("Mean ", ""));
  assert.ok(Math.abs(mean - r.value) < 1, `live mean ${readout.textContent} vs the score ${r.value}`);
  assert.equal(goldText, `gold ${gold} km/h`);
  for (const n of [1, 2, 3]) {
    assert.equal(el("learn-charge-s" + n).disabled, true);
    assert.equal(el("learn-charge-s" + n).textContent, `S${n} F1 ONLY`);
  }
  assert.ok(!el("learn-charge-retry").disabled, "RETRY stays");
  assert.ok(r.ledger.every((s) => s.deploy === 0), "nothing deployed");
  assert.deepEqual([...r.metrics].map(([label]) => label), ["Lap to the gate"]);
  assert.equal(r.verdict, "Clean lap. Your mean speed sets the medal. Energy planning needs an F1 car.");
}

for (const cls of CLASSES) {
  test(`${cls}: the Wake rival drives the class, and a follow that lifts at 8 m wins gold`, async () => {
    const run = await wakeDrill({ cls });
    try {
      const r = run.drive(2.5, 40, 8);
      assert.deepEqual([r?.clean, r?.medal], [true, "gold"], `${r?.value} % ${r?.reason}`);
    } finally { run.close(); }
  });

  for (const [id, boot, runOf] of [
    ["charge", chargeDrill, () => ["line", CHARGE_PUSH]],
    ["tyre-heat", thermalDrill, () => { const b = best(classes["tyre-heat"][cls].runs); return [b.driver, b.at]; }],
  ]) test(`${cls}: the reference driver wins gold in ${id}, on the class's own cutoffs and saved best`, async () => {
    const run = await boot({ cls });
    try {
      const { G, g } = run, reg = vm.runInContext("DrillRegistry", g.ctx), Card = vm.runInContext("DrillCard", g.ctx);
      const d = reg.forCar(G, reg.get(id));
      const { bronze, silver, gold } = d.medals;
      assert.deepEqual({ bronze, silver, gold }, classes[id][cls].tiers, "the shipped cutoffs are the recorded ones");
      assert.equal(d.medals.allClean && d.medals.goldClean, true, "every medal needs a clean run, as in F1");
      for (const m of ["bronze", "silver", "gold"]) assert.ok(d.brief.tiers[m].startsWith(d.medals[m] + " "), d.brief.tiers[m]);
      G.store.set("learnMedals.v1", { [id + "|classic"]: { best: 999, medal: "bronze", n: 1 } });
      if (id === "charge") run.host.guide().draw();   // the VM renders nothing: the live card starts its lap here
      const r = classDriver(run)(...runOf());
      if (id === "charge") noEnergyTask(run, d.brief, r, classes[id][cls].tiers.gold);
      assert.deepEqual([r?.clean, r?.medal], [true, "gold"], `${r?.value} ${r?.reason}`);
      const rows = G.store.get("learnMedals.v1", null);
      assert.deepEqual([rows[id + "|classic"].best, rows[id + "|classic"].n], [999, 1], "F1's saved best is not touched");
      assert.deepEqual([rows[`${id}|classic@${cls}`].medal, r.best], ["gold", rows[`${id}|classic@${cls}`].best]);
      assert.equal(Card.bestMedal(G.store, [id]), "gold", "the LEARN index counts the class's medal");
    } finally { run.close(); }
  });
}

test("an F1 car keeps every drill's own cutoffs", async () => {
  const run = await chargeDrill();
  try {
    const reg = vm.runInContext("DrillRegistry", run.g.ctx);
    for (const id of reg.ids()) assert.equal(reg.forCar(run.G, reg.get(id)), reg.get(id), id);
  } finally { run.close(); }
});
