// assets-pack-lifecycle-1214.test.mjs — #11836: three lifecycle rows of the baked material pack
// (js/render/shared/assets.js), each proven by behaviour in a Node VM with stubbed _gfx, fetch and timers.
//   R1  a retry's fallback tier does not pin the session: followQuality() still follows GRAPHICS.
//   R2  readLayerBytesAsync's 8 s cap is clock time, not a count of 10 ms polls.
//   R3  a THROWING createTextureArray releases the in-flight normal-strip decode (bitmaps closed, no unhandled rejection).
//
// Run: node --test tests/unit/assets-pack-lifecycle-1214.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

function assetLoader(overrides = {}) {
  const sandbox = { scheduler: { yield: () => Promise.resolve() }, ...overrides };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  seedLog(sandbox);
  for (const f of ["js/render/shared/strip.js", "js/render/shared/pack-decode.js", "js/render/shared/assets.js"]) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), sandbox, { filename: absSrc(f) });
  }
  return sandbox.Assets;
}

const tick = () => new Promise((r) => setImmediate(r));
async function settle(n = 20) { for (let i = 0; i < n; i++) await tick(); }

test("R1: a timed-out load's low-tier retry does not pin the pack; followQuality() still follows GRAPHICS", async () => {
  const layers = [{ mat: 1, scale: 1 }];
  const manifest = { materials: { size: 2, albedo: "a.png", layers, low: { size: 1, albedo: "al.png", layers } } };
  const requestTimers = [];   // the REQUEST_MS deadlines, fired by hand
  let hangStrip = true, quality = "medium";
  const urls = [];
  const assets = assetLoader({
    setTimeout: (fn, ms) => (ms >= 15000 ? requestTimers.push(fn) : setTimeout(fn, ms)),
    clearTimeout: () => {},
    GfxQuality: { current: () => quality },
    async fetch(url) {
      if (url.endsWith("manifest.json")) return { ok: true, json: async () => manifest };
      urls.push(url.split("?")[0]);
      if (hangStrip) return new Promise(() => {});   // a strip too big for the link: never arrives
      return { ok: true, blob: async () => ({ size: 1 }) };
    },
    async createImageBitmap() { return { close() {} }; },
  });
  assets.init({ isMobile: true, createTextureArray: () => ({}), setMaterialMaps() {} });

  const first = assets.load();
  await settle();
  assert.ok(urls.length === 1 && urls[0].endsWith("/a.png"), "phone MEDIUM asks for the 256 px strip: " + urls);
  assert.ok(requestTimers.length >= 1, "the strip request armed its REQUEST_MS deadline");
  for (const fire of requestTimers.splice(0)) fire();
  assert.equal(await first, false, "the first load times out");
  assert.ok(String(assets.state().error).startsWith("asset request timed out"), assets.state().error);

  hangStrip = false;
  assert.equal(assets.retry(), true, "race entry retries once");
  assert.equal(await assets.load(), true, "the retry lands");
  assert.equal(assets.state().tier, "low", "a timed-out transfer retries on the 128 px tier");
  assert.ok(urls[urls.length - 1].endsWith("al.png"));

  quality = "high";
  assert.equal(assets.followQuality(), true, "GRAPHICS: HIGH reloads the pack off the fallback tier");
  assert.equal(await assets.load(), true);
  assert.equal(assets.state().tier, "high");

  // An explicit caller tier still pins.
  const pinned = assetLoader({
    GfxQuality: { current: () => "high" },
    async fetch(url) {
      if (url.endsWith("manifest.json")) return { ok: true, json: async () => manifest };
      return { ok: true, blob: async () => ({ size: 1 }) };
    },
    async createImageBitmap() { return { close() {} }; },
  });
  pinned.init({ isMobile: true, createTextureArray: () => ({}), setMaterialMaps() {} });
  assert.equal(await pinned.load({ tier: "low" }), true);
  assert.equal(pinned.followQuality(), false, "a forced tier stays");
});

