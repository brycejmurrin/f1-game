/* glx-failure-paths — a throw inside a GLX entry point must not leave GL state stuck.
 *
 * R2-GW-2: createTexture() sets UNPACK_FLIP_Y / PREMULTIPLY true around texImage2D; a throw left both set and
 *   leaked the GL texture.
 *
 * Harness: tests/helpers/glx-mock.mjs (the real glx.js against a recording WebGL2 mock).
 * Run: node --test tests/unit/glx-failure-paths.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { bootGlx } from "../helpers/glx-mock.mjs";

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

test("reflected draws correct facing with culling disabled and restore the following draw", () => {
  const h = bootGlx(), seen = [];
  let facing = h.gl.CCW, culling = true;
  h.answers.frontFace = (mode) => { facing = mode; };
  h.answers.enable = (mode) => { if (mode === h.gl.CULL_FACE) culling = true; };
  h.answers.disable = (mode) => { if (mode === h.gl.CULL_FACE) culling = false; };
  h.answers.drawElements = () => seen.push({ facing, culling });
  const mesh = { vao: {}, count: 3, indexType: h.gl.UNSIGNED_SHORT };
  const model = [...IDENTITY];
  h.GLX.begin(h.frame()); h.reset();
  h.GLX.draw(mesh, model);
  assert.equal(h.count("frontFace"), 0, "positive determinant adds no facing calls");
  model[0] = -1;
  h.GLX.draw(mesh, model, { doubleSided: true });
  assert.deepEqual(seen[1], { facing: h.gl.CW, culling: false }, "double-sided reflected draw keeps outward faces front-facing");
  assert.equal(h.count("frontFace"), 1, "a reflected draw leaves CW set for the next reflected one (#5777 R12b)");
  model[0] = 1;
  h.GLX.draw(mesh, model);
  assert.deepEqual(seen[2], { facing: h.gl.CCW, culling: true }, "following draw inherits normal facing and culling");
  assert.equal(h.count("frontFace"), 2, "only the reflected draw changes facing");
  model[0] = -1; model[5] = -1;
  h.GLX.draw(mesh, model);
  assert.equal(h.count("frontFace"), 2, "two reflected axes preserve orientation");
});

test("a throwing reflected draw leaves CW cached, and the next frame's begin() restores counter-clockwise facing", () => {
  const h = bootGlx();
  let facing = h.gl.CCW, fault = true;
  h.answers.frontFace = (mode) => { facing = mode; };
  h.answers.drawElements = () => { if (fault) { assert.equal(facing, h.gl.CW); throw new Error("draw fault"); } };
  const model = [...IDENTITY]; model[0] = -1;
  const mesh = { vao: {}, count: 3, indexType: h.gl.UNSIGNED_SHORT };
  h.GLX.begin(h.frame()); h.reset();
  assert.throws(() => h.GLX.draw(mesh, model), /draw fault/);
  assert.equal(facing, h.gl.CW, "cache and GL agree on CW after the throw");
  h.GLX.begin(h.frame());
  assert.equal(facing, h.gl.CCW, "begin() re-asserts the renderer default");
  fault = false; h.reset();
  h.GLX.draw(mesh, model);
  assert.equal(h.count("frontFace"), 1, "the cache was resynced with GL: the next reflected draw flips again");
});

// #5777 R12b: the garage floor draws its mirrored car and wheels as ONE run of reflected draws. The bracket issued
// CW + CCW per draw (10 calls for 5 draws); the cache issues CW once and CCW once, at the next unreflected draw.
test("a run of reflected draws flips facing once each way (#5777 R12b)", () => {
  const h = bootGlx();
  const mesh = { vao: {}, count: 3, indexType: h.gl.UNSIGNED_SHORT };
  const mirrored = [...IDENTITY]; mirrored[5] = -1;
  h.GLX.begin(h.frame()); h.reset();
  for (let i = 0; i < 5; i++) h.GLX.draw(mesh, mirrored, { doubleSided: i > 0 });
  h.GLX.draw(mesh, [...IDENTITY]);
  assert.deepEqual(h.calls.filter(([name]) => name === "frontFace").map(([, args]) => args[0]), [h.gl.CW, h.gl.CCW]);
});

// CW must never leak out of draw(): every other rasterising entry restores CCW before it draws.
test("entry points after a reflected draw rasterise counter-clockwise (#5777 R12b)", () => {
  const h = bootGlx();
  let facing = h.gl.CCW;
  const seen = [];
  h.answers.frontFace = (mode) => { facing = mode; };
  h.answers.drawArrays = h.answers.drawElementsInstanced = () => seen.push(facing);
  const mesh = { vao: {}, count: 3, indexType: h.gl.UNSIGNED_SHORT };
  const mirrored = [...IDENTITY]; mirrored[0] = -1;
  const entries = {
    drawSky: () => h.GLX.drawSky(h.frame().sky || { invViewProj: [...IDENTITY], zenith: [0, 0, 1], horizon: [1, 1, 1], sunDir: [0, 1, 0], sunColor: [1, 1, 1] }),
    drawParticles: () => h.GLX.drawParticles(new Float32Array(60), 60, false, true),
    present: () => h.GLX.present(),
    mirrorEnd: () => h.GLX.mirrorEnd(),
  };
  for (const [name, run] of Object.entries(entries)) {
    if (name === "mirrorEnd") assert.equal(h.GLX.mirrorBegin(h.frame(), 256, 128), true, "the mirror pass opens");
    else h.GLX.begin(h.frame());
    h.GLX.draw(mesh, mirrored);
    assert.equal(facing, h.gl.CW, name + ": precondition, the reflected draw left CW");
    seen.length = 0;
    try { run(); } catch (_) { /* a mock-side throw past the restore still proves the restore ran first */ }
    assert.equal(facing, h.gl.CCW, name + " restores CCW");
    assert.ok(seen.every((f) => f === h.gl.CCW), name + " rasterises CCW");
  }
});

