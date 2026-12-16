/*
 * Apex 26 — GLX GPU frame timer (split out of js/render/glx/glx.js).
 * EXT_disjoint_timer_query_webgl2, opt-in via gpuTimer(true).
 * Must load before js/render/glx/glx.js (glx.js calls GLXGpuTimer at init).
 */
"use strict";

const GLXGpuTimer = (function () {
  // ── GPU frame timer (opt-in via gpuTimer(true); __apex.gpuTimer()) ──
  // EXT_disjoint_timer_query_webgl2 measures GPU-side frame cost — the thing a
  // CPU flame chart (perf-profile skill) literally can't see, and the number the
  // "are night-track spikes GPU-bound?" / WebGL2-vs-WebGPU question turns on.
  // Results are async (ready a few frames after endQuery), so we keep a small
  // ring of queries and only read one whose result is available. No-op (and
  // gpuMs() returns -1) when the extension is missing — notably iOS Safari,
  // where it's unreliable/absent, so this is a Chrome/Android profiling aid.
  let gl = null;
  let ctxGone = () => false;
  let _gpuTimerExt = null, _gpuTimerOn = false, _gpuQPending = [], _gpuMs = -1;
  let _gpuSamples = 0, _gpuSampleAt = -1;
  let _gpuQActive = null;   // query open between begin() and present() this frame

  function acquire(g) {
    gl = g;
    // GPU timer extension (Chrome/Android; absent on iOS Safari). Acquired once;
    // actual querying is gated behind gpuTimer(true).
    try { _gpuTimerExt = gl.getExtension("EXT_disjoint_timer_query_webgl2"); } catch (_) { _gpuTimerExt = null; }
  }
  function bindCtx(gone) { ctxGone = gone; }

  // Open a GPU timer query for this frame (if timing is on and none is already
  // open). Called from begin(); the matching endQuery is in present().
  function _gpuTimerBegin() {
    if (!_gpuTimerOn || !_gpuTimerExt || _gpuQActive) return;
    // Keep the existing peak of five live queries. When full, let end()
    // poll the oldest instead of evicting it before a slow GPU can answer.
    if (_gpuQPending.length >= 5) return;
    const q = gl.createQuery();
    if (!q) return;
    gl.beginQuery(_gpuTimerExt.TIME_ELAPSED_EXT, q);
    _gpuQActive = q;
  }

  // Close the frame's query and harvest any completed result. GPU_DISJOINT means
  // the GPU was interrupted (e.g. power-state change) and every in-flight timing
  // is invalid — drop them. Keeps at most a few queries in flight.
  // NOTE the _gpuTimerOn gate. The extension is acquired unconditionally at
  // context creation, so without it the gl.getParameter below ran at the END OF
  // EVERY FRAME on every device that has EXT_disjoint_timer_query_webgl2 (i.e.
  // all of Chrome desktop + Android) for a feature that ships off. getParameter
  // with an uncached pname is a synchronous round trip to the GPU process — a
  // command-buffer flush plus blocking IPC — so this was a per-frame pipeline
  // stall, worst exactly when the GPU process is already backed up. _gpuTimerBegin
  // has always had this guard; this one did not.
  function _gpuTimerEnd() {
    if (!_gpuTimerExt) return;
    // Timing just switched off: close and drain what is still in flight, then
    // stop touching the GPU until it is switched back on.
    if (!_gpuTimerOn && !_gpuQActive && !_gpuQPending.length) return;
    if (_gpuQActive) {
      gl.endQuery(_gpuTimerExt.TIME_ELAPSED_EXT);
      _gpuQPending.push(_gpuQActive);
      _gpuQActive = null;
    }
    const disjoint = gl.getParameter(_gpuTimerExt.GPU_DISJOINT_EXT);
    if (disjoint) {
      for (let i = 0; i < _gpuQPending.length; i++) gl.deleteQuery(_gpuQPending[i]);
      _gpuQPending.length = 0; _gpuMs = -1; _gpuSampleAt = -1;
      return;
    }
    while (_gpuQPending.length) {
      const q = _gpuQPending[0];
      // Only false means pending. WebGL returns null on query errors.
      const ready = gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE);
      if (ready === false) break;
      const ns = ready && gl.getQueryParameter(q, gl.QUERY_RESULT);
      if (Number.isFinite(ns) && ns >= 0) {
        _gpuMs = ns / 1e6; _gpuSampleAt = performance.now(); _gpuSamples++;
      }
      gl.deleteQuery(q);
      _gpuQPending.shift();
    }
  }

  // gpuTimer(true|false) toggles timing (returns whether it's supported + on);
  // gpuTimer() reads state. gpuMs() returns the most recent GPU frame time in
  // ms, or -1 if unsupported / no result yet.
  function gpuTimer(on) {
    if (on !== undefined) {
      _gpuTimerOn = !!on && !!_gpuTimerExt;
      if (!_gpuTimerOn) {
        if (_gpuQActive) { try { gl.endQuery(_gpuTimerExt.TIME_ELAPSED_EXT); gl.deleteQuery(_gpuQActive); } catch (_) {} _gpuQActive = null; }
        for (let i = 0; i < _gpuQPending.length; i++) gl.deleteQuery(_gpuQPending[i]);
        _gpuQPending.length = 0; _gpuMs = -1; _gpuSampleAt = -1;
      }
    }
    if (ctxGone()) { _gpuMs = -1; _gpuSampleAt = -1; }
    // Resolution time, not query submission time. Serial survives toggles.
    return { supported: !!_gpuTimerExt, on: _gpuTimerOn, samples: _gpuSamples, sampleAt: _gpuSampleAt,
      sampleAgeMs: _gpuSampleAt < 0 ? -1 : Math.max(0, performance.now() - _gpuSampleAt) };
  }
  function gpuMs() { return ctxGone() ? -1 : _gpuMs; }

  return { acquire, bindCtx, begin: _gpuTimerBegin, end: _gpuTimerEnd, gpuTimer, gpuMs };
})();
Object.freeze(GLXGpuTimer);
