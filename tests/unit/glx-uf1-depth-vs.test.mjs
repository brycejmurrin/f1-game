// Pins the GLX depth-vertex shader text and the uniform1f upload sequence of both
// uf1 paths (lit/sky cache argument, post-chain closed cache). The sequence is the
// behaviour: compare, upload only on change, a falsy location returns without
// writing the cache. Run against the two copies, then against the one shared
// function — the calls must stay identical (#7926 m7b).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const GLX = path.join(ROOT, "js/render/glx");

const DEPTH_VS_PIN = "#version 300 es\nlayout(location=0) in vec3 aPos;\nlayout(location=5) in vec4 aInst0;\nlayout(location=6) in vec4 aInst1;\nlayout(location=7) in vec4 aInst2;\nlayout(location=8) in vec4 aInst3;\nuniform float uInstanced;\nuniform mat4 uModel;\nuniform mat4 uLightVP;\nvoid main() {\n  mat4 M = uInstanced > 0.5 ? mat4(aInst0, aInst1, aInst2, aInst3) : uModel;\n  gl_Position = uLightVP * M * vec4(aPos, 1.0);\n}";

// loc, key, value. Null and 0 are falsy locations. The second location with the
// same key and value must not upload: the cache keys on the name, not the location.
const STEPS = [
  [{ id: "L1" }, "a", 1],
  [{ id: "L1" }, "a", 1],
  [{ id: "L1" }, "a", 2],
  [null, "a", 9],
  [{ id: "L1" }, "a", 2],
  [{ id: "L1" }, "b", 0],
  [{ id: "L1" }, "b", 0],
  [{ id: "L2" }, "b", 0],
  [0, "c", 4],
  [{ id: "L1" }, "c", 4],
  [{ id: "L1" }, "c", 4],
];

const CALLS_PIN = [
  ["L1", 1],
  ["L1", 2],
  ["L1", 0],
  ["L1", 4],
];

function jsFiles(dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    if (fs.statSync(p).isDirectory()) jsFiles(p, out);
    else if (name.endsWith(".js")) out.push(p);
  }
  return out;
}

function rel(file) {
  return path.relative(ROOT, file).split(path.sep).join("/");
}

function depthVsDefs() {
  const hits = [];
  for (const file of jsFiles(GLX)) {
    const text = fs.readFileSync(file, "utf8");
    const re = /const DEPTH_VS = `([^`]*)`;/g;
    let m;
    while ((m = re.exec(text))) hits.push({ file: rel(file), source: m[1] });
  }
  return hits;
}

function sliceFunction(text, at) {
  let depth = 0;
  let i = text.indexOf("{", at);
  for (; i < text.length; i++) {
    const c = text[i];
    if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return text.slice(at, i + 1);
  }
  throw new Error("unclosed function uf1");
}

function uf1Defs() {
  const hits = [];
  for (const file of jsFiles(GLX)) {
    const text = fs.readFileSync(file, "utf8");
    const re = /function uf1\s*\(([^)]*)\)\s*\{/g;
    let m;
    while ((m = re.exec(text))) {
      hits.push({
        file: rel(file),
        params: m[1].split(",").map((s) => s.trim()).filter(Boolean),
        body: sliceFunction(text, m.index),
      });
    }
  }
  return hits;
}

function compile(body, env, file) {
  const ctx = vm.createContext({ ...env });
  vm.runInContext(`${body}\nthis.uf1 = uf1;`, ctx, { filename: absSrc(file) });
  return ctx.uf1;
}

function recordingGl() {
  const calls = [];
  const gl = {
    uniform1f(loc, v) { calls.push([loc && loc.id, v]); },
  };
  return { calls, gl };
}

function play(set1) {
  for (const [loc, key, v] of STEPS) set1(loc, key, v);
}

// One recorded sequence per uf1 path. Two historical copies, or one shared
// function driven both as (loc, cache, key, v) and as (loc, key, v) over a
// closed cache.
function sequences(defs) {
  const out = [];
  const shared = defs.find((d) => d.params.join(",") === "gl,loc,cache,key,v");
  const explicit = defs.find((d) => d.params.join(",") === "loc,cache,key,v");
  const closed = defs.find((d) => d.params.join(",") === "loc,key,v");
  if (shared) {
    const a = recordingGl();
    const cacheA = Object.create(null);
    const ufA = compile(shared.body, {}, shared.file);
    play((loc, key, v) => ufA(a.gl, loc, cacheA, key, v));
    out.push(a.calls);
    const b = recordingGl();
    const cacheB = Object.create(null);
    const ufB = compile(shared.body, {}, shared.file);
    play((loc, key, v) => ufB(b.gl, loc, cacheB, key, v));
    out.push(b.calls);
    return out;
  }
  if (explicit) {
    const rec = recordingGl();
    const cache = Object.create(null);
    const uf1 = compile(explicit.body, { gl: rec.gl }, explicit.file);
    play((loc, key, v) => uf1(loc, cache, key, v));
    out.push(rec.calls);
  }
  if (closed) {
    const rec = recordingGl();
    const _compUf = Object.create(null);
    const uf1 = compile(closed.body, { gl: rec.gl, _compUf }, closed.file);
    play((loc, key, v) => uf1(loc, key, v));
    out.push(rec.calls);
  }
  return out;
}

test("DEPTH_VS source text is the pinned shadow-pass vertex shader", () => {
  const defs = depthVsDefs();
  assert.equal(defs.length, 1);
  assert.equal(defs[0].source, DEPTH_VS_PIN);
});

test("both uf1 paths upload the same gl.uniform1f sequence", () => {
  const seqs = sequences(uf1Defs());
  assert.equal(seqs.length, 2);
  for (const calls of seqs) assert.deepEqual(calls, CALLS_PIN);
});

test("one function uf1, and DEPTH_VS is only the shadow-pass copy", () => {
  const fns = uf1Defs();
  assert.equal(fns.length, 1);
  assert.equal(fns[0].file, "js/render/glx/post.js");
  assert.deepEqual(fns[0].params, ["gl", "loc", "cache", "key", "v"]);
  const depth = depthVsDefs();
  assert.equal(depth.length, 1);
  assert.equal(depth[0].file, "js/render/glx/shadow.js");
  assert.equal(depth[0].source, DEPTH_VS_PIN);
});
