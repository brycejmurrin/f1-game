// TLX must not keep a createTexture() source alive after the GPU has it.
//
// three keeps texture.image for the texture's whole life, and
// Texture.dispose() frees only the GPU copy. Every cached livery atlas (a
// 1024x1280 canvas, ~5 MB) stayed pinned — 48 in car-draw.js's cache plus
// whatever the decal-material cache in tsl-fx.js still referenced. tlx.js now
// swaps the source for a 1x1 stand-in from three's onUpdate hook (after the
// upload), and freeTexture retires the decal materials bound to the texture.
//
// This lifts the real helpers out of the sources (not re-implementations) and
// runs them against three r186's real Texture from the vendored core build.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { carDrawVm } from "../helpers/car-draw-vm.mjs";
import vm from "node:vm";
import { loadCrests } from "../../tools/car/crest-sweep.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { symbolSource } from "../helpers/game-source.mjs";
import { withTlxUtil, seedTlxUtil } from "../helpers/tlx-util-vm.mjs";
import { ROOT } from "../helpers/root.mjs";


seedTlxUtil();   // TLX files release through TLXUtil at call time (#7334): new Function slices read the global


const TEXPOOL_SRC = fs.readFileSync(path.join(ROOT, "js/render/three/tlx-texpool.js"), "utf8");
const TLX = fs.readFileSync(path.join(ROOT, "js/render/three/tlx.js"), "utf8");
const TEXHANDLE_SRC = fs.readFileSync(path.join(ROOT, "js/render/three/tlx-texhandle.js"), "utf8");   // createTexture / refillTexture (#9718 m1)
const FX = fs.readFileSync(path.join(ROOT, "js/render/three/tsl-fx.js"), "utf8");
const THREE = await import(pathToFileURL(path.join(ROOT, "vendor/three-0.187.0/three.core.min.js")).href);

function slice(src, startMarker, endMarker, what) {
  const a = src.indexOf(startMarker);
  assert.notEqual(a, -1, what + ": start marker moved — update this test, do not delete it");
  const b = src.indexOf(endMarker, a);
  assert.notEqual(b, -1, what + ": end marker moved — update this test");
  return src.slice(a, b);
}

const UTIL_STAND = slice(fs.readFileSync(path.join(ROOT, "js/render/three/tlx-util.js"), "utf8"), "let _texStandIn = null;", "// Capture the unpreserved", "texStandIn");

function liftRelease(fakeDocument, Bitmap = class ImageBitmap {}) {
  const body = UTIL_STAND + slice(TLX, "function releaseTexSource(t) {", "/** create(canvas, opts)", "releaseTexSource");
  // eslint-disable-next-line no-new-func
  return new Function("document", "ImageBitmap", `"use strict";${body};return { releaseTexSource, texStandIn };`)(
    fakeDocument, Bitmap);
}
const fakeDoc = () => ({ createElement: (tag) => ({ tag, width: 300, height: 150 }) });

class Bitmap {
  constructor(src = { width: 64, height: 32 }) { this.width = src.width; this.height = src.height; this.closeCalls = 0; }
  close() { this.closeCalls++; this.width = this.height = 0; }
}

function liftTextures({ mobileTier = false, isMobile = false, initTexture = () => {}, fx = null, copy = null } = {}) {
  const free = slice(TLX, "        freeTexture(t) {", "        texCensus:", "freeTexture");
  const { releaseTexSource, texStandIn } = liftRelease(fakeDoc(), Bitmap);
  // The real backend methods and retired-texture pool, real vendored Texture/dispose dispatcher;
  // only GPU upload is stubbed. `pool`/`stat`/`age` expose the pool for the reuse tests below.
  // The pool is TLXTexPool (tlx-texpool.js, carved out of tlx.js in #6821), created exactly as TLX.create does.
  const texPool = new Function("ImageBitmap", `${TEXPOOL_SRC}; return TLXTexPool;`)(Bitmap);
  const poolM = texPool.create({ fx: () => fx, texStandIn });
  const renderer = copy ? { initTexture, copyTextureToTexture: copy } : { initTexture };
  // createTexture / refillTexture are TLXTexHandle (tlx-texhandle.js, #9718 m1), created exactly as TLX.create does.
  const handle = new Function("THREE", `${TEXHANDLE_SRC}; return TLXTexHandle;`)(THREE)
    .create({ THREE, renderer: () => renderer, pool: poolM, releaseTexSource, mobileTier, isMobile });
  return new Function("THREE", "renderer", "fx", "ImageBitmap", "retireTexture", "_texStat", "flushTexPool", "ageTexPool", "POOLM", "H",
    `return ({ createTexture: H.createTexture, refillTexture: H.refillTexture, ${free} pool: POOLM.entries(), stat: POOLM.stat, age: POOLM.age, flush: POOLM.flush });`)(
    THREE, renderer, fx, Bitmap, poolM.retire, poolM.stat, poolM.flush, poolM.age, poolM, handle);
}

