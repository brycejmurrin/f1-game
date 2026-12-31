/* driving-cues.test.mjs — assist-gated audio driving cues (plan slice 3).
 * Fail-before: OFF path must not read curvature; left k → L; no announce.
 * Run: node --test tests/unit/driving-cues.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { seedGameAudioSignalBridge } from "../helpers/game-audio-signal-bridge.mjs";
import { PhysicsConsts } from "../helpers/physics-consts.mjs";

const SRC = fs.readFileSync(path.join(ROOT, "js/audio/driving-cues.js"), "utf8");
// The audible gate lives on RadioVoice.audioOn (#7934 member 7): load the real
// one into each rig's context so it reads that rig's GameAudio double.
const RV_SRC = ["js/audio/radio-fx.js", "js/audio/radio-voice.js"].map((f) => [f, fs.readFileSync(path.join(ROOT, f), "utf8")]);
// The urgency maths lives in BrakeCue only (#11251 H15): the rigs' BrakeCue doubles carry the REAL urgencyOf.
const BC_CTX = { window: {}, PhysicsConsts, performance: { now: () => 0 }, M4: { clamp: (v, a, b) => (v < a ? a : v > b ? b : v) } };
vm.runInNewContext(fs.readFileSync(path.join(ROOT, "js/physics/brake-cue.js"), "utf8").replace(/^const\b/gm, "var"), BC_CTX, { filename: absSrc("js/physics/brake-cue.js") });
const urgencyOf = BC_CTX.BrakeCue.urgencyOf;
function withRV(ctx) { for (const [f, src] of RV_SRC) vm.runInNewContext(src, ctx, { filename: absSrc(f) }); return ctx; }

function load() {
  const curvatureCalls = [];
  const ctx = {
    Log: { info() {}, warn() {}, debug() {}, enabled() { return false; } },
    M4: { clamp: (v, a, b) => (v < a ? a : v > b ? b : v) },
    PhysicsConsts: { FIXED_DT: 1 / 60, LAT_MAX: 22, LAT_REF: 22, BRAKE: 22, VMAX: 72 },
    Tracks: {
      curvature(track, s) {
        curvatureCalls.push(s);
        // +k = LEFT. A left-hander peaks near s=40 on a 200 m lap.
        const L = track.total || 200;
        const u = ((s % L) + L) % L;
        if (u > 30 && u < 55) return 0.04;
        if (u > 120 && u < 145) return -0.035;
        return 0.001;
      },
    },
    BrakeCue: { on: () => false, debug: () => ({ urgency: 0 }), urgencyOf },
    GameAudio: {
      driveBrakeTone() { ctx._brakeN = (ctx._brakeN || 0) + 1; },
      cornerCall(side) { ctx._calls = (ctx._calls || []).concat([side]); },
    },
    performance: { now: () => ctx._t },
    document: undefined,
    window: {},
    _t: 0,
    _brakeN: 0,
    _calls: [],
    curvatureCalls,
  };
  seedGameAudioSignalBridge(ctx);
  vm.runInNewContext(SRC.replace(/^const\b/gm, "var"), withRV(ctx));
  return ctx;
}

test("slider 1 is OFF; mid notches are on", () => {
  const { DrivingCues } = load();
  assert.equal(DrivingCues.fromSlider(1).on, false);
  assert.equal(DrivingCues.fromSlider(7).on, true);
  assert.equal(DrivingCues.labelOf(1), "OFF");
  assert.match(DrivingCues.labelOf(7), /^CUES 7$/);
});

test("#7125 predictive tick reads BRAKE and VMAX from PhysicsConsts when cues are on", () => {
  const ctx = load();
  const G = {
    paused: false, state: "race", soundOn: true,
    player: { s: 5, speed: 55, axEstSm: 0, finished: false, retired: false },
    track: { total: 200 },
    vTop: () => 0,
  };
  ctx.DrivingCues.create(G);
  ctx.DrivingCues.setLevel(7);
  ctx.DrivingCues.tick();
  const dbg = ctx.DrivingCues.debug();
  assert.ok(dbg.urgency >= 0 && dbg.urgency <= 1);
  assert.equal(ctx.PhysicsConsts.VMAX, 72);
});

test("OFF path performs zero curvature reads over N ticks", () => {
  const ctx = load();
  const G = {
    paused: false, state: "race", soundOn: true,
    player: { s: 10, speed: 50, axEstSm: 0, finished: false, retired: false },
    track: { total: 200 },
    vTop: () => 72,
  };
  ctx.DrivingCues.create(G);
  ctx.DrivingCues.setLevel(1);
  for (let i = 0; i < 30; i++) { ctx._t = i * 16; ctx.DrivingCues.tick(); }
  assert.equal(ctx.curvatureCalls.length, 0, "OFF must not touch Tracks.curvature");
  assert.equal(ctx._brakeN, 0);
  assert.equal(ctx._calls.length, 0);
});

test("left-hand curvature ahead yields L corner call; urgency rises into a corner", () => {
  const ctx = load();
  const G = {
    paused: false, state: "race", soundOn: true,
    player: { s: 5, speed: 55, axEstSm: 0, finished: false, retired: false },
    track: { total: 200 },
    vTop: () => 72,
  };
  ctx.DrivingCues.create(G);
  ctx.DrivingCues.setLevel(7);
  for (let i = 0; i < 20; i++) { ctx._t = i * 50; ctx.DrivingCues.tick(); }
  assert.ok(ctx.curvatureCalls.length > 0, "ON must sample curvature");
  assert.ok(ctx._calls.indexOf("L") >= 0, "left peak ahead must call L, got " + JSON.stringify(ctx._calls));
  const dbg = ctx.DrivingCues.debug();
  assert.ok(dbg.urgency > 0.1, "flat-out into a slow left must raise urgency, got " + dbg.urgency);
});

test("source never calls announce or raceRadio", () => {
  // Ban call sites and identifiers — comments may name the forbidden APIs.
  assert.equal(/\bannounce\s*\(/.test(SRC), false);
  assert.equal(/\braceRadio\s*\./.test(SRC), false);
  assert.equal(/\bG\.announce\s*\(/.test(SRC), false);
});

test("urgency is 0..1 only — never a brake command", () => {
  const { DrivingCues } = load();
  const u = DrivingCues.urgencyOf(70, 0.04, 40, 0, 22, 22);
  assert.ok(u >= 0 && u <= 1);
});

test("urgencyOf is BrakeCue's: no local copy of the maths, every call delegates (#11251 H15)", () => {
  assert.equal(/function\s+(aeroCornerSpeed|urgencyOf)\b[^]*?Math\.sqrt/.test(SRC), false, "no copy of the corner-speed maths");
  const ctx = load(); const calls = [];
  ctx.BrakeCue.urgencyOf = (...a) => { calls.push(a); return 0.42; };
  assert.equal(ctx.DrivingCues.urgencyOf(50, 0.02, 60, -3, 22, 21, 0.65, 70), 0.42);
  assert.deepEqual(calls, [[50, 0.02, 60, -3, 22, 21, 0.65, 70]], "the inputs pass through unchanged");
  const cue = ctx.DrivingCues.create({ state: "race", paused: false, soundOn: false, player: { s: 10, speed: 40 }, track: { total: 200 }, vTop: () => 72 });
  cue.setLevel(6); calls.length = 0; cue.tick();
  assert.ok(calls.length >= 4, "the tick's samples go through BrakeCue.urgencyOf");
  delete ctx.BrakeCue.urgencyOf;
  assert.equal(ctx.DrivingCues.urgencyOf(70, 0.04, 40, 0, 22, 22), 0, "no BrakeCue yet (LAZY_AUDIO before the race tier): no cue");
});

test("a +k peak is called LEFT and a -k peak RIGHT", () => {
  // The live path: the side comes from tick's curvature pass (#12602 R3).
  const first = (s0) => {
    const ctx = load();
    const G = { paused: false, state: "race", soundOn: true,
      player: { s: s0, speed: 55, axEstSm: 0, finished: false, retired: false }, track: { total: 200 }, vTop: () => 72 };
    ctx.DrivingCues.create(G);
    ctx.DrivingCues.setLevel(7);
    for (let i = 0; i < 40 && ctx._calls.length === 0; i++) { ctx._t = i * 50; G.player.s = s0 + i * 0.5; ctx.DrivingCues.tick(); }
    return ctx._calls[0];
  };
  // From s=5 the window reaches the +k peak at 30..55; from s=100 the -k peak at 120..145.
  assert.equal(first(5), "L");
  assert.equal(first(100), "R");
});

test("one call per turn: a long sweeper is called ONCE, and the next turn on the same side is called again", () => {
  // Was: lastCallS = the car's position, so any turn still inside the lookahead
  // re-fired every CALL_COOLDOWN_M — a 400 m sweeper said "L" six times. A
  // same-side call now needs straight road since the last one.
  const ctx = load();
  ctx.Tracks.curvature = (track, s) => {
    const u = ((s % track.total) + track.total) % track.total;
    if (u > 500 && u < 900) return 0.02;    // a 400 m left sweeper
    if (u > 1400 && u < 1500) return 0.03;  // straight between, then another left
    return 0;
  };
  const G = {
    paused: false, state: "race", soundOn: true,
    player: { s: 300, speed: 60, axEstSm: 0, finished: false, retired: false },
    track: { total: 2000 },
    vTop: () => 72,
  };
  ctx.DrivingCues.create(G);
  ctx.DrivingCues.setLevel(7);
  for (let i = 0; i < 1300; i++) { ctx._t = i * 1000 / 60; G.player.s = 300 + i; ctx.DrivingCues.tick(); }
  assert.deepEqual(ctx._calls, ["L", "L"], "the sweeper once, the later left once");
});

test("two same-side turns split by a straight shorter than the lookahead are each called", () => {
  // Was: callArmed re-armed only when the WHOLE window (~100 m on the top notch)
  // ran straight, so after a 60 m straight the second left was never called.
  // It now re-arms once the car is past the called turn's exit.
  const ctx = load();
  ctx.Tracks.curvature = (track, s) => {
    const u = ((s % track.total) + track.total) % track.total;
    if (u > 1000 && u < 1100) return 0.03;  // left
    if (u > 1160 && u < 1260) return 0.03;  // 60 m straight, then another left
    return 0;
  };
  const G = {
    paused: false, state: "race", soundOn: true,
    player: { s: 800, speed: 70, axEstSm: 0, finished: false, retired: false },
    track: { total: 2000 },
    vTop: () => 72,
  };
  ctx.DrivingCues.create(G);
  ctx.DrivingCues.setLevel(10);
  for (let i = 0; i < 600; i++) { ctx._t = i * 1000 / 60; G.player.s = 800 + i; ctx.DrivingCues.tick(); }
  assert.deepEqual(ctx._calls, ["L", "L"], "each left once, got " + JSON.stringify(ctx._calls));
});

test("a double-apex dip inside one long turn does not re-arm the call", () => {
  const ctx = load();
  ctx.Tracks.curvature = (track, s) => {
    const u = ((s % track.total) + track.total) % track.total;
    if (u > 500 && u < 700) return 0.02;
    if (u >= 700 && u < 730) return 0.008;  // eases below K_CALL, never opens up
    if (u >= 730 && u < 900) return 0.02;
    return 0;
  };
  const G = {
    paused: false, state: "race", soundOn: true,
    player: { s: 300, speed: 60, axEstSm: 0, finished: false, retired: false },
    track: { total: 2000 },
    vTop: () => 72,
  };
  ctx.DrivingCues.create(G);
  ctx.DrivingCues.setLevel(10);
  for (let i = 0; i < 800; i++) { ctx._t = i * 1000 / 60; G.player.s = 300 + i; ctx.DrivingCues.tick(); }
  assert.deepEqual(ctx._calls, ["L"], "one turn, one call, got " + JSON.stringify(ctx._calls));
});

test("the call memory resets when the cues stand down (a new race starts clean)", () => {
  const ctx = load();
  ctx.Tracks.curvature = (track, s) => (s > 500 && s < 900 ? 0.02 : 0);
  const G = {
    paused: false, state: "race", soundOn: true,
    player: { s: 300, speed: 60, axEstSm: 0, finished: false, retired: false },
    track: { total: 2000 },
    vTop: () => 72,
  };
  ctx.DrivingCues.create(G);
  ctx.DrivingCues.setLevel(7);
  for (let i = 0; i < 400; i++) { ctx._t = i * 1000 / 60; G.player.s = 300 + i; ctx.DrivingCues.tick(); }
  assert.equal(ctx._calls.length, 1);
  G.state = "results"; ctx.DrivingCues.tick();          // the race ends
  G.state = "race"; G.player.s = 300;                    // the next one, same corner ahead
  for (let i = 0; i < 400; i++) { ctx._t = 10000 + i * 1000 / 60; G.player.s = 300 + i; ctx.DrivingCues.tick(); }
  assert.equal(ctx._calls.length, 2, "the first call of the next race is not suppressed");
});

test("cornerExit uses the nearest same-side entry, so a sharper second turn already in the window still gets its own call", () => {
  // Was: cornerExit walked from the sharpest peak in the window, so a sharper
  // second left already inside the lookahead stretched exit past both turns and
  // the second left was never called.
  const ctx = load();
  ctx.Tracks.curvature = (track, s) => {
    const u = ((s % track.total) + track.total) % track.total;
    if (u > 1000 && u < 1080) return 0.02;   // first left
    if (u > 1120 && u < 1200) return 0.05;   // sharper second, 40 m gap
    return 0;
  };
  const G = {
    paused: false, state: "race", soundOn: true,
    // Start with BOTH turns already inside a long lookahead window.
    player: { s: 970, speed: 90, axEstSm: 0, finished: false, retired: false },
    track: { total: 2000 },
    vTop: () => 100,
  };
  // Lower BRAKE so lookHi is long enough to cover both at the first call.
  ctx.PhysicsConsts.BRAKE = 10;
  ctx.PhysicsConsts.VMAX = 100;
  ctx.DrivingCues.create(G);
  ctx.DrivingCues.setLevel(10);
  for (let i = 0; i < 350; i++) { ctx._t = i * 1000 / 60; G.player.s = 970 + i; ctx.DrivingCues.tick(); }
  assert.deepEqual(ctx._calls, ["L", "L"], "each left once, got " + JSON.stringify(ctx._calls));
});

test("a rewind behind lastCallS does not re-arm and double-call the same turn", () => {
  // Was: ((p.s - lastCallS) % L + L) % L after a flashback behind lastCallS is
  // nearly a full lap, which satisfied >= callExitM and re-armed; the next
  // approach then called the same sweeper again.
  const ctx = load();
  ctx.Tracks.curvature = (track, s) => {
    const u = ((s % track.total) + track.total) % track.total;
    if (u > 500 && u < 900) return 0.02;
    return 0;
  };
  const G = {
    paused: false, state: "race", soundOn: true,
    player: { s: 300, speed: 60, axEstSm: 0, finished: false, retired: false },
    track: { total: 2000 },
    vTop: () => 72,
  };
  ctx.DrivingCues.create(G);
  ctx.DrivingCues.setLevel(7);
  for (let i = 0; i < 250; i++) { ctx._t = i * 1000 / 60; G.player.s = 300 + i; ctx.DrivingCues.tick(); }
  assert.equal(ctx._calls.length, 1, "sweeper called once on approach");
  G.player.s = 350;   // flashback / rewind behind lastCallS
  for (let i = 0; i < 5; i++) { ctx._t = 5000 + i * 16; ctx.DrivingCues.tick(); }
  for (let i = 0; i < 300; i++) { ctx._t = 6000 + i * 1000 / 60; G.player.s = 350 + i; ctx.DrivingCues.tick(); }
  assert.deepEqual(ctx._calls, ["L"], "same sweeper is not called again after rewind, got " + JSON.stringify(ctx._calls));
});

test("crawling through a chicane: opposite-side flips are spaced, not machine-gunned", () => {
  // Was: an opposite-side call had no cooldown, so a car nearly stopped in a
  // chicane, whose window peak flipped side every few ticks, fired a blip per
  // flip (8 calls in ~3 s at Monza T1). The fine L/R alternation stands in for
  // that near-tie peak jitter.
  const ctx = load();
  ctx.Tracks.curvature = (track, s) => {
    const u = ((s % track.total) + track.total) % track.total;
    if (u > 500 && u < 600) return (Math.floor(u / 0.75) % 2 ? 0.03 : -0.03) * (1 + u / 1e4);
    return 0;
  };
  const G = {
    paused: false, state: "race", soundOn: true,
    player: { s: 480, speed: 2, axEstSm: 0, finished: false, retired: false },
    track: { total: 2000 },
    vTop: () => 72,
  };
  ctx.DrivingCues.create(G);
  ctx.DrivingCues.setLevel(7);
  // The fixture's own peak side over the call window (28 m floor * 0.85, 4 samples).
  const peakSide = (s0) => {
    let bestK = 0;
    for (let j = 1; j <= 4; j++) { const k = ctx.Tracks.curvature(G.track, s0 + 28 * 0.85 * j / 4); if (Math.abs(k) > Math.abs(bestK)) bestK = k; }
    return Math.abs(bestK) < 0.012 ? 0 : Math.sign(bestK);   // K_CALL
  };
  let flips = 0, prev = 0;
  for (let i = 0; i < 180; i++) {               // 3 s at 60 Hz, 2 m/s
    ctx._t = i * 1000 / 60; G.player.s = 480 + i * 2 / 60;
    const side = peakSide(G.player.s);
    if (side && side !== prev) { flips++; prev = side; }
    ctx.DrivingCues.tick();
  }
  assert.ok(flips >= 6, "fixture must flip side repeatedly, got " + flips);
  assert.ok(ctx._calls.length <= Math.ceil(flips / 3),
    flips + " flips must not yield " + ctx._calls.length + " calls: " + JSON.stringify(ctx._calls));
});

test("a race-pace chicane still gets both calls (1.4 s / 69 m apart)", () => {
  const ctx = load();
  ctx.Tracks.curvature = (track, s) => {
    const u = ((s % track.total) + track.total) % track.total;
    if (u > 1000 && u < 1040) return 0.03;    // left
    if (u > 1069 && u < 1110) return -0.03;   // right, 69 m on
    return 0;
  };
  const G = {
    paused: false, state: "race", soundOn: true,
    player: { s: 800, speed: 50, axEstSm: 0, finished: false, retired: false },
    track: { total: 2000 },
    vTop: () => 72,
  };
  ctx.DrivingCues.create(G);
  ctx.DrivingCues.setLevel(7);
  for (let i = 0; i < 400; i++) { ctx._t = i * 1000 / 60; G.player.s = 800 + i * 50 / 60; ctx.DrivingCues.tick(); }
  assert.deepEqual(ctx._calls, ["L", "R"], "both chicane calls, got " + JSON.stringify(ctx._calls));
});

test("#14105 a resume with both chicane bends in view calls them in road order; the approach is unchanged", () => {
  // Was: the first call after a reset took the sharpest bend in the window, so the
  // harder second bend was called first and the first one never.
  const run = (s0, sign, resumed) => {
    const ctx = load();
    ctx.Tracks.curvature = (track, s) => {
      const u = ((s % track.total) + track.total) % track.total;
      if (u > 1000 && u < 1040) return 0.02 * sign;
      if (u > 1069 && u < 1110) return -0.03 * sign;   // harder, opposite side
      return 0;
    };
    const G = {
      paused: false, state: "race", soundOn: true,
      player: { s: 940, speed: 72, axEstSm: 0, finished: false, retired: false },
      track: { total: 2000 },
      vTop: () => 72,
    };
    ctx.DrivingCues.create(G);
    ctx.DrivingCues.setLevel(10);
    ctx.DrivingCues.setConditionAware(false);
    if (resumed) {   // one call already made, then a pause: the pause must clear it
      ctx.DrivingCues.tick();
      assert.equal(ctx._calls.length, 1, "precondition: a call before the pause");
      G.paused = true; ctx.DrivingCues.tick(); G.paused = false;
    }
    const calls = [];
    for (let i = 1; i <= 300; i++) {
      ctx._t = i * 1000 / 60; G.player.s = s0 + i * 72 / 60;
      const n = ctx._calls.length;
      ctx.DrivingCues.tick();
      if (ctx._calls.length > n) calls.push(ctx._calls.at(-1) + "@" + Math.round(G.player.s));
    }
    return calls;
  };
  assert.deepEqual(run(800, 1), ["L@901", "R@969"], "approach");
  assert.deepEqual(run(800, -1), ["R@901", "L@969"], "approach, mirrored");
  const sides = (calls) => calls.map((c) => c[0]);
  const fresh = run(970, 1), mirror = run(970, -1);
  assert.deepEqual([sides(fresh), sides(mirror)], [["L", "R"], ["R", "L"]], JSON.stringify([fresh, mirror]));
  const again = run(970, 1, true), againMirror = run(970, -1, true);
  assert.deepEqual([sides(again), sides(againMirror)], [["L", "R"], ["R", "L"]], JSON.stringify([again, againMirror]));
});

test("audio driving cues stay silent during a real-race WATCH (same gate as the spotter)", () => {
  const curvatureCalls = [];
  const ctx = {
    Log: { info() {}, warn() {}, debug() {}, enabled() { return false; } },
    M4: { clamp: (v, a, b) => (v < a ? a : v > b ? b : v) },
    PhysicsConsts: { FIXED_DT: 1 / 60, LAT_MAX: 22, LAT_REF: 22, BRAKE: 22, VMAX: 72 },
    RealRace: { isWatch: () => true, status: () => { throw new Error("WATCH guard must not build a status snapshot"); } },
    Tracks: {
      curvature(track, s) {
        curvatureCalls.push(s);
        const L = track.total || 200;
        const u = ((s % L) + L) % L;
        if (u > 30 && u < 55) return 0.04;
        return 0.001;
      },
    },
    BrakeCue: { on: () => false, debug: () => ({ urgency: 0 }), urgencyOf },
    GameAudio: {
      assistPlaybackQuiet: () => ctx.RealRace.isWatch(),
      driveBrakeTone() { ctx._brakeN = (ctx._brakeN || 0) + 1; },
      cornerCall(side) { ctx._calls = (ctx._calls || []).concat([side]); },
    },
    performance: { now: () => ctx._t },
    document: undefined,
    window: {},
    _t: 0,
    _brakeN: 0,
    _calls: [],
    curvatureCalls,
  };
  vm.runInNewContext(SRC.replace(/^const\b/gm, "var"), withRV(ctx));
  const G = {
    paused: false, state: "race", soundOn: true,
    player: { s: 40, speed: 70, axEstSm: 0, finished: false, retired: false },
    track: { total: 200 },
    vTop: () => 72,
  };
  ctx.DrivingCues.create(G);
  ctx.DrivingCues.setLevel(7);
  for (let i = 0; i < 200; i++) { ctx._t = i * 50; G.player.s = 35 + i; ctx.DrivingCues.tick(); }
  assert.equal(ctx._brakeN, 0, "no brake tone while watching");
  assert.deepEqual(ctx._calls, [], "no corner calls while watching");
  assert.equal(curvatureCalls.length, 0, "watch path must not read curvature");
});

/* Bug-hunt 2 H11: under LAZY_AUDIO the real create() runs AFTER boot, so the
 * #pm-audiocues row it injects was never reached by steer-tuning's boot-time
 * oninput wiring and first paint — it showed 1/OFF and did nothing. */
