/* radio-squelch.test.mjs — the engineer squelch's noise buffer and bursts, pinned.
 *
 * #9273 m2 carves the squelch buffer generation out of js/audio/radio-voice.js.
 * This file pins what an engineer line actually builds on the AudioContext:
 * the noise buffer (channels, length, sample rate, every sample under a seeded
 * Math.random), the band-pass pool, and each burst's gain envelope and source
 * start/stop. The pin must pass unchanged before and after the move.
 *
 * Run: node --test tests/unit/radio-squelch.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { withM4 } from "../helpers/mat4-vm.mjs";
import { ROOT } from "../helpers/root.mjs";

const read = (p) => readFileSync(join(ROOT, p), "utf8");
const FILES = ["js/audio/radio-fx.js", "js/audio/radio-squelch.js", "js/audio/radio-voice.js"];

function fnv(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(16).padStart(8, "0");
}
function seededMath(seed) {
  let a = seed >>> 0;
  const random = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return Object.assign(Object.create(Math), { random });
}

/** A recording AudioContext: every graph op lands in `trace` as one string. */
function recordingAudio(trace, { sampleRate = 44100 } = {}) {
  let n = 0;
  const param = (id, name) => ({
    _v: 0,
    get value() { return this._v; },
    set value(v) { this._v = v; trace.push(`${id}.${name}=${v}`); },
    cancelScheduledValues: (t) => trace.push(`${id}.${name}.cancel@${t}`),
    setValueAtTime: (v, t) => trace.push(`${id}.${name}.set ${v}@${t}`),
    linearRampToValueAtTime: (v, t) => trace.push(`${id}.${name}.lin ${v}@${t}`),
    exponentialRampToValueAtTime: (v, t) => trace.push(`${id}.${name}.exp ${v}@${t}`),
  });
  const actx = {
    currentTime: 0, sampleRate, state: "running", destination: { id: "dest" }, buffers: [],
    createBiquadFilter() {
      const id = "filt" + (++n);
      trace.push(`new ${id}`);
      const f = { id, type: "", frequency: param(id, "freq"), Q: param(id, "Q"),
        connect: (to) => { trace.push(`${id}->${to.id}`); return to; }, disconnect: () => trace.push(`${id} x`) };
      return f;
    },
    createGain() {
      const id = "gain" + (++n);
      trace.push(`new ${id}`);
      return { id, gain: param(id, "gain"),
        connect: (to) => { trace.push(`${id}->${to.id}`); return to; }, disconnect: () => trace.push(`${id} x`) };
    },
    createBufferSource() {
      const id = "src" + (++n);
      trace.push(`new ${id}`);
      const s = { id, buffer: null,
        connect: (to) => { trace.push(`${id}->${to.id} buf=${actx.buffers.indexOf(s.buffer)}`); return to; },
        disconnect: () => trace.push(`${id} x`),
        start: (t) => trace.push(`${id}.start@${t}`), stop: (t) => trace.push(`${id}.stop@${t}`) };
      return s;
    },
    createBuffer(ch, len, sr) {
      const data = new Float32Array(len);
      const b = { id: "buf" + actx.buffers.length, sampleRate: sr, length: len, numberOfChannels: ch, data,
        getChannelData: (i) => { trace.push(`buf.getChannelData(${i})`); return data; } };
      actx.buffers.push(b);
      trace.push(`createBuffer(${ch}, ${len}, ${sr})`);
      return b;
    },
  };
  return actx;
}

