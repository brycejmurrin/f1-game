/* rival-passby-pool.test.mjs — pass-by voice pool on RivalAudio.
 *
 * Engine notes live in engine.js (Audio PR #1527). This file owns the OTHER
 * half of a passing car: a fixed pool of whoosh voices with distance gain,
 * Doppler rate, and stereo pan, aimed with setTargetAtTime so a frame of
 * motion does not zipper. Zero per-frame node creation; steal by distance.
 *
 * Run: node --test tests/unit/rival-passby-pool.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

const require = createRequire(import.meta.url);
const fakeAudio = require("./fake-audio-vm.cjs");

const LAP = 1000;
const IDLE = 5000;

function car(o) { return { s: 0, x: 0, speed: 50, rpm: IDLE, retired: false, ...o }; }

function wrapParam(p) {
  if (!p || p._apexWrap) return p;
  p._apexWrap = true;
  p.targets = 0;
  const orig = p.setTargetAtTime.bind(p);
  p.setTargetAtTime = function (x, t, tau) {
    p.targets++;
    p.lastTau = tau;
    return orig(x, t, tau);
  };
  return p;
}

function countingContext(sandbox) {
  const audio = fakeAudio.install(sandbox);
  const Orig = sandbox.AudioContext;
  let creates = 0;
  sandbox.AudioContext = function CountingAC() {
    const ctx = new Orig();
    for (const name of ["createGain", "createBiquadFilter", "createOscillator",
      "createBufferSource", "createStereoPanner", "createDynamicsCompressor"]) {
      if (typeof ctx[name] !== "function") continue;
      const orig = ctx[name].bind(ctx);
      ctx[name] = function () {
        creates++;
        const node = orig();
        wrapParam(node.gain);
        wrapParam(node.pan);
        wrapParam(node.playbackRate);
        wrapParam(node.frequency);
        wrapParam(node.detune);
        return node;
      };
    }
    ctx.created = () => creates;
    return ctx;
  };
  return { audio, created: () => creates };
}

function load(basis) {
  const sb = { Math, Array, Object, Number, console, Float32Array, isFinite, parseFloat };
  if (basis) sb.GameCams = { getListenerBasis: () => basis };
  sb.window = sb;
  const count = countingContext(sb);
  const ctx = vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/core/mat4.js"), "utf8"), ctx, { filename: absSrc("js/core/mat4.js") });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/physics/consts.js"), "utf8"), ctx, { filename: absSrc("js/physics/consts.js") });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/audio/signal.js"), "utf8"), ctx, { filename: absSrc("js/audio/signal.js") });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/audio/rivals.js"), "utf8"), ctx, { filename: absSrc("js/audio/rivals.js") });
  const RivalAudio = vm.runInContext("RivalAudio", ctx);
  return { RivalAudio, AudioContext: sb.AudioContext, created: count.created };
}

function boot(cars, basis) {
  const { RivalAudio, AudioContext, created } = load(basis);
  const G = { track: { total: LAP }, cars };
  const R = RivalAudio.create(G);
  const ac = new AudioContext();
  assert.equal(typeof R.attach, "function", "pass-by pool attaches to a real (or fake) AudioContext");
  R.attach(ac);
  return {
    R,
    ac,
    created,
    collect: (p) => [...R.collect(p)],
    state: () => [...RivalAudio._test.passByState()],
    voices: () => RivalAudio._test.passByVoices(),
    RivalAudio,
  };
}

test("pass-by pan follows external camera yaw, with player-frame fallback", () => {
  const basis = { external: true, x: 0, z: 0, fwdX: 1, fwdZ: 0, rightX: 0, rightZ: 1 };
  const me = car({ s: 500 });
  const rival = car({ s: 500, x: 3, px: 0, pz: -3, speed: 90 });
  const { collect, state } = boot([me, rival], basis);
  function pan() { collect(me); return state().find(v => v.gain > 0).pan; }
  assert.ok(pan() < 0, "visually left even when right of the player");
  basis.fwdX = basis.rightZ = -1;
  assert.ok(pan() > 0, "camera turned around");
  basis.fwdX = basis.rightZ = 1;
  basis.external = false;
  assert.ok(pan() > 0, "chase");
  basis.external = true;
  rival.px = rival.pz = null;
  assert.ok(pan() > 0, "no world coordinates");
});

test("gain falls with distance on the attached pass-by pool", () => {
  const me = car({ s: 500, x: 0 });
  const rival = car({ s: 506, x: 0 });
  const { collect, state } = boot([me, rival]);
  collect(me);
  const near = state().find((v) => v.gain > 0);
  assert.ok(near, "a car 6 m ahead opens a voice");
  const nearGain = near.gain;
  rival.s = 580;                          // 80 m ahead
  collect(me);
  const far = state().find((v) => v.slot === near.slot);
  assert.ok(far.gain < nearGain * 0.55, `80 m must be quieter than 6 m (${far.gain} vs ${nearGain})`);
  assert.ok(far.gain > 0, "80 m is still inside the audible radius");
});

test("Doppler raises pitch when approaching and lowers it when receding", () => {
  const me = car({ s: 500, speed: 60 });
  const rival = car({ s: 530, speed: 40 });   // slower ahead: closing
  const { collect, state } = boot([me, rival]);
  collect(me);
  const closing = state().find((v) => v.gain > 0);
  assert.ok(closing.rate > 1, `approaching must raise playbackRate, got ${closing.rate}`);
  rival.speed = 90;                          // faster ahead: opening
  collect(me);
  const opening = state().find((v) => v.slot === closing.slot);
  assert.ok(opening.rate < 1, `receding must lower playbackRate, got ${opening.rate}`);
  assert.ok(closing.rate > opening.rate, "closing is sharper than opening");
});

test("pan follows lateral position: left negative, right positive, ahead near centre", () => {
  const me = car({ s: 500, x: 0 });
  const rival = car({ s: 500, x: -3 });
  const { collect, state } = boot([me, rival]);
  collect(me);
  const left = state().find((v) => v.gain > 0);
  assert.ok(left.pan < -0.4, `alongside left must pan left, got ${left.pan}`);
  rival.x = 4;
  collect(me);
  const right = state().find((v) => v.slot === left.slot);
  assert.ok(right.pan > 0.4, `alongside right must pan right, got ${right.pan}`);
  rival.x = 0;
  rival.s = 540;
  collect(me);
  const ahead = state().find((v) => v.slot === left.slot);
  assert.ok(Math.abs(ahead.pan) < 0.08, `dead ahead must sit near centre, got ${ahead.pan}`);
});

test("the pool is a fixed size and tick creates no nodes", () => {
  const me = car({ s: 500 });
  const field = [me];
  for (let i = 1; i <= 12; i++) field.push(car({ s: 500 + i * 5 }));
  const { R, collect, state, created, ac } = boot(field);
  const afterAttach = created();
  assert.ok(afterAttach > 0, "attach builds the graph once");
  assert.equal(state().length, 4, "four voices, matching collect()'s SLOTS");
  const t0 = ac.currentTime;
  for (let i = 0; i < 30; i++) {
    ac.currentTime = t0 + i / 60;
    field[1].s = 505 + (i % 5);
    collect(me);
  }
  assert.equal(created(), afterAttach, "thirty frames must not create a node");
  assert.equal(state().length, 4, "the pool length is frozen");
  // collect() without attach still works (existing geometry tests)
  const bareMod = load().RivalAudio;
  const bare = bareMod.create({ track: { total: LAP }, cars: [me, car({ s: 510 })] });
  assert.equal(bare.collect(me).length, 1);
  assert.equal([...bareMod._test.passByState()].length, 0, "no graph until attach");
});

test("voice stealing is by distance: a closer newcomer takes the farthest slot", () => {
  const me = car({ s: 500 });
  const a = car({ s: 510 }), b = car({ s: 520 }), c = car({ s: 530 }), d = car({ s: 540 });
  const late = car({ s: 700 });
  const { collect, state } = boot([me, a, b, c, d, late]);
  collect(me);
  const before = Object.fromEntries(state().filter((v) => v.gain > 0).map((v) => [v.slot, v.dist]));
  assert.equal(Object.keys(before).length, 4);
  const farSlot = state().sort((x, y) => y.dist - x.dist)[0].slot;
  late.s = 505;                             // 5 m: nearer than all four
  collect(me);
  const stolen = state().find((v) => v.slot === farSlot);
  assert.ok(stolen.dist < 8, `the farthest voice is restolen for the 5 m car, dist ${stolen.dist}`);
  assert.ok(stolen.gain > state().filter((v) => v.slot !== farSlot).reduce((m, v) => Math.max(m, v.gain), 0) * 0.8,
    "the stolen voice is now the loudest (nearest) pass-by");
});

test("aim uses setTargetAtTime with a tau, never a raw per-frame value poke", () => {
  const me = car({ s: 500 });
  const rival = car({ s: 508, x: -2, speed: 40 });
  const { voices: pool, collect, ac } = boot([me, rival]);
  collect(me);
  const voices = pool();
  assert.ok(Array.isArray(voices) && voices.length === 4);
  const live = voices.find((v) => v.gain.gain.value > 0);
  assert.ok(live, "a voiced car");
  assert.ok(live.gain.gain.targets >= 1, "gain is aimed");
  assert.ok(live.src.playbackRate.targets >= 1, "Doppler rate is aimed");
  assert.ok(live.pan.pan.targets >= 1, "pan is aimed");
  assert.ok(live.gain.gain.lastTau > 0 && live.gain.gain.lastTau <= 0.2, "gain tau is a short ramp, not a snap");
  const src = fs.readFileSync(path.join(ROOT, "js/audio/rivals.js"), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
  assert.match(src, /setTargetAtTime/, "the pool ramps; zipper noise is a raw .value write");
  ac.currentTime += 0.016;
  rival.s = 512;
  collect(me);
  assert.ok(live.gain.gain.targets >= 2, "a moved car re-aims, it does not assign .value");
});

test("pass-by hiss is softer alongside and follows relative motion", () => {
  const me = car({ s: 500, speed: 50 });
  const rival = car({ s: 500, x: 3, speed: 50 });
  const { voices, collect, state } = boot([me, rival]);
  collect(me);
  const steady = state().find(v => v.gain > 0);
  assert.ok(steady.gain < 0.01, "holding station must not sustain a loud fly-by");
  rival.speed = 95; collect(me);
  const passing = state().find(v => v.slot === steady.slot);
  assert.ok(passing.gain > steady.gain * 5 && passing.gain <= 0.07);
  const voice = voices()[steady.slot];
  assert.ok(voice.filt.frequency.value <= 2400 && voice.filt.Q.value <= 0.5, "no 12 kHz resonant hiss");
});

test("detach stops each voice now and cuts its chain: no fade or late stop that can never be heard (#11284 H2)", () => {
  const me = car({ s: 500 });
  const { R, collect, voices, ac } = boot([me, car({ s: 506 })]);
  collect(me);
  const pool = voices();
  const t = ac.currentTime = 3.5;
  const targetsBefore = pool.map((v) => v.gain.gain.targets);
  R.detach();
  pool.forEach((v, i) => {
    assert.equal(v.src.stopAt, t, "stop(t): the disconnect below makes any later stop silent");
    assert.equal(v.gain.gain.targets, targetsBefore[i], "no gain ramp scheduled on a chain about to be cut");
  });
});

test("a car behind is duller than one ahead, and the cutoff is continuous as it draws level", () => {
  const me = car({ s: 500 });
  const rival = car({ s: 520, x: 3 });
  const { collect, voices, RivalAudio } = boot([me, rival]);
  const cutAt = (arc) => { rival.s = 500 + arc; collect(me); return voices()[0].filt.frequency.value; };
  assert.ok(cutAt(-20) < cutAt(20) * 0.6, "muffled 20 m behind");
  const { rearCutoff } = RivalAudio._test;
  let prev = rearCutoff(2.5, -30);
  for (let arc = -30; arc <= 30; arc += 0.1) {
    const k = rearCutoff(2.5, arc);
    assert.ok(k >= prev - 1e-9 && k - prev < 0.03, `step at ${arc}: ${prev} -> ${k}`);
    prev = k;
  }
  assert.equal(rearCutoff(2.5, 0), 1, "level with you: nothing taken");
  assert.equal(rearCutoff(0, 40), 1, "ahead: today's cutoff");
  assert.equal(rearCutoff(0, -40), 0.5, "dead astern");
});

test("front and back follow an external camera, not the player's car", () => {
  const basis = { external: true, x: 0, z: 0, fwdX: 1, fwdZ: 0, rightX: 0, rightZ: 1 };
  const me = car({ s: 500 });
  const rival = car({ s: 480, px: 20, pz: 0 });   // behind the car, in front of the lens
  const { collect, voices } = boot([me, rival], basis);
  const cut = () => { collect(me); return voices()[0].filt.frequency.value; };
  const front = cut();
  basis.fwdX = -1; basis.rightZ = -1;
  assert.ok(cut() < front * 0.6);
});

// ── YOUR engine past a FIXED camera (#15053): the real engine.js and rivals.js over a recording AudioContext ──
const FILES = ["js/core/mat4.js", "js/audio/tone-model.js", "js/audio/signal.js", "js/audio/soundtrack.js", "js/audio/radio-fx.js",
  "js/audio/kerb-rumble.js", "js/audio/mix-duck.js", "js/audio/cues.js", "js/audio/venue.js", "js/audio/engine-ctx.js",
  "js/physics/consts.js", "js/audio/engine.js", "js/audio/rivals.js"];

function recParam(v) {
  return {
    value: v, sets: 0, last: null,
    setTargetAtTime(x) { this.value = x; this.sets++; this.last = "aim"; },
    setValueAtTime(x) { this.value = x; this.sets++; this.last = "snap"; },
    linearRampToValueAtTime(x) { this.value = x; }, exponentialRampToValueAtTime(x) { this.value = x; },
    cancelScheduledValues() {},
  };
}

function bootPlayer() {
  const nodes = [], held = [];
  const node = (kind) => {
    const n = {
      kind, to: new Set(), connect(t) { n.to.add(t); return t; }, disconnect(t) { if (t) n.to.delete(t); else n.to.clear(); },
      start() {}, stop() {}, type: "", loop: false, buffer: null, curve: null, getFloatFrequencyData() {},
      gain: recParam(1), frequency: recParam(440), detune: recParam(0), Q: recParam(1), playbackRate: recParam(1), pan: recParam(0),
      threshold: recParam(0), knee: recParam(0), ratio: recParam(0), attack: recParam(0), release: recParam(0), offset: recParam(0),
    };
    nodes.push(n);
    return n;
  };
  const ctx = { currentTime: 0, state: "running", sampleRate: 44100, destination: node("dest"), resume: () => Promise.resolve(), close() {},
    createBuffer: (ch, len, sr) => ({ sampleRate: sr, length: len, duration: len / sr, numberOfChannels: ch, getChannelData: () => new Float32Array(len) }),
    decodeAudioData(_ab, ok) {
      const d = Float32Array.from({ length: 44100 * 4 }, (_, i) => Math.sin(i * 0.05));
      ok({ sampleRate: 44100, length: d.length, duration: 4, numberOfChannels: 1, getChannelData: () => d });
    } };
  for (const k of ["Gain", "BiquadFilter", "Oscillator", "BufferSource", "StereoPanner", "DynamicsCompressor", "Analyser", "WaveShaper", "Convolver", "ConstantSource"]) {
    ctx["create" + k] = () => node(k);
  }
  let yaw = 1e-6;
  const basis = { external: false, valid: true, x: 0, z: 0, fwdX: 1, fwdZ: 0, rightX: 0, rightZ: 1 };
  const sb = {
    console, Log: { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false },
    document: { addEventListener() {}, hidden: false }, addEventListener() {}, removeEventListener() {}, navigator: {},
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, setTimeout: () => 1, clearTimeout() {},
    AudioContext: function () { return ctx; }, fetch: () => new Promise((res) => { held.push(() => res({ ok: true, arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)) })); }),
    GameCams: { getListenerBasis: () => basis },
  };
  sb.window = sb;
  const v = vm.createContext(sb);
  for (const f of FILES) vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8").replace(/^const\b/gm, "var"), v, { filename: absSrc(f) });
  const { GameAudio: A, RivalAudio } = sb;
  A.init();
  A.startEngine();
  const me = { s: 500, x: 0, px: 0, pz: 0, speed: 80, rpm: 12000 };
  const field = RivalAudio.create({ track: { total: 5000 }, cars: [me] });
  const built = nodes.length;
  return {
    A, basis, me, RivalAudio, nodes, ctx,
    made: () => nodes.length - built,
    pass: () => RivalAudio._test.playerPass(),
    // The one panner added after the engine started, and the gain feeding it.
    chain() {
      const pan = nodes.slice(built).find((n) => n.kind === "StereoPanner");
      return { pan, gain: pan && nodes.find((n) => n.to.has(pan)) };
    },
    tone: () => nodes.find((n) => n.kind === "Oscillator" && n.type === "square" && n.frequency.value > 40),
    async landSamples() { for (const r of held.splice(0)) r(); for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r)); },
    /** One frame: the car at (x, z), then what driveAudio() does. `yaw` stands in for a drawn frame's lens movement. */
    frame(x, z = 0, drawn = true) {
      if (drawn) basis.fwdZ = (yaw = -yaw);
      me.px = x; me.pz = z; ctx.currentTime += 1 / 60;
      A.setEngine(0.7, 0, false, 0.8, 6, {});
      A.setRivals(field.collect(me));
    },
  };
}
const STEP = 80 / 60;
const eye = (b, x, z) => Object.assign(b, { external: true, x, z });

