/* retire-leaf.test.mjs — #7930 m8: one writer of a car's retirement fields.
 *
 * CarFields.retire(c, cause) / CarFields.unretire(c) (js/race/car-fields.js) are the leaf; the retirement writers
 * route through it. The carve was behaviour-neutral: each site writes the same fields with the same values as on the
 * tip it was cut from (c8eca723), so this file pins (1) the leaf's writes in order, (2) each routed site's cause
 * expression, and (3) that no inline retirement triple survives outside the leaf.
 *
 * Run: node --test tests/unit/retire-leaf.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { GAME_REL } from "../helpers/game-source.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const ROOT = new URL("../../", import.meta.url).pathname;
const src = (rel) => readFileSync(path.join(ROOT, rel), "utf8");
const CarFields = vm.runInContext(src("js/race/car-fields.js") + ";CarFields", vm.createContext({}), { filename: absSrc("js/race/car-fields.js") });

/** A car that records every store, in order. */
function recorder(init) {
  const writes = [];
  const car = new Proxy({ ...init }, { set(t, k, v) { writes.push([k, v]); t[k] = v; return true; } });
  return { car, writes };
}

test("retire writes retired, dnf and dnfAt — in that order — and nothing else", () => {
  const { car, writes } = recorder({ retired: false, dnf: null, dnfAt: 0.62, dnfWhy: "engine", speed: 40 });
  assert.equal(CarFields.retire(car, "engine"), car);
  assert.deepEqual(writes, [["retired", true], ["dnf", "engine"], ["dnfAt", null]]);
  assert.equal(car.dnfWhy, "engine", "the drawn reason is not the leaf's to clear");
  assert.equal(car.speed, 40, "parking is the caller's side effect");
});

test("retire keeps a null or undefined cause as given (watch mode classifies a non-DNF as null; apex.js passes dnfWhy)", () => {
  for (const cause of [null, undefined, "dns", "dnf"]) {
    const { car, writes } = recorder({});
    CarFields.retire(car, cause);
    assert.deepEqual(writes, [["retired", true], ["dnf", cause], ["dnfAt", null]]);
  }
});

test("unretire is the Reliability.arm reset: retired, dnf, dnfAt, dnfWhy", () => {
  const { car, writes } = recorder({ retired: true, dnf: "gearbox", dnfAt: 0.4, dnfWhy: "gearbox" });
  assert.equal(CarFields.unretire(car), car);
  assert.deepEqual(writes, [["retired", false], ["dnf", null], ["dnfAt", null], ["dnfWhy", null]]);
});

// Each routed site and the cause it passed on the tip. One row per call; the count pins that no copy was missed.
const SITES = [
  [GAME_REL, 'CarFields.retire(c, c.dnfWhy || "mechanical")', 1],    // early-finish sweep (was :2988)
  [GAME_REL, 'CarFields.retire(c, reason || "mechanical")', 1],      // retireCar (was :6647)
  ["js/race/real-race.js", 'CarFields.retire(c, why || "accident")', 1], // parkCar (was :309)
  ["js/race/real-replay.js", 'CarFields.retire(c, f.d && f.d.dnf ? "dnf" : null)', 2],   // trace ended (was :629, :645)
  ["js/net/netplay.js", "CarFields.retire(fr.car, ret)", 1],             // host-reported retirement (was :746)
  ["js/agent/apex.js", "CarFields.retire(car, car.dnfWhy)", 1],          // simulated round (was :101)
  ["js/race/reliability.js", "CarFields.unretire(c)", 1],                // Reliability.arm (was :91)
];

test("each retirement writer routes through the leaf with its tip cause", () => {
  for (const [file, call, n] of SITES) {
    const count = src(file).split(call).length - 1;
    assert.equal(count, n, `${file}: expected ${n}× ${call}, found ${count}`);
  }
});

// real-replay's ended-trace park now clears dnfAt ahead of idle(c), which writes only speed and rpm: no read moved.

function jsFiles(dir) {
  const out = [];
  for (const name of readdirSync(path.join(ROOT, dir))) {
    const rel = dir + "/" + name;
    if (statSync(path.join(ROOT, rel)).isDirectory()) out.push(...jsFiles(rel));
    else if (name.endsWith(".js")) out.push(rel);
  }
  return out;
}

test("no inline retirement triple (retired = true … dnf = … dnfAt = null) survives outside the leaf", () => {
  const TRIPLE = /\.retired = true;\s*\w[\w.]*\.dnf = [^;]+;\s*\w[\w.]*\.dnfAt = null/;
  const hits = jsFiles("js").filter((f) => f !== "js/race/car-fields.js" && TRIPLE.test(src(f)));
  assert.deepEqual(hits, []);
});

// Writers the leaf does NOT cover, because they write a different field set on the tip; routing them would change
// behaviour. Listed so a future carve sees them, and pinned so a new inline writer is a decision, not drift.
const NOT_ROUTED = {
  // no-trace park: retired + dnf, but KEEPS dnfAt (real-race's drawn plan for a watched car)
  "js/race/real-replay.js": 1,   // (its published-classification restore sets retired from the script, not `= true`)
  "js/race/drill-fork.js": 1,    // a branch cull: retired only (no dnf, no plan change); the fork restores the world
};

test("the remaining inline retired = true writers are the known non-leaf ones", () => {
  const RE = /\.retired = true\b/g;   // snapshot copies (`s.retired = !!c.retired`) are readers, not writers
  const found = {};
  for (const f of jsFiles("js")) {
    if (f === "js/race/car-fields.js" || f.startsWith("js/lighting/")) continue;   // lamp-bake's `_retire(b)` is a bake job
    const n = (src(f).match(RE) || []).length;
    if (n) found[f] = n;
  }
  assert.deepEqual(found, NOT_ROUTED);
});
