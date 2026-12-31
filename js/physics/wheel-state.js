/* Apex 26 — WHEEL STATE: torque-balanced per-axle rim speed and slip ratio. Opt-in (#1628), default OFF:
 * OFF never enters PlayerForces' branch. ON, an axle whose brake or drive demand exceeds its tyre's
 * longitudinal capacity runs away into lock or spin, and the shortfall goes back to c.speed (a lock-up
 * stops LONGER, wheelspin accelerates SLOWER). Demand and capacity are accel units on the legacy
 * LONG_GRIP circle. docs/notes/WHEEL-STATE-2026-10-19.md, plan Tier2 §5.
 */
const WheelState = (function () {
  "use strict";

  const clamp = M4.clamp;

  const KAPPA_PEAK = 0.10;
  const KAPPA_MAX = 1;
  const KAPPA_VMIN = 3;       // m/s floor in κ = (vw−vx)/max(|vx|,…)
  const KAPPA_RELAX_M = 0.4;  // metres of travel to relax toward κ*
  const WHEEL_J = 0.10;       // effective I/m·R² — ~100 ms lock at 40 m/s
  // Lock / spin telemetry starts PAST the peak (|κ|/KAPPA_PEAK > 1); under it the tyre grips.
  const LOCK_KAPPA = 1;
  const SPIN_KAPPA = 1;
  const LOCK_SPAN = 1.5;
  // A speed change no tyre can make in one tick (> 8 g) is a placement — jump(),
  // a reset, a rescue — not dynamics: the rims re-sync to the new body speed.
  const RESYNC_A = 80;

  // ABS / TC levels (Tier2 §5, #3983): torque clamps with hysteresis. Latch when
  // |κ| passes the level's threshold, cut the demand by `cut`, hold ABS_HOLD s,
  // release above threshold + KAPPA_HYST (below it, in |κ| terms). Default "off"
  // = no clamp, so the opt-in wheel state behaves exactly as before.
  const KAPPA_HYST = 0.06;
  const ABS_HOLD = 0.05;
  const ASSIST = Object.freeze({
    medium: Object.freeze({ abs: 0.20, tc: 0.22, cut: 0.55 }),
    full: Object.freeze({ abs: 0.12, tc: 0.14, cut: 0.45 }),
  });
  // The ONE persisted-flag reader / writer for this module's three stored
  // settings (apex26.wheelAssist / brakeThermal / wheelState). `parse` maps the
  // raw string to a value, or undefined to keep `keep`; blocked or private
  // storage keeps `keep` and drops the write.
  function readFlag(key, parse, keep) {
    try { const v = parse(localStorage.getItem(key)); return v === undefined ? keep : v; } catch (_) { return keep; }
  }
  function writeFlag(key, raw) {
    try { localStorage.setItem(key, raw); } catch (_) { /* private mode / blocked storage */ }
  }
  const parseLevel = (r) => (r === "medium" || r === "full" ? r : undefined);
  const parseThermal = (r) => r === "1";
  const parseEnabled = (r) => (r === "1" || r === "on" || r === "true") ? true
    : (r === "0" || r === "off" || r === "false") ? false : undefined;

  let _level = "off", _levelResolved = false;
  /** "off" | "medium" | "full"; anything else reads as off. Stored as apex26.wheelAssist. */
  function assistLevel() {
    if (!_levelResolved) {
      _levelResolved = true;
      _level = readFlag("apex26.wheelAssist", parseLevel, _level);
    }
    return _level;
  }
  /** `persist` false = this session only. */
  function setAssistLevel(v, persist = true) {
    _levelResolved = true;
    _level = (v === "medium" || v === "full") ? v : "off";
    if (persist) writeFlag("apex26.wheelAssist", _level);
    return _level;
  }
  /** The settings row's one value: "off" (classic model) | "on" (wheel state) | "medium" | "full" (wheel state + ABS/TC). */
  function mode() { return !resolveEnabled() ? "off" : assistLevel() === "off" ? "on" : assistLevel(); }
  function setMode(m) {
    setEnabled(m !== "off");
    if (m !== "off") setAssistLevel(m === "medium" || m === "full" ? m : "off");
    return mode();
  }

  /** One clamp: returns the demand to use; `latch` is { on, t } mutated in place. */
  function clampDemand(latch, k, dirOk, aReq, thr, cut, dt, cap) {
    const kAbs = dirOk ? Math.abs(k) : 0;
    if (kAbs > thr) { latch.on = 1; latch.t = ABS_HOLD; }
    else if (latch.on) {
      latch.t -= dt;
      if (latch.t <= 0 && kAbs < Math.max(0, thr - KAPPA_HYST)) latch.on = 0;
    }
    // Cut, and never ask more than the tyre can give: a binary pedal's demand sits far above capacity.
    return latch.on ? Math.sign(aReq) * Math.min(Math.abs(aReq) * (1 - cut), cap * 0.95) : aReq;
  }

  let _enabled = false;
  let _resolved = false;
  // Bumped on every OFF→ON: a car whose rims were last stepped under an older
  // generation re-syncs, so a κ history from before the OFF spell never returns
  // (#7733). Held off the car record (no new car field): car → generation.
  let _gen = 0;
  const _carGen = new WeakMap();

  // BRAKE THERMAL (#1577, default OFF, needs wheel state): disc heat from brake power, airflow cooling, pad fade past T_FADE0.
  // HEAT_K 0.0718: re-fit for RIM-speed power (G470), a braked rim runs ~2.5% under the body, so a rolling stop heats as before.
  const T_AMB = 100, T_FADE0 = 650, T_FADE1 = 950, FADE_MAX = 0.35, HEAT_K = 0.0718, COOL_0 = 0.03, COOL_V = 0.0012;
  let _thermal = false, _thermalResolved = false;
  function thermalEnabled() {
    if (!_thermalResolved) {
      _thermalResolved = true;
      _thermal = readFlag("apex26.brakeThermal", parseThermal, _thermal);
    }
    return _thermal;
  }
  function setThermal(v, persist = true) {
    _thermalResolved = true;
    _thermal = !!v;
    if (persist) writeFlag("apex26.brakeThermal", _thermal ? "1" : "0");
    return _thermal;
  }
  // Not M4.smoothEdge: FADE_MAX·x·x·(3−2x) associates left to right, and
  // 1 − FADE_MAX·smoothEdge(…) drifts by an ulp on ~9% of temperatures (#7895).
  function fadeOf(T) {
    const x = clamp((T - T_FADE0) / (T_FADE1 - T_FADE0), 0, 1);
    return 1 - FADE_MAX * x * x * (3 - 2 * x);
  }
  function discStep(T, w, v, dt) {
    const t = Number.isFinite(T) ? T : T_AMB;
    return clamp(t + (HEAT_K * w - (COOL_0 + COOL_V * Math.max(v, 0)) * (t - T_AMB)) * dt, T_AMB, 1200);
  }

  function resetThermal(c) {   // re-grid: discs back to ambient (#6877 P6)
    if (c.brakeTF != null) { c.brakeTF = c.brakeTR = T_AMB; c.brakeFade = 1; }
  }

  function resolveEnabled() {
    if (_resolved) return _enabled;
    _resolved = true;
    _enabled = readFlag("apex26.wheelState", parseEnabled, _enabled);   // unset / blocked: default OFF
    return _enabled;
  }

  /** Live opt-in. Default OFF. Tests / __apex use setEnabled. */
  function enabled() { return resolveEnabled(); }

  /** `persist` false = this session only (__apex.setPhysics({wheelState})); default persists. */
  function setEnabled(v, persist = true) {
    if (!!v && !(_resolved && _enabled)) _gen++;
    _resolved = true;
    _enabled = !!v;
    if (persist) writeFlag("apex26.wheelState", _enabled ? "1" : "0");
  }

  /** Sync rim speeds to body speed when missing or non-finite (jump/reset stand-in). */
  function ensure(c) {
    if (!c) return;
    const u = Number.isFinite(c.speed) ? c.speed : 0;
    if (!Number.isFinite(c.vwF)) c.vwF = u;
    if (!Number.isFinite(c.vwR)) c.vwR = u;
    if (!Number.isFinite(c.kappaF)) c.kappaF = 0;
    if (!Number.isFinite(c.kappaR)) c.kappaR = 0;
    if (!Number.isFinite(c.wheelSpin)) c.wheelSpin = 0;
  }

  /** ensure() plus a re-sync when c.speed jumped since the last step (placement). */
  function sync(c, dt) {
    const u = Number.isFinite(c.speed) ? c.speed : 0;
    if (Number.isFinite(c._wsV) && (_carGen.get(c) !== _gen || Math.abs(u - c._wsV) > RESYNC_A * Math.max(dt, 1 / 240))) {
      c.vwF = c.vwR = u; c.kappaF = c.kappaR = 0;
    }
    ensure(c);
  }

  function kappaOf(vw, vx) {
    return (vw - vx) / Math.max(Math.abs(vx), KAPPA_VMIN);
  }

  /**
   * |F(ρ)| / μ for one axle, with ρ = 1 at that axle's peak. Front: the
   * hold-less branch, abscissa ρ·CURVE_PEAK_X_F. Rear: the rear's floor, fall
   * and hold (as PlayerForces' Fyr), abscissa ρ·CURVE_PEAK_X.
   */
  function curveAt(rho, rear) {
    if (typeof TyreModel === "undefined" || !TyreModel.lateralCurve) return Math.min(1, rho);
    const TM = TyreModel;
    if (rear) {
      return Math.abs(TM.lateralCurve(rho * PhysicsConsts.tyrePeakX(true),
        TM.CURVE_FLOOR_R, TM.CURVE_FALL_W_R, TM.CURVE_HOLD_R));
    }
    return Math.abs(TM.lateralCurve(rho * PhysicsConsts.tyrePeakX(false)));
  }
  // F(x)/x, with its slope at 0 below 1e-3: the lateral share's ratio term. A named
  // function, not two closures per axleStep (no-alloc rule; #7399 row 16).
  function forcePerSlip(x, rear) {
    return x > 1e-3 ? curveAt(x, rear) / x : curveAt(1e-3, rear) / 1e-3;
  }

  /**
   * One axle: demand aReq (accel units, +drive / −brake) vs tyre Fx; update vw.
   * Pure over numbers; writes into `out` { vw, kappa, fx, locked, spinning }.
   *
   * @param {{ vw: number, kappa?: number }} state
   * @param {{ dt: number, vx: number, aReq: number, muLong: number, alphaN?: number, rear?: boolean }} params
   * @param {object} [out]
   */
  function axleStep(state, params, out) {
    const o = out || {};
    const dt = Math.max(+params.dt || 0, 0);
    const vx = +params.vx || 0;
    const aReq = +params.aReq || 0;
    const muLong = Math.max(+params.muLong || 0, 1e-6);
    const alphaN = +params.alphaN || 0;
    let vw = Number.isFinite(state.vw) ? state.vw : vx;

    if (!(dt > 0)) {
      o.vw = vw;
      o.kappa = kappaOf(vw, vx);
      o.fx = 0;
      o.locked = 0;
      o.spinning = 0;
      o.ach = 0;
      return o;
    }

    // Combined-slip abscissa: ρ=1 at THIS axle's lateralCurve peak on both
    // axes. The front curve (no hold) peaks at CURVE_PEAK_X_F; the rear passes
    // its own floor / fall / hold and peaks at CURVE_PEAK_X — the same shapes
    // PlayerForces' Fy path uses, and the same peaks stepPlayer divides alphaN by.
    const rear = !!params.rear;
    let kappa = clamp(kappaOf(vw, vx), -KAPPA_MAX, KAPPA_MAX);
    const kn = kappa / KAPPA_PEAK;
    const rho = Math.hypot(alphaN, kn);
    const f = curveAt(rho, rear);
    const share = rho > 1e-9 ? f / rho : 0;
    // Sign: drive (+κ) pushes the car forward (+Fx); brake (−κ) resists.
    let fx = muLong * share * kn;
    // Capacity clamp — |Fx| cannot exceed the long ellipse share of muLong.
    const fxCap = muLong * Math.max(f, 1e-6);
    if (fx > fxCap) fx = fxCap;
    if (fx < -fxCap) fx = -fxCap;

    // Closed-form κ* for the torque-limited regime: Fx(κ*) ≈ aReq.
    // Linearised near peak: Fx ≈ muLong·(κ/KAPPA_PEAK) while |κ|≪peak and α≈0.
    const kStar = clamp((aReq / muLong) * KAPPA_PEAK, -KAPPA_MAX, KAPPA_MAX);
    // Longitudinal room left by the lateral slip: an axle at its cornering peak has almost none.
    const room = Math.sqrt(Math.max(0.0025, 1 - Math.min(1, alphaN * alphaN)));
    const demandOver = Math.abs(aReq) > muLong * room * 0.98;

    if (!demandOver) {
      // Relax the SLIP (not the rim speed: that read a phantom lock under full throttle) toward κ*.
      const travel = Math.max(Math.abs(vx), KAPPA_VMIN) * dt;
      const a = 1 - Math.exp(-travel / KAPPA_RELAX_M);
      const k0 = Number.isFinite(state.kappa) ? clamp(state.kappa, -KAPPA_MAX, KAPPA_MAX) : kappa;
      vw = vx + (k0 + (kStar - k0) * a) * Math.max(Math.abs(vx), KAPPA_VMIN);
      if (vx > 0 && aReq < 0 && vw < 0) vw = 0;   // the KAPPA_VMIN floor must not push a braked rim below 0 (G471)
      // Recompute Fx at the relaxed state for telemetry.
      kappa = clamp(kappaOf(vw, vx), -KAPPA_MAX, KAPPA_MAX);
      const kn2 = kappa / KAPPA_PEAK;
      const rho2 = Math.hypot(alphaN, kn2);
      const f2 = curveAt(rho2, rear);
      const share2 = rho2 > 1e-9 ? f2 / rho2 : 0;
      fx = clamp(muLong * share2 * kn2, -muLong, muLong);
    } else {
      // Runaway: integrate I·ω̇ = (aReq − Fx)·m·R², clamped so vw never crosses vx in one step.
      const dv = ((aReq - fx) / WHEEL_J) * dt;
      let vw1 = vw + dv;
      if (vx >= 0 && vw > vx && vw1 < vx) vw1 = vx;
      if (vx >= 0 && vw < vx && vw1 > vx) vw1 = vx;
      if (vx < 0 && vw < vx && vw1 > vx) vw1 = vx;
      if (vx < 0 && vw > vx && vw1 < vx) vw1 = vx;
      // A brake stops the rim; it never spins it backwards under a forward-rolling body (#11033 G471).
      // vx > 0: from a standstill the same sign is a reverse drive demand.
      if (vx > 0 && aReq < 0 && vw1 < 0) vw1 = 0;
      // Bound the rim to the κ range so over-demand cannot run it away (heat and fx stay sane on the next brake).
      const vSpan = KAPPA_MAX * Math.max(Math.abs(vx), KAPPA_VMIN);
      vw1 = clamp(vw1, vx - vSpan, vx + vSpan);
      vw = vw1;
      kappa = clamp(kappaOf(vw, vx), -KAPPA_MAX, KAPPA_MAX);
    }

    o.vw = vw;
    o.kappa = kappa;
    o.fx = fx;
    // What the tyre actually delivered toward the demand (accel units, ≥ 0):
    // all of it while torque-limited, the sliding force once it ran away.
    o.ach = demandOver ? Math.min(Math.abs(aReq), Math.max(0, fx * Math.sign(aReq))) : Math.abs(aReq);
    const knAbs = Math.abs(kappa) / KAPPA_PEAK;
    // Lock/spin follow the travel direction: in reverse a rim slower than the body has κ > 0.
    const kDir = vx < 0 ? -kappa : kappa;
    o.locked = kDir < 0 ? clamp((knAbs - LOCK_KAPPA) / LOCK_SPAN, 0, 1) : 0;
    o.spinning = kDir > 0 ? clamp((knAbs - SPIN_KAPPA) / LOCK_SPAN, 0, 1) : 0;
    // Lateral share of the combined force: F(ρ)·|αN|/ρ against the pure-lateral F(|αN|). Free roll is 1.
    const aN = Math.abs(alphaN), rhoL = Math.hypot(aN, knAbs);
    o.latScale = clamp(forcePerSlip(rhoL, rear) / forcePerSlip(aN, rear), 0.05, 1);
    return o;
  }

  // Scratch bags — one step, no alloc.
  const _fOut = {};
  const _rOut = {};
  // Pooled axleStep inputs (audit4 P2): axleStep reads them before it writes its out bag and keeps none.
  const _fState = { vw: 0.5, kappa: 0.5 };
  const _rState = { vw: 0.5, kappa: 0.5 };
  const _fIn = { dt: 0.5, vx: 0.5, aReq: 0.5, muLong: 0.5, alphaN: 0.5, rear: false };
  const _rIn = { dt: 0.5, vx: 0.5, aReq: 0.5, muLong: 0.5, alphaN: 0.5, rear: true };
  const _results = { latScaleF: 1, latScaleR: 1, fxF: 0, fxR: 0, shortfall: 0 };

  /** PlayerForces hook: mutates rim speeds, kappa, wheelLock, wheelSpin on `c`; returns lateral grip scales and `shortfall` ∈ [0, 1] (the demand the tyres did not deliver). opts: Vehicle.wheel. */
  function stepPlayer(c, opts) {
    if (!enabled() || !c || !opts) {
      _results.latScaleF = _results.latScaleR = 1;
      _results.fxF = _results.fxR = _results.shortfall = 0;
      return _results;
    }
    const dt = opts.dt;
    sync(c, dt);
    const vx = c.speed || 0;
    let aReqF = +opts.aReqF || 0, aReqR = +opts.aReqR || 0;
    // The chassis integrated the original demand, so include pressure/torque cuts in its correction.
    const want = Math.abs(aReqF) + Math.abs(aReqR);
    if (thermalEnabled()) {
      // Brake power is force × RIM speed: a locked disc does no work and does not heat (#11033 G470).
      const b = opts.braking, wF = b ? Math.max(-aReqF, 0) : 0, wR = b ? Math.max(-aReqR, 0) : 0;
      c.brakeTF = discStep(c.brakeTF, wF * Math.abs(c.vwF), vx, dt);
      c.brakeTR = discStep(c.brakeTR, wR * Math.abs(c.vwR), vx, dt);
      const fF = fadeOf(c.brakeTF), fR = fadeOf(c.brakeTR);
      c.brakeFade = wF + wR > 1e-6 ? (fF * wF + fR * wR) / (wF + wR) : Math.min(fF, fR);
      // Faded pads clamp less torque at the same pedal: the axle sees the faded demand, so
      // it locks later, and the undelivered fade reaches the chassis through `ach` below.
      if (b) { if (aReqF < 0) aReqF *= fF; if (aReqR < 0) aReqR *= fR; }
    }
    if (assistLevel() !== "off") {
      const A = ASSIST[_level];
      const lf = c._absF || (c._absF = { on: 0, t: 0 });
      const lr = c._tcR || (c._tcR = { on: 0, t: 0 });
      const lb = c._absR || (c._absR = { on: 0, t: 0 });
      // ABS: both axles' brake demand while rolling forwards (#7741); TC: rear drive demand.
      if (aReqF < 0 && vx > KAPPA_VMIN) aReqF = clampDemand(lf, c.kappaF, c.kappaF < 0, aReqF, A.abs, A.cut, dt, +opts.muLongF || 0);
      else lf.on = 0;
      if (aReqR < 0 && vx > KAPPA_VMIN) aReqR = clampDemand(lb, c.kappaR, c.kappaR < 0, aReqR, A.abs, A.cut, dt, +opts.muLongR || 0);
      else lb.on = 0;
      if (aReqR > 0) aReqR = clampDemand(lr, c.kappaR, c.kappaR > 0, aReqR, A.tc, A.cut, dt, +opts.muLongR || 0);
      else lr.on = 0;
    }
    const muLongF = Math.max(1e-3, +opts.muLongF || 0);
    const muLongR = Math.max(1e-3, +opts.muLongR || 0);

    const csF = Math.max(+opts.csFront || 130, 1);
    const csR = Math.max(+opts.csRear || 160, 1);
    const muLatF = Math.max(+opts.muLatF || 1, 0.5);
    const muLatR = Math.max(+opts.muLatR || 1, 0.5);
    const peakXF = PhysicsConsts.tyrePeakX(false);
    const peakXR = PhysicsConsts.tyrePeakX(true);
    const alphaNF = (opts.slipF || 0) * csF / muLatF / peakXF;
    const alphaNR = (opts.slipR || 0) * csR / muLatR / peakXR;

    _fState.vw = c.vwF; _fState.kappa = c.kappaF;
    _fIn.dt = dt; _fIn.vx = vx; _fIn.aReq = aReqF; _fIn.muLong = muLongF; _fIn.alphaN = alphaNF;
    axleStep(_fState, _fIn, _fOut);
    _rState.vw = c.vwR; _rState.kappa = c.kappaR;
    _rIn.dt = dt; _rIn.vx = vx; _rIn.aReq = aReqR; _rIn.muLong = muLongR; _rIn.alphaN = alphaNR;
    axleStep(_rState, _rIn, _rOut);

    c.vwF = _fOut.vw;
    c.vwR = _rOut.vw;
    c.kappaF = _fOut.kappa;
    c.kappaR = _rOut.kappa;
    c._wsV = vx;
    if (_carGen.get(c) !== _gen) _carGen.set(c, _gen);
    c.wheelLock = opts.braking ? Math.max(_fOut.locked, _rOut.locked * 0.85) : 0;
    c.wheelSpin = (!opts.braking && opts.thrOn) ? _rOut.spinning : 0;
    // Keep axFrac* meaningful for coach / debris: |κn| capped at 1.
    c.axFracF = Math.min(1, Math.abs(c.kappaF) / KAPPA_PEAK);
    c.axFracR = Math.min(1, Math.abs(c.kappaR) / KAPPA_PEAK);
    c.axFrac = Math.max(c.axFracF, c.axFracR);
    c.slipFactor = Math.sqrt(Math.max(0, 1 - c.axFracR * c.axFracR));

    _results.shortfall = want > 1e-6 ? clamp(1 - (_fOut.ach + _rOut.ach) / want, 0, 1) : 0;
    _results.latScaleF = clamp(_fOut.latScale != null ? _fOut.latScale : 1, 0.05, 1);
    _results.latScaleR = clamp(_rOut.latScale != null ? _rOut.latScale : 1, 0.05, 1);
    _results.fxF = _fOut.fx || 0;
    _results.fxR = _rOut.fx || 0;
    return _results;
  }

  // ensure/sync/kappaOf + the KAPPA_*/WHEEL_J/LOCK_*/SPIN_*/RESYNC_* knobs are
  // stepPlayer internals, as are fadeOf/discStep (#11600) — tests drive axleStep / stepPlayer / enabled only.
  return Object.freeze({
    enabled, setEnabled, axleStep, stepPlayer, assistLevel, setAssistLevel, mode, setMode,
    thermalEnabled, setThermal, resetThermal,
  });
})();
