/* audio-register-layer.test.mjs — GameAudio.registerLayer (#7116 / #7151).
 *
 * One registry. Crowd, ERS and rivals register hooks. Crowd no longer
 * replaces GameAudio.startEngine or stopEngine. Start/stop hooks run after
 * the engine's own work; a throwing hook does not skip the next layer.
 * Idle order stays rivals, crowd, ers, kerb, and an unregistered layer still
 * falls through to its global idle().
 *
 * Run: node --test tests/unit/audio-register-layer.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

const SIGNAL = "js/audio/signal.js";

/** Transitive predecessors from roster edge pairs [before, after]. */
function predecessorsOf(edges, file) {
  const direct = new Map();
  for (const [before, after] of edges) {
    if (!direct.has(after)) direct.set(after, new Set());
    direct.get(after).add(before);
  }
  const seen = new Set();
  const stack = [...(direct.get(file) || [])];
  while (stack.length) {
    const p = stack.pop();
    if (seen.has(p)) continue;
    seen.add(p);
    for (const q of direct.get(p) || []) stack.push(q);
  }
  return seen;
}

function rosterLazyAudioEdges() {
  const sb = { self: {} };
  const roster = "js/roster.js";
  vm.runInContext(read(roster), vm.createContext(sb), { filename: absSrc(roster) });
  return sb.self.ApexRoster.LAZY_AUDIO_EDGES;
}

/** Audio modules that call publishLayer while evaluating (not signal.js itself). */
function audioEvalPublishLayerFiles() {
  const dir = path.join(ROOT, "js/audio");
  const out = [];
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith(".js")) continue;
    const rel = `js/audio/${name}`;
    if (rel === SIGNAL) continue;
    const src = read(rel);
    if (!/publishLayer\s*\(/.test(src)) continue;
    if (/function\s+publishLayer\b/.test(src)) continue;
    out.push(rel);
  }
  return out.sort();
}

const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const CROWD = read("js/audio/crowd.js");

function param(v) {
  return {
    value: v,
    setTargetAtTime(x) { this.value = x; },
    setValueAtTime(x) { this.value = x; },
    linearRampToValueAtTime(x) { this.value = x; },
    exponentialRampToValueAtTime(x) { this.value = x; },
    cancelScheduledValues() {},
    cancelAndHoldAtTime() {},
  };
}
function node() {
  return {
    connect(t) { return t; }, disconnect() {}, start() {}, stop() {},
    gain: param(1), frequency: param(440), detune: param(0), Q: param(1),
    playbackRate: param(1), pan: param(0),
  };
}

// AudioHost (#7407 item 1 (a), batch #7934 m5): record the host each factory's create() receives.
const FACTORIES = ["GameAudioSignal", "GameAudioSoundtrack", "GameAudioMix", "GameAudioRadioFx"];
function wrapFactories(sb, seen) {
  for (const g of FACTORIES) {
    const mod = sb[g];   // a var global on the sandbox; frozen, so wrap a copy in its place
    const orig = mod.create;
    sb[g] = Object.assign({}, mod, { create(h, ...rest) { seen[g] = h; return orig.call(mod, h, ...rest); } });
  }
}

