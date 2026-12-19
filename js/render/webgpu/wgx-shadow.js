/* Apex 26 — WGX shadow subsystem (split out of js/render/webgpu/wgx.js).
 * Owns the static sun shadow map, the per-frame dynamic CAR map, the nearest-
 * floodlight spot map, the PCSS blocker downsample, and the depth-only cast
 * API (shadowBegin/castShadow/shadowEnd + car/lamp + castShadowInstanced).
 * castShadowChunked stays here (GLX keeps it on GLXChunked; D-049 froze the
 * follow-up move). Mirror of js/render/glx/shadow.js.
 * Must load before js/render/webgpu/wgx.js (wgx.js calls WGXShadow.init).
 */
"use strict";

const WGXShadow = (function () {

  function init(core) {
    const DEPTH_FORMAT = core.DEPTH_FORMAT;
    const IDENT = core.IDENT;
    const Z01 = core.Z01;
    const SHADOW_VERTEX_LAYOUT = core.SHADOW_VERTEX_LAYOUT;
    const SHADOW_INSTANCE_LAYOUT = core.SHADOW_INSTANCE_LAYOUT;
    const WGX_LITE = core.WGX_LITE;
    const IS_MOBILE = core.IS_MOBILE;
    // Keyed on the DEVICE (WGX_LITE), not the memory tier — same rule as
    // js/render/glx/shadow.js: GRAPHICS: HIGH on a phone must not 4× the
    // snap-cache redraw. wgx.js reads SHD.SHADOW_SIZE for the PCF texel
    // (d[74]) so the frame UBO cannot drift from this map.
    const SHADOW_SIZE = WGX_LITE ? 1024 : 2048;
    const CAR_SHADOW_SIZE = 1024;
    // Car map is desktop-only in GLX; phones keep a 1×1 placeholder so the
    // bind layout stays valid while the pass stays gated off (carArmed).
    const CAR_SHADOW_ALLOC = WGX_LITE ? 1 : CAR_SHADOW_SIZE;
    const LAMP_SHADOW_SIZE = WGX_LITE ? 1 : 512;
    const SHADOW_SLOTS = core.SHADOW_SLOTS;
    const SHADOW_MODEL_STRIDE = 256;
    const SHADOW_MODEL_F32_STRIDE = SHADOW_MODEL_STRIDE >> 2;
    // Pooled identity model for castShadowInstanced when the batch has no
    // per-instance matrices to pack (was module-local in wgx.js).
    const _shadowIdent = new Float32Array(16);

    let shadowTex = null, shadowView = null, shadowSampler = null;
    let shadowUBO, shadowModelUBO, shadowG0Layout, shadowG1Layout, shadowModule,
        shadowPipeline, shadowG0BindGroup, shadowModelBindGroup;
    let _shadowRendered = false, _shadowLightVP = null;
    const shadowLVPData = new Float32Array(16);
    const shadowModelRing = new Float32Array(SHADOW_SLOTS * SHADOW_MODEL_F32_STRIDE);
    const _shadowDynOff = [0];
    let shadowEncoder = null, shadowPass = null, _shadowSlot = 0, _shadowOverflow = 0, _shadowOverflowWarned = false;
    let _pendingShadowEnc = null, _shadowFlushed = 0;
    let carShadowTex = null, carShadowView = null, carShadowUBO = null, carShadowG0BindGroup = null;
    let _carShadowArmed = false, _carArms = 0, _carBoxScale = 1;
    const carShadowLVPData = new Float32Array(16);
    let lampShadowTex = null, lampShadowView = null, lampShadowUBO = null, lampShadowG0BindGroup = null;
    let _lampShadowArmed = false, _lampArms = 0, _lampIdx = -1;
    const lampShadowLVPData = new Float32Array(16);
    let blockerTex = null, blockerView = null, blockerSampler = null;
    let blockerUBO = null, blockerBG = null, blockerPipeline = null, blockerG0Layout = null;


    function setup() {
      // Sun shadow map: a depth texture rendered from the sun's POV, sampled by
      // the LIT shader through a comparison sampler (PCF). Fixed size, created
      // once so frameBindGroup can bind its view at init.
      shadowTex = core.device.createTexture({
        size: [SHADOW_SIZE, SHADOW_SIZE], format: DEPTH_FORMAT,
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
      });
      shadowView = shadowTex.createView();
      shadowSampler = core.device.createSampler({ compare: "less", magFilter: "linear", minFilter: "linear" });

      // Dynamic CAR shadow map (GLX parity): car meshes only, re-rendered every
      // frame — movers can't live in the snap-cached static map above. Always
      // created so binding 8 is a valid depth texture, but at CAR_SHADOW_ALLOC —
      // 1×1 on a phone, where GLX creates no car map at all and the pass below
      // is gated off (see the CAR_SHADOW_ALLOC comment).
      carShadowTex = core.device.createTexture({
        size: [CAR_SHADOW_ALLOC, CAR_SHADOW_ALLOC], format: DEPTH_FORMAT,
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
      });
      carShadowView = carShadowTex.createView();
      // Blocker map (PCSS-lite downsampled sun shadow map), r32float: renderable
      // in core WebGPU, not filterable — LIT textureLoads it (binding 7 is
      // unfilterable-float). Isolated: a refusal leaves a 1×1 placeholder so
      // the frame group stays valid.
      // Creation never throws on a validation failure (invalid objects come back
      // and the GPUError goes to the scope), so the build is error-scoped and
      // committed only on a null pop; otherwise the 1x1 placeholder stands in
      // and the pipeline is nulled. No error scopes (unit mock): sync path.
      const dev = core.device;
      const scoped = typeof dev.pushErrorScope === "function" && typeof dev.popErrorScope === "function";
      try {
        blockerTex = core.device.createTexture({
          size: [512, 512], format: "r32float",
          usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
        });
        blockerView = blockerTex.createView();
      } catch (_) {
        blockerTex = core.device.createTexture({
          size: [1, 1], format: core.SCENE_FORMAT,
          usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT,
        });
        blockerView = blockerTex.createView();
      }
      blockerSampler = core.device.createSampler({
        magFilter: "nearest",
        minFilter: "nearest",
        addressModeU: "clamp-to-edge",
        addressModeV: "clamp-to-edge",
      });
      shadowUBO = core.device.createBuffer({ size: WGSLChunks.SHADOW_LVP_BYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      shadowModelUBO = core.device.createBuffer({ size: SHADOW_SLOTS * SHADOW_MODEL_STRIDE, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      shadowG0Layout = core.device.createBindGroupLayout({
        entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: "uniform" } }],
      });
      shadowG1Layout = core.device.createBindGroupLayout({
        entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX,
          buffer: { type: "uniform", hasDynamicOffset: true, minBindingSize: WGSLChunks.SHADOW_MODEL_BYTES } }],
      });
      shadowModule = core.device.createShaderModule({ code: WGSLChunks.SHADOW });
      shadowPipeline = core.device.createRenderPipeline({
        layout: core.device.createPipelineLayout({ bindGroupLayouts: [shadowG0Layout, shadowG1Layout] }),
        vertex: { module: shadowModule, entryPoint: "vs_main", buffers: [SHADOW_VERTEX_LAYOUT, SHADOW_INSTANCE_LAYOUT] },
        // No fragment stage — depth-only. Slope-scaled bias fights shadow acne.
        // GLX renders the shadow depth with CULLING OFF ("render back faces to avoid
        // peter-panning" — js/render/glx/shadow.js, the CULL_FACE disable), so match that with cullMode:"none" — winding is
        // then moot and both faces cast, exactly like GLX.
        primitive: { topology: "triangle-list", cullMode: "none" },
        depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: true, depthCompare: "less",
          depthBias: 2, depthBiasSlopeScale: 3, depthBiasClamp: 0 },
      });
      shadowG0BindGroup = core.device.createBindGroup({
        layout: shadowG0Layout, entries: [{ binding: 0, resource: { buffer: shadowUBO } }],
      });
      shadowModelBindGroup = core.device.createBindGroup({
        layout: shadowG1Layout,
        entries: [{ binding: 0, resource: { buffer: shadowModelUBO, offset: 0, size: WGSLChunks.SHADOW_MODEL_BYTES } }],
      });
      // Car shadow pass shares the depth pipeline + model ring; only the
      // lightVP uniform differs, via its own group-0 bind group.
      carShadowUBO = core.device.createBuffer({ size: WGSLChunks.SHADOW_LVP_BYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      carShadowG0BindGroup = core.device.createBindGroup({
        layout: shadowG0Layout, entries: [{ binding: 0, resource: { buffer: carShadowUBO } }],
      });
      lampShadowTex = core.device.createTexture({
        size: [LAMP_SHADOW_SIZE, LAMP_SHADOW_SIZE], format: DEPTH_FORMAT,
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
      });
      lampShadowView = lampShadowTex.createView();
      lampShadowUBO = core.device.createBuffer({ size: WGSLChunks.SHADOW_LVP_BYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      lampShadowG0BindGroup = core.device.createBindGroup({
        layout: shadowG0Layout, entries: [{ binding: 0, resource: { buffer: lampShadowUBO } }],
      });
      blockerUBO = core.device.createBuffer({
        size: 16, // size of BlockerU
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
      });
      // srcTexel uniform data (1/SHADOW_SIZE, 1/SHADOW_SIZE, 0, 0)
      const blockerUBOData = new Float32Array([1.0 / SHADOW_SIZE, 1.0 / SHADOW_SIZE, 0.0, 0.0]);
      core.device.queue.writeBuffer(blockerUBO, 0, blockerUBOData);

      // PCSS downsample off: back to a 1x1 placeholder the frame group binds.
      const blockerOff = () => {
        blockerPipeline = null; blockerBG = null;
        const bad = blockerTex;
        try {
          blockerTex = dev.createTexture({ size: [1, 1], format: core.SCENE_FORMAT,
            usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT });
          blockerView = blockerTex.createView();
        } catch (_) { return; /* keep the old view */ }
        // The frame bind group was built (binding 7) before this settled:
        // rebuild it on the placeholder, then retire the refused texture.
        if (core.onBlockerFallback && !core.lost) core.onBlockerFallback();
        try { if (bad) bad.destroy(); } catch (_) { /* already lost */ }
      };
      if (scoped) dev.pushErrorScope("validation");
      try {
        blockerG0Layout = core.device.createBindGroupLayout({
          entries: [
            { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "depth" } },
            { binding: 1, visibility: GPUShaderStage.FRAGMENT, buffer: { type: "uniform" } },
          ]
        });
        const blockerModule = core.device.createShaderModule({ code: WGSLChunks.BLOCKER });
        const blockerDesc = {
          layout: core.device.createPipelineLayout({ bindGroupLayouts: [blockerG0Layout] }),
          vertex: { module: blockerModule, entryPoint: "vs_main" },
          fragment: { module: blockerModule, entryPoint: "fs_main", targets: [{ format: "r32float" }] },
          primitive: { topology: "triangle-list" },
        };
        // The PCSS downsample is optional (shadowBegin skips it while
        // blockerPipeline is null), so it compiles off the main thread where
        // the device can; the depth-only shadowPipeline above stays sync — the
        // lit pass samples its map every frame. A rejection keeps PCSS off.
        if (typeof dev.createRenderPipelineAsync === "function") {
          blockerPipeline = null;
          dev.createRenderPipelineAsync(blockerDesc).then((p) => {
            if (core.device === dev && !core.lost && blockerBG) blockerPipeline = p;
          }, (e) => {
            if (core.device !== dev) return;
            if (core.onPipeRejected) core.onPipeRejected("PCSS blocker", e);
            blockerOff();
          });
        } else {
          blockerPipeline = core.device.createRenderPipeline(blockerDesc);
        }
        blockerBG = core.device.createBindGroup({
          layout: blockerG0Layout,
          entries: [
            { binding: 0, resource: shadowView },
            { binding: 1, resource: { buffer: blockerUBO } },
          ]
        });
      } catch (_) { blockerPipeline = null; blockerBG = null; /* PCSS downsample optional; LIT still binds the placeholder */ }
      if (scoped) {
        dev.popErrorScope().then((err) => {
          if (!err || core.device !== dev) return;
          blockerOff();
        }, () => { /* device lost */ });
      }
    }

    function _shadowModelSrc(model) {
      return model && model.length === 16 ? model : (model && model.length > 16 && model.subarray ? model.subarray(0, 16) : IDENT);
    }
    // One writeBuffer for every slot filled this pass — call before
    // shadowPass.end(). writeBuffer is queue-ordered before submit, so
    // draws recorded earlier still see the data (same rule as _flushDrawUBO).
    function _flushShadowModelUBO() {
      if (!shadowModelUBO || _shadowSlot <= _shadowFlushed) return;
      // Region flush: only this pass's new slots — earlier passes' slots are
      // already uploaded and must not be rewritten (their draws are recorded,
      // and writeBuffer is queue-ordered, so a rewrite would clobber them).
      core.device.queue.writeBuffer(shadowModelUBO,
        _shadowFlushed * SHADOW_MODEL_STRIDE, shadowModelRing,
        _shadowFlushed * SHADOW_MODEL_F32_STRIDE,
        (_shadowSlot - _shadowFlushed) * SHADOW_MODEL_F32_STRIDE);
      _shadowFlushed = _shadowSlot;
      // Once per overflow EPISODE (frames in a row that overflow), not at the end of every pass (#5699 row 22).
      if (_shadowOverflow && !_shadowOverflowWarned) {
        _shadowOverflowWarned = true;
        Log.warn("gfx", "WGX shadow caster ring overflow: " + _shadowOverflow + " draw(s) skipped");
      }
    }
    // One encoder for all of a frame's shadow passes; a Begin resumes the
    // pending encoder. Spill guard: if the frame submit never ran (a capture
    // path bailed) the ring would keep growing — submit and reset instead.
    // EVERY shadow pass gets its own SUBMIT, not just the ring-overflow one.
    //
    // The sun, car and lamp passes all reach castShadowInstanced through one
    // caller (game.js _castPropBatchesShadow, "shared by the snap-cached sun
    // pass and the per-frame lamp pass"), which culls the props to whichever
    // light is active and packs the survivors into batch.shadowInstBuf. That
    // buffer is per BATCH, not per light. While the three passes shared one
    // deferred encoder, all of their queue.writeBuffer calls landed before the
    // single frame submit, so every pass read whatever the LAST one packed —
    // the sun's shadow map was rasterised from the lamp's culled instance set,
    // and a sun draw of n instances read a buffer holding the lamp's m.
    //
    // Submitting at each Begin puts a submit between one pass's writes and the
    // next pass's, which is the whole ordering guarantee this needs. Giving
    // each light its own buffer would work too and cost memory per batch per
    // light; this costs up to three submits a frame instead of one.
    //
    // The model ring is unaffected: slots keep counting across Begins and are
    // reset only by the frame submit (or the overflow path below), so a
    // submitted pass's slots are never rewritten by a later one.
    let _smPass = null, _smSlot = -1;   // _shadowSetModel's same-model memo
    function _shadowEncoderBegin() {
      // A Begin whose End never ran (a throw between them) left its pass open; replacing
      // the encoder under it errors the encoder. Close it and drop that half-recorded map.
      if (shadowPass) {
        try { shadowPass.end(); } catch (_) { /* already ended or invalid */ }
        shadowPass = null; shadowEncoder = null;
      }
      if (_pendingShadowEnc) {
        try { core.device.queue.submit([_pendingShadowEnc.finish()]); } catch (_) { /* core.device error surfaces later */ }
        _pendingShadowEnc = null;
        if (_shadowSlot > SHADOW_SLOTS - 512) { _shadowSlot = 0; _shadowFlushed = 0; _shadowOverflow = 0; }
      }
      shadowEncoder = core.device.createCommandEncoder();
      _smPass = null;   // a new pass binds nothing yet (also covers a pass wrapper that is reused, e.g. by a mock)
    }
    // The frame submit: shadow encoder (when any pass recorded) rides in front
    // of the main encoder, then the ring resets for the next frame.
    function _frameSubmitList(mainEnc) {
      const sh = _pendingShadowEnc;
      _pendingShadowEnc = null;
      if (!_shadowOverflow) _shadowOverflowWarned = false;   // a clean frame ends the episode
      _shadowSlot = 0; _shadowFlushed = 0; _shadowOverflow = 0;
      return sh ? [sh.finish(), mainEnc.finish()] : [mainEnc.finish()];
    }
    // Same-model dedupe. A prop batch cast passes _shadowIdent and most track/prop casts pass MAT_IDENT, so a run of
    // casts re-took a ring slot, re-copied the same 16 floats and re-bound group 1 at a new offset every time. Group 1
    // is only ever bound here, and a pass object is new per Begin, so "(this pass, its last slot, equal floats)" is an
    // exact hit: the binding already points at that slot and the ring bytes are unchanged.
    function _shadowSetModel(model) {
      const src = _shadowModelSrc(model);
      if (_smPass === shadowPass && _smSlot >= 0) {
        const o = _smSlot * SHADOW_MODEL_F32_STRIDE;
        let same = true;
        for (let i = 0; i < 16; i++) if (shadowModelRing[o + i] !== src[i]) { same = false; break; }
        if (same) return _smSlot;
      }
      if (_shadowSlot >= SHADOW_SLOTS) { _shadowOverflow++; return -1; }
      const slot = _shadowSlot++;
      shadowModelRing.set(src, slot * SHADOW_MODEL_F32_STRIDE);
      _shadowDynOff[0] = slot * SHADOW_MODEL_STRIDE;
      shadowPass.setBindGroup(1, shadowModelBindGroup, _shadowDynOff);
      _smPass = shadowPass; _smSlot = slot;
      return slot;
    }
    function shadowBegin(lightVP) {
      if (core.lost || !shadowView) return;
      _shadowLightVP = (lightVP && lightVP.length >= 16) ? lightVP : IDENT;  // raw — CPU chunk cull
      core.mul4(shadowLVPData, Z01, _shadowLightVP);   // Z01-remapped — depth store + LIT lookup
      core.device.queue.writeBuffer(shadowUBO, 0, shadowLVPData);
      _shadowEncoderBegin();
      shadowPass = shadowEncoder.beginRenderPass({
        colorAttachments: [],
        depthStencilAttachment: { view: shadowView, depthClearValue: 1.0, depthLoadOp: "clear", depthStoreOp: "store" },
      });
      shadowPass.setPipeline(shadowPipeline);
      shadowPass.setBindGroup(0, shadowG0BindGroup);
      if (lightVP) { Frustum.extractPlanes(lightVP, core.fcPlanes); core.fcPlanesIsFrame = false; }   // light frustum for chunk cull
    }
    function castShadow(mesh, model) {
      if (!shadowPass || !mesh || !mesh.vbuf) return;
      if (_shadowSetModel(model) < 0) return;
      core.setVB1(shadowPass, core.identInstanceBuf);
      if (mesh.pieces) {
        for (let i = 0; i < mesh.pieces.length; i++) {
          const p = mesh.pieces[i];
          core.setVB0(shadowPass, p.vbuf);
          core.drawGeom(shadowPass, p);
        }
        return;
      }
      if (mesh.chunks) {   // a chunked mesh cast without cull — draw every chunk
        for (let i = 0; i < mesh.chunks.length; i++) {
          const ch = mesh.chunks[i];
          core.setVB0(shadowPass, ch.vbuf || mesh.vbuf);
          core.drawGeom(shadowPass, ch);
        }
        return;
      }
      core.setVB0(shadowPass, mesh.vbuf);
      core.drawGeom(shadowPass, mesh);
    }
    // reach = [x, y, z, r] (the lamp passes, shadow-pass.js _flReach; hunt 4 C-P1, the port of GLX
    // chunked.js's hunt-2 G5): also drop a chunk whose AABB lies farther than r from the lamp — a caster
    // beyond the lamp radius occludes only receivers the lamp does not light.
    function castShadowChunked(mesh, model, reach) {
      if (!shadowPass || !mesh || !mesh.vbuf) return;
      if (_shadowSetModel(model) < 0) return;
      core.setVB1(shadowPass, core.identInstanceBuf);
      if (!mesh.chunks) {
        if (mesh.pieces) {
          for (let i = 0; i < mesh.pieces.length; i++) {
            const p = mesh.pieces[i];
            core.setVB0(shadowPass, p.vbuf);
            core.drawGeom(shadowPass, p);
          }
          return;
        }
        core.setVB0(shadowPass, mesh.vbuf);
        core.drawGeom(shadowPass, mesh);
        return;
      }
      const cull = !!_shadowLightVP;   // planes were extracted into core.fcPlanes in shadowBegin
      const rr = reach && reach[3] > 0 ? reach[3] * reach[3] : -1;
      // Same pooling as drawChunked's _mrRun/_mrFlush below: this ran the
      // identical per-call closure + per-state-change run object, once per
      // shadow-casting mesh per shadow pass per frame.
      const run = _srRun;
      for (let i = 0; i < mesh.chunks.length; i++) {
        const ch = mesh.chunks[i];
        if ((cull && !Frustum.aabbInFrustum(core.fcPlanes, ch.min, ch.max))
            || (rr >= 0 && Frustum.aabbDist2(ch.min, ch.max, reach[0], reach[1], reach[2]) > rr)) { _srFlush(); continue; }
        const vbuf = ch.vbuf || mesh.vbuf;
        const ibuf = ch.ibuf || mesh.ibuf || null;
        const attrBG = ch.attrBG || mesh.attrBG;
        // Contiguity as in drawChunked. No vertex_index gate is needed here:
        // the shadow VS declares no @builtin(vertex_index) at all, so which
        // vertices share a draw cannot reach its output.
        const chFirst = ibuf ? core.chunkFirstIndex(ch) : (ch.first | 0);
        const contig = run.active && (ibuf ? run.firstIndex : (run.first | 0)) + run.count === chFirst;
        if (run.active && run.vbuf === vbuf && run.ibuf === ibuf && run.attrBG === attrBG && contig) {
          run.count += ch.count;
        } else {
          _srFlush();
          run.active = true;
          run.vbuf = vbuf; run.ibuf = ibuf; run.attrBG = attrBG;
          run.count = ch.count;
          run.first = ch.first | 0;          // see the note in drawChunked
          run.firstIndex = core.chunkFirstIndex(ch);
          run.indexFormat = ch.indexFormat || mesh.indexFormat;
        }
      }
      _srFlush();
      // Release the GPU-object refs — the bag survives between calls.
      run.vbuf = run.ibuf = run.attrBG = run.indexFormat = null;
    }
    // Pooled merge-run state for castShadowChunked (see _mrRun for the doctrine).
    const _srRun = {
      active: false, vbuf: null, ibuf: null, attrBG: null,
      count: 0, first: 0, firstIndex: 0, indexFormat: null,
    };
    function _srFlush() {
      if (!_srRun.active) return;
      core.setVB0(shadowPass, _srRun.vbuf);
      core.drawGeom(shadowPass, _srRun);
      _srRun.active = false;
    }
    function shadowEnd() {
      if (!shadowPass) return;
      _flushShadowModelUBO();
      shadowPass.end(); shadowPass = null;

      // Run blocker map min-reduction pass (WebGL2 parity uBlockerMap)
      if (blockerPipeline && blockerBG && blockerView) {
        const blockerPass = shadowEncoder.beginRenderPass({
          colorAttachments: [{
            view: blockerView,
            loadOp: "clear",
            clearValue: { r: 1.0, g: 0.0, b: 0.0, a: 1.0 },
            storeOp: "store"
          }]
        });
        blockerPass.setPipeline(blockerPipeline);
        blockerPass.setBindGroup(0, blockerBG);
        blockerPass.draw(3, 1, 0, 0);
        blockerPass.end();
      }

      _pendingShadowEnc = shadowEncoder;   // rides the frame submit
      shadowEncoder = null;
      _shadowRendered = true;
    }

    // Shares the depth pipeline and the dynamic-offset model ring with the
    // static pass (safe: the ring is REGIONED per pass — slots keep counting
    // across Begins and reset only at the frame submit, so this Begin never
    // rewrites slots an earlier recorded pass still references).
    // PHONES keep blob-only shadows, matching GLX — which gates on IS_MOBILE, the
    // core.device: GRAPHICS: HIGH buys quality, not a per-frame extra
    // depth pass on a phone GPU. The map itself is 1×1 there, so this gate is also
    // what keeps the pass from rasterising cars into a 1-pixel target.
    function carShadowBegin(lightVP, boxScale) {
      if (core.lost || !carShadowView || IS_MOBILE || WGX_LITE) return;
      _carArms++;   // lifetime arm count, mirroring GLX SHD.carArms (debug only)
      _carBoxScale = boxScale || 1;
      _shadowLightVP = null;   // castShadowChunked must NOT frustum-cull with stale static planes
      core.mul4(carShadowLVPData, Z01, (lightVP && lightVP.length >= 16) ? lightVP : IDENT);
      core.device.queue.writeBuffer(carShadowUBO, 0, carShadowLVPData);
      _shadowEncoderBegin();
      shadowPass = shadowEncoder.beginRenderPass({
        colorAttachments: [],
        depthStencilAttachment: { view: carShadowView, depthClearValue: 1.0, depthLoadOp: "clear", depthStoreOp: "store" },
      });
      shadowPass.setPipeline(shadowPipeline);
      shadowPass.setBindGroup(0, carShadowG0BindGroup);
    }
    function carShadowEnd() {
      if (!shadowPass) return;
      _flushShadowModelUBO();
      shadowPass.end(); shadowPass = null;
      _pendingShadowEnc = shadowEncoder;   // rides the frame submit
      shadowEncoder = null;
      _carShadowArmed = true;
    }

    function lampShadowBegin(lightVP, lightIdx) {
      if (core.lost || !lampShadowView || IS_MOBILE || WGX_LITE) return;
      _lampArms++;
      _lampIdx = lightIdx | 0;
      const raw = (lightVP && lightVP.length >= 16) ? lightVP : IDENT;
      // Point chunk cull at the lamp frustum (GLX S.castCullVP = lampLightVP).
      // Nulling this (to avoid stale sun planes) skipped the cull entirely and
      // rasterised every chunk into the 512² map.
      _shadowLightVP = raw;
      core.mul4(lampShadowLVPData, Z01, raw);
      core.device.queue.writeBuffer(lampShadowUBO, 0, lampShadowLVPData);
      if (lightVP) { Frustum.extractPlanes(raw, core.fcPlanes); core.fcPlanesIsFrame = false; }
      _shadowEncoderBegin();
      shadowPass = shadowEncoder.beginRenderPass({
        colorAttachments: [],
        depthStencilAttachment: { view: lampShadowView, depthClearValue: 1.0, depthLoadOp: "clear", depthStoreOp: "store" },
      });
      shadowPass.setPipeline(shadowPipeline);
      shadowPass.setBindGroup(0, lampShadowG0BindGroup);
    }
    function lampShadowEnd() {
      if (!shadowPass) return;
      _flushShadowModelUBO();
      shadowPass.end(); shadowPass = null;
      _pendingShadowEnc = shadowEncoder;   // rides the frame submit
      shadowEncoder = null;
      _lampShadowArmed = true;
    }

    function _shadowPackFor(batch) {
      if (!batch._instPacked || !batch.instBuf || batch.instBuf === core.identInstanceBuf) return null;
      if (!batch._shadowPacked) batch._shadowPacked = new Float32Array(batch._instPacked.length);
      if (!batch.shadowInstBuf) {
        batch.shadowInstBuf = core.device.createBuffer({
          size: batch._shadowPacked.byteLength,
          usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
        });
      }
      return batch._shadowPacked;
    }

    function castShadowInstanced(batch, count) {
      if (!shadowPass || !batch || !batch.vbuf) return;
      const n = count === undefined ? batch.instances : Math.min(count | 0, batch.instances);
      if (n <= 0) return;
      // The shadow pass reads the batch's OWN instance buffer (see
      // _shadowPackFor): a light-culled pack when the caller culled with
      // upload:false, otherwise the full set in source order packed here.
      // instBuf, the camera pack and its cull cache are never touched —
      // writing instBuf here was the frame-order bug this replaces.
      let vb = null;
      if (count !== undefined && batch.shadowInstBuf && batch._shadowN === n) {
        vb = batch.shadowInstBuf;
      } else if (batch.srcMatrices) {
        const dst = _shadowPackFor(batch);
        if (dst) {
          const src = batch.srcMatrices, sc = batch.srcColors;
          for (let i = 0; i < n; i++) {
            const so = i * 16, dOff = i * 20;
            for (let k = 0; k < 16; k++) dst[dOff + k] = src[so + k];
            if (sc) {
              dst[dOff + 16] = sc[i * 3]; dst[dOff + 17] = sc[i * 3 + 1]; dst[dOff + 18] = sc[i * 3 + 2];
            } else {
              dst[dOff + 16] = dst[dOff + 17] = dst[dOff + 18] = 1;
            }
          }
          core.device.queue.writeBuffer(batch.shadowInstBuf, 0, dst, 0, n * 20);
          batch._shadowN = n;
          batch._shKeyN = -1;   // the buffer now holds the source-order set: wgx.js cullInstances' shadow key must miss
          vb = batch.shadowInstBuf;
        }
      }
      if (_shadowSetModel(_shadowIdent) < 0) return;
      core.setVB0(shadowPass, batch.vbuf);
      core.setVB1(shadowPass, vb || batch.instBuf || core.identInstanceBuf);
      core.drawGeom(shadowPass, batch, n);
    }

    function carShadowKeep() {
      if (!carShadowView || WGX_LITE || _carArms <= 0) return false;
      _carShadowArmed = true;
      return true;
    }
    function lampShadowKeep(lightIdx) {
      if (!lampShadowView || WGX_LITE || _lampArms <= 0 || !(lightIdx >= 0)) return false;
      _lampIdx = lightIdx | 0;
      _lampShadowArmed = true;
      return true;
    }

    setup();

    return {
      get shadowView() { return shadowView; },
      get shadowSampler() { return shadowSampler; },
      get carShadowView() { return carShadowView; },
      get lampShadowView() { return lampShadowView; },
      get blockerPipeline() { return blockerPipeline; },
      get blockerView() { return blockerView; },
      get blockerSampler() { return blockerSampler; },
      get shadowLVPData() { return shadowLVPData; },
      get carShadowLVPData() { return carShadowLVPData; },
      get lampShadowLVPData() { return lampShadowLVPData; },
      get shadowModule() { return shadowModule; },
      get SHADOW_SIZE() { return SHADOW_SIZE; },
      get rendered() { return _shadowRendered; },
      set rendered(v) { _shadowRendered = !!v; },
      get lightVP() { return _shadowLightVP; },
      get carArmed() { return _carShadowArmed; },
      set carArmed(v) { _carShadowArmed = !!v; },
      get carArms() { return _carArms; },
      get carBoxScale() { return _carBoxScale; },
      get lampArmed() { return _lampShadowArmed; },
      set lampArmed(v) { _lampShadowArmed = !!v; },
      get lampArms() { return _lampArms; },
      get lampIdx() { return _lampIdx; },
      set lampIdx(v) { _lampIdx = v; },
      get pendingEnc() { return _pendingShadowEnc; },
      set pendingEnc(v) { _pendingShadowEnc = v; },
      get slot() { return _shadowSlot; },
      set slot(v) { _shadowSlot = v; },
      get flushed() { return _shadowFlushed; },
      set flushed(v) { _shadowFlushed = v; },
      get overflow() { return _shadowOverflow; },
      set overflow(v) { _shadowOverflow = v; },
      frameSubmitList: _frameSubmitList,
      flushPending() {
        if (!_pendingShadowEnc) return;
        try { core.device.queue.submit([_pendingShadowEnc.finish()]); } catch (_) { /* device error surfaces later */ }
        _pendingShadowEnc = null;
        if (_shadowSlot > SHADOW_SLOTS - 512) { _shadowSlot = 0; _shadowFlushed = 0; _shadowOverflow = 0; }
      },
      shadowBegin, castShadow, castShadowChunked, shadowEnd,
      carShadowBegin, carShadowEnd, lampShadowBegin, lampShadowEnd,
      castShadowInstanced, _shadowPackFor, carShadowKeep, lampShadowKeep,
      carShadowState: () => ({ enabled: !!carShadowView && !WGX_LITE, arms: _carArms, armed: _carShadowArmed }),
      lampShadowState: () => ({ enabled: !!lampShadowView && !WGX_LITE, arms: _lampArms, idx: _lampIdx, armed: _lampShadowArmed }),
    };
  }

  return { init };
})();
Object.freeze(WGXShadow);
