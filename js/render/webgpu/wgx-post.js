/* Apex 26 — WGX post-processing subsystem (split out of js/render/webgpu/wgx.js).
 * Owns post pipeline construction (_buildPost / _ensureSpatial). Scene targets +
 * present() stay in wgx.js (soft-present / begin coupling; D-049 froze the
 * follow-up move). Must load before js/render/webgpu/wgx.js.
 */
"use strict";

const WGXPost = (function () {

  function init(core) {
    let postFailureLogged = false;
    function _buildPost() {
      if (!core.Post) return;
      const buffers = {};
      const makeBuffer = (name, size) => { buffers[name] = core.device.createBuffer({ size, usage: core.UCD }); };
      // Pipeline/module creation never throws on a WGSL or validation error, so
      // the catch below cannot see one: scope the build and fail closed (null
      // pComposite keeps the safe tonemap blit) on a non-null pop. A device
      // without error scopes (the unit-test mock) keeps the sync-only path.
      const dev = core.device;
      const scoped = typeof dev.pushErrorScope === "function" && typeof dev.popErrorScope === "function";
      // Not a boot gate: compile through createRenderPipelineAsync where the
      // device has it (off the main thread) and commit the whole chain on
      // resolve, pComposite LAST — until then the safe tonemap blit runs.
      const asyncP = typeof dev.createRenderPipelineAsync === "function";
      const mk = (desc) => asyncP ? dev.createRenderPipelineAsync(desc) : dev.createRenderPipeline(desc);
      const fsPipe = (code, fmt, blend) => {
        const mod = dev.createShaderModule({ code });
        return mk({
          layout: "auto",
          vertex: { module: mod, entryPoint: "vs_main" },
          fragment: { module: mod, entryPoint: "fs_main", targets: [blend ? { format: fmt, blend } : { format: fmt }] },
          primitive: { topology: "triangle-list" },
        });
      };
      const pipes = {};   // core name -> pipeline (sync) or its promise (async)
      let built = true;
      if (scoped) dev.pushErrorScope("validation");
      try {
        core.pointSampler = core.device.createSampler({ addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge" });
        // Bloom mips are core.POST_HDR_FORMAT textures (ensureTargets) — the
        // pipelines MUST match. These were core.SCENE_FORMAT for months and no run
        // ever caught it, because the mismatch only exists when the core.device
        // grants rg11b10ufloat-renderable (POST_HDR != SCENE) AND the perf
        // tier lets bloom run — first hit by the real-pixel capture rig
        // (2026-08-17, both lineages independently): "Attachment state of
        // [RenderPipeline] is not compatible", one invalid submit per frame,
        // black screen. Godray/blur already used core.POST_HDR_FORMAT.
        pipes.pBloomDown = fsPipe(core.Post.BLOOM_DOWN, core.POST_HDR_FORMAT, null);
        pipes.pBloomUp   = fsPipe(core.Post.BLOOM_UP,   core.POST_HDR_FORMAT, core.ADD_BLEND);   // additive accumulate
        // SSAO samples a DEPTH texture — "auto" layout infers a *filtering*
        // sampler slot, which WebGPU rejects for depth. Build an explicit layout
        // with a non-filtering sampler (core.pointSampler is nearest = non-filtering).
        {
          const ssaoG0 = core.device.createBindGroupLayout({ entries: [
            { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "depth" } },
            { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: { type: "non-filtering" } },
            { binding: 2, visibility: GPUShaderStage.FRAGMENT, buffer: { type: "uniform" } },
          ] });
          const ssaoMod = core.device.createShaderModule({ code: core.Post.SSAO });
          pipes.pSSAO = mk({
            layout: core.device.createPipelineLayout({ bindGroupLayouts: [ssaoG0] }),
            vertex: { module: ssaoMod, entryPoint: "vs_main" },
            fragment: { module: ssaoMod, entryPoint: "fs_main", targets: [{ format: core.SSAO_FORMAT }] },
            primitive: { topology: "triangle-list" },
          });
        }
        // SSR — reads scene colour + depth (depth via a NON-filtering sampler);
        // explicit layout like SSAO. Output rgba16float reflection buffer.
        // Phone/WebKit never allocates an SSR target or runs its pass. Avoid
        // compiling this unused shader and pipeline on that permanent tier.
        if (!core.WGX_LITE) {
          const ssrG0 = core.device.createBindGroupLayout({ entries: [
            { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "float" } },
            { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "depth" } },
            { binding: 2, visibility: GPUShaderStage.FRAGMENT, sampler: { type: "filtering" } },
            { binding: 3, visibility: GPUShaderStage.FRAGMENT, sampler: { type: "non-filtering" } },
            { binding: 4, visibility: GPUShaderStage.FRAGMENT, buffer: { type: "uniform" } },
          ] });
          const ssrMod = core.device.createShaderModule({ code: core.Post.SSR });
          pipes.pSSR = mk({
            layout: core.device.createPipelineLayout({ bindGroupLayouts: [ssrG0] }),
            vertex: { module: ssrMod, entryPoint: "vs_main" },
            fragment: { module: ssrMod, entryPoint: "fs_main", targets: [{ format: core.SCENE_FORMAT }] },
            primitive: { topology: "triangle-list" },
          });
        }
        {
          const grG0 = core.device.createBindGroupLayout({ entries: [
            { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "depth" } },
            { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: { type: "non-filtering" } },
            { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "depth" } },
            { binding: 3, visibility: GPUShaderStage.FRAGMENT, sampler: { type: "comparison" } },
            { binding: 4, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "depth" } },
            { binding: 5, visibility: GPUShaderStage.FRAGMENT, buffer: { type: "uniform" } },
            { binding: 6, visibility: GPUShaderStage.FRAGMENT, buffer: { type: "read-only-storage" } },
          ] });
          const grMod = core.device.createShaderModule({ code: core.Post.GODRAY });
          pipes.pGodray = mk({
            layout: core.device.createPipelineLayout({ bindGroupLayouts: [grG0] }),
            vertex: { module: grMod, entryPoint: "vs_main" },
            fragment: { module: grMod, entryPoint: "fs_main", targets: [{ format: core.POST_HDR_FORMAT }] },
            primitive: { topology: "triangle-list" },
          });
        }
        // BLUR uses an EXPLICIT layout with dynamic offsets: queue.writeBuffer is
        // queue-timeline while draw is encoder-timeline, so H then V (and
        // times>1) into one UBO region before submit would leave every pass
        // seeing only the LAST write (WebGPU Fundamentals uniforms lesson).
        // A 256 B-strided ring + setBindGroup(..., [offset]) gives each pass
        // its own slot. SSAO (2) + god-ray times=2 (4) need 6 slots/frame.
        const BLUR_STRIDE = 256;
        const BLUR_SLOTS = 16;
        let blurBGL = null;
        if (core.Post.BLUR) {
          blurBGL = core.device.createBindGroupLayout({ entries: [
            { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "float" } },
            { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: { type: "filtering" } },
            { binding: 2, visibility: GPUShaderStage.FRAGMENT,
              buffer: { type: "uniform", hasDynamicOffset: true, minBindingSize: core.Post.BLUR_UNIFORM_BYTES } },
          ] });
          const blurPL = core.device.createPipelineLayout({ bindGroupLayouts: [blurBGL] });
          // SSAO (r8) and god-ray (hdr) are two pipelines over one module.
          // Compiling BLUR twice parsed the same WGSL for both targets.
          const blurMod = core.device.createShaderModule({ code: core.Post.BLUR });
          const blurPipe = (fmt) => mk({
            layout: blurPL,
            vertex: { module: blurMod, entryPoint: "vs_main" },
            fragment: { module: blurMod, entryPoint: "fs_main", targets: [{ format: fmt }] },
            primitive: { topology: "triangle-list" },
          });
          pipes.pBlur = blurPipe(core.SSAO_FORMAT);
          pipes.pBlurHDR = blurPipe(core.POST_HDR_FORMAT);
          core._blurBGL = blurBGL;
          core._blurStride = BLUR_STRIDE;
          core._blurSlots = BLUR_SLOTS;
        }
        pipes.pComposite = fsPipe(core.Post.COMPOSITE, core.LDR_FORMAT,    null);
        pipes.pFXAA      = fsPipe(core.Post.FXAA,       core.presentFormat, null);
        // Hardware swapchain is often bgra8unorm; aaTex is always rgba8 LDR.
        // FXAA writing the SGSR intermediate needs a matching LDR pipeline.
        pipes.pFXAALdr  = (core.presentFormat !== core.LDR_FORMAT)
          ? fsPipe(core.Post.FXAA, core.LDR_FORMAT, null) : pipes.pFXAA;
        makeBuffer("ssaoUBO", core.Post.SSAO_UNIFORM_BYTES);
        makeBuffer("blurUBO", BLUR_STRIDE * BLUR_SLOTS);
        makeBuffer("godrayUBO", core.Post.GODRAY_UNIFORM_BYTES);
        makeBuffer("compositeUBO", core.Post.COMPOSITE_UNIFORM_BYTES);
        makeBuffer("fxaaUBO", core.Post.FXAA_UNIFORM_BYTES);
        if (!core.WGX_LITE) makeBuffer("ssrUBO", core.Post.SSR_UNIFORM_BYTES);
        Object.assign(core, buffers);
      } catch (e) {
        built = false;
        for (const buffer of Object.values(buffers)) { try { buffer.destroy(); } catch (_) { /* continue rollback */ } }
        core.pComposite = null;   // ensureTargets stays inert
        if (!postFailureLogged) {
          postFailureLogged = true;
          Log.warn("gfx", "WGX post construction failed: " + ((e && e.message) || e));
        }
      }
      const fail = (why) => {
        for (const buffer of Object.values(buffers)) { try { buffer.destroy(); } catch (_) { /* rollback */ } }
        core.pComposite = null;   // fail closed: ensureTargets stays inert
        if (!postFailureLogged) {
          postFailureLogged = true;
          Log.warn("gfx", "WGX post validation failed: " + why);
        }
      };
      // pComposite last: it is the one flag ensureTargets / present read.
      const commit = (r) => {
        const names = Object.keys(r).filter((k) => k !== "pComposite");
        for (const k of names) core[k] = r[k];
        core.pComposite = r.pComposite;
      };
      const pop = scoped ? dev.popErrorScope() : null;
      if (!built) { if (pop) pop.catch(() => { /* already failed */ }); return; }
      if (!asyncP) {
        commit(pipes);
        if (pop) {
          pop.then((err) => {
            if (err && core.device === dev) fail(err.message || err);
          }, () => { /* device lost: nothing to close */ });
        }
        return;
      }
      const names = Object.keys(pipes);
      Promise.all([pop ? pop.catch(() => null) : null, Promise.all(names.map((k) => pipes[k]))]).then(([err, list]) => {
        if (core.device !== dev || core.lost) { fail("device replaced while it compiled"); return; }
        if (err) { fail(err.message || err); return; }
        const r = {};
        names.forEach((k, j) => { r[k] = list[j]; });
        commit(r);
        if (core.onPostReady) core.onPostReady();
      }, (e) => {
        if (core.device !== dev) return;
        if (core.onPipeRejected) core.onPipeRejected("post", e);
        fail((e && e.message) || e);
      });
    }
    function _retireSpatial(buffer) {
      if (!buffer) return;
      try { buffer.destroy(); } catch (_) { /* already lost */ }
      if (core.sgsrUBO === buffer) { core.sgsrUBO = null; core.pSGSR = null; core._sgsrGather = false; }
    }

    function _ensureSpatial() {
      if (core._sgsrTried || core.WGX_MINIMAL || !core.Post) return !!(core.pSGSR && core.sgsrUBO);
      core._sgsrTried = true;
      // SGSR1 best-effort: a failed variant must NOT kill the post chain.
      // Prefer native textureGather unless a player pins the 4-tap A/B.
      try {
        let forceTap = false;
        try { forceTap = localStorage.getItem("apex26.spatialUpscaleGather") === "0"; } catch (_) { /* blocked */ }
        core.pSGSR = null; core._sgsrGather = false;
        const variants = [];
        if (!forceTap && core.Post.SGSR_GATHER) variants.push({ code: core.Post.SGSR_GATHER, gather: true });
        if (core.Post.SGSR) variants.push({ code: core.Post.SGSR, gather: false });
        if (!variants.length) return false;
        core.sgsrUBO = core.device.createBuffer({ size: core.Post.SGSR_UNIFORM_BYTES, usage: core.UCD });
        _trySgsr(variants, 0);
      } catch (_) { _retireSpatial(core.sgsrUBO); core.pSGSR = null; core._sgsrGather = false; }
      return !!(core.pSGSR && core.sgsrUBO);
    }

    // Build variant i; on failure fall through to i + 1 (gather → 4-tap).
    // createShaderModule / createRenderPipeline never THROW on a WGSL or
    // validation error — they return an invalid object and report a GPUError
    // (https://www.w3.org/TR/webgpu/#errors-and-debugging) — so the try/catch
    // that used to pick the 4-tap fallback could never fire (until 2026-10-04),
    // and a gather module WebKit refused would have been bound anyway. The
    // build now runs inside a "validation" error scope and a variant is
    // committed only when it pops null; until then pSGSR stays null and
    // wantSpatialUpscale() keeps the canvas at render size (fail closed). A
    // device without error scopes (the unit-test mock) keeps the old sync path.
    function _trySgsr(variants, i, buffer = core.sgsrUBO) {
      if (i >= variants.length) { _retireSpatial(buffer); Log.warn("gfx", "WGX SGSR: no variant compiled — spatial upscale stays off"); return; }
      const v = variants[i], dev = core.device;
      const commit = (pipe) => {
        core.pSGSR = pipe; core._sgsrGather = v.gather;
        if (core.onSpatialReady) core.onSpatialReady();
      };
      const scoped = typeof dev.pushErrorScope === "function" && typeof dev.popErrorScope === "function";
      if (!scoped) {
        let pipe = null;
        try { pipe = core.fsPipe(v.code, core.presentFormat, null); } catch (_) { pipe = null; }
        if (pipe) { core.pSGSR = pipe; core._sgsrGather = v.gather; } else _trySgsr(variants, i + 1, buffer);
        return;
      }
      dev.pushErrorScope("validation");
      let pipe = null;
      try { pipe = core.fsPipe(v.code, core.presentFormat, null); } catch (_) { pipe = null; }
      dev.popErrorScope().then((err) => {
        if (core.device !== dev || core.sgsrUBO !== buffer) { _retireSpatial(buffer); return; }   // the device was replaced while it compiled
        if (pipe && !err) { commit(pipe); return; }
        Log.warn("gfx", "WGX SGSR " + (v.gather ? "gather" : "4-tap") + " variant failed: " + ((err && err.message) || "threw"));
        _trySgsr(variants, i + 1, buffer);
      }, () => {
        if (core.device !== dev || core.sgsrUBO !== buffer) { _retireSpatial(buffer); return; }
        _trySgsr(variants, i + 1, buffer);
      });
    }

    return {
      buildPost: _buildPost,
      ensureSpatial: _ensureSpatial,
    };
  }

  return { init };
})();
Object.freeze(WGXPost);