function load({ seed = 7, mobile = false, sampleRate } = {}) {
  const trace = [];
  const timers = new Map();
  let serial = 0, time = 0;
  const ctx = vm.createContext({ Math: seededMath(seed), JSON, Object, Array, Number, String, Set, Float32Array, console,
    setTimeout: (fn, delay = 0) => { const id = ++serial; timers.set(id, { fn, at: time + Math.max(0, delay) }); return id; },
    clearTimeout: (id) => timers.delete(id) });
  seedLog(ctx);
  const synth = { getVoices: () => [], speak() {}, cancel() {}, resume() {} };
  ctx.window = { speechSynthesis: synth, SpeechSynthesisUtterance: function (t) { this.text = t; } };
  vm.runInContext(read("js/audio/signal.js"), ctx, { filename: absSrc("js/audio/signal.js") });
  // The real noise builder (seeded Math above); lowTier stays a seam for the pool size.
  ctx.GameAudioSignal = { lowTier: () => mobile, noiseBuffer: vm.runInContext("GameAudioSignal", ctx).noiseBuffer };
  ctx.GameAudio = { setRadioDuck() {} };
  withM4(ctx);
  for (const f of FILES) vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  const actx = recordingAudio(trace, { sampleRate });
  ctx.window.RadioSquelchCtx = actx;
  const RV = vm.runInContext("RadioVoice", ctx);
  const saved = new Map([["radioVoice", true], ["volRadio", 0.8]]);
  const G = { soundOn: true, state: "race", store: { get: (k, d) => (saved.has(k) ? saved.get(k) : d), set: (k, v) => saved.set(k, v) } };
  function advance(until) {
    for (let i = 0; ; i++) {
      assert.ok(i < 200, "timer queue settles");
      const next = [...timers].filter(([, v]) => v.at <= until).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
      if (!next) break;
      time = next[1].at; actx.currentTime = time / 1000;
      timers.delete(next[0]); next[1].fn();
    }
    time = until; actx.currentTime = time / 1000;
  }
  return { v: RV.create(G), actx, trace, advance };
}

function run(opts) {
  const { v, actx, trace, advance } = load(opts);
  assert.equal(v.say("BOX BOX BOX", 3, "info"), true);
  advance(0);
  const s1 = v.debug().squelch;
  advance(10000);
  assert.equal(v.say("TYRES AT 50%, PUSH NOW", 3, "info"), true);
  advance(10000);
  const s2 = v.debug().squelch;
  advance(20000);
  v.stop();
  return { actx, trace, s1, s2, pool: v.debug().squelch.pool };
}

test("PIN: the squelch noise buffer — one channel, 0.12 s, every sample under a seeded Math.random", () => {
  const { actx } = run({ seed: 7 });
  assert.equal(actx.buffers.length, 1, "one noise buffer, reused by every burst");
  const b = actx.buffers[0];
  assert.equal(b.numberOfChannels, 1);
  assert.equal(b.sampleRate, 44100);
  assert.equal(b.length, Math.ceil(44100 * 0.12));
  for (const x of b.data) assert.ok(x >= -1 && x < 1);
  assert.equal(fnv(Array.from(b.data, (x) => x.toFixed(6)).join(",")), "bda946ad");
  const other = run({ seed: 7, sampleRate: 48000 }).actx.buffers[0];
  assert.equal(other.length, Math.ceil(48000 * 0.12), "length follows the context's sample rate");
  assert.equal(other.sampleRate, 48000);
});

