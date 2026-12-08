/* Apex 26 — TLXShaders.lit: the TSL lit-shader core for the TLX backend (M3).
 *
 * A 1:1 port of js/render/glx/shaders/glsl-lit.js (the GLSL source of truth) into
 * three.js TSL nodes: all 15 procedural track materials + the car surface ids
 * (20-27, including MIRROR chrome), the FLAG cloth-wave vertex displacement, hemisphere ambient +
 * lambert sun + GGX specular (soft-clipped), the 32-lamp spot loop with GGX +
 * clearcoat lobes, cloud shadows, wetness, the analytic clearcoat env mirror,
 * metallic-flake sparkle, emissive/hdrTag over-white glow, and the full fog
 * stack (height fog + sun in-scatter + fogTint + lamp-fog Reinhard + ground
 * mist). Constants are lifted verbatim from glsl-lit.js — line refs in comments.
 *
 * M4: sun/car/lamp SHADOW-MAP sampling is live — a 1:1 port of glsl-lit.js
 * sampleShadow() + the in-loop lamp shadow (the uLampShadowOn branch), fed by
 * tlx-shadow.js depth targets through ctx.shadow. Depth taps compile to
 * hardware-compare sampler2DShadow on the WebGL backend via TSL's
 * texture(...).compare(z); shadow-map UVs are passed in three's WebGPU
 * convention (y flipped once here; the texture node's flipY re-flips on the
 * GL backend — the same double-flip three's own shadow code relies on).
 *
 * PCSS blocker search HAS landed on WebGPU (textureLoad depth) and desktop
 * WebGL2 (R16F TSL.depth color — texelFetch is legal on a color texture).
 * The sun branch scales R = mix(1.5, 6.0, pen) from the receiver-blocker
 * gap. Phones and software WebGL2 have no blocker — they scale that same
 * R=3 by pcssPen/80 (identity at the shipped def) so SHADOW SOFTEN stays
 * live. Not distance-based PCSS on that path.
 *
 * M9 (the live env CUBE probe) HAS landed and is no longer stubbed: tlx.js
 * builds the cube target and drives setEnvStr() from the probe-ready state,
 * and the clearcoat mirror below blends the real cube fetch.
 *   - SSR car-paint ALPHA TAG (M8): written when ctx.ssrTag is set — the
 *     post chain's offscreen HDR target carries it to the composite's SSR.
 *     Without a chain (direct to canvas) the tag stays off (the M3 rule).
 *
 * SHAPE CONTRACT (see tlx.js header): publishes a FACTORY,
 *     TLXShaders.lit = (THREE, TSL, ctx) => ({ makeMaterial, makeViz,
 *                                              uniforms, updateFrame, ... })
 * ctx = { chunks } from TLXShaders.chunks(THREE, TSL). NEVER touches THREE or
 * TSL at script eval — three exists only inside TLX.create().
 *
 * STANDING RULE (critical — the spike's black-lamp landmine)
 * TSL emits a cached property chain (normalWorld -> normalView ->
 * v_normalViewGeometry, positionWorld -> ...) at its FIRST USE SITE. If that
 * first use sits inside an If/ElseIf branch, the chain's assignments strand in
 * that branch and every out-of-branch consumer silently reads an uninitialized
 * local — black/garbage output on the WebGL backend, no error. Therefore:
 * EVERY shared varying-derived node (normalWorld, positionWorld, attributes,
 * camera-relative chains) gets an UNCONDITIONAL Fn-BODY .toVar() ANCHOR before
 * any conditional use. Anchors must be Fn-body statements (a .toVar() outside
 * an Fn body also emits at first use — measured in the spike, not guessed).
 * See spike/three-spike.js applyMaterial "PORT FRICTION".
 */
"use strict";

