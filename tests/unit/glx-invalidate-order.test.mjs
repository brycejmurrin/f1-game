/* glx-invalidate-order — GLX tile-memory hints land while their pass is open (#13700).
 *
 * WHY: on a tiler (ANGLE-Metal, Android) an invalidateFramebuffer issued right
 * after a bind and before any draw maps to loadAction DontCare; one issued after
 * the pass closed arrives too late to skip the store. Two GLX sites got the
 * order wrong:
 *   1. shadowEnd's PCSS blocker pass overwrote its whole 512² R32F target with no
 *      DontCare, so it opened with a LOAD of the old 1 MB.
 *   2. present()'s tail bound sceneFBO (a dead depth invalidate: that depth was
 *      already stored, invalidated or blit-resolved) and only THEN DontCare'd the
 *      canvas depth, after the bind had closed the canvas pass.
 * Pixels are unchanged by both fixes; this pins the call order.
 *
 * Harness: tests/helpers/glx-mock.mjs (real glx.js against a recording WebGL2 mock).
 * Run: node --test tests/unit/glx-invalidate-order.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { bootGlx } from "../helpers/glx-mock.mjs";

const CHROME_UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36";
const ident = () => { const m = new Float32Array(16); m[0] = m[5] = m[10] = m[15] = 1; return m; };

test("shadowEnd DontCares the PCSS blocker colour after its bind and before the draw", () => {
  const h = bootGlx({ userAgent: CHROME_UA, extensions: ["EXT_color_buffer_float"] });
  assert.equal(h.GLX.pcss(), true, "desktop mock must enable PCSS for this test");
  h.GLX.shadowBegin(ident());
  h.reset();
  h.GLX.shadowEnd();
  const iDraw = h.calls.findIndex((c) => c[0] === "drawArrays");
  assert.ok(iDraw >= 0, "the blocker pass drew its fullscreen triangle");
  const before = h.calls.slice(0, iDraw);
  const iBind = before.findLastIndex((c) => c[0] === "bindFramebuffer");
  assert.ok(iBind >= 0 && before[iBind][1][1], "the blocker FBO (not the default framebuffer) is bound for the draw");
  const iInv = before.findIndex((c, i) => i > iBind && c[0] === "invalidateFramebuffer");
  assert.ok(iInv > iBind, "invalidateFramebuffer lands between the blocker bind and its draw");
  assert.deepEqual(Array.from(before[iInv][1][1]), [h.gl.COLOR_ATTACHMENT0], "it discards COLOR_ATTACHMENT0");
});

for (const [label, opts] of [
  ["direct (post off chain minimal)", {}],
  ["full chain (SSAO + bloom)", { ssao: 0.5, bloom: 0.5 }],
]) {
  test(`present() tail: canvas depth DontCare'd before any rebind, no sceneFBO round trip — ${label}`, () => {
    const h = bootGlx({ userAgent: CHROME_UA, extensions: ["EXT_color_buffer_float"] });
    h.GLX.begin(h.frame());
    h.reset();
    h.GLX.present(opts);
    const g = h.gl;
    // Last draw that went to the canvas (default framebuffer).
    let fb = "unset", iLastCanvasDraw = -1;
    h.calls.forEach(([name, a], i) => {
      if (name === "bindFramebuffer" && (a[0] === g.FRAMEBUFFER || a[0] === g.DRAW_FRAMEBUFFER)) fb = a[1];
      if (/^draw(Arrays|Elements)/.test(name) && fb === null) iLastCanvasDraw = i;
    });
    assert.ok(iLastCanvasDraw >= 0, "present() drew to the canvas");
    const tail = h.calls.slice(iLastCanvasDraw + 1);
    const iInv = tail.findIndex((c) => c[0] === "invalidateFramebuffer" && c[1][1].length === 1 && c[1][1][0] === g.DEPTH);
    assert.ok(iInv >= 0, "the canvas depth is DontCare'd after the last canvas draw");
    const iBind = tail.findIndex((c) => c[0] === "bindFramebuffer");
    assert.ok(iBind < 0 || iInv < iBind, "the DontCare comes before any bind that would close the canvas pass");
    assert.equal(tail.filter((c) => c[0] === "bindFramebuffer").length, 0, "no sceneFBO bind/rebind after the composite");
    assert.equal(tail.filter((c) => c[0] === "invalidateFramebuffer" && c[1][1].includes(g.DEPTH_ATTACHMENT)).length, 0,
      "no dead sceneFBO depth invalidate in the tail");
  });
}

test("present() tail with an output FBO (XR layer): no default-depth DontCare, no rebind after the last output draw", () => {
  const h = bootGlx({ userAgent: CHROME_UA, extensions: ["EXT_color_buffer_float"] });
  const g = h.gl, fboX = g.createFramebuffer();
  h.GLX.setOutputTarget(fboX, { x: 0, y: 0, w: 300, h: 200 });
  h.GLX.begin(h.frame());
  h.reset();
  h.GLX.present({ ssao: 0.5, bloom: 0.5 });
  let fb = "unset", iLast = -1;
  h.calls.forEach(([name, a], i) => {
    if (name === "bindFramebuffer" && (a[0] === g.FRAMEBUFFER || a[0] === g.DRAW_FRAMEBUFFER)) fb = a[1];
    if (/^draw(Arrays|Elements)/.test(name) && fb === fboX) iLast = i;
  });
  assert.ok(iLast >= 0, "present() drew into the output FBO");
  const tail = h.calls.slice(iLast + 1);
  assert.equal(tail.filter((c) => c[0] === "bindFramebuffer").length, 0, "no bind after the last output draw");
  assert.equal(h.calls.filter((c) => c[0] === "invalidateFramebuffer" && c[1][1].includes(g.DEPTH)).length, 0,
    "a non-default output target never gets the default framebuffer's DEPTH hint");
  h.GLX.clearOutputTarget();
});
