// Characterization pin for the GLX uniform caches ufI / ufM4 / uf3 / uf4 / uf2
// (#9726 m1). It finds the ONE definition of each under js/render/glx/ and drives
// it with a recording fake `gl`, whichever shape it has: a closure over `gl`
// (loc, cache, key, …) or the shared form with `gl` first. The pin is written
// before the move and stays unchanged after it: compare, upload only on change,
// a falsy location returns without writing the cache, and the vector caches copy
// rather than retain the caller's (scratch) array. Only definitions that take a
// `cache` parameter count: post.js's composite pass keeps its own scalar-form
// uf3/uf4 closed over _compUf (loc, key, x, y, z), a different family.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const GLX = path.join(ROOT, "js/render/glx");
const NAMES = ["ufI", "ufM4", "uf3", "uf4", "uf2"];

function jsFiles(dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    if (fs.statSync(p).isDirectory()) jsFiles(p, out);
    else if (name.endsWith(".js")) out.push(p);
  }
  return out;
}

function sliceFunction(text, at) {
  let depth = 0;
  for (let i = text.indexOf("{", at); i < text.length; i++) {
    const c = text[i];
    if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return text.slice(at, i + 1);
  }
  throw new Error("unclosed function");
}

function defsOf(name) {
  const hits = [];
  for (const file of jsFiles(GLX)) {
    const text = fs.readFileSync(file, "utf8");
    const re = new RegExp(`function ${name}\\s*\\(([^)]*)\\)\\s*\\{`, "g");
    let m;
    while ((m = re.exec(text))) {
      if (!/\bcache\b/.test(m[1])) continue;
      const body = sliceFunction(text, m.index);
      // A one-line forwarder to the shared GLXPost copy is an alias, not a definition.
      if (/\bGLXPost\./.test(body)) continue;
      hits.push({
        file: path.relative(ROOT, file).split(path.sep).join("/"),
        params: m[1].split(",").map((s) => s.trim()).filter(Boolean),
        body,
      });
    }
  }
  return hits;
}

// (loc, cache, key, ...vals) over a recording gl, whatever the definition's shape.
function load(name) {
  const defs = defsOf(name);
  assert.equal(defs.length, 1, `${name}: exactly one cache-taking definition under js/render/glx/`);
  const def = defs[0];
  const calls = [];
  const rec = (fn) => (loc, ...a) => calls.push([fn, loc && loc.id, ...a.map((x) => (ArrayBuffer.isView(x) || Array.isArray(x) ? Array.from(x) : x))]);
  const gl = {
    uniform1i: rec("1i"), uniform2f: rec("2f"), uniform3fv: rec("3fv"),
    uniform4f: rec("4f"), uniformMatrix4fv: rec("m4"),
  };
  const ctx = vm.createContext({ gl, Float32Array });
  vm.runInContext(`${def.body}\nthis.fn = ${name};`, ctx, { filename: absSrc(def.file) });
  const fn = ctx.fn;
  const call = def.params[0] === "gl" ? (...a) => fn(gl, ...a) : (...a) => fn(...a);
  return { call, calls };
}

const L = { id: "L" };

test("ufI: same value uploads once, a change re-uploads, !loc writes nothing", () => {
  const { call, calls } = load("ufI");
  const c = Object.create(null);
  call(L, c, "k", 3); call(L, c, "k", 3); call(L, c, "k", 4);
  call(null, c, "j", 7); call(0, c, "j", 7);
  assert.equal("j" in c, false);
  call(L, c, "j", 7);
  assert.deepEqual(calls, [["1i", "L", 3], ["1i", "L", 4], ["1i", "L", 7]]);
});

test("uf2 / uf4: same value uploads once, a change re-uploads, !loc writes nothing", () => {
  const two = load("uf2");
  const c2 = Object.create(null);
  two.call(L, c2, "k", 1, 2); two.call(L, c2, "k", 1, 2); two.call(L, c2, "k", 1, 3);
  two.call(null, c2, "j", 5, 5);
  assert.equal("j" in c2, false);
  assert.deepEqual(two.calls, [["2f", "L", 1, 2], ["2f", "L", 1, 3]]);

  const four = load("uf4");
  const c4 = Object.create(null);
  four.call(L, c4, "k", 1, 2, 3, 4); four.call(L, c4, "k", 1, 2, 3, 4); four.call(L, c4, "k", 1, 2, 3, 5);
  four.call(null, c4, "j", 0, 0, 0, 0);
  assert.equal("j" in c4, false);
  assert.deepEqual(four.calls, [["4f", "L", 1, 2, 3, 4], ["4f", "L", 1, 2, 3, 5]]);
});

test("uf3: dedupes, copies a mutated scratch array, keeps float64 precision (0.12)", () => {
  const { call, calls } = load("uf3");
  const c = Object.create(null);
  const scratch = [0.12, 0.5, 1];
  call(L, c, "k", scratch);
  call(L, c, "k", scratch);           // same object, same values: skipped
  assert.notEqual(c.k, scratch);      // copy, not retain
  scratch[0] = 0.25;
  call(L, c, "k", scratch);           // same object mutated in place: uploads
  call(L, c, "k", [0.25, 0.5, 1]);    // equal values, other array: skipped
  call(null, c, "j", [1, 1, 1]);
  assert.equal("j" in c, false);
  assert.deepEqual(calls, [["3fv", "L", [0.12, 0.5, 1]], ["3fv", "L", [0.25, 0.5, 1]]]);
});

test("ufM4: dedupes, copies the Float32Array, a mutated scratch matrix re-uploads", () => {
  const { call, calls } = load("ufM4");
  const c = Object.create(null);
  const m = new Float32Array(16); m[0] = 1; m[15] = 1;
  call(L, c, "k", m);
  call(L, c, "k", m);
  assert.notEqual(c.k, m);
  assert.ok(c.k instanceof Float32Array);
  assert.deepEqual(Array.from(c.k), Array.from(m));
  m[12] = 5;
  call(L, c, "k", m);
  call(null, c, "j", m);
  assert.equal("j" in c, false);
  assert.equal(calls.length, 2);
  assert.equal(calls[0][0], "m4");
  assert.equal(calls[0][2], false);
  assert.equal(calls[1][3][12], 5);
});

test("each uniform cache has exactly one definition", () => {
  for (const name of NAMES) assert.equal(defsOf(name).length, 1, name);
});