test("a fixed camera: pitch above 1 approaching, below 1 leaving, loudest abeam", () => {
  const r = bootPlayer();
  r.A.setCameraMix("trackside");
  eye(r.basis, 0, 12);
  const rows = [];
  for (let x = -120; x <= 120; x += STEP) { r.frame(x); rows.push({ x, cents: r.tone().detune.value, ...r.pass() }); }
  const live = rows.slice(1);
  assert.ok(live.every((p) => p.on), "on from the second frame");
  for (const p of live) {
    if (p.x < -5) assert.ok(p.rate > 1 && p.cents > 0, `approaching at ${p.x}: ${p.rate}, ${p.cents}`);
    if (p.x > 5) assert.ok(p.rate < 1 && p.cents < 0, `leaving at ${p.x}: ${p.rate}, ${p.cents}`);
  }
  const peak = live.reduce((a, b) => (b.gain > a.gain ? b : a));
  assert.ok(Math.abs(peak.x) < 3, `loudest at ${peak.x}`);
  assert.ok(peak.gain > live[0].gain * 3, "it swells");
  assert.ok(peak.gain * r.A.cameraMix().engine < 1, "never above the chase level");
  for (let i = 1; i < live.length; i++) assert.ok(Math.abs(live[i].rate - live[i - 1].rate) < 0.05, "no pitch step inside a pass");
  assert.equal(r.chain().gain.gain.last, "aim", "ramped, not stepped, inside a pass");
});

