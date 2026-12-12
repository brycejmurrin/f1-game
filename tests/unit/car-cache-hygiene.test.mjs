/* car-cache-hygiene — latent cache faults in js/car/ (#7365, ledger #7343):
 *   C4  getCarDecalTexture frees a texture it made (or took from the draft
 *       spares) when a later step throws, and never caches it half-built;
 *   C2  putBoundedMesh does not cache a null create(): its key used to re-push
 *       onto `order` per miss, and the duplicates could evict a live entry;
 *   (C1, the getForearm fast path, went with the dead forearm mesh, #10149.)
 *   H1-H3  the player body, player wheel pair and tier-2 rival palette caches hand
 *       putBoundedMesh ONE hoisted builder (#11367): a hit makes no closure.
 * Run: node --test tests/unit/car-cache-hygiene.test.mjs */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { carDrawVm, runInVm } from "../helpers/car-draw-vm.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

test("C4: a decal texture made before a throw is freed and never cached", () => {
  const v = carDrawVm();
  const made = [], freed = [];
  v.G.gfx.createTexture = () => {
    // crispPlayerDecal reads t.tex outside its own try: a throw there used to orphan t.
    const t = { get tex() { throw new Error("tex lost"); } };
    made.push(t);
    return t;
  };
  v.G.gfx.freeTexture = (t) => freed.push(t);
  v.G.gfx.drawDecal = () => {};
  v.ctx.LiveryTex = {
    IS_MOBILE: false,
    playerHiResDeferred: () => true,
    buildAtlas: () => ({ width: 1024, height: 1024 }),
  };
  v.ctx.requestIdleCallback = () => {};
  v.ctx.setTimeout = () => {};
  const team = { id: "me", drivers: [{ num: 1 }] };
  const out = [];
  for (let i = 0; i < 4; i++) out.push(v.carDraw.getCarDecalTexture(team, 1, true, false));
  assert.deepEqual(out, [null, null, null, null], "a failed build hands the draw nothing");
  assert.equal(made.length, 3, "three tries, then the null is cached");
  assert.deepEqual(freed, made, "every texture made before the throw is freed");
});

// The real LRU (js/car/bounded-cache.js, #7516) under car-draw.js's putBoundedMesh default disposer.
function loadPutBoundedMesh() {
  const freed = [];
  const ctx = vm.createContext({ WeakMap, Map, Infinity, Object });
  vm.runInContext(fs.readFileSync("js/car/bounded-cache.js", "utf8") + "\n;this.BoundedCache = BoundedCache;", ctx, { filename: absSrc("js/car/bounded-cache.js") });
  const freeBodyPair = (m) => { if (m) freed.push(m); };
  return { put: (c, o, k, cr, max, f) => ctx.BoundedCache.put(c, o, k, cr, max, f || freeBodyPair), freed };
}

test("C2: putBoundedMesh never caches a null create() nor lets it evict a live entry", () => {
  const { put, freed } = loadPutBoundedMesh();
  const cache = {}, order = [];
  const live = { id: "live" };
  assert.equal(put(cache, order, "a", () => live, 2), live);
  for (let i = 0; i < 3; i++) assert.equal(put(cache, order, "lost", () => null, 2), null);
  assert.deepEqual(order, ["a"], "a null result leaves no key on the LRU");
  assert.equal(cache.a, live, "the live entry survives the misses");
  assert.ok(!("lost" in cache), "a null is not cached");
  assert.deepEqual(freed, [], "nothing was evicted");
  const later = { id: "later" };
  assert.equal(put(cache, order, "lost", () => later, 2), later, "a later good create still fills the slot");
  assert.deepEqual(order, ["a", "lost"]);
});

test("colKey3 matches hand spellings (null, rounding, −0, 3- and 6-vector cabin keys)", () => {
  const ctx = vm.createContext({ Log: { info() {}, warn() {}, error() {} } });
  vm.runInContext(fs.readFileSync("js/car/cockpit-rig.js", "utf8") + "\n;this.CockpitRig = CockpitRig;", ctx, { filename: absSrc("js/car/cockpit-rig.js") });
  const k3 = ctx.CockpitRig.colKey3;
  const handKc = (c) => (c ? c.map((v) => v.toFixed(2)).join(",") : "-");
  const handSuit = (c) => c.map((v) => v.toFixed(2)).join(",");
  const handCabin = (col, acc) => col.concat(acc).map((v) => v.toFixed(2)).join(",");
  for (const c of [null, [0.005, 0.004, 0.006], [-0, 0, -0], [2.601, 1.049, 0.252]]) {
    assert.equal(k3(c), handKc(c), `kc(null|round|−0|livery): ${JSON.stringify(c)}`);
  }
  const suit = [0.18, 0.19, 0.20];
  assert.equal(k3(suit), handSuit(suit));
  const col = [0.25, 0.05, 0.05], acc = [0.6, 0.6, 0.62];
  assert.equal(k3(col) + "," + k3(acc), handCabin(col, acc));
  const memo = [0.11, 0.22, 0.33];
  assert.equal(k3(memo), k3(memo), "WeakMap memo returns the same string for one array");
});

