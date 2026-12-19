/* Apex 26 — XROpts: SETTINGS › DISPLAY rows for VR MODE + VR RENDERER.
 *
 * Keys (raw lane via GameStore.store / localStorage):
 *   apex26.xr                 "0"|"1"            default "0"
 *   apex26.xrBackend          "webgl2"|"webgpu"  default "webgl2"
 *   apex26.xrComfortVignette  "0"|"1"            default "0"
 *
 * Rows stay hidden unless immersive-vr is capable (ApexXR caps.vr). Changing
 * either shows "Reload to apply" and reloads outside a race — same pattern as
 * RendererPicker, without the in-race two-tap arm (VR arm is menu-only).
 * Never writes apex26.gfxBackend.
 */
"use strict";

const XROpts = (function () {
  const KEY_XR = "apex26.xr";
  const KEY_BACKEND = "apex26.xrBackend";
  const KEY_INPUT = "apex26.xrInput";
  const KEY_VIGNETTE = "apex26.xrComfortVignette";
  const DEF_XR = "0";
  const DEF_BACKEND = "webgl2";

  let _xr = null;
  let _backend = null;
  let _host = null;
  let _reloadHint = null;

  function store() {
    return (typeof GameStore !== "undefined" && GameStore.store) ? GameStore.store : null;
  }

  function rawGet(key) {
    const s = store();
    if (s && typeof s.raw === "function") return s.raw(key);
    try { return localStorage.getItem(key); } catch (_) { return null; }
  }

  function rawSet(key, val) {
    const s = store();
    if (s && typeof s.rawSet === "function") return s.rawSet(key, val);
    try { localStorage.setItem(key, val); return true; } catch (_) { return false; }
  }

  function readXr() {
    const v = rawGet(KEY_XR);
    if (v == null || v === "") return DEF_XR;
    return (typeof XRPlan !== "undefined" ? XRPlan.normXr(v) : (v === "1" ? "1" : "0"));
  }

  function readBackend() {
    const v = rawGet(KEY_BACKEND);
    if (v == null || v === "") return DEF_BACKEND;
    return (typeof XRPlan !== "undefined" ? XRPlan.normBackend(v) : (v === "webgpu" ? "webgpu" : "webgl2"));
  }

  function xr() {
    if (_xr === null) _xr = readXr() === "1";
    return _xr;
  }

  function setXr(on) {
    const val = !!on;
    if (!rawSet(KEY_XR, val ? "1" : "0")) return false;
    _xr = val;
    if (typeof ApexXR !== "undefined" && ApexXR.invalidate) ApexXR.invalidate();
    return true;
  }

  function xrBackend() {
    if (_backend === null) _backend = readBackend();
    return _backend;
  }

  function setXrBackend(v) {
    const norm = (typeof XRPlan !== "undefined" ? XRPlan.normBackend(v) : (v === "webgpu" ? "webgpu" : "webgl2"));
    if (!rawSet(KEY_BACKEND, norm)) return false;
    _backend = norm;
    if (typeof ApexXR !== "undefined" && ApexXR.invalidate) ApexXR.invalidate();
    return true;
  }

  // Live choice; read on every XR frame so imports and another tab take effect.
  function xrInput() { return rawGet(KEY_INPUT) === "existing" ? "existing" : "controllers"; }
  function setXrInput(v) {
    const mode = v === "existing" ? "existing" : "controllers";
    rawSet(KEY_INPUT, mode);
    if (mode === "existing" && typeof Input !== "undefined" && Input.remoteLost) Input.remoteLost("xr");
    return mode;
  }

  function comfortVignette() { const v = rawGet(KEY_VIGNETTE); return v === "1" || v === "on"; }
  function setComfortVignette(on) { const val = !!on; rawSet(KEY_VIGNETTE, val ? "1" : "0"); return val; }

  function inRace() {
    try {
      return typeof document !== "undefined" && document.body && document.body.dataset.race === "1";
    } catch (_) { return false; }
  }

  function requestReload() {
    if (inRace()) {
      showHint("Finish the race, then reload to apply VR settings");
      return;
    }
    showHint("RELOADING…");
    try { location.reload(); } catch (_) { /* */ }
  }

  function showHint(msg) {
    if (!_reloadHint) return;
    _reloadHint.textContent = msg;
    _reloadHint.hidden = false;
  }

  const SAVE_FAIL_HINT = "Could not save VR setting";

  function onXrPrefWrite(ok) {
    if (!ok) {
      showHint(SAVE_FAIL_HINT);
      return;
    }
    requestReload();
  }

  function capsVr() {
    if (typeof ApexXR !== "undefined" && ApexXR.caps) {
      try { return !!ApexXR.caps().vr; } catch (_) { return false; }
    }
    try { return localStorage.getItem("apex26.xrCaps") === "1"; } catch (_) { return false; }
  }

  function setRowsVisible(on) {
    if (!_host) return;
    _host.hidden = !on;
  }

  function onCaps(caps) {
    setRowsVisible(!!(caps && caps.vr));
  }

  function initUI() {
    if (typeof document === "undefined") return;
    if (typeof SettingRow === "undefined") return;
    if (document.getElementById("pm-xr-mode")) return;

    const panel = document.getElementById("pm-panel-display");
    const hostParent = panel || (document.getElementById("pm-res") && document.getElementById("pm-res").parentNode);
    if (!hostParent) return;

    const wrap = document.createElement("div");
    wrap.id = "pm-xr-block";
    wrap.hidden = !capsVr();

    const head = document.createElement("h3");
    head.className = "pm-group-h";
    head.textContent = "VR";
    wrap.appendChild(head);

    const modeRow = SettingRow.build("pm-xr-mode", "VR MODE", [
      ["off", "OFF"],
      ["on", "ON"],
    ]);
    modeRow.row.title = "Arm VR mode: loads VR support at start-up and shows ENTER VR on a phone. On a renderer that cannot present to a headset, ENTER VR switches to THREE WebGL2 for that visit and reloads (never mid-race); your RENDERER pick comes back afterwards.";
    SettingRow.wire(modeRow.row, {
      read: () => (xr() ? "on" : "off"),
      write: (v) => { onXrPrefWrite(setXr(v === "on")); },
    });
    wrap.appendChild(modeRow.row);

    const backendRow = SettingRow.build("pm-xr-backend", "VR RENDERER", [
      ["webgl2", "WEBGL2 (RECOMMENDED)"],
      ["webgpu", "WEBGPU (EXPERIMENTAL)"],
    ]);
    backendRow.row.title = "VR presents through WebGL2 (THREE WebGL2) either way: a WebGPU headset session is not wired yet, so WEBGPU is kept as a preference only. Reload to apply.";
    SettingRow.wire(backendRow.row, {
      read: () => xrBackend(),
      write: (v) => { onXrPrefWrite(setXrBackend(v)); },
    });
    wrap.appendChild(backendRow.row);

    const inputRow = SettingRow.build("pm-xr-input", "VR DRIVING", [
      ["controllers", "VR CONTROLLERS"], ["existing", "EXISTING CONTROLS"],
    ]);
    inputRow.row.title = "Use VR triggers and stick, or keep your wheel, keyboard or paired phone. Pause, recenter and VR menu controls remain available. Applies immediately.";
    SettingRow.wire(inputRow.row, { read: xrInput, write: setXrInput });
    wrap.appendChild(inputRow.row);

    const vigRow = SettingRow.build("pm-xr-vignette", "VR COMFORT VIGNETTE", [["off", "OFF"], ["on", "ON"]]);
    vigRow.row.title = "Edge darkening in VR under braking and yaw. Off by default. Applies immediately.";
    SettingRow.wire(vigRow.row, { read: () => (comfortVignette() ? "on" : "off"), write: (v) => setComfortVignette(v === "on") });
    wrap.appendChild(vigRow.row);

    const hint = document.createElement("p");
    hint.id = "pm-xr-reload";
    hint.className = "tune-label";
    hint.hidden = true;
    hint.textContent = "Reload to apply";
    wrap.appendChild(hint);
    _reloadHint = hint;

    const adv = document.getElementById("pm-display-adv");
    const cock = document.getElementById("pm-cockpit");
    // In HUD & CAMERA, VR follows CAMERA FEEL and precedes COCKPIT.
    hostParent.insertBefore(wrap, adv && adv.parentNode === hostParent ? adv.nextSibling
      : cock && cock.parentNode === hostParent ? cock : null);
    _host = wrap;
    // Boots read apex26.xrCaps; this page is the one re-ask (#5417).
    if (typeof SettingsNav !== "undefined") SettingsNav.onEnter((id) => { if (id === "display") XrBoot.recheck(); });
  }

  if (typeof document !== "undefined") {
    const atGate = () => {
      if (typeof SettingsNav !== "undefined" && SettingsNav.lazy) SettingsNav.lazy(initUI); else initUI();
    };
    atGate();   // SettingsNav.lazy queues for any readyState: no DCL hop ahead of the gate (#4798)
  }

  // Runtime surface: the readers (ApexXR, XrSession, XrUi, store) and onCaps
  // (ApexXR). The setters, initUI and capsVr are called only inside this module;
  // unit tests reach them through _test (#11790 B3; key set pinned in xr-opts.test).
  return {
    xrInput, xr, xrBackend, comfortVignette, onCaps,
    _test: Object.freeze({
      setXrInput, setXr, setXrBackend, setComfortVignette, initUI, capsVr, onXrPrefWrite, showHint, requestReload,
    }),
  };
})();
Object.freeze(XROpts);
