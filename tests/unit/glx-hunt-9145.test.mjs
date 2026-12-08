/* glx-hunt-9145 — hunt #9145 rows 1-5 (GLX fallback / SAFE MODE, all low).
 *  1. post: SHARPEN + SSR-normal taps step one PHYSICAL texel on the phone cover square.
 *  2. chunked: an all-culled per-chunk pass skips the global light-set restore.
 *  3. glx: outputViewport/getSize/getPresentSize hand back scratch (no per-call allocation; no own test).
 *  4. soft: an armed capture nobody waits on backs off while frames stay black.
 *  5. glx: drawDrivingLine uploads when the count outgrows its buffer, dirty or not.
 * Run: node --test tests/unit/glx-hunt-9145.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { bootGlx } from "../helpers/glx-mock.mjs";
import { seedLog } from "../helpers/seed-log.mjs";
import { seedFrustum } from "../helpers/seed-frustum.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const IPHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const CHROME_UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36";

function loadSrc(ctx, rel, assign) {
  const src = fs.readFileSync(new URL(`../../${rel}`, import.meta.url), "utf8") + "\n;" + assign;
  vm.runInContext(src, ctx, { filename: absSrc(rel) });
}

/** [program, x, y] for every uniform2f to `name`, in call order. */
function steps(h, name) {
  let prog = null;
  const out = [];
  for (const [fn, a] of h.calls) {
    if (fn === "useProgram") prog = a[0];
    else if (fn === "uniform2f" && a[0] && a[0].name === name) out.push([prog, a[1], a[2]]);
  }
  return out;
}

// ---- row 1 ----
function presentWet(userAgent) {
  const h = bootGlx({ userAgent, extensions: ["EXT_color_buffer_float"] });
  h.GLX.begin(h.frame({ proj: new Float32Array(16), upViewDir: [0, 1, 0] })); h.reset();
  h.GLX.present({ reflect: 0.5, tune: { sharpen: 0.034 } });
  return h;
}

test("row 1: phone cover — SHARPEN and SSR-normal taps step one physical texel; the vignette keeps the logical aspect", () => {
  const h = presentWet(IPHONE_UA);
  const W = h.GLX.width, H = h.GLX.height, A = Math.max(W, H);
  assert.notEqual(W, H, "need a non-square logical size");
  const tap = steps(h, "uTapTexel"), refl = steps(h, "uReflTexel");
  assert.equal(tap.length, 1, "the composite uploads one tap texel");
  assert.deepEqual(tap[0].slice(1), [1 / A, 1 / A], "SHARPEN taps: 1/alloc on the square cover");
  const comp = refl.filter((r) => r[0] === tap[0][0]), ssr = refl.filter((r) => r[0] !== tap[0][0]);
  assert.deepEqual(comp.map((r) => r.slice(1)), [[1 / W, 1 / H]], "composite uReflTexel stays logical (vignette aspect)");
  assert.ok(ssr.length >= 1, "the SSR pass ran (reflect 0.5)");
  assert.deepEqual(ssr[0].slice(1), [1 / A, 1 / A], "SSR normal finite difference: 1/alloc on the square cover");
});

test("row 1: desktop (exact-size targets) — tap and logical texels agree, call stream otherwise unchanged", () => {
  const h = presentWet(CHROME_UA);
  const W = h.GLX.width, H = h.GLX.height;
  assert.deepEqual(steps(h, "uTapTexel").map((r) => r.slice(1)), [[1 / W, 1 / H]]);
  for (const r of steps(h, "uReflTexel")) assert.deepEqual(r.slice(1), [1 / W, 1 / H]);
});

