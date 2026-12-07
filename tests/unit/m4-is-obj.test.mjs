// @doc M4.isObj (#7878): the one object-record guard. Truth table pins the semantics of the 12 copies it replaced
// (non-null, non-array object; NOT a plain-object check), and a source scan keeps a 13th copy from coming back.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { withM4 } from "../helpers/mat4-vm.mjs";
import { ROOT } from "../helpers/root.mjs";
const M4 = vm.runInContext("M4", withM4({}));

class C { constructor() { this.a = 1; } }
const ROWS = [
  ["null", null, false], ["undefined", undefined, false], ["0", 0, false], ['""', "", false],
  ["false", false, false], ["NaN", NaN, false], ['"str"', "str", false], ["42", 42, false],
  ["Symbol()", Symbol("s"), false], ["10n", 10n, false], ["function", () => {}, false],
  ["[]", [], false], ["[1]", [1], false], ["Proxy([])", new Proxy([], {}), false],
  ["{}", {}, true], ["{a:1}", { a: 1 }, true], ["Object.create(null)", Object.create(null), true],
  ["class instance", new C(), true], ["frozen {}", Object.freeze({}), true], ["Date", new Date(0), true],
  ["Map", new Map(), true], ["RegExp", /x/, true], ["new Number(0)", new Number(0), true],
  ["Uint8Array", new Uint8Array(2), true],
];

test("M4.isObj truth table: a non-null, non-array object (class instances, Date, Map pass)", () => {
  assert.equal(typeof M4.isObj, "function");
  for (const [label, v, want] of ROWS) assert.equal(M4.isObj(v), want, label);
});

test("M4.isNum (#7114): finite-number predicate matches camera fin/num inlines", () => {
  const fin = (v) => typeof v === "number" && isFinite(v);
  for (const [v, want] of [
    [NaN, false], [Infinity, false], [-Infinity, false], [0, true], [-0, true], [1.5, true],
    ["1", false], [null, false], [undefined, false],
  ]) {
    assert.equal(M4.isNum(v), want, JSON.stringify(v));
    assert.equal(M4.isNum(v), fin(v));
  }
});

test("no js/ file outside mat4.js defines its own isObj-style predicate", () => {
  const COPY = /(?:const|let|var|function)\s+\w+\s*(?:=\s*\(?\s*(\w+)\s*\)?\s*=>|\(\s*(\w+)\s*\)\s*\{\s*return)\s*(?:!!\s*\1\2|\1\2\s*!==?\s*null)\s*&&\s*typeof\s+\1\2\s*===?\s*["']object["']\s*&&\s*!\s*Array\.isArray\(\s*\1\2\s*\)\s*[;}]/;
  // The CONTROLLER page (controller.html) boots without js/core/mat4.js, so its two copies stay until that roster
  // gains M4. A longer predicate (extra clauses, e.g. restore-points' __proto__ guard) is a different concept.
  const ALLOW = new Set(["js/input/controller-profiles.js", "js/input/pedal-travel.js"]);
  const hits = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (e.name !== "vendor") walk(p); continue; }
      if (!e.name.endsWith(".js")) continue;
      const rel = path.relative(ROOT, p).split(path.sep).join("/");
      if (rel === "js/core/mat4.js" || ALLOW.has(rel)) continue;
      if (COPY.test(fs.readFileSync(p, "utf8"))) hits.push(rel);
    }
  };
  walk(path.join(ROOT, "js"));
  assert.deepEqual(hits, [], "bind `const isObj = M4.isObj;` instead of a local copy");
});
