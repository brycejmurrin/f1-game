// js/workers/bitmap-decode-worker.js + bitmap-decode-client.js: pack-strip
// lane only (apex26.packDecodeWorker). ImageBitmap "decode" port retired —
// no production caller (assets.js uses stripEnabled/strip only).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";

import { ROOT } from "../helpers/root.mjs";
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const CLIENT = "js/workers/bitmap-decode-client.js";
const WORKER = "js/workers/bitmap-decode-worker.js";
const STRIP = "js/render/shared/strip.js";
function bootWorker(ctx) {
  ctx.importScripts = () => { vm.runInContext(read(STRIP), ctx, { filename: absSrc(STRIP) }); };
  vm.runInContext(read(WORKER), ctx, { filename: absSrc(WORKER) });
}

test("bitmap-decode-worker ignores a retired decode port (no reply)", async () => {
  const posted = [];
  const ctx = vm.createContext({
    createImageBitmap: async () => { throw new Error("decode port retired"); },
    postMessage: (m) => posted.push(m),
    DecompressionStream, DataView, Uint8Array, Promise,
  });
  ctx.self = ctx;
  bootWorker(ctx);
  await ctx.onmessage({ data: { type: "decode", seq: 1, blob: { size: 4 } } });
  assert.equal(posted.length, 0);
});

test("bitmap-decode-worker strip error does not throw out of onmessage", async () => {
  const posted = [];
  const ctx = vm.createContext({
    DecompressionStream, DataView, Uint8Array, Promise,
    postMessage: (m) => posted.push(m),
  });
  ctx.self = ctx;
  bootWorker(ctx);
  await ctx.onmessage({ data: { type: "strip", seq: 7, blob: null, size: 1, layers: 1 } });
  assert.equal(posted[0].type, "error");
  assert.equal(posted[0].seq, 7);
  assert.match(posted[0].message, /missing blob/);
});

test("inflate cancels the stream once it has the requested rows", async () => {
  // A strip PNG is taller than the layers we ask for; keep reading past `needed`
  // used to inflate the unused IDAT on the worker for nothing.
  let cancelled = false, aborted = false, reads = 0;
  class FakeReader {
    async read() {
      if (cancelled) return { done: true, value: undefined };
      reads++;
      return { done: false, value: new Uint8Array(10).fill(1) };
    }
    async cancel() { cancelled = true; }
  }
  class FakeWriter {
    async write() {}
    async close() {}
    async abort() { aborted = true; }
  }
  const ctx = vm.createContext({
    DecompressionStream: class {
      constructor() {
        this.writable = { getWriter: () => new FakeWriter() };
        this.readable = { getReader: () => new FakeReader() };
      }
    },
    Uint8Array, Promise,
  });
  // inflate lives on PngStripCore (the worker exports only decode). Default drain is off.
  vm.runInContext(read(STRIP), ctx, { filename: absSrc(STRIP) });
  const inflate = vm.runInContext("PngStripCore.inflate", ctx);
  const out = await inflate([new Uint8Array([1])], 15); // two 10-byte chunks fill 15
  assert.equal(out.length, 15);
  assert.equal(cancelled, true, "reader cancelled after needed bytes");
  assert.equal(aborted, true, "writer aborted so the rest of the IDAT is not forced through");
  assert.equal(reads, 2, "a third chunk is never pulled once needed is met");
});

test("BitmapDecode exports only strip / stripEnabled / drop", () => {
  const ctx = vm.createContext({
    URL, location: { href: "http://x/" }, window: {},
    localStorage: { getItem: () => null },
  });
  ctx.window = ctx;
  vm.runInContext(read(CLIENT), ctx, { filename: absSrc(CLIENT) });
  const keys = Object.keys(ctx.BitmapDecode).sort();
  assert.deepEqual(keys, ["drop", "strip", "stripEnabled"]);
  assert.equal("decode" in ctx.BitmapDecode, false);
  assert.equal("supported" in ctx.BitmapDecode, false);
  assert.equal("DEFAULT_OPTS" in ctx.BitmapDecode, false);
});

test("PngStrip exports only decode (unfilterRows stays internal)", () => {
  const ctx = vm.createContext({
    DecompressionStream, DataView, Uint8Array, Promise,
    postMessage() {},
  });
  ctx.self = ctx;
  bootWorker(ctx);
  assert.deepEqual(Object.keys(ctx.PngStrip).sort(), ["decode"]);
});

function stripClient({ flag = "1", log = false } = {}) {
  let worker, timer, clears = 0;
  const warns = [];
  const ctx = vm.createContext({
    URL, location: { href: "http://x/" }, window: {}, Uint8Array,
    localStorage: { getItem: () => flag },
    setTimeout: (fn) => { timer = fn; return 1; }, clearTimeout: () => clears++,
    Worker: class { constructor() { worker = this; } postMessage(m) { this.request = m; } terminate() { this.dead = true; } },
    ...(log ? { Log: { warn: (cat, msg) => warns.push([cat, msg]) } } : {}),
  });
  ctx.window = ctx;
  vm.runInContext(read(CLIENT), ctx, { filename: absSrc(CLIENT) });
  return {
    api: ctx.BitmapDecode,
    get worker() { return worker; },
    fire: () => timer(),
    get clears() { return clears; },
    warns,
  };
}

test("client strip deadline retires its worker and lets a later strip respawn", async () => {
  const h = stripClient({ log: true });
  const pending = h.api.strip({}, 1, [1]);
  h.fire();
  assert.equal(await pending, null);
  assert.equal(h.warns.length, 1);
  assert.deepEqual(h.warns[0], ["assets", "bitmap strip worker timed out"]);
  assert.equal(h.worker.dead, true);
  assert.equal(h.clears, 1);
  const next = h.api.strip({}, 1, [1]);
  h.worker.onmessage({ data: { type: "strip", seq: h.worker.request.seq, pix: new Uint8Array([1, 2, 3, 4]), stride: 4 } });
  assert.deepEqual(Array.from((await next)[0]), [1, 2, 3, 4]);
});

test("a finished strip retires the worker so pack decode is not a page-lifetime thread", async () => {
  const h = stripClient();
  const pending = h.api.strip({}, 1, [1]);
  const w = h.worker;
  w.onmessage({ data: { type: "strip", seq: w.request.seq, pix: new Uint8Array([1, 2, 3, 4]), stride: 4 } });
  assert.deepEqual(Array.from((await pending)[0]), [1, 2, 3, 4]);
  assert.equal(w.dead, true, "worker terminates once the strip queue is empty");
  const next = h.api.strip({}, 1, [1]);
  assert.notEqual(h.worker, w, "a later strip respawns");
  h.worker.onmessage({ data: { type: "strip", seq: h.worker.request.seq, pix: new Uint8Array([5, 6, 7, 8]), stride: 4 } });
  assert.deepEqual(Array.from((await next)[0]), [5, 6, 7, 8]);
});

test("BitmapDecode prefers ScriptLoader.url for the worker cache key (audit4 I3 B6)", async () => {
  let keyed = null;
  const main = vm.createContext({
    location: { href: "http://x/" },
    window: { __APEX_BUILD: 99 },
    localStorage: { getItem: () => "1" },
    ScriptLoader: { url: (f) => { keyed = f + "?v=abcdef123456"; return keyed; } },
    URL, setTimeout, clearTimeout, Uint8Array,
    Worker: class {
      constructor(src) { this.src = src; this.onmessage = null; }
      postMessage(m) {
        queueMicrotask(() => {
          if (this.onmessage) {
            this.onmessage({ data: { type: "strip", seq: m.seq, pix: new Uint8Array(4), stride: 4 } });
          }
        });
      }
      terminate() {}
    },
  });
  main.window = main;
  vm.runInContext(read(CLIENT), main, { filename: absSrc(CLIENT) });
  const out = await main.BitmapDecode.strip(new Blob([new Uint8Array(4)]), 1, [1]);
  assert.ok(out && out[0]);
  assert.equal(keyed, "js/workers/bitmap-decode-worker.js?v=abcdef123456");
  assert.match(keyed, /bitmap-decode-worker/);
});

