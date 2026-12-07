/* Apex 26 — PngStripCore: the one pack-strip PNG reader (#7926 m11, #8341 row 6).
   LAZY_PACK_DECODE loads this before pack-decode.js. The bitmap worker importScripts
   it (a worker cannot see page globals). PackDecode.stripBytes keeps the page yield
   and drains the IDAT; PngStripCore.decode is the worker path and stops once it has
   the rows it was asked for. */
const PngStripCore = (function () {
  "use strict";

  // drain: the page awaits the whole stream so a late deflate error still falls
  // back to the browser decoder. The worker omits it and cancels once `needed`
  // bytes are in, so a taller strip does not inflate the rest of the IDAT.
  async function inflate(parts, needed, drain) {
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
      if (!drain && n >= needed) {
        try { await r.cancel(); } catch (_) { /* reader already closed */ }
        try { await w.abort(); } catch (_) { /* writer already closed */ }
        break;
      }
    }
    if (drain || n < needed) await wrote;
    return n === needed ? out : out.subarray(0, n);
  }

  // Undo one row's filter: raw[s..s+stride) after filter byte ft into out[o..),
  // u the unfiltered row above in out (-1 for none), bpp bytes a pixel.
  function unfilterRow(raw, s, ft, out, o, u, stride, bpp) {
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
  // Rows [r0, r1). RGB (ch 3) unfilters into `ring` (two rows; a filter reads
  // only the row above) and widens into out with alpha 255. Pass the same ring
  // across layer calls. RGBA (no ring) writes straight into out.
  function unfilterRows(raw, ring, out, w, ch, r0, r1) {
    const sr = w * ch;
    for (let r = r0; r < r1; r++) {
      const s = r * (sr + 1), o = ring ? (r & 1) * sr : r * sr;
      unfilterRow(raw, s + 1, raw[s], ring || out, o, !r ? -1 : ring ? ((r - 1) & 1) * sr : o - sr, sr, ch);
      if (ring) for (let x = 0, d = r * w * 4; x < sr; x += 3, d += 4) {
        out[d] = ring[o + x]; out[d + 1] = ring[o + x + 1]; out[d + 2] = ring[o + x + 2]; out[d + 3] = 255;
      }
    }
  }

  // 8-bit RGB or RGBA, non-interlaced, no colour tag the browser would honour.
  // null: the caller decodes with createImageBitmap.
  function parse(png) {
    if (!png) return null;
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
        ch = png[d + 9] === 2 ? 3 : 4;
        ok = png[d + 8] === 8 && (png[d + 9] === 6 || png[d + 9] === 2) && png[d + 10] === 0 && png[d + 11] === 0 && png[d + 12] === 0;
      } else if (type === "IDAT") idat.push(png.subarray(d, d + len));
      else if (type === "IEND") break;
      else if (!(png[p + 4] & 0x20) || type === "iCCP" || type === "sRGB" || type === "gAMA" || type === "cHRM") return null;
      p = d + len + 4;
    }
    if (!ok || !idat.length) return null;
    return { w, h, ch, idat };
  }

  // png: whole file; size: layer edge in px; layers: how many from the top.
  // Returns { pix, stride } of RGBA rows, or null when this reader refuses the PNG.
  async function decode(png, size, layers) {
    if (typeof DecompressionStream !== "function" || !png || !(layers > 0)) return null;
    const parsed = parse(png);
    if (!parsed) return null;
    const { w, h, ch, idat } = parsed;
    if (w !== size || h < layers * size) return null;
    const stride = w * 4, rows = layers * size;
    const raw = await inflate(idat, rows * (w * ch + 1));
    if (raw.length < rows * (w * ch + 1)) return null;
    const pix = new Uint8Array(rows * stride);
    const ring = ch < 4 && new Uint8Array(6 * w);
    unfilterRows(raw, ring, pix, w, ch, 0, rows);
    return { pix, stride };
  }

  const api = { inflate, unfilterRows, parse, decode };
  // A const binding is not a property of the page global. The eager door reads self.PngStripCore.
  globalThis.PngStripCore = api;
  return api;
})();
Object.freeze(PngStripCore);
