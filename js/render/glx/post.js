/*
 * Apex 26 — GLX post-processing subsystem (split out of js/render/glx/glx.js).
 * Owns the whole post chain: the HDR scene + MSAA targets, bright pass,
 * mip-chain bloom, SSAO, volumetric god rays, the composite (tone-map +
 * grade + SSR + flare + vignette), FXAA resolve, optional SGSR1 spatial
 * upscale (flag OFF by default — UPSCALING-2026-09 §6), and the procedural
 * lens-dirt texture. Wired through the GLXCore ctx: glx.js calls GLXPost.init(core)
 * inside GLX.init() and delegates present() here.
 * Must load before js/render/glx/glx.js (glx.js calls GLXPost.init at init time).
 */
"use strict";

const GLXPost = (function () {

  // The one uniform1f cache. The lit and sky passes pass their own cache in;
  // the post chain closes over _compUf. A falsy location returns without
  // writing the cache; an equal value skips the upload.
  function uf1(gl, loc, cache, key, v) {
    if (!loc) return;
    if (cache[key] !== v) { gl.uniform1f(loc, v); cache[key] = v; }
  }
  // int twin, for the sampler UNIT bindings and uLampShadowIdx: seven
  // uniform1i calls ran on every begin() — twice a game frame with the probe
  // live — to re-state unit numbers that change only on relink. The cache is
  // _litUf, cleared with it, so a relink re-uploads.
  function ufI(gl, loc, cache, key, v) {
    if (!loc) return;
    if (cache[key] !== v) { gl.uniform1i(loc, v); cache[key] = v; }
  }
  // mat4 twin of uf1, for uModel: 103.2 uploads a frame against 50.3 distinct
  // values (docs/PERF-FINDINGS.md 2h),
  // because drawChunked calls litMaterial once per chunk RUN and every run of
  // one mesh shares that mesh's model matrix.
  //
  // It COPIES the sixteen floats rather than retaining the caller's array, and
  // that is load-bearing: callers hand in scratch matrices they mutate in place
  // between draws (game.js's _wheelWorld/_ringWorld, DebrisWorld's _mat), so a
  // retained reference would compare a value against itself and skip a real
  // change. Sixteen float compares to save a GL call is the right trade; the
  // measured 50.3 is what a COPYING cache achieves, not an idealised one.
  function ufM4(gl, loc, cache, key, m) {
    if (!loc) return;
    let p = cache[key];
    if (p) {
      let same = true;
      for (let i = 0; i < 16; i++) if (p[i] !== m[i]) { same = false; break; }
      if (same) return;
    } else p = cache[key] = new Float32Array(16);
    for (let i = 0; i < 16; i++) p[i] = m[i];
    gl.uniformMatrix4fv(loc, false, m);
  }

  // vec3 twin of uf1. MEASURED on the current tree (vegas night, full field):
  // uniform3fv runs 32.4 times a frame and 22.8
  // of those re-send a value the program already holds — 70.2% collapsible, the
  // most concentrated redundancy left in the frame after uModel and uNumLights.
  // The cause is the same one those two had: begin() runs several times per game
  // frame (six env-cube faces, the shadow pass, the main camera) and the SUN,
  // AMBIENT, FOG and SKY terms are frame-global, identical in every one of them.
  //
  // It COPIES the three floats for the same load-bearing reason ufM4 does:
  // callers hand in scratch arrays they mutate in place between begins
  // (_ambScratchG / _ambScratchS above), so a retained reference would compare a
  // value against itself and skip a real change.
  // THE STORE IS A PLAIN ARRAY, NOT A Float32Array, and that is the whole
  // difference between a cache and a cost. Written first with Float32Array(3)
  // — the obvious mirror of ufM4 — it skipped NOTHING: measured 17.5 calls a
  // frame, 0 skips. A Float32Array ROUNDS on store, so the comparison was a
  // float32 against the float64 the caller passed and could not match:
  //     cached = 0.11999999731779099   incoming = 0.12
  // ufM4 gets away with Float32Array only because M4 hands it Float32Array
  // matrices already; these vec3s are plain JS number arrays off `frame`.
  // A cache that never hits is worse than none — it pays the branch and the
  // allocation to change nothing — so this one keeps the caller's precision.
  function uf3(gl, loc, cache, key, v) {
    if (!loc) return;
    const p = cache[key];
    if (p !== undefined && p[0] === v[0] && p[1] === v[1] && p[2] === v[2]) return;
    // Copy, never retain: callers pass scratch arrays they mutate in place
    // (_ambScratchG / _ambScratchS), so a retained reference would compare a
    // value against itself and skip a real change — ufM4's reason, unchanged.
    if (p === undefined) cache[key] = [v[0], v[1], v[2]];
    else { p[0] = v[0]; p[1] = v[1]; p[2] = v[2]; }
    gl.uniform3fv(loc, v);
  }
  // vec4 twin of uf3 — pit lane/box change once per session; begin() runs up
  // to ~8× a game frame (env faces + main), so uncached uniform4f re-stated
  // them every begin.
  function uf4(gl, loc, cache, key, a, b, c, d) {
    if (!loc) return;
    const p = cache[key];
    if (p !== undefined && p[0] === a && p[1] === b && p[2] === c && p[3] === d) return;
    if (p === undefined) cache[key] = [a, b, c, d];
    else { p[0] = a; p[1] = b; p[2] = c; p[3] = d; }
    gl.uniform4f(loc, a, b, c, d);
  }
  // vec2 twin — bake origin/size/atlas are session-stable but begin() re-enters
  // for env faces; without a cache they re-upload every begin.
  function uf2(gl, loc, cache, key, a, b) {
    if (!loc) return;
    const p = cache[key];
    if (p !== undefined && p[0] === a && p[1] === b) return;
    if (p === undefined) cache[key] = [a, b];
    else { p[0] = a; p[1] = b; }
    gl.uniform2f(loc, a, b);
  }

  function init(core) {
    const gl = core.gl;
    const { useProg, bindVAO, setBlend, setDepthMask, setCull, link, locs, beginLinks, resolveLinks } = core;
    const IS_MOBILE = core.IS_MOBILE;
    const { POST_VS, BRIGHT_FS, BLUR_FS, DOWN_FS, UP_FS, SSAO_FS, GODRAY_FS, SSR_FS,
            COMPOSITE_FS, FXAA_FS, SGSR_FS, MIRROR_FS, DECAL_VS, MIRROR_GLASS_FS } = GLXShaders;
    const F = core.frame;

    let ssaoProg = null, ssaoU = null, ssaoFBO = null, ssaoTex = null;
    let ssaoBlurFBO = null, ssaoBlurTex = null, whiteTex = null, blackTex = null, dirtTex = null;
    let godrayProg = null, godrayU = null, godrayFBO = null, godrayTex = null;
    let godrayBlurFBO = null, godrayBlurTex = null;
    let godrayW = 0, godrayH = 0;
    // F3 (#3115): half-res SSR target + program (WGX parity). COMPOSITE samples uSsr.
    let ssrProg = null, ssrU = null, ssrFBO = null, ssrTex = null;
    let ssrW = 0, ssrH = 0;
    let _grLite = true;   // see the godray blur loop in present()
    try { _grLite = localStorage.getItem("apex26.grLite") !== "0"; } catch (_) { /* no storage: on */ }
    let ssaoW = 0, ssaoH = 0;   // SSAO runs at half res (upscaled in composite)
    let fxaaProg = null, fxaaU = null, ldrFBO = null, ldrTex = null;   // FXAA pass + its LDR input
    // Spatial upscale (SGSR1): FXAA writes here at render size when upscaling
    // to present size; otherwise FXAA writes the default framebuffer.
    let sgsrProg = null, sgsrU = null, aaFBO = null, aaTex = null;
    let sgsrTried = false;
    let targetW = 0, targetH = 0, aaW = 0, aaH = 0;
    // #3311 phone orientation cover: GPU targets allocate at max(w,h)² so an
    // equal-pixel transpose only updates logical size + uUVScale (no hitch).
    let allocW = 0, allocH = 0;
    let coverMode = false;   // true when targets are a mobile max(w,h)² cover (#3311)
    let _uvScaleX = 1, _uvScaleY = 1;
    const _uvLocs = new Map();

    // Post-processing state. postEnabled stays false (and rendering goes straight
    // to the default framebuffer, exactly as before) if any target/program setup
    // fails, so the game always renders.
    let postEnabled = false;
    let brightProg = null, brightU = null;
    let blurProg = null, blurU = null;
    let downProg = null, downU = null, upProg = null, upU = null;
    let compProg = null, compU = null;
    let sceneFBO = null, sceneTex = null, sceneDepth = null;
    let colorType = null;        // HALF_FLOAT if renderable, else UNSIGNED_BYTE
    let r11Ok = false;           // R11F_G11F_B10F renderable: EXT_color_buffer_float only (half_float does not cover it)
    // Mip-chain bloom: progressive downsample levels (half res, /4, /8, …), then
    // additive tent upsample back to level 0 — wide multi-octave glow.
    const BLOOM_DIV = 2;         // level 0 at half resolution
    const BLOOM_LEVELS_MAX = 5;
    let bloomLv = [];            // [{fbo, tex, w, h}] — rebuilt on resize
    // MSAA scene target: the geometry passes render into multisampled renderbuffers,
    // resolved (blitFramebuffer) into sceneTex/sceneDepth before post — real edge AA
    // on the HDR path, with FXAA left to clean up what the resolve misses.
    let msaaSamples = 0;         // 0/1 = off (render straight into sceneFBO)
    let msFBO = null, msColorRB = null, msDepthRB = null;

    // God-ray lamp-selection scratch (present() only) — no per-frame allocation.
    // Sized for GR_MAX_LIGHTS = 6 (shaders/post.js GODRAY_FS). These are handed
    // straight to uniform3fv/1fv/2fv, so they must not exceed the declared array
    // length — WebGL2 rejects an over-long upload rather than truncating it.
    const _grPos = new Float32Array(18), _grCol = new Float32Array(18),
          _grRad = new Float32Array(6), _grDir = new Float32Array(18),
          _grCone = new Float32Array(12), _grVolW = new Float32Array(6), _grSel = [];
    const _sunUV = [-2, -2];
    const _sunScr = { visible: false, ndcx: -5, ndcy: -5, flare: 0, shaft: 0 };   // PostCommon.sunScreen scratch
    const _ONE3 = [1, 1, 1];
    const _NEGZ = [0, 0, -1];
    const _SKY_HI = [0.05, 0.06, 0.09];
    const _SKY_LO = [0.02, 0.025, 0.05];
    // Tuner-knob upload cache (PERF-FINDINGS §3). Composite grade scalars do
    // not change mid-frame; skip equal re-uploads. Per-frame values (sunUV,
    // flare, exposure, grainTime, haze) still go up every present().
    const _compUf = Object.create(null);
    // What the LAST present actually did — the pass flags and the buffer a
    // soft-present readback would read. Surfaced through GLX.softPresentState()
    // so a two-capture spec can prove both captures came off the same chain:
    // image-grade "shadows" on the Metal runner attached a crisp, bloomless
    // baseline and a soft, bloomed changed frame (run 3497), and nothing in
    // its diag could say which pass was on for which capture.
    let _lastPath = null;
    const uf1 = (loc, key, v) => GLXPost.uf1(gl, loc, _compUf, key, v);
    // vec3/vec4 composite uploads go through the shared caches above (one array
    // per key, no per-call key-string building — #10308). uf3 takes a
    // vector, so the scalar callers fill this scratch; GLXPost.uf3 copies it.
    const _s3 = [0, 0, 0];
    function uf3(loc, key, x, y, z) {
      _s3[0] = x; _s3[1] = y; _s3[2] = z;
      GLXPost.uf3(gl, loc, _compUf, key, _s3);
    }
    const uf4 = (loc, key, a, b, c, d) => GLXPost.uf4(gl, loc, _compUf, key, a, b, c, d);
    // Partial select nearest-K over _grSel — PostCommon.keepNearest (one copy for
    // GLX / WGX / TLX; swap-not-overwrite eviction).
    const _grKeepNearest = (total, k) => PostCommon.keepNearest(_grSel, total, k);

    // POST_VS uUVScale — must be set on every use (WebGL defaults unset to 0).
    function usePost(prog, exactSize = false) {
      useProg(prog);
      let loc = _uvLocs.get(prog);
      if (loc === undefined) {
        loc = prog ? gl.getUniformLocation(prog, "uUVScale") : null;
        _uvLocs.set(prog, loc);
      }
      if (loc) gl.uniform2f(loc, exactSize ? 1 : _uvScaleX, exactSize ? 1 : _uvScaleY);
    }
    function setCoverScale(logicalW, logicalH) {
      _uvScaleX = allocW > 0 ? (logicalW / allocW) : 1;
      _uvScaleY = allocH > 0 ? (logicalH / allocH) : 1;
    }

    // SGSR links only once spatial upscaling is requested (it ships off). A
    // request known at boot joins setup()'s batch (core.spatialRequested); a
    // later settings toggle opens its own beginLinks/resolveLinks window, so no
    // GLX link reads LINK_STATUS outside a window (#13706).
    function ensureSpatial() {
      if (sgsrProg || sgsrTried) return !!sgsrProg;
      if (beginLinks) beginLinks();
      linkSpatial();
      return locateSpatial(resolveLinks ? resolveLinks() : null);
    }
    function linkSpatial() {
      sgsrTried = true;
      try { sgsrProg = link(POST_VS, SGSR_FS); } catch (_) { sgsrProg = null; }
    }
    function locateSpatial(bad) {
      if (sgsrProg && bad && bad.has(sgsrProg)) sgsrProg = null;   // resolveLinks already released it
      sgsrU = null;
      try { if (sgsrProg) sgsrU = locs(sgsrProg, ["uTex", "uViewport"]); } catch (_) { sgsrProg = null; }
      return !!sgsrProg;
    }

    // Build the post-processing programs + pick a colour format. Returns true if
    // the whole chain is usable; on any failure the caller leaves post disabled.
    function setup() {
      // RGBA16F is the ideal HDR target (preserves sun/specular > 1 for bloom);
      // fall back to 8-bit if float colour buffers aren't renderable.
      const ext = gl.getExtension("EXT_color_buffer_float")
        || gl.getExtension("EXT_color_buffer_half_float");
      colorType = ext ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE;
      // A device exposing only EXT_color_buffer_half_float (some WebKit/ANGLE builds)
      // renders RGBA16F but NOT R11F_G11F_B10F: bloom level 0 came back incomplete,
      // post switched itself off and the frame went untonemapped. TLX gates the same
      // way (tlx-post.js); the slim format now waits for the float extension.
      r11Ok = !!gl.getExtension("EXT_color_buffer_float");

      // One parallel batch, like the core programs (glx.js beginLinks): read
      // straight after each link, these eight compiled in strict series.
      if (beginLinks) beginLinks();
      brightProg = link(POST_VS, BRIGHT_FS);
      blurProg = link(POST_VS, BLUR_FS);
      downProg = link(POST_VS, DOWN_FS);
      upProg = link(POST_VS, UP_FS);
      compProg = link(POST_VS, COMPOSITE_FS);
      ssaoProg = link(POST_VS, SSAO_FS);
      godrayProg = link(POST_VS, GODRAY_FS);
      ssrProg = SSR_FS ? link(POST_VS, SSR_FS) : null;
      fxaaProg = link(POST_VS, FXAA_FS);
      // The rear-view mirror composite and the cockpit's live glass linked lazily
      // on their first mirror frame, mid-race, each a synchronous status read
      // (a full compile stall on WebKit). They join this batch now (#13706).
      mirProg = link(POST_VS, MIRROR_FS);
      glassProg = link(DECAL_VS, MIRROR_GLASS_FS);
      const wantSgsr = !!(core.spatialRequested && core.spatialRequested());
      if (wantSgsr) linkSpatial();
      const bad = resolveLinks ? resolveLinks() : null, ok = (p) => (p && !(bad && bad.has(p)) ? p : null);
      brightProg = ok(brightProg); blurProg = ok(blurProg); downProg = ok(downProg); upProg = ok(upProg);
      compProg = ok(compProg); ssaoProg = ok(ssaoProg); godrayProg = ok(godrayProg);
      ssrProg = ok(ssrProg); fxaaProg = ok(fxaaProg);
      mirProg = ok(mirProg); glassProg = ok(glassProg);
      if (wantSgsr) locateSpatial(bad);
      if (fxaaProg) fxaaU = locs(fxaaProg, ["uTex", "uTexel"]);
      if (mirProg) {
        mirU = locs(mirProg, ["uTex", "uHdr", "uExposure", "uWhitePoint", "uAcesA", "uAcesB", "uAcesC", "uAcesD", "uAcesE", "uFlip",
          "uGradeShadow", "uGradeHi", "uGradeStr", "uContrast", "uVibrance", "uSaturation", "uTint", "uBlackLift", "uGrainTime",
          "uTone0", "uTone1", "uLift", "uGamma", "uGain", "uHdrGradeOn"]);
      } else { mirDead = true; Log.warn("gfx", "GLX mirror program failed — mirror off"); }
      if (glassProg) glassU = locs(glassProg, ["uModel", "uViewProj", "uTex"]);
      else { glassFailed = true; Log.warn("gfx", "GLX mirror glass program failed — fallback glass"); }
      if (!brightProg || !blurProg || !compProg || !downProg || !upProg) {
        // Post stays off: the batched mirror, glass and SGSR programs would never draw.
        for (const p of [mirProg, glassProg, sgsrProg]) if (p) gl.deleteProgram(p);
        mirProg = glassProg = sgsrProg = null; mirU = glassU = sgsrU = null;
        mirDead = glassFailed = true;
        return false;
      }
      for (const k in _compUf) delete _compUf[k];
      brightU = locs(brightProg, ["uScene", "uThreshold", "uExposure"]);
      blurU = locs(blurProg, ["uTex", "uDir"]);
      downU = locs(downProg, ["uTex", "uTexel", "uKaris"]);
      upU = locs(upProg, ["uTex", "uTexel", "uSpread"]);
      // MSAA: pick the sample count the HDR colour format actually supports (many
      // mobile GPUs render RGBA16F but not multisampled RGBA16F — query, don't assume).
      try {
        const fmt = colorType === gl.HALF_FLOAT ? gl.RGBA16F : gl.RGBA8;
        const cs = gl.getInternalformatParameter(gl.RENDERBUFFER, fmt, gl.SAMPLES);
        const ds = gl.getInternalformatParameter(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, gl.SAMPLES);
        const cMax = cs && cs.length ? cs[0] : 0;
        const dMax = ds && ds.length ? ds[0] : 0;
        // Desktop: 4× on GRAPHICS: ULTRA and up (apex26.gfxPreset); 2× on HIGH and
        // below when the format supports it — halves MSAA fill vs the old
        // always-4 path while FXAA still cleans specular shimmer.
        // Mobile: no MSAA — two extra full-res multisampled surfaces
        // (~20-30 MB) against a tight jetsam budget; FXAA alone carries the AA.
        // IS_MOBILE, not the memory tier: GRAPHICS: HIGH must not hand phones 2×.
        msaaSamples = IS_MOBILE ? 0 : Math.min(4, cMax, dMax);
        if (!IS_MOBILE) {
          // THE SIGNAL WAS MOBILE-ONLY. `apex26.gfxHigh` is written by
          // GfxQuality.syncBootTier(), whose first line is `if (!_isMobile) return
          // false` — so on a DESKTOP the key is never written, this read never saw
          // "0", and the cap below never applied: every desktop preset shipped 4x,
          // which is exactly what this block exists to stop. The preset itself is
          // `apex26.gfxPreset` (GfxQuality's store key) on every device; ULTRA keeps
          // 4x, everything below caps. Unset = the desktop default HIGH, which caps.
          // GameStore JSON-encodes every value it stores, so the key holds
          // "\"ultra\"" with the quotes — a bare === "ultra" never matched and
          // (for one deploy, 0a31155) every desktop that had ever touched the
          // preset button got the cap, ULTRA included. Decode first; a raw
          // string (a probe's --ls, or an older writer) still compares.
          let _ultra = false;
          try {
            let _p = localStorage.getItem("apex26.gfxPreset");
            try { _p = JSON.parse(_p); } catch (_) { /* not JSON: compare the raw string */ }
            _ultra = _p === "ultra" || _p === "extreme" || (_p == null && localStorage.getItem("apex26.gfxHigh") === "1");
            if (typeof GfxQuality !== "undefined" && GfxQuality.option) {
              _ultra = GfxQuality.option("msaa", _ultra);
              if (GfxQuality.tvTier && GfxQuality.tvTier()) msaaSamples = 0;   // GRAPHICS TV: no MSAA (#10770)
            }
          } catch (_) { /* blocked storage: cap, the cheaper of the two */ }
          if (!_ultra && msaaSamples > 2) msaaSamples = 2;
        }
        if (msaaSamples < 2) msaaSamples = 0;
      } catch (e) { msaaSamples = 0; }
      compU = locs(compProg, ["uScene", "uBloom", "uSSAO", "uAOTexel", "uGodray", "uHaveGodray", "uSsr", "uBloomAmt", "uBloomKnee", "uSunUV", "uFlareStr", "uExposure", "uSunShaft", "uGradeShadow", "uGradeHi", "uGradeStr", "uContrast", "uVibrance", "uSaturation", "uTint", "uVignette", "uVigSoft", "uTone0", "uTone1", "uLift", "uGamma", "uGain", "uHdrGradeOn", "uCarReflect", "uDepth", "uReflTexel", "uTapTexel", "uReflect", "uSsrOk", "uChromAb", "uGrain", "uGrainTime", "uSharpen", "uBlackLift", "uWhitePoint", "uAcesA", "uAcesB", "uAcesC", "uAcesD", "uAcesE", "uSpeedBlur", "uDirt", "uLensDirt", "uHazeUV", "uHazeStr", "uHazeTime", "uShaftDecay", "uShaftSpread", "uFlareStreak", "uFlareStreak2"]);
      if (ssaoProg) ssaoU = locs(ssaoProg, ["uDepth", "uInvProj", "uProj", "uSunVS", "uStrength", "uContact", "uRadius"]);
      if (godrayProg) godrayU = locs(godrayProg, ["uDepth", "uShadowMap", "uInvVP", "uLightVP", "uEye", "uSunDir", "uSunColor", "uStr", "uTime", "uCloudCover", "uCloudSpeed", "uNumLights", "uLightPos[0]", "uLightCol[0]", "uLightRad[0]", "uLightDir[0]", "uLightCone[0]", "uLightVolW[0]", "uMist", "uLampStr", "uHgAniso", "uHgFloor", "uLampShadowMap", "uLampShadowVP", "uLampShadowIdx"]);
      if (ssrProg) ssrU = locs(ssrProg, ["uScene", "uDepth", "uInvProj", "uProj", "uUpVS", "uReflTexel", "uReflect", "uSsrOk", "uCarReflect", "uCarGloss", "uReflSkyHi", "uReflSkyLo", "uSsrQuality", "uSsrThick", "uSsrTopUV", "uSsrNear"]);
      // 1×1 white texture: the "AO off" fallback so the composite multiply is a no-op.
      whiteTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, whiteTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      // 1×1 black texture: the "god-ray off" fallback so the additive term is a no-op.
      blackTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, blackTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      makeDirtTex();
      return true;
    }

    // LENS DIRT smudge map: a small procedural greyscale texture generated on a
    // canvas at init (this repo ships no image assets). A low-frequency value-noise
    // base (random coarse grid upscaled with bilinear smoothing) plus soft grime
    // blobs, dust specks and faint wipe streaks. Deterministic LCG seed → every
    // load gets the same lens. Sampled by COMPOSITE_FS to scatter bloom energy
    // into a veil and to break the sun flare into a blotchy, smudged one.
    function makeDirtTex() {
      try {
        const cv = PostCommon.makeDirtCanvas();   // shared generator (GLX / WGX / TLX)
        if (!cv) return;
        dirtTex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, dirtTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cv);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      } catch (e) { dirtTex = null; }   // no canvas 2D → knob becomes a no-op (black fallback)
    }

    // Free every post target before disabling post. The textures/renderbuffers
    // hold the memory (FBO objects are pennies); deletion only auto-detaches
    // from the BOUND framebuffer (see the NOTE inside createTargets), so bind
    // each one first, or the disable paths leave the just-allocated
    // scene/depth/MSAA surfaces resident for the context's whole life.
    function _fboIncomplete() {
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
        abandonTargets();
        postEnabled = false;
        return true;
      }
      return false;
    }

    function abandonTargets() {
      const drop = (fbo, a, b) => {
        if (fbo) gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        if (a) gl.deleteTexture(a);
        if (b) gl.deleteTexture(b);
      };
      drop(sceneFBO, sceneTex, sceneDepth); sceneTex = sceneDepth = null;
      if (msFBO) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, msFBO);
        if (msColorRB) gl.deleteRenderbuffer(msColorRB);
        if (msDepthRB) gl.deleteRenderbuffer(msDepthRB);
        msColorRB = msDepthRB = null;
      }
      msaaSamples = 0;   // no scene target = no resolve = no MSAA; msaa() must not report 4 on the direct path
      for (const lv of bloomLv) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, lv.fbo);
        if (lv.tex) gl.deleteTexture(lv.tex);
        gl.deleteFramebuffer(lv.fbo);
      }
      bloomLv = [];
      drop(ssaoFBO, ssaoTex); ssaoTex = null;
      drop(ssaoBlurFBO, ssaoBlurTex); ssaoBlurTex = null;
      drop(godrayFBO, godrayTex); godrayTex = null;
      drop(godrayBlurFBO, godrayBlurTex); godrayBlurTex = null;
      drop(ssrFBO, ssrTex); ssrTex = null;
      drop(ldrFBO, ldrTex); ldrTex = null;
      drop(aaFBO, aaTex); aaTex = null;
      allocW = 0; allocH = 0; aaW = 0; aaH = 0; coverMode = false;
      _uvScaleX = 1; _uvScaleY = 1;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); /* glx-default-fb: reset only */
    }

    // (Re)allocate the scene + bloom render targets at the current size.
    // releaseTo (#15552): the present size's long side when a photo or a DPR raise has just ended, else 0. A phone
    // cover larger than that is rebuilt once, at releaseTo, so render-scale steps up to 1 still fit it.
    function createTargets(releaseTo = 0) {
      if (!programsReady) return;
      const { width, height } = core.getSize();
      if (!postEnabled && width === targetW && height === targetH) return;
      // A present-size change (UPSCALE toggle) leaves the scene size intact.
      // Preserve its textures/MSAA storage; only the AA intermediate changes.
      if (sceneTex && width === targetW && height === targetH) {
        syncSpatialTarget(); return;
      }
      // #3311: on the mobile cover path, a size that still fits the square
      // (equal-pixel orientation swap, or a scale step inside max(w,h)²) is a
      // logical update only — no dispose/realloc hitch that climbs PerfGov.
      // Desktop keeps exact alloc and must still rebuild on a real size change.
      const release = releaseTo > 0 && allocW > Math.max(releaseTo, width, height);
      if (sceneTex && coverMode && !release && allocW >= width && allocH >= height) {
        targetW = width; targetH = height;
        ssaoW = Math.max(1, Math.floor(width / 2));
        ssaoH = Math.max(1, Math.floor(height / 2));
        godrayW = ssaoW; godrayH = ssaoH;
        ssrW = ssaoW; ssrH = ssaoH;
        let bw = Math.max(1, Math.floor(width / BLOOM_DIV));
        let bh = Math.max(1, Math.floor(height / BLOOM_DIV));
        for (let i = 0; i < bloomLv.length; i++) {
          bloomLv[i].w = bw; bloomLv[i].h = bh;
          bw = Math.max(1, bw >> 1); bh = Math.max(1, bh >> 1);
        }
        setCoverScale(width, height);
        syncSpatialTarget();
        return;
      }
      // A failed target falls back for this size. Retry the linked chain and its selected MSAA on reallocation.
      targetW = width; targetH = height;
      postEnabled = true;
      msaaSamples = requestedSamples;
      // Phone / mobile-tier: allocate a square cover of max(w,h) so the first
      // portrait↔landscape flip never rebuilds (#3311). Desktop keeps exact size.
      const cover = IS_MOBILE ? Math.max(1, width, height, release ? releaseTo : 0) : 0;
      const aw = cover || width, ah = cover || height;
      const internal = colorType === gl.HALF_FLOAT ? gl.RGBA16F : gl.RGBA8;
      // Slimmer formats where full RGBA16F is waste (bandwidth is the tiled-GPU
      // frame cost): SSAO stores one scalar (sampled .r) -> R8; bloom + godray
      // are alpha-less positive HDR colour -> R11F_G11F_B10F (half the bytes;
      // renderable under EXT_color_buffer_float only; half-float-only keeps RGBA16F).
      // LDR fallback keeps RGBA8 everywhere.
      const hdrOk = colorType === gl.HALF_FLOAT;
      const mk = (w, h, fmt) => {
        const tex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        if (fmt === "r8") gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, w, h, 0, gl.RED, gl.UNSIGNED_BYTE, null);
        else if (fmt === "hdr3" && hdrOk && r11Ok) gl.texImage2D(gl.TEXTURE_2D, 0, gl.R11F_G11F_B10F, w, h, 0, gl.RGB, colorType, null);
        else gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, gl.RGBA, colorType, null);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        return tex;
      };
      // scene target (full res) + depth as a SAMPLEABLE texture (enables SSAO and
      // any depth-aware post; same pattern already used for the shadow map).
      // NOTE (every block below): bind the FBO BEFORE deleting its old attachments.
      // Deleting a texture only auto-detaches it from the CURRENTLY BOUND
      // framebuffer — deleted-while-attached-elsewhere keeps the storage resident,
      // so old + new full-size target sets were transiently alive together
      // (~tens of MB per setRenderScale call): a jetsam kill on mobile web apps.
      if (!sceneFBO) sceneFBO = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, sceneFBO);
      if (sceneTex) gl.deleteTexture(sceneTex);
      if (sceneDepth) gl.deleteTexture(sceneDepth);
      sceneTex = mk(aw, ah);
      sceneDepth = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, sceneDepth);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, aw, ah, 0,
        gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.bindFramebuffer(gl.FRAMEBUFFER, sceneFBO);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, sceneTex, 0);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, sceneDepth, 0);
      // The CRITICAL target: every 3D pixel goes through it when post is on. On a
      // driver where RGBA16F + depth-texture isn't a renderable combo (possible
      // even with EXT_color_buffer_float present), skipping this check left
      // postEnabled true and the whole view black — the designed fallback is
      // direct-to-screen rendering, so take it. (Same pattern as msFBO below.)
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
        abandonTargets();
        postEnabled = false;
        return;
      }
      // MSAA scene target: multisampled colour + depth renderbuffers, resolved into
      // sceneTex/sceneDepth at present(). Falls back silently (msaaSamples = 0) if
      // the combo doesn't yield a complete FBO on this driver.
      if (msaaSamples > 1) {
        const internalD = gl.DEPTH_COMPONENT24;
        if (!msFBO) msFBO = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, msFBO);   // bound → deletes auto-detach (frees NOW)
        if (msColorRB) gl.deleteRenderbuffer(msColorRB);
        if (msDepthRB) gl.deleteRenderbuffer(msDepthRB);
        msColorRB = gl.createRenderbuffer();
        gl.bindRenderbuffer(gl.RENDERBUFFER, msColorRB);
        gl.renderbufferStorageMultisample(gl.RENDERBUFFER, msaaSamples, internal, aw, ah);
        msDepthRB = gl.createRenderbuffer();
        gl.bindRenderbuffer(gl.RENDERBUFFER, msDepthRB);
        gl.renderbufferStorageMultisample(gl.RENDERBUFFER, msaaSamples, internalD, aw, ah);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, msColorRB);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, msDepthRB);
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
          // Bail cleanly: without this the two just-allocated multisampled
          // surfaces (~30 MB at full res) stayed attached to msFBO forever.
          gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, null);
          gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, null);
          gl.deleteRenderbuffer(msColorRB); gl.deleteRenderbuffer(msDepthRB);
          msColorRB = null; msDepthRB = null;
          msaaSamples = 0;
        }
      }
      // bloom mip chain (half res, /4, /8, … — stop once a level gets tiny).
      // Physical levels follow the cover (aw/ah); lv.w/h stay LOGICAL for
      // viewports, lv.pw/ph are the PHYSICAL size the tap texels use: vUV is
      // physical UV, so one source texel is 1/pw (== 1/w off the cover path).
      for (const lv of bloomLv) { if (lv.tex) gl.deleteTexture(lv.tex); if (lv.fbo) gl.deleteFramebuffer(lv.fbo); }
      bloomLv = [];
      let bw = Math.max(1, Math.floor(width / BLOOM_DIV));
      let bh = Math.max(1, Math.floor(height / BLOOM_DIV));
      let abw = Math.max(1, Math.floor(aw / BLOOM_DIV));
      let abh = Math.max(1, Math.floor(ah / BLOOM_DIV));
      for (let i = 0; i < BLOOM_LEVELS_MAX && bw >= 8 && bh >= 8; i++) {
        const tex = mk(abw, abh, "hdr3");
        const fbo = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
        // Level 0 proves the RGBA16F-colour-only combo renders on this driver;
        // deeper levels are the same format, so one check covers the chain.
        if (i === 0 && gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
          gl.deleteTexture(tex); gl.deleteFramebuffer(fbo);
          abandonTargets();   // the scene/MSAA targets above must not stay resident
          postEnabled = false;
          return;
        }
        bloomLv.push({ fbo, tex, w: bw, h: bh, pw: abw, ph: abh });
        bw = Math.max(1, bw >> 1); bh = Math.max(1, bh >> 1);
        abw = Math.max(1, abw >> 1); abh = Math.max(1, abh >> 1);
      }
      // SSAO targets (HALF res): raw AO + a blurred copy to denoise the 12-tap pass.
      // AO is low-frequency, so half-res + LINEAR upscale in the composite is ~75%
      // cheaper with no visible loss (depth is still sampled at full res per tap).
      if (ssaoProg) {
        ssaoW = Math.max(1, Math.floor(width / 2));
        ssaoH = Math.max(1, Math.floor(height / 2));
        const asW = Math.max(1, Math.floor(aw / 2)), asH = Math.max(1, Math.floor(ah / 2));
        if (!ssaoFBO) ssaoFBO = gl.createFramebuffer();
        if (!ssaoBlurFBO) ssaoBlurFBO = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, ssaoFBO);
        if (ssaoTex) gl.deleteTexture(ssaoTex);
        ssaoTex = mk(asW, asH, "r8");
        gl.bindFramebuffer(gl.FRAMEBUFFER, ssaoFBO);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, ssaoTex, 0);
        if (_fboIncomplete()) return;
        gl.bindFramebuffer(gl.FRAMEBUFFER, ssaoBlurFBO);
        if (ssaoBlurTex) gl.deleteTexture(ssaoBlurTex);
        ssaoBlurTex = mk(asW, asH, "r8");
        gl.bindFramebuffer(gl.FRAMEBUFFER, ssaoBlurFBO);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, ssaoBlurTex, 0);
        if (_fboIncomplete()) return;
      }
      // God-ray targets (half res): raw shafts + a blurred copy to soften the march.
      if (godrayProg) {
        godrayW = Math.max(1, Math.floor(width / 2));
        godrayH = Math.max(1, Math.floor(height / 2));
        const agW = Math.max(1, Math.floor(aw / 2)), agH = Math.max(1, Math.floor(ah / 2));
        if (!godrayFBO) godrayFBO = gl.createFramebuffer();
        if (!godrayBlurFBO) godrayBlurFBO = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, godrayFBO);
        if (godrayTex) gl.deleteTexture(godrayTex);
        godrayTex = mk(agW, agH, "hdr3");
        gl.bindFramebuffer(gl.FRAMEBUFFER, godrayFBO);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, godrayTex, 0);
        if (_fboIncomplete()) return;   // each FBO is checked right after its own attach
        gl.bindFramebuffer(gl.FRAMEBUFFER, godrayBlurFBO);
        if (godrayBlurTex) gl.deleteTexture(godrayBlurTex);
        godrayBlurTex = mk(agW, agH, "hdr3");
        gl.bindFramebuffer(gl.FRAMEBUFFER, godrayBlurFBO);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, godrayBlurTex, 0);
        if (_fboIncomplete()) return;
      }
      // F3 (#3115): SSR target at HALF res (WGX pattern). March reads full-res
      // scene + depth; COMPOSITE bilinear-upsamples. RGBA16F / R11F so .a (mix
      // amount) survives — hdr3 alone would drop alpha on the slim format.
      if (ssrProg) {
        ssrW = Math.max(1, Math.floor(width / 2));
        ssrH = Math.max(1, Math.floor(height / 2));
        const arW = Math.max(1, Math.floor(aw / 2)), arH = Math.max(1, Math.floor(ah / 2));
        if (!ssrFBO) ssrFBO = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, ssrFBO);
        if (ssrTex) gl.deleteTexture(ssrTex);
        ssrTex = mk(arW, arH, "hdr");   // RGBA float — .a carries mixAmt
        gl.bindFramebuffer(gl.FRAMEBUFFER, ssrFBO);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, ssrTex, 0);
        if (_fboIncomplete()) return;
      }
      // LDR target (render res, RGBA8): composite lands here when FXAA and/or
      // SGSR need the tonemapped image. SGSR alone (FXAA link failed) still
      // needs LDR — otherwise there is nowhere to sample before present size.
      if (fxaaProg || sgsrProg) {
        if (!ldrFBO) ldrFBO = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, ldrFBO);
        if (ldrTex) gl.deleteTexture(ldrTex);
        ldrTex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, ldrTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, aw, ah, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.bindFramebuffer(gl.FRAMEBUFFER, ldrFBO);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, ldrTex, 0);
      }
      allocW = aw; allocH = ah;
      coverMode = !!cover;
      setCoverScale(width, height);
      syncSpatialTarget();
    }

    function syncSpatialTarget() {
      // SGSR intermediate (render res): FXAA writes here when upscaling so the
      // present-size pass samples the AA'd LDR. Without FXAA, SGSR samples
      // ldrTex directly — no aa target. Freed when the flag is off / scale≈1.
      const wantUp = !!(sgsrProg && fxaaProg && core.wantSpatialUpscale && core.wantSpatialUpscale());
      if (wantUp) {
        // SGSR samples using the scene allocation. Reuse the FXAA source on
        // rotation or scale changes inside a cover, but replace it when the cover grows.
        if (aaTex && aaW === allocW && aaH === allocH) {
          gl.bindFramebuffer(gl.FRAMEBUFFER, null); /* glx-default-fb: reset only */ return;
        }
        if (!aaFBO) aaFBO = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, aaFBO);
        if (aaTex) gl.deleteTexture(aaTex);
        aaTex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, aaTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, allocW, allocH, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.bindFramebuffer(gl.FRAMEBUFFER, aaFBO);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, aaTex, 0);
        aaW = allocW; aaH = allocH;
      } else if (aaFBO || aaTex) {
        if (aaFBO) gl.bindFramebuffer(gl.FRAMEBUFFER, aaFBO);
        if (aaTex) gl.deleteTexture(aaTex);
        aaTex = null;
        if (aaFBO) { gl.deleteFramebuffer(aaFBO); aaFBO = null; }
      }
      // Optional godray/SSR FBOs are checked when attached (createTargets); this
      // canary covers aa/ldr/syncSpatial attachments mk() never verifies alone.
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
        abandonTargets();
        postEnabled = false;     // unsupported combo: fall back to direct rendering
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); /* glx-default-fb: reset only */
    }

    // Tile GPUs (every phone; Apple desktop through ANGLE-Metal) open a render
    // pass by LOADING the attachment's previous contents into tile memory
    // unless told otherwise, and Apple's own guidance is that a load is
    // "significantly slower than dontCare or clear". ANGLE maps an
    // invalidateFramebuffer issued right after the bind — before any draw —
    // to loadAction DontCare for that pass. Every fullscreen post pass below
    // overwrites its whole target, so the load is pure tile traffic; bind
    // through this and the pass starts empty. The additive bloom upsample
    // levels MUST load (they accumulate) and keep the plain bind. The default
    // framebuffer takes gl.COLOR, an FBO gl.COLOR_ATTACHMENT0 (WebGL2 §5.14).
    const _INV_COLOR = [gl.COLOR_ATTACHMENT0], _INV_DEFAULT = [gl.COLOR], _INV_DEPTH = [gl.DEPTH_ATTACHMENT];
    const _INV_COLOR_DEPTH = [gl.COLOR_ATTACHMENT0, gl.DEPTH_ATTACHMENT], _INV_DEFAULT_DEPTH = [gl.DEPTH];
    const _canInvalidate = typeof gl.invalidateFramebuffer === "function";
    // DEFAULT-FRAMEBUFFER INVALIDATION IS OFF ON WEBKIT. Safari's WebGL maps the default
    // framebuffer onto an internal FBO, and invalidating it is the one GLX path TLX never
    // takes. WebKit 280799 (Safari 18: first frame, then a black canvas; fixed 18.2,
    // 286127@main) has the shape of the iPhone "GLX shows black" report, but the bug page
    // never names the default framebuffer: its reporter invalidated after MSAA resolves
    // ("commenting out InvalidateFramebuffer fixes it") and the fix reverts a generic path.
    // So this guard is a partial hedge, not the cure: the MSAA-blit and sceneFBO-depth
    // invalidates below still run on WebKit (an unfixed 18.0/18.1 still meets the
    // trigger), and a fixed Safari gains nothing from it. Changing either is a device A/B
    // (#5651 GLX-07). The cost is a DEPTH store hint (alpha:false already turns the COLOR
    // invalidate into an ANGLE no-op). Device A/B: patch
    // WebGL2RenderingContext.prototype.invalidateFramebuffer from Web Inspector
    // (docs/notes/PERF-HUNT-8-2026-10-30.md).
    const _webkit = typeof GLX !== "undefined" && !!GLX.isWebKit;   // the one sniff: js/render/shared/glx-facade.js
    const _invFbo = _canInvalidate;
    const _invDefault = _invFbo && !_webkit;
    // COVER MODE CLEARS INSTEAD (iPhone GLX black canvas, perf hunt 9): a phone's
    // square cover target is drawn only inside its w×h viewport, but the taps of
    // the next pass cross that edge. The whole-attachment DontCare left the
    // outside undefined each frame on ANGLE-Metal (RGBA16F may read NaN, and the
    // Karis/bright pass carries it down the bloom chain). A full clear is a
    // loadAction Clear: as cheap as DontCare on a tiler, and defined (AO = 1).
    let _coverClr = -1;
    const halfPx = (a) => Math.max(1, Math.floor(a / 2));   // half-res PHYSICAL size
    function bindOverwrite(fbo) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      if (coverMode && fbo && fbo !== core.outputFBO()) {
        const v = (fbo === ssaoFBO || fbo === ssaoBlurFBO) ? 1 : 0;
        if (_coverClr !== v) { gl.clearColor(v, v, v, v); _coverClr = v; }
        gl.clear(gl.COLOR_BUFFER_BIT); return;
      }
      // A clipped output viewport is a SUBSET of a shared target (XR layer).
      // DontCare on the whole attachment would wipe the sibling eye.
      if ((fbo ? _invFbo : _invDefault) && !(core.outputClipped && core.outputClipped())) {
        gl.invalidateFramebuffer(gl.FRAMEBUFFER, fbo ? _INV_COLOR : _INV_DEFAULT);
      }
    }

    // Bind the frame's scene render target (the MSAA or HDR offscreen target when
    // post is enabled, else the default framebuffer) and restore the full-size
    // viewport. Used by GLX.begin() and by the shadow passes' End rebind.
    function bindSceneTarget() {
      const { width, height } = core.getSize();
      if (postEnabled) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, msaaSamples > 1 ? msFBO : sceneFBO);
        gl.viewport(0, 0, width, height);
      } else {
        gl.bindFramebuffer(gl.FRAMEBUFFER, core.outputFBO());
        const v = core.outputViewport(width, height);
        gl.viewport(v[0], v[1], v[2], v[3]);
      }
    }

    // Resolve the HDR scene to the screen: extract bright areas, blur them into a
    // bloom buffer, then composite scene + bloom with tonemap + vignette. No-op when
    // post is disabled (the scene was drawn straight to the screen already).
    function present(opts) {
      const SH = core.shadow;
      // Car shadow map must be re-armed by a fresh carShadowBegin every frame —
      // when game.js stops running the pass (night, knob off, menu) the stale map
      // must not keep shadowing. Same contract for the lamp spot map, but its
      // armed state must survive until AFTER the godray pass below consumes it.
      SH.carArmed = false;
      const lampArmed = SH.lampArmed;
      SH.lampArmed = false;
      if (!postEnabled) { _lastPath = { on: false }; mirrorComposite(opts); core.gpuTimerEnd(); return; }
      const { width, height } = core.getSize();
      setCoverScale(width, height);   // #3311: POST_VS uUVScale for cover sampling
      _coverClr = -1;                 // begin() re-set the clear colour for the scene
      let threshold = opts && opts.threshold !== undefined ? opts.threshold : 0.75;
      let bloomAmt = opts && opts.bloom !== undefined ? opts.bloom : 0.55;
      // Software GL often lacks real HDR headroom (8-bit scene, or float that still
      // clamps like LDR). The bright-pass knee then blooms mid-tones — cockpit halo,
      // wheels, garage paint — that hardware keeps in specular-only halos. Not tied to
      // soft-present readback skips (#3590); present() always runs the full chain.
      const swSoft = typeof PerfGov !== "undefined" && PerfGov.softwareRaster();
      if (swSoft) {
        if (colorType !== gl.HALF_FLOAT) { threshold *= 1.18; bloomAmt *= 0.5; }
        else { threshold *= 1.10; bloomAmt *= 0.62; }
      }
      const aoStr = opts && opts.ssao !== undefined ? opts.ssao : 0;
      const contactStr = opts && opts.contact !== undefined ? opts.contact : 0;
      const haveAO = ssaoProg && (aoStr > 0 || contactStr > 0) && F.invProj && ssaoFBO;
      const grStrPre = opts && opts.godray !== undefined ? opts.godray : 0;
      // GODRAY_FS multiplies the whole lamp accumulation by uMist (the lamp
      // in-scatter needs particles to scatter off), so with GROUND MIST at 0
      // the march computes an exact 0 — zeroing lampVol here sheds the
      // half-res march + blurs + composite operand with bit-identical output.
      const lampVolPre = ((opts && opts.mist) || 0) > 0 ? ((opts && opts.lampVol) || 0) : 0;
      const haveGRPre = godrayProg && F.invVP && godrayFBO && ((SH.enabled && grStrPre > 0) || lampVolPre > 0);
      // Must match the composite upload: omitted carReflect means the 0.05
      // tuner default, so car-paint SSR still marches (and still reads depth).
      // `opts.carReflect > 0.001` is false for undefined and skipped the blit
      // on a dry night with AO/godray/flare already off.
      const _carReflPre = opts && opts.carReflect != null ? opts.carReflect
        : (PostCommon.knob(opts && opts.tune, "carReflect"));
      const ssrOn = ((opts && opts.reflect) > 0.001) || _carReflPre > 0.001;
      // Sun screen-UV + golden-hour flare / sun-shaft strengths with the
      // sun-BRIGHTNESS gate — PostCommon.sunScreen (shared with WGX / TLX);
      // the composite below uploads from this same result. The flare keeps
      // depth only while its uSunUV tap is on screen (TLX #3431): the old
      // "any daytime sun" test kept it with the sun behind the camera.
      const flareMul = opts && opts.flareMul != null ? opts.flareMul : 1;
      const sun = PostCommon.sunScreen(F.sunDir, F.viewProj, F.sunColor, _sunScr);
      const flareMaybe = PostCommon.flareTapsDepth(sun, flareMul);
      const needDepth = haveAO || haveGRPre || ssrOn || flareMaybe;

      // MSAA resolve: average the multisampled scene into sceneTex (and copy depth
      // into sceneDepth for SSAO/god-rays/SSR/flare) before any post pass samples
      // them. Skip the depth blit when nothing will read sceneDepth — auto-tier
      // 4 night sheds AO, contact, godray, SSR and flare together.
      if (msaaSamples > 1) {
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, msFBO);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, sceneFBO);
        gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height,
          needDepth ? (gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT) : gl.COLOR_BUFFER_BIT, gl.NEAREST);
        // The multisampled surfaces are consumed — discard them so a tiled (mobile)
        // GPU never writes them back to memory (MDN WebGL best-practice; big
        // bandwidth/tile-store win, esp. for the multisampled DEPTH).
        if (_invFbo) gl.invalidateFramebuffer(gl.READ_FRAMEBUFFER, _INV_COLOR_DEPTH);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null); /* glx-default-fb: reset only */
      } else if (!needDepth && _invFbo && sceneFBO) {
        // Direct path (no MSAA — every phone): nothing below samples sceneDepth
        // this frame (auto-tier 4 night sheds AO, contact, godray, SSR and
        // flare together), and the scene pass is still open on sceneFBO, so
        // tell the tiler to drop the depth tile instead of writing a full-res
        // depth surface back to memory that no pass will read.
        gl.bindFramebuffer(gl.FRAMEBUFFER, sceneFBO);
        gl.invalidateFramebuffer(gl.FRAMEBUFFER, _INV_DEPTH);
      }

      // Fullscreen passes must overwrite (no blend) and write depth normally; draws
      // above leave state undeclared, so set what we need through the cache.
      setBlend(false);
      setDepthMask(true);
      gl.disable(gl.DEPTH_TEST);
      bindVAO(core.skyVAO);   // reuse the empty VAO for fullscreen triangles

      // 0) SSAO: raw AO from the depth texture, then a separable blur to denoise.
      // Runs when EITHER knob is live: contact shadows ride in this pass, and
      // gating on AO alone silently killed the independent-looking CONTACT
      // SHADOW slider whenever AMBIENT OCCLUSION was dialled to 0. uStrength=0
      // yields ao=1 in the shader, so an AO-off/contact-on pass darkens only
      // the sun-blocked contact pixels.
      if (haveAO) {
        gl.viewport(0, 0, ssaoW, ssaoH);
        bindOverwrite(ssaoFBO);
        usePost(ssaoProg);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, sceneDepth);
        gl.uniform1i(ssaoU.uDepth, 0);
        gl.uniformMatrix4fv(ssaoU.uInvProj, false, F.invProj);
        gl.uniform1f(ssaoU.uStrength, aoStr);
        // AO RADIUS knob: world-space sampling reach (def 0.6).
        gl.uniform1f(ssaoU.uRadius, PostCommon.knob(opts && opts.tune, "ssaoRadius"));
        // Contact shadows ride along in the AO pass when proj + view-sun are present.
        const csOn = contactStr > 0 && F.proj && F.sunVS;
        gl.uniformMatrix4fv(ssaoU.uProj, false, F.proj || F.invProj);
        gl.uniform3fv(ssaoU.uSunVS, F.sunVS || _NEGZ);
        gl.uniform1f(ssaoU.uContact, csOn ? contactStr : 0);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        // Blur H (ssaoTex -> ssaoBlurFBO) then V (ssaoBlurTex -> ssaoFBO). Half res.
        usePost(blurProg);
        gl.uniform1i(blurU.uTex, 0);
        bindOverwrite(ssaoBlurFBO);
        gl.bindTexture(gl.TEXTURE_2D, ssaoTex);
        gl.uniform2f(blurU.uDir, 1 / halfPx(allocW), 0);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        bindOverwrite(ssaoFBO);
        gl.bindTexture(gl.TEXTURE_2D, ssaoBlurTex);
        gl.uniform2f(blurU.uDir, 0, 1 / halfPx(allocH));
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }

      // 0b) Volumetric sun shafts: world-space march of the sun shadow map (half-res)
      // then a separable blur. Gated on the sun being up (grStr > 0) + shadows on.
      const grStr = grStrPre;
      const lampVol = lampVolPre;
      const sunGR = SH.enabled && grStr > 0;
      const haveGR = haveGRPre;
      if (haveGR) {
        gl.viewport(0, 0, godrayW, godrayH);
        bindOverwrite(godrayFBO);
        usePost(godrayProg);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, sceneDepth);
        gl.uniform1i(godrayU.uDepth, 0);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, SH.mapTex);
        gl.uniform1i(godrayU.uShadowMap, 1);
        gl.uniformMatrix4fv(godrayU.uInvVP, false, F.invVP);
        gl.uniformMatrix4fv(godrayU.uLightVP, false, SH.lightVP);
        gl.uniform3fv(godrayU.uEye, F.eye);
        gl.uniform3fv(godrayU.uSunDir, F.sunDir);
        gl.uniform3fv(godrayU.uSunColor, F.sunColor || _ONE3);
        gl.uniform1f(godrayU.uStr, sunGR ? grStr : 0.0);
        gl.uniform1f(godrayU.uTime, F.time);
        gl.uniform1f(godrayU.uCloudCover, F.cloud);
        gl.uniform1f(godrayU.uCloudSpeed, F.cloudSpeed);
        // Lamp volumetrics: upload the nearest GR_MAX_LIGHTS (6) lamps to the eye
        // + the haze gate — exactly as many as the beam march in GODRAY_FS reads:
        // grLampIdx below is a position in THIS ordering, so a mapped lamp
        // sorting past the march's count would produce an index its
        // `li == uLampShadowIdx` test never reaches, and the lamp's shadow would
        // silently stop being carved into its own beam.
        let grNL = 0, grLampIdx = -1;
        const frameLights = F.lights, frameEye = F.eye;
        if (lampVol > 0 && frameLights) {
          const L = frameLights, total = (L.length / 15) | 0;
          const ex = frameEye[0], ey = frameEye[1], ez = frameEye[2];
          for (let i = 0; i < total; i++) {
            const o = i * 15, dx = L[o] - ex, dy = L[o + 1] - ey, dz = L[o + 2] - ez;
            const d = dx * dx + dy * dy + dz * dz;
            const e = _grSel[i]; if (e) { e.d = d; e.o = o; } else _grSel[i] = { d: d, o: o };
          }
          _grSel.length = total;
          grNL = _grKeepNearest(total, 6);   // == GR_MAX_LIGHTS, the beam march's bound
          for (let i = 0; i < grNL; i++) {
            const o = _grSel[i].o;
            // Map the frame.lights record that has this frame's spot-shadow map
            // to its slot in THIS pass's nearest-N ordering (the two differ: the
            // lit pass indexes frame.lights directly, this pass re-sorts by eye).
            if (lampArmed && o === SH.lampIdx * 15) grLampIdx = i;
            _grPos[i*3]=L[o]; _grPos[i*3+1]=L[o+1]; _grPos[i*3+2]=L[o+2];
            _grCol[i*3]=L[o+3]; _grCol[i*3+1]=L[o+4]; _grCol[i*3+2]=L[o+5];
            _grRad[i]=L[o+6];
            _grDir[i*3]=L[o+7]; _grDir[i*3+1]=L[o+8]; _grDir[i*3+2]=L[o+9];
            _grCone[i*2]=L[o+10]; _grCone[i*2+1]=L[o+11];
            _grVolW[i]=L[o+13];
          }
          gl.uniform3fv(godrayU["uLightPos[0]"], _grPos);
          gl.uniform3fv(godrayU["uLightCol[0]"], _grCol);
          gl.uniform1fv(godrayU["uLightRad[0]"], _grRad);
          gl.uniform3fv(godrayU["uLightDir[0]"], _grDir);
          gl.uniform2fv(godrayU["uLightCone[0]"], _grCone);
          gl.uniform1fv(godrayU["uLightVolW[0]"], _grVolW);
        }
        gl.uniform1i(godrayU.uNumLights, grNL);
        gl.uniform1f(godrayU.uLampStr, lampVol);
        gl.uniform1f(godrayU.uMist, (opts && opts.mist) || 0);
        // Nearest-floodlight spot shadow: the sampler must ALWAYS point at a real
        // compare-mode depth texture on its own unit — left at the default unit 0
        // it would alias uDepth (a plain sampler2D), and two sampler TYPES on one
        // unit is a draw-time GL error even when the branch never samples. The
        // sun map is the type-compatible stand-in when the lamp map is absent.
        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D, SH.lampTex || SH.mapTex);
        gl.uniform1i(godrayU.uLampShadowMap, 2);
        gl.uniformMatrix4fv(godrayU.uLampShadowVP, false, SH.lampLightVP);
        gl.uniform1i(godrayU.uLampShadowIdx, grLampIdx);
        gl.activeTexture(gl.TEXTURE0);
        // GOD-RAY FOCUS / HAZE knobs (defaults reproduce the shipped shaft phase).
        const GT = opts && opts.tune || null;
        gl.uniform1f(godrayU.uHgAniso, PostCommon.knob(GT, "godrayAniso"));
        gl.uniform1f(godrayU.uHgFloor, PostCommon.knob(GT, "godrayFloor"));
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        usePost(blurProg);
        gl.uniform1i(blurU.uTex, 0);
        gl.activeTexture(gl.TEXTURE0);
        // Double separable blur (H+V twice): the march + shadow slices otherwise
        // leave thin stripe artifacts that read as "random tiny rays" — two passes
        // turn the shafts into wide, soft volumes.
        // Lamp beams alone (no sun shafts) take ONE pair: the stripes the second
        // pair removes come from the sun march's shadow slices, which a lamp cone
        // does not have. apex26.grLite=0 restores two (same knob as TLX).
        // opts.grLite (GRAPHICS MEDIUM/LOW / mid autoShed) forces one pair even
        // with sun shafts — avoidable day cost at lower tiers.
        const grPairs = ((opts && opts.grLite) || (!sunGR && _grLite)) ? 1 : 2;
        for (let bp = 0; bp < grPairs; bp++) {
          bindOverwrite(godrayBlurFBO);
          gl.bindTexture(gl.TEXTURE_2D, godrayTex);
          gl.uniform2f(blurU.uDir, (1 + bp) / halfPx(allocW), 0);
          gl.drawArrays(gl.TRIANGLES, 0, 3);
          bindOverwrite(godrayFBO);
          gl.bindTexture(gl.TEXTURE_2D, godrayBlurTex);
          gl.uniform2f(blurU.uDir, 0, (1 + bp) / halfPx(allocH));
          gl.drawArrays(gl.TRIANGLES, 0, 3);
        }
      }

      // 0c) F3 (#3115): half-res SSR march (WGX parity). Runs when wet-road or
      //     car-paint reflection is on and proj/depth inputs are live. COMPOSITE
      //     samples the result through LINEAR (free bilinear upsample).
      const haveRefl = !!(F.invProj && F.proj && F.upVS);
      const haveSSR = !!(ssrProg && ssrFBO && ssrTex && ssrOn && haveRefl);
      if (haveSSR) {
        gl.viewport(0, 0, ssrW, ssrH);
        bindOverwrite(ssrFBO);
        usePost(ssrProg);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, sceneTex);
        gl.uniform1i(ssrU.uScene, 0);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, sceneDepth);
        gl.uniform1i(ssrU.uDepth, 1);
        gl.uniformMatrix4fv(ssrU.uInvProj, false, F.invProj);
        gl.uniformMatrix4fv(ssrU.uProj, false, F.proj);
        gl.uniform3fv(ssrU.uUpVS, F.upVS);
        // Full-res depth texel for normal finite differences (WGX gloss.yz): the
        // PHYSICAL texel (alloc size), since vUV samples the cover square (#9145 row 1).
        gl.uniform2f(ssrU.uReflTexel, 1 / allocW, 1 / allocH);
        const reflStr = (opts && opts.reflect) || 0;
        gl.uniform1f(ssrU.uReflect, reflStr);
        gl.uniform1f(ssrU.uSsrOk, 1);
        gl.uniform1f(ssrU.uCarReflect, _carReflPre);
        uf1(ssrU.uCarGloss, "carGloss", PostCommon.knob(opts && opts.tune, "carGloss"));
        gl.uniform3fv(ssrU.uReflSkyHi, F.skyHi || _SKY_HI);
        gl.uniform3fv(ssrU.uReflSkyLo, F.skyLo || _SKY_LO);
        gl.uniform1f(ssrU.uSsrQuality, Math.max(0, Math.min(2, (opts && opts.ssrQuality) | 0)));
        uf1(ssrU.uSsrThick, "ssrThick", PostCommon.knob(opts && opts.tune, "ssrThick"));
        gl.uniform1f(ssrU.uSsrTopUV, opts && opts.ssrTopUV != null ? opts.ssrTopUV : 0.62);
        gl.uniform1f(ssrU.uSsrNear, opts && opts.ssrNear != null ? opts.ssrNear : -2.5);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }

      // 1+2) bright-pass + mip-chain bloom. The whole ~10-14 fullscreen-pass chain
      //    only feeds the composite's bloom sampler, which is scaled by bloomAmt —
      //    so when bloom is off (bloomAmt <= 0) skip it all and let the composite
      //    read blackTex (bound below) for a zero contribution.
      // An EMPTY chain is legal: createTargets() only builds levels while the half-res
      // size is >= 8px, so a not-yet-laid-out (1x1-clamped) canvas leaves bloomLv = []
      // with postEnabled still true. Treat that exactly like bloom-off — without the
      // nLv gate present() dereferenced bloomLv[0] and threw every frame.
      const nLv = bloomLv.length;
      // opts.bloomLevels>0 truncates the widest octaves (MEDIUM/LOW / mid shed).
      const useLv = (opts && opts.bloomLevels > 0) ? Math.min(nLv, opts.bloomLevels | 0) : nLv;
      const doBloom = bloomAmt > 0 && useLv > 0;
      // Tier-4 bloom shed: composite flare/exposure knees on swSoft only (#3597 path).
      const swFlareK = swSoft ? (doBloom ? 0.42 : 0) : 1;
      const swExposureK = swSoft ? (doBloom ? 1 : 0.72) : 1;
      if (doBloom) {
        // 1) bright-pass scene -> bloom level 0 (half res)
        gl.viewport(0, 0, bloomLv[0].w, bloomLv[0].h);
        bindOverwrite(bloomLv[0].fbo);
        usePost(brightProg);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, sceneTex);
        gl.uniform1i(brightU.uScene, 0);
        gl.uniform1f(brightU.uThreshold, threshold);
        gl.uniform1f(brightU.uExposure, opts && opts.exposure !== undefined ? opts.exposure : 1.0);
        gl.drawArrays(gl.TRIANGLES, 0, 3);

        // 2) mip-chain bloom: progressive 13-tap downsample to the smallest level,
        //    then additive 9-tap tent upsample back up — each level contributes one
        //    octave of blur, so bright sources get a tight core AND a wide soft halo.
        usePost(downProg);
        gl.uniform1i(downU.uTex, 0);
        for (let i = 1; i < useLv; i++) {
          bindOverwrite(bloomLv[i].fbo);
          gl.viewport(0, 0, bloomLv[i].w, bloomLv[i].h);
          gl.bindTexture(gl.TEXTURE_2D, bloomLv[i - 1].tex);
          gl.uniform2f(downU.uTexel, 1 / bloomLv[i - 1].pw, 1 / bloomLv[i - 1].ph);
          // Karis partial luma weighting on the FIRST downsample only — that's
          // where sub-pixel HDR spikes (the bloom "fireflies") get averaged in;
          // later mips are already low-pass and keep the plain 13-tap kernel.
          gl.uniform1f(downU.uKaris, i === 1 ? 1 : 0);
          gl.drawArrays(gl.TRIANGLES, 0, 3);
        }
        usePost(upProg);
        gl.uniform1i(upU.uTex, 0);
        // BLOOM SPREAD knob: widen/tighten every octave's tent radius uniformly.
        gl.uniform1f(upU.uSpread, PostCommon.knob(opts && opts.tune, "bloomSpread"));
        for (let i = useLv - 1; i >= 1; i--) {
          // Intermediate levels accumulate (ONE, ONE) so every octave sums; the FINAL
          // pass into level 0 OVERWRITES instead — level 0 still holds the sharp
          // unblurred bright-pass, and adding onto it would re-inject the scene's
          // bright areas at full sharpness (large lamp-lit surfaces wash out).
          const last = i === 1;
          setBlend(!last);
          if (!last) gl.blendFunc(gl.ONE, gl.ONE);
          // Accumulating levels load; the final overwrite into level 0 need not.
          if (last) bindOverwrite(bloomLv[i - 1].fbo); else gl.bindFramebuffer(gl.FRAMEBUFFER, bloomLv[i - 1].fbo);
          gl.viewport(0, 0, bloomLv[i - 1].w, bloomLv[i - 1].h);
          gl.bindTexture(gl.TEXTURE_2D, bloomLv[i].tex);
          gl.uniform2f(upU.uTexel, 1 / bloomLv[i].pw, 1 / bloomLv[i].ph);
          gl.drawArrays(gl.TRIANGLES, 0, 3);
        }
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        setBlend(false);
      }

      // 3) composite — to LDR when FXAA and/or SGSR need the tonemapped image,
      //    else straight to the screen. SGSR (flag + scale<~1) then stretches
      //    that LDR (or FXAA's aaTex) to present size — UPSCALING-2026-09 §6.
      const useFxaa = !!(fxaaProg && ldrFBO && ldrTex);
      const useUpscale = !!(sgsrProg && sgsrU && ldrFBO && ldrTex
        && core.wantSpatialUpscale && core.wantSpatialUpscale()
        && (!useFxaa || (aaFBO && aaTex)));
      // When the flag asks for a present-size canvas but SGSR did not link,
      // wantSpatialUpscale() is false (spatialOk gate) and this stays legacy.
      const toLdr = (useFxaa || useUpscale) && ldrFBO && ldrTex;
      bindOverwrite(toLdr ? ldrFBO : core.outputFBO());
      if (toLdr) {
        gl.viewport(0, 0, width, height);
      } else {
        const _compVP = core.outputViewport(width, height);
        gl.viewport(_compVP[0], _compVP[1], _compVP[2], _compVP[3]);
      }
      usePost(compProg);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, sceneTex);
      gl.uniform1i(compU.uScene, 0);
      gl.activeTexture(gl.TEXTURE1);
      // When bloom is off the mip chain was skipped and bloomLv[0] holds a stale
      // frame — bind the 1×1 black source so the composite reads zero contribution.
      gl.bindTexture(gl.TEXTURE_2D, doBloom ? bloomLv[0].tex : blackTex);
      gl.uniform1i(compU.uBloom, 1);
      // Normalise the mip-chain accumulation (level 0 holds useLv-1 summed blur
      // octaves) so the hand-tuned per-time-of-day bloom amounts keep their overall
      // energy — same brightness budget, spread over a wider, smoother halo.
      gl.uniform1f(compU.uBloomAmt, bloomAmt * 1.25 / Math.max(useLv - 1, 1));
      // AO: post-blur result is in ssaoTex; when AO is off bind a white 1×1
      // so the unused sampler still has a complete texture (shader skips
      // the fetch via uAOTexel == 0; aoV stays 1.0).
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, haveAO ? ssaoTex : whiteTex);
      gl.uniform1i(compU.uSSAO, 2);
      // Half-res AO grid texel for the composite's depth-aware bilateral upsample;
      // zeroed when AO is off so the shader takes the plain (1×1 white) fetch.
      gl.uniform2f(compU.uAOTexel, haveAO ? 1 / halfPx(allocW) : 0, haveAO ? 1 / halfPx(allocH) : 0);
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, haveGR ? godrayTex : blackTex);
      gl.uniform1i(compU.uGodray, 3);
      uf1(compU.uHaveGodray, "haveGodray", haveGR ? 1 : 0);
      // Project sun direction to screen UV for lens flare (`sun` from above).
      _sunUV[0] = sun.visible ? sun.ndcx * 0.5 + 0.5 : -2;
      _sunUV[1] = sun.visible ? sun.ndcy * 0.5 + 0.5 : -2;
      const flareStr = sun.flare * swFlareK, sunShaft = sun.shaft;
      gl.uniform2fv(compU.uSunUV, _sunUV);
      // LENS FLARE knob scales the whole sun/lamp flare + ghost stack (def 1).
      gl.uniform1f(compU.uFlareStr, flareStr * flareMul);
      const exposure = opts && opts.exposure !== undefined ? opts.exposure : 1.0;
      gl.uniform1f(compU.uExposure, exposure * swExposureK);
      // SCREEN SUN-SHAFT knob scales the radial crepuscular pass (def 1 = as-shipped).
      // GATED ON doBloom, because the shaft pass READS THE BLOOM CHAIN. Its loop's
      // only input is texture(uBloom, suv) (js/render/glx/shaders/glsl-post.js), and when
      // bloom is off we bind the 1x1 blackTex to uBloom 50 lines above — so the
      // 8 dependent full-res fetches, the ignoise and the 8 length()/clamp pairs
      // accumulated exactly vec3(0) and were then scaled by uSunShaft. The shader
      // gates only on `uSunShaft > 0.0`, so the producer has to say zero here.
      // Bites on a DAYTIME TIER-4 frame: js/game.js zeroes po.bloom at tier >= 4
      // while sunShaft needs the sun up and bright — i.e. the frame that has
      // already shed god-rays, SSAO and SSR still paid for this one.
      // Bit-identical: 0.0 * finite == 0.0. Same shape as the po.contact/lampVol
      // sheds in docs/PERF-FINDINGS.md §2 — another operand of an armed producer.
      gl.uniform1f(compU.uSunShaft, doBloom ? sunShaft * (PostCommon.knob(opts && opts.tune, "sunShaftMul")) : 0);
      // Cinematic split-tone grade (neutral by default → existing look unchanged).
      const grade = opts && opts.grade;
      const gSh = grade && grade.shadow ? grade.shadow : _ONE3;
      const gHi = grade && grade.hi ? grade.hi : _ONE3;
      uf3(compU.uGradeShadow, "gradeShadow", gSh[0], gSh[1], gSh[2]);
      uf3(compU.uGradeHi, "gradeHi", gHi[0], gHi[1], gHi[2]);
      uf1(compU.uGradeStr, "gradeStr", grade && grade.str !== undefined ? grade.str : 0);
      // Live colour-grade tunables (IMAGE & COLOUR panel). Defaults are the
      // TUNE_DEFS defs (PostCommon.knob) so a missing tune object changes nothing.
      const CT = opts && opts.tune || null;
      uf4(compU.uTone0, "tone0",
        PostCommon.knob(CT, "blacks"),
        PostCommon.knob(CT, "shadows"),
        PostCommon.knob(CT, "midtones"),
        PostCommon.knob(CT, "highlights"));
      uf4(compU.uTone1, "tone1",
        PostCommon.knob(CT, "whites"),
        PostCommon.knob(CT, "toe"),
        PostCommon.knob(CT, "shoulder"), 0);
      uf3(compU.uLift, "lift",
        PostCommon.knob(CT, "liftR"),
        PostCommon.knob(CT, "liftG"),
        PostCommon.knob(CT, "liftB"));
      uf3(compU.uGamma, "gamma",
        PostCommon.knob(CT, "gammaR"),
        PostCommon.knob(CT, "gammaG"),
        PostCommon.knob(CT, "gammaB"));
      uf3(compU.uGain, "gain",
        PostCommon.knob(CT, "gainR"),
        PostCommon.knob(CT, "gainG"),
        PostCommon.knob(CT, "gainB"));
      uf1(compU.uContrast,   "contrast",   PostCommon.knob(CT, "contrast"));
      uf1(compU.uVibrance,   "vibrance",   PostCommon.knob(CT, "vibrance"));
      uf1(compU.uSaturation, "saturation", PostCommon.knob(CT, "saturation"));
      // Skip the whole HDR lift/gamma/gain/tone block when every knob sits at
      // neutral (the shipped default): applyHdrGrade is then a mathematical
      // no-op, but it still cost ~20 ALU incl. 4-5 transcendentals on every
      // full-screen pixel of every frame.
      const _hg = PostCommon.hdrGradeOn(CT);
      uf1(compU.uHdrGradeOn, "hdrGradeOn", _hg ? 1.0 : 0.0);
      uf1(compU.uTint,       "tint",       PostCommon.knob(CT, "tint"));
      uf1(compU.uVignette,   "vignette",   PostCommon.knob(CT, "vignette"));
      uf1(compU.uVigSoft,    "vigSoft",    PostCommon.knob(CT, "vignetteSoft"));
      uf1(compU.uBloomKnee,  "bloomKnee",  PostCommon.knob(CT, "bloomKnee"));
      // opts.carReflect is the governor shed (tier ≥ 2 → 0). Must win over the
      // tuner default: po.reflect = 0 is also the DRY-session value, so pairing
      // IMAGE & COLOUR extras (all default to a no-op reproducing the shipped look).
      // (F3: carReflect / carGloss / ssr* uniforms moved to the half-res SSR pass;
      //  COMPOSITE only consumes uSsr + the reflect gates uploaded below.)
      uf1(compU.uChromAb,    "chromAb",    PostCommon.knob(CT, "chromAb"));
      uf1(compU.uGrain,      "grain",      PostCommon.knob(CT, "grain"));
      gl.uniform1f(compU.uGrainTime,  F.time);
      uf1(compU.uSharpen,    "sharpen",    PostCommon.knob(CT, "sharpen"));
      uf1(compU.uBlackLift,  "blackLift",  PostCommon.knob(CT, "blackLift"));
      uf1(compU.uWhitePoint, "whitePoint", PostCommon.knob(CT, "whitePoint"));
      // ACES TONE CURVE knobs (defaults = the shipped Narkowicz coefficients).
      uf1(compU.uAcesA, "acesA", PostCommon.knob(CT, "acesA"));
      uf1(compU.uAcesB, "acesB", PostCommon.knob(CT, "acesB"));
      uf1(compU.uAcesC, "acesC", PostCommon.knob(CT, "acesC"));
      uf1(compU.uAcesD, "acesD", PostCommon.knob(CT, "acesD"));
      uf1(compU.uAcesE, "acesE", PostCommon.knob(CT, "acesE"));
      gl.uniform1f(compU.uSpeedBlur,  opts && opts.speedBlur != null ? opts.speedBlur : 0.0);
      // SUN-SHAFT REACH / FLARE STREAK knobs (defaults reproduce the shipped look).
      uf1(compU.uShaftDecay, "shaftDecay", PostCommon.knob(CT, "sunShaftDecay"));
      // Reach scales with the SCREEN SUN-SHAFT knob, sub-linearly so the shipped
      // value (1) keeps the shipped radius and turning it up genuinely extends the
      // rays instead of only brightening a fixed disc. sqrt keeps 4x strength at a
      // 2x radius rather than blowing the pass across the whole frame.
      const _shaftMul = PostCommon.knob(opts && opts.tune, "sunShaftMul");
      uf1(compU.uShaftSpread, "shaftSpread", Math.sqrt(Math.max(0.05, _shaftMul)));
      // No swFlareK here (#7673): flareStr already carries the tier-4 shed, and the flare block is skipped at 0.
      // uFlareStreak is the streak's horizontal TIGHTNESS (exp(-|dx| * k)), so x0.42 made the shed flare WIDER,
      // and streak2 (a gain inside the flareStr-scaled sum) was shed twice (0.42^2).
      uf1(compU.uFlareStreak, "flareStreak", PostCommon.knob(CT, "flareStreak"));
      uf1(compU.uFlareStreak2, "flareStreak2", PostCommon.knob(CT, "flareStreak2"));
      // EXHAUST HEAT HAZE: screen-anchored shimmer plume (opts.haze = {u, v, str}
      // computed by the caller from the player tailpipe projection; absent = off).
      const hz = opts && opts.haze;
      gl.uniform2f(compU.uHazeUV, hz ? hz.u : -9, hz ? hz.v : -9);
      gl.uniform1f(compU.uHazeStr, hz ? hz.str : 0);
      gl.uniform1f(compU.uHazeTime, F.time);
      // LENS DIRT: bind the procedural smudge map (black fallback = veil term is
      // zero even if the knob is up, so a failed canvas init degrades silently).
      gl.activeTexture(gl.TEXTURE5);
      gl.bindTexture(gl.TEXTURE_2D, dirtTex || blackTex);
      gl.uniform1i(compU.uDirt, 5);
      uf1(compU.uLensDirt, "lensDirt", PostCommon.knob(CT, "lensDirt"));
      // uReflTexel = logical texel (vignette aspect); uTapTexel = physical texel
      // (SHARPEN taps), which differ under the mobile cover square (#9145 row 1).
      gl.uniform2f(compU.uReflTexel, 1 / width, 1 / height);
      gl.uniform2f(compU.uTapTexel, 1 / allocW, 1 / allocH);
      // Depth is ALWAYS bound: flare still samples it; SSR consume uses uSsr.
      gl.activeTexture(gl.TEXTURE4);
      gl.bindTexture(gl.TEXTURE_2D, sceneDepth);
      gl.uniform1i(compU.uDepth, 4);
      // F3: bind half-res SSR result (or black when the pass did not run).
      // TEXTURE0+6 (not gl.TEXTURE6): the glx-mock mints enums as 1<<(n%30), and
      // a fresh TEXTURE6 alias collided with COLOR — the WebKit default-FB
      // invalidate tripwire then mis-counted DEPTH_ATTACHMENT as COLOR/DEPTH.
      gl.activeTexture(gl.TEXTURE0 + 6);
      gl.bindTexture(gl.TEXTURE_2D, haveSSR ? ssrTex : blackTex);
      gl.uniform1i(compU.uSsr, 6);
      const reflStr = (opts && opts.reflect) || 0;
      gl.uniform1f(compU.uSsrOk, haveSSR ? 1 : 0);
      gl.uniform1f(compU.uReflect, haveSSR ? reflStr : 0);
      // Re-read the option (same values as _carReflPre) so the slider-doc
      // consumed-in tally stays at post.js×6 while #5976 owns that generated file.
      gl.uniform1f(compU.uCarReflect, haveSSR
        ? (opts && opts.carReflect != null ? opts.carReflect : _carReflPre) : 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      // 4) FXAA resolve: edge-AA the tonemapped LDR. Writes aaFBO at render
      //    size when SGSR will stretch to present; otherwise the default FB.
      if (useFxaa) {
        bindOverwrite(useUpscale ? aaFBO : core.outputFBO());
        if (useUpscale) {
          gl.viewport(0, 0, width, height);
        } else {
          const _fxaaVP = core.outputViewport(width, height);
          gl.viewport(_fxaaVP[0], _fxaaVP[1], _fxaaVP[2], _fxaaVP[3]);
        }
        usePost(fxaaProg);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, ldrTex);
        gl.uniform1i(fxaaU.uTex, 0);
        gl.uniform2f(fxaaU.uTexel, 1 / allocW, 1 / allocH);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }

      // 5) SGSR1 spatial upscale — present-size reconstruct from render-size
      //    LDR (or FXAA output). uViewport is SOURCE (render) size; fail-closed
      //    when the program/targets are missing (useUpscale already gated).
      if (useUpscale) {
        const src = useFxaa ? aaTex : ldrTex;
        const ps = core.getPresentSize();
        bindOverwrite(core.outputFBO());
        const _sgsrVP = core.outputViewport(ps.width, ps.height);
        gl.viewport(_sgsrVP[0], _sgsrVP[1], _sgsrVP[2], _sgsrVP[3]);
        usePost(sgsrProg);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, src);
        gl.uniform1i(sgsrU.uTex, 0);
        // SOURCE size is the ALLOC size, like FXAA's uTexel: vUV is physical on
        // the mobile square cover (usePost without exactSize), so imgCoord =
        // vUV * uViewport.zw must scale by the texture's own size (#10173).
        gl.uniform4f(sgsrU.uViewport, 1 / allocW, 1 / allocH, allocW, allocH);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }

      bindVAO(null);
      gl.activeTexture(gl.TEXTURE0);
      gl.enable(gl.DEPTH_TEST);

      // Headless soft-blit must read the buffer this frame's post chain wrote,
      // not a stale attachment — and EVERY path ends at the default framebuffer:
      // the composite writes it directly when neither FXAA nor SGSR runs (toLdr
      // is false exactly then), FXAA resolves to it at render size, and SGSR
      // reconstructs into it at present size. Reading ldrFBO/aaFBO instead
      // returns a pre-resolve frame (byte-identical grade captures on
      // SwiftShader) and, under upscale, a RENDER-size attachment that softBlit
      // then readPixels at present size — the scene in a corner of undefined
      // pixels, since glx softBlit sizes on the drawing buffer.
      _lastPath = { on: true, fxaa: useFxaa, upscale: useUpscale, toLdr: !!toLdr, bloom: bloomAmt, ao: aoStr };

      // THE MIRROR INSET, while the canvas pass is still open (perf hunt 2 G12,
      // TLX D8): it used to be drawn by glx.js AFTER this tail's
      // bind(sceneFBO) + invalidate + rebind, and on a driver that closes the
      // canvas render pass on that bind the inset reopened it with a LOAD of the
      // whole canvas (~5.9 MB/frame on a phone). Same pixels: the inset
      // overwrites its rect with depth test off and no blend, and nothing else
      // draws to the canvas in between. Draw-order change only (now inside the
      // GPU timer's span, which ends below).
      mirrorComposite(opts);

      // DontCare the canvas depth (unused: post is a fullscreen blit) while the
      // canvas pass the composite/FXAA/SGSR and the mirror inset drew into is
      // still open and bound, so a tiler drops the full-res D24 tile instead of
      // storing it (#13700). No sceneFBO round trip: its depth was stored at
      // the first post bind when a pass read it, invalidated at the resolve
      // when none did, or is the MSAA blit target — a bind here only closed
      // the canvas pass before this hint.
      if (_invDefault && core.outputFBO() === null) gl.invalidateFramebuffer(gl.FRAMEBUFFER, _INV_DEFAULT_DEPTH);

      core.gpuTimerEnd();
    }

    // Headless soft-present readback from the default framebuffer — the buffer the last
    // present() resolved into. SwiftShader resolves asynchronously, so without
    // the finish() the read repeats the previous frame and grade captures go stale.
    // `asked`: a caller is waiting to read these pixels (soft.js), so the
    // software-GL UI defer does not apply (#5380).
    function readbackLdrPixels(buf, w, h, asked) {
      if (!gl || !buf || w < 1 || h < 1) return false;
      try {
        if (!asked && typeof PerfGov !== "undefined" && PerfGov.softwareGlUiReadbackDefer && PerfGov.softwareGlUiReadbackDefer()) return false;
      } catch (_) { /* harness */ }
      try {
        gl.finish();
        gl.bindFramebuffer(gl.FRAMEBUFFER, null); /* glx-default-fb: reset only */
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf);
        return true;
      } catch (_) {
        return false;
      } finally {
        try { gl.bindFramebuffer(gl.FRAMEBUFFER, core.outputFBO()); } catch (_) { /* ctx lost */ }
      }
    }

    // ── REAR-VIEW MIRROR (js/render/shared/mirror-pass.js) ──────────────
    // The mirror camera renders into this small colour+depth target BEFORE the
    // main begin() (glx.js mirrorBegin/mirrorEnd — begin() binds it while
    // mirrorActive), and mirrorComposite draws it into the HUD rect of the
    // finished default framebuffer after the post chain, before the soft blit
    // reads it back. HDR (RGBA16F) exactly when the scene target is, so the
    // lit shaders write the same range they write into sceneTex.
    let mirFBO = null, mirTex = null, mirDepthRB = null, mirW = 0, mirH = 0, mirHdr = false;
    let mirDead = false, mirActive = false, mirProg = null, mirU = null, mirRect = null, mirFlip = true;
    const _mirRectScratch = [0, 0, 0, 0];   // mirRect points here (or is null); doubles, like TLX: no float32 rounding
    let mirRenders = 0, mirComposites = 0, mirGlass = 0, mirAllocs = 0;   // allocs: lifetime; mirRenders restarts on each (GPU hunt 3)
    // MIPMAPPED: the target is supersampled (js/render/shared/mirror-pass.js SS)
    // and minified into the HUD rect, so a plain LINEAR read skipped texels and
    // the image still shimmered. The chain is rebuilt in end(), right after the
    // pass and BEFORE the main one — the cockpit's live glass (glass() below)
    // samples it in that pass, the composite after it — with the OUTPUT
    // framebuffer bound, never while the texture is the draw target, and on a
    // spare unit (5, drawDecal's): unit 0 keeps the shadow map the lit pass
    // reads all frame. generateMipmap needs a colour-renderable,
    // filterable level 0: RGBA8 always is, RGBA16F is filterable in WebGL2 core
    // and mirrorTarget's completeness check has already proved it renderable —
    // so no getError probe (drainGlErrors owns that queue for the GPU gate).
    function mirrorMips() {
      gl.bindFramebuffer(gl.FRAMEBUFFER, core.outputFBO());
      gl.activeTexture(gl.TEXTURE5);
      gl.bindTexture(gl.TEXTURE_2D, mirTex);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.bindTexture(gl.TEXTURE_2D, null);
      gl.activeTexture(gl.TEXTURE0);
    }
    function mirrorFree() {
      if (mirFBO) gl.deleteFramebuffer(mirFBO);
      if (mirDepthRB) gl.deleteRenderbuffer(mirDepthRB);
      if (mirTex) gl.deleteTexture(mirTex);
      mirFBO = mirDepthRB = mirTex = null; mirW = mirH = 0; mirRenders = 0;
    }
    function mirrorTarget(w, h) {
      if (mirDead) return false;
      const hdr = postEnabled && colorType === gl.HALF_FLOAT;
      if (mirFBO && w === mirW && h === mirH && hdr === mirHdr) return true;
      mirrorFree();
      mirTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, mirTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, hdr ? gl.RGBA16F : gl.RGBA8, w, h, 0, gl.RGBA,
        hdr ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      // The chain ends at the last level mirrorMips' generateMipmap writes
      // (1 px on the long side), not GL's default 1000 (#4272 item 8).
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, Math.floor(Math.log2(Math.max(w, h))));
      gl.bindTexture(gl.TEXTURE_2D, null);
      mirDepthRB = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, mirDepthRB);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
      gl.bindRenderbuffer(gl.RENDERBUFFER, null);
      mirFBO = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, mirFBO);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, mirTex, 0);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, mirDepthRB);
      const st = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); /* glx-default-fb: reset only */
      if (st !== gl.FRAMEBUFFER_COMPLETE) {
        Log.warn("gfx", "GLX mirror framebuffer incomplete (0x" + st.toString(16) + ") — mirror off");
        mirrorFree(); mirDead = true;
        return false;
      }
      mirW = w; mirH = h; mirHdr = hdr; mirAllocs++;
      return true;
    }
    // The FBO binding begin() makes while a mirror pass is open (it binds the
    // env probe's the same way). mirrorActive is lowered by mirrorEnd FIRST.
    function bindMirrorTarget() {
      gl.bindFramebuffer(gl.FRAMEBUFFER, mirFBO);
      gl.viewport(0, 0, mirW, mirH);
    }
    const _MIR_GRADE_KNOBS = [["uContrast", "contrast"], ["uVibrance", "vibrance"], ["uSaturation", "saturation"],
      ["uTint", "tint"], ["uBlackLift", "blackLift"]];
    function mirrorComposite(opts) {
      if (!mirRect || !mirTex || !mirRenders || mirDead || !mirProg) return;   // mirProg: linked in setup()'s batch
      // The DEFAULT FRAMEBUFFER's own size — the present size under SGSR, the
      // render size otherwise. Not getPresentSize(): that reports the present
      // size with the upscale OFF too, and at a 0.5 render scale the mirror
      // landed at twice its coordinates, mostly off the canvas (counted as
      // composited all the same — hud-mirror.spec.js reads the pixels).
      const cw = gl.drawingBufferWidth, ch = gl.drawingBufferHeight;
      const ov = core.outputViewport(cw, ch);
      const ox = ov[0], oy = ov[1], ow = ov[2], oh = ov[3];
      const x = ox + Math.round(mirRect[0] * ow), w = Math.round(mirRect[2] * ow);
      const h = Math.round(mirRect[3] * oh), y = oy + oh - Math.round(mirRect[1] * oh) - h;
      if (w < 2 || h < 2) return;
      const CT = opts && opts.tune;
      gl.bindFramebuffer(gl.FRAMEBUFFER, core.outputFBO());
      gl.viewport(x, y, w, h);
      gl.disable(gl.DEPTH_TEST);
      setBlend(false);
      usePost(mirProg, true);   // mirrorTarget is exact-size, never the main scene's square cover
      bindVAO(core.skyVAO);   // POST_VS is a gl_VertexID triangle; WebGL2 still wants a VAO
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, mirTex);
      gl.uniform1i(mirU.uTex, 0);
      gl.uniform1f(mirU.uHdr, mirHdr ? 1 : 0);
      gl.uniform1f(mirU.uExposure, opts && opts.exposure !== undefined ? opts.exposure : 1.0);
      gl.uniform1f(mirU.uWhitePoint, PostCommon.knob(CT, "whitePoint"));
      gl.uniform1f(mirU.uAcesA, PostCommon.knob(CT, "acesA"));
      gl.uniform1f(mirU.uAcesB, PostCommon.knob(CT, "acesB"));
      gl.uniform1f(mirU.uAcesC, PostCommon.knob(CT, "acesC"));
      gl.uniform1f(mirU.uAcesD, PostCommon.knob(CT, "acesD"));
      gl.uniform1f(mirU.uAcesE, PostCommon.knob(CT, "acesE"));
      gl.uniform1f(mirU.uFlip, mirFlip ? 1 : 0);
      // The composite's colour grade + dither inputs (COLOUR_GRADE / DITHER_LSB).
      const grade = opts && opts.grade;
      const gSh = grade && grade.shadow ? grade.shadow : _ONE3, gHi = grade && grade.hi ? grade.hi : _ONE3;
      gl.uniform3f(mirU.uGradeShadow, gSh[0], gSh[1], gSh[2]);
      gl.uniform3f(mirU.uGradeHi, gHi[0], gHi[1], gHi[2]);
      gl.uniform1f(mirU.uGradeStr, grade && grade.str !== undefined ? grade.str : 0);
      for (const k of _MIR_GRADE_KNOBS) gl.uniform1f(mirU[k[0]], PostCommon.knob(CT, k[1]));
      gl.uniform1f(mirU.uGrainTime, F.time);
      // The composite's HDR grade inputs (HDR_GRADE, #7673): the same knobs and the same off-neutral gate.
      const kn = (n) => PostCommon.knob(CT, n);
      gl.uniform4f(mirU.uTone0, kn("blacks"), kn("shadows"), kn("midtones"), kn("highlights"));
      gl.uniform4f(mirU.uTone1, kn("whites"), kn("toe"), kn("shoulder"), 0);
      gl.uniform3f(mirU.uLift, kn("liftR"), kn("liftG"), kn("liftB"));
      gl.uniform3f(mirU.uGamma, kn("gammaR"), kn("gammaG"), kn("gammaB"));
      gl.uniform3f(mirU.uGain, kn("gainR"), kn("gainG"), kn("gainB"));
      gl.uniform1f(mirU.uHdrGradeOn, PostCommon.hdrGradeOn(CT) ? 1 : 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      bindVAO(null);
      gl.enable(gl.DEPTH_TEST);
      gl.viewport(ov[0], ov[1], ov[2], ov[3]);
      mirComposites++;
    }
    // THE COCKPIT'S LIVE GLASS (gfx.js drawMirrorGlass; glx.js forwards here):
    // the mirror target mapped onto the housings' glass INSIDE the main pass —
    // DECAL_VS's pos/nrm/uv layout (createTexMesh), MIRROR_GLASS_FS unlit and
    // opaque, depth written, alpha 1 written (the SSR "not car paint" tag), both
    // faces. drawDecal cannot do it: lit, alpha-discarded, alpha masked.
    // false = nothing to show, and the caller lays the sky-tint fallback: no
    // image yet, a dead target, flip false (the broadcast PiP owns the target),
    // or a mirror pass still open (sampling the bound target is a feedback loop).
    // The texture rides spare unit 5 like drawDecal's; unit 0 stays the shadow map.
    let glassProg = null, glassU = null, glassFailed = false;
    function mirrorGlass(mesh, model, _opts) {   // _opts: the shared slot; unread, as in TLX/WGX
      if (mirActive || mirDead || !mirTex || !mirRenders || !mirFlip || !mesh || !mesh.vao || !mesh.count || !model || core.ctxGone()) return false;
      if (!glassProg || glassFailed) return false;   // linked in setup()'s batch
      useProg(glassProg);
      gl.uniformMatrix4fv(glassU.uModel, false, model);
      gl.uniformMatrix4fv(glassU.uViewProj, false, F.viewProj);
      gl.activeTexture(gl.TEXTURE5);
      gl.bindTexture(gl.TEXTURE_2D, mirTex);
      gl.uniform1i(glassU.uTex, 5);
      gl.activeTexture(gl.TEXTURE0);   // unit 0 active again, still bound to the shadow map
      setBlend(false);
      setDepthMask(true);
      setCull(false);
      gl.colorMask(true, true, true, true);
      bindVAO(mesh.vao);
      gl.drawElements(gl.TRIANGLES, mesh.count, mesh.indexType, 0);
      setCull(true);
      mirGlass++;
      return true;
    }
    const mirror = {
      begin(w, h) { if (!mirrorTarget(w, h)) return false; mirActive = true; return true; },
      // The mirror's depth is dead once its pass ends (begin() clears it next frame): DontCare it so a tiler
      // never stores it, as TLX and WGX discard theirs (#5777 R12). Before mirrorMips rebinds the output.
      end() {
        if (!mirActive) return;
        mirActive = false; mirRenders++;
        if (_invFbo && mirFBO) { gl.bindFramebuffer(gl.FRAMEBUFFER, mirFBO); gl.invalidateFramebuffer(gl.FRAMEBUFFER, _INV_DEPTH); }
        mirrorMips();
      },
      abort() { mirActive = false; },   // a pass whose begin() threw: nothing rendered, so no mip chain and no render count
      // Quit-to-menu (#4219): free the target; the next begin() re-allocates it through mirrorTarget. Never mid-pass.
      release() { if (mirActive) return false; mirrorFree(); return true; },
      active: () => mirActive,
      bindTarget: bindMirrorTarget,
      // Called every frame: fill the scratch, never mint an array (TLX mirrorRect does the same).
      rect(r, flip) { mirRect = r && r.length === 4 ? _mirRectScratch : null; if (mirRect) for (let i = 0; i < 4; i++) mirRect[i] = +r[i] || 0; mirFlip = flip !== false; },
      composite: mirrorComposite,
      glass: mirrorGlass,
      state: () => ({ ready: !!mirTex && mirRenders > 0, dead: mirDead, w: mirW, h: mirH, hdr: mirHdr,
        renders: mirRenders, allocs: mirAllocs, composites: mirComposites, glass: mirGlass, rect: mirRect ? mirRect.slice() : null, flip: mirFlip }),
    };

    function invalidateUniformCache() {
      for (const k in _compUf) delete _compUf[k];
    }

    const programsReady = setup();
    const requestedSamples = msaaSamples;
    postEnabled = programsReady;
    Log.info("gfx", "GLX post init on=" + (postEnabled ? 1 : 0));

    return {
      enabled: () => postEnabled,
      // The gfx.js contract for this is "the scene buffer is float (HDR)" —
      // which is only true while the post chain is actually in use. When
      // setup()/createTargets() fall back to direct rendering the frame goes
      // to the 8-bit default framebuffer, whatever the extension said.
      hdrOk: () => postEnabled && colorType === gl.HALF_FLOAT,
      msaa: () => msaaSamples,
      // SGSR1 linked — glx wantSpatialUpscale() also requires this so a failed
      // shader never leaves a present-size canvas with a render-size viewport.
      // …AND post must be ON: reporting ready on the link alone let glx size the
      // canvas to PRESENT size on frames that never run the upscale, so with
      // post disabled the scene was drawn at render size into a present-size
      // canvas and letterboxed. (These two stay adjacent — a unit test reads
      // the pair to prove SGSR links only on request: boot via setup()'s batch,
      // a toggle via ensureSpatial's own window, #13706.)
      ensureSpatial,
      spatialOk: () => !!sgsrProg && postEnabled,
      createTargets,
      bindSceneTarget,
      present,
      readbackLdrPixels,
      invalidateUniformCache,
      postPath: () => _lastPath,
      mirror,
    };
  }

  // Sky size knobs (sun disc, star, moon disc) scale smoothstep edges and
  // radii: 0 or a negative from a hand-edited preset makes degenerate edges.
  // Floored at 1e-3 like WGSL (wgsl-chunks.js sunDiscSize/starSize/moonDiscSize)
  // and TLX (tsl-sky.js); undefined resolves to the shipped 1 (#10308).
  const SKY_SIZE_FLOOR = 1e-3;
  function skySize(v) { return Math.max(v !== undefined ? v : 1, SKY_SIZE_FLOOR); }

  return { init, uf1, ufI, ufM4, uf3, uf4, uf2, skySize };
})();
Object.freeze(GLXPost);
