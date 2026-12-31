/* glx-output-target — explicit final framebuffer + viewport (VR task 30).
 *
 * WHY: a WebXR layer needs the final pass in layer.framebuffer at the eye
 * viewport. The prior spike monkey-patched bindFramebuffer/viewport at runtime.
 * This file is the source-scan guard plus a recording-mock proof that
 * setOutputTarget routes the final pass, and that two clipped viewports do
 * not clear each other on the direct (post-off) path.
 *
 * Harness: tests/helpers/glx-mock.mjs (real glx.js against a recording WebGL2
 * mock) because the route is in present()/begin(), not a string we can pin.
 *
 * Run: node --test tests/unit/glx-output-target.test.mjs
 * (CI: re-fire after concurrency cancel on tip a9e7ed1fb post-#478 sync; still no XR.)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { bootGlx } from "../helpers/glx-mock.mjs";
import { ROOT } from "../helpers/root.mjs";

const GLX_DIR = path.join(ROOT, "js/render/glx");
const FILES = ["glx.js", "post.js", "shadow.js", "chunked.js"];
const MARKER = "glx-default-fb: reset only";
// Tripwire: every default-FB unbind in the four files. Bump only when a new
// class-(C) reset is added WITH the marker (or a site is removed).
// 11 → 9: sun, car and lamp depth maps share makeDepthTarget's one reset
// (js/render/glx/shadow.js). The runtime still unbinds after each map.
const RESET_ONLY_COUNT = 9;

function scanNullBinds() {
  const hits = [];
  for (const name of FILES) {
    const rel = "js/render/glx/" + name;
    const text = fs.readFileSync(path.join(GLX_DIR, name), "utf8");
    const lines = text.split("\n");
    lines.forEach((line, i) => {
      if (/bindFramebuffer\s*\([^)]*\bnull\b/.test(line) || /bindOverwrite\s*\(\s*null\s*\)/.test(line)) {
        hits.push({ rel, line: i + 1, text: line.trim() });
      }
    });
  }
  return hits;
}

test("every default-FB unbind is outputFBO() or a class-C reset marker", () => {
  const hits = scanNullBinds();
  assert.equal(hits.length, RESET_ONLY_COUNT,
    "bindFramebuffer(..., null) / bindOverwrite(null) count drifted — " +
    hits.map((h) => h.rel + ":" + h.line).join(", "));
  const bad = hits.filter((h) => !h.text.includes("outputFBO()") && !h.text.includes(MARKER));
  assert.deepEqual(bad, [],
    "unannotated default-FB binds:\n" + bad.map((h) => h.rel + ":" + h.line + "  " + h.text).join("\n"));
});

function stateOf(h) {
  const s = h.GLX.outputTargetState();
  return { fbo: !!s.fbo, vp: s.vp ? Array.from(s.vp) : null };
}

function lastFramebuffer(calls) {
  let fb = "unset";
  for (const [name, args] of calls) {
    if (name === "bindFramebuffer" && args.length >= 2) fb = args[1];
  }
  return fb;
}

function drawsOnNull(calls, enums) {
  let fb = null;
  const bad = [];
  for (const [name, args] of calls) {
    if (name === "bindFramebuffer" && args.length >= 2) {
      const target = args[0];
      if (target === enums.FRAMEBUFFER || target === enums.DRAW_FRAMEBUFFER) fb = args[1];
    }
    if (/^draw(Arrays|Elements)/.test(name) && (fb == null)) bad.push(name);
  }
  return bad;
}

test("setOutputTarget routes the final pass (glx-mock present)", () => {
  const h = bootGlx();
  assert.equal(typeof h.GLX.setOutputTarget, "function");
  assert.deepEqual(stateOf(h), { fbo: false, vp: null });
  const fboX = h.gl.createFramebuffer();
  h.GLX.setOutputTarget(fboX, { x: 10, y: 20, w: 300, h: 200 });
  assert.deepEqual(stateOf(h), { fbo: true, vp: [10, 20, 300, 200] });
  h.reset();
  h.GLX.begin(h.frame());
  h.GLX.present({});
  assert.equal(lastFramebuffer(h.calls), fboX, "final bindFramebuffer must be the output FBO");
  const vp = h.calls.filter((c) => c[0] === "viewport").map((c) => c[1]);
  assert.ok(vp.some((a) => a[0] === 10 && a[1] === 20 && a[2] === 300 && a[3] === 200),
    "final viewport must be the output rectangle; got " + JSON.stringify(vp.slice(-6)));
  const onNull = drawsOnNull(h.calls, h.enums);
  assert.deepEqual(onNull, [], "a draw landed on framebuffer null: " + onNull.join(","));
  h.GLX.clearOutputTarget();
  assert.deepEqual(stateOf(h), { fbo: false, vp: null });
});

test("two clipped viewports do not clear each other on the direct path", () => {
  const h = bootGlx();
  // Fail the next scene-target completeness check so createTargets disables post.
  h.answers.checkFramebufferStatus = () => 0;
  h.sandbox.innerWidth = 1400;
  h.canvas.clientWidth = 800;
  h.GLX.resize();
  assert.equal(h.GLX.hdrMode(), false, "need the direct (post-off) path for this clear test");
  const fboX = h.gl.createFramebuffer();
  h.GLX.setOutputTarget(fboX, { x: 0, y: 0, w: 100, h: 80 });
  h.reset();
  h.GLX.begin(h.frame());
  const scissor1 = h.calls.filter((c) => c[0] === "scissor").map((c) => c[1]);
  const enable = h.calls.filter((c) => c[0] === "enable").map((c) => c[1][0]);
  assert.ok(enable.includes(h.enums.SCISSOR_TEST), "begin() must scissor the clear when an output viewport is set");
  assert.ok(scissor1.some((a) => a[0] === 0 && a[1] === 0 && a[2] === 100 && a[3] === 80));
  h.GLX.setOutputTarget(fboX, { x: 100, y: 0, w: 100, h: 80 });
  h.reset();
  h.GLX.begin(h.frame());
  const lastScissor = [...h.calls].reverse().find((c) => c[0] === "scissor");
  assert.ok(lastScissor, "second begin() must scissor");
  assert.deepEqual(lastScissor[1], [100, 0, 100, 80]);
});

// #14934 E2 / E5: a missing clear leaves last frame's colour and depth under this one.
const IDENT = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const TRI = { pos: [0, 0, 0, 1, 0, 0, 0, 0, 1], nrm: [0, 1, 0, 0, 1, 0, 0, 1, 0], col: [1, 1, 1, 1, 1, 1, 1, 1, 1], idx: [0, 1, 2] };
/** From call `from` on, the clears that precede the first draw: mask, bound framebuffer, depth-write state, clear colour;
 *  plus the draw's framebuffer. State is walked since boot: glx.js caches depthMask, so an unchanged value is not re-sent. */
