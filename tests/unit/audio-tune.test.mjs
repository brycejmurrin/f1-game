/* audio-tune.test.mjs — the player TUNE layer must not break the engine's
 * timbre contract.
 *
 * The ENGINE_VOICES note in js/audio/engine.js states the rule it lives by: every voice
 * field is a fixed multiplier, never a function of rev, so the pitch
 * invariants hold BY CONSTRUCTION rather than by measurement. The player tune
 * (profiles + sliders) is a second trim layered over that voice, so it inherits
 * the same obligation — and unlike a manufacturer voice, its values arrive from
 * a slider and from localStorage, where a NaN or a hand-edited number is a
 * realistic input rather than a hypothetical one.
 *
 * tools/check/audio-test.cjs proves the same invariants in a real browser, but
 * it needs a served tree and a Chromium; the arithmetic does not. This runs the
 * REAL engine.js in a VM over a fake AudioContext whose params record what was
 * scheduled, so GameAudio.rate() reads back the pitch the audio thread would
 * have got — and it sweeps EVERY profile at BOTH ends of every slider, which no
 * listening test could cover.
 *
 * Run: node --test tests/unit/audio-tune.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { spawnSync } from "node:child_process";
import { absSrc } from "../helpers/abs-src.mjs";
import { CAM_MODE_IDS } from "../helpers/camera-modes.mjs";

import { ROOT } from "../helpers/root.mjs";
const SRC = ["js/audio/tone-model.js", "js/audio/signal.js", "js/audio/soundtrack.js", "js/audio/radio-fx.js", "js/audio/kerb-rumble.js", "js/audio/mix-duck.js", "js/audio/cues.js", "js/audio/venue.js", "js/audio/engine-ctx.js", "js/audio/engine.js"].map((file) =>
  fs.readFileSync(path.join(ROOT, file), "utf8")).join("\n").replace(/^const\b/gm, "var");
// A REAL device rate. The sub-octave layer derives its frequency from
// ctx.sampleRate, so the 8 kHz stand-in this harness used to fake put it under
// the 25 Hz floor at every rev — the layer read as a fixed drone that no actual
// device would produce, and the test would have passed a bug.
const SR = 44100;

// A recording AudioParam: setTargetAtTime lands in .value so rate() and the
// layer-gain reads below see what the audio thread would have received. `sets`
// counts scheduling calls — that is how the aimGain guard is observable.
// `snaps` / `cancels` / `lastMethod` distinguish a discontinuous setValueAtTime
// (skip-shift / first-frame rate snap) from a setTargetAtTime aim.
function param(v) {
  const p = {
    value: v, sets: 0, snaps: 0, cancels: 0, lastMethod: null,
    setTargetAtTime(x) { p.sets++; p.lastMethod = "target"; p.value = x; },
    setValueAtTime(x) { p.sets++; p.snaps++; p.lastMethod = "value"; p.value = x; },
    linearRampToValueAtTime(x) { p.sets++; p.lastMethod = "linear"; p.value = x; },
    exponentialRampToValueAtTime(x) { p.sets++; p.lastMethod = "exp"; p.value = x; },
    cancelScheduledValues() { p.cancels++; },
  };
  return p;
}
function idleSampleSrc() {
  // The idle voice plays the engine's loop WINDOW (engine.js loopWindow, perf
  // M-5a): a buffer it loops end to end. The full recording stays accepted for
  // a decode that could not be windowed.
  return [...live].find((n) => n.kind === "src" && n.loop && n.buffer &&
    (n.buffer.duration >= 3 || (n.loopStart === 0 && n.loopEnd > 0 && Math.abs(n.loopEnd - n.buffer.duration) < 1e-6)));
}
// `live` makes a LEAK observable: a node enters on creation and leaves only on
// disconnect(), which is the Web Audio contract that matters — a stopped source
// is collected on its own, but a Gain/Biquad still wired into the bus keeps
// RENDERING until something disconnects it.
const live = new Set();
function node(kind, counts) {
  if (counts) counts[kind] = (counts[kind] || 0) + 1;
  const self = { kind, connections: [], unplugs: 0, connect(t) { self.connections.push(t); return t; }, disconnect() { self.unplugs++; live.delete(self); }, start(t) { self.startAt = t; }, stop(t) { self.stopAt = t; }, type: "", loop: false,
           loopStart: 0, loopEnd: 0, buffer: null, onended: null, fftSize: 0, frequencyBinCount: 0,
           getFloatFrequencyData() {}, gain: param(1), frequency: param(440), detune: param(0),
           Q: param(1), playbackRate: param(1) };
  live.add(self);
  return self;
}
function sampleBuf(seconds, sr) {
  const len = Math.floor(seconds * sr), d = new Float32Array(len);
  for (let i = 0; i < len; i++) d[i] = Math.sin(i * 0.05);
  return { sampleRate: sr, length: len, duration: seconds, numberOfChannels: 1, getChannelData: () => d };
}

const pendingTimers = [];
function boot(opts) {
  const held = [];
  const counts = {};
  live.clear();
  pendingTimers.length = 0;
  const ctx = {
    currentTime: 0, state: "running", sampleRate: SR, destination: node("dest", counts),
    createGain: () => node("gain", counts), createBiquadFilter: () => node("biquad", counts),
    createOscillator: () => node("osc", counts), createBufferSource: () => node("src", counts),
    createAnalyser: () => node("analyser", counts),
    createWaveShaper: () => Object.assign(node("shaper", counts), { curve: null }),
    createConvolver: () => Object.assign(node("convolver", counts), { buffer: null }),
    createStereoPanner: () => Object.assign(node("panner", counts), { pan: param(0) }),
    createConstantSource: () => Object.assign(node("const", counts), { offset: param(0), start() {}, stop() {} }),
    createDynamicsCompressor: () => Object.assign(node("comp", counts),
      { threshold: param(-24), knee: param(30), ratio: param(12), attack: param(0.003), release: param(0.25) }),
    createBuffer: (ch, len, sr) => ({ sampleRate: sr, length: len, duration: len / sr, numberOfChannels: ch, getChannelData: () => new Float32Array(len) }),
    decodeAudioData: (ab, res) => res(sampleBuf(4, SR)),
    createMediaElementSource: (el) => Object.assign(node("mediaSrc", counts), { mediaElement: el }),
    resume: () => Promise.resolve(), close() {},
  };
  const sb = {
    // GLX is what decides `mobileTier`; the engine reads it lazily at
    // startEngine. Absent by default (desktop); mobileEngine() supplies it.
    GLX: opts && opts.mobile === "high"
      ? { isMobile: true, mobileTier: false }
      : opts && opts.mobile ? { isMobile: true, mobileTier: true } : undefined,
    Math, console, Object, Array, Number, String, JSON, Map, Set, WeakMap, Promise, Date, Error,
    parseFloat, parseInt, isFinite, Float32Array, Int32Array, Float64Array,
    Log: { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false },
    document: { addEventListener() {}, hidden: false }, addEventListener() {}, removeEventListener() {},
    // stopEngine defers its disconnects behind setTimeout; a harness that
    // swallows them can never see a leak, so they are queued and fired by hand.
    setTimeout: (fn) => { pendingTimers.push(fn); return pendingTimers.length; },
    clearTimeout() {}, navigator: {}, localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    AudioContext: function () { return ctx; },
    fetch: () => new Promise((res) => held.push(() => res({ ok: true, arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)) }))),   // ok: engine.js now rejects a !ok response before decoding
  };
  if (opts && opts.realWatch) sb.RealRace = { isWatch: () => true, status: () => { throw new Error("WATCH guard must not build a status snapshot"); } };
  if (opts && opts.Audio) sb.Audio = opts.Audio;
  if (opts && opts.ErsLayer) sb.ErsLayer = opts.ErsLayer;
  if (opts && opts.search != null) { sb.location = { search: opts.search }; sb.URLSearchParams = URLSearchParams; }
  sb.window = sb;
  const vctx = vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/core/mat4.js"), "utf8").replace(/^const\b/gm, "var"), vctx, { filename: absSrc("js/core/mat4.js") });
  if (opts && opts.realErs) vm.runInContext(fs.readFileSync(path.join(ROOT, "js/audio/ers-layer.js"), "utf8").replace(/^const\b/gm, "var"), vctx, { filename: absSrc("js/audio/ers-layer.js") });
  vm.runInContext(SRC, vctx, { filename: absSrc("js/audio/engine.js") });
  // Engine-note and contact pools now live in rivals.js. This harness does not
  // attach the pass-by whoosh (idleRig and the spray test re-load the real module).
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/audio/rivals.js"), "utf8").replace(/^const\b/gm, "var"), vctx, { filename: absSrc("js/audio/rivals.js") });
  vm.runInContext("RivalAudio.attach = function(){}; RivalAudio.setMix = function(){};", vctx);
  const GameAudio = vm.runInContext("GameAudio", vctx);
  // The crackle scheduler is TIME-driven: it fires when ctx.currentTime passes
  // the next due moment, so a harness with a frozen clock would see one burst
  // and then silence forever. Tests step it by hand.
  const ctxTime = (dt) => { ctx.currentTime += dt; };
  const release = async () => { for (const r of held.splice(0)) r(); for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r)); };
  const flushTimers = () => { while (pendingTimers.length) { const fn = pendingTimers.shift(); try { fn(); } catch (e) { /* torn down */ } } };
  // Sources are excluded: a STOPPED BufferSource/Oscillator is collected without
  // a disconnect, so counting them would report a leak this file cannot fix.
  const liveNodes = () => [...live].filter((n) => n.kind !== "src" && n.kind !== "osc").length;
  return { GameAudio, release, counts, ctxTime, flushTimers, liveNodes, ctx, vctx };
}

// The sample core is the SHIPPED path, so every invariant below is measured on
// it: init + release decodes the fake buffers, then startEngine picks samples.
async function sampleEngine(opts) {
  const { GameAudio, release } = boot(opts);
  GameAudio.init();
  await release();
  GameAudio.startEngine();
  assert.equal(GameAudio.debug().usingSamples, true, "precondition: measuring the sample core, not the synth fallback");
  return GameAudio;
}

// The OSCILLATOR FALLBACK: never release the held fetches, so the decode never
// lands and startEngine takes the synth path — which is what a player whose
// f1_engine.mp3 404s or is blocked actually gets.
function synthEngine() {
  const { GameAudio } = boot();
  GameAudio.init();
  GameAudio.startEngine();
  assert.equal(GameAudio.debug().usingSamples, false, "precondition: measuring the synth fallback");
  return GameAudio;
}

const REVS = [0, 0.1, 0.25, 0.4, 0.55, 0.7, 0.85, 0.95, 1];

// Observe ownership/allocation at the API boundary, without exposing caches.
function observeBuffers(ctx) {
  const buffers = [], create = ctx.createBuffer;
  ctx.createBuffer = (...args) => { const b = create(...args); buffers.push(b); return b; };
  const loops = () => [...live].filter((n) => n.kind === "src" && n.loop && n.stopAt == null &&
    n.buffer && n.buffer.numberOfChannels === 1 && n.buffer.duration < 1);
  return { buffers, loops };
}

test("engine restarts reuse eight independent noise buffers through fresh source nodes", async () => {
  for (const samples of [false, true]) {
    const { GameAudio: A, ctx, release } = boot();
    const { buffers, loops } = observeBuffers(ctx);
    A.init();
    if (samples) await release();
    A.startEngine();
    assert.equal(A.debug().usingSamples, samples);
    const first = loops();
    assert.equal(first.length, 8, "harvest, skid, scrub, surface, kerb, spray, wind and brake each have a loop");
    assert.equal(new Set(first.map((n) => n.buffer)).size, 8, "equal durations must not share waveforms");
    assert.deepEqual(first.map((n) => n.buffer.length), [0.7, 0.5, 0.5, 0.5, 0.45, 0.55, 0.5, 0.6].map((s) => Math.ceil(SR * s)));
    const before = buffers.length;
    A.stopEngine(); A.startEngine();
    const second = loops();
    assert.equal(buffers.length, before, "restart does not generate fresh PCM buffers");
    assert.equal(second.length, 8);
    assert.ok(second.every((n, i) => n.buffer === first[i].buffer), "each layer retains its own buffer");
    assert.ok(second.every((n, i) => n !== first[i]), "single-use source nodes are recreated");
    assert.ok(first.every((n) => n.stopAt != null), "the previous sources were stopped");
  }
});

test("the radio noise pool is prepared before the first lights-out announcement", () => {
  const { GameAudio: A, ctx } = boot();
  const { buffers } = observeBuffers(ctx);
  A.setUiEnabled(false);   // upstream MENU SOUNDS OFF does not silence race SFX
  A.init(); A.startEngine();
  const pool = buffers.find((b) => b.numberOfChannels === 1 && b.length === SR * 3);
  assert.ok(pool, "the existing three-second one-shot pool is already prepared before green");
  const before = buffers.length;
  assert.equal(A.radioSting("radio", 1.9), true);
  A.lightsOut();
  assert.equal(buffers.length, before, "lights-out radio and blips allocate no PCM buffers");
  assert.ok([...live].some((n) => n.kind === "src" && n.loop && n.buffer === pool), "the radio bed uses the prepared pool");
});

test("delayed sample upgrade reuses noise and prepared loop metadata on the first race update", async () => {
  const { GameAudio: A, ctx, release, counts } = boot();
  const { buffers, loops } = observeBuffers(ctx);
  let sampleReads = 0;
  const decode = ctx.decodeAudioData;
  ctx.decodeAudioData = (ab, resolve, reject) => decode(ab, (b) => {
    const read = b.getChannelData;
    b.getChannelData = (...args) => { sampleReads++; return read(...args); };
    resolve(b);
  }, reject);
  A.init(); A.startEngine();
  assert.equal(A.debug().usingSamples, false, "held decoding preserves the synth fallback");
  const oldNoise = loops().map((n) => n.buffer);
  await release();
  assert.equal(A.debug().samplesReady, true);
  assert.equal(A.debug().usingSamples, false, "decode completion does not restart the audible graph");
  const before = { buffers: buffers.length, sampleReads, sources: counts.src };
  A.setEngine(0.6, 0, false, 0.6, 4, {});
  assert.equal(A.debug().usingSamples, true, "the first race update still consumes the pending upgrade");
  assert.equal(buffers.length, before.buffers, "upgrade does not generate noise again");
  assert.equal(sampleReads, before.sampleReads, "upgrade does not scan the decoded sample again");
  assert.ok(loops().every((n, i) => n.buffer === oldNoise[i]), "sample upgrade retains every layer buffer");
  assert.ok(counts.src > before.sources, "the sample graph has new source nodes");
  const sources = counts.src;
  A.setEngine(0.7, 0, false, 0.7, 5, {});
  assert.equal(counts.src, sources, "the upgrade occurs only once");
});

// The tune layer is a MULTIPLIER over the sample core, and until 2026-09-08 its
// shipped value was 1 on every knob, so "the default" and "neutral" were the
// same number and the knob tests below could use either. They are not the same
// any more: TUNE_DEF now carries the shipped ENGINE voice (pitch 0.85, rev
// range 1.3, no detune, a hard limiter). The LAYER's contract is unchanged, so
// these tests still measure it — from an explicit identity trim rather than
// from whatever the shipped voice happens to be. `sampleEngine()` still gives
// the shipped default; `neutralEngine()` is what a KNOB is measured against.
const TUNE_IDENTITY = Object.freeze({
  pitch: 1, idle: 1, revRange: 1, curve: 1, detune: 1, brightness: 1, gravel: 1, sub: 1,
  limiter: 1, limRate: 1, limPitch: 1, boost: 1, boostPitch: 1,
  whine: 1, harvest: 1, wind: 1, screech: 1, brakes: 1, shift: 1, rivals: 1, reverb: 1, overrun: 1,
  engine: 1, kerb: 1, kerbPitch: 1, crowd: 1, weather: 1, impact: 1, alerts: 1, alertPitch: 1, menu: 1, menuPitch: 1,
});
async function neutralEngine(opts) {
  const A = await sampleEngine(opts);
  A.setTune(TUNE_IDENTITY);
  return A;
}

test("a fresh engine carries the shipped voice, and an identity trim reduces to the pre-tune formula", async () => {
  const A = await sampleEngine();
  assert.deepEqual(A.tune(), A.tuneDefaults(), "a fresh engine carries the shipped tune, whatever it is");
  assert.equal(A.profile(), "team", "and follows the team's engine, as it always did");
  // The shipped voice itself — the owner's own ENGINE tune became the default
  // on 2026-09-08. Pinned here so a change to it is a decision, not a drift.
  // JSON round-trip: values come back from the vm realm with that realm's
  // Object prototype, and strict deepEqual compares prototypes.
  assert.deepEqual(JSON.parse(JSON.stringify(A.tuneDefaults())), Object.assign({}, TUNE_IDENTITY, {
    pitch: 0.85, revRange: 1.3, detune: 0, sub: 0.25, limiter: 2.25, limRate: 0.8, limPitch: 0, whine: 0.62, boost: 1.12,
  }), "the shipped ENGINE voice");
  A.setTune(TUNE_IDENTITY);
  // The pre-tune formula: IDLE and CURVE at 1 must reduce the four-knob curve
  // to exactly this. No gear term since 2026-10-04 (LOW_GEAR_RATE removed, the
  // base retuned to 0.17 + 0.5115 rev so the shipped limiter did not move).
  for (const gear of [1, 2, 3, 4, 6, 8]) {
    for (const rev of REVS) {
      for (const b of [0, 1]) {
        A.setEngine(rev, b, false, 0.6, gear, {});
        const want = (0.17 + rev * 0.5115) * (1 + 0.04 * b) * 1.0;
        assert.ok(Math.abs(A.rate() - want) < 1e-4,
          `gear ${gear} rev ${rev} boost ${b}: ${A.rate()} != ${want.toFixed(4)}`);
      }
    }
  }
});

test("pitch stays monotonic in rev under EVERY profile and at both ends of every slider", async () => {
  const A = await sampleEngine();
  const range = A.tuneRange();
  // Each profile, plus each individual slider pinned to its min and its max —
  // the corners a player can actually reach.
  const cases = [];
  for (const p of A.profiles()) cases.push({ profile: p, tune: null });
  for (const k of Object.keys(range)) for (const v of range[k]) cases.push({ profile: "team", tune: { [k]: v } });
  // And the two whole-set extremes, where every knob is at once at its limit.
  for (const end of [0, 1]) {
    const t = {};
    for (const k of Object.keys(range)) t[k] = range[k][end];
    cases.push({ profile: "team", tune: t });
  }
  for (const c of cases) {
    A.setProfile(c.profile);
    if (c.tune) A.setTune(c.tune);
    const label = c.tune ? `tune ${JSON.stringify(c.tune)}` : `profile ${c.profile}`;
    for (const gear of [1, 2, 3, 4, 5, 6, 7, 8]) {
      let prev = -Infinity;
      for (const rev of REVS) {
        A.setEngine(rev, 0, false, 0.6, gear, {});
        const r = A.rate();
        assert.ok(isFinite(r) && r > 0, `${label} g${gear} rev ${rev}: rate ${r} is not a usable playbackRate`);
        assert.ok(r >= prev - 1e-9, `${label} g${gear}: pitch fell from ${prev} to ${r} as revs rose`);
        prev = r;
      }
    }
    // The same rpm is the same note in every gear: the gearbox reaches the
    // pitch only through the rpm it hands the engine (game.js rpmFor).
    for (const rev of [0, 0.5, 1]) {
      A.setEngine(rev, 0, false, 0.6, 4, {});
      const g4 = A.rate();
      for (const gear of [1, 2, 3, 8]) {
        A.setEngine(rev, 0, false, 0.6, gear, {});
        assert.ok(Math.abs(A.rate() - g4) < 1e-9, `${label}: rev ${rev} reads ${A.rate()} in gear ${gear} but ${g4} in 4th`);
      }
    }
  }
});

test("a garbage stored value cannot reach playbackRate", async () => {
  const A = await sampleEngine();
  const before = A.tune();
  A.setTune({ pitch: NaN, revRange: Infinity, brightness: "1.4", whine: null, nope: 3 });
  assert.deepEqual(A.tune(), before, "non-finite and non-numeric input is ignored, not stored");
  assert.equal(A.tune().nope, undefined, "a field outside the table is not adopted");
  // Out of range clamps rather than refusing — a slider maximum should saturate.
  const r = A.tuneRange();
  A.setTune({ pitch: 99, revRange: -5 });
  assert.equal(A.tune().pitch, r.pitch[1], "above the range clamps to the maximum");
  assert.equal(A.tune().revRange, r.revRange[0], "below the range clamps to the minimum");
  A.setEngine(0.8, 0, false, 0.6, 5, {});
  assert.ok(isFinite(A.rate()) && A.rate() > 0, "and the resulting pitch is still usable");
});

test("picking a profile REPLACES the trim rather than merging into the last one", async () => {
  const A = await sampleEngine();
  A.setProfile("v10");
  const v10 = A.tune();
  A.setProfile("cockpit");
  A.setProfile("v10");
  assert.deepEqual(A.tune(), v10, "the same profile must give the same tune whatever preceded it");
  A.setProfile("team");
  assert.deepEqual(A.tune(), A.tuneDefaults(), "team restores identity");
  A.setProfile("no-such-profile");
  assert.equal(A.profile(), "team", "an unknown name falls back to team rather than leaving a stale tune");
});

test("a profile keeps the per-voice mix levels, and a mix level is not a tone edit", async () => {
  const A = await sampleEngine();
  A.setTune({ menu: 0.4, crowd: 1.5, kerbPitch: 1.2 });
  A.setProfile("cockpit");
  assert.equal(A.tune().menu, 0.4, "picking a profile must not reset the MENU level");
  assert.equal(A.tune().crowd, 1.5, "nor the CROWD level");
  assert.equal(A.tune().kerbPitch, 1.2, "nor KERB PITCH");
  assert.equal(A.profile(), "cockpit", "a moved mix level leaves the profile named");
  A.setTune({ alerts: 0.5 });
  assert.equal(A.profile(), "cockpit", "moving a mix slider is not a tone edit");
});

test("a hand-edited trim stops the engine calling itself by the profile's name", async () => {
  // profile() is what the panel lights and what __apex.audio() reports. Left
  // alone, it would still say "cockpit" after the player had dragged a slider
  // away from cockpit's tune — a name that is simply false, in two places at
  // once. It flips to "custom" instead, which is not a selectable profile.
  const A = await sampleEngine();
  A.setProfile("cockpit");
  assert.equal(A.profile(), "cockpit");
  A.setTune({ pitch: 1.2 });
  assert.equal(A.profile(), "custom", "the tune is no longer cockpit's, so the name must not claim it is");
  assert.ok(!A.profiles().includes("custom"), "and custom is a state, not a preset the panel can offer");
  // Setting a trim to the value the profile already prescribes is NOT an edit —
  // otherwise restoring a saved tune would always read as hand-edited.
  A.setProfile("cockpit");
  const held = A.tune();
  A.setTune({ pitch: held.pitch, brightness: held.brightness });
  assert.equal(A.profile(), "cockpit", "re-applying the profile's own values leaves it on the profile");
  // And returning every trim to the defaults by hand lands back on team. THE
  // SHIPPED DEFAULT, not identity: "team" means TUNE_DEF, which since
  // 2026-09-08 is the shipped ENGINE voice rather than a row of 1s.
  A.setTune(A.tuneDefaults());
  assert.equal(A.profile(), "team", "a tune that matches team's is team's");
});

test("a muted layer goes silent and then costs nothing per frame", async () => {
  const A = await sampleEngine();
  // Drive a frame that would make every layer audible: revving, deploying,
  // sliding, at speed, over a kerb.
  const loud = () => A.setEngine(0.99, 1, false, 0.9, 6, { slip: 0.4, ax: 8, deploy: 1, energy: 1, onKerb: true });
  loud();
  assert.ok(A.probe.windLevel() > 0, "precondition: the wind layer is audible on this frame");
  A.setLayer("wind", false);
  loud();
  assert.equal(A.probe.windLevel(), 0, "switching the layer off silences it");
  // The guard: a second identical frame must not re-schedule the same 0.
  loud();
  assert.equal(A.probe.windLevel(), 0, "and it stays silent");
  A.setLayer("wind", true);
  loud();
  assert.ok(A.probe.windLevel() > 0, "switching it back on restores it");
});

test("moving muted layers retain fade-tail pitch, then stop scheduling and re-aim before gain on re-enable", async () => {
  for (const samples of [false, true]) {
    const { GameAudio: A, release, ctxTime } = boot();
    A.init(); if (samples) await release(); A.startEngine();
    const keys = ["wind", "whine", "sub", "gravel", "harvest", "ers"];
    const frame = (u) => A.setEngine(u, 0, false, u, 4, { slip: 1, ax: 0, brake: 0.8, throttle: 1, deploy: u, energy: 1 });
    ctxTime(0.05); frame(0.2);
    for (const key of keys) A.setLayer(key, false);
    ctxTime(0.05); frame(0.3);
    const gains = [...live].filter((n) => n._apexMuteUntil !== undefined);
    // "ers" stays in `keys` but owns no engine gain: the MGU-K whine is ErsLayer's
    // (absent in this harness), not the legacy ersGain chain that rendered at 0 (audit W19).
    assert.equal(gains.length, samples ? 5 : 4, "the sample sub-layer is absent on the synth core");
    const rows = gains.map((gain) => {
      const direct = [...live].find((n) => n.connections.includes(gain) && n.kind !== "gain");
      const source = [...live].find((n) => n.kind === "osc" && n.connections.includes(direct)) || direct;
      assert.ok(source, "each layer retains its connected source/filter");
      return { gain, source, pitch: source.frequency };
    });
    const beforeTail = rows.map((r) => r.pitch.sets);
    ctxTime(0.2); frame(0.4);
    assert.ok(rows.filter((r, i) => r.pitch.sets > beforeTail[i]).length >= rows.length - 1, "moving inputs still retune the audible fade tails");
    ctxTime(1.2); frame(0.45);
    const settled = rows.map((r) => r.pitch.sets);
    for (let i = 0; i < 120; i++) { ctxTime(1 / 60); frame(0.1 + i * 0.5 / 119); }
    assert.deepEqual(rows.map((r) => r.pitch.sets), settled, "120 moving muted frames add no pitch/cutoff events");
    assert.ok(rows.every((r) => r.gain.gain.value === 0), "zero gain targets remain unchanged");
    const order = [];
    for (const [i, r] of rows.entries()) for (const [kind, p] of [["pitch", r.pitch], ["gain", r.gain.gain]]) {
      const set = p.setTargetAtTime;
      p.setTargetAtTime = (...args) => { order.push(i + ":" + kind); return set(...args); };
    }
    for (const key of keys) A.setLayer(key, true);
    frame(0.7);
    for (const [i, r] of rows.entries()) {
      assert.equal(r.gain._apexMuteUntil, undefined, "live update clears the old deadline");
      const pitch = order.indexOf(i + ":pitch"), gain = order.indexOf(i + ":gain");
      if (pitch >= 0 && gain >= 0) assert.ok(pitch < gain, "current pitch precedes the gain fade-in");
    }
    for (const key of keys) A.setLayer(key, false);
    frame(0.25);
    const rapid = rows.map((r) => r.pitch.sets);
    ctxTime(0.05); frame(0.35);
    assert.ok(rows.some((r, i) => r.pitch.sets > rapid[i]), "rapid re-mute gets a fresh tail window");
    A.stopEngine(); A.startEngine(); frame(0.2);
    const fresh = [...live].filter((n) => n._apexMuteUntil !== undefined);
    assert.equal(fresh.length, samples ? 5 : 4);
    assert.ok(fresh.every((n) => !gains.includes(n)), "restart creates fresh graph-owned deadlines");
  }
});

