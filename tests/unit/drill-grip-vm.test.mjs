/* drill-grip-vm.test.mjs — LEARN's friction-circle drill end to end in the real game VM (#7040, #6559 step 4).
 * The drill launches through the game's own host (tests/helpers/drill-drive-vm.mjs): steering is SoakRun's control()
 * law, the pedals are GRIP_SCRIPTS. Pinned here:
 * A run is a set of 5 approaches (reps {n: 5, pick: "best"}); 1-3 drive one rep each (drive()'s default), 5 the set.
 * 1. Determinism: two boots drive the same scripts to the same rim use and gate time, and a RETRY of a rep repeats
 *    it exactly; both match the reference runs in tests/data/learn-drill-refs.json "grip".
 * 2. The lesson: TRAIL (bleed the brake as the wheel turns) uses more of the circle than V-LINE, both clean.
 * 3. A fail: stamping the pedal at the turn-in and holding it locks the fronts; the rep scores 0.
 * 4. The shipped MEDALS are the tiers the refs give by the documented rule (#6559 §1e rule 4).
 * 5. A player's Pages build has no __apex (LAZY_AGENT): the host's DrillRegistry.physOf reads the same fields
 *    __apex.physState() does, and with window.__apex deleted a run still scores, medals and draws its guide (#7342).
 *    The suite's one set (#13601 ruling 7844563241): RETRY restarts it at rep 1, it settles after 5 reps on the best
 *    clean rep, and the medal and the learnMedals.v1 row are the set's.
 * 6. The card's NEXT moves the guide's variant: the pressed chip and the task are the run being scored (#7342).
 * Regenerate the refs: node tests/helpers/drill-drive-vm.mjs --write-grip
 *
 * Run: node --test tests/unit/drill-grip-vm.test.mjs
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { drillDrive, GRIP_SCRIPTS, GRIP_RUNS, deriveGripTiers, REFS } from "../helpers/drill-drive-vm.mjs";

const refs = JSON.parse(readFileSync(REFS, "utf8")).grip;
const pick = (r) => ({ value: r.value, clean: r.clean, reason: r.reason, gateS: r.gateS });
const plain = (v) => JSON.parse(JSON.stringify(v));   // VM-realm objects compare by value
const runs = [];
after(() => { for (const r of runs) r.close(); });

/** One boot: the default V-LINE run, then TRAIL (rerun), then TRAIL again (RETRY). */
async function session() {
  const run = await drillDrive("grip");
  runs.push(run);
  const vline = run.drive(GRIP_SCRIPTS.vline());
  assert.ok(vline, "the V-line run reached the gate");
  assert.equal(run.rerun("trail"), true);
  const trail = run.drive(GRIP_SCRIPTS.trail());
  assert.ok(trail, "the trail run reached the gate");
  assert.equal(run.retry(), true);
  const again = run.drive(GRIP_SCRIPTS.trail());
  assert.ok(again, "the retried trail run reached the gate");
  return { run, vline, trail, again };
}

let A, B;
test("two boots drive the same scripts to the same score and gate time; RETRY repeats a rep", async () => {
  A = await session();
  B = await session();
  for (const k of ["vline", "trail", "again"]) assert.deepEqual(pick(B[k]), pick(A[k]), k + ": boot B differs from boot A");
  assert.deepEqual(pick(A.again), pick(A.trail), "RETRY repeats the trail rep");
  for (const k of ["vline", "trail", "again"]) assert.equal(A[k].rep, 1, k + ": rerun() and RETRY start the set at rep 1");
  assert.equal(A.trail.variant, "trail");
  assert.equal(A.vline.variant, "vline");
  // ...and the reference rollouts (a third boot, written by --write-grip) are these same runs.
  const ref = (script) => refs.runs.find((r) => r.script === script && !r.args.length);
  for (const [k, script] of [["vline", "vline"], ["trail", "trail"]]) {
    const { value, clean, reason, gateS } = ref(script);
    assert.deepEqual({ value, clean, reason, gateS }, { value: A[k].value, clean: A[k].clean, reason: A[k].reason, gateS: A[k].gateS }, script + " vs refs");
  }
});

test("TRAIL uses more of the circle than V-LINE, both clean", () => {
  assert.ok(A, "the first test booted");
  assert.equal(A.vline.clean, true, A.vline.reason);
  assert.equal(A.trail.clean, true, A.trail.reason);
  // DOWNFORCE 1.3 (#8151, Bryce pick A) reads trail = V-line + 5.0: Bryce accepted it (c7337199133); retune in #8153.
  assert.ok(A.trail.value > A.vline.value + 4.9, `trail ${A.trail.value} % vs V-line ${A.vline.value} %`);
});

test("stamping the pedal at the turn-in and holding it locks the fronts: the rep fails and scores 0", () => {
  assert.ok(A, "the first test booted");
  assert.equal(A.run.rerun("free"), true);
  const r = A.run.drive(GRIP_SCRIPTS.lock());
  assert.ok(r, "the lock-up run ended through the host");
  assert.equal(r.clean, false);
  assert.equal(r.reason, "locked the fronts");
  // #8330 row 8: a failed run saves no best (value 0); the measured rim use stays on the card.
  assert.equal(r.value, 0, "a failed run scores value 0");
  assert.ok(Number.isFinite(r.rimPct), "rimPct " + r.rimPct);
  assert.equal(r.metrics[0][1], r.rimPct.toFixed(0), "the card's rim-use row is the measurement");
});

