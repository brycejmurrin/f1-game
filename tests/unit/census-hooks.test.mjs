// #7935 m12: one tlxCensusInit (gpu-mem passes no ls) and one hookPipelines the three perf censuses import.
// Storage keys, the WebGL link stub, and the boost / idle / first-race branches. No browser, < 1 s.
import test from "node:test";
import assert from "node:assert/strict";
import { read } from "../helpers/root.mjs";
import { hookPipelines, tlxCensusInit } from "../../tools/lib/census-hooks.mjs";

function storage() {
  const m = new Map();
  return {
    setItem(k, v) { m.set(k, String(v)); },
    getItem(k) { return m.has(k) ? m.get(k) : null; },
    keys() { return [...m.keys()]; },
  };
}

function withPage(run) {
  const saved = {
    window: globalThis.window,
    localStorage: globalThis.localStorage,
    sessionStorage: globalThis.sessionStorage,
    WebGL2RenderingContext: globalThis.WebGL2RenderingContext,
    WebGLRenderingContext: globalThis.WebGLRenderingContext,
    GLX: globalThis.GLX,
    requestAnimationFrame: globalThis.requestAnimationFrame,
    performance: globalThis.performance,
  };
  const restore = () => {
    for (const [k, name] of [
      ["window", "window"], ["localStorage", "localStorage"], ["sessionStorage", "sessionStorage"],
      ["WebGL2RenderingContext", "WebGL2RenderingContext"], ["WebGLRenderingContext", "WebGLRenderingContext"],
      ["GLX", "GLX"], ["requestAnimationFrame", "requestAnimationFrame"], ["performance", "performance"],
    ]) {
      if (saved[k] === undefined) delete globalThis[name];
      else globalThis[name] = saved[k];
    }
  };
  return Promise.resolve().then(run).finally(restore);
}

test("tlxCensusInit pins the TLX storage keys, and an omitted ls map writes none", async () => {
  const local = storage(), session = storage();
  await withPage(() => {
    globalThis.localStorage = local;
    globalThis.sessionStorage = session;
    globalThis.window = {};
    tlxCensusInit({ stub: false, mobile: true, webgpu: false });
  });
  assert.equal(local.getItem("apex26.forceMobileTier"), "1");
  assert.equal(local.getItem("apex26.gfxBackend"), "three");
  assert.equal(local.getItem("apex26.tlxForceGL"), "1");
  assert.equal(local.getItem("apex26.gfxBootStepMs"), "45000");
  assert.equal(session.getItem("apex26.wgxCapture"), "0");
  assert.deepEqual(local.keys().sort(), [
    "apex26.forceMobileTier", "apex26.gfxBackend", "apex26.gfxBootStepMs", "apex26.tlxForceGL",
  ]);
});

test("tlxCensusInit applies pass-census ls keys and stubs links only off WebGPU", async () => {
  const local = storage();
  function Ctx() {}
  Ctx.prototype.linkProgram = function () { return "linked"; };
  Ctx.prototype.compileShader = function () { return "compiled"; };
  Ctx.prototype.validateProgram = function () { return "validated"; };
  Ctx.prototype.getProgramParameter = function (_p, k) { return "gp:" + k; };
  Ctx.prototype.getShaderParameter = function (_s, k) { return "gs:" + k; };
  Ctx.prototype.getProgramInfoLog = function () { return "plog"; };
  Ctx.prototype.getShaderInfoLog = function () { return "slog"; };
  Ctx.prototype.LINK_STATUS = 1;
  Ctx.prototype.VALIDATE_STATUS = 2;
  Ctx.prototype.COMPLETION_STATUS_KHR = 3;
  Ctx.prototype.COMPILE_STATUS = 4;
  const original = Ctx.prototype.linkProgram;
  await withPage(() => {
    globalThis.localStorage = local;
    globalThis.sessionStorage = storage();
    globalThis.window = { WebGL2RenderingContext: Ctx, WebGLRenderingContext: null };
    tlxCensusInit({ stub: true, mobile: false, webgpu: true, ls: { "apex26.tlxChunkMerge": "2" } });
    assert.equal(Ctx.prototype.linkProgram, original, "WebGPU leaves real program links");
    tlxCensusInit({ stub: true, mobile: false, webgpu: false });
    assert.equal(Ctx.prototype.linkProgram(), undefined);
    assert.equal(Ctx.prototype.getProgramParameter({}, 1), true);
    assert.equal(Ctx.prototype.getProgramParameter({}, 9), "gp:9");
    assert.equal(Ctx.prototype.getShaderParameter({}, 4), true);
    assert.equal(Ctx.prototype.getProgramInfoLog(), "");
  });
  assert.equal(local.getItem("apex26.tlxForceGL"), "1", "the second call is the WebGL pin");
  assert.equal(local.getItem("apex26.tlxChunkMerge"), "2");
  assert.equal(local.getItem("apex26.forceMobileTier"), null);
});

