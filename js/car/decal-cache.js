/* Apex 26 — DecalCache: the DEFERRED 2048 livery atlas upgrade out of js/car/car-draw.js (#8015 m1, #7489 P6).
 * The player's (and a desktop EXTREME near rival's) preview atlas is swapped for its 2048x2560 build in an idle
 * slot: the scheduler and its pending / done / fail books, the ImageBitmap upload path and the grave that parks
 * a swapped-out preview until its last bind. LAZY_DECAL_CACHE (tools/manifest.cjs): off the boot wall (the
 * eagerScripts guard; the 2026-12-02 15:54Z lazy decision on #8036). car-draw.js keeps the eager LRU (cache, byte
 * trim, drop, sweep) and a stub schedulePlayerHiRes that opens the `decalCache` door (LazyBundles) on the first
 * desktop ask; until it lands the car draws its preview (what it drew before the idle slot anyway), and a failed
 * load asks again after a pause. A phone never asks: it keeps the preview (LiveryTex.IS_PHONE).
 *
 *   const hi = DecalCache.create({ G, Log, host });
 *   host: { has(key), get(key), set(key, tex, bytes), trim(keep), keyFor(team, num, isPlayer), livOf(team),
 *           crisp(tex), atlasBytes(canvas) } — the eager cache this upgrades in place.
 *   hi.schedule(team, num, key, rival) · hi.forget(key, tex) · hi.reap() · hi.graveBytes() · hi.pending (Map) · hi.done (Set)
 */