test("the car crosses from one side of the picture to the other", () => {
  const r = bootPlayer();
  eye(r.basis, -20, 0);               // looking along +x; right is +z
  for (let z = -40; z <= -30; z += STEP) r.frame(0, z);
  assert.ok(r.chain().pan.pan.value < -0.4, "left");
  for (let z = -30; z <= 40; z += STEP) r.frame(0, z);
  assert.ok(r.chain().pan.pan.value > 0.4, "right");
});

test("a cut to another fixed camera holds one frame, then snaps gain, pan and pitch", () => {
  const r = bootPlayer();
  eye(r.basis, 0, 12);
  let x = -30;
  for (; x < 40; x += STEP) r.frame(x);
  const { gain, pan } = r.chain(), was = gain.gain.value;
  assert.ok(r.tone().detune.value < 0, "leaving the first camera");
  eye(r.basis, 160, 12);
  r.frame(x += STEP);
  assert.equal(gain.gain.value, was, "held across the cut");
  r.frame(x += STEP);
  for (const p of [gain.gain, pan.pan, r.tone().detune]) assert.equal(p.last, "snap");
  assert.equal(gain.gain.value, r.pass().gain);
  assert.ok(r.tone().detune.value > 0, "approaching the second one");
  const cuts = r.pass().cut;
  for (let i = 0; i < 20; i++) r.frame(x += STEP);
  assert.equal(r.pass().cut, cuts, "one snap per cut");
  assert.equal(gain.gain.last, "aim", "then it glides again");
});

