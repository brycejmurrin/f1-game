/* decal-cache-release — #9439: a throw after the hi-res install (uploadTexture / trim) must not release the canvas the
 * cached texture still reads (canvas path, no bitmap). A throw before the install still releases it, once.
 * Run: node --test tests/unit/decal-cache-release.test.mjs */
import { test } from "node:test";
import assert from "node:assert/strict";
import { carDrawVm, runInVm } from "../helpers/car-draw-vm.mjs";

function rig({ uploadThrows = false, createThrows = false } = {}) {
  const v = carDrawVm({ decalCache: false });
  runInVm(v.ctx, "js/car/decal-cache.js");
  const cache = {}, idle = [], released = [];
  const canvas = { id: "me:hi", width: 2, height: 2 };
  const G = { store: { get: () => 0 }, teamIdx: 0, livDraftOverride: null, gfx: { backend: "glx",
    createTexture: (c) => { if (createThrows) throw new Error("create"); return { tex: { image: c }, canvas: c }; },
    uploadTexture: () => { if (uploadThrows) throw new Error("device lost"); }, freeTexture() {} } };
  v.ctx.requestIdleCallback = (cb) => { idle.push(cb); };
  v.ctx.LiveryTex = { IS_PHONE: false, IS_MOBILE: false, playerHiResDeferred: () => true,
    buildAtlas: () => canvas, releaseAtlas: (c, pinned) => released.push({ c, pinned }) };
  const host = { has: (k) => k in cache, get: (k) => cache[k], set: (k, t) => { cache[k] = t; }, trim() {},
    keyFor: (t) => t.id + ":k", livOf: () => ({}), crisp: (t) => t, atlasBytes: () => 16 };
  const hi = v.ctx.DecalCache.create({ G, Log: { warn() {}, info() {} }, host });
  cache["me:k"] = { canvas: { id: "me:prev", width: 1, height: 1 } };
  hi.schedule({ id: "me" }, 1, "me:k");
  while (idle.length) idle.shift()({ didTimeout: true, timeRemaining: () => 0 });
  return { cache, released, canvas };
}

test("a throw after the install keeps the canvas the cached texture reads", () => {
  const r = rig({ uploadThrows: true });
  assert.equal(r.cache["me:k"].tex.image, r.canvas, "the install stands");
  assert.ok(r.released.every((x) => x.pinned), "never an unpinned release while the cache holds the texture");
  assert.equal(r.released.length, 1, "released once, pinned");
});

test("a throw before the install releases the canvas (nothing reads it)", () => {
  const r = rig({ createThrows: true });
  assert.equal(r.released.length, 1);
  assert.equal(r.released[0].pinned, false);
});
