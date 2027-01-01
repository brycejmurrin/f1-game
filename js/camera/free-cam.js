"use strict";
/* Apex 26 — the FREE CAMERA pause-menu panel (#freecam): photo mode's fly-cam (js/camera/photo-cam.js) as a first-class tool, with a speed dial, roll, FOV, snaps to the car and to each corner, a RACE/FLYBY lens, and COPY as an __apex.view() line or as a flyby pose (FlybySeq.shotFromView). */
const FreeCam = (function () {

//
// Everything in this block is data in, data out — no DOM, no G. It is the half
// tests/unit/free-cam.test.mjs holds without booting the game.

const SPD_MIN = 5, SPD_MAX = 200, SPD_DEF = 34;   // m/s; 34 is photo mode's walk
const BOOST = 95 / 34;                             // Shift, photo mode's ratio
const ROLL_MAX = 45;                               // degrees either way
const ROLL_RATE = 40;                              // deg/s while Q/E is held
const WHEEL_STEP = 1.15;                           // one wheel notch of speed
const SLIDER_MAX = 1000;

const clamp = M4.clamp, num = M4.isNum;

/** The SPEED slider is logarithmic: 0 -> 5 m/s, 1000 -> 200 m/s. A linear
 *  5-200 slider spends its first centimetre on everything that frames a car. */
function speedFromSlider(v) {
  const t = clamp(num(+v) ? +v : 0, 0, SLIDER_MAX) / SLIDER_MAX;
  return SPD_MIN * Math.pow(SPD_MAX / SPD_MIN, t);
}
function sliderFromSpeed(s) {
  const c = clampSpeed(s);
  return Math.round(SLIDER_MAX * Math.log(c / SPD_MIN) / Math.log(SPD_MAX / SPD_MIN));
}
function clampSpeed(s) { return clamp(num(+s) ? +s : SPD_DEF, SPD_MIN, SPD_MAX); }
/** One wheel event: up (deltaY < 0) is faster. */
function wheelSpeed(s, deltaY) {
  if (!deltaY) return clampSpeed(s);
  return clampSpeed(clampSpeed(s) * (deltaY < 0 ? WHEEL_STEP : 1 / WHEEL_STEP));
}
/** Roll in DEGREES, clamped to ±ROLL_MAX; anything unparseable is level. */
function clampRoll(deg) { return clamp(num(+deg) ? +deg : 0, -ROLL_MAX, ROLL_MAX); }
function clampFov(f) { return clamp(num(+f) ? +f : 60, CamTune.FOV_MIN, CamTune.FOV_MAX); }

const r2 = (n) => Math.round(n * 100) / 100;
const v3 = (a) => "[" + r2(a[0]) + "," + r2(a[1]) + "," + r2(a[2]) + "]";
/** The line COPY VIEW puts on the clipboard: pasted into a console on the same
 *  circuit, it frames exactly this picture through the documented dev hook. */
function viewSnippet(eye, target, fov) {
  return "__apex.view({eye:" + v3(eye) + ",target:" + v3(target) + ",fov:" + r2(fov) + "})";
}

/** Photo mode's look convention (js/camera/photo-cam.js updatePhotoCam):
 *  fwd = [sin(yaw)cos(pitch), sin(pitch), -cos(yaw)cos(pitch)]. */
function aim(eye, target) {
  let dx = target[0] - eye[0], dy = target[1] - eye[1], dz = target[2] - eye[2];
  const l = Math.hypot(dx, dy, dz) || 1; dx /= l; dy /= l; dz /= l;
  return { yaw: Math.atan2(dx, -dz), pitch: clamp(Math.asin(clamp(dy, -1, 1)), -1.45, 1.45) };
}

// POV (Photo Studio HELMET / COCKPIT): cam.onboard asks render() to solve the race rig's own eye
// for that mode each frame and draw the cockpit rig (js/game.js). Any fly or look input since the
// seat was taken leaves it, continuing from the driver's eye. `at` is [x, y, z, yaw, pitch].
const POV_MODES = Object.freeze(["helmet", "cockpit"]);
const ONBOARD_NEAR = 0.3;   // m: the race rig's HOOD near plane (game.js _nearM; cockpit/helmet is now 0.09) — the fascia sits 0.46 m out
const povMode = (v) => (POV_MODES.includes(v) ? v : null);
function povMoved(at, pc) {
  if (!at) return true;
  // A tap to set depth focus may jitter a pixel or two of look (0.0032 rad/px): ~5 px of drag leaves.
  return Math.abs(pc.pos[0] - at[0]) + Math.abs(pc.pos[1] - at[1]) + Math.abs(pc.pos[2] - at[2]) > 0.05
    || Math.abs(pc.yaw - at[3]) > 0.015 || Math.abs(pc.pitch - at[4]) > 0.015;
}
/** Leave the seat: the fly-cam continues from the driver's eye plus the input that moved it. */
function povExit(at, pc, eye, tgt) {
  const a = aim(eye, tgt);
  for (let i = 0; i < 3; i++) pc.pos[i] = eye[i] + pc.pos[i] - at[i];
  pc.yaw = a.yaw + pc.yaw - at[3]; pc.pitch = clamp(a.pitch + pc.pitch - at[4], -1.45, 1.45);
  const cp = Math.cos(pc.pitch);
  return { eye: pc.pos.slice(), target: [pc.pos[0] + Math.sin(pc.yaw) * cp * 100, pc.pos[1] + Math.sin(pc.pitch) * 100, pc.pos[2] - Math.cos(pc.yaw) * cp * 100] };
}

const CAR_BACK = 9, CAR_UP = 3.2, CAR_AHEAD = 14, CAR_LOOK_UP = 1;
/** A chase-style framing of a car at world (px, pz), heading `head`
 *  (c.head = atan2(t.x, t.z), so forward is [sin head, cos head]), road at y. */
function carPose(car, y) {
  const fx = Math.sin(car.head || 0), fz = Math.cos(car.head || 0);
  return {
    eye: [car.px - fx * CAR_BACK, y + CAR_UP, car.pz - fz * CAR_BACK],
    target: [car.px + fx * CAR_AHEAD, y + CAR_LOOK_UP, car.pz + fz * CAR_AHEAD],
  };
}

const CN_OUT = 30, CN_BACK = 18, CN_UP = 9;
/** Corner n (1-based, wrapped into the circuit's own count) seen from its
 *  OUTSIDE, a little before the apex, looking at the apex. Reads the same
 *  corner list the flyby sequencer and the picker's map use. */
function cornerPose(track, n) {
  FlybySeq.cornerS(track, 1);                     // fills track._fbCorners
  const count = (track._fbCorners || []).length;
  if (!count) return null;
  const k = ((((n | 0) - 1) % count) + count) % count + 1;
  // Through the FLYBY PLANNER, as a held one-frame shot: the same fence cap,
  // step-in, tree and building clearance the loading screen's corner shots
  // get. A raw point 30 m out landed inside Monza's pine canopy.
  // The plan is a pure function of the built track, but solving it costs up to
  // ~650 ms on a busy circuit, so each corner is solved once and memoised on the
  // track object (a rebuilt track is a new object and re-plans). Callers get a copy.
  const memo = track._fcCorner || (track._fcCorner = {});
  let hit = memo[k];
  if (!hit) {
    const eye = { at: "corner", n: k, off: -CN_BACK, x: CN_OUT, y: CN_UP }, look = { at: "corner", n: k, off: 0, x: 0, y: 1 };
    const v = FlybySeq.solve(track, 0, [{ id: "snap", dur: 1, ease: "linear", eye: [eye, eye], look: [look, look], fov: [50, 50] }]);
    hit = memo[k] = { n: k, count, eye: v.eye.slice(), target: v.tgt.slice() };
    FlybySeq.reset();   // a borrowed solve must not leave the next loading-screen flyby thinking its first frame is not a cut
  }
  return { n: hit.n, count: hit.count, eye: hit.eye.slice(), target: hit.target.slice() };
}

/** A pose from FlybySeq.poseFromWorld as a short human line. */
function anchorText(pose) {
  if (!pose) return "—";
  const sg = (v) => (v >= 0 ? "+" : "") + r2(v || 0);
  switch (pose.at) {
    case "corner": return "T" + pose.n + " " + sg(pose.off) + " m, " + sg(pose.x) + " m out";
    case "start": return "start " + sg(pose.off) + " m";
    case "landmark": return "landmark #" + (pose.rank + 1);
    case "centre": return "whole circuit";
    default: return String(pose.at);
  }
}

let live = null;   // the one created instance, for __apex.freeCam (js/agent/apex.js)

/** photo = { photoState, enter, exit, publish, releaseKeys } from js/camera/photo-cam.js,
 *  which creates this from inside its own create() — the free camera IS photo
 *  mode with a different panel, not a second fly-cam. */
function create(G, photo) {
Log.info("game", "FreeCam.create");
const { $ } = G, { photoState } = photo, photoCam = photoState.cam;
// back / actions: set only when a tool opened this as its SUB-MODE (the flyby
// editor's FREE CAMERA button, enterFrom below). DONE then returns to that tool
// rather than to the pause menu, and the tool's pose actions show in #fc-shot.
const st = { open: false, speed: SPD_DEF, roll: 0, lens: "race", corner: 0, anchor: "—", poseErr: null, statusT: 0,
  back: null, actions: null, overlays: true, grid: "off", dofFocus: 0.4, dofBlur: 0, depthOn: false, dofReal: false, pov: null, povAt: null };
const rk = { q: false, e: false };
// Composition grid + soft DoF overlays (js/camera/photo-kit.js) — viewport, not panel.
const kitOverlays = (typeof PhotoKit !== "undefined" && typeof document !== "undefined")
  ? PhotoKit.mountOverlays(document.body, document) : { grid: null, dof: null };

// ---- DOM (built here: index.html holds only the layer, its door and the
// pause-menu button — the shell's node budget is spent) ----
const root = $("freecam");
// E: every element built below, by id — held here rather than looked up again,
// so the panel adds no id read tools/check/shell-ids.mjs cannot resolve.
const E = {};
const mk = (tag, props, kids) => {
  const el = document.createElement(tag);
  if (props && props.id) E[props.id] = el;
  if (props) for (const k in props) {
    if (k === "attrs") { for (const a in props.attrs) el.setAttribute(a, props.attrs[a]); } else el[k] = props[k];
  }
  if (kids) for (const c of kids) el.appendChild(c);
  return el;
};
const slider = (id, label, min, max, step, valId) => mk("label", { className: "tune-row", id: id + "-row" }, [
  mk("span", { className: "tune-label" }, [mk("span", { textContent: label + " " }), mk("b", { id: valId })]),
  mk("input", { id, type: "range", min: String(min), max: String(max), step: String(step), attrs: { "aria-label": label } }),
]);
const btn = (id, text, title) => mk("button", { id, type: "button", textContent: text, title: title || "" });
let inner = null;
if (root) {
  inner = mk("div", { id: "freecam-inner", className: "sheet" }, [
    mk("div", { id: "fc-head" }, [mk("h2", { textContent: "FREE CAMERA" })]),
    mk("div", { id: "fc-status" }),
    mk("div", { id: "fc-rows", className: "pane" }, [
      mk("div", { id: "fc-shot", className: "balanced-row", hidden: true, attrs: { role: "group", "aria-label": "Use this view in the flyby" } }),
      slider("fc-speed", "SPEED", 0, SLIDER_MAX, 1, "fc-speed-val"),
      slider("fc-roll", "ROLL", -ROLL_MAX, ROLL_MAX, 1, "fc-roll-val"),
      slider("fc-fov", "FOV", CamTune.FOV_MIN, CamTune.FOV_MAX, 1, "fc-fov-val"),
      mk("div", { id: "fc-snaps", className: "balanced-row", attrs: { role: "group", "aria-label": "Snap the camera" } }, [
        btn("fc-snap-car", "SNAP TO CAR", "Put the camera behind your car"),
        btn("fc-corner-prev", "‹ CORNER", "Jump to the previous corner, seen from its outside"),
        btn("fc-corner-next", "CORNER ›", "Jump to the next corner, seen from its outside"),
      ]),
      mk("div", { id: "fc-lens", className: "balanced-row", attrs: { role: "group", "aria-label": "Lens" } }, [
        btn("fc-lens-race", "RACE LENS", "The race camera's far plane and fog"),
        btn("fc-lens-flyby", "FLYBY LENS", "The pre-race flyby's far plane, near plane and thinned fog"),
      ]),
      mk("div", { id: "fc-copies", className: "balanced-row", attrs: { role: "group", "aria-label": "Copy this view" } }, [
        btn("fc-copy-view", "COPY VIEW", "Copy an __apex.view({eye,target,fov}) line that frames this picture"),
        btn("fc-copy-pose", "COPY FLYBY POSE", "Copy this view as a held flyby shot, anchored to the nearest corner or landmark"),
      ]),
      mk("div", { id: "fc-kit", className: "balanced-row", attrs: { role: "group", "aria-label": "Photo kit" } }, [
        btn("fc-grid", "GRID: OFF", "Cycle composition grid: off, rule of thirds, golden ratio"),
        btn("fc-mark-save", "SAVE MARK", "Bookmark this camera pose for this circuit"),
        btn("fc-mark-load", "LOAD MARK", "Load the selected bookmark; defaults to the latest"),
        mk("input", { id: "fc-mark-name", maxLength: 40, placeholder: "Bookmark name", attrs: { "aria-label": "New bookmark name" } }),
        mk("select", { id: "fc-mark-picker", attrs: { "aria-label": "Saved camera bookmarks" } }),
        btn("fc-mark-delete", "DELETE MARK", "Delete the selected bookmark"),
        mk("span", { id: "fc-mark-warning", attrs: { "aria-live": "polite" } }),
      ]),
      slider("fc-dof-focus", "DoF FOCUS", 0, 100, 1, "fc-dof-focus-val"),
      slider("fc-dof-blur", "DoF BLUR", 0, 100, 1, "fc-dof-blur-val"),
      mk("p", { id: "fc-help", className: "adv-help", textContent: "WASD move · R/F up and down · Q/E roll · mouse wheel speed · drag or arrow keys look (arrows while focus is outside this panel) · Shift boost · GRID / SAVE MARK / DoF for photo kit" }),
      mk("p", { id: "fc-msg", attrs: { "aria-live": "polite" } }),
      mk("textarea", { id: "fc-out", readOnly: true, hidden: true, attrs: { "aria-label": "Copied camera text" } }),
    ]),
  ]);
  const close = $("fc-close");
  const foot = mk("div", { className: "sheet-foot balanced-row" }, close ? [close] : []);
  inner.appendChild(foot);
  root.appendChild(inner);
}

function paintSlider(id, v, txt) { const i = E[id]; if (i) { if (document.activeElement !== i) i.value = String(v); if (txt) i.setAttribute("aria-valuetext", txt); } const b = E[id + "-val"]; if (b) b.textContent = txt; }
function paintRoll() { paintSlider("fc-roll", Math.round(st.roll), Math.round(st.roll) + "°"); }
function paint() {
  const set = paintSlider;   // held Q/E repaints only paintRoll (#11402)
  set("fc-speed", sliderFromSpeed(st.speed), Math.round(st.speed) + " m/s");
  paintRoll();
  set("fc-fov", Math.round(photoCam.fov), Math.round(photoCam.fov) + "°");
  const pv = st.dofReal ? "%" : "% PREVIEW";   // GLX / WGX / Depth focus Off: the CSS overlay only (#6908)
  set("fc-dof-focus", Math.round(st.dofFocus * 100), Math.round(st.dofFocus * 100) + pv);
  set("fc-dof-blur", Math.round(st.dofBlur * 100), Math.round(st.dofBlur * 100) + pv);
  for (const [id, on] of [["fc-lens-race", st.lens === "race"], ["fc-lens-flyby", st.lens === "flyby"]]) {
    const b = E[id]; if (!b) continue;
    b.classList.toggle("on", on); Dom.paintPressed(b, on);
  }
  const gb = E["fc-grid"];
  if (gb) gb.textContent = "GRID: " + (st.grid === "off" ? "OFF" : st.grid === "thirds" ? "THIRDS" : "GOLDEN");
}
function paintStatus() {
  const s = E["fc-status"]; if (!s) return;
  const e = photoCam.pos;
  s.textContent = "(" + Math.round(e[0]) + ", " + Math.round(e[1]) + ", " + Math.round(e[2]) + ") · " + st.anchor +
    (st.poseErr ? " · pose err " + st.poseErr : "");
}
function refreshAnchor() {
  if (!G.track || typeof FlybySeq === "undefined" || !FlybySeq.poseFromWorld) return;
  try { st.anchor = anchorText(FlybySeq.poseFromWorld(G.track, photoCam.pos).pose); } catch (_) { st.anchor = "—"; }
}
function say(msg) { const m = E["fc-msg"]; if (m) m.textContent = msg; }
/** The opener's pose actions (SET SHOT START / END from the flyby editor): each
 *  hands the view, as a flyby pose, to the tool that opened this panel. */
function paintActions() {
  const box = E["fc-shot"]; if (!box) return;
  box.replaceChildren();
  const list = st.actions || [];
  for (const a of list) {
    const b = btn("", a.label, a.title);
    b.addEventListener("click", () => {
      tick();
      const r = flybyPose();
      say(r ? (a.run(r) || "Could not use this view.") : "No circuit to anchor a pose to.");
    });
    box.appendChild(b);
  }
  box.hidden = !list.length;
}

function setPov(mode) {
  st.pov = povMode(mode);
  st.povAt = st.pov ? [photoCam.pos[0], photoCam.pos[1], photoCam.pos[2], photoCam.yaw, photoCam.pitch] : null;
}
function place(eye, target, fov, preserveInput = false) {
  for (let i = 0; i < 3; i++) if (!Number.isFinite(eye[i]) || !Number.isFinite(target[i])) return;   // a NaN pose never reaches photoCam (G333)
  setPov(null);
  photoCam.pos[0] = eye[0]; photoCam.pos[1] = eye[1]; photoCam.pos[2] = eye[2];
  const a = aim(eye, target); photoCam.yaw = a.yaw; photoCam.pitch = a.pitch;
  if (fov != null) setFov(fov);
  if (!preserveInput && photo && photo.releaseKeys) photo.releaseKeys();
  publish();
}
function publish() {
  // photo.publish integrates zero time and writes G.dbgCam, which decorate()
  // then finishes — so an API placement shows even on a frame nobody flew.
  if (photo && photo.publish) photo.publish(); else decorate(G.dbgCam, 0);
  refreshAnchor(); paintStatus(); paint();
}
function setFov(f) {
  photoCam.fov = clampFov(f);
  const pc = $("pc-fov"); if (pc) pc.value = String(Math.round(photoCam.fov));
}
function setLens(l) { st.lens = l === "flyby" ? "flyby" : "race"; }
function snapCar() {
  const c = G.player;
  if (!c || c.px == null || !G.track) return false;
  const smp = { p: [0, 0, 0], t: [0, 0, 0], r: [0, 0, 0] };
  Tracks.sample(G.track, c.s || 0, smp);
  const p = carPose(c, smp.p[1]);
  place(p.eye, p.target);
  say("Behind the car.");
  return true;
}
function snapCorner(n) {
  if (!G.track) return false;
  const p = cornerPose(G.track, n);
  if (!p) { say("This circuit has no measured corners."); return false; }
  st.corner = p.n;
  place(p.eye, p.target);
  say("Turn " + p.n + " of " + p.count + ".");
  return true;
}
const stepCorner = (d) => snapCorner((st.corner || (d > 0 ? 0 : 1)) + d);

/** Speed for this frame, m/s. */
function speed(boost) { return st.speed * (boost ? BOOST : 1); }
/** DoF sliders -> PhotoKit. With Depth focus On and TLX's photo focus available, cam.dof drives TLX's real
 *  depth of field (game.js po.photoDof -> tlx-post cinemaPost, #6908) and the CSS overlay stands down so the
 *  blur is not doubled. Otherwise no cam.dof is written (no DoF pass, #6445) and the overlay previews it. */
function applyKitDof(cam) {
  const g = G.gfx, real = st.depthOn && !!(g && g.photoFocusAvailable && g.photoFocusAvailable());
  PhotoKit.applyDof(real ? cam : null, st.dofFocus, st.dofBlur, real ? null : kitOverlays.dof);
  if (real) PhotoKit.hideOverlays(null, kitOverlays.dof);
  if (real !== st.dofReal) { st.dofReal = real; paint(); }
}
function decorate(cam, dt) {
  if (!st.open || !cam) return;
  if (st.pov && !povMoved(st.povAt, photoCam)) cam.onboard = st.pov;
  else if (st.pov) {
    const at = st.povAt; setPov(null);
    if (at && G.camEye && G.camTgt) Object.assign(cam, povExit(at, photoCam, G.camEye, G.camTgt));
  }
  const d = (rk.e ? 1 : 0) - (rk.q ? 1 : 0);
  if (d && dt > 0) { const was = Math.round(st.roll); st.roll = clampRoll(st.roll + d * ROLL_RATE * dt); if (Math.round(st.roll) !== was) paintRoll(); }
  cam.roll = st.roll * Math.PI / 180;
  // An onboard seat keeps the race rig's 0.3 m (hood) near under the flyby lens: FlybySeq.NEAR (0.9 m) slices the
  // wheel and fascia 0.46 m from the eye (G328). game.js reads dbgCam.near ahead of its cine near.
  cam.near = undefined;
  if (st.lens === "flyby" && typeof FlybySeq !== "undefined") {
    cam.cine = true; cam.far = FlybySeq.FAR; cam.fog = FlybySeq.FOG;
    if (cam.onboard) cam.near = ONBOARD_NEAR;
  }
  if (st.overlays && typeof PhotoKit !== "undefined") {
    applyKitDof(cam);
    PhotoKit.setGrid(kitOverlays.grid, st.grid);
  }
  st.statusT -= dt;
  if (st.statusT <= 0) { st.statusT = 0.25; refreshAnchor(); paintStatus(); }
}
/** Photo mode's key handler asks first. 1 = mine (consume), -1 = not the
 *  camera's (leave it to the focused control), 0 = photo mode's to handle. */
function key(code, down, focused) {
  if (!st.open) return 0;
  if (code === "KeyQ") { rk.q = down; return 1; }
  if (code === "KeyE") { rk.e = down; return 1; }
  // ARROW-KEY LOOK ONLY WITH FOCUS OUTSIDE THE PANEL: inside it the arrows
  // belong to the control that has focus (a slider, the button row).
  if (/^Arrow/.test(code) && inner && focused && inner.contains(focused)) return -1;
  return 0;
}
function releaseKeys() { rk.q = rk.e = false; }
function onWheel(e) {
  if (!st.open || e.ctrlKey || e.defaultPrevented || (inner && e.target && inner.contains(e.target))
    || (e.target && e.target.closest && e.target.closest("#ps-panel"))) return;
  st.speed = wheelSpeed(st.speed, e.deltaY); paint();
}

function setOverlaysVisible(on) {
  st.overlays = !!on;
  if (typeof PhotoKit === "undefined") return;
  if (!on || !st.open) PhotoKit.hideOverlays(kitOverlays.grid, kitOverlays.dof);
  else { st.depthOn = PhotoKit.depthFocusOn(); PhotoKit.setGrid(kitOverlays.grid, st.grid); applyKitDof(null); }
}

function isOpen() { return st.open; }
/** @param {number} [initialFov] Vertical degrees from the source view. */
function open(initialFov) {
  paintMarks();
  if (st.open) return true;
  if (!G.track || !root) return false;
  Log.info("game", "FreeCam.open");
  st.open = true; st.roll = 0; st.lens = "race"; st.poseErr = null; st.statusT = 0;
  releaseKeys();
  root.hidden = false;
  const out = E["fc-out"]; if (out) out.hidden = true;
  say("");
  document.body.classList.add("lt-open");   // same dock as the three tuners: race HUD and touch controls stand down
  if (typeof PhotoKit !== "undefined") {
    st.depthOn = PhotoKit.depthFocusOn();   // read on open, not per frame; Photo Studio's row may have changed it
    PhotoKit.setGrid(kitOverlays.grid, st.grid);
    applyKitDof(null);
  }
  const ps = $("pmsettings"); if (ps) ps.hidden = true;
  // Nested under DISPLAY -> ADVANCED VISUALS: hide that page too, or its own
  // .hidden survives underneath and reappears the moment pmsettings does.
  const dp = $("pm-panel-display"); if (dp) dp.hidden = true;
  if (photo && photo.enter) photo.enter(null, initialFov);
  if (typeof window !== "undefined" && window.addEventListener) {
    window.addEventListener("wheel", onWheel, { passive: true });
    window.addEventListener("blur", releaseKeys);
  }
  publish();
  return true;
}
/** Exit restores: the game camera (dbgCam cleared by photo mode's exit), a
 *  level horizon and the race lens for the next photo mode, and — when asked
 *  and still paused — the settings page the panel was opened from. */
function close(showPauseMenu, keepPhotoMode) {
  if (!st.open) return;
  Log.info("game", "FreeCam.close");
  const back = st.back;
  st.open = false; st.overlays = true; st.roll = 0; st.lens = "race"; st.back = null; st.actions = null; setPov(null);
  paintActions();
  releaseKeys();
  if (root) root.hidden = true;
  if (inner) inner.hidden = false;           // HIDE PANEL tucks this; do not carry it over
  document.body.classList.remove("lt-open");
  if (typeof PhotoKit !== "undefined") PhotoKit.hideOverlays(kitOverlays.grid, kitOverlays.dof);
  if (typeof window !== "undefined" && window.removeEventListener) {
    window.removeEventListener("wheel", onWheel, { passive: true });
    window.removeEventListener("blur", releaseKeys);
  }
  if (!keepPhotoMode && photoState.mode && photo && photo.exit) photo.exit();
  // Opened as a tool's sub-mode: DONE goes back to that tool, not the menu.
  if (showPauseMenu && back) { back(); return; }
  if (showPauseMenu && G.paused) {
    const ps = $("pmsettings"); if (ps) ps.hidden = false;
    const dp = $("pm-panel-display"); if (dp) dp.hidden = false;
    const b = $("pm-visual-tuners-sum"); if (b && b.focus) b.focus();
  }
}
/** Open as ANOTHER TOOL'S SUB-MODE. opts is __apex.freeCam's (eye/target/fov,
 *  lens, ...) plus back (DONE returns there) and actions ([{label, title, run}],
 *  run(flybyPose) -> message or falsy). */
function enterFrom(opts) {
  opts = opts || {};
  if (!cmd(opts, opts.initialFov)) return false;
  st.back = typeof opts.back === "function" ? opts.back : null;
  st.actions = Array.isArray(opts.actions) ? opts.actions : null;
  paintActions();
  return true;
}
/** Photo mode left by some other door (resume, quit, the lighting tuner). */
function onPhotoExit() { if (st.open) close(false); }

function copyOut(text, okMsg) {
  const ta = E["fc-out"];
  if (ta) { ta.value = text; ta.hidden = false; ta.focus(); if (ta.setSelectionRange) ta.setSelectionRange(0, text.length); }
  // preferSync: execCommand during the gesture (see ApexClipboard / flyby-panel).
  ApexClipboard.write(text, { preferSync: true }).then((ok) => {
    if (ok && ta && ta.blur) ta.blur();
    say(ok ? okMsg : "Select the text below and copy it.");
  });
  return text;
}
function cam() { return G.dbgCam || { eye: photoCam.pos, target: photoCam.pos, fov: photoCam.fov }; }
function copyView() { const c = cam(); return copyOut(viewSnippet(c.eye, c.target, c.fov), "Copied the __apex.view() line."); }
function flybyPose() {
  if (!G.track || typeof FlybySeq === "undefined" || !FlybySeq.shotFromView) return null;
  const c = cam();
  return FlybySeq.shotFromView(G.track, c.eye, c.target, c.fov);
}
function copyPose() {
  const r = flybyPose();
  if (!r) { say("No circuit to anchor a pose to."); return null; }
  st.poseErr = "eye " + r.err.eye + " m, look " + r.err.look + " m";
  paintStatus();
  copyOut(JSON.stringify(r.shot, null, 2), "Copied the flyby pose (round trip: " + st.poseErr + ").");
  return r;
}

function state() {
  const c = G.dbgCam;
  return {
    open: st.open, speed: r2(st.speed), roll: r2(st.roll), lens: st.lens, corner: st.corner,
    eye: c ? c.eye.map(r2) : null, target: c ? c.target.map(r2) : null, fov: c ? r2(c.fov) : null,
    anchor: st.anchor, poseErr: st.poseErr,
    grid: st.grid, dofFocus: r2(st.dofFocus), dofBlur: r2(st.dofBlur), pov: st.pov,
  };
}
/** @param {number} [initialFov] Internal seed used by the Photo Studio door. */
function cmd(opts, initialFov) {
  if (opts === undefined) return state();
  if (opts === false) { close(!!G.paused); return state(); }
  if (!open(initialFov)) return false;
  if (opts === true || typeof opts !== "object" || !opts) return state();
  if (opts.speed != null) st.speed = clampSpeed(opts.speed);
  if (opts.roll != null) st.roll = clampRoll(opts.roll);
  if (opts.lens != null) setLens(opts.lens);
  if (opts.snap === "car" && !snapCar()) return false;
  if (opts.snap === "corner" && !(opts.n != null ? snapCorner(opts.n) : stepCorner(1))) return false;
  if (opts.eye && opts.target) place(opts.eye, opts.target, opts.fov, opts.preserveInput === true);
  else if (opts.fov != null) setFov(opts.fov);
  if (opts.pov !== undefined) { if (!opts.preserveInput && photo && photo.releaseKeys) photo.releaseKeys(); setPov(opts.pov); }
  // The grid button and DOF sliders' paths, scripted (#12398 U2); setGrid normalises an unknown name to "off": ignore it.
  // kitOverlays.grid is mounted only when PhotoKit loaded; null/"" leave a DOF value as it is.
  if (opts.grid != null && kitOverlays.grid && PhotoKit.setGrid(null, opts.grid) === opts.grid) {
    st.grid = opts.grid; PhotoKit.setGrid(kitOverlays.grid, st.grid);
  }
  const dof = (v, cur) => v != null && v !== "" && num(+v) ? clamp(+v, 0, 1) : cur;
  st.dofFocus = dof(opts.dofFocus, st.dofFocus); st.dofBlur = dof(opts.dofBlur, st.dofBlur);
  if (opts.grid != null || opts.dofFocus != null || opts.dofBlur != null) paint();
  publish();
  return state();
}

const on = (el, ev, fn) => { if (el) el.addEventListener(ev, fn); };
const tick = () => { if (G.soundOn && typeof GameAudio !== "undefined") GameAudio.uiTick(); };
on($("fc-close"), "click", () => { tick(); close(true); });
on(E["fc-speed"], "input", (e) => { st.speed = speedFromSlider(e.target.value); paint(); });
on(E["fc-roll"], "input", (e) => { st.roll = clampRoll(e.target.value); paint(); publish(); });
on(E["fc-fov"], "input", (e) => { setFov(e.target.value); paint(); publish(); });
on($("pc-fov"), "input", () => paint());      // photo mode's own FOV slider, mirrored
on(E["fc-snap-car"], "click", () => { tick(); if (!snapCar()) say("No car on track to snap to."); });
on(E["fc-corner-prev"], "click", () => { tick(); stepCorner(-1); });
on(E["fc-corner-next"], "click", () => { tick(); stepCorner(1); });
on(E["fc-lens-race"], "click", () => { tick(); setLens("race"); publish(); });
on(E["fc-lens-flyby"], "click", () => { tick(); setLens("flyby"); publish(); });
on(E["fc-copy-view"], "click", copyView);
on(E["fc-copy-pose"], "click", copyPose);
on(E["fc-grid"], "click", () => {
  tick();
  if (typeof PhotoKit === "undefined") return;
  st.grid = PhotoKit.nextGrid(st.grid);
  PhotoKit.setGrid(kitOverlays.grid, st.grid);
  paint();
});
// Bookmarks are per circuit. The built track carries no id of its own: the circuit's is on its def.
const markKey = () => G.track && G.track.def && G.track.def.id || "track";
function paintMarks(selected) {
  const picker = E["fc-mark-picker"]; if (!picker || typeof PhotoKit === "undefined") return;
  const list = PhotoKit.marksFor(G.store, markKey());
  picker.replaceChildren();
  list.forEach((m, i) => picker.appendChild(mk("option", { value: String(i), textContent: m.name })));
  picker.value = String(selected == null ? list.length - 1 : Math.min(selected, list.length - 1));
  picker.disabled = !list.length; E["fc-mark-load"].disabled = !list.length; E["fc-mark-delete"].disabled = !list.length;
  E["fc-mark-warning"].textContent = list.length >= PhotoKit.MAX_MARKS ? "Next save replaces “" + list[0].name + "”." : "";
}
on(E["fc-mark-delete"], "click", () => {
  if (typeof PhotoKit === "undefined" || !G.track || !G.store) return;
  const index = +E["fc-mark-picker"].value;
  PhotoKit.deleteMark(G.store, markKey(), index); paintMarks(index); say("Bookmark deleted.");
});
on(E["fc-mark-save"], "click", () => {
  tick();
  if (typeof PhotoKit === "undefined" || !G.track || !G.store) { say("No circuit to bookmark."); return; }
  const c = cam();
  const list = PhotoKit.saveMark(G.store, markKey(), {
    eye: c.eye, target: c.target, fov: c.fov, roll: st.roll, name: E["fc-mark-name"].value,
  });
  paintMarks();
  say(list ? ("Saved mark " + list.length + " of " + PhotoKit.MAX_MARKS + ".") : "Could not save bookmark.");
});
on(E["fc-mark-load"], "click", () => {
  tick();
  if (typeof PhotoKit === "undefined" || !G.track || !G.store) { say("No bookmarks."); return; }
  const list = PhotoKit.marksFor(G.store, markKey());
  if (!list.length) { say("No bookmarks on this circuit."); return; }
  const m = list[+E["fc-mark-picker"].value] || list[list.length - 1];
  st.roll = clampRoll(m.roll || 0);
  place(m.eye, m.target, m.fov);
  say("Loaded “" + m.name + "”.");
});
on(E["fc-dof-focus"], "input", (e) => {
  st.dofFocus = clamp((+e.target.value || 0) / 100, 0, 1); paint(); publish();
});
on(E["fc-dof-blur"], "input", (e) => {
  st.dofBlur = clamp((+e.target.value || 0) / 100, 0, 1); paint(); publish();
});
paint();

const api = { open, close, isOpen, onPhotoExit, enterFrom, speed, decorate, key, releaseKeys, cmd, state,
  place, snapCar, snapCorner, copyView, copyPose, flybyPose, setOverlaysVisible, panel: () => inner };
live = api;
return api;
}

return Object.freeze({
  create,
  /** __apex.freeCam(opts) — see docs/DEBUG-HOOKS.md. */
  cmd: (opts) => (live ? live.cmd(opts) : false),
  /** The flyby editor's FREE CAMERA button — see enterFrom. */
  enterFrom: (opts) => (live ? live.enterFrom(opts) : false),
  close: (showPauseMenu, keepPhotoMode) => { if (live) live.close(showPauseMenu, keepPhotoMode); },
  panel: () => live ? live.panel() : null,
  speedFromSlider, sliderFromSpeed, clampSpeed, wheelSpeed, clampRoll, clampFov,
  viewSnippet, aim, carPose, cornerPose, anchorText, povMode, povMoved, povExit, POV_MODES,
  SPD_MIN, SPD_MAX, SPD_DEF, ROLL_MAX, BOOST,
});
})();
