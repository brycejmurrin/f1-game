// train-size (#13308) — dynamic merge-train sizing: the per-car risk model, risk-budget packing (budget, floor,
// ceiling, boarding order kept), the stacked-train plan (depth, runner budget, rebuild above a red through
// merge-train's bisectAccept/bisectMode) and eject-and-continue (culprit out, green-group credit). Pure; under a second.
import test from "node:test";
import assert from "node:assert/strict";
import { PATH_CLASSES, pathClass, carClass, carRisk, hazard, fitStats, packTrain, stackPlan, stackRebuild, ejectRebuild,
  DEFAULT_STATS, DEFAULT_BUDGET, PACK_MIN, PACK_MAX, STACK_DEPTH_MAX, RISK_MIN, RISK_MAX } from "../../tools/ci/train-size.mjs";
import { PARALLEL, WAITING } from "../../tools/ci/merge-train.mjs";

const js = (pr, lines = 120) => ({ pr, files: ["js/render/gfx.js"], lines });
const prose = (pr, lines = 40) => ({ pr, files: ["docs/notes/MERGE-TRAIN-2026-11-18.md"], lines });

test("pathClass / carClass: the riskiest class any file falls in", () => {
  assert.equal(pathClass("js/render/gfx.js"), "js");
  assert.equal(pathClass("index.html"), "js");
  assert.equal(pathClass("tools/ci/merge-train.mjs"), "tools");
  assert.equal(pathClass(".github/workflows/land.yml"), "tools");
  assert.equal(pathClass("tests/unit/train-size.test.mjs"), "tests");
  assert.equal(pathClass("docs/DECISIONS.md"), "prose");
  assert.equal(pathClass("AGENTS.md"), "prose");
  assert.equal(pathClass("tests/data/ratchets.json"), "tests");
  assert.equal(carClass(["docs/DECISIONS.md", "tests/unit/train-size.test.mjs", "tools/ci/train-size.mjs"]), "tools");
  assert.equal(carClass(["docs/DECISIONS.md", "css/hud.css"]), "js");
  assert.equal(carClass([]), "other");
  assert.deepEqual(PATH_CLASSES, ["js", "tools", "tests", "other", "prose"]);
});

test("carRisk: class rate scaled by diff size, clamped", () => {
  const median = DEFAULT_STATS.medianLines;
  assert.equal(carRisk({ files: ["js/render/gfx.js"], lines: median }), DEFAULT_STATS.rate.js);
  assert.ok(carRisk({ files: ["js/render/gfx.js"], lines: median * 16 }) > carRisk({ files: ["js/render/gfx.js"], lines: median }));
  assert.ok(carRisk({ files: ["js/render/gfx.js"], lines: median * 1e6 }) <= DEFAULT_STATS.rate.js * 2 + 1e-12, "size scale caps at ×2");
  assert.ok(carRisk({ files: ["js/render/gfx.js"], lines: 1 }) >= DEFAULT_STATS.rate.js * 0.5 - 1e-12, "and floors at ×0.5");
  assert.ok(carRisk(prose(1)) < carRisk(js(2)), "prose is safer than js");
  assert.equal(carRisk({ class: "js", lines: median }, { rate: { js: 5 }, medianLines: median, sizeExp: 0 }), RISK_MAX);
  assert.equal(carRisk({ class: "prose", lines: median }, { rate: { prose: 0 }, medianLines: median, sizeExp: 0 }), RISK_MIN);
  assert.ok(Math.abs(hazard(0.5) - Math.log(2)) < 1e-12);
});

test("fitStats: measured rates shrink toward the prior by k pseudo-cars", () => {
  const cars = [...Array(90)].map((_, i) => ({ files: ["js/render/gfx.js"], lines: 100, bad: i < 18 })); // 18/90 = 0.2
  const s = fitStats(cars, { k: 10 });
  assert.equal(s.rate.js, +((18 + 10 * DEFAULT_STATS.rate.js) / 100).toFixed(4));
  assert.equal(s.rate.prose, DEFAULT_STATS.rate.prose, "an unmeasured class keeps its prior");
  assert.equal(s.medianLines, 100);
});