function clearsBeforeDraw(h, from) {
  const g = h.gl, clears = [];
  let fb = null, depthWrite = true, color = null;
  for (const [i, [name, a]] of h.calls.entries()) {
    if (name === "bindFramebuffer" && a[0] === g.FRAMEBUFFER) fb = a[1];
    else if (name === "depthMask") depthWrite = a[0];
    else if (name === "clearColor") color = a.slice();
    else if (i < from) continue;
    else if (name === "clear") clears.push({ mask: a[0], fb, depthWrite, color });
    else if (/^draw(Arrays|Elements)/.test(name)) return { clears, drawFb: fb };
  }
  assert.fail("no draw recorded");
}

for (const post of [true, false]) {
  test(`begin() clears colour and depth of the target the scene draws into, post ${post ? "on" : "off"}`, () => {
    const h = bootGlx({ extensions: ["EXT_color_buffer_float"] });
    if (!post) {
      h.answers.checkFramebufferStatus = () => 0;
      h.sandbox.innerWidth = 1400; h.canvas.clientWidth = 800;
      h.GLX.resize();
    }
    assert.equal(h.GLX.hdrMode(), post);
    const mesh = h.GLX.createMesh(TRI);
    for (const n of [1, 2]) {   // every frame, not only the first
      const from = h.calls.length;
      h.GLX.begin(h.frame({ fogColor: [0.5, 0.25, 0.125] }));
      h.GLX.draw(mesh, IDENT, {});
      const { clears, drawFb } = clearsBeforeDraw(h, from);
      assert.equal(clears.length, 1, `frame ${n}: one clear before the first draw`);
      const [c] = clears;
      assert.equal(c.mask, h.gl.COLOR_BUFFER_BIT | h.gl.DEPTH_BUFFER_BIT, "colour AND depth");
      assert.equal(c.fb, drawFb, "the cleared target is the one drawn into");
      assert.equal(drawFb !== null, post, "post draws the scene offscreen, the direct path on the canvas");
      assert.equal(c.depthWrite, true, "depth writes are on, or the depth clear is a no-op");
      assert.deepEqual(c.color, [0.5, 0.25, 0.125, 1], "cleared to the fog colour");
      h.GLX.present({});
    }
  });
}

