// kerb-rumble-hold — onKerb edge flicker must not re-fire entry thud or stack rumble() (#11138).
// Run: node --test tests/unit/kerb-rumble-hold.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

const SR = 44100;

function param(v) {
  const p = {
    value: v, sets: 0,
    setTargetAtTime(x) { p.sets++; p.value = x; },
    setValueAtTime(x) { p.sets++; p.value = x; },
    linearRampToValueAtTime(x) { p.sets++; p.value = x; },
    exponentialRampToValueAtTime(x) { p.sets++; p.value = x; },
    cancelScheduledValues() {},
  };
  return p;
}

const stopLog = [];

function mk(kind) {
  return {
    kind, connections: [], connect(t) { this.connections.push(t); return t; }, disconnect() {},
    start() {}, stop(t) { stopLog.push({ kind, t }); }, type: "", loop: false, buffer: null,
    gain: param(1), frequency: param(440), Q: param(1),
  };
}

function bootKerb(deps, opts = {}) {
  const ctx = {
    currentTime: 0, sampleRate: SR, destination: mk("dest"),
    createGain: () => mk("gain"),
    createBiquadFilter: () => mk("biquad"),
    createOscillator: () => mk("osc"),
    createBufferSource: () => mk("src"),
    createConstantSource: () => Object.assign(mk("const"), { offset: param(0), start() {} }),
  };
  const entryThuds = [];
  const rumbleShots = [];
  const aimOpts = [];
  const loopNoise = () => ({ sampleRate: SR, length: SR, duration: 1, numberOfChannels: 1, getChannelData: () => new Float32Array(SR) });
  const noise = (g, d, hz, when) => { entryThuds.push({ g, d, hz, when }); };
  const sb = {
    Math, console, Object, Array, Number, String, JSON, parseFloat, isFinite, Float32Array,
    GameAudioSignal: {
      clamp01(x) { return Math.max(0, Math.min(1, +x || 0)); },
      aim(node, target, t, tau, opts) {
        aimOpts.push(opts);
        if (node && node.gain) node.gain.value = target;
        else if (node && node.offset) node.offset.value = target;
        else if (node && node.frequency) node.frequency.value = target;
        if (opts && opts.gain && node && node.gain) node._kerbAim = target;
      },
      audio() { return opts.sig ? opts.sig({ loopNoise, noise }) : null; },
    },
  };
  sb.window = sb;
  const vctx = vm.createContext(sb);
  const src = fs.readFileSync(path.join(ROOT, "js/audio/kerb-rumble.js"), "utf8");
  vm.runInContext(src, vctx, { filename: absSrc("js/audio/kerb-rumble.js") });
  const KerbRumble = vm.runInContext("KerbRumble", vctx);
  const bus = ctx.createGain();
  KerbRumble.attach(ctx, bus, opts.onlyLoopNoise ? { loopNoise } : { loopNoise, noise, ...(deps || {}) });
  const step = (st, dt) => {
    ctx.currentTime += dt;
    KerbRumble.update({ ...st, t: ctx.currentTime, dt });
  };
  return { KerbRumble, step, entryThuds, rumbleShots, ctx, bus, aimOpts };
}

test("KerbRumble: on/off/on flicker inside hold fires one entry thud and no extra legacy rumble path", () => {
  const { step, entryThuds, KerbRumble } = bootKerb();
  const base = { speed01: 0.6, vTopMps: 82, sfxOn: true };
  step({ onKerb: true, ...base }, 0);
  assert.equal(entryThuds.length, 1, "first kerb contact fires entry thud");
  step({ onKerb: false, ...base }, 0.02);
  assert.equal(KerbRumble.inspect().kerbLive, true, "hold keeps kerbLive through a one-frame off");
  step({ onKerb: true, ...base }, 0.03);
  assert.equal(entryThuds.length, 1, "re-entry inside hold must not re-fire entry thud");
  assert.equal(KerbRumble.inspect().kerbLive, true);
});

test("entry thud starts at the update's t, as an offset from the context's now (#11831 B2)", () => {
  const { KerbRumble, entryThuds, ctx } = bootKerb();
  ctx.currentTime = 2;
  KerbRumble.update({ onKerb: true, speed01: 0.6, vTopMps: 82, sfxOn: true, t: 2.04, dt: 0.016 });
  assert.equal(entryThuds.length, 1);
  assert.ok(Math.abs(entryThuds[0].when - 0.04) < 1e-9, `thud starts 0.04 s after now, got ${entryThuds[0].when}`);
  const late = bootKerb();
  late.ctx.currentTime = 3;
  late.KerbRumble.update({ onKerb: true, speed01: 0.6, vTopMps: 82, sfxOn: true, t: 2.9, dt: 0.016 });
  assert.equal(late.entryThuds[0].when, 0, "a t already past never schedules into the past");
});

