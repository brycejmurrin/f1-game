// Stewards report (#13575): journal → steward rows, empty report, season clean tally, host classification summaries.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const src = readFileSync(new URL("../../js/race/stewards-report.js", import.meta.url), "utf8");
const ctx = vm.createContext({});
vm.runInContext(src, ctx);
const { stewardRows, driverSummary } = vm.runInContext("StewardsReport", ctx);

test("stewardRows maps journal entries to lap, location, rule and outcome", () => {
  const rows = stewardRows([
    { kind: "limits", lap: 0, sector: 1, text: "Track-limits warning 2" },
    { kind: "penalty", lap: 3, sector: 0, text: "+5s time penalty" },
    { kind: "practice", lap: 1, text: "ignored" },
  ]);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].lap, 1);
  assert.equal(rows[0].location, "Sector 2");
  assert.equal(rows[0].rule, "Track limits");
  assert.equal(rows[0].outcome, "Warning 2");
  assert.equal(rows[1].lap, 3);
  assert.equal(rows[1].location, "Sector 1");
  assert.equal(rows[1].rule, "Time penalty");
  assert.equal(rows[1].outcome, "+5s time penalty");
});

test("stewardRows on an empty journal is empty", () => {
  assert.equal(stewardRows([]).length, 0);
  assert.equal(stewardRows(null).length, 0);
});

test("driverSummary uses host classification fields for friend results", () => {
  const host = { cuts: 2, penalty: 10, penaltyWhy: "track-limits", retired: false };
  const hostLines = driverSummary(host);
  assert.equal(hostLines.length, 2);
  assert.equal(hostLines[0], "Track limits ×2");
  assert.equal(hostLines[1], "+10s — track-limits");
  const guestLocal = { cuts: 0, penalty: 0 };
  assert.deepEqual(Array.from(driverSummary(guestLocal, "engine")), ["engine"]);
  assert.equal(driverSummary({}).length, 0);
});

test("driverSummary includes a DSQ line when car.dsq is set (#14894)", () => {
  const lines = driverSummary({ cuts: 0, penalty: 0, dsq: "one dry compound" });
  assert.equal(lines.length, 1);
  assert.equal(lines[0], "DSQ — one dry compound");
  const mixed = driverSummary({ cuts: 1, penalty: 5, penaltyWhy: "track limits", dsq: "one dry compound" });
  assert.equal(mixed.length, 3);
  assert.equal(mixed[0], "Track limits ×1");
  assert.equal(mixed[1], "+5s — track limits");
  assert.equal(mixed[2], "DSQ — one dry compound");
});