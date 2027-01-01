/* drill-charge-vm.test.mjs — LEARN's Monza Charge-Sustaining Lap (js/learn-drills/charge.js, #6559 step 13, #6550 D2)
 * end to end in the real game VM, launched through __apex.drillLaunch (tests/helpers/charge-drill-vm.mjs). The drill
 * runs solo on one seed: two RETRY laps on the same plan score the same mean speed, lap and medal; a plan that borrows
 * earns no medal; the display-only ledger adds up to the measured change in the store; end() restores the player's
 * own plan. The tiers are pinned to the 27-plan VM rollout in tests/data/learn-drill-refs.json "charge" (regenerate:
 * node tests/helpers/charge-drill-vm.mjs --write).
 *
 * Run: node --test tests/unit/drill-charge-vm.test.mjs
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { chargeDrill, deriveChargeTiers, PACE_K, PLANS, REFS } from "../helpers/charge-drill-vm.mjs";
import { createPursuitInput } from "../helpers/drill-pursuit.mjs";

const refs = JSON.parse(readFileSync(REFS, "utf8")).charge;
const at = (plan) => refs.runs.find(r => r.plan === plan.join("/"));
const PLAYER_PLAN = ["save", "deploy", "manual"];
let run;
before(async () => { run = await chargeDrill({ planBefore: PLAYER_PLAN }); });
after(() => run?.close());

/** Drive the test driver until `stop()` is true or maxS passes; whether it stopped. */
function driveUntil(r, stop, maxS) {
  const input = createPursuitInput(r.G, vm.runInContext("Tracks", r.g.ctx));
  for (let i = 0; i < 60 * maxS; i++) {
    if (stop()) return true;
    r.g.apex.act(input(PACE_K), 1 / 60, 1);
  }
  return stop();
}
const savedRow = (r) => JSON.parse(r.g.sandbox.localStorage.getItem("apex26.learnMedals.v1") || "{}")["charge|classic"];
/** Drive most of a lap, REWIND ~10 s, then finish what is left of it. */
function rewoundLap(r) {
  const p = r.G.player, L = r.G.track.total, attempt = r.host.state().attempt, saved = savedRow(r);
  r.EnergyPlan.setPlan(["manual", "deploy", "manual"]);
  assert.ok(driveUntil(r, () => p.prog > L * 0.95, 200), "most of the lap");
  const from = p.prog;
  assert.equal(r.G.coach.rewind(), true, "REWIND");
  assert.ok(p.prog < from - 100, "the car went back");
  assert.ok(driveUntil(r, () => p.prog > L - 25, 60), "past the drill's gate");
  assert.equal(r.host.state().attempt, attempt, "no result");
  assert.deepEqual([r.host.state().result, r.host.state().voided], [null, true], "voided, no medal");
  assert.equal(r.g.sandbox.document.getElementById("drill-card-medal").textContent, "NOT SCORED", "the card says so (#14513)");
  assert.deepEqual(savedRow(r), saved, "nothing is saved");
}

test("learn-drill-refs.json: all 27 plans, and the tiers follow from them by the documented rule", () => {
  assert.deepEqual(refs.runs.map(r => r.plan), PLANS.map(p => p.join("/")));
  const derived = deriveChargeTiers(refs.runs);
  const tierFields = (t) => ({ bronze: t.bronze, silver: t.silver, gold: t.gold, goldClean: t.goldClean });
  assert.deepEqual(tierFields(refs.tiers), tierFields(derived));
  assert.ok(refs.tiers.bronze < refs.tiers.silver && refs.tiers.silver < refs.tiers.gold);
  assert.deepEqual(tierFields(vm.runInContext("ChargeDrill.MEDALS", run.g.ctx)), tierFields(refs.tiers), "the shipped medal tiers match the VM pins");
});

test("the lesson the stopwatch settles: spending the surplus is quicker, borrowing is quicker still and earns nothing", () => {
  const manual = at(["manual", "manual", "manual"]), all = at(["deploy", "deploy", "deploy"]);
  const best = refs.runs.filter(r => r.clean).reduce((a, r) => (r.kmh > a.kmh ? r : a));
  assert.ok(manual.clean && manual.netMJ > 0, "no BOOST at all sustains the store with surplus");
  assert.ok(best.lapS < manual.lapS, `best sustaining ${best.lapS} s vs all-MANUAL ${manual.lapS} s`);
  assert.ok(!all.clean && all.netMJ < 0 && all.lapS <= best.lapS, "DEPLOY everywhere borrows from the next lap");
  assert.ok(refs.runs.some(r => !r.clean) && refs.runs.some(r => r.clean));
});

