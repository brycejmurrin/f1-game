/* tlx-texhandle.test.mjs — characterization pin for TLX's texture-handle methods (createTexture, uploadTexture,
 * refillTexture), written BEFORE they moved out of tlx.js into their own TLXTexHandle module (#9718 m1, #7151). Stub THREE.Texture
 * and stub renderer: the pooled vs fresh path, the disposeSource listener, the anisotropy clamp (4..16, never lowered),
 * the flags, initTexture only on isMobile, the refillTexture false returns and the subrect y flip H - y - h.
 * rig()'s loader is the only part that knows where the methods live (since the move: TLXTexHandle.create, given the
 * getters TLX.create passes); the move re-pointed the loader alone, and every test body below is unchanged across it. */
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";

import { read } from "../helpers/root.mjs";

class FakeBitmap { constructor(w = 8, h = 4) { this.width = w; this.height = h; } }
let made = 0;
class Texture {
  constructor(image) {
    this.image = image; this.matrixAutoUpdate = true; this.anisotropy = 1; this.flipY = false; this.premultiplyAlpha = false;
    this.colorSpace = "srgb"; this.matrixWrites = 0; this.disposed = 0; this._l = {}; this.id = ++made;
  }
  updateMatrix() { this.matrixWrites++; }
  addEventListener(type, fn) { (this._l[type] ||= []).push(fn); }
  removeEventListener(type, fn) { this._l[type] = (this._l[type] || []).filter((f) => f !== fn); }
  dispatchEvent(e) { for (const fn of [...(this._l[e.type] || [])]) fn(e); }
  listeners(type) { return (this._l[type] || []).length; }
  dispose() { this.disposed++; this.dispatchEvent({ type: "dispose" }); }
}
class Vector2 { set(x, y) { this.x = x; this.y = y; return this; } }
const THREE = { Texture, Vector2, NoColorSpace: "none", LinearFilter: "linear" };
const releaseTexSource = () => {};

function rig({ mobileTier = false, isMobile = false, copy = true, initThrows = false, scope } = {}) {
  const inits = [], copies = [], pooled = [];
  const renderer = { initTexture(t) { inits.push(t); if (initThrows) throw new Error("device lost"); } };
  if (copy) renderer.copyTextureToTexture = (...a) => copies.push(a);
  const stat = { made: 0, reused: 0 };
  const pool = {
    take: (src) => { const i = pooled.findIndex((p) => src && p.__tlxPoolW === src.width && p.__tlxPoolH === src.height); return i < 0 ? null : pooled.splice(i, 1)[0]; },
    stat, isBitmap: (img) => img instanceof FakeBitmap,
  };
  const TLXShaders = scope ? { memScope: { current: () => scope } } : undefined;
  const ctx = vm.createContext({ THREE, TLXShaders, Math, Number, Object });
  const rel = "js/render/three/tlx-texhandle.js";
  vm.runInContext(read(rel) + "\nglobalThis.TLXTexHandle = TLXTexHandle;", ctx, { filename: absSrc(rel) });
  const gfx = ctx.TLXTexHandle.create({ THREE, renderer: () => renderer, pool, releaseTexSource, mobileTier, isMobile });
  return { gfx, inits, copies, pooled, stat, renderer };
}
const canvas = (w = 64, h = 32) => ({ width: w, height: h, getContext() {} });

test("surface: createTexture, uploadTexture, refillTexture", () => {
  const { gfx } = rig();
  for (const k of ["createTexture", "uploadTexture", "refillTexture"]) assert.equal(typeof gfx[k], "function", k);
});

test("fresh path: a new Texture with the atlas flags, its pool size and kind, and a static canvas UV matrix", () => {
  const { gfx, stat } = rig();
  const src = canvas();
  const h = gfx.createTexture(src), t = h.tex;
  assert.equal(h.__tlx, true);
  assert.ok(t instanceof Texture); assert.equal(t.image, src);
  assert.deepEqual(stat, { made: 1, reused: 0 });
  assert.equal(t.matrixWrites, 1); assert.equal(t.matrixAutoUpdate, false, "canvas UVs belong to the geometry");
  assert.deepEqual([t.flipY, t.colorSpace, t.premultiplyAlpha, t.onUpdate, t.needsUpdate], [true, "none", true, releaseTexSource, true]);
  assert.deepEqual([t.__tlxPoolW, t.__tlxPoolH, t.__tlxPoolBmp], [64, 32, false]);
  assert.equal(t.__tlxScope, "boot", "no TLXShaders.memScope → boot");
  assert.equal(t.__tlxRelease, null);
  const b = gfx.createTexture(new FakeBitmap(16, 8)).tex;
  assert.deepEqual([b.matrixWrites, b.matrixAutoUpdate, b.__tlxPoolBmp], [0, true, true]);
  const none = gfx.createTexture(null).tex;
  assert.equal(none.__tlxPoolW, undefined, "no size, no pool size");
  assert.equal(rig({ scope: "garage" }).gfx.createTexture(canvas()).tex.__tlxScope, "garage");
});

