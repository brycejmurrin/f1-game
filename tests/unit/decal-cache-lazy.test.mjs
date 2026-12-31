/* decal-cache-lazy — #8015 m1 (#7489 P6): the deferred 2048 livery upgrade is lazy js/car/decal-cache.js
 * (DecalCache, LAZY_DECAL_CACHE) behind car-draw's stub schedulePlayerHiRes. Pins the door (the 2026-12-02 15:54Z
 * lazy decision on #8036): before it lands the car draws its preview, the first desktop ask opens it once, a phone
 * never asks, and a failed load asks again only after a pause (never per frame). Then the module's own books on a
 * stub host: a failed build is tried twice per key, and forget() frees a parked preview but never the live handle.
 * Real car-draw over the stubbed renderer of car-draw-vm. Run: node --test tests/unit/decal-cache-lazy.test.mjs */
import { test } from "node:test";
import assert from "node:assert/strict";
import { carDrawVm, runInVm } from "../helpers/car-draw-vm.mjs";

const team = { id: "me", drivers: [{ num: 1 }] };
function rig({ phone = false, loads = true } = {}) {
  const v = carDrawVm({ decalCache: false });
  v.G.getLiveryId = () => "default";
  const built = [], idle = [], asks = [];
  v.G.gfx.createTexture = (canvas) => { built.push(canvas); return { canvas }; };
  v.G.gfx.uploadTexture = () => {};
  v.G.gfx.freeTexture = () => {};
  v.G.gfx.drawDecal = () => {};
  v.ctx.LiveryTex = {
    IS_MOBILE: false, IS_PHONE: phone,
    playerHiResDeferred: () => true,
    buildAtlas: (teamId, _liv, num, isPlayer, hiRes) => ({ id: teamId + (hiRes ? ":hi" : ":prev"), hi: !!hiRes,
      width: hiRes ? 2048 : 1024, height: hiRes ? 2560 : 1024 }),
  };
  v.ctx.requestIdleCallback = (cb) => { idle.push(cb); };
  v.ctx.createImageBitmap = undefined;   // the sync canvas upload: this test is about the door, not the bitmap
  let now = 1_000_000;
  v.ctx.Date = Object.assign(function () {}, { now: () => now });
  const lb = { ensureBundle: (id) => {
    asks.push(id);
    if (!loads) return Promise.resolve(false);
    return Promise.resolve().then(() => { runInVm(v.ctx, "js/car/decal-cache.js"); return true; });   // a script inject: async
  } };
  v.ctx.LazyBundles = { live: () => lb };
  const m = new Float32Array(16);
  const draw = () => v.carDraw.drawCarDecals(team, m, true, 1, false, true);
  const flush = () => { while (idle.length) idle.shift()({ didTimeout: true, timeRemaining: () => 0 }); };
  return { ...v, built, idle, asks, draw, flush, advance: (ms) => { now += ms; } };
}
const settle = () => new Promise((r) => setImmediate(r));

test("before the door lands the car draws its preview; the first desktop ask opens it once", async () => {
  const r = rig();
  r.draw(); r.draw(); r.draw();
  assert.deepEqual(r.asks, ["decalCache"], "one ask while the load is in flight, not one per draw");
  assert.deepEqual(r.built.map((c) => c.id), ["me:prev"], "the preview draws meanwhile");
  assert.equal(r.idle.length, 0, "nothing queued before the module is resident");
  await settle();
  assert.ok(r.ctx.DecalCache, "the door evaluated js/car/decal-cache.js");
  r.draw();   // a cache hit reschedules: now through the real module
  assert.equal(r.idle.length, 1, "the first draw after the load queues the 2048");
  r.flush();
  assert.deepEqual(r.built.map((c) => c.id), ["me:prev", "me:hi"], "…and it lands");
  assert.equal(r.carDraw.decalBytes().hiPending, 0);
  r.draw();
  assert.deepEqual(r.asks, ["decalCache"], "resident: never asked again");
});

