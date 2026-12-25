/* Apex 26 — WebXR boot wiring.
 *
 * Mounts the ENTER VR button, binds XrSession to the live gfx backend, and
 * exposes a tiny façade game.js reads (comfort lock, eye bags, loop handoff)
 * so XR wiring does not grow game.js past the ratchet absorb budget.
 */
"use strict";

const XrBoot = (function () {
  const LS_XR_PENDING = "apex26.xrEnterPending";
  // The 2D renderer pick ensureXrBackend overrode: {gfxBackend, tlxForceGL}, null
  // = unset. Restored by the boot that consumed the pin (R3-PERSISTENCE-2).
  const LS_XR_PREV = "apex26.xrPrevBackend";
  const PIN_KEYS = ["gfxBackend", "tlxForceGL"];

  let _loopByXr = false;
  let _presentCount = 0;     // stereo submissions in this immersive session
  let _tickBody = null;
  let _windowRaf = null;       // the window tick; bind() sets it, VR or not (recover(), #5875)
  let _windowRequest = null;
  let _windowDispatch = null;   // reused until XR takes the clock
  let _pendingTick = null;      // window tick queued for the next frame
  let _cockpitIdx = -1;
  let _savedCam = -1;
  let _cameraOwner = null;
  let _bound = false;
  let _boundGfx = null;
  let _getCamMode = null;
  let _setCamMode = null;      // (idx, opts?) — opts.persist === false skips store

  function comfort() {
    return typeof XrSession !== "undefined" && XrSession.isPresenting();
  }

  /** Reduce-motion OR immersive presenting — shake / buzz / kerb shiver off. */
  function camComfort(motionReduced) {
    return !!motionReduced || comfort();
  }

  // Frame ownership while presenting: XrSession.requestAnimationFrame →
  // onFrame → tickBody. Do NOT also schedule window.rAF (it stops reliably
  // inside a standalone immersive session). three.setAnimationLoop is unused
  // because we drive XRWebGLLayer ourselves rather than XRManager.
  function loopByXr() { return _loopByXr; }
  /** True after bind() — tests must wait for this before XrSession.start(). */
  function isBound() { return _bound; }

  /**
   * True when the live gfx backend can attach an XRWebGLLayer now
   * (TLX + WebGL2 / tlxForceGL). GLX / WGX / default TLX-WebGPU need a reload
   * switch — see ensureXrBackend().
   */
  function canAttach() {
    const gfx = _boundGfx;
    if (!gfx || typeof gfx.attachXrSession !== "function") return false;
    if (typeof gfx.xrCapable === "function") {
      try { return !!gfx.xrCapable(); } catch (_) { return false; }
    }
    return false;
  }

  /**
   * If the active backend cannot attach, pin TLX + forceWebGL and reload once
   * (design: backend switch via setting; flat players who never click are
   * untouched). The pin is for THAT boot only: the player's own pick is
   * stashed and mountUi() puts it back once the renderer has booted, so after
   * the headset session a GLX / WebGPU player is not left on TLX-WebGL2
   * forever. Returns { ok, reloading?, message? }.
   */
  function ensureXrBackend() {
    if (canAttach()) return { ok: true };
    // The pin reloads the page: never mid-race (a phone's Cardboard probe can
    // show ENTER VR over the touch dock; one stray tap lost the race).
    if (typeof UiLayers !== "undefined" && UiLayers.inRace && UiLayers.inRace()) {
      return { ok: false, message: "VR AFTER THE RACE" };
    }
    try {
      if (localStorage.getItem(LS_XR_PREV) === null) {   // a second click must not stash the pin itself
        localStorage.setItem(LS_XR_PREV, JSON.stringify(readPins()));
      }
      localStorage.setItem("apex26.gfxBackend", "three");
      localStorage.setItem("apex26.tlxForceGL", "1");
      localStorage.setItem(LS_XR_PENDING, "1");
    } catch (e) {   // a full disk part-way through: undo what was written
      restorePinnedBackend();
      consumePendingEnter();
      return { ok: false, message: "VR needs WebGL2 (allow site storage)" };
    }
    try { location.reload(); } catch (_) { /* */ }
    return { ok: false, reloading: true };
  }

  function readPins() {
    const pins = {};
    for (const k of PIN_KEYS) pins[k] = localStorage.getItem("apex26." + k);
    return pins;
  }

  // Called after the renderer booted (it read the pin already): the 2D pick goes back.
  // A damaged stash cannot name that pick: a live VR pin is cleared to the defaults, any other pick stays.
  function restorePinnedBackend() {
    try {
      const raw = localStorage.getItem(LS_XR_PREV);
      if (raw === null) return false;
      let prev = null;
      try { prev = JSON.parse(raw); } catch (_) { /* damaged: handled below */ }
      if (!prev || !PIN_KEYS.every((k) => prev[k] === null || typeof prev[k] === "string")) {
        const now = readPins();
        prev = now.gfxBackend === "three" && now.tlxForceGL === "1" ? {} : null;
        Log.warn("xr", "damaged VR renderer stash dropped" + (prev ? "; VR renderer pin cleared" : ""));
      }
      if (prev) {
        for (const k of PIN_KEYS) {
          const v = prev[k];
          if (typeof v === "string") localStorage.setItem("apex26." + k, v);
          else localStorage.removeItem("apex26." + k);
        }
      }
      localStorage.removeItem(LS_XR_PREV);
      return true;
    } catch (_) { return false; }
  }

  function consumePendingEnter() {
    try {
      if (localStorage.getItem(LS_XR_PENDING) !== "1") return false;
      localStorage.removeItem(LS_XR_PENDING);
      return true;
    } catch (_) { return false; }
  }

  function findCockpit() {
    if (_cockpitIdx >= 0) return _cockpitIdx;
    try {
      const modes = (typeof CamModes !== "undefined" && CamModes.CAM_MODES) || null;
      if (modes) _cockpitIdx = modes.findIndex((c) => c.id === "cockpit");
    } catch (_) { _cockpitIdx = -1; }
    return _cockpitIdx;
  }

  /** Switch camera without writing apex26.camMode (VR override is ephemeral). */
  function setCamTransient(idx, release) {
    if (typeof _setCamMode === "function") return _setCamMode(idx, { persist: false, owner: _cameraOwner, priority: 100, release: !!release });
  }

  function saveAndForceCockpit() {
    const ci = findCockpit();
    if (ci < 0 || typeof _getCamMode !== "function" || _cameraOwner) return;
    _savedCam = _getCamMode();
    _cameraOwner = {};
    setCamTransient(ci);
  }

  function restoreSavedCam() {
    if (!_cameraOwner) return;
    try { setCamTransient(_savedCam, true); } catch (_) { /* */ }
    _savedCam = -1;
    _cameraOwner = null;
  }

  /**
   * Schedule exactly one window.rAF for the game tick. Dedupes concurrent
   * resumeRaf + tick-chain so EXIT VR cannot spawn a second loop.
   */
  function chainWindowRaf(tickFn) {
    if (_loopByXr) return false;
    if (_pendingTick) return false;
    const fn = tickFn || _windowRaf;
    if (typeof fn !== "function") return false;
    _pendingTick = fn;
    if (!_windowDispatch) {
      _windowDispatch = function dispatch(t) {
        if (dispatch !== _windowDispatch || !_pendingTick) return;
        const tick = _pendingTick;
        _windowRequest = null;
        _pendingTick = null;
        tick(t);
      };
    }
    _windowRequest = requestAnimationFrame(_windowDispatch);
    return true;
  }

  /** Call at the end of tick(): chain window rAF unless XR owns the clock. */
  function afterTick(tickFn) {
    return chainWindowRaf(tickFn);
  }

  let _xrLoad = null;
  // Files that evaluated on an earlier (failed) attempt: re-injecting a const-declaring one throws "already declared".
  const _xrLoaded = new Set();
  let _bindApi = null;
  function ensureXr() {
    if (typeof XrSession !== "undefined" && typeof XrUi !== "undefined" && typeof ApexXR !== "undefined") {
      if (_bindApi && !_bound) bindInner(_bindApi);
      return Promise.resolve(true);
    }
    if (_xrLoad) return _xrLoad;
    const files = (typeof ApexRoster !== "undefined" && ApexRoster.LAZY_XR) || [];
    const edges = (typeof ApexRoster !== "undefined" && ApexRoster.LAZY_XR_EDGES) || [];
    if (!files.length || typeof ScriptLoader === "undefined") {
      Log.warn("xr", "XR bundle is not in this build");
      return Promise.resolve(false);
    }
    _xrLoad = ScriptLoader.create().load(files, edges, { strict: true, loaded: _xrLoaded }).then((ok) => {
      if (!ok) {
        _xrLoad = null;
        Log.warn("xr", "the XR bundle did not load");
        return false;
      }
      if (_bindApi && !_bound) bindInner(_bindApi);
      return true;
    });
    return _xrLoad;
  }

  function bindInner(api) {
    if (_bound || typeof XrSession === "undefined") return;
    _tickBody = api && api.tickBody;
    _boundGfx = api && api.gfx;
    _getCamMode = api && api.getCamMode;
    _setCamMode = api && api.setCamMode;
    XrSession.bind({
      attachSession: async (session, info) => {
        if (!canAttach()) {
          throw new Error("Active renderer cannot attach XR (need TLX + WebGL2)");
        }
        if (info && info.backend === "webgpu" && typeof globalThis.XRGPUBinding === "undefined") {
          throw new Error("WebGPU XR unavailable; session should have fallen back");
        }
        return api.gfx.attachXrSession(session);
      },
      detachSession: (session) => {
        if (api.gfx && typeof api.gfx.detachXrSession === "function") api.gfx.detachXrSession(session);
      },
      onStart: () => {
        _loopByXr = true;
        _presentCount = 0;
        // Cancellation saves work; retiring the dispatcher rejects a callback already
        // dispatched (or suspended by the browser until after XR ends).
        _windowDispatch = null;
        if (_windowRequest !== null) cancelAnimationFrame(_windowRequest);
        _windowRequest = null;
        _pendingTick = null;
        saveAndForceCockpit();
      },
      onEnd: () => {
        _loopByXr = false;
        restoreSavedCam();
        chainWindowRaf(); // one window loop (deduped)
      },
      onFrame: (time) => {
        if (_loopByXr && typeof _tickBody === "function") _tickBody(time);
      },
    });
    // The headset's system menu (visible-blurred / hidden) or taking it off (end)
    // leaves the DOCUMENT visible, so platform-session's visibilitychange pause
    // never fires; blurred, the runtime stops delivering input and the car ran
    // on its last injected sample (R3-STATES-2). Drop the remote sample and take
    // the game's pause path; api.pause decides eligibility (race/count, no net).
    if (typeof XrSession.on === "function") XrSession.on((ev, d) => {
      if (!(ev === "reset" || ev === "end" || (ev === "visibility" && d && d.state !== "visible"))) return;
      if (ev !== "end" && ev !== "reset" && typeof Input !== "undefined" && Input.remoteLost) { try { Input.remoteLost("xr"); } catch (_) { /* */ } }
      if (api && typeof api.pause === "function") { try { api.pause(ev === "reset" ? "xr-reset" : ev === "end" ? "xr-end" : "xr-hidden"); } catch (_) { /* */ } }
    });
    _bound = true;
  }

  function bind(api) {
    _bindApi = api;
    _windowRaf = api && api.windowTick;
    if (typeof XrSession === "undefined") return;
    bindInner(api);
  }

  // Chrome and Edge on a desktop expose navigator.xr with no headset anywhere, so
  // its mere presence fetched the ~42 KB LAZY_XR bundle (and mounted an ENTER VR
  // button that could only fail) for every one of them. Ask whether an
  // immersive-vr session can start at all. true / false, or null when that cannot
  // be known (no isSessionSupported, a throw, a hang past the cap).
  // Asking bars Chrome's bfcache (#5417): one probe, one cache. A stored
  // apex26.xrCaps answer returns with zero live calls. An empty cache asks once
  // (callers in flight share that ask). A hang, a throw, or a missing
  // isSessionSupported returns null and stores nothing. storeVrCaps is the only
  // writer. ApexXR.detect and XrSession.probe call probeCaps; Settings passes force.
  const PROBE_CAP_MS = 1500, LS_XR_CAPS = "apex26.xrCaps";
  let _probeFlight = null;
  function cachedVr() {
    let v = null;
    try { v = localStorage.getItem(LS_XR_CAPS); } catch (_) { /* blocked */ }
    return v === "1" || (v === "0" ? false : null);
  }
  function storeVrCaps(vr) { try { localStorage.setItem(LS_XR_CAPS, vr ? "1" : "0"); } catch (_) { /* blocked */ } }
  function probeLive(timeout) {
    return (async () => {
      try {
        const xr = typeof navigator !== "undefined" && navigator.xr;
        if (!xr) return false;
        if (typeof xr.isSessionSupported !== "function") return null;
        let timer = null;
        const cap = new Promise((resolve) => { if (typeof setTimeout === "function") timer = setTimeout(() => resolve(null), timeout); });
        try {
          const v = await Promise.race([xr.isSessionSupported("immersive-vr"), cap]);
          if (v !== null) storeVrCaps(!!v);
          return v === null ? null : !!v;
        } finally { if (timer !== null) clearTimeout(timer); }
      } catch (_) { return null; }
    })();
  }
  function probeCaps(opts) {
    const force = !!(opts && opts.force);
    const timeout = opts && typeof opts.timeout === "number" ? opts.timeout : PROBE_CAP_MS;
    if (!force) {
      const cached = cachedVr();
      if (cached !== null) return Promise.resolve(cached);
      if (_probeFlight) return _probeFlight;
    }
    const run = probeLive(timeout);
    if (!force) {
      _probeFlight = run;
      run.then(() => { if (_probeFlight === run) _probeFlight = null; }, () => { if (_probeFlight === run) _probeFlight = null; });
    }
    return run;
  }

  async function wantXrBundle() {
    try { if (localStorage.getItem("apex26.xr") === "1") return true; } catch (_) { /* blocked */ }
    try { if (localStorage.getItem(LS_XR_PENDING) === "1") return true; } catch (_) { /* blocked */ }
    if (typeof navigator === "undefined" || !navigator.xr) return false;
    if (cachedVr() !== null) return cachedVr();
    // Only a definite "no headset" skips the fetch; an unknown answer keeps the old one.
    return (await probeCaps()) !== false;
  }

  function recheck() {   // Settings › display: a headset added or removed since the stored answer
    return probeCaps({ force: true }).then((vr) => {
      if (vr) return ensureXr().then((ok) => { if (ok) finish(); return !!ok; });
      if (vr === false && typeof ApexXR !== "undefined") ApexXR.detect();   // adopts the stored "0"
      return false;
    });
  }

  let finish = () => {};
  function mountUi() {
    restorePinnedBackend();
    if (typeof window !== "undefined") {
      window.__apexXr = {
        diag: () => diag(),
        setFoveation: (v) => setFoveation(v),
        canAttach: () => canAttach(),
        ensure: ensureXr,
      };
    }
    finish = () => {
      // RendererBoot runs before the lazy XR bundle exists. Publish the
      // headset capability now so SETTINGS and the next boot share the probe.
      if (typeof ApexXR !== "undefined" && typeof ApexXR.detect === "function") {
        Promise.resolve(ApexXR.detect()).catch(() => { /* optional capability UI */ });
      }
      // A reload loses the click's transient user activation. Let the XR UI
      // prompt for a fresh tap instead of requesting an immersive session here.
      const pendingEnter = consumePendingEnter();
      if (typeof XrUi !== "undefined") XrUi.mount(document.body, pendingEnter);
    };
    if (typeof XrUi !== "undefined") { finish(); return; }
    wantXrBundle().then((want) => (want ? ensureXr() : false)).then((ok) => { if (ok) finish(); }, () => { /* the VR button is optional */ });
  }

  /**
   * After camEye/camTgt are known: publish the seated anchor and, when
   * presenting, overwrite frame matrices with the left eye (viewProj: the
   * union cull frustum of every drawn eye) and return the full eye list for
   * presentXR. Returns null when not in XR.
   */
  const _cullVP = new Float32Array(16), _cullEyes = [];
  const _forward = [0, 0, 1], _up = [0, 1, 0];
  // The first drawn eye's world view (a live eye bag, refreshed each XR frame): XrHud
  // head-locks the comfort vignette to it. applyEyes nulls it on every flat frame.
  let _headView = null;
  function applyEyes(frame, camEye, camTgt, camUp) {
    _headView = null;
    if (!comfort() || typeof XrSession === "undefined" || typeof XrRig === "undefined") return null;
    for (let i = 0; i < 3; i++) _forward[i] = camTgt[i] - camEye[i];
    XrSession.setAnchor(camEye, _forward, camUp || _up);
    const gfx = _boundGfx;
    const layer = gfx && typeof gfx.xrLayer === "function" ? gfx.xrLayer() : (gfx && gfx._xrLayer) || null;
    const eyes = XrSession.eyeFrames(layer);
    if (!eyes || !eyes.length) return null;
    const e0 = eyes[0];
    if (frame && e0) {
      // frame.viewProj is only the CULL frustum here (TLX begin's _frameVP chunk
      // cull, drawWorldMeshes' prop batches, the car cull); each eye renders with
      // its own matrices in presentXR. One eye's planes miss the other's outer
      // wedge, so cull with the union of the drawn eyes (R3-RENDER-3).
      let drawn = 0;
      for (let i = 0; i < eyes.length; i++) {
        const vp = eyes[i].viewport;
        if (!vp || (vp.width > 0 && vp.height > 0)) _cullEyes[drawn++] = eyes[i];
      }
      _cullEyes.length = drawn;
      // Frame matrices: the first DRAWN eye (#10644 X4).
      const src = drawn >= 1 ? _cullEyes[0] : e0;
      if (drawn > 1 && XrRig.unionViewProjTo && XrRig.unionViewProjTo(_cullVP, _cullEyes)) frame.viewProj = _cullVP;
      else if (src.viewProj) frame.viewProj = src.viewProj;
      if (src.proj) frame.proj = src.proj;
      if (src.invProj) frame.invProj = src.invProj;
      if (src.invViewProj) frame.invViewProj = src.invViewProj;
      if (src.view) frame.view = src.view;
      _headView = src.view;
      if (src.eye) frame.eye = src.eye;
    }
    return eyes;
  }

  function present(gfx, eyes, po) {
    if (eyes && gfx && typeof gfx.presentXR === "function") {
      gfx.presentXR(eyes, po);
      _presentCount++;
      return true;
    }
    // No eyes while presenting (missing pose): drop the frame, never the flat present (#10913).
    return !eyes && comfort();
  }

  function diag() {
    const gfx = _boundGfx;
    const presenting = comfort();
    const session = (typeof XrSession !== "undefined") ? XrSession : null;
    const info = (gfx && typeof gfx.xrInfo === "function") ? gfx.xrInfo() : null;
    const fov = (gfx && typeof gfx.getFoveation === "function") ? gfx.getFoveation() : null;
    return {
      presenting: presenting,
      loopByXr: _loopByXr,
      windowPending: !!_pendingTick,
      canAttach: canAttach(),
      backend: session && session.backend ? session.backend() : null,
      features: session && session.enabledFeatures ? session.enabledFeatures() : [],
      frameCount: session && session.frameCount ? session.frameCount() : 0,
      presentCount: _presentCount,
      visible: session && session.isVisible ? session.isVisible() : null,
      foveation: fov,
      draw: info,
      layer: !!(gfx && typeof gfx.xrLayer === "function" && gfx.xrLayer()),
      savedCam: _savedCam,
    };
  }

  function setFoveation(v) {
    const gfx = _boundGfx;
    if (gfx && typeof gfx.setFoveation === "function") return gfx.setFoveation(v);
    return false;
  }

  return {
    bind, mountUi, recheck, storeVrCaps, cachedVr, probeCaps, ensureXr, comfort, headView: () => _headView, camComfort, loopByXr, isBound, canAttach,
    ensureXrBackend, restorePinnedBackend, applyEyes, present, afterTick, chainWindowRaf,
    diag, setFoveation,
    // Test seams: tests/unit/xr-phase0.test.mjs drives these through XrBoot.
    saveAndForceCockpit, restoreSavedCam,
  };
})();
Object.freeze(XrBoot);