test("the same plan scores the same: two RETRY laps on one boot, gold, saved under learnMedals.v1", () => {
  assert.deepEqual([...run.EnergyPlan.plan()], ["manual", "manual", "manual"], "stage() starts the drill on a neutral plan");
  const plan = ["manual", "deploy", "manual"];
  const warm = run.drive(plan);   // the boot's first lap can end a frame later (the #6559 B1 reset-leak class): not pinned
  assert.ok(warm, "the lap finished");
  assert.ok(run.retry(), "RETRY");
  const a = run.drive(plan);
  assert.ok(run.retry(), "RETRY");
  const b = run.drive(plan);
  assert.equal(a.clean, true, a.reason);
  assert.deepEqual([a.value, a.lapS, a.netMJ], [at(plan).kmh, at(plan).lapS, at(plan).netMJ]);
  assert.deepEqual([b.value, b.lapS, b.netMJ, b.medal, b.clean], [a.value, a.lapS, a.netMJ, a.medal, a.clean]);
  assert.deepEqual(b.metrics, a.metrics);
  assert.deepEqual(b.ledger, a.ledger);
  assert.equal(a.medal, "gold");
  assert.equal(b.attempt, 3);
  const row = JSON.parse(run.g.sandbox.localStorage.getItem("apex26.learnMedals.v1"))["charge|classic"];
  assert.equal(row.medal, "gold");
  assert.equal(row.n, 3);
});

test("the ledger adds up: deploy + brake + coast + part per sector sum to the measured change in the store", () => {
  assert.ok(run.retry());
  const saved = () => JSON.parse(run.g.sandbox.localStorage.getItem("apex26.learnMedals.v1"))["charge|classic"];
  const before = saved();
  const r = run.drive(["deploy", "deploy", "deploy"]);
  const ES = vm.runInContext("PhysicsConsts.ES_MJ", run.g.ctx);
  const sum = r.ledger.reduce((a, row) => a + row.deploy + row.brake + row.coast + row.part, 0);
  assert.ok(Math.abs(sum * ES - r.netMJ) < 1e-3 + 1e-6, `ledger ${sum * ES} MJ vs net ${r.netMJ} MJ`);   // netMJ is rounded to 1e-3
  assert.ok(r.ledger.every(row => row.deploy < 0), "every sector deployed on an all-DEPLOY plan");
  assert.equal(r.clean, false);
  assert.equal(r.reason, "borrowed " + (-r.netMJ).toFixed(2) + " MJ");
  assert.equal(r.medal, null, "a lap that borrowed earns no medal (cleanRequired), however quick");
  assert.ok(r.kmh >= refs.tiers.gold - 1, "it was quick (the measured mean speed)");
  // #8330 row 8: the medal rule rejected the lap, so it saves no best either (value 0, as taper/torque #7713).
  assert.equal(r.value, 0, "a borrowed lap scores value 0");
  assert.equal(saved().best, before.best, "the saved best is unchanged by a borrowed lap");
});

test("REWIND mid-lap: the rest of the lap earns no medal and saves nothing; a full lap after RETRY scores as before (#14488)", () => {
  assert.ok(run.retry());
  rewoundLap(run);
  run.g.sandbox.document.getElementById("drill-card-retry").click();
  assert.deepEqual([!!run.host.state().voided, vm.runInContext("DrillCard", run.g.ctx).open()], [false, false], "RETRY takes the card down");
  const plan = ["manual", "deploy", "manual"], r = run.drive(plan);
  assert.deepEqual([r.value, r.lapS, r.medal, r.clean], [at(plan).kmh, at(plan).lapS, "gold", true]);
});

