/* KerbRumble — F1-style red/white kerb thump train (Radio r9, #11138).
   One thump per assumed stripe pitch; rate = ground speed / KERB_STRIPE_PITCH_M.
   Fixed graph built in attach(); update() only aims params. Sits on sfxBus. */
"use strict";

var KerbRumble = (function () {
  /** Assumed painted stripe length along the kerb (most circuits ~1 m). */
  const KERB_STRIPE_PITCH_M = 1;
  /** Peak continuous gain at vTop — below field-contact one-shots (~0.26). */
  const KERB_GAIN_PEAK = 0.13;
  const KERB_GAIN_FLOOR = 0.014;
  const ENTRY_THUD_GAIN = 0.11;
  const ENTRY_THUD_HZ = 95;
  const ENTRY_THUD_DUR = 0.04;
  const MOD_DEPTH_FRAC = 0.72;
  const CONTACT_NOISE_PEAK = 0.26;
  /** Sticky gate: kerbLive and layer stay armed briefly after onKerb flickers off (#11138). */
  const KERB_CUE_HOLD = 0.10;

  function clamp01(x) { return GameAudioSignal.clamp01(x); }

  function speedMpsFrom01(speed01, vTopMps) {
    const top = Math.max(1, +vTopMps || 85);
    return clamp01(speed01) * top;
  }

  /** Pure: thump rate in Hz from ground speed (m/s). */
  function thumpRateHz(speedMps) {
    const v = Math.max(0, +speedMps || 0);
    return v / KERB_STRIPE_PITCH_M;
  }

  /** Pure: thump rate when only normalized speed01 and vTop are known. */
  function thumpRateFromSpeed01(speed01, vTopMps) {
    return thumpRateHz(speedMpsFrom01(speed01, vTopMps));
  }

  /** Pure: worst-case summed gain on outGain.gain at full stripe (+1 square). */
  function kerbSummedPeakLevel(speed01) {
    const lvl = layerGain({ onKerb: true, speed01: speed01, sfxOn: true });
    if (!(lvl > 0)) return 0;
    const biasFrac = (1 - MOD_DEPTH_FRAC) * 0.55;
    return lvl * (1 + MOD_DEPTH_FRAC + biasFrac);
  }

  /** Pure: continuous layer gain (0 off kerb or SFX off). */
  function layerGain(opts) {
    const o = opts || {};
    if (!o.onKerb || o.sfxOn === false) return 0;
    const s = clamp01(o.speed01);
    return KERB_GAIN_FLOOR + (KERB_GAIN_PEAK - KERB_GAIN_FLOOR) * s;
  }

  /** Pure: SFX-off and off-kerb both silence (done-when). */
  function outputLevel(opts) { return layerGain(opts); }

  let ctx = null, bus = null;
  let rattleSrc = null, rattleFilter = null, outGain = null;
  let modOsc = null, modDepth = null, modBias = null;
  let loopNoiseFn = null, noiseFn = null;
  let wasOnKerb = false;
  let holdRemain = 0;
  let lastSpeed01 = 0;
  let lastUpdateT = 0;
  let lastThumpHz = 0;
  let lastLevel = 0;
  // Off the bus from the first quiet frame until a kerb contact, and again once faded (#13713):
  // the rattle loop, square mod and bias otherwise render silence all race. `plugged` is
  // the wanted state; idle(true) (engine.js idleLayers) owns the wire while idled.
  const UNPLUG_AFTER = 0.5;   // 10 time constants of the 0.05 s fade
  let plugged = false, idled = false, quietAt = 0;

  function wire(on) {
    if (!outGain || !bus) return;
    try { if (on) outGain.connect(bus); else outGain.disconnect(); } catch (e) { /* torn down */ }
  }
  function plug(on) {
    if (!!on === plugged) return;
    plugged = !!on;
    if (!idled) wire(plugged);
  }
  function idle(on) {
    if (!outGain || !!on === idled) return;
    idled = !!on;
    if (plugged) wire(!idled);
  }

  // update() runs every frame (engine.js setEngine): the aim opts and the layerGain
  // record are module consts, never per-call literals (#12602 R2). GameAudioSignal.aim
  // only reads its opts.
  const AIM_GAIN = Object.freeze({ key: "_kerbAim", abs: 1e-4, gain: true });
  const AIM_HZ = Object.freeze({ key: "_kerbAim", rel: 1e-4, bare: true });
  const AIM_MOD_HZ = Object.freeze({ key: "_kerbAim", rel: 1e-3, bare: true });
  const AIM_BIAS = Object.freeze({ key: "_kerbBias", abs: 1e-4, bare: true });
  const layerArg = { onKerb: false, speed01: 0, sfxOn: true };

  function aim(node, target, t, tau, opts) {
    GameAudioSignal.aim(node, target, t, tau, opts || AIM_GAIN);
  }

  function aimHz(filter, hz, t) {
    if (!filter || !filter.frequency) return;
    if (Math.abs((filter.frequency._apexHz ?? -1) - hz) > 10) {
      aim(filter.frequency, hz, t, 0.08, AIM_HZ);
      filter.frequency._apexHz = hz;
    }
  }

  function fireEntryThud(t, level, pitch) {
    if (!noiseFn) return;
    // noise()'s `when` is an offset from the context's now (signal.js noiseBurst): start at the update's t.
    noiseFn(ENTRY_THUD_GAIN * level, ENTRY_THUD_DUR, ENTRY_THUD_HZ * pitch, Math.max(0, t - ctx.currentTime));
  }

  function attach(audioCtx, sfxBus, deps) {
    detach();
    if (!audioCtx || !sfxBus) return null;
    const d = deps || {};
    loopNoiseFn = d.loopNoise || null;
    noiseFn = d.noise || null;
    if (!loopNoiseFn || !noiseFn) {
      try {
        const sig = GameAudioSignal.audio();
        if (!loopNoiseFn && sig) loopNoiseFn = sig.loopNoise;
        if (!noiseFn && sig) noiseFn = sig.noise;
      } catch (e) { /* signal not ready */ }
    }
    if (!loopNoiseFn) return null;
    ctx = audioCtx;
    bus = sfxBus;
    rattleSrc = ctx.createBufferSource();
    rattleSrc.buffer = loopNoiseFn("kerb", 0.45);
    rattleSrc.loop = true;
    rattleFilter = ctx.createBiquadFilter();
    rattleFilter.type = "bandpass";
    rattleFilter.frequency.value = 420;
    rattleFilter.Q.value = 0.9;
    outGain = ctx.createGain();
    outGain.gain.value = 0;
    modOsc = ctx.createOscillator();
    modOsc.type = "square";
    modOsc.frequency.value = 12;
    modDepth = ctx.createGain();
    modDepth.gain.value = 0;
    if (typeof ctx.createConstantSource === "function") {
      modBias = ctx.createConstantSource();
      modBias.offset.value = 0;
      modBias.connect(outGain.gain);
      modBias.start();
    } else modBias = null;
    rattleSrc.connect(rattleFilter).connect(outGain).connect(bus);   // the first quiet update unplugs it: plug()
    modOsc.connect(modDepth);
    modDepth.connect(outGain.gain);
    modOsc.start();
    rattleSrc.start();
    wasOnKerb = false;
    holdRemain = 0;
    lastSpeed01 = 0;
    lastUpdateT = 0;
    lastThumpHz = 0;
    lastLevel = 0;
    plugged = true; idled = false;
    quietAt = 0;
    return {
      src: rattleSrc, filter: rattleFilter, gain: outGain,
    };
  }

  function detach() {
    const t0 = ctx && ctx.currentTime != null ? ctx.currentTime : 0;
    silence(t0);
    // Stop after the 50 ms fade has settled (the stopEngine convention, engine.js): a stop
    // at t0 + 0.02 caught the gain near 67% and clicked on pause/finish (#11462).
    const stop = (n) => { try { if (n) n.stop(t0 + 0.35); } catch (e) { /* torn down */ } };
    stop(rattleSrc); stop(modOsc); if (modBias) stop(modBias);
    const dead = [rattleFilter, outGain, modDepth, modBias];
    rattleSrc = rattleFilter = outGain = modOsc = modDepth = modBias = null;
    ctx = bus = loopNoiseFn = noiseFn = null;
    plugged = idled = false;
    quietAt = 0;
    wasOnKerb = false;
    holdRemain = 0;
    lastSpeed01 = 0;
    lastUpdateT = 0;
    lastThumpHz = 0;
    lastLevel = 0;
    return dead;
  }

  function silence(t) {
    if (outGain) aim(outGain, 0, t, 0.05);
    if (modDepth) modDepth.gain.setTargetAtTime(0, t, 0.05);
    if (modBias && modBias.offset) aim(modBias.offset, 0, t, 0.05, AIM_BIAS);
    lastLevel = 0;
  }

  function update(st) {
    if (!ctx || !outGain || !modOsc) return;
    const s = st || {};
    const t = s.t != null ? s.t : ctx.currentTime;
    let dt = s.dt;
    if (dt == null || !(dt >= 0)) {
      dt = lastUpdateT > 0 ? Math.max(0, Math.min(0.05, t - lastUpdateT)) : 0;
    }
    lastUpdateT = t;
    const onKerb = !!s.onKerb;
    // Transpose the thud and noise band without changing the speed-driven stripe cadence.
    const level = s.level ?? 1, pitch = s.pitch ?? 1;
    const sfxOn = s.sfxOn !== false && level > 0;
    const speed01 = clamp01(s.speed01);
    const vTop = s.vTopMps != null ? s.vTopMps : 85;
    const holdBefore = holdRemain;
    if (!sfxOn) holdRemain = 0;
    else if (onKerb) {
      holdRemain = KERB_CUE_HOLD;
      lastSpeed01 = speed01;
    } else holdRemain = Math.max(0, holdRemain - dt);
    const kerbActive = sfxOn && (onKerb || holdRemain > 0);
    if (kerbActive) { plug(true); quietAt = t + UNPLUG_AFTER; }
    else if (plugged && t >= quietAt) plug(false);
    const speedForLayer = onKerb ? speed01 : (kerbActive ? lastSpeed01 : 0);
    // Allow a louder low-speed rumble without exceeding the full-speed modulation budget.
    layerArg.onKerb = kerbActive; layerArg.speed01 = speedForLayer; layerArg.sfxOn = sfxOn;
    const lvl = Math.min(KERB_GAIN_PEAK, level * layerGain(layerArg));
    const hz = kerbActive && sfxOn ? thumpRateFromSpeed01(speedForLayer, vTop) : 0;
    if (kerbActive && !wasOnKerb && holdBefore <= 0) fireEntryThud(t, level, pitch);
    const hadMod = lastThumpHz > 0 || lastLevel > 0;
    aim(outGain, lvl, t, 0.05);
    if (kerbActive && hz > 0.5) {
      aim(modOsc.frequency, Math.min(120, hz), t, 0.04, AIM_MOD_HZ);
      const depth = lvl * (modBias ? MOD_DEPTH_FRAC : MOD_DEPTH_FRAC * 1.15);
      const bias = modBias ? lvl * (1 - MOD_DEPTH_FRAC) * 0.55 : 0;
      aim(modDepth, depth, t, 0.05);
      if (modBias && modBias.offset) aim(modBias.offset, bias, t, 0.05, AIM_BIAS);
      const bright = (280 + 520 * speedForLayer) * pitch;
      aimHz(rattleFilter, bright, t);
      lastLevel = lvl;
      lastThumpHz = hz;
    } else if (modDepth && (hadMod || wasOnKerb)) {
      aim(modDepth, 0, t, 0.05);
      if (modBias && modBias.offset) aim(modBias.offset, 0, t, 0.05, AIM_BIAS);
      aim(modOsc.frequency, 0, t, 0.06, AIM_MOD_HZ);
      lastThumpHz = 0;
      lastLevel = 0;
    }
    wasOnKerb = kerbActive;
  }

  /** Cheap per-frame read of inspect().kerbLive (engine.js setEngine): no allocation. */
  function live() { return wasOnKerb; }

  function inspect() {
    return {
      level: outGain ? +(outGain._kerbAim ?? outGain.gain.value).toFixed(5) : +lastLevel.toFixed(5),
      thumpHz: +lastThumpHz.toFixed(3),
      thumpRate: +lastThumpHz.toFixed(3),
      brightnessHz: rattleFilter ? Math.round(rattleFilter.frequency._apexHz ?? rattleFilter.frequency.value) : 0,
      kerbLive: wasOnKerb,
      plugged: plugged && !idled,
      gainPeakBudget: KERB_GAIN_PEAK,
      contactReferencePeak: CONTACT_NOISE_PEAK,
    };
  }

  const api = {
    attach, detach, silence, update, inspect, live, idle,
    _test: Object.freeze({ CONTACT_NOISE_PEAK, thumpRateFromSpeed01, outputLevel, kerbSummedPeakLevel }),
  };
  return api;
})();
Object.freeze(KerbRumble);