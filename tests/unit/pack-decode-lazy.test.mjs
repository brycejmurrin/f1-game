/* pack-decode-lazy.test.mjs — the material strips' PNG inflate / unfilter moved to js/render/shared/pack-decode.js
 * (#8014 m2, #7489 P9b) and rides LAZY_PACK_DECODE, off the boot wall (#8036's lazy decision, 2026-12-02 15:54Z).
 *
 * 1. PackDecode.stripBytes decodes mat-albedo-128.png to the SAME layer digest the in-assets.js reader produced on
 *    c4f06a67, before the move (digest pinned below: any byte that moves fails here).
 * 2. LAZY_PACK_DECODE is a lazy group: no <script> tag on the boot wall, rostered, claimed by the `packDecode` door.
 * 3. Assets with no PackDecode resident asks LazyBundles.live().ensureBundle("packDecode") once per strip; a failed
 *    door decodes that strip with ImageBitmaps (the failure path) and the next load asks again; a resolved door
 *    takes the bytes path with no ImageBitmap at all.
 *
 * Run: node --test tests/unit/pack-decode-lazy.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT, read } from "../helpers/root.mjs";

const require = createRequire(import.meta.url);

const MANIFEST = require("../../tools/manifest.cjs");
const PACK = path.join(ROOT, "assets", "pack");
const STRIP_REL = "js/render/shared/strip.js", PD_REL = "js/render/shared/pack-decode.js", AS_REL = "js/render/shared/assets.js";

const MAT_N = +/const MAT_LAYERS = (\d+);/.exec(read(AS_REL))[1];
const packManifest = JSON.parse(fs.readFileSync(path.join(PACK, "manifest.json"), "utf8"));

// sha256 over the 17 layers of mat-albedo-128.png (every layer present), decoded by assets.js _decodeStripBytes at
// c4f06a67, the tip before the move; and the contiguous decode's byte length.
const BEFORE_DIGEST = "72893700fa03bf3f48208758d3032ff6278d0edad5a48e05abf74e08a2c8508b";
const BEFORE_PIX = 1114112;

function pdContext() {
  const ctx = vm.createContext({ Uint8Array, DataView, Promise, DecompressionStream, String, Error, Array, Math });
  vm.runInContext(read(STRIP_REL), ctx, { filename: absSrc(STRIP_REL) });
  vm.runInContext(read(PD_REL), ctx, { filename: absSrc(PD_REL) });
  return vm.runInContext("PackDecode", ctx);
}

test("PackDecode.stripBytes: mat-albedo-128.png decodes to the layer digest the reader gave before the move", async () => {
  const PD = pdContext();
  assert.ok(Object.isFrozen(PD), "PackDecode is frozen");
  // stripBytes calls PngStripCore directly; the inflate / unfilterRows wrappers had no caller (#11577 m3).
  assert.deepEqual(Object.keys(PD), ["stripBytes"], "stripBytes is the only export");
  const blob = new Blob([fs.readFileSync(path.join(PACK, "mat-albedo-128.png"))]);
  let yields = 0, checks = 0;
  const out = await PD.stripBytes(blob, 128, new Array(MAT_N).fill(true), () => { checks++; }, async () => { yields++; }, MAT_N);
  assert.ok(out, "the shipped strip takes the bytes path");
  const h = crypto.createHash("sha256");
  for (let i = 0; i < MAT_N; i++) h.update(out[i]);
  assert.equal(h.digest("hex"), BEFORE_DIGEST);
  assert.equal(out.packPix.length, BEFORE_PIX);
  assert.equal(yields, MAT_N - 1, "one task per layer after the first");
  assert.ok(checks >= MAT_N, "the cancel check runs between layers");
});

test("PackDecode.stripBytes refuses what it cannot read (null: the caller decodes ImageBitmaps)", async () => {
  const PD = pdContext();
  const noop = () => {}, y = async () => {};
  assert.equal(await PD.stripBytes(new Blob([new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9])]), 128, [true], noop, y, MAT_N), null, "not a PNG");
  assert.equal(await PD.stripBytes(null, 128, [true], noop, y, MAT_N), null, "no blob");
  const png = new Blob([fs.readFileSync(path.join(PACK, "mat-albedo-128.png"))]);
  assert.equal(await PD.stripBytes(png, 256, [true], noop, y, MAT_N), null, "a size the strip is not");
  assert.equal(await PD.stripBytes(png, 128, new Array(MAT_N).fill(false), noop, y, MAT_N), null, "no layer asked for");
});

test("LAZY_PACK_DECODE: a lazy group, off the boot wall, rostered, and claimed by the packDecode door", () => {
  assert.deepEqual(MANIFEST.LAZY_PACK_DECODE, [STRIP_REL, PD_REL]);
  assert.deepEqual(MANIFEST.LAZY_PACK_DECODE_EDGES, []);
  assert.ok(!MANIFEST.FULL.includes(PD_REL) && !MANIFEST.FULL.includes(STRIP_REL), "not on FULL");
  assert.doesNotMatch(read("index.html"), /pack-decode\.js|shared\/strip\.js/, "no <script> tag on the boot wall");
  assert.match(read("js/roster.js"), /LAZY_PACK_DECODE: \[\s*"js\/render\/shared\/strip\.js",\s*"js\/render\/shared\/pack-decode\.js"/, "rostered for the loader");
  assert.match(read("js/core/lazy-bundles.js"), /packDecode: bundle\("LAZY_PACK_DECODE"/, "a BUNDLES descriptor");
  assert.doesNotMatch(read(AS_REL), /function _inflate|function _unfilterRows/, "the reader left assets.js");
});

// assets.js alone over the shipped pack, PackDecode NOT resident; `door` stands in for LazyBundles.live().ensureBundle.
function assetsWithDoor(door) {
  const calls = { bitmaps: 0, doors: [] };
  const sandbox = {
    Blob, TextDecoder, DataView, Uint8Array, ArrayBuffer, Promise, setTimeout, DecompressionStream,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    async fetch(url) {
      const name = url.split("?")[0].split("/").pop();
      if (name === "manifest.json") return { ok: true, json: async () => packManifest };
      return { ok: true, blob: async () => new Blob([fs.readFileSync(path.join(PACK, name))]) };
    },
    async createImageBitmap(_b, ...crop) { calls.bitmaps++; return { crop, width: 1, height: 1, close() {} }; },
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  seedLog(sandbox);
  sandbox.LazyBundles = { live: () => ({ ensureBundle(id) { calls.doors.push(id); return door(sandbox, id); } }) };
  vm.runInContext(read(AS_REL), sandbox, { filename: absSrc(AS_REL) });
  const uploads = [];
  sandbox.Assets.init({ createTextureArray(size, images) { uploads.push(images); return { size }; }, setMaterialMaps() {}, freeTexture() {} });
  return { A: sandbox.Assets, calls, uploads, sandbox };
}

test("Assets: a failed packDecode door decodes ImageBitmaps; the next load asks again", async () => {
  const { A, calls, uploads } = assetsWithDoor(async () => false);
  assert.equal(await A.load({ tier: "low" }), true, "the pack still loads on the failure path");
  assert.ok(calls.doors.length >= 1 && calls.doors.every((d) => d === "packDecode"), "asked the packDecode door");
  assert.ok(calls.bitmaps > 0, "ImageBitmap fallback ran");
  assert.ok(uploads.length >= 1);
  const asked = calls.doors.length;
  A.unload();
  await A.load({ tier: "low" });
  assert.ok(calls.doors.length > asked, "not latched: a later strip asks the door again");
});

test("Assets: a resolved packDecode door takes the bytes path, no ImageBitmap", async () => {
  const { A, calls, uploads } = assetsWithDoor(async (sb) => {
    vm.runInContext(read(STRIP_REL), sb, { filename: absSrc(STRIP_REL) });
    vm.runInContext(read(PD_REL), sb, { filename: absSrc(PD_REL) });   // what the door's script tag does
    return true;
  });
  assert.equal(await A.load({ tier: "low" }), true);
  assert.equal(calls.bitmaps, 0, "the bytes path");
  assert.ok(uploads.length >= 1 && uploads[0].some((l) => l instanceof Uint8Array), "Uint8Array layers uploaded");
  assert.equal(calls.doors.length, 1, "PackDecode resident after the first strip: the door is asked once");
});
