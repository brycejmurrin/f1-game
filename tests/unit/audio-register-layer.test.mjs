/* audio-register-layer.test.mjs — GameAudio.registerLayer (#7116 / #7151).
 *
 * One registry. Crowd, ERS and rivals register hooks. Crowd no longer
 * replaces GameAudio.startEngine or stopEngine. Start/stop hooks run after
 * the engine's own work; a throwing hook does not skip the next layer.
 * Idle order stays rivals, crowd, ers, and an unregistered layer still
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

const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const CROWD = read("js/audio/crowd.js");
const LAYER_KEY = Symbol.for("apex.audioLayer");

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
    "js/audio/radio-fx.js", "js/audio/mix-duck.js", "js/audio/cues.js", "js/ui/platform-session.js", "js/audio/engine.js"];
  for (const f of files) vm.runInContext(read(f).replace(/^const\b/gm, "var"), v, { filename: absSrc(f) });
  return {
    A: vm.runInContext("GameAudio", v),
    v,
    calls,
    flush() { const q = timers.splice(0); for (const fn of q) if (typeof fn === "function") fn(); },
  };
}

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

test("a layer that evaluated before the engine is adopted from its symbol", () => {
  const seen = [];
  const { A, calls, flush } = boot({
    before(sb) {
      const hooks = { order: 30, idle(on) { seen.push(on); } };
      Object.defineProperty(sb.ErsLayer, LAYER_KEY, { value: hooks });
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