test("the rev-limiter chop is switchable and its depth is a knob", async () => {
  const A = await neutralEngine();
  // Above 98.5% revs at speed is the only place the limiter gate opens.
  const atLimiter = () => A.setEngine(0.99, 0, false, 0.9, 7, {});
  atLimiter();
  const on = A.probe.limiterDepth();
  assert.ok(on > 0, "precondition: the ignition cut is active above 98.5%");
  A.setTune({ limiter: 2 });
  atLimiter();
  assert.ok(A.probe.limiterDepth() > on, "a higher depth chops harder");
  A.setTune({ limiter: 1 });
  A.setLayer("limiter", false);
  atLimiter();
  assert.equal(A.probe.limiterDepth(), 0, "switched off, the chop is gone entirely");
  A.setLayer("limiter", true);
  atLimiter();
  assert.ok(A.probe.limiterDepth() > 0, "and comes back");
});

test("in top gear the rev-limiter chop is a burst, not a wall", async () => {
  // The chop is a shift cue. Pinned at top speed in 8th there is no gear to
  // shift into, and the cut used to hammer for the whole straight — the only
  // way to stop it was to lift (player report, 2026-09-05). Below top gear it
  // never fades.
  const { GameAudio: A, release, ctxTime } = boot();
  A.init(); await release(); A.startEngine();
  const at = (gear, rev = 0.99) => A.setEngine(rev, 0, false, 0.95, gear, {});
  at(8);
  const full = A.probe.limiterDepth();
  assert.ok(full > 0, "the cut still opens in top gear");
  assert.equal(A.probe.limiterHeld(), 0, "the hold clock starts when the top-gear cut begins");
  ctxTime(0.3); at(8);
  assert.ok(A.probe.limiterDepth() >= full * 0.99, "first half second: full depth — you hear that you are at the limit");
  ctxTime(0.45); at(8);
  const mid = A.probe.limiterDepth();
  assert.ok(mid > 0 && mid < full * 0.8, `then it fades (${mid} of ${full})`);
  ctxTime(0.5); at(8);
  assert.equal(A.probe.limiterDepth(), 0, "a second in, the note holds steady at the limiter with no chop");
  assert.equal(A.probe.limiterCents(), 0, "and the pitch sag fades with it");
  at(8, 0.9);
  assert.equal(A.probe.limiterHeld(), null, "dipping under the gate re-arms it");
  at(8);
  assert.ok(A.probe.limiterDepth() > 0, "the next straight gets its burst again");
  // Gear 7 at the limiter for two seconds: the shift cue is never taken away.
  at(7);
  for (let i = 0; i < 20; i++) { ctxTime(0.1); at(7); }
  assert.ok(A.probe.limiterDepth() >= full * 0.99, "below top gear the chop holds full depth indefinitely");
  assert.equal(A.probe.limiterHeld(), null);
});

// The ENGINE TONE tables are split (#9274 m2): js/audio/panel-tone.js holds the
// {k, lo, step} rows and the layer keys, in panel order; js/audio/panel.js, the
// #pmsettings owner, holds their DOM ids in the `ids` it passes to
// AudioPanelTone.create. This joins them back into the rows the checks below read.
function toneTables() {
  const leaf = fs.readFileSync(path.join(ROOT, "js/audio/panel-tone.js"), "utf8");
  const owner = fs.readFileSync(path.join(ROOT, "js/audio/panel.js"), "utf8");
  const idMap = (name) => {
    const at = owner.indexOf(`${name}: {`, owner.indexOf("AudioPanelTone.create("));
    const block = owner.slice(at, owner.indexOf("}", at));
    return Object.fromEntries([...block.matchAll(/(\w+): "([\w-]+)"/g)].map((m) => [m[1], m[2]]));
  };
  const toneIds = idMap("tone"), layerIds = idMap("layer");
  const sliders = [...leaf.matchAll(/\{ k: "(\w+)",\s*lo: ([\d.]+),\s*step: ([\d.]+) \}/g)]
    .map(([, k, lo, step]) => ({ k, id: toneIds[k], lo: Number(lo), step: Number(step) }));
  const layers = [...leaf.matchAll(/\{ k: "(\w+)" \}/g)].map(([, k]) => ({ k, id: layerIds[k] }));
  return { leaf, owner, sliders, layers, toneIds, layerIds };
}

test("every id the ENGINE TONE panel looks up exists in the shell", () => {
  // js/audio/panel-tone.js drives this section from tables (ids passed in by
  // panel.js), so its lookups are `$(t.id)` and `$(t.id + "-v")` — dynamic reads, which
  // tools/check/shell-ids.mjs can only COUNT, never resolve. That is the whole
  // reason its ratchet exists, and raising it (43 -> 50 for this feature) buys
  // back nothing on its own. This is the check that does: the ids are literals
  // in those tables, so a static pass can prove each one is really in the
  // shell — the same guarantee `$("as-mvol")` gets for free, restored for the
  // table-driven form. A typo here is otherwise a null dereference inside an
  // IIFE at the moment the player opens the panel.
  const t = toneTables();
  const panel = t.leaf;
  const shell = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  const declared = new Set([...shell.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));

  const sliders = t.sliders.map((r) => r.id);
  const layers = t.layers.map((r) => r.id);
  // Every key has its id and every id its key: no row without an id, no stale id.
  assert.equal(Object.keys(t.toneIds).length, t.sliders.length, "panel.js ids.tone and the slider table name the same keys");
  assert.equal(Object.keys(t.layerIds).length, t.layers.length, "panel.js ids.layer and the layer table name the same keys");
  // The PROFILE setting row (js/ui/setting-row.js): five pickable names plus a
  // shown-but-disabled CUSTOM; the row itself is #as-p in the shell.
  const profiles = [...panel.matchAll(/\["(team|broadcast|trackside|cockpit|v10)", "[A-Z0-9]+"\]/g)].map((m) => m[1]);
  assert.match(panel, /\["custom", "CUSTOM", true\]/, "CUSTOM is listed but unpickable");
  assert.equal(sliders.length, 32, "expected the thirty-two tuner sliders — the table shape changed, so does this check");
  assert.equal(layers.length, 15, "expected the fifteen layer switches");
  assert.equal(profiles.length, 5, "expected the five sound profiles");

  const missing = [];
  // Each slider owns TWO nodes: the range input and the <b> that reads its value.
  for (const id of sliders) for (const suffix of ["", "-v"]) if (!declared.has(id + suffix)) missing.push(id + suffix);
  for (const id of [...layers, "as-p", "as-p-sel", "as-t-reset", "as-p-note", "as-engine-details"]) if (!declared.has(id)) missing.push(id);
  assert.deepEqual(missing, [], "the ENGINE TONE section looks up an id that index.html does not declare");
});

test("every sound profile and layer the panel offers is one the engine knows", () => {
  // The other half of the same seam: the panel names profiles and layers as
  // strings, and GameAudio silently falls back to "team" for an unknown
  // profile — so a rename in the engine would leave a button that lights up
  // and does nothing, which is worse than one that throws.
  const t = toneTables();
  const panel = t.leaf;
  const A = await_boot();
  // PROFILE_VALUES feeds the PROFILE setting row; the disabled CUSTOM entry
  // (`, true`) is a state, not a pick, and the two-field regex skips it.
  const at = panel.indexOf("PROFILE_VALUES = [");
  const block = panel.slice(at, panel.indexOf("];", at));
  const offered = [...block.matchAll(/\["(\w+)", "[A-Z0-9]+"\]/g)].map((m) => m[1]);
  assert.deepEqual(offered.filter((p) => !A.profiles().includes(p)), [],
    "the panel offers a profile SOUND_PROFILES does not define");
  assert.deepEqual([...A.profiles()].filter((p) => !offered.includes(p)), [],
    "the engine defines a profile the panel gives no way to pick");
  const layerKeys = t.layers.map((r) => r.k);
  const known = Object.keys(A.layerDefaults());
  assert.deepEqual(layerKeys.filter((k) => !known.includes(k)), [], "the panel switches a layer the engine does not have");
  assert.deepEqual(known.filter((k) => !layerKeys.includes(k)), [], "the engine has a layer the panel cannot switch");
  const tuneKeys = t.sliders.map((r) => r.k);
  const knownTune = Object.keys(A.tuneDefaults());
  assert.deepEqual(tuneKeys.filter((k) => !knownTune.includes(k)), [], "the panel drives a trim the engine does not have");
});

// The tune tests above need a running engine; these two only need the tables,
// so they boot the engine without the sample decode the others wait for.
function await_boot() { return boot().GameAudio; }

test("DETUNE lands on the sample core's own detune param", async () => {
  // It once did not: for the life of the granular core, engSrcIdle.detune was
  // the only place this trim landed and that core never built the node, so the
  // slider moved and nothing happened. The granular core is gone; this pins the
  // remaining path so the trim cannot go quietly inert again.
  const A = await neutralEngine();
  A.setTune(TUNE_IDENTITY);   // a KNOB is measured from neutral, not from the shipped voice
  const neutral = A.probe.detuneCents();
  A.setTune({ detune: 3 });          // +60 cents on the "default" voice
  assert.ok(Math.abs(A.probe.detuneCents() - (neutral + 60)) < 1e-6,
    `detune 3 should sit 60 cents above neutral, got ${A.probe.detuneCents()} vs ${neutral}`);
  // 0 is "chorus off" (the shipped value). On the one-source sample core it
  // was a 30-cent-flat transposition of every TEAM voice; now 0..1 is no
  // offset at all.
  A.setTune({ detune: 0 });
  assert.ok(Math.abs(A.probe.detuneCents() - neutral) < 1e-6,
    `detune 0 must not transpose the sample core, got ${A.probe.detuneCents()} vs ${neutral}`);
  A.setTune({ detune: 0.5 });
  assert.ok(Math.abs(A.probe.detuneCents() - neutral) < 1e-6, "anywhere in 0..1 is no offset on the sample core");
  // A FINE trim: an order of magnitude under what PITCH spans.
  A.setTune({ detune: 3 });
  assert.ok(Math.abs(Math.pow(2, (A.probe.detuneCents() - neutral) / 1200) - 1) < 0.05,
    "detune must stay a fine trim, not a second pitch control");
});

test("SUB is audible on the shipped core, not just the oscillator fallback", async () => {
  // `sub` was a tune field FOUR of the five profiles set and the sample core
  // never read: the sub-octave lived only on engC, which exists in the synth
  // fallback. COCKPIT asking for 1.60 got exactly what TEAM got. The layer now
  // sits under the sample/granular core too, so the number means something.
  const A = await sampleEngine();
  const loud = () => A.setEngine(0.8, 0, false, 0.7, 5, {});
  A.setTune(TUNE_IDENTITY);   // a KNOB is measured from neutral, not from the shipped voice
  loud();
  const base = A.probe.subLevel();
  assert.ok(base > 0, "the sub layer must be audible on the core that actually ships");
  A.setTune({ sub: 2.5 });
  loud();
  assert.ok(A.probe.subLevel() > base * 2, "the SUB trim must scale it");
  A.setTune({ sub: 0 });
  loud();
  assert.equal(A.probe.subLevel(), 0, "and zero must be silent, not merely quiet");
  // The switch is the hard off, independent of the trim.
  A.setTune({ sub: 1 });
  A.setLayer("sub", false);
  loud();
  assert.equal(A.probe.subLevel(), 0, "switching the layer off silences it whatever the trim says");
  A.setLayer("sub", true);
  loud();
  assert.ok(A.probe.subLevel() > 0, "and back on restores it");
  // It tracks the NOTE, and keeps tracking it at the top. The first cut clamped
  // at 160 Hz and pinned from about rev 0.8 up — measured live — so the layer
  // stopped following exactly where the engine is loudest and turned into the
  // fixed drone the clamp exists to prevent. Proportionality catches that
  // wherever the ceiling sits: sub is an octave under the fundamental, so
  // subHz/rate must hold across the range.
  A.setEngine(0.2, 0, false, 0.7, 5, {});
  const lowF = A.probe.subHz(), lowR = A.rate();
  A.setEngine(0.95, 0, false, 0.7, 5, {});
  const hiF = A.probe.subHz(), hiR = A.rate();
  assert.ok(hiF > lowF, `sub should rise with the engine: ${lowF} -> ${hiF}`);
  const drift = Math.abs((hiF / hiR) / (lowF / lowR) - 1);
  assert.ok(drift < 0.02,
    `sub must stay an octave under the fundamental at both ends, not pin against a clamp ` +
    `(${lowF.toFixed(1)}Hz @ rate ${lowR} vs ${hiF.toFixed(1)}Hz @ rate ${hiR})`);
});

test("the circuit's acoustics come from the definition it already carries", async () => {
  // Before this there was no ConvolverNode anywhere in the graph: every circuit
  // was an anechoic chamber, and Monaco between the barriers sounded exactly
  // like Spa in the trees. The mapping uses data the circuits ALREADY have —
  // `street: true` on five of them, and `theme` — rather than a new per-track
  // field somebody would have to fill in forty times.
  const A = await sampleEngine();
  assert.equal(A.setVenue({ street: true, theme: "street_day" }), "street");
  const street = A.venue();
  assert.equal(A.setVenue({ theme: "green" }), "green");
  const green = A.venue();
  assert.equal(A.setVenue({ theme: "desert" }), "desert");
  assert.equal(A.setVenue({ theme: "modern" }), "modern");
  assert.equal(A.setVenue(null), "modern", "an unknown or missing definition must not throw");
  assert.equal(A.setVenue({}), "modern");

  // Hard walls a couple of metres away must ring longer and louder than trees.
  assert.ok(street.decay > green.decay,
    `a street circuit should ring longer than a park one (${street.decay}s vs ${green.decay}s)`);
  assert.ok(street.level > green.level,
    `and louder (${street.level} vs ${green.level})`);
});

test("SPACE and its switch both reach the live reverb return", async () => {
  const A = await sampleEngine();
  A.setVenue({ street: true, theme: "street_day" });
  A.setTune(TUNE_IDENTITY);   // a KNOB is measured from neutral, not from the shipped voice
  const base = A.venue().level;
  assert.ok(base > 0, "a street circuit must actually be wet");
  A.setTune({ reverb: 2.5 });
  assert.ok(A.venue().level > base * 2, "the SPACE trim must scale it");
  A.setTune({ reverb: 0 });
  assert.equal(A.venue().level, 0, "and zero must be dry, not merely quieter");
  A.setTune({ reverb: 1 });
  A.setLayer("reverb", false);
  assert.equal(A.venue().level, 0, "the switch is the hard off whatever the trim says");
  A.setLayer("reverb", true);
  assert.ok(A.venue().level > 0, "and back on restores it");
});

test("overrun crackles on a trailing throttle, and not while coasting or braking", async () => {
  // The state that sounded identical to coasting: loadLift is clamp01(ax/12),
  // so it is zero the instant you lift and nothing else in the mix noticed a
  // closed throttle at revs. Crackles are one-shots with no persistent gain, so
  // the observable is NODE CONSTRUCTION — each burst builds its own source.
  const { GameAudio: A, release, counts, ctxTime } = boot();
  A.init();
  await release();
  A.startEngine();
  // The wastegate is ALSO a one-shot on a lift — braking after the "pulling"
  // frames below is exactly when it dumps — and it builds a source too. It has
  // its own test; here the TURBO switch takes it out so the count is overrun's.
  A.setLayer("whine", false);
  const burstsOver = (frames, phys) => {
    const before = counts.src || 0;
    // now() advances with ctx.currentTime, which this harness holds still, so
    // step it by hand — the crackle scheduler is time-driven by design.
    for (let i = 0; i < frames; i++) { ctxTime(0.05); A.setEngine(0.7, 0, false, 0.6, 5, phys); }
    return (counts.src || 0) - before;
  };
  // 40 frames x 50 ms = TWO SECONDS of context time, stepped by hand. The rate
  // has to be pinned here and not in a browser: with no audio device this
  // container's ctx.currentTime free-runs at roughly 100x wall (measured: 25
  // seconds of context time per 200 ms of real time), so a live probe can see
  // the GATING but can tell you nothing about how often it fires.
  const lifting = burstsOver(40, { ax: -4 });
  assert.ok(lifting >= 6 && lifting <= 45,
    `two seconds of lifting should crackle a handful of times, got ${lifting} — ` +
    "too few is inaudible, too many is a machine gun rather than an exhaust");
  const coasting = burstsOver(40, { ax: 0 });
  assert.equal(coasting, 0, "a steady throttle must be silent — that is the state it was confused with");
  const pulling = burstsOver(40, { ax: 8 });
  assert.equal(pulling, 0, "accelerating must not crackle");
  // A FULL pedal settles at ax = -21.7 m/s² (BRAKE 22 x the tyre's traction); the old gate
  // (ax > -22) sat just outside it and crackled through every braking zone (4-F1).
  const braking = burstsOver(40, { ax: -21.7, brake: 1 });
  assert.equal(braking, 0, "hard braking has its own sound; stacking crackle on it is just noise");
  assert.equal(burstsOver(40, { ax: -21.7 }), 0, "a feed with no pedal reads -21.7 m/s² as braking too");
  assert.equal(burstsOver(40, { ax: -8, brake: 0.5 }), 0, "a part pedal is braking, not a lift");
  assert.ok(burstsOver(40, { ax: -6, brake: 0 }) > 0, "a lift's drag decel with the pedal up still crackles");
  // The switch and the trim.
  A.setLayer("overrun", false);
  assert.equal(burstsOver(40, { ax: -4 }), 0, "switched off is silent");
  A.setLayer("overrun", true);
  assert.ok(burstsOver(40, { ax: -4 }) > 0, "and back on crackles again");
});

test("every slider spans its trim's FULL range and can land exactly on 1.0", () => {
  // Three numbers have to agree for a slider to be usable, and they live in
  // three files: the engine's TUNE_RANGE, the panel's {lo, step}, and the
  // shell's min/max/value. Hand-checking them is how a range gets widened in
  // one place and not the others — a slider that stops short of its trim's
  // maximum is a control the player cannot reach the end of, and one that
  // cannot hit 1.0 exactly cannot reproduce a neutral trim.
  const shell = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  const A = boot().GameAudio;
  const range = A.tuneRange();

  const rows = toneTables().sliders;
  assert.equal(rows.length, 32, "expected thirty-two tuner sliders");
  for (const { k: key, id, lo, step } of rows) {
    const m = shell.match(new RegExp(`<input id="${id}" type="range" min="0" max="(\\d+)" step="1" value="(\\d+)"`));
    assert.ok(m, `${id} is missing from the shell, or its attributes changed shape`);
    const max = Number(m[1]), dflt = Number(m[2]);
    const [rLo, rHi] = range[key];
    assert.ok(Math.abs(lo - rLo) < 1e-9, `${key}: the panel starts at ${lo}, the engine's range at ${rLo}`);
    assert.ok(Math.abs(lo + max * step - rHi) < 1e-9,
      `${key}: the slider tops out at ${lo + max * step}, the engine allows ${rHi} — the player cannot reach the end`);
    const neutral = (1 - lo) / step;
    assert.ok(Math.abs(neutral - Math.round(neutral)) < 1e-9, `${key}: neutral trim is reachable`);
    assert.ok(Math.abs(lo + dflt * step - A.tuneDefaults()[key]) < 1e-9, `${key}: shell starts at the team trim`);
  }
});

test("BRIGHTNESS keeps moving the corner across its whole range, and stops below Nyquist", async () => {
  const A = await sampleEngine();
  const at = (b) => { A.setTune({ brightness: b }); A.setEngine(0.8, 0, false, 0.6, 6, {}); return A.probe.engineCut(); };
  const [lo, hi] = A.tuneRange().brightness;
  const NY = 44100 * 0.5;
  let last = -1;
  for (const b of [lo, 0.6, 1, 1.5, 2, hi]) {
    const cut = at(b);
    assert.ok(cut > last, `BRIGHTNESS ${b} did not open the filter further (${last} -> ${cut})`);
    assert.ok(cut < NY, `corner ${cut} Hz is at or past Nyquist, where the node pins it silently`);
    last = cut;
  }
});

test("the LIMITER is three knobs: depth that never inverts the gate, a rate, and a pitch sag", async () => {
  const A = await neutralEngine();
  const atLimiter = () => A.setEngine(0.99, 0, false, 0.9, 7, {});
  const r = A.tuneRange();
  A.setTune(TUNE_IDENTITY);   // a KNOB is measured from neutral, not from the shipped voice
  for (const k of [0, 0.5, 1, 2, r.limiter[1]]) {
    A.setTune({ limiter: k });
    atLimiter();
    // engGain's base is (lvl - depth) and the square swings +-depth on top, so
    // the trough is lvl - 2*depth. Negative there is a phase flip, not a cut.
    const depth = A.probe.limiterDepth(), lvl = A.probe.engineLevel() + depth;
    assert.ok(depth <= lvl * 0.5 + 1e-9,
      `DEPTH ${k}: depth ${depth} exceeds half of level ${lvl} — the gate inverts`);
    assert.ok(Math.abs(A.probe.limiterHz() - 13) < 0.01, "DEPTH must not move the chop rate — that is RATE's knob now");
  }
  A.setTune({ limiter: 1 });
  let lastHz = -1;
  for (const k of [r.limRate[0], 0.7, 1, 2, r.limRate[1]]) {
    A.setTune({ limRate: k });
    const hz = A.probe.limiterHz();
    assert.ok(hz > lastHz, `RATE ${k}: the chop rate stopped rising (${lastHz} -> ${hz})`);
    lastHz = hz;
  }
  A.setTune({ limRate: 1 });
  assert.ok(Math.abs(A.probe.limiterHz() - 13) < 0.01, "1.0 is still the stock 13 Hz cut");
  // PITCH SAG: cents of swing in step with the cut, only while the cut is on.
  atLimiter();
  const sag = A.probe.limiterCents();
  assert.ok(sag > 0, "the stock tune sags on each cut");
  A.setTune({ limPitch: 3 });
  atLimiter();
  assert.ok(Math.abs(A.probe.limiterCents() - sag * 3) < 1e-6, "PITCH SAG is a multiplier on the cents");
  A.setTune({ limPitch: 0 });
  atLimiter();
  assert.equal(A.probe.limiterCents(), 0, "zero is a steady note under the cut");
  A.setTune({ limPitch: 1 });
  A.setEngine(0.8, 0, false, 0.9, 7, {});
  assert.equal(A.probe.limiterCents(), 0, "and below the limiter the note never sags");
  A.setLayer("limiter", false);
  atLimiter();
  assert.equal(A.probe.limiterCents(), 0, "the switch is the hard off for the sag too");
});

test("BOOST is the ERS layers' level and the rev lift under deploy", async () => {
  // ersLevel() reads ErsLayer.deployLevel(): boot the real layer, as the game does (audit W19).
  const A = await neutralEngine({ realErs: true });
  const deploying = () => A.setEngine(0.7, 1, false, 0.7, 6, { deploy: 1, energy: 1 });
  const coasting = () => A.setEngine(0.7, 0, false, 0.7, 6, {});
  A.setTune(TUNE_IDENTITY);   // a KNOB is measured from neutral, not from the shipped voice
  coasting();
  const flat = A.rate();
  deploying();
  const lift = A.rate() / flat;
  assert.ok(lift > 1.03 && lift < 1.05, `the stock deploy lift is 4%, got ${lift}`);
  const whine = A.probe.ersLevel();
  assert.ok(whine > 0, "the stock tune whines while deploying");
  A.setTune({ boostPitch: 3 });
  deploying();
  assert.ok(Math.abs((A.rate() / flat - 1) - 0.04 * 3) < 1e-6, "REV LIFT is a multiplier on the 4%");
  A.setTune({ boostPitch: 0 });
  deploying();
  assert.ok(Math.abs(A.rate() - flat) < 1e-9, "zero lift leaves the note where coasting has it");
  A.setTune({ boostPitch: 1, boost: 2.5 });
  deploying();
  assert.ok(A.probe.ersLevel() > whine * 2, "LEVEL scales the deploy whine");
  A.setTune({ boost: 0 });
  deploying();
  assert.equal(A.probe.ersLevel(), 0, "zero is a silent hybrid");
  // The deploy whoosh is a one-shot; its level is what the trim gave it.
  A.setTune({ boost: 1 });
  A.deployBoost();
  const stock = A.probe.boostState().peak;
  assert.ok(stock > 0 && A.probe.boostState().fired === 1, "a deploy fires one whoosh at the stock level");
  A.setTune({ boost: 2 });
  A.deployBoost();
  assert.ok(Math.abs(A.probe.boostState().peak - stock * 2) < 1e-9, "the trim scales the whoosh");
});

test("the layers that only had a switch now have a level", async () => {
  const { GameAudio: A, release, ctxTime } = boot();
  A.init();
  await release();
  A.startEngine();
  A.setTune(TUNE_IDENTITY);   // a KNOB is measured from neutral, not from the shipped voice
  // Wind at speed, harvest under a lift, tyres sliding, a rival alongside.
  const windy = () => A.setEngine(0.8, 0, false, 0.9, 6, {});
  const harvesting = () => {   // the harvest layer follows the smoothed decel of speed01 over TIME
    for (let i = 0; i < 8; i++) { ctxTime(0.05); A.setEngine(0.6, 0, false, 0.9 - i * 0.05, 5, { ax: -6 }); }
  };
  const sliding = () => A.setSkid(0.8, false);
  const rival = () => { A.setRivals([{ lat: 3, arc: 1, rev: 0.8, approach: 0 }]); return A.rivalState()[0].gain; };
  const cases = [
    ["wind",    windy,      () => A.probe.windLevel()],
    ["harvest", harvesting, () => A.probe.harvestLevel()],
    ["screech", sliding,    () => A.probe.skidLevel()],
    ["rivals",  () => {},   rival],
  ];
  for (const [k, drive, read] of cases) {
    A.setTune({ [k]: 1 });
    drive();
    const base = read();
    assert.ok(base > 0, `${k}: precondition — the layer is audible on this frame`);
    A.setTune({ [k]: 2.5 });
    drive();
    assert.ok(read() > base * 2, `${k}: the trim must scale it (${base} -> ${read()})`);
    A.setTune({ [k]: 0 });
    drive();
    assert.equal(read(), 0, `${k}: zero must be silent`);
    A.setTune({ [k]: 1 });
  }
});

test("rival voices are four distinct cars, not one car four times", async () => {
  const A = await sampleEngine();
  // Four cars in a line, all at the same rev: the only thing separating their
  // pitches is the per-slot detune spread, so they must still all differ.
  A.setRivals([0, 1, 2, 3].map((i) => ({ lat: 0, arc: 4 + i * 4, rev: 0.6, approach: 0 })));
  const rates = A.rivalState().map((v) => v.rate);
  assert.equal(new Set(rates).size, 4, `four voices share a pitch: ${rates.join(", ")}`);
  const spread = Math.max(...rates) / Math.min(...rates);
  assert.ok(spread > 1.001 && spread < 1.05, `spread ${spread} is not a few cents`);
});

test("a rival close alongside is heard, and one far up the road fades instead of popping", async () => {
  const A = await sampleEngine();
  const one = (arc, lat = 0, rev = 0.8) => {
    A.setRivals([{ lat, arc, rev, approach: 0 }]);
    return A.rivalState()[0];
  };
  const near = one(1, 4), far = one(100), gone = one(200);   // alongside on the right
  assert.ok(near.gain > 0.2, `a car three metres away is at ${near.gain}, which is a rumour`);
  assert.ok(far.gain > 0 && far.gain < near.gain, "a hundred metres up the road is quiet but present");
  assert.equal(gone.gain, 0, "past the audible radius it is gone");
  assert.ok(near.pan > 0.6, "a car alongside on your right is on your right");
  assert.ok(near.cut > far.cut, "and the far one has lost its top end to the air");
});

test("Doppler is bounded however hard two cars close on each other", async () => {
  const A = await sampleEngine();
  const rate = (approach) => {
    A.setRivals([{ lat: 0, arc: 5, rev: 0.5, approach }]);
    return A.rivalState()[0].rate;
  };
  const still = rate(0);
  assert.ok(rate(40) > still, "a car closing rises in pitch");
  assert.ok(rate(-40) < still, "one dropping away falls");
  for (const v of [1e6, -1e6, NaN, Infinity]) {
    const r = rate(v);
    assert.ok(Number.isFinite(r) && r > 0.05 && r < 2, `approach ${v} produced playbackRate ${r}`);
  }
});

