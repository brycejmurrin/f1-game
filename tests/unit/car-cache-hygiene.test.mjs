/* car-cache-hygiene — latent cache faults in js/car/ (#7365, ledger #7343):
 *   C4  getCarDecalTexture frees a texture it made (or took from the draft
 *       spares) when a later step throws, and never caches it half-built;
 *   C2  putBoundedMesh does not cache a null create(): its key used to re-push
 *       onto `order` per miss, and the duplicates could evict a live entry;
 *   (C1, the getForearm fast path, went with the dead forearm mesh, #10149.)
 * Run: node --test tests/unit/car-cache-hygiene.test.mjs */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { carDrawVm } from "../helpers/car-draw-vm.mjs";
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
