/* Apex 26 — Droplets: rain on the lens / visor for the ONBOARD cameras (cockpit, hood, helmet, T-cam).
 * A renderer-agnostic 2D overlay: the static <canvas id="fx-droplets"> in index.html sits above #game and
 * #game-soft (z-index 1, inline in tlx.js); this canvas is z-index 2 and below the HUD, so GLX, TLX and WGX get the same water and
 * no backend pays a pass for it. game.js calls tick() once per rendered frame; everything else is here.
 *
 * Water uses a cached atlas of three asymmetric, translucent menisci rather than bright rings.
 * Helmet beads also publish a small displacement field from the same simulated surface for Three.js final-pass refraction.
 * Other renderers retain the scene-lit surface overlay. The shield itself — its eye-port,
 * the light it adds and its rim bend — is js/fx/visor-optics.js, ticked from here. No per-drop gradients or
 * WebGL back-buffer reads.
 *
 * Helmet motion balances gravity, adhesion and speed-squared airflow: stationary beads fall straight
 * down; air flowing around the curved visor carries them sideways as speed rises. Large beads release
 * more readily. Helmet impacts spread on contact, settle, then release into runoff. Reduced motion keeps
 * fewer stationary beads with fading only. GRAPHICS LOW, non-onboard
 * cameras and photo mode disable water; collected helmet water drains after the rain stops.
 * Visual only — nothing here changes the racing simulation. */
