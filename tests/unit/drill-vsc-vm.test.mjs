/* drill-vsc-vm.test.mjs — LEARN's VSC: BOX OR STAY drill (js/learn-drills/vsc.js, #6559 step 17, design #6554 §1)
 * on the real game in the Node VM, through game.js's own host (tests/helpers/vsc-drill-vm.mjs).
 *
 * Pins (the #6559 step 17 row, the worker brief of 2026-11-28):
 *   - the numbers are DETERMINISTIC: the same three rounds played twice (RETRY) give byte-identical branch times, so
 *     the card prints no "±" (Bryce's decision 4);
 *   - round 2 (a half-worn set with a stop due anyway): BOX beats STAY; every round's right call matches the
 *     recorded refs (tests/data/learn-drill-refs.json "vsc"), so the scenarios still teach after a retune;
 *   - medals go through learnMedals.v1 (decision 5): three right calls is gold, saved under "vsc|classic";
 *   - end() releases the VSC hold (RaceControl back to green), lets the held race go, restores the player's settings;
 *   - the drill race runs its own lap count (setup.laps 12) and every other drill still runs one lap (game.js's drill block).
 *
 * Run: node --test tests/unit/drill-vsc-vm.test.mjs   (~60 s, one boot)
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { vscDrill, REFS } from "../helpers/vsc-drill-vm.mjs";
import { vmPad } from "../helpers/key-binds-rig.mjs";

const refs = JSON.parse(readFileSync(REFS, "utf8")).vsc;
let d = null, first = null;
before(async () => { d = await vscDrill(); });
after(() => { if (d) d.close(); });

const medalLine = () => d.g.ctx.document.getElementById("drill-card-medal").textContent;
const times = (r) => r.rounds.map((x) => [x.id, x.box, x.stay]);

test("a 12-lap drill race with your car on the AI and the player's car parked", () => {
  const { G } = d;
  assert.equal(G.lapsTarget, 12, "setup.laps reaches the drill race");
  assert.equal(G.cars.length, 2);
  assert.equal(G.frozen, true, "the live race is held while the drill decides");
  assert.equal(d.V.state().phase, "decide");
  assert.equal(/BOX[^]*STAY OUT/.test(d.S.shown() || ""), true, "the decision card is up with BOX and STAY OUT");
  assert.notEqual(d.before.tyreWear, "real", "the saved wear starts off real, or a stage() write would be invisible");
  assert.equal(G.raceTyreWear, "real", "the live model is real for the branches");
  assert.equal(G.store.get("tyreWear", null), d.before.tyreWear, "stage() does not save tyre wear");
});

test("the VSC keyboard choice leaves the visible pause layer in control", () => {
  const consumed = vm.runInContext(`(() => {
    const pause = document.getElementById("pausemenu");
    const loading = document.getElementById("loading");
    const wasHidden = pause.hidden, loadHidden = loading.hidden;
    loading.hidden = true;
    pause.hidden = false;
    try {
      if (UiLayers.top()?.id !== "pausemenu") throw new Error("The pause layer must own input");
      let consumed = false;
      dispatchEvent({ type: "keydown", key: "b", target: document.getElementById("pm-resume"),
        preventDefault() { consumed = true; }, stopPropagation() {} });
      return consumed;
    } finally { pause.hidden = wasHidden; loading.hidden = loadHidden; }
  })()`, d.g.ctx);
  assert.equal(consumed, false);
  assert.equal(d.V.state().phase, "decide");
});

// #14491 R10: the brief said "QUIT (q) leaves", and Q was bound only on the failure card.
test("every key the brief names has a handler", () => {
  const { G, g } = d, doc = g.ctx.document;
  const brief = vm.runInContext('DrillRegistry.get("vsc").brief', g.ctx);
  const named = [...new Set([...brief.steps.join(" ").matchAll(/\((\w+)\)/g)].map((m) => m[1]))];
  const press = (key) => g.ctx.dispatchEvent({ type: "keydown", key, code: key, target: doc.body, preventDefault() {}, stopPropagation() {} });
  const works = {
    b() { press("b"); return d.V.state().phase === "running" && d.V.state().picks[0] === "box"; },
    s() { press("s"); return d.V.state().phase === "running" && d.V.state().picks[0] === "stay"; },
    Enter() { d.V.choose("box"); d.V.drain(); press("Enter"); return d.V.state().phase === "decide" && d.V.state().round === 1; },
    r() {   // the result card's own key (js/learn-drills/drill-card.js), after round 3
      d.play(["box", "box", "box"]);
      doc.dispatchEvent({ type: "keydown", key: "r", target: doc.body, preventDefault() {}, stopPropagation() {} });
      return d.V.state().phase === "decide" && d.V.state().round === 0;
    },
    Escape() { press("Escape"); const up = G.paused; if (up) doc.getElementById("pm-resume").click(); return up && !G.paused; },
  };
  const loading = doc.getElementById("loading"), loadHidden = loading.hidden;
  loading.hidden = true;   // the VM leaves the loading plate up as the top layer, and it would own every key
  try {
    for (const key of named) {
      assert.ok(works[key], "the brief names a key this test cannot press: " + key);
      assert.equal(works[key](), true, key + " does what the brief says");
      assert.ok(d.retry(), "back to round 1");
    }
  } finally { loading.hidden = loadHidden; }
  assert.deepEqual(named.sort(), ["Enter", "Escape", "b", "r", "s"]);
});

test("#14838 a pad alone answers a round, presses NEXT ROUND and retries a failed one", () => {
  const { V, S, g } = d, p = vmPad(g);
  try {
    p.arm();
    assert.equal(p.label(), "BOX");
    p.press(1);
    assert.equal(V.state().phase, "decide", "B does nothing: this panel has no way out");
    p.press(15);
    assert.equal(p.label(), "STAY OUT");
    p.press(0);
    assert.deepEqual([V.state().phase, V.state().picks[0]], ["running", "stay"]);
    V.drain();
    p.arm(); p.press(0);
    assert.deepEqual([V.state().phase, V.state().round], ["decide", 1], "A pressed NEXT ROUND");
    S.panel({ title: "FAILED", lines: [], buttons: [{ label: "RETRY", key: "r", side: "left", run: () => d.retry() }, { label: "QUIT", key: "q", side: "right", run() {} }] });
    p.arm(); p.press(0);
    assert.deepEqual([V.state().phase, V.state().round], ["decide", 0], "A pressed RETRY");
  } finally { p.close(); }
  assert.ok(d.retry(), "back to round 1");
});

test("three calls: every right call is the faster branch, round 2 is BOX, gold saved in learnMedals.v1", () => {
  const picks = refs.rounds.map((x) => x.best);
  first = d.play(picks);
  assert.ok(first, "the host shows a result");
  assert.equal(first.rounds.length, 3);
  first.rounds.forEach((x, k) => {
    assert.equal(x.best, refs.rounds[k].best, "round " + (k + 1) + " (" + x.id + ") right call moved: " + JSON.stringify(x));
    assert.equal(x.best, x.box <= x.stay ? "box" : "stay");
    assert.equal(x.lost, 0);
    assert.ok(Number.isFinite(x.box) && Number.isFinite(x.stay) && x.box > 60 && x.stay > 60, "measured race times");
  });
  const due = first.rounds[1];
  assert.equal(due.id, "due");
  assert.ok(due.box < due.stay, "a stop due anyway: boxing under the VSC wins (" + due.box + " vs " + due.stay + ")");
  assert.ok(first.rounds[0].stay < first.rounds[0].box, "a fresh set near the flag: staying out wins");
  assert.equal(first.value, 3);
  assert.equal(first.medal, "gold");
  assert.deepEqual(medalLine().split(" · ").slice(0, 2), ["GOLD", "3 of 3"], "a count has no decimals (#14492 R12)");
  const saved = d.G.store.get("learnMedals.v1", {})["vsc|classic"];
  assert.ok(saved && saved.medal === "gold" && saved.best === 3, "learnMedals.v1 row: " + JSON.stringify(saved));
  assert.equal(d.G.cautionInfo().level, 0, "no VSC is left flying between rounds");
});

test("RETRY replays the same rounds byte-identically; a wrong call costs exactly the gap", () => {
  assert.ok(d.retry(), "RETRY");
  assert.equal(d.V.state().phase, "decide");
  assert.equal(d.V.state().round, 0);
  const wrong = refs.rounds.map((x) => (x.best === "box" ? "stay" : "box"));
  const again = d.play(wrong);
  assert.deepEqual(times(again), times(first), "the branch times differ between two runs");
  again.rounds.forEach((x) => assert.ok(Math.abs(x.lost - Math.abs(x.box - x.stay)) <= 0.011, JSON.stringify(x)));
  assert.equal(again.value, 0);
  assert.equal(again.medal, null);
  assert.equal(medalLine(), "NO MEDAL · 0 of 3 · best 3 of 3", "nor does its best");
  assert.equal(d.G.store.get("learnMedals.v1", {})["vsc|classic"].medal, "gold", "a worse run keeps the best medal");
});

test("score() and the medal tiers are pure", () => {
  const r = (pick, best, box, stay) => ({ id: "x", pick, best, box, stay, lost: pick === best ? 0 : Math.abs(box - stay), right: pick === best });
  const s = d.V.score([r("box", "box", 10, 20), r("stay", "box", 10, 10.3), r("stay", "stay", 30, 20)]);
  assert.equal(s.value, 2);
  assert.equal(s.better, "high");
  assert.ok(s.metrics.length <= 6);
  assert.equal(/marginal/.test(s.metrics[1][1]), true);
  assert.deepEqual({ ...d.V.MEDALS }, { bronze: 1, silver: 2, gold: 3, goldClean: false });
  assert.deepEqual(refs.tiers, { bronze: 1, silver: 2, gold: 3 });
});

test("callOf: a tie names no faster side and either pick is right; otherwise only the faster pick (#8330 row 9)", () => {
  const C = d.V.callOf;
  for (const pick of ["box", "stay"]) {
    const t = C(pick, 100, 100);
    assert.deepEqual({ ...t }, { best: null, tie: true, lost: 0, right: true }, pick);
  }
  assert.deepEqual({ ...C("stay", 100, 100.5) }, { best: "box", tie: false, lost: 0.5, right: false });
  assert.deepEqual({ ...C("box", 100, 100.5) }, { best: "box", tie: false, lost: 0, right: true });
  assert.equal(C("stay", 101, 100).best, "stay");
  const s = d.V.score([{ id: "x", pick: "stay", best: null, box: 10, stay: 10, lost: 0, right: true }]);
  assert.equal(s.metrics[0][1], "STAY ✓ · tie");
});

// #12614 row 1: next() ran startRound bare; a throw on round 2 left the old result panel up and no failure card.
test("NEXT ROUND into a round that cannot start shows the failure card, and RETRY recovers", () => {
  const { G, V } = d;
  assert.ok(d.retry(), "RETRY");
  assert.ok(V.choose("box"));
  assert.equal(V.drain().phase, "result");
  const pits = G.pits, lossS = pits.lossS;
  pits.lossS = () => { throw new Error("planted round-2 failure"); };
  try { assert.equal(V.next(), true, "NEXT ROUND does not throw"); } finally { pits.lossS = lossS; }
  assert.equal(V.state().phase, "failed");
  assert.match(d.S.shown() || "", /COULD NOT RUN[^]*Could not start round 2: planted round-2 failure/);
  assert.ok(d.retry(), "RETRY from the failure card");
  assert.equal(V.state().phase, "decide");
  assert.equal(V.state().round, 0);
});

test("a quit while a branch is half run still releases the hold, the freeze and the drill's settings", () => {
  const { G, g } = d;
  assert.ok(d.retry(), "RETRY");
  assert.equal(d.V.state().phase, "decide");
  assert.ok(d.V.choose("box"));
  d.V.slice(0);
  assert.equal(d.V.state().phase, "running");
  assert.equal(G.cautionInfo().level > 0 || G.headlessMode === true, true, "the branch is live mid-way (VSC raised or headless)");
  const end = g.apex.drillEnd();
  assert.equal(end.ok, true, JSON.stringify(end));
  assert.equal(G.frozen, false);
  assert.equal(G.headlessMode, false, "the branch handed the headless flag back");
  assert.equal(G.cautionInfo().level, 0);
  assert.equal(G.drills().active(), null);
  assert.equal(G.raceTyreWear, d.before.tyreWear, "stage()'s tyre wear is undone");
  assert.equal(G.store.get("tyreWear", null), d.before.tyreWear, "the saved tyre wear is unchanged at the end");
  assert.equal(d.V.state(), null);
});

test("after end(): no hold, no freeze, no card; other drills still run 1 lap", async () => {
  const { G, g } = d;
  assert.equal(G.state, "menu");
  assert.equal(G.frozen, false, "the race hold is released");
  assert.equal(G.cautionInfo().level, 0);
  assert.equal(d.V.state(), null);
  assert.equal(d.S.shown(), null, "the decision card is gone");
  const launched = await g.apex.drillLaunch("wake");
  assert.equal(launched.ok, true, JSON.stringify(launched));
  const up = await g.stepUntil(() => G.state === "race" || G.state === "count", { maxSteps: 900 });
  assert.ok(up.ok);
  assert.equal(G.lapsTarget, 1, "a drill without setup.laps still runs one lap");
  g.apex.drillEnd();
});

test("RETRY after a failed DrillFork load loads again and reaches round 1 (#11663 H1)", async () => {
  const f = await vscDrill({ failLoadOnce: true });
  try {
    assert.equal(f.V.state().phase, "failed");
    assert.ok(f.retry(), "RETRY from the failure card");
    assert.ok(await f.settle("decide"), "the second load reaches the decision card: " + JSON.stringify(f.V.state()));
    assert.equal(f.V.state().round, 0);
  } finally { f.close(); }
});
