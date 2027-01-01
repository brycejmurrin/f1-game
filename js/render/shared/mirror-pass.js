/* Apex 26 — HUD rear-view mirror and broadcast picture-in-picture.
   Render before the main begin(): present() uses the last main pass matrices.
   GLX, TLX and WGX share one inset target between the rear camera (flipped)
   and the broadcast subject (unflipped). CSS places the frame; this pass
   measures it and draws the world and cars through the supplied callbacks.
   MIRROR AUTO selects onboard views. Tapping the frame or chip collapses or
   restores it for the session. Performance tiers reduce resolution, reach
   and update rate while preserving the player's setting. */
"use strict";

const MirrorPass = (function () {
  const MODES = ["auto", "on", "off"];
  // AUTO's views: the ones with no view of the road behind at all.
  const ONBOARD = { cockpit: 1, hood: 1, tcam: 1, helmet: 1 };
  // The views that already look back (CamFeel's LOOKBACK_SKIP): no mirror in any mode, countdown included (#15253).
  const AFT = { rear: 1, reverse: 1 };
  const H_FOV = 56 * Math.PI / 180;   // horizontal; the vertical follows the rect's aspect
  const NEAR = 0.5, FAR = 700;
  const len3 = (x, y, z) => Math.sqrt(x * x + y * y + z * z);   // V8 allocates on 3-arg Math.hypot (#7478)
  // QUALITY LADDER. The mirror is never hidden for performance — a player
  // with MIRROR on and GRAPHICS: LOW (PerfGov tier 4) saw no mirror at all
  // under the first rule — it steps down instead:
  //   full  a healthy desktop: the world out to 280 m, every frame. Audit #8:
  //         instEvery:2 freezes instanced prop cull/upload on odd frames
  //         (cars + chunked world still every frame) via frame.mirrorFreezeInstanced;
  //         apex26.mirrorInstEvery=1 restores a full re-cull every frame.
  //   lite  a phone (gfx.isMobile) or governor tier 1: every frame, but no
  //         instanced prop batches (a second frustum re-culls and re-uploads
  //         every pack each frame), a LITE_CULL (120 m) radius, rivals within it, a target
  //         at 60% of the frame's pixels (the composite filters it up).
  //   low   tier 2-3: lite at half rate and half resolution.
  //   min   tier 4+ (GRAPHICS: LOW pins 4): a third of the frame rate, 40%.
  // Every frame is the default because a half-rate mirror reads as LAG.
  // NO RUNG draws building glass or water: drawWorldMeshes (game.js) draws them only when
  // frame.mirrorLite === undefined, i.e. outside the mirror (#5777 R14). Letting the full rung
  // draw them is a parked desktop look change, not a fix.
  // A stored A/B knob as a number: NaN when unset, empty or storage throws (each caller keeps its default).
  function storedInt(key) {
    let s = null;
    try { s = localStorage.getItem(key); } catch (_) { /* no storage */ }
    return s == null || s === "" ? NaN : +s;
  }
  const _ie = storedInt("apex26.mirrorInstEvery");
  const _instEvery = _ie > 0 ? Math.min(4, Math.max(1, _ie | 0)) : 2;
  // THE MIRROR'S LAMP BUDGET (TLX perf hunt E9). At night the inset ran the
  // full per-chunk lamp loop (up to LightBudget.CHUNK = 24 per fragment) at 2x
  // supersampling, and re-ranked every baked lamp from its own eye each frame.
  //   GPU: frame.mirrorLampCap caps each chunk's lamp list (nearest-first, so
  //        the cap keeps a chunk's nearest lamps) — read by tsl-lit only, so
  //        GLX / WGX draw the mirror as before.
  //   CPU: the re-rank (FrameLights.viewLights) is reused while the eye stays
  //        within RERANK_M of the last rank, the aim within ~2 deg, for at most
  //        RERANK_EVERY mirror frames. A held frame keeps the rank but not the
  //        colour: it re-asks viewLights from the held eye, a re-tint (#9435),
  //        so lamp colour, flicker and this frame's tail-lights are always fresh.
  // apex26.tlxMirLampCap: unset = 8, "0" = the cap off (the full ranked
  // set on every backend), 1..48 = that cap. The list handed to the pass
  // is shortened to the cap, so GLX / WGX / TLX all break their lamp loop
  // there; tsl-lit also reads it as the per-chunk cap.
  const _lc = storedInt("apex26.tlxMirLampCap");
  const _lampCap = _lc >= 0 ? Math.min(48, _lc | 0)
    : (typeof LightBudget !== "undefined" && LightBudget.MIRROR > 0) ? LightBudget.MIRROR : 8;
  // Align with FrameLights' distance/time budget (5 m / ~100 ms): holding here
  // means the mirror often never calls viewLights, and when it does _rankSet
  // reuses the view heap. Was 2 m / 4 frames — at 60 m/s that still re-ranked
  // every other frame on top of the forward cull.
  const RERANK_M = 5, RERANK_EVERY = 8, RERANK_AIM_COS = 0.9994;
  const LITE_CULL = 120;
  // A historical seven-position Monza sweep set the lite budget at 120 m. That sweep included
  // an entire ~51k-triangle road. TLX now submits visible index ranges of the same marked ribbon.
  const QUALITY = [
    { name: "full", lite: false, res: 1.0, ss: 2, cull: 280, reach: 260, every: 1, instEvery: _instEvery },
    { name: "lite", lite: true,  res: 0.6, ss: 2, cull: LITE_CULL, reach: Math.min(140, LITE_CULL), every: 1, instEvery: 1 },
    { name: "low",  lite: true,  res: 0.5, ss: 1, cull: Math.min(150, LITE_CULL), reach: Math.min(120, LITE_CULL), every: 2, instEvery: 1 },
    { name: "min",  lite: true,  res: 0.4, ss: 1, cull: Math.min(120, LITE_CULL), reach: Math.min(100, LITE_CULL), every: 3, instEvery: 1 },
  ];
  const EYE_UP = 1.05;                // helmet height above the road surface
  const LOOK_M = 20, LOOK_DROP = 0.75; // aim 20 m back, dipped ~2° toward the road
  // ms between #hud-mirror layout reads — on the CLOCK, not a frame count
  // (docs/notes/PERF-FINDINGS.md §2n: 30 frames was ~0.5 s at 60 fps and
  // 0.25 s at 120, and never at all on a software frame that runs at 1 Hz).
  const MEASURE_MS = 500;
  const nowMs = () => (typeof performance !== "undefined" && performance.now ? performance.now() : Date.now());
  const byDistance = (a, b) => a.distance - b.distance;
  // SUPERSAMPLED, then mip-filtered down by the composite (every backend builds
  // the target's mip chain after the pass). A small image with no anti-aliasing
  // of its own shimmers as the car moves — kerb stripes, fences, grandstand
  // rows and the sun disc when it is behind the car fall between pixels from
  // frame to frame: the "flashy" mirror reported from a phone. The fragments
  // are cheap at this size (a phone's frame is ~8k pixels; the mirror's cost is
  // its draw calls), so the rungs keep their draw-distance / cadence savings and
  // resolution buys the steadiness. MAX_W/MAX_H (or gfx.mirrorMax) is the
  // backend's own clamp, kept to aspect here (a per-axis clamp stretches it).
  const SS = 2, MAX_W = 1024, MAX_H = 512;
  // A RUNG HOLDS ~1.5 s before the governor may move it. On a phone the tier
  // moves on its own measurements, and every move swapped resolution, draw
  // distance and cadence at once — scenery popping in and out of the mirror,
  // reported as flashing. The first rung is taken at once (nothing to hold).
  const Q_DWELL = 90;

  let refreshMirrorTitle = () => {};

  function create(G, deps) {
    Log.info("game", "MirrorPass.create");
    const { drawWorldMeshes, drawCar, renderPosOf, playerAnchor, yawVisInterp, basisMat, carPaint, onModeChange } = deps;
    let mode = G.store.get("hudMirror", "auto");
    if (MODES.indexOf(mode) < 0) mode = "auto";

    const _view = new Float32Array(16), _proj = new Float32Array(16), _vp = new Float32Array(16);
    const _invVP = new Float32Array(16), _invProj = new Float32Array(16), _mat = new Float32Array(16);
    const _eye = [0, 0, 0], _tgt = [0, 0, 0], _up = [0, 1, 0];
    const _smp = { p: [0, 0, 0], t: [0, 0, 1], r: [1, 0, 0], hw: 7 };
    const _bank = { dy: 0, roll: 0 };
    const _P = [0, 0, 0], _F = [0, 0, 1], _R = [1, 0, 0], _U = [0, 1, 0];
    // Canvas fractions [x, y, w, h], top-left origin, of the #hud-mirror frame.
    let _rect = null, _measureAt = -Infinity, _shown = false, _frame = 0, _cars = 0, _drawn = 0;
    let _run = 0;   // consecutive FULL passes drawn since the last interruption: the freeze cadence (b._mirMats is only current inside a run)
    const _packEye = [0, 0, 0];
    let _packBx = 0, _packBz = 0, _packW = 0, _packH = 0;
    let _el = null, _canvas = null, _dead = false, _lastW = 0, _lastH = 0;
    // COLLAPSED: tapped away this session. Not persisted — the next page load
    // shows the mirror the setting asks for — and cleared by the MIRROR key.
    let _collapsed = false, _chip = null, _chipShown = false, _wired = false;
    let _bx = 0, _bz = -1;   // the mirror's look direction (the player's back), horizontal unit
    let _projFov = NaN, _projAspect = NaN;
    let _coneTan = 1;        // tan(horizontal half-FOV) of the pass in flight (pass())
    // FIELD LOD candidate pool (drawCarsLod): a pooled matrix, car and eye
    // distance squared per rival that survives the arc / behind-eye / cone tests.
    const _cMats = [], _cCars = [], _cD2 = [], _cKeep = [], _cPosed = [];
    let _q = QUALITY[0], _qi = -1, _qWant = -1, _qHeld = 0;
    // The frame's CSS box (measure()): the target is sized from THAT, not from
    // the render buffer, which the governor's dynamic resolution rescales every
    // few seconds on a phone — each rescale reallocated the mirror target.
    let _cssW = 0, _cssH = 0;
    let _preparation = null, _prepared = null;
    // THE PiP: the subject car and its TV shot (broadcast.js via G.setPip), the frame, its rect and CSS box.
    let _sub = null, _subMode = "tcam", _pipEl = null, _pipShown = false, _pipRect = null, _pipMeasureAt = -Infinity;
    let _pipCssW = 0, _pipCssH = 0;
    let pipMode = G.store.get("bcPip", "auto");
    if (MODES.indexOf(pipMode) < 0) pipMode = "auto";
    const _pipExtra = { bankDy: 0, noListener: true };
    // The frame fields the pass swaps, saved in one reused scratch (no per-frame object).
    const _sv = { viewProj: null, view: null, proj: null, invProj: null, invViewProj: null, eye: null, cullDist: 0, lite: undefined, freezeInst: undefined, sky: null, tune: undefined, lights: null, tailStart: 0, tailCount: 0, lampCap: undefined };
    let _instFreezeSkips = 0, _instRefresh = 0;
    const _aim = [0, 0, 0];   // the pass camera's ground-plane aim, for FrameLights.viewLights
    // E9's held re-rank: where and which way the last viewLights call ranked from,
    // and how many frames it has served.
    const _vlEye = [0, 0, 0], _vlAim = [0, 0, 0];
    const _capBuf = [];
    const _capRanks = [];
    let _vlAge = Infinity, _vlTrack = null, _vlSrc = null, _vlRanks = 0, _vlHeld = 0;
    function mirrorLights(frame) {
      if (typeof FrameLights === "undefined" || !FrameLights.viewLights) return null;
      const L = frame.lights;
      if (_lampCap > 0 && L && _vlAge < RERANK_EVERY && _vlTrack === G.track && _vlSrc === L) {
        const dx = _eye[0] - _vlEye[0], dy = _eye[1] - _vlEye[1], dz = _eye[2] - _vlEye[2];
        const al = Math.hypot(_aim[0], _aim[2]) * Math.hypot(_vlAim[0], _vlAim[2]) || 1;
        if (dx * dx + dy * dy + dz * dz < RERANK_M * RERANK_M
            && (_aim[0] * _vlAim[0] + _aim[2] * _vlAim[2]) / al > RERANK_AIM_COS) {
          // RANK HELD, COLOUR FRESH (#9435). Asked from the HELD eye and aim, viewLights sees no eye motion since
          // its rank (its standstill rule skips the age budget) and takes its reuse path: the same members in order,
          // re-tinted with this frame's LAMP LEVEL, flicker, warm-up and entry ramp, O(cap) and no heap rebuild.
          // Copying the held lamps and only refreshing the tail-lights left them up to RERANK_EVERY frames stale.
          // A null answer (the main view did not rank this frame) falls through to the rank below.
          const held = FrameLights.viewLights(frame, _vlEye, _vlAim);
          if (held) { _vlAge++; _vlHeld++; return held; }
        }
      }
      // viewLights reuses its heap while the rear eye stays inside FrameLights'
      // distance/time budget — so this call is usually a re-tint, not a rebuild.
      const vl = FrameLights.viewLights(frame, _eye, _aim);
      _vlAge = Infinity;
      if (!vl || !(_lampCap > 0)) return vl;
      _vlAge = 0; _vlRanks++;
      _vlTrack = G.track; _vlSrc = L;
      for (let i = 0; i < 3; i++) { _vlEye[i] = _eye[i]; _vlAim[i] = _aim[i]; }
      return vl;
    }
    // Only the small, unsorted list needs a local ranking when it fits
    // the main view's budget. The tail lights keep their order in both cases.
    function capMirrorLights(src, tailStart, tailCount) {
      if (!(_lampCap > 0) || !src) return null;
      const tc = tailCount | 0;
      const nRec = (src.length / 15) | 0;
      const ts = tc > 0 ? (tailStart | 0) : nRec;
      if (ts <= _lampCap) return null;
      for (let i = 0; i < ts; i++) {
        const offset = i * 15;
        const dx = src[offset] - _eye[0], dy = src[offset + 1] - _eye[1], dz = src[offset + 2] - _eye[2];
        const entry = _capRanks[i] || (_capRanks[i] = {});
        entry.offset = offset;
        entry.distance = dx * dx + dy * dy + dz * dz;
      }
      _capRanks.length = ts;
      _capRanks.sort(byDistance);
      let j = 0;
      for (let i = 0; i < _lampCap; i++) {
        const offset = _capRanks[i].offset;
        for (let k = 0; k < 15; k++) _capBuf[j++] = src[offset + k];
      }
      const tailFrom = ts * 15;
      const tailTo = Math.min(src.length, (ts + tc) * 15);
      for (let i = tailFrom; i < tailTo; i++) _capBuf[j++] = src[i];
      _capBuf.length = j;
      _capOut.tailStart = _lampCap; _capOut.tailCount = tc;
      return _capOut;   // scratch: read at once by pass(), never kept
    }
    const _capOut = { lights: _capBuf, tailStart: 0, tailCount: 0 };
    // THE SUN'S VIEW-DEPENDENT TERMS STAY OUT OF THE MIRROR (a phone report:
    // "still a little flashy … sun and shadows"). The mirror is a small target
    // with no anti-aliasing of its own (FXAA runs before its composite), so
    // the paint glint (12x), the metallic sparkle and the window flash alias
    // into sub-pixel on/off specks; and the cast-shadow map is fitted around
    // the FORWARD view, so looking back its edge sweeps the mirror as the car
    // moves. These four knobs are read off frame.tune by every backend's lit
    // upload (glx.js begin, wgx.js _writeFrame, tsl-lit updateFrame), so one
    // override on the mirror camera's frame reaches all three, and the main
    // pass re-uploads its own. A VIEW, not a copy: the four overrides as own
    // properties over the live tune as prototype, built once per source object,
    // so every other knob reads through to the table the LIGHTING tuner edits in
    // place. Copying all ~190 knobs (a dictionary-mode object) every mirror frame
    // cost ~46 µs to change four. Every consumer reads named properties only —
    // nothing enumerates frame.tune (no keys / for-in / JSON / Object.assign).
    const MIRROR_TUNE = { carSunGlint: 0, carSparkle: 0, windowSunFlash: 0, shadowStr: 0 };
    let _mirTune = null, _mirTuneSrc;

    // The target for a frame of cssW x cssH CSS px: device pixels at the BASE DPR
    // cap (CanvasCssSize.dprBase: 1.5 on a phone (isMobile), else 2) x the rung's
    // res (x the render scale, scaledRes) x SS. Deliberately NOT the main canvas's
    // cap: TLX's dprCapFor also takes GRAPHICS HIGH's and RESOLUTION MAX's boosts
    // (2 / 3), and the mirror ignores them because its x2 supersample covers the
    // gap (phone at HIGH: 1.5 x 0.6 x 2 = 1.8 px per CSS px against the main
    // view's 2.0; the boosted DPR would cost ~1.8x the pixels, #9568 m3). A flat
    // cap of 2 gave an iPhone (DPR 3) 1.78 times the lite rung's designed pixels. It reallocates
    // when the frame resizes, the rung changes or the main frame's scale moves.
    function targetSize(cssW, cssH, res, q) {
      const dpr = CanvasCssSize.dprBase(G.gfx && G.gfx.isMobile);
      res = scaledRes(res);
      const ss = (q || _q).ss || SS;
      let w = cssW * dpr * res * ss, h = cssH * dpr * res * ss;
      const m = (G.gfx && G.gfx.mirrorMax) || [MAX_W, MAX_H], k = Math.min(1, m[0] / (w || 1), m[1] / (h || 1));
      w = Math.round(w * k); h = Math.round(h * k);
      _sz[0] = w; _sz[1] = h;
      return _sz;
    }
    const _sz = [0, 0];
    // THE GOVERNOR'S RENDER SCALE (TLX perf hunt E2). PerfGov lowers the main
    // frame's resolution first and sheds tiers only at the scale floor, so a
    // GPU-bound desktop kept the "full" rung's 2x supersampled target while its
    // frame ran at 0.5-0.7: (2/scale)^2 texels per inset pixel. The rung's res
    // now follows the scale, never below the lite rung's (max(res*s, min(res,
    // lite)) leaves lite, low, min and the PiP exactly as they were; at scale 1
    // nothing changes). gfx.setRenderScale moves only past its 0.02 dead zone
    // and reallocates the main targets when it does, so this target
    // reallocates no more often than the frame's own (phones sit on lite).
    const LITE_RES = QUALITY[1].res;
    function scaledRes(res) {
      const g = G.gfx;
      const s = g && typeof g.getRenderScale === "function" ? +g.getRenderScale() : 1;
      return s > 0 && s < 1 ? Math.max(res * s, Math.min(res, LITE_RES)) : res;
    }
    function el() { return _el || (_el = document.getElementById("hud-mirror")); }
    function pipEl() { return _pipEl || (_pipEl = document.getElementById("bc-pip")); }
    function bcOn() { return document.body.classList.contains("bc-on"); }
    function chip() { return _chip || (_chip = document.getElementById("hud-mirror-chip")); }
    function paintMirrorTitle() {
      const e = el();
      if (!e) return;
      const k = typeof CamModes !== "undefined" && CamModes.keyTip ? CamModes.keyTip("mirror") : "";
      e.title = k ? `Hide mirror (${k})` : "Hide mirror";
    }
    refreshMirrorTitle = paintMirrorTitle;
    // Tap the mirror: collapse it; tap the chip: bring it back. Wired once, on
    // the first frame the elements exist (index.html owns both).
    function wire() {
      if (_wired) return;
      const e = el(), c = chip();
      if (!e || !c || !e.addEventListener) return;
      _wired = true;
      paintMirrorTitle();
      e.addEventListener("click", () => { _collapsed = true; _measureAt = -Infinity; });
      c.addEventListener("click", () => { _collapsed = false; _measureAt = -Infinity; });
      // A rotation or resize moves the frame NOW; the MEASURE_MS clock alone
      // painted the old rect for up to half a second after a phone turned.
      const remeasure = () => { _measureAt = -Infinity; _pipMeasureAt = -Infinity; };
      // Watch can hide the frame without resizing the window. Drop its cached viewport too.
      const pip = pipEl();
      if (pip && typeof ResizeObserver !== "undefined") new ResizeObserver(remeasure).observe(pip);
      if (globalThis.window?.addEventListener) {
        window.addEventListener("resize", remeasure);
        window.addEventListener("orientationchange", remeasure);
      }
    }
    if (G.store && typeof G.store.subscribe === "function") {
      G.store.subscribe((ch) => { if (!ch || ch.key === "keys" || ch.key === null) paintMirrorTitle(); });
    }
    function canvasEl() { return _canvas || (_canvas = document.getElementById("game")); }

    function softGpu() {
      const g = G.gfx;
      return !!(g && typeof g.softPresent === "function" && g.softPresent());
    }
    function camId() {
      const list = typeof CamModes !== "undefined" ? CamModes.CAM_MODES : null;
      const m = list && list[G.camMode];
      return m ? m.id : "chase";
    }
    // Is the mirror wanted this frame? The race only — the countdown's start
    // lights hang in the same centre column — never under a debug / photo
    // camera, with the HUD hidden, or while LOOK BACK, REAR CAM or REVERSE
    // already shows the road behind full-screen. Never for performance (QUALITY scales it instead);
    // AUTO alone skips a SOFTWARE renderer, where a second world pass is
    // seconds a frame (and every CI run would pay it in the cockpit default).
    // An immersive XR session: presentXR drops the post chain that composites the
    // mirror, and #hud-mirror is not in the headset — the pass would be a whole
    // world render (+25 % of the stereo pair's prop triangles) nobody sees.
    const xrOn = () => typeof XrBoot !== "undefined" && !!XrBoot.comfort && XrBoot.comfort();
    // The guards both second passes share: a gfx with mirrorBegin, alive, in the
    // race (or the countdown when countOk), a track, no debug camera, HUD up.
    function secondPassOk(countOk) {
      const g = G.gfx;
      if (!g || typeof g.mirrorBegin !== "function" || _dead) return false;
      if (G.state !== "race" && !(countOk && G.state === "count")) return false;
      if (!G.track || G.dbgCam) return false;
      return !document.body.classList.contains("hud-hidden");
    }
    function wanted(preparing) {
      if (mode === "off" || xrOn()) return false;
      if (bcOn()) return false;   // a WATCH: the TV picture has no mirror (T-CAM is one of the director's shots); the PiP owns the target
      if (!secondPassOk(preparing) || !G.player) return false;
      const cam = camId(), held = typeof Input !== "undefined" && !!Input.lookingBack && Input.lookingBack();
      if (AFT[cam] || (typeof CamFeel !== "undefined" ? CamFeel.shouldLookBack(cam, held) : held)) return false;
      if (mode === "on") return true;
      return !!ONBOARD[cam] && !softGpu();
    }

    // The PiP is wanted: a WATCH with a subject still running, the race, no debug
    // camera, the HUD up; AUTO skips a software renderer (a second world pass).
    function pipWanted() {
      if (pipMode === "off" || !_sub || _sub.retired || !bcOn() || xrOn()) return false;
      if (!secondPassOk(false)) return false;
      return pipMode === "on" || !softGpu();
    }

    // A frame's rect as canvas fractions. Both rects are getBoundingClientRect,
    // so the HUD's CSS zoom is in both or neither (js/ui/css-zoom.js).
    function rectOf(e) {
      const c = canvasEl();
      if (!e || !c) return null;
      const er = e.getBoundingClientRect(), cr = c.getBoundingClientRect();
      if (!(er.width > 4 && er.height > 4 && cr.width > 0 && cr.height > 0)) return null;
      return [(er.left - cr.left) / cr.width, (er.top - cr.top) / cr.height, er.width / cr.width, er.height / cr.height];
    }
    function checkDead() {
      const st = G.gfx && G.gfx.mirrorState ? G.gfx.mirrorState() : null;
      _dead = !!(st && st.dead);   // a backend that failed its target latches off
    }
    function measure() {
      checkDead();
      _rect = rectOf(el());
      if (_rect) { const er = el().getBoundingClientRect(); _cssW = er.width; _cssH = er.height; side(er); }
    }
    // THE RADIO CARD BESIDE THE MIRROR, not under it. Right of the frame is the
    // widest free strip at that height on a landscape screen (the map and gap
    // readouts own the left, 844x390: ~280px right vs ~230px left). The strip
    // ends at the right column: the pause button's column always (the sector
    // box that hangs under it comes and goes, and is ~10px wider), the cam
    // button only where it shares the card's rows (BROADCAST, mirror at the
    // very top). Published in SCREEN px — css/hud.css divides by the card's
    // own zoom — and only when a card fits; otherwise the card stacks under
    // the mirror (--mir-bot).
    const SIDE_MIN = 190, SIDE_GAP = 8, SIDE_ROWS = 96;
    let _sideFits = null, _sideX = "", _sideW = "";   // what side() last wrote (null: unknown)
    function side(er) {
      const b = document.body;
      // The layout viewport the rects below are measured in (GameHud.vp, the ICB), not inner* (#5201).
      let right = typeof GameHud !== "undefined" && GameHud.vp ? GameHud.vp()[0] - 10 : typeof innerWidth === "number" ? innerWidth - 10 : 0;
      const pause = document.getElementById("pausebtn"), cam = document.getElementById("btn-cam");
      const sec = document.getElementById("hud-sectors");
      const box = (n) => (n && !n.hidden && n.getBoundingClientRect ? n.getBoundingClientRect() : null);
      const p = box(pause), c = box(cam), s = box(sec);
      // Only what is RIGHT of the frame: the sector box can cross to the left column.
      const past = (r) => r && r.width > 0 && r.left > er.right;
      if (past(p)) right = Math.min(right, p.left - 12);
      if (past(s)) right = Math.min(right, s.left);
      if (past(c) && c.bottom > er.top) right = Math.min(right, c.left);
      const x = er.right + SIDE_GAP;
      // THE TOUCH DOCKS END THE STRIP TOO. The cockpit's right dock reaches the
      // mirror's rows on a landscape phone (BOOST at y 72 on 844x390), and the
      // card was published straight across it (survey: #announce [500,66 223x65]
      // over #btn-boost [603,72]) — the same defect js/ui/hud.js radioTopSlot
      // fixed for the top row. The card's rows are the mirror's top down by the
      // card's own height (at least SIDE_ROWS while it is hidden); a group in
      // them that reaches past the slot's start ends the strip at its left edge,
      // one that already covers the start leaves no slot (the card stacks).
      const ann = box(document.getElementById("announce"));
      const rowsB = er.top + Math.max(er.height, SIDE_ROWS, ann ? ann.height : 0);
      for (const d of [document.getElementById("dock-left"), document.getElementById("dock-right")]) {
        for (const g of (d && d.children) || []) {
          const r = g.getBoundingClientRect ? g.getBoundingClientRect() : null;
          if (r && r.width > 0 && r.height > 0 && r.top < rowsB && r.bottom > er.top && r.right > x) right = Math.min(right, r.left);
        }
      }
      const w = right - SIDE_GAP - x;
      const fits = w >= SIDE_MIN;
      // Compare before writing: a <body> class or custom-property write
      // invalidates style page-wide even when the value is the same.
      if (fits !== _sideFits) { _sideFits = fits; b.classList.toggle("hud-mirror-side", fits); }
      if (fits && b.style) {
        const sx = x.toFixed(1) + "px", sw = w.toFixed(1) + "px";
        if (sx !== _sideX) { _sideX = sx; b.style.setProperty("--mir-side-x", sx); }
        if (sw !== _sideW) { _sideW = sw; b.style.setProperty("--mir-side-w", sw); }
      }
    }

    // The player's (or a rival's) grounded basis: interpolated world position,
    // road height and bank, road tangent yawed by the drawn yawVis — the body
    // loop's own maths less the cosmetic suspension (bodyAttitude integrates
    // springs; a second update per frame would run them at twice the rate).
    // U = R × F is the in-race handedness (det −1, see basisMat in game.js).
    function pose(c) {
      const track = G.track;
      const pa = playerAnchor(c);
      const cS = pa.cS, cX = pa.cX;
      Tracks.sample(track, cS, _smp);
      const t = _smp.t, r = _smp.r;
      let l = len3(t[0], t[1], t[2]) || 1; t[0] /= l; t[1] /= l; t[2] /= l;
      l = len3(r[0], r[1], r[2]) || 1; r[0] /= l; r[1] /= l; r[2] /= l;
      const rp = renderPosOf(c);
      const bank = Tracks.banking(track, cS, cX, _bank);
      _P[0] = rp.world ? rp.x : _smp.p[0] + r[0] * cX;
      _P[2] = rp.world ? rp.z : _smp.p[2] + r[2] * cX;
      _P[1] = _smp.p[1] + (bank ? bank.dy : 0);
      M4.roadFrameAxes(r, t, yawVisInterp(c), bank ? bank.roll : 0, _R, _U, _F);
    }

    // Rivals within `reach` (QUALITY) of track arc and not ahead of the mirror eye:
    // drawCar (CarDraw.drawMirrorCar) draws each from the MAIN pass's caches — the
    // body-only mesh and the 4 rotating field wheels, on the grounded pose below.
    // Never a whole-car teamMesh: nothing else builds one, so each rival new to
    // the mirror cost a 140-250 ms Car3D.build mid-race. No decals, rings or lamps —
    // the mirror is ~120 px tall.
    // `centre`: whose arc `reach` is measured from; `skip`: the car not drawn (the
    // mirror's own; the PiP draws its subject and skips nobody).
    function drawCars(wet, night, reach, centre, skip) {
      const track = G.track, hide = G.hideMeshes;
      _cars = 0;
      if (hide && hide.cars) return;
      const ex = _eye[0], ez = _eye[2];
      const paint = carPaint(wet, night);
      if (typeof FieldLod !== "undefined" && FieldLod.on) return drawCarsLod(paint, night, reach, centre, skip);
      for (const c of G.cars) {
        if (skip && (c === skip || c.isPlayer)) continue;
        const ds = Math.abs(c.s - centre.s);
        if (Math.min(ds, track.total - ds) > reach) continue;
        pose(c);
        const dx = _P[0] - ex, dz = _P[2] - ez;
        if (dx * _bx + dz * _bz < -3) continue;   // ahead of the eye: out of a rear view
        basisMat(_R, _U, _F, _P, _mat);
        drawCar(c, _mat, paint, night);
        _cars++;
      }
    }

    // FIELD LOD (js/car/field-lod.js; apex26.fieldLod=0 keeps the loop above):
    // the same tests, then the MIRROR also drops a car outside its horizontal
    // view cone (+5 m for the car's half-length), and only the nearest
    // FieldLod.mirrorCap() (6) to the eye are drawn. The PiP keeps no cone (a
    // TV shot can look steeply down) and always draws its subject.
    // The tests and the ranking read the car's DRAWN world position, which is
    // what pose() writes to _P[0]/_P[2] whenever renderPosOf(c).world, so only
    // the kept <= mirrorCap() are posed (a trackFrom, a sample, a banking and
    // the trig each): posing every candidate first was hunt 2 F6. A car with no
    // world pose yet is posed up front, as before.
    function drawCarsLod(paint, night, reach, centre, skip) {
      const track = G.track, ex = _eye[0], ez = _eye[2];
      let n = 0, force = -1;
      for (const c of G.cars) {
        if (skip && (c === skip || c.isPlayer)) continue;
        const ds = Math.abs(c.s - centre.s);
        if (Math.min(ds, track.total - ds) > reach) continue;
        const rp = renderPosOf(c), world = rp.world;
        let px, pz;
        if (world) { px = rp.x; pz = rp.z; } else { pose(c); px = _P[0]; pz = _P[2]; }
        const dx = px - ex, dz = pz - ez;
        const fwd = dx * _bx + dz * _bz;
        if (fwd < -3) continue;   // ahead of the eye: out of a rear view
        if (skip && Math.abs(dx * _bz - dz * _bx) > fwd * _coneTan + 5) continue;   // outside the mirror's cone
        const m = _cMats[n] || (_cMats[n] = new Float32Array(16));
        if (!world) basisMat(_R, _U, _F, _P, m);
        if (c === centre && !skip) force = n;
        _cCars[n] = c; _cPosed[n] = !world; _cD2[n] = dx * dx + dz * dz; n++;
      }
      FieldLod.nearest(_cD2, n, FieldLod.mirrorCap(), _cKeep, force);
      for (let i = 0; i < n; i++) {
        if (_cKeep[i]) {
          if (!_cPosed[i]) { pose(_cCars[i]); basisMat(_R, _U, _F, _P, _cMats[i]); }
          drawCar(_cCars[i], _cMats[i], paint, night); _cars++;
        }
        _cCars[i] = null;
      }
    }

    // mirrorPrepare waits on the whole gfx.warm() the race entry queued just before it (scene, post, shadow, mirror
    // and draw stages) before its own pass. The stage table names that wait "programWarm" inside the span, or the
    // entry's shader warm reads as the mirror's cost (A·W14; Device Farm 2026-10-23: "mirrorPrepare" 70-93 %).
    function warmWaitMark(job, edge) {
      if (job.warmWait === edge) return;
      job.warmWait = edge;
      try { if (typeof RaceEntryProfile !== "undefined") RaceEntryProfile.mark("programWarm:" + edge); } catch (_) { /* profiling is optional */ }
    }
    // __apex.mirror().prep (A·W14): what the preparation spent its time on AFTER the program warm. On the iPhone 14
    // mirrorPrepare ran 16-21 s with programWarm only 2.6-5.8 s of it (Device Farm, #3612 note §10); these counters
    // say whether the rest is frames that never came, passes the backend refused, or the real-size pass itself.
    // Observation only: no decision reads them.
    let _lastPrep = null;
    const _now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
    function prepDiag() {
      return { t0: _now(), warmEndMs: null, frames: 0, framesAfterWarm: 0, maxGapMs: 0, lastFrameAt: 0,
        refused: { noEl: 0, box: 0, size: 0, begin: 0 }, passes: 0, passMs: 0, lastPassMs: 0, end: null, endMs: null };
    }
    function finishPreparation(job, ready, why) {
      if (_preparation !== job) return;
      if (job.diag) { job.diag.end = why || (ready ? "ready" : "unpainted"); job.diag.endMs = Math.round(_now() - job.diag.t0); _lastPrep = job.diag; }
      if (job.warmWait === "start") warmWaitMark(job, "end");
      clearTimeout(job.timer);
      _preparation = null; _prepared = ready;
      _lastW = 0;   // preparation never spends the first visible frame's draw
      job.resolve(ready);
    }
    function cancelPreparation() { if (_preparation) finishPreparation(_preparation, false, "cancelled"); }
    function currentPreparation(job) {
      return G.state === "count" && G.player === job.player && G.track === job.track && G.gfx === job.gfx
        && G.gfx.mirrorBegin === job.begin && G.gfx.mirrorEnd === job.end && !_collapsed && wanted(true);
    }
    // The caller holds the entry cover and countdown until this optional pass
    // settles. It is driven by render(), not a timer that draws out of frame.
    function prepareRace() {
      try {
        if (_preparation && currentPreparation(_preparation)) return _preparation.promise;
        standDown();   // a restart may still have the previous race's mirror up
        _prepared = false;
        checkDead();
        if (G.state !== "count" || _collapsed || !wanted(true)) return Promise.resolve(false);
      } catch (_) { cancelPreparation(); _prepared = false; return Promise.resolve(false); }
      const job = { player: G.player, track: G.track, gfx: G.gfx,
        begin: G.gfx.mirrorBegin, end: G.gfx.mirrorEnd, primed: false, timer: null, resolve: null, promise: null, warmWait: null, diag: prepDiag() };
      job.promise = new Promise(resolve => { job.resolve = resolve; });
      _preparation = job; _prepared = null;
      warmWaitMark(job, "start");
      job.timer = setTimeout(() => finishPreparation(job, false, "timeout"), 30000);
      return job.promise;
    }
    function prepareFrame(frame, frameSky, night, wet, floodEmit) {
      const job = _preparation, d = job.diag, tf = _now();
      d.frames++;
      try {
        checkDead();
        if (!currentPreparation(job)) { finishPreparation(job, false, "notCurrent"); return; }
        const g = job.gfx;
        if (g.mirrorRect) g.mirrorRect(null);
        // The main present services any queued gfx.warm() first. Its mirror
        // shader warm uses a tiny target; our actual-size pass must follow it.
        if (!job.primed) { job.primed = true; return; }
        if (g.warming && g.warming()) return;
        warmWaitMark(job, "end");
        if (d.warmEndMs === null) d.warmEndMs = Math.round(tf - d.t0);
        else d.maxGapMs = Math.max(d.maxGapMs, Math.round(tf - d.lastFrameAt));
        d.framesAfterWarm++;
        const e = el();
        if (!e || !e.style) { d.refused.noEl++; finishPreparation(job, false, "noEl"); return; }
        const hidden = e.hidden, visibility = e.style.getPropertyValue("visibility"), priority = e.style.getPropertyPriority("visibility");
        let box;
        try {
          e.style.setProperty("visibility", "hidden", "important"); e.hidden = false;
          box = e.getBoundingClientRect();
        } finally {
          e.hidden = hidden;
          if (visibility) e.style.setProperty("visibility", visibility, priority);
          else e.style.removeProperty("visibility");
        }
        if (!(box.width > 4 && box.height > 4)) { d.refused.box++; finishPreparation(job, false, "box"); return; }
        quality(g);
        const sz = targetSize(box.width, box.height, _q.res), w = sz[0], h = sz[1];
        if (w < 16 || h < 8) { d.refused.size++; finishPreparation(job, false, "size"); return; }
        const before = g.mirrorState ? g.mirrorState() : null;
        const tp = _now(), drew = rearPass(frame, frameSky, night, wet, floodEmit, w, h);
        d.passes++; d.lastPassMs = Math.round(_now() - tp); d.passMs += d.lastPassMs; d.lastFrameAt = _now();
        if (!drew) d.refused.begin++;
        if (drew) {
          const after = g.mirrorState ? g.mirrorState() : null;
          // Backends can catch their own render failure. A successful begin
          // alone must not report a prepared target that was never written.
          const painted = !after || (!after.dead && after.ready !== false
            && (!before || typeof before.renders !== "number" || after.renders > before.renders));
          finishPreparation(job, currentPreparation(job) && painted);
        }
      } catch (_) { finishPreparation(job, false, "throw"); }   // an optimisation cannot strand race entry
    }
    // A PHONE picks its rung from what the governor MEASURED (autoTier: crash
    // floor + evidence), floored at lite. tier() folds in the GRAPHICS preset,
    // and on a phone that preset is not a statement about the mirror: MEDIUM is
    // every phone's default (userTier 2 put a phone measured at tier 0 on the
    // half-rate "low" rung), and a phone's ULTRA used to clear its memory-tier
    // flag, so the old floor handed an ULTRA phone the desktop "full" rung. Only
    // LOW, never a default, is still honoured as the player's ask for "min".
    // A desktop keeps tier(): its preset is a choice (GRAPHICS: LOW pins min).
    function qualityTier(g) {
      if (!(g && g.isMobile)) return PerfGov.tier();
      const measured = PerfGov.autoTier ? PerfGov.autoTier() : PerfGov.tier();
      const user = PerfGov.userTier ? PerfGov.userTier() : 0;
      return Math.max(1, measured, user >= 4 ? 4 : 0);
    }
    function quality(g) {
      const tier = qualityTier(g);
      const qi = tier >= 4 ? 3 : tier >= 2 ? 2 : tier >= 1 ? 1 : 0;
      if (qi !== _qWant) { _qWant = qi; _qHeld = 0; }
      if (qi !== _qi && (_qi < 0 || ++_qHeld >= Q_DWELL)) _qi = qi;
      _q = QUALITY[_qi];
    }
    function reuseInset(w, h, q) {
      return _frame % (q || _q).every !== 0 && !G.frozen && w === _lastW && h === _lastH;
    }
    function show(on) {
      _shown = on;
      const e = el(), cl = document.body.classList;
      if (e) e.hidden = !on;
      cl.toggle("hud-mirror-on", on);   // the radio card and flag clear it (css/hud.css)
      if (!on) { cl.toggle("hud-mirror-side", false); _sideFits = false; }
    }
    function render(frame, frameSky, night, wet, floodEmit) {
      if (G.state === "race" && typeof Input !== "undefined" && Input.consumeMirror && Input.consumeMirror()) toggle();
      const g = G.gfx;
      wire();
      if (_preparation) { prepareFrame(frame, frameSky, night, wet, floodEmit); return; }
      const eligible = wanted();
      const want = eligible && !_collapsed;
      const chipOn = eligible && _collapsed;
      if (chipOn !== _chipShown) {
        _chipShown = chipOn;
        const c = chip();
        if (c) c.hidden = !chipOn;
      }
      const e = el();
      // HudLayout.revealMirror() shows the frame itself after a MOVE & SIZE place: take it down where the view has no mirror.
      if (want !== _shown || (!want && e && !e.hidden && !document.body.hasAttribute("data-hud-arrange"))) {
        show(want);
        if (want) _lastW = 0;   // the first look back draws: a cadence skip would composite the texture left from before it was hidden
        _measureAt = -Infinity;
      }
      const pip = pipWanted();
      if (pip !== _pipShown) {
        _pipShown = pip;
        const e = pipEl();
        if (e) e.hidden = !pip;
        _pipMeasureAt = -Infinity;
        _lastW = 0; _run = 0;   // the first PiP frame draws: a cadence skip would composite the stale rear image (#11257 m3)
      }
      if (!want) {
        _run = 0;   // hidden/toggled: the recorded instance pack ages, so the next full pass must refresh it
        if (pip) { renderPip(frame, frameSky, night, wet, floodEmit); return; }
        if (g && g.mirrorRect) g.mirrorRect(null);
        return;
      }
      const nowT = nowMs();
      if (nowT >= _measureAt) { measure(); _measureAt = nowT + MEASURE_MS; }
      if (!_rect) { _run = 0; g.mirrorRect(null); return; }
      g.mirrorRect(_rect);
      // Every frame — a mirror that updates at half rate reads as lag — except
      // at governor tier 2+, where the frame rate itself is the problem.
      _frame++;
      quality(g);
      const sz = targetSize(_cssW, _cssH, _q.res), w = sz[0], h = sz[1];
      if (w < 16 || h < 8) { _run = 0; return; }
      if (reuseInset(w, h)) return;
      rearPass(frame, frameSky, night, wet, floodEmit, w, h);
    }
    function rearPass(frame, frameSky, night, wet, floodEmit, w, h) {
      pose(G.player);
      const fl = Math.hypot(_F[0], _F[2]) || 1;
      _bx = -_F[0] / fl; _bz = -_F[2] / fl;
      // U is up in world terms (R × F with the track's +x-right convention).
      _eye[0] = _P[0] + _U[0] * EYE_UP; _eye[1] = _P[1] + _U[1] * EYE_UP; _eye[2] = _P[2] + _U[2] * EYE_UP;
      _tgt[0] = _eye[0] + _bx * LOOK_M; _tgt[1] = _eye[1] - LOOK_DROP; _tgt[2] = _eye[2] + _bz * LOOK_M;
      return pass(frame, frameSky, night, wet, floodEmit, w, h, 2 * Math.atan(Math.tan(H_FOV / 2) / (w / h)), G.player, G.player);
    }

    // THE PiP FRAME: the subject on its TV shot — GameCams.vantage, the very rig
    // the main camera uses, its POOLED answer copied at once (the main camera
    // holds the same arrays) — at the cheapest tier, into #bc-pip, unflipped.
    function renderPip(frame, frameSky, night, wet, floodEmit) {
      const g = G.gfx;
      const nowT = nowMs();
      if (nowT >= _pipMeasureAt) {
        checkDead();
        const e = pipEl();
        _pipRect = rectOf(e);
        if (_pipRect) { const er = e.getBoundingClientRect(); _pipCssW = er.width; _pipCssH = er.height; }
        _pipMeasureAt = nowT + MEASURE_MS;
      }
      if (!_pipRect) { g.mirrorRect(null); return; }
      g.mirrorRect(_pipRect, false);
      _frame++;
      // The PiP draws on its own cheapest rung. _q stays the mirror's rung, so state() reports that.
      const pipQ = QUALITY[3];
      // Sized like the mirror (targetSize), not from the render buffer the governor rescales.
      const sz = targetSize(_pipCssW, _pipCssH, pipQ.res, pipQ), w = sz[0], h = sz[1];
      if (w < 16 || h < 8) return;
      if (reuseInset(w, h, pipQ)) return;
      const pa = playerAnchor(_sub);
      const bank = Tracks.banking(G.track, pa.cS, pa.cX, _bank);
      _pipExtra.bankDy = bank ? bank.dy : 0;
      const v = GameCams.vantage(G.track, _subMode, pa.cS, pa.cX, Math.abs(_sub.speed || 0), performance.now(), _pipExtra);
      for (let i = 0; i < 3; i++) { _eye[i] = v.eye[i]; _tgt[i] = v.tgt[i]; }
      const fovY = (v.fov > 0 ? v.fov : 50) * Math.PI / 180;
      const dx = _tgt[0] - _eye[0], dz = _tgt[2] - _eye[2], dl = Math.hypot(dx, dz) || 1;
      _bx = dx / dl; _bz = dz / dl;   // the look direction: drawCars drops what is behind the eye
      pass(frame, frameSky, night, wet, floodEmit, w, h, fovY, _sub, null, pipQ);
    }

    // One second-camera pass: the view from _eye to _tgt, the world, the cars
    // around `centre`, the sky — into the backend's mirror target.
    function pass(frame, frameSky, night, wet, floodEmit, w, h, fovY, centre, skip, q) {
      if (!q) q = _q;
      const g = G.gfx;
      const aspect = w / h;
      // The rear view and broadcast PiP share this lens; only the pose changes on most passes.
      if (fovY !== _projFov || aspect !== _projAspect) {
        M4.perspectiveTo(_proj, fovY, aspect, NEAR, FAR);
        M4.invertTo(_invProj, _proj);
        _coneTan = Math.tan(fovY / 2) * aspect;
        _projFov = fovY; _projAspect = aspect;
      }
      M4.lookAtTo(_view, _eye, _tgt, _up);
      M4.mulTo(_vp, _proj, _view);
      M4.invertTo(_invVP, _vp);

      // The mirror camera goes ON `frame` (drawWorldMeshes culls the prop
      // batches through frame.viewProj, and every backend's begin reads it)
      // and comes off again whatever happens in between.
      const sv = _sv;
      sv.viewProj = frame.viewProj; sv.view = frame.view; sv.proj = frame.proj; sv.invProj = frame.invProj;
      sv.invViewProj = frame.invViewProj; sv.eye = frame.eye; sv.cullDist = frame.cullDist;
      sv.lite = frame.mirrorLite; sv.freezeInst = frame.mirrorFreezeInstanced;
      sv.sky = frameSky.invViewProj; sv.tune = frame.tune;
      sv.lights = frame.lights; sv.tailStart = frame.tailStart; sv.tailCount = frame.tailCount;
      sv.lampCap = frame.mirrorLampCap;
      // The try opens before the first write to `frame`: a throw anywhere below
      // (mirrorLights, capMirrorLights, a draw) still restores the main camera (#11257 m1).
      let began = false;
      try {
        const cull = q.cull;
        frame.viewProj = _vp; frame.view = _view; frame.proj = _proj; frame.invProj = _invProj;
        frame.invViewProj = _invVP; frame.eye = _eye;
        frame.cullDist = sv.cullDist > 0 ? Math.min(sv.cullDist, cull) : cull;
        frame.mirrorLite = q.lite;
        // Audit #8: on full, reuse last mirror instance pack every other drawn
        // frame (cars still redraw). First drawn frame always refreshes.
        // The cadence counts the current RUN of full passes, not every pass ever drawn: a lite/hidden/failed interval
        // leaves b._mirMats from before it, and a global parity could freeze the first full pass onto that old pack.
        // _run is zeroed here and only advanced after a pass that drew, so a throw or a refused begin also resets it.
        const ie = q.instEvery || 1;
        // A replay seek, recovery teleport or sudden heading change can put a
        // different stretch of track in the mirror between consecutive draws.
        const dx = _eye[0] - _packEye[0], dy = _eye[1] - _packEye[1], dz = _eye[2] - _packEye[2];
        const sameView = w === _packW && h === _packH && dx * dx + dy * dy + dz * dz <= 8 * 8
          && _bx * _packBx + _bz * _packBz >= 0.985; // ~10°
        const run = sameView ? _run : 0; _run = 0;
        const freezeInst = !q.lite && ie > 1 && run > 0 && (run % ie) !== 0;
        frame.mirrorFreezeInstanced = freezeInst;
        if (freezeInst) _instFreezeSkips++; else if (!q.lite) _instRefresh++;
        if (_mirTune === null || _mirTuneSrc !== sv.tune) {
          _mirTuneSrc = sv.tune;
          _mirTune = Object.assign(Object.create(sv.tune || null), MIRROR_TUNE);
        }
        frame.tune = _mirTune;
        frameSky.invViewProj = _invVP;
        // THE MIRROR'S OWN LAMPS (FrameLights.viewLights): frame.lights is culled
        // for the forward camera, which ranks lamps behind it last — the very
        // lamps this camera sees — so they flashed in and out as the car moved.
        _aim[0] = _tgt[0] - _eye[0]; _aim[1] = 0; _aim[2] = _tgt[2] - _eye[2];
        frame.mirrorLampCap = _lampCap;   // rear rank output and per-chunk shader cap
        const use = mirrorLights(frame) || capMirrorLights(frame.lights, frame.tailStart, frame.tailCount);
        if (use) {
          frame.lights = use.lights; frame.tailStart = use.tailStart; frame.tailCount = use.tailCount;
        }
        began = g.mirrorBegin(frame, w, h, skip != null);   // the rear view skips the player; broadcast PiP includes its subject
        if (began) {
          _lastW = w; _lastH = h;   // drawing() is also read by the car LOD pass below
          drawWorldMeshes(frame, night, wet, floodEmit);
          drawCars(wet, night, q.reach, centre, skip);
          g.drawSky(frameSky);   // opaque first, then sky (gfx.js)
          _drawn++;
          if (!q.lite && !freezeInst) {
            _packEye[0] = _eye[0]; _packEye[1] = _eye[1]; _packEye[2] = _eye[2];
            _packBx = _bx; _packBz = _bz;
            _packW = w; _packH = h;
          }
          _run = q.lite ? 0 : run + 1;
        } else if (!_lastW && !_preparation) g.mirrorRect(null);   // no image for this camera yet: hide the stale target and retry next frame
      } finally {
        try { if (began) g.mirrorEnd(); }
        finally {
          frame.viewProj = sv.viewProj; frame.view = sv.view; frame.proj = sv.proj; frame.invProj = sv.invProj;
          frame.invViewProj = sv.invViewProj; frame.eye = sv.eye; frame.cullDist = sv.cullDist;
          frame.mirrorLite = sv.lite;
          frame.mirrorFreezeInstanced = sv.freezeInst;
          frame.tune = sv.tune;
          frame.lights = sv.lights; frame.tailStart = sv.tailStart; frame.tailCount = sv.tailCount;
          frame.mirrorLampCap = sv.lampCap;
          frameSky.invViewProj = sv.sky;
          sv.viewProj = sv.view = sv.proj = sv.invProj = sv.invViewProj = sv.eye = sv.sky = null;
          sv.tune = undefined; sv.freezeInst = undefined; sv.lights = null; sv.lampCap = undefined;
        }
      }
      return began;
    }

    function setMode(v, opts) {
      if (MODES.indexOf(v) < 0) v = "auto";
      mode = v;
      if (!opts || opts.persist !== false) G.store.set("hudMirror", mode);
      _measureAt = -Infinity;
      if (onModeChange) onModeChange(mode);
    }
    // The MIRROR key: whatever is showing now goes off, anything else goes ON. An AFT view never shows it: the setting flips.
    function toggle() { const on = _shown || (mode === "on" && !!AFT[camId()]); _collapsed = false; setMode(on ? "off" : "on"); }
    /** The PiP subject (broadcast.js via G.setPip): a car and a CamModes id, or null. */
    function setSubject(c, camMode) {
      _sub = c || null;
      if (camMode) _subMode = camMode;
      _lastW = 0;   // a new subject draws on its first frame, whatever the cadence
    }
    // STAND DOWN for a frame that never reaches render(): the GARAGE preview
    // (game.js returns before the mirror's slot) left the race's frame and the
    // backend's rect up, and present() composited the stale mirror image over
    // the car. Hides the frame, the chip and the PiP and clears the rect.
    function standDown() {
      cancelPreparation();
      _run = 0;   // no render() slot during the interruption: the next full pass must refresh its instance pack
      if (_shown) show(false);
      if (_chipShown) { _chipShown = false; const c = chip(); if (c) c.hidden = true; }
      if (_pipShown) { _pipShown = false; const e = pipEl(); if (e) e.hidden = true; }
      _measureAt = -Infinity;
      const g = G.gfx;
      if (g && g.mirrorRect) g.mirrorRect(null);
    }
    function setPipMode(v) { if (MODES.indexOf(v) < 0) v = "auto"; pipMode = v; G.store.set("bcPip", pipMode); }

    return (_instance = {
      render,
      prepareRace,
      preparing: () => !!_preparation,
      cancelPreparation,
      // Race teardown: the lamp re-rank cache keys on the track, and a page-lifetime pass kept it alive.
      // quit (quit-to-menu only, #4219): the backend frees its mirror target too; the next mirrorBegin re-allocates.
      releaseTrack(quit) {
        _run = 0;
        _vlTrack = null; _vlSrc = null; _vlAge = Infinity;
        const g = G.gfx;
        if (quit && g && typeof g.releaseMirror === "function") g.releaseMirror();
      },
      standDown,
      toggle,
      setMode,
      setSubject,
      setPipMode,
      mode: () => mode,
      // Is the rear-view actually drawing this frame? (car-draw.js puts its
      // image on the cockpit housings' glass while it is — gfx.drawMirrorGlass —
      // and a sky-tint fallback when it is not.)
      drawing: () => _shown && !!_rect && !_dead && _lastW > 0,
      // __apex.mirror(): the setting, what this frame resolved, the backend's own
      // count, and the cockpit glass (car-draw.js glassState: live vs fallback).
      state: () => ({ mode, shown: _shown, collapsed: _collapsed, rect: _rect, cars: _cars, drawn: _drawn, cam: camId(), lite: _q.lite, quality: _q.name,
        instEvery: _q.instEvery || 1, instFreezeSkips: _instFreezeSkips, instRefresh: _instRefresh,
        lampCap: _lampCap, lampRanks: _vlRanks, lampHeld: _vlHeld,
        preparing: !!_preparation, prepared: _prepared, prep: _preparation ? _preparation.diag : _lastPrep,
        pip: { mode: pipMode, shown: _pipShown, code: _sub ? _sub.code : null, cam: _subMode, rect: _pipRect, quality: QUALITY[3].name },
        backend: G.gfx && G.gfx.mirrorState ? G.gfx.mirrorState() : null,
        glass: typeof CarDraw !== "undefined" && CarDraw.instance && CarDraw.instance() ? CarDraw.instance().glassState() : null }),
    });
  }

  // The live instance, for __apex.mirror() (js/agent/apex.js) — game.js creates exactly one.
  // QUALITY stays module-local (create() picks the rung); no probe or test reads it.
  let _instance = null;
  return { create, MODES, instance: () => _instance, refreshMirrorTitle: () => refreshMirrorTitle() };
})();

if (typeof window !== "undefined") window.MirrorPass = MirrorPass;