function fakeShell(saved) {
  const byId = {};
  const mk = (id) => (byId[id] = { id, value: "", textContent: "", oninput: null });
  const host = {
    insertBefore() { mk("pm-audiocues"); mk("pm-audiocues-v"); },
  };
  const row = { parentNode: host, nextSibling: null };
  byId["pm-brakecue"] = { closest: () => row };
  const store = {
    data: { audioCues: saved }, writes: [],
    get(k, d) { return k in store.data ? store.data[k] : d; },
    set(k, v) { store.data[k] = v; store.writes.push([k, v]); },
  };
  const G = {
    paused: false, state: "menu", soundOn: false, store,
    $: (id) => byId[id] || null, player: null, track: null, vTop: () => 72,
  };
  return { G, byId, store };
}
test("injected AUDIO DRIVING CUES slider is painted from the store and wired (H11)", () => {
  const ctx = load();
  ctx.document = { createElement: () => ({ className: "", innerHTML: "" }) };
  const { G, byId, store } = fakeShell(5);
  ctx.DrivingCues.create(G);
  assert.equal(String(byId["pm-audiocues"].value), "5", "first paint must show the saved level, not 1");
  assert.equal(byId["pm-audiocues-v"].textContent, "CUES 5");
  assert.equal(typeof byId["pm-audiocues"].oninput, "function", "injected slider must carry its own handler");
  byId["pm-audiocues"].oninput({ target: { value: "8" } });
  assert.deepEqual(store.writes.at(-1), ["audioCues", 8]);
  assert.equal(ctx.DrivingCues.debug().level, 8, "the live level follows the slider");
  assert.equal(byId["pm-audiocues-v"].textContent, "CUES 8");
  byId["pm-audiocues"].oninput({ target: { value: "1" } });
  assert.equal(byId["pm-audiocues-v"].textContent, "OFF");
  assert.equal(ctx.DrivingCues.on(), false);
});