test("R2-GW-2: createTexture resets the UNPACK flags and deletes the texture when texImage2D throws", () => {
  const h = bootGlx();
  h.answers.texImage2D = () => { throw new Error("closed ImageBitmap"); };
  h.reset();
  let r = "unset";
  try { r = h.GLX.createTexture({}); } catch (e) { r = "threw"; }
  assert.ok(r === null || r === "threw", "no texture handle is returned for a failed upload");
  const flags = h.calls.filter((c) => c[0] === "pixelStorei" &&
    (c[1][0] === h.enums.UNPACK_FLIP_Y_WEBGL || c[1][0] === h.enums.UNPACK_PREMULTIPLY_ALPHA_WEBGL));
  const last = (e) => [...flags].reverse().find((c) => c[1][0] === e);
  assert.equal(last(h.enums.UNPACK_FLIP_Y_WEBGL)[1][1], false, "FLIP_Y must end false");
  assert.equal(last(h.enums.UNPACK_PREMULTIPLY_ALPHA_WEBGL)[1][1], false, "PREMULTIPLY must end false");
  assert.equal(h.count("deleteTexture"), h.count("createTexture") || 1, "the texture is deleted");
});

test("storage-denied context losses keep the two-reload budget across page boots", () => {
  let inheritedName = "";
  for (let loss = 1; loss <= 3; loss++) {
    const h = bootGlx(), overlays = [];
    h.sandbox.name = inheritedName;
    h.sandbox.__apexErrors = [];
    h.sandbox.sessionStorage.getItem = h.sandbox.sessionStorage.setItem = () => { throw new Error("storage denied"); };
    h.sandbox.__apexReportError = (_kind, error) => overlays.push(error.message);
    let reloads = 0;
    h.sandbox.location.reload = () => { reloads++; };
    // A boot timer is not a clean race: the marker must survive every boot callback.
    for (const timer of h.sandbox.__timers.splice(0)) timer();
    h.loseContext();
    inheritedName = h.sandbox.name;
    assert.equal(inheritedName, "apex26.ctxLostReloads=" + loss);
    for (const timer of h.sandbox.__timers.splice(0)) timer();
    assert.equal(reloads, loss <= 2 ? 1 : 0, "only the first two boots automatically reload");
    h.restoreContext();
    assert.equal(reloads, loss <= 2 ? 2 : 0, "restore obeys the same exhausted budget");
    assert.equal(overlays.length, 0, "past the budget: ring only, not the full-screen overlay hook");
    assert.equal(h.sandbox.__apexErrors.length, loss > 2 ? 1 : 0);
    if (loss > 2) assert.match(h.sandbox.__apexErrors[0].msg, /3 times/);
  }
});

