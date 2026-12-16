/* steer-tuning-lock.test.mjs — shipped STEER LOCK slider mapping (notch 7 = NORMAL)
 * and TOUCH SENSITIVITY (notch 5 = the shipped 0.12 drag range). */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ROOT } from "../helpers/root.mjs";

const SRC = fs.readFileSync(path.join(ROOT, "js/input/steer-tuning.js"), "utf8");

/** The REAL slider maps, cut out of the source (brace-balanced) and evaluated. */
function extractFn(name) {
  const at = SRC.indexOf(`function ${name}(`);
  assert.ok(at >= 0, `${name} not found in steer-tuning.js`);
  let depth = 0, i = SRC.indexOf("{", at);
  for (; i < SRC.length; i++) {
    if (SRC[i] === "{") depth++;
    else if (SRC[i] === "}" && --depth === 0) break;
  }
  return new Function(`${SRC.slice(at, i + 1)}; return ${name};`)();
}

test("lockFromSlider (the real one): notch 7 is 0.35 rad (NORMAL / STANDARD steerLock)", () => {
  const lockFromSlider = extractFn("lockFromSlider");
  assert.ok(Math.abs(lockFromSlider(7) - 0.35) < 1e-9, `notch 7 = ${lockFromSlider(7)} rad`);
  assert.ok(Math.abs(lockFromSlider(5) - 0.293333) < 0.001, "notch 5 ~0.293");
  assert.ok(Math.abs(lockFromSlider(1) - 0.18) < 1e-9, "notch 1 = 0.18");
  assert.ok(Math.abs(lockFromSlider(10) - 0.435) < 1e-9, "notch 10 = 0.435");
});

test("touchRangeFromSlider: notch 5 is input.js TOUCH_RANGE_FRAC 0.12, ends 0.24 / 0.06, monotonic", () => {
  const f = extractFn("touchRangeFromSlider");
  const inputSrc = fs.readFileSync(path.join(ROOT, "js/input/input.js"), "utf8");
  const shipped = Number(/const TOUCH_RANGE_FRAC = ([\d.]+);/.exec(inputSrc)?.[1]);
  assert.equal(shipped, 0.12, "input.js TOUCH_RANGE_FRAC");
  assert.ok(Math.abs(f(5) - shipped) < 1e-12, `notch 5 = ${f(5)}, want ${shipped} (the default must be a no-op)`);
  assert.ok(Math.abs(f(1) - 0.24) < 1e-12, `notch 1 = ${f(1)}`);
  assert.ok(Math.abs(f(10) - 0.06) < 1e-12, `notch 10 = ${f(10)}`);
  for (let v = 1; v < 10; v++) assert.ok(f(v + 1) < f(v), `not decreasing at notch ${v}: ${f(v)} -> ${f(v + 1)}`);
});

// #5900: apex26.tiltDeg reached the ADVANCED fold's innerHTML as stored text (clamp passes a string
// through). The fold painter escapes its labels; a stored string is coerced to a number first.
test("the fold summary escapes its labels, so a stored tiltDeg string never becomes markup", async () => {
  const vm = await import("node:vm");
  const ctx = vm.createContext({ WeakMap, String });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/ui/dom.js"), "utf8") + ";this.Dom=Dom;", ctx,
    { filename: path.join(ROOT, "js/ui/dom.js") });
  const target = { innerHTML: "" };
  ctx.Dom.paintFold(target, [["k", "FEEL"], ["val", "TILT <img src=x onerror=alert(1)>"]]);
  assert.equal(target.innerHTML, '<span data-fold="k">FEEL</span><span data-fold="sep"> · </span>'
    + '<span data-fold="val">TILT &#60;img src=x onerror=alert(1)&#62;</span>');
});

// #6620 row 4: a non-numeric stored slider value (a hand-edited apex26.* key) read through
// numStore falls back to the knob's default instead of walking through clamp to a NaN car state.
/** The REAL numStore line, cut out of the source and evaluated over a fake store. */
function storedNumWith(stored) {
  const line = SRC.split("\n").find((l) => l.startsWith("const numStore = "));
  assert.ok(line, "numStore not found in steer-tuning.js");
  const store = { get: (k, d) => (k in stored ? stored[k] : d) };
  const numStore = new Function("store", `${line} return numStore;`)(store);
  return (k, d) => numStore.get(k, d);
}

test("numStore.get: a finite number is returned untouched", () => {
  const n = storedNumWith({ a: 7, b: 0, c: -3.5 });
  assert.equal(n("a", 1), 7);
  assert.equal(n("b", 1), 0);
  assert.equal(n("c", 1), -3.5);
  assert.equal(n("absent", 6), 6, "an absent key gets its default");
});

test("numStore.get: a string, NaN, Infinity, null, object or boolean falls back to the default", () => {
  const n = storedNumWith({ s: "x", d: "5", nan: NaN, inf: Infinity, nul: null, o: {}, arr: [3], t: true });
  for (const k of ["s", "d", "nan", "inf", "nul", "o", "arr", "t"]) assert.equal(n(k, 4), 4, k);
});