test("crossed / error replies to strip answer null", async () => {
  const h = stripClient();
  const stripPending = h.api.strip(new Blob([new Uint8Array(4)]), 1, [1]);
  h.worker.onmessage({ data: { type: "decoded", seq: h.worker.request.seq } });
  assert.equal(await stripPending, null);

  const errPending = h.api.strip(new Blob([new Uint8Array(4)]), 1, [1]);
  h.worker.onmessage({ data: { type: "error", seq: h.worker.request.seq, message: "boom" } });
  assert.equal(await errPending, null);
});

test("worker error reply warns once then settles null", async () => {
  const h = stripClient({ log: true });
  const pending = h.api.strip(new Blob([new Uint8Array(4)]), 1, [1]);
  h.worker.onmessage({ data: { type: "error", seq: h.worker.request.seq, message: "x" } });
  assert.equal(await pending, null);
  assert.equal(h.warns.length, 1);
  assert.deepEqual(h.warns[0], ["assets", "x"]);
});

test("#11349: the error reply settles null and touches no bmp (the strip-only worker never sends one)", async () => {
  const h = stripClient();
  const pending = h.api.strip(new Blob([new Uint8Array(4)]), 1, [1]);
  let touched = 0;
  const data = { type: "error", seq: h.worker.request.seq, message: "boom" };
  Object.defineProperty(data, "bmp", { get() { touched++; return undefined; } });
  h.worker.onmessage({ data });
  assert.equal(await pending, null);
  assert.equal(touched, 0, "no vestigial ImageBitmap close on the error path");
});

test("stale strip replies after drop+respawn do not settle the new request", async () => {
  const workers = [];
  const ctx = vm.createContext({
    URL, location: { href: "http://x/" }, window: {}, Uint8Array,
    localStorage: { getItem: () => "1" },
    setTimeout: () => 1, clearTimeout() {},
    Worker: class {
      constructor() { workers.push(this); this.onmessage = null; }
      postMessage(m) { this.request = m; }
      terminate() {}
    },
  });
  ctx.window = ctx;
  vm.runInContext(read(CLIENT), ctx, { filename: absSrc(CLIENT) });
  const pending = ctx.BitmapDecode.strip({}, 1, [1]);
  const old = workers[0];
  const seq = old.request.seq;
  ctx.BitmapDecode.drop();
  assert.equal(await pending, null);
  const next = ctx.BitmapDecode.strip({}, 1, [1]);
  assert.equal(workers.length, 2);
  old.onmessage({ data: { type: "strip", seq, pix: new Uint8Array([9, 9, 9, 9]), stride: 4 } });
  workers[1].onmessage({ data: { type: "strip", seq: workers[1].request.seq, pix: new Uint8Array([1, 2, 3, 4]), stride: 4 } });
  assert.deepEqual(Array.from((await next)[0]), [1, 2, 3, 4]);
});

