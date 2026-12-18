/* Apex 26 — TLXXr: the WebXR Phase 0 binding carved out of tlx.js (#7875 PR B3, #7335 P3): the XRWebGLLayer
 * attach / detach with its generation guard, the IWER null-framebuffer remap, foveation, the renderer.info
 * snapshot, one eye's matrices onto the camera, and the per-eye stereo loop. tlx.js keeps the backend members
 * (attachXrSession, presentXR, …) as one-line forwards, the post-chain swap in presentXR and the eye's draw.
 * Seated stereo via XRWebGLLayer on the WebGL2 backend. Intentionally NOT three.xr / setAnimationLoop /
 * ArrayCamera: those overwrite the user camera and route post to the mono camera (Renderer isOutputTarget).
 * game.js feeds per-eye matrices; XrBoot.onFrame → tickBody drives frames from session.requestAnimationFrame
 * and presentXR rebinds the camera + viewport per eye. Post / soft-blit stay off while presenting. Closest three
 * example for the forceWebGL path is webgpu_xr_native_layers; we still skip XRManager for matrix control. Do not
 * enable multiview (three #32538 / #32151).
 * create(env): env = { renderer, isWebGPU (tlx.js's one isWebGPU()), canvas, camera, gl: () => the WebGL2 context or null, remapClipDepth(out, proj),
 * setActive(on): mirrors the layer into tlx.js's _xrActive (resize, photo focus and TAA jitter skip on it) }.
 * State is per instance. Loads before tlx.js (DEFERRED.three). */
"use strict";

