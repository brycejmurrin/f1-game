/* Apex 26 — the CAMERA TUNER pause-menu panel: a chip per player camera mode plus a slider per knob from CamTune.defs(), comfort knobs, a global baseline scope, presets, copy-from / apply-to-all, and JSON / APXC1 import. */
const CamTunerEditor = (function () {
  "use strict";

let _refresh = null;

function create(G) {
Log.info("game", "CamTunerPanel.create");
const { $, els } = G;
const { CAM_MODES } = CamModes;
const DEFS = CamTune.defs();
const COMFORT = CamTune.comfortDefs();
const FX = (typeof CamComfort !== "undefined" && CamComfort.FX_DEFS || []).filter((d) => !d.hidden);

// Scope: per-mode, global baseline, or current track/car overrides.
let _scope = "mode";   // "mode" | "global" | "track" | "car"
function curMode() { return CamModes.activeId(G); }
function curLabel() { return CamModes.activeMode(G).label; }
function syncContext() {
  const trackId = TrackSpace.currentId(G);
  const team = typeof Teams !== "undefined" && Teams.LIST && Teams.LIST[G.teamIdx];
  CamTune.setContext(trackId, team && team.id);
}
const layerLabel = { factory: "Factory", global: "All cameras", mode: "This camera", car: "This car", track: "This track" };
function addLayerInfo(item, input, d, framing) {
  const note = document.createElement("p");
  note.id = input.id + "-scope"; note.className = "as-note";
  input.setAttribute("aria-describedby", note.id);
  const reset = document.createElement("button");
  reset.type = "button"; reset.className = "opt-btn lt-preview-btn";
  reset.textContent = "Use inherited value";
  reset.setAttribute("aria-label", "Use inherited value for " + d.label);
  reset.onclick = () => {
    CamTune.clearField(_scope, framing ? curMode() : null, d.id);
    CamTune.persist(_scope === "mode" ? "modes" : _scope);
    refreshCamTunePanel(); input.focus();
    applyLive();
  };
  item.appendChild(note); item.appendChild(reset);
  return () => {
    const state = CamTune.editorValue(_scope, framing ? curMode() : null, d.id);
    let message = state.editSource === state.layer ? "" : "Inherited from " + layerLabel[state.editSource];
    if (state.source !== state.editSource) {
      message += (message ? " · " : "") + "Preview uses " + layerLabel[state.source] + " " + fmtCt(d, state.value);
    }
    note.textContent = message; note.hidden = !message;
    reset.hidden = state.layer === "global" || state.layer !== state.editSource;
    return state.editValue;
  };
}
function setFraming(d, mode, value) {
  if (_scope === "global") return CamTune.setGlobal(d.id, value);
  if (_scope === "track" || _scope === "car") return CamTune.setScoped(_scope, mode, d.id, value);
  return CamTune.set(mode, d.id, value);
}
function scoped() { return _scope === "track" || _scope === "car"; }
// RESET at THIS TRACK / THIS CAR: this camera's framing AND the scope's comfort overrides (a scoped comfort value
// has no other way back to "inherit"); the scope's other camera modes are put back as they were (#5042).
function resetScopedCam() {
  const pack = CamTune.exportPack(), key = CamTune.context()[_scope], mode = curMode();
  const entry = ((_scope === "track" ? pack.tracks : pack.cars) || {})[key];
  CamTune.resetScoped(_scope);
  const modes = entry && entry.modes || {};
  for (const m of Object.keys(modes)) if (m !== mode) for (const id of Object.keys(modes[m])) CamTune.setScoped(_scope, m, id, modes[m][id]);
}
function setComfort(d, value) {
  return _scope === "track" || _scope === "car"
    ? CamTune.comfortSetScoped(_scope, d.id, value) : CamTune.comfortSet(d.id, value);
}
function fmtCt(d, v) {
  const dec = (String(d.step).split(".")[1] || "").length;
  const s = Math.abs(v).toFixed(dec);
  const sign = (v > 0 && d.min < 0) ? "+" : v < 0 ? "−" : "";
  return sign + s + d.unit;
}
function knobApplies(d, mode) {
  if (_scope === "global") return true;   // global baseline shows every knob
  return !d.modes || d.modes.indexOf(mode) !== -1;
}
function applyLive() {
  if (G.player && G.track) G.snapGameCam();
}
const CT_PREVIEWS = {
  monza: { id: "monza", frac: 0.055, speed: 55 },
  spa: { id: "spa", frac: 0.34, speed: 62 },
  monaco: { id: "monaco", frac: 0.78, speed: 42 },
};
function previewCorner(key) {
  const p = CT_PREVIEWS[key];
  // The jump is the dev API's, which the shipped page does not load (__apex is
  // null there, and `typeof null` is "object"): without it a jump would swap
  // the circuit under a live race and then throw. openCamTuner hides the row.
  if (!p || !G.player || !window.__apex) return;
  const idx = Tracks.LIST.findIndex((t) => t.id === p.id);
  if (idx < 0) return;
  if (G.trackIdx !== idx) G.loadTrack(idx);
  __apex.jump(p.frac, p.speed);
  __apex.snapCam();
  applyLive();
}
function selectCamMode(index, focus) {
  G.setCamMode(index);
  _scope = "mode";
  applyLive();
  refreshCamTunePanel();
  if (focus) $("ct-tab-" + CAM_MODES[index].id).focus();
}
function camTabKey(index, e) {
  const next = Dom.rovingStep(e, index, CAM_MODES.length);
  if (next == null) return;
  e.preventDefault(); e.stopPropagation();
  selectCamMode(next, true);
}

function buildTools(host) {
  if (!host || host.dataset.tools) return;
  host.dataset.tools = "1";

  // Scope: THIS CAM vs ALL CAMS (global baseline).
  const scope = document.createElement("div");
  scope.className = "lt-preview-row";
  scope.id = "ct-scope";
  const scopeLbl = document.createElement("span");
  scopeLbl.className = "lt-preview-lbl";
  scopeLbl.textContent = "SCOPE";
  scope.appendChild(scopeLbl);
  const scopeBtns = {};
  for (const [id, label] of [["mode", "THIS CAM"], ["global", "ALL CAMS"], ["track", "THIS TRACK"], ["car", "THIS CAR"]]) {
    const b = document.createElement("button");
    b.type = "button"; b.className = "opt-btn lt-preview-btn";
    b.dataset.scope = id;
    Dom.paintPressed(b, id === _scope);
    b.textContent = label;
    b.onclick = () => { _scope = id; refreshCamTunePanel(); };
    scope.appendChild(b);
    scopeBtns[id] = b;
  }
  host.appendChild(scope);
  host._ctScopeBtns = scopeBtns;
  const scopeHelp = document.createElement("p");
  scopeHelp.className = "adv-help";
  scopeHelp.textContent = "THIS CAM edits one mode. ALL CAMS writes the baseline. THIS CAR overrides it; THIS TRACK wins over both for the selected camera and comfort knobs.";
  host.appendChild(scopeHelp);

  // Presets
  const presets = document.createElement("div");
  presets.className = "lt-preview-row";
  presets.id = "ct-presets";
  const pLbl = document.createElement("span");
  pLbl.className = "lt-preview-lbl";
  pLbl.textContent = "ALL CAMERAS PRESET";
  presets.appendChild(pLbl);
  const table = CamTune.presets();
  for (const id of Object.keys(table)) {
    const b = document.createElement("button");
    b.type = "button"; b.className = "opt-btn lt-preview-btn"; b.id = "ct-preset-" + id;
    b.textContent = table[id].label;
    b.title = table[id].help || "";
    b.onclick = () => {
      CamTune.applyPreset(id);
      CamTune.persist();
      applyLive();
      refreshCamTunePanel();
    };
    presets.appendChild(b);
  }
  host.appendChild(presets);

  // Copy from / apply to all
  const copy = document.createElement("div");
  copy.className = "lt-preview-row";
  copy.id = "ct-copyrow";
  const cLbl = document.createElement("span");
  cLbl.className = "lt-preview-lbl";
  cLbl.textContent = "COPY";
  copy.appendChild(cLbl);
  const sel = document.createElement("select");
  sel.id = "ct-copy-from";
  sel.setAttribute("aria-label", "Copy framing from camera");
  for (const c of CAM_MODES) {
    const o = document.createElement("option");
    o.value = c.id; o.textContent = c.label;
    sel.appendChild(o);
  }
  copy.appendChild(sel);
  const fromBtn = document.createElement("button");
  fromBtn.type = "button"; fromBtn.className = "opt-btn lt-preview-btn"; fromBtn.id = "ct-copy-from-btn";
  fromBtn.textContent = "FROM → HERE";
  fromBtn.title = "Copy the selected camera's per-mode edits onto the camera you are editing.";
  fromBtn.onclick = () => {
    const src = sel.value, dst = curMode();
    if (src === dst) return;
    CamTune.copyFrom(src, dst);
    CamTune.persist("modes");
    applyLive();
    refreshCamTunePanel();
  };
  copy.appendChild(fromBtn);
  const allBtn = document.createElement("button");
  allBtn.type = "button"; allBtn.className = "opt-btn lt-preview-btn"; allBtn.id = "ct-copy-all-btn";
  allBtn.textContent = "HERE → ALL";
  allBtn.title = "Copy this camera's per-mode edits onto every other camera. Click twice to confirm.";
  // Two clicks to confirm (Dom.armSlot, #9576 m1): a 20 s window, the lighting tuner's measured reason.
  // allArm / flashT live in create() scope so closeCamTuner can disarm them (#12558 T1).
  allBtn.onclick = () => {
    clearTimeout(flashT);
    allArm = allArm || Dom.armSlot({ ms: 20000, cls: "on" });
    if (!allArm.is(allBtn)) { allArm.arm(allBtn, "COPY TO ALL?", { label: "HERE → ALL" }); return; }
    allArm.take();
    const n = CamTune.applyToAllModes(curMode());
    CamTune.persist("modes");
    applyLive();
    refreshCamTunePanel();
    allBtn.textContent = "COPIED " + n + " ✓";
    flashT = setTimeout(() => { allBtn.textContent = "HERE → ALL"; }, 1800);
  };
  copy.appendChild(allBtn);
  host.appendChild(copy);

  // Comfort block
  const comfortHead = document.createElement("div");
  comfortHead.id = "ct-comfort-head";
  comfortHead.className = "lt-preview-lbl";
  comfortHead.textContent = "COMFORT";
  comfortHead.style.marginTop = "0.6em";
  host.appendChild(comfortHead);
  const comfortHelp = document.createElement("p");
  comfortHelp.className = "adv-help";
  comfortHelp.textContent = "Independent of REDUCE MOTION (SETTINGS → ACCESSIBILITY). Reduced motion still zeroes shake, buzz and lean; these knobs scale the same effects when motion is on, and FOV bias always applies.";
  host.appendChild(comfortHelp);
  for (const d of COMFORT) {
    const item = document.createElement("div");
    item.className = "adv-item";
    item.id = "ct-comfort-row-" + d.id;
    const lab = document.createElement("label"); lab.className = "tune-row";
    const span = document.createElement("span"); span.className = "tune-label";
    span.textContent = d.label + " ";
    const b = document.createElement("b"); b.id = "ct-cv-" + d.id;
    span.appendChild(b);
    const inp = document.createElement("input");
    inp.type = "range"; inp.min = d.min; inp.max = d.max; inp.step = d.step;
    inp.id = "ct-cin-" + d.id;
    inp.setAttribute("aria-label", d.label);
    inp.oninput = () => {   // live apply per tick; the save waits for the release (#5042)
      setComfort(d, parseFloat(inp.value));
      b.textContent = fmtCt(d, inp.readLayer());
      updateCtProfileLabel(true);
      applyLive();
    };
    inp.onchange = () => CamTune.persist(scoped() ? _scope : "comfort");
    lab.appendChild(span); lab.appendChild(inp);
    item.appendChild(lab);
    if (d.help) { const p = document.createElement("p"); p.className = "adv-help"; p.textContent = d.help; item.appendChild(p); }
    inp.readLayer = addLayerInfo(item, inp, d, false);
    host.appendChild(item);
  }
  for (const d of FX) {
    const item = document.createElement("div");
    item.className = "adv-item";
    item.id = "ct-fx-row-" + d.id;
    const lab = document.createElement("label"); lab.className = "tune-row";
    const span = document.createElement("span"); span.className = "tune-label";
    span.textContent = d.label + " ";
    const b = document.createElement("b"); b.id = "ct-fxv-" + d.id;
    span.appendChild(b);
    const inp = document.createElement("input");
    inp.type = "range"; inp.min = d.min; inp.max = d.max; inp.step = d.step;
    inp.id = "ct-fxin-" + d.id;
    inp.setAttribute("aria-label", d.label);
    inp.oninput = () => {
      CamComfort.fxSet(G.store, d.id, parseFloat(inp.value));
      b.textContent = fmtCt(d, CamComfort.fxGet(G.store, d.id));
      CamComfort.applyFx(G, G.store);
    };
    lab.appendChild(span); lab.appendChild(inp);
    item.appendChild(lab);
    if (d.help) { const p = document.createElement("p"); p.className = "adv-help"; p.textContent = d.help; item.appendChild(p); }
    host.appendChild(item);
  }
}

function buildCamTunePanel() {
  const host = $("ct-rows"), modes = $("ct-modes");
  if (!host.dataset.built) {
    host.dataset.built = "1";
    if (modes) {
      modes.textContent = "";
      CAM_MODES.forEach((c, i) => {
        const b = document.createElement("button");
        b.type = "button"; b.className = "lt-tab"; b.dataset.mode = c.id;
        b.id = "ct-tab-" + c.id;
        b.textContent = c.label; b.setAttribute("role", "tab");
        b.setAttribute("aria-controls", "ct-rows");
        // A real mode switch changes the driving camera and its tuning scope.
        b.dataset.arrangeBrowse = "false";
        b.onclick = () => selectCamMode(i, false);
        b.onkeydown = (e) => camTabKey(i, e);
        modes.appendChild(b);
      });
    }
    buildTools(host);
    for (const d of DEFS) {
      const item = document.createElement("div");
      item.className = "adv-item";
      const lab = document.createElement("label"); lab.className = "tune-row";
      const span = document.createElement("span"); span.className = "tune-label";
      span.textContent = d.label + " ";
      const b = document.createElement("b"); b.id = "ct-v-" + d.id;
      span.appendChild(b);
      const inp = document.createElement("input");
      inp.type = "range"; inp.min = d.min; inp.max = d.max; inp.step = d.step;
      inp.id = "ct-in-" + d.id;
      inp.setAttribute("aria-label", d.label);
      inp.oninput = () => {
        if (_scope === "mode") CamTune.set(curMode(), d.id, parseFloat(inp.value));
        else setFraming(d, curMode(), parseFloat(inp.value));
        const v = inp.readLayer();
        b.textContent = fmtCt(d, v);
        updateCtProfileLabel(true);
        applyLive();
      };
      inp.onchange = () => CamTune.persist(scoped() ? _scope : _scope === "global" ? "global" : "modes");
      lab.appendChild(span); lab.appendChild(inp);
      item.appendChild(lab);
      if (d.help) { const p = document.createElement("p"); p.className = "adv-help"; p.textContent = d.help; item.appendChild(p); }
      inp.readLayer = addLayerInfo(item, inp, d, true);
      item.id = "ct-row-" + d.id;   // toggled per mode in refreshCamTunePanel
      host.appendChild(item);
    }
  }
  // Import lives next to COPY — inject once so shellNodes stays flat.
  const actions = $("ct-copy") && $("ct-copy").parentNode;
  if (actions && !actions.dataset.ctImport) {
    actions.dataset.ctImport = "1";
    const imp = document.createElement("button");
    imp.id = "ct-import";
    imp.type = "button";
    imp.textContent = "IMPORT";
    imp.title = "Paste JSON, a window.CameraEdits snippet, or an APXC1 share code into the box, then click IMPORT.";
    const close = $("ct-close");
    actions.insertBefore(imp, close && close.parentNode === actions ? close : null);
    imp.onclick = () => {
      const ta = $("ct-json");
      ta.hidden = false;
      if (ta.readOnly) ta.value = "";   // the box held a COPY export: empty it for the paste
      ta.readOnly = false;              // typing is IMPORT's alone; open and COPY keep the keyboard down (#5042)
      ta.placeholder = "Paste JSON, CameraEdits = {...}, or APXC1.… then IMPORT";
      const raw = (ta.value || "").trim();
      if (!raw) { ta.focus(); return; }
      const r = CamTune.importText(raw);
      if (!r.ok) {
        flashLabel(imp, "BAD PASTE", "IMPORT");
        return;
      }
      CamTune.persist();
      CamTune.persist("track");
      CamTune.persist("car");
      applyLive();
      refreshCamTunePanel();
      flashLabel(imp, "IMPORTED ✓", "IMPORT");
    };
  }
  const ta = $("ct-json");
  if (ta) { ta.readOnly = true; ta.setAttribute("aria-label", "Camera tuning export / import"); }
  document.getElementById("camtune-inner").classList.toggle("lt-show-help", $("ct-help-on").checked);
  refreshCamTunePanel();
}
/** `tick`: a slider input. The active mode tab cannot change mid-drag, so the tab is not
 *  scrolled into view again — scrollIntoView forced a layout per input event (#10711 C9). */
function updateCtProfileLabel(tick) {
  const host = $("ct-profile"); if (!host) return;
  if (_scope === "global") {
    const n = CamTune.countGlobal();
    host.textContent = "ALL CAMERAS" + (n ? "  (" + n + " baseline)" : "  (no baseline)");
  } else if (_scope === "track" || _scope === "car") {
    const ctx = CamTune.context(), key = ctx[_scope] || "unavailable";
    const n = CamTune.countScoped(_scope, curMode()) + CamTune.countScoped(_scope);   // framing + comfort
    host.textContent = (_scope === "track" ? "TRACK " : "CAR ") + String(key).toUpperCase().replace(".", " · ")
      + (n ? "  (" + n + (n === 1 ? " override)" : " overrides)") : "  (no overrides)");
  } else {
    const n = CamTune.count(curMode());
    host.textContent = curLabel() + (n ? "  (" + n + " tuned)" : "  (default framing)");
  }
  // The folded drawer hides the camera strip and this line, so its label names both (#16015 R1).
  if (typeof EditorWorkspace !== "undefined") {
    EditorWorkspace.setNow($("camtune"), curLabel() + (_scope === "mode" ? "" : " · " + host.textContent.split("  (")[0]));
  }
  const modes = $("ct-modes");
  if (modes) for (const b of modes.children) {
    const on = b.dataset.mode === curMode();
    b.classList.toggle("active", on);
    b.classList.toggle("tuned", CamTune.count(b.dataset.mode) > 0);
    b.setAttribute("aria-selected", on ? "true" : "false");
    b.tabIndex = on ? 0 : -1;
    if (on) {
      if (_scope === "mode" && !tick) b.scrollIntoView({ block: "nearest", inline: "center" });
      $("ct-rows").setAttribute("aria-labelledby", b.id);
    }
  }
  const sm = $("ct-rows") && $("ct-rows")._ctScopeBtns;
  if (sm) {
    for (const id of Object.keys(sm)) {
      const on = _scope === id;
      sm[id].classList.toggle("on", on);
      Dom.paintPressed(sm[id], on);
    }
  }
}
function refreshCamTunePanel() {
  if (!$("ct-rows").dataset.built) return;
  syncContext();
  $("ct-presets").hidden = scoped();
  $("ct-copyrow").hidden = scoped() || _scope === "global";
  const mode = curMode();
  for (const d of DEFS) {
    const inp = $("ct-in-" + d.id), b = $("ct-v-" + d.id), row = $("ct-row-" + d.id);
    const v = inp.readLayer();
    if (inp) inp.value = v;
    if (b) b.textContent = fmtCt(d, v);
    if (row) row.style.display = knobApplies(d, mode) ? "" : "none";
  }
  for (const d of COMFORT) {
    const inp = $("ct-cin-" + d.id), b = $("ct-cv-" + d.id);
    const v = inp.readLayer();
    if (inp) inp.value = v;
    if (b) b.textContent = fmtCt(d, v);
  }
  for (const d of FX) {
    const inp = $("ct-fxin-" + d.id), b = $("ct-fxv-" + d.id);
    const v = CamComfort.fxGet(G.store, d.id);
    if (inp) inp.value = v;
    if (b) b.textContent = fmtCt(d, v);
  }
  const sel = $("ct-copy-from");
  if (sel && !sel.dataset.locked) {
    // Default the picker to chase when editing something else, else the previous mode.
    if ([...sel.options].some((o) => o.value === "chase") && mode !== "chase") sel.value = "chase";
  }
  updateCtProfileLabel();
}
function isOpen() { return !$("camtune").hidden; }
function openCamTuner() {
  Log.info("game", "CamTunerPanel.open");
  syncContext();
  buildCamTunePanel();
  if (typeof CamComfort !== "undefined") CamComfort.applyFx(G, G.store);
  $("camtune").hidden = false;
  { const row = $("ct-previews"); if (row) row.hidden = !window.__apex; }   // dev-API jumps only
  $("ct-json").hidden = true;
  document.body.classList.add("lt-open");   // hide race HUD + touch controls underneath
  els.pmsettings.hidden = true;             // unobstructed live preview (opened from settings)
  // Nested under VISUAL STUDIO (#pm-panel-visual): hide that page too, and give
  // exactly it back on close; never the HUD & CAMERA page (#5066).
  const visualPage = $("pm-panel-visual");
  if (visualPage) visualPage.hidden = true;
  applyLive();
}
// HERE → ALL's arm and its "COPIED n ✓" flash timer (buildTools); create() scope so close can drop them.
let allArm = null, flashT = 0;
// COPY VALUES and IMPORT flash a status, then restore the label 1.8 s later. One timer per
// button, cleared before each set, so a second click's flash is not cut short by the first.
const _labelT = new Map();
function flashLabel(btn, text, rest) {
  clearTimeout(_labelT.get(btn));
  btn.textContent = text;
  _labelT.set(btn, setTimeout(() => { _labelT.delete(btn); btn.textContent = rest; }, 1800));
}
function closeCamTuner(showPauseMenu) {
  Log.info("game", "CamTunerPanel.close");
  resetArm?.disarm();   // a stale arm must not outlive the panel (one click would wipe on reopen)
  allArm?.disarm();     // likewise HERE → ALL: one click on reopen would overwrite every mode
  if (flashT) { clearTimeout(flashT); flashT = 0; const b = $("ct-copy-all-btn"); if (b) b.textContent = "HERE → ALL"; }
  for (const [b, t] of _labelT) { clearTimeout(t); b.textContent = b.id === "ct-import" ? "IMPORT" : "COPY VALUES"; }
  _labelT.clear();
  $("camtune").hidden = true;
  document.body.classList.remove("lt-open");
  if (showPauseMenu && G.paused) {
    els.pmsettings.hidden = false;   // back to the settings menu
    const visualPage = $("pm-panel-visual");
    if (visualPage) visualPage.hidden = false;   // ...specifically its VISUAL STUDIO page
  }
}
$("pm-camtune").onclick = openCamTuner;
$("ct-close").onclick = () => closeCamTuner(true);
$("ct-reset").onclick = () => {
  if (_scope === "global") CamTune.resetGlobal();
  else if (scoped()) resetScopedCam();
  else CamTune.reset(curMode());
  CamTune.persist(scoped() ? _scope : undefined); applyLive(); refreshCamTunePanel();
};
$("ct-reset-all").textContent = "RESET ALL PROFILES";
// Two clicks to confirm in-page (Dom.armSlot, #11855), never a blocking window.confirm:
// the armed label keeps the track / car profile counts the reset would also clear.
let resetArm = null;
$("ct-reset-all").onclick = () => {
  const btn = $("ct-reset-all");
  resetArm = resetArm || Dom.armSlot({ ms: 20000, cls: "on" });
  if (!resetArm.is(btn)) {
    const pack = CamTune.exportPack();
    const tracks = Object.keys(pack.tracks || {}).length, cars = Object.keys(pack.cars || {}).length;
    const what = tracks + (tracks === 1 ? " track profile and " : " track profiles and ") + cars + (cars === 1 ? " car profile" : " car profiles");
    resetArm.arm(btn, "RESET ALL? +" + tracks + " TRACK +" + cars + " CAR",
      { label: "RESET ALL PROFILES", aria: "Confirm: reset all camera profiles, including " + what + ". Press again" });
    return;
  }
  resetArm.disarm();
  CamTune.resetAll(); CamTune.persist(); CamTune.persist("track"); CamTune.persist("car");
  applyLive(); refreshCamTunePanel(); $("ct-json").hidden = true;
};
$("ct-help-on").onchange = () => {
  document.getElementById("camtune-inner").classList.toggle("lt-show-help", $("ct-help-on").checked);
};
$("ct-prev-monza").onclick = () => previewCorner("monza");
$("ct-prev-spa").onclick = () => previewCorner("spa");
$("ct-prev-monaco").onclick = () => previewCorner("monaco");
$("ct-copy").onclick = () => {
  const btn = $("ct-copy");
  const pack = CamTune.exportPack();
  const hasModes = pack.modes && Object.keys(pack.modes).length;
  const hasGlobal = pack.global && Object.keys(pack.global).length;
  const hasComfort = pack.comfort && Object.keys(pack.comfort).length;
  const hasTracks = pack.tracks && Object.keys(pack.tracks).length;
  const hasCars = pack.cars && Object.keys(pack.cars).length;
  if (!hasModes && !hasGlobal && !hasComfort && !hasTracks && !hasCars) {
    flashLabel(btn, "NOTHING TUNED", "COPY VALUES");
    return;
  }
  // Dual export: readable CameraEdits snippet (modes) + pack JSON + share code.
  const lines = [];
  if (hasModes) {
    const S = pack.modes;
    const keys = Object.keys(S);
    const mode = curMode();
    const entry = (k) => '  "' + k + '": ' + JSON.stringify(S[k], null, 2).replace(/\n/g, "\n  ");
    lines.push("window.CameraEdits = {");
    if (keys.includes(mode)) {
      lines.push("  // THIS MODE — " + curLabel().toUpperCase() +
        "  (" + Object.keys(S[mode]).length + " tuned)");
      lines.push(entry(mode) + (keys.length > 1 ? "," : ""));
    } else {
      lines.push("  // THIS MODE — nothing tuned here yet");
    }
    const rest = keys.filter((k) => k !== mode);
    if (rest.length) {
      lines.push("  // EVERY OTHER TUNED MODE — " + rest.length +
        (rest.length === 1 ? " mode" : " modes"));
      rest.forEach((k, i) => lines.push(entry(k) + (i < rest.length - 1 ? "," : "")));
    }
    lines.push("};");
    lines.push("");
  }
  lines.push("// Pack (JSON) — paste into IMPORT, or use the share code below");
  lines.push(JSON.stringify(pack));
  lines.push("");
  lines.push("// Share code");
  lines.push(CamTune.encodeShare(pack));
  const json = lines.join("\n");
  const ta = $("ct-json");
  ta.readOnly = true;   // keeps iOS from raising the keyboard; setSelectionRange still selects a readonly field
  ta.value = json; ta.hidden = false;
  ta.focus(); ta.setSelectionRange(0, json.length);
  const flash = (good) => flashLabel(btn, good ? "COPIED ✓" : "SELECT & COPY ↑", "COPY VALUES");
  ApexClipboard.write(json, { preferSync: true }).then(flash);
};
_refresh = () => { if (isOpen()) refreshCamTunePanel(); };
return { buildCamTunePanel, refreshCamTunePanel, openCamTuner, closeCamTuner, isOpen };
}

return { create, refresh: () => { if (_refresh) _refresh(); } };
})();
Object.freeze(CamTunerEditor);