test("a phone never opens the door (it keeps the preview)", async () => {
  const r = rig({ phone: true });
  r.draw(); await settle(); r.draw();
  assert.deepEqual(r.asks, [], "IS_PHONE gates before the door");
  assert.deepEqual(r.built.map((c) => c.id), ["me:prev"]);
});

test("a failed load asks again only after a doubling pause, never per frame", async () => {
  const r = rig({ loads: false });
  r.draw(); await settle();
  for (let i = 0; i < 20; i++) r.draw();
  await settle();
  assert.deepEqual(r.asks, ["decalCache"], "inside the pause no frame asks again");
  r.advance(5001);
  r.draw(); await settle();
  assert.deepEqual(r.asks, ["decalCache", "decalCache"], "past it the next draw retries");
  r.advance(5001); r.draw(); await settle();
  assert.equal(r.asks.length, 2, "a second miss doubles the pause (10 s)");
  r.advance(5000); r.draw(); await settle();
  assert.equal(r.asks.length, 3, "…and retries once it has passed");
  assert.deepEqual(r.built.map((c) => c.id), ["me:prev"], "the preview kept drawing throughout");
});

// The module on its own, over a stub host: the books car-draw used to keep inline.
function hostRig() {
  const Log = { warn() {}, info() {} };
  const v = carDrawVm({ decalCache: false });
  runInVm(v.ctx, "js/car/decal-cache.js");
  const cache = {}, freed = [], idle = [];
  let fails = 0;
  const G = { store: { get: () => 0 }, teamIdx: 0, livDraftOverride: null, gfx: { backend: "glx",
    createTexture: (c) => (c.bad ? (fails++, null) : { id: c.id }), freeTexture: (t) => freed.push(t) } };
  v.ctx.requestIdleCallback = (cb) => { idle.push(cb); };
  v.ctx.LiveryTex = { IS_PHONE: false, IS_MOBILE: false, playerHiResDeferred: () => true, atlasDiv: (p, m, hi) => (hi ? 1 : 2),
    buildAtlas: (id, l, n, p, hi) => ({ id: id + ":hi", width: 2, height: 2, bad: !!(l && l.bad) }) };
  const host = { has: (k) => k in cache, get: (k) => cache[k], set: (k, t) => { cache[k] = t; }, trim() {},
    keyFor: (t) => t.id + ":k", livOf: (t) => t.liv, crisp: (t) => t, atlasBytes: (c) => (c ? c.width * c.height * 4 : 0) };
  const hi = v.ctx.DecalCache.create({ G, Log, host });
  const flush = () => { while (idle.length) idle.shift()({ didTimeout: true, timeRemaining: () => 0 }); };
  return { hi, cache, freed, flush, fails: () => fails };
}

test("DecalCache: a failed 2048 build is tried twice per key, then left alone", () => {
  const r = hostRig(), t = { id: "me", liv: { bad: true } };
  r.cache["me:k"] = { id: "me:prev" };
  for (let i = 0; i < 5; i++) { r.hi.schedule(t, 1, "me:k"); r.flush(); }
  assert.equal(r.fails(), 2, "HIRES_TRIES bounds the retries");
  assert.equal(r.cache["me:k"].id, "me:prev", "the preview stays cached over a failed build");
  assert.equal(r.hi.pending.size, 0);
});

test("DecalCache: forget() frees a parked preview, never the live handle, and clears the books", () => {
  const r = hostRig(), t = { id: "me", liv: {} };
  const prev = { id: "me:prev" };   // as every backend: a handle carries no canvas (#16057)
  r.cache["me:k"] = prev;
  r.hi.schedule(t, 1, "me:k"); r.flush();
  assert.equal(r.hi.done.has("me:k"), true);
  assert.equal(r.hi.graveBytes(), 4, "the swapped-out preview is parked and counted toward the trim");
  const live = r.cache["me:k"];
  r.hi.forget("me:k", live);
  assert.deepEqual(r.freed, [prev], "the parked preview is freed; the live handle is the cache's to free");
  assert.equal(r.hi.done.has("me:k"), false, "the books forget the key: its next draw may upgrade again");
  assert.equal(r.hi.graveBytes(), 0, "…and its bytes leave the trim's sum with it (they lingered until a later reap)");
});
