/* Apex 26 — a player-controlled escape from a known failed WebGPU renderer.
 * The shell still records every error in its diagnostic ring. Its error hooks
 * call handle() before painting a raw stack; unrelated errors keep that path.
 * No automatic renderer switch or reload. applyBackend owns race confirmation,
 * sentinel disarm, saved preference and the bounded reload policy. */
const GfxRecovery = (() => {
  "use strict";

  function knownFailure(error, state) {
    const message = String(error && (error.message || error) || "");
    const stack = String(error && error.stack || "");
    // A browser OperationError alone is not evidence of a graphics failure.
    // This signature came from a three WebGPU popErrorScope rejection. Require
    // BOTH that vendor stack and a currently bound WebGPU backend.
    return !!(state && state.api === "webgpu" && /Instance dropped in popErrorScope/i.test(message) &&
      /three[.]webgpu(?:[.]min)?[.]js/i.test(stack));
  }

  function create(options = {}) {
    const doc = options.document || (typeof document !== "undefined" ? document : null);
    const backend = options.backendState || (() => {
      try { return typeof GLX !== "undefined" && GLX.backendState ? GLX.backendState() : null; } catch (_) { return null; }
    });
    const apply = options.applyBackend || ((name, button) =>
      typeof RendererPicker !== "undefined" && RendererPicker.applyBackend ? RendererPicker.applyBackend(name, button) : false);
    const clipboard = options.clipboard || ((value) =>
      typeof ApexClipboard !== "undefined" && ApexClipboard.write ? ApexClipboard.write(value) : Promise.resolve(false));
    let card = null, counter = null, details = null, copyStatus = null;
    let occurrences = 0, reason = "", lastKind = "", dismissed = false;
    let snapshot = null, lastRaise = null;

    function insideCard(node) {
      for (let n = node; n; n = n.parentNode) if (n === card) return true;
      return false;
    }
    // Only a dialog or popover can cover the card; a <details> must not re-raise it.
    function isLayer(node) {
      return !!node && (node.tagName === "DIALOG" ||
        (typeof node.hasAttribute === "function" && node.hasAttribute("popover")));
    }
    function raiseCard(opening) {
      if (!card || dismissed) return;
      // DETAILS lives in the card. Its toggle (and the open attribute) used to
      // hidePopover+showPopover, which dropped scroll position and focus.
      // https://developer.mozilla.org/en-US/docs/Web/API/HTMLElement/toggle_event
      if (opening && insideCard(opening)) return;
      let host = doc.body;
      // A body-level popover becomes inert when a modal opens above it. Put
      // recovery INSIDE that modal, then promote it to the top layer again.
      if (opening && opening.tagName === "DIALOG" && opening.open) host = opening;
      else if (doc.querySelectorAll) {
        const dialogs = doc.querySelectorAll("dialog[open]");
        if (dialogs.length) host = dialogs[dialogs.length - 1];
      }
      // A dialog open fires toggle AND the observer: raise once per opener.
      let shown = false;
      try { shown = !!(card.matches && card.matches(":popover-open")); } catch (_) { /* no Popover API */ }
      if (shown && card.parentNode === host && (opening || null) === lastRaise) return;
      lastRaise = opening || null;
      try {
        if (card.hidePopover && shown) card.hidePopover();
        if (card.parentNode !== host) host.appendChild(card);
        if (card.showPopover) card.showPopover();
      } catch (_) { /* older browsers still get a card inside their modal */ }
    }
    function watchLayers() {
      // toggle covers popovers; open-attribute observation also covers older
      // dialog implementations. Repeated graphics errors do not raise it.
      // https://developer.mozilla.org/en-US/docs/Web/API/HTMLElement/showPopover
      if (doc.addEventListener) doc.addEventListener("toggle", (event) => {
        if (event.target === card || insideCard(event.target) || !isLayer(event.target)) return;
        raiseCard(event.newState === "open" ? event.target : null);
      }, true);
      if (typeof MutationObserver === "function") {
        const observer = new MutationObserver((records) => {
          for (const record of records) {
            if (record.target === card || insideCard(record.target) || record.attributeName !== "open" ||
              !isLayer(record.target)) continue;
            raiseCard(record.target.open ? record.target : null);
            break;
          }
        });
        observer.observe(doc.body, { subtree: true, attributes: true, attributeFilter: ["open"] });
      }
    }

    function diagnostics() {
      let build = null, errors = [];
      try {
        if (typeof window !== "undefined") { build = window.__APEX_BUILD || null; errors = window.__apexErrors || []; }
      } catch (_) { /* diagnostics must work with a partial shell */ }
      return { build, occurrences, reason, kind: lastKind, backend: snapshot, errors };
    }
    function ensureCard() {
      if (card || !doc || !doc.createElement || !doc.body) return !!card;
      card = doc.createElement("section");
      card.id = "gfx-recovery";
      card.setAttribute("popover", "manual");
      card.setAttribute("role", "region"); card.setAttribute("aria-labelledby", "gfx-recovery-title");
      card.style.cssText = "position:fixed;z-index:99999;inset:auto 12px 12px;margin:auto;max-width:480px;max-height:85vh;overflow:auto;padding:16px;background:#15191e;color:#fff;border:1px solid #8d9bab;border-radius:12px;font:16px/1.5 system-ui;box-shadow:0 4px 24px #0008";
      const title = doc.createElement("h2"); title.id = "gfx-recovery-title"; title.textContent = "Graphics interrupted";
      const message = doc.createElement("p");
      message.textContent = "The 3D view stopped responding. You can reload using WebGL2 compatibility mode.";
      counter = doc.createElement("p"); counter.setAttribute("role", "status");
      const retry = doc.createElement("button"); retry.type = "button"; retry.textContent = "USE WEBGL2 AND RELOAD";
      retry.onclick = () => {
        if (apply("webgl2", retry)) retry.disabled = true;
        else if (typeof setTimeout === "function") setTimeout(() => {
          if (!retry.disabled && !(retry.dataset && retry.dataset.armed)) retry.textContent = "USE WEBGL2 AND RELOAD";
        }, (typeof RendererPicker !== "undefined" && RendererPicker.ARM_MS || 6000) + 20);
      };
      const copy = doc.createElement("button"); copy.type = "button"; copy.textContent = "COPY DIAGNOSTICS";
      copyStatus = doc.createElement("p"); copyStatus.setAttribute("role", "status");
      copy.onclick = async () => {
        try { copyStatus.textContent = await clipboard(JSON.stringify(diagnostics(), null, 2)) ? "Diagnostics copied" : "Could not copy; open DETAILS to select them"; }
        catch (_) { copyStatus.textContent = "Could not copy; open DETAILS to select them"; }
      };
      const dismiss = doc.createElement("button"); dismiss.type = "button"; dismiss.textContent = "DISMISS";
      dismiss.onclick = () => { dismissed = true; if (card.hidePopover) { try { card.hidePopover(); } catch (_) { /* already closed */ } } card.hidden = true; };
      const disclosure = doc.createElement("details"), summary = doc.createElement("summary");
      summary.textContent = "DETAILS"; details = doc.createElement("pre");
      details.style.cssText = "white-space:pre-wrap;overflow-wrap:anywhere;font:var(--fs-2, 1rem)/1.4 monospace;user-select:text";
      disclosure.appendChild(summary); disclosure.appendChild(details);
      for (const el of [title, message, counter, retry, copy, dismiss, copyStatus, disclosure]) card.appendChild(el);
      doc.body.appendChild(card);
      raiseCard(); watchLayers();
      // Announce a newly shown recovery action once; repeated errors never
      // steal focus or reopen a card the player deliberately dismissed.
      retry.focus();
      return true;
    }
    function handle(kind, error) {
      let state;
      try { state = backend(); } catch (_) { return false; }
      if (!knownFailure(error, state)) return false;
      if (!ensureCard()) return false;
      occurrences++; reason = String(error.message || error).slice(0, 400); lastKind = String(kind || "error"); snapshot = state;
      counter.textContent = occurrences === 1 ? "One graphics error recorded" : occurrences + " graphics errors recorded";
      details.textContent = JSON.stringify(diagnostics(), null, 2);
      card.hidden = dismissed;
      return true;
    }
    return { handle, diagnostics, state: () => ({ occurrences, dismissed }) };
  }
  const live = create();
  // The shell's error overlay is registered in the bubble phase. A known
  // WebGPU failure is claimed here, in capture, so the player gets the
  // WebGL2 card instead of a raw stack. Anything else falls through.
  const w = typeof window !== "undefined" ? window : null;
  if (w && typeof w.addEventListener === "function" && !w.__apexGfxRecovery) {
    w.__apexGfxRecovery = true;
    const route = (event) => {
      const error = event && (event.error || event.reason);
      if (!error) return;
      let claimed = false;
      try { claimed = live.handle(event.reason ? "rejection" : "error", error); }
      catch (e) { claimed = false; /* a broken card must not swallow the shell */ }
      if (!claimed) return;
      try {
        if (w.__apexErrors && w.__apexErrors.push) {
          w.__apexErrors.push({ t: Date.now(), kind: event.reason ? "rejection" : "error",
            msg: String(error.message || error).slice(0, 400), detail: String(error.stack || "").slice(0, 800) });
          if (w.__apexErrors.length > 40) w.__apexErrors.shift();
        }
      } catch (e) { /* the ring is optional; the card already has the message */ }
      if (event.preventDefault) event.preventDefault();
      if (event.stopImmediatePropagation) event.stopImmediatePropagation();
    };
    w.addEventListener("error", route, true);
    w.addEventListener("unhandledrejection", route, true);
  }
  // The "Graphics unavailable" panel (#nogl) a dead renderer paints: RETRY / USE WEBGL2 / COPY DIAGNOSTICS / HELP /
  // DATA HUB. Moved from js/perf/renderer-picker.js (#7151 row 9), behaviour identical; RendererPicker forwards to it
  // and its key lists, defaultBackend and ctx-loss scrub are read at CALL time.

// Boot can fail before game.js wires TopModal, HELP, or the lazy Data Hub.
// Keep the terminal screen usable without relying on any of those late paths.
function unavailableDiagnostics() {
  let stored = null;
  try { stored = localStorage.getItem("apex26.gfxBackend"); } catch (_) { stored = "storage-blocked"; }
  const valid = stored === "webgl2" || stored === "three" || stored === "webgpu";
  return JSON.stringify({
    renderer: { stored, requested: valid ? stored : (stored == null ? RendererPicker.defaultBackend() : "webgl2") },
    browser: {
      webgl2API: typeof WebGL2RenderingContext !== "undefined",
      webgpuAPI: typeof navigator !== "undefined" && !!navigator.gpu,
    },
  }, null, 2);
}
function closeUnavailableDialog(dialog) {
  if (!dialog) return;
  dialog.hidden = true;
  if (dialog.open && typeof dialog.close === "function") {
    try { dialog.close(); } catch (_) { /* already closed */ }
  }
}
let unavailableDefaults = null;
function setUnavailableDefaults(defs) {
  unavailableDefaults = defs && typeof defs === "object" ? defs : null;
}
function openUnavailableDialog(dialog, closeButton, returnFocus) {
  if (!dialog) return;
  dialog.hidden = false;
  if (!dialog.open && typeof dialog.showModal === "function") {
    try { dialog.showModal(); } catch (_) { /* non-dialog harness / detached node */ }
  }
  if (!dialog.__apexGraphicsRecoveryWired) {
    dialog.__apexGraphicsRecoveryWired = true;
    if (dialog.addEventListener) dialog.addEventListener("cancel", (e) => {
      if (e && e.preventDefault) e.preventDefault();
      if (closeButton && closeButton.click) closeButton.click();
      else closeUnavailableDialog(dialog);
    });
    if (closeButton && closeButton.addEventListener) closeButton.addEventListener("click", () => {
      queueMicrotask(() => {
        closeUnavailableDialog(dialog);
        if (returnFocus && returnFocus.focus) returnFocus.focus();
      });
    });
  }
  queueMicrotask(() => { if (closeButton && closeButton.focus) closeButton.focus(); });
}
function clearGfxBootRecovery({ webgl2Pick = false } = {}) {
  try {
    for (const k of RendererPicker.RENDERER_LS_KEYS) {
      if (k !== "apex26.gfxBackend") localStorage.removeItem(k);
    }
    if (webgl2Pick) localStorage.setItem("apex26.gfxBackend", "webgl2");
  } catch (_) { /* blocked storage */ }
  try {
    for (const k of RendererPicker.RENDERER_SS_KEYS) sessionStorage.removeItem(k);
  } catch (_) { /* blocked storage */ }
  RendererPicker.clearCtxLostWindowName();
}
function showUnavailable(opts) {
  opts = unavailableDefaults ? Object.assign({}, unavailableDefaults, opts || {}) : opts || {};
  const panel = opts.panel;
  // APEX_SURVEY_HUD=1 (#1034): keep cockpit chrome for Wave-3 shots even when
  // gfx is dead (ctxLost / Graphics unavailable — #1033). Do not hide #hud or
  // leave #nogl covering the survey target.
  const survey = typeof SurveyHud !== "undefined" && SurveyHud.armed && SurveyHud.armed();
  if (survey) {
    if (panel) panel.hidden = true;
    if (opts.hud) { opts.hud.hidden = false; if ("inert" in opts.hud) opts.hud.inert = false; }
    if (opts.overlay) { opts.overlay.hidden = true; if ("inert" in opts.overlay) opts.overlay.inert = false; }
    try {
      SurveyHud.holdChrome({
        document: typeof document !== "undefined" ? document : null,
        els: { hud: opts.hud, overlay: opts.overlay, nogl: panel },
      });
    } catch (_) { /* holdChrome best-effort */ }
    return;
  }
  if (opts.hud) { opts.hud.hidden = true; opts.hud.inert = true; }
  if (opts.overlay) { opts.overlay.hidden = true; opts.overlay.inert = true; }
  // #loading and #race-settings (a top-layer dialog) must not sit over this fallback.
  const get = typeof document !== "undefined" && document.getElementById;
  if (typeof get === "function") {
    for (const id of ["loading", "race-settings"]) { const el = get.call(document, id); if (el) el.hidden = true; }
  }
  if (!panel) return;
  panel.textContent = "";
  const body = document.createElement("div");
  const title = document.createElement("h2");
  const detail = document.createElement("p");
  const actions = document.createElement("div");
  const status = document.createElement("p");
  const buttons = ["RETRY", "USE WEBGL2", "COPY DIAGNOSTICS", "HELP", "DATA HUB"]
    .map((label) => { const b = document.createElement("button"); b.type = "button"; b.textContent = label; return b; });
  const [retry, webgl, diagnostics, help, data] = buttons;
  body.setAttribute("data-gfx-recovery", ""); actions.setAttribute("data-gfx-recovery-actions", "");
  status.setAttribute("role", "status"); status.setAttribute("aria-live", "polite");
  title.textContent = "Graphics unavailable";
  detail.textContent = "Apex 26 could not start a compatible graphics renderer. You can retry, select the WebGL2 fallback, or use the game’s help and data tools.";
  retry.onclick = () => {
    clearGfxBootRecovery();
    try { location.reload(); } catch (_) { /* embedded host */ }
  };
  webgl.onclick = () => {
    clearGfxBootRecovery({ webgl2Pick: true });
    try { location.reload(); } catch (_) { /* embedded host */ }
  };
  diagnostics.onclick = async () => {
    status.textContent = await ApexClipboard.write(unavailableDiagnostics())
      ? "Renderer diagnostics copied." : "Could not copy diagnostics.";
  };
  help.onclick = () => {
    if (!opts.helpDialog) return;
    openUnavailableDialog(opts.helpDialog, opts.helpClose, help);
  };
  data.onclick = async () => {
    data.disabled = true;
    status.textContent = "Loading Data Hub…";
    try {
      const ensure = typeof opts.ensureDataHub === "function" ? opts.ensureDataHub : null;
      const open = typeof opts.openDataHub === "function" ? opts.openDataHub : null;
      let ok = false;
      if (ensure && open) try { ok = await ensure(); } catch (_) { ok = false; }
      if (!ok) {
        status.textContent = "Data Hub could not be loaded.";
        return;
      }
      open();
      openUnavailableDialog(opts.dataDialog, opts.dataClose, data);
      status.textContent = "";
    } finally {
      data.disabled = false;
    }
  };
  actions.append(...buttons); body.append(title, detail, actions, status); panel.appendChild(body);
  panel.hidden = false;
  retry.focus();
}

  return { create, knownFailure, handle: live.handle, diagnostics: live.diagnostics,
    showUnavailable, setUnavailableDefaults, clearGfxBootRecovery, unavailableDiagnostics };
})();
