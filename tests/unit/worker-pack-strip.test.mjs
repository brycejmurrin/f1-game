// worker-pack-strip — the pack-strip lane of js/workers/bitmap-decode-worker.js
// (PARALLEL-HUNT-2026-10-24 P1, apex26.packDecodeWorker, default OFF).
//
// The worker inflates + unfilters a baked strip off the page thread and
// transfers the RGBA bytes back. They must be exactly the bytes the page-thread
// reader (assets.js _decodeStripBytes) hands the backends: sharp (libvips, an
// independent decoder) decodes the same shipped PNGs, and every layer must match
// it byte for byte. The client must answer null — and so leave the page's own
// decode in charge — when the flag is off, a PNG is refused, or the worker fails.
//
// Run: node --test tests/unit/worker-pack-strip.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT, read } from "../helpers/root.mjs";

const require = createRequire(import.meta.url);
const sharp = require("sharp");

const PACK = path.join(ROOT, "assets", "pack");
const WORKER = "js/workers/bitmap-decode-worker.js";
const CLIENT = "js/workers/bitmap-decode-client.js";
const STRIP = "js/render/shared/strip.js";

const manifest = JSON.parse(fs.readFileSync(path.join(PACK, "manifest.json"), "utf8"));

// The worker in its own context; post() delivers to it, replies land in `posted`.
function workerCtx(extra = {}) {
  const posted = [];
  const ctx = vm.createContext({
    DecompressionStream, DataView, Uint8Array, Promise,
    createImageBitmap: async () => { throw new Error("no bitmaps on the strip lane"); },
    postMessage: (m, transfer) => posted.push({ m, transfer }),
    ...extra,
  });
  ctx.self = ctx;
  ctx.importScripts = () => { vm.runInContext(read(STRIP), ctx, { filename: absSrc(STRIP) }); };
  vm.runInContext(read(WORKER), ctx, { filename: absSrc(WORKER) });
  return { ctx, posted };
}

const TIERS = [["high", manifest.materials], ["low", manifest.materials.low]];