test("packTrain: fills to the budget in the order given, floor and ceiling hold", () => {
  const stats = { rate: { js: 0.2, prose: 0.01 }, medianLines: 100, sizeExp: 0 };
  const jsCars = [...Array(12)].map((_, i) => ({ pr: 100 + i, class: "js", lines: 100 }));
  const p = packTrain(jsCars, { budget: 1, stats });
  assert.equal(p.cars.length, 4, "hazard 0.223 each: four fit under 1.0");
  assert.deepEqual(p.cars.map((c) => c.pr), [100, 101, 102, 103]);
  assert.ok(p.pGreen > Math.exp(-1) - 1e-9);
  const proseCars = [...Array(40)].map((_, i) => ({ pr: 200 + i, class: "prose", lines: 100 }));
  assert.equal(packTrain(proseCars, { budget: 1, stats }).cars.length, PACK_MAX, "twenty prose cars ride together, no more");
  const heavy = [...Array(5)].map((_, i) => ({ pr: 300 + i, risk: 0.8 }));
  assert.equal(packTrain(heavy, { budget: 1, stats }).cars.length, PACK_MIN, "the floor boards two however risky");
  // Boarding order is kept: a light car behind a car that overflows does not jump it.
  const order = [{ pr: 1, risk: 0.3 }, { pr: 2, risk: 0.3 }, { pr: 3, risk: 0.5 }, { pr: 4, risk: 0.01 }];
  const o = packTrain(order, { budget: 1, stats });
  assert.deepEqual(o.cars.map((c) => c.pr), [1, 2]);
  assert.deepEqual(o.rest.map((c) => c.pr), [3, 4]);
  assert.deepEqual(packTrain([], {}).cars, []);
  assert.equal(packTrain([{ pr: 9, risk: 0.1 }], {}).cars.length, 1, "one car is a train when it is all there is");
  assert.equal(DEFAULT_BUDGET > 0, true);
});

test("stackPlan: depth, runner budget, onto chain, a red open train plans nothing", () => {
  const stats = { rate: { js: 0.2 }, medianLines: 100, sizeExp: 0 };
  const queue = [...Array(20)].map((_, i) => ({ pr: 10 + i, class: "js", lines: 100 }));
  const open = { pr: 900, cars: [{ pr: 10 }, { pr: 11 }], verdict: "running" };
  const s = stackPlan({ open, queue, depth: 2, runners: 4, budget: 1, stats });
  assert.equal(s.trains.length, 2);
  assert.equal(s.trains[0].onto, 900);
  assert.equal(s.trains[1].onto, -1, "the second sits on the first planned train");
  assert.deepEqual(s.trains[0].cars.map((c) => c.pr), [12, 13, 14, 15], "cars aboard the open train are not planned again");
  assert.deepEqual(s.trains[1].cars.map((c) => c.pr), [16, 17, 18, 19]);
  assert.equal(s.waiting[0].pr, 20);
  assert.equal(stackPlan({ open, queue, depth: 9, runners: 99, budget: 1, stats }).trains.length, STACK_DEPTH_MAX, "depth is capped");
  assert.equal(stackPlan({ open, queue, depth: 3, runners: 2, budget: 1, stats }).trains.length, 1, "the runner budget binds");
  assert.equal(stackPlan({ open, queue, runners: 1 }).why, "no room: 1 train runs in flight of a 1-run budget");
  const red = stackPlan({ open: { ...open, verdict: "red" }, queue });
  assert.deepEqual(red.trains, []);
  assert.equal(red.why, "the open train is red: rebuild it (eject or bisect) first");
  const tip = stackPlan({ open: null, queue, depth: 1, runners: 3, budget: 1, stats });
  assert.equal(tip.trains.length, 2, "with no open train the first goes onto the tip and one more stacks on it");
  assert.equal(tip.trains[0].onto, 0);
});

