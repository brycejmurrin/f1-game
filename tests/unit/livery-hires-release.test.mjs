/* livery-hires-release.test.mjs — the desktop hi-res (2048×2560) livery atlas canvas is released
 * (#7516). LiveryTex.buildAtlas reuses ONE hi-res canvas; car-draw.js's deferred hi-res finish()
 * hands it back through LiveryTex.releaseAtlas once the bitmap / GPU copy owns the pixels, which
 * frees the backing store (width 0). A canvas a texture still reads (TLX before upload) is kept
 * and no longer reused.
 *
 * Run: node --test tests/unit/livery-hires-release.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { loadCrests } from "../../tools/car/crest-sweep.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";
import { carDrawVm, runInVm } from "../helpers/car-draw-vm.mjs";

const { RecCtx } = loadCrests();

function loadAtlas(globals = {}) {
  const canvases = [];
  const sb = {
    console, Math, Object, Array, String, Number, JSON, Map, Set, isNaN, isFinite, parseInt, parseFloat,
    document: { querySelector: () => null,
                createElement: () => {
                  const rec = new RecCtx();
                  const c = { getContext: () => rec, width: 0, height: 0 };
                  canvases.push(c);
                  return c;
                } },
    ...globals,
  };
  sb.globalThis = sb;
  vm.createContext(sb);
  for (const f of ["js/core/log.js", "js/core/mat4.js", "js/data/teams.js", "js/car/liveries.js", "js/car/crest-paths.js", "js/car/livery-graphics.js", "js/car/crest-draw.js", "js/car/liverytex.js"])
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), sb, { filename: absSrc(f) });
  const LT = vm.runInContext("LiveryTex", sb);
  const live = () => canvases.filter((c) => c.width > 0 && c.height > 0).length;
  return { LT, canvases, live, hiRes: () => LT.buildAtlas("ferrari", {}, 16, true, true) };
}

test("two hi-res builds, each handed back after upload, leave at most one live canvas", () => {
  const A = loadAtlas();
  assert.equal(A.LT.IS_MOBILE, false, "node has no UA: the desktop path");
  const a = A.hiRes();
  assert.equal(a.width, A.LT.SIZE, "the hi-res atlas is the authored 2048");
  A.LT.releaseAtlas(a, false);
  assert.equal(a.width, 0, "released: the backing store is freed");
  const b = A.hiRes();
  assert.equal(b, a, "the next hi-res build reuses the one canvas");
  assert.ok(A.live() <= 1, `${A.live()} live canvases of non-zero size`);
  A.LT.releaseAtlas(b, false);
  assert.equal(A.live(), 0);
});

test("a build while the hi-res canvas is busy gets its own; a pinned canvas is kept and not reused", () => {
  const A = loadAtlas();
  assert.equal(A.LT.IS_MOBILE, false);
  const a = A.hiRes();
  const b = A.hiRes();
  assert.notEqual(b, a, "a busy canvas is never repainted under a pending upload");
  A.LT.releaseAtlas(b, false);
  A.LT.releaseAtlas(a, true);
  assert.equal(a.width, A.LT.SIZE, "a texture still reads a pinned canvas: its pixels stay");
  const c = A.hiRes();
  assert.notEqual(c, a, "a pinned canvas is not reused");
  A.LT.releaseAtlas(c, false);
  assert.ok(A.live() <= 1);
});

test("decal-cache.js hands the hi-res canvas back after its upload, and on a build that never finished", () => {
  const src = fs.readFileSync(path.join(ROOT, "js/car/decal-cache.js"), "utf8");   // out of car-draw.js (#8015 m1)
  assert.match(src, /releaseAtlas\(canvas, installed && !bitmap && !!\(next && next\.tex && next\.tex\.image === canvas\)\)/,
    "finish() releases unless a TLX texture still reads the canvas");
  assert.doesNotMatch(src, /fail\(e\);\s*releaseAtlas\(canvas, false\);\s*\} finally/, "the catch never frees a canvas an installed texture reads (#9439)");
});

// #10146 m3: a paint that throws after hiResAtlas() took the pooled canvas left hiResBusy set for the
// session (the caller's catch never saw the canvas), so every later hi-res build made a fresh ~21 MB one.
test("a hi-res build that throws hands the pooled canvas back for the next build", () => {
  const A = loadAtlas();
  const a = A.hiRes();
  A.LT.releaseAtlas(a, false);
  const getContext = a.getContext;
  a.getContext = () => { throw new Error("painter boom"); };
  assert.throws(() => A.hiRes(), /painter boom/, "the throw still reaches the caller");
  a.getContext = getContext;
  const made = A.canvases.length;
  const b = A.hiRes();
  assert.equal(b, a, "the next hi-res build reuses the pooled canvas");
  assert.equal(A.canvases.length, made, "no fresh hi-res canvas");
  A.LT.releaseAtlas(b, false);
});

// #16057: graveBytes() read `.canvas` off the parked handle, which no backend sets, so a parked preview counted 0
// toward the byte trim. Real LiveryTex sizes, a backend-shaped handle, each tier a preview is painted at.
for (const [who, rival, liveryHi] of [["the player's", false, false], ["an EXTREME near rival's", true, true], ["a half-tier rival's", true, false]]) {
  test(`${who} parked preview counts its painted bytes until reap or forget`, () => {
    const A = loadAtlas({ GfxQuality: { feature: (n) => n === "liveryHi" && liveryHi } });
    const v = carDrawVm({ decalCache: false });
    runInVm(v.ctx, "js/car/decal-cache.js");
    const cache = {}, idle = [], freed = [], atTrim = [], team = { id: "ferrari" };
    v.ctx.LiveryTex = A.LT;
    v.ctx.requestIdleCallback = (cb) => { idle.push(cb); };
    const G = { store: { get: () => 0 }, teamIdx: 0, livDraftOverride: null,
      gfx: { backend: "glx", createTexture: () => ({ id: "hi" }), freeTexture: (t) => freed.push(t) } };
    const atlasBytes = (c) => Math.round(c.width * c.height * 4 * 4 / 3);
    const hi = v.ctx.DecalCache.create({ G, Log: { warn() {}, info() {} }, host: { has: (k) => k in cache, get: (k) => cache[k],
      set: (k, t) => { cache[k] = t; }, trim: () => atTrim.push(hi.graveBytes()), keyFor: (t, n) => t.id + ":" + n,
      livOf: () => ({}), crisp: (t) => t, atlasBytes } });
    const painted = atlasBytes(A.LT.buildAtlas(team.id, {}, 16, !rival, false));
    assert.ok(painted > 0);
    const swap = (num) => {
      const key = team.id + ":" + num;
      cache[key] = { id: "prev" + num };
      hi.schedule(team, num, key, rival);
      while (idle.length) idle.shift()({ didTimeout: true, timeRemaining: () => 0 });
      assert.equal(cache[key].id, "hi", "the 2048 swapped in");
      return key;
    };
    const key = swap(16);
    assert.deepEqual(atTrim, [painted], "the trim after the swap sees the parked preview");
    swap(17);
    assert.equal(hi.graveBytes(), 2 * painted);
    hi.forget(key, cache[key]);
    assert.equal(hi.graveBytes(), painted, "forget takes only its own key's bytes");
    hi.reap();
    assert.equal(hi.graveBytes(), 0);
    assert.deepEqual(freed.map((t) => t.id), ["prev16", "prev17"]);
  });
}
