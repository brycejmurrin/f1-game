/* Apex 26 — Assets: the baked asset pack loader. Loads `assets/pack/manifest.json` and everything it references: the baked PBR MATERIAL ARRAYS (albedo+roughness, … */
"use strict";

const Assets = (function () {
  // Pack URLs carry no ?v= (the version guard rewrites only the shell tags), so
  // fetches use DEFAULT caching: force-cache would keep a stale pack forever.
  // sw.js serves the pack network-first, so a rebake lands on the next boot. The
  // manifest is asked under the PAGE build (`?b=<n>`, #5629), which sw.js answers
  // stale-first (why: sw.js isBuildKeyedManifest). No build: bare URL.
  const PACK_DIR = "assets/pack/";
  const MANIFEST = PACK_DIR + "manifest.json";
  function _manifestUrl() {
    const b = typeof window !== "undefined" && window ? Number(window.__APEX_BUILD) : 0;
    return Number.isSafeInteger(b) && b > 0 ? MANIFEST + "?b=" + b : MANIFEST;
  }
  const MAT_LAYERS = 17;                 // MAT.FLAT(0) … MAT.ASPHALT(16)

  let _gfx = null;
  let _manifest = null;
  let _manifestPromise = null;
  let _loadPromise = null;
  let _loadGeneration = 0;                 // unload/adopt invalidate older async uploads
  let _uploaded = false;
  let _err = null;                       // last failure reason, for __apex.assets()
  let _bytes = 0;                        // bytes fetched for the material arrays
  let _tier = null;                      // "hd" | "high" | "low" | "off" | "browser-bake"
  const _models = Object.create(null);   // id -> {pos,nrm,col,mat,idx} | null (miss)
  const _modelPromises = Object.create(null);
  const _requests = new Set();
  const TIMED_OUT = "timed out";
  const REQUEST_MS = 15000;              // shared transfer lifetime, separate from a caller's readiness wait

  function _request(url, body) {
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    let timer = null, cancel;
    const deadline = new Promise((_, reject) => {
      cancel = (why) => { if (controller) controller.abort(); reject(new Error("asset request " + (why === TIMED_OUT ? why : "canceled") + ": " + url)); };
      // Minimal VM schedulers may support task yields without cancellable timers.
      if (typeof setTimeout === "function" && typeof clearTimeout === "function") timer = setTimeout(() => cancel(TIMED_OUT), REQUEST_MS);
    });
    _requests.add(cancel);
    const work = (async () => {
      const res = await fetch(url, controller ? { signal: controller.signal } : {});
      if (!res.ok) throw new Error("fetch " + url);
      return res[body]();
    })();
    // Racing also settles a mock/transport that ignores AbortSignal. A late
    // body has no state writes here and cannot re-enter its former consumer.
    let settled = false;
    const raced = Promise.race([work, deadline]).finally(() => {
      settled = true;
      if (timer !== null) clearTimeout(timer);
      _requests.delete(cancel);
    });
    // Callers that guessed a URL from the last pack can drop it when the fresh
    // manifest names a different file. A settled request is left alone.
    raced.cancel = () => { if (!settled) cancel(); };
    return raced;
  }

  function init(gfx) { _gfx = gfx || null; }

  function supported() {
    return !!(_gfx && typeof _gfx.createTextureArray === "function" &&
              typeof _gfx.setMaterialMaps === "function");
  }

  // ── manifest ───────────────────────────────────────────────────────────────

  function manifest() {
    if (_manifest !== null) return Promise.resolve(_manifest);
    // Material arrays and the first circuit's models can ask together. Cache
    // the pending request too, so they share both the fetch and its JSON parse.
    // Capture the generation: unload() may happen while the request is in
    // flight, and an old response must not repopulate the next pack.
    if (!_manifestPromise) {
      const generation = _loadGeneration;
      const request = _fetchManifest(generation);
      const tracked = request.finally(() => {
        if (_manifestPromise === tracked) _manifestPromise = null;
      });
      _manifestPromise = tracked;
    }
    return _manifestPromise;
  }

  // Content-addressed pack URL: `<file>?h=<md5>` from the manifest's hash, so
  // sw.js can answer it cache-first (a rebake changes the md5, hence the URL).
  // A record with no valid md5 keeps the bare, network-first URL.
  function _packUrl(file, md5) {
    return PACK_DIR + file + (typeof md5 === "string" && /^[0-9a-f]{32}$/.test(md5) ? "?h=" + md5 : "");
  }

  async function _fetchManifest(generation) {
    try {
      const j = await _request(_manifestUrl(), "json");
      if (generation !== _loadGeneration) return false;
      if (!j || typeof j !== "object") { _err = "bad-manifest"; return false; }
      _manifest = j;
      rememberPack(j);
      return j;
    } catch (e) {
      if (generation === _loadGeneration) _err = "no-pack";
      return false;
    }
  }

  // ── material arrays ────────────────────────────────────────────────────────

  async function _fetchStrip(file, md5, generation) {
    const blob = await _request(_packUrl(file, md5), "blob");
    if (generation !== _loadGeneration) return null;
    _bytes += blob.size;
    return blob;
  }

  // Every strip decode passes these. The albedo strip's ALPHA is roughness,
  // not coverage, so the bitmap must stay straight: `premultiplyAlpha:
  // "default"` is UA-chosen and Chromium premultiplies it (MEASURED 2026-10-04,
  // artifacts/probe/run-premul.mjs: layer 4 meanR 152.6 straight vs 61.5
  // default — the metal layer at 40 %). WebGL ignores UNPACK_PREMULTIPLY_ALPHA
  // for an ImageBitmap, so construction is the only place to say it. The PNG
  // is untagged; "none" keeps the bytes the bake wrote (GLX texSubImage3D,
  // TLX/WGX readLayerBytes all see the same values).
  // https://html.spec.whatwg.org/multipage/imagebitmap-and-animations.html#imagebitmapoptions
  const BITMAP_OPTS = Object.freeze({ premultiplyAlpha: "none", colorSpaceConversion: "none" });

  // Break strip decode into short tasks: 17× createImageBitmap on a ~1.6 MB
  // pack strip was one contiguous main-thread hitch during the title idle
  // Assets.load() kick. scheduler.yield when present; else a 0-ms
  // timer. VM unit harnesses often lack setTimeout — resolve immediately then.
  // Microtasks drain before rendering; a timer supplies the fallback TASK.
  // https://web.dev/articles/optimize-long-tasks
  function _yieldDecode() {
    try {
      if (typeof scheduler !== "undefined" && scheduler && typeof scheduler.yield === "function") {
        return scheduler.yield();
      }
    } catch (_) { /* fall through */ }
    if (typeof setTimeout === "function") {
      return new Promise((resolve) => { setTimeout(resolve, 0); });
    }
    return Promise.resolve();
  }

  const DECODE_CANCELED = Symbol("asset decode canceled");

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
  async function _decodeStripBytes(blob, size, present, check) {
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
    for (let i = 0; i < MAT_LAYERS; i++) if (present[i]) last = i;
    if (!ok || w !== size || !idat.length || last < 0 || h < (last + 1) * size) return null;
    const raw = await _inflate(idat, (last + 1) * size * (w * ch + 1));
    check();
    const stride = w * 4, rows = (last + 1) * size;
    if (raw.length < rows * (w * ch + 1)) return null;
    const pix = new Uint8Array(rows * stride);
    const ring = ch < 4 && new Uint8Array(6 * w);   // RGB: two rows of w*3
    const out = new Array(MAT_LAYERS);
    // The contiguous decode behind the views (layer i at page i): TLX takes it
    // as its DataArrayTexture's data instead of copying 17 pages (#7885 m3).
    out.packPix = pix;
    // One layer's rows per task. A row's filter reads the row above it, so the
    // layers unfilter in order, up to the last one the pack asks for.
    for (let i = 0; i <= last; i++) {
      if (i) { await _yieldDecode(); check(); }
      _unfilterRows(raw, ring, pix, w, ch, i * size, (i + 1) * size);
      if (present[i]) out[i] = pix.subarray(i * size * stride, (i + 1) * size * stride);
    }
    return out;
  }

  async function _decodeStrip(blob, size, present, current) {
    const check = () => { if (current && !current()) throw DECODE_CANCELED; };
    let bytes = null;
    // A stream this reader refuses (a corrupt IDAT, an unknown filter) goes
    // to the browser's decoder below; a cancel still cancels.
    // The worker lane first (apex26.packDecodeWorker, default OFF; PARALLEL-HUNT
    // P1): the same bytes, decoded off this thread. null decodes here as before.
    try { if (typeof BitmapDecode !== "undefined" && BitmapDecode.stripEnabled()) { bytes = await BitmapDecode.strip(blob, size, present); check(); } }
    catch (error) { if (error === DECODE_CANCELED) throw error; bytes = null; }
    if (!bytes) try { bytes = await _decodeStripBytes(blob, size, present, check); }
    catch (error) { if (error === DECODE_CANCELED) throw error; bytes = null; }
    if (bytes) return bytes;
    try {
      return await _crop(blob, size, present, check);
    } catch (error) {
      if (error === DECODE_CANCELED) throw error;
      check();
      // The cropping overload of createImageBitmap has a patchy history on
      // Safari with a Blob source. Fall back to one full-strip decode and crop
      // each layer out of that ImageBitmap — the same overload on an already
      // decoded source, with the same options. NOT a 2D canvas: a canvas
      // backing store is premultiplied (and colour-managed) in every engine,
      // so a drawImage crop quantises or darkens every low-alpha layer.
      const full = await createImageBitmap(blob, BITMAP_OPTS);
      try {
        check();
        return await _crop(full, size, present, check);
      } finally {
        if (full.close) { try { full.close(); } catch { /* already closed/detached: nothing left to free */ } }
      }
    }
  }
  // One ImageBitmap per present layer, cropped from src (a Blob or a decoded
  // strip), a task each; on any failure the layers made so far are released.
  async function _crop(src, size, present, check) {
    const out = new Array(MAT_LAYERS);
    try {
      let n = 0;
      for (let i = 0; i < MAT_LAYERS; i++) {
        if (!present[i]) continue;
        check();
        if (n++) await _yieldDecode();
        check();
        out[i] = await createImageBitmap(src, 0, i * size, size, size, BITMAP_OPTS);
        check();
      }
      return out;
    } catch (error) {
      _releaseStrip(out);
      throw error;
    }
  }

  // Raw RGBA8 bytes of each layer, straight alpha, no colour management — the
  // bytes GLX's texSubImage3D samples. For backends that need pixels rather
  // than a TexImageSource (TLX's DataArrayTexture, WGX's writeTexture).
  // A 2D canvas cannot do this: drawImage()+getImageData() premultiplies
  // through the backing store and colour-manages (tlx.js createTextureArray
  // has the 2026-08-17 measurement). One session-scoped scratch WebGL2
  // context uploads each layer with every unpack conversion off and reads
  // it back from an FBO — creating/losing a context per pack was a multi-
  // second SwiftShader stall (static audit 2026-10-05 #5).
  // `data` holds n pages of size*size*4; returns the indices it wrote.
  let _scratchGl = null;   // { cv, gl, tex, fbo, size }
  function _ensureScratchGl(size) {
    if (_scratchGl && _scratchGl.gl && !_scratchGl.gl.isContextLost()) {
      if (_scratchGl.size !== size) {
        _scratchGl.cv.width = size;
        _scratchGl.cv.height = size;
        _scratchGl.size = size;
      }
      return _scratchGl;
    }
    // DOM canvas if OffscreenCanvas lacks webgl2 (Safari 16.x)
    const attrs = { premultipliedAlpha: false, antialias: false };
    const tryCanvas = (make) => {
      try { const c = make(); const g = c && c.getContext("webgl2", attrs); return g ? { cv: c, gl: g } : null; }
      catch (_) { return null; }
    };
    const got = (typeof OffscreenCanvas !== "undefined" && tryCanvas(() => new OffscreenCanvas(size, size)))
      || (typeof document !== "undefined" && tryCanvas(() => Object.assign(document.createElement("canvas"), { width: size, height: size })));
    if (!got) return null;
    const { cv, gl } = got;
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    const tex = gl.createTexture();
    const fbo = gl.createFramebuffer();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    _scratchGl = { cv, gl, tex, fbo, size };
    return _scratchGl;
  }
  function deferScratchReadback() {
    try {
      if (typeof PerfGov !== "undefined" && PerfGov.softwareGlUiReadbackDefer) return PerfGov.softwareGlUiReadbackDefer();
    } catch (_) { /* harness */ }
    return false;
  }
  // A layer already in bytes (the strip decoder's views, ImageData), else null. isView, not instanceof: another realm.
  const _rawOf = (img) => (ArrayBuffer.isView(img) && img.BYTES_PER_ELEMENT === 1) ? img
    : (typeof ImageData !== "undefined" && img instanceof ImageData) ? img.data : null;
  // Drain the private scratch context's error flags (bounded): true when any was set.
  function _glErrors(gl) {
    let failed = false;
    if (typeof gl.getError === "function") for (let i = 0; i < 16 && gl.getError(); i++) failed = true;
    return failed;
  }
  // The ONE layer classifier for readLayerBytes(Async): raws = [index, bytes]
  // for a layer already in bytes (a Uint8 view — ArrayBuffer.isView, not
  // instanceof, a layer may come from another realm — or ImageData) that fills
  // a page; pending = an image-like layer that needs the scratch GL readback.
  // A short byte layer is dropped (in neither list).
  function _classifyLayers(size, images, n) {
    const page = size * size * 4;
    const raws = [];
    const pending = [];
    for (let i = 0; i < n; i++) {
      const img = images[i];
      if (!img) continue;
      const raw = _rawOf(img);
      if (raw) { if (raw.length >= page) raws.push([i, raw]); } else pending.push(i);
    }
    return { raws, pending };
  }
  function readLayerBytes(size, images, n, data) {
    const page = size * size * 4;
    const { raws, pending } = _classifyLayers(size, images, n);
    const done = [];
    for (const [i, raw] of raws) { data.set(raw.subarray(0, page), i * page); done.push(i); }
    if (!pending.length) return done;
    if (deferScratchReadback()) return done;
    const scratch = _ensureScratchGl(size);
    if (!scratch) return done;
    const { gl, tex, fbo } = scratch;
    // One operation-local view, not one per layer. The session scratch context
    // must not retain the destination buffer after upload/unload.
    const view = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    _glErrors(gl);   // this context is private: stale flags are not this copy's errors
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    for (const i of pending) {
      if (gl.isContextLost()) break;
      let copied = false;
      try {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, images[i]);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE) {
          gl.readPixels(0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE,
            view.subarray(i * page, i * page + page));
          copied = true;
        }
      } catch (_) { /* one bad layer must not sink the pack (GLX parity) */ }
      // GL failures usually set flags rather than throw. Publish only a valid
      // copy, or consumers skip their fallback and upload stale/unchanged bytes.
      // Drain after throws/incomplete FBOs too, so the next layer can recover.
      const failed = _glErrors(gl) || gl.isContextLost();
      if (copied && !failed) done.push(i);
    }
    return done.sort((a, b) => a - b);
  }

  // P4 (perf hunt 4, lane WGX): the SAME bytes as readLayerBytes, read back
  // without blocking the main thread. readPixels into client memory is
  // "finish + round trip" (MDN WebGL best practices) — 34 of them cost 126 ms
  // mid-race on the macOS census. Here every pending layer is uploaded and its
  // readPixels issued into ITS OWN PIXEL_PACK_BUFFER (one per layer, as MDN's
  // readPixelsAsync does), then ONE fenceSync + gl.flush() marks the GPU work;
  // clientWaitSync is polled off a timer and, once the fence has signalled,
  // getBufferSubData copies each buffer into `data` — a copy that no longer
  // waits on the GPU. One buffer PER LAYER because Chromium's per-buffer READ
  // shadow copy is single-use (readback_buffer_shadow_tracker.cc): a shared
  // buffer read again blocks ("READ-usage buffer was read back without waiting
  // on a fence"; measured: 12 warnings, 3× slower copy). The uploads happen
  // synchronously INSIDE this call, so a caller may close its ImageBitmaps the
  // moment it returns (assets.js does).
  //   https://developer.mozilla.org/en-US/docs/Web/API/WebGL_API/WebGL_best_practices#use_non-blocking_async_data_readback
  //   https://developer.mozilla.org/en-US/docs/Web/API/WebGL2RenderingContext/getBufferSubData
  // Byte / ImageData layers copy at once, as in the sync path. onLayer(i, bytes)
  // fires per layer as its page of `data` fills; bytes = null (fired
  // synchronously, the image still alive) for a layer the scratch context could
  // not take, so the caller's own upload fallback can run — the sync path's
  // "one bad layer must not sink the pack". Returns null SYNCHRONOUSLY, not a
  // promise, when the async path cannot run at all (no WebGL2, no fence API):
  // the caller then takes readLayerBytes while its images are still alive.
  // Otherwise resolves to the sorted layer indices that landed — the list
  // readLayerBytes returns — and never rejects.
  function readLayerBytesAsync(size, images, n, data, onLayer) {
    if (deferScratchReadback()) return null;
    const page = size * size * 4;
    const { raws, pending } = _classifyLayers(size, images, n);
    // The scratch context only for layers that need it: the byte decoder hands
    // every layer over as raw bytes, and creating the context cost 0.16–0.79 s
    // of main thread at race entry for no readback at all (B·H14 profile).
    const scratch = pending.length ? _ensureScratchGl(size) : null;
    const gl = scratch && scratch.gl;
    if (pending.length && (!gl || typeof gl.fenceSync !== "function" || typeof gl.clientWaitSync !== "function" ||
        typeof gl.getBufferSubData !== "function")) return null;
    // Consumers may refuse a layer. Their callbacks must not strand a queued
    // readback, trigger a second fallback, or prevent owned buffers being freed.
    const notifyLayer = (i, bytes) => {
      if (onLayer) { try { onLayer(i, bytes); } catch (_) { /* consumer refused */ } }
    };
    const done = [];
    for (const [i, raw] of raws) {
      data.set(raw.subarray(0, page), i * page); done.push(i);
      notifyLayer(i, data.subarray(i * page, (i + 1) * page));
    }
    if (!pending.length) return Promise.resolve(done);
    const { tex, fbo } = scratch;
    // The pending operation owns this view until its fence settles. Concurrent
    // readbacks each keep their own buffer; the shared context owns none.
    const view = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    // This context belongs only to Assets (_ensureScratchGl creates its own
    // canvas). Drain stale scratch errors before each transaction; GL failures
    // generally set flags instead of throwing, including allocation failures.
    const slots = [];   // { i, pbo }: layer i's own readback buffer
    let sync = null;
    const freeAll = () => {
      try { gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null); } catch (_) { /* lost */ }
      for (const s of slots) { try { gl.deleteBuffer(s.pbo); } catch (_) { /* lost */ } }
      if (sync) { try { gl.deleteSync(sync); } catch (_) { /* lost */ } }
    };
    const queueLayer = (i, checked) => {
      let pbo = null;
      if (checked) _glErrors(gl);
      try {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, images[i]);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
          notifyLayer(i, null);
          return;
        }
        pbo = gl.createBuffer();
        if (!pbo) throw new Error("createBuffer");
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo);
        gl.bufferData(gl.PIXEL_PACK_BUFFER, page, gl.STREAM_READ);
        gl.readPixels(0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, 0);
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
        if (checked && (_glErrors(gl) || gl.isContextLost())) throw new Error("readPixels");
        slots.push({ i, pbo });
      } catch (_) {
        // Own allocations even before the queue accepts them. Fallback reads
        // client memory, so it must not inherit a pixel-pack buffer binding.
        try { gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null); } catch (_) { /* lost */ }
        if (pbo) { try { gl.deleteBuffer(pbo); } catch (_) { /* lost */ } }
        notifyLayer(i, null);
      }
    };
    try {
      _glErrors(gl);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      for (const i of pending) queueLayer(i, false);
      // getError is a GPU round trip. Check the whole batch, then retry with
      // per-layer checks ONLY on failure while every source image is alive.
      // Successful siblings still ship; a failed layer falls back exactly once.
      if (_glErrors(gl) || gl.isContextLost()) {
        const retry = slots.splice(0);
        for (const { pbo } of retry) { try { gl.deleteBuffer(pbo); } catch (_) { /* lost */ } }
        for (const { i } of retry) queueLayer(i, true);
      }
      sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      if (!sync) throw new Error("fenceSync");
    } catch (_) {
      // The async plumbing itself failed (a lost context, a refused PBO): hand
      // the caller the sync path while its images are still alive.
      freeAll();
      return null;
    }
    return new Promise((resolve) => {
      const ASYNC_WAIT_MS = 8000, POLL_MS = 10;
      let waited = 0;
      const finish = () => { freeAll(); resolve(done.sort((a, b) => a - b)); };
      const poll = () => {
        let r;
        try { r = gl.clientWaitSync(sync, 0, 0); } catch (_) { r = gl.WAIT_FAILED; }
        if (r === gl.TIMEOUT_EXPIRED && waited < ASYNC_WAIT_MS && !gl.isContextLost()) {
          waited += POLL_MS; setTimeout(poll, POLL_MS); return;
        }
        if (r === gl.ALREADY_SIGNALED || r === gl.CONDITION_SATISFIED) {
          _glErrors(gl);
          let failed = false;
          for (const { i, pbo } of slots) {
            try {
              gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo);
              // Offsets and length are Uint8Array elements (bytes).
              gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, view, i * page, page);
            } catch (_) { failed = true; }
          }
          // Do not publish any copy until the batch is known to be valid.
          // A failed batch is uncommon: reread its slots individually there,
          // preserving good siblings without taxing every successful upload.
          failed = _glErrors(gl) || gl.isContextLost() || failed;
          for (const { i, pbo } of slots) {
            if (failed) {
              _glErrors(gl);
              try {
                gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo);
                gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, view, i * page, page);
                if (_glErrors(gl) || gl.isContextLost()) continue;
              } catch (_) { continue; }
            }
            done.push(i);
            notifyLayer(i, view.subarray(i * page, (i + 1) * page));
          }
        }
        finish();   // WAIT_FAILED / the 8 s cap / a lost context: the pack ships the layers that landed
      };
      poll();
    });
  }

  function _releaseStrip(imgs) {
    if (!imgs) return;
    for (const b of imgs) { if (b && b.close) { try { b.close(); } catch { /* already closed/detached: nothing left to free */ } } }
  }

  function _freeTexture(t) {
    if (t && _gfx && _gfx.freeTexture) _gfx.freeTexture(t);
  }

  function _discardLoad(albedo, normal, albedoTex, normalTex) {
    _freeTexture(albedoTex); _freeTexture(normalTex);
    _releaseStrip(albedo); _releaseStrip(normal);
  }

  // Save-Data on, or a 2G link (#3110 F2): the boot idle load takes the 128 px
  // tier (~0.57 MB) instead of 256 px (~1.67 MB). No Network Information API
  // (Safari, Firefox) reads as a normal link — the same test as LazyBundles.
  function _lowDataLink() {
    const c = typeof navigator !== "undefined" ? navigator.connection : null;
    return !!(c && (c.saveData || /2g$/.test(c.effectiveType || "")));
  }

  // Phones take the 128 px tier only on GRAPHICS: LOW (#5225, superseding the
  // HIGH-only lift of #4702 / #3110 F7 A): MEDIUM, the phone default, draws a
  // 959-1278 px buffer where a 128 px texel (2-4 cm of tarmac) is magnified,
  // and 256 px costs ~+1.1 MB download and ~+8.5 MB GPU. Desktop never takes
  // the low tier here. GfxQuality is read at CALL time (no load-order edge);
  // absent or throwing => stay low.
  function _phoneLowPreset() {
    if (!(_gfx.isMobile || _gfx.mobileTier)) return false;
    try {
      return !(typeof GfxQuality !== "undefined" && GfxQuality.current() !== "low");
    } catch (_) { return true; }
  }

  // PURE (#8014 m1): signals.tier wins (a missing variant reads "high"), then low-data / phone LOW, then hd: packHd
  // (EXTREME, desktop TLX: GfxHi.hd, lazy) wants materials.hd (512 px), fetched only here, never precached. Else 256 px.
  // signals = { tier, phoneLow, lowData, hd } — _tierSignals gathers them from the live page.
  function pickTier(mats, signals) {
    const s = signals || {}, tier = s.tier;
    if (tier) return tier === "low" && mats.low ? "low" : tier === "hd" && mats.hd ? "hd" : "high";
    if (mats.low && (s.phoneLow || s.lowData)) return "low";
    return mats.hd && s.hd ? "hd" : "high";
  }
  // The one retry's tier (retry() below): a transfer that ran out REQUEST_MS takes 128 px, a failed hd load
  // 256 px; any other failure keeps its tier (null). PURE.
  function nextTierDown(err, lastWant) {
    return String(err || "").indexOf("asset request " + TIMED_OUT) === 0 ? "low" : lastWant === "hd" ? "high" : null;
  }
  // An explicit tier reads nothing else. Each read is side-effect free.
  function _tierSignals(mats, tier) {
    if (tier) return { tier };
    return {
      phoneLow: !!mats.low && _phoneLowPreset(),
      lowData: !!mats.low && _lowDataLink(),
      hd: !!mats.hd && typeof GfxHi !== "undefined" && !!GfxHi.hd(_gfx),
    };
  }
  const _wantTier = (mats, tier) => pickTier(mats, _tierSignals(mats, tier));
  let _lastWant = null;

  // Load + upload the baked material arrays. Resolves to true only when the
  // arrays are prepared and handed to the backend; false (never a rejection)
  // otherwise. TLX schedules lazy GPU upload, so true is not presentation evidence.
  // Safe to call repeatedly — concurrent calls share one in-flight promise.
  function load(opts) {
    if (_loadPromise) return _loadPromise;
    const generation = _loadGeneration;
    const work = _load(opts || {}, generation).catch((e) => {
      if (generation === _loadGeneration) _err = (e && e.message) || "load-failed";
      return false;
    });
    _loadPromise = work.then((ok) => {
      // Missing manifests / partial downloads can recover in this same tab;
      // retain only a completed upload. A concurrent caller shares work.
      if (!ok && generation === _loadGeneration) _loadPromise = null;
      return ok;
    });
    return _loadPromise;
  }

  // ONE more try per session after a failed load. Boot asks once, at idle, so a
  // single dropped manifest/strip request used to leave every race of the
  // session on procedural materials. game.js calls this at race entry and never
  // awaits it. No retry for an unsupported backend ("backend"), after an
  // explicit unload(), while a load is in flight, or once the pack is up.
  // A strip that ran out REQUEST_MS (a whole-transfer deadline) was too big for
  // this link, and the same tier would time out again: that retry takes the
  // 128 px tier, a third of the bytes (#5555). Any other failure keeps its tier.
  let _retried = false;
  function retry() {
    if (_retried || _uploaded || _loadPromise || _tier !== "off" || !_err || _err === "backend") return false;
    _retried = true;
    Log.info("assets", "retrying the material pack after: " + _err);
    const tier = nextTierDown(_err, _lastWant);
    load(tier ? { tier } : undefined);
    return true;
  }

  // Reload the material tier the GRAPHICS preset wants, off track only (#5561); a forced tier stays.
  let _pinned = false;
  function followQuality() {
    if (!_uploaded || _pinned || (_tier !== "low" && _tier !== "high" && _tier !== "hd")) return false;
    const mats = _manifest && _manifest.materials;
    const want = mats ? _wantTier(mats, null) : "high";
    if (want === _tier) return false;
    Log.info("assets", "pack tier " + _tier + " -> " + want);
    if (_gfx.setMaterialMaps) _gfx.setMaterialMaps(null);
    _uploaded = false; _tier = null; _bytes = 0; _loadPromise = null;
    load();
    return true;
  }

  async function _load(opts, generation) {
    _pinned = !!opts.tier;
    if (!supported()) { _err = "backend"; _tier = "off"; return false; }
    const m = await manifest();
    if (generation !== _loadGeneration) return false;
    if (!m || !m.materials) { _tier = "off"; return false; }
    const mats = m.materials;

    const want = _wantTier(mats, opts.tier);
    _lastWant = want;
    const variant = want === "low" ? mats.low : want === "hd" ? mats.hd : mats;
    const size = variant.size | 0;
    if (!size || !variant.albedo) { _err = "bad-materials"; _tier = "off"; return false; }

    const present = new Array(MAT_LAYERS).fill(false);
    const scales = new Float32Array(MAT_LAYERS);
    for (const L of (variant.layers || [])) {
      const id = L.mat | 0;
      if (id <= 0 || id >= MAT_LAYERS) continue;
      if (!(L.scale > 0)) continue;
      present[id] = true;
      scales[id] = L.scale;
    }
    if (!present.some(Boolean)) { _err = "no-layers"; _tier = "off"; return false; }

    let albedo = null, normal = null, albedoTex = null, normalTex = null;
    try {
      // Start both downloads together. Albedo decodes first; the normal strip
      // then inflates while the albedo array uploads.
      // The NORMAL strip is optional: its fetch and decode fail on their own
      // (normal = null, albedo still ships) — sharing the albedo's Promise.all
      // let a missing normal strip discard the whole pack (_tier "off").
      const [albedoBlob, normalBlob] = await Promise.all([
        _fetchStrip(variant.albedo, variant.albedoMd5, generation),
        variant.normal ? _fetchStrip(variant.normal, variant.normalMd5, generation).catch(() => null) : null,
      ]);
      if (generation !== _loadGeneration || !albedoBlob) return false;
      albedo = await _decodeStrip(albedoBlob, size, present, () => generation === _loadGeneration);
      if (generation !== _loadGeneration) {
        _discardLoad(albedo, normal, albedoTex, normalTex);
        return false;
      }
      // The normal strip's inflate runs off this thread (DecompressionStream).
      // Start it before the albedo GPU upload so the two overlap; a bad normal
      // still leaves albedo live.
      let normalP = null;
      if (normalBlob) {
        normalP = _decodeStrip(normalBlob, size, present, () => generation === _loadGeneration)
          .then((v) => v, (error) => { if (error === DECODE_CANCELED) throw error; return null; });
      }
      const quietNormal = () => { if (normalP) normalP.then(_releaseStrip, () => {}); };
      albedoTex = _gfx.createTextureArray(size, albedo, MAT_LAYERS);
      if (!albedoTex) { quietNormal(); throw new Error("albedo-upload"); }
      // P4: a backend that fills its arrays asynchronously (WGX's readLayerBytesAsync
      // path) hands back a token with `ready`; load() waits for that fill
      // before publication. This does not prove GPU residency or presentation. A failed fill reads as the
      // sync path's upload failure (no partial pack; a lost normal stays survivable).
      if (albedoTex.ready && !(await albedoTex.ready)) { quietNormal(); throw new Error("albedo-upload"); }
      if (normalP) {
        normal = await normalP;
        if (generation !== _loadGeneration) {
          _discardLoad(albedo, normal, albedoTex, normalTex);
          return false;
        }
        if (normal) normalTex = _gfx.createTextureArray(size, normal, MAT_LAYERS);
        // A missing normal array is survivable — albedo alone still helps.
      }
      if (normalTex && normalTex.ready && !(await normalTex.ready)) { _freeTexture(normalTex); normalTex = null; }
      if (generation !== _loadGeneration) {
        _discardLoad(albedo, normal, albedoTex, normalTex);
        return false;
      }
    } catch (e) {
      _discardLoad(albedo, normal, albedoTex, normalTex);
      if (generation === _loadGeneration) {
        _err = (e && e.message) || "decode-failed";
        _tier = "off";
      }
      return false;
    }
    _releaseStrip(albedo); _releaseStrip(normal);
    if (generation !== _loadGeneration) {
      _freeTexture(albedoTex); _freeTexture(normalTex);
      return false;
    }

    _gfx.setMaterialMaps({ albedo: albedoTex, normal: normalTex, scales: scales });
    _uploaded = true;
    _tier = want;
    _err = null;
    let n = 0;
    for (let i = 0; i < present.length; i++) if (present[i]) n++;
    Log.info("assets", "pack loaded layers=" + n);
    return true;
  }

  // Adopt material layers built in the BROWSER rather than fetched from a pack.
  // `albedoImgs`/`normalImgs` are sparse arrays indexed by MAT id holding
  // anything createTextureArray accepts (ImageBitmap / canvas / ImageData).
  //
  // This exists for assets/pack/webbake.js, the in-browser baker: Poly Haven's
  // API and CDN both allow cross-origin canvas reads, so a browser can pull real
  // CC0 scans, composite them and preview them live — which is the only route to
  // real materials for anyone without a shell. Returns the new state(); never
  // throws, and a failure leaves the previous arrays untouched.
  function adopt(size, albedoImgs, normalImgs, scales) {
    if (!supported() || !size || !albedoImgs) { _err = "adopt-unsupported"; return state(); }
    // A browser bake is a new owner, even if its upload fails: an older pack
    // load must not finish later and silently replace the requested result.
    _loadGeneration++;
    for (const cancel of _requests) cancel();
    _loadPromise = null;
    let a = null, n = null;
    try {
      a = _gfx.createTextureArray(size, albedoImgs, MAT_LAYERS);
      if (!a) throw new Error("albedo-upload");
      if (normalImgs) n = _gfx.createTextureArray(size, normalImgs, MAT_LAYERS);
    } catch (e) {
      if (a && _gfx.freeTexture) _gfx.freeTexture(a);
      if (n && _gfx.freeTexture) _gfx.freeTexture(n);
      _err = (e && e.message) || "adopt-failed";
      return state();
    }
    const sc = new Float32Array(MAT_LAYERS);
    for (let i = 0; i < MAT_LAYERS; i++) sc[i] = scales && scales[i] > 0 ? scales[i] : 0;
    _gfx.setMaterialMaps({ albedo: a, normal: n, scales: sc });
    _uploaded = true; _tier = "browser-bake"; _err = null;
    return state();
  }

  function unload() {
    _loadGeneration++;
    for (const cancel of _requests) cancel();
    _retried = true;   // an explicit off (__apex.assetLoad(false)) is never undone behind its back
    if (_gfx && _gfx.setMaterialMaps) _gfx.setMaterialMaps(null);
    // Drop all pack-owned CPU state as well as the GPU maps. In particular,
    // model() promises can otherwise retain decoded Float32Arrays across a
    // pack switch, and a late manifest response can make the old pack visible
    // again after this explicit unload.
    _manifest = null;
    _manifestPromise = null;
    _modelsPromise = null;
    for (const id of Object.keys(_models)) delete _models[id];
    for (const id of Object.keys(_modelPromises)) delete _modelPromises[id];
    _bytes = 0;
    _uploaded = false;
    _tier = "off";
    _loadPromise = null;
  }

  // ── baked models ───────────────────────────────────────────────────────────

  // Three on-disk layouts. v1/v2 are written by tools/gen/assets.mjs writeAX26();
  // v3 (trees) is written by tools/lib/pack-assets.cjs writeAX26v3():
  //
  //   v1  pos/nrm/col f32x3, mat f32, idx u32       — 40 B a vertex + 4 B an index
  //   v2  pos f32x3, nrm i16x3, col u8x3, mat u8,
  //       idx u16                                    — 22 B a vertex + 2 B an index
  //   v3  v2 body + trailing u8 sway (w×255)         — 23 B a vertex + 2 B an index
  //       decoded as mat = id + (sway/255)×SWAY_FRAC  (FOLIAGE wind; nature.js)
  //
  // v2 is what the shipped pack uses: the 36 baked models went from 2.95 MB to
  // 1.60 MB (each circuit's own set is fetched before its build: modelsReady
  // in js/core/lazy-bundles.js ensureScenery). The quantisation is chosen against what the models actually
  // contain, not against the format's limits — measured over the whole pack,
  // colours live in [0.1, 1] and are palette-derived so a byte is within half a
  // display level; normals are unit, so a signed short is 0.001° off; material
  // ids are whole numbers under 15; and the largest model is 6816 vertices, an
  // order of magnitude under what a u16 index can address.
  //
  // v1 is still READ, and the writer still falls back to it for anything that
  // does not fit (an emissive colour past 1.0, a non-integer or >255 material,
  // more than 65535 vertices) — an imported CC0 pack is not bound by what the
  // procedural catalogue happens to contain. All three decode to the same
  // {pos,nrm,col,mat,idx} Float32Arrays, so nothing downstream can tell.
  //
  // v2/v3 COPY where v1 returned views onto the fetched buffer. That is the
  // trade: the 1.35 MB saving is on the wire and the decoded arrays are the
  // same size either way, since the consumers need float32. pos and idx are
  // copied too (.slice()): a view would pin the WHOLE fetched buffer, quantised
  // bytes included, for as long as the model stays resident (#3110 F5).
  // Keep in lockstep with TrackGeom.SWAY_FRAC (js/track/core/geom.js).
  const SWAY_FRAC = 0.45;
  function _parseModel(buf) {
    const dv = new DataView(buf);
    if (dv.byteLength < 20) return null;
    // "AX26" as four bytes, checked individually so endianness cannot bite.
    if (dv.getUint8(0) !== 0x41 || dv.getUint8(1) !== 0x58 ||
        dv.getUint8(2) !== 0x32 || dv.getUint8(3) !== 0x36) return null;
    const ver = dv.getUint32(4, true);
    if (ver !== 1 && ver !== 2 && ver !== 3) return null;
    const nv = dv.getUint32(8, true), ni = dv.getUint32(12, true);
    if (!nv || !ni) return null;
    let o = 20;
    if (ver === 1) {
      const need = o + nv * 3 * 4 * 3 + nv * 4 + ni * 4;
      if (dv.byteLength < need) return null;
      const pos = new Float32Array(buf, o, nv * 3); o += nv * 12;
      const nrm = new Float32Array(buf, o, nv * 3); o += nv * 12;
      const col = new Float32Array(buf, o, nv * 3); o += nv * 12;
      const mat = new Float32Array(buf, o, nv);     o += nv * 4;
      const idx = new Uint32Array(buf, o, ni);
      return { pos, nrm, col, mat, idx };
    }
    const need = o + nv * 12 + nv * 6 + nv * 3 + nv + ni * 2 + (ver === 3 ? nv : 0);
    if (dv.byteLength < need) return null;
    const pos = new Float32Array(buf, o, nv * 3).slice(); o += nv * 12;
    const qn = new Int16Array(buf, o, nv * 3);     o += nv * 6;
    const qc = new Uint8Array(buf, o, nv * 3);     o += nv * 3;
    const qm = new Uint8Array(buf, o, nv);         o += nv;
    const idx = new Uint16Array(buf, o, ni).slice(); o += ni * 2;
    const nrm = new Float32Array(nv * 3), col = new Float32Array(nv * 3);
    const mat = new Float32Array(nv);
    for (let i = 0; i < nv * 3; i++) { nrm[i] = qn[i] / 32767; col[i] = qc[i] / 255; }
    if (ver === 3) {
      const sway = new Uint8Array(buf, o, nv);
      for (let i = 0; i < nv; i++) mat[i] = qm[i] + (sway[i] / 255) * SWAY_FRAC;
    } else {
      for (let i = 0; i < nv; i++) mat[i] = qm[i];
    }
    return { pos, nrm, col, mat, idx };
  }

  // One admission lane for ALL model callers. Fetch/body reads stay parallel;
  // only synchronous parses are serialized across real browser task boundaries.
  // Keep the tail fulfilled so a failed decode cannot strand later jobs.
  let _modelDecodeTail = Promise.resolve();
  function _decodeModel(buf, generation) {
    const job = _modelDecodeTail.then(async () => {
      if (generation !== _loadGeneration) return null;
      await _yieldDecode();
      if (generation !== _loadGeneration) return null;
      const parsed = _parseModel(buf);
      return generation === _loadGeneration ? parsed : null;
    });
    // The admission tail must never retain the last parsed model after unload.
    _modelDecodeTail = job.then(() => null, () => null);
    return job;
  }

  // The manifest is network-first, so a return visit waited out that revalidation
  // before any model byte started. The last pack's file+md5 is content-addressed:
  // sw.js answers `?h=` cache-first, and a rebake changes the md5. Remember it
  // and start those fetches beside the manifest; a mismatch aborts the guess.
  let _packIndex;
  function packIndex() {
    if (_packIndex !== undefined) return _packIndex;
    _packIndex = null;
    try {
      const j = JSON.parse(localStorage.getItem("apex26.packIndex") || "null");
      if (j && j.models && typeof j.models === "object") _packIndex = j;
    } catch (e) { /* no stored index: models wait for the manifest */ }
    return _packIndex;
  }
  function rememberPack(m) {
    if (!m) return;
    const models = {}, live = m.models || {};
    for (const id in live) {
      const rec = live[id];
      if (!rec || typeof rec.file !== "string" || !/^[0-9a-f]{32}$/.test(rec.md5 || "")) continue;
      models[id] = { file: rec.file, md5: rec.md5 };
    }
    _packIndex = { models };
    try { localStorage.setItem("apex26.packIndex", JSON.stringify(_packIndex)); }
    catch (e) { /* quota or private mode: this visit still has the manifest */ }
  }
  function model(id) {
    if (id in _models) return Promise.resolve(_models[id]);
    if (_modelPromises[id]) return _modelPromises[id];
    const generation = _loadGeneration;
    const hinted = packIndex();
    const guess = hinted && hinted.models && hinted.models[id];
    let early = null;
    if (guess && guess.file) {
      early = _request(_packUrl(guess.file, guess.md5), "arrayBuffer");
      early.catch(() => {}); // a later cancel or a lost race must not reject unhandled
      early.file = guess.file; early.md5 = guess.md5;
    }
    const promise = (async () => {
      try {
        const m = await manifest();
        if (generation !== _loadGeneration) { if (early) early.cancel(); return null; }
        const rec = m && m.models && m.models[id];
        if (!rec || !rec.file) { if (early) early.cancel(); if (m) _models[id] = null; return null; }
        let body = null;
        if (early && early.file === rec.file && early.md5 === rec.md5) {
          try { body = await early; } catch (e) { body = null; }
        } else if (early) early.cancel();
        if (!body) body = await _request(_packUrl(rec.file, rec.md5), "arrayBuffer");
        if (generation !== _loadGeneration) return null;
        const parsed = await _decodeModel(body, generation);
        if (parsed && generation === _loadGeneration) _models[id] = parsed;
        return parsed;
      } catch (_) {
        return null;
      } finally {
        if (_modelPromises[id] === promise) delete _modelPromises[id];
      }
    })();
    _modelPromises[id] = promise;
    return promise;
  }

  // Ids of every baked model in the pack (empty without a pack).
  function models() {
    return _manifest && _manifest.models ? Object.keys(_manifest.models) : [];
  }

  function modelSync(id) { return _models[id] || null; }

  // Decoded models handed over by another copy of this module (the page posts the
  // circuit's set to the build worker, #7885 member 4): the worker's model() then
  // answers them resident and fetches only what the page did not hold. A resident
  // model is never replaced; a malformed record is skipped and fetched as before.
  function seedModels(map) {
    for (const id in map || {}) {
      const r = map[id];
      if (!_models[id] && r && ArrayBuffer.isView(r.pos) && ArrayBuffer.isView(r.idx)) _models[id] = r;
    }
  }

  // Ids of pack models a scenery closure's SOURCE names as a quoted literal
  // ("kenney_ind_building-a"). Every bakedModel caller spells its ids that way
  // (the circuit files are data, served unminified), so scanning the closure's
  // own text is the per-circuit model list without a generated table to drift.
  // Over-inclusion only costs a fetch; a computed id would be missed and keep
  // its procedural fallback.
  function _idsNamedIn(m, src) {
    const out = [];
    if (!m || !m.models || !src) return out;
    const seen = Object.create(null);
    const re = /["'`]([^"'`\s\\]+)["'`]/g;
    let r;
    while ((r = re.exec(src)) !== null) {
      const id = r[1];
      if (!seen[id] && Object.prototype.hasOwnProperty.call(m.models, id)) { seen[id] = 1; out.push(id); }
    }
    return out;
  }

  // The same ids, synchronously, from the manifest already loaded (empty before
  // it lands): which of a circuit's models a build would stamp, compared BY ID
  // between the page and the build worker (js/track/build-client.js).
  function modelIds(src) { return _idsNamedIn(_manifest, src ? String(src) : ""); }

  // Fetch the models one scenery closure needs (src = its source text).
  // Resolves to how many of them are resident. No pack, or a closure that names
  // no model, resolves 0 without a model fetch.
  async function loadModelsFor(src) {
    if (!src) return 0;
    const generation = _loadGeneration;
    const text = String(src);
    // Start the remembered models now. manifest() is still in flight on a
    // return visit; model() reconciles each id when the fresh manifest lands.
    if (_manifest === null) {
      const hinted = _idsNamedIn(packIndex(), text);
      for (let i = 0; i < hinted.length; i++) model(hinted[i]);
    }
    const m = await manifest();
    if (generation !== _loadGeneration) return 0;
    const ids = _idsNamedIn(m, text);
    if (!ids.length) return 0;
    // Fetch in parallel (shared model() memos). The shared decode lane in
    // model() supplies task boundaries before synchronous model parses.
    const pending = ids.map((id) => model(id));
    let n = 0;
    for (let i = 0; i < pending.length; i++) {
      if (await pending[i]) n++;
    }
    return generation === _loadGeneration ? n : 0;
  }

  // Prefetch EVERY model in the pack. Resolves to the number now resident.
  // The game no longer calls this (a build loads its own circuit's set through
  // modelsReady(ms, src)); tools/shot/* still do, to frame any baked model.
  // Memoised while pending: a failed transfer must allow a later run to retry.
  let _modelsPromise = null;
  function loadModels() {
    if (_modelsPromise) return _modelsPromise;
    const generation = _loadGeneration;
    const work = (async () => {
      const m = await manifest();
      if (generation !== _loadGeneration || !m || !m.models) return 0;
      await Promise.all(Object.keys(m.models).map((id) => model(id)));
      if (generation !== _loadGeneration) return 0;
      return Object.keys(_models).reduce((n, k) => n + (_models[k] ? 1 : 0), 0);
    })();
    const tracked = work.finally(() => { if (_modelsPromise === tracked) _modelsPromise = null; });
    _modelsPromise = tracked;
    return _modelsPromise;
  }

  // "The pack has landed, or we stopped waiting for it": the promise a track
  // build awaits before it places props. Prop placement is SYNCHRONOUS (the
  // circuit's scenery() callback calls bakedModel, which reads modelSync), so
  // until 2026-10-01 a build that ran before loadModels() settled got the box
  // fallback for every baked model, for the whole session — a service-worker
  // boot or a deep link reached the first build in well under the fetch time.
  // Never rejects; a missing or failing pack resolves 0 at once, a hanging
  // fetch resolves at the timeout so an offline boot still builds the track.
  // With `src` (a scenery closure's source text, see loadModelsFor) it waits on
  // only the models that closure names: 29 of 77 across five circuits, none
  // for the rest, which resolve at once. Without it, the whole pack.
  function modelsReady(timeoutMs, src) {
    if (src !== undefined && !src) return Promise.resolve(0);
    const run = (src !== undefined ? loadModelsFor(src) : loadModels()).catch(() => 0);
    const ms = timeoutMs > 0 ? timeoutMs : 4000;
    let timer = null;
    const late = new Promise((resolve) => { timer = setTimeout(() => resolve(-1), ms); });
    return Promise.race([run, late]).then((n) => { clearTimeout(timer); return n; });
  }

  // ── baked environment (HDRI-derived ambient) ───────────────────────────────

  // Returns {ambientSky, ambientGround, skyZenith?, skyHorizon?} for a
  // "<track>|<tod>" key, falling back to "*|<tod>" then null. These are values
  // applyRaceSettings already consumes, so an HDRI bake needs no shader change
  // at all — it just replaces hand-picked hemisphere colours with measured ones.
  function env(trackId, tod) {
    const m = _manifest;
    if (!m || !m.env) return null;
    return m.env[trackId + "|" + tod] || m.env["*|" + tod] || null;
  }

  // ── introspection ──────────────────────────────────────────────────────────

  function state() {
    const gs = (_gfx && _gfx.materialMapState) ? _gfx.materialMapState() : null;
    return {
      supported: supported(),
      pack: !!_manifest,
      uploaded: _uploaded,
      tier: _tier,
      layers: gs ? gs.layers : 0,
      normal: gs ? gs.normal : false,
      scales: gs ? gs.scales : null,
      bytes: _bytes,
      models: models().length,
      error: _err,
    };
  }

  // One home for the pack rules every backend repeats (pin: scale [0,-1,"3",NaN] -> [0,0,3,0]).
  const matScale = (v) => (+v > 0 ? +v : 0), mipCount = (n) => Math.floor(Math.log2(n)) + 1;

  function credits() {
    return (_manifest && _manifest.credits) ? _manifest.credits.slice() : [];
  }

  return { init, supported, manifest, load, retry, pickTier, nextTierDown, followQuality, unload, adopt, state, readLayerBytes, readLayerBytesAsync, _classifyLayers,
           model, modelSync, seedModels, models, modelIds, loadModels, loadModelsFor, modelsReady, env, credits, MAT_LAYERS, matScale, mipCount };
})();

// No-build global export.
if (typeof window !== "undefined") window.Assets = Assets;
