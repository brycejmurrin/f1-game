// pack-tier-pick.test.mjs — #8014 (the pack loader carves, #7489 P9a/P9b).
//   1. Assets.pickTier(mats, signals) and Assets.nextTierDown(err, lastWant) are PURE: a table maps the gathered
//      signals to the tier, with no page, no GfxQuality and no navigator.
//   2. PackDecode (js/render/shared/pack-decode.js, moved out of assets.js) decodes the shipped 128 px albedo strip to
//      the same layer digest the in-assets.js reader gave before the move (pinned to the strip's md5).
// Run: node --test tests/unit/pack-tier-pick.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

function load(files, extra = {}) {
  const sandbox = { DecompressionStream, DataView, Uint8Array, Promise, setTimeout, ...extra };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  seedLog(sandbox);
  for (const f of files) vm.runInContext(read(f), sandbox, { filename: absSrc(f) });
  return sandbox;
}

const ALL = { low: { size: 128 }, hd: { size: 512 } };   // a manifest with every variant

test("pickTier: the signal table (phone LOW, desktop, hd, Save-Data, explicit tiers, missing variants)", () => {
  const { Assets } = load(["js/render/shared/assets.js"]);
  const rows = [
    // [why, mats, signals, tier]
    ["phone + GRAPHICS LOW", ALL, { phoneLow: true }, "low"],
    ["desktop, nothing set", ALL, {}, "high"],
    ["desktop TLX packHd", ALL, { hd: true }, "hd"],
    ["Save-Data / 2G", ALL, { lowData: true }, "low"],
    ["Save-Data beats hd", ALL, { lowData: true, hd: true }, "low"],
    ["no low variant: phone LOW reads high", { hd: ALL.hd }, { phoneLow: true }, "high"],
    ["no hd variant: hd reads high", { low: ALL.low }, { hd: true }, "high"],
    ["explicit high wins over Save-Data", ALL, { tier: "high", lowData: true }, "high"],
    ["explicit hd (A/B)", ALL, { tier: "hd" }, "hd"],
    ["explicit low", ALL, { tier: "low" }, "low"],
    ["explicit low, no variant", {}, { tier: "low" }, "high"],
    ["explicit hd, no variant", {}, { tier: "hd" }, "high"],
    ["no signals object", ALL, undefined, "high"],
  ];
  for (const [why, mats, signals, want] of rows) assert.equal(Assets.pickTier(mats, signals), want, why);
});

test("nextTierDown: a failed hd load retries at 256 px, a timed-out transfer at 128 px, anything else keeps its tier", () => {
  const { Assets } = load(["js/render/shared/assets.js"]);
  assert.equal(Assets.nextTierDown("albedo-upload", "hd"), "high", "failed hd → high");
  assert.equal(Assets.nextTierDown("asset request timed out: a256.png", "high"), "low", "timeout → low");
  assert.equal(Assets.nextTierDown("asset request timed out: a512.png", "hd"), "low", "a timeout wins over hd");
  assert.equal(Assets.nextTierDown("decode-failed", "high"), null);
  assert.equal(Assets.nextTierDown("decode-failed", "low"), null);
  assert.equal(Assets.nextTierDown(null, null), null);
});

test("the live page signals still reach pickTier (phone on LOW, Save-Data) through load()", async () => {
  const run = async ({ mobile, preset, connection }) => {
    const sb = load(["js/render/shared/pack-decode.js", "js/render/shared/assets.js"], {
      navigator: connection ? { connection } : {},
      GfxQuality: { current: () => preset, feature: () => false },
      async fetch(url) {
        return url.endsWith("manifest.json")
          ? { ok: true, json: async () => ({ materials: { size: 4, albedo: "a.png", layers: [{ mat: 1, scale: 1 }],
              low: { size: 2, albedo: "l.png", layers: [{ mat: 1, scale: 1 }] } } }) }
          : { ok: true, blob: async () => ({ size: 1 }) };
      },
      async createImageBitmap() { return { close() {} }; },
    });
    sb.Assets.init({ isMobile: mobile, createTextureArray: () => ({}), setMaterialMaps() {} });
    await sb.Assets.load();
    return sb.Assets.state().tier;
  };
  assert.equal(await run({ mobile: true, preset: "low" }), "low");
  assert.equal(await run({ mobile: true, preset: "medium" }), "high");
  assert.equal(await run({ mobile: false, preset: "low" }), "high", "desktop never takes the low tier from the preset");
  assert.equal(await run({ mobile: false, preset: "high", connection: { saveData: true } }), "low");
});

// sha256 over (layer id, layer bytes) for every present layer. Measured on the pre-move reader
// (assets.js _decodeStripBytes at d15ee87c) and on PackDecode: both 74234936….
const STRIP = "assets/pack/mat-albedo-128.png";
const STRIP_MD5 = "65e32c76512843491b211ffec92e65c9";
const LAYER_DIGEST = "74234936b37f5d390e6a8ad2f38b077e5d5c52ea8f602abbcacd9f78d32185f8";
const stripPath = path.join(ROOT, STRIP);
const md5 = fs.existsSync(stripPath) ? crypto.createHash("md5").update(fs.readFileSync(stripPath)).digest("hex") : null;

test("PackDecode decodes mat-albedo-128.png to the pre-move layer digest", { skip: md5 !== STRIP_MD5 && "strip rebaked or absent: re-measure the digest" }, async () => {
  const { PackDecode } = load(["js/render/shared/pack-decode.js"]);
  const present = Array.from({ length: 17 }, (_, i) => [1, 2, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 16].includes(i));
  let pauses = 0;
  const layers = await PackDecode.decodeStripBytes(new Blob([fs.readFileSync(stripPath)]), 128, present, () => {}, async () => { pauses++; });
  const h = crypto.createHash("sha256");
  layers.forEach((l, i) => { if (l) { h.update(String(i)); h.update(l); } });
  assert.equal(h.digest("hex"), LAYER_DIGEST);
  assert.equal(layers.length, 17);
  assert.equal(pauses, 16, "one pause before each layer after the first, up to the last present one");
});
