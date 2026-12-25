/* 2026 PU deploy whine, cylinder-cut texture, lift-and-coast harvest (engine.js). */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

// ers-layer.js: the MGU-K whine lives there (the engine's legacy ersOsc chain is gone, audit W19).
const SRC = ["js/audio/ers-layer.js", "js/audio/tone-model.js", "js/audio/signal.js", "js/audio/soundtrack.js", "js/audio/radio-fx.js", "js/audio/kerb-rumble.js", "js/audio/mix-duck.js", "js/audio/cues.js", "js/audio/venue.js", "js/audio/engine-ctx.js", "js/audio/engine.js"].map((file) =>
  fs.readFileSync(path.join(ROOT, file), "utf8")).join("\n").replace(/^const\b/gm, "var");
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
const live = new Set();
function node(kind) {
  const self = { kind, connect: (t) => t, disconnect() { live.delete(self); }, start() {}, stop() {}, type: "", loop: false,
    loopStart: 0, loopEnd: 0, buffer: null, gain: param(1), frequency: param(440), detune: param(0),
    Q: param(1), playbackRate: param(1) };
  live.add(self);
  return self;
}
function sampleBuf(seconds, sr) {
  const len = Math.floor(seconds * sr), d = new Float32Array(len);
  for (let i = 0; i < len; i++) d[i] = Math.sin(i * 0.05);
  return { sampleRate: sr, length: len, duration: seconds, numberOfChannels: 1, getChannelData: () => d };
}

function boot() {
  const held = [];
  const ctx = {
    currentTime: 0, state: "running", sampleRate: SR, destination: node("dest"),
    createGain: () => node("gain"), createBiquadFilter: () => node("biquad"),
    createOscillator: () => node("osc"), createBufferSource: () => node("src"),
    createAnalyser: () => node("analyser"),
    createWaveShaper: () => Object.assign(node("shaper"), { curve: null }),
    createConvolver: () => Object.assign(node("convolver"), { buffer: null }),
    createStereoPanner: () => Object.assign(node("panner"), { pan: param(0) }),
    createDynamicsCompressor: () => Object.assign(node("comp"),
      { threshold: param(-24), knee: param(30), ratio: param(12), attack: param(0.003), release: param(0.25) }),
    createBuffer: (ch, len, sr) => ({ sampleRate: sr, length: len, duration: len / sr, numberOfChannels: ch, getChannelData: () => new Float32Array(len) }),
    decodeAudioData: (ab, res) => res(sampleBuf(4, SR)),
    createMediaElementSource: (el) => Object.assign(node("mediaSrc"), { mediaElement: el }),
    resume: () => Promise.resolve(), close() {},
  };
  const sb = {
    Math, console, Object, Array, Number, String, JSON, Map, Set, Promise, Date, Error,
    parseFloat, parseInt, isFinite, Float32Array,
    Log: { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false },
    document: { addEventListener() {}, hidden: false }, addEventListener() {}, removeEventListener() {},
    setTimeout: () => 0, clearTimeout() {}, navigator: {}, localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    AudioContext: function () { return ctx; },
    fetch: () => new Promise((res) => held.push(() => res({ ok: true, arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)) }))),
  };
  sb.window = sb;
  const vctx = vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/core/mat4.js"), "utf8").replace(/^const\b/gm, "var"), vctx, { filename: absSrc("js/core/mat4.js") });
  vm.runInContext(SRC, vctx, { filename: absSrc("js/audio/engine.js") });
  const GameAudio = vm.runInContext("GameAudio", vctx);
  const ctxTime = (dt) => { ctx.currentTime += dt; };
  const release = async () => { for (const r of held.splice(0)) r(); for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r)); };
  return { GameAudio, release, ctxTime };
}

const TUNE_ID = Object.freeze({
  pitch: 1, idle: 1, revRange: 1, curve: 1, detune: 1, brightness: 1, gravel: 1, sub: 1,
  limiter: 1, limRate: 1, limPitch: 1, boost: 1, boostPitch: 1,
  whine: 1, harvest: 1, wind: 1, screech: 1, brakes: 1, shift: 1, rivals: 1, reverb: 1, overrun: 1,
});

async function engine() {
  const { GameAudio: A, release } = boot();
  A.init();
  await release();
  A.startEngine();
  A.setTune(TUNE_ID);
  return A;
}

test("ERS deploy whine level and pitch rise with deploy at speed", async () => {
  const A = await engine();
  const frame = (deploy) => {
    for (let i = 0; i < 4; i++) A.setEngine(0.75, deploy, false, 0.75, 6, { deploy, energy: 1 });
  };
  frame(0.25);
  const low = A.probe.ersLevel();
  frame(1);
  const high = A.probe.ersLevel();
  assert.ok(low > 0 && high > low * 1.4, `deploy level should scale whine (${low} -> ${high})`);
  frame(0.85);
  const mid = A.probe.ersLevel();
  frame(1);
  assert.ok(A.probe.ersLevel() > mid, "ERS whine should keep climbing toward full deploy");
});

test("cylinder-cut engages on part-throttle and full-pack regen, not at full throttle", async () => {
  const A = await engine();
  A.setEngine(0.7, 0, false, 0.6, 5, { throttle: 1, deploy: 0, energy: 1 });
  assert.equal(A.probe.cylCutDepth(), 0, "full throttle: no cylinder-cut");
  A.setEngine(0.7, 0, false, 0.6, 5, { throttle: 0.45, deploy: 0, energy: 0.8 });
  assert.ok(A.probe.cylCutDepth() > 0, "part throttle harvest should add a subtle cut");
  A.setEngine(0.65, 0, false, 0.55, 5, { throttle: 0, brake: 0, deploy: 0, energy: 1, regen: 0.8 });
  for (let i = 0; i < 6; i++) A.setEngine(0.65, 0, false, 0.55, 5, { throttle: 0, brake: 0, deploy: 0, energy: 1, regen: 0.8 });
  assert.ok(A.probe.cylCutDepth() > 0, "full pack + lift-and-coast regen should clip harvest");
});

