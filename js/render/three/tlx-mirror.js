/* Apex 26 — TLXMirror: the rear-view mirror TARGET carved out of tlx.js (#7875 PR B, #7335 P3): the render
 * target's shape (A·W14: the scene pass's attachment list, so the mirror reuses the scene's programs), the WebGL2
 * discard list (A-P2) and the capped mip chain with the cockpit glass's LOD latch (A-H5, perf hunt 5 F1). The
 * mirror PASS (mirrorBegin/mirrorEnd, the warm, release) stays in tlx.js, which keeps mirRT / mirCam / _mirReady.
 * create(env): env = { THREE, TSL, renderer, isWebGPU (tlx.js's one isWebGPU()), post: () => the live post chain or null, rect: () => the HUD rect
 * [x, y, w, h] in 0..1 or null, viewSize: () => [cw, ch] the composite's pixel size }. State is per instance.
 * Loads before tlx.js (DEFERRED.three + DEFERRED_EDGES). */
"use strict";

const TLXMirror = (function () {
  function create(env) {
    const THREE = env.THREE, TSL = env.TSL, renderer = env.renderer, postOf = env.post;
    // A·W14: THE MIRROR SHARES THE SCENE PASS'S RENDER CONTEXT. With no MRT, every scene material built a
    // second program (WebGL2: a different fragment-output block) or pipeline (WebGPU: a different attachment
    // list) for the mirror alone, so the warm's mirror stage compiled the whole world again and the mirror's
    // draw warm built its pipelines again. With the mirror target shaped like post.sceneTarget() (attachments
    // "output" + "ssrTag", the tag's format chosen by the same rule as tlx-post.js) and drawn under the same
    // MRT node, the mirror reuses the scene's programs. The tag attachment is never sampled and keeps no mips;
    // the colour attachment, and so the mirror's pixels, are unchanged. Latched with the target, so a mirror
    // pass and its warm always agree with the target they draw into. ?tlxMirMrt=0 (DevFlags mirMrt, URL only):
    // the one-attachment target (the old way, the A/B lever).
    let mrtKnob = true;
    try { mrtKnob = typeof DevFlags === "undefined" || DevFlags.get("mirMrt") !== false; } catch (_) { /* no flags: on */ }
    const isMrt = (rt) => !!(rt && rt.textures && rt.textures.length > 1);
    const mrtWant = () => { const post = postOf(); return mrtKnob && !!(post && post.tagOn && post.tagOn() && TSL.mrt && renderer.setMRT); };
    function target(type, w, h, mrt) {
      // apex26.tlxMir11 / tlxTag8 (tlx-post.js PHONE FORMAT TRIMS): the scene's attachment formats, so the
      // two passes keep one pipeline key. The tag is built half-float first (a clone of attachment 0).
      const post = postOf();
      const tf = post && post.targetFormats ? post.targetFormats() : null;
      const c11 = !!(tf && tf.mir11) && type !== THREE.UnsignedByteType;
      if (type === THREE.UnsignedInt101111Type) type = THREE.HalfFloatType;
      const rt = new THREE.RenderTarget(w, h, {
        type, format: THREE.RGBAFormat, depthBuffer: true, count: mrt ? 2 : 1,
        generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter,
      });
      rt.texture.colorSpace = THREE.NoColorSpace;
      if (c11) { rt.texture.type = THREE.UnsignedInt101111Type; rt.texture.format = THREE.RGBFormat; }
      if (mrt && rt.textures && rt.textures[1]) {
        const bk = renderer.backend || {};
        rt.texture.name = "output";
        if (env.isWebGPU() || bk.drawBuffersIndexedExt) rt.textures[1].format = THREE.RedFormat;
        if (tf && tf.tag8) rt.textures[1].type = THREE.UnsignedByteType;
        rt.textures[1].name = "ssrTag";
        rt.textures[1].generateMipmaps = false;
        rt.textures[1].minFilter = THREE.NearestFilter; rt.textures[1].magFilter = THREE.NearestFilter;
        rt.textures[1].colorSpace = THREE.NoColorSpace;
      }
      return rt;
    }
    // A-P2: the attachments a WebGL2 mirror render may drop (depth, and the ssrTag of a mirror-shaped target).
    let invD = null, invDT = null;
    function inv(mrt) {
      const gl = renderer.backend && renderer.backend.gl;
      if (!gl) return null;
      if (!invD) { invD = [gl.DEPTH_ATTACHMENT]; invDT = [gl.DEPTH_ATTACHMENT, gl.COLOR_ATTACHMENT1]; }
      return mrt ? invDT : invD;
    }
    // A-H5 (perf hunt 4): THE MIRROR'S MIP CHAIN, CAPPED. three builds the
    // full chain on a mipmapped target — 9 levels for a 461 px mirror — and
    // regenerates it after every mirror render: one render pass per level on
    // WebGPU (6.35-7.1 of ~27 passes a frame on the macos census), one
    // generateMipmap on WebGL2. The HUD inset / PiP (tsl-post mirrorSample)
    // samples with the IMPLICIT LOD of a screen-space rect, log2(target px /
    // rect px) — ~1 at the SS=2 target — so it reads levels 0..ceil(that).
    // Textures.getMipLevels takes the level count from texture.mipmaps.length
    // when it is non-zero (storage and generation stop there), so the cap is
    // that array's length: apex26.tlxMirMips levels (default 3), raised to
    // ceil(log2 ratio + 0.25) + 1 (the highest level a trilinear tap at that
    // LOD can touch, with a quarter level of LOD-rounding slop; the rect's
    // derivatives are axis-aligned, so max-norm and length agree) when the
    // rect asks for more. IDENTICAL for the inset by construction.
    // THE COCKPIT GLASS (drawMirrorGlass) maps the target on a small,
    // foreshortened 3-D quad whose LOD is not bounded, so the first glass draw
    // latches the full chain for the session (unset knob); the glass frame
    // that latches it still reads the capped chain once (a camera cut into a
    // cockpit view). An explicit apex26.tlxMirMips=N caps under the glass too
    // (the A/B lever for that look); "0" = the full chain always (the old way).
    // Perf hunt 5 F1: the glass no longer latches the FULL chain (helmet is the
    // default camera, so the cap never applied: 9 levels, 8 passes a frame).
    // drawMirrorGlass bounds its true LOD each frame (PostCommon.mipFootprintLod)
    // and glassLod keeps the session max; unbounded (a triangle straddling the
    // eye plane, no CPU arrays) latches the full chain as before; tlxMirMips=0 is the A/B.
    let mipCap = 3, mipPinned = false, glassSeen = false, glassLod = -Infinity, glassInf = 0;
    try {
      const v = localStorage.getItem("apex26.tlxMirMips");
      if (v !== null && v !== "" && +v >= 0) { mipCap = Math.floor(+v); mipPinned = true; }
    } catch (_) { /* no storage: the default cap */ }
    const full = (w, h) => Math.floor(Math.log2(Math.max(w, h, 1))) + 1;
    const mipFull = () => glassSeen && !mipPinned && !(glassLod < Infinity);
    function levels(w, h) {
      const all = full(w, h);
      if (mipCap <= 0 || mipFull()) return all;
      let need = mipCap;
      if (glassSeen && !mipPinned) need = Math.max(need, Math.ceil(glassLod + 0.25) + 1);
      const r = env.rect();
      if (r) {
        const [cw, ch] = env.viewSize();
        const k = Math.max(w / Math.max(1, Math.round(r[2] * cw)), h / Math.max(1, Math.round(r[3] * ch)));
        need = Math.max(need, Math.ceil(Math.log2(k) + 0.25) + 1);   // the top level a trilinear tap can touch, +0.25 LOD of slop
      }
      return Math.min(all, need);
    }
    const levelsNow = (rt, w, h) => (rt && rt.texture.mipmaps.length) || full(w, h);
    function setLevels(rt, lv, w, h) {
      rt.texture.mipmaps = lv >= full(w, h) ? [] : Array.from({ length: lv }, () => ({}));
    }
    // drawMirrorGlass: the glass drew (the next prepare grows the chain to what it can sample). bounded():
    // the glass still asks for a per-frame LOD bound. noteGlass(l, arrays): that frame's bound (Infinity: none).
    // One unbounded frame is the camera and car out of step (measured: the frame after a jump() teleport); it
    // does not latch. Two in a row, NaN, or no arrays at all latch the full chain.
    function noteGlass(l, arrays) {
      if (l < Infinity) { glassInf = 0; glassLod = Math.max(glassLod, l); }
      else if (++glassInf >= 2 || !(l === l) || !arrays) glassLod = Infinity;
    }
    return {
      target, inv, isMrt, mrtWant, levels, levelsNow, setLevels, noteGlass,
      glassDrawn() { glassSeen = true; },
      bounded: () => glassLod < Infinity,
      // mirrorState()'s A-H5 rows, in their old key order.
      mipState: (rt) => ({ mips: rt ? levelsNow(rt, rt.width, rt.height) : 0, mipCap, mipFull: mipFull(), glassLod }),
    };
  }
  return { create };
})();
Object.freeze(TLXMirror);
