/* drill-torque-vm.test.mjs — LEARN's Monza Torque Fill Exit (js/learn-drills/torque.js, #6559 step 12, #6550 D3b) end to
 * end in the real game VM, through DrillRegistry's host (tests/helpers/torque-drill-vm.mjs). Solo: two runs on one boot
 * with the same BOOST press score the same gain, exit time and medal; BOOST shortens the run; no press earns nothing.
 * Tiers and base are pinned to tests/data/learn-drill-refs.json "torque" (regenerate: node tests/helpers/torque-drill-vm.mjs --write).
 *
 * Run: node --test tests/unit/drill-torque-vm.test.mjs
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { torqueDrill, deriveTorqueTiers, PRESS_AT, REFS } from "../helpers/torque-drill-vm.mjs";
import { bootDrill } from "../helpers/drill-boot.mjs";

const refs = JSON.parse(readFileSync(REFS, "utf8")).torque;
const at = (pressAt) => refs.runs.find(r => r.pressAt === pressAt);
let run, REPS;
before(async () => { run = await torqueDrill(); REPS = vm.runInContext("TorqueDrill.REPS", run.g.ctx); });
after(() => run?.close());

test("learn-drill-refs.json: clean runs, the tiers follow from them, and the shipped drill carries them", () => {
  assert.deepEqual(refs.runs.map(r => r.pressAt), PRESS_AT);
  assert.deepEqual(refs.tiers, deriveTorqueTiers(refs.runs, refs.base));
  const T = vm.runInContext("TorqueDrill", run.g.ctx);
  assert.deepEqual({ ...T.MEDALS }, refs.tiers);
  assert.equal(T.NO_BOOST_S, refs.base);
  assert.ok(refs.runs.every(r => r.clean && r.seconds < refs.base), "every BOOST run beats the unboosted run");
});

test("the same press scores the same, twice on one boot: gold, deterministic, saved under learnMedals.v1", () => {
  const press = 0.5;
  assert.ok(run.drive(null), "warm-up run (the boot's first run ends a frame later, the #6559 B1 class)");
  assert.ok(run.retry());
  const a = run.drive(press);
  assert.ok(run.retry());
  const b = run.drive(press);
  assert.equal(a.straightS, at(press).seconds);
  assert.deepEqual([b.value, b.straightS, b.medal, b.clean], [a.value, a.straightS, a.medal, a.clean]);
  assert.deepEqual(b.metrics, a.metrics);
  assert.equal(a.clean, true, a.reason);
  assert.equal(a.reps, REPS, "a run is a set of exits; the best settles");
  assert.deepEqual([...a.metrics.find(m => m[0] === "Clean reps")], ["Clean reps", REPS + " of " + REPS, ""]);
  assert.equal(a.medal, "gold");
  assert.equal(a.value, +(refs.base - at(press).seconds).toFixed(2));
  const row = JSON.parse(run.g.sandbox.localStorage.getItem("apex26.learnMedals.v1"))["torque|classic"];
  assert.equal(row.medal, "gold");
});

test("a late press earns less; no press earns nothing and the run is still timed", () => {
  assert.ok(run.retry());
  const late = run.drive(2.5);
  assert.ok(late.value < refs.tiers.gold && late.value > 0);
  assert.ok(run.retry());
  const none = run.drive(null);
  assert.equal(none.value, 0);
  assert.equal(none.medal, null);
  assert.equal(none.straightS, refs.base);
});

test("braking or lifting before the taper is not clean and earns no medal", () => {
  const go = (input, frames) => {   // the fault opens every rep of the set, so no clean rep can settle
    assert.ok(run.retry());
    const repOf = () => run.host.state().rep.i;
    let rep = repOf(), i = 0;
    for (let k = 0; k < 60 * 30 * REPS; k++, i++) {
      run.g.apex.act(i < frames ? input : { throttle: true, brake: false, steer: 0 }, 1 / 60, 1);
      const r = run.host.tick();
      if (r) return r;
      if (repOf() !== rep) { rep = repOf(); i = -1; }
    }
    return null;
  };
  const braked = go({ throttle: false, brake: true, steer: 0 }, 12);
  assert.equal(braked.clean, false);
  assert.equal(braked.reason, "braked before the taper");
  assert.equal(braked.reps, REPS);
  assert.equal(braked.medal, null);
  const lifted = go({ throttle: false, brake: false, steer: 0 }, 30);
  assert.equal(lifted.clean, false);
  assert.equal(lifted.reason, "lifted before the taper");
});

/** One frame flat out; the host's settled result, or null. */
const flat = () => { run.g.apex.act({ throttle: true, brake: false, steer: 0 }, 1 / 60, 1); return run.host.tick(); };

/** Every banner the host and the coach raise on this boot. */
function listen(run) {
  const said = [], announce = run.G.announce;
  run.G.announce = (msg, ...rest) => { said.push(msg); return announce(msg, ...rest); };
  return { said, stop: () => { run.G.announce = announce; } };
}