test("hookPipelines: boost counts, idle adds counters, first-race keeps its own receipt", async () => {
  await withPage(() => {
    const backend = {
      createRenderPipeline() { return 1; },
      isWebGPUBackend: false,
      isWebGLBackend: true,
    };
    globalThis.window = { __apex: { info: () => ({ state: "race" }) } };
    globalThis.GLX = { __tlx: { renderer: { backend }, backendState: () => ({ api: "webgl2" }) } };
    globalThis.requestAnimationFrame = () => 0;
    globalThis.performance = { now: () => 40 };
    assert.equal(hookPipelines(), "ok webgl2");
    assert.equal(window.__bpp.bindGroups, undefined, "the boost call does not install idle counters");
    backend.createRenderPipeline({ material: { type: "M", name: "n" }, object: { type: "Mesh", name: "a" }, geometry: { attributes: { position: {} } }, context: {} });
    assert.equal(window.__bpp.count, 1);
    assert.equal(window.__bpp.log[0].attrs, "position");
    assert.equal(window.__frc, undefined);

    delete window.__bpp;
    const idleBe = { createRenderPipeline() { return 1; }, isWebGPUBackend: true, device: null };
    GLX.__tlx.renderer.backend = idleBe;
    GLX.__tlx.backendState = () => { throw new Error("older"); };
    assert.equal(hookPipelines("idle"), "ok webgpu");
    assert.equal(window.__bpp.bindGroups, 0);
    assert.equal(window.__bpp.buffers, 0);
    assert.equal(window.__bpp.gpuDevice, false);
    assert.equal(window.__bpp.geoSeen instanceof Set, true);

    delete window.__bpp;
    const frcBe = { createRenderPipeline() { return 1; }, isWebGPUBackend: true, isWebGLBackend: false };
    GLX.__tlx.renderer.backend = frcBe;
    assert.equal(hookPipelines("frc"), "ok webgpu");
    frcBe.createRenderPipeline({ material: {}, object: {}, geometry: { attributes: {} }, context: {} });
    assert.equal(window.__frc.pipes.length, 1);
    assert.equal(window.__frc.pipes[0].state, "race");
    assert.equal(window.__bpp, undefined, "the first-race branch does not start the boost counter");

    delete globalThis.GLX;
    assert.equal(hookPipelines(), "no three backend");
    assert.equal(hookPipelines("frc"), "no three backend");
  });
});

function lines(rel) {
  return read(rel).split("\n");
}

test("the three perf censuses import the one hook, and gpu-mem passes no ls", () => {
  const hookLines = lines("tools/lib/census-hooks.mjs");
  assert.equal(hookLines.filter((l) => l === "export function hookPipelines(extra) {").length, 1);
  assert.equal(hookLines.filter((l) => l === "export function tlxCensusInit({ stub, mobile, webgpu, ls } = {}) {").length, 1);
  const imported = 'import { hookPipelines } from "../lib/census-hooks.mjs";';
  for (const f of [
    "tools/perf/boost-press-census.mjs",
    "tools/perf/idle-pipeline-census.mjs",
    "tools/perf/first-race-census.mjs",
  ]) {
    const src = lines(f);
    assert.equal(src.filter((l) => l === imported).length, 1, f);
    assert.equal(src.filter((l) => l === "export function hookPipelines() {" || l === "function hookPipelines() {").length, 0, f);
  }
  assert.equal(lines("tools/perf/idle-pipeline-census.mjs").filter((l) => l === '  const hook = await page.evaluate(hookPipelines, "idle");').length, 1);
  assert.equal(lines("tools/perf/first-race-census.mjs").filter((l) => l.indexOf('hookPipelines("frc")') >= 0).length, 1);
  assert.equal(lines("tools/perf/boost-press-census.mjs").filter((l) => l === "  const hook = await page.evaluate(hookPipelines);").length, 1);
  assert.deepEqual(lines("tools/gfx/gpu-mem-census.mjs").filter((l) => l.indexOf("addInitScript(tlxCensusInit") >= 0),
    ["    await ctx.addInitScript(tlxCensusInit, { stub: !REAL_LINK, mobile: MOBILE, webgpu: WEBGPU });"]);
  assert.deepEqual(lines("tools/gfx/pass-census.mjs").filter((l) => l.indexOf("addInitScript(tlxCensusInit") >= 0),
    ["    await ctx.addInitScript(tlxCensusInit, { stub: !REAL_LINK, mobile: MOBILE, webgpu: WEBGPU, ls: LS });"]);
});