test("every slider read in applySteerTuning goes through numStore, not a raw store.get", () => {
  const at = SRC.indexOf("function applySteerTuning(");
  const body = SRC.slice(at, SRC.indexOf("\n}\n", at));
  assert.doesNotMatch(body, /clamp\(store\.get\(/, "a raw store.get inside clamp lets a string through");
});

// #10473: a numeric-string steerSchema stamp ("5") is that schema, not v1, so it keeps the player's values.
// Any other non-integer stamp still runs the ladder from v1 (the #10226 pin in steer-presets.test.mjs).
/** The REAL migrateSteerStore, cut out of the source and run over a fake store and a spy ladder. */
function migrateWith(stamp) {
  const at = SRC.indexOf("function migrateSteerStore(");
  assert.ok(at >= 0, "migrateSteerStore not found in steer-tuning.js");
  let depth = 0, i = SRC.indexOf("{", at);
  for (; i < SRC.length; i++) {
    if (SRC[i] === "{") depth++;
    else if (SRC[i] === "}" && --depth === 0) break;
  }
  const STEER_SCHEMA = Number(SRC.match(/const STEER_SCHEMA = (\d+);/)[1]);
  const disk = { steerSchema: stamp };
  const store = { get: (k, d) => (k in disk ? disk[k] : d), set: (k, v) => { disk[k] = v; } };
  const ran = [];
  const ladder = Array.from({ length: STEER_SCHEMA - 1 }, (_, n) => ({ to: n + 2, apply: () => ran.push(n + 2) }));
  new Function("store", "STEER_SCHEMA", "STEER_MIGRATIONS", `${stampSrc()}${SRC.slice(at, i + 1)}; migrateSteerStore();`)(store, STEER_SCHEMA, ladder);
  return { ran, stamp: disk.steerSchema, STEER_SCHEMA };
}
/** The stamp reader boot and migrateValues share (#10500); empty while neither has one. */
function stampSrc() {
  const m = SRC.match(/^const numericStamp = .*$/m);
  return m ? m[0] + "\n" : "";
}
/** The REAL migrateValues over a spy ladder: which steps a FILE stamp runs. */
function migrateFile(stamp) {
  const at = SRC.indexOf("function migrateValues(");
  assert.ok(at >= 0, "migrateValues not found in steer-tuning.js");
  const end = SRC.indexOf("\n}\n", at) + 2;
  const STEER_SCHEMA = Number(SRC.match(/const STEER_SCHEMA = (\d+);/)[1]);
  const ran = [];
  const ladder = Array.from({ length: STEER_SCHEMA - 1 }, (_, n) => ({ to: n + 2, apply: () => ran.push(n + 2) }));
  new Function("STEER_SCHEMA", "STEER_MIGRATIONS", `${stampSrc()}${SRC.slice(at, end)}; migrateValues(${JSON.stringify(stamp)}, { pace: 3 });`)(STEER_SCHEMA, ladder);
  return ran;
}

test("a numeric-string steerSchema stamp runs only the steps past it and restamps (#10473)", () => {
  const cur = migrateWith(5).STEER_SCHEMA;
  const asStr = migrateWith(String(cur));
  assert.deepEqual(asStr.ran, [], `"${cur}" is current: no step runs, values kept`);
  assert.equal(asStr.stamp, String(cur), "a current stamp is left as it is");
  const older = migrateWith(" " + (cur - 1) + " ");
  assert.deepEqual(older.ran, [cur], "an older numeric string runs only the steps past it");
  assert.equal(older.stamp, cur);
  for (const bad of ["x", "5.5", NaN, 2.5]) assert.equal(migrateWith(bad).ran[0], 2, `${String(bad)} still runs from v1 (#10226)`);
});

test("LOAD SETTINGS reads a numeric-string stamp as boot does (#10500)", () => {
  const cur = migrateWith(5).STEER_SCHEMA;
  for (const stamp of [cur - 2, String(cur - 2), ` ${cur - 2} `]) {
    assert.deepEqual(migrateFile(stamp), migrateWith(stamp).ran, `file and boot agree on ${JSON.stringify(stamp)}`);
  }
  assert.deepEqual(migrateFile(String(cur)), [], "a current string stamp keeps the file's values");
  assert.deepEqual(migrateFile("x"), [], "a non-numeric file stamp is still left alone");
});

test("LOAD SETTINGS reads an absent steerSchema stamp as v1, as boot does (#12633)", () => {
  const cur = migrateWith(5).STEER_SCHEMA;
  const ladder = Array.from({ length: cur - 1 }, (_, n) => n + 2);
  assert.deepEqual(migrateFile(undefined), ladder, "a file with no stamp runs the whole ladder");
  assert.deepEqual(migrateFile(undefined), migrateWith(undefined).ran, "file and boot agree on a missing stamp");
});