test("TLX canvas UV matrices are seeded once and stay static through repaint and reuse", async (t) => {
  const { TSL } = await import("../../vendor/three-0.187.0/three.webgpu.min.js");
  const dynamic = new THREE.Texture();
  dynamic.updateMatrix();
  const matrixUpdates = t.mock.method(THREE.Texture.prototype, "updateMatrix");
  const gfx = liftTextures();
  const canvas = () => ({ width: 64, height: 32, getContext() {} });
  const h = gfx.createTexture(canvas()), tex = h.tex;
  const uv = TSL.texture(tex)._getMatrixUniform();
  const identity = dynamic.matrix.elements;
  assert.equal(tex.matrixAutoUpdate, false);
  assert.equal(matrixUpdates.mock.callCount(), 1, "creation seeds the transform");
  for (let i = 0; i < 4; i++) uv.update({});
  assert.deepEqual(uv.value.elements, identity);
  assert.equal(gfx.refillTexture(h, canvas()), true);
  gfx.freeTexture(h);
  const reused = gfx.createTexture(canvas());
  assert.equal(reused.tex, tex);
  uv.update({});
  assert.deepEqual(uv.value.elements, identity);
  assert.equal(matrixUpdates.mock.callCount(), 1, "object updates, repaint and pool reuse make no more writes");
  for (const src of [new Bitmap(), { width: 16, height: 16 }, null])
    assert.equal(gfx.createTexture(src).tex.matrixAutoUpdate, true, "other texture sources keep their standard UV updates");
  gfx.freeTexture(reused);
  const image = gfx.createTexture({ width: 64, height: 32 }).tex;
  assert.equal(image, tex, "pool compatibility stays based on size and bitmap kind");
  assert.equal(image.matrixAutoUpdate, true, "a reused texture with a non-canvas source updates normally");
  const nextCanvas = gfx.createTexture(canvas());
  assert.equal(gfx.refillTexture(nextCanvas, { width: 64, height: 32 }), true);
  assert.equal(nextCanvas.tex.matrixAutoUpdate, true, "a non-canvas refill restores automatic UV updates too");
});

test("phone AI atlases snapshot before scratch reuse on STANDARD and HIGH, including pooled textures", () => {
  const { RecCtx } = loadCrests();
  for (const [isMobile, mobileTier] of [[true, true], [true, false], [false, false]]) {
    const document = { querySelector: () => null, createElement: () => {
      const ctx = new RecCtx(); let width, height, generation = 0;
      return { getContext: () => ctx, get generation() { return generation; },
        get width() { return width; }, set width(v) { width = v; generation++; },
        get height() { return height; }, set height(v) { height = v; generation++; } };
    } };
    const ctx = vm.createContext(withTlxUtil({ document, GLX: { isMobile, mobileTier }, console: { log() {}, warn() {}, error() {}, info() {} } }));
    for (const file of ["js/core/log.js", "js/core/mat4.js", "js/data/teams.js", "js/car/liveries.js", "js/car/crest-paths.js",
      "js/car/livery-graphics.js", "js/car/crest-draw.js", "js/car/liverytex.js"])
      vm.runInContext(fs.readFileSync(path.join(ROOT, file), "utf8"), ctx, { filename: absSrc(file) });
    const painter = vm.runInContext("LiveryTex", ctx), copies = new Map(); let uploads = 0;
    const upload = tex => { uploads++; copies.set(tex, tex.image.generation); tex.onUpdate?.(tex); };
    const gfx = liftTextures({ isMobile, mobileTier, initTexture: upload });
    const firstCanvas = painter.buildAtlas("ferrari", { c1: [.8, 0, 0], c2: [0, 0, 0] }, 16, false, false);
    const expected = firstCanvas.generation, first = gfx.createTexture(firstCanvas), firstTex = first.tex;
    const secondCanvas = painter.buildAtlas("mercedes", { c1: [0, .8, .8], c2: [0, 0, 0] }, 63, false, false);
    const second = gfx.createTexture(secondCanvas);
    assert.equal(firstTex.anisotropy, 4, "fresh AI textures retain their existing 4x sampler");
    assert.equal(second.tex.anisotropy, 4);
    assert.equal(firstCanvas === secondCanvas, isMobile, "only phones reuse the actual painter's scratch canvas");
    assert.equal(uploads, isMobile ? 2 : 0, "each phone create snapshots once synchronously; desktop stays deferred");
    if (!isMobile) { upload(firstTex); upload(second.tex); }
    assert.equal(copies.get(firstTex), expected, "first car pixels are captured before painting the second car");
    gfx.freeTexture(first);
    const thirdCanvas = painter.buildAtlas("ferrari", { c1: [.2, .2, .8], c2: [0, 0, 0] }, 16, false, false);
    const thirdExpected = thirdCanvas.generation, beforeReuse = uploads, third = gfx.createTexture(thirdCanvas);
    assert.equal(third.tex, firstTex, "same-size canvas still reuses the retired texture");
    assert.equal(uploads - beforeReuse, isMobile ? 1 : 0, "pooled phone texture also snapshots exactly once");
    if (!isMobile) upload(third.tex);
    assert.equal(copies.get(third.tex), thirdExpected);
    assert.deepEqual({ made: gfx.stat.made, reused: gfx.stat.reused }, { made: 2, reused: 1 });
  }
});

