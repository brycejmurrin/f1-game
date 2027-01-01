"use strict";
/* PhotoStudio — FULL boot stub (#4978 row 5). Title home reads background() at eval;
 * game.js still calls PhotoStudio.create(G, …). The capture UI (PhotoStudioBody) is
 * LAZY_UI_PRESETS and loads when a photo action first needs it. */
const PhotoStudio = (function () {
  const ASPECTS = { scene: 0, wide: 16 / 9, square: 1, portrait: 4 / 5 };
  let /** @type {ReturnType<typeof PhotoStudioBody.create> | null} */ live = null;     // the newest façade's body instance
  let /** @type {(() => ReturnType<typeof PhotoStudioBody.create>) | null} */ newest = null;   // that façade's guarded creation
  let _load = null;
  const text = (v, max) => String(v || "").replace(/[\x00-\x1f\x7f]/g, " ").trim().slice(0, max || 80);
  function filename(label) { return "apex26-" + (text(label).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "photo") + ".png"; }
  function crop(width, height, aspect) {
    const w = Math.max(1, Math.round(width)), h = Math.max(1, Math.round(height)), r = ASPECTS[aspect] || w / h;
    const cw = Math.min(w, h * r), ch = Math.min(h, w / r);
    return { x: (w - cw) / 2, y: (h - ch) / 2, width: cw, height: ch };
  }
  function focalFov(mm, aspect) {
    // The 36 mm frame width gives a stable horizontal angle across aspect ratios.
    return 2 * Math.atan(18 / (mm * aspect));
  }
  function focalMm(fov, aspect) {
    return 18 / (Math.tan(fov / 2) * aspect);
  }
  const TRACK_PHOTO = "apex26.trackPhoto.";
  const KEYS = { landscape: "apex26.photoBackground", portrait: "apex26.photoBackgroundPortrait" };
  // The layout viewport, as js/ui/experience.js icb(): on iOS innerWidth/innerHeight can hold the old pair after a rotation.
  const orient = () => {
    try {
      const r = document.documentElement;
      return (r?.clientWidth > 0 && r.clientHeight > 0 ? r.clientHeight > r.clientWidth : window.innerHeight > window.innerWidth) ? "portrait" : "landscape";
    } catch (_) { return "landscape"; }
  };
  const readSlot = (slot) => { try { const v = localStorage.getItem(KEYS[slot]); return v && /^data:image\/(jpeg|png);base64,/.test(v) && v.length < 1.5e6 ? v : ""; } catch (_) { return ""; } };
  // 4:5 or taller goes to the portrait slot, a wide photo to landscape; unknown or square follows the device orientation.
  const slotFor = (aspect) => (aspect && aspect <= 0.8 ? "portrait" : aspect >= 1.25 ? "landscape" : orient());
  // No slot: the current orientation's image, else the other one. A named slot reads strictly.
  function background(slot) {
    if (KEYS[slot]) return readSlot(slot);
    const o = orient();
    return readSlot(o) || readSlot(o === "portrait" ? "landscape" : "portrait");
  }
  function setBackground(value, slot) {
    slot = KEYS[slot] ? slot : orient();
    if (value && (!/^data:image\/(jpeg|png);base64,/.test(value) || value.length >= 1.5e6)) return false;
    try {
      const S = GameStore.store;   // raw lane: setRoomy's quota sweep (#5023); a failed write leaves the other slot untouched
      if (!(value ? S.rawSet(KEYS[slot], value, true) : S.rawDel(KEYS[slot]))) return false;
      S.rawDel(FRAME_KEYS[slot]);   // the frame belongs to the image it framed: a new image starts centred at zoom 1
      window.dispatchEvent(new CustomEvent("apex26:photo-background", { detail: { available: !!value, slot } }));
      return true;
    } catch (_) { return false; }
  }
  // FRAME per slot (#10272): {x, y, zoom}. x and y are background-position fractions (0 = left/top edge, 1 = right/bottom),
  // so every x, y in [0, 1] keeps a zoom >= 1 image covering the screen; zoom is relative to `cover` (1 to 4).
  const FRAME_KEYS = { landscape: "apex26.photoBackgroundFrame", portrait: "apex26.photoBackgroundPortraitFrame" };
  const ZOOM_MAX = 4, DEFAULT_FRAME = Object.freeze({ x: 0.5, y: 0.5, zoom: 1 });
  // A read is strict: missing, malformed or out-of-range text is the default frame.
  function parseFrame(text) {
    const m = /^(-?[\d.]+),(-?[\d.]+),(-?[\d.]+)$/.exec(String(text || "")), v = m ? [+m[1], +m[2], +m[3]] : [];
    if (!m || !v.every(Number.isFinite) || v[0] < 0 || v[0] > 1 || v[1] < 0 || v[1] > 1 || v[2] < 1 || v[2] > ZOOM_MAX) return { ...DEFAULT_FRAME };
    return { x: v[0], y: v[1], zoom: v[2] };
  }
  // A gesture write clamps instead: a pan past the edge stops at it.
  function clampFrame(f) {
    const n = (k, d, hi) => M4.clamp(Number.isFinite(f && f[k]) ? f[k] : d, d === 1 ? 1 : 0, hi);
    return { x: n("x", 0.5, 1), y: n("y", 0.5, 1), zoom: n("zoom", 1, ZOOM_MAX) };
  }
  const isDefaultFrame = (f) => Math.abs(f.x - 0.5) < 5e-5 && Math.abs(f.y - 0.5) < 5e-5 && Math.abs(f.zoom - 1) < 5e-5;
  const pct = (v) => +(v * 100).toFixed(2) + "%";
  // The CSS for frame `f` on a cw x ch box showing an image of aspect `ar` (w / h). The default frame is today's
  // `cover` / `center` exactly; a zoom past 1 scales the covering axis, so it needs both aspects (else `cover`).
  function frameCss(f, cw, ch, ar) {
    f = clampFrame(f);
    if (isDefaultFrame(f)) return { size: "cover", pos: "center" };
    const pos = pct(f.x) + " " + pct(f.y);
    if (f.zoom - 1 < 5e-5 || !(ar > 0 && cw > 0 && ch > 0)) return { size: "cover", pos };
    return { size: cw / ch >= ar ? pct(f.zoom) + " auto" : "auto " + pct(f.zoom), pos };
  }
  // The slot whose image the current orientation shows (its own, else the fallback), "" with none.
  function shownSlot() { const o = orient(), other = o === "portrait" ? "landscape" : "portrait"; return readSlot(o) ? o : readSlot(other) ? other : ""; }
  function frame(slot) {
    slot = KEYS[slot] ? slot : shownSlot() || orient();
    try { return parseFrame(localStorage.getItem(FRAME_KEYS[slot])); } catch (_) { return { ...DEFAULT_FRAME }; }
  }
  function setFrame(f, slot) {
    if (!KEYS[slot]) return false;
    f = clampFrame(f);
    try {
      const S = GameStore.store;
      if (!(isDefaultFrame(f) ? S.rawDel(FRAME_KEYS[slot]) : S.rawSet(FRAME_KEYS[slot], f.x.toFixed(4) + "," + f.y.toFixed(4) + "," + f.zoom.toFixed(4)))) return false;
      window.dispatchEvent(new CustomEvent("apex26:photo-background", { detail: { available: !!readSlot(slot), slot, frame: true } }));
      return true;
    } catch (_) { return false; }
  }
  // Image aspect (w / h) for a data URL: 0 until decoded, then every `ready` asked meanwhile runs once; later reads are cached.
  const aspects = new Map(), waiting = new Map();
  function imageAspect(src, ready) {
    // Different crops can encode to the same length and end in identical JPEG padding.
    const key = src;
    if (!key) return 0;
    if (aspects.has(key)) return aspects.get(key);
    if (waiting.has(key)) { if (ready) waiting.get(key).add(ready); return 0; }
    const img = new Image(), calls = new Set(ready ? [ready] : []);
    waiting.set(key, calls);
    const keep = (v) => {   // both outcomes share the cap
      waiting.delete(key);
      if (aspects.size > 4) aspects.delete(aspects.keys().next().value);
      aspects.set(key, v);
    };
    img.onload = () => { keep(img.naturalWidth / img.naturalHeight || 0); for (const fn of calls) fn(); };
    img.onerror = () => keep(0);   // cache a failed decode: no retry per gesture
    img.src = src;
    return 0;
  }
  // ADJUST BACKGROUND (js/ui/photo-frame-editor.js, lazy). `opener` gets focus back when it closes.
  // Taps during one download share it and the newest tap's opts win; a false, missing or rejected load frees the next tap to retry (#14106).
  // opts.wanted (optional): is the asking screen still open? A download that outlives it opens nothing and answers null (#14306).
  const hasEditor = () => typeof PhotoFrameEditor !== "undefined";
  let _editor = null, _adjust = null;
  function adjust(opts) {
    _adjust = { opener: document.activeElement, ...opts };
    _editor ||= (hasEditor() ? Promise.resolve(true) : Promise.resolve().then(() => ScriptLoader.create().load(["js/ui/photo-frame-editor.js"], [], { strict: true, ready: hasEditor })))
      .catch((e) => { logWarn("background editor did not load: " + (e && e.message || e)); })
      .then(() => { if (!hasEditor()) { _editor = null; logWarn("background editor unavailable; the next tap retries"); } });
    return _editor.then(() => hasEditor() && (_adjust.wanted?.() === false ? null : PhotoFrameEditor.open(_adjust)));
  }
  const shareCancelled = (e) => typeof NativeDownload !== "undefined" && !!NativeDownload.isCancelled && NativeDownload.isCancelled(e);
  const logWarn = (msg) => { if (typeof Log !== "undefined") Log.warn("ui", msg); };
  // typeof on a const still in TDZ throws while photo-studio-ui.js evaluates (#7923 m6).
  function bodyRef() {
    try { return typeof PhotoStudioBody !== "undefined" ? PhotoStudioBody : null; } catch (_) { return null; }
  }
  const sampling = () => bodyRef()?.sampling;

  // PhotoStudioBody reads PhotoLibrary at call time, so the two may evaluate in either order (#8294).
  const BODY = ["js/ui/photo-library.js", "js/ui/photo-studio-ui.js"];
  function ensureBody() {
    if (bodyRef()) return Promise.resolve(true);
    if (_load) return _load;
    if (typeof ScriptLoader === "undefined") return Promise.resolve(false);
    _load = ScriptLoader.create().load(BODY, [BODY], { strict: true }).then(() => {
      if (!bodyRef()) { _load = null; logWarn("photo studio body did not load"); return false; }
      if (newest) newest();
      return true;
    }).catch((e) => {
      _load = null;
      logWarn("photo studio body did not load: " + (e && e.message || e));
      return false;
    });
    return _load;
  }

  function create(G, deps) {
    deps = deps || {};
    // Photo looks belong to the free-camera visit, not to the lighting profile.
    // Writes stay live-only; the observer restores the exact pre-visit values
    // whenever FreeCam hides its panel, including Escape and teardown.
    if (typeof PhotoKit !== "undefined" && typeof LightTune !== "undefined" && LightTune.LT) {
      const freeRows = G.$("fc-rows"), freeRoot = G.$("freecam");
      if (freeRows && freeRoot && !G.$("fc-looks")) {
        const lookSession = PhotoKit.createLookSession((id) => LightTune.LT[id], (id, value) => deps.ltStore?.setLook(id, value));
        const lookControls = PhotoKit.mountLookControls(freeRows, lookSession, document);
        if (lookControls && typeof MutationObserver !== "undefined") {
          new MutationObserver(() => {
            if (!freeRoot.hidden) return;
            if (lookSession.end()) {
              deps.ltStore?.clearLook();
              for (const button of lookControls.children) Dom.paintPressed(button, false);
            }
          }).observe(freeRoot, { attributes: true, attributeFilter: ["hidden"] });
        }
      }
    }
    let /** @type {ReturnType<typeof PhotoStudioBody.create> | null} */ mine = null;
    /** Guarded creation: bare `G` so check-gctx's scanRealFactories finds PhotoStudioBody. */
    const body = () => {
      if (mine || !bodyRef()) return mine;
      mine = PhotoStudioBody.create(G, deps);
      if (newest === body) live = mine;
      return mine;
    };
    newest = body; live = null;
    body();
    const wait = (name) => (...args) => {
      const r = body();
      if (typeof r?.[name] === "function") return r[name](...args);
      return ensureBody().then(ok => ok ? body()?.[name]?.(...args) ?? null : null);
    };
    return {
      loaded: () => !!bodyRef(), ensureLoaded: ensureBody,
      open: wait("open"), close: (...args) => mine && mine.close(...args), capture: wait("capture"),
      state: () => body()?.state?.() ?? { open: false, generation: 0, source: null, subject: false, aspect: "scene", grid: false, postcard: false, busy: false, captured: false, width: 0, height: 0, background: !!background() },
      contactSheet: wait("contactSheet"), album: wait("album"),
      background, setBackground, slotFor, exportPhoto: wait("exportPhoto"), savePhoto: wait("savePhoto"),
      hasCar: () => !!mine && mine.hasCar(),
    };
  }

  // The public album operations can be called before a studio visit.
  function request(name, kind, ...args) {
    if (live?.[name]) return live[name](...args);
    return ensureBody().then(() => {
      const api = newest?.();
      if (!api?.[name]) throw new Error("Photo " + kind + " unavailable");
      return api[name](...args);
    });
  }
  // No eager ensureBody(): bare specs load this stub without Log/ScriptLoader (#4978).
  return Object.freeze({
    TRACK_PHOTO,
    create, text, shareCancelled, background, setBackground, slotFor, orient, crop, filename, focalFov, focalMm,
    DEFAULT_FRAME, ZOOM_MAX, parseFrame, clampFrame, frameCss, frame, setFrame, shownSlot, imageAspect, adjust,
    lens: () => live?.lens(),
    album: () => request("album", "library"), albumImage: (id) => request("albumImage", "library", id),
    contactSheet: (...args) => request("contactSheet", "capture", ...args),
    state: () => live?.state?.() || { open: false },
    ensureLoaded: ensureBody, loaded: () => !!bodyRef(), sampling,
  });
})();
Object.freeze(PhotoStudio);
