/* retire-leaf.test.mjs — #7930 m8: one writer of a car's retirement fields.
 *
 * CarFields.retire(c, cause) / CarFields.unretire(c) (js/race/car-fields.js) are the leaf; the retirement writers
 * route through it. m8 pinned the leaf and the sites whose field set already matched it. m8b (#7930) routes the
 * leftovers: a no-trace park and a branch cull now also clear dnfAt, a classification finisher or DSQ and an
 * in-trace pose clear dnfWhy via unretire, and a hand-back of a car already out keeps dnfWhy (retire does not
 * clear it). This file pins (1) the leaf's writes in order, (2) each routed site's cause expression, and (3) that
 * no inline retirement triple or `.retired = true` survives outside the leaf.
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
import { ROOT } from "../helpers/root.mjs";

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
  ["js/race/real-replay.js", 'CarFields.retire(c, f.d && f.d.dnf ? "dnf" : null)', 1],   // trace ended: one path for playback and seeks (#14534)
  ["js/race/real-replay.js", 'CarFields.retire(c, f.d && f.d.dns ? "dns" : f.d && f.d.dnf ? "dnf" : null)', 1], // no-trace park (#7930 m8b)
  ["js/race/real-replay.js", 'CarFields.retire(c, !d || d.dns ? "dns" : "dnf")', 1], // published classification
  ["js/race/real-replay.js", "CarFields.unretire(c)", 3],                // in-trace pose, a finisher, a DSQ
  ["js/net/netplay.js", "CarFields.retire(fr.car, ret)", 1],             // host-reported retirement (was :746)
  ["js/net/netplay.js", "CarFields.retire(car, car.dnf)", 1],            // hand-back of a car already out
  ["js/net/netplay.js", "CarFields.unretire(car)", 1],                   // hand-back of a car still racing
  ["js/race/drill-fork.js", "CarFields.retire(c, c.dnf)", 1],            // branch cull keeps its dnf, drops dnfAt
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

// #7930 m8b routed the two writers m8 left out. A new `.retired = true` outside the leaf is drift.
test("no inline retired = true writer survives outside the leaf", () => {
  const RE = /\.retired = true\b/g;   // snapshot copies (`s.retired = !!c.retired`) are readers, not writers
  const found = {};
  for (const f of jsFiles("js")) {
    if (f === "js/race/car-fields.js" || f.startsWith("js/lighting/")) continue;   // lamp-bake's `_retire(b)` is a bake job
    const n = (src(f).match(RE) || []).length;
    if (n) found[f] = n;
  }
  assert.deepEqual(found, {});
});
