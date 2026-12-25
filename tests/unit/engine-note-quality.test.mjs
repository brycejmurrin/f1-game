/* engine-note-quality.test.mjs — Job 1 done-when for the player engine voice.
 *
 * Proves on the fake-audio VM (same shape as audio-tune.test.mjs):
 *   - pitch is monotonic with RPM
 *   - steady rev climbs schedule via setTargetAtTime (no per-frame setValue snaps)
 *   - overrun (lift) timbre differs from on-throttle at the same rev
 *   - upshift gain dip + rev-limiter chop are present
 *   - setEngine allocates zero nodes on a steady per-frame update
 *
 * Run: node --test tests/unit/engine-note-quality.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

const SRC = ["js/audio/tone-model.js", "js/audio/signal.js", "js/audio/soundtrack.js", "js/audio/radio-fx.js", "js/audio/kerb-rumble.js", "js/audio/mix-duck.js", "js/audio/cues.js", "js/audio/venue.js", "js/audio/engine-ctx.js", "js/audio/engine.js"].map((file) =>
  fs.readFileSync(path.join(ROOT, file), "utf8")).join("\n").replace(/^const\b/gm, "var");
const SR = 44100;

function param(v) {
  const p = {
    value: v, sets: 0, snaps: 0, lastMethod: null,
    setTargetAtTime(x) { p.sets++; p.lastMethod = "target"; p.value = x; },
    setValueAtTime(x) { p.sets++; p.snaps++; p.lastMethod = "value"; p.value = x; },
    linearRampToValueAtTime(x) { p.sets++; p.lastMethod = "linear"; p.value = x; },
    exponentialRampToValueAtTime(x) { p.sets++; p.lastMethod = "exp"; p.value = x; },
    cancelScheduledValues() {},
  };
  return p;
}
const live = new Set();
function node(kind) {
  const self = {
    kind, connect: (t) => t, disconnect() { live.delete(self); },
    start(t) { self.startAt = t; }, stop(t) { self.stopAt = t; },
    type: "", loop: false, loopStart: 0, loopEnd: 0, buffer: null, onended: null,
    fftSize: 0, frequencyBinCount: 0, getFloatFrequencyData() {},
    gain: param(1), frequency: param(440), detune: param(0), Q: param(1), playbackRate: param(1),
  };
  live.add(self);
  return self;
}
function sampleBuf(seconds, sr) {
  const len = Math.floor(seconds * sr), d = new Float32Array(len);
  for (let i = 0; i < len; i++) d[i] = Math.sin(i * 0.05);
  return { sampleRate: sr, length: len, duration: seconds, numberOfChannels: 1, getChannelData: () => d };
}

function boot() {
  live.clear();
  const pendingTimers = [];
  const ctx = {
    currentTime: 0, state: "running", sampleRate: SR, destination: node("dest"),
    createGain: () => node("gain"), createBiquadFilter: () => node("biquad"),
    createOscillator: () => node("osc"), createBufferSource: () => node("src"),
    createAnalyser: () => node("analyser"),
    createWaveShaper: () => Object.assign(node("shaper"), { curve: null }),
    createConvolver: () => Object.assign(node("convolver"), { buffer: null }),
    createStereoPanner: () => Object.assign(node("panner"), { pan: param(0) }),
    createConstantSource: () => Object.assign(node("const"), { offset: param(0) }),
    createDynamicsCompressor: () => Object.assign(node("comp"),
      { threshold: param(-24), knee: param(30), ratio: param(12), attack: param(0.003), release: param(0.25) }),
    createBuffer: (ch, len, sr) => ({ sampleRate: sr, length: len, duration: len / sr, numberOfChannels: ch, getChannelData: () => new Float32Array(len) }),
    decodeAudioData: (ab, res) => res(sampleBuf(4, SR)),
    createMediaElementSource: (el) => Object.assign(node("mediaSrc"), { mediaElement: el }),
    resume: () => Promise.resolve(), close() {},
  };
  const held = [];
  const sb = {
    Math, console, Object, Array, Number, String, JSON, Map, Set, WeakMap, Promise, Date, Error,
    parseFloat, parseInt, isFinite, Float32Array, Int32Array, Float64Array,
    Log: { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false },
    document: { addEventListener() {}, hidden: false }, addEventListener() {}, removeEventListener() {},
    setTimeout: (fn) => { pendingTimers.push(fn); return pendingTimers.length; },
    clearTimeout() {}, navigator: {}, localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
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
  return { GameAudio, release, ctx, ctxTime, live, vctx };
}

async function sampleEngine() {
  const bootState = boot();
  bootState.GameAudio.init();
  await bootState.release();
  bootState.GameAudio.startEngine();
  assert.equal(bootState.GameAudio.debug().usingSamples, true, "precondition: sample core");
  return bootState;
}

function idleSampleSrc() {
  return [...live].find((n) => n.kind === "src" && n.loop && n.buffer &&
    (n.buffer.duration >= 3 || (n.loopStart === 0 && n.loopEnd > 0 && Math.abs(n.loopEnd - n.buffer.duration) < 1e-6)));
}

test("pitch is monotonic with RPM on the sample core", async () => {
  const { GameAudio: A } = await sampleEngine();
  let prev = -1;
  for (const rev of [0, 0.15, 0.3, 0.45, 0.6, 0.75, 0.9, 1]) {
    A.setEngine(rev, 0, false, 0.6, 5, {});
    const r = A.rate();
    assert.ok(r >= prev - 1e-9, `pitch fell from ${prev} to ${r} at rev ${rev}`);
    prev = r;
  }
});

test("a steady rev climb smooths via setTargetAtTime, not per-frame setValue snaps", async () => {
  const { GameAudio: A, ctxTime } = await sampleEngine();
  const src = idleSampleSrc();
  assert.ok(src, "precondition: idle BufferSource");
  // Seed past the first-frame snap.
  A.setEngine(0.2, 0, false, 0.5, 5, {});
  const snaps0 = src.playbackRate.snaps;
  const targets0 = src.playbackRate.sets - src.playbackRate.snaps;
  for (let i = 0; i < 20; i++) {
    ctxTime(1 / 60);
    A.setEngine(0.2 + i * 0.02, 0, false, 0.5, 5, {});
  }
  assert.equal(src.playbackRate.snaps, snaps0, "steady climb must not setValueAtTime the rate");
  assert.ok(src.playbackRate.sets - src.playbackRate.snaps > targets0, "climb must schedule setTargetAtTime aims");
  assert.equal(src.playbackRate.lastMethod, "target");
});

test("overrun (lift) timbre is darker than on-throttle at the same rev", async () => {
  const { GameAudio: A } = await sampleEngine();
  const rev = 0.7, speed = 0.65, gear = 5;
  A.setEngine(rev, 0, false, speed, gear, { throttle: 1, ax: 4, axStd: 4 });
  const onThrottle = A.probe.engineCut();
  const onLvl = A.probe.engineLevel();
  A.setEngine(rev, 0, false, speed, gear, { throttle: 0, ax: -4, brake: 0 });
  const liftCut = A.probe.engineCut();
  const liftLvl = A.probe.engineLevel();
  assert.ok(liftCut < onThrottle * 0.95, `lift cut ${liftCut} must sit below on-throttle ${onThrottle}`);
  assert.ok(liftLvl < onLvl, `lift level ${liftLvl} must sit below on-throttle ${onLvl}`);
  A.setLayer("overrun", false);
  A.setEngine(rev, 0, false, speed, gear, { throttle: 0, ax: -4, brake: 0 });
  assert.ok(A.probe.engineCut() > liftCut, "overrun layer off restores the brighter closed-throttle colour");
  A.setLayer("overrun", true);
});

test("an upshift dips the engine then recovers; the rev limiter chops at redline", async () => {
  const { GameAudio: A, ctxTime } = await sampleEngine();
  for (let i = 0; i < 4; i++) A.setEngine(0.7, 0, false, 0.6, 5, {});
  const base = A.probe.engineLevel();
  A.shift(true);
  A.setEngine(0.7, 0, false, 0.6, 5, {});
  const ducked = A.probe.engineLevel();
  assert.ok(ducked < base * 0.7, `shift duck must cut the note (${ducked} vs ${base})`);
  for (let i = 0; i < 40; i++) { ctxTime(0.02); A.setEngine(0.7, 0, false, 0.6, 5, {}); }
  assert.ok(A.probe.engineLevel() > ducked * 1.2, "duck recovers after ~0.12 s tau");
  assert.ok(Math.abs(A.probe.engineLevel() - base) < base * 0.05, "recovered level returns near the pre-shift base");

  A.setEngine(0.99, 0, false, 0.9, 7, {});
  assert.ok(A.probe.limiterDepth() > 0, "rev limiter must chop above 98.5% revs at speed");
  A.setEngine(0.8, 0, false, 0.9, 7, {});
  assert.equal(A.probe.limiterDepth(), 0, "below the gate the chop is gone");
});

test("setEngine allocates zero nodes on a steady per-frame update", async () => {
  const { GameAudio: A, ctx, ctxTime } = await sampleEngine();
  let created = 0;
  for (const k of Object.keys(ctx)) {
    if (!k.startsWith("create") || typeof ctx[k] !== "function") continue;
    const f = ctx[k];
    ctx[k] = (...a) => { created++; return f(...a); };
  }
  const ph = { slip: 1, ax: 2, axStd: 2, throttle: 1, onKerb: false, wet: false, tow: 0, deploy: 0, energy: 1 };
  for (let i = 0; i < 4; i++) { ctxTime(1 / 60); A.setEngine(0.55, 0, false, 0.55, 5, ph); }
  created = 0;
  for (let i = 0; i < 45; i++) { ctxTime(1 / 60); A.setEngine(0.55, 0, false, 0.55, 5, ph); }
  assert.equal(created, 0, `steady setEngine allocated ${created} nodes`);
});

test("two setEngine calls at one clock tick do not fake a decel (full-pack harvest clip)", async () => {
  const { GameAudio: A, ctxTime } = await sampleEngine();
  const ph = { throttle: 0.9, energy: 1, deploy: 0, brake: 0 };
  A.setEngine(0.6, 0, false, 0.60, 5, ph);
  ctxTime(1 / 60);
  A.setEngine(0.6, 0, false, 0.60, 5, ph);
  A.setEngine(0.6, 0, false, 0.59, 5, ph);   // same currentTime: dt would clamp to 0.001 => decel 10/s
  assert.equal(A.probe.cylCutDepth(), 0, "a same-tick speed wobble must not open the harvest clip");
});

// Rival engine notes and the field-contact pool moved into rivals.js. This pins
// the graph those pools build: voice count (engine notes 4 desktop / 2 mobile,
// contact 3 / 2) and the aimed parameters of one fixed rival at the reference
// distance. Pass-by attach stays out of the count.
function poolSnap(A, live) {
  const notes = A.rivalState();
  const contact = [...live].filter((n) => n.kind === "osc" && n.type === "sawtooth" && n.frequency.value === 120);
  const band = [...live].filter((n) => n.kind === "biquad" && n.type === "bandpass" && n.frequency.value === 900 && n.Q.value === 1.2);
  // Copy out of the vm realm. rivalState()'s array is the sandbox's, and a
  // deepEqual against a host array fails on the prototype even when the numbers match.
  const copied = [];
  for (let i = 0; i < notes.length; i++) {
    const n = notes[i];
    copied.push({ gain: +n.gain, pan: +n.pan, hz: +n.hz, cut: +n.cut, rate: +n.rate });
  }
  return {
    voices: A.rivalVoiceCount() | 0,
    contactVoices: A.fieldContactState().voices | 0,
    contactOsc: contact.length,
    contactBand: band.length,
    notes: copied,
  };
}

test("rival and contact pools: voice count and parameters at a fixed rival set", () => {
  const row = { lat: 0, arc: 6, rev: 0.5, approach: 0, voice: "default", slot: 0 };
  const got = {};
  for (const mobile of [false, true]) {
    const b = boot();
    if (mobile) vm.runInContext("var GLX = { isMobile: true, mobileTier: 'low' };", b.vctx);
    vm.runInContext(fs.readFileSync(path.join(ROOT, "js/audio/rivals.js"), "utf8").replace(/^const\b/gm, "var"), b.vctx, { filename: absSrc("js/audio/rivals.js") });
    vm.runInContext("RivalAudio.attach = function(){}; RivalAudio.setMix = function(){};", b.vctx);
    b.GameAudio.init();
    b.GameAudio.startEngine();
    b.GameAudio.setRivals([row]);
    got[mobile ? "mobile" : "desktop"] = poolSnap(b.GameAudio, b.live);
  }
  // Synth core (no sample release). Slot 0 plays the row: dist === REF (rivals.js) so
  // near is 1, pan is 0, cut is the near-field 12000. hz is synthHz(0.5) * pitch
  // * the slot-0 detune (−22 cents). Gain is √2 * 0.055 * (0.55+0.45*0.5).
  // The other slots stay at the build defaults (160 Hz saws, silent, cut 2000).
  const voiced = () => ({ gain: 0.06028, pan: 0, hz: 461.6, cut: 12000, rate: 0 });
  const idle = () => ({ gain: 0, pan: 0, hz: 160, cut: 2000, rate: 0 });
  assert.deepEqual(got, {
    desktop: {
      voices: 4, contactVoices: 3, contactOsc: 3, contactBand: 3,
      notes: [voiced(), idle(), idle(), idle()],
    },
    mobile: {
      voices: 2, contactVoices: 2, contactOsc: 2, contactBand: 2,
      notes: [voiced(), idle()],
    },
  });
});

// #13132 m3: setEngineRivals reuses rivals.js's pass-by roll-off, behind factor
// and Doppler (passByNear / passByBehind / passByDoppler) and one RANGE/REF pair.
// The row above sits at dist === REF, ahead, with no closing speed, so near,
// behind and Doppler are all 1 there; this row exercises each of them.
test("rival pool: a car behind, past REF and closing takes the pass-by roll-off, behind factor and Doppler", () => {
  const snap = (approach, arc = -26) => {
    const b = boot();
    vm.runInContext(fs.readFileSync(path.join(ROOT, "js/audio/rivals.js"), "utf8").replace(/^const\b/gm, "var"), b.vctx, { filename: absSrc("js/audio/rivals.js") });
    vm.runInContext("RivalAudio.attach = function(){}; RivalAudio.setMix = function(){};", b.vctx);
    b.GameAudio.init();
    b.GameAudio.startEngine();
    b.GameAudio.setRivals([{ lat: 0, arc, rev: 0.5, approach, voice: "default", slot: 0 }]);
    return poolSnap(b.GameAudio, b.live).notes[0];
  };
  const still = snap(0), closing = snap(20);
  const near = 6 / (6 + 1.15 * (26 - 6));   // REF 6, ROLLOFF 1.15
  const gain = Math.SQRT2 * 0.055 * near * 0.78 * (0.55 + 0.45 * 0.5);   // BEHIND 0.78
  assert.ok(Math.abs(still.gain - gain) < 1e-4, `gain ${still.gain} vs ${gain}`);
  const rolled = 12000 * Math.pow(6 / 26, 0.35);
  assert.equal(still.cut, Math.round(rolled * 0.5), "cut rolls off from REF, and half of it dead astern (#15053)");
  assert.equal(snap(0, 26).cut, Math.round(rolled), "the same car ahead keeps the whole cutoff");
  const dop = 343 / (343 - 20);
  assert.ok(Math.abs(closing.hz / still.hz - dop) < 2e-3, `closing at 20 m/s scales pitch by ${dop}, got ${closing.hz / still.hz}`);
});