// The minimum WebGL2 the async readback touches; the fence never signals.
function stuckGl() {
  const GL = { TEXTURE_2D: 10, FRAMEBUFFER: 11, COLOR_ATTACHMENT0: 12, FRAMEBUFFER_COMPLETE: 13, RGBA: 14, UNSIGNED_BYTE: 15,
    PIXEL_PACK_BUFFER: 20, STREAM_READ: 21, SYNC_GPU_COMMANDS_COMPLETE: 22, ALREADY_SIGNALED: 23, TIMEOUT_EXPIRED: 24,
    CONDITION_SATISFIED: 25, WAIT_FAILED: 26, NO_ERROR: 0 };
  let polls = 0, deleted = 0;
  const gl = { ...GL,
    pixelStorei() {}, createTexture() { return {}; }, createFramebuffer() { return {}; },
    bindTexture() {}, bindFramebuffer() {}, framebufferTexture2D() {}, texParameteri() {},
    checkFramebufferStatus() { return GL.FRAMEBUFFER_COMPLETE; },
    texImage2D() {}, createBuffer() { return {}; }, bindBuffer() {}, bufferData() {}, readPixels() {},
    fenceSync() { return {}; }, flush() {},
    clientWaitSync() { polls++; return GL.TIMEOUT_EXPIRED; },
    deleteSync() { deleted++; }, getBufferSubData() { throw new Error("never signalled"); }, deleteBuffer() {},
    getError() { return 0; }, isContextLost() { return false; }, getExtension() { return null; },
  };
  return { gl, polls: () => polls, deleted: () => deleted };
}

test("R2: readLayerBytesAsync gives up after ~8 s of CLOCK, not 800 polls, when every poll tick costs 1 s", async () => {
  let clock = 0, ticks = 0;
  const mock = stuckGl();
  const assets = assetLoader({
    performance: { now: () => clock },
    // A throttled (hidden-tab) timer: each poll's 10 ms wait lands a whole second later.
    setTimeout(fn) { ticks++; clock += 1000; setImmediate(fn); return ticks; },
    clearTimeout() {},
    OffscreenCanvas: class { getContext(kind) { return kind === "webgl2" ? mock.gl : null; } },
  });
  const size = 2, page = size * size * 4;
  const images = [];
  images[1] = { width: size, height: size, close() {} };   // an image layer: needs the scratch readback
  let guard;
  const done = await Promise.race([
    assets.readLayerBytesAsync(size, images, 4, new Uint8Array(page * 4)),
    new Promise((_, no) => { guard = setTimeout(() => no(new Error("still polling after 5 s of real time")), 5000); }),
  ]).finally(() => clearTimeout(guard));
  assert.deepEqual([...done], [], "no layer lands from a fence that never signals");
  assert.ok(ticks >= 7 && ticks <= 9, `gave up after ${ticks} ticks (${clock} ms of clock), expected ≈8`);
  assert.equal(mock.polls(), ticks + 1, "one poll per tick plus the first");
  assert.equal(mock.deleted(), 1, "the fence is released");
});

test("R3: a throwing createTextureArray releases the pending normal decode — bitmaps closed, no unhandledRejection", async () => {
  const unhandled = [];
  const onUnhandled = (e) => unhandled.push(e);
  process.on("unhandledRejection", onUnhandled);
  try {
    for (const cancelAfterThrow of [false, true]) {
      const albedoBlob = { size: 1, kind: "albedo" }, normalBlob = { size: 1, kind: "normal" };
      const normalBitmaps = [];
      let releaseNormal;
      const normalGate = new Promise((r) => { releaseNormal = r; });
      const assets = assetLoader({
        async fetch(url) {
          if (url.endsWith("manifest.json")) return { ok: true, json: async () => ({ materials: {
            size: 2, albedo: "a.png", normal: "n.png", layers: [{ mat: 1, scale: 1 }, { mat: 2, scale: 1 }] } }) };
          return { ok: true, blob: async () => (url.includes("/n.png") ? normalBlob : albedoBlob) };
        },
        async createImageBitmap(src) {
          if (src !== normalBlob) return { close() {} };
          await normalGate;   // the normal decode is still in flight when the albedo upload throws
          const b = { closed: 0, close() { this.closed++; } };
          normalBitmaps.push(b);
          return b;
        },
      });
      assets.init({ createTextureArray() { throw new Error("upload exploded"); }, setMaterialMaps() {} });
      assert.equal(await assets.load(), false, "a throwing upload fails the load, never rejects");
      assert.equal(assets.state().error, "upload exploded");
      if (cancelAfterThrow) assets.unload();   // the decode then ends in DECODE_CANCELED
      releaseNormal();
      await settle(40);
      if (!cancelAfterThrow) assert.equal(normalBitmaps.length, 2, "both normal layers decoded");
      assert.ok(normalBitmaps.every((b) => b.closed >= 1), `every orphaned normal bitmap is closed (cancel=${cancelAfterThrow})`);
      // cancel=true may stop before any bitmap exists: that pass pins the no-unhandledRejection check below.
    }
    await settle(5);
    assert.deepEqual(unhandled.map(String), [], "no unhandled rejection from the orphaned decode");
  } finally {
    process.off("unhandledRejection", onUnhandled);
  }
});