function boot(extra) {
  const timers = [];
  const calls = extra && extra.calls ? extra.calls : { idle: [] };
  const layer = (name) => ({
    attach() {}, detach() {}, silence() {}, setMix() {}, idle(on) { calls.idle.push(name + ":" + on); },
  });
  const sb = {
    Math, console, Object, Array, Number, String, JSON, Map, Set, WeakMap, Promise, Date, Error,
    parseFloat, parseInt, isFinite, Float32Array, Symbol,
    Log: { info() {}, warn() {}, debug() {}, error() {} },
    document: { addEventListener() {}, hidden: false },
    addEventListener() {}, removeEventListener() {},
    setTimeout(fn) { timers.push(fn); return timers.length; },
    clearTimeout(id) { if (id) timers[id - 1] = null; },
    navigator: {},
    AudioContext: function () {
      return {
        currentTime: 0, state: "running", sampleRate: 8000, destination: node(),
        createGain: node, createBiquadFilter: node, createOscillator: node, createWaveShaper: node,
        createBufferSource: node, createStereoPanner: node, createAnalyser: node, createConvolver: node,
        createDynamicsCompressor: () => Object.assign(node(), {
          threshold: param(0), knee: param(0), ratio: param(0), attack: param(0), release: param(0),
        }),
        createBuffer: (ch, len, sr) => ({
          sampleRate: sr, length: len, duration: len / sr, numberOfChannels: ch,
          getChannelData: () => new Float32Array(len),
        }),
        decodeAudioData: (_ab, res) => res({
          duration: 1, length: 8000, sampleRate: 8000, numberOfChannels: 1,
          getChannelData: () => new Float32Array(8000),
        }),
        resume: () => Promise.resolve(), suspend: () => Promise.resolve(), close: () => Promise.resolve(),
      };
    },
    fetch: () => Promise.reject(new Error("offline")),
    ErsLayer: layer("ers"), CrowdAudio: layer("crowd"), RivalAudio: layer("rivals"),
  };
  if (extra && extra.before) extra.before(sb);
  sb.window = sb;
  const v = vm.createContext(sb);
  const files = ["js/core/mat4.js", "js/audio/tone-model.js", "js/audio/signal.js", "js/audio/soundtrack.js",
    "js/audio/radio-fx.js", "js/audio/kerb-rumble.js", "js/audio/mix-duck.js", "js/audio/cues.js", "js/audio/venue.js", "js/audio/engine-ctx.js", "js/ui/platform-session.js", "js/audio/engine.js"];
  for (const f of files) {
    if (f === "js/audio/engine.js" && extra && extra.seen) wrapFactories(sb, extra.seen);
    vm.runInContext(read(f).replace(/^const\b/gm, "var"), v, { filename: absSrc(f) });
  }
  return {
    A: vm.runInContext("GameAudio", v),
    v,
    calls,
    flush() { const q = timers.splice(0); for (const fn of q) if (typeof fn === "function") fn(); },
  };
}

test("every eval-time publishLayer file has signal.js as a roster predecessor (#15987)", () => {
  const edges = rosterLazyAudioEdges();
  const missing = [];
  for (const file of audioEvalPublishLayerFiles()) {
    const preds = predecessorsOf(edges, file);
    if (!preds.has(SIGNAL)) missing.push(file);
  }
  assert.deepEqual(missing, [], "add LAZY_AUDIO_EDGES so signal.js runs before: " + missing.join(", "));
});

test("registerLayer is on the engine", () => {
  const { A } = boot();
  assert.equal(typeof A.registerLayer, "function");
  assert.equal(A.registerLayer("crowd", { order: 20, after: { start() {} } }), true);
  assert.equal(A.registerLayer("", {}), false);
});

test("after-start hooks run in order after the graph, and a throw does not skip the next layer", () => {
  const { A } = boot();
  A.init();
  const seq = [];
  A.registerLayer("rivals", { order: 10, after: { start() { seq.push(["rivals", A.debug().engineOn]); throw new Error("layer"); } } });
  A.registerLayer("ers", { order: 30, after: { start() { seq.push(["ers", A.debug().engineOn]); } } });
  A.registerLayer("crowd", { order: 20, after: { start() { seq.push(["crowd", A.debug().engineOn]); } } });
  assert.doesNotThrow(() => A.startEngine());
  assert.deepEqual(seq, [["rivals", true], ["crowd", true], ["ers", true]]);
});

test("the same name replaces its hooks, and stop hooks run after the engine is off", () => {
  const { A } = boot();
  A.init();
  const seq = [];
  A.registerLayer("crowd", { order: 20, after: { stop() { seq.push("old"); } } });
  A.registerLayer("crowd", { order: 20, after: { stop() { seq.push(["crowd", A.debug().engineOn]); } } });
  A.startEngine();
  A.stopEngine();
  assert.deepEqual(seq, [["crowd", false]]);
});

test("sfx before runs before the switch and after runs with the new value", () => {
  const { A } = boot();
  A.init();
  const seq = [];
  A.registerLayer("crowd", {
    order: 20,
    before: { sfxEnabled(b) { seq.push(["before", b]); } },
    after: { sfxEnabled(b) { seq.push(["after", b]); } },
  });
  A.setSfxEnabled(false);
  assert.deepEqual(seq, [["before", false], ["after", false]]);
});

