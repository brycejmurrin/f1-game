/* penalty-ledger.test.mjs — SportingRegs.addPenalty, the one writer of `c.penalty` (#7930 member 3, #7506 phase 3,
 * D2): the sum, the reason list, the kinds, and a text census that no `.penalty +=` / `penalty = (… penalty …) +`
 * write lives outside the ledger. The seconds, reasons and classified clock per source are pinned by
 * penalty-sources-vm.test.mjs.
 * Run: node --test tests/unit/penalty-ledger.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const REL = "js/race/sporting-regs.js";
const ctx = vm.createContext({});
vm.runInContext(readFileSync(join(ROOT, REL), "utf8").replace(/^const SportingRegs\b/m, "var SportingRegs"), ctx, { filename: absSrc(REL) });
const SR = vm.runInContext("SportingRegs", ctx);

test("addPenalty adds seconds to the sum and returns the new total", () => {
  const c = { penalty: 0, penaltyWhy: null };
  assert.equal(SR.addPenalty(c, "track-limits", 5, "track limits"), 5);
  assert.equal(SR.addPenalty(c, "caution-pass", 10, "overtaking under caution"), 15);
  assert.equal(c.penalty, 15);
});

test("a stub car without the field cannot NaN the total", () => {
  const c = {};
  SR.addPenalty(c, "false-start", SR.JUMP_START_PEN_S, SR.JUMP_START_WHY);
  assert.equal(c.penalty, 5);
  assert.equal(c.penaltyWhy, "false start");
});

test("reasons accumulate once each, in order", () => {
  const c = { penalty: 0, penaltyWhy: null };
  SR.addPenalty(c, "track-limits", 5, "track limits");
  SR.addPenalty(c, "track-limits", 5, "track limits");
  SR.addPenalty(c, "blue-flags", 5, "ignoring blue flags");
  assert.equal(c.penalty, 15);
  assert.equal(c.penaltyWhy, "track limits; ignoring blue flags");
});

test("a false start is listed once per start: a red-flag re-grid can earn a second", () => {
  const c = { penalty: 0, penaltyWhy: null };
  SR.addPenalty(c, "false-start", 5, "false start");
  SR.addPenalty(c, "false-start", 5, "false start");
  assert.equal(c.penaltyWhy, "false start; false start");
});

test("an unknown kind throws; every kind is named", () => {
  assert.throws(() => SR.addPenalty({ penalty: 0 }, "speeding", 5, "x"), /addPenalty: speeding/);
  assert.deepEqual([...SR.PENALTY_KINDS], ["track-limits", "caution-pass", "blue-flags", "false-start", "suspended-race"]);
});

test("the track-limits price and strike count are the ledger's constants", () => {
  assert.equal(SR.TRACK_LIMITS_PEN_S, 5);
  assert.equal(SR.TRACK_LIMITS_STRIKES, 4);
});

// Writes that ADD to c.penalty outside the ledger. Resets (`= 0`) and restores (`= e.p`) are not additions.
// PENDING names the writers still outside, each with why; the list only shrinks.
const PENDING = new Map([]);
function* jsFiles(dir) {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) { if (n !== "vendor" && n !== "three") yield* jsFiles(p); }
    else if (n.endsWith(".js")) yield p;
  }
}
test("no penalty addition outside the ledger (census, shrink-only)", () => {
  const ADD = /\.penalty\s*\+=|\.penalty\s*=\s*\(?[^;\n]*\.penalty\b[^;\n]*\+/g;
  const found = new Map();
  for (const f of jsFiles(join(ROOT, "js"))) {
    const rel = relative(ROOT, f).split("\\").join("/");
    const n = (readFileSync(f, "utf8").match(ADD) || []).length;
    if (n) found.set(rel, n);
  }
  const ledger = found.get(REL) || 0;
  found.delete(REL);
  assert.equal(ledger, 1, "addPenalty is the one write in sporting-regs.js");
  assert.deepEqual(Object.fromEntries(found), Object.fromEntries(PENDING));
});