test("pooled path: a same-size retired texture takes the source, reused counts, the canvas matrix stays static", () => {
  const { gfx, pooled, stat } = rig({ scope: "race" });
  const old = gfx.createTexture(canvas()).tex;
  old.__tlxScope = "boot"; old.onUpdate = null; old.needsUpdate = false;
  pooled.push(old);
  const src = canvas();
  const t = gfx.createTexture(src).tex;
  assert.equal(t, old); assert.equal(t.image, src);
  assert.deepEqual(stat, { made: 1, reused: 1 });
  assert.equal(t.matrixWrites, 1, "reuse writes no matrix"); assert.equal(t.matrixAutoUpdate, false);
  assert.equal(t.__tlxScope, "race", "a pooled texture takes the NEW scope");
  assert.deepEqual([t.onUpdate, t.needsUpdate], [releaseTexSource, true]);
  pooled.push(t);
  const img = { width: 64, height: 32 };
  assert.equal(gfx.createTexture(img).tex, t);
  assert.equal(t.matrixAutoUpdate, true, "a non-canvas source restores automatic UV updates");
});

test("#14203 m1: an image-kind pooled texture taken for a canvas gets a static UV matrix; the reverse stays automatic", () => {
  const { gfx, pooled } = rig();
  const img = { width: 64, height: 32 };
  const t = gfx.createTexture(img).tex;
  assert.equal(t.matrixAutoUpdate, true, "an image source keeps automatic UV updates");
  pooled.push(t);
  assert.equal(gfx.createTexture(canvas()).tex, t, "the pool hands the image texture to a canvas source");
  assert.equal(t.matrixAutoUpdate, false, "canvas UVs belong to the geometry, pooled or fresh");
  pooled.push(t);
  assert.equal(gfx.createTexture({ width: 64, height: 32 }).tex, t);
  assert.equal(t.matrixAutoUpdate, true, "back to an image: automatic again");
  const h = gfx.createTexture({ width: 32, height: 16 });
  assert.equal(gfx.refillTexture(h, canvas(32, 16)), true, "an image-kind handle refilled with a canvas");
  assert.equal(h.tex.matrixAutoUpdate, false, "the refill freezes the canvas UV matrix too");
});

test("disposeSource: one dispose listener releases the source once; a throw is swallowed; the pool can call it", () => {
  const { gfx } = rig();
  const freed = [];
  const src = new FakeBitmap();
  const t = gfx.createTexture(src, { disposeSource: (s) => freed.push(s) }).tex;
  assert.equal(t.listeners("dispose"), 1); assert.equal(typeof t.__tlxRelease, "function");
  t.dispose();
  assert.deepEqual(freed, [src]); assert.equal(t.listeners("dispose"), 0); assert.equal(t.__tlxRelease, null);
  t.dispose();
  assert.equal(freed.length, 1, "released once");
  const u = gfx.createTexture(src, { disposeSource: () => { throw new Error("closed"); } }).tex;
  assert.doesNotThrow(() => u.dispose());
  const v = gfx.createTexture(src, { disposeSource: (s) => freed.push(s) }).tex;
  v.__tlxRelease();
  assert.equal(freed.length, 2); assert.equal(v.listeners("dispose"), 0); assert.equal(v.__tlxRelease, null);
  assert.equal(gfx.createTexture(src, { disposeSource: 1 }).tex.__tlxRelease, null, "not a function: borrowed");
});