test("learn-drill-refs.json grip: GRIP_RUNS, the tiers follow by the rule, and grip.js ships them", () => {
  assert.deepEqual(refs.runs.map(({ variant, script, args }) => ({ variant, script, args })), GRIP_RUNS);
  assert.deepEqual(refs.tiers, deriveGripTiers(refs.runs));
  assert.ok(refs.runs.every((r) => r.clean), "every reference run is clean: " + JSON.stringify(refs.runs.filter((r) => !r.clean)));
  assert.ok(A, "the first test booted");
  const { silver, gold } = A.run.ev("GripDrill.MEDALS");
  assert.deepEqual({ silver, gold }, refs.tiers);
});

test("no __apex: physOf matches __apex.physState() field for field; the set restarts on RETRY, settles on its best rep, medals and draws its guide (#7342)", async () => {
  const run = await drillDrive("grip");
  runs.push(run);
  const a = run.g.apex.physState(), b = run.ev("DrillRegistry").physOf(run.G);
  assert.ok(b && !b.error, "the car is placed");
  for (const k of Object.keys(b)) assert.equal(b[k], a[k], "physOf." + k + " vs __apex.physState()." + k);
  run.ev("delete window.__apex");
  assert.equal(run.ev("typeof window.__apex"), "undefined", "the agent surface is gone, as on a player's build");
  // RETRY mid-set: one rep banked, then RETRY starts the set again at rep 1.
  assert.deepEqual(plain(run.host.state().rep), { i: 1, n: 5, best: null });
  assert.ok(run.drive(GRIP_SCRIPTS.vline()), "one rep");
  assert.equal(run.host.state().rep.i, 2);
  assert.equal(run.retry(), true);
  assert.deepEqual(plain(run.host.state().rep), { i: 1, n: 5, best: null }, "RETRY restarts the set at rep 1");
  // The set: five approaches, each its own script (a lock-up among them); the best clean rep is the one scored.
  const specs = [["vline", []], ["vline", [27]], ["lock", []], ["vline", [33]], ["vline", [31]]];
  let k = 0;
  const r = run.drive(GRIP_SCRIPTS.vline(), { until: "set", maxS: 5 * 40, perRep: () => GRIP_SCRIPTS[specs[++k][0]](...specs[k][1]) });
  assert.ok(r, "the set settled");
  assert.equal(k, 4, "each later rep got its own script");
  assert.equal(r.reps, 5, "the set settles after 5 reps");
  // Again after the run, once player-forces has stored axFrac (the branch the placed car's first read skips).
  const a2 = run.g.apex.physState(), b2 = run.ev("DrillRegistry").physOf(run.G);
  assert.ok(run.G.player.axFrac != null, "player-forces stored axFrac");
  for (const k of Object.keys(b2)) assert.equal(b2[k], a2[k], "after the run: physOf." + k + " vs __apex.physState()." + k);
  assert.ok(Number.isFinite(r.value) && r.value > 0, "rim use " + r.value);
  assert.equal(r.clean, true, r.reason);
  assert.ok(r.medal, "a clean best rep earns a medal");
  assert.ok(r.metrics.every(([, v]) => !/NaN|undefined/.test(String(v))), JSON.stringify(r.metrics));
  const refOf = ([script, args]) => refs.runs.find((x) => x.script === script && x.args.join() === args.join());
  const best = specs.filter(([s]) => s !== "lock").map(refOf).reduce((m, x) => (x.value > m.value ? x : m));
  assert.deepEqual({ value: r.value, gateS: r.gateS }, { value: best.value, gateS: best.gateS }, "the best rep, the same run as with __apex: " + JSON.stringify(best.args));
  assert.deepEqual(plain(r.metrics.find((m) => m[0] === "Clean reps")), ["Clean reps", "4 of 5", ""], "the lock-up is the one failed rep");
  const saved = run.G.store.get("learnMedals.v1", null)["grip|vline"];
  assert.equal(saved.medal, r.medal, "the set's medal is saved");
  assert.equal(saved.best, r.value);
  const doc = run.g.sandbox.document;
  assert.ok(doc.getElementById("drill-card-medal").textContent.includes("%"), "the card is up");

  // 6. The card's NEXT ("TRY TRAIL") is rerun("trail"): the guide follows the host, not its own chip state.
  const next = doc.getElementById("drill-card-next");
  assert.equal(next.textContent, "TRY TRAIL");
  next.click();
  assert.equal(run.host.state().variant, "trail");
  run.host.guide().draw();
  assert.equal(doc.getElementById("learn-grip-guide").hidden, false, "the widget drew with no __apex");
  const pressed = ["vline", "trail", "free"].filter((v) => doc.getElementById("learn-grip-" + v).getAttribute("aria-pressed") === "true");
  assert.deepEqual(pressed, ["trail"]);
  const task = run.ev("GripDrill.VARIANTS.find((v) => v.id === 'trail').task");
  assert.equal(doc.getElementById("learn-grip-task").textContent, task);
  const r2 = run.drive(GRIP_SCRIPTS.trail());
  assert.equal(r2 && r2.variant, "trail", "scored and saved as the variant the guide shows");
});