test("GLX boot retains its retry marker until an explicit clean boundary", () => {
  for (const [before, count, after] of [
    ["apex26.ctxLostReloads=2", 2, ""],
    ["race-window\napex26.ctxLostReloads=2", 2, "race-window"],
    ["race-window", 0, "race-window"],
    ["apex26XctxLostReloads=2", 0, "apex26XctxLostReloads=2"],
    ["apex26.ctxLostReloads=x", 0, "apex26.ctxLostReloads=x"],
  ]) {
    const h = bootGlx();
    h.sandbox.name = before;
    const budget = h.sandbox.GfxEscalation;
    assert.equal(typeof budget.resetReloadBudget, "function", "the real shared owner is loaded");
    for (const timer of h.sandbox.__timers.splice(0)) timer();
    assert.equal(h.sandbox.name, before, "boot callbacks cannot clear a recovery episode");
    assert.equal(budget.reloadCount(), count);
    budget.resetReloadBudget();
    assert.equal(h.sandbox.name, after, "clean boundary removes only the owned suffix");
    assert.equal(budget.reloadCount(), 0);
    assert.equal(h.sandbox.sessionStorage.getItem("apex26.ctxLostReloads"), null);
    assert.equal(budget.nextReloadCount(), 1, "a clean race restores the first recovery attempt");
    assert.equal(h.sandbox.sessionStorage.getItem("apex26.ctxLostReloads"), "1");
  }
});

test("GLX retries incomplete scene and multisample targets on the next render size", () => {
  for (const failedTarget of ["scene", "multisample"]) {
    const h = bootGlx({ extensions: ["EXT_color_buffer_float"] });
    const samples = h.GLX.msaa();
    assert.ok(samples > 1);
    const healthy = h.answers.checkFramebufferStatus;
    let checks = 0;
    h.answers.checkFramebufferStatus = () => ++checks === (failedTarget === "scene" ? 1 : 2) ? 0 : healthy();
    h.GLX.setRenderSizeOverride({ width: 320, height: 240 });
    h.GLX.resize();
    assert.equal(h.GLX.msaa(), 0);
    assert.equal(h.GLX.hdrMode(), failedTarget === "multisample");
    h.reset();
    h.GLX.resize();
    assert.equal(h.count("createTexture"), 0, "a stable size keeps the fallback");
    h.GLX.setRenderSizeOverride({ width: 256, height: 192 });
    h.GLX.resize();
    assert.equal(h.GLX.hdrMode(), true);
    assert.equal(h.GLX.msaa(), samples);
  }
});

// #11643 R3: each god-ray FBO is checked right after its own attach, and an incomplete
// one reaches abandonTargets (post off, its texture freed). The god-ray pair is the only
// half-size RGB texImage2D allocated under an already-bound FBO (bloom creates its FBO after).
test("an incomplete god-ray FBO abandons the post targets (#11643)", () => {
  const run = (failFbo) => {
    const h = bootGlx({ extensions: ["EXT_color_buffer_float"] });
    let bound = null;
    const healthy = h.answers.checkFramebufferStatus;
    h.answers.bindFramebuffer = (_t, fbo) => { bound = fbo; };
    h.answers.checkFramebufferStatus = () => (failFbo && bound?.fbo === failFbo.fbo ? 0 : healthy());
    h.reset();
    h.GLX.setRenderSizeOverride({ width: 320, height: 240 });
    h.GLX.resize();
    const c = h.calls;
    const godray = [];
    for (let i = 0; i < c.length; i++) {
      const [n, a] = c[i];
      if (n !== "texImage2D" || a[3] !== 160 || a[4] !== 120 || a[6] !== h.gl.RGB) continue;
      const fb = c.slice(0, i).findLast(([m]) => /Framebuffer$/.test(m));
      if (fb[0] === "bindFramebuffer") godray.push(fb[1][1]);
    }
    // The attach that follows each god-ray texture, and the check that follows that attach.
    const attachOf = (fbo) => {
      const i = c.findIndex(([n, a], j) => n === "framebufferTexture2D" && j > 0 &&
        c.slice(0, j).findLast(([m]) => m === "bindFramebuffer")[1][1]?.fbo === fbo.fbo);
      return { tex: c[i][1][3], checkedNext: c.slice(i + 1).findIndex(([n]) => n === "checkFramebufferStatus") <
        Math.max(0, c.slice(i + 1).findIndex(([n]) => n === "framebufferTexture2D")) };
    };
    return { h, godray, attachOf };
  };
  const ok = run(null);
  assert.equal(ok.h.GLX.hdrMode(), true);
  assert.equal(ok.godray.length, 2, "found the god-ray FBO pair");
  for (const fbo of ok.godray) {
    assert.ok(ok.attachOf(fbo).checkedNext, "the god-ray FBO is checked before the next attach");
    const bad = run(fbo);
    assert.equal(bad.h.GLX.hdrMode(), false, "an incomplete god-ray FBO disables post");
    const { tex } = bad.attachOf(fbo);   // fbo ids are deterministic per boot
    assert.ok(bad.h.count("deleteTexture", (a) => a[0] === tex) > 0, "abandonTargets frees the god-ray texture");
  }
});

