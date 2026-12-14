/* recordWeek prunes weekly.v1 by WEEKS (HISTORY_WEEKS = 60), not HISTORY_DAYS (#9437). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { fnSource } from "../helpers/fn-source.mjs";

const src = readFileSync(join(ROOT, "js/race/daily-challenge.js"), "utf8");
const ctx = vm.createContext({ isObj: (v) => !!v && typeof v === "object" && !Array.isArray(v) });
vm.runInContext("const HISTORY_WEEKS = 60;\n" + ["function weekKey(", "function shiftWeek(", "function validLap(", "function recordLap(", "function recordWeek("]
  .map((decl) => fnSource(src, decl)).join("\n") +
  "\nthis.api = { weekKey, shiftWeek, recordWeek };", ctx,
  { filename: absSrc("js/race/daily-challenge.js") });
const { shiftWeek, recordWeek } = ctx.api;

test("HISTORY_WEEKS is declared as 60", () => {
  assert.match(src, /const HISTORY_WEEKS = 60;/);
  assert.match(src, /shiftWeek\(anchor, -HISTORY_WEEKS\)/);
});

test("recordWeek keeps rows 8, 10 and 59 weeks back and prunes 61", () => {
  const week = "2026-W49";
  const d = { days: {}, streak: { count: 0, last: null } };
  // A stored row NEWER than the recorded week pins the anchor to that week (recordWeek counts from the earlier of the two).
  d.days[shiftWeek(week, 1)] = { best: 90, laps: 1 };
  for (const n of [8, 10, 59, 61]) d.days[shiftWeek(week, -n)] = { best: 90, laps: 1 };
  recordWeek(d, week, 80, null);
  for (const n of [8, 10, 59]) assert.ok(d.days[shiftWeek(week, -n)], n + " weeks back survives");
  assert.equal(d.days[shiftWeek(week, -61)], undefined, "61 weeks back is pruned");
  assert.equal(d.days[week].best, 80);
});
