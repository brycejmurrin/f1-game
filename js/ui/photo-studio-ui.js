"use strict";
/* PhotoStudioBody — LAZY_UI_PRESETS (#4978 row 5). The FULL stub js/ui/photo-studio.js keeps
 * background()/create() for the title; this file is the capture UI + library. */
const PhotoStudioBody = (function () {
// The album and file hand-off: js/ui/photo-library.js, read at CALL time so the lazy group loads in either order (#8294).
const library = (...a) => PhotoLibrary.library(...a), blobOf = (...a) => PhotoLibrary.blobOf(...a), download = (...a) => PhotoLibrary.download(...a), newestPhotoFirst = (a, b) => PhotoLibrary.newestPhotoFirst(a, b);
const CAPTURE_MS = 8000;   // a frame readback that has not come back by then never will (a hidden tab, a stalled loop)
const CAPTURE_RETRY_FRAMES = 8, CAPTURE_RETRY_MS = 1000;   // a capture draw skipped by a shader warm is retried this long
// One frame, or a timer where rAF is paused (a hidden tab), whichever comes first.
const nextFrame = () => new Promise(resolve => {
  const timer = setTimeout(resolve, CAPTURE_RETRY_MS / CAPTURE_RETRY_FRAMES);
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => { clearTimeout(timer); resolve(); });
});
// TIME and WEATHER are the engine's own discrete sets (js/race/weather-arc.js IDS, setTimeOfDay): no continuous clock exists.
const TODS = [["dawn", "Dawn"], ["day", "Day"], ["dusk", "Dusk"], ["night", "Night"], ["default", "Track default"]];
const WXS = [["dry", "Dry"], ["overcast", "Overcast"], ["fog", "Fog"], ["wet", "Wet"], ["rain", "Rain"], ["storm", "Storm"], ["snow", "Snow"]];
let live = null, samplePass = null;
// TRACK POSITION: the slider stays percent of the lap; ◀ ▶, held, and ←/→ step in metres
// along the lap, wrapping at the line. A held press steps 1 m a tick, then 5 m, then 25 m.
const POS_HOLD_MS = 380, POS_REPEAT_MS = 70;
function stepPosition(pct, total, metres) {
  if (!(total > 0)) return +pct || 0;
  const s = (((+pct || 0) / 100 * total + metres) % total + total) % total;
  return s / total * 100;
}
const holdMetres = (tick) => (tick < 12 ? 1 : tick < 30 ? 5 : 25);
// CAMERA › HELMET / COCKPIT: the race camera's driver's-eye seats (FreeCam {pov}). Only the
// HELMET seat looks through the visor, so only it carries the visor frame and visor light (#6397).
const POV_SHOTS = Object.freeze({ helmet: Object.freeze({ pov: "helmet", visor: true }), cockpit: Object.freeze({ pov: "cockpit", visor: false }) });
function visorOptions(garage, pov, v) {
  return !garage && POV_SHOTS[pov] && POV_SHOTS[pov].visor ? { ...v, helmet: true } : { level: "off", frame: "off", helmet: false };
}
const positionLabel = (pct, total) => (total > 0 ? Math.round((+pct || 0) / 100 * total) + " m" : (+pct || 0).toFixed(1) + "%");
const CAR_FRAME_DEPTH = 9;   // setShot eye offset behind the car along its heading
function paintedRect(el) {
  if (!el) return null;
  const r = typeof CssZoom !== "undefined" && CssZoom.viewportRect ? CssZoom.viewportRect(el) : el.getBoundingClientRect?.();
  if (!r || !(r.width > 0) || !(r.height > 0)) return null;
  const left = r.left ?? r.x ?? 0, top = r.top ?? r.y ?? 0;
  return { left, top, right: left + r.width, bottom: top + r.height, width: r.width, height: r.height };
}
function frameFreePane(panel, canvas) {
  if (typeof GarageExperience !== "undefined" && GarageExperience.freePane) return GarageExperience.freePane(panel, canvas);
  const w = canvas.width, h = canvas.height, unit = (v) => Math.max(0, Math.min(1, v));
  if (w - panel.width >= h - panel.height) {
    return panel.left + panel.right < canvas.left + canvas.right
      ? { left: unit((panel.right - canvas.left) / w), right: 1, top: 0, bottom: 1 }
      : { left: 0, right: unit((panel.left - canvas.left) / w), top: 0, bottom: 1 };
  }
  return panel.top + panel.bottom < canvas.top + canvas.bottom
    ? { left: 0, right: 1, top: unit((panel.bottom - canvas.top) / h), bottom: 1 }
    : { left: 0, right: 1, top: 0, bottom: unit((panel.top - canvas.top) / h) };
}
/** Export crop ∩ panel free space (js/garage/setup-camera.js photoPane). */
function frameAimPane(pane, canvasW, canvasH, aspect) {
  const cropOf = PhotoStudio?.crop;
  if (!cropOf || !(canvasW > 0) || !(canvasH > 0)) return pane;
  const c = cropOf(canvasW, canvasH, aspect);
  const crop = { left: Math.max(pane.left, c.x / canvasW), right: Math.min(pane.right, (c.x + c.width) / canvasW),
    top: Math.max(pane.top, c.y / canvasH), bottom: Math.min(pane.bottom, (c.y + c.height) / canvasH) };
  return crop.right - crop.left > 0.2 && crop.bottom - crop.top > 0.2 ? crop : pane;
}
/** Vertical field of view in radians for framing (matches render when FOCAL LENGTH is set). */
function frameFovY(presetFovDeg, aspect, mm) {
  return mm != null && PhotoStudio?.focalFov ? PhotoStudio.focalFov(mm, aspect) : (presetFovDeg || 60) * Math.PI / 180;
}
/** Lateral world metres toward the free side so the car centres in the crop the export uses. */
function carFrameSideMeters({ fovYRad, aspect, panelEl, canvasEl, sheetBelow, collapsed, aspectKey }) {
  if (sheetBelow || collapsed) return 0;
  const panel = paintedRect(panelEl), canvas = paintedRect(canvasEl);
  if (!panel || !canvas) return 0;
  let pane = frameFreePane(panel, canvas);
  if (pane.top > 0 || pane.bottom < 1) return 0;   // bottom / top sheet: lift handles vertical framing
  pane = frameAimPane(pane, canvas.width, canvas.height, aspectKey);
  const panelFrac = 1 - pane.left - pane.right;
  if (!panelFrac) return 0;
  const halfH = Math.tan((fovYRad || 60 * Math.PI / 180) / 2) * Math.max(aspect || 1, 0.05);
  return panelFrac * CAR_FRAME_DEPTH * halfH;
}
// Dismissing the native share sheet is the player's choice, not a failure (#5040; same test as
// settings-export.js and results-sheet.js). PhotoStudio is read at call time (a harness may stub it).
const downloadError = (e) => PhotoStudio.shareCancelled(e) ? "Download cancelled." : "Download failed: " + PhotoStudio.text(e && e.message);
function create(G, deps) {
  const { photoState } = (deps = deps || {});
  const root = G.$("photo-studio");
  if (!root) return null;
  // Photo edits never go through G.setLightTune, which clears race recovery latches.
  const { ltStore } = deps;
  // Photo looks mount once, from the PhotoStudio stub (js/ui/photo-studio.js create), before this body loads (#7678).
  const st = { open: false, source: "race", aspect: "wide", highRes: false, samples: 1, grid: "thirds", postcard: false, busy: false, closing: false, metadata: {}, back: null, snapshot: null, borrowed: null, generation: 0, subject: null };
  let cameraView = null, cameraScroll = 0;
  const lens = { mm: null, focus: null }, offLens = { mm: null, focus: undefined };
  let sceneTap = null, reticleTimer = null, lastFocusAvailable = false;
  // Depth focus is opt-in (default off) until it is verified on real GPUs.
  const DEPTH_KEY = "apex26.photoDepthFocus";
  let depthFocus = (() => { try { return localStorage.getItem(DEPTH_KEY) === "1"; } catch (_) { return false; } })();
  const E = {}, session = [];
  let last = null, raw = null, capturedOptions = null, focus = null, libraryPaint = 0, releaseCar = null, downloading = false, pickingBackground = false;
  // `kept`: where the capture on screen was stored, null once it changes. `asked`: ids the armed SAVE named (#16435).
  let kept = null, asked = "", askedAt = 0; const deleteArm = Dom.armSlot({ cls: "armed" });
  const doubleTap = (e, at) => e?.isTrusted && e.detail && Date.now() - at < 350;   // one tap, not a yes (#16039)
  const mk = (tag, props, kids) => {
    const el = document.createElement(tag);
    if (props) for (const k in props) {
      if (k === "attrs") { for (const a in props[k]) el.setAttribute(a, props[k][a]); } else el[k] = props[k];
    }
    if (props && props.id) E[props.id] = el;
    if (kids) for (const c of kids) el.appendChild(c);
    return el;
  };
  const button = (label, run, id) => {
    const b = mk("button", { type: "button", textContent: label, id: id || "" });
    b.addEventListener("click", run); return b;
  };
  const select = (label, list, read, run, id) => {
    const row = SettingRow.build(id + "-row", label, list);
    row.sel.id = id; E[id] = row.sel;
    SettingRow.wire(row.row, { read, write: run }); return row.row;
  };
  const shots = mk("div", { id: "ps-shots", className: "balanced-row", attrs: { role: "group", "aria-label": "Shot presets" } });
  const guide = mk("div", { id: "ps-guide", attrs: { "aria-hidden": "true" } }, [mk("div", { id: "ps-grid" })]);
  const importFile = mk("input", { id: "ps-import", type: "file", accept: "image/png,image/jpeg,image/webp", attrs: { "aria-label": "Import a personal photo" } });
  importFile.addEventListener("change", () => importPhoto(importFile.files && importFile.files[0]));
  const group = (id, title, kids) => mk("section", { id: "ps-group-" + id, attrs: { "aria-label": title } }, [mk("h3", { className: "adv-sec", textContent: title }), ...kids]);
  // Every group after SUBJECT and CAMERA folds, so the phone opens on those two and the shutter (#14345). open() closes them.
  const fold = (id, title, kids) => mk("details", { id: "ps-group-" + id, attrs: { "aria-label": title } }, [mk("summary", { textContent: title }), ...kids]);
  const reticle = mk("div", { id: "ps-focus-reticle", hidden: true, attrs: { "aria-hidden": "true" } });
  const focalInput = mk("input", { id: "ps-focal-length", type: "range", min: "8", max: "135", step: "1" });
  const focalValue = mk("output", { attrs: { for: "ps-focal-length" } });
  const resetLens = button("RESET LENS", () => { lens.mm = null; paintFocal(); });
  const autoFocus = button("AUTO FOCUS", () => { lens.focus = null; hideReticle(); paintFocus(); }, "ps-focus-auto");
  const focusHint = mk("p", { id: "ps-focus-status", className: "adv-help", attrs: { role: "status" } });
  const depthRow = select("Depth focus", [["off", "Off"], ["on", "On"]], () => depthFocus ? "on" : "off", (v) => {
    depthFocus = v === "on";
    try { localStorage.setItem(DEPTH_KEY, depthFocus ? "1" : "0"); } catch (_) { /* private mode: session only */ }
    if (!depthFocus) { lens.focus = null; sceneTap = null; hideReticle(); }
    paintFocus();
  }, "ps-depth-focus");
  focalInput.addEventListener("input", () => { lens.mm = +focalInput.value; paintFocal(); });
  function paintFocal() {
    const fov = isGarage() ? deps.garage?.currentFov?.() || 36 : G.dbgCam?.fov || photoState.cam?.fov || 60;
    const stockMm = Math.max(1, Math.round(PhotoStudio.focalMm(fov * Math.PI / 180, G.gfx?.aspect || 16 / 9)));
    const mm = lens.mm ?? stockMm;
    focalInput.min = String(Math.min(8, stockMm, mm));
    focalInput.max = String(Math.max(135, stockMm, mm));
    focalInput.value = String(mm);
    focalValue.textContent = mm + " mm";
  }
  function focusAvailable() { return depthFocus && !!G.gfx?.photoFocusAvailable?.(); }
  function paintFocus(available = focusAvailable()) {
    lastFocusAvailable = available;
    autoFocus.disabled = !available || st.busy || st.closing || !lens.focus;
    focusHint.textContent = !depthFocus ? "Depth focus is off. Turn it on to tap or click the scene to set focus."
      : !available ? "Depth of field is unavailable on this renderer."
      : lens.focus ? "Focus distance locked." : "Auto focus. Tap or click the scene to set focus.";
  }
  function hideReticle() {
    clearTimeout(reticleTimer);
    reticle.hidden = true;
  }
  function sceneBounds(target) {
    if (target !== G.canvas || !G.canvas) return null;
    const rect = G.canvas.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 ? rect : null;
  }
  function beginTap(e) {
    if (sceneTap) { sceneTap = null; return; }
    if (!depthFocus || !e.isPrimary || e.button !== 0 || st.busy || st.closing || !sceneBounds(e.target)) return;
    sceneTap = { id: e.pointerId, x: e.clientX, y: e.clientY };
  }
  function moveTap(e) {
    if (sceneTap && e.pointerId === sceneTap.id && Math.hypot(e.clientX - sceneTap.x, e.clientY - sceneTap.y) > 6) sceneTap = null;
  }
  function cancelTap(e) { if (sceneTap?.id === e.pointerId) sceneTap = null; }
  function finishTap(e) {
    moveTap(e);
    if (!sceneTap || sceneTap.id !== e.pointerId) return;
    sceneTap = null;
    const rect = sceneBounds(e.target);
    if (st.busy || st.closing || !rect || !focusAvailable()) { paintFocus(); return; }
    // Touch implicitly captures the canvas, even if release is over the sheet.
    const hit = document.elementFromPoint?.(e.clientX, e.clientY);
    if (hit && hit !== G.canvas) return;
    const x = (e.clientX - rect.left) / rect.width, y = (e.clientY - rect.top) / rect.height;
    if (x < 0 || x >= 1 || y < 0 || y >= 1) return;
    lens.focus = { x, y: 1 - y }; // TLX reconstructs depth in bottom-left scene coordinates.
    hideReticle();
    reticle.style.left = e.clientX + "px";
    reticle.style.top = e.clientY + "px";
    reticle.hidden = false;
    reticleTimer = setTimeout(hideReticle, 900);
    paintFocus();
  }
  // The FOV sliders (#pc-fov, FreeCam #fc-fov) hand the zoom back to the camera; repaint after their own handler.
  const fovInput = (e) => { const id = e?.target?.id; if ((id === "pc-fov" || id === "fc-fov") && lens.mm != null) { lens.mm = null; queueMicrotask(paintFocal); } };
  // A drag or a fly key can leave the HELMET seat (FreeCam): repaint the seat-only rows when one ends.
  const tapHandlers = { pointerdown: beginTap, pointermove: moveTap, pointerup: (e) => { finishTap(e); paintPov(); }, pointercancel: cancelTap, lostpointercapture: cancelTap, keyup: () => paintPov(), input: fovInput, resize: () => paintBackgroundActions() };
  const cameraGroup = group("camera", "CAMERA", [
    shots, mk("p", { id: "ps-help", className: "adv-help" }),
    mk("label", { className: "tune-row" }, [mk("span", { className: "tune-label", textContent: "Focal length (35 mm eq.)" }), focalInput, focalValue]),
    depthRow, mk("div", { className: "balanced-row" }, [resetLens, autoFocus]), focusHint,
  ]);
  // Sheet placement (#7017): the bottom sheet hid a 4:5 subject. DOCK moves it to the top (persisted,
  // portrait only); HIDE folds the sheet to its header and footer for this visit in every form (#14169).
  const DOCK_KEY = "apex26.photoDock";
  st.dock = (() => { try { return localStorage.getItem(DOCK_KEY) === "top" ? "top" : "bottom"; } catch (_) { return "bottom"; } })();
  st.collapsed = false;
  const dockButton = button("▲ TOP", () => { st.dock = st.dock === "top" ? "bottom" : "top"; try { localStorage.setItem(DOCK_KEY, st.dock); } catch (_) { /* private mode: session only */ } paintSheet(); }, "ps-dock");
  const collapseButton = button("HIDE", () => {
    if (!st.collapsed) cameraScroll = E["ps-body"].scrollTop;
    st.collapsed = !st.collapsed; paintSheet();
    if (!st.collapsed) E["ps-body"].scrollTop = cameraScroll;
  }, "ps-collapse");
  dockButton.setAttribute("aria-label", "Dock panel at top");
  collapseButton.setAttribute("aria-controls", "ps-body");
  const sheetTools = mk("div", { id: "ps-sheet-tools", attrs: { role: "group", "aria-label": "Panel position" } }, [dockButton, collapseButton]);
  function paintSheet() {
    root.dataset.dock = st.dock; root.dataset.sheet = st.collapsed ? "collapsed" : "open";
    Dom.paintPressed(dockButton, st.dock === "top");
    collapseButton.setAttribute("aria-expanded", st.collapsed ? "false" : "true");
    collapseButton.textContent = st.collapsed ? "SHOW" : "HIDE";
    collapseButton.setAttribute("aria-label", st.collapsed ? "Show photo settings" : "Hide photo settings");
    if (st.open) {
      document.body.setAttribute("data-ps-dock", st.dock);
      document.body.setAttribute("data-ps-sheet", st.collapsed ? "collapsed" : "open");
      measureSheet();   // a layout read right after the attribute flip; ResizeObserver keeps it on rotate / UI SIZE
    }
  }
  // A collapsed bottom sheet's painted height, so the photo sticks sit just above it, not mid-frame.
  function measureSheet() {
    const css = document.body.style;
    if (!st.open || !st.collapsed) { css?.removeProperty?.("--ps-sheet-px"); return; }
    const r = paintedRect(panel);
    if (r && r.height > 0) css?.setProperty?.("--ps-sheet-px", Math.ceil(r.height) + "px");
  }
  const captureButton = button("CAPTURE", capture, "ps-capture"), done = button("DONE", () => close(true), "ps-close");
  const focusCamera = button("MOVE CAMERA", (e) => {
    if (typeof Photomode !== "undefined") Photomode.focusScene(e.currentTarget);
  }, "ps-focus-camera");
  captureButton.className = "bigbtn"; done.className = "bigbtn alt";
  // SUBJECT: the Home door opens on whatever the Home scene shows, and the
  // default scene is the garage, so the circuit shoot (free camera over the
  // track) was reachable only by changing Appearance › Scene · Home first.
  // The row hands the pick to the door (opts.subject), which swaps the Home
  // world for this visit and reopens the studio; the stored scene is untouched.
  const subjectValue = () => (isGarage() ? "garage" : "circuit");
  const subjectRow = select("Subject", [["garage", "Garage"], ["circuit", "Circuit"]], subjectValue,
    (v) => { if (st.subject && !st.busy && v !== subjectValue()) st.subject(v); }, "ps-subject");
  const subjectGroup = group("subject", "SUBJECT", [subjectRow,
    mk("p", { className: "adv-help", textContent: "Your car in the garage or on the circuit. Your Home scene stays as it is." })]);
  // CONDITIONS: the SESSION's time of day and weather through the lighting tuner's own seam (G.setTimeOfDay /
  // G.weather → Atmosphere.applyRaceSettings). A preview only: open() records what the session had, RESET and
  // every close put it back, so a photo never leaks into a race, a career or a result.
  const cond = { tod: null, wx: null, savedWeather: null };
  const pick = (label, list, read, run, id) => select(label, list, read, (v) => { run(v); paintCond(); paintLight(); }, id);
  const setTod = (v) => { if (st.busy || st.closing || isGarage() || G.netPlay?.active?.()) return; G.setTimeOfDay(v, { defer: true }); };   // a day<->dark world: one deferred stepped build, never this frame (#7059, #6896)
  // Flakes and ground cover ease over seconds (js/fx/snow.js). A photo cuts: into snow it stands covered at once, out of it
  // none is left on the road the race resumes on. Raised AFTER the settings pass, so Snow.frame hands the field to the new rain.
  const cutSnow = (was) => { if (G.frame && (was === "snow" || G.weather() === "snow")) G.frame.snowNew = 1; };
  const setWx = (v) => { if (st.busy || st.closing || isGarage() || G.netPlay?.active?.()) return; const was = G.weather(); cond.savedWeather ??= G.wxArc.swapLive(); G.weather(v); if (v !== was) cutSnow(was); };
  const todRow = pick("Time of day", TODS, () => G.setTimeOfDay(), setTod, "ps-tod");
  const wxRow = pick("Weather", WXS, () => G.weather(), setWx, "ps-weather");
  const condReset = button("RESET CONDITIONS", () => resetCond(), "ps-cond-reset");
  const condGroup = fold("conditions", "TIME & WEATHER", [todRow, wxRow, condReset,
    mk("p", { className: "adv-help", textContent: "Changes the light and weather for this photo only. Your race and results stay as they were." })]);
  // DRIVING LINE: show or hide the suggested-line ribbon for this photo only (DrivingLine.setPhoto), put back on close.
  const lineRow = select("Driving line", [["on", "Shown"], ["off", "Hidden"]], () => (DrivingLine.shown() ? "on" : "off"),
    (v) => { if (st.busy || st.closing || isGarage()) return; DrivingLine.setPhoto(v === "on"); }, "ps-line");
  const lineGroup = fold("line", "DRIVING LINE", [lineRow,
    mk("p", { className: "adv-help", textContent: "Shows or hides the racing line for this photo only. Your DRIVING LINE setting stays as it is." })]);
  function paintCond() {
    for (const [id, row, v] of [["ps-tod", todRow, G.setTimeOfDay()], ["ps-weather", wxRow, G.weather()]]) {
      SettingRow.paint(row, v);
      SettingRow.disable(row, !!G.netPlay?.active?.());
    }
    E["ps-cond-reset"].disabled = st.busy || !!G.netPlay?.active?.() || !(G.setTimeOfDay() !== cond.tod || G.weather() !== cond.wx);
  }
  function resetCond() {
    if (cond.tod == null || G.netPlay?.active?.()) return;
    if (G.setTimeOfDay() !== cond.tod) G.setTimeOfDay(cond.tod, { defer: true });   // a tap back before the build ran builds nothing (#7059)
    if (cond.savedWeather) {
      // Restore the drying line and local showers before repainting the sky.
      const was = G.weather();
      G.wxArc.swapLive(cond.savedWeather);
      G.wxArc.setWeatherLive(cond.wx);
      if (was !== cond.wx) cutSnow(was);
      cond.savedWeather = null;
    }
    if (st.open) { paintCond(); paintLight(); }
  }
  // GARAGE LOOKS: in the garage the bay's own room, crew and lighting stand in for TIME & WEATHER. The rows are the
  // TEAM tab's GARAGE / CREW / LIGHTING pickers (deps.garage.looks = SetupUI's lookRowSpecs, one table) and call the
  // same setters, so a pick here applies live and is saved exactly as there (apex26.garageLook / crewLook /
  // garageMood) — no reset on close. LIGHTING carries the hour: NIGHT, DAYLIGHT, SHOWROOM…
  const looksGroup = fold("garage", "GARAGE & LIGHTING", [mk("p", { className: "adv-help", textContent: "Room, crew and lighting for your garage. Saved like the Team tab." })]);
  const lookRows = {};
  let looksChanged = false;
  const lookSpecs = () => (deps.garage && deps.garage.looks ? deps.garage.looks() || [] : []);
  const lookSpec = (key) => lookSpecs().find((s) => s.key === key) || null;
  const lookTitle = (label) => label.charAt(0) + label.slice(1).toLowerCase();
  function paintLooks() {
    const specs = isGarage() ? lookSpecs() : [];
    for (const s of specs) {
      if (!lookRows[s.key]) {
        const read = () => { const now = lookSpec(s.key); return now ? now.cur : ""; };
        lookRows[s.key] = select(lookTitle(s.label), s.ids.map((id) => [id, s.name(id)]), read, (v) => {
          const now = lookSpec(s.key);
          if (st.busy || st.closing || !isGarage() || !now || v === now.cur) return;
          now.apply(v); looksChanged = true;
        }, "ps-look-" + s.key);
        looksGroup.appendChild(lookRows[s.key]);
      }
      SettingRow.paint(lookRows[s.key], s.cur);
    }
    looksGroup.hidden = !specs.length;
  }
  // Circuit and race photos start from the shipped conditions on every visit.
  const lightSess = { active: false, built: false, tab: null };
  const fmtPsTune = (d, v) => {
    if (d.fmt === "auto" && v < 0) return "AUTO";
    const dec = (String(d.step).split(".")[1] || "").length;
    const s = (+v).toFixed(Math.min(dec, 5));
    return (d.fmt === "signed" && v > 0 ? "+" + s : s);
  };
  const ltSlug = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const ltTabs = mk("div", { id: "ps-lt-tabs", attrs: { role: "tablist", "aria-label": "Lighting groups" } });
  const ltRows = mk("div", { id: "ps-lt-rows" });
  const ltReset = button("RESET LIGHTING", () => resetLight(), "ps-lt-reset");
  const lightGroup = fold("lighting", "PHOTO LIGHTING", [
    mk("p", { className: "adv-help", textContent: "Starts with the track’s default lighting. Edits last for this photo only." }),
    ltTabs, ltRows, ltReset,
  ]);
  lightGroup.hidden = true;
  function setLtTab(name, focus) {
    lightSess.tab = name;
    for (const g of ltRows.children) {
      const on = g.getAttribute("data-group") === name;
      g.classList.toggle("active", on); g.hidden = !on;
    }
    for (const t of ltTabs.children) {
      const on = t.getAttribute("data-group") === name;
      t.classList.toggle("active", on);
      t.setAttribute("aria-selected", on ? "true" : "false");
      t.tabIndex = on ? 0 : -1;
      if (on && focus) t.focus();
    }
  }
  function buildLight() {
    // Reuse the controls on every visit; an existing panel is ready, not a failed build.
    if (lightSess.built) return true;
    if (typeof LightTune === "undefined" || !LightTune.TUNE_DEFS || !LightTune.LT) return false;
    lightSess.built = true;
    const defs = LightTune.TUNE_DEFS, LT = LightTune.LT, groups = [];
    let cur = null, section = null, wrap = null;
    for (const d of defs) {
      if (d.group !== cur) {
        cur = d.group; groups.push(cur); section = null;
        const slug = ltSlug(cur);
        wrap = mk("div", { id: "ps-lt-panel-" + slug,
          attrs: { "data-group": cur, role: "tabpanel", "aria-labelledby": "ps-lt-tab-" + slug } });
        wrap.appendChild(mk("h3", { className: "adv-sec", textContent: cur }));
        wrap.hidden = true; ltRows.appendChild(wrap);
      }
      if (d.section && d.section !== section) {
        section = d.section;
        wrap.appendChild(mk("h4", { textContent: section }));
      }
      const out = mk("b", { id: "ps-lt-v-" + d.id });
      const lab = mk("span", { className: "tune-label", textContent: d.label + " " });
      lab.appendChild(out);
      const inp = mk("input", { id: "ps-lt-in-" + d.id, type: "range", min: String(d.min), max: String(d.max),
        step: String(d.step), value: String(LT[d.id]), attrs: { "aria-label": d.label } });
      if (d.id === "festive") {
        inp.disabled = true;
        lab.appendChild(mk("span", { textContent: " (TUNER ONLY · NEXT TRACK LOAD)" }));
      } else if (d.desktopOnly && typeof GLX !== "undefined" && GLX.isMobile) {
        inp.disabled = true;
        lab.appendChild(mk("span", { textContent: " (DESKTOP ONLY)" }));
        inp.setAttribute("aria-label", d.label + " (desktop only)");
      }
      const read = () => LightTune.LT[d.id];
      const write = (value) => {
        if (inp.disabled || st.busy || st.closing || !lightSess.active || !ltStore.setPhoto(d.id, value)) return;
        const applied = read();
        inp.value = String(applied);
        exact.value = String(applied);
        out.textContent = fmtPsTune(d, applied);
        inp.setAttribute("aria-valuetext", out.textContent);
        paintLtReset();
      };
      const exact = SettingRow.numberInput(inp, read, write);
      exact.id = "ps-lt-num-" + d.id;
      E[exact.id] = exact;
      inp.addEventListener("input", () => write(parseFloat(inp.value)));
      const item = mk("div", { className: "adv-item" }, [mk("label", { className: "tune-row" }, [lab, inp]), exact]);
      if (d.help) {
        const help = mk("p", { id: "ps-lt-help-" + d.id, className: "adv-help", textContent: d.help });
        item.appendChild(help);
        inp.setAttribute("aria-describedby", help.id);
        exact.setAttribute("aria-describedby", help.id);
      }
      wrap.appendChild(item);
    }
    for (let i = 0; i < groups.length; i++) {
      const g = groups[i], slug = ltSlug(g);
      const t = mk("button", { type: "button", id: "ps-lt-tab-" + slug, textContent: g,
        attrs: { role: "tab", "data-group": g, "aria-controls": "ps-lt-panel-" + slug } });
      t.addEventListener("click", () => setLtTab(g));
      t.addEventListener("keydown", (e) => {
        const next = Dom.rovingStep(e, i, groups.length);
        if (next == null) return;
        e.preventDefault(); setLtTab(groups[next], true);
      });
      ltTabs.appendChild(t);
    }
    setLtTab(groups[0] || null);
    return true;
  }
  function paintLight() {
    if (!lightSess.built || typeof LightTune === "undefined" || !LightTune.TUNE_DEFS) return;
    for (const d of LightTune.TUNE_DEFS) {
      const inp = E["ps-lt-in-" + d.id] || G.$("ps-lt-in-" + d.id);
      const out = E["ps-lt-v-" + d.id] || G.$("ps-lt-v-" + d.id);
      const value = LightTune.LT[d.id];
      if (inp) inp.value = String(value);
      E["ps-lt-num-" + d.id].value = String(value);
      if (out) {
        out.textContent = fmtPsTune(d, value);
        if (inp) inp.setAttribute("aria-valuetext", out.textContent);
      }
    }
    paintLtReset();
  }
  function paintLtReset() {
    if (!E["ps-lt-reset"]) return;
    E["ps-lt-reset"].disabled = st.busy || !lightSess.active || !ltStore.photoDirty();
  }
  function beginLight() {
    if (lightSess.active) endLight();
    if (!ltStore || !buildLight()) { lightGroup.hidden = true; return; }
    ltStore.beginPhoto();
    lightSess.active = true;
    lightGroup.hidden = false;
    if (st.source === "home-track") G.applyRaceSettings?.();
    setLtTab(lightSess.tab || LightTune.TUNE_DEFS[0]?.group);
    paintLight();
  }
  function resetLight() {
    if (!lightSess.active || st.busy || st.closing) return;
    ltStore.resetPhoto();
    paintLight();
  }
  function endLight() {
    if (lightSess.active) ltStore.endPhoto();
    lightSess.active = false;
    lightGroup.hidden = true;
  }
  const placement = (label, id, min, max, step, unit) => {
    const out = mk("output", { id: id + "-value", textContent: "0" + unit });
    const input = mk("input", { id, type: "range", min: String(min), max: String(max), step: String(step), value: "0" });
    input.addEventListener("input", () => { out.textContent = input.value + unit; placed.add(id); placeCar(id !== "ps-car-rotation"); });
    return mk("label", { className: "tune-row" }, [mk("span", { className: "tune-label", textContent: label }), input, out]);
  };
  // Circuit position: a fine slider plus ◀ ▶ that step 1 m (hold to repeat and speed up);
  // the readout is metres along the lap, so a spot can be found again.
  const lapTotal = () => (G.track && G.track.total > 0 ? G.track.total : 0);
  // step "any": a stepped thumb would snap each metre to a multiple of the step (cm off on a long lap).
  const posInput = mk("input", { id: "ps-car-position", type: "range", min: "0", max: "100", step: "any", value: "0",
    attrs: { "aria-labelledby": "ps-car-position-label" } });
  const posOut = mk("output", { id: "ps-car-position-value", textContent: "0 m", attrs: { for: "ps-car-position" } });
  function paintPosition() {
    posOut.textContent = positionLabel(posInput.value, lapTotal());
    posInput.setAttribute("aria-valuetext", posOut.textContent + " along the lap");
  }
  function nudgePosition(metres) {
    if (posInput.disabled || st.busy || st.closing || !lapTotal()) return;   // the car would not move: keep the readout honest
    posInput.value = String(stepPosition(posInput.value, lapTotal(), metres));
    placed.add("ps-car-position"); paintPosition(); placeCar();
  }
  posInput.addEventListener("input", () => { placed.add("ps-car-position"); paintPosition(); placeCar(); });
  // A keyboard's ←/→ step one metre (a 0.001 % thumb step is centimetres); the pad's
  // synthetic arrows still walk focus (MenuNav) onto ◀ ▶, whose A press steps the same metre.
  posInput.addEventListener("keydown", (e) => {
    if ((e.key !== "ArrowLeft" && e.key !== "ArrowRight") || e.isTrusted === false || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault(); nudgePosition((e.key === "ArrowRight" ? 1 : -1) * (e.shiftKey ? 10 : 1));
  });
  const hold = { timer: 0, tick: 0, dir: 0 };
  function stopHold() { clearTimeout(hold.timer); hold.timer = 0; hold.dir = 0; }
  const nudge = (dir, label, id) => {
    const b = mk("button", { type: "button", id, textContent: dir < 0 ? "◀" : "▶", attrs: { "aria-label": label, "data-nudge": dir < 0 ? "back" : "fwd" } });
    const repeat = () => { nudgePosition(hold.dir * holdMetres(hold.tick++)); hold.timer = setTimeout(repeat, POS_REPEAT_MS); };
    b.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || b.disabled) return;
      stopHold(); hold.dir = dir; hold.tick = 0;
      nudgePosition(dir); hold.timer = setTimeout(() => { hold.tick = 1; repeat(); }, POS_HOLD_MS);
    });
    for (const type of ["pointerup", "pointercancel", "pointerleave", "lostpointercapture"]) b.addEventListener(type, stopHold);
    // Keyboard Enter/Space and the pad's A arrive as a click with detail 0 (no pointer press): one metre.
    // A pointer click (detail ≥ 1) already stepped on pointerdown.
    b.addEventListener("click", (e) => { if (!(e.detail > 0)) nudgePosition(dir); });
    return b;
  };
  const posRow = mk("div", { className: "tune-row" }, [
    mk("span", { id: "ps-car-position-label", className: "tune-label", textContent: "Circuit position" }),
    mk("div", { id: "ps-pos-row" }, [nudge(-1, "Back 1 metre", "ps-car-position-back"), posInput, nudge(1, "Forward 1 metre", "ps-car-position-fwd")]),
    posOut,
  ]);
  const carGroup = fold("car", "PLACE YOUR CAR", [
    posRow,
    placement("Sideways", "ps-car-offset", -20, 20, .1, " m"),
    placement("Rotation", "ps-car-rotation", -180, 180, 1, "°"),
    button("FRAME CAR", () => setShot("car"), "ps-car-frame"),
  ]);
  const sampleRow = select("Capture quality", [["1", "Instant"], ["8", "8 samples"], ["32", "32 samples"]],
    () => String(st.samples), (v) => { if (!st.busy && !G.netPlay?.active?.()) st.samples = +v; }, "ps-samples");
  const photoVisor = { frame: "on", level: "off", beams: "medium", style: "classic" };
  const visorRow = (key, label, choices) => select(label, choices, () => photoVisor[key], v => {
    if (st.busy || st.closing) return;
    photoVisor[key] = v; say("Press Capture to preview the new visor look.");
  }, "ps-visor-" + key);
  const strengths = [["off", "Off"], ["light", "Light"], ["medium", "Medium"], ["strong", "Strong"]];
  const visorGroup = fold("visor", "HELMET VISOR", [
    visorRow("frame", "Visor frame", [["on", "Shown"], ["off", "Hidden"]]),
    visorRow("level", "Reflections", strengths), visorRow("beams", "Beams", strengths),
    visorRow("style", "Style", [["classic", "Classic"], ["compact", "Compact"], ["scratches", "Short rays"]]),
    mk("p", { className: "adv-help", textContent: "The HELMET view only: the visor frame and its light go into the photo when you capture. Driving settings stay unchanged." }),
  ]);
  // 16:9 on a tall phone centre-cropped every capture and every portrait import into the
  // landscape slot, so the portrait Home never received a photo (#8866). Until the
  // player picks a frame, Full scene follows a tall window or a tall import, and
  // 16:9 follows a landscape window or a landscape import. A picked frame stays.
  let framePicked = false;
  function followShape(tall) {
    const want = tall ? "scene" : "wide";
    if (framePicked || st.aspect === want) return;
    st.aspect = want; guides(); SettingRow.paint(frameRow, st.aspect);
  }
  // A frame or caption that cannot be composed goes back, with its rows and guides (#15805).
  function reframe(apply) {
    const prior = [st.aspect, st.postcard, framePicked];
    apply(); guides();
    try { recompose(true); }
    catch (e) {
      [st.aspect, st.postcard, framePicked] = prior; guides();
      SettingRow.paint(frameRow, st.aspect); SettingRow.paint(captionRow, st.postcard ? "on" : "off");
      Log.warn("ui", "recompose failed", e); say("Photo not changed: " + PhotoStudio.text(e.message, 120) + ". Try again.");
    }
  }
  const frameRow = select("Frame", [["scene", "Full scene"], ["wide", "16:9"], ["square", "1:1"], ["portrait", "4:5"]],
    () => st.aspect, (v) => { if (!st.busy) reframe(() => { framePicked = true; st.aspect = v; }); }, "ps-aspect");
  const captionRow = select("Caption", [["off", "Off"], ["on", "Postcard"]],
    () => st.postcard ? "on" : "off", (v) => { if (!st.busy) reframe(() => { st.postcard = v === "on"; }); }, "ps-postcard");
  const composition = fold("composition", "COMPOSITION", [
    select("Guide", [["off", "Off"], ["thirds", "Thirds"], ["centre", "Centre"]], () => st.grid, (v) => { st.grid = v; guides(); }, "ps-grid-select"),
    coaching(),
    frameRow, captionRow,
  ]);
  const reviewFrame = mk("div", { id: "ps-review-frame" });
  const reviewButton = button("REVIEW PHOTO", () => showReview(), "ps-review");
  const backCamera = button("BACK TO CAMERA", () => showCamera(true), "ps-back-camera");
  backCamera.className = "bigbtn";
  const cameraControls = mk("div", { id: "ps-camera-controls" }, [
    mk("p", { id: "ps-context", className: "adv-help" }),
    subjectGroup, cameraGroup, carGroup, condGroup, lineGroup, lightGroup, visorGroup, looksGroup, composition,
    fold("capture-settings", "CAPTURE SETTINGS", [
      select("Capture resolution", [["normal", "Standard HD"], ["4k", "Up to 4K"]], () => st.highRes ? "4k" : "normal",
        v => { if (!st.busy) st.highRes = v === "4k"; }, "ps-resolution"),
      sampleRow, mk("p", { className: "adv-help", textContent: "More samples smooth edges on a frozen scene. Online sessions use Instant." }),
      mk("label", { className: "tune-row" }, [mk("span", { className: "tune-label", textContent: "Import your photo" }), importFile]),
    ]),
  ]);
  const review = mk("section", { id: "ps-group-photo", hidden: true, attrs: { "aria-labelledby": "ps-review-title" } }, [
    mk("h3", { id: "ps-review-title", className: "adv-sec", tabIndex: -1, textContent: "YOUR PHOTO" }),
    // First, so a finished photo shows its two exports without scrolling on a short phone (#15806).
    mk("div", { id: "ps-export-row", className: "balanced-row" }, [button("DOWNLOAD PNG", exportPhoto, "ps-export"), button("SAVE PHOTO", (e) => (asked && doubleTap(e, askedAt)) || savePhoto(true), "ps-save")]),
    mk("img", { id: "ps-preview", alt: "Captured photo preview", hidden: true }),
    mk("div", { id: "ps-review-controls" }, [
      reviewFrame,
      button("USE AS MENU BACKGROUND", useBackground, "ps-background"),
      mk("p", { id: "ps-background-slot", className: "adv-help" }),
      button("USE FOR CIRCUIT SELECT", () => trackStill(last), "ps-track-photo"),
      button("RESTORE DEFAULT CIRCUIT IMAGE", () => trackStill(null), "ps-track-reset"),
    ]),
  ]);
  const slots = ["landscape", "portrait"];
  const clearButtons = slots.map((slot) => button("CLEAR " + slot.toUpperCase() + " BACKGROUND", () => clearBackground(slot), "ps-clear-" + slot));
  const adjustButton = button("ADJUST BACKGROUND", adjustBackground, "ps-adjust-background");   // #10272 frame editor
  const backgroundSlots = mk("details", { id: "ps-background-slots" }, [
    mk("summary", { textContent: "MENU BACKGROUNDS" }),
    adjustButton, ...clearButtons,
  ]);
  const panel = mk("section", { id: "ps-panel", className: "sheet", attrs: { "aria-label": "Photo Studio" } }, [
    mk("header", { className: "sheet-head" }, [mk("h2", { textContent: "PHOTO STUDIO" }), focusCamera, sheetTools]),
    mk("div", { id: "ps-body", className: "sheet-body pane" }, [
      cameraControls, review, backgroundSlots,
      mk("details", { id: "ps-album" }, [mk("summary", { textContent: "MY PHOTOS · up to 6" }),
        mk("div", { id: "ps-library-error", hidden: true }, [
          mk("p", { className: "adv-help", textContent: "Could not open photos saved on this device.", attrs: { role: "status" } }),
          button("RETRY MY PHOTOS", paintLibrary),
        ]), mk("div", { id: "ps-library" })]),
    ]),
    mk("footer", { className: "sheet-foot" }, [
      mk("p", { id: "ps-message", attrs: { role: "status" } }),
      captureButton, reviewButton, backCamera, done,
    ]),
  ]);
  function showReview() {
    if (cameraView || !last) return;
    cameraView = { scroll: st.collapsed ? cameraScroll : E["ps-body"].scrollTop, collapsed: st.collapsed };
    st.collapsed = false;
    cameraControls.hidden = captureButton.hidden = reviewButton.hidden = sheetTools.hidden = focusCamera.hidden = true;
    review.hidden = backCamera.hidden = false;
    frameRow.remove(); captionRow.remove();
    reviewFrame.append(frameRow, captionRow);
    root.dataset.review = "true";
    paintSheet();
    E["ps-body"].scrollTop = 0;
    Dom.focusQuiet(E["ps-review-title"]);
  }
  function showCamera(restoreFocus) {
    const prior = cameraView;
    cameraView = null;
    review.hidden = backCamera.hidden = true;
    cameraControls.hidden = captureButton.hidden = sheetTools.hidden = false;
    focusCamera.hidden = isGarage();
    reviewButton.hidden = !last;
    if (frameRow.parentNode !== composition) {
      frameRow.remove(); captionRow.remove();
      composition.append(frameRow, captionRow);
    }
    delete root.dataset.review;
    if (prior) st.collapsed = prior.collapsed;
    paintSheet();
    cameraScroll = prior?.scroll || 0;
    E["ps-body"].scrollTop = cameraScroll;
    paintSave();
    if (restoreFocus) { say(""); Dom.focusQuiet(captureButton); }
  }
  root.appendChild(guide); root.appendChild(reticle); root.appendChild(panel);
  if (typeof ResizeObserver === "function") new ResizeObserver(measureSheet).observe(panel);
  root.setAttribute("aria-label", "Photo Studio");
  root.setAttribute("data-esc-close", "ps-close");
  const say = (s) => { E["ps-message"].textContent = s; };
  async function adjustBackground() {
    if (st.busy) return;
    const gen = st.generation, opening = "Opening the background editor…";
    say(opening);   // a repeated failure is then a change the status region announces
    const ok = await PhotoStudio.adjust({ opener: adjustButton, wanted: () => gen === st.generation && st.open && !st.closing });
    if (gen !== st.generation || E["ps-message"].textContent !== opening) return;
    say(ok || !PhotoStudio.background() ? "" : LoadingScreen.failText("Background editor could not load. Check your connection, then tap again."));
  }
  // One capture is stored once: SAVE stays off until a new capture, an edit or a delete. `ids` arms it over a full album.
  function paintSave(ids = "") {
    const b = E["ps-save"]; asked = ids; askedAt = Date.now();
    b.disabled = st.busy || st.closing || !last || !!kept?.durable;
    b.textContent = kept?.durable ? "SAVED" : asked ? "REPLACE OLDEST?" : "SAVE PHOTO";
    b.classList.toggle("armed", !!asked); b.toggleAttribute("data-dep-disabled", !!kept?.durable);   // off on purpose: no "CAPTURE a photo first" line
  }
  function busy(value) {
    st.busy = value;
    const closing = !!st.closing;
    E["ps-body"].setAttribute("aria-busy", value || closing ? "true" : "false");
    panel.dataset.busy = value || closing ? "true" : "false";
    // Keep #ps-close enabled: it is the data-esc-close / Start door. close()
    // already no-ops while st.closing, and TopModal.onEscape skips a disabled
    // door — so disabling DONE during CAPTURE/CLOSING trapped Escape until the
    // async restore finished (~10s on software GL).
    for (const id of ["ps-capture", "ps-export", "ps-background"]) {
      E[id].disabled = value || closing || (id !== "ps-capture" && !last);
    }
    paintSave(); E["ps-close"].disabled = false;
    focusCamera.disabled = reviewButton.disabled = backCamera.disabled = value || closing;
    for (const row of [frameRow, captionRow]) SettingRow.disable(row, value || closing);
    SettingRow.paint(frameRow, st.aspect);
    SettingRow.paint(captionRow, st.postcard ? "on" : "off");
    paintBackgroundActions();
    E["ps-capture"].textContent = value && !closing ? "CAPTURING…" : "CAPTURE";
    E["ps-close"].textContent = closing ? "CLOSING…" : "DONE";
    focalInput.disabled = resetLens.disabled = value || closing;
    paintFocus();
  }
  // A phone has the photo sticks, not WASD: the keyboard hint read wrong (and clipped) in portrait (#7017).
  function coarse() { try { return !!(typeof window !== "undefined" && window.matchMedia && window.matchMedia("(pointer: coarse)").matches); } catch (_) { return false; } }
  function guides() { root.dataset.aspect = st.aspect; root.dataset.grid = st.grid; }
  function camera() { return deps.freeCam || (typeof FreeCam !== "undefined" ? FreeCam : null); }
  function isGarage() { return st.source === "home" || st.source === "garage"; }
  function trackName() { const d = G.track && G.track.def; return d && (d.name || d.id) || ""; }   // the built track has no name or id of its own
  function hasCar() { return st.open && !!releaseCar; }
  // Sliders moved since open(); an untouched one keeps the exact value, not its rounded copy (#6272).
  const placed = new Set();
  function placeCar(reframe = true, all = false) {
    if (st.busy || st.closing || !hasCar() || !G.player || !G.track) return;
    if (st.source === "race" && (!G.paused || G.netPlay?.active?.())) return;
    const c = G.player, sample = { p: [0, 0, 0], t: [0, 0, 0], r: [0, 0, 0] };
    const use = (id) => all || placed.has(id);
    if (use("ps-car-position")) c.s = (+E["ps-car-position"].value % 100) * G.track.total / 100;
    if (use("ps-car-offset")) c.x = c.xVis = +E["ps-car-offset"].value;
    Tracks.sample(G.track, c.s, sample);
    if (use("ps-car-position") || use("ps-car-offset")) {
      const len = Math.hypot(sample.r[0], sample.r[2]) || 1; // horizontal metres, as worldFromTrack
      c.px = sample.p[0] + sample.r[0] / len * c.x;
      c.pz = sample.p[2] + sample.r[2] / len * c.x;
    }
    if (use("ps-car-rotation")) c.yawVis = +E["ps-car-rotation"].value * Math.PI / 180;
    c.head = Math.atan2(sample.t[0], sample.t[2]) - (c.yawVis || 0);
    c.rPrevS = c.s; c.rPrevX = c.x; c.rPrevPx = c.px; c.rPrevPz = c.pz;
    c.rPrevHead = c.head; c.rPrevYawVis = c.yawVis; c.speed = 0;
    if (reframe && !povNow()) setShot("car", true);   // a driver's-eye seat rides the moved car by itself
  }
  function povNow() {
    if (isGarage()) return null;
    const fc = camera(), cur = fc && (fc.state ? fc.state() : fc.cmd ? fc.cmd() : null);
    return cur && POV_SHOTS[cur.pov] ? cur.pov : null;
  }
  function paintPov() { visorGroup.hidden = povNow() !== "helmet"; }
  function setShot(id, preserveInput = false) {
    if (st.busy || st.closing) return;
    if (!preserveInput) lens.mm = null;   // a preset's own lens wins: render() lets lens.mm override every fov (#6422 row 1)
    if (isGarage()) { if (deps.garage && deps.garage.shot) deps.garage.shot(id); }
    else {
      const fc = camera(); if (!fc || !fc.cmd) return;
      if (POV_SHOTS[id]) {
        // The race camera's standstill lens for that seat; FOCAL LENGTH and depth focus work on it as on any shot.
        fc.cmd({ pov: id, fov: typeof CamFeel !== "undefined" && CamFeel.modeFov ? CamFeel.modeFov(id, 0, 0) : 64, preserveInput });
        paintPov(); paintFocal(); return;
      }
      const fov = id === "detail" ? 35 : id === "wide" ? 80 : 60;
      if (hasCar() && G.player && id !== "corner") {
        // Keep the subject above the phone sticks and clear of the studio sheet: left of a side sheet in
        // landscape; centred and pitched into the open band in portrait, where a 3 m shift leaves the frame (#14169).
        const c = G.player, sample = { p: [0, 0, 0], t: [0, 0, 0], r: [0, 0, 0] };
        Tracks.sample(G.track, c.s, sample);
        const bank = Tracks.banking ? Tracks.banking(G.track, c.s, c.x) : null;
        const y = sample.p[1] + (bank ? bank.dy : 0), fx = Math.sin(c.head), fz = Math.cos(c.head);
        // Same gate as the CSS bottom sheet: a tall window over 640 px keeps the side sheet and its offset.
        const aspect = G.gfx?.aspect || window.innerWidth / window.innerHeight;
        const sheetBelow = aspect < 1 && window.innerWidth <= 640;
        const side = carFrameSideMeters({ fovYRad: frameFovY(fov, aspect, preserveInput ? lens.mm : null), aspect,
          panelEl: panel, canvasEl: G.canvas, sheetBelow, collapsed: st.collapsed, aspectKey: st.aspect });
        const lift = !sheetBelow || st.collapsed ? .5 : st.dock === "top" ? 2.2 : -1.6;
        fc.cmd({ eye: [c.px - fx * 9, y + 3.2, c.pz - fz * 9],
          target: [c.px - fz * side, y + lift, c.pz + fx * side], fov, preserveInput });
      } else fc.cmd(id === "corner" ? { snap: "corner" } : { snap: "car", fov });
    }
    paintPov(); paintFocal();
  }
  function open(opts) {
    opts = opts || {};
    if (st.open) close(false);
    last = null; raw = null; capturedOptions = null; E["ps-preview"].hidden = true;
    followShape(window.innerHeight > window.innerWidth);
    st.source = opts.source || "race"; st.metadata = opts.metadata || {}; st.back = typeof opts.back === "function" ? opts.back : null;
    st.onClose = typeof opts.onClose === "function" ? opts.onClose : null;
    st.subject = typeof opts.subject === "function" ? opts.subject : null;
    focus = opts.returnFocus || document.activeElement;
    if (isGarage()) {
      if (!deps.garage) return false;
      st.snapshot = deps.garage.snapshot ? deps.garage.snapshot() : null;
      // Park the garage turntable for a still. Keep a manually composed view.
      if (st.source === "garage" && st.snapshot?.spin) deps.garage.shot?.("hero");
    } else {
      const fc = camera();
      const prior = fc && (fc.state ? fc.state() : fc.cmd ? fc.cmd() : null);
      st.borrowed = { open: prior && prior.open, state: prior, photo: !!photoState.mode,
        pose: photoState.cam ? { pos: photoState.cam.pos.slice(), yaw: photoState.cam.yaw, pitch: photoState.cam.pitch, fov: photoState.cam.fov } : null };
      const borrowRaceLens = !opts.view && !prior?.open && !photoState.mode &&
        (st.source === "race" || st.source === "watch");
      if (!fc || !fc.enterFrom || !fc.enterFrom({ initialFov: borrowRaceLens ? deps.raceFov?.() : undefined })) return false;
      if (opts.view && fc.cmd) fc.cmd({ eye: opts.view.eye, target: opts.view.tgt, fov: opts.view.fov });
      const p = fc.panel ? fc.panel() : G.$("freecam-inner"); if (p) p.hidden = true;
      if (fc.setOverlaysVisible) fc.setOverlaysVisible(false);
    }
    if (st.source === "home-track" && deps.borrowCar) {
      // borrowCar rethrows a makeCars failure: undo the camera handover above, or FreeCam and photo mode
      // stay on behind a hidden panel that close() (st.open still false) never restores (#5743 P1).
      try { releaseCar = deps.borrowCar(); } catch (e) {
        Log.warn("ui", "photo studio: no car to borrow", e && e.message);
        const fc = camera(), prior = st.borrowed;
        if (fc && fc.setOverlaysVisible) fc.setOverlaysVisible(true);
        if (fc && fc.close) fc.close(false, !!(prior && prior.photo)); else if (fc && fc.cmd) fc.cmd(false);
        st.borrowed = null; releaseCar = null;
        return false;
      }
    }
    const online = !!G.netPlay?.active?.();
    // Only a frozen offline race can lend its car. Save exactly the fields placement
    // writes, including absent interpolation fields, and restore before resuming.
    if (st.source === "race" && G.paused && !online && G.player && G.track?.total > 0) {
      const car = G.player;
      const fields = ["s", "x", "xVis", "px", "pz", "yawVis", "head", "rPrevS", "rPrevX", "rPrevPx", "rPrevPz", "rPrevHead", "rPrevYawVis", "speed"];
      const pose = fields.map(key => [key, Object.getOwnPropertyDescriptor(car, key)]);
      releaseCar = () => {
        for (const [key, descriptor] of pose) {
          if (descriptor) Object.defineProperty(car, key, descriptor); else delete car[key];
        }
      };
    }
    if (st.source === "home-track") LazyBundles.live().ensureRouteCss("photo-studio");   // styled before placeCar() measures it (#16296)
    st.open = true; st.generation++; root.hidden = false; lens.mm = lens.focus = null;
    for (const [type, handler] of Object.entries(tapHandlers)) window.addEventListener(type, handler, true);
    SettingRow.paint(depthRow, depthFocus ? "on" : "off");
    SettingRow.paint(sampleRow, online ? "1" : String(st.samples));
    SettingRow.disable(sampleRow, online);
    carGroup.hidden = !hasCar(); paintPov(); focusCamera.hidden = isGarage();
    for (const [id, unit] of [["ps-car-position", "%"], ["ps-car-offset", " m"], ["ps-car-rotation", "°"]]) {
      const c = st.source === "race" && hasCar() ? G.player : null;
      const value = !c ? 0 : id === "ps-car-position" ? ((c.s % G.track.total + G.track.total) % G.track.total) / G.track.total * 100
        : id === "ps-car-offset" ? c.x : (c.yawVis || 0) * 180 / Math.PI;
      E[id].value = String(value); E[id + "-value"].textContent = value.toFixed(1) + unit;
    }
    stopHold(); paintPosition();
    placed.clear();
    condGroup.hidden = isGarage(); lineGroup.hidden = isGarage();
    if (!isGarage()) SettingRow.paint(lineRow, DrivingLine.shown() ? "on" : "off");
    looksChanged = false; paintLooks();
    if (!isGarage()) {
      cond.tod = online ? null : G.setTimeOfDay(); cond.wx = G.weather(); cond.savedWeather = null; paintCond();
      beginLight();
    } else { endLight(); }
    subjectGroup.hidden = !st.subject;
    if (st.subject) SettingRow.paint(subjectRow, subjectValue());
    document.body.classList.add("photo-studio-open");
    for (const g of cameraControls.children) if (g.tagName === "DETAILS") g.open = false;   // this visit's folds only; nothing is saved
    showCamera(false);
    if (st.source === "home-track") placeCar(true, true);   // after showCamera(): a kept review panel is wider (#16296); race photos open where the race was paused
    E["ps-context"].textContent = PhotoStudio.text(st.metadata.title || (isGarage() ? "Your garage" : trackName()) || "Race photo");
    E["ps-help"].textContent = isGarage() ? "Choose a shot or drag the scene to orbit. Guides stay out of the exported photo." : (coarse() ? "Left stick moves · right stick looks · ▲ ▼ set height. Guides and HUD stay out of the photo." : "WASD move · drag to look · R/F height · Shift boost. Guides and HUD stay out of the photo.");
    shots.replaceChildren();
    const list = isGarage() ? [["hero", "HERO"], ["front", "FRONT"], ["side", "SIDE"], ["rear", "REAR"], ["top", "TOP"]] : [["car", "CHASE"], ["wide", "WIDE"], ["detail", "DETAIL"], ["corner", "CORNER"], ["helmet", "HELMET"], ["cockpit", "COCKPIT"]];
    for (const [id, label] of list) shots.appendChild(button(label, () => setShot(id)));
    st.closing = false; paintFocal(); guides(); busy(false); say(""); paintLibrary(); E["ps-close"].focus();
    return true;
  }
  function close(back) {
    if (!st.open) return;
    if (back) {
      if (st.closing) return;
      st.closing = true;
      const gen = st.generation;
      busy(true);
      say("Restoring the scene…");
      // Paint CLOSING… before garage/home restore takes the main thread (~10s
      // on software GL). Lifecycle teardown (back=false) stays synchronous.
      const go = () => { if (st.generation === gen && st.closing) finishClose(true); };
      if (typeof requestAnimationFrame === "function") requestAnimationFrame(go);
      else go();
      return;
    }
    finishClose(false);
  }
  /** @type {(() => void) | null} */
  let releaseCaptureScale = null;
  /** @type {(() => void) | null} */
  let cancelStudioRead = null;
  function finishClose(back) {
    stopHold();
    if (!st.open && !st.closing) return;
    cancelStudioRead?.();
    if (importFile) importFile.value = "";
    if (activePass) releasePass(activePass);
    if (releaseCaptureScale) releaseCaptureScale();
    if (!isGarage() && cond.tod != null) { resetCond(); cond.tod = null; }
    if (!isGarage()) DrivingLine.setPhoto(null);
    endLight();
    const returnTo = st.back; st.generation++; st.open = false; st.back = null; st.closing = false;
    for (const [type, handler] of Object.entries(tapHandlers)) window.removeEventListener(type, handler, true);
    sceneTap = null; hideReticle();
    if (releaseCar) { releaseCar(); releaseCar = null; }
    if (isGarage()) { if (deps.garage && deps.garage.restore && st.snapshot) deps.garage.restore(st.snapshot); st.snapshot = null; }
    else {
      const fc = camera(), prior = st.borrowed;
      if (back && prior && prior.open && fc && fc.cmd) {
        fc.cmd(prior.state); if (fc.setOverlaysVisible) fc.setOverlaysVisible(true); const p = fc.panel ? fc.panel() : G.$("freecam-inner"); if (p) p.hidden = false;
      } else {
        if (fc && fc.close) fc.close(false, !!(back && prior && prior.photo)); else if (fc && fc.cmd) fc.cmd(false);
        if (back && prior && prior.photo && prior.pose && photoState.cam) {
          photoState.cam.pos.splice(0, 3, ...prior.pose.pos); photoState.cam.yaw = prior.pose.yaw; photoState.cam.pitch = prior.pose.pitch; photoState.cam.fov = prior.pose.fov;
        }
      }
      st.borrowed = null;
    }
    if (deps.onClose) deps.onClose({ restoredPhoto: !!photoState.mode });
    // Hide before returnTo(): body.photo-studio-open forces #rotate-device
    // display:none, so setPaused → syncRotateBlocker would miss the portrait
    // gate and leave the pause card up (photo-studio.spec.js race close).
    const target = focus, generation = st.generation;
    // Release the composed canvas and its preview data URL; open() rebuilds both.
    last = null; raw = null; capturedOptions = null; E["ps-preview"].removeAttribute("src"); E["ps-preview"].hidden = true;
    // ...and the library rows: each held a thumbnail data URL and a DOWNLOAD closure over its photo blob. open() repaints them.
    deleteArm.take(); if (E["ps-library"]) E["ps-library"].replaceChildren();
    root.hidden = true; document.body.classList.remove("photo-studio-open"); document.body.removeAttribute("data-ps-dock"); document.body.removeAttribute("data-ps-sheet"); document.body.style?.removeProperty?.("--ps-sheet-px");
    busy(false);
    const onClose = st.onClose; st.onClose = null;
    try { if (back && returnTo) returnTo(); } finally { onClose?.(); }
    // A look picked here repaints the Team tab the studio was opened over (it reads the scene modules on build).
    if (looksChanged && deps.garage && deps.garage.looked) deps.garage.looked();
    looksChanged = false;
    // Let the caller paint its restored visibility after modal isolation settles.
    // #6259: a focus newer than the first frame's settled one wins over the opener.
    if (back && target && target.focus) requestAnimationFrame(() => { const settled = document.activeElement; requestAnimationFrame(() => {
      const top = typeof UiLayers === "undefined" ? null : UiLayers.top(), now = document.activeElement;
      const moved = now !== settled && now && now !== document.body && now !== target && now.isConnected !== false && !root.contains(now);
      if (!moved && !st.open && st.generation === generation && target.isConnected &&
          (!top || (typeof MenuNav === "undefined" ? top.contains(target) : MenuNav.ownsFocus(top, target)))) {
        Dom.focusQuiet(target);
      }
    }); });
  }
  let activePass = null;
  function releasePass(pass) {
    if (activePass !== pass) return;
    activePass = null;
    if (samplePass === pass) samplePass = null;
    E["ps-body"].inert = false;
  }
  /**
   * @param {*} pass
   * @param {(() => void) | null} rendered
   * @param {boolean} studioRead Whether an instant read belongs to this Studio visit.
   */
  async function frame(pass = null, rendered = null, studioRead = false) {
    const gfx = G.gfx;
    // Observe the display blit immediately. Its result matters only if the
    // capture needs to copy the software canvas. Re-armed after a retry wait so a blit during it cannot count.
    const arm = () => {
      if (gfx && gfx.invalidateSoftPresent && gfx.softPresent && gfx.softPresent()) gfx.invalidateSoftPresent();
      return gfx && gfx.softPresent && gfx.softPresent() && gfx.awaitSoftPresent ? Promise.allSettled([gfx.awaitSoftPresent(15000)]) : null;
    };
    let pending = arm();
    const draws = pass ? pass.draws : 0;
    if (gfx && gfx.renderCaptureFrame && deps.renderFrame) {
      // A shader warm skips the draw: wait a frame and retry (#7514). A deferred
      // time change stays unready until awaitSoftPresent("frame") (#7453).
      for (let tries = 1, t0 = Date.now(); !gfx.renderCaptureFrame(deps.renderFrame); tries++) {
        const onPresent = gfx.awaitSoftPresent && !(gfx.softPresent && gfx.softPresent());
        if (tries >= CAPTURE_RETRY_FRAMES || Date.now() - t0 >= (onPresent ? CAPTURE_MS : CAPTURE_RETRY_MS)) throw new Error("The scene is still getting ready");
        if (onPresent) {
          try { await gfx.awaitSoftPresent(Math.min(15000, CAPTURE_MS - (Date.now() - t0)), "frame"); }
          catch (_) { throw new Error("The scene is still getting ready"); }
        } else await nextFrame();
        if ((pass || studioRead) && (!st.open || st.closing || (pass && activePass !== pass))) throw new Error("Capture cancelled"); // closed-Studio contactSheet retries (#10999 G255)
        pending = arm();
      }
    } else if (deps.renderFrame) deps.renderFrame();
    if (pass && pass.draws === draws) throw new Error("The scene is not ready to sample");
    rendered?.();
    // Read WebGL before yielding: its unpreserved backbuffer is cleared after compositing.
    let pixels = null;
    if (gfx && gfx.capturePixels) {
      const owner = {};   // a submitted read can still be mapping after another visit queues its read
      let read;
      try { read = gfx.capturePixels(owner); } catch (e) { read = Promise.reject(e); }
      // WGX resolves the read only from a later present(): a stalled loop or a hidden tab left CAPTURING…
      // forever and every retry "capture already pending". Give up after CAPTURE_MS and free the slot (#5743 P3).
      let capTimer = 0;
      const late = new Promise((_, reject) => { capTimer = setTimeout(() => {
        if (gfx.cancelCapture) gfx.cancelCapture("capture timed out", owner);
        reject(Object.assign(new Error("the scene did not draw a frame in time"), { timedOut: true }));
      }, CAPTURE_MS); });
      let stopRead = null;
      const cancelled = (pass || studioRead) && new Promise((_, reject) => {
        cancelStudioRead = stopRead = () => {
          cancelStudioRead = null;
          reject(Object.assign(new Error("Capture cancelled"), { cancelled: true }));
          gfx.cancelCapture?.("capture cancelled", owner);
        };
        // WGX submits a queued readback on a subsequent present.
        if (pass) pass.pump = !!gfx.cancelCapture;
      });
      read = Promise.race(cancelled ? [read, late, cancelled] : [read, late]).finally(() => {
        clearTimeout(capTimer);
        if (cancelStudioRead === stopRead) cancelStudioRead = null;
        if (pass) pass.pump = false;
      });
      try { pixels = await read; }
      catch (reason) {
        if ((pass && activePass !== pass) || reason?.cancelled || reason?.timedOut) throw reason;
        // Native WebGPU canvases can compose directly even when a backend has
        // no readback render target. Draw and copy in this same task instead.
        Log.warn("ui", "backend readback unavailable; copying the scene canvas", reason);
      }
    }
    if (!(pixels && pixels.data && pixels.width && pixels.height)) pixels = null;
    if (!pixels && pending) {
      const [presented] = await pending;
      if (presented.status === "rejected") throw presented.reason;
    }
    if (pass && activePass !== pass) throw new Error("Capture cancelled");
    if (!pixels && !pending && deps.renderFrame) {
      // Repaint immediately before a native canvas copy; no await may come
      // between this draw and drawImage below.
      deps.renderFrame();
      rendered?.();
    }
    const soft = pending && document.getElementById("game-soft");
    return PhotoLibrary.captureCanvas(pixels, soft || G.canvas || G.$("game"));
  }
  function options() { return { visor: visorOptions(isGarage(), povNow(), photoVisor), maxEdge: st.highRes ? 3840 : 2048, aspect: st.aspect, postcard: st.postcard, metadata: { title: st.metadata.title || trackName() || "GARAGE", subtitle: st.metadata.subtitle || (isGarage() ? "PERSONAL PHOTO" : "RACE MOMENT") } }; }
  function recompose(announce = false, source = raw, opts = capturedOptions) {
    if (!source || !opts) return;
    const next = PhotoLibrary.compose(source, { ...opts, aspect: st.aspect, postcard: st.postcard });
    E["ps-preview"].src = PhotoLibrary.thumbnail(next); E["ps-preview"].hidden = false;
    raw = source; capturedOptions = opts; last = next; kept = null;   // commit only after composition and preview succeed
    paintSave(); paintBackgroundActions();
    if (announce && cameraView) say("Photo updated · " + last.width + " × " + last.height + ".");
  }
  function keepSource(source, opts) {
    recompose(false, PhotoLibrary.copyCapture(source, opts.maxEdge), opts);
  }
  function coaching() {
    const box = mk("details", { id: "ps-coach" }, [mk("summary", { textContent: "COMPOSITION TIPS" })]);
    for (const [label, shot, tip] of [["Car detail", "detail", "Use a narrow lens to make one car detail the subject."], ["Corner story", "corner", "Include the entry and exit so the corner tells a story."], ["Space ahead", "wide", "Leave room in the direction the car is travelling."]]) {
      box.appendChild(mk("p", { className: "adv-help", textContent: tip }));
      box.appendChild(button(label, () => { if (st.busy) return; setShot(isGarage() ? ({ detail: "front", corner: "side", wide: "hero" })[shot] : shot); st.grid = "thirds"; E["ps-grid-select"].value = "thirds"; guides(); }));
    }
    box.appendChild(button("DISMISS TIPS", () => { box.hidden = true; })); return box;
  }
  // #3656: the live view may run below native resolution (the governor, a
  // phone's title scene), and the photo copied that backing store: 217 x 122 px
  // on an iPhone 14. The shot renders at renderScale 1 (the native backing
  // size). Small garage views target Full HD. The optional 4K draw applies in any scene.
  async function fullRes(run, highRes) {
    // A first Home photo draw may still own the garage's reduced scale. Hand
    // it back before capture takes ownership, so that draw cannot undo it.
    if (st.source === "home") deps.garage?.prepareCapture?.();
    const gfx = G.gfx, prev = gfx && gfx.getRenderScale && gfx.setRenderScale ? gfx.getRenderScale() : 1;
    let size = null;
    const release = () => {
      if (releaseCaptureScale !== release) return;
      releaseCaptureScale = null;
      try { if (size) gfx.setPhotoCaptureSize(null); }
      finally { if (prev !== 1 && gfx.getRenderScale() === 1) gfx.setRenderScale(prev); }
    };
    releaseCaptureScale = release;
    try {
      if (prev !== 1) gfx.setRenderScale(1);
      // Capture backing dimensions are measured at native scale.
      // Using the live buffer before restoring scale rounds the aspect twice.
      const width = gfx?.width, height = gfx?.height;
      const canSize = gfx?.setPhotoCaptureSize && width > 0 && height > 0;
      if (highRes || (isGarage() && canSize && Math.max(width, height) < 1920)) {
        if (!canSize) throw new Error("High-resolution capture is unavailable");
        const edge = highRes ? 3840 : 1920;
        const factor = Math.min(edge / Math.max(width, height), Math.sqrt((edge * edge * 9 / 16) / (width * height)));
        if (highRes || factor > 1) {
          size = { width: Math.max(1, Math.round(width * factor)), height: Math.max(1, Math.round(height * factor)) };
          gfx.setPhotoCaptureSize(size);
        }
      }
      return await run();
    } finally { release(); }
  }
  async function sampledFrame(count, maxEdge, rendered) {
    if (count === 1) return frame(null, rendered, true);
    const pass = PhotoLibrary.capturePass(count);
    activePass = samplePass = pass;
    E["ps-body"].inert = true;
    let out, ctx, sums, sourceWidth, sourceHeight;
    try {
      for (let i = 0; i < count; i++) {
        if (activePass !== pass || st.closing || G.netPlay?.active?.()) throw new Error("Capture cancelled");
        pass.index = i;
        say("Capturing sample " + (i + 1) + " of " + count + "…");
        const src = await frame(pass, rendered);
        if (activePass !== pass) throw new Error("Capture cancelled");
        if (!out) {
          sourceWidth = src.width; sourceHeight = src.height;
          const scale = Math.min(1, maxEdge / src.width, maxEdge / src.height);
          out = mk("canvas"); out.width = Math.max(1, Math.round(src.width * scale)); out.height = Math.max(1, Math.round(src.height * scale));
          ctx = out.getContext("2d", { willReadFrequently: true });
          if (!ctx) throw new Error("Image composition is unavailable");
          sums = new Uint16Array(out.width * out.height * 3);
        }
        if (src.width !== sourceWidth || src.height !== sourceHeight) throw new Error("The scene size changed during capture");
        PhotoLibrary.accumulate(src, out, ctx, sums, count, i === count - 1);
        if (i !== count - 1) await new Promise(resolve => setTimeout(resolve, 0));
      }
      return out;
    } finally { releasePass(pass); }
  }
  async function capture() {
    if (!st.open || st.busy) return false;
    const track = !isGarage() && G.track?.def;
    const gen = st.generation, opts = options();
    if (track?.id) opts.track = { id: track.id, name: track.name || track.id };
    paintPov(); busy(true); say("Capturing the rendered scene…");
    try {
      const source = await fullRes(async () => {
        let snapshot;
        const optics = typeof VisorOptics !== "undefined" ? VisorOptics : null;
        const rendered = optics && opts.visor.level !== "off" ? () => { snapshot = optics.captureSnapshot(G); } : null;
        const image = await sampledFrame(G.netPlay?.active?.() ? 1 : st.samples, opts.maxEdge, rendered);
        if (gen === st.generation && optics && opts.visor.level !== "off") optics.captureLight(image, G, { ...opts.visor, snapshot });
        if (gen === st.generation && optics && opts.visor.helmet && opts.visor.frame !== "off" && optics.capturePort) optics.capturePort(image);
        return image;
      }, st.highRes); if (gen !== st.generation) return false;
      keepSource(source, opts); showReview();
      say("Captured " + last.width + " × " + last.height + ". Ready to download or save."); return true;
    } catch (e) { Log.warn("ui", "capture failed", e); if (gen === st.generation) say("Capture failed: " + PhotoStudio.text(e.message, 120) + ". Try again once the scene is ready."); return false; }
    finally { if (gen === st.generation) busy(false); }
  }
  async function exportPhoto() {
    if (!st.open || !last || st.busy || downloading) return;
    downloading = true;
    const gen = st.generation, name = PhotoStudio.filename(st.metadata.title || "photo"), canvas = last;
    try { await download(await blobOf(canvas), name); if (gen === st.generation) say("PNG download requested."); }
    catch (e) { if (gen === st.generation) say(downloadError(e)); }
    finally { downloading = false; }
  }
  // `ask` (the button): a full album first names the photo the save would remove, and the next tap saves.
  async function savePhoto(ask = false) {
    if (!st.open || !last || st.busy || kept?.durable) return;
    const confirmed = asked, retry = kept?.id, held = document.activeElement === E["ps-save"];
    const gen = st.generation, canvas = last, aspect = composedAspect(canvas), title = PhotoStudio.text(st.metadata.title || "Photo");
    let ids = ""; busy(true);
    try {
      if (ask === true) {
        const full = await PhotoLibrary.fullAlbum(session, retry);
        if (full.ids && full.ids !== confirmed) { ids = full.ids; if (gen === st.generation) say(full.text); return; }
      }
      const result = await PhotoLibrary.saveCapture(canvas, title, aspect, session, retry);
      if (gen === st.generation) kept = result;
      if (gen === st.generation) say(result.durable ? "Saved to My Photos on this device." : "Device storage is unavailable. Saved for this visit; download to keep it.");
      if (st.open) await paintLibrary();   // the album is shared across Studio visits
    } catch (e) { if (gen === st.generation) say("Save failed: " + PhotoStudio.text(e.message)); }
    finally { if (gen === st.generation) {
      busy(false); paintSave(ids);
      // A disabled button drops focus: hand it back, or to the export beside it once SAVE is off.
      const now = document.activeElement;
      if (held && (!now || now === document.body || now === E["ps-save"])) Dom.focusQuiet(E[kept?.durable ? "ps-export" : "ps-save"]);
    } }
  }
  function chooseBackground(image, aspect) {
    const slot = PhotoStudio.slotFor(aspect), name = slotName(slot);
    if (!PhotoStudio.setBackground(image, slot)) { say(name + " background could not be saved. Device storage may be full" + (PhotoStudio.background(slot) ? "; the previous one is kept." : ".")); return; }
    paintBackgroundActions(); backgroundSlots.open = true;
    const result = AppearanceStudio.setScene("photo");
    say(result?.durable === false ? name + " menu background selected for this visit." : name + " menu background set.");
  }
  const composedAspect = (canvas) => st.aspect === "portrait" ? 4 / 5 : canvas.width / canvas.height, slotName = (slot) => slot === "portrait" ? "Portrait" : "Landscape";
  function trackStill(canvas) {
    const track = capturedOptions?.track;
    if (!st.open || !track || !last || st.busy || st.closing) return;
    const stored = PhotoLibrary.trackPhoto(track, canvas);
    if (stored !== true) return say(!canvas ? "Default circuit image could not be restored." : stored === "circuits" ? "Circuit image could not be updated. Restore another circuit image to free space."
      : stored === "encode" ? "Circuit image could not be encoded. Capture again and retry." : "Circuit image could not be updated: device storage is full. Clearing a menu background frees the most space.");
    paintBackgroundActions(); if (!canvas) E["ps-track-photo"].focus();
    say(track.name + (canvas ? " photo set for Circuit Select on this device." : " default circuit image restored."));
  }
  function paintBackgroundActions() {
    const track = capturedOptions?.track, use = E["ps-track-photo"], reset = E["ps-track-reset"];
    use.hidden = !track;
    reset.hidden = !track || !PhotoLibrary.trackPhoto(track);
    use.disabled = reset.disabled = st.busy || st.closing;
    if (track) use.textContent = "USE FOR CIRCUIT SELECT · " + track.name;
    if (last) E["ps-background-slot"].textContent = "Applies to " + slotName(PhotoStudio.slotFor(composedAspect(last))) + " menus.";
    for (const [i, slot] of slots.entries()) {
      clearButtons[i].hidden = !PhotoStudio.background(slot);
      clearButtons[i].disabled = st.busy;
    }
    backgroundSlots.hidden = clearButtons.every((b) => b.hidden); adjustButton.disabled = st.busy;
  }
  function clearBackground(slot) {
    if (st.busy) return;
    const name = slotName(slot), other = slot === "portrait" ? "landscape" : "portrait";
    if (!PhotoStudio.setBackground("", slot)) { say("Could not clear the " + name + " menu background."); return; }
    paintBackgroundActions();
    say(name + " menu background cleared." + (PhotoStudio.background(other) ? " The " + slotName(other) + " background can still appear in both orientations." : ""));
    (backgroundSlots.hidden ? (cameraView ? backCamera : captureButton) : backgroundSlots.children[0]).focus();
  }
  function useBackground() { if (last && !st.busy) chooseBackground(PhotoLibrary.homeImage(last), composedAspect(last)); }
  async function paintLibrary() {
    const gen = st.generation, paint = ++libraryPaint;
    let photos; try { photos = await library("list", null, session); } catch (_) { photos = null; }
    if (!st.open || gen !== st.generation || paint !== libraryPaint) return;
    const box = E["ps-library"];
    const render = () => { deleteArm.take(); box.replaceChildren(); paintPhotos(box, photos); };
    if (typeof TopModal !== "undefined" && TopModal.keepFocus) TopModal.keepFocus(box, render); else render();
  }
  function paintPhotos(box, photos) {
    E["ps-library-error"].hidden = !!photos;
    if (!photos && !session.length) return;
    photos = (photos || []).concat(session).sort(newestPhotoFirst).slice(0, PhotoLibrary.LIMIT);
    if (!photos.length) { box.appendChild(mk("p", { className: "adv-help", textContent: "Capture a frame and save it here. Photos stay on this device." })); return; }
    for (const p of photos) {
      const del = button("DELETE", async (e) => {
        if (!deleteArm.is(del)) return deleteArm.arm(del, "DELETE?", { aria: "Confirm: delete " + (p.title || "Photo") + ". Press again", data: { at: Date.now() } });
        if (doubleTap(e, deleteArm.armed().at)) return; deleteArm.disarm();
        const gen = st.generation, i = session.findIndex((x) => x.id === p.id);
        if (i >= 0) session.splice(i, 1);
        else try { await library("delete", p.id); } catch (_) {
          if (gen === st.generation) say("Photo could not be deleted.");
          return;
        }
        if (kept?.id === p.id) kept = null; if (gen === st.generation) { paintSave(); say("Photo deleted."); }
        if (st.open) paintLibrary();
      });
      const row = mk("div", { className: "pane" }, [mk("img", { src: p.thumb, alt: p.title || "Saved photo" }), mk("span", { textContent: p.title || "Photo" }),
        button("DOWNLOAD", async () => {
          if (downloading) return;
          const gen = st.generation; downloading = true;
          try {
            const blob = p.blob || await library("get", p.id);
            if (!blob && gen !== st.generation) return;
            if (!blob) { say("This photo is no longer available."); return await paintLibrary(); }
            await download(blob, PhotoStudio.filename(p.title).replace(/\.png$/, ".jpg"));
            if (gen === st.generation) say("Photo download requested.");
          } catch (e) { if (gen === st.generation) say(downloadError(e)); }
          finally { downloading = false; }
        }),
        button("MENU BACKGROUND", async () => {
          if (p.background) return chooseBackground(p.background, p.aspect);   // a visit-only row carries its image
          if (pickingBackground) return;   // a double tap runs one read and one write (#12508)
          const gen = st.generation; pickingBackground = true;
          let img = null;
          try { img = await library("background", p.id); } catch (_) { img = null; } finally { pickingBackground = false; }
          if (gen !== st.generation || !st.open) return;   // closed or reopened while the read was pending
          // Never save the low-res list thumb as the permanent menu background.
          if (!img) return say("Full-size photo unavailable. The menu background is unchanged.");
          chooseBackground(img, p.aspect);
        }),
        del,
      ]);
      // A newly saved photo shifts the rows. Keep focus on the same photo and action.
      row.querySelectorAll("button").forEach((el, i) => { el.id = "ps-action-" + p.id + "-" + i; });
      box.appendChild(row);
    }
  }
  async function importPhoto(file) {
    if (!file || !st.open || st.busy) { if (importFile) importFile.value = ""; return; }
    if (!/^image\/(png|jpeg|webp)$/.test(file.type) || file.size > 12 * 1024 * 1024) { importFile.value = ""; say("Choose a PNG, JPEG or WebP photo under 12 MB."); return; }
    const gen = st.generation, opts = options(); busy(true);
    try {
      // Decode at native size; keepSource already downscales (never upscales). A forced
      // resizeWidth:1024 used to enlarge small personal photos (hunt F4).
      const image = await createImageBitmap(file);
      try {
        if (gen !== st.generation) return;
        if (image.width > 8192 || image.height > 8192) throw new Error("Choose a photo with a less extreme aspect ratio");
        const prior = st.aspect;
        followShape(image.height > image.width); opts.aspect = st.aspect;
        try { keepSource(image, opts); } catch (e) { st.aspect = prior; guides(); SettingRow.paint(frameRow, prior); throw e; }
        showReview(); say("Personal photo imported. Save it or use it as your menu background.");
      }
      finally { image.close(); }
    } catch (e) { if (gen === st.generation) say("This photo could not be opened: " + PhotoStudio.text(e.message)); }
    finally { if (gen === st.generation) { busy(false); importFile.value = ""; } }
  }
  function state() { return { open: st.open, generation: st.generation, source: st.source, subject: !!st.subject, aspect: st.aspect, samples: G.netPlay?.active?.() ? 1 : st.samples, grid: st.grid, postcard: st.postcard, dock: st.dock, collapsed: st.collapsed, busy: st.busy, captured: !!last, width: last ? last.width : 0, height: last ? last.height : 0, background: !!PhotoStudio.background() }; }
  const album = () => PhotoLibrary.album(session), albumImage = (id) => PhotoLibrary.albumImage(id, session);
  const contactSheet = (times, seek, cancelled) => PhotoLibrary.contactSheet(times, seek, cancelled, frame);
  function activeLens() {
    if (!st.open) return null;
    const available = focusAvailable();
    if (available !== lastFocusAvailable) paintFocus(available);
    if (depthFocus) return lens;
    // Depth focus Off: focus undefined, not null (#6445). null is tlx-post's autofocus-on-the-car, which bakes blur in.
    offLens.mm = lens.mm; return offLens;
  }
  const api = { open, close, capture, state, contactSheet, album, albumImage, exportPhoto, savePhoto, hasCar, lens: activeLens };
  live = api; busy(false); paintSheet(); return api;
}
// LIMIT lives on PhotoLibrary; text/shareCancelled/crop/filename/background/setBackground/slotFor live on the stub (PhotoStudio.*, read at call time).
return Object.freeze({ get sampling() { return samplePass; }, create, stepPosition, holdMetres, positionLabel, POV_SHOTS, visorOptions, frameFreePane, frameAimPane, frameFovY, carFrameSideMeters, get shareCancelled() { return PhotoStudio.shareCancelled; }, album: () => live ? live.album() : Promise.reject(new Error("Photo library unavailable")), contactSheet: (times, seek, cancelled) => live ? live.contactSheet(times, seek, cancelled) : Promise.reject(new Error("Photo capture unavailable")), state: () => live ? live.state() : { open: false } });
})();
Object.freeze(PhotoStudioBody);
