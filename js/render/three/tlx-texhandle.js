/* Apex 26 — TLXTexHandle: the backend's texture-handle methods (createTexture, uploadTexture, refillTexture), carved
 * verbatim out of tlx.js (#9718 m1, #7151). TLX.create hands the three methods back onto its backend object under the
 * same keys, so gfx callers do not change. No three.js at eval: TLX.create calls create() once the pool exists, so
 * this file loads before tlx.js (DEFERRED.three + DEFERRED_EDGES).
 * create({ THREE, renderer, pool, releaseTexSource, isMobile }): `renderer()` returns the live three renderer
 * (a `let` in TLX.create, so a getter); `pool` is the TLXTexPool instance (take / stat / isBitmap). */
"use strict";

const TLXTexHandle = (function () {
  function create(env) {
    const THREE = env.THREE, rendererOf = env.renderer, releaseTexSource = env.releaseTexSource;
    const isMobile = env.isMobile;
    const takePooledTexture = env.pool.take, _texStat = env.pool.stat, _isBitmap = env.pool.isBitmap;
    return {
      createTexture(src, opts) {
        const renderer = rendererOf();
        // A same-size pooled texture already has the settings below.
        const canvasSource = typeof src?.getContext === "function";
        let t = takePooledTexture(src);
        if (t) {
          t.image = src; _texStat.reused++;
          t.matrixAutoUpdate = !canvasSource;   // pool kinds distinguish bitmaps, not canvases from images: set both ways (#14203 m1)
        } else {
          t = new THREE.Texture(src); _texStat.made++;
          // Canvas atlas UVs belong to geometry/shaders. Source changes leave this matrix intact.
          if (canvasSource) { t.updateMatrix(); t.matrixAutoUpdate = false; }
        }
        t.__tlxScope = (typeof TLXShaders !== "undefined" && TLXShaders.memScope ? TLXShaders.memScope.current() : "boot");   // a pooled texture takes the NEW scope
        // Borrow sources by default. A caller-created bitmap must stay open
        // for three's flipY checks/reuploads, then close when its texture dies
        // (or is retired to the pool: retireTexture calls the same release).
        t.__tlxRelease = null;
        if (opts && typeof opts.disposeSource === "function") {
          const disposeSource = opts.disposeSource;
          const release = () => {
            t.removeEventListener("dispose", release);
            if (t.__tlxRelease === release) t.__tlxRelease = null;
            try { disposeSource(src); } catch (_) { /* keep GPU disposal running */ }
          };
          t.addEventListener("dispose", release);
          t.__tlxRelease = release;
        }
        // The size its GPU copy is allocated at (.image becomes a 1x1 stand-in
        // after upload) and the source kind: what a later source must match.
        if (src && src.width > 0 && src.height > 0) { t.__tlxPoolW = src.width; t.__tlxPoolH = src.height; t.__tlxPoolBmp = _isBitmap(src); }
        t.flipY = true;                       // GLX uploads UNPACK_FLIP_Y
        // Final sampler before eager upload releases the canvas: a later
        // needsUpdate would otherwise re-upload the 1x1 source stand-in.
        // Never lower a reused player's sampler when an AI borrows it.
        const anisotropy = opts && Number.isFinite(opts.anisotropy) ? Math.max(4, Math.min(16, opts.anisotropy)) : 4;
        if (!(t.anisotropy >= anisotropy)) t.anisotropy = anisotropy;
        t.colorSpace = THREE.NoColorSpace;    // no-sRGB calibration invariant
        t.premultiplyAlpha = true;            // decal atlas: premultiplied, ONE/ONE_MINUS_SRC_ALPHA (GLX parity)
        // Drop the CPU source once three has copied it to the GPU (see
        // releaseTexSource). onUpdate fires inside three's updateTexture after
        // the upload and mip generation, on both the WebGPU and WebGL backends,
        // whether the upload came from uploadTexture() or the first draw.
        t.onUpdate = releaseTexSource;
        t.needsUpdate = true;
        // A pooled texture keeps its old __tlxUp: until releaseTexSource sees this full upload land, a subrect refill
        // would copy into the stale GPU texture and the queued upload would then cover it (#11341 R1).
        t.__tlxPend = true;
        // Phones: LiveryTex paints AI atlases on ONE scratch canvas even at
        // GRAPHICS HIGH (the player's atlas alone follows the memory tier).
        // (liverytex.js scratchAtlas) and GLX/WGX copy it inside createTexture.
        // three defers, so two atlas misses in one frame both uploaded the
        // second car's paint. Upload now, as GLX does, so the reuse is safe.
        if (isMobile) { try { renderer.initTexture(t); } catch (_) { /* first draw uploads it */ } }
        return { __tlx: true, tex: t };
      },
      // Upload a createTexture() handle NOW instead of at the first frame that
      // samples it. three defers every canvas, so the menu's first warm frame
      // pushed all ~22 livery atlases (+ mips) in one task (3.3 s on
      // SwiftShader, 2026-09-24); prepareMenuCarAssets calls this per car, 32 ms
      // apart. Feature-detected: GLX and WGX already upload in createTexture.
      uploadTexture(h) {
        const renderer = rendererOf();
        try { if (h && h.tex) renderer.initTexture(h.tex); } catch (_) { /* first draw uploads it */ }
      },
      // Re-fill a live handle's GPU texture from a repainted source of the SAME size and kind: the pool's
      // reuse (three re-uploads into the existing GPU texture when .version moves), without the create.
      // The garage's 1.5 s trace tick created one per tick: a fresh texture whenever its pool entry was gone.
      // false = the caller creates instead. Feature-detected: GLX has one too (#7550); WGX has none.
      // `at` {x, y}: src is a SUBRECT at that top-left pixel (#7945 m1, the garage's 256×128 trace): it uploads into its own
      // small texture that copyTextureToTexture copies in (three regenerates the mips); false = the caller refills in full.
      refillTexture(h, src, at) {
        const renderer = rendererOf();
        const t = h && h.tex;
        if (at) {
          const x = at.x | 0, y = at.y | 0, w = src ? src.width : 0, hh = src ? src.height : 0;
          // __tlxPend: a full refill's upload is still queued, and it would land over this copy: refill in full.
          if (!t || !t.__tlxUp || t.__tlxPend || !(w > 0 && hh > 0) || _isBitmap(src) || t.__tlxPoolBmp || typeof renderer.copyTextureToTexture !== "function"
              || x < 0 || y < 0 || x + w > t.__tlxPoolW || y + hh > t.__tlxPoolH) return false;
          let sub = t.__tlxSub;
          if (!sub || sub.image !== src) {
            if (sub) sub.dispose();
            sub = t.__tlxSub = Object.assign(new THREE.Texture(src), { flipY: true, premultiplyAlpha: true, colorSpace: THREE.NoColorSpace,
              generateMipmaps: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });   // the atlas's flags; a copy source only
          }
          sub.needsUpdate = true;
          // flipY: GPU rows run bottom-up on both backends, so the region's top-left pixel lands at H - y - h.
          renderer.copyTextureToTexture(sub, t, null, (t.__tlxSubAt || (t.__tlxSubAt = new THREE.Vector2())).set(x, t.__tlxPoolH - y - hh));
          return true;
        }
        if (!t || !src || src.width !== t.__tlxPoolW || src.height !== t.__tlxPoolH || _isBitmap(src) !== !!t.__tlxPoolBmp) return false;
        t.image = src;
        t.matrixAutoUpdate = typeof src.getContext !== "function";   // both ways, as createTexture's reuse (#14203 m1)
        t.onUpdate = releaseTexSource;
        t.needsUpdate = true;
        t.__tlxPend = true;   // releaseTexSource clears it once three uploads (#10301 m1)
        // A spare re-filled before its first draw (draft spares park and refill unseen) would otherwise mint its GPU
        // texture on whatever later edit first draws it: garage-livery-churn's one late 1024x1280 (v 11, r187).
        if (isMobile || !t.__tlxUp) { try { renderer.initTexture(t); } catch (_) { /* first draw uploads it */ } }
        return true;
      },
    };
  }
  return { create };
})();
Object.freeze(TLXTexHandle);
