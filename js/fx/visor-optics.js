/* Apex 26 — VisorOptics: the HELMET camera's eye-port and the light on the inside of its shield.
 *
 * Three parts share the same source maps across backends. Direct TLX FXAA samples BEND and dry LIGHT inside the final pass.
 *   PORT    the helmet's eye-port as an SVG image on #hud::before (css/helmet-visor.css): a wide, flat-browed
 *           aperture with rounded lower corners, cheek pads in the periphery and a chin bar below — not a centred
 *           ellipse. Built per viewport aspect (resize only) and per tint setting; nothing per frame.
 *   LIGHT   a <canvas id="fx-visor"> composited with mix-blend-mode: plus-lighter (screen where unsupported), so
 *           reflections are ADDED light and can never grey the scene — on WebGPU. On the WebGL2 path (TLX's WebGL2
 *           backend, GLX) the layer composites as plain "over" instead (blendMode(), #3657). Repainted at ~15 Hz
 *           from the scene lighting game.js publishes on G (bind → sceneFromG; else window.__apex visorScene() / camState() + lightState()):
 *           the sun's glint and its double-reflection ghost, a Fresnel rim sheen on the sun's side, one glint per
 *           flood / street lamp / tail-light in view (projected through the camera, so they slide with heading),
 *           and a chromatic fringe along the rim that scales with VISOR REFRACTION. Every term is proportional to
 *           the light that reaches the shield, so a dark scene adds nothing.
 *   BEND    the feDisplacementMap the refraction filter reads (filter: url(#visor-bend-*) on the world canvas,
 *           css/helmet-visor.css): zero across the centre, strongest at the port's rim, following its shape.
 *
 * The lighting→visor mapping (lightMap) lives in js/fx/visor-optics-light.js (VisorLight) and the port geometry
 * (portPath) in js/fx/visor-optics-port.js (VisorPort): pure, re-exported here, unit-tested in
 * tests/unit/visor-optics.test.mjs. game.js's render heartbeat calls tick() once per frame, just before
 * Droplets.tick (which reads lightField()); nothing here touches the simulation. One CSS-pixel canvas with a phone budget
 * for repaint cadence and decorative complexity; synchronous paint statistics exclude compositor cost. */