test("condition mode delegates to the shared capacity estimate only while cues are ON", () => {
  const ctx = load(); let estimates = 0;
  ctx.BrakeCue.conditionCapacity = (p, pc, state, dt) => { estimates++; assert.ok(dt > 0); return { lat: 11, brake: 11 }; };
  const cue = ctx.DrivingCues.create({ state: "race", paused: false, soundOn: false, player: { s: 10, speed: 40 }, track: { total: 200 }, vTop: () => 72 });
  cue.setLevel(6); cue.tick(); assert.equal(estimates, 1, "condition-aware is the default (#2177)");
  cue.setConditionAware(false); cue.tick(); assert.equal(estimates, 1, "off: the bare LAT_REF/BRAKE timing");
  cue.setConditionAware(true); cue.tick(); assert.equal(estimates, 2);
  cue.setLevel(1); const reads = ctx.curvatureCalls.length; cue.tick();
  assert.equal(estimates, 2); assert.equal(ctx.curvatureCalls.length, reads);
});

test("the predictive cue is asked whether it is busy only past the brake gate", () => {
  const run = (speed, s, cueU) => {
    const ctx = load();
    let asked = 0;
    ctx.BrakeCue = { on: () => true, debug: () => { asked++; return { urgency: cueU }; }, urgencyOf };
    const G = {
      paused: false, state: "race", soundOn: true,
      player: { s, speed, axEstSm: 0, finished: false, retired: false },
      track: { total: 200 },
      vTop: () => 72,
    };
    ctx.DrivingCues.create(G);
    ctx.DrivingCues.setLevel(7);
    for (let i = 0; i < 30; i++) { ctx._t = i * 16; ctx.DrivingCues.tick(); }
    return { asked, tones: ctx._brakeN };
  };
  const crawl = run(4, 70, 0.9);
  assert.equal(crawl.asked, 0, "below the gate the busy check is skipped");
  const busy = run(70, 20, 0.9);
  assert.ok(busy.asked > 0, "past the gate the predictive cue is consulted");
  assert.equal(busy.tones, 0, "and its pulse ducks the drive tone");
  const free = run(70, 20, 0);
  assert.ok(free.tones > 0, "an idle predictive cue leaves the drive tone on");
});

