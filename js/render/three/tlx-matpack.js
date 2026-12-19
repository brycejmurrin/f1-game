/* Apex 26 — TLXMatPack: the baked PBR material pack carved out of tlx.js (#7875 PR B2, #7335 P3): the 1×1×17
 * placeholder arrays tsl-lit binds at factory time, the layer readback (Assets.readLayerBytes / readLayerBytesAsync,
 * the 2d fallback), createTextureArray, setMaterialMaps (the pending-token hold and owned-texture release) and
 * materialMapState. tlx.js keeps the lit factory and hands these three methods on as backend members.
 * create(env): env = { THREE, arrayNearest: the _arrayNearest verdict, anisotropy: () => the material-array
 * anisotropy, lit: () => the live lit factory or null }. State is per instance. Loads before tlx.js (DEFERRED.three).
 * __apex.matTex(0) is unchanged: it scales the bound pack's mix in tsl-lit, not here. */
"use strict";

const TLXMatPack = (function () {
  function create(env) {
    const THREE = env.THREE, _arrayNearest = env.arrayNearest, materialArrayAnisotropy = env.anisotropy, litOf = env.lit;
    // Baked PBR material arrays (js/render/shared/assets.js)
    // Created as 1×1×N mid-grey PLACEHOLDERS (N = Assets.MAT_SLOTS, 14: #13669) before the lit factory runs,
    // because tsl-lit.js binds its texture nodes once at factory time and the
    // asset pack loads asynchronously long after. setMaterialMaps() below
    // swaps the real DataArrayTextures onto those same nodes — the identical
    // shared-node .value trick the env cube uses. Guarded: if the placeholder
    // cannot be built, ctx.matMaps stays null and tsl-lit compiles the baked
    // path out entirely, leaving TLX exactly as it renders today.
    // matPlace* are NEVER disposed (nodes always have a complete texture);
    // matOwned* are the pack textures Assets handed over — freed on replace
    // or unload so a tier swap cannot leak a full pack (GLX parity).
    // One layer per baked MAT slot (#13669), not per MAT id.
    const SLOTS = 14;   // = Assets.MAT_SLOTS
    let matMaps = null;
    let matPlaceAlbedo = null, matPlaceNormal = null;
    let matOwnedAlbedo = null, matOwnedNormal = null;
    try {
      const grey = (v) => {
        const d = new Uint8Array(SLOTS * 4);
        for (let i = 0; i < SLOTS; i++) { d[i * 4] = v[0]; d[i * 4 + 1] = v[1]; d[i * 4 + 2] = v[2]; d[i * 4 + 3] = 255; }
        const t = new THREE.DataArrayTexture(d, 1, 1, SLOTS);
        t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType;
        t.colorSpace = THREE.NoColorSpace;   // no-sRGB calibration invariant
        // SAMPLING STATE IS COMPILED IN. three r185's WGSLNodeBuilder
        // decides the ACCESS MODE of a texture node from the texture bound at
        // program-build time: isUnfilterable() is true for a Nearest/Nearest
        // texture (the DataTexture default), and an unfilterable texture is
        // emitted as `textureLoad(tex, clamp(floor(uv * dims)), layer, 0)` —
        // integer texel, mip 0, and the placeholder's ClampToEdge wrap baked
        // into `tsl_coord_clampS_clampT_2d`. setMaterialMaps() only swaps
        // `.value`; the program text never changes. With the defaults here
        // every baked-material fragment more than one tile from the origin
        // read the layer's EDGE texel on the WebGPU path: flat-toned asphalt,
        // grass and walls — the "see-through / unlit track" reports from
        // phones on THREE.JS (dumped WGSL: artifacts/wgsl-dump-iphone). The
        // WebGL backend emits `texture()` regardless of filter, which is why
        // three-WebGL2 never showed it. These MUST equal createTextureArray()
        // below so the compiled program is a repeat-wrapped, mipmapped
        // `textureSample` (tests/unit/gfx-backend-canary.test.mjs pins it).
        if (!_arrayNearest) {
          t.wrapS = t.wrapT = THREE.RepeatWrapping;
          t.minFilter = THREE.LinearMipmapLinearFilter;
          t.magFilter = THREE.LinearFilter;
          t.generateMipmaps = true;
          t.anisotropy = materialArrayAnisotropy();
        }
        t.needsUpdate = true;
        return t;
      };
      matPlaceAlbedo = grey([128, 128, 128]);
      matPlaceNormal = grey([128, 128, 255]);
      matMaps = { albedo: matPlaceAlbedo, normal: matPlaceNormal };
    } catch (_) { matMaps = null; matPlaceAlbedo = matPlaceNormal = null; }

    /** Read the raw (un-colour-managed, un-premultiplied) pixels of each
     * pack layer into `data` through Assets.readLayerBytes (one scratch
     * WebGL2 context, shared with WGX) — byte-parity with GLX's
     * texSubImage3D upload; see createTextureArray for why a 2d canvas
     * cannot do this. Falls back to the 2d round-trip only for layers the
     * WebGL2 readback could not write (better a colour-shifted pack than
     * none). Returns the number of layers written. */
    function readbackTextureLayers(size, images, n, data) {
      const expected = [];
      for (let i = 0; i < n; i++) if (images[i]) expected.push(i);
      let done = [];
      try {
        if (typeof Assets !== "undefined" && Assets.readLayerBytes) done = Assets.readLayerBytes(size, images, n, data);
      } catch (_) { done = []; }
      let filled = done.length;
      const have = new Set(done), c2d = { ctx: null };
      for (let i = 0; i < n; i++) {
        if (!images[i] || have.has(i)) continue;
        const r = fill2dLayer(c2d, size, images[i], i, data);
        if (r < 0) return 0;          // no 2d context: a partial pack is no pack (see below) — Assets retries
        filled += r;
      }
      // A partially readable pack is not a usable pack.  Returning a
      // texture with zero-filled pages makes missing materials look valid
      // and prevents Assets.load() from clearing its in-flight promise so a
      // later retry can recover after a transient readback failure.
      return filled === expected.length ? filled : 0;
    }
    // The 2d round-trip for one layer the WebGL2 readback refused: 1 written, 0 a bad layer, -1 no 2d context.
    function fill2dLayer(c2d, size, img, i, data) {
      try {
        if (!c2d.ctx) {
          const cv2 = (typeof OffscreenCanvas !== "undefined")
            ? new OffscreenCanvas(size, size)
            : Object.assign(document.createElement("canvas"), { width: size, height: size });
          c2d.ctx = cv2.getContext("2d", { willReadFrequently: true });
          if (!c2d.ctx) return -1;
        }
        c2d.ctx.clearRect(0, 0, size, size);
        c2d.ctx.drawImage(img, 0, 0, size, size);
        data.set(c2d.ctx.getImageData(0, 0, size, size).data, i * size * size * 4);
        return 1;
      } catch (_) { return 0; /* one bad layer must not sink the pack (GLX parity) */ }
    }
    // P4 for TLX (#2149): the layer bytes come back through Assets.readLayerBytesAsync (PIXEL_PACK_BUFFER + fence)
    // instead of 34 blocking readPixels — WGX's path (wgx.js createTextureArray; 126 ms mid-race on the macOS
    // census). apex26.tlxPackAsync=0 is the kill switch back to readbackTextureLayers.
    let _packAsync = true;
    _packAsync = TLXUtil.latchOn("apex26.tlxPackAsync");
    let _matBindGen = 0;
    // Membership protects a token shared with a newer request. Do not retain failed
    // arrays here: three.dispose() releases GPU storage but leaves image.data intact.
    let _matRequested = new WeakSet();

    return {
      maps: matMaps,   // the placeholders tsl-lit binds at factory time (null: the baked path compiles out)
      // Baked material arrays — the GLX.createTextureArray counterpart
      // `images` is sparse, indexed by array slot (Assets.MAT_SLOT, #13669). three needs RAW pixels for a
      // DataArrayTexture, so each ImageBitmap is read back once through a
      // scratch WebGL2 context; GLX can hand the bitmap straight to
      // texSubImage3D, which is why this readback lives here and not in
      // js/render/shared/assets.js. Returns null on any failure — the caller then
      // keeps the procedural look.
      //
      // WHY WEBGL AND NOT A 2D CANVAS: drawImage()+getImageData() is
      // colour-MANAGED — the 2d canvas converts the PNG's tagged pixels into
      // its own working space, and on the shipped pack that conversion
      // recentres every texel toward mid-grey (MEASURED 2026-08-17, asphalt
      // layer 16: raw upload meanR 106.5, 2d round-trip meanR 128.2). The
      // shader blends `albedo * tex.rgb * 2.0`, so 128 is exactly a no-op:
      // the whole pack silently disappeared on this backend while
      // materialMapState() reported it live. A WebGL upload with
      // UNPACK_COLORSPACE_CONVERSION/PREMULTIPLY off + readPixels returns
      // the same bytes GLX samples.
      createTextureArray(size, images, layers) {
        if (!size || !images) return null;
        try {
          const n = layers || SLOTS;
          const page = size * size * 4;
          // #7885 m3: the page-thread byte decode (Assets) is one contiguous buffer with slot i at page i (packPix).
          // Take it as the array's data rather than allocating and copying every page (~4.4 MB a strip at 256 px).
          const pp = images.packPix;
          const packed = !!(pp && ArrayBuffer.isView(pp) && pp.BYTES_PER_ELEMENT === 1 && pp.length >= page * n &&
            images.every((img, i) => !img || (img.buffer === pp.buffer && img.byteOffset === pp.byteOffset + i * page && img.length >= page)));
          let data = packed ? pp.subarray(0, page * n) : new Uint8Array(page * n);
          // Readback overwrites every supplied page. Only absent material IDs need neutral RGBA.
          let expected = 0;
          for (let layer = 0; layer < n; layer++) {
            if (images[layer]) { expected++; continue; }
            const start = layer * page, end = start + page;
            data.fill(128, start, end);
            for (let i = start + 3; i < end; i += 4) data[i] = 255;
          }
          // Async first (P4): the token comes back at once with `pending` and `ready` (true = filled and
          // uploadable; false = nothing landed, or freed in flight). needsUpdate waits for every layer, and
          // setMaterialMaps holds a pending token back, so no frame samples a half-filled array.
          let filled = 0;
          const c2d = { ctx: null };
          const job = !packed && _packAsync && typeof Assets !== "undefined" && Assets.readLayerBytesAsync
            ? Assets.readLayerBytesAsync(size, images, n, data, (i, bytes) => {
              if (bytes) filled++;
              else if (images[i] && fill2dLayer(c2d, size, images[i], i, data) > 0) filled++;   // refused: 2d, sync
            }) : null;
          if (!job) { filled = packed ? expected : readbackTextureLayers(size, images, n, data); images = null; }   // copied (or owned): the strip may go
          if (!job && !filled) return null;
          const t = new THREE.DataArrayTexture(data, size, size, n); t.__tlxScope = (typeof TLXShaders !== "undefined" && TLXShaders.memScope ? TLXShaders.memScope.current() : "boot");
          t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType;
          t.colorSpace = THREE.NoColorSpace;
          t.wrapS = t.wrapT = THREE.RepeatWrapping;   // these tile across a circuit
          t.minFilter = THREE.LinearMipmapLinearFilter;
          t.magFilter = THREE.LinearFilter;
          t.generateMipmaps = true;
          t.anisotropy = materialArrayAnisotropy();
          // three keeps texture.image.data for the texture's life (~4.4 MB a map at the shipped 256 px, ~36 MB at
          // 512). Drop it once the first upload has run; the dims stay so a later size query still answers. A context
          // loss reloads the page, so nothing re-reads the bytes. (createTexture's releaseTexSource, for arrays.)
          // The readback callback, settle and the dispose listener share one closure context: `data` and the
          // caller's decoded layers (`images`, ~4.3 MB a strip) stay reachable for the texture's life unless
          // nulled here (measured 17 MB for the two strips at the shipped 256 px).
          const letGo = () => { data = null; images = null; };
          t.onUpdate = (tex) => { tex.onUpdate = null; tex.image = { data: null, width: size, height: size, depth: n }; };
          const dropImage = t.onUpdate;
          t.onUpdate = (tex) => { dropImage(tex); letGo(); };
          if (!job) { t.needsUpdate = true; return t; }
          t.pending = true;
          t.addEventListener("dispose", () => { t._freed = true; });   // freeTexture / a superseding bind
          const settle = () => {
            t.pending = false;
            if (t._freed) { letGo(); return false; }
            if (!filled || filled !== expected) { t.dispose(); letGo(); return false; }
            // Every layer is in `data` (readLayerBytesAsync notifies each one before it resolves), so the decoded
            // strip (~4.3 MB) goes now, not at the first GPU upload; `data` stays until onUpdate.
            images = null;
            t.needsUpdate = true;
            return true;
          };
          t.ready = job.then(settle, () => { filled = 0; return settle(); });
          return t;
        } catch (_) { return null; }
      },
      // Swap the loaded arrays onto tsl-lit's shared texture nodes (a .value
      // assignment, never a material rebuild) and push the per-layer world
      // scales. A falsy `maps` zeroes the scales AND restores the placeholders
      // after disposing any owned pack textures — GLX deleteTexture parity.
      setMaterialMaps(maps) {
        const lit = litOf();
        if (!lit || !lit.setMaterialMaps) return;
        // P4: a token still filling is held back (the procedural look stays bound) and bound once ready; a newer
        // call supersedes the wait, and the never-bound tokens it held are freed instead (WGX parity).
        const gen = ++_matBindGen;
        _matRequested = new WeakSet(maps ? [maps.albedo, maps.normal].filter(Boolean) : []);
        const waits = maps ? [maps.albedo, maps.normal].filter((t) => t && t.pending && t.ready).map((t) => t.ready) : [];
        if (waits.length) {
          Promise.all(waits).then(() => {
            const live = (t) => !!(t && !t.pending && !t._freed);
            const a = live(maps.albedo) ? maps.albedo : null, nn = live(maps.normal) ? maps.normal : null;
            if (gen !== _matBindGen || !a) {
              for (const t of new Set([a, nn])) {
                // A caller may have reused part of the live pack. Only bindNow retires it.
                if (!t || t === matOwnedAlbedo || t === matOwnedNormal) continue;
                if (gen === _matBindGen || !_matRequested.has(t)) t.dispose();
              }
              return;
            }
            bindNow(Object.assign({}, maps, { albedo: a, normal: nn }));
          });
          return;
        }
        bindNow(maps);
        function bindNow(maps) {
          // A caller re-passing a texture it already handed over must not have
          // it disposed under the new binding (assets.js always builds fresh
          // arrays; webbake/__apex/tests need not).
          function releaseOwned(keep) {
            const kept = new Set();
            if (keep) {
              if (keep.albedo) kept.add(keep.albedo);
              if (keep.normal) kept.add(keep.normal);
            }
            const seen = new Set();
            for (const t of [matOwnedAlbedo, matOwnedNormal]) {
              if (!t || seen.has(t) || kept.has(t)) continue;
              seen.add(t);
              TLXUtil.safeDispose(t);   // already disposed
            }
            matOwnedAlbedo = null;
            matOwnedNormal = null;
          }
          releaseOwned(maps);
          if (!maps) {
            // Restore placeholder .value bindings and zero scales.
            if (matPlaceAlbedo || matPlaceNormal) {
              lit.setMaterialMaps({
                albedo: matPlaceAlbedo, normal: matPlaceNormal,
              });
            } else {
              lit.setMaterialMaps(null);
            }
            return;
          }
          if (maps.albedo) matOwnedAlbedo = maps.albedo;
          if (maps.normal) matOwnedNormal = maps.normal;
          // A map the new pack lacks (an albedo-only pack) must rebind the
          // placeholder: lit.setMaterialMaps skips a falsy slot, which left
          // the node sampling the texture releaseOwned() just disposed.
          if ((!maps.albedo && matPlaceAlbedo) || (!maps.normal && matPlaceNormal)) {
            lit.setMaterialMaps(Object.assign({}, maps, {
              albedo: maps.albedo || matPlaceAlbedo, normal: maps.normal || matPlaceNormal,
            }));
          } else {
            lit.setMaterialMaps(maps);
          }
        }
      },
      materialMapState() {
        const lit = litOf();
        const sc = (lit && lit.uniforms && lit.uniforms.matTexScale && lit.uniforms.matTexScale.array) || [];
        return {
          albedo: !!matOwnedAlbedo, normal: !!matOwnedNormal,
          layers: Array.from(sc).reduce((n, s) => n + (s > 0 ? 1 : 0), 0),
          scales: Array.from(sc),
        };
      },
      ownedAlbedo: () => matOwnedAlbedo,
    };
  }
  return { create };
})();
Object.freeze(TLXMatPack);