test("the sun, car and lamp shadow passes each clear their own depth map before casting", () => {
  const h = bootGlx();
  const mesh = h.GLX.createMesh(TRI);
  const passes = [["shadowBegin", "shadowEnd"], ["carShadowBegin", "carShadowEnd"], ["lampShadowBegin", "lampShadowEnd"]];
  const maps = passes.map(([begin, end]) => {
    const from = h.calls.length;
    h.GLX[begin](IDENT, 0);
    h.GLX.castShadow(mesh, IDENT);
    const { clears, drawFb } = clearsBeforeDraw(h, from);
    assert.equal(clears.length, 1, begin + ": one clear before the first caster");
    assert.equal(clears[0].mask, h.gl.DEPTH_BUFFER_BIT, begin + ": the depth buffer");
    assert.ok(drawFb && clears[0].fb === drawFb, begin + ": the cleared map is the one cast into");
    assert.equal(clears[0].depthWrite, true, begin + ": depth writes are on, or the clear is a no-op");
    h.GLX[end]();
    return drawFb;
  });
  assert.equal(new Set(maps).size, 3, "three separate maps");
});

test("setRenderSizeOverride changes getSize via resize", () => {
  const h = bootGlx();
  h.GLX.setRenderSizeOverride({ width: 512, height: 256 });
  h.GLX.resize();
  assert.equal(h.GLX.width, 512);
  assert.equal(h.GLX.height, 256);
  h.GLX.setRenderSizeOverride(null);
});

test("a half-float-only device keeps bloom/godray targets on RGBA16F; R11F_G11F_B10F waits for EXT_color_buffer_float (iPhone GLX report)", () => {
  // EXT_color_buffer_half_float makes RGBA16F renderable but not R11F_G11F_B10F. Allocating
  // the slim format there left bloom level 0 incomplete, so post switched off untonemapped.
  const run = (extensions) => {
    const h = bootGlx({ extensions });
    h.GLX.begin(h.frame());
    return { h, r11: h.count("texImage2D", (a) => a[2] === h.gl.R11F_G11F_B10F), f16: h.count("texImage2D", (a) => a[2] === h.gl.RGBA16F) };
  };
  const half = run(["EXT_color_buffer_half_float"]);
  assert.equal(half.r11, 0, "no R11F_G11F_B10F target without EXT_color_buffer_float");
  assert.ok(half.f16 > 1, "bloom/godray fall back to RGBA16F");
  assert.equal(half.h.GLX.hdrMode(), true, "post stays on, HDR, on half-float-only");
  const full = run(["EXT_color_buffer_float"]);
  assert.ok(full.r11 > 0, "with the float extension the slim format is still used");
});

test("WebKit never invalidates the DEFAULT framebuffer; FBO targets keep theirs (iPhone GLX black-screen lead)", () => {
  // WebKit 280799 (Safari 18: one frame, then a black canvas) is triggered by invalidating the
  // default framebuffer, the one GLX path TLX never takes. Count, per UA, the invalidations
  // whose attachments are the default framebuffer's gl.COLOR / gl.DEPTH.
  const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
  const CHROME = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36";
  const count = (userAgent, opts = {}) => {
    const h = bootGlx({ userAgent, extensions: ["EXT_color_buffer_float"] });
    h.GLX.begin(h.frame()); h.GLX.present(opts); h.reset();
    h.GLX.begin(h.frame()); h.GLX.present(opts);
    const inv = h.calls.filter((c) => c[0] === "invalidateFramebuffer");
    return { all: inv.length, def: inv.filter((c) => c[1][1].some((a) => a === h.gl.COLOR || a === h.gl.DEPTH)).length };
  };
  const safari = count(IPHONE), chrome = count(CHROME);
  assert.equal(safari.def, 0, "Safari/WebKit: no default-framebuffer invalidation");
  // The iPhone is on the cover path, where post colour targets CLEAR instead (next test);
  // the scene-depth DontCare hint is still issued on a frame no pass reads depth in
  // (#13700 removed the present() tail's dead sceneFBO round trip, which ran on every frame).
  const noDepth = count(IPHONE, { ssao: 0, bloom: 0, godray: 0, reflect: 0, carReflect: 0, mist: 0 });
  assert.equal(noDepth.def, 0, "Safari/WebKit: no default-framebuffer invalidation (no-depth frame)");
  assert.ok(noDepth.all > 0, "Safari keeps an FBO DontCare hint (scene depth)");
  assert.ok(chrome.def > 0, "Chromium keeps the default-framebuffer hints");
});

