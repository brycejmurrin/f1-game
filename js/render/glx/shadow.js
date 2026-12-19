/* Apex 26 — GLX shadow subsystem (split out of js/render/glx/glx.js). Owns the static sun shadow map, the per-frame dynamic CAR map, the nearest-floodlight spot map, … */
"use strict";

const GLXShadow = (function () {

  // Depth-only pass for shadow map — renders world position into depth buffer.
  // Sun/lamp shadow depth pass. Mirrors LIT_VS's instancing gate so instanced
  // scenery CASTS shadows: without it an instanced prop would light correctly and
  // then drop no shadow, which reads as a floating object rather than a bug.
  // Locations 5-8 are the same four instance-matrix columns LIT_VS declares, and
  // uInstanced defaults to 0 so every existing caller is byte-identical.
  const DEPTH_VS = `#version 300 es
layout(location=0) in vec3 aPos;
layout(location=5) in vec4 aInst0;
layout(location=6) in vec4 aInst1;
layout(location=7) in vec4 aInst2;
layout(location=8) in vec4 aInst3;
uniform float uInstanced;
uniform mat4 uModel;
uniform mat4 uLightVP;
void main() {
  mat4 M = uInstanced > 0.5 ? mat4(aInst0, aInst1, aInst2, aInst3) : uModel;
  gl_Position = uLightVP * M * vec4(aPos, 1.0);
}`;

  function init(core) {
    const gl = core.gl;
    const { useProg, bindVAO, setBlend, setDepthMask, setCull, link, locs, beginLinks, resolveLinks } = core;
    const { DEPTH_FS, POST_VS, BLOCKER_FS } = GLXShaders;
    // Keyed on the DEVICE (IS_MOBILE), not the memory tier: GRAPHICS: HIGH on a
    // phone must not 4x the snap-cache redraw cost (terrain+road+whole city into
    // the map roughly every 10 m of travel) - that redraw frame was the periodic
    // HIGH-tier stall. 1024² also saves 12 MB on every phone.
    const SHADOW_SIZE = core.IS_MOBILE ? 1024 : 2048;
    const CAR_SHADOW_SIZE = 1024;                         // dynamic car-only shadow map (desktop tier)
    const LAMP_SHADOW_SIZE = 512;                         // nearest-floodlight spot map (desktop tier)
    const BLOCKER_SIZE = 512;                             // PCSS blocker target: texture AND its pass viewport
    const _INV_COLOR = [gl.COLOR_ATTACHMENT0];             // hoisted: shadowEnd's blocker-pass DontCare
    const _canInvalidate = typeof gl.invalidateFramebuffer === "function";

    let depthProg = null;
    let shadowMapFBO = null;
    let carShadowFBO = null;
    let lampShadowFBO = null;
    let blockerProg = null, blockerU = null, blockerFBO = null, blockerSampler = null;

    const S = {
      SIZE: SHADOW_SIZE,
      enabled: false,          // was shadowEnabled
      mapTex: null,            // was shadowMapTex
      lightVP: new Float32Array(16),   // was shadowLightVP
      pcssEnabled: false,
      blockerTex: null,
      depthU: null,
      // True only between a shadow/carShadow/lampShadow Begin that actually bound
      // its depth FBO + program and the matching End. castShadow/castShadowChunked
      // gate on THIS, not enabled: on the mobile tier the car/lamp maps are
      // never created, so their Begins no-op — but game.js still issues the caster
      // draws, which would otherwise run under whatever program/framebuffer was
      // left bound (per-draw GL errors + stray fills every frame). Mirrors WGX, whose casts no-op when no pass
      // is open.
      depthPassOn: false,      // was _depthPassOn
      castCullVP: null,        // was _castCullVP
      carEnabled: false, carTex: null, carLightVP: new Float32Array(16),
      carBoxScale: 1,          // cBox / default-42m — see carShadowBegin
      carArmed: false,         // set by carShadowBegin OR shadowKeep, cleared each present()
      carArms: 0,              // lifetime carShadowBegin count (debug introspection)
      lampEnabled: false, lampTex: null, lampLightVP: new Float32Array(16),
      lampArmed: false,        // set by lampShadowBegin OR shadowKeep, cleared each present()
      lampIdx: -1,             // frame.lights record index of the mapped lamp
      lampArms: 0,             // lifetime lampShadowBegin count (debug introspection)
      shadowBegin, castShadow, castShadowInstanced, shadowEnd,
      carShadowBegin, carShadowEnd,
      lampShadowBegin, lampShadowEnd,
      carShadowKeep, lampShadowKeep,
    };

    // KEEP: "the pass did not run this frame, and the map is still good."
    //
    // present() clears carArmed/lampArmed every frame, and that is the right
    // contract for the case it was written for: when game.js STOPS running a
    // pass (night, knob off, menu, tier shed) the stale map must not keep
    // shadowing. But game.js also skips these passes for CADENCE — the car pass
    // halves at low speed, the lamp pass is snap-cached to a 12 m eye cell — and
    // from in here the two are indistinguishable. Result: the lamp shadow was
    // visible for exactly ONE frame per cell and the car's strobed at 30 Hz
    // while parked. Only the producer knows which kind of skip it is, so it now
    // says, and a genuine stop still disarms by simply not calling.
    //
    // arms > 0 is load-bearing, not a nicety: GLX never primes these maps (TLX
    // does), so a depth texture that has never been written reads 0 under a
    // LEQUAL compare — fully shadowed. Arming before the first real pass would
    // paint black under the lamp and under the car.
    //
    // Sets the flag and NOTHING else. It deliberately does not re-issue a
    // *ShadowBegin: that clears DEPTH_BUFFER_BIT, which would wipe the cached
    // map and leave a fully UNSHADOWED pool — strictly worse than the missing
    // shadow this exists to fix. And `arms` is not incremented: it counts real
    // rasterisations, and a keep is the absence of one, which is exactly what
    // lets the guard above tell a keep from a redraw. (Both notes are another
    // session's, from a parallel `shadowKeep(kind)` that reached the same
    // conclusion in this file; the union keeps this pair because they are the
    // ones wired through the façade, WGX, TLX and the producer.)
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

    // Depth-compare shadow map + FBO. Sun, car and lamp share this; only the size differs.
    function makeDepthTarget(size) {
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, size, size, 0,
        gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
      const fbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, tex, 0);
      const complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); /* glx-default-fb: reset only */
      return { tex, fbo, complete };
    }
    // PCSS blocker map: R32F colour target (NEAREST). The lit pass reads it that way.
    function makeBlockerTarget() {
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      // R32F (renderable under EXT_color_buffer_float, like the R16F it
      // replaces; NEAREST-only, which is how the lit pass reads it).
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, BLOCKER_SIZE, BLOCKER_SIZE, 0, gl.RED, gl.FLOAT, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const fbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      const complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); /* glx-default-fb: reset only */
      return { tex, fbo, complete };
    }

    // A driver that rejects the FBO combination left the tex + FBO allocated
    // for the context's life with the enable flag false (#9038). Car, lamp and
    // blocker maps are only bound while enabled (post.js falls back to the sun
    // map for a null lampTex), so an incomplete one is freed and nulled.
    function keepComplete(t) {
      if (t.complete) return t;
      try { gl.deleteFramebuffer(t.fbo); gl.deleteTexture(t.tex); } catch (_) { /* context lost */ }
      return { tex: null, fbo: null, complete: false };
    }

    function setup() {
      // One parallel batch (glx.js beginLinks): linked serially, each read its
      // LINK_STATUS at once and stalled boot for a full compile (#13706). The
      // PCSS blocker program is desktop only; it is released below when its
      // target cannot be used.
      if (beginLinks) beginLinks();
      depthProg = link(DEPTH_VS, DEPTH_FS);
      let blk = core.IS_MOBILE ? null : link(POST_VS, BLOCKER_FS);
      const bad = resolveLinks ? resolveLinks() : null;
      if (bad && bad.has(depthProg)) depthProg = null;
      if (bad && bad.has(blk)) blk = null;
      if (!depthProg) { if (blk) gl.deleteProgram(blk); return false; }
      S.depthU = locs(depthProg, ["uModel", "uInstanced", "uLightVP"]);

      const sun = makeDepthTarget(SHADOW_SIZE);
      S.mapTex = sun.tex;
      const ok = sun.complete;
      // An incomplete FBO is never drawn into again, so free it (#9038). The sun
      // TEXTURE stays even then: post.js's god-ray pass binds S.mapTex as the
      // type-compatible sampler2DShadow stand-in whether or not shadows are on.
      if (ok) shadowMapFBO = sun.fbo;
      else { try { gl.deleteFramebuffer(sun.fbo); } catch (_) { /* context lost */ } }

      // ── Dynamic CAR shadow map: cars are NOT in the cached static map above (it
      // only re-renders on a snap-cell change, so a moving car would leave a stale
      // smear). This small map holds ONLY the car meshes and re-renders every
      // frame (~22 tiny body meshes — trivial), giving real sun-projected car
      // shadows with correct direction/length and car-on-car shadowing; the blob
      // decal stays as the contact-AO term. Desktop only: the mobile tier keeps
      // blob-only (memory + fill cost), and WGX has no car pass yet (game.js
      // guards on gfx.carShadowBegin).
      S.carEnabled = false;
      if (ok && !core.IS_MOBILE) {   // true desktop only - a per-frame pass is the HIGH-tier lag, not a memory cap
        const car = keepComplete(makeDepthTarget(CAR_SHADOW_SIZE));
        S.carTex = car.tex;
        carShadowFBO = car.fbo;
        S.carEnabled = car.complete;
      }

      S.lampEnabled = false;
      if (ok && !core.IS_MOBILE) {   // true desktop only - a per-frame pass is the HIGH-tier lag, not a memory cap
        const lamp = keepComplete(makeDepthTarget(LAMP_SHADOW_SIZE));
        S.lampTex = lamp.tex;
        lampShadowFBO = lamp.fbo;
        S.lampEnabled = lamp.complete;
      }

      S.pcssEnabled = false;
      // Desktop only, matching carTex and lampTex above. PCSS is a soft-shadow
      // refinement — the penumbra grows with blocker distance — and it costs a
      // 512x512 R32F target (1 MiB) plus a per-frame blocker-search pass. Its
      // two siblings in this same function are already `ok && !core.IS_MOBILE`
      // for exactly that reasoning; this one was just `ok`, so every phone paid
      // for a refinement it cannot afford on a shadow map that is already
      // halved to 1024 on the same tier.
      if (ok && !core.IS_MOBILE) {
        blockerProg = blk; blk = null;
        if (blockerProg) {
          blockerU = locs(blockerProg, ["uDepthTex"]);
          const blocker = keepComplete(makeBlockerTarget());
          S.blockerTex = blocker.tex;
          blockerFBO = blocker.fbo;
          S.pcssEnabled = blocker.complete;
          if (S.pcssEnabled) {
            blockerSampler = gl.createSampler();
            gl.samplerParameteri(blockerSampler, gl.TEXTURE_COMPARE_MODE, gl.NONE);
            gl.samplerParameteri(blockerSampler, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
            gl.samplerParameteri(blockerSampler, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
          }
        }
      }
      if (blk) gl.deleteProgram(blk);   // linked in the batch, but the sun map is incomplete: never drawn
      return ok;
    }

    // Context-loss fail-closed. Shadow passes run BEFORE gfx.begin() (game.js
    // sunPass/lampPass), so they are the first GL traffic after a loss and the
    // ones that used to spam INVALID_OPERATION while begin()/present() already
    // gated on ctxGone. castShadow had the gate; Begin/Instanced/End did not.
    function gone() { return !!(core.ctxGone && core.ctxGone()); }
    function disarmPass() { S.depthPassOn = false; S.castCullVP = null; }

    function shadowBegin(lightVP) {
      if (!S.enabled || gone()) { disarmPass(); return; }
      // Depth must be writable to clear/render the shadow map. This pass runs
      // before begin(), so declare the state explicitly rather than assuming it.
      setDepthMask(true);
      // The SUN pass owns the whole shadow box, so any castCullVP still up is a
      // leftover from the car (±42 m) or lamp (cone) pass and must not survive
      // into it — chunked.js and gfx.shadowCullVP both resolve
      // `castCullVP || lightVP`, so a stale one culls every prop, tree and
      // barrier outside that tiny box straight out of the sun's snap-cached
      // map. carShadowEnd/lampShadowEnd already clear it on the normal path and
      // on their early returns; what they cannot cover is a THROW out of a
      // caster draw between Begin and End, which leaves it latched until the
      // next successful car/lamp pass. Clearing it where the sun pass declares
      // its own frustum makes that ordering-independent, the same defensive
      // reassert drawDecal does for the blend func.
      S.castCullVP = null;
      S.lightVP.set(lightVP);
      gl.bindFramebuffer(gl.FRAMEBUFFER, shadowMapFBO);
      gl.viewport(0, 0, SHADOW_SIZE, SHADOW_SIZE);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      useProg(depthProg);
      gl.uniformMatrix4fv(S.depthU.uLightVP, false, lightVP);
      if (S.depthU.uInstanced) gl.uniform1f(S.depthU.uInstanced, 0);
      setCull(false);  // render back faces to avoid peter-panning
      S.depthPassOn = true;
    }

    function castShadow(mesh, model) {
      if (gone() || !S.depthPassOn || !mesh) return;
      bindVAO(mesh.vao);
      gl.uniformMatrix4fv(S.depthU.uModel, false, model);
      gl.drawElements(gl.TRIANGLES, mesh.count, mesh.indexType, 0);
    }

    // A depth-only VAO per batch over the light-culled pack (hunt 2 G5): DEPTH_VS
    // reads aPos (0) and the instance columns (5-8) only, so the cast binds this
    // instead of re-pointing the lit VAO at shadowIbo and back (~17 GL calls a
    // batch per cast). The lit VAO is never touched by a shadow cast now.
    function _shadowVAO(batch) {
      if (batch._shVao) return batch._shVao;
      if (!batch.vbo || !batch.ib || !batch.shadowIbo) return null;
      const v = gl.createVertexArray();
      if (!v) return null;
      gl.bindVertexArray(v);
      gl.bindBuffer(gl.ARRAY_BUFFER, batch.vbo);
      gl.enableVertexAttribArray(0);   // VertexPack.bindAttribs' position layout
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, batch.trk ? VertexPack.STRIDE_TRK : VertexPack.STRIDE, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, batch.ib);
      gl.bindBuffer(gl.ARRAY_BUFFER, batch.shadowIbo);
      for (let c = 0; c < 4; c++) {
        gl.enableVertexAttribArray(5 + c);
        gl.vertexAttribPointer(5 + c, 4, gl.FLOAT, false, 64, c * 16);
        gl.vertexAttribDivisor(5 + c, 1);
      }
      gl.bindVertexArray(null);
      core.invalidateVAO();   // direct binds: keep glx.js's VAO bind cache honest
      batch._shVao = v;
      return v;
    }

    function castShadowInstanced(batch, count) {
      if (gone() || !S.depthPassOn || !batch || !batch.instances) return;
      const n = count === undefined ? batch.instances : Math.min(count, batch.instances);
      if (n <= 0) return;
      // Full-set cast (default): the lit pass may have camera-repacked ibo to
      // only the visible slice — restore srcMatrices so casters behind the eye
      // that still hit the light frustum are present (TLX/WGX same contract).
      if (count === undefined && batch.srcMatrices && batch.ibo) {
        gl.bindBuffer(gl.ARRAY_BUFFER, batch.ibo);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, batch.srcMatrices);
        batch._cullPlanes = null;
        // The cell-set cache must miss too (WGX does the same): with the buffer
        // back in SOURCE order, a cache hit on an unchanged cell set would draw
        // _cullN instances from the wrong order.
        batch._cellKeyN = -1;
        // The buffer now holds the FULL set in source order — a stale repack
        // count would draw the wrong N props until the next cullInstances.
        // (The lit VAO always points at ibo: shadow casts use _shadowVAO.)
        batch.visible = batch.instances;
      } else if (count !== undefined && batch.shadowIbo && batch._shadowN === n) {
        // Light-culled pack lives on shadowIbo — draw it through the batch's
        // depth VAO and leave the camera ibo / VAO / cell-set cache alone
        // (upload:false contract).
        const sv = _shadowVAO(batch);
        if (sv) {
          bindVAO(sv);
          if (S.depthU.uInstanced) gl.uniform1f(S.depthU.uInstanced, 1);
          gl.drawElementsInstanced(gl.TRIANGLES, batch.count, batch.indexType, 0, n);
          if (S.depthU.uInstanced) gl.uniform1f(S.depthU.uInstanced, 0);
        }
        return;   // no depth VAO (lost context): never fall through to the lit VAO's camera pack
      }
      bindVAO(batch.vao);
      if (S.depthU.uInstanced) gl.uniform1f(S.depthU.uInstanced, 1);
      gl.drawElementsInstanced(gl.TRIANGLES, batch.count, batch.indexType, 0, n);
      if (S.depthU.uInstanced) gl.uniform1f(S.depthU.uInstanced, 0);
    }

    function shadowEnd() {
      S.depthPassOn = false;
      if (!S.enabled || gone()) return;
      setCull(true);
      if (S.pcssEnabled) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, blockerFBO);
        gl.viewport(0, 0, BLOCKER_SIZE, BLOCKER_SIZE);
        // The triangle overwrites every texel of the 512² target: DontCare the
        // old contents so a tiler never LOADs 1 MB to open the pass (#13700;
        // post.js bindOverwrite does the same for every fullscreen pass).
        if (_canInvalidate) gl.invalidateFramebuffer(gl.FRAMEBUFFER, _INV_COLOR);
        useProg(blockerProg);
        // Attribute-less fullscreen triangle: bind the shared empty-ish VAO like
        // every other fullscreen pass (post.js) — whatever VAO the last caster
        // left bound may carry divisor-1 instanced attributes, and a strict
        // driver can reject enabled arrays the program never reads.
        bindVAO(core.skyVAO);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, S.mapTex);
        gl.bindSampler(0, blockerSampler);
        gl.uniform1i(blockerU.uDepthTex, 0);
        gl.disable(gl.DEPTH_TEST); setBlend(false);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.bindSampler(0, null);
        gl.enable(gl.DEPTH_TEST);
      }
      core.post.bindSceneTarget();
    }

    // Dynamic CAR shadow pass — same depth program/caster as shadowBegin, but
    // into the small per-frame car map. Runs before begin() each frame (game.js
    // guards on this method existing, so WGX silently keeps blob-only shadows).
    function carShadowBegin(lightVP, boxScale) {
      if (!S.carEnabled || gone()) { disarmPass(); return; }
      setDepthMask(true);
      S.carLightVP.set(lightVP);
      S.carBoxScale = boxScale || 1;
      gl.bindFramebuffer(gl.FRAMEBUFFER, carShadowFBO);
      gl.viewport(0, 0, CAR_SHADOW_SIZE, CAR_SHADOW_SIZE);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      useProg(depthProg);
      gl.uniformMatrix4fv(S.depthU.uLightVP, false, lightVP);
      if (S.depthU.uInstanced) gl.uniform1f(S.depthU.uInstanced, 0);
      setCull(false);   // back faces too, like the static pass
      // Symmetry with lampShadowBegin below. Only gfx.castShadow is issued in
      // this pass today, and that path ignores castCullVP — but castShadowChunked
      // and gfx.shadowCullVP both resolve `castCullVP || lightVP`, so the moment
      // a chunked or instanced caster joins the car pass it would cull against
      // the SUN's +-80 m ortho while rendering into the +-42 m car map. Set it
      // here rather than leave that landmine armed.
      S.castCullVP = S.carLightVP;
      S.depthPassOn = true;
      S.carArmed = true;
      S.carArms++;
    }

    function carShadowEnd() {
      S.depthPassOn = false;
      S.castCullVP = null;   // before the early return: chunked.js reads castCullVP || lightVP for EVERY caster's frustum
      if (!S.carEnabled || gone()) return;
      setCull(true);
      core.post.bindSceneTarget();
    }

    // Nearest-floodlight spot shadow pass — same depth program as the passes
    // above, into the 512² lamp map from a PERSPECTIVE lamp frustum. `lightIdx`
    // is the lamp's record index in this frame's frame.lights (the lit pass
    // gates its PCF to that loop slot; the godray pass re-maps it to its own
    // nearest-N ordering). game.js guards on this method existing, so WGX
    // silently keeps unshadowed lamp cones.
    function lampShadowBegin(lightVP, lightIdx) {
      if (!S.lampEnabled || gone()) { disarmPass(); return; }
      setDepthMask(true);
      S.lampLightVP.set(lightVP);
      S.lampIdx = lightIdx | 0;
      gl.bindFramebuffer(gl.FRAMEBUFFER, lampShadowFBO);
      gl.viewport(0, 0, LAMP_SHADOW_SIZE, LAMP_SHADOW_SIZE);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      useProg(depthProg);
      gl.uniformMatrix4fv(S.depthU.uLightVP, false, lightVP);
      if (S.depthU.uInstanced) gl.uniform1f(S.depthU.uInstanced, 0);
      setCull(false);   // back faces too, like the static pass
      S.castCullVP = S.lampLightVP;   // chunked casters cull to the lamp cone
      S.depthPassOn = true;
      S.lampArmed = true;
      S.lampArms++;
    }

    function lampShadowEnd() {
      S.depthPassOn = false;
      S.castCullVP = null;   // same — a latched lamp VP would cull the SUN pass against a lamp-sized box
      if (!S.lampEnabled || gone()) return;
      setCull(true);
      core.post.bindSceneTarget();
    }

    S.enabled = setup();
    Log.info("gfx", "GLX shadow init on=" + (S.enabled ? 1 : 0));
    return S;
  }

  // F5 (#3115): car blob-shadow batch — one MARK_BATCH_VS+SHADOW_FS draw; own VAO/VBO.
  // Lives on GLXShadow (one file, one global); glx.js links the program and attach()s.
  const BLOB_CAP = 64;
  const BLOB_XZ = [-0.5, -0.5, -0.5, 0.5, 0.5, 0.5, -0.5, -0.5, 0.5, 0.5, 0.5, -0.5];
  function attachBlobBatch(api) {
    const { gl, useProg, bindVAO, setBlend, setDepthMask, setPolyOffset, ctxGone, ROAD_BIAS, prog, u, getViewProj, getFrameToken } = api;
    let vao = null, vbo = null, capF = 0, n = 0, vpTok = -1;
    const verts = new Float32Array(BLOB_CAP * 30);
    vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    const st = 5 * 4;
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, st, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, st, 12);
    gl.bindVertexArray(null);
    function drawShadow(modelMat, w, l) {
      if (ctxGone() || !vao) return;
      if (n >= BLOB_CAP) flush();
      let o = n * 30; const m = modelMat, dst = verts;
      for (let i = 0; i < 12; i += 2) {
        const ax = BLOB_XZ[i], az = BLOB_XZ[i + 1], lx = ax * w, lz = az * l;
        dst[o++] = m[0] * lx + m[4] * 0.02 + m[8] * lz + m[12];
        dst[o++] = m[1] * lx + m[5] * 0.02 + m[9] * lz + m[13];
        dst[o++] = m[2] * lx + m[6] * 0.02 + m[10] * lz + m[14];
        dst[o++] = ax * 2; dst[o++] = az * 2;
      }
      n++;
    }
    function flush() {
      const count = n; n = 0;
      if (!(count > 0) || !prog || ctxGone()) return;
      useProg(prog);
      const tok = getFrameToken();
      if (vpTok !== tok) {
        gl.uniformMatrix4fv(u.uViewProj, false, getViewProj()); vpTok = tok;
      }
      setBlend(true); setDepthMask(false); setPolyOffset(ROAD_BIAS);
      bindVAO(vao); gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      const nF = count * 30;
      if (nF > capF) { capF = nF; gl.bufferData(gl.ARRAY_BUFFER, capF * 4, gl.DYNAMIC_DRAW); }
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, verts, 0, nF);
      gl.drawArrays(gl.TRIANGLES, 0, count * 6);
    }
    return { drawShadow, flush, pending: () => n > 0, isProg: (p) => !!prog && p === prog, prog };
  }

  return { init, attachBlobBatch };
})();
Object.freeze(GLXShadow);
