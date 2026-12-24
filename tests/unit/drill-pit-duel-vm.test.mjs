/* #6559 step 18: run the seeded human lesson entries through the real host,
   the AI pit wall and DrillFork. No invented gaps or canned branch results. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import { bootDrill } from "../helpers/drill-boot.mjs";
import { setBtn, vmPad } from "../helpers/key-binds-rig.mjs";

const seeds = JSON.parse(readFileSync(new URL("../data/drill-seeds.json", import.meta.url))).pitDuel;
const names = ["earlier", "chosen", "later", "after"];

async function boot(entry) {
  const { G, g } = await bootDrill(entry.id, { game: { carMeshes: false }, headless: false,
    prep: ({ G }) => { G.raceTyreWear = "off"; } });
  const drill = vm.runInContext("UndercutDrill", g.ctx);
  const sim = vm.runInContext("SimDrill", g.ctx);
  sim.sync(true);
  await g.settleAsync(() => drill.state().phase !== "loading");
  if (entry.overcut) await vm.runInContext("LazyBundles.live().ensurePerfRig()", g.ctx);
  return { G, g, drill, sim };
}

function resultOf(drill, pick, label) {
  assert.equal(drill.choose(pick), true, label + ": the call is available");
  const state = drill.drain();
  assert.equal(state.phase, "result", label + ": " + (state.why || ""));
  return state.result;
}

function verifyDrivenOutLap({ G, g, drill, sim }, parked, car) {
  const clicked = (key) => {
    const button = g.ctx.document.getElementById("sim-drill").children
      .find((el) => el.dataset.simKey === key);
    button.click();
  };
  const previous = { time: G.raceT, seed: G.simSeed(undefined, true), lap: parked.lap };
  const medals = JSON.stringify(G.store.get("learnMedals.v1"));
  const drive = g.ctx.document.getElementById("drill-card-next");
  assert.equal(drive?.textContent, "DRIVE OUT-LAP", "a strategy medal unlocks the optional drive");
  drive.click();
  const start = G.raceT, startLap = car.lap, from = car.prog, rng = G.simSeed(undefined, true);
  assert.deepEqual([drill.state().phase, G.frozen, G.player === car, car.human, car.local, parked.local],
    ["out-lap", false, true, true, true, false], "the selected car, and only that car, reads local controls");
  assert.ok(start > previous.time && car.pitState === "none" && !G.pits.inLane(car),
    "drive starts in the measured branch after pit exit");
  const policy = vm.runInContext('SoakRun.policy("autopilot")', g.ctx);
  const dt = 1 / 60;
  let finish = null;
  G.headlessMode = true;
  for (let i = 0; i < 60 * 180 && drill.state().phase === "out-lap"; i++) {
    const before = car.lap;
    g.apex.setInput(policy.step(dt));
    g.step(1, dt);
    if (car.lap > before) finish = G.raceT - car.lapTime;
    if (car.lap > before || i % 20 === 0) g.pumpFrame(0);
  }
  g.apex.clearInput();
  const result = drill.state().driveResult;
  assert.ok(result && result.ai > 0, "the production player controls complete the same-fork comparison");
  assert.deepEqual([result.time, result.delta, G.raceT, G.simSeed(undefined, true), parked.lap],
    [+(finish - start).toFixed(3), +(result.time - result.ai).toFixed(3), previous.time, previous.seed, previous.lap],
    "separate out-lap score uses the actual finish crossing and restores the strategy world");
  assert.ok(sim.shown().includes("OUT-LAP COMPLETE"));
  assert.equal(JSON.stringify(G.store.get("learnMedals.v1")), medals, "driving does not score a new strategy medal");
  assert.deepEqual([G.player === parked, parked.human, car.local, G.frozen], [true, true, false, true]);
  drive.click();
  assert.deepEqual([drill.state().phase, G.player === parked, G.raceT], ["out-lap-result", true, previous.time],
    "a detached strategy result action cannot start another drive");
  clicked("r");
  assert.deepEqual([G.player === car, G.raceT, car.lap, car.prog, G.simSeed(undefined, true)], [true, start, startLap, from, rng],
    "retry restores the identical pit-exit world and stream");
  vm.runInContext("CarFields.retire", g.ctx)(car, "mechanical");
  g.pumpFrame(0);
  assert.deepEqual([G.player === parked, G.frozen, drill.state().driveResult, car.retired], [true, true, null, false],
    "a failed attempt restores the strategy world without reporting a time");
  clicked("r");
  padAnswersOutLap({ G, g, drill }, parked, car);
}

// #14838: "DRIVE THE OUT-LAP" has no buttons and never takes the pad; the card after it does.
function padAnswersOutLap({ G, g, drill }, parked, car) {
  const p = vmPad(g);
  try {
    assert.deepEqual([drill.state().phase, G.player === car], ["out-lap", true]);
    p.arm();
    setBtn(p.pad, 7, true); p.tick();
    assert.equal(p.Input.throttle(), true, "RT is gas under the buttonless panel");
    vm.runInContext("CarFields.retire", g.ctx)(car, "mechanical");
    g.pumpFrame(0);
    assert.deepEqual([drill.state().phase, G.player === parked], ["out-lap-result", true]);
    p.tick();
    assert.equal(p.Input.throttle(), false, "the card holds the car");
    setBtn(p.pad, 7, false); p.arm();
    assert.equal(p.label(), "RETRY OUT-LAP");
    p.press(0);
    assert.deepEqual([drill.state().phase, G.player === car], ["out-lap", true], "A pressed RETRY OUT-LAP");
  } finally { p.close(); }
}

/** The decision and its result answered with a pad alone: the first button is BOX, then RESULT. */
function padAnswersDuel({ g, drill }) {
  const p = vmPad(g);
  try {
    p.arm();
    assert.equal(p.label(), "BOX");
    p.press(0);
    assert.equal(drill.state().phase, "running", "A pressed BOX");
    assert.equal(drill.drain().phase, "result");
    p.arm();
    assert.equal(p.label(), "RESULT");
    p.press(0);
    assert.equal(drill.state().phase, "done", "A pressed RESULT");
  } finally { p.close(); }
}

for (const entry of seeds) test(`pit duel ${entry.track} seed ${entry.seed}`, async () => {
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
    const onOffer = names.map((n) => result.outcomes[n]).filter((o) => o.stop >= 5 && o.stop <= 7).map((o) => o.margin);
    assert.equal(result.outcomes[result.best].margin, Math.max(...onOffer), label + ": fastest margin among the stops on offer wins");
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
      assert.equal(g.apex.drillRetry().ok, true);
      assert.equal(drill.drain().phase, "decide");
      padAnswersDuel({ g, drill });
      assert.equal(g.apex.drillRetry().ok, true);
      drill.drain();
      resultOf(drill, "box", label + " after the pad");
    }
    const parked = G.player, selected = G.cars[decision.me];
    assert.equal(drill.next(), true, "the host received the scored result");
    assert.equal(G.drills().lastResult().value, result.medal);
    if (entry.overcut) verifyDrivenOutLap({ G, g, drill, sim }, parked, selected);
    if (!result.medal) assert.ok(!g.ctx.document.getElementById("drill-card-actions").children.some((el) => el.id === "drill-card-next"),
      "first-time no medal keeps driving locked");
    assert.equal(g.apex.drillEnd().ok, true);
    assert.equal(G.frozen, false, "leaving releases the hold");
    assert.equal(G.raceTyreWear, "off", "leaving restores tyre wear");
    assert.deepEqual([G.player === parked, parked.human, selected.local], [true, true, false], "leaving hands back the original controls");
  } finally { g.close(); }
});
