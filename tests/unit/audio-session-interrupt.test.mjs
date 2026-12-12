/* audio-session-interrupt.test.mjs — interrupted → running restores SFX without a gesture (#11116). */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const SRC = ["js/audio/tone-model.js", "js/audio/signal.js", "js/audio/soundtrack.js", "js/audio/radio-fx.js",
  "js/audio/mix-duck.js", "js/audio/cues.js", "js/audio/venue.js", "js/audio/engine-ctx.js", "js/audio/engine.js"]
  .map((file) => fs.readFileSync(path.join(ROOT, file), "utf8").replace(/^const\b/gm, "var")).join("\n");

function param(v) {
  return {
    value: v, sets: 0, lastTau: null,
    setTargetAtTime(x, _t, tau) { this.value = x; this.sets++; this.lastTau = tau; },
    setValueAtTime(x) { this.value = x; },
    cancelScheduledValues() {}, cancelAndHoldAtTime() {},
  };
}

function boot() {
  const gains = [];
  const contexts = [];
  let resumes = 0;
  const node = () => ({ connect: (t) => t, disconnect() {}, gain: param(1) });
  function makeCtx() {
    const ctx = {
      currentTime: 0, state: "running", sampleRate: 44100, destination: node(), onstatechange: null,
      createGain() { const g = node(); gains.push(g); return g; },
      createBiquadFilter: node, createOscillator: node, createBufferSource: node, createAnalyser: node,
      createWaveShaper: node, createConvolver: node, createStereoPanner: node,
      createDynamicsCompressor: () => Object.assign(node(), { threshold: param(0), knee: param(0), ratio: param(0), attack: param(0), release: param(0) }),
      createBuffer: (ch, len, sr) => ({ sampleRate: sr, length: len, getChannelData: () => new Float32Array(len) }),
      decodeAudioData: () => {},
      resume: () => { resumes++; ctx.state = "running"; return Promise.resolve(); },
      close: () => { ctx.state = "closed"; return Promise.resolve(); },
    };
    contexts.push(ctx);
    return ctx;
  }
  const sb = {
    Math, console, Object, Array, Number, String, JSON, Map, Set, WeakMap, Promise, Date, Error,
    parseFloat, parseInt, isFinite, Float32Array,
    Log: { info() {}, warn() {}, debug() {}, error() {} },
    document: { addEventListener() {}, hidden: false },
    addEventListener() {}, removeEventListener() {},
    setTimeout: (fn, ms) => setTimeout(fn, ms || 0), clearTimeout,
    navigator: { userActivation: null, mediaDevices: { addEventListener() {}, removeEventListener() {} } },
    AudioContext: function () { return makeCtx(); },
    fetch: () => new Promise(() => {}),
  };
  sb.window = sb;
  const v = vm.createContext(sb);
  vm.runInContext(SRC, v, { filename: absSrc("js/audio/engine.js") });
  const A = vm.runInContext("GameAudio", v);
  return { A, contexts, gains, resumes: () => resumes };
}

const DUCK_LIN = 10 ** (-8 / 20);
const near = (a, b, m) => assert.ok(Math.abs(a - b) < 0.02, m + ` (${a} vs ${b})`);

test("interrupted → running with no radio duck restores SFX and resume() without a gesture", () => {
  const { A, contexts, gains, resumes } = boot();
  A.init();
  const ctx = contexts[0];
  assert.ok(gains.length >= 2, "master + sfxBus");
  const bus = gains[1];
  near(bus.gain.value, 1, "precondition: unducked");
  const r0 = resumes();
  ctx.state = "interrupted";
  ctx.onstatechange();
  assert.equal(resumes(), r0 + 1, "visible interrupt asks ctx.resume() without a user gesture");
  near(bus.gain.value, 1, "interrupt releases any SFX duck");
  ctx.state = "running";
  ctx.onstatechange();
  near(bus.gain.value, 1, "running after Spotify-style interrupt keeps SFX audible");
  assert.equal(A.probe.mixDuck().on, false);
});

test("interrupted → running after radio duck re-latches only while the line is on air", () => {
  const { A, contexts, gains } = boot();
  A.init();
  const ctx = contexts[0];
  const bus = gains[1];
  A.setRadioDuck(true);
  near(bus.gain.value, DUCK_LIN, "precondition");
  ctx.state = "interrupted";
  ctx.onstatechange();
  near(bus.gain.value, 1, "interrupt frees SFX");
  ctx.state = "running";
  ctx.onstatechange();
  near(bus.gain.value, DUCK_LIN, "radio hold re-latches on running");
});