(function () {
  // Slot counts live in LightBudget (js/render/shared/light-budget.js): MAX 48,
  // LITE 16 — read at factory time so this file evaluates without it.
  // iOS Safari rendered NOTHING on the lit path at 48. WebGL2's fragment floor
  // is 224 vec4 ROWS and a uniform array is always VERTICAL — vec3[48] costs 48
  // rows, not 12 (webgl2fundamentals, "WebGL2 Cross Platform Issues"). So
  // lampPos/Col/Dir + lampGeo alone are 4 x 48 = 192 of 224, leaving 32 for
  // every matrix, fog, sun and material uniform (a mat4 is 4). glx.js records
  // the same 192 and squeaks under with a lean hand-written shader; three/TSL
  // adds its own block on top and goes OVER, so the shader fails to LINK and
  // every lit surface draws nothing — while textured/emissive ones still draw.
  // 16 lamps = 64 rows (LightBudget.LITE). Same _liteGpu gate as antialias/outputType in tlx.js.

  function lit(THREE, TSL, ctx) {
    // Read from ctx so the cap is decided at factory time, BEFORE the TSL graph
    // is built: the Loop bounds and the CPU-side arrays must agree, and both
    // read this one binding.
    const MAX_LIGHTS = (ctx && ctx.maxLights > 0) ? (ctx.maxLights | 0) : LightBudget.MAX;
    // frame.wetnessSegs length (WeatherArc.WET_SEGS; tests/unit/tlx-sector-wetness.test.mjs pins the match).
    const WET_SEGS = 24;
    // The drying line's knot count and shape (WeatherArc GROOVE_N / DRYLINE_K / DRYLINE_W; the same test pins them).
    const GROOVE_N = 12, DRYLINE_K = 0.6, DRYLINE_W = 2.2;
    const {
      Fn, If, Loop, Break, uniform, uniformArray, renderGroup, attribute, varying, texture, cubeTexture,
      textureLoad, ivec2,
      float, int, vec2, vec3, vec4, mrt,
      positionWorld, positionGeometry, positionLocal, normalLocal, normalWorld, normalWorldGeometry,
      cameraPosition, frontFacing,
      fract, floor, mod, dot, cross, mix, smoothstep, step, clamp, pow, exp, sqrt,
      abs, max, min, normalize, length, reflect, select, sin, cos,
      dFdx, dFdy, fwidth,
    } = TSL;
    const { hash21, vnoise, vnoiseGrad, ignoise, smoothstepDown, luma601 } = ctx.chunks;
    // EXTREME CAR SURFACE (GfxQuality feature carSurf; js/render/three/tsl-carsurf.js), read ONCE per factory. Null
    // (the feature off, the file absent, or a builder that throws) builds no node: today's program exactly.
    const CSN = (() => {
      try { return typeof TLXCarSurf !== "undefined" && TLXCarSurf.enabled() ? TLXCarSurf.nodes(TSL, ctx.chunks) : null; } catch (_) { return null; }
    })();
    // ROAD NORMAL V2 (default ON; apex26.tlxRoadNormalV2=0 restores the old
    // shader exactly, for an A/B): the near micro-normal and the ASPHALT bump
    // take each octave's ANALYTIC gradient (vnoiseGrad, 4 hashes) instead of a
    // 3-vnoise finite difference whose 0.22 step spans 0.86-5.7 lattice cells on
    // every octave but one, i.e. a difference of unrelated values, not a slope.
    // The per-octave weights below match the old perturbation's RMS (measured
    // over 4e5 samples), so the relief keeps its amplitude; the pattern changes.
    const ROAD_NORMAL_V2 = TLXUtil.latchOn("apex26.tlxRoadNormalV2");
    const SHARED_TEX = !(ctx && ctx.sharedUniforms === false) && TLXUtil.latchOn("apex26.tlxSharedTex");
    // ONE base node per shadow map; the PCF taps are its .sample() clones. With
    // vendor patch 10 the clones share the base's flipY uniform, so a map's 4-8
    // taps cost one per-object update on three's WebGL2 backend, not one each.
    // setUpdateMatrix(false): the taps pass explicit UVs, never the uv matrix.
    const shadowMapNode = (tex) => texGroup(texture(tex).setUpdateMatrix(false));
    // B14 (perf hunt 3 R2, lane TLX-2) — THE LIT TEXTURES IN renderGroup. Each sat in three's per-object
    // group, so every render object of every pass walked ~8-11 texture bindings; in the shared group the
    // first object of a render() call does it (vendor PATCHES.md §13 makes a texture binding keyable there
    // and lets .sample()/.compare() clones keep the group). Every .value swap here (setEnvCube around a
    // probe face, setMaterialMaps, updateFrame's setLampBake) lands between render() calls. Rides
    // SHARED_UNIFORMS' ctx switch; apex26.tlxSharedTex=0 restores the per-object textures alone.
    function texGroup(n) { return SHARED_TEX && n ? n.setGroup(renderGroup) : n; }

    // r184 NodeMaterial.customProgramCacheKey() hashes child-node ids, and
    // MeshBasicNodeMaterial.lights defaults TRUE. setup() mints a fresh
    // wrapper graph on every NodeBuilder miss, the key changes, the next
    // mesh misses again — a Monza load compiled 593 unique vertex programs
    // whose GLSL differed only in `NodeUniforms<id>` names (measured
    // 2026-08-17, ~60 s inside getProgramParameter). We do not use three's
    // lights (colorNode is the whole shader). A stable key + lights=false
    // lets the node-builder cache hit across every mesh that shares a
    // program family (lit vs lit-chunked).
    function pinProgram(m, key) {
      m.lights = false;
      // Lit already does its own fog / albedo. three's NodeMaterial fog
      // (default true) and vertexColors would run on top of colorNode and
      // double-darken bodywork; premultiply would then scale that by the
      // SSR tag if it ever leaked back into opacity.
      m.fog = false;
      m.vertexColors = false;
      m.premultipliedAlpha = false;
      // Key must change when mrtNode is armed: HDR writes 2 attachments,
      // env cube / canvas write 1. A pinned constant key would reuse the
      // wrong program and fail WebGPU validation on the cube.
      m.customProgramCacheKey = () => key + (m.mrtNode
        ? (m.userData.tlxKeepSsrTag ? "-mrt-keep" : "-mrt") : "");
    }

    // M4: the tlx-shadow.js subsystem (null/absent -> no shadow code is
    //    built and uShadowStr stays 0, the M3 look). Sun sampling is gated on
    //    the sun map existing; car/lamp blocks on their (desktop-only) maps —
    //    the mobile tier never compiles them, mirroring GLX's always-bound-
    // texture trick without needing dummy bindings.
    const SHD = (ctx.shadow && ctx.shadow.S) ? ctx.shadow : null;
    // M8: capability to emit SSR receiver tags on a separate MRT attachment.
    // Independent of initial post success: retry may create that target later.
    // setSsrMrt arms compatible passes only; canvas alpha remains real opacity.
    const SSR_TAG = !!ctx.ssrTag;
    // M9: the live env-probe cube (tlx.js CubeRenderTarget.texture), bound at
    // factory time. Null (no probe target) keeps the analytic-gradient mirror
    // ONLY — the pre-M9 look. A JS-level guard, so the cube fetch is absent
    // from the compiled program when there's no cube (no dummy binding needed).
    // ONE shared cube node across every material variant (like the U.* uniform
    // nodes): tlx.js swaps its .value to a black dummy cube while rendering
    // INTO the probe (the env pass draws glass, an envSurface — sampling the
    // live cube there would be a texture feedback loop; GLX's dummy-cube guard,
    // js/render/glx/glx.js). cubeTexture(base, dir, lod) clones per use with
    // referenceNode = base (three.js CubeTextureNode), so the swap covers
    // every variant. CubeTextureNode has no .uv() — that is a 2D TextureNode
    // setter and threw on every chrome/env surface.
    const ENV_CUBE = ctx.envCube || null;
    // The base carries a constant direction: every tap is a clone with its own
    // R, but the builder still sets the base up (the clones' referenceNode),
    // and a base with no uv emitted CubeTextureNode's default reflectVector —
    // a dead per-fragment normalView/reflect/mat4 chain plus two varyings.
    const envCubeNode = ENV_CUBE ? texGroup(cubeTexture(ENV_CUBE, vec3(0.0, 1.0, 0.0))) : null;
    // envAll (EXTREME; GfxQuality.feature, decided in tlx.js and passed as ctx.detail): world glass, metal and wet
    // road take the live cube at full strength (U.envWorld, the probe's ready bit) with a roughness-aware mip
    // (sqrt(rough) x ENV_LODS) and a longer reach. Absent, the env blocks below are today's program exactly.
    const ENV_ALL = !!(envCubeNode && ctx.detail && ctx.detail.envAll);
    const ENV_LODS = ENV_ALL ? Math.max(1, Math.min(10, +ctx.detail.envLods || 7)) : 0;
    // APEX aerialPersp (#7919, D4 A): haze hue from the sky gradient, luminance pinned to uFogColor.
    const AERIAL_PERSP = !!(ctx && ctx.aerialPersp);
    const shadowOn = !!(SHD && SHD.S.enabled && SHD.sunTex);
    const carShadowOn = !!(shadowOn && SHD.S.carEnabled && SHD.carTex);
    // APEX shadowUhd (#7919 m6): tlx-shadow.js sets this only with GfxQuality.feature("shadowUhd") and float32-filterable. Off builds today's taps.
    const SHADOW_UHD = !!(SHD && SHD.shadowUhd);
    // APEX wetHi (#7919 m4, D6 A: TLX only): film ripples, a glassier pool, the puddle in the SSR tag (tsl-post.js).
    const WET_HI = (() => { try { return GfxQuality.feature("wetHi") === true; } catch (_) { return false; } })();
    const uhdPt = (i) => { const r = Math.sqrt((i + 0.5) / 24) * 1.2, a = i * 2.39996322972865332; return [r * Math.cos(a), r * Math.sin(a)]; }; // Vogel disk, radius 1.2; far 16, near 24
    const blk16 = (btap) => { const g = [-1, -1 / 3, 1 / 3, 1]; let z = btap(g[0], g[0]); for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) if (x || y) z = min(z, btap(g[x], g[y])); return z; };
    const lampShadowOn = !!(shadowOn && SHD.S.lampEnabled && SHD.lampTex);
    // GRAPHICS: EXTREME shadow extras (tlx-shadow-math.js csmMath, through shadowSys.x): JS gates, so with both off no
    // node below exists and every lit program is the pre-extras one. CSMX = 2 far sun cascades, LAMPXX = 2 more lamps.
    const SHX = SHD && SHD.x ? SHD.x : null;
    const CSMX = !!(shadowOn && SHX && SHX.csmN >= 2 && SHX.csmTex[0] && SHX.csmTex[1]);
    const LAMPXX = !!(lampShadowOn && SHX && SHX.lampN >= 2 && SHX.lampTex[0] && SHX.lampTex[1]);
    const PI = 3.14159265359;

    /* frame + tune uniforms
     * One shared set of NODE descriptors across every material variant (tlx.js
     * calls updateFrame(frame) once per begin()). The GPU side is a different
     * matter: a TSL uniform() defaults to objectGroup, and three clones every
     * non-shared bind group PER RENDER OBJECT (NodeBuilderState.createBindings),
     * so until the setGroup(renderGroup) loop after this block every pooled mesh
     * owned its own ~4 KB copy of these values, re-uploaded per object per pass
     * (a full bufferData on the WebGL2 backend). See the loop below.
     * Defaults MUST mirror LightTune.TUNE_DEFS (js/lighting/knobs.js) exactly
     * like js/render/glx/glx.js — a missing tune object renders the shipped look. */
    const U = {
      sunDir:      uniform(new THREE.Vector3(0.4, 0.8, 0.4)),
      sunColor:    uniform(new THREE.Vector3(1.0, 0.98, 0.9)),
      ambSky:      uniform(new THREE.Vector3(0.3, 0.32, 0.36)),
      ambGround:   uniform(new THREE.Vector3(0.2, 0.19, 0.18)),
      skyZenith:   uniform(new THREE.Vector3(0.18, 0.40, 0.78)),
      skyHorizon:  uniform(new THREE.Vector3(0.62, 0.74, 0.88)),
      fogColor:    uniform(new THREE.Vector3(0.04, 0.04, 0.06)),
      fogDensity:  uniform(0.0),      // frame.fogDensity * tune.fogDensityMul (def 1)
      fogHeight:   uniform(0.0),      // tune.fogHeight ?? frame.fogHeight (TUNE def 0.018; frame-driven)
      groundMist:  uniform(0.0),      // frame.groundMist * tune.mistDensity (def 1)
      // THE PAINTED PIT LANE: (entry s, window length, pit side, lap length).
      // Length 0 = no lane, which is what roadMarkings tests. Mirror of GLX
      // uPitLane / WGX U.pitLane.
      pitLane:     uniform(new THREE.Vector4(0, 0, 1, 1)),
      // YOUR box: (through, halfLen, 0, 0). Zero halfLen = no box, the same
      // length-0-means-absent convention pitLane.y uses.
      pitBox:      uniform(new THREE.Vector4(0, 0, 0, 0)),
      lampFog:     uniform(0.0),      // frame.lampFog (0 = day/off)
      wetness:     uniform(0.0),
      rain:        uniform(0.0),      // frame.rain — rain FALLING (0..1): the puddle ripples. GLX uRain.
      specKnee:    uniform(4.0),      // SUN GLINT RANGE knob: sun-specular soft-clip asymptote. GLX uSpecKnee.
      time:        uniform(0.0),      // frame.time — drives FLAG wave + cloud drift (deterministic with the game clock)
      // WIND (knobs windDir / windSpeed): xy = unit direction in world xz, z =
      // speed scale. Read by vertexMotionNode — the foliage sway. GLX uWind.
      wind:        uniform(new THREE.Vector3(0.819, 0.574, 1.0)),
      cloudCover:  uniform(0.0),
      cloudSpeed:  uniform(1.0),
      // LIGHTING TUNER knobs (TUNE_DEFS defs in comments)
      bounceK:        uniform(0.04),  // LAMP BOUNCE
      mistShare:      uniform(1.5),   // MIST GLOW SHARE
      lampFogClip:    uniform(0.7),   // FOG GLOW CLIP
      glowAmp:        uniform(2.3),   // EMISSIVE GLOW
      bloomBoost:     uniform(0.6),   // NEON & LENS BLOOM (neonBoost)
      keyMul:         uniform(1.0),   // KEY LIGHT (SUN)
      fogTint:        uniform(0.0),   // FOG WARM / COOL
      mistHeight:     uniform(0.30),  // MIST HEIGHT BAND
      shadowTintAmt:  uniform(0.0),   // SHADOW COOLNESS
      wetDark:        uniform(1.0),   // WET ROAD DARKEN
      puddles:        uniform(1.0),   // PUDDLES (standing-water growth; js/render/shared/puddles.js). GLX uPuddles.
      cloudShadowDim: uniform(0.80),  // CLOUD SHADOW DEPTH
      carSunGlint:    uniform(12.0),  // PAINT SUN GLINT
      carSparkle:     uniform(1.6),   // METALLIC SPARKLE
      fogSunCore:     uniform(0.6),   // FOG SUN CORE
      lampNearClamp:  uniform(4.0),   // LAMP NEAR CLAMP
      windowSunFlash: uniform(1.0),   // WINDOW SUN FLASH
      skyRimGlow:     uniform(1.0),   // SKY RIM GLOW
      ambContactDark: uniform(1.0),   // AMBIENT CONTACT DARK
      lampWallSpill:  uniform(1.0),   // LAMP WALL SPILL
      envStr:         uniform(0.0),   // live env-probe strength; set by setEnvStr() from tlx.js begin()
      numLights:      uniform(0),
      lampCap:        uniform(MAX_LIGHTS),   // per-chunk lamp cap: MAX except in the mirror (mirror-pass E9)
      // M4 shadow uniforms (the litU.uShadow* uploads in glx.js; defaults mirror TUNE_DEFS)
      // shadowStr is the EFFECTIVE strength: knob × key-luminance fade (with
      // the MOON SHADOWS floor), computed CPU-side in updateFrame like GLX.
      shadowStr:      uniform(0.0),   // SHADOW DARKNESS (def 1.15) × key fade; 0 until a frame arrives
      shadowRange:    uniform(80.0),  // SHADOW DISTANCE (box half-size, m)
      shadowBias:     uniform(0.001), // SHADOW BIAS
      shadowTexel:    uniform(1 / 2048),
      shadowCtr:      uniform(new THREE.Vector3()),   // gliding fade anchor (frame.shadowCtr)
      // SHADOW SOFTEN (uPcssPen parity). Consumed by the blocker-search branch
      // below when the shadow system built its WebGPU blocker map
      // (SHD.blockerTex, tlx-shadow.js header); phones / software GL have no
      // blocker map and keep the fixed radius `R = 3.0`. Desktop WebGL2 and
      // WebGPU compile the blocker-scaled branch. pcssOn is
      // the RUNTIME gate (glx.js uPcss 1:1): updateFrame re-reads
      // S.pcssEnabled each frame so a live blocker failure degrades cleanly.
      pcssPen:        uniform(80.0),
      pcssOn:         uniform(0.0),
      lightVP:        uniform(new THREE.Matrix4()),
      carLightVP:     uniform(new THREE.Matrix4()),
      carShadowOn:    uniform(0.0),
      carBiasScale:   uniform(1.0),   // car map box/texel ratio (glsl-lit.js uCarBiasScale parity)
      lampShadowVP:   uniform(new THREE.Matrix4()),
      lampShadowOn:   uniform(0.0),
      lampShadowIdx:  uniform(-1.0),  // float compare vs the loop index (small ints are exact)
      // PER-CHUNK LAMPS (see LGRID below). The textures are allocated once at a
      // fixed size and re-filled per track bake, so their DIMENSIONS are
      // uniforms rather than compile-time constants: a track change must never
      // mint a new node graph (r184's program-cache-key trap, above).
      //   lgOrigin (gx0, gz0) — cell coords of the grid's first texel
      //   lgSize   (gw, gh)   — occupied extent, in cells
      //   lgCell              — world metres per cell (tlx-chunked build())
      //   lgIdxW              — idxTex width, for the 1-D -> 2-D unwrap
      //   lgOn                — 0 disables the whole path at runtime, without
      //                         recompiling: the knob going to 0, or a bake
      //                         that produced nothing.
      lgOrigin:       uniform(new THREE.Vector2(0, 0)),
      lgSize:         uniform(new THREE.Vector2(1, 1)),
      lgCell:         uniform(72.0),
      lgIdxW:         uniform(256.0),
      lgOn:           uniform(0.0),
      // BAKED LAMP POOLS (js/lighting/lamp-bake.js via setLampBake): the ground
      // light map's world extent, the per-frame lamp colour scale, and the switch.
      bakeOn:         uniform(0.0),
      bakeOrigin:     uniform(new THREE.Vector2(0, 0)),
      bakeSize:       uniform(new THREE.Vector2(1, 1)),
      bakeScale:      uniform(new THREE.Vector3(0, 0, 0)),
      bakeShCol:      uniform(new THREE.Vector3(0, 0, 0)),
      bakeGrid:       uniform(new THREE.Vector3(1, 1, 32)),   // tile atlas: (tilesX, tilesY, T)
      bakeAtlas:      uniform(new THREE.Vector2(1, 2)),       // atlas texture size (atlasW, 2 atlasH)
      // PER-CHUNK ROAD (frame.roadChunkLamps). The road is ONE plain mesh on
      // TLX, but the grid lookup below reads only world position, so the plain
      // variant can take it too: gated here by the knob and per draw by
      // tlxLgRoad (tlx.js sets it on the surfaceId-16 road draw only).
      lgRoad:         uniform(0.0),
    };
    // Lamp arrays: the flat stride-15 frame.lights record split by consumer,
    // exactly like js/render/glx/glx.js / the spike. geo = (rad, cosInner, cosOuter,
    // bleed). volW/glareW are godray/glow-pass fields — not consumed here.
    // dir.w = LIVE-ONLY (LampBake.liveOnlyAt: a lamp left out of the bake, so
    // it gets no step-aside); a vec3 array pads to vec4 anyway, so it is free.
    const lampPos = Array.from({ length: MAX_LIGHTS }, () => new THREE.Vector3());
    const lampCol = Array.from({ length: MAX_LIGHTS }, () => new THREE.Vector3());
    const lampDir = Array.from({ length: MAX_LIGHTS }, () => new THREE.Vector4(0, -1, 0, 0));
    const lampGeo = Array.from({ length: MAX_LIGHTS }, () => new THREE.Vector4(1, 0.8, 0.5, 0));
    U.lampPos = uniformArray(lampPos);
    // BAKED MATERIALS (TUNE_DEFS matTexMix, shipped 1.0 — the pack ships ON)
    // + per-layer world tile size. 17 entries so the array is indexable by MAT
    // id directly; 0 means "this material has no baked layer" and every sample
    // site tests it first.
    // WAS 0.0, on both this declaration and the updateFrame fallback below,
    // while TUNE_DEFS and the glx.js bindMaterialMaps() call both defaulted to
    // 1.0. A frame arriving with no `tune` object — or with matTexMix absent
    // from it — therefore rendered pure procedural on TLX and baked on GLX
    // from the same input, breaking the rule stated in the `frame` contract of
    // js/render/gfx.js that a backend's defaults MUST mirror TUNE_DEFS.
    // Defaulting ON is safe with no pack: matTexScale stays all-zero and every
    // sample site gates on it (and MAT_MAPS absent compiles none of this in).
    U.matTexMix = uniform(1.0);
    U.matTexScale = uniformArray(Array(17).fill(0));
    U.lampCol = uniformArray(lampCol);
    U.lampDir = uniformArray(lampDir);
    U.lampGeo = uniformArray(lampGeo);
    if (ctx.circuitSurfaces) U.silverstoneSurface = uniform(0.0);
    // PER-SECTOR ROAD WETNESS (#6909 phase 2): frame.wetnessSegs (WeatherArc.WET_SEGS
    // = 24 slots along the lap, segment i centred on lap fraction (i + 0.5) / 24)
    // and the lap length they span. The road samples them by its trk.s, so a
    // soaked sector ahead looks wet before the view car reaches it. wetLap 0 =
    // no array: every fragment reads the one global U.wetness, as before.
    // wetMax (max of U.wetness and every slot) is the UNIFORM gate of the wet
    // block and its hoisted derivatives, so a dry car facing a wet sector still
    // runs it and a dry lap still skips it.
    // PACKED vec4[6], not float[24]: a uniform array is vertical on WebGL2
    // (one 224-row floor, the lamp-budget note at the top), so 6 rows, not 24.
    const wetSegs4 = Array.from({ length: WET_SEGS / 4 }, () => new THREE.Vector4());
    U.wetSegs = uniformArray(wetSegs4);
    U.wetLap = uniform(0.0);
    U.wetMax = uniform(0.0);
    // THE DRYING LINE (#7743): the groove's 12 knot offsets (WeatherArc.grooveX at j / 12, packed vec4[3]) and
    // frame.wetnessGroove (0..1) — the lateral term of WeatherArc.wetnessAt, drawn on the road so the groove the
    // grip reads is the groove you see. grooveK 0 = no line (static weather, tuner pin, no knots).
    const grooveKn4 = Array.from({ length: GROOVE_N / 4 }, () => new THREE.Vector4());
    U.grooveKn = uniformArray(grooveKn4);
    U.grooveK = uniform(0.0);
    let grooveFilled = false;
    if (ctx.brakeSpill) U.brakeSpillCount = uniform(0.0);
    if (envCubeNode && ctx.garageProbeRequested) {
      U.garageBoxOn = uniform(0.0);
      U.garageBox = uniform(new THREE.Vector3(1, 1, 1));
      U.garageCentre = uniform(new THREE.Vector3());
    }
    if (ENV_ALL) U.envWorld = uniform(0.0);   // envAll: 1 while the live probe is sampleable (setEnvStr's 2nd arg)
    // SHARED FRAME BLOCK. Every member of U is written once per frame/pass
    // (updateFrame, setLampGrid, setEnvStr, setMaterialMaps) and never per
    // draw, so it belongs in three's render group: ONE uniform buffer per
    // material program, updated once per renderer.render(), instead of one
    // per render object updated per object per pass. A LOOP, not per-line
    // edits: three's _getBindGroup shares a group only when EVERY binding in
    // it carries the identical groupNode — and the group also holds three's
    // own camera uniforms — so a single omitted member would silently demote
    // camera + U back to per-object clones. renderGroup (once per render
    // call), not frameGroup: TLX renders the shadow maps, the optional env
    // faces and the scene in separate render() calls with updateFrame between
    // them. apex26.tlxSharedUniforms=0 (ctx.sharedUniforms=false) restores the
    // per-object layout for an A/B; UniformArrayNode → BufferNode → UniformNode,
    // so the lamp arrays take setGroup too.
    if (CSMX) {   // per-cascade VP; csmP = (half1, half2, biasK1, biasK2); csmOn = each map valid
      U.csmVP0 = uniform(new THREE.Matrix4()); U.csmVP1 = uniform(new THREE.Matrix4());
      U.csmP = uniform(new THREE.Vector4(240, 600, 1, 1)); U.csmOn = uniform(new THREE.Vector2(0, 0));
    }
    if (LAMPXX) {   // lampXP = (slot 0 frame.lights index, slot 1 index, slot 0 armed, slot 1 armed)
      U.lampXVP0 = uniform(new THREE.Matrix4()); U.lampXVP1 = uniform(new THREE.Matrix4());
      U.lampXP = uniform(new THREE.Vector4(-1, -1, 0, 0)); U.lampXTrack = uniform(new THREE.Vector2(-1, -1));
      U.bakeShColX0 = uniform(new THREE.Vector3(0, 0, 0)); U.bakeShColX1 = uniform(new THREE.Vector3(0, 0, 0));
    }
    // Track id of the mapped lamp. lampShadowIdx is a frame.lights slot; the per-chunk idx tex stores track ids.
    if (lampShadowOn) U.lampShadowTrack = uniform(-1.0);
    const SHARED_UNIFORMS = !(ctx && ctx.sharedUniforms === false);
    if (SHARED_UNIFORMS) for (const k in U) U[k].setGroup(renderGroup);

    /** begin(frame) -> uniform values. Mirrors the semantics of glx.js begin():
     * ambient scaled CPU-side by tune.ambientMul; keyMul/fog/mist knobs applied
     * where glx.js applies them; every default = TUNE_DEFS def.
     * uf1: GLX `_litUf` parity — skip a scalar `.value` write when it already
     * equals the resolved number. First begin() writes (constructor defaults
     * differ, or the node is still the TUNE_DEFS seed); later frames skip
     * unchanged LIGHTING TUNER knobs. Factory-scoped: no alloc per frame.
     * Color / Vector3 / Matrix4 lanes stay on `u.value.set` / `.fromArray`. */
    function uf1(u, v) {
      if (u.value !== v) u.value = v;
    }
    const _bakeShScr = [0, 0, 0];
    // mirror: tlx.js mirrorBegin's pass. SHD.S.lampIdx is a slot of the FORWARD
    // frame.lights; the mirror re-ranks its own list (FrameLights.viewLights), so
    // there it names another lamp: lamp shadow off (GLX glx.js _lampOn, #1281).
    // updateFrame's helpers live here, not in its body: it runs every frame
    // (and again for the mirror pass), and two fresh closures per call are
    // pure GC churn on the phone path (#3115 F8). _tuneT is the call's tune.
    let _tuneT = null;
    const _tk = (id) => PostCommon.knob(_tuneT, id);   // TUNE_DEFS supplies the default (post-common.js)
    const _s3m = (u, a, m) => { if (a) u.value.set(a[0] * (m ?? 1), a[1] * (m ?? 1), a[2] * (m ?? 1)); };
    // #6577 row 5: SPLIT IN TWO. updateFrameShared writes what every view of a frame shares (sun, sky, fog colour,
    // the tuner knobs); updateView what one view owns: the fog density (game.js thins it around begin() only), the
    // mirror's MIRROR_TUNE overrides (mirror-pass.js: carSunGlint, carSparkle, windowSunFlash, shadowStr), the shadow
    // block (shadowCtr falls back to the eye; the lamp slots are off in the mirror) and the lamp arrays. tlx.js
    // mirrorBegin runs both before the main begin() of the same frame, which then runs updateView only.
    /** frame.wetnessSegs / wetnessLap → U.wetSegs / wetLap / wetMax (see the U block). */
    function syncWetSegs(frame) {
      const segs = frame.wetnessSegs, lap = frame.wetnessLap;
      let mx = U.wetness.value;
      if (segs && segs.length === WET_SEGS && lap > 0) {
        for (let i = 0; i < WET_SEGS; i++) {
          const w = segs[i] > 0 ? segs[i] : 0;
          if (w > mx) mx = w;
          wetSegs4[i >> 2].setComponent(i & 3, w);
        }
        U.wetLap.value = lap;
      } else U.wetLap.value = 0;
      U.wetMax.value = mx;
      // Knot j is WeatherArc.grooveX(j / GROOVE_N) exactly (its smoothstep is 0 on a knot): filled once, fixed.
      const gk = frame.wetnessGroove, WA = typeof WeatherArc !== "undefined" ? WeatherArc : null;
      if (gk > 0 && U.wetLap.value > 0 && WA && WA.grooveX) {
        if (!grooveFilled) { for (let i = 0; i < GROOVE_N; i++) grooveKn4[i >> 2].setComponent(i & 3, WA.grooveX(i / GROOVE_N)); grooveFilled = true; }
        U.grooveK.value = gk < 1 ? gk : 1;
      } else U.grooveK.value = 0;
    }
    function updateFrame(frame, mirror) {
      updateFrameShared(frame);
      updateView(frame, mirror);
    }
    function updateFrameShared(frame) {
      const T = (frame && frame.tune) || null;
      _tuneT = T;
      const k = _tk, s3 = _s3m;
      s3(U.sunDir, frame.sunDir);
      s3(U.sunColor, frame.sunColor);
      setLampBake(frame.lampBake, frame.lampBakeScale);
      const ambM = k("ambientMul");
      s3(U.ambSky, PostCommon.frameDefault(frame, "ambientSky"), ambM);
      s3(U.ambGround, PostCommon.frameDefault(frame, "ambientGround"), ambM);
      s3(U.skyZenith, PostCommon.frameDefault(frame, "skyZenith"));
      s3(U.skyHorizon, PostCommon.frameDefault(frame, "skyHorizon"));
      s3(U.fogColor, PostCommon.frameDefault(frame, "fogColor"));
      uf1(U.fogHeight, T && T.fogHeight != null ? T.fogHeight
        : (frame.fogHeight != null ? frame.fogHeight : 0.0));
      U.groundMist.value = (frame.groundMist != null ? frame.groundMist : 0) * k("mistDensity");
      {
        const pl = frame.pitLane;
        U.pitLane.value.set(pl ? pl[0] : 0, pl ? pl[1] : 0, pl ? pl[2] : 1, pl ? pl[3] : 1);
        const pb = frame.pitBox;
        U.pitBox.value.set(pb ? pb[0] : 0, pb ? pb[1] : 0, 0, 0);
      }
      U.lampFog.value = frame.lampFog != null ? frame.lampFog : 0;
      if (U.silverstoneSurface) U.silverstoneSurface.value = frame.trackId === "silverstone" ? 1 : 0;
      U.wetness.value = frame.wetness != null ? frame.wetness : 0;
      syncWetSegs(frame);
      U.rain.value = frame.rain != null ? frame.rain : 0;
      U.time.value = frame.time != null ? frame.time : 0;
      if (_crowd && frame.crowdExcite != null) setCrowdExcite(frame.crowdExcite);   // CROWD LIFE (only once a crowd material exists)
      {
        const wd = k("windDir") * (Math.PI / 180);
        U.wind.value.set(Math.cos(wd), Math.sin(wd), k("windSpeed"));
      }
      U.cloudCover.value = PostCommon.frameDefault(frame, "cloud");
      U.cloudSpeed.value = PostCommon.frameDefault(frame, "cloudSpeed");
      uf1(U.bounceK, k("bounceK"));
      uf1(U.specKnee, k("specKnee"));
      uf1(U.mistShare, k("mistShare"));
      uf1(U.lampFogClip, k("fogClip"));
      uf1(U.glowAmp, k("glowAmp"));
      uf1(U.bloomBoost, k("neonBoost"));
      uf1(U.keyMul, k("keyMul"));
      uf1(U.fogTint, k("fogTint"));
      uf1(U.mistHeight, k("mistHeight"));
      uf1(U.shadowTintAmt, k("shadowTintAmt"));
      uf1(U.wetDark, k("wetDark"));
      uf1(U.puddles, k("puddles"));
      uf1(U.matTexMix, k("matTexMix"));   // TUNE_DEFS def (was 0.0 — see the declaration)
      uf1(U.cloudShadowDim, k("cloudShadowDim"));
      uf1(U.fogSunCore, k("fogSunCore"));
      uf1(U.lampNearClamp, k("lampNearClamp"));
      uf1(U.skyRimGlow, k("skyRimGlow"));
      uf1(U.ambContactDark, k("ambContactDark"));
      uf1(U.lampWallSpill, k("lampWallSpill"));
      U.envStr.value = 0;   // M9: overwritten by lit.setEnvStr() in tlx.js begin() from the probe-ready state
    }
    function updateView(frame, mirror) {
      const T = (frame && frame.tune) || null;
      _tuneT = T;
      const k = _tk;
      U.fogDensity.value = (frame.fogDensity || 0) * k("fogDensityMul");
      uf1(U.carSunGlint, k("carSunGlint"));
      uf1(U.carSparkle, k("carSparkle"));
      uf1(U.windowSunFlash, k("windowSunFlash"));
      // M4 shadow upload (1:1 with the litU.uShadow* block in glx.js)
      if (shadowOn) {
        uf1(U.shadowBias, k("shadowBias"));
        uf1(U.pcssPen, k("pcssPen"));
        U.pcssOn.value = SHD.S.pcssEnabled ? 1 : 0;
        // Key-luminance fade: cast shadows dissolve as the key dims toward
        // moonlight, floored by MOON SHADOWS × the clear-night factor
        // (frame.moonGate — clear-night moonK, or above 0.5 the knob itself
        // forcing the floor open regardless of weather) so bright clear moons
        // keep soft shadows.
        // A failed sun pass clears S.enabled and freezes the map + lightVP: read it every frame, or the lit shader
        // keeps sampling the last good map (ghost shadows). tlx-post's god-ray sun term already gates on S.enabled.
        U.shadowStr.value = SHD.S.enabled ? PostCommon.sunShadowStrength(frame, _tuneT) : 0;
        uf1(U.shadowRange, k("shadowRange"));
        U.shadowTexel.value = 1 / (SHD.sunSize || 2048);
        const _sc = frame.shadowCtr || frame.eye;
        if (_sc) U.shadowCtr.value.set(_sc[0], _sc[1], _sc[2]);
        // These matrices feed gated shadow samples. Copy the current producer matrix on
        // every active pass, including the first pass after the map becomes usable.
        const sunVisible = U.shadowStr.value > 0;
        if (sunVisible) U.lightVP.value.fromArray(SHD.S.lightVP);
        if (CSMX) {
          const C = SHD.S.csm;
          if (sunVisible && C.on) {
            if (C.valid[0]) U.csmVP0.value.fromArray(C.vp[0]);
            if (C.valid[1]) U.csmVP1.value.fromArray(C.vp[1]);
          }
          U.csmP.value.set(C.half[0], C.half[1], C.biasK[0], C.biasK[1]);
          U.csmOn.value.set(C.on && C.valid[0] ? 1 : 0, C.on && C.valid[1] ? 1 : 0);
        }
        if (carShadowOn) {
          if (sunVisible && SHD.S.carArmed) U.carLightVP.value.fromArray(SHD.S.carLightVP);
          U.carShadowOn.value = SHD.S.carArmed ? 1 : 0;
          U.carBiasScale.value = SHD.S.carBoxScale || 1;
        }
        if (lampShadowOn) {
          const _lampOn = SHD.S.lampArmed && !mirror;
          if (_lampOn) U.lampShadowVP.value.fromArray(SHD.S.lampLightVP);
          U.lampShadowOn.value = _lampOn ? 1 : 0;
          U.lampShadowIdx.value = SHD.S.lampIdx;
          const _trackOf = (idx) => {
            const fn = window.TLXShaders && window.TLXShaders.lampTrackIndex;
            return fn ? fn(frame.allLights, frame.lights, idx, frame.tailStart | 0) : -1;
          };
          if (U.lampShadowTrack) U.lampShadowTrack.value = _trackOf(SHD.S.lampIdx);
          const _sc = typeof LampBake !== "undefined" ? LampBake.shadowCol(frame, _lampOn ? SHD.S.lampIdx : -1, _bakeShScr) : _bakeShScr;
          U.bakeShCol.value.set(_sc[0], _sc[1], _sc[2]);
          if (LAMPXX) {
            const X = SHD.S.lampX, a = X.slots[0], b = X.slots[1];
            const on0 = !!(X.on && a.armed && !mirror), on1 = !!(X.on && b.armed && !mirror);
            if (on0) U.lampXVP0.value.fromArray(a.lightVP);
            if (on1) U.lampXVP1.value.fromArray(b.lightVP);
            U.lampXP.value.set(a.idx, b.idx, on0 ? 1 : 0, on1 ? 1 : 0);
            if (U.lampXTrack) U.lampXTrack.value.set(_trackOf(a.idx), _trackOf(b.idx));
            const hasLB = typeof LampBake !== "undefined";
            let c = hasLB ? LampBake.shadowCol(frame, on0 ? a.idx : -1, _bakeShScr) : _bakeShScr;
            U.bakeShColX0.value.set(c[0], c[1], c[2]);
            c = hasLB ? LampBake.shadowCol(frame, on1 ? b.idx : -1, _bakeShScr) : _bakeShScr;
            U.bakeShColX1.value.set(c[0], c[1], c[2]);
          }
        }
      }
      const L = frame.lights;
      const nL = L ? Math.min(MAX_LIGHTS, (L.length / 15) | 0) : 0;
      U.numLights.value = nL;
      const brakeCount = U.brakeSpillCount && L && nL === L.length / 15 ? frame.brakeSpillCount || 0 : 0;
      if (U.brakeSpillCount) U.brakeSpillCount.value = mirror ? 0 : brakeCount;
      // E9: the mirror's per-chunk cap (frame.mirrorLampCap, mirror-pass.js); every other pass runs uncapped.
      // lightsHi: frame.chunkLampCap trims the 48-lamp cells to the live cap (24 once shed) without a
      // recompile; absent or 0 (every detail-0 frame) the cap stays MAX_LIGHTS exactly as before.
      uf1(U.lampCap, mirror && frame.mirrorLampCap > 0 ? Math.min(MAX_LIGHTS, frame.mirrorLampCap)
        : frame.chunkLampCap > 0 ? Math.min(MAX_LIGHTS, frame.chunkLampCap) : MAX_LIGHTS);
      const hasLB = typeof LampBake !== "undefined";
      for (let i = 0; i < nL; i++) {
        const o = i * 15;
        lampPos[i].set(L[o], L[o + 1], L[o + 2]);
        lampCol[i].set(L[o + 3], L[o + 4], L[o + 5]);
        lampDir[i].set(L[o + 7], L[o + 8], L[o + 9], i >= nL - brakeCount ? 1 : hasLB ? LampBake.liveOnlyAt(L, o) : 0);
        lampGeo[i].set(L[o + 6], L[o + 10], L[o + 11], L[o + 12]);
      }
    }

    /* Fill the per-chunk lamp textures and switch the path on.
     *
     * Called by tlx.js when the bake changes (track, lamp set, or the PER-CHUNK
     * LAMPS knob) — never per frame: the lamps are baked per track and the chunk
     * bounds never move, which is the premise LampChunks is built on.
     *
     * setLampGrid(null) — or ANY input that will not fit the fixed textures —
     * leaves lgOn at 0, and every fragment keeps the global lamp set. That is
     * the picture TLX draws today, so a refusal here costs the feature and
     * nothing else. It matters more than usual because no software adapter can
     * show whether this path looks right.
     *
     * The stride-15 record is split exactly as updateFrame splits frame.lights
     * above — pos 0..2, col 3..5, rad 6, dir 7..9, cone 10..12 — so the two
     * sources cannot drift. */
    function setLampGrid(info) {
      if (!LGRID) return false;
      const off = () => { U.lgOn.value = 0.0; return false; };
      if (!info || !info.lights || !info.table || !info.grid) return off();
      const L = info.lights, t = info.table, g = info.grid;
      // The grid's concat: the table's plus the merged lists of shared cells
      // (LampChunks.buildGrid) — its offsets point into THAT array.
      const cat = g.concat || t.concat;
      const nLamps = (L.length / 15) | 0;
      if (!(nLamps > 0) || nLamps > LGRID.LAMPS) return off();
      if (cat.length > LGRID.IDXW * LGRID.IDXW) return off();
      if (!(g.gw > 0) || !(g.gh > 0) || g.gw > LGRID.G || g.gh > LGRID.G) return off();

      // The shader bounds cell reads by lgSize. Every active grid cell is overwritten,
      // and its indices reference only freshly packed lamps, including after a shrink.
      const lt = LGRID.lampTex.image.data;
      for (let i = 0; i < nLamps; i++) {
        const o = i * 15, r = i * 16;            // 4 texels x RGBA
        lt[r]      = L[o];     lt[r + 1]  = L[o + 1]; lt[r + 2]  = L[o + 2]; lt[r + 3]  = L[o + 6];
        lt[r + 4]  = L[o + 3]; lt[r + 5]  = L[o + 4]; lt[r + 6]  = L[o + 5]; lt[r + 7]  = 0;
        lt[r + 8]  = L[o + 7]; lt[r + 9]  = L[o + 8]; lt[r + 10] = L[o + 9];
        lt[r + 11] = typeof LampBake !== "undefined" ? LampBake.liveOnlyAt(L, o) : 0;   // LIVE-ONLY
        lt[r + 12] = L[o + 6]; lt[r + 13] = L[o + 10]; lt[r + 14] = L[o + 11]; lt[r + 15] = L[o + 12];
      }
      const it = LGRID.idxTex.image.data;
      it.set(cat);
      const gt = LGRID.gridTex.image.data;
      // ROW BY ROW, through the shared helper, never a linear copy: the bake's
      // row stride is g.gw (the occupied extent, a few dozen cells); the
      // texture's is LGRID.G (256, fixed). The shader below reads ivec2(cx, cz),
      // so a linear copy leaves every row but the first a zero pair and the
      // per-chunk lamp path silently falls back to the global lamp set. See LampChunks.blitGrid for why this lives there.
      // typeof: this file is evaluated standalone by the node tests, where the
      // shared island is not loaded. Refusing the path is the documented
      // fallback (see this function's header); throwing would take the frame.
      if (typeof LampChunks === "undefined" || !LampChunks.blitGrid(g, gt, LGRID.G)) return off();
      LGRID.lampTex.needsUpdate = LGRID.idxTex.needsUpdate = LGRID.gridTex.needsUpdate = true;
      U.lgOrigin.value.set(g.gx0, g.gz0);
      U.lgSize.value.set(g.gw, g.gh);
      U.lgCell.value = info.cell > 0 ? info.cell : 72.0;
      U.lgIdxW.value = LGRID.IDXW;
      U.lgOn.value = 1.0;
      return true;
    }

    /* Refresh ONLY the lamp colours of an installed grid (texel 1 of each lamp).
     * The bake above is once per track, but colour is the one lane that moves:
     * the switch-on warm-up, the twilight ramp, flicker and LAMP LEVEL all
     * rewrite allLights rgb in place (frame-lights.js, signalled by
     * allLightsGen). Without this the grid kept whatever colour the lamps had
     * on the bake frame — mid warm-up at race start — so every per-chunk
     * surface (and, since PER-CHUNK ROAD, the road) stayed dim for the whole
     * race. WGX re-uploads on the same signal. */
    function setLampGridColors(L) {
      if (!LGRID || !(U.lgOn.value > 0.5) || !L) return false;
      const nLamps = Math.min((L.length / 15) | 0, LGRID.LAMPS);
      const lt = LGRID.lampTex.image.data;
      for (let i = 0; i < nLamps; i++) {
        const o = i * 15, r = i * 16 + 4;
        lt[r] = L[o + 3]; lt[r + 1] = L[o + 4]; lt[r + 2] = L[o + 5];
      }
      LGRID.lampTex.needsUpdate = true;
      return true;
    }

    /* BRDF leaves (js/render/glx/shaders/glsl-lit.js) — plain node composition, inlined */
    // LAYOUT, not style. Each lobe (lamp, lamp clearcoat, sun, sun clearcoat)
    // and both env Fresnels inlined its own copy, and the fx program inlined
    // the set again. Pure arguments only — the same rule as apexMatBumpHeight.
    // GGX_A_MIN (#7604, #7437 row 3, D2 A): the 1e-6 floor below engages under a = 0.02375
    // (roughness 0.154) and there made smoother surfaces DIMMER (a puddle at 0.02 peaked at
    // 0.16, not 2e6). Floor a just above it: bit-identical for every a >= 0.024, and the
    // peak never falls as a surface gets smoother. Same constant in GLX and WGX.
    const D_GGX = Fn(([NoH, aIn]) => {
      const a = max(aIn, 0.024);
      const a2 = a.mul(a);
      const d = NoH.mul(NoH).mul(a2.sub(1.0)).add(1.0);
      return a2.div(max(d.mul(d).mul(PI), 1e-6));
    }).setLayout({ name: "apexGgx", type: "float", inputs: [
      { name: "NoH", type: "float" }, { name: "a", type: "float" }] });
    // Height-correlated Smith visibility (folds in 1/(4 NoL NoV)).
    // The view root stays a JS arrow: the lamp loop caches it in a sentinel
    // and passes it in, so a layout here would compile the sqrt twice.
    const smithViewRoot = (NoV, a) => {
      const a2 = a.mul(a);
      return sqrt(NoV.mul(NoV).mul(a2.oneMinus()).add(a2));
    };
    const V_SmithGGX = Fn(([NoV, NoL, a, viewRoot]) => {
      const a2 = a.mul(a);
      const gv = NoL.mul(viewRoot);
      const gl = NoV.mul(sqrt(NoL.mul(NoL).mul(a2.oneMinus()).add(a2)));
      return float(0.5).div(max(gv.add(gl), 1e-5));
    }).setLayout({ name: "apexSmithGGX", type: "float", inputs: [
      { name: "NoV", type: "float" }, { name: "NoL", type: "float" },
      { name: "a", type: "float" }, { name: "viewRoot", type: "float" }] });
    // Roughness-aware Schlick (f90 capped by the caller — Frostbite trick).
    const F_Schlick = Fn(([VoH, f0, f90]) => {
      const v = VoH.oneMinus();
      const v2 = v.mul(v);
      return f0.add(vec3(f90).sub(f0).mul(v2.mul(v2).mul(v)));
    }).setLayout({ name: "apexSchlick", type: "vec3", inputs: [
      { name: "VoH", type: "float" }, { name: "f0", type: "vec3" }, { name: "f90", type: "float" }] });

    /* cloud shadows (js/render/glx/shaders/glsl-lit.js) */
    // 2-octave FBM (per-pass tuning — matches LIT's cloudFBM, unrolled).
    // edge0 = the smoothstep's lower edge at the call site. Octave 2 adds at
    // most 0.25, so when s1 + 0.2501 <= edge0 the smoothstep is 0 whatever it
    // adds: return s1 (also <= edge0) and skip that vnoise. Exact — the same
    // 0 out, and the same s1 + s2 sum otherwise. Skips 50/24/9/0 % of samples
    // at cloud cover 0.1/0.3/0.5/>=0.7, 10 % of mist samples (no derivatives).
    const cloudFBM = (pIn, edge0) => {
      const c = vnoise(pIn).mul(0.5).toVar();
      If(c.add(0.2501).greaterThan(edge0), () => {
        c.addAssign(vnoise(pIn.mul(2.03).add(1.7)).mul(0.25));
      });
      return c;
    };
    // APEX cloudShadowHi (#7919 m3): sky-family fbm (127.1/311.7, tsl-sky.js). Off, this branch is not built.
    const CLOUD_HI = (() => { try { return GfxQuality.feature("cloudShadowHi") === true; } catch (_) { return false; } })();
    const skyHash2 = !CLOUD_HI ? null : Fn(([pIn]) => {
      const p = fract(vec2(pIn).mul(vec2(127.1, 311.7))).toVar(); p.addAssign(dot(p, p.add(34.5))); return fract(p.x.mul(p.y));
    }).setLayout({ name: "apexLitSkyHash2", type: "float", inputs: [{ name: "pIn", type: "vec2" }] });
    const skyVn = !CLOUD_HI ? null : Fn(([pIn]) => {
      const i = floor(pIn), f = fract(pIn).toVar(); f.assign(f.mul(f).mul(f.mul(-2.0).add(3.0)));
      const a = skyHash2(i), b = skyHash2(i.add(vec2(1, 0))), c = skyHash2(i.add(vec2(0, 1))), d = skyHash2(i.add(vec2(1, 1)));
      return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
    }).setLayout({ name: "apexLitSkyVn", type: "float", inputs: [{ name: "pIn", type: "vec2" }] });
    const skyFbm = !CLOUD_HI ? null : Fn(([pIn]) => {
      const p = vec2(pIn).toVar(), s = skyVn(p).mul(0.5).toVar();
      p.mulAssign(2.02); s.addAssign(skyVn(p).mul(0.25)); p.mulAssign(2.02); s.addAssign(skyVn(p).mul(0.125)); p.mulAssign(2.02); s.addAssign(skyVn(p).mul(0.0625)); return s;
    }).setLayout({ name: "apexLitSkyFbm", type: "float", inputs: [{ name: "pIn", type: "vec2" }] });
    const cloudShadow = Fn(([wpIn]) => {
      const wp = vec3(wpIn).toVar();
      const res = float(0.0).toVar();
      If(U.cloudCover.greaterThan(0.001).and(U.sunDir.y.greaterThan(0.06)), () => {
        // divisor floored at 0.15 (grazing-sun stripe fix — see js/render/glx/shaders/glsl-lit.js)
        const t = float(360.0).sub(wp.y).div(max(U.sunDir.y, 0.15));
        if (CLOUD_HI) { // sun-ray hit on y=360, in the sky's cp: dir.xz/up*0.42 + drift1 (glsl-sky.js)
          const hit = wp.xz.add(U.sunDir.xz.mul(t)), cT = U.time.mul(U.cloudSpeed);
          const cp = hit.sub(vec2(cameraPosition.x, cameraPosition.z)).div(max(float(360.0).sub(cameraPosition.y), float(1.0))).mul(0.42).add(vec2(cT.mul(0.0028), cT.mul(0.0011)));
          res.assign(smoothstep(float(0.50).sub(U.cloudCover.mul(0.42)), 0.84, skyFbm(cp)));
        } else {
          const cT = U.time.mul(U.cloudSpeed);
          const cp = wp.xz.add(U.sunDir.xz.mul(t)).mul(0.0052)
            .add(vec2(cT.mul(0.012), cT.mul(0.005)));
          const lo = float(0.54).sub(U.cloudCover.mul(0.40)).toVar();
          const c = cloudFBM(cp, lo);
          res.assign(smoothstep(lo, 0.92, c).mul(U.cloudCover));
        }
      });
      return res;
    });

    /* M4 sun-shadow sampling (sampleShadow in js/render/glx/shaders/glsl-lit.js)
     * Distance fade from eye XZ + look-target Y (yaw-invariant; the box still
     * recentres in 16 m jumps), slope-scale bias, boxK kernel compensation,
     * near/far LOD split (8-tap Poisson + 4-tap far — the GLX Poisson set
     * compiles clean in TSL), texel-grid-anchored IGN dither, car-map
     * min-combine (ortho — no perspective divide), and the PCSS-lite blocker
     * search when SHD.blockerTex exists (WebGPU backend, tlx-shadow.js
     * header) — R fixed at 3.0 otherwise, the GLX radius when uPcss is off.
     * Shadow-map UV convention: three's node system uses WebGPU texture
     * space, so sample at (x, 1-y); on the WebGL backend the texture node's
     * automatic flipY for depth textures flips it back to GL space — the same
     * double-flip three's own BasicShadowFilter relies on. */
    const flipUV = (u) => vec2(u.x, u.y.oneMinus());
    // CSM far cascades (CSMX only): after the near map has run, a fragment it does not fully cover (w0 < 1: its
    // 0.62..0.84 fade band, past its box, or past its far plane) takes cascade 1, and cascade 2 where cascade 1 fades
    // (FADE bands, tlx-shadow-math.js csmWeight is the JS twin). Each cascade: the near map's world bias rescaled to its
    // texel (csmBiasK), a fixed 4-tap PCF at 0.75 texel, no PCSS, no car map (cascade 1 carries the far cars itself:
    // tlx-shadow.js's car layer draws them into its depth).
    // BAND DITHER (CSM_DJ > 0, tlx-shadow-math.js CSM.DITHER / csmJitter): every band's distance moves by
    // (ign - 0.5) x 2 DJ x its width on a world-anchored DITHER_CELL grid, so the ring where one map hands to the next
    // is broken up instead of a line; the same taps, one ignoise. 0 (apex26.tlxCsmDither=0) builds no dither node.
    const CSM_DJ = CSMX ? +SHX.csmDither || 0 : 0;
    const csmJit = (wp) => ignoise(floor(wp.xz.div(SHX.csmDitherCell || 0.25))).sub(0.5);
    const csmFar = !CSMX ? null : (wp, nrm, w0, sh0, res) => {
      If(w0.lessThan(1.0), () => {
        const F = SHX.csmFade || [[0.62, 0.84], [0.70, 0.92]];
        const aDist0 = length(wp.sub(vec3(cameraPosition.x, U.shadowCtr.y, cameraPosition.z))).toVar();
        const jit = CSM_DJ > 0 ? csmJit(wp).toVar() : null;
        const aDistAt = (half, fade) => (jit ? aDist0.add(jit.mul(half).mul(2 * CSM_DJ * (fade[1] - fade[0]))) : aDist0);
        const cosTheta = clamp(dot(normalize(nrm), U.sunDir), 0.05, 1.0);
        const slopeBias = float(U.shadowTexel).mul(1.5).mul(sqrt(cosTheta.mul(cosTheta).oneMinus()).div(cosTheta));
        const bias0 = clamp(slopeBias, 0.0005, 0.004).add(U.shadowBias.mul(0.5)).mul(U.shadowRange.div(80.0)).toVar();
        const d = 0.75 / (SHX.csmSize || 2048);
        // (weight, shadow) of one cascade; weight 0 outside it. The valid map and the distance feather need no
        // projection, so they gate it (#7942 m2): a fragment past the feather or on an unbuilt cascade skips the VP
        // multiply and divide. Same weight expression, same taps, so the result is unchanged.
        const cascade = (vp, tex, half, biasK, on, fade) => {
          const out = vec2(0.0, 1.0).toVar();
          If(on.greaterThan(0.5), () => {
            const wd = smoothstep(half.mul(fade[0]), half.mul(fade[1]), aDistAt(half, fade)).oneMinus().toVar();
            If(wd.greaterThan(0.0), () => {
              const lc = vp.mul(vec4(wp, 1.0));
              const sc = lc.xyz.div(lc.w).mul(0.5).add(0.5).toVar();
              If(sc.z.lessThan(1.0), () => {
                const ef = smoothstep(vec2(0.0), vec2(0.03), sc.xy).mul(smoothstep(vec2(0.97), vec2(1.0), sc.xy).oneMinus());
                const w = wd.mul(ef.x.mul(ef.y)).toVar();
                If(w.greaterThan(0.0), () => {
                  const z = sc.z.sub(bias0.mul(biasK)).toVar();
                  const T = shadowMapNode(tex);
                  const tap = (px, py) => T.sample(flipUV(sc.xy.add(vec2(px * d, py * d)))).compare(z);
                  out.assign(vec2(w, tap(-1, -1).add(tap(1, -1)).add(tap(-1, 1)).add(tap(1, 1)).mul(0.25)));
                });
              });
            });
          });
          return out;
        };
        const c1 = cascade(U.csmVP0, SHX.csmTex[0], U.csmP.x, U.csmP.z, U.csmOn.x, F[0]);
        const eff = float(1.0).toVar();   // the outer cascade's factor, already faded toward 1
        If(c1.x.lessThan(1.0), () => {
          const c2 = cascade(U.csmVP1, SHX.csmTex[1], U.csmP.y, U.csmP.w, U.csmOn.y, F[1]);
          eff.assign(mix(float(1.0), c2.y, c2.x));
        });
        eff.assign(mix(eff, c1.y, c1.x));
        res.assign(max(0.0, mix(float(1.0), mix(eff, sh0, w0), U.shadowStr)));
      });
    };
    const sampleShadow = !shadowOn ? null : Fn(([wpIn, nrmIn]) => {
      const wp = vec3(wpIn).toVar();
      const nrm = vec3(nrmIn).toVar();
      const res = float(1.0).toVar();
      const csmW = CSMX ? float(0.0).toVar() : null, csmSh = CSMX ? float(1.0).toVar() : null;   // the near map's weight / value
      // GLX parity (js/render/glx/shaders/glsl-lit.js sampleShadow): uShadowStr <= 0
      // collapses the whole function to 1.0 — mix(1, sh, 0) is identity — so
      // skip every PCF / car-map tap on overcast-night frames where the CPU
      // already drove strength to 0 via the key-luminance fade.
      If(U.shadowStr.greaterThan(0.0), () => {
        const lc = U.lightVP.mul(vec4(wp, 1.0)).toVar();
        const sc = lc.xyz.div(lc.w).mul(0.5).add(0.5).toVar();
        If(sc.z.lessThan(1.0), () => {
          // Yaw-invariant fade: eye XZ + look-target Y (js/render/glx/shaders/glsl-lit.js).
          const fadeCtr = vec3(cameraPosition.x, U.shadowCtr.y, cameraPosition.z);
          const aDist = length(wp.sub(fadeCtr)).toVar();
          // CSM band dither (csmFar's note): the near band moves with the same noise; off = the plain distance node.
          const edgeFade = smoothstep(U.shadowRange.mul(0.62), U.shadowRange.mul(0.84),
            CSM_DJ > 0 ? aDist.add(csmJit(wp).mul(U.shadowRange).mul(2 * CSM_DJ * 0.22)) : aDist)
            .oneMinus().toVar();
          // Thin UV border safety feather (js/render/glx/shaders/glsl-lit.js).
          const ef = smoothstep(vec2(0.0), vec2(0.03), sc.xy)
            .mul(smoothstep(vec2(0.97), vec2(1.0), sc.xy).oneMinus());
          edgeFade.mulAssign(ef.x.mul(ef.y));
          If(edgeFade.greaterThan(0.0), () => {
            const t = float(U.shadowTexel).toVar();
            // Slope-scale bias: tan(acos(c)) as sqrt(1-c²)/c (js/render/glx/shaders/glsl-lit.js).
            const cosTheta = clamp(dot(normalize(nrm), U.sunDir), 0.05, 1.0);
            const slopeBias = t.mul(1.5).mul(sqrt(cosTheta.mul(cosTheta).oneMinus()).div(cosTheta));
            const biasTerm = clamp(slopeBias, 0.0005, 0.004).add(U.shadowBias.mul(0.5)).toVar();
            // SHADOW DISTANCE bias scaling (glsl-lit.js parity). biasTerm is clamped in
            // absolute depth units, but a shadow texel's world size sweeps 12.5x
            // across the SHADOW DISTANCE range — unscaled, the same push is ~25x
            // too much at the near end and barely covers acne at the far end.
            // STATIC map only: the car branch below multiplies the SAME biasTerm
            // by carBiasScale, so scaling the shared term would square it there.
            const z = sc.z.sub(biasTerm.mul(U.shadowRange.div(80.0))).toVar();
            // SHADOW DISTANCE kernel compensation (js/render/glx/shaders/glsl-lit.js).
            const boxK = min(1.0, float(80.0).div(U.shadowRange)).toVar();
            // Distance LOD on the same gliding anchor (js/render/glx/shaders/glsl-lit.js).
            const nearLod = aDist.lessThan(U.shadowRange.mul(0.80)).toVar();
            // PCSS-lite blocker search (js/render/glx/shaders/glsl-lit.js): near the
            // camera the receiver-blocker gap scales the Poisson radius —
            // crisp at the contact point, soft where the caster is far.
            // Compiled only when the shadow system built its blocker map
            // (WebGPU or desktop WebGL2); gated at runtime on pcssOn like
            // GLX's uPcss. Fixed R = 3.0 otherwise — GLX's blocker-off radius.
            const R = float(3.0).toVar();
            if (SHD.blockerTex) {
              If(nearLod.and(U.pcssOn.greaterThan(0.5)), () => {
                const bt = float(1.5 / (SHD.blockerSize || 512)).mul(boxK).toVar();
                const blkT = shadowMapNode(SHD.blockerTex);
                const btap = (px, py) =>
                  blkT.sample(flipUV(sc.xy.add(vec2(px, py).mul(bt)))).r;
                const zb = !SHADOW_UHD ? min(min(btap(-1.0, 1.0), btap(1.0, 1.0)), min(btap(-1.0, -1.0), btap(1.0, -1.0))) : blk16(btap);
                const pen = clamp(z.sub(zb).mul(U.pcssPen), 0.0, 1.0);
                R.assign(mix(float(1.5), float(6.0), pen));
              }).Else(() => {
                // Desktop WebGL2 / WebGPU: blocker exists but PCSS is off
                // (far LOD, or S.pcssEnabled flipped false). Keep SHADOW
                // SOFTEN live — same R-scale as the no-blocker path.
                R.assign(float(3.0).mul(U.pcssPen.div(80.0)));
              });
            } else {
              // Phones / software WebGL2: no blocker (no TSL.depth sun RT).
              // Keep SHADOW SOFTEN live by scaling the fixed Poisson R.
              // Identity at TUNE_DEFS def 80. Same tap count — not PCSS.
              R.assign(float(3.0).mul(U.pcssPen.div(80.0)));
            }
            // Texel-grid-anchored IGN dither (js/render/glx/shaders/glsl-lit.js): glued to the
            // ground, not screen-keyed — no penumbra boil while driving.
            const ign = ignoise(floor(sc.xy.div(t)));
            const ang = ign.mul(6.2831853);
            const cr = cos(ang).toVar(), sr = sin(ang).toVar();
            const rk = t.mul(R).mul(boxK).toVar();
            // mat2(cr,-sr,sr,cr) * v == (cr*x + sr*y, -sr*x + cr*y), scaled rk.
            const rot = (px, py) => vec2(
              cr.mul(px).add(sr.mul(py)),
              sr.negate().mul(px).add(cr.mul(py))).mul(rk);
            const sunT = shadowMapNode(SHD.sunTex);
            const tap = (px, py) =>
              sunT.sample(flipUV(sc.xy.add(rot(px, py)))).compare(z);
            // 4 Poisson taps always; 4 more near the camera (js/render/glx/shaders/glsl-lit.js). shadowUhd: 16 always, 8 more near.
            let sh;
            if (!SHADOW_UHD) {
              const s = tap(-0.94201624, -0.39906216)
                .add(tap(0.94558609, -0.76890725))
                .add(tap(-0.09418410, -0.92938870))
                .add(tap(0.34495938, 0.29387760)).toVar();
              sh = float(1.0).toVar();
              If(nearLod, () => {
                s.addAssign(tap(-0.91588581, 0.45771432)
                  .add(tap(-0.81544232, -0.87912464))
                  .add(tap(-0.38277543, 0.27676845))
                  .add(tap(0.97484398, 0.75648379)));
                sh.assign(s.mul(0.125));
              }).Else(() => {
                sh.assign(s.mul(0.25));
              });
            } else {
              const s = float(0.0).toVar();
              for (let i = 0; i < 16; i++) { const p = uhdPt(i); s.addAssign(tap(p[0], p[1])); }
              sh = float(1.0).toVar();
              If(nearLod, () => { for (let i = 16; i < 24; i++) { const p = uhdPt(i); s.addAssign(tap(p[0], p[1])); } sh.assign(s.mul(1 / 24)); })
                .Else(() => { sh.assign(s.mul(1 / 16)); });
            }
            // Dynamic CAR map min-combine (js/render/glx/shaders/glsl-lit.js): ortho, so no
            // perspective divide; same bias; 4-tap PCF, 8 when shadowUhd is on.
            // S2 exact-zero gate: csh >= 0, so min(0, csh) == 0 — no car taps when every static tap read 0.
            if (carShadowOn) {
              If(U.carShadowOn.greaterThan(0.5).and(sh.greaterThan(0.0)), () => {
                const cc = U.carLightVP.mul(vec4(wp, 1.0));
                const cs = cc.xyz.mul(0.5).add(0.5).toVar();
                If(cs.x.greaterThan(0.0).and(cs.x.lessThan(1.0))
                  .and(cs.y.greaterThan(0.0)).and(cs.y.lessThan(1.0))
                  .and(cs.z.lessThan(1.0)), () => {
                  const cz = cs.z.sub(biasTerm.mul(U.carBiasScale)).toVar();
                  const ct = (1.0 / (SHD.carSize || 1024)) * 0.75;   // CAR_SHADOW_SIZE texel, tightened — off the REAL map (256² under software GL)
                  const carT = shadowMapNode(SHD.carTex);
                  const ctap = (px, py) =>
                    carT.sample(flipUV(cs.xy.add(vec2(px, py)))).compare(cz);
                  const csh = !SHADOW_UHD
                    ? ctap(-ct, -ct).add(ctap(ct, -ct)).add(ctap(-ct, ct)).add(ctap(ct, ct)).mul(0.25)
                    : ctap(-ct, -ct).add(ctap(ct, -ct)).add(ctap(-ct, ct)).add(ctap(ct, ct)).add(ctap(0, -ct)).add(ctap(0, ct)).add(ctap(-ct, 0)).add(ctap(ct, 0)).mul(0.125);
                  sh.assign(min(sh, csh));
                });
              });
            }
            // Clamped: SHADOW DARKNESS extrapolates above t=1 (js/render/glx/shaders/glsl-lit.js).
            res.assign(max(0.0, mix(float(1.0), sh, U.shadowStr.mul(edgeFade))));
            if (CSMX) { csmW.assign(edgeFade); csmSh.assign(sh); }
          });
        });
        if (CSMX) csmFar(wp, nrm, csmW, csmSh, res);
      });
      return res;
    });

    /* matBumpHeight (js/render/glx/shaders/glsl-lit.js): scalar relief height for material mid
     *    at local coords uv — (hc,y) for wall materials, world (x,z) for
     *    organic/horizontal. Sampled 3x per fragment for a gradient. */
    const matBumpHeight = Fn(([mid, uv]) => {
      const hc = uv.x, y = uv.y;
      const h = float(0.0).toVar();
      If(mid.equal(1.0), () => {          // CONCRETE: aggregate + form-seam groove
        const seam = smoothstepDown(0.05, 0.0, abs(fract(y.div(1.25)).sub(0.5)).sub(0.46));
        h.assign(vnoise(uv.mul(6.0)).mul(0.6).sub(seam.mul(0.5)));
      }).ElseIf(mid.equal(2.0), () => {   // BRICK: bricks proud, mortar recessed
        const ch = 0.20, bl = 0.42, mort = 0.06;
        const row = floor(y.div(ch));
        const off = mod(row, 2.0).mul(0.5 * bl);
        const bx = fract(hc.add(off).div(bl)), by = fract(y.div(ch));
        const joint = max(smoothstepDown(mort, 0.0, min(bx, bx.oneMinus()).mul(bl)),
                          smoothstepDown(mort, 0.0, min(by, by.oneMinus()).mul(ch)));
        h.assign(joint.oneMinus().mul(0.5)
          .add(vnoise(vec2(floor(hc.add(off).div(bl)), row).mul(4.0)).mul(0.10)));
      }).ElseIf(mid.equal(4.0), () => {   // METAL: brushed streaks
        h.assign(vnoise(vec2(hc.mul(55.0), y.mul(3.0))).mul(0.3));
      }).ElseIf(mid.equal(5.0), () => {   // WOOD: plank seams + grain
        const seam = smoothstepDown(0.05, 0.0, abs(fract(hc.div(0.35)).sub(0.5)).sub(0.46));
        h.assign(seam.oneMinus().mul(0.4).add(vnoise(vec2(hc.mul(3.0), y.mul(22.0))).mul(0.16)));
      }).ElseIf(mid.equal(6.0), () => {   // FOLIAGE: per-leaf-cluster lumps
        h.assign(vnoise(uv.mul(3.2)).mul(0.5).add(vnoise(uv.mul(11.0)).mul(0.3)));
      }).ElseIf(mid.equal(7.0), () => {   // FABRIC: woven cross-thread ridges
        h.assign(sin(hc.mul(38.0)).mul(0.15).add(sin(y.mul(38.0)).mul(0.15)));
      }).ElseIf(mid.equal(8.0), () => {   // SAND: dune ripple
        h.assign(sin(hc.mul(3.0).add(vnoise(uv.mul(0.3)).mul(6.0))).mul(0.5)
          .add(vnoise(uv.mul(8.0)).mul(0.2)));
      }).ElseIf(mid.equal(9.0), () => {   // GRASS: blade-clump bump
        h.assign(vnoise(uv.mul(6.0)).mul(0.4).add(vnoise(uv.mul(20.0)).mul(0.25)));
      }).ElseIf(mid.equal(10.0), () => {  // ROCK: craggy multi-octave
        h.assign(vnoise(uv.mul(1.3)).mul(0.6).add(vnoise(uv.mul(4.5)).mul(0.3))
          .add(vnoise(uv.mul(15.0)).mul(0.15)));
      }).ElseIf(mid.equal(11.0), () => {  // SNOW: drifts + sparkle crust
        h.assign(vnoise(uv.mul(1.8)).mul(0.45).add(vnoise(uv.mul(21.0)).mul(0.18)));
      }).ElseIf(mid.equal(12.0), () => {  // ROOF: ridged tile courses
        const ty = fract(y.div(0.34));
        h.assign(sin(ty.mul(3.14159)).mul(0.5)
          .add(vnoise(vec2(hc.mul(2.0), floor(y.div(0.34))).mul(3.0)).mul(0.08)));
      }).ElseIf(mid.equal(13.0), () => {  // STONE: jittered blocks, deep mortar
        const cell = floor(uv.mul(1.3));
        const f = fract(uv.mul(1.3)).sub(hash21(cell).mul(0.12));
        const d = min(min(f.x, f.x.oneMinus()), min(f.y, f.y.oneMinus()));
        h.assign(smoothstep(0.0, 0.16, d).mul(0.55).add(vnoise(uv.mul(5.0)).mul(0.15)));
      }).ElseIf(mid.equal(14.0), () => {  // RUST/CORRUGATED: sinusoidal ridges
        h.assign(sin(hc.mul(7.5)).mul(0.55).add(vnoise(uv.mul(6.0)).mul(0.10)));
      }).ElseIf(mid.equal(16.0), () => {  // ASPHALT: fine aggregate only (js/render/glx/shaders/glsl-lit.js)
        // Two tight octaves and nothing below ~0.1 m. A low-frequency term here
        // would read as a rippled road under the car and crawl at speed.
        h.assign(vnoise(uv.mul(9.0)).mul(0.34).add(vnoise(uv.mul(26.0)).mul(0.16)));
      });
      return h;
      // LAYOUT: applyMaterialNormal calls this 6× (one per coordinate family),
      // and without a layout three INLINES the whole 15-branch chain at every
      // call — 5.2 KB and ~25 node variables each, 31 KB of the 99 KB lit
      // fragment. Pure: no uniform, texture, varying or derivative read (the
      // fwidth widths are the caller's, passed in), which is what makes the
      // layout legal at all — see vendor/three-0.187.0/PATCHES.md §4 and
      // tsl-chunks.js. WGX declares the same helper as a real WGSL function
      // (wgsl-chunks.js `fn matBumpHeight`), so this is parity, not novelty.
      // `mid` stays float: TSL compares it with .equal(1.0), never as an int.
    }).setLayout({ name: "apexMatBumpHeight", type: "float",
      inputs: [{ name: "mid", type: "float" }, { name: "uv", type: "vec2" }] });

    // Per-MATERIAL coordinate classification, shared by the procedural bump and
    // the baked texture sample below (GLX: matWallLike in glsl-lit.js). Declared here
    // rather than next to the baked-texture block so it precedes its first use.
    const matWallLike = (mid) => mid.equal(1.0).or(mid.equal(2.0)).or(mid.equal(4.0))
      .or(mid.equal(5.0)).or(mid.equal(7.0)).or(mid.equal(12.0))
      .or(mid.equal(13.0)).or(mid.equal(14.0));

    /* applyMaterialNormal (js/render/glx/shaders/glsl-lit.js): REAL bump — perturbs the shading
     *    normal before the lighting terms consume it. Wall-like materials key
     *    off (hc,y); organic ones off world (x,z). GLASS(3)/FLAG(15) flat.
     *    Returns the perturbed normal (TSL has no inout). */
    const applyMaterialNormal = Fn(([mid, Nin, wpIn, vd]) => {
      const N = vec3(Nin).toVar();
      const wp = vec3(wpIn).toVar();
      const bumpFade = clamp(vd.sub(22.0).div(58.0).oneMinus(), 0.0, 1.0).toVar();
      // 1..14 plus ASPHALT(16); GLASS(3) and FLAG(15) are excluded, matching
      // GLX's `mid == 0 || mid == 3 || mid == 15` early-out. The bound must
      // include ASPHALT(16), or the road — the surface on screen for the whole
      // race — gets NO procedural relief on this backend at all.
      const inRange = mid.greaterThan(0.5).and(mid.lessThan(16.5))
        .and(mid.notEqual(3.0)).and(mid.notEqual(15.0));
      // DERIVATIVES UNCONDITIONAL (roadMarkings / WGX fs_main pattern): fwidth
      // inside If(inRange)/If(matWallLike) is non-uniform CF — undefined values,
      // and a hard WGSL error on Firefox (r187 switches derivative_uniformity off
      // everywhere else). Hoist footprints; branches only consume them.
      const an0 = abs(N);
      const hc0 = select(an0.x.greaterThan(an0.z), wp.z, wp.x).toVar();
      const y0 = wp.y.toVar();
      const fwWall = max(fwidth(hc0), fwidth(y0)).toVar();
      const fwGround = max(fwidth(wp.x), fwidth(wp.z)).toVar();
      If(inRange.and(bumpFade.greaterThan(0.005)), () => {
        If(matWallLike(mid), () => {
          const hc = hc0;
          const y = y0;
          const aaFade = clamp(fwWall.sub(0.04).div(0.22).oneMinus(), 0.0, 1.0).toVar();
          If(aaFade.greaterThan(0.005), () => {
            // T = the world axis hc runs along (GLX applyMaterialNormal): a seam
            // is a groove on every face, where the old up-cross-N frame mirrored +x / -z walls.
            const T = select(an0.x.greaterThan(an0.z), vec3(0.0, 0.0, 1.0), vec3(1.0, 0.0, 0.0));
            const e = 0.05;
            const h0 = matBumpHeight(mid, vec2(hc0, y0));
            const hx = matBumpHeight(mid, vec2(hc0.add(e), y0));
            const hy = matBumpHeight(mid, vec2(hc0, y0.add(e)));
            const amt = select(mid.equal(2.0).or(mid.equal(13.0)), float(0.10),
                        select(mid.equal(12.0).or(mid.equal(14.0)), float(0.09), float(0.05)));
            N.assign(normalize(N.add(
              T.mul(h0.sub(hx)).add(vec3(0.0, 1.0, 0.0).mul(h0.sub(hy)))
                .mul(amt.mul(bumpFade).mul(aaFade).div(e)))));
          });
        }).Else(() => {
          // Ground/road gets the SAME grazing-angle guard as the wall branch
          // (glsl-lit.js aaG, 0.10/0.55 on the xz footprint). It was missing here, so
          // the road — the one horizontal surface viewed almost edge-on at
          // 80 m/s — kept full relief where a pixel spans many times the 0.22
          // probe epsilon and the 3-tap gradient aliases into crawling moire.
          // The fade only ever REDUCES bump, so head-on grass/sand/rock are
          // unchanged.
          const aaG = clamp(fwGround.sub(0.10).div(0.55).oneMinus(), 0.0, 1.0).toVar();
          const fdBump = () => {
            const e = 0.22;
            const p0 = wp.xz;
            const h0 = matBumpHeight(mid, p0);
            const hx = matBumpHeight(mid, p0.add(vec2(e, 0.0)));
            const hz = matBumpHeight(mid, p0.add(vec2(0.0, e)));
            const amt = select(mid.equal(8.0), float(0.16),
                        select(mid.equal(10.0), float(0.14),
                        select(mid.equal(16.0), float(0.025), float(0.07))));
            N.assign(normalize(N.add(
              vec3(h0.sub(hx), 0.0, h0.sub(hz)).mul(amt.mul(bumpFade).mul(aaG).div(e)))));
          };
          If(aaG.greaterThan(0.005), () => {
            if (!ROAD_NORMAL_V2) { fdBump(); return; }
            // ASPHALT (ROAD_NORMAL_V2): -grad h, h = 0.34 vn(9p) + 0.16 vn(26p), the
            // octaves RMS-matched to the old 2.0 / 5.7-cell differences (x0.403, x0.137).
            If(mid.equal(16.0), () => {
              const g = vnoiseGrad(wp.xz.mul(9.0)).yz.mul(1.233).add(vnoiseGrad(wp.xz.mul(26.0)).yz.mul(0.571));
              N.assign(normalize(N.sub(vec3(g.x, 0.0, g.y).mul(bumpFade.mul(aaG).mul(0.025)))));
            }).Else(fdBump);
          });
        });
      });
      return N;
    });

    /* Baked PBR material arrays (js/render/shared/assets.js)
     * GLX counterpart: applyMaterialTexNormal() + the texture block at the end
     * of applyMaterial() in js/render/glx/shaders/glsl-lit.js. The array's LAYER INDEX
     * IS THE MAT ID, sampled on the SAME triplanar convention the procedural
     * noise above uses — so a baked scan lands exactly where the noise it
     * augments lands, with no UV channel anywhere in the pipeline.
     *
     * The nodes bind DUMMY 1×1×17 arrays at factory time and tlx.js swaps
     * `.value` when a pack finishes loading. That is the same shared-node trick
     * ENV_CUBE uses above, and it is required here for the same reason: the
     * material variants are compiled once at init, the pack arrives
     * asynchronously, and a rebuild after init is not possible. U.matTexMix
     * (TUNE_DEFS `matTexMix`, shipped at 1.0 — ON, matching GLX) gates the
     * whole thing.
     *
     * ctx.matMaps absent (an older tlx.js, or a boot where the arrays could not
     * be created) means NONE of this is compiled in and TLX renders exactly the
     * pre-existing procedural look. */
    const MAT_MAPS = ctx.matMaps || null;

    /* PER-CHUNK LAMPS (ctx.lampGrid). Compiled into the CHUNKED variant only,
     * and only when tlx.js has built the textures — absent, every read below
     * falls back to the global set and this file behaves exactly as before.
     *
     * WHY A GRID AND NOT A PER-DRAW BINDING. GLX binds each chunk's index list
     * per draw; WGX passes (offset, count) in a per-draw uniform. Three has
     * neither: every visible chunk is drawn from one pooled mesh sharing ONE
     * material, and a uniform belongs to the material. `drawIndex` looks like
     * the way out and is not — in vendor/three-0.187.0 both the declaration of
     * `nodeUniformDrawId` and its only assignment are gated on
     * `object.isBatchedMesh`, so a plain Mesh reads nothing.
     *
     * What a fragment CAN read is its own world position, and the chunks are a
     * regular XZ grid (tlx-chunked.js bins by triangle centroid into
     * `cell`-sized cells). So the fragment finds its own cell, reads that
     * cell's (offset, count) from gridTex, and walks its slice of idxTex into
     * lampTex. One texelFetch to enter, one per lamp.
     *
     * PER FRAGMENT, NOT PER CHUNK — the deliberate difference from the other
     * two backends, argued in docs/ARCHITECTURE.md §Cross-backend parity. A
     * triangle straddling a cell boundary lights from the neighbour's set
     * beyond that line, which is the set nearer the PIXEL.
     *
     * lampTex is 4 texels per lamp on x: (pos,rad) (col,-) (dir,-) (geo). */
    const LGRID = (ctx.lampGrid && ctx.lampGrid.lampTex) ? ctx.lampGrid : null;
    /* BAKED LAMP POOLS. One RGBA16F tile atlas per track (LampBake.forTrack)
     * plus its tile indirection (NEAREST), each swapped into ONE texture node —
     * the node, not the texture, is what the graph holds, so a new track never
     * mints a program. 1x1 black placeholders until the first bake; bakeOn
     * gates the term either way. Each placeholder carries its real texture's
     * FILTER: TSL emits textureLoad for a NEAREST float texture and
     * textureSampleLevel for a LINEAR one, so a page that builds its programs
     * before the first bake (a day race) and one that builds them after (a
     * night race) otherwise write different WGSL for the same graph — every
     * lit pipeline missed Safari's pipeline cache on the first night race. */
    const _bakeBlank = new THREE.DataTexture(new Uint16Array(4), 1, 1, THREE.RGBAFormat, THREE.HalfFloatType);
    _bakeBlank.minFilter = _bakeBlank.magFilter = THREE.LinearFilter;
    _bakeBlank.needsUpdate = true;
    const _bakeIdxBlank = new THREE.DataTexture(new Uint16Array(4), 1, 1, THREE.RGBAFormat, THREE.HalfFloatType);
    _bakeIdxBlank.minFilter = _bakeIdxBlank.magFilter = THREE.NearestFilter;
    _bakeIdxBlank.needsUpdate = true;
    const BAKE_NODE = texGroup(texture(_bakeBlank));
    const BAKE_IDX_NODE = texGroup(texture(_bakeIdxBlank));
    // The lamp grid's three fixed textures as base nodes (B14): the textureLoad taps are their clones.
    const LG_TEX = LGRID ? { grid: texGroup(texture(LGRID.gridTex)), idx: texGroup(texture(LGRID.idxTex)), lamp: texGroup(texture(LGRID.lampTex)) } : null;
    function _halfData(data, w, h, filter) {
      const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.HalfFloatType);
      t.minFilter = t.magFilter = filter;
      t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
      t.generateMipmaps = false;
      t.colorSpace = THREE.NoColorSpace;
      t.needsUpdate = true;
      return t;
    }
    // #6509 close-up surfaces + wear mask (EXTREME closeLayers / wearMask; js/render/three/tsl-surface.js, LAZY_GFX_HI).
    // Read at the first material or track, not here: renderer-boot awaits that bundle only after the backend's create.
    let _sfn;
    const sfn = () => {
      if (_sfn !== undefined || !(ctx.closeLayers || ctx.wearMask)) return _sfn || null;
      try { _sfn = typeof TLXSurface !== "undefined" ? TLXSurface.nodes(THREE, TSL, ctx, texGroup, ctx.chunks) : null; } catch (_) { _sfn = null; }
      if (!_sfn) Log.warn("gfx", "TLX: closeLayers/wearMask on but TLXSurface absent — today's road");
      return _sfn;
    };
    function retireBakeTexture(texture, blank) {
      if (texture === blank) return;
      TLXUtil.safeDispose(texture);   // already gone
      // A compiled TSL sample can retain its original DataTexture after the base
      // node switches tracks. Drop that retired texture's CPU atlas as well.
      texture.image = blank.image;
    }
    let _bakeSrc = null, _bakeOffN = 0;
    function setLampBake(b, scale) {
      if (!b || !scale) {
        U.bakeOn.value = 0.0;
        // Bake off ~2 s (GLX bindLampBake _bakeOffN): free the light map and
        // put the placeholder back; the node keeps the program unchanged.
        // A RETIRED bake (LampBake reset it at a circuit switch, or replaced it) goes now: the paused
        // picker never draws the 120 frames, and the old circuit's atlas stayed resident (#7464).
        if (BAKE_NODE.value !== _bakeBlank && ((_bakeSrc && _bakeSrc.retired) || ++_bakeOffN > 120)) {
          const old = BAKE_NODE.value, oldIdx = BAKE_IDX_NODE.value;
          BAKE_NODE.value = _bakeBlank;
          BAKE_IDX_NODE.value = _bakeIdxBlank;
          _bakeSrc = null;
          retireBakeTexture(old, _bakeBlank);
          retireBakeTexture(oldIdx, _bakeIdxBlank);
        }
        return false;
      }
      _bakeOffN = 0;
      if (b !== _bakeSrc) {
        const t = _halfData(b.data, b.atlasW, b.atlasH * 2, THREE.LinearFilter);   // diffuse + bounce atlas halves
        const ti = _halfData(b.indir, b.tilesX, b.tilesY, THREE.NearestFilter);     // tile -> slot origin
        const old = BAKE_NODE.value, oldIdx = BAKE_IDX_NODE.value;
        BAKE_NODE.value = t;
        BAKE_IDX_NODE.value = ti;
        retireBakeTexture(old, _bakeBlank);
        retireBakeTexture(oldIdx, _bakeIdxBlank);
        _bakeSrc = b;
        U.bakeOrigin.value.set(b.x0, b.z0);
        U.bakeSize.value.set(b.tilesX * b.T * b.cell, b.tilesY * b.T * b.cell);
        U.bakeGrid.value.set(b.tilesX, b.tilesY, b.T);
        U.bakeAtlas.value.set(b.atlasW, b.atlasH * 2);
      }
      U.bakeScale.value.set(scale[0], scale[1], scale[2]);
      U.bakeOn.value = 1.0;
      return true;
    }
    const matAlbedoNode = MAT_MAPS && MAT_MAPS.albedo ? texGroup(texture(MAT_MAPS.albedo)) : null;
    const matNormalNode = MAT_MAPS && MAT_MAPS.normal ? texGroup(texture(MAT_MAPS.normal)) : null;

    // Tile coordinate + this layer's world scale. Scale 0 = "no baked layer for
    // this material", which the callers test before sampling (GLASS and FLAG
    // are deliberately never baked — see tools/gen/assets.mjs SCALES).
    //
    // Pack layers are MAT 1..16. Car surfaces are 20-27 (car3d.js SURFACES).
    // GLX matTexUV and WGX matTexUV both refuse mid>16 BEFORE indexing the
    // 17-layer array. Sampling `.depth(int(mid))` and `uMatTexScale[mid]` raw
    // is OOB on every painted/tyre/carbon fragment: SwiftShader/WebGL then
    // returns black (or discards), so the whole car vanishes. Clamp the layer for the
    // hoisted sample (an early-out around it is non-uniform CF: undefined
    // derivatives, and a compile error on Firefox where r187 keeps the check)
    // and keep the apply-gate on the REAL id so cars stay procedural.
    const matTexLayer = (mid) => clamp(mid, float(0.0), float(16.0));
    const matTexInPack = (mid) => mid.greaterThanEqual(1.0).and(mid.lessThanEqual(16.0));
    const matTexScaleOf = (mid) => U.matTexScale.element(int(matTexLayer(mid)));
    const matTexUV = (mid, N, wp) => select(matWallLike(matTexLayer(mid)),
      vec2(select(abs(N).x.greaterThan(abs(N).z), wp.z, wp.x), wp.y),
      wp.xz).div(max(matTexScaleOf(mid), float(0.0001)));

    // nGeoIn: the PRE-BUMP normal — the tile plane (matTexUV) and the tangent
    // frame are picked from it, as GLX picks from vNrm; picking from the bumped
    // N was a parity gap on walls near 45 degrees.
    const applyMaterialTexNormal = matNormalNode ? Fn(([mid, Nin, wpIn, vd, nGeoIn]) => {
      const N = vec3(Nin).toVar();
      const wp = vec3(wpIn).toVar();
      const nGeo = normalize(vec3(nGeoIn)).toVar();
      const fade = clamp(vd.sub(22.0).div(58.0).oneMinus(), 0.0, 1.0).toVar();
      const live = U.matTexMix.greaterThan(0.001)
        .and(matTexInPack(mid))
        .and(matTexScaleOf(mid).greaterThan(0.0));
      // UV + fwidth BEFORE the live/fade gate (non-uniform CF hazard on WGSL).
      const uv = matTexUV(mid, nGeo, wp).toVar();
      const fp = max(fwidth(uv.x), fwidth(uv.y)).toVar();
      const aa = clamp(fp.sub(0.02).div(0.30).oneMinus(), 0.0, 1.0).toVar();
      // Un-var'd, so r187 EMITS this tap at its first use, inside both gates (no
      // .toVar(): that would tap every fragment). Explicit gradients taken above the
      // gates, so the tap has no implicit derivative in non-uniform control flow.
      // Layer clamped: car ids 20-27.
      const uvDx = dFdx(uv).toVar(), uvDy = dFdy(uv).toVar();
      const nt = matNormalNode.sample(uv).grad(uvDx, uvDy).depth(int(matTexLayer(mid)));
      If(live.and(fade.greaterThan(0.005)), () => {
        If(aa.greaterThan(0.005), () => {
          const dxy = nt.xy.sub(0.5).mul(2.0).toVar();
          // Tangent frame = the world axes the tile coordinate maps to (GLX
          // applyMaterialTexNormal): wall-like (hc, y) -> T along hc, B = up;
          // ground (x, z) -> T = +x, B = +z. The old up-cross-N frame was degenerate on the
          // ground and mirrored on +x / -z faces.
          const an = abs(nGeo);
          const wall = matWallLike(matTexLayer(mid));
          const T = select(wall,
            select(an.x.greaterThan(an.z), vec3(0.0, 0.0, 1.0), vec3(1.0, 0.0, 0.0)),
            vec3(1.0, 0.0, 0.0));
          const B = select(wall, vec3(0.0, 1.0, 0.0), vec3(0.0, 0.0, 1.0));
          // ASPHALT stays the weakest — the road is viewed edge-on all race.
          const amt = select(mid.equal(16.0), float(0.10), float(0.55))
            .mul(U.matTexMix).mul(fade).mul(aa);
          N.assign(normalize(N.add(T.mul(dxy.x).add(B.mul(dxy.y)).mul(amt))));
        });
      });
      return N;
    }) : null;

    // Returns vec4(albedo, rough), matching applyMaterial's packing.
    const applyMaterialTex = matAlbedoNode ? Fn(([mid, albedoIn, roughIn, wpIn, nrmIn, vd]) => {
      const albedo = vec3(albedoIn).toVar();
      const rough = float(roughIn).toVar();
      const wp = vec3(wpIn).toVar();
      const far = clamp(vd.sub(90.0).div(170.0).oneMinus(), 0.0, 1.0).toVar();
      const live = U.matTexMix.greaterThan(0.001)
        .and(matTexInPack(mid))
        .and(matTexScaleOf(mid).greaterThan(0.0));
      // UV before the gate; the un-var'd tap is emitted inside it (first use).
      const uv = matTexUV(mid, normalize(vec3(nrmIn)), wp).toVar();
      const uvDx = dFdx(uv).toVar(), uvDy = dFdy(uv).toVar();   // before the gate: explicit gradients
      const t = matAlbedoNode.sample(uv).grad(uvDx, uvDy).depth(int(matTexLayer(mid)));
      If(live.and(far.greaterThan(0.001)), () => {
        // Multiplicative, exactly as GLX: the per-track tarmac tint, the
        // racing-line rubber wear and the per-vertex grain all have to survive.
        const k = U.matTexMix.mul(far).toVar();
        albedo.assign(mix(albedo, albedo.mul(t.xyz).mul(2.0), k));
        rough.assign(clamp(mix(rough, t.w, k.mul(0.8)), 0.04, 1.0));
      });
      return vec4(albedo, rough);
    }) : null;

    /* DESKTOP MATERIAL DETAIL — feature `matDetail` (EXTREME, TLX WebGPU only: js/perf/quality-preset.js FEATURES,
     * decided in tlx.js, passed as ctx.detail.matDetail). Absent, nothing below is built and the two functions above
     * are the program, byte for byte. On, the fragment calls the *Hd pair instead:
     *   a. stochastic hex tiling (Mikkelsen, JCGT 2022) on the ground layers in MD_HEX: three taps at hash-offset
     *      copies on a triangle grid, colour blended variance-preserving about the layer mean (its deepest mip),
     *      normals blended as derivatives. Tiles are offset, not rotated, so the derivatives need no rotation back;
     *   b. biplanar (z,y)/(x,y) blending on wall-like layers instead of the hard x-or-z plane switch;
     *   c. a close-range detail normal: the same layer at MD_DETAIL_FREQ x the frequency, gone by 15 m;
     *   d. parallax: a MD_POM_STEPS linear relief search on the height in normal.B, gravel (ROCK, 10) inside 20 m.
     *      Kerbs are MAT.FLAT (no baked layer) and cobbles are STONE, a wall-like layer: neither gets it yet;
     *   e. twice today's reach: baked normal 44->160 m (was 22->80), albedo 180->520 m (was 90->260).
     * Every tap takes EXPLICIT gradients from wp derivatives anchored in uniform flow (mdDx/mdDy in buildFragment):
     * the hex offsets jump per cell, so implicit derivatives would spike the mip along every cell edge, and the
     * taps sit inside non-uniform branches. The plain-JS twin of the weights is TLXShaders.matDetailMath (node
     * tests: tests/unit/tlx-mat-detail.test.mjs). */
    const MAT_DETAIL = !!(MAT_MAPS && matAlbedoNode && ctx.detail && ctx.detail.matDetail);
    // The facade surface (fragment below): any desktop detail program (tlx.js litDetail), unless asked off.
    const FACADE_HD = !!(ctx.detail && (ctx.detail.matDetail || ctx.detail.envAll) && ctx.detail.facadeHd !== false);
    const MD_DETAIL_FREQ = 4.7, MD_DETAIL_AMT = 0.35, MD_POM_STEPS = 6, MD_POM_DEPTH = 0.045, MD_HEX_GAIN = 3;
    const mdHex = (mid) => ctx.detail.hexTiling === false ? float(0).equal(1) : mid.equal(8.0).or(mid.equal(9.0)).or(mid.equal(11.0)).or(mid.equal(16.0));
    // Triangle grid (Mikkelsen's TriangleGrid): barycentric weights (sum 1) and the three lattice vertices.
    const mdHexGrid = (uv) => {
      const st = uv.mul(2.0 * Math.sqrt(3.0));
      const sk = vec2(st.x.sub(st.y.mul(0.57735027)), st.y.mul(1.15470054)).toVar();
      const base = floor(sk).toVar();
      const f = fract(sk).toVar();
      const z = float(1.0).sub(f.x).sub(f.y);
      const s = step(0.0, z.negate()).toVar();
      const s2 = s.mul(2.0).sub(1.0);
      const w = vec3(z.negate().mul(s2), s.sub(f.y.mul(s2)), s.sub(f.x.mul(s2))).toVar();
      // Contrast gain (w^3, renormalised) narrows the blend bands, as the paper's Gain3 does.
      const g = w.mul(w).mul(w);
      const wg = g.div(max(g.x.add(g.y).add(g.z), 1e-6)).toVar();
      const off = (v) => vec2(hash21(v), hash21(v.add(vec2(37.0, 17.0))));
      return { w: wg, o1: off(base.add(vec2(s, s))), o2: off(base.add(vec2(s, s.oneMinus()))), o3: off(base.add(vec2(s.oneMinus(), s))) };
    };
    const mdVarScale = (w) => float(1.0).div(sqrt(max(dot(w, w), 1e-4)));   // 1/sqrt(sum w^2): 1 at a vertex, sqrt(3) at a centroid
    const mdTap = (node, uv, gx, gy, layer) => node.sample(uv).grad(gx, gy).depth(layer);
    // Biplanar weights for a wall-like layer: (z,y)-plane share from |n.x|^4, (x,y)-plane from |n.z|^4; the 1e-6
    // floor splits a flat top face 50/50 instead of dividing 0 by 0.
    const mdBiW = (n) => {
      const a = abs(n);
      const wx = a.x.mul(a.x).mul(a.x.mul(a.x)).add(1e-6), wz = a.z.mul(a.z).mul(a.z.mul(a.z)).add(1e-6);
      return vec2(wx, wz).div(wx.add(wz)).toVar();
    };
    const mdLive = (mid) => U.matTexMix.greaterThan(0.001).and(matTexInPack(mid)).and(matTexScaleOf(mid).greaterThan(0.0));

    // Parallax offset (world metres on xz) for gravel near the camera in .xy, vec2(0) everywhere else; .zw is the
    // normal RG of the selected tap (the base normal reads it at exactly that uv and gradient, #7940 m2), -1 = no tap.
    const mdPomOffset = MAT_DETAIL && ctx.detail.gravelRelief !== false && matNormalNode ? Fn(([mid, wpIn, Vin, vd, nGeoIn, dpx, dpy]) => {
      const off = vec2(0.0).toVar();
      const rg = vec2(-1.0).toVar();
      const wp = vec3(wpIn).toVar();
      const V = vec3(Vin).toVar();
      const f = clamp(vd.sub(4.0).div(16.0).oneMinus(), 0.0, 1.0).mul(smoothstep(0.55, 0.85, normalize(vec3(nGeoIn)).y)).toVar();
      If(mdLive(mid).and(mid.equal(10.0)).and(f.greaterThan(0.005)), () => {
        const sc = max(matTexScaleOf(mid), float(0.0001));
        const layer = int(matTexLayer(mid));
        const dir = V.xz.negate().div(max(V.y, 0.25)).mul(f.mul(MD_POM_DEPTH)).toVar();
        const gx = dpx.xz.div(sc), gy = dpy.xz.div(sc);
        const hit = float(1.0).toVar(), done = float(0.0).toVar();
        for (let i = 1; i <= MD_POM_STEPS; i++) {
          const t = i / MD_POM_STEPS;
          If(done.lessThan(0.5), () => {
            const s = mdTap(matNormalNode, wp.xz.add(dir.mul(t)).div(sc), gx, gy, layer).toVar();
            rg.assign(s.xy);   // a miss keeps the last step's (hit stays 1.0, its t)
            If(s.z.oneMinus().lessThanEqual(t), () => { hit.assign(t); done.assign(1.0); });
          });
        }
        off.assign(dir.mul(hit));
      });
      return vec4(off, rg);
    }) : null;

    const applyMaterialTexNormalHd = MAT_DETAIL && matNormalNode ? Fn(([mid, Nin, wpIn, vd, nGeoIn, dpx, dpy, pom, pomRG]) => {
      const N = vec3(Nin).toVar();
      const wp = vec3(wpIn).toVar();
      const nGeo = normalize(vec3(nGeoIn)).toVar();
      const fade = clamp(vd.sub(44.0).div(116.0).oneMinus(), 0.0, 1.0).toVar();
      const sc = max(matTexScaleOf(mid), float(0.0001)).toVar();
      const layer = int(matTexLayer(mid));
      const an = abs(nGeo);
      const wall = matWallLike(matTexLayer(mid));
      const xMajor = an.x.greaterThan(an.z);
      // The primary plane (today's matTexUV choice) drives the AA footprint and the detail normal.
      const pUV = select(wall, vec2(select(xMajor, wp.z, wp.x), wp.y), wp.xz.add(pom)).div(sc).toVar();
      const pGx = select(wall, vec2(select(xMajor, dpx.z, dpx.x), dpx.y), dpx.xz).div(sc).toVar();
      const pGy = select(wall, vec2(select(xMajor, dpy.z, dpy.x), dpy.y), dpy.xz).div(sc).toVar();
      const fp = max(abs(pGx.x).add(abs(pGy.x)), abs(pGx.y).add(abs(pGy.y)));
      const aa = clamp(fp.sub(0.02).div(0.30).oneMinus(), 0.0, 1.0).toVar();
      const Tp = select(wall, select(xMajor, vec3(0.0, 0.0, 1.0), vec3(1.0, 0.0, 0.0)), vec3(1.0, 0.0, 0.0));
      const Bp = select(wall, vec3(0.0, 1.0, 0.0), vec3(0.0, 0.0, 1.0));
      If(mdLive(mid).and(fade.greaterThan(0.005)).and(aa.greaterThan(0.005)), () => {
        const d = vec3(0.0).toVar();
        const dOf = (t) => t.xy.sub(0.5).mul(2.0);
        If(wall, () => {
          if (ctx.detail.wallBlend === false) {
            const slope = dOf(mdTap(matNormalNode, pUV, pGx, pGy, layer));
            d.assign(Tp.mul(slope.x).add(Bp.mul(slope.y)));
            return;
          }
          const bw = mdBiW(nGeo);
          const da = dOf(mdTap(matNormalNode, vec2(wp.z, wp.y).div(sc), vec2(dpx.z, dpx.y).div(sc), vec2(dpy.z, dpy.y).div(sc), layer));
          const db = dOf(mdTap(matNormalNode, vec2(wp.x, wp.y).div(sc), vec2(dpx.x, dpx.y).div(sc), vec2(dpy.x, dpy.y).div(sc), layer));
          d.assign(vec3(db.x.mul(bw.y), da.y.mul(bw.x).add(db.y.mul(bw.y)), da.x.mul(bw.x)));
        }).ElseIf(mdHex(mid), () => {
          const hx = mdHexGrid(pUV);
          const d1 = dOf(mdTap(matNormalNode, pUV.add(hx.o1), pGx, pGy, layer));
          const d2 = dOf(mdTap(matNormalNode, pUV.add(hx.o2), pGx, pGy, layer));
          const d3 = dOf(mdTap(matNormalNode, pUV.add(hx.o3), pGx, pGy, layer));
          const dd = d1.mul(hx.w.x).add(d2.mul(hx.w.y)).add(d3.mul(hx.w.z)).mul(mdVarScale(hx.w));
          d.assign(vec3(dd.x, 0.0, dd.y));
        }).Else(() => {
          // Relief on: a gravel pixel the POM march tapped already holds this uv's RG (#7940 m2).
          const tg = mdPomOffset ? vec2(pomRG).toVar() : null;
          if (tg) If(tg.x.lessThan(0.0), () => { tg.assign(mdTap(matNormalNode, pUV, pGx, pGy, layer).xy); });
          const dg = dOf(tg || mdTap(matNormalNode, pUV, pGx, pGy, layer));
          d.assign(vec3(dg.x, 0.0, dg.y));
        });
        // c. detail normal: the same layer at a finer tile, fading out between 6 and 15 m.
        const df = clamp(vd.sub(6.0).div(9.0).oneMinus(), 0.0, 1.0).toVar();
        if (ctx.detail.detailNormal !== false) If(df.greaterThan(0.005), () => {
          const dt = dOf(mdTap(matNormalNode, pUV.mul(MD_DETAIL_FREQ), pGx.mul(MD_DETAIL_FREQ), pGy.mul(MD_DETAIL_FREQ), layer));
          d.addAssign(Tp.mul(dt.x).add(Bp.mul(dt.y)).mul(df.mul(MD_DETAIL_AMT)));
        });
        const amt = select(mid.equal(16.0), float(0.10), float(0.55)).mul(U.matTexMix).mul(fade).mul(aa);
        N.assign(normalize(N.add(d.mul(amt))));
      });
      return N;
    }) : null;

    // Returns vec4(albedo, rough), matching applyMaterialTex.
    const applyMaterialTexHd = MAT_DETAIL ? Fn(([mid, albedoIn, roughIn, wpIn, nrmIn, vd, dpx, dpy, pom]) => {
      const albedo = vec3(albedoIn).toVar();
      const rough = float(roughIn).toVar();
      const wp = vec3(wpIn).toVar();
      const far = clamp(vd.sub(180.0).div(340.0).oneMinus(), 0.0, 1.0).toVar();
      If(mdLive(mid).and(far.greaterThan(0.001)), () => {
        const sc = max(matTexScaleOf(mid), float(0.0001)).toVar();
        const layer = int(matTexLayer(mid));
        const t = vec4(0.5).toVar();
        If(matWallLike(matTexLayer(mid)), () => {
          if (ctx.detail.wallBlend === false) {
            const xMajor = abs(nrmIn.x).greaterThan(abs(nrmIn.z));
            const uv = (v) => vec2(select(xMajor, v.z, v.x), v.y).div(sc);
            t.assign(mdTap(matAlbedoNode, uv(wp), uv(dpx), uv(dpy), layer));
            return;
          }
          const bw = mdBiW(normalize(vec3(nrmIn)));
          const ta = mdTap(matAlbedoNode, vec2(wp.z, wp.y).div(sc), vec2(dpx.z, dpx.y).div(sc), vec2(dpy.z, dpy.y).div(sc), layer);
          const tb = mdTap(matAlbedoNode, vec2(wp.x, wp.y).div(sc), vec2(dpx.x, dpx.y).div(sc), vec2(dpy.x, dpy.y).div(sc), layer);
          t.assign(ta.mul(bw.x).add(tb.mul(bw.y)));
        }).ElseIf(mdHex(mid), () => {
          const uv = wp.xz.div(sc).toVar();
          const gx = dpx.xz.div(sc), gy = dpy.xz.div(sc);
          const hx = mdHexGrid(uv);
          const mean = matAlbedoNode.sample(uv).level(float(16.0)).depth(layer).toVar();
          const dv = mdTap(matAlbedoNode, uv.add(hx.o1), gx, gy, layer).sub(mean).mul(hx.w.x)
            .add(mdTap(matAlbedoNode, uv.add(hx.o2), gx, gy, layer).sub(mean).mul(hx.w.y))
            .add(mdTap(matAlbedoNode, uv.add(hx.o3), gx, gy, layer).sub(mean).mul(hx.w.z));
          t.assign(clamp(mean.add(dv.mul(mdVarScale(hx.w))), 0.0, 1.0));
        }).Else(() => {
          t.assign(mdTap(matAlbedoNode, wp.xz.add(pom).div(sc), dpx.xz.div(sc), dpy.xz.div(sc), layer));
        });
        const k = U.matTexMix.mul(far).toVar();
        albedo.assign(mix(albedo, albedo.mul(t.xyz).mul(2.0), k));
        rough.assign(clamp(mix(rough, t.w, k.mul(0.8)), 0.04, 1.0));
      });
      return vec4(albedo, rough);
    }) : null;

    /* roadMarkings (js/render/glx/shaders/glsl-lit.js) — the painted lines
     * The white edge lines and the dashed centre line are NOT geometry and NOT
     * vertex colour: js/track/core/mesh.js stopped emitting them as colour and
     * the fragment shader now draws them analytically from the road's
     * track-space coords (arc-length s, signed lateral x, half-width), carried
     * by the `trk` attribute (js/render/glx/glx.js, tlx.js buildGeometry). This port
     * did not exist, so every road on this backend rendered as bare tarmac.
     *
     * DERIVATIVES ARE UNCONDITIONAL. GLX opens with `if (hw <= 0.5) return;`
     * and takes fwidth() after it — legal in GLSL, but the same shape in TSL
     * puts a derivative inside non-uniform control flow, which is a HARD WGSL
     * compile error (and it is reported asynchronously, so the backend boots
     * clean and then draws wrong). Both fwidth() calls are therefore hoisted
     * above the road test; only the derivative-free body sits in the branch.
     * Returns vec4(albedo, rough), matching applyMaterial's packing. */
    // MUST match PitLane.laneWidth(): the lane yields to the racing surface on a
    // narrow circuit (a flat lane would leave Monaco only 6.7 m to race on).
    const PIT_LANE_W = 3.2;
    const PIT_LANE_MIN = 2.4;
    const PIT_MIN_RACING = 7.0;
    const roadMarkings = Fn(([trkIn, albedoIn, roughIn]) => {
      const s = float(trkIn.x).toVar();
      const x = float(trkIn.y).toVar();
      const hw = float(trkIn.z).toVar();
      // Hoisted derivatives — see the note above. MIP uses the RAW
      // footprint (WGX/GLX roadMarkings) so a saturated 0.30 AA ceiling
      // keeps paint instead of erasing it.
      const fwX = max(fwidth(x), 1e-4).toVar();
      const aaX = min(fwX, 0.30).toVar();
      const aaS = clamp(fwidth(s).div(7.0), 1e-4, 0.24).toVar();
      const albedo = vec3(albedoIn).toVar();
      const rough = float(roughIn).toVar();
      // hw > 0.5 marks road SURFACE; every other mesh reads trk = (0,0,0), and
      // the kerb ribbon / edge skirt push hw 0 so they are skipped too. The
      // branch holds no derivative (both fwidths are above it), so it is legal
      // in non-uniform control flow and off-road fragments skip the whole body.
      If(hw.greaterThan(0.5), () => {
        // Edge lines — a 0.20 m band just inside each tarmac edge.
        const dEdge = abs(abs(x).sub(hw.sub(0.10))).toVar();
        const edge = smoothstep(aaX.mul(-1.0).add(0.10), aaX.add(0.10), dEdge).oneMinus().toVar();

        // Dashed centre line — 0.60 m wide, 7 m period, 50 % duty, measured from
        // the dash CENTRE so the band is symmetric and wraps at the period seam.
        const band = smoothstep(aaX.mul(-1.0).add(0.30), aaX.add(0.30), abs(x)).oneMinus().toVar();
        const ph = fract(s.div(7.0)).toVar();
        const dash = smoothstep(aaS.mul(-1.0).add(0.25), aaS.add(0.25), abs(ph.sub(0.25))).oneMinus().toVar();

        // Sub-pixel minification: fade amplitude rather than let a half-covered
        // band strobe. Soft knee on the RAW footprint (same 0.10/0.55 as WGX).
        const mip = clamp(fwX.sub(0.10).div(0.55).oneMinus(), 0.0, 1.0).toVar();
        const base = max(edge, band.mul(dash)).toVar();
        const m = base.mul(mip).toVar();

        albedo.assign(mix(albedo, vec3(0.95, 0.95, 0.97), m));
        rough.assign(mix(rough, 0.55, m));    // paint is smoother than tarmac
        // GLX's two branches (uniform y first, then the window): the skipped work
        // mixes with weight exactly 0, and the bodies hold no derivative. w is the lap
        // length (> 0; 1 when absent), so mod() never sees 0 (PitLane.laneUniform).
        const lenM = float(U.pitLane.y).toVar();
        If(lenM.greaterThan(0.0), () => {
          // THE PIT LANE (mirror of GLX/WGX roadMarkings): the outermost strip of
          // the road across the window, separated by a solid line. `through` uses
          // the wrapped interval because the window straddles the start/finish
          // line on every circuit.
          const L = float(U.pitLane.w).toVar();
          const through = mod(s.sub(U.pitLane.x).add(L), L).toVar();
          If(through.lessThanEqual(lenM), () => {
            const laneW = min(float(PIT_LANE_W), max(float(PIT_LANE_MIN), hw.mul(2.0).sub(PIT_MIN_RACING))).toVar();
            const lx = hw.sub(laneW).mul(U.pitLane.z).toVar();
            // WIDER than an edge line (0.20 against 0.10): the boundary is an
            // instruction, not a hint about where the tarmac stops.
            const pitBand = smoothstep(aaX.mul(-1.0).add(0.20), aaX.add(0.20), abs(x.sub(lx))).oneMinus().toVar();
            const fadeIn = smoothstep(0.0, 2.0, through).toVar();
            const fadeOut = smoothstep(0.0, 6.0, lenM.sub(through)).toVar();
            // Everything on the pit side of the boundary — still branchless, and via
            // select() rather than step(): step is NOT in this file's TSL destructure
            // and a missing symbol here fails ASYNCHRONOUSLY, which is the exact
            // failure mode the header warns about (boots clean, draws wrong). select
            // is already the idiom two lines up.
            const inLane = select(x.sub(lx).mul(U.pitLane.z).greaterThanEqual(0.0), float(1.0), float(0.0)).toVar();
            // THE ENTRANCE bar. NOT gated by fadeIn, for the GLX reason: fading in
            // the very mark that says "the lane starts here" defeats the mark.
            const bar = smoothstep(0.4, 1.0, through).sub(smoothstep(2.4, 3.0, through)).mul(inLane).toVar();
            // YOUR BOX, mirroring GLX and WGX: two transverse ends and two rails, so
            // it reads as a bay you park IN. Branchless throughout — select(), never
            // step(), because step is not in this file's TSL destructure and a missing
            // symbol here fails ASYNCHRONOUSLY (boots clean, draws wrong).
            const hasBox = select(float(U.pitBox.y).greaterThan(0.0), float(1.0), float(0.0)).toVar();
            const dBox = abs(through.sub(U.pitBox.x)).toVar();
            const bEnds = smoothstep(0.12, 0.30, abs(dBox.sub(U.pitBox.y))).oneMinus().toVar();
            const bSpan = select(dBox.lessThan(float(U.pitBox.y)), float(1.0), float(0.0)).toVar();
            const bRails = max(smoothstep(0.12, 0.30, abs(x.sub(lx))).oneMinus(),
                               smoothstep(0.12, 0.30, abs(abs(x).sub(hw))).oneMinus()).toVar();
            const boxM = max(bEnds, bSpan.mul(bRails)).mul(inLane).mul(hasBox).toVar();
            const pitLine = max(max(pitBand.mul(fadeIn), bar), boxM).mul(fadeOut).mul(mip).toVar();
            const pitFill = inLane.mul(fadeIn).mul(fadeOut).toVar();

            // The lane SURFACE, then its blue boundary + entrance. Mirrors GLX
            // pitFloor / pitPaint and WGX PIT_FLOOR / PIT_PAINT.
            albedo.assign(mix(albedo, vec3(0.15, 0.16, 0.19), pitFill.mul(0.35)));
            albedo.assign(mix(albedo, vec3(0.10, 0.36, 0.86), pitLine));
            rough.assign(mix(rough, 0.55, pitLine));
          });
        });
      });
      return vec4(albedo, rough);
    });

    /* applyMaterial (js/render/glx/shaders/glsl-lit.js): albedo + roughness modulation for the
     *    15 track materials. nrmIn = the RAW varying normal (vNrm), matching
     *    the GLSL call site. Returns vec4(albedo, rough). */
    const applyMaterial = Fn(([mid, albedoIn, roughIn, wpIn, nrmIn, vd]) => {
      const albedo = vec3(albedoIn).toVar();
      const rough = float(roughIn).toVar();
      const wp = vec3(wpIn).toVar();
      const nrm = vec3(nrmIn).toVar();
      const far = clamp(vd.sub(90.0).div(170.0).oneMinus(), 0.0, 1.0).toVar();   // coarse: mid range
      const near = clamp(vd.sub(26.0).div(64.0).oneMinus(), 0.0, 1.0).toVar();   // fine: near field
      // Includes ASPHALT(16) — see the applyMaterialNormal note above.
      const inRange = mid.greaterThan(0.5).and(mid.lessThan(16.5)).and(mid.notEqual(15.0));
      // World footprints + fwidth BEFORE the inRange/far gate (varying CF).
      const an = abs(normalize(nrm)).toVar();
      const wall = an.y.lessThan(0.6);
      const hc = select(an.x.greaterThan(an.z), wp.z, wp.x).toVar();
      const y = wp.y.toVar();
      const fwHc = fwidth(hc).toVar();
      const fwY = fwidth(y).toVar();
      // fwidth(k*v) == k*fwidth(v) for k > 0: rescales, not 7 more derivative pairs.
      const fwY125 = fwY.div(1.25);
      const fwHcPw = fwHc.div(1.6);   // glass pw=1.6
      const fwYPh = fwY.div(1.4);     // glass ph=1.4
      const fwHc035 = fwHc.div(0.35);
      const fwHc13 = fwHc.mul(1.3);
      const fwY13 = fwY.mul(1.3);
      const fwTy = fwidth(fract(y.div(0.34))).toVar();   // NOT linear (fract): a real fwidth
      const ridgePhase0 = hc.mul(7.5);
      const fwRidge = fwHc.mul(7.5);                     // == fwidth(ridgePhase0)
      If(inRange.and(far.greaterThan(0.001)), () => {
        If(mid.equal(1.0), () => {          // CONCRETE — panels + speckle + seams
          albedo.mulAssign(vnoise(wp.xz.mul(0.09).add(y.mul(0.05))).sub(0.5).mul(0.16).mul(far).add(1.0));
          If(near.greaterThan(0.0), () => {   // exact-zero gate (hunt 2 G4, as GLX)
            albedo.mulAssign(vnoise(vec2(hc, y).mul(6.0)).sub(0.5).mul(0.10).mul(near).add(1.0));
          });
          // fwidth-AA the seam on the PRE-fract coordinate (js/render/glx/shaders/glsl-lit.js)
          const seam = smoothstepDown(max(float(0.05), fwY125), 0.0,
            abs(fract(y.div(1.25)).sub(0.5)).sub(0.46)).mul(0.14).mul(near);
          albedo.mulAssign(select(wall, seam.oneMinus(), float(1.0)));
          rough.assign(min(1.0, rough.add(far.mul(0.08))));
        }).ElseIf(mid.equal(2.0), () => {   // BRICK — courses + joints + tint
          const ch = 0.20, bl = 0.42, mort = 0.06;
          const row = floor(y.div(ch));
          const off = mod(row, 2.0).mul(0.5 * bl);
          const bx = fract(hc.add(off).div(bl)), by = fract(y.div(ch));
          // mort is WORLD-space — AA width = raw hc/y footprint (js/render/glx/shaders/glsl-lit.js)
          const mortAA = max(float(mort), max(fwHc, fwY));
          const joint = max(smoothstepDown(mortAA, 0.0, min(bx, bx.oneMinus()).mul(bl)),
                            smoothstepDown(mortAA, 0.0, min(by, by.oneMinus()).mul(ch)));
          const bh = vnoise(vec2(floor(hc.add(off).div(bl)), row).mul(1.3));
          const brick = albedo.mul(bh.mul(0.42).add(0.82)).mul(vec3(1.06, 0.99, 0.92));
          const mortar = mix(albedo, vec3(0.60, 0.58, 0.55), 0.6);
          albedo.assign(mix(brick, mortar, joint.mul(near)));
          rough.assign(min(1.0, rough.add(far.mul(0.12))));
        }).ElseIf(mid.equal(3.0), () => {   // GLASS — mullion grid + pane variation
          const pw = 1.6, ph = 1.4, mull = 0.11;
          const gx = fract(hc.div(pw)), gy = fract(y.div(ph));
          // NORMALIZED-space AA: fwidth of the pre-fract pane fraction (js/render/glx/shaders/glsl-lit.js)
          const mullAA = max(float(mull), max(fwHcPw, fwYPh));
          const bar = max(smoothstepDown(mullAA, 0.0, min(gx, gx.oneMinus())),
                          smoothstepDown(mullAA, 0.0, min(gy, gy.oneMinus())));
          albedo.mulAssign(vnoise(vec2(floor(hc.div(pw)), floor(y.div(ph))).mul(1.7)).sub(0.5).mul(0.5).mul(far).add(1.0));
          albedo.assign(mix(albedo, albedo.mul(0.32), bar.mul(near)));
          rough.assign(mix(rough, min(rough, 0.12), near));
        }).ElseIf(mid.equal(4.0), () => {   // METAL — brushed streaks, glossier
          const brushFade = clamp(vd.sub(26.0).div(29.0).oneMinus(), 0.0, 1.0);   // 26-55 m
          If(brushFade.greaterThan(0.0), () => {
            albedo.mulAssign(vnoise(vec2(hc.mul(40.0), y.mul(2.0))).sub(0.5).mul(0.12).mul(brushFade).add(1.0));
          });
          rough.assign(clamp(rough.sub(far.mul(0.15)), 0.05, 1.0));
        }).ElseIf(mid.equal(5.0), () => {   // WOOD — grain + plank seams
          If(near.greaterThan(0.0), () => {
            albedo.mulAssign(vnoise(vec2(hc.mul(3.0), y.mul(22.0))).sub(0.5).mul(0.18).mul(near).add(1.0));
          });
          // normalized-space AA (as glass) — js/render/glx/shaders/glsl-lit.js
          albedo.mulAssign(smoothstepDown(max(float(0.05), fwHc035), 0.0,
            abs(fract(hc.div(0.35)).sub(0.5)).sub(0.46)).mul(0.16).mul(near).oneMinus());
        }).ElseIf(mid.equal(6.0), () => {   // FOLIAGE — dapple + green variation
          const d = vnoise(wp.xz.mul(2.4).add(wp.y.mul(1.6))).mul(0.6).toVar();
          If(near.greaterThan(0.0), () => { d.addAssign(vnoise(wp.xz.mul(9.0)).mul(0.4).mul(near)); });
          albedo.mulAssign(d.sub(0.5).mul(0.34).mul(far).add(1.0));
          albedo.y.mulAssign(d.sub(0.5).mul(0.10).mul(far).add(1.0));
        }).ElseIf(mid.equal(7.0), () => {   // FABRIC — fine weave speckle
          const weaveFade = clamp(vd.sub(26.0).div(34.0).oneMinus(), 0.0, 1.0);   // 26-60 m
          If(weaveFade.greaterThan(0.0), () => {
            albedo.mulAssign(vnoise(vec2(hc, y).mul(26.0)).sub(0.5).mul(0.14).mul(weaveFade).add(1.0));
          });
        }).ElseIf(mid.equal(8.0), () => {   // SAND — grain + dune ripple
          const sandG = float(0.0).toVar();
          If(near.greaterThan(0.0), () => { sandG.assign(vnoise(wp.xz.mul(5.0)).sub(0.5).mul(0.12).mul(near)); });
          albedo.mulAssign(sandG
            .add(sin(wp.x.mul(0.7).add(vnoise(wp.xz.mul(0.2)).mul(6.0))).mul(0.05).mul(far))
            .add(1.0));
        }).ElseIf(mid.equal(9.0), () => {   // GRASS — bladed clumps + tone
          const g = vnoise(wp.xz.mul(3.5)).mul(0.6).toVar();
          If(near.greaterThan(0.0), () => { g.addAssign(vnoise(wp.xz.mul(14.0)).mul(0.4).mul(near)); });
          g.subAssign(0.5);
          albedo.mulAssign(g.mul(0.22).mul(far).add(1.0));
          albedo.y.mulAssign(g.mul(0.08).mul(far).add(1.0));
        }).ElseIf(mid.equal(10.0), () => {  // ROCK — craggy multi-scale tone
          const r = vnoise(wp.xz.mul(0.9).add(y.mul(0.6))).mul(0.6)
            .add(vnoise(wp.xz.mul(4.5)).mul(0.4)).sub(0.5);
          albedo.mulAssign(r.mul(0.30).mul(far).add(1.0));
          rough.assign(min(1.0, rough.add(far.mul(0.16))));
        }).ElseIf(mid.equal(11.0), () => {  // SNOW — bright, cool crevices, sparkle
          const s = vnoise(wp.xz.mul(1.6).add(y.mul(0.4))).sub(0.5);
          albedo.mulAssign(s.mul(0.10).mul(far).add(1.0));
          albedo.z.mulAssign(s.mul(0.05).mul(far).oneMinus());
          const sparkleFade = clamp(vd.sub(26.0).div(34.0).oneMinus(), 0.0, 1.0);   // 26-60 m
          If(sparkleFade.greaterThan(0.0), () => {
            albedo.mulAssign(vnoise(wp.xz.mul(24.0)).sub(0.5).mul(0.06).mul(sparkleFade).add(1.0));
          });
          rough.assign(clamp(rough.sub(far.mul(0.10)), 0.05, 1.0));
        }).ElseIf(mid.equal(12.0), () => {  // ROOF — ridged courses, warm bands
          const ty = fract(y.div(0.34));
          const shadeAA = clamp(fwTy.mul(6.0).oneMinus(), 0.0, 1.0);   // ridge-sine AA (js/render/glx/shaders/glsl-lit.js)
          const shade = sin(ty.mul(3.14159)).mul(shadeAA);
          albedo.mulAssign(shade.mul(0.16).add(0.88));
          If(near.greaterThan(0.0), () => {
            albedo.mulAssign(vnoise(vec2(hc.mul(2.0), floor(y.div(0.34))).mul(3.0)).sub(0.5).mul(0.14).mul(near).add(1.0));
          });
          rough.assign(min(1.0, rough.add(far.mul(0.10))));
        }).ElseIf(mid.equal(13.0), () => {  // STONE — jittered blocks, deep mortar
          const cell = floor(vec2(hc, y).mul(1.3));
          const f = fract(vec2(hc, y).mul(1.3)).sub(hash21(cell).mul(0.12));
          const d = min(min(f.x, f.x.oneMinus()), min(f.y, f.y.oneMinus()));
          // normalized-space AA in the *1.3 fract domain (js/render/glx/shaders/glsl-lit.js)
          const jointAA = max(float(0.16), max(fwHc13, fwY13));
          const joint = smoothstep(0.0, jointAA, d);
          const block = albedo.mul(hash21(cell).mul(0.4).add(0.80));
          const mortar = mix(albedo, vec3(0.42, 0.40, 0.37), 0.65);
          albedo.assign(mix(mortar, block, joint.mul(near)));
          rough.assign(min(1.0, rough.add(far.mul(0.18))));
        }).ElseIf(mid.equal(14.0), () => {  // RUST/CORRUGATED — ridges + rust streaks
          const ridgeAA = clamp(fwRidge.mul(3.0).oneMinus(), 0.0, 1.0);  // corrugation AA (js/render/glx/shaders/glsl-lit.js)
          const ridge = sin(ridgePhase0).mul(ridgeAA);
          albedo.mulAssign(ridge.mul(0.18).add(0.85));
          const rust = smoothstep(0.55, 0.9, vnoise(vec2(hc.mul(0.8), y.mul(0.35)).add(5.0)));
          albedo.assign(mix(albedo, albedo.mul(vec3(0.62, 0.42, 0.28)), rust.mul(0.5).mul(far)));
          rough.assign(min(1.0, rough.add(far.mul(0.14))));
        }).ElseIf(mid.equal(16.0), () => {  // ASPHALT — aggregate speckle + wear patches (js/render/glx/shaders/glsl-lit.js)
          // Deliberately understated: this is the surface under the car for the
          // whole race, so it gets tone variation rather than pattern. No
          // fract()/sin() term at all — nothing here can strobe, only soften.
          albedo.mulAssign(vnoise(wp.xz.mul(0.035)).sub(0.5).mul(0.10).mul(far).add(1.0));
          If(near.greaterThan(0.0), () => {
            albedo.mulAssign(vnoise(wp.xz.mul(7.0)).sub(0.5).mul(0.13).mul(near).add(1.0));
          });
          rough.assign(min(1.0, rough.add(far.mul(0.10))));
        });
      });
      return vec4(albedo, rough);
    });

    /* the fragment (main() in js/render/glx/shaders/glsl-lit.js) per material variant
     * matU = the per-draw material scalars as uniform nodes (one set per
     * cached variant — every variant compiles to the SAME program text, so
     * three's program cache dedupes the actual GL compiles). */
    // `chunked` = this variant is only ever bound to createChunkedMesh
    // geometry (the city props / glass). Those never carry track coords, so
    // the variant omits BOTH the `trk` attribute read and roadMarkings(). That
    // is what lets tlx-chunked.js skip the attribute entirely: 12 B/vertex on
    // a multi-million-vertex street circuit is ~27 MB of zeros, on the one
    // buffer the whole chunked subsystem exists to keep small (see its header
    // — the staged-release mobile-OOM guard). GLX pays nothing there either:
    // its aTrk is per-mesh optional (js/render/glx/glx.js trk attrib) and a disabled attrib
    // array reads a constant (0,0,0), which a node material cannot express.
    // Cost: one extra program. INVARIANT: a chunked mesh must only ever be
    // drawn through drawChunked/castShadowChunked (it is — js/game.js,4810).
    /** One packed slot of U.wetSegs (vec4[6]): slot i = row i/4, lane i%4. */
    const wetSlot = (i) => {
      // int literals throughout: GLSL mod() is float-only and WGSL refuses an i32 == f32 compare.
      const row = i.div(int(4)), r = U.wetSegs.element(row), c = i.sub(row.mul(int(4)));
      return select(c.equal(int(0)), r.x, select(c.equal(int(1)), r.y, select(c.equal(int(2)), r.z, r.w)));
    };
    /** One packed groove knot of U.grooveKn (vec4[3]): knot i = row i/4, lane i%4. */
    const grooveSlot = (i) => {
      const row = i.div(int(4)), r = U.grooveKn.element(row), c = i.sub(row.mul(int(4)));
      return select(c.equal(int(0)), r.x, select(c.equal(int(1)), r.y, select(c.equal(int(2)), r.z, r.w)));
    };
    /** The road's wetness at this fragment (#6909 phase 2): on a mesh with track
     *  coords (trk = s, x, hw; road, kerbs and verges) the per-sector slots,
     *  interpolated between segment centres (i + 0.5) / WET_SEGS and wrapping at
     *  the line; anywhere else, or with no array (wetLap 0), the global value.
     *  Fn-body statements only (STANDING RULE); dry laps skip the taps. */
    function roadWetness(trkA) {
      const wL = float(U.wetness).toVar();
      if (!trkA) return wL;
      const hasTrk = trkA.z.greaterThan(0.5).or(abs(trkA.y).greaterThan(0.0)).or(trkA.x.greaterThan(0.0));
      If(U.wetMax.greaterThan(0.001).and(U.wetLap.greaterThan(0.0)).and(hasTrk), () => {
        const f = fract(trkA.x.div(U.wetLap)).mul(float(WET_SEGS)).sub(0.5);
        const fl = floor(f).toVar(), t = f.sub(fl);
        const i0 = int(mod(fl.add(float(WET_SEGS)), float(WET_SEGS))).toVar();
        const i1 = int(mod(fl.add(float(WET_SEGS + 1)), float(WET_SEGS))).toVar();
        wL.assign(mix(wetSlot(i0), wetSlot(i1), t));
        // THE DRYING LINE (#7743) — WeatherArc.wetnessAt's lateral term, constant for constant, on the road
        // surface (hw > 0.5): w·(1 − k·K·exp(−d²)·√(1 − w)), d = (x − grooveX(s/lap)) / W, grooveX the
        // smoothstepped knots. Weather state only; no curvature, no racing line (docs/PHYSICS.md SURFACE).
        If(U.grooveK.greaterThan(0.001).and(trkA.z.greaterThan(0.5)), () => {
          const q = fract(trkA.x.div(U.wetLap)).mul(float(GROOVE_N));
          const qf = floor(q).toVar(), u = q.sub(qf);
          const g0 = int(mod(qf, float(GROOVE_N))).toVar();
          const g1 = int(mod(qf.add(1.0), float(GROOVE_N))).toVar();
          const gx = mix(grooveSlot(g0), grooveSlot(g1), u.mul(u).mul(u.mul(-2.0).add(3.0)));
          const d = trkA.y.sub(gx).div(DRYLINE_W);
          wL.mulAssign(float(1.0).sub(U.grooveK.mul(DRYLINE_K).mul(exp(d.mul(d).negate())).mul(sqrt(max(wL.oneMinus(), 0.0)))));
        });
      });
      return wL;
    }

    function buildFragment(matU, chunked, instanced, fx) {
      return Fn(() => {
        // STANDING-RULE ANCHORS: unconditional Fn-body .toVar() on every
        // shared varying-derived node BEFORE any conditional use.
        const wp = vec3(positionWorld).toVar();               // vWorldPos
        // vNrm (raw varying). normalWorldGeometry, NOT normalWorld: r187's
        // normalWorld is MeshBasicNodeMaterial.setupNormal() = normalViewGeometry
        // x (frontFacing*2-1) on DoubleSide, rotated by the inverse view per
        // fragment, so the flip below cancelled it and back faces lit with the
        // normal pointing AWAY from the viewer (GLX flips once). This one is the
        // world normal carried as a varying, unflipped, normalized once.
        const Nvary = vec3(normalWorldGeometry).toVar();
        const objP = vec3(positionGeometry).toVar();          // vObjPos
        const vertexColor = vec3(attribute("color", "vec3")).toVar();
        const albedoIn = instanced
          ? vertexColor.mul(attribute("instanceTint", "vec3")).toVar()
          : vertexColor;                                             // vCol
        // Smooth attribute, same as before the garage-blank regression.
        // GLX is `flat out float vMat`; a TSL `varying().setInterpolation(FLAT)`
        // compiled but the garage turntable drew nothing (software GL / three
        // r185). FLAG wave still reads the per-vertex attribute in the VS.
        const matA = float(attribute("mat", "float")).toVar();       // vMat
        // vTrk — road track-space (s, x, halfWidth); (0,0,0) on every other
        // non-chunked mesh. Anchored here with the other varyings per the
        // standing rule, because roadMarkings() takes derivatives of it.
        const trkA = chunked ? null : vec3(attribute("trk", "vec3")).toVar();  // vTrk
        // Hammered cotangent inputs: anchor derivatives before any If graph.
        // Hammered (43) is a livery finish, so it only draws with carFinish (grade-tint.js carPaint, the garage
        // mirror resolve), a per-draw UNIFORM: the derivatives stay in uniform control flow, and every other lit
        // fragment skips their 10 components (#4556; the same gate as the fnDx finish anti-alias below).
        const hmUV = objP.xz.add(objP.y.mul(vec2(0.73, -0.61))).toVar();
        const hmDP1 = vec3(0.0).toVar(), hmDP2 = vec3(0.0).toVar();
        const hmDUV1 = vec2(0.0).toVar(), hmDUV2 = vec2(0.0).toVar();
        If(matU.carFinish.greaterThan(0.5), () => {
          hmDP1.assign(dFdx(wp)); hmDP2.assign(dFdy(wp));
          hmDUV1.assign(dFdx(hmUV)); hmDUV2.assign(dFdy(hmUV));
        });
        const vd = length(wp.sub(cameraPosition)).toVar();    // vDist
        // matDetail: the baked taps' explicit gradients, taken here in uniform flow (absent below EXTREME).
        const mdDx = MAT_DETAIL ? dFdx(wp).toVar() : null, mdDy = MAT_DETAIL ? dFdy(wp).toVar() : null;
        // Puddle shape (wet block): derivatives taken here, in uniform control flow
        // (the WebGPU path compiles this graph to WGSL, which requires it) — an If
        // on UNIFORMS is still uniform. Only the puddle pool reads them: PUDDLES off or no road
        // past Puddles.K.WET_ON (0.6, the pg smoothstep below) skips them (#7940 m1).
        const trkRightXZ = trkA ? vec2(0.0).toVar() : null;
        if (trkA) If(U.wetMax.greaterThan(0.6).and(U.puddles.greaterThan(0.0)), () => {
          trkRightXZ.assign(dFdx(wp.xz).mul(dFdx(trkA.y)).add(dFdy(wp.xz).mul(dFdy(trkA.y))));
        });
        // wL: THIS fragment's road wetness — the per-sector slot at its trk.s on
        // a mesh with track coords (road, kerbs, verges), else the global value
        // (#6909). Fn-body level; no derivatives inside, so its If may diverge.
        const wL = roadWetness(trkA);
        const V = normalize(cameraPosition.sub(wp)).toVar();

        // Two-sided lighting: flip N toward the viewer on back fragments
        // (js/render/glx/shaders/glsl-lit.js). Nvary carries no faceDirection flip.
        const N = select(frontFacing, Nvary, Nvary.negate()).toVar();
        N.assign(normalize(N));

        // ground micro-normal relief (uDetail — js/render/glx/shaders/glsl-lit.js)
        // matU.detail is a per-draw UNIFORM: the If is uniform control flow, so the
        // footprint's derivatives may sit in it. A per-fragment gate would not.
        If(matU.detail.greaterThan(0.001), () => {
          const mnFp = max(fwidth(wp.x), fwidth(wp.z)).toVar();
          const mnFade = clamp(vd.sub(25.0).div(70.0).oneMinus(), 0.0, 1.0)
            .mul(wL.mul(0.75).oneMinus()).toVar();   // the sector's water fills the relief (#6909)
          // footprint fade — grazing-angle crawl guard (0.15/0.70 constants)
          mnFade.mulAssign(clamp(mnFp.sub(0.15).div(0.70).oneMinus(), 0.0, 1.0));
          If(mnFade.greaterThan(0.01), () => {
            const mnp = wp.xz.mul(1.7);
            if (ROAD_NORMAL_V2) {
              // -grad h, h = 0.7 vn(p) + 0.3 vn(3.9p): weights 0.7*0.976 and 0.3*3.9*0.769
              const g = vnoiseGrad(mnp).yz.mul(0.683).add(vnoiseGrad(mnp.mul(3.9)).yz.mul(0.900));
              N.assign(normalize(N.sub(vec3(g.x, 0.0, g.y).mul(matU.detail.mul(0.4).mul(mnFade)))));
              return;
            }
            const e = 0.22;
            const h0 = vnoise(mnp).mul(0.7).add(vnoise(mnp.mul(3.9)).mul(0.3));
            const hx = vnoise(mnp.add(vec2(e, 0.0))).mul(0.7)
              .add(vnoise(mnp.mul(3.9).add(vec2(e * 3.9, 0.0))).mul(0.3));
            const hz = vnoise(mnp.add(vec2(0.0, e))).mul(0.7)
              .add(vnoise(mnp.mul(3.9).add(vec2(0.0, e * 3.9))).mul(0.3));
            N.assign(normalize(N.add(vec3(h0.sub(hx), 0.0, h0.sub(hz))
              .mul(matU.detail.mul(0.4).mul(mnFade).div(e)))));
          });
        });

        // Geometric normal for the clearcoat lobes + env mirror — captured
        // AFTER the ground relief, BEFORE paint/material bumps (js/render/glx/shaders/glsl-lit.js).
        const Ngeo = vec3(N).toVar();

        // car surface ids 20-44 (car3d.js SURFACES; js/render/glx/shaders/glsl-lit.js)
        // FINISHES 60-85 (CarMaterials.FINISH_RESERVED): ride an existing base branch, tinted after the metal block
        // (js/render/glx/shaders/glsl-lit.js). The rows test surfaceId (surface-id-parity).
        const surfaceId = floor(matA.add(0.5)).toVar();
        const finishId = surfaceId.toVar();
        If(surfaceId.equal(62.0).or(surfaceId.equal(67.0)).or(surfaceId.equal(68.0)).or(surfaceId.equal(69.0)).or(surfaceId.equal(70.0))
          .or(surfaceId.equal(74.0)).or(surfaceId.equal(81.0)).or(surfaceId.equal(82.0)).or(surfaceId.equal(83.0)).or(surfaceId.equal(84.0)), () => { surfaceId.assign(20.0); });
        If(surfaceId.equal(61.0).or(surfaceId.equal(71.0).or(surfaceId.equal(85.0))), () => { surfaceId.assign(28.0); });
        If(surfaceId.equal(63.0).or(surfaceId.equal(65.0)), () => { surfaceId.assign(29.0); });
        If(surfaceId.equal(72.0), () => { surfaceId.assign(34.0); });
        If(surfaceId.equal(60.0), () => { surfaceId.assign(39.0); });
        If(surfaceId.equal(66.0), () => { surfaceId.assign(31.0); });
        // Finish anti-alias inputs (glsl-lit.js): metres per pixel, and 1 on a hard panel edge. carFinish draws
        // only: matU.carFinish is a per-draw uniform, so the derivatives stay in uniform control flow.
        const fnPx = float(1.0).toVar(), fnCrease = float(0.0).toVar();
        If(matU.carFinish.greaterThan(0.5), () => {
          const fnDx = dFdx(Ngeo).toVar(), fnDy = dFdy(Ngeo).toVar();
          fnPx.assign(max(length(fwidth(objP)), 1e-5));
          fnCrease.assign(smoothstep(0.02, 0.20, dot(fnDx, fnDx).add(dot(fnDy, fnDy))));
        });
        const classifiedCar = surfaceId.greaterThanEqual(20.0).and(surfaceId.lessThanEqual(90.0)).toVar();
        // carSurf: derivatives + model axes at the top level, then the rounded-edge catch (tsl-carsurf.js begin).
        const cs = CSN && !chunked && !instanced ? CSN.begin({ objP, Ngeo, N, V, sunDir: U.sunDir, vd, classifiedCar }) : null;
        // 34 = METALLIC FLAKE, 35 = CANDY: paint responses (js/render/glx/shaders/glsl-lit.js); grain / saturation / rim below.
        const flakeSurface = surfaceId.equal(34.0).toVar();
        const candySurface = surfaceId.equal(35.0).toVar();
        const paintSurface = surfaceId.equal(20.0).or(flakeSurface).or(candySurface).toVar();
        const carbonSurface = surfaceId.equal(21.0).toVar();
        const rubberSurface = surfaceId.equal(22.0).toVar();
        // TYRE SIDEWALL (car3d.js SURFACES.sidewall = 33): satin rubber wall,
        // band and lettering vs the matte tread — mirrors glsl-lit.js.
        const sidewallSurface = surfaceId.equal(33.0).toVar();
        const metalSurface = surfaceId.equal(23.0).toVar();
        const glassSurface = surfaceId.equal(24.0).toVar();
        const emissiveSurface = surfaceId.equal(25.0).toVar();
        const panelSurface = surfaceId.equal(26.0).toVar();
        // MIRROR: chrome livery finish (FINISH_SURFACE.chrome). Paint-like
        // (keeps clearcoat + env lobe) but metallic and nearly smooth.
        // 36 = TINTED CHROME: mirror response, lacquer reflection tinted by the livery hue (CarMaterialShade.TINTED).
        const tintedSurface = surfaceId.equal(36.0).toVar();
        // 40 = GOLD PLATE: chrome's mirror response, fixed gold albedo + hue (CarMaterialShade.GOLDPLATE); 38 FORGED, 39 GUNMETAL below.
        const goldSurface = surfaceId.equal(40.0).toVar();
        const mirrorSurface = surfaceId.equal(27.0).or(tintedSurface).or(goldSurface).toVar();
        const forgedSurface = surfaceId.equal(38.0).toVar();
        const gunSurface = surfaceId.equal(39.0).toVar();
        // EXPANDED FINISHES: independent surface identities; no new material resources.
        const holoSurface = surfaceId.equal(41.0).toVar();
        const velvetSurface = surfaceId.equal(42.0).toVar();
        const hammerSurface = surfaceId.equal(43.0).toVar();
        const anodSurface = surfaceId.equal(44.0).toVar();
        // END EXPANDED FINISHES
        // Three more livery finishes, mirroring js/render/glx/shaders/glsl-lit.js. A
        // finish costs a SURFACE ID, not a uniform: car3d.js FINISH_SURFACE
        // remaps a painted vertex. Carbon needs no id — 21 already exists.
        const matteSurface = surfaceId.equal(28.0).toVar();
        const satinMetalSurface = surfaceId.equal(29.0).toVar();
        // 37 = CHAMELEON: pearl's response with a wider sweep and a fixed second hue (CarMaterialShade.CHAMELEON).
        const chamSurface = surfaceId.equal(37.0).toVar();
        const iriSurface = surfaceId.equal(30.0).or(chamSurface).toVar();
        const carbonFinish = surfaceId.equal(31.0).toVar();   // bare weave OVER the livery colour
        // CARBON WEAVE (GLX): finish 31 and the carbon parts 21, faded to its
        // mean over 8-16 m so the 3.3 cm cross-hatch cannot moire at range.
        // Computed here, ahead of the roughness ripple and the albedo twill.
        // wvT = the twill's ANALYTIC slope (same fade) — tilts N below, no derivative.
        const weave = float(0.5).toVar();
        const wvT = vec2(0.0).toVar();
        If(carbonFinish.or(carbonSurface), () => {
          const wvFade = clamp(vd.sub(10.0).div(10.0).oneMinus(), 0.0, 1.0).toVar();
          if (cs) CSN.weave(cs, wvFade);   // carSurf: footprint fade + the anisotropy it carries
          // wvFade 0 (>= 20 m) leaves weave 0.5 / wvT 0 exactly; no derivative inside.
          If(wvFade.greaterThan(0.0), () => {
            const wv = objP.xz.mul(190.0).add(objP.y.mul(190.0)).toVar();
            weave.assign(wv.x.sin().mul(wv.y.sin()).mul(wvFade).mul(0.5).add(0.5));
            wvT.assign(vec2(wv.x.cos().mul(wv.y.sin()), wv.x.sin().mul(wv.y.cos())).mul(wvFade));
          });
        });
        // FORGED CARBON (38): irregular chips faded to their mean 2/3 over 10-20 m (CarMaterialShade.FORGED; glsl-lit.js).
        const fgM = float(0.667).toVar();
        If(forgedSurface, () => {
          const fgF = clamp(vd.sub(10.0).div(10.0).oneMinus(), 0.0, 1.0).toVar();
          If(fgF.greaterThan(0.0), () => {
            const fgA = floor(objP.mul(60.0));
            const fgB = floor(vec3(objP.x.add(objP.z), objP.y.sub(objP.x), objP.z.add(objP.y)).mul(95.0));
            fgM.assign(mix(float(0.667), max(hash21(fgA.xy.add(fgA.z.mul(19.7))), hash21(fgB.xz.add(fgB.y.mul(7.3)))), fgF));
          });
        });
        // HELMET VISOR (car3d.js SURFACES.visor = 32): glass-like roughness and
        // clearcoat, dielectric env response — mirrors the GLX/WGSL split.
        const visorSurface = surfaceId.equal(32.0).toVar();
        const paintLike = paintSurface.or(mirrorSurface).or(iriSurface).or(satinMetalSurface).or(forgedSurface).or(gunSurface).or(holoSurface).or(hammerSurface).or(anodSurface).toVar();
        const carPaint = select(classifiedCar,
          select(paintLike, matU.carPaint, float(0.0)), matU.carPaint).toVar();
        const clearcoat = select(classifiedCar,
          select(paintSurface, select(candySurface, max(matU.clearcoat, 0.90), matU.clearcoat),
            select(mirrorSurface, max(matU.clearcoat, 0.85),
              select(iriSurface, max(matU.clearcoat, 0.70),
                select(satinMetalSurface, min(matU.clearcoat, 0.25),
                  select(matteSurface, float(0.0),
                    // carbon: a thin lacquer (min 0.42) — glsl-lit.js / CarMaterialShade.CARBON
                    select(carbonSurface.or(carbonFinish), min(matU.clearcoat, 0.42),
                      select(glassSurface.or(visorSurface), matU.clearcoat.mul(0.45), float(0.0)))))))),
          matU.clearcoat).toVar();
        const metalness = select(classifiedCar,
          select(metalSurface, max(matU.metalness, 0.82),
            select(mirrorSurface, max(matU.metalness, 0.55),
              select(satinMetalSurface, max(matU.metalness, 0.60),
                select(matteSurface, float(0.0),
                  select(iriSurface, max(matU.metalness, 0.25),
              // PAINT gets metalness instead of falling through to 0.0 — mirrors
              // js/render/glx/shaders/glsl-lit.js. game.js sets 0.12 on every PAINT_*
              // and describes the flake it is meant to produce; the 0.0 discarded
              // it and made CAR METALLIC dead on every car pixel.
              // carbonFinish (surfaceId 31, bare weave OVER the livery) takes the
              // same 0.08 as carbonSurface — GLX `(carbonSurface || carbonFinish)
              // ? 0.08` (js/render/glx/shaders/glsl-lit.js) and WGX `if (carbonSurface ||
              // carbonFinish) { metalness = 0.08; }`. TLX had carbonSurface only,
              // so a CARBON finish rendered as a pure dielectric here and as a
              // faint metallic flake on the other two. Specular (below) and
              // roughness already paired them; metalness was the one missed.
              select(carbonSurface.or(carbonFinish), float(0.08),
                select(paintSurface, select(flakeSurface, max(matU.metalness, 0.35), matU.metalness), float(0.0)))))))),
          matU.metalness).toVar();
        const specular = select(classifiedCar,
          select(rubberSurface, float(0.18),
            select(sidewallSurface, float(0.35),
            select(metalSurface.or(mirrorSurface), float(1.0),
              select(satinMetalSurface, float(0.82),
                select(matteSurface, float(0.11),
                  select(carbonSurface.or(carbonFinish), float(0.48),
                    select(panelSurface, float(0.35), matU.specular))))))),
          matU.specular).toVar();
        const emissive = select(classifiedCar,
          select(emissiveSurface, max(matU.emissive, 1.0),
            select(paintLike, matU.emissive, float(0.0))),
          matU.emissive).toVar();
        // FORGED (38) satin-gloss lacquer, carbon metal/spec; GUNMETAL (39) anodised film on a metal lobe (glsl-lit.js chains).
        If(forgedSurface, () => { clearcoat.assign(clamp(matU.clearcoat, 0.40, 0.60)); metalness.assign(0.08); specular.assign(0.48); });
        If(gunSurface, () => { clearcoat.assign(min(matU.clearcoat, 0.30)); metalness.assign(max(matU.metalness, 0.85)); specular.assign(0.90); });
        // EXPANDED FINISHES: only the newly classified surfaces take these responses.
        If(holoSurface, () => { clearcoat.assign(max(matU.clearcoat, 0.80)); metalness.assign(0.35); specular.assign(0.90); });
        If(velvetSurface, () => { clearcoat.assign(0.0); metalness.assign(0.0); specular.assign(0.08); });
        If(hammerSurface, () => { clearcoat.assign(min(matU.clearcoat, 0.15)); metalness.assign(0.90); specular.assign(0.90); });
        If(anodSurface, () => { clearcoat.assign(min(matU.clearcoat, 0.08)); metalness.assign(0.90); specular.assign(0.90); });
        // END EXPANDED FINISHES
        const envSurface = carPaint.greaterThan(0.001).or(glassSurface).or(visorSurface)
          .and(clearcoat.greaterThan(0.001)).toVar();

        // car-paint orange-peel micro normal (js/render/glx/shaders/glsl-lit.js)
        If(carPaint.greaterThan(0.001), () => {
          const pFade = clamp(vd.sub(18.0).div(50.0).oneMinus(), 0.0, 1.0).toVar();
          If(pFade.greaterThan(0.01), () => {
            const puv = objP.xz.mul(34.0).add(objP.y.mul(29.0));
            const fuv = objP.xz.mul(130.0).add(objP.y.mul(111.0));
            const pe = 0.09;
            const pb0 = vnoise(puv).mul(0.6).add(vnoise(fuv).mul(0.4));
            const pbx = vnoise(puv.add(vec2(pe, 0.0))).mul(0.6)
              .add(vnoise(fuv.add(vec2(pe * 3.8, 0.0))).mul(0.4)).sub(pb0);
            const pby = vnoise(puv.add(vec2(0.0, pe))).mul(0.6)
              .add(vnoise(fuv.add(vec2(0.0, pe * 3.8))).mul(0.4)).sub(pb0);
            const pT = normalize(cross(N, vec3(0.0, 1.0, 0.001)).add(vec3(1e-4)));
            const pB = cross(N, pT);
            N.assign(normalize(N.add(pT.mul(pbx).add(pB.mul(pby))
              .mul(carPaint.mul(pFade).mul(0.28)))));
          });
        });

        // carSurf: coat peel, panel lines / fasteners, tyre sidewall + shoulder detail — before Nsaa, so SAA sees them.
        if (cs) CSN.detail(cs, { N, Ngeo, paintLike, carFinish: matU.carFinish, rubber: rubberSurface, sidewall: sidewallSurface, classifiedCar });
        // SAA source: geo + peel, before wall/MAT bump (WGX saaVar mix).
        const Nsaa = vec3(N).toVar();

        // CARBON WEAVE NORMAL (glsl-lit.js): tilt N along the twill's analytic
        // slope in the peel's N-built tangent frame; after the Nsaa snapshot.
        If(carbonFinish.or(carbonSurface), () => {
          const wT = normalize(cross(N, vec3(0.0, 1.0, 0.001)).add(vec3(1e-4)));
          const wB = cross(N, wT);
          N.assign(normalize(N.add(wT.mul(wvT.x).add(wB.mul(wvT.y)).mul(0.26))));
        });

        // EXPANDED FINISHES: smooth object-space dimples after the SAA snapshot.
        If(hammerSurface, () => {
          N.assign(Ngeo);
          const hmF = clamp(vd.sub(8.0).div(14.0).oneMinus(), 0.0, 1.0).toVar();
          If(hmF.greaterThan(0.0), () => {
            const hmP = objP.xz.add(objP.y.mul(vec2(0.73, -0.61))).mul(90.0).toVar();
            const hmT = hmP.add(hmP.yx.mul(0.73).sin().mul(0.80)).sin();
            const hmC1 = cross(hmDP2, Ngeo), hmC2 = cross(Ngeo, hmDP1);
            const hmU = hmC1.mul(hmDUV1.x).add(hmC2.mul(hmDUV2.x));
            const hmV = hmC1.mul(hmDUV1.y).add(hmC2.mul(hmDUV2.y));
            const hmOrient = select(dot(hmDP1, hmC1).lessThan(0.0), float(-1.0), float(1.0));
            const hmScale = hmOrient.div(sqrt(max(max(dot(hmU, hmU), dot(hmV, hmV)), 1e-12)));
            const hmTilt = hmU.mul(hmT.x).add(hmV.mul(hmT.y)).mul(hmScale);
            N.assign(normalize(Ngeo.add(hmTilt.mul(hmF.mul(0.42)))));
          });
        });
        // END EXPANDED FINISHES
        // per-material procedural bump (before V/L/H/NoL — js/render/glx/shaders/glsl-lit.js)
        N.assign(applyMaterialNormal(surfaceId, N, wp, vd));
        // Baked normal map composes on top (no-op at matTexMix 0 / no pack).
        const mdPomT = mdPomOffset ? mdPomOffset(surfaceId, wp, V, vd, Nvary, mdDx, mdDy).toVar() : null;
        const mdPom = mdPomT ? mdPomT.xy : (MAT_DETAIL ? vec2(0.0) : null);
        if (applyMaterialTexNormalHd) N.assign(applyMaterialTexNormalHd(surfaceId, N, wp, vd, Nsaa, mdDx, mdDy, mdPom, ...(mdPomT ? [mdPomT.zw] : [])));
        else if (applyMaterialTexNormal) N.assign(applyMaterialTexNormal(surfaceId, N, wp, vd, Nsaa));

        const L = vec3(U.sunDir).toVar();
        const H = normalize(L.add(V).add(vec3(1e-5))).toVar();   // +eps: V==-L NaN guard
        const NoL = max(dot(N, L), 0.0).toVar();
        const NoV = max(dot(N, V), 1e-4).toVar();
        const NoH = max(dot(N, H), 0.0).toVar();
        const VoH = max(dot(V, H), 0.0).toVar();

        const albedo = vec3(albedoIn).toVar();
        if (cs) CSN.applyAO(cs, albedo);   // carSurf panel-line occlusion

        // procedural ground texture + patches + cracks (js/render/glx/shaders/glsl-lit.js)
        const patchM = float(0.5).toVar();
        // fwidth(cr) in the detail If: a uniform gate (keep it one — under a
        // per-fragment gate the derivative is undefined across inactive lanes, and a
        // hard WGSL derivative_uniformity error on Firefox; r187 switches that
        // diagnostic off everywhere else); detail-0 draws skip the vnoise.
        If(matU.detail.greaterThan(0.0), () => {
          const cr = abs(vnoise(wp.xz.mul(0.9).add(3.3)).mul(2.0).sub(1.0)).toVar();
          const crAA = max(float(0.075), fwidth(cr).add(0.015)).toVar();
          const gxz = wp.xz;
          const fineFade = clamp(vd.sub(35.0).div(90.0).oneMinus(), 0.0, 1.0);
          const n = vnoise(gxz.mul(0.35)).mul(0.60).toVar();
          If(fineFade.greaterThan(0.0), () => { n.addAssign(vnoise(gxz.mul(2.1)).mul(0.40).mul(fineFade)); });
          albedo.mulAssign(n.sub(0.5).mul(matU.detail).add(1.0));
          patchM.assign(vnoise(gxz.mul(0.055).add(9.1)));
          const pm = smoothstep(0.52, 0.72, patchM);
          albedo.mulAssign(pm.mul(0.05).mul(min(matU.detail.mul(4.0), 1.0)).oneMinus());
          const crackFade = clamp(vd.sub(18.0).div(45.0).oneMinus(), 0.0, 1.0).toVar();
          If(crackFade.greaterThan(0.01), () => {
            const crack = smoothstep(0.015, crAA, cr).oneMinus()
              .mul(smoothstep(0.40, 0.70, vnoise(gxz.mul(0.11).add(7.7))));
            albedo.mulAssign(crack.mul(0.30).mul(crackFade).mul(min(matU.detail.mul(4.0), 1.0)).oneMinus());
          });
          albedo.assign(max(albedo, vec3(0.0)));
        });

        // roughness resolution + car-surface clamps (js/render/glx/shaders/glsl-lit.js)
        const rough = clamp(matU.roughness, 0.04, 1.0).toVar();
        If(carbonSurface.or(carbonFinish), () => { rough.assign(max(rough, 0.52).add(weave.sub(0.5).mul(0.12))); });   // the twill's roughness ripple
        If(rubberSurface, () => { rough.assign(max(rough, 0.90)); });
        If(sidewallSurface, () => { rough.assign(clamp(rough, 0.55, 0.65)); });   // satin wall vs the matte tread
        If(metalSurface, () => { rough.assign(min(rough, 0.18)); });
        If(glassSurface.or(visorSurface), () => { rough.assign(min(rough, 0.13)); });
        If(emissiveSurface, () => { rough.assign(max(rough, 0.32)); });
        If(panelSurface, () => { rough.assign(max(rough, 0.72)); });
        If(mirrorSurface, () => { rough.assign(min(rough, 0.09)); });
        If(matteSurface, () => { rough.assign(max(rough, 0.92)); });
        If(satinMetalSurface, () => { rough.assign(clamp(rough, 0.24, 0.40)); });
        If(iriSurface, () => { rough.assign(min(rough, 0.22)); });
        If(forgedSurface, () => { rough.assign(clamp(rough, 0.28, 0.42).add(fgM.sub(0.667).mul(0.20))); });
        If(gunSurface, () => { rough.assign(clamp(rough, 0.16, 0.28)); });
        // EXPANDED FINISHES: distinct narrow-coat, fabric and satin-metal lobes.
        If(holoSurface, () => { rough.assign(0.18); });
        If(velvetSurface, () => { rough.assign(max(rough, 0.96)); });
        If(hammerSurface, () => { rough.assign(clamp(rough, 0.24, 0.36)); });
        If(anodSurface, () => { rough.assign(clamp(rough, 0.30, 0.42)); });
        // END EXPANDED FINISHES
        // PEARLESCENT / FLIP PAINT (mirrors js/render/glx/shaders/glsl-lit.js): rotate
        // albedo through a cosine palette driven by the Fresnel term, so the
        // panel flips colour with view angle and returns to the livery's own
        // colour face-on. No derivative, so it is safe in any control flow.
        // CARBON FINISH (mirrors js/render/glx/shaders/glsl-lit.js).
        If(carbonFinish, () => {
          albedo.assign(mix(albedo.mul(0.16).add(vec3(0.030, 0.031, 0.035)), albedo.mul(0.28), 0.25));
          albedo.assign(albedo.mul(weave.mul(0.32).add(0.84)));
        }).ElseIf(carbonSurface, () => {
          albedo.assign(albedo.mul(weave.mul(0.24).add(0.88)));
        });
        // METALLIC FLAKE (34) and CANDY (35): see js/render/glx/shaders/glsl-lit.js.
        If(flakeSurface, () => {
          const fkF = clamp(vd.sub(10.0).div(16.0).oneMinus(), 0.0, 1.0).toVar();
          if (cs) fkF.mulAssign(CSN.flakeAlbedoFade(cs));   // carSurf: footprint fade of the 7 mm grain
          If(fkF.greaterThan(0.0), () => {
            const fkC = floor(objP.mul(140.0));
            const fkH = hash21(fkC.xy.add(fkC.z.mul(19.7)));
            const fkS = smoothstep(0.82, 1.0, fkH);
            albedo.assign(albedo.mul(fkH.sub(0.5).mul(0.30).add(fkS.sub(0.09).mul(0.90)).mul(fkF).add(1.0)));
            specular.assign(min(specular.add(fkS.mul(0.40).mul(fkF)), 1.0));
          });
        });
        If(candySurface, () => {
          const cdL = luma601(albedo);
          albedo.assign(max(mix(vec3(cdL), albedo, 1.35), vec3(0.0)).mul(0.62));
        });
        // FORGED (38) resin + chips, GUNMETAL (39) dark anodised livery hue, GOLD PLATE (40) fixed gold (glsl-lit.js).
        If(forgedSurface, () => {
          albedo.assign(mix(albedo.mul(0.10).add(vec3(0.026, 0.027, 0.03)), albedo.mul(0.22), 0.20).mul(fgM.sub(0.667).mul(0.90).add(1.0)));
        }).ElseIf(gunSurface, () => {
          albedo.assign(mix(vec3(0.2, 0.205, 0.22), albedo.div(max(max(albedo.r, max(albedo.g, albedo.b)), 0.04)).mul(0.24), 0.40));
        }).ElseIf(goldSurface, () => {
          albedo.assign(vec3(0.83, 0.65, 0.23));
        });
        // EXPANDED FINISHES: diffuse fabric absorption and bright anodised pigment.
        If(velvetSurface, () => { albedo.mulAssign(0.65); });
        If(anodSurface, () => {
          const anHue = albedo.div(max(max(albedo.r, max(albedo.g, albedo.b)), 0.04));
          albedo.assign(anHue.mul(0.78).add(albedo.mul(0.22)));
        });
        // END EXPANDED FINISHES
        If(finishId.equal(74.0), () => { albedo.assign(vec3(0.012, 0.012, 0.012)); });   // JPS GOLD: gloss black, before lighting
        If(finishId.equal(84.0), () => { albedo.assign(vec3(0.016, 0.007, 0.030)); });   // MIDNIGHT PURPLE: own violet base
        const chamFlip = float(0.0).toVar();
        const chamHue = vec3(1.0).toVar();
        If(chamSurface, () => {
          // CHAMELEON: team hue face-on, flip toward a fixed blue at grazing angles, applied to the lit colour after the metal block
          // (mirrors js/render/glx/shaders/glsl-lit.js; CarMaterialShade.CHAMELEON).
          const fres = clamp(dot(N, V), 0.0, 1.0).oneMinus().toVar();
          chamFlip.assign(smoothstep(0.58, 1.00, fres));
          chamHue.assign(albedo.div(max(max(albedo.r, max(albedo.g, albedo.b)), 0.04)));
        }).ElseIf(iriSurface, () => {
          const fres = clamp(dot(N, V), 0.0, 1.0).oneMinus().toVar();
          const shift = vec3(0.0, 0.33, 0.67).add(fres.mul(1.4)).mul(6.2831853)
            .cos().mul(0.5).add(0.5).toVar();
          // MULTIPLY the base colour — a pearl coat tints what is under it.
          albedo.assign(albedo.mul(mix(vec3(1.0), shift.mul(0.80).add(0.60),
            smoothstep(0.30, 0.92, fres).mul(0.40))));
        });
        If(matU.detail.greaterThan(0.0), () => {   // glossier repair patches
          rough.assign(clamp(rough.add(patchM.sub(0.5).mul(0.16).mul(min(matU.detail.mul(4.0), 1.0))), 0.04, 1.0));
        });

        // procedural per-material albedo/roughness (js/render/glx/shaders/glsl-lit.js)
        const packedMat = applyMaterial(surfaceId, albedo, rough, wp, Nvary, vd);
        albedo.assign(packedMat.xyz);
        rough.assign(packedMat.w);
        if (applyMaterialTex) {
          const packedTex = applyMaterialTexHd ? applyMaterialTexHd(surfaceId, albedo, rough, wp, Nvary, vd, mdDx, mdDy, mdPom)
            : applyMaterialTex(surfaceId, albedo, rough, wp, Nvary, vd);
          albedo.assign(packedTex.xyz);
          rough.assign(packedTex.w);
        }
        // FACADE SURFACE (#7875 m4): a CONCRETE/BRICK/STONE wall mass with city.js FACADE_FRAC (0.25) in its id gets a
        // 2.8 m bay x 3.4 m storey window grid over its layer; other programs round the id. Footprints before the If.
        if (FACADE_HD) {
          const fhN = normalize(Nvary).toVar(), fhMid = floor(matA.add(0.5)).toVar(), fhFr = matA.sub(fhMid);
          const fhUV = vec2(dot(wp, normalize(vec3(fhN.z.negate(), 0.0, fhN.x.add(1e-4)))).div(2.8), wp.y.div(3.4)).toVar();
          const fhFw = max(fwidth(fhUV.x), fwidth(fhUV.y)).toVar();
          If(fhFr.greaterThan(0.15).and(fhFr.lessThan(0.35)).and(abs(fhN.y).lessThan(0.5))
            .and(fhMid.equal(1.0).or(fhMid.equal(2.0)).or(fhMid.equal(13.0))), () => {
            const c = fract(fhUV), e = max(fhFw, 0.002);
            const box = (v, a, b) => smoothstep(e.negate().add(a), e.add(a), v).mul(smoothstep(e.negate().add(b), e.add(b), v).oneMinus());
            // Past ~0.4 cells a pixel: the grid's mean coverage (0.64 x 0.56), not a strobing pattern.
            const k = mix(box(c.x, 0.18, 0.82).mul(box(c.y, 0.30, 0.86)), float(0.358), smoothstep(0.12, 0.42, fhFw));
            albedo.assign(mix(albedo, vec3(0.10, 0.12, 0.15).mul(hash21(floor(fhUV)).mul(0.6).add(0.7)), k));
            rough.assign(mix(rough, 0.12, k));
          });
        }

        // Silverstone pilot. Work in metres along/across the road so the repair seams
        // follow the bends. Footprints precede the material branch for WebGPU derivatives.
        const filmRough = U.silverstoneSurface && trkA && !instanced ? float(0.30).toVar() : null;
        if (filmRough) {
          const pixel = fwidth(trkA.xy).toVar();
          If(U.silverstoneSurface.greaterThan(0.5), () => {
            const s = trkA.x, x = trkA.y;
            // Use the track vertex material before the car finish remaps.
            const terrainMaterial = floor(matA.add(0.5));
            If(terrainMaterial.equal(16.0).and(trkA.z.greaterThan(0.5)).and(abs(x).lessThan(trkA.z)), () => {
              // Three stretches of newer binder in the older, pale aggregate. A skewed
              // end joint and a lateral joint describe each pass of the paving machine.
              const edge = max(float(0.14), max(pixel.x, pixel.y)).toVar();
              const slab = (centre, halfLength, lane, halfWidth) => {
                const end = abs(s.sub(centre).add(x.mul(0.34))).sub(halfLength);
                const side = abs(x.sub(lane)).sub(halfWidth);
                return smoothstep(edge.negate(), edge, max(end, side)).oneMinus();
              };
              const repair = max(slab(170, 38, 2.4, 3.8), max(slab(2480, 68, -2.7, 3.4), slab(4520, 54, 0, 10))).toVar();
              const wear = vnoise(vec2(s.mul(0.09), x.mul(0.7))).toVar();
              albedo.mulAssign(mix(wear.mul(0.16).add(1.06), float(0.74), repair));
              rough.assign(mix(rough.mul(0.9).add(wear.mul(0.10)), float(0.65), repair));
              filmRough.assign(mix(float(0.36), float(0.22), repair));
            }).ElseIf(terrainMaterial.equal(0.0).and(trkA.z.equal(0)).and(abs(x).greaterThan(2.0)), () => {
              // The flat, track-addressed paint includes the striped kerbs and pit hatching.
              // Leave the stripe boundaries intact; fade the paint scuffs as they minify.
              const fade = smoothstep(0.15, 0.65, max(pixel.x, pixel.y)).oneMinus();
              const scuff = smoothstep(0.55, 0.86, vnoise(vec2(s.mul(2), x.mul(4)))).mul(fade);
              albedo.assign(mix(albedo, vec3(0.32, 0.31, 0.29), scuff.mul(0.44)));
              rough.assign(mix(float(0.46), float(0.72), scuff));
              filmRough.assign(mix(float(0.16), float(0.28), scuff));
            });
          });
        }

        // #6509 (tsl-surface.js): footprint at the top level, the kerb / tarmac / wear terms, then the paint after.
        const SFN = sfn(), sf = SFN && trkA && !instanced ? SFN.begin(trkA) : null;
        const paintPre = sf ? SFN.apply(sf, { albedo, rough, matA, wp, k: U.matTexMix }) : null;

        // painted road markings (js/render/glx/shaders/glsl-lit.js)
        // AFTER the material grain and the baked texture, exactly as GLX
        // orders it, so the paint sits ON the tarmac rather than under it.
        // Called unconditionally: it carries its own hw mask and its
        // derivatives must not sit inside a branch (see roadMarkings above).
        if (trkA) {
          const packedPaint = roadMarkings(trkA, albedo, rough);
          albedo.assign(packedPaint.xyz);
          rough.assign(packedPaint.w);
        }
        if (sf) SFN.paint(sf, paintPre, { albedo, wp, k: U.matTexMix });

        // specular AA: widen roughness by the pre-material normal's
        //    screen-space variance (WGX geo+peel mix). dFdx(N) after the
        // wall bump dulls brick/concrete vs WebGPU.
        const saaDx = dFdx(Nsaa), saaDy = dFdy(Nsaa);
        const saaVar = dot(saaDx, saaDx).add(dot(saaDy, saaDy)).toVar();
        rough.assign(min(1.0, sqrt(rough.mul(rough).add(saaVar.mul(0.35)))));
        const a = rough.mul(rough).toVar();
        const f0 = mix(vec3(specular.mul(0.08)), albedo, metalness).toVar();

        // wet surface (rain — js/render/glx/shaders/glsl-lit.js)
        // wet = "rained on"; wetSheen = the specular WATER FILM. Porous ground
        // (grass/foliage/rock/sand/snow) drinks the water: it darkens but never
        // polishes. Reflection-side terms must key off wetSheen, not wet —
        // otherwise soaked grass mirrors the lamps and the sky (the pre-fix
        // TLX port).
        const wet = float(0.0).toVar();
        const puddle = float(0.0).toVar();
        const wetSheen = float(0.0).toVar();
        // Shared by the water film and the SSR receiver tag, including dry laps.
        const wmid = surfaceId;
        const porous = select(
          wmid.equal(9.0).or(wmid.equal(6.0)).or(wmid.equal(10.0))
            .or(wmid.equal(8.0)).or(wmid.equal(11.0)),
          float(1.0), float(0.0));
        // NOT on a car: the block is world-keyed (noise puddles, ripple cells,
        // the tarmac absorb) and slid across the moving body — glsl-lit.js.
        If(U.wetMax.greaterThan(0.001).and(classifiedCar.not()), () => {
          const upFace = smoothstep(0.50, 0.90, N.y);
          wet.assign(wL.mul(upFace));
          // STANDING-WATER PUDDLES (2026-10-14) — js/render/shared/puddles.js is the
          // reference; GLX glsl-lit.js constant for constant: two octaves of
          // world-space surface noise (~7.7 m, ~3.4 m), fixed real locations.
          // Exact-zero gate (as GLX): puddle = ...*pg*upFace*(1-porous), so the noise, pool and
          // smoothsteps are skipped where the weight is 0 (wetness < 0.6, PUDDLES 0, walls, porous). pg is
          // per-fragment (wL); the body has no derivatives (they are hoisted above), so the If may diverge.
          const pg = clamp(smoothstep(0.6, 1.0, wL).mul(U.puddles), 0.0, 1.0);
          If(pg.greaterThan(0.0).and(upFace.greaterThan(0.0)).and(porous.lessThan(0.5)), () => {
            const pn = vnoise(wp.xz.mul(0.13).add(4.7)).mul(0.70).add(vnoise(wp.xz.mul(0.29).add(11.3)).mul(0.30));
            // PUDDLES FOLLOW THE ROAD SHAPE — GLX LIT_FS constant for constant: the
            // crown drains to the gutters (0.75 centre → 1.25 edge) and the low side
            // of a banked turn holds the water (lateral downhill from the screen
            // derivatives of trk.y and wp.xz against Ngeo). trkA is null only on the
            // chunked (city prop) variant, which has no road.
            const pool = float(1.0).toVar();
            if (trkA) {
              If(trkA.z.greaterThan(0.5), () => {
                const lat = clamp(trkA.y.div(trkA.z), -1.0, 1.0);
                const rl = length(trkRightXZ);   // hoisted next to vd (uniform control flow)
                const downhill = select(rl.greaterThan(1e-6), dot(trkRightXZ.div(rl), Ngeo.xz).negate(), float(0.0));
                // the gutters and kerb hollows hold the water (0.75 crown → 1.25 edge)
                pool.assign(mix(float(0.75), float(1.25), smoothstep(0.35, 0.95, abs(lat))).mul(clamp(float(1.0).add(downhill.mul(lat).mul(4.0)), 0.5, 1.5)));
              });
            }
            // GROWTH: none below wetness 0.6; threshold 1.0 → 0.62 as it grows,
            // so drying shrinks the pools to their deepest spots first.
            const plo = pg.mul(0.38).oneMinus();
            puddle.assign(smoothstep(plo, plo.add(0.20), pn.mul(pool)).mul(pg).mul(upFace).mul(porous.oneMinus()));
          });
          // RAIN RIPPLES — js/render/glx/shaders/glsl-lit.js, constant for constant:
          // two cell grids of impact rings, a normal tilt on the pooled water that
          // the GGX lobes and the sky reflection below read (N is a toVar).
          // wetHi: the sealed film ripples too, at half the pool's tilt (porous ground drinks the drops).
          const rippleW = WET_HI ? max(puddle, wet.mul(porous.oneMinus()).mul(0.5)).toVar() : puddle;
          If(rippleW.greaterThan(0.001).and(U.rain.greaterThan(0.001)), () => {
            const ring = (sc, seed, hseed, rate) => {
              const rp = wp.xz.mul(sc).add(seed);
              const ci = floor(rp), cf = fract(rp).sub(0.5);
              const hh = hash21(ci.add(hseed));
              const t = fract(U.time.mul(rate).add(hh));
              const r = length(cf).add(1e-4);
              const ph = r.sub(t.mul(0.45)).mul(40.0);
              const amp = t.oneMinus().mul(t).mul(4.0).mul(exp(r.mul(-5.0))).mul(step(r, t.mul(0.45).add(0.08)));
              return cos(ph).mul(cf.div(r)).mul(amp);
            };
            const rg = ring(1.7, 0.0, 0.0, 0.8).add(ring(2.9, 7.3, 19.0, 1.3)).toVar();
            N.assign(normalize(N.add(vec3(rg.x, 0.0, rg.y).mul(U.rain.mul(rippleW).mul(0.10)))));
          });
          // Porous as a FRACTION of the road result — mirrors js/render/glx/shaders/glsl-lit.js.
          // The two coefficients were transposed here as they were in GLX: mix(a,b,t)
          // returns a for porous=0 (tarmac) and b for porous=1, so tarmac absorbed
          // 58% while soaked grass absorbed only 42%, leaving verges BRIGHTER than
          // the ribbon they border. As a fraction the two saturate together and
          // porous stays strictly darker across the whole wetDark range.
          const absorbRoad = clamp(U.wetDark.mul(0.58).oneMinus(), 0.0, 1.0);
          const absorb = mix(absorbRoad, absorbRoad.mul(0.66), porous);
          albedo.mulAssign(mix(float(1.0), absorb, wet));
          albedo.mulAssign(mix(float(1.0), float(0.40), puddle));   // standing water: darker than the sheet
          wetSheen.assign(wet.mul(porous.oneMinus()));
          rough.assign(mix(rough, filmRough || 0.30, wetSheen));
          rough.assign(mix(rough, 0.02, puddle));   // near-mirror inside the pool
          if (WET_HI) rough.assign(mix(rough, 0.008, puddle));   // wetHi: glassier still
          a.assign(rough.mul(rough));
          f0.assign(mix(f0, vec3(0.04), wetSheen.mul(0.6)));   // thin water film dielectric
        });
        // CAR WET LOOK (glsl-lit.js, constant for constant): uniform, nothing
        // world-keyed; the dull surfaces darken a little and gain a little gloss
        // and a water-film f0. No puddles, no ripples, wetSheen stays 0.
        If(U.wetness.greaterThan(0.001).and(classifiedCar), () => {
          If(carbonSurface.or(carbonFinish).or(rubberSurface).or(sidewallSurface).or(matteSurface).or(panelSurface).or(velvetSurface), () => {
            albedo.mulAssign(U.wetness.mul(0.20).oneMinus());
            rough.mulAssign(U.wetness.mul(0.25).oneMinus());
            a.assign(rough.mul(rough));
            f0.assign(mix(f0, max(f0, vec3(0.04)), U.wetness.mul(0.6)));
          });
        });

        // GROUND-PROXIMITY AO, ambient only, car BODY draws (matU.carPaint > 0.5;
        // the wheels draw with carPaint 0) minus the tyre ids — glsl-lit.js.
        const gpao = select(matU.carPaint.greaterThan(0.5).and(rubberSurface.not()).and(sidewallSurface.not()),
          smoothstep(0.02, 0.40, objP.y).oneMinus(), float(0.0)).toVar();
        const amb = mix(vec3(U.ambGround).mul(gpao.mul(0.50).oneMinus()),
          vec3(U.ambSky).mul(gpao.mul(0.06).oneMinus()), N.y.mul(0.5).add(0.5)).toVar();

        // shadow: hard sun/car map (M4) × soft drifting cloud shadows
        //    (js/render/glx/shaders/glsl-lit.js). Nvary = the RAW varying normal, matching the GLSL
        // sampleShadow's normalize(vNrm).
        // NoL GATE — js/render/glx/shaders/glsl-lit.js: sampleShadow + cloudShadow are
        // thrown away on back-faces (litNoL *= NoL) except clearcoat, which
        // shades on Ngeo. Skip the taps when the result cannot contribute.
        // keySpecNoL: the sun spec reads the FINAL N (rain ripples tilt pooled water
        // after NoL was cached; diffuse keeps NoL) — glsl-lit.js keySpecNoL, gate included.
        const keySpecNoL = max(dot(N, L), 0.0).toVar();
        const shadow = float(1.0).toVar();
        If(NoL.greaterThan(0.0).or(keySpecNoL.greaterThan(0.0)).or(clearcoat.greaterThan(0.001)), () => {
          if (!sampleShadow) { shadow.assign(cloudShadow(wp).mul(U.cloudShadowDim).oneMinus()); return; }
          // S1 exact-zero gate: sunSh (>= 0) == 0 makes the product 0 whatever the cloud FBM returns.
          shadow.assign(sampleShadow(wp, Nvary));
          If(shadow.greaterThan(0.0), () => { shadow.assign(shadow.mul(cloudShadow(wp).mul(U.cloudShadowDim).oneMinus())); });
        });
        const litNoL = NoL.mul(shadow).mul(U.keyMul).toVar();

        // Base diffuse + hemisphere ambient (js/render/glx/shaders/glsl-lit.js).
        const color = albedo.mul(amb.add(vec3(U.sunColor).mul(litNoL).mul(metalness.oneMinus()))).toVar();
        // SHADOW COOLNESS (js/render/glx/shaders/glsl-lit.js).
        If(U.shadowTintAmt.greaterThan(0.001), () => {
          color.mulAssign(mix(vec3(1.0), vec3(0.90, 0.96, 1.12),
            U.shadowTintAmt.mul(clamp(litNoL.oneMinus(), 0.0, 1.0))));
        });

        // the 32-lamp spot loop (js/render/glx/shaders/glsl-lit.js)
        // Windowed inverse-square + aimed cone + bleed + bounce fill + GGX and
        // clearcoat lamp lobes with their soft-clips. The single mapped lamp
        // (i == uLampShadowIdx) gets a real 4-tap PCF from the 512² spot map
        // (M4) — direct terms only; bounce fill + fog in-scatter stay
        // unshadowed (they are indirect).
        const lampFogAcc = vec3(0.0).toVar();

        // BAKED LAMP POOLS: an upward-facing fragment takes every lamp's diffuse
        // pool from the light map (all lamps, no nearest-N cut, so nothing pops
        // on), and each live lamp below scales its diffuse by (lampSh - bakeW) so
        // no lamp counts twice and the one shadow-mapped floodlight still carves
        // its shadow out of the baked pool. Explicit-LOD taps (no derivative), so
        // they may sit in the branch: by day, off the extent, on an empty tile or
        // at N.y <= 0.55 (the smoothstep below is 0 there) bakeW stays 0 untapped.
        const bUv = wp.xz.sub(U.bakeOrigin).div(U.bakeSize).toVar();
        const bIn = bUv.x.greaterThan(0.0).and(bUv.x.lessThan(1.0))
          .and(bUv.y.greaterThan(0.0)).and(bUv.y.lessThan(1.0));
        const bakeW = float(0.0).toVar();
        If(U.bakeOn.greaterThan(0.5).and(bIn).and(N.y.greaterThan(0.55)), () => {
          // Alpha = the surface height the texel was baked at; a fragment off it
          // (bridge deck, roof, lower road of a crossover, no known ground) keeps
          // the live loop.
          // Tile atlas: the indirection (NEAREST, sampled at the tile centre)
          // names this tile's slot origin, -1 = empty (live loop); inside the
          // slot the 1-texel gutter holds the neighbours, so the bilinear tap
          // matches the full grid and never crosses slots. Bounce = +0.5 v.
          const bG = bUv.mul(U.bakeGrid.xy).toVar();
          const bTile = clamp(floor(bG), vec2(0.0), max(U.bakeGrid.xy.sub(1.0), vec2(0.0))).toVar();
          const bSlot = BAKE_IDX_NODE.sample(bTile.add(0.5).div(U.bakeGrid.xy)).level(0).xy.toVar();
          If(bSlot.x.greaterThanEqual(0.0), () => {
            const bUvD = bSlot.add(bG.sub(bTile).mul(U.bakeGrid.z)).add(1.0).div(max(U.bakeAtlas, vec2(1.0))).toVar();
            const bT = BAKE_NODE.sample(bUvD).level(0).toVar();
            const bE = bT.rgb.mul(U.bakeScale).toVar();
            const bB = BAKE_NODE.sample(bUvD.add(vec2(0.0, 0.5))).level(0).rgb.mul(U.bakeScale).toVar();
            const bOnY = smoothstep(0.75, 2.5, abs(wp.y.sub(bT.a))).oneMinus();
            bakeW.assign(smoothstep(0.55, 0.85, N.y).mul(bOnY));
            color.addAssign(albedo.mul(bE).mul(bakeW)
              .mul(metalness.oneMinus()).mul(wetSheen.mul(0.85).oneMinus()));
            // Baked LAMP BOUNCE (per unit BOUNCE); the live bounce steps aside by bakeW.
            color.addAssign(albedo.mul(bB).mul(U.bounceK.mul(bakeW)).mul(metalness.oneMinus()));
          });
        });

        /* PER-CHUNK LAMP SOURCE. Off (LGRID null, or lgOn 0) every accessor
         * below is the plain uniform-array read this loop has always done.
         *
         * On, the fragment finds its OWN grid cell from world XZ — the same
         * floor(x / cell) + 1024 binning tlx-chunked.js uses to bucket the
         * triangles — reads that cell's (offset, count) out of gridTex, and
         * walks its slice of idxTex into lampTex. A cell outside the baked
         * extent, or an empty one, yields count 0, and `pcN` then falls back to
         * the global set: a miss degrades to today's picture, never to darkness.
         *
         * `lgOn` is a UNIFORM, not a compile flag, so the knob and an empty bake
         * both switch this at runtime without minting a second node graph. */
        // The plain variant (road, walls, cars) compiles the lookup too, but
        // switches it on only for a draw tlx.js flagged as the road and only
        // while PER-CHUNK ROAD is on — every other plain draw keeps the global
        // set. Instanced batches never take it.
        const PC = (LGRID && !instanced) ? (() => {
          const on = chunked ? U.lgOn.greaterThan(0.5)
            : U.lgOn.greaterThan(0.5).and(U.lgRoad.greaterThan(0.5)).and(matU.lgRoad.greaterThan(0.5));
          const cx = floor(wp.x.div(U.lgCell)).add(1024.0).sub(U.lgOrigin.x);
          const cz = floor(wp.z.div(U.lgCell)).add(1024.0).sub(U.lgOrigin.y);
          const inside = on.and(cx.greaterThanEqual(0.0)).and(cx.lessThan(U.lgSize.x))
                           .and(cz.greaterThanEqual(0.0)).and(cz.lessThan(U.lgSize.y));
          // base/count stay 0 unless the fragment is on the baked grid — so a
          // disabled grid, a non-road ordinary material, or a position outside
          // the extent never pays textureLoad(LG_TEX.grid). Integer textureLoad
          // has no implicit derivatives, so the fetch may sit in the If.
          // Empty cells (count 0) keep `use` false → pcN falls back to the
          // global lamp set (same picture as before).
          const base = float(0.0).toVar();
          const cnt = float(0.0).toVar();
          If(inside, () => {
            const g = textureLoad(LG_TEX.grid, ivec2(cx, cz));
            base.assign(g.x);
            cnt.assign(g.y);
          });
          return { base, n: cnt, use: cnt.greaterThan(0.5) };
        })() : null;

        // Resolve slot `i` to a lamp record. On the per-chunk path `i` indexes
        // the CHUNK'S slice; the index texture maps it to the track-lamp id.
        // The idx fetch sits INSIDE the select (an if/else in r187): off the per-chunk
        // path no iteration pays it. No .toVar() inside, or it would emit unconditionally.
        const lampRow = PC ? (i, grid) => {
          const k = PC.base.add(float(i)), r = floor(k.div(U.lgIdxW));
          return select(grid, textureLoad(LG_TEX.idx, ivec2(k.sub(r.mul(U.lgIdxW)), r)).r, float(0.0)).toVar();
        } : null;
        const _fetch = (row, col) => textureLoad(LG_TEX.lamp, ivec2(float(col), row));
        const LGeo = PC ? ((i, r, grid) => select(grid, _fetch(r, 3), U.lampGeo.element(i)))
                        : ((i) => U.lampGeo.element(i));
        // Texel 0 carries the radius in .w (setLampGrid packs L[o + 6] there, the same value as texel 3's .x), so the
        // range reject below needs one fetch per lamp and the cone texel is read only for an accepted lamp (#7942 m1).
        // The uniform route keeps its vec3 position and reads the radius from lampGeo, as before.
        const LPosR = PC ? ((i, r, grid) => select(grid, _fetch(r, 0), vec4(U.lampPos.element(i), U.lampGeo.element(i).x)))
                         : null;
        const LCol = PC ? ((i, r, grid) => select(grid, _fetch(r, 1).xyz, U.lampCol.element(i)))
                        : ((i) => U.lampCol.element(i));
        // xyz = beam aim; w = LIVE-ONLY: the bake leaves this lamp out, so no step-aside.
        const LDirW = PC ? ((i, r, grid) => select(grid, _fetch(r, 2), U.lampDir.element(i)))
                         : ((i) => U.lampDir.element(i));
        // The loop still runs to MAX_LIGHTS — a TSL Loop bound must be a
        // compile-time constant — and breaks on whichever count applies.
        // The chunk's list is nearest-first (LampChunks), so min(n, lampCap) keeps its nearest lamps.
        const cellCount = PC ? min(PC.n, U.brakeSpillCount ? max(U.lampCap.sub(U.brakeSpillCount), 0.0) : U.lampCap) : null;
        const cellSpill = PC && U.brakeSpillCount;
        const cellTotal = cellSpill ? min(U.lampCap, cellCount.add(U.brakeSpillCount)) : cellCount;
        const lampN = PC ? select(PC.use, cellTotal, U.numLights) : U.numLights;
        // NoV and final wet roughness stay fixed across lamps. Negative sentinels
        // defer each positive root until its first accepted specular contribution;
        // zero lamps, rejected lamps and inactive clearcoat do no extra root work.
        const lampViewRoot = float(-1.0).toVar();
        const lampCoatViewRoot = float(-1.0).toVar();

        Loop({ start: int(0), end: int(MAX_LIGHTS), type: "int", condition: "<" }, ({ i }) => {
          If(float(i).greaterThanEqual(lampN), () => { Break(); });
          // A cell stores static lamps only. Use its spare slots for the
          // hot-disc suffix of the global set, through the same BRDF and falloff.
          const spill = cellSpill ? PC.use.and(float(i).greaterThanEqual(cellCount)) : null;
          const grid = PC ? (spill ? PC.use.and(spill.not()) : PC.use) : null;
          const slot = spill ? select(spill, int(U.numLights.sub(U.brakeSpillCount).add(float(i).sub(cellCount))), i) : i;
          const row = lampRow ? lampRow(i, grid) : null;
          const pr = LPosR ? LPosR(slot, row, grid).toVar() : null;
          const geoU = LPosR ? null : LGeo(slot);
          const LP = (pr ? pr.xyz : U.lampPos.element(slot)).sub(wp).toVar();
          const rad = pr ? pr.w : geoU.x;
          // Range-reject on the SQUARED distance before the root (GLX glsl-lit.js):
          // the tests differ only within an ulp of rad, where att == 0 anyway.
          If(dot(LP, LP).lessThan(rad.mul(rad)), () => {
            const geo = pr ? LGeo(slot, row, grid).toVar() : geoU;
            const dist = length(LP).toVar();
            const Ld = LP.div(max(dist, 1e-3)).toVar();
            const dn = dist.div(rad);
            const win = clamp(dn.mul(dn).mul(dn).mul(dn).oneMinus(), 0.0, 1.0);
            const distC = max(dist, U.lampNearClamp);   // LAMP NEAR CLAMP
            const att = win.mul(win).div(distC.mul(distC).add(1.0)).toVar();
            If(att.greaterThanEqual(1e-6), () => {
              // ONE colour + ONE aim read per lit lamp: each accessor call is its own fetch.
              const lCol = LCol(slot, row, grid).toVar(), lDir = LDirW(slot, row, grid).toVar();
              const cd = dot(Ld.negate(), lDir.xyz);
              const beam = smoothstep(geo.z, geo.y, cd).toVar();
              const spotD = mix(geo.w, float(1.0), beam);                       // illumination follows the beam
              const spotS = mix(mix(float(0.16), float(0.30), wetSheen).mul(U.lampWallSpill), float(1.0), beam);  // reflection floor
              // U.lampFog is 0 by day, so skip the accumulate (uniform CF —
              // safe for TSL→WGSL). Matches GLX glsl-lit.js / WGSL chunks.
              If(U.lampFog.greaterThan(0.0), () => {
                lampFogAcc.addAssign(lCol.mul(att.mul(mix(float(0.35), float(1.0), beam))));
              });
              const NoLl = max(dot(N, Ld), 0.0).toVar();
              // Per-lamp shadow for the one mapped floodlight (js/render/glx/shaders/glsl-lit.js):
              // perspective divide, slope-boosted constant bias (perspective
              // depth precision lives at the lens, the road receiver near the
              // far plane), 4-tap PCF at 1.5/512.
              const lampSh = float(1.0).toVar();
              const lampCarve = LAMPXX ? vec3(U.bakeShCol).toVar() : null;   // the mapped lamp's bake colour (extras: its own)
              // Chunk path compares `row` to lampShadowTrack (the mapped lamp's track id). lampShadowIdx is a
              // frame.lights slot (tlx-shadow.js lampShadowKeep). Off-chunk compares `i`; spill stays dark. Phones skip this.
              const shHit = lampShadowOn ? ((frameU, trackU) => PC
                ? select(grid, row.equal(trackU), PC.use.not().and(float(i).equal(frameU)))
                : float(i).equal(frameU)) : null;
              if (lampShadowOn) {
                If(U.lampShadowOn.greaterThan(0.5).and(shHit(U.lampShadowIdx, U.lampShadowTrack)).and(NoLl.greaterThan(0.0)), () => {
                  const lpc = U.lampShadowVP.mul(vec4(wp, 1.0)).toVar();
                  If(lpc.w.greaterThan(0.0), () => {
                    const lps = lpc.xyz.div(lpc.w).mul(0.5).add(0.5).toVar();
                    If(lps.x.greaterThan(0.002).and(lps.x.lessThan(0.998))
                      .and(lps.y.greaterThan(0.002)).and(lps.y.lessThan(0.998))
                      .and(lps.z.lessThan(1.0)), () => {
                      const lpz = lps.z.sub(float(0.0012).add(float(0.004).mul(NoLl.oneMinus()))).toVar();
                      const lpt = 1.5 / (SHD.lampSize || 512);   // LAMP_SHADOW_SIZE texel off the REAL map (256² under software GL)
                      const lampT = shadowMapNode(SHD.lampTex);
                      const ltap = (px, py) =>
                        lampT.sample(flipUV(lps.xy.add(vec2(px, py)))).compare(lpz);
                      lampSh.assign(ltap(-lpt, -lpt).add(ltap(lpt, -lpt))
                        .add(ltap(-lpt, lpt)).add(ltap(lpt, lpt)).mul(0.25));
                    });
                  });
                });
              }
              // EXTREME: the two extra mapped lamps, same projection / bias / 4-tap PCF as the one above.
              if (LAMPXX) {
                const xs = [[U.lampXVP0, U.lampXP.x, U.lampXP.z, U.lampXTrack.x, U.bakeShColX0, SHX.lampTex[0]],
                  [U.lampXVP1, U.lampXP.y, U.lampXP.w, U.lampXTrack.y, U.bakeShColX1, SHX.lampTex[1]]];
                for (const [xvp, xidx, xon, xtrack, xcol, xtex] of xs) {
                  If(xon.greaterThan(0.5).and(shHit(xidx, xtrack)).and(NoLl.greaterThan(0.0)), () => {
                    const lpc = xvp.mul(vec4(wp, 1.0)).toVar();
                    If(lpc.w.greaterThan(0.0), () => {
                      const lps = lpc.xyz.div(lpc.w).mul(0.5).add(0.5).toVar();
                      If(lps.x.greaterThan(0.002).and(lps.x.lessThan(0.998))
                        .and(lps.y.greaterThan(0.002)).and(lps.y.lessThan(0.998))
                        .and(lps.z.lessThan(1.0)), () => {
                        const lpz = lps.z.sub(float(0.0012).add(float(0.004).mul(NoLl.oneMinus()))).toVar();
                        const lpt = 1.5 / (SHX.lampSize || 512);
                        const xT = shadowMapNode(xtex);
                        const xtap = (px, py) => xT.sample(flipUV(lps.xy.add(vec2(px, py)))).compare(lpz);
                        lampSh.assign(xtap(-lpt, -lpt).add(xtap(lpt, -lpt)).add(xtap(-lpt, lpt)).add(xtap(lpt, lpt)).mul(0.25));
                        lampCarve.assign(xcol);
                      });
                    });
                  });
                }
              }
              // diffuse pool — fades as the road wets (reflection takes over)
              // On a baked fragment the live term steps aside (1 - bakeW) and the
              // shadow-mapped lamp carves its shadow out of the pool in the pool's
              // own steady colour (bakeShCol; 1 - lampSh is 0 for every other lamp).
              const bakeWl = bakeW.mul(lDir.w.oneMinus()).toVar();
              color.addAssign(albedo.mul(lCol.mul(lampSh.mul(bakeWl.oneMinus()))
                .sub((lampCarve || vec3(U.bakeShCol)).mul(lampSh.oneMinus().mul(bakeWl))))
                .mul(att.mul(spotD)).mul(NoLl)
                .mul(metalness.oneMinus()).mul(wetSheen.mul(0.85).oneMinus()));
              // bounce fill (uBounceK, def 0.04 — js/render/glx/shaders/glsl-lit.js)
              If(U.bounceK.greaterThan(0.0), () => {
                color.addAssign(albedo.mul(lCol)
                  .mul(att.mul(U.bounceK).mul(NoLl.mul(0.45).add(0.55)))
                  .mul(metalness.oneMinus()).mul(bakeWl.oneMinus()));
              });
              // GGX + clearcoat lamp speculars, NoLl-gated (js/render/glx/shaders/glsl-lit.js)
              If(NoLl.greaterThan(0.0), () => {
                If(lampViewRoot.lessThan(0.0), () => {
                  lampViewRoot.assign(smithViewRoot(NoV, a));
                });
                const Hl = normalize(Ld.add(V));
                const NoHl = max(dot(N, Hl), 0.0).toVar();
                const VoHl = max(dot(V, Hl), 0.0).toVar();
                const Dl = D_GGX(NoHl, a);
                const Vl = V_SmithGGX(NoV, NoLl, a, lampViewRoot);
                const Fll = F_Schlick(VoHl, f0, clamp(rough.oneMinus(), 0.0, 1.0));
                const radianceS = lCol.mul(att.mul(spotS).mul(lampSh)).toVar();
                const lspec = Fll.mul(Dl.mul(Vl)).mul(radianceS).mul(NoLl).toVar();
                color.addAssign(lspec.div(lspec.add(1.0)));                     // soft-clip
                If(clearcoat.greaterThan(0.001), () => {
                  If(lampCoatViewRoot.lessThan(0.0), () => {
                    lampCoatViewRoot.assign(smithViewRoot(NoV, float(0.01)));
                  });
                  const Dcc = D_GGX(NoHl, float(0.03));
                  const Vcc = V_SmithGGX(NoV, NoLl, float(0.01), lampCoatViewRoot);
                  const Fcc = F_Schlick(VoHl, vec3(0.05), float(1.0)).x;
                  const ccl = radianceS.mul(Dcc.mul(Vcc).mul(Fcc)).mul(NoLl).mul(clearcoat).toVar();
                  color.addAssign(ccl.mul(2.2).div(ccl.add(2.2)));              // 2.2 HDR shoulder
                });
              });
            });
          });
        });
        // (lampSh - bakeW) goes negative where the shadow-mapped floodlight is
        // occluded on a baked fragment; never carve below black (GLX: same).
        color.assign(max(color, vec3(0.0)));

        // sun Cook-Torrance specular, soft-clipped (js/render/glx/shaders/glsl-lit.js)
        // Read the final normal, like the lamp lobe (GLX keySpecNoH / keySpecNoV).
        If(keySpecNoL.greaterThan(0.0), () => {
          const keySpecNoH = max(dot(N, H), 0.0);
          const keySpecNoV = max(dot(N, V), 1e-4);
          const D = D_GGX(keySpecNoH, a);
          const Vis = V_SmithGGX(keySpecNoV, keySpecNoL, a, smithViewRoot(keySpecNoV, a));
          const F = F_Schlick(VoH, f0, clamp(rough.oneMinus(), 0.0, 1.0));
          // carSurf: the anisotropic carbon lobe (tsl-carsurf.js anisoSun); off, the same D*Vis node as ever
          const DV = cs ? CSN.anisoSun(cs, { DV: D.mul(Vis), N, V, L, H, NoV: keySpecNoV, NoL: keySpecNoL, a }) : D.mul(Vis);
          const specCol = F.mul(DV).mul(vec3(U.sunColor)).mul(keySpecNoL.mul(shadow).mul(U.keyMul)).toVar();
          // soft knee, asymptote U.specKnee (def 4): sun glints can reach bloom (GLX)
          specCol.assign(specCol.div(specCol.div(U.specKnee).add(1.0)));
          color.addAssign(specCol);
        });

        // clearcoat specular AA variance of Ngeo (js/render/glx/shaders/glsl-lit.js) — gated
        // on the UNIFORM so the derivative sits in uniform control flow
        const ccSaaVar = float(0.0).toVar();
        If(matU.clearcoat.greaterThan(0.001), () => {
          const ccDx = dFdx(Ngeo), ccDy = dFdy(Ngeo);
          ccSaaVar.assign(dot(ccDx, ccDx).add(dot(ccDy, ccDy)));
        });

        // clearcoat sun lobe (js/render/glx/shaders/glsl-lit.js)
        If(clearcoat.greaterThan(0.001), () => {
          const Hg = normalize(L.add(V));
          const NoHg = max(dot(Ngeo, Hg), 0.0);
          const NoVg = max(dot(Ngeo, V), 1e-4);
          const NoLg = max(dot(Ngeo, L), 0.0);
          If(NoLg.greaterThan(0.0), () => {
            const ccA = min(sqrt(ccSaaVar.mul(0.25).add(0.035 * 0.035)), 0.30);
            const Dc = D_GGX(NoHg, ccA);
            const Vc = V_SmithGGX(NoVg, NoLg, ccA, smithViewRoot(NoVg, ccA));
            const Fc = F_Schlick(max(dot(V, Hg), 0.0), vec3(0.05), float(1.0)).x;
            const ccCol = vec3(U.sunColor).mul(Dc.mul(Vc).mul(Fc)).mul(NoLg)
              .mul(shadow).mul(U.keyMul).mul(clearcoat).toVar();
            ccCol.assign(ccCol.mul(2.6).div(ccCol.add(2.6)));   // 2.6 HDR ceiling
            color.addAssign(ccCol);
          });
        });

        // A bay cube is photographed at its centre. Intersect the world
        // reflection ray with its walls, then look up the hit from that centre.
        // Only the local room uses this direction; sky/sun and race probes keep R.
        const roomPos = U.garageBox ? wp.sub(U.garageCentre).toVar() : null;
        const localProbeStrength = U.garageBox ? U.envStr.mul(mix(float(1.0),
          smoothstep(0.0, 1.5, U.garageBox.z.sub(abs(roomPos.z))).mul(
            smoothstep(0.0, 0.5, U.garageBox.x.sub(abs(roomPos.x)))), U.garageBoxOn)) : U.envStr;
        function probeDirection(ray) {
          if (!U.garageBox) return ray;
          const direction = ray.toVar();
          If(U.garageBoxOn.greaterThan(0.5), () => {
            const signedPos = mix(roomPos.negate(), roomPos, step(vec3(0), ray));
            const axis = abs(ray);
            const distance = mix(vec3(1e6), U.garageBox.sub(signedPos).div(max(axis, vec3(0.00001))), step(vec3(0.00001), axis));
            const travel = max(0.0, min(distance.x, min(distance.y, distance.z)));
            direction.assign(roomPos.add(ray.mul(travel)));
          });
          return direction;
        }
        // clearcoat ENV mirror (the analytic-clearcoat-ENV block in glsl-lit.js).
        //    uEnvStr = 0 -> analytic
        //    sky-gradient path only; > 0 blends in the M9 live cube fetch
        // (textureLod(uEnvCube, Rg, rough*2.5) × uEnvStr — glx.js parity).
        // ccTrans: the share the lacquer lets through to the base (glsl-lit.js);
        // the metal env term below reflects only that share.
        const ccTrans = float(1.0).toVar();
        If(envSurface, () => {
          const Rg = reflect(V.negate(), Ngeo).toVar();
          const NoVc = max(dot(Ngeo, V), 1e-4);
          const ccFb = NoVc.oneMinus();
          const ccF = ccFb.mul(ccFb);                          // fresnel² (mul not pow: pow(0,2) NaNs on mobile)
          const probeLive = clamp(localProbeStrength, 0.0, 1.0);
          // A TINTED VISOR IS A DIELECTRIC, NOT CHROME — mirrors the GLX split.
          // baseRefl is the ANGLE-INDEPENDENT mirror term; cutting it for the
          // visor keeps the 0.28*ccF grazing rim, so the visor holds an edge
          // sheen and stays dark head-on rather than reading as the pale blue
          // band the macos-latest GPU photographed on 2026-09-09.
          const baseRefl = select(visorSurface, mix(float(0.05), float(0.16), probeLive),
                                                mix(float(0.14), float(0.72), probeLive));
          const envW = clamp(clearcoat.mul(baseRefl.add(ccF.mul(0.28))).mul(rough.mul(0.25).oneMinus()), 0.0, 0.96);
          const horiz = smoothstep(-0.12, 0.30, Rg.y);
          const skyR = mix(vec3(U.skyHorizon).mul(1.2), vec3(U.skyZenith), sqrt(max(Rg.y, 0.0)));
          const envCC = mix(vec3(U.ambGround).mul(0.6), skyR, horiz).toVar();
          // M9: fetch the real surroundings from the probe cube along the
          // reflection vector and cross-fade the analytic mirror toward it by
          // the probe strength (uEnvStr, 0 off). envCC is already
          // .toVar()-anchored, so the branched reassign below never strands
          // (STANDING RULE). .sample() shares the swappable base node.
          if (envCubeNode) {
            // textureLod(uEnvCube, Rg, rough*2.5) — js/render/glx/shaders/glsl-lit.js.
            // Official TSL: cubeTexture(CubeTextureNode, uvNode, levelNode)
            // clones with referenceNode = this base (mrdoob/three.js
            // CubeTextureNode.js). Do not call .uv() on a cube node.
            // Only while the probe is live: mix(…, 0) threw the fetch away (hunt #5777 R17a). An explicit
            // LOD, so the branch needs no uniform control flow; envCC is a var, so the assign does not strand.
            If(probeLive.greaterThan(0.0), () => {
              const cubeRefl = cubeTexture(envCubeNode, probeDirection(Rg), rough.mul(2.5)).rgb;
              envCC.assign(mix(envCC, cubeRefl, probeLive));
            });
          }
          // sun disc in the mirror: pow-400 lobe widened by the AA variance. A finite
          // term times carSunGlint 0 (the mirror pass, MIRROR_TUNE) adds exactly 0: skip it.
          If(U.carSunGlint.notEqual(0.0), () => {
            const ccDiscA = sqrt(ccSaaVar.mul(0.25).add(0.0705 * 0.0705));
            const ccDiscExp = max(float(2.0).div(ccDiscA.mul(ccDiscA)).sub(2.0), 32.0);
            envCC.addAssign(vec3(U.sunColor)
              .mul(pow(max(dot(Rg, U.sunDir), 1e-4), ccDiscExp))
              .mul(U.carSunGlint).mul(shadow).mul(U.keyMul));
          });
          ccTrans.assign(envW.mul(0.94).oneMinus());
          color.mulAssign(ccTrans);                             // absorb under the mirror
          const addCC = envCC.mul(envW).toVar();
          // TINTED CHROME: the reflection takes the livery hue (albedo / its brightest channel, 88 % mixed in).
          If(tintedSurface, () => {
            addCC.mulAssign(mix(vec3(1.0), albedo.div(max(max(albedo.r, max(albedo.g, albedo.b)), 0.04)), 0.88));
          });
          // GOLD PLATE: the reflection takes the fixed gold hue (not the livery's).
          If(goldSurface, () => { addCC.mulAssign(mix(vec3(1.0), vec3(1.0, 0.78, 0.27), 0.88)); });
          // CANDY: the lacquer is tinted (55 %) and the Fresnel rim glows in the saturated livery hue.
          If(candySurface, () => {
            const cdHue = albedo.div(max(max(albedo.r, max(albedo.g, albedo.b)), 0.04)).toVar();
            addCC.mulAssign(mix(vec3(1.0), cdHue, 0.55));
            color.addAssign(cdHue.mul(ccF).mul(0.45));
          });
          color.addAssign(addCC.div(addCC.mul(0.35).add(1.0)));  // gentle soft-clip
        });

        // metallic-flake sparkle (js/render/glx/shaders/glsl-lit.js), faded out at range AND inside 4 m (cockpit confetti)
        // U.carSparkle scales the whole add and the mirror pass zeroes it (MIRROR_TUNE): skip there.
        // carSurf replaces it with the object-space, under-the-coat, footprint-LOD flake (tsl-carsurf.js sparkle).
        if (cs) CSN.sparkle(cs, { color, Ngeo, V, L, sunColor: U.sunColor, litNoL, carSparkle: U.carSparkle, carPaint, sparkleU: matU.sparkle, albedo });
        else If(carPaint.greaterThan(0.001).and(litNoL.greaterThan(0.0)).and(matU.sparkle.greaterThan(0.001))
          .and(U.carSparkle.notEqual(0.0)), () => {
          const spFade = clamp(vd.sub(14.0).div(30.0).oneMinus(), 0.0, 1.0).mul(smoothstep(1.5, 4.0, vd)).mul(matU.sparkle).toVar();
          spFade.mulAssign(smoothstep(0.06, 0.22, max(albedo.r, max(albedo.g, albedo.b))));
          If(spFade.greaterThan(0.01), () => {
            const cell = floor(objP.mul(220.0)).toVar();
            const h1 = hash21(cell.xy.add(cell.z.mul(19.7)));
            const h2 = hash21(cell.yz.add(cell.x.mul(7.3)));
            const nN = select(length(Ngeo).greaterThan(1e-4), normalize(Ngeo), vec3(0.0, 1.0, 0.0)).toVar();
            const fT = normalize(cross(nN, vec3(0.0, 1.0, 0.001)).add(vec3(1e-4)));
            const fB = cross(nN, fT);
            const gN = normalize(nN.add(fT.mul(h1.mul(2.0).sub(1.0))
              .add(fB.mul(h2.mul(2.0).sub(1.0))).mul(0.5)));
            const glint = smoothstep(0.990, 1.0, dot(gN, H));
            color.addAssign(vec3(U.sunColor).mul(litNoL).mul(glint)
              .mul(U.carSparkle).mul(carPaint).mul(spFade));
          });
        });

        // environment sky reflection for glossy/wet surfaces (js/render/glx/shaders/glsl-lit.js)
        const envBlend = clamp(float(0.40).sub(rough).div(0.30), 0.0, 1.0).mul(specular).mul(select(U.wetMax.greaterThan(0.001).and(classifiedCar.not()), porous.oneMinus(), float(1.0))).toVar();   // #5777 R24: a wet porous verge keeps no sky mirror (glsl-lit.js porousWet)
        // The probe tap below (rgb) and its weight (w > 0 once taken), reused by the metal block (same R + LOD).
        const envCubeTap = envCubeNode ? vec4(0.0).toVar() : null;
        envBlend.assign(max(envBlend, max(wetSheen.mul(0.55), puddle.mul(0.90))));   // PUDDLES: strong mirror even with SSR shed
        If(envBlend.greaterThan(0.001), () => {
          const R = reflect(V.negate(), N).toVar();
          const skyT = pow(max(R.y, 1e-4), 0.40);
          const envColor = mix(vec3(U.skyHorizon), vec3(U.skyZenith), skyT).toVar();
          // the live env probe replaces the gradient near the car (GLX; faded
          // with eye distance — one cube is parallax-wrong far from its centre)
          if (envCubeNode) {
            // envAll: a world pixel takes the probe at full strength (envWorld, not the CAR knob), out to 240 m,
            // and a roughness-aware mip; a car pixel keeps today's weight and LOD.
            const envOn = ENV_ALL ? max(localProbeStrength, U.envWorld) : localProbeStrength;
            If(envOn.greaterThan(0.001), () => {
              const probeW = clamp(localProbeStrength, 0.0, 1.0)
                .mul(clamp(vd.sub(60.0).div(90.0).oneMinus(), 0.0, 1.0)).toVar();
              if (ENV_ALL) probeW.assign(select(classifiedCar, probeW, U.envWorld.mul(clamp(vd.sub(90.0).div(150.0).oneMinus(), 0.0, 1.0))));
              If(probeW.greaterThan(0.001), () => {
                const direction = probeDirection(R);
                const tapAll = ENV_ALL ? cubeTexture(envCubeNode, direction, select(classifiedCar, rough.mul(2.5), sqrt(rough).mul(ENV_LODS))) : null;
                envCubeTap.assign(vec4(tapAll ? tapAll.rgb : cubeTexture(envCubeNode, direction, rough.mul(2.5)).rgb, probeW));
                envColor.assign(mix(envColor, envCubeTap.rgb, envCubeTap.w));
              });
            });
          }
          const envSunAlign = max(dot(R, U.sunDir), 0.0).toVar();
          envColor.assign(mix(envColor, envColor.mul(U.sunColor).mul(1.15),
            envSunAlign.mul(envSunAlign).mul(rough.oneMinus())));
          // dry glossy glass sun flash (WINDOW SUN FLASH knob)
          // * (1-wetSheen): a fully-wet road paid pow(_,22) for a result of 0.
          If(wetSheen.oneMinus().mul(U.windowSunFlash).mul(U.keyMul).greaterThan(0.001), () => {
            envColor.addAssign(vec3(U.sunColor).mul(pow(max(envSunAlign, 1e-4), 22.0))
              .mul(wetSheen.oneMinus()).mul(envBlend).mul(0.6).mul(U.windowSunFlash).mul(U.keyMul));
          });
          const roughDamp = rough.mul(0.7).oneMinus();
          const envFresnel = F_Schlick(max(dot(N, V), 0.0), vec3(0.04), float(1.0)).x.toVar();
          envFresnel.assign(mix(envFresnel, envFresnel.mul(envFresnel), wetSheen.mul(0.35)));
          const envWet = envColor.mul(wetSheen.mul(0.45).mul(puddle.mul(0.5).oneMinus()).oneMinus());   // a puddle keeps more sky
          const envAdd = envWet.mul(envFresnel).mul(envBlend).mul(roughDamp).mul(metalness.oneMinus()).toVar();
          const envM = max(max(envAdd.r, envAdd.g), envAdd.b);
          color.addAssign(envAdd.div(envM.add(1.0)));           // Reinhard shoulder
        });

        // METAL ENV REFLECTION (glsl-lit.js, constant for constant): the metal
        // share the block above drops with (1 - metalness) — env x Schlick(NoV,
        // F0 = albedo) x metalness, sky/ground split + live probe as envCC, x ccTrans.
        If(metalSurface.or(satinMetalSurface).or(mirrorSurface).or(gunSurface).or(hammerSurface).or(anodSurface), () => {
          const Rm = reflect(V.negate(), N).toVar();
          const skyM = mix(vec3(U.skyHorizon).mul(1.2), vec3(U.skyZenith), sqrt(max(Rm.y, 0.0)));
          const envMet = mix(vec3(U.ambGround).mul(0.6), skyM, smoothstep(-0.12, 0.30, Rm.y)).toVar();
          if (envCubeNode) {
            If(localProbeStrength.greaterThan(0.001), () => {
              const cubeM = select(envCubeTap.w.greaterThan(0.0), envCubeTap.rgb, cubeTexture(envCubeNode, probeDirection(Rm), rough.mul(2.5)).rgb);
              envMet.assign(mix(envMet, cubeM, clamp(localProbeStrength, 0.0, 1.0)));
            });
          }
          const metAdd = envMet.mul(F_Schlick(NoV, albedo, rough.mul(0.5).oneMinus()))
            .mul(metalness.mul(rough.mul(0.7).oneMinus()).mul(ccTrans)).toVar();
          // Dark metals (halo titanium, exhaust) — CarMaterialShade.METAL.darkEnvBoost.
          If(metalSurface.or(gunSurface), () => {   // GUNMETAL shares the dark-metal boost
            const metLum = luma601(albedo);
            metAdd.mulAssign(clamp(metLum.mul(4.0), 0.0, 1.0).oneMinus().mul(0.32).add(1.0));
          });
          color.addAssign(metAdd.div(max(max(metAdd.r, metAdd.g), metAdd.b).add(1.0)));
        });
        // envAll: WORLD METAL (MAT 4: armco, gantries, fences) mirrors the live cube as a conductor, F0 from its
        // albedo, roughness-aware mip, fading out by 240 m. Not built below EXTREME.
        // `mid` is the raw WORLD material id (METAL = 4), not a car surface id (surface-id-parity scans those).
        if (ENV_ALL) If(classifiedCar.not().and(floor(matA.add(0.5)).equal(4.0)).and(U.envWorld.greaterThan(0.5)), () => {
          const fadeW = clamp(vd.sub(90.0).div(150.0).oneMinus(), 0.0, 1.0).toVar();
          If(fadeW.greaterThan(0.001), () => {
            const Rw = reflect(V.negate(), N);
            const cubeW = cubeTexture(envCubeNode, Rw, sqrt(rough).mul(ENV_LODS)).rgb;
            const f0W = mix(vec3(0.56), albedo, 0.5);
            const wAdd = cubeW.mul(F_Schlick(NoV, f0W, float(1.0)))
              .mul(rough.mul(0.7).oneMinus().mul(fadeW).mul(0.55)).toVar();
            color.addAssign(wAdd.div(max(max(wAdd.r, wAdd.g), wAdd.b).add(1.0)));
          });
        });
        // TINTED CHROME / CHAMELEON: the white lit terms take the livery hue (mirrors glsl-lit.js).
        If(tintedSurface, () => {
          color.mulAssign(albedo.div(max(max(albedo.r, max(albedo.g, albedo.b)), 0.04)));
        });
        If(goldSurface, () => { color.mulAssign(vec3(1.0, 0.78, 0.27)); });   // GOLD PLATE: fixed gold hue
        If(chamSurface, () => {
          color.mulAssign(mix(chamHue, vec3(0.25, 0.55, 1.0), chamFlip.mul(0.90)));
        });
        // EXPANDED FINISHES: responses use existing light, never emit their own.
        If(holoSurface, () => {
          const hoF = clamp(NoV.oneMinus(), 0.0, 1.0).toVar();
          const hoS = vec3(0.0, 0.33, 0.67).add(hoF.mul(1.65)).mul(6.2831853).cos().mul(0.5).add(0.5);
          const hoPeak = max(max(max(color.r, color.g), color.b), 0.0).toVar();
          color.assign(mix(color, hoS.mul(0.75).add(0.25).mul(hoPeak), mix(float(0.28), float(0.85), smoothstep(0.05, 0.60, hoF))));
        });
        If(velvetSurface, () => {
          const veF = clamp(NoV.oneMinus(), 0.0, 1.0).toVar();
          color.mulAssign(veF.mul(veF).mul(1.50).add(1.0));
        });
        If(anodSurface, () => {
          const anHue = albedo.div(max(max(albedo.r, max(albedo.g, albedo.b)), 0.04));
          color.mulAssign(mix(vec3(1.0), anHue, 0.72));
        });
        // END EXPANDED FINISHES
        // FINISH TINTS 60-85 (mirrors glsl-lit.js: geometric-normal angles, crease mask, footprint-faded cells).
        // FINISHES ON DEMAND (Bryce 2026-10-23): built only into the `fx` graph, which tlx.js picks for a carFinish
        // draw whose geometry carries an id in 60-85 (buildGeometry tlxFx). It is ~12 % of every lit pipeline's
        // compile (the cold first-race warm census, PR #3653), paid on a cold first race whether or not a car
        // on the grid wore one of these finishes.
        if (fx) If(matU.carFinish.greaterThan(0.5).and(finishId.greaterThanEqual(60.0)).and(finishId.lessThanEqual(85.0)), () => {   // carFinish draws only
          // Snapshot once with toVar(): a bare node is inlined and cached by TSL, so later branches read a stale (zero) value
          // (pearlwhite / silverfade / alubare rendered black on TLX while GLX was right, 2026-10-19).
          const pvHue = albedo.div(max(max(albedo.r, max(albedo.g, albedo.b)), 0.04)).toVar();
          const pvG = clamp(dot(Ngeo, V), 0.0, 1.0).oneMinus().toVar();
          const pvG2 = pvG.mul(pvG).toVar();
          const pvL = luma601(color).toVar();
          const pvA = max(luma601(albedo), 0.05).toVar();
          const pvLit = pvL.div(pvA).toVar();
          const pvSun = max(dot(Ngeo, U.sunDir), 0.0).toVar();
          const pvNH = max(dot(Ngeo, normalize(U.sunDir.add(V))), 0.0).toVar();
          const pvEdge = fnCrease.oneMinus().toVar();
          If(finishId.equal(60.0), () => {
            const film0 = (cos(vec3(0.0, 0.33, 0.67).add(pvG.mul(0.9)).add(objP.y.mul(1.3)).add(objP.z.mul(0.32)).add(objP.x.mul(0.4)).mul(6.2831853)).mul(0.5).add(0.5)).toVar();
            const film = (mix(vec3(dot(film0, vec3(0.3333))), film0, 0.75)).toVar();
            color.assign(mix(color, color.mul(film).mul(2.4), smoothstep(0.05, 0.6, pvG).mul(0.65).add(0.35).mul(mix(float(0.35), float(1.0), pvEdge))));
          }).ElseIf(finishId.equal(61.0), () => {
            const frC = (floor(objP.mul(90.0))).toVar();
            const frF = (clamp(float(0.5).div(fnPx.mul(90.0)).sub(0.5), 0.0, 1.0)).toVar();
            color.assign(min(mix(color, vec3(pvL), 0.6).mul(vec3(0.80, 0.82, 0.86)).add(0.02)
              .mul(hash21(frC.xy.add(frC.z.mul(19.7))).sub(0.5).mul(0.35).mul(frF).add(1.0)), vec3(0.26)).mul(vec3(0.90, 0.94, 1.0)));
            color.addAssign(vec3(U.sunColor).mul(mix(pvHue, vec3(1.0), 0.6)).mul(pvA.mul(0.25).add(0.03)).mul(pow(pvNH, 2.0)).mul(pvSun));
            color.addAssign(vec3(U.ambSky).add(vec3(U.sunColor).mul(0.25)).mul(vec3(0.78, 0.80, 0.86)).mul(smoothstep(0.15, 0.8, pvG).mul(0.40).mul(pvEdge)));
          }).ElseIf(finishId.equal(62.0), () => {
            const flS = (max(pvHue.r, max(pvHue.g, pvHue.b)).sub(min(pvHue.r, min(pvHue.g, pvHue.b)))).toVar();
            const flH = (mix(vec3(0.80, 1.0, 0.06), pow(pvHue, vec3(2.6)), smoothstep(0.20, 0.50, flS))).toVar();
            const flK = (smoothstep(0.05, 0.14, pvA)).toVar();   // black panels stay black
            color.assign(color.mul(mix(vec3(1.0), flH, flK.mul(0.6)))
              .add(flH.mul(vec3(U.ambSky).mul(1.6).add(vec3(U.sunColor).mul(pvSun.mul(0.55))).add(0.22)).mul(flK)));
          }).ElseIf(finishId.equal(63.0), () => {
            const t = (clamp(float(0.5).sub(objP.z.mul(0.30)).add(pvG.mul(0.10)), 0.0, 1.0)).toVar();
            const ox = vec3(0.85, 0.86, 0.88).toVar();
            ox.assign(mix(ox, vec3(0.95, 0.82, 0.52), smoothstep(0.10, 0.25, t)));
            ox.assign(mix(ox, vec3(0.92, 0.66, 0.30), smoothstep(0.25, 0.40, t)));
            ox.assign(mix(ox, vec3(0.72, 0.42, 0.40), smoothstep(0.40, 0.55, t)));
            ox.assign(mix(ox, vec3(0.50, 0.30, 0.75), smoothstep(0.55, 0.70, t)));
            ox.assign(mix(ox, vec3(0.25, 0.45, 0.95), smoothstep(0.70, 0.88, t)));
            color.assign(vec3(min(pvLit, 2.5)).mul(ox).mul(0.85));
          }).ElseIf(finishId.equal(65.0), () => {
            const abY = (smoothstep(-0.3, 0.7, Ngeo.y)).toVar();
            const abB = (hash21(vec2(floor(objP.y.mul(320.0)), floor(objP.x.mul(320.0))))).toVar();
            const abF = (clamp(float(0.5).div(fnPx.mul(320.0)).sub(0.5), 0.0, 1.0)).toVar();
            color.assign(vec3(min(pvLit, 3.0)).mul(vec3(0.60, 0.58, 0.54)).mul(mix(float(0.45), float(1.25), abY)).mul(abB.sub(0.5).mul(0.22).mul(abF).add(1.0))
              .add(vec3(U.ambSky).mul(0.6).add(vec3(U.sunColor).mul(0.2)).mul(vec3(0.95, 0.97, 1.0)).mul(smoothstep(0.35, 0.9, pvG).mul(abY).mul(0.5))));
          }).ElseIf(finishId.equal(66.0), () => {
            color.assign(vec3(pvL).mul(1.7).add(0.030).mul(vec3(0.66, 0.68, 0.74))
              .add(vec3(U.sunColor).mul(vec3(0.80, 0.84, 0.92)).mul(pow(pvNH, 4.0).mul(pvSun).mul(0.22))));
          }).ElseIf(finishId.equal(67.0), () => {
            const fvN = (abs(Ngeo)).toVar();
            const fvC = objP.y.toVar();   // the cross-flow coordinate of the panel plane
            If(fvN.y.greaterThan(max(fvN.x, fvN.z)), () => { fvC.assign(objP.x); });
            const fvS = (sin(fvC.mul(70.0).add(sin(objP.z.mul(1.7).add(fvC.mul(9.0))).mul(1.2))).mul(0.5).add(0.5)).toVar();
            const fvBr = (smoothstep(-0.6, 0.2, sin(objP.z.mul(4.0).add(fvC.mul(37.0))))).toVar();
            const fvPer = (float(0.090).div(fnPx)).toVar();
            const fv = (mix(smoothstep(0.50, 0.80, fvS).mul(fvBr), float(0.30), smoothstepDown(3.0, 1.5, fvPer)).mul(smoothstepDown(1.4, 0.2, objP.z))).toVar();
            const fvGlow = (mix(vec3(0.78, 1.0, 0.30), vec3(0.05, 0.14, 0.0), smoothstep(0.35, 0.75, pvA))
              .mul(vec3(U.ambSky).mul(2.5).add(vec3(U.sunColor).mul(pvSun.mul(0.6))).add(0.15))).toVar();
            color.assign(mix(color, fvGlow, fv));
          }).ElseIf(finishId.equal(68.0), () => {
            const cfW = (objP.xz.mul(120.0).add(objP.y.mul(120.0))).toVar();
            const cfWv = (sin(cfW.x).mul(sin(cfW.y)).mul(clamp(float(0.052).div(fnPx).mul(0.5).sub(1.0), 0.0, 1.0)).mul(0.5).add(0.5)).toVar();
            const cfN = (sin(objP.z.mul(9.0).add(sin(objP.x.mul(13.0)).mul(1.5))).mul(0.5).add(sin(objP.z.mul(23.0).add(objP.x.mul(7.0))).mul(0.25))
              .add(sin(objP.z.mul(61.0).add(objP.x.mul(29.0))).mul(0.35)).add(hash21(floor(objP.zx.mul(40.0))).sub(0.5).mul(0.6))).toVar();
            const cfM = (smoothstep(0.585, 0.615, objP.y.add(cfN.mul(0.08)))).toVar();
            const cfC = (vec3(min(pvLit, 3.0).mul(0.11)).mul(cfWv.mul(0.76).add(0.62)).mul(vec3(0.95, 0.97, 1.05))
              .add(vec3(U.sunColor).mul(pow(pvNH, 6.0).mul(pvSun).mul(cfWv.add(0.5)).mul(0.30)))).toVar();
            color.assign(mix(cfC, color, cfM));
          }).ElseIf(finishId.equal(69.0), () => {
            const sfT = (clamp(float(0.5).sub(objP.z.mul(0.28)), 0.0, 1.0)).toVar();
            const sfN = (abs(Ngeo)).toVar();
            const sfUV = vec2(objP.x, objP.y).toVar();
            If(sfN.y.greaterThan(max(sfN.x, sfN.z)), () => { sfUV.assign(vec2(objP.z, objP.x)); })
              .ElseIf(sfN.x.greaterThan(sfN.z), () => { sfUV.assign(vec2(objP.z, objP.y)); });
            const sfR = (smoothstep(0.15, 0.85, sfT).oneMinus().mul(0.62)).toVar();
            const sfW = (max(fnPx.mul(11.0), 0.02)).toVar();
            const sfDot0 = (smoothstepDown(sfR.add(sfW), sfR.sub(sfW), length(fract(sfUV.mul(11.0)).sub(0.5)))).toVar();
            const sfDot = (mix(sfDot0, min(sfR.mul(sfR).mul(3.14159), 1.0), smoothstep(0.25, 0.45, sfW))).toVar();
            const sfS = (max(sfDot, smoothstep(0.08, 0.18, sfT).oneMinus())).toVar();
            color.assign(mix(vec3(min(pvLit, 3.0).mul(0.035)), vec3(pvLit).mul(vec3(0.70, 0.72, 0.76)), sfS));
          }).ElseIf(finishId.equal(70.0), () => {
            const mfF = (smoothstep(0.04, 0.30, pvG).mul(pvEdge)).toVar();
            const mfFace = (max(mix(vec3(pvL), color, 1.4), vec3(0.0)).mul(1.7)).toVar();
            const mfFlop = (mix(color.mul(0.08), vec3(pvL.mul(0.12)).mul(vec3(0.80, 0.84, 0.92)), smoothstep(0.40, 0.80, pvA))).toVar();
            const mfC = (floor(objP.mul(150.0))).toVar();
            const mfH = (hash21(mfC.xy.add(mfC.z.mul(17.3)))).toVar();
            const mfSp = (step(0.80, mfH).mul(smoothstep(0.6, 1.0, fract(mfH.mul(41.0).add(pvNH.mul(3.0)))))).toVar();
            color.assign(mix(mfFace, mfFlop, mfF).add(vec3(U.sunColor).mul(pvSun.mul(1.2).mul(mix(float(0.03), mfSp, clamp(float(0.5).div(fnPx.mul(150.0)).sub(0.5), 0.0, 1.0))))));
          }).ElseIf(finishId.greaterThanEqual(81.0).and(finishId.lessThanEqual(85.0)), () => {
            // tint group B (81-85)
            const bL = pvA;
            const bLit = (min(pvLit, 1.6)).toVar();
            const bSun = pvSun;
            const bNH = pvNH;
            If(finishId.equal(81.0), () => {   // ghostpearl
              const gpK0 = (vec3(1.0).sub(pvHue)).toVar();
              const gpK = (gpK0.div(max(max(gpK0.r, max(gpK0.g, gpK0.b)), 0.04))).toVar();
              const gpS = (max(pvHue.r, max(pvHue.g, pvHue.b)).sub(min(pvHue.r, min(pvHue.g, pvHue.b)))).toVar();
              const gpC = (mix(pvHue, mix(vec3(0.55, 0.40, 1.0), gpK, smoothstep(0.15, 0.5, gpS)), 0.85)).toVar();
              const gpE = (smoothstep(0.15, 0.55, pvG).mul(smoothstep(0.85, 1.0, pvG).oneMinus()).mul(bSun.mul(0.55).add(0.45))
                .add(pow(bNH, 6.0).mul(0.6)).mul(pvEdge)).toVar();
              color.assign(mix(color, vec3(bLit).mul(gpC).mul(0.85), clamp(gpE, 0.0, 1.0).mul(0.75)));
            }).ElseIf(finishId.equal(82.0), () => {   // xirallic
              const xC = (floor(objP.mul(75.0))).toVar();
              const xH = (hash21(xC.xy.add(xC.z.mul(23.1)))).toVar();
              const xF = (clamp(float(0.5).div(fnPx.mul(75.0)).sub(0.5), 0.0, 1.0)).toVar();
              const xS = (step(0.45, xH).mul(smoothstep(0.70, 1.0, fract(xH.mul(53.0).add(bNH.mul(4.0)))))).toVar();
              color.assign(color.mul(mix(float(1.04), float(0.80), smoothstep(0.45, 0.85, bL).mul(xF)))
                .add(vec3(U.sunColor).mul(bSun.mul(2.5).add(0.5)).add(vec3(U.ambSky).mul(2.0)).mul(vec3(0.92, 0.96, 1.0)).mul(mix(float(0.08), xS.mul(3.0), xF)))
                .add(vec3(U.sunColor).mul(pow(bNH, 30.0).mul(bSun).mul(0.55))));
            }).ElseIf(finishId.equal(83.0), () => {   // mystichrome
              const mcT = (clamp(pvG.mul(1.05).add(objP.y.mul(0.30)).sub(objP.z.mul(0.06)).add(0.04), 0.0, 1.0)).toVar();
              const mc = mix(vec3(0.05, 0.80, 0.30), vec3(0.06, 0.25, 1.0), smoothstep(0.05, 0.45, mcT)).toVar();
              mc.assign(mix(mc, vec3(0.50, 0.05, 0.80), smoothstep(0.38, 0.68, mcT)));
              mc.assign(mix(mc, vec3(0.012, 0.008, 0.02), smoothstep(0.62, 0.88, mcT)));
              color.assign(vec3(min(pvLit, 1.3)).mul(mc).mul(0.95).add(vec3(U.sunColor).mul(pow(bNH, 24.0).mul(bSun).mul(0.35))));
            }).ElseIf(finishId.equal(84.0), () => {   // midnightpurple
              const mpH = (pow(bNH, 16.0)).toVar();
              color.addAssign(vec3(U.sunColor).mul(vec3(0.40, 0.20, 1.0)).mul(mpH.mul(0.35).add(bSun.mul(0.006)))
                .add(vec3(U.ambSky).add(vec3(U.sunColor).mul(0.3)).mul(vec3(0.60, 0.36, 0.12)).mul(smoothstep(0.50, 0.92, pvG).mul(0.45).mul(pvEdge))));
            }).Else(() => {   // ultrablack
              color.assign(vec3(0.010, 0.010, 0.011).mul(bLit.mul(0.6).add(1.0)).add(vec3(U.ambSky).mul(pvG.mul(0.010))));
            });
          }).ElseIf(finishId.greaterThanEqual(71.0), () => {
            const lit = pvLit;
            If(finishId.equal(71.0), () => {   // truematte
              const tmAlb = (mix(vec3(pvA), albedo, 0.55)).toVar();
              color.assign(tmAlb.mul(pow(min(pvLit, 0.85), 0.55)).mul(0.82).add(luma601(vec3(U.ambSky)).mul(0.10).add(0.03))
                .add(mix(vec3(0.62), albedo, 0.35).mul(smoothstep(0.25, 0.95, pvG).mul(0.55).mul(pvEdge))));
            }).ElseIf(finishId.equal(72.0), () => {
              const pwT = (mix(vec3(1.0, 0.92, 0.80), vec3(0.70, 0.82, 1.05), smoothstep(0.10, 0.70, pvG))).toVar();
              pwT.assign(mix(pwT, vec3(0.98, 0.86, 0.96), smoothstep(0.25, 0.45, pvG).mul(smoothstep(0.45, 0.65, pvG).oneMinus()).mul(0.6)));
              color.assign(vec3(min(lit, 1.3)).mul(0.85).mul(pwT));
            }).ElseIf(finishId.equal(74.0), () => {   // jpsgold: black albedo set before lighting; sparse gold flake faded by footprint
              const jgC = (floor(objP.mul(180.0))).toVar();
              const jgH = (hash21(jgC.xy.add(jgC.z.mul(19.7)))).toVar();
              const jg = (smoothstep(0.975, 1.0, jgH).mul(smoothstep(0.55, 1.0, fract(jgH.mul(37.0).add(pvNH.mul(3.0)))))).toVar();
              color.addAssign(vec3(1.0, 0.78, 0.32).mul(vec3(U.sunColor).mul(pvSun).add(vec3(U.ambSky))
                .mul(mix(float(0.010), jg.mul(6.0), clamp(float(0.5).div(fnPx.mul(180.0)).sub(0.5), 0.0, 1.0))))
                .add(vec3(U.sunColor).mul(pow(pvNH, 40.0).mul(pvSun).mul(0.30))));
            });
          });
        });

        // sky rim fresnel (js/render/glx/shaders/glsl-lit.js)
        {
          const rf = NoV.oneMinus();
          const rimFresnel = rf.mul(rf).mul(rf);
          const rimAmt = rimFresnel.mul(rough.mul(0.85).oneMinus()).mul(0.18).mul(U.skyRimGlow);
          color.addAssign(vec3(U.skyHorizon).mul(rimAmt));
        }

        // ambient contact darkening (js/render/glx/shaders/glsl-lit.js)
        {
          const ao = pow(max(N.y.mul(0.5).add(0.5), 1e-4), 0.35);
          color.mulAssign(mix(float(0.12).mul(U.ambContactDark).oneMinus(), float(1.0), ao));
        }

        // emissive + over-white hdrTag glow (js/render/glx/shaders/glsl-lit.js). The hdrTag
        //    push is computed NOW so >1 albedos (neon/lenses) carry HDR energy;
        // bloom consumes it in M8.
        If(emissive.greaterThan(0.0), () => {
          color.assign(mix(color, albedo, emissive));
          const bright = max(albedo.r, max(albedo.g, albedo.b));
          const glow = smoothstep(0.50, 0.95, bright).mul(emissive);
          const hdrTag = max(bright.sub(1.0), 0.0);
          color.addAssign(albedo.mul(glow).mul(U.glowAmp).mul(hdrTag.mul(U.bloomBoost).add(1.0)));
        });

        // fog stack (js/render/glx/shaders/glsl-lit.js)
        // Skip pow/exp when density and mist are both off (setup / carview / tuner 0).
        If(U.fogDensity.greaterThan(0.0).or(U.groundMist.greaterThan(0.001)), () => {
          const rd = V.negate();
          const sunAmount = max(dot(rd, U.sunDir), 0.0).toVar();
          const hazeHue = AERIAL_PERSP ? (() => {
            const skyT = pow(max(rd.y, 1e-4), 0.40);
            const skyHaze = mix(vec3(U.skyHorizon), vec3(U.skyZenith), skyT);
            const fogLum = max(U.fogColor.x, max(U.fogColor.y, U.fogColor.z));
            const hazeLum = max(max(skyHaze.x, skyHaze.y), skyHaze.z);
            return skyHaze.mul(fogLum.div(max(hazeLum, 1e-4)));
          })() : vec3(U.fogColor);
          const lampFogC = vec3(0.0).toVar();
          If(U.lampFog.greaterThan(0.0), () => {
            const lf = lampFogAcc.mul(U.lampFog);
            lampFogC.assign(lf.div(max(max(lf.r, lf.g), lf.b).mul(U.lampFogClip).add(1.0)));
          });
          If(U.fogDensity.greaterThan(0.0), () => {
            // squared-exponential height fog
            const heightAtten = select(U.fogHeight.greaterThan(0.0),
              exp(max(wp.y.sub(cameraPosition.y), 0.0).negate().mul(U.fogHeight)),
              float(1.0));
            const fd = vd.mul(U.fogDensity).mul(heightAtten);
            const f = exp(fd.mul(fd).negate()).oneMinus();
            // sun in-scatter: broad pow4 + tight pow16 core (FOG SUN CORE)
            // Integer powers as exact multiplies (GLX sunAmt4 / sunAmt16), not exp2/log2.
            const sunAmt = max(sunAmount, 1e-4);
            const sunAmt2 = sunAmt.mul(sunAmt), sunAmt4 = sunAmt2.mul(sunAmt2).toVar(), sunAmt8 = sunAmt4.mul(sunAmt4);
            // In-scatter sun colour capped to max component 1.0 (GLX parity: a dusk HDR sun must not wash the fog).
            const fogSun = vec3(U.sunColor).div(max(float(1.0), max(U.sunColor.x, max(U.sunColor.y, U.sunColor.z))));
            const fogCol = mix(hazeHue, fogSun, sunAmt4).toVar();
            fogCol.addAssign(fogSun.mul(sunAmt8.mul(sunAmt8)).mul(U.fogSunCore));
            // FOG WARM/COOL white-balance matrix
            fogCol.mulAssign(vec3(
              float(1.0).add(max(U.fogTint, 0.0).mul(0.25)).sub(max(U.fogTint.negate(), 0.0).mul(0.12)),
              float(1.0).sub(abs(U.fogTint).mul(0.02)),
              float(1.0).sub(max(U.fogTint, 0.0).mul(0.25)).add(max(U.fogTint.negate(), 0.0).mul(0.18))));
            fogCol.addAssign(lampFogC);
            color.assign(mix(color, fogCol, f));
          });
          // The mist ramp is zero through 8 m: the cockpit and near road need no band or noise.
          If(U.groundMist.greaterThan(0.001).and(vd.greaterThan(8.0)), () => {
            const lowH = max(wp.y.sub(cameraPosition.y.sub(5.0)), 0.0);
            const band = exp(lowH.negate().mul(float(0.09).div(max(U.mistHeight, 0.05))));
            const mp = wp.xz.mul(0.020).add(vec2(U.time.mul(0.010), U.time.mul(0.006)));
            const dRamp = clamp(vd.sub(8.0).div(45.0), 0.0, 1.0);
            // HEAVY MIST fill (GLX parity, glsl-lit.js): fog-weather mist closes its gaps.
            const mistFill = smoothstep(1.1, 1.5, U.groundMist);
            const mistPatch = smoothstep(0.35, 0.72, cloudFBM(mp, 0.35));
            const mist = U.groundMist.mul(band).mul(mix(mistPatch, mistPatch.mul(0.45).add(0.55), mistFill)).mul(dRamp);
            const mistSun = max(sunAmount, 1e-4);
            const mistCol = mix(hazeHue, vec3(U.sunColor), mistSun.mul(mistSun).mul(mistSun))
              .add(lampFogC.mul(U.mistShare));
            color.assign(mix(color, mistCol, clamp(mist, 0.0, mistFill.mul(0.2).add(0.45))));
          });
        });

        // SSR metadata: 0.35 car paint, 0.75 porous/non-mirroring world,
        // 1 opaque sealed world. Real opacity is separate (see sharedFragment).
        // M8: car-paint pixels are TAGGED in alpha (0.35 — js/render/glx/shaders/glsl-lit.js)
        // when the offscreen HDR target carries the frame; the composite's SSR
        // reads the road/car masks off it. Opaque draws write it directly;
        // translucent/noAlphaWrite draws preserve dst alpha through the blend
        // stage (Zero/One alpha factors in makeMaterial — GLX's colorMask).
        // Without the post chain (direct to canvas) the tag stays off.
        return vec4(color, SSR_TAG
          ? select(carPaint.greaterThan(0.001), float(0.35),
            select(porous.greaterThan(0.5).and(matU.alpha.greaterThanEqual(1.0)), float(0.75),
              WET_HI ? select(matU.alpha.greaterThanEqual(1.0), puddle.mul(-0.04).add(1.0), matU.alpha) : matU.alpha))
          : matU.alpha);
      })();
    }

    /* Vertex motion (LIT_VS — js/render/glx/shaders/glsl-lit.js main()): the two
     * materials whose vertices move, keyed on the ROUNDED id with the per-vertex
     * weight in the id's fraction. U.time (frame.time) is the clock —
     * deterministic with the game. The maths is GLX's, constant for constant.
     *  FLAG (15, fraction 0..0.4 = wave weight × 0.4): a travelling two-sine
     *    cloth ripple along the face normal, in object space.
     *  FOLIAGE (6, fraction 0..SWAY_FRAC = height weight, js/track/core/geom.js):
     *    GPU Gems 3 ch.16-style main bending — a downwind lean plus a gust that
     *    travels across the forest along U.wind — scaled by weight², so the
     *    crown's foot stays on the trunk; plus a small per-vertex flutter along
     *    the normal. Bare FOLIAGE (fraction 0: hedges, bushes, mountains) and
     *    every other id take the exact static path.
     * positionLocal is read AFTER three applied the instance matrix (r187
     * NodeMaterial.setupPosition: instance → positionNode), and every world mesh
     * here draws at an identity model matrix, so the sway direction is world
     * xz on baked props and instanced pines alike — the same frame GLX uses. */
    // A real branch, not select(): select() evaluates both arms, so every lit
    // vertex (road, terrain, cars) paid ~7 sin plus the gust maths for a sway
    // only flag and leaf vertices use (#4556). A draw's vertices are almost all
    // static, so the branch is coherent.
    // normalLocal and positionLocal are anchored as Fn-BODY statements before
    // the If. three r187 emits a VarNode's assignment (`normalLocal = normal;`)
    // where the node is first built; built only inside the flag/foliage branch,
    // that assignment landed there and every other vertex (the whole garage,
    // the world soup) sent an UNINITIALISED normal varying to the fragment
    // stage: lit surfaces black while decals and glare drew (shipped 2026-10-01
    // as acdf1fed; the TLX gate passes on a blank readback, so no probe saw it).
    // Same standing rule as the fragment anchors at the top of sharedFragment;
    // tests/unit/tlx-shader-trims.test.mjs pins the order in the built shader.
    const vertexMotionNode = () => Fn(() => {
      const p = vec3(positionLocal).toVar();               // anchor
      const nL = vec3(normalLocal).toVar();                // anchor (see above)
      const matA = attribute("mat", "float");
      const mid = floor(matA.add(0.5)).toVar();
      const mfr = clamp(matA.sub(mid), 0.0, 1.0).toVar();
      const off = vec3(0.0).toVar();
      // FLAG — unchanged maths; the gate is the rounded id, not a half-open range
      // (GLX's own comment: a neighbour decoding a hair low has fract ~1.0).
      If(mid.equal(15.0), () => {
        const fw = mfr.mul(2.5);
        const ph = U.time.mul(5.5).add(positionGeometry.x.mul(1.9)).add(positionGeometry.z.mul(1.9));
        const wave = sin(ph).mul(0.085).add(sin(ph.mul(2.17).add(1.3)).mul(0.045)).mul(fw);
        off.assign(nL.mul(wave));
      }).ElseIf(mid.equal(6.0).and(mfr.greaterThan(0.002)).and(U.wind.z.notEqual(0.0)), () => {
        // FOLIAGE sway. Every term scales with spd (amp, flutter), so exactly still air is the static path: no gust or
        // flutter sines (#7943 m2). Flags above keep their ripple at any wind (#4556).
        const w = clamp(mfr.div(0.45), 0.0, 1.0);
        const spd = U.wind.z;
        const along = p.x.mul(U.wind.x).add(p.z.mul(U.wind.y));          // metres downwind
        const gust = U.time.mul(spd.mul(1.1).add(0.6)).sub(along.mul(0.07));
        const bend = sin(gust).mul(0.55)
          .add(sin(gust.mul(2.31).add(along.mul(0.19)).add(1.7)).mul(0.25))
          .add(0.45);                                                      // downwind lean bias
        const amp = spd.mul(0.32).mul(w).mul(w);
        const sway = vec3(U.wind.x, 0.0, U.wind.y).mul(bend.mul(amp));
        const flPh = U.time.mul(spd.mul(3.2).add(1.5)).add(p.x.mul(1.3)).add(p.z.mul(1.1)).add(p.y.mul(0.7));
        const flutter = sin(flPh).mul(spd.mul(0.05)).mul(w);          // scalar, along the normal
        off.assign(nL.mul(flutter).add(sway));
      });
      return p.add(off);
    })();

    /* CROWD LIFE (EXTREME crowd3d; js/track/scenery/detail.js crowdFigure): a variant positionNode that only the
     * seated-figure batches draw with (tlx.js drawInstanced, batch.crowd; the attribute-instanced path only). Every
     * other program, and the whole world below EXTREME, keeps vertexMotionNode above byte for byte: this graph and
     * its uniform are built on the first crowd material, never before. The figure's FABRIC vertices carry
     * TrackDetail.crowdMat's code in the id's fraction (0.02 + 0.06 x part, + 0.2 when the figure faces canonical -x):
     * part 0 = legs (seated, still), 1 = torso / head, 2 = arms. The motion is in the figure's canonical space and
     * goes to the world through the instance's own axes (iM0..2, scale included), so it bobs, leans to the track and
     * stands with the figure whatever its row. The per-figure seed is its instance origin (iM3), stable under the
     * cull pack's reordering. A wave crest travels across the venue; `crowdExcite` (0..1, setCrowdExcite / frame)
     * and the camera's nearness (the chase camera rides the player's car) raise the bounce and the standing share. */
    let _crowd = null;
    function crowdUniforms() {
      if (_crowd) return _crowd;
      _crowd = { excite: uniform(0.0) };
      if (SHARED_UNIFORMS) _crowd.excite.setGroup(renderGroup);
      return _crowd;
    }
    function setCrowdExcite(v) { if (_crowd) _crowd.excite.value = v > 0 ? Math.min(1, v) : 0; }
    const crowdMotionNode = () => Fn(() => {
      const CU = crowdUniforms();
      const p = vec3(positionLocal).toVar();               // anchor (world: after the instance step)
      vec3(normalLocal).toVar();                           // anchor (vertexMotionNode's rule)
      const matA = attribute("mat", "float");
      const mid = floor(matA.add(0.5)).toVar();
      const mfr = clamp(matA.sub(mid), 0.0, 1.0).toVar();
      const off = vec3(0.0).toVar();
      If(mid.equal(7.0).and(mfr.greaterThan(0.01)), () => {
        const neg = mfr.greaterThan(0.18).toVar();
        const part = floor(mfr.sub(select(neg, float(0.2), float(0.0))).sub(0.02).div(0.06).add(0.5)).toVar();
        // Seated legs (part 0) never move: upper and arm are both 0, so the offset is 0. Skip the hash, wave, bob
        // and stand maths for them (#7943 m1); torso / head and arms take the same maths as before.
        If(part.greaterThan(0.5), () => {
          const f = select(neg, float(-1.0), float(1.0));
          const upper = clamp(part, 0.0, 1.0), arm = clamp(part.sub(1.0), 0.0, 1.0);
          const ax = attribute("iM0", "vec4").xyz, ay = attribute("iM1", "vec4").xyz, az = attribute("iM2", "vec4").xyz;
          const o = attribute("iM3", "vec4").xyz;
          const t = U.time;
          const hs = fract(sin(dot(o.xz, vec2(12.9898, 78.233))).mul(43758.5453));
          const near = float(1.0).sub(smoothstep(25.0, 110.0, length(o.sub(cameraPosition)))).mul(0.65);
          const e = clamp(CU.excite.add(near), 0.0, 1.0);
          // the wave: a narrow crest sweeping the venue every ~19 s; a figure stands as it passes
          const crest = sin(o.x.mul(0.045).add(o.z.mul(0.032)).sub(t.mul(0.33)));
          const wave = smoothstep(0.86, 0.985, crest);
          const stand = max(wave, e.mul(smoothstep(0.55, 0.9, hs)).mul(smoothstep(0.2, 0.7, sin(t.mul(0.7).add(hs.mul(19.0))))));
          const bob = sin(t.mul(hs.mul(0.9).add(1.2)).add(hs.mul(6.283))).mul(0.012)
            .add(abs(sin(t.mul(hs.mul(2.0).add(6.0)).add(hs.mul(11.0)))).mul(0.045).mul(e));
          const dy = upper.mul(bob.add(stand.mul(0.26))).add(arm.mul(stand.mul(0.22).add(e.mul(0.06).mul(sin(t.mul(9.0).add(hs.mul(5.0)))))));
          const dx = upper.mul(f).mul(e.mul(0.05).add(sin(t.mul(0.5).add(hs.mul(13.0))).mul(0.012)));
          const dz = upper.mul(sin(t.mul(0.8).add(hs.mul(7.0))).mul(0.02).mul(e.add(1.0)));
          off.assign(ax.mul(dx).add(ay.mul(dy)).add(az.mul(dz)));
        });
      });
      return p.add(off);
    })();
    let _crowdPos = null;

    /* material factory
     * makeMaterial(opts) -> THREE.MeshBasicNodeMaterial with the full lit
     * fragment as colorNode + outputNode. opts carries the GLX per-draw scalars
     * (defaults = glx.js litMaterial defaults) plus flags:
     *   doubleSided, depthBias:[factor,units], noAlphaWrite (M8), chunked
     * (drawChunked keeps depthWrite TRUE even when alpha<1 — GLX asymmetry).
     *
     * SSR TAG ≠ OPACITY ≠ OUTPUT ALPHA. The fragment still computes the
     * 0.35 car-paint tag (js/render/glx/shaders/glsl-lit.js) as packed.a, but that
     * channel must not reach three's output. NodeMaterial.setupDiffuseColor
     * multiplies diffuseColor.a by opacityNode, and r185 NodeBuilder.isOpaque()
     * is `transparent===false && blending===NormalBlending` — our NoBlending
     * opaque path (required so SrcAlpha does not ghost the body) makes
     * isOpaque() FALSE, so whatever sits in output.a is coverage. Putting
     * the tag there painted the body at 35% over the road. opacityNode and
     * output.a are both the real material alpha (tlxAlpha). The 0.35 tag
     * rides a second HDR attachment (`ssrTag`) via mrtNode, armed only
     * for the main scene pass — the env cube is a single-target RT.
     *
     * PROGRAM SHARING (the 90-second-track-load fix, measured 2026-08-17):
     * every variant must bind the SAME node-graph OBJECTS, not a fresh
     * buildFragment() per variant. A fresh graph never dedupes: three's
     * codegen derives GLSL identifiers from node ids, so each build emits
     * DIFFERENT program text — a Monza load minted 595 GL programs / 615
     * unique shader strings and spent ~60 s inside the synchronous
     * getProgramParameter(LINK_STATUS) that three only skips on its
     * compileAsync path. The scalars therefore become per-object uniforms
     * reading `material.userData.tlx*` — per-RENDER-OBJECT uniform
     * updates against ONE shared graph (exactly how three shares programs
     * between classic material instances). Three graphs total: chunked reads
     * no `trk` attribute, and instanced multiplies canonical vertex colour by
     * its placement tint (see buildFragment header). */
    // EMISSIVE AND ALPHA ARE PER-DRAW, NOT PER-MATERIAL. A lamp that pulses
    // or follows the battery sends a new value every frame; while these read
    // material.userData, every new value had to be a new MATERIAL, and on TLX
    // a new material is a new program (gpu-census 212: 20 minted in 20 s of
    // driving). tlx.js acquireMesh() writes the draw's values onto the pooled
    // mesh's userData, and this uniform reads them per render object (the
    // same OBJECT update materialReference rides), falling back to the
    // material's own value for meshes the pool never touched.
    const _PACK_A_DEF = new THREE.Vector4(0.7, 0.0, 0.5, 0.0);   // roughness, metalness, specular, detail
    const _PACK_B_DEF = new THREE.Vector4(0.0, 0.0, 1.0, 0.0);   // clearcoat, carPaint, sparkle, carFinish
    // ONE per-object callback per graph (was five: three per-draw scalars and
    // two packed vec4s, each its own OBJECT update on every draw of every pass).
    // It writes the per-draw scalars (emissive, alpha, lgRoad) into its own
    // vec3 and points the two plain packed uniforms at this material's vectors.
    // Safe because three runs every node update of a render object before its
    // bindings are read. Per-draw keys fall back to the material's value for
    // meshes the pool never touched; an absent key keeps the last value (as the
    // old per-key uniforms did).
    const _drawKeys = ["tlxEmissive", "tlxAlpha", "tlxLgRoad"];
    function perDrawUniforms() {
      const pA = uniform(_PACK_A_DEF.clone()), pB = uniform(_PACK_B_DEF.clone());
      const draw = uniform(new THREE.Vector3(0, 1, 0)).onObjectUpdate(({ object, material }) => {
        const v = draw.value, mud = material ? material.userData : null;
        for (let i = 0; i < 3; i++) {
          const k = _drawKeys[i];
          let x = object ? object.userData[k] : undefined;
          if (x === undefined && mud) x = mud[k];
          if (x !== undefined) v.setComponent(i, x);
        }
        pA.value = (mud && mud.tlxPackA) || _PACK_A_DEF;
        pB.value = (mud && mud.tlxPackB) || _PACK_B_DEF;
        return v;
      });
      return { draw, pA, pB };
    }
    const _sharedGraph = [null, null, null, null, null, null]; // [plain, chunked, instanced] x [base, fx]
    // The receiver lives in attachment R, not scene alpha. Keeping only A on
    // translucent/noAlphaWrite materials does not protect this metadata.
    const _tagKeep = {
      blending: THREE.CustomBlending,
      blendSrc: THREE.ZeroFactor, blendDst: THREE.OneFactor,
      blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
      blendEquation: THREE.AddEquation, blendEquationAlpha: THREE.AddEquation,
    };
    const _mats = [];
    let _sharedPos = null;
    function sharedFragment(chunked, instanced, fx) {
      const idx = (instanced ? 2 : (chunked ? 1 : 0)) + (fx ? 3 : 0);
      let g = _sharedGraph[idx];
      if (!g) {
        // The seven per-MATERIAL scalars ride two packed vec4s (makeMaterial
        // fills material.userData.tlxPackA/B once). Seven materialReference
        // nodes cost seven updateReference + property-path walks per render
        // object per pass — census 289 put updateReference at 4.6-5.6 % of the
        // three.js/WebGL2 leg's CPU; one callback now feeds all of them.
        const { draw, pA, pB } = perDrawUniforms();
        const matU = { emissive: draw.x, alpha: draw.y, lgRoad: draw.z };
        matU.roughness = pA.x; matU.metalness = pA.y;
        matU.specular = pA.z;  matU.detail = pA.w;
        matU.clearcoat = pB.x; matU.carPaint = pB.y; matU.sparkle = pB.z; matU.carFinish = pB.w;
        const packed = buildFragment(matU, chunked, instanced, fx);
        // Swizzle ONCE: packed.rgb mints a new wrapper node per access, and a
        // fresh wrapper is a fresh cache key — the whole point is one graph.
        // `opacity` is the REAL material alpha (never the 0.35 SSR tag).
        // `out` is RGB + that real alpha. packed.a is the SSR tag on the
        // second HDR attachment; it must NOT be the vec4 written to output.
        // r185 NodeBuilder.isOpaque() is false for NoBlending, so output.a
        // is coverage: a 0.35 tag ghosts painted bodywork against the road
        // (GLX writes the tag with blending OFF and an opaque canvas).
        const out = vec4(packed.rgb, matU.alpha);
        g = _sharedGraph[idx] = {
          rgb: packed.rgb, a: packed.a, opacity: matU.alpha,
          out,
          // Named to match sceneRT.textures[1].name. Env / canvas RTs have
          // no such texture, so MRTNode.setup skips this output.
          mrt: (SSR_TAG && typeof mrt === "function")
            ? mrt({ output: out, ssrTag: packed.a })
            : null,
          // Same shader nodes; only this attachment's blend descriptor differs.
          // Cached per graph, never allocated by the per-frame setSsrMrt loop.
          mrtKeep: (SSR_TAG && typeof mrt === "function")
            ? mrt({ output: out, ssrTag: packed.a }).setBlendMode("ssrTag", _tagKeep)
            : null,
        };
      }
      return g;
    }
    function makeMaterial(opts) {
      const o = opts || {};
      const val = (v, d) => (v !== undefined ? v : d);
      const alpha = val(o.alpha, 1);
      const m = new THREE.MeshBasicNodeMaterial();
      const ud = m.userData;
      ud.tlxEmissive  = val(o.emissive, 0);
      ud.tlxAlpha     = alpha;
      ud.tlxLgRoad    = 0;
      ud.tlxRoughness = val(o.roughness, 0.7);
      ud.tlxMetalness = val(o.metalness, 0.0);
      ud.tlxSpecular  = val(o.specular, 0.5);
      ud.tlxDetail    = val(o.detail, 0.0);
      ud.tlxClearcoat = val(o.clearcoat, 0.0);
      ud.tlxCarPaint  = val(o.carPaint, 0.0);
      ud.tlxSparkle   = val(o.sparkle, 1.0);
      ud.tlxPackA = new THREE.Vector4(ud.tlxRoughness, ud.tlxMetalness, ud.tlxSpecular, ud.tlxDetail);
      ud.tlxPackB = new THREE.Vector4(ud.tlxClearcoat, ud.tlxCarPaint, ud.tlxSparkle, o.carFinish ? 1 : 0);
      ud.tlxChunked   = !!o.chunked;
      ud.tlxInstanced = !!o.instanced;
      ud.tlxFx = !!o.finishX && !o.chunked;   // finishes on demand: the 60-85 tint graph (tlx.js materialFor fx)
      ud.tlxKeepSsrTag = alpha < 1 || !!o.noAlphaWrite;
      const packed = sharedFragment(!!o.chunked, !!o.instanced, ud.tlxFx);
      _mats.push(m);
      m.colorNode = packed.rgb;
      // Coverage only. packed.a is the SSR tag (0.35 on paint) — putting it
      // here is what made three.js cars invisible (see factory comment).
      m.opacityNode = packed.opacity;
      m.outputNode = packed.out;
      const crowd = !!o.crowd && !!o.instanced && !o.chunked;   // CROWD LIFE: the seated-figure batches only
      m.positionNode = crowd ? (_crowdPos || (_crowdPos = crowdMotionNode()))
        : (_sharedPos || (_sharedPos = vertexMotionNode()));
      pinProgram(m, (o.instanced ? "tlx-lit-instanced" : (o.chunked ? "tlx-lit-ch" : "tlx-lit")) + (CLOUD_HI ? "+cloud" : "") + (SHADOW_UHD ? "+uhd" : "") + (WET_HI ? "+wet" : "") + (ud.tlxFx ? "-fx" : "") + (crowd ? "-crowd" : ""));
      // Born on the program the pass already wants. setSsrMrt() only walks
      // materials that exist when it runs; one created mid-frame used to
      // compile the single-target key, then the MRT key on the next present.
      if (_ssrOn) m.mrtNode = ud.tlxKeepSsrTag ? packed.mrtKeep : packed.mrt;
      m.transparent = alpha < 1;
      // GLX: draw() -> depthMask(alpha>=1); drawChunked() -> depthMask(true).
      m.depthWrite = o.chunked ? true : alpha >= 1;
      m.side = o.doubleSided ? THREE.DoubleSide : THREE.FrontSide;
      if (o.depthBias) {
        m.polygonOffset = true;
        m.polygonOffsetFactor = o.depthBias[0];
        m.polygonOffsetUnits = o.depthBias[1];
      }
      // M8 alpha discipline (GLX draw(): noAW = noAlphaWrite || alpha < 1 ->
      // colorMask(r,g,b,FALSE), js/render/glx/glx.js — the SSR tag underneath must
      // survive). three has only a boolean colorWrite, so the mask maps to
      // the blend stage: blendSrcAlpha=Zero / blendDstAlpha=One preserves dst
      // alpha exactly (the tsl-fx.js particles/decals discipline). Colour
      // factors keep each path's GLX blend: classic alpha for translucent,
      // One/Zero overwrite for opaque noAlphaWrite draws (still sorted into
      // three's opaque list — transparent stays false there).
      if (alpha < 1 || o.noAlphaWrite) {
        m.blending = THREE.CustomBlending;
        m.blendEquation = THREE.AddEquation;
        m.blendSrc = alpha < 1 ? THREE.SrcAlphaFactor : THREE.OneFactor;
        m.blendDst = alpha < 1 ? THREE.OneMinusSrcAlphaFactor : THREE.ZeroFactor;
        m.blendEquationAlpha = THREE.AddEquation;
        m.blendSrcAlpha = THREE.ZeroFactor;   // dst alpha preserved (SSR tag / canvas)
        m.blendDstAlpha = THREE.OneFactor;
      } else {
        // PLAIN OPAQUE — and it must say so explicitly. three defaults every
        // material to NormalBlending and applies it from `material.blending`
        // regardless of `transparent`; that flag only picks the render LIST.
        // So an opaque draw still goes through SrcAlpha/OneMinusSrcAlpha, which
        // was harmless only while opaque alpha was always 1. It stopped being 1
        // when the SSR car-paint tag (M8) began writing 0.35 into alpha: cars
        // rendered at 35% opacity and you could see the track through them.
        // Reported from an iPhone on the three backend, and worst on a DRY
        // race, where SSR never runs — so the tag was ghosting the cars while
        // nothing consumed it.
        // GLX's equivalent draw has blending OFF entirely (js/render/glx/glx.js),
        // which writes colour AND the alpha tag verbatim. Match that.
        m.blending = THREE.NoBlending;
      }
      // noDepthTest — GLX draw() brackets the call in gl.disable(DEPTH_TEST).
      // Its one caller is the garage floor reflection: the car again, mirrored
      // in y = 0 and drawn UNDER the floor, where a depth test could never let
      // it through. Two halves here, and the second is the one three hides.
      // GLX gets the reflection's CLIP for free from submission order — the
      // mirror paints straight after the floor, writes no depth, and every
      // opaque draw after it (shell, props, the real car) overwrites wherever
      // it shows through. three renders the whole transparent list AFTER the
      // opaque one whatever the renderOrder (see present() in tlx.js), so an
      // alpha<1 mirror comes out LAST and smears the ghost car over the props
      // it should be hidden behind. `transparent` only picks the LIST —
      // blending is applied from `blending`, set above — so clearing it puts
      // the mirror back in renderOrder among the opaque run with its alpha
      // blend intact, which is GLX's order exactly.
      if (o.noDepthTest) {
        m.depthTest = false;
        m.depthWrite = false;
        m.transparent = false;
      }
      return m;
    }

    /* viz materials (?viz= / apex26.tlxViz — the spike's bisect tooling)
     *   'mat'    paint the mat attribute as colour (id -> hashed palette)
     *   'normal' paint N*0.5+0.5
     *   'lamp'   paint RAW lamp-loop output (diffuse pool only, albedo 0.25) */
    function makeViz(mode) {
      const m = new THREE.MeshBasicNodeMaterial();
      if (mode === "normal") {
        m.colorNode = Fn(() => {
          const N = vec3(normalWorld).toVar();     // anchor
          return normalize(N).mul(0.5).add(0.5);
        })();
      } else if (mode === "lamp") {
        m.colorNode = Fn(() => {
          const wp = vec3(positionWorld).toVar();  // anchors
          const N = vec3(normalWorld).toVar();
          const sum = vec3(0.0).toVar();
          Loop({ start: int(0), end: int(MAX_LIGHTS), type: "int", condition: "<" }, ({ i }) => {
            If(float(i).greaterThanEqual(U.numLights), () => { Break(); });
            const geo = U.lampGeo.element(i);
            const LP = U.lampPos.element(i).sub(wp);
            const dist = length(LP).toVar();
            If(dist.lessThan(geo.x), () => {
              const Ld = LP.div(max(dist, 1e-3));
              const dn = dist.div(geo.x);
              const win = clamp(dn.mul(dn).mul(dn).mul(dn).oneMinus(), 0.0, 1.0);
              const distC = max(dist, U.lampNearClamp);
              const att = win.mul(win).div(distC.mul(distC).add(1.0));
              const beam = smoothstep(geo.z, geo.y, dot(Ld.negate(), U.lampDir.element(i).xyz));
              const NoLl = max(dot(normalize(N), Ld), 0.0);
              sum.addAssign(U.lampCol.element(i).mul(att.mul(mix(geo.w, float(1.0), beam))).mul(NoLl).mul(0.25));
            });
          });
          return sum;
        })();
      } else {   // 'mat' (default): hashed per-id palette
        m.colorNode = Fn(() => {
          const matA = float(attribute("mat", "float")).toVar();   // anchor
          const id = floor(matA.add(0.5));
          return vec3(fract(id.mul(0.6180339)).mul(0.8).add(0.2),
                      fract(id.mul(0.3819660).add(0.33)).mul(0.8).add(0.2),
                      fract(id.mul(0.2360679).add(0.67)).mul(0.8).add(0.2));
        })();
      }
      m.side = THREE.DoubleSide;
      pinProgram(m, "tlx-viz-" + mode);
      return m;
    }

    // M9: live env-probe strength. tlx.js drives this each begin() from the
    // probe's ready state × the CAR ENV REFLECTION (carEnvCube) knob — 0 keeps
    // the analytic-gradient mirror only, >0 blends in the real cube fetch.
    function setEnvStr(v, live) { U.envStr.value = +v || 0; if (U.envWorld) U.envWorld.value = live ? 1 : 0; }
    // M9: swap the shared env-cube binding. tlx.js points it at a black dummy
    // cube while rendering INTO the probe (feedback-loop guard) and back at the
    // live cube for the main pass. No-op when there's no cube node.
    function setEnvCube(tex) { if (envCubeNode && tex) envCubeNode.value = tex; }
    // Arm the second HDR attachment (ssrTag) only for the main scene render.
    // Env faces and the canvas fallback must keep mrtNode null — same
    // material, one color target.
    let _ssrOn = false;
    function setSsrMrt(on) {
      if (!SSR_TAG || _ssrOn === !!on) return;   // a repeated state walks nothing (materials minted later take _ssrOn)
      _ssrOn = !!on;
      for (let i = 0; i < _mats.length; i++) {
        const m = _mats[i];
        const g = sharedFragment(!!m.userData.tlxChunked, !!m.userData.tlxInstanced, !!m.userData.tlxFx);
        m.mrtNode = on ? (m.userData.tlxKeepSsrTag ? g.mrtKeep : g.mrt) : null;
      }
    }

    // Adopt a loaded asset pack (js/render/shared/assets.js). The texture nodes were
    // bound to the placeholders at factory time, so — exactly like setEnvCube
    // above — the swap is a `.value` assignment on the shared node, NOT a
    // rebuild. The scales are what the shader actually tests to decide whether
    // a material has a baked layer, so clearing them is what turns the feature
    // back off; passing a falsy `maps` does precisely that.
    function setMaterialMaps(maps) {
      if (matAlbedoNode && maps && maps.albedo) matAlbedoNode.value = maps.albedo;
      if (matNormalNode && maps && maps.normal) matNormalNode.value = maps.normal;
      // uniformArray exposes its backing store as .array (three r187).
      const store = U.matTexScale.array;
      if (store) {
        for (let i = 0; i < 17; i++)
          store[i] = Assets.matScale(maps && maps.scales && maps.scales[i]);
      }
    }

    /* DECAL LIGHT (glsl-fx.js DECAL_FS decalShadow / decalPool): what the car
     * decals in tsl-fx.js need from this pass, built on the SAME uniforms and
     * texture nodes so a decal under a bridge or in a floodlight pool tracks
     * the bodywork under it. Sun: a 4-tap box PCF on the static map with
     * sampleShadow's fade, slope bias and box compensation. Pools: the baked
     * lamp atlas at the decal's ground position, sampled at level 0 outside
     * any branch (the WGSL uniformity rule), weighted toward up-facing marks.
     * CSMX: past the near box the far cascades take over exactly as in
     * sampleShadow (csmFar on the near weight / value), so a far rival's
     * livery darkens with its bodywork. */
    const decalShadow = !shadowOn ? null : Fn(([wpIn, nrmIn]) => {
      const wp = vec3(wpIn).toVar();
      const nrm = vec3(nrmIn).toVar();
      const res = float(1.0).toVar();
      const csmW = CSMX ? float(0.0).toVar() : null, csmSh = CSMX ? float(1.0).toVar() : null;
      If(U.shadowStr.greaterThan(0.0), () => {
        const lc = U.lightVP.mul(vec4(wp, 1.0)).toVar();
        const sc = lc.xyz.div(lc.w).mul(0.5).add(0.5).toVar();
        If(sc.z.lessThan(1.0), () => {
          const fadeCtr = vec3(cameraPosition.x, U.shadowCtr.y, cameraPosition.z);
          const edgeFade = smoothstep(U.shadowRange.mul(0.62), U.shadowRange.mul(0.84), CSM_DJ > 0
            ? length(wp.sub(fadeCtr)).add(csmJit(wp).mul(U.shadowRange).mul(2 * CSM_DJ * 0.22)) : length(wp.sub(fadeCtr)))
            .oneMinus().toVar();
          const ef = smoothstep(vec2(0.0), vec2(0.03), sc.xy)
            .mul(smoothstep(vec2(0.97), vec2(1.0), sc.xy).oneMinus());
          edgeFade.mulAssign(ef.x.mul(ef.y));
          If(edgeFade.greaterThan(0.0), () => {
            const t = float(U.shadowTexel).toVar();
            const c = clamp(dot(normalize(nrm), U.sunDir), 0.05, 1.0);
            const biasTerm = clamp(t.mul(1.5).mul(sqrt(c.mul(c).oneMinus()).div(c)), 0.0005, 0.004)
              .add(U.shadowBias.mul(0.5));
            const z = sc.z.sub(biasTerm.mul(U.shadowRange.div(80.0))).toVar();
            const o = t.mul(1.5).mul(min(1.0, float(80.0).div(U.shadowRange))).toVar();
            const sunT = shadowMapNode(SHD.sunTex);
            const tap = (px, py) => sunT.sample(flipUV(sc.xy.add(vec2(px, py).mul(o)))).compare(z);
            const sh = tap(-1.0, -1.0).add(tap(1.0, -1.0)).add(tap(-1.0, 1.0)).add(tap(1.0, 1.0)).mul(0.25);
            res.assign(max(0.0, mix(float(1.0), sh, U.shadowStr.mul(edgeFade))));
            if (CSMX) { csmW.assign(edgeFade); csmSh.assign(sh); }
          });
        });
        if (CSMX) csmFar(wp, nrm, csmW, csmSh, res);
      });
      return res;
    });
    const decalPool = Fn(([wpIn, nIn]) => {
      const wp = vec3(wpIn).toVar();
      const n = vec3(nIn).toVar();
      const bUv = wp.xz.sub(U.bakeOrigin).div(U.bakeSize).toVar();
      const bIn = bUv.x.greaterThan(0.0).and(bUv.x.lessThan(1.0))
        .and(bUv.y.greaterThan(0.0)).and(bUv.y.lessThan(1.0));
      const res = vec3(0.0).toVar();
      // Explicit LOD taps need no derivatives: keep them inside the gates so
      // daytime/garage decals do not read an inactive bake, or an empty tile.
      If(U.bakeOn.greaterThan(0.5).and(bIn), () => {
        const bG = bUv.mul(U.bakeGrid.xy).toVar();
        const bTile = clamp(floor(bG), vec2(0.0), max(U.bakeGrid.xy.sub(1.0), vec2(0.0))).toVar();
        const bSlot = BAKE_IDX_NODE.sample(bTile.add(0.5).div(U.bakeGrid.xy)).level(0).xy.toVar();
        If(bSlot.x.greaterThanEqual(0.0), () => {
          const bUvD = bSlot.add(bG.sub(bTile).mul(U.bakeGrid.z)).add(1.0).div(max(U.bakeAtlas, vec2(1.0))).toVar();
          const bT = BAKE_NODE.sample(bUvD).level(0).toVar();
          // alpha = the baked height: a car's marks (0-1.5 m up) share the road's pool
          const hW = smoothstep(1.5, 3.0, abs(wp.y.sub(bT.a))).oneMinus();
          res.assign(bT.rgb.mul(U.bakeScale).mul(hW).mul(n.y.mul(0.5).add(0.5)));
        });
      });
      return res;
    });

    // Drop a material from the setSsrMrt registry so an evicted cache entry
    // can actually be released (JS-side; dispose() waits on the r187 upgrade
    // per the eviction comment in tlx.js).
    function releaseMaterial(m) {
      const i = _mats.indexOf(m);
      if (i >= 0) _mats.splice(i, 1);
    }

    return { makeMaterial, makeViz, releaseMaterial, uniforms: U, sharedUniforms: SHARED_UNIFORMS, updateFrame, updateView, setEnvStr, setEnvCube, setLampGrid, setLampGridColors, setLampBake, setCrowdExcite,
             decalLight: { shadow: decalShadow, pool: decalPool },
             setSsrMrt, setMaterialMaps, hasMaterialMaps: !!matAlbedoNode, MAX_LIGHTS,
             detail: { matDetail: MAT_DETAIL, envAll: ENV_ALL }, facadeHd: FACADE_HD, carSurf: !!CSN,
             get surface() { const s = sfn(); return s ? s.uniforms : null; }, setTrackWear: (t) => !!sfn() && sfn().setTrackWear(t) };
  }

  window.TLXShaders = Object.assign(window.TLXShaders || {}, { lit });
})();
