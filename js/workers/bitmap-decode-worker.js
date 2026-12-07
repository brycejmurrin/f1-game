/* Apex 26 — pack-strip worker (type "strip"): inflate a baked pack strip
   (assets/pack/mat-*.png, RGBA or RGB) to raw RGBA layer bytes with no GPU and no DOM.
   The reader is PngStripCore in js/render/shared/png-strip.js (#7926 m11). A classic
   worker cannot see page globals, so this file importScripts that script. The page
   loads the same file through LAZY_PACK_DECODE. Pure: same bytes in give the same
   bytes out, on any thread.
   https://www.w3.org/TR/png-3/#9Filters
   https://developer.mozilla.org/en-US/docs/Web/API/DecompressionStream */
"use strict";
// A classic worker global. The page's type environment types `self` as Window, which has no importScripts.
const importScripts = /** @type {(...urls: string[]) => void} */ (self["importScripts"]);
importScripts("../render/shared/png-strip.js");

const PngStrip = { decode(png, size, layers) { return PngStripCore.decode(png, size, layers); } };
self.PngStrip = PngStrip;   // the unit test reads it from the worker context

async function strip(m) {
  const seq = m.seq;
  try {
    if (!m.blob || typeof m.blob.arrayBuffer !== "function") throw new Error("strip: missing blob");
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