test("row 1: the composite shader's SHARPEN reads uTapTexel; the vignette aspect still reads uReflTexel", () => {
  const src = fs.readFileSync(new URL("../../js/render/glx/shaders/glsl-post.js", import.meta.url), "utf8");
  const sharpen = src.slice(src.indexOf("if (uSharpen > 0.001)"), src.indexOf("c += (c - bl) * uSharpen"));
  assert.ok(/uTapTexel\.x/.test(sharpen) && /uTapTexel\.y/.test(sharpen), "SHARPEN steps uTapTexel");
  assert.ok(!/uReflTexel/.test(sharpen), "SHARPEN no longer steps the logical texel");
  assert.ok(/vAspect = uReflTexel\.x > 0\.0 \? uReflTexel\.y \/ uReflTexel\.x/.test(src), "vignette aspect is logical");
});

// ---- row 2 ----
test("row 2: an all-culled per-chunk pass uploads nothing and restores nothing", () => {
  const L = new Float32Array(15 * 4);
  for (let i = 0; i < 4; i++) { L[i * 15] = i * 10; L[i * 15 + 1] = 6; L[i * 15 + 6] = 400; }
  const frame = {
    viewProj: new Float32Array([1e-4, 0, 0, 0, 0, 1e-4, 0, 0, 0, 0, 1e-4, 0, 0, 0, 0, 1]),
    eye: [0, 0, 1e7], cullDist: 100,   // every chunk is past the draw distance
    perChunkLights: 0.3, allLights: L, lights: L, tailStart: 0, tailCount: 0, roadChunkLamps: true,
  };
  let uploads = 0, slots = 0, draws = 0;
  const gl = {
    ARRAY_BUFFER: 0x8892, ELEMENT_ARRAY_BUFFER: 0x8893, STATIC_DRAW: 0x88e4, FLOAT: 0x1406, TRIANGLES: 4,
    UNSIGNED_INT: 0x1405, UNSIGNED_SHORT: 0x1403,
    createVertexArray: () => ({}), bindVertexArray() {}, createBuffer: () => ({}), bindBuffer() {},
    bufferData() {}, bufferSubData() {}, enableVertexAttribArray() {}, vertexAttribPointer() {},
    deleteBuffer() {}, deleteVertexArray() {}, drawElements() { draws++; }, getExtension: () => null,
  };
  const ctx = { console };
  vm.createContext(ctx);
  seedLog(ctx); seedFrustum(ctx);
  loadSrc(ctx, "js/render/shared/light-budget.js", "globalThis.LightBudget = LightBudget;");
  loadSrc(ctx, "js/render/shared/lamp-chunks.js", "globalThis.LampChunks = LampChunks;");
  loadSrc(ctx, "js/render/shared/vertex-pack.js", "globalThis.VertexPack = VertexPack;");
  loadSrc(ctx, "js/render/glx/chunked.js", "globalThis.__C = GLXChunked;");
  const C = ctx.__C.init({
    gl, frame,
    bindVAO() {}, setBlend() {}, setDepthMask() {}, setCull() {}, setPolyOffset() {},
    toF32: (a) => (a instanceof Float32Array ? a : new Float32Array(a)),
    createMesh: (d) => ({ plain: true, data: d }), litMaterial: () => 1,
    invalidateVAO() {}, unbindVAOIf() {}, ctxGone: () => false,
    post: { mirror: { active: () => false } }, shadow: null,
    uploadLightSet: () => { uploads++; }, setLampShadowSlot: () => { slots++; },
  });
  const pos = [], idx = [];
  for (let c = 0; c < 6; c++) for (let q = 0; q < 200; q++) {
    const v = pos.length / 3, x = c * 400 + q * 0.05;
    pos.push(x, 0, 0, x + 1, 0, 0, x + 1, 0, 1, x, 0, 1);
    idx.push(v, v + 1, v + 2, v, v + 2, v + 3);
  }
  const n = pos.length / 3;
  const mesh = C.createChunkedMesh({ pos: new Float32Array(pos), nrm: new Float32Array(n * 3).fill(1),
    col: new Float32Array(n * 3).fill(1), idx: new Uint32Array(idx), _keepPositions: true }, 72);
  assert.ok(mesh.chunks && mesh.chunks.length > 1, "fixture is chunked");
  C.drawChunked(mesh, null, {});
  assert.equal(draws, 0, "precondition: every chunk was culled");
  assert.equal(uploads, 0, "no light-set upload (the old finally re-uploaded the whole global set)");
  assert.equal(slots, 0, "no lamp-slot restore either");
});

