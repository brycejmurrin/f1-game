/* Apex 26 — XR cockpit HUD texture + comfort vignette.
 *
 * During an immersive session the race HUD is painted onto a canvas and drawn
 * as two scene quads (steering-wheel display and one dash plate). No WebXR
 * Layers API: createTexMesh + drawDecal, same path as car decals. The comfort
 * vignette is a head-locked quad (XrBoot.headView: the first eye's pose) driven
 * by longitudinal deceleration and yaw rate; OFF until SETTINGS › VR COMFORT
 * VIGNETTE is ON.
 */
"use strict";

const XrHud = (function () {
  const HUD_W = 512, HUD_H = 256;
  const VIG_W = 256, VIG_H = 256;
  const VIG_MAX = 0.42;
  const DECEL_FULL = 18;     // m/s² ≈ 1.8 g, heavy braking
  const YAW_FULL = 1.2;      // rad/s, a committed spin / snap

  let _hudCv = null, _hudCtx = null, _hudTex = null, _hudMeshWheel = null, _hudMeshDash = null;
  let _vigCv = null, _vigCtx = null, _vigTex = null, _vigMesh = null;
  let _hudKey = "", _vigKey = "";
  let _prevSpeed = null, _prevAt = 0;
  const HISTORY_MS = 250;    // no cockpit frame for this long (VR left, another camera): the last speed is stale
  const _dashM = M4.ident();
  const _vigM = M4.ident();
  const VIG_Z = 0.16;        // metres ahead of the eye (view space looks down -Z)

  const clamp = M4.clamp;
  // Default FWD-seat layout (CockpitOpts.layout): dash plate is wheel-local on the
  // bulkhead lip, then scaled into car-local. Eye is car-local for the vignette.
  const LAY_FALLBACK = Object.freeze({ eyeF: -0.08, eyeU: 0.80, wheelY: 0.68, wheelZ: 0.38, wheelS: 0.80 });

  function cockpitLayout() {
    try {
      const lay = CockpitOpts.layout();
      if (lay && Number.isFinite(lay.wheelY) && Number.isFinite(lay.eyeU)) return lay;
    } catch (err) {
      if (!(err instanceof ReferenceError)) throw err;
    }
    return LAY_FALLBACK;
  }

  function dashOffset(lay) {
    const s = Number.isFinite(lay.wheelS) ? lay.wheelS : 0.80;
    return { x: 0, y: lay.wheelY + 0.075 * s, z: lay.wheelZ + 0.30 * s };
  }

  function smooth01(t) {
    return M4.smoothstep(t);
  }

  function signedDelta(v) {
    if (!Number.isFinite(v)) return "—";
    const t = v.toFixed(3);
    return +t === 0 ? "+0.000" : (v > 0 ? "+" : "") + t;
  }

  /** Compact HUD fields from a race snapshot. Pure: no DOM, no GPU. */
  function mapHud(src) {
    src = src || {};
    const gearN = src.gear == null ? 1 : (src.gear | 0);
    const gear = gearN <= 0 ? "N" : String(clamp(gearN, 1, 9) | 0);
    const kph = Number.isFinite(src.speedKph) ? src.speedKph : (Number(src.speed) || 0) * 3.6;
    const mph = src.units === "mph";
    const speed = Math.max(0, Math.min(999, Math.round(mph ? kph / 1.609344 : kph) || 0));
    const unit = src.units === "mph" ? "MPH" : "KPH";
    let pos = "—";
    if (src.retired) pos = "DNF";
    else if (src.session === "tt") pos = "TT";
    else if (src.session === "quali") pos = "Q";
    else if (src.session === "practice") pos = "PRAC";
    else {
      const rank = src.rank || src.gridPos || 0;
      const field = src.field || 0;
      pos = rank && field ? (rank + "/" + field) : (rank ? String(rank) : "—");
    }
    const ers = clamp(Number(src.energy) || 0, 0, 1);
    return {
      gear: gear,
      speed: speed,
      unit: unit,
      pos: pos,
      delta: signedDelta(src.lapDelta),
      deltaSign: !Number.isFinite(src.lapDelta) ? "none" : (src.lapDelta <= 0 ? "fast" : "slow"),
      ers: ers,
      ersPct: Math.round(ers * 100),
    };
  }

  /**
   * Comfort vignette amount in 0..VIG_MAX. Off unless `on` is true.
   * `decel` is longitudinal deceleration in m/s² (positive when slowing).
   * `yawRate` is yaw rate in rad/s.
   */
  function vignetteIntensity(opts) {
    if (!opts || !opts.on) return 0;
    const decel = Math.max(0, Number(opts.decel) || 0);
    const yaw = Math.abs(Number(opts.yawRate) || 0);
    const d = smooth01(decel / DECEL_FULL);
    const y = smooth01(yaw / YAW_FULL);
    return Math.min(VIG_MAX, 0.26 * d + 0.24 * y);
  }

  function presenting() {
    return !!(XrBoot.comfort && XrBoot.comfort());
  }

  function vignetteOn() {
    return !!XROpts.comfortVignette();
  }

  function makeCanvas(w, h) {
    if (typeof document === "undefined" || !document.createElement) return null;
    const cv = document.createElement("canvas");
    cv.width = w;
    cv.height = h;
    return cv;
  }

  function paintHud(ctx, data) {
    if (!ctx) return;
    ctx.clearRect(0, 0, HUD_W, HUD_H);
    ctx.fillStyle = "#07090d";
    ctx.fillRect(0, 0, HUD_W, HUD_H);
    ctx.fillStyle = "#1a222c";
    ctx.fillRect(8, 8, HUD_W - 16, HUD_H - 16);

    ctx.fillStyle = "#8b97a6";
    ctx.font = "bold 22px sans-serif";
    ctx.textAlign = "left";
    ctx.fillText("GEAR", 28, 42);
    ctx.fillText("SPD", 200, 42);
    ctx.fillText("POS", 380, 42);
    ctx.fillText("DELTA", 28, 150);
    ctx.fillText("ERS", 280, 150);

    ctx.fillStyle = "#ffb347";
    ctx.font = "bold 84px sans-serif";
    ctx.fillText(data.gear, 28, 118);

    ctx.fillStyle = "#7ee0ff";
    ctx.font = "bold 72px sans-serif";
    ctx.fillText(String(data.speed), 200, 118);
    ctx.font = "bold 20px sans-serif";
    ctx.fillStyle = "#8b97a6";
    ctx.fillText(data.unit, 200, 142);

    ctx.fillStyle = "#f2f5f8";
    ctx.font = "bold 48px sans-serif";
    ctx.fillText(data.pos, 380, 112);

    ctx.fillStyle = data.deltaSign === "fast" ? "#5dffa8" : data.deltaSign === "slow" ? "#ff6b6b" : "#c5ced8";
    ctx.font = "bold 40px sans-serif";
    ctx.fillText(data.delta, 28, 198);

    const barX = 280, barY = 168, barW = 200, barH = 28;
    ctx.fillStyle = "#10151c";
    ctx.fillRect(barX, barY, barW, barH);
    ctx.fillStyle = "#3dff9a";
    ctx.fillRect(barX, barY, Math.round(barW * data.ers), barH);
    ctx.fillStyle = "#f2f5f8";
    ctx.font = "bold 22px sans-serif";
    ctx.fillText(data.ersPct + "%", barX + 8, barY + 22);
  }

  function paintVignette(ctx, amt) {
    if (!ctx) return;
    ctx.clearRect(0, 0, VIG_W, VIG_H);
    if (!(amt > 0.01)) return;
    const g = ctx.createRadialGradient(VIG_W / 2, VIG_H / 2, VIG_W * 0.22, VIG_W / 2, VIG_H / 2, VIG_W * 0.52);
    g.addColorStop(0, "rgba(0,0,0,0)");
    g.addColorStop(0.55, "rgba(0,0,0," + (amt * 0.35).toFixed(3) + ")");
    g.addColorStop(1, "rgba(0,0,0," + amt.toFixed(3) + ")");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, VIG_W, VIG_H);
  }

  function quadMesh(hw, hh, z, nz) {
    nz = nz || -1;
    return {
      pos: [-hw, -hh, z, hw, -hh, z, hw, hh, z, -hw, hh, z],
      nrm: [0, 0, nz, 0, 0, nz, 0, 0, nz, 0, 0, nz],
      uv: [0, 1, 1, 1, 1, 0, 0, 0],
      idx: [0, 1, 2, 0, 2, 3],
    };
  }

  function upload(gfx, handle, canvas) {
    if (!gfx || !canvas) return handle;
    if (handle && typeof gfx.refillTexture === "function" && gfx.refillTexture(handle, canvas)) return handle;
    if (typeof gfx.createTexture === "function") return gfx.createTexture(canvas);
    return handle;
  }

  function ensureGpu(gfx) {
    if (!gfx || typeof gfx.createTexMesh !== "function" || typeof gfx.drawDecal !== "function") return false;
    if (!_hudCv) {
      _hudCv = makeCanvas(HUD_W, HUD_H);
      _hudCtx = _hudCv && _hudCv.getContext ? _hudCv.getContext("2d") : null;
    }
    if (!_vigCv) {
      _vigCv = makeCanvas(VIG_W, VIG_H);
      _vigCtx = _vigCv && _vigCv.getContext ? _vigCv.getContext("2d") : null;
    }
    if (!_hudMeshWheel) _hudMeshWheel = gfx.createTexMesh(quadMesh(0.056, 0.034, -0.036));
    if (!_hudMeshDash) _hudMeshDash = gfx.createTexMesh(quadMesh(0.11, 0.038, 0));
    // Head-locked, facing the eye (+Z in view space); sized past the FOV at VIG_Z.
    if (!_vigMesh) _vigMesh = gfx.createTexMesh(quadMesh(0.26, 0.22, -VIG_Z, 1));
    return !!(_hudCtx && _hudMeshWheel && _hudMeshDash);
  }

  function snapshotFromCar(c, dt, G) {
    c = c || {};
    const speed = Number(c.speed) || 0;
    let decel = 0;
    if (_prevSpeed != null && dt > 1e-4) decel = Math.max(0, (_prevSpeed - speed) / dt);
    _prevSpeed = speed;
    let lapDelta = null;
    if (Number.isFinite(c.lapDelta)) lapDelta = c.lapDelta;
    else if (typeof Ghost !== "undefined" && Ghost.hasGhost && Ghost.hasGhost() && typeof Ghost.timeAt === "function" && c.lapTime >= 0) {
      const ghostT = Ghost.timeAt(c.s);
      if (Number.isFinite(ghostT)) lapDelta = c.lapTime - ghostT;
    }
    const field = G && G.cars && G.cars.length ? G.cars.length : (c.field || 0);
    let session = "race";
    if (G && G.timeTrial) session = "tt";
    else if (G && G.session === "quali") session = "quali";
    else if (G && G.practice) session = "practice";
    const units = (typeof AppearanceOpts !== "undefined" && AppearanceOpts.units) ? AppearanceOpts.units() : "kmh";
    const speedKph = (G && typeof G.dashKph === "function") ? G.dashKph(speed) : speed * 3.6;
    return {
      gear: c.gear,
      speed: speed,
      speedKph: speedKph,
      units: units,
      rank: c.rank,
      gridPos: c.gridPos,
      field: field,
      retired: !!c.retired,
      session: session,
      energy: c.energy,
      lapDelta: lapDelta,
      yawRate: c.yawRateCur,
      decel: decel,
    };
  }

  function placeOffset(out, src, x, y, z) {
    out.set(src);
    out[12] = src[0] * x + src[4] * y + src[8] * z + src[12];
    out[13] = src[1] * x + src[5] * y + src[9] * z + src[13];
    out[14] = src[2] * x + src[6] * y + src[10] * z + src[14];
    return out;
  }

  /** World-from-head into `out` (the inverse of a rigid view matrix); false without one. */
  function headPoseTo(out) {
    const view = XrBoot.headView && XrBoot.headView();   // XrRig loads first (LAZY_XR order)
    if (!view) return false;
    XrRig.invertRigidTo(out, view);
    return true;
  }

  /**
   * Draw the cockpit HUD + optional vignette. No-ops unless an XR session is
   * presenting. `dashMat` is the cockpit viewmodel matrix; `wheelMat` is the
   * rolled wheel matrix, or null when the frame drew no wheel (car-studio model,
   * wheel NONE): then only the dash plate shows. Works without the Layers API.
   */
  function drawCockpit(gfx, c, dashMat, wheelMat, dt, G) {
    if (!presenting()) return false;
    if (!ensureGpu(gfx)) return false;
    // Callers stop calling when VR ends, so an exit is seen as a gap here, never as a flat frame (#14809).
    const at = performance.now();
    if (at - _prevAt > HISTORY_MS) reset();
    _prevAt = at;
    const snap = snapshotFromCar(c, dt || 0, G);
    const data = mapHud(snap);
    const key = data.gear + "|" + data.speed + "|" + data.unit + "|" + data.pos + "|" + data.delta + "|" + data.ersPct;
    if (key !== _hudKey) {
      paintHud(_hudCtx, data);
      _hudTex = upload(gfx, _hudTex, _hudCv);
      _hudKey = key;
    } else if (!_hudTex) {
      paintHud(_hudCtx, data);
      _hudTex = upload(gfx, _hudTex, _hudCv);
    }
    if (_hudTex && wheelMat && _hudMeshWheel) {
      gfx.drawDecal(_hudMeshWheel, wheelMat, _hudTex, { glow: 0.35 });
    }
    const lay = cockpitLayout();
    if (_hudTex && dashMat && _hudMeshDash && _dashM) {
      const d = dashOffset(lay);
      placeOffset(_dashM, dashMat, d.x, d.y, d.z);
      gfx.drawDecal(_hudMeshDash, _dashM, _hudTex, { glow: 0.25 });
    }

    const vigAmt = vignetteIntensity({ on: vignetteOn(), decel: snap.decel, yawRate: snap.yawRate });
    const vigKey = vigAmt.toFixed(3);
    if (_vigCtx && vigKey !== _vigKey) {
      paintVignette(_vigCtx, vigAmt);
      _vigTex = upload(gfx, _vigTex, _vigCv);
      _vigKey = vigKey;
    }
    if (vigAmt > 0.01 && _vigTex && _vigMesh && headPoseTo(_vigM)) {
      gfx.drawDecal(_vigMesh, _vigM, _vigTex, { glow: 0 });
    }
    return true;
  }

  function reset() {
    _hudKey = "";
    _vigKey = "";
    _prevSpeed = null;
  }

  return {
    mapHud, vignetteIntensity, presenting, vignetteOn, drawCockpit, reset,
    _test: Object.freeze({
      paintHud, paintVignette, snapshotFromCar, cockpitLayout, dashOffset, headPoseTo,
      VIG_MAX, DECEL_FULL, YAW_FULL,
    }),
  };
})();
Object.freeze(XrHud);
