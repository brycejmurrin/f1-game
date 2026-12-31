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
import { bootGlx } from "../helpers/glx-mock.mjs";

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

// ---- #10308: the composite uf3/uf4 go through the shared array caches (no
// per-call key strings), and GLX floors the sky size knobs at 1e-3 like WGSL.
test("GLXPost.uf3/uf4: skip an equal vector, re-upload a changed one", () => {
  const ctx = vm.createContext({ console, Math });
  vm.runInContext(fs.readFileSync(path.join(GLX, "post.js"), "utf8") + "\n;globalThis.__P = GLXPost;", ctx,
    { filename: absSrc("js/render/glx/post.js") });
  const P = ctx.__P, up = [];
  const gl = { uniform3fv: (l, v) => up.push([l, ...v]), uniform4f: (...a) => up.push(a) };
  const c = Object.create(null), s = [1, 2, 3];
  P.uf3(gl, "L", c, "lift", s); P.uf3(gl, "L", c, "lift", s);
  s[2] = 4; P.uf3(gl, "L", c, "lift", s);
  P.uf4(gl, "T", c, "tone0", 1, 2, 3, 4); P.uf4(gl, "T", c, "tone0", 1, 2, 3, 4);
  assert.deepEqual(up, [["L", 1, 2, 3], ["L", 1, 2, 4], ["T", 1, 2, 3, 4]]);
});

test("GLX material pack: begin() uploads the per-layer scales and binds the arrays, once per pack (#14934 B2)", () => {
  const h = bootGlx();
  const albedo = h.gl.createTexture(), normal = h.gl.createTexture();
  // uMatTexScale[mid] <= 0 means "layer absent": without this upload every layer renders procedural.
  const frame = () => {
    h.reset();
    h.GLX.begin(h.frame({ tune: { matTexMix: 0.75 } }));
    const g = h.gl, unitTex = {};
    let unit = null;
    for (const [name, a] of h.calls) {
      if (name === "activeTexture") unit = a[0] - g.TEXTURE0;
      else if (name === "bindTexture" && a[0] === g.TEXTURE_2D_ARRAY) unitTex[unit] = a[1];
    }
    const sent = (fn, u) => h.calls.filter((c) => c[0] === fn && c[1][0]?.name === u).map((c) => c[1][1]);
    return { unitTex, scales: sent("uniform1fv", "uMatTexScale[0]").map((v) => Array.from(v)), mix: sent("uniform1f", "uMatTexMix"),
      units: [...sent("uniform1i", "uMatAlbedoTex"), ...sent("uniform1i", "uMatNormalTex")] };
  };
  const bare = frame();
  assert.deepEqual(bare.scales, [Array(17).fill(0)], "no pack: every layer absent");
  assert.deepEqual(bare.mix, [0], "no pack: the mix is forced to 0");
  assert.deepEqual(bare.units, [10, 11], "the samplers read units 10 and 11");

  const scales = Array.from({ length: 17 }, (_, i) => (i ? i / 4 : 0));
  h.GLX.setMaterialMaps({ albedo, normal, scales });
  const live = frame();
  assert.deepEqual(live.scales, [scales], "a new pack sends all 17 scales");
  assert.deepEqual(live.mix, [0.75], "and opens the mix");
  assert.equal(live.unitTex[10], albedo);
  assert.equal(live.unitTex[11], normal);
  assert.deepEqual(frame().scales, [], "the same pack is not re-sent");

  h.GLX.setMaterialMaps(null);
  const gone = frame();
  assert.deepEqual([gone.scales, gone.mix], [[Array(17).fill(0)], [0]], "an unloaded pack turns every layer off again");
  assert.ok(gone.unitTex[10] && gone.unitTex[10] !== albedo, "and a complete dummy replaces the freed array");
});

test("GLX sky: a 0 / negative size knob uploads 1e-3, an absent one the shipped 1 (#10308)", () => {
  const h = bootGlx();
  h.GLX.begin(h.frame());
  h.reset();
  const M = new Float32Array(16); M[0] = M[5] = M[10] = M[15] = 1;
  const v3 = [0.5, 0.5, 0.5];
  h.GLX.drawSky({ invViewProj: M, zenith: v3, horizon: v3, sunDir: v3, sunColor: v3, moonDir: v3, moonColor: v3,
    cityGlow: v3, nightGlow: v3, sunDiscSize: 0, starSize: -2 });
  const sent = (u) => h.calls.filter((c) => c[0] === "uniform1f" && c[1][0] && c[1][0].name === u).map((c) => c[1][1]);
  assert.deepEqual(sent("uSunDiscSize"), [1e-3]);
  assert.deepEqual(sent("uStarSize"), [1e-3]);
  assert.deepEqual(sent("uMoonDiscSize"), [1]);
});