test("the field is audible on the oscillator fallback too, and not louder than you", async () => {
  const A = synthEngine();
  const one = (arc, rev = 0.8) => {
    A.setRivals([{ lat: 0, arc, rev, approach: 0 }]);
    return A.rivalState()[0];
  };
  const near = one(3);
  assert.ok(near.gain > 0, "a car three metres away is silent on the fallback");
  assert.equal(near.rate, 0, "the synth voice has no playbackRate to report");
  assert.ok(near.hz > 100, `the synth voice is not pitched: ${near.hz} Hz`);
  assert.ok(one(3, 0.2).hz < near.hz, "and it does not rise with their revs");

  // The saws are far hotter than the recording, which is why the player's own
  // fallback runs at about a fifth of the sample core's level. A rival that
  // ignored that discount would be louder than the car you are sitting in.
  A.setEngine(0.9, 0, false, 0.9, 6, {});
  const mine = A.probe.engineLevel() + A.probe.limiterDepth();
  assert.ok(near.gain < mine, `a rival at ${near.gain} is over your own engine at ${mine}`);

  const gone = one(200);
  assert.equal(gone.gain, 0, "and it still goes away past the audible radius");
});

test("four fallback voices are four cars as well", () => {
  const A = synthEngine();
  A.setRivals([0, 1, 2, 3].map((i) => ({ lat: 0, arc: 4 + i * 4, rev: 0.6, approach: 0 })));
  const hz = A.rivalState().map((v) => v.hz);
  assert.equal(new Set(hz).size, 4, `four fallback voices share a pitch: ${hz.join(", ")}`);
});

test("net-owned rival rev steps (~10 Hz) keep maxRivalHzJump under 25 Hz", () => {
  const { GameAudio: A, ctxTime } = boot();
  A.init();
  A.startEngine();
  assert.equal(A.debug().usingSamples, false);
  const rival = { lat: 3, arc: 8, approach: 0, voice: "", slot: 0 };
  const lo = 0.35, hi = 0.60;
  for (let w = 0; w < 12; w++) {
    A.setRivals([{ ...rival, rev: lo, net: true, key: 42 }]);
    ctxTime(1 / 60);
  }
  const rivalHz = () => A.rivalState()[0].hz;
  let maxJump = 0, prev = rivalHz();
  for (let f = 0; f < 360; f++) {
    const rev = Math.floor(f / 6) % 2 === 0 ? lo : hi;
    A.setRivals([{ ...rival, rev, net: true, key: 42 }]);
    ctxTime(1 / 60);
    const hz = rivalHz();
    maxJump = Math.max(maxJump, Math.abs(hz - prev));
    prev = hz;
  }
  assert.ok(maxJump < 25, `net rival pitch must not zipper (max frame jump ${maxJump.toFixed(1)} Hz)`);
});

test("solo AI rival rev step reaches 90% within 200 ms", () => {
  const { GameAudio: A, ctxTime } = boot();
  A.init();
  A.startEngine();
  const rival = { lat: 3, arc: 8, approach: 0, voice: "", slot: 0 };
  const from = 0.25, to = 0.85;
  A.setRivals([{ ...rival, rev: from, net: false, key: 7 }]);
  ctxTime(1 / 60);
  const rivalHz = () => A.rivalState()[0].hz;
  const hz0 = rivalHz();
  A.setRivals([{ ...rival, rev: to, net: false, key: 7 }]);
  ctxTime(1 / 60);
  const target = rivalHz();
  const need = hz0 + 0.9 * (target - hz0);
  let reached = -1;
  for (let f = 1; f <= 14; f++) {
    A.setRivals([{ ...rival, rev: to, net: false, key: 7 }]);
    ctxTime(1 / 60);
    if (rivalHz() >= need - 0.5) { reached = f * (1000 / 60); break; }
  }
  assert.ok(reached >= 0 && reached <= 200, `solo rival must hit 90% within 200 ms (got ${reached} ms)`);
});

test("rival voice slot reassignment snaps pitch to the new car", () => {
  const { GameAudio: A, ctxTime } = boot();
  A.init();
  A.startEngine();
  const rival = { lat: 3, arc: 8, approach: 0, voice: "", slot: 0 };
  A.setRivals([{ ...rival, rev: 0.2, net: true, key: 1 }]);
  ctxTime(1 / 60);
  const lowHz = A.rivalState()[0].hz;
  A.setRivals([{ ...rival, rev: 0.92, net: true, key: 2 }]);
  ctxTime(1 / 60);
  assert.ok(A.rivalState()[0].hz > lowHz + 300, "reassigned slot must snap, not glide");
});

test("a voice stays with its car when two rivals swap places", async () => {
  // js/audio/rivals.js binds each car to a voice (row.slot) for as long as it
  // stays in the voiced set. setRivals must play a row on ITS voice, not on
  // the voice of its rank: a rank swap used to glide the two pans across each
  // other and jump each note by the slot-detune delta.
  const A = await sampleEngine();
  const left = { lat: -4, arc: 6, rev: 0.6, approach: 0, slot: 0 };
  const right = { lat: 4, arc: 8, rev: 0.6, approach: 0, slot: 1 };
  A.setRivals([left, right]);
  const before = A.rivalState();
  right.arc = 5;   // the right-hand car is now nearer: the list is re-sorted
  A.setRivals([right, left]);
  const after = A.rivalState();
  assert.ok(before[0].pan < 0 && after[0].pan < 0, "voice 0 is still the car on your left");
  assert.ok(before[1].pan > 0 && after[1].pan > 0, "voice 1 is still the car on your right");
  assert.equal(after[0].rate, before[0].rate, "and neither note moved: same car, same rev, same detune");
  assert.equal(after[1].rate, before[1].rate);
  assert.equal(after[2].gain, 0, "the unbound voices stay silent");
});

test("the same rpm is the same note in every gear, and upshift drops shrink up the box", async () => {
  // LOW_GEAR_RATE (0.60/0.72/0.84 on gears 1-3) put the 15 000 rpm limiter 884
  // cents lower in 1st than in 4th and made the 3->4 drop (-369 c) smaller than
  // 4->5 (-603 c). The shipped voice now pitches by rpm alone.
  const A = await sampleEngine();
  const GEAR_TOP = [0.095, 0.16, 0.25, 0.36, 0.50, 0.66, 0.83, 1.0];   // js/physics/consts.js
  const IDLE = 5000, MAX = 15000;                                       // ditto
  const rate = (rev, gear) => { A.setEngine(rev, 0, false, 0.6, gear, {}); return A.rate(); };
  const drops = [];
  for (let g = 1; g < 8; g++) {
    const rpm = Math.max(IDLE, MAX * GEAR_TOP[g - 1] / GEAR_TOP[g]);   // game.js rpmFor right after the shift
    drops.push(1200 * Math.log2(rate((rpm - IDLE) / (MAX - IDLE), g + 1) / rate(1, g)));
  }
  for (let i = 1; i < drops.length; i++)
    assert.ok(Math.abs(drops[i]) < Math.abs(drops[i - 1]), `upshift drops must shrink: ${drops.map(Math.round).join(" ")}`);
  // The range barely moved: the top-gear limiter is where the shipped voice had
  // it (0.7097), and the idle lies between the old 1st-gear idle (0.1275) and
  // the old 4th-and-up idle (0.2125).
  assert.ok(Math.abs(rate(1, 8) - 0.7097) < 0.001, `top-gear limiter moved to ${rate(1, 8)}`);
  for (const g of [1, 4, 8])
    assert.ok(rate(0, g) > 0.1275 && rate(0, g) < 0.2125, `idle in gear ${g} is ${rate(0, g)}`);
});

test("the shipped detune 0 leaves the sample core at the voice's own cents", async () => {
  const A = await sampleEngine();
  assert.equal(A.tune().detune, 0, "precondition: the shipped voice has detune off");
  assert.equal(A.probe.detuneCents(), 0, "the default voice is 0 cents, not 30 flat");
});

test("mute, the SFX bus and the music level glide instead of stepping", async () => {
  // A `.value =` write is a step mid-waveform: a click on the mute button and a
  // zipper on a dragged slider. Each must cancel what is in flight and aim with
  // setTargetAtTime (tau ~20 ms).
  const { GameAudio: A, release, ctx } = boot();
  const gains = [];
  const mk = ctx.createGain;
  ctx.createGain = () => { const n = mk(); gains.push(n); return n; };
  A.init();
  A.startMusic();
  await release();
  const [master, sfxBus] = gains;   // created first, in that order (engine.js createCtx)
  const glided = (p, v, what) => {
    assert.equal(p.lastMethod, "target", `${what}: a setTargetAtTime, not a direct write`);
    assert.ok(p.cancels > 0, `${what}: the in-flight glide is cancelled first`);
    assert.ok(Math.abs(p.value - v) < 1e-9, `${what}: aimed at ${v}, got ${p.value}`);
  };
  A.setEnabled(false); glided(master.gain, 0, "master mute");
  A.setEnabled(true); glided(master.gain, 0.8, "master unmute");
  A.setSfxVolume(0.4); glided(sfxBus.gain, 0.4, "sfx volume");
  A.setSfxEnabled(false); glided(sfxBus.gain, 0, "sfx off");
  A.setSfxEnabled(true);
  const music = gains.find((g) => g !== master && g !== sfxBus && g.gain.value === 0.5 * 0.52);
  assert.ok(music, "precondition: the music gain exists at its default level");
  A.setMusicVolume(0.25); glided(music.gain, 0.25 * 0.52, "music volume");
});

// A RADIO LINE ON AIR KEEPS THE MUSIC UNDER IT, whatever else moves the music
// level. setEngine re-applies the radio duck every frame, but only while the
// engine runs with SFX on; the settings sheet that carries the music slider and
// the SFX switch also carries the radio TEST buttons, and it is open on the
// title or under the pause card, engine stopped. Three writers ignored the duck:
// the slider (musicVol * MUSIC_FULL), SFX OFF (releaseEngineDuck(..., false))
// and a music gain created mid-line. Each put the music back over the voice for
// the rest of the clip.
async function duckRig() {
  const b = boot(); const gains = []; const mk = b.ctx.createGain;
  b.ctx.createGain = () => { const n = mk(); gains.push(n); return n; };
  b.GameAudio.init(); b.GameAudio.startMusic(); await b.release();
  const music = gains.find((g) => g !== gains[0] && g !== gains[1] && Math.abs(g.gain.value - 0.5 * 0.52) < 1e-9);
  assert.ok(music, "precondition: the music gain exists at its default level");
  return { ...b, gains, music };
}
test("the music slider keeps a radio line's duck (engine stopped: title / pause sheet)", async () => {
  const r = await duckRig(); const A = r.GameAudio;
  A.setRadioDuck(true);
  assert.ok(Math.abs(r.music.gain.value - 0.5 * 0.52 * 0.35) < 1e-9, "precondition: the line ducks the music");
  A.setMusicVolume(0.4);
  assert.ok(Math.abs(r.music.gain.value - 0.4 * 0.52 * 0.35) < 1e-9, `slider mid-line stays ducked, got ${r.music.gain.value}`);
  A.setRadioDuck(false);
  assert.ok(Math.abs(r.music.gain.value - 0.4 * 0.52) < 1e-9, "the line's end lifts it to the new level");
});
test("SFX OFF mid-line releases the engine's duck but keeps the radio's", async () => {
  const r = await duckRig(); const A = r.GameAudio;
  A.startEngine(); A.setRadioDuck(true); A.setEngine(0.5, 0, false, 0.5, 4, {});
  assert.ok(r.music.gain.value < 0.5 * 0.52 * 0.35, "precondition: engine + radio duck stacked");
  A.setSfxEnabled(false);
  assert.ok(Math.abs(r.music.gain.value - 0.5 * 0.52 * 0.35) < 1e-9, `SFX off mid-line stays under the voice, got ${r.music.gain.value}`);
  A.setRadioDuck(false);
  assert.ok(Math.abs(r.music.gain.value - 0.5 * 0.52) < 1e-9, "and comes up when the line ends");
});
test("a music gain created while a line is on air starts ducked", async () => {
  const b = boot(); const gains = []; const mk = b.ctx.createGain;
  b.ctx.createGain = () => { const n = mk(); gains.push(n); return n; };
  const A = b.GameAudio; A.init(); await b.release();
  A.setRadioDuck(true);
  const n0 = gains.length; A.startMusic(); await b.release();
  const g = gains.slice(n0).find((x) => x.gain.value > 0);
  assert.ok(g, "precondition: startMusic built the music gain");
  assert.ok(Math.abs(g.gain.value - 0.5 * 0.52 * 0.35) < 1e-9, `born at the ducked level, got ${g.gain.value}`);
});

// SPOTTER CALLS DUCK THE MUSIC TOO (#988 left this alone). The engineer path
// ducks from radio-voice.js via setRadioDuck; the spotter never goes through
// that module — it keys radioVoice directly — so the duck has to live on the
// clip. Same depth as the engineer (0.35); release when the clip ends; and a
// spotter release must not lift the music under a live engineer line (or the
// reverse), because say() calls setRadioDuck(false) on every card replace even
// while pack.remaining("spotter") is still holding the next line's lead.
const clipBuf = (d) => ({ duration: d, sampleRate: SR, length: d * SR, numberOfChannels: 1, getChannelData: () => new Float32Array(1) });
test("a spotter clip ducks the music while it is on air", async () => {
  const r = await duckRig(); const A = r.GameAudio;
  const full = 0.5 * 0.52;
  const ducked = full * 0.35;
  assert.ok(Math.abs(r.music.gain.value - full) < 1e-9, "precondition: music at the default level");
  const h = A.radioVoice([clipBuf(0.8)], 0, { channel: "spotter" });
  assert.ok(h, "precondition: spotter clip scheduled");
  assert.ok(Math.abs(r.music.gain.value - ducked) < 1e-9, `mid-spotter music stays ducked, got ${r.music.gain.value}`);
  h.stop();
  for (const fn of pendingTimers.splice(0)) fn();
  assert.ok(Math.abs(r.music.gain.value - full) < 1e-9, `spotter end releases the duck, got ${r.music.gain.value}`);
});
test("an engineer duck survives a nested spotter clip ending", async () => {
  const r = await duckRig(); const A = r.GameAudio;
  const full = 0.5 * 0.52;
  const ducked = full * 0.35;
  A.setRadioDuck(true);
  const h = A.radioVoice([clipBuf(0.5)], 0, { channel: "spotter" });
  assert.ok(h);
  assert.ok(Math.abs(r.music.gain.value - ducked) < 1e-9, "both holds keep the music down");
  h.stop();
  for (const fn of pendingTimers.splice(0)) fn();
  assert.ok(Math.abs(r.music.gain.value - ducked) < 1e-9, `spotter end must not lift an engineer duck, got ${r.music.gain.value}`);
  A.setRadioDuck(false);
  assert.ok(Math.abs(r.music.gain.value - full) < 1e-9, "engineer end finally releases");
});
test("a spotter duck survives an engineer setRadioDuck(false) while the clip is still live", async () => {
  const r = await duckRig(); const A = r.GameAudio;
  const full = 0.5 * 0.52;
  const ducked = full * 0.35;
  const h = A.radioVoice([clipBuf(0.6)], 0, { channel: "spotter" });
  assert.ok(h);
  A.setRadioDuck(true);
  A.setRadioDuck(false);   // stopVoice() on every card replace — unpaired with a spotter hold
  assert.ok(Math.abs(r.music.gain.value - ducked) < 1e-9, `engineer false must not cut the spotter duck short, got ${r.music.gain.value}`);
  h.stop();
  for (const fn of pendingTimers.splice(0)) fn();
  assert.ok(Math.abs(r.music.gain.value - full) < 1e-9, "spotter end releases once both holds are clear");
});
test("an engineer radioVoice clip does not own the duck (radio-voice.js does)", async () => {
  const r = await duckRig(); const A = r.GameAudio;
  const full = 0.5 * 0.52;
  const h = A.radioVoice([clipBuf(0.4)], 0, { channel: "radio" });
  assert.ok(h);
  assert.ok(Math.abs(r.music.gain.value - full) < 1e-9, `radio fx must not double-duck from radioVoice, got ${r.music.gain.value}`);
  h.stop();
  for (const fn of pendingTimers.splice(0)) fn();
});

test("the skid layer glides its gain and filter, and still lands an exact 0", async () => {
  const { GameAudio: A, release, ctx } = boot();
  const nodes = [];
  for (const k of ["createGain", "createBiquadFilter"]) {
    const mk = ctx[k];
    ctx[k] = () => { const n = mk(); nodes.push(n); return n; };
  }
  A.init(); await release(); A.startEngine();
  A.setSkid(0.7, false);
  const gain = nodes.find((n) => n.kind === "gain" && n.gain.value > 0 && Math.abs(n.gain.value - A.probe.skidLevel()) < 1e-12);
  assert.ok(gain, "precondition: the skid gain is found");
  assert.equal(gain.gain.lastMethod, "target", "the slide level is a glide, not a stepped .value");
  const filt = nodes.find((n) => n.kind === "biquad" && n.frequency.lastMethod === "target" && n.frequency.value > 700 && n.frequency.value < 1200);
  assert.ok(filt, "the screech filter centre is a glide too");
  A.setSkid(0, false);
  assert.equal(A.probe.skidLevel(), 0, "releasing the slide still aims at an exact 0");
  assert.equal(gain.gain.lastMethod, "target");
});

test("pausing and resuming does not strand nodes that keep rendering", async () => {
  // setPaused() in js/game.js stops the engine on pause and starts it on resume, so a long
  // session runs this cycle many times. engGainIdle and limGain were NULLED but
  // never DISCONNECTED, stranding two GainNodes per cycle — and a Gain still
  // wired into the bus keeps RENDERING (Web Audio contract), so this cost CPU as
  // well as memory. Measured at +2/cycle across EVERY point in engine.js's
  // history, so it predated the rival voices rather than arriving with them.
  const { GameAudio, release, flushTimers, liveNodes, ctx } = boot();
  GameAudio.init();
  await release();
  GameAudio.startEngine();
  assert.equal(GameAudio.debug().usingSamples, true, "precondition: the shipped core");

  const marks = [];
  for (let i = 0; i < 6; i++) {
    GameAudio.stopEngine();
    ctx.currentTime += 1;
    flushTimers();               // stopEngine defers its disconnects
    GameAudio.startEngine();
    marks.push(liveNodes());
  }
  assert.deepEqual(new Set(marks).size, 1,
    `the live node count must not grow across pause/resume: ${marks.join(" -> ")}`);
});

test("the same holds on the oscillator fallback, which builds a bigger graph", async () => {
  const { GameAudio, flushTimers, liveNodes, ctx } = boot();
  GameAudio.init();                       // never release(): the synth path
  GameAudio.startEngine();
  assert.equal(GameAudio.debug().usingSamples, false, "precondition: the fallback");
  const marks = [];
  for (let i = 0; i < 6; i++) {
    GameAudio.stopEngine();
    ctx.currentTime += 1;
    flushTimers();
    GameAudio.startEngine();
    marks.push(liveNodes());
  }
  assert.deepEqual(new Set(marks).size, 1,
    `fallback live node count grew across pause/resume: ${marks.join(" -> ")}`);
});

test("resume does not keep the fading graph rendering under the new one", async () => {
  // setPaused stop+start used to leave the old chain on sfxBus for 450 ms
  // (disconnect was deferred). Two full graphs — player + rivals + optional
  // convolver — is the pause-menu fps dip. startEngine now buries the dying
  // nodes before it builds.
  const { GameAudio, release, flushTimers, liveNodes } = boot();
  GameAudio.init();
  await release();
  GameAudio.startEngine();
  const one = liveNodes();
  GameAudio.stopEngine();
  GameAudio.startEngine();          // no flushTimers — the overlap window
  assert.equal(liveNodes(), one, "resume stacked the fading graph under the new one");
  flushTimers();
  assert.equal(liveNodes(), one, "the deferred disconnect must not drop the live graph");
});

test("a phone gets a cheaper graph: no convolver, half the rival voices", async () => {
  // Every other pool here is mobile-tiered; the 2026-09-04 audio was not, and a
  // ~1.5 s stereo ConvolverNode fed by the engine plus four looping rival voices
  // is the most expensive thing this file asks for. Reported as an iPhone that
  // had been fine that morning crashing — CPU contention, so it left no OOM
  // strike and no context-loss marker.
  const { GameAudio: A, release, counts } = boot({ mobile: true });
  A.init();
  await release();
  A.startEngine();
  assert.equal(A.debug().usingSamples, true, "precondition: the sample core");
  assert.equal(counts.convolver || 0, 0, "a phone built a ConvolverNode");
  assert.equal(A.rivalState().length, 2, "a phone built more than two rival voices");
  assert.equal(A.venue().level, 0, "venue() must report OFF rather than lie about a reverb that is not there");

  // ...and the desktop budget is untouched.
  const D = await sampleEngine();
  assert.equal(D.rivalState().length, 4, "desktop lost a rival voice");
  assert.ok(D.venue().level >= 0, "desktop still has a venue send");
});

test("GRAPHICS HIGH on a phone still gets the cheap audio graph", async () => {
  // mobileTier is IS_MOBILE && !gfxHigh. HIGH used to undo the phone cut.
  const { GameAudio: A, release, counts } = boot({ mobile: "high" });
  A.init();
  await release();
  A.startEngine();
  assert.equal(counts.convolver || 0, 0, "gfx-high phone built a ConvolverNode");
  assert.equal(A.rivalState().length, 2, "gfx-high phone built desktop rival voices");
});

test("two rival voices still give a LEFT and a RIGHT", async () => {
  // Halving the pool must not cost the thing the pool is FOR: a car alongside
  // has to land on the correct side, or the cue is worse than absent.
  const { GameAudio: A, release } = boot({ mobile: true });
  A.init(); await release(); A.startEngine();
  A.setRivals([
    { lat: -4, arc: 1, rev: 0.7, approach: 0 },   // hard left
    { lat: 4, arc: 1, rev: 0.7, approach: 0 },    // hard right
  ]);
  const [l, r] = A.rivalState();
  assert.ok(l.pan < -0.3, `left-hand car panned ${l.pan}`);
  assert.ok(r.pan > 0.3, `right-hand car panned ${r.pan}`);
  assert.ok(l.gain > 0 && r.gain > 0, "both alongside cars must be audible");
});

test("on two voices a car bound to slot 3 takes the free voice, not silence", async () => {
  // RivalAudio binds A-D to slots 0-3. A drops out of the nearest four; the
  // nearest two are B (slot 1) and C (slot 3). B takes voice 1; C's slot is out
  // of range on a phone and its rank fallback (1) is B's — it used to be
  // dropped while voice 0 sat idle.
  const { GameAudio: A, release } = boot({ mobile: true });
  A.init(); await release(); A.startEngine();
  A.setRivals([
    { lat: 4, arc: 2, rev: 0.7, approach: 0, slot: 1 },    // B, on your right
    { lat: -4, arc: 3, rev: 0.7, approach: 0, slot: 3 },   // C, on your left
  ]);
  const [v0, v1] = A.rivalState();
  assert.ok(v1.gain > 0 && v1.pan > 0.3, `B keeps its bound voice 1 (gain ${v1.gain}, pan ${v1.pan})`);
  assert.ok(v0.gain > 0, "C must be audible on the free voice 0, not muted");
  assert.ok(v0.pan < -0.3, `C on voice 0 is still on your left (pan ${v0.pan})`);
});

test("IDLE and REV RANGE reach a low idle AND a high redline at once", async () => {
  // The complaint that started the redesign: PITCH scaled both ends of the
  // curve, so a low, grumbling idle could only be bought by dragging the whole
  // curve down, and REV RANGE could not put the redline back. Measured on the
  // old table: PITCH 0.6 + REV RANGE 2.5 gave a redline rate of 0.83 against
  // the stock 0.70 — a fifth of an octave for a knob that read 2.5x. The four
  // knobs are independent now, and this pins that a low end and a high end
  // are reachable TOGETHER, not one at the other's expense.
  const A = await neutralEngine();
  const r = A.tuneRange();
  const at = (rev) => { A.setEngine(rev, 0, false, 0.6, 6, {}); return A.rate(); };
  A.setTune(TUNE_IDENTITY);   // a KNOB is measured from neutral, not from the shipped voice
  const stockIdle = at(0), stockTop = at(1);
  // Idle an octave under stock, redline an octave over it, in the same tune.
  A.setTune({ idle: 0.5, revRange: 3.0 });
  assert.ok(at(0) <= stockIdle * 0.5 + 1e-9, `idle ${at(0)} is not an octave under stock ${stockIdle}`);
  assert.ok(at(1) >= stockTop * 2, `redline ${at(1)} is not an octave over stock ${stockTop}`);
  // IDLE moves only the idle end: the span (top - idle) is REV RANGE's alone.
  A.setTune(TUNE_IDENTITY);   // a KNOB is measured from neutral, not from the shipped voice
  const span = at(1) - at(0);
  A.setTune({ idle: r.idle[1] });
  assert.ok(Math.abs((at(1) - at(0)) - span) < 1e-9, "IDLE changed the span, which is REV RANGE's job");
  A.setTune(TUNE_IDENTITY);   // a KNOB is measured from neutral, not from the shipped voice
  A.setTune({ revRange: 2 });
  assert.ok(Math.abs(at(0) - stockIdle) < 1e-9, "REV RANGE moved the idle end, which is IDLE's job");
  // And PITCH is a transpose: it scales both ends by the same factor.
  A.setTune(TUNE_IDENTITY);   // a KNOB is measured from neutral, not from the shipped voice
  A.setTune({ pitch: 1.5 });
  assert.ok(Math.abs(at(0) / stockIdle - 1.5) < 1e-9 && Math.abs(at(1) / stockTop - 1.5) < 1e-9,
    "PITCH must scale idle and redline alike");
  // The corners: the widest spread the panel can reach, and it must still be
  // a usable playbackRate at both ends.
  A.setTune({ idle: r.idle[0], pitch: r.pitch[0], revRange: r.revRange[0] });
  const lo = at(0);
  A.setTune({ idle: r.idle[1], pitch: r.pitch[1], revRange: r.revRange[1] });
  const hi = at(1);
  assert.ok(lo > 0.05 && hi < 5, `corner rates ${lo}..${hi} left the range a BufferSource plays cleanly`);
  assert.ok(hi / lo > 30, `the tuner's reach is ${(hi / lo).toFixed(1)}:1 — the redesign promised an order beyond stock`);
});

test("CURVE bends the path between idle and redline without moving either end", async () => {
  const A = await sampleEngine();
  const at = (rev) => { A.setEngine(rev, 0, false, 0.6, 6, {}); return A.rate(); };
  A.setTune(TUNE_IDENTITY);   // a KNOB is measured from neutral, not from the shipped voice
  const idle = at(0), top = at(1), midLinear = at(0.5);
  for (const c of [A.tuneRange().curve[0], 0.7, 1.4, A.tuneRange().curve[1]]) {
    A.setTune({ curve: c });
    assert.ok(Math.abs(at(0) - idle) < 1e-9 && Math.abs(at(1) - top) < 1e-9, `CURVE ${c} moved an end`);
    const mid = at(0.5);
    if (c > 1) assert.ok(mid < midLinear, `CURVE ${c} > 1 should hang low through the mid-range (${mid} vs ${midLinear})`);
    else assert.ok(mid > midLinear, `CURVE ${c} < 1 should rise early (${mid} vs ${midLinear})`);
  }
});