test("a replay seek snaps and never reads the jump as speed", () => {
  const r = bootPlayer();
  eye(r.basis, 0, 12);
  for (let x = -60; x < -40; x += STEP) r.frame(x);
  const held = r.pass().rate;
  r.frame(100);
  assert.equal(r.pass().rate, held);
  r.frame(100 + STEP);
  assert.ok(r.pass().rate < 1);
  assert.equal(r.chain().gain.gain.last, "snap");
});

test("chase, cockpit and helmet: no node, no detune, the engine straight to its bus", () => {
  for (const cam of ["chase", "cockpit", "helmet"]) {
    const r = bootPlayer();
    r.A.setCameraMix(cam);
    for (let x = 0; x < 60; x += STEP) { r.basis.x = x - 6; r.frame(x); }
    assert.equal(r.made(), 0, cam);
    assert.equal(r.pass().on, false);
    assert.equal(r.tone().detune.sets, 0, cam);
  }
});

test("back to chase from a fixed camera restores the route, the pitch and the level", () => {
  const r = bootPlayer();
  const edges = () => r.nodes.map((n) => [...n.to].map((t) => r.nodes.indexOf(t)).sort((a, b) => a - b).join());
  r.frame(0);
  const before = edges();
  eye(r.basis, 30, 12);
  for (let x = 0; x < 20; x += STEP) r.frame(x);
  assert.notDeepEqual(edges().slice(0, before.length), before, "precondition: rerouted");
  r.basis.external = false;
  r.frame(22);
  assert.deepEqual(edges().slice(0, before.length), before);
  assert.equal(r.tone().detune.value, 0);
  assert.equal(r.tone().detune.last, "snap");
});