// A fresh boot: RETRY keeps the 12 s rewind buffer, so on the shared one 2.5 s into a rep REWIND lands in an earlier rep (#14513).
test("REWIND inside a rep: that rep does not count and is driven again (#14488)", async (t) => {
  const run = await torqueDrill();
  t.after(() => run.close());
  const flat = () => { run.g.apex.act({ throttle: true, brake: false, steer: 0 }, 1 / 60, 1); return run.host.tick(); };
  const { said } = listen(run);
  const p = run.G.player, s0 = p.prog;
  const start = () => ({ ...run.host.state().rep });
  assert.deepEqual(start(), { i: 1, n: REPS, best: null });
  for (let i = 0; i < 150; i++) assert.equal(flat(), null);
  const from = p.prog, t0 = run.G.raceT;
  assert.equal(run.G.coach.rewind(), true, "REWIND");
  assert.ok(p.prog >= s0 && p.prog < from, `the rewind stays inside this rep: ${s0} <= ${p.prog} < ${from}`);
  assert.ok(t0 - run.G.raceT > 0 && t0 - run.G.raceT <= 150 / 60 + 0.05, "no further back than the rep is old: " + (t0 - run.G.raceT));
  let k = 0;
  while (p.prog > s0 + 1 || k < 5) { assert.equal(flat(), null); assert.ok(++k < 60 * 30, "the rep re-armed at the drill's start"); }
  assert.deepEqual(start(), { i: 1, n: REPS, best: null }, "the rewound rep is not banked");
  assert.deepEqual(said.filter((m) => m.startsWith("NOT SCORED")), ["NOT SCORED — REP 1/" + REPS], "the notice");
  assert.equal(run.drive(0.5).reps, REPS, "a full set of full reps");
});

test("SAVE STARTING POINT mid-run: RETRY still starts at the drill's start, and a run from the saved point does not count (#14488)", () => {
  assert.ok(run.retry());
  const p = run.G.player, s0 = p.prog, v0 = p.speed;
  for (let i = 0; i < 150; i++) flat();
  assert.equal(run.G.coach.mark(), true, "SAVE STARTING POINT");
  const saved = p.prog;
  assert.ok(saved > s0 + 20);
  for (let i = 0; i < 10; i++) flat();
  assert.equal(run.G.coach.retry(), true, "RESTORE STARTING POINT");
  assert.equal(p.prog, saved, "the player's own point is still theirs");
  const { said, stop } = listen(run);
  let k = 0;
  while (p.prog > s0 + 1 || k < 5) { assert.equal(flat(), null); assert.ok(++k < 60 * 30, "the rep re-armed at the drill's start"); }
  stop();
  assert.deepEqual(said.filter((m) => m.startsWith("NOT SCORED")), ["NOT SCORED — REP 1/" + REPS], "the notice");
  assert.equal(run.host.state().rep.i, 1, "the run from the saved point is not banked");
  for (let i = 0; i < 60; i++) flat();
  assert.ok(run.retry(), "RETRY");
  assert.deepEqual([p.prog, p.speed], [s0, v0]);
  const r = run.drive(0.5);
  assert.equal(r.straightS, at(0.5).seconds);
});

test("sample() and score() are read-only on the car (#6559 §1e rule 1)", () => {
  const T = vm.runInContext("TorqueDrill", run.g.ctx);
  const player = Object.freeze({ speed: 30, energy: 0.2, deploying: true, throttleDemand: 1, brakeDemand: 0 });
  const G = { player, raceT: 1 };
  const acc = {};
  T.sample(G, acc);
  T.sample({ ...G, raceT: 1.5 }, acc);
  assert.equal(acc.depS, 0.5);
  const r = T.score(G, { clean: true, reason: "", seconds: 4 }, acc, 6);
  assert.equal(r.value, 2);
  assert.ok(r.metrics.length >= 2 && r.metrics.length <= 6);
  const failed = T.score(G, { clean: true, reason: "", seconds: 4 }, { ...acc, fail: "lifted before the taper" }, 6);
  assert.deepEqual([failed.clean, failed.value], [false, 0], "a failed run scores value 0 (#7713)");
});

// The drill is a Time Trial, and a Time Trial always runs the F1 set (game.js classOn), so its BOOST task holds for every pick.
test("with an F2, F3 or GT car picked the drill still drives the F1 car, and BOOST earns the F1 gold (#15498)", async (t) => {
  for (const cls of ["F2", "F3", "GT"]) {
    const { g, G } = await bootDrill("torque", { cls, game: { carMeshes: false } });
    t.after(() => g.close());
    const host = G.drills(), rep = () => host.state().rep?.i;
    assert.equal(G.setupCam.raceModel().id, cls, "the class is picked");
    assert.equal(G.player.tyreBaseMods.drive, undefined, cls + ": the car on track is the F1 one");
    let on = rep(), deployed = 0;
    for (let k = 0, i = 0; k < 60 * 150 && host.state().attempt === 0; k++, i++) {
      if (i === 30) g.apex.setBoost(true);
      g.apex.act({ throttle: true, brake: false, steer: 0 }, 1 / 60, 1);
      if (G.player.deploying) deployed++;
      if (rep() !== on) { on = rep(); i = -1; }
    }
    const r = host.lastResult();
    assert.ok(deployed > 0, cls + ": BOOST deploys");
    assert.deepEqual([r.clean, r.medal, r.value], [true, "gold", +(refs.base - at(0.5).seconds).toFixed(2)], cls);
  }
});