test("idle stays rivals, crowd, ers and a registered hook replaces that global", () => {
  const { A, calls, flush } = boot();
  A.init();
  A.startEngine();
  calls.idle.length = 0;
  A.stopEngine();
  flush();
  assert.deepEqual(calls.idle, ["rivals:true", "crowd:true", "ers:true"]);
  calls.idle.length = 0;
  A.registerLayer("crowd", { order: 20, idle(on) { calls.idle.push("hook:" + on); } });
  A.startEngine();
  calls.idle.length = 0;
  A.stopEngine();
  flush();
  assert.deepEqual(calls.idle, ["rivals:true", "hook:true", "ers:true"]);
});

test("a layer that evaluated before the engine is adopted from the stub's queue, one row per name", () => {
  const seen = [];
  const { A, calls, flush } = boot({
    before(sb) {
      sb.GameAudio = { _stub: true };
      const v = vm.createContext(sb);
      vm.runInContext(read("js/audio/signal.js"), v, { filename: absSrc("js/audio/signal.js") });
      sb.GameAudioSignal.publishLayer("ers", { idle() { seen.push("stale"); } });
      sb.GameAudioSignal.publishLayer("ers", { order: 30, idle(on) { seen.push(on); } });
    },
  });
  A.init();
  A.startEngine();
  seen.length = 0;
  calls.idle.length = 0;
  A.stopEngine();
  flush();
  assert.deepEqual(seen, [true]);
  assert.deepEqual(calls.idle.filter((s) => s.startsWith("ers:")), [], "the adopted hook replaces ErsLayer.idle");
});

test("loading crowd.js does not replace GameAudio.startEngine", () => {
  const { A, v } = boot();
  const start = A.startEngine;
  const stop = A.stopEngine;
  vm.runInContext(CROWD.replace(/^const\b/gm, "var"), v, { filename: absSrc("js/audio/crowd.js") });
  assert.equal(A.startEngine, start);
  assert.equal(A.stopEngine, stop);
  assert.equal(typeof vm.runInContext("CrowdAudio", v).idle, "function");
});

// AudioHost (#7407 item 1 (a)): the engine hands ONE record to the four factories. Each keeps
// reading its own keys, so the record carries the union; its members are thunks or forwarders.
test("AudioHost: the four factories receive one record with every key they read", () => {
  const seen = {};
  boot({ seen });
  for (const n of FACTORIES) assert.ok(seen[n], n + ".create got a host");
  const host = seen.GameAudioSignal;
  for (const n of FACTORIES) assert.equal(seen[n], host, n + " shares the one record");
  const keys = [
    "context", "master", "sfxBus", "bus", "focusBus", "ctxGen", "now", "sfxOk", "oneShotOk", "enabled", "lowTier",
    "clamp01", "resumeRejected", "engineRunning", "sfxEnabled", "sfxVol",
    "soundtrackRadioDuck", "setSpotterDuck", "setVoiceFocusHold", "setVoiceFocusSpan",
  ];
  for (const k of keys) assert.equal(typeof host[k], "function", "host." + k);
});

test("AudioHost: the record follows the live context, buses, sfx switch and ctxGen across a rebuild", () => {
  const seen = {};
  const { A } = boot({ seen });
  const host = seen.GameAudioSignal;
  assert.equal(host.context(), null, "no context before init");
  A.init();
  assert.equal(host.context(), A.context());
  assert.equal(host.sfxBus(), A.sfxBus());
  assert.equal(host.bus(), A.sfxBus());
  assert.equal(host.ctxGen(), A.ctxGen());
  assert.equal(typeof host.lowTier(), "boolean");
  assert.equal(host.sfxEnabled(), true);
  A.setSfxEnabled(false);
  assert.equal(host.sfxEnabled(), false);
  assert.doesNotThrow(() => { host.setSpotterDuck(true); host.setSpotterDuck(false); host.soundtrackRadioDuck(false); });
  const gen0 = host.ctxGen(), ctx0 = host.context();
  A.initOffline({ seconds: 0.1 });
  assert.notEqual(host.context(), ctx0, "a rebuild moves the record to the new context");
  assert.equal(host.context(), A.context());
  assert.ok(host.ctxGen() > gen0, "ctxGen advances through the record");
});

test("AudioHost: registerLayer hands the record to a layer that takes one (replaces signal.js lastHost)", () => {
  const seen = {};
  const { A, v } = boot({ seen });
  const got = [];
  A.registerLayer("crowd", { order: 20, bindHost(h) { got.push(h); } });
  assert.equal(got.length, 1);
  assert.equal(got[0], seen.GameAudioSignal, "the same record the factories got");
  assert.equal(typeof v.GameAudioSignal.lastHost, "undefined", "no lastHost stash left");
});

