/* Apex 26 — pack-strip worker (type "strip"): inflate a baked pack strip
   (assets/pack/mat-*.png, RGBA or RGB) to raw RGBA layer bytes with no GPU and no DOM.
   The reader is PngStripCore in js/render/shared/strip.js (#7926 m11). A classic
   worker cannot see page globals, so this file importScripts that script. The page
   loads the same file through LAZY_PACK_DECODE. Pure: same bytes in give the same
   bytes out, on any thread.
   https://www.w3.org/TR/png-3/#9Filters
   https://developer.mozilla.org/en-US/docs/Web/API/DecompressionStream */
"use strict";
// A classic worker global. The page's type environment types `self` as Window, which has no importScripts.
const importScripts = /** @type {(...urls: string[]) => void} */ (self["importScripts"]);
// The service worker keys strip.js by its own `?v=` (sw.js STAMPED_LAZY), so a bare URL misses the cache
// offline (#12418 M2). A deployed shell stamps each lazy file with its OWN content hash, so the client sends
// strip.js's token (`stripV`) with the first strip; without one (dev, a direct test) the worker's own query
// string stands in, which is the build stamp both files share there. A dedicated worker may importScripts late.
const STRIP_SRC = "../render/shared/strip.js";
const OWN_SEARCH = (self.location && self.location.search) || "";
let coreLoaded = false;
function stripUrl(v) {
  return STRIP_SRC + (typeof v === "string" && /^[0-9A-Za-z_-]{1,64}$/.test(v) ? "?v=" + v : OWN_SEARCH);
}
function loadCore(v) {
  if (coreLoaded) return;
  importScripts(stripUrl(v));
  coreLoaded = true;
}

const PngStrip = { decode(png, size, layers) { loadCore(); return PngStripCore.decode(png, size, layers); } };
self.PngStrip = PngStrip;   // the unit test reads it from the worker context
self.stripUrl = stripUrl;   // so does the #12418 M2 key test

async function strip(m) {
  const seq = m.seq;
  try {
    if (!m.blob || typeof m.blob.arrayBuffer !== "function") throw new Error("strip: missing blob");
    loadCore(m.stripV);
    const got = await PngStrip.decode(new Uint8Array(await m.blob.arrayBuffer()), m.size, m.layers);
    // null = a PNG this reader refuses: the page decodes it as before.
    if (!got) { self.postMessage({ type: "strip", seq, pix: null }); return; }
    self.postMessage({ type: "strip", seq, pix: got.pix, stride: got.stride }, [got.pix.buffer]);
  } catch (err) {
    try { self.postMessage({ type: "error", seq, message: String(err && err.message || err) }); } catch (_) { /* page already dropped us */ }
  }
}

self.onmessage = async (e) => {
  const m = e.data || {};
  if (m.type === "strip") return strip(m);
  // Unknown / retired ports (former ImageBitmap "decode") — no reply.
};