test("RETRY within the first 10 m clears the charge guide ledger (#16220 U4)", async () => {
  const r = await chargeDrill({ planBefore: ["save", "deploy", "manual"] });
  try {
    assert.ok(r.retry());
    const guide = r.host.guide();
    const G = r.G, p = G.player, doc = r.g.sandbox.document;
    r.EnergyPlan.setPlan(["deploy", "deploy", "deploy"]);
    let clock = 0;
    r.g.sandbox.performance.now = () => (clock += 150);
    assert.ok(driveUntil(r, () => p.prog > 30, 30), "a short run inside the first 10 m after a rewind");
    p.deploying = true;
    p._secIdx = 0;
    const eBefore = p.energy;
    for (let i = 0; i < 6; i++) { p.energy = eBefore - 0.02 * (i + 1); G.raceT += 0.05; guide.draw(); }
    const readout = () => doc.getElementById("learn-charge-guide").children[1].children[1];
    const afterLap = readout().textContent;
    assert.ok(afterLap && afterLap.includes("deploy -"), "the live ledger recorded deployment before RETRY: " + afterLap);
    const beforeT = G.raceT;
    assert.ok(r.retry());
    assert.ok(G.raceT < beforeT, "raceT rewound on RETRY");
    clock = 10_000;
    guide.draw();
    const fresh = readout().textContent;
    const zeroStrip = "S1 · deploy +0.00 · brake +0.00 · coast +0.00 · part +0.00 MJ";
    assert.equal(fresh, zeroStrip, "ledger reset on raceT rewind, not only on prog drop");
  } finally { r.close(); }
});

test("a plan chip on the live card cycles the sector's policy: MANUAL -> DEPLOY -> SAVE -> MANUAL", () => {
  const doc = run.g.sandbox.document, chip = doc.getElementById("learn-charge-s2");
  assert.ok(chip, "the card's S2 chip");
  // #15477: an F1 car keeps the energy task, its chart and live chips.
  run.host.guide().draw();
  const [scope, copy] = doc.getElementById("learn-charge-guide").children;
  assert.deepEqual([!!scope.hidden, !!chip.disabled], [false, false]);
  assert.equal(copy.children[0].textContent.startsWith("End the lap with at least "), true, copy.children[0].textContent);
  run.EnergyPlan.setPlan(["manual", "manual", "manual"]);
  for (const want of ["deploy", "save", "manual"]) {
    chip.click();
    assert.equal(run.EnergyPlan.plan()[1], want);
  }
});

test("units = mph: the card prints the km/h mean speed converted, with the mph label; value and medal unchanged (#7342)", () => {
  const AO = vm.runInContext("AppearanceOpts", run.g.ctx), plan = ["manual", "deploy", "manual"];
  AO.setUnits("mph");
  try {
    assert.ok(run.retry());
    const r = run.drive(plan);
    assert.deepEqual([r.value, r.unit, r.medal], [at(plan).kmh, "km/h", "gold"], "the score and its tiers stay km/h");
    const text = run.g.sandbox.document.getElementById("drill-card-medal").textContent;
    const mph = (at(plan).kmh / 1.609344).toFixed(1);
    assert.ok(text.startsWith("GOLD · " + mph + " mph"), text);
    assert.ok(!/km\/h/.test(text), "no km/h on an mph card: " + text);
    // The earlier gold laps on this plan saved this same best, so the card shows it (not NEW BEST), converted too.
    const best = text.match(/best ([\d.]+) (\S+)/);
    assert.ok(best, "the saved best is on the card: " + text);
    assert.deepEqual([best[1], best[2]], [(r.best / 1.609344).toFixed(1), "mph"], "the best is in the same unit");
  } finally { AO.setUnits("kmh"); }
});

test("driving on past the flag with the medal card up: no results sheet, no FINISHED card, and RETRY still works (#14490)", () => {
  const $ = (id) => run.g.sandbox.document.getElementById(id), plan = ["manual", "deploy", "manual"];
  const pastFlag = () => {
    assert.ok(run.host.state().result, "the card is up");
    assert.ok(driveUntil(run, () => run.G.player.finished, 20), "the car took the flag");
    assert.equal(driveUntil(run, () => run.G.state !== "race", 10), false, "10 s later the race still runs: no results sheet");
    const fin = $("retired-card");
    assert.ok(!fin || fin.hidden, "the FINISHED / SKIP TO RESULTS card stays away");
    $("pm-skip-results").onclick();
    assert.equal(run.G.state, "race", "SKIP TO RESULTS leaves the race running");
    assert.ok(run.host.state().result && $("drill-card-retry") && $("drill-card-back"), "the card and its buttons are still up");
  };
  assert.ok(run.retry());
  assert.ok(run.drive(plan));
  pastFlag();
  $("drill-card-retry").click();
  assert.equal(run.G.player.finished, false, "RETRY: back before the flag");
  const r = run.drive(plan);
  assert.deepEqual([r.value, r.medal], [at(plan).kmh, "gold"]);
  pastFlag();   // left past the flag for BACK TO LESSON below
});