test("stackRebuild: trains above a red are rebuilt without the suspects (bisectAccept/bisectMode)", () => {
  const stack = [
    { pr: 500, cars: [{ pr: 1 }, { pr: 2 }] },
    { pr: 501, cars: [{ pr: 3 }, { pr: 4 }, { pr: 5 }, { pr: 6 }] }, // red
    { pr: 502, cars: [{ pr: 7 }, { pr: 8 }] },
    { pr: 503, cars: [{ pr: 9 }] },
  ];
  const r = stackRebuild({ stack, red: 1 });
  assert.equal(r.trains[0].onto, 500, "the first rebuilt train sits on the green train under the red one");
  assert.deepEqual(r.trains.flatMap((t) => t.cars.map((c) => c.pr)), [7, 8, 9]);
  assert.deepEqual(r.waiting, []);
  // A suspect that was stacked above (a mixed stack) is held back with merge-train's own refusal text.
  const mixed = [{ pr: 600, cars: [{ pr: 1 }, { pr: 2 }] }, { pr: 601, cars: [{ pr: 1 + 0 }, { pr: 3 }] }];
  const m = stackRebuild({ stack: [mixed[0], { pr: 601, cars: [{ pr: 2 }, { pr: 3 }] }], red: 0, suspects: new Set([2]) });
  assert.deepEqual(m.trains.map((t) => t.cars.map((c) => c.pr)), [[3]]);
  assert.equal(m.trains[0].onto, 0, "the red was the bottom train: the rebuild goes onto the tip");
  assert.equal(m.waiting.length, 1);
  assert.equal(m.waiting[0].pr, 2);
  assert.ok(m.waiting[0].why.startsWith(PARALLEL) || m.waiting[0].why.startsWith(WAITING), m.waiting[0].why);
  assert.deepEqual(stackRebuild({ stack: [], red: 0 }), { trains: [], waiting: [] });
});

test("ejectRebuild: exactly one culprit → same base, culprit out, untouched first-attempt greens credited", () => {
  const train = { pr: 13274, base: "a".repeat(40), cars: [{ pr: 13269 }, { pr: 13273 }, { pr: 13250 }] };
  const groupsOf = (pr) => ({ 13269: ["unit", "hud"], 13273: ["unit"], 13250: ["unit", "track"] })[pr];
  const e = ejectRebuild({ train, culprits: [13250], greenGroups: ["unit", "hud", "menus"], failedGroups: ["track"], groupsOf });
  assert.equal(e.eject, true);
  assert.equal(e.base, train.base);
  assert.equal(e.ejected, 13250);
  assert.deepEqual(e.cars.map((c) => c.pr), [13269, 13273]);
  assert.deepEqual(e.credit, ["hud", "menus"], "unit was routed by the culprit: it re-runs");
  assert.deepEqual(e.rerun, ["track", "unit"]);
  const retried = ejectRebuild({ train, culprits: [13250], greenGroups: ["unit", "hud"], groupsOf, firstAttempt: false });
  assert.deepEqual(retried.credit, [], "D-045: a green after a retry earns no credit");
  assert.equal(ejectRebuild({ train, culprits: [], groupsOf }).why, "no car red alone: bisect");
  assert.equal(ejectRebuild({ train, culprits: [13250, 13269], groupsOf }).why, "2 cars red alone: bisect");
  assert.equal(ejectRebuild({ train, culprits: [1], groupsOf }).why, "#1 did not ride train #13274");
  assert.equal(ejectRebuild({ train: { pr: 1, base: "b", cars: [{ pr: 7 }] }, culprits: [7] }).eject, false, "a lone culprit has nothing to continue");
});
