/* Apex 26 — PackDecode: the page side of the one pack-strip reader (#7926 m11).
 * PngStripCore (js/render/shared/png-strip.js, LAZY_PACK_DECODE, loaded first) owns
 * inflate, unfilter and the PNG parse. This wrapper keeps the per-layer yield and
 * the cancel check, and drains the IDAT so a late deflate error still falls back
 * to ImageBitmap. The worker importScripts PngStripCore and calls decode instead. */
const PackDecode = (function () {
  "use strict";

  function core() {
    // Call-time read. A const global is a ReferenceError until its script runs.
    try { return PngStripCore; }
    catch (_) { return null; }
  }
  // Page inflate: drain the stream (the worker's decode cancels early).
  async function inflate(parts, needed) {
    const R = core();
    if (!R) throw new Error("pack reader unavailable");
    return R.inflate(parts, needed, true);
  }
  function unfilterRows(raw, ring, out, w, ch, r0, r1) {
    const R = core();
    if (!R) throw new Error("pack reader unavailable");
    return R.unfilterRows(raw, ring, out, w, ch, r0, r1);
  }
  async function stripBytes(blob, size, present, check, yieldDecode, layers) {
    if (typeof DecompressionStream !== "function" || !blob || typeof blob.arrayBuffer !== "function") return null;
    const R = core();
    if (!R) return null;
    const png = new Uint8Array(await blob.arrayBuffer());
    check();
    const parsed = R.parse(png);
    if (!parsed) return null;
    let last = -1;
    for (let i = 0; i < layers; i++) if (present[i]) last = i;
    const { w, h, ch, idat } = parsed;
    if (w !== size || last < 0 || h < (last + 1) * size) return null;
    // Drain: a late deflate error must still take the browser decoder fallback.
    const raw = await R.inflate(idat, (last + 1) * size * (w * ch + 1), true);
    check();
    const stride = w * 4, rows = (last + 1) * size;
    if (raw.length < rows * (w * ch + 1)) return null;
    const pix = new Uint8Array(rows * stride);
    const ring = ch < 4 && new Uint8Array(6 * w);   // RGB: two rows of w*3
    const out = new Array(layers);
    // The contiguous decode behind the views (layer i at page i): TLX takes it
    // as its DataArrayTexture's data instead of copying 17 pages (#7885 m3).
    out.packPix = pix;
    // One layer's rows per task. A row's filter reads the row above it, so the
    // layers unfilter in order, up to the last one the pack asks for.
    for (let i = 0; i <= last; i++) {
      if (i) { await yieldDecode(); check(); }
      R.unfilterRows(raw, ring, pix, w, ch, i * size, (i + 1) * size);
      if (present[i]) out[i] = pix.subarray(i * size * stride, (i + 1) * size * stride);
    }
    return out;
  }

  return { inflate, unfilterRows, stripBytes };
})();
Object.freeze(PackDecode);
