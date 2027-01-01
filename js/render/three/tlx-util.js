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
  //   offUnless1    OFF       only "1" turns ON (tlxForceBatches, tlxShadowOff, tlxAgx, …)
  //   triBool       null      "1" true, "0" false, else default null (tlxWarmPlus, tlxDrawWarm)
  //   raw           null      storageGet returns the string or null (tlxForceGL)
  // Structured (dedicated parsers below — not onUnless0/offUnless1):
  //   tlxForceHw          comma tokens; "all"/"1" = every part
  //   tlxWebKitGL         "<ms>|<webkit build>|<reason>" freshness latch (webkitGlLatchActive)
  //   tlxChunkMerge       integer 1–4 in chunkPrepareConfig; onUnless0 boolean elsewhere in tlx.js
  //   tlxScene11          "0" force RGBA16F, "1" force rg11b10 when renderable, else phone default
  //   tlxLampStatic       "0"/"1" force off/on; else AUTO (on true until env vetoes)
  //   tlxMirMips          non-negative integer cap; "" / missing → default cap 3, unpinned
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

  // Art-directed bearings in the circuit's XZ space (degrees from +X towards +Z),
  // not meteorological records. Direction, drift heading, relative speed, cloud
  // relief, valley mist, city bias. Last five columns describe the air mass:
  // cloud aspect, vertical development, airborne dust, moisture, night warmth.
  // Warmth is signed to distinguish sodium, cool LED and mixed city light.
  const horizons = {
    abudhabi: [26, 145, 0.73, 0.32, 0.18, 0.95, 1.77, 0.32, 0.74, 0.55, -0.36],
    albert_park: [105, 212, 1.08, 0.54, 0.56, 0.63, 1.38, 0.52, 0.18, 0.74, 0.23],
    anderstorp: [188, 352, 0.87, 0.28, 0.75, 0.24, 1.49, 0.29, 0.06, 0.73, -0.68],
    bahrain: [247, 117, 1.21, 0.28, 0.16, 0.47, 2.17, 0.14, 0.99, 0.22, 0.92],
    baku: [242, 310, 1.43, 0.38, 0.38, 0.95, 1.9, 0.35, 0.46, 0.62, -0.49],
    brands_hatch: [295, 21, 1.06, 0.72, 0.85, 0.30, 1.16, 0.62, 0.08, 0.81, 0.49],
    buddh: [40, 330, 0.83, 0.49, 0.70, 0.41, 1.42, 0.66, 0.88, 0.63, 0.63],
    buenos_aires: [220, 170, 1.14, 0.55, 0.52, 0.59, 1.29, 0.74, 0.28, 0.68, 0.24],
    catalunya: [81, 227, 1.06, 0.54, 0.36, 0.45, 1.54, 0.43, 0.41, 0.49, 0.59],
    cota: [230, 17, 1.28, 0.92, 0.29, 0.44, 0.87, 0.89, 0.47, 0.53, 0.67],
    dijon: [99, 340, 1.17, 0.46, 0.65, 0.27, 1.27, 0.56, 0.23, 0.58, 0.37],
    donington: [46, 211, 1.28, 0.58, 0.78, 0.36, 1.52, 0.57, 0.12, 0.77, -0.24],
    estoril: [175, 23, 1.47, 0.39, 0.59, 0.45, 1.85, 0.44, 0.24, 0.71, -0.67],
    fuji: [317, 67, 0.78, 0.64, 0.98, 0.23, 0.81, 0.82, 0.07, 0.94, -0.79],
    hockenheim: [290, 185, 0.83, 0.52, 0.79, 0.46, 1.14, 0.55, 0.16, 0.71, 0.32],
    hungaroring: [64, 123, 0.96, 0.48, 0.61, 0.42, 1.3, 0.53, 0.36, 0.5, 0.72],
    imola: [240, 202, 0.81, 0.58, 0.80, 0.39, 1.04, 0.65, 0.28, 0.79, 0.77],
    indianapolis: [168, 23, 1.19, 0.38, 0.47, 0.71, 1.66, 0.61, 0.21, 0.55, -0.38],
    interlagos: [125, 258, 1.16, 0.88, 0.69, 0.94, 0.73, 0.94, 0.19, 0.86, 0.31],
    istanbul: [268, 96, 1.25, 0.58, 0.52, 0.50, 1.46, 0.5, 0.42, 0.67, -0.13],
    jacarepagua: [300, 142, 0.89, 0.85, 0.76, 0.62, 0.79, 0.95, 0.19, 0.91, 0.74],
    jeddah: [185, 315, 1.36, 0.36, 0.42, 0.98, 1.91, 0.36, 0.8, 0.7, -0.69],
    jerez: [32, 167, 1.11, 0.45, 0.34, 0.41, 1.72, 0.41, 0.64, 0.41, 0.78],
    korea: [105, 63, 0.81, 0.59, 0.92, 0.41, 1.33, 0.56, 0.22, 0.91, -0.53],
    kyalami: [322, 232, 1.09, 0.91, 0.28, 0.39, 0.82, 0.92, 0.5, 0.38, 0.62],
    madrid: [222, 19, 0.91, 0.39, 0.32, 0.84, 1.62, 0.33, 0.71, 0.3, 0.88],
    magny_cours: [136, 312, 1.12, 0.56, 0.61, 0.32, 1.21, 0.64, 0.17, 0.64, 0.55],
    mexico: [274, 152, 0.77, 0.73, 0.69, 0.88, 0.9, 0.85, 0.61, 0.49, 0.45],
    miami: [47, 246, 1.13, 0.96, 0.53, 0.98, 0.77, 0.93, 0.11, 0.9, -0.53],
    monaco: [202, 81, 0.66, 0.40, 0.44, 1.00, 1.26, 0.57, 0.23, 0.66, 0.95],
    mont_tremblant: [304, 74, 0.74, 0.70, 0.95, 0.24, 0.89, 0.79, 0.06, 0.87, -0.34],
    montreal: [164, 238, 1.19, 0.62, 0.60, 0.84, 1.15, 0.73, 0.18, 0.75, -0.62],
    monza: [254, 32, 0.66, 0.43, 0.91, 0.40, 1.39, 0.5, 0.32, 0.82, 0.64],
    mosport: [84, 222, 1.21, 0.70, 0.76, 0.25, 1.18, 0.68, 0.09, 0.71, -0.37],
    mugello: [212, 91, 0.81, 0.66, 0.79, 0.22, 0.94, 0.72, 0.28, 0.69, 0.68],
    nurburgring: [11, 191, 1.13, 0.68, 1.00, 0.28, 0.98, 0.71, 0.08, 0.9, -0.73],
    okayama: [158, 105, 0.64, 0.45, 0.87, 0.26, 0.83, 0.78, 0.17, 0.81, 0.33],
    paul_ricard: [148, 127, 1.61, 0.29, 0.27, 0.43, 2.03, 0.21, 0.47, 0.38, -0.29],
    portimao: [247, 358, 1.38, 0.63, 0.47, 0.26, 1.65, 0.47, 0.49, 0.57, 0.51],
    qatar: [333, 100, 1.06, 0.24, 0.21, 0.62, 2.08, 0.24, 0.91, 0.36, -0.23],
    redbull: [140, 213, 0.73, 0.82, 0.93, 0.31, 0.76, 0.86, 0.11, 0.84, 0.24],
    sepang: [58, 195, 1.26, 1.00, 0.88, 0.38, 0.56, 1.0, 0.05, 0.99, -0.96],
    shanghai: [192, 58, 0.83, 0.37, 0.92, 0.80, 1.47, 0.48, 0.48, 0.89, -0.48],
    silverstone: [66, 210, 1.52, 0.68, 0.53, 0.30, 1.84, 0.46, 0.11, 0.67, -0.37],
    singapore: [311, 181, 1.37, 0.89, 0.74, 1.00, 0.72, 0.91, 0.22, 0.97, 0.69],
    sochi: [212, 279, 0.87, 0.53, 0.80, 0.71, 1.07, 0.83, 0.12, 0.85, -0.36],
    spa: [255, 38, 0.92, 0.72, 1.00, 0.16, 0.93, 0.77, 0.02, 0.96, -0.61],
    suzuka: [112, 234, 1.31, 0.61, 0.64, 0.42, 1.37, 0.72, 0.1, 0.83, 0.28],
    vegas: [260, 166, 0.85, 0.68, 0.12, 1.00, 1.58, 0.59, 0.84, 0.13, -0.93],
    watkins_glen: [19, 161, 0.96, 0.72, 0.87, 0.19, 1.11, 0.7, 0.09, 0.82, 0.18],
    zandvoort: [96, 5, 1.68, 0.41, 0.79, 0.30, 2.12, 0.35, 0.21, 0.86, 0.57],
    zolder: [285, 210, 0.95, 0.55, 0.74, 0.48, 1.17, 0.56, 0.12, 0.77, 0.21],
  };

  // Hue angles for high sky, ground return, low sun and city/valley glow.
  // Art direction, not geographic measurements. Separate bounced light lets
  // adjacent circuits share a weather forecast without sharing a colour wash.
  const lightHues = {
    abudhabi: [209, 36, 312, 185],
    albert_park: [197, 108, 22, 287],
    anderstorp: [216, 135, 329, 177],
    bahrain: [228, 31, 16, 35],
    baku: [196, 51, 11, 244],
    brands_hatch: [199, 98, 33, 46],
    buddh: [234, 44, 2, 8],
    buenos_aires: [218, 82, 343, 45],
    catalunya: [202, 55, 29, 15],
    cota: [221, 29, 355, 298],
    dijon: [227, 76, 23, 32],
    donington: [208, 95, 352, 195],
    estoril: [184, 49, 17, 213],
    fuji: [248, 147, 334, 272],
    hockenheim: [212, 124, 35, 203],
    hungaroring: [217, 68, 6, 29],
    imola: [201, 87, 32, 21],
    indianapolis: [230, 73, 19, 225],
    interlagos: [246, 103, 327, 304],
    istanbul: [207, 58, 354, 239],
    jacarepagua: [187, 127, 27, 342],
    jeddah: [188, 38, 349, 276],
    jerez: [222, 43, 21, 33],
    korea: [192, 100, 333, 260],
    kyalami: [252, 27, 8, 18],
    madrid: [215, 36, 11, 337],
    magny_cours: [232, 86, 26, 199],
    mexico: [249, 48, 351, 321],
    miami: [184, 143, 319, 330],
    monaco: [191, 46, 358, 32],
    mont_tremblant: [237, 112, 12, 186],
    montreal: [204, 122, 336, 216],
    monza: [227, 96, 34, 54],
    mosport: [225, 131, 16, 173],
    mugello: [206, 76, 15, 39],
    nurburgring: [206, 135, 332, 225],
    okayama: [222, 124, 7, 43],
    paul_ricard: [201, 61, 302, 257],
    portimao: [198, 31, 352, 22],
    qatar: [225, 42, 338, 206],
    redbull: [207, 114, 28, 247],
    sepang: [192, 135, 14, 179],
    shanghai: [228, 106, 352, 303],
    silverstone: [219, 92, 345, 210],
    singapore: [254, 164, 12, 25],
    sochi: [204, 154, 323, 290],
    spa: [204, 142, 35, 169],
    suzuka: [238, 98, 345, 8],
    vegas: [267, 28, 311, 325],
    watkins_glen: [221, 67, 5, 31],
    zandvoort: [185, 53, 42, 199],
    zolder: [195, 106, 27, 49],
  };

  // Make three signed linear-light offsets with zero Rec.709 luminance
  // on a neutral input. Limit each channel to keep authored colours stable.
  function pigment(angle) {
    const a = angle * Math.PI / 180;
    const r = Math.cos(a), g = Math.cos(a - 2 * Math.PI / 3), b = Math.cos(a + 2 * Math.PI / 3);
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const scale = Math.max(Math.abs(r - y), Math.abs(g - y), Math.abs(b - y));
    return [(r - y) / scale, (g - y) / scale, (b - y) / scale];
  }

  // Extra return between lamp pools, calibrated from the two corner views.
  const pavementReturn = {
    abudhabi: { dawnDry: 0.014 },
    albert_park: { dawnDry: 0.032 },
    baku: { nightFog: 0.018 },
    brands_hatch: { dawnDry: 0.078 },
    catalunya: { dawnDry: 0.018 },
    cota: { dawnDry: 0.012 },
    dijon: { dawnOvercast: 0.014 },
    indianapolis: { dawnWet: 0.012 },
    jacarepagua: { dawnDry: 0.022, nightWet: 0.024 },
    jeddah: { nightWet: 0.018 },
    madrid: { nightWet: 0.024 },
    mexico: { duskDry: 0.024 },
    miami: { dawnDry: 0.022 },
    monaco: { nightWet: 0.086, nightFog: 0.024, dusk: 0.047, duskOvercast: 0.080 },
    monza: { nightWet: 0.108 },
    mont_tremblant: { dawnDry: 0.038 },
    montreal: { dawnOvercast: 0.032, nightWet: 0.030, nightRain: 0.018 },
    mugello: { dawnDry: 0.068 },
    nurburgring: { dawnDry: 0.026 },
    okayama: { nightWet: 0.016 },
    paul_ricard: { dawnOvercast: 0.012, nightWet: 0.108, nightOvercast: 0.083, nightFog: 0.043 },
    shanghai: { nightWet: 0.012 },
    vegas: { nightWet: 0.032, nightFog: 0.018 },
  };

  function createWeather(G) {
    const { clamp } = G;
    // The view and all probe faces read one record. No uniforms, tuner slots or
    // physics state are stored on the track. Only a circuit change allocates.
    // Retiring a world must not keep its meshes reachable through this cache.
    const styles = new WeakMap();
    const neutral = [0, 22, 1, 0.5, 0.5, 0.4, 1, 0.5, 0.15, 0.6, 0];
    let style, adapted = 1;
    const cellPoint = { p: [0, 0, 0], t: [0, 0, 0], r: [0, 0, 0] };
    // A spatial blend works on either side of the timing line and for
    // trackside cameras. Do not follow the car when the camera moves away.
    function influence(track, eye, i, radius) {
      const x = eye[0] - track.px[i], z = eye[2] - track.pz[i];
      const w = Math.max(0, 1 - (x * x + z * z) / (radius * radius));
      return w * w;
    }
    // FIA apexes in the racing frame. Signed exposure to open sky: a shaded
    // approach hands off to a warm opening without a time-based camera ramp.
    function apex(track, eye, turn, radius) {
      const f = track.def.turns[turn - 1];
      return Number.isFinite(f) ? influence(track, eye, Math.round(f * track.n) % track.n, radius) : 0;
    }
    function opening(track, eye, sheet) {
      if (!eye || !track.def.turns || !track.n || !track.px || !track.pz) return 0;
      switch (track.def.id) {
        case "spa": // Eau Rouge hollow to Raidillon crest
          return apex(track, eye, 4, 245) - 0.8 * apex(track, eye, 2, 175);
        case "suzuka": // Alternating tree cover through the Esses
          return 0.78 * (apex(track, eye, 3, 130) - apex(track, eye, 4, 125)
            + apex(track, eye, 5, 145) - apex(track, eye, 6, 160));
        case "zandvoort": // Skylight over the lip of both banks
          return apex(track, eye, 3, 120) + 0.7 * apex(track, eye, 14, 200);
        case "monza": // Dense canopy at both Lesmos
          return -0.85 * apex(track, eye, 6, 235) - apex(track, eye, 7, 210);
        case "silverstone": // Bright gap at Chapel after the Becketts shadow
          return (0.48 + 0.52 * sheet) * (apex(track, eye, 13, 285) - 0.65 * apex(track, eye, 11, 195));
        default: return 0;
      }
    }
    function weatherStyle(localShowers) {
      const track = G.track;
      if (!track || !track.def) return null;
      const climate = horizons[track.def.id] || neutral;
      const cached = styles.get(track);
      if (!cached || style !== cached.style) adapted = 1;
      if (cached) style = cached.style;
      else {
        const row = climate;
        const angle = row[0] * Math.PI / 180, wind = row[1] * Math.PI / 180;
        const heights = [];
        let low = 0, high = 0;
        if (track.py) for (let i = 0; i < track.n; i += Math.max(1, Math.floor(track.n / 128))) {
          heights.push(track.py[i]);
          if (track.py[i] < track.py[low]) low = i;
          if (track.py[i] > track.py[high]) high = i;
        }
        heights.sort((a, b) => a - b);
        style = {
          boreStart: (track.def.rainShelter?.start || 0) * (track.total || 0),
          boreEnd: (track.def.rainShelter?.end || 0) * (track.total || 0),
          low, high, relief: heights.length ? Math.min(1, (track.py[high] - track.py[low]) / 42) : 0,
          bearingX: Math.cos(angle), bearingZ: Math.sin(angle),
          windX: 0.003 * row[2] * Math.cos(wind), windZ: 0.003 * row[2] * Math.sin(wind),
          offsetX: 1.7 * Math.cos(wind + angle), offsetZ: 1.7 * Math.sin(wind - angle),
          mistBase: heights[heights.length >> 2] || 0, mist: row[4], glow: row[5], form: row[3],
          shaft: 0, front: 0, curtain: 0, curtainX: 0, curtainZ: 0, shoulder: 0,
        };
        const hues = lightHues[track.def.id] || [215, 70, 21, 221];
        styles.set(track, { style, high: pigment(hues[0]), ground: pigment(hues[1]),
          low: pigment(hues[2]), night: pigment(hues[3]) });
      }
      const s = style, sky = G.frameSky;
      // Humid hollows and exposed ridges blend over several hundred metres.
      // Flat street circuits still pick up the concentrated start-grid lights.
      let basin = 0, grid = 0;
      if (G.camEye && track.n && track.px && track.pz) {
        const radius = clamp(track.total * 0.11 || 450, 300, 720);
        grid = influence(track, G.camEye, 0, radius);
        if (s.relief) basin = s.relief * (influence(track, G.camEye, s.low, radius) - influence(track, G.camEye, s.high, radius));
      }
      s.mist = clamp(climate[4] * (1 + 0.38 * basin), 0, 1);
      s.glow = clamp(climate[5] + grid * (1 - climate[5]) * 0.52, 0, 1);
      const storm = sky.stormFront || 0, rain = sky.rainBand || 0;
      // Interpolate weather inputs alongside the existing sky blend. Rain
      // scavenges dust, post-rain humidity hangs low, a storm builds vertically.
      const wet = sky.dampAir || 0, fog = sky.fogBank || 0, sheet = sky.stratus || 0;
      const dawn = sky.firstLight || 0, dusk = sky.lastLight || 0;
      // Solo sunset blends this flag continuously between the two presets.
      s.night = clamp(+(sky.stars || 0), 0, 1);
      s.dust = climate[8] * (1 - 0.58 * rain - 0.18 * storm - 0.33 * wet - 0.60 * fog);
      const moisture = 0.32 * basin + 0.20 * dawn + 0.32 * wet + 0.48 * rain + 0.26 * storm + 0.72 * fog;
      s.humidity = clamp(climate[9] + (1 - climate[9]) * (moisture - 0.12 * dusk), 0, 1);
      // A thin cold pool cools scattered light even in an already saturated forest.
      s.humidity = clamp(s.humidity + 0.14 * basin, 0, 1);
      s.stretch = climate[6];   // Fixed spatial frequency keeps cloud anchors still at zero wind.
      s.tower = climate[7] * (1 - 0.42 * sheet - 0.64 * fog - 0.18 * dawn);
      s.tower += (1 - s.tower) * (0.22 * rain + 0.19 * storm + 0.09 * dusk);
      // Linear RGB multipliers for scattered light only. Warm particulate
      // extinction and the hue of reflected city lights can vary independently.
      const warmth = 0.25 * s.dust + 0.15 * climate[8] - 0.22 * s.humidity + 0.19 * dusk - 0.06 * dawn
        + s.night * ((0.22 + 0.20 * grid) * climate[10] - 0.07 * storm);
      s.tintR = clamp(1 + warmth, 0.6, 1.4);
      s.tintG = 0.93 + 0.12 * s.humidity + 0.05 * dawn - 0.13 * dusk - 0.09 * s.night * s.glow;
      s.tintB = clamp(1 - warmth + 0.11 * storm, 0.6, 1.4);
      // The leading edge scatters blue-green light in deep, humid columns.
      // Low desert sheets retain suspended ochre. Rain adds no low-sun
      // or lamp hue here: warmth above and the lobes below already carry it.
      s.downpour = rain;
      if (rain > 0) {
        const mineral = climate[8] * (1 - 0.44 * storm);
        const canopy = s.tower * s.humidity;
        const heat = 0.29 * mineral - 0.17 * canopy;
        s.tintR = clamp(s.tintR + rain * heat, 0.6, 1.4);
        s.tintG = clamp(s.tintG + rain * (0.24 * canopy - 0.12 * s.mist - 0.13 * storm), 0.6, 1.4);
        s.tintB = clamp(s.tintB - rain * (heat + 0.14 * canopy), 0.6, 1.4);
      }
      // Preserve the hue separation between sky, horizon and ground. Fog
      // desaturates these lobes. Pavement water replaces diffuse ground
      // bounce with sky light. Never write back into a shared preset vector.
      const palette = cached || styles.get(track);
      // Apply the local cast after weather tinting. A saturated storm can
      // otherwise clip the valley and ridge to the same blue. Interpolate
      // within the channel limits, with clear air warmer on exposed ridges.
      const pool = Math.abs(basin) * (0.12 + 0.22 * s.humidity);
      s.tintR += pool * ((basin > 0 ? 0.6 : 1.4) - s.tintR);
      s.tintB += pool * ((basin > 0 ? 1.4 : 0.6) - s.tintB);
      const high = palette.high, ground = palette.ground, low = palette.low, city = palette.night;
      const twilight = dawn + dusk, haze = 1 - 0.6 * fog;
      // The brightest piece of the overcast deck acts like a broad side
      // light. Fade the directional return into mist and diffuse rain.
      const daylight = (1 - s.night) * haze * (1 - 0.8 * rain) * (1 - 0.6 * wet);
      s.side = daylight * (0.17 + 0.27 * sheet + 0.13 * twilight) * (0.7 + 0.3 * s.form);
      // Vary only the weights of zero-luminance pigments. Shade favours
      // scattered skylight and leaf bounce, openings favour the low sun.
      const gap = clamp(opening(track, G.camEye, sheet), -1, 1) * daylight;
      s.side += gap * (gap > 0 ? 0.6 - s.side : s.side) * 0.58;
      const skyK = (0.25 + 0.13 * twilight + 0.16 * s.night - 0.09 * sheet) * haze
        + daylight * (1 - twilight) * (0.09 + 0.13 * sheet) - 0.085 * gap;
      const glowK = s.night * (0.23 + 0.27 * s.glow);
      const sunK = (0.14 + 0.25 * dawn + 0.34 * dusk) * (1 - s.night) * haze
        + daylight * (1 - twilight) * (0.11 + 0.12 * sheet) + gap * (0.12 - 0.10 * twilight);
      const earthK = 0.28 * (1 - 0.63 * (rain + wet)) * haze - 0.085 * gap;
      s.highR = 1 + skyK * high[0];
      s.highG = 1 + skyK * high[1];
      s.highB = 1 + skyK * high[2];
      s.lowR = 1 + sunK * low[0] + glowK * city[0];
      s.lowG = 1 + sunK * low[1] + glowK * city[1];
      s.lowB = 1 + sunK * low[2] + glowK * city[2];
      s.earthR = 1 + earthK * ground[0] + (0.28 - earthK) * high[0];
      s.earthG = 1 + earthK * ground[1] + (0.28 - earthK) * high[1];
      s.earthB = 1 + earthK * ground[2] + (0.28 - earthK) * high[2];
      // Water streaks and tyre spray pick up the sky and the distant
      // horizon. Local lamp beams are added separately at the drop.
      const water = 0.93 - 0.28 * s.night;
      s.waterR = water * (0.52 * s.highR + 0.48 * s.lowR);
      s.waterG = water * (0.52 * s.highG + 0.48 * s.lowG);
      s.waterB = water * (0.52 * s.highB + 0.48 * s.lowB);
      s.front = storm * (0.55 + 0.45 * s.form);
      // Low-angle and night return on the ribbon. The shader removes this
      // contribution in direct light. The fog, car and lamps keep their grade.
      s.roadFill = 0.026 * dawn + 0.018 * dusk + s.night * (0.016 + 0.010 * rain + 0.008 * storm + 0.013 * s.mist * (1 - s.glow));
      const fill = pavementReturn[track.def.id];
      if (fill) {
        // A storm already contributes to rainBand. The remaining weight
        // is clear sky, including during a blend between two wet skies.
        const dry = clamp(1 - wet - sheet - fog - rain, 0, 1);
        s.roadFill += dawn * ((fill.dawnDry || 0) * dry + (fill.dawnOvercast || 0) * sheet + (fill.dawnWet || 0) * wet)
          + dusk * (((fill.dusk || 0) + (fill.duskOvercast || 0) * sheet) * (1 - rain) + (fill.duskDry || 0) * dry)
          + s.night * ((fill.nightWet || 0) * wet + (fill.nightFog || 0) * fog
            + (fill.nightOvercast || 0) * sheet + (fill.nightRain || 0) * rain);
      }
      s.curtain = rain * (0.26 + 0.19 * s.mist + 0.48 * s.front);
      s.curtainX = s.bearingX;
      s.curtainZ = s.bearingZ;
      // A localized shower may be far from the viewer. Project its centre into
      // world space, fading out overhead where a horizontal direction is undefined.
      const arc = G.weatherArc, cell = arc && arc.cell;
      if (cell && !localShowers) s.curtain = 0;
      else if (cell && cell.total > 0 && track.n && G.camEye && typeof RainCells !== "undefined") {
        const f = cell.c0 + cell.v * arc.t / cell.total;
        Tracks.sample(track, f * track.total, cellPoint);
        const x = cellPoint.p[0] - G.camEye[0], z = cellPoint.p[2] - G.camEye[2];
        const dist = Math.hypot(x, z);
        if (dist > 1) { s.curtainX = x / dist; s.curtainZ = z / dist; }
        s.curtain *= RainCells.strength(cell, f, arc.t) * clamp((dist - 40) / 220, 0, 1);
      }
      const cover = sky.cloud || 0;
      s.shaft = (1 - s.night) * (0.4 + 0.6 * s.mist) * 4 * cover * (1 - cover);
      s.shaft += gap * (gap > 0 ? 1 - s.shaft : s.shaft) * 0.65 * 4 * cover * (1 - cover);
      s.shoulder = 0.035 * s.form + 0.045 * rain + 0.035 * s.front;
      return s;
    }

    // Meter the onboard view from the key direction and the actual shelter
    // volume. No readback, no response to lightning, no history across cuts.
    function eyeGain(dt, active, sunlight, sheltered) {
      const a = G.camEye, b = G.camTgt;
      if (!active || !a || !b || !style) return (adapted = 1);
      if (G._ltFlash > 0) return adapted;
      const x = b[0] - a[0], y = b[1] - a[1], z = b[2] - a[2], sun = G.frame.sunDir;
      const facing = (x * sun[0] + y * sun[1] + z * sun[2]) / Math.max(0.001, Math.hypot(x, y, z));
      const glare = sunlight * clamp((facing - 0.72) / 0.28, 0, 1);
      const target = sheltered ? 1.16 : 1 + style.front * 0.045 - glare * 0.065;
      adapted += (target - adapted) * (1 - Math.exp(-clamp(dt, 0, 0.1) * (target < adapted ? 4 : 1.6)));
      return adapted;
    }

    return { weatherStyle, eyeGain };
  }

  return {
    createWeather, pumpAnimation, texStandIn, readGlCapture, releaseObject, dropRenderObject, safeDispose, tagDiscardOn, installUboRangeMerge,
    storageGet, latchOn, latchUnless1, latchTri, parseForceHw, webkitGlLatchActive, parseChunkMergeLevels, parseMirMips,
    parseLampStatic, parseScene11, parseCsmDither, gfxFeature, gfxOption, isWebGPU, isWebGPUBackend,
  };
})();

Object.freeze(TLXUtil);