test("corpse postMessage failure clears _w so the next strip can respawn", async () => {
  let workers = 0, last;
  const ctx = vm.createContext({
    URL, location: { href: "http://x/" }, window: {}, Uint8Array,
    localStorage: { getItem: () => "1" },
    setTimeout: () => 1, clearTimeout() {},
    Worker: class {
      constructor() {
        workers++;
        last = this;
        this.dead = false;
      }
      postMessage(m) {
        if (this.dead) throw Object.assign(new Error("InvalidStateError"), { name: "InvalidStateError" });
        this.request = m;
      }
      terminate() { this.dead = true; }
    },
  });
  ctx.window = ctx;
  vm.runInContext(read(CLIENT), ctx, { filename: absSrc(CLIENT) });
  // Attach a worker, then terminate it WITHOUT drop() so `_w` still points at the corpse.
  const stale = ctx.BitmapDecode.strip({}, 1, [1]);
  assert.equal(workers, 1);
  last.terminate();
  // This postMessage throws → drop() clears `_w` (and rejects `stale`) → strip answers null.
  const cleared = ctx.BitmapDecode.strip({}, 1, [1]);
  assert.equal(await stale, null);
  assert.equal(await cleared, null);
  assert.equal(workers, 1, "null answer does not spawn; corpse must be cleared");
  const next = ctx.BitmapDecode.strip({}, 1, [1]);
  assert.equal(workers, 2, "respawn after corpse postMessage failure");
  last.onmessage({ data: { type: "strip", seq: last.request.seq, pix: new Uint8Array(4), stride: 4 } });
  assert.ok(await next);
});

// #12418 M2: sw.js keys strip.js by `?v=` (STAMPED_LAZY), so a bare importScripts URL missed the cache offline.
test("bitmap-decode-worker imports strip.js under a ?v= key, never bare", async () => {
  const imported = [];
  const ctx = vm.createContext({ DecompressionStream, DataView, Uint8Array, Promise, postMessage() {} });
  ctx.self = ctx;
  ctx.location = { search: "?v=4242" };
  ctx.importScripts = (u) => { imported.push(u); vm.runInContext(read(STRIP), ctx, { filename: absSrc(STRIP) }); };
  vm.runInContext(read(WORKER), ctx, { filename: absSrc(WORKER) });
  assert.equal(imported.length, 0, "strip.js loads on first use, after the client names its key");
  // No token from the client (dev): the worker's own query string, the build stamp both files share there.
  assert.equal(ctx.stripUrl(undefined), "../render/shared/strip.js?v=4242");
  // A deployed shell content-hashes each lazy file; the client's strip.js token wins over the worker's own.
  assert.equal(ctx.stripUrl("0123456789ab"), "../render/shared/strip.js?v=0123456789ab");
  assert.equal(ctx.stripUrl("../evil.js"), "../render/shared/strip.js?v=4242", "a malformed token falls back");
  assert.equal(ctx.stripUrl("dev"), "../render/shared/strip.js?v=dev", "any plain token format is carried");
  await ctx.onmessage({ data: { type: "strip", seq: 1, blob: { arrayBuffer: async () => new ArrayBuffer(8) }, size: 1, layers: 1, stripV: "0123456789ab" } });
  await ctx.onmessage({ data: { type: "strip", seq: 2, blob: { arrayBuffer: async () => new ArrayBuffer(8) }, size: 1, layers: 1, stripV: "0123456789ab" } });
  assert.deepEqual(imported, ["../render/shared/strip.js?v=0123456789ab"], "imported once, under strip.js's own key");
});

test("bitmap-decode-client sends strip.js's own ?v= token with each strip", async () => {
  const sent = [];
  class FakeWorker { constructor(u) { this.u = u; } postMessage(m) { sent.push(m); } terminate() {} }
  const ctx = vm.createContext({
    Worker: FakeWorker, URL, Map, Promise, setTimeout, clearTimeout,
    location: { href: "https://apex.test/" },
    localStorage: { getItem: () => "1" },
    ScriptLoader: { url: (f) => f + "?v=" + (f.endsWith("strip.js") ? "aaaaaaaaaaaa" : "bbbbbbbbbbbb") },
  });
  ctx.window = ctx;
  vm.runInContext(read(CLIENT), ctx, { filename: absSrc(CLIENT) });
  const p = ctx.BitmapDecode.strip({}, 1, [true]);
  await new Promise((r) => setImmediate(r));
  assert.equal(sent[0].stripV, "aaaaaaaaaaaa");
  ctx.BitmapDecode.drop();
  assert.equal(await p, null);
});
