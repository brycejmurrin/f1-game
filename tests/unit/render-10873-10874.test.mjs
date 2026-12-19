/* render-10873-10874.test.mjs — #10873 (G070 restore deferral, G071 mirror pass-seq,
 * G072 SGSR size) and #10874 (G122 Fresnel clamp, G126 SGSR UV precision).
 * G070 runs the TLX restore handler. G122 evaluates the shader's Fresnel expression.
 * G071, G072 and G126 compare the changed source text to the fixed form. */
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { read } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const TLX_FILE = { filename: absSrc("js/render/three/tlx.js") };

function restoreHandler() {
  const src = read("js/render/three/tlx.js");
  const i = src.indexOf('canvas.addEventListener("webglcontextrestored", onRestored = function () {');
  assert.ok(i > 0, "TLX restore handler moved");
  const from = src.indexOf("function () {", i);
  return src.slice(from, src.indexOf("}, false);", from) + 1);
}

function runRestore({ hidden, count = 1, counted = false, visReload = false }) {
  const listeners = [];
  let hiddenNow = hidden;
  const store = {};
  const out = { reloads: 0 };
  const document = {
    get hidden() { return hiddenNow; },
    addEventListener(type, fn) { listeners.push({ type, fn }); },
    removeEventListener(type, fn) {
      const k = listeners.findIndex((l) => l.type === type && l.fn === fn);
      if (k >= 0) listeners.splice(k, 1);
    },
  };
  const ctx = vm.createContext({
    document, leaveOk() {}, _lossCounted: counted, _visReload: visReload,
    location: { reload() { out.reloads++; } },
    sessionStorage: {
      setItem(k, v) { store[k] = String(v); },
      getItem(k) { return k in store ? store[k] : null; },
    },
    GfxEscalation: { reloadCount: () => count },
  });
  const fn = vm.runInContext("(" + restoreHandler() + ")", ctx, TLX_FILE);
  ctx.onRestored = fn;
  fn();
  return {
    out, listeners, store,
    show() {
      hiddenNow = false;
      for (const l of listeners.filter((x) => x.type === "visibilitychange")) l.fn();
    },
  };
}

test("G070: a hidden TLX context restore defers reload until the tab is visible", () => {
  const hidden = runRestore({ hidden: true, counted: true });
  assert.equal(hidden.out.reloads, 0, "a hidden restore must not reload now");
  assert.equal(hidden.store["apex26.ctxLostNotice"], undefined, "the notice waits for the deferred reload");
  assert.equal(hidden.listeners.filter((l) => l.type === "visibilitychange").length, 1);
  hidden.show();
  assert.equal(hidden.out.reloads, 1, "becoming visible reloads once");
  assert.equal(hidden.store["apex26.ctxLostNotice"], "1");
  assert.equal(hidden.listeners.length, 0, "the visibility listener removes itself");

  const armed = runRestore({ hidden: true, visReload: true, counted: false });
  assert.equal(armed.out.reloads, 0, "the loss path's own visibility reload covers a hidden restore");
  assert.equal(armed.listeners.length, 0, "restore must not schedule a second reload");

  const shown = runRestore({ hidden: false, counted: false });
  assert.equal(shown.out.reloads, 1, "a visible restore still reloads immediately");
  assert.equal(shown.listeners.length, 0);

  const capped = runRestore({ hidden: true, count: 3 });
  assert.equal(capped.out.reloads, 0);
  assert.equal(capped.listeners.length, 0, "past the two-reload budget a hidden restore does not defer either");
});

test("G071: GLX mirror freeze holds the view only for the previous pass", () => {
  const src = read("js/render/glx/glx.js");
  assert.equal(src.split("_mirCulled").length, 1, "a permanent _mirCulled latch holds the pack across a skipped pass");
  const begin = src.slice(src.indexOf("function mirrorBegin"), src.indexOf("function mirrorEnd")).split("\n");
  const armI = begin.findIndex((l) => l.indexOf("_mirSeqArmed = false") >= 0);
  const lastFalse = begin.reduce((acc, l, i) => (l.indexOf("return false") >= 0 ? i : acc), -1);
  const retTrue = begin.findIndex((l) => l.indexOf("return true") >= 0);
  assert.ok(armI > lastFalse && armI < retTrue, "only a begin that returned true opens a cull pass");
  const cullAt = src.indexOf("function cullInstances");
  const cull = src.slice(cullAt, src.indexOf("// There is one camera GPU instance buffer", cullAt));
  const lines = cull.split("\n").map((l) => l.trim());
  assert.equal(lines.find((l) => l.startsWith("if (!_mirSeqArmed)")), "if (!_mirSeqArmed) { _mirPassSeq++; _mirSeqArmed = true; }   // one seq for every batch this pass culls");
  assert.equal(lines.find((l) => l.startsWith("if (InstCells.holdMirror")), "if (InstCells.holdMirror(v, _mirPassSeq, _mirFreeze)) return v.visible;   // consecutive freeze pass: v.ibo still holds that cull");
});

test("G072: the WGX SGSR uniform uses the aa texture size during a deferred grow", () => {
  const src = read("js/render/webgpu/wgx.js");
  const i = src.indexOf("SGSR1 spatial upscale");
  assert.ok(i > 0, "SGSR present block moved");
  const line = src.slice(i, i + 700).split("\n").map((l) => l.trim()).find((l) => l.startsWith("s[0] ="));
  assert.equal(line, "s[0] = 1 / _aaW; s[1] = 1 / _aaH; s[2] = _aaW; s[3] = _aaH;");
});

// Evaluate the shader's own Fresnel expression with GLSL/WGSL semantics: pow() of a negative base is undefined
// (NaN here), clamp/max/min are the built-ins, and dot(Nr, V) is the angle under test.
function fresAt(file, dotNV) {
  const m = read(file).match(/fres = (pow\([^;]*\));/);
  assert.ok(m, "Fresnel pow moved");
  // Only these names exist in the context: any other identifier in the expression throws a ReferenceError.
  const pow = (x, y) => (x < 0 ? NaN : Math.pow(x, y));
  const clamp = (x, lo, hi) => Math.min(Math.max(x, lo), hi);
  return vm.runInNewContext(m[1], { pow, clamp, max: Math.max, min: Math.min, dot: () => dotNV, Nr: null, V: null }, { filename: absSrc(file) });
}

test("G122: GLX and WGX clamp the Fresnel pow base to [0,1]", () => {
  for (const file of ["js/render/glx/shaders/glsl-post.js", "js/render/webgpu/wgsl-post.js"]) {
    assert.equal(fresAt(file, 1.5), 0, "a dot above 1 used to make the pow base negative");
    assert.equal(fresAt(file, 0), 1);
    assert.ok(Math.abs(fresAt(file, 0.25) - Math.pow(0.75, 3)) < 1e-12, "angles inside [0,1] keep the old Fresnel");
  }
});

test("G126: SGSR_FS samples with a highp UV on mobile", () => {
  const gl = read("js/render/glx/shaders/glsl-post.js");
  const sgsr = gl.slice(gl.indexOf("const SGSR_FS"), gl.indexOf("const DEPTH_FS")).split("\n").map((l) => l.trim());
  assert.equal(sgsr.find((l) => l.startsWith("precision ") && l.endsWith("float;")), "precision mediump float;");
  assert.equal(sgsr.find((l) => l.startsWith("in ") && l.endsWith("vUV;")), "in highp vec2 vUV;");
  assert.equal(sgsr.find((l) => l.startsWith("vec4 gatherComp(")), "vec4 gatherComp(highp vec2 p, int comp) {");
});
