// #7888 PR B item 2: one _classifyLayers feeds readLayerBytes and readLayerBytesAsync.
// The pin: its output is identical to the pre-merge inline classifier (frozen below)
// on every shipped pack tier size and the MAT layer count.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
function load() {
  const sb = { Log: { warn() {}, info() {}, error() {}, debug() {} } };
  sb.window = sb;
  vm.createContext(sb);
  const f = path.join(ROOT, "js/render/shared/assets.js");
  vm.runInContext(fs.readFileSync(f, "utf8"), sb, { filename: absSrc("js/render/shared/assets.js") });
  return sb.Assets;
}
function legacy(size, images, n) {   // the two copies readLayerBytes/Async carried, as one
  const page = size * size * 4, raws = [], pending = [];
  for (let i = 0; i < n; i++) {
    const img = images[i];
    if (!img) continue;
    const raw = (ArrayBuffer.isView(img) && img.BYTES_PER_ELEMENT === 1) ? img
      : (typeof ImageData !== "undefined" && img instanceof ImageData) ? img.data : null;
    if (raw) { if (raw.length >= page) raws.push([i, raw]); } else pending.push(i);
  }
  return { raws, pending };
}

test("_classifyLayers matches the legacy classifier on the shipped pack sizes and layer count", () => {
  const A = load();
  const man = JSON.parse(fs.readFileSync(path.join(ROOT, "assets/pack/manifest.json"), "utf8"));
  assert.equal(typeof A._classifyLayers, "function");
  const n = A.MAT_LAYERS.length || A.MAT_LAYERS;
  assert.ok(n > 0 && man);
  for (const size of [128, 256, 512]) {
    const page = size * size * 4;
    const images = [];
    for (let i = 0; i < n; i++) {
      const k = i % 6;
      images[i] = k === 0 ? new Uint8Array(page)
        : k === 1 ? new Uint8ClampedArray(page + 8)
        : k === 2 ? new Uint8Array(page - 4)          // short: dropped
        : k === 3 ? { bitmap: true }                  // ImageBitmap stand-in: pending
        : k === 4 ? new Uint16Array(page)             // not bytes: pending
        : null;                                       // hole
    }
    const got = A._classifyLayers(size, images, n);
    const want = legacy(size, images, n);
    assert.deepEqual([...got.pending], want.pending);
    assert.deepEqual([...got.raws.map(([i, r]) => [i, r.length])].map((p) => [...p]), want.raws.map(([i, r]) => [i, r.length]));
    got.raws.forEach(([i, r]) => assert.equal(r, images[i]));
  }
});