test("GRAVEL is roughness at idle that is gone by redline, and never inverts the engine", async () => {
  const A = await sampleEngine();
  const frame = (rev) => A.setEngine(rev, 0, false, 0.5, 5, {});
  A.setTune(TUNE_IDENTITY);   // a KNOB is measured from neutral, not from the shipped voice
  frame(0);
  const idle = A.probe.gravelDepth();
  assert.ok(idle > 0, "the shipped tune must carry some roughness at idle");
  assert.ok(A.probe.gravelHz() >= 18 && A.probe.gravelHz() <= 140, `crank rate ${A.probe.gravelHz()} Hz is outside the roughness band`);
  const lowHz = A.probe.gravelHz();
  frame(0.5);
  assert.ok(A.probe.gravelDepth() < idle * 0.5, "half revs should carry well under half the roughness");
  assert.ok(A.probe.gravelHz() > lowHz, "the crank rate must rise with the engine");
  frame(1);
  assert.ok(A.probe.gravelDepth() < 1e-6, `redline should be smooth, got ${A.probe.gravelDepth()}`);
  // The trim scales it, zero is silent, and the switch is the hard off.
  frame(0);
  A.setTune({ gravel: 3 });
  frame(0);
  assert.ok(A.probe.gravelDepth() > idle, "the GRAVEL trim must deepen it");
  // ...but a swing deeper than the engine's own level would take the gain
  // through zero, which is a phase flip rather than more grit.
  assert.ok(A.probe.gravelDepth() <= A.probe.engineLevel() + 1e-9,
    `depth ${A.probe.gravelDepth()} exceeds the engine level ${A.probe.engineLevel()} — the modulation inverts`);
  A.setTune({ gravel: 0 });
  frame(0);
  assert.equal(A.probe.gravelDepth(), 0, "zero must be smooth, not merely smoother");
  A.setTune({ gravel: 1 });
  A.setLayer("gravel", false);
  frame(0);
  assert.equal(A.probe.gravelDepth(), 0, "switched off is silent whatever the trim says");
  A.setLayer("gravel", true);
  frame(0);
  assert.ok(A.probe.gravelDepth() > 0, "and back on restores it");
});

test("BRAKES roar under deceleration at speed and are silent on the throttle", async () => {
  const A = await sampleEngine();
  const frame = (ax, s) => A.setEngine(0.6, 0, false, s, 5, { ax });
  A.setTune(TUNE_IDENTITY);   // a KNOB is measured from neutral, not from the shipped voice
  frame(0, 0.8);
  assert.equal(A.probe.brakeLevel(), 0, "coasting is silent");
  frame(10, 0.8);
  assert.equal(A.probe.brakeLevel(), 0, "and so is accelerating");
  frame(-12, 0.8);
  const fast = A.probe.brakeLevel();
  assert.ok(fast > 0, "a hard stop from speed must be audible");
  frame(-12, 0.15);
  assert.ok(A.probe.brakeLevel() < fast, "the same stop from a crawl is quieter");
  frame(-20, 0.8);
  assert.ok(A.probe.brakeLevel() > fast, "and a harder pedal is louder");
  A.setTune({ brakes: 3 });
  frame(-30, 0.8);
  assert.ok(A.probe.brakeLevel() > fast * 2, "the BRAKES trim must scale it");
  A.setTune({ brakes: 0 });
  frame(-30, 0.8);
  assert.equal(A.probe.brakeLevel(), 0, "zero is silent");
  A.setTune({ brakes: 1 });
  A.setLayer("brakes", false);
  frame(-30, 0.8);
  assert.equal(A.probe.brakeLevel(), 0, "the switch is the hard off");
  A.setLayer("brakes", true);
  frame(-30, 0.8);
  assert.ok(A.probe.brakeLevel() > 0, "and back on restores it");
});

test("brakeFrac spans the model's own brake: a full pedal (-21.7 m/s²) is a full brake layer, a lift is none (4-F1)", async () => {
  const A = await sampleEngine();
  A.setTune(TUNE_IDENTITY);
  const lvl = (ph) => { A.setEngine(0.6, 0, false, 0.8, 5, ph); return A.probe.brakeLevel(); };
  const full = lvl({ ax: -21.7, brake: 1 });
  const top = lvl({ ax: -22, brake: 1 });
  // brk = brakeFrac x min(1, 0.25 + s) = brakeFrac at s 0.8; the level is brk x (0.020 + 0.050 s).
  assert.ok(full >= 0.95 * top && top > 0, `full pedal ${full} must be ~the whole layer (${top}); /60 left it at 36 %`);
  assert.ok(Math.abs(top - (0.020 + 0.050 * 0.8)) < 1e-9, "brakeFrac 1 at the model's BRAKE: " + top);
  assert.equal(lvl({ ax: -6, brake: 0 }), 0, "a lift (drag decel, pedal up) is not the discs");
});

test("the wastegate and the engine LOAD read the pull on the standard scale, whatever PACE (4-F2)", async () => {
  // At OVERALL SPEED pace 0.6 a full-throttle pull is 0.6x the standard one in raw m/s² (ACCEL * PACE * ...);
  // game.js passes aStd(ax) as axStd. The raw ax never cleared the 5 m/s² arm at low pace, so it never fired.
  const { GameAudio: A, release, ctxTime } = boot();
  A.init();
  await release();
  A.startEngine();
  const run = (frames, ph) => { for (let i = 0; i < frames; i++) { ctxTime(0.05); A.setEngine(0.8, 0, false, 0.7, 5, ph); } };
  run(20, { ax: 7 * 0.6, axStd: 7 });
  run(2, { ax: -3, axStd: -3 / 0.6 });
  assert.equal(A.probe.wastegateState().fired, 1, "a second of full pull at pace 0.6 dumps on the lift");
  const lvl = (ph) => { A.setEngine(0.8, 0, false, 0.7, 5, ph); return A.probe.engineLevel(); };
  const std = lvl({ ax: 6, axStd: 6 });
  const slow = lvl({ ax: 6 * 0.6, axStd: 6 });
  assert.ok(Math.abs(slow - std) < 1e-9, `the same pull is the same load at pace 0.6 (${slow}) and 1 (${std})`);
  assert.ok(lvl({ ax: 0, axStd: 0 }) < std, "and pulling still reads fuller than coasting");
});

test("a frozen ctx clock keeps the wastegate pullT flat (F-E6)", async () => {
  const { GameAudio: A, release, ctxTime, ctx } = boot();
  A.init();
  await release();
  A.startEngine();
  ctxTime(0.05); A.setEngine(0.8, 0, false, 0.7, 5, { ax: 10 });
  const before = A.probe.wastegateState().pullT, seen = [];
  for (const state of ["suspended", "running"]) {   // currentTime never moves: calls are not seconds under load
    ctx.state = state;
    for (let i = 0; i < 200; i++) A.setEngine(0.8, 0, false, 0.7, 5, { ax: 10 });
    seen.push(A.probe.wastegateState().pullT);
  }
  assert.deepEqual(seen, [before, before]);
});

test("an advancing ctx clock banks the wastegate pullT in seconds (#10500)", async () => {
  const { GameAudio: A, release, ctxTime, ctx } = boot();
  A.init();
  await release();
  A.startEngine();
  ctx.state = "running";
  ctxTime(0.05); A.setEngine(0.8, 0, false, 0.7, 5, { ax: 10 });
  const before = A.probe.wastegateState().pullT;
  for (let i = 0; i < 20; i++) { ctxTime(0.05); A.setEngine(0.8, 0, false, 0.7, 5, { ax: 10 }); }
  const banked = A.probe.wastegateState().pullT - before;
  assert.ok(Math.abs(banked - 1) < 0.01, `20 frames of 50 ms bank 1 s of pull, got ${banked}`);
});

test("the wastegate dumps once per lift, and only after a real pull", async () => {
  const { GameAudio: A, release, ctxTime } = boot();
  A.init();
  await release();
  A.startEngine();
  const run = (frames, ax, rev = 0.8) => {
    for (let i = 0; i < frames; i++) { ctxTime(0.05); A.setEngine(rev, 0, false, 0.7, 5, { ax }); }
  };
  const fired = () => A.probe.wastegateState().fired;
  run(4, 0);
  assert.equal(fired(), 0, "nothing on a cold start");
  run(20, 10);                     // a second under load
  assert.equal(fired(), 0, "no dump while still pulling");
  run(2, -3);                      // the lift
  assert.equal(fired(), 1, "one dump on the lift");
  run(40, -3);
  assert.equal(fired(), 1, "and only one — staying off the throttle must not repeat it");
  run(4, 10);                      // a blip too short to build boost
  run(4, -3);
  assert.equal(fired(), 1, "a quarter-second stab of throttle is not a pull");
  run(20, 10, 0.3);                // a long pull at idle revs
  run(4, -3, 0.3);
  assert.equal(fired(), 1, "pulling at low revs builds no boost to dump");
  // It is the turbo's sound: the TURBO switch owns it.
  A.setLayer("whine", false);
  run(20, 10); run(4, -3);
  assert.equal(fired(), 1, "switched off with the turbo");
  A.setLayer("whine", true);
  run(20, 10); run(4, -3);
  assert.equal(fired(), 2, "and back with it");
});

test("HARVEST level and mute control both braking sounds while ERS stays enabled", async () => {
  const A = await sampleEngine({ realErs: true });
  const brake = () => {
    A.setEngine(0.7, 0, false, 0.8, 5, { brake: 1, ax: -22, energy: 0.5 });
    return [A.probe.harvestLevel(), A.probe.ersAudio().harvest];
  };
  const stock = brake();
  assert.ok(stock.every(g => g > 0));
  A.setTune({ harvest: 0.5 });
  assert.equal(brake()[1], stock[1] / 2);
  A.setTune({ harvest: 0 });
  assert.deepEqual(brake(), [0, 0]);
  A.setTune({ harvest: 1 });
  A.setLayer("harvest", false);
  assert.deepEqual(brake(), [0, 0]);
  A.setEngine(0.7, 1, false, 0.8, 5, { deploy: 1, energy: 0.5 });
  assert.ok(A.probe.ersLevel() > 0, "deployment is independent of the harvest switch");
});

test("the SHIFT trim scales the gear-change crack", async () => {
  const A = await sampleEngine();
  A.setTune(TUNE_IDENTITY);   // a KNOB is measured from neutral, not from the shipped voice
  A.shift(true);
  const stock = A.probe.shiftState().peak;
  assert.ok(stock > 0 && A.probe.shiftState().fired === 1, "a shift fires one crack at the stock level");
  A.setTune({ shift: 2.5 });
  A.shift(true);
  assert.ok(Math.abs(A.probe.shiftState().peak - stock * 2.5) < 1e-9, "the trim is a multiplier on the crack");
  A.setTune({ shift: 0 });
  const nodes = live.size;
  A.shift(false);
  assert.equal(live.size, nodes, "silent shift creates no gearbox nodes");
  assert.equal(A.probe.shiftState().peak, 0, "zero is a silent gearbox");
  // The rev-cut is the ENGINE's behaviour and must survive a silent gearbox:
  // the next frame still dips.
  A.setEngine(0.7, 0, false, 0.6, 5, {});
  const ducked = A.probe.engineLevel();
  A.setTune({ shift: 1 });
  for (let i = 0; i < 40; i++) A.setEngine(0.7, 0, false, 0.6, 5, {});
  assert.ok(ducked <= A.probe.engineLevel() + 1e-9, "the shift duck stays with the engine, not the trim");
});

/* THE BRAKE CUE (GameAudio.brakeCue, driven by DrivingLine.cue).
 * A blip train has no persistent node, so brakeCueState() is the only surface
 * that can say the layer did anything — and the three things worth pinning are
 * exactly the three a listening test could not: that silence is silent, that
 * the RATE tightens with urgency, and that a stood-down cue does not bank a
 * backlog it then machine-guns out (the overrun crackle above shipped that bug
 * once, which is why its own clock is reset the same way).
 *
 * The rate is the assertion and the pitch is not, deliberately:
 * docs/research/DRIVING-CONTROLS-RESEARCH.md quotes Forza's Blind Driving
 * Assists on this ("the playback of these cues will vary in SPEED to indicate
 * the rate of deceleration required") and warns that a pitch ramp conflates
 * "a corner is coming" with "how much car you need". A test that pinned pitch
 * would be pinning the mistake. */
test("the braking cue is silent on the pace, tightens with urgency, and banks no backlog", async () => {
  // The SHIPPED path, and one clock: sfxOk() gates the whole layer on
  // isEnabled, which only init()+release()+startEngine() sets, so a bare
  // init() would have measured a permanently muted cue and called it silence.
  const { GameAudio, release, ctxTime } = boot();
  GameAudio.init();
  await release();
  GameAudio.startEngine();
  const fired = () => GameAudio.probe.brakeCueState().fired;

  // Silence is silent, however long it is left running.
  const before = fired();
  for (let i = 0; i < 200; i++) { GameAudio.brakeCue(0); ctxTime(0.016); }
  assert.equal(fired(), before, "u=0 emits nothing at all");
  assert.equal(GameAudio.probe.brakeCueState().urgency, 0);

  // A LOW urgency beeps; a HIGH urgency beeps more often over the same window.
  const count = (u, seconds) => {
    const t0 = fired();
    for (let i = 0; i < Math.round(seconds / 0.016); i++) { GameAudio.brakeCue(u); ctxTime(0.016); }
    return fired() - t0;
  };
  const slow = count(0.1, 4), fast = count(1, 4);
  assert.ok(slow > 0, `a light cue still beeps (${slow} in 4 s)`);
  assert.ok(fast > slow * 2, `full urgency is far denser: ${fast} vs ${slow} in 4 s`);
  // The shipped ends of the ramp, so a change to them is a decision: ~0.4 s
  // apart at the foot and ~0.07 s at full red.
  assert.ok(slow >= 8 && slow <= 12, `~10 blips in 4 s at u=0.1, got ${slow}`);
  assert.ok(fast >= 50 && fast <= 60, `~57 blips in 4 s at u=1, got ${fast}`);

  // NO BACKLOG: stand the cue down, let a long time pass, bring it back — the
  // next blip is one gap away, not a burst of everything that was "due".
  GameAudio.brakeCue(0);
  ctxTime(30);
  const t0 = fired();
  GameAudio.brakeCue(1);
  assert.equal(fired() - t0, 1, "exactly one blip on resume, not a banked burst");
});

test("assistPlaybackQuiet is exported and true only in real-race WATCH (#7151 twin 2d)", async () => {
  const off = boot();
  assert.equal(typeof off.GameAudio.assistPlaybackQuiet, "function");
  assert.equal(off.GameAudio.assistPlaybackQuiet(), false);
  const on = boot({ realWatch: true });
  assert.equal(on.GameAudio.assistPlaybackQuiet(), true);
});

test("assist brake cues stay silent during a real-race WATCH", async () => {
  const { GameAudio, release, ctxTime } = boot({ realWatch: true });
  GameAudio.init();
  await release();
  GameAudio.startEngine();
  const fired = () => GameAudio.probe.brakeCueState().fired;
  const before = fired();
  for (let i = 0; i < 120; i++) { GameAudio.brakeCue(1); ctxTime(0.016); }
  assert.equal(fired(), before, "brake cue does not fire while watching a replay");
  const d0 = GameAudio.probe.driveCueState().brakeFired;
  for (let i = 0; i < 80; i++) { GameAudio.driveBrakeTone(1); ctxTime(0.016); }
  assert.equal(GameAudio.probe.driveCueState().brakeFired, d0, "audio driving-cue tone stays off in WATCH");
  const c0 = GameAudio.probe.driveCueState().callFired;
  GameAudio.cornerCall("L");
  assert.equal(GameAudio.probe.driveCueState().callFired, c0, "corner call stays off in WATCH");
});

/* ── TEAM RADIO FX ──────────────────────────────────────────────────────────
 *
 * The one thing this chain must never become is a filter on the voice, because
 * it cannot be one: speechSynthesis has no node in this graph and no browser
 * exposes its output as a stream. What it IS — a click, a band-limited hiss
 * bed and a squelch tail around the card — is ordinary Web Audio, and these
 * are the parts of it that are worth asserting rather than listening to.
 */

/** Fire every pending onended, as a real context does once a source stops. */
function endAll() { for (const n of [...live]) if (n.onended) { const f = n.onended; n.onended = null; f(); } }
const band = () => [...live].filter((n) => n.kind === "biquad")
  .map((n) => `${n.type}@${Math.round(n.frequency.value)}`);

test("a transmission is band-limited to the voice-radio band at both ends", async () => {
  const GameAudio = await sampleEngine();
  assert.equal(GameAudio.radioSting("radio", 1.5), true);
  const f = band();
  // 300 Hz – 3.4 kHz is what analogue and digital voice radio both carry, and
  // why every handheld sounds alike. A chain missing the HIGHPASS is the easy
  // regression: it still hisses, but it hisses like weather, not like a mic.
  assert.ok(f.includes("highpass@300"), "no 300 Hz highpass — the hiss keeps a bottom end no radio has: " + f.join(" "));
  assert.ok(f.includes("lowpass@3400"), "no 3.4 kHz lowpass on the engineer's channel: " + f.join(" "));
});

test("the driving coach is not on a radio, and says so by making no sound", async () => {
  const GameAudio = await sampleEngine();
  endAll();
  const before = live.size;
  assert.equal(GameAudio.radioSting("coach", 1.5), false,
    "a squelch on the coach is a lie about where the line comes from");
  assert.equal(live.size, before, "...and it must not have built a graph either");
  assert.equal(GameAudio.radioSting("nonsense-kind", 1.5), false,
    "an unknown channel is silent by construction — the kind arrives as a string from js/game.js");
});

test("the level clamps, and zero is properly off", async () => {
  const GameAudio = await sampleEngine();
  assert.equal(GameAudio.setRadioFx(99), GameAudio.radioFxMax(), "a hand-edited store must not blow the level out");
  assert.equal(GameAudio.setRadioFx(-1), 0);
  assert.equal(GameAudio.setRadioFx(NaN), 1, "a NaN from localStorage falls back to the shipped level");
  endAll();
  const before = live.size;
  GameAudio.setRadioFx(0);
  assert.equal(GameAudio.radioSting("radio", 1.5), false, "off means off, not quiet");
  assert.equal(live.size, before);
});

test("a preempted transmission leaves nothing rendering", async () => {
  const GameAudio = await sampleEngine();
  endAll();
  const before = live.size;
  // A penalty cutting off the engineer is a case the game produces on its own,
  // so re-entry is the normal path and not an edge one.
  for (let i = 0; i < 12; i++) GameAudio.radioSting("radio", 2);
  GameAudio.radioStingStop();
  // radioStingStop itself must disconnect the bed filter chain — do NOT rely on
  // onended (a closed / suspended context never fires it). On this RUNNING
  // context its own timer cuts the bed after the 50 ms fade (#7252 m4).
  for (const fn of pendingTimers.splice(0)) fn();
  assert.equal(live.size, before,
    "twelve preempts left " + (live.size - before) + " nodes wired into sfxBus — a Gain still connected keeps rendering for ever");
});

/* The engine keeps its own oscillators running (gravel, whine, sub, limiter),
 * so the courtesy tone has to be measured as a DELTA around the sting rather
 * than as the contents of the graph. */
const oscSet = () => new Set([...live].filter((n) => n.kind === "osc"));
function newTones(before) {
  return [...live].filter((n) => n.kind === "osc" && !before.has(n)).map((n) => Math.round(n.frequency.value));
}

test("the engineer's cue is a four-note figure, not a beep", () => {
  /* MEASURING IT BADLY SAID "ONE NOTE". The CC0 recreation of the F1 beep was
   * first FFT'd in its single loudest window, which reported a near-pure
   * 786 Hz — and one window of a melody can only ever see one note of it. A
   * spectrogram across the whole file shows four: 1055, 775, 1184, 991 Hz,
   * about 100 ms each. That is the shape this asserts. */
  const { GameAudio } = boot();
  GameAudio.init();
  GameAudio.startEngine();
  const before = oscSet();
  assert.equal(GameAudio.radioSting("radio", 2), true);
  const hz = newTones(before);
  assert.equal(hz.length, 4, "a beep where a figure should be: " + hz.join(","));
  const want = [1055, 775, 1184, 991];
  for (let i = 0; i < want.length; i++)
    assert.ok(Math.abs(hz[i] - want[i]) <= 22,
      `note ${i + 1} is ${hz[i]} Hz, measured ${want[i]} Hz (FFT bin was 21.5 Hz)`);
  // Down a fourth, up a fifth, down a minor third — the shape, independent of
  // the exact tuning, so a deliberate transpose stays legal and a scramble does not.
  const semis = hz.slice(1).map((v, i) => 12 * Math.log2(v / hz[i]));
  assert.ok(semis[0] < -4 && semis[0] > -7, "first move is down a fourth-ish: " + semis[0].toFixed(1));
  assert.ok(semis[1] > 6 && semis[1] < 9, "then up a fifth-ish: " + semis[1].toFixed(1));
  assert.ok(semis[2] < -2 && semis[2] > -5, "then down a minor third-ish: " + semis[2].toFixed(1));
  // Still inside the band the rest of the frame lives in, and out of the
  // piercing register Quindar's 2525 Hz had put it in.
  for (const f of hz) assert.ok(f > 300 && f < 1500, `${f} Hz is outside the register this figure sits in`);
});

test("the courtesy figure obeys the same gates as the rest of the frame", () => {
  const { GameAudio } = boot();
  GameAudio.init();
  GameAudio.startEngine();
  let before = oscSet();
  assert.equal(GameAudio.radioSting("coach", 1.5), false);
  assert.equal(newTones(before).length, 0, "the coach is not on a radio, so there is nothing to key");
  GameAudio.setRadioFx(0);
  before = oscSet();
  GameAudio.radioSting("radio", 1.5);
  assert.equal(newTones(before).length, 0, "off means off — the figure is part of the frame, not beside it");
  GameAudio.setRadioFx(1);
  // Race control is a different source and gets its own, shorter cue: the
  // broadcast does not put the team-radio sting over race control either, and
  // two channels that open identically are one channel.
  before = oscSet();
  GameAudio.radioSting("control", 1.5);
  const ctl = newTones(before);
  assert.ok(ctl.length >= 1 && ctl.length < 4, "race control is shorter than the engineer's: " + ctl.join(","));
  for (const f of ctl) assert.ok(f > 300 && f < 1500, `${f} Hz is outside the register`);
});

