/* rival-audio.test.mjs — the field around you, in the player's track frame.
 *
 * Apex 26 shipped with NO opponent audio and no panner anywhere in the graph:
 * a car alongside was silent, and the mirror was the only cue you had for it.
 * This covers the half that knows about the track — js/audio/rivals.js — where
 * the bugs actually live, because every one of them is a SIGN: left/right,
 * ahead/behind, closing/opening. Get one backwards and the feature is worse
 * than silence, because it lies about where a car is.
 *
 * Run: node --test tests/unit/rival-audio.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";
import { seedGameAudioSignalBridge } from "../helpers/game-audio-signal-bridge.mjs";
import { allocPerCall, AUDIO_STUB_SRC } from "../helpers/alloc-per-call.mjs";

const LAP = 1000;

function load(globals = {}) {
  const sb = { Math, Array, Object, Number, console, ...globals };
  sb.window = sb;
  seedGameAudioSignalBridge(sb);
  const ctx = vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/core/mat4.js"), "utf8"), ctx, { filename: absSrc("js/core/mat4.js") });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/physics/consts.js"), "utf8"), ctx, { filename: absSrc("js/physics/consts.js") });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/audio/rivals.js"), "utf8"), ctx, { filename: absSrc("js/audio/rivals.js") });
  return vm.runInContext("RivalAudio", ctx);
}

const IDLE = 5000, MAX = 15000;
function car(o) { return { s: 0, x: 0, speed: 50, rpm: IDLE, retired: false, ...o }; }
function make(cars) {
  const G = { track: { total: LAP }, cars };
  const R = load().create(G);
  // collect() returns an array built INSIDE the vm realm, whose Array.prototype
  // is not this one — and node:assert/strict makes deepEqual prototype-strict,
  // so a correct result would fail on the realm alone. Copy across the boundary.
  return { collect: (p) => [...R.collect(p)] };
}

function replayAudio() {
  const sb = { console, Log: { info() {} } }; sb.window = sb;
  const ctx = vm.createContext(sb);
  for (const file of ["js/core/mat4.js", "js/physics/consts.js", "js/audio/signal.js", "js/audio/rivals.js", "js/race/car-fields.js", "js/camera/replay-buf.js"])
    vm.runInContext(fs.readFileSync(path.join(ROOT, file), "utf8"), ctx, { filename: absSrc(file) });
  const { ReplayBuf, RivalAudio } = vm.runInContext("({ ReplayBuf, RivalAudio })", ctx);
  const me = car({ s: 100 }), rival = car({ s: 110, finished: false, dnf: "mechanical", finishT: 17 });
  const G = { cars: [me, rival], player: me, track: { total: LAP }, raceT: 2 };
  const ring = ReplayBuf.create(G, undefined, { mode: false, cam: { pos: [0, 6, 0], yaw: 0, pitch: 0, fov: 60 } }), audio = RivalAudio.create(G);
  ring.sample(0, G.cars); rival.finished = true; ring.sample(1, G.cars);
  rival.retired = true; ring.sample(2, G.cars);
  return { G, me, rival, ring, audio, ReplayBuf };
}

test("replay rival retirement follows footage without changing lifecycle authority", () => {
  const { G, me, rival, ring, audio } = replayAudio();
  const authority = () => [rival.retired, rival.finished, rival.dnf, rival.finishT];
  const live = authority();
  assert.equal(audio.collect(me).length, 0);
  assert.equal(ring.beginScrub(false), true);
  for (const [time, voices] of [[0, 1], [0.5, 1], [1, 1], [1.9, 1], [2, 0], [0, 1]]) {
    ring.apply(time);
    assert.equal(audio.collect(me).length, voices, `voices at ${time}`);
    assert.deepEqual(authority(), live);
  }
  ring.endScrub();
  assert.equal(audio.collect(me).length, 0);
  assert.deepEqual(authority(), live);
  assert.equal(G.cars[1], rival);
});

test("replay audio cleanup handles clear, reset and changed field identities", () => {
  for (const action of ["endScrub", "clear", "reset", "replace", "reorder", "partial", "same-array"]) {
    const { G, me, rival, ring, audio, ReplayBuf } = replayAudio();
    ring.beginScrub(false); ring.apply(0);
    assert.equal(audio.collect(me).length, 1);
    if (["endScrub", "clear", "reset"].includes(action)) ring[action]();
    else {
      const fresh = car({ s: 110, retired: true });
      if (action === "replace") G.cars = [me, fresh];
      if (action === "reorder") G.cars = [rival, me];
      if (action === "partial") G.cars = [me];
      if (action === "same-array") G.cars[1] = fresh;
      // A lazy read must release stale ownership even before another seek.
      assert.equal(ReplayBuf.audioRetired(rival), true, action);
      assert.equal(ring.apply(0), false, action);
      assert.equal(fresh.retired, true);
    }
    assert.equal(ReplayBuf.audioRetired(rival), true, action);
    assert.equal(audio.collect(me).length, 0, action);
    assert.equal(rival.retired, true);
    assert.equal(rival.finished, true);
  }
});

test("replay audio ownership cleanup does not erase a newer instance", () => {
  const { G, me, rival, ring, audio, ReplayBuf } = replayAudio();
  const other = ReplayBuf.create(G, undefined, { mode: false, cam: { pos: [0, 6, 0], yaw: 0, pitch: 0, fov: 60 } });
  other.sample(0, G.cars); other.sample(1, G.cars);
  ring.beginScrub(false); ring.apply(0);
  other.beginScrub(false); other.apply(0);
  ring.clear();
  assert.equal(audio.collect(me).length, 0, "newer retired footage survives older cleanup");
  other.endScrub();
  assert.equal(ReplayBuf.audioRetired(rival), true);
  assert.equal(ReplayBuf.audioRetired(car({ retired: false })), false, "unowned live fallback");
});

test("a car alongside on your LEFT reads negative lateral, and on your right positive", () => {
  const me = car({ s: 500, x: 0 });
  const left = car({ s: 500, x: -3 });
  const right = car({ s: 500, x: 4 });
  const got = make([me, left, right]).collect(me);
  assert.equal(got.length, 2, "both cars are within range");
  const lats = got.map((r) => r.lat).sort((a, b) => a - b);
  assert.deepEqual(lats, [-3, 4], "lateral is metres to the RIGHT of you, signed");
  for (const r of got) assert.equal(r.arc, 0, "side by side is zero arc gap");
});

test("mobile engine voice cap keeps car→slot stable across a rank swap (BUGS M32)", () => {
  // RivalAudio collected 4 slots; the mobile engine only builds 2. Binding the
  // nearest cars to slots 2/3 made setRivals fall back to rank and swap voices.
  const sb = { Math, Array, Object, Number, console, GLX: { isMobile: true, mobileTier: true },
    GameAudio: { rivalVoiceCount: () => 2 } };
  sb.window = sb;
  seedGameAudioSignalBridge(sb);
  const ctx = vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/core/mat4.js"), "utf8"), ctx, { filename: absSrc("js/core/mat4.js") });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/physics/consts.js"), "utf8"), ctx, { filename: absSrc("js/physics/consts.js") });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/audio/rivals.js"), "utf8"), ctx, { filename: absSrc("js/audio/rivals.js") });
  const RivalAudio = vm.runInContext("RivalAudio", ctx);
  const me = car({ s: 100, x: 0 });
  const near = car({ s: 108, x: -2 });
  const mid = car({ s: 116, x: 2 });
  const far = car({ s: 130, x: 0 });
  const farther = car({ s: 140, x: 1 });
  const G = { track: { total: LAP }, cars: [me, near, mid, far, farther] };
  const R = RivalAudio.create(G);
  const first = [...R.collect(me)];
  assert.equal(first.length, 4, "pass-by still hears four rivals");
  assert.ok(first[0].slot <= 1 && first[1].slot <= 1, "nearest two bind into the engine voice cap");
  assert.ok(first[2].slot >= 2 && first[3].slot >= 2, "farther cars keep high slots for whoosh only");
  const slotNear = first.find((r) => Math.abs(r.arc - 8) < 0.5).slot;
  const slotMid = first.find((r) => Math.abs(r.arc - 16) < 0.5).slot;
  // Swap distances so mid becomes nearest — slots must stay with the cars.
  near.s = 116; mid.s = 108;
  const second = [...R.collect(me)];
  assert.equal(second.find((r) => Math.abs(r.arc - 8) < 0.5).slot, slotMid, "ex-mid keeps its voice after becoming nearest");
  assert.equal(second.find((r) => Math.abs(r.arc - 16) < 0.5).slot, slotNear, "ex-near keeps its voice after dropping back");
});

test("ahead is positive arc, behind is negative — across the start/finish wrap", () => {
  // The wrap is where an arc-frame bug hides: a car 10 m up the road from you
  // at s=995 is at s=5, and a naive subtraction calls that 990 m BEHIND.
  const me = car({ s: 995 });
  const ahead = car({ s: 5 });      // 10 m in front, over the line
  const behind = car({ s: 985 });   // 10 m back
  const got = make([me, ahead, behind]).collect(me);
  const byArc = got.slice().sort((a, b) => a.arc - b.arc);
  assert.equal(byArc.length, 2);
  assert.equal(byArc[0].arc, -10, "the car behind is 10 m behind, not 990 ahead");
  assert.equal(byArc[1].arc, 10, "the car ahead is 10 m ahead, not -990");
});

test("approach is positive only when the gap is actually CLOSING", () => {
  const me = car({ s: 500, speed: 60 });
  // A car AHEAD going slower than you: you are closing.
  let got = make([me, car({ s: 520, speed: 40 })]).collect(me);
  assert.ok(got[0].approach > 0, "catching a slower car ahead must read as approaching");
  // A car AHEAD pulling away: opening.
  got = make([me, car({ s: 520, speed: 80 })]).collect(me);
  assert.ok(got[0].approach < 0, "a car ahead pulling away must read as opening");
  // A car BEHIND going faster: closing on you.
  got = make([me, car({ s: 480, speed: 80 })]).collect(me);
  assert.ok(got[0].approach > 0, "a faster car behind must read as approaching");
  // A car BEHIND dropping back: opening.
  got = make([me, car({ s: 480, speed: 40 })]).collect(me);
  assert.ok(got[0].approach < 0, "a car behind dropping back must read as opening");
});

test("only the nearest few survive, nearest first, and the far field is dropped", () => {
  const me = car({ s: 500 });
  const field = [me];
  for (let i = 1; i <= 12; i++) field.push(car({ s: 500 + i * 5 }));   // 5..60 m ahead
  field.push(car({ s: 800 }));                                        // 300 m away
  const got = make(field).collect(me);
  assert.equal(got.length, 4, "the pool is four voices, so four rivals");
  for (let i = 1; i < got.length; i++)
    assert.ok(got[i].dist >= got[i - 1].dist, "nearest first");
  assert.deepEqual(got.map((r) => r.arc), [5, 10, 15, 20], "and they are the four nearest");
  assert.ok(got.every((r) => r.dist <= 150), "nothing beyond the audible range is returned");
});

test("the audible radius reaches out to 150 m, and stops there", () => {
  const me = car({ s: 500 });
  const far = car({ s: 620 });     // 120 m up the road: fading, but there
  const gone = car({ s: 660 });    // 160 m: past the edge
  const got = make([me, far, gone]).collect(me);
  assert.equal(got.length, 1, "one of the two is in range");
  assert.equal(got[0].arc, 120, "and it is the nearer one");
});

test("retired cars and the player are never in the field", () => {
  const me = car({ s: 500 });
  const ghost = car({ s: 505, retired: true });
  const real = car({ s: 510 });
  const got = make([me, ghost, real]).collect(me);
  assert.equal(got.length, 1, "a retired car makes no noise, and you are not your own rival");
  assert.equal(got[0].arc, 10);
});

test("rev is normalised from their own rpm", () => {
  const me = car({ s: 500 });
  const idling = car({ s: 505, rpm: IDLE });
  const flat = car({ s: 510, rpm: MAX });
  const got = make([me, idling, flat]).collect(me);
  assert.equal(got[0].rev, 0, "idle is 0");
  assert.equal(got[1].rev, 1, "redline is 1");
});

test("emitFieldSfx is exported and is a no-op without GameAudio.fieldContact", () => {
  const me = car({ s: 500 });
  const R = load().create({ track: { total: LAP }, cars: [me, car({ s: 510, wheelLock: 1, speed: 40 })] });
  assert.equal(typeof R.emitFieldSfx, "function");
  assert.doesNotThrow(() => R.emitFieldSfx(me));
});

test("field squeals sample pace once per skidding field and pick up the next frame's pace", () => {
  const emitted = [], me = car({});
  const sliding = car({ px: 1, pz: 2, speed: 10 }), locking = car({ px: 3, pz: 4, speed: 20 });
  let top = 100, reads = 0;
  const audio = load({ GameAudio: { fieldContact: (...args) => emitted.push(args) } }).create({
    track: { total: LAP }, cars: [me, sliding, locking], vTop() { reads++; return top; },
  });
  audio.emitFieldSfx(me);
  assert.equal(reads, 0);
  assert.deepEqual(emitted, []);
  sliding.skidIntensity = 0.6;
  locking.wheelLock = 0.8;
  audio.emitFieldSfx(me);
  assert.equal(reads, 1);
  assert.deepEqual(emitted, [["squeal", 0.6, 1, 2, 1], ["squeal", 0.8, 3, 4, 2]]);
  emitted.length = 0;
  top = 200;
  audio.emitFieldSfx(me);
  assert.equal(reads, 2);
  assert.deepEqual(emitted, [["squeal", 0.8, 3, 4, 2]]);
});

test("the returned rows are reused, so a caller must read them before the next call", () => {
  // Not a wart to fix — a contract to state. This runs beside setEngine every
  // frame, and allocating a row per car would hand the GC 21 objects a frame to
  // keep four. The test exists so the reuse is deliberate and known.
  const me = car({ s: 500 });
  const R = load().create({ track: { total: LAP }, cars: [me, car({ s: 510 })] });
  const first = R.collect(me);
  const rowA = first[0];
  const second = R.collect(me);
  assert.equal(second[0], rowA, "the same row objects come back");
});

test("an empty or impossible field is quiet, not a crash", () => {
  const me = car({ s: 500 });
  assert.deepEqual(make([me]).collect(me), [], "alone on track is silence");
  assert.deepEqual(make([me]).collect(null), [], "no player yet");
  const noTrack = load().create({ track: null, cars: [me] });
  assert.deepEqual([...noTrack.collect(me)], [], "no track yet");
  const noS = load().create({ track: { total: LAP }, cars: [me, car({ s: null })] });
  assert.deepEqual([...noS.collect(me)], [], "a car with no arc position is skipped");
});

test("each rival carries its own power unit's voice, and it follows the car through a re-sort", () => {
  const me = car({ s: 500 });
  const ferrari = car({ s: 530, team: { engine: "Ferrari" } });
  const audi = car({ s: 510, team: { engine: "Audi" } });
  const privateer = car({ s: 520 });
  const got = make([me, ferrari, audi, privateer]).collect(me);
  assert.deepEqual(got.map((r) => [r.arc, r.voice]), [[10, "Audi"], [20, ""], [30, "Ferrari"]],
    "nearest first, each slot keeping ITS car's engine (engine.js falls back to default for \"\")");
});

// ── voice binding (2026-10-04) ─────────────────────────────────────────────
// engine.js plays each row on voice `row.slot`. It used to play row i on voice
// i — the distance RANK — so two rivals swapping places swapped voices: pans
// glided across each other and each note jumped by the slot-detune delta,
// exactly when they were side by side.

test("a voice stays with its car through a rank swap", () => {
  const me = car({ s: 500 });
  const a = car({ s: 510 }), b = car({ s: 520 });
  const R = load().create({ track: { total: LAP }, cars: [me, a, b] });
  const slotOf = (rows, arc) => rows.find((r) => r.arc === arc).slot;
  let rows = [...R.collect(me)];
  const slotA = slotOf(rows, 10), slotB = slotOf(rows, 20);
  assert.notEqual(slotA, slotB, "two cars, two voices");
  a.s = 525;   // a passes b: the nearest-first order flips
  rows = [...R.collect(me)];
  assert.deepEqual(rows.map((r) => r.arc), [20, 25], "the rows are still nearest first");
  assert.equal(slotOf(rows, 25), slotA, "car a kept its voice");
  assert.equal(slotOf(rows, 20), slotB, "car b kept its voice");
});

test("a voice is handed on only when its car leaves the voiced set", () => {
  const me = car({ s: 500 });
  const field = [me];
  for (let i = 1; i <= 4; i++) field.push(car({ s: 500 + i * 10 }));   // 10..40 m ahead
  const late = car({ s: 700 });                                         // out of range
  field.push(late);
  const R = load().create({ track: { total: LAP }, cars: field });
  const first = [...R.collect(me)].map((r) => ({ arc: r.arc, slot: r.slot }));
  assert.deepEqual(first.map((r) => r.slot).sort(), [0, 1, 2, 3], "four cars hold the four voices");
  const slot40 = first.find((r) => r.arc === 40).slot;
  late.s = 505;   // a newcomer, nearer than all four: the 40 m car drops out
  const rows = [...R.collect(me)];
  assert.equal(rows[0].arc, 5);
  assert.equal(rows[0].slot, slot40, "the newcomer takes the voice the departed car freed");
  for (const r of rows.slice(1))
    assert.equal(r.slot, first.find((f) => f.arc === r.arc).slot, `the car at ${r.arc} m kept its voice`);
});

test("net-owned rivals are flagged for heavier engine pitch smoothing", () => {
  const me = car({ s: 500 });
  const remote = car({ s: 510 });
  const ai = car({ s: 515 });
  const G = {
    track: { total: LAP },
    cars: [me, remote, ai],
    wireId: (c) => G.cars.indexOf(c),
    netPlay: { active: () => true, owns: (c) => c === remote },
  };
  const got = load().create(G).collect(me);
  const byArc = Object.fromEntries(got.map((r) => [r.arc, r]));
  assert.equal(byArc[10].net, true, "net-owned rival");
  assert.equal(byArc[15].net, false, "local AI rival");
  assert.equal(byArc[10].key, 1);
});

test("field audio only resolves the audible four and samples pace when a tyre squeal is possible", () => {
  const me = car({ s: 500 });
  const rivals = Array.from({ length: 21 }, (_, i) => car({ s: 605 - i * 5 }));
  let projections = 0, owners = 0, paceReads = 0, top = 100;
  const squeals = [];
  const audio = load({
    Tracks: { sample(_track, s, out) { projections++; out.p[0] = s; } },
    GameAudio: { fieldContact(...args) { squeals.push(args); } },
  }).create({
    track: { total: LAP }, cars: [me, ...rivals],
    vTop() { paceReads++; return top; },
    netPlay: { active: () => true, owns(c) { owners++; return c === rivals[20]; } },
  });
  const rows = Array.from(audio.collect(me), r => [r.key, r.wx, r.net]);
  assert.deepEqual(rows, [[21, 505, true], [20, 510, false], [19, 515, false], [18, 520, false]]);
  assert.deepEqual([projections, owners], [4, 4]);
  audio.emitFieldSfx(me);
  assert.equal(paceReads, 0);
  for (const c of rivals.slice(0, 2)) { c.wheelLock = 0.8; c.speed = 10; }
  audio.emitFieldSfx(me);
  assert.deepEqual(squeals.map(args => args[4]), [1, 2]);
  assert.equal(paceReads, 1);
  top = 200;
  audio.emitFieldSfx(me);
  assert.equal(paceReads, 2);
  assert.equal(squeals.length, 2, "pace is read afresh on the next call");
});

test("sprayAhead is rivals-ahead within 40 m only (Radio r9 wet wake)", () => {
  const RA = load();
  assert.equal(RA.sprayAhead(null), 0);
  assert.equal(RA.sprayAhead([]), 0);
  assert.equal(RA.sprayAhead([{ arc: -5, dist: 5 }]), 0, "behind is not a wake");
  assert.equal(RA.sprayAhead([{ arc: 0, dist: 3 }]), 0, "alongside is not a wake");
  assert.equal(RA.sprayAhead([{ arc: 50, dist: 50 }]), 0, "past 40 m is silent");
  assert.equal(RA.sprayAhead([{ arc: 20, dist: 20 }]), 0.5, "20 m ahead is half wake");
  assert.equal(RA.sprayAhead([{ arc: 0, dist: 0 }, { arc: 8, dist: 8 }, { arc: 30, dist: 30 }]),
    0.8, "nearest ahead wins (8 m → 0.8)");
});

// ── camera-relative pan (Radio r6 f3) ─────────────────────────────────────

const CHASE_PAN_FIXTURES = [
  { lat: -3, arc: 0, pan: -0.85 },
  { lat: 4, arc: 0, pan: 0.85 },
  { lat: 0, arc: 40, pan: 0 },
  { lat: 3, arc: 1, pan: 0.85 * (3 / 4) },
  { lat: -2, arc: 50, pan: 0.85 * (-2 / 53) },
];

const ENGINE_SRC = ["js/audio/tone-model.js", "js/audio/signal.js", "js/audio/soundtrack.js", "js/audio/radio-fx.js", "js/audio/kerb-rumble.js", "js/audio/mix-duck.js", "js/audio/cues.js", "js/audio/venue.js", "js/audio/engine-ctx.js", "js/audio/engine.js"]
  .map((f) => fs.readFileSync(path.join(ROOT, f), "utf8")).join("\n").replace(/^const\b/gm, "var");

function bootRivalPanEngine(basisRef) {
  const param = (v) => ({
    value: v, sets: 0,
    setTargetAtTime(x) { this.value = x; this.sets++; },
    setValueAtTime(x) { this.value = x; },
    exponentialRampToValueAtTime(x) { this.value = x; },
    cancelScheduledValues() {},
  });
  const node = (kind) => ({
    kind, connect: () => node(kind), disconnect() {},
    gain: param(1), frequency: param(8000), Q: param(1), detune: param(0), playbackRate: param(1),
    pan: param(0), threshold: param(-24), knee: param(30), ratio: param(12), attack: param(0.003), release: param(0.25),
    type: "", loop: false, start() {}, stop() {},
  });
  const ctx = {
    currentTime: 0, state: "running", sampleRate: 44100, destination: node("dest"),
    createGain: () => node("gain"), createBiquadFilter: () => node("biquad"),
    createOscillator: () => node("osc"), createBufferSource: () => node("src"),
    createStereoPanner: () => node("panner"), createDynamicsCompressor: () => node("comp"),
    createAnalyser: () => node("analyser"), createWaveShaper: () => node("shaper"),
    createConvolver: () => node("convolver"),
    createBuffer: (ch, len, sr) => ({ sampleRate: sr, length: len, duration: len / sr, numberOfChannels: ch, getChannelData: () => new Float32Array(len) }),
    decodeAudioData: (_a, ok) => ok({ sampleRate: 44100, length: 44100, duration: 1, numberOfChannels: 1, getChannelData: () => new Float32Array(44100) }),
    resume: () => Promise.resolve(), close() {}, onstatechange: null,
  };
  const sb = {
    Math, console, Object, Array, Number, JSON, parseFloat, isFinite, Float32Array,
    Log: { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false },
    document: { addEventListener() {}, hidden: false }, addEventListener() {}, navigator: {}, localStorage: { getItem: () => null, setItem() {} },
    setTimeout: (fn) => { fn(); return 1; }, clearTimeout() {},
    AudioContext: function () { return ctx; },
    fetch: () => new Promise(() => {}),
    GameCams: { getListenerBasis: () => basisRef.current },
  };
  sb.window = sb;
  const vctx = vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/core/mat4.js"), "utf8").replace(/^const\b/gm, "var"), vctx, { filename: absSrc("js/core/mat4.js") });
  vm.runInContext(ENGINE_SRC, vctx, { filename: absSrc("js/audio/engine.js") });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/audio/rivals.js"), "utf8").replace(/^const\b/gm, "var"), vctx, { filename: absSrc("js/audio/rivals.js") });
  vm.runInContext("RivalAudio.attach = function(){}; RivalAudio.setMix = function(){};", vctx);
  const GameAudio = vm.runInContext("GameAudio", vctx);
  GameAudio.init();
  GameAudio.startEngine();
  return GameAudio;
}

function rivalPan(row, basis) {
  const A = bootRivalPanEngine({ current: basis });
  A.setRivals([row]);
  return A.rivalState()[0].pan;
}

// The listener basis is the one vantage.js publishes: right = (-fwdZ, fwdX), so
// forward (1,0) has right (0,+1) and the visual LEFT is -z (round-2 hunt F15: the
// fixtures had the mirrored basis, so no test pinned the real convention).
test("external camera: rival on the visual left pans negative; 180° yaw flips the sign", () => {
  const leftBasis = { external: true, x: 0, z: 0, fwdX: 1, fwdZ: 0, rightX: 0, rightZ: 1, valid: true };
  const flipBasis = { external: true, x: 0, z: 0, fwdX: -1, fwdZ: 0, rightX: 0, rightZ: -1, valid: true };
  const row = { lat: 0, arc: 10, wx: 0, wz: -12, rev: 0.5, approach: 0, slot: 0 };
  const panLeft = rivalPan(row, leftBasis);
  const panFlip = rivalPan(row, flipBasis);
  assert.ok(panLeft < -0.2, `visual left should pan negative, got ${panLeft}`);
  assert.ok(panFlip > 0.2, `flipped camera should pan positive, got ${panFlip}`);
  assert.ok(Math.sign(panLeft) !== Math.sign(panFlip), "pan sign follows the camera, not the car frame");
});

test("external camera: rival ahead or behind the line of sight pans near centre", () => {
  const basis = { external: true, x: 0, z: 0, fwdX: 1, fwdZ: 0, rightX: 0, rightZ: 1, valid: true };
  const ahead = rivalPan({ lat: 0, arc: 0, wx: 40, wz: 0, rev: 0.5, approach: 0, slot: 0 }, basis);
  const behind = rivalPan({ lat: 0, arc: 0, wx: -30, wz: 0, rev: 0.5, approach: 0, slot: 0 }, basis);
  assert.ok(Math.abs(ahead) < 0.05, `ahead pan ${ahead} should be near 0`);
  assert.ok(Math.abs(behind) < 0.05, `behind pan ${behind} should be near 0`);
});

test("chase and missing camera basis keep the pre-fix player-track pan law", () => {
  for (const f of CHASE_PAN_FIXTURES) {
    const row = { lat: f.lat, arc: f.arc, rev: 0.6, approach: 0, slot: 0 };
    const chase = rivalPan(row, { external: false, valid: true, x: 0, z: 0, fwdX: 1, fwdZ: 0, rightX: 0, rightZ: 1 });
    const missing = rivalPan(row, null);
    assert.ok(Math.abs(chase - f.pan) < 1e-4, `chase ${f.lat},${f.arc} expected ${f.pan}, got ${chase}`);
    assert.ok(Math.abs(missing - f.pan) < 1e-4, `fallback ${f.lat},${f.arc} expected ${f.pan}, got ${missing}`);
  }
});

test("onboard → TV external flag clears cached pan targets so the next aim reschedules", () => {
  const row = { lat: 3, arc: 5, wx: 50, wz: 53, rev: 0.6, approach: 0, slot: 0 };
  const basisRef = {
    current: { external: false, valid: true, x: 0, z: 0, fwdX: 1, fwdZ: 0, rightX: 0, rightZ: 1 },
  };
  const A = bootRivalPanEngine(basisRef);
  A.setRivals([row]);
  const st0 = A.rivalState()[0];
  basisRef.current = { external: true, x: 0, z: 0, fwdX: 1, fwdZ: 0, rightX: 0, rightZ: 1, valid: true };
  A.setRivals([row]);
  const st1 = A.rivalState()[0];
  assert.notEqual(st1.pan, st0.pan, "camera-relative pan differs from player-track pan for the same row");
  assert.ok(Math.abs(st1.pan) <= 0.85 && Math.abs(st0.pan) <= 0.85, "both laws stay inside the hard-pan clamp");
});

function loadGameCams() {
  const globals = { Math, JSON, Object, Array, Number, console, Tracks: null };
  globals.CamTune = { get: () => 0, cornerLead: () => 0, apply: (_, __, ___, fov) => fov };
  const ctx = vm.createContext(globals);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/core/mat4.js"), "utf8"), ctx, { filename: absSrc("js/core/mat4.js") });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/camera/vantage-ride.js"), "utf8"), ctx, { filename: absSrc("js/camera/vantage-ride.js") });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/camera/vantage.js"), "utf8"), ctx, { filename: absSrc("js/camera/vantage.js") });
  return vm.runInContext("GameCams", ctx);
}

test("free listener basis is replaced when chase vantage publishes after dbgCam clears", () => {
  const GameCams = loadGameCams();
  const eye = [0, 2, 0], tgt = [50, 2, 0];
  GameCams.publishListenerBasis("free", eye, tgt);
  assert.equal(GameCams.getListenerBasis().external, true);
  GameCams.publishListenerBasis("chase", eye, tgt);
  assert.equal(GameCams.getListenerBasis().external, false, "no stale external basis after chase solve");
});

test("applyFreeCam copies dbgCam into the camera vectors and publishes an external free basis", () => {
  const GameCams = loadGameCams();
  const eyeOut = [0, 0, 0], tgtOut = [0, 0, 0];
  GameCams.applyFreeCam({ eye: [1, 2, 3], target: [11, 2, 3] }, eyeOut, tgtOut);
  assert.deepEqual(eyeOut, [1, 2, 3]);
  assert.deepEqual(tgtOut, [11, 2, 3]);
  const b = GameCams.getListenerBasis();
  assert.equal(b.external, true);
  assert.ok(Math.abs(b.fwdX - 1) < 1e-9 && Math.abs(b.fwdZ) < 1e-9, "forward follows eye->target");
});

test("render republishes listener basis from dbgCam after camVantage (TV director / free cam)", () => {
  const body = fs.readFileSync(path.join(ROOT, "js/game.js"), "utf8");
  const renderStart = body.indexOf("function render(");
  const dbgIdx = body.indexOf("if (dbgCam) {", renderStart);
  // #7678: the TV director holds its last shot (tvHold) while dbgCam owns the picture; else camVantage.
  const vantIdx = body.indexOf("const vant = ", renderStart);
  assert.ok(vantIdx > renderStart && vantIdx < dbgIdx, "camVantage runs in render before dbgCam overrides the picture");
  assert.match(body.slice(vantIdx, body.indexOf("\n", vantIdx)), /camVantage\(mode,/, "the vantage line still calls camVantage(mode, ...)");
  assert.match(body.slice(dbgIdx, dbgIdx + 520),
    /GameCams\.applyFreeCam\(dbgCam, camEye, camTgt\)/,
    "dbgCam must be the last listener-basis write before audio reads it");
});

test("Doppler closing speed is the line-of-sight component: zero when level, full when in line", () => {
  // -(arc/dist)·Δv, not -sign(arc)·Δv: the old form flipped the full Δv across
  // arc = 0 — a ~300-cent pitch step in 0.2 m as a car came past.
  const me = car({ s: 500, x: 0, speed: 60 });
  const at = (s, x, speed) => make([me, car({ s, x, speed })]).collect(me)[0].approach;
  assert.equal(Math.abs(at(500, 2, 90)), 0, "a car level with you neither closes nor opens");
  const ahead = at(530, 0, 40);   // dead ahead, 20 m/s slower: closing at the full 20
  assert.ok(Math.abs(ahead - 20) < 1e-9, `in line it is the full Δv, got ${ahead}`);
  const oblique = at(501, 2, 30);   // 1 m ahead, 2 m across, 30 m/s slower
  assert.ok(Math.abs(oblique - 30 / Math.hypot(1, 2)) < 1e-9, `oblique is (arc/dist)·Δv, got ${oblique}`);
  const justBehind = at(499.9, 2, 30), justAhead = at(500.1, 2, 30);
  // ±0.1 m of arc at 2 m across is ±1.5 m/s of closing; the old form jumped 60.
  assert.ok(Math.abs(justAhead - justBehind) < 4, `crossing arc 0 must not step the closing speed (${justBehind} -> ${justAhead})`);
});

// ── Pass-by aim epsilon (ON by default; ?lab=noRivalEps is the off switch) ─
// A fake AudioContext whose params COUNT setTargetAtTime calls, driven by a
// recorded slow-drift sequence: a car 40 m ahead closing at 2 m/s while it
// eases 1 m across, plus a second car holding station 70 m back; 10 s at 60 fps.
function passByRig(search) {
  const sb = { Math, Array, Object, Number, console, URLSearchParams };
  if (search != null) sb.location = { search };
  sb.window = sb;
  const vctx = vm.createContext(sb);
  for (const file of ["js/core/mat4.js", "js/physics/consts.js", "js/audio/signal.js", "js/audio/rivals.js"])
    vm.runInContext(fs.readFileSync(path.join(ROOT, file), "utf8"), vctx, { filename: absSrc(file) });
  const RivalAudio = vm.runInContext("RivalAudio", vctx);
  const calls = { n: 0 };
  const param = (v) => { const p = { value: v, setTargetAtTime(x) { calls.n++; p.value = x; } }; return p; };
  const node = (kind) => {
    const n = { kind, plugged: 0, connect(t) { n.plugged++; return t; }, disconnect() { n.plugged = 0; }, start() {}, stop() {},
      gain: param(1), frequency: param(440), Q: param(1), playbackRate: param(1), pan: param(0) };
    return n;
  };
  const ctx = { currentTime: 0, sampleRate: 8000, destination: node("dest"),
    createBuffer: (ch, len, sr) => ({ getChannelData: () => new Float32Array(len), sampleRate: sr }),
    createBufferSource: () => node("src"), createBiquadFilter: () => node("biquad"),
    createGain: () => node("gain"), createStereoPanner: () => node("panner") };
  RivalAudio.attach(ctx, ctx.destination);
  const me = car({ s: 500, x: 0, speed: 60 });
  const lead = car({ s: 540, x: 2, speed: 58 });
  const tail = car({ s: 430, x: -1, speed: 60 });
  const R = RivalAudio.create({ track: { total: LAP }, cars: [me, lead, tail] });
  const frame = (dt) => {
    ctx.currentTime += dt;
    for (const c of [me, lead, tail]) c.s += c.speed * dt;
    R.collect(me);
  };
  return { RivalAudio, R, ctx, calls, me, lead, frame };
}
function drift(search) {
  const rig = passByRig(search);
  rig.frame(1 / 60);                       // first aim
  const first = rig.calls.n;
  for (let i = 0; i < 600; i++) { rig.lead.x = 2 - i / 600; rig.frame(1 / 60); }
  return { rig, first, drift: rig.calls.n - first };
}

test("by default the pass-by epsilon re-aims a slow drift far less, and a large step still issues at once", () => {
  const on = drift(null), other = drift("?lab=audioIdle"), garbage = drift("?lab=%E0%A4%A");
  assert.equal(on.first, 10, "first frame: 4 params on each of 2 voiced cars, gain on each free voice");
  // 639 → 26 over 600 frames (1.07 → 0.04 calls per frame). Red before the default flip: 639.
  assert.equal(on.drift, 26, "600 drift frames: far fewer calls with the per-param thresholds");
  assert.equal(other.drift, 26, "a different lab leaves the epsilon on");
  assert.equal(garbage.drift, 26, "a malformed lab param stays on, not a throw");
  // A big jump (the lead car is suddenly 5 m away) clears every threshold.
  const { rig } = on;
  const leadVoice = rig.RivalAudio._test.passByVoices().find((x) => x.key === 1);
  const gainBefore = leadVoice.gain.gain.value;
  const n0 = rig.calls.n;
  rig.lead.s = rig.me.s + 5; rig.lead.x = 0.5;
  rig.frame(1 / 60);
  assert.ok(rig.calls.n - n0 >= 3, `a step re-aims gain, filter and pan at once (got ${rig.calls.n - n0})`);
  assert.ok(leadVoice.gain.gain.value > gainBefore * 3, "the gain target follows the step on the same frame");
  // Exactly 0 always lands: the car drops out of range, so its voice goes silent.
  rig.lead.s = rig.me.s + 400;
  const n1 = rig.calls.n;
  rig.frame(1 / 60);
  assert.equal(leadVoice.gain.gain.value, 0, "an out-of-range voice lands on an exact 0");
  assert.ok(rig.calls.n > n1);
});

test("?lab=noRivalEps restores the pre-epsilon call count on a slow drift", () => {
  const off = drift("?lab=noRivalEps"), combo = drift("?lab=noRivalEps,audioIdle");
  // 639 is what the pre-epsilon rivals.js (d7d7617b) issues on this sequence.
  assert.equal(off.drift, 639, "the off switch restores the dense aimParam");
  assert.equal(combo.drift, 639, "…and works beside another lab");
  assert.equal(off.first, 10, "first aim is unchanged");
});

// ── aimParam opts: built once, not per call (#13132 m1) ─────────────────────
// applyPassBy aims four params per voiced slot per frame; each call built a
// { key, abs, eps } literal (50 B per setMix over the pool before the fix).
test("aimParam allocates no opts object per call (setMix over the pass-by pool)", () => {
  const r = allocPerCall(`(() => { ${AUDIO_STUB_SRC}
    RivalAudio.attach(ctx, ctx.destination);
    return (i) => { ctx.currentTime = i * 0.016; RivalAudio.setMix(1 + (i & 1)); };
  })()`, { prelude: [path.join(ROOT, "js/audio/signal.js"), path.join(ROOT, "js/audio/rivals.js")] });
  assert.equal(r.gcInside, false, "a GC landed inside every window: the measurement is void");
  assert.equal(r.bytesPerCall, 0, `setMix allocates ${r.bytes} B over 20000 calls`);
});

test("the pass-by aims reuse one opts object per epsilon across frames", () => {
  for (const search of [null, "?lab=noRivalEps"]) {
    const sb = { Math, Array, Object, Number, console, URLSearchParams };
    if (search != null) sb.location = { search };
    sb.window = sb;
    const vctx = vm.createContext(sb);
    for (const file of ["js/core/mat4.js", "js/physics/consts.js", "js/audio/signal.js"])
      vm.runInContext(fs.readFileSync(path.join(ROOT, file), "utf8"), vctx, { filename: absSrc(file) });
    const seen = new Set();
    sb.__seen = seen;
    vm.runInContext("GameAudioSignal = Object.assign({}, GameAudioSignal, { aim(p, tg, t, tau, o) { __seen.add(o); } });", vctx);
    vm.runInContext(fs.readFileSync(path.join(ROOT, "js/audio/rivals.js"), "utf8"), vctx, { filename: absSrc("js/audio/rivals.js") });
    const RivalAudio = vm.runInContext("RivalAudio", vctx);
    const param = () => ({ value: 0, setTargetAtTime() {} });
    const node = () => ({ connect(t) { return t; }, disconnect() {}, start() {}, stop() {},
      gain: param(), frequency: param(), Q: param(), playbackRate: param(), pan: param() });
    const ctx = { currentTime: 0, sampleRate: 8000, destination: node(),
      createBuffer: (ch, len, sr) => ({ getChannelData: () => new Float32Array(len), sampleRate: sr }),
      createBufferSource: node, createBiquadFilter: node, createGain: node, createStereoPanner: node };
    RivalAudio.attach(ctx, ctx.destination);
    const me = car({ s: 500, speed: 60 }), lead = car({ s: 540, x: 2, speed: 58 }), tail = car({ s: 430, x: -1, speed: 60 });
    const R = RivalAudio.create({ track: { total: LAP }, cars: [me, lead, tail] });
    for (let i = 0; i < 120; i++) {
      ctx.currentTime += 1 / 60;
      for (const c of [me, lead, tail]) c.s += c.speed / 60;
      R.collect(me);
      RivalAudio.setMix(1 + (i & 1));
    }
    // gain, rate, pan, cut and the plain (setMix) aim: five objects for 120 frames, never one per call.
    assert.equal(seen.size, 5, `${search || "default"}: 120 frames used ${seen.size} opts objects`);
    const eps = [...seen].map((o) => o.eps).filter(Boolean);
    assert.equal(eps.length, search ? 0 : 4, "one distinct epsilon per pass-by param, none under noRivalEps");
    assert.equal(new Set(eps).size, eps.length, "no two params share an epsilon object");
    for (const o of seen) {
      assert.ok(Object.isFrozen(o), "opts are frozen");
      assert.equal(o.key, "_apexPassTgt");
      if (search) assert.equal(o.eps, undefined, "noRivalEps drops every epsilon");
    }
  }
});

// ── #13715: idle contact voices, parked radio compressors, one noise buffer per ctx ──
function wiredNode(kind) {
  const p = () => ({ value: 0, setValueAtTime() {}, setTargetAtTime() {}, cancelScheduledValues() {},
    linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} });
  const n = { kind, out: new Set(), gain: p(), frequency: p(), Q: p(), playbackRate: p(), pan: p(), detune: p(),
    threshold: p(), ratio: p(), attack: p(), release: p(), knee: p(),
    connect(to) { n.out.add(to); return to; }, disconnect() { n.out.clear(); }, start() {}, stop() {} };
  return n;
}
function wiredCtx() {
  let buffers = 0;
  const ctx = { currentTime: 0, sampleRate: 8000, state: "running", destination: wiredNode("dest"),
    createBuffer: (ch, len, sr) => { buffers++; return { getChannelData: () => new Float32Array(len), sampleRate: sr, duration: len / sr }; },
    createBufferSource: () => wiredNode("src"), createBiquadFilter: () => wiredNode("biquad"), createGain: () => wiredNode("gain"),
    createStereoPanner: () => wiredNode("panner"), createOscillator: () => wiredNode("osc"),
    createWaveShaper: () => wiredNode("shaper"), createDynamicsCompressor: () => wiredNode("comp") };
  return { ctx, buffers: () => buffers };
}
function loadRivals(files) {
  const sb = { console, Log: { info() {}, warn() {}, debug() {}, error() {} } }; sb.window = sb;
  const c = vm.createContext(sb);
  for (const file of files) vm.runInContext(fs.readFileSync(path.join(ROOT, file), "utf8"), c, { filename: absSrc(file) });
  return vm.runInContext("RivalAudio", c);
}
const RIVAL_FILES = ["js/core/mat4.js", "js/physics/consts.js", "js/audio/signal.js", "js/audio/rivals.js"];

test("contact voices unplug from the sfx bus on idle(true) and replug on idle(false) or the next contact (#13715)", () => {
  const RivalAudio = loadRivals(RIVAL_FILES);
  const { ctx } = wiredCtx();
  const panners = [];
  ctx.createStereoPanner = () => { const n = wiredNode("panner"); panners.push(n); return n; };
  const bus = wiredNode("sfxBus");
  const ev = RivalAudio.engineVoices;
  ev.bind({ ctx: () => ctx, sfxOk: () => true, sfxBus: () => bus, lowPower: () => false, engineOn: () => true,
    tune: () => ({ rivals: 1 }), layers: () => ({ rivals: true }), now: () => ctx.currentTime,
    clamp01: (x) => Math.max(0, Math.min(1, x)), env() {}, impactLevel: () => 1 });
  ev.buildContacts();
  assert.equal(panners.length, 3, "desktop pool is three voices");
  const plugged = () => panners.filter((p) => p.out.has(bus)).length;
  assert.equal(plugged(), 3, "built voices are plugged");
  RivalAudio.idle(true);
  assert.equal(plugged(), 0, "idle(true) unplugs every contact voice");
  assert.equal(ev.scheduleContact("bump", 0.8, 0.2, 1, true), true, "a contact still plays while idled");
  assert.equal(plugged(), 1, "the contact plugs only its own voice back");
  RivalAudio.idle(false);
  assert.equal(plugged(), 3, "idle(false) plugs the rest back");
  ctx.currentTime = 2;
  assert.equal(ev.scheduleContact("bump", 0.8, 0.2, 1, true), true);
  RivalAudio.idle(true);
  assert.equal(plugged(), 1, "a hit still ringing is not cut by idle(true)");
  ctx.currentTime = 7;
  RivalAudio.idle(true);
  assert.equal(plugged(), 0, "a repeated idle parks it once it has rung out");
  assert.equal(ev.scheduleContact("bump", 0.8, 0.2, 1, true), true);
  ctx.currentTime = 10;
  assert.equal(ev.scheduleContact("bump", 0.8, 0.2, 1, true), true);
  assert.equal(plugged(), 1, "a contact while idled parks the voice that rang out before plugging its own");
  ev.buryContacts([]);
  panners.length = 0;
  ev.buildContacts();
  assert.equal(panners.length, 3);
  assert.equal(plugged(), 0, "a pool rebuilt while idled starts parked");
});

test("two attach() calls on one ctx build one noise buffer (#13715)", () => {
  const RivalAudio = loadRivals(RIVAL_FILES);
  const { ctx, buffers } = wiredCtx();
  RivalAudio.attach(ctx, ctx.destination);
  RivalAudio.detach();
  RivalAudio.attach(ctx, ctx.destination);
  assert.equal(buffers(), 1, "the re-attach reuses the context's noise buffer");
  const other = wiredCtx();
  RivalAudio.attach(other.ctx, other.ctx.destination);
  assert.equal(other.buffers(), 1, "a new context gets its own buffer");
});

test("a radio chain's compressor leaves master when its line ends and rejoins on the next line (#13715)", () => {
  const { ctx } = wiredCtx();
  const master = wiredNode("master");
  const sb = { setTimeout: () => 0, Math, Object, Array, Number, Map, Set };
  vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/audio/radio-fx.js"), "utf8"), sb, { filename: absSrc("js/audio/radio-fx.js") });
  const comps = [];
  const host = { context: () => ctx, bus: () => wiredNode("bus"), master: () => master, enabled: () => true, sfxOk: () => true,
    now: () => ctx.currentTime };
  ctx.createDynamicsCompressor = () => { const n = wiredNode("comp"); comps.push(n); return n; };
  const fx = sb.GameAudioRadioFx.create(host, { bindNoise: () => 0, noisePool: () => ({}), env() {}, noisePoolSeconds: 2 });
  fx.setRadioFx(0);   // no squelch bursts: only the voice chain under test
  const srcs = [];
  const realSrc = ctx.createBufferSource;
  ctx.createBufferSource = () => { const n = realSrc(); srcs.push(n); return n; };
  for (const channel of ["radio", "spotter"]) {
    const line = fx.radioVoice([{ duration: 1 }], 0, { fx: channel });
    assert.ok(line, channel + " line plays");
  }
  assert.equal(comps.length, 2, "one chain per channel");
  assert.ok(comps.every((c) => c.out.has(master)), "live lines' compressors feed master");
  for (const s of srcs.splice(0)) s.onended();
  assert.ok(comps.every((c) => !c.out.has(master)), "after one line per channel each compressor is off master");
  assert.equal(fx.voiceChainsLive(), 2, "the chains stay cached");
  assert.ok(fx.radioVoice([{ duration: 1 }], 0, { fx: "radio" }));
  assert.equal(comps.length, 2, "the next line reuses the cached chain");
  assert.equal(comps.filter((c) => c.out.has(master)).length, 1, "and plugs only its compressor back");
});
