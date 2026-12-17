// audio-rebuild-contract.test.mjs — #7252: one rebuild = one signal.resetContext, one detach + one
// re-attach of each ctx-bound layer (Ers, Crowd, Rivals), and a battle cue cannot hold an old-clock `end`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { absSrc } from "../helpers/abs-src.mjs";
import fs from "node:fs"; import path from "node:path"; import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8").replace(/^const\b/gm, "var");
const param = (v) => ({ value: v, setTargetAtTime() {}, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, cancelScheduledValues() {} });
const node = () => ({ connect: (t) => t, disconnect() {}, start() {}, stop() {}, gain: param(1), frequency: param(440), detune: param(0), Q: param(1), playbackRate: param(1), pan: param(0) });
function boot() {
  const contexts = [];
  const mk = () => {
    const c = { currentTime: 0, state: "running", sampleRate: 8000, destination: node(),
      createGain: node, createBiquadFilter: node, createOscillator: node, createWaveShaper: node, createBufferSource: node,
      createDynamicsCompressor: () => Object.assign(node(), { threshold: param(0), knee: param(0), ratio: param(0), attack: param(0), release: param(0) }),
      createBuffer: (ch, len, sr) => ({ sampleRate: sr, length: len, duration: len / sr, numberOfChannels: ch, getChannelData: () => new Float32Array(len) }),
      decodeAudioData: (ab, res) => res({ duration: 1, length: 8000, sampleRate: 8000, numberOfChannels: 1, getChannelData: () => new Float32Array(8000) }),
      resume: () => Promise.resolve(), suspend: () => Promise.resolve(), close: () => { c.state = "closed"; return Promise.resolve(); } };
    contexts.push(c); return c;
  };
  const calls = { reset: 0 };
  const layer = (name) => { calls[name] = { attach: 0, detach: 0 }; return { attach() { calls[name].attach++; }, detach() { calls[name].detach++; }, setMix() {}, silence() {}, sprayAhead: () => 0, idle() {} }; };
  const sb = { Math, console, Object, Array, Number, String, JSON, Map, Set, WeakMap, Promise, Date, Error, parseFloat, parseInt, isFinite, Float32Array,
    Log: { info() {}, warn() {}, debug() {}, error() {} },
    document: { addEventListener() {}, hidden: false }, addEventListener() {}, removeEventListener() {},
    setTimeout, clearTimeout, navigator: {}, AudioContext: function () { return mk(); }, fetch: () => Promise.reject(new Error("offline")),
    ErsLayer: layer("ers"), CrowdAudio: layer("crowd"), RivalAudio: layer("rivals") };
  sb.window = sb;
  const v = vm.createContext(sb);
  sb.__calls = calls;
  for (const f of ["js/core/mat4.js", "js/audio/tone-model.js"]) vm.runInContext(read(f), v, { filename: absSrc(f) });
  // Count signal.resetContext by patching its source (the module is frozen).
  vm.runInContext(read("js/audio/signal.js").replace("resetContext() {", "resetContext() { __calls.reset++;"), v, { filename: absSrc("js/audio/signal.js") });
  for (const f of ["js/audio/soundtrack.js", "js/audio/radio-fx.js", "js/audio/kerb-rumble.js", "js/audio/mix-duck.js", "js/audio/cues.js", "js/audio/venue.js", "js/audio/engine-ctx.js", "js/ui/platform-session.js", "js/audio/engine.js"]) vm.runInContext(read(f), v, { filename: absSrc(f) });
  return { A: vm.runInContext("GameAudio", v), calls, contexts, v };
}
const flush = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };

