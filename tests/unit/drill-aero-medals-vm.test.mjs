/* drill-aero-medals-vm.test.mjs — LEARN's Monza Aero drill end to end in the real game VM (#7039, #6559 step 2).
 * The drill launches through DrillRegistry's host (tests/helpers/learn-drill-vm.mjs). A run is a set of 10 tows
 * (reps {n: 10, pick: "best"}); each rep scores metres closed. Reps one at a time pin the refs; the one set settles
 * on its best rep, persists the medal under apex26.learnMedals.v1 (it survives a store reload), and RETRY restarts it
 * at rep 1 (#13601 ruling 7844563241); end() reopens the lesson with the result. The medal tiers are pinned to the 20 VM runs in
 * tests/data/learn-drill-refs.json (regenerate: node tests/helpers/learn-drill-vm.mjs --write).
 *
 * Run: node --test tests/unit/drill-aero-medals-vm.test.mjs
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { aeroDrill, deriveAeroTiers, DUTIES, REFS } from "../helpers/learn-drill-vm.mjs";

const refs = JSON.parse(readFileSync(REFS, "utf8")).aero;
const plain = (v) => JSON.parse(JSON.stringify(v));   // VM-realm objects compare by value
let run;
/** The VM stub DOM makes a fresh element for any id, so find the card the page holds (focus is a stub no-op there;
 *  tests/unit/drill-registry.test.mjs pins focus on RETRY in mini-dom). */
const card = () => run.g.sandbox.document.body.children.find(c => c.id === "drill-card") || null;
const button = (id) => card()?.children.find(c => c.id === "drill-card-actions")?.children.find(b => b.id === id);
before(async () => { run = await aeroDrill(); });
after(() => run?.close());

test("learn-drill-refs.json: 20 runs, and the tiers follow from them by the documented rule", () => {
  assert.deepEqual(refs.runs.map(r => r.duty), DUTIES);
  assert.deepEqual(refs.tiers, deriveAeroTiers(refs.runs));
  assert.ok(refs.tiers.bronze < refs.tiers.silver && refs.tiers.silver < refs.tiers.gold);
});

test("the Aero drill's shipped medals are the VM-derived tiers", () => {
  assert.deepEqual({ ...vm.runInContext("DrillRegistry.get('aero').medals", run.g.ctx) }, refs.tiers);
});

test("a flat-out rep closes to the wake: the refs' metres, in the gold band; a rep saves nothing and shows no card", () => {
  const r = run.drive(1);
  assert.ok(r, "the slipstream rep finished");
  assert.equal(r.rep, 1);
  assert.equal(r.clean, true, r.reason);
  assert.ok(Math.abs(r.value - refs.runs[0].closed) < 0.05, `closed ${r.value} m, refs ${refs.runs[0].closed} m`);
  assert.ok(r.value >= refs.tiers.gold, `${r.value} m reaches gold (${refs.tiers.gold} m)`);
  assert.equal(r.medal, undefined, "a rep carries no medal: the set settles it");
  assert.equal(run.g.sandbox.localStorage.getItem("apex26.learnMedals.v1"), null, "nothing saved mid-set");
  assert.equal(card(), null, "no card mid-set");
});

test("RETRY restarts the set at rep 1; a lifted rep falls out of the wake", () => {
  assert.equal(run.host.state().rep.i, 2, "one rep banked");
  assert.equal(run.retry(), true);
  assert.deepEqual(plain(run.host.state().rep), { i: 1, n: 10, best: null }, "RETRY restarts the set at rep 1");
  const r = run.drive(0.5);
  assert.ok(r);
  assert.equal(r.rep, 1);
  assert.equal(r.clean, false);
  assert.ok(Math.abs(r.value - refs.runs[10].closed) < 0.05, `closed ${r.value} m, refs ${refs.runs[10].closed} m`);
  assert.equal(run.retry(), true);
});

test("a run is a set of 10 tows: it settles on the best rep, gold, saved under learnMedals.v1, the card up; the store survives a reload", () => {
  const duties = [0.5, 1, 0.5, 1, 0.5, 1, 0.5, 1, 0.5, 1];
  const r = run.drive(duties, { until: "set", maxS: 10 * 50 });
  assert.ok(r, "the set settled");
  assert.equal(r.reps, 10, "the set settles after 10 reps");
  assert.equal(r.clean, true, r.reason);
  assert.ok(Math.abs(r.value - refs.runs[0].closed) < 0.05, `best rep: the flat-out tow, ${r.value} m`);
  assert.equal(r.medal, "gold");
  assert.equal(r.attempt, 1, "the first settled run of this launch");
  const row = (label) => plain(r.metrics.find(m => m[0] === label));
  assert.deepEqual(row("Clean reps"), ["Clean reps", "5 of 10", ""], "the lifted tows drop out of the wake");
  const mean = (5 * refs.runs[0].closed + 5 * refs.runs[10].closed) / 10;
  assert.ok(Math.abs(+row("Rep average")[1] - mean) < 0.1, `Rep average ${row("Rep average")[1]} m vs ${mean.toFixed(2)} m`);
  const { localStorage } = run.g.sandbox;
  assert.deepEqual(JSON.parse(localStorage.getItem("apex26.learnMedals.v1"))["aero|classic"], { best: +r.value.toFixed(2), medal: "gold", n: 1 });
  run.G.store._cache.clear();   // the next read goes to localStorage
  assert.equal(run.G.store.get("learnMedals.v1", null)["aero|classic"].medal, "gold");
  assert.equal(run.G.store.get("circuitMastery", null)?.entries?.some(e => /learn|aero/.test(e.key)) ?? false, false);
  assert.ok(card(), "the card is in the page");
  assert.ok(button("drill-card-retry") && button("drill-card-back"));
  assert.equal(vm.runInContext("SaveSchemaRegistry.resolve('apex26.learnMedals.v1')?.owner", run.g.ctx), "js/learn-drills/drill-card.js");
});

test("BACK TO LESSON quits; end() restores the session and reopens learn/aero/ with the last result", () => {
  button("drill-card-back").click();
  assert.equal(card(), null, "the card leaves with BACK");
  assert.equal(run.G.state, "menu");
  assert.equal(run.host.end("quit"), true, "game.js's quitToMenu ends its drill");
  assert.equal(run.reopened.length, 1);
  const { lesson, payload } = run.reopened[0];
  assert.equal(lesson, "aero");
  assert.equal(payload.id, "aero");
  assert.equal(payload.result.medal, "gold", "the last settled run: the set");
  assert.equal(payload.result.unit, "m");
  assert.equal(run.host.active(), null);
});
