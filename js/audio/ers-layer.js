/* ErsLayer — player-car MGU-K electric layer and overtake/boost cue.
   Fixed node set built once in attach(); update() only aims existing params
   via setTargetAtTime. Zero nodes per frame. Reads ERS/battery/boost state
   that GameAudio.setEngine already receives (game.js _engArg: deploy, energy,
   brake, ax) — never writes car state. */
"use strict";

var ErsLayer = (function () {
  const DEPLOY_HZ0 = 720, DEPLOY_HZ_SPAN = 600;
  const HARVEST_HZ0 = 380, HARVEST_HZ_SPAN = 340;
  const SUSTAIN_HZ = 440, CUE_HZ = 660, CUE_PEAK = 0.018;
  const EMPTY = 1e-4, DEPLOY_GATE = 0.12, HARVEST_GATE = 0.04, CUE_REARM = 0.12;

  function clamp01(x) { return GameAudioSignal.clamp01(x); }
  const AUDIO_LAYER_KEY = typeof Symbol !== "undefined" && Symbol.for ? Symbol.for("apex.audioLayer") : null;
  function publishAudioLayer(name, hooks) {
    // ers-layer.js can evaluate before signal.js (a concatenated unit boot).
    let ga = null;
    try { ga = GameAudioSignal.audio(); } catch (e) { ga = null; }
    if (ga && typeof ga.registerLayer === "function") ga.registerLayer(name, hooks);
    else if (ga) {
      const q = ga._layerQueue || (ga._layerQueue = []);
      let at = -1;
      for (let i = 0; i < q.length; i++) if (q[i].name === name) { at = i; break; }
      const row = { name: name, hooks: hooks };
      if (at >= 0) q[at] = row; else q.push(row);
    }
  }

  function socK(energy) { return 0.22 + 0.78 * clamp01(energy); }

  function isLive(energy, layerOn, ersOn) {
    return layerOn !== false && ersOn !== false && clamp01(energy) > EMPTY;
  }

  /** Deploy whine may stay live on an Overtake push after BOOST has drained the pack. */
  function deployLive(energy, layerOn, ersOn, otOn) {
    return isLive(energy, layerOn, ersOn)
      || (layerOn !== false && ersOn !== false && !!otOn);
  }

  /** Deploy whine Hz: rises with deploy power; sagging pack drops ~12%. */
  function deployHz(deploy, energy, otOn) {
    const d = clamp01(deploy);
    const e = clamp01(energy);
    const flatOt = !!otOn && e <= EMPTY;
    const low = flatOt ? 1 : (e < 0.2 ? 0.88 + 0.12 * (e / 0.2) : 1);
    return (DEPLOY_HZ0 + DEPLOY_HZ_SPAN * d) * low;
  }

  /** Harvest/regen Hz: lower register, braking-linked, never overlaps deploy. */
  function harvestHz(brake) { return HARVEST_HZ0 + HARVEST_HZ_SPAN * clamp01(brake); }

  function deployGain(deploy, energy, opts) {
    const o = opts || {};
    if (!deployLive(energy, o.layerOn, o.ersOn, o.otOn)) return 0;
    const d = clamp01(deploy);
    if (!(d > 0)) return 0;
    const e = clamp01(energy);
    const flatOt = !!o.otOn && e <= EMPTY;
    const low = flatOt ? 1 : (e < 0.2 ? e / 0.2 : 1);
    const packK = flatOt ? 1 : (0.35 + 0.65 * e);
    const part = o.partBias != null ? o.partBias : 1;
    const tune = o.boostTune != null ? o.boostTune : 1;
    const s = o.speed != null ? clamp01(o.speed) : 0.75;
    return (0.005 + 0.010 * d * packK) * (0.4 + 0.6 * low)
      * part * tune * (0.42 + 0.58 * Math.max(s, 0.04));
  }

  function harvestGain(brake, energy, deploy, opts) {
    const o = opts || {};
    if (!isLive(energy, o.layerOn, o.ersOn)) return 0;
    if (clamp01(deploy) >= 0.05) return 0;
    const b = clamp01(brake);
    if (!(b > HARVEST_GATE)) return 0;
    const e = clamp01(energy);
    const headroom = 1 - e;
    if (!(headroom > EMPTY)) return 0;
    return (0.008 + 0.022 * b) * socK(energy) * headroom * (o.harvestTune ?? 1);
  }

  function sustainGain(on, energy, opts) {
    const o = opts || {};
    if (!on || !isLive(energy, o.layerOn, o.ersOn)) return 0;
    const tune = o.boostTune != null ? o.boostTune : 1;
    return 0.003 * socK(energy) * tune;
  }

  const pitchAim = { key: "_ersAim", rel: 1e-4 }, gainAim = { key: "_ersAim", abs: 1e-4 };
  function aim(param, target, t, tau, opts = gainAim) {
    GameAudioSignal.aim(param, target, t, tau, opts);
  }
  // Ten mute-ramp time constants retain the audible tail. Oscillators keep
  // running; the first live update aims their current pitch before the gain.
  function moving(node, on, t, tau) {
    if (on) { node._ersMuteUntil = undefined; return true; }
    if (node._ersMuteUntil === undefined) node._ersMuteUntil = t + 10 * tau;
    return t < node._ersMuteUntil;
  }

  // Harvest, sustain and cue sit at gain 0 for most of a race: their gains leave the bus
  // while silent and rejoin before the first live aim (#13713). `_ersPlugged` is the wire
  // outside idle; idle(true) unplugs all four, idle(false) plugs all four back and the next
  // update re-unplugs the silent ones. Deploy stays wired (it tracks the throttle).
  function plug(g, on) {
    if (!g || !!on === !!g._ersPlugged) return;
    g._ersPlugged = !!on;
    if (idled || !dest) return;
    try { if (on) g.connect(dest); else g.disconnect(); } catch (e) { /* torn down */ }
  }
  // Plug while `live`; unplug `hold` s after it went silent (10 time constants of its fade).
  function gate(g, live, t, hold) {
    if (!g) return;
    if (live) { g._ersQuietAt = t + hold; plug(g, true); }
    else if (g._ersPlugged && !(t < g._ersQuietAt)) plug(g, false);
  }

  let ctx = null, dest = null;
  let deployOsc = null, deployHp = null, deployG = null;
  let harvestOsc = null, harvestBp = null, harvestG = null;
  let sustainOsc = null, sustainG = null;
  let cueOsc = null, cueG = null;
  let wasBoost = false, reseed = false, cueFired = 0, lastCueT = -1e9, built = 0;

  function stopNode(n) {
    try { if (n && n.stop) n.stop(); } catch (e) { /* already stopped */ }
    try { if (n && n.disconnect) n.disconnect(); } catch (e) { /* torn down */ }
  }

  function detach() {
    stopNode(deployOsc); stopNode(deployHp); stopNode(deployG);
    stopNode(harvestOsc); stopNode(harvestBp); stopNode(harvestG);
    stopNode(sustainOsc); stopNode(sustainG);
    stopNode(cueOsc); stopNode(cueG);
    deployOsc = deployHp = deployG = null;
    harvestOsc = harvestBp = harvestG = null;
    sustainOsc = sustainG = cueOsc = cueG = null;
    ctx = dest = null;
    wasBoost = false;
    lastCueT = -1e9;
    idled = false;
  }

  // Audio idle, on by default (#5053; engine.js owns the switch and the timing: LAB_AUDIO_IDLE).
  // idle(true) unplugs the four output gains from the bus once silence() has
  // faded them; idle(false) plugs them back. Same nodes, same ctx.
  let idled = false;
  function idle(on) {
    if (!ctx || !dest || !deployG || !!on === idled) return;
    const outs = [deployG, harvestG, sustainG, cueG];
    for (let i = 0; i < outs.length; i++) {
      const g = outs[i];
      if (!g) continue;
      // Wake plugs every output back; update()'s gate() re-unplugs a silent one on its next frame.
      if (!on && g !== deployG) g._ersPlugged = true;
      try { if (on) g.disconnect(); else g.connect(dest); } catch (e) { /* torn down */ }
    }
    idled = !!on;
  }

  function attach(ac, bus) {
    if (!ac || !bus) return;
    if (ctx === ac && dest === bus && deployOsc) return;
    detach();
    ctx = ac;
    dest = bus;
    deployOsc = ctx.createOscillator();
    deployOsc.type = "sine";
    deployOsc.frequency.value = DEPLOY_HZ0;
    deployHp = ctx.createBiquadFilter();
    deployHp.type = "lowpass";
    deployHp.frequency.value = 1800;
    deployHp.Q.value = 0.5;
    deployG = ctx.createGain();
    deployG.gain.value = 0;
    deployOsc.connect(deployHp).connect(deployG).connect(dest);

    harvestOsc = ctx.createOscillator();
    harvestOsc.type = "sine";
    harvestOsc.frequency.value = HARVEST_HZ0;
    harvestBp = ctx.createBiquadFilter();
    harvestBp.type = "bandpass";
    harvestBp.frequency.value = HARVEST_HZ0;
    harvestBp.Q.value = 5;
    harvestG = ctx.createGain();
    harvestG.gain.value = 0;
    harvestOsc.connect(harvestBp).connect(harvestG);   // joins dest on the first live aim: gate()

    sustainOsc = ctx.createOscillator();
    sustainOsc.type = "sine";
    sustainOsc.frequency.value = SUSTAIN_HZ;
    sustainG = ctx.createGain();
    sustainG.gain.value = 0;
    sustainOsc.connect(sustainG);

    cueOsc = ctx.createOscillator();
    cueOsc.type = "sine";
    cueOsc.frequency.value = CUE_HZ;
    cueG = ctx.createGain();
    cueG.gain.value = 0;
    cueOsc.connect(cueG);

    try { deployOsc.start(); } catch (e) { /* started */ }
    try { harvestOsc.start(); } catch (e) { /* started */ }
    try { sustainOsc.start(); } catch (e) { /* started */ }
    try { cueOsc.start(); } catch (e) { /* started */ }
    built++;
  }

  // External silence (a pause: stopEngine) re-seeds the boost edge on the next
  // update, so a resume with deploy still held does not chirp a second cue.
  function silence(t) { silenceGraph(t); reseed = true; }

  function silenceGraph(t) {
    if (!ctx) return;
    const at = t != null ? t : ctx.currentTime;
    aim(deployG && deployG.gain, 0, at, 0.06);
    aim(harvestG && harvestG.gain, 0, at, 0.06);
    aim(sustainG && sustainG.gain, 0, at, 0.06);
    if (cueG) {
      cueG.gain.cancelScheduledValues(at);
      cueG.gain.setTargetAtTime(0, at, 0.04);
      cueG.gain._ersAim = 0;
    }
    wasBoost = false;
  }

  function fireCue(t, tune) {
    const peak = CUE_PEAK * (tune != null ? tune : 1);
    if (!cueG || !ctx || !(peak > 0)) return;
    const at = t != null ? t : ctx.currentTime;
    if (at - lastCueT < CUE_REARM) return;
    lastCueT = at;
    cueFired++;
    gate(cueG, true, at, 0.6);   // the envelope ends ~0.04 + 10 × 0.05 s after the onset
    const g = cueG.gain;
    if (g.cancelScheduledValues) g.cancelScheduledValues(at);
    g.setTargetAtTime(peak, at, 0.015);
    g.setTargetAtTime(0, at + 0.04, 0.05);
    g._ersAim = 0;
  }

  function cueBoost(t, tune) { fireCue(t, tune); }

  function update(st) {
    if (!ctx || !deployG) return;
    const s = st || {};
    const t = s.t != null ? s.t : ctx.currentTime;
    const energy = clamp01(s.energy != null ? s.energy : 1);
    const deploy = clamp01(s.deploy != null ? s.deploy : 0);
    const brakeIn = clamp01(s.brake != null ? s.brake : 0);
    const ax = +s.ax || 0;
    const brake = Math.max(brakeIn, ax < 0 ? clamp01(-ax / 22) : 0);
    const on = isLive(energy, s.layerOn, s.ersOn);
    const depOn = deployLive(energy, s.layerOn, s.ersOn, s.otOn);
    const dGain = depOn ? deployGain(deploy, energy, s) : 0;
    const hGain = on ? harvestGain(brake, energy, deploy, s) : 0;
    const boostActive = on && s.boostTune !== 0 && !!(s.boost || s.otOn || deploy > DEPLOY_GATE);
    if (reseed) { reseed = false; wasBoost = boostActive; }
    if (boostActive && !wasBoost) fireCue(t, s.boostTune);
    if ((!on || s.boostTune === 0) && wasBoost) silenceGraph(t);
    wasBoost = boostActive;
    const sGain = sustainGain(boostActive, energy, s);
    gate(harvestG, hGain > 0, t, 0.8);
    gate(sustainG, sGain > 0, t, 0.7);
    gate(cueG, false, t, 0);
    if (moving(deployG, depOn, t, 0.10) && deployOsc) {
      aim(deployOsc.frequency, deployHz(deploy, energy, s.otOn), t, 0.06, pitchAim);
    }
    if (moving(harvestG, on && hGain > 0, t, 0.08)) {   // audible, not just switched on (#5052)
      if (harvestOsc) aim(harvestOsc.frequency, harvestHz(brake), t, 0.08, pitchAim);
      if (harvestBp) aim(harvestBp.frequency, harvestHz(brake), t, 0.08, pitchAim);
    }
    if (moving(sustainG, on, t, 0.07) && sustainOsc) aim(sustainOsc.frequency, SUSTAIN_HZ, t, 0.10, pitchAim);
    aim(deployG.gain, dGain, t, deploy > 0 ? 0.05 : 0.10);
    aim(harvestG.gain, hGain, t, 0.08);
    aim(sustainG.gain, sGain, t, 0.07);
  }

  function attached() { return !!(ctx && deployOsc); }
  function deployLevel() { return deployG ? +deployG.gain.value : 0; }
  function harvestLevel() { return harvestG ? +harvestG.gain.value : 0; }
  function sustainLevel() { return sustainG ? +sustainG.gain.value : 0; }
  function builds() { return built | 0; }

  function inspect() {
    return {
      attached: attached(),
      deploy: deployLevel(),
      harvest: harvestLevel(),
      sustain: sustainLevel(),
      deployHz: deployOsc ? +deployOsc.frequency.value : 0,
      harvestHz: harvestOsc ? +harvestOsc.frequency.value : 0,
      cueFired: cueFired | 0,
      builds: built | 0,
      deployMethod: deployG && deployG.gain.lastMethod || (deployG && deployG.gain._ersAim != null ? "target" : null),
      harvestMethod: harvestG && harvestG.gain.lastMethod || null,
    };
  }

  const layerHooks = { order: 30, idle(on) { idle(on); } };
  publishAudioLayer("ers", layerHooks);
  const api = {
    attach, detach, silence, update, cueBoost, inspect, idle, deployLevel,
    // Test seams only (tests/unit/ers-audio-layer.test.mjs); no js/ or tools/ reader (#10299 m2).
    _test: Object.freeze({ builds, deployHz, deployGain, harvestHz, harvestGain, isLive }),
  };
  if (AUDIO_LAYER_KEY) Object.defineProperty(api, AUDIO_LAYER_KEY, { value: layerHooks });
  return api;
})();
Object.freeze(ErsLayer);