test("recorded pack: mic-close at PCM start plus clip length (#11018)", () => {
  const CLIP_S = 1.4;
  const DECODE_MS = 1500;
  const sixWords = "one two three four five six";
  const timers = new Map();
  let serial = 0;
  let time = 0;
  const sources = [];
  const ctx = vm.createContext({
    Math: seededMath(7), JSON, Object, Array, Number, String, Set, Float32Array, console,
    setTimeout: (fn, delay = 0) => {
      const id = ++serial;
      timers.set(id, { fn, at: time + Math.max(0, delay) });
      return id;
    },
    clearTimeout: (id) => timers.delete(id),
    performance: { now: () => time },
    Date: { now: () => time },
  });
  seedLog(ctx);
  const synth = { getVoices: () => [], speak() {}, cancel() {}, resume() {} };
  ctx.window = { speechSynthesis: synth, SpeechSynthesisUtterance: function (t) { this.text = t; }, performance: ctx.performance };
  ctx.GameAudio = { setRadioDuck() {} };
  vm.runInContext(`globalThis.__packStub = {
    stop() {}, remaining() { return 0; }, ensure() {}, ready() { return true; }, debug() { return {}; },
    plan() { return { seq: [{ k: "a" }], secs: ${CLIP_S} }; },
    speak(_id, _text, opt) {
      setTimeout(() => { if (opt && opt.onStart) opt.onStart(); }, ${DECODE_MS});
      return true;
    },
  };`, ctx, { filename: absSrc("tests/unit/radio-squelch.test.mjs") });
  ctx.VoicePack = vm.runInContext("({ create: () => globalThis.__packStub, packFor: (id) => id, choices: () => [] })", ctx,
    { filename: absSrc("tests/unit/radio-squelch.test.mjs") });
  vm.runInContext(read("js/audio/signal.js"), ctx, { filename: absSrc("js/audio/signal.js") });
  ctx.GameAudioSignal = { lowTier: () => false, noiseBuffer: vm.runInContext("GameAudioSignal", ctx, { filename: absSrc("js/audio/signal.js") }).noiseBuffer };
  withM4(ctx);
  for (const f of FILES) vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  const trace = [];
  const actx = recordingAudio(trace, { sampleRate: 44100 });
  const source = actx.createBufferSource;
  actx.createBufferSource = function () {
    const s = source.call(actx);
    sources.push(s);
    return s;
  };
  ctx.window.RadioSquelchCtx = actx;
  function advance(until) {
    let count = 0;
    for (;;) {
      const next = [...timers].filter(([, v]) => v.at <= until)
        .sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
      if (!next) break;
      assert.ok(++count < 100, "timer queue settles");
      time = next[1].at; actx.currentTime = time / 1000;
      timers.delete(next[0]); next[1].fn();
    }
    time = until; actx.currentTime = time / 1000;
  }
  const G = {
    soundOn: true, state: "race",
    store: { get: (k, d) => (k === "radioVoice" ? true : k === "radioPack" ? true : k === "volRadio" ? 0.8 : d), set() {} },
  };
  const RV = vm.runInContext("RadioVoice", ctx, { filename: absSrc("js/audio/radio-voice.js") });
  const est = RV.estimate(sixWords, 1);
  const v = RV.create(G);
  assert.equal(v.say(sixWords, 3, "info"), true);
  assert.equal(v.debug().squelch, null);
  advance(DECODE_MS);
  const sq = v.debug().squelch;
  const closeAt = DECODE_MS + CLIP_S * 1000;
  advance(Math.round(est * 1000));
  const firedBeforeClipEnd = sq.fired.includes("close");
  advance(closeAt);
  assert.deepEqual({
    estBand: est > 2.4 && est < 2.6,
    armed: !!(sq && sq.play),
    atClose: sq && sq.atClose,
    firedBeforeClipEnd,
    firedAtEnd: sq.fired.includes("close"),
  }, {
    estBand: true,
    armed: true,
    atClose: CLIP_S,
    firedBeforeClipEnd: false,
    firedAtEnd: true,
  });
});

