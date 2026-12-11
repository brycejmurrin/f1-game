/* Apex 26 — photo-mode kit extras: composition grids, depth-of-field hint, and
 * per-circuit camera bookmarks (apex26.freecamMarks). Pure helpers + a thin DOM
 * binder FreeCam.create calls so free-cam.js stays the panel owner. DoF: TLX
 * renders the sliders as its photo depth of field (cam.dof, #6908) when Depth
 * focus is On; GLX / WGX, or Depth focus Off, keep the CSS soft-focus PREVIEW
 * overlay. Bookmarks are world eye/target/fov (+ optional roll). */
const PhotoKit = (function () {
  "use strict";

  const MARK_KEY = "freecamMarks";
  const GRID_IDS = ["off", "thirds", "golden"];
  const DOF_BLUR_MAX = 6;      // CSS px at full strength
  const MAX_MARKS = 12;        // per track
  const DEPTH_KEY = "apex26.photoDepthFocus";   // Photo Studio's Depth focus row: opt-in, default Off (#6445)

  const fin = M4.isNum;     // js/core/mat4.js — the shared finite-number test
  const clamp = M4.clamp;   // js/core/mat4.js — the shared one

  // Three finite coords or null: a NaN mark poisoned FreeCam.place (#4648).
  function vec3(v) {
    if (!v || v.length < 3) return null;
    const x = +v[0], y = +v[1], z = +v[2];
    return fin(x) && fin(y) && fin(z) ? [x, y, z] : null;
  }

  function loadAll(store) {
    if (!store || typeof store.get !== "function") return {};
    const raw = store.get(MARK_KEY, null);
    return raw && typeof raw === "object" ? raw : {};
  }

  // One predicate for a usable row: marksFor shows only these and save/delete
  // write back only these, so the picker's index IS the stored one (#10662).
  const goodMark = (m) => m && vec3(m.eye) && vec3(m.target);
  function cleanList(all, trackId) {
    return Array.isArray(all[trackId]) ? all[trackId].filter(goodMark) : [];
  }

  function marksFor(store, trackId) {
    return cleanList(loadAll(store), trackId);
  }

  /** Save a bookmark. Returns the new list for that track, or null on failure. */
  function saveMark(store, trackId, mark) {
    if (!store || !trackId || !mark) return null;
    const eye = vec3(mark.eye), target = vec3(mark.target);
    if (!eye || !target) return null;
    const all = loadAll(store);
    const list = cleanList(all, trackId);
    const entry = {
      name: String(mark.name || ("Mark " + (list.length + 1))).slice(0, 40),
      eye: eye,
      target: target,
      fov: clamp(fin(+mark.fov) ? +mark.fov : 60, CamTune.FOV_MIN, CamTune.FOV_MAX),
      roll: clamp(fin(+mark.roll) ? +mark.roll : 0, -45, 45),
      t: Date.now(),
    };
    list.push(entry);
    while (list.length > MAX_MARKS) list.shift();
    all[trackId] = list;
    store.set(MARK_KEY, all);
    return list;
  }

  function deleteMark(store, trackId, index) {
    if (!store || !trackId) return null;
    const all = loadAll(store);
    const list = cleanList(all, trackId);   // index is marksFor's
    if (!(index >= 0) || index >= list.length) return list;
    list.splice(index | 0, 1);
    all[trackId] = list;
    store.set(MARK_KEY, all);
    return list;
  }

  function nextGrid(cur) {
    const i = GRID_IDS.indexOf(cur);
    return GRID_IDS[((i < 0 ? 0 : i) + 1) % GRID_IDS.length];
  }

  /** Photo Studio's Depth focus preference. Off (the default) means no rendered DoF anywhere (#6445). */
  function depthFocusOn(ls) {
    try {
      const s = ls !== undefined ? ls : (typeof localStorage !== "undefined" ? localStorage : null);
      return !!s && s.getItem(DEPTH_KEY) === "1";
    } catch (_) { return false; }
  }

  /** Attach DoF fields onto a dbgCam and drive the CSS overlay variables. */
  function applyDof(cam, focus, blur, overlay) {
    const f = clamp(fin(+focus) ? +focus : 0.35, 0, 1);
    const b = clamp(fin(+blur) ? +blur : 0, 0, 1);
    if (cam) {   // pooled on the cam (#7678): the photo dbgCam is reused, and this runs every paused frame
      const d = cam._dofPool || (cam._dofPool = { focus: 0, blur: 0 });
      d.focus = f; d.blur = b; cam.dof = d;
    }
    if (overlay && overlay.style) {
      overlay.style.setProperty("--fc-dof-blur", (b * DOF_BLUR_MAX).toFixed(2) + "px");
      // Clear disc radius: larger focus = larger sharp centre.
      const clear = Math.round(18 + f * 42);
      const soft = Math.round(clear + 22 + b * 18);
      overlay.style.setProperty("--fc-dof-clear", clear + "%");
      overlay.style.setProperty("--fc-dof-soft", soft + "%");
      overlay.hidden = b < 0.02;
      overlay.setAttribute("aria-hidden", overlay.hidden ? "true" : "false");
    }
    return { focus: f, blur: b };
  }

  function setGrid(overlay, id) {
    const g = GRID_IDS.indexOf(id) >= 0 ? id : "off";
    if (overlay) {
      overlay.dataset.grid = g;
      overlay.hidden = g === "off";
      overlay.setAttribute("aria-hidden", overlay.hidden ? "true" : "false");
    }
    return g;
  }

  /**
   * Build the viewport overlays (grid + DoF) once. Returns { grid, dof } nodes
   * appended to `parent` (usually document.body). Id-styled — no new CSS class
   * tokens — so the cssClasses ratchet stays put.
   */
  function mountOverlays(parent, doc) {
    const d = doc || (typeof document !== "undefined" ? document : null);
    if (!d || !parent) return { grid: null, dof: null };
    let grid = d.getElementById("fc-comp-grid");
    if (!grid) {
      grid = d.createElement("div");
      grid.id = "fc-comp-grid";
      grid.hidden = true;
      grid.setAttribute("aria-hidden", "true");
      grid.dataset.grid = "off";
      parent.appendChild(grid);
    }
    let dof = d.getElementById("fc-dof");
    if (!dof) {
      dof = d.createElement("div");
      dof.id = "fc-dof";
      dof.hidden = true;
      dof.setAttribute("aria-hidden", "true");
      parent.appendChild(dof);
    }
    return { grid: grid, dof: dof };
  }

  function showOverlays(on, grid, dof) {
    if (!on) {
      if (grid) { grid.hidden = true; grid.setAttribute("aria-hidden", "true"); }
      if (dof) { dof.hidden = true; dof.setAttribute("aria-hidden", "true"); }
    }
  }

  return Object.freeze({
    MAX_MARKS,
    get LOOK_PRESETS() { return PhotoLooks.LOOK_PRESETS; },
    get LOOK_KEYS() { return PhotoLooks.LOOK_KEYS; },
    marksFor, saveMark, deleteMark, nextGrid,
    createLookSession(get, set) { return PhotoLooks.createLookSession(get, set); },
    mountLookControls(parent, session, doc) { return PhotoLooks.mountLookControls(parent, session, doc); },
    applyDof, depthFocusOn, setGrid, mountOverlays, showOverlays,
  });
})();