test("a following camera is not a fixed one, whatever its id", () => {
  const r = bootPlayer();
  r.A.setCameraMix("heli");
  for (let x = 0; x < 60; x += STEP) { eye(r.basis, x - 20, 15); r.frame(x); }
  assert.equal(r.pass().on, false);
  assert.equal(r.made(), 0);
  // TV: a fixed shot, then a following one under the same id.
  for (let x = 60; x < 90; x += STEP) r.frame(x);
  assert.equal(r.pass().on, true);
  for (let x = 90; x < 100; x += STEP) { eye(r.basis, x - 20, 15); r.frame(x); }
  assert.equal(r.pass().on, false);
});

test("a parked car: TRACKSIDE hears it from the post, a following camera is left alone", () => {
  const r = bootPlayer();
  eye(r.basis, 40, 12);
  r.A.setCameraMix("heli");
  for (let i = 0; i < 5; i++) r.A.setGridIdle(r.me, {});
  assert.equal(r.pass().on, false, "heli on the grid");
  r.A.setCameraMix("trackside");
  for (let i = 0; i < 3; i++) r.A.setGridIdle(r.me, {});
  assert.equal(r.pass().on, true);
  assert.equal(r.pass().rate, 1, "standing still has no Doppler");
  assert.ok(r.pass().gain < 1);
});