test("attach(ctx, bus, {loopNoise}) takes noise from the signal, so kerb entry still thuds (#11647 B1)", () => {
  const { step, entryThuds } = bootKerb(null, { onlyLoopNoise: true, sig: (fns) => fns });
  step({ onKerb: true, speed01: 0.6, vTopMps: 82, sfxOn: true }, 0);
  assert.equal(entryThuds.length, 1, "a deps bag with loopNoise and no noise must still fire the entry thud");
});

test("KerbRumble.live() is inspect().kerbLive across kerb on / hold / off, without allocating (#11284 H1)", () => {
  const { step, KerbRumble } = bootKerb();
  const base = { speed01: 0.6, vTopMps: 82, sfxOn: true };
  const same = (label) => assert.equal(KerbRumble.live(), KerbRumble.inspect().kerbLive, label);
  same("before any update");
  assert.equal(KerbRumble.live(), false);
  step({ onKerb: true, ...base }, 0.016);
  same("on kerb"); assert.equal(KerbRumble.live(), true);
  step({ onKerb: false, ...base }, 0.02);
  same("hold"); assert.equal(KerbRumble.live(), true, "inside the hold");
  step({ onKerb: false, ...base }, 0.2);
  same("off after hold"); assert.equal(KerbRumble.live(), false);
  step({ onKerb: true, ...base, sfxOn: false }, 0.016);
  same("SFX off"); assert.equal(KerbRumble.live(), false);
  assert.equal(typeof KerbRumble.live(), "boolean", "a primitive read, not a fresh record");
});

test("the title stub's KerbRumble offers live() (engine.js calls it every frame)", () => {
  const sb = { window: null, Math, Object };
  sb.window = sb;
  const vctx = vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/audio/stub.js"), "utf8"), vctx, { filename: absSrc("js/audio/stub.js") });
  const stub = vm.runInContext("KerbRumble", vctx);
  assert.equal(stub.live(), false);
});

test("detach() stops every source after the fade settles, and silence() zeroes the bias (#11462)", () => {
  const { step, KerbRumble, ctx } = bootKerb();
  step({ onKerb: true, speed01: 0.6, vTopMps: 82, sfxOn: true }, 0.5);
  stopLog.length = 0;
  const t0 = ctx.currentTime;
  const dead = KerbRumble.detach();
  const bias = dead[3];
  assert.equal(bias.kind, "const", "modBias is returned for queueDying");
  assert.equal(bias.offset.value, 0, "silence() aims modBias.offset to 0");
  assert.deepEqual(stopLog.map((s) => s.kind).sort(), ["const", "osc", "src"], "rattle, mod osc and bias all stopped");
  for (const s of stopLog) assert.ok(s.t - t0 >= 0.3, `${s.kind} stops ${(s.t - t0).toFixed(3)} s after t0; the 50 ms fade needs >= 0.3 s`);
});

test("Kerb pitch transposes the entry and rattle without changing the stripe cadence", () => {
  const { step, entryThuds, KerbRumble } = bootKerb();
  const st = { speed01: 0.5, vTopMps: 80, onKerb: true, level: 0.5, pitch: 1.5 };
  step(st, 0.02);
  assert.equal(entryThuds[0].hz, 142.5);
  assert.equal(entryThuds[0].g, 0.055);
  assert.equal(KerbRumble.inspect().brightnessHz, 810);
  assert.equal(KerbRumble.inspect().thumpHz, 40);
  step({ ...st, pitch: 0.5 }, 0.02);
  assert.equal(KerbRumble.inspect().brightnessHz, 270);
  assert.equal(entryThuds.length, 1);
  step({ ...st, level: 0 }, 0.02);
  assert.equal(KerbRumble.inspect().level, 0);
  assert.equal(KerbRumble.live(), false);
});