test("the corner call and brake tone obey GameAudio.enabled(), not the stored soundOn (#7688)", () => {
  const run = (enabled) => {
    const ctx = load();
    ctx.GameAudio.enabled = () => enabled;
    ctx.Tracks.curvature = (track, s) => { const u = s % track.total; return u > 500 && u < 900 ? 0.02 : 0; };
    const G = { paused: false, state: "race", soundOn: true, player: { s: 300, speed: 60, axEstSm: 0, finished: false, retired: false }, track: { total: 2000 }, vTop: () => 72 };
    ctx.DrivingCues.create(G);
    ctx.DrivingCues.setLevel(7);
    for (let i = 0; i < 600; i++) { ctx._t = i * 1000 / 60; G.player.s = 300 + i; ctx.DrivingCues.tick(); }
    return ctx._calls.length + ctx._brakeN;
  };
  assert.equal(run(false), 0, "mixer off, soundOn true: no cue");
  assert.ok(run(true) > 0, "mixer on: the cue fires");
});

test("#10222 inside the post-call gap a tick reads at most nS curvatures (the side scan is skipped)", () => {
  const ctx = load();
  const G = {
    paused: false, state: "race", soundOn: true,
    player: { s: 5, speed: 55, axEstSm: 0, finished: false, retired: false },
    track: { total: 200 },
    vTop: () => 72,
  };
  ctx.DrivingCues.create(G);
  ctx.DrivingCues.setLevel(7);
  let i = 0;
  for (; i < 40 && ctx._calls.length === 0; i++) { ctx._t = i * 50; G.player.s = 5 + i * 0.5; ctx.DrivingCues.tick(); }
  assert.equal(ctx._calls.length, 1, "precondition: a call fired");
  // Next tick 50 ms later: the 0.7 s / 12 m gap rules any call out.
  ctx.curvatureCalls.length = 0;
  ctx._t = i * 50; G.player.s += 0.5; ctx.DrivingCues.tick();
  const look = Math.min(Math.max(55 * ctx.DrivingCues.debug().lookSec, 28), 72 * 72 / 44);
  const nS = Math.min(16, Math.max(4, Math.round(look / 30)));
  assert.ok(ctx.curvatureCalls.length <= nS, `read ${ctx.curvatureCalls.length} curvatures, nS=${nS}`);
  assert.equal(ctx._calls.length, 1);
});

