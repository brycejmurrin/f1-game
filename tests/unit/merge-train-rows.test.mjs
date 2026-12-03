// merge-train throughput rows from the CI and process review (PR #8353, rows 3-6).
import { test } from "node:test";
import assert from "node:assert/strict";
import { carRowsOnly, carRefusalsOf, trainDisposition, CAR_GATE_ROWS } from "../../tools/ci/merge-train.mjs";

const sha = (c) => c.repeat(40);
const pull = (h, o = {}) => ({ state: "open", head: { sha: h }, labels: [{ name: "land" }], ...o });
const okRows = () => Object.fromEntries(["open", "hold", "plan", "ci", "config", "raise"].map((k) => [k, { ok: true, evidence: "" }]));

test("row 6: carRowsOnly reads a refusal of the car rows alone", () => {
  assert.deepEqual([...CAR_GATE_ROWS], ["config", "raise"]);
  const line = (rows) => `= merge-gate refused — ${rows} pr=#9 sha=${sha("a")} tip=${sha("b")}`;
  assert.equal(carRowsOnly(line("open=ok hold=ok plan=ok ci=ok base=ok config=FAIL raise=FAIL gen=ok ratchets=ok retest=ok")), true);
  assert.equal(carRowsOnly(line("open=ok config=FAIL raise=ok gen=ok")), true);
  assert.equal(carRowsOnly(line("config=FAIL raise=FAIL ratchets=FAIL")), false, "a fold red is the train's");
  assert.equal(carRowsOnly(line("config=FAIL retest=WAIT")), false);
  assert.equal(carRowsOnly(line("config=ok raise=FAIL")), false, "raise alone is not the car read");
  assert.equal(carRowsOnly("= merge-gate waiting — config=FAIL"), false);
  assert.equal(carRowsOnly(""), false);
});

test("row 6: one car's own refusal closes the train stale (no bisect); no named car keeps it red", () => {
  const m = { base: sha("a"), cars: [{ pr: 5, head: sha("b") }, { pr: 7, head: sha("c") }] };
  const cars = new Map([[5, pull(sha("b"))], [7, pull(sha("c"))]]);
  const why = "= merge-gate refused — open=ok config=FAIL raise=FAIL gen=ok ratchets=ok retest=ok pr=#90";
  const d = trainDisposition({ manifest: m, cars, ciConclusion: "success", gate: "failure", gateWhy: why, carRefusals: [{ pr: 7, why: "plan: open item" }] });
  assert.equal(d.close, true);
  assert.equal(d.outcome, "stale");
  assert.deepEqual(d.carRefused, [{ pr: 7, why: "plan: open item" }]);
  assert.equal(d.why, "only the car rows refused: #7 (plan: open item); no bisect, the rest ride the next fold onto the tip and that car waits until its own rows pass");
  assert.equal(trainDisposition({ manifest: m, cars, ciConclusion: "success", gate: "failure", gateWhy: why, carRefusals: [] }).outcome, "red", "a purity refusal no car repeats stays red");
  const fold = "= merge-gate refused — config=FAIL raise=FAIL ratchets=FAIL";
  assert.equal(trainDisposition({ manifest: m, cars, ciConclusion: "success", gate: "failure", gateWhy: fold, carRefusals: [{ pr: 7, why: "x" }] }).outcome, "red", "a fold row also refused: the train's red");
});

test("row 6: carRefusalsOf names only cars whose own rows refuse at the train's head", () => {
  const m = { base: sha("a"), cars: [{ pr: 5, head: sha("b") }, { pr: 7, head: sha("c") }, { pr: 8, head: sha("d") }, { pr: 9, head: sha("e") }] };
  const cars = new Map([[5, pull(sha("b"))], [7, pull(sha("c"))], [8, pull(sha("f"))], [9, pull(sha("e"))]]);
  const asked = [];
  const gateOf = (pr, head) => {
    asked.push(pr);
    if (pr === 9) return { error: "HTTP 502" };
    const rows = okRows();
    if (pr === 7) rows.plan = { ok: false, evidence: "open item: watch train #8313" };
    return { head, rows };
  };
  assert.deepEqual(carRefusalsOf({ manifest: m, cars, gateOf }), [{ pr: 7, why: "plan: open item: watch train #8313" }]);
  assert.deepEqual(asked, [5, 7, 9], "a moved car (#8) is not read; an unreadable verdict (#9) names no car");
});