test("KerbRumble.update reuses its aim opts objects frame to frame (#12602 R2)", () => {
  const { step, aimOpts } = bootKerb();
  const base = { onKerb: true, speed01: 0.6, vTopMps: 82, sfxOn: true };
  step(base, 0.016);
  aimOpts.length = 0;
  step({ ...base, speed01: 0.7 }, 0.016);
  const first = aimOpts.slice();
  aimOpts.length = 0;
  step({ ...base, speed01: 0.8 }, 0.016);
  assert.ok(first.length >= 3, `an on-kerb frame aims several params (${first.length})`);
  assert.equal(aimOpts.length, first.length, "same aims on both frames");
  first.forEach((o, i) => {
    assert.ok(o && typeof o === "object", `aim ${i} passes opts`);
    assert.equal(aimOpts[i], o, `aim ${i}: the identical opts object on the next frame`);
  });
  // Off the kerb (the mod teardown branch) reuses them too.
  aimOpts.length = 0;
  step({ ...base, onKerb: false }, 0.5);
  const known = new Set(first);
  for (const o of aimOpts) if (o.key === "_kerbAim" || o.key === "_kerbBias") assert.ok(known.has(o) || Object.isFrozen(o), "a module-const opts object");
});

test("kerbSummedPeakLevel is a test hook only: off the api top level, on _test (#12602 R2)", () => {
  const { KerbRumble } = bootKerb();
  assert.equal(KerbRumble.kerbSummedPeakLevel, undefined);
  assert.equal(typeof KerbRumble._test.kerbSummedPeakLevel, "function");
  assert.ok(KerbRumble._test.kerbSummedPeakLevel(1) > 0);
});

// #15379: the engine read vTop off a `G` it can never see (it is inside game.js's IIFE), so the rate was always x85.
function bootEngine() {
  const ctx = {
    currentTime: 0, state: "running", sampleRate: SR, destination: mk("dest"),
    createGain: () => mk("gain"), createBiquadFilter: () => mk("biquad"), createOscillator: () => mk("osc"),
    createBufferSource: () => mk("src"), createAnalyser: () => mk("analyser"),
    createWaveShaper: () => mk("shaper"), createConvolver: () => mk("convolver"),
    createStereoPanner: () => Object.assign(mk("panner"), { pan: param(0) }),
    createDynamicsCompressor: () => Object.assign(mk("comp"),
      { threshold: param(-24), knee: param(30), ratio: param(12), attack: param(0.003), release: param(0.25) }),
    createBuffer: (ch, len, sr) => ({ sampleRate: sr, length: len, duration: len / sr, numberOfChannels: ch, getChannelData: () => new Float32Array(len) }),
    resume: () => Promise.resolve(), close() {},
  };
  // Oscillators and buffer sources are asked for these too.
  for (const k of ["createOscillator", "createBufferSource"]) {
    const make = ctx[k];
    ctx[k] = () => Object.assign(make(), { detune: param(0), playbackRate: param(1), setPeriodicWave() {} });
  }
  const sb = {
    Math, console, Object, Array, Number, String, JSON, Map, Set, Promise, Date, Error, parseFloat, parseInt, isFinite, Float32Array,
    Log: { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false },
    document: { addEventListener() {}, hidden: false }, addEventListener() {}, removeEventListener() {},
    setTimeout: () => 0, clearTimeout() {}, navigator: {}, localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    AudioContext: function () { return ctx; },
    fetch: () => new Promise(() => {}),   // no samples: the synth voice runs, the kerb layer is the same
  };
  sb.window = sb;
  const vctx = vm.createContext(sb);
  for (const f of ["core/mat4", "audio/tone-model", "audio/signal", "audio/soundtrack", "audio/radio-fx", "audio/kerb-rumble",
    "audio/mix-duck", "audio/cues", "audio/venue", "audio/engine-ctx", "audio/engine"]) {
    const file = `js/${f}.js`;
    vm.runInContext(fs.readFileSync(path.join(ROOT, file), "utf8").replace(/^const\b/gm, "var"), vctx, { filename: absSrc(file) });
  }
  const A = vm.runInContext("GameAudio", vctx);
  A.init();
  A.startEngine();
  return { A, ctx };
}

test("GameAudio.setEngine rides the kerb at the ground speed of the vTop it is handed (#15379)", () => {
  const { A, ctx } = bootEngine();
  const rate = (speed01, vTop) => {
    ctx.currentTime += 0.016;
    A.setEngine(0.9, 0, false, speed01, 6, { slip: 1, ax: 0, onKerb: true, energy: 1, vTop });
    return A.kerbSpray().kerbRate;
  };
  assert.equal(rate(1, 60), 60, "full speed at a 60 m/s vTop is 60 one-metre stripes a second");
  assert.equal(rate(0.5, 60), 30);
  assert.equal(rate(1, 72), 72, "the rate follows OVERALL SPEED");
  assert.equal(rate(1, undefined), 85, "a caller with no vTop (the mix audition) keeps the 85 default");
});