test("the hiss bed outlasts the figure, however short the card", () => {
  // A short card is shorter than four notes. Scheduling the squelch tail off
  // the card's life alone closed the mic while the cue was still playing —
  // the tail is the END of a transmission the figure has only just opened.
  const src = fs.readFileSync(path.join(ROOT, "js/audio/radio-fx.js"), "utf8");
  const fn = src.match(/function radioSting\([\s\S]*?\n    \}/);
  assert.ok(fn, "could not find radioSting in js/audio/radio-fx.js");
  assert.match(fn[0], /const hold = Math\.max\(0\.25, tuneS \+ [\d.]+,/,
    "hold must be floored by the figure's own length, not just the card's");
  // ...and the figure has to be measured, not assumed: radioTune returns it.
  assert.match(fn[0], /const tuneS = [\d.]+ \+ radioTune\(/);
});

// ---- camera mix, downshift flare, car SFX, wheel guns (js/audio/car-sfx.js) ----

test("the camera mix: chase is neutral, TV sits your car back and opens the venue, onboard dries it", async () => {
  const A = await sampleEngine();
  const drive = () => { for (let i = 0; i < 4; i++) A.setEngine(0.7, 0, false, 0.6, 5, {}); return A.probe.engineLevel(); };
  assert.equal(A.setCameraMix("chase"), "chase");
  const chase = drive(), chaseRev = A.venue().level;
  assert.equal(A.setCameraMix("heli"), "tv");
  const tv = drive(), tvRev = A.venue().level;
  assert.ok(tv < chase * 0.7, `TV camera must pull your engine back: ${tv} vs ${chase}`);
  assert.ok(tvRev >= chaseRev, "TV camera opens the reverb, never closes it");
  assert.equal(A.setCameraMix("cockpit"), "onboard");
  assert.ok(drive() > chase, "onboard is closer to the engine than the chase camera");
  assert.equal(A.setCameraMix("no-such-camera"), "chase", "an unknown id is the neutral mix");
  assert.equal(drive(), chase, "back on chase, every level is what it was");
});

test("a downshift flares the note, then it settles; an upshift does not", async () => {
  const A = await sampleEngine();
  for (let i = 0; i < 4; i++) A.setEngine(0.5, 0, false, 0.5, 4, {});
  const base = A.rate();
  A.shift(true);
  A.setEngine(0.5, 0, false, 0.5, 4, {});
  assert.equal(A.carSfx().revFlare, 0, "an upshift is a cut, not a blip");
  A.shift(false);
  A.setEngine(0.5, 0, false, 0.5, 4, {});
  const flared = A.rate();
  assert.ok(flared > base * 1.02 && flared < base * 1.06, `downshift blip overshoots by a few percent: ${flared} vs ${base}`);
});

test("car SFX levels follow the car's own state, never the road's curvature", () => {
  let wallMs = 0;   // one update() per 16 ms frame here; substeps are the next test
  const sb = { Math, Number, Object, GameAudio: {}, performance: { now: () => (wallMs += 16) } };
  const vctx = vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/audio/car-sfx.js"), "utf8").replace(/^const\b/gm, "var"), vctx, { filename: absSrc("js/audio/car-sfx.js") });
  const sent = [], guns = [];
  sb.GameAudio.setCarSfx = (o) => sent.push({ ...o });
  sb.GameAudio.pitGun = (t) => guns.push(t);
  const G = { vTop: () => 100, wxArc: { isWetRoad: () => false, isWetAt: () => false, seedDrizzle: () => {} } };
  const S = vm.runInContext("CarSfx", vctx).create(G);
  const L = (c, v) => ({ ...S.levels(c, v) });

  assert.deepEqual(L({ frontUtil: 0.9, wheelLock: 0 }, 0.5), { scrub: 0, lock: 0, surface: 0, pitLim: 0 }, "below the grip peak it is silent");
  assert.ok(L({ frontUtil: 1.1 }, 0.5).scrub > 0.5, "fronts past the peak scrub");
  assert.equal(L({ frontUtil: 1.1, offroad: true }, 0.5).scrub, 0, "off the road the rumble carries it, not the scrub");
  assert.equal(L({ wheelLock: 1 }, 0.5).lock, 1, "a locked wheel squeals");
  assert.equal(L({ wheelLock: 1 }, 0.01).lock, 0, "...but not at a crawl");
  assert.ok(L({ offroad: true }, 0.9).surface > L({ offroad: true }, 0.2).surface, "the rumble grows with speed");
  assert.equal(L({ pitState: "lane" }, 0.2).pitLim, 1, "rolling down the lane is on the limiter");
  assert.equal(L({ pitState: "box" }, 0).pitLim, 0, "stationary in the box is not");

  // Wheel guns on the stop's edges: loosen into the box, tighten on release.
  const car = { speed: 10, pitState: "none" };
  S.update(car);
  car.pitState = "lane"; S.update(car);
  car.pitState = "box"; S.update(car); S.update(car);
  car.pitState = "out"; S.update(car);
  assert.deepEqual(guns, [false, true], "one loosen, one tighten, nothing per frame");
  assert.equal(sent.length, 5, "levels go out every frame");
  // A new race's car starting mid-state does not fire a phantom gun.
  S.update({ speed: 0, pitState: "box" });
  assert.equal(guns.length, 2, "a fresh car resets the edge");
});

// #5052: game.js calls update() on every physics substep (up to 5 a frame) for the wheel-gun
// edges; setCarSfx's three aimGain + surf filter ran on each. Levels go once per frame now,
// an on/off flip at once, and the edges still fire on the substep they happen.
test("car SFX levels go out once per frame across substeps; flips and pit edges are not delayed (#5052)", () => {
  let wallMs = 1000;
  const sb = { Math, Number, Object, GameAudio: {}, performance: { now: () => wallMs } };
  const vctx = vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/audio/car-sfx.js"), "utf8").replace(/^const\b/gm, "var"), vctx, { filename: absSrc("js/audio/car-sfx.js") });
  const sent = [], guns = [];
  sb.GameAudio.setCarSfx = (o) => sent.push({ ...o });
  sb.GameAudio.pitGun = (t) => guns.push(t);
  const G = { vTop: () => 100, wxArc: { isWetRoad: () => false, isWetAt: () => false, seedDrizzle: () => {} }, raceT: 10 };
  const S = vm.runInContext("CarSfx", vctx).create(G);
  const car = { speed: 50, frontUtil: 1.05, pitState: "none" };
  const frame = (steps, each) => { wallMs += 16; for (let k = 0; k < steps; k++) { if (each) each(k); S.update(car); G.raceT += 1 / 240; } };
  frame(4);
  assert.equal(sent.length, 1, "four substeps of one frame: one level write");
  for (let i = 0; i < 9; i++) frame(4, (k) => { car.frontUtil = 1.05 + 0.001 * k; });
  assert.equal(sent.length, 10, "ten frames: ten writes, not forty");
  frame(4, (k) => { car.frontUtil = k >= 2 ? 0.9 : 1.05; });
  assert.equal(sent.length, 12, "scrub ending mid-frame is sent on that substep");
  assert.equal(sent[11].scrub, 0);
  frame(4, (k) => { if (k === 1) car.pitState = "box"; if (k === 3) car.pitState = "out"; });
  assert.deepEqual(guns, [false, true], "pit edges fire on their own substeps");
});

test("a rewind that jumps the race clock across a pit edge re-seeds wheel guns silently", () => {
  const sb = { Math, Number, Object, GameAudio: {} };
  const vctx = vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/audio/car-sfx.js"), "utf8").replace(/^const\b/gm, "var"), vctx, { filename: absSrc("js/audio/car-sfx.js") });
  const guns = [];
  sb.GameAudio.setCarSfx = () => {};
  sb.GameAudio.pitGun = (t) => guns.push(t);
  const G = { vTop: () => 100, wxArc: { isWetRoad: () => false, isWetAt: () => false, seedDrizzle: () => {} }, raceT: 50 };
  const S = vm.runInContext("CarSfx", vctx).create(G);
  const car = { speed: 10, pitState: "none" };
  S.update(car);
  G.raceT = 51; car.pitState = "lane"; S.update(car);
  G.raceT = 52; car.pitState = "box"; S.update(car);
  assert.deepEqual(guns, [false], "forward into the box loosens once");
  // Coach rewind: race clock steps back while pitState jumps to before the stop.
  G.raceT = 48; car.pitState = "none"; S.update(car);
  G.raceT = 49; car.pitState = "lane"; S.update(car);
  assert.equal(guns.length, 1, "rewind across edges does not replay wheel guns");
  G.raceT = 50; car.pitState = "box"; S.update(car); S.update(car);
  G.raceT = 51; car.pitState = "out"; S.update(car);
  assert.deepEqual(guns, [false, false, true], "forward stop edges below the old clock still fire once each");
  // The instance survives race changes too: a fresh car quietly seeds its
  // current state, then its forward release must not wait out the old race.
  const nextCar = { speed: 0, pitState: "box" };
  G.raceT = 0; S.update(nextCar);
  assert.equal(guns.length, 3, "a new race's initial pit state stays silent");
  G.raceT = 1; nextCar.pitState = "out"; S.update(nextCar);
  assert.deepEqual(guns, [false, false, true, true], "new race pit edges resume immediately");
});

test("after a rewind the clock baseline follows the rewound raceT, so replayed stop edges fire again", () => {
  const sb = { Math, Number, Object, GameAudio: {} };
  const vctx = vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/audio/car-sfx.js"), "utf8").replace(/^const\b/gm, "var"), vctx, { filename: absSrc("js/audio/car-sfx.js") });
  const guns = [];
  sb.GameAudio.setCarSfx = () => {};
  sb.GameAudio.pitGun = (t) => guns.push(t);
  const G = { vTop: () => 100, wxArc: { isWetRoad: () => false, isWetAt: () => false, seedDrizzle: () => {} }, raceT: 50 };
  const S = vm.runInContext("CarSfx", vctx).create(G);
  const car = { speed: 10, pitState: "none" };
  S.update(car);
  G.raceT = 52; car.pitState = "box"; S.update(car);
  assert.deepEqual(guns, [false]);
  G.raceT = 40; car.pitState = "none"; S.update(car);            // rewind 12 s
  G.raceT = 41; car.pitState = "lane"; S.update(car);
  G.raceT = 42; car.pitState = "box"; S.update(car);             // still before the old 52 s high-water mark
  assert.deepEqual(guns, [false, false], "the replayed stop loosens the wheel guns again");
});

test("setCarSfx and pitGun are safe with the engine off, and drive their layers with it on", async () => {
  const { GameAudio } = boot();
  GameAudio.init();
  GameAudio.setCarSfx({ scrub: 1, lock: 1, surface: 1, pitLim: 1 });   // engine off: no throw
  GameAudio.pitGun(false);
  const A = await sampleEngine();
  A.setCarSfx({ scrub: 0.5, lock: 1, surface: 0.3, pitLim: 1, wet: false });
  const got = A.carSfx();
  assert.equal(got.scrub, 0.5); assert.equal(got.lock, 1); assert.equal(got.pitLim, 1);
  A.setCarSfx({ scrub: NaN, lock: -3, surface: 9 });
  assert.equal(A.carSfx().scrub, 0, "NaN clamps to off");
  assert.equal(A.carSfx().surface, 1, "levels clamp to 1");
  const before = A.carSfx().pitGuns;
  A.pitGun(true);
  assert.equal(A.carSfx().pitGuns, before + 1);
});

test("pit wheel guns keep their immediate stagger at fresh and long-running audio clocks", () => {
  for (const clock of [0, 120, 3600.25]) {
    for (const tighten of [false, true]) {
      const { GameAudio, ctx } = boot();
      GameAudio.init();
      ctx.currentTime = clock;
      const before = new Set(live);
      GameAudio.pitGun(tighten);
      const sources = [...live].filter((n) => !before.has(n) && n.kind === "src");
      const rattles = tighten ? 3 : 4;
      assert.equal(sources.length, 4 * rattles, "all four wheel guns fire");
      for (const [wheel, lag] of [0, 0.05, 0.11, 0.08].entries()) {
        const first = sources[wheel * rattles].startAt;
        const jitter = first - clock - lag;
        assert.ok(jitter >= -1e-9 && jitter <= 0.03 + 1e-9,
          `clock=${clock} tighten=${tighten} wheel=${wheel}: starts within its immediate jitter window`);
        for (let k = 0; k < rattles; k++) {
          const src = sources[wheel * rattles + k];
          assert.ok(Math.abs(src.startAt - first - k * 0.045) < 1e-9, "rattle spacing stays 45 ms");
          assert.ok(Math.abs(src.stopAt - src.startAt - 0.13) < 1e-9, "each burst retains its lifetime");
        }
      }
    }
  }
});

test("recorded radio voice: clips play back to back through the radio band; a line's nodes are released, the band is built once per sound", async () => {
  const { GameAudio, release, ctx, liveNodes } = boot();
  GameAudio.init();
  await release();
  const before = liveNodes();
  const clip = (d) => ({ duration: d, sampleRate: SR, length: d * SR, numberOfChannels: 1, getChannelData: () => new Float32Array(1) });
  ctx.currentTime = 10;
  const h = GameAudio.radioVoice([clip(0.5), 0.1, clip(0.3)], 10.2, { channel: "radio", volume: 0.8 });
  assert.ok(h, "scheduled");
  assert.ok(Math.abs(h.end - 11.1) < 1e-9, `ends after both clips and the pause: ${h.end}`);
  assert.equal(GameAudio.radioVoicesLive(), 1);
  h.stop();
  // stop() schedules the teardown; fire it the way the harness fires timers.
  for (const n of [...pendingTimers.splice(0)]) n();
  assert.equal(GameAudio.radioVoicesLive(), 0, "the transmission is released");
  // What stays is the SOUND, not the line: one filter pair, soft-clip and
  // compressor per voice sound, built once and shared by every line after it.
  // The compressor parks off master until the next line (#13715), so three stay wired.
  const chain = liveNodes() - before;
  assert.equal(chain, 3, "only the shared band (highpass, lowpass, shaper) stays wired; the compressor parks off master until the next line");
  const joined = GameAudio.radioVoice([clip(0.5), clip(0.3)], 10, {});
  assert.ok(Math.abs(joined.end - 10.75) < 1e-9, `back-to-back clips overlap by 50 ms: ${joined.end}`);
  joined.stop();
  for (const n of [...pendingTimers.splice(0)]) n();
  assert.equal(liveNodes() - before, chain, "a second line on the same sound reuses the band: nothing new is left");
  const comm = GameAudio.radioVoice([clip(0.4)], 10, { channel: "radio", fx: "announcer" });
  comm.stop();
  for (const n of [...pendingTimers.splice(0)]) n();
  assert.equal(liveNodes() - before, 2 * chain, "the commentator is a different sound (the broadcast band): its own chain, once");
  assert.equal(GameAudio.radioVoice([], 0, {}), null, "nothing to play is not a transmission");
  assert.equal(GameAudio.radioVoice([clip(0.2)], 0, { volume: 0 }), null, "volume 0 is off");
});

test("#6903 row 5: with SOUND EFFECTS off no courtesy sting plays, so no lead-in is budgeted", async () => {
  const { GameAudio: A, release } = boot(); A.init(); await release();
  A.setSfxEnabled(true);
  assert.ok(A.radioLeadS("radio") > 0, "baseline: the sting has a lead with effects on");
  A.setSfxEnabled(false);
  assert.equal(A.radioLeadS("radio"), 0, "effects off: the words must not wait for a figure that never plays");
  assert.equal(A.radioLeadS("announcer"), 0);
});

test("clean and vintage radio presets change the recorded band and cue, but preserve the broadcast", async () => {
  const { GameAudio: A, release } = boot(); A.init(); await release();
  assert.equal(A.radioPreset(), "modern");
  assert.equal(A.setRadioPreset("toString"), "modern");
  const clip = { duration: 0.5 };
  for (const [id, lo, hi, cue] of [["clean", 100, 9000, false], ["vintage", 450, 2800, true]]) {
    A.setRadioPreset(id);
    const h = A.radioVoice([clip], 0, { channel: "radio" });
    assert.ok(h);
    const filters = [...live].filter((n) => n.kind === "biquad").slice(-2);
    assert.deepEqual(filters.map((f) => f.frequency.value), [lo, hi]);
    assert.equal(A.radioLeadS("radio") > 0, cue);
    assert.equal(A.radioSting("radio", 2), cue);
    h.stop();
    for (const fn of pendingTimers.splice(0)) fn();
  }
  const h = A.radioVoice([clip], 0, { fx: "announcer" });
  assert.deepEqual([...live].filter((n) => n.kind === "biquad").slice(-2).map((f) => f.frequency.value), [90, 9000]);
  h.stop(); for (const fn of pendingTimers.splice(0)) fn();
});

test("M8: radio voice chains prune on preset switch and never outgrow the live set", async () => {
  const { GameAudio: A, release, liveNodes } = boot();
  A.init(); await release();
  const clip = { duration: 0.5, sampleRate: SR, length: SR / 2, numberOfChannels: 1, getChannelData: () => new Float32Array(1) };
  const flush = () => { while (pendingTimers.length) pendingTimers.shift()(); };
  const fireEnded = () => {
    for (const n of [...live]) if (n.kind === "src" && n.onended) { const fn = n.onended; n.onended = null; try { fn(); } catch (_) { /* torn */ } }
  };
  const play = (o) => { const h = A.radioVoice([clip], 0, o); if (h) { h.stop(); flush(); } fireEnded(); };
  const all = [
    { channel: "radio" },
    { channel: "spotter", fx: "spotter" },
    { channel: "control", fx: "control" },
    { channel: "coach", fx: "coach" },
    { fx: "announcer" },
  ];
  const base = liveNodes();
  for (const p of ["modern", "clean", "vintage"]) {
    A.setRadioPreset(p);
    for (const o of all) play(o);
    // A preset switch drops the previous radio/spotter pair; the live set is
    // this preset's radio+spotter plus the three broadcast chains.
    assert.equal(A.voiceChainsLive(), 5, `after ${p}: only the live preset's chains`);
    assert.equal(liveNodes() - base, 15, `after ${p}: 5 × 3 chain nodes (each compressor parks off master until the next line)`);
  }
  for (let i = 0; i < 30; i++) {
    A.setRadioPreset(["modern", "clean", "vintage"][i % 3]);
    play({ channel: "radio" });
    play({ channel: "spotter", fx: "spotter" });
  }
  assert.ok(A.voiceChainsLive() <= 9, "VOICE_CHAIN_MAX is a hard ceiling");
  assert.equal(A.voiceChainsLive(), 5, "cycles settle on the current preset only");
  const held = liveNodes();
  play({ channel: "radio" });
  play({ channel: "spotter", fx: "spotter" });
  assert.equal(liveNodes(), held, "a repeat line on the live preset reuses the chain");
});

test("#10648: a radio preset change never disconnects the chain under a line still playing", async () => {
  const { GameAudio: A, release } = boot();
  A.init(); await release();
  const clip = { duration: 0.5, sampleRate: SR, length: SR / 2, numberOfChannels: 1, getChannelData: () => new Float32Array(1) };
  assert.equal(A.radioPreset(), "modern");
  const before = new Set(live);
  const h = A.radioVoice([clip], 0, { channel: "radio" });
  assert.ok(h, "the modern line plays");
  const fresh = [...live].filter((n) => !before.has(n));
  const src = fresh.find((n) => n.kind === "src" && n.buffer === clip);
  // Walk the line: source -> its gain -> hp -> lp -> shaper -> compressor (-> master).
  const chainNodes = [];
  for (let n = src.connections[0].connections[0]; chainNodes.length < 4; n = n.connections[0]) chainNodes.push(n);
  assert.deepEqual(chainNodes.slice(0, 2).map((f) => f.frequency.value), [300, 3400], "the line runs through the modern chain");
  assert.ok(src.onended, "the line's source ends through onended");
  const unplugs = () => chainNodes.map((n) => n.unplugs);
  const zero = unplugs();
  A.setRadioPreset("clean");
  assert.deepEqual(unplugs(), zero, "the switch must not disconnect the modern chain under the live line");
  assert.ok(chainNodes.every((n) => live.has(n)), "the modern chain stays wired while the line plays");
  assert.equal(A.voiceChainsLive(), 0, "the retired chain leaves the Map, so a new line builds the clean chain");
  src.onended();
  assert.ok(chainNodes.every((n) => n.unplugs > 0 && !live.has(n)), "the modern chain is dropped once the line ends");
  // Two lines on one chain: the orphan outlives the first line's end and drops with the last.
  A.setRadioPreset("modern");
  const mark = new Set(live);
  A.radioVoice([clip], 0, { channel: "radio" });
  const first = [...live].find((n) => !mark.has(n) && n.kind === "src" && n.buffer === clip);
  const hp = first.connections[0].connections[0];
  A.radioVoice([clip], 0, { channel: "radio" });
  const second = [...live].find((n) => !mark.has(n) && n.kind === "src" && n.buffer === clip && n !== first);
  assert.equal(second.connections[0].connections[0], hp, "both lines share the modern chain");
  A.setRadioPreset("vintage");
  first.onended();
  assert.equal(hp.unplugs, 0, "one line still plays: the chain stays wired");
  second.onended();
  assert.ok(hp.unplugs > 0 && !live.has(hp), "the last line's end drops the chain");
});

test("the pit limiter only ever CUTS the engine: base down by the depth, never louder, never negative", async () => {
  const A = await sampleEngine();
  const run = () => { for (let i = 0; i < 4; i++) A.setEngine(0.4, 0, false, 0.15, 2, {}); return A.probe.engineLevel(); };
  const free = run();
  A.setCarSfx({ pitLim: 1 });
  const base = run();
  const depth = A.carSfx().pitDepth;
  assert.ok(depth > 0, "the stutter is on");
  assert.ok(base + depth <= free + 1e-9, `the peak of the swing (${base + depth}) never exceeds the free engine (${free})`);
  assert.ok(base - depth >= 0, `the trough (${base - depth}) never inverts`);
  A.setCarSfx({ pitLim: 0 });
  assert.ok(Math.abs(run() - free) < 1e-9, "and it is gone the moment the limiter is");
});

test("pit limiter follows the lane's own predicate (the exit road too); a red flag in the box fires no guns", () => {
  const sb = { Math, Number, Object, GameAudio: {} };
  const vctx = vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/audio/car-sfx.js"), "utf8").replace(/^const\b/gm, "var"), vctx, { filename: absSrc("js/audio/car-sfx.js") });
  const guns = [];
  sb.GameAudio.setCarSfx = () => {};
  sb.GameAudio.pitGun = (t) => guns.push(t);
  const exitRoad = new Set();
  const G = { vTop: () => 100, wxArc: { isWetRoad: () => false, isWetAt: () => false, seedDrizzle: () => {} }, pits: { held: (c) => c.pitState === "lane" || exitRoad.has(c) } };
  const S = vm.runInContext("CarSfx", vctx).create(G);
  const car = { speed: 20, pitState: "out" };
  exitRoad.add(car);
  assert.equal(S.levels(car, 0.2).pitLim, 1, "still limited on the exit road after the stop");
  exitRoad.delete(car);
  assert.equal(S.levels(car, 0.2).pitLim, 0, "released at the exit line");
  const c2 = { speed: 0, pitState: "none" };
  S.update(c2); c2.pitState = "box"; S.update(c2);
  c2.pitState = "none"; S.update(c2);        // redFlagRestart -> pits.clearArm
  assert.deepEqual(guns, [false], "loosened on arrival, but a red flag is not a crew tightening wheels");
});

test("the saved camera's mix is applied at boot, not only on the first camera change", () => {
  const src = fs.readFileSync(path.join(ROOT, "js/camera/mode-switch.js"), "utf8");
  const tail = src.slice(src.lastIndexOf("refreshCamBtn();"));
  assert.match(tail, /GameAudio\.setCameraMix\(activeId\(G\)\)/);
});

// EVERY CAMERA HAS A MIX. setCameraMix falls back to "chase" for an id CAM_KIND
// does not list, so a camera added to CAM_MODES without a CAM_KIND entry is
// silently heard as the chase cam. The TV director ("tv", 2026-09-30) was
// missed when rival/pitwall/drone/helmet were added: it played the full chase
// engine and wind behind spectator shots.
test("every CAM_MODES id has an explicit camera mix kind", () => {
  assert.ok(CAM_MODE_IDS.includes("tv"), "the shipped camera list includes the TV director");
  const eng = fs.readFileSync(path.join(ROOT, "js/audio/engine.js"), "utf8");
  const kindSrc = eng.slice(eng.indexOf("const CAM_KIND"), eng.indexOf("});", eng.indexOf("const CAM_KIND")));
  const listed = new Set([...kindSrc.matchAll(/\b([a-z]+):\s*"(?:onboard|chase|tv)"/g)].map((m) => m[1]));
  assert.deepEqual(CAM_MODE_IDS.filter((id) => !listed.has(id)), [], "camera ids with no CAM_KIND entry fall back to the chase mix");
  const { GameAudio: A } = boot();
  A.init();
  assert.equal(A.setCameraMix("tv"), "tv", "the TV director camera gets the TV (spectator) mix");
});

// STEADY STATE SCHEDULES NOTHING. setEngine re-aimed the core's pitch, the
// lowpass, the level and four more params on every call, and setSkid wrote
// skidGain.gain.value (= setValueAtTime) every physics step — 0 onto 0 on
// every step not sliding. aimGain / aimParam and the skid write guard skip a
// target within a hair of the last one issued: a car holding the same revs,
// speed and slide must cost the audio thread nothing after its first frame,
// and a change must still land.
test("a steady setEngine and a quiet setSkid schedule nothing after the first frame", async () => {
  for (const core of ["samples", "synth"]) {
    const { GameAudio, release, ctx, ctxTime } = boot();
    const made = [];
    for (const k of Object.keys(ctx)) {
      if (!k.startsWith("create") || typeof ctx[k] !== "function") continue;
      const f = ctx[k];
      ctx[k] = (...a) => { const n = f(...a); made.push(n); return n; };
    }
    GameAudio.init();
    if (core === "samples") await release();
    GameAudio.startEngine();
    assert.equal(GameAudio.debug().usingSamples, core === "samples", "precondition: " + core);
    let writes = 0;   // direct .value writes on a gain (setSkid's path)
    for (const n of made) {
      if (!n.gain) continue;
      let v = n.gain.value;
      Object.defineProperty(n.gain, "value", { get: () => v, set: (x) => { writes++; v = x; } });
    }
    const PARAMS = ["gain", "frequency", "detune", "Q", "playbackRate"];
    const sets = () => made.reduce((s, n) => s + PARAMS.reduce((t, k) => t + ((n[k] && n[k].sets) || 0), 0), 0) + writes;
    const ph = { slip: 1, ax: 0, onKerb: false, wet: false, tow: 0, deploy: 0, energy: 1, ersDeploy: 0.5 };
    const frame = (skid) => { ctxTime(1 / 60); GameAudio.setEngine(0.6, 0, false, 0.6, 5, ph); GameAudio.setSkid(skid, false); };
    for (let i = 0; i < 3; i++) frame(0);   // settle: first issues, harvest smoother, idle ramp
    const s0 = sets();
    for (let i = 0; i < 30; i++) frame(0);
    assert.equal(sets(), s0, core + ": 30 identical frames re-scheduled " + (sets() - s0) + " param events");
    frame(0.5);
    assert.ok(sets() > s0, core + ": a slide must still reach the skid gain");
    assert.ok(GameAudio.probe.skidLevel() > 0, core + ": the slide is audible");
    frame(0);
    assert.equal(GameAudio.probe.skidLevel(), 0, core + ": releasing the slide lands an exact 0");
  }
});

test("a sustained skid wobbles on the audio thread, not with a main-thread filter aim every frame", async () => {
  const { GameAudio: A, release, ctx, ctxTime } = boot();
  const biquads = [];
  const mkFilt = ctx.createBiquadFilter;
  ctx.createBiquadFilter = () => { const n = mkFilt(); biquads.push(n); return n; };
  A.init();
  await release();
  A.startEngine();
  const skidFilt = () => biquads.find((n) => Math.abs(n.Q.value - 1.4) < 1e-9);
  const settle = () => {
    for (let i = 0; i < 5; i++) { ctxTime(1 / 60); A.setSkid(0.8, false); }
  };
  settle();
  const filt = skidFilt();
  assert.ok(filt, "precondition: skid bandpass (Q 1.4) exists");
  const before = filt.frequency.sets;
  for (let i = 0; i < 30; i++) { ctxTime(1 / 60); A.setSkid(0.8, false); }
  const added = filt.frequency.sets - before;
  assert.ok(added <= 2,
    `steady slide at 0.8 re-aimed the filter centre ${added} times in 30 frames (want <= 2 after settle)`);
});

test("the reverb send is dry when SPACE is off or the reverb layer is disabled", async () => {
  const { GameAudio: A, release, ctx } = boot();
  let revSendGain = null;
  const mkConv = ctx.createConvolver;
  ctx.createConvolver = () => {
    const c = mkConv();
    const mkGain = ctx.createGain;
    ctx.createGain = () => {
      const g = mkGain();
      if (!revSendGain) revSendGain = g.gain;
      ctx.createGain = mkGain;
      return g;
    };
    return c;
  };
  A.init();
  await release();
  A.startEngine();
  assert.ok(revSendGain, "precondition: revSend gain is captured");
  A.setVenue({ street: true, theme: "street_day" });
  A.setTune({ reverb: 1 });
  A.setLayer("reverb", true);
  assert.ok(revSendGain.value > 0, "precondition: send open when SPACE is on");
  A.setLayer("reverb", false);
  assert.equal(revSendGain.value, 0, "layer off must gate the convolver send, not only the return");
  A.setLayer("reverb", true);
  assert.ok(revSendGain.value > 0, "layer on restores the send");
  A.setTune({ reverb: 0 });
  assert.equal(revSendGain.value, 0, "SPACE trim at zero must gate the send");
  A.setTune({ reverb: 1 });
  assert.ok(revSendGain.value > 0, "non-zero SPACE restores the send");
});

test("on a TV camera the rev limiter's swing scales with the engine: the gain never inverts", async () => {
  const A = await sampleEngine();
  for (const cam of ["chase", "heli", "cockpit"]) {
    A.setCameraMix(cam);
    for (let i = 0; i < 6; i++) A.setEngine(1, 0, false, 0.9, 5, {});
    const base = A.probe.engineLevel(), swing = A.debug().limSwing;
    assert.ok(swing != null, "limSwing is reported");
    assert.ok(base - swing >= -1e-9, `${cam}: trough ${base - swing} (base ${base}, swing ${swing})`);
  }
});

test("the off-road rumble's filter is not rescheduled every frame for a steady surface", async () => {
  const A = await sampleEngine();
  const before = A.debug().surfSched;
  for (let i = 0; i < 120; i++) A.setCarSfx({ surface: 0.5 });
  assert.ok(A.debug().surfSched - before <= 1, `rescheduled ${A.debug().surfSched - before} times`);
});

test("cutting a transmission short cuts its courtesy figure and squelch tail too, not just the hiss", async () => {
  const { GameAudio, ctx } = boot();
  GameAudio.init();
  const before = new Set(live);
  assert.equal(GameAudio.radioSting("radio", 3), true);
  const mine = [...live].filter((n) => !before.has(n) && (n.kind === "src" || n.kind === "osc"));
  ctx.currentTime = 1.0;                      // paused, quit or preempted 1 s in
  GameAudio.radioStingStop();
  const late = mine.filter((n) => !n.loop && n.startAt != null && n.startAt > 1.0 && !(n.stopAt <= 1.0 + 1e-9));
  assert.deepEqual(late.map((n) => [n.kind, n.startAt]), [], "scheduled after the cut, still due to play");
});

test("audio-test.cjs --help exits 0 and does not treat --help as a baseURL", () => {
  // Pre-fix: argv[2] defaulted to localhost:8099 and `--help` was passed to
  // page.goto as a URL ("Cannot navigate to invalid URL").
  const r = spawnSync(process.execPath, ["tools/check/audio-test.cjs", "--help"], {
    cwd: ROOT, encoding: "utf8", timeout: 10000,
  });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /audio-test/);
  assert.match(r.stdout, /static server|baseURL/i);
});


// Run the real CLI control flow without browser/audio delays; replace only its
// dynamic harness dependency, and provide Playwright's page boundary via require.
async function runAudioProbe(pageErrorBrowser = 0) {
  const events = [], messages = [], exits = [];
  let launches = 0;
  const chromium = { async launch() {
    const id = ++launches;
    let pageError;
    return {
      async close() { events.push("browser-close-" + id); },
      async newPage() { return {
        on(name, fn) { if (name === "pageerror") pageError = fn; },
        async goto() { if (id === pageErrorBrowser) pageError(new Error("fixture page failure")); },
        async waitForFunction() {}, async waitForTimeout() {}, async click() {},
        async evaluate(fn, values) {
          if (!Array.isArray(values)) return;
          if (typeof values[0] === "string") {
            return Object.fromEntries(values.map((voice) => {
              const trim = voice === "Ferrari" ? 1.03 : voice === "Audi" ? 0.98 : 1;
              return [voice, { rates: [0.2, 0.5, 0.8].map((rev) => (1 + rev) * trim), cen: 300, dbg: voice }];
            }));
          }
          const rate = {}, cen = {};
          for (let gear = 1; gear <= 8; gear++) {
            // Healthy = pitch by rev alone, the same in every gear (engine.js
            // RATE_IDLE / RATE_SPAN; there is no low-gear multiplier any more).
            rate[gear] = values.map((rev) => 1 + rev);
            cen[gear] = values.map((rev) => 200 + rev * 100);
          }
          return { rate, cen, boostOff: 1, boostOn: 1.04,
            coast: { rate: 1, cen: 200 }, pull: { rate: 1, cen: 300 } };
        },
      }; },
    };
  } };
  const cliProcess = { argv: ["node", "audio-test.cjs"], exit: (code) => exits.push(code) };
  const harness = {
    async startStaticServer() { events.push("server-open"); return { url: "http://fixture.invalid/" }; },
    pickChromium: () => null,
    launchBrowser: (browserType, options) => browserType.launch(options),
    async shutdown() { events.push("server-close"); },
  };
  const source = fs.readFileSync(path.join(ROOT, "tools/check/audio-test.cjs"), "utf8");
  const dependency = 'await import("../lib/harness.mjs")';
  assert.equal(source.split(dependency).length, 2, "replace exactly the harness dependency");
  await vm.runInNewContext(source.replace(dependency, "await __harness"), {
    __dirname: path.join(ROOT, "tools/check"), __harness: harness, process: cliProcess,
    console: { log: (...args) => messages.push(args.join(" ")) },
    require(name) {
      if (name === "playwright") return { chromium };
      if (name === "node:path") return path;
      throw new Error("Unexpected CLI dependency: " + name);
    },
  }, { filename: absSrc("tools/check/audio-test.cjs") });
  return { status: exits.at(-1) ?? cliProcess.exitCode ?? 0, events, messages, launches };
}

test("audio probe exits with failure on page errors in either browser after closing owned resources", async () => {
  for (const browser of [1, 2]) {
    const result = await runAudioProbe(browser);
    assert.equal(result.status, 1, "page errors from browser " + browser + " must fail the CLI");
    assert.ok(result.messages.some((line) => line.includes("pageerrors") && line.includes("fixture page failure")));
    assert.equal(result.launches, browser, "the failing phase stops the probe");
    assert.deepEqual(result.events, ["server-open", ...Array.from({ length: browser }, (_, i) => "browser-close-" + (i + 1)), "server-close"]);
  }
});

test("a healthy audio probe completes both metric sweeps and exits successfully after cleanup", async () => {
  const result = await runAudioProbe();
  assert.equal(result.status, 0);
  assert.equal(result.launches, 2);
  assert.ok(result.messages.some((line) => line.startsWith("PASS: all voices monotonic")));
  assert.deepEqual(result.events, ["server-open", "browser-close-1", "browser-close-2", "server-close"]);
});

// --- Skip-shift / lights-out rate discontinuities (Suzuka lap audit 2026-10) ---

test("sample BufferSource is seeded below 1.0 and the first setEngine snaps", async () => {
  const { GameAudio: A, release } = boot();
  A.init(); await release();
  A.setVoice("Mercedes");
  A.startEngine();
  const src = idleSampleSrc();
  assert.ok(src, "sample idle source exists");
  assert.ok(src.playbackRate.value < 0.5, "seeded below the Web Audio default of 1.0, got " + src.playbackRate.value);
  assert.ok(src.playbackRate.value > 0.05, "seeded at a usable idle rate");
  // Lights-out shape from the audit: gear 5, ~12500 rpm → high revFrac.
  A.setEngine(0.8, 0, false, 0.7, 5, {});
  assert.equal(src.playbackRate.lastMethod, "value", "first frame must snap, not setTargetAtTime from 1.0");
  assert.ok(src.playbackRate.cancels >= 1, "snap cancels any prior ramp");
  const r = A.rate();
  assert.ok(r < 0.95, "must not briefly report a near-1.0 spike, got " + r);
  assert.ok(r > 0.3, "live rate after lights-out shape, got " + r);
});

test("a 1→3 skip-shift snaps playbackRate on the shift frame", async () => {
  const A = await sampleEngine();
  A.setVoice("Mercedes");
  // Near-idle in 1st — matches the measured 0.1275 stock idle end in gear 1.
  A.setEngine(0.0, 0, false, 0.16, 1, {});
  const idleRate = A.rate();
  assert.ok(idleRate > 0.10 && idleRate < 0.20, "precondition idle gear-1 rate, got " + idleRate);
  const src = idleSampleSrc();
  const snapsBefore = src.playbackRate.snaps;
  // Skip 1→3 at high rev (~13400 rpm / ~16 m/s in the audit).
  A.setEngine(0.87, 0, false, 0.35, 3, {});
  assert.ok(src.playbackRate.snaps > snapsBefore, "skip-shift must use setValueAtTime");
  assert.equal(src.playbackRate.lastMethod, "value");
  const r = A.rate();
  assert.ok(r > 0.40 && r < 0.70, "skip-shift target on the shift frame, got " + r);
  assert.ok(Math.abs(r - idleRate) >= 0.08, "discontinuity large enough that smoothing would lag");
});

test("a steady same-gear rev climb still aims playbackRate", async () => {
  const A = await sampleEngine();
  A.setEngine(0.40, 0, false, 0.50, 4, {});
  const src = idleSampleSrc();
  const snapsBefore = src.playbackRate.snaps;
  A.setEngine(0.42, 0, false, 0.51, 4, {});
  assert.equal(src.playbackRate.snaps, snapsBefore, "smooth climb must not snap");
  assert.equal(src.playbackRate.lastMethod, "target");
});

test("synth→sample upgrade seeds playbackRate from lastRate, not 1.0", async () => {
  const { GameAudio: A, release } = boot();
  A.init();
  A.setVoice("Mercedes");
  A.startEngine();
  assert.equal(A.debug().usingSamples, false);
  A.setEngine(0.75, 0, false, 0.65, 5, {});
  assert.equal(A.debug().usingSamples, false);
  await release();
  assert.equal(A.debug().samplesReady, true);
  A.setEngine(0.75, 0, false, 0.65, 5, {});
  assert.equal(A.debug().usingSamples, true, "upgrade restarts onto the sample voice");
  const src = idleSampleSrc();
  assert.ok(src);
  assert.ok(src.playbackRate.value < 0.95, "upgraded source must not start at the 1.0 default, got " + src.playbackRate.value);
  assert.ok(A.rate() > 0.3 && A.rate() < 0.95, "live rate after upgrade, got " + A.rate());
  assert.ok(A.probe.engineLevel() > 0, "mid-race upgrade keeps the voice open instead of fading from silence");
});

// THE GRID IDLES. startRaceBody calls startEngine with engGain at 0, and only
// setEngine opens it. update() returned out of its countdown branch before the
// race block that calls setEngine, so the player's car was silent through all
// five lamps and the note slammed in at LIGHTS OUT (measured: engineLevel 0 at
// every lamp, then 0 -> 0.16 in one 50 ms probe at green). The countdown must
// drive the engine at idle, stationary (speed 0, so wind and whine stay gated).
test("the countdown drives the player's engine at idle, not silence until lights-out", () => {
  const src = fs.readFileSync(path.join(ROOT, "js/game.js"), "utf8");
  const upd = src.slice(src.indexOf("function update(dt)"));
  const count = upd.slice(upd.indexOf('if (state === "count") {'), upd.indexOf('if (state !== "race") return;'));
  assert.ok(count.length > 0, "precondition: found update()'s countdown branch");
  assert.match(count, /_gridIdleOpts\.soundOn\s*=\s*soundOn;[\s\S]*?GameAudio\.setGridIdle\(player,\s*_gridIdleOpts\);\s*return;/,
    "the countdown branch fills the pooled _gridIdleOpts bag then setGridIdle (no per-frame {})");
  assert.doesNotMatch(count, /GameAudio\.setEngine\(/, "the idle pack lives in GameAudio.setGridIdle, not inline in game.js");
  const { GameAudio: A } = boot();
  A.init();
  A.startEngine();
  assert.equal(A.probe.engineLevel(), 0, "precondition: startEngine alone leaves the engine silent");
  const car = { rpm: 5000, gear: 1, energy: 1, ersDeploy: 0.5 };
  A.setGridIdle(null, { soundOn: true, step: true });
  assert.equal(A.probe.engineLevel(), 0, "no player: stay silent");
  A.setGridIdle(car, { soundOn: false, step: true });
  assert.equal(A.probe.engineLevel(), 0, "SOUND off: stay silent");
  A.setGridIdle(car, { soundOn: true, step: false });
  assert.equal(A.probe.engineLevel(), 0, "non-last physics step: stay silent");
  A.setGridIdle(car, { soundOn: true, wet: false, step: true });
  assert.ok(A.probe.engineLevel() > 0, "a stationary idle setGridIdle opens the note");
  assert.equal(A.probe.windLevel(), 0, "and keeps the wind gated on the grid");
});

// INSTANT REPLAY (#1262). tickBody's paused branch returns before the race
// block, so a pause-menu replay scrub played in silence with every car's rpm
// pinned at the pause frame. The feed lives in GameAudio.feedReplayScrub (the
// #972 setGridIdle pattern: game.js keeps one call on its existing return line,
// +0 lines) and uses game.js's own gear/rpm helpers so revs match the live note.
test("feedReplayScrub: replay scrub drives engine + rivals from replayed speed, silences once on exit", () => {
  const src = fs.readFileSync(path.join(ROOT, "js/game.js"), "utf8");
  const tick = src.slice(src.indexOf("function tickBody(now) {"));
  const paused = tick.slice(0, tick.indexOf("replayBuf.onTick(raceT, cars, state);"));
  assert.match(paused, /GameAudio\.feedReplayScrub\(soundOn && player, replayBuf\.isScrubbing\(\), cars, naturalGear, rpmFor, rivalAudio, isWetAt, vTop, _carVoice\); return;/,
    "the paused branch's return line hands the frame to GameAudio.feedReplayScrub (hoisted refs, no per-frame {})");
  assert.doesNotMatch(paused, /GameAudio\.setEngine\(/, "the scrub engine pack lives in GameAudio, not inline in game.js");
  assert.match(src, /paused = p; GameAudio\.resetReplayScrub\(\);/, "setPaused clears the scrub one-shot");
  const rb = fs.readFileSync(path.join(ROOT, "js/camera/replay-buf.js"), "utf8");
  assert.match(rb, /GameAudio\.syncReplayRpms\(cars\)/, "applyPose re-revs the field from the replayed speeds");

  const { GameAudio: A } = boot();
  A.init();
  const gearOf = (v) => (v < 30 ? 2 : 6);
  const rpmFor = (g, v) => Math.min(15000, 5000 + v * 1000 / g);
  const rivalAudio = { collect: () => [{ lat: 3, arc: 4, rev: 0.7, approach: 0 }] };
  const player = { speed: 20, rpm: 5000, energy: 1, offroad: false };
  const cars = [player, { speed: 60, rpm: 5000 }];
  const feed = (p, scrubbing) => A.feedReplayScrub(p, scrubbing, cars, gearOf, rpmFor, rivalAudio, () => false, () => 90);

  feed(null, true);
  assert.equal(A.debug().engineOn, false, "SOUND off / no player: untouched");
  feed(player, false);
  assert.equal(A.debug().engineOn, false, "paused, not scrubbing: stays silent");
  feed(player, true);
  assert.equal(A.debug().engineOn, true, "scrubbing starts the engine voice");
  assert.ok(A.probe.engineLevel() > 0, "and opens the note");
  assert.equal(player.rpm, rpmFor(2, 20), "player rpm = rpmFor(naturalGear(v), v)");
  assert.equal(cars[1].rpm, rpmFor(6, 60), "every car re-revs from its replayed speed");
  assert.ok(A.rivalState().some((v) => v.gain > 0), "the field is fed to the rival voices");
  // A seek (applyPose) re-revs at once through syncReplayRpms.
  player.speed = 50; A.syncReplayRpms(cars);
  assert.equal(player.rpm, rpmFor(6, 50), "syncReplayRpms follows a seek without waiting for a frame");
  feed(player, false);
  assert.equal(A.debug().engineOn, false, "leaving the scrub silences the engine once");
  A.startEngine();
  feed(player, false);
  assert.equal(A.debug().engineOn, true, "the exit is a one-shot: later paused frames leave the engine alone");
  A.stopEngine();
  feed(player, true); A.resetReplayScrub(); feed(player, false);
  assert.equal(A.debug().engineOn, true, "resetReplayScrub (setPaused) drops the pending exit");
});

test("feedReplayScrub feeds the recorded pedals, surface and slide, not the paused frame's (#14648)", () => {
  const { vctx, ctxTime, GameAudio: A } = boot();
  A.init();
  const player = { speed: 60, rpm: 5000, energy: 1, offroad: true, skidIntensity: 1, throttleDemand: 0, brakeDemand: 0 };
  let row = { offroad: 0, skidIntensity: 0 };
  vctx.ReplayBuf = { audioPose: (c) => (c === player ? row : null) };
  const feed = () => { ctxTime(1); A.feedReplayScrub(player, true, [player], () => 6, () => 9000, null, () => false, () => 90); };
  feed();
  assert.equal(A.carSfx().surface, 0, "paused on the grass, replaying tarmac: no rumble");
  assert.equal(A.probe.skidLevel(), 0, "nor the paused frame's slide");
  const tarmac = A.probe.engineLevel();
  row = { offroad: 1, skidIntensity: 0.5 }; player.offroad = false; feed();
  assert.ok(A.carSfx().surface > 0.5, "the replayed car is on the grass");
  assert.ok(A.probe.engineLevel() > tarmac, "setEngine got the replayed surface");
  assert.ok(A.probe.skidLevel() > 0, "a recorded slide squeals");
  row = { offroad: 0, skidIntensity: 0 }; feed();
  assert.equal(A.probe.skidLevel(), 0, "and stops when the slide ends");
  assert.ok(A.probe.harvestCoastLevel() > 0, "off both pedals the car coasts and harvests");
  player.throttleDemand = 1; feed();
  assert.equal(A.probe.harvestCoastLevel(), 0, "the recorded throttle is not a coast");
  player.throttleDemand = 0; player.brakeDemand = 1; feed();
  assert.equal(A.probe.harvestCoastLevel(), 0, "the recorded brake is not a coast");
  assert.ok(A.probe.harvestBrakeLevel() > 0, "it harvests under braking");
});

test("feedReplayScrub passes recorded BOOST deploy into ERS and setEngine (#15680)", async () => {
  const A = await neutralEngine({ realErs: true });
  const gearOf = (v) => (v < 30 ? 2 : 6);
  const rpmFor = (g, v) => Math.min(15000, 5000 + v * 1000 / g);
  const feed = (player) => A.feedReplayScrub(player, true, [player], gearOf, rpmFor, null, () => false, () => 90);
  const player = { speed: 60, rpm: 9000, energy: 1, offroad: false, deploying: true, ersDeploy: 0.7 };
  feed(player);
  feed(player);
  assert.ok(A.probe.ersLevel() > 0, "recorded deploy reaches ErsLayer through feedReplayScrub");
  const lift = A.rate();
  player.deploying = false;
  feed(player);
  feed(player);
  const coast = A.rate();
  assert.ok(lift > coast, "deploy lifts playbackRate through feedReplayScrub");
  player.deploying = true;
  feed(player);
  feed(player);
  const loud = A.probe.ersLevel();
  player.ersDeploy = 0;
  feed(player);
  feed(player);
  assert.ok(A.probe.ersLevel() > 0 && A.probe.ersLevel() < loud, "ersDeploy on the scrub bag flavours whine");
  player.ersDeploy = 0.7;
  player.deploying = false;
  feed(player);
  assert.equal(A.probe.ersLevel(), 0, "outside the BOOST segment the whine is off");
  player.deploying = true;
  A.setSfxEnabled(false);
  feed(player);
  assert.equal(A.probe.ersLevel(), 0, "SFX off stays silent");
  A.setSfxEnabled(true);
  A.setTune({ boost: 0 });
  feed(player);
  assert.equal(A.probe.ersLevel(), 0, "zero BOOST trim stays silent");
  A.setTune(TUNE_IDENTITY);
});

test("stopping the engine stops EVERY source it started, the skid LFO included", async () => {
  // Disconnecting an oscillator is not stopping it: a started, never-stopped
  // source stays in the context's active-source set, one more per pause/resume,
  // tab hide/show or race restart (skidLfo was only disconnected).
  for (const samples of [true, false]) {
    const { GameAudio, release, flushTimers, ctx } = boot();
    // `live` forgets a node on disconnect(), which is exactly how this leak hid.
    const sources = [];
    for (const k of ["createOscillator", "createBufferSource"]) {
      const make = ctx[k];
      ctx[k] = () => {
        const n = make(), start = n.start, stop = n.stop;
        n.started = false; n.stopped = false;   // start()/stop() with no time argument leave no stamp
        n.start = (...a) => { n.started = true; return start(...a); };
        n.stop = (...a) => { n.stopped = true; return stop(...a); };
        sources.push(n);
        return n;
      };
    }
    GameAudio.init();
    if (samples) await release();
    for (let i = 0; i < 4; i++) {
      GameAudio.startEngine();
      GameAudio.stopEngine();
      ctx.currentTime += 1;
      flushTimers();
    }
    assert.equal(GameAudio.debug().usingSamples, samples, "precondition: the core under test");
    const leaked = sources.filter((n) => n.started && !n.stopped);
    assert.equal(leaked.length, 0, `${samples ? "sample" : "synth"} core: ${leaked.length} started, never-stopped source(s)`);
  }
});

test("an identical rival idles and revs on the player's own pitch curve, not 6-9 semitones above it", async () => {
  // Rivals read (0.25 + 0.45*rev), the numbers from before RATE_IDLE/RATE_SPAN;
  // the player read the new pair, so the same car at idle sat ~9.5 semitones high.
  const A = await sampleEngine();
  const slot0 = Math.pow(2, -22 / 1200);   // RIVAL_DETUNE[0]: the only per-slot difference
  for (const rev of [0, 0.5, 1]) {
    A.setEngine(rev, 0, false, 0.6, 5, {});
    const mine = A.rate();
    A.setRivals([{ lat: 0, arc: 4, rev, approach: 0 }]);
    const theirs = A.rivalState()[0].rate / slot0;
    const semitones = 12 * Math.log2(theirs / mine);
    assert.ok(Math.abs(semitones) < 0.05, `rev ${rev}: the rival is ${semitones.toFixed(2)} semitones off your own note`);
  }
});

// ── Radio r9: speed-keyed kerb rumble + wet tyre spray ─────────────────────

test("KerbRumble pure: thump rate doubles when speed doubles (within 5%)", () => {
  const { vctx } = boot();
  const T = vm.runInContext("KerbRumble._test", vctx);
  const slow = T.thumpRateFromSpeed01(0.25, 82);
  const fast = T.thumpRateFromSpeed01(0.5, 82);
  assert.ok(Math.abs(fast / slow - 2) / 2 <= 0.05, `rate ratio ${(fast / slow).toFixed(3)} expected ~2`);
});

test("KerbRumble pure: level is 0 off the kerb and when SFX is off", () => {
  const { vctx } = boot();
  const T = vm.runInContext("KerbRumble._test", vctx);
  assert.equal(T.outputLevel({ onKerb: false, speed01: 0.9, sfxOn: true }), 0);
  assert.equal(T.outputLevel({ onKerb: true, speed01: 0.9, sfxOn: false }), 0);
  assert.ok(T.outputLevel({ onKerb: true, speed01: 0.5, sfxOn: true }) > 0);
});

test("KerbRumble pure: summed peak at vTop stays below field-contact gain", () => {
  const { vctx } = boot();
  const T = vm.runInContext("KerbRumble._test", vctx);
  const peak = T.kerbSummedPeakLevel(1);
  assert.ok(peak > 0.05);
  assert.ok(peak < T.CONTACT_NOISE_PEAK, `kerb peak ${peak.toFixed(3)} must stay under contact ${T.CONTACT_NOISE_PEAK}`);
});

test("kerb rumble gain and rate rise with speed, and are 0 off the kerb after the hold", async () => {
  const b = boot();
  const A = b.GameAudio;
  A.init();
  await b.release();
  A.startEngine();
  const ph = { slip: 1, ax: 0, onKerb: true, wet: false, tow: 0, deploy: 0, energy: 1 };
  b.ctxTime(0.01);
  A.setEngine(0.5, 0, false, 0.2, 4, ph);
  const slow = A.kerbSpray();
  b.ctxTime(0.01);
  A.setEngine(0.5, 0, false, 0.85, 4, ph);
  const fast = A.kerbSpray();
  assert.ok(slow.kerb > 0, "on kerb at low speed is audible");
  assert.ok(fast.kerb > slow.kerb, "kerb gain rises with speed");
  assert.ok(fast.kerbRate > slow.kerbRate, "kerb playbackRate rises with speed");
  assert.ok(fast.kerbHz > slow.kerbHz, "kerb brightness rises with speed");
  assert.equal(slow.kerbLive, true);
  b.ctxTime(0.01);
  A.setEngine(0.5, 0, false, 0.85, 4, { ...ph, onKerb: false });
  assert.equal(A.kerbSpray().kerbLive, true, "sticky hold keeps kerbLive briefly after leaving kerb");
  A.rumble();
  b.ctxTime(0.02);
  A.setEngine(0.5, 0, false, 0.85, 4, { ...ph, onKerb: true });
  A.rumble();
  assert.equal(A.kerbSpray().kerbLive, true, "on/off/on inside hold keeps kerbLive (legacy rumble gated)");
  for (let i = 0; i < 4; i++) {
    b.ctxTime(0.03);
    A.setEngine(0.5, 0, false, 0.85, 4, { ...ph, onKerb: false });
  }
  const off = A.kerbSpray();
  assert.equal(off.kerbLive, false, "after the hold expires kerbLive clears");
  assert.equal(off.kerb, 0, "off the kerb the continuous layer is silent once the hold expires");
});

test("wet spray is 0 dry, rises with speed when wet, and rivals-ahead only adds wake", async () => {
  const { GameAudio: A, release, vctx } = boot();
  // RivalAudio.sprayAhead lives in rivals.js; the tune harness only loads the
  // engine stack, so install the real helper for the wake path.
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/audio/rivals.js"), "utf8"), vctx, { filename: absSrc("js/audio/rivals.js") });
  A.init();
  await release();
  A.startEngine();
  const dryPh = { slip: 1, ax: 0, onKerb: false, wet: false, tow: 0, deploy: 0, energy: 1 };
  A.setEngine(0.6, 0, false, 0.9, 5, dryPh);
  A.setRivals([{ lat: 0, arc: 10, dist: 10, rev: 0.5, approach: 0 }]);
  A.setEngine(0.6, 0, false, 0.9, 5, dryPh);
  assert.equal(A.kerbSpray().spray, 0, "dry road: no spray even with a rival ahead");
  const wetPh = { ...dryPh, wet: true };
  A.setRivals([]);
  A.setEngine(0.6, 0, false, 0.3, 5, wetPh);
  const slow = A.kerbSpray().spray;
  A.setEngine(0.6, 0, false, 0.9, 5, wetPh);
  const fast = A.kerbSpray().spray;
  assert.ok(slow > 0, "wet at low speed still sprays a little");
  assert.ok(fast > slow, "wet spray rises with speed squared");
  const alone = fast;
  A.setRivals([{ lat: 0, arc: 8, dist: 8, rev: 0.5, approach: 0 }]);
  A.setEngine(0.6, 0, false, 0.9, 5, wetPh);
  const withWake = A.kerbSpray();
  assert.ok(withWake.sprayAhead > 0, "rival ahead within 40 m sets sprayAhead");
  assert.ok(withWake.spray > alone, "rivals-ahead wake adds quieter spray only when wet");
  A.setLayer("rivals", false);
  A.setEngine(0.6, 0, false, 0.9, 5, wetPh);
  assert.equal(A.kerbSpray().spray, alone, "Rivals OFF removes only the rival wake");
  assert.ok(A.kerbSpray().sprayAhead > 0, "mute does not discard wake geometry");
  A.setLayer("rivals", true); A.setTune({ rivals: 0 });
  A.setEngine(0.6, 0, false, 0.9, 5, wetPh);
  assert.equal(A.kerbSpray().spray, alone, "zero Rivals level preserves only own spray");
  A.setTune({ rivals: 1 });
  A.setEngine(0.6, 0, false, 0.9, 5, wetPh);
  assert.equal(A.kerbSpray().spray, withWake.spray, "restoring Rivals restores the wake");
  A.setRivals([{ lat: 0, arc: -8, dist: 8, rev: 0.5, approach: 0 }]);
  A.setEngine(0.6, 0, false, 0.9, 5, wetPh);
  assert.equal(A.kerbSpray().sprayAhead, 0, "a rival behind is not a spray wake");
  assert.equal(A.kerbSpray().spray, alone, "behind adds no wake");
});

test("SFX off silences kerb rumble and wet spray (and unmutes the one-shot gate)", async () => {
  const A = await sampleEngine();
  const ph = { slip: 1, ax: 0, onKerb: true, wet: true, tow: 0, deploy: 0, energy: 1 };
  A.setEngine(0.7, 0, false, 0.8, 5, ph);
  assert.ok(A.kerbSpray().kerb > 0);
  assert.ok(A.kerbSpray().spray > 0);
  assert.equal(A.kerbSpray().kerbLive, true);
  A.setSfxEnabled(false);
  A.setEngine(0.7, 0, false, 0.8, 5, ph);
  assert.equal(A.kerbSpray().kerbLive, false, "SFX off clears kerbLive so rumble() is not stuck muted");
  // Targets freeze at their last values while the bus gain is 0; a fresh start
  // with SFX still off must leave the layers at their silent initial 0.
  A.stopEngine();
  A.startEngine();
  A.setEngine(0.7, 0, false, 0.8, 5, ph);
  assert.equal(A.kerbSpray().kerb, 0, "SFX off: setEngine does not open the kerb layer");
  assert.equal(A.kerbSpray().spray, 0, "SFX off: setEngine does not open the spray layer");
});


test("boost activation is quiet when ERS is muted or its trim is zero", async () => {
  const A = await neutralEngine();
  A.setLayer("ers", false); A.deployBoost();
  assert.equal(A.probe.boostState().peak, 0);
  A.setLayer("ers", true); A.setTune({ boost: 0 }); A.deployBoost();
  assert.equal(A.probe.boostState().peak, 0);
  A.setTune({ boost: 1 }); A.deployBoost();
  assert.ok(A.probe.boostState().peak > 0 && A.probe.boostState().peak <= 0.15, "stock whoosh is below the old 0.3 peak");
});

test("setEngine hands ErsLayer one record rewritten each frame, not a fresh 12-field literal (perf hunt 6)", () => {
  const seen = [];
  const ErsLayer = { update: (st) => seen.push({ ref: st, deploy: st.deploy, energy: st.energy, boost: st.boost }) };
  const { GameAudio, ctxTime } = boot({ ErsLayer });
  GameAudio.init();
  GameAudio.startEngine();
  const frame = (deploy) => { ctxTime(1 / 60); GameAudio.setEngine(0.7, 0, false, 0.6, 5, { deploy, energy: 0.8, ax: 2 }); };
  frame(0); frame(1); frame(0.5);
  assert.ok(seen.length >= 3, "ErsLayer is fed every frame");
  const tail = seen.slice(-3);
  assert.ok(tail.every((r) => r.ref === tail[0].ref), "the same record every frame");
  assert.deepEqual(tail.map((r) => r.deploy), [0, 1, 0.5], "…carrying each frame's values when update reads it");
  assert.deepEqual(tail.map((r) => r.boost), [false, true, true]);
});

// A signal host over a fake context whose params LOG every scheduling call with
// its time, so a one-shot's envelope can be read back exactly. Each call's
// events are the slice logged after it began (a pooled node keeps its history).
function loggingSignal() {
  const counts = {}, sources = [];
  const lp = (v) => {
    const p = { value: v, log: [] };
    for (const m of ["setValueAtTime", "linearRampToValueAtTime", "exponentialRampToValueAtTime"])
      p[m] = (x, t) => { p.log.push([m, x, t]); p.value = x; };
    p.cancelScheduledValues = (t) => { p.log.push(["cancel", null, t]); };
    return p;
  };
  const mk = (kind) => {
    counts[kind] = (counts[kind] || 0) + 1;
    const n = { kind, type: "", connections: [], disconnected: 0, gain: lp(1), frequency: lp(350), Q: lp(1),
      connect(t) { n.connections.push(t); return t; }, disconnect() { n.disconnected++; },
      start(t, off) { n.startAt = t; n.offset = off; }, stop(t) { n.stopAt = t; } };
    if (kind === "src") sources.push(n);
    return n;
  };
  const ctx = { currentTime: 1, sampleRate: SR, createGain: () => mk("gain"), createBiquadFilter: () => mk("biquad"),
    createOscillator: () => mk("osc"), createBufferSource: () => mk("src"),
    createBuffer: (ch, len, sr) => ({ sampleRate: sr, length: len, duration: len / sr, numberOfChannels: ch, getChannelData: () => new Float32Array(len) }) };
  const bus = mk("bus");
  const vctx = vm.createContext({ Math, Map, Object, Float32Array, console });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/audio/signal.js"), "utf8").replace(/^const\b/gm, "var"), vctx, { filename: absSrc("js/audio/signal.js") });
  const sig = vm.runInContext("GameAudioSignal", vctx).create({ context: () => ctx, bus: () => bus, sfxOk: () => true, now: () => ctx.currentTime });
  // One burst's observable plan: the filter and gain its source feeds, and the
  // non-cancel events those params received during this call.
  const fire = (call) => {
    const mark = new Map();
    const seen = (p) => { if (!mark.has(p)) mark.set(p, p.log.length); };
    for (const s of sources) for (const f of s.connections) { seen(f.frequency); seen(f.Q); for (const g of f.connections) seen(g.gain); }
    const before = sources.length;
    call();
    assert.equal(sources.length, before + 1, "each burst plays exactly one new one-shot source");
    const src = sources[sources.length - 1], f = src.connections[0], g = f.connections[0];
    const since = (p) => p.log.slice(mark.has(p) ? mark.get(p) : 0).filter((e) => e[0] !== "cancel");
    return { src, f, g, type: f.type, q: f.Q.value, freq: f.frequency.value, freqEvents: since(f.frequency), gainEvents: since(g.gain), bus: g.connections[0] === bus };
  };
  return { sig, ctx, counts, sources, fire };
}

const near = (a, b) => Math.abs(a - b) < 1e-9;
function assertEvents(got, want, label) {
  assert.equal(got.length, want.length, `${label}: ${JSON.stringify(got)}`);
  for (let i = 0; i < want.length; i++) {
    assert.equal(got[i][0], want[i][0], `${label} #${i} method`);
    assert.ok(near(got[i][1], want[i][1]) && near(got[i][2], want[i][2]), `${label} #${i}: ${got[i]} != ${want[i]}`);
  }
}
// Pre-pool code: a fixed-frequency burst set frequency.value (no event); the pool
// sets it at t0 instead. Both mean "this frequency from t0", and nothing else.
function assertFixedFreq(b, hz, t0, label) {
  assert.ok(near(b.freq, hz), `${label}: frequency ${b.freq} != ${hz}`);
  for (const e of b.freqEvents) assert.ok(e[0] === "setValueAtTime" && near(e[1], hz) && near(e[2], t0), `${label}: stray frequency event ${e}`);
}

test("noise one-shots keep the pre-pool envelope, filter and timing on every voice reuse (perf: pooled noiseBurst)", () => {
  // Expected plans captured on the pre-pool signal.js (fresh source+biquad+gain per call).
  const { sig, ctx, fire } = loggingSignal();
  for (let round = 0; round < 12; round++) {   // more calls than voices, so each shape lands on a REUSED voice
    ctx.currentTime += 0.5;
    const t0 = ctx.currentTime;
    const pop = fire(() => sig.noise(0.04, 0.045, 3100));
    assert.equal(pop.type, "lowpass");
    assert.equal(pop.q, 1, "lowpass noise keeps the default Q even after a hiss used the voice");
    assertFixedFreq(pop, 3100, t0, "pop");
    assertEvents(pop.gainEvents, [["setValueAtTime", 0.0001, t0], ["linearRampToValueAtTime", 0.04, t0 + 0.005], ["exponentialRampToValueAtTime", 0.0001, t0 + 0.05]], "pop gain");
    assert.ok(near(pop.src.startAt, t0) && near(pop.src.stopAt, t0 + 0.145) && pop.bus, "pop source window and routing");
    assert.ok(pop.src.offset >= 0 && pop.src.offset <= 3 - 0.195, "pop reads the shared pool from a random offset");

    const h = fire(() => sig.hiss(0.03, 0.16, 3800, 1300));
    assert.equal(h.type, "bandpass");
    assert.ok(near(h.q, 1.4));
    assertEvents(h.freqEvents, [["setValueAtTime", 3800, t0], ["exponentialRampToValueAtTime", 1300, t0 + 0.16]], "hiss frequency");
    assertEvents(h.gainEvents, [["setValueAtTime", 0.0001, t0], ["linearRampToValueAtTime", 0.03, t0 + 0.008], ["exponentialRampToValueAtTime", 0.0001, t0 + 0.168]], "hiss gain");
    assert.ok(near(h.src.stopAt, t0 + 0.26));

    const s = fire(() => sig.scrapeNoise(0.2, 0.3));
    assert.equal(s.type, "bandpass");
    assert.ok(near(s.q, 1.2));
    assertFixedFreq(s, 2600, t0, "scrape");
    assertEvents(s.gainEvents, [["setValueAtTime", 0.0001, t0], ["linearRampToValueAtTime", 0.2, t0 + 0.02], ["exponentialRampToValueAtTime", 0.0001, t0 + 0.32]], "scrape gain");

    const d = fire(() => sig.noise(0.07, 0.03, 2600, 0.09));   // a delayed rumble tick
    const td = t0 + 0.09;
    assertFixedFreq(d, 2600, td, "delayed");
    assertEvents(d.gainEvents, [["setValueAtTime", 0.0001, td], ["linearRampToValueAtTime", 0.07, td + 0.005], ["exponentialRampToValueAtTime", 0.0001, td + 0.035]], "delayed gain");
    assert.ok(near(d.src.startAt, td) && near(d.src.stopAt, td + 0.13));
  }
});

test("noise one-shots reuse a fixed filter/gain pool, and overlapping or delayed bursts never cut one another", () => {
  const { sig, ctx, counts, sources } = loggingSignal();
  // 20 bursts inside 40 ms (a pit stop's rattles), half of them delayed: more
  // than the pool, all sounding at once. None may be cut short.
  for (let i = 0; i < 20; i++) { ctx.currentTime += 0.002; sig.noise(0.05, 0.045, 3000, (i % 2) * 0.12); }
  assert.equal(sources.length, 20, "every burst is its own source");
  assert.equal(sources.filter((s) => s.disconnected > 0).length, 0, "no sounding burst was disconnected to make room");
  const built = { biquad: counts.biquad, gain: counts.gain };
  // A sustained lift: 200 pops at 15 a second. The graph must not grow.
  ctx.currentTime += 1;
  for (let i = 0; i < 200; i++) { ctx.currentTime += 1 / 15; sig.noise(0.05, 0.045, 3000); }
  assert.equal(sources.length, 220);
  assert.equal(counts.biquad - built.biquad, 0, `200 spaced pops built ${counts.biquad - built.biquad} more filters`);
  assert.equal(counts.gain - built.gain, 0, `200 spaced pops built ${counts.gain - built.gain} more gains`);
  // A reused voice drops its finished source, so the pool never accretes inputs.
  const wired = sources.slice(20).filter((s) => s.disconnected === 0);
  assert.ok(wired.length <= 8, `${wired.length} finished sources still wired into the pool (at most one per voice)`);
});

test("overrun pops and the wastegate reuse a fixed pool of filter/gain nodes as the pop count grows", async () => {
  const { GameAudio: A, release, counts, ctxTime } = boot();
  A.init(); await release(); A.startEngine();
  const snap = () => ({ src: counts.src || 0, biquad: counts.biquad || 0, gain: counts.gain || 0 });
  const drive = (frames, ax) => { for (let i = 0; i < frames; i++) { ctxTime(0.05); A.setEngine(0.8, 0, false, 0.7, 5, { ax }); } };
  const a = snap();
  drive(20, 8); drive(40, -4);
  const b = snap();
  for (let k = 0; k < 6; k++) { drive(20, 8); drive(40, -4); }
  const c = snap();
  const early = b.src - a.src, pops = c.src - a.src;
  assert.ok(early >= 6 && pops > early * 5, `precondition: many more pops later (${early} then ${pops} in all)`);
  // The pool fills lazily to the peak overlap, so it may still add a voice late,
  // but never past its size: filters <= 8 noise voices, gains <= 8 noise + 8 blip.
  assert.ok(b.biquad - a.biquad <= 8, `first lift built ${b.biquad - a.biquad} filters for ${early} pops`);
  assert.ok(c.biquad - a.biquad <= 8, `${pops} pops (and seven wastegate dumps) built ${c.biquad - a.biquad} filters`);
  assert.ok(c.gain - a.gain <= 16, `${pops} pops built ${c.gain - a.gain} gains`);
});

test("windFromSpeed writes into a caller's record and matches the fresh-object form", () => {
  const A = await_boot();
  const out = { gain: -1, hz: -1 };
  for (const s of [0, 0.04, 0.05, 0.25, 0.6, 1, 1.4, -0.2]) {
    const fresh = A.windFromSpeed(s);
    assert.equal(A.windFromSpeed(s, out), out, "the record passed in is the one returned");
    assert.equal(out.gain, fresh.gain, `gain at ${s}`);
    assert.equal(out.hz, fresh.hz, `hz at ${s}`);
  }
  assert.notEqual(A.windFromSpeed(0.5), A.windFromSpeed(0.5), "without a record each call still returns its own object");
});

test("rain restarts (pause/resume, weather flips) reuse one 4 s loop buffer instead of regenerating it", () => {
  const { GameAudio: A, ctx, flushTimers } = boot();
  const { buffers } = observeBuffers(ctx);
  A.init(); A.startEngine();
  const rainBufs = () => buffers.filter((b) => b.length === SR * 4).length;
  const rainLoop = () => [...live].find((n) => n.kind === "src" && n.loop && n.buffer && n.buffer.length === SR * 4 && n.stopAt == null);
  A.startRain(0.1);
  const first = rainLoop();
  assert.ok(first, "the rain loop is playing");
  A.stopRain(); flushTimers();
  A.startRain(0.1);
  const second = rainLoop();
  assert.ok(second && second !== first, "the restart plays a fresh source");
  assert.equal(second.buffer, first.buffer, "…over the same cached noise buffer");
  A.stopRain(); flushTimers(); A.startRain(0.2);
  assert.equal(rainBufs(), 1, "three rain starts generated the 4 s buffer once");
});

test("the engine start fills the rain loop, so the first shower generates no noise in its own frame (#15620 A4)", () => {
  const { GameAudio: A, ctx } = boot();
  const { buffers } = observeBuffers(ctx);
  A.init(); A.startEngine();
  assert.equal(buffers.filter((b) => b.length === SR * 4).length, 1, "filled at race entry");
  const before = buffers.length;
  A.startRain(0.1);
  assert.equal(buffers.length, before, "the first rain start allocates no buffer");
  assert.ok([...live].some((n) => n.kind === "src" && n.loop && n.buffer && n.buffer.length === SR * 4), "and the rain plays");
});

test("stopRain fades the bed to under 1e-3 before its teardown disconnects it (#12602 R1)", () => {
  const { GameAudio: A, vctx, flushTimers } = boot();
  A.init(); A.startEngine();
  A.startRain(0.25);
  const src = [...live].find((n) => n.kind === "src" && n.loop && n.buffer && n.buffer.length === SR * 4);
  const gain = src.connections[0].connections[0].connections[0].gain;
  const v0 = gain.value;
  assert.ok(v0 > 0.2, `precondition: the bed is up (${v0})`);
  const log = [];
  const cancel = gain.cancelScheduledValues, target = gain.setTargetAtTime;
  gain.cancelScheduledValues = (t) => { log.push(["cancel", t]); return cancel(t); };
  gain.cancelAndHoldAtTime = (t) => { log.push(["cancel", t]); };   // preferred: holds a converging ramp-in
  gain.setTargetAtTime = (x, t, tau) => { log.push(["target", x, t, tau]); return target(x, t, tau); };
  const delays = [];
  const realTimeout = vctx.setTimeout;
  vctx.setTimeout = (fn, ms) => { delays.push(ms); return realTimeout(fn, ms); };
  try { A.stopRain(); } finally { vctx.setTimeout = realTimeout; }
  assert.equal(delays.length, 1, "one teardown timer");
  assert.equal(log[0][0], "cancel", "the ramp-in is cancelled before the fade");
  const fade = log.find((e) => e[0] === "target" && e[1] === 0);
  assert.ok(fade, "a fade to 0 was scheduled");
  const left = v0 * Math.exp(-(delays[0] / 1000) / fade[3]);
  assert.ok(left < 1e-3, `gain at the disconnect ${left.toExponential(2)} (tau ${fade[3]}, ${delays[0]} ms)`);
  const g = src.connections[0].connections[0].connections[0];
  flushTimers();
  assert.equal(g.unplugs, 1, "the teardown disconnected the gain");
});

test("the rain loop's level follows the rain up and down on one source (#14765)", () => {
  const { GameAudio: A, flushTimers } = boot();
  A.init(); A.startEngine();
  const loops = () => [...live].filter((n) => n.kind === "src" && n.loop && n.buffer && n.buffer.length === SR * 4 && n.stopAt == null);
  const bed = () => loops()[0].connections[0].connections[0].connections[0].gain;
  A.startRain();
  const full = bed().value, src = loops()[0];   // no rain level told yet: the level every race had before
  assert.ok(full > 0, "precondition: the bed is up");
  const at = (k) => { A.setRainLevel(k); return bed().value; };
  const first = at(0.01);
  assert.ok(first > 0 && first <= full * 0.2, `first drops ${first} against full rain ${full}`);
  const up = [0.1, 0.3, 0.6, 1].map(at), down = [0.6, 0.3, 0.1, 0.01].map(at);
  assert.ok(up.every((v, i) => v > (i ? up[i - 1] : first)), `rises with the rain: ${up}`);
  assert.ok(down.every((v, i) => v < (i ? down[i - 1] : full)), `falls with it: ${down}`);
  assert.ok(Math.abs(up[3] - full) < 1e-9, "full rain is as loud as before");
  assert.ok(Math.abs(at(1.5) - full) < 1e-9, "a storm is no louder than full rain");
  assert.equal(bed().lastMethod, "target", "a glide, not a step");
  const sets = bed().sets;
  for (let i = 0; i < 60; i++) A.setRainLevel(1.5);
  assert.equal(bed().sets, sets, "steady rain schedules nothing");
  assert.equal(loops().length, 1);
  assert.equal(loops()[0], src, "the loop never restarted");
  // The player's WEATHER volume stays on top.
  const vol = A.tune().weather;
  A.setTune({ weather: vol / 2 });
  assert.ok(Math.abs(bed().value - full / 2) < 1e-9, "half the volume, half the level");
  assert.ok(at(0.01) <= full * 0.1, "and it scales light rain too");
  A.setTune({ weather: vol });
  // Told while stopped: remembered, and it starts nothing.
  A.stopRain(); flushTimers();
  A.setRainLevel(0.01);
  assert.equal(loops().length, 0, "a level is not a start");
  A.startRain();
  assert.ok(Math.abs(bed().value - first) < 1e-9, "the next start opens at the rain's level");
});

test("a thrown rain fade stops the captured loop so the next start does not stack a second bed", () => {
  const { GameAudio: A } = boot();
  A.init(); A.startEngine();
  const rainSources = () => [...live].filter((n) => n.kind === "src" && n.loop && n.buffer && n.buffer.length === SR * 4);
  A.startRain(0.1);
  const first = rainSources();
  assert.equal(first.length, 1, "precondition: one rain loop");
  const gain = first[0].connections[0].connections[0].connections[0].gain;
  gain.setTargetAtTime = (value) => { if (value === 0) throw new Error("fade failed"); };
  A.stopRain();
  A.startRain(0.1);
  const left = rainSources();
  assert.equal(left.length, 1, "a thrown fade leaves exactly one live rain source");
  assert.equal(left[0] === first[0], false, "the restart built a fresh source");
  assert.notEqual(first[0].stopAt, null, "the captured source was stopped");
});

// ── audio idle (ON by default since #5053; ?lab=noAudioIdle is the off switch) ─
// The rival pass-by pool, the crowd bed + cheers and the ERS layer looped through
// menus at gain 0. With idle on, stopEngine() unplugs their output gains from
// the bus once the fades are done, and startEngine() plugs them back.
async function idleRig(search) {
  const b = boot({ search });
  const all = [];
  for (const k of Object.keys(b.ctx)) {
    if (!k.startsWith("create") || typeof b.ctx[k] !== "function" || k === "createBuffer") continue;
    const make = b.ctx[k];
    b.ctx[k] = (...a) => { const n = make(...a); all.push(n); return n; };
  }
  for (const file of ["js/physics/consts.js", "js/audio/ers-layer.js", "js/audio/rivals.js", "js/audio/crowd.js"])
    vm.runInContext(fs.readFileSync(path.join(ROOT, file), "utf8").replace(/^const\b/gm, "var"), b.vctx, { filename: absSrc(file) });
  const mods = vm.runInContext("({ RivalAudio, ErsLayer, CrowdAudio })", b.vctx);
  b.GameAudio.init();
  await b.release();
  b.GameAudio.startEngine();
  const unplugs = () => all.reduce((s, n) => s + n.unplugs, 0);
  const plugs = () => all.reduce((s, n) => s + n.connections.length, 0);
  const pans = () => mods.RivalAudio._test.passByVoices().map((v) => v.pan);
  // A pause → menu → resume cycle, with the deferred disconnects flushed.
  const menu = () => { b.GameAudio.stopEngine(); b.ctx.currentTime += 1; b.flushTimers(); };
  return { ...b, ...mods, all, unplugs, plugs, pans, menu };
}

test("the init idle unplugs the pass-by and ERS layers and the first startEngine plugs each back (#10500)", async () => {
  const b = boot();
  const all = [];
  for (const k of Object.keys(b.ctx)) {
    if (!k.startsWith("create") || typeof b.ctx[k] !== "function" || k === "createBuffer") continue;
    const make = b.ctx[k];
    b.ctx[k] = (...a) => { const n = make(...a); all.push(n); return n; };
  }
  for (const file of ["js/physics/consts.js", "js/audio/ers-layer.js", "js/audio/rivals.js", "js/audio/crowd.js"])
    vm.runInContext(fs.readFileSync(path.join(ROOT, file), "utf8").replace(/^const\b/gm, "var"), b.vctx, { filename: absSrc(file) });
  const { RivalAudio } = vm.runInContext("({ RivalAudio })", b.vctx);
  b.GameAudio.init();
  await b.release();
  const pans = RivalAudio._test.passByVoices().map((v) => v.pan);
  assert.equal(pans.length, 4, "precondition: four pass-by voices");
  const links = pans.map((p) => p.connections.length);
  for (const p of pans) assert.equal(p.unplugs, 1, "the engine is off at ctx creation: each panner idles");
  const u0 = all.reduce((s, n) => s + n.unplugs, 0);
  assert.equal(u0, 8, "4 pass-by panners + 4 ERS gains idle at init");
  b.GameAudio.startEngine();
  pans.forEach((p, i) => assert.equal(p.connections.length, links[i] + 1, "startEngine plugs each panner back"));
  assert.equal(all.reduce((s, n) => s + n.unplugs, 0), u0, "and unplugs nothing more");
});

test("?lab=noAudioIdle leaves the layer graph plugged in through a menu cycle", async () => {
  const sig = (r) => r.all.map((n) => n.kind + ":" + n.connections.length + ":" + n.unplugs).join(",");
  const runs = [];
  for (const search of ["?lab=noAudioIdle", "?lab=noRivalEps,noAudioIdle", "?lab= noAudioIdle"]) {
    const r = await idleRig(search);
    assert.equal(r.CrowdAudio.inspect().attached, true, "precondition: the crowd bed is built");
    assert.equal(r.ErsLayer.inspect().attached, true, "precondition: the ERS layer is built");
    assert.equal(r.pans().length, 4, "precondition: four pass-by voices");
    r.menu();
    assert.equal(r.pans().reduce((s, p) => s + p.unplugs, 0), 0, `${search}: no pass-by panner is unplugged`);
    const bedOut = r.CrowdAudio.inspect().bedPan || r.CrowdAudio.inspect().bedGain;
    assert.equal(bedOut.unplugs, 0, `${search}: the crowd bed stays plugged in`);
    r.GameAudio.startEngine();
    runs.push({ sig: sig(r), unplugs: r.unplugs(), plugs: r.plugs() });
  }
  assert.equal(runs[1].sig, runs[0].sig, "the off switch works beside another lab");
  assert.equal(runs[2].sig, runs[0].sig, "…and with stray whitespace");
});

test("by default (#5053) the rival, crowd and ERS outputs unplug in menus and come back on race entry", async () => {
  const off = await idleRig("?lab=noAudioIdle");
  const on = await idleRig(null);
  const u0off = off.unplugs(), u0on = on.unplugs();
  // F-E1: wireMasterBuses idles the layers when the engine is off at ctx creation (4 pass-by panners + 4 ERS gains),
  // and startEngine's wake plugs them back, so the race starts plugged in.
  assert.equal(u0on - u0off, 8, "the layers idled once before the first race");
  off.menu(); on.menu();
  // 4 pass-by panners + crowd bed + 4 desktop cheer gains + 4 ERS gains = 13.
  // Red on fcb2b81 (before #5053): the default unplugged 0.
  assert.equal((on.unplugs() - u0on) - (off.unplugs() - u0off), 13, "the menu unplugs 13 layer outputs");
  for (const p of on.pans()) assert.equal(p.unplugs, 2, "every pass-by panner is unplugged (once at init, once in the menu)");
  const crowdOut = on.CrowdAudio.inspect().bedPan || on.CrowdAudio.inspect().bedGain;
  assert.equal(crowdOut.unplugs, 1, "the crowd bed is unplugged");
  assert.equal(on.ErsLayer.inspect().attached, true, "the ERS layer keeps its nodes: unplugged, not torn down");
  // Nothing new is created and the context is untouched (iOS unlock path).
  const nOn = on.all.length, nOff = off.all.length;
  const p0off = off.plugs(), p0on = on.plugs();
  off.GameAudio.startEngine(); on.GameAudio.startEngine();
  assert.equal((on.plugs() - p0on) - (off.plugs() - p0off), 13, "race entry plugs the same 13 outputs back");
  assert.equal(on.all.length - nOn, off.all.length - nOff, "race entry creates no extra node (nothing is rebuilt)");
  const bus = on.pans()[0].connections[0];
  for (const p of on.pans()) {
    assert.equal(p.connections.length, 3, "each panner is connected again (attach, first race entry after the init idle, second race entry; the fake disconnect keeps the list)");
    assert.equal(p.connections[1], bus, "…to the same bus");
  }
  const bed = on.CrowdAudio.inspect().bedPan || on.CrowdAudio.inspect().bedGain;
  assert.equal(bed.connections.length, 2, "the crowd bed is connected again");
  // …and the restored pool takes a param write on the first race frame.
  const me = { s: 100, x: 0, speed: 50, rpm: 9000 }, rival = { s: 106, x: 1, speed: 70, rpm: 9000 };
  const R = on.RivalAudio.create({ track: { total: 1000 }, cars: [me, rival] });
  const g = on.RivalAudio._test.passByVoices()[0].gain.gain, sets = g.sets;
  R.collect(me);
  assert.ok(g.sets > sets && g.value > 0, "the reconnected pass-by voice is aimed on the first collect()");
});

test("audio idle: a resume inside the fade window never unplugs anything", async () => {
  const on = await idleRig(null);
  // Counted from here: the init idle (F-E1) already unplugged the pool once before the first race.
  // (A total over every node is no use: stopEngine's own voice teardown disconnects nodes too.)
  const pan0 = on.pans().reduce((s, p) => s + p.unplugs, 0);
  on.GameAudio.stopEngine();
  on.GameAudio.startEngine();       // back in the race before the 500 ms timer
  on.ctx.currentTime += 1;
  on.flushTimers();                 // the stale idle timer fires with the engine on
  assert.equal(on.pans().reduce((s, p) => s + p.unplugs, 0) - pan0, 0, "the stale timer unplugs no pass-by panner");
  const bedIdle = on.CrowdAudio.inspect().bedPan || on.CrowdAudio.inspect().bedGain;
  assert.equal(bedIdle.unplugs, 0, "the crowd bed stays plugged in");
});

// ── audit W19 (2026-11-09) ──────────────────────────────────────────────────
// Row 4: the OSCILLATOR FALLBACK (heard before the sample decodes, or when it
// cannot) pitched by GEAR: the same full rev read 1105 Hz in 1st and 537 Hz in
// 8th. Pitch is rpm alone on both cores (tools/check/audio-test.cjs asserts it
// for the sample rate; this pins the synth saws).
test("the synth fallback's pitch is the same at the same rev in every gear", () => {
  const A = synthEngine();
  const saws = () => [...live].filter((n) => n.kind === "osc" && (n.type === "sawtooth" || n.type === "square") && n.stopAt == null);
  const read = (rev, gear) => {
    for (let i = 0; i < 4; i++) A.setEngine(rev, 0, false, rev, gear, {});
    return saws().map((n) => +n.frequency.value.toFixed(3));
  };
  for (const rev of [0, 0.5, 1]) {
    const g1 = read(rev, 1), g8 = read(rev, 8), g4 = read(rev, 4);
    assert.ok(g1.length >= 3, "precondition: the three synth voices are live");
    assert.deepEqual(g1, g4, `rev ${rev}: 1st and 4th sing the same note`);
    assert.deepEqual(g8, g4, `rev ${rev}: 8th and 4th sing the same note`);
  }
  const lo = Math.max(...read(0, 3)), hi = Math.max(...read(1, 3));
  assert.ok(hi > lo * 4, `the note still climbs with rpm (${lo} -> ${hi} Hz)`);
});

// Row 5: the legacy in-engine ERS whine (ersOsc/ersHp/ersGain) was built,
// started and torn down every race but rendered at gain 0 behind ErsLayer.
test("the engine graph builds no legacy ERS whine; ersLevel() is ErsLayer's deploy level", async () => {
  // Without ErsLayer the engine alone must hold no 720 Hz whine oscillator (ErsLayer's
  // own deploy voice also starts at 720 Hz, so the check runs where it is absent).
  const { GameAudio: B, release: relB } = boot();
  B.init(); await relB(); B.startEngine();
  B.setEngine(0.7, 1, false, 0.7, 6, { deploy: 1, energy: 1 });
  const legacy = [...live].filter((n) => n.kind === "osc" && n.type === "sine" && n.frequency.value >= 700 && n.frequency.value <= 1400 && n.stopAt == null);
  assert.equal(legacy.length, 0, "no legacy ERS sine in the engine graph");
  assert.equal(B.probe.ersLevel(), 0, "no ErsLayer: a 0, never a throw");
  const { GameAudio: A, release } = boot({ realErs: true });
  A.init(); await release(); A.startEngine();
  A.setEngine(0.7, 1, false, 0.7, 6, { deploy: 1, energy: 1 });
  assert.ok(A.probe.ersLevel() > 0, "deploying reads the ErsLayer whine");
});

// #5052: a rival voice's level drifts with distance and revs, and aimGain's absolute 1e-4 floor
// never let it settle: two slowly closing rivals cost ~400 gain writes per 600 frames.
test("two slowly closing rivals settle: gain within 3 %, rate within 0.004 (#5052)", async () => {
  const { GameAudio: A, release, ctxTime } = boot();
  A.init(); await release(); A.startEngine();
  const all = () => [...live].reduce((n, nd) => n + nd.gain.sets + nd.playbackRate.sets, 0);
  const rows = (i) => [
    { slot: 0, lat: 2, arc: 30 - i * 0.02, rev: 0.80 + 0.003 * Math.sin(i * 0.3), approach: 1.2 },
    { slot: 1, lat: -3, arc: 45 - i * 0.01, rev: 0.75 + 0.003 * Math.sin(i * 0.5), approach: 0.6 },
  ];
  for (let i = 0; i < 60; i++) { ctxTime(1 / 60); A.setRivals(rows(i)); }
  const s0 = all();
  for (let i = 60; i < 660; i++) { ctxTime(1 / 60); A.setRivals(rows(i)); }
  const sets = all() - s0;
  assert.ok(sets < 200, `gain + rate writes over 600 frames: ${sets}`);
  const g = A.rivalState().map((v) => v.gain);
  assert.ok(g[0] > 0 && g[1] > 0, "both voices are still audible");
  A.setRivals([]);
  assert.deepEqual(A.rivalState().map((v) => v.gain), A.rivalState().map(() => 0), "a hard 0 still mutes exactly");
});

// #6768 (#6544 row 7): stopEngineGraph silenced ErsLayer and RivalAudio but not the crowd bed, which clicked.
test("stopEngine silences the crowd bed with the rest of the engine graph", () => {
  const { GameAudio: A, vctx } = boot();
  const calls = [];
  vm.runInContext("var CrowdAudio = { silence(t) { __crowdCalls.push(t); } };", Object.assign(vctx, { __crowdCalls: calls }));
  A.init();
  A.startEngine();
  assert.equal(calls.length, 0, "precondition: starting the engine does not silence the crowd");
  A.stopEngine();
  assert.equal(calls.length, 1, "stopEngine must call CrowdAudio.silence once");
  assert.equal(typeof calls[0], "number", "it must pass the stop time so the fade is scheduled, not a hard cut");
});

// #6768 (#6544 row 8): the gravel cap ignored the ignition-cut depth, so gravel + cut could pull engGain below 0.
test("GRAVEL at full strength under a cylinder cut never takes the engine gain below zero", async () => {
  const A = await sampleEngine();
  A.setTune(TUNE_IDENTITY);
  A.setTune({ gravel: 3 });
  // Part throttle off the deploy: the ignition-cut texture is on (thr 0.1..0.72, deploy < 0.05).
  A.setEngine(0, 0, false, 0.5, 5, { throttle: 0.4, deploy: 0, energy: 1 });
  assert.ok(A.probe.cylCutDepth() > 0, "precondition: the cylinder cut is active");
  assert.ok(A.probe.gravelDepth() > 0, "precondition: gravel is audible");
  assert.ok(A.probe.gravelDepth() + A.probe.cylCutDepth() <= A.probe.engineLevel() + 1e-9,
    `gravel ${A.probe.gravelDepth()} + cut ${A.probe.cylCutDepth()} exceeds the engine level ${A.probe.engineLevel()} — engGain goes negative`);
});

test("a pause at the redline does not carry the limiter hold clock across the resume (#6886 row 9)", async () => {
  const { GameAudio: A, release, ctxTime } = boot();
  A.init(); await release(); A.startEngine();
  const at = () => A.setEngine(0.99, 0, false, 0.95, 8, {});
  at();
  ctxTime(0.3); at();
  assert.ok(A.probe.limiterHeld() > 0, "precondition: the top-gear cut is being held");
  A.stopEngine();
  ctxTime(30);                 // a long pause on the same ctx clock
  A.startEngine();
  at();
  assert.ok(A.probe.limiterDepth() > 0, "resuming at the redline gets the limiter chop again");
  assert.equal(A.probe.limiterHeld(), 0, "the hold clock restarts at resume");
});

// ── #7717: engine voice — auto limiter, synth blip, synth rivals on the tune ──

test("auto box: no limiter chop in the 0.1-0.2 s before an upshift; manual and top gear keep it (#7717)", async () => {
  // naturalGear upshifts just past gearHi(g), so rev > 0.985 below top gear in
  // AUTO is only ever the instant before a shift — a buzz, not a cue.
  const A = await sampleEngine();
  for (let v = 0.99; v <= 1.0001; v += 0.0025) {
    const rev = (v * 15000 - 5000) / 10000;   // rpmFor at v·gearHi(7), as game.js's revFrac reads it
    A.setEngine(Math.max(rev, 0.986), 0, false, 0.9, 7, { manual: false });
    assert.equal(A.probe.limiterDepth(), 0, `auto 7th at ${v.toFixed(4)}·gearHi(7) chops`);
  }
  A.setEngine(0.99, 0, false, 0.9, 7, { manual: true });
  assert.ok(A.probe.limiterDepth() > 0, "manual 7th at the redline is the shift cue: it chops");
  A.setEngine(0.99, 0, false, 0.9, 7, {});
  assert.ok(A.probe.limiterDepth() > 0, "a feed with no gearbox flag (replay, grid) keeps the cut");
  A.setEngine(0.99, 0, false, 0.95, 8, { manual: false });
  assert.ok(A.probe.limiterDepth() > 0, "auto top gear still gets its burst");
});

test("synth fallback: a downshift blips the note like the sample core does (#7717)", () => {
  const A = synthEngine();
  const frame = () => { A.setEngine(0.6, 0, false, 0.5, 4, {}); return A.probe.fundamentalHz(); };
  frame();
  const steady = frame();
  A.shift(false);
  const blipped = frame();
  assert.ok(blipped > steady * 1.02, `after shift(false) the synth aim ${blipped} Hz sits above ${steady} Hz`);
});

test("synth rivals follow the player's PITCH trim (#7717)", () => {
  const row = [{ lat: 0, arc: 4, rev: 0.6, approach: 0, slot: 0 }];
  const X = synthEngine();
  X.setTune({ pitch: 1 });   // 0.6 is TUNE_RANGE's floor, so measure from 1
  X.setRivals(row);
  const base = X.rivalState()[0].hz;
  const Y = synthEngine();
  Y.setTune({ pitch: 0.6 });
  Y.setRivals(row);
  const scaled = Y.rivalState()[0].hz;
  assert.ok(base > 0, "precondition: a synth rival voice sings");
  assert.ok(Math.abs(scaled / base - 0.6) < 0.01, `rival Hz ${scaled} / ${base} should be 0.6`);
  const Z = synthEngine();
  Z.setTune({ pitch: 1, idle: 1, curve: 1, revRange: 2 });
  Z.setRivals(row);
  const want = base * (95 + 0.6 * 700 * 2) / (95 + 0.6 * 700 * X.tune().revRange);
  assert.ok(Math.abs(Z.rivalState()[0].hz / want - 1) < 0.01, "and the REV RANGE trim, like the player's synth");
});

test("GameAudioSignal.audio() reads the live global at call time", () => {
  const signalSrc = fs.readFileSync(path.join(ROOT, "js/audio/signal.js"), "utf8");
  function bootSignal(setup) {
    const sb = { Math, Object, WeakMap };
    sb.window = sb;
    const v = vm.createContext(sb);
    vm.runInContext(signalSrc, v, { filename: absSrc("js/audio/signal.js") });
    if (setup) vm.runInContext(setup, v, { filename: absSrc("js/audio/signal.js") });
    return { audio: vm.runInContext("GameAudioSignal.audio", v, { filename: absSrc("js/audio/signal.js") }), v };
  }
  assert.equal(bootSignal().audio(), null, "GameAudio absent");
  const stub = bootSignal("GameAudio = { _stub: true, profile: () => 'stub' };");
  assert.equal(stub.audio()._stub, true);
  assert.equal(stub.audio().profile(), "stub");
  const real = bootSignal("GameAudio = { profile: () => 'real' };");
  assert.equal(real.audio().profile(), "real");
  const swapped = bootSignal("GameAudio = { tag: 'a' };");
  assert.equal(swapped.audio().tag, "a");
  vm.runInContext("GameAudio = { tag: 'b' };", swapped.v, { filename: absSrc("js/audio/signal.js") });
  assert.equal(swapped.audio().tag, "b", "replacement visible on next call, not cached");
});

// ---------------------------------------------------------------------------
// Circuit reverb (#9272 m2): the venue mapping, the generated impulse response
// and its cache, and the send/return aims. Pinned on engine.js before the venue
// half moved out into its own module; it must pass unchanged on both sides of that
// carve. Its own lean harness (v-prefixed) so the IR builds are observable.
const vRead = (f) => fs.readFileSync(path.join(ROOT, f), "utf8").replace(/^const\b/gm, "var");
const V_ENGINE = ["js/core/mat4.js", "js/audio/tone-model.js", "js/audio/signal.js", "js/audio/soundtrack.js",
  "js/audio/radio-fx.js", "js/audio/kerb-rumble.js", "js/audio/mix-duck.js", "js/audio/cues.js", "js/audio/venue.js", "js/audio/engine-ctx.js", "js/ui/platform-session.js"];
const V_SR = 8000;

function vParam(v) {
  const p = { value: v, aims: [],
    setTargetAtTime(x, t, tau) { p.aims.push([x, t, tau]); p.value = x; },
    setValueAtTime(x) { p.value = x; }, linearRampToValueAtTime(x) { p.value = x; },
    exponentialRampToValueAtTime(x) { p.value = x; }, cancelScheduledValues() {}, cancelAndHoldAtTime() {} };
  return p;
}
function vNode(kind) {
  const n = { kind, outs: [], connect(t) { n.outs.push(t); return t; }, disconnect() {}, start() {}, stop() {},
    gain: vParam(1), frequency: vParam(440), detune: vParam(0), Q: vParam(1), playbackRate: vParam(1), pan: vParam(0), buffer: null };
  return n;
}

function vBoot() {
  const contexts = [];
  const vMk = () => {
    const c = { currentTime: 0, state: "running", sampleRate: V_SR, destination: vNode("dest"), convolvers: [], irBuilds: [], gains: [],
      createGain: () => { const n = vNode("gain"); c.gains.push(n); return n; }, createBiquadFilter: () => vNode("biquad"), createOscillator: () => vNode("osc"),
      createWaveShaper: () => vNode("shaper"), createBufferSource: () => vNode("src"), createStereoPanner: () => vNode("panner"),
      createAnalyser: () => vNode("analyser"),
      createConvolver: () => { const n = vNode("convolver"); c.convolvers.push(n); return n; },
      createDynamicsCompressor: () => Object.assign(vNode("comp"), { threshold: vParam(0), knee: vParam(0), ratio: vParam(0), attack: vParam(0), release: vParam(0) }),
      createConstantSource: () => Object.assign(vNode("const"), { offset: vParam(0) }),
      createBuffer: (ch, len, sr) => {
        const b = { sampleRate: sr, length: len, duration: len / sr, numberOfChannels: ch, getChannelData: () => new Float32Array(len) };
        if (ch === 2) c.irBuilds.push(b);   // the only stereo buffer the engine builds is a venue IR
        return b;
      },
      decodeAudioData: (_ab, _res, rej) => { const e = new Error("offline"); if (rej) rej(e); return Promise.reject(e); },
      resume: () => Promise.resolve(), suspend: () => Promise.resolve(), close: () => { c.state = "closed"; return Promise.resolve(); } };
    contexts.push(c);
    return c;
  };
  const vLayer = () => ({ attach() {}, detach() {}, setMix() {}, silence() {}, sprayAhead: () => 0, idle() {} });
  const sb = { Math, console, Object, Array, Number, String, JSON, Map, Set, WeakMap, Promise, Date, Error,
    parseFloat, parseInt, isFinite, Float32Array, Symbol,
    Log: { info() {}, warn() {}, debug() {}, error() {} },
    document: { addEventListener() {}, hidden: false }, addEventListener() {}, removeEventListener() {},
    setTimeout, clearTimeout, navigator: {}, AudioContext: function () { return vMk(); },
    fetch: () => Promise.reject(new Error("offline")),
    ErsLayer: vLayer(), CrowdAudio: vLayer(), RivalAudio: vLayer() };
  sb.window = sb;
  const v = vm.createContext(sb);
  const files = V_ENGINE.concat(["js/audio/engine.js"]);
  for (const f of files) vm.runInContext(vRead(f), v, { filename: absSrc(f) });
  return { A: vm.runInContext("GameAudio", v), contexts };
}
const vFlush = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };
// revSend → convolver → revReturn: find them by the wiring the engine builds.
function vReverb(c) {
  const conv = c.convolvers[c.convolvers.length - 1];
  const ret = conv && conv.outs[0];
  const send = conv && c.gains.find((g) => g.outs.includes(conv));
  return { conv, ret, send };
}
async function vStarted() {
  const b = vBoot();
  b.A.init(); await vFlush();
  b.A.startEngine();
  return b;
}

test("setVenue maps the definition to a venue before any context exists, without throwing", () => {
  const { A, contexts } = vBoot();
  assert.equal(A.setVenue({ street: true, theme: "green_day" }), "street", "street:true wins over theme");
  assert.equal(A.setVenue({ theme: "green_dusk" }), "green");
  assert.equal(A.setVenue({ theme: "desert_noon" }), "desert");
  assert.equal(A.setVenue({ theme: "street_night" }), "street");
  assert.equal(A.setVenue({ theme: "xgreen" }), "modern", "prefix match only");
  assert.equal(A.setVenue({ theme: 7 }), "modern");
  assert.equal(A.setVenue(null), "modern");
  assert.equal(contexts.length, 0, "no context was made by setVenue");
  assert.deepEqual({ ...A.venue() }, { name: "modern", level: 0, decay: 1.5 });
});

test("each venue's decay and its IR length, at the context's sample rate", async () => {
  const { A, contexts } = await vStarted();
  const c = contexts[0];
  const want = { street: 1.9, modern: 1.5, green: 0.9, desert: 1.1 };
  for (const [key, decay] of Object.entries(want)) {
    const def = key === "street" ? { street: true } : { theme: key };
    assert.equal(A.setVenue(def), key);
    assert.equal(A.venue().name, key);
    assert.equal(A.venue().decay, decay);
    assert.equal(vReverb(c).conv.buffer.length, Math.max(1, Math.floor(V_SR * decay)), key + " IR length");
    assert.equal(vReverb(c).conv.buffer.numberOfChannels, 2);
  }
});

test("the IR is built once per venue and reused; the convolver buffer is reassigned only on a change", async () => {
  const { A, contexts } = await vStarted();
  const c = contexts[0];
  const { conv } = vReverb(c);
  const startBuilds = c.irBuilds.length;
  assert.equal(startBuilds, 1, "startEngine built the default (modern) IR once");
  const modernIR = conv.buffer;
  A.setVenue({ street: true });
  const streetIR = conv.buffer;
  assert.notEqual(streetIR, modernIR);
  A.setVenue({ theme: "modern" });
  assert.equal(conv.buffer, modernIR, "modern comes back from the cache");
  A.setVenue({ street: true });
  assert.equal(conv.buffer, streetIR, "street comes back from the cache");
  A.setVenue({ street: true });
  assert.equal(c.irBuilds.length, 2, "two venues, two builds, however often they are set");
});

test("the return aims venue.level × SPACE trim × camera mix (tau 0.2) and the send opens (tau 0.05)", async () => {
  const { A, contexts } = await vStarted();
  const c = contexts[0];
  const { conv, ret } = vReverb(c);
  A.setTune({ reverb: 1 });
  A.setVenue({ street: true });
  assert.deepEqual(ret.gain.aims.at(-1).slice(), [0.3, 0, 0.2]);
  assert.equal(A.venue().level, 0.3);
  A.setTune({ reverb: 2 });
  assert.deepEqual(ret.gain.aims.at(-1).slice(), [0.6, 0, 0.2]);
  A.setVenue({ theme: "green" });
  assert.deepEqual(ret.gain.aims.at(-1).slice(), [0.2, 0, 0.2]);
  A.setLayer("reverb", false);
  assert.deepEqual(ret.gain.aims.at(-1).slice(), [0, 0, 0.2]);
  assert.equal(A.venue().level, 0);
  assert.ok(conv.buffer, "the IR stays assigned while SPACE is off");
});

test("SPACE off mutes the send that feeds the convolver, and on reopens it", async () => {
  const { A, contexts } = await vStarted();
  const { send } = vReverb(contexts[0]);
  assert.ok(send, "a gain feeds the convolver");
  A.setTune({ reverb: 1 });
  A.setVenue({ street: true });
  assert.deepEqual(send.gain.aims.at(-1).slice(), [1, 0, 0.05]);
  A.setLayer("reverb", false);
  assert.deepEqual(send.gain.aims.at(-1).slice(), [0, 0, 0.05]);
  A.setLayer("reverb", true);
  assert.deepEqual(send.gain.aims.at(-1).slice(), [1, 0, 0.05]);
});

test("a context rebuild drops the cached IRs: the new graph builds its own", async () => {
  const { A, contexts } = await vStarted();
  A.setVenue({ street: true });
  assert.equal(contexts[0].irBuilds.length, 2);
  const now = { v: 10000 };
  contexts[0].state = "interrupted";
  const realNow = Date.now; Date.now = () => now.v;
  try { A.init(); now.v += 1000; A.init(); } finally { Date.now = realNow; }
  await vFlush();
  assert.equal(contexts.length, 2, "exactly one rebuild");
  const c2 = contexts[1];
  assert.ok(c2.irBuilds.length >= 1, "the replacement context built a fresh IR");
  assert.equal(c2.irBuilds[0].length, Math.floor(V_SR * 1.9), "for the venue still selected (street)");
  assert.equal(vReverb(c2).conv.buffer, c2.irBuilds[0]);
  assert.equal(A.venue().name, "street");
});

// #9575 m2: the probe getters live under GameAudio.probe.*, and __apex.audio()
// reads them there. Its answer is pinned to the bytes it gave BEFORE the move
// (captured on 393a9e08), so the hook's names and values cannot drift.
const APEX_AUDIO_PIN = "{\"ok\":true,\"profile\":\"team\",\"profiles\":[\"team\",\"broadcast\",\"trackside\",\"cockpit\",\"v10\"],\"voice\":\"default\",\"voices\":[\"default\",\"Mercedes\",\"Ferrari\",\"Red Bull Ford\",\"Honda\",\"Audi\"],\"tune\":{\"pitch\":0.85,\"idle\":1,\"revRange\":1.3,\"curve\":1,\"detune\":0,\"brightness\":1,\"gravel\":1,\"sub\":0.25,\"limiter\":2.25,\"limRate\":0.8,\"limPitch\":0,\"boost\":1.12,\"boostPitch\":1,\"whine\":0.62,\"harvest\":1,\"wind\":1,\"screech\":1,\"brakes\":1,\"shift\":1,\"rivals\":1,\"reverb\":1,\"overrun\":1,\"engine\":1,\"kerb\":1,\"kerbPitch\":1,\"crowd\":1,\"weather\":1,\"impact\":1,\"alerts\":1,\"alertPitch\":1,\"menu\":1,\"menuPitch\":1},\"range\":{\"pitch\":[0.6,1.8],\"idle\":[0.5,1.6],\"revRange\":[0.2,4],\"curve\":[0.4,2.5],\"detune\":[0,4],\"brightness\":[0.3,2.5],\"gravel\":[0,4],\"sub\":[0,4],\"limiter\":[0,3],\"limRate\":[0.4,3],\"limPitch\":[0,4],\"boost\":[0,4],\"boostPitch\":[0,4],\"whine\":[0,4],\"harvest\":[0,4],\"wind\":[0,4],\"screech\":[0,4],\"brakes\":[0,4],\"shift\":[0,3],\"rivals\":[0,4],\"reverb\":[0,4],\"overrun\":[0,4],\"engine\":[0,2],\"kerb\":[0,2],\"kerbPitch\":[0.5,2],\"crowd\":[0,2],\"weather\":[0,2],\"impact\":[0,2],\"alerts\":[0,2],\"alertPitch\":[0.5,2],\"menu\":[0,2],\"menuPitch\":[0.5,2]},\"defaults\":{\"pitch\":0.85,\"idle\":1,\"revRange\":1.3,\"curve\":1,\"detune\":0,\"brightness\":1,\"gravel\":1,\"sub\":0.25,\"limiter\":2.25,\"limRate\":0.8,\"limPitch\":0,\"boost\":1.12,\"boostPitch\":1,\"whine\":0.62,\"harvest\":1,\"wind\":1,\"screech\":1,\"brakes\":1,\"shift\":1,\"rivals\":1,\"reverb\":1,\"overrun\":1,\"engine\":1,\"kerb\":1,\"kerbPitch\":1,\"crowd\":1,\"weather\":1,\"impact\":1,\"alerts\":1,\"alertPitch\":1,\"menu\":1,\"menuPitch\":1},\"layers\":{\"whine\":true,\"harvest\":true,\"ers\":true,\"wind\":true,\"limiter\":true,\"screech\":true,\"sub\":true,\"gravel\":true,\"brakes\":true,\"rivals\":true,\"reverb\":true,\"overrun\":true,\"kerb\":true,\"crowd\":true,\"weather\":true},\"rate\":0.6205326400000001,\"limiterDepth\":0,\"windLevel\":0.028890625000000003,\"gravelDepth\":0.015707999999999993,\"brakeLevel\":0,\"wastegate\":{\"fired\":0,\"pullT\":0},\"debug\":{\"contextState\":\"running\",\"samplesReady\":true,\"usingSamples\":true,\"engineOn\":true,\"voice\":\"default\",\"limSwing\":0,\"surfSched\":0,\"loop\":{\"s\":0,\"e\":2,\"win\":[0,2]}}}";
function apexOn(vctx) {
  vctx.CamModes = { CAM_MODES: [{ id: "chase" }, { id: "cockpit" }] };
  vctx.LightTune = { TUNE_DEFS: [], LT: {} };
  vctx.AgentView = { create: () => ({}) };
  for (const f of ["js/physics/consts.js", "js/agent/apex-net.js", "js/agent/agent-race.js", "js/agent/apex-cam.js",
    "js/agent/apex-track.js", "js/agent/apex-lobby.js", "js/agent/apex.js"])
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), vctx, { filename: absSrc(f) });
  return vm.runInContext("ApexApi", vctx).create({ track: {} });
}
test("__apex.audio() reads the same readout through GameAudio.probe as it did top-level (#9575)", async () => {
  const { GameAudio: A, release, vctx } = boot();
  A.init(); await release(); A.startEngine();
  A.setEngine(0.8, 1, false, 0.9, 6); A.setSkid(0.5);
  assert.equal(JSON.stringify(apexOn(vctx).audio()), APEX_AUDIO_PIN);
});
test("the documented trio debug/rate/centroidHz are thin aliases that read through probe (#9575)", () => {
  const A = boot().GameAudio;
  for (const k of ["debug", "rate", "centroidHz"]) {
    const real = A.probe[k], mark = { k };
    A.probe[k] = () => mark;
    try { assert.equal(A[k](), mark, k + " reads GameAudio.probe." + k); } finally { A.probe[k] = real; }
  }
  const moved = Object.keys(A.probe).filter((k) => !["debug", "rate", "centroidHz"].includes(k) && k in A);
  assert.deepEqual(moved, [], "no other probe getter is left top-level");
});