test("anisotropy: clamped to 4..16, default 4, never lowered on a reused texture", () => {
  const { gfx, pooled } = rig();
  const an = (opts) => gfx.createTexture(canvas(), opts).tex.anisotropy;
  assert.deepEqual([an(), an({}), an({ anisotropy: 2 }), an({ anisotropy: 8 }), an({ anisotropy: 32 }), an({ anisotropy: NaN }), an({ anisotropy: "16" })],
    [4, 4, 4, 8, 16, 4, 4]);
  const hi = gfx.createTexture(canvas(), { anisotropy: 16 }).tex;
  pooled.push(hi);
  assert.equal(gfx.createTexture(canvas(), { anisotropy: 4 }).tex, hi);
  assert.equal(hi.anisotropy, 16, "an AI borrowing the player's texture keeps its sampler");
});

// isMobile is the one predicate (#10699): the facade publishes mobileTier === isMobile, so mobileTier alone is not a phone.
test("initTexture fires in createTexture only on isMobile; a throw is swallowed", () => {
  for (const [mobileTier, isMobile, n] of [[false, false, 0], [true, false, 0], [false, true, 1], [true, true, 1]]) {
    const { gfx, inits } = rig({ mobileTier, isMobile });
    const t = gfx.createTexture(canvas()).tex;
    assert.equal(inits.length, n, `mobileTier ${mobileTier} isMobile ${isMobile}`);
    if (n) assert.equal(inits[0], t);
  }
  const { gfx } = rig({ isMobile: true, initThrows: true });
  assert.doesNotThrow(() => gfx.createTexture(canvas()));
});

test("uploadTexture: initTexture on the handle's texture; null-safe; a throw is swallowed", () => {
  const { gfx, inits } = rig();
  const h = gfx.createTexture(canvas());
  gfx.uploadTexture(h); gfx.uploadTexture(null); gfx.uploadTexture({});
  assert.deepEqual(inits, [h.tex]);
  assert.doesNotThrow(() => rig({ initThrows: true }).gfx.uploadTexture(h));
});

test("refillTexture (full): false unless same size and kind; true re-points the source and uploads an unseen texture", () => {
  const { gfx, inits } = rig();
  const h = gfx.createTexture(canvas());
  const t = h.tex;
  assert.equal(gfx.refillTexture(null, canvas()), false);
  assert.equal(gfx.refillTexture({}, canvas()), false);
  assert.equal(gfx.refillTexture(h, null), false);
  assert.equal(gfx.refillTexture(h, canvas(64, 33)), false);
  assert.equal(gfx.refillTexture(h, canvas(65, 32)), false);
  assert.equal(gfx.refillTexture(h, new FakeBitmap(64, 32)), false, "kind change");
  assert.equal(inits.length, 0);
  t.onUpdate = null; t.needsUpdate = false;
  const src = canvas();
  assert.equal(gfx.refillTexture(h, src), true);
  assert.deepEqual([t.image, t.onUpdate, t.needsUpdate, t.matrixAutoUpdate], [src, releaseTexSource, true, false]);
  assert.deepEqual(inits, [t], "not yet uploaded (__tlxUp unset): upload now");
  t.__tlxUp = true;
  assert.equal(gfx.refillTexture(h, { width: 64, height: 32 }), true);
  assert.equal(inits.length, 1, "already on the GPU, desktop: deferred");
  assert.equal(t.matrixAutoUpdate, true, "a non-canvas refill restores automatic UV updates");
  const m = rig({ mobileTier: true, isMobile: true });
  const mh = m.gfx.createTexture(canvas()); mh.tex.__tlxUp = true; m.inits.length = 0;
  assert.equal(m.gfx.refillTexture(mh, canvas()), true);
  assert.equal(m.inits.length, 1, "phones upload every refill now");
  const b = gfx.createTexture(new FakeBitmap(8, 4));
  assert.equal(gfx.refillTexture(b, new FakeBitmap(8, 4)), true, "bitmap into bitmap");
});