test("lift-and-coast harvest is audible off throttle and brake; full throttle stays dry", async () => {
  const A = await engine();
  const coast = { throttle: 0, brake: 0, deploy: 0, energy: 0.7, regen: 0.85 };
  for (let i = 0; i < 10; i++) A.setEngine(0.55, 0, false, 0.72, 6, coast);
  const coastLvl = A.probe.harvestCoastLevel();
  const coastAud = A.probe.harvestLevel();
  assert.ok(coastLvl > 0.08, `coast regen level expected (${coastLvl})`);
  assert.ok(coastAud > 0, "lift-and-coast should drive harvest audibly");
  A.setEngine(0.85, 0, false, 0.72, 6, { throttle: 1, brake: 0, deploy: 0, energy: 0.7, regen: 0.85 });
  for (let i = 0; i < 6; i++) A.setEngine(0.85, 0, false, 0.72, 6, { throttle: 1, brake: 0, deploy: 0, energy: 0.7, regen: 0.85 });
  assert.ok(A.probe.harvestCoastLevel() < coastLvl * 0.2, "full throttle should not coast-harvest");
});

test("braking harvest still follows hard deceleration", async () => {
  const { GameAudio: A, release, ctxTime } = boot();
  A.init();
  await release();
  A.startEngine();
  A.setTune(TUNE_ID);
  let brakeHarv = 0;
  const ped = { ax: -18, throttle: 0, brake: 0.9, energy: 0.55, deploy: 0 };
  for (let i = 0; i < 14; i++) {
    ctxTime(0.05);
    A.setEngine(0.6, 0, false, Math.max(0.35, 0.92 - i * 0.05), 5, ped);
  }
  brakeHarv = A.probe.harvestBrakeLevel();
  assert.ok(brakeHarv > 0.35, `mid-pack braking decel harvest (${brakeHarv})`);
  assert.ok(A.probe.harvestLevel() > 0.01, "braking harvest is audible on the bus");
});

test("braking harvest is quieter at a full pack than mid-pack (#14969 R8)", async () => {
  const brakes = { ax: -18, throttle: 0, brake: 0.9 };
  const { GameAudio: A, release, ctxTime } = boot();
  A.init();
  await release();
  A.startEngine();
  for (let i = 0; i < 12; i++) {
    ctxTime(0.05);
    A.setEngine(0.6, 0, false, 0.88 - i * 0.04, 5, { ...brakes, energy: 0.55 });
  }
  const mid = A.probe.harvestLevel();
  for (let i = 0; i < 12; i++) {
    ctxTime(0.05);
    A.setEngine(0.6, 0, false, 0.88 - i * 0.04, 5, { ...brakes, energy: 1 });
  }
  const full = A.probe.harvestLevel();
  assert.ok(mid > 0.005, `mid-pack braking harvest audible (${mid})`);
  assert.ok(full < mid * 0.5, `full pack (${full}) quieter than mid-pack (${mid})`);
});

// #5052: AudioParam writes that never settle. Each setTargetAtTime is a message to the audio
// render thread; at a steady cruise the sub-octave pitch re-aimed on 599 of 600 frames (exact
// compare against the engine period) and at full throttle the harvest bandpass chased speed
// while its gain target was 0.
function paramSets(kind, field) {
  return [...live].filter((nd) => nd.kind === kind && nd[field]).map((nd) => nd[field].sets);
}
async function cruise(frames, at) {
  const { GameAudio: A, release, ctxTime } = boot();
  A.init(); await release(); A.startEngine(); A.setTune(TUNE_ID);
  const run = (k0, k1) => { for (let i = k0; i < k1; i++) { ctxTime(1 / 60); A.setEngine(...at(i)); } };
  run(0, 60);
  const b0 = paramSets("osc", "frequency"), f0 = paramSets("biquad", "frequency");
  run(60, 60 + frames);
  const d = (now, was) => now.map((v, i) => v - (was[i] || 0));
  return { osc: d(paramSets("osc", "frequency"), b0), biquad: d(paramSets("biquad", "frequency"), f0) };
}
test("a steady cruise and a full-throttle pull leave the sub-octave and harvest params settled (#5052)", async () => {
  live.clear();
  const steady = await cruise(600, (i) => [0.9 + 0.002 * Math.sin(i * 0.7), 0, false, 0.8, 6, { throttle: 0.7, deploy: 0, energy: 0.6 }]);
  live.clear();
  const pull = await cruise(600, (i) => [0.9, 0, false, Math.min(1, 0.4 + i / 1200), 6, { throttle: 1, brake: 0, deploy: 0, energy: 0.6 }]);
  const busy = (a) => a.filter((n) => n > 60).length;   // re-aimed on > 10 % of frames
  // Before #5052: steady 2 busy oscillators (the sub-octave at 600/600), pull 3 busy filters
  // (the silent harvest bandpass at 600/600). What remains follows a real, audible change.
  assert.equal(busy(steady.osc), 1, `steady cruise: only the rev-tracking tone stays busy (${steady.osc})`);
  assert.equal(busy(pull.biquad), 2, `full throttle: the silent harvest filter settles (${pull.biquad})`);
});
