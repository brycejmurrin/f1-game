// render-check-verdicts.test.mjs — gfx-probe and live-render-matrix pass only on evidence (#15401); no browser.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { fnSource } from "../helpers/fn-source.mjs";
import { browserPath, drawingEvidence, fallbackReason, readState, rebuildVerdict, summarize } from "../../tools/perf/live-render-matrix.mjs";

const probe = fs.readFileSync(path.join(ROOT, "tools/gfx/gfx-probe.mjs"), "utf8");
const assertProbePayload = new Function(fnSource(probe, "function assertProbePayload(payload, opts)") + "\nreturn assertProbePayload;")();

for (const backend of ["webgl2", "three", "webgpu"]) {
  test(`gfx-probe fails a ${backend} run on any GPU error, software or not`, () => {
    const check = (gpuErrors, extra = {}) => assertProbePayload({ backend, gpuErrors, ...extra }, { backend });
    assert.doesNotThrow(() => check(0));
    assert.throws(() => check(2, { gpuFirstError: "bad bind group" }),
      (e) => e.final === true && e.message === `${backend} gpuErrors=2 (first: bad bind group)`);
    assert.throws(() => check(null), /gpuErrors=null/, "no reader is not zero errors");
  });
}

test("gfx-probe still refuses the wrong backend and a software fallback under --hardware", () => {
  assert.throws(() => assertProbePayload({ backend: "webgl2", gpuErrors: 0 }, { backend: "three" }), /expected three, got webgl2/);
  const hw = { backend: "three", gpuErrors: 0, backendState: { api: "webgpu", softAdapter: false, liteGpu: false } };
  assert.doesNotThrow(() => assertProbePayload(hw, { backend: "three", hardware: true }));
  assert.throws(() => assertProbePayload({ ...hw, backendState: { api: "webgl2" } }, { backend: "three", hardware: true }), /renderer API=webgl2/);
});

test("gfx-probe does not retry GPU errors away", () => {
  const mayRetry = new Function(fnSource(probe, "function mayRetry(error, attempt, retries)") + "\nreturn mayRetry;")();
  assert.deepEqual([mayRetry(new Error("timeout"), 1, 2), mayRetry({ final: true }, 1, 2), mayRetry(new Error("timeout"), 2, 2)], [true, false, false]);
});

test("gfx-probe gives native WebGPU on a software adapter the long picture budget (#16104)", () => {
  // The lines the probe itself runs: parse the argv, then fill the budget it was not given.
  const wiring = probe.match(/^const opts = parseArgs\(process\.argv\.slice\(2\)\);\n[\s\S]*?^if \(!opts\.presentMs\).*$/m)[0];
  const budget = new Function("process", "join", `${fnSource(probe, "function parseArgs(argv)")}\n${wiring}\nreturn opts.presentMs;`);
  const ms = (...args) => budget({ argv: ["node", "gfx-probe.mjs", ...args] }, path.join);
  assert.equal(ms("--backend", "webgpu"), 180000, "software adapter");
  assert.equal(ms("--backend", "webgpu", "--hardware"), 60000, "hardware");
  assert.equal(ms("--backend", "webgpu", "--present-timeout", "90000"), 90000, "an explicit budget wins");
});

const gl = (n) => ({ VertexArray: n, Program: n, Shader: n, Buffer: n, Texture: n, Framebuffer: n, Renderbuffer: n });
const visits = (make) => [1, 2, 3].flatMap((cycle) => ["a", "b"].map((track) => ({ cycle, track, ...make(cycle) })));
const native = (mem) => visits((c) => ({ api: "webgpu", gl: gl(0), tlxMem: mem && mem(c) }));

test("live-render-matrix: the native leg sees a leak in the renderer's own figures", () => {
  const flat = rebuildVerdict(native(() => ({ geometries: 40, textures: 12 })), ["a", "b"], "webgpu");
  assert.deepEqual([flat.verdict, flat.basis], ["pass", ["renderer.info.memory"]]);
  assert.equal(rebuildVerdict(native((c) => ({ geometries: 40, textures: 12 + c })), ["a", "b"], "webgpu").verdict, "fail");
  assert.equal(rebuildVerdict(native((c) => ({ geometries: 40 + c, textures: 12 })), ["a", "b"], "webgpu").verdict, "fail");
});

test("live-render-matrix: no figures, the wrong API or too few visits is a skip with a reason", () => {
  const skipped = (vs, want, why) => {
    const r = rebuildVerdict(vs, ["a", "b"], want);
    assert.equal(r.verdict, "skip"); assert.match(r.skipWhy, why);
  };
  skipped(native(null), "webgpu", /no renderer memory figures/);
  skipped(visits(() => ({ api: "webgl2", gl: gl(5) })), "webgpu", /measures webgpu, the renderer ran on webgl2/);
  skipped(native(() => ({ geometries: 1, textures: 1 })).slice(0, 4), "webgpu", /needs 3 visits/);
  // A stray probe context's constant GL objects are not evidence about a WebGPU renderer.
  skipped(visits(() => ({ api: "webgpu", gl: gl(1) })), "webgpu", /no renderer memory figures/);
});

test("live-render-matrix: the GL legs still compare live object counts", () => {
  const run = (make) => rebuildVerdict(visits(make), ["a", "b"]);
  assert.deepEqual([run(() => ({ api: "webgl2", gl: gl(5) })).verdict, run((c) => ({ api: "webgl2", gl: gl(c) })).verdict], ["pass", "fail"]);
});

