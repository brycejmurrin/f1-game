/* audio-decode-toggle-10875.test.mjs — #10875 G073 and G077.
 *
 * G073: engine.js, radio-fx.js and soundtrack.js pass callbacks to
 * decodeAudioData and drop the promise it also returns. A buffer the
 * browser cannot decode rejects that promise; with no .catch it is an
 * unhandled rejection. voice-pack.js codecs() keeps the promise and
 * falls back. Each site here must do the same: the load still fails
 * closed (synth voice, a rejected clip, the next track) and nothing
 * rejects unhandled.
 *
 * G077: panel.js listens for `toggle` on #audioset-inner. A toggle event
 * does not bubble, so the parent hears it only in the capture phase.
 * Opening a fold must still scroll its body into view.
 *
 * Run: node --test tests/unit/audio-decode-toggle-10875.test.mjs
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { makeDom } from "../helpers/mini-dom.mjs";
import { seedDom } from "../helpers/seed-dom.mjs";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

const AUDIO_FILES = [
  "js/core/mat4.js",
  "js/audio/tone-model.js",
  "js/audio/signal.js",
  "js/audio/soundtrack.js",
  "js/audio/radio-fx.js",
  "js/audio/kerb-rumble.js",
  "js/audio/mix-duck.js",
  "js/audio/cues.js",
  "js/audio/venue.js",
  "js/audio/engine-ctx.js",
  "js/ui/platform-session.js",
  "js/audio/engine.js",
];

function readSrc(rel) {
  return fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/^const\b/gm, "var");
}

function badBuffer(tag) {
  const ab = new ArrayBuffer(8);
  ab._url = tag;
  return ab;
}

function bootAudio() {
  const warns = [];
  const decodes = [];
  const hit = { engine: false, clip: false, menu: false, engineWarn: false, musicWarn: false };
  const nodes = [];
  const param = (v) => ({
    value: v, setTargetAtTime() {}, setValueAtTime() {}, linearRampToValueAtTime() {},
    exponentialRampToValueAtTime() {}, cancelScheduledValues() {}, cancelAndHoldAtTime() {},
  });
  const node = (kind) => {
    const n = {
      kind, connect(t) { return t; }, disconnect() {}, start() {}, stop() {},
      gain: param(1), frequency: param(440), detune: param(0), Q: param(1),
      playbackRate: param(1), pan: param(0), buffer: null,
    };
    nodes.push(n);
    return n;
  };
  function createContext() {
    return {
      currentTime: 0, state: "running", sampleRate: 8000, destination: node("dest"),
      createGain: () => node("gain"), createBiquadFilter: () => node("biquad"),
      createOscillator: () => node("osc"), createWaveShaper: () => node("shaper"),
      createBufferSource: () => node("src"), createStereoPanner: () => node("panner"),
      createAnalyser: () => node("analyser"),
      createDynamicsCompressor: () => Object.assign(node("comp"), {
        threshold: param(0), knee: param(0), ratio: param(0), attack: param(0), release: param(0),
      }),
      createBuffer: (ch, len, sr) => ({
        sampleRate: sr, length: len, duration: len / sr, numberOfChannels: ch,
        getChannelData: () => new Float32Array(len),
      }),
      // Callbacks AND a promise, the shape BaseAudioContext.decodeAudioData
      // has in current browsers. A bad buffer rejects both.
      decodeAudioData(ab, _res, rej) {
        const tag = (ab && ab._url) || "";
        decodes.push(tag);
        if (tag === "assets/sfx/f1_engine.mp3") hit.engine = true;
        if (tag === "clip") hit.clip = true;
        if (tag === "assets/music/menu.mp3") hit.menu = true;
        const err = new Error("EncodingError " + tag);
        if (typeof rej === "function") rej(err);
        return Promise.reject(err);
      },
      resume: () => Promise.resolve(),
      suspend: () => Promise.resolve(),
      close: () => Promise.resolve(),
    };
  }
  const sb = {
    Math, console, Object, Array, Number, String, JSON, Map, Set, WeakMap, Promise, Date, Error,
    parseFloat, parseInt, isFinite, Float32Array, Symbol, Uint8Array,
    Log: {
      info() {}, debug() {}, error() {},
      warn(_ch, msg) {
        const text = String(msg);
        warns.push(text);
        if (text.indexOf("engine sample load/decode failed") >= 0) hit.engineWarn = true;
        if (text.indexOf("music load/decode failed") >= 0) hit.musicWarn = true;
      },
    },
    document: { addEventListener() {}, hidden: false },
    addEventListener() {}, removeEventListener() {},
    setTimeout, clearTimeout,
    navigator: {},
    AudioContext: function AudioContext() { return createContext(); },
    fetch(url) {
      return Promise.resolve({
        ok: true, status: 200,
        arrayBuffer: () => Promise.resolve(badBuffer(String(url))),
      });
    },
  };
  sb.window = sb;
  const ctx = vm.createContext(sb);
  for (const rel of AUDIO_FILES) vm.runInContext(readSrc(rel), ctx, { filename: absSrc(rel) });
  return { A: vm.runInContext("GameAudio", ctx), warns, decodes, hit };
}

async function flushTurns() {
  for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r));
}

function trackUnhandled() {
  const errors = [];
  const on = (err) => { errors.push(err); };
  process.on("unhandledRejection", on);
  return {
    errors,
    stop() { process.off("unhandledRejection", on); },
  };
}

test("a bad buffer rejects the engine sample, a radio clip and a soundtrack track without an unhandled rejection", async () => {
  const tracker = trackUnhandled();
  try {
    const { A, warns, hit } = bootAudio();
    A.init();
    const clipBuf = badBuffer("clip");
    const clipP = A.decodeClip(clipBuf);
    let clipState = "pending";
    const clipDone = clipP.then(() => { clipState = "resolved"; }, () => { clipState = "rejected"; });
    A.startMusic(0);
    await Promise.race([
      clipDone,
      new Promise((r) => setTimeout(r, 200)),
    ]);
    await flushTurns();
    assert.equal(hit.engine, true, "engine sample reached decodeAudioData");
    assert.equal(hit.clip, true, "decodeClip reached decodeAudioData");
    assert.equal(hit.menu, true, "soundtrack reached decodeAudioData");
    assert.equal(clipState, "rejected");
    assert.equal(hit.engineWarn, true, warns.join(" | "));
    assert.equal(hit.musicWarn, true, warns.join(" | "));
    assert.equal(tracker.errors.length, 0, tracker.errors.map((e) => (e && e.message) || String(e)).join(" | "));
  } finally {
    tracker.stop();
    await flushTurns();
  }
});

test("opening a sound-settings fold scrolls it into view when toggle does not bubble", () => {
  const dom = makeDom();
  const inner = dom.makeElement("div", "audioset-inner");
  dom.body.appendChild(inner);
  const details = dom.makeElement("details", "as-fold");
  let open = false;
  Object.defineProperty(details, "open", { get: () => open, set: (v) => { open = !!v; }, configurable: true });
  const summary = dom.makeElement("summary");
  const foldBody = dom.makeElement("div", "as-fold-body");
  const scrolls = [];
  foldBody.scrollIntoView = (opts) => { scrolls.push(opts); };
  details.appendChild(summary);
  details.appendChild(foldBody);
  inner.appendChild(details);

  const regs = [];
  const origListen = inner.addEventListener.bind(inner);
  inner.addEventListener = (type, fn, opts) => {
    const capture = opts === true || !!(opts && typeof opts === "object" && opts.capture);
    regs.push({ el: inner, type, fn, capture });
    return origListen(type, fn);
  };

  const wired = new Map();
  const SettingRow = {
    wire(id, o) { wired.set(id, o); return null; },
    paint() {}, optionDisabled() {}, disable() {}, labels: (l) => l.map((v) => [v, v]),
  };
  const GameAudio = new Proxy({
    musicSource: () => "all", setMusicSource: (v) => v, sourceCounts: () => ({ builtin: 0, user: 0 }),
    profile: () => "team", setProfile: (v) => v, trackName: () => "",
    tune: () => ({ pitch: 1, detune: 1, revRange: 1, brightness: 1, whine: 1, sub: 1, limiter: 1 }),
    layers: () => ({ whine: true, harvest: true, ers: true, wind: true, limiter: true, screech: true }),
    radioFxLevel: () => 1, granular: () => ({ on: true, ready: false, active: false, period: 0 }),
    grain: () => ({ on: true, ready: false, active: false, period: 0 }),
    setEnabled() {}, setMusicEnabled() {}, setSfxEnabled() {}, setUiEnabled() {}, init() {},
    setMusicVolume: (v) => v, setSfxVolume: (v) => v, setRadioFx() {}, setRadioPreset() {},
    uiTick() {}, skipTrack() {}, prevTrack() {}, setTune: (v) => v, setLayer() {},
    setGranular: (v) => v, setGrain: (v) => v,
  }, { get: (t, k) => (k in t ? t[k] : () => undefined) });
  const store = { get: (_k, d) => d, set() {}, subscribe: () => () => {} };
  const $ = (id) => { const e = dom.byId(id); e.closest = () => e; return e; };
  const G = { $, els: { soundbtn: dom.byId("soundbtn") }, store, soundOn: true, musicEnabled: true, state: "menu" };
  const fades = [];
  const sb = {
    Math, JSON, Object, Array, String, Number, console,
    document: dom.document, window: null, GameAudio, SettingRow, G,
    ScrollFade: { refresh() { fades.push("refresh"); } },
  };
  sb.window = sb;
  const ctx = vm.createContext(sb);
  seedLog(ctx);
  seedDom(ctx);
  vm.runInContext(readSrc("js/audio/panel-tone.js"), ctx, { filename: absSrc("js/audio/panel-tone.js") });
  vm.runInContext(readSrc("js/audio/panel.js") + "; globalThis.__audioPanel = AudioPanel;", ctx, { filename: absSrc("js/audio/panel.js") });
  ctx.__audioPanel.create(G);

  const toggles = regs.filter((r) => r.type === "toggle");
  assert.equal(toggles.length, 1, "one toggle listener on #audioset-inner");
  assert.equal(toggles[0].capture, true, "toggle does not bubble; the parent listener has to use the capture phase");

  // Browser delivery of a non-bubbling toggle: ancestors are visited only
  // while the event is going down (capture). A bubble listener on the parent
  // never runs.
  details.open = true;
  const ev = { type: "toggle", bubbles: false, target: details };
  const chain = [];
  for (let n = details; n; n = n.parentNode) chain.push(n);
  chain.reverse();
  for (const n of chain) {
    if (n === details) break;
    for (const reg of regs) {
      if (reg.el === n && reg.type === "toggle" && reg.capture) reg.fn.call(n, ev);
    }
  }
  assert.equal(scrolls.length, 1, "the opened fold body scrolls into view");
  assert.equal(scrolls[0].block, "nearest");
  assert.equal(scrolls[0].inline, "nearest");
  assert.deepEqual(fades, ["refresh"]);
});
