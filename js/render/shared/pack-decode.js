/* Apex 26 — PackDecode: the material strips' own bytes, no GPU (#8014 m2, #7489 P9b). Stateless: inflate the IDAT
 * stream and undo the PNG scanline filters. LAZY_PACK_DECODE (tools/manifest.cjs): off the boot wall (the
 * eagerScripts guard, the 2026-12-02 15:54Z lazy decision on #8036). Assets._decodeStrip awaits the `packDecode`
 * door (LazyBundles) before its first strip; absent or failed, the strip takes the ImageBitmap path as before and
 * the next strip asks again. js/workers/bitmap-decode-worker.js keeps its own copy (a worker imports no page roster). */
const PackDecode = (function () {
  "use strict";

  // THE STRIP'S OWN BYTES, NO GPU (hunt 6 B·H6). TLX and WGX need raw RGBA
  // bytes, so every ImageBitmap layer went through readLayerBytes(Async): a
  // scratch WebGL2 upload + readPixels whose getError() round trips wait on the
  // whole GPU process. The macOS census measured it as the worst mid-race
  // hitch: WGX vegas night, a 3726 ms rAF gap 9 s into the driven window
  // (3657 ms of long task, getError 3505 ms in the CPU profile; run
  // 39451254370), and 1113 ms on TLX-WebGPU at monaco (run 39449331814).
  // The shipped strips are 8-bit RGBA (albedo) or RGB (normal), non-interlaced, untagged PNGs (IHDR,
  // IDAT, IEND only), so their stored bytes ARE the straight, un-colour-managed
  // values the readback recovers: inflate the IDAT stream with the browser's
  // DecompressionStream and undo the five scanline filters (PNG spec §9).
  // Returns per-layer Uint8Array views — a layer form every backend already
  // takes (GLX texSubImage3D, readLayerBytes*, WGX writeTexture) — or null for
  // anything else (another PNG format, no DecompressionStream, a blob without
  // arrayBuffer), and the caller decodes ImageBitmaps as before.
  //   https://www.w3.org/TR/png-3/#9Filters
  //   https://developer.mozilla.org/en-US/docs/Web/API/DecompressionStream
  async function _inflate(parts, needed) {
    // Keep only the scanlines the caller will unfilter. Retaining every stream
    // chunk until concatenation doubled this raw buffer's live backing stores.
    // Chunk sizes are implementation-defined (Compression Streams §2), so copy
    // into one bounded destination as they arrive, then release each chunk.
    // Allocate before starting the writer, so allocation failure leaves no stream.
    const out = new Uint8Array(needed);
    const ds = new DecompressionStream("deflate");   // zlib-wrapped, as PNG IDAT is
    const w = ds.writable.getWriter();
    const wrote = (async () => { for (const p of parts) await w.write(p); await w.close(); })();
    wrote.catch(() => {});   // a corrupt stream errors both ends: the read below reports it, once
    let n = 0;
    const r = ds.readable.getReader();
    for (;;) {
      const { done, value } = await r.read();
      if (done) break;
      const take = Math.min(value.length, needed - n);
      if (take > 0) { out.set(value.subarray(0, take), n); n += take; }
    }
    // Drain the whole stream even after the prefix fills: a late deflate error
    // must still take the browser decoder fallback, as before.
    await wrote;
    return n === needed ? out : out.subarray(0, n);
  }
  // Undo one row's filter: raw[s..s+stride) after filter byte ft into out[o..),
  // u the unfiltered row above in out (-1 for none), bpp bytes a pixel.
  function _unfilterRow(raw, s, ft, out, o, u, stride, bpp) {
    if (ft === 0 || (ft === 2 && u < 0)) { out.set(raw.subarray(s, s + stride), o); return; }
    if (ft === 1) {
      for (let x = 0; x < stride; x++) out[o + x] = raw[s + x] + (x >= bpp ? out[o + x - bpp] : 0);
    } else if (ft === 2) {
      for (let x = 0; x < stride; x++) out[o + x] = raw[s + x] + out[u + x];
    } else if (ft === 3) {
      for (let x = 0; x < stride; x++) {
        const a = x >= bpp ? out[o + x - bpp] : 0, b = u >= 0 ? out[u + x] : 0;
        out[o + x] = raw[s + x] + ((a + b) >> 1);
      }
    } else if (ft === 4) {
      for (let x = 0; x < stride; x++) {
        const a = x >= bpp ? out[o + x - bpp] : 0, b = u >= 0 ? out[u + x] : 0, c = x >= bpp && u >= 0 ? out[u + x - bpp] : 0;
        const p = a + b - c, pa = p > a ? p - a : a - p, pb = p > b ? p - b : b - p, pc = p > c ? p - c : c - p;
        out[o + x] = raw[s + x] + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
      }
    } else throw new Error("png filter " + ft);
  }
  // Undo the filters of rows [r0, r1): raw is the inflated stream (a filter
  // byte + w*ch bytes per row), out the unfiltered image, 4 bytes a pixel.
  // RGB (ch 3, the normal strips since #7885) unfilters into `ring`, two rows
  // (a filter reads only the row above), and widens into out with alpha 255 —
  // the bytes the RGBA bake stored, so every backend samples what it did.
  function _unfilterRows(raw, ring, out, w, ch, r0, r1) {
    const sr = w * ch;
    for (let r = r0; r < r1; r++) {
      const s = r * (sr + 1), o = ring ? (r & 1) * sr : r * sr;
      _unfilterRow(raw, s + 1, raw[s], ring || out, o, !r ? -1 : ring ? ((r - 1) & 1) * sr : o - sr, sr, ch);
      if (ring) for (let x = 0, d = r * w * 4; x < sr; x += 3, d += 4) {
        out[d] = ring[o + x]; out[d + 1] = ring[o + x + 1]; out[d + 2] = ring[o + x + 2]; out[d + 3] = 255;
      }
    }
  }
  async function stripBytes(blob, size, present, check, yieldDecode, layers) {
    if (typeof DecompressionStream !== "function" || !blob || typeof blob.arrayBuffer !== "function") return null;
    const png = new Uint8Array(await blob.arrayBuffer());
    check();
    const SIG = [137, 80, 78, 71, 13, 10, 26, 10];
    for (let i = 0; i < 8; i++) if (png[i] !== SIG[i]) return null;
    const dv = new DataView(png.buffer, png.byteOffset, png.byteLength);
    let w = 0, h = 0, ok = false, ch = 4;
    const idat = [];
    for (let p = 8; p + 8 <= png.length;) {
      const len = dv.getUint32(p), d = p + 8;
      const type = String.fromCharCode(png[p + 4], png[p + 5], png[p + 6], png[p + 7]);
      if (d + len > png.length) return null;
      if (type === "IHDR") {
        w = dv.getUint32(d); h = dv.getUint32(d + 4);
        // 8-bit RGBA or RGB (the normal strips, #7885), deflate, adaptive
        // filtering, no interlace: the bake's formats.
        ch = png[d + 9] === 2 ? 3 : 4;
        ok = png[d + 8] === 8 && (ch < 4 || png[d + 9] === 6) && png[d + 10] === 0 && png[d + 11] === 0 && png[d + 12] === 0;
      } else if (type === "IDAT") idat.push(png.subarray(d, d + len));
      else if (type === "IEND") break;
      // A critical chunk this reader does not know (PLTE…), or a colour tag
      // the browser would honour: leave the strip to createImageBitmap.
      else if (!(png[p + 4] & 0x20) || type === "iCCP" || type === "sRGB" || type === "gAMA" || type === "cHRM") return null;
      p = d + len + 4;
    }
    let last = -1;
    for (let i = 0; i < layers; i++) if (present[i]) last = i;
    if (!ok || w !== size || !idat.length || last < 0 || h < (last + 1) * size) return null;
    const raw = await _inflate(idat, (last + 1) * size * (w * ch + 1));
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
      _unfilterRows(raw, ring, pix, w, ch, i * size, (i + 1) * size);
      if (present[i]) out[i] = pix.subarray(i * size * stride, (i + 1) * size * stride);
    }
    return out;
  }

  return { inflate: _inflate, unfilterRows: _unfilterRows, stripBytes };
})();
Object.freeze(PackDecode);