/** Player home with the field still on track in a time-penalty window (RaceControl.finishPending). */
function armFinishPending(r) {
  const G = r.G, RC = vm.runInContext("RaceControl", r.g.ctx);
  const rival = G.cars.find((c) => c !== G.player);
  assert.ok(G.player.finished, "past the flag");
  assert.ok(r.host.state().result, "the medal card is up");
  rival.finished = false;
  rival.retired = false;
  G.player.penalty = (G.player.penalty || 0) + 10;
  G.player.finishT = G.raceT - 0.5;
  assert.ok(RC.finishPending(G.cars, G.raceT, G.lapsTarget, G.realRace.raceT0()), "the finish is still pending");
}

test("BACK TO LESSON past the flag with the medal up while finish is pending quits to the menu and ends the drill (#14524)", () => {
  const $ = (id) => run.g.sandbox.document.getElementById(id), plan = ["manual", "deploy", "manual"];
  assert.ok(run.retry());
  assert.ok(run.drive(plan));
  assert.ok(driveUntil(run, () => run.G.player.finished, 20), "the car took the flag");
  assert.equal(driveUntil(run, () => run.G.state !== "race", 10), false, "the race keeps running under the card");
  armFinishPending(run);
  $("drill-card-back").click();
  assert.ok(driveUntil(run, () => run.G.state === "menu", 30), "the deferred quit reaches the menu");
  assert.equal(run.host.active(), null, "the drill ended");
});

test("BACK TO LESSON: end() restores the player's own plan and session", () => {
  run.g.sandbox.document.getElementById("drill-card-back").click();
  assert.equal(run.G.state, "menu");
  assert.equal(run.host.active(), null);
  assert.deepEqual([...run.EnergyPlan.plan()], PLAYER_PLAN, "stage()'s undo put the player's plan back");
});

test("sample() and score() are read-only on the car (#6559 §1e rule 1)", () => {
  const C = vm.runInContext("ChargeDrill", run.g.ctx);
  const car = (o) => Object.freeze({ speed: 70, energy: 0.5, deploying: false, throttleDemand: 1, brakeDemand: 0, _secIdx: 0, prog: 100, boostOn: false, ...o });
  const acc = {};
  C.sample({ player: car({}), raceT: 1 }, acc);
  C.sample({ player: car({ energy: 0.45, deploying: true, prog: 170 }), raceT: 2 }, acc);   // a write to a frozen car would throw (strict mode)
  C.sample({ player: car({ energy: 0.47, brakeDemand: 0.8, _secIdx: 1, prog: 230 }), raceT: 3 }, acc);
  assert.ok(Math.abs(acc.L.sec[0].deploy + 0.05) < 1e-9 && Math.abs(acc.L.sec[1].brake - 0.02) < 1e-9);
  const r = C.score({ dashKph: v => v * 3.6 }, { clean: true, reason: "", seconds: 2 }, acc);
  assert.equal(r.clean, false, "the store fell: borrowed");
  assert.ok(r.metrics.length >= 2 && r.metrics.length <= 6);
  assert.deepEqual(["deploy", "brake", "coast", "part"].map(k => C.classOf(car(k === "deploy" ? { deploying: true } : k === "brake" ? { brakeDemand: 1 } : k === "coast" ? { throttleDemand: 0 } : {}))), ["deploy", "brake", "coast", "part"]);
});

test("a rewound lap that runs on past the flag keeps its NOT SCORED card, no results sheet; BACK TO LESSON leaves it (#14513)", async () => {
  const r = await chargeDrill();
  try {
    rewoundLap(r);
    assert.ok(driveUntil(r, () => r.G.player.finished, 20), "the car took the flag");
    assert.equal(driveUntil(r, () => r.G.state !== "race", 10), false, "10 s later: no results sheet");
    r.g.sandbox.document.getElementById("drill-card-back").click();
    assert.equal(r.G.state, "menu");
    assert.equal(r.host.active(), null);
  } finally { r.close(); }
});
