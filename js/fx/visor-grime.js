/* Apex 26 — VisorGrime: helmet-visor dirt, spray hits and tear-offs (#13573).
 *
 * A 0..1 grime scalar rises over a stint: slowly solo, faster close behind a car (rubber and dust in the dry,
 * spray haze in the wet), plus discrete splats from gravel kick-up. It paints on its own 2D overlay canvas
 * (#fx-grime, a sibling of #fx-droplets built by Droplets.lookupFxCanvas) so GLX, TLX and WGX all get it with no
 * GPU pass: a capped set of cached fleck sprites plus a faint haze, repainted only when the visible level moves.
 * A tear-off (touch button on the visor edge in helmet view, the TEAR-OFF key, pad button or phone button, or AUTO)
 * peels the outer film in ~0.35 s with a soft rip and leaves the visor clean; TEAR_LAYERS films per stint.
 * Reduced motion: flecks are static and the peel is instant. XR is skipped (overlays are not in the eye buffers).
 * Render/overlay only: nothing here touches the simulation. Droplets.tick drives it once per rendered frame.
 */
const VisorGrime = (function () {
  "use strict";

  const TEAR_LAYERS = 3;
  const DT_MAX = 0.1;              // one capped step; a stint is many of them
  const SOLO_DRY = 1 / 3600;       // per second: ~0.33 over a 20-minute solo stint
  const FOLLOW_DRY = 3;            // x solo rate extra at full wake (rubber/dust)
  const SOLO_WET = 2 / 3600;       // a wet road lifts some mist even alone
  const SPRAY_WET = 14 / 3600;     // per second extra at full wake in the wet
  const WET_AT = 0.2;              // frame.rain at which the road throws spray
  const WAKE_FULL = 0.25;          // 1 - dirtyAirMul at which the follow factor saturates
  const SPLAT = 0.035;             // one gravel kick-up hit
  const GRAVEL_HZ = 2.5;           // kick-up hits per second off-track at speed
  const GRAVEL_MIN_V = 12;         // m/s of vStd speed (the caller passes vStd, never a raw PACE-scaled speed)
  const AUTO_AT = 0.6;             // AUTO tears past this level
  const PEEL_S = 0.35;
  const HINT_FRAMES = 15;          // how often the button re-reads the live input and its binding
  const PLACE_FRAMES = 30;         // place again once the helmet view's own HUD layout has settled
  const FLECKS_DESK = 48, FLECKS_PHONE = 30;
  const DPR_MAX_DESK = 1.5, DPR_MAX_PHONE = 1;   // as droplets.js: soft flecks need no 3x canvas
  const AUTO_KEY = "apex26.tearOffAuto";

  /** Follow factor 0..1 from the player's applied wake multiplier (1 = clean air). */
  function follow(dirtyMul) {
    if (!(dirtyMul < 1)) return 0;
    return Math.max(0, Math.min(1, (1 - dirtyMul) / WAKE_FULL));
  }
  /** Grime per second for a follow factor and wetness. */
  function rate(fol, wet) {
    const f = Math.max(0, Math.min(1, fol || 0));
    return wet ? SOLO_WET + SPRAY_WET * f : SOLO_DRY * (1 + FOLLOW_DRY * f);
  }

  /** The pure grime / tear-off state machine (no DOM). */
  function createModel(opts) {
    const o = opts || {};
    let grime = 0, layers = TEAR_LAYERS, auto = !!o.auto, peel = -1, peelFrom = 0, gravelAcc = 0, splats = 0;
    function reset() { grime = 0; layers = TEAR_LAYERS; peel = -1; peelFrom = 0; gravelAcc = 0; splats = 0; }
    function tearOff(reduced) {
      if (layers <= 0 || peel >= 0) return false;
      layers--; peelFrom = grime; grime = 0;
      peel = reduced ? -1 : 0;
      return true;
    }
    /** inp: { dirtyMul, rain, offTrack, vStd (the player's vStd speed, m/s), reduced }. Returns "tear" when AUTO fired this step. */
    function step(dt, inp) {
      if (!(dt > 0)) return null;
      if (dt > DT_MAX) dt = DT_MAX;
      const i = inp || {};
      if (peel >= 0) { peel += dt / PEEL_S; if (peel >= 1) peel = -1; }
      const wet = (i.rain || 0) >= WET_AT;
      grime += rate(follow(i.dirtyMul), wet) * dt;
      if (i.offTrack && !wet && (i.vStd || 0) > GRAVEL_MIN_V) {
        gravelAcc += GRAVEL_HZ * dt;
        while (gravelAcc >= 1) { gravelAcc -= 1; grime += SPLAT; splats++; }
      }
      if (grime > 1) grime = 1;
      if (auto && grime >= AUTO_AT && tearOff(i.reduced)) return "tear";
      return null;
    }
    function splat(n) { grime = Math.min(1, grime + SPLAT * (n || 1)); splats += n || 1; }
    return {
      step, tearOff, reset, splat,
      setAuto(on) { auto = !!on; }, auto: () => auto,
      stats: () => ({ grime, layers, auto, peel, peelFrom, splats }),
    };
  }

  /** Visible fleck count for a grime level: static under reduced motion is the same count (the layout never moves). */
  function fleckCount(grime, mobile) { return Math.round(Math.max(0, Math.min(1, grime)) * (mobile ? FLECKS_PHONE : FLECKS_DESK)); }
  /** Repaint key: the overlay repaints only when this changes (or a peel runs). 0 = a clean visor, nothing to paint. */
  function paintKey(grime, peel) { return peel >= 0 ? -1 - Math.round(peel * 30) : Math.round(grime * 64); }

  // ---- live instance (browser) ----
  let _auto = false;
  try { _auto = GameStore.store.raw(AUTO_KEY) === "1"; } catch { /* storage not booted */ }
  const model = createModel({ auto: _auto });
  let _cv = null, _ctx = null, _looked = false, _shown = false, _painted = false, _cssSize = null, _w = 0, _h = 0, _key = NaN, _mobile = null;
  let _btn = null, _placeIn = 0, _player = null, _lap = 0, _raceT = 0, _reduced = false, _live = false, _running = false, _hint = "", _hintIn = 0;
  const _fx = [], _fy = [], _fr = [], _fv = [];
  let _sprite = null;

  // Flecks sit mostly toward the lower visor where kick-up lands; a fixed seed keeps the layout static.
  (function seed() {
    let s = 0x2f6b9d;
    const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
    for (let i = 0; i < FLECKS_DESK; i++) {
      _fx.push(0.06 + rnd() * 0.88); _fy.push(0.25 + Math.pow(rnd(), 0.6) * 0.7);
      _fr.push(0.004 + rnd() * rnd() * 0.012); _fv.push((rnd() * 3) | 0);
    }
  })();

  function _mob() {
    if (_mobile === null) _mobile = typeof matchMedia === "function" && !!matchMedia("(pointer: coarse)").matches;
    return _mobile;
  }

  function _lookup() {
    if (_looked) return _cv;
    _looked = true;
    _cv = Droplets.lookupFxCanvas ? Droplets.lookupFxCanvas("fx-grime", { after: ["fx-droplets", "game"] }) : null;
    _ctx = _cv && _cv.getContext ? _cv.getContext("2d") : null;
    if (!_ctx) _cv = null;
    return _cv;
  }

  function _paintSprite() {
    if (typeof document === "undefined" || !document.createElement) return null;
    const s = document.createElement("canvas");
    s.width = 96; s.height = 32;
    const g = s.getContext && s.getContext("2d");
    if (!g || !g.createRadialGradient) return null;
    const tints = ["38,30,24", "70,58,44", "24,22,20"];   // rubber, dust, oil
    for (let v = 0; v < 3; v++) {
      const gr = g.createRadialGradient(v * 32 + 16, 16, 1, v * 32 + 16, 16, 15);
      gr.addColorStop(0, "rgba(" + tints[v] + ",0.85)");
      gr.addColorStop(0.55, "rgba(" + tints[v] + ",0.45)");
      gr.addColorStop(1, "rgba(" + tints[v] + ",0)");
      g.fillStyle = gr;
      g.beginPath(); g.ellipse(v * 32 + 16, 16, 15, 11 - v * 2, v * 0.9, 0, Math.PI * 2); g.fill();
    }
    return s;
  }

  function _resize() {
    if (typeof window === "undefined" || !_cv) return false;
    const dpr = Math.min(window.devicePixelRatio || 1, _mob() ? DPR_MAX_PHONE : DPR_MAX_DESK);
    if (!_cssSize) _cssSize = CanvasCssSize.create(document.documentElement, { settleFrames: 30 });
    const box = _cssSize.read();
    const w = Math.max(1, Math.round((box.width || window.innerWidth || 1) * dpr));
    const h = Math.max(1, Math.round((box.height || window.innerHeight || 1) * dpr));
    if (w === _w && h === _h) return false;
    _w = w; _h = h; _cv.width = w; _cv.height = h;
    return true;
  }

  function _layer(g, level, mobile) {
    if (level <= 0.001) return;
    const haze = g.createLinearGradient(0, 0, 0, _h);
    haze.addColorStop(0, "rgba(150,140,125,0)");
    haze.addColorStop(1, "rgba(150,140,125," + (0.16 * level).toFixed(3) + ")");
    g.fillStyle = haze; g.fillRect(0, 0, _w, _h);
    const n = fleckCount(level, mobile), m = Math.min(_w, _h);
    for (let i = 0; i < n; i++) {
      const r = _fr[i] * m * 2.2, x = _fx[i] * _w, y = _fy[i] * _h;
      if (_sprite) g.drawImage(_sprite, _fv[i] * 32, 0, 32, 32, x - r, y - r, r * 2, r * 2);
      else { g.fillStyle = "rgba(40,32,26,0.6)"; g.fillRect(x - r * 0.5, y - r * 0.5, r, r); }
    }
  }

  function _draw() {
    const g = _ctx, st = model.stats();
    g.clearRect(0, 0, _w, _h);
    const mobile = _mob();
    _layer(g, st.grime, mobile);
    if (st.peel >= 0 && !_reduced) {
      // The torn film slides off toward the strap side, curling and fading.
      const p = st.peel, e = p * p;
      g.save();
      g.globalAlpha = 1 - e;
      g.translate(_w * 1.15 * e, -_h * 0.25 * e);
      g.rotate(0.18 * e);
      _layer(g, st.peelFrom, mobile);
      g.fillStyle = "rgba(230,236,240," + (0.12 * (1 - p)).toFixed(3) + ")";   // the film's own sheen
      g.fillRect(0, 0, _w, _h);
      g.restore();
    }
  }

  /** The canvas is shown only with something to paint: a clear full-screen layer still costs a blend (#14454). */
  function _showCanvas(on) {
    if (on === _painted) return;
    _painted = on;
    if (_cv) _cv.hidden = !on;
    if (!on && _ctx && _w) _ctx.clearRect(0, 0, _w, _h);
    _key = NaN;
  }
  /** The helmet view is live: the TEAR button shows on a clean visor too. */
  function _show(on) {
    if (!on) _showCanvas(false);
    if (on === _shown) return;
    _shown = on;
    if (_btn) _btn.hidden = !on && !sampled();
    if (on) { _placeIn = PLACE_FRAMES; _place(); }
  }
  /** The saved layout, or a default spot clear of the map: DockLayout painted before this button existed. */
  function _place() { DockLayout.placeTear?.(); }

  function _sound() {
    if (!GameAudio.context) return;
    const ac = GameAudio.context(), bus = GameAudio.sfxBus && GameAudio.sfxBus();
    if (!ac || !bus || ac.state !== "running" || !ac.createBuffer) return;
    const len = Math.round(ac.sampleRate * 0.3), buf = ac.createBuffer(1, len, ac.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = ac.createBufferSource(), bp = ac.createBiquadFilter(), gain = ac.createGain(), t = ac.currentTime;
    src.buffer = buf; bp.type = "bandpass"; bp.Q.value = 1.4;
    bp.frequency.setValueAtTime(1800, t); bp.frequency.exponentialRampToValueAtTime(6500, t + 0.28);
    gain.gain.setValueAtTime(0.0001, t); gain.gain.exponentialRampToValueAtTime(0.22, t + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
    src.connect(bp); bp.connect(gain); gain.connect(bus);
    src.start(t); src.stop(t + 0.31);
  }

  /** The control that tears on the live input: the bound key or pad button, "" on touch, a phone or an unbound row. */
  function _control() {
    const src = Input.activeInputSource();
    const line = (s) => s.replace(/ /g, "\u00a0");   // a control's name stays on one line
    if (src === "keyboard") return line(CamModes.keyTip("tearOff"));
    if (src !== "controller") return "";
    const b = Input.padBindings().find((a) => a.id === "tearOff").codes.find((c) => c != null);
    return b == null ? "" : line(Input.padLabel(b));
  }
  function _label() {
    if (!_btn) return;
    const st = model.stats();
    _hint = _control();
    _btn.setAttribute("data-hint", _hint);
    _btn.textContent = "TEAR " + st.layers + (st.auto ? " · AUTO" : "") + (_hint ? " · " + _hint : "");
    _btn.disabled = st.layers <= 0;
    _btn.setAttribute("aria-label", "Tear-off: " + st.layers + " left" + (st.auto ? ", auto on" : "") + (_hint ? ", " + _hint : "") + ". Hold to toggle auto.");
  }

  /** The layout editors own the button while they are open: no film, no AUTO. */
  const sampled = () => !!document.body?.hasAttribute?.("data-dock-edit");   // the touch editor also keeps it visible
  const editing = () => sampled() || !!document.body?.hasAttribute?.("data-hud-arrange");

  /** Tear the outer film. Returns false with none left, mid-peel, or off the helmet view. */
  function tearOff() {
    if (!_live || !_running || editing() || !model.tearOff(_reduced)) return false;   // paused (dt 0): no film is spent unseen
    _sound(); _key = NaN; _label();
    Log.info("race", "VisorGrime: tear-off, " + model.stats().layers + " left");
    return true;
  }
  function setAuto(on) {
    model.setAuto(on);
    try { GameStore.store.rawSet(AUTO_KEY, on ? "1" : "0"); } catch { /* storage not booted */ }
    _label();
  }

  // Touch: a tap tears, a 600 ms hold toggles AUTO. Built on first helmet-view frame (dynamic DOM).
  function _ensureButton() {
    if (_btn || typeof document === "undefined" || !document.createElement || !document.body) return;
    _btn = document.getElementById?.("tear-off-btn") || null;   // the layout editor's stand-in, when it opened first
    if (!_btn) {
      _btn = document.createElement("button");
      _btn.id = "tear-off-btn"; _btn.type = "button";
      document.body.appendChild(_btn);
    }
    _btn.hidden = !_shown && !sampled();
    let downAt = 0, held = null, finger = null;
    // Another finger's lift is not this press ending. Sliding off the button ends it: no film, no AUTO.
    const drop = (e) => { if (!held || e.pointerId !== finger) return false; clearTimeout(held); held = null; return true; };
    _btn.addEventListener("pointerdown", (e) => {
      e.stopPropagation();
      if (editing() || held) return;
      finger = e.pointerId; downAt = Date.now();
      try { _btn.releasePointerCapture?.(finger); } catch { /* not captured */ }   // touch captures itself, and then never leaves
      held = setTimeout(() => { held = null; if (!editing()) setAuto(!model.auto()); }, 600);
    });
    _btn.addEventListener("pointerup", (e) => {
      e.stopPropagation();
      if (drop(e) && Date.now() - downAt < 600) tearOff();
    });
    for (const t of ["pointercancel", "pointerleave"]) _btn.addEventListener(t, drop);
    _btn.addEventListener("click", (e) => { if (e.detail === 0) tearOff(); });   // Enter or Space on the focused button
    _btn.addEventListener("mousedown", (e) => e.preventDefault());   // a press takes no focus: Space stays BOOST
    _label();
  }

  /** Once per rendered frame from Droplets.tick. on: helmet view, racing, not photo mode. vs: the player's vStd speed.
   *  dt 0 = paused. G: the bound game context. */
  function tick(dt, on, rain, vs, reduced, G = VisorOptics.ctx()) {
    _reduced = !!reduced; _running = dt > 0;
    const pressed = Input.consumeTearOff();   // read every frame: a press off the helmet view or paused is dropped, not kept
    const p = G && G.player;
    if (p && (p !== _player || (p.lap | 0) < _lap || (G && G.raceT < _raceT))) { model.reset(); _label(); }   // a new session or a restart
    _player = p || _player; _lap = p ? p.lap | 0 : _lap;
    if (G && Number.isFinite(G.raceT)) _raceT = G.raceT;
    const xr = typeof XrSession !== "undefined" && XrSession.isPresenting();
    _live = !!on && !!p && !xr;
    if (!_live) { _show(false); return; }
    if (dt > 0) {
      const fired = model.step(dt, { dirtyMul: p._dirtyAirMul, rain, offTrack: (p.offT || 0) > 0, vStd: Math.abs(vs || 0), reduced: _reduced });
      if (fired) { _sound(); _label(); }
      else if (pressed) tearOff();
    }
    if (!_lookup()) return;
    if (!_sprite) _sprite = _paintSprite();
    _ensureButton();
    _show(true);
    if (--_hintIn <= 0) { _hintIn = HINT_FRAMES; if (_control() !== _hint) { _label(); _placeIn ||= 1; } }
    if (_placeIn > 0 && --_placeIn === 0) _place();
    const st = model.stats(), key = paintKey(st.grime, _reduced ? -1 : st.peel);
    _showCanvas(key !== 0);
    if (key === 0) return;
    if (_resize() || key !== _key) { _key = key; _draw(); }
  }

  /** Race exit / results: hide, and the next session starts on a clean visor. */
  function clear() { _live = false; _running = false; _show(false); model.reset(); _player = null; _lap = 0; _raceT = 0; _label(); }

  /** Films left while the helmet visor is in view, else null: the paired phone's TEAR button (phone-pad.js). */
  const filmsInView = () => (_live ? model.stats().layers : null);

  return {
    tick, clear, tearOff, setAuto, filmsInView, createModel, rate, follow, fleckCount, paintKey,
    stats: () => Object.assign(model.stats(), { shown: _shown }),
    TEAR_LAYERS, AUTO_AT, PEEL_S, DT_MAX,
  };
})();
Object.freeze(VisorGrime);
