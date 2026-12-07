/* Apex 26 — TLXSoftBlit: the soft-present readback and #game-soft overlay, carved verbatim
 * out of tlx.js (#7926 m4c). Headless and software-adapter WebGPU cannot composite
 * the swapchain, so present() renders into a byte target and this module reads it
 * back into an opaque 2D canvas. One in-flight read, newest frame wins, a stale
 * read is abandoned rather than wedging the overlay. Waiters are SoftWaiters.
 * No three.js at eval: TLX.create calls create() once the renderer exists, so this
 * file loads before tlx.js (DEFERRED.three).
 * create({ renderer }): the three renderer (readRenderTargetPixelsAsync). */
"use strict";

const TLXSoftBlit = (function () {
  function create(env) {
    const renderer = env.renderer;
    let _softBlit = false;
    let _displayCanvas = null, _displayCtx = null;
    let _softImg = null, _softBlitGen = 0;
    let _softReadPending = false, _softReadQueued = null, _softReadEpoch = 0;
    let _softSubmittedGen = 0, _softShownGen = 0;
    let _softDarkRun = 0;
    const _softPresentWaiters = [];
    let W = 1, H = 1;

    function setEnabled(on) { _softBlit = !!on; }
    function setSize(w, h) { W = w; H = h; }

    // Soft-present overlay: a NEW 2D canvas sibling. Do not steal id="game"
    // or call getContext("2d"|"webgl2") on three's node — init() has not
    // claimed #game yet (see detectSoftwareGL). SAVE SCREENSHOT reads
    // capturePixels() when softPresent() is true, so a black native #game
    // is fine.
    function mount(canvas) {
      if (!_softBlit || typeof document === "undefined" || !canvas || !canvas.parentNode) return null;
      _displayCanvas = document.createElement("canvas");
      _displayCanvas.id = "game-soft";
      _displayCanvas.setAttribute("aria-hidden", "true");
      if (_displayCanvas.style) {
        _displayCanvas.style.cssText = "position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:1";
      }
      canvas.parentNode.insertBefore(_displayCanvas, canvas.nextSibling);
      // Opaque overlay — the lit fragment writes the SSR car-paint TAG
      // (0.35) into ALPHA. That is a post-chain mask, not opacity. A
      // default 2D context is alpha-composited, so bodywork ghosts at 35%
      // over #game / the page (tyres/wings stay solid). GLX asked for
      // `alpha: false`; the overlay must say the same.
      try { _displayCtx = _displayCanvas.getContext("2d", { alpha: false, willReadFrequently: true }); }
      catch (_) { _displayCtx = null; /* capturePixels can still read the RT */ }
      return _displayCanvas;
    }

    // Soft blit: unstride + opaque alpha + ink check in ONE pass into ImageData
    // (drops the intermediate full-frame alloc and the second RGBA walk).
    function _unstrideIntoSoft(src, w, h, dest) {
      const bpr = 256 * Math.ceil((w * 4) / 256);
      const row = w * 4;
      const need = w * h * 4;
      let maxPx = 0;
      if (src.length < (h - 1) * bpr + row) {
        if (src.length < need) return 0;
        for (let i = 0; i < need; i += 4) {
          const r = src[i], g = src[i + 1], b = src[i + 2];
          dest[i] = r; dest[i + 1] = g; dest[i + 2] = b; dest[i + 3] = 255;
          const s = r + g + b;
          if (s > maxPx) maxPx = s;
        }
      } else {
        for (let y = 0; y < h; y++) {
          const so = y * bpr, d0 = y * row;
          for (let x = 0; x < row; x += 4) {
            const r = src[so + x], g = src[so + x + 1], b = src[so + x + 2];
            dest[d0 + x] = r; dest[d0 + x + 1] = g; dest[d0 + x + 2] = b; dest[d0 + x + 3] = 255;
            const s = r + g + b;
            if (s > maxPx) maxPx = s;
          }
        }
      }
      return maxPx;
    }
    function _softBlitNotify() {
      _softBlitGen = SoftWaiters.notify(_softPresentWaiters, _softBlitGen);
    }
    function _finishSoftBlitRead() {
      _softReadPending = false;
      const next = _softReadQueued;
      _softReadQueued = null;
      if (next) _startSoftBlitRead(next);
    }
    function _startSoftBlitRead(req) {
      _softReadPending = true;
      _softReadSince = (typeof performance !== "undefined" ? performance.now() : Date.now());
      let read;
      try {
        // Raw padded read — _unstrideIntoSoft folds unstride + ink into ImageData.
        read = renderer.readRenderTargetPixelsAsync(req.rt, 0, 0, req.w, req.h);
      } catch (_) { _finishSoftBlitRead(); return; }
      read.then(function (src) {
        try {
          const w = req.w, h = req.h;
          // Resize/post-fallback invalidates an older source generation. One
          // in-flight read means same-size frames stay ordered, so do not drop
          // a valid completion merely because a newer frame is queued.
          if (req.epoch !== _softReadEpoch || !_displayCanvas ||
              _displayCanvas.width !== w || _displayCanvas.height !== h) return;
          if (!_softImg || _softImg.width !== w || _softImg.height !== h) {
            _softImg = _displayCtx.createImageData(w, h);
          }
          const maxPx = _unstrideIntoSoft(src, w, h, _softImg.data);
          if (maxPx >= 8 || ++_softDarkRun >= 3) {
            _softDarkRun = 0;
            _displayCtx.putImageData(_softImg, 0, 0);
            _softShownGen = req.gen;
            _softBlitNotify();
          }
          _softReadLastMs = (typeof performance !== "undefined" ? performance.now() : Date.now()) - _softReadSince;
        } catch (_) { /* 2D blit failed */ }
      }, function (err) {
        // RT not GPU-ready this frame — COUNTED, because a read that rejects
        // every frame looks exactly like one that never settles from outside
        // (no blit either way) and the two need different fixes.
        _softReadFails++;
        _softReadLastErr = String((err && err.message) || err || "readback rejected").slice(0, 120);
      }).then(function () {
        // A read the stale guard already abandoned must not clear the gate
        // a NEWER read now holds.
        if (req.epoch === _softReadEpoch) _finishSoftBlitRead();
      });
    }
    // A readback that never settles must not wedge presentation. One
    // in-flight read gates every later one, and on a slow frame (llvmpipe,
    // a phone under load) readRenderTargetPixelsAsync can stay pending for
    // the rest of the session — the overlay then keeps the FIRST frame it
    // ever read while the game moves on underneath, and every probe reads
    // that stale image as a live frame (measured 2026-09-03: byte-identical
    // captures across a camera move, awaitSoftPresent never resolving again,
    // gfx-probe reporting PASS). Abandon a read older than SOFT_READ_STALE_MS:
    // bump the epoch so its late completion is ignored, clear the gate, and
    // let the current frame read back.
    // The floor is generous because a SLOW read is not a wedged one: on
    // llvmpipe a phone-resolution lit frame reads back in tens of seconds,
    // and abandoning it at 2 s made every read abandon (measured: the
    // probe never presented at all). Adaptive: three times the last
    // completed read, never under the floor.
    const SOFT_READ_STALE_MS = 20000;
    let _softReadSince = 0, _softReadLastMs = 0, _softReadFails = 0, _softReadLastErr = null, _softReadAbandoned = 0;
    function _softReadStaleMs() { return Math.max(SOFT_READ_STALE_MS, 3 * _softReadLastMs); }
    function _queueSoftBlit(rt) {
      if (!_softBlit || !_displayCtx || !rt || typeof renderer.readRenderTargetPixelsAsync !== "function") return;
      try {
        if (typeof PerfGov !== "undefined" && PerfGov.softwareGlSoftPresentDefer && PerfGov.softwareGlSoftPresentDefer()) {
          if (_softPresentWaiters.length) _softBlitNotify();
          return;
        }
      } catch (_) { /* harness */ }
      const req = {
        rt,
        w: (rt && rt.width) || W,
        h: (rt && rt.height) || H,
        epoch: _softReadEpoch,
        gen: ++_softSubmittedGen,
      };
      if (_softReadPending) {
        const now = (typeof performance !== "undefined" ? performance.now() : Date.now());
        if (now - _softReadSince > _softReadStaleMs()) {
          _softReadEpoch++;            // the wedged read's completion is void
          _softReadPending = false;
          _softReadQueued = null;
          _softReadAbandoned++;
          req.epoch = _softReadEpoch;
        } else {
          _softReadQueued = req;       // newest frame wins; bounded to one waiter
          return;
        }
      }
      _startSoftBlitRead(req);
    }
    // Voiding the in-flight read must also release its gate: the voided
    // completion no longer calls _finishSoftBlitRead (epoch mismatch), so a
    // gate left held wedged presentation until the stale guard fired —
    // max(20 s, 3x the last read), 60 s+ on a loaded llvmpipe runner, which
    // timed out every awaitSoftPresent issued through snapCam/invalidate
    // (image-grade-visual "blacks", browser-group runs 36752751997 x2).
    function _cancelSoftBlits() {
      _softReadEpoch++;
      _softReadQueued = null;
      _softReadPending = false;
    }
    // present()'s failure ladder stays in tlx.js. This marker ends the moved scheduler.

    function pending() { return _softReadPending; }
    function blocking() {
      return _softReadPending
        && ((typeof performance !== "undefined" ? performance.now() : Date.now()) - _softReadSince) <= _softReadStaleMs();
    }
    function awaitPresent(timeoutMs) {
      if (!_displayCtx) return Promise.reject(new Error("no display ctx"));
      const start = _softBlitGen;
      const ms = timeoutMs != null ? timeoutMs : 15000;
      return SoftWaiters.await(_softPresentWaiters, start, ms);
    }
    function state(on) {
      return {
        on: !!on,
        gen: _softBlitGen,
        submittedGen: _softSubmittedGen, shownGen: _softShownGen,
        pending: !!_softReadPending,
        lastMs: _softReadLastMs,
        lastErr: _softReadLastErr || null,
        display: _displayCanvas ? [_displayCanvas.width, _displayCanvas.height] : null,
      };
    }

    return {
      mount: mount, setEnabled: setEnabled, setSize: setSize,
      queue: _queueSoftBlit, cancel: _cancelSoftBlits,
      pending: pending, blocking: blocking, awaitPresent: awaitPresent, state: state,
      gen: function () { return _softBlitGen; },
      abandoned: function () { return _softReadAbandoned; },
      fails: function () { return _softReadFails; },
      lastErr: function () { return _softReadLastErr; },
      lastMs: function () { return _softReadLastMs; },
    };
  }
  return { create: create };
})();
Object.freeze(TLXSoftBlit);