test("one rebuild: resetContext once, each of Ers / Crowd / Rivals detached once and re-attached once", async () => {
  const { A, calls, contexts } = boot();
  A.init(); await flush();
  assert.equal(contexts.length, 1);
  const base = { reset: calls.reset, ers: { ...calls.ers }, crowd: { ...calls.crowd }, rivals: { ...calls.rivals } };
  const now = { v: 10000 }; // rebuild via the gesture path: stalled resume, then a later activation
  contexts[0].state = "interrupted";
  const realNow = Date.now; Date.now = () => now.v;
  try { A.init(); now.v += 1000; A.init(); } finally { Date.now = realNow; }
  assert.equal(contexts.length, 2, "exactly one rebuild");
  assert.equal(calls.reset - base.reset, 1, "resetContext once");
  for (const k of ["ers", "crowd", "rivals"]) {
    assert.equal(calls[k].detach - base[k].detach, 1, k + " detached once");
    assert.equal(calls[k].attach - base[k].attach, 1, k + " re-attached once");
  }
});

test("battle-earcon: busy() is false after a rebuild while a cue was active", async () => {
  const src = read("js/audio/battle-earcon.js");
  const sb = { Math, Number, Promise, Array, Set, Object, ArrayBuffer, DataView, document: { addEventListener() {}, getElementById: () => null, hidden: false }, window: { addEventListener() {} }, addEventListener() {} };
  const v = vm.createContext(sb); vm.runInContext(src, v, { filename: absSrc("js/audio/battle-earcon.js") });
  let gen = 1, t = 0;
  const audio = { ctxGen: () => gen, now: () => t, decodeClip: async () => ({ duration: 1 }), enabled: () => true, radioVoicesLive: () => 0,
    radioVoice: () => ({ end: 1e6, stop() {} }) };
  const svc = vm.runInContext("BattleEarcon", v).create(audio);
  assert.equal(await svc.prepare(), true);
  const k = "ahead:closing";
  assert.equal(svc.play(k, 1), true, "cue starts");
  assert.equal(svc.busy(), true);
  gen = 2; t = 0;   // rebuilt context: new generation, near-0 clock
  assert.equal(svc.busy(), false, "old-clock end no longer holds busy");
});

// #11006 (Gemini R10 Track 5).
// G351: a mid-race context rebuild with the SAMPLE core running must restart the engine. dropGraph() resets
//   samplesReady, so the restart takes the synth path, which builds no sub-octave osc; a sub-osc kept from the
//   closed context was start()ed again (InvalidStateError) and the engine stayed dead.
// G356: a NaN collision side pans to 0; setValueAtTime(NaN) throws in Web Audio.
// Harness below: nodes that behave like a closed context's, a strict AudioParam, the real rivals.js pool.
const unref = (fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return t; };
function bootStrict() {
  const contexts = [], pans = [];
  const mk = () => {
    const c = { currentTime: 0, state: "running", sampleRate: 8000 };
    // Web Audio: a non-finite param value throws TypeError; start() on a node of a closed context throws.
    const param = (v, log) => {
      const set = (x) => { if (!Number.isFinite(x)) throw new TypeError("non-finite AudioParam value"); if (log) log.push(x); };
      return { value: v, setTargetAtTime: set, setValueAtTime: set, linearRampToValueAtTime: set, exponentialRampToValueAtTime: set, cancelScheduledValues() {} };
    };
    const node = () => ({ connect: (t) => t, disconnect() {},
      start() { if (c.state === "closed") throw new Error("InvalidStateError: start() on a closed context's node"); }, stop() {},
      gain: param(1), frequency: param(440), detune: param(0), Q: param(1), playbackRate: param(1), pan: param(0, pans), loopStart: 0, loopEnd: 0 });
    Object.assign(c, { destination: node(),
      createGain: node, createBiquadFilter: node, createOscillator: node, createWaveShaper: node, createBufferSource: node, createStereoPanner: node,
      createConvolver: node,
      createDynamicsCompressor: () => Object.assign(node(), { threshold: param(0), knee: param(0), ratio: param(0), attack: param(0), release: param(0) }),
      createBuffer: (ch, len, sr) => ({ sampleRate: sr, length: len, duration: len / sr, numberOfChannels: ch, getChannelData: () => new Float32Array(len), copyToChannel() {} }),
      decodeAudioData: (ab, res) => res({ duration: 1, length: 8000, sampleRate: 8000, numberOfChannels: 1,
        getChannelData: () => Float32Array.from({ length: 8000 }, (_, i) => Math.sin(i * 2 * Math.PI / 80)) }),
      resume: () => Promise.resolve(), suspend: () => Promise.resolve(), close: () => { c.state = "closed"; return Promise.resolve(); } });
    contexts.push(c); return c;
  };
  const sb = { Math, console, Object, Array, Number, String, JSON, Map, Set, WeakMap, Promise, Date, Error, TypeError, parseFloat, parseInt, isFinite, Float32Array,
    Log: { info() {}, warn() {}, debug() {}, error() {} },
    document: { addEventListener() {}, hidden: false }, addEventListener() {}, removeEventListener() {},
    setTimeout: unref, clearTimeout, navigator: {}, AudioContext: function () { return mk(); },
    fetch: () => Promise.resolve({ ok: true, status: 200, arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)) }) };
  sb.window = sb; sb.globalThis = sb;
  const v = vm.createContext(sb);
  for (const f of ["js/core/mat4.js", "js/physics/consts.js", "js/audio/tone-model.js", "js/audio/signal.js", "js/audio/rivals.js",
    "js/audio/soundtrack.js", "js/audio/radio-fx.js", "js/audio/kerb-rumble.js", "js/audio/mix-duck.js", "js/audio/cues.js", "js/audio/venue.js",
    "js/audio/engine-ctx.js", "js/ui/platform-session.js", "js/audio/engine.js"]) vm.runInContext(read(f), v, { filename: absSrc(f) });
  return { A: vm.runInContext("GameAudio", v), R: vm.runInContext("RivalAudio", v), contexts, pans };
}
function rebuild(A, contexts) {   // the stalled-resume gesture path of audio-rebuild-contract.test.mjs
  const now = { v: 10000 };
  contexts[contexts.length - 1].state = "interrupted";
  const realNow = Date.now; Date.now = () => now.v;
  try { A.init(); now.v += 1000; A.init(); } finally { Date.now = realNow; }
}

test("G351: a rebuild with the sample core running restarts the engine without throwing", async () => {
  const { A, contexts } = bootStrict();
  A.init(); await flush();
  assert.equal(A.debug().samplesReady, true, "precondition: the engine sample decoded");
  A.startEngine();
  assert.equal(A.debug().usingSamples, true, "precondition: the sample core is running");
  assert.ok(A.probe.subHz() > 0, "precondition: the sample core built its sub-octave osc");
  assert.doesNotThrow(() => rebuild(A, contexts), "the rebuild's engine restart does not throw");
  assert.equal(contexts.length, 2, "exactly one rebuild");
  assert.equal(contexts[0].state, "closed");
  assert.equal(A.debug().engineOn, true, "the engine note is back on the new context");
  assert.equal(A.debug().usingSamples, false, "restarted on the synth voice until the samples reload");
  assert.equal(A.probe.subHz(), 0, "no sub-octave osc carried over from the closed context");
});

test("G356: a NaN collision side pans to 0 without throwing", async () => {
  const { A, R, pans } = bootStrict();
  A.init(); await flush();
  A.startEngine();
  assert.equal(A.debug().engineOn, true);
  assert.doesNotThrow(() => A.collision(0.8, false, NaN), "engine collision with a NaN side");
  assert.doesNotThrow(() => A.collision(0.8, true, "left"), "a non-numeric side is centred too");
  assert.ok(pans.every(Number.isFinite), "no non-finite pan reached a panner");
  pans.length = 0;
  let ok;
  assert.doesNotThrow(() => { ok = R.engineVoices.scheduleContact("bump", 0.8, NaN, 1, true); }, "rivals contact with a NaN pan");
  assert.equal(ok, true, "the contact still plays");
  assert.deepEqual(pans, [0], "centred");
});

// #11118: restoreGraph re-applies the tune / venue / duck only after the engine graph and music are rebuilt,
// and dropGraph nulls every node handle so no `if (node)` guard writes a node of the closed context.
test("#11118: restoreGraph re-applies context state after the graph rebuild; dropGraph nulls every node handle", () => {
  const src = fs.readFileSync(path.join(ROOT, "js/audio/engine.js"), "utf8");
  const restore = src.slice(src.indexOf("restoreGraph(snap) {"), src.indexOf("if (rainWanted) startRain();"));
  const at = (s) => { const i = restore.indexOf(s); assert.ok(i >= 0, "restoreGraph lost " + s); return i; };
  assert.ok(at("startEngineGraph()") < at("reapplyContextState()"), "the tune reached the old (null) engine nodes");
  assert.ok(at("reapplyContextState()") < at("soundtrack.resumeMusic("), "the duck ran before the music resumed");
  const drop = src.slice(src.indexOf("function dropGraph() {"), src.indexOf("setFieldArmed(false)", src.indexOf("function dropGraph() {")));
  const nulled = new Set((drop.match(/(?:^|[\s;])(\w+)(?= = )/g) || []).map((m) => m.trim().replace(/^;/, "")));
  for (const m of drop.matchAll(/(\w+(?: = \w+)+) = null/g)) for (const n of m[1].split(" = ")) nulled.add(n);
  for (const n of ["engA", "engGain", "limOsc", "whineOsc", "harvSrc", "lfo", "skidSrc", "windGain", "tiltEq", "gravOsc",
    "brakeSrc", "scrubGain", "lockFilter", "surfSrc", "kerbSrc", "spraySrc", "pitLimOsc", "cylCutGain", "engSrcIdle", "engGainIdle", "convolver", "revReturn"]) {
    assert.ok(nulled.has(n), "dropGraph keeps " + n + " across a rebuild");
  }
});

// #11118: GameAudioVenue.apply() never hands a convolver of another (closed) context a buffer built at this one's rate.
function venueWith(convolverCtx) {
  const v = vm.createContext({ Math, Map, Float32Array });
  vm.runInContext(read("js/audio/venue.js") + "\nthis.V = GameAudioVenue;", v, { filename: absSrc("js/audio/venue.js") });
  const ctx = { sampleRate: 8000, createBuffer: (ch, len, sr) => ({ sampleRate: sr, length: len, getChannelData: () => new Float32Array(len) }) };
  const gains = [];
  const gain = () => ({ value: 0, setTargetAtTime: (x) => gains.push(x) });
  const convolver = { context: convolverCtx === "same" ? ctx : convolverCtx, buffer: null };
  const host = { ctx: () => ctx, convolver: () => convolver, revReturn: () => ({ gain: gain() }), revSend: () => ({ gain: gain() }), wet: (l) => l, now: () => 0 };
  return { venue: v.V.create(host), convolver, gains };
}

test("#11118 venue: a convolver from another context gets no buffer and no gain move", () => {
  const { venue, convolver, gains } = venueWith({ sampleRate: 48000 });
  venue.setVenue({ theme: "green-hills" });
  assert.equal(convolver.buffer, null);
  assert.equal(gains.length, 0);
});

test("#11118 venue: a convolver of the live context gets the venue IR at its sample rate", () => {
  const { venue, convolver, gains } = venueWith("same");
  venue.setVenue({ theme: "green-hills" });
  assert.ok(convolver.buffer);
  assert.equal(convolver.buffer.sampleRate, 8000);
  assert.ok(gains.length >= 1);
});

