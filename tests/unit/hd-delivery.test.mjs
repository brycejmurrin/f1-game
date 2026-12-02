// HD delivery gate (#7919 C0): assets/hd/ is reachable only through GfxQuality.hdUrl(), which answers a path only on
// APEX with a renderer that says apexTier and no phone signal; sw.js never precaches or caches the directory. The
// browser half (a phone profile through a race fetches nothing under assets/hd/) is tests/specs/hd-delivery.spec.js.
//
// Run: node --test tests/unit/hd-delivery.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { absSrc } from "../helpers/abs-src.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const IPHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const MAC_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

// The real GfxQuality over a plain-object store; GLX as given (undefined = no renderer installed yet).
function quality(data, GLX, ua = MAC_UA) {
  const store = { get: (k, d) => (k in data ? data[k] : d), set: (k, v) => { data[k] = v; return true; }, raw: () => null, rawSet() {} };
  const ctx = vm.createContext({ GameStore: { store }, Log: { info() {}, warn() {} }, GLX, navigator: { userAgent: ua }, setTimeout() {} });
  vm.runInContext(read("js/perf/quality-preset.js") + "\nthis.GfxQuality = GfxQuality;", ctx, { filename: absSrc("js/perf/quality-preset.js") });
  return ctx.GfxQuality;
}
const APEX_ON = { gfxPreset: "extreme", gfxApex: true };
const DESK_TIER = { apexTier: true, backend: "three", isMobile: false };

test("APEX on a desktop-class TLX is the only open path", () => {
  const Q = quality({ ...APEX_ON }, DESK_TIER);
  assert.equal(Q.hdDelivery(), true);
  assert.equal(Q.hdUrl("pack/albedo.ktx2"), "assets/hd/pack/albedo.ktx2");
  assert.equal(Q.HD_DIR, "assets/hd/");
});

test("closed on every other preset, renderer and device", () => {
  const closed = {
    "HIGH": quality({ gfxPreset: "high" }, DESK_TIER),
    "EXTREME": quality({ gfxPreset: "extreme" }, DESK_TIER),
    "a stray flag under ULTRA": quality({ gfxPreset: "ultra", gfxApex: true }, DESK_TIER),
    "APEX before a renderer": quality({ ...APEX_ON }, undefined),
    "APEX on GLX": quality({ ...APEX_ON }, { apexTier: undefined, backend: "glx" }),
    "APEX on TLX off a desktop-class adapter": quality({ ...APEX_ON }, { apexTier: false, backend: "three" }),
    "APEX stored on a phone (GLX.isMobile)": quality({ ...APEX_ON }, { ...DESK_TIER, isMobile: true }),
    "APEX stored on an iPhone UA": quality({ ...APEX_ON }, DESK_TIER, IPHONE_UA),
  };
  for (const [name, Q] of Object.entries(closed)) {
    assert.equal(Q.hdDelivery(), false, name);
    assert.equal(Q.hdUrl("pack/albedo.ktx2"), null, name);
  }
});

test("hdUrl stays inside assets/hd/", () => {
  const Q = quality({ ...APEX_ON }, DESK_TIER);
  for (const bad of ["", "/etc/passwd", "../pack/manifest.json", "pack/../../index.html", "https://x.test/a.ktx2", null, 7]) {
    assert.equal(Q.hdUrl(bad), null, String(bad));
  }
});

test("no js/ file but the gate spells the HD directory", () => {
  const hits = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const rel = dir + "/" + e.name;
      if (e.isDirectory()) { if (e.name !== "vendor") walk(rel); } else if (e.name.endsWith(".js") && /assets\/hd\b/.test(read(rel))) hits.push(rel);
    }
  };
  walk("js");
  assert.deepEqual(hits, ["js/perf/quality-preset.js"], "a loader asks GfxQuality.hdUrl(), never builds the path");
  assert.doesNotMatch(read("index.html"), /assets\/hd\//, "the shell names no HD file, so the tag parser cannot precache one");
});

test("sw.js never precaches or caches assets/hd/", () => {
  const sw = read("sw.js");
  const def = /^function isHdAsset\(u\) \{[^\n]*\}$/m.exec(sw);
  assert.ok(def, "isHdAsset is one line");
  const isHdAsset = vm.runInNewContext("(" + def[0] + ")", {}, { filename: absSrc("sw.js") });
  for (const u of ["assets/hd/pack/a.ktx2", "/f1-game/assets/hd/x.glb", "./assets/hd/y"]) assert.equal(isHdAsset(u), true, u);
  for (const u of ["assets/pack/a.ktx2", "assets/hdr/sky.hdr", "assets-hd/x"]) assert.equal(isHdAsset(u), false, u);
  const lists = sw.slice(sw.indexOf("async function precacheAssetLists"), sw.indexOf("// Precache reads THROUGH the HTTP cache"));
  const filter = lists.indexOf("if (isHdAsset(u)) list.delete(u)");
  assert.ok(filter > 0 && filter < lists.lastIndexOf("return { essential"), "both lists are filtered before they are returned");
  const fetchAt = sw.indexOf('self.addEventListener("fetch"');
  const body = sw.slice(fetchAt);
  const bypass = body.indexOf("if (isHdAsset(url.pathname)) return;");
  assert.ok(bypass > 0, "the fetch listener leaves assets/hd/ to the network");
  assert.ok(bypass < body.indexOf("event.respondWith("), "before any respondWith or cache write");
});