test("a following camera drawn on every 2nd or 6th call never reads as fixed", () => {
  for (const every of [2, 6]) for (const skip of [false, true]) {
    const r = bootPlayer();
    for (let i = 0; i < 120; i++) {
      const drawn = (i % every === 0) !== skip;
      if (drawn) eye(r.basis, i * STEP - 20, 15);
      r.frame(i * STEP, 0, drawn);
    }
    assert.equal(r.pass().cut, 0, `every ${every}, skip ${skip}`);
    assert.equal(r.made(), 0);
  }
});

test("a fixed camera at a capped draw rate still sweeps, and a pinned lens that never turns is found", () => {
  const r = bootPlayer();
  eye(r.basis, 0, 12);
  for (let i = 0; i < 90; i++) r.frame(-60 + i * STEP, 0, i % 2 === 0);
  assert.equal(r.pass().on, true);
  assert.equal(r.pass().cut, 1);
  const pinned = bootPlayer();
  eye(pinned.basis, 0, 12);
  for (let i = 0; i < 30; i++) pinned.frame(-60 + i * STEP, 0, false);
  assert.equal(pinned.pass().on, true);
});

test("parked, TRACKSIDE to a following camera drops the pass", () => {
  const r = bootPlayer();
  r.A.setCameraMix("trackside");
  eye(r.basis, 40, 12);
  for (let i = 0; i < 4; i++) r.frame(0);
  assert.equal(r.pass().on, true);
  r.A.setCameraMix("heli");
  eye(r.basis, -20, 15);
  for (let i = 0; i < 4; i++) r.frame(0);
  assert.equal(r.pass().on, false);
});