test("live-render-matrix: a drawing row names its basis", () => {
  const s = (o) => ({ frames: 0, uploads: 0, lost: [], ...o });
  assert.deepEqual(drawingEvidence(s({ presents: 3 }), s({ api: "webgpu", presents: 5, frames: 3 })), { drawing: true, drawingBasis: "tlx-presents" });
  assert.deepEqual(drawingEvidence(s({ presents: 3 }), s({ api: "webgpu", presents: 3, frames: 3 })), { drawing: false, drawingBasis: "tlx-presents" });
  assert.deepEqual(drawingEvidence(s({ lost: [false] }), s({ lost: [false], uploads: 9 })), { drawing: true, drawingBasis: "gl-uniform-uploads" });
  assert.equal(drawingEvidence(s({ lost: [true] }), s({ lost: [true], uploads: 9 })).drawing, false);
  assert.deepEqual(drawingEvidence(s(), s({ frames: 3 })), { drawing: true, drawingBasis: "raf-frames-only" });
});

test("live-render-matrix: readState reads TLX memory without window.renderer", () => {
  const read = (GLX) => {
    const window = { GLX, __lrm: { gl: {}, frames: 1, nan: { count: 0 }, uploads: 0, ctxs: [] } };
    return JSON.parse(JSON.stringify(vm.runInNewContext(`(${readState})()`, { window, GLX }, { filename: path.join(ROOT, "tools/perf/live-render-matrix.mjs") })));
  };
  const tlx = read({ backendState: () => ({ api: "webgpu" }), gpuErrors: () => 0, __tlx: { memState: () => ({ rGeo: 7, rTex: 4, presents: 9 }) } });
  assert.deepEqual([tlx.api, tlx.tlxMem, tlx.presents, tlx.gpuErrors], ["webgpu", { geometries: 7, textures: 4 }, 9, 0]);
  assert.equal(read({ backendState: () => ({ api: "webgl2" }) }).tlxMem, undefined);
});

test("live-render-matrix: the fallback reason is the renderer's own (#16107)", () => {
  const ok = { pin: null, hasGpu: true, gpuAdapterOk: true, gpuCanvasOk: true, autoStayGL: false, webkitStayGL: false, initSwapGL: false, forceWebGL: true };
  const why = (bind, extra = {}) => fallbackReason({ api: "webgl2", bind: { ...ok, ...bind }, ...extra });
  assert.equal(fallbackReason({ api: "webgpu" }), null);
  assert.equal(fallbackReason({ api: null }), null, "nothing bound yet is not a fallback");
  assert.deepEqual([
    why({ pin: "1", hasGpu: false }), why({ hasGpu: false, gpuAdapterOk: false, gpuCanvasOk: false }),
    why({ gpuAdapterOk: false, gpuCanvasOk: false }), why({ gpuCanvasOk: false }),
    why({ autoStayGL: true }), why({ webkitStayGL: true }), why({ initSwapGL: true }),
  ], [
    "pinned to WebGL2 (apex26.tlxForceGL=1)", "no navigator.gpu in this browser",
    "requestAdapter() gave no adapter", "no webgpu canvas context",
    "this tab lost WebGPU earlier (session tlxAutoGL)", "this device failed WebGPU earlier (tlxWebKitGL)", "three swapped in its WebGL2 backend during init",
  ]);
  assert.equal(why({}, { gfxWarn: "[TLX] AUTO WebGPU init failed" }), "WebGPU init failed | [TLX] AUTO WebGPU init failed");
  assert.equal(fallbackReason({ api: null, tlxFail: "no THREE" }), "TLX unavailable, the game bound GLX | no THREE");
  const r = rebuildVerdict(visits(() => ({ api: "webgl2", gl: gl(5), bind: { ...ok, hasGpu: false } })), ["a", "b"], "webgpu");
  assert.equal(r.skipWhy, "a: this leg measures webgpu, the renderer ran on webgl2 (no navigator.gpu in this browser)");
});

test("live-render-matrix: readState carries the bind facts, and the summary line the reason (#16107)", () => {
  const st = { api: "webgl2", pin: null, hasGpu: false, forceWebGL: true };
  const GLX = { backendState: () => st };
  const run = () => JSON.parse(JSON.stringify(vm.runInNewContext(`(${readState})()`, {
    window: { GLX, __lrm: { gl: {}, frames: 1, nan: { count: 0 }, uploads: 0, ctxs: [] } }, GLX,
    localStorage: { getItem: (k) => (k === "apex26.gfxTlxFail" ? "context lost x3" : null) },
    Log: { records: () => [{ msg: "WebGPU rejected" }, { msg: "a texture is late" }] },
  }, { filename: path.join(ROOT, "tools/perf/live-render-matrix.mjs") })));
  const s = run();
  assert.deepEqual([s.bind.hasGpu, s.tlxFail, s.gfxWarn], [false, "context lost x3", "WebGPU rejected"]);
  const fallback = fallbackReason(s);
  assert.equal(fallback, "no navigator.gpu in this browser | context lost x3 | WebGPU rejected");
  assert.deepEqual(summarize({ backend: "three", glFallback: false, leg: "tlx-native" }, { rows: { rebuild: { verdict: "skip" } }, errors: [], fallback }),
    { backend: "three", glFallback: false, verdicts: { rebuild: "skip" }, leg: "tlx-native", fallback, pageErrors: 0, fatal: false });
  st.api = "webgpu";
  assert.deepEqual([run().bind, run().tlxFail, run().gfxWarn], [undefined, undefined, undefined]);
});

test("live-render-matrix: an unknown Chromium layout takes Playwright's own path, not the shell (#16107)", () => {
  assert.deepEqual([browserPath(() => null, () => "/pw/full"), browserPath(() => "/known", () => "/pw/full")], ["/pw/full", "/known"]);
});
