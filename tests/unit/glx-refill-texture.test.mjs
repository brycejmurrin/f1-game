// glx-refill-texture.test.mjs — GLX refillTexture: the TLX contract on the hand-written WebGL2 backend (#7550).
//
// The garage trace tick (js/garage/scene.js) re-fills its live atlas every 1.5 s; without refillTexture GLX
// created (and freed) a texture per tick. Contract, as tlx.js: a source of the SAME size uploads in place and
// returns true; anything else returns false so the caller creates. Boots the real glx.js on the recording mock.
//
// Run: node --test tests/unit/glx-refill-texture.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import { bootGlx } from "../helpers/glx-mock.mjs";

const src = (w, h) => ({ width: w, height: h });

test("GLX refillTexture uploads a same-size source in place: no texture created, deleted or re-specified", () => {
  const h = bootGlx();
  const tex = h.GLX.createTexture(src(4, 2));
  assert.ok(tex, "a live context creates");
  const census = h.GLX.texCensus().count;
  h.reset();
  for (let i = 0; i < 8; i++) assert.equal(h.GLX.refillTexture(tex, src(4, 2)), true, `tick ${i} refills`);
  assert.equal(h.count("createTexture"), 0, "eight refills created a texture");
  assert.equal(h.count("deleteTexture"), 0, "a refill frees nothing");
  assert.equal(h.count("texImage2D"), 0, "a refill re-specifies no storage");
  assert.equal(h.count("texSubImage2D"), 8, "one in-place upload per refill");
  assert.equal(h.count("generateMipmap"), 8, "the mip chain follows the new level 0");
  assert.equal(h.GLX.texCensus().count, census, "the texture ledger did not grow");
  // The upload flags go back to false (texSubImage3D from a buffer refuses either), and unit 0 leaves the atlas.
  const store = h.calls.filter((c) => c[0] === "pixelStorei");
  assert.deepEqual(store.slice(-2).map((c) => c[1][1]), [false, false], "UNPACK flags reset after the refill");
  // …and both were SET for the upload itself: a refill without PREMULTIPLY fringes logo edges dark (createTexture).
  const lastSub = h.calls.map((c) => c[0]).lastIndexOf("texSubImage2D");
  assert.deepEqual(h.calls.slice(0, lastSub).filter((c) => c[0] === "pixelStorei").slice(-2).map((c) => c[1][1]),
    [true, true], "FLIP_Y and PREMULTIPLY_ALPHA are on for the in-place upload");
  assert.deepEqual(h.calls[lastSub][1].slice(1, 4), [0, 0, 0], "level 0 at offset 0,0");
  const binds = h.calls.filter((c) => c[0] === "bindTexture");
  assert.notEqual(binds[binds.length - 1][1][1], tex, "unit 0 is handed back to the shadow map, not left on the atlas");
});

test("GLX refillTexture refuses what it cannot fill in place, with no gl call", () => {
  const h = bootGlx();
  const tex = h.GLX.createTexture(src(4, 2));
  h.reset();
  assert.equal(h.GLX.refillTexture(tex, src(8, 2)), false, "a size change creates instead");
  assert.equal(h.GLX.refillTexture({ texture: -1 }, src(4, 2)), false, "an unknown handle");
  assert.equal(h.GLX.refillTexture(tex, null), false, "no source");
  h.GLX.freeTexture(tex);
  h.reset();
  assert.equal(h.GLX.refillTexture(tex, src(4, 2)), false, "a freed handle");
  const live = h.GLX.createTexture(src(4, 2));
  h.loseContext();
  h.reset();
  assert.equal(h.GLX.refillTexture(live, src(4, 2)), false, "a lost context");
  assert.deepEqual(h.calls.map((c) => c[0]), [], "a refused refill makes no gl call");
});