const TLXXr = (function () {
  function create(env) {
    const renderer = env.renderer, canvas = env.canvas, camera = env.camera, glOf = env.gl;
    const remapClipDepth = env.remapClipDepth, setActive = env.setActive;
    const projGpu = new Float32Array(16);
    let layer = null, session = null, eyes = null, generation = 0, swapped = null;
    const api = {
      presenting() { return !!session; },
      layer() { return layer; },
      session() { return session; },
      /** True when this TLX instance owns a WebGL2 context usable for XRWebGLLayer. */
      capable() { return !!glOf(); },
      async attach(s) {
        // A second attach with no detach between would overwrite swapped.orig with the substitute Map and lose the
        // saved ratio/size; undo the first one here (xr-session.js guards it today, this module did not, #12700).
        if (swapped) api.detach();
        const gen = ++generation;
        const gl = glOf();
        if (!gl) throw new Error("TLX XR needs the WebGL2 backend (apex26.tlxForceGL=1)");
        // Flat boot omits xrCompatible; make the context XR-ready only here
        // (same as three XRManager.setSession → backend.makeXRCompatible).
        if (typeof gl.makeXRCompatible === "function") {
          try { await gl.makeXRCompatible(); } catch (_) { /* already compatible */ }
        }
        if (gen !== generation) return null;
        if (typeof XRWebGLLayer === "undefined") throw new Error("XRWebGLLayer missing");
        const l = new XRWebGLLayer(s, gl, { antialias: false, alpha: false });
        await s.updateRenderState({ baseLayer: l });
        if (gen !== generation) return null;
        layer = l;
        session = s;
        setActive(true);
        // IWER returns XRWebGLLayer.framebuffer === null. three r186
        // WebGLState.drawBuffers keys a WeakMap by the FBO and throws
        // "Invalid value used as weak map key" every frame → blank canvas.
        // Real Quest FBOs are non-null; this remap is emulation-only
        // (docs/notes/XR-QUEST-ON-DEVICE.md; spike-support research A2).
        if (l.framebuffer == null) {
          try {
            const st = renderer.backend && renderer.backend.state;
            if (st && st.currentDrawbuffers instanceof WeakMap) {
              swapped = { st, orig: st.currentDrawbuffers };   // detach() restores it
              st.currentDrawbuffers = new Map();
              try { Log.info("gfx", "TLX XR: IWER null framebuffer — remapped currentDrawbuffers to Map"); } catch (_) { /* */ }
            }
          } catch (_) { /* best-effort */ }
          try {
            let ratio, w = 0, h = 0;
            try { if (typeof renderer.getPixelRatio === "function") ratio = renderer.getPixelRatio(); } catch (_) { /* */ }
            try {
              if (typeof renderer.getSize === "function") {
                const box = { set(x, y) { this.w = x; this.h = y; return this; }, w: 0, h: 0 };
                const out = renderer.getSize(box);
                w = box.w || (out && (out.width || out.x)) || 0;
                h = box.h || (out && (out.height || out.y)) || 0;
              }
            } catch (_) { /* */ }
            renderer.setPixelRatio(1);
            const fw = l.framebufferWidth || (canvas && canvas.width) || 0;
            const fh = l.framebufferHeight || (canvas && canvas.height) || 0;
            if (fw > 0 && fh > 0) renderer.setSize(fw, fh, false);
            if (ratio != null || (w > 0 && h > 0)) {
              if (!swapped) swapped = {};
              if (ratio != null) swapped.ratio = ratio;
              if (w > 0 && h > 0) swapped.size = { w, h };
            }
          } catch (_) { /* */ }
        }
        try { Log.info("gfx", "TLX XRWebGLLayer attached"); } catch (_) { /* */ }
        return l;
      },
      detach(forSession) {
        if (forSession != null && session !== forSession) return;
        generation++;
        if (swapped) {
          if (swapped.st) swapped.st.currentDrawbuffers = swapped.orig;
          const ratio = swapped.ratio, size = swapped.size;
          swapped = null;
          if (ratio != null) { try { renderer.setPixelRatio(ratio); } catch (_) { /* */ } }
          if (size) { try { renderer.setSize(size.w, size.h, false); } catch (_) { /* */ } }
        }
        layer = null;
        session = null;
        eyes = null;
        setActive(false);
      },
      /** XRWebGLLayer.fixedFoveation (0 = full res, 1 = max). Device-only effect. */
      setFoveation(v) {
        if (!layer || !("fixedFoveation" in layer)) return false;
        const n = Math.max(0, Math.min(1, +v || 0));
        try { layer.fixedFoveation = n; return true; } catch (_) { return false; }
      },
      getFoveation() {
        if (!layer || !("fixedFoveation" in layer)) return null;
        try { return layer.fixedFoveation; } catch (_) { return null; }
      },
      /** three.js renderer.info.render snapshot for chrome://inspect / OVR Metrics pairing. */
      info() {
        const r = renderer && renderer.info && renderer.info.render;
        if (!r) return { calls: null, triangles: null, points: null, lines: null };
        return { calls: r.calls, triangles: r.triangles, points: r.points, lines: r.lines };
      },
      /** Apply one eye's matrices to the three camera (same path as begin). */
      applyEye(eye) {
        if (!eye) return;
        const _wgpu = env.isWebGPU();
        if (eye.proj && eye.view) {
          if (_wgpu) {
            remapClipDepth(projGpu, eye.proj);
            camera.projectionMatrix.fromArray(projGpu);
          } else {
            camera.projectionMatrix.fromArray(eye.proj);
          }
          camera.matrixWorldInverse.fromArray(eye.view);
          camera.matrixWorld.copy(camera.matrixWorldInverse).invert();
          camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
          if (eye.eye) camera.position.set(eye.eye[0], eye.eye[1], eye.eye[2]);
        }
      },
      /** Latch the eyes for the one present() fn runs (presentXR), cleared after even if it throws. */
      withEyes(list, fn) {
        eyes = list && list.length ? list : null;
        try { return fn(); } finally { eyes = null; }
      },
      /** The stereo pass: false when no eyes are latched (paintCanvas draws flat), else draws every eye through
       * drawEye(ei) into the layer and returns true. w, h: the flat viewport restored afterwards. */
      paint(drawEye, w, h) {
        if (!(eyes && eyes.length && layer)) return false;
        const gl = glOf();
        // Real headset: bind the layer FBO. IWER: framebuffer is null →
        // default framebuffer (canvas); currentDrawbuffers was remapped
        // in attach so three's WeakMap path does not throw.
        if (gl && layer.framebuffer) {
          try { gl.bindFramebuffer(gl.FRAMEBUFFER, layer.framebuffer); } catch (_) { /* */ }
        }
        renderer.setRenderTarget(null);
        for (let ei = 0; ei < eyes.length; ei++) {
          const eye = eyes[ei];
          // Skip zero-width views (IWER mono right eye) — nothing to draw.
          const vp = eye.viewport;
          if (vp && !(vp.width > 0 && vp.height > 0)) continue;
          api.applyEye(eye);
          if (vp && typeof renderer.setViewport === "function") {
            renderer.setViewport(vp.x, vp.y, vp.width, vp.height);
          } else if (vp && gl) {
            gl.viewport(vp.x, vp.y, vp.width, vp.height);
          }
          drawEye(ei);
        }
        try { renderer.setViewport(0, 0, w, h); } catch (_) { /* */ }
        if (gl && layer.framebuffer) {
          try { gl.bindFramebuffer(gl.FRAMEBUFFER, null); } catch (_) { /* */ }
        }
        return true;
      },
    };
    return api;
  }
  return { create };
})();
Object.freeze(TLXXr);
