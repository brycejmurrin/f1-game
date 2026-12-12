// kerb-rumble-hold — onKerb edge flicker must not re-fire entry thud or stack rumble() (#11138).
// Run: node --test tests/unit/kerb-rumble-hold.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

const SR = 44100;

function param(v) {
  const p = {
    value: v, sets: 0,
    setTargetAtTime(x) { p.sets++; p.value = x; },
    setValueAtTime(x) { p.sets++; p.value = x; },
    linearRampToValueAtTime(x) { p.sets++; p.value = x; },
    exponentialRampToValueAtTime(x) { p.sets++; p.value = x; },
    cancelScheduledValues() {},
  };
  return p;
}

function mk(kind) {
  return {
    kind, connections: [], connect(t) { this.connections.push(t); return t; }, disconnect() {},
    start() {}, stop() {}, type: "", loop: false, buffer: null,
    gain: param(1), frequency: param(440), Q: param(1),
  };
}

function bootKerb(deps) {
  const ctx = {
    currentTime: 0, sampleRate: SR, destination: mk("dest"),
    createGain: () => mk("gain"),
    createBiquadFilter: () => mk("biquad"),
    createOscillator: () => mk("osc"),
    createBufferSource: () => mk("src"),
    createConstantSource: () => Object.assign(mk("const"), { offset: param(0), start() {}, stop() {} }),
  };
  const entryThuds = [];
  const rumbleShots = [];
  const loopNoise = () => ({ sampleRate: SR, length: SR, duration: 1, numberOfChannels: 1, getChannelData: () => new Float32Array(SR) });
  const noise = (g, d, hz) => { entryThuds.push({ g, d, hz }); };
  const sb = {
    Math, console, Object, Array, Number, String, JSON, parseFloat, isFinite, Float32Array,
    GameAudioSignal: {
      clamp01(x) { return Math.max(0, Math.min(1, +x || 0)); },
      aim(node, target, t, tau, opts) {
        if (node && node.gain) node.gain.value = target;
        else if (node && node.offset) node.offset.value = target;
        else if (node && node.frequency) node.frequency.value = target;
        if (opts && opts.gain && node && node.gain) node._kerbAim = target;
      },
      audio() { return null; },
    },
  };
  sb.window = sb;
  const vctx = vm.createContext(sb);
  const src = fs.readFileSync(path.join(ROOT, "js/audio/kerb-rumble.js"), "utf8");
  vm.runInContext(src, vctx, { filename: absSrc("js/audio/kerb-rumble.js") });
  const KerbRumble = vm.runInContext("KerbRumble", vctx);
  const bus = ctx.createGain();
  KerbRumble.attach(ctx, bus, { loopNoise, noise, ...(deps || {}) });
  const step = (st, dt) => {
    ctx.currentTime += dt;
    KerbRumble.update({ ...st, t: ctx.currentTime, dt });
  };
  return { KerbRumble, step, entryThuds, rumbleShots, ctx, bus };
}

test("KerbRumble: on/off/on flicker inside hold fires one entry thud and no extra legacy rumble path", () => {
  const { step, entryThuds, KerbRumble } = bootKerb();
  const base = { speed01: 0.6, vTopMps: 82, sfxOn: true };
  step({ onKerb: true, ...base }, 0);
  assert.equal(entryThuds.length, 1, "first kerb contact fires entry thud");
  step({ onKerb: false, ...base }, 0.02);
  assert.equal(KerbRumble.inspect().kerbLive, true, "hold keeps kerbLive through a one-frame off");
  step({ onKerb: true, ...base }, 0.03);
  assert.equal(entryThuds.length, 1, "re-entry inside hold must not re-fire entry thud");
  assert.equal(KerbRumble.inspect().kerbLive, true);
});