// ---- Perf hunt 9: phone cover targets (iPhone GLX black canvas, candidate 1 + 2) ----
const IPHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const CHROME_UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36";

for (const [w, hgt] of [[640, 360], [360, 640]]) for (const flip of [true, false]) {
  test(`phone ${w}x${hgt} mirror samples its full exact-size target, flip=${flip}`, () => {
    const h = bootGlx({ userAgent: IPHONE_UA, extensions: ["EXT_color_buffer_float"] });
    h.GLX.setRenderSizeOverride({ width: w, height: hgt }); h.GLX.resize();
    assert.equal(h.GLX.width > h.GLX.height, w > hgt, "exercise the requested phone orientation");
    assert.equal(h.GLX.mirrorBegin(h.frame(), 160, 48), true);
    h.GLX.mirrorEnd(); h.GLX.mirrorRect([0.1, 0.1, 0.3, 0.15], flip);
    h.GLX.begin(h.frame()); h.reset(); h.GLX.present({ ssao: 0.5, bloom: 0.5 });
    let program = null; const scales = [], flips = [];
    for (const [name, args] of h.calls) {
      if (name === "useProgram") program = args[0];
      const isMirror = program?.shaders?.some(s => s.source?.includes("mix(vUV.x, 1.0 - vUV.x, uFlip)"));
      if (isMirror && name === "uniform2f" && args[0]?.name === "uUVScale") scales.push(args.slice(1));
      if (isMirror && name === "uniform1f" && args[0]?.name === "uFlip") flips.push(args[1]);
    }
    assert.deepEqual(scales, [[1, 1]], "main square-cover UV scale must not crop the mirror");
    assert.deepEqual(flips, [flip ? 1 : 0]);
  });
}

function presentCalls(userAgent) {
  const h = bootGlx({ userAgent, extensions: ["EXT_color_buffer_float"] });
  h.GLX.begin(h.frame()); h.reset();
  h.GLX.present({ ssao: 0.5, bloom: 0.5 });
  return h;
}
/** Every draw present() issues on an FBO, with what happened to its colour since the bind. */
function fboDraws(h) {
  const g = h.gl;
  let fb = null, inv = false, clr = false;
  const out = [];
  for (const [name, a] of h.calls) {
    if (name === "bindFramebuffer" && (a[0] === g.FRAMEBUFFER || a[0] === g.DRAW_FRAMEBUFFER)) { fb = a[1]; inv = false; clr = false; }
    else if (name === "invalidateFramebuffer" && a[0] === g.FRAMEBUFFER && a[1].includes(g.COLOR_ATTACHMENT0)) inv = true;
    else if (name === "clear" && (a[0] & g.COLOR_BUFFER_BIT)) clr = true;
    else if (/^draw(Arrays|Elements)/.test(name) && fb) out.push({ fb, inv, clr });
  }
  return out;
}
const steps = (h, name) => h.calls.filter((c) => c[0] === "uniform2f" && c[1][0] && c[1][0].name === name).map((c) => [c[1][1], c[1][2]]);