// ---- row 3 ----
// outputViewport/getSize/getPresentSize live on GLX's INTERNAL core (post.js
// reads them at once), so the scratch return is covered by the present() runs
// above and below; the hunt row asked no test of its own.

// ---- row 4 ----
function softHarness() {
  let readbacks = 0, puts = 0, lit = false;
  const display = {
    width: 0, height: 0, style: { opacity: "0" },
    setAttribute() {},
    getContext: () => ({ createImageData: (w, hh) => ({ width: w, height: hh, data: new Uint8ClampedArray(w * hh * 4) }), putImageData() { puts++; } }),
  };
  const ctx = { console, document: { createElement: () => display, body: { appendChild() {} }, getElementById: () => null } };
  vm.createContext(ctx);
  seedLog(ctx);
  loadSrc(ctx, "js/render/shared/soft-waiters.js", "globalThis.SoftWaiters = SoftWaiters;");
  loadSrc(ctx, "js/render/glx/soft.js", "globalThis.__S = GLXSoft;");
  const gl = { drawingBufferWidth: 4, drawingBufferHeight: 4 };
  const PST = { readbackLdrPixels(buf) { readbacks++; buf.fill(lit ? 200 : 0); return true; } };
  const S = ctx.__S.create({
    getGl: () => gl, getPST: () => PST, getOutFBO: () => null, ctxGone: () => false,
    getWidth: () => 4, getHeight: () => 4, getCanvas: () => ({ parentNode: { insertBefore() {} }, nextSibling: null, style: {} }),
  });
  return { S, get readbacks() { return readbacks; }, get puts() { return puts; }, light() { lit = true; } };
}

test("row 4: an unwaited capture backs off while frames stay black, and the first lit frame still lands", () => {
  const t = softHarness();
  t.S.setEnabled(true);
  assert.ok(t.S.isEnabled(), "soft present enabled in the harness");
  t.S.invalidateSoftPresent();
  for (let i = 0; i < 200; i++) t.S.blitIfDue();
  assert.ok(t.readbacks > 0, "the armed capture reads back");
  assert.ok(t.readbacks < 40, `black frames back off (was 200 readbacks for 200 presents; got ${t.readbacks})`);
  assert.equal(t.puts, 0, "nothing black was blitted");
  t.light();
  for (let i = 0; i < 32 && t.puts === 0; i++) t.S.blitIfDue();
  assert.equal(t.puts, 1, "the first lit frame still lands within one backoff stride");
  const before = t.readbacks;
  for (let i = 0; i < 20; i++) t.S.blitIfDue();
  assert.equal(t.readbacks, before, "a landed capture disarms");
  t.S.invalidateSoftPresent();
  t.S.blitIfDue();
  assert.equal(t.readbacks, before + 1, "a fresh arm reads back at once (backoff reset)");
});

// ---- row 5 ----
test("row 5: drawDrivingLine uploads when the count outgrows the buffer even with dirty=false", () => {
  const h = bootGlx({ userAgent: CHROME_UA });
  h.GLX.begin(h.frame());
  const verts = new Float32Array(7 * 12);
  h.reset();
  assert.equal(h.GLX.drawDrivingLine(verts, 12, false, {}), true);
  assert.equal(h.count("bufferData"), 1, "first draw with dirty=false still allocates");
  assert.equal(h.count("bufferSubData"), 1, "and uploads the strip");
  h.reset();
  h.GLX.drawDrivingLine(verts, 12, false, {});
  assert.equal(h.count("bufferSubData"), 0, "a clean redraw that fits uploads nothing");
  h.reset();
  h.GLX.drawDrivingLine(verts, 8, true, {});
  assert.equal(h.count("bufferData"), 0, "a dirty smaller strip reuses the buffer");
  assert.equal(h.count("bufferSubData"), 1);
});
