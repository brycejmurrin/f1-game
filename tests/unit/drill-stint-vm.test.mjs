/* drill-stint-vm.test.mjs — LEARN's STINT: TWO CURVES drill (js/learn-drills/stint.js, #6559 step 16, design #6554 §3)
 * on the real game in the Node VM, through game.js's own host (tests/helpers/stint-drill-vm.mjs).
 *
 * Pins (the #6559 step 16 row):
 *   - the FUEL-ONLY branch (DrillFork.freeze {wear}) gets faster lap on lap and the WEAR-ONLY branch
 *     (DrillFork.freeze {fuel}) slower, on every compound;
 *   - additivity: the two single-curve slopes add up to the REAL branch's slope within ADD_TOL;
 *   - RETRY re-runs round 1's curve table (real, fuel only, wear only) byte-identical (DrillFork determinism);
 *   - every round's net direction matches tests/data/learn-drill-refs.json "stint", and its crossing is measured;
 *   - predictions through the real card earn a medal in learnMedals.v1 under "stint|classic";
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
import { vmPad } from "../helpers/key-binds-rig.mjs";

const refs = JSON.parse(readFileSync(REFS, "utf8")).stint;
const ADD_TOL = 0.08;   // s/lap: measured |real − (wear + fuel)| ≤ 0.045 on all three compounds (2026-12-04)
let d = null, res = null;
before(async () => { d = await stintDrill(); });
after(() => { if (d) d.close(); });

const anyFrozen = () => d.G.cars.some((c) => vm.runInContext("TyreModel", d.g.ctx)._t.frozen(c));
const panel = () => d.g.ctx.document.getElementById("sim-drill");
const children = (el) => el.children.flatMap((child) => [child, ...children(child)]);
const named = (el, name) => children(el).find((child) => child.getAttribute("aria-label") === name);
const inputEvent = (extra = {}) => ({ preventDefault() {}, stopPropagation() {}, ...extra });
const predictions = [
  { fuel: -0.10, wear: 1.1, crossing: null },   // the measured slopes and crossings, AI wing drag included (#15215)
  { fuel: -0.06, wear: 0.25, crossing: null },
  { fuel: -0.05, wear: 0.20, crossing: 4 },
];

test("a 10-lap drill race with your car on the AI, the player's car parked, wear real", () => {
  const { G } = d;
  assert.equal(G.lapsTarget, 10, "setup.laps reaches the drill race");
  assert.equal(G.cars.length, 2);
  assert.equal(G.frozen, true, "the live race is held while the drill decides");
  assert.equal(d.V.state().phase, "decide");
  assert.match(d.S.shown() || "", /Predict each effect/);
  const form = children(panel()).find((el) => el.tagName === "FORM");
  assert.equal(named(form, "Fuel effect").step, "0.05");
  assert.equal(named(form, "Tyre effect").type, "range");
  assert.equal(named(form, "Predict the crossing lap").children.length, 11);
  assert.equal(children(form).find((el) => el.type === "submit").disabled, true);
  form.dispatchEvent(inputEvent({ type: "submit" }));
  assert.equal(d.V.state().phase, "decide", "choose a lap or no crossing before revealing");
  assert.equal(d.V.choose({ fuel: 0, wear: 0 }), false, "an omitted crossing is not a prediction of no crossing");
  const noCrossing = named(form, "No crossing");
  noCrossing.click();
  form.dispatchEvent(inputEvent({ type: "keydown", key: "Enter", target: noCrossing }));
  assert.equal(d.V.state().phase, "running", "Enter reveals even with focus on the selected lap button");
  assert.ok(d.retry(), "reset that prediction before simulating the full stint");
  assert.notEqual(d.before.tyreWear, "real", "the saved wear starts off real, or a stage() write would be invisible");
  assert.equal(G.raceTyreWear, "real");
  assert.equal(G.store.get("tyreWear", null), d.before.tyreWear, "stage() does not save tyre wear");
});

// #14491 R8: the form's handler cancelled the focused button's own click and submitted the lap picked before.
test("Enter on another lap button chooses that lap and does not submit the first", () => {
  const form = children(panel()).find((el) => el.tagName === "FORM");
  const lap3 = named(form, "Lap 3"), lap7 = named(form, "Lap 7");
  // A browser clicks the focused button on Enter unless the keydown was cancelled.
  const enter = (target, extra = {}) => {
    let cancelled = false;
    form.dispatchEvent(inputEvent({ type: "keydown", key: "Enter", code: "Enter", target, preventDefault() { cancelled = true; }, ...extra }));
    if (!cancelled) target.click();
  };
  let focused = null;
  lap7.focus = () => { focused = lap7; };
  form.dispatchEvent(inputEvent({ type: "keydown", key: "7", code: "Digit7", target: lap3 }));
  assert.equal(focused, lap7, "a digit pressed on a lap button moves focus, so Enter submits the digit's lap");
  lap3.click();
  enter(lap7);
  assert.equal(d.V.state().phase, "decide", "nothing is submitted");
  assert.equal(lap7.getAttribute("aria-pressed"), "true");
  assert.equal(lap3.getAttribute("aria-pressed"), "false");
  enter(lap7, { repeat: true });
  assert.equal(d.V.state().phase, "decide", "holding Enter does not submit the lap it just chose");
  enter(lap7);
  assert.equal(d.V.state().phase, "running", "a second press reveals");
  assert.equal(d.V.state().picks[0].crossing, 7);
  assert.ok(d.retry(), "back to round 1");
});

test("#14838 a pad alone sets both estimates, picks a lap, reveals and goes to the next round", () => {
  const { V, g } = d, p = vmPad(g);
  try {
    assert.ok(d.retry(), "round 1, with a new form");
    const doc = g.ctx.document, at = () => doc.activeElement.getAttribute("aria-label") || p.label();
    p.arm();
    assert.equal(at(), "Fuel effect");
    p.press(0);
    assert.equal(at(), "Fuel effect", "A on a slider does nothing");
    p.press(14); p.press(13); p.press(15); p.press(15); p.press(13);
    assert.equal(at(), "Lap 1");
    p.press(14);
    assert.equal(at(), "Lap 1", "left never slides from the laps onto a slider");
    p.press(15); p.press(0);
    for (let i = 0; i < 12; i++) p.press(13);
    assert.equal(at(), "REVEAL");
    // A submit button's click submits its form; the VM's stub click does not.
    const reveal = doc.activeElement, form = children(panel()).find((el) => el.tagName === "FORM");
    reveal.addEventListener("click", () => form.dispatchEvent(inputEvent({ type: "submit" })));
    p.press(0);
    assert.equal(V.state().phase, "running");
    const pick = V.state().picks[0];
    assert.equal(pick.crossing, 2);
    assert.ok(pick.fuel < 0 && pick.wear > 0 && pick.wear > -pick.fuel, "each slider took its own presses: " + JSON.stringify(pick));
    V.drain();
    p.arm(); p.press(0);
    assert.deepEqual([V.state().phase, V.state().round], ["decide", 1], "A pressed NEXT ROUND");
  } finally { p.close(); }
  assert.ok(d.retry(), "back to round 1");
});

// #14491 R9: every plain key stopped at the form, and the game's key handler ignores keys on an INPUT.
test("Escape and P pause from the form: the key reaches the game's handler, and a slider gives up focus first", () => {
  const { G } = d, doc = d.g.ctx.document, create = doc.createElement;
  // tabIndex reads -1 on an element nobody made focusable, in the VM and in a browser: blank it to see the write.
  doc.createElement = (tag) => { const el = create.call(doc, tag); if (tag === "form") el.tabIndex = null; return el; };
  try { assert.ok(d.retry(), "round 1 again, with a new form"); } finally { doc.createElement = create; }
  const form = children(panel()).find((el) => el.tagName === "FORM");
  const fuel = named(form, "Fuel effect"), wear = named(form, "Tyre effect"), lap = named(form, "Lap 3");
  const focusOn = (el, why) => assert.ok(doc.activeElement === el, why);   // equal() would print the whole DOM on a failure
  assert.equal(form.tabIndex, -1, "a form takes focus() only with a tabindex; without it the slider keeps focus and swallows the pause key");
  // The VM's focus() does not move activeElement or fire the event.
  for (const el of [form, fuel, wear]) el.focus = () => { doc.activeElement = el; el.dispatchEvent({ type: "focus", target: el }); };
  // Bubble as a browser does: the form first, then the window unless it was stopped.
  const press = (target, key, code) => {
    let stopped = false, cancelled = false;
    doc.activeElement = target;
    const ev = inputEvent({ type: "keydown", key, code, target, stopPropagation() { stopped = true; }, preventDefault() { cancelled = true; } });
    form.dispatchEvent(ev);
    const heldByForm = stopped;   // read before the window: its own listeners may stop the key once they took it
    if (!stopped) d.g.ctx.dispatchEvent(ev);
    return { heldByForm, cancelled };
  };
  const loading = doc.getElementById("loading"), loadHidden = loading.hidden;
  loading.hidden = true;   // the VM leaves the loading plate up as the top layer, and it would own every key
  // A closing <dialog> focuses what had focus when it opened: the form after a slider, else the lap button itself.
  const resume = (from) => {
    const opener = doc.activeElement;
    focusOn(from === lap ? lap : form, "a slider hands focus to the form, a lap button keeps it");
    doc.getElementById("pm-resume").click();
    assert.equal(G.paused, false, "resumed");
    if (opener === form) form.focus();
    focusOn(from, "RESUME returns focus to " + from.getAttribute("aria-label"));
  };
  try {
    for (const [key, code] of [["Escape", "Escape"], ["p", "KeyP"]]) {
      for (const target of [fuel, wear, lap]) {
        assert.equal(G.paused, false);
        const r = press(target, key, code);
        assert.equal(G.paused, true, key + " pauses from " + target.getAttribute("aria-label"));
        assert.equal(r.heldByForm, false);
        if (key === "Escape") assert.equal(r.cancelled, true, "the pause dialog survives this Escape's keyup");
        resume(target);
      }
    }
    form.focus();
    focusOn(form, "the slider is given back once: focus on the form later stays there");
    press(fuel, "p", "KeyP");
    doc.getElementById("pm-resume").click();   // focus does not come back to the form, as after a visit to SETTINGS
    assert.equal(G.paused, false);
    press(wear, "p", "KeyP");
    assert.equal(G.paused, true, "a slider left waiting for focus does not take it back from the next pause");
    resume(wear);
    const Input = vm.runInContext("Input", d.g.ctx), keys = Input.getKeyMap();
    try {
      Input.setKeyBinding("pause", 0, "F7");
      press(fuel, "F7", "F7");
      assert.equal(G.paused, true, "a PAUSE rebound while the form is up works, printable or not");
      resume(fuel);
      Input.setKeyBinding("pause", 0, "ArrowUp");
      for (const target of [fuel, wear]) {
        const r = press(target, "ArrowUp", "ArrowUp");
        assert.equal(G.paused, false, "a slider keeps its own ArrowUp when PAUSE is bound to it");
        assert.equal(r.cancelled, false, "and the browser still moves the slider");
        focusOn(target, "and focus stays on the slider");
      }
      press(lap, "ArrowUp", "ArrowUp");
      assert.equal(G.paused, true, "the ArrowUp binding is live off the sliders");
      resume(lap);
    } finally { Input.setKeyMap(keys); }   // ArrowUp was taken from another action
    assert.deepEqual(Input.getKeyMap(), keys);
    press(fuel, "x", "KeyX");
    assert.equal(G.paused, false, "another key on a slider does nothing");
    assert.equal(d.V.state().phase, "decide", "pausing leaves the prediction open");
  } finally { doc.activeElement = null; loading.hidden = loadHidden; }
});

test("predict and reveal three measured rounds through the card, including the medal save", () => {
  for (const pick of predictions) {
    const form = children(panel()).find((el) => el.tagName === "FORM");
    const fuel = named(form, "Fuel effect"), wear = named(form, "Tyre effect");
    fuel.value = String(pick.fuel);
    wear.value = String(pick.wear);
    fuel.dispatchEvent({ type: "input" });
    wear.dispatchEvent({ type: "input" });
    assert.match(fuel.parentElement.children[0].textContent, /−0\./);
    form.dispatchEvent(inputEvent({ type: "keydown", key: "0", target: wear }));
    assert.equal(named(form, "Lap 10").getAttribute("aria-pressed"), "true", "0 selects lap 10");
    const choice = named(form, pick.crossing === null ? "No crossing" : "Lap " + pick.crossing);
    choice.click();
    assert.equal(choice.getAttribute("aria-pressed"), "true");
    assert.equal(named(form, "Lap 10").getAttribute("aria-pressed"), "false");
    assert.equal(children(form).find((el) => el.type === "submit").disabled, false);
    form.dispatchEvent(inputEvent({ type: "keydown", key: "Enter", target: wear }));
    assert.equal(d.V.state().phase, "running");
    const st = d.V.drain();
    assert.equal(st.phase, "result");
    const round = st.results[st.round];
    const strip = named(panel(), "Measured crossing lap");
    const marker = named(strip, round.crossing === null ? "No crossing" : "Lap " + round.crossing);
    assert.equal(marker.getAttribute("aria-current"), "true");
    children(panel()).find((el) => el.dataset.simKey === "enter").click();
  }
  res = d.G.drills().lastResult();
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
    assert.equal(x.crossing, refs.rounds[k].crossing, "round " + (k + 1) + " measured crossing moved: " + why);
    assert.deepEqual({ ...x.pick }, predictions[k], "the form submits the chosen slopes and lap");
  });
  assert.ok(res.rounds[0].wear > res.rounds[2].wear, "the soft's wear slope is steeper than the hard's");
  assert.equal(res.value, 3);
  assert.equal(res.medal, "gold");
  const saved = d.G.store.get("learnMedals.v1", {})["stint|classic"];
  assert.ok(saved && saved.medal === "gold" && saved.best === 3, "learnMedals.v1 row: " + JSON.stringify(saved));
  assert.equal(anyFrozen(), false, "no freeze outlives its branch");
});

test("RETRY re-runs round 1's three curves (real, fuel only, wear only) byte-identical", () => {
  assert.ok(d.retry(), "RETRY from the result card");
  assert.equal(d.V.state().phase, "decide");
  const form = children(panel()).find((el) => el.tagName === "FORM");
  named(form, "No crossing").click();
  form.dispatchEvent(inputEvent({ type: "keydown", key: "Enter", target: named(form, "No crossing") }));
  const st = d.V.drain();
  assert.equal(st.phase, "result");
  const again = st.results[st.round], first = res.rounds[0];
  assert.equal(again.id, first.id, "RETRY starts again at round 1");
  assert.deepEqual(JSON.parse(JSON.stringify(again.laps)), JSON.parse(JSON.stringify(first.laps)),
    "the fuel-only vs tyre curve table re-runs byte-identical");
  assert.deepEqual([again.real, again.fuel, again.wear], [first.real, first.fuel, first.wear]);
  assert.equal(anyFrozen(), false, "no freeze outlives the re-run");
});

test("fail → RETRY → succeed clears the failure's why (#10372)", () => {
  const tyres = d.G.tyres, fit = tyres.fit;
  tyres.fit = () => { throw new Error("planted fit failure"); };
  try { assert.ok(d.retry(), "RETRY into a round that cannot start"); } finally { tyres.fit = fit; }
  const bad = d.V.state();
  assert.equal(bad.phase, "failed");
  assert.equal(bad.why, "Could not restart: planted fit failure");
  assert.ok(d.retry(), "RETRY from the failure panel");
  const ok = d.V.state();
  assert.equal(ok.phase, "decide");
  assert.equal(ok.why, null, "the old failure reason does not outlive the attempt");
  const form = children(panel()).find((el) => el.tagName === "FORM");
  named(form, "No crossing").click();
  form.dispatchEvent(inputEvent({ type: "keydown", key: "Enter", target: named(form, "No crossing") }));
  const st = d.V.drain();
  assert.equal(st.phase, "result");
  assert.equal(st.why, null, "a successful round after a failed attempt reports no why");
  assert.equal(anyFrozen(), false);
});

// #12614 row 1: next() ran startRound bare; a throw on round 2 left the old result panel up and no failure card.
test("NEXT ROUND into a round that cannot start shows the failure card", () => {
  assert.ok(d.retry(), "RETRY: round 1 again");
  const form = children(panel()).find((el) => el.tagName === "FORM");
  named(form, "No crossing").click();
  form.dispatchEvent(inputEvent({ type: "keydown", key: "Enter", target: named(form, "No crossing") }));
  assert.equal(d.V.drain().phase, "result");
  const tyres = d.G.tyres, fit = tyres.fit;
  tyres.fit = () => { throw new Error("planted round-2 failure"); };
  try { assert.equal(d.V.next(), true, "NEXT ROUND does not throw"); } finally { tyres.fit = fit; }
  const st = d.V.state();
  assert.equal(st.phase, "failed");
  assert.equal(st.why, "Could not start round 2: planted round-2 failure");
  assert.match(panel().textContent || children(panel()).map((el) => el.textContent || "").join(" "), /COULD NOT RUN/);
  assert.equal(anyFrozen(), false, "the failure leaves no freeze");
});

test("measure the first crossing after a fuel lead and grade relative error and lap error", () => {
  const V = d.V;
  assert.equal(V.slope([1, 2, 3, 4]), 1);
  assert.equal(V.slope([5]), 0);
  assert.ok(Math.abs(V.slope([3, 2.5, 2, 1.5]) + 0.5) < 1e-12);
  const fuel = [90, 90, 89, 88, 87, 86, 85], wear = [90, 90, 90.4, 91.4, 93.4, 95.4, 97.4];
  const laps = { real: [90, 90, 89.4, 89.4, 90.4, 91.4, 92.4], fuel, wear };
  const wearSlope = V.slope(wear.slice(1));
  const gold = V.roundOf("soft", { fuel: -1, wear: wearSlope, crossing: 6 }, laps);
  assert.equal(gold.crossing, 5);
  assert.equal(gold.tier, 3);
  const silver = V.roundOf("soft", { fuel: -1.4, wear: wearSlope, crossing: 7 }, laps);
  assert.equal(silver.tier, 2);
  const bronze = V.roundOf("soft", { fuel: -1, wear: wearSlope, crossing: null }, laps);
  assert.equal(bronze.tier, 1, "right signs but an incorrect crossing");
  assert.equal(V.roundOf("soft", { fuel: 0.5, wear: wearSlope, crossing: 5 }, laps).tier, 0);

  const alwaysWear = [90, 90, 92, 94, 96, 98, 100];
  const noCrossing = V.roundOf("hard", { fuel: -1, wear: 2, crossing: null }, { ...laps, wear: alwaysWear });
  assert.equal(noCrossing.crossing, null, "wear already leads from the baseline, so there is no observed crossing");
  assert.equal(noCrossing.tier, 3);
  const fine = V.roundOf("hard", { fuel: -0.05, wear: 2, crossing: null },
    { ...laps, fuel: [90, 90, 89.926, 89.852, 89.778, 89.704, 89.630], wear: alwaysWear });
  assert.equal(fine.tier, 3, "the closest setting earns gold at the slider's resolution");
  const s = V.score([gold, silver, noCrossing]);
  assert.equal(s.value, 2);
  assert.equal(s.better, "high");
  assert.ok(s.metrics.length <= 6);
  assert.deepEqual({ ...V.MEDALS }, { bronze: 1, silver: 2, gold: 3, goldClean: false });
  assert.deepEqual(refs.tiers, { bronze: 1, silver: 2, gold: 3 });
});

test("end(): no freeze, no hold, no card; the player's tyre wear is restored", () => {
  const { G, g } = d;
  assert.ok(d.retry(), "RETRY");
  assert.equal(d.V.state().phase, "decide");
  const oldForm = children(panel()).find((el) => el.tagName === "FORM");
  named(oldForm, "No crossing").click();
  assert.ok(d.retry(), "replace the old form");
  oldForm.dispatchEvent(inputEvent({ type: "submit" }));
  assert.equal(d.V.state().phase, "decide", "a detached form cannot submit into a new attempt");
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

test("RETRY after a failed DrillFork load loads again and reaches round 1 (#11663 H1)", async () => {
  const f = await stintDrill({ failLoadOnce: true });
  try {
    assert.equal(f.V.state().why, "The what-if service (DrillFork) did not load.");
    assert.ok(f.retry(), "RETRY from the failure card");
    assert.ok(await f.settle("decide"), "the second load reaches the decision card: " + JSON.stringify(f.V.state()));
    assert.equal(f.V.state().round, 0);
    assert.equal(f.V.state().why, null, "the load failure's why does not outlive the retry");
  } finally { f.close(); }
});