// #14934 E3 / E7: what each pass draws INTO and what it SAMPLES, from the whole call stream since boot (sampler
// uniforms and texture units persist, and the uniform caches skip a repeat upload).
function drawLog(h) {
  const g = h.gl, attached = new Map(), unitTex = [], uniforms = new Map(), out = [];
  let prog = null, fb = null, unit = 0;
  for (const [name, a] of h.calls) {
    if (name === "useProgram") prog = a[0];
    else if (name === "bindFramebuffer" && (a[0] === g.FRAMEBUFFER || a[0] === g.DRAW_FRAMEBUFFER)) fb = a[1];
    else if (name === "framebufferTexture2D" && a[1] === g.COLOR_ATTACHMENT0) attached.set(fb, a[3]);
    else if (name === "activeTexture") unit = a[0] - g.TEXTURE0;
    else if (name === "bindTexture" && a[0] === g.TEXTURE_2D) unitTex[unit] = a[1];
    else if (name.startsWith("uniform") && a[0]) {
      if (!uniforms.has(prog)) uniforms.set(prog, {});
      uniforms.get(prog)[a[0].name] = a.slice(1);
    } else if (/^draw(Arrays|Elements)/.test(name)) {
      const u = { ...uniforms.get(prog) }, tex = unitTex.slice();
      out.push({ fb, into: attached.get(fb), u, sampled: (n) => tex[u[n][0]] });
    }
  }
  return out;
}
/** One frame's draws; `using(name)` picks those of the program that was sent the uniform `name`. */
function postFrame(opts) {
  const h = bootGlx({ userAgent: CHROME_UA, extensions: ["EXT_color_buffer_float"] });
  h.GLX.begin(h.frame());
  h.GLX.present(opts);
  const draws = drawLog(h);
  return { draws, using: (name) => draws.filter((d) => name in d.u) };
}

test("present() draws the composite once, and FXAA resolves that image to the canvas (#14934 E3)", () => {
  const { draws, using } = postFrame({ ssao: 0.5, bloom: 0.5 });
  const comp = using("uHaveGodray");
  assert.equal(comp.length, 1, "one composite draw");
  assert.ok(comp[0].fb && comp[0].into, "into the LDR target");
  const last = draws.at(-1);
  assert.equal(last.fb, null, "the last draw lands on the canvas");
  assert.equal(draws.at(-2), comp[0], "straight after the composite");
  assert.equal(last.sampled("uTex"), comp[0].into, "and samples what the composite wrote");
});

test("the composite samples the SSAO and god-ray results when they ran, neutral textures when they did not (#14934 E7)", () => {
  const on = postFrame({ ssao: 0.5, godray: 0.5, bloom: 0 });
  const [comp] = on.using("uHaveGodray");
  const [ao] = on.using("uSunVS"), [gr] = on.using("uHgAniso");
  assert.ok(ao && ao.into, "the SSAO pass drew into a texture");
  assert.ok(gr && gr.into, "the god-ray pass drew into a texture");
  assert.equal(comp.sampled("uSSAO"), ao.into, "SSAO reaches the image");
  assert.ok(comp.u.uAOTexel.every((v) => v > 0), "a zero texel makes the shader skip the AO fetch");
  assert.equal(comp.sampled("uGodray"), gr.into, "god rays reach the image");
  assert.deepEqual(comp.u.uHaveGodray, [1], "and the shader is told to read them");

  const off = postFrame({ ssao: 0, contact: 0, godray: 0, bloom: 0 });
  assert.equal(off.using("uSunVS").length + off.using("uHgAniso").length, 0, "neither pass ran");
  const [plain] = off.using("uHaveGodray");
  const targets = new Set(off.draws.map((d) => d.into));
  for (const n of ["uSSAO", "uGodray"]) {
    assert.ok(plain.sampled(n), n + " still has a complete texture");
    assert.equal(targets.has(plain.sampled(n)), false, n + " is not a render target");
  }
  assert.notEqual(plain.sampled("uSSAO"), plain.sampled("uGodray"), "white (no occlusion) and black (no light) differ");
  assert.deepEqual([plain.u.uAOTexel, plain.u.uHaveGodray], [[0, 0], [0]]);
});