const Droplets = (function () {
  "use strict";

  const CAP_PHONE = 40, CAP_DESK = 90;   // live drops
  const RAIN_MIN = 0.5;                  // frame.rain: 1 raining, 0.35 drizzle tier, 0 dry (game.js ramp)
  // The "wet" weather's intensity IS 0.5 (weather-arc.js INTENSITY), and game.js's ease settles a hair
  // above it (0.5000000000000041), so falling rain is strictly past the floor (#11164 m1).
  const falls = (rain) => rain > RAIN_MIN + 1e-3;
  const RATE_RAIN = 18, RATE_STORM = 34; // drops/s at full rain (storm is the heavier tier)
  const STRETCH_MAX = 7;               // maximum length multiplier under strong airflow
  const DPR_MAX_DESK = 1.5, DPR_MAX_PHONE = 1;

  let _cv = null, _ctx = null, _sprite = null, _looked = false;
  let _cssSize = null;
  let _w = 0, _h = 0, _dpr = 1, _shown = false, _mobile = null;
  // True while the canvas may hold paint: with rain on and no drop alive, a
  // full-DPR clearRect every frame cleared an already-clear canvas (#4532 note).
  let _painted = false;
  let _lens, _reduced = false;
  const WATER_SIZE = 128, WATER_HZ = 30, PAINT_HZ = 60;
  const WATER_LEVEL = { light: 1.2, medium: 2.4, strong: 4 }, DARK_LIGHT = [0, 0, 0];
  const waterField = { data: null, size: WATER_SIZE, x: 0, y: 0, revision: 0 };
  const WATER_LE = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;
  let _waterWords = null;
  let _waterOn = false, _waterStrength = 0, _waterAcc = 1, _lightRevision = -1;
  let _light = null;
  // APEX lensWaterHi (#7919 m5b): memoise the desktop TLX answer while the store rev is stable. Until the
  // renderer is installed (apexTier), nothing is cached so a late boot cannot pin OFF for the session (#14662).
  let _lensHi = null, _lensHiRev = -1, _lensHiRawRev = -1;
  function _lensStore() {
    try { return typeof GameStore !== "undefined" && GameStore.store; } catch (_) { return null; }
  }
  function _lensOn() {
    const st = _lensStore();
    if (_lensHi !== null && st && st.rev === _lensHiRev && st.rawRev === _lensHiRawRev) return _lensHi;
    _lensHi = null;
    try {
      const g = GLX;
      if (g.apexTier !== true || g.isMobile) return 0;
      const on = GfxQuality.feature("lensWaterHi") ? 1 : 0;
      _lensHi = on;
      _lensHiRev = st ? st.rev : 0;
      _lensHiRawRev = st ? st.rawRev : 0;
      return on;
    } catch (_) { return 0; }
  }
  function _waterLevel(helmet) {
    // Only the Three final resolves consume this field; other backends keep the lit surface overlay.
    if (typeof RendererPicker === "undefined" || (RendererPicker.liveBackend
      ? RendererPicker.liveBackend() !== "three" : !RendererPicker.liveThreeApi || !RendererPicker.liveThreeApi())) return 0;
    // Off, a non-helmet camera returns here, the same as before the key existed.
    if ((!helmet && !_lensOn()) || _low() || (typeof CockpitOpts.visorQuality === "function" && CockpitOpts.visorQuality() === "low")) return 0;
    const body = document.body;
    if (body.hasAttribute("data-visor-shed") || (body.getAttribute && +body.getAttribute("data-visor-budget") >= 2)) return 0;
    if (!helmet) return WATER_LEVEL.light;
    const v = WATER_LEVEL[CockpitOpts.visorRefraction()] || 0;
    return _lensOn() && v < WATER_LEVEL.light ? WATER_LEVEL.light : v;
  }
  // No world readback: the same bead centres, envelope and stretched footprint produce a packed normal field.
  function _waterBegin() {
    _waterOn = false;
    if (!_waterStrength || !_n) return;
    if (!waterField.data) {
      waterField.data = new Uint8Array(WATER_SIZE * WATER_SIZE * 4);
      _waterWords = WATER_LE ? new Uint32Array(waterField.data.buffer) : null;
    }
    // Texel [128,128,0,0]: one native fill on little-endian hosts (every shipping target), the loop otherwise.
    if (_waterWords) _waterWords.fill(0x00008080);
    else {
      const data = waterField.data;
      for (let p = 0; p < data.length; p += 4) { data[p] = data[p + 1] = 128; data[p + 2] = data[p + 3] = 0; }
    }
    waterField.x = (255 / 127) * _waterStrength * _dpr / _w;
    waterField.y = (255 / 127) * _waterStrength * _dpr / _h;
    _waterOn = true;
  }
  function _waterDrop(cx, cy, rx, ry, angle, alpha) {
    if (!_waterOn) return;
    const N = WATER_SIZE, data = waterField.data, cs = Math.cos(angle), sn = Math.sin(angle);
    const ex = Math.abs(rx * cs) + Math.abs(ry * sn), ey = Math.abs(rx * sn) + Math.abs(ry * cs);
    const x0 = Math.max(0, Math.floor((cx - ex) / _w * N)), x1 = Math.min(N - 1, Math.ceil((cx + ex) / _w * N));
    const y0 = Math.max(0, Math.floor((cy - ey) / _h * N)), y1 = Math.min(N - 1, Math.ceil((cy + ey) / _h * N));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const dx = (x + 0.5) * _w / N - cx, dy = (y + 0.5) * _h / N - cy;
      const nx = (dx * cs + dy * sn) / rx, ny = (-dx * sn + dy * cs) / ry, q = nx * nx + ny * ny;
      if (q >= 1) continue;
      const k = 2.598 * (1 - q) * alpha, vx = (nx * cs - ny * sn) * k, vy = (nx * sn + ny * cs) * k;
      const p = (y * N + x) * 4;
      data[p] = Math.max(1, Math.min(255, Math.round(data[p] + 127 * vx)));
      data[p + 1] = Math.max(1, Math.min(255, Math.round(data[p + 1] + 127 * vy)));
      data[p + 3] = 255;
    }
  }
  function _highlight(g, cx, cy, rx, ry, angle, alpha) {
    if (!_light || !_light.active || !(_spriteReflection > 0)) return;
    const amb = _light.ambient || DARK_LIGHT, strength = _light.ambientStrength || 0;
    let red = amb[0] * strength, green = amb[1] * strength, blue = amb[2] * strength;
    let vx = -0.25 * strength, vy = -0.6 * strength, weight = strength;
    for (let j = 0; j < _light.count; j++) {
      const s = _light.sources[j], dx = s.x - cx / _w, dy = s.y - cy / _h;
      const k = Math.max(0, s.k) / (1 + 12 * (dx * dx + dy * dy));
      red += s.rgb[0] * k; green += s.rgb[1] * k; blue += s.rgb[2] * k;
      vx += dx * k; vy += dy * k; weight += k;
    }
    if (!(weight > 0.002)) return;
    const peak = Math.max(red, green, blue, 1e-6), a = Math.min(0.55, weight * 0.3 * _spriteReflection) * alpha;
    if (a < 0.002) return;
    const direction = Math.atan2(vy, vx) - angle;
    // One matrix write and back, not save/translate/rotate/scale/restore per drop (#10711 F7): the
    // paint runs at identity (the stretched sprite already resets to it), and only globalAlpha is
    // read after this — lineWidth and strokeStyle are set fresh by every stroke in the file.
    const cos = Math.cos(angle), sin = Math.sin(angle), a0 = g.globalAlpha;
    g.setTransform(cos * rx, sin * rx, -sin * ry, cos * ry, cx, cy);
    g.globalAlpha = a; g.strokeStyle = _hlRgb(Math.round(red / peak * 255), Math.round(green / peak * 255), Math.round(blue / peak * 255));
    g.lineWidth = Math.min(0.18, 1.2 * _dpr / Math.max(1, Math.min(rx, ry)));
    g.beginPath(); g.arc(0, 0, 1, direction - 0.45, direction + 0.45); g.stroke();
    g.resetTransform(); g.globalAlpha = a0;
  }
  // The highlight's colour is the lights' mix, normalised to its peak: one light (the common case)
  // gives the same string for every drop, so it is built once per colour, not once per drop.
  let _hlKey = -1, _hlStr = "";
  function _hlRgb(r, gn, b) {
    const k = (r << 16) | (gn << 8) | b;
    if (k !== _hlKey) { _hlKey = k; _hlStr = "rgb(" + r + "," + gn + "," + b + ")"; }
    return _hlStr;
  }
  function waterLens() { return _waterOn && _shown && _n ? waterField : null; }

  let _n = 0, _acc = 0, _spriteReflection = -1, _spriteHelmet = false, _dropScale = 1;
  // Struct-of-arrays, sized for the desktop cap once.
  const _x = new Float32Array(CAP_DESK), _y = new Float32Array(CAP_DESK);    // 0..1 of the viewport
  const _r = new Float32Array(CAP_DESK);                                       // radius, fraction of min(w, h)
  const _age = new Float32Array(CAP_DESK), _life = new Float32Array(CAP_DESK);
  const _hit = new Float32Array(CAP_DESK); // seconds since contact; independent of runoff / lifetime burn
  const _vx = new Float32Array(CAP_DESK), _vy = new Float32Array(CAP_DESK);    // viewport fractions / s
  const _a = new Float32Array(CAP_DESK), _variant = new Uint8Array(CAP_DESK);

  function _helmet() {
    return typeof CockpitOpts !== "undefined" && typeof document !== "undefined"
      && document.body && document.body.hasAttribute("data-helmet-cam") && CockpitOpts.visor() !== "off";
  }

  function _mob() {
    if (_mobile === null) {
      _mobile = (typeof GLX !== "undefined" && !!GLX.isMobile)
        || (typeof matchMedia === "function" && !!matchMedia("(pointer: coarse)").matches);
    }
    return _mobile;
  }
  function _low() { return typeof GfxQuality !== "undefined" && GfxQuality.current && GfxQuality.current() === "low"; }

  // #fx-droplets is built after #game; #fx-visor after #fx-droplets or #game.
  // VisorOptics reads low and lookupFxCanvas at call time. Ids stay literals.
  function lookupFxCanvas(id, opts) {
    const after = (opts && opts.after) || [];
    let cv = null;
    if (typeof document !== "undefined" && document.getElementById) {
      cv = document.getElementById(id);
    }
    if (!cv && typeof document !== "undefined" && document.createElement && document.getElementById) {
      const anchor = (after[0] === "fx-droplets" && document.getElementById("fx-droplets")) || document.getElementById("game");
      if (anchor && anchor.parentNode) {
        cv = document.createElement("canvas");
        cv.id = id;
        cv.setAttribute("aria-hidden", "true");
        cv.hidden = true;
        anchor.parentNode.insertBefore(cv, anchor.nextSibling);
      }
    }
    return cv;
  }

  /** Drops per second for a frame.rain value (0 below falling rain); storm is heavier. */
  function rate(rain, storm, reduced) {
    if (!falls(rain)) return 0;
    const k = Math.min(1, (rain - RAIN_MIN) / (1 - RAIN_MIN));
    return (storm ? RATE_STORM : RATE_RAIN) * (0.3 + 0.7 * k) * (reduced ? 0.4 : 1);
  }
  /** Live-drop ceiling: phones 40, desktop 90; halved under reduced motion. */
  function cap(mobile, reduced) {
    const c = mobile ? CAP_PHONE : CAP_DESK;
    return reduced ? (c >> 1) : c;
  }

  function _lookup() {
    if (_looked) return _cv;
    _looked = true;
    // No static element in this shell: build it right after #game, the
    // #game-soft pattern (js/render/glx/glx.js ensureSoftDisplay); the
    // css/tokens.css #fx-droplets rule places it either way.
    _cv = lookupFxCanvas("fx-droplets", { after: ["game"] });
    _ctx = _cv && _cv.getContext ? _cv.getContext("2d") : null;
    if (!_ctx) { _cv = null; return null; }
    Log.info("game", "Droplets: lens overlay ready");
    return _cv;
  }

  // Three noncircular menisci. The interior stays transparent; only a thin,
  // incomplete edge catches light. The atlas is rebuilt only on a settings change.
  function _paintSprite(reflection = 1, helmet = false) {
    if (typeof document === "undefined" || !document.createElement) return null;
    const s = document.createElement("canvas");
    if (!s || !s.getContext) return null;
    s.width = 192; s.height = 64;
    const g = s.getContext("2d");
    if (!g || !g.createLinearGradient) return null;
    for (let v = 0; v < 3; v++) {
      g.save(); g.translate(v * 64, 0);
      const edge = g.createLinearGradient(10, 8, 48, 58);
      edge.addColorStop(0, "rgba(210,222,232," + (helmet ? 0.42 : 0.28) * reflection + ")");
      edge.addColorStop(0.28, "rgba(160,180,198,0)");
      edge.addColorStop(0.72, "rgba(8,15,23," + (helmet ? 0.7 : 0.32) + ")");
      edge.addColorStop(1, "rgba(196,211,224," + (helmet ? 0.28 : 0.16) * reflection + ")");
      g.beginPath(); g.moveTo(29, 9 + v * 2);
      g.bezierCurveTo(13 - v, 10, 12, 29, 16 + v, 42);
      g.bezierCurveTo(20, 58, 44, 59 - v, 48, 43);
      g.bezierCurveTo(55, 25, 44 - v * 2, 7, 29, 9 + v * 2);
      g.closePath();
      g.fillStyle = "rgba(10,18,26," + (helmet ? 0.09 : 0.045) + ")"; g.fill();
      g.strokeStyle = edge; g.lineWidth = helmet ? 7 : 3.5; g.stroke();
      // A narrow, soft crescent, not a white circular specular dot.
      g.beginPath(); g.moveTo(21, 16 + v);
      g.bezierCurveTo(17, 21, 16, 25, 17, 30);
      g.strokeStyle = "rgba(222,232,240," + (helmet ? 0.55 : 0.25) * reflection + ")";
      g.lineWidth = helmet ? 4.5 : 2.5; g.stroke(); g.restore();
    }
    return s;
  }

  function _resize() {
    if (typeof window === "undefined") return;
    const dpr = Math.min(window.devicePixelRatio || 1, _mob() ? DPR_MAX_PHONE : DPR_MAX_DESK);
    // The layout viewport (ICB) the fixed 100% layer fills, not inner* (stale portrait pair on a Home Screen landscape launch, #5201).
    const de = document.documentElement;
    if (!_cssSize && de && typeof CanvasCssSize !== "undefined") _cssSize = CanvasCssSize.create(de, { settleFrames: 30 });
    const size = _cssSize && _cssSize.read();
    const bw = size ? size.width : de ? de.clientWidth | 0 : 0;
    const bh = size ? size.height : de ? de.clientHeight | 0 : 0, box = bw > 0 && bh > 0;
    const w = Math.max(1, Math.round((box ? bw : window.innerWidth || 1) * dpr)), h = Math.max(1, Math.round((box ? bh : window.innerHeight || 1) * dpr));
    if (w === _w && h === _h && dpr === _dpr) return;
    _w = w; _h = h; _dpr = dpr;
    _cv.width = w; _cv.height = h;
    return true;
  }

  function _show(on) {
    if (on === _shown) return;
    _shown = on;
    if (_cv) _cv.hidden = !on;
    if (!on) { _waterOn = false; _waterAcc = 1; _n = 0; _acc = 0; if (_ctx && _w) _ctx.clearRect(0, 0, _w, _h); _painted = false; }
  }

  function _spawn(reduced, helmet) {
    const i = _n++;
    _x[i] = 0.04 + Math.random() * 0.92;
    _y[i] = 0.04 + Math.random() * 0.80;   // not the very bottom: the cockpit/HUD sits there
    _r[i] = (helmet ? 0.011 : 0.0025) + Math.random() * Math.random() * (helmet ? 0.026 : 0.009);
    _variant[i] = Math.floor(Math.random() * 3);
    _age[i] = _hit[i] = 0;
    _life[i] = reduced ? 1.8 + Math.random() * 1.6 : helmet ? 12 + Math.random() * 10 : 2.5 + Math.random() * 3.5;
    _vx[i] = _vy[i] = 0;
    _a[i] = (helmet ? 0.74 : 0.55) + Math.random() * (helmet ? 0.22 : 0.35);
  }

  function _kill(i) {
    const l = --_n;
    if (i === l) return;
    _x[i] = _x[l]; _y[i] = _y[l]; _r[i] = _r[l]; _age[i] = _age[l]; _life[i] = _life[l];
    _vx[i] = _vx[l]; _vy[i] = _vy[l]; _a[i] = _a[l]; _variant[i] = _variant[l];
    _hit[i] = _hit[l];
  }

  // Relative aerodynamic pressure at standard speed vs (m/s, vStd): proportional to v², capped at 75 m/s.
  function _air(vs) { const v = Math.max(0, Math.min(1, vs / 75)); return v * v; }

  function _step(dt, vs, reduced, runoff, helmet, rain) {
    const air = reduced ? 0 : _air(vs);
    const damping = reduced || !_n ? 0 : 1 - Math.exp(-dt * 7);
    for (let i = 0; i < _n; ) {
      _hit[i] += dt;
      _age[i] += dt * runoff;
      // Blown off faster at speed: a drop's life burns 1 + 2·air times as fast.
      if (!reduced) _age[i] += dt * 2 * air * runoff;
      if (_age[i] >= _life[i]) { _kill(i); continue; }
      if (!reduced) {
        // Surface tension pins small beads more strongly than large beads.
        // Gravity and aerodynamic pressure compete; pressure scales with v².
        const release = Math.min(1, _r[i] / 0.010);
        if (helmet && falls(rain)) _r[i] = Math.min(0.037, _r[i] + dt * rain * 0.00035);
        const push = air * (0.18 + 0.82 * release) * runoff;
        const tx = (_x[i] - 0.5) * 2.8 * push;
        const ty = helmet ? ((0.025 + 0.085 * release) * (1 - 0.8 * air) - 0.035 * air) * runoff
          : -0.9 * push + (1 - air) * 0.015 * release;
        // Exponential damping keeps the motion stable across frame rates.
        const contact = helmet ? Math.max(0, Math.min(1, (_hit[i] - 0.14) / 0.28)) : 1;
        const k = contact === 1 ? damping : contact === 0 ? 0 : 1 - Math.exp(-dt * 7 * contact);
        _vx[i] += (tx - _vx[i]) * k; _vy[i] += (ty - _vy[i]) * k;
        _x[i] += _vx[i] * dt; _y[i] += _vy[i] * dt;
        if (_x[i] < -0.05 || _x[i] > 1.05 || _y[i] < -0.05 || _y[i] > 1.05) { _kill(i); continue; }
      }
      i++;
    }
  }

  const SATELLITE_DIRECTIONS = Array.from({ length: 9 }, (_, i) => {
    const angle = Math.floor(i / 3) * 1.7 + (i % 3) * 2.1;
    return [Math.cos(angle), Math.sin(angle)];
  });

  function _draw(reduced, helmet) {
    const g = _ctx;
    _waterBegin();
    if (!_n) { if (_painted) { g.clearRect(0, 0, _w, _h); _painted = false; } return; }
    g.clearRect(0, 0, _w, _h);
    _painted = true;
    const m = Math.min(_w, _h);
    for (let i = 0; i < _n; i++) {
      const t = _age[i] / _life[i];
      // Fade in fast, out slow (the reduced path's whole motion is this envelope).
      const env = reduced ? Math.min(1, t * 4) * Math.min(1, (1 - t) * 3)
        : (helmet ? Math.min(1, (_hit[i] + 0.025) / 0.04) : Math.min(1, _age[i] / 0.07)) * Math.min(1, (_life[i] - _age[i]) / 0.7);
      const a = _a[i] * env;
      if (a <= 0.01) continue;
      const impact = helmet && !reduced ? Math.max(0, 1 - _hit[i] / 0.18) : 0;
      const swell = impact > 0 ? 1 + 0.65 * Math.sin(Math.PI * (1 - impact)) : 1;
      const rad = _r[i] * m * (helmet ? _dropScale : 1) * swell, cx = _x[i] * _w, cy = _y[i] * _h;
      const st = reduced ? 1 : Math.min(STRETCH_MAX, 1 + Math.hypot(_vx[i], _vy[i]) * 11);
      const root = Math.sqrt(st), rx = rad * 0.65 / root, ry = rad * 0.65 * st;
      const angle = st > 1.05 ? Math.atan2(_vy[i] * _h, _vx[i] * _w) - Math.PI / 2 : 0;
      _waterDrop(cx, cy, rx, ry, angle, a);
      g.globalAlpha = a;
      if (_sprite) {
        // Short asymmetric satellite beads mark a strike ON the shield, not a white ring in the world.
        if (impact > 0.01) {
          const spread = rad * (1.2 + (1 - impact) * 2), bead = rad * 0.32;
          g.globalAlpha = a * impact * 0.65;
          for (let s = 0; s < 3; s++) {
            const dir = SATELLITE_DIRECTIONS[_variant[i] * 3 + s];
            _waterDrop(cx + dir[0] * spread, cy + dir[1] * spread * 0.65, bead * 0.65, bead * 0.65, 0, a * impact * 0.65);
            g.drawImage(_sprite, ((s + _variant[i]) % 3) * 64, 0, 64, 64,
              cx + dir[0] * spread - bead, cy + dir[1] * spread * 0.65 - bead, bead * 2, bead * 2);
          }
          g.globalAlpha = a;
        }
        if (st > 1.05) {
          const narrow = rad / root;
          g.translate(cx, cy); g.rotate(angle);
          g.drawImage(_sprite, _variant[i] * 64, 0, 64, 64, -narrow, -rad * st, narrow * 2, rad * 2 * st);
          g.resetTransform();
        } else g.drawImage(_sprite, _variant[i] * 64, 0, 64, 64, cx - rad, cy - rad, rad * 2, rad * 2);
      } else {
        g.fillStyle = "rgba(10,18,26,0.09)";
        g.beginPath(); g.arc(cx, cy, rad, 0, Math.PI * 2); g.fill();
      }
      if (helmet) _highlight(g, cx, cy, rx, ry, angle, a);
    }
    if (_waterOn) waterField.revision++;
    g.globalAlpha = 1;
  }

  /** Once per rendered frame. on: an onboard camera, racing, not photo mode. rain: frame.rain (0..1).
   *  storm: the heavier tier. vs: the viewed car's vStd speed (m/s). reduced: prefers-reduced-motion.
   *  dt 0 (paused) freezes the drops in place. */
  function tick(dt, on, rain, storm, vs, reduced, lens) {
    // game.js's render heartbeat ticks VisorOptics just before this call, so its lightField is this frame's.
    const motionChanged = _reduced !== !!reduced;
    _reduced = !!reduced;
    typeof VisorGrime < "u" && VisorGrime.tick(dt, on && _helmet(), rain, vs, _reduced);
    // Dry frames: no water can move or spawn.
    const falling = falls(rain);
    if (!on || (!falling && !_n)) { _show(false); return; }
    const helmet = _helmet();
    if (lens !== _lens || helmet !== _spriteHelmet) _show(false);
    _lens = lens;
    const amount = helmet ? CockpitOpts.visorRain() : "normal";
    // Spawn only at RAIN_MIN+ (drizzle 0.35 wets the road, not the lens). Keep the
    // overlay while live drops remain so a stopping shower drains instead of wiping.
    if (_low() || amount === "off" || (!falling && !_n)) { _show(false); return; }
    if (!_lookup()) return;
    _show(true);
    const resized = _resize();
    const reflection = helmet ? CockpitOpts.visorReflections() : "light";
    const strength = reflection === "off" ? 0 : reflection === "medium" ? 1.4 : reflection === "strong" ? 1.8 : 1;
    const changed = strength !== _spriteReflection || helmet !== _spriteHelmet;
    if (changed) { _spriteReflection = strength; _spriteHelmet = helmet; _sprite = _paintSprite(helmet ? 0 : strength, helmet); }
    const scale = helmet && typeof CockpitOpts.visorDropSize === "function" ? CockpitOpts.visorDropSize() : 1;
    const sizeChanged = scale !== _dropScale;
    _dropScale = scale;
    // A lower motion budget applies to collected water too, including while paused.
    const c = cap(_mob(), _reduced);
    _n = Math.min(_n, c);
    const waterStrength = _waterLevel(helmet), waterChanged = waterStrength !== _waterStrength;
    _waterStrength = waterStrength;
    if (!waterStrength) _waterOn = false;
    _light = helmet && typeof VisorOptics !== "undefined" && VisorOptics.lightField ? VisorOptics.lightField() : null;
    const lightChanged = (_light ? _light.revision : -1) !== _lightRevision;
    _lightRevision = _light ? _light.revision : -1;
    if (!(dt > 0)) {
      if (resized || changed || sizeChanged || waterChanged || lightChanged || motionChanged) _draw(_reduced, helmet);
      return;
    }
    if (dt > 0.1) dt = 0.1;
    const runoff = helmet ? CockpitOpts.visorRunoff() : "normal";
    _step(dt, vs || 0, !!reduced, runoff === "slow" ? 0.45 : runoff === "fast" ? 2.1 : 1, helmet, rain);
    _acc += rate(rain, storm, !!reduced) * dt * (amount === "light" ? 0.4 : amount === "heavy" ? 1.8 : 1);
    while (_acc >= 1) { _acc -= 1; if (_n < c) _spawn(!!reduced, helmet); }
    _waterAcc += dt;
    // Refraction on: field and paint share WATER_HZ (15 under reduced motion). Off: paint at most PAINT_HZ,
    // so a 120 Hz screen repaints 60/s and a 60 Hz one is unchanged (decision D, #7614). The 0.75 slack and
    // the clamped carry keep 60 Hz frame jitter from dropping a paint.
    const period = 1 / (_waterStrength ? (reduced ? 15 : WATER_HZ) : PAINT_HZ);
    if (_waterAcc >= (_waterStrength ? period : 0.75 * period) || resized || changed || sizeChanged || waterChanged || motionChanged) {
      _draw(!!reduced, helmet);
      _waterAcc = _waterStrength ? 0 : Math.max(0, Math.min(_waterAcc - period, 0.25 * period));
    }
    if (!_n && !falling) _show(false);
  }

  // Race exit / results entry: the visor's light layer goes down with the water (render() stops ticking it off-race).
  function clear() { if (typeof VisorOptics !== "undefined") VisorOptics.clear(); typeof VisorGrime < "u" && VisorGrime.clear(); _show(false); }
  function stats() { return { n: _n, shown: _shown, cap: cap(_mob(), _reduced), w: _w, h: _h, first: _n ? { x: _x[0], y: _y[0], radius: _r[0], age: _age[0], hitAge: _hit[0], vx: _vx[0], vy: _vy[0] } : null }; }

  return { tick, clear, stats, rate, cap, waterLens, low: _low, lookupFxCanvas };
})();
Object.freeze(Droplets);