const VisorOptics = (function () {
  "use strict";

  const HZ = 15;                     // repaint rate; the compositor blends the last frame in between
  const HZ_REDUCED = 8;              // prefers-reduced-motion: the glints still follow the heading, more slowly
  // The light model and the port geometry load first (tools/manifest.cjs LAZY_RACE_SESSION edges, #9278 m2).
  const { MAX_GLINTS, clampTo, lightMap, lightField, clearLightField, publishLightField, warmWorld, copyLightMap } = VisorLight;
  const { portBox, portPath, portImage, r2 } = VisorPort;
  const len3 = (x, y, z) => Math.sqrt(x * x + y * y + z * z);   // V8 allocates on 3-arg Math.hypot (#7478)
  const BUDGETS = [
    { name: "full", hz: HZ, glints: MAX_GLINTS, beams: true },
    { name: "reduced", hz: 10, glints: 4, beams: false },
    { name: "minimal", hz: 6, glints: 2, beams: false },
    { name: "off", hz: 0, glints: 0, beams: false },
  ];
  const LEVEL = { off: 0, light: 0.6, medium: 1, strong: 1.6 };       // VISOR REFLECTIONS
  const BEAMS = { off: 0, light: 0.6, medium: 1, strong: 1.6 };       // VISOR BEAMS: lamp beams, god rays, star flares
  const FRINGE = { off: 0, light: 0.35, medium: 0.6, strong: 1 };    // VISOR REFRACTION → chromatic fringe
  const BEND = { light: 14, medium: 32, strong: 56 };                // feDisplacementMap scale per level (rim only)
  // Lens colours: css/tokens.css --visor-{neutral,amber,ice,rose}, selected into --visor-lens by css/helmet-visor.css from
  // body[data-helmet-visor-color] and read here at port-build time; this table is the fallback for a stub DOM.
  const TINT = { neutral: [12, 12, 20], amber: [80, 61, 32], ice: [35, 59, 80], rose: [76, 45, 60], green: [36, 76, 56], violet: [73, 54, 88], copper: [100, 59, 41] };
  const TINT_ALPHA = { trace: 0.06, light: 0.12, medium: 0.18, strong: 0.24, deep: 0.32 };

  const BLEND_RECHECK_MS = 1000;     // the live backend is re-read this often (it settles once after boot or a fallback)

  let _cv = null, _ctx = null, _looked = false;
  let _blend = "", _blendParam, _blendT = -Infinity;
  let _w = 0, _h = 0, _shown = false, _shed = false, _acc = 1, _bendLevelBuilt = "";
  let _settingsDirty = false;
  let _budget = 0, _paintHz = HZ, _lastHaze = null;
  let _portKey = "", _paths = null, _svg = null;
  // The TINTED lens colour, resolved once per port build. tintRGB() reads getComputedStyle(body): with the HUD
  // restyling every frame that is a forced style recalc of the page, and the 15 Hz paint asked for it on every
  // repaint (39 forced reads per 15 s in a rain race here, up to 2.4 ms each on a desktop CPU).
  let _lens = null, _portW = 0, _portH = 0, _portV = "", _portC = "", _portS = "";
  const _stats = { ticks: 0, paints: 0, msLast: 0, msMax: 0, msSum: 0, glints: 0, sun: 0, rim: 0, lamp: 0, msBend: 0, msLookup: 0, errors: 0 };

  function setCockpitOccluder(geometry, matrix) {
    const redo = VisorLight.setOccluder(geometry, matrix);
    if (redo & 2) _acc = 1;
    if (redo & 1) _settingsDirty = true;
  }
  const _cameraSample = new Float64Array(6);
  let _cameraSampled = false, _motionHold = 0;
  function motionCadence(dt) {
    if (!_G || !_G.camEye || !_G.camTgt || !(dt > 0)) return false;
    const eye = _G.camEye, tgt = _G.camTgt;
    const dx = tgt[0] - eye[0], dy = tgt[1] - eye[1], dz = tgt[2] - eye[2], length = len3(dx, dy, dz) || 1;
    const fx = dx / length, fy = dy / length, fz = dz / length;
    if (_cameraSampled) {
      const shift = len3(eye[0] - _cameraSample[0], eye[1] - _cameraSample[1], eye[2] - _cameraSample[2]);
      const turn = len3(fx - _cameraSample[3], fy - _cameraSample[4], fz - _cameraSample[5]);
      // Ignore tiny helmet jitter; a short hold avoids switching the upload cadence at every threshold crossing.
      if (shift > Math.max(0.02, dt * 25) || turn > Math.max(0.003, dt * 0.3)) _motionHold = 0.2;
      else _motionHold = Math.max(0, _motionHold - dt);
    }
    _cameraSample[0] = eye[0]; _cameraSample[1] = eye[1]; _cameraSample[2] = eye[2];
    _cameraSample[3] = fx; _cameraSample[4] = fy; _cameraSample[5] = fz; _cameraSampled = true;
    return _motionHold > 0;
  }

  // ---------- scene reader ----------

  // The scene comes from game.js's G façade, handed in by bind(G) at boot — NOT only through window.__apex: the
  // agent surface is LAZY_AGENT, absent on a player's Pages build, and gating on it left the visor glint unpainted
  // for every player. G is a function-scoped const inside game.js's IIFE, so a `typeof G` read from this script is
  // always "undefined" (#5964): it has to be passed in.
  let _G = null;
  function bind(G) { _G = G || null; }
  function readScene() {
    try {
      if (_G && _G.frame) return sceneFromG(_G);
    } catch (_) { /* G mid-boot: try the agent surface */ }
    const A = typeof window !== "undefined" ? window.__apex : null;
    if (!A) return null;
    try {
      if (typeof A.visorScene === "function") return A.visorScene();
      if (typeof A.camState !== "function" || typeof A.lightState !== "function") return null;
      const c = A.camState(), l = A.lightState();
      if (!c || !l) return null;
      return { eye: c.eye, tgt: c.tgt, fov: c.fov, sunDir: l.skySunDir, sunColor: l.sunColor, exposure: l.exposure,
               ambientSky: l.ambientSky, lights: null, tailStart: 0, floodEmit: l.floodEmit };
    } catch (_) { return null; }   // a hook that throws mid-build: paint nothing this tick
  }

  // ---------- BLEND gate (#3657) ----------

  /** How #fx-visor composites over the world: "add" (mix-blend-mode: plus-lighter) or "over" (plain alpha).
   *  plus-lighter costs nothing on WebGPU, but on a real iPhone 14 on WebGL2 it tripped the perf governor
   *  (Bahrain night, HELMET cam: autoTier 0 with the visor off, 4 with it on and refraction off; JS paint 0.2 ms —
   *  ledger row 18 of docs/notes/DEVICE-FARM-LEDGER-2026-10-23.md). So WebGPU keeps "add" and everything else
   *  takes "over". The canvas is painted with near-white and lamp-coloured light only, so over a darker scene
   *  "over" still brightens; it differs from "add" only where the scene under a glint is already brighter than
   *  the glint. `?visorblend=add|over` forces either arm for a device A/B. */
  function blendMode(api, param) {
    if (param === "add" || param === "over") return param;
    return api === "webgpu" ? "add" : "over";
  }
  function _api() {
    if (typeof RendererPicker === "undefined") return null;
    try {
      const three = RendererPicker.liveThreeApi && RendererPicker.liveThreeApi();
      if (three) return three;
      return RendererPicker.liveBackend && RendererPicker.liveBackend() === "webgpu" ? "webgpu" : "webgl2";
    } catch (_) { return null; }
  }
  function _param() {
    if (_blendParam !== undefined) return _blendParam;
    _blendParam = null;
    try { _blendParam = new URLSearchParams(window.location.search).get("visorblend"); } catch (_) { /* no URL here */ }
    return _blendParam;
  }
  /** Sets body[data-visor-blend] (css/helmet-visor.css reads it) when the mode changes; re-reads at most once a second. */
  function _syncBlend(now) {
    if (now - _blendT < BLEND_RECHECK_MS) return;
    _blendT = now;
    const mode = blendMode(_api(), _param());
    if (mode === _blend) return;
    _blend = mode;
    if (typeof document !== "undefined" && document.body) document.body.setAttribute("data-visor-blend", mode);
  }

  // ---------- DOM: canvas, port image, displacement map ----------

  function _helmet() { return typeof document !== "undefined" && !!document.body && document.body.hasAttribute("data-helmet-cam"); }
  function _opt(name, dflt) { return typeof CockpitOpts !== "undefined" && typeof CockpitOpts[name] === "function" ? CockpitOpts[name]() : dflt; }
  const _savedShape = () => _opt("visorShape", "standard");   // the setting itself; _shape is the last helmet frame's (#8172)
  // VISOR BEAMS: CockpitOpts.visorBeams() is the 0..2 slider factor; a level word (a stub, an old URL) maps through BEAMS.
  function _beams() {
    const v = _opt("visorBeams", 1);
    const n = typeof v === "string" && BEAMS[v] != null ? BEAMS[v] : +v;
    return Number.isFinite(n) ? clampTo(n, 0, 2) : 1;
  }
  // Droplets (FULL, earlier) owns low() and the canvas finder. A harness that evals
  // this file first still answers the same way.
  function _fxOwner() { return typeof Droplets !== "undefined" ? Droplets : null; }
  function _fxLow() {
    const owner = _fxOwner();
    if (owner && owner.low) return owner.low();
    return typeof GfxQuality !== "undefined" && GfxQuality.current && GfxQuality.current() === "low";
  }
  function _fxFind(id, after) {
    const owner = _fxOwner();
    if (owner && owner.lookupFxCanvas) return owner.lookupFxCanvas(id, { after: after });
    let cv = null;
    if (typeof document !== "undefined" && document.getElementById) {
      cv = id === "fx-visor" ? document.getElementById("fx-visor") : document.getElementById("fx-droplets");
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
  // Read measured/crash pressure, never the user's tier floor: a healthy MEDIUM phone stays full.
  // Reuse the governor's settling/latch policy; resizing this canvas on each step would add allocation hitches.
  function _pressureBudget() {
    if (typeof GLX === "undefined" || !GLX.isMobile || typeof PerfGov === "undefined") return 0;
    if (typeof PerfGov.lookPostShed === "function" && PerfGov.lookPostShed()) return 3;
    const p = typeof PerfGov.autoShed === "function" ? PerfGov.autoShed() : 0;
    return p >= 2 ? 2 : p >= 1 ? 1 : 0;
  }
  function _syncBudget(budget) {
    if (budget === _budget) return false;
    _budget = budget; _shed = budget === 3;
    if (document.body) {
      if (_shed) document.body.setAttribute("data-visor-shed", "1");
      else document.body.removeAttribute("data-visor-shed");
      if (budget) document.body.setAttribute("data-visor-budget", String(budget));
      else document.body.removeAttribute("data-visor-budget");
    }
    _acc = 1;   // a profile change repaints once immediately, including while paused
    return true;
  }

  function _acquire() {
    if (_looked) return _cv;
    _looked = true;
    if (typeof document === "undefined" || !document.getElementById) return null;
    // Not static shell DOM: built beside #fx-droplets / #game, the js/fx/droplets.js pattern; css/helmet-visor.css places it.
    _cv = _fxFind("fx-visor", ["fx-droplets", "game"]);
    _ctx = _cv && _cv.getContext ? _cv.getContext("2d") : null;
    if (!_ctx) { _cv = null; return null; }
    // tick measured the layout before lookup; size a newly acquired canvas for its first paint.
    _sizeLightCanvas(_w, _h);
    // A visor setting change repaints at once; the port image is rebuilt only for the settings it shows (not a beams slider drag).
    if (typeof CockpitOpts !== "undefined" && CockpitOpts.onWheel) CockpitOpts.onWheel((name) => { if (name && name.startsWith("visor")) { if (name === "visorColor") _portKey = ""; _settingsDirty = true; _acc = 1; } });
    Log.info("game", "VisorOptics: helmet visor overlay ready");
    return _cv;
  }

  let _viewport = null, _shape = "standard";
  function _sizeLightCanvas(w, h) {
    const lightW = Math.ceil(w / 2), lightH = Math.ceil(h / 2);
    if (_cv.width !== lightW) _cv.width = lightW;
    if (_cv.height !== lightH) _cv.height = lightH;
    _ctx.setTransform(_cv.width / w, 0, 0, _cv.height / h, 0, 0);
  }
  function _size() {
    if (typeof window === "undefined") return false;
    // The layout viewport (ICB) the fixed 100% layer is laid out in, not inner*: a Home Screen landscape launch can hold
    // the portrait inner* pair with no resize to follow, and a 393x852 store stretched over the 852x393 box bent the
    // port (#5201). No layout (unit harness): inner*.
    const de = document.documentElement;
    if (!_viewport && de && typeof CanvasCssSize !== "undefined") _viewport = CanvasCssSize.create(de, { settleFrames: 3 });
    const boxSize = _viewport && _viewport.read();
    const bw = boxSize ? boxSize.width : de ? de.clientWidth | 0 : 0;
    const bh = boxSize ? boxSize.height : de ? de.clientHeight | 0 : 0;
    const box = bw > 0 && bh > 0;
    const w = Math.max(1, box ? bw : window.innerWidth | 0), h = Math.max(1, box ? bh : window.innerHeight | 0);
    const lightW = Math.ceil(w / 2), lightH = Math.ceil(h / 2);
    const shape = _savedShape();
    const resized = w !== _w || h !== _h;
    const geometryChanged = shape !== _shape || resized;
    if (shape !== _shape) {
      _shape = shape;
      _portKey = "";
      _bendW = 0;
    }
    if (!geometryChanged && (!_cv || (_cv.width === lightW && _cv.height === lightH))) return false;
    _w = w; _h = h; _lastHaze = null;
    if (_cv && (resized || _cv.width !== lightW || _cv.height !== lightH)) {
      // The broad reflected light is low-frequency. Keep projection, stroke widths
      // and paths in CSS pixels, and leave the bezel and scene at full resolution.
      _sizeLightCanvas(w, h);
    }
    // The sheen and the fringe are stroked INSIDE the port edge (inset paths), where the glass is clear; on the
    // edge itself the bezel's falloff would swallow them.
    if (!geometryChanged && _paths) return true;
    const base = Math.min(w, h);
    _paths = typeof Path2D === "function" ? { edge: new Path2D(portPath(w, h, 0, _shape)), rim: new Path2D(portPath(w, h, base * 0.03, _shape)), out: new Path2D(portPath(w, h, base * 0.006, _shape)), inn: new Path2D(portPath(w, h, base * 0.014, _shape)) } : null;
    return true;
  }

  /** The TINT colour for a lens choice: body's computed --visor-lens (`#rrggbb` or `rgb(…)`, var() resolved), else the table. */
  function tintRGB(color) {
    const fallback = TINT[color] || TINT.neutral;
    try {
      if (typeof getComputedStyle !== "function" || typeof document === "undefined" || !document.body) return fallback;
      const raw = String(getComputedStyle(document.body).getPropertyValue("--visor-lens") || "").trim();
      let m = /^#([0-9a-f]{6})$/i.exec(raw);
      if (m) return [parseInt(m[1].slice(0, 2), 16), parseInt(m[1].slice(2, 4), 16), parseInt(m[1].slice(4, 6), 16)];
      m = /^#([0-9a-f]{3})$/i.exec(raw);
      if (m) return [parseInt(m[1][0] + m[1][0], 16), parseInt(m[1][1] + m[1][1], 16), parseInt(m[1][2] + m[1][2], 16)];
      m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(raw);
      if (m) return [+m[1], +m[2], +m[3]];
    } catch (_) { /* no computed style here */ }
    return fallback;
  }

  /** The port image on body (--visor-port) for the current size and tint; rebuilt only when either changes. */
  function _port(visor) {
    if (!document.body.style) return;
    const color = _opt("visorColor", "amber"), strength = _opt("visorIntensity", "medium");
    if (_portKey && _w === _portW && _h === _portH && visor === _portV && color === _portC && strength === _portS) return;   // no per-frame key string
    _portW = _w; _portH = _h; _portV = visor; _portC = color; _portS = strength;
    _portKey = _w + "x" + _h + "|" + visor + "|" + color + "|" + strength;
    // OFF is no visor at all: the eye-port (bezel, cheek pads, oval falloff) goes with it, or the plain helmet
    // view keeps an oval frame the player switched off.
    if (visor === "off") {
      _lens = null;
      document.body.style.removeProperty("--visor-port");
      document.body.removeAttribute("data-visor-port");
      return;
    }
    const tinted = visor === "smoke";
    _lens = tinted ? tintRGB(color) : null;
    document.body.style.setProperty("--visor-port", portImage(_w, _h, { shape: _shape, tint: _lens, tintAlpha: tinted ? TINT_ALPHA[strength] || TINT_ALPHA.light : 0 }));
    document.body.setAttribute("data-visor-port", "1");
  }

  /** The rim-shaped displacement map behind filter: url(#visor-bend-*). The map is a 128² image stretched over the
   *  viewport; its red/green channels move the sample INWARD by an amount that is zero across the centre and
   *  peaks at the port edge, so the bend follows the aperture and never exposes pixels outside the scene.
   *  SVG displacement reads sRGB channels: https://developer.mozilla.org/en-US/docs/Web/SVG/Reference/Element/feDisplacementMap */
  const bendField = { data: null, size: 128, x: 0, y: 0 };
  let _bendActive = false, _lightValid = false, _folded = false, _bendW = 0, _bendH = 0, _bendMap = null;
  function _bend(level) {
    if (typeof document === "undefined" || !document.createElementNS || !document.createElement) return;

    bendField.x = BEND[level] / _w; bendField.y = BEND[level] / _h;
    if (_w === _bendW && _h === _bendH) return;
    // One map canvas for the session; a size or shape change repaints it (#11404).
    const N = bendField.size, map = _bendMap || (_bendMap = document.createElement("canvas")); map.width = map.height = N;
    const g = map.getContext("2d", { willReadFrequently: true });   // a CPU canvas: getImageData/toDataURL without a GPU readback
    if (!g || !g.createImageData || !g.getImageData) {
      // No 2D context: record this size as tried so the tick does not retry every frame, and drop any map
      // built for an earlier size so _syncBend keeps the bend off (#11404).
      bendField.data = null; _bendW = _w; _bendH = _h; _bendLevelBuilt = "";
      return;
    }
    // Rasterise the port at map resolution, then blur it into a soft inside/outside field F.
    g.fillStyle = "#000"; g.fillRect(0, 0, N, N);
    g.save(); g.scale(N / _w, N / _h); g.fillStyle = "#fff";
    if (typeof Path2D === "function") g.fill(new Path2D(portPath(_w, _h, 0, _shape)));
    else { const b = portBox(_w, _h, _shape); g.fillRect(b.x0, b.y0, b.pw, b.ph); }
    g.restore();
    const src = g.getImageData(0, 0, N, N).data, F = new Float32Array(N * N), T = new Float32Array(N * N);
    for (let i = 0; i < N * N; i++) F[i] = src[i * 4] / 255;
    const R = 9;   // blur radius in texels: the width of the bend band (≈7 % of the frame)
    const blur = (src, dst, stepIn, stepOut) => {   // one box pass along an axis with a running window (edge-clamped)
      for (let line = 0; line < N; line++) {
        const base = line * stepOut;
        let s = 0;
        for (let k = -R; k <= R; k++) s += src[base + clampTo(k, 0, N - 1) * stepIn];
        for (let x = 0; x < N; x++) {
          dst[base + x * stepIn] = s / (2 * R + 1);
          s += src[base + clampTo(x + R + 1, 0, N - 1) * stepIn] - src[base + clampTo(x - R, 0, N - 1) * stepIn];
        }
      }
    };
    for (let pass = 0; pass < 2; pass++) { blur(F, T, 1, N); blur(T, F, N, 1); }
    const px = g.createImageData(N, N);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const i = y * N + x;
      px.data[i * 4 + 2] = 128; px.data[i * 4 + 3] = 255;
      if (F[i] === 0 || F[i] === 1) {    // fully clear or opaque: the displacement has zero amplitude
        px.data[i * 4] = px.data[i * 4 + 1] = 128;
        continue;
      }
      const gx = (F[y * N + Math.min(N - 1, x + 1)] - F[y * N + Math.max(0, x - 1)]) * 0.5;
      const gy = (F[Math.min(N - 1, y + 1) * N + x] - F[Math.max(0, y - 1) * N + x]) * 0.5;
      const gl = Math.hypot(gx, gy) || 1, edge = 4 * F[i] * (1 - F[i]);      // 0 in the clear centre and deep bezel, 1 at the rim
      const amt = clampTo(edge * 1.35, 0, 1);
      px.data[i * 4] = Math.round(clampTo(128 + (gx / gl) * amt * 110, 0, 255));       // +R = sample toward +x: along the inward gradient
      px.data[i * 4 + 1] = Math.round(clampTo(128 + (gy / gl) * amt * 110, 0, 255));
    }
    g.putImageData(px, 0, 0);
    const uri = map.toDataURL(), ns = "http://www.w3.org/2000/svg";
    if (!_svg) {
      _svg = document.createElementNS(ns, "svg");
      _svg.setAttribute("width", "0"); _svg.setAttribute("height", "0");
      _svg.setAttribute("aria-hidden", "true"); _svg.style.position = "absolute";
      for (const [lvl, scale] of Object.entries(BEND)) {
        const filter = document.createElementNS(ns, "filter");
        filter.id = "visor-bend-" + lvl;
        for (const [k, v] of Object.entries({ x: 0, y: 0, width: 1, height: 1, "color-interpolation-filters": "sRGB" })) filter.setAttribute(k, v);
        const image = document.createElementNS(ns, "feImage");
        image.setAttribute("width", "100%"); image.setAttribute("height", "100%");
        image.setAttribute("preserveAspectRatio", "none"); image.setAttribute("result", "lens");
        const bend = document.createElementNS(ns, "feDisplacementMap");
        for (const [k, v] of Object.entries({ in: "SourceGraphic", in2: "lens", scale, xChannelSelector: "R", yChannelSelector: "G" })) bend.setAttribute(k, v);
        filter.appendChild(image); filter.appendChild(bend); _svg.appendChild(filter);
      }
      document.body.appendChild(_svg);
    }
    for (const img of _svg.querySelectorAll("feImage")) img.setAttribute("href", uri);
    bendField.data = new Uint8Array(px.data.buffer, px.data.byteOffset, px.data.byteLength);
    _bendW = _w; _bendH = _h; _bendLevelBuilt = level;
  }

  // `keepField`: a haze-only hide keeps the light field it just published (its ambient lane still lights the droplets).
  function _show(on, keepField) {
    if (!on && !keepField) clearLightField();
    if (on === _shown) return;
    _shown = on;
    _lastHaze = null;
    if (_cv) _cv.hidden = !on;
    if (!on && _ctx && _w) _ctx.clearRect(0, 0, _w, _h);
  }

  function _glow(g, x, y, r, k, rgb, sx, bloom = 1) {
    if (!(k > 0.004)) return;
    const a = Math.min(1, k);
    // BLOOM: a wide, faint halo under everything else — the post pass's glow around a bright source, carried
    // onto the shield; BLOOM AMOUNT scales both its reach and its weight.
    if (bloom > 0.05) {
      const br = r * (1.8 + 1.2 * bloom), ba = a * 0.16 * Math.min(2, bloom);
      const bg = g.createRadialGradient(x, y, 0, x, y, br);
      const cb = Math.round(rgb[0]) + "," + Math.round(rgb[1]) + "," + Math.round(rgb[2]);
      bg.addColorStop(0, "rgba(" + cb + "," + ba.toFixed(3) + ")");
      bg.addColorStop(0.5, "rgba(" + cb + "," + (ba * 0.4).toFixed(3) + ")");
      bg.addColorStop(1, "rgba(" + cb + ",0)");
      g.fillStyle = bg; g.beginPath(); g.arc(x, y, br, 0, Math.PI * 2); g.fill();
    }
    // A bright core with a wide, faint skirt: the specular image of the source plus its diffuse spread across the shield.
    const grad = g.createRadialGradient(0, 0, 0, 0, 0, r);
    const c = Math.round(rgb[0]) + "," + Math.round(rgb[1]) + "," + Math.round(rgb[2]);
    grad.addColorStop(0, "rgba(" + c + "," + a.toFixed(3) + ")");
    grad.addColorStop(0.18, "rgba(" + c + "," + (a * 0.55).toFixed(3) + ")");
    grad.addColorStop(0.5, "rgba(" + c + "," + (a * 0.18).toFixed(3) + ")");
    grad.addColorStop(1, "rgba(" + c + ",0)");
    g.save(); g.translate(x, y); g.scale(sx, 1); g.fillStyle = grad;
    g.beginPath(); g.arc(0, 0, r, 0, Math.PI * 2); g.fill();
    // The smear: the shield's horizontal curvature drags every bright source into a faint streak across it.
    g.scale(2.0, 0.22); g.globalAlpha = 0.16;
    g.beginPath(); g.arc(0, 0, r, 0, Math.PI * 2); g.fill();
    g.globalAlpha = 1; g.restore();
  }

  // Fixed ray table: eleven uneven spokes (angle, relative length, relative strength), so the rays read as the
  // scratch pattern of one shield and never spin or shimmer as the sun moves.
  const RAYS = [[0.12, 1.0, 1], [0.71, 0.7, 0.6], [1.33, 0.9, 0.8], [1.9, 0.55, 0.5], [2.47, 0.95, 0.9], [3.05, 0.6, 0.5], [3.6, 1.0, 1], [4.2, 0.65, 0.6], [4.75, 0.85, 0.7], [5.3, 0.5, 0.4], [5.85, 0.9, 0.8]].map(([angle, length, strength]) => ({
    length, strength, dx: Math.cos(angle), dy: Math.sin(angle),
    leftX: Math.cos(angle - 0.035), leftY: Math.sin(angle - 0.035),
    rightX: Math.cos(angle + 0.035), rightY: Math.sin(angle + 0.035),
  }));
  // Two opposed pairs, fixed to the shield; no random rotations or per-paint table construction.
  const SHORT_RAYS = [0.52, 0.52 + Math.PI, 2.62, 2.62 + Math.PI].map((angle) => ({
    length: 1, strength: 1, dx: Math.cos(angle), dy: Math.sin(angle),
    leftX: Math.cos(angle - 0.012), leftY: Math.sin(angle - 0.012),
    rightX: Math.cos(angle + 0.012), rightY: Math.sin(angle + 0.012),
  }));
  function _rays(g, r) {
    const c = Math.round(r.rgb[0]) + "," + Math.round(r.rgb[1]) + "," + Math.round(r.rgb[2]);
    for (const ray of r.short ? SHORT_RAYS : RAYS) {
      const a = Math.min(1, r.k * ray.strength * 0.7);
      if (a < 0.004) continue;
      const len = r.len * ray.length, ex = r.x + ray.dx * len, ey = r.y + ray.dy * len;
      const grad = g.createLinearGradient(r.x, r.y, ex, ey);
      grad.addColorStop(0, "rgba(" + c + "," + a.toFixed(3) + ")");
      grad.addColorStop(0.3, "rgba(" + c + "," + (a * 0.35).toFixed(3) + ")");
      grad.addColorStop(1, "rgba(" + c + ",0)");
      g.fillStyle = grad; g.beginPath(); g.moveTo(r.x, r.y);
      g.lineTo(r.x + ray.leftX * len, r.y + ray.leftY * len);
      g.lineTo(r.x + ray.rightX * len, r.y + ray.rightY * len);
      g.closePath(); g.fill();
    }
  }
  // A lamp's beam: a soft wedge leaving the glint along the fixture's aim, fading with length.
  const BEAM_WEDGES = [[0.42, 0.25], [0.24, 0.45], [0.1, 0.6]].map(([angle, alpha]) => ({
    cos: Math.cos(angle), sin: Math.sin(angle), alpha,
  }));
  function _beam(g, s) {
    const b = s.beam, c = Math.round(s.rgb[0]) + "," + Math.round(s.rgb[1]) + "," + Math.round(s.rgb[2]);
    const ex = s.x + b.dx * b.len, ey = s.y + b.dy * b.len;
    const grad = g.createLinearGradient(s.x, s.y, ex, ey);
    grad.addColorStop(0, "rgba(" + c + "," + Math.min(1, b.k).toFixed(3) + ")");
    grad.addColorStop(0.45, "rgba(" + c + "," + (Math.min(1, b.k) * 0.35).toFixed(3) + ")");
    grad.addColorStop(1, "rgba(" + c + ",0)");
    g.fillStyle = grad;
    // Three nested wedges: a wide faint skirt, the body, a narrow bright core — soft across the beam, not a hard cone.
    for (const wedge of BEAM_WEDGES) {
      g.globalAlpha = wedge.alpha;
      g.beginPath(); g.moveTo(s.x, s.y);
      g.lineTo(s.x + (b.dx * wedge.cos + b.dy * wedge.sin) * b.len, s.y + (b.dy * wedge.cos - b.dx * wedge.sin) * b.len);
      g.lineTo(s.x + (b.dx * wedge.cos - b.dy * wedge.sin) * b.len, s.y + (b.dy * wedge.cos + b.dx * wedge.sin) * b.len);
      g.closePath(); g.fill();
    }
    g.globalAlpha = 1;
  }
  // The star flare of a hard point source: six fixed spokes through the glint, the longest horizontal (the
  // shield's curvature stretches that way), fading to nothing at their tips.
  const STAR = [[0, 1], [Math.PI, 1], [0.52, 0.55], [0.52 + Math.PI, 0.55], [2.62, 0.55], [2.62 + Math.PI, 0.55]].map(([angle, length]) => ({
    dx: Math.cos(angle), dy: Math.sin(angle), length,
  }));
  function _star(g, s) {
    const c = Math.round(s.rgb[0]) + "," + Math.round(s.rgb[1]) + "," + Math.round(s.rgb[2]);
    const a = Math.min(1, s.star.k);
    for (const spoke of s.star.short ? SHORT_RAYS : STAR) {
      const len = s.star.len * spoke.length, ex = s.x + spoke.dx * len, ey = s.y + spoke.dy * len;
      const grad = g.createLinearGradient(s.x, s.y, ex, ey);
      grad.addColorStop(0, "rgba(" + c + "," + a.toFixed(3) + ")");
      grad.addColorStop(1, "rgba(" + c + ",0)");
      g.strokeStyle = grad; g.lineWidth = Math.max(1.5, s.r * 0.08);
      g.beginPath(); g.moveTo(s.x, s.y); g.lineTo(ex, ey); g.stroke();
    }
  }

  function _paint(m, g = _ctx, w = _w, h = _h, paths = _paths, clear = true) {
    if (clear) g.clearRect(0, 0, w, h);
    g.globalCompositeOperation = "lighter";
    const base = Math.min(w, h);
    // Sky haze along the brow (daylight only): the top of the shield mirrors the sky.
    if (m.haze > 0.004) {
      const grad = g.createLinearGradient(0, 0, 0, h * 0.45);
      grad.addColorStop(0, "rgba(200,215,235," + m.haze.toFixed(3) + ")");
      grad.addColorStop(1, "rgba(200,215,235,0)");
      g.fillStyle = grad; g.fillRect(0, 0, w, h * 0.45);
    }
    // Fresnel rim sheen: a band along the port edge, brightest on the sun's side, fading across to the far side.
    if (m.rim && paths) {
      const R = Math.hypot(w, h) * 0.5, cx = w / 2, cy = h / 2;
      const grad = g.createLinearGradient(cx + m.rim.dx * R, cy + m.rim.dy * R, cx - m.rim.dx * R, cy - m.rim.dy * R);
      const c = Math.round(m.rim.rgb[0]) + "," + Math.round(m.rim.rgb[1]) + "," + Math.round(m.rim.rgb[2]);
      grad.addColorStop(0, "rgba(" + c + "," + Math.min(1, m.rim.k).toFixed(3) + ")");
      grad.addColorStop(0.55, "rgba(" + c + "," + (m.rim.k * 0.25).toFixed(3) + ")");
      grad.addColorStop(1, "rgba(" + c + "," + (m.rim.k * 0.06).toFixed(3) + ")");
      g.strokeStyle = grad; g.lineWidth = base * 0.07; g.stroke(paths.rim);
    }
    // The sun and its ghost, then the lamps (drawn wider than tall: the shield curves most horizontally).
    if (m.rays) _rays(g, m.rays);
    if (m.sun) _glow(g, m.sun.x, m.sun.y, m.sun.r * (0.8 + 0.2 * m.bloom), m.sun.k, m.sun.rgb, 2.4, m.bloom);
    if (m.ghost) _glow(g, m.ghost.x, m.ghost.y, m.ghost.r, m.ghost.k, m.ghost.rgb, 1.8, 0);
    for (const s of m.glints) { if (s.beam) _beam(g, s); if (s.star) _star(g, s); _glow(g, s.x, s.y, s.r, s.k, s.rgb, 2.0, m.bloom); }
    // Chromatic fringe at the rim: the lens splits the rim's light, magenta outside and cyan inside the edge.
    if (m.fringe > 0.004 && paths) {
      g.lineWidth = Math.max(1.5, base * 0.006);
      g.strokeStyle = "rgba(255,70,150," + (m.fringe * 0.7).toFixed(3) + ")"; g.stroke(paths.out);
      g.strokeStyle = "rgba(70,200,255," + m.fringe.toFixed(3) + ")"; g.stroke(paths.inn);
    }
    g.globalCompositeOperation = "source-over";
  }

  // One authority for both the folded shader and CSS fallback. A cached SVG map
  // must not leave world refraction running after LOW, budget shedding or exit.
  function _syncBend(on) {
    if (on === _bendActive) return;
    _bendActive = on;
    if (!document.body) return;
    if (on) document.body.setAttribute("data-visor-bend-active", "1");
    else document.body.removeAttribute("data-visor-bend-active");
  }

  // The projection the last paint used (fov, eye, tgt, roll), copied: G's camera arrays are mutated in place.
  const _view = new Float64Array(8).fill(NaN);
  function _viewVals(s, i) {
    if (i === 0) return +s.fov || 0;
    if (i === 7) return +s.roll || 0;
    const v = i < 4 ? s.eye : s.tgt;
    return v ? +v[(i - 1) % 3] || 0 : 0;
  }
  function _keepView(s) { for (let i = 0; i < 8; i++) _view[i] = _viewVals(s, i); }
  function _viewMoved(s) {
    if (!s) return false;
    for (let i = 0; i < 8; i++) if (_viewVals(s, i) !== _view[i]) return true;
    return false;
  }

  /** Once per rendered frame (game.js render, just before Droplets.tick). on: an onboard camera, racing, not photo mode. dt 0 = paused
   *  (the last paint stays). vs is unused today (kept for the airflow/heat ideas); reduced: prefers-reduced-motion. */
  function tick(dt, on, vs, reduced) {
    const helmet = _helmet();
    if (!helmet) { VisorLight.unblock(); _syncBend(false); _syncBudget(0); _show(false); return; }
    const visor = _opt("visor", "off");
    const quality = _opt("visorQuality", "auto");
    const resized = visor !== "off" && _size();
    _port(visor);                                              // OFF clears the aperture without measuring the viewport
    const changed = _syncBudget(visor !== "off" && on ? Math.max(_pressureBudget(), quality === "low" ? 1 : 0) : 0);
    if (visor === "off" || !on || _fxLow() || _shed) { if (visor === "off" || !on) VisorLight.unblock(); _syncBend(false); _show(false); return; }
    const budget = BUDGETS[_budget];
    // The world filter is independent of the reflection canvas, including on resize.
    const t2 = typeof performance !== "undefined" && performance.now ? performance.now() : 0;
    const refraction = _budget < 2 ? _opt("visorRefraction", "off") : "off";
    if (BEND[refraction]) {
      _bend(refraction);
    }
    _syncBend(!!BEND[refraction] && !!bendField.data && _bendW === _w && _bendH === _h);
    if (t2 && _bendActive && !_stats.msBend) _stats.msBend = r2(performance.now() - t2);
    const level = LEVEL[_opt("visorReflections", "light")] || 0;
    if (!(level > 0)) { _show(false); return; }
    // Bin the world occluders a slice per frame while reflections paint (worldIndex, #7885).
    const held = _G && _G.track && _G.track._lightOccluders;
    if (held && held.cells === null) warmWorld(held, 2);   // a null-cells index exists only once TrackGeom has built one
    const t1 = typeof performance !== "undefined" && performance.now ? performance.now() : 0;
    const newSizeOrCanvas = resized || !_looked;
    if (!_acquire()) return;
    if (t1 && !_stats.msLookup) _stats.msLookup = r2(performance.now() - t1);
    _syncBlend(t1 || Date.now());
    const moving = motionCadence(dt);
    const requestedHz = quality === "high" || (quality !== "low" && moving) ? 30 : HZ;
    const hz = _paintHz = Math.min(reduced ? HZ_REDUCED : requestedHz, _budget ? budget.hz : 30);
    _acc += dt > 0 ? dt : 0;
    // Paused, the world still reprojects on a camera edit (Helmet FOV, tuner offsets): follow it once (#8165).
    if (!(dt > 0) && !_settingsDirty && _viewMoved(readScene())) _settingsDirty = true;
    if (!newSizeOrCanvas && _acc < 1 / hz && !(!(dt > 0) && _settingsDirty)) return;
    if (!(dt > 0) && !newSizeOrCanvas && !changed && !_settingsDirty) return;              // a paused profile change still refreshes once
    _settingsDirty = false;
    const visibilityDt = dt > 0 ? Math.min(0.1, _acc) : 0;
    _acc = newSizeOrCanvas || changed || !_budget ? 0 : _acc % (1 / hz); // preserve reduced cadence without catch-up paints
    const t0 = typeof performance !== "undefined" && performance.now ? performance.now() : 0;
    const scene = readScene();
    if (!scene) { _show(false); return; }                       // nothing to light the shield: keep the layer hidden
    _keepView(scene);
    const fringe = FRINGE[refraction] || 0;
    const beams = budget.beams ? _beams() : 0;
    const tune = typeof LightTune !== "undefined" ? LightTune.LT : null;
    let m;
    try {
      m = lightMap(scene, _w, _h, { level, fringe, smoke: visor === "smoke", tint: visor === "smoke" ? _lens : null,
        bloom: Number.isFinite(tune?.bloomMul) ? tune.bloomMul : 1, glare: Number.isFinite(tune?.glareStr) ? tune.glareStr : 0.12, beams, glintLimit: budget.glints, style: _opt("visorLightStyle", "classic"),
        visibilitySamples: _budget ? 1 : quality === "high" ? 9 : 5, smoothVisibility: true, visibilityDt });
      publishLightField(m, scene, _w, _h);
      // With the sun behind the driver and no visible lamps, only the sky gradient remains.
      // Its pixels depend on sky brightness and viewport size, even as the helmet moves.
      const hazeOnly = !m.sun && !m.rim && !m.glints.length && m.fringe <= 0.004;
      if (hazeOnly && m.haze <= 0.004) { _show(false, true); return; }
      _show(true);
      const hazeAlpha = hazeOnly ? m.haze.toFixed(3) : null;
      if (hazeOnly && hazeAlpha === _lastHaze && _lightValid) return;
      _lastHaze = hazeAlpha;
      _paint(m);
      _lightValid = true;
    } catch (e) {
      // Cosmetic layer: a bad frame (a non-finite gradient, a hook mid-rebuild) must never take the render loop
      // down with it. Clear the glass, say so once, and try again next tick.
      _lightValid = false; clearLightField();
      if (!_stats.errors++) Log.warn("game", "VisorOptics: paint skipped — " + (e && e.message ? e.message : e));
      if (_ctx) _ctx.clearRect(0, 0, _w, _h);
      return;
    }
    _stats.ticks++; _stats.paints++;
    _stats.glints = m.glints.length; _stats.sun = m.sun ? r2(m.sun.k) : 0; _stats.rim = m.rim ? r2(m.rim.k) : 0;
    _stats.lamp = m.glints.length ? r2(m.glints[0].k) : 0;
    if (t0) { const ms = performance.now() - t0; _stats.msLast = ms; _stats.msSum += ms; if (ms > _stats.msMax) _stats.msMax = ms; }
  }

  /** Probe / test surface: paint counts, CPU ms per paint and the last map's headline intensities. */
  function stats() {
    return { shown: _shown, shed: _shed, budget: BUDGETS[_budget].name, paintHz: _shown ? _paintHz : 0, w: _w, h: _h, ticks: _stats.ticks, paints: _stats.paints, msLast: r2(_stats.msLast), msMax: r2(_stats.msMax),
             msAvg: _stats.paints ? r2(_stats.msSum / _stats.paints) : 0, glints: _stats.glints, sun: _stats.sun, rim: _stats.rim, lamp: _stats.lamp,
             port: !!_portKey, bend: _bendLevelBuilt, blend: _blend, msBend: _stats.msBend, msLookup: _stats.msLookup, msVisibility: r2(VisorLight.counters.msVisibility), visibilityRays: VisorLight.counters.visibilityRays, visibilityCandidates: VisorLight.counters.visibilityCandidates, errors: _stats.errors };
  }
  // Only a visible race HUD owns the lens. These are also the CSS fallback gates.
  const lensFrame = { bend: null, water: null, light: null, revision: 0, additive: false };
  let _frameHud = null, _frameDrops = null;
  function frameLens() {
    const water = typeof Droplets !== "undefined" && typeof Droplets.waterLens === "function" ? Droplets.waterLens() : null;
    // Helmet keeps today's gate. Cockpit, hood and T-cam publish water only when lensWaterHi built a field;
    // with no field this returns null on the same line the helmet selector used to.
    // A dry frame with nothing on the lens returns before the selector match (#11671 C1a): both gates below need
    // water, or the helmet attribute with a bend or a shown layer.
    const body = document.body, helmetCam = body.hasAttribute("data-helmet-cam");
    if (!water && (!helmetCam || (!_bendActive && !_shown))) return null;
    // ONE selector match per present (#10711 F6): the helmet gate is the HUD gate plus the attribute.
    const hudUp = body.matches("body:not(.bc-on,.watch-controls-on,.hud-hidden,.pc-uihidden)");
    const helmet = hudUp && helmetCam;
    if (!helmet && (!water || !hudUp)) return null;
    if (_frameHud && _frameHud.isConnected === false) _frameHud = null;
    if (_frameDrops && _frameDrops.isConnected === false) _frameDrops = null;
    const hud = _frameHud || (_frameHud = document.getElementById("hud"));
    if (!hud || hud.hidden) return null;
    const drops = _frameDrops || (_frameDrops = document.getElementById("fx-droplets"));
    lensFrame.bend = helmet && _bendActive ? bendField : null;
    lensFrame.water = water;
    // Draining drops remain between the world and the reflected light.
    lensFrame.light = helmet && _shown && _lightValid && (!drops || drops.hidden) ? _cv : null;
    lensFrame.revision = _stats.paints;
    lensFrame.additive = _blend === "add";
    return lensFrame.bend || lensFrame.water || lensFrame.light ? lensFrame : null;
  }
  function folded(on) {
    if (_folded === on) return;
    _folded = on;
    document.body.toggleAttribute("data-visor-folded", !!on);
    document.body.toggleAttribute("data-visor-light-folded", on === 2);
  }
  function clear() { _cameraSampled = false; _motionHold = 0; VisorLight.resetCoverage(); VisorLight.unblock(); _syncBend(false); folded(false); _syncBudget(0); _show(false); }

  /** Live scene snapshot for __apex.visorScene — keeps apex.js a one-line delegate. */
  function sceneFromG(G) {
    const tune = typeof LightTune !== "undefined" ? LightTune.LT : null;
    const scene = VisorLight.liveScene;
    scene.eye = G.camEye; scene.tgt = G.camTgt;
    scene.fov = G.lens && G.lens.fovY > 0 ? G.lens.fovY * 180 / Math.PI : G.camFov;
    scene.roll = G.camRoll || 0;
    scene.sunDir = G.frame.sunDir; scene.sunColor = G.frame.sunColor;
    scene.exposure = G.frame.exposure != null ? G.frame.exposure : 1;
    scene.ambientSky = G.frame.ambientSky; scene.lights = G.frame.lights;
    scene.tailStart = G.frame.tailStart; scene.floodEmit = G._lastFloodEmit;
    scene.fogDensity = (G.frame.fogDensity || 0) * (tune?.fogDensityMul ?? 1);
    scene.fogHeight = tune?.fogHeight ?? G.frame.fogHeight ?? 0;
    scene.track = G.track;
    scene.occluder = VisorLight.occluder();
    return scene;
  }

  // Freeze the rendered camera/light values before asynchronous GPU readback.
  function captureSnapshot(G) {
    const source = sceneFromG(G), tune = typeof LightTune !== "undefined" ? LightTune.LT : null;
    const scene = Object.defineProperty(JSON.parse(JSON.stringify(source)), "track", { value: source.track });
    return { scene, bloom: tune?.bloomMul ?? 1, glare: tune?.glareStr ?? .12 };
  }

  // Photo-only additive light, after scene readback and before cropping. No helmet
  // DOM, saved preferences, animation cadence or cached driving lens is changed.
  function captureLight(canvas, G, opts = {}) {
    const level = LEVEL[opts.level] || 0;
    if (!level) return null;
    const g = canvas.getContext("2d"), w = canvas.width, h = canvas.height;
    if (!g || !w || !h) throw new Error("Visor photo lighting is unavailable");
    const snapshot = opts.snapshot || captureSnapshot(G);
    // Free-camera shots retain world occlusion, not a cached cockpit-only blocker.
    const scene = snapshot.scene;
    const m = lightMap(scene, w, h, { level, beams: BEAMS[opts.beams] ?? 1, style: opts.style || "classic",
      bloom: snapshot.bloom, glare: snapshot.glare, visibilitySamples: 9 });
    // The rim sheen and fringe trace the helmet's eye port: a photo from the HELMET seat only
    // (opts.helmet). Any other angle gets the glints and beams with no port outline (#6397).
    // The SAVED shape, never _shape: that is the last helmet frame's, stale after a Chase frame (#8172).
    const base = Math.min(w, h), shape = opts.shape || _savedShape();
    const paths = opts.helmet && typeof Path2D === "function" ? { rim: new Path2D(portPath(w, h, base * .03, shape)),
      out: new Path2D(portPath(w, h, base * .006, shape)), inn: new Path2D(portPath(w, h, base * .014, shape)) } : null;
    g.save();
    try { _paint(m, g, w, h, paths, false); } finally { g.restore(); }
    return copyLightMap(m);
  }
  // The helmet's eye-port bezel painted into a HELMET photo: the live --visor-port layer is DOM,
  // so a canvas readback never carries it. Same two layers as portImage: a soft inner falloff, then the edge.
  function capturePort(canvas, opts = {}) {
    const g = canvas.getContext("2d"), w = canvas.width, h = canvas.height;
    if (!g || !w || !h || typeof Path2D !== "function") return false;
    const shape = opts.shape || _savedShape(), soft = Math.max(4, w * 0.02), sharp = Math.max(1.2, w * 0.004);
    const frame = "M-400,-400H" + (w + 400) + "V" + (h + 400) + "H-400Z";
    g.save();
    try {
      g.fillStyle = "#07070c";
      for (const [inset, alpha, blur] of [[soft * 0.9, 0.55, soft], [0, 0.93, sharp]]) {
        if ("filter" in g) g.filter = "blur(" + r2(blur) + "px)";
        g.globalAlpha = alpha; g.fill(new Path2D(frame + portPath(w, h, inset, shape)), "evenodd");
      }
    } finally { g.restore(); }
    return true;
  }

  // camBasis / projectDir (VisorLight) and LEVEL / FRINGE stay module-private: no js/ or test reader used public forms.
  const { sunFacing, lampAdapt, peekGlintPool, peekCoverage } = VisorLight;
  return { bind, setCockpitOccluder, tick, clear, captureLight, capturePort, captureSnapshot, lightField, frameLens, folded, stats, blendMode, lightMap, sunFacing, lampAdapt, portPath, portBox, portImage, tintRGB, BEAMS, MAX_GLINTS, sceneFromG, peekGlintPool, peekCoverage };
})();
Object.freeze(VisorOptics);