test("phone cover targets are cleared, never DontCare'd, so the area outside the w×h rect is defined", () => {
  // A square max(w,h)² cover is drawn only inside its viewport, while the next pass's taps cross the
  // edge. Whole-attachment invalidation left that area undefined per frame on ANGLE-Metal (NaN in RGBA16F).
  const h = presentCalls(IPHONE_UA);
  const draws = fboDraws(h);
  assert.ok(draws.length >= 8, "present() drew the SSAO + bloom passes on FBOs; got " + draws.length);
  assert.equal(draws.filter((d) => d.inv).length, 0, "no post pass draws into a colour attachment it invalidated");
  assert.ok(draws.filter((d) => d.clr).length >= 8, "the overwrite passes start from a full clear");
  assert.ok(h.count("clearColor", (c) => c.every((x) => x === 1)) > 0, "the SSAO targets clear to 1 (no occlusion bleeds in)");
  assert.ok(h.count("clearColor", (c) => c.every((x) => x === 0)) > 0, "colour targets clear to 0");
});

test("desktop post passes keep the DontCare hint and issue no clear (call stream unchanged off the cover path)", () => {
  const h = presentCalls(CHROME_UA);
  const draws = fboDraws(h);
  assert.equal(h.count("clear"), 0, "present() issues no clear on desktop");
  assert.equal(h.count("clearColor"), 0, "present() sets no clear colour on desktop");
  assert.ok(draws.filter((d) => d.inv).length >= 8, "desktop overwrite passes still invalidate first");
});

test("tap texels are one PHYSICAL texel: square on a phone cover, logical on desktop", () => {
  // vUV is physical UV (p * uUVScale), so a step of 1/logical overshoots by alloc/logical on a cover.
  const phone = presentCalls(IPHONE_UA);
  const W = phone.GLX.width, H = phone.GLX.height;
  assert.notEqual(W, H, "need a non-square logical size");
  const pDir = steps(phone, "uDir"), pAO = steps(phone, "uAOTexel"), pTex = steps(phone, "uTexel");   // bloom + FXAA (SSAO no longer uploads one, #10308)
  assert.ok(pDir.length >= 2 && pTex.length >= 8, "blur + bloom + FXAA steps recorded");
  assert.equal(pDir[0][0], pDir[1][1], "SSAO blur: H step == V step on the square half-res cover");
  assert.equal(pAO[0][0], pAO[0][1], "AO grid texel is square on the cover");
  assert.deepEqual(pTex.filter((t) => t[0] !== t[1]), [], "bloom + FXAA texels are square on the cover");
  const desk = presentCalls(CHROME_UA);
  const dW = desk.GLX.width, dH = desk.GLX.height;
  const half = (a) => Math.max(1, Math.floor(a / 2));
  const dDir = steps(desk, "uDir"), dTex = steps(desk, "uTexel");
  assert.deepEqual([dDir[0][0], dDir[1][1]], [1 / half(dW), 1 / half(dH)], "desktop SSAO blur: logical half-res texel");
  assert.deepEqual(steps(desk, "uAOTexel")[0], [1 / half(dW), 1 / half(dH)], "desktop AO grid: logical half-res texel");
  assert.deepEqual(dTex[0], [1 / half(dW), 1 / half(dH)], "desktop first bloom downsample: 1/level-0 size");
  assert.deepEqual(dTex[dTex.length - 1], [1 / dW, 1 / dH], "desktop FXAA: 1/render size");
});