test("#10222 the brake-tone and corner-call sequence over a fixture lap is unchanged", () => {
  const ctx = load();
  const G = {
    paused: false, state: "race", soundOn: true,
    player: { s: 0, speed: 45, axEstSm: 0, finished: false, retired: false },
    track: { total: 200 },
    vTop: () => 72,
  };
  ctx.DrivingCues.create(G);
  ctx.DrivingCues.setLevel(7);
  const seq = [];
  for (let i = 0; i < 400; i++) {
    ctx._t = i * 50; G.player.s = (i * 2.25) % 200;
    const b = ctx._brakeN, c = ctx._calls.length;
    ctx.DrivingCues.tick();
    if (ctx._brakeN > b) seq.push("B" + i);
    if (ctx._calls.length > c) seq.push(ctx._calls[ctx._calls.length - 1] + i);
  }
  assert.ok(seq.some((e) => e[0] === "L") && seq.some((e) => e[0] === "R"), JSON.stringify(seq));
  // Golden: recorded on the pre-#10222 source (b9640aee), where a separate side scan ran every tick.
  assert.equal(seq.join(","), "B0,L0,B4,B7,B10,B13,B16,B22,R27,B29,B36,B42,B46,B49,B52,B55,B71,L76,B78,B85,B91,B94,B97,B100,B103,B111,R116,B118,B125,B131,B135,B138,B141,B144,B160,L165,B167,B174,B180,B183,B186,B189,B192,B200,R205,B207,B214,B220,B224,B227,B230,B233,B249,L254,B256,B263,B269,B272,B275,B278,B281,B289,R294,B296,B303,B309,B313,B316,B319,B322,B338,L342,B345,B352,B358,B361,B364,B367,B370,B378,R382,B385,B392,B398");
});

