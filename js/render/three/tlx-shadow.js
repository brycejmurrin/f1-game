/* Apex 26 — TLXShaders.shadowSys: the three-map shadow subsystem for the TLX
 * backend (M4). The three.js sibling of js/render/glx/shadow.js: a static SUN
 * map, a dynamic CAR map and a nearest-lamp map, sized off device tier. */
"use strict";

(function () {
  // The smallest InstancedMesh capacity three draws from instance-rate
  // attributes instead of a uniform block named after the node (see the note
  // at iByBatch below): max(n, floor(limit / 64) + 1). Shared by the shadow
  // casters here and TLX's lit instanced batches, which have the same
  // one-program-per-object property. Cached per renderer.
  const _uboCap = new WeakMap();
  // A/B and escape hatch: apex26.tlxInstPad=0 allocates at the real count
  // (the per-object programs come back). Census 224 lost the WebGL context on
  // three's WebGL2 control leg with the pad in; this is how one commit is
  // measured both ways on the same runner.
  let _padOff = null;
  function uboInstCap(renderer, n) {
    if (_padOff === null) {
      _padOff = TLXUtil.storageGet("apex26.tlxInstPad") === "0";
    }
    if (_padOff) return n | 0;
    let cap = _uboCap.get(renderer);
    if (!cap) {
      let lim = 65536;   // WebGPU's default maxUniformBufferBindingSize (TLX requests no limits)
      try {
        const caps = renderer.backend && renderer.backend.capabilities;
        const l = caps && caps.getUniformBufferLimit ? caps.getUniformBufferLimit() : 0;
        if (l > 0) lim = l;
      } catch (_) { /* no capabilities: keep the WebGPU default */ }
      cap = Math.floor(lim / 64) + 1;
      _uboCap.set(renderer, cap);
    }
    return Math.max(n | 0, cap);
  }

  // Sun map edge: phone 1024, software GL 512, desktop 2048. ctx.sunSize > 0 overrides it
  // (TLX's B8 lab tier, ?lab=tlxLite on three's WebGL2 leg of a phone, passes 512).
  // n mat4 rows src -> dst: one native typed-array copy per batch instead of n*16 element stores on every sun
  // rebuild (the phone's only shadow pass; hunt 2026-11-18 (2) row 6). A plain-array source keeps the loop.
  function copyRows16(dst, src, n) {
    const len = n * 16;
    if (len <= 0) return;
    if (ArrayBuffer.isView(src)) dst.set(src.length === len ? src : src.subarray(0, len));
    else for (let i = 0; i < len; i++) dst[i] = src[i];
  }
  // ── #7804: THE LIT PROGRAM'S FRAGMENT TEXTURE BUDGET. Every extra shadow map is one more sampled texture in the
  // lit fragment stage, and WebGPU's DEFAULT maxSampledTexturesPerShaderStage is 16. The garage lit program binds
  // 13 without the extras (measured, desktop-class adapter, 2026-12-01) and 17 with both: the bind-group layout is
  // invalid, every lit pipeline fails, and only the decal / unlit draws survive (black car and room). tlx.js asks
  // the adapter for more (requiredLimits); this decides, from the limit the device REALLY has, which extras fit.
  // The far cascades go in first (they cover the whole view), the extra lamp maps only if they fit after them.
  const LIT_TEX = Object.freeze({ base: 13, csm: 2, lampShadows: 2 });
  function extrasTexFit(limit) {
    const L = +limit > 0 ? +limit : 16;   // unknown: the WebGPU default
    const csm = LIT_TEX.base + LIT_TEX.csm <= L;
    const lampShadows = LIT_TEX.base + (csm ? LIT_TEX.csm : 0) + LIT_TEX.lampShadows <= L;
    return { csm, lampShadows };
  }
  function sunMapSize(ctx) {
    if (ctx.sunSize > 0) return ctx.sunSize | 0;
    return ctx.isMobile ? 1024 : (ctx.softwareGL ? 512 : 2048);   // the pre-B8 rule, exactly
  }

  function shadowSys(THREE, TSL, ctx) {
    const renderer = ctx.renderer;
    // EXTREME extras maths (tlx-shadow-math.js, loaded first): read here, not at eval.
    const { CSM, LAMPX, csmPlanner, lampXDriver, bindField } = window.TLXShaders.csmMath;
    const _colorDiscardOn = ctx.tagDiscard !== false;   // A-P2W: create()'s one read of apex26.tlxTagDiscard (#7926)
    // Keyed on the DEVICE, not the memory tier — js/render/glx/shadow.js's rule,
    // for its reasons: GRAPHICS: HIGH on a phone must not 4x the snap-cache
    // redraw cost (terrain + road + the whole city into the map, roughly every
    // 10 m of travel — that redraw frame IS the periodic HIGH-tier stall), and
    // the car/lamp maps are per-FRAME depth passes, a fill cost that is "the
    // HIGH-tier lag, not a memory cap". js/perf/governor.js draws the same line
    // (its crash sentinel gates on isMobile, "NOT just the memory-safe
    // STANDARD tier"). These three keyed on mobileTier instead, so a phone that
    // opted into GRAPHICS: HIGH took a 2048² sun map plus two per-frame depth
    // passes that GLX refuses on EVERY phone — i.e. the config most likely to
    // be jetsam-killed got the allocations GLX withholds from it.
    // ctx.isMobile is the one predicate: GLX.mobileTier === GLX.isMobile
    // (glx-facade.js), so no fallback to the memory-tier key is needed.
    const isMobile = !!ctx.isMobile;
    // Software GL (SwiftShader / llvmpipe / WARP) is fill-bound: a 2048² sun
    // map plus a 1024² car map is ~5 M depth writes per armed frame, and a
    // Monza present on CI's headless-shell spent minutes in the GPU process
    // (measured 2026-08-17: M4/M5/M9 hit the 360 s test budget with the GPU
    // at 387% and a defunct renderer). Keep the three maps ALLOCATED so
    // carShadowState().enabled stays true — only the texel count drops.
    // Real GPUs keep the authored sizes. PCSS blocker skips software GL
    // (tlxForceGL keeps the fixed-R look); desktop WebGL2 uses the R16F
    // color path. SUN_SIZE/BLOCKER_SIZE staying 1:1 here is fine.
    const softwareGL = !!ctx.softwareGL;

    const SUN_SIZE = sunMapSize(ctx);   // 1024² saves 12 MB on every phone (GLX parity)
    const CAR_SIZE = softwareGL ? 256 : (ctx.carSize || 1024);                      // dynamic car-only map (true desktop only)
    const LAMP_SIZE = softwareGL ? 256 : 512;                      // nearest-floodlight spot map (true desktop only)

    const S = {
      SIZE: SUN_SIZE,
      enabled: false,
      lightVP: new Float32Array(16),
      pcssEnabled: false,        // true once the WebGPU blocker map builds (header note)
      colorDiscards: 0,          // A-P2: WebGL2 depth passes whose unread R8 colour store was dropped
      // True only between a Begin that actually opened a pass and its End —
      // casts gate on THIS, not enabled: on a phone the car/lamp maps
      // are never created, so their Begins no-op but game.js still issues the
      // caster draws, which must be silently swallowed (GLX S.depthPassOn).
      depthPassOn: false,
      castCullVP: null,
      carEnabled: false, carLightVP: new Float32Array(16),
      carBoxScale: 1,            // cBox / default-42m — see carShadowBegin (GLX parity)
      carArmed: false,           // set by carShadowBegin, cleared each present()
      carArms: 0,                // lifetime Begin count (debug introspection)
      lampEnabled: false, lampLightVP: new Float32Array(16),
      lampArmed: false,          // set by lampShadowBegin, cleared each present()
      lampIdx: -1,               // frame.lights record index of the mapped lamp
      lampArms: 0,
      lampStaticBuilds: 0,       // L1: static-props map renders (≈ lamp changes)
      lampCarOnly: 0,            // L1: car-only rebuilds served from the copy
    };

    /** Depth target: a compare-mode DepthTexture the lit pass samples.
     * three r187 (#34782, both backends) builds a depth-only target with
     * `count: 0`, so a non-PCSS map carries no colour attachment; on r186 it
     * was an R8 one (1 B/px) whose store discardColor / apexDiscardColor
     * dropped (docs/notes/TLX-SHADOW-DEPTHONLY-R187-2026-10-28.md, #2649). Only the
     * desktop-WebGL2 sun's R32F PCSS copy (hdrColor) is ever read as colour.
     * LinearFilter + LessEqualCompare = hardware 2x2 PCF per tap on ES 3.0,
     * exactly GLX's setup (js/render/glx/shadow.js). */
    function makeDepthTarget(size, name, hdrColor, floatDepth) {
      const depthTexture = new THREE.DepthTexture(size, size);
      // depth32float: the one depth format WebGPU can copyTextureToTexture
      // (depth24plus cannot); WebGL blits depth between identical formats.
      if (floatDepth) depthTexture.type = THREE.FloatType;
      depthTexture.name = name;
      depthTexture.compareFunction = THREE.LessEqualCompare;
      depthTexture.minFilter = THREE.LinearFilter;
      depthTexture.magFilter = THREE.LinearFilter;
      // wrap defaults to ClampToEdge — matches GLX
      // r187 (#34782): depth-only. The REVISION gate keeps an older three (count:0
      // undefined there) on the R8 attachment. PCSS still needs colour.
      if (!hdrColor && +(THREE.REVISION || 0) >= 187) {
        return new THREE.RenderTarget(size, size, { depthTexture, count: 0 });
      }
      const opts = { depthTexture };
      if (hdrColor) {
        // R32F: the blocker reads this copy of the depth, and a half float
        // steps 2^-11 in [0.5,1) — a ~0.28 m PCSS error at a 570 m span.
        opts.type = THREE.FloatType;
        opts.format = THREE.RedFormat;
      } else {
        opts.type = THREE.UnsignedByteType;
        opts.format = THREE.RedFormat;
      }
      const rt = new THREE.RenderTarget(size, size, opts);
      rt.texture.name = name + ".color";
      rt.texture.generateMipmaps = false;
      // A-P2W (vendored patch 17): WebGPU never writes this colour (depthMat.colorWrite) and
      // its blocker reads the depth texture, so the R8 store is never fetched — discard it
      // on every pass. apex26.tlxTagDiscard="0" keeps it (the WebGL2 leg's A-P2 is endPass).
      if (ctx.isWebGPU() && _colorDiscardOn) rt.apexDiscardColor = 1;
      return rt;
    }

    const isWebGPU = ctx.isWebGPU();   // tlx.js's one isWebGPU() (#7926 m2), latched for the system
    // Phones stay on the fixed-R look (GLX mobile compromise). Software GL
    // is fill-bound and never builds the blocker (tlxForceGL path).
    const colorPcss = !isWebGPU && !isMobile && !softwareGL && !!TSL.depth;
    const sunRT = makeDepthTarget(SUN_SIZE, "TLXSunShadow", colorPcss);
    const carRT = isMobile ? null : makeDepthTarget(CAR_SIZE, "TLXCarShadow");
    // LAMP STATIC MAP (TLX-PERF-PLAN L1). Nearly every night lamp rebuild is
    // car-only — the player moved 0.25 m under the same lamp — yet each one
    // re-culled, re-packed, re-uploaded and redrew every static prop. The props
    // now render into lampStaticRT when the LAMP changes; a car-only rebuild
    // copies that depth into lampRT and draws only the cars on top. lampRT stays
    // the sampled map, so no shader, sampler or backend-parity change.
    // AUTO = on, both backends (phones excluded below). three's WebGL
    // copyTextureToTexture saves and restores five UNPACK_* states through
    // WebGLState.getParameter, which calls gl.getParameter only for a key its
    // cache has never held; in Chrome that read is a synchronous GPU-process
    // round trip, and census 289 (real Metal, WebGL2 leg) spent 2 s of spike
    // frames in the first one behind the queued shader links. seedUnpackCache
    // writes the five keys at their GL defaults through WebGLState.pixelStorei
    // (it fills the cache with a write, no read), so no copy ever reads GL; if
    // the seed cannot run, AUTO stays off on WebGL. Only resetState() empties
    // that cache, and nothing calls it (a context restore reloads the page).
    // apex26.tlxLampStatic=0 forces the full rebuild, =1 forces on.
    function seedUnpackCache() {
      try {
        const be = renderer.backend, st = be && be.state, gl = be && be.gl;
        if (!gl || !st || typeof st.pixelStorei !== "function" || !st.parameters) return false;
        const keys = [gl.UNPACK_ROW_LENGTH, gl.UNPACK_IMAGE_HEIGHT, gl.UNPACK_SKIP_PIXELS, gl.UNPACK_SKIP_ROWS, gl.UNPACK_SKIP_IMAGES];
        for (let i = 0; i < keys.length; i++) st.pixelStorei(keys[i], 0);
        return keys.every((k) => st.parameters[k] === 0);
      } catch (_) { return false; }
    }
    // WebGPU float32-filterable. three's WGSL builder counts a FloatType texture unfilterable without it
    // (isUnfilterable) and then declares no comparison sampler for a depth32float map the lit program samples
    // with one: an invalid lit program, on every material. Every copy-backed depth target below needs it on WebGPU.
    const _f32Filt = () => { try { return !!(renderer.hasFeature && renderer.hasFeature("float32-filterable")); } catch (_) { return false; } };
    let { on: lampStaticOn, forced: lampStaticForced } = TLXUtil.parseLampStatic();
    if (isMobile || typeof renderer.copyTextureToTexture !== "function") lampStaticOn = false;
    if (lampStaticOn && !isWebGPU && !seedUnpackCache() && !lampStaticForced) lampStaticOn = false;
    // #9568 m1: no float L1 lamp map (so no static cache) without it; apex26.tlxLampStatic=1 cannot force one.
    if (lampStaticOn && isWebGPU && !_f32Filt()) lampStaticOn = false;
    const lampRT = isMobile ? null : makeDepthTarget(LAMP_SIZE, "TLXLampShadow", false, lampStaticOn);
    const lampStaticRT = lampStaticOn ? makeDepthTarget(LAMP_SIZE, "TLXLampStatic", false, true) : null;
    const _lampStaticVP = new Float32Array(16);
    let _lampStaticValid = false, _lampRendered = false;
    // EXTREME extras (tlx-shadow-math.js csmMath): the far cascades and the extra lamp maps. Built only when tlx.js passes
    // ctx.extras (desktop ULTRA+, not the lite lab) AND GfxQuality turns the feature on; any failure here leaves
    // both lists empty, i.e. today's three maps exactly.
    // ctx.extras: true, or extrasTexFit()'s { csm, lampShadows } (#7804: a feature it says does not fit stays off).
    const _xFeat = (name) => !!ctx.extras && !(typeof ctx.extras === "object" && ctx.extras[name] !== true) && !isMobile && !softwareGL
      && TLXUtil.gfxFeature(name);
    const csmRT = [], lampXRT = [], csmStaticRT = [], lampXStaticRT = [];
    // The copy-backed caches (the cascade car layer, the extra lamps' static props) need the copy L1 needs:
    // copyTextureToTexture between depth32float targets, and on WebGL the seeded UNPACK cache (seedUnpackCache).
    // apex26.tlxCsmCars=0 drops the cascade car layer (the far cascades stay static-only, as before).
    // WebGPU: also float32-filterable (_f32Filt, above the L1 lamp map).
    // APEX shadowUhd (#7919 m6): tsl-lit.js compiles the extra PCF taps only when this is true.
    // A phone, a tier below APEX, or an adapter that cannot filter float32 keeps today's taps. Sun map size is unchanged.
    const shadowUhd = !isMobile && _f32Filt() && TLXUtil.gfxFeature("shadowUhd", { strict: true });
    const _canCopy = () => typeof renderer.copyTextureToTexture === "function" && (isWebGPU ? _f32Filt() : seedUnpackCache());
    let csmCarsOn = false;
    const _disposeAll = (list) => { for (const rt of list) TLXUtil.safeDispose(rt); list.length = 0; };
    if (sunRT && _xFeat("csm")) {
      let carsWanted = true;
      carsWanted = TLXUtil.latchOn("apex26.tlxCsmCars");
      carsWanted = carsWanted && _canCopy();
      try { for (let i = 0; i < CSM.N; i++) csmRT.push(makeDepthTarget(CSM.SIZE, "TLXSunCascade" + (i + 1), false, carsWanted && i < CSM.CARS)); } catch (e) {
        try { Log.warn("gfx", "TLX: cascade targets failed, one sun map —", e); } catch (_) { /* Log absent */ }
        _disposeAll(csmRT);
      }
      if (csmRT.length === CSM.N && carsWanted) {
        try { for (let i = 0; i < CSM.CARS; i++) csmStaticRT.push(makeDepthTarget(CSM.SIZE, "TLXSunCascadeStatic" + (i + 1), false, true)); csmCarsOn = true; } catch (e) {
          try { Log.warn("gfx", "TLX: cascade static cache failed, no far car shadows —", e); } catch (_) { /* Log absent */ }
          _disposeAll(csmStaticRT);
        }
      }
    }
    if (lampRT && _xFeat("lampShadows")) {
      const lxCache = lampStaticOn && _canCopy();
      try { for (let k = 0; k < LAMPX.N; k++) lampXRT.push(makeDepthTarget(LAMP_SIZE, "TLXLampShadowX" + (k + 1), false, lxCache)); } catch (e) {
        try { Log.warn("gfx", "TLX: extra lamp targets failed, one lamp map —", e); } catch (_) { /* Log absent */ }
        _disposeAll(lampXRT);
      }
      if (lampXRT.length === LAMPX.N && lxCache) {
        try { for (let k = 0; k < LAMPX.N; k++) lampXStaticRT.push(makeDepthTarget(LAMP_SIZE, "TLXLampStaticX" + (k + 1), false, true)); } catch (e) {
          try { Log.warn("gfx", "TLX: extra lamp static caches failed, full lamp passes —", e); } catch (_) { /* Log absent */ }
          _disposeAll(lampXStaticRT);
        }
      }
    }
    const _csmStaticVP = csmStaticRT.map(() => new Float32Array(16)), _csmStaticValid = csmStaticRT.map(() => false);
    const _csmPending = csmStaticRT.map(() => ({ half: 0, biasK: 1 }));
    const _lxStaticVP = lampXStaticRT.map(() => new Float32Array(16)), _lxStaticValid = lampXStaticRT.map(() => false);
    const _xRendered = new Set();   // csm / lampX live targets an endPass has rendered (the copy's _lampRendered rule)
    let _csmCarsOpen = false;       // a cascade car-layer pass is open (a throw drops the layer, not the cascades)
    // The debug / lit record (tsl-lit.js reads vp, half, biasK, valid; __apex reads the rest via gfx.shadowX.state()).
    S.csm = { on: csmRT.length === CSM.N, n: csmRT.length, sizes: [SUN_SIZE].concat(csmRT.map(() => CSM.SIZE)),
      vp: csmRT.map(() => new Float32Array(16)), half: csmRT.map(() => 0), biasK: csmRT.map(() => 1), valid: csmRT.map(() => false), fails: 0,
      // the far car layer (cascade 1): static-cache renders, copy + cars passes, copy failures
      carsOn: csmCarsOn, carLayers: csmStaticRT.length, staticBuilds: csmStaticRT.map(() => 0), carPasses: csmStaticRT.map(() => 0), copyFails: 0,
      dither: TLXUtil.parseCsmDither(CSM.DITHER) };   // build-time (tsl-lit.js)
    S.lampX = { on: lampXRT.length === LAMPX.N, n: lampXRT.length, size: LAMP_SIZE, staticOn: lampXStaticRT.length === LAMPX.N,
      slots: lampXRT.map(() => ({ enabled: true, armed: false, idx: -1, arms: 0, builds: 0, lightVP: new Float32Array(16), staticBuilds: 0, carOnly: 0 })) };
    S.enabled = !!sunRT;
    S.carEnabled = !!carRT;
    S.lampEnabled = !!lampRT;
    // #2649 counted oracle: colour attachment bytes of the phone sun map.
    // r187 depth-only: 0 (r186 carried R8 at SUN_SIZE², 1 B/px). PCSS (desktop) keeps R32F.
    S.depthOnly = !!(sunRT && +(THREE.REVISION || 0) >= 187 && !colorPcss);
    S.sunColorBytes = !sunRT ? 0 : S.depthOnly ? 0 : SUN_SIZE * SUN_SIZE * (colorPcss ? 4 : 1);

    // PCSS blocker map (header note): 512² R32F, the MIN over each dest
    // texel's whole k x k source footprint (k = SUN_SIZE / 512: 16 texels at
    // 2048 — the old lo/hi pair read 4 of them and missed thin casters).
    // WebGPU: textureLoad the compare-mode depth texture (no sampler).
    // Desktop WebGL2: textureLoad the R32F color attachment the sun pass
    // writes TSL.depth into. Guarded: any construction failure leaves the
    // fixed-R look.
    // Phones never build it, on EITHER leg: colorPcss above already
    // excludes them, but the WebGPU leg did not — a WebGPU phone
    // (Safari 26, where WebGPU is default-on) took the 512² R32F target,
    // the extra pass and PCSS sampling that GLX withholds from every
    // phone, against the fixed-R phone rule at colorPcss and §2q's
    // accounting (the shadow pass is already 40.4 MB of TLX's phone
    // excess, and jetsam headroom is the phone constraint).
    const BLOCKER_SIZE = SUN_SIZE > 2048 ? 1024 : 512;
    let blockerRT = null, blockerQuad = null;
    if (sunRT && !isMobile && (isWebGPU || colorPcss)) {
      let bmat = null;
      try {
        blockerRT = new THREE.RenderTarget(BLOCKER_SIZE, BLOCKER_SIZE, {
          format: THREE.RedFormat, type: THREE.FloatType,
          depthBuffer: false, generateMipmaps: false,
          minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
        });
        blockerRT.texture.name = "TLXSunBlocker";
        bmat = new THREE.MeshBasicNodeMaterial();
        bmat.fog = false;
        bmat.lights = false;
        bmat.customProgramCacheKey = () => colorPcss ? "tlx-blocker-gl" : "tlx-blocker";
        const k = Math.max(1, (SUN_SIZE / BLOCKER_SIZE) | 0);
        const srcTex = colorPcss ? sunRT.texture : sunRT.depthTexture;
        bmat.colorNode = TSL.Fn(() => {
          const ip = TSL.ivec2(TSL.screenCoordinate.xy).mul(TSL.int(k)).toVar();
          const tap = (x, y) => {
            const raw = TSL.textureLoad(srcTex, ip.add(TSL.ivec2(x, y)), TSL.int(0));
            return colorPcss ? raw.x : raw;
          };
          let d = tap(0, 0);
          for (let y = 0; y < k; y++) for (let x = 0; x < k; x++) if (x || y) d = TSL.min(d, tap(x, y));
          return TSL.vec4(d, 0.0, 0.0, 1.0);
        })();
        blockerQuad = new THREE.QuadMesh(bmat);
        S.pcssEnabled = true;
      } catch (e) {
        try { Log.warn("gfx", "TLX: PCSS blocker setup failed —", e); } catch (_) { /* Log absent */ }
        TLXUtil.safeDispose(blockerRT, bmat);   // as the cascade and lamp catches do (#11341 R3)
        blockerRT = null; blockerQuad = null;
        S.pcssEnabled = false;
      }
    }

    // Depth camera: matrices set verbatim from the game's column-major
    // lightVP (proj×view combined), identity view — same manual-matrix trick
    // as tlx.js's no-track begin() path. coordinateSystem pinned so the
    // renderer's first-render sync never calls updateProjectionMatrix() and
    // clobbers the manual projection.
    const _primeFar = new THREE.Matrix4().makeTranslation(1e6, 1e6, 1e6); let _carPrimed = false; const shadowCam = new THREE.PerspectiveCamera();
    shadowCam.matrixAutoUpdate = false;
    shadowCam.matrixWorldAutoUpdate = false;
    shadowCam.coordinateSystem = renderer.coordinateSystem;
    shadowCam.matrixWorld.identity();
    shadowCam.matrixWorldInverse.identity();

    // Depth-only caster material: constant-black fragment, depth is the
    // payload. DoubleSide == GLX's gl.disable(CULL_FACE) in every shadow pass
    // — back faces land in the map so contact shadows don't peter-pan.
    // NOTE: colorWrite must stay TRUE on WebGL — that backend applies the next
    // render's CLEAR under whatever glColorMask the last draw left, so a
    // colorWrite:false caster ran the main canvas clear fully masked (black
    // sky, geometry unaffected because each lit draw re-enables the mask).
    // A WebGPU clear is an attachment load op no pipeline writeMask touches,
    // so there the unread colour attachment is not written at all.
    const depthMat = new THREE.MeshBasicNodeMaterial();
    depthMat.colorNode = colorPcss ? TSL.vec4(TSL.depth, 0.0, 0.0, 1.0) : TSL.vec3(0.0);
    depthMat.colorWrite = !isWebGPU;
    depthMat.side = THREE.DoubleSide;
    depthMat.fog = false;
    depthMat.lights = false;
    depthMat.customProgramCacheKey = () => "tlx-depth";

    // A-H4 (perf hunt 4) — THE ATTRIBUTE-INSTANCED CASTER. The batch caster was a padded InstancedMesh (past the
    // UBO limit: 1025 x 64 B a batch on WebGPU) with DynamicDrawUsage, because three relays an InstancedMesh's
    // instanceMatrix into the buffer it draws ONCE PER FRAME per render object (Instance.js, the BEFORE_FRAME node
    // update): a Stream caster rewritten between the sun and lamp passes of one frame drew the earlier rows
    // (tlx-hunt4.test.mjs), and only Dynamic re-sent it per render() — the whole padded array, changed or not, on
    // every draw after a pass's first of the frame (~2.1 MB on a WebGPU sun-rebuild frame, hunt 4 G4). It is now a
    // plain Mesh drawing `count` instances from iM0..3 over its OWN instance-rate buffer (tlx.js _aiMesh, the prop
    // batches' path since hunt 3 A2). A geometry attribute is version-checked at EVERY render() that draws it
    // (Geometries.updateForRender), never relayed per frame, so a rewrite before the lamp pass reaches the lamp
    // pass by construction; StreamDrawUsage uploads exactly the rows a cast wrote (the range below) and nothing on
    // a render that wrote none. No UBO pad: the program text names no object (the attributes are read by NAME),
    // so every caster of a vertex layout still shares one depth program, at the batch's real instance count.
    // Depth is identical by construction: the same mat4 x positionLocal as three's instance step (_aiInstance is
    // r186 NodeMaterial.setupPosition's, verbatim in shape — tlx.js's copy), the same identity matrixWorld,
    // material state and colour node. Render objects: one per batch caster, as before. apex26.tlxCasterAttr=0
    // restores the padded Dynamic InstancedMesh exactly (the A/B handle).
    let casterAttr = true;
    casterAttr = TLXUtil.latchOn("apex26.tlxCasterAttr");
    const _aiInstance = TSL.Fn((_, builder) => {
      const iM = TSL.mat4(TSL.attribute("iM0", "vec4"), TSL.attribute("iM1", "vec4"),
        TSL.attribute("iM2", "vec4"), TSL.attribute("iM3", "vec4"));
      TSL.positionLocal.assign(iM.mul(TSL.positionLocal).xyz);
      if (builder.hasGeometryAttribute("normal")) TSL.normalLocal.assign(TSL.transformNormal(TSL.normalLocal, iM));
    }, "void");
    let depthMatAI = null;   // depthMat's twin on the instance step, made with the first attribute caster
    function attrDepthMat() {
      if (depthMatAI) return depthMatAI;
      const m = new THREE.MeshBasicNodeMaterial();
      m.colorNode = depthMat.colorNode;
      m.colorWrite = depthMat.colorWrite;
      m.side = depthMat.side;
      m.fog = false;
      m.lights = false;
      m.customProgramCacheKey = () => "ai-tlx-depth";
      const setup = m.setupPosition;
      m.setupPosition = function (builder) { _aiInstance(); return setup.call(this, builder); };
      return (depthMatAI = m);
    }
    // A plain Mesh whose `instanceMatrix` IS its instance-rate buffer (array, updateRanges, needsUpdate, count:
    // the surface castInstanced and tlx.js's C5 in-place shadow pack already use).
    function attrCaster(geo, n) {
      const ib = new THREE.InstancedInterleavedBuffer(new Float32Array(Math.max(1, n) * 16), 16, 1);
      ib.setUsage(THREE.StreamDrawUsage);
      for (let c = 0; c < 4; c++) geo.setAttribute("iM" + c, new THREE.InterleavedBufferAttribute(ib, 4, c * 4));
      const m = new THREE.Mesh(geo, attrDepthMat());
      m.instanceMatrix = ib; m.count = n;
      return m;
    }
    // Object disposal drops the renderer's retained RenderObject (tlx.js dropWrapper).
    function disposeCaster(m) {
      TLXUtil.releaseObject(m);
    }

    // caster scene + pooled mesh wrappers (the tlx.js draw-list pattern)
    const castScene = new THREE.Scene();
    castScene.matrixWorldAutoUpdate = false;
    // ONE SLOT POOL PER TARGET (sun, car, each lamp), not one shared pool. With
    // one pool, slot i held the sun pass's chunk k, then the car pass's car
    // part, then the lamp pass's — at night the car and lamp passes alternate
    // every frame, so every used slot changed .geometry every pass and three
    // re-ran setGeometry on its RenderObject (attribute rescan, pipeline
    // recheck) each time; each short car pass also parked the whole pool the
    // last sun rebuild had grown. Per target, a slot keeps its caster from one
    // pass of that kind to the next, a pass hides only what the previous pass
    // showed, and parks only the slots it stopped using.
    const pools = new Map();   // target -> { pool, used, prevUsed, kids }
    let cur = null, shown = null;
    let pool = [], used = 0;   // the open pass's pool (aliases cur)
    let target = null;    // the pass's render target while open
    let _passKeepsDepth = false;   // L1: the open pass draws onto copied depth (no clear)
    let _passOpen = null;          // the pool a begun-but-not-ended pass drew into (a throw skipped endPass)
    let _lastPassOk = false;       // endPass's own render succeeded (not the sticky S.enabled)
    // Parked wrappers (index >= used after a pass) point at this instead of
    // their last caster: a hidden Mesh still REFERENCES its geometry, so after
    // a track switch the previous track's chunk geometries would stay alive in
    // every slot the new track did not refill. An attribute-less geometry is never
    // rendered (the wrapper is invisible) and costs nothing.
    const parkedGeo = new THREE.BufferGeometry();
    // THE PASS ROOT (tlx.js R6, applied to castScene). castScene holds every
    // slot of every target's pool plus every keyed batch caster, and three's
    // projectObject visits each child of every renderer.render(castScene) —
    // hidden or not — so the per-frame car pass walked the sun and lamp pools
    // the last rebuilds grew. endPass hands three exactly what the pass cast
    // (pool[0..used) + iCast) and restores the full list after the render, so
    // add/remove, the warms (showAllCasters) and prime() still see everything.
    // apex26.tlxPoolRoot=0 (the R6 knob) renders the full list again.
    const _passRoot = TLXUtil.latchOn("apex26.tlxPoolRoot");

    function cast(mesh /* {__tlx, geo} */, model /* column-major mat4 */) {
      if (!S.depthPassOn || !mesh || !mesh.geo) return;
      let m = pool[used];
      if (!m) {
        m = new THREE.Mesh(mesh.geo, depthMat);
        m.matrixAutoUpdate = false;
        m.frustumCulled = false;
        pool[used] = m;
        castScene.add(m);
      }
      m.geometry = mesh.geo;
      m.__lastGeo = mesh.geo;   // parking swaps m.geometry but three's RenderObject keeps this one until the slot renders again
      if (model) m.matrix.fromArray(model); else m.matrix.identity();
      m.matrixWorld.copy(m.matrix);
      m.visible = true;
      used++;
    }

    // Instanced casters (TrackGraph.batches → createInstancedBatch): ONE
    // InstancedMesh per batch, made the first time the batch is cast and kept
    // until freeInstanced() — never a slot pool. A slot pool hands slot i
    // whichever batch the cull put i-th, and swaps in a bigger InstancedMesh
    // whenever a larger batch lands there. Disposing the smaller one releases
    // its pipeline, three deletes a program whose use count reaches 0,
    // and three keys an instanced node build on the object's uuid — so the next
    // caster needing that shader rebuilt and recompiled it on the main thread,
    // inside the sun rebuild. Measured on TLX/WebGL2 (scratch churn probe, 16
    // rebuilds around montreal): 29 fresh casters, still minting at 84% of the
    // lap, and every rebuild that minted one it had to compile took 2.4–3.9 s
    // against 2–6 ms for the rest. Keyed, each batch mints once per session.
    //
    // AND SIZED PAST THE UNIFORM-BUFFER LIMIT, which is what makes the programs
    // shared. Keying alone halved the builds but not the compiles: three puts a
    // small InstancedMesh's matrices in a uniform block whose NAME is the node's
    // id and whose array length is the count (`uniform NodeBuffer_1585 { mat4
    // buffer1585[7]; }`), so every caster's shader text is unique and each one
    // is its own program — 12 programs for 13 casters on the same probe. Past
    // `16 * 4 * count > getUniformBufferLimit()` three switches to instance-rate
    // vertex attributes and the text no longer names the object, so every prop
    // caster shares one depth program. Cost: 64 B per padded instance, ~64 KB a
    // batch on WebGPU's default 64 KiB limit, and only for batches that have
    // ever entered a shadow box. `count` still limits the draw to the culled set.
    const iByBatch = new Map();   // batch -> InstancedMesh (sized past the UBO limit)
    // The caster draws a SHALLOW CLONE of the batch geometry, so each geometry has exactly ONE InstancedMesh. three
    // frees an instance attribute only through the dispose listener of the geometry whose RenderObject initialised
    // it; two meshes on one geometry stranded the second one's ~64 KB instanceMatrix buffer on every free. The clone
    // shares the vertex/index attributes (no copy) and leaves out the lit pass's `instanceTint` (depth never reads it).
    function casterGeo(src) {
      const g = new THREE.BufferGeometry();
      if (src.index) g.setIndex(src.index);
      // ...nor the lit batch's own instance stream (iM0..3, tlx.js A2): the caster is a real InstancedMesh.
      for (const k in src.attributes) if (k !== "instanceTint" && !/^iM[0-3]$/.test(k)) g.setAttribute(k, src.attributes[k]);
      g.drawRange.start = src.drawRange.start; g.drawRange.count = src.drawRange.count;
      for (let i = 0; i < src.groups.length; i++) g.addGroup(src.groups[i].start, src.groups[i].count, src.groups[i].materialIndex);
      g.userData.casterOf = src;
      return g;
    }
    // #7438: three's geometry dispose deletes the index and EVERY attribute still on the geometry from the backend,
    // and the clone shares the lit batch's — so a regrow freed the live batch's GPU buffers (re-uploaded on its next
    // draw). Detach what the clone does not own (all but attrCaster's iM0..3) first; disposeCaster has already
    // dropped the caster's RenderObjects, so only the geometry's own listener reads the trimmed lists.
    function freeCasterGeo(m) {
      // #7438: detach shared lit-batch buffers before dispose. A throw skips dispose so a
      // half-detached clone cannot free the live batch. The dispose itself is the funnel.
      let g;
      try {
        g = m.geometry;
        if (g.index) g.setIndex(null);
        for (const k of Object.keys(g.attributes)) if (!/^iM[0-3]$/.test(k)) g.deleteAttribute(k);
      } catch (_) { return; }
      TLXUtil.safeDispose(g);   // the clone releases its own instanceMatrix
    }
    const iCast = [];             // this pass's casts, hidden again at the next Begin
    // M-12: phones skip only the shadow caster UBO pad (lit batches keep it).
    const sharedInstCap = (n) => (!casterAttr && isMobile) ? (n | 0) : uboInstCap(renderer, n);
    // Scratch for setMatrixAt — never allocate per cast (was per-instance GC).
    const _castMat = new THREE.Matrix4();
    function castInstanced(batch, count) {
      if (!S.depthPassOn || !batch || !batch.geo) return;
      const culled = count !== undefined;
      const n = culled ? Math.min(count | 0, batch.instances | 0) : (batch.instances | 0);
      if (!(n > 0)) return;
      let m = iByBatch.get(batch);
      if (!m || m.geometry.userData.casterOf !== batch.geo || (!m.isInstancedMesh && m.instanceMatrix.count < (batch.instances | 0))) {
        if (m) { const ix = iCast.indexOf(m); if (ix >= 0) iCast.splice(ix, 1); castScene.remove(m); disposeCaster(m); freeCasterGeo(m); }
        if (casterAttr) {
          // A-H4: a plain Mesh on Stream, sized at the batch, no pad (the note at attrCaster).
          m = attrCaster(casterGeo(batch.geo), Math.max(1, batch.instances | 0));
        } else {
          m = new THREE.InstancedMesh(casterGeo(batch.geo), depthMat, sharedInstCap(batch.instances | 0));
          // DYNAMIC, not Stream (tlx.js A-H1 moved the plain-Mesh batches to Stream): three relays an
          // InstancedMesh's instanceMatrix into its draw buffer once per frame per render object, and a caster
          // is rewritten per cast — a Stream caster redrawn by the same pass after a rewrite keeps the earlier
          // rows (measured, tlx-hunt4.test.mjs). Only Dynamic re-sends it per render(); the price is the whole
          // padded array on every draw after a pass's first of the frame (apex26.tlxCasterAttr=0 only, A-H4).
          m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        }
        m.matrixAutoUpdate = false;
        m.frustumCulled = false;
        // Do not set instanceColor. The lit batch already carries an
        // InstancedBufferAttribute `color` on the shared geometry; a second
        // instance-rate colour slot is what Dawn rejected at slot 5
        // (mcp-probe 2026-08-18). Depth only needs instanceMatrix.
        iByBatch.set(batch, m);
        castScene.add(m);
      }
      const dst = m.instanceMatrix.array;
      // C5: tlx.js cullInstances packs the next shadow cull of this batch
      // straight into this array; when it already did (src === dst), no copy.
      batch._shCasterArr = dst;
      const src = culled && batch.packMatrices ? batch.packMatrices : batch.srcMatrices;
      if (src === dst) { /* packed in place by the shadow cull */ } else if (src && src.length >= n * 16) {
        copyRows16(dst, src, n);
      } else if (batch.imesh && batch.imesh.instanceMatrix) {
        // imesh may be camera-repacked — only safe when visible === instances.
        const isrc = batch.imesh.instanceMatrix.array;
        const copyN = (batch.visible === undefined || batch.visible >= n) ? n
          : (batch.visible | 0);
        copyRows16(dst, isrc, copyN);
      } else if (batch.packMatrices) {
        const psrc = batch.packMatrices;
        for (let i = 0; i < n; i++) {
          _castMat.fromArray(psrc, i * 16);
          if (m.isInstancedMesh) m.setMatrixAt(i, _castMat); else _castMat.toArray(dst, i * 16);   // setMatrixAt's own write
        }
      }
      // Upload only the rows written: the padding above the UBO limit is never
      // drawn, so a full 64 KB write per batch per rebuild would be pure cost.
      // (The setMatrixAt branch never flagged its upload at all before this.)
      const im = m.instanceMatrix;
      // One cached range per attribute, re-pushed (addUpdateRange minted an object per batch per cast).
      const rg = im.__tlxRange || (im.__tlxRange = { start: 0, count: 0 });
      rg.count = n * 16;
      im.updateRanges.length = 0; im.updateRanges.push(rg);
      im.needsUpdate = true;
      m.count = n;
      // These keyed meshes stay at identity. Only their instance rows move.
      m.visible = true;
      iCast.push(m);
    }

    // A geometry the owner released (freeMesh / chunked free): park every slot
    // still pointing at it NOW. Slots are otherwise parked only when their
    // target's next pass runs, and after a track switch that pass cannot run
    // until the next world is built — so every chunk geometry of the old track
    // stayed reachable through a hidden caster exactly across the build peak.
    // Parking alone is not enough for a RELEASED geometry: three's render
    // object for the slot keeps the geometry it last rendered with until the
    // slot renders again, and a parked slot does not. The "dispose" event is
    // what drops that render object (tlx.js dropWrapper has the measurement);
    // the slot stays in the pool and simply builds a fresh one when next cast.
    //
    // NOT WHILE A WARM IS IN FLIGHT (tlx.js dropWrapper has the measurement): compileAsync collects (object, material)
    // pairs up front and awaits them one at a time, so a slot parked here is re-fetched by the warm with its render
    // object gone and its geometry attribute-less. Queue the geometry AND the slots that hold it;
    // flushDropped() disposes those slots on the first present after the warm settles, including a
    // slot the next pass has already retargeted (its render object can still name the freed geometry).
    const dropQ = [];   // { geo, meshes } owed a park. meshes is who held geo when it was queued:
    // a warm can outlive the free, and the next pass retargets the slot before flush, so a
    // later match on m.geometry / __lastGeo misses the render object that still names geo.
    function releaseGeometry(geo) {
      if (!geo) return;
      if (ctx.isWarming && ctx.isWarming()) {
        if (dropQ.some((e) => e.geo === geo)) return;
        const meshes = [];
        for (const pl of pools.values()) {
          for (let i = 0; i < pl.pool.length; i++) {
            const m = pl.pool[i];
            if (m.geometry === geo || (m.geometry === parkedGeo && m.__lastGeo === geo)) meshes.push(m);
          }
        }
        dropQ.push({ geo, meshes });
        return;
      }
      for (const pl of pools.values()) {
        for (let i = 0; i < pl.pool.length; i++) {
          const m = pl.pool[i];
          if (m.geometry !== geo && !(m.geometry === parkedGeo && m.__lastGeo === geo)) continue;   // a PARKED slot's RenderObject still holds __lastGeo (#2693); a re-used slot is left alone
          m.visible = false; m.geometry = parkedGeo; m.__lastGeo = null;
          TLXUtil.dropRenderObject(m);   // no render object yet
        }
      }
    }
    function flushDropped() {
      if (!dropQ.length || (ctx.isWarming && ctx.isWarming())) return;
      const q = dropQ.splice(0);
      for (let i = 0; i < q.length; i++) {
        const e = q[i], meshes = e.meshes;
        // The slot may already be drawing another circuit. Dispose drops the render
        // object that still names the freed geometry; leave a live replacement in place
        // so the next cast rebuilds only that slot's render object.
        if (meshes) for (let k = 0; k < meshes.length; k++) {
          const m = meshes[k];
          if (!m) continue;
          const live = m.geometry !== e.geo && m.geometry !== parkedGeo;
          if (!live) { m.visible = false; m.geometry = parkedGeo; m.__lastGeo = null; }
          TLXUtil.dropRenderObject(m);   // no render object yet
        }
        releaseGeometry(e.geo);
      }
    }
    function parkCasterForGeo(m, geo) {
      if (!m || !geo) return;
      const live = m.geometry !== geo && m.geometry !== parkedGeo && m.__lastGeo !== geo;
      if (live) {
        TLXUtil.dropRenderObject(m);   // stale render object only
        return;
      }
      m.visible = false; m.geometry = parkedGeo; m.__lastGeo = null;
      TLXUtil.dropRenderObject(m);   // no render object yet
    }
    function purgeCastersForGeos(freedGeos) {
      if (!freedGeos || !freedGeos.size) return;
      for (const pl of pools.values()) {
        for (let j = 0; j < pl.pool.length; j++) {
          const m = pl.pool[j];
          if (!m) continue;
          const g = m.geometry, lg = m.__lastGeo;
          if (freedGeos.has(g)) parkCasterForGeo(m, g);
          else if (lg && freedGeos.has(lg)) parkCasterForGeo(m, lg);
        }
      }
      // #12699 R2: batch casters (iCast / iByBatch) hold a casterGeo() clone, never a freed lit geometry, and are
      // released through freeInstanced; castScene's other meshes are the pools walked above.
      if (_probePrev) {
        for (const m of _probePrev.meshes) {
          if (!m || !m.isMesh) continue;
          const g = m.geometry;
          if (g && freedGeos.has(g)) disposeCaster(m);
        }
      }
    }
    function flushOwnershipDropped(freedGeos) {
      if (!dropQ.length || !freedGeos || !freedGeos.size) return;
      for (let qi = dropQ.length - 1; qi >= 0; qi--) {
        const e = dropQ[qi];
        if (!freedGeos.has(e.geo)) continue;
        dropQ.splice(qi, 1);
        const meshes = e.meshes;
        if (meshes) for (let k = 0; k < meshes.length; k++) {
          const m = meshes[k];
          if (!m) continue;
          const live = m.geometry !== e.geo && m.geometry !== parkedGeo;
          if (!live) { m.visible = false; m.geometry = parkedGeo; m.__lastGeo = null; }
          TLXUtil.dropRenderObject(m);   // no render object yet
        }
        for (const pl of pools.values()) {
          for (let j = 0; j < pl.pool.length; j++) {
            const m = pl.pool[j];
            if (m.geometry !== e.geo && !(m.geometry === parkedGeo && m.__lastGeo === e.geo)) continue;
            m.visible = false; m.geometry = parkedGeo; m.__lastGeo = null;
            TLXUtil.dropRenderObject(m);   // no render object yet
          }
        }
      }
    }

    // The batch is gone (track switch): its caster goes with it, so a hidden
    // mesh never pins a freed geometry alive (the parkedGeo rule, per batch).
    function freeInstanced(batch) {
      if (batch) batch._shCasterArr = null;   // C5: never pack into a freed caster
      const m = batch && iByBatch.get(batch);
      if (!m) return;
      iByBatch.delete(batch);
      const ix = iCast.indexOf(m);
      if (ix >= 0) iCast.splice(ix, 1);
      castScene.remove(m);
      disposeCaster(m);
      freeCasterGeo(m);
    }

    // three WebGPU rasterises z in [0,1] and adds no remap of its own, so a GL
    // lightVP (z in [-1,1]) clipped every caster nearer than mid-depth and
    // stored raw z where the lit shaders compare 0.5z+0.5. Fold the same Z01
    // tlx.js applies to the main camera into the depth camera only (row 2 :=
    // 0.5*row2 + 0.5*row3); `dst` stays the GL matrix the shaders project with.
    const _lvpZ01 = new Float32Array(16);
    function beginPass(rt, lightVP, dst) {
      dst.set(lightVP);
      if (isWebGPU) {
        _lvpZ01.set(lightVP);
        for (let c = 0; c < 4; c++) _lvpZ01[c * 4 + 2] = 0.5 * lightVP[c * 4 + 2] + 0.5 * lightVP[c * 4 + 3];
      }
      shadowCam.projectionMatrix.fromArray(isWebGPU ? _lvpZ01 : lightVP);
      shadowCam.projectionMatrixInverse.copy(shadowCam.projectionMatrix).invert();
      target = rt;
      cur = pools.get(rt);
      if (!cur) { cur = { pool: [], used: 0, prevUsed: 0, kids: [] }; pools.set(rt, cur); }
      // Another target's casters are still visible from its pass: hide them,
      // and park them (the parkedGeo rule — a target that never runs again,
      // e.g. a lamp slot after a track switch, must not pin old geometry).
      // Parking is free on the next pass: three compares a mesh's geometry
      // against the one its RenderObject last RENDERED with, and a parked,
      // hidden slot never renders, so cast() restoring the same caster is no
      // setGeometry at all.
      if (shown && shown !== cur) {
        for (let i = 0; i < shown.prevUsed; i++) { shown.pool[i].visible = false; shown.pool[i].geometry = parkedGeo; }
      }
      // A pass that threw before endPass left its casters visible and unrecorded
      // in prevUsed: hide and park that whole pool, or they draw into this target.
      if (_passOpen) {
        const op = _passOpen.pool;
        for (let i = 0; i < op.length; i++) { op[i].visible = false; op[i].geometry = parkedGeo; }
        _passOpen.prevUsed = 0;
      }
      _passOpen = cur;
      // Only lampCarsBegin (after this call) may keep depth; a flag left set by
      // a thrown car-only pass must not skip the next target's clear.
      _passKeepsDepth = false;
      pool = cur.pool; used = 0;
      // Only this pass's instanced casts may draw: hide the previous pass's.
      for (let i = 0; i < iCast.length; i++) iCast[i].visible = false;
      iCast.length = 0;
      S.depthPassOn = true;
    }

    let _invColor0 = null;
    function discardColor(rt) {
      const be = renderer.backend, gl = be && be.gl, st = be && be.state;
      if (rt.textures && rt.textures.length === 0) return false;   // depth-only (r187): no colour to drop
      if (!gl || typeof gl.invalidateFramebuffer !== "function" || !st || !st.currentBoundFramebuffers) return false;
      const d = be.get(rt), fb = st.currentBoundFramebuffers[gl.DRAW_FRAMEBUFFER];
      if (!fb || !d || !d.framebuffers || Object.values(d.framebuffers).indexOf(fb) < 0) return false;
      gl.invalidateFramebuffer(gl.DRAW_FRAMEBUFFER, _invColor0 || (_invColor0 = [gl.COLOR_ATTACHMENT0]));
      return true;
    }
    function endPass(rt) {
      S.depthPassOn = false;
      // Only the pass this End's Begin opened: after a throw between Begin and
      // End the pool is left open, and a LATER End of another kind (a phone's
      // carShadowEnd after a failed sun cast — its Begin was a no-op) would
      // otherwise render that half-filled pool into the sun map.
      if (!target || _passOpen !== cur || (rt !== undefined && rt !== target)) return;
      const wasSun = target === sunRT;
      // Park only what this target used last time and not now; slots past
      // prevUsed were parked when they went out of use.
      for (let i = used; i < cur.prevUsed; i++) { pool[i].visible = false; pool[i].geometry = parkedGeo; }
      cur.prevUsed = used; cur.used = used; shown = cur;
      const prev = renderer.getRenderTarget();
      const keepDepth = _passKeepsDepth, autoClear0 = renderer.autoClear;
      // three's render() bumps _callDepth with no try/finally: a throw would leave it raised and later renders re-keyed as nested.
      const depth0 = renderer._callDepth;
      _passKeepsDepth = false; _passOpen = null; _lastPassOk = false;
      try {
        renderer.setRenderTarget(target);
        // autoClear: depth cleared per pass, like GLX's clear(DEPTH_BUFFER_BIT) —
        // except a car-only lamp pass, which draws onto the copied static depth.
        if (keepDepth) renderer.autoClear = false;
        const all = castScene.children, kids = cur.kids;   // one list per target: a small pass must not shrink a big one's (#15221)
        if (_passRoot) {
          let k = 0;
          for (let i = 0; i < used; i++) kids[k++] = pool[i];
          for (let i = 0; i < iCast.length; i++) kids[k++] = iCast[i];
          kids.length = k;   // exact: three walks every entry
          castScene.children = kids;
        }
        try { renderer.render(castScene, shadowCam); } finally {
          if (depth0 !== undefined) renderer._callDepth = depth0;
          castScene.children = all;
          kids.fill(null);   // release loaned casters even if this is the track's last pass; length = 0 would regrow it every pass
        }
        // A-P2: only the PCSS blocker ever reads a map's colour (the sun map's, colorPcss); every
        // other R8 attachment is written for the pass and fetched by nothing. WebGL2: drop its store
        // while the FBO three just rendered into is still bound. WebGPU never writes it (colorWrite).
        if (!(wasSun && colorPcss) && discardColor(target)) S.colorDiscards++;
        if (target === lampRT) _lampRendered = true;
        else if (csmRT.indexOf(target) >= 0 || lampXRT.indexOf(target) >= 0) _xRendered.add(target);
        _lastPassOk = true;
      } catch (e) {
        // Depth TSL compile must not escape into tick() (full-screen overlay).
        try { Log.warn("gfx", "TLX: shadow pass failed —", e); } catch (_) { /* Log absent */ }
        // Disable only the pass that failed: S.enabled is the SUN flag (the sun map,
        // god-rays), and a car/lamp throw must not freeze it.
        if (target === carRT) S.carEnabled = false;
        // The lamp STATIC cache is an optimisation: its failure drops the cache (the full lamp pass
        // takes over), never the lamp shadow for the session (#5699 row 13).
        else if (target === lampStaticRT) { lampStaticOn = false; _lampStaticValid = false; }
        else if (target === lampRT) S.lampEnabled = false;
        // EXTREME extras fail alone: the cascades all go (the near map stays), an extra lamp slot goes by itself.
        // Their caches are optimisations: a static-cache or car-layer failure drops only that cache.
        else if (csmStaticRT.indexOf(target) >= 0 || (_csmCarsOpen && csmRT.indexOf(target) >= 0)) csmCarsOff();
        else if (lampXStaticRT.indexOf(target) >= 0) lampXStaticOff();
        else if (csmRT.indexOf(target) >= 0) { S.csm.on = false; S.csm.fails++; for (let i = 0; i < S.csm.valid.length; i++) S.csm.valid[i] = false; }
        else if (lampXRT.indexOf(target) >= 0) { const sl = S.lampX.slots[lampXRT.indexOf(target)]; sl.enabled = false; sl.armed = false; }
        else S.enabled = false;
        S.depthPassOn = false;
      } finally { renderer.autoClear = autoClear0; }
      // Blocker refresh rides the SUN pass only (GLX shadowEnd): the snap
      // cache means once per ~10 m of travel, never per frame. Own guard —
      // a blocker compile/render failure drops to the fixed-R look without
      // taking the just-rendered sun map down with it.
      if (wasSun && S.enabled && S.pcssEnabled && blockerQuad) {
        try {
          renderer.setRenderTarget(blockerRT);
          blockerQuad.render(renderer);
        } catch (e) {
          try { Log.warn("gfx", "TLX: PCSS blocker pass failed —", e); } catch (_) { /* Log absent */ }
          if (depth0 !== undefined) renderer._callDepth = depth0;
          S.pcssEnabled = false;
        }
      }
      try { renderer.setRenderTarget(prev); } catch (_) { /* target already unbound */ }
      target = null;
    }

    (function prime() {
      shadowCam.projectionMatrix.identity();
      shadowCam.projectionMatrixInverse.identity();
      const prev = renderer.getRenderTarget();
      const rts = [sunRT, carRT, lampRT].concat(csmRT, lampXRT, csmStaticRT, lampXStaticRT);
      for (let i = 0; i < rts.length; i++) {
        if (!rts[i]) continue;
        renderer.setRenderTarget(rts[i]);
        renderer.render(castScene, shadowCam);
      }
      renderer.setRenderTarget(prev);
    })();

    // The seam members (game.js call order: Begin -> cast* -> End).
    function shadowBegin(lightVP) {
      if (!S.enabled) return;
      // The SUN pass owns the whole shadow box, so a castCullVP still up is a
      // leftover from the car or lamp pass — and tlx.js resolves
      // `castCullVP || lightVP` for every chunked and instanced caster, so a
      // stale one culls the sun's map to a ±42 m car box. The Ends clear it on
      // the normal path and on their early returns (see the note at
      // lampShadowEnd); what they cannot cover is a THROW out of a caster draw
      // between Begin and End. Same one-line guard as GLX's shadow.js — this is
      // the DEFAULT backend, so it needs it at least as much.
      S.castCullVP = null;
      beginPass(sunRT, lightVP, S.lightVP);
    }

    function carShadowBegin(lightVP, boxScale) {
      if (!S.carEnabled) return;      // phone: no-op, casts swallowed via depthPassOn
      beginPass(carRT, lightVP, S.carLightVP);
      // Chunked / instanced casters cull against castCullVP || lightVP (tlx.js
      // castShadowChunked, shadowCullVP): without this a chunked caster in the
      // car pass culled against the SUN's ortho while rendering into the car
      // map (GLX shadow.js carShadowBegin parity).
      S.castCullVP = S.carLightVP;
      // GLX parity: SHADOW DISTANCE widens the car box, and the depth bias
      // must scale with the box/texel ratio or the widened map self-shadows
      // (glx/shadow.js carShadowBegin, glsl-lit.js uCarBiasScale).
      S.carBoxScale = boxScale || 1;
      S.carArmed = true;
      S.carArms++;
    }

    function lampShadowBegin(lightVP, lightIdx) {
      if (!S.lampEnabled) return;
      S.lampIdx = lightIdx | 0;
      beginPass(lampRT, lightVP, S.lampLightVP);
      S.castCullVP = S.lampLightVP;   // chunked casters cull to the lamp cone
      S.lampArmed = true;
      S.lampArms++;
    }

    function lampShadowEnd() {
      S.castCullVP = null;
      endPass(lampRT);
    }

    // L1: the static half. Called on a LAMP change, before the lamp map, which
    // lampCarsBegin then builds as this depth plus the cars (shadow-pass.js).
    function lampStaticBegin(lightVP) {
      if (!lampStaticRT || !lampStaticOn) return false;
      _lampStaticValid = false;
      beginPass(lampStaticRT, lightVP, _lampStaticVP);
      S.castCullVP = _lampStaticVP;   // props cull to the lamp cone, as in the full pass
      return true;
    }
    function lampStaticEnd() {
      S.castCullVP = null;
      endPass(lampStaticRT);
      // The static render's OWN result: S.enabled is sticky, so one earlier
      // sun/car failure would otherwise disable L1 for the rest of the session.
      _lampStaticValid = _lastPassOk;
      if (_lampStaticValid) S.lampStaticBuilds++;
    }
    // L1: a car-only rebuild. false = no valid static map (or lampRT never
    // rendered, so its GPU texture may not exist yet) — the caller runs the full
    // pass instead. The copy happens here, before the cars draw.
    function lampCarsBegin(lightVP, lightIdx) {
      if (!S.lampEnabled || !lampStaticRT || !lampStaticOn || !_lampStaticValid || !_lampRendered) return false;
      // The static props were drawn under _lampStaticVP: any other VP (a radius /
      // cone knob rebuilt the set in place) needs the full pass + static refresh.
      for (let i = 0; i < 16; i++) if (Math.fround(lightVP[i]) !== _lampStaticVP[i]) return false;
      try {
        renderer.copyTextureToTexture(lampStaticRT.depthTexture, lampRT.depthTexture);
      } catch (e) {
        try { Log.warn("gfx", "TLX: lamp static depth copy failed — full lamp passes from now on", e); } catch (_) { /* Log absent */ }
        _lampStaticValid = false; lampStaticOn = false;
        return false;
      }
      lampShadowBegin(lightVP, lightIdx);
      _passKeepsDepth = true;
      S.lampCarOnly++;
      return true;
    }

    function carShadowEnd() {
      S.castCullVP = null;   // before endPass's early return — a latched car VP would cull the SUN pass to the car box
      endPass(carRT);
    }

    /** Armed flags: set by the Begins above each frame game.js runs the pass,
     * cleared AFTER the main render (tlx.js present()) — GLX clears them in
     * the post-chain present. The lit uniforms latch the armed state at
     * begin(), so clearing post-render never races the frame that armed. */
    function clearArmed() {
      S.carArmed = false;
      S.lampArmed = false;
      for (let k = 0; k < S.lampX.slots.length; k++) S.lampX.slots[k].armed = false;
    }

    try { Log.info("gfx", "TLX shadow init"); } catch (_) { /* harness */ }
    // KEEP: "the pass did not run this frame, and the map is still good."
    // clearArmed() runs every frame, which is right when game.js STOPS a pass
    // and wrong when it merely skips one for CADENCE (the car pass halves at
    // low speed; the lamp pass is snap-cached to a 12 m eye cell). Only the
    // producer knows which. TLX primes its three targets at init, so unlike
    // GLX and WGX an unwritten map here reads fully LIT rather than fully
    // shadowed — but the arms > 0 guard is kept anyway so all three backends
    // answer this call identically.
    function carShadowKeep() {
      if (!S.carEnabled || S.carArms <= 0) return false;
      S.carArmed = true;
      return true;
    }
    // The caller's snap key is the map's CONTENT — the lamp's world position
    // plus a quantised key over the cars cast into it (js/game.js) — so a keep
    // here means "same lamp, same cars, and the props are a function of the
    // lamp alone". The index is re-stated rather than remembered because
    // frame.lights is re-sorted every frame; it names THIS frame's slot for the
    // lamp the caller has already proved is the same one.
    function lampShadowKeep(lightIdx) {
      if (!S.lampEnabled || S.lampArms <= 0 || !(lightIdx >= 0)) return false;
      S.lampIdx = lightIdx | 0;
      S.lampArmed = true;
      return true;
    }

    // EXTREME extras: the seam shadow-pass.js drives through gfx.shadowX (null when neither feature is on).
    function csmBegin(i, vp, half, biasK) {
      const rt = csmRT[i];
      if (!S.csm.on || !rt) return false;
      S.csm.valid[i] = false;   // being redrawn: the lit pass must not trust the old VP with the new depth
      S.castCullVP = null;
      beginPass(rt, vp, S.csm.vp[i]);
      S.castCullVP = S.csm.vp[i];   // chunked / instanced casters cull to THIS cascade
      S.csm.half[i] = half; S.csm.biasK[i] = biasK;
      _lastPassOk = false;
      return true;
    }
    function csmEnd(i) {
      S.castCullVP = null;
      endPass(csmRT[i]);
      S.csm.valid[i] = !!(_lastPassOk && S.csm.on);
      return S.csm.valid[i];
    }
    function lampXBegin(k, vp, idx) {
      const sl = S.lampX.slots[k];
      if (!S.lampX.on || !sl || !sl.enabled) return false;
      sl.idx = idx | 0;
      S.castCullVP = null;
      beginPass(lampXRT[k], vp, sl.lightVP);
      S.castCullVP = sl.lightVP;
      sl.armed = true; sl.arms++;
      _lastPassOk = false;
      return true;
    }
    function lampXEnd(k) {
      S.castCullVP = null;
      endPass(lampXRT[k]);
      const sl = S.lampX.slots[k];
      if (sl && _lastPassOk) sl.builds++;
    }
    function lampXKeep(k, idx) {
      const sl = S.lampX.slots[k];
      if (!S.lampX.on || !sl || !sl.enabled || sl.arms <= 0 || !(idx >= 0)) return false;
      sl.idx = idx | 0; sl.armed = true;
      return true;
    }
    const _vpEq = (a, b) => { for (let i = 0; i < 16; i++) if (Math.fround(a[i]) !== b[i]) return false; return true; };
    // The cascade CAR LAYER (csmPlanner's car hooks). Any failure drops the layer for the session; the cascade it
    // sat on is invalidated and rebuilt as today's static-only map on its next due frame.
    function csmCarsOff() {
      if (!csmCarsOn) return;
      csmCarsOn = false; S.csm.carsOn = false; _csmCarsOpen = false; S.castCullVP = null;
      for (let i = 0; i < _csmStaticValid.length; i++) {
        _csmStaticValid[i] = false; S.csm.valid[i] = false;
        if (_csmPlan) _csmPlan.dirty(i);
      }
    }
    function csmStaticBegin(i, vp, half, biasK) {
      const rt = csmStaticRT[i];
      if (!csmCarsOn || !S.csm.on || !rt) return false;
      _csmStaticValid[i] = false;
      S.castCullVP = null;
      beginPass(rt, vp, _csmStaticVP[i]);
      S.castCullVP = _csmStaticVP[i];   // the props cull to this cascade, as in the direct pass
      _csmPending[i].half = half; _csmPending[i].biasK = biasK;
      _lastPassOk = false;
      return true;
    }
    function csmStaticEnd(i) {
      S.castCullVP = null;
      endPass(csmStaticRT[i]);
      _csmStaticValid[i] = !!(_lastPassOk && csmCarsOn && S.csm.on);
      if (_csmStaticValid[i]) S.csm.staticBuilds[i]++;
      return _csmStaticValid[i];
    }
    // fresh = right after its static render (the VP may be new); otherwise a car-only refresh, which needs the live
    // map to hold exactly the static map's VP. false: no copy ran, the caller takes the direct pass.
    // #12699 R1: a live target no endPass has rendered takes no copy (the _lampRendered rule). An empty pass (clear
    // only, no casters) renders it once, so the first build's static props are not cast a second time directly.
    function primeX(rt, vp, dst) {
      if (_xRendered.has(rt)) return true;
      S.castCullVP = null;
      beginPass(rt, vp, dst);
      endPass(rt);
      return _xRendered.has(rt);
    }
    function csmCarsBegin(i, fresh) {
      const rt = csmRT[i], srt = csmStaticRT[i];
      if (!csmCarsOn || !S.csm.on || !rt || !srt || !_csmStaticValid[i]) return false;
      if (!(fresh ? primeX(rt, _csmStaticVP[i], S.csm.vp[i]) : _xRendered.has(rt))) return false;
      if (!fresh && !(S.csm.valid[i] && _vpEq(_csmStaticVP[i], S.csm.vp[i]))) return false;
      try {
        renderer.copyTextureToTexture(srt.depthTexture, rt.depthTexture);
      } catch (e) {
        try { Log.warn("gfx", "TLX: cascade static depth copy failed, no far car shadows —", e); } catch (_) { /* Log absent */ }
        S.csm.copyFails++;
        csmCarsOff();
        return false;
      }
      S.castCullVP = null;
      S.csm.valid[i] = false;
      beginPass(rt, _csmStaticVP[i], S.csm.vp[i]);
      S.castCullVP = S.csm.vp[i];
      S.csm.half[i] = _csmPending[i].half; S.csm.biasK[i] = _csmPending[i].biasK;
      _passKeepsDepth = true;
      _csmCarsOpen = true;
      _lastPassOk = false;
      return true;
    }
    function csmCarsEnd(i) {
      S.castCullVP = null;
      endPass(csmRT[i]);
      _csmCarsOpen = false;
      S.csm.valid[i] = !!(_lastPassOk && S.csm.on);
      if (S.csm.valid[i]) S.csm.carPasses[i]++;
      return S.csm.valid[i];
    }
    // The extra lamps' STATIC-PROPS cache (lampXDriver's split hooks; L1's lampStaticBegin / lampCarsBegin per slot).
    function lampXStaticOff() {
      for (let k = 0; k < _lxStaticValid.length; k++) _lxStaticValid[k] = false;
      S.lampX.staticOn = false;
    }
    function lampXStaticBegin(k, vp) {
      const rt = lampXStaticRT[k], sl = S.lampX.slots[k];
      if (!S.lampX.staticOn || !lampStaticOn || !rt || !S.lampX.on || !sl || !sl.enabled) return false;
      _lxStaticValid[k] = false;
      S.castCullVP = null;
      beginPass(rt, vp, _lxStaticVP[k]);
      S.castCullVP = _lxStaticVP[k];
      _lastPassOk = false;
      return true;
    }
    function lampXStaticEnd(k) {
      S.castCullVP = null;
      endPass(lampXStaticRT[k]);
      _lxStaticValid[k] = !!(_lastPassOk && S.lampX.staticOn);
      if (_lxStaticValid[k]) S.lampX.slots[k].staticBuilds++;
      return _lxStaticValid[k];
    }
    function lampXCarsBegin(k, vp, idx) {
      const rt = lampXRT[k], srt = lampXStaticRT[k], sl = S.lampX.slots[k];
      if (!S.lampX.staticOn || !rt || !srt || !_lxStaticValid[k] || !sl || !sl.enabled) return false;
      if (!_vpEq(vp, _lxStaticVP[k])) return false;   // the props were drawn under another VP
      if (!primeX(rt, vp, sl.lightVP)) return false;
      try {
        renderer.copyTextureToTexture(srt.depthTexture, rt.depthTexture);
      } catch (e) {
        try { Log.warn("gfx", "TLX: extra lamp static depth copy failed, full lamp passes —", e); } catch (_) { /* Log absent */ }
        lampXStaticOff();
        return false;
      }
      if (!lampXBegin(k, vp, idx)) return false;
      _passKeepsDepth = true;
      sl.carOnly++;
      return true;
    }
    const _csmPlan = S.csm.on ? csmPlanner({
      M4: null, size0: SUN_SIZE, begin: csmBegin, end: csmEnd,
      invalidate() { for (let i = 0; i < S.csm.valid.length; i++) S.csm.valid[i] = false; for (let i = 0; i < _csmStaticValid.length; i++) _csmStaticValid[i] = false; },
      carsOn: (i) => csmCarsOn && i < csmStaticRT.length,
      staticBegin: csmStaticBegin, staticEnd: csmStaticEnd, carsBegin: csmCarsBegin, carsEnd: csmCarsEnd,
      carsFail(i, e) { try { Log.warn("gfx", "TLX: far car casts failed, no far car shadows —", e); } catch (_) { /* Log absent */ } csmCarsOff(); },
    }) : null;
    const _lampDrv = S.lampX.on ? lampXDriver(Object.assign({ n: LAMPX.N, M4: null, begin: lampXBegin, end: lampXEnd, keep: lampXKeep },
      S.lampX.staticOn ? { staticBegin: lampXStaticBegin, staticEnd: lampXStaticEnd, carsBegin: lampXCarsBegin } : null)) : null;
    // Null when neither extra is on: shadow-pass.js and tsl-lit.js then take today's paths, byte for byte.
    const X = (_csmPlan || _lampDrv) ? {
      get csmOn() { return !!(_csmPlan && S.csm.on); },
      get lampOn() { return !!(_lampDrv && S.lampX.on); },
      csmN: csmRT.length, csmSize: CSM.SIZE, csmFade: CSM.FADE,
      csmTex: csmRT.map((rt) => rt.depthTexture),
      // build-time constants for tsl-lit.js (the band dither)
      csmDither: S.csm.dither, csmDitherCell: CSM.DITHER_CELL,
      lampN: lampXRT.length, lampSize: LAMP_SIZE,
      lampTex: lampXRT.map((rt) => rt.depthTexture),
      csmPass(inp) {
        if (!_csmPlan || !S.csm.on) return 0;
        try { return _csmPlan.pass(bindField(inp, false)); } catch (e) {
          // A planner / cast throw must not take the race down: the cascades go, the near map stays.
          try { Log.warn("gfx", "TLX: cascade pass failed, cascades off —", e); } catch (_) { /* Log absent */ }
          S.csm.on = false; S.csm.fails++; S.depthPassOn = false; S.castCullVP = null; _csmCarsOpen = false;
          for (let i = 0; i < S.csm.valid.length; i++) S.csm.valid[i] = false;
          return 0;
        }
      },
      lampPass(inp) {
        if (!_lampDrv || !S.lampX.on) return 0;
        try { return _lampDrv.pass(bindField(inp, true)); } catch (e) {
          try { Log.warn("gfx", "TLX: extra lamp pass failed, one lamp map —", e); } catch (_) { /* Log absent */ }
          S.lampX.on = false; S.depthPassOn = false; S.castCullVP = null;
          for (const sl of S.lampX.slots) sl.armed = false;
          return 0;
        }
      },
      // #14243 m2: GfxHi's tier gate skipped csmPass this frame. The planner's reset clears every key and (invalidate)
      // every valid flag, so tsl-lit / tlx-post read the cascades as absent and the first pass back rebuilds them.
      csmSkip() {
        if (!_csmPlan) return;
        let any = false;
        for (let i = 0; i < S.csm.valid.length; i++) if (S.csm.valid[i]) any = true;
        for (let i = 0; i < _csmStaticValid.length; i++) if (_csmStaticValid[i]) any = true;
        if (any) _csmPlan.reset();
      },
      reset() { if (_csmPlan) _csmPlan.reset(); if (_lampDrv) _lampDrv.reset(); },
      // A/B writers for the two kill switches (both read at build: reload after). gfx.shadowX.setCsmCars(false).
      setCsmCars(on) { try { localStorage.setItem("apex26.tlxCsmCars", on ? "1" : "0"); } catch (_) { /* no storage */ } return !!on; },
      setCsmDither(on) { try { localStorage.setItem("apex26.tlxCsmDither", on ? "1" : "0"); } catch (_) { /* no storage */ } return !!on; },
      state() {
        return {
          csm: { on: S.csm.on, n: S.csm.n, sizes: S.csm.sizes.slice(), half: S.csm.half.slice(), biasK: S.csm.biasK.slice(),
            valid: S.csm.valid.slice(), fails: S.csm.fails,
            builds: _csmPlan ? _csmPlan.state.builds.slice() : [], deferred: _csmPlan ? _csmPlan.state.deferred.slice() : [],
            halves: _csmPlan ? _csmPlan.state.halves.slice() : [],
            // far car layer: carBuilds = car-only refreshes, carCasts = cars in the last layer pass, cached = static
            // renders into the cache (planner); staticBuilds / carPasses = the same, counted by the targets
            carsOn: S.csm.carsOn, carLayers: S.csm.carLayers, dither: S.csm.dither, copyFails: S.csm.copyFails,
            staticBuilds: S.csm.staticBuilds.slice(), carPasses: S.csm.carPasses.slice(),
            carBuilds: _csmPlan ? _csmPlan.state.carBuilds.slice() : [], carDeferred: _csmPlan ? _csmPlan.state.carDeferred.slice() : [],
            carCasts: _csmPlan ? _csmPlan.state.carCasts.slice() : [], cached: _csmPlan ? _csmPlan.state.cached.slice() : [] },
          lampX: { on: S.lampX.on, n: S.lampX.n, size: S.lampX.size, staticOn: S.lampX.staticOn,
            slots: S.lampX.slots.map((s) => ({ enabled: s.enabled, armed: s.armed, idx: s.idx, arms: s.arms, builds: s.builds,
              staticBuilds: s.staticBuilds, carOnly: s.carOnly })),
            pick: _lampDrv ? Array.from(_lampDrv.state.pick) : [] },
        };
      },
    } : null;

    // Every caster that holds real geometry, shown for a warm (compile or draw); hideCasters undoes it.
    function showAllCasters() {
      const shown = [];
      for (const pl of pools.values()) {
        for (const m of pl.pool) if (m.geometry !== parkedGeo && !m.visible) { m.visible = true; shown.push([m, -1]); }
      }
      for (const m of iByBatch.values()) {
        if (!m.visible || !(m.count > 0)) { shown.push([m, m.count]); m.visible = true; if (!(m.count > 0)) m.count = 1; }
      }
      return shown;
    }
    function hideCasters(shown) { for (const [m, count] of shown) { m.visible = false; if (count >= 0) m.count = count; } }

    // A·W14 — PROBE CASTERS. The warm compiles only casters that exist when it runs, and at night there are none:
    // no sun pass, and the lamp and car pools fill only once the car is near a lamp. So every night (and the first
    // rain) race built its tlx-depth pipelines synchronously at the first lamp pass, mid-race (lavapipe: 3 at
    // night, 2 in rain, every key equal to one the day race had compiled). Each probe is a 3-vertex geometry
    // with a SOURCE layout's attribute formats (item size, array type, normalisation, interleaving: what the
    // vertex-buffer layout keys on), drawn with depthMat, one per winding sign (the pipeline keys frontFace on the
    // determinant). A FRESH set every warm: three releases a pipeline when its last render object goes (a
    // race's casters and its targets do at every switch), and a probe kept from the last warm is a render object
    // compileAsync does not rebuild, so night after day still built two lamp pipelines mid-race. The set joins
    // castScene only for the warm's compiles, then stays alive (out of every pass) until the NEXT warm has
    // compiled its own: retire the old meshes AND geometries while the new ones still hold the pipelines.
    // Geometry disposal alone frees attributes but leaves three's RenderObjects strongly rooted.
    // Tiny geometries of their own, so a freed track never takes them down.
    let _probePrev = null;   // { meshes, geos } of the last successful warm
    function layoutSig(geo) {
      const a = geo.attributes, out = [];
      for (const k of Object.keys(a).sort()) {
        const v = a[k];
        if (!v) continue;
        const arr = v.isInterleavedBufferAttribute ? v.data.array : v.array;
        out.push(k + ":" + v.itemSize + ":" + (arr && arr.constructor.name) + ":" + !!v.normalized
          + (v.isInterleavedBufferAttribute ? ":i" + v.data.stride + "@" + v.offset : ""));
      }
      if (geo.index) out.push("index:" + geo.index.array.constructor.name);
      return out.join(",");
    }
    function probeGeometry(src) {
      const g = new THREE.BufferGeometry(), ibs = new Map();
      for (const k of Object.keys(src.attributes)) {
        const v = src.attributes[k];
        if (!v) continue;
        if (v.isInterleavedBufferAttribute) {
          let ib = ibs.get(v.data);
          if (!ib) { ib = new THREE.InterleavedBuffer(new v.data.array.constructor(v.data.stride * 3), v.data.stride); ibs.set(v.data, ib); }
          g.setAttribute(k, new THREE.InterleavedBufferAttribute(ib, v.itemSize, v.offset, v.normalized));
        } else {
          g.setAttribute(k, new THREE.BufferAttribute(new v.array.constructor(v.itemSize * 3), v.itemSize, v.normalized));
        }
      }
      // An indexed source keys its pipeline on the index too (the render cache key ends `,index`): match it.
      if (src.index) g.setIndex(new THREE.BufferAttribute(new src.index.array.constructor([0, 1, 2]), 1));
      return g;
    }
    function probeCasters(sources, into) {
      const meshes = into ? into.meshes : [], geos = into ? into.geos : [], seen = new Set();
      if (!sources) return into || { meshes, geos };
      for (const src of sources) {
        if (!src || !src.attributes || !src.attributes.position || src.attributes.iM0) continue;   // instanced casters: their own material
        const sig = layoutSig(src);
        if (seen.has(sig)) continue;
        seen.add(sig);
        const g = probeGeometry(src);
        geos.push(g);
        for (const sx of [1, -1]) {
          const m = new THREE.Mesh(g, depthMat);
          m.matrixAutoUpdate = false; m.matrixWorldAutoUpdate = false; m.frustumCulled = false;
          m.matrix.makeScale(sx, 1, 1); m.matrixWorld.copy(m.matrix);
          meshes.push(m);
        }
      }
      return into || { meshes, geos };
    }

    return {
      S,
      // WARM THE CASTER PROGRAMS DURING THE LIGHTS. castScene is its own Scene,
      // so tlx.js's compileAsync(scene) never sees it; the first sun pass of a
      // race built 9 programs on the main thread (gpu-census 203/205). Called
      // from startProgramWarm after the scene and post warms, when castScene
      // already holds the grid's casters (sunPass runs before present()).
      // sources (A·W14): geometries whose vertex layouts the casters will have (tlx.js passes the scene's lit
      // meshes'); each gets a pair of probe casters for this warm (probeCasters above).
      async warm(sources) {
        const prev = renderer.getRenderTarget();
        // compileAsync skips INVISIBLE objects (three's _projectObject returns on
        // visible === false), and beginPass hides the previous pass's pool and
        // every instanced caster — so warm() compiled only the last pass's
        // casters. Show every caster that holds real geometry for the compile,
        // then restore. Pipelines key on material + layout + target, so one
        // visible caster per layout is what each target needs.
        let compiled = false; const hold = { shown: undefined, probes: { meshes: [], geos: [] } };
        try {
          const shown = showAllCasters(); hold.shown = shown;
          const probes = probeCasters(sources, hold.probes); hold.probes = probes;
          for (const m of probes.meshes) { m.visible = true; castScene.add(m); }
          // Lamp maps (depth32float with L1) and the car map key their own WebGPU pipelines, so warming only the sun's left the
          // first night lamp / car pass compiling mid-race. A WebGL2 program keys only on the colour attachments (#13704).
          const glKey = isWebGPU ? null : (rt) => (rt.textures || []).map((t) => t.format + "/" + t.type).join(), seenRT = new Set();
          for (const rt of [sunRT, lampRT, lampStaticRT, carRT].concat(csmRT, lampXRT, csmStaticRT, lampXStaticRT)) {   // + EXTREME extras
            const k = rt && (glKey ? glKey(rt) : rt);
            if (!rt || seenRT.has(k)) continue;
            seenRT.add(k); renderer.setRenderTarget(rt); await renderer.compileAsync(castScene, shadowCam);
          }
          if (blockerQuad && blockerRT) { renderer.setRenderTarget(blockerRT); await renderer.compileAsync(blockerQuad, blockerQuad.camera); }
          compiled = true;
        } finally {
          const probes = hold.probes, shown = hold.shown; if (probes && probes.meshes) for (const m of probes.meshes) { castScene.remove(m); m.visible = false; }
          // A failed partial compile must not evict the last valid pipeline holders.
          const retired = compiled ? _probePrev : probes;
          if (retired && retired.meshes) {
            for (const m of retired.meshes) disposeCaster(m);
            for (const g of retired.geos) TLXUtil.safeDispose(g);   // device dying
          }
          if (compiled && probes) { _probePrev = probes; S.probeLayouts = probes.geos.length; }
          if (shown) hideCasters(shown);
          try { renderer.setRenderTarget(prev); } catch (_) { /* already unbound */ }
        }
      },
      // A-W1 DRAW WARM (tlx.js startProgramWarm's last stage): every caster
      // DRAWN once per distinct depth-target configuration, into a 1x1 scratch
      // target built by makeDepthTarget with the live target's formats — the
      // pipeline keys and three's render context (count:format:type:samples:
      // depth:stencil) are the live ones', so the driver's first-draw work
      // lands here. Never the live maps: the sun map is snap-cached across
      // frames, so even one texel drawn into it would show. Returns the number
      // of configurations drawn.
      drawWarm() {
        const prev = renderer.getRenderTarget(), shown = showAllCasters(), seen = new Set();
        let n = 0;
        try {
          for (const rt of [sunRT, carRT, lampRT, lampStaticRT].concat(csmRT, lampXRT, csmStaticRT, lampXStaticRT)) {
            if (!rt) continue;
            const hdr = !!(rt.texture && rt.texture.type === THREE.FloatType), fd = !!(rt.depthTexture && rt.depthTexture.type === THREE.FloatType);
            const key = hdr + "|" + fd;
            if (seen.has(key)) continue;
            seen.add(key);
            const tmp = makeDepthTarget(1, "TLXWarmCast", hdr, fd);
            try { renderer.setRenderTarget(tmp); renderer.render(castScene, shadowCam); n++; }
            finally { tmp.dispose(); }
          }
        } finally {
          hideCasters(shown);
          try { renderer.setRenderTarget(prev); } catch (_) { /* already unbound */ }
        }
        return n;
      }, primeCarCasters(meshes) { /* #6485: one draw of each shared car caster on every car-map slot, off-frustum; autoClear stays off so the live map the lit pass samples is not wiped. */ if (_carPrimed) return 1; if (!carRT || !S.carEnabled || _passOpen || !meshes || !meshes.length) return 0; const uniq = [], seen = new Set(); for (let i = 0; i < meshes.length; i++) { const g = meshes[i] && meshes[i].geo; if (!g || seen.has(g)) continue; seen.add(g); uniq.push(meshes[i]); } if (!uniq.length) return 0; const slots = meshes.length; let pl = pools.get(carRT); if (!pl) { pl = { pool: [], used: 0, prevUsed: 0 }; pools.set(carRT, pl); } const slotPool = pl.pool, all = castScene.children, kids = []; const prevT = renderer.getRenderTarget(), auto0 = renderer.autoClear, depth0 = renderer._callDepth; let draws = 0; try { for (let u = 0; u < uniq.length; u++) { const geo = uniq[u].geo; kids.length = 0; for (let i = 0; i < slots; i++) { let m = slotPool[i]; if (!m) { m = new THREE.Mesh(geo, depthMat); m.matrixAutoUpdate = false; m.frustumCulled = false; slotPool[i] = m; all.push(m); } m.geometry = geo; m.__lastGeo = geo; m.matrix.copy(_primeFar); m.matrixWorld.copy(_primeFar); m.visible = true; kids.push(m); } castScene.children = kids; renderer.autoClear = false; renderer.setRenderTarget(carRT); renderer.render(castScene, shadowCam); draws += slots; } } catch (e) { try { Log.warn("gfx", "TLX: car caster prime failed", e); } catch (_) { /* Log is optional */ } draws = 0; } finally { castScene.children = all; for (let i = 0; i < slotPool.length; i++) if (slotPool[i]) { slotPool[i].visible = false; slotPool[i].geometry = parkedGeo; } /* #11884 B2: park like endPass; __lastGeo stays so releaseGeometry still finds the render object (#2693) */ if (depth0 !== undefined) renderer._callDepth = depth0; renderer.autoClear = auto0; try { renderer.setRenderTarget(prevT); } catch (_) { /* already unbound */ } if (draws) { pl.prevUsed = Math.max(pl.prevUsed | 0, slots); _carPrimed = true; } } return draws; },
      carShadowKeep, lampShadowKeep,
      sunSize: SUN_SIZE,
      // EXPORTED FOR THE SAME REASON sunSize IS: tsl-lit's PCF taps are offsets
      // in UV space, so they have to be derived from the map that is actually
      // allocated. The sun map has always done that (U.shadowTexel =
      // 1 / SHD.sunSize); the car and lamp maps shrink to 256² under software
      // GL while staying ENABLED (unlike the mobile path, which nulls them),
      // and their taps were hardcoded to the desktop 1024/512 — so on a
      // software-GL context the filter collapsed to a fraction of a texel and
      // both shadows went hard and aliased while the sun's stayed soft.
      carSize: CAR_SIZE,
      lampSize: LAMP_SIZE,
      sunTex: sunRT ? sunRT.depthTexture : null,
      carTex: carRT ? carRT.depthTexture : null,
      lampTex: lampRT ? lampRT.depthTexture : null,
      // Blocker map for tsl-lit's penumbra search (WebGPU + desktop WebGL2).
      // Presence gates the SHADER branch at build; S.pcssEnabled gates the
      // UNIFORM at runtime so a later blocker failure degrades live.
      blockerTex: blockerRT ? blockerRT.texture : null,
      blockerSize: BLOCKER_SIZE,
      shadowUhd,
      shadowBegin,
      castShadow: cast,
      castInstanced,
      freeInstanced,
      releaseGeometry,
      flushDropped,
      flushOwnershipDropped,
      purgeCastersForGeos,
      castShadowChunked: cast,
      get firstStaticCascade() {
        return !!(S.depthPassOn && target && (target === csmStaticRT[0] || (target === csmRT[0] && !_csmCarsOpen)));
      },
      shadowEnd: () => endPass(sunRT),
      carShadowEnd,
      lampShadowEnd,
      carShadowBegin,
      lampShadowBegin,
      lampStaticBegin, lampStaticEnd, lampCarsBegin,
      get lampStaticOn() { return !!(lampStaticRT && lampStaticOn); },
      clearArmed,
      x: X,   // EXTREME extras (csm / lampShadows), or null
    };
  }

  // frame.lights slot -> track-set index. lampShadowIdx is a frame slot (lampShadowKeep);
  // the idx tex stores track ids. Positions are copied verbatim. -1: tail, miss, or no set.
  function lampTrackIndex(allLights, frameLights, frameSlot, tailStart) {
    if (!(frameSlot >= 0) || !allLights || !frameLights) return -1;
    if ((tailStart | 0) > 0 && frameSlot >= (tailStart | 0)) return -1;
    const o = frameSlot * 15;
    if (o + 2 >= frameLights.length) return -1;
    const x = frameLights[o], y = frameLights[o + 1], z = frameLights[o + 2];
    for (let p = 0; p < allLights.length; p += 15)
      if (allLights[p] === x && allLights[p + 1] === y && allLights[p + 2] === z) return (p / 15) | 0;
    return -1;
  }
  // Local slot of a track id in one chunk's index list (the fixed slot table). -1 if absent.
  function chunkSlotFor(list, trackIdx) {
    if (!(trackIdx >= 0) || !list) return -1;
    for (let j = 0; j < list.length; j++) if ((list[j] | 0) === trackIdx) return j;
    return -1;
  }

  window.TLXShaders = Object.assign(window.TLXShaders || {}, { shadowSys, uboInstCap, sunMapSize, extrasTexFit, LIT_TEX, lampTrackIndex, chunkSlotFor });
})();