for (const [tier, v] of TIERS) {
  for (const file of [v.albedo, v.normal].filter(Boolean)) {
    test(`worker strip: ${tier} ${file} matches sharp byte for byte and transfers its buffer`, async () => {
      const { ctx, posted } = workerCtx();
      const bytes = fs.readFileSync(path.join(PACK, file));
      const { data, info } = await sharp(path.join(PACK, file)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      const layers = info.height / v.size;
      await ctx.onmessage({ data: { type: "strip", seq: 3, blob: new Blob([bytes]), size: v.size, layers } });
      assert.equal(posted.length, 1);
      const { m, transfer } = posted[0];
      assert.equal(m.type, "strip");
      assert.equal(m.seq, 3);
      assert.equal(m.stride, v.size * 4);
      assert.ok(transfer.length === 1 && transfer[0] === m.pix.buffer, "the pixel buffer is transferred, not cloned");
      assert.equal(m.pix.length, data.length);
      assert.ok(Buffer.from(m.pix.buffer, m.pix.byteOffset, m.pix.length).equals(data), "every layer equals sharp's decode");
    });
  }
}

// #7885 m2: an RGB strip (colour type 2, the normal strips' form) widens to RGBA with alpha 255, equal to sharp's
// ensureAlpha decode. sharp encodes it with libpng's adaptive filters, so every filter type is exercised.
test("worker strip: an RGB strip widens to RGBA (alpha 255) equal to sharp's decode", async () => {
  const size = 16, layers = 4, raw = Buffer.alloc(size * size * layers * 3);
  for (let i = 0; i < raw.length; i++) raw[i] = (i * 37 + (i >> 6) * 11 + ((i * i) >> 9)) & 255;
  const png = await sharp(raw, { raw: { width: size, height: size * layers, channels: 3 } }).png({ adaptiveFiltering: true }).toBuffer();
  assert.equal(png[25], 2, "the fixture is a colour-type-2 PNG");
  const want = await sharp(png).ensureAlpha().raw().toBuffer();
  const { ctx, posted } = workerCtx();
  await ctx.onmessage({ data: { type: "strip", seq: 9, blob: new Blob([png]), size, layers } });
  const { m } = posted[0];
  assert.equal(m.stride, size * 4);
  assert.ok(Buffer.from(m.pix.buffer, m.pix.byteOffset, m.pix.length).equals(want), "RGB widened to RGBA, byte for byte");
});

test("worker strip: a PNG it does not take answers pix:null; garbage answers error, never a throw", async () => {
  const { ctx, posted } = workerCtx();
  const png = fs.readFileSync(path.join(PACK, manifest.materials.low.albedo));
  // An sRGB chunk right after IHDR: the browser would colour-manage it, so the reader refuses it.
  const ihdrEnd = 8 + 8 + 13 + 4;
  const srgb = Buffer.from([0, 0, 0, 1, 0x73, 0x52, 0x47, 0x42, 0, 0xae, 0xce, 0x1c, 0xe9]);
  const tagged = Buffer.concat([png.subarray(0, ihdrEnd), srgb, png.subarray(ihdrEnd)]);
  await ctx.onmessage({ data: { type: "strip", seq: 1, blob: new Blob([tagged]), size: 128, layers: 2 } });
  assert.equal(posted[0].m.type, "strip");
  assert.equal(posted[0].m.pix, null);
  await ctx.onmessage({ data: { type: "strip", seq: 2, blob: null, size: 128, layers: 1 } });
  assert.equal(posted[1].m.type, "error");
  assert.equal(posted[1].m.seq, 2);
});

// The client over a fake Worker that runs the real worker script in a VM.
function clientCtx({ flag = "1", worker = "real", reply = null, stall = false } = {}) {
  const spawned = [];
  const workers = [];
  class FakeWorker {
    constructor(url) {
      spawned.push(url);
      workers.push(this);
      if (worker === "throw") throw new Error("no workers here");
      const self = this;
      this.w = worker === "real" && !reply ? workerCtx({
        postMessage: (m) => queueMicrotask(() => self.onmessage && self.onmessage({ data: m })),
      }).ctx : null;
    }
    postMessage(m) {
      if (stall) { this.request = m; return; }
      if (typeof reply === "function") {
        queueMicrotask(() => this.onmessage && this.onmessage({ data: reply(m) }));
        return;
      }
      if (worker === "crash") return queueMicrotask(() => this.onerror && this.onerror(new Error("boom")));
      this.w.onmessage({ data: m });
    }
    terminate() {}
  }
  const store = flag == null ? {} : { "apex26.packDecodeWorker": flag };
  const ctx = vm.createContext({
    Worker: FakeWorker, URL, setTimeout, clearTimeout, queueMicrotask, Uint8Array, Promise,
    location: { href: "http://127.0.0.1/" },
    localStorage: { getItem: (k) => (k in store ? store[k] : null) },
    createImageBitmap: async () => ({ width: 1, height: 1, close() {} }),
  });
  ctx.window = ctx;
  vm.runInContext(read(CLIENT), ctx, { filename: absSrc(CLIENT) });
  return { BD: ctx.BitmapDecode, spawned, workers };
}

test("client strip: OFF by default — null, and no worker is spawned", async () => {
  for (const flag of [null, "0", "true"]) {
    const { BD, spawned } = clientCtx({ flag });
    assert.equal(BD.stripEnabled(), false);
    assert.equal(await BD.strip(new Blob([new Uint8Array(4)]), 128, [0, 1]), null);
    assert.equal(spawned.length, 0, `flag ${flag}: nothing parsed or spawned`);
  }
});

test("client strip: ON returns per-layer views equal to sharp, undefined where the pack has no layer", async () => {
  const v = manifest.materials.low;
  const { BD, spawned } = clientCtx();
  const present = new Array(17).fill(0);
  present[1] = 1; present[4] = 1; present[9] = 1;
  const out = await BD.strip(new Blob([fs.readFileSync(path.join(PACK, v.albedo))]), v.size, present);
  assert.equal(spawned.length, 1);
  assert.match(spawned[0], /js\/workers\/bitmap-decode-worker\.js/);
  const { data } = await sharp(path.join(PACK, v.albedo)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const page = v.size * v.size * 4;
  for (let i = 0; i < 17; i++) {
    if (!present[i]) { assert.equal(out[i], undefined, `layer ${i} absent`); continue; }
    assert.equal(out[i].length, page);
    assert.ok(Buffer.from(out[i].buffer, out[i].byteOffset, page).equals(data.subarray(i * page, (i + 1) * page)), `layer ${i}`);
  }
});

test("client strip: a worker that cannot spawn or crashes answers null (the page decodes as before)", async () => {
  for (const worker of ["throw", "crash"]) {
    const { BD } = clientCtx({ worker });
    assert.equal(await BD.strip(new Blob([new Uint8Array(8)]), 128, [0, 1]), null, worker);
  }
  const { BD } = clientCtx();
  assert.equal(await BD.strip(new Blob([new Uint8Array(8)]), 128, [0, 0]), null, "no layer asked for");
});

test("client strip: bad stride or short pix answers null (input guard)", async () => {
  const size = 2, layer = size * size * 4;
  const short = await clientCtx({
    reply: (m) => ({ type: "strip", seq: m.seq, pix: new Uint8Array(layer - 1), stride: size * 4 }),
  });
  assert.equal(await short.BD.strip(new Blob([new Uint8Array(8)]), size, [1]), null, "short pix");
  const stride = clientCtx({
    reply: (m) => ({ type: "strip", seq: m.seq, pix: new Uint8Array(layer), stride: size * 4 + 1 }),
  });
  assert.equal(await stride.BD.strip(new Blob([new Uint8Array(8)]), size, [1]), null, "bad stride");
});

test("client strip: onmessageerror drops the worker", async () => {
  const { BD, workers } = clientCtx({ stall: true });
  const pending = BD.strip(new Blob([new Uint8Array(8)]), 128, [1]);
  await new Promise((r) => setImmediate(r));
  assert.equal(workers.length, 1);
  workers[0].onmessageerror(new Error("deserialise"));
  assert.equal(await pending, null);
  BD.strip(new Blob([new Uint8Array(8)]), 128, [1]);
  await new Promise((r) => setImmediate(r));
  assert.equal(workers.length, 2, "drop clears _w so strip respawns");
});

// The assets.js opt-in (_decodeStrip): the worker's layers are what reach the
// backend, and a null answer leaves the page's own reader in charge.
async function loadAssets(BitmapDecode) {
  const uploads = [];
  const sandbox = {
    Blob, TextDecoder, DataView, Uint8Array, ArrayBuffer, Promise, setTimeout, DecompressionStream, BitmapDecode,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    async fetch(url) {
      const name = url.split("?")[0].split("/").pop();   // pack URLs carry ?h=<md5> (L3)
      if (name === "manifest.json") return { ok: true, json: async () => manifest };
      return { ok: true, blob: async () => new Blob([fs.readFileSync(path.join(PACK, name))]) };
    },
    async createImageBitmap() { throw new Error("no bitmaps on the bytes path"); },
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  const { seedLog } = await import("../helpers/seed-log.mjs");
  seedLog(sandbox);
  vm.runInContext(read(STRIP), sandbox, { filename: absSrc(STRIP) });
  vm.runInContext(read("js/render/shared/pack-decode.js"), sandbox, { filename: absSrc("js/render/shared/pack-decode.js") });   // LAZY_PACK_DECODE, resident
  vm.runInContext(read("js/render/shared/assets.js"), sandbox, { filename: absSrc("js/render/shared/assets.js") });
  sandbox.Assets.init({ createTextureArray(size, images) { uploads.push(images); return { size }; }, setMaterialMaps() {}, freeTexture() {} });
  return { A: sandbox.Assets, uploads };
}

test("assets hook: flag ON uploads the worker's layers; a null answer decodes on the page, same bytes", async () => {
  const { BD } = clientCtx();
  let calls = 0;
  const viaWorker = await loadAssets({ stripEnabled: () => true, strip: async (...a) => { const o = await BD.strip(...a); if (o) calls++; return o; } });
  assert.equal(await viaWorker.A.load({ tier: "low" }), true);
  assert.equal(calls, viaWorker.uploads.length, "every strip was decoded by the worker, none fell back");
  const onPage = await loadAssets({ stripEnabled: () => true, strip: async () => null });
  assert.equal(await onPage.A.load({ tier: "low" }), true);
  const off = await loadAssets(undefined);
  assert.equal(await off.A.load({ tier: "low" }), true);
  for (const run of [viaWorker, onPage]) {
    assert.equal(run.uploads.length, off.uploads.length);
    for (let k = 0; k < off.uploads.length; k++) {
      for (let i = 0; i < off.uploads[k].length; i++) {
        const a = run.uploads[k][i], b = off.uploads[k][i];
        assert.equal(!!a, !!b, `strip ${k} layer ${i} presence`);
        if (b) assert.ok(Buffer.from(a.buffer, a.byteOffset, a.length).equals(Buffer.from(b.buffer, b.byteOffset, b.length)), `strip ${k} layer ${i}`);
      }
    }
  }
});
