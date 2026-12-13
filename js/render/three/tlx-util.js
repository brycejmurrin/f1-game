/* Apex 26 — TLXUtil: module-level helpers carved out of tlx.js (#6821, #6607 row 8): pumpAnimation (three's rAF
 * pump), texStandIn (the 1x1 canvas a released texture source is swapped for) and readGlCapture (async PBO readback),
 * plus the release funnel releaseObject / dropRenderObject / safeDispose (#7334).
 * Behaviour-neutral: bodies are verbatim. Loads before tlx.js (DEFERRED.three + DEFERRED_EDGES). */
"use strict";

const TLXUtil = (function () {
  // THE RELEASE FUNNEL (#7334). three frees a RenderObject (its uniform buffers, bind groups and the geometry it
  // pins) only when the OBJECT or the MATERIAL dispatches "dispose"; a geometry's own dispose() does not (GPUMEM-HUNT
  // G1, tests/unit/tlx-gpumem-leak.test.mjs). THREE.InstancedMesh has a dispose() that dispatches it; a plain Mesh has
  // none, so it gets the Object3D event. Every TLX release goes through these two helpers (the guard is
  // tests/unit/tlx-release-funnel.test.mjs): a throw is expected when the object never drew (no render object yet) or
  // the device is already tearing down.
  function releaseObject(m) {
    if (!m) return;
    try {
      if (m.isInstancedMesh && typeof m.dispose === "function") m.dispose();
      else if (typeof m.dispatchEvent === "function") m.dispatchEvent({ type: "dispose" });
    } catch (_) { /* no render object yet, or the renderer is already tearing down */ }
  }
  // Drop only the renderer's cached RenderObject: the "dispose" event, never InstancedMesh.dispose() (three r187's
  // also frees instanceMatrix / instanceColor, which a pooled or still-live object keeps using). For the pooled
  // wrappers and the ownership purge, whose object outlives the release; also a geometry's own "dispose" event.
  function dropRenderObject(o) {
    if (!o || typeof o.dispatchEvent !== "function") return;
    try { o.dispatchEvent({ type: "dispose" }); } catch (_) { /* no render object yet, or a stale one only */ }
  }
  // Dispose each resource in its own try: a throwing first resource must not skip the rest (tsl-aa's TAA leaked its
  // second target that way). Skips null/undefined and anything without a dispose().
  /** @param {...any} xs */
  function safeDispose(...xs) {
    for (let i = 0; i < xs.length; i++) {
      const x = xs[i];
      if (!x || typeof x.dispose !== "function") continue;
      try { x.dispose(); } catch (_) { /* device dying or already gone: release the rest regardless */ }
    }
  }
  // three r186 Renderer.init() starts its own window rAF loop (Animation: info.reset, nodeFrame.update ->
  // frameId, inspector) that ticks every vsync beside the game loop: 2.04 rAF callbacks per drawn frame on
  // TLX vs 1.04 on GLX (gpu-census 39071040057), 0.12 ms each on the phone-shaped VM probe. TLX never sets
  // an animation loop, so its context becomes a pump that begin() drains: frameId still advances once per
  // DRAWN frame (FRAME-type nodes such as post passes key on it), an idle canvas runs no three callback,
  // and XRManager's session swap still restores it (it saves getContext() and puts it back on end).
  function pumpAnimation(r) {
    const anim = r && r._animation;
    if (!anim || typeof anim.setContext !== "function" || typeof anim.stop !== "function" || typeof anim.start !== "function") return null;
    const pump = { cb: null };
    pump.requestAnimationFrame = (cb) => { pump.cb = cb; return 1; };
    pump.cancelAnimationFrame = () => { pump.cb = null; };
    pump.drain = () => { const cb = pump.cb; if (cb) { pump.cb = null; cb(typeof performance !== "undefined" ? performance.now() : 0); } };
    anim.stop(); anim.setContext(pump); anim.start();   // start() ticks once now and parks the next tick in the pump
    return pump;
  }
  // RELEASE A createTexture() SOURCE AFTER UPLOAD. three keeps texture.image
  // for the texture's life and Texture.dispose() frees only the GPU copy
  // (https://threejs.org/docs/#api/en/textures/Texture.dispose,
  // mrdoob/three.js#23953), so every cached livery atlas pinned its 1024x1280
  // canvas — ~5 MB each, 48 cached plus the decal-material cache: 130-250 MB.
  // three r186 re-reads .image only when .version moves (Textures.updateTexture
  // returns early on initialized && same version), so after the upload the
  // image can be swapped for a 1x1 stand-in: a stray re-upload (e.g. a texture
  // drawn after its dispose) then yields a blank decal, not a TypeError from a
  // detached source. The image setter does not bump the version. ImageBitmap
  // sources are left alone: three's flipY uniform tests `image instanceof
  // ImageBitmap`, so swapping one would flip the texture.
  let _texStandIn = null;
  function texStandIn() {
    if (!_texStandIn && typeof document !== "undefined" && document.createElement) {
      _texStandIn = document.createElement("canvas");
      _texStandIn.width = _texStandIn.height = 1;
    }
    return _texStandIn;
  }
  // Capture the unpreserved backbuffer NOW, but wait asynchronously for its bytes.
  // A timer around client-memory readPixels still blocked Photo for 100 s on
  // software GL. PBO + fence polling moves GPU waiting out of that call;
  // the final client copy can still pay driver/command-stream overhead.
  // https://developer.mozilla.org/en-US/docs/Web/API/WebGL_API/WebGL_best_practices#use_non-blocking_async_data_readback
  const _captureReads = new WeakSet();
  async function readGlCapture(gl, w, h) {
    if (!(w > 0 && h > 0)) throw new Error("no frame size");
    if (_captureReads.has(gl)) throw new Error("capture already in progress");
    _captureReads.add(gl);
    let pbo = null, sync = null;
    try {
      const bytes = w * h * 4;
      pbo = gl.createBuffer();
      if (!pbo) throw new Error("capture buffer unavailable");
      const binding = gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING);
      const names = [gl.PACK_ALIGNMENT, gl.PACK_ROW_LENGTH, gl.PACK_SKIP_PIXELS, gl.PACK_SKIP_ROWS];
      const pack = names.map((n) => gl.getParameter(n));
      try {
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo);
        gl.bufferData(gl.PIXEL_PACK_BUFFER, bytes, gl.STREAM_READ);
        if (gl.getBufferParameter(gl.PIXEL_PACK_BUFFER, gl.BUFFER_SIZE) !== bytes)
          throw new Error("capture buffer allocation failed");
        for (let i = 0; i < names.length; i++) gl.pixelStorei(names[i], i === 0 ? 4 : 0);
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, 0);
        sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        if (!sync) throw new Error("capture fence unavailable");
        gl.flush();
      } finally {
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, binding);
        for (let i = 0; i < names.length; i++) gl.pixelStorei(names[i], pack[i]);
      }
      await new Promise((resolve, reject) => {
        // A valid full-resolution software frame exceeded 20 s; keep waiting
        // asynchronously instead of forcing Photo's synchronous canvas fallback.
        const deadline = performance.now() + 120000;
        const poll = () => {
          try {
            if (gl.isContextLost()) throw new Error("capture context lost");
            const status = gl.clientWaitSync(sync, 0, 0);
            if (status === gl.ALREADY_SIGNALED || status === gl.CONDITION_SATISFIED) { resolve(); return; }
            if (status === gl.WAIT_FAILED) throw new Error("capture fence failed");
            if (performance.now() >= deadline) throw new Error("capture timed out");
            setTimeout(poll, 10);
          } catch (e) { reject(e); }
        };
        setTimeout(poll, 0);
      });
      const data = new Uint8ClampedArray(bytes);
      // Rendering may have changed this binding while the fence was pending.
      const bindingNow = gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING);
      try {
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo);
        gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, data);
        if (gl.isContextLost()) throw new Error("capture context lost");
      } finally { gl.bindBuffer(gl.PIXEL_PACK_BUFFER, bindingNow); }
      const stride = w * 4, row = new Uint8ClampedArray(stride);
      for (let y = 0; y < Math.floor(h / 2); y++) {
        const a = y * stride, b = (h - 1 - y) * stride;
        row.set(data.subarray(a, a + stride)); data.copyWithin(a, b, b + stride); data.set(row, b);
      }
      return { width: w, height: h, data };
    } finally {
      try { if (sync) gl.deleteSync(sync); } catch (_) { /* context lost */ }
      try { if (pbo) gl.deleteBuffer(pbo); } catch (_) { /* context lost */ }
      _captureReads.delete(gl);
    }
  }

  // apex26.tlxTagDiscard (A-P2W / A-P2), the ONE reader (#7926): only "0" keeps the stores. create() reads it once and
  // hands it to the post chain and the shadow system (ctx.tagDiscard), so the two cannot disagree mid-session.
  function tagDiscardOn() {
    try { return localStorage.getItem("apex26.tlxTagDiscard") !== "0"; } catch (_) { return true; }
  }

  // apex26.tlx* localStorage latches (#6607 row 6, #7151). storageGet is the only direct getItem reader for TLX pins
  // except tagDiscardOn above. Polarity table (key suffix → default when missing/unreadable → stored string):
  //   onUnless0     ON        only "0" turns OFF (tlxRoadSplit, tlxSkyCache, tlxPack, tlxCsmCars, …)
  //   offUnless1    OFF       only "1" turns ON (tlxForceBatches, tlxShadowOff, tlxChunkRelease, tlxAgx, …)
  //   triBool       null      "1" true, "0" false, else default null (tlxWarmPlus, tlxDrawWarm)
  //   raw           null      storageGet returns the string or null (tlxForceGL)
  // Structured (dedicated parsers below — not onUnless0/offUnless1):
  //   tlxForceHw          comma tokens; "all"/"1" = every part
  //   tlxWebKitGL         "<ms>|<webkit build>|<reason>" freshness latch (webkitGlLatchActive)
  //   tlxChunkMerge       integer 1–4 in chunkPrepareConfig; onUnless0 boolean elsewhere in tlx.js
  //   tlxScene11          "0" force RGBA16F, "1" force rg11b10 when renderable, else phone default
  //   tlxLampStatic       "0"/"1" force off/on; else AUTO (on true until env vetoes)
  //   tlxMirMips          non-negative integer cap; "" / missing → default cap 3, unpinned
  //   tlxSkyCache512      raw string; callers default empty / 768
  //   tlxCsmDither        "0" → 0, else CSM.DITHER constant at read site
  //   tlxMaterialDetail   "8" only when requested detail is 4 (tlx.js)
  function storageGet(key) {
    try { return localStorage.getItem(key); } catch (_) { return null; }
  }
  function latchOn(key) { return storageGet(key) !== "0"; }
  function latchUnless1(key) { return storageGet(key) === "1"; }
  function latchTri(key) {
    const v = storageGet(key);
    if (v === "1") return true;
    if (v === "0") return false;
    return null;
  }
  function parseForceHw() {
    const raw = storageGet("apex26.tlxForceHw") || "";
    const set = new Set(String(raw).split(",").map((p) => p.trim()).filter(Boolean));
    const all = set.has("1") || set.has("all");
    return { on: all || set.size > 0, has: (part) => all || set.has(part), named: (part) => set.has(part) };
  }
  function webkitGlLatchActive(webkitKey, maxAgeMs) {
    const m = /^(\d+)\|([^|]*)\|/.exec(storageGet("apex26.tlxWebKitGL") || "");
    return !!m && Date.now() - +m[1] < maxAgeMs && m[2] === webkitKey;
  }
  function parseChunkMergeLevels(fallback) {
    const v = storageGet("apex26.tlxChunkMerge");
    if (v == null) return fallback;
    const n = +v;
    if (n >= 1 && n <= 4) return n | 0;
    return fallback;
  }
  function parseMirMips(defaultCap) {
    let mipCap = defaultCap, mipPinned = false;
    const v = storageGet("apex26.tlxMirMips");
    if (v !== null && v !== "" && +v >= 0) { mipCap = Math.floor(+v); mipPinned = true; }
    return { mipCap, mipPinned };
  }
  function parseLampStatic() {
    const v = storageGet("apex26.tlxLampStatic");
    if (v === "0" || v === "1") return { on: v === "1", forced: true };
    return { on: true, forced: false };
  }
  function parseScene11(r11Blendable, isMobile) {
    let scene11 = r11Blendable && !!isMobile;
    const k = storageGet("apex26.tlxScene11");
    if (k === "0") scene11 = false;
    else if (k === "1") scene11 = r11Blendable;
    return scene11;
  }
  function parseCsmDither(fallback) {
    return storageGet("apex26.tlxCsmDither") === "0" ? 0 : fallback;
  }

  // THE GfxQuality GATE (#10700): one read of GfxQuality.feature(name) for the tsl-* factories. False when GfxQuality
  // is absent, has no feature(), or throws. opt.strict keeps a site's `=== true` truth test (else truthy, `!!`);
  // opt.arg is passed as feature()'s second argument only when given (tsl-gi's feature(n, true)).
  /** @param {string} name @param {{ strict?: boolean, arg?: any }} [opt] */
  function gfxFeature(name, opt) {
    try {
      if (typeof GfxQuality === "undefined" || !GfxQuality || typeof GfxQuality.feature !== "function") return false;
      const v = opt && opt.arg !== undefined ? GfxQuality.feature(name, opt.arg) : GfxQuality.feature(name);
      return opt && opt.strict ? v === true : !!v;
    } catch (_) { return false; }
  }
  // THE GfxQuality OPTION read (#11764): GfxQuality.option(name, preset) when the module and option() exist, else the
  // preset unchanged. No catch: a throw reaches the caller, as at the inline copies it replaces.
  /** @param {string} name @param {any} preset */
  function gfxOption(name, preset) {
    return typeof GfxQuality !== "undefined" && GfxQuality.option ? GfxQuality.option(name, preset) : preset;
  }

  // THE ONE SPELLING of "three is on its WebGPU backend" (#7926, #11765): of a backend, or of a renderer's backend.
  // False for a WebGL2 backend, a null backend and a null renderer.
  function isWebGPUBackend(be) { return !!(be && be.isWebGPUBackend); }
  function isWebGPU(r) { return isWebGPUBackend(r && r.backend); }

  // r187 reads its packed CPU mirror synchronously and already combines
  // touching ranges. The lab also bridges small gaps in NodeUniformsGroup,
  // whose unchanged bytes remain valid in the same packed mirror.
  function installUboRangeMerge(backend, revision) {
    const utils = backend?.bindingUtils, upload = utils?.updateBinding;
    if (String(revision) !== "187" || !isWebGPUBackend(backend) || typeof upload !== "function") return false;
    if (upload.__tlxUboRangeMerge) return true;
    const gapLimit = 16 / Float32Array.BYTES_PER_ELEMENT;

    function updateBinding(binding) {
      if (!binding?.isNodeUniformsGroup) return upload.apply(this, arguments);
      const ranges = binding.updateRanges;
      if (!Array.isArray(ranges) || ranges.length < 2 || ranges !== binding._updateRanges) return upload.apply(this, arguments);
      const mirror = binding.buffer;
      if (!(mirror instanceof Float32Array)) return upload.apply(this, arguments);

      let end = 0, hasSmallGap = false;
      for (let i = 0; i < ranges.length; i++) {
        const range = ranges[i];
        if (!range || !Number.isSafeInteger(range.start) || !Number.isSafeInteger(range.count)
            || range.start < end || range.count <= 0 || range.start + range.count > mirror.length) {
          return upload.apply(this, arguments);
        }
        const gap = range.start - end;
        if (i > 0 && gap > 0 && gap <= gapLimit) hasSmallGap = true;
        end = range.start + range.count;
      }
      if (!hasSmallGap || !Object.getOwnPropertyDescriptor(binding, "_updateRanges")?.writable) {
        return upload.apply(this, arguments);
      }

      const merged = [];
      let start = ranges[0].start;
      end = start + ranges[0].count;
      for (let i = 1; i < ranges.length; i++) {
        const range = ranges[i];
        if (range.start - end > gapLimit) {
          merged.push({ start, count: end - start });
          start = range.start;
        }
        end = range.start + range.count;
      }
      merged.push({ start, count: end - start });
      binding._updateRanges = merged;
      try { return upload.apply(this, arguments); }
      finally { binding._updateRanges = ranges; }
    }

    updateBinding.__tlxUboRangeMerge = true;
    utils.updateBinding = updateBinding;
    return true;
  }

  return {
    pumpAnimation, texStandIn, readGlCapture, releaseObject, dropRenderObject, safeDispose, tagDiscardOn, installUboRangeMerge,
    storageGet, latchOn, latchUnless1, latchTri, parseForceHw, webkitGlLatchActive, parseChunkMergeLevels, parseMirMips,
    parseLampStatic, parseScene11, parseCsmDither, gfxFeature, gfxOption, isWebGPU, isWebGPUBackend,
  };
})();

Object.freeze(TLXUtil);