test("kerb, weather and engine trims reach separate audio targets at a fixed speed", async () => {
  const A = await sampleEngine();
  const frame = () => {
    A.setEngine(0.5, 0, false, 0.5, 4, { onKerb: true, wet: true });
    return A.kerbSpray();
  };
  const base = frame();
  assert.ok(base.kerb > 0 && base.spray > 0);
  A.setTune({ kerb: 0.5, kerbPitch: 1.5, weather: 0.5 });
  const changed = frame();
  assert.equal(changed.kerbRate, base.kerbRate);
  assert.equal(changed.kerbHz, base.kerbHz * 1.5);
  assert.ok(Math.abs(changed.kerb * 2 - base.kerb) < 0.00002);
  assert.ok(Math.abs(changed.spray * 2 - base.spray) < 0.00002);
  A.setLayer("weather", false);
  assert.equal(frame().spray, 0);
  assert.equal(frame().kerb, changed.kerb);
  A.setLayer("kerb", false);
  assert.equal(frame().kerb, 0);
  A.setTune({ engine: 0 });
  frame();
  assert.equal(A.probe.engineLevel(), 0);
});

// #16306: an F2, F3 or GT car replays in its own gear, revs and voice, and idles in it on the grid.
const { handling: CLASS_DRIVES } = await import("../../car-studio/handling.mjs");
const V_TOP = 90, IDLE = 5000, REDLINE = 15000;
function liveClassStep(c, drive, v) { c.speed = v; c.gear = drive.autoGear(c, V_TOP); c.rpm = drive.rpm(c, V_TOP, IDLE, REDLINE); return c; }
const revFrac = (rpm) => Math.max(0, Math.min(1, (rpm - IDLE) / (REDLINE - IDLE)));
const f1Gear = (v) => Math.min(8, 1 + Math.floor(v / 12)), f1Rpm = (g, v) => Math.max(IDLE, Math.min(REDLINE, REDLINE * v / (12 * g)));
const cars4 = () => ({ drive: (c) => c.cls || null, manual: () => false });