// #11367: each path twice with unchanged inputs; the second call hands over the SAME builder.
// Record every `create` handed to BoundedCache.put (putBoundedMesh reads the global per call).
function spyPut(ctx) {
  const real = ctx.BoundedCache, seen = [];
  ctx.BoundedCache = Object.freeze({ ...real, put(cache, order, key, create, ...rest) {
    seen.push({ key, create });
    return real.put(cache, order, key, create, ...rest);
  } });
  return seen;
}

test("H1: playerBodyMesh: a hit reuses the hoisted builder and builds no key string", () => {
  const v = carDrawVm();
  const { ctx, carDraw } = v;
  const cars = v.field((_c, i) => 100 + i * 9), me = cars.find((c) => c.isPlayer);
  // An identity-stable visual key whose concatenation is counted: the old path
  // concatenated it into the key on every call, hit or miss.
  let concat = 0;
  const vk = { toString: () => { concat++; return "111111111111"; } };
  const seen = spyPut(ctx);
  const builds = v.rec.builds.length;
  const a = carDraw.playerBodyMesh(me.team, me, vk);
  const madeFirst = v.rec.builds.length - builds, concatFirst = concat;
  const b = carDraw.playerBodyMesh(me.team, me, vk);
  assert.ok(a, "the body mesh builds");
  assert.equal(a, b, "the second call is a cache hit");
  assert.equal(madeFirst, 1, "the first call builds once");
  assert.equal(v.rec.builds.length - builds, 1, "the hit builds nothing");
  assert.equal(seen.length, 2);
  assert.equal(seen[1].create, seen[0].create, "no fresh closure on the hit");
  assert.equal(seen[1].key, seen[0].key);
  assert.equal(concat, concatFirst, "the hit builds no key string");
});

test("H2: getPlayerWheelMeshes (via drawPlayerWheels): a hit reuses the hoisted builder", () => {
  const v = carDrawVm();
  const { ctx, carDraw } = v;
  const cars = v.field((_c, i) => 100 + i * 9), me = cars.find((c) => c.isPlayer);
  me.speed = 30;
  const m = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, me.s, 1]);
  const opts = { roughness: 0.55, metalness: 0.30, specular: 0.45, emissive: 0, doubleSided: true };
  carDraw.advanceWheelPhases(1 / 60);
  const seen = spyPut(ctx);
  carDraw.drawPlayerWheels(me, m, 1 / 60, opts, false, 0, 1, false);
  const wheels = v.rec.wheels;
  carDraw.drawPlayerWheels(me, m, 1 / 60, opts, false, 0, 1, false);
  const mine = seen.filter((s) => s.key.indexOf("field:") !== 0);
  assert.equal(mine.length, 2, "one player wheel-pair lookup per draw");
  assert.equal(mine[1].create, mine[0].create, "no fresh closure on the hit");
  assert.equal(mine[1].key, mine[0].key);
  assert.equal(v.rec.wheels, wheels, "the hit builds no wheel layers");
});

test("H3: CarHero.rivalPalettes().painted: a hit reuses the hoisted builder", () => {
  const { ctx } = carDrawVm();   // BoundedCache, the real LRU putBoundedMesh wraps
  if (!ctx.CarHero) runInVm(ctx, "js/car/car-hero.js");   // lazy (desktop detail >= 2): not in the helper's roster
  const seen = [], made = [];
  const gfx = { createMesh: (g) => (made.push(g), { g }), freeMesh() {} };
  const put = (cache, order, key, create, max) => {
    seen.push(create);
    return ctx.BoundedCache.put(cache, order, key, create, max, () => {});
  };
  const pal = ctx.CarHero.rivalPalettes(gfx, put);
  const geom = { pos: new Float32Array(3), col: new Float32Array([1, 0, 0.2]), idx: new Uint16Array(0) };
  pal.neutral(geom, false);
  const livery = { c1: [0.1, 0.2, 0.3], c2: [0.4, 0.5, 0.6] };
  const a = pal.painted(false, livery), n = made.length, b = pal.painted(false, livery);
  assert.equal(a, b, "the second call is a cache hit");
  assert.equal(made.length, n, "the hit uploads nothing");
  assert.equal(seen.length, 2);
  assert.equal(seen[1], seen[0], "no fresh closure on the hit");
  // The hoisted builder still paints from the livery it was handed on the miss.
  const other = pal.painted(false, { c1: [1, 1, 1], c2: [0, 0, 0] });
  assert.notEqual(other, a);
  assert.equal(other.g.col[0], 1, "primary weight 1 → c1.r");
});