// F3 (#3115): GLX SSR must march at half-res (WGX already does), not inside the
// full-res composite. Cost model: march fragment work ∝ pixels; half-res is 1/4.
test("GLX SSR is a half-res pass, not a full-res composite march (F3 #3115)", () => {
  const postSrc = fs.readFileSync(path.join(GLX_DIR, "shaders/glsl-post.js"), "utf8");
  const compStart = postSrc.indexOf("const COMPOSITE_FS = `");
  const compEnd = postSrc.indexOf("`;", postSrc.indexOf("outColor = vec4(", compStart));
  assert.ok(compStart > 0 && compEnd > compStart, "COMPOSITE_FS located");
  const composite = postSrc.slice(compStart, compEnd);
  // Index lookups (not source-pin asserts) — Cursor ratchets may only lower.
  const marchInComposite = composite.indexOf("for (int i = 0; i < 24");
  assert.ok(marchInComposite < 0,
    "SSR march must leave COMPOSITE_FS (full-res) for a half-res SSR_FS pass");
  const ssrFsAt = postSrc.indexOf("const SSR_FS = `");
  assert.ok(ssrFsAt > 0, "SSR_FS half-res pass shader exists");

  const h = bootGlx({ userAgent: CHROME_UA, extensions: ["EXT_color_buffer_float"] });
  const ident = new Float32Array(16);
  ident[0] = ident[5] = ident[10] = ident[15] = 1;
  const frame = h.frame({
    proj: ident, invProj: ident, upViewDir: [0, 1, 0], viewProj: ident, invViewProj: ident,
  });
  h.GLX.begin(frame);
  h.reset();
  h.GLX.present({
    reflect: 0.5, carReflect: 0.05, ssao: 0, bloom: 0, godray: 0, mist: 0,
  });
  const W = h.GLX.width, H = h.GLX.height;
  const halfW = Math.max(1, Math.floor(W / 2)), halfH = Math.max(1, Math.floor(H / 2));
  const halfViewports = h.calls.filter((c) =>
    c[0] === "viewport" && c[1][0] === 0 && c[1][1] === 0 && c[1][2] === halfW && c[1][3] === halfH);
  assert.ok(halfViewports.length >= 1,
    `SSR must draw at half-res ${halfW}x${halfH}; full-res composite alone paid ${W * H} march pixels`);
  // Cost proof: half-res pixels are ≤ 1/4 of the composite's full-res coverage.
  assert.ok(halfW * halfH * 4 <= W * H + 3,
    `half-res SSR pixels ${halfW * halfH} must be ≤ 1/4 of full-res ${W * H}`);
});

// ---- GLX rows of the rendering hunt RL-1118 (#5777).
//
// R10: the particles' sun term is KEY LIGHT-scaled (frameDecalSun), as the
//      decals and TLX (tsl-fx updateFrame). GLX uploaded the raw frame sun, so
//      spray at night (keyMul 0.29) was 3.4x TLX's.
// R12: the rear-view mirror's depth attachment is DontCare'd when its pass
//      ends (begin() clears it next frame), as TLX and WGX discard theirs.

function particleSun(tune) {
  const h = bootGlx({ extensions: ["EXT_color_buffer_float"] });
  h.GLX.begin(h.frame({ sunColor: [1, 0.8, 0.6], tune }));
  h.reset();
  h.GLX.drawParticles(new Float32Array(400).fill(1), 400, false, true);
  const up = h.calls.filter((c) => c[0] === "uniform3fv" && c[1][0] && c[1][0].name === "uSunColor");
  assert.equal(up.length, 1, "one particle sun upload");
  return Array.from(up[0][1][1]);
}

test("R10: GLX particles upload sunColor * keyMul", () => {
  const near = (a, b) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < 1e-6);
  assert.ok(near(particleSun(null), [1, 0.8, 0.6]), "no tune: the frame sun");
  const night = particleSun({ keyMul: 0.29 });
  assert.ok(near(night, [0.29, 0.232, 0.174]), "keyMul 0.29 scales it: got " + night);
});

test("R12: mirror end DontCares the mirror depth before the mip rebuild", () => {
  const h = bootGlx({ extensions: ["EXT_color_buffer_float"] });
  assert.equal(h.GLX.mirrorBegin(h.frame(), 160, 48), true);
  h.reset();
  h.GLX.mirrorEnd();
  const i = h.calls.findIndex((c) => c[0] === "invalidateFramebuffer"
    && c[1][1].length === 1 && c[1][1][0] === h.gl.DEPTH_ATTACHMENT);
  assert.ok(i >= 0, "mirrorEnd invalidates DEPTH_ATTACHMENT");
  const bind = h.calls.slice(0, i).filter((c) => c[0] === "bindFramebuffer").pop();
  assert.ok(bind && bind[1][1], "with the mirror FBO (not the default framebuffer) bound");
  const mip = h.calls.findIndex((c) => c[0] === "generateMipmap");
  assert.ok(mip > i, "before generateMipmap");
  // An aborted pass (begin threw) never ended: nothing to invalidate.
  h.reset(); h.GLX.mirrorEnd();
  assert.equal(h.calls.filter((c) => c[0] === "invalidateFramebuffer").length, 0, "no open pass: no call");
});


// #6577 row 8 (batch #6756): GLX per-frame churn. drawDrivingLine re-sent its 7 uniforms every call (uStr a constant
// 1.6); drawParticles allocated a fresh {data, epoch, count} resident record on every upload. Uniforms persist per
// program, so an identical second call issues no uniform1f/uniform3fv; a palette refilled IN PLACE (driving-line.js
// reuses one Float32Array) must still reach the shader.
const named = (name) => (a) => a[0] && a[0].name === name;