test("recorded pack: squelch close waits out courtesy lead after a fast decode (#11018)", () => {
  const CLIP_S = 1.4;
  const LEAD_MS = 425;
  const DECODE_MS = 100;
  const timers = new Map();
  let serial = 0;
  let time = 0;
  const ctx = vm.createContext({
    Math: seededMath(7), JSON, Object, Array, Number, String, Set, Float32Array, console,
    setTimeout: (fn, delay = 0) => {
      const id = ++serial;
      timers.set(id, { fn, at: time + Math.max(0, delay) });
      return id;
    },
    clearTimeout: (id) => timers.delete(id),
    performance: { now: () => time },
    Date: { now: () => time },
  });
  seedLog(ctx);
  ctx.window = { speechSynthesis: { getVoices: () => [], speak() {}, cancel() {}, resume() {} }, SpeechSynthesisUtterance: function (t) { this.text = t; }, performance: ctx.performance };
  ctx.GameAudio = { setRadioDuck() {} };
  vm.runInContext(`globalThis.__packStub = {
    stop() {}, remaining() { return 0; }, ensure() {}, ready() { return true; }, debug() { return {}; },
    plan() { return { seq: [{ k: "a" }], secs: ${CLIP_S} }; },
    speak(_id, _text, opt) {
      setTimeout(() => { if (opt && opt.onStart) opt.onStart(); }, ${DECODE_MS});
      return true;
    },
  };`, ctx, { filename: absSrc("tests/unit/radio-squelch.test.mjs") });
  ctx.VoicePack = vm.runInContext("({ create: () => globalThis.__packStub, packFor: (id) => id, choices: () => [] })", ctx,
    { filename: absSrc("tests/unit/radio-squelch.test.mjs") });
  vm.runInContext(read("js/audio/signal.js"), ctx, { filename: absSrc("js/audio/signal.js") });
  ctx.GameAudioSignal = { lowTier: () => false, noiseBuffer: vm.runInContext("GameAudioSignal", ctx, { filename: absSrc("js/audio/signal.js") }).noiseBuffer };
  withM4(ctx);
  for (const f of FILES) vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  const trace = [];
  const actx = recordingAudio(trace, { sampleRate: 44100 });
  ctx.window.RadioSquelchCtx = actx;
  function advance(until) {
    for (;;) {
      const next = [...timers].filter(([, v]) => v.at <= until).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
      if (!next) break;
      time = next[1].at; actx.currentTime = time / 1000;
      timers.delete(next[0]); next[1].fn();
    }
    time = until; actx.currentTime = time / 1000;
  }
  const G = { soundOn: true, state: "race", store: { get: (k, d) => (k === "radioVoice" ? true : k === "radioPack" ? true : k === "volRadio" ? 0.8 : d), set() {} } };
  const v = vm.runInContext("RadioVoice", ctx, { filename: absSrc("js/audio/radio-voice.js") }).create(G);
  assert.equal(v.say("BOX BOX BOX", 3, "info", 0.425), true);
  advance(DECODE_MS);
  const remainLead = LEAD_MS - DECODE_MS;
  const closeAt = DECODE_MS + remainLead + CLIP_S * 1000;
  advance(closeAt - 1);
  assert.equal(v.debug().squelch.fired.includes("close"), false);
  advance(closeAt);
  assert.equal(v.debug().squelch.fired.includes("close"), true);
});

test("PIN: the squelch graph trace — pool, band, envelope and source timing for two engineer lines", () => {
  const { trace, s1, s2, pool } = run({ seed: 7 });
  assert.equal(JSON.stringify([s1.fired, s2.fired]), JSON.stringify([["open", "close"], ["open", "close"]]));
  assert.equal(pool, 2);
  assert.equal(fnv(trace.join("\n")), "2275d5d2", trace.join("\n"));
  const lite = run({ seed: 7, mobile: true });
  assert.equal(lite.pool, 1, "a phone gets the one-voice pool");
  assert.equal(fnv(lite.trace.join("\n")), "d58c5bb2", lite.trace.join("\n"));
});

test("#13105 m1: a suspended context starts no squelch source (its clock is still; bursts would fire on resume)", () => {
  const { v, actx, trace, advance } = load({ seed: 7 });
  actx.state = "suspended";
  assert.equal(v.say("BOX BOX BOX", 3, "info"), true);
  advance(10000);
  assert.deepEqual(trace.filter((l) => /\.start@/.test(l)), [], "no source started on a suspended context");
  actx.state = "running";
  assert.equal(v.say("TYRES AT 50%, PUSH NOW", 3, "info"), true);
  advance(20000);
  assert.ok(trace.some((l) => /\.start@/.test(l)), "control: a running context does start the squelch");
  v.stop();
});