test("PIT WALL rides behind the car: no pass while driving, stopping or pulling away", () => {
  const r = bootPlayer();
  r.A.setCameraMix("pitwall");
  for (const step of [STEP, 0, STEP]) for (let i = 0; i < 20; i++) {
    r.me.speed = step * 60;
    const x = r.me.px + step;
    eye(r.basis, x - 8, 9);
    r.frame(x);
    assert.equal(r.pass().on, false);
  }
  assert.equal(r.made(), 0);
});

test("a reset and a cut on the same call: the parked car under a following camera is left alone", () => {
  const r = bootPlayer();
  r.A.setCameraMix("trackside");
  eye(r.basis, 0, 12);
  for (let x = -40; x < 0; x += STEP) r.frame(x);
  assert.equal(r.pass().on, true);
  r.A.setCameraMix("heli");
  eye(r.basis, 480, 15);
  for (let i = 0; i < 4; i++) r.frame(500);
  assert.equal(r.pass().on, false);
});

test("samples landing mid-pass: the new core joins the pass, and a tune change keeps its Doppler", async () => {
  const r = bootPlayer();
  eye(r.basis, 0, 12);
  let x = -60;
  for (let i = 0; i < 10; i++) r.frame(x += STEP);
  assert.equal(r.A.debug().usingSamples, false, "precondition: synth");
  await r.landSamples();
  for (let i = 0; i < 4; i++) r.frame(x += STEP);
  assert.equal(r.A.debug().usingSamples, true);
  const pan = r.nodes.filter((n) => n.kind === "StereoPanner").pop();
  const gain = r.nodes.find((n) => n.to.has(pan));
  assert.equal(gain.gain.value > 0.3 && gain.gain.value < 1.6, true);
  assert.equal(r.nodes.filter((n) => n.to.has(gain)).length, 4, "core, sub-octave, whine, harvest");
  const cents = 1200 * Math.log2(r.pass().rate);
  const base = r.A.probe.detuneCents() - cents;
  assert.ok(cents > 50 && Math.abs(base) < 100, `cents ${cents}, base ${base}`);
  r.A.setTune({ curve: 1.1 });
  assert.ok(Math.abs(r.A.probe.detuneCents() - base - cents) < 3, "the slider did not wipe the Doppler");
});

test("two nodes for the whole race, one of them a panner, and none after an engine restart in chase", () => {
  const r = bootPlayer();
  for (let lap = 0; lap < 3; lap++) {
    eye(r.basis, 0, 12);
    for (let x = -40; x < 40; x += STEP) r.frame(x);
    r.basis.external = false;
    for (let x = 40; x < 60; x += STEP) r.frame(x);
  }
  assert.equal(r.made(), 2);
  assert.equal(r.nodes.slice(-2).filter((n) => n.kind === "StereoPanner").length, 1);
  r.A.stopEngine();
  r.A.startEngine();
  const after = r.nodes.length;
  r.frame(62); r.frame(64);
  assert.equal(r.nodes.length, after);
});
