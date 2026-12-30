/* glx-resize-hysteresis — a 1 px CSS/DPR jitter must not rebuild the post chain.
 *
 * WHY (#2153): GLX resize() rebuilt every post target (scene, depth, MSAA,
 * bloom chain, SSAO, godray, LDR) whenever present or render size moved by a
 * single pixel — the mobile URL bar or a fractional zoom. WGX already snaps a
 * ±1 px change back to the last applied size (wgx.js "1px CSS/DPR jitter must
 * not rebuild the swapchain"); GLX now does the same.
 *
 * Harness: tests/helpers/glx-mock.mjs (real glx.js on a recording WebGL2 mock).
 * A post-chain rebuild is observed as createFramebuffer calls.
 *
 * Run: node --test tests/unit/glx-resize-hysteresis.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { bootGlx } from "../helpers/glx-mock.mjs";

// Resize the mock's CSS box. The shared CanvasCssSize cache re-reads the box
// when the window viewport changes, so move innerWidth with it.
function setCss(h, w, hh) {
  h.canvas.clientWidth = w; h.canvas.clientHeight = hh;
  h.sandbox.innerWidth = w; h.sandbox.innerHeight = hh;
  h.GLX.resize();
}
const fbos = (h) => h.count("createFramebuffer");
const sizeOf = (h) => ({ width: h.GLX.width, height: h.GLX.height });

test("a ±1 px CSS jitter does not rebuild the post targets", () => {
  const h = bootGlx();
  setCss(h, 800, 400);
  const size0 = sizeOf(h);
  h.reset();
  for (let i = 0; i < 6; i++) setCss(h, i % 2 ? 801 : 800, i % 3 ? 400 : 401);
  assert.equal(fbos(h), 0, "1 px jitter reallocated framebuffers");
  assert.deepEqual(sizeOf(h), size0, "jitter moved the applied size");
});

test("a real change (≥ 2 px) still rebuilds, once", () => {
  const h = bootGlx();
  setCss(h, 800, 400);
  h.reset();
  setCss(h, 802, 400);
  assert.ok(fbos(h) > 0, "2 px change did not rebuild the post targets");
  assert.equal(h.GLX.width, 802);
  const after = fbos(h);
  setCss(h, 802, 400);
  assert.equal(fbos(h), after, "an unchanged size rebuilt again");
});

test("#3311 equal-pixel orientation swap does not rebuild post targets on mobile", () => {
  // forceMobileTier makes IS_MOBILE true, so createTargets takes the square cover path in
  // createTargets — a 800×400 ↔ 400×800 transpose then fits without realloc.
  const h = bootGlx({ ls: { "apex26.forceMobileTier": "1" } });
  setCss(h, 800, 400);
  assert.equal(h.GLX.width, 800);
  h.reset();
  setCss(h, 400, 800);
  assert.equal(fbos(h), 0, "equal-pixel transpose reallocated framebuffers");
  assert.deepEqual(sizeOf(h), { width: 400, height: 800 }, "logical size follows the flip");
  const after = fbos(h);
  setCss(h, 800, 400);
  assert.equal(fbos(h), after, "flip back rebuilt the cover again");
});

test("a 4K photo renders at the requested backing size and restores the current viewport", () => {
  const h = bootGlx();
  setCss(h, 800, 450);
  h.GLX.setPhotoCaptureSize({ width: 3840, height: 2160 });
  assert.deepEqual(sizeOf(h), { width: 3840, height: 2160 });
  setCss(h, 450, 800);
  assert.deepEqual(sizeOf(h), { width: 3840, height: 2160 });
  h.GLX.setPhotoCaptureSize(null);
  assert.deepEqual(sizeOf(h), { width: 450, height: 800 });
});

test("#11829 an exact photo size 1 px off the current size is not snapped back", () => {
  const h = bootGlx();
  setCss(h, 1919, 1079);
  assert.deepEqual(sizeOf(h), { width: 1919, height: 1079 });
  h.GLX.setPhotoCaptureSize({ width: 1920, height: 1080 });
  assert.equal(h.canvas.width, 1920, "photo canvas width snapped to the 1 px-off present size");
  assert.equal(h.canvas.height, 1080);
  assert.deepEqual(sizeOf(h), { width: 1920, height: 1080 });
  h.GLX.setPhotoCaptureSize(null);
  assert.deepEqual(sizeOf(h), { width: 1919, height: 1079 });
  setCss(h, 1920, 1079); // after the photo, ±1 px jitter snaps again
  assert.deepEqual(sizeOf(h), { width: 1919, height: 1079 });
});

// #15552: on the phone tier the square cover never shrank after a photo or RESOLUTION MAX.
// Replays the whole call log, so the byte count covers every texture and renderbuffer still alive.
function liveBytes(h) {
  const { gl } = h, bound = new Map(), live = new Map();
  const bpp = new Map([[gl.R8, 1], [gl.RGBA, 4], [gl.RGBA8, 4], [gl.RGBA16F, 8], [gl.R11F_G11F_B10F, 4], [gl.DEPTH_COMPONENT24, 4]]);
  const size = (fmt) => { assert.ok(bpp.has(fmt), `no byte size for format ${fmt}`); return bpp.get(fmt); };
  for (const [name, a] of h.calls) {
    if (name === "bindTexture" || name === "bindRenderbuffer") bound.set(a[0], a[1]);
    else if (name === "texImage2D" && a.length === 9 && a[0] === gl.TEXTURE_2D && a[1] === 0) live.set(bound.get(a[0]), a[3] * a[4] * size(a[2]));
    else if (name === "renderbufferStorageMultisample") live.set(bound.get(a[0]), a[1] * a[3] * a[4] * size(a[2]));
    else if (name === "deleteTexture" || name === "deleteRenderbuffer") live.delete(a[0]);
  }
  return [...live.values()].reduce((sum, b) => sum + b, 0);
}
// A rebuild allocates the scene depth texture exactly once; `from` indexes the call log.
const rebuilds = (h, from) => h.calls.slice(from).filter(([n, a]) => n === "texImage2D" && a[2] === h.gl.DEPTH_COMPONENT24
  && a[3] >= Math.max(h.GLX.width, h.GLX.height)).length;
function bootPhone(dpr = 3, scale = 1) {
  const h = bootGlx({ ls: { "apex26.forceMobileTier": "1" } });
  h.sandbox.devicePixelRatio = dpr;
  setCss(h, 852, 393);
  if (scale !== 1) h.GLX.setRenderScale(scale);
  return h;
}

for (const scale of [1, 0.75]) {
  test(`#15552 a phone frees the photo-sized buffers after a 4K capture (render scale ${scale})`, () => {
    const h = bootPhone(3, scale);
    const before = liveBytes(h), size0 = sizeOf(h);
    h.GLX.setPhotoCaptureSize({ width: 3840, height: 2160 });
    assert.ok(liveBytes(h) > before * 2, "the photo did not grow the buffers: the check below would prove nothing");
    const at = h.calls.length;
    h.GLX.setPhotoCaptureSize(null);
    assert.equal(liveBytes(h), before, "photo-sized buffers stayed alive");
    assert.equal(rebuilds(h, at), 1);
    assert.deepEqual(sizeOf(h), size0);
    const drawn = h.calls.length;
    h.GLX.begin(h.frame());
    assert.ok(h.calls.slice(drawn).some(([n, a]) => n === "viewport" && a[2] === size0.width && a[3] === size0.height),
      "the next frame did not draw at the normal size");
  });

  for (const setter of ["setDprBoost", "setDprPreset"]) {
    test(`#15552 ${setter}(0) returns a phone to a fresh start's buffers in one rebuild (render scale ${scale})`, () => {
      const fresh = liveBytes(bootPhone(3, scale));
      const h = bootPhone(3, scale);
      h.GLX[setter](3);
      assert.ok(liveBytes(h) > fresh, "the raise did not grow the buffers");
      const at = h.calls.length;
      h.GLX[setter](0);
      assert.equal(liveBytes(h), fresh, "raised-DPR buffers stayed alive");
      assert.equal(rebuilds(h, at), 1);
    });
  }
}

test("#15552 render-scale steps and flips cause no rebuild on a phone, before or after a release", () => {
  const h = bootPhone();
  const steps = () => {
    const at = h.calls.length;
    for (const s of [0.75, 0.5, 0.75, 1]) h.GLX.setRenderScale(s);
    setCss(h, 393, 852);
    setCss(h, 852, 393);
    assert.equal(h.calls.slice(at).filter(([n]) => n === "createFramebuffer" || n === "texImage2D").length, 0);
  };
  steps();
  h.GLX.setDprBoost(3);
  h.GLX.setRenderScale(0.6);
  h.GLX.setDprBoost(0);   // the release happens below scale 1; climbing back must still fit
  h.GLX.setRenderScale(1);
  steps();
});

test("#15552 a photo or DPR drop that never outgrew the buffers rebuilds nothing", () => {
  const h = bootPhone(1);
  h.GLX.setRenderScale(0.75);
  h.GLX.setDprBoost(3);
  const at = h.calls.length;
  h.GLX.setDprBoost(0);
  h.GLX.setPhotoCaptureSize({ width: 640, height: 360 });
  h.GLX.setPhotoCaptureSize(null);
  assert.equal(h.calls.slice(at).filter(([n]) => n === "texImage2D").length, 0);
});

test("#15552 the upscaler's intermediate shrinks with the rest after a photo", () => {
  const h = bootPhone();
  h.GLX.setSpatialUpscale(true);
  const off = liveBytes(h);
  h.GLX.setRenderScale(0.75);
  const before = liveBytes(h);
  assert.ok(before > off, "the upscaler allocated no intermediate: the check below would prove nothing");
  h.GLX.setPhotoCaptureSize({ width: 3840, height: 2160 });
  h.GLX.setPhotoCaptureSize(null);
  assert.equal(liveBytes(h), before);
});