test("two identical drawDrivingLine calls set the line uniforms once; an in-place palette refill re-sends the colours", () => {
  const h = bootGlx();
  h.GLX.begin(h.frame());
  const verts = new Float32Array(7 * 4), cols = new Float32Array([0.1, 0.95, 0.35, 1, 0.72, 0.1, 1, 0.12, 0.1]);
  const opts = { speed: 40, cornersOnly: false, cols, opacity: 1 };
  h.reset();
  assert.equal(h.GLX.drawDrivingLine(verts, 4, true, opts), true);
  assert.equal(h.count("uniform1f"), 4, "first call: speed, cornersOnly, opacity, strength");
  assert.equal(h.count("uniform3fv"), 3, "first call: the three colours");
  h.reset();
  h.GLX.drawDrivingLine(verts, 4, false, opts);
  assert.equal(h.count("uniform1f"), 0, "an identical second call re-sends no scalar");
  assert.equal(h.count("uniform3fv"), 0, "an identical second call re-sends no colour");
  assert.equal(h.count("uniformMatrix4fv"), 1, "the view-projection still goes every call");
  h.reset();
  opts.speed = 55; cols[0] = 0.39;   // setPalette refills the same array
  h.GLX.drawDrivingLine(verts, 4, false, opts);
  assert.equal(h.count("uniform1f"), 1, "only the changed speed");
  assert.equal(h.count("uniform1f", named("uPlayerSpeed")), 1);
  assert.equal(h.count("uniform3fv"), 3, "an in-place palette change reaches the shader");
  h.reset();
  h.GLX.drawDrivingLine(verts, 4, false, { speed: 55, cols: null, opacity: 1 });
  assert.equal(h.count("uniform3fv"), 3, "the F1 GREEN fallback replaces the custom palette");
  h.reset();
  h.GLX.drawDrivingLine(verts, 4, false, { speed: 55, opacity: 1 });
  assert.equal(h.count("uniform3fv"), 0, "the fallback compares by value too");
});

test("mobile GLX amortizes particle buffer growth and uploads only the live prefix after re-init", () => {
  const h = bootGlx({ userAgent: "iPhone" });
  assert.equal(h.GLX.mobileTier, true);
  const data = new Float32Array(140 * 60);
  h.GLX.begin(h.frame());
  h.reset();
  let bytes = 0;
  h.answers.bufferData = (_, size) => { bytes = size; };
  for (let n = 60; n <= data.length; n += 60) {
    h.GLX.drawParticles(data, n, false, true);
    assert.ok(bytes >= n * 4 && bytes <= data.byteLength);
    const [, args] = h.calls.findLast(([name]) => name === "bufferSubData");
    assert.equal(args[2], data);
    assert.equal(args[4], n);
  }
  assert.ok(h.count("bufferData") <= 25, "avoid reallocating at every rain streak");
  assert.equal(h.count("drawArrays"), 140);
  assert.equal(h.count("bufferSubData"), 140);
  assert.equal(h.GLX.init(h.canvas), true);
  h.GLX.begin(h.frame());
  h.reset();
  h.GLX.drawParticles(data, data.length, false, false);
  assert.equal(h.count("bufferData"), 1);
  assert.equal(h.count("bufferSubData"), 1);
});

test("repeated particle uploads reuse the resident record and still upload changed data", () => {
  const h = bootGlx();
  h.GLX.begin(h.frame());
  const a = new Float32Array(60).fill(1);
  h.reset();
  h.GLX.drawParticles(a, 60, false, true);
  assert.equal(h.count("bufferSubData"), 1, "first upload");
  h.reset();
  h.GLX.drawParticles(a, 60, false, false);
  assert.equal(h.count("bufferSubData"), 0, "resident and clean: no upload");
  h.reset();
  h.GLX.drawParticles(a, 60, false, true);
  assert.equal(h.count("bufferSubData"), 1, "dirty: a new epoch uploads");
  h.reset();
  h.GLX.drawParticles(a, 30, false, false);
  assert.equal(h.count("bufferSubData"), 1, "a count change uploads");
});