for (const [id, drive] of Object.entries(CLASS_DRIVES)) test(`${id}: a replay has the live gear, revs and voice at every speed of a pull (#16306)`, async () => {
  const live = await neutralEngine(), replay = await neutralEngine();
  const a = { gear: 1 }, top = drive.high(6, V_TOP);
  for (let v = 2; v < top; v += 0.5) {
    liveClassStep(a, drive, v);
    const me = { speed: v, rpm: 0, gear: 8, energy: 1, throttleDemand: 1, cls: drive }, rival = { speed: v, rpm: 0, gear: 8, cls: drive }, f1 = { speed: v, rpm: 0 };
    replay.feedReplayScrub(me, true, [me, rival, f1], f1Gear, f1Rpm, null, () => false, () => V_TOP, cars4());
    assert.ok(Math.abs(me.rpm - a.rpm) < 1e-9, `${v} m/s: replay ${me.rpm} rpm, live ${a.rpm} in gear ${a.gear}`);
    assert.equal(rival.rpm, me.rpm, "a rival in the same class too");
    assert.equal(f1.rpm, f1Rpm(f1Gear(v), v), "an F1 car keeps the F1 gearbox");
    assert.equal(me.gear, 8, "the paused car's own gear is not touched");
    live.setEngine(revFrac(a.rpm), 0, false, v / V_TOP, a.gear, { slip: 1, ax: 0, energy: 1, throttle: 1, powertrain: drive, spool: 1, manual: false, vTop: V_TOP });
    assert.ok(Math.abs(live.rate() - replay.rate()) < 1e-9, `${v} m/s: pitch ${replay.rate()} live ${live.rate()}`);
  }
});

