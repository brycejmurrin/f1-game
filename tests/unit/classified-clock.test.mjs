/* classified-clock.test.mjs — the classified clock (finishT + penalty) is
 * spelled once, in RaceControl.classifiedT (#7930 m4, #7506 phase 4).
 * Run: node --test tests/unit/classified-clock.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";

const ROOT = new URL("../../", import.meta.url).pathname;
function jsFiles(dir) {
  const out = [];
  for (const n of readdirSync(join(ROOT, dir))) {
    const p = join(dir, n);
    if (statSync(join(ROOT, p)).isDirectory()) { if (n !== "vendor") out.push(...jsFiles(p)); }
    else if (n.endsWith(".js")) out.push(p);
  }
  return out;
}

test("no reader outside RaceControl.classifiedT adds a penalty to a flag time", () => {
  const sum = /finishT\s*(?:\|\|\s*0\s*\)?\s*)?\+\s*\(?\s*[\w.]*penalty|fin(?:ish)?T\s*\+\s*\(?[\w.]*penalty/;
  const hits = [];
  for (const f of jsFiles("js")) {
    readFileSync(join(ROOT, f), "utf8").split("\n").forEach((line, i) => {
      const code = line.replace(/\/\/.*$/, "");
      if (sum.test(code)) hits.push(f + ":" + (i + 1) + "  " + line.trim());
    });
  }
  assert.deepEqual(hits, [], "spell the classified clock through RaceControl.classifiedT");
});

test("classifiedT: flag time plus penalty, an override flag time, a missing penalty", () => {
  const ctx = { console, window: {} };
  vm.createContext(ctx);
  vm.runInContext(readFileSync(join(ROOT, "js/race/race-control.js"), "utf8") + "\nthis.RaceControl = RaceControl;", ctx, { filename: absSrc("js/race/race-control.js") });
  const { classifiedT, finishOrder } = ctx.RaceControl;
  assert.equal(classifiedT({ finishT: 100, penalty: 5 }), 105);
  assert.equal(classifiedT({ finishT: 100 }), 100);
  assert.equal(classifiedT({ finishT: 0, penalty: 5 }, 90), 95);
  // finishOrder still ranks a missing clock last among same-lap finishers.
  const a = { lap: 4, finishT: null, penalty: 0 }, b = { lap: 4, finishT: 101, penalty: 5 }, c = { lap: 4, finishT: 104, penalty: 0 };
  assert.deepEqual([a, b, c].sort(finishOrder), [c, b, a]);
});
