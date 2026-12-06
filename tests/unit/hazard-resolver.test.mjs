/* hazard-resolver.test.mjs — RaceControl.resolveHazards (#7930 m5h) is the one
 * ladder both hazard sources feed: debris picture and a stopped-car picture,
 * including a red that needs two source cars and a networked race that holds
 * a safety car. The tick calls this and does not re-spell it.
 * Run: node --test tests/unit/hazard-resolver.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

function load() {
  const ctx = vm.createContext({ Math, Object, Array, Number });
  seedLog(ctx);
  vm.runInContext(readFileSync(absSrc("js/race/race-control.js"), "utf8"), ctx, { filename: absSrc("js/race/race-control.js") });
  return vm.runInContext("RaceControl", ctx);
}

const EMPTY = { total: 0, redTotal: 0, sectors: [0, 0, 0], worst: { count: 0, sector: -1, frac: 0 } };

function debris(total, count, sector = 1, frac = 0.4, redTotal = total) {
  return { total, redTotal, sectors: [0, count, 0], worst: { count, sector, frac } };
}

function stop(level, sector, frac, cause, n) {
  return { level, sector, frac, cause, n };
}

test("resolveHazards folds debris and stopped cars into one record", () => {
  const RC = load();
  const L = RC.LEVEL;
  const rows = [
    ["debris-only green", EMPTY, null, false,
      { level: L.GREEN, sector: -1, frac: 0, cause: "", total: 0, fromStop: false }],
    ["debris-only yellow", debris(3, 3, 1, 0.4), null, false,
      { level: L.YELLOW, sector: 1, frac: 0.4, cause: "YELLOW", total: 3, fromStop: false }],
    ["debris-only VSC", debris(6, 2), null, false,
      { level: L.VSC, sector: -1, frac: 0, cause: "VSC", total: 6, fromStop: false }],
    ["debris-only safety car", debris(10, 2), null, false,
      { level: L.SC, sector: -1, frac: 0, cause: "SAFETY CAR", total: 10, fromStop: false }],
    ["debris-only red", debris(16, 2), null, false,
      { level: L.RED, sector: -1, frac: 0, cause: "RED FLAG", total: 16, fromStop: false }],
    ["stopped-only yellow", EMPTY, stop(L.YELLOW, 2, 0.2, "YELLOW", 1), false,
      { level: L.YELLOW, sector: 2, frac: 0.2, cause: "YELLOW", total: 1, fromStop: true }],
    ["stopped-only VSC", EMPTY, stop(L.VSC, -1, 0, "VSC", 2), false,
      { level: L.VSC, sector: -1, frac: 0, cause: "VSC", total: 2, fromStop: true }],
    ["both: a stop outranks a local yellow", debris(3, 3, 0, 0.1), stop(L.VSC, -1, 0, "VSC", 1), false,
      { level: L.VSC, sector: -1, frac: 0, cause: "VSC", total: 4, fromStop: true }],
    ["both: debris safety car holds over a stop VSC", debris(10, 4, 1, 0.5), stop(L.VSC, 1, 0.5, "VSC", 2), false,
      { level: L.SC, sector: -1, frac: 0, cause: "SAFETY CAR", total: 12, fromStop: false }],
    ["both: an equal VSC stays with debris", debris(6, 2, 1, 0.3), stop(L.VSC, 0, 0.9, "VSC", 1), false,
      { level: L.VSC, sector: -1, frac: 0, cause: "VSC", total: 7, fromStop: false }],
    ["RED needs two cars: a high total with redTotal withheld stays a safety car", debris(17, 4, 1, 0.2, 0), null, false,
      { level: L.SC, sector: -1, frac: 0, cause: "SAFETY CAR", total: 17, fromStop: false }],
    ["RED needs two cars: redTotal at the line is a red flag", debris(10, 2, 1, 0.2, 16), null, false,
      { level: L.RED, sector: -1, frac: 0, cause: "RED FLAG", total: 10, fromStop: false }],
    ["a missing redTotal falls back to total", { total: 16, sectors: [0, 2, 0], worst: { count: 2, sector: 1, frac: 0.4 } }, null, false,
      { level: L.RED, sector: -1, frac: 0, cause: "RED FLAG", total: 16, fromStop: false }],
    ["a networked race holds a safety car instead of red", debris(20, 3), null, true,
      { level: L.SC, sector: -1, frac: 0, cause: "SAFETY CAR", total: 20, fromStop: false }],
    ["a networked race below red is unchanged", debris(10, 2), null, true,
      { level: L.SC, sector: -1, frac: 0, cause: "SAFETY CAR", total: 10, fromStop: false }],
    ["a solo red stays red", debris(20, 3), null, false,
      { level: L.RED, sector: -1, frac: 0, cause: "RED FLAG", total: 20, fromStop: false }],
    ["both under a network: red debris plus a stop still holds a safety car", debris(16, 2), stop(L.YELLOW, 0, 0.1, "YELLOW", 1), true,
      { level: L.SC, sector: -1, frac: 0, cause: "SAFETY CAR", total: 17, fromStop: false }],
  ];
  const got = rows.map(([name, hz, pic, net]) => ({ name, ...RC.resolveHazards(hz, pic, net) }));
  const want = rows.map(([name, , , , exp]) => ({ name, ...exp }));
  assert.deepEqual(got, want);
});
