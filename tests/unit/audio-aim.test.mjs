/* audio-aim.test.mjs — one aim helper and one clamp01, pinned per caller epsilon and cache key.
 *
 * crowd, rivals, ers-layer and the engine's three aims folded onto
 * GameAudioSignal.aim / clamp01. Each caller still passes its own cache key
 * and the epsilon it had (strict abs, inclusive rel, rivals' second gate,
 * aimGainRel's floor). The engine's other clamp01 (M4.clamp) is not this one.
 *
 * Run: node --test tests/unit/audio-aim.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";
const { loadJs } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");

const sb = { Math, Object, WeakMap };
sb.window = sb;
const vctx = vm.createContext(sb);
vm.runInContext(fs.readFileSync(path.join(ROOT, "js/audio/signal.js"), "utf8"), vctx, { filename: absSrc("js/audio/signal.js") });
const { aim, clamp01 } = vm.runInContext("GameAudioSignal", vctx);

function audioParam() {
  const p = {
    sets: 0,
    setTargetAtTime(x, t, tau) { p.sets++; p.last = [x, t, tau]; },
  };
  return p;
}

// prev === undefined means the cache key is absent. write is whether setTargetAtTime runs.
function check(opts, prev, target, write, note) {
  const holder = opts.gain ? { gain: audioParam() } : audioParam();
  if (prev !== undefined) holder[opts.key] = prev;
  const other = opts.key === "_apexCrowdTgt" ? "_apexPassTgt" : "_apexCrowdTgt";
  holder[other] = "untouched";
  if (write) {
    aim(holder, target, 1.25, 0.05, opts);
    const dest = opts.gain ? holder.gain : holder;
    assert.equal(dest.sets, 1, note);
    assert.deepEqual(dest.last, [target, 1.25, 0.05], note);
    assert.equal(holder[opts.key], target, note);
  } else {
    aim(holder, target, 1.25, 0.05, opts);
    const dest = opts.gain ? holder.gain : holder;
    assert.equal(dest.sets, 0, note);
    assert.equal(holder[opts.key], prev, note);
  }
  assert.equal(holder[other], "untouched", note);
}

test("clamp01 maps NaN, -1, 0.5 and 2", () => {
  assert.equal(clamp01(NaN), 0);
  assert.equal(clamp01(-1), 0);
  assert.equal(clamp01(0.5), 0.5);
  assert.equal(clamp01(2), 1);
});

test("each caller's epsilon and cache key skip or write", () => {
  const crowd = { key: "_apexCrowdTgt", abs: 1e-4 };
  check(crowd, undefined, 0.2, true, "crowd first aim writes _apexCrowdTgt");
  check(crowd, 0.2, 0.2, false, "crowd exact target skips");
  check(crowd, 0, 5e-5, false, "crowd |Δ| < 1e-4 skips");
  check(crowd, 0, 1e-4, true, "crowd |Δ| of 1e-4 still writes");
  check(crowd, 0.2, 0, true, "crowd a step down to 0 writes");

  // rivals.js EPS_GAIN / EPS_RATE / EPS_PAN / EPS_CUT. The 1e-4 gate always
  // runs; the eps object is a second strict gate, and a target of 0 passes only that second gate.
  const gain = { abs: 5e-4, rel: 0.03 };
  const rate = { abs: 0, rel: 0.005 };
  const pan = { abs: 0.01, rel: 0 };
  const cut = { abs: 0, rel: 0.01 };
  const pass = (eps) => ({ key: "_apexPassTgt", abs: 1e-4, eps });
  check(pass(gain), undefined, 0.04, true, "rivals gain first aim writes _apexPassTgt");
  check(pass(gain), 0.04, 0.04 + 5e-5, false, "rivals gain inside 1e-4 skips");
  check(pass(gain), 1, 1.02, false, "rivals gain inside 3% skips");
  check(pass(gain), 1, 1.05, true, "rivals gain past 3% writes");
  check(pass(gain), 0.5, 0, true, "rivals gain an exact 0 still writes");
  check(pass(gain), 5e-5, 0, false, "rivals gain a near-0 still loses to the 1e-4 gate");
  check(pass(undefined), 1, 1.02, true, "rivals with the epsilon off keeps only the 1e-4 gate");
  check(pass(rate), 1, 1.004, false, "rivals rate inside 0.5% skips");
  check(pass(rate), 1, 1.01, true, "rivals rate past 0.5% writes");
  check(pass(pan), 0, 0.009, false, "rivals pan inside 0.01 skips");
  check(pass(pan), 0, 0.02, true, "rivals pan past 0.01 writes");
  check(pass(cut), 1000, 1009, false, "rivals cutoff inside 1% skips");
  check(pass(cut), 1000, 1020, true, "rivals cutoff past 1% writes");
  // Dyadic threshold (8 * 1/32 = 0.25 exactly): rivals' eps is strict, ers' rel is inclusive.
  check(pass({ abs: 0, rel: 0.03125 }), 8.25, 8, true, "rivals eps does not skip a step equal to the threshold");
  check({ key: "_ersAim", rel: 0.03125 }, 8.25, 8, false, "ers rel skips a step equal to the threshold");

  const ersAbs = { key: "_ersAim", abs: 1e-4 };
  const ersRel = { key: "_ersAim", rel: 1e-4 };
  check(ersAbs, undefined, 440, true, "ers without rel writes _ersAim");
  check(ersAbs, 440, 440 + 5e-5, false, "ers without rel uses the strict 1e-4 gate");
  check(ersAbs, 440, 440 + 2e-4, true, "ers without rel writes past 1e-4");
  check(ersRel, 1000, 1000.05, false, "ers rel 1e-4 skips inside |target| * rel");
  check(ersRel, 1000, 1000.2, true, "ers rel 1e-4 writes past |target| * rel");
  check(ersRel, 0.01, 0.01 + 5e-5, true, "ers rel does not keep the 1e-4 absolute floor");

  const aimGain = { key: "_apexAimTgt", abs: 1e-4, gain: true };
  check(aimGain, undefined, 0.06, true, "aimGain writes the node's gain and caches _apexAimTgt on the node");
  check(aimGain, 0, 5e-5, false, "aimGain |Δ| < 1e-4 skips");
  check(aimGain, 0, 1e-4, true, "aimGain |Δ| of 1e-4 writes");
  check(aimGain, 0.2, 0, true, "aimGain a hard 0 writes");

  const aimGainRel = { key: "_apexAimTgt", gain: true, relFloor: 0.03 };
  check(aimGainRel, 1, 1.02, false, "aimGainRel 3% floor skips");
  check(aimGainRel, 1, 1.05, true, "aimGainRel writes past the 3% floor");
  check(aimGainRel, 0, 5e-5, false, "aimGainRel keeps the 1e-4 floor under a small relative step");
  check(aimGainRel, 0.5, 0, true, "aimGainRel a hard 0 still writes");
  check({ key: "_apexAimTgt", gain: true, relFloor: 0.03125 }, 8.25, 8, false, "aimGainRel floor is inclusive");

  const aimParam = { key: "_apexAimTgt", rel: 1e-4 };
  const aimParamQ = { key: "_apexAimTgt", rel: 0.05 };
  check(aimParam, undefined, 800, true, "engine aimParam writes _apexAimTgt");
  check(aimParam, 800, 800.05, false, "engine aimParam rel 1e-4 skips, with no absolute floor");
  check(aimParam, 800, 800.2, true, "engine aimParam writes past rel 1e-4");
  check(aimParam, 0.01, 0.01 + 5e-5, true, "engine aimParam rel 1e-4 does not apply the 1e-4 absolute gate");
  check(aimParamQ, 2, 2.05, false, "engine aimParam rel 0.05 (filter Q) skips");
  check(aimParamQ, 2, 2.2, true, "engine aimParam rel 0.05 writes past 5%");
});

test("a missing param is ignored, except engine aimParam which still throws", () => {
  assert.equal(aim(null, 1, 0, 0.1, { key: "_apexCrowdTgt", abs: 1e-4 }), undefined);
  assert.equal(aim({}, 1, 0, 0.1, { key: "_ersAim", abs: 1e-4 }), undefined);
  assert.equal(aim(null, 1, 0, 0.1, { key: "_apexAimTgt", abs: 1e-4, gain: true }), undefined);
  assert.throws(() => aim(null, 1, 0, 0.1, { key: "_apexAimTgt", rel: 1e-4, bare: true }));
});

// #15228: the engine's helpers built a fresh options literal on every parameter update, many times a frame.
test("the engine's aim helpers hand aim() one reused options object each, thresholds unchanged", () => {
  const seen = [];   // { opts, copy }: the object, and what it held during the call
  const node = () => ({ connect: (t) => t, disconnect() {}, start() {}, stop() {}, gain: param(), frequency: param(), detune: param(),
    Q: param(), playbackRate: param(), pan: param(), threshold: param(), knee: param(), ratio: param(), attack: param(), release: param() });
  const param = () => ({ value: 0, setTargetAtTime() {}, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, cancelScheduledValues() {} });
  const ctx = { currentTime: 0, state: "running", sampleRate: 8000, destination: node(),
    createGain: node, createBiquadFilter: node, createOscillator: node, createWaveShaper: node, createBufferSource: node, createDynamicsCompressor: node,
    createBuffer: (ch, len, sr) => ({ sampleRate: sr, length: len, duration: len / sr, numberOfChannels: ch, getChannelData: () => new Float32Array(len) }),
    resume: () => Promise.resolve(), suspend: () => Promise.resolve(), close: () => Promise.resolve() };
  const g = { Math, console, Object, Array, Number, String, JSON, Map, Set, WeakMap, Promise, Date, Error, parseFloat, parseInt, isFinite, Float32Array,
    Log: { info() {}, warn() {}, debug() {}, error() {} }, document: { addEventListener() {}, hidden: false }, addEventListener() {}, removeEventListener() {},
    setTimeout: () => 0, clearTimeout() {}, navigator: {}, AudioContext: function () { return ctx; }, fetch: () => Promise.reject(new Error("offline")),
    __seen: (opts) => seen.push({ opts, copy: { ...opts } }) };
  g.window = g;
  const v = vm.createContext(g);
  const run = (f) => loadJs(v, f, { constToVar: true });
  for (const f of ["js/core/mat4.js", "js/audio/tone-model.js", "js/audio/signal.js"]) run(f);
  vm.runInContext("{ const real = GameAudioSignal; GameAudioSignal = { ...real, aim(p, x, t, tau, o) { __seen(o); return real.aim(p, x, t, tau, o); } }; }", v);
  for (const f of ["js/audio/soundtrack.js", "js/audio/radio-fx.js", "js/audio/kerb-rumble.js", "js/audio/mix-duck.js", "js/audio/cues.js",
    "js/audio/venue.js", "js/audio/engine-ctx.js", "js/ui/platform-session.js", "js/audio/engine.js"]) run(f);
  vm.runInContext("KerbRumble = undefined;", v);   // it aims with its own frozen constant, not the engine's helpers
  const A = vm.runInContext("GameAudio", v);
  A.init(); A.startEngine();
  seen.length = 0;
  for (const rev of [0.4, 0.8]) { ctx.currentTime += 1 / 60; A.setEngine(rev, 0, false, rev, 4); }
  const byHelper = (pick) => seen.filter((s) => pick(s.copy));
  const gain = byHelper((o) => o.gain && "abs" in o), bare = byHelper((o) => o.bare);
  for (const [name, rows] of [["aimGain", gain], ["aimParam", bare]]) {
    assert.ok(rows.length >= 2, `${name} ran at least twice (${rows.length})`);
    assert.equal(new Set(rows.map((s) => s.opts)).size, 1, `${name} reuses one options object`);
  }
  for (const s of gain) assert.deepEqual(s.copy, { key: "_apexAimTgt", abs: 1e-4, gain: true });
  for (const s of bare) assert.deepEqual(s.copy, { key: "_apexAimTgt", rel: s.copy.rel, bare: true });
  assert.ok(bare.some((s) => s.copy.rel === 1e-4), "the pitch and cutoff step is still 1e-4");
  assert.ok(bare.every((s) => s.copy.rel === 1e-4 || s.copy.rel === 0.05), "no other step reaches aimParam");
});

test("the engine's aimGainRel reuses one options object and carries each caller's floor", () => {
  const src = fs.readFileSync(path.join(ROOT, "js/audio/engine.js"), "utf8");
  const body = src.slice(src.indexOf("  const AIM_GAIN ="), src.indexOf("  // Keep pitch/cutoff moving"));
  const seen = [];
  const v = vm.createContext({ Object, GameAudioSignal: { aim: (n, x, t, tau, o) => seen.push({ opts: o, copy: { ...o } }) } });
  vm.runInContext(body + "\naimGainRel({}, 1, 0, 0.1, 0.03); aimGainRel({}, 1, 0, 0.1, 0.01);", v, { filename: absSrc("js/audio/engine.js") });
  assert.equal(seen.length, 2);
  assert.equal(seen[0].opts, seen[1].opts, "same object");
  assert.deepEqual(seen.map((s) => s.copy), [0.03, 0.01].map((relFloor) => ({ key: "_apexAimTgt", gain: true, relFloor })));
});