// AudioHost (#7407 item 1 (c)): radio-voice registers a "radio-voice" layer at eval; the real
// engine's registerLayer hands its bindHost hook the same record the four factories got.
test("AudioHost: radio-voice takes the engine's one record through registerLayer", () => {
  const seen = {};
  const { A, v } = boot({ seen });
  const bound = [];
  const orig = A.registerLayer;
  vm.runInContext("GameAudio", v).registerLayer = (name, hooks) => {
    const take = hooks.bindHost;
    return orig(name, Object.assign({}, hooks, { bindHost(h) { bound.push([name, h]); take(h); } }));
  };
  v.window.speechSynthesis = null;
  vm.runInContext(read("js/audio/radio-voice.js").replace(/^const\b/gm, "var"), v, { filename: absSrc("js/audio/radio-voice.js") });
  assert.equal(bound.length, 1);
  assert.equal(bound[0][0], "radio-voice");
  assert.equal(bound[0][1], seen.GameAudioSignal, "the record the factories share");
  for (const k of ["context", "sfxBus", "ctxGen", "now", "lowTier"]) assert.equal(typeof bound[0][1][k], "function", k);
});

test("the engine idle reaches the kerb layer after rivals, crowd and ers (#13713)", () => {
  const { A, calls, flush } = boot();
  A.init();
  A.registerLayer("kerb", { idle(on) { calls.idle.push("kerb:" + on); } });
  A.startEngine();
  calls.idle.length = 0;
  A.stopEngine();
  flush();
  assert.deepEqual(calls.idle, ["rivals:true", "crowd:true", "ers:true", "kerb:true"]);
});

// KerbRumble on a fake context (#13713): the rattle loop, square mod and bias only reach the bus while a kerb sounds.
function bootKerb() {
  const mk = (kind) => {
    const n = {
      kind, output: null, connect(t) { n.output = t; return t; }, disconnect() { n.output = null; },
      start() {}, stop() {}, gain: param(1), frequency: param(440), Q: param(1), offset: param(0),
    };
    return n;
  };
  const ctx = {
    currentTime: 0, createGain: () => mk("gain"), createBiquadFilter: () => mk("biquad"),
    createOscillator: () => mk("osc"), createBufferSource: () => mk("src"), createConstantSource: () => mk("const"),
  };
  const sb = {
    Math, Object, Number,
    GameAudioSignal: {
      clamp01: (x) => Math.max(0, Math.min(1, +x || 0)),
      aim(node, target) { const p = node && node.gain ? node.gain : node; if (p) p.value = target; },
      audio: () => null,
    },
  };
  const v = vm.createContext(sb);
  vm.runInContext(read("js/audio/kerb-rumble.js"), v, { filename: absSrc("js/audio/kerb-rumble.js") });
  const K = vm.runInContext("KerbRumble", v);
  const bus = mk("bus");
  const hook = K.attach(ctx, bus, { loopNoise: () => ({}), noise() {} });
  return { K, ctx, bus, out: hook.gain };
}

test("KerbRumble: outGain joins the bus on kerb contact, leaves it once faded, and idle(on) unplugs it", () => {
  const { K, ctx, bus, out } = bootKerb();
  const frame = (dt, onKerb) => { ctx.currentTime += dt; K.update({ t: ctx.currentTime, dt, onKerb, speed01: 0.6, sfxOn: true }); };
  assert.equal(out.output, bus, "attach wires outGain to the bus (the critical-bus routing)");
  frame(0.02, false);
  assert.equal(out.output, null, "the first off-kerb frame unplugs it");
  frame(0.02, true);
  assert.equal(out.output, bus, "kerb contact plugs it before the gain opens");
  assert.equal(K.inspect().plugged, true);
  K.idle(true);
  assert.equal(out.output, null, "idle(true) disconnects outGain from the bus");
  assert.equal(K.inspect().plugged, false);
  K.idle(false);
  assert.equal(out.output, bus, "idle(false) reconnects it");
  frame(0.2, false);
  assert.equal(out.output, bus, "the fade tail stays on the bus");
  frame(0.4, false);
  assert.equal(out.output, null, "0.5 s after the last contact it unplugs");
  K.idle(true); K.idle(false);
  assert.equal(out.output, null, "a wake does not plug a kerb layer that was off");
  frame(0.02, true);
  assert.equal(out.output, bus, "the next kerb plugs it again");
});
