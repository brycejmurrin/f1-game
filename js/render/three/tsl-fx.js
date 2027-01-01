/* Apex 26 — TLXShaders.fx: the FX materials for the TLX backend (M6). TSL
 * ports of the five tiny GLSL programs in js/render/glx/shaders/glsl-fx.js
 * (the GLSL source of truth): blob shadow, skid trail, driving line,
 * billboard glow/particle, car decal. */
"use strict";

(function () {
  // Per-frame knob read + fallback colours at module scope: no closure or array is allocated in updateFrame (#4674).
  const _kn = (T, id, def) => (T && T[id] != null ? T[id] : def);
  const _AMB_SKY = Object.freeze([0.3, 0.32, 0.36]);
  const _AMB_GROUND = Object.freeze([0.2, 0.19, 0.18]);
  function fx(THREE, TSL, opts) {
    const {
      Fn, If, uniform, uniformArray, attribute, int, texture, materialReference, mrt, renderGroup, Discard, uv, varying,
      float, vec2, vec3, vec4,
      positionGeometry, positionLocal, normalLocal, transformNormal, positionWorld, cameraPosition, normalWorld,
      normalize, cross, dot, length, exp, max, min, mix, smoothstep, abs, floor,
    } = TSL;
    const { smoothstepDown } = opts.chunks;   // tsl-chunks: the one declaration (#7926)

    // The SSR tag state fxMaterial reads at birth; declared ABOVE it so no call can hit the TDZ (#11884 B3).
    // setSsrMrt (below) explains why the node is built once.
    let _ssrTagNode = null;
    let _ssrOn = false;

    // Shared FX render state: transparent, no depth write, depth test, and the
    // blend-stage alpha mask (dst alpha preserved — see header). additive ->
    // ONE/ONE like the GLX glow/spark groups; else SRC_ALPHA/ONE_MINUS_SRC_ALPHA.
    function fxMaterial(o) {
      const m = new THREE.MeshBasicNodeMaterial();
      m.transparent = true;
      m.depthWrite = false;
      m.depthTest = true;
      m.fog = false;
      m.blending = THREE.CustomBlending;
      m.blendEquation = THREE.AddEquation;
      m.blendSrc = o.additive ? THREE.OneFactor : THREE.SrcAlphaFactor;
      m.blendDst = o.additive ? THREE.OneFactor : THREE.OneMinusSrcAlphaFactor;
      m.blendEquationAlpha = THREE.AddEquation;
      m.blendSrcAlpha = THREE.ZeroFactor;   // dst alpha preserved (SSR tag / canvas)
      m.blendDstAlpha = THREE.OneFactor;
      if (o.offset) {
        // Decals sit ON the road: GLX's ROAD_BIAS (-4,-8) over an UNBIASED road
        // (game.js _wmRoad* carry no depthBias). This was -12/-24 while the road
        // itself drew at [-8,-16] (gpu-census 48, 2026-09-08); must stay beyond
        // the road's bias, which gfx-backend-canary pins.
        m.polygonOffset = true;
        m.polygonOffsetFactor = -4;
        m.polygonOffsetUnits = -8;
      }
      // GLX disables CULL_FACE and draws ONE pass. three splits a transparent
      // DoubleSide material into a back pass and a front pass unless
      // forceSinglePass is set — two draws and two pipelines per FX record, and
      // compileAsync builds neither of them (it compiles the DoubleSide state),
      // so the particle groups compiled both mid-race even when warmed
      // (PERF-FINDINGS §2ah, pipeline keys differing only in side 2 vs 1/0).
      // Every double-sided FX surface is a billboard, a road ribbon or a flat
      // decal, where the back/front split orders nothing.
      if (o.doubleSided) { m.side = THREE.DoubleSide; m.forceSinglePass = true; }
      m.lights = false;
      m.customProgramCacheKey = () => (o.key || "tlx-fx") + (m.mrtNode ? "-mrt" : "");
      // A decal built after setSsrMrt(true) used to compile the single-target
      // program on its first draw, then the MRT one next present().
      if (_ssrOn) m.mrtNode = _ssrTagNode;
      return m;
    }

    const _tagKeep = {
      blending: THREE.CustomBlending,
      blendSrc: THREE.ZeroFactor,
      blendDst: THREE.OneFactor,
      blendSrcAlpha: THREE.ZeroFactor,
      blendDstAlpha: THREE.OneFactor,
      blendEquation: THREE.AddEquation,
      blendEquationAlpha: THREE.AddEquation,
    };
    const _fxMats = [];
    function trackFx(m) { _fxMats.push(m); return m; }
    // BUILD THE NODE ONCE — the unfixed sibling of docs/notes/PERF-FINDINGS.md
    // §2p. That entry found `renderer.setMRT(TSL.mrt({...}))` inline in
    // present() and wrote down why it cost: "A new node, a new id, a new key,
    // a new permanent context — and every object and material re-created
    // against it." tsl-lit.js's setSsrMrt was fixed to reuse the memoized
    // `sharedFragment(...).mrt`; THIS one was missed, and tlx.js calls it on
    // and off inside every present(), so a fresh mrt node was assigned to
    // every FX material (7 fixed + up to DECAL_CACHE_CAP decals) every frame.
    //
    // The contents are frame-invariant — one tag channel holding the constant
    // 1.0 — so a single node is not a cache, it is the correct lifetime, which
    // is §2p's own argument verbatim. Measured on three's WebGPU path
    // (montreal, 60 s, 7148 frames, backendState api:"webgpu") before this fix:
    // three's uniform buffers +451, geometries +202, our mesh pool +1137, JS
    // heap +17.4 MB, with 773 createBindGroup and 512 createBuffer calls
    // arriving AFTER the warm-up window instead of settling.
    function setSsrMrt(on) {
      if (typeof mrt !== "function" || _ssrOn === !!on) return;   // as tsl-lit: fxMaterial takes _ssrOn at birth
      _ssrOn = !!on;
      if (on && !_ssrTagNode) {
        _ssrTagNode = mrt({ ssrTag: float(1) }).setBlendMode("ssrTag", _tagKeep);
        // Velocity exists only on the EXTREME scene MRT; MRTNode.setup skips a missing name.
        if (TSL.velocity) _ssrTagNode.setBlendMode("velocity", _tagKeep);
      }
      const node = on ? _ssrTagNode : null;
      for (let i = 0; i < _fxMats.length; i++) _fxMats[i].mrtNode = node;
    }

    // Blob shadow (SHADOW_FS). The shared quad holds the unit xz footprint at
    // y=0.02; vUV = aPos*2 (SHADOW_VS) == positionGeometry.xz*2 here.
    const shadowMat = trackFx(fxMaterial({ offset: true, key: "tlx-fx-blob" }));
    shadowMat.colorNode = vec3(0.0);
    shadowMat.opacityNode = Fn(() => {
      const uvv = vec2(positionGeometry.xz.mul(2.0)).toVar();   // anchor
      const r = length(uvv);
      const a = smoothstep(0.25, 1.0, r).oneMinus().mul(0.45).toVar();
      // THE QUAD'S CORNERS (r >= 1: 1 - pi/4 = 21 % of every blob quad) have
      // alpha exactly 0: SrcAlpha/OneMinusSrcAlpha over a black colour keeps
      // dst, and dst alpha and the ssrTag attachment are Zero/One "keep".
      // Discarding them is bit-identical, as the particle corners (E7a); no
      // depth write on this pass, so early-Z is unaffected.
      if (Discard) Discard(a.lessThanEqual(0.0));
      return a;
    })();

    const markFalloff = (uvv) =>
      smoothstepDown(float(1.0), float(0.4), abs(uvv.x))
        .mul(smoothstepDown(float(1.0), float(0.3), abs(uvv.y))).mul(0.38);

    const markMat = trackFx(fxMaterial({ offset: true, key: "tlx-fx-mark" }));
    markMat.colorNode = vec3(0.0);
    markMat.opacityNode = Fn(() => {
      const uvv = vec2(positionGeometry.xz.mul(2.0)).toVar();   // anchor
      return markFalloff(uvv);
    })();

    // Batched skid trail (MARK_BATCH_VS + MARK_FS): world-space positions
    // (identity model matrix in tlx.js) + a -1..1 "uv" attribute per stamp.
    const skidMat = trackFx(fxMaterial({ offset: true, key: "tlx-fx-skid" }));
    skidMat.colorNode = vec3(0.0);
    skidMat.opacityNode = Fn(() => {
      const uvv = vec2(attribute("uv", "vec2")).toVar();        // anchor
      return markFalloff(uvv);
    })();

    // The pass's frame light and fog (updateFrame). Declared before every graph that reads it: line, particles, decals.
    const U = {
      sunDir:   uniform(new THREE.Vector3(0.4, 0.8, 0.4)),
      sunColor: uniform(new THREE.Vector3(1.0, 0.98, 0.9)),   // keyMul-scaled
      ambSky:   uniform(new THREE.Vector3(0.3, 0.32, 0.36)),  // ambientMul-scaled
      ambGround: uniform(new THREE.Vector3(0.2, 0.19, 0.18)),
      fogColor:  uniform(new THREE.Vector3(0.5, 0.6, 0.7)),    // the lit pass's fog (particles, driving line)
      fogDensity: uniform(0.0),                                 // fogDensityMul-scaled
      fogHeight: uniform(0.0),                                  // the road's height falloff (driving line)
      groundMist: uniform(0.0),                                 // mistDensity-scaled (driving line)
      mistHeight: uniform(0.3),
    };
    // Same fix as tsl-lit.js's SHARED_UNIFORMS, same pin (apex26.tlxSharedUniforms):
    // a plain uniform() is objectGroup, so each of the ~22 decal render objects
    // per frame (one drawDecal per car) carried its own copy of this frame block.
    // renderGroup shares one buffer per program per render() call; the per-object
    // texture binding stays per object, as matU does beside lit's shared U.
    if (!(opts && opts.sharedUniforms === false)) for (const k in U) U[k].setGroup(renderGroup);

    // DRIVING LINE ribbon (LINE_VS + LINE_FS): world-space strip from
    // js/render/shared/driving-line.js (tlx.js indexes it into triangles) with
    // per-vertex across / speed / zone attributes. Emissive ×lineStr so bloom
    // lifts it; CORNERS mode fades the straights through the zone.
    const lineSpeed = uniform(0.0);     // the player's speed (m/s), set per draw
    const lineCorners = uniform(0.0);   // 1 = fade the straights out
    const lineStr = uniform(1.6);       // emissive strength (bloom feed)
    // LINE COLOUR: the palette's three colours (DrivingLine.PALETTES in
    // js/render/shared/driving-line.js, which carries the colour-blind rationale).
    const lineOnPace = uniform(new THREE.Vector3(0.10, 0.95, 0.35));
    const lineLift = uniform(new THREE.Vector3(1.00, 0.72, 0.10));
    const lineBrake = uniform(new THREE.Vector3(1.00, 0.12, 0.10));
    const lineOpacity = uniform(1.0);   // 0.65 subtle … 1 as shipped … 1.35 solid
    const lineMat = trackFx(fxMaterial({ offset: true, doubleSided: true, key: "tlx-fx-line" }));
    // Chevrons every PERIOD m pointing the way the lap runs (GLX LINE_FS
    // PERIOD / SWEEP / THICK): pattern space is (along, across), so no
    // derivatives — WebKit-safe.
    // RGB and opacity use the same per-fragment chevron coverage. Share one shader temporary.
    const lineAlpha = Fn(() => {
      const across = float(attribute("lineAcross", "float")).toVar();   // anchor
      const zone = float(attribute("lineZone", "float")).toVar();       // anchor
      const along = float(attribute("lineAlong", "float")).toVar();     // anchor
      const PERIOD = float(5.0), SWEEP = float(1.6), THICK = float(1.1);
      const tip = PERIOD.mul(0.6).sub(SWEEP.mul(abs(across)));
      const rel = along.sub(tip);
      const d0 = rel.sub(PERIOD.mul(floor(rel.div(PERIOD))));            // mod, positive
      const d = min(d0, PERIOD.sub(d0));
      const arrow = smoothstep(THICK.mul(0.5).sub(0.18), THICK.mul(0.5), d).oneMinus();
      const rim = smoothstep(float(0.85), float(1.0), abs(across)).oneMinus();
      const z = mix(float(1.0), smoothstep(float(0.05), float(0.75), zone), lineCorners);
      return arrow.mul(rim).mul(z);
    })().toVar();
    lineMat.colorNode = Fn(() => {
      const spd = float(attribute("lineSpeed", "float")).toVar();       // anchor
      const over = lineSpeed.div(max(spd, float(1.0)));
      // on pace → lift → brake, the palette's colours as uniforms — the same
      // maths as GLX LINE_FS and WGSL LINE (the table and why it has a
      // colour-blind entry live in driving-line.js PALETTES).
      const col = mix(mix(lineOnPace, lineLift, smoothstep(float(0.98), float(1.06), over)), lineBrake, smoothstep(float(1.06), float(1.16), over));
      return col.mul(lineStr).mul(lineAlpha).mul(lineOpacity);
    })();
    // FOG (GLX LINE_VS, WGX LINE: the same maths): the road's exp² fog with its height falloff fades the COVERAGE, so
    // the fogged road under the ribbon shows through in its own fog colour. Density 0 keeps 1.0, the picture unchanged.
    // A vertex varying, as the particles: the strip's vertices sit a few metres apart.
    const lineDist = length(cameraPosition.sub(vec3(positionGeometry))), lineUp = positionGeometry.y.sub(cameraPosition.y);
    const lineFd = lineDist.mul(U.fogDensity).mul(exp(max(lineUp, 0.0).mul(U.fogHeight).negate()));
    // The road's GROUND MIST at its mean patch (0.14, no noise read). In fog weather it hides more of the near road than
    // the distance fog does. Zero within 8 m, so the line by the car keeps its strength.
    const mistHeavy = smoothstep(float(1.1), float(1.5), U.groundMist);
    const mistBand = exp(max(lineUp.add(5.0), 0.0).mul(float(0.09).div(max(U.mistHeight, 0.05))).negate());
    const lineMist = U.groundMist.mul(mistBand).mul(mistHeavy.mul(0.473).add(0.14)).mul(min(max(lineDist.sub(8.0).div(45.0), 0.0), 1.0));
    const lineClear = varying(exp(lineFd.mul(lineFd).negate()).mul(min(max(lineMist, 0.0), mistHeavy.mul(0.2).add(0.45)).oneMinus()));
    // min(), not a bare multiply: SOLID takes the 0.85 base past 1 and a source
    // alpha over 1 over-blends (GLX LINE_FS, WGX LINE carry the same clamp).
    lineMat.opacityNode = Fn(() => min(lineAlpha.mul(0.85).mul(lineOpacity), float(1.0)).mul(lineClear))();

    // Billboard corner expansion (GLOW_VS / PARTICLE_VS, identical math). The
    // particles use per-vertex position centres; glow supplies fxCenter from
    // its instance stream while position defines the six-vertex quad. Corner
    // is -1..1 (the GLX y*2-1 remap is pre-baked). cameraPosition follows frame.eye.
    function billboardPosition(sizeNode, centerNode = positionGeometry) {
      return Fn(() => {
        const ctr = vec3(centerNode).toVar();                   // anchor
        const c = vec2(attribute("fxCorner", "vec2")).toVar();  // anchor
        const fwd = normalize(cameraPosition.sub(ctr));
        const right = normalize(cross(vec3(0.0, 1.0, 0.0), fwd).add(vec3(1e-4, 0.0, 0.0)));
        const upv = cross(fwd, right);
        return ctr.add(right.mul(c.x).add(upv.mul(c.y)).mul(sizeNode));
      })();
    }

    const glowStr = uniform(0.12);   // uStr — set per drawGlow call (LT.glareStr def)
    // APEX lampGlareHi (#7919 m2, D5 A): a subtle 4-point starburst on the halo, two thin diagonal rays (an X, the
    // broadcast-camera look; no anamorphic horizontal streak) that taper to zero at the quad edge, so the quad is the
    // pixel clamp. Fixed at graph build: without the flag the graph and its cache key are today's.
    const STAR = !!opts.lampGlareHi;
    const glowMat = trackFx(fxMaterial({ additive: true, doubleSided: true, key: STAR ? "tlx-fx-glow+star" : "tlx-fx-glow" }));
    glowMat.positionNode = billboardPosition(attribute("fxRadius", "float"), attribute("fxCenter", "vec3"));
    glowMat.colorNode = Fn(() => {
      const c = vec2(attribute("fxCorner", "vec2")).toVar();    // anchor
      const col = vec3(attribute("fxColor", "vec3")).toVar();   // anchor
      const r2 = dot(c, c);
      const core = exp(r2.mul(-28.0));   // hot centre right at the lens
      const veil = exp(r2.mul(-5.0));    // broad soft glare veil
      let a = core.mul(0.75).add(veil.mul(0.28));
      if (STAR) {
        const u = abs(c.x.add(c.y)).mul(0.7071), v = abs(c.x.sub(c.y)).mul(0.7071);   // the diagonals, 0..1.414
        const ray = (along, across) => exp(across.mul(-36.0)).mul(max(float(1.0).sub(along.mul(0.7071)), 0.0).pow(2.0));
        a = a.add(ray(u, v).add(ray(v, u)).mul(0.22));
      }
      return col.mul(a.mul(glowStr));    // premultiplied for ONE/ONE
    })();
    glowMat.opacityNode = float(1.0);

    // Lit + fogged (GLX PARTICLE_FS parity, 2026-10-01): the alpha group is
    // shaded as a small sphere — hemisphere ambient on the quad's up plus a
    // wrap of the key, floodlit floor 0.18 — and both groups take the lit
    // pass's exp² fog on the eye distance (alpha → fog colour, additive → out).
    function particleMaterial(additive) {
      const m = fxMaterial({ additive, doubleSided: true, key: additive ? "tlx-fx-pt-add" : "tlx-fx-pt" });
      m.positionNode = billboardPosition(attribute("fxSize", "float"));
      const soft = Fn(() => {
        const c = vec2(attribute("fxCorner", "vec2")).toVar();  // anchor
        const fall = max(float(1.0).sub(dot(c, c)), 0.0).toVar();
        // THE CORNERS OUTSIDE THE DISC (1 - pi/4 = 21 % of every particle and
        // rain quad) blend exactly nothing: alpha 0 under SrcAlpha/OneMinus-
        // SrcAlpha keeps dst, col*0 under One/One adds 0, and dst alpha and the
        // ssrTag attachment are Zero/One "keep" either way. Discarding them is
        // bit-identical and skips the 2-attachment HDR blend (TLX perf hunt E7).
        // No depth write on this pass, so early-Z is unaffected.
        if (Discard) Discard(fall.lessThanEqual(0.0));
        fall.mulAssign(fall);            // soft-disc falloff, zero at the rim
        return float(attribute("fxAlpha", "float")).mul(fall);
      })();
      const col = Fn(() => {
        const c = vec3(attribute("fxColor", "vec3")).toVar();
        if (!additive) {
          const up = float(attribute("fxCorner", "vec2").y).mul(0.5).add(0.5);
          const lit = mix(vec3(U.ambGround), vec3(U.ambSky), up).add(vec3(U.sunColor).mul(0.45));
          c.mulAssign(max(lit, vec3(0.18)));
        }
        // Eye distance to the particle centre is constant across the quad, so the whole fog factor is a vertex
        // varying: no exp() per stacked fragment (#15637). GLX vDist and WGX o.dist carry the distance alone.
        const fd = length(cameraPosition.sub(vec3(positionGeometry))).mul(U.fogDensity);
        const fog = varying(float(1.0).sub(exp(fd.mul(fd).negate())));
        return additive ? c.mul(fog.oneMinus()) : mix(c, vec3(U.fogColor), fog);
      })();
      if (additive) {                    // vec4(col*a, 1) into ONE/ONE
        m.colorNode = col.mul(soft);
        m.opacityNode = float(1.0);
      } else {                           // vec4(col, a) classic alpha
        m.colorNode = col;
        m.opacityNode = soft;
      }
      return m;
    }

    // After U: the particle graphs read its frame light and fog.
    const particleMats = [trackFx(particleMaterial(false)), trackFx(particleMaterial(true))];

    // Car decals (DECAL_VS/FS): sun + hemisphere lit so marks sit INTO the
    // paint's shading; uGlow lifts them at night. opts.lit.decalLight (tsl-lit)
    // adds the sun-map shadow and the baked floodlight pools on the lit pass's
    // own uniforms; no lit factory = sun + ambient only, as before. Frame uniforms are fx-local
    // (keyMul-scaled sun + ambientMul-scaled ambient, as glx.js) so the pass
    // keeps working without the lit factory. One material per (texture, glow)
    // pair, cached: ~2 textures/car x 2 glow states.
    const decalCache = new Map();      // "texture.id|glow" -> material (insertion order = the eviction order)
    // The per-draw lookup: texture -> glow -> material, so a hit builds no key
    // string (decalMaterialFor runs once per decal draw per frame, #4556).
    // Kept in step with decalCache by _decalDrop / the set below.
    const decalByTex = new Map();
    function _decalDrop(k, v) {
      decalCache.delete(k);
      const t = v && v.map, g = t && decalByTex.get(t);
      if (g) { g.delete(v.tlxGlow); if (!g.size) decalByTex.delete(t); }
    }
    // A 22-car race uses 23-24 texture|glow keys; photo mode's extra atlases evicted and re-minted at 24 (#7459 C2).
    // A material per key holds no texture memory of its own.
    const DECAL_CACHE_CAP = 64;
    // ONE GRAPH, THE GLOW A PER-MATERIAL UNIFORM (A·W14). The graph used to close
    // over `glow` as a JS constant, one graph and one program per value, so a
    // night race (car tails 0.35, floodlit signs 0.5, lamps 1.6) built three
    // decal pipelines no day race had, two of them synchronously at their first
    // draw on WebGPU. Each material now carries its own tlxGlow, read through
    // materialReference into the object uniform block (one more property read per
    // decal draw, beside the `map` one it already pays): one program for
    // every glow, and no value can leak from one material onto another (the
    // garage 0.62 onto the night car's 0.35 was the bucket-by-truthiness bug).
    let _decalGraph = null;
    const DECAL_ALPHA_TEST = 0.02;     // DECAL_FS: if (t.a < 0.02) discard
    const DL = (opts && opts.lit && opts.lit.decalLight) || null;
    // `t` is the atlas tap, PREMULTIPLIED (tlx.js createTexture premultiplyAlpha,
    // ONE / ONE_MINUS_SRC_ALPHA below): t.rgb x light stays premultiplied.
    function decalShade(t, glow) {
      const N = normalize(vec3(normalWorld).toVar()).toVar();
      const wp = vec3(positionWorld).toVar();
      // A texel the alpha test (DECAL_ALPHA_TEST, `alpha <= test` discards) drops pays the map tap and nothing
      // more: 4 shadow + 2 bake taps and the lighting sit in the branch (#15637). The map tap stays OUTSIDE it
      // (implicit derivatives). Inside, the bake taps are explicit-LOD and the shadow compares were already behind
      // decalShadow's own per-pixel gates (tsl-lit), so the branch adds no new kind of non-uniform tap.
      const rgb = vec3(0.0).toVar();
      If(t.a.greaterThan(DECAL_ALPHA_TEST), () => {
        const ndl = max(dot(N, U.sunDir), 0.0);
        const sh = DL && DL.shadow ? DL.shadow(wp, N) : float(1.0);
        const pool = DL && DL.pool ? DL.pool(wp, N) : vec3(0.0);
        const amb = mix(vec3(U.ambGround), vec3(U.ambSky), N.y.mul(0.5).add(0.5));
        rgb.assign(t.rgb.mul(amb.add(vec3(U.sunColor).mul(ndl.mul(sh))).add(pool)).add(t.rgb.mul(glow)));
      });
      return vec4(rgb, t.a);
    }
    function sharedDecal() {
      return _decalGraph || (_decalGraph = Fn(() =>
        decalShade(materialReference("map", "texture").toVar(), materialReference("tlxGlow", "float")))());
    }
    // THE RIVALS' DECAL SHEET (#16428): every rival atlas is one layer of one array texture, and every rival's decal
    // mesh is copied into one geometry, so the field's numbers and sponsors are ONE draw, on WebGPU and WebGL2 alike.
    // A vertex carries its SLOT; the slot's matrix places it. Row 3 of an affine matrix is spare, so it carries the
    // slot's glow (column 1), winding sign (2) and texture layer (3). A slot not drawn this pass is a zero matrix:
    // its triangles are a point. No CPU copy of the pixels: a canvas uploads through one staging texture (the same
    // browser premultiply and flip as a plain atlas) and is copied into its layer on the GPU. three rebuilds every
    // layer's mips per copy, so the copies of a batch skip them and finish() re-copies the last layer with them on.
    // The returned object is tlx.js's instanced-run record (imesh, instances, rec). Decals write no depth and sit on
    // opaque bodies, so which car's comes first changes no pixel. 22 layers: a 22-car field's rivals and one spare;
    // a 24-car grid's last rival keeps its own texture.
    function decalSheet(renderer, layers = 22) {
      const SLOTS = 48;                       // two fields: the same car drawn twice in a pass takes two slots
      const mats = [], slotGeo = [], slotLayer = [], slotOn = [];
      for (let i = 0; i < SLOTS; i++) { mats.push(new THREE.Matrix4()); mats[i].elements.fill(0); }
      const uM = uniformArray(mats, "mat4");
      if (!(opts && opts.sharedUniforms === false)) uM.setGroup(renderGroup);
      const stat = { uploads: 0, rebuilds: 0, live: 0, layers };
      let arr = null, W = 0, H = 0, free = [], stage = null, last = -1, n = 0, map = null, mat = null;
      let vCap = 8192, iCap = 12288, vEnd = 0, iEnd = 0;
      const mesh = new THREE.Mesh(new THREE.BufferGeometry(), undefined);
      mesh.matrixAutoUpdate = false; mesh.matrixWorldAutoUpdate = false; mesh.frustumCulled = false; mesh.visible = false;
      mesh.matrixWorld.makeScale(-1, 1, 1);   // the car basis is a reflection (game.js MAT_REFLECT_X): R here, R x W per slot

      // Every attribute is there before the first rival: the race-entry warm compiles the program the race draws.
      function buffers() {
        const g = new THREE.BufferGeometry(), old = mesh.geometry;
        for (const [k, size] of [["position", 3], ["normal", 3], ["uv", 2], ["slot", 1]]) g.setAttribute(k, new THREE.BufferAttribute(new Float32Array(vCap * size), size));
        g.setIndex(new THREE.BufferAttribute(vCap > 65535 ? new Uint32Array(iCap) : new Uint16Array(iCap), 1));
        g.setDrawRange(0, 0); mesh.geometry = g; old.dispose();
      }
      function alloc(w, h) {
        if (arr) { arr.dispose(); if (stage) { stage.dispose(); stage = null; } }
        W = w; H = h; last = -1; free = [];
        for (let i = layers - 1; i >= 0; i--) free.push(i);
        arr = new THREE.DataArrayTexture(new Uint8Array(w * h * 4 * layers), w, h, layers);
        arr.minFilter = THREE.LinearMipmapLinearFilter; arr.magFilter = THREE.LinearFilter;
        arr.generateMipmaps = true; arr.anisotropy = 4; arr.colorSpace = THREE.NoColorSpace;   // as createTexture's
        arr.onUpdate = (t) => { t.onUpdate = null; t.image = { data: null, width: w, height: h, depth: layers }; };
        arr.needsUpdate = true;
        renderer.initTexture(arr);
        if (map) map.value = arr;
        else {
          buffers();
          map = texture(arr, uv());
          mat = trackFx(fxMaterial({ doubleSided: true, key: "tlx-fx-decal-sheet" }));
          mat.blendSrc = THREE.OneFactor; mat.alphaTest = DECAL_ALPHA_TEST;
          const M = uM.element(int(attribute("slot", "float")));
          const layer = varying(M.element(3).w), glow = varying(M.element(1).w);
          const setup = mat.setupPosition;
          mat.setupPosition = function (builder) {
            Fn(() => {
              const m = M.toVar();
              positionLocal.assign(m.mul(vec4(positionLocal, 1.0)).xyz);
              normalLocal.assign(transformNormal(normalLocal, m).mul(m.element(2).w));
            }, "void")();
            return setup.call(this, builder);
          };
          const out = Fn(() => decalShade(map.depth(int(layer.add(0.5))).toVar(), glow))();
          mat.colorNode = out.rgb; mat.opacityNode = out.a;
          mesh.material = mat;
        }
      }
      function copy(layer) { renderer.copyTextureToTexture(stage, arr, null, new THREE.Vector3(0, 0, layer)); }
      // A canvas -> a handle on its layer, or null: no room, or another size while layers are live (the caller keeps its own texture).
      function take(src) {
        if (!src || typeof src.getContext !== "function" || !(src.width > 0 && src.height > 0)) return null;
        if (!arr || src.width !== W || src.height !== H) { if (stat.live) return null; alloc(src.width, src.height); }
        if (!free.length) return null;
        if (!stage) {
          stage = Object.assign(new THREE.Texture(src), { flipY: true, premultiplyAlpha: true, colorSpace: THREE.NoColorSpace,
            generateMipmaps: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
        } else stage.image = src;
        stage.needsUpdate = true;
        arr.mipmapsAutoUpdate = false;
        const layer = free[free.length - 1];
        copy(layer);
        free.pop(); last = layer; stat.uploads++; stat.live++;
        return { __tlx: true, tex: null, layer };
      }
      function finish() {
        if (last < 0) return;
        arr.mipmapsAutoUpdate = true;
        copy(last);
        stage.dispose(); stage = null; last = -1;
      }
      function drop(layer) {
        if (layer === last) finish();   // the batch's mips go with its last layer
        free.push(layer); stat.live--;
        for (let s = 0; s < n; s++) if (slotLayer[s] === layer) { slotGeo[s] = null; mats[s].elements.fill(0); }
      }
      function dropGeo(geo) {
        for (let s = 0; s < n; s++) if (slotGeo[s] === geo) { slotGeo[s] = null; mats[s].elements.fill(0); }
      }
      function write(s) {
        const src = slotGeo[s], g = mesh.geometry, a = src.attributes, ix = src.index.array, vn = a.position.count;
        for (const k of ["position", "normal", "uv"]) { g.attributes[k].array.set(a[k].array, vEnd * a[k].itemSize); g.attributes[k].needsUpdate = true; }
        g.attributes.slot.array.fill(s, vEnd, vEnd + vn); g.attributes.slot.needsUpdate = true;
        for (let i = 0; i < ix.length; i++) g.index.array[iEnd + i] = ix[i] + vEnd;
        g.index.needsUpdate = true;
        vEnd += vn; iEnd += ix.length;
        g.setDrawRange(0, iEnd);
      }
      // A new slot appends; a reused one, or one past the buffers, packs every live slot again.
      function place(s, fresh) {
        const geo = slotGeo[s];
        if (fresh && vEnd + geo.attributes.position.count <= vCap && iEnd + geo.index.count <= iCap) { write(s); return; }
        let v = 0, i = 0;
        for (let k = 0; k < n; k++) if (slotGeo[k]) { v += slotGeo[k].attributes.position.count; i += slotGeo[k].index.count; }
        if (v > vCap || i > iCap) {
          vCap = Math.max(vCap * 2, v); iCap = Math.max(iCap * 2, i);
          buffers();
        }
        vEnd = iEnd = 0; stat.rebuilds++;
        for (let k = 0; k < n; k++) if (slotGeo[k]) write(k);
      }
      function begin() {
        finish();
        for (let s = 0; s < n; s++) { slotOn[s] = false; mats[s].elements.fill(0); }
      }
      // false only past SLOTS draws in one pass.
      function put(geo, w, layer, glow) {
        let s = 0, spare = -1;
        for (; s < n; s++) {
          if (slotOn[s]) continue;
          if (slotGeo[s] === geo && slotLayer[s] === layer) break;
          if (spare < 0 && !slotGeo[s]) spare = s;
        }
        if (s === n) {
          const fresh = spare < 0 && n < SLOTS;
          if (fresh) s = n++;
          else { if (spare < 0) for (spare = 0; spare < n && slotOn[spare]; spare++); if (spare === n) return false; s = spare; }
          slotGeo[s] = geo; slotLayer[s] = layer;
          place(s, fresh);
        }
        slotOn[s] = true;
        const e = mats[s].elements;
        for (let k = 0; k < 16; k++) e[k] = w[k];
        e[0] = -w[0]; e[4] = -w[4]; e[8] = -w[8]; e[12] = -w[12];
        const det = w[0] * (w[5] * w[10] - w[6] * w[9]) - w[4] * (w[1] * w[10] - w[2] * w[9]) + w[8] * (w[1] * w[6] - w[2] * w[5]);
        e[3] = 0; e[7] = glow; e[11] = det < 0 ? 1 : -1; e[15] = layer;
        return true;
      }
      // ready(): the race-entry warm asks it once the field's atlases are in, so their mips are built then.
      return { __tlx: true, imesh: mesh, instances: 1, rec: -1, stat, take, drop, dropGeo, begin, put,
        full: () => !!arr && !free.length, ready() { finish(); return !!mat; } };
    }
    // ONE WINDING FOR EVERY PLAIN DECAL (#16428). three keys a pipeline on the sign of the matrix's determinant, double
    // sided or not, so the pit signs (an identity matrix) and the player's numbers (the mirrored car basis) each built
    // one of the same program. A right-handed decal draws its mirror image instead: x negated here and in its matrix
    // (decalFacing's sx), triangles turned round, so position, normal and facing in the world are the source's.
    function decalMirror(geo) {
      const g = new THREE.BufferGeometry(), ix = geo.index.array.slice();
      for (const k of ["position", "normal", "uv"]) {
        const a = geo.attributes[k].array.slice();
        if (k !== "uv") for (let i = 0; i < a.length; i += 3) a[i] = -a[i];
        g.setAttribute(k, new THREE.BufferAttribute(a, geo.attributes[k].itemSize));
      }
      for (let i = 0; i < ix.length; i += 3) { const t = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t; }
      g.setIndex(new THREE.BufferAttribute(ix, 1));
      if (geo.index.__apexUint16Index) g.index.__apexUint16Index = true;
      g.__tlxScope = geo.__tlxScope;   // the census counts it where its source lives
      return g;
    }
    // CarDraw.primeRace draws at a zero matrix, which three winds as right-handed: a pipeline no race draw uses. It gets a
    // point with the cars' sign instead.
    const DECAL_POINT = new Float32Array([-1e-12, 0, 0, 0, 0, 1e-12, 0, 0, 0, 0, 1e-12, 0, 0, 0, 0, 1]);
    const decalDet = (w) => w[0] * (w[5] * w[10] - w[6] * w[9]) - w[4] * (w[1] * w[10] - w[2] * w[9]) + w[8] * (w[1] * w[6] - w[2] * w[5]);
    // What tlx.js drawDecal draws for (geo, w): { geo, sx }, sx the scale of w's first column, 0 for a zero matrix. The
    // mirror image is made at the first draw and freed with its source; own / free are tlx.js's registry and release.
    const _facing = { geo: null, sx: 1 };
    function decalFacing(geo, w, own, free) {
      const det = decalDet(w);
      _facing.geo = geo; _facing.sx = det < 0 ? 1 : 0;
      if (!(det > 0)) return _facing;
      let g = geo.__tlxMirror;
      if (!g) {
        g = geo.__tlxMirror = own(decalMirror(geo), "tex");
        const drop = () => { geo.removeEventListener("dispose", drop); geo.__tlxMirror = null; free(g); };
        geo.addEventListener("dispose", drop);
      }
      g.__tlxPin = geo.__tlxPin;
      _facing.geo = g; _facing.sx = -1;
      return _facing;
    }
    let _decalFrame = 0;
    const _evicted = [];   // evicted decal materials; tlx present() flushes after paint
    function flushEvicted() {
      for (let i = 0; i < _evicted.length; i++) {
        // An LRU victim may have been drawn this frame: it leaves the setSsrMrt registry only now,
        // after the frame's last pass, so no pass sees it with a stale mrtNode (#11344).
        const fi = _fxMats.indexOf(_evicted[i]);
        if (fi >= 0) _fxMats.splice(fi, 1);
        TLXUtil.safeDispose(_evicted[i]);   // already disposed
      }
      _evicted.length = 0;
    }
    // tlx.js freeTexture: retire every decal material bound to a freed
    // texture. Same deferred dispose as the LRU eviction below (the material
    // may still sit in this frame's drawList); returns how many were dropped.
    function releaseTexture(tex) {
      let n = 0;
      if (!tex) return n;
      for (const [k, v] of decalCache) {
        if (!v || v.map !== tex) continue;
        _decalDrop(k, v);
        _evicted.push(v);
        const fi = _fxMats.indexOf(v);
        if (fi >= 0) _fxMats.splice(fi, 1);
        n++;
      }
      if (_glassMat && _glassMat.__tlxTex === tex) { _evicted.push(_glassMat); _glassMat = null; n++; }   // the mirror target (#4219)
      return n;
    }
    function decalMaterialFor(tex, glow) {
      const byGlow = decalByTex.get(tex);
      let m = byGlow && byGlow.get(glow);
      if (!m) {
        const key = tex.id + "|" + glow;
        if (decalCache.size >= DECAL_CACHE_CAP) {
          // Same eviction as tlx.js materialFor: dispose is DEFERRED to
          // present() (tlx.js calls flushEvicted after paint) — drawList
          // still holds this material until then, and the vendored #33952
          // backport (vendor PATCHES.md) makes the dispose itself leak-free.
          // The texture itself is game-owned either way.
          // Victim: the oldest entry not drawn this frame; when all CAP were
          // drawn this frame, the oldest anyway (its dispose is deferred past
          // this frame's paint), so the cache never grows past the cap (#11344).
          let vk = null, vv = null;
          for (const [k, v] of decalCache) {
            if (vk === null) { vk = k; vv = v; }
            if (v && v.__tlxFrame === _decalFrame) continue;
            vk = k; vv = v;
            break;
          }
          if (vk !== null) {
            _decalDrop(vk, vv);
            // Drop it from the per-frame setSsrMrt registry too, or every
            // evicted decal material stays pinned (and walked) forever: the
            // same leak tlx.js's lit.releaseMaterial closed. A victim drawn
            // this frame keeps its slot until flushEvicted (after the last pass).
            if (vv) {
              _evicted.push(vv);
              const fi = vv.__tlxFrame === _decalFrame ? -1 : _fxMats.indexOf(vv);
              if (fi >= 0) _fxMats.splice(fi, 1);
            }
          }
        }
        m = fxMaterial({ doubleSided: true, key: "tlx-fx-decal" });   // GLX: cull off, depth write off
        m.blendSrc = THREE.OneFactor;            // premultiplied atlas (GLX drawDecal ONE / ONE_MINUS_SRC_ALPHA)
        m.alphaTest = DECAL_ALPHA_TEST;
        m.map = tex;
        m.tlxGlow = glow;                        // the graph's per-material uniform (sharedDecal): one-level, the cheapest reference walk
        const packed = sharedDecal();
        m.colorNode = packed.rgb;
        m.opacityNode = packed.a;
        trackFx(m);
        decalCache.set(key, m);
        let g = decalByTex.get(tex);
        if (!g) decalByTex.set(tex, g = new Map());
        g.set(glow, m);
      }
      if (m) m.__tlxFrame = _decalFrame;
      return m;
    }

    // THE COCKPIT'S LIVE MIRROR GLASS (GLX MIRROR_GLASS_FS; tlx.js
    // drawMirrorGlass): the mirror target on the housings' glass, in the MAIN
    // scene pass. Unlit and OPAQUE — not an fxMaterial: it writes depth and,
    // with no mrtNode of its own, takes the scene MRT's ssrTag 1 ("not car
    // paint"); its alpha is 1. Sampled at (u, 1 - v): the mesh's v = 0 is the
    // image BOTTOM (gfx.js drawMirrorGlass, GLX's convention), but three's
    // TextureNode puts a render target's uv.y = 0 at its TOP on BOTH paths —
    // the GLSL builder's isFlipY() flips the sample (setupUV,
    // isRenderTargetTexture), WebGPU stores row 0 on top — the same space
    // tsl-post's mirrorSample reads with a top-left screenCoordinate. Sampled
    // as given, both glasses showed the rear view upside down (2026-10-13).
    // One material per target texture — mirRT.texture survives setSize.
    let _glassMat = null;
    function mirrorGlassMaterial(tex) {
      if (_glassMat && _glassMat.__tlxTex === tex) return _glassMat;
      if (_glassMat) _evicted.push(_glassMat);   // still in this frame's drawList: present() disposes
      const m = new THREE.MeshBasicNodeMaterial();
      m.side = THREE.DoubleSide;
      m.transparent = false;
      m.depthWrite = true;
      m.depthTest = true;
      m.fog = false;
      m.lights = false;
      const st = uv();
      m.colorNode = texture(tex, vec2(st.x, st.y.oneMinus())).rgb;
      m.opacityNode = float(1.0);
      m.customProgramCacheKey = () => "tlx-fx-mirror-glass";
      m.__tlxTex = tex;
      return (_glassMat = m);
    }

    /** begin(frame) -> decal-pass uniforms (js/render/glx/glx.js semantics: the
     * AMBIENT and KEY LIGHT sliders re-light the sponsor marks too). */
    function updateFrame(frame) {
      _decalFrame++;   // new frame: last frame's decal mats are evictable again
      const T = (frame && frame.tune) || null;
      const kM = _kn(T, "keyMul", 1), aM = _kn(T, "ambientMul", 1);
      const d = frame.sunDir;
      if (d) U.sunDir.value.set(d[0], d[1], d[2]);
      const s = frame.sunColor;
      if (s) U.sunColor.value.set(s[0] * kM, s[1] * kM, s[2] * kM);
      const as = frame.ambientSky || _AMB_SKY;
      const ag = frame.ambientGround || _AMB_GROUND;
      U.ambSky.value.set(as[0] * aM, as[1] * aM, as[2] * aM);
      U.ambGround.value.set(ag[0] * aM, ag[1] * aM, ag[2] * aM);
      const fc = frame.fogColor;
      if (fc) U.fogColor.value.set(fc[0], fc[1], fc[2]);
      U.fogDensity.value = (frame.fogDensity != null ? frame.fogDensity : 0) * _kn(T, "fogDensityMul", 1);
      U.fogHeight.value = _kn(T, "fogHeight", frame.fogHeight != null ? frame.fogHeight : 0);
      U.groundMist.value = (frame.groundMist || 0) * _kn(T, "mistDensity", 1);
      U.mistHeight.value = _kn(T, "mistHeight", 0.3);
    }

    return { shadowMat, markMat, skidMat, glowMat, glowStr, lineMat, lineSpeed, lineCorners, lineStr, lineOnPace, lineLift, lineBrake, lineOpacity,
             particleMats, setSsrMrt, decalMaterialFor, releaseTexture, decalSheet, decalFacing, DECAL_POINT, mirrorGlassMaterial, updateFrame, flushEvicted };
  }

  window.TLXShaders = Object.assign(window.TLXShaders || {}, { fx });
})();