test("player atlas anisotropy is final before eager upload releases its canvas, including pooled reuse", () => {
  for (const [isMobile, mobileTier] of [[true, true], [true, false], [false, false]]) {
    const r = carDrawVm(), copies = []; let generation = 0;
    const gfx = liftTextures({ isMobile, mobileTier, initTexture: tex => {
      copies.push({ tex, anisotropy: tex.anisotropy, version: tex.version, generation: tex.image.generation });
      tex.onUpdate?.(tex);
    } });
    Object.assign(r.G.gfx, gfx, { isMobile, mobileTier, backend: "three" });
    r.ctx.LiveryTex = { IS_MOBILE: mobileTier, playerHiResDeferred: () => false,
      buildAtlas: () => ({ width: 1024, height: 1280, generation: ++generation }) };
    let firstTex;
    for (let edit = 0; edit < 2; edit++) {
      const before = copies.length;
      const handle = r.carDraw.getCarDecalTexture({ id: "ferrari" }, 16, true, false);
      const tex = handle.tex;
      assert.equal(tex.anisotropy, 8, "the player's grazing-angle quality remains 8x");
      if (edit) assert.equal(tex, firstTex, "player atlas keeps retired texture reuse");
      else firstTex = tex;
      assert.equal(copies.length - before, isMobile ? 1 : 0, "desktop remains deferred; phone snapshots once");
      if (isMobile) {
        const uploaded = copies.at(-1);
        assert.equal(uploaded.anisotropy, 8, "sampler is final before onUpdate drops the source");
        assert.equal(tex.version, uploaded.version, "crispPlayerDecal cannot schedule a second upload from the 1x1 stand-in");
        assert.equal(uploaded.generation, edit + 1);
        assert.equal(tex.image.width, 1, "the source was genuinely released during eager upload");
      }
      r.carDraw.invalidateDecalTextures("ferrari");
    }
  }
});

test("an owned bitmap stays open through upload and closes once when its texture is freed", () => {
  const gfx = liftTextures(), bitmap = new Bitmap();
  const h = gfx.createTexture(bitmap, { disposeSource: (source) => source.close() }), tex = h.tex;
  assert.equal(tex.image, bitmap);
  tex.onUpdate(tex);
  assert.equal(tex.image, bitmap, "three still needs the ImageBitmap identity for flipY");
  assert.equal(bitmap.closeCalls, 0, "upload must not close a retained source");
  gfx.freeTexture(h); gfx.freeTexture(h); tex.dispose();
  assert.equal(bitmap.closeCalls, 1);
  assert.equal(bitmap.width, 0);
  assert.equal((tex._listeners?.dispose || []).length, 0, "the one-shot ownership listener is removed");
});

test("owned source disposal works before upload and after eager mobile upload", () => {
  for (const isMobile of [false, true]) {
    let uploads = 0;
    const bitmap = new Bitmap(), gfx = liftTextures({ mobileTier: isMobile, isMobile, initTexture: (tex) => {
      uploads++; tex.onUpdate(tex); assert.equal(bitmap.closeCalls, 0);
    } });
    const h = gfx.createTexture(bitmap, { disposeSource: (source) => source.close() });
    assert.equal(uploads, isMobile ? 1 : 0);
    h.tex.dispose(); gfx.freeTexture(h);
    assert.equal(bitmap.closeCalls, 1);
  }
});

test("borrowed bitmaps are not closed by texture disposal", () => {
  const gfx = liftTextures(), bitmap = new Bitmap(), h = gfx.createTexture(bitmap);
  h.tex.onUpdate(h.tex); gfx.freeTexture(h);
  assert.equal(bitmap.closeCalls, 0);
  assert.equal(bitmap.width, 64);
});

