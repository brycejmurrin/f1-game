/* Apex 26 — WebXR immersive-vr session owner.
 *
 * Owns capability detection, session start/end/visibility, the XR frame
 * loop (window.rAF is unreliable inside an immersive session), seated
 * reference-space recenter, and the per-eye view list the render path
 * consumes. Renderer binding is injected (`XrBoot` → gfx.attachXrSession →
 * XRWebGLLayer on TLX+forceGL); this module stays free of a THREE import.
 *
 * The VR path is WebGL2 (forceWebGL / tlxForceGL). apex26.xrBackend=webgpu
 * records a preference only: the renderer attach builds an XRWebGLLayer and
 * nothing creates an XRGPUBinding, so the `webgpu` session feature is NOT
 * requested (ATTACH_WEBGPU). A session granted it would hand that WebGL layer
 * a WebGPU session and every ENTER VR would fail. When an XRGPUBinding attach
 * lands, flip ATTACH_WEBGPU: Quest Browser can expose `XRGPUBinding` where
 * WebGPU-in-XR is unsupported (three.js #33497), so decide by the request plus
 * `session.enabledFeatures`, then fall back to WebGL2 when absent.
 */
"use strict";

const XrSession = (function () {
  const MODE = "immersive-vr";
  const LS_XR_BACKEND = "apex26.xrBackend";   // "webgpu" | unset/webgl2
  // gfx.attachXrSession is WebGL-only (XRWebGLLayer): never ask for "webgpu".
  const ATTACH_WEBGPU = false;

  let _supported = false;
  let _probed = false;
  let _session = null;
  let _startPromise = null;
  let _generation = 0;
  let _xrRequest = null;
  let _centered = false;
  let _recenterPending = false;
  let _refSpace = null;
  let _baseRefSpace = null;
  let _xrFrame = null;
  let _xrFrameCount = 0;
  const _mapOpts = { driving: false, menuOpen: false, overlay: false }; // pollInput scratch
  let _running = false;
  let _visible = true;
  let _backend = "webgl2";          // active session backend after feature negotiation
  let _wantWebgpu = false;
  let _enabledFeatures = [];
  let _bindings = null;             // { attachSession, detachSession, onFrame, onStart, onEnd }
  let _inputLatch = { primary: false, secondary: false };
  let _inRev = -1, _useExisting = false;
  function xrStoreRev() {
    try {
      const s = GameStore.store;
      return s && s.rawRev;
    } catch (_) { return null; }
  }
  function xrDriving() {
    const rev = xrStoreRev();
    if (rev != null && rev === _inRev) return !_useExisting;
    _useExisting = !!(typeof XROpts !== "undefined" && XROpts.xrInput && XROpts.xrInput() === "existing");
    if (rev != null) _inRev = rev;
    return !_useExisting;
  }
  let _anchor = { eye: [0, 1.2, 0], fwd: [0, 0, 1], up: [0, 1, 0] };
  const _eyeFrames = [];          // borrowed until the next eyeFrames call
  let _resetPending = false;      // explicit recenter required after origin loss
  const RESET_POSE_FRAMES = 60;   // ~0.5-0.8 s of consecutive tracked poses at 72-120 Hz
  let _resetPoses = 0;            // tracked poses since the reset, with no A/X to press
  let _eyeBags = null;              // reused per-eye compose outputs
  let _lastError = null;
  let _listeners = [];

  function emit(ev, detail) {
    for (let i = 0; i < _listeners.length; i++) {
      try { _listeners[i](ev, detail); } catch (_) { /* UI must not break session */ }
    }
  }

  function on(fn) {
    if (typeof fn === "function") _listeners.push(fn);
    return () => { _listeners = _listeners.filter((f) => f !== fn); };
  }

  function xrBackendPref() {
    try {
      return (localStorage.getItem(LS_XR_BACKEND) || "webgl2").toLowerCase();
    } catch (_) { return "webgl2"; }
  }

  function webgpuXrAvailable() {
    return typeof globalThis.XRGPUBinding !== "undefined";
  }

  /** True when session.enabledFeatures grants `name` (FrozenArray or Set). */
  function featureGranted(session, name) {
    const f = session && session.enabledFeatures;
    if (!f) return false;
    if (typeof f.has === "function") return !!f.has(name);
    if (typeof f.includes === "function") return f.includes(name);
    try {
      for (let i = 0; i < f.length; i++) if (f[i] === name) return true;
    } catch (_) { /* */ }
    return false;
  }

  function listEnabledFeatures(session) {
    const f = session && session.enabledFeatures;
    if (!f) return [];
    try { return Array.from(f); } catch (_) {
      const out = [];
      try { for (let i = 0; i < f.length; i++) out.push(f[i]); } catch (_) { /* */ }
      return out;
    }
  }

  function xrBoot() {
    return typeof XrBoot !== "undefined" ? XrBoot : null;
  }

  async function probe() {
    _probed = true;
    const boot = xrBoot();
    // The eager owner is the one live probe (XrBoot.probeCaps). Keep any known-good
    // _supported until the await resolves (#4354).
    if (!boot || typeof boot.probeCaps !== "function") {
      _supported = false;
      emit("capability", { supported: false, reason: "no-xr-boot-probe" });
      return false;
    }
    const v = await boot.probeCaps();
    if (v === null) {
      _supported = false;
      emit("capability", { supported: false, reason: "probe-unknown" });
      return false;
    }
    _supported = !!v;
    emit("capability", { supported: _supported });
    return _supported;
  }

  /** Adopt a stored capability answer without asking navigator.xr (#4324: bfcache). */
  function seed(supported) {
    _probed = true;
    _supported = !!supported;
    emit("capability", { supported: _supported, cached: true });
    return _supported;
  }

  function isSupported() { return _supported; }
  function isProbed() { return _probed; }
  function isPresenting() { return !!_session && _running; }
  function isVisible() { return _visible; }
  function lastError() { return _lastError; }
  function backend() { return _backend; }
  function enabledFeatures() { return _enabledFeatures.slice(); }
  function frameCount() { return _xrFrameCount; }
  function getFrame() { return _xrFrame; }
  function getSession() { return _session; }
  function getRefSpace() { return _refSpace; }

  function bind(api) {
    _bindings = api || null;
  }

  function setAnchor(eye, fwd, up) {
    if (eye) { _anchor.eye[0] = eye[0]; _anchor.eye[1] = eye[1]; _anchor.eye[2] = eye[2]; }
    if (fwd) { _anchor.fwd[0] = fwd[0]; _anchor.fwd[1] = fwd[1]; _anchor.fwd[2] = fwd[2]; }
    if (up) { _anchor.up[0] = up[0]; _anchor.up[1] = up[1]; _anchor.up[2] = up[2]; }
  }

  function getAnchor() { return _anchor; }

  function sessionInit(preferWebgpu) {
    const optional = ["local-floor", "bounded-floor", "layers"];
    const overlay = typeof document !== "undefined" && document.body;
    if (overlay) optional.push("dom-overlay");
    if (preferWebgpu && ATTACH_WEBGPU) optional.push("webgpu");
    return {
      ...(overlay ? { domOverlay: { root: overlay } } : {}),
      requiredFeatures: [],
      optionalFeatures: optional,
    };
  }

  function latchWebgl2(reason) {
    if (typeof ApexXR !== "undefined" && ApexXR.noteFallback) {
      try { ApexXR.noteFallback("webgpu", "webgl2", reason); } catch (_) { /* */ }
    }
  }

  /** A start() is in flight (requestSession / attach not settled). */
  function isStarting() { return !!_startPromise; }

  function start() {
    if (_startPromise) return _startPromise;
    if (_session) return Promise.resolve(_session);
    const generation = ++_generation;
    const pending = startSession(generation).finally(() => {
      if (_startPromise === pending) _startPromise = null;
    });
    _startPromise = pending;
    return pending;
  }

  async function startSession(generation) {
    if (!_probed) await probe();
    if (generation !== _generation) return null;
    if (!_supported) {
      _lastError = new Error("immersive-vr not supported");
      emit("error", { error: _lastError });
      return null;
    }
    // Without an attachSession binding there is no XRWebGLLayer / baseLayer, so
    // IWER and real devices deliver zero frames (frameCount stays 0). Wait for
    // XrBoot.bind() before calling start (tests: waitXrReady / #xr-enter).
    if (!_bindings || typeof _bindings.attachSession !== "function") {
      _lastError = new Error("XR not bound to a renderer (XrBoot.bind pending)");
      emit("error", { error: _lastError, phase: "bind" });
      return null;
    }
    // Opt-in preference only — do NOT gate on typeof XRGPUBinding (Quest Browser
    // exposes the interface where WebGPU-in-XR is still unsupported; three.js PR
    // #33497). Request the feature, then trust session.enabledFeatures.
    // If WebGPU XR is ever granted: projection matrices use clip depth [0,1]
    // (WebXR/WebGPU binding), not the WebGL [-1,1] range TLX applies via Z01
    // only on the WebGPU *backend* today.
    _wantWebgpu = xrBackendPref() === "webgpu";
    let preferGpu = _wantWebgpu && ATTACH_WEBGPU;
    // A prior WebGPU requestSession rejection latches webgl2 for the NEXT gesture
    // (chaining a second requestSession in the same tap lacks user activation).
    try {
      if (preferGpu && sessionStorage.getItem("apex26.xrFallback") === "webgl2") preferGpu = false;
    } catch (_) { /* storage blocked */ }
    let session = null;
    try {
      session = await navigator.xr.requestSession(MODE, sessionInit(preferGpu));
    } catch (e) {
      if (generation !== _generation) return null;
      if (preferGpu) {
        try {
          Log.info("xr", "WebGPU XR session request failed; latch WebGL2 for next enter", e && e.message);
        } catch (_) { /* Log optional in harness */ }
        latchWebgl2("requestSession rejected");
        _lastError = e;
        emit("error", { error: e, phase: "requestSession-webgpu", retry: "next-gesture-webgl2" });
        return null;
      }
      _lastError = e;
      emit("error", { error: e, phase: "requestSession" });
      return null;
    }

    if (generation !== _generation) {
      try { await session.end(); } catch (_) { /* cancelled while requesting */ }
      return null;
    }
    _lastError = null;
    _enabledFeatures = listEnabledFeatures(session);
    const gotWebgpu = preferGpu && featureGranted(session, "webgpu") && webgpuXrAvailable();
    _backend = gotWebgpu ? "webgpu" : "webgl2";
    if (preferGpu && _backend !== "webgpu") {
      try {
        Log.info("xr", "webgpu feature not in enabledFeatures (or XRGPUBinding missing); WebGL2 XR path");
      } catch (_) { /* */ }
    }

    _session = session;
    _running = false;
    _centered = false;
    _recenterPending = false;
    _xrFrameCount = 0;
    _visible = session.visibilityState !== "hidden";
    _inputLatch = { primary: false, secondary: false };

    session.addEventListener("end", onSessionEnd);
    session.addEventListener("visibilitychange", onVisibility);
    // The headset is in a session before its first frame: tell the UI so ENTER
    // VR becomes EXIT VR during a slow or stuck attach (#8328 row 4).
    emit("attach", { backend: _backend });

    try {
      const base = await session.requestReferenceSpace("local-floor");
      if (_session !== session || generation !== _generation) return null;
      _baseRefSpace = base;
    } catch (_) {
      if (_session !== session || generation !== _generation) return null;
      try {
        const base = await session.requestReferenceSpace("local");
        if (_session !== session || generation !== _generation) return null;
        _baseRefSpace = base;
      }
      catch (e) {
        if (_session !== session || generation !== _generation) return null;
        _lastError = e;
        await end();
        emit("error", { error: e, phase: "referenceSpace" });
        return null;
      }
    }
    _refSpace = _baseRefSpace;
    _resetPending = false;
    if (_baseRefSpace.addEventListener) _baseRefSpace.addEventListener("reset", onReferenceReset);

    // Hand the session to the renderer (gfx.attachXrSession → XRWebGLLayer).
    const b = _bindings;
    if (b && typeof b.attachSession === "function") {
      try {
        await b.attachSession(session, { backend: _backend, preferWebgpu: preferGpu });
        if (_session !== session || generation !== _generation) {
          // Undo this session's layer only — not a newer presentation (tlx-xr matches session).
          if (typeof b.detachSession === "function") b.detachSession(session);
          return null;
        }
      } catch (e) {
        if (_session !== session || generation !== _generation) return null;
        _lastError = e;
        // A WebGPU preference that could not attach latches WebGL2 for the next
        // tap, as a rejected request does (one requestSession per gesture).
        if (_wantWebgpu) latchWebgl2("attachSession failed");
        await end();
        emit("error", { error: e, phase: "attachSession" });
        return null;
      }
    }
    if (_session !== session || generation !== _generation) return null;
    _running = true;
    if (b && typeof b.onStart === "function") {
      try { b.onStart({ backend: _backend }); } catch (_) { /* */ }
    }

    // XR frame loop — replaces reliance on window.rAF while presenting.
    const onXRFrame = (time, frame) => {
      if (_session !== session || generation !== _generation || !_running) return;
      _xrRequest = null;
      _xrFrame = frame;
      _xrFrameCount++;
      if ((!_centered && !_resetPending) || _recenterPending || resetSettled(frame)) recenter(frame);
      try { pollInput(frame); } catch (e) {
        // A controller/injected-input failure must not strand the XR clock or
        // leave its last throttle sample latched while the headset keeps moving.
        if (typeof Input !== "undefined" && Input.remoteLost) {
          try { Input.remoteLost("xr"); } catch (_) { /* input teardown is best-effort */ }
        }
        try { Log.warn("xr", "pollInput", e && e.message); } catch (_) { /* */ }
      }
      if (_session === session && _running && b && typeof b.onFrame === "function") {
        try { b.onFrame(time, frame); } catch (e) {
          try { Log.warn("xr", "onFrame", e && e.message); } catch (_) { /* */ }
        }
      }
      _xrFrame = null; // WebXR poses are valid only within this callback.
      scheduleFrame();
    };
    const scheduleFrame = () => {
      if (_session !== session || generation !== _generation || !_running) return false;
      try { _xrRequest = session.requestAnimationFrame(onXRFrame); return true; }
      catch (e) {
        _lastError = e;
        void end();
        emit("error", { error: e, phase: "requestAnimationFrame" });
        return false;
      }
    };
    if (!scheduleFrame()) return null;
    emit("start", { backend: _backend, features: _enabledFeatures.slice() });
    try { Log.info("xr", "immersive-vr started backend=" + _backend); } catch (_) { /* */ }
    return session;
  }

  /** Can any source press A/X (xr-standard button 4)? Mirrors XrInput.mapFrame, which skips gaze sources. */
  function canPressRecenter(sources) {
    for (let i = 0; sources && i < sources.length; i++) {
      const src = sources[i], gp = src && src.targetRayMode !== "gaze" && src.gamepad;
      if (gp && gp.buttons && gp.buttons.length > 4) return true;
    }
    return false;
  }

  /**
   * After a reference reset a wheel, keyboard or phone player has no A/X, so the
   * eyes stayed blank for good (#16093). Without one, a short run of tracked poses
   * stands in for the press; a source that has A/X always keeps the explicit choice.
   */
  function resetSettled(frame) {
    if (!_resetPending) return false;
    let pose = null;
    if (_session.visibilityState === "visible" && !canPressRecenter(_session.inputSources)) {
      try { pose = frame.getViewerPose(_baseRefSpace); } catch (_) { /* tracking dropout: start over */ }
    }
    _resetPoses = pose ? _resetPoses + 1 : 0;
    return _resetPoses >= RESET_POSE_FRAMES;
  }

  function pollInput(frame) {
    if (!_session || typeof XrInput === "undefined") return;
    const sources = _session.inputSources;
    const menuOpen = typeof UiLayers !== "undefined" && UiLayers.navOpen && UiLayers.navOpen();
    const o = _mapOpts; // reused per frame: no garbage at 72-120 Hz (#10161 X1)
    o.driving = xrDriving();
    o.menuOpen = !!menuOpen;
    o.overlay = !!_session.domOverlayState && !_resetPending;
    const mapped = XrInput.mapFrame(sources, _inputLatch, o);
    _inputLatch = mapped.latch;
    if (mapped.recenter) recenter();
    const input = (typeof Input !== "undefined") ? Input : null;
    if (_resetPending || _session.visibilityState !== "visible") mapped.driving = false;
    if (input) XrInput.inject(input, mapped);
  }

  function recenter(frameOpt) {
    if (!_session || !_baseRefSpace) return false;
    const xrFrame = frameOpt || _xrFrame;
    if (!xrFrame) {
      // Public/UI calls happen outside XR callbacks; never query an expired
      // frame. Accept the request and retry until the next valid tracked pose.
      _recenterPending = true;
      return true;
    }
    let pose = null;
    try { pose = xrFrame.getViewerPose(_baseRefSpace); } catch (_) {
      // In-frame tracking dropout (A/X already latched): keep pending for next pose.
      _recenterPending = true;
      return true;
    }
    if (!pose || !pose.transform || !pose.transform.matrix) {
      _recenterPending = true;
      return true;
    }
    try {
      // Inside the try: a throw here ran before scheduleFrame and killed the loop (#10161 X2).
      const off = XrRig.recenterOffsetFromPose(pose.transform.matrix);
      const t = new XRRigidTransform(off.position, off.orientation);
      _refSpace = _baseRefSpace.getOffsetReferenceSpace(t);
      _centered = true;
      _recenterPending = false;
      _resetPending = false;
      emit("recenter", off);
      return true;
    } catch (e) {
      _lastError = e;
      _recenterPending = true;
      return true;
    }
  }

  /**
   * Build per-eye frame bags from the current XRFrame + seated anchor.
   * Returns an array of { viewport?, view, proj, viewProj, invProj, invViewProj, eye }
   * or null when the pose is unavailable (keep last mono frame).
   * The list and its bags are borrowed scratch, valid for synchronous rendering
   * only; callers must not retain them across frames.
   * `frameOpt` — pass the XRFrame from the active session rAF callback when
   * calling outside onFrame (XRFrame is invalid once that callback returns).
   */
  function eyeFrames(layer, frameOpt) {
    const xrFrame = frameOpt || _xrFrame;
    if (!xrFrame || !_refSpace || _resetPending) return null;
    // recenter() returns true while it stays pending; test _centered, never its
    // return, or the frame renders against the raw HMD origin (#11664 X1).
    if (!_centered) {
      recenter(xrFrame);
      if (!_centered) return null;
    }
    let pose = null;
    try { pose = xrFrame.getViewerPose(_refSpace); } catch (_) { return null; }
    if (!pose || !pose.views || !pose.views.length) return null;
    if (!_eyeBags || _eyeBags.length < pose.views.length) {
      _eyeBags = [];
      for (let i = 0; i < pose.views.length; i++) {
        _eyeBags.push({
          view: M4.ident(), proj: M4.ident(), viewProj: M4.ident(),
          invProj: M4.ident(), invViewProj: M4.ident(), eye: [0, 0, 0],
          viewport: null,
        });
      }
    }
    const out = _eyeFrames;
    out.length = pose.views.length;
    for (let i = 0; i < pose.views.length; i++) {
      const v = pose.views[i];
      const bag = _eyeBags[i];
      // view matrix = inverse of the viewer's transform.matrix
      const poseMat = v.transform && v.transform.matrix;
      let viewMat = null;
      if (poseMat) {
        viewMat = bag._viewScratch || (bag._viewScratch = M4.ident());
        XrRig.invertRigidTo(viewMat, poseMat);
      }
      XrRig.composeEye(_anchor, viewMat, v.projectionMatrix, bag);
      if (layer && typeof layer.getViewport === "function") {
        try { bag.viewport = layer.getViewport(v); } catch (_) { bag.viewport = null; }
      } else {
        bag.viewport = null;
      }
      out[i] = bag;
    }
    return out;
  }

  async function end() {
    ++_generation; // also cancels a pending requestSession/reference/attach.
    _startPromise = null; // a canceled request must not absorb the player's next ENTER tap
    const s = _session;
    if (!s) return;
    onSessionEnd({ target: s });
    try { await s.end(); } catch (_) { /* already ending */ }
  }

  function onSessionEnd(event) {
    const s = _session;
    if (!s || (event && event.target && event.target !== s)) return;
    ++_generation;
    _startPromise = null;
    if (_xrRequest !== null) {
      try { s.cancelAnimationFrame(_xrRequest); } catch (_) { /* already ended */ }
      _xrRequest = null;
    }
    try { s.removeEventListener("end", onSessionEnd); } catch (_) { /* */ }
    try { s.removeEventListener("visibilitychange", onVisibility); } catch (_) { /* */ }
    if (_baseRefSpace && _baseRefSpace.removeEventListener) {
      try { _baseRefSpace.removeEventListener("reset", onReferenceReset); } catch (_) { /* ended space */ }
    }
    _resetPending = false;
    _eyeFrames.length = 0;
    _session = null;
    _refSpace = null;
    _baseRefSpace = null;
    _xrFrame = null;
    _centered = false;
    _recenterPending = false;
    _enabledFeatures = [];
    _running = false;
    _visible = true;   // no session: nothing hides the page (a hidden end left it false)
    if (typeof Input !== "undefined" && Input.remoteLost) {
      try { Input.remoteLost("xr"); } catch (_) { /* */ }
    }
    const b = _bindings;
    if (b && typeof b.detachSession === "function") {
      try { b.detachSession(s); } catch (_) { /* */ }
    }
    if (b && typeof b.onEnd === "function") {
      try { b.onEnd(); } catch (_) { /* */ }
    }
    emit("end", {});
    try { Log.info("xr", "immersive-vr ended"); } catch (_) { /* */ }
  }

  function onReferenceReset(event) {
    if (!_session || (event && event.target && event.target !== _baseRefSpace)) return;
    // Runtime transforms may be unavailable. Pause and require deliberate A/X
    // recenter rather than guessing a transform and rotating the seated driver
    // (no A/X in reach: resetSettled recenters on the settled pose instead).
    _resetPending = true;
    _resetPoses = 0;
    _recenterPending = false;
    if (typeof Input !== "undefined" && Input.remoteLost) { try { Input.remoteLost("xr"); } catch (_) { /* best effort */ } }
    emit("reset", { recenterRequired: true });
  }

  function onVisibility() {
    if (!_session) return;
    _visible = _session.visibilityState !== "hidden";
    emit("visibility", { visible: _visible, state: _session.visibilityState });
  }

  return {
    probe, seed, isSupported, isProbed, isPresenting, isVisible,
    start, isStarting, end, bind, on, setAnchor, eyeFrames,
    getSession, backend, lastError,
    frameCount, enabledFeatures,
    // Test-only (unit tests, vr-emulated.spec.js); no runtime caller outside this module (#12545).
    _test: Object.freeze({ getAnchor, getFrame, getRefSpace, featureGranted, recenter, sessionInit }),
  };
})();
Object.freeze(XrSession);