test("GLX matches the first present viewport to the canvas when SGSR fails and recovers (#9694)", () => {
  const h = bootGlx({ extensions: ["EXT_color_buffer_float"] });
  const resize = (width, height) => {
    h.canvas.clientWidth = h.sandbox.innerWidth = width;
    h.canvas.clientHeight = h.sandbox.innerHeight = height;
    h.GLX.resize();
  };
  const present = () => {
    h.reset();
    h.GLX.begin(h.frame());
    h.GLX.present({ bloom: 0 });
    const viewport = h.calls.findLast(([name]) => name === "viewport")[1];
    return { backing: [h.canvas.width, h.canvas.height], viewport };
  };

  resize(800, 450);
  h.GLX.setRenderScale(0.7);
  h.GLX.setSpatialUpscale(true);
  assert.deepEqual(present(), { backing: [800, 450], viewport: [0, 0, 800, 450] });

  const healthy = h.answers.checkFramebufferStatus;
  let checks = 0;
  h.answers.checkFramebufferStatus = () => ++checks === 1 ? 0 : healthy();
  resize(1000, 500);
  assert.equal(h.GLX.hdrMode(), false);
  assert.deepEqual(present(), { backing: [700, 350], viewport: [0, 0, 700, 350] });

  h.answers.checkFramebufferStatus = healthy;
  h.reset();
  h.GLX.resize();
  assert.equal(h.count("createTexture"), 0, "a stable size keeps the fallback");

  resize(1200, 600);
  assert.equal(h.GLX.hdrMode(), true);
  assert.deepEqual([h.GLX.width, h.GLX.height], [840, 420], "the scene remains scaled");
  assert.deepEqual(present(), { backing: [1200, 600], viewport: [0, 0, 1200, 600] });
});

// #9038: shadow setup() kept the texture + FBO of every incomplete target for the
// context's life. Stub gl: the Nth checkFramebufferStatus answers incomplete.
async function shadowSetup(incompleteFrom) {
  const { default: fs } = await import("node:fs");
  const { default: vm } = await import("node:vm");
  const { seedLog } = await import("../helpers/seed-log.mjs");
  const { absSrc } = await import("../helpers/abs-src.mjs");
  const made = { tex: [], fbo: [] }, deleted = { tex: [], fbo: [] };
  let status = 0;
  const gl = new Proxy({
    FRAMEBUFFER_COMPLETE: 0x8cd5,
    createTexture: () => { const t = { tex: made.tex.length }; made.tex.push(t); return t; },
    createFramebuffer: () => { const f = { fbo: made.fbo.length }; made.fbo.push(f); return f; },
    deleteTexture: (t) => { deleted.tex.push(t); },
    deleteFramebuffer: (f) => { deleted.fbo.push(f); },
    checkFramebufferStatus: () => (++status >= incompleteFrom ? 0 : 0x8cd5),
    createSampler: () => ({}),
  }, { get: (t, k) => (k in t ? t[k] : (typeof k === "string" && /^[A-Z]/.test(k) ? 1 : () => {})) });
  const ctx = vm.createContext({ console, Float32Array, Math, Object });
  seedLog(ctx);
  ctx.GLXShaders = { DEPTH_FS: "", POST_VS: "", BLOCKER_FS: "" };
  const file = "js/render/glx/shadow.js";
  vm.runInContext(fs.readFileSync(new URL("../../" + file, import.meta.url), "utf8") + "\n;globalThis.__S = GLXShadow;", ctx, { filename: absSrc(file) });
  const noop = () => {};
  const S = ctx.__S.init({ gl, IS_MOBILE: false, useProg: noop, bindVAO: noop, setBlend: noop, setDepthMask: noop,
    setCull: noop, link: () => ({}), locs: () => ({}), ctxGone: () => false });
  return { S, made, deleted };
}

