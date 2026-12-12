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

function mk(kind) {
  return {
    kind, connections: [], connect(t) { this.connections.push(t); return t; }, disconnect() {},
    start() {}, stop() {}, type: "", loop: false, buffer: null,
    gain: param(1), frequency: param(440), Q: param(1),
  };
}

function bootKerb(deps) {
  const ctx = {
    currentTime: 0, sampleRate: SR, destination: mk("dest"),
    createGain: () => mk("gain"),
    createBiquadFilter: () => mk("biquad"),
    createOscillator: () => mk("osc"),
    createBufferSource: () => mk("src"),
    createConstantSource: () => Object.assign(mk("const"), { offset: param(0), start() {}, stop() {} }),
  };
  const entryThuds = [];
  const rumbleShots = [];
  const loopNoise = () => ({ sampleRate: SR, length: SR, duration: 1, numberOfChannels: 1, getChannelData: () => new Float32Array(SR) });
  const noise = (g, d, hz) => { entryThuds.push({ g, d, hz }); };
  const sb = {
    Math, console, Object, Array, Number, String, JSON, parseFloat, isFinite, Float32Array,
    GameAudioSignal: {
      clamp01(x) { return Math.max(0, Math.min(1, +x || 0)); },
      aim(node, target, t, tau, opts) {
        if (node && node.gain) node.gain.value = target;
        else if (node && node.offset) node.offset.value = target;
        else if (node && node.frequency) node.frequency.value = target;
        if (opts && opts.gain && node && node.gain) node._kerbAim = target;
      },
      audio() { return null; },
    },
  };
  sb.window = sb;
  const vctx = vm.createContext(sb);
  const src = fs.readFileSync(path.join(ROOT, "js/audio/kerb-rumble.js"), "utf8");
  vm.runInContext(src, vctx, { filename: absSrc("js/audio/kerb-rumble.js") });
  const KerbRumble = vm.runInContext("KerbRumble", vctx);
  const bus = ctx.createGain();
  KerbRumble.attach(ctx, bus, { loopNoise, noise, ...(deps || {}) });
  const step = (st, dt) => {
    ctx.currentTime += dt;
    KerbRumble.update({ ...st, t: ctx.currentTime, dt });
  };
  return { KerbRumble, step, entryThuds, rumbleShots, ctx, bus };
}

test("KerbRumble: on/off/on flicker inside hold fires one entry thud only", () => {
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

const ENGINE_SRC = ["js/audio/tone-model.js", "js/audio/signal.js", "js/audio/soundtrack.js", "js/audio/radio-fx.js", "js/audio/kerb-rumble.js", "js/audio/mix-duck.js", "js/audio/cues.js", "js/audio/venue.js", "js/audio/engine-ctx.js", "js/audio/engine.js"].map((file) =>
  fs.readFileSync(path.join(ROOT, file), "utf8")).join("\n").replace(/^const\b/gm, "var");

test("GameAudio.rumble stays gated through onKerb flicker inside kerb hold", async () => {
  const live = new Set();
  function node(kind) {
    const self = {
      kind, connections: [], connect(t) { self.connections.push(t); return t; }, disconnect() { live.delete(self); },
      start() {}, stop() {}, type: "", loop: false, buffer: null,
      gain: param(1), frequency: param(440), Q: param(1), playbackRate: param(1), detune: param(0),
    };
    live.add(self);
    return self;
  }
  const held = [];
  const ctx = {
    currentTime: 0, state: "running", sampleRate: SR, destination: node("dest"),
    createGain: () => node("gain"), createBiquadFilter: () => node("biquad"),
    createOscillator: () => node("osc"), createBufferSource: () => node("src"),
    createAnalyser: () => node("analyser"), createWaveShaper: () => Object.assign(node("shaper"), { curve: null }),
    createConvolver: () => Object.assign(node("convolver"), { buffer: null }),
    createStereoPanner: () => Object.assign(node("panner"), { pan: param(0) }),
    createConstantSource: () => Object.assign(node("const"), { offset: param(0), start() {}, stop() {} }),
    createDynamicsCompressor: () => Object.assign(node("comp"),
      { threshold: param(-24), knee: param(30), ratio: param(12), attack: param(0.003), release: param(0.25) }),
    createBuffer: (ch, len, sr) => ({ sampleRate: sr, length: len, duration: len / sr, numberOfChannels: ch, getChannelData: () => new Float32Array(len) }),
    decodeAudioData: (_ab, res) => res({ sampleRate: SR, length: SR * 4, duration: 4, numberOfChannels: 1, getChannelData: () => new Float32Array(SR * 4) }),
    createMediaElementSource: (el) => Object.assign(node("mediaSrc"), { mediaElement: el }),
    resume: () => Promise.resolve(), close() {},
  };
  const legacyRumble = [];
  const sb = {
    Math, console, Object, Array, Number, String, JSON, Map, Set, Promise, Date, Error,
    parseFloat, parseInt, isFinite, Float32Array, Int32Array, Float64Array,
    Log: { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false },
    document: { addEventListener() {}, hidden: false }, addEventListener() {}, removeEventListener() {},
    setTimeout: (fn) => { held.push(fn); return held.length; }, clearTimeout() {},
    navigator: {}, localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    AudioContext: function () { return ctx; },
    fetch: () => new Promise((res) => held.push(() => res({ ok: true, arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)) }))),
  };
  sb.window = sb;
  const vctx = vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/core/mat4.js"), "utf8").replace(/^const\b/gm, "var"), vctx, { filename: absSrc("js/core/mat4.js") });
  vm.runInContext(ENGINE_SRC, vctx, { filename: absSrc("js/audio/engine.js") });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/audio/rivals.js"), "utf8").replace(/^const\b/gm, "var"), vctx, { filename: absSrc("js/audio/rivals.js") });
  vm.runInContext("RivalAudio.attach = function(){}; RivalAudio.setMix = function(){};", vctx);
  const GameAudio = vm.runInContext("GameAudio", vctx);
  GameAudio.init();
  for (const r of held.splice(0)) r();
  for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r));
  GameAudio.startEngine();
  const ph = { slip: 1, ax: 0, onKerb: true, wet: false, tow: 0, deploy: 0, energy: 1 };
  const eng = (onKerb, dt) => {
    ctx.currentTime += dt;
    GameAudio.setEngine(0.5, 0, false, 0.7, 4, { ...ph, onKerb });
  };
  const origRumble = GameAudio.rumble;
  GameAudio.rumble = function kerbHoldRumbleSpy() {
    if (GameAudio.kerbSpray().kerbLive) return;
    legacyRumble.push(1);
    return origRumble.call(this);
  };
  GameAudio.rumble();
  assert.equal(legacyRumble.length, 0, "rumble before setEngine is muted when KerbRumble is attached");
  eng(true, 0);
  eng(false, 0.02);
  assert.equal(GameAudio.kerbSpray().kerbLive, true);
  GameAudio.rumble();
  eng(true, 0.03);
  GameAudio.rumble();
  assert.equal(legacyRumble.length, 0, "rumble() one-shot must stay muted while hold keeps kerbLive");
});