// #13133: a tone-slider input runs venue.apply() and nameForTune() per event. m1: apply() with an
// unchanged venue re-aims neither reverb gain (a rebuild's fresh nodes still are). m2: no per-call copy.
function venueRig() {
  const v = vm.createContext({ Math, Map, Float32Array });
  vm.runInContext(read("js/audio/venue.js") + "\nthis.V = GameAudioVenue;", v, { filename: absSrc("js/audio/venue.js") });
  const ctx = { sampleRate: 8000, createBuffer: (ch, len, sr) => ({ sampleRate: sr, length: len, getChannelData: () => new Float32Array(len) }) };
  const calls = { ret: 0, send: 0 };
  const gainNode = (key) => ({ gain: { value: 0, setTargetAtTime: () => { calls[key]++; } } });
  const nodes = { ret: gainNode("ret"), send: gainNode("send") };
  let level = 1;
  const host = { ctx: () => ctx, convolver: () => ({ context: ctx, buffer: null }), revReturn: () => nodes.ret,
    revSend: () => nodes.send, wet: (l) => l * level, now: () => 0 };
  return { venue: v.V.create(host), calls, nodes, gainNode, setLevel: (x) => { level = x; } };
}

test("#13133 m1 venue: apply() twice with the same venue aims each reverb param once", () => {
  const { venue, calls } = venueRig();
  venue.setVenue({ street: true });
  venue.apply();
  venue.apply();
  assert.deepEqual(calls, { ret: 1, send: 1 });
});

test("#13133 m1 venue: a wet change, a venue change and a rebuilt graph still re-aim", () => {
  const rig = venueRig();
  rig.venue.setVenue({ street: true });
  rig.setLevel(0.5); rig.venue.apply();                 // wet moved, send stays 1
  assert.deepEqual(rig.calls, { ret: 2, send: 1 });
  rig.setLevel(0); rig.venue.apply();                   // SPACE off: return 0, send mutes
  assert.deepEqual(rig.calls, { ret: 3, send: 2 });
  rig.setLevel(1); rig.venue.setVenue({ theme: "green-hills" });
  assert.deepEqual(rig.calls, { ret: 4, send: 3 });
  rig.nodes.ret = rig.gainNode("ret"); rig.nodes.send = rig.gainNode("send");   // a context rebuild
  rig.venue.clearCache(); rig.venue.apply();
  assert.deepEqual(rig.calls, { ret: 5, send: 4 });
});

test("#13133 m2 tone-model: nameForTune makes no per-call copy of a profile", () => {
  const v = vm.createContext({});
  vm.runInContext(read("js/audio/tone-model.js") + "\nthis.T = GameAudioToneModel;", v, { filename: absSrc("js/audio/tone-model.js") });
  const T = v.T, names = Object.keys(T.SOUND_PROFILES);
  assert.ok(names.length >= 2, "need two profiles to exercise the search");
  const last = names[names.length - 1];
  const tune = Object.assign({}, T.TUNE_DEF, T.SOUND_PROFILES[last]);
  const toneKey = Object.keys(T.TUNE_DEF).find((k) => !T.MIX_KEYS.includes(k));
  const custom = Object.assign({}, tune, { [toneKey]: -12345 });
  // Count the context's own copy and key-list builtins, which the old body called per profile, per call.
  vm.runInContext(`this.n = { assign: 0, keys: 0 };
    { const a = Object.assign, k = Object.keys;
      Object.assign = function () { n.assign++; return a.apply(Object, arguments); };
      Object.keys = function (o) { n.keys++; return k(o); }; }`, v);
  let found, other;
  for (let i = 0; i < 50; i++) { found = T.nameForTune(tune, names[0]); other = T.nameForTune(custom, names[0]); }
  assert.equal(found, last);
  assert.equal(other, "custom");
  assert.deepEqual({ ...v.n }, { assign: 0, keys: 0 });
  // Semantics kept: the current name wins when it fits, a NaN tone value fits nothing, mix keys never count.
  assert.equal(T.nameForTune(tune, last), last);
  assert.equal(T.nameForTune(Object.assign({}, tune, { [toneKey]: NaN }), last), "custom");
  assert.equal(T.nameForTune(Object.assign({}, tune, { [T.MIX_KEYS[0]]: -999 }), last), last);
});
