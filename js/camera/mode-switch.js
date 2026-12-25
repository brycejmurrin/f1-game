/* CamModes — the PLAYER camera-mode switch UI: the CAM button (tap to cycle, hold/right-click for the picker grid) and the C-key cycle. BROADCAST-ONLY: it changes which CAM_MODES rig you look through and never touches car state; game.js owns `camMode` / `camCutT` and this module writes them through G. */
"use strict";
// Keep the saved camera numbers stable for settings exports and existing profiles.
window.CamModes = (function () {
  const CAM_MODES = [
    { id: "chase",     label: "CHASE",     cut: 0.35 },
    { id: "far",       label: "FAR",       cut: 0.35 },
    { id: "drift",     label: "DRIFT",     cut: 0.35 },
    { id: "cockpit",   label: "COCKPIT",   cut: 0 },
    { id: "hood",      label: "HOOD",      cut: 0 },
    { id: "overhead",  label: "OVERHEAD",  cut: 0.5 },
    { id: "heli",      label: "HELI",      cut: 0.55 },
    { id: "reverse",   label: "REVERSE",   cut: 0.35 },
    { id: "side",      label: "TV SIDE",   cut: 0.45 },
    { id: "cinematic", label: "CINEMATIC", cut: 0.6 },
    { id: "low",       label: "LOW",       cut: 0.4 },
    { id: "tcam",      label: "T-CAM",     cut: 0 },
    { id: "rear",      label: "REAR CAM",  cut: 0.15 },
    { id: "trackside", label: "TRACKSIDE", cut: 0.5 },      // fixed corner cams that auto-switch as the car passes
    { id: "rival",     label: "RIVAL LOCK", cut: 0.4 },     // frames the nearest battle rival (Broadcast.battles)
    { id: "pitwall",   label: "PIT WALL",   cut: 0.45 },    // pit-lane / pit-exit wall cam (optional auto-cut)
    { id: "drone",     label: "DRONE",      cut: 0.5 },     // smoothed tether with corner look-ahead (heli alternative)
    { id: "tv",        label: "TV",        cut: 0.5 },      // live TV director (js/camera/director.js)
    { id: "helmet",    label: "HELMET",     cut: 0 },       // the cockpit from inside the lid: eye forward, visor frame (css/hud.css)
  ];
  // Slot 13 was Visor. Retain the numbering of the later cameras on disk.
  const VISOR_SLOT = 13;
  function fromSaved(value) {
    const slot = Math.min(Math.max(value | 0, 0), CAM_MODES.length);
    return slot === VISOR_SLOT ? CAM_MODES.findIndex(mode => mode.id === "helmet")
      : slot > VISOR_SLOT ? slot - 1 : slot;
  }
  const toSaved = index => index >= VISOR_SLOT ? index + 1 : index;
  const DRIVE = Object.freeze(["chase", "cockpit", "helmet", "tcam", "hood", "overhead"]);
  const CHASE = Object.freeze(["chase", "far", "drift", "low"]);
  const PICKER_GROUPS = Object.freeze([
    { id: "drive", label: "DRIVING", modes: DRIVE },
    { id: "chase", label: "CHASE PRESETS", modes: CHASE },
    { id: "aerial", label: "AERIAL", modes: ["overhead", "heli", "drone"] },
    { id: "broadcast", label: "BROADCAST", modes: ["reverse", "rear", "side", "cinematic", "trackside", "rival", "pitwall", "tv"] },
  ]);
  const HOLD_MS = 340;   // CAM button hold before the picker opens
  /** The player's camera mode as its CAM_MODES record / id (the first mode when G.camMode is out of range). */
  const activeMode = (G) => CAM_MODES[G.camMode] || CAM_MODES[0];
  const activeId = (G) => activeMode(G).id;
  // The first bound key for a driving action — shared with the mirror frame title.
  function keyTip(actionId) {
    if (typeof Input === "undefined" || !Input.keyBindings || !Input.keyLabel) return "";
    const row = Input.keyBindings().find((a) => a.id === actionId);
    if (!row) return "";
    const code = row.codes.find((c) => c != null);
    return code ? Input.keyLabel(code) : "";
  }
  function camBtnTitle() {
    const k = keyTip("camera");
    const grid = "hold or right-click for view grid";
    return k ? `${k}: cycle camera · ${grid}` : `Cycle camera · ${grid}`;
  }
  let refreshHudChromeTitles = () => {};

  function create(G) {
    Log.info("game", "CamModes.create");
    const $ = G.$;
    // Temporary lifetimes can end out of order (WATCH under XR). Only live
    // owners participate in restoration; none saves another owner's camera.
    const cameraOwners = new Map();
    let baseCamera = G.camMode;
    function pictureOwner() {
      let top = null;
      for (const entry of cameraOwners.values()) if (!top || entry.priority >= top.priority) top = entry;
      return top;
    }
    // A temporary pit view yields to an explicit choice. The short pit-entry shot
    // spends a CAM press on dismissal, while the opt-in lane view lets CAM cycle normally.
    function endShots() {
      let consumeCycle = false;
      for (const [key, entry] of cameraOwners) if (entry.transient) {
        cameraOwners.delete(key);
        consumeCycle ||= entry.consumeCycle;
      }
      return consumeCycle;
    }

    // A REAL RACE WATCH (js/race/real-replay.js): its TV director is one more
    // "camera" — AUTO — in the picker and the C / CAM cycle. Never a CAM_MODES
    // entry: that list is the driving camera registry and GameCams.vantage's
    // mode ids, and AUTO is neither.
    function watchReplay() {
      const r = typeof RealRace !== "undefined" && RealRace.replay ? RealRace.replay() : null;
      return r && r.isRunning && r.isRunning() && r.setAuto ? r : null;
    }
    function refreshCamBtn() {
      const b = $("btn-cam");
      const r = watchReplay();
      // The NAME starts with the visible word (WCAG 2.5.3 Label in Name): a
      // fixed "Camera" left a voice-control user saying "click CHASE" to a
      // button whose name had no CHASE in it.
      // https://www.w3.org/WAI/WCAG22/Understanding/label-in-name.html
      // In a WATCH with the director on the picture, the word is AUTO.
      if (b && r && r.autoOn()) {
        b.textContent = "AUTO · " + activeMode(G).label;
        b.setAttribute("aria-label", `AUTO camera, ${activeMode(G).label}`);
      } else if (b) { b.textContent = activeMode(G).label; b.setAttribute("aria-label", `${activeMode(G).label} camera`); }
      if (b) b.title = camBtnTitle();
      if (typeof Input !== "undefined" && typeof Input.refreshPauseBtnTitle === "function") Input.refreshPauseBtnTitle();
      // cockpit-cam hides the HUD readouts the wheel's LCD carries — only while
      // the chosen wheel HAS one (js/camera/cockpit-opts.js WHEEL), and only in
      // COCKPIT. HELMET looks at the same wheel but keeps the floating SPEED:
      // its GEAR pill (HELMET_TOUCH) covers the LCD's digits on a phone.
      // CLASSIC / NONE keep the chip. Helmet wears
      // the visor frame (css/hud.css), keyed on an attribute because the
      // cssClasses ratchet has no room for a class.
      const camId = activeId(G);
      document.body.classList.toggle("cockpit-cam", camId === "cockpit"
        && (typeof CockpitOpts === "undefined" || CockpitOpts.wheelHasScreen()));
      document.body.toggleAttribute("data-helmet-cam", camId === "helmet");
      // MOVE & SIZE swaps its cockpit / other layout on the SAME frame: waiting
      // for the HUD's 10 Hz tick (js/ui/hud.js) left one tick of chips at the
      // cockpit offsets over the touch buttons after leaving the cockpit.
      if (typeof HudLayout !== "undefined") HudLayout.setCam(activeId(G));
      // hud-bcam / hud-prof-* and --hud-top-h live in that same tick. A player
      // (or __apex.camera) cut must not wait for rAF either — software GL can
      // block the thread longer than layout probes budget.
      if ((G.state === "race" || G.state === "count") && typeof G.refreshHud === "function") {
        G.refreshHud(true);
      }
    }
    function setCamMode(m, opts) {
      const n = CAM_MODES.length;
      // NaN / Infinity from a bad store, __apex.camera, or XR hand-off must not
      // land in G.camMode: CAM_MODES[NaN] is undefined and the next refresh /
      // vantage throw, and a NaN cut leaves the damper on a poisoned path.
      let idx = Number(m);
      if (!Number.isFinite(idx)) {
        idx = Number(G.camMode);
        if (!Number.isFinite(idx)) idx = 0;
      }
      idx = ((idx % n) + n) % n;
      const owner = opts && opts.owner;
      if (owner) {
        if (opts.release) {
          if (!cameraOwners.delete(owner)) return activeId(G);
        } else {
          if (!cameraOwners.size) {
            const base = Number(G.camMode);
            baseCamera = Number.isFinite(base) ? ((base % n) + n) % n : 0;
          }
          const entry = cameraOwners.get(owner);
          if (entry) entry.idx = idx;
          else cameraOwners.set(owner, { idx, priority: Number(opts.priority) || 0, transient: !!opts.transient, consumeCycle: opts.consumeCycle !== false });
        }
        const top = pictureOwner();
        idx = top ? top.idx : baseCamera;
      } else {
        // Explicit controls remain usable during a temporary view. A WATCH
        // selection belongs to that view and never replaces the driving base.
        // An explicit pick during a shot ends the shot and is the player's choice.
        endShots();
        const top = pictureOwner();
        if (top) top.idx = idx;
      }
      // -1 when the stored index was already poisoned: recovering must cut /
      // resetFollow, not compare equal to the freshly sanitised idx.
      const prevRaw = Number(G.camMode);
      const prev = Number.isFinite(prevRaw) ? ((prevRaw % n) + n) % n : -1;
      G.camMode = idx;
      // opts.persist === false: ephemeral override (WebXR cockpit) — do not
      // write apex26.camMode so EXIT VR restores the player's saved choice.
      const replay = typeof RealRace !== "undefined" && RealRace.replay ? RealRace.replay() : null;
      if (!owner && !(opts && opts.persist === false) && !(replay && replay.isRunning())) {
        const preset = [CAM_MODES[G.camMode]?.id, CAM_MODES[baseCamera]?.id].find(id => CHASE.includes(id));
        baseCamera = G.camMode;
        G.store.set("camMode", toSaved(G.camMode));
        if (preset) G.store.set("camChasePreset", preset);
      }
      if (G.camMode !== prev) {
        G.camCutT = activeMode(G).cut ?? 0.35;   // cut: 0 is an instant cut, not missing
        const from = (prev >= 0 && CAM_MODES[prev]) ? CAM_MODES[prev].id : "?";
        Log.info("game", `CamModes.setCamMode ${from} -> ${activeId(G)}`);
        // A cut: the new rig's eased follows and held bend sides start from its own target, not from wherever
        // that rig was last on air (extra-rigs, cam-feel, game-cams register this on the camera-mode scope).
        if (typeof Scopes !== "undefined") Scopes.exit("camera-mode", { why: "cut", mode: activeId(G) });
      }
      if (typeof GameAudio !== "undefined") GameAudio.setCameraMix(activeId(G));   // onboard / chase / TV mix
      refreshCamBtn();   // the CAM button label is the only mode indicator (no big announce)
      // The CAMERA TUNER edits whichever mode you are looking through, so every
      // mode change re-points its sliders. Reached through the global, not a
      // create() const: this also runs at boot, before any such const exists.
      CamTunerPanel.refresh();
      return activeId(G);
    }
    // The viewer picks a shot: in a WATCH that takes the picture from the director.
    function pickCam(m) {
      const id = setCamMode(m);
      const r = watchReplay();
      if (r) { r.takePicture(); refreshCamBtn(); }
      return id;
    }
    function toAuto() { const r = watchReplay(); if (r) { r.setAuto(true); refreshCamBtn(); } return "auto"; }
    // In a WATCH the cycle runs the shots and then AUTO (where it would wrap);
    // from AUTO the next press is the next shot, the viewer's.
    function chaseMode() {
      const current = activeId(G);
      const saved = CHASE.includes(current) ? current : G.store.get?.("camChasePreset", "chase");
      return CAM_MODES.findIndex(m => m.id === (CHASE.includes(saved) ? saved : "chase"));
    }
    function cycleCam() {
      // CAM / C during a shot dismisses it and is spent: back on the camera the player chose, nothing saved (#5585).
      if (endShots()) { const top = pictureOwner(); return setCamMode(top ? top.idx : baseCamera, { persist: false }); }
      const r = watchReplay();
      if (r && !r.autoOn() && G.camMode === CAM_MODES.length - 1) return toAuto();
      if (r) return pickCam(G.camMode + 1);
      const current = activeId(G);
      const at = DRIVE.indexOf(CHASE.includes(current) ? "chase" : current);
      const next = DRIVE[(at + 1) % DRIVE.length];
      return setCamMode(next === "chase" ? chaseMode() : CAM_MODES.findIndex(m => m.id === next));
    }

    const camUi = CamPicker.attach({ G, $, CAM_MODES, activeId, HOLD_MS, watchReplay, pickCam, toAuto, cycleCam, chaseMode, PICKER_GROUPS });
    refreshHudChromeTitles = refreshCamBtn;
    refreshCamBtn();
    if (G.store && typeof G.store.subscribe === "function") {
      G.store.subscribe((ch) => { if (!ch || ch.key === "keys" || ch.key === null) refreshCamBtn(); });
    }
    // A WHEEL change mid-race flips whether the HUD shows gear and speed.
    if (typeof CockpitOpts !== "undefined") CockpitOpts.onWheel(refreshCamBtn);
    // The SAVED camera's mix, at boot: setCamMode is the only other caller,
    // so a session that starts in the cockpit heard the chase mix until the
    // first camera change.
    if (typeof GameAudio !== "undefined") GameAudio.setCameraMix(activeId(G));
    // AUTO COMFORT on first touch/XR boot (js/camera/cam-comfort.js) — no-op
    // when the player already chose a preference.
    if (typeof CamComfort !== "undefined" && G.store) CamComfort.boot(G.store);

    return { refreshCamBtn, setCamMode, cycleCam, hideCamPicker: camUi.hide, showCamPicker: camUi.show };
  }

  return { CAM_MODES, activeMode, activeId, fromSaved, toSaved, DRIVE, CHASE, PICKER_GROUPS, create, keyTip,
    refreshHudChromeTitles: () => refreshHudChromeTitles() };
})();
