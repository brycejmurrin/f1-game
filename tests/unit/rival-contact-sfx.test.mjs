/* rival-contact-sfx.test.mjs — Radio r9 field contact SFX.
 *
 * AI / rival bump, scrape and squeal: pooled voices (cap 3), per-car cooldown
 * ≥250 ms, distance falloff, silent when fieldArmed is false (countdown /
 * pause via stopEngine / setGridIdle), and SFX-off silences. Player
 * GameAudio.collision() shares this pool for panned hits.
 *
 * Run: node --test tests/unit/rival-contact-sfx.test.mjs
 *      npm run test:audio-unit
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { gameSource } from "../helpers/game-source.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

const ENGINE_SRC = ["js/audio/tone-model.js", "js/audio/signal.js", "js/audio/soundtrack.js",
  "js/audio/radio-fx.js", "js/audio/kerb-rumble.js", "js/audio/mix-duck.js", "js/audio/cues.js", "js/audio/venue.js", "js/audio/engine-ctx.js", "js/audio/engine.js"].map((file) =>
  fs.readFileSync(path.join(ROOT, file), "utf8")).join("\n").replace(/^const\b/gm, "var");
const RIVALS_SRC = fs.readFileSync(path.join(ROOT, "js/audio/rivals.js"), "utf8");

function param(v) {
  const p = {
    value: v, calls: [],
    setTargetAtTime(x, t, tau) { p.calls.push(["target", x, t, tau]); p.value = x; },
    setValueAtTime(x) { p.calls.push(["value", x]); p.value = x; },
    linearRampToValueAtTime(x) { p.calls.push(["linear", x]); p.value = x; },
    exponentialRampToValueAtTime(x) { p.value = x; },
    cancelScheduledValues(t) { p.calls.push(["cancel", t]); },
  };
  return p;
}

function countingContext() {
  const gains = [];
  const counts = { src: 0, gain: 0, panner: 0, biquad: 0 };
  function node(kind) {
    if (counts[kind] != null) counts[kind]++;
    return {
      kind, connect(t) { return t; }, disconnect() {}, start() {}, stop() {},
      type: "", loop: false, buffer: null, onended: null,
      gain: param(1), frequency: param(440), detune: param(0), Q: param(1),
      playbackRate: param(1), pan: param(0),
    };
  }
  const ctx = {
    currentTime: 0, state: "running", sampleRate: 44100, destination: node("dest"),
    createGain: () => { const n = node("gain"); gains.push(n); return n; }, createOscillator: () => node("osc"),
    createBiquadFilter: () => node("biquad"), createBufferSource: () => node("src"),
    createAnalyser: () => node("analyser"),
    createWaveShaper: () => Object.assign(node("shaper"), { curve: null }),
    createConvolver: () => Object.assign(node("convolver"), { buffer: null }),
    createStereoPanner: () => Object.assign(node("panner"), { pan: param(0) }),
    createDynamicsCompressor: () => Object.assign(node("comp"), {
      threshold: param(-24), knee: param(30), ratio: param(12),
      attack: param(0.003), release: param(0.25),
    }),
    createBuffer: (ch, len, sr) => ({
      sampleRate: sr, length: len, duration: len / sr, numberOfChannels: ch,
      getChannelData: () => new Float32Array(len),
    }),
    decodeAudioData: (ab, res) => res({
      sampleRate: 44100, length: 44100 * 4, duration: 4, numberOfChannels: 1,
      getChannelData: () => new Float32Array(44100 * 4),
    }),
    createMediaElementSource: () => node("media"),
    resume: () => Promise.resolve(), close() {},
  };
  return { ctx, counts, gains };
}

function boot(listener) {
  const { ctx, counts, gains } = countingContext();
  const held = [];
  const sb = {
    Math, console, Object, Array, Number, String, JSON, Map, Set, WeakMap, Int32Array, Float64Array,
    Promise, Date, Error, parseFloat, parseInt, isFinite, Float32Array,
    Log: { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false },
    document: { addEventListener() {}, hidden: false },
    addEventListener() {}, removeEventListener() {},
    setTimeout: () => 0, clearTimeout() {}, navigator: {},
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    AudioContext: function () { return ctx; },
    webkitAudioContext: function () { return ctx; },
    // Hold fetches so startEngine takes the synth path (no sample wait).
    fetch: () => new Promise((res) => held.push(() => res({ ok: true, arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)) }))),
    PhysicsConsts: { IDLE_RPM: 5000, MAX_RPM: 15000, GEARS: 8, GEAR_TOP: [0, 80, 120, 160, 200, 240, 280, 320, 360] },
    GameCams: {
      getListenerBasis: () => listener || {
        external: true, x: 0, z: 0, fwdX: 0, fwdZ: 1, rightX: 1, rightZ: 0, valid: true,
      },
    },
  };
  sb.window = sb;
  const vctx = vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/core/mat4.js"), "utf8").replace(/^const\b/gm, "var"),
    vctx, { filename: absSrc("js/core/mat4.js") });
  vm.runInContext(ENGINE_SRC, vctx, { filename: absSrc("js/audio/engine.js") });
  vm.runInContext(RIVALS_SRC.replace(/^const\b/gm, "var"), vctx, { filename: absSrc("js/audio/rivals.js") });
  const GameAudio = vm.runInContext("GameAudio", vctx);
  GameAudio.init();
  GameAudio.setEnabled(true);
  GameAudio.setSfxEnabled(true);
  GameAudio.startEngine();
  // Arm the field the way the race loop does (setRivals).
  GameAudio.setRivals([]);
  return { GameAudio, ctx, counts, vctx, held, gains };
}

test("fieldContact: a bump fires a voice and arms the pool (≤3)", () => {
  const { GameAudio, counts } = boot();
  const beforeSrc = counts.src;
  const ok = GameAudio.fieldContact("bump", 0.7, 5, 2, 3);
  assert.equal(ok, true);
  const st = GameAudio.fieldContactState();
  assert.equal(st.armed, true);
  assert.ok(st.voices >= 2 && st.voices <= 3, `voice cap 2..3, got ${st.voices}`);
  assert.equal(st.fired, 1);
  assert.equal(counts.src, beforeSrc, "no BufferSource alloc on fire (osc pool, no loop PCM)");
});

test("impact trim scales pooled rival and player hits independently of tyre squeal", () => {
  const { GameAudio: A, ctx, gains } = boot();
  function peak(level, fire) {
    ctx.currentTime++;
    A.setTune({ impact: level });
    const before = gains.map(n => n.gain.calls.length);
    fire();
    const ramps = gains.flatMap((n, i) => n.gain.calls.slice(before[i]).filter(c => c[0] === "linear"));
    assert.ok(ramps.length <= 1);
    return ramps.length ? ramps[0][1] : 0;
  }
  for (const fire of [() => A.fieldContact("bump", 0.7, 5, 2, 3), () => A.collision(0.7, true, -1)]) {
    const base = peak(1, fire);
    assert.ok(base > 0);
    assert.equal(peak(2, fire), 2 * base);
    assert.equal(peak(0, fire), 0);
  }
  assert.ok(peak(0, () => A.fieldContact("squeal", 0.7, 5, 2, 3)) > 0);
});

test("fieldContact: per-car cooldown ≥250 ms holds a second bump", () => {
  const { GameAudio, ctx } = boot();
  assert.equal(GameAudio.fieldContact("bump", 0.8, 3, 1, 7), true);
  assert.equal(GameAudio.fieldContact("bump", 0.8, 3, 1, 7), false, "same carKey blocked");
  assert.equal(GameAudio.fieldContactState().deniedCd, 1);
  ctx.currentTime += 0.26;
  assert.equal(GameAudio.fieldContact("bump", 0.8, 3, 1, 7), true, "after cooldown");
  assert.equal(GameAudio.fieldContactState().cooldown, 0.25);
});

test("fieldContact: hard cap of pool size — excess denied", () => {
  const { GameAudio } = boot();
  const n = GameAudio.fieldContactState().voices;
  let fired = 0, denied = 0;
  for (let i = 0; i < n + 2; i++) {
    if (GameAudio.fieldContact("bump", 0.9, 2, 1, 100 + i)) fired++;
    else denied++;
  }
  assert.equal(fired, n, `exactly ${n} voices fire`);
  assert.ok(denied >= 2, "overflow denied");
  assert.ok(GameAudio.fieldContactState().deniedCap >= 2);
});

test("fieldContact: gain falls with distance (far quieter than near)", () => {
  const { GameAudio, ctx, gains } = boot({
    external: true, x: 0, z: 0, fwdX: 0, fwdZ: 1, rightX: 1, rightZ: 0, valid: true,
  });
  // The envelope's attack is the one linear ramp a fire schedules; its target is
  // the voice's peak gain. Same kind, impact and bearing — only distance differs.
  function peakAt(dz, carKey) {
    ctx.currentTime += 1;
    const before = gains.map(n => n.gain.calls.length);
    assert.equal(GameAudio.fieldContact("bump", 1, 0, dz, carKey), true, `${dz} m fires`);
    const ramps = gains.flatMap((n, i) => n.gain.calls.slice(before[i]).filter(c => c[0] === "linear"));
    assert.equal(ramps.length, 1, "one attack ramp per fire");
    return ramps[0][1];
  }
  const near = peakAt(4, 1), mid = peakAt(10, 2), far = peakAt(40, 3);
  assert.ok(far > 0, `40 m is inside CONTACT_RANGE and audible, got ${far}`);
  assert.ok(near > mid && mid > far, `peak falls with distance: 4 m ${near}, 10 m ${mid}, 40 m ${far}`);
  assert.ok(far < near * 0.5, `40 m at most half the 4 m peak, got ${far} vs ${near}`);
  ctx.currentTime += 1;
  assert.equal(GameAudio.fieldContact("bump", 1, 0, 200, 4), false, "200 m past CONTACT_RANGE");
  assert.ok(GameAudio.fieldContactState().deniedGate >= 1);
});

test("fieldContact: silent in countdown (setGridIdle) and when SFX off", () => {
  const { GameAudio } = boot();
  GameAudio.setGridIdle({ rpm: 5000, gear: 1, energy: 1, ersDeploy: 0.5 }, { soundOn: true, step: true });
  assert.equal(GameAudio.fieldContactState().armed, false);
  assert.equal(GameAudio.fieldContact("bump", 1, 2, 1, 9), false);
  // Re-arm via setRivals, then SFX off.
  GameAudio.setRivals([]);
  assert.equal(GameAudio.fieldContactState().armed, true);
  GameAudio.setSfxEnabled(false);
  assert.equal(GameAudio.fieldContact("bump", 1, 2, 1, 10), false);
  GameAudio.setSfxEnabled(true);
  assert.equal(GameAudio.fieldContact("bump", 1, 2, 1, 11), true);
});

test("fieldContact: stopEngine (pause / results) disarms and tears the pool", () => {
  const { GameAudio } = boot();
  assert.equal(GameAudio.fieldContact("scrape", 0.5, 3, 1, 4), true);
  GameAudio.stopEngine();
  const st = GameAudio.fieldContactState();
  assert.equal(st.armed, false);
  assert.equal(st.voices, 0);
  assert.equal(GameAudio.fieldContact("bump", 1, 2, 1, 5), false);
});

test("RivalAudio.emitFieldSfx: lock-up triggers squeal for a rival, not the player", () => {
  const { GameAudio, vctx } = boot();
  const RivalAudio = vm.runInContext("RivalAudio", vctx);
  const me = { s: 100, x: 0, speed: 50, rpm: 8000, isPlayer: true, retired: false };
  const ai = {
    s: 105, x: 2, speed: 40, rpm: 9000, isPlayer: false, retired: false,
    wheelLock: 0.9, skidIntensity: 0.2, px: 4, pz: 3,
  };
  const G = { track: { total: 1000 }, cars: [me, ai], vTop: () => 100 };
  const R = RivalAudio.create(G);
  const before = GameAudio.fieldContactState().fired;
  R.emitFieldSfx(me);
  assert.ok(GameAudio.fieldContactState().fired > before, "AI lock-up fires squeal");
  const mid = GameAudio.fieldContactState().fired;
  // Player with lock must not fire through emitFieldSfx.
  me.wheelLock = 1; me.skidIntensity = 1; me.px = 0; me.pz = 0;
  R.emitFieldSfx(me);
  assert.equal(GameAudio.fieldContactState().fired, mid, "player path stays quiet here");
});

// The wall-clamp half (a regex over js/physics/wall-clamp.js) is gone: it
// passed while every car shared one cooldown key (#2170). Behaviour is pinned
// in tests/unit/wall-clamp.test.mjs, which runs WallClamp.apply for real.
test("collideFx gate: rival–rival forwards fieldContact; player branch keeps collision()", () => {
  // Read through gameSource() so this suite does not raise the raw game.js pin.
  const src = gameSource();
  const start = src.indexOf("function collideFx");
  assert.ok(start >= 0, "collideFx present in gameSource union");
  const fx = src.slice(start, start + 2800);
  assert.match(fx, /GameAudio\.fieldContact\("bump"/);
  assert.match(fx, /!a\.isPlayer && !b\.isPlayer/);
  assert.match(fx, /GameAudio\.collision\(impact, false, side\)/);
  assert.match(fx, /const side = Math\.abs\(lat\) > 0\.08/);
});

test("Rivals mute gates field squeal/scrape/bump but preserves player contact", () => {
  const { GameAudio: A, ctx } = boot();
  A.setLayer("rivals", false);
  for (const kind of ["squeal", "scrape", "bump"]) assert.equal(A.fieldContact(kind, 1, 3, 1, 42), false);
  const before = A.fieldContactState().fired;
  A.collision(0.8, false, 0.5);
  assert.equal(A.fieldContactState().fired, before + 1, "player contact remains audible");
  A.setLayer("rivals", true);
  assert.equal(A.fieldContact("squeal", 1, 3, 1, 42), true);
  A.setTune({ rivals: 0 });
  ctx.currentTime += 1;
  assert.equal(A.fieldContact("scrape", 1, 3, 1, 42), false);
  A.setTune({ rivals: 1 });
  assert.equal(A.fieldContact("scrape", 1, 3, 1, 42), true);
});

test("muting rivals cancels their active envelope and leaves active player contact intact", () => {
  for (const mute of [A => A.setLayer("rivals", false), A => A.setTune({ rivals: 0 })]) {
    const { GameAudio: A, ctx, gains } = boot();
    const before = gains.map(n => n.gain.calls.length);
    assert.equal(A.fieldContact("squeal", 1, 3, 1, 42), true);
    const field = gains.find((n, i) => n.gain.calls.length > before[i] && n.gain.calls.some(c => c[0] === "linear" && c[1] > 0));
    assert.ok(field, "a field envelope is scheduled");
    const mid = gains.map(n => n.gain.calls.length);
    A.collision(0.8, false, 0.5);
    const player = gains.find((n, i) => n !== field && n.gain.calls.length > mid[i] && n.gain.calls.some(c => c[0] === "linear" && c[1] > 0));
    assert.ok(player, "a separate player envelope is scheduled");
    const playerCalls = JSON.stringify(player.gain.calls);
    ctx.currentTime += 0.005; mute(A);
    assert.deepEqual(field.gain.calls.slice(-2), [["cancel", ctx.currentTime], ["target", 0, ctx.currentTime, 0.04]]);
    assert.equal(JSON.stringify(player.gain.calls), playerCalls, "player automation is untouched");
    assert.equal(A.fieldContact("scrape", 1, 3, 1, 43), false);
  }
});