test("a throwing source disposer cannot stop GPU disposal listeners or run twice", () => {
  let closes = 0, gpuDisposals = 0;
  const gfx = liftTextures(), h = gfx.createTexture(new Bitmap(), { disposeSource: () => {
    closes++; throw new Error("source already unavailable");
  } });
  h.tex.addEventListener("dispose", () => { gpuDisposals++; });
  h.tex.dispose(); h.tex.dispose();
  assert.equal(closes, 1);
  assert.equal(gpuDisposals, 2, "other dispose listeners still execute");
});

test("CarDraw transfers its hi-res bitmap lifetime through TLX eviction and invalidation", async (t) => {
  const r = carDrawVm(), gfx = liftTextures(), bitmaps = [], idle = [];
  Object.assign(r.G.gfx, gfx, { backend: "three", drawDecal() {}, uploadTexture(h) { h.tex.onUpdate?.(h.tex); } });
  r.ctx.LiveryTex = { IS_MOBILE: false, playerHiResDeferred: () => true,
    buildAtlas: (_team, _livery, _num, _player, hi) => ({ width: hi ? 2048 : 1024, height: hi ? 2560 : 1280 }) };
  r.ctx.requestIdleCallback = (fn) => { idle.push(fn); };
  r.ctx.createImageBitmap = async (src) => { const b = new Bitmap(src); bitmaps.push(b); return b; };
  for (let i = 0; i < 12; i++) {
    r.carDraw.drawCarDecals({ id: "team" + i }, new Float32Array(16), true, 1, false, true);
    while (idle.length) idle.shift()({ didTimeout: false, timeRemaining: () => 50 });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(bitmaps.at(-1).closeCalls, 0, "the current livery stays usable");
    const tex = r.carDraw.getCarDecalTexture({ id: "team" + i }, 1, true).tex;
    assert.equal(tex.image, bitmaps.at(-1), "anisotropy upgrades preserve the live bitmap identity");
    assert.equal(tex.anisotropy, 8);
  }
  assert.equal(bitmaps.length, 12);
  const afterLru = bitmaps.filter((b) => b.closeCalls === 0).length;
  for (let i = 0; i < 12; i++) r.carDraw.invalidateDecalTextures("team" + i);
  t.diagnostic(JSON.stringify({ created: bitmaps.length, openAfterLru: afterLru,
    openAfterInvalidation: bitmaps.filter((b) => b.closeCalls === 0).length }));
  assert.ok(afterLru <= 6, "evicted bitmap storage must be closed, not await GC");
  assert.deepEqual(bitmaps.map((b) => b.closeCalls), Array(12).fill(1));
});

test("the source is swapped for a 1x1 stand-in without moving the texture version", () => {
  const { releaseTexSource } = liftRelease(fakeDoc());
  const atlas = { width: 1024, height: 1280, tag: "canvas" };
  const t = new THREE.Texture(atlas);
  t.onUpdate = releaseTexSource;
  t.needsUpdate = true;
  const v = t.version;
  // three calls texture.onUpdate(texture) right after the upload.
  assert.equal(t.onUpdate(t), true);
  assert.notEqual(t.image, atlas, "the atlas canvas is still referenced");
  assert.equal(t.image.width, 1);
  assert.equal(t.image.height, 1);
  assert.equal(t.version, v, "swapping the image must not schedule a re-upload");
  assert.equal(t.onUpdate, null, "the hook is one-shot");
});

test("every released texture shares one stand-in, and a second release is a no-op", () => {
  const { releaseTexSource } = liftRelease(fakeDoc());
  const a = new THREE.Texture({ width: 8, height: 8 });
  const b = new THREE.Texture({ width: 8, height: 8 });
  releaseTexSource(a); releaseTexSource(b);
  assert.equal(a.image, b.image);
  assert.equal(releaseTexSource(a), false);
});

test("ImageBitmap sources are kept (three's flipY uniform tests instanceof ImageBitmap)", () => {
  const Bitmap = class ImageBitmap {};
  const body = UTIL_STAND + slice(TLX, "function releaseTexSource(t) {", "/** create(canvas, opts)", "releaseTexSource");
  // eslint-disable-next-line no-new-func
  const { releaseTexSource } = new Function("document", "ImageBitmap",
    `"use strict";${body};return { releaseTexSource };`)(fakeDoc(), Bitmap);
  const bmp = new Bitmap();
  const t = new THREE.Texture(bmp);
  assert.equal(releaseTexSource(t), false);
  assert.equal(t.image, bmp);
});