const DecalCache = (function () {
  "use strict";
  // Read with the session's backend: three and WebGPU flip in the copy, GLX takes the flip baked in.
  function liveryBitmapOpts(backend) {
    return backend === "three" || backend === "webgpu"
      ? { premultiplyAlpha: "premultiply" }
      : { imageOrientation: "flipY", premultiplyAlpha: "premultiply" };
  }
  function create(opts) {
    const { G, Log, host } = opts;
    const atlasBytes = host.atlasBytes;
    // A swapped-out preview stays alive until the frame's last bind (reap): each entry's bytes are its share of the trim.
    const _hiResGrave = [];   // { key, tex, bytes }
    const graveBytes = () => _hiResGrave.reduce((n, g) => n + g.bytes, 0);
    // The preview's size from the 2048 canvas and the tier it was painted at: no backend's handle carries a canvas (#16057).
    function previewBytes(canvas, rival) {
      if (!canvas || !LiveryTex.atlasDiv) return 0;
      const div = LiveryTex.atlasDiv(!rival, false, false, !!rival && LiveryTex.liveryHi());
      return atlasBytes({ width: canvas.width / div, height: canvas.height / div });
    }
    const _hiResPending = new Map(), _hiResDone = new Set();   // pending: key -> the kick that owns it
    // Two tries per key (a failure used to retry, a 2048 paint, every draw); invalidate forgets them.
    const HIRES_TRIES = 2, _hiResFail = new Map();
    const HIRES_IDLE_MAX_MS = 4000;   // then the 2048 runs, roomy idle slot or not
    function reapHiResGrave() {
      if (!_hiResGrave.length) return;
      if (G.gfx && G.gfx.freeTexture) {
        for (let i = 0; i < _hiResGrave.length; i++) G.gfx.freeTexture(_hiResGrave[i].tex);
      }
      _hiResGrave.length = 0;
    }
    // C-P3 (perf hunt 4): the idle slot only picked WHEN the 2048x2560 atlas uploaded — the upload itself
    // (WGX copyExternalImageToTexture from a canvas, GLX/TLX texImage2D with UNPACK_FLIP_Y + PREMULTIPLY
    // from a canvas) still blocked the main thread 45-100 ms once per race. Now the painted canvas goes
    // through createImageBitmap(), which does the orientation / premultiply conversion as its own step
    // and hands back a bitmap every backend's createTexture() uploads WITHOUT that conversion.
    //   GLX   : WebGL ignores UNPACK_FLIP_Y_WEBGL / UNPACK_PREMULTIPLY_ALPHA_WEBGL for an ImageBitmap
    //           source — the bitmap's own creation options apply instead (three's ImageBitmapLoader doc
    //           says the same of Texture.flipY / premultiplyAlpha) — so GLX gets the flip BAKED IN.
    //   TLX   : three flips in the copy (WebGPU: copyExternalImageToTexture flipY; WebGL: TextureNode's
    //           uv flip for `image instanceof ImageBitmap && flipY`), so it gets an UNFLIPPED bitmap.
    //   WGX   : copies with flipY:true itself, so it gets an UNFLIPPED bitmap too.
    // Premultiply is baked for all three (a premultiplied source is copied as-is by WebGPU and ignored-
    // flag by WebGL). GLX and WGX copy inside createTexture, so the bitmap is closed right after; three
    // keeps texture.image (its flipY uniform tests the instance), so on TLX it stays until the texture
    // is freed. Texel parity is the contract: tests/unit/livery-tier.test.mjs (APEX_LIVERY_PARITY=1) byte-diffs both paths in Chromium.
    // apex26.liveryAsync=0 restores the synchronous canvas upload.
    // Read per kick (one per race), so the knob needs no reboot and no boot-order dependency on the store.
    function liveryAsyncOn() {
      try { const v = G.store && G.store.get ? G.store.get("liveryAsync", 1) : 1; return !(v === 0 || v === "0" || v === false); } catch (_) { return true; }
    }
    // Promise<ImageBitmap> for the painted atlas, or null when the sync path must be taken.
    function liveryBitmap(canvas) {
      if (typeof createImageBitmap !== "function" || !liveryAsyncOn()) return null;
      try {
        const p = createImageBitmap(canvas, liveryBitmapOpts(G.gfx && G.gfx.backend));
        return p && typeof p.then === "function" ? p : null;
      } catch (_) { return null; }
    }
    function releaseAtlas(canvas, pinned) { if (canvas && LiveryTex.releaseAtlas) LiveryTex.releaseAtlas(canvas, pinned); }
    function closeBitmap(b) { try { if (b && typeof b.close === "function") b.close(); } catch (_) { /* already closed */ } }
    // `rival`: a near rival's own atlas key (planNearAtlases), upgraded in place the same way.
    function schedulePlayerHiRes(team, num, key, rival) {
      if (typeof LiveryTex === "undefined" || !LiveryTex.playerHiResDeferred) return;
      if (!LiveryTex.playerHiResDeferred(!!LiveryTex.IS_MOBILE)) return;
      // A PHONE keeps the 1024 preview even at GRAPHICS: HIGH (Bryce 2026-10-21, "Cap garage only"):
      // the 2048 upgrade was a ~21 MB ImageBitmap plus ~27 MB of GPU texture on an iOS jetsam budget.
      if (LiveryTex.IS_PHONE) return;
      if (_hiResDone.has(key) || _hiResPending.has(key) || (_hiResFail.get(key) || 0) >= HIRES_TRIES) return;
      // A live garage paint draft gives every edit a new key: the preview only, or each edit the idle slot
      // reached paid a 2048 paint and a ~26.7 MB upload. Save / cancel / leave clear it: the next draw upgrades once.
      if (G.livDraftOverride) return;
      // Resolved NOW, with the key (decalKeyFor embeds its id): a later idle slot built the livery
      // selected THEN and stored its pixels under this key (A -> B -> A).
      const livery = host.livOf(team), pickAt = G.teamIdx;
      // Re-checked after every await: the idle slot and the bitmap can both land after the garage moved on.
      const owns = () => _hiResPending.get(key) === kick   // dropped, maybe re-scheduled: the newer kick owns the key
        && host.has(key)                          // LRU / invalidate won the race
        && host.keyFor(team, num, !rival) === key           // livery changed since: its next draw re-schedules
        && G.teamIdx === pickAt;                            // browsed to another team: no 2048 for the one left behind
      const done = () => { if (_hiResPending.get(key) === kick) _hiResPending.delete(key); };
      const fail = (e) => {
        _hiResFail.set(key, (_hiResFail.get(key) || 0) + 1);
        Log.warn("gfx", "deferred hi-res decal atlas failed for " + key, e);
        done();
      };
      // `src` is the bitmap (async path) or the canvas itself (sync path / a refused bitmap).
      const finish = function (src, canvas) {
        const bitmap = src !== canvas ? src : null;
        let keep = false, next = null, installed = false;
        try {
          if (!owns()) return;
          const transfer = !!bitmap && G.gfx.backend === "three";
          next = host.crisp(G.gfx.createTexture(src, transfer ? { disposeSource: closeBitmap, anisotropy: 8 } : { anisotropy: 8 }));
          if (!next) throw new Error("no texture");   // keep the preview rather than cache a null over it
          keep = transfer;   // TLX owns this bitmap until Texture.dispose; GLX/WGX already copied it
          const prev = host.get(key);
          host.set(key, next, atlasBytes(canvas));
          installed = true;
          _hiResDone.add(key);
          if (prev && prev !== next) _hiResGrave.push({ key: key, tex: prev, bytes: previewBytes(canvas, rival) });
          if (typeof G.gfx.uploadTexture === "function") G.gfx.uploadTexture(next);
          host.trim(key);   // the swap grew this key's bytes
        } catch (e) {
          fail(e);   // the canvas is released once, in finally: a throw after the install must not free what the cached texture reads (#9439)
        } finally {
          if (bitmap && !keep) closeBitmap(bitmap);
          releaseAtlas(canvas, installed && !bitmap && !!(next && next.tex && next.tex.image === canvas));
          done();
        }
      };
      const kick = function () {
        let canvas = null;
        try {
          if (!owns() || G.livDraftOverride) { done(); return; }   // a kick queued before the draft opened
          if (!G.gfx || !G.gfx.createTexture) { done(); return; }
          canvas = LiveryTex.buildAtlas(team.id, livery, num, true, true);
          const bmp = liveryBitmap(canvas);
          if (!bmp) { finish(canvas, canvas); return; }
          // The kick keeps the key until finish(): a second draw must not schedule a twin.
          bmp.then(function (b) { finish(b, canvas); }, function (e) {
            Log.info("gfx", "livery bitmap refused, uploading the canvas: " + (e && e.message || e));
            finish(canvas, canvas);
          });
        } catch (e) {
          fail(e);
          releaseAtlas(canvas, false);
        }
      };
      _hiResPending.set(key, kick);
      // Bounded (#5796): a busy thread never offered 10 ms, and the 2048 never came.
      const since = Date.now();
      const enqueue = function () {
        if (typeof requestIdleCallback === "function") {
          requestIdleCallback(function (deadline) {
            if (!owns()) { done(); return; }
            const starved = !deadline || deadline.didTimeout || Date.now() - since >= HIRES_IDLE_MAX_MS;
            if (!starved && typeof deadline.timeRemaining === "function" && deadline.timeRemaining() < 10) {
              enqueue();
              return;
            }
            kick();
          }, { timeout: 2000 });
        } else {
          setTimeout(kick, 0);
        }
      };
      enqueue();
    }
    // Forget every record of a key the cache dropped; free a parked preview that is not `tex` (the cache's own
    // handle, which dropDecalTexture frees itself). custom-team.spec.js: invalidation must not leak the grave.
    function forget(key, tex) {
      _hiResDone.delete(key); _hiResPending.delete(key); _hiResFail.delete(key);
      if (!_hiResGrave.length) return;
      for (let i = _hiResGrave.length - 1; i >= 0; i--) {
        const g = _hiResGrave[i];
        if (!g || g.key !== key) continue;
        if (g.tex && g.tex !== tex && G.gfx && G.gfx.freeTexture) G.gfx.freeTexture(g.tex);
        _hiResGrave.splice(i, 1);   // its bytes leave the trim's sum too
      }
    }
    return { schedule: schedulePlayerHiRes, forget, reap: reapHiResGrave, graveBytes, pending: _hiResPending, done: _hiResDone };
  }
  return { create, liveryBitmapOpts };
})();
Object.freeze(DecalCache);
