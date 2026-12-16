/* Apex 26 — ApexXR: thin façade over XRPlan + XrSession for boot / settings.
 *
 * Owns the cached plan, capability probe → apex26.xrCaps latch (written through
 * XrBoot.storeVrCaps, the one writer), bootPick()
 * and noteFallback() for the post-boot ladder. plan/stats/fallbacks are a
 * diagnostics surface (specs, console): no js/ caller reads them.
 * Does NOT own the immersive session — that stays XrSession.
 *
 * Storage (all apex26.-prefixed):
 *   apex26.xr          "0"|"1"     VR mode armed (XROpts)
 *   apex26.xrBackend   webgl2|webgpu
 *   apex26.xrCaps      "0"|"1"     last positive immersive-vr detect (sync boot)
 *   apex26.xrFallback  sessionStorage "webgl2" after a failed WebGPU XR attempt
 */
"use strict";

const ApexXR = (function () {
  const LS_XR = "apex26.xr";
  const LS_BACKEND = "apex26.xrBackend";
  const LS_CAPS = "apex26.xrCaps";
  const SS_FALLBACK = "apex26.xrFallback";
  const FALLBACK_CAP = 8;   // live noteFallback entries kept (newest win)

  let _plan = null;
  let _caps = null;
  let _fallbacks = [];
  let _detecting = null;

  function lsGet(k) {
    try { return localStorage.getItem(k); } catch (_) { return null; }
  }
  function lsSet(k, v) {
    try { localStorage.setItem(k, v); return true; } catch (_) { return false; }
  }
  function ssGet(k) {
    try { return sessionStorage.getItem(k); } catch (_) { return null; }
  }
  function ssSet(k, v) {
    try { sessionStorage.setItem(k, v); return true; } catch (_) { return false; }
  }

  // The one apex26.xrCaps writer is the eager XrBoot.storeVrCaps (it must hold when
  // no XR bundle loads); this module only reads LS_CAPS.
  function xrBoot() {
    return typeof XrBoot !== "undefined" ? XrBoot : null;
  }
  function storeCaps(vr) {
    const boot = xrBoot();
    if (boot && boot.storeVrCaps) boot.storeVrCaps(vr);
  }

  function readPrefs() {
    let xr = "0";
    let xrBackend = "webgl2";
    let gfxBackend = null;
    try {
      if (typeof XROpts !== "undefined") {
        xr = XROpts.xr() ? "1" : "0";
        xrBackend = XROpts.xrBackend();
      } else {
        xr = XRPlan.normXr(lsGet(LS_XR));
        xrBackend = XRPlan.normBackend(lsGet(LS_BACKEND));
      }
      gfxBackend = lsGet("apex26.gfxBackend");
    } catch (_) { /* storage blocked */ }
    return { xr, xrBackend, gfxBackend };
  }

  function questUa(ua) {
    return /OculusBrowser/i.test(ua || "");
  }

  function syncCapsFromCache() {
    const cached = lsGet(LS_CAPS);
    return {
      xr: typeof navigator !== "undefined" && !!navigator.xr,
      vr: cached === "1",
      gpu: typeof navigator !== "undefined" && !!navigator.gpu,
      xrgpu: typeof globalThis !== "undefined" && typeof globalThis.XRGPUBinding !== "undefined",
      mobileQuest: typeof navigator !== "undefined" && questUa(navigator.userAgent),
    };
  }

  /** Capability probe. A stored apex26.xrCaps answer is adopted WITHOUT asking navigator.xr
   *  (#4324 / #5417: the ask bars the bfcache), synchronously, so XrSession is seeded before
   *  XrUi.mount looks; `force` asks anyway. The live ask is XrBoot.probeCaps (one cache,
   *  one timeout). Without that owner, detect reads the latch only. */
  async function detect(force) {
    if (_detecting && !force) return _detecting;
    // A forced call while a probe is in flight runs its own forced probe after
    // it, never the in-flight unforced answer (#10644 X5). With nothing in
    // flight the probe starts synchronously, so a cached answer still seeds
    // XrSession before detect() returns.
    const p = _detecting
      ? _detecting.catch(() => { /* the forced probe answers instead */ }).then(() => probe(force))
      : probe(force);
    _detecting = p;
    try {
      return await p;
    } finally {
      if (_detecting === p) _detecting = null;
    }
  }

  async function probe(force) {
    const caps = syncCapsFromCache();
    caps.xr = typeof navigator !== "undefined" && !!navigator.xr;
    caps.gpu = typeof navigator !== "undefined" && !!navigator.gpu;
    caps.xrgpu = typeof globalThis !== "undefined" && typeof globalThis.XRGPUBinding !== "undefined";
    caps.mobileQuest = typeof navigator !== "undefined" && questUa(navigator.userAgent);
    // Only rewrite apex26.xrCaps when the probe settles. A throw must not wipe
    // a positive latch (bootPick / VR rows still need the last good detect).
    const stored = lsGet(LS_CAPS);
    const boot = xrBoot();
    const shared = !!(boot && typeof boot.probeCaps === "function" && typeof boot.cachedVr === "function");
    let known = true;
    let adopted = false;
    if (!force) {
      if (shared) {
        const cached = boot.cachedVr();
        if (cached !== null) { caps.vr = cached; adopted = true; }
      } else if (stored === "1" || stored === "0") {
        caps.vr = stored === "1";
        adopted = true;
      }
      // A stored yes outlives navigator.xr (browser swap, WebXR switched off): no navigator.xr is a definite no.
      if (adopted && caps.vr && !caps.xr) { caps.vr = false; storeCaps(false); }
    }
    if (!adopted && shared) {
      const v = await boot.probeCaps(force ? { force: true } : undefined);
      if (v === null) { known = false; caps.vr = stored === "1"; }
      else {
        caps.vr = !!v;
        // probeCaps stores a live yes/no. "no navigator.xr" is a definite no it does not store.
        if (!caps.xr) storeCaps(false);
      }
    } else if (!adopted) {
      caps.vr = false;
      // Only "no navigator.xr" is a definite no. An xr object without isSessionSupported answers nothing
      // (XrBoot.probeCaps returns null there), and a stored "0" would stick until Settings > Display rechecks.
      if (!caps.xr) storeCaps(false);
    }
    _caps = caps;
    _plan = null; // invalidate so plan() re-resolves
    if (known && typeof XrSession !== "undefined" && XrSession.seed) XrSession.seed(caps.vr);
    if (typeof XROpts !== "undefined" && XROpts.onCaps) {
      try { XROpts.onCaps(caps); } catch (_) { /* UI optional */ }
    }
    return caps;
  }

  function caps() {
    if (_caps) return _caps;
    _caps = syncCapsFromCache();
    return _caps;
  }

  function plan(force) {
    if (_plan && !force) return _plan;
    const boot = { xrFallback: ssGet(SS_FALLBACK) };
    const resolved = XRPlan.resolve({ caps: caps(), prefs: readPrefs(), boot });
    _plan = resolved;
    return resolved;
  }

  /** Sync boot override read by renderer-boot.js storedBackendPreference().
   *  null ⇒ leave the 2D pick alone. ApexXR is LAZY_XR, so on a real boot it is
   *  not loaded when that read runs and this never steers one; the ENTER VR
   *  pin + reload (XrBoot.ensureXrBackend) is what switches the renderer. */
  function bootPick() {
    const p = plan(true);
    if (p.xrMode !== "armed") return null;
    return p.backendPref || null;
  }

  // Plan-derived entries first, then the live ones noteFallback recorded (#12545).
  function fallbacks() {
    return plan().fallbacks.concat(_fallbacks);
  }

  function noteFallback(from, to, reason) {
    const entry = { from: String(from || ""), to: String(to || ""), reason: String(reason || "") };
    _fallbacks.push(entry);
    if (_fallbacks.length > FALLBACK_CAP) _fallbacks.splice(0, _fallbacks.length - FALLBACK_CAP);
    try { Log.warn("xr", entry.from + "→" + entry.to + ": " + entry.reason); } catch (_) { /* */ }
    if (entry.to === "webgl2") ssSet(SS_FALLBACK, "webgl2");
    _plan = null;
    return entry;
  }

  function stats() {
    const p = plan();
    const session = (typeof XrSession !== "undefined") ? XrSession : null;
    return {
      path: p.path,
      xrMode: p.xrMode,
      backendPref: p.backendPref,
      reasons: p.reasons.slice(),
      fallbacks: fallbacks(),
      caps: caps(),
      presenting: !!(session && session.isPresenting && session.isPresenting()),
      sessionBackend: session && session.backend ? session.backend() : null,
      frameCount: session && session.frameCount ? session.frameCount() : 0,
    };
  }

  function invalidate() {
    _plan = null;
    _caps = null;   // re-read apex26.xrCaps: XrBoot.recheck may have rewritten it
  }

  return {
    detect, caps, plan, bootPick, fallbacks, noteFallback, stats, invalidate,
  };
})();
Object.freeze(ApexXR);