for (const [id, drive] of Object.entries(CLASS_DRIVES)) test(`${id}: slowing down, the replay differs from live only inside the 4% a taller gear is held, by one gear (#16306)`, async () => {
  const replay = await neutralEngine();
  const a = { gear: 6 }; let held = 0, n = 0;
  for (let v = drive.high(6, V_TOP); v > 1; v -= 0.05, n++) {
    liveClassStep(a, drive, v);
    const me = { speed: v, rpm: 0, gear: 8, energy: 1, throttleDemand: 0, cls: drive };
    replay.feedReplayScrub(me, true, [me], f1Gear, f1Rpm, null, () => false, () => V_TOP, cars4());
    const g = drive.gear(v, V_TOP);
    const replayRpm = me.rpm;
    if (g === a.gear) {
      assert.ok(Math.abs(replayRpm - a.rpm) < 1e-9, `${v} m/s: replay ${replayRpm} rpm, live ${a.rpm}`);
      continue;
    }
    held++;
    assert.equal(a.gear, g + 1);
    assert.ok(v >= drive.high(g, V_TOP) * 0.96 && v <= drive.high(g, V_TOP) + 0.01, `${v}: outside the hold band`);
    const heldRpm = drive.rpm({ speed: v, gear: a.gear }, V_TOP, IDLE, REDLINE);
    const dropRpm = drive.rpm({ speed: v, gear: g }, V_TOP, IDLE, REDLINE);
    assert.ok(Math.abs(replayRpm - dropRpm) < 1e-9 || Math.abs(replayRpm - heldRpm) < 1e-9, `${v}: replay rpm ${replayRpm} is neither live nor one gear down`);
  }
  assert.ok(held > 0 && held / n < 0.15, `${id}: ${(100 * held / n).toFixed(1)}% of the speed range`);
});

test("the grid idle has the car's own voice: F2, F3 and GT sit below F1 by their pitch (#16306)", async () => {
  const idle = async (drive) => { const A = await neutralEngine(); A.setGridIdle({ rpm: 5000, gear: 1, energy: 1, tyreBaseMods: drive ? { drive } : null }, { soundOn: true, step: true }); return A.rate(); };
  const f1 = await idle(null);
  for (const d of Object.values(CLASS_DRIVES)) assert.ok(Math.abs(await idle(d) / f1 - d.pitch) < 1e-6, d.id);
});

test("an automatic car's replay has no limiter chop below top gear (#16306)", async () => {
  const chop = async (manual) => { const A = await neutralEngine(), me = { speed: 11.9, rpm: 0, energy: 1 };
    A.feedReplayScrub(me, true, [me], f1Gear, f1Rpm, null, () => false, () => V_TOP, { drive: () => null, manual: () => manual }); return A.probe.limiterDepth(); };
  assert.ok(!(await chop(false))); assert.ok(await chop(true));
});
