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

// ---- #13572 the Monaco tunnel send (js/audio/tunnel-send.js): arc lookup, crossfade curve, camera weighting,
// circuits without a tunnel unchanged, and the layer aiming its one graph per frame. Block-scoped so its
// helpers never collide with this file's.
{
const TUNNEL_SRC = fs.readFileSync(path.join(ROOT, "js/audio/tunnel-send.js"), "utf8");
const CIRCUITS = path.join(ROOT, "js/circuits");

function param(v) {
  const p = {
    value: v, targets: [],
    setTargetAtTime(x, at, tau) { p.value = x; p.targets.push({ x, at, tau }); },
    setValueAtTime(x) { p.value = x; },
    linearRampToValueAtTime(x) { p.value = x; },
    exponentialRampToValueAtTime(x) { p.value = x; },
    cancelScheduledValues() {},
  };
  return p;
}

function fakeContext() {
  const made = { gain: 0, convolver: 0, delay: 0, biquad: 0, source: 0 };
  const nodes = [];
  const node = (extra) => { const n = Object.assign({ edges: [], connect(to) { n.edges.push(to); return to; },
    disconnect(to) { n.edges = to ? n.edges.filter((e) => e !== to) : []; } }, extra); nodes.push(n); return n; };
  const ctx = {
    sampleRate: 8000, currentTime: 0, made,
    createGain() { made.gain++; return node({ gain: param(1) }); },
    createBiquadFilter() { made.biquad++; return node({ type: "", frequency: param(350), Q: param(1), gain: param(0) }); },
    createConvolver() { made.convolver++; return node({ buffer: null }); },
    createDelay() { made.delay++; return node({ delayTime: param(0) }); },
    createBufferSource() { made.source++; return node({ buffer: null, start() {}, stop() {} }); },
    createBuffer(ch, len) { const d = []; for (let i = 0; i < ch; i++) d.push(new Float32Array(len)); return { getChannelData: (i) => d[i] }; },
  };
  ctx.made = made; ctx.node = node; ctx.nodes = nodes;
  return ctx;
}

function load(opts = {}) {
  const ctx = fakeContext();
  const layers = {};
  const ga = { registerLayer(name, hooks) { layers[name] = hooks; return true; } };
  const timers = new Map(); let tid = 0;
  const sandbox = { GameAudioSignal: { publishLayer: ga.registerLayer }, Math, Number, WeakMap, Object,
    setTimeout: (fn, ms) => { timers.set(++tid, { fn, ms }); return tid; }, clearTimeout: (id) => { timers.delete(id); } };
  /** Run every timer due within `ms`. */
  const fade = (ms = 600) => { ctx.currentTime += ms / 1000; for (const [id, t] of [...timers]) if (t.ms <= ms) { timers.delete(id); t.fn(); } };
  vm.createContext(sandbox);
  vm.runInContext(TUNNEL_SRC + "\nthis.GameAudioTunnel = GameAudioTunnel;", sandbox, { filename: absSrc("js/audio/tunnel-send.js") });
  const T = sandbox.GameAudioTunnel;
  const buses = { sfx: ctx.node({}), master: ctx.node({}) };
  const live = { ctx };
  const host = { context: () => live.ctx, sfxBus: () => buses.sfx, master: () => buses.master, now: () => live.ctx.currentTime, lowTier: () => !!opts.phone };
  layers.tunnel.bindHost(host);
  return { T, ctx, hooks: layers.tunnel, buses, timers, fade, live };
}

function circuitDefs() {
  const defs = [];
  for (const f of fs.readdirSync(CIRCUITS).filter((n) => n.endsWith(".js"))) {
    const window = { TrackDefs: [] };
    const sb = { window, Math, Object, Array, Number, console };
    vm.createContext(sb);
    try { vm.runInContext(fs.readFileSync(path.join(CIRCUITS, f), "utf8"), sb, { filename: absSrc("js/circuits/" + f) }); } catch (e) { continue; }
    for (const d of window.TrackDefs) if (d && d.id) defs.push(d);
  }
  return defs;
}

const MONACO = circuitDefs().find((d) => d.id === "monaco");

test("Monaco marks its tunnel arc: the measured bore (racing fractions)", () => {
  const { T } = load();
  assert.ok(MONACO, "monaco def loads");
  const r = T.ranges(MONACO);
  assert.equal(r.length, 1);
  assert.equal(r[0].start, 0.449);
  assert.equal(r[0].end, 0.524);
});

test("arc lookup: inside, both portals inclusive, outside, lap wrap", () => {
  const { T } = load();
  const r = T.ranges(MONACO);
  assert.equal(T.inTunnel(r, 0.49), true, "inside");
  assert.equal(T.inTunnel(r, 0.449), true, "entry portal");
  assert.equal(T.inTunnel(r, 0.524), true, "exit portal");
  assert.equal(T.inTunnel(r, 0.4489), false, "just before entry");
  assert.equal(T.inTunnel(r, 0.5241), false, "just past exit");
  assert.equal(T.inTunnel(r, 0.1), false, "outside");
  assert.equal(T.inTunnel(r, 1.49), true, "a second lap's fraction wraps");
  assert.equal(T.inTunnel(r, NaN), false);
  assert.equal(T.inTunnel([], 0.49), false);
});

test("crossfade gain curve: equal power, clamped, monotonic", () => {
  const { T } = load();
  assert.equal(T.crossfade(0), 0);
  assert.equal(T.crossfade(1), 1);
  assert.ok(Math.abs(T.crossfade(0.5) - Math.SQRT1_2) < 1e-12, "half way is -3 dB");
  assert.equal(T.crossfade(-2), 0);
  assert.equal(T.crossfade(3), 1);
  let prev = -1;
  for (let x = 0; x <= 1.0001; x += 0.05) { const g = T.crossfade(x); assert.ok(g >= prev); prev = g; }
});

test("camera mix weighting: onboard hears most, TV least, unknown is chase", () => {
  const { T } = load();
  assert.ok(T.camWeight("onboard") > T.camWeight("chase"));
  assert.ok(T.camWeight("chase") > T.camWeight("tv"));
  assert.equal(T.camWeight("nonsense"), T.camWeight("chase"));
  assert.equal(T.camWeight(undefined), T.camWeight("chase"));
  assert.equal(T.wetGain(1, "onboard", false), T.WET);
  assert.ok(T.wetGain(1, "onboard", false) > T.wetGain(1, "tv", false));
  assert.equal(T.wetGain(0, "onboard", false), 0, "no effect outside the arc");
});

test("circuits without a tunnel stay unchanged: no ranges, no nodes, no gain", () => {
  const defs = circuitDefs();
  assert.ok(defs.length > 10, "the circuit defs load");
  for (const d of defs) {
    if (d.id === "monaco") continue;
    const { T, ctx, hooks } = load();
    assert.deepEqual(Array.from(T.ranges(d)), [], d.id);
    T.setDef(d);
    T.bind({ state: "race", paused: false, track: { total: 5000 }, player: { s: 2500 } });
    hooks.after.setEngine();
    const made = Object.values(ctx.made).reduce((a, b) => a + b, 0);
    assert.equal(made, 0, `${d.id} builds no tunnel nodes`);
    assert.equal(T.inspect().wet, 0, d.id);
  }
});

function frames(hooks, ctx, n, dt = 1 / 60) { for (let i = 0; i < n; i++) { ctx.currentTime += dt; hooks.after.setEngine(); } }
const raceG = (s, total = 1000) => ({ state: "race", paused: false, track: { total }, player: { s } });

test("layer: taps the SFX bus into master, crossfades in over the portal, one whoosh on exit", () => {
  const { T, ctx, hooks, buses } = load();
  const G = raceG(100);
  T.setDef(MONACO); T.bind(G); T.setCamera("onboard");
  frames(hooks, ctx, 3);
  assert.equal(T.inspect().inside, false);
  assert.equal(T.inspect().wet, 0, "open air: no tunnel send");
  assert.equal(ctx.made.convolver, 1, "desktop builds one convolver");
  assert.equal(buses.sfx.edges.length, 1, "the SFX bus feeds the tunnel input");
  assert.ok(buses.master.edges.length === 0, "nothing is tapped from master (no loop)");

  G.player.s = 440; frames(hooks, ctx, 1);   // drive up to the portal (a big jump would read as a teleport)
  assert.equal(T.inspect().wet, 0, "just short of the portal: nothing");
  G.player.s = 452; frames(hooks, ctx, 1);
  assert.equal(T.inspect().inside, true);
  const first = T.inspect().wet;
  assert.ok(first > 0 && first < T.WET, "entry portal: the crossfade has started, not jumped");
  frames(hooks, ctx, 30);
  const onboard = T.inspect().wet;
  assert.ok(Math.abs(onboard - T.WET) < 1e-9, "fully enclosed after the crossfade");

  T.setCamera("tv"); frames(hooks, ctx, 1);
  assert.ok(T.inspect().wet < onboard, "TV cams get less");
  T.setCamera("onboard"); frames(hooks, ctx, 1);

  const built = ctx.made.gain + ctx.made.biquad + ctx.made.convolver + ctx.made.delay;
  frames(hooks, ctx, 60);
  assert.equal(ctx.made.gain + ctx.made.biquad + ctx.made.convolver + ctx.made.delay, built, "no per-frame node allocation");

  G.player.s = 515; frames(hooks, ctx, 1);
  const sources = ctx.made.source;
  G.player.s = 527; frames(hooks, ctx, 1);
  assert.equal(ctx.made.source, sources + 1, "one exit whoosh");
  frames(hooks, ctx, 30);
  assert.equal(ctx.made.source, sources + 1, "whoosh fires once per exit");
  assert.equal(T.inspect().wet, 0, "back to open air");
});

test("SFX off silences the send and cuts a whoosh in flight; a teleport out plays no whoosh", () => {
  const { T, ctx, hooks } = load();
  const G = raceG(460);
  T.setDef(MONACO); T.bind(G);
  frames(hooks, ctx, 40);
  G.player.s = 515; frames(hooks, ctx, 1);
  G.player.s = 527; frames(hooks, ctx, 1);
  hooks.before.sfxEnabled(false); hooks.after.sfxEnabled(false); frames(hooks, ctx, 1);
  assert.equal(T.inspect().wet, 0);
  hooks.before.sfxEnabled(true);
  G.player.s = 470; frames(hooks, ctx, 40);
  assert.ok(T.inspect().wet > 0);
  const sources = ctx.made.source;
  G.player.s = 50; frames(hooks, ctx, 1);   // a respawn, not a drive out of the portal
  assert.equal(ctx.made.source, sources, "no whoosh on a teleport");
  assert.equal(T.inspect().wet, 0, "and the send snaps off");
  G.state = "results"; G.player.s = 470; frames(hooks, ctx, 10);
  assert.equal(T.inspect().wet, 0, "outside a live race: silent");
});

test("a rebuilt SFX bus drops the old tap edge; a new context rebuilds the graph once", () => {
  const { T, ctx, hooks, buses } = load();
  T.setDef(MONACO); T.bind(raceG(470));
  frames(hooks, ctx, 2);
  const old = buses.sfx;
  buses.sfx = ctx.node({});
  frames(hooks, ctx, 2);
  assert.equal(old.edges.length, 0, "old bus disconnected from the tunnel input");
  assert.equal(buses.sfx.edges.length, 1);
  assert.equal(ctx.made.convolver, 1, "same context: no rebuild");
});

test("phones build the filtered delay pair with a stable feedback loop", () => {
  const { T, ctx, hooks } = load({ phone: true });
  T.setDef(MONACO); T.bind(raceG(480));
  frames(hooks, ctx, 30);
  assert.equal(ctx.made.convolver, 0);
  assert.equal(ctx.made.delay, 2);
  assert.equal(T.inspect().phone, true);
  assert.ok(T.inspect().wet > 0, "the delay pair is fed (SFX bus tap, no venue send needed)");
  assert.ok(2 * T.FB < 1, "both taps sum into one feedback gain: loop gain stays under 1");
});

// #15228: the graph used to stay wired between the SFX bus and master on every later circuit and in the menus.
const NO_TUNNEL = { id: "elsewhere" };
const into = (ctx, to) => ctx.nodes.filter((n) => n.edges.includes(to)).length;
for (const phone of [false, true]) {
  const kind = phone ? "phone" : "desktop";
  const race = () => {
    const r = load({ phone });
    r.T.setDef(MONACO); r.T.bind(raceG(480)); frames(r.hooks, r.ctx, 30);
    assert.ok(r.T.inspect().wet > 0, "precondition: the tunnel sounds");
    assert.equal(r.buses.sfx.edges.length, 1, "precondition: tapped");
    assert.equal(into(r.ctx, r.buses.master), 1, "precondition: returned to master");
    return r;
  };

  test(`#15228 ${kind}: a circuit without a tunnel drops the whole graph once the fade is over`, () => {
    const { T, ctx, hooks, buses, fade } = race();
    T.setDef(NO_TUNNEL);
    assert.equal(T.inspect().wet, 0, "fading");
    assert.equal(into(ctx, buses.master), 1, "not cut before the fade");
    fade();
    assert.equal(buses.sfx.edges.length, 0, "no edge from the SFX bus");
    assert.equal(into(ctx, buses.master), 0, "no edge to master");
    assert.equal(ctx.nodes.reduce((n, x) => n + x.edges.length, 0), 0, "no edge left inside either (the phone delay loop)");
    assert.equal(T.inspect().attached, false);
    T.setDef(MONACO); frames(hooks, ctx, 30);
    assert.ok(T.inspect().wet > 0, "a second Monaco race sounds again");
    assert.equal(buses.sfx.edges.length, 1);
  });

  test(`#15228 ${kind}: stop + idle unplugs the kept graph, waking plugs the same one back`, () => {
    const { T, ctx, hooks, buses } = race();
    const convolvers = ctx.made.convolver, delays = ctx.made.delay;
    hooks.after.stop(); hooks.idle(true);
    assert.equal(buses.sfx.edges.length, 0, "no edge from the SFX bus");
    assert.equal(into(ctx, buses.master), 0, "no edge to master");
    assert.equal(into(ctx, buses.sfx), 0, "nor the whoosh to the bus");
    frames(hooks, ctx, 5);
    assert.equal(buses.sfx.edges.length, 0, "an update while the engine is off does not plug it back");
    hooks.idle(false); frames(hooks, ctx, 30);
    assert.ok(T.inspect().wet > 0, "a second Monaco race sounds again");
    assert.equal(buses.sfx.edges.length, 1);
    assert.equal(into(ctx, buses.master), 1);
    assert.deepEqual([ctx.made.convolver, ctx.made.delay], [convolvers, delays], "no rebuild");
  });
}

test("#15228: back to Monaco inside the fade keeps the graph; waking on another circuit leaves it unplugged", () => {
  const { T, ctx, hooks, buses, timers, fade } = load();
  T.setDef(MONACO); T.bind(raceG(480)); frames(hooks, ctx, 30);
  T.setDef(NO_TUNNEL); T.setDef(MONACO);
  assert.equal(timers.size, 0, "the pending drop is cancelled");
  frames(hooks, ctx, 30);
  assert.ok(T.inspect().wet > 0);
  assert.equal(ctx.made.convolver, 1, "same graph");
  hooks.idle(true); T.setDef(NO_TUNNEL); hooks.idle(false);
  assert.equal(buses.sfx.edges.length, 0, "not plugged back for a circuit without a tunnel");
  fade();
  assert.equal(T.inspect().attached, false);
});

test("#15228: a context rebuild while idled wakes one graph on the new context, none on the old", () => {
  const { T, ctx, hooks, buses, live } = load();
  T.setDef(MONACO); T.bind(raceG(480)); frames(hooks, ctx, 30);
  const old = { ...buses }, next = fakeContext();
  live.ctx = next; buses.sfx = next.node({}); buses.master = next.node({});
  hooks.idle(true); hooks.idle(false); frames(hooks, next, 30);
  assert.equal(old.sfx.edges.length, 0, "the old bus feeds nothing");
  assert.equal(into(ctx, old.master), 0, "nothing returns to the old master");
  assert.equal(next.made.convolver, 1, "one graph on the new context");
  assert.equal(into(next, buses.master), 1);
  assert.ok(T.inspect().wet > 0);
});

test("#15620 A5: the engine start builds the tunnel graph, so the first race frame builds nothing", () => {
  const { T, ctx, hooks, buses } = load();
  const made = () => Object.values(ctx.made).reduce((a, b) => a + b, 0);
  hooks.idle(true); T.setDef(MONACO); T.bind(raceG(100));
  assert.equal(made(), 0, "picking Monaco with the engine off builds nothing");
  hooks.idle(false);
  const built = made();
  assert.ok(built > 0 && T.inspect().attached, "built at race entry");
  assert.equal(T.inspect().wet, 0, "and silent");
  assert.equal(buses.sfx.edges.length, 1);
  frames(hooks, ctx, 3);
  assert.equal(made(), built, "no node or source in the first race frames");
  const dry = load();
  dry.hooks.idle(true); dry.T.setDef(NO_TUNNEL); dry.hooks.idle(false);
  assert.equal(dry.T.inspect().attached, false, "a circuit without a tunnel builds none");
});

test("#15228: the engine idles the tunnel layer with the others", async () => {
  const { A } = boot();
  const seen = [];
  A.registerLayer("tunnel", { idle: (on) => seen.push(on) });
  A.init(); await flush();
  A.startEngine();
  assert.deepEqual(seen, [true, false], "idle at context creation (engine off), awake at race entry");
  A.stopEngine();
  await new Promise((r) => setTimeout(r, 600));
  assert.deepEqual(seen, [true, false, true], "idle once the stop fades are over");
});

test("venue.js hands the tunnel its def and the camera kind", () => {
  const VENUE = fs.readFileSync(path.join(ROOT, "js/audio/venue.js"), "utf8");
  const calls = [];
  const sb = { Math, Map, Object,
    GameAudioTunnel: { setDef: (d) => calls.push(["def", d.id]), setCamera: (k) => calls.push(["cam", k]) },
    GameAudioSignal: { audio: () => ({ cameraMix: () => ({ kind: "onboard" }) }) } };
  sb.globalThis = sb;
  vm.createContext(sb);
  vm.runInContext(VENUE + "\nthis.V = GameAudioVenue;", sb, { filename: absSrc("js/audio/venue.js") });
  const v = sb.V.create({ ctx: () => null, convolver: () => null, revSend: () => null, revReturn: () => null, wet: () => 0, now: () => 0 });
  v.setVenue(MONACO);
  assert.deepEqual(calls, [["def", "monaco"], ["cam", "onboard"]]);
});
}