test("refillTexture (subrect): every refusal returns false with no copy; the copy lands at (x, H - y - h)", () => {
  const { gfx, copies } = rig();
  const h = gfx.createTexture(canvas(256, 128)), t = h.tex;
  const sub = (w, hh) => canvas(w, hh);
  assert.equal(gfx.refillTexture(h, sub(32, 16), { x: 0, y: 0 }), false, "not uploaded yet (__tlxUp)");
  t.__tlxUp = true; t.__tlxPend = false;   // releaseTexSource: the create's upload landed
  assert.equal(gfx.refillTexture(null, sub(32, 16), { x: 0, y: 0 }), false);
  assert.equal(gfx.refillTexture(h, null, { x: 0, y: 0 }), false);
  assert.equal(gfx.refillTexture(h, sub(0, 16), { x: 0, y: 0 }), false);
  assert.equal(gfx.refillTexture(h, new FakeBitmap(32, 16), { x: 0, y: 0 }), false, "bitmap source");
  assert.equal(gfx.refillTexture(h, sub(32, 16), { x: -1, y: 0 }), false);
  assert.equal(gfx.refillTexture(h, sub(32, 16), { x: 0, y: -1 }), false);
  assert.equal(gfx.refillTexture(h, sub(32, 16), { x: 225, y: 0 }), false, "overflows W");
  assert.equal(gfx.refillTexture(h, sub(32, 16), { x: 0, y: 113 }), false, "overflows H");
  const b = gfx.createTexture(new FakeBitmap(256, 128)); b.tex.__tlxUp = true; b.tex.__tlxPend = false;
  assert.equal(gfx.refillTexture(b, sub(32, 16), { x: 0, y: 0 }), false, "bitmap-backed atlas");
  const nc = rig({ copy: false }); const nh = nc.gfx.createTexture(canvas(256, 128)); nh.tex.__tlxUp = true; nh.tex.__tlxPend = false;
  assert.equal(nc.gfx.refillTexture(nh, sub(32, 16), { x: 0, y: 0 }), false, "no copyTextureToTexture");
  assert.equal(copies.length, 0);
  assert.equal(t.__tlxSub, undefined);

  const s1 = sub(32, 16);
  assert.equal(gfx.refillTexture(h, s1, { x: 10.7, y: 20 }), true);
  const [src0, dst0, region0, at0] = copies[0];
  assert.equal(dst0, t); assert.equal(region0, null);
  assert.equal(src0, t.__tlxSub); assert.equal(src0.image, s1);
  assert.deepEqual([at0.x, at0.y], [10, 128 - 20 - 16], "x truncates; y flips to H - y - h");
  assert.deepEqual([src0.flipY, src0.premultiplyAlpha, src0.colorSpace, src0.generateMipmaps, src0.minFilter, src0.magFilter, src0.needsUpdate],
    [true, true, "none", false, "linear", "linear", true]);
  src0.needsUpdate = false;
  assert.equal(gfx.refillTexture(h, s1, { x: 224, y: 112 }), true, "the far corner fits");
  assert.equal(copies[1][0], src0, "same source: the sub texture is kept"); assert.equal(src0.needsUpdate, true);
  assert.equal(copies[1][3], at0, "one Vector2 per atlas"); assert.deepEqual([at0.x, at0.y], [224, 0]);
  const s2 = sub(32, 16);
  assert.equal(gfx.refillTexture(h, s2, { x: 0, y: 0 }), true);
  assert.equal(src0.disposed, 1, "a new source disposes the old sub texture");
  assert.notEqual(t.__tlxSub, src0); assert.equal(t.__tlxSub.image, s2);
  assert.equal(t.image, h.tex.image, "the atlas keeps its own source");
});

test("#11341 R1: a pool hit before its first full upload refuses a subrect refill until that upload lands", () => {
  const { gfx, copies, pooled } = rig();
  const t0 = gfx.createTexture(canvas(256, 128)).tex;
  t0.__tlxUp = true; t0.__tlxPend = false;   // drawn once: releaseTexSource ran
  pooled.push(t0);                            // freed: retireTexture keeps both flags
  const h = gfx.createTexture(canvas(256, 128));
  assert.equal(h.tex, t0, "a pool hit");
  assert.equal(h.tex.__tlxPend, true, "the re-create's full upload is queued");
  assert.equal(gfx.refillTexture(h, canvas(32, 16), { x: 0, y: 0 }), false, "refill in full: the queued upload would cover the copy");
  assert.equal(copies.length, 0, "no copyTextureToTexture into the stale GPU texture");
  h.tex.__tlxPend = false;                    // releaseTexSource: the upload landed
  assert.equal(gfx.refillTexture(h, canvas(32, 16), { x: 0, y: 0 }), true);
  assert.equal(copies.length, 1);
});