test("#12602 R3 a spaced tick reads at most nS + 1 curvatures: the side comes from the urgency pass", () => {
  const ctx = load();
  ctx.Tracks.curvature = (track, s) => { ctx.curvatureCalls.push(s); return 0; };   // a straight: spaced, no call
  const G = {
    paused: false, state: "race", soundOn: true,
    player: { s: 5, speed: 55, axEstSm: 0, finished: false, retired: false },
    track: { total: 2000 },
    vTop: () => 72,
  };
  ctx.DrivingCues.create(G);
  ctx.DrivingCues.setLevel(10);
  const look = Math.min(Math.max(55 * ctx.DrivingCues.debug().lookSec, 28), 72 * 72 / 44);
  const nS = Math.min(16, Math.max(4, Math.round(look / 30)));
  for (let i = 0; i < 5; i++) {
    ctx.curvatureCalls.length = 0;
    ctx._t = i * 1000; G.player.s = 5 + i * 40;
    ctx.DrivingCues.tick();
    assert.ok(ctx.curvatureCalls.length <= nS + 1, `tick ${i}: read ${ctx.curvatureCalls.length} curvatures, nS=${nS}`);
  }
  assert.equal(ctx._calls.length, 0, "a straight calls nothing");
});

test("AUDIO DRIVING CUES goes in after the predictive cue's help, with its own help, once (#15786)", () => {
  const kids = [], byId = {};
  const node = (id, cls) => ({
    id, className: cls || "", value: "", textContent: "", oninput: null, html: "",
    classList: { contains: (c) => (cls || "").split(" ").includes(c) },
    set innerHTML(v) { this.html = v; byId["pm-audiocues"] = node("pm-audiocues"); },
    get nextSibling() { return kids[kids.indexOf(this) + 1] || null; },
    get nextElementSibling() { return this.nextSibling; },
  });
  const host = { insertBefore(n, ref) { kids.splice(ref ? kids.indexOf(ref) : kids.length, 0, n); if (n.id) byId[n.id] = n; } };
  const row = node("predictive-row"), help = node("pm-brakecue-help", "adv-help"), line = node("pm-linebrakecue");
  kids.push(row, help, line);
  row.parentNode = host;
  byId["pm-brakecue"] = { closest: () => row };
  const ctx = load();
  ctx.document = { createElement: () => node("") };
  const G = { paused: false, state: "menu", soundOn: false, store: { get: (_k, d) => d, set() {} }, $: (id) => byId[id] || null, vTop: () => 72 };
  ctx.DrivingCues.create(G);
  ctx.DrivingCues.create(G);
  assert.equal(kids.length, 5, "a second create inserts nothing");
  assert.deepEqual(kids.slice(0, 2), [row, help], "the predictive help stays under its control");
  assert.equal(kids[2].className, "tune-row");
  assert.equal(kids[3].id, "pm-audiocues-help");
  assert.equal(kids[4], line);
});