test("no document (worker / harness): the source is kept rather than nulled", () => {
  const { releaseTexSource } = liftRelease(undefined);
  const src = { width: 4, height: 4 };
  const t = new THREE.Texture(src);
  assert.equal(releaseTexSource(t), false);
  assert.equal(t.image, src);
});

test("createTexture wires the release hook, and uploads at creation on every phone", () => {
  const body = slice(TEXHANDLE_SRC, "      createTexture(src, opts) {", "      // Upload a createTexture() handle NOW", "createTexture");
  assert.match(body, /t\.onUpdate = releaseTexSource;/);
  assert.ok(body.indexOf("t.onUpdate = releaseTexSource") < body.indexOf("t.needsUpdate = true"),
    "the hook must be set before the upload can run");
  // liverytex.js paints every phone atlas on ONE scratch canvas: a deferred
  // upload would copy whichever car was painted last.
  assert.match(body, /if \(isMobile\) \{ try \{ renderer\.initTexture\(t\); \}/);
  const lt = fs.readFileSync(path.join(ROOT, "js/car/liverytex.js"), "utf8");
  assert.match(lt, /IS_MOBILE = typeof GLX !== "undefined" && !!GLX\.mobileTier/,
    "liverytex's scratch gate changed — re-check TLX's eager-upload gate matches it");
  assert.match(TLX, /const mobileTier = \(typeof GLX !== "undefined" && !!GLX\.mobileTier\);/);
  assert.match(TLX, /const isMobile = \(typeof GLX !== "undefined" && !!GLX\.isMobile\);/);
});

test("freeTexture retires the decal materials bound to the texture when it is disposed", () => {
  const free = slice(TLX, "        freeTexture(t) {", "        texCensus:", "freeTexture");
  assert.match(free, /retireTexture\(t\.tex,/);
  const disposeBody = slice(TEXPOOL_SRC, "function disposePooled(t) {", "function retireTexture(", "disposePooled");
  assert.ok(disposeBody.indexOf("fx.releaseTexture(t)") >= 0 && disposeBody.indexOf("fx.releaseTexture(t)") < disposeBody.indexOf("TLXUtil.safeDispose(t)"));

  const body = slice(FX, "    function releaseTexture(tex) {", "    function decalMaterialFor(tex, glow) {", "releaseTexture");
  assert.match(FX, /decalMaterialFor, releaseTexture,/, "releaseTexture is not exported from TLXShaders.fx");
  const decalCache = new Map(), _evicted = [], _fxMats = [];
  // eslint-disable-next-line no-new-func
  const texA = { id: 1 }, texB = { id: 2 }, mirTex = { id: 3 }, glass = { __tlxTex: mirTex };
  // _glassMat: tsl-fx's one cockpit-glass material (mirrorGlassMaterial), keyed on the mirror target's texture.
  // _decalDrop keeps the per-draw texture -> glow index (decalByTex, #4556) in step with decalCache.
  const drop = slice(FX, "    const decalByTex = new Map();", "    function _decalDrop(k, v) {", "decalByTex") +
    slice(FX, "    function _decalDrop(k, v) {", "\n    }\n", "_decalDrop") + "\n    }\n";
  const fx = new Function("decalCache", "_evicted", "_fxMats", "glass",
    `"use strict";let _glassMat = glass;${drop}${body};return { releaseTexture, glass: () => _glassMat };`)(decalCache, _evicted, _fxMats, glass);
  const releaseTexture = fx.releaseTexture;
  const mA0 = { map: texA }, mA1 = { map: texA }, mB = { map: texB };
  decalCache.set("1|0", mA0); decalCache.set("1|0.35", mA1); decalCache.set("2|0", mB);
  _fxMats.push(mA0, mB, mA1);
  assert.equal(releaseTexture(texA), 2);
  assert.deepEqual([...decalCache.keys()], ["2|0"]);
  assert.deepEqual(_evicted, [mA0, mA1], "disposal is deferred to present(), like the LRU eviction");
  assert.deepEqual(_fxMats, [mB], "the SSR-MRT registry must not pin a retired material");
  assert.equal(releaseTexture(null), 0);
  assert.equal(fx.glass(), glass, "a decal texture leaves the mirror glass alone");
  // #4219: tlx.js releaseMirror retires the glass material naming the freed mirror target (deferred, like the decals).
  assert.equal(releaseTexture(mirTex), 1);
  assert.equal(fx.glass(), null, "the next drawMirrorGlass builds a material on the new target");
  assert.equal(_evicted.at(-1), glass);
  assert.equal(releaseTexture(mirTex), 0, "a second release is a no-op");
});

// ── RETIRED TEXTURES ARE REUSED (garage livery edits; WebKit #76225) ─────────────────────────────
// A livery edit frees and re-creates the same-sized atlases. freeTexture parks the texture in a
// small pool and the next createTexture of the SAME size re-fills it in place (three r186 re-uploads
// a version bump into the existing GPU texture), so N edits cost 0 new GPU textures after the first.
const canvas = (w = 1024, h = 1280) => ({ width: w, height: h, tag: "canvas" });
function poolRig() {
  const released = [], disposed = [];
  const gfx = liftTextures({ fx: { releaseTexture: (t) => released.push(t) } });
  const watch = (h) => { h.tex.addEventListener("dispose", () => disposed.push(h.tex)); return h; };
  return { gfx, released, disposed, watch };
}

test("N same-size free/create cycles allocate ONE texture and re-fill it in place", () => {
  const { gfx, disposed } = poolRig();
  const first = gfx.createTexture(canvas()), T = first.tex;
  T.onUpdate(T);
  let h = first;
  for (let i = 0; i < 50; i++) {
    gfx.freeTexture(h);
    const src = canvas();
    h = gfx.createTexture(src);
    assert.equal(h.tex, T, `edit ${i + 1}: the retired texture is reused`);
    assert.equal(h.tex.image, src, "the new source is the image to upload");
    assert.ok(h.tex.version > 1, "needsUpdate moved the version: three re-uploads in place");
    assert.equal(typeof h.tex.onUpdate, "function", "the reused texture drops its source after the next upload too");
    h.tex.onUpdate(h.tex);
  }
  assert.deepEqual({ made: gfx.stat.made, reused: gfx.stat.reused }, { made: 1, reused: 50 });
  assert.equal(disposed.length, 0);
});

// The garage's live-atlas trace tick (js/garage/scene.js) repaints a 512² canvas every 1.5 s. It used to
// create + free a texture per tick; a tick whose pool entry was gone minted a new one, the one-texture count
// garage-livery-churn.spec.js caught on llvmpipe. refillTexture re-fills the live handle in place.
test("refillTexture re-fills the same texture in place: no create, the source re-uploads, the release hook re-arms", () => {
  const inits = [], gfx = liftTextures({ initTexture: (t) => inits.push(t) });
  const h = gfx.createTexture(canvas(512, 512)), T = h.tex;
  T.onUpdate(T);
  for (let i = 0; i < 20; i++) {
    const src = canvas(512, 512), v = T.version;
    assert.equal(gfx.refillTexture(h, src), true, `tick ${i + 1}: refilled`);
    assert.equal(h.tex, T, "the same handle and texture");
    assert.equal(T.image, src, "the repainted source is what uploads");
    assert.ok(T.version > v, "needsUpdate moved the version: three re-uploads into the existing GPU texture");
    assert.equal(typeof T.onUpdate, "function", "the source is dropped again after this upload");
    T.onUpdate(T);
  }
  assert.deepEqual({ made: gfx.stat.made, reused: gfx.stat.reused }, { made: 1, reused: 0 }, "no texture created or pooled per tick");
  assert.equal(inits.length, 0, "desktop: three uploads at the next draw");
});

test("refillTexture refuses a different size, a different source kind, or a freed handle", () => {
  const gfx = liftTextures(), h = gfx.createTexture(canvas(512, 512));
  assert.equal(gfx.refillTexture(h, canvas(1024, 512)), false, "a size change needs a new GPU texture");
  assert.equal(gfx.refillTexture(h, new Bitmap({ width: 512, height: 512 })), false, "a bitmap is not a canvas (three's flipY path)");
  assert.equal(gfx.refillTexture(null, canvas(512, 512)), false);
  gfx.freeTexture(h);
  assert.equal(gfx.refillTexture(h, canvas(512, 512)), false, "a freed handle is the pool's now");
});

// #7945 m1: the garage trace tick re-fills only its 256×128 region. refillTexture(h, src, at) uploads the subrect
// into its own small texture and copies it into the live GPU texture (three regenerates the destination's mips).
test("refillTexture with `at` copies a subrect into the live texture at the flipped offset", () => {
  const copies = [], gfx = liftTextures({ copy: (s, d, region, pos) => copies.push({ s, d, region, x: pos.x, y: pos.y }) });
  const h = gfx.createTexture(canvas(512, 512)), T = h.tex;
  T.onUpdate(T);   // uploaded: the GPU copy exists
  const trace = canvas(256, 128), v = T.version;
  for (let i = 0; i < 3; i++) assert.equal(gfx.refillTexture(h, trace, { x: 256, y: 0 }), true, `tick ${i + 1}`);
  assert.equal(copies.length, 3);
  assert.ok(copies.every((c) => c.d === T && c.region === null), "into the live texture, the whole source");
  assert.deepEqual([copies[0].x, copies[0].y], [256, 384], "x 256, y = 512 - 0 - 128 (flipY rows run bottom-up)");
  const sub = copies[0].s;
  assert.ok(copies.every((c) => c.s === sub), "one small source texture per handle, reused per tick");
  assert.equal(sub.image, trace);
  assert.deepEqual([sub.flipY, sub.premultiplyAlpha, sub.generateMipmaps], [true, true, false], "the atlas's upload flags, no mips of its own");
  assert.ok(sub.version >= 3, "each tick re-uploads the subrect");
  assert.equal(T.version, v, "the 512² atlas itself does not re-upload");
  assert.notEqual(T.image, trace, "the live texture keeps its released source");
  assert.deepEqual({ made: gfx.stat.made, reused: gfx.stat.reused }, { made: 1, reused: 0 });
  let disposed = 0; sub.addEventListener("dispose", () => disposed++);
  gfx.freeTexture(h);
  assert.equal(disposed, 1, "freeing the handle disposes its subrect source");
});

test("refillTexture refuses a subrect it cannot copy: the caller refills in full", () => {
  const copies = [], copy = (...a) => copies.push(a);
  const gfx = liftTextures({ copy }), h = gfx.createTexture(canvas(512, 512));
  assert.equal(gfx.refillTexture(h, canvas(256, 128), { x: 256, y: 0 }), false, "no GPU copy yet: nothing to copy into");
  h.tex.onUpdate(h.tex);
  assert.equal(gfx.refillTexture(h, canvas(256, 128), { x: 300, y: 0 }), false, "past the right edge");
  assert.equal(gfx.refillTexture(h, canvas(256, 128), { x: 0, y: 400 }), false, "past the bottom edge");
  assert.equal(gfx.refillTexture(h, new Bitmap({ width: 256, height: 128 }), { x: 0, y: 0 }), false, "a bitmap subrect");
  assert.equal(copies.length, 0);
  const plain = liftTextures(), p = plain.createTexture(canvas(512, 512));
  p.tex.onUpdate(p.tex);
  assert.equal(plain.refillTexture(p, canvas(256, 128), { x: 0, y: 0 }), false, "a renderer without copyTextureToTexture");
});

test("refillTexture uploads at once on a phone, as createTexture does", () => {
  const inits = [], gfx = liftTextures({ mobileTier: true, isMobile: true, initTexture: (t) => inits.push(t) });
  const h = gfx.createTexture(canvas(512, 512));
  inits.length = 0;
  assert.equal(gfx.refillTexture(h, canvas(512, 512)), true);
  assert.deepEqual(inits, [h.tex]);
});

test("a different size or source kind never takes a pooled texture", () => {
  const { gfx } = poolRig();
  const a = gfx.createTexture(canvas(1024, 1280));
  gfx.freeTexture(a);
  const pooled = gfx.pool[0].t;
  assert.notEqual(gfx.createTexture(canvas(512, 640)).tex, pooled, "size differs");
  assert.notEqual(gfx.createTexture(new Bitmap({ width: 1024, height: 1280 })).tex, pooled,
    "a bitmap never takes a canvas texture (three's flipY path differs by source kind)");
  assert.equal(gfx.pool.length, 1, "still parked for the next same-size canvas");
  assert.equal(gfx.createTexture(canvas(1024, 1280)).tex, pooled);
});

test("an owned bitmap (car-draw's hi-res swap) closes when its texture is retired, and the texture takes the next one", () => {
  const { gfx, released } = poolRig();
  const b1 = new Bitmap({ width: 2048, height: 2560 }), b2 = new Bitmap({ width: 2048, height: 2560 });
  const close = (src) => src.close();
  const h1 = gfx.createTexture(b1, { disposeSource: close }), T = h1.tex;
  T.onUpdate(T);
  gfx.freeTexture(h1);
  assert.equal(b1.closeCalls, 1, "retired = released: the bitmap storage is not held by the pool");
  assert.equal((T._listeners?.dispose || []).length, 0, "its dispose listener went with it");
  const h2 = gfx.createTexture(b2, { disposeSource: close });
  assert.equal(h2.tex, T, "same size, same kind: re-filled in place");
  assert.equal(T.image, b2);
  assert.equal(b2.closeCalls, 0);
  gfx.age(performance.now() + 60000);   // nothing pooled: the live texture is untouched
  assert.equal(b2.closeCalls, 0);
  gfx.freeTexture(h2); gfx.age(performance.now() + 60000);
  assert.equal(b2.closeCalls, 1, "closed exactly once when the texture finally dies");
  assert.deepEqual(released, [T], "and only then its decal materials go");
  assert.deepEqual({ made: gfx.stat.made, reused: gfx.stat.reused, disposed: gfx.stat.disposed }, { made: 1, reused: 1, disposed: 1 });
});

test("a source with no size is disposed on free, never parked", () => {
  const { gfx, released } = poolRig();
  const h = gfx.createTexture({ tag: "sizeless" }), t = h.tex;
  gfx.freeTexture(h);
  assert.equal(gfx.pool.length, 0);
  assert.deepEqual(released, [t]);
});

test("the pool is bounded and ages out: the oldest is disposed, with its decal materials", () => {
  const { gfx, released } = poolRig();
  const hs = [1, 2, 3, 4, 5, 6].map((i) => gfx.createTexture(canvas(64 * i, 64)));
  const texes = hs.map((h) => h.tex);
  for (const h of hs) gfx.freeTexture(h);
  assert.equal(gfx.pool.length, 4, "TEX_POOL_MAX");
  assert.deepEqual(released, texes.slice(0, 2), "only the disposed lose their decal materials; a pooled one keeps it for the next fill");
  for (const h of hs.slice(2)) assert.equal(h.tex, null);
  gfx.age(performance.now() + 60000);
  assert.equal(gfx.pool.length, 0, "an idle pool empties: a race never carries the garage's atlases");
  assert.deepEqual(released, texes);
  assert.equal(gfx.stat.disposed, 6);
});

test("a parked texture drops its CPU source", () => {
  const { gfx } = poolRig();
  const src = canvas(), h = gfx.createTexture(src), t = h.tex;   // freed before any upload
  gfx.freeTexture(h);
  assert.notEqual(t.image, src, "the canvas is not pinned by the pool");
  assert.equal(t.image.width, 1);
  assert.equal(t.onUpdate, null);
});

test("flushTexPool disposes every pooled texture now, with its decal materials (dropTrackWorld)", () => {
  const { gfx, released } = poolRig();
  const hs = [1, 2, 3].map((i) => gfx.createTexture(canvas(64 * i, 64)));
  const texes = hs.map((h) => h.tex);
  for (const h of hs) gfx.freeTexture(h);
  assert.equal(gfx.pool.length, 3);
  gfx.flush();
  assert.equal(gfx.pool.length, 0, "pool empty without waiting TEX_POOL_MS");
  assert.deepEqual(released, texes);
  assert.equal(gfx.stat.disposed, 3);
  gfx.flush();   // idempotent
  assert.equal(gfx.stat.disposed, 3);
});

test("dropTrackWorld flushes the gfx texture pool", () => {
  assert.match(symbolSource("function dropTrackWorld() {"), /gfx\??\.flushTexPool\??\.?\(\)/);
});

test("#13699: the direct rebuild in _loadTrackBody flushes the pool after freeing the old world, before Tracks.build", () => {
  const src = symbolSource("function _loadTrackBody(");
  const free = src.indexOf("freeTrackMeshes(track)"), flush = src.search(/gfx\??\.flushTexPool\??\.?\(\)/), build = src.indexOf("Tracks.build");
  assert.ok(free >= 0 && build > free, "rebuild branch frees then builds");
  assert.ok(flush > free && flush < build, "flushTexPool sits between freeTrackMeshes and Tracks.build");
});

test("#10301 m1: a subrect refill behind a queued full refill refills in full; once three uploads, the copy path is back", () => {
  const copies = [];
  const gfx = liftTextures({ copy: (...a) => copies.push(a) });
  const canvas = (w, h) => ({ width: w, height: h, getContext() {} });
  const h = gfx.createTexture(canvas(256, 128)), t = h.tex;
  t.onUpdate(t);   // three's first upload runs the real releaseTexSource
  assert.equal(gfx.refillTexture(h, canvas(256, 128)), true, "full refill, desktop: its upload waits for the next draw");
  assert.equal(gfx.refillTexture(h, canvas(32, 16), { x: 0, y: 0 }), false,
    "no copy: the queued full upload would land over it (the caller folds the rect into a full refill)");
  assert.equal(copies.length, 0);
  t.onUpdate(t);   // the next draw uploads the refill
  assert.equal(gfx.refillTexture(h, canvas(32, 16), { x: 0, y: 0 }), true, "uploaded: the subrect copies again");
  assert.equal(copies.length, 1);
});
