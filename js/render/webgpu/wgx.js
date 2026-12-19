/*
 * Apex 26 — WebGPU renderer backend (WGX). Second GLX draw-API implementer;
 * opt-in via apex26.gfxBackend=webgpu. WGSL in js/render/webgpu/wgsl-*.js.
 * create() returns null on any failure → GLX fallback. Boot self-test at end
 * of create(). Full parity matrix, traps, soft-present: docs/research/WEBGPU-PARITY.md.
 *
 * NO build step: "use strict" IIFE assigning global WGX.
 */
"use strict";

const WGX = (function () {
// #10505: a recovery reload is the game's, not a player leaving: no in-race "Leave site?" (typeof: sandboxed bodies).
function leaveOk() { if (typeof PlatformSession === "object") PlatformSession.allowLeave(); }
  // READ GLX's mobile-tier detection rather than mirroring it. This block used
  // to be a hand-copy ("Mirror GLX's…"), which is how js/game.js's copy came to
  // omit forceMobileTier without anything noticing. WGX is DEFERRED — injected
  // at boot, long after glx.js's <script> tag — so GLX is always present here;
  // the typeof guard is belt-and-braces for a standalone harness.
  const IS_MOBILE = typeof GLX !== "undefined" && !!GLX.isMobile;
  let _grLite = true;   // godray: lamp beams alone take one blur pair (GLX/TLX parity)
  try { _grLite = localStorage.getItem("apex26.grLite") !== "0"; } catch (_) { /* no storage: on */ }
  // Safari Mac is NOT IS_MOBILE. Its WebGPU still sheds the device on the
  // first full-size frame if we take the desktop stack (high-performance +
  // timestamp-query + MSAA 4× rgba16float + 2048 shadows). Same sniff as TLX.
  const _ua = (typeof navigator !== "undefined" && navigator.userAgent) || "";
  const IS_WEBKIT = /CriOS|FxiOS|EdgiOS/.test(_ua) ||
    (/Safari\//.test(_ua) && !/Chrome\/|Chromium\/|Edg\//.test(_ua));
  // Loss-escalation ladder, persisted per origin. One device.lost = one rung
  // up + one reload, so every retry is genuinely CHEAPER than the config that
  // just died — never the identical crash again:
  //   rung 0  full    — desktop stack (MSAA 4, timestamp, 2048 shadows, SSR)
  //   rung 1  lite    — phone-parity (MSAA 1, 1024 shadows, no SSR/timestamp)
  //   rung 2  minimal — lite + NO post chain (tonemap blit), no env probe,
  //                     DPR capped at 1 (scene+depth+swapchain only)
  // A loss ON rung 2 is the exit: session-skip this tab to GLX, keep the pick.
  // An explicit RENDERER re-pick clears the ladder (js/perf/quality-preset.js).
  let _wgxLevel = 0;
  try {
    _wgxLevel = parseInt(localStorage.getItem("apex26.gfxWgxLevel") || "0", 10) || 0;
    // Back-compat: the pre-ladder single flag mapped to rung 1.
    if (!_wgxLevel && localStorage.getItem("apex26.gfxWgxLite") === "1") _wgxLevel = 1;
  } catch (_) { /* blocked storage: sniff-only lite */ }
  const _litePref = _wgxLevel >= 1;
  // Slim stack: every phone, every WebKit, or a previous device.lost on this
  // origin. GRAPHICS: ULTRA must not 4× MSAA a phone WebGPU device — that is
  // the "worked for a second then crashed" path.
  const WGX_LITE = !!(IS_MOBILE || IS_WEBKIT || _litePref);
  // Minimal only ever comes from the ladder (a LITE device that still lost
  // its device) — never from sniffing alone. WebKit/phones start at rung 1.
  const WGX_MINIMAL = _wgxLevel >= 2;
  // The ladder HEALS: one transient loss must not degrade every future
  // session forever. Each boot that presents a real frame counts one clean
  // session (apex26.gfxWgxOk); a streak of HEAL_SESSIONS steps the rung down
  // one. Any loss or strike-cap zeroes the streak, so an actually-fragile
  // device pays one probe crash per ~HEAL_SESSIONS sessions, not per boot.
  const HEAL_SESSIONS = 5;
  function _healTick() {
    if (_wgxLevel <= 0) return;
    try {
      const n = (parseInt(localStorage.getItem("apex26.gfxWgxOk") || "0", 10) || 0) + 1;
      if (n >= HEAL_SESSIONS) {
        localStorage.setItem("apex26.gfxWgxLevel", String(_wgxLevel - 1));
        if (_wgxLevel - 1 < 1) localStorage.removeItem("apex26.gfxWgxLite");
        localStorage.setItem("apex26.gfxWgxOk", "0");
      } else {
        localStorage.setItem("apex26.gfxWgxOk", String(n));
      }
    } catch (_) { /* blocked storage: the rung just stays */ }
  }
  function _healReset() {
    try { localStorage.setItem("apex26.gfxWgxOk", "0"); } catch (_) { /* blocked storage */ }
  }

  // Identity mat4 (column-major) fallback.
  const IDENT = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

  // GL→WebGPU clip-space depth remap. game.js builds GL-convention projections
  // (NDC z ∈ [-1,1]); WebGPU rasterises z ∈ [0,1]. Left-multiplying a view-proj by
  // Z01 maps clip_z' = 0.5*clip_z + 0.5*clip_w so the near half of the scene isn't
  // clipped. Column-major of row-basis diag(1,1,·)+row2=(0,0,.5,.5). Applied to the
  // uploaded viewProj (lit) and lightVP (shadow); NOT to invViewProj (sky rays).
  const Z01 = new Float32Array([1,0,0,0, 0,1,0,0, 0,0,0.5,0, 0,0,0.5,1]);
  // Post shader/FX registries (separate files; may be absent when the
  // backend is loaded standalone — post/FX then stay disabled and the frame
  // falls back to the tonemap blit rather than failing WGX.create()).
  const _Post = (typeof window !== "undefined" && window.WGSLPost) || null;
  const _Fx   = (typeof window !== "undefined" && window.WGSLFx)   || null;

  const SCENE_FORMAT = "rgba16float";   // HDR scene (core-renderable/blendable)
  const DEPTH_FORMAT = "depth24plus";
  const LDR_FORMAT   = "rgba8unorm";    // COMPOSITE output (FXAA reads it)
  const SSAO_FORMAT  = "r8unorm";       // AO half-res (composite samples .r; GLX r8)
  // bloom/godray (GLX R11F_G11F_B10F). NOT a const, and not renderable by
  // default: rg11b10ufloat carries TEXTURE_BINDING and the copy usages in core
  // WebGPU, but RENDER_ATTACHMENT only arrives with the OPTIONAL
  // "rg11b10ufloat-renderable" feature. Allocating a target in it without asking
  // for the feature is a validation error per target — measured on a live device
  // as "Color format (TextureFormat::RG11B10Ufloat) is not color renderable",
  // twice, then "WGX unavailable" and a silent fall back to GLX. create()
  // negotiates the feature and downgrades this to SCENE_FORMAT when the device
  // withholds it: 8 B/px instead of 4 on two half-res targets and the bloom
  // chain, which is the cost of having a post chain at all.
  let POST_HDR_FORMAT = "rg11b10ufloat";
  const BLOOM_MAX_LEVELS = 5;           // GLX bloom mip-chain depth cap

  // Resolved defensively, never dereferenced at IIFE-EVAL time: a throw HERE
  // from a missing/failed wgsl-chunks.js would leave the `const WGX` binding
  // permanently in its temporal dead zone — and a TDZ binding makes even
  // `typeof WGX` THROW in gfx.js rather than report "undefined". A missing
  // dependency must degrade the documented way instead:
  // WGX still exists, and WGX.create() returns null so the caller uses GLX.
  const _Chunks = (function () {
    try { if (typeof WGSLChunks !== "undefined" && WGSLChunks) return WGSLChunks; } catch (_) { /* TDZ / missing global: fall through to window, then null */ }
    try { if (typeof window !== "undefined" && window.WGSLChunks) return window.WGSLChunks; } catch (_) { /* no window (node harness): create() refuses via _Chunks null */ }
    return null;
  })();
  const _CH = _Chunks || {};   // sizes below fall back to 0 when absent; create() refuses first

  const FRAME_BYTES = _CH.FRAME_UNIFORM_BYTES | 0;      // 672
  const FRAME_FLOATS = FRAME_BYTES / 4;                 // 168
  const LIGHT_STRIDE = _CH.LIGHT_STRIDE_BYTES | 0;      // 64
  const MAX_LIGHTS = _CH.MAX_LIGHTS | 0;                // 48
  const LIGHT_BYTES = LIGHT_STRIDE * MAX_LIGHTS;        // 3072
  const LIGHT_FLOATS = LIGHT_BYTES / 4;                 // 768
  const DRAW_USED_BYTES = _CH.DRAW_UNIFORM_BYTES | 0;   // 144
  // DOCTRINE (F7, deferred): DRAW_USED_BYTES is what the DrawU struct actually
  // USES (144 B = 36 floats); DRAW_F32_STRIDE below is what a ring slot COSTS
  // (256 B = 64 floats), because dynamic offsets must be 256-aligned. Every
  // upload therefore writes whole 256 B slots and ships 112 B of padding per
  // draw. Packing the used bytes contiguously and binding with one offset per
  // batch would cut the per-frame upload by ~44%, but it means giving up
  // dynamic offsets for a per-batch bind-group carousel — a redesign of the
  // draw path, not a patch, so it is NOT attempted here. Do not add a
  // `DRAW_FLOATS = DRAW_USED_BYTES / 4` const: writeBuffer uses
  // DRAW_F32_STRIDE, and a dead const that LOOKS like the stride is a trap.
  const LAMP_MASK_ALL = 16777215;                       // 2^24-1: f32-exact all-ones lamp mask
  // Dynamic uniform-buffer offsets must be a multiple of
  // minUniformBufferOffsetAlignment (<=256 on all adapters); 256 is always a
  // valid multiple, so we stride slots at 256 B.
  const DRAW_STRIDE = 256;
  const MAX_DRAWS = 4096;                               // per-frame draw slots
  // Per-chunk lamps (bindings 15/16). TRACK_LIGHT_CAP sits above the ~800-lamp
  // bake ceiling in js/lighting/track-lights.js; CHUNK_IDX_CAP bounds the concatenated
  // per-chunk index table across every chunked mesh in a bake generation
  // (measured visible-chunk counts are ~150 worst; whole-table sizes are far
  // smaller than 16384 at CAP 24 — overflow warns and falls back to global).
  const TRACK_LIGHT_CAP = 1024;                         // lights (64 B each -> 65536 B)
  const CHUNK_IDX_CAP = 16384;                          // u32 indices (65536 B)
  const BLIT_BYTES = _CH.BLIT_UNIFORM_BYTES | 0;        // 96

  // Sun / car / lamp map sizes live in WGXShadow.init (wgx-shadow.js). The
  // frame UBO's PCF texel (d[74]) reads SHD.SHADOW_SIZE so it cannot drift
  // from the depth texture. Static graph batches set the high-water mark;
  // dense circuits exceed 40.
  const SHADOW_SLOTS = MAX_DRAWS;

  // A 4th attr on the ribbon VBO zeroed (and broke pos fetch) on
  // SwiftShader-Dawn — including 4095-vert pieces. mat+trk live in the
  // group-2 world-XZ LUT; fs reconstructs (s, x, hw) from wpos.
  //
  // PACKED, 28 bytes a vertex against the 36 three float32x3s cost. Position
  // keeps full float32 (world coordinates run to ~7 km); the normal becomes a
  // signed short (0.001 deg, two orders finer than a byte) and the colour a
  // half float — NOT a unorm byte, because emissive colour reaches 3.4 and a
  // unorm would clamp it to white. Quantisers: js/render/shared/vertex-pack.js,
  // the same ones GLX and TLX use, so the three backends cannot disagree about
  // what a colour means.
  //
  // Normal.w carries the integer car surface id in the existing snorm16x4
  // padding lane. Indexed vertex_index can stay zero on this adapter, so the
  // storage pull alone cannot distinguish a car's paint, carbon, glass and lights.
  // The id uses /256 of a signed short (VertexPack.WGX_CAR_ID_MIN..MAX = 20..85; the lane holds up to 127); WGSL decodes it before
  // passing the existing flat material varying. RGB still ignores float16x4.w.
  // No fourth attribute: Dawn zeroes that separate location on this adapter.
  //
  // The float stride stays a whole number of words (28 = 7 x 4), and position
  // stays at word 0, so _expandPull's word-wise copy, the piece slicing in
  // createMesh and the chunked bucket loop's centroid reads all keep working
  // unchanged against a Float32Array view.
  const VERTEX_STRIDE = 28;
  const VERTEX_FLOATS = VERTEX_STRIDE >> 2;   // 7 — the stride in float32 WORDS
  const VERTEX_POS_LAYOUT = {
    arrayStride: VERTEX_STRIDE,
    attributes: [
      { shaderLocation: 0, offset: 0,  format: "float32x3" },
      { shaderLocation: 1, offset: 12, format: "snorm16x4" },
      { shaderLocation: 2, offset: 20, format: "float16x4" },
    ],
  };
  const INSTANCE_STRIDE = 80;   // mat4 + color3 + pad
  const INSTANCE_LAYOUT = {
    arrayStride: INSTANCE_STRIDE,
    stepMode: "instance",
    attributes: [
      { shaderLocation: 5, offset: 0,  format: "float32x4" },
      { shaderLocation: 6, offset: 16, format: "float32x4" },
      { shaderLocation: 7, offset: 32, format: "float32x4" },
      { shaderLocation: 8, offset: 48, format: "float32x4" },
      { shaderLocation: 9, offset: 64, format: "float32x3" },
    ],
  };
  const SHADOW_VERTEX_LAYOUT = {
    arrayStride: VERTEX_STRIDE,
    attributes: [{ shaderLocation: 0, offset: 0, format: "float32x3" }],
  };
  const SHADOW_INSTANCE_LAYOUT = {
    arrayStride: INSTANCE_STRIDE,
    stepMode: "instance",
    attributes: [
      { shaderLocation: 1, offset: 0,  format: "float32x4" },
      { shaderLocation: 2, offset: 16, format: "float32x4" },
      { shaderLocation: 3, offset: 32, format: "float32x4" },
      { shaderLocation: 4, offset: 48, format: "float32x4" },
    ],
  };
  const MAT_TEX_LAYERS = 17;
  // WebGPU allows sampleCount 1 or 4 — ONLY. (w3.org/TR/webgpu: "sampleCount
  // must be either 1 or 4"; Dawn agrees, 4 being the one portable MSAA level.)
  // Desktop GRAPHICS: ULTRA keeps 4×; every other preset (and unset = the
  // desktop default HIGH) uses 1× — no 2× on WebGPU, mirroring GLX's HIGH cap.
  // `apex26.gfxPreset` is JSON-ENCODED by GameStore ("\"ultra\"" with quotes):
  // decode before comparing, or ULTRA never matches (0a31155 shipped that).
  // The legacy phone key apex26.gfxHigh counts only when no preset is stored.
  // `let` (not const): soft-adapter escape hatch may drop desktop 4 → 1.
  let _wgxMsaa4 = false;
  try {
    let _p = localStorage.getItem("apex26.gfxPreset");
    try { _p = JSON.parse(_p); } catch (_) { /* raw string */ }
    _wgxMsaa4 = _p === "ultra" || _p === "extreme" || (_p == null && localStorage.getItem("apex26.gfxHigh") === "1");
    if (typeof GfxQuality !== "undefined" && GfxQuality.option) _wgxMsaa4 = GfxQuality.option("msaa", _wgxMsaa4);
  } catch (_) { /* blocked storage: the cheaper of the two */ }
  let MSAA_COUNT = WGX_LITE ? 1 : (_wgxMsaa4 ? 4 : 1);

  // PERF-HUNT-4 lane WGX (hunter C's P2 / P4 / P6), each ON by default; "0" is
  // the A/B off switch (docs/notes/PERF-HUNT-4-2026-10-14.md §C, §Fix pass):
  //   wgxInsetInPass — the mirror inset is drawn inside the frame's final pass
  //     instead of a second pass that reloads the whole drawable (P2);
  //   wgxPackAsync   — the material pack's layer bytes come back through a
  //     PIXEL_PACK_BUFFER + fenceSync readback, never a blocking readPixels (P4);
  //   wgxTransient   — the MSAA colour, mirror depth and env depth targets carry
  //     GPUTextureUsage.TRANSIENT_ATTACHMENT where the browser has it (P6).
  let _insetInPass = true, _packAsync = true, _transientOn = true;
  // Pass debug groups (push/pop around every pass) cost a closure + bind per
  // pass per frame and only a GPU capture reads them, so they ride the same
  // apex26.gpuCapture dev flag (#2964, #11342 R3); create* labels are always on.
  let _passGroups = false;
  try {
    const _cap = localStorage.getItem("apex26.gpuCapture");
    _passGroups = !!_cap && _cap !== "0";
    if (localStorage.getItem("apex26.wgxInsetInPass") === "0") _insetInPass = false;
    if (localStorage.getItem("apex26.wgxPackAsync") === "0") _packAsync = false;
    if (localStorage.getItem("apex26.wgxTransient") === "0") _transientOn = false;
  } catch (_) { /* blocked storage: all three on */ }
  // A pass-local attachment's usage (WebGPU spec §6.1.2 / §6.1.3, Chrome 146):
  // with the TRANSIENT_ATTACHMENT bit the usage must be EXACTLY
  // RENDER_ATTACHMENT | TRANSIENT_ATTACHMENT, 2d, one mip, one layer, every
  // pass on it loadOp "clear" + storeOp "discard", and it is never a resolve
  // target — so only the three targets nothing samples or stores qualify (the
  // MSAA depth is sampled by the depth resolve and stays plain). Feature-
  // detected per the Chrome sample: `'TRANSIENT_ATTACHMENT' in GPUTextureUsage`.
  function _transientRenderUsage() {
    const T = _transientOn && typeof GPUTextureUsage !== "undefined" && "TRANSIENT_ATTACHMENT" in GPUTextureUsage
      ? GPUTextureUsage.TRANSIENT_ATTACHMENT : 0;
    return GPUTextureUsage.RENDER_ATTACHMENT | T;
  }

  // Every path that makes create() return null records WHY, both on the console
  // and on WGX.lastFailure, so "the RENDERER button says WEBGPU but the game is
  // running WebGL2" is a question with an answer instead of a mystery. (The
  // fallback itself is silent by design — the player never sees a broken frame.)
  let _lastFailure = null;
  // Lifetime count of UNCAPTURED GPU errors on the live device. Module-scope
  // rather than per-create because only one backend is ever live (the same
  // reason _lastFailure sits here), and because the useful read is post-mortem:
  // a backend that boots clean and then renders garbage leaves its evidence
  // ONLY here — the boot self-test is over and game.js's canary proves that
  // present() ran, not that anything reached the screen.
  let _gpuErrors = 0;
  let _gpuFirstMsg = null;   // module-scope: _bootError is inside create()
  function _markGlxBound() {
    try { sessionStorage.setItem("apex26.gfxBound", "webgl2"); } catch (_) { /* label stays at the pick until the next paint */ }
    try { window.dispatchEvent(new Event("apex-gfx-live")); } catch (_) { /* no window (harness) */ }
  }
  function _clearGlxBound() {
    try { sessionStorage.removeItem("apex26.gfxBound"); } catch (_) { /* blocked storage */ }
    try { window.dispatchEvent(new Event("apex-gfx-live")); } catch (_) { /* no window (harness) */ }
  }
  function _fail(reason) {
    _lastFailure = { reason: String(reason), at: Date.now() };
    try { localStorage.setItem("apex26.gfxWgxFail", _lastFailure.reason); } catch (_) { /* blocked storage: lastFailure() still holds it */ }
    try { Log.warn("gfx", "WGX unavailable (" + _lastFailure.reason + ") — falling back to WebGL2"); } catch (_) { /* Log absent (node VM harness): lastFailure still records the reason */ }
    _markGlxBound();
    return null;
  }

  const { toF32, table: _roadLutTable } = WGXRoadLut;   // js/render/webgpu/wgx-roadlut.js: the device-free road-LUT bake

  // IEEE-754 half → float32 (runtime output probe reads rgba16float scene texels).
  function _f16to32(h) {
    const s = (h & 0x8000) >> 15, e = (h & 0x7C00) >> 10, f = h & 0x03FF;
    if (!e) return (s ? -1 : 1) * 0.00006103515625 * (f / 1024);
    if (e === 31) return f ? NaN : (s ? -Infinity : Infinity);
    return (s ? -1 : 1) * Math.pow(2, e - 15) * (1 + f / 1024);
  }

  // Column-major 4×4 multiply: out = a · b (out must not alias a or b).
  function _mul4(out, a, b) {
    for (let c = 0; c < 4; c++) {
      const b0 = b[c*4], b1 = b[c*4+1], b2 = b[c*4+2], b3 = b[c*4+3];
      out[c*4]   = a[0]*b0 + a[4]*b1 + a[8]*b2  + a[12]*b3;
      out[c*4+1] = a[1]*b0 + a[5]*b1 + a[9]*b2  + a[13]*b3;
      out[c*4+2] = a[2]*b0 + a[6]*b1 + a[10]*b2 + a[14]*b3;
      out[c*4+3] = a[3]*b0 + a[7]*b1 + a[11]*b2 + a[15]*b3;
    }
    return out;
  }

  // Right-multiply an inverse GL projection by the inverse depth remap.
  // WebGPU z reconstructs as GL 2z-w, so only columns 2 and 3 change.
  function _remapInverseDepth(out, m) {
    for (let r = 0; r < 4; r++) {
      out[r] = m[r];
      out[4 + r] = m[4 + r];
      out[8 + r] = 2 * m[8 + r];
      out[12 + r] = m[12 + r] - m[8 + r];
    }
  }

  //    Gribb–Hartmann from a COLUMN-MAJOR view-proj; inside = a*x+b*y+c*z+d >= 0.
  const _fcPlanes = [new Float32Array(4), new Float32Array(4), new Float32Array(4),
                     new Float32Array(4), new Float32Array(4), new Float32Array(4)];
  let _fcPlanesIsFrame = false;   // _fcPlanes currently holds this frame's camera planes
  /**
   * WGX.create(canvas, opts) -> Promise<backend | null>
   */
  async function create(canvas, opts) {
    const initOwner = opts && opts.initOwner;
    const initActive = () => !initOwner || initOwner.active;
    if (!initActive()) return null;
    if (typeof navigator === "undefined" || !navigator.gpu) return null;
    // A new device's account starts clean: the module-scope pair outlives a failed create for the post-mortem read,
    // but a second create kept the first's count, so past GPU_ERR_LOG_CAP it never logged again (#5699 row 23).
    _gpuErrors = 0; _gpuFirstMsg = null;
    // No WGSL sources -> no renderer. Refuse BEFORE touching the canvas, so the
    // GLX fallback can still attach a webgl2 context to it.
    if (!_Chunks || !_Chunks.LIT || !_Chunks.SKY || !_Chunks.BLIT || !_Chunks.SHADOW) {
      _fail("wgsl-chunks missing");
      return null;
    }

    let adapter, device, ctx, format, _softAdapter = false, _timestampOk = false;
    try {
      // Phones: low-power first. MDN: high-performance on a portable GPU
      // increases device.lost (iOS will shed the device under thermal). Desktop
      // still prefers discrete, then retries with no hint if that adapter is null
      // (Safari 26 sometimes returns null for high-performance only).
      const _pref = WGX_LITE ? "low-power" : "high-performance";
      adapter = await navigator.gpu.requestAdapter({ powerPreference: _pref });
      if (!initActive()) return null;
      if (!adapter) adapter = await navigator.gpu.requestAdapter();
      if (!initActive()) return null;
      if (!adapter) return _fail("no adapter");
      // Software / headless adapters: the native swapchain never composites
      // (black #game) but the 2D soft-present blit does. SETTINGS ▸ WEBGPU
      // must stay on WGX here — refusing would silently bind GLX.
      // `apex26.gfxWgxAllowSoftware` is a legacy no-op (tools still set it).
      // Sync signals only — never await requestAdapterInfo() (has hung create()
      // with no timeout on Dawn/SwiftShader).
      let _softAdapterLocal = false;
      try {
        const ua = (typeof navigator !== "undefined" && navigator.userAgent) || "";
        const info = adapter.info || null;
        // GPUAdapterInfo fields are NOT JSON-enumerable — Chrome returns "{}" from
        // stringify while .vendor/.architecture hold "google"/"swiftshader" on
        // Lavapipe Xvfb (measured 2026-08-17). Read the properties directly.
        const dev = info && info.device;
        const ven = info && info.vendor;
        const arch = info && info.architecture;
        const desc = info && info.description;
        const infoBlob = [dev, ven, arch, desc].filter(Boolean).join(" ").toLowerCase();
        // NOT infoEmpty: browsers that withhold adapter.info fields (Firefox,
        // privacy-reduced UAs) were classified software on real hardware and
        // paid the full soft-present path — per-frame staging readback + CPU
        // blit — while the native swapchain worked. A true software adapter
        // that hides info AND lacks every marker below degrades through the
        // runtime output probe's loss ladder to GLX, which renders fine.
        // `soft(ware|pipe)` not bare `soft` — that substring matched any
        // "Microsoft" description.
        // Chrome 136+ reports the fallback flag on GPUAdapterInfo; Chrome 140 removed GPUAdapter.isFallbackAdapter.
        _softAdapterLocal = !!((info && info.isFallbackAdapter) || adapter.isFallbackAdapter
            || /HeadlessChrome/i.test(ua)
            || /swiftshader|llvmpipe|lavapipe|microsoft basic render|soft(ware|pipe)/.test(infoBlob));
      } catch (_) { /* treat as hardware */ }
      _softAdapter = _softAdapterLocal;
      // sampleCount 4 resolveTarget frames come back blank on software —
      // force MSAA 1. Soft-present (not a GLX fallback) is the visible path.
      if (!WGX_LITE && _softAdapter) MSAA_COUNT = 1;
      // timestamp-query on WebKit/iOS has been advertised then lost the device
      // on the first real frame (the "worked for a second" crash). GLX already
      // treats the phone timer as absent; Safari Mac is the same GPU.
      const _has = function (name) {
        return !!(adapter.features && adapter.features.has && adapter.features.has(name));
      };
      const _canTimestamp = !WGX_LITE && _has("timestamp-query");
      // rg11b10ufloat is renderable ONLY with this feature (see POST_HDR_FORMAT).
      // Asked for on every tier, phones included: it makes the post targets
      // HALF the bytes, which matters most where memory is tightest.
      const _canPostHDR = _has("rg11b10ufloat-renderable");
      const _want = [];
      if (_canTimestamp) _want.push("timestamp-query");
      if (_canPostHDR) _want.push("rg11b10ufloat-renderable");
      device = await adapter.requestDevice(_want.length ? { requiredFeatures: _want } : {});
      if (!initActive()) { try { device.destroy(); } catch (_) { /* cancelled init: device may already be lost */ } return null; }
      // NOT `if (!device)`. requestDevice ALWAYS resolves a GPUDevice — the spec
      // says so — even when it cannot give a valid one; the failure is signalled
      // by handing back a device whose `lost` promise is ALREADY resolved. So a
      // truthiness test can never fire, and a dead device would sail through as
      // healthy.
      //
      // Detect it by MICROTASK ORDER, not a timer. An already-resolved promise
      // schedules its handler the moment .then() is called, so a couple of
      // `await`s here run strictly after it; a healthy device's `lost` never
      // settles and simply leaves the flag null. Deliberately NOT a
      // Promise.race against setTimeout: a timer is the wrong tool (it makes a
      // synchronous fact wait on the macrotask queue) and it deadlocks under
      // any harness that unref()s its timers to avoid holding the runner open —
      // tests/unit/webgpu-lifecycle.test.mjs does exactly that, and the race
      // hung there with "Promise resolution is still pending".
      let _bornLost = null;
      device.lost.then(function (info) { _bornLost = (info && info.reason) || "unknown"; });
      await null; await null;
      if (_bornLost) return _fail("device arrived lost (" + _bornLost + ")");
      // Every GPU object gets a `label`; passes push/pop debug groups only
      // behind the apex26.gpuCapture dev flag (#2964, #11342 R3).
      try {
        if (typeof WGXDebugLabels !== "undefined" && WGXDebugLabels.install) WGXDebugLabels.install(device, { passGroups: _passGroups });
      } catch (_) { /* labels must never refuse a healthy device */ }
      const _devHas = function (name) {
        return !!(device.features && device.features.has && device.features.has(name));
      };
      _timestampOk = _canTimestamp && _devHas("timestamp-query");
      // Re-derived from the DEVICE, not the adapter, and assigned on every
      // create — an adapter that advertises a feature can still hand back a
      // device without it, and a later create must not inherit an earlier
      // device's downgrade.
      POST_HDR_FORMAT = (_canPostHDR && _devHas("rg11b10ufloat-renderable"))
        ? "rg11b10ufloat" : SCENE_FORMAT;
    } catch (e) {
      if (!initActive()) { try { if (device) device.destroy(); } catch (_) { /* cancelled init: device may already be lost */ } return null; }
      return _fail("device request threw: " + ((e && e.message) || e));
    }

    // FORMAT ONLY — the canvas itself is claimed at the very END of create(),
    // after the self-test has proven this device can actually draw. A canvas is
    // bound to one context type for LIFE, so calling getContext("webgpu") here
    // and then refusing below would leave GLX unable to attach webgl2 to it, and
    // js/game.js can only recover that by clearing the opt-in and RELOADING the
    // page. Safari 26 is where refusal is most likely (it loses the device
    // mid-pipeline-setup, imgui#9103), i.e. exactly where the reload would be
    // paid. Pipelines need the format, not the context, so nothing below cares.
    try {
      format = navigator.gpu.getPreferredCanvasFormat();
    } catch (e) {
      try { if (device && typeof device.destroy === "function") device.destroy(); } catch (_) { /* already lost */ }
      return _fail("preferred canvas format threw: " + ((e && e.message) || e));
    }
    // WebKit (Safari Mac + every iOS browser) and phones: never configure the
    // VISIBLE swapchain as rgba16float. WebKit #269582 — IOSurface creation
    // crashed / painted black through iOS 26.x when the preferred format was
    // float; trunk fixes are not uniform across OS point releases. HDR stays
    // in offscreen rgba16float scene/post targets — only the canvas format
    // downgrades (MDN: extra copy vs a dead canvas).
    if (WGX_LITE && format === "rgba16float") format = "bgra8unorm";

    // Device-lost recovery. An unexpected loss (memory pressure, GPU reset) on
    // this opt-in/experimental path FALLS BACK to WebGL2 rather than reloading
    // straight back into WebGPU — otherwise a device that loses under the race
    // load would reload → lose → reload in a loop. Clearing the opt-in flag makes
    // the reload boot the stable WebGL2 backend; the user can re-enable via the
    // RENDERER toggle. ("destroyed" is our own teardown — ignore it.)
    //
    // RELOAD ONLY IF THE FALLBACK ACTUALLY PERSISTED. localStorage can be
    // READABLE but not WRITABLE — Safari private browsing, and any full quota.
    // The old unconditional reload then booted straight back into the preference
    // it had failed to clear, lost the device again, and reloaded forever: an
    // unrecoverable phone, from the one storage state most likely to occur on a
    // phone. game.js's boot canary cannot break that tie either — its arm/clear
    // writes fail for exactly the same reason, so the probe is never armed and
    // never reverts anything. So read the key BACK, and when the write did not
    // land, stay put and say so: every entry point below is _lost-guarded, the
    // menus are DOM layered over the canvas, and the RENDERER button is one tap
    // away. A frozen frame the player can navigate out of beats a reload loop.
    let _lost = false;
    let _capReq = null;
    function _rejectCapture(reason, owner) {
      if (owner && _capReq?.owner !== owner) return;
      const req = _capReq; _capReq = null;
      if (req) req.reject(new Error(reason || "device lost"));
    }
    // JS-error strikes for begin()/present(). The old catch latched
    // `_lost = true` for ANY exception — a healthy-device data bug froze the
    // canvas forever, silently, with the label still claiming WEBGPU. Now a
    // JS throw drops the frame and retries; a real device loss resolves
    // device.lost long before the cap. Hitting the cap surrenders the tab to
    // GLX with the reason recorded (the device.lost minimal-rung idiom).
    let _jsStrikes = 0;
    let _okCounted = false;   // first presented frame of the boot = one clean session
    const JS_STRIKE_CAP = 3;
    // Runtime output probe: SwiftShader-Vulkan (and some phone GPUs) VALIDATE
    // WebGPU but never execute shader work — the boot blit self-test can pass on
    // a 1×1 offscreen target while every full-size frame stays black. Copy a
    // 4×4 patch from the HDR scene after the lit pass; three consecutive all-dark
    // readbacks climb the loss ladder (full→lite→minimal) then surrender to GLX.
    let _outProbeBuf = null, _outProbePending = false, _outProbeN = 0, _outBlack = 0;
    const OUT_PROBE_MAX = 12, OUT_BLACK_CAP = 3, OUT_BLACK_EPS = 0.02;
    let _outProbeOff = false;
    // SCREENSHOTS setting (SETTINGS ▸ SCREENSHOTS) + probe flag. Session wins
    // so gfx-probe can override a saved local pref for one tab; local persists
    // the player's tap. "1" = force 2D blit, "0" = force native swapchain.
    let _capPrefSrc = null; const _capPref = (function readCapturePref() {   // _capPrefSrc: "session" | "local"
      try {
        const s = sessionStorage.getItem("apex26.wgxCapture");
        if (s === "1" || s === "0") { _capPrefSrc = "session"; return s; }
      } catch (_) { /* fall through */ }
      try {
        const s = localStorage.getItem("apex26.wgxCapture");
        if (s === "1" || s === "0") { _capPrefSrc = "local"; return s; }
      } catch (_) { /* AUTO */ }
      return null;
    })();
    _outProbeOff = _capPref === "1" || _capPref === "0";
    // wgxCapture probes must soft-present even when adapter sniffing misses (headed
    // Lavapipe reports non-enumerable vendor/arch that stringify hid until 2026-08-17).
    // NATIVE ("0") keeps the swapchain so you can see why software screenshots
    // are black — and turns the output-probe ladder off so black is not a refuse.
    // A PERSISTED 2D BLIT on a HARDWARE adapter is the whole soft-present cost
    // (full-frame staging copy + fence + mapAsync + W×H JS loop + putImageData,
    // every frame: ~15-40 ms at 1440p — "WebGPU is laggy" with nothing else
    // wrong) and the localStorage tap outlives its tab. Hardware honours the
    // blit for THIS TAB only (sessionStorage: a SETTINGS tap, SAVE SCREENSHOT,
    // gfx-probe); a saved-only "1" reads as AUTO with a warning.
    const _blitForced = _capPref === "1" && (_softAdapter || _capPrefSrc === "session");
    if (_capPref === "1" && !_blitForced) { try { Log.warn("gfx", "WGX: saved SCREENSHOTS=2D BLIT ignored on a hardware adapter (per-frame CPU present); tap it again in SETTINGS for this tab"); } catch (_) { /* harness */ } }
    // Presentation need (not a content/softAdapter verdict): Playwright's headed
    // Desktop Chrome sets navigator.webdriver without HeadlessChrome — GLX arms
    // soft there for CDP; match it so soft-present still blits without degrading
    // content gates that key off _softAdapter alone.
    const _webdriverSoft = typeof navigator !== "undefined" && !!navigator.webdriver;
    const _softGpu = _capPref === "0" ? false : (_softAdapter || _blitForced || _webdriverSoft);
    if (_softGpu) _outProbeOff = true;
    // Software-present renders into an rgba8unorm texture, not the preferred
    // (usually bgra8unorm) swapchain. Every pipeline targeting currentView must
    // be compiled for the attachment it will actually receive.
    const _presentFormat = _softGpu ? LDR_FORMAT : format;
    // Runtime HDR readback probe (separate from _outProbeOff — that flag also
    // suppresses _wgxEscalate during wgxCapture, and must NOT block device.lost
    // on phones/WebKit). WebKit/iOS mapAsync/f16 copy timing false-triggers the
    // black-output ladder while the swapchain is fine.
    const _sceneProbeOn = !_outProbeOff && !WGX_LITE;
    // Software adapters: native swapchain never composites to #game (measured black
    // CDP/screenshot of hidden WebGPU canvas while agentview coverage is healthy).
    // Soft-present path: final pass → softPresentTex (COPY_SRC) → ephemeral staging
    // buffer readback (_softDisplayEncode/_softDisplayFinish) → putImageData on
    // visible #game 2D context. Never getCurrentTexture() on software — first call
    // breaks mapAsync device-wide. ONE mapAsync in flight (mirror capturePixels):
    // a later present() skips the 2D copy so SwiftShader cannot complete an older
    // readback after a newer one and leave #game on a pits/gantry frame.
    // snapCam()/invalidateSoftPresent() bumps _softSceneGen so an in-flight pits
    // readback cannot satisfy awaitSoftPresent(); the waiter accepts the first
    // non-blank blit encoded at that generation (not a second encode after it).
    // Never destroy a MAP_READ buffer to "skip" a blit — that hangs later maps.
    // WebGPU renders on a hidden canvas swapped in at boot.
    let _displayCanvas = null, _displayCtx = null, _gpuCanvas = null;
    let softPresentTex = null, softPresentView = null;
    let _softW = 0, _softH = 0;
    let _softImg = null; // pooled ImageData for soft-present CPU blit
    let _softBlitSeq = 0;
    let _softBlitShown = 0;
    let _softDisplayPending = false, _softDisplayEpoch = 0;
    // SOFT-PRESENT BACK-PRESSURE (TLX present() parity, #2226). A software
    // readback lands only after the GPU process drains every submission queued
    // ahead of its map, so rendering every rAF while one waits grew the queue
    // without bound: measured on SwiftShader (montreal), the first blit took
    // 32 s behind ~500 frames and the next never landed inside a probe's 60 s.
    // begin() refuses frames while a read waits. Past the bound it ABANDONS
    // the stuck read (#11828): pending clears and the epoch bumps, so the next
    // present() encodes a fresh copy and re-arms the hold, never a flood. The
    // abandoned buffer is not destroyed (that hangs later maps, see
    // invalidateSoftPresent); its late settle is ignored by the epoch/seq
    // checks in _softDisplayFinish and cannot clear the newer read's flag.
    const SOFT_HOLD_MAX_MS = 20000;
    let _softDisplaySince = 0;
    const _softNow = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
    function _softFrameHeld() {
      return _softGpu && _softDisplayPending && _softNow() - _softDisplaySince <= SOFT_HOLD_MAX_MS;
    }
    let _softSceneGen = 0, _softShownGen = 0;
    let _softLastMaxPx = 0, _softLastSkip = "";
    // sessionStorage apex26.wgxHoldPresent=1 (set before reload) skips copy+map
    // until holdSoftPresent(false). The first SwiftShader mapAsync is the only
    // one that reliably completes; a menu/pits blit first leaves #game on that
    // frame and hangs the chase map (measured, Chrome MCP evaluate).
    let _softHold = false;
    try {
      _softHold = typeof sessionStorage !== "undefined" &&
        sessionStorage.getItem("apex26.wgxHoldPresent") === "1";
    } catch (_) { /* private mode */ }
    const _softPresentWaiters = [];
    if (_softGpu && typeof document !== "undefined") {
      _displayCanvas = canvas;
      _gpuCanvas = document.createElement("canvas");
      _gpuCanvas.setAttribute("aria-hidden", "true");
      if (_gpuCanvas.style) {
        _gpuCanvas.style.cssText = "position:fixed;left:-9999px;top:-9999px;width:1px;height:1px;opacity:0;pointer-events:none";
      }
      if (document.body) document.body.appendChild(_gpuCanvas);
      canvas = _gpuCanvas;
      try { Log.info("gfx", "WGX soft-present on"); } catch (_) { /* harness */ }
    }
    // Same-page GLX fallback must not inherit a soft GPU canvas or a live
    // device: tear them down before every post-soft _fail so #game is free
    // for webgl2 and the orphaned offscreen node is gone.
    let /** @type {ReturnType<typeof CanvasCssSize.create> | null} */ _cssSizeCache = null, _pageListenersOff = null;
    let _bootAbandoned = false, _reloadOnVisible = null;
    function _bootFail(reason) {
      _bootAbandoned = true;
      // A hidden loss can already have queued a reload for this failed boot.
      if (_reloadOnVisible) {
        try { document.removeEventListener("visibilitychange", _reloadOnVisible); } catch (_) { /* no document events */ }
        _reloadOnVisible = null;
      }
      try { if (_pageListenersOff) _pageListenersOff(); } catch (_) { /* no document events */ }   // TLX _createUndo parity
      try { if (_cssSizeCache) _cssSizeCache.dispose(); } catch (_) { /* observer already gone */ }
      try {
        if (_gpuCanvas && _gpuCanvas.parentNode) _gpuCanvas.parentNode.removeChild(_gpuCanvas);
      } catch (_) { /* already detached */ }
      _gpuCanvas = null;
      try { if (softPresentTex) softPresentTex.destroy(); } catch (_) { /* gone */ }
      softPresentTex = null; softPresentView = null;
      try { if (device && typeof device.destroy === "function") device.destroy(); } catch (_) { /* already lost */ }
      return initActive() ? _fail(reason) : null;
    }
    // CSS-box observation is shared; WGX still owns DPR, jitter suppression,
    // swapchain configuration and target allocation.
    const _layoutCanvas = (_softGpu && _displayCanvas) ? _displayCanvas : canvas;
    let _cssApplying = false;
    _cssSizeCache = CanvasCssSize.create(_layoutCanvas, {
      settleFrames: 30,
      ignore: () => _cssApplying,
    });
    // `force` = a real device.lost. _outProbeOff mutes the output-probe and
    // GPU-error ladders in capture mode, never a dead device: that early
    // return froze the canvas (no _lost, rung, reload or GLX). Muted calls
    // repeat once per GPU error after the cap, so the warning prints once.
    let _capMuteWarned = false;
    function _wgxEscalate(why, force) {
      if (!initActive()) return;
      if (_outProbeOff && !force) {
        if (!_capMuteWarned) { _capMuteWarned = true; try { Log.warn("gfx", "WGX capture mode — suppressed escalate:", why); } catch (_) { /* harness */ } }
        return;
      }
      if (_lost) return;
      _lost = true;
      _rejectCapture("renderer unavailable");
      _healReset();
      try { localStorage.setItem("apex26.gfxWgxFail", why); } catch (_) { /* blocked storage */ }
      try { localStorage.removeItem("apex26.gfxBackendProbe"); } catch (_) { /* blocked storage */ }
      const _rung = WGX_MINIMAL ? 2 : (WGX_LITE ? 1 : 0);
      if (_rung < 2) {
        const nextRung = String(_rung + 1);
        try {
          localStorage.setItem("apex26.gfxWgxLevel", nextRung);
          localStorage.setItem("apex26.gfxWgxLite", "1");
        } catch (_) { /* cannot persist the rung; fall through to GLX skip */ }
        let armed = false;
        try { armed = localStorage.getItem("apex26.gfxWgxLevel") === nextRung; } catch (_) { /* blocked */ }
        if (armed) {
          try { Log.warn("gfx", "WGX " + why + " — retrying " + (nextRung === "1" ? "slim" : "minimal") + " WebGPU"); } catch (_) { /* harness */ }
          // The menu explains both escalation reloads, as GLX and TLX do (#3513).
          try { sessionStorage.setItem("apex26.ctxLostNotice", "1"); } catch (_) { /* blocked storage: the reload still runs; the menu just cannot explain it */ }
          try { leaveOk(); location.reload(); } catch (_) { /* no location */ }
          return;
        }
      }
      _markGlxBound();
      const how = _surrenderTab();
      try {
        Log.warn("gfx", "WGX " + why + " — keeping WEBGPU pick" +
          (how ? ", this tab falls back to WebGL2 (" + how + ")" : " (could not arm a skip or the canary; not reloading)"));
      } catch (_) { /* harness */ }
    }
    // Hand this tab to GLX by reload. The session skip is the first choice; when
    // sessionStorage refuses it, the boot canary does the same job (renderer-boot
    // boots WebGL2 for a load that finds it armed), so the reload is still safe.
    // Staying on a lost WGX left a race in progress on a dead canvas (#9038 row 2).
    // Only with BOTH stores blocked is there no safe reload; RESET is the way back.
    function _surrenderTab() {
      let how = "";
      try {
        sessionStorage.setItem("apex26.gfxClaimFail", "1");
        if (sessionStorage.getItem("apex26.gfxClaimFail") === "1") how = "session skip";
      } catch (_) { /* no sessionStorage: arm the canary below */ }
      if (!how) {
        try {
          localStorage.setItem("apex26.gfxBackendProbe", "webgpu");
          if (localStorage.getItem("apex26.gfxBackendProbe") === "webgpu") how = "boot canary";
        } catch (_) { /* both stores blocked: next boot has no canary */ }
      }
      if (!how) return "";
      try { sessionStorage.setItem("apex26.ctxLostNotice", "1"); } catch (_) { /* blocked storage: the reload still runs; the menu just cannot explain it */ }
      try { leaveOk(); location.reload(); } catch (_) { /* no location */ }
      return how;
    }
    function _outputBlackSurrender() {
      _wgxEscalate("runtime output black (GPU drew nothing)");
    }
    function _queueOutputProbe() {
      // _outProbePending is cleared in _readOutputProbe BEFORE its mapAsync
      // resolves, so the pending flag alone does not say "this buffer is free".
      // Without the mapState test the next frame re-encoded a
      // copyTextureToBuffer into a buffer that is still mapped — a validation
      // error on every device that enforces it, on the probe whose whole job
      // is deciding whether WGX surrenders to GLX.
      if (!_sceneProbeOn || _lost || _outProbePending || _outProbeN >= OUT_PROBE_MAX || _drawSlot < 1) return;
      if (_outProbeBuf && _outProbeBuf.mapState !== "unmapped") return;
      if (!sceneTex || !encoder || typeof encoder.copyTextureToBuffer !== "function") return;
      try {
        if (!_outProbeBuf) {
          _outProbeBuf = device.createBuffer({
            size: 256 * 4, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
          });
        }
        const tw = _texW || width, th = _texH || height;
        const cx = Math.max(0, (tw >> 1) - 2), cy = Math.max(0, (th >> 1) - 2);
        encoder.copyTextureToBuffer(
          { texture: sceneTex, origin: [cx, cy, 0] },
          { buffer: _outProbeBuf, bytesPerRow: 256, rowsPerImage: 4 },
          [4, 4, 1]
        );
        _outProbePending = true;
        _outProbeN++;
      } catch (_) { /* copy unsupported on this device */ }
    }
    function _readOutputProbe() {
      if (!_outProbePending || !_outProbeBuf || _outProbeBuf.mapState !== "unmapped") return;
      _outProbePending = false;
      if (typeof _outProbeBuf.mapAsync !== "function") return;
      try {
        _outProbeBuf.mapAsync(GPUMapMode.READ).then(function () {
          try {
            // READ ALL FOUR ROWS. The copy above is [4,4,1] at bytesPerRow
            // 256, so the rows land at byte 0/256/512/768 with padding between;
            // slicing 128 bytes read row 0 only — FOUR pixels, not sixteen,
            // decided whether WGX surrendered to GLX. Three consecutive frames
            // under OUT_BLACK_EPS trigger _outputBlackSurrender(), so a dark
            // car body or a night shadow sitting on the crosshair was enough.
            // Walk each row's real bytes and skip the padding, which is zero
            // and would only ever drag `max` down.
            const px = new Uint16Array(_outProbeBuf.getMappedRange().slice(0, 1024));
            const LANES = 16;               // 4 px * RGBA, in f16 lanes
            const STRIDE = 128;             // 256 bytes / 2 bytes per lane
            let max = 0;
            for (let r = 0; r < 4; r++) {
              const base = r * STRIDE;
              for (let i = 0; i < LANES && base + i < px.length; i++) {
                // Alpha carries SSR surface tags (.35/.75/1), not light.
                // Counting it makes an opaque black patch look healthy.
                if ((i & 3) === 3) continue;
                const f = _f16to32(px[base + i]);
                if (f > max) max = f;
              }
            }
            if (max < OUT_BLACK_EPS) {
              _outBlack++;
              if (_outBlack >= OUT_BLACK_CAP) _outputBlackSurrender();
            } else _outBlack = 0;
          } catch (_) { /* probe read failed */ }
          try { _outProbeBuf.unmap(); } catch (_) { /* already unmapped */ }
        }).catch(function () { /* mapAsync rejected */ });
      } catch (_) { /* mapAsync threw */ }
    }
    function _jsStrike(where, e) {
      litPass = null; encoder = null; currentView = null;
      try { if (!_jsStrikes) Log.warn("gfx", "WGX " + where + " failed —", e); } catch (_) { /* harness */ }
      _jsStrikes++;
      if (_jsStrikes < JS_STRIKE_CAP) return;
      _lost = true;
      _rejectCapture("renderer unavailable");
      _healReset();
      try { localStorage.setItem("apex26.gfxWgxFail", where + " threw: " + ((e && e.message) || e)); } catch (_) { /* blocked storage */ }
      try { localStorage.removeItem("apex26.gfxBackendProbe"); } catch (_) { /* blocked storage */ }
      _markGlxBound();
      _surrenderTab();
    }
    function _lostDetail(info) {
      let d = "";
      try {
        const msg = info && info.message ? String(info.message).replace(/\s+/g, " ").slice(0, 160) : "";
        if (msg) d += ": " + msg;
        const ven = adapter && adapter.info && adapter.info.vendor;
        if (ven) d += "; vendor=" + ven;
      } catch (_) { /* info withheld */ }
      return d;
    }
    // iOS reports a background loss on the way BACK (webkit bug 261331), with
    // document.hidden already false: within 3 s of becoming visible it is the
    // background loss — reload, rung and pick untouched, same as hidden.
    const _nowMs = () => (typeof performance !== "undefined" && performance.now ? performance.now() : Date.now());
    let _shownAt = -1e9;
    try {
      let onShown = null, onPageShow = null;
      document.addEventListener("visibilitychange", onShown = function () { if (!document.hidden) _shownAt = _nowMs(); });
      window.addEventListener("pageshow", onPageShow = function (e) { if (e && e.persisted) _shownAt = _nowMs(); });   // bfcache return only: the FIRST load fires pageshow too
      _pageListenersOff = function () { document.removeEventListener("visibilitychange", onShown); window.removeEventListener("pageshow", onPageShow); };
    } catch (_) { /* no document events (harness) */ }
    device.lost.then(function (info) {
      if (info && info.reason === "destroyed") return;
      if (_bootAbandoned || !initActive()) return;
      // Crash latches, mirroring GLX webglcontextlost / TLX onDeviceLost: a
      // real loss while visible disarms the expensive opt-ins so the next boot
      // does not repeat the configuration that killed the device. Same
      // visibility guard — a backgrounding-driven loss is benign and must not
      // disable a feature the player deliberately turned on.
      let hidden = false;
      try { hidden = !!(typeof document !== "undefined" && document.hidden); } catch (_) { /* no document (harness) */ }
      if (!hidden && _nowMs() - _shownAt < 3000) {
        _lost = true;
        _rejectCapture("renderer unavailable");
        setTimeout(function () { try { leaveOk(); location.reload(); } catch (_) { /* harness */ } }, 300);
        return;
      }
      if (!hidden) {
        // BOTH opt-ins, not one. GLX's webglcontextlost (js/render/glx/glx.js) and
        // TLX's onDeviceLost each disarm envProbeOff AND perChunkOff; WGX wrote
        // only the second, so a visible WGX loss that escalated to a GLX
        // session-skip handed GLX a tab with the env probe still armed — the
        // expensive per-frame cube on a device that just lost its GPU. Both
        // keys are shared cross-backend state (RENDERER_LS_KEYS), which is
        // exactly why the latch has to be written by whichever backend died.
        try { localStorage.setItem("apex26.envProbeOff", "1"); } catch (_) { /* no storage (private mode): the probe stays on next boot, the pre-existing behaviour; a failed latch must not break the loss handler */ }
        try { localStorage.setItem("apex26.perChunkOff", "1"); } catch (_) { /* no storage: the tier gate is the only defence left; nothing here may throw */ }
        // Persist WHY, not just that: WebKit's info.message names the loss
        // ("GPU hang", the imgui-class setPipeline loss) where Dawn says
        // "unknown", and COPY DIAG is the only channel a phone has.
        // force: SCREENSHOTS NATIVE / 2D BLIT (_outProbeOff) must not mute a
        // dead device — forced, the call always latches _lost and climbs.
        _wgxEscalate("device lost (" + ((info && info.reason) || "unknown") + _lostDetail(info) + ")", true);
        return;
      }
      // HIDDEN-TAB LOSS IS NOT A CRASH. iOS purges the GPU resources of a
      // backgrounded tab as a matter of course; escalating here climbed the
      // rung ladder (full → lite → minimal → GLX skip) and reloaded the tab
      // while the player was away — a race discarded and a permanent
      // downgrade for putting the phone in a pocket. Stop presenting (the
      // device is gone), keep the rung, and reload once the tab is visible
      // again — still a reload, because a lost device cannot be revived in
      // place, but with the pick and the ladder untouched.
      _lost = true;
      _rejectCapture("renderer unavailable");
      try { Log.warn("gfx", "WGX device lost while hidden (" + ((info && info.reason) || "unknown") + ") — reload deferred to visibility, rung kept"); } catch (_) { /* harness */ }
      try {
        const onVisible = function () {
          if (document.hidden) return;
          document.removeEventListener("visibilitychange", onVisible);
          _reloadOnVisible = null;
          if (_bootAbandoned || !initActive()) return;
          try { leaveOk(); location.reload(); } catch (_) { /* harness */ }
        };
        document.addEventListener("visibilitychange", onVisible);
        _reloadOnVisible = onVisible;
      } catch (_) { /* no document: nothing to wait for */ }
    });

    // Uncaptured GPU errors. WebGPU does NOT throw on an invalid pipeline or
    // bind group — createRenderPipeline() returns a live-looking object and the
    // error surfaces here, asynchronously. That is precisely how this backend
    // could initialise "successfully" and then draw nothing, so the boot
    // self-test below treats anything caught here during init as fatal.
    //
    // AFTER boot the same handler is the only runtime signal this backend has —
    // and it is unbounded. An invalid pipeline or bind group errors once PER DRAW,
    // so a broken frame raises hundreds of these a second: at the `warn` console
    // threshold that is a per-frame console flood that costs more frame time than
    // the bug, and it evicts Log's 500-entry ring buffer, destroying the evidence
    // for everything else that went wrong. Log a bounded prefix and keep counting;
    // WGX.gpuErrors() carries the real total for a diagnosis.
    let _bootError = null;
    let _runtimeReady = false; // set after a successful create() return path
    const GPU_ERR_LOG_CAP = 8;
    const GPU_ERR_ESCALATE_CAP = 8;
    // The cap must span FRAMES, not one. An invalid bind on a single draw
    // errors once per draw, so eight arrive inside one frame from one freed
    // decal texture or one bad instance buffer — and the ladder reloaded the
    // phone a rung down for a defect that was gone by the next frame. Count
    // the distinct presents the errors fell in; escalate only when a flood
    // has persisted across three.
    const GPU_ERR_ESCALATE_FRAMES = 3;
    let _gpuErrFrames = 0, _gpuErrLastPresent = -1, _presentCount = 0;
    // The flood counters are a RUN, not a session total: begin() clears them
    // once GPU_ERR_QUIET_FRAMES presents pass with no error. As lifetime
    // counters, eight one-off errors in three frames hours apart (a freed-decal
    // bind, say) "persisted" and reloaded the phone a rung down mid-race
    // (2026-09-24). _gpuErrors stays this device's total WGX.gpuErrors() reports.
    const GPU_ERR_QUIET_FRAMES = 2;
    let _gpuErrRun = 0;
    try {
      // addEventListener FIRST: iOS/Safari 26.0–26.5 never fire the property
      // form (WebKit 689ebe5, Apr 2026), and WebKit's silent draw drops — a
      // lit PSO that failed its lazy Metal compile ("too complex"), a killed
      // encoder — report on this channel and nowhere else. Property fallback
      // for a device without EventTarget (the node harness's mock).
      const onGpuErr = function (ev) {
        const msg = (ev && ev.error && ev.error.message) || "gpu error";
        if (!_bootError) _bootError = msg;
        if (!_gpuFirstMsg) _gpuFirstMsg = msg;
        _gpuErrors++; _gpuErrRun++;
        if (_gpuErrLastPresent !== _presentCount) { _gpuErrLastPresent = _presentCount; _gpuErrFrames++; }
        if (_gpuErrors <= GPU_ERR_LOG_CAP) {
          try { Log.warn("gfx", "WGX GPU error #" + _gpuErrors + ":", msg); } catch (_) { /* Log absent (node VM harness): _gpuErrors still counts, which is the load-bearing part */ }
          if (_gpuErrors === GPU_ERR_LOG_CAP) {
            try { Log.warn("gfx", "WGX: further GPU errors suppressed — read the count from WGX.gpuErrors()"); } catch (_) { /* same: the suppression itself does not depend on announcing it */ }
          }
        }
        // After boot, a flood of uncaptured errors means the GPU is drawing
        // nothing while the UI still says WEBGPU. Climb the same ladder as
        // device.lost / JS-strike cap — do not keep presenting a dead backend.
        if (_runtimeReady && !_lost && _gpuErrRun >= GPU_ERR_ESCALATE_CAP
            && _gpuErrFrames >= GPU_ERR_ESCALATE_FRAMES) {
          _wgxEscalate("runtime GPU errors (" + _gpuErrRun + " over " + _gpuErrFrames + " frames)");
        }
      };
      if (typeof device.addEventListener === "function") device.addEventListener("uncapturederror", onGpuErr);
      else device.onuncapturederror = onGpuErr;
    } catch (_) { /* onuncapturederror is optional; _bootError/_gpuErrors stay 0 if we cannot hook it */ }

    let width = 0, height = 0, aspect = 1, renderScale = 1;
    // Present size (css×dpr) vs render size (×renderScale). With
    // apex26.spatialUpscale=1 and scale < 1, the canvas / soft present target
    // is FULL present size and SGSR1 reconstructs (UPSCALING-2026-09 §6–7).
    let presentW = 0, presentH = 0;
    let spatialUpscale = false;
    try {
      spatialUpscale = typeof DevFlags !== "undefined" && !!DevFlags.get("upscale");
    } catch (_) { spatialUpscale = false; }
    let lastFrame = null;

    // Per-frame scratch (reused; writeBuffer snapshots on call so reuse is safe).
    const frameData = new Float32Array(FRAME_FLOATS);
    const lightData = new Float32Array(LIGHT_FLOATS);
    const grLightData = new Float32Array(LIGHT_FLOATS);
    const _grSel = [];
    // Partial select nearest-K over _grSel — PostCommon.keepNearest (one copy for
    // GLX / WGX / TLX; swap-not-overwrite eviction).
    const _grKeepNearest = (total, k) => PostCommon.keepNearest(_grSel, total, k);
    // Per-slot CPU ring (stride = DRAW_STRIDE/4). Filled during the lit pass;
    // one writeBuffer before litPass.end() replaces hundreds of per-draw uploads.
    const DRAW_F32_STRIDE = DRAW_STRIDE >> 2;   // 64
    const drawRing = new Float32Array(MAX_DRAWS * DRAW_F32_STRIDE);
    const blitData  = new Float32Array(BLIT_BYTES / 4);
    // BlitU tone lanes (_blitParams): the stand-in the fallback blit and the boot
    // smoke tests resolve with — the knob defaults, Narkowicz at white point 1.
    const _TONE_IDS = ["acesA", "acesB", "acesC", "acesD", "acesE", "whitePoint"];
    const _TONE_STANDIN = Object.freeze({ acesA: 2.51, acesB: 0.03, acesC: 2.43, acesD: 0.59, acesE: 0.14, whitePoint: 1 });
    const skyData   = new Float32Array(WGSLChunks.SKY_UNIFORM_BYTES / 4);
    const _projZ01  = new Float32Array(16);   // Z01·P scratch (off-axis garage/setup)
    const _viewScratch = new Float32Array(16); // V = invProj·viewProj scratch
    const _grInvTmp = new Float32Array(16);   // godray invVP mul scratch (was per-frame new)
    const _instDrawOpts = { _instanced: true }; // reused; fields overwritten each draw
    const _dynOff = [0];   // single-element dynamic-offset scratch

    // Culling frame state.
    let frameViewProj = null, frameEye = null, frameCullDist = 0, frameCullFog = null;
    // Per-chunk lamp state: knob + full baked set (frame fields, cleared by
    // day), the trackLightSBO generation, and the chunkIdxSBO segment
    // allocator (WeakMap chunks-array -> {base, table} + append cursor).
    let framePerChunk = 0, frameAllLights = null, frameRoadChunkLamps = 0, frameAllLightsGen = -1;
    let _tlSrc = null, _tlStaticGen = -1, _tlCapPrev = -1, _tlGen = -1, _tlUpT = -1;
    // A VALUES-only change of the baked track set (allLightsGen: lamp flicker,
    // the warm-up ramp, a LAMPS slider) re-uploads at most this often. The
    // shipped flicker (lampFlicker 0.011-0.10, def 0.10) moves the gen EVERY
    // frame, so the whole tn × 64 B SBO (spa 869 lamps = 55 KB) went up every
    // frame — 144 times a second on a 144 Hz display — for a ≤ 2.4 Hz shimmer.
    // 30 Hz samples it at > 12× its fastest term. A new set, a re-bake or a cap
    // change still uploads at once. The full fix moves flicker into the lit
    // shaders of all three backends (a static SBO per bake).
    const TL_VALUES_DT = 1 / 30;
    // Memo for the armed-shadow-lamp position -> absolute index scan in _writeFrame.
    let _asAL = null, _asX = 0, _asY = 0, _asZ = 0, _asIdx = -1, _asGen = -1;
    let _tlLoGen = -1;   // + the lamp bake gen its LIVE-ONLY lane (cone.w) came from
    const _tlScratch = new Float32Array(TRACK_LIGHT_CAP * 16);
    let frameLights = null, frameNL = 0;   // this frame's stride-15 light array (lamp-mask cull)
    // Lamp-mask generation keys, per pass kind (0 forward/env, 1 mirror): each pass's last
    // pos.xyz + radius per ranked slot, and its light count.
    const _lmSnap = [new Float32Array(MAX_LIGHTS * 4), new Float32Array(MAX_LIGHTS * 4)], _lmSnapN = [0, 0];
    let _lmPass = 0;
    // Post-chain + FX frame extras.
    // frameVPGpu is the Z01-remapped
    // view-proj the depth buffer was rasterised with — every FX embeds it so its
    // clip-z matches the scene depth; frameInvProjW is the WebGPU-convention
    // inverse projection for SSAO view-pos reconstruction.
    const frameVPGpu = frameData.subarray(0, 16);   // FX reads the same matrix uploaded for lit draws
    const frameInvProjW = new Float32Array(16);
    let frameSunDir = null, frameSunColor = null, frameProjRaw = null,
      frameTune = null,
        frameSunVS = null, frameUpVS = null, frameHaveProj = false, frameTime = 0,
        frameAmbSky = null, frameAmbGround = null;

    // GPU objects assembled below (fail -> return null).
    let g0Layout, g1Layout, g2Layout, litLayout, litModule, skyModule, blitModule;
    let frameUBO, lightSBO, grLightSBO, drawUBO, blitUBO, skyUBO;
    let trackLightSBO, chunkIdxSBO;   // per-chunk lamps: full baked set + concat index table
    let frameBindGroup, drawBindGroup, skyBindGroup;
    let skyPipeline, blitPipeline, linearSampler, envCubeSamp;
    const _litPipelines = new Map();   // depthBias constant -> slope -> packed flags -> pipeline
    const _litPending = new WeakMap();   // leaf map -> flags whose warm is in flight (createRenderPipelineAsync)
    const _litPipelineKeys = [];       // one readable "blend|dbl|noAW|samples|dbC|dbS|decal" per minted variant (litPipelineStats)
    // Size of the variant cache at the first present() — the boundary between
    // "built during boot" and "built while driving".
    let _pipeAtFirstPresent = -1;
    let /** @type {ReturnType<typeof WGXShadow.init> | null} */ SHD = null;   // WGXShadow.init — sun/car/lamp + blocker
    let /** @type {ReturnType<typeof WGXChunked.init> | null} */ CHK = null;   // WGXChunked.init — culled chunked meshes
    let /** @type {ReturnType<typeof WGXPost.init> | null} */ PST = null;   // WGXPost.init — post pipeline build

    // Shadow-pass objects.
    let envCubeView = null, ssrView = null, _ssrPlaceView = null;   // env-probe cube + SSR placeholders until their passes run
    let _ssrReady = false;   // SSR flips true once its pass runs (env reflection is analytic-sky — no probe gate needed)
    //   so lacquered car paint mirrors the actual surroundings when the CAR ENV
    //   REFLECTION tuner is on. Off by default (carEnvCube=0 ⇒ analytic sky only). ──
    const ENV_SIZE = 64;
    const ENV_LOD_MAX = 2.5;   // wgsl-chunks.js envCube taps: rough (<= 1) * 2.5
    const ENV_CULL_M = 150;
    // Face cameras. WebGPU render-to-texture is y-DOWN (framebuffer row 0 is
    // NDC top) where GL's is y-up, so GLX's GL-correct up-vectors store every
    // face mirrored vertically here. The lit shader compensates at SAMPLE time
    // — wgsl-chunks.js flips the reflection vector's y (the same side WGX
    // compensates the shadow-map lookup on) — which is exact for the +-X/+-Z
    // faces and, for +-Y, needs the two cameras SWAPPED (a y-flipped ray
    // lands on the opposite Y face). Do not "fix" the up-vectors alone: a
    // pure rotation cannot undo a mirror.
    const ENV_FACES = [
      [[ 1, 0, 0], [0, -1, 0]], [[-1, 0, 0], [0, -1, 0]],
      [[ 0, -1, 0], [0, 0, -1]], [[ 0, 1, 0], [0, 0,  1]],   // -Y camera into slot +Y, +Y into -Y
      [[ 0, 0, 1], [0, -1, 0]], [[ 0, 0, -1], [0, -1, 0]],
    ];
    let _envPlaceView = null;                 // 1×1×6 placeholder cube view (feedback-safe during env render)
    let envCubeTex = null, envSampleView = null, envFaceViews = null;   // real probe cube + per-face render views
    let envDepthTex = null, envDepthView = null;
    let _envFrameBG = null;                    // frame group with binding4 = placeholder (used WHILE rendering the cube)
    let _activeFrameBG = null;                 // frame group draw()/drawChunked bind (main = real cube once live; env = placeholder)
    let _envProbeLive = false, _envFacesMask = 0;
    let _envEncoder = null;                    // the env face's own command encoder (submitted in envFaceEnd)
    // Saved game-frame fields while a probe face is open (GLX envFaceBegin/End).
    let _envFrame = null, _envSvVP = null, _envSvEye = null, _envSvCull = 0;
    const _envView = new Float32Array(16), _envProj = new Float32Array(16),
          _envVP = new Float32Array(16), _envVPGpu = new Float32Array(16), _envInvVP = new Float32Array(16);
    const _envTgt = [0, 0, 0];
    // BAKED LAMP POOLS: the light tile atlas + its tile indirection (1x1
    // placeholders until a bake lands) and the bake they were uploaded from.
    let _bakePlace = null, _bakeTexW = null, lampBakeView = null, _bakeSrcW = null, _bakeOffW = 0;
    let _bakeIdxW = null, lampBakeIdxView = null;
    const _bakeShScr = [0, 0, 0];
    function _halfTexW(w, h, data) {
      const tex = device.createTexture({ size: [w, h], format: "rgba16float",
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
      try { device.queue.writeTexture({ texture: tex }, data, { bytesPerRow: w * 8, rowsPerImage: h }, { width: w, height: h }); }
      catch (e) { tex.destroy(); throw e; }
      return tex;
    }
    function _syncLampBake(lb) {
      if (!lb || lb === _bakeSrcW || !lb.data || !lb.indir) return;
      let tex = null, idx = null;
      const oldView = lampBakeView, oldIdxView = lampBakeIdxView;
      try {
        tex = _halfTexW(lb.atlasW, lb.atlasH * 2, lb.data);   // diffuse + bounce
        idx = _halfTexW(lb.tilesX, lb.tilesY, lb.indir);      // tile -> slot
        lampBakeView = tex.createView(); lampBakeIdxView = idx.createView();
        _rebuildFrameBG();   // builds both groups before publishing either
      } catch (e) {
        lampBakeView = oldView; lampBakeIdxView = oldIdxView;
        if (tex) tex.destroy(); if (idx) idx.destroy();
        throw e;
      }
      const old = _bakeTexW, oldIdx = _bakeIdxW;
      _bakeTexW = tex; _bakeIdxW = idx; _bakeSrcW = lb;
      if (old) _retiredBufs.push(old);
      if (oldIdx) _retiredBufs.push(oldIdx);
    }
    // Bake off ~2 s (GLX bindLampBake _bakeOffN): rebind the placeholder, then
    // retire the light map — destroyed after this frame's submit, never while
    // a bind group recorded earlier could still reference it.
    function _freeLampBake() {
      const old = _bakeTexW, oldIdx = _bakeIdxW;
      _bakeTexW = null; lampBakeView = _bakePlace.createView(); _bakeSrcW = null;
      _bakeIdxW = null; lampBakeIdxView = _bakePlace.createView();
      _rebuildFrameBG();
      _retiredBufs.push(old);
      if (oldIdx) _retiredBufs.push(oldIdx);
    }
    let matPlaceTex = null;
    let matAlbedoView = null, matNormalView = null, matArraySamp = null;
    // Placeholder views stay alive for the device lifetime; pack tokens in
    // _matOwned* are destroyed on replace/unload (GLX deleteTexture parity).
    let matPlaceAlbedoView = null, matPlaceNormalView = null;
    let _matOwnedAlbedo = null, _matOwnedNormal = null;
    let _matBindGen = 0, _matPendingFills = 0, _matPendingBinds = 0;   // P4: async pack fills / binds held back
    let _matRequested = new Set();
    let matScaleUBO = null, matScaleData = new Float32Array(20);
    let _matAlbedoOn = false, _matNormalOn = false;
    const _matScales = new Float32Array(MAT_TEX_LAYERS);
    let _msaaCount = MSAA_COUNT, _passSamples = 1;
    let sceneMSTex = null, sceneMSView = null, depthMSTex = null, depthMSView = null;
    let pDepthResolve = null, depthResolveBG = null;
    let _gpuTimerOn = false, _gpuMs = -1, _gpuQuerySet = null, _gpuResolveBuf = null, _gpuReadBuf = null;
    let _gpuTimerEpoch = 0, _gpuFrameTimerEpoch = -1;
    let _gpuSamples = 0, _gpuSampleAt = -1;
    let identInstanceBuf = null, zeroAttrBG = null, _roadLutBG = null, _roadLutReady = false;
    let pParticle = null, pParticleAdd = null, particleBGL = null;
    // Dual particle UBO/VBO/BG — smoke then sparks both writeBuffer before
    // submit; one shared buffer left both draws seeing sparks only.
    let particleUBO = [null, null], particleVBO = [null, null], _particleCap = [0, 0];
    let _particleBG = [null, null], _particleFlip = 0;
    // Per-slot record of the batch last uploaded: { data, add, n }. A
    // dirty=false draw that lands on a slot still holding the same batch skips
    // the VBO upload (GLX _partLastAdd/_partLastN parity, keyed per ping-pong slot).
    const _particleLast = [null, null];
    const _retiredBufs = [];   // buffers replaced MID-FRAME; destroyed after the frame's submit
    let skyPipelineMS = null;

    // Blocker map objects.

    // LENS DIRT grime map: a deterministic 256×256 grime texture sampled by the
    // composite pass (GLX parity). Built once at init; the composite bind group's
    // binding 6 always references it (black 1×1 fallback when there's no canvas),
    // so the group stays valid and the knob simply no-ops.
    let _dirtView = null;

    // Scene targets (allocated on resize / size change).
    let sceneTex = null, depthTex = null, sceneView = null, depthView = null,
        blitBindGroup = null, _texW = 0, _texH = 0,
        _targetRetryAt = 0, _targetRetryW = 0, _targetRetryH = 0, _targetFails = 0,
        _targetsEver = false;   // a set was swapped in once: later builds are always scoped

    //    _buildPost; size-dependent targets + bind groups (re)built in
    //    ensureTargets). _postReady/_fxReady gate a safe fallback to the blit. ──
    let _postReady = false, _fxReady = false, _cfgWarned = false;
    let ssaoTex = null, ssaoView = null, godrayTex = null, godrayView = null,
        ssaoBlurTex = null, ssaoBlurView = null, godrayBlurTex = null, godrayBlurView = null,
        ldrTex = null, ldrView = null, ssrTex = null,
        aaTex = null, aaView = null;   // SGSR intermediate (render-size LDR)
    let _aaW = 0, _aaH = 0;
    let bloomLv = [];                 // [{tex, view, w, h}]
    let bloomDownUBO = [], bloomUpUBO = [], bloomDownBG = [], bloomUpBG = [];
    let ssaoUBO, godrayUBO, compositeUBO, fxaaUBO, ssrUBO, blurUBO, sgsrUBO;
    let ssaoBG = null, godrayBG = null, compositeBG = null, fxaaBG = null, ssrBG = null, sgsrBG = null;
    let ssaoBlurSrcBG = null, ssaoBlurDstBG = null, godrayBlurSrcBG = null, godrayBlurDstBG = null;
    let pBloomDown, pBloomUp, pSSAO, pBlur, pBlurHDR, pGodray, pComposite, pFXAA, pFXAALdr, pSGSR, pointSampler, pSSR;
    let _sgsrGather = false, _sgsrTried = false;
    // Blur dynamic-offset ring (see _buildPost BLUR block). Reset each present().
    let _blurBGL = null, _blurStride = 256, _blurSlots = 16, _blurWriteSlot = 0;
    // Per-pass CPU scratch for uniform writes (largest block is SSAO, 176 B/44 f).
    const postScratch = new Float32Array(80);

    let quadFxVBO = null, quadFxUBO = null, quadFxBG = null, fxQuadLayout = null;
    let pBlob = null, pMark = null;
    let pSkid = null, skidUBO = null, skidFxBG = null, skidVBO = null,
        _skidCap = 0, _skidScratch = null;
    let pLine = null, lineUBO = null, lineFxBG = null, lineVBO = null, _lineCap = 0;   // DRIVING LINE ribbon
    const LINE_COLS_F1 = [0.10, 0.95, 0.35, 1.00, 0.72, 0.10, 1.00, 0.12, 0.10];   // opts.cols fallback (F1 GREEN)
    const _lineU = new Float32Array(36);   // LineU: viewProj (16) + params (4) + params2 (4) + 3 colour vec4 (12)
    let pGlow = null, glowUBO = null, glowFxBG = null, glowVBO = null,
        _glowCap = 0, _glowScratch = null;
    let pDecal = null, decalUBO = null, fxDecalLayout = null;
    let pGlass = null;   // the cockpit's live mirror glass: DECAL's vs_main + fs_glass (drawMirrorGlass)
    let _fxQuadSlot = 0, _fxDecalSlot = 0, _fxQuadOverflow = 0;
    const FX_QUAD_SLOTS = 64, FX_DECAL_SLOTS = 128, FX_STRIDE = 256;
    const FX_F32_STRIDE = FX_STRIDE >> 2; // 64 — pad to minUniformBufferOffsetAlignment
    // CPU rings for blob/mark + decal. Filled per stamp; one writeBuffer each
    // in _flushLitRings() before litPass.end() (same shape as drawRing).
    const quadFxRing = new Float32Array(FX_QUAD_SLOTS * FX_F32_STRIDE);
    const decalFxRing = new Float32Array(FX_DECAL_SLOTS * FX_F32_STRIDE), _DECAL_SUN = [1, 0.95, 0.9], _DECAL_ASKY = [0.3, 0.32, 0.36], _DECAL_AGR = [0.2, 0.19, 0.18];
    const _fxQuadDynOff = [0], _fxDecalDynOff = [0];
    const fxScratch = new Float32Array(56);   // >= DECAL 224 B / 4 (PARTICLE 144 B / 4 = 36) — glow still uses this scratch
    // The particle pass's frame light + fog, captured where the lit frame block is packed.
    const _particleFrame = { sun: [1, 0.98, 0.9], ambSky: [0.3, 0.32, 0.36], ambGround: [0.2, 0.19, 0.18], fogColor: [0.5, 0.6, 0.7], fogDensity: 0 };
    // Camera-facing glow billboard corner template (mirror GLX _glowCorners).
    const _glowCorners = [[-1, 0], [1, 0], [1, 1], [-1, 0], [1, 1], [-1, 1]];

    try {
      linearSampler = device.createSampler({ magFilter: "linear", minFilter: "linear" });
      // Env-cube sampler is its own object: GLX puts 4× anisotropy on the cube
      // so grazing clearcoat rays do not over-blur. envSamp (binding 5) is
      // shared with SSR + the PCSS blocker — aniso there would smear those.
      try {
        envCubeSamp = device.createSampler({
          magFilter: "linear", minFilter: "linear", mipmapFilter: "linear",
          maxAnisotropy: 4,
        });
      } catch (_) {
        envCubeSamp = device.createSampler({
          magFilter: "linear", minFilter: "linear", mipmapFilter: "linear",
        });
      }



      // ── WGXShadow: sun/car/lamp maps + PCSS blocker (js/render/webgpu/wgx-shadow.js)
      SHD = WGXShadow.init({
        get device() { return device; },
        get lost() { return _lost; },
        DEPTH_FORMAT, SCENE_FORMAT, IDENT, Z01,
        SHADOW_VERTEX_LAYOUT, SHADOW_INSTANCE_LAYOUT,
        WGX_LITE, IS_MOBILE,
        SHADOW_SLOTS,
        mul4: _mul4,
        onBlockerFallback() { _rebuildFrameBG(); },   // async blocker refusal: rebind binding 7
        onPipeRejected(what, e) { _pipeRejected(what, e); },
        get setVB0() { return _setVB0; },
        get setVB1() { return _setVB1; },
        get drawGeom() { return _drawGeom; },
        get identInstanceBuf() { return identInstanceBuf; },
        get chunkFirstIndex() { return _chunkFirstIndex; },
        get fcPlanes() { return _fcPlanes; },
        get fcPlanesIsFrame() { return _fcPlanesIsFrame; },
        set fcPlanesIsFrame(v) { _fcPlanesIsFrame = v; },
      });

      // ── WGXChunked: culled city/props meshes + per-chunk lamps
      CHK = WGXChunked.init({
        get device() { return device; },
        get lost() { return _lost; },
        get litPass() { return litPass; },
        get activeFrameBG() { return _activeFrameBG; },
        get frameViewProj() { return frameViewProj; },
        get frameEye() { return frameEye; },
        get frameCullDist() { return frameCullDist; },
        get frameCullFog() { return frameCullFog; },
        get framePerChunk() { return framePerChunk; },
        get frameAllLights() { return frameAllLights; },
        get frameToken() { return _presentCount; },   // bumped once per begin(): LampChunks.resolve's tok (#9434)
        get frameRoadChunkLamps() { return frameRoadChunkLamps; },
        get frameNL() { return frameNL; },
        get lampPass() { return _lmPass; },
        get frameLights() { return frameLights; },
        get drawRing() { return drawRing; },
        get drawBindGroup() { return drawBindGroup; },
        get chunkIdxSBO() { return chunkIdxSBO; },
        get identInstanceBuf() { return identInstanceBuf; },
        get roadLutBG() { return _roadLutBG; },
        setRoadLutBG(v) { _roadLutBG = v; },
        setRoadLutReady(v) { _roadLutReady = v; },
        get fcPlanes() { return _fcPlanes; },
        get fcPlanesIsFrame() { return _fcPlanesIsFrame; },
        set fcPlanesIsFrame(v) { _fcPlanesIsFrame = v; },
        MAX_DRAWS, DRAW_STRIDE, DRAW_F32_STRIDE, CHUNK_IDX_CAP, LAMP_MASK_ALL,
        VERTEX_FLOATS, VERTEX_STRIDE,
        toF32, createMesh,
        freeBuf: _freeBuf,
        get mkBuffer() { return _mkBuffer; },
        get interleave() { return _interleave; },
        get expandPull() { return _expandPull; },
        get makeRoadLUT() { return _makeRoadLUT; },
        get rememberRoadLut() { return _rememberRoadLut; },
        get allocFail() { return _allocFail; },
        get attrOrZero() { return _attrOrZero; },
        get writeDraw() { return _writeDraw; },
        get drawGeom() { return _drawGeom; },
        get litOpts() { return _litOpts; },
        get setPipe() { return _setPipe; },
        get setBG0() { return _setBG0; },
        get bindLitVerts() { return _bindLitVerts; },
        get litPipeline() { return _litPipeline; },
        get dynOff() { return _dynOff; },
        allocDrawSlot() {
          if (_drawSlot >= MAX_DRAWS) return -1;
          return _drawSlot++;
        },
      });


      // Placeholder env-cube (1×1×6) + SSR (1×1) so the LIT frame bind group's new
      // bindings 4/5/6 are always valid; the env probe / SSR pass swap in real
      // views later. carReflect/ssrStrength stay 0 until then, so these are no-ops.
      const _envPlace = device.createTexture({ size: [1, 1, 6], dimension: "2d",
        format: SCENE_FORMAT, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT });
      _envPlaceView = _envPlace.createView({ dimension: "cube" });
      envCubeView = _envPlaceView;
      const _ssrPlace = device.createTexture({ size: [1, 1], format: SCENE_FORMAT,
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT });
      ssrView = _ssrPlaceView = _ssrPlace.createView();

      _dirtView = _makeDirtView();

      // Explicit bind-group layouts (needed for the dynamic-offset draw UBO).
      g0Layout = device.createBindGroupLayout({
        entries: [
          { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
            buffer: { type: "uniform" } },
          { binding: 1, visibility: GPUShaderStage.FRAGMENT,
            buffer: { type: "read-only-storage" } },
          { binding: 2, visibility: GPUShaderStage.FRAGMENT,
            texture: { sampleType: "depth" } },
          { binding: 3, visibility: GPUShaderStage.FRAGMENT,
            sampler: { type: "comparison" } },
          { binding: 4, visibility: GPUShaderStage.FRAGMENT,
            texture: { sampleType: "float", viewDimension: "cube" } },   // env probe
          { binding: 5, visibility: GPUShaderStage.FRAGMENT,
            sampler: { type: "filtering" } },                            // env/SSR sampler
          { binding: 6, visibility: GPUShaderStage.FRAGMENT,
            texture: { sampleType: "float" } },                          // SSR result
          { binding: 7, visibility: GPUShaderStage.FRAGMENT,
            texture: { sampleType: "unfilterable-float" } },             // blocker map (PCSS-lite, r32float, textureLoad)
          { binding: 8, visibility: GPUShaderStage.FRAGMENT,
            texture: { sampleType: "depth" } },                          // per-frame car shadow map
          { binding: 9, visibility: GPUShaderStage.FRAGMENT,
            texture: { sampleType: "float", viewDimension: "2d-array" } },
          { binding: 10, visibility: GPUShaderStage.FRAGMENT,
            texture: { sampleType: "float", viewDimension: "2d-array" } },
          { binding: 11, visibility: GPUShaderStage.FRAGMENT,
            sampler: { type: "filtering" } },
          { binding: 12, visibility: GPUShaderStage.FRAGMENT,
            texture: { sampleType: "depth" } },
          { binding: 13, visibility: GPUShaderStage.FRAGMENT,
            buffer: { type: "uniform" } },
          { binding: 14, visibility: GPUShaderStage.FRAGMENT,
            sampler: { type: "filtering" } },                            // env cube 4× aniso (GLX)
          { binding: 15, visibility: GPUShaderStage.FRAGMENT,
            buffer: { type: "read-only-storage" } },                     // baked track lights (per-chunk)
          { binding: 16, visibility: GPUShaderStage.FRAGMENT,
            buffer: { type: "read-only-storage" } },                     // concat per-chunk lamp indices
          { binding: 17, visibility: GPUShaderStage.FRAGMENT,
            texture: { sampleType: "float" } },                          // baked lamp pools (rgba16float atlas)
          { binding: 18, visibility: GPUShaderStage.FRAGMENT,
            texture: { sampleType: "float" } },                          // lamp-pool tile indirection (textureLoad)
        ],
      });
      g1Layout = device.createBindGroupLayout({
        entries: [
          { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
            buffer: { type: "uniform", hasDynamicOffset: true, minBindingSize: DRAW_USED_BYTES } },
        ],
      });
      g2Layout = device.createBindGroupLayout({
        entries: [
          { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
            buffer: { type: "read-only-storage", minBindingSize: 16 } },
        ],
      });
      litLayout = device.createPipelineLayout({ bindGroupLayouts: [g0Layout, g1Layout, g2Layout] });

      litModule  = device.createShaderModule({ code: WGSLChunks.LIT });
      skyModule  = device.createShaderModule({ code: WGSLChunks.SKY });
      blitModule = device.createShaderModule({ code: WGSLChunks.BLIT });

      frameUBO = device.createBuffer({ size: FRAME_BYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      lightSBO = device.createBuffer({ size: LIGHT_BYTES, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
      // God-ray march reads nearest-N lamps (GLX sorts by eye). Must NOT reuse
      // lightSBO — LIT consumes frame.lights in record order.
      grLightSBO = device.createBuffer({ size: LIGHT_BYTES, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
      // Per-chunk lamps: the WHOLE baked track set (uploaded once per bake with
      // the knob dimmer applied — per-chunk sets render raw records × knob, the
      // twilight ramp/flicker scale only the per-frame copy) + the LampChunks
      // concat index table. Static between bakes; zero per-frame upload.
      trackLightSBO = device.createBuffer({ size: TRACK_LIGHT_CAP * LIGHT_STRIDE, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
      chunkIdxSBO = device.createBuffer({ size: CHUNK_IDX_CAP * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
      _bakePlace = device.createTexture({ size: [1, 1], format: "rgba16float",
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
      lampBakeView = _bakePlace.createView(); lampBakeIdxView = _bakePlace.createView(); _bakeSrcW = null;
      drawUBO  = device.createBuffer({ size: MAX_DRAWS * DRAW_STRIDE, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      blitUBO  = device.createBuffer({ size: BLIT_BYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      skyUBO   = device.createBuffer({ size: WGSLChunks.SKY_UNIFORM_BYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });

      // NOT here — the frame group binds material, blocker and shadow resources
      // that are still null at this point. It is built at the END of init(),
      // once they all exist. (The guard in _makeFrameBGs makes this a no-op
      // rather than a throw, but calling it here at all is misleading.)
      drawBindGroup = device.createBindGroup({
        layout: g1Layout,
        // size = the DrawU slice; the dynamic offset selects the slot at draw time.
        entries: [{ binding: 0, resource: { buffer: drawUBO, offset: 0, size: DRAW_USED_BYTES } }],
      });

      // Sky pipeline — renders into the LIT pass (SCENE_FORMAT). Depth write OFF,
      // compare less-equal: SKY_VS puts the fullscreen tri at depth 1.0 (z=w), so
      // early sky paints the clear background, and late sky (opaque → sky →
      // glow) still only fills pixels the world left at the far plane — GLX
      // parity (js/render/glx/shaders/glsl-sky.js + glx.js drawSky depthMask false /
      // LEQUAL). Was "always": correct only for sky-FIRST. After late sky
      // shipped, ALWAYS overwrote the entire lit colour buffer (hall-of-mirrors
      // / melted world; cars still visible because they draw after the sky).
      // EXPLICIT shared layout — skyBindGroup is set with BOTH pipelines
      // (drawSky picks the MS variant when the lit pass is multisampled), and
      // two `layout:"auto"` pipelines are NEVER bind-group compatible, even
      // when byte-identical. With auto layouts every MSAA sky draw raised
      // "created with a default layout, and is not compatible" and killed the
      // whole frame's command buffer — invisible in this container (software
      // adapters force MSAA 1 above), broken on every real GPU running MSAA 4.
      const skyBGL = device.createBindGroupLayout({ entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
          buffer: { type: "uniform" } },
      ] });
      const skyLayout = device.createPipelineLayout({ bindGroupLayouts: [skyBGL] });
      skyPipeline = device.createRenderPipeline({
        layout: skyLayout,
        vertex: { module: skyModule, entryPoint: "vs_main" },
        fragment: { module: skyModule, entryPoint: "fs_main", targets: [{ format: SCENE_FORMAT }] },
        primitive: { topology: "triangle-list" },
        depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: false, depthCompare: "less-equal" },
      });
      if (MSAA_COUNT > 1) {
        skyPipelineMS = device.createRenderPipeline({
          layout: skyLayout,
          vertex: { module: skyModule, entryPoint: "vs_main" },
          fragment: { module: skyModule, entryPoint: "fs_main", targets: [{ format: SCENE_FORMAT }] },
          primitive: { topology: "triangle-list" },
          depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: false, depthCompare: "less-equal" },
          multisample: { count: MSAA_COUNT },
        });
      }
      skyBindGroup = device.createBindGroup({
        layout: skyBGL,
        entries: [{ binding: 0, resource: { buffer: skyUBO } }],
      });

      // Blit/tonemap pipeline — HDR scene -> swapchain.
      blitPipeline = device.createRenderPipeline({
        layout: "auto",
        vertex: { module: blitModule, entryPoint: "vs_main" },
        fragment: { module: blitModule, entryPoint: "fs_main", targets: [{ format: _presentFormat }] },
        primitive: { topology: "triangle-list" },
      });

      matPlaceTex = device.createTexture({
        size: [1, 1, MAT_TEX_LAYERS], format: "rgba8unorm",
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
      });
      // GLX dummy is explicit 128-grey (identity under albedo*tex*2). An
      // uninitialized WebGPU texture is undefined — often 0, which crushes
      // every layer, or garbage that washes the road.
      {
        const bpr = 256;
        const placePx = new Uint8Array(bpr * MAT_TEX_LAYERS);
        for (let i = 0; i < MAT_TEX_LAYERS; i++) {
          placePx[i * bpr] = placePx[i * bpr + 1] = placePx[i * bpr + 2] = 128;
          placePx[i * bpr + 3] = 255;
        }
        device.queue.writeTexture(
          { texture: matPlaceTex }, placePx,
          { bytesPerRow: bpr, rowsPerImage: 1 }, [1, 1, MAT_TEX_LAYERS]);
      }
      matPlaceAlbedoView = matPlaceTex.createView({ dimension: "2d-array" });
      matPlaceNormalView = matPlaceAlbedoView; // shared 1×1×N dummy is enough
      matAlbedoView = matPlaceAlbedoView;
      matNormalView = matPlaceNormalView;
      // maxAnisotropy 4 matches GLX (js/render/glx/glx.js applies the same cap to the
      // MAT array) and TLX (anisotropy = 4). The road is the grazing-angle
      // surface these exist for — trilinear alone smears tarmac aggregate into
      // mip mush ~20 m ahead of the car. WebGPU only allows it when all three
      // filters are "linear" (they are); a driver that still rejects the
      // descriptor falls back to the plain sampler rather than failing create().
      const _matSampDesc = {
        magFilter: "linear", minFilter: "linear", mipmapFilter: "linear",
        addressModeU: "repeat", addressModeV: "repeat",
      };
      try {
        matArraySamp = device.createSampler(Object.assign({ maxAnisotropy: 4 }, _matSampDesc));
      } catch (_) {
        matArraySamp = device.createSampler(_matSampDesc);
      }
      matScaleUBO = device.createBuffer({ size: 80, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      device.queue.writeBuffer(matScaleUBO, 0, matScaleData);
      const _ident = new Float32Array(20);
      _ident[0] = _ident[5] = _ident[10] = _ident[15] = 1;
      _ident[16] = _ident[17] = _ident[18] = 1;
      identInstanceBuf = _mkBuffer(_ident, GPUBufferUsage.VERTEX);
      // 16 vec4s: fs_main's road LUT probe always indexes 0..15. Dawn also
      // rejects a 0-byte storage binding. 512 B (not 256) so the mock-GPU
      // harness does not confuse this with the 256 B composite UBO.
      zeroAttrBG = device.createBindGroup({
        layout: g2Layout,
        entries: [{ binding: 0, resource: { buffer: _mkBuffer(new Float32Array(128), GPUBufferUsage.STORAGE) } }],
      });
      if (_timestampOk) {
        try {
          _gpuQuerySet = device.createQuerySet({ type: "timestamp", count: 2 });
          _gpuResolveBuf = device.createBuffer({ size: 16, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
          _gpuReadBuf = device.createBuffer({ size: 16, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
        } catch (_) { _timestampOk = false; /* timestamp-query feature advertised but createQuerySet failed */ }
      }


      // Frame bind group, built HERE: every resource it binds — the material
      // array + scale UBO, both shadow views, the blocker view — exists by now.
      // If this still cannot build, the guard inside leaves frameBindGroup null
      // and the self-test below refuses rather than shipping a renderer that
      // would draw nothing.
      _rebuildFrameBG();
      if (MSAA_COUNT > 1 && _Chunks.DEPTH_RESOLVE) {
        const drG0 = device.createBindGroupLayout({ entries: [
          { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "depth", multisampled: true } },
        ] });
        const drMod = device.createShaderModule({ code: _Chunks.DEPTH_RESOLVE });
        pDepthResolve = device.createRenderPipeline({
          layout: device.createPipelineLayout({ bindGroupLayouts: [drG0] }),
          vertex: { module: drMod, entryPoint: "vs_main" },
          fragment: { module: drMod, entryPoint: "fs_main", targets: [] },
          primitive: { topology: "triangle-list" },
          depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: true, depthCompare: "always" },
        });
      }
    } catch (e) {
      // Fall back to GLX on any pipeline/buffer build failure — but never
      // SILENTLY: this catch once hid a real init bug, and by the time create()
      // returns null the canvas may already hold a webgpu context, which makes
      // the GLX fallback's getContext("webgl2") fail too (blank "needs WebGL2").
      return _bootFail("init threw: " + ((e && e.message) || e));
    }

    //    built per-size in ensureTargets). A failure here only disables the
    //    post chain (present falls back to the tonemap blit) — it does NOT fail
    //    WGX.create(), so lit+sky+shadow still render. ──
    const _UCD = GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST;
    const ALPHA_BLEND = {
      color: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha", operation: "add" },
      alpha: { srcFactor: "one",       dstFactor: "one-minus-src-alpha", operation: "add" },
    };
    // Car decals: the atlas is uploaded premultiplied (createTexture), so the
    // colour is already coverage-weighted (GLX ONE / ONE_MINUS_SRC_ALPHA).
    const PREMUL_BLEND = {
      color: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" },
      alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" },
    };
    const ADD_BLEND = {
      color: { srcFactor: "one", dstFactor: "one", operation: "add" },
      alpha: { srcFactor: "one", dstFactor: "one", operation: "add" },
    };
    const fsPipe = (code, fmt, blend) => {
      const mod = device.createShaderModule({ code });
      const target = blend ? { format: fmt, blend } : { format: fmt };
      return device.createRenderPipeline({
        layout: "auto",
        vertex: { module: mod, entryPoint: "vs_main" },
        fragment: { module: mod, entryPoint: "fs_main", targets: [target] },
        primitive: { topology: "triangle-list" },
      });
    };
    function _buildPost() {
      if (PST) PST.buildPost();
    }

    function _ensureSpatial() {
      return PST ? PST.ensureSpatial() : false;
    }

    //    failure leaves _fxReady false and the FX methods no-op. ──
    // A non-gate pipeline the device refused through createRenderPipelineAsync:
    // the rejection never reaches uncapturederror, so count it here, the way
    // the sync call's validation error used to be counted (wgx-validate reads it).
    function _pipeRejected(what, e) {
      const msg = "WGX " + what + " pipeline rejected: " + ((e && e.message) || e);
      _gpuErrors++;
      if (!_gpuFirstMsg) _gpuFirstMsg = msg;
      try { Log.warn("gfx", msg); } catch (_) { /* Log absent (node VM harness) */ }
    }
    // The FX pipelines are not boot gates: they compile through
    // createRenderPipelineAsync where the device has it (off the main thread)
    // and commit together on resolve; _fxReady stays false until then, and
    // stays false on any refusal (fail closed, the FX methods no-op).
    function _buildFx() {
      if (!_Fx) return;
      try {
        const dev = device;
        const asyncP = typeof dev.createRenderPipelineAsync === "function";
        const mk = (desc) => asyncP ? dev.createRenderPipelineAsync(desc) : dev.createRenderPipeline(desc);
        // Shared unit quad (BLOB_SHADOW + MARK), aPos in -0.5..0.5 (x,z).
        const quad = new Float32Array([-0.5,-0.5, 0.5,-0.5, 0.5,0.5, -0.5,-0.5, 0.5,0.5, -0.5,0.5]);
        quadFxVBO = _mkBuffer(quad, GPUBufferUsage.VERTEX);
        const quadVL = { arrayStride: _Fx.QUAD_VERTEX_BYTES,
          attributes: [{ shaderLocation: 0, offset: 0, format: "float32x2" }] };
        // Blob + mark share a dynamic-offset uniform ring (both are 144 B).
        fxQuadLayout = device.createBindGroupLayout({
          entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
            buffer: { type: "uniform", hasDynamicOffset: true, minBindingSize: _Fx.BLOB_SHADOW_UNIFORM_BYTES } }],
        });
        quadFxUBO = device.createBuffer({ size: FX_QUAD_SLOTS * FX_STRIDE, usage: _UCD });
        quadFxBG = device.createBindGroup({ layout: fxQuadLayout,
          entries: [{ binding: 0, resource: { buffer: quadFxUBO, offset: 0, size: _Fx.BLOB_SHADOW_UNIFORM_BYTES } }] });
        const _fxMS = MSAA_COUNT > 1 ? { multisample: { count: MSAA_COUNT } } : {};
        const stampPipe = (code) => {
          const mod = device.createShaderModule({ code });
          return mk({
            layout: device.createPipelineLayout({ bindGroupLayouts: [fxQuadLayout] }),
            vertex: { module: mod, entryPoint: "vs_main", buffers: [quadVL] },
            fragment: { module: mod, entryPoint: "fs_main", targets: [{ format: SCENE_FORMAT, blend: ALPHA_BLEND }] },
            primitive: { topology: "triangle-list", cullMode: "none" },
            // Coplanar road decals: bias toward the camera (GL polygonOffset(-4,-8)).
            depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: false, depthCompare: "less-equal",
              depthBias: -2, depthBiasSlopeScale: -2, depthBiasClamp: 0 },
            ..._fxMS,
          });
        };
        const qBlob = stampPipe(_Fx.BLOB_SHADOW);
        const qMark = stampPipe(_Fx.MARK);

        // Skid: single batched draw, prebuilt world-space vertex buffer (stride 36).
        const skidMod = device.createShaderModule({ code: _Fx.SKID });
        const qSkid = mk({
          layout: "auto",
          vertex: { module: skidMod, entryPoint: "vs_main", buffers: [{ arrayStride: _Fx.SKID_VERTEX_BYTES,
            attributes: [
              { shaderLocation: 0, offset: 0,  format: "float32x3" },
              { shaderLocation: 1, offset: 12, format: "float32x2" },
              { shaderLocation: 2, offset: 20, format: "float32x4" },
            ] }] },
          fragment: { module: skidMod, entryPoint: "fs_main", targets: [{ format: SCENE_FORMAT, blend: ALPHA_BLEND }] },
          primitive: { topology: "triangle-list", cullMode: "none" },
          depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: false, depthCompare: "less-equal",
            depthBias: -2, depthBiasSlopeScale: -2, depthBiasClamp: 0 },
          ..._fxMS,
        });
        skidUBO = device.createBuffer({ size: _Fx.SKID_UNIFORM_BYTES, usage: _UCD });

        // Driving line: one triangle-strip over a per-circuit world-space
        // buffer (stride 28, DrivingLine.STRIDE = 7 floats). Same depth/blend
        // state as the skid trail — it sits on the road and never writes depth.
        const lineMod = device.createShaderModule({ code: _Fx.LINE });
        const qLine = mk({
          layout: "auto",
          vertex: { module: lineMod, entryPoint: "vs_main", buffers: [{ arrayStride: _Fx.LINE_VERTEX_BYTES,
            attributes: [
              { shaderLocation: 0, offset: 0,  format: "float32x3" },
              { shaderLocation: 1, offset: 12, format: "float32" },
              { shaderLocation: 2, offset: 16, format: "float32" },
              { shaderLocation: 3, offset: 20, format: "float32" },
              { shaderLocation: 4, offset: 24, format: "float32" },
            ] }] },
          fragment: { module: lineMod, entryPoint: "fs_main", targets: [{ format: SCENE_FORMAT, blend: ALPHA_BLEND }] },
          primitive: { topology: "triangle-strip", cullMode: "none" },
          depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: false, depthCompare: "less-equal",
            depthBias: -2, depthBiasSlopeScale: -2, depthBiasClamp: 0 },
          ..._fxMS,
        });
        lineUBO = device.createBuffer({ size: _Fx.LINE_UNIFORM_BYTES, usage: _UCD });

        // Glow: additive camera-facing halos, rebuilt each frame (stride 36).
        const glowMod = device.createShaderModule({ code: _Fx.GLOW });
        const qGlow = mk({
          layout: "auto",
          vertex: { module: glowMod, entryPoint: "vs_main", buffers: [{ arrayStride: _Fx.GLOW_VERTEX_BYTES,
            attributes: [
              { shaderLocation: 0, offset: 0,  format: "float32x2" },
              { shaderLocation: 1, offset: 8,  format: "float32x3" },
              { shaderLocation: 2, offset: 20, format: "float32x3" },
              { shaderLocation: 3, offset: 32, format: "float32" },
            ] }] },
          // Alpha masked (GLX drawGlow parity): additive halos writing a=1.0
          // saturated the scene-alpha SSR car-paint tag under lamp glow.
          fragment: { module: glowMod, entryPoint: "fs_main", targets: [{
            format: SCENE_FORMAT, blend: ADD_BLEND,
            writeMask: GPUColorWrite.RED | GPUColorWrite.GREEN | GPUColorWrite.BLUE,
          }] },
          primitive: { topology: "triangle-list", cullMode: "none" },
          depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: false, depthCompare: "less-equal" },   // no bias
          ..._fxMS,
        });
        glowUBO = device.createBuffer({ size: _Fx.GLOW_UNIFORM_BYTES, usage: _UCD });

        // Decal: textured atlas quad; dynamic-offset uniform ring + per-texture BG.
        fxDecalLayout = device.createBindGroupLayout({
          entries: [
            { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
              buffer: { type: "uniform", hasDynamicOffset: true, minBindingSize: _Fx.DECAL_UNIFORM_BYTES } },
            { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "float" } },
            { binding: 2, visibility: GPUShaderStage.FRAGMENT, sampler: { type: "filtering" } },
          ],
        });
        const decalMod = device.createShaderModule({ code: _Fx.DECAL });
        // Group 1 = the lit pass's frame group (g0Layout): the decal's sun-map
        // shadow and lamp-pool terms read the same FrameU and textures.
        const qDecal = mk({
          layout: device.createPipelineLayout({ bindGroupLayouts: [fxDecalLayout, g0Layout] }),
          vertex: { module: decalMod, entryPoint: "vs_main", buffers: [{ arrayStride: _Fx.DECAL_VERTEX_BYTES,
            attributes: [
              { shaderLocation: 0, offset: 0,  format: "float32x3" },
              { shaderLocation: 1, offset: 12, format: "float32x3" },
              { shaderLocation: 2, offset: 24, format: "float32x2" },
            ] }] },
          fragment: { module: decalMod, entryPoint: "fs_main", targets: [{
            format: SCENE_FORMAT, blend: PREMUL_BLEND,
            writeMask: GPUColorWrite.RED | GPUColorWrite.GREEN | GPUColorWrite.BLUE,
          }] },
          primitive: { topology: "triangle-list", cullMode: "none" },
          depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: false, depthCompare: "less-equal" },
          ..._fxMS,
        });
        // THE LIVE MIRROR GLASS beside it: the same module, layout and vertex
        // buffer, fs_glass OPAQUE — no blend, all four channels (alpha 1 is
        // the SSR "not car paint" tag), depth written under the lit pass's
        // less-equal. Built eagerly so wgx-validate's Dawn pass sees it; its
        // own try (and own catch on the async path), so a refusal costs the
        // glass (fallback) and never the FX.
        let qGlass = null;
        try {
          qGlass = mk({
            layout: device.createPipelineLayout({ bindGroupLayouts: [fxDecalLayout] }),
            vertex: { module: decalMod, entryPoint: "vs_main", buffers: [{ arrayStride: _Fx.DECAL_VERTEX_BYTES,
              attributes: [
                { shaderLocation: 0, offset: 0,  format: "float32x3" },
                { shaderLocation: 1, offset: 12, format: "float32x3" },
                { shaderLocation: 2, offset: 24, format: "float32x2" },
              ] }] },
            fragment: { module: decalMod, entryPoint: "fs_glass", targets: [{ format: SCENE_FORMAT, writeMask: GPUColorWrite.ALL }] },
            primitive: { topology: "triangle-list", cullMode: "none" },
            depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: true, depthCompare: "less-equal" },
            ..._fxMS,
          });
          if (asyncP) qGlass = qGlass.catch((e) => { _pipeRejected("glass", e); return null; });
        } catch (_) { qGlass = null; }
        decalUBO = device.createBuffer({ size: FX_DECAL_SLOTS * FX_STRIDE, usage: _UCD });
        let qParticle = null, qParticleAdd = null;
        if (_Fx.PARTICLE) {
          const pMod = device.createShaderModule({ code: _Fx.PARTICLE });
          const pVert = { module: pMod, entryPoint: "vs_main", buffers: [{ arrayStride: _Fx.PARTICLE_VERTEX_BYTES,
            attributes: [
              { shaderLocation: 0, offset: 0,  format: "float32x2" },
              { shaderLocation: 1, offset: 8,  format: "float32x3" },
              { shaderLocation: 2, offset: 20, format: "float32x3" },
              { shaderLocation: 3, offset: 32, format: "float32" },
              { shaderLocation: 4, offset: 36, format: "float32" },
            ] }] };
          const pPrim = { topology: "triangle-list", cullMode: "none" };
          const pDepth = { format: DEPTH_FORMAT, depthWriteEnabled: false, depthCompare: "less-equal" };
          // EXPLICIT shared layout (same reason as the sky pair above):
          // drawParticles builds ONE bind group and sets pParticleAdd for
          // sparks — with auto layouts every additive spark draw raised
          // "default layout … not compatible" and invalidated the frame.
          particleBGL = device.createBindGroupLayout({ entries: [
            { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
              buffer: { type: "uniform" } },
          ] });
          const pLayout = device.createPipelineLayout({ bindGroupLayouts: [particleBGL] });
          // Both particle pipelines mask alpha — GLX brackets drawParticles in
          // setAlphaWrite(false)/(true) precisely so smoke/sparks over the car
          // can't drag the scene-alpha SSR paint tag off its value (pDecal
          // above carries the same mask).
          const pMask = GPUColorWrite.RED | GPUColorWrite.GREEN | GPUColorWrite.BLUE;
          qParticle = mk({
            layout: pLayout,
            vertex: pVert,
            fragment: { module: pMod, entryPoint: "fs_main", targets: [{ format: SCENE_FORMAT, blend: ALPHA_BLEND, writeMask: pMask }] },
            primitive: pPrim,
            depthStencil: pDepth,
            ..._fxMS,
          });
          // GLX drawParticles switches to ONE/ONE for sparks. The shader already
          // premultiplies when U.eyeAdd.w=1; alpha-blend + alpha=1 would REPLACE
          // the HDR scene instead of adding.
          qParticleAdd = mk({
            layout: pLayout,
            vertex: pVert,
            fragment: { module: pMod, entryPoint: "fs_main", targets: [{ format: SCENE_FORMAT, blend: ADD_BLEND, writeMask: pMask }] },
            primitive: pPrim,
            depthStencil: pDepth,
            ..._fxMS,
          });
          particleUBO[0] = device.createBuffer({ size: _Fx.PARTICLE_UNIFORM_BYTES, usage: _UCD });
          particleUBO[1] = device.createBuffer({ size: _Fx.PARTICLE_UNIFORM_BYTES, usage: _UCD });
          // Static layout — valid for BOTH pipelines (explicit shared layout).
          _particleBG[0] = device.createBindGroup({
            layout: particleBGL,
            entries: [{ binding: 0, resource: { buffer: particleUBO[0] } }],
          });
          _particleBG[1] = device.createBindGroup({
            layout: particleBGL,
            entries: [{ binding: 0, resource: { buffer: particleUBO[1] } }],
          });
        }
        const commit = (r) => {
          if (_lost || device !== dev) return;   // the device died or was replaced while it compiled
          [pBlob, pMark, pSkid, pLine, pGlow, pDecal, pGlass] = r;
          if (_Fx.PARTICLE) { pParticle = r[7]; pParticleAdd = r[8]; }
          skidFxBG = device.createBindGroup({ layout: pSkid.getBindGroupLayout(0),
            entries: [{ binding: 0, resource: { buffer: skidUBO } }] });
          lineFxBG = device.createBindGroup({ layout: pLine.getBindGroupLayout(0),
            entries: [{ binding: 0, resource: { buffer: lineUBO } }] });
          glowFxBG = device.createBindGroup({ layout: pGlow.getBindGroupLayout(0),
            entries: [{ binding: 0, resource: { buffer: glowUBO } }] });
          _fxReady = true;
        };
        const qs = [qBlob, qMark, qSkid, qLine, qGlow, qDecal, qGlass, qParticle, qParticleAdd];
        if (!asyncP) { commit(qs); return; }
        Promise.all(qs).then((r) => {
          try { commit(r); } catch (_) { _fxReady = false; }
        }, (e) => { _fxReady = false; _pipeRejected("FX", e); });
      } catch (_) { _fxReady = false; /* FX stay no-ops; lit/sky/shadow still run */ }
    }
    // Minimal rung: leave the post chain unbuilt. pComposite stays null, so
    // ensureTargets allocates ONLY scene+depth+blit (no ssao/godray/bloom/ldr
    // aux targets) and present() takes the tonemap blit — that is the
    // bulk of the discretionary target bytes the device that just died was
    // carrying. FX stay: they record into the lit pass and own no targets.
    PST = WGXPost.init({
      get device() { return device; },
      get presentFormat() { return _presentFormat; },
      get Post() { return _Post; },
      POST_HDR_FORMAT, SCENE_FORMAT, SSAO_FORMAT, LDR_FORMAT,
      WGX_MINIMAL, WGX_LITE,
      get UCD() { return _UCD; },
      get ADD_BLEND() { return ADD_BLEND; },
      get fsPipe() { return fsPipe; },
      get pBloomDown() { return pBloomDown; }, set pBloomDown(v) { pBloomDown = v; },
      get pBloomUp() { return pBloomUp; }, set pBloomUp(v) { pBloomUp = v; },
      get pSSAO() { return pSSAO; }, set pSSAO(v) { pSSAO = v; },
      get pSSR() { return pSSR; }, set pSSR(v) { pSSR = v; },
      get pGodray() { return pGodray; }, set pGodray(v) { pGodray = v; },
      get pBlur() { return pBlur; }, set pBlur(v) { pBlur = v; },
      get pBlurHDR() { return pBlurHDR; }, set pBlurHDR(v) { pBlurHDR = v; },
      get pComposite() { return pComposite; }, set pComposite(v) { pComposite = v; },
      get pFXAA() { return pFXAA; }, set pFXAA(v) { pFXAA = v; },
      get pFXAALdr() { return pFXAALdr; }, set pFXAALdr(v) { pFXAALdr = v; },
      get pSGSR() { return pSGSR; }, set pSGSR(v) { pSGSR = v; },
      get pointSampler() { return pointSampler; }, set pointSampler(v) { pointSampler = v; },
      get ssaoUBO() { return ssaoUBO; }, set ssaoUBO(v) { ssaoUBO = v; },
      get blurUBO() { return blurUBO; }, set blurUBO(v) { blurUBO = v; },
      get godrayUBO() { return godrayUBO; }, set godrayUBO(v) { godrayUBO = v; },
      get compositeUBO() { return compositeUBO; }, set compositeUBO(v) { compositeUBO = v; },
      get fxaaUBO() { return fxaaUBO; }, set fxaaUBO(v) { fxaaUBO = v; },
      get ssrUBO() { return ssrUBO; }, set ssrUBO(v) { ssrUBO = v; },
      get sgsrUBO() { return sgsrUBO; }, set sgsrUBO(v) { sgsrUBO = v; },
      get _blurBGL() { return _blurBGL; }, set _blurBGL(v) { _blurBGL = v; },
      get _blurStride() { return _blurStride; }, set _blurStride(v) { _blurStride = v; },
      get _blurSlots() { return _blurSlots; }, set _blurSlots(v) { _blurSlots = v; },
      get _sgsrTried() { return _sgsrTried; }, set _sgsrTried(v) { _sgsrTried = v; },
      get _sgsrGather() { return _sgsrGather; }, set _sgsrGather(v) { _sgsrGather = v; },
      // An SGSR variant passed its error scope after setSpatialUpscale already
      // sized the canvas without it: re-split render/present size now.
      onSpatialReady() { if (!_lost && spatialUpscale) { resize(); _syncSpatialAa(); } },
      // The async post chain landed after the first target set was built
      // without its aux targets: the next ensureTargets rebuilds at the same
      // size (transactionally) with them.
      get lost() { return _lost; },
      onPostReady() { if (!_lost) _texW = 0; },
      onPipeRejected(what, e) { _pipeRejected(what, e); },
    });

    if (!WGX_MINIMAL) {
      _buildPost();
      if (spatialUpscale) _ensureSpatial();
    }
    _buildFx();

    function _litPipeline(opts, warm) {
      const blend = !!(opts && opts.alpha !== undefined && opts.alpha < 1);
      const dbl   = !!(opts && opts.doubleSided);
      // Scene alpha is the SSR car-paint tag, written by OPAQUE draws only: ANY
      // blended draw masks alpha writes (GLX draw() / TLX tsl-lit parity), and
      // noAlphaWrite stays the explicit opt-out for opaque FX quads.
      const noAW  = blend || !!(opts && opts.noAlphaWrite);
      // Optional always-pass (opts.decal). The road must NOT use this —
      // stamping ribbon depth clips walls/tyres drawn later. Floor/terrain
      // punch a LUT hole; the road uses less-equal (no GL-sized bias)
      // and still writes depth so skyLate cannot erase it.
      // noDepthTest lands on the SAME state: GLX spells it gl.disable(DEPTH_TEST)
      // around one draw (the garage floor reflection, mirrored UNDER the floor);
      // here depthCompare "always" is that, and the blend above already keeps
      // depthWriteEnabled false, so the opaque draws recorded after it in this
      // pass overwrite it exactly as they do on GLX.
      const decal = !!(opts && (opts.decal || opts.noDepthTest || opts.depthCompare === "always"));
      const samples = _passSamples | 0 || 1;
      // opts.depthBias is GL-style [factor, units] (gfx.js contract; GLX passes
      // it straight to gl.polygonOffset(factor, units), TLX to
      // polygonOffsetFactor/Units). The two APIs spell the SAME offset:
      //   GL:     o = factor * DZ       + units      * r
      //   WebGPU: o = SlopeScale * maxSlope + depthBias * r
      // so factor -> depthBiasSlopeScale (a float) and units -> depthBias (an
      // integer: GPUDepthBias is an [EnforceRange] long). Both `r`s are the
      // format's minimum resolvable difference (2^-24 for a 24-bit unorm
      // depth24plus; exponent-relative when the adapter backs depth24plus with
      // depth32float, e.g. Metal — exactly what GL does on that hardware), so
      // the units carry over 1:1 with no rescale. three's own WebGPU backend
      // maps polygonOffsetUnits/Factor the same way. These were once swapped
      // (factor as the constant), giving every biased WGX draw the other mix.
      // tests/unit/webgpu-lifecycle.test.mjs ("GL depthBias ...") pins it.
      const db = (opts && opts.depthBias && opts.depthBias.length >= 2) ? opts.depthBias : null;
      const dbC = db ? Math.round(db[1]) : 0;   // GL units  -> depthBias (constant, integer)
      const dbS = db ? +db[0] || 0 : 0;         // GL factor -> depthBiasSlopeScale (float)
      // NESTED key: dbC -> dbS -> packed flags. A single packed int truncated
      // the bias with |0 and gave (bias + 32) an 8-bit lane, so any |bias| >= 32
      // wrapped into its neighbour's lane and two biases could share one
      // pipeline; a Map level per bias cannot collide at any value. The string
      // key that fixed that was rebuilt and discarded on every one of the ~320
      // draws in a frame — the leaf lookup here allocates nothing on a hit.
      const flags = (blend ? 1 : 0) | (dbl ? 2 : 0) | (noAW ? 4 : 0) | (decal ? 8 : 0) | (samples << 4);
      let byS = _litPipelines.get(dbC);
      if (!byS) { byS = new Map(); _litPipelines.set(dbC, byS); }
      let byF = byS.get(dbS);
      if (!byF) { byF = new Map(); byS.set(dbS, byF); }
      let p = byF.get(flags);
      if (p) return p;
      if (warm && _litPending.has(byF) && _litPending.get(byF).has(flags)) return null;
      const target = {
        format: SCENE_FORMAT,
        writeMask: noAW
          ? (GPUColorWrite.RED | GPUColorWrite.GREEN | GPUColorWrite.BLUE)
          : GPUColorWrite.ALL,
      };
      if (blend) target.blend = {
        color: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha", operation: "add" },
        alpha: { srcFactor: "one",       dstFactor: "one-minus-src-alpha", operation: "add" },
      };
      const depthStencil = {
        format: DEPTH_FORMAT,
        depthWriteEnabled: !blend,
        depthCompare: decal ? "always" : "less-equal",
      };
      if (db) {
        depthStencil.depthBias = dbC;
        depthStencil.depthBiasSlopeScale = dbS;
        depthStencil.depthBiasClamp = 0;
      }
      const desc = {
        layout: litLayout,
        vertex: { module: litModule, entryPoint: "vs_main", buffers: [VERTEX_POS_LAYOUT, INSTANCE_LAYOUT] },
        fragment: { module: litModule, entryPoint: "fs_main", targets: [target] },
        // GLX default: CCW front, cull back. But WebGPU flips NDC-Y → framebuffer-Y
        // relative to WebGL (framebuffer origin is top-left, y-down), which REVERSES
        // the apparent triangle winding vs GLX. The scene matrices carry no Y-flip
        // (Z01 only remaps z), so GLX's CCW-front meshes present as CW here — declaring
        // frontFace:"cw" restores GLX's exact face selection. Without it, cull:back
        // removes the faces you should see and keeps the interior back faces, so solid
        // boxes (buildings) render hollow — you see through the front wall to the inside.
        // It also fixes the fs_main @builtin(front_facing) two-sided normal flip, which
        // was inverted for the same reason. Translucent (blend) draws must NOT
        // write depth (GLX draw() parity): a 35%-alpha ghost car in the depth
        // buffer culls the cars/props drawn after it, and lands in the depth
        // texture as a solid wall for the SSAO/SSR post passes.
        primitive: { topology: "triangle-list", cullMode: dbl ? "none" : "back", frontFace: "cw" },
        depthStencil,
        multisample: { count: samples },
      };
      const key = (blend ? 1 : 0) + "|" + (dbl ? 1 : 0) + "|" + (noAW ? 1 : 0) + "|" + samples
                + "|" + dbC + "|" + dbS + "|" + (decal ? 1 : 0);
      // THE WARM COMPILES OFF THE MAIN THREAD. createRenderPipelineAsync resolves
      // once the variant is ready to draw with no further delay (MDN); the sync
      // call below makes Dawn compile it before returning. A draw that needs the
      // variant before its promise settles still mints it synchronously, and the
      // settled one is then dropped: first-use behaviour is unchanged.
      if (warm && device.createRenderPipelineAsync) {
        let pend = _litPending.get(byF);
        if (!pend) { pend = new Set(); _litPending.set(byF, pend); }
        pend.add(flags);
        device.createRenderPipelineAsync(desc).then((ap) => {
          if (_lost || byF.has(flags)) return;
          byF.set(flags, ap);
          _litPipelineKeys.push(key);
        }, () => { /* the lazy path still covers it, and reports a real error there */ })
          .finally(() => pend.delete(flags));
        return null;
      }
      p = device.createRenderPipeline(desc);
      byF.set(flags, p);
      // Readable variant list for litPipelineStats, built on the MISS path only
      // (nine of these exist for the life of the device).
      _litPipelineKeys.push(key);
      return p;
    }

    let _swapCopyable = _capPref != null || (!_outProbeOff && !WGX_LITE);
    // Set by _capEncode when a capture needs COPY_SRC and the swapchain has
    // not got it; consumed at the TOP of begin(), the only point in the frame
    // where reconfiguring cannot expire a texture already recorded against.
    let _wantCopyable = false;
    function _configureCanvas() {
      if (!ctx || !device) return null;
      try {
        // COPY_SRC on the drawable is only ever read by tooling
        // (capturePixels / the boot swapchain self-test). A copyable
        // swapchain can cost direct-to-display compositing on some
        // implementations, so a LITE (phone / WebKit) canvas is
        // RENDER_ATTACHMENT only; a capture pick, the desktop self-test, or a
        // later capturePixels() (which reconfigures once) adds it.
        ctx.configure({
          device, format, alphaMode: "opaque",
          usage: GPUTextureUsage.RENDER_ATTACHMENT | (_swapCopyable ? GPUTextureUsage.COPY_SRC : 0),
        });
        return null;
      } catch (e) {
        return "canvas configure threw: " + ((e && e.message) || e);
      }
    }
    function _ensureSoftPresent() {
      if (!_softGpu || width < 1 || height < 1) return;
      // Soft blit readback matches the canvas: present size when SGSR is live,
      // else render size (legacy bilinear stretch via the 2D putImageData path).
      const sw = wantSpatialUpscale() ? presentW : width;
      const sh = wantSpatialUpscale() ? presentH : height;
      if (sw < 1 || sh < 1) return;
      if (softPresentTex && _softW === sw && _softH === sh) return;
      try {
        if (softPresentTex) softPresentTex.destroy();
        softPresentTex = device.createTexture({
          size: [sw, sh], format: LDR_FORMAT,
          usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC |
                 GPUTextureUsage.TEXTURE_BINDING,
        });
        softPresentView = softPresentTex.createView();
        _softW = sw; _softH = sh;
      } catch (e) {
        try { Log.warn("gfx", "WGX soft present target failed —", e); } catch (_) { /* harness */ }
        softPresentTex = null; softPresentView = null;
      }
    }
    function _acquirePresentView() {
      if (_softGpu) {
        _ensureSoftPresent();
        return softPresentView || null;
      }
      return ctx.getCurrentTexture().createView();
    }
    function _softDisplayEncode() {
      if (!_softGpu || !_displayCtx || !softPresentTex || !encoder) return null;
      // A software map can lag many frames. Never allocate another full-frame
      // staging buffer until the current one has mapped or failed; the next
      // rendered frame will naturally become the newest readback.
      if (_softHold || _softDisplayPending) return null;
      let buf = null;
      try {
        const w = _softW || width, h = _softH || height;
        if (w < 2 || h < 2) return null;
        const bpr = (w * 4 + 255) & ~255;
        buf = device.createBuffer({
          size: bpr * h, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
        });
        encoder.copyTextureToBuffer(
          { texture: softPresentTex },
          { buffer: buf, bytesPerRow: bpr, rowsPerImage: h },
          [w, h, 1]
        );
        _softBlitSeq++;
        _softDisplayPending = true;
        _softDisplaySince = _softNow();
        return { buf, bpr, w, h, seq: _softBlitSeq, epoch: _softDisplayEpoch, sceneGen: _softSceneGen };
      } catch (_) {
        try { if (buf) buf.destroy(); } catch (_) { /* partial encode */ }
        return null;
      }
    }
    function _softDisplayFinish(cap) {
      if (!cap) return;
      const { buf, bpr, w, h, seq, epoch, sceneGen } = cap;
      // Only the NEWEST read releases the gate: an abandoned one settling late
      // must not clear the flag of the read that replaced it (#11828).
      const release = function () { if (seq === _softBlitSeq) _softDisplayPending = false; };
      if (!_displayCtx) {
        try { buf.destroy(); } catch (_) { /* device dying */ }
        release();
        return;
      }
      const finish = function () {
        try {
          buf.mapAsync(GPUMapMode.READ).then(function () {
            try {
              const src = new Uint8Array(buf.getMappedRange());
              // A resize can complete while mapAsync is pending. Drain/destroy
              // the old buffer, but never paint its stale dimensions.
              if (epoch === _softDisplayEpoch && seq === _softBlitSeq &&
                  _displayCanvas && _displayCanvas.width === w && _displayCanvas.height === h) {
                let maxPx = 0;
                if (!_softImg || _softImg.width !== w || _softImg.height !== h) {
                  _softImg = _displayCtx.createImageData(w, h);
                }
                const img = _softImg;
                const d = img.data, rowBytes = w * 4;
                // Row copies + a strided alpha pass + a 1-in-16 brightness sample
                // replaced a 4-read/4-write loop per pixel (every frame on software).
                for (let y = 0; y < h; y++) d.set(src.subarray(y * bpr, y * bpr + rowBytes), y * rowBytes);
                for (let i = 3; i < d.length; i += 4) d[i] = 255;   // putImageData needs opaque pixels
                for (let i = 0; i < d.length; i += 64) { const v = d[i] + d[i + 1] + d[i + 2]; if (v > maxPx) maxPx = v; }
                _softLastMaxPx = maxPx;
                if (maxPx >= 8) {
                  _displayCtx.putImageData(img, 0, 0);
                  _softShownGen = sceneGen;
                  _softLastSkip = "";
                  _softBlitNotify(seq);
                } else {
                  _softLastSkip = "dim";
                }
              } else {
                _softLastSkip = epoch !== _softDisplayEpoch ? "epoch"
                  : (seq !== _softBlitSeq ? "seq" : "size");
              }
            } catch (_) { /* 2D blit failed */ }
            try { buf.unmap(); buf.destroy(); } catch (_) { /* device dying */ }
            release();
          }, function () {
            try { buf.destroy(); } catch (_) { /* device dying */ }
            release();
          });
        } catch (_) {
          try { buf.destroy(); } catch (_) { /* device dying */ }
          release();
        }
      };
      try {
        device.queue.onSubmittedWorkDone().then(finish, finish);
      } catch (_) { finish(); }
    }
    function _softDisplayAbort(cap) {
      if (!cap) return;
      try { cap.buf.destroy(); } catch (_) { /* submit rejected / device dying */ }
      _softDisplayPending = false;
    }
    function _softBlitNotify(seq) {
      _softBlitShown = seq;
      const keep = [];
      const ws = _softPresentWaiters.splice(0);
      for (let i = 0; i < ws.length; i++) {
        try {
          if (!ws[i](seq)) keep.push(ws[i]);
        } catch (_) { /* harness waiter */ }
      }
      for (let j = 0; j < keep.length; j++) _softPresentWaiters.push(keep[j]);
    }
    function holdSoftPresent(on) {
      if (on === undefined) return _softHold;
      _softHold = !!on;
      try {
        if (typeof sessionStorage === "undefined") return _softHold;
        if (_softHold) sessionStorage.setItem("apex26.wgxHoldPresent", "1");
        else sessionStorage.removeItem("apex26.wgxHoldPresent");
      } catch (_) { /* private mode */ }
      return _softHold;
    }
    function invalidateSoftPresent() {
      if (!_softGpu) return;
      // Bump generation only. Do NOT destroy the in-flight MAP_READ buffer —
      // that hangs the next mapAsync on SwiftShader (measured). Do NOT bump
      // epoch either: the in-flight copy must be allowed to land so pending
      // can clear; awaitSoftPresent ignores it when shownGen < needGen.
      _softSceneGen++;
    }
    function softPresentState() {
      return {
        seq: _softBlitSeq, shown: _softBlitShown, pending: _softDisplayPending,
        hold: _softHold,
        epoch: _softDisplayEpoch, sceneGen: _softSceneGen, shownGen: _softShownGen,
        lastMaxPx: _softLastMaxPx, lastSkip: _softLastSkip,
        display: _displayCanvas ? [_displayCanvas.width, _displayCanvas.height] : null,
        tex: [_softW, _softH],
      };
    }
    function awaitSoftPresent(timeoutMs) {
      if (!_softGpu || !_displayCtx) return Promise.resolve(_softBlitShown);
      // A waiter needs a blit encoded at/after the current scene generation
      // (bumped by snapCam), not a second encode after that blit. Requiring
      // seq > _softBlitSeq timed out when the chase map was already in flight.
      const needGen = _softSceneGen;
      const shown0 = _softBlitShown;
      if (shown0 > 0 && _softShownGen >= needGen) return Promise.resolve(shown0);
      const ms = timeoutMs != null ? timeoutMs : 15000;
      return new Promise(function (resolve, reject) {
        let waiter = null;
        const timer = setTimeout(function () {
          const i = _softPresentWaiters.indexOf(waiter);
          if (i >= 0) _softPresentWaiters.splice(i, 1);
          reject(new Error("awaitSoftPresent timeout after " + ms + " ms"));
        }, ms);
        waiter = function (seq) {
          if (_softShownGen >= needGen || (shown0 === 0 && seq > 0)) {
            try { clearTimeout(timer); } catch (_) { /* harness */ }
            resolve(seq);
            return true;
          }
          return false;
        };
        _softPresentWaiters.push(waiter);
      });
    }
    function wantSpatialUpscale() {
      // Fail closed: without a compiled SGSR pipeline the canvas must stay at
      // render size — a present-size canvas with a render-size scene letterboxes.
      return spatialUpscale && renderScale < 0.98 && !!pSGSR;
    }
    function setSpatialUpscale(on) {
      spatialUpscale = !!on;
      if (spatialUpscale) _ensureSpatial();
      resize();
      _syncSpatialAa();
      return spatialUpscale;
    }
    function getSpatialUpscale() { return spatialUpscale; }
    function getSpatialUpscaleGather() { return !!_sgsrGather; }
    function resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, WGX_MINIMAL ? 1 : (WGX_LITE ? 1.5 : 2));
      // Clamp to the device's texture ceiling: a 5K/6K display at DPR 2 walks
      // past the 8192 default, and every ensureTargets() alloc (and the
      // swapchain itself) then fails into a silent per-frame retry loop.
      const maxDim = (device.limits && device.limits.maxTextureDimension2D) || 8192;
      const css = _cssSizeCache.read();
      let pw = Math.max(1, Math.round(css.width * dpr));
      let ph = Math.max(1, Math.round(css.height * dpr));
      if (_cssSizeCache?.photoSize) { pw = _cssSizeCache.photoSize.width; ph = _cssSizeCache.photoSize.height; }
      // CLAMP UNIFORMLY. Clamping each axis on its own changed the RATIO, not
      // just the resolution, and `aspect = w / h` below feeds every projection
      // matrix and the frustum cull distance. The ceiling is lower than it
      // looks: requestDevice() asks for no requiredLimits, so
      // maxTextureDimension2D is the WebGPU DEFAULT 8192 on every
      // implementation — an Apple-silicon ADAPTER reports 16384, the DEVICE we
      // asked for does not. With dpr capped at 2 that starts clipping at 4097
      // CSS px: a 6K panel in a scaled HiDPI mode, or a window spanned across
      // several 4K monitors. GLX (MAX_TEXTURE_SIZE / MAX_RENDERBUFFER_SIZE)
      // and TLX (its backend's limit) clamp the same way now. One scale factor
      // keeps the picture correct, just smaller.
      if (pw > maxDim || ph > maxDim) {
        const k = Math.min(maxDim / pw, maxDim / ph);
        pw = Math.max(1, Math.floor(pw * k));
        ph = Math.max(1, Math.floor(ph * k));
      }
      if (presentW > 1 && presentH > 1 && Math.abs(pw - presentW) <= 1 && Math.abs(ph - presentH) <= 1) {
        pw = presentW; ph = presentH;
      }
      let rw = Math.max(1, Math.round(pw * renderScale));
      let rh = Math.max(1, Math.round(ph * renderScale));
      // 1px CSS/DPR jitter must not rebuild the swapchain. Reconfigure wipes
      // to black and the 2D #game to transparent (white shell flashing through).
      if (width > 1 && height > 1 && Math.abs(rw - width) <= 1 && Math.abs(rh - height) <= 1) {
        rw = width; rh = height;
      }
      presentW = pw; presentH = ph;
      // Upscale path: canvas = present (full), scene targets = render (scaled).
      // Off or scale≈1: canvas = render (legacy browser / soft bilinear stretch).
      const up = wantSpatialUpscale();
      const cw = up ? pw : rw;
      const ch = up ? ph : rh;
      const sizeChanged = canvas.width !== cw || canvas.height !== ch ||
        (_displayCanvas && (_displayCanvas.width !== cw || _displayCanvas.height !== ch));
      if (sizeChanged) {
        _cssApplying = true;
        try {
          _softDisplayEpoch++;
          canvas.width = cw; canvas.height = ch;
          // WebGPU: changing the canvas drawing-buffer size INVALIDATES the
          // configured swapchain. Reconfigure on every buffer-size change.
          if (ctx) {
            const _cfgErr = _configureCanvas();
            if (_cfgErr) try { if (!_cfgWarned) { _cfgWarned = true; Log.warn("gfx", "WGX canvas configure failed —", _cfgErr); } } catch (_) { /* harness */ }
            else _cfgWarned = false;
          }
          if (_softGpu && _displayCanvas) {
            _displayCanvas.width = cw;
            _displayCanvas.height = ch;
          }
        } finally {
          _cssApplying = false;
        }
      }
      width = rw; height = rh; aspect = rw / rh;
      if (_softGpu) _ensureSoftPresent();
    }
    function setRenderScale(s) {
      s = Math.max(0.5, Math.min(1, s));
      if (Math.abs(s - renderScale) < 0.02) return false;
      renderScale = s;
      resize();
      _syncSpatialAa();
      return true;
    }

    // (Re)allocate the HDR scene target + depth on size change.
    // Frame bind group (group 0 for the LIT pass) — rebuilt whenever a bound view
    // changes: the SSR result texture is resize-dependent, and the env cube swaps
    // from placeholder to real when the probe runs.
    function _makeFrameBGs(nextSsrView) {
      // EVERY binding, not just frameUBO. WebGPU rejects a bind group whose
      // resource is null — Safari's message is "Member GPUBufferBinding.buffer
      // is required and must be an instance of GPUBuffer". init() calls
      // _rebuildFrameBG() straight after the UBOs are made, ~90 lines BEFORE
      // matScaleUBO, the material views, the blocker view and both extra
      // shadow views exist; guarding only some of them aborts WGX on a real
      // device (iPhone, Safari 26.6). The WebGPU mock in
      // tests/unit/webgpu-lifecycle.test.mjs does not validate bind groups.
      //
      // Bailing is safe: this is a rebuild, and the callers that matter re-run
      // it once their resource lands (env probe, setMaterialMaps, and the
      // explicit call at the end of init).
      if (!g0Layout || !frameUBO || !lightSBO || !matScaleUBO) return;
      if (!SHD.shadowView || !SHD.shadowSampler || !linearSampler || !envCubeSamp || !nextSsrView) return;
      if (!SHD.blockerView || !SHD.carShadowView || !SHD.lampShadowView) return;
      if (!matAlbedoView || !matNormalView || !matArraySamp || !lampBakeView || !lampBakeIdxView) return;
      const base = (cubeView) => ({
        layout: g0Layout,
        entries: [
          { binding: 0, resource: { buffer: frameUBO } },
          { binding: 1, resource: { buffer: lightSBO } },
          { binding: 2, resource: SHD.shadowView },
          { binding: 3, resource: SHD.shadowSampler },
          { binding: 4, resource: cubeView },
          { binding: 5, resource: linearSampler },
          { binding: 6, resource: nextSsrView },
          { binding: 7, resource: SHD.blockerView },
          { binding: 8, resource: SHD.carShadowView },
          { binding: 9, resource: matAlbedoView },
          { binding: 10, resource: matNormalView },
          { binding: 11, resource: matArraySamp },
          { binding: 12, resource: SHD.lampShadowView },
          { binding: 13, resource: { buffer: matScaleUBO } },
          { binding: 14, resource: envCubeSamp },
          { binding: 15, resource: { buffer: trackLightSBO } },
          { binding: 16, resource: { buffer: chunkIdxSBO } },
          { binding: 17, resource: lampBakeView },
          { binding: 18, resource: lampBakeIdxView },
        ],
      });
      // Main group binds the real cube once the probe is live; the env-render group
      // ALWAYS binds the placeholder so a face is never sampled while it is the render
      // target (read/write feedback — undefined behaviour). draw() picks via _activeFrameBG.
      return {
        main: device.createBindGroup(base(envCubeView)),
        env: device.createBindGroup(base(_envPlaceView || envCubeView)),
      };
    }
    function _rebuildFrameBG() {
      const groups = _makeFrameBGs(ssrView);
      if (!groups) return;
      const prevEnvBG = _envFrameBG;
      frameBindGroup = groups.main;
      _envFrameBG = groups.env;
      if (!_activeFrameBG) _activeFrameBG = frameBindGroup;
      else if (_activeFrameBG === prevEnvBG) _activeFrameBG = _envFrameBG;
      else _activeFrameBG = frameBindGroup;
    }
    function _applySwapFrameBGs(next) {
      const groups = _makeFrameBGs(next.ssrView || _ssrPlaceView);
      if (!groups) return;
      const prevEnvBG = _envFrameBG;
      const prevActive = _activeFrameBG;
      frameBindGroup = groups.main;
      _envFrameBG = groups.env;
      if (!prevActive) _activeFrameBG = frameBindGroup;
      else if (prevActive === prevEnvBG) _activeFrameBG = _envFrameBG;
      else _activeFrameBG = frameBindGroup;
    }

    function _destroyTargetSet(t) {
      if (!t) return;
      const textures = [t.sceneTex, t.depthTex, t.ssaoTex, t.godrayTex, t.ldrTex, t.ssrTex,
        t.ssaoBlurTex, t.godrayBlurTex, t.sceneMSTex, t.depthMSTex, t.aaTex];
      for (let i = 0; i < textures.length; i++) if (textures[i]) textures[i].destroy();
      const levels = t.bloomLv || [];
      for (let i = 0; i < levels.length; i++) levels[i].tex.destroy();
      const buffers = (t.bloomDownUBO || []).concat(t.bloomUpUBO || []);
      for (let i = 0; i < buffers.length; i++) buffers[i].destroy();
    }

    // SGSR intermediate at render size + bind group. Separate from the
    // transactional scene set so toggling the flag (same render size) does
    // not rebuild HDR/bloom — only allocate/destroy aaTex.
    function _syncSpatialAa() {
      if (!device || width < 1 || height < 1) return;
      const wantUp = !!(pSGSR && sgsrUBO && wantSpatialUpscale());
      if (wantUp) {
        if (aaTex && aaView && sgsrBG && _aaW === width && _aaH === height) return;
        try {
          if (aaTex) { try { aaTex.destroy(); } catch (_) { /* prior */ } aaTex = null; aaView = null; }
          aaTex = device.createTexture({
            size: [width, height], format: LDR_FORMAT,
            usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
          });
          aaView = aaTex.createView();
          _aaW = width; _aaH = height;
          sgsrBG = device.createBindGroup({
            layout: pSGSR.getBindGroupLayout(0),
            entries: [
              { binding: 0, resource: aaView },
              { binding: 1, resource: linearSampler },
              { binding: 2, resource: { buffer: sgsrUBO } },
            ],
          });
        } catch (_) {
          try { if (aaTex) aaTex.destroy(); } catch (_) { /* partial */ }
          aaTex = null; aaView = null; sgsrBG = null; _aaW = 0; _aaH = 0;
        }
      } else if (aaTex || sgsrBG) {
        try { if (aaTex) aaTex.destroy(); } catch (_) { /* prior */ }
        aaTex = null; aaView = null; sgsrBG = null; _aaW = 0; _aaH = 0;
      }
    }

    // A RESIZE's target set is built inside error scopes and swapped in only
    // when both pop clean. createTexture / createBindGroup never THROW on an
    // out-of-memory or validation error — they return an invalid object and
    // report a GPUError (W3C WebGPU §22 "Errors & Debugging",
    // https://www.w3.org/TR/webgpu/#errors-and-debugging; pushErrorScope
    // filters "validation" / "out-of-memory" / "internal", popErrorScope
    // resolves null when the scope caught nothing:
    // https://developer.mozilla.org/en-US/docs/Web/API/GPUDevice/pushErrorScope).
    // So the try/catch below never saw memory pressure: the invalid set was
    // swapped in, every pass errored, and the GPU-error ladder reloaded the tab
    // a rung down. Now the old set keeps rendering until the verdict lands
    // (the _texW/_texH mismatch path present() already handles), a clean set
    // swaps in at the next frame, and a failed one is destroyed and the size
    // waits out the same cooldown a thrown failure does. The FIRST build has no
    // set to keep, so it is not deferred (its errors still reach the ladder).
    // Every LATER build is scoped even with no set alive (a shrink that freed
    // first, or its retries): begin() returns false while the verdict is out,
    // and a failure counts toward TARGET_DARK_MAX instead of swapping in an
    // invalid set (#11342 R1).
    let _pendingTargets = null;   // { next, w, h, state: "wait" | "ok" | "bad" }
    function _scopedTargets(next) {
      const p = { next, w: width, h: height, state: "wait" };
      _pendingTargets = p;
      const vPop = device.popErrorScope(), oPop = device.popErrorScope();   // LIFO: validation, then OOM
      Promise.all([vPop, oPop]).then(([vErr, oErr]) => {
        const err = vErr || oErr;
        p.state = err ? "bad" : "ok";
        if (err) Log.warn("gfx", "WGX target realloc " + p.w + "x" + p.h + " failed (" + (oErr ? "out-of-memory" : "validation") + "): " + (err.message || err) + (sceneView ? " — keeping the previous set" : " — no set to draw"));
      }, () => { p.state = "bad"; });
    }
    // A device that cannot hold this size's scene + depth + MSAA set failed it
    // every second for ever, allocating and destroying the whole set each time.
    // Back off 1 s → 30 s over consecutive failures AT THE SAME SIZE, and stop
    // after TARGET_RETRY_MAX of them (the previous set keeps rendering); a new
    // size starts the count again, and a success clears it (_swapTargets).
    // WITH NO SET AT ALL (the first allocation, or a shrink that freed first)
    // there is no previous set to keep rendering: begin() returns false before
    // any strike/heal path, so the canvas stayed black for ever (#9038 row 1).
    // TARGET_DARK_MAX failures (~3 s of backoff) escalate down the ladder like
    // a device loss; `force` because capture mode must not freeze a dead canvas.
    const TARGET_RETRY_MAX = 8, TARGET_RETRY_CAP_MS = 30000, TARGET_DARK_MAX = 3;
    function _targetFailed(w, h) {
      _targetFails = (_targetRetryW === w && _targetRetryH === h) ? _targetFails + 1 : 1;
      _targetRetryW = w; _targetRetryH = h;
      if (!sceneView && _targetFails >= TARGET_DARK_MAX) {
        _wgxEscalate("target alloc " + w + "x" + h + " failed " + _targetFails + " times with no set to draw", true);
        return;
      }
      if (_targetFails >= TARGET_RETRY_MAX) {
        _targetRetryAt = Infinity;
        Log.warn("gfx", "WGX target realloc " + w + "x" + h + " failed " + _targetFails + " times — keeping the previous set until the size changes");
      } else _targetRetryAt = Date.now() + Math.min(TARGET_RETRY_CAP_MS, 1000 * 2 ** (_targetFails - 1));
    }
    function ensureTargets() {
      if (width < 1 || height < 1) return;
      if (_pendingTargets) {
        const p = _pendingTargets;
        if (p.state === "wait") return;   // keep rendering through the current set
        _pendingTargets = null;
        if (p.state === "ok" && p.w === width && p.h === height) { _swapTargets(p.next); return; }
        _destroyTargetSet(p.next);        // failed, or the size moved on while it was checked
        if (p.state === "bad") _targetFailed(p.w, p.h);
      }
      if (sceneTex && _texW === width && _texH === height) {
        _syncSpatialAa();
        return;
      }
      // Keep rendering through the old transactional target set after a failed
      // resize, but avoid rebuilding and discarding a scene pair every frame.
      // A new size retries immediately; the same size retries after a short
      // cooldown so a transient memory-pressure failure can still recover.
      if (_targetRetryW === width && _targetRetryH === height && Date.now() < _targetRetryAt) return;
      // SHRINK FREES FIRST. Allocating the smaller set while the larger one is
      // still alive peaks at old+new; on a phone that OOM'd the shrink,
      // TARGET_RETRY_MAX then pinned the large set while renderScale read 0.5
      // (BrowserStack iPhone 2026-10-21: 0.75 slower than 1.0, return to 0.5
      // never recovered to the pre-switch fps). Growing still keeps the old
      // set until the new one pops clean (scoped path below).
      if (sceneTex && _texW > 0 && _texH > 0 && (_texW * _texH > width * height)) {
        const old = { sceneTex, depthTex, ssaoTex, godrayTex, ldrTex, ssrTex,
          ssaoBlurTex, godrayBlurTex, bloomLv, bloomDownUBO, bloomUpUBO, sceneMSTex, depthMSTex };
        sceneTex = null; depthTex = null; sceneMSTex = null; depthMSTex = null;
        sceneMSView = null; depthMSView = null; depthResolveBG = null;
        sceneView = null; depthView = null; blitBindGroup = null;
        ssaoTex = null; godrayTex = null; ssaoBlurTex = null; godrayBlurTex = null;
        ldrTex = null; ssrTex = null;
        ssaoView = null; godrayView = null; ssaoBlurView = null; godrayBlurView = null;
        // ssrView may be the old ssrTex's view: back to the 1×1 placeholder, and
        // drop the frame groups built on it, so a failed follow-up alloc binds nothing destroyed.
        ldrView = null; ssrView = _ssrPlaceView;
        frameBindGroup = null; _envFrameBG = null; _activeFrameBG = null;
        bloomLv = []; bloomDownUBO = []; bloomUpUBO = [];
        bloomDownBG = []; bloomUpBG = [];
        ssaoBG = null; ssaoBlurSrcBG = null; ssaoBlurDstBG = null;
        godrayBlurSrcBG = null; godrayBlurDstBG = null;
        godrayBG = null; compositeBG = null; fxaaBG = null; ssrBG = null;
        _postReady = false; _ssrReady = false; _texW = 0; _texH = 0;
        _destroyTargetSet(old);
      }
      const halfW = Math.max(1, width >> 1), halfH = Math.max(1, height >> 1);
      const next = { bloomLv: [], bloomDownUBO: [], bloomUpUBO: [],
        bloomDownBG: [], bloomUpBG: [], postReady: false, ssrReady: false };
      const scoped = (!!sceneTex || _targetsEver) && typeof device.pushErrorScope === "function" &&
                     typeof device.popErrorScope === "function";
      if (scoped) { device.pushErrorScope("out-of-memory"); device.pushErrorScope("validation"); }
      try {
        next.sceneTex = device.createTexture({
          size: [width, height], format: SCENE_FORMAT,
          // COPY_SRC because _queueOutputProbe() does copyTextureToBuffer() on
          // this texture. Without it that copy is a VALIDATION error, not a
          // throw — the `catch` around the copy never fires, the encoder goes
          // invalid, finish() yields an error command buffer and queue.submit
          // drops THE WHOLE FRAME including the blit to the swapchain. The
          // probe is armed only when `!_outProbeOff && !WGX_LITE`, i.e. headed
          // desktop Chrome/Edge/Firefox on a hardware adapter — never under
          // Playwright, never on iOS, never on the macOS census (its headless
          // UA forces soft-present), so nothing we run could have caught it.
          usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING
               | GPUTextureUsage.COPY_SRC });
        next.depthTex = device.createTexture({
          size: [width, height], format: DEPTH_FORMAT,
          usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
        next.sceneView = next.sceneTex.createView();
        next.depthView = next.depthTex.createView();
        next.depthSampleView = next.depthTex.createView({ aspect: "depth-only" });
        if (_msaaCount > 1) {
          next.sceneMSTex = device.createTexture({
            size: [width, height], format: SCENE_FORMAT, sampleCount: _msaaCount,
            usage: _transientRenderUsage() });   // P6: clear + discard + resolve into sceneTex — memoryless on tilers
          next.depthMSTex = device.createTexture({
            size: [width, height], format: DEPTH_FORMAT, sampleCount: _msaaCount,
            usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
          next.sceneMSView = next.sceneMSTex.createView();
          next.depthMSView = next.depthMSTex.createView();
        }
        next.blitBindGroup = device.createBindGroup({
          layout: blitPipeline.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: next.sceneView },
            { binding: 1, resource: linearSampler },
            { binding: 2, resource: { buffer: blitUBO } },
          ],
        });

        // A missing post pipeline keeps the safe tonemap blit path. The scene
        // pair still swaps transactionally.
        if (!pComposite) {
          /* frame bind groups built at swap — not here (G318) */
        } else {
          next.ssaoTex = device.createTexture({ size: [halfW, halfH], format: SSAO_FORMAT,
            usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
          next.ssaoBlurTex = device.createTexture({ size: [halfW, halfH], format: SSAO_FORMAT,
            usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
          next.godrayTex = device.createTexture({ size: [halfW, halfH], format: POST_HDR_FORMAT,
            usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
          next.godrayBlurTex = device.createTexture({ size: [halfW, halfH], format: POST_HDR_FORMAT,
            usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
          next.ldrTex = device.createTexture({ size: [width, height], format: LDR_FORMAT,
            usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
          next.ssaoView = next.ssaoTex.createView();
          next.ssaoBlurView = next.ssaoBlurTex.createView();
          next.godrayView = next.godrayTex.createView();
          next.godrayBlurView = next.godrayBlurTex.createView();
          next.ldrView = next.ldrTex.createView();
          // Wet-road SSR renders at HALF RES (the SSAO/godray pattern): the
          // 24-step march runs on 4× fewer pixels and the target costs a
          // quarter of the old full-res allocation — GLX never allocates one
          // at all (its SSR is inline in the composite shader), and COMPOSITE
          // reads binding 8 through linearSampler, so the upsample is the
          // same free bilinear the godray add already uses. The march reads
          // the FULL-res scene + depth (correct — half-res output, full-res
          // inputs). On the mobile tier skip it entirely: binding 6 keeps the
          // 1×1 placeholder, whose .a is 0, and the LIT SSR block documents
          // that as the exact no-op case. Wet road on a phone falls back to
          // the analytic sky reflection.
          if (!WGX_LITE) {
            next.ssrTex = device.createTexture({ size: [halfW, halfH], format: SCENE_FORMAT,
              usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
            next.ssrView = next.ssrTex.createView();
          }

          let bw = halfW, bh = halfH;
          for (let i = 0; i < BLOOM_MAX_LEVELS; i++) {
            if (i > 0) { bw = Math.max(1, bw >> 1); bh = Math.max(1, bh >> 1); }
            if (i > 0 && (bw < 4 || bh < 4)) break;
            const tex = device.createTexture({ size: [bw, bh], format: POST_HDR_FORMAT,
              usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
            const level = { tex, view: null, w: bw, h: bh };
            next.bloomLv.push(level);   // take ownership before createView can throw
            level.view = tex.createView();
          }
          const nLv = next.bloomLv.length;
          for (let i = 0; i < nLv; i++) {
            const ubo = device.createBuffer({ size: _Post.BLOOM_DOWN_UNIFORM_BYTES,
              usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
            next.bloomDownUBO.push(ubo);
            next.bloomDownBG.push(device.createBindGroup({
              layout: pBloomDown.getBindGroupLayout(0),
              entries: [
                { binding: 0, resource: i === 0 ? next.sceneView : next.bloomLv[i - 1].view },
                { binding: 1, resource: linearSampler },
                { binding: 2, resource: { buffer: ubo } },
              ],
            }));
          }
          for (let i = 0; i < nLv - 1; i++) {
            const ubo = device.createBuffer({ size: _Post.BLOOM_UP_UNIFORM_BYTES,
              usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
            next.bloomUpUBO.push(ubo);
            next.bloomUpBG.push(device.createBindGroup({
              layout: pBloomUp.getBindGroupLayout(0),
              entries: [
                { binding: 0, resource: next.bloomLv[i + 1].view },
                { binding: 1, resource: linearSampler },
                { binding: 2, resource: { buffer: ubo } },
              ],
            }));
          }
          next.ssaoBG = device.createBindGroup({
            layout: pSSAO.getBindGroupLayout(0),
            entries: [
              { binding: 0, resource: next.depthSampleView },
              { binding: 1, resource: pointSampler },
              { binding: 2, resource: { buffer: ssaoUBO } },
            ],
          });
          next.ssaoBlurSrcBG = device.createBindGroup({
            layout: _blurBGL || pBlur.getBindGroupLayout(0),
            entries: [
              { binding: 0, resource: next.ssaoView },
              { binding: 1, resource: linearSampler },
              { binding: 2, resource: { buffer: blurUBO, offset: 0, size: _Post.BLUR_UNIFORM_BYTES } },
            ],
          });
          next.ssaoBlurDstBG = device.createBindGroup({
            layout: _blurBGL || pBlur.getBindGroupLayout(0),
            entries: [
              { binding: 0, resource: next.ssaoBlurView },
              { binding: 1, resource: linearSampler },
              { binding: 2, resource: { buffer: blurUBO, offset: 0, size: _Post.BLUR_UNIFORM_BYTES } },
            ],
          });
          next.godrayBlurSrcBG = device.createBindGroup({
            layout: _blurBGL || pBlurHDR.getBindGroupLayout(0),
            entries: [
              { binding: 0, resource: next.godrayView },
              { binding: 1, resource: linearSampler },
              { binding: 2, resource: { buffer: blurUBO, offset: 0, size: _Post.BLUR_UNIFORM_BYTES } },
            ],
          });
          next.godrayBlurDstBG = device.createBindGroup({
            layout: _blurBGL || pBlurHDR.getBindGroupLayout(0),
            entries: [
              { binding: 0, resource: next.godrayBlurView },
              { binding: 1, resource: linearSampler },
              { binding: 2, resource: { buffer: blurUBO, offset: 0, size: _Post.BLUR_UNIFORM_BYTES } },
            ],
          });
          next.godrayBG = device.createBindGroup({
            layout: pGodray.getBindGroupLayout(0),
            entries: [
              { binding: 0, resource: next.depthSampleView },
              { binding: 1, resource: pointSampler },
              { binding: 2, resource: SHD.shadowView },
              { binding: 3, resource: SHD.shadowSampler },
              { binding: 4, resource: SHD.lampShadowView },
              { binding: 5, resource: { buffer: godrayUBO } },
              { binding: 6, resource: { buffer: grLightSBO } },
            ],
          });
          next.compositeBG = device.createBindGroup({
            layout: pComposite.getBindGroupLayout(0),
            entries: [
              { binding: 0, resource: next.sceneView },
              { binding: 1, resource: next.bloomLv[0].view },
              { binding: 2, resource: next.ssaoView },
              { binding: 3, resource: next.godrayView },
              { binding: 4, resource: linearSampler },
              { binding: 5, resource: { buffer: compositeUBO } },
              { binding: 6, resource: _dirtView },   // LENS DIRT grime map (built once at init)
              // Scene depth for flare sunVis occlusion + SSAO bilateral upsample.
              { binding: 7, resource: next.depthSampleView },
              { binding: 8, resource: next.ssrView || _ssrPlaceView },
            ],
          });
          next.fxaaBG = device.createBindGroup({
            layout: pFXAA.getBindGroupLayout(0),
            entries: [
              { binding: 0, resource: next.ldrView },
              { binding: 1, resource: linearSampler },
              { binding: 2, resource: { buffer: fxaaUBO } },
            ],
          });
          if (pSSR && next.ssrView) {
            next.ssrBG = device.createBindGroup({
              layout: pSSR.getBindGroupLayout(0),
              entries: [
                { binding: 0, resource: next.sceneView },
                { binding: 1, resource: next.depthSampleView },
                { binding: 2, resource: linearSampler },
                { binding: 3, resource: pointSampler },
                { binding: 4, resource: { buffer: ssrUBO } },
              ],
            });
            next.ssrReady = true;
          }
          // Frame bind groups are built in _swapTargets from the swapped views
          // (G318: a mid-await _rebuildFrameBG must not be clobbered by a stale set).
          next.postReady = true;
        }
      } catch (_) {
        // Alloc/bind of the new size failed: keep the previous target set
        // and retry after a cooldown (same-size) or immediately (new size).
        if (scoped) { device.popErrorScope().catch(() => {}); device.popErrorScope().catch(() => {}); }
        _destroyTargetSet(next);
        _targetFailed(width, height);
        return;
      }
      if (scoped) { _scopedTargets(next); return; }
      _swapTargets(next);
    }

    function _swapTargets(next) {
      const old = { sceneTex, depthTex, ssaoTex, godrayTex, ldrTex, ssrTex,
        ssaoBlurTex, godrayBlurTex, bloomLv, bloomDownUBO, bloomUpUBO, sceneMSTex, depthMSTex };
      sceneTex = next.sceneTex; depthTex = next.depthTex;
      sceneMSTex = next.sceneMSTex || null; depthMSTex = next.depthMSTex || null;
      sceneMSView = next.sceneMSView || null; depthMSView = next.depthMSView || null;
      depthResolveBG = null;   // depthMSView changed — recreate on next present
      sceneView = next.sceneView; depthView = next.depthView;
      blitBindGroup = next.blitBindGroup;
      ssaoTex = next.ssaoTex || null; godrayTex = next.godrayTex || null;
      ssaoBlurTex = next.ssaoBlurTex || null; godrayBlurTex = next.godrayBlurTex || null;
      ldrTex = next.ldrTex || null; ssrTex = next.ssrTex || null;
      ssaoView = next.ssaoView || null; godrayView = next.godrayView || null;
      ssaoBlurView = next.ssaoBlurView || null; godrayBlurView = next.godrayBlurView || null;
      ldrView = next.ldrView || null; ssrView = next.ssrView || _ssrPlaceView;   // never the old set's view: it is destroyed below (#11703)
      bloomLv = next.bloomLv; bloomDownUBO = next.bloomDownUBO;
      bloomUpUBO = next.bloomUpUBO; bloomDownBG = next.bloomDownBG;
      bloomUpBG = next.bloomUpBG; ssaoBG = next.ssaoBG || null;
      ssaoBlurSrcBG = next.ssaoBlurSrcBG || null; ssaoBlurDstBG = next.ssaoBlurDstBG || null;
      godrayBlurSrcBG = next.godrayBlurSrcBG || null; godrayBlurDstBG = next.godrayBlurDstBG || null;
      godrayBG = next.godrayBG || null; compositeBG = next.compositeBG || null;
      fxaaBG = next.fxaaBG || null; ssrBG = next.ssrBG || null;
      _applySwapFrameBGs(next);
      _postReady = next.postReady;
      _ssrReady = next.ssrReady;
      _texW = width; _texH = height;
      _targetRetryAt = 0; _targetFails = 0; _targetsEver = true;
      _destroyTargetSet(old);
      _syncSpatialAa();
    }

    // Geometry is uploaded with queue.writeBuffer, NOT createBuffer({
    // mappedAtCreation:true}). mappedAtCreation needs a client-visible mapping
    // as large as the WHOLE buffer, and Dawn throws when that allocation fails:
    // measured on a live device as "createBuffer failed, size (208) is too large
    // for the implementation when mappedAtCreation == true" for EVERY mesh in
    // the track — a 208-BYTE buffer failing is an exhausted mappable pool, not a
    // size limit, and the 35 MB chunked scenery buffer is what exhausted it.
    // (PlayCanvas #6676 and pixijs #10404 are the same failure on real GPUs
    // under memory pressure.) writeBuffer stages through Dawn's own ring buffer
    // in bounded chunks, so peak mappable demand no longer tracks mesh size.
    function _mkBuffer(data, usage) {
      const size = (data.byteLength + 3) & ~3;   // writeBuffer: size multiple of 4
      const buf = device.createBuffer({ size, usage: usage | GPUBufferUsage.COPY_DST });
      try {
        if (data.byteLength === size) {
          device.queue.writeBuffer(buf, 0, data);
        } else {
          // Odd tail (an index count that leaves a 2-byte remainder): writeBuffer
          // wants a 4-multiple, so pad through a scratch view rather than round
          // the count and read past the array.
          const pad = new Uint8Array(size);
          pad.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
          device.queue.writeBuffer(buf, 0, pad);
        }
      } catch (e) {
        // The caller cannot own this buffer until the helper returns, including
        // failures while allocating/copying the CPU pad rather than uploading it.
        try { buf.destroy(); } catch (_) { /* already invalid */ }
        throw e;
      }
      return buf;
    }

    const _mipPipes = new Map();
    let _mipSamp = null;
    // One pipeline per target format. _mipPrewarm builds it off the render path
    // (createRenderPipelineAsync) when a mip-mapped target is created: census 289
    // caught WGX compiling it mid-race on the first env face (envFaceEnd).
    let _mipMod = null;
    function _mipPipeDesc(format) {
      const code = `
@group(0) @binding(0) var src : texture_2d<f32>;
@group(0) @binding(1) var samp : sampler;
@vertex fn vs_main(@builtin(vertex_index) vi : u32) -> @builtin(position) vec4<f32> {
  var p = array<vec2<f32>, 3>(vec2<f32>(-1.0,-1.0), vec2<f32>(3.0,-1.0), vec2<f32>(-1.0,3.0));
  return vec4<f32>(p[vi], 0.0, 1.0);
}
@fragment fn fs_main(@builtin(position) pos : vec4<f32>) -> @location(0) vec4<f32> {
  // dest pixel → UV over the FULL source. pos is dest-framebuffer pixels;
  // textureDimensions(src) is the PARENT mip. Dividing by src size (the old
  // formula) only read the top-left quadrant, so every MAT/env mip was a
  // zoomed corner — tarmac went to a washed smear vs GLX generateMipmap.
  let srcSize = vec2<f32>(textureDimensions(src));
  let dstSize = max(floor(srcSize * 0.5), vec2<f32>(1.0));
  return textureSampleLevel(src, samp, pos.xy / dstSize, 0.0);
}`;
      if (!_mipMod) _mipMod = device.createShaderModule({ code });
      return {
        layout: "auto",
        vertex: { module: _mipMod, entryPoint: "vs_main" },
        fragment: { module: _mipMod, entryPoint: "fs_main", targets: [{ format }] },
        primitive: { topology: "triangle-list" },
      };
    }
    function _mipPrewarm(format) {
      if (!device || _mipPipes.has(format) || !device.createRenderPipelineAsync) return;
      try {
        device.createRenderPipelineAsync(_mipPipeDesc(format))
          .then((p) => { if (!_mipPipes.has(format)) _mipPipes.set(format, p); })
          .catch(() => { /* the sync path in _generateMips still builds it */ });
      } catch (_) { /* ditto */ }
    }
    // intoEnc: record the ladder into a caller's open encoder (no submit of its own) — the mirror folds it into the
    // submit that wrote level 0, saving a createCommandEncoder + queue.submit per mirror frame.
    function _generateMips(tex, layers, intoEnc) {
      if (!tex || !device) return;
      const w0 = tex.width | 0, h0 = tex.height | 0;
      const levels = tex.mipLevelCount | 0;
      if (levels <= 1 || !w0) return;
      const nLay = layers || 1;
      try {
        let pipe = _mipPipes.get(tex.format);
        if (!pipe) {
          pipe = device.createRenderPipeline(_mipPipeDesc(tex.format));
          _mipPipes.set(tex.format, pipe);
        }
        if (!_mipSamp) _mipSamp = device.createSampler({ magFilter: "linear", minFilter: "linear" });
        // Mirror and probe mips are recorded repeatedly. Reuse their views, bindings and
        // attachment descriptors for the lifetime of that texture. Uploaded atlases run once.
        let ladder = tex.__wgxMipLadder;
        if (!ladder || ladder.length !== nLay * (levels - 1)) {
          ladder = [];
          const layout = pipe.getBindGroupLayout(0);
          for (let layer = 0; layer < nLay; layer++) {
            let srcView = tex.createView({ dimension: "2d", baseArrayLayer: layer, arrayLayerCount: 1,
              baseMipLevel: 0, mipLevelCount: 1 });
            for (let level = 1; level < levels; level++) {
              const dstView = tex.createView({ dimension: "2d", baseArrayLayer: layer, arrayLayerCount: 1,
                baseMipLevel: level, mipLevelCount: 1 });
              const bg = device.createBindGroup({ layout,
                entries: [{ binding: 0, resource: srcView }, { binding: 1, resource: _mipSamp }] });
              const pass = { colorAttachments: [{ view: dstView, loadOp: "clear",
                clearValue: { r: 0, g: 0, b: 0, a: 1 }, storeOp: "store" }] };
              ladder.push({ bg, pass });
              srcView = dstView;
            }
          }
          if (intoEnc) tex.__wgxMipLadder = ladder;
        }
        const enc = intoEnc || device.createCommandEncoder();
        for (let i = 0; i < ladder.length; i++) {
          const st = ladder[i];
          const p = enc.beginRenderPass(st.pass);
          p.setPipeline(pipe); p.setBindGroup(0, st.bg); p.draw(3); p.end();
        }
        if (!intoEnc) device.queue.submit([enc.finish()]);
      } catch (_) { /* mip blit is best-effort; caller still has mip 0 */ }
    }

    // Packed pos/nrm/colour (stride 28) + a side array [mat, s, x, hw].
    function _interleave(data) {
      const pos = toF32(data.pos), nrm = toF32(data.nrm), col = toF32(data.col);
      const vCount = pos.length / 3;
      const big = vCount > 65535;
      let idx = data.idx;
      if (idx instanceof Uint16Array || idx instanceof Uint32Array) {
        if (big && idx instanceof Uint16Array) idx = new Uint32Array(idx);
      } else {
        idx = big ? new Uint32Array(idx) : new Uint16Array(idx);
      }
      const mat = data.mat && data.mat.length === vCount ? toF32(data.mat) : null;
      const trk = data.trk && data.trk.length === vCount * 3 ? toF32(data.trk) : null;
      // One packed buffer, three views over it — see VERTEX_POS_LAYOUT.
      // `inter` stays a Float32Array so every downstream consumer (the piece
      // slicing, _expandPull, the chunked centroid loop) keeps indexing in
      // whole words; the quantised lanes are written through the short views.
      const buf = new ArrayBuffer(vCount * VERTEX_STRIDE);
      const inter = new Float32Array(buf);
      const i16 = new Int16Array(buf), u16 = new Uint16Array(buf);
      const attr = new Float32Array(vCount * 4);
      const SW = VERTEX_STRIDE >> 1;            // stride in 16-bit lanes
      for (let i = 0; i < vCount; i++) {
        const o = i * VERTEX_FLOATS, h = i * SW;
        inter[o]   = pos[i*3];   inter[o+1] = pos[i*3+1]; inter[o+2] = pos[i*3+2];
        i16[h + 6] = VertexPack.snorm16(nrm[i*3]);
        i16[h + 7] = VertexPack.snorm16(nrm[i*3+1]);
        i16[h + 8] = VertexPack.snorm16(nrm[i*3+2]);
        const carId = mat && Number.isInteger(mat[i]) && mat[i] >= VertexPack.WGX_CAR_ID_MIN && mat[i] <= VertexPack.WGX_CAR_ID_MAX ? mat[i] : 0;
        // Existing car codes stay byte-identical. Prefix world ids by one so
        // explicit MAT.FLAT (0) differs from missing data; retain FLAG/foliage
        // fractions at 1/256 precision without another attribute or buffer.
        const worldCode = mat && Number.isFinite(mat[i]) && mat[i] >= 0 && mat[i] < 17
          ? Math.round((mat[i] + 1) * 256) : 0;
        i16[h + 9] = carId ? carId * 256 : worldCode;
        // Half float, and still RAW RGB — the quantisation changes the WIDTH of
        // the colour lane, never what is in it.
        // Raw RGB. Packing MAT into col.x interpolates 16→0 and sawtooths.
        // Dawn zeros a 4th attr (and pos) even on piece VBOs — asphalt vs
        // verge is classified from the LUT (abs(x) < hw - 0.45).
        u16[h + 10] = VertexPack.toHalf(col[i * 3]);
        u16[h + 11] = VertexPack.toHalf(col[i * 3 + 1]);
        u16[h + 12] = VertexPack.toHalf(col[i * 3 + 2]);
        u16[h + 13] = 0;
        attr[i * 4] = mat ? mat[i] : 0;
        if (trk) {
          attr[i * 4 + 1] = trk[i * 3];
          attr[i * 4 + 2] = trk[i * 3 + 1];
          attr[i * 4 + 3] = trk[i * 3 + 2];
        }
      }
      return {
        vert: inter, attr, idx, hasTrk: !!trk,
        indexFormat: idx instanceof Uint32Array ? "uint32" : "uint16",
        count: idx.length,
      };
    }

    // createBuffer may still throw a synchronous RangeError when the allocation
    // cannot be satisfied — writeBuffer removed the mappable-pool failure above,
    // not plain out-of-memory, which is the pressure that precedes a device
    // loss. The mesh family is called LAZILY
    // from the render path (gear digits, LED strips mid-race), so a throw here
    // would escape into tick() and paint the full-screen overlay. Every draw
    // path checks .vbuf, so an inert mesh keeps the frame alive instead —
    // the same contract createTexture already honours.
    function _allocFail(what, e) {
      try { Log.warn("gfx", "WGX " + what + " alloc failed —", e); } catch (_) { /* harness */ }
      const msg = (e && e.message) || String(e);
      if (/too large|out of memory|device lost|invalid device|destroyed/i.test(msg)) {
        if (_outProbeOff) {
          try { Log.warn("gfx", "WGX capture mode — suppressed alloc escalate:", msg.slice(0, 80)); } catch (_) { /* harness */ }
        } else _wgxEscalate(what + " alloc: " + msg.slice(0, 120));
      }
    }
    // Shared-index ribbons (the road) cannot use drawIndexed on this adapter:
    // vertex_index stays 0, so every fragment reads matTrkArr[0] (a grass
    // skirt). Expand to a non-indexed list so vertex_index is 0..N-1 and
    // matches the storage buffer 1:1.
    function _expandPull(vert, attr, idx) {
      const n = idx.length;
      const evBuf = new ArrayBuffer(n * VERTEX_STRIDE);
      const ev = new Float32Array(evBuf);
      // Integer views for the copy itself: half the words now hold quantised
      // lanes whose bits can spell a NaN, and a float32 read-then-write is
      // allowed to canonicalise a NaN payload. A u32 copy is bit-exact.
      const evW = new Uint32Array(evBuf);
      const srcW = new Uint32Array(vert.buffer, vert.byteOffset, vert.length);
      const ea = new Float32Array(n * 4);
      for (let i = 0; i < n; i++) {
        // Swap each triangle's last two verts so the ribbon fills under
        // frontFace cw. Do NOT flip the copied normals — they stay
        // buildRoad's upOf (track-up). fs_main skips the two-sided N
        // negate on road draws so the tops do not light as the underside.
        const flip = (i % 3 === 1) ? 1 : (i % 3 === 2) ? -1 : 0;
        const v = idx[i + flip], so = v * VERTEX_FLOATS, sao = v * 4, o = i * VERTEX_FLOATS, ao = i * 4;
        for (let k = 0; k < VERTEX_FLOATS; k++) evW[o + k] = srcW[so + k];
        ea[ao] = attr[sao]; ea[ao + 1] = attr[sao + 1];
        ea[ao + 2] = attr[sao + 2]; ea[ao + 3] = attr[sao + 3];
      }
      return { vert: ev, attr: ea, count: n };
    }
    function _makeAttrBG(attr) {
      // Dawn rejects a 0-byte storage binding ("Binding size … is zero").
      // Pad to 256 B (minStorageBufferOffsetAlignment) so a short mesh cannot
      // fail the bind. 64 floats = 16 vec4s covers the LUT's 16-slot probe.
      const src = attr && attr.byteLength >= 16 ? attr : new Float32Array(4);
      const padded = new Float32Array(Math.max(128, Math.ceil(src.length / 64) * 64));
      padded.set(src);
      const sbuf = _mkBuffer(padded, GPUBufferUsage.STORAGE);
      let attrBG;
      try {
        attrBG = device.createBindGroup({
          layout: g2Layout,
          entries: [{ binding: 0, resource: { buffer: sbuf } }],
        });
      } catch (e) {
        // A failed bind group must not strand its storage buffer — this runs
        // under memory pressure, which is exactly when a leak matters.
        try { sbuf.destroy(); } catch (_) { /* already invalid */ }
        throw e;
      }
      return { sbuf, attrBG };
    }
    // The per-mesh (mat, s, x, hw) storage buffer is DEAD once the world road
    // LUT exists: _bindLitVerts binds `_roadLutBG || attrBG || zeroAttrBG`, so
    // on every circuit the authored array is uploaded (16 B per vertex, ~44 %
    // of a non-road mesh's VBO bytes — ~15 MB of the 35 MB chunked scenery
    // set on a phone) and never read. Share the zero bind group instead; the
    // road's own pieces keep their authored copy (they are what the LUT is
    // built from, and _meshFromPull is given it explicitly).
    function _attrOrZero(attr) {
      if (_roadLutReady && zeroAttrBG) return { sbuf: null, attrBG: zeroAttrBG };
      return _makeAttrBG(attr);
    }
    // World-XZ spatial LUT (32×32×16), not a per-vertex mat+trk array in
    // group 2 — vertex_index stays 0 on this adapter, and a 4th
    // vertex attr zeros (and breaks pos) even on piece VBOs. Magic 12345
    // marks a LUT vs a dummy/attr buffer.
    // Thin wrapper: the table is built by the module-scope _roadLutTable (see
    // there); this only turns it into a bind group, which is the part that
    // needs the device.
    function _makeRoadLUT(pos, trk, matArr) {
      const out = _roadLutTable(pos, trk, matArr);
      if (!out) return _makeAttrBG(null);
      const bg = _makeAttrBG(out);
      bg.isRoadLut = true;
      return bg;
    }
    function _rememberRoadLut(lut) {
      if (lut && lut.isRoadLut && lut.attrBG) { _roadLutBG = lut.attrBG; _roadLutReady = true; }
    }
    // firstIndex is an ELEMENT offset (WebGPU drawIndexed), not a byte offset.
    // Chunks store both; convert byteOffset / bytesPerIndex when firstIndex is
    // absent so a GLX-style range still draws the correct run.
    function _drawGeom(pass, mesh, instCount) {
      // A count-0 mesh (alloc-fail stub, empty piece head) is a dead draw —
      // Dawn warns "Draw with an index count of 0 is unusual" on every boot
      // it reaches the queue (measured via the live probe).
      if (!mesh || !mesh.count) return;
      if (mesh.ibuf) {
        _setIB(pass, mesh.ibuf, mesh.indexFormat);
        const firstIndex = _chunkFirstIndex(mesh);
        if (instCount) pass.drawIndexed(mesh.count, instCount, firstIndex);
        else pass.drawIndexed(mesh.count, 1, firstIndex);
      } else if (instCount) pass.draw(mesh.count, instCount, mesh.first | 0);
      else pass.draw(mesh.count, 1, mesh.first | 0);
    }
    function _meshFromPull(vert, attr, count, indexFormat, shared) {
      const vbuf = _mkBuffer(vert, GPUBufferUsage.VERTEX);
      let a;
      // The attr buffer can fail after the vertex buffer landed: release it.
      try { a = shared || _makeAttrBG(attr); } catch (e) {
        try { vbuf.destroy(); } catch (_) { /* already invalid */ }
        throw e;
      }
      return { vbuf, ibuf: null, sbuf: a.sbuf, attrBG: a.attrBG, count, indexFormat, chunks: null };
    }
    function createMesh(data) {
      const m = _createMesh(data);
      m._matReach = _matReach(data);
      return m;
    }
    function _createMesh(data) {
      const b = _interleave(data);
      const pulled = b.hasTrk ? _expandPull(b.vert, b.attr, b.idx) : null;
      let vbuf = null, ibuf = null, sbuf = null, attrBG = null, lut = null;
      // Hoisted out of the piece branch so the catch can see it: an OOM on
      // piece k must still destroy pieces 0..k-1.
      let pieces = null;
      try {
        if (pulled) {
          lut = _makeRoadLUT(data.pos, data.trk, data.mat);
          // 4095 = 1365 tris. Large non-indexed draws still saw vertex_index=0
          // on this adapter; car-sized pieces do not.
          const PIECE = 4095;
          if (pulled.count > PIECE) {
            pieces = [];
            for (let off = 0; off < pulled.count; off += PIECE) {
              let n = Math.min(PIECE, pulled.count - off);
              n -= n % 3;
              if (n <= 0) continue;
              // Byte slice, not a Float32Array element copy: the packed lanes
              // can spell a NaN and TypedArray.slice is specified as get/set,
              // which may canonicalise a NaN payload.
              const vert = new Float32Array(pulled.vert.buffer.slice(
                off * VERTEX_STRIDE, (off + n) * VERTEX_STRIDE));
              const attr = pulled.attr.slice(off * 4, (off + n) * 4);
              // Own authored (mat,s,x,hw) — do not share the LUT bind group.
              // vertex_index is 0..n-1 on the expanded piece; dashes need
              // those values interpolated, not 32×32 nearest-bin.
              pieces.push(_meshFromPull(vert, attr, n, b.indexFormat));
            }
            const head = pieces[0] || { vbuf: null, sbuf: null, attrBG: null, count: 0 };
            _rememberRoadLut(lut);
            return {
              _wgx: "mesh", vbuf: head.vbuf, ibuf: null, sbuf: head.sbuf, attrBG: head.attrBG,
              count: head.count, indexFormat: b.indexFormat, chunks: null, pieces,
              // Road-LUT ownership: on this path the LUT sbuf is referenced
              // only through the global bind group — without an owner it
              // leaked ~262 KB per track rebuild. freeMesh destroys it.
              lutSbuf: lut && lut.sbuf, lutAttrBG: lut && lut.attrBG,
            };
          }
          const m = _meshFromPull(pulled.vert, pulled.attr, pulled.count, b.indexFormat);
          _rememberRoadLut(lut);
          return Object.assign({ _wgx: "mesh", lutSbuf: lut && lut.sbuf, lutAttrBG: lut && lut.attrBG }, m);
        }
        vbuf = _mkBuffer(b.vert, GPUBufferUsage.VERTEX);
        ibuf = _mkBuffer(b.idx, GPUBufferUsage.INDEX);
        const a = _attrOrZero(b.attr);
        sbuf = a.sbuf; attrBG = a.attrBG;
      } catch (e) {
        // Release only allocations from this call. The previous road LUT
        // stays published until the replacement mesh finishes uploading.
        try { if (vbuf) vbuf.destroy(); } catch (_) { /* already invalid */ }
        try { if (ibuf) ibuf.destroy(); } catch (_) { /* already invalid */ }
        if (pieces) {
          for (let i = 0; i < pieces.length; i++) {
            const pc = pieces[i];
            try { if (pc.vbuf) pc.vbuf.destroy(); } catch (_) { /* already invalid */ }
            try { if (pc.sbuf) pc.sbuf.destroy(); } catch (_) { /* already invalid */ }
          }
        }
        try { if (sbuf) sbuf.destroy(); } catch (_) { /* already invalid */ }
        try { if (lut && lut.sbuf) lut.sbuf.destroy(); } catch (_) { /* already invalid */ }
        _allocFail("createMesh", e);
        return { _wgx: "mesh", vbuf: null, ibuf: null, sbuf: null, attrBG: null, count: 0, indexFormat: b.indexFormat, chunks: null };
      }
      return { _wgx: "mesh", vbuf, ibuf, sbuf, attrBG, count: b.count, indexFormat: b.indexFormat, chunks: null };
    }
    // Textured decal mesh: interleave pos3+nrm3+uv2 -> stride-32 vbuf +
    // index buffer, matching the DECAL shader vertex layout (js/render/webgpu/wgsl-fx.js).
    function createTexMesh(data) {
      if (!data || !data.pos || !data.nrm || !data.uv) return { _wgx: "texmesh", _phase: 4 };
      const pos = toF32(data.pos), nrm = toF32(data.nrm), uv = toF32(data.uv);
      const vCount = pos.length / 3, big = vCount > 65535;
      let idx = data.idx;
      if (idx instanceof Uint16Array || idx instanceof Uint32Array) {
        if (big && idx instanceof Uint16Array) idx = new Uint32Array(idx);
      } else idx = big ? new Uint32Array(idx) : new Uint16Array(idx);
      const inter = new Float32Array(vCount * 8);
      for (let i = 0; i < vCount; i++) {
        const o = i * 8;
        inter[o]   = pos[i*3];   inter[o+1] = pos[i*3+1]; inter[o+2] = pos[i*3+2];
        inter[o+3] = nrm[i*3];   inter[o+4] = nrm[i*3+1]; inter[o+5] = nrm[i*3+2];
        inter[o+6] = uv[i*2];    inter[o+7] = uv[i*2+1];
      }
      let vbuf = null, ibuf = null;
      try {
        vbuf = _mkBuffer(inter, GPUBufferUsage.VERTEX);
        ibuf = _mkBuffer(idx, GPUBufferUsage.INDEX);
      } catch (e) {
        try { if (vbuf) vbuf.destroy(); } catch (_) { /* already invalid */ }
        _allocFail("createTexMesh", e);
        return { _wgx: "texmesh", _phase: 4 };
      }
      // pos / uv / idx kept: drawMirrorGlass bounds the glass's mirror LOD from them (perf hunt 6, PostCommon.mipFootprintLod).
      return { _wgx: "texmesh", vbuf, ibuf, count: idx.length, indexFormat: idx instanceof Uint32Array ? "uint32" : "uint16", pos, uv, idx };
    }

    // Chunked mesh: spatial XZ cells with AABBs (port of GLX.createChunkedMesh).
    // Road (has trk) expands once, then bins the non-indexed triangle list.
    // Camera + env now frustum-cull those cells the same way as terrain
    // (near is GL clip w+z — the old WebGPU z>=0 extract is gone). Shadow
    // casts already cull AABBs in castShadowChunked.
    // Props/glass share one IBO; chunks are ranges (firstIndex + count).
    // LENS DIRT grime map: PostCommon.makeDirtCanvas (the one generator GLX /
    // TLX use), uploaded as an rgba8unorm texture the composite samples (.r).
    // flipY:true because POST_VS here maps GL NDC to y-DOWN uv while GLX's
    // maps y-up — flipped upload + flipped uv shows the canvas the way GLX does.
    // Falls back to a black 1×1 (knob no-op) when there's no document/canvas.
    function _makeDirtView() {
      const _blackFallback = () => {
        try {
          const tex = device.createTexture({
            size: [1, 1], format: "rgba8unorm",
            usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
          });
          device.queue.writeTexture({ texture: tex }, new Uint8Array([0, 0, 0, 255]),
            { bytesPerRow: 4, rowsPerImage: 1 }, [1, 1]);
          return tex.createView();
        } catch (_) { return null; /* 1×1 fallback itself failed: composite dirt binding stays unset */ }
      };
      try {
        const cv = PostCommon.makeDirtCanvas();   // shared generator (GLX / WGX / TLX)
        if (!cv) return _blackFallback();
        const S = cv.width;
        const tex = device.createTexture({
          size: [S, S], format: "rgba8unorm",
          usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
        });
        device.queue.copyExternalImageToTexture({ source: cv, flipY: true }, { texture: tex }, [S, S]);
        return tex.createView();
      } catch (_) { return _blackFallback(); /* dirt-map canvas/upload failed: composite samples black 1×1 */ }
    }

    // 2D texture (decal atlas): upload an ImageBitmap/canvas/ImageData
    // (via copyExternalImageToTexture, flipY to match GLX's UNPACK_FLIP_Y) or raw
    // RGBA bytes (via writeTexture). Returns { texture, view } or an inert token.
    function createTexture(src) {
      let tex = null;
      try {
        const w = src ? (src.width | 0) : 0, h = src ? (src.height | 0) : 0;
        if (!w || !h) return { _wgx: "texture", _phase: 4 };
        const mips = Math.floor(Math.log2(Math.max(w, h))) + 1;
        tex = device.createTexture({
          size: [w, h], format: "rgba8unorm", mipLevelCount: mips,
          usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
        });
        // PREMULTIPLIED (every createTexture handle is a drawDecal atlas, blended
        // PREMUL_BLEND): mips then average coverage-weighted colour, so the
        // transparent surround no longer bleeds dark fringes into logo edges.
        if (src instanceof Uint8Array || src instanceof Uint8ClampedArray) {
          const pm = new Uint8Array(src.length);
          for (let i = 0; i < src.length; i += 4) {
            const a = src[i + 3];
            pm[i] = (src[i] * a + 127) / 255; pm[i + 1] = (src[i + 1] * a + 127) / 255;
            pm[i + 2] = (src[i + 2] * a + 127) / 255; pm[i + 3] = a;
          }
          device.queue.writeTexture({ texture: tex }, pm, { bytesPerRow: w * 4, rowsPerImage: h }, [w, h]);
        } else {
          device.queue.copyExternalImageToTexture({ source: src, flipY: true },
            { texture: tex, premultipliedAlpha: true }, [w, h]);
        }
        _generateMips(tex, 1);
        return { _wgx: "texture", texture: tex, view: tex.createView() };
      } catch (_) {
        if (tex) try { tex.destroy(); } catch (__) { /* device lost */ }
        return { _wgx: "texture", _phase: 4 }; /* upload failed: caller treats as inert token */
      }
    }

    // Free a GPU buffer without ever pulling it out from under a recorded frame.
    // While a main encoder or the pending shadow encoder is live, a draw/cast
    // recorded earlier this frame may still reference it and the submit would
    // be dropped whole; retire it (_retireFlush destroys after the submit),
    // exactly as freeTexture does. Outside a frame there is no such reference.
    function _freeBuf(b) {
      if (!b) return;
      if (encoder || (SHD && SHD.pendingEnc)) _retiredBufs.push(b);
      else { try { b.destroy(); } catch (_) { /* already destroyed */ } }
    }
    function freeMesh(m) {
      if (!m) return;
      // Road-LUT owner (createMesh road path): destroy the LUT sbuf and, if
      // the global bind group still points at it, clear that too — binding a
      // destroyed buffer is a per-draw validation error.
      if (m.lutSbuf) {
        _freeBuf(m.lutSbuf);
        if (m.lutAttrBG && m.lutAttrBG === _roadLutBG) { _roadLutBG = null; _roadLutReady = false; }
        m.lutSbuf = null;
      }
      if (m.pieces) {
        for (let i = 0; i < m.pieces.length; i++) freeMesh(m.pieces[i]);
        return;
      }
      _freeBuf(m.vbuf);
      _freeBuf(m.sbuf);
      _freeBuf(m.ibuf);
    }
    function freeTexture(t) {
      if (!t) return;
      // Retire, never destroy in-frame: a draw recorded earlier this frame may
      // still reference the view. Outside a frame nothing can, so destroy now
      // (_freeBuf's test) rather than wait on a submit that may not come.
      _freeBuf(t.texture);
      // drawDecal caches a bind group on the caller's token (tex._wgxDecalBG)
      // and guards on `!tex.view`. Leaving both in place after the texture is
      // destroyed lets a caller that frees then redraws slip past the guard and
      // bind a dead texture — a validation error per draw, and eight of those
      // climb the _wgxEscalate ladder. Nulling them makes the existing guard
      // catch it instead of the device.
      t.view = null;
      t._wgxDecalBG = null;
    }

    function _writeFrame(f, mirror) {
      const d = frameData;
      const vp = (f.viewProj && f.viewProj.length >= 16) ? f.viewProj : IDENT;
      const pj = f.proj, ipj = f.invProj;
      // Setup preview / garage pass an off-axis proj (proj[8]/[9] lens shift).
      // Z01·(P·V) != (Z01·P)·V when P carries that shear — remap on P first.
      if (pj && pj.length >= 16 && ipj && ipj.length >= 16 && (pj[8] !== 0 || pj[9] !== 0)) {
        // Prefer the explicit view game.js already computed — inv(P)·(P·V) drifts
        // on off-axis shear and framed the garage as a flat team-coloured wall.
        const v = (f.view && f.view.length >= 16) ? f.view : null;
        if (v) _viewScratch.set(v);
        else _mul4(_viewScratch, ipj, vp);   // V = inv(P)·(P·V)
        _mul4(_projZ01, Z01, pj);       // P′ = Z01·P
        _mul4(frameVPGpu, _projZ01, _viewScratch);
      } else {
        _mul4(frameVPGpu, Z01, vp);   // GL clip (z -1..1) -> WebGPU clip (z 0..1)
      }

      const eye = f.eye || [0,0,0], sd = f.sunDir || [0.3,0.6,0.5], sc = f.sunColor || [1,0.95,0.9];
      // Post/FX frame extras.
      frameSunDir = f.sunDir || null;
      frameSunColor = f.sunColor || null;
      frameProjRaw = f.proj || null;
      frameSunVS = f.sunViewDir || null;
      frameUpVS = f.upViewDir || null;
      frameTime = f.time != null ? f.time : 0;
      if (f.invProj && f.invProj.length >= 16) { _remapInverseDepth(frameInvProjW, f.invProj); frameHaveProj = true; }
      else frameHaveProj = false;
      const T = f.tune || null;
      frameTune = T;
      const ambM = T && T.ambientMul != null ? T.ambientMul : 1;
      const as = f.ambientSky || [0.3,0.32,0.36], ag = f.ambientGround || [0.2,0.19,0.18];
      frameAmbSky = as; frameAmbGround = ag;
      const skz = f.skyZenith || [0.18,0.40,0.78], skh = f.skyHorizon || [0.62,0.74,0.88];
      const fc = f.fogColor || [0.5,0.6,0.7];
      d[16]=eye[0]; d[17]=eye[1]; d[18]=eye[2]; d[19]=0;
      d[20]=sd[0];  d[21]=sd[1];  d[22]=sd[2];  d[23]=0;
      d[24]=sc[0];  d[25]=sc[1];  d[26]=sc[2];  d[27]=0;
      d[28]=as[0]*ambM; d[29]=as[1]*ambM; d[30]=as[2]*ambM; d[31]=0;
      d[32]=ag[0]*ambM; d[33]=ag[1]*ambM; d[34]=ag[2]*ambM; d[35]=0;
      d[36]=skz[0]; d[37]=skz[1]; d[38]=skz[2]; d[39]=0;
      d[40]=skh[0]; d[41]=skh[1]; d[42]=skh[2]; d[43]=0;
      d[44]=fc[0];  d[45]=fc[1];  d[46]=fc[2];  d[47]=0;
      const fogDensity = (f.fogDensity != null ? f.fogDensity : 0) * (T && T.fogDensityMul != null ? T.fogDensityMul : 1);
      const fogHeight = T && T.fogHeight != null ? T.fogHeight : (f.fogHeight != null ? f.fogHeight : 0);
      const L = f.lights;
      const nL = L ? Math.min(MAX_LIGHTS, (L.length / 15) | 0) : 0;
      d[48]=fogDensity; d[49]=fogHeight; d[50]=f.time != null ? f.time : 0; d[51]=nL;
      // The particle pass reads the same frame light and fog (drawParticles).
      // In place: _writeFrame runs on the main pass, the mirror and an env face —
      // two fresh arrays a call was GC churn on the hottest WGX function.
      const _pAS = _particleFrame.ambSky, _pAG = _particleFrame.ambGround;
      _pAS[0] = as[0]*ambM; _pAS[1] = as[1]*ambM; _pAS[2] = as[2]*ambM;
      _pAG[0] = ag[0]*ambM; _pAG[1] = ag[1]*ambM; _pAG[2] = ag[2]*ambM;
      // KEY LIGHT scales the particles' sun term, as the decals (_fxWrite) and TLX (tsl-fx updateFrame).
      const _pS = _particleFrame.sun, _pKM = T && T.keyMul != null ? T.keyMul : 1;
      _pS[0] = sc[0]*_pKM; _pS[1] = sc[1]*_pKM; _pS[2] = sc[2]*_pKM;
      _particleFrame.fogColor = fc; _particleFrame.fogDensity = fogDensity;
      d[52]=T && T.keyMul != null ? T.keyMul : 1;
      d[53]=T && T.glowAmp != null ? T.glowAmp : 2.3;
      d[54]=f.wetness != null ? f.wetness : 0;
      d[55]=f.cloud != null ? f.cloud : 0;
      // lightVP (floats 56..71) — the Z01-remapped sun view-proj, identical to the
      // matrix the depth map was rasterised with in shadowBegin (so refD matches).
      d.set(SHD.rendered ? SHD.shadowLVPData : IDENT, 56);
      // params2 (floats 72..75): shadowOn, strength, texel, shadowBias. Sun below the
      // horizon (sunDir.y < -0.05) forces shadows off so a stale daytime depth
      // map can't leak shadows into a night scene.
      const sunUp = !sd || sd[1] > -0.05;
      d[72] = (SHD.rendered && sunUp) ? 1 : 0;
      // SHADOW STRENGTH knob × KEY-luminance fade (GLX parity, js/render/glx/glx.js lit
      // begin): the night moon-key is deliberately held HIGH (sunDir.y ≈ 0.97
      // drives the sky glow), so the binary sunUp gate above never fires at
      // night — without this fade WebGPU kept full-strength terrain/road sun
      // shadows under moonlight, and prop shadows POPPED when the day↔night
      // key crossed the game.js cast gate instead of fading through dusk in
      // lockstep with it. Packed into params2.y; wgsl-chunks early-outs all
      // PCF/blocker taps when this fades to <= 0 (GLX uShadowStr parity).
      d[73] = PostCommon.sunShadowStrength(f, T);   // key-luminance fade + MOON SHADOWS floor (post-common.js)
      d[74] = 1 / SHD.SHADOW_SIZE;    // texel size for PCF — same source as the depth map
      d[75] = (T && T.shadowBias != null) ? T.shadowBias : 0.001;   // SHADOW BIAS knob (same 0.001 fallback as GLX)
      // params3 (floats 76..79): live tuner knobs the LIT material blocks consume.
      d[76] = (T && T.bounceK     != null) ? T.bounceK     : 0.04;  // BOUNCE (per-lamp bounce-fill strength, == GLX uBounceK; NOT ambient)
      d[77] = (T && T.fogTint     != null) ? T.fogTint     : 0.0;   // FOG TINT (-1..1)
      // GROUND MIST amount = frame.groundMist × mistDensity (matches GLX
      // uGroundMist = (frame.groundMist||0) * (T.mistDensity??1), in GLX.begin —
      // so mist is 0 unless the frame actually requests it, not an absolute knob.
      d[78] = (f.groundMist != null ? f.groundMist : 0) * (T && T.mistDensity != null ? T.mistDensity : 1);
      d[79] = (T && T.mistHeight  != null) ? T.mistHeight  : 0.30;  // MIST HEIGHT
      // params4 (floats 80..83): pcssPen, shadowTintAmt, rain, specKnee.
      // .z is frame.rain since 2026-10-01 (rain FALLING, 0..1 — the puddle
      // ripples in Block 5; GLX uRain, TLX U.rain). .w is the SUN GLINT RANGE
      // knob since 2026-10-01 (the sun specular's soft-clip asymptote, Block 6;
      // GLX uSpecKnee, TLX U.specKnee) — it took the lane ssrStrength never
      // packed (SSR is consumed SAME-FRAME in COMPOSITE, wgsl-post.js).
      // pcssPen is the GLX PENUMBRA-RATE knob (default 80). WGSL findBlocker
      // uses the same `clamp((refD-zb)*params4.x,0,1)` as GLX sampleShadow —
      // pack the raw knob, do not remap.
      d[80] = (T && T.pcssPen != null) ? T.pcssPen : 80;
      d[81] = (T && T.shadowTintAmt != null) ? T.shadowTintAmt : 0.0;
      d[82] = f.rain != null ? f.rain : 0;
      d[83] = (T && T.specKnee != null) ? T.specKnee : 4.0;
      // params5 (floats 84..87): envProbeStr — the REAL cube probe's strength, live only
      // after a full 6-face capture (_envProbeLive) and driven by the CAR ENV REFLECTION
      // tuner (carEnvCube). 0 keeps Block 7 on the cheap analytic-sky reflection.
      d[84] = (_envProbeLive && !f.noEnv && T && T.carEnvCube != null) ? T.carEnvCube : 0.0;
      // params5.y: CLOUD SPEED (drives the LIT cloud-shadow dapple drift, same
      // 1.0 fallback as GLX uCloudSpeed).
      d[85] = f.cloudSpeed != null ? f.cloudSpeed : 1.0;
      // params5.z: CLOUD SHADOW DEPTH (how darkly clouds dim the sun; GLX parity).
      // Always pack the resolved value so 0 reads as a real "no cloud shade" and
      // is not confused with an unset slot (WGSL reads params5.z directly).
      d[86] = (T && T.cloudShadowDim != null) ? T.cloudShadowDim : 0.80;
      // params5.w: MIST GLOW SHARE (ground-mist share of the lamp-fog glow; GLX
      // uMistShare parity). Always pack the resolved value so 0 reads as a real
      // "no mist glow" and is not an unset slot (WGSL reads params5.w directly).
      d[87] = (T && T.mistShare != null) ? T.mistShare : 1.5;
      // shadowCtr (floats 88..91): xyz = the UNSNAPPED forward-biased box snap
      // (game.js); LIT/WGSL fade uses eye XZ + this Y so yaw does not sweep it.
      // w = shadowRange (SHADOW DISTANCE, box half-size m — same 80 fallback
      // as GLX uShadowRange).
      const sctr = f.shadowCtr || f.eye || [0, 0, 0];
      d[88] = sctr[0]; d[89] = sctr[1]; d[90] = sctr[2];
      d[91] = (T && T.shadowRange != null) ? T.shadowRange : 80.0;   // same fallback as GLX uShadowRange
      // params6 (floats 92..95): wet-surface darkening (.x), carBiasScale when
      // the car caster armed (.y — GLX uCarBiasScale = cBox/42 from game.js;
      // 0 when unarmed so the >0.5 gate still works), CAR SPARKLE (.z), FOG SUN
      // CORE (.w).
      d[92] = (T && T.wetDark != null) ? T.wetDark : 1.0;
      d[93] = SHD.carArmed ? (SHD.carBoxScale || 1.0) : 0.0;
      // params6.z/w: CAR SPARKLE + FOG SUN CORE pure-look knobs (GLX parity).
      // Always pack the resolved value — WGSL reads these lanes directly, so 0 is
      // a real "off", not an unset slot.
      d[94] = (T && T.carSparkle != null) ? T.carSparkle : 1.6;
      d[95] = (T && T.fogSunCore != null) ? T.fogSunCore : 0.6;
      // carLightVP (floats 96..111): the Z01-remapped matrix the car map was
      // rasterised with this frame (stale values are harmless — gated by d[93]).
      d.set(SHD.carShadowLVPData, 96);
      // params7 (floats 112..115): GLX-parity lit-shader knobs — FOG LAMP CLIP (.x,
      // uLampFogClip def 0.7), CAR SUN GLINT (.y, uCarSunGlint def 12.0), NEON BOOST
      // (.z, uBloomBoost def 0.6), LAMP NEAR CLAMP (.w, uLampNearClamp def 4.0).
      // Always pack the resolved value; WGSL reads these lanes directly, so 0 is a
      // real "off", not an unset slot.
      d[112] = (T && T.fogClip != null) ? T.fogClip : 0.7;
      d[113] = (T && T.carSunGlint != null) ? T.carSunGlint : 12.0;
      d[114] = (T && T.neonBoost != null) ? T.neonBoost : 0.6;
      d[115] = (T && T.lampNearClamp != null) ? T.lampNearClamp : 4.0;
      d.set(SHD.lampArmed ? SHD.lampShadowLVPData : IDENT, 116);
      d[132] = f.lampFog != null ? f.lampFog : 0;
      // SHD.lampIdx is a slot of the FORWARD frame.lights; the mirror (mirrorBegin)
      // re-ranks its own list, so there it names another lamp: shadow off (GLX #1281).
      const _lampOn = SHD.lampArmed && !mirror;
      d[133] = _lampOn ? 1 : 0;
      d[134] = SHD.lampIdx;
      // params8.w = BAKED MATERIALS mix, forced to 0 with no albedo array bound
      // (GLX: uMatTexMix = matAlbedoTex ? mix : 0). The 1x1 placeholder's alpha
      // 255 otherwise read as rough 1.0 and pushed every world surface matte.
      d[135] = _matAlbedoOn ? ((T && T.matTexMix != null) ? T.matTexMix : 1) : 0;
      // params9 (floats 136..139): LIT tuner knobs. Always pack the resolved value — WGSL reads them directly, so 0
      // is a real "off", not an unset slot. Defaults = shipped GLX look.
      d[136] = (T && T.ambContactDark != null) ? T.ambContactDark : 1.0;
      d[137] = (T && T.lampWallSpill  != null) ? T.lampWallSpill  : 1.0;
      d[138] = (T && T.windowSunFlash != null) ? T.windowSunFlash : 1.0;
      d[139] = (T && T.skyRimGlow     != null) ? T.skyRimGlow     : 1.0;
      // params10.x — the armed shadow lamp as an ABSOLUTE index into the baked
      // track set (frame.allLights), so the per-chunk loop's shadow gate is a
      // plain integer compare with no slot remap. Same baked-position match
      // GLX chunked does: setFrameLights copies positions verbatim (flicker
      // scales rgb only), and the appended tail range is excluded.
      // Memoised on (identity, position): an O(all baked lamps) scan, up to 1024
      // records, run every frame and per env-probe face for a value that moves
      // only when the CASTER does. Identity alone is NOT the set: frame.allLights
      // is ONE buffer refilled in place (js/lighting/frame-lights.js), so a
      // rebuild:true edit (LAMP DENSITY, POOL RADIUS) re-orders it under the same
      // identity. A hit is therefore re-checked against the record it names (O(1));
      // a cached miss holds across RGB-only changes until the static set changes. GLX keys
      // the same lookup on the LampChunks table (chunked.js _shadowAllIdx).
      // Never in the mirror: the forward slot names another lamp there.
      let _absShadowIdx = -1;
      const _AL = f.allLights;
      if (_lampOn && SHD.lampIdx >= 0 && L && _AL &&
          !(f.tailCount > 0 && SHD.lampIdx >= f.tailStart)) {
        const so = SHD.lampIdx * 15;
        const lx = L[so], ly = L[so + 1], lz = L[so + 2];
        const ho = _asIdx * 15;
        const positionGen = f.allLightsStaticGen ?? f.allLightsGen;
        if (_AL === _asAL && lx === _asX && ly === _asY && lz === _asZ &&
            (_asIdx >= 0 ? _AL[ho] === lx && _AL[ho + 1] === ly && _AL[ho + 2] === lz : _asGen === positionGen)) {
          _absShadowIdx = _asIdx;
        } else {
          for (let p = 0; p < _AL.length; p += 15) {
            if (_AL[p] === lx && _AL[p + 1] === ly && _AL[p + 2] === lz) { _absShadowIdx = p / 15; break; }
          }
          _asAL = _AL; _asX = lx; _asY = ly; _asZ = lz; _asIdx = _absShadowIdx; _asGen = positionGen;
        }
      }
      d[140] = _absShadowIdx;
      d[141] = (T && T.puddles != null) ? T.puddles : 1.0;   // params10.y: PUDDLES knob (GLX uPuddles, TLX U.puddles)
      // WIND knobs → LIT vs_main (foliage sway): params10.zw = unit direction in
      // world xz, pitBox.z = speed scale. Same defaults as GLX uWind / TLX U.wind.
      {
        const wd = ((T && T.windDir != null) ? T.windDir : 35) * (Math.PI / 180);
        d[142] = Math.cos(wd);
        d[143] = Math.sin(wd);
      }
      // pitLane (floats 144..147, off 576): the PAINTED pit lane — entry s,
      // window length, pit side, lap length. Mirrors GLX's uPitLane. A null
      // frame.pitLane writes a zero LENGTH, which is what roadMarkings tests,
      // so nothing is drawn until a lane is armed.
      {
        const pl = f.pitLane;
        d[144] = pl ? pl[0] : 0; d[145] = pl ? pl[1] : 0;
        d[146] = pl ? pl[2] : 1; d[147] = pl ? pl[3] : 1;
        // pitBox (floats 148..151, off 592): YOUR box — how far into the window
        // it sits and half its length. A zero halfLen is "no box", the same
        // length-0-means-absent convention pitLane's y uses one slot up.
        // z carries windSpeed for FOLIAGE sway (roadMarkings reads only xy).
        const pb = f.pitBox;
        d[148] = pb ? pb[0] : 0; d[149] = pb ? pb[1] : 0;
        d[150] = (T && T.windSpeed != null) ? T.windSpeed : 1.0;
        d[151] = 0;
      }
      // bakeA/B/C/D (floats 152..167, off 608): BAKED LAMP POOLS — GLX bindLampBake.
      {
        const lb = f.lampBake, sc = f.lampBakeScale;
        const on = !!(lb && sc && lb.data && lb.indir);
        if (on) { _bakeOffW = 0; _syncLampBake(lb); }
        else if (_bakeTexW && _bakePlace && ++_bakeOffW > 120) _freeLampBake();
        const live = on && lb === _bakeSrcW;
        d[152] = live ? lb.x0 : 0; d[153] = live ? lb.z0 : 0;
        d[154] = live ? lb.tilesX * lb.T * lb.cell : 1; d[155] = live ? lb.tilesY * lb.T * lb.cell : 1;
        d[156] = live ? sc[0] : 0; d[157] = live ? sc[1] : 0; d[158] = live ? sc[2] : 0; d[159] = live ? 1 : 0;
        const shc = live && typeof LampBake !== "undefined" ? LampBake.shadowCol(f, _lampOn ? SHD.lampIdx : -1, _bakeShScr) : null;
        d[160] = shc ? shc[0] : 0; d[161] = shc ? shc[1] : 0; d[162] = shc ? shc[2] : 0;
        d[163] = live ? lb.T : 1;
        d[164] = live ? lb.tilesX : 1; d[165] = live ? lb.tilesY : 1;
        d[166] = live ? lb.atlasW : 1; d[167] = live ? lb.atlasH * 2 : 1;
      }
      device.queue.writeBuffer(frameUBO, 0, frameData);

      // Lights: flat stride-15 -> 4×vec4 per light (verbatim field map).
      // Piggyback the lamp-mask generation on this pack: the chunk masks
      // depend only on pos.xyz + radius per ranked slot (flicker scales rgb),
      // and those lanes are compared against the same pass kind's last pack
      // (_lmSnap) — 4 compares × nL, vs the visibleChunks × nL AABB tests the
      // generation lets drawChunked's cache skip. Per pass kind because the
      // mirror ranks its own list: one shared snapshot (lightData, whichever
      // pass packed last) moved the generation twice a frame at night.
      _lmPass = mirror ? 1 : 0;
      const snap = _lmSnap[_lmPass];
      let _lmMoved = nL !== _lmSnapN[_lmPass];
      _lmSnapN[_lmPass] = nL;
      const _hasLB = typeof LampBake !== "undefined";
      if (nL > 0) {
        const ld = lightData;
        const spillStart = L.length / 15 - (f.brakeSpillCount || 0);
        for (let i = 0; i < nL; i++) {
          const o = i * 15, b = i * 16, q = i * 4;
          if (snap[q] !== L[o] || snap[q+1] !== L[o+1] || snap[q+2] !== L[o+2] || snap[q+3] !== L[o+6]) {
            _lmMoved = true; snap[q] = L[o]; snap[q+1] = L[o+1]; snap[q+2] = L[o+2]; snap[q+3] = L[o+6];
          }
          ld[b]    = L[o];    ld[b+1]  = L[o+1];  ld[b+2]  = L[o+2];  ld[b+3]  = L[o+6];  // pos.xyz, rad
          ld[b+4]  = L[o+3];  ld[b+5]  = L[o+4];  ld[b+6]  = L[o+5];  ld[b+7]  = L[o+12]; // col.rgb, bleed
          ld[b+8]  = L[o+7];  ld[b+9]  = L[o+8];  ld[b+10] = L[o+9];  ld[b+11] = L[o+13]; // dir.xyz, volW
          ld[b+12] = L[o+10]; ld[b+13] = L[o+11]; ld[b+14] = L[o+14];                    // cosIn, cosOut, glareW
          ld[b+15] = i >= spillStart ? 1 : _hasLB ? LampBake.liveOnlyAt(L, o) : 0;                               // LIVE-ONLY (not baked)
        }
        device.queue.writeBuffer(lightSBO, 0, lightData, 0, nL * 16);
      }
      if (_lmMoved) CHK.bumpLampGen(_lmPass);

      frameViewProj = f.viewProj || null;
      frameEye = f.eye || null;
      frameCullDist = f.cullDist || 0;
      frameCullFog = f.cullFog || null;
      framePerChunk = +f.perChunkLights || 0;
      frameRoadChunkLamps = +f.roadChunkLamps || 0;
      frameAllLightsGen = +f.allLightsGen || 0;
      frameAllLights = f.allLights || null;
      // A new source or a static refill of the shared buffer must update the
      // records and chunk segments immediately. RGB-only changes are paced.
      // The slider only changes the table cap, never the packed lamp records.
      const _tlCap = (typeof LampChunks !== "undefined") ? LampChunks.capFor(framePerChunk) : 0;
      const staticGen = +f.allLightsStaticGen || 0;
      const _tlSetMoved = _tlSrc !== frameAllLights || _tlStaticGen !== staticGen;
      const _lbGen = f.lampBake ? f.lampBake.gen | 0 : 0;
      // Values-only: the same set and bake, only rgb moved — paced by TL_VALUES_DT
      // on the frame clock (frame.time, game.js's render clock). A clock that went
      // BACK (a new session) or stands still (__apex.renderClock hold, no
      // frame.time) is never paced: a slider move there must still land.
      const _tlValuesOnly = !_tlSetMoved && _tlLoGen === _lbGen;
      const _tlPaced = _tlValuesOnly && frameTime > _tlUpT && frameTime - _tlUpT < TL_VALUES_DT;
      if (framePerChunk > 0 && frameAllLights && !_tlPaced &&
          (_tlSetMoved || _tlGen !== frameAllLightsGen || _tlLoGen !== _lbGen)) {
        const AL = frameAllLights;
        const tn = Math.min(TRACK_LIGHT_CAP, (AL.length / 15) | 0), td = _tlScratch;
        // THIRTEEN of the sixteen lanes are baked-static — the same split
        // js/lighting/frame-lights.js makes upstream, where only rgb can move. _tlScratch
        // is module-scope and written nowhere else, so its static lanes survive
        // between frames and only need writing when the SET changes. Gen moves
        // every frame under flicker or the warm-up ramp; keying on it alone would
        // rewrite all 16 lanes of up to TRACK_LIGHT_CAP 1024 records to change three.
        if (_tlSetMoved || _tlLoGen !== _lbGen) {
          for (let i = 0; i < tn; i++) {
            const o = i * 15, b = i * 16;
            td[b]    = AL[o];        td[b+1]  = AL[o+1];      td[b+2]  = AL[o+2];  td[b+3]  = AL[o+6];
            td[b+7]  = AL[o+12];
            td[b+8]  = AL[o+7];      td[b+9]  = AL[o+8];      td[b+10] = AL[o+9];  td[b+11] = AL[o+13];
            td[b+12] = AL[o+10];     td[b+13] = AL[o+11];     td[b+14] = AL[o+14];
            td[b+15] = _hasLB ? LampBake.liveOnlyAt(AL, o) : 0;
          }
          _tlLoGen = _lbGen;
        }
        for (let i = 0; i < tn; i++) {
          const o = i * 15, b = i * 16;
          td[b+4] = AL[o+3];  td[b+5] = AL[o+4];  td[b+6] = AL[o+5];
        }
        // The rgb lanes are interleaved 3-in-16, so the changed bytes are not a
        // contiguous range and the upload itself cannot shrink. Only the CPU
        // pack does — which is the half that scales with lamp count.
        if (tn > 0) device.queue.writeBuffer(trackLightSBO, 0, td, 0, tn * 16);
        _tlSrc = frameAllLights; _tlStaticGen = staticGen; _tlGen = frameAllLightsGen; _tlUpT = frameTime;
      }
      // Allocator tracks the TABLES: reset on a set or CAP change, never on a
      // colour-only gen bump (tables key on positions, which flicker leaves
      // alone). OUTSIDE the block above — a cap-only change no longer enters it.
      if (framePerChunk > 0 && frameAllLights && (_tlSetMoved || _tlCapPrev !== _tlCap)) {
        if (CHK) CHK.resetLampSeg();
        _tlCapPrev = _tlCap;
      }
      frameLights = nL > 0 ? L : null;
      frameNL = nL;
      _fcPlanesIsFrame = false;   // viewProj (re)written — the shared plane scratch is stale
    }

    // Sky uniform upload (SkyU; consumed by drawSky). Accepts a frame or sky obj.
    function _writeSky(f) {
      const ivp = f.invViewProj || IDENT;
      skyData.set(ivp.length === 16 ? ivp : (ivp.length > 16 && ivp.subarray ? ivp.subarray(0, 16) : IDENT), 0);
      const z = f.zenith || f.skyZenith || [0.18, 0.40, 0.78];
      const h = f.horizon || f.skyHorizon || [0.62, 0.74, 0.88];
      const sd = f.sunDir || [0.3, 0.6, 0.5];
      const sc = f.sunColor || [1.0, 0.95, 0.9];
      const cg = f.cityGlow || [0, 0, 0];
      skyData[16]=z[0]; skyData[17]=z[1]; skyData[18]=z[2]; skyData[19]=0;
      skyData[20]=h[0]; skyData[21]=h[1]; skyData[22]=h[2]; skyData[23]=0;
      skyData[24]=sd[0]; skyData[25]=sd[1]; skyData[26]=sd[2]; skyData[27]=0;
      skyData[28]=sc[0]; skyData[29]=sc[1]; skyData[30]=sc[2]; skyData[31]=0;
      skyData[32]=cg[0]; skyData[33]=cg[1]; skyData[34]=cg[2]; skyData[35]=0;
      skyData[36]=f.stars ? 1 : 0;
      skyData[37]=f.cloud != null ? f.cloud : 0;
      skyData[38]=f.time != null ? f.time : 0;
      skyData[39]=f.moon != null ? f.moon : 0;
      skyData[40]=f.starBright != null ? f.starBright : 1;
      skyData[41]=f.cloudSpeed != null ? f.cloudSpeed : 1;
      // SKY GRADIENT / STAR DENSITY knobs (GLX parity); defaults reproduce shipped.
      skyData[42]=f.skyGrad     != null ? f.skyGrad     : 0.35;
      skyData[43]=f.starDensity != null ? f.starDensity : 1;
      // p2: MIE SCATTER / CLOUD SILVER / SUN AUREOLE / SUN DISC SIZE pure-look
      // knobs (GLX parity). Always pack the resolved value — WGSL reads these
      // lanes directly (0 is a valid "off" for the first three), so an unset
      // lane must carry the real 1.0 default, not be treated as "no knob".
      skyData[44]=f.mieScatter    != null ? f.mieScatter    : 1;
      skyData[45]=f.cloudSilver   != null ? f.cloudSilver   : 1;
      skyData[46]=f.coronaAureole != null ? f.coronaAureole : 1;
      skyData[47]=f.sunDiscSize   != null ? f.sunDiscSize   : 1;
      // p3.x: DAY SKY BLUE knob (GLX parity, def 1.0 = as-shipped). Always pack the
      // resolved value — WGSL reads the lane directly (0 is a valid "no band").
      skyData[48]=f.daySkyBlue    != null ? f.daySkyBlue    : 1;
      // p3.yzw + p4: STAR SIZE / STAR TWINKLE / MOON DISC SIZE / MOON HALO / SUN
      // CORONA RING / SUN HORIZON SQUASH / CITY GLOW REACH knobs (GLX parity).
      // WGSL reads these lanes directly, so every unset lane must carry the real
      // 1.0 default (= as-shipped), not 0.
      skyData[49]=f.starSize      != null ? f.starSize      : 1;
      skyData[50]=f.starTwinkle   != null ? f.starTwinkle   : 1;
      skyData[51]=f.moonDiscSize  != null ? f.moonDiscSize  : 1;
      skyData[52]=f.moonHalo      != null ? f.moonHalo      : 1;
      skyData[53]=f.sunCorona     != null ? f.sunCorona     : 1;
      skyData[54]=f.sunSquash     != null ? f.sunSquash     : 1;
      skyData[55]=f.cityGlowReach != null ? f.cityGlowReach : 1;
      // p5.x: CLOUD DEFINITION (GLX uCloudDef). 0 is a valid "soft smear".
      skyData[56]=f.cloudDef      != null ? f.cloudDef      : 1;
      // p5.y: storm lightning flash 1→0 (frameSky.lightning from game.js).
      skyData[57]=f.lightning    != null ? f.lightning    : 0;
      skyData[58]=0; skyData[59]=0;
      device.queue.writeBuffer(skyUBO, 0, skyData);
    }

    let encoder = null, litPass = null, currentView = null, _drawSlot = 0, _drawOverflowWarned = false;
    function begin(frame) {
      _presentCount++;   // frame counter for the GPU-error cap (errors are attributed to the frame they arrive in)
      if (_gpuErrLastPresent >= 0 && _presentCount - _gpuErrLastPresent > GPU_ERR_QUIET_FRAMES) { _gpuErrFrames = 0; _gpuErrRun = 0; }
      if (_lost) return false;
      if (_softGpu && _softDisplayPending) {
        if (_softFrameHeld()) return false;
        _softDisplayPending = false; _softDisplayEpoch++;   // abandon the stuck read (#11828)
      }
      try {
        // Before ANY of this frame's work: a pending capture that needs a
        // copyable swapchain gets its reconfigure here, where nothing has been
        // encoded yet and no view has been acquired (present() acquires it).
        if (_wantCopyable && !_swapCopyable && !_softGpu) {
          _wantCopyable = false; _swapCopyable = true;
          // Commit only on success: left "copyable" after a failed configure, the
          // next _capEncode would copy a non-COPY_SRC texture (a phantom GPU error).
          const _cfgErr = _configureCanvas();
          if (_cfgErr) { _swapCopyable = false; if (_capReq) { const r = _capReq; _capReq = null; r.reject(new Error("swapchain reconfigure failed: " + _cfgErr)); } }
        }
        lastFrame = frame || null;
        if (width < 1) resize();
        ensureTargets();
        if (!sceneView) return false;
        _drawSlot = 0;
        _fxQuadSlot = 0; _fxDecalSlot = 0; _fxQuadOverflow = 0;
        _mirDone = false;   // P2: this frame's inset is not drawn yet
        _activeFrameBG = frameBindGroup;   // main pass samples the real probe cube once live
        _writeFrame(frame || {});
        const fc = (frame && frame.fogColor) || [0.5, 0.6, 0.7];
        encoder = device.createCommandEncoder();
        _passSamples = (_msaaCount > 1 && sceneMSView) ? _msaaCount : 1;
        const colorAtt = _passSamples > 1
          ? { view: sceneMSView, resolveTarget: sceneView, clearValue: { r: fc[0], g: fc[1], b: fc[2], a: 1 },
              loadOp: "clear", storeOp: "discard" }
          : { view: sceneView, clearValue: { r: fc[0], g: fc[1], b: fc[2], a: 1 },
              loadOp: "clear", storeOp: "store" };
        const rp = {
          colorAttachments: [colorAtt],
          depthStencilAttachment: {
            view: _passSamples > 1 ? depthMSView : depthView,
            depthClearValue: 1.0, depthLoadOp: "clear", depthStoreOp: "store",
          },
        };
        _gpuFrameTimerEpoch = -1;
        if (_gpuTimerOn && _gpuQuerySet) {
          rp.timestampWrites = { querySet: _gpuQuerySet, beginningOfPassWriteIndex: 0, endOfPassWriteIndex: 1 };
          _gpuFrameTimerEpoch = _gpuTimerEpoch;
        }
        litPass = encoder.beginRenderPass(rp);
        return true;
      } catch (e) {
        // Device dying mid-begin must not throw into tick() ("Caught @ tick")
        // before device.lost reloads onto GLX — the overlay crash.
        _jsStrike("begin", e);
        return false;
      }
    }

    function drawSky(sky) {
      if (!litPass) return;
      _writeSky(sky || lastFrame || {});
      _setPipe(litPass, (_passSamples > 1 && skyPipelineMS) ? skyPipelineMS : skyPipeline);
      _setBG0(litPass, skyBindGroup);
      litPass.draw(3, 1, 0, 0);
    }

    // Write model + material into the per-draw CPU ring slot (no GPU upload yet).
    function _writeDraw(slot, model, opts) {
      const base = slot * DRAW_F32_STRIDE;
      const d = drawRing;
      d.set(model && model.length === 16 ? model : (model && model.length > 16 && model.subarray ? model.subarray(0, 16) : IDENT), base);
      const o = opts || {};
      d[base + 16] = o.emissive  != null ? o.emissive  : 0;
      d[base + 17] = o.alpha     != null ? o.alpha     : 1;
      d[base + 18] = o.roughness != null ? o.roughness : 0.7;
      d[base + 19] = o.metalness != null ? o.metalness : 0;
      d[base + 20] = o.specular  != null ? o.specular  : 0.5;
      d[base + 21] = o.detail    != null ? o.detail    : 0;
      d[base + 22] = o.clearcoat != null ? o.clearcoat : 0;
      d[base + 23] = o.carPaint  != null ? o.carPaint  : 0;
      d[base + 24] = o.sparkle   != null ? o.sparkle   : 1;
      d[base + 25] = o._instanced ? 1 : 0;
      d[base + 26] = o.surfaceId != null ? o.surfaceId : 0;
      // Floor/terrain over the ribbon: WGX depth loses the road, so fs_main
      // discards the LUT footprint. Never set this on cars/props (mat2.w).
      d[base + 27] = o.buryRibbon ? 1 : 0;
      // Lamp masks (DrawU.mat3.xy, lanes 28-29): all-ones = no cull. Ring
      // slots are reused across frames, so every writer must set them — a
      // stale chunk mask on a car draw would silently unlight it. drawChunked
      // overwrites per run.
      d[base + 28] = LAMP_MASK_ALL; d[base + 29] = LAMP_MASK_ALL;
      d[base + 30] = o.carFinish ? 1 : 0;   // DrawU.mat3.z: the finish 60-85 block runs for car paint only
      // lampRange (DrawU lanes 32-34): zeroed for EVERY draw — a stale
      // per-chunk range from a prior chunked draw would silently rebind that
      // chunk's lamp slice. drawChunked overwrites when per-chunk is active.
      d[base + 32] = 0; d[base + 33] = 0; d[base + 34] = 0;
      // packDraw (lane 35): 1 = sample the material pack. draw/drawInstanced
      // clear it for meshes that cannot take a pack mid (_packDraw).
      d[base + 35] = 1;
    }
    // Pack-material reach of a mesh's vertex mat ids: `pack` = some vertex is a
    // hoisted pack mid (1..16, not identity 3/15), `zero` = some vertex has no
    // mat (it shades with the draw's surfaceId). Mirrors fs_main's vMatId.
    const _isPackMid = (m) => { const i = Math.floor(m + 0.5); return i >= 1 && i <= 16 && i !== 3 && i !== 15; };
    function _matReach(data) {
      const pos = data && data.pos, mat = data && data.mat;
      const n = pos ? (pos.length / 3) | 0 : 0;
      if (!mat || mat.length !== n) return { pack: false, zero: n > 0 };
      let pack = false, zero = false;
      for (let i = 0; i < n && !(pack && zero); i++) {
        const m = mat[i];
        if (!(m > 0.5)) zero = true;
        else if (_isPackMid(m)) pack = true;
      }
      return { pack, zero };
    }
    // Uniform per-draw gate for fs_main's pack taps. Unknown meshes (chunked,
    // road pieces) and road / buryRibbon draws (LUT-classified asphalt) sample.
    function _packDraw(mesh, o) {
      const r = mesh && mesh._matReach;
      if (!r || o.buryRibbon || o.surfaceId === 16) return 1;
      return (r.pack || (r.zero && _isPackMid(o.surfaceId || 0))) ? 1 : 0;
    }
    // Post-pass uniforms that are a pure function of the render size / knobs (bloom mip steps, blur taps, FXAA and
    // SGSR texel sizes) were re-uploaded every frame (~12 writeBuffer calls of unchanged bytes). Shadow the last
    // bytes written per (buffer, byte offset) and skip a write that would store the same values. A fresh buffer
    // has no shadow, so its first write always lands; this is the ONLY writer of the buffers it is used on.
    const _uboShadow = new WeakMap();
    function _writeUBOIfChanged(buf, off, data, n) {
      let sh = _uboShadow.get(buf);
      const need = (off >> 2) + n;
      if (!sh) { sh = new Float32Array(Math.max(need, buf.size >> 2)).fill(NaN); _uboShadow.set(buf, sh); }
      else if (sh.length < need) { const g = new Float32Array(need).fill(NaN); g.set(sh); sh = g; _uboShadow.set(buf, sh); }
      const base = off >> 2;
      let same = true;
      for (let i = 0; i < n; i++) if (sh[base + i] !== data[i]) { same = false; break; }
      if (same) return;
      for (let i = 0; i < n; i++) sh[base + i] = data[i];
      device.queue.writeBuffer(buf, off, data, 0, n);
    }
    // One (or ranged) writeBuffer for every slot filled this pass — call before
    // litPass.end(). writeBuffer is queue-ordered before submit, so draws
    // recorded earlier still see the data.
    function _flushDrawUBO() {
      if (!drawUBO || _drawSlot <= 0) return;
      // Clamp: the slot counter keeps counting past the ring on overflow
      // frames (draws beyond the cap are skipped, not recorded), and an
      // unclamped length would write past drawRing's end — a synchronous
      // OperationError inside present() reads as a device strike.
      device.queue.writeBuffer(drawUBO, 0, drawRing, 0, Math.min(_drawSlot, MAX_DRAWS) * DRAW_F32_STRIDE);
      if (_drawSlot > MAX_DRAWS && !_drawOverflowWarned) { _drawOverflowWarned = true; Log.warn("gfx", "WGX draw ring overflow: " + (_drawSlot - MAX_DRAWS) + " draw(s) dropped past " + MAX_DRAWS); }
    }
    function _flushQuadFxUBO() {
      if (!quadFxUBO || _fxQuadSlot <= 0) return;
      // Clamp: _fxQuadSlot keeps counting past the ring on overflow frames, and
      // an unclamped length would write past quadFxRing's end.
      const nQ = Math.min(_fxQuadSlot, FX_QUAD_SLOTS);
      device.queue.writeBuffer(quadFxUBO, 0, quadFxRing, 0, nQ * FX_F32_STRIDE);
      if (_fxQuadOverflow) Log.warn("gfx", "WGX fx-quad ring overflow: " + _fxQuadOverflow + " stamp(s) dropped");
    }
    function _flushDecalUBO() {
      if (!decalUBO || _fxDecalSlot <= 0) return;
      // Same clamp as the quad flush above — the counter outruns the ring.
      device.queue.writeBuffer(decalUBO, 0, decalFxRing, 0, Math.min(_fxDecalSlot, FX_DECAL_SLOTS) * FX_F32_STRIDE);
    }
    // All three lit-pass rings share one encoder. Flush together before end()
    // so a future End site cannot upload draws and forget FX (or the reverse).
    function _flushLitRings() {
      _flushDrawUBO();
      _flushQuadFxUBO();
      _flushDecalUBO();
    }
    // Redundant-state filter. Consecutive draws nearly always share the
    // pipeline, group 0, and vertex buffers, but every call was recorded and
    // Dawn-validated anyway — measured live (Monza race frame): 251
    // setPipeline / 720 setBindGroup / 568 setVertexBuffer for ~320 draws.
    // The cache lives as expandos on the ENCODER: a new pass is a new wrapper
    // object, so state resets itself and no per-pass bookkeeping can go
    // stale. Every state call on a cached pass MUST route through these
    // helpers — a raw pass.setPipeline beside them would silently desync.
    function _setPipe(pass, p) {
      if (pass.__pipe !== p) { pass.setPipeline(p); pass.__pipe = p; }
    }
    function _setBG0(pass, bg, dyn) {
      // A dynamic-offset group 0 (fx quad/decal rings) re-sets every call and
      // poisons the cache so the next plain group 0 always re-binds.
      if (dyn) { pass.setBindGroup(0, bg, dyn); pass.__bg0 = null; return; }
      if (pass.__bg0 !== bg) { pass.setBindGroup(0, bg); pass.__bg0 = bg; }
    }
    function _setVB0(pass, buf) {
      if (pass.__vb0 !== buf) { pass.setVertexBuffer(0, buf); pass.__vb0 = buf; }
    }
    function _setVB1(pass, buf) {
      if (pass.__vb1 !== buf) { pass.setVertexBuffer(1, buf); pass.__vb1 = buf; }
    }
    // The state call that escaped the filter above. createChunkedMesh assigns
    // ONE index buffer to every chunk of a mesh, so the per-chunk-lamp path
    // (one draw per visible chunk) and castShadow's chunk loop re-set the
    // identical buffer for every chunk they draw — same redundancy the
    // pipeline/bind-group/vertex-buffer caches were added to remove, on the one
    // call nobody wrapped.
    function _setIB(pass, buf, fmt) {
      if (pass.__ib !== buf || pass.__ibf !== fmt) {
        pass.setIndexBuffer(buf, fmt);
        pass.__ib = buf; pass.__ibf = fmt;
      }
    }
    // Slot 0 = packed pos/nrm/colour (stride 28), slot 1 = instance.
    // Group 2 = mat+trk storage (vertex_index). Road draws bind the piece's
    // authored buffer; bury/floor keep the world LUT (magic 12345).
    function _bindLitVerts(pass, vbuf, instBuf, attrBG, authored) {
      _setVB0(pass, vbuf);
      _setVB1(pass, instBuf || identInstanceBuf);
      // Always the world LUT when one exists. Authored storage[vid] + a
      // location-3 interpolator shards dashes on Dawn (measured). Floor
      // bury and road markings both read trkFromWorld(wpos). `authored`
      // stays in the signature so call sites do not drift.
      const bg2 = _roadLutBG || attrBG || zeroAttrBG;
      if (pass.__bg2 !== bg2) { pass.setBindGroup(2, bg2); pass.__bg2 = bg2; }
      void authored;
    }

    // Coplanar terrain wins depth on SwiftShader-Dawn even when the road ribbon
    // draws second with negative bias. Push detail-bearing ground draws away.
    // Pooled: the allocating branch fired on exactly the most common draws
    // (road forces doubleSided, every detail>0.2 mesh gets a bias), so a city
    // track paid 2-3 fresh objects × hundreds of draws × 60 fps — the same GC
    // class the instanced path's _instDrawOpts pooling already fixed. The bag
    // is consumed synchronously by _writeDraw/_litPipeline within the call.
    const _litOptsBag = {
      emissive: 0, alpha: 1, roughness: 0.7, metalness: 0, specular: 0.5,
      detail: 0, clearcoat: 0, carPaint: 0, carFinish: false, sparkle: 1, _instanced: false,
      surfaceId: 0, buryRibbon: false, depthBias: null, doubleSided: false,
      noAlphaWrite: false, decal: false, depthCompare: undefined,
      noDepthTest: false,
    };
    // GL-order [factor, units] like every other depthBias (see _litPipeline).
    // WGX-only divergence: GLX/TLX draw the road at its game.js [-8, -16] and
    // the floor at [4, 8]; WGX drops the road bias (surfaceId 16 below) and
    // pushes the buried floor a little further back instead.
    const _BIAS_BURY = [5, 10], _BIAS_DETAIL = [3, 6];
    function _litOpts(opts) {
      const o = opts || {};
      let bias = o.depthBias !== undefined ? o.depthBias : null;
      let dbl = !!o.doubleSided;
      // An explicit bias wins (terrain [2, 10], floor [4, 16] from game.js): at
      // _BIAS_BURY for both, floor and terrain tied and fought.
      if (o.buryRibbon) bias = o.depthBias || _BIAS_BURY;
      else if (!o.depthBias && !o.surfaceId && (o.detail || 0) > 0.2) bias = _BIAS_DETAIL;
      if (o.surfaceId === 16) {
        // Winding is already swapped in _expandPull; doubleSided lets the
        // underside/skirts z-fight the top (chopped asphalt). Do NOT mark
        // decal/always-pass and do NOT keep GL [-8,-16] — those bury tyres.
        // No road bias: later car draws win the contact; buryRibbon terrain
        // sits behind so LUT misses cannot punch holes in the tarmac.
        dbl = true;
        bias = null;
      }
      if (bias === (o.depthBias !== undefined ? o.depthBias : null) && dbl === !!o.doubleSided) return o;
      const b = _litOptsBag;
      b.emissive = o.emissive; b.alpha = o.alpha; b.roughness = o.roughness;
      b.metalness = o.metalness; b.specular = o.specular; b.detail = o.detail;
      b.clearcoat = o.clearcoat; b.carPaint = o.carPaint; b.carFinish = o.carFinish; b.sparkle = o.sparkle;
      b._instanced = o._instanced; b.surfaceId = o.surfaceId;
      b.buryRibbon = o.buryRibbon; b.noAlphaWrite = o.noAlphaWrite;
      b.decal = o.decal; b.depthCompare = o.depthCompare;
      b.noDepthTest = o.noDepthTest;
      b.depthBias = bias; b.doubleSided = dbl;
      return b;
    }

    function draw(mesh, model, opts) {
      if (!litPass || !mesh || !mesh.vbuf) return;
      const o = _litOpts(opts);
      const slot = _drawSlot++;
      if (slot >= MAX_DRAWS) return;
      _writeDraw(slot, model, o);
      drawRing[slot * DRAW_F32_STRIDE + 35] = _packDraw(mesh, o);
      _setPipe(litPass, _litPipeline(o));
      _setBG0(litPass, _activeFrameBG);
      _dynOff[0] = slot * DRAW_STRIDE;
      litPass.setBindGroup(1, drawBindGroup, _dynOff);
      if (mesh.pieces) {
        for (let i = 0; i < mesh.pieces.length; i++) {
          const p = mesh.pieces[i];
          _bindLitVerts(litPass, p.vbuf, identInstanceBuf, p.attrBG, o.surfaceId === 16);
          _drawGeom(litPass, p);
        }
        return;
      }
      _bindLitVerts(litPass, mesh.vbuf, identInstanceBuf, mesh.attrBG, o.surfaceId === 16);
      _drawGeom(litPass, mesh);
    }

    // Merge-run state for drawChunked, hoisted to module scope and POOLED —
    // the per-call closure + a fresh run object per state change were the same
    // GC class the instanced path's _instDrawOpts pooling (and _litOptsBag)
    // already fixed: hundreds of allocations per frame on a city track. The
    // bag is consumed synchronously within one drawChunked call; refs are
    // nulled at the end of each call.
    // Two 24-bit mask halves for the lights whose radius reaches an AABB.
    // Written to module scratch (_lm0/_lm1) — one caller, synchronous.
    // _lmGen advances in _writeFrame when any ranked slot's pos/radius moves;
    // _lmCache keys per-chunk masks on it (entries die with their chunk).

    // Fallback path: tonemap blit (HDR scene -> swapchain). Used when
    // the post chain never built or a target is missing this frame.
    function _tonemapBlit(exposure) {
      device.queue.writeBuffer(blitUBO, 0, _blitParams(blitData, exposure, _TONE_STANDIN));
      const bp = encoder.beginRenderPass({
        colorAttachments: [{ view: currentView, clearValue: { r: 0, g: 0, b: 0, a: 1 },
          loadOp: "clear", storeOp: "store" }],
      });
      bp.setPipeline(blitPipeline);
      bp.setBindGroup(0, blitBindGroup);
      bp.draw(3, 1, 0, 0);
      _mirrorComposite(exposure, _TONE_STANDIN, null, bp);   // P2: the inset rides the blit's pass
      bp.end();
    }

    // BlitU = params (exposure, flip, mip, _) + tone (aces a,b,c,d | e, whitePoint)
    // from T: _TONE_STANDIN, or a frame's tune (the mirror; null = knob defaults).
    const _ONE3W = [1, 1, 1];
    function _blitParams(dst, exposure, T) {
      dst[0] = exposure; dst[1] = 0; dst[2] = 0; dst[3] = 0;   // w 0: no grade (the plain tonemap blit)
      for (let i = 0; i < 6; i++) dst[4 + i] = PostCommon.knob(T, _TONE_IDS[i]);
      for (let i = 10; i < dst.length; i++) dst[i] = 0;
      return dst;
    }

    // Separable 5-tap gaussian (GLX BLUR_FS). `times` = 1 for SSAO, 2 for god-ray.
    // Each H/V pass gets its own dynamic-offset slot in blurUBO — see _buildPost.
    function _blurSep(pipe, srcView, tmpView, srcBG, tmpBG, texX, texY, times) {
      if (!pipe || !srcView || !tmpView || !srcBG || !tmpBG || !blurUBO) return;
      const n = times || 1;
      const stride = _blurStride || 256;
      const slots = _blurSlots || 16;
      for (let i = 0; i < n; i++) {
        const sx = (1 + i) * texX, sy = (1 + i) * texY;
        const s = postScratch;
        s[0] = sx; s[1] = 0; s[2] = 0; s[3] = 0;
        let off = ((_blurWriteSlot++) % slots) * stride;
        _writeUBOIfChanged(blurUBO, off, s, _Post.BLUR_UNIFORM_BYTES / 4);
        let p = encoder.beginRenderPass({ colorAttachments: [{ view: tmpView, loadOp: "clear",
          clearValue: { r: 0, g: 0, b: 0, a: 1 }, storeOp: "store" }] });
        p.setPipeline(pipe); p.setBindGroup(0, srcBG, [off]); p.draw(3, 1, 0, 0); p.end();
        s[0] = 0; s[1] = sy;
        off = ((_blurWriteSlot++) % slots) * stride;
        _writeUBOIfChanged(blurUBO, off, s, _Post.BLUR_UNIFORM_BYTES / 4);
        p = encoder.beginRenderPass({ colorAttachments: [{ view: srcView, loadOp: "clear",
          clearValue: { r: 0, g: 0, b: 0, a: 1 }, storeOp: "store" }] });
        p.setPipeline(pipe); p.setBindGroup(0, tmpBG, [off]); p.draw(3, 1, 0, 0); p.end();
      }
    }

    // GLX parity (js/render/glx/glx.js envFaceBegin/End): capture ONE cube face of the world
    // around the player car per frame into a real RGBA16F cube; after a full 6-face
    // cycle the LIT car-paint block samples it (Block 7, envProbeStr). game.js re-issues
    // the world draws (track meshes then drawSky, NO cars) between begin/end — they record
    // into the face's own pass via litPass, so every lighting uniform matches the frame.
    let _envInitFailed = false;   // a partial envInit is never retried: see the catch
    function envInit() {
      if (envCubeTex || _envInitFailed) return;
      // Perf hunt 5 W1: every envCube tap is textureSampleLevel(.., rough * 2.5) with rough <= 1 after the SAA
      // clamp (wgsl-chunks.js), so a trilinear tap reads level 3 at most. Levels 4-6 of the 64 px cube were built
      // and never read: 18 of the ladder's 36 passes per cube (the census's 64x64/rgba16float wide-frame rows).
      const envMips = Math.min(Math.floor(Math.log2(ENV_SIZE)) + 1, Math.ceil(ENV_LOD_MAX) + 1);
      try {
        envCubeTex = device.createTexture({
          size: [ENV_SIZE, ENV_SIZE, 6], dimension: "2d", format: SCENE_FORMAT,
          mipLevelCount: envMips,
          usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
        });
        envSampleView = envCubeTex.createView({ dimension: "cube" });
        _mipPrewarm(SCENE_FORMAT);
        envFaceViews = [];
        for (let f = 0; f < 6; f++)
          envFaceViews.push(envCubeTex.createView({ dimension: "2d", baseArrayLayer: f, arrayLayerCount: 1, baseMipLevel: 0, mipLevelCount: 1 }));
        envDepthTex = device.createTexture({
          size: [ENV_SIZE, ENV_SIZE], format: DEPTH_FORMAT, usage: _transientRenderUsage(),   // P6: clear + discard only
        });
        envDepthView = envDepthTex.createView();
      } catch (e) {
        // RELEASE WHAT WAS MADE, AND LATCH. envCubeTex was assigned first, so a
        // throw from any later view/texture (OOM on the device class this
        // probe is gated for) would leave the re-entry guard satisfied with
        // envFaceViews empty — and every following envFaceBegin would pass an
        // undefined view to beginRenderPass: one validation error per probe
        // cycle for the life of the tab, enough to climb the GPU-error ladder
        // off a working device. Same rule as createMesh / _makeAttrBG / _capEncode.
        try { if (envCubeTex) envCubeTex.destroy(); } catch (_) { /* already invalid */ }
        try { if (envDepthTex) envDepthTex.destroy(); } catch (_) { /* already invalid */ }
        envCubeTex = null; envSampleView = null; envFaceViews = null; envDepthTex = null; envDepthView = null;
        _envInitFailed = true;
        try { Log.warn("gfx", "WGX env probe allocation failed — analytic reflections only:", e && e.message); } catch (_) { /* harness */ }
      }
    }

    // Open the pass for one cube face: set the face camera, upload it as the frame
    // uniforms, and point litPass at the face target. Returns the face's RAW invViewProj
    // for drawSky. The env-render frame group binds the PLACEHOLDER cube so the face
    // being written is never simultaneously sampled (feedback). Runs BEFORE begin(), so
    // it uses its own encoder, submitted in envFaceEnd — fully isolated from the frame.
    function envFaceBegin(face, eye, frame) {
      // Minimal rung sheds the probe entirely: 6 extra world passes + an
      // rgba16f mip cube is exactly the discretionary load a device that has
      // already died twice cannot carry. game.js checks the null return.
      // LITE (every phone / WebKit) sheds it too: a cube cycle is six world
      // passes, 36 mip render passes and seven extra submits, each face
      // re-uploading the frame UBO and the light SBO, on the rung whose whole
      // point is the jetsam budget — the same gate the car map, lamp map and
      // SSR already honour on LITE. Desktop keeps the live mirror.
      if (_lost || WGX_MINIMAL || WGX_LITE || _envInitFailed || !skyPipeline) return null;
      if (!envCubeTex) envInit();
      // envInit() LATCHES and returns normally on an allocation failure, so
      // re-check before anything is mutated: falling through handed a null
      // face view to beginRenderPass, and the throw escaped past envFaceEnd —
      // leaving frame.viewProj/eye/cullDist on the probe camera for good.
      if (!envFaceViews) return null;
      // A shrink that freed the targets and failed to realloc dropped the frame groups
      // (they named the freed SSR view): refuse; game.js retries the face.
      if (!_envFrameBG) return null;
      _passSamples = 1;
      const F = ENV_FACES[face];
      _envTgt[0] = eye[0] + F[0][0]; _envTgt[1] = eye[1] + F[0][1]; _envTgt[2] = eye[2] + F[0][2];
      M4.lookAtTo(_envView, eye, _envTgt, F[1]);
      M4.perspectiveTo(_envProj, Math.PI / 2, 1, 0.4, 900);
      M4.mulTo(_envVP, _envProj, _envView);   // raw GL view-proj
      M4.invertTo(_envInvVP, _envVP);          // for drawSky ray reconstruction (raw, pre-Z01)
      // Keep probe VP on `frame` until envFaceEnd so drawWorldMeshes culls
      // propBatches against the face frustum (GLX envFaceBegin parity).
      const svVP = frame.viewProj, svEye = frame.eye, svCull = frame.cullDist;
      _envFrame = frame;
      _envSvVP = svVP; _envSvEye = svEye; _envSvCull = svCull;
      frame.viewProj = _envVP; frame.eye = eye;
      // Radial cull for leftover probe geometry (GLX envFaceBegin). Chunked
      // city is skipped on probe faces (game.js envProbe + drawChunked no-op
      // while _envEncoder is live). Cap remaining at 150 m; keep a tighter
      // main-camera cull when present.
      frame.cullDist = svCull > 0 ? Math.min(svCull, ENV_CULL_M) : ENV_CULL_M;
      _writeFrame(frame);
      const fc = (frame && frame.fogColor) || [0.5, 0.6, 0.7];
      // This frame's shadow passes are still PENDING (they ride the frame
      // submit) while the face submits its own encoder in envFaceEnd — so the
      // probe was lit by LAST frame's shadow map. Flush them first, exactly as
      // _shadowEncoderBegin does between two shadow passes.
      if (SHD) SHD.flushPending();
      _envEncoder = device.createCommandEncoder();
      litPass = _envEncoder.beginRenderPass({
        colorAttachments: [{ view: envFaceViews[face], clearValue: { r: fc[0], g: fc[1], b: fc[2], a: 1 },
          loadOp: "clear", storeOp: "store" }],
        // Nothing samples the env cube's depth after the face is drawn (it
        // exists only to sort the face), so let the tiler drop it at pass end
        // instead of writing 6 depth faces per probe back to memory.
        depthStencilAttachment: { view: envDepthView, depthClearValue: 1.0, depthLoadOp: "clear", depthStoreOp: "discard" },
      });
      encoder = _envEncoder;
      _drawSlot = 0; _fxQuadSlot = 0; _fxDecalSlot = 0; _fxQuadOverflow = 0;
      _activeFrameBG = _envFrameBG;   // placeholder cube while rendering into the real one
      return _envInvVP;
    }

    // Close + submit the face pass. After all six faces the probe goes live: mips
    // are blitted and the main frame group samples the real cube (LIT LOD = rough * maxLod).
    function envFaceEnd(face) {
      if (_envFrame) {
        _envFrame.viewProj = _envSvVP;
        _envFrame.eye = _envSvEye;
        _envFrame.cullDist = _envSvCull;
        _envFrame = null;
      }
      if (!envCubeTex || !litPass || !_envEncoder) return false;
      try {
        _flushLitRings();
        litPass.end();
        _envFacesMask |= 1 << face;
        // Regenerate mips EVERY completed cube (GLX/TLX parity). Gating this on
        // !_envProbeLive left mip0 updating while higher LODs froze at the first
        // capture — lacquer roughness LOD stayed at the start-line reflection.
        // W3: recorded into the face's own encoder, after its pass (queue order kept): one submit, not two.
        if (_envFacesMask === 63) _generateMips(envCubeTex, 6, _envEncoder);
        device.queue.submit([_envEncoder.finish()]);
        if (_envFacesMask === 63) {
          _envFacesMask = 0;
          if (!_envProbeLive) {
            _envProbeLive = true;
            envCubeView = envSampleView;   // main frame group now mirrors the real world
            _rebuildFrameBG();
          }
        }
      } finally {
        litPass = null; encoder = null; _envEncoder = null;
        _activeFrameBG = frameBindGroup;
      }
    }

    // ── REAR-VIEW MIRROR (js/render/shared/mirror-pass.js) ──────────────────
    // The env probe's shape with a 2-D target: game.js puts the mirror camera on
    // `frame` and calls this BEFORE begin(), so it records into its OWN encoder,
    // submitted in mirrorEnd — every shared buffer it writes (frame UBO, draw
    // rings, sky UBO, instance packs) is rewritten by begin() after that submit,
    // in queue order. 1× like the probe: the lit and sky pipelines have 1×
    // variants, the FX ones do not, and the mirror draws world + car bodies only.
    // _mirrorComposite draws it, flipped (BLIT params.y), into the HUD rect.
    let mirTex = null, mirView = null, mirDepthTex = null, mirDepthView = null, mirW = 0, mirH = 0;
    // MIPMAPPED: the target is supersampled (mirror-pass.js SS) and minified into
    // the HUD rect; BLIT's level-0 read skipped texels and the image shimmered.
    // mirView is the render attachment (level 0 only), mirSampleView the chain
    // the composite reads at the level params.z names, through _mirSamp
    // (mipmapFilter linear — linearSampler has none). _generateMips rebuilds the
    // chain after each mirror submit.
    // Perf hunt 6 (the WGX twin of hunt 5 F1): mipLevelCount is what a tap reads, not the full chain. The inset's
    // explicit lod reads floor(lod)..floor(lod)+1; the glass's implicit LOD, bounded per draw by
    // PostCommon.mipFootprintLod (_mirGlassLod: session max), reads up to ceil(lod + 0.25) + 1. Unbounded twice in
    // a row (or no CPU arrays) latches the full chain; one unbounded frame does not; a zero viewProj is no bound.
    // Grow-only: mirrorBegin re-allocates when the count it needs exceeds the target's. As on TLX, the frame that
    // first raises the need (a glass's first bound, a rect change on a skipped mirror frame) reads the old count once.
    let mirSampleView = null, _mirSamp = null, _mirGlassLod = -Infinity, _mirGlassInf = 0;
    const _mirBox = [0, 0, 0, 0];
    let _mirPassSeq = 0;   // bumped per mirrorBegin: a batch's mirror instance view is valid only for the pass that culled it
    let _mirFreeze = false;
    let _mirEncoder = null, _mirDead = false, _mirRect = null, _mirRenders = 0, _mirComposites = 0, _mirFlip = true, _mirAllocs = 0;   // flip false: the broadcast PiP
    let _mirInPass = 0, _mirDone = false;   // P2: insets drawn inside the final pass; this frame's inset is already drawn
    let _mirUBO = null, _mirBG = null;
    // The live glass's group (drawMirrorGlass): built lazily on mirSampleView,
    // dropped with it — a resize must never leave it naming a destroyed view.
    let _mirGlassBG = null, _mirGlass = 0;
    const _mirData = new Float32Array(BLIT_BYTES / 4);
    function _mirrorFree() {
      try { if (mirTex) mirTex.destroy(); } catch (_) { /* already invalid */ }
      try { if (mirDepthTex) mirDepthTex.destroy(); } catch (_) { /* already invalid */ }
      mirTex = mirView = mirSampleView = mirDepthTex = mirDepthView = null; _mirBG = null; _mirGlassBG = null; mirW = mirH = 0; _mirRenders = 0;
    }
    // The inset's pixel rect in the present target (the composite's viewport), or null when none is drawn.
    function _mirInsetBox() {
      if (!_mirRect) return null;
      const cw = wantSpatialUpscale() ? presentW : width, ch = wantSpatialUpscale() ? presentH : height;
      const x = Math.round(_mirRect[0] * cw), y = Math.round(_mirRect[1] * ch);
      const w = Math.min(cw - x, Math.round(_mirRect[2] * cw)), h = Math.min(ch - y, Math.round(_mirRect[3] * ch));
      if (w < 2 || h < 2 || x < 0 || y < 0) return null;
      _mirBox[0] = x; _mirBox[1] = y; _mirBox[2] = w; _mirBox[3] = h;
      return _mirBox;
    }
    const _mirLodFor = (tw, th, b) => Math.max(0, Math.log2(Math.max(tw / b[2], th / b[3])));
    function _mirLevels(w, h) {
      const full = Math.floor(Math.log2(Math.max(w, h))) + 1, b = _mirInsetBox();
      if (_mirGlassLod === Infinity) return full;
      let need = b ? Math.floor(_mirLodFor(w, h, b)) + 2 : 1;
      if (_mirGlassLod > -Infinity) need = Math.max(need, Math.ceil(_mirGlassLod + 0.25) + 1);
      return Math.max(1, Math.min(full, need));
    }
    function mirrorBegin(frame, w, h) {
      // litPass/encoder set = begin() already ran this frame (or a probe face
      // is open): refuse rather than steal the pass.
      if (_lost || WGX_MINIMAL || _mirDead || !skyPipeline || litPass || encoder) return false;
      if (!frameBindGroup) return false;   // a shrink freed the targets and the realloc failed
      w = Math.max(16, Math.min(1024, w | 0)); h = Math.max(8, Math.min(512, h | 0));
      const lv = _mirLevels(w, h);
      if (!mirTex || w !== mirW || h !== mirH || lv > mirTex.mipLevelCount) {
        _mirrorFree();   // a grow drops the views, both bind groups and (with the texture) its __wgxMipLadder
        try {
          mirTex = device.createTexture({ size: [w, h], format: SCENE_FORMAT, mipLevelCount: lv,
            usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
          mirView = mirTex.createView({ baseMipLevel: 0, mipLevelCount: 1 });
          mirSampleView = mirTex.createView();
          mirDepthTex = device.createTexture({ size: [w, h], format: DEPTH_FORMAT, usage: _transientRenderUsage() });   // P6: clear + discard only
          mirDepthView = mirDepthTex.createView();
          mirW = w; mirH = h; _mirAllocs++;   // lifetime: _mirRenders restarts on each (GPU hunt 3)
        } catch (e) {
          _mirrorFree(); _mirDead = true;
          try { Log.warn("gfx", "WGX mirror allocation failed — mirror off:", e && e.message); } catch (_) { /* harness */ }
          return false;
        }
      }
      _passSamples = 1;
      _writeFrame(frame, true);   // true: no forward lamp-shadow slot in the mirror's re-ranked list
      const fc = (frame && frame.fogColor) || [0.5, 0.6, 0.7];
      if (SHD) SHD.flushPending();   // this frame's shadow maps land before the mirror samples them
      _mirPassSeq++;
      _mirFreeze = !!frame.mirrorFreezeInstanced;
      _mirEncoder = device.createCommandEncoder();
      litPass = _mirEncoder.beginRenderPass({
        colorAttachments: [{ view: mirView, clearValue: { r: fc[0], g: fc[1], b: fc[2], a: 1 },
          loadOp: "clear", storeOp: "store" }],
        depthStencilAttachment: { view: mirDepthView, depthClearValue: 1.0, depthLoadOp: "clear", depthStoreOp: "discard" },
      });
      encoder = _mirEncoder;
      _drawSlot = 0; _fxQuadSlot = 0; _fxDecalSlot = 0; _fxQuadOverflow = 0;
      _activeFrameBG = frameBindGroup;   // the real cube: the mirror target is not a cube face
      return true;
    }
    function mirrorEnd() {
      if (!_mirEncoder) return;
      try {
        if (litPass) { _flushLitRings(); litPass.end(); }
        _generateMips(mirTex, 1, _mirEncoder);   // recorded after the pass that wrote level 0, in the same submit
        device.queue.submit([_mirEncoder.finish()]);
        _mirRenders++;
      } finally {
        litPass = null; encoder = null; _mirEncoder = null;
      }
    }
    // Into the present target, after the post chain / fallback blit and before
    // the soft-display and capture copies read it. Its own UBO: blitUBO is
    // queue-written by the fallback blit in this same submit. T = the frame's
    // tune when the composite ran — its white point + ACES knobs, as GLX
    // MIRROR_FS / TLX mirror — or _TONE_STANDIN when the frame took the blit.
    // `o` (the present opts) only when the post chain graded the frame: the
    // inset then takes the same colour grade + dither (BLIT params.w).
    // `pass` (P2, hunt 4 — the WGX twin of hunt-2 G12): the frame's FINAL pass
    // on currentView, still open. With apex26.wgxInsetInPass on, the inset's
    // four calls (viewport, pipeline, bind group, draw) are recorded into it
    // before its end() — same operations, same order, same target, same bytes —
    // instead of a second pass that loads and stores the whole drawable again
    // (7.4 MB per frame at 1280×720). The call after that pass then finds
    // _mirDone and returns; with the knob off the in-pass call is a no-op and
    // the after-pass call opens its own pass, exactly as before.
    function _mirrorComposite(exposure, T, o, pass) {
      if (pass && !_insetInPass) return;
      if (_mirDone) return;
      if (!_mirRect || !mirSampleView || !_mirRenders || !blitPipeline || !currentView || !encoder) return;
      const b = _mirInsetBox();
      if (!b) return;
      const x = b[0], y = b[1], w = b[2], h = b[3];
      if (!_mirUBO) _mirUBO = device.createBuffer({ size: BLIT_BYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      if (!_mirSamp) _mirSamp = device.createSampler({ magFilter: "linear", minFilter: "linear", mipmapFilter: "linear" });
      if (!_mirBG) _mirBG = device.createBindGroup({ layout: blitPipeline.getBindGroupLayout(0), entries: [
        { binding: 0, resource: mirSampleView }, { binding: 1, resource: _mirSamp }, { binding: 2, resource: { buffer: _mirUBO } }] });
      // z = the mip level for this minification (target texels per rect pixel, log2).
      const lod = _mirLodFor(mirW, mirH, b);
      _blitParams(_mirData, exposure, T);
      _mirData[1] = _mirFlip ? 1 : 0; _mirData[2] = lod;   // y = flip left-right (0: the broadcast PiP)
      if (o) {
        const g = o.grade || null, gsh = g && g.shadow ? g.shadow : _ONE3W, ghi = g && g.hi ? g.hi : _ONE3W;
        _mirData[3] = 1; _mirData[10] = frameTime;
        _mirData[12] = PostCommon.knob(T, "contrast"); _mirData[13] = PostCommon.knob(T, "vibrance");
        _mirData[14] = PostCommon.knob(T, "saturation"); _mirData[15] = PostCommon.knob(T, "tint");
        _mirData[16] = gsh[0]; _mirData[17] = gsh[1]; _mirData[18] = gsh[2]; _mirData[19] = g && g.str != null ? g.str : 0;
        _mirData[20] = ghi[0]; _mirData[21] = ghi[1]; _mirData[22] = ghi[2]; _mirData[23] = PostCommon.knob(T, "blackLift");
      }
      device.queue.writeBuffer(_mirUBO, 0, _mirData);
      // The pass's own viewport was the full target; the inset is its last draw,
      // so nothing after it sees the narrowed viewport.
      const mp = pass || encoder.beginRenderPass({ colorAttachments: [{ view: currentView, loadOp: "load", storeOp: "store" }] });
      mp.setViewport(x, y, w, h, 0, 1);
      mp.setPipeline(blitPipeline);
      mp.setBindGroup(0, _mirBG);
      mp.draw(3, 1, 0, 0);
      if (!pass) mp.end(); else _mirInPass++;
      _mirDone = true;
      _mirComposites++;
    }

    // THE COCKPIT'S LIVE GLASS (gfx.js drawMirrorGlass; GLX post.js mirror.glass):
    // the mirror target — mipped by its own submit in mirrorEnd, before this
    // pass — on the glass mesh, one decal-ring slot through pGlass. Refused (the
    // caller lays its fallback) with no image yet, a dead target, the PiP (flip
    // false), a mirror pass still open (the target is that pass's attachment:
    // a usage conflict), no main pass, or a pass whose sample count pGlass was
    // not built for. uvRect (0, 1, 1, -1) is the (u, 1 - v) read fs_glass wants.
    function drawMirrorGlass(mesh, model, opts) {
      if (_mirEncoder || _mirDead || !mirSampleView || !_mirRenders || !_mirFlip) return false;
      if (!_fxReady || !pGlass || !litPass || _envEncoder || _passSamples !== (MSAA_COUNT > 1 ? MSAA_COUNT : 1)) return false;
      if (!mesh || !mesh.count || !mesh.vbuf || !model || _fxDecalSlot >= FX_DECAL_SLOTS) return false;
      if (!_mirGlassBG) {
        try {
          if (!_mirSamp) _mirSamp = device.createSampler({ magFilter: "linear", minFilter: "linear", mipmapFilter: "linear" });
          _mirGlassBG = device.createBindGroup({ layout: fxDecalLayout, entries: [
            { binding: 0, resource: { buffer: decalUBO, offset: 0, size: _Fx.DECAL_UNIFORM_BYTES } },
            { binding: 1, resource: mirSampleView },
            { binding: 2, resource: _mirSamp },
          ] });
        } catch (_) { _mirGlassBG = null; return false; }
      }
      const slot = _fxDecalSlot++, base = slot * FX_F32_STRIDE, s = decalFxRing;
      s.set(model.length > 16 && model.subarray ? model.subarray(0, 16) : model, base);
      s.set(frameVPGpu, base + 16);
      s[base + 48] = 0; s[base + 49] = 1; s[base + 50] = 1; s[base + 51] = -1;   // uvRect: (u, 1 - v)
      s[base + 52] = 1; s[base + 53] = 1; s[base + 54] = 1; s[base + 55] = 0;    // tint 1, no glow
      _setPipe(litPass, pGlass);
      _fxDecalDynOff[0] = slot * FX_STRIDE;
      _setBG0(litPass, _mirGlassBG, _fxDecalDynOff);
      _setVB0(litPass, mesh.vbuf);
      _setIB(litPass, mesh.ibuf, mesh.indexFormat);
      litPass.drawIndexed(mesh.count);
      _mirGlass++;
      if (_mirGlassLod < Infinity && (frameVPGpu[11] !== 0 || frameVPGpu[15] !== 0)) {   // Z01 leaves the x/y/w rows as GL's
        const l = !mesh.pos || !mesh.uv ? Infinity
          : PostCommon.mipFootprintLod(mesh.pos, mesh.uv, mesh.idx, model, frameVPGpu, width, height, mirW, mirH);
        if (l < Infinity) { _mirGlassInf = 0; _mirGlassLod = Math.max(_mirGlassLod, l); }
        else if (++_mirGlassInf >= 2 || !(l === l) || !mesh.pos) _mirGlassLod = Infinity;
      }
      return true;
    }

    // Reset the probe to the placeholder (track change / camera reset) so a stale cube
    // from another location never mirrors onto the paint until a fresh cycle completes.
    function envProbeReset() {
      _envFacesMask = 0; _envProbeLive = false;
      envCubeView = _envPlaceView || envCubeView;
      // SHD.rendered IS NOT RESET HERE, and the argument that it should be
      // (a latch with no invalidation path) does not survive its two callers:
      //
      //   - Track change. loadTrack already nulls _shadowSnapX/_shadowSnapZ/
      //     _shadowBox/_shadowSun* (js/game.js) BEFORE it calls this, so the
      //     next frame rebuilds the sun map unconditionally and re-sets the
      //     latch. There was never a stale-circuit window to close.
      //   - Tier shed. That caller (js/game.js, PerfGov.tier() >= 1) does NOT
      //     touch the snap keys, so clearing the latch here feeds IDENT to the
      //     LIT pass and the god-ray march with nothing scheduled to restore
      //     it: every static sun shadow switches off until the eye crosses a
      //     20 m cell, and indefinitely for a parked car or a static camera.
      //     It also runs AFTER the sun snap block in the same frame, so it
      //     clobbers a rebuild that just landed.
      //
      // A latch whose producer is re-armed by its own invalidation keys does not
      // need a second reset; one whose caller cannot re-arm it must not get one.
      _rebuildFrameBG();
    }

    // Project the (infinitely distant) sun to a texture-space UV + derive the
    // lens-flare / sun-shaft strengths (PostCommon.sunScreen, shared with GLX /
    // TLX). Returns null when the sun is behind the camera. Uses the RAW GL
    // view-proj (Z01 changes only clip z, not x/y/w).
    const _sunScr = { visible: false, ndcx: -5, ndcy: -5, flare: 0, shaft: 0 };   // PostCommon.sunScreen scratch
    const _sunOut = { ux: 0, uy: 0, flare: 0, shaft: 0, onScreen: false };
    function _sunScreen() {
      const r = PostCommon.sunScreen(frameSunDir, frameViewProj, frameSunColor, _sunScr);
      if (!r.visible) return null;
      // GL NDC (y-up) -> texture-space uv (y-down), matching POST_VS.
      // Compare the same f32 UV the composite receives, including its y flip.
      const ux = Math.fround(r.ndcx * 0.5 + 0.5), uy = Math.fround(0.5 - r.ndcy * 0.5);
      _sunOut.ux = ux; _sunOut.uy = uy; _sunOut.flare = r.flare; _sunOut.shaft = r.shaft;
      _sunOut.onScreen = ux >= 0 && ux <= 1 && uy >= 0 && uy <= 1;
      return _sunOut;
    }

    // Source: softPresentTex on software adapters (COPY_SRC; swapchain never
    // touched — first getCurrentTexture() breaks mapAsync device-wide), else
    // the swapchain texture. present() encodes copyTextureToBuffer on the
    // frame encoder; _capFinish maps after onSubmittedWorkDone. Optional
    // readback oracle — visible #game is the soft-present 2D blit; prefer
    // gfx-probe.mjs for the primary visible-canvas gate. One request in flight.
    function capturePixels(owner) {
      if (_lost) return Promise.reject(new Error("device lost"));
      if (_capReq) return Promise.reject(new Error("capture already pending"));
      return new Promise((resolve, reject) => { _capReq = { resolve, reject, owner }; });
    }
    // Encode the readback copy into the FRAME'S OWN encoder (call just before
    // its finish/submit), then start the map after submit. Split in two
    // because present() has TWO exits — the tonemap-blit fallback (post off /
    // perf tier dropped) and the full post chain — and a capture hooked on
    // only one of them starves whenever PerfGov moves the frame to the other.
    function _capEncode() {
      if (!_capReq) return null;
      try {
        // A LITE swapchain is configured without COPY_SRC (see
        // _configureCanvas). SAVE SCREENSHOT on such a device reconfigures
        // once, copyable, and reads the NEXT frame; this one is skipped.
        // THE RECONFIGURE CANNOT HAPPEN HERE: this runs AFTER the frame is
        // encoded against a view of the CURRENT swapchain texture and one
        // statement before submit — ctx.configure() EXPIRES that texture, so
        // the submit referenced a destroyed texture: a dropped frame and a
        // phantom `err 1` in the GOV row / COPY DIAG, from inside the one
        // instrument a phone has. Ask begin() instead; it reconfigures before
        // the next frame acquires its view.
        if (!_softGpu && !_swapCopyable) { _wantCopyable = true; return null; }
        const capTex = _softGpu ? softPresentTex : ctx.getCurrentTexture();
        if (!capTex) throw new Error("no frame texture");
        const w = capTex.width, h = capTex.height;
        const bpr = (w * 4 + 255) & ~255;
        const buf = device.createBuffer({ size: bpr * h,
          usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
        try {
          encoder.copyTextureToBuffer({ texture: capTex },
            { buffer: buf, bytesPerRow: bpr }, [w, h]);
        } catch (e) {
          try { buf.destroy(); } catch (_) { /* already invalid */ }   // a failed copy must not strand the readback buffer
          throw e;
        }
        // Soft-present renders into LDR_FORMAT (rgba8unorm); the swapchain is
        // `format` (usually bgra8unorm). Record which so the finish swizzles right.
        return { buf, bpr, w, h, bgra: !_softGpu && format === "bgra8unorm" };
      } catch (e) {
        const r = _capReq; _capReq = null; r.reject(e);
        return null;
      }
    }
    // Destroy buffers AND textures retired mid-frame (drawParticles VBO growth,
    // freeTexture, material-map replace) now that the frame's submit has
    // consumed their last recorded reference.
    function _retireFlush() {
      for (let i = 0; i < _retiredBufs.length; i++) {
        try { _retiredBufs[i].destroy(); } catch (_) { /* already invalid */ }
      }
      _retiredBufs.length = 0;
    }
    function _retireIdleFlush() { if (!(SHD && SHD.pendingEnc)) _retireFlush(); }
    // Before submission the encoded readback still belongs to this frame.
    // Leave request rejection to present's outer catch so its original error wins.
    function _capAbort(cap) {
      if (!cap) return;
      try { cap.buf.destroy(); } catch (_) { /* device dying: preserve submit error */ }
    }
    function _capFinish(cap) {
      if (!cap) return;
      const req = _capReq; _capReq = null;
      const { buf, bpr, w, h } = cap;
      // #9038: one failure route for every exit. A throw inside the success
      // handler (getMappedRange, the allocation, the swizzle) or from the sync
      // mapAsync call used to leave req unsettled for ever and buf alive;
      // _capReq is already null, so a later loss could not reject it either.
      const fail = function (e) {
        try { buf.destroy(); } catch (_) { /* device dying */ }
        req.reject(e);
      };
      const finish = function () {
        let mapped;
        try { mapped = buf.mapAsync(GPUMapMode.READ); } catch (e) { fail(e); return; }
        mapped.then(function () {
          const src = new Uint8Array(buf.getMappedRange());
          const out = new Uint8ClampedArray(w * h * 4);
          const bgra = !!cap.bgra;
          for (let y = 0; y < h; y++) {
            const s = y * bpr, d = y * w * 4;
            for (let x = 0; x < w; x++) {
              const si = s + x * 4, di = d + x * 4;
              out[di]     = src[bgra ? si + 2 : si];
              out[di + 1] = src[si + 1];
              out[di + 2] = src[bgra ? si : si + 2];
              out[di + 3] = 255;   // alphaMode "opaque": ignore stored alpha
            }
          }
          try { buf.unmap(); buf.destroy(); } catch (_) { /* device dying */ }
          req.resolve({ width: w, height: h, data: out });
        }).catch(fail);
      };
      try {
        device.queue.onSubmittedWorkDone().then(finish, finish);
      } catch (_) { finish(); }
    }

    //    (SSAO -> godray -> bloom -> composite -> FXAA), fall back to the blit. ──
    function present(opts) {
      // Snapshot the variant cache at the FIRST present: everything after this
      // was compiled while the player was watching. See litPipelineStats.
      if (_pipeAtFirstPresent < 0) _pipeAtFirstPresent = _litPipelineKeys.length;
      // Car / lamp shadow maps must be re-armed by a fresh *Begin every frame
      // (GLX parity: SH.lampArmed is snapshotted then cleared in glx/post.js
      // present). LIT already consumed the flags in this frame's _writeFrame;
      // the god-ray pass below still needs this frame's lamp-armed snapshot.
      const lampArmed = SHD.lampArmed;
      SHD.carArmed = false;
      SHD.lampArmed = false;
      _blurWriteSlot = 0;
      _particleFlip = 0;
      // A device lost MID-FRAME returns here with litPass/encoder still set,
      // and begin() bails before it can clear them — so every later draw()
      // would pass its `if (!litPass)` guard and recorded into a pass belonging to a
      // dead device. Harmless while the reload above lands, unbounded when it
      // cannot (see the device.lost handler). Drop the frame state instead.
      // A failed begin() submits nothing: flush what was retired since (#11342 R2).
      if (_lost || !encoder) { litPass = null; encoder = null; currentView = null; if (!_lost) _retireIdleFlush(); return; }
      try {
      if (litPass) { _flushLitRings(); litPass.end(); litPass = null; }
      // Acquire the present target at present time — swapchain on hardware, a
      // COPY_SRC rgba8 target on software (composited to #game via 2D blit).
      try {
        currentView = _acquirePresentView();
        if (!currentView) throw new Error("no present view");
      } catch (e) {
        _retireIdleFlush();   // Nothing submits, but a pending shadow encoder may still name retired resources.
        _jsStrike("present view", e);   // Keep capture queued through transient drops and reject it at the cap.
        return;
      }
      _queueOutputProbe();
      const o = opts || {};
      // Depth resolve is only needed when a later pass samples scene depth
      // (SSAO, godray, SSR, flare). Auto-tier 4 night sheds all four.
      const _aoStrEarly = o.ssao != null ? o.ssao : 0;
      const _contactEarly = (o.contact > 0 && frameSunVS) ? o.contact : 0;
      const _haveAOEarly = frameHaveProj && ssaoBG && (_aoStrEarly > 0 || _contactEarly > 0);
      const _grStrEarly = o.godray != null ? o.godray : 0;
      // The godray march multiplies lamp in-scatter by the mist uniform (the
      // in-scatter needs particles to scatter off), so with GROUND MIST at 0
      // it computes an exact 0 — zeroing lampVol sheds the half-res march +
      // blurs + composite operand with bit-identical output (GLX/TLX parity:
      // glx/post.js lampVolPre, tlx-post.js lampVol).
      const _lampVolEarly = ((o.mist || 0) > 0 && o.lampVol != null) ? o.lampVol : 0;
      const _haveGREarly = !!(godrayBG && lastFrame && lastFrame.invViewProj
        && ((!!SHD.shadowView && _grStrEarly > 0) || _lampVolEarly > 0));
      // Same operands as the SSR pass below: wet-road OR car lacquer. Omitted
      // carReflect is the 0.05 tuner default (game.js leaves it undefined on
      // HIGH). The first hoist used `o.carReflect ?? 0` and required wetness
      // for the road term, so a dry night skipped pDepthResolve while
      // COMPOSITE still marched car-paint SSR against uncleared MSAA depth.
      const _ssrStrEarly = o.reflect != null ? o.reflect : 0;
      const _carReflEarly = o.carReflect != null ? o.carReflect
        : PostCommon.knob(o.tune, "carReflect");   // TUNE_DEFS default (0.05) — same read as _carRefl below
      const _ssrEarly = !!(frameHaveProj && _ssrReady && (
        _ssrStrEarly > 0.001 || _carReflEarly > 0.001));
      const sun = _sunScreen();
      const flareStr = sun ? Math.fround(sun.flare * (o.flareMul != null ? o.flareMul : 1)) : 0;
      const _flareEarly = sun && sun.onScreen && flareStr > 0;
      const _needDepth = _haveAOEarly || _haveGREarly || _ssrEarly || _flareEarly;
      if (_needDepth && _passSamples > 1 && pDepthResolve && depthMSView && depthView) {
        try {
          if (!depthResolveBG) {
            depthResolveBG = device.createBindGroup({
              layout: pDepthResolve.getBindGroupLayout(0),
              entries: [{ binding: 0, resource: depthMSView }],
            });
          }
          const dr = encoder.beginRenderPass({
            colorAttachments: [],
            depthStencilAttachment: { view: depthView, depthClearValue: 1.0, depthLoadOp: "clear", depthStoreOp: "store" },
          });
          dr.setPipeline(pDepthResolve);
          dr.setBindGroup(0, depthResolveBG);
          dr.draw(3);
          dr.end();
        } catch (_) { /* SSAO then samples uncleared resolved depth; AO stays white */ }
      }
      _passSamples = 1;
      const exposure = o.exposure != null ? o.exposure : 1.0;

      // Fallback: post disabled / targets absent -> tonemap blit.
      if (!_postReady || !pComposite || !ldrView || bloomLv.length === 0) {
        _tonemapBlit(exposure);
        _mirrorComposite(exposure, _TONE_STANDIN);
        const disp = _softDisplayEncode();
        const cap = _capEncode();
        try { device.queue.submit(SHD.frameSubmitList(encoder)); }
        catch (e) { _capAbort(cap); _softDisplayAbort(disp); throw e; }
        _retireFlush();
        _capFinish(cap);
        _softDisplayFinish(disp);
        encoder = null; currentView = null;
        _readOutputProbe();
        _jsStrikes = 0;   // a presented frame clears the strike count
        if (!_okCounted) { _okCounted = true; _healTick(); }
        return;
      }

      try {
      const T = o.tune || null;
      // width/height are the size resize() last computed; _texW/_texH are the
      // size ensureTargets() last managed to ALLOCATE. They agree on every frame
      // that allocation succeeded — but its failure path deliberately keeps
      // rendering through the previous target set and retries after a 1 s
      // cooldown, so on a device under memory pressure (the only device that
      // reaches that path) they disagree for up to ~60 frames. Every texel below
      // then describes a texture that is not the one bound: the SSAO/god-ray
      // blur steps march the wrong distance, the bloom bright-pass reads mip 0 at
      // the wrong rate, the composite's sharpen taps land off-pixel, and FXAA
      // edge-detects against a stride that is not its source's. All of it is
      // silent — nothing errors, the frame just degrades exactly when the device
      // could least afford noise. The || fallback covers the pre-first-alloc
      // frame, where _texW is still 0.
      const tw = _texW || width, th = _texH || height;
      const halfW = Math.max(1, tw >> 1), halfH = Math.max(1, th >> 1);
      const sunUVx = sun ? sun.ux : -2, sunUVy = sun ? sun.uy : -2;

      //    by COMPOSITE this same present() (binding 8). Skipped when po.reflect and car-paint SSR are both off.
      // opts.reflect is the governor's SSR shed (game.js: tier >= 2 dry / 3 wet -> 0). Gating
      // on wetness ALONE kept dispatching the 24-step march on a shed device for
      // every wet lap — the pass ran, the LIT block multiplied its result by a
      // params4.w of 0, and the whole cost was thrown away. That is the shed the
      // player asked for not actually being taken.
      const _ssrStr = o.reflect != null ? o.reflect : 0;
      const _carRefl = o.carReflect != null ? o.carReflect
        : PostCommon.knob(T, "carReflect");   // TUNE_DEFS default (0.05) — same read as _carReflEarly
      // Run when wet-road SSR is live OR car lacquer needs a mirror (GLX composite
      // gates on either path). Dry days still get car-paint SSR.
      // _ssrRan is REMEMBERED for the composite below: when this pass skips
      // (no viewProj this frame, bind group not built yet), ssrTex still holds
      // LAST frame's reflections — the consume lanes must read 0, not march
      // stale mirror data onto this frame's road and paint.
      const _ssrRan = !!(_ssrReady && ssrBG && frameHaveProj &&
          (_ssrStr > 0.001 || _carRefl > 0.001));
      if (_ssrRan) {
        const s = postScratch;
        s.set(frameInvProjW, 0);
        s.set(frameProjRaw && frameProjRaw.length >= 16 ? frameProjRaw : IDENT, 16);
        const up = frameUpVS || [0, 1, 0];
        s[32] = up[0]; s[33] = up[1]; s[34] = up[2];
        s[35] = _carRefl;   // upVS.w = carReflect (SSR car-paint gate)
        const ssrThick = PostCommon.knob(T, "ssrThick");
        // texel = one OUTPUT (half-res) texel: it drives the UV-space march
        // steps AND the nT finite-difference normal stride / self-hit taps
        // against the still-full-res depth — one output texel is the correct
        // stride for both at half res.
        s[36] = 1 / halfW; s[37] = 1 / halfH; s[38] = ssrThick; s[39] = _ssrStr;   // texel, thick, strength
        const skz = (lastFrame && lastFrame.skyZenith) || [0.18, 0.40, 0.78];
        const skh = (lastFrame && lastFrame.skyHorizon) || [0.62, 0.74, 0.88];
        const topUV = (o.ssrTopUV != null) ? o.ssrTopUV : 0.62;
        const ssrNear = (o.ssrNear != null) ? o.ssrNear : -2.5;
        s[40] = skz[0]; s[41] = skz[1]; s[42] = skz[2]; s[43] = topUV;
        s[44] = skh[0]; s[45] = skh[1]; s[46] = skh[2]; s[47] = ssrNear;
        s[48] = PostCommon.knob(T, "carGloss");   // gloss.x = uCarGloss
        // gloss.yz = FULL-res depth texel: the shader's finite-difference
        // normal strides read depthTex (full res); feeding them the half-res
        // OUTPUT texel doubled the stride the edge/self-hit thresholds were
        // tuned at. gloss.w carries the road-only SSR budget: 0 full, 1 medium, 2 low.
        s[49] = 1 / tw; s[50] = 1 / th;
        s[51] = o.ssrQuality === 2 ? 2 : o.ssrQuality === 1 ? 1 : 0;
        device.queue.writeBuffer(ssrUBO, 0, s, 0, _Post.SSR_UNIFORM_BYTES / 4);
        const p = encoder.beginRenderPass({ colorAttachments: [{ view: ssrView, loadOp: "clear",
          clearValue: { r: 0, g: 0, b: 0, a: 0 }, storeOp: "store" }] });
        p.setPipeline(pSSR); p.setBindGroup(0, ssrBG); p.draw(3, 1, 0, 0); p.end();
      }

      const aoStr = o.ssao != null ? o.ssao : 0;
      const contact = (o.contact > 0 && frameSunVS) ? o.contact : 0;
      const haveAO = frameHaveProj && ssaoBG && (aoStr > 0 || contact > 0);
      if (haveAO) {
        const s = postScratch;
        s.set(frameInvProjW, 0);
        s.set(frameProjRaw && frameProjRaw.length >= 16 ? frameProjRaw : IDENT, 16);
        s[32] = frameSunVS ? frameSunVS[0] : 0; s[33] = frameSunVS ? frameSunVS[1] : 0;
        s[34] = frameSunVS ? frameSunVS[2] : -1; s[35] = 0;
        s[36] = 1 / halfW; s[37] = 1 / halfH; s[38] = aoStr; s[39] = contact;
        s[40] = PostCommon.knob(T, "ssaoRadius"); s[41] = 0.4; s[42] = 900; s[43] = 0;
        device.queue.writeBuffer(ssaoUBO, 0, s, 0, _Post.SSAO_UNIFORM_BYTES / 4);
        const p = encoder.beginRenderPass({ colorAttachments: [{ view: ssaoView, loadOp: "clear",
          clearValue: { r: 1, g: 1, b: 1, a: 1 }, storeOp: "store" }] });
        p.setPipeline(pSSAO); p.setBindGroup(0, ssaoBG); p.draw(3, 1, 0, 0); p.end();
        if (pBlur && ssaoBlurView && ssaoBlurSrcBG && ssaoBlurDstBG) {
          _blurSep(pBlur, ssaoView, ssaoBlurView, ssaoBlurSrcBG, ssaoBlurDstBG, 1 / halfW, 1 / halfH, 1);
        }
      }
      // Composite else-path is now aoV = 1.0 with no fetch (wgsl-post.js), so a
      // skipped SSAO pass does not need a white clear. Stale contents are unread.

      // CPU gates like GLX: sun shaft strength (no on-screen requirement — shafts
      // still light the mist when the sun sits just off-frame) or lamp volumetric.
      const grStr = o.godray != null ? o.godray : 0;
      // mist gate: see _lampVolEarly above — zero mist makes the lamp march an
      // exact 0, so drop the operand and the passes it would arm.
      const lampVol = ((o.mist || 0) > 0 && o.lampVol != null) ? o.lampVol : 0;
      const sunGR = !!SHD.shadowView && grStr > 0;
      // GLX/TLX require invViewProj — without it the march uses IDENT and
      // paints garbage shafts on the first / odd present.
      const haveGR = godrayBG && lastFrame && lastFrame.invViewProj
        && (sunGR || lampVol > 0);
      if (haveGR) {
        const s = postScratch;
        const invVP = lastFrame && lastFrame.invViewProj;
        if (invVP && invVP.length >= 16) {
          _grInvTmp.set(invVP.length === 16 ? invVP : (invVP.length > 16 && invVP.subarray ? invVP.subarray(0, 16) : IDENT));
          _remapInverseDepth(s, _grInvTmp);
        } else s.set(IDENT, 0);
        s.set(SHD.rendered ? SHD.shadowLVPData : IDENT, 16);
        s.set(lampArmed ? SHD.lampShadowLVPData : IDENT, 32);
        const eye = frameEye || [0, 0, 0];
        s[48] = eye[0]; s[49] = eye[1]; s[50] = eye[2]; s[51] = 0;
        const sd = frameSunDir || [0.3, 0.6, 0.5];
        s[52] = sd[0]; s[53] = sd[1]; s[54] = sd[2]; s[55] = 0;
        const sc = frameSunColor || [1, 0.95, 0.85];
        s[56] = sc[0]; s[57] = sc[1]; s[58] = sc[2]; s[59] = 0;
        s[60] = sunGR ? grStr : 0;
        s[61] = lampVol;
        s[62] = o.mist != null ? o.mist : 0;
        s[63] = frameTime;
        s[64] = lastFrame && lastFrame.cloud != null ? lastFrame.cloud : 0;
        s[65] = lastFrame && lastFrame.cloudSpeed != null ? lastFrame.cloudSpeed : 1;
        s[66] = PostCommon.knob(T, "godrayAniso");
        s[67] = PostCommon.knob(T, "godrayFloor");
        // Nearest-N to the eye (GLX glx/post.js). GLX uploads AND marches
        // exactly GR_MAX_LIGHTS=6 — its old upload-12/march-6 split was
        // REMOVED (the removal note in glx/post.js: the mismatch broke the
        // beam shadow), so 6 here is upload parity, not a consumer-side
        // trim. Raising this loop alone would make WGX show more beams
        // than GLX. The shadowed floodlight is remapped into that nearest-N
        // order — using frame.lights[0..5] + the raw frame index missed
        // distant-but-first records and carved the wrong cone.
        let nL = 0, grLampIdx = -1;
        const L = lastFrame && lastFrame.lights;
        const total = L ? (L.length / 15) | 0 : 0;
        if (lampVol > 0 && total > 0) {
          const ex = eye[0], ey = eye[1], ez = eye[2];
          for (let i = 0; i < total; i++) {
            const off = i * 15;
            const dx = L[off] - ex, dy = L[off + 1] - ey, dz = L[off + 2] - ez;
            const e = _grSel[i];
            if (e) { e.d = dx * dx + dy * dy + dz * dz; e.o = off; e.i = i; }
            else _grSel[i] = { d: dx * dx + dy * dy + dz * dz, o: off, i: i };
          }
          _grSel.length = total;
          nL = _grKeepNearest(total, 6);
          const ld = grLightData;
          for (let i = 0; i < nL; i++) {
            const off = _grSel[i].o, b = i * 16;
            if (lampArmed && _grSel[i].i === SHD.lampIdx) grLampIdx = i;
            ld[b]    = L[off];    ld[b+1]  = L[off+1];  ld[b+2]  = L[off+2];  ld[b+3]  = L[off+6];
            ld[b+4]  = L[off+3];  ld[b+5]  = L[off+4];  ld[b+6]  = L[off+5];  ld[b+7]  = L[off+12];
            ld[b+8]  = L[off+7];  ld[b+9]  = L[off+8];  ld[b+10] = L[off+9];  ld[b+11] = L[off+13];
            ld[b+12] = L[off+10]; ld[b+13] = L[off+11]; ld[b+14] = L[off+14]; ld[b+15] = 0;
          }
          if (grLightSBO) device.queue.writeBuffer(grLightSBO, 0, ld, 0, nL * 16);
        }
        s[68] = nL;
        s[69] = grLampIdx;
        s[70] = 0; s[71] = 0;
        device.queue.writeBuffer(godrayUBO, 0, s, 0, _Post.GODRAY_UNIFORM_BYTES / 4);
        const p = encoder.beginRenderPass({ colorAttachments: [{ view: godrayView, loadOp: "clear",
          clearValue: { r: 0, g: 0, b: 0, a: 1 }, storeOp: "store" }] });
        p.setPipeline(pGodray); p.setBindGroup(0, godrayBG); p.draw(3, 1, 0, 0); p.end();
        if (pBlurHDR && godrayBlurView && godrayBlurSrcBG && godrayBlurDstBG) {
          // Lamp beams alone take ONE pair (GLX post.js / TLX tlx-post.js parity;
          // apex26.grLite=0 restores two). opts.grLite (MEDIUM/LOW) forces one
          // pair even with sun shafts — avoidable day cost at lower tiers.
          _blurSep(pBlurHDR, godrayView, godrayBlurView, godrayBlurSrcBG, godrayBlurDstBG,
            1 / halfW, 1 / halfH, (o.grLite || (!sunGR && _grLite)) ? 1 : 2);
        }
      }

      const bloomAmt = o.bloom != null ? o.bloom : 0.55;
      const threshold = o.threshold != null ? o.threshold : 0.75;
      const spread = PostCommon.knob(T, "bloomSpread");
      const nLv = bloomLv.length;
      // opts.bloomLevels>0 truncates the widest octaves (MEDIUM/LOW / mid shed).
      const useLv = (o.bloomLevels > 0) ? Math.min(nLv, o.bloomLevels | 0) : nLv;
      if (bloomAmt > 0 && useLv > 0) {
        // Downsample (GLX post.js / TLX order): mip0 = the bright pass (mode 2),
        // mip1 = Karis 13-tap of it (mode 1), mips 2..N plain 13-tap (mode 0).
        for (let i = 0; i < useLv; i++) {
          const src = i === 0 ? { w: tw, h: th } : bloomLv[i - 1];
          const s = postScratch;
          s[0] = 1 / src.w; s[1] = 1 / src.h; s[2] = i === 0 ? threshold : 0; s[3] = i === 0 ? 2 : i === 1 ? 1 : 0;
          s[4] = o.exposure != null ? o.exposure : 1.0; s[5] = s[6] = s[7] = 0;
          _writeUBOIfChanged(bloomDownUBO[i], 0, s, _Post.BLOOM_DOWN_UNIFORM_BYTES / 4);
          const p = encoder.beginRenderPass({ colorAttachments: [{ view: bloomLv[i].view,
            loadOp: "clear", clearValue: { r: 0, g: 0, b: 0, a: 1 }, storeOp: "store" }] });
          p.setPipeline(pBloomDown); p.setBindGroup(0, bloomDownBG[i]); p.draw(3, 1, 0, 0); p.end();
        }
        // Upsample: intermediate mips accumulate (load); the FINAL write into
        // mip0 OVERWRITES (clear) — mip0 still holds the sharp bright-pass,
        // and adding onto it re-injects lamp-lit surfaces at full sharpness
        // (GLX glx/post.js last===overwrite, TLX upFinal).
        for (let i = useLv - 2; i >= 0; i--) {
          const s = postScratch;
          s[0] = 1 / bloomLv[i + 1].w; s[1] = 1 / bloomLv[i + 1].h; s[2] = spread; s[3] = 0;
          _writeUBOIfChanged(bloomUpUBO[i], 0, s, _Post.BLOOM_UP_UNIFORM_BYTES / 4);
          const last = i === 0;
          const p = encoder.beginRenderPass({ colorAttachments: [{ view: bloomLv[i].view,
            loadOp: last ? "clear" : "load",
            clearValue: { r: 0, g: 0, b: 0, a: 1 },
            storeOp: "store" }] });
          p.setPipeline(pBloomUp); p.setBindGroup(0, bloomUpBG[i]); p.draw(3, 1, 0, 0); p.end();
        }
      }
      // Composite gates bloom on bloomAmt > 0, so a shed chain does not need
      // a black clear of mip0. Stale contents are unread.

      {
        const s = postScratch;
        // Normalise mip-chain accumulation to keep the tuned bloom energy (GLX).
        const bloomNorm = bloomAmt > 0 ? bloomAmt * 1.25 / Math.max(useLv - 1, 1) : 0;
        // SCREEN SUN-SHAFT: p0.z scales ONLY the composite radial bloom shaft
        // (GLX uSunShaft). Volumetric god-ray is added unscaled in WGSL.
        // GATED ON bloomAmt: the shaft pass READS THE BLOOM CHAIN (GLX
        // uSunShaft / TLX C.sunShaft). When bloom is shed the composite
        // does not fetch mip0, so shaftMul must also be 0 — otherwise
        // 8 dependent taps would read stale mip0.
        const shaftMul = (bloomAmt > 0 && sun && sun.shaft > 0)
          ? (PostCommon.knob(T, "sunShaftMul")) * sun.shaft
          : 0.0;
        s[0] = exposure; s[1] = bloomNorm; s[2] = shaftMul; s[3] = flareStr;   // p0
        s[4] = sunUVx; s[5] = sunUVy;
        s[6] = PostCommon.knob(T, "whitePoint");
        s[7] = PostCommon.knob(T, "blackLift");                          // sunUV
        s[8]  = PostCommon.knob(T, "contrast");
        s[9]  = PostCommon.knob(T, "vibrance");
        s[10] = PostCommon.knob(T, "saturation");
        s[11] = PostCommon.knob(T, "tint");                         // grade
        s[12] = PostCommon.knob(T, "vignette");
        s[13] = PostCommon.knob(T, "grain");
        s[14] = frameTime;
        s[15] = PostCommon.knob(T, "sunShaftDecay");                  // fx.w = shaftDecay
        const grade = o.grade || null;
        const gsh = grade && grade.shadow ? grade.shadow : [1, 1, 1];
        const ghi = grade && grade.hi ? grade.hi : [1, 1, 1];
        s[16] = gsh[0]; s[17] = gsh[1]; s[18] = gsh[2];
        s[19] = grade && grade.str != null ? grade.str : 0;                              // gradeShadow (w=str)
        s[20] = ghi[0]; s[21] = ghi[1]; s[22] = ghi[2];
        // GLX: uShaftSpread = sqrt(max(0.05, sunShaftMul)) — not a separate knob.
        const _shaftSpreadMul = PostCommon.knob(T, "sunShaftMul");
        s[23] = Math.sqrt(Math.max(0.05, _shaftSpreadMul));                              // gradeHi.w = shaftSpread
        // texel.xy = full-res; zw = half-res AO texel (0 = skip bilateral upsample)
        s[24] = 1 / tw; s[25] = 1 / th;
        s[26] = haveAO ? (1 / halfW) : 0; s[27] = haveAO ? (1 / halfH) : 0;
        // imgFx (off 112): chromatic aberration, sharpen, speed-blur, bloom knee.
        s[28] = PostCommon.knob(T, "chromAb");
        s[29] = PostCommon.knob(T, "sharpen");
        s[30] = (o.speedBlur != null) ? o.speedBlur : (PostCommon.knob(T, "speedBlur"));
        s[31] = PostCommon.knob(T, "bloomKnee");
        // tuneFx (off 128): vignette reach + FLARE CORE STREAK (def 0.5; GLX
        // parity, read directly so 0 is a real "off") + ACES curve coeff e in .z
        // + FLARE STREAK width (def 7.0) in .w. Streak default matches the literal
        // the shader used before this lane, so the shipped look is byte-identical.
        s[32] = PostCommon.knob(T, "vignetteSoft");
        s[33] = PostCommon.knob(T, "flareStreak2");
        s[34] = PostCommon.knob(T, "acesE");   // tuneFx.z = ACES e
        s[35] = PostCommon.knob(T, "flareStreak");   // tuneFx.w = FLARE STREAK width
        // HDR grade (off 144..223): five tonal zones, toe/shoulder, RGB lift/gamma/gain.
        s[36] = PostCommon.knob(T, "blacks");
        s[37] = PostCommon.knob(T, "shadows");
        s[38] = PostCommon.knob(T, "midtones");
        s[39] = PostCommon.knob(T, "highlights");                           // tone0
        s[40] = PostCommon.knob(T, "whites");
        s[41] = PostCommon.knob(T, "toe");
        s[42] = PostCommon.knob(T, "shoulder");
        // tone1.w = hdrGradeOn (GLX uHdrGradeOn / TLX C.hdrGradeOn). Skip the
        // lift/gamma/gain/tone ALU when every knob is the shipped neutral.
        const _hg = PostCommon.hdrGradeOn(T);
        s[43] = _hg ? 1 : 0;
        s[44] = PostCommon.knob(T, "liftR");
        s[45] = PostCommon.knob(T, "liftG");
        s[46] = PostCommon.knob(T, "liftB");
        s[47] = haveGR ? 1 : 0;                                                           // lift.w = haveGR (SSR wetness lives in .a)
        s[48] = PostCommon.knob(T, "gammaR");
        s[49] = PostCommon.knob(T, "gammaG");
        s[50] = PostCommon.knob(T, "gammaB");
        s[51] = _ssrRan && o.reflect != null ? o.reflect : 0;                             // gamma.w = wet-road SSR (0 when the pass skipped — ssrTex is stale)
        s[52] = PostCommon.knob(T, "gainR");
        s[53] = PostCommon.knob(T, "gainG");
        s[54] = PostCommon.knob(T, "gainB");
        s[55] = _ssrRan ? (o.carReflect != null ? o.carReflect
          : (PostCommon.knob(T, "carReflect"))) : 0;                      // gain.w = carReflect (same stale-ssrTex gate)
        // aces (off 224): TONE CURVE coeffs a,b,c,d (GLX parity). Always packed —
        // defaults reproduce the shipped Narkowicz curve byte-for-byte.
        s[56] = PostCommon.knob(T, "acesA");
        s[57] = PostCommon.knob(T, "acesB");
        s[58] = PostCommon.knob(T, "acesC");
        s[59] = PostCommon.knob(T, "acesD");
        // dirtFx (off 240): LENS DIRT (.x; GLX parity, def 0.15). Always packed —
        // the WGSL reads the lane directly (0 = clean lens is a real value).
        s[60] = PostCommon.knob(T, "lensDirt");
        const haze = o.haze || null;
        s[61] = haze && haze.u != null ? haze.u : 0;
        s[62] = haze && haze.v != null ? haze.v : 0;
        s[63] = haze && haze.str != null ? haze.str : 0;
        device.queue.writeBuffer(compositeUBO, 0, s, 0, _Post.COMPOSITE_UNIFORM_BYTES / 4);
        const p = encoder.beginRenderPass({ colorAttachments: [{ view: ldrView, loadOp: "clear",
          clearValue: { r: 0, g: 0, b: 0, a: 1 }, storeOp: "store" }] });
        p.setPipeline(pComposite); p.setBindGroup(0, compositeBG); p.draw(3, 1, 0, 0); p.end();
      }

      {
        // FXAA → aaView (render-size LDR) when SGSR will stretch to present;
        // otherwise straight to the swapchain / soft present view.
        const useUpscale = !!(pSGSR && sgsrUBO && aaView && sgsrBG && wantSpatialUpscale());
        const s = postScratch;
        s[0] = 1 / tw; s[1] = 1 / th; s[2] = 0; s[3] = 0;
        _writeUBOIfChanged(fxaaUBO, 0, s, _Post.FXAA_UNIFORM_BYTES / 4);
        const fxaaView = useUpscale ? aaView : currentView;
        const fxaaPipe = useUpscale ? (pFXAALdr || pFXAA) : pFXAA;
        const p = encoder.beginRenderPass({ colorAttachments: [{ view: fxaaView, loadOp: "clear",
          clearValue: { r: 0, g: 0, b: 0, a: 1 }, storeOp: "store" }] });
        p.setPipeline(fxaaPipe); p.setBindGroup(0, fxaaBG); p.draw(3, 1, 0, 0);
        if (!useUpscale) _mirrorComposite(exposure, o.tune, o, p);   // P2: FXAA wrote the drawable — the inset rides its pass
        p.end();

        // SGSR1 spatial upscale — present-size reconstruct from render-size
        // FXAA output. uViewport is the aa texture: _aaW/_aaH move ahead of the
        // deferred scene set (_texW/_texH) during a grow, so tw/th would be stale.
        if (useUpscale) {
          s[0] = 1 / _aaW; s[1] = 1 / _aaH; s[2] = _aaW; s[3] = _aaH;
          _writeUBOIfChanged(sgsrUBO, 0, s, _Post.SGSR_UNIFORM_BYTES / 4);
          const p2 = encoder.beginRenderPass({ colorAttachments: [{ view: currentView, loadOp: "clear",
            clearValue: { r: 0, g: 0, b: 0, a: 1 }, storeOp: "store" }] });
          p2.setPipeline(pSGSR); p2.setBindGroup(0, sgsrBG); p2.draw(3, 1, 0, 0);
          _mirrorComposite(exposure, o.tune, o, p2);   // P2: SGSR wrote the drawable — the inset rides its pass
          p2.end();
        }
      }

      } catch (postE) {
        if (_postReady) {
          try { Log.warn("gfx", "WGX post chain failed — tonemap blit fallback", postE); } catch (_) { /* harness */ }
          _postReady = false;
        }
        _mirDone = false;   // the blit clears the drawable an in-pass inset may already be on
        _tonemapBlit(exposure);
      }

      let timerRead = null;
      const timerEpoch = _gpuFrameTimerEpoch;
      const timerSampleAt = _gpuTimerOn ? _nowMs() : -1;
      if (_gpuTimerOn && timerEpoch === _gpuTimerEpoch && _gpuQuerySet && _gpuResolveBuf && _gpuReadBuf && _gpuReadBuf.mapState === "unmapped") {
        try {
          encoder.resolveQuerySet(_gpuQuerySet, 0, 2, _gpuResolveBuf, 0);
          encoder.copyBufferToBuffer(_gpuResolveBuf, 0, _gpuReadBuf, 0, 16);
          timerRead = _gpuReadBuf;
        } catch (_) { /* timer stays at last-good / -1 */ }
      }
      _mirrorComposite(exposure, _postReady ? o.tune : _TONE_STANDIN, _postReady ? o : null);   // !_postReady: the catch took the blit
      const disp = _softDisplayEncode();
      const _cap = _capEncode();
      try { device.queue.submit(SHD.frameSubmitList(encoder)); }
      catch (e) { _capAbort(_cap); _softDisplayAbort(disp); throw e; }
      _retireFlush();
      _capFinish(_cap);
      _softDisplayFinish(disp);
      _readOutputProbe();
      if (timerRead && typeof timerRead.mapAsync === "function") {
        try {
          timerRead.mapAsync(GPUMapMode.READ).then(function () {
            try {
              if (_gpuTimerOn && timerEpoch === _gpuTimerEpoch) {
                const t = new BigUint64Array(timerRead.getMappedRange());
                _gpuMs = Number(t[1] - t[0]) / 1e6;
                _gpuSampleAt = timerSampleAt; _gpuSamples++;
              }
            } catch (_) { /* keep last-good gpuMs */ }
            // ALWAYS unmap: a throw above would leave the buffer mapped for
            // the rest of the session, and the `mapState === "unmapped"` gate
            // would silently switch the GPU timer off for good.
            try { timerRead.unmap(); } catch (_) { /* already unmapped / destroyed */ }
          }, function () { /* map rejected (device busy or lost): the timer keeps its last-good value */ });
        } catch (_) { /* mapAsync unsupported or already mapped */ }
      }
      encoder = null; currentView = null;
      _jsStrikes = 0;   // a presented frame clears the strike count
      if (!_okCounted) { _okCounted = true; _healTick(); }
      } catch (e) {
        // Same as begin(): a dying device must not paint "Caught @ tick".
        _jsStrike("present", e);
        if (_capReq) { const r = _capReq; _capReq = null; r.reject(e); }
      }
    }

    // Runs BEFORE begin() each frame (matches game.js render order): one
    // shared shadow encoder for the frame's passes, submitted ahead of the
    // main encoder in the SAME queue.submit (see SHD.frameSubmitList) — queue
    // order keeps the depth maps ready for the lit pass that samples them.
    // All current casters use MAT_IDENT, but model is honoured via a
    // dynamic-offset ring (one slot per castShadow* call, regioned per pass).

    // Byte-exact layer upload (GLX texSubImage3D parity). copyExternalImageToTexture
    // into rgba8unorm converts sRGB → linear, so a mean-normalised 128-grey
    // asphalt scan lands at ~0.22 and `albedo * tex * 2.0` crushes or — on
    // implementations that encode the other way — washes the road vs WebGL2.
    // The bytes come from Assets.readLayerBytes (scratch WebGL2, every unpack
    // conversion off), NOT a 2D canvas: drawImage()+getImageData() goes through
    // a premultiplied backing store, and the albedo alpha is roughness, so the
    // metal/low-alpha layers came back RGB-quantised on every engine.
    // Returns per-layer byte views (null where the readback could not run).
    function _matLayerBytes(size, images, n) {
      const out = new Array(n).fill(null);
      if (typeof Assets === "undefined" || !Assets.readLayerBytes) return out;
      const page = size * size * 4;
      const data = new Uint8Array(page * n);
      let done = [];
      try { done = Assets.readLayerBytes(size, images, n, data); } catch (_) { done = []; }
      for (const i of done) out[i] = data.subarray(i * page, (i + 1) * page);
      return out;
    }
    // P4 (hunt 4): with apex26.wgxPackAsync on, the layer bytes come back through
    // Assets.readLayerBytesAsync — the same bytes, read from a PIXEL_PACK_BUFFER
    // behind a fence instead of 34 blocking readPixels (126 ms mid-race on the
    // macOS census). The token returns at once with `pending: true` and a
    // `ready` promise (true = every readable layer landed and the mips are
    // built; false = nothing filled, the texture already retired); each layer's
    // writeTexture runs as its bytes land. setMaterialMaps holds a pending token
    // back until it is ready, and assets.js awaits `ready` before it binds, so no
    // frame ever samples a half-filled array. freeTexture in flight (a
    // superseded load) nulls the view and the remaining writes are dropped.
    function createTextureArray(size, images, layers) {
      if (!size || !images) return null;
      const n = layers || Assets.MAT_SLOTS;
      let tex = null;
      try {
        const mips = Assets.mipCount(size);
        tex = device.createTexture({
          size: [size, size, n], format: "rgba8unorm", mipLevelCount: mips,
          usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
        });
        const tok = { _wgx: "texarray", texture: tex, view: tex.createView({ dimension: "2d-array" }), layers: n };
        // The array is only usable when every layer supplied by the pack has
        // landed.  A GPU readback can resolve with a prefix (for example when
        // a fence is interrupted by device loss); binding that texture would
        // make the missing layers look like valid black/grey material pages
        // and, worse, suppress Assets.load()'s retry path.
        const expected = [];
        for (let i = 0; i < n; i++) if (images[i]) expected.push(i);
        let filled = 0;
        const written = new Set();
        const bpr = size * 4;
        const writeLayer = (i, bytes) => {
          const img = images[i];
          if (!img || !tok.view) return;   // no layer, or freed while the readback was in flight
          try {
            if (bytes && bytes.length >= bpr * size) {
              device.queue.writeTexture({ texture: tex, origin: [0, 0, i] }, bytes,
                { bytesPerRow: bpr, rowsPerImage: size }, [size, size, 1]);
            } else {
              // No WebGL2 for the readback: still straight alpha (the strip
              // decodes with premultiplyAlpha "none"; the destination says so).
              device.queue.copyExternalImageToTexture(
                { source: img, flipY: false },
                { texture: tex, origin: [0, 0, i], premultipliedAlpha: false },
                [size, size]);
            }
            written.add(i);
            filled++;
          } catch (_) { /* skip a missing/bad layer; pack still ships */ }
        };
        const job = _packAsync && typeof Assets !== "undefined" && Assets.readLayerBytesAsync
          ? Assets.readLayerBytesAsync(size, images, n, new Uint8Array(size * size * 4 * n), writeLayer) : null;
        if (job) {
          tok.pending = true;
          _matPendingFills++;
          const settle = (ok) => {
            tok.pending = false; _matPendingFills--;
            if (!tok.view) return false;                       // freed in flight: nothing to bind
            if (!ok || !filled) { freeTexture(tok); return false; }
            _generateMips(tex, n);
            return true;
          };
          tok.ready = job.then(() => settle(written.size === expected.length), () => settle(false));
          return tok;
        }
        const layerBytes = _matLayerBytes(size, images, n);
        for (let i = 0; i < n; i++) writeLayer(i, layerBytes[i]);
        if (!filled || written.size !== expected.length) {
          try { tex.destroy(); } catch (_) { /* already invalid */ }
          return null;
        }
        _generateMips(tex, n);
        return tok;
      } catch (_) {
        if (tex) try { tex.destroy(); } catch (__) { /* device lost */ }
        return null; /* alloc/copy failed: pack stays procedural */
      }
    }
    // `keep` is the incoming maps: a caller re-passing a token it already handed
    // over must not have it destroyed under the new binding (assets.js always
    // builds fresh arrays, but webbake/__apex/tests need not).
    function _releaseOwnedMatMaps(keep) {
      const kept = new Set();
      if (keep) {
        if (keep.albedo && keep.albedo.texture) kept.add(keep.albedo.texture);
        if (keep.normal && keep.normal.texture) kept.add(keep.normal.texture);
      }
      // Retire each GPUTexture at most once (albedo/normal may alias); the
      // frame's submit destroys it (_retireFlush) after its last recorded use.
      const seen = new Set();
      for (const tok of [_matOwnedAlbedo, _matOwnedNormal]) {
        if (!tok || !tok.texture || seen.has(tok.texture) || kept.has(tok.texture)) continue;
        seen.add(tok.texture);
        _retiredBufs.push(tok.texture);
      }
      _matOwnedAlbedo = null;
      _matOwnedNormal = null;
    }
    // Adopt (or clear) baked material arrays. Frees any previously-owned pack
    // textures and restores the 1×1×N placeholders so bind groups never point
    // at destroyed views — GLX deleteTexture parity for WebGPU.
    // P4: a token still filling (pending) is held back — the procedural look
    // stays bound, never a frame of black layers — and bound when every pending
    // array is ready. A newer call (unload / re-adopt) supersedes the wait: the
    // never-owned tokens it was holding are retired instead of bound.
    function setMaterialMaps(maps) {
      const gen = ++_matBindGen;
      const toks = maps ? [maps.albedo, maps.normal] : [];
      _matRequested = new Set(toks);
      const waits = toks.filter((t) => t && t.pending && t.ready).map((t) => t.ready);
      if (!waits.length) { _setMaterialMapsNow(maps); return; }
      _matPendingBinds++;
      Promise.all(waits).then(() => {
        _matPendingBinds--;
        const live = (t) => !!(t && t.view && !t.pending);
        const a = live(maps.albedo) ? maps.albedo : null, nn = live(maps.normal) ? maps.normal : null;
        if (gen !== _matBindGen || !a) {   // superseded, or the albedo never filled: bind nothing, free what filled
          for (const t of new Set([a, nn])) if (t && (gen === _matBindGen || !_matRequested.has(t))) freeTexture(t);
          return;
        }
        _setMaterialMapsNow({ albedo: a, normal: nn, scales: maps.scales });
      });
    }
    function _setMaterialMapsNow(maps) {
      _releaseOwnedMatMaps(maps);
      matAlbedoView = matPlaceAlbedoView;
      matNormalView = matPlaceNormalView;
      _matAlbedoOn = false;
      _matNormalOn = false;
      _matScales.fill(0);
      matScaleData.fill(0);
      if (!maps) {
        if (matScaleUBO) device.queue.writeBuffer(matScaleUBO, 0, matScaleData);
        _rebuildFrameBG();
        return;
      }
      if (maps.albedo && maps.albedo.view) {
        matAlbedoView = maps.albedo.view;
        _matAlbedoOn = true;
        _matOwnedAlbedo = maps.albedo;
      }
      if (maps.normal && maps.normal.view) {
        matNormalView = maps.normal.view;
        _matNormalOn = true;
        _matOwnedNormal = maps.normal;
      }
      const sc = maps.scales;
      if (sc) for (let i = 0; i < MAT_TEX_LAYERS; i++) _matScales[i] = Assets.matScale(sc[i]);
      if (!_matAlbedoOn) _matScales.fill(0);
      matScaleData.set(_matScales);
      if (matScaleUBO) device.queue.writeBuffer(matScaleUBO, 0, matScaleData);
      _rebuildFrameBG();
    }
    function materialMapState() {
      let layers = 0;
      for (let i = 0; i < MAT_TEX_LAYERS; i++) if (_matScales[i] > 0) layers++;
      return { albedo: _matAlbedoOn, normal: _matNormalOn, layers, scales: Array.from(_matScales),
        pending: _matPendingFills + _matPendingBinds };   // P4: arrays still filling / binds held back
    }

    function gpuTimer(on) {
      if (on !== undefined) {
        const next = !!on && !!_timestampOk;
        if (next !== _gpuTimerOn) { _gpuTimerEpoch++; _gpuSamples = 0; _gpuSampleAt = -1; }
        _gpuTimerOn = next;
        if (!_gpuTimerOn) _gpuMs = -1;
      }
      // Timestamp writes bracket the main lit render pass, excluding shadows/post.
      return { supported: !!_timestampOk, on: _gpuTimerOn, scope: "lit-pass",
        samples: _gpuSamples, sampleAgeMs: _gpuSampleAt < 0 ? -1 : Math.max(0, _nowMs() - _gpuSampleAt) };
    }
    function gpuMs() { return _gpuMs; }

    function createInstancedBatch(data, matrices, colors, opts) {
      const mesh = createMesh(data);
      // A coarse LOD twin (opts.lod.coarse, #9565 m2) is inert here: WGX bands nothing, so its _lod0 twin draws every tree.
      const n = (matrices && matrices.length && !(opts && opts.lod && opts.lod.coarse)) ? (matrices.length / 16) | 0 : 0;
      const packed = new Float32Array(n * 20);
      for (let i = 0; i < n; i++) {
        // Build the GPU instance row directly; a circuit can have thousands of these matrices.
        const source = i * 16, target = i * 20;
        for (let k = 0; k < 16; k++) packed[target + k] = matrices[source + k];
        if (colors && colors.length) {
          packed[i * 20 + 16] = colors[i * 3];
          packed[i * 20 + 17] = colors[i * 3 + 1];
          packed[i * 20 + 18] = colors[i * 3 + 2];
        } else {
          packed[i * 20 + 16] = packed[i * 20 + 17] = packed[i * 20 + 18] = 1;
        }
      }
      try {
        mesh.instBuf = n ? _mkBuffer(packed, GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST) : identInstanceBuf;
      } catch (e) {
        _allocFail("createInstancedBatch", e);
        mesh.instBuf = identInstanceBuf;
        mesh.instances = 0; mesh.visible = 0; mesh._instPacked = null;
        return mesh;   // drawInstanced checks .instances, so this batch is inert
      }
      mesh.instances = n;
      mesh.visible = n;
      mesh._instPacked = packed;
      // Always retain CPU copies — castShadowInstanced restores the full set
      // after the lit pass camera-repacks instBuf.
      mesh.srcMatrices = matrices;
      mesh.srcColors = colors && colors.length ? colors : null;
      if (opts && opts.cellSize > 0 && n) {
        const cell = opts.cellSize;
        mesh.cells = Frustum.bucketInstances(matrices, n, data.pos, cell, opts.radius);   // shared with GLX / TLX
      }
      return mesh;
    }
    // opts.upload === false is the SHADOW cull (game.js drawPropShadows): the
    // pack goes to the batch's OWN shadow instance buffer, never instBuf. The
    // shadow encoder rides the frame submit while the camera cull's
    // queue.writeBuffer to instBuf is queue-ordered BEFORE that submit, so a
    // shared buffer made every shadow pass draw the camera's pack — casters
    // behind the eye never shadowed, a stale tail when the light set was
    // larger, and the snap-cached sun map froze the wrong silhouettes (bug
    // hunt 2026-09-02). Two buffers also let the camera cull's cell-set cache
    // hit across frames instead of missing on every light-cull rewrite.
    function _mirrorView(batch) {
      let v = batch._mir;
      if (!v) {
        if (batch._mirFail || !batch._instPacked || !batch.instBuf || batch.instBuf === identInstanceBuf) return null;
        const packed = new Float32Array(batch._instPacked);   // a COPY, not zeros: lanes 16..18 are the 1,1,1 tint a batch without srcColors never rewrites
        let ib;
        try { ib = _mkBuffer(packed, GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST); } catch (e) { batch._mirFail = true; _allocFail("mirrorInstances", e); return null; }
        v = batch._mir = { cells: batch.cells, srcMatrices: batch.srcMatrices, srcColors: batch.srcColors, instances: batch.instances,
          _instPacked: packed, instBuf: ib, visible: 0, _pass: -1 };
      }
      v._pass = _mirPassSeq;
      return v;
    }
    function cullInstances(batch, planes, opts) {
      if (!batch || !batch.cells) return batch ? batch.instances : 0;
      const shadow = !!(opts && opts.upload === false);
      // begin/mirrorBegin latch the same origin and budgets used by chunked draws.
      const eye = shadow ? null : frameEye, cd = shadow ? 0 : frameCullDist,
            fog = shadow ? null : frameCullFog;
      // MIRROR PASS: the rear-view pass culls the same batches with its own frustum. One shared instBuf + one
      // cell-set key made the main and mirror culls evict each other every frame (a full repack + writeBuffer
      // per batch per pass, measured 43/frame on Monza). The mirror gets its own pack, buffer and key.
      const tb = (!shadow && _mirEncoder && _mirrorView(batch)) || batch;
      if (tb !== batch && InstCells.holdMirror(tb, _mirPassSeq, _mirFreeze)) return tb.visible;
      let samePack = !shadow && !!tb._cullPlanes && InstCells.sameRadial(tb, eye, cd, fog);
      if (samePack) {
        let po = 0;
        for (let pi = 0; pi < 6 && samePack; pi++) {
          const p = planes[pi];
          for (let k = 0; k < 4; k++, po++) {
            if (tb._cullPlanes[po] !== p[k]) { samePack = false; break; }
          }
        }
      }
      if (samePack) { tb.visible = tb._cullN; return tb._cullN; }
      // CELL-SET KEY (js/render/shared/inst-cells.js — docs/PERF-FINDINGS 2c).
      // Skips the copy loop and the writeBuffer, not the AABB sweep.
      // NOT writing _cullPlanes on a hit is load-bearing.
      const cs = tb.cells, cn = cs.length;
      const ks = InstCells.scratchKeys(tb, cn);
      let kN = InstCells.collectVisible(planes, cs, ks, Frustum.aabbInFrustum, eye, cd, fog);
      if (!shadow && InstCells.enabled() && InstCells.sameKey(tb, ks, kN)) {
        tb.visible = tb._cullN; return tb._cullN;
      }
      // LAMP REACH (opts.reach = [x, y, z, r], the lamp passes' shadow culls; hunt 4 C-P1, the port of
      // GLX's hunt-2 G5 = TLX C3b): a cell wholly beyond the lamp radius occludes no receiver the lit loop
      // or the beam march shades (both reject past rad). Then the shadow pack's own cell-set key: an
      // unchanged surviving set leaves shadowInstBuf holding these bytes (no repack, no writeBuffer).
      if (shadow) {
        const reach = opts.reach && opts.reach[3] > 0 ? opts.reach : null, r2 = reach ? reach[3] * reach[3] : 0;
        if (reach) {
          let w = 0;
          for (let i = 0; i < kN; i++) { const c = cs[ks[i]]; if (Frustum.aabbDist2(c.mn, c.mx, reach[0], reach[1], reach[2]) <= r2) ks[w++] = ks[i]; }
          kN = w;
        }
        const sk = batch._shKey;
        if (sk && InstCells.enabled() && batch._shKeyN === kN && batch._shadowPacked && batch.shadowInstBuf) {
          let same = true;
          for (let i = 0; i < kN && same; i++) same = sk[i] === ks[i];
          if (same) return batch._shadowN;
        }
      }
      const src = tb.srcMatrices;
      const dst = shadow ? (_shadowPackFor(batch) || batch._instPacked) : tb._instPacked;
      const sc = shadow ? null : tb.srcColors;   // depth pipelines ignore tint lanes
      let n = 0;
      for (let ci = 0; ci < kN; ci++) {
        const idx = cs[ks[ci]].idx;
        for (let j = 0, jn = idx.length; j < jn; j++) {
          const i = idx[j];
          // No src.subarray — per-instance views were GC on Vegas-scale batches.
          const so = i * 16, dOff = n * 20;
          for (let k = 0; k < 16; k++) dst[dOff + k] = src[so + k];
          if (sc) {
            dst[dOff + 16] = sc[i * 3]; dst[dOff + 17] = sc[i * 3 + 1]; dst[dOff + 18] = sc[i * 3 + 2];
          }
          n++;
        }
      }
      if (shadow) {
        // Shadow pack: its own buffer, its own count; the camera-side cache,
        // count and buffer are untouched.
        batch._shadowN = n;
        if (n && batch.shadowInstBuf && dst === batch._shadowPacked) {
          device.queue.writeBuffer(batch.shadowInstBuf, 0, dst, 0, n * 20);
        }
        // Record the set shadowInstBuf now holds (GLX parity); any other writer of that buffer
        // (wgx-shadow castShadowInstanced's full-set pack) resets _shKeyN to -1.
        if (dst === batch._shadowPacked && InstCells.enabled()) {
          const sk = batch._shKey && batch._shKey.length >= cn ? batch._shKey : (batch._shKey = new Int32Array(cn));
          for (let i = 0; i < kN; i++) sk[i] = ks[i];
          batch._shKeyN = kN;
        } else batch._shKeyN = -1;
        return n;
      }
      tb.visible = n;
      if (n && tb.instBuf && tb.instBuf !== identInstanceBuf) {
        device.queue.writeBuffer(tb.instBuf, 0, dst, 0, n * 20);
      }
      const snap = tb._cullPlanes || (tb._cullPlanes = new Float64Array(24));
      for (let pi = 0, po = 0; pi < 6; pi++) {
        const p = planes[pi];
        for (let k = 0; k < 4; k++, po++) snap[po] = p[k];
      }
      InstCells.recordRadial(tb, eye, cd, fog);
      tb._cullN = n;
      if (InstCells.enabled()) InstCells.recordKey(tb, ks, kN);
      return n;
    }
    // Caller-packed instance set (DebrisWorld's Rapier pools: transforms new
    // every frame, the only question is how many are live — PERF-FINDINGS 2h).
    // Without this WGX fell to debris-world.js's per-body loop: 17 draws steady,
    // 98 in a pileup, each a DrawU slot + bind + drawIndexed; instanced it is
    // four. Stride 16 in, 20 out; colour lanes stay at the 1,1,1 the batch was
    // packed with. CLEARING BOTH CULL SNAPSHOTS IS LOAD-BEARING (same contract
    // as glx.js, pinned by gfx-backend-canary): bytes written here came from
    // no frustum, so a later cullInstances must never hit its cache on them.
    function updateInstances(batch, matrices, n, colors) {
      if (_lost || !batch || !batch._instPacked || !batch.instBuf || batch.instBuf === identInstanceBuf) return 0;
      const v = Math.max(0, Math.min(batch.instances | 0, n | 0)), dst = batch._instPacked;
      for (let i = 0; i < v; i++) {
        const so = i * 16, d = i * 20;
        for (let k = 0; k < 16; k++) dst[d + k] = matrices[so + k];
        // Optional colours (frozen-mirror). DebrisWorld omits them — colour lanes stay as packed.
        if (colors) {
          dst[d + 16] = colors[i * 3]; dst[d + 17] = colors[i * 3 + 1]; dst[d + 18] = colors[i * 3 + 2];
        }
      }
      batch.visible = v;
      batch._cullPlanes = null;
      InstCells.invalidate(batch);
      if (v > 0) device.queue.writeBuffer(batch.instBuf, 0, dst, 0, v * 20);
      return v;
    }
    function drawInstanced(batch, opts) {
      if (!litPass || !batch || !batch.vbuf || !batch.instances) return;
      const mv = _mirEncoder && batch._mir;
      const src = mv && mv._pass === _mirPassSeq ? mv : batch;   // this mirror pass's own cull, else the main pack
      const n = src.visible === undefined ? batch.instances : src.visible;
      if (n <= 0) return;
      const slot = _drawSlot++;
      if (slot >= MAX_DRAWS) return;
      // Reuse a single opts bag — Object.assign every batch was GC on city tracks.
      // undefined-assign, not delete: per-key delete pushed the bag into
      // dictionary mode, partially defeating the pooling. Consumers all test
      // != null / !== undefined, so a cleared key reads identically.
      const o = _instDrawOpts;
      for (const k in o) { if (k !== "_instanced") o[k] = undefined; }
      if (opts) { for (const k in opts) o[k] = opts[k]; }
      o._instanced = true;
      _writeDraw(slot, IDENT, o);
      drawRing[slot * DRAW_F32_STRIDE + 35] = _packDraw(batch, o);
      _setPipe(litPass, _litPipeline(o));
      _setBG0(litPass, _activeFrameBG);
      _dynOff[0] = slot * DRAW_STRIDE;
      litPass.setBindGroup(1, drawBindGroup, _dynOff);
      _bindLitVerts(litPass, batch.vbuf, src.instBuf || identInstanceBuf, batch.attrBG);
      _drawGeom(litPass, batch, n);
    }
    function freeInstancedBatch(batch) {
      if (!batch) return;
      if (batch.instBuf && batch.instBuf !== identInstanceBuf) _freeBuf(batch.instBuf);
      if (batch.shadowInstBuf) { _freeBuf(batch.shadowInstBuf); batch.shadowInstBuf = null; }
      if (batch._mir) { _freeBuf(batch._mir.instBuf); batch._mir = null; }
      batch._shadowPacked = null; batch._shKeyN = -1;
      freeMesh(batch);
    }
    // Optional `count` matches GLX: default = all instances. Do NOT use
    // batch.visible — that is the MAIN-camera cull from the prior lit pass and
    // would drop casters behind the eye that still hit the light frustum.

    function drawParticles(data, floatCount, additive, dirty) {
      if (!litPass || !pParticle || !data || !(floatCount > 0)) return;
      const nVert = (floatCount / 10) | 0;
      if (nVert <= 0) return;
      // Ping-pong slot so smoke + sparks each own a VBO/UBO before submit.
      const i = _particleFlip++ & 1;
      if (!_particleCap[i] || _particleCap[i] < floatCount) {
        // NEVER destroy the old VBO here: this frame's litPass may have already
        // recorded a setVertexBuffer on it. Retire; present() destroys after submit.
        if (particleVBO[i]) _retiredBufs.push(particleVBO[i]);
        _particleCap[i] = Math.max(floatCount, 2560);
        particleVBO[i] = device.createBuffer({
          size: _particleCap[i] * 4,
          usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
        });
        _particleLast[i] = null;
      }
      // Slots follow call order, so a clean frame that draws only one blend
      // group lands it on slot 0 — the key holds the batch, not just a flag.
      const last = _particleLast[i], add = additive ? 1 : 0;
      if (dirty !== false || !last || last.data !== data || last.add !== add || last.n !== floatCount) {
        device.queue.writeBuffer(particleVBO[i], 0, data, 0, floatCount);
        _particleLast[i] = { data, add, n: floatCount };
      }
      const s = fxScratch;
      s.set(frameVPGpu, 0);
      const eye = frameEye || [0, 0, 0];
      s[16] = eye[0]; s[17] = eye[1]; s[18] = eye[2]; s[19] = additive ? 1 : 0;
      // Lit + fogged (PARTICLE fs_main): the decals' frame light and the lit pass's fog.
      const pf = _particleFrame;
      s[20] = pf.sun[0]; s[21] = pf.sun[1]; s[22] = pf.sun[2]; s[23] = pf.fogDensity;
      s[24] = pf.ambSky[0]; s[25] = pf.ambSky[1]; s[26] = pf.ambSky[2]; s[27] = 0;
      s[28] = pf.ambGround[0]; s[29] = pf.ambGround[1]; s[30] = pf.ambGround[2]; s[31] = 0;
      s[32] = pf.fogColor[0]; s[33] = pf.fogColor[1]; s[34] = pf.fogColor[2]; s[35] = 0;
      device.queue.writeBuffer(particleUBO[i], 0, s, 0, 36);
      _setPipe(litPass, additive && pParticleAdd ? pParticleAdd : pParticle);
      if (_particleBG[i]) _setBG0(litPass, _particleBG[i]);
      _setVB0(litPass, particleVBO[i]);
      litPass.draw(nVert);
    }

    //    game.js interleaves them with draw()/drawSky() before present()). ──

    // Blob shadow + skid stamp share the unit quad + dynamic-offset uniform ring.
    // size = (w, l, p2, p3): BLOB -> (w,l, softInner 0.25, peakAlpha 0.45);
    // MARK -> (w,l, peakAlpha 0.38, 0).
    function _writeQuadFx(slot, model, w, l, p2, p3) {
      const base = slot * FX_F32_STRIDE;
      const s = quadFxRing;
      s.set(frameVPGpu, base);
      s.set(model && model.length === 16 ? model : (model && model.length > 16 && model.subarray ? model.subarray(0, 16) : IDENT), base + 16);
      s[base + 32] = w; s[base + 33] = l; s[base + 34] = p2; s[base + 35] = p3;
    }
    function _drawQuadStamp(pipeline, model, w, l, p2, p3) {
      if (!_fxReady || !litPass || !pipeline) return;
      const slot = _fxQuadSlot++;
      // Count the drop (blob shadows/marks past the ring) — GLX has no cap, so
      // a silently thinner WGX frame was undiagnosable (same idiom as the
      // shadow caster ring's _shadowOverflow).
      if (slot >= FX_QUAD_SLOTS) { _fxQuadOverflow++; return; }
      _writeQuadFx(slot, model, w, l, p2, p3);
      _setPipe(litPass, pipeline);
      _fxQuadDynOff[0] = slot * FX_STRIDE;
      _setBG0(litPass, quadFxBG, _fxQuadDynOff);
      _setVB0(litPass, quadFxVBO);
      litPass.draw(6, 1, 0, 0);
    }
    function drawShadow(model, w, l) { _drawQuadStamp(pBlob, model, w, l, 0.25, 0.45); }
    function drawMark(model, w, l)   { _drawQuadStamp(pMark, model, w, l, 0.38, 0.0); }

    // Batched skid trail: game.js supplies interleaved pos3+uv2 (stride 20, GL
    // layout); the SKID shader wants stride 36 (pos3+uv2+rgba), so expand with a
    // black opaque colour (0,0,0,1) to reproduce the exact GL look, then upload.
    function drawSkidBatch(verts, vertCount, dirty) {
      if (!_fxReady || !litPass || !pSkid) return false;
      if (!(vertCount > 0)) return true;
      const floats9 = vertCount * 9;
      const bytes = floats9 * 4;
      if (!skidVBO || _skidCap < bytes) {
        if (skidVBO) _retiredBufs.push(skidVBO);
        _skidCap = Math.max(bytes, 4096);
        skidVBO = device.createBuffer({ size: (_skidCap + 3) & ~3, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
        dirty = true;
      }
      // Expand stride 5→9 only when the VBO is dirty. The trail is rebuilt
      // on add/evict; most frames the CPU walk was thrown away (GLX/TLX
      // keep stride 5 and never expand).
      if (dirty) {
        if (!_skidScratch || _skidScratch.length < floats9) _skidScratch = new Float32Array(floats9);
        const dst = _skidScratch;
        for (let v = 0; v < vertCount; v++) {
          const si = v * 5, di = v * 9;
          dst[di] = verts[si]; dst[di+1] = verts[si+1]; dst[di+2] = verts[si+2];
          dst[di+3] = verts[si+3]; dst[di+4] = verts[si+4];
          dst[di+5] = 0; dst[di+6] = 0; dst[di+7] = 0; dst[di+8] = 1;
        }
        device.queue.writeBuffer(skidVBO, 0, dst, 0, floats9);
      }
      device.queue.writeBuffer(skidUBO, 0, frameVPGpu);
      _setPipe(litPass, pSkid);
      _setBG0(litPass, skidFxBG);
      _setVB0(litPass, skidVBO);
      litPass.draw(vertCount, 1, 0, 0);
      return true;
    }

    // DRIVING LINE ribbon (mirror of GLX drawDrivingLine): the strip
    // js/render/shared/driving-line.js built, uploaded once per circuit
    // (`dirty`), drawn in the lit pass with the skid trail's depth state.
    // `opts.speed` is the player's speed for the dynamic colour, `cornersOnly`
    // fades the straights, `str` the emissive strength. false = no pass.
    function drawDrivingLine(verts, vertCount, dirty, opts) {
      if (!_fxReady || !litPass || !pLine) return false;
      if (!(vertCount > 0)) return true;
      const floats = vertCount * 7;
      const bytes = floats * 4;
      if (!lineVBO || _lineCap < bytes) {
        if (lineVBO) _retiredBufs.push(lineVBO);
        _lineCap = Math.max(bytes, 4096);
        lineVBO = device.createBuffer({ size: (_lineCap + 3) & ~3, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
        dirty = true;
      }
      if (dirty) device.queue.writeBuffer(lineVBO, 0, verts, 0, floats);
      _lineU.set(frameVPGpu, 0);
      _lineU[16] = (opts && opts.speed) || 0;
      _lineU[17] = opts && opts.cornersOnly ? 1 : 0;
      _lineU[18] = 1.6;                     // emissive strength: a constant, no producer sends one
      _lineU[19] = 0;                              // params.w spare (was the 0|1 palette flag)
      _lineU[20] = (opts && opts.opacity) || 1;    // LINE OPACITY (params2.x)
      // LINE COLOUR (DrivingLine.PALETTES): onPace / lift / brake rgb into the
      // colOnPace / colLift / colBrake vec4s at floats 24 / 28 / 32; F1 GREEN when absent.
      const lc = (opts && opts.cols) || LINE_COLS_F1;
      for (let k = 0; k < 3; k++) { const o = 24 + k * 4; _lineU[o] = lc[k * 3]; _lineU[o + 1] = lc[k * 3 + 1]; _lineU[o + 2] = lc[k * 3 + 2]; }
      device.queue.writeBuffer(lineUBO, 0, _lineU);
      _setPipe(litPass, pLine);
      _setBG0(litPass, lineFxBG);
      _setVB0(litPass, lineVBO);
      litPass.draw(vertCount, 1, 0, 0);
      return true;
    }

    // Additive lamp-glare halos — CPU billboard build ported verbatim from GLX
    // Mirror GLX.drawGlow, emitting stride-36 (corner2, center3, color3,
    // radius1) verts, then one additive draw into the HDR scene target.
    function drawGlow(lights, str) {
      if (!_fxReady || !litPass || !pGlow || !lights || !lights.length || !(str > 0)) return;
      const nL = (lights.length / 15) | 0, floatsPerLamp = 6 * 9;
      if (!_glowScratch || _glowScratch.length < nL * floatsPerLamp) _glowScratch = new Float32Array(nL * floatsPerLamp);
      const gd = _glowScratch;
      const ex = frameEye ? frameEye[0] : 0, ey = frameEye ? frameEye[1] : 0, ez = frameEye ? frameEye[2] : 0;
      let p = 0, nDraw = 0;
      for (let i = 0; i < nL; i++) {
        const o = i * 15, glareW = lights[o + 14];
        if (!(glareW > 0)) continue;
        const cx = lights[o], cy = lights[o + 1], cz = lights[o + 2];
        const dxE = cx - ex, dyE = cy - ey, dzE = cz - ez, dEye = Math.sqrt(dxE*dxE + dyE*dyE + dzE*dzE);
        const fade = Math.min(1, Math.max(0, (170 - dEye) / 110));
        if (fade <= 0) continue;
        let r = lights[o + 3], g = lights[o + 4], b = lights[o + 5];
        const rad = lights[o + 6], cm = Math.max(r, g, b) || 1;
        const csc = Math.min(1, 3.2 / cm) * (0.5 + 0.5 * Math.min(1, cm / 40)) * fade * glareW;
        r *= csc; g *= csc; b *= csc;
        const brad = Math.min(2.2, rad * 0.10) * (0.7 + 0.6 * Math.min(glareW, 2));
        for (let v = 0; v < 6; v++) {
          const c = _glowCorners[v];
          gd[p++] = c[0]; gd[p++] = c[1]; gd[p++] = cx; gd[p++] = cy; gd[p++] = cz;
          gd[p++] = r; gd[p++] = g; gd[p++] = b; gd[p++] = brad;
        }
        nDraw++;
      }
      if (!nDraw) return;
      const bytes = p * 4;
      if (!glowVBO || _glowCap < bytes) {
        if (glowVBO) _retiredBufs.push(glowVBO);
        _glowCap = Math.max(bytes, 4096);
        glowVBO = device.createBuffer({ size: (_glowCap + 3) & ~3, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
      }
      device.queue.writeBuffer(glowVBO, 0, gd, 0, p);
      const gu = fxScratch;
      gu.set(frameVPGpu, 0);
      gu[16] = ex; gu[17] = ey; gu[18] = ez; gu[19] = str;
      device.queue.writeBuffer(glowUBO, 0, gu, 0, 20);
      _setPipe(litPass, pGlow);
      _setBG0(litPass, glowFxBG);
      _setVB0(litPass, glowVBO);
      litPass.draw(nDraw * 6, 1, 0, 0);
    }

    // Textured team/sponsor decal over the car body (createTexMesh + createTexture).
    // opts: { glow, uvRect:[u0,v0,uScale,vScale], tint:[r,g,b] }.
    function drawDecal(mesh, model, tex, opts) {
      if (!_fxReady || !litPass || !pDecal || !mesh || !mesh.count || !mesh.vbuf || !tex || !tex.view) return;
      const slot = _fxDecalSlot++;
      if (slot >= FX_DECAL_SLOTS) return;
      const base = slot * FX_F32_STRIDE;
      const s = decalFxRing, o = opts || {};
      s.set(model && model.length === 16 ? model : (model && model.length > 16 && model.subarray ? model.subarray(0, 16) : IDENT), base);
      s.set(frameVPGpu, base + 16);
      const sd = frameSunDir || [0.3,0.6,0.5];
      const Td = frameTune || null;
      const kM = Td && Td.keyMul != null ? Td.keyMul : 1;
      const sc = frameSunColor || _DECAL_SUN;
      const ambM = Td && Td.ambientMul != null ? Td.ambientMul : 1;
      const asky = frameAmbSky || _DECAL_ASKY, agr = frameAmbGround || _DECAL_AGR;
      // Scaled straight into the ring: no per-decal array literals (the last per-frame allocations on WGX).
      s[base + 32] = sd[0]; s[base + 33] = sd[1]; s[base + 34] = sd[2]; s[base + 35] = 0;
      s[base + 36] = sc[0] * kM; s[base + 37] = sc[1] * kM; s[base + 38] = sc[2] * kM; s[base + 39] = 0;
      s[base + 40] = asky[0] * ambM; s[base + 41] = asky[1] * ambM; s[base + 42] = asky[2] * ambM; s[base + 43] = 0;
      s[base + 44] = agr[0] * ambM;  s[base + 45] = agr[1] * ambM;  s[base + 46] = agr[2] * ambM;  s[base + 47] = 0;
      const uvr = o.uvRect || null;
      s[base + 48] = uvr ? uvr[0] : 0; s[base + 49] = uvr ? uvr[1] : 0; s[base + 50] = uvr ? uvr[2] : 1; s[base + 51] = uvr ? uvr[3] : 1;
      const tint = o.tint || null;
      s[base + 52] = tint ? tint[0] : 1; s[base + 53] = tint ? tint[1] : 1; s[base + 54] = tint ? tint[2] : 1;
      s[base + 55] = o.glow || 0;
      let bg = tex._wgxDecalBG;
      if (!bg) {
        bg = device.createBindGroup({ layout: fxDecalLayout, entries: [
          { binding: 0, resource: { buffer: decalUBO, offset: 0, size: _Fx.DECAL_UNIFORM_BYTES } },
          { binding: 1, resource: tex.view },
          { binding: 2, resource: linearSampler },
        ] });
        tex._wgxDecalBG = bg;
      }
      if (!_activeFrameBG) return;
      _setPipe(litPass, pDecal);
      _fxDecalDynOff[0] = slot * FX_STRIDE;
      _setBG0(litPass, bg, _fxDecalDynOff);
      // The lit frame group as group 1 (shadow + pools). Not cached: every lit
      // draw re-sets group 1 to its own dynamic draw group.
      litPass.setBindGroup(1, _activeFrameBG);
      _setVB0(litPass, mesh.vbuf);
      // Through the helper, not raw: a bare setIndexBuffer beside the cache
      // desyncs it and the next _drawGeom would skip a bind it still needs.
      _setIB(litPass, mesh.ibuf, mesh.indexFormat);
      litPass.drawIndexed(mesh.count);
    }

    // The failure this closes: WebGPU reports almost nothing by throwing. A WGSL
    // error, a mismatched bind-group layout or an unsupported target format all
    // produce a live-LOOKING device and an INVALID pipeline whose draws are
    // silently dropped — so create() would hand game.js a backend that renders a
    // black frame forever, with the RENDERER button insisting WEBGPU is fine.
    // GLX cannot do this (compile/link failures are synchronous and checked), so
    // it needs no equivalent.
    //
    // Returns null when the backend is proven able to render, or a REASON string
    // when it is proven unable. It never refuses merely because a check could not
    // be run: an API that is absent (the node test harness, an exotic
    // implementation) is skipped, because inability to check is not evidence of
    // breakage. The bias everywhere else is to REFUSE — a false refusal costs the
    // opt-in renderer, a false acceptance costs the player their game.
    async function _selfTest() {
      // 1) Shader compilation. Errors arrive as compilation MESSAGES, not throws.
      const mods = [["lit", litModule], ["sky", skyModule], ["blit", blitModule],
                    ["shadow", SHD.shadowModule]];
      for (let i = 0; i < mods.length; i++) {
        const name = mods[i][0], mod = mods[i][1];
        if (!mod || typeof mod.getCompilationInfo !== "function") continue;
        let info = null;
        try { info = await mod.getCompilationInfo(); } catch (_) { continue; /* compilation-info unsupported: skip this module, never fatal */ }
        const msgs = (info && info.messages) || [];
        for (let j = 0; j < msgs.length; j++) {
          const m = msgs[j];
          if (m && m.type === "error") {
            return name + " shader compile error: " + ((m.message || "").slice(0, 200));
          }
        }
      }

      const scoped = typeof device.pushErrorScope === "function" &&
                     typeof device.popErrorScope === "function";

      // 2) Force the BASE lit pipeline. It is normally built lazily on the first
      //    draw() — i.e. long after create() could still refuse — so the one
      //    pipeline every single frame depends on would otherwise never be
      //    validated while refusing was still possible.
      if (scoped) device.pushErrorScope("validation");
      let litErr = null;
      try { _litPipeline({}); } catch (e) { litErr = (e && e.message) || String(e); }
      if (scoped) {
        const gpuErr = await device.popErrorScope();
        if (!litErr && gpuErr) litErr = (gpuErr.message || "invalid lit pipeline");
      }
      if (litErr) return "lit pipeline: " + String(litErr).slice(0, 200);

      // 2b) MSAA lit + sky pipelines (desktop stack). Sample count 2 is illegal
      // in WebGPU; MSAA 4 is the GLX-parity path and must validate at boot, not
      // on the first real frame when refusal is no longer possible.
      if (MSAA_COUNT > 1) {
        if (scoped) device.pushErrorScope("validation");
        let msErr = null;
        try {
          _passSamples = MSAA_COUNT;
          _litPipeline({});
          if (!skyPipelineMS) msErr = "sky MSAA pipeline missing";
        } catch (e) { msErr = (e && e.message) || String(e); }
        _passSamples = 1;
        if (scoped) {
          const gpuErr = await device.popErrorScope();
          if (!msErr && gpuErr) msErr = (gpuErr.message || "invalid MSAA pipeline");
        }
        if (msErr) return "msaa pipeline: " + String(msErr).slice(0, 200);
      }

      // 3) RENDER AND READ BACK. Clear a 1×1 HDR source to white, run the real
      //    blit/tonemap pipeline over a small target, copy it to a mappable
      //    buffer and look at the pixel. This exercises shader + pipeline + bind
      //    group + sampler + rasteriser + fragment output on the actual device;
      //    a dropped draw leaves the pass's black clear behind and is caught.
      const canRead = typeof GPUMapMode !== "undefined" &&
        typeof Uint8Array !== "undefined" &&
        ((GPUTextureUsage && GPUTextureUsage.COPY_SRC) | 0) > 0 &&
        ((GPUBufferUsage && GPUBufferUsage.MAP_READ) | 0) > 0 &&
        typeof device.createCommandEncoder === "function" &&
        blitPipeline && typeof blitPipeline.getBindGroupLayout === "function";
      if (!canRead) return _bootError ? ("gpu error during init: " + _bootError) : null;

      let src = null, dst = null, buf = null, reason = null;
      if (scoped) device.pushErrorScope("validation");
      try {
        src = device.createTexture({
          size: [1, 1], format: SCENE_FORMAT,
          usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
        });
        // 4×4 keeps copyTextureToBuffer's 256-byte row alignment trivially legal.
        dst = device.createTexture({
          size: [4, 4], format: _presentFormat,
          usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
        });
        buf = device.createBuffer({ size: 256 * 4, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
        const enc = device.createCommandEncoder();
        if (typeof enc.copyTextureToBuffer !== "function" || typeof buf.mapAsync !== "function" ||
            typeof buf.getMappedRange !== "function") {
          throw { _skip: true };   // implementation without readback — cannot check
        }
        device.queue.writeBuffer(blitUBO, 0, _blitParams(new Float32Array(BLIT_BYTES / 4), 1, _TONE_STANDIN));   // exposure 1, stand-in curve
        const bg = device.createBindGroup({
          layout: blitPipeline.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: src.createView() },
            { binding: 1, resource: linearSampler },
            { binding: 2, resource: { buffer: blitUBO } },
          ],
        });
        const p0 = enc.beginRenderPass({ colorAttachments: [{ view: src.createView(),
          clearValue: { r: 1, g: 1, b: 1, a: 1 }, loadOp: "clear", storeOp: "store" }] });
        p0.end();
        const p1 = enc.beginRenderPass({ colorAttachments: [{ view: dst.createView(),
          clearValue: { r: 0, g: 0, b: 0, a: 1 }, loadOp: "clear", storeOp: "store" }] });
        p1.setPipeline(blitPipeline);
        p1.setBindGroup(0, bg);
        p1.draw(3);
        p1.end();
        enc.copyTextureToBuffer({ texture: dst }, { buffer: buf, bytesPerRow: 256, rowsPerImage: 4 }, [4, 4, 1]);
        device.queue.submit([enc.finish()]);
        await buf.mapAsync(GPUMapMode.READ);
        const px = new Uint8Array(buf.getMappedRange().slice(0, 4));
        buf.unmap();
        // ACES(1,1,1) ≈ 0.81 → ~200/255 in every 8-bit swapchain format, and the
        // >8 threshold is channel-order agnostic (bgra8unorm vs rgba8unorm).
        if (!(px[0] > 8 || px[1] > 8 || px[2] > 8)) reason = "smoke test rendered black";
      } catch (e) {
        if (!(e && e._skip)) reason = "smoke test threw: " + (((e && e.message) || String(e)).slice(0, 200));
      }
      if (scoped) {
        const gpuErr = await device.popErrorScope();
        if (!reason && gpuErr) reason = "smoke test validation: " + String(gpuErr.message || "error").slice(0, 200);
      }
      for (const resource of [src, dst, buf]) {
        try { if (resource) resource.destroy(); } catch (_) { /* already invalid */ }
      }
      if (reason) return reason;
      // Anything the device reported asynchronously while we were booting.
      if (_bootError) return "gpu error during init: " + _bootError;
      return null;
    }

    // 4) Swapchain present smoke — the 4×4 offscreen blit above can pass while
    //    full-size getCurrentTexture() stays black (SwiftShader-Vulkan validates
    //    but never composites; stale configure after resize does the same on
    //    real GPUs). Claim the canvas, resize to the live DPR, configure, blit
    //    one white frame to the swapchain, read back when COPY_SRC is allowed.
    async function _selfTestPresent() {
      if (!ctx || width < 1 || height < 1) return null;
      const canRead = typeof GPUMapMode !== "undefined" &&
        ((GPUTextureUsage && GPUTextureUsage.COPY_SRC) | 0) > 0 &&
        ((GPUBufferUsage && GPUBufferUsage.MAP_READ) | 0) > 0;
      if (!canRead || !blitPipeline) return null;
      let buf = null, src = null, reason = null;
      const scoped = typeof device.pushErrorScope === "function" &&
                     typeof device.popErrorScope === "function";
      // The scope covers the SYNCHRONOUS recording + submit + mapAsync call only,
      // and is popped (verdict promise taken) BEFORE the first await. This test is
      // raced against PRESENT_TEST_MS and abandoned, not cancelled, so a scope held
      // across `await mapAsync` stays on top of the device stack while the frames
      // run: it would swallow their validation errors (uncapturederror never
      // fires, the runtime _gpuErrors ladder goes deaf) and, if mapAsync never
      // settles, never pop at all.
      let gpuErrP = null;
      const popScope = function () {
        if (!scoped || gpuErrP) return;
        gpuErrP = device.popErrorScope();
        gpuErrP.catch(function () { /* awaited below; an abandoned test must not leak a rejection */ });
      };
      if (scoped) device.pushErrorScope("validation");
      try {
        let tex;
        try { tex = ctx.getCurrentTexture(); } catch (_) { throw { _skip: true }; }
        const tw = Math.min(64, width), th = Math.min(64, height);
        src = device.createTexture({
          size: [1, 1], format: SCENE_FORMAT,
          usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
        });
        buf = device.createBuffer({ size: 256 * 4, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
        device.queue.writeBuffer(blitUBO, 0, _blitParams(new Float32Array(BLIT_BYTES / 4), 1, _TONE_STANDIN));
        const bg = device.createBindGroup({
          layout: blitPipeline.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: src.createView() },
            { binding: 1, resource: linearSampler },
            { binding: 2, resource: { buffer: blitUBO } },
          ],
        });
        const enc = device.createCommandEncoder();
        if (typeof enc.copyTextureToBuffer !== "function" || typeof buf.mapAsync !== "function" ||
            typeof buf.getMappedRange !== "function") {
          throw { _skip: true };   // no readback path — runtime output probe handles it
        }
        enc.beginRenderPass({ colorAttachments: [{ view: src.createView(),
          clearValue: { r: 1, g: 1, b: 1, a: 1 }, loadOp: "clear", storeOp: "store" }] }).end();
        const pass = enc.beginRenderPass({ colorAttachments: [{ view: tex.createView(),
          clearValue: { r: 0, g: 0, b: 0, a: 1 }, loadOp: "clear", storeOp: "store" }] });
        pass.setPipeline(blitPipeline);
        pass.setBindGroup(0, bg);
        pass.draw(3);
        pass.end();
        enc.copyTextureToBuffer(
          { texture: tex, origin: [Math.max(0, (width >> 1) - 2), Math.max(0, (height >> 1) - 2), 0] },
          { buffer: buf, bytesPerRow: 256, rowsPerImage: 4 },
          [4, 4, 1]);
        device.queue.submit([enc.finish()]);
        const mapP = buf.mapAsync(GPUMapMode.READ);
        popScope();
        await mapP;
        const px = new Uint8Array(buf.getMappedRange().slice(0, 4));
        buf.unmap();
        if (!(px[0] > 8 || px[1] > 8 || px[2] > 8)) reason = "swapchain smoke test rendered black";
      } catch (e) {
        if (!(e && e._skip))
          reason = "swapchain smoke test threw: " + (((e && e.message) || String(e)).slice(0, 200));
      }
      popScope();   // throw / skip paths that never reached the pop above
      let gpuErr = null;
      if (gpuErrP) {
        gpuErr = await gpuErrP;
        // Swapchain textures often lack COPY_SRC — readback is best-effort only.
      }
      try { if (buf) buf.destroy(); } catch (_) { /* smoke-test temps already invalid */ }
      try { if (src) src.destroy(); } catch (_) { /* smoke-test temps already invalid */ }
      if (!reason && gpuErr) return null;
      return reason;
    }

    // BUDGET. The self-test is AWAITED and game.js awaits Gfx.create(), so every
    // millisecond it spends is a millisecond of blocked boot on a blank screen.
    // Two of its steps carry no bound of their own: forcing the lit pipeline (a
    // real shader compile) and buf.mapAsync (resolves only when the submitted
    // work completes). Measured on Chromium's bundled SwiftShader (CPU Vulkan),
    // those cost 9-56 s ON TOP of the 3-9 s create() already spends there.
    //
    // Two guards, because they catch different stalls:
    //   • the setTimeout arm ends an ASYNC stall (a mapAsync that never
    //     resolves) without waiting for it;
    //   • the ELAPSED check is what makes the outcome deterministic, because a
    //     timer cannot fire while a SYNCHRONOUS createRenderPipeline is blocking
    //     the main thread — without it the same machine accepts or refuses
    //     depending on load, which is the worst possible property for a
    //     renderer-selection decision.
    // Overrunning REFUSES rather than proceeds. A device that cannot compile one
    // pipeline and blit 16 pixels inside the budget will not hold a frame rate
    // either (the measured SwiftShader case goes on to lose the device outright,
    // see the device.lost handler above). The cost of a false refusal is the
    // opt-in backend — the game still runs, on GLX; the cost of a false
    // acceptance is the player's game. Abandoned promises settle harmlessly:
    // nothing else reads their result.
    const SELFTEST_BUDGET_MS = 8000;
    let _stTimer = null;
    const _stT0 = Date.now();
    let _stReason = await Promise.race([
      _selfTest().catch(function (e) {
        return "self-test threw: " + (((e && e.message) || String(e)).slice(0, 200));
      }),
      new Promise(function (res) {
        _stTimer = setTimeout(function () { res("self-test stalled past " + SELFTEST_BUDGET_MS + " ms"); },
                              SELFTEST_BUDGET_MS);
      }),
    ]);
    try { if (_stTimer !== null) clearTimeout(_stTimer); } catch (_) { /* timer already fired or missing in harness */ }
    if (!initActive()) return _bootFail("initialization cancelled");
    const _stMs = Date.now() - _stT0;
    if (!_stReason && _stMs > SELFTEST_BUDGET_MS) {
      _stReason = "self-test took " + _stMs + " ms (budget " + SELFTEST_BUDGET_MS + " ms)";
    }
    if (_stReason) {
      return _bootFail(_stReason);
    }
    try { localStorage.removeItem("apex26.gfxWgxFail"); } catch (_) { /* blocked storage */ }
    _lastFailure = null;
    _clearGlxBound();

    // PROVEN — only now claim the GPU canvas. Soft-present keeps #game as the
    // 2D display target and renders on an offscreen node: configure the
    // offscreen FIRST, then take #game's 2D context LAST. Claiming 2D before
    // configure locks #game as typed-2D if resize/_configureCanvas fails —
    // same-page GLX getContext("webgl2") then dies and forces a reload.
    // Every refusal above still returns with #game untouched.
    try {
      if (!initActive()) return _bootFail("initialization cancelled");
      ctx = canvas.getContext("webgpu");
      if (!ctx) return _bootFail("canvas has no webgpu context");
      resize();
      const _bootCfgErr = _configureCanvas();
      if (_bootCfgErr) return _bootFail(_bootCfgErr);
      if (_softGpu && _displayCanvas) {
        _displayCtx = _displayCanvas.getContext("2d", { alpha: false });
        if (!_displayCtx) return _bootFail("software WebGPU needs a 2D display canvas");
      }
    } catch (e) {
      return _bootFail("context configure threw: " + ((e && e.message) || e));
    }
    const PRESENT_TEST_MS = 4000;
    let _ptTimer = null;
    let _presentReason = null;
    // LITE skips the swapchain smoke: it reads the drawable back (COPY_SRC, a
    // mapAsync round trip) and paints one ACES-white frame on a phone whose
    // swapchain the runtime output probe already declines to read (_sceneProbeOn).
    if (!_outProbeOff && !_softGpu && !WGX_LITE) {
      _presentReason = await Promise.race([
        _selfTestPresent().catch(function (e) {
          return "swapchain self-test threw: " + (((e && e.message) || String(e)).slice(0, 200));
        }),
        new Promise(function (res) {
          _ptTimer = setTimeout(function () { res(null); }, PRESENT_TEST_MS);
        }),
      ]);
      try { if (_ptTimer !== null) clearTimeout(_ptTimer); } catch (_) { /* timer already fired */ }
    }
    if (_presentReason) {
      return _bootFail(_presentReason);
    }

    if (!initActive()) return _bootFail("initialization cancelled");
    LightBudget.setSlots(MAX_LIGHTS);   // the cull (frame-lights.js) budgets against the bound backend's slots
    _runtimeReady = true;
    try { Log.info("gfx", "WGX bind ok"); } catch (_) { /* harness */ }
    // Warm the known-shipping lit-pipeline variants off the boot path. They
    // compiled synchronously on first use — the first ghost-car alpha draw,
    // first decal, first biased detail draw each landed a mid-race
    // createRenderPipeline hitch. The boot-gate pipelines above stay sync
    // (refusal detection depends on their errors surfacing); anything not in
    // this list still lazy-compiles exactly as before. Each one is requested
    // through createRenderPipelineAsync where the device has it (Chrome 113+,
    // Safari 26, MDN BCD), so the warm itself no longer blocks: it was eight
    // (sixteen with MSAA) synchronous Dawn compiles in one timer task.
    try {
      setTimeout(function () {
        if (_lost || !_runtimeReady) return;
        // One entry per (bias, flags) key that _litPipeline builds — blend
        // already implies noAlphaWrite, so { alpha, noAlphaWrite } was a
        // duplicate. The race frame's own keys were missing (game.js floor
        // [4, 16], terrain [2, 10], start line [-2, -4]; car-draw.js wheel
        // rings / FX quads noAlphaWrite, rig FX doubleSided + noAlphaWrite,
        // cockpit glass blend + doubleSided): 12 sync compiles at MSAA 4 that
        // the GPU process ran ahead of the first race submit.
        const warm = [
          { alpha: 0.5 }, { alpha: 0.5, doubleSided: true },
          { doubleSided: true }, { noAlphaWrite: true }, { doubleSided: true, noAlphaWrite: true },
          { depthBias: [3, 6] }, { depthBias: [5, 10] },
          { depthBias: [4, 16] }, { depthBias: [2, 10] }, { depthBias: [-2, -4] },
          { depthBias: [-1, -2] }, { decal: true },
          { alpha: 0.26, noDepthTest: true },
        ];
        // The mirror target's mip ladder: SCENE_FORMAT was prewarmed only with
        // the env cube (off by default), so the first mirrorEnd compiled it sync.
        if (!WGX_MINIMAL) _mipPrewarm(SCENE_FORMAT);
        const save = _passSamples;
        const counts = MSAA_COUNT > 1 ? [1, MSAA_COUNT] : [1];
        try {
          for (let c = 0; c < counts.length; c++) {
            _passSamples = counts[c];
            for (let i = 0; i < warm.length; i++) {
              try { _litPipeline(warm[i], true); } catch (_) { /* lazy path still covers it */ }
            }
          }
        } finally { _passSamples = save; }
      }, 0);
    } catch (_) { /* harness without setTimeout */ }


    const createChunkedMesh = (...a) => CHK.createChunkedMesh(...a);
    const freeChunkedMesh = (...a) => CHK.freeChunkedMesh(...a);
    const drawChunked = (...a) => { if (_envEncoder) return; CHK.drawChunked(...a); };
    const _chunkFirstIndex = (ch) => CHK.chunkFirstIndex(ch);

    const shadowBegin = (...a) => SHD.shadowBegin(...a);
    const castShadow = (...a) => SHD.castShadow(...a);
    const castShadowChunked = (...a) => SHD.castShadowChunked(...a);
    const shadowEnd = (...a) => SHD.shadowEnd(...a);
    // The car map renders every frame on its own encoder: while a soft read
    // waits it was the last per-frame submitter (#2226). KEEP the map instead.
    const carShadowBegin = (...a) => {
      if (_softGpu && _softDisplayPending) { SHD.carShadowKeep(); return; }
      SHD.carShadowBegin(...a);
    };
    const carShadowEnd = (...a) => SHD.carShadowEnd(...a);
    const lampShadowBegin = (...a) => SHD.lampShadowBegin(...a);
    const lampShadowEnd = (...a) => SHD.lampShadowEnd(...a);
    const castShadowInstanced = (...a) => SHD.castShadowInstanced(...a);
    const carShadowKeep = (...a) => SHD.carShadowKeep(...a);
    const lampShadowKeep = (...a) => SHD.lampShadowKeep(...a);
    const carShadowState = () => SHD.carShadowState();
    const lampShadowState = () => SHD.lampShadowState();
    const _shadowPackFor = (batch) => SHD._shadowPackFor ? SHD._shadowPackFor(batch) : null;

    return {
      init() { return true; },
      resize,
      setPhotoCaptureSize(size) { _cssSizeCache.photoSize = size; resize(); },
      setRenderScale,
      getRenderScale() { return renderScale; },
      setSpatialUpscale,
      getSpatialUpscale,
      getSpatialUpscaleGather,
      // RESOLUTION MAX / phone DPR preset: GLX/TLX only (gap table); scale.js
      // and the governor feature-test these, so they read the gap honestly.
      setDprBoost: undefined,
      getDprBoost: undefined,
      setDprPreset: undefined,
      getPresentSize: () => ({ width: presentW || width, height: presentH || height }),
      get width() { return width; },
      get height() { return height; },
      get aspect() { return aspect; },
      hdrMode: () => !!sceneTex,     // the rgba16float scene target exists (GLX hdrOk parity; null before the first ensureTargets / after a failed alloc)
      maxLights: () => MAX_LIGHTS,   // lit-shader light slots (LightBudget.slots() mirrors it)
      msaa: () => _msaaCount,
      pcss: () => true,              // Poisson-8 + far 4-tap + blocker search (GLX parity)
      isMobile: IS_MOBILE,
      mobileTier: IS_MOBILE,

      chunkedTrackCoords: true,
      hasPerChunkLights: true,       // consumes the LampChunks bake (trackLightSBO/chunkIdxSBO)
      hasLampBake: true,             // BAKED LAMP POOLS: bindings 17-18 + FrameU bakeA..D (GLX/TLX parity)
      createMesh,
      createTexMesh,                 // textured decals
      createChunkedMesh,
      createTexture,                 // decal atlas upload
      freeMesh,
      freeChunkedMesh,
      freeTexture,
      flushTexPool() {},            // TLX-only retired-texture pool; nothing to flush here
      // texCensus: GLX-only. Declared ABSENT rather than left off: every
      // BACKEND_SURFACE name is an own key of every backend (D-058), so the gap
      // is recorded here and `__apex.texCensus()` reports supported:false
      // instead of a measured zero. Implementing it is follow-up work.
      texCensus: undefined,
      refillTexture: undefined,   // GLX/TLX only (#7550 decision A); WGX creates per trace tick

      begin,
      present,
      draw,
      drawChunked,
      drawSky,
      drawShadow,                    // blob shadow quad, in lit pass
      drawMark,                      // single skid-mark stamp
      drawSkidBatch,                 // batched skid trail, one draw
      drawDrivingLine,               // the DRIVING LINE ribbon, one strip draw
      drawGlow,                      // additive lamp-glare billboards, HDR
      drawDecal,                     // team/sponsor decal atlas

      shadowBegin,
      castShadow,
      castShadowChunked,
      shadowEnd,
      carShadowBegin,
      carShadowEnd,

      envFaceBegin,
      envFaceEnd,
      mirrorBegin,
      mirrorEnd,
      mirrorRect(r, flip) { _mirRect = r && r.length === 4 ? [+r[0] || 0, +r[1] || 0, +r[2] || 0, +r[3] || 0] : null; _mirFlip = flip !== false; },
      mirrorState: () => ({ ready: !!mirTex && _mirRenders > 0, dead: _mirDead, w: mirW, h: mirH, hdr: true,
        renders: _mirRenders, allocs: _mirAllocs, composites: _mirComposites, inPass: _mirInPass, glass: _mirGlass, rect: _mirRect, flip: _mirFlip,
        mips: mirTex ? mirTex.mipLevelCount : 0, glassLod: _mirGlassLod }),
      drawMirrorGlass,
      // Quit-to-menu (#4219): destroy both textures and drop the composite / glass bind groups naming them
      // (_mirrorFree; WebKit holds a destroyed texture while a bind group references it). mirrorBegin re-allocates.
      releaseMirror() { if (_mirEncoder) return false; _mirrorFree(); return true; },
      get envProbeOptOut() { return WGX_MINIMAL || WGX_LITE || _envInitFailed || _lost; },
      envProbeReady() { return _envProbeLive; },
      envProbeReset,

      // GPU error surface (GLX parity) — on the INSTANCE, which is what
      // game.js descriptor-copies onto GLX. PERF-FINDINGS 2e.
      gpuErrors: () => _gpuErrors,
      gpuFirstError: () => _gpuFirstMsg,
      // GLX/TLX parity: the backend's own account of the device for the GOV
      // panel and __apex.diag().env.
      ctxLost: () => !!_lost,   // cheap per-frame read for game.js gfxContextLost (backendState allocates)
      backendState: () => ({
        api: "webgpu", lite: WGX_LITE, minimal: WGX_MINIMAL, softGpu: _softGpu,
        isMobile: IS_MOBILE, gpuErrors: _gpuErrors, gpuFirstError: _gpuFirstMsg,
        lost: _lost, ctxLost: !!_lost, format,
      }),

      // Cull-test helpers (Frustum shared module; GLX parity surface).
      makeFrustumPlanes: Frustum.makeFrustumPlanes,
      aabbInFrustum: Frustum.aabbInFrustum,
      aabbDist2: Frustum.aabbDist2,

      // Real WGX implementations of BACKEND_SURFACE names (D-058). Every name
      // on that frozen list must stay an own key here — implemented, or
      // `name: undefined` as a recorded gap — so a caller's feature test
      // (`if (gfx.lampShadowBegin)`) means the same on every backend.
      // renderer-boot.js copies this object onto the GLX facade by descriptor;
      // the facade carries no WebGL2 functions of its own, so nothing is
      // inherited. Gated by backend-surface-parity.test.mjs.
      // No TAA: projection jitter without a temporal resolve is pure
      // sub-pixel shimmer, so WGX has no jitter scaffold (#3115).
      drawParticles,
      lampShadowBegin,
      lampShadowEnd,
      // Active light VP for shadow-caster cull (GLX shadowCullVP parity).
      get shadowCullVP() { return SHD.lightVP; },
      createTextureArray,
      setMaterialMaps,
      materialMapState,
      gpuTimer,
      gpuMs,
      createInstancedBatch,
      cullInstances,
      instPerPass: true,   // rear and main views retain separate packs
      // Expands caller matrices into the stride-20 matrix/colour instance layout.
      updateInstances,
      drawInstanced,
      freeInstancedBatch,
      castShadowInstanced,
      // Car/lamp maps key on WGX_LITE (phone OR WebKit), matching GLX's
      // IS_MOBILE gate — GRAPHICS: HIGH must not buy a per-frame extra map.
      // KEEP: "the pass did not run this frame, and the map is still good."
      // present() clears both armed flags every frame, which is right when
      // game.js STOPS a pass (night, knob off, menu) and wrong when it merely
      // skips one for CADENCE — the car pass halves at low speed, the lamp pass
      // is snap-cached to a 12 m eye cell. Only the producer knows which, so it
      // now says. arms > 0 is required because WGX, like GLX and unlike TLX,
      // never primes these depth targets: an unwritten map reads as fully
      // shadowed, so arming before the first real pass paints black.
      carShadowKeep,
      lampShadowKeep,
      get carShadowEnabled() { return !!SHD.carShadowView && !WGX_LITE; },
      get lampShadowEnabled() { return !!SHD.lampShadowView && !WGX_LITE; },
      carShadowState,
      lampShadowState,
      // container's pixel oracle (tools/gfx/wgx-capture.mjs); WGX-only, so the
      // backend-surface-parity test imposes nothing on GLX/TLX for it.
      capturePixels,
      // The caller gave up on a pending capture (photo studio's timeout): free the one slot (#5743 P3).
      cancelCapture: (why, owner) => _rejectCapture(why || "capture cancelled", owner),
      awaitSoftPresent,
      invalidateSoftPresent,
      holdSoftPresent,
      softPresentState,
      roadLutReady: () => _roadLutReady,
      // How many LIT pipeline VARIANTS exist, and when they were minted.
      // _litPipeline builds each combination (blend/doubleSided/noAlphaWrite/
      // MSAA/depthBias/decal) on FIRST USE, and createRenderPipeline makes Dawn
      // compile a shader variant — so a count still climbing while the player
      // drives would be the "WebGPU lags at first, then runs fine" report, and
      // `keys` would be exactly the warm list a pre-build needs.
      //
      // IT IS NOT. Measured 2026-09-02 (montreal, WGX): firstFrameCount 8,
      // count 9 after the track build, and NO growth across 10 s+ of driving.
      // Lazy pipeline compilation is excluded as the cause — this hook is what
      // excluded it, and it stays so the hypothesis cannot be re-proposed
      // without re-running it. The three other candidates and their numbers:
      // docs/PERF-FINDINGS.md §2x.
      litPipelineStats: () => ({
        count: _litPipelineKeys.length,
        keys: _litPipelineKeys.slice(),
        firstFrameCount: _pipeAtFirstPresent,
      }),
      softPresent: () => !!_softGpu,
      setOutputTarget: undefined,
      clearOutputTarget: undefined,
      outputTargetState: undefined,
      setRenderSizeOverride: undefined,
      drainGpuErrors: undefined,   // GLX's explicit GL error drain (hunt 4 I2): WebGPU reports errors through uncapturederror, nothing to drain
      // Occlusion culling is a GLX feature (js/render/glx/chunked.js) and these
      // are declared, not implemented. They exist because game.js installs a
      // backend by DESCRIPTOR-COPY onto GLX: a name WGX omits keeps GLX's own
      // function, which then runs against a null gl/CHK because GLX.init()
      // never ran on this path — every feature test passes and then throws
      // inside GLX. Answering "not supported" here is the honest version of
      // that, and tests/unit/backend-surface-parity.test.mjs is why it is not
      // forgotten. WebGPU has no occlusion-query equivalent wired here yet.
      occlusionCull: () => ({ supported: false, on: false }),
      occlusionStats: () => ({ supported: false, on: false }),
      multiDraw: () => ({ supported: false, on: false }),
      multiDrawStats: () => ({ supported: false, on: false }),

      // extension: lets a future __apex.gfxBackend() report the active path.
      postHealth: () => null, retryPost: () => false,
      backend: "webgpu",
    };
  }

  // lastFailure(): why the most recent create() returned null ({reason, at}), or
  // null if it never refused. The RENDERER control reports the STORED preference,
  // not the live backend, so this is currently the only way to tell "WebGPU is
  // selected" from "WebGPU is running".
  // gpuErrors(): how many uncaptured GPU errors the live device has raised. Zero
  // is the only healthy value; a nonzero count on a backend that "initialised
  // fine" is the answer to "why is the screen black / wrong on my phone".
  // isSupported(): boolean feature detection for WebGPU availability.
  // __roadLutTable(pos, trk, mat): the pure road-LUT bake, exposed so it can be
  // audited with no GPU and no device. Every WebGPU road marking is computed
  // from this table, so "are the markings in the right place" is answerable
  // headlessly — tools/gfx/road-lut-census.mjs replays the shader's search over the
  // REAL baked table rather than reimplementing the bake, because a census that
  // re-derives what it audits agrees with itself while the shipped code is wrong.
  return {
    create,
    lastFailure: () => _lastFailure,
    gpuErrors: () => _gpuErrors,
    isSupported: () => typeof navigator !== "undefined" && !!navigator.gpu,
    __roadLutTable: _roadLutTable,
  };
})();

// No-build global export.
if (typeof window !== "undefined") window.WGX = WGX;
