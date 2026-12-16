# Gfx — the renderer backend seam (`js/render/gfx.js`)

Moved verbatim out of the `js/render/gfx.js` file header (2026-11-10, #5325) so the
contract no longer costs every visitor ~15 KB of boot parse; edit it here.

```text
THREE backends stand behind this seam:
  GLX  (WebGL2)          explicit pick, fallback and automatic choice
                         when no WebGPU adapter is available.
  TLX  (three.js/TSL)    preferred with a WebGPU adapter. Explicit "three"
                         also supports the three.js WebGL2 backend.
  WGX  (WebGPU)          opt-in via apex26.gfxBackend="webgpu". Ships the
                         GLX draw-API surface (gpuTimer, texture arrays,
                         lamp shadows, instancing, particles, MSAA 4× on
                         GRAPHICS: ULTRA or EXTREME, or legacy
                         apex26.gfxHigh=1 with no preset stored, on a
                         non-lite, non-software adapter — otherwise 1×;
                         GfxQuality.option("msaa") overrides the preset
                         rule, wgx.js _wgxMsaa4).
                         pcss() returns true (Poisson-8 + blocker search).

With apex26.gfxBackend unset, RendererBoot probes for a WebGPU adapter.
A missing API, a rejected request or a null adapter selects GLX directly.
A slow probe alone leaves TLX eligible.
All three implementations are DEFERRED and have NO <script> tags; the
stable GLX facade is eager for eval-time device-tier consumers.
`RendererBoot.start()` (`js/render/renderer-boot.js`, awaited from
game.js) injects the TLX or WGX implementation for the resolved pick, calls
`Gfx.create()`, which returns a ready TLX or WGX backend implementing the
interface below — or `null` on absence or ANY failure, and THE BOOT PATH
falls back to GLX. This module deliberately does NOT reference GLX — the
fallback decision lives in renderer-boot.js, not here.

The classic script uses a strict-mode IIFE exposing one global, `Gfx`.
`Gfx` is inert until `RendererBoot.start()` calls it; nothing here runs at
load time.

─────────────────────────────────────────────────────────────────────────────
BACKEND ROLES (D-058, #6861 option B)
─────────────────────────────────────────────────────────────────────────────
  TLX  ships. New looks and knobs land here first (D-013 player path).
  GLX  SAFE MODE. Boots and races correctly on any WebGL2 device; today's
       feature set is its FLOOR LOOK (.claude/rules/render-glx.md). Takes
       crash, correctness and phone-safety fixes; gaps vs TLX are recorded in
       docs/ARCHITECTURE.md §Backend gap table, not ported.
  WGX  FROZEN (D-049): crash and validation fixes only.
The interface is the FROZEN name list BACKEND_SURFACE in
docs/backend-surface.txt, not "whatever GLX exports".
tests/unit/backend-surface-parity.test.mjs checks that GLX, TLX and WGX each
declare every listed name as an own property (`name: undefined,` is a legal
declaration) and that GLX publishes no name outside the list. Adding a name
means editing the list and all three backends in one PR.

─────────────────────────────────────────────────────────────────────────────
THE BACKEND INTERFACE CONTRACT (the "seam")
─────────────────────────────────────────────────────────────────────────────
GLX, TLX and WGX each expose the SAME renderer surface. The game talks to
the selected backend through these methods. This is transcribed from the real
GLX object.

Lifecycle / capability:
  init(canvas) -> bool       GLX: sync acquire context/programs. TLX and WGX
                             are already initialised by Gfx.create(); their
                             init() is a no-op returning true.
  resize()                   re-read canvas size * DPR (capped 1.5 mobile / 2;
                             setDprBoost/setDprPreset raise the cap toward the
                             device DPR on GLX and TLX) * renderScale;
                             (re)allocate targets on change.
  setRenderScale(s)->bool    GLX/WGX clamp 0.5..1. TLX clamps 0.5.._ssCeil()
                             (1 unless superSample/ss2x is on), and a request
                             >= 1 under RESOLUTION MAX (DPR boost) asks for 2,
                             still capped by _ssCeil(). Re-resize; true if it
                             changed.
  getRenderScale()->number
  setDprBoost(n)/getDprBoost()  TLX + GLX (WGX lacks it; feature-detect): RESOLUTION MAX asks
    for DPR n (3) above the tier's cap; 0 drops it (every other RESOLUTION,
    PerfGov's budget shed). capDpr(n) (crash sentinel, TLX) still wins. #5222.
  setDprPreset(n)            TLX + GLX (feature-detect): GRAPHICS HIGH's floor, sent by
    PerfGov.setUserTier (2 at user tier 0, else 0): a phone's 1.5 becomes 2.
    Raise-only like the boost; the budget shed leaves it. #5222.
  setSpatialUpscale(on)/getSpatialUpscale()  GLX + WGX + TLX SGSR1 spatial
    upscale (opt-in; feature-detect). See docs/research/UPSCALING-2026-09.md.
  width / height / aspect    getters (backing-store pixels).
  hdrMode()->bool            scene buffer is float (HDR) vs 8-bit.
  maxLights()->int           lit-shader point-light slots (LightBudget.slots() mirrors it).
  msaa()->int                active MSAA sample count (1 = off).
  pcss()->bool               PCSS-lite soft shadows active.
  isMobile / mobileTier      booleans (memory-safe caps on phones).

Resources (return opaque mesh/texture handles; free with the matching free*):
  createMesh({pos,nrm,col,idx,mat?})           interleaved lit mesh.
  createTexMesh({pos,nrm,uv,idx})              textured mesh (decals).
  createChunkedMesh(data, cellSize)            frustum-cullable prop mesh.
  createTexture(src, opts?)                    2D texture from a canvas/image.
    TLX accepts {anisotropy} to set the final sampler before eager upload;
    callers must not raise it after a canvas source has been released.
    TLX accepts {disposeSource(src)} as a second argument to transfer source
    cleanup on successful creation; without it the source remains borrowed.
  freeMesh(mesh) / freeChunkedMesh(mesh) / freeTexture(tex)

FEATURE-DETECTED members — callers probe `typeof gfx.x === "function"` and
a backend that lacks one exports it as `undefined` (see the WGX/TLX parity
tables), so the feature degrades instead of crashing:
  createInstancedBatch(data, matrices, colors, opts)   instanced prop batch
    (TrackGraph.batches() consumer); cullInstances(batch, planes) narrows
    batch.visible to the frustum; drawInstanced(batch, opts);
    castShadowInstanced(batch, count); freeInstancedBatch(batch).
    GLX + WGX + TLX implement the family. Software-WebGPU TLX no-ops the
    draws (Dawn encoder poison from InstancedMesh); real GPUs keep them.
  createTextureArray(size, images, layers)     TEXTURE_2D_ARRAY whose layer
    index IS the MAT id; setMaterialMaps(maps|null) adopts/clears the baked
    arrays. assets.js supported() detects the pair (GLX + WGX + TLX).
  drawParticles(data, floatCount, additive)    transient FX vertex batch —
    js/fx/particles.js feature-detects it (GLX + WGX + TLX).
  refillTexture(tex, src, at?) -> bool         re-upload a repainted same-size
    source into the handle's existing texture; false = create instead.
    With `at` {x, y}, src is a subrect placed at that top-left pixel and only
    it uploads (the 256×128 garage trace, #7945 m1); the mip chain regenerates;
    false = refill in full. TLX + GLX; WGX declares it undefined
    (js/garage/scene.js trace tick).
  uploadTexture(tex)                           push a createTexture() handle to
    the GPU now rather than at its first draw. TLX only (GLX and WGX upload
    inside createTexture); the menu's paced car preparation calls it.

Frame protocol (per rendered frame, in this order):
  shadowBegin(lightVP) -> castShadow(mesh,model) / castShadowChunked(mesh,model)
    / castShadowInstanced(batch,count) -> shadowEnd()
  carShadowBegin(lightVP) -> ... -> carShadowEnd()      dynamic car map
  lampShadowBegin(lightVP, lightIdx) -> ... -> lampShadowEnd()   flood map
  carShadowKeep()           "the car pass did not run this frame, and its map
    is still good." A CADENCE skip, not a stop. Every backend clears its armed
    flag in present(), which is right when the pass STOPS for real (knob off,
    tier shed, menu, key faded) and wrong when game.js merely halves it at low
    speed — from inside a renderer the two are indistinguishable, so the
    producer says which. A genuine stop still disarms by making no call.
    ORDERING: keep() must precede begin(frame). TLX latches the armed flags at
    begin(); GLX re-reads them per draw. Calling it after begin() is a silent
    no-op on one backend and works on another.
    It declines (returns false) until that pass has rasterised at least once:
    GLX and WGX do not prime these depth targets, so an unwritten map reads
    fully SHADOWED under a LEQUAL compare and an early arm paints black.
    TLX does prime, and keeps the same guard for parity.
  lampShadowKeep(lightIdx)  the lamp-map twin of carShadowKeep, under the same
    cadence-vs-stop and ORDERING rules and the same arms>0 guard. It takes the
    slot because frame.lights is re-sorted every frame: the index is RE-STATED,
    not remembered, and names THIS frame's slot for a lamp the caller has
    already proved unchanged. That proof is a CONTENT key — the lamp's world
    position plus a quantised key over the cars cast into it — so the lamp map
    rasterising cars is covered by the key, not a reason to omit the call.
  carShadowState()/lampShadowState() -> {enabled, arms, armed[, idx]}
    `arms` is a lifetime rasterisation count and stays true straight through a
    strobe; `armed` is the frame-live flag the lit pass actually reads. Assert
    on `armed`, or a strobe is invisible to the test.
  [optional env probe, up to one cube face per frame]:
    envFaceBegin(face, eye, frame) -> (redraw world) -> envFaceEnd(face)
    envProbeReady()->bool ; envProbeReset()
  [optional rear-view mirror, BEFORE begin() like the probe — present()
   reads the post matrices from whichever begin ran last]:
    mirrorBegin(frame, w, h) -> bool  (frame already carries the mirror
    camera: viewProj/view/proj/eye/cullDist) -> (redraw world + cars + sky)
    -> mirrorEnd()   renders into a w×h target of the backend's own.
    mirrorRect([x,y,w,h] | null, flip = true)  canvas fractions, top-left origin:
    present() composites the last mirror image there, FLIPPED left-right (flip
    false: straight — the broadcast PiP reuses the target) and tone-mapped with
    the frame's exposure. mirrorState() -> {ready,dead,w,h,renders,composites,glass,flip}.
    js/render/shared/mirror-pass.js is the one caller.
    releaseMirror() -> bool   quit-to-menu (mirror-pass releaseTrack(true)):
    free the target and any bind group / material naming it; the next
    mirrorBegin re-allocates. false = a mirror pass (or TLX warm) is open.
    drawMirrorGlass(mesh, model, opts) -> bool   the cockpit's LIVE GLASS, inside
    the main pass: that target on a createTexMesh mesh whose uv addresses the
    RAW image, v = 0 its bottom (car-mesh.js getMirrorGlass bakes the glass
    flip into u) — unlit, opaque, depth and alpha 1 written, both faces; no
    second render. false = nothing drawn, and car-draw.js lays its fallback:
    no image yet, a dead target, flip false (the PiP owns it), or a mirror
    pass still open. opts is reserved (none read). mirrorState().glass counts it.
  begin(frame)              clear + bind scene target; upload frame uniforms.
  draw(mesh, model, opts) / drawChunked(mesh, model, opts)
  drawSky(sky)              OPAQUE FIRST, THEN SKY — not the other way round.
    The sky is a full-screen quad with depth WRITE off under LEQUAL, so
    drawing it after the opaque world is result-invariant and lets early-Z
    reject every sky fragment the world already covers. game.js states the
    order at both call sites ("opaque -> sky -> glow" for the camera, and the
    same order for each 64^2 env-probe face, where the sky was measured
    filling every pixel the world then overwrote). A backend that schedules
    its sky before the opaque list — e.g. via a framework's "background"
    slot — shades the whole screen for nothing and is a parity BUG, not a
    free choice.
  drawShadow(model, w, l) / drawMark(model, w, l) / drawSkidBatch(verts,n,dirty)
  drawDrivingLine(verts, n, dirty, {speed, cornersOnly, cols, opacity}) → bool
    The suggested-line ribbon (js/render/shared/driving-line.js) on all
    three backends; false means the pass is unavailable (fx not ready).
    `cols` is the LINE COLOUR palette, 9 floats: onPace, lift, brake rgb
    (DrivingLine.PALETTES); each backend falls back to F1 GREEN without it.
  drawGlow(lights, str) / drawDecal(mesh, model, tex, opts)
    Glow is additive with depthMask off, so it must follow the sky.
  present(opts)            resolve MSAA + run post chain + blit to screen.

`frame` object consumed by begin() (all optional unless noted; see GLX.begin):
  viewProj:Float32Array(16)      REQUIRED  view-projection matrix
  eye:vec3                        REQUIRED  camera world position
  sunDir:vec3, sunColor:vec3      REQUIRED  directional sun
  fogColor:vec3                   REQUIRED  also the frame clear colour
  ambientSky:vec3, ambientGround:vec3      hemisphere ambient
  invViewProj:Float32Array(16)   sky ray reconstruction
  view:Float32Array(16)         explicit view matrix (garage off-axis: WGX/TLX
                                 must not decompose invProj·viewProj)
  invProj / proj / sunViewDir / upViewDir  view-space helpers (post)
  skyZenith:vec3, skyHorizon:vec3          sky/atmosphere colours
  fogDensity, fogHeight, groundMist, lampFog, wetness, time, cloud,
  cloudSpeed (cloud-scroll rate, default 1),
  moonK (clear-night moon factor, 0-1), moonGate (moonK floored by the
  MOON SHADOWS knob's own above-0.5 weather override — what the shadow
  floor actually reads)                                       scalars
  shadowCtr:vec3                 shadow-box snap anchor (look-biased);
                                 shader fade uses eye XZ + this Y
                                 (defaults to eye)
  cullDist:number                far cull distance — the HARD chunk radius (0 = none)
  cullFog:[density, h]           the fog wall chunks are also culled past
                                 (Frustum.radialCulled, height-aware; null = none)
  noEnv:bool                     disable env-cube sheen (menu preview)
  tune:object                    live LIGHTING TUNER knobs (LT.*); defaults in
                                 the backend MUST mirror LightKnobs.TUNE_DEFS
  lights:Float32Array            flat stride-15 point lights, capped by the
                                 active budget (normally up to 48, up to 128
                                 on desktop TLX WebGPU with lightsHi):
    [x,y,z, r,g,b, rad, dirX,dirY,dirZ, cosInner,cosOuter, bleed, volW, glareW]
  allLights:Float32Array         FULL baked track-lamp set (same stride) for
                                 per-chunk lamp binding; null by day
  perChunkLights:number          0..1 per-chunk lamp amount (0 = off); also
                                 the track-lamp intensity scale in that mode
  tailStart, tailCount:number    car tail-light range appended to `lights`
                                 after the static cull (outside allLights)

`sky` object consumed by drawSky() (see GLX.drawSky):
  invViewProj, zenith:vec3, horizon:vec3, sunDir:vec3, sunColor:vec3,
  stars:bool, cloud, time, moon, cityGlow:vec3, starBright, cloudSpeed

`opts` object consumed by draw()/drawChunked() (see GLX.draw/GLX.drawChunked):
  emissive, alpha, roughness, metalness, specular, detail, clearcoat,
  carPaint, sparkle : material scalars ; noAlphaWrite:bool ; doubleSided:bool
  depthBias:[factor,units]  polygon-offset depth nudge for DECAL geometry
                            laid on the road (start line) — resolution-safe
                            unlike a Y lift
  noDepthTest:bool          draw untested against stored depth (GLX
                            gl.disable(DEPTH_TEST), WGX depthCompare
                            "always", TLX material.depthTest=false, kept in
                            the OPAQUE list so renderOrder still holds). For
                            a planar reflection drawn BEHIND the surface it
                            mirrors — the garage floor. Pair it with
                            alpha<1: it must not write depth, and its clip
                            is the opaque draws submitted after it.
  coalesce:bool             TLX only (gfx.coalesce === true; GLX/WGX have no
                            such capability and are never handed it): an
                            OPAQUE draw that may join one instanced run per
                            (mesh, opts) at its pass's first such draw —
                            order-free under depth write + LEQUAL. Set by
                            car-draw.js on the wheel layers (perf hunt 3 R1).

`opts` object consumed by present() (see GLX.present):
  exposure, bloom, ssao, contact, threshold, tune, ...
  threshold is the bloom bright-pass cut in EXPOSED units — every backend
  tests luminance x exposure against it (glsl-post.js BRIGHT_FS).
─────────────────────────────────────────────────────────────────────────────
```