test("shadow setup frees incomplete car, lamp and blocker targets (#9038)", async () => {
  // Sun complete (status call 1), the three optional targets incomplete.
  const { S, made, deleted } = await shadowSetup(2);
  assert.equal(S.enabled, true);
  assert.equal(made.tex.length, 4);
  assert.deepEqual(deleted.tex, made.tex.slice(1), "car, lamp and blocker textures deleted");
  assert.deepEqual(deleted.fbo, made.fbo.slice(1), "car, lamp and blocker FBOs deleted");
  assert.equal(S.carTex, null); assert.equal(S.lampTex, null); assert.equal(S.blockerTex, null);
  assert.equal(S.carEnabled || S.lampEnabled || S.pcssEnabled, false);
});

test("an incomplete sun map frees its FBO and keeps the texture as the god-ray stand-in (#9038)", async () => {
  const { S, made, deleted } = await shadowSetup(1);
  assert.equal(S.enabled, false);
  assert.deepEqual(deleted.fbo, [made.fbo[0]], "the dead sun FBO is deleted");
  assert.deepEqual(deleted.tex, [], "post.js binds S.mapTex as the sampler2DShadow stand-in, so it stays");
  assert.equal(S.mapTex, made.tex[0]);
});

test("shadow setup with every target complete deletes nothing", async () => {
  const { S, deleted } = await shadowSetup(Infinity);
  assert.equal(S.enabled && S.carEnabled && S.lampEnabled && S.pcssEnabled, true);
  assert.deepEqual(deleted, { tex: [], fbo: [] });
});

for (const failure of ["vao", "matrix", "color", "upload"]) {
  test(`mirror skips only the failed pass when instance setup fails at ${failure}`, () => {
    const h = bootGlx(), g = h.GLX;
    const data = { pos: [0, 0, 0, 1, 0, 0, 0, 1, 0], nrm: new Float32Array(9), col: new Float32Array(12), idx: [0, 1, 2] };
    const colors = new Float32Array(3);
    const b = g.createInstancedBatch(data, Float32Array.from(IDENTITY), colors, { cellSize: 72 });
    const all = Array.from({ length: 6 }, () => [0, 0, 0, 1e6]);
    assert.equal(g.mirrorBegin(h.frame(), 256, 128), true);
    h.reset();
    const error = new RangeError("upload"), originals = { ...h.answers };
    const buffers = [];
    let attempts = 0;
    if (failure === "vao") h.answers.createVertexArray = () => null;
    h.answers.createBuffer = () => {
      if (++attempts === (failure === "matrix" ? 1 : failure === "color" ? 2 : 0)) return null;
      const buf = {};
      buffers.push(buf);
      return buf;
    };
    if (failure === "upload") h.answers.bufferData = (_, src) => { if (src === colors) throw error; };
    if (failure === "upload") assert.throws(() => g.cullInstances(b, all), e => e === error);
    else assert.equal(g.cullInstances(b, all), 0);
    Object.assign(h.answers, originals);
    delete h.answers.bufferData;
    g.drawInstanced(b, {});
    assert.equal(h.count("drawElementsInstanced"), 0, "draw must not retry with an unculled view");
    assert.equal(h.count("deleteVertexArray"), failure === "vao" ? 0 : 1);
    for (const buf of buffers) assert.equal(h.count("deleteBuffer", a => a[0] === buf), 1);
    if (failure !== "upload") assert.equal(h.count("vertexAttribPointer"), 0);
    g.mirrorEnd();
    g.begin(h.frame());
    g.drawInstanced(b, {});
    assert.equal(h.count("drawElementsInstanced"), 1, "camera batch remains usable");
    assert.equal(g.mirrorBegin(h.frame(), 256, 128), true);
    assert.equal(g.cullInstances(b, all), 1);
    g.drawInstanced(b, {});
    assert.equal(h.count("drawElementsInstanced"), 2, "next mirror pass retries");
    g.mirrorEnd();
    g.freeInstancedBatch(b);
  });
}
