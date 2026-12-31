/* Apex 26 — ENTER VR button.
 *
 * Shown only after navigator.xr.isSessionSupported('immersive-vr') resolves
 * true. A visible button always either starts VR, switches the renderer to the
 * XR-capable TLX+WebGL2 path (reload once), or shows a clear error — never a
 * silent no-op on GLX / WGX / default TLX-WebGPU.
 *
 * A phone (Chromium answers immersive-vr for Cardboard) shows it only once
 * SETTINGS › VR MODE is ON; ENTER is hidden while a race runs (body.in-race,
 * css/loading.css) and XrBoot.ensureXrBackend refuses its reload mid-race.
 */
"use strict";

const XrUi = (function () {
  let _btn = null, _status = null;
  let _mounted = false;
  let _unsub = null;
  let _msgTimer = 0;
  let _enterPrompt = false;
  let _tap = 0; // bumped by every enter/cancel tap: a superseded start never flashes

  function ensureButton() {
    if (_btn) return _btn;
    const b = document.createElement("button");
    b.id = "xr-enter";
    b.type = "button";
    b.title = "VR: A/X recenter, B/Y pause. Supported overlay menus: stick navigate, A/X select, B/Y back.";
    b.hidden = true;
    b.setAttribute("aria-label", "Enter VR");
    b.setAttribute("aria-pressed", "false");
    b.textContent = "ENTER VR";
    b.addEventListener("click", onClick);
    _btn = b;
    return b;
  }

  function flashMessage(msg) {
    ensureButton();
    _btn.textContent = msg;
    _btn.setAttribute("aria-label", msg);
    if (_status) _status.textContent = msg;
    _btn.disabled = true;
    if (_msgTimer) clearTimeout(_msgTimer);
    _msgTimer = setTimeout(() => {
      _msgTimer = 0;
      _btn.disabled = false;
      syncLabel();
    }, 3500);
  }

  // In VR from the moment the browser grants a session, not only once its first
  // frame runs: a stuck attach must still offer EXIT VR (#8328 row 4).
  function inSession() {
    if (typeof XrSession === "undefined") return false;
    if (XrSession.isPresenting()) return true;
    return typeof XrSession.getSession === "function" && !!XrSession.getSession();
  }

  async function onClick(e) {
    if (e) { e.preventDefault(); e.stopPropagation(); }
    if (typeof XrSession === "undefined") return;
    if (_btn && _btn.disabled) return;
    if (_status) _status.textContent = "";
    // A tap while requestSession is still pending cancels it: end() bumps the
    // generation, so startSession ends the late session (#10161 X5).
    const starting = typeof XrSession.isStarting === "function" && XrSession.isStarting();
    if (inSession() || starting) {
      if (starting) ++_tap;
      await XrSession.end();
      syncLabel();
      return;
    }
    // Both armed and spontaneous entry use the proven, reversible TLX pin.
    // A reload hint alone cannot change a lazy-bundle boot's renderer.
    if (typeof XrBoot !== "undefined") {
      const gate = XrBoot.ensureXrBackend();
      if (gate.reloading) { flashMessage("SWITCHING…"); return; }
      if (!gate.ok) { flashMessage(gate.message || "VR UNAVAILABLE"); return; }
    }
    _enterPrompt = false;
    const tap = ++_tap;
    syncLabel();
    try {
      const s = await XrSession.start();
      if (!s && tap !== _tap) return; // cancelled or superseded by a later tap: no error flash
      if (!s) {
        const err = XrSession.lastError && XrSession.lastError();
        flashMessage((err && (err.message || String(err))) || "VR FAILED");
      }
    } catch (err) {
      flashMessage((err && err.message) || "VR FAILED");
    }
  }

  function syncLabel() {
    if (!_btn || _btn.disabled) return;
    const on = inSession();
    _btn.textContent = on ? "EXIT VR" : _enterPrompt ? "TAP TO ENTER VR" : "ENTER VR";
    _btn.setAttribute("aria-label", on ? "Exit VR" : _enterPrompt ? "Tap to enter VR" : "Enter VR");
    Dom.paintPressed(_btn, on);
  }

  // A handheld (phone / tablet), not a headset browser: Quest, Pico and Wolvic
  // UAs say so; Android phones and iPhones say Mobile / Android / iPhone.
  function handheld() {
    const nav = typeof navigator !== "undefined" ? navigator : null;
    const ua = (nav && nav.userAgent) || "";
    if (/OculusBrowser|Quest|Pico|Wolvic|VR\b/i.test(ua)) return false;
    if (nav && nav.userAgentData && nav.userAgentData.mobile === true) return true;
    return /Android|Mobi|iPhone|iPad/i.test(ua);
  }
  function vrModeOn() {
    if (typeof XROpts !== "undefined" && typeof XROpts.xr === "function") {
      try { return !!XROpts.xr(); } catch (_) { /* fall through */ }
    }
    try { return localStorage.getItem("apex26.xr") === "1"; } catch (_) { return false; }
  }
  /** Supported, and on a handheld only when the player armed VR MODE. */
  function allowed(supported) {
    if (!supported) return false;
    if (typeof XrSession !== "undefined" && XrSession.isPresenting && inSession()) return true;
    return !handheld() || vrModeOn();
  }

  function show(on) {
    ensureButton();
    on = allowed(!!on);
    _btn.hidden = !on;
    if (on) syncLabel();
  }

  function mount(parent, pendingEnter) {
    if (pendingEnter) _enterPrompt = true;
    if (_mounted) { syncLabel(); return _btn; }
    const host = parent || document.body;
    ensureButton();
    host.appendChild(_btn);
    _status = document.createElement("span");
    _status.id = "xr-entry-status";
    _status.setAttribute("role", "status");
    host.appendChild(_status);
    _btn.setAttribute("aria-describedby", _status.id);
    _mounted = true;
    if (typeof XrSession !== "undefined") {
      _unsub = XrSession.on((ev) => {
        if (ev === "capability") {
          show(!!XrSession.isSupported());
        } else if (ev === "attach" || ev === "start" || ev === "end") {
          syncLabel();
          show(!!XrSession.isSupported());
        }
      });
      // Kick the probe; button stays hidden until capability fires true.
      // Visible ⇒ immersive-vr is supported; click path always acts (attach,
      // backend switch+reload, or flashMessage) — never a silent no-op.
      // A seeded answer (XrBoot, from apex26.xrCaps) must not re-ask navigator.xr (#4324, #5417).
      if (typeof XrSession.isProbed === "function" && XrSession.isProbed()) show(!!XrSession.isSupported());
      else Promise.resolve(XrSession.probe()).then((ok) => { if (_mounted) show(!!ok); });
    }
    return _btn;
  }

  function unmount() {
    if (_unsub) { try { _unsub(); } catch (_) { /* */ } _unsub = null; }
    if (_msgTimer) { clearTimeout(_msgTimer); _msgTimer = 0; }
    if (_btn && _btn.parentNode) _btn.parentNode.removeChild(_btn);
    _status?.parentNode?.removeChild(_status);
    _btn = _status = null;
    _mounted = false;
    _enterPrompt = false;
  }

  // Runtime surface: mount (XrBoot). The rest is reached only by unit tests,
  // so it lives under _test (#11790 B3; the key set is pinned in xr-phase0).
  return {
    mount,
    _test: Object.freeze({ unmount, ensureButton, show, syncLabel, onClick, flashMessage }),
  };
})();
Object.freeze(XrUi);
