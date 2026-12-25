/* crowd-audio.test.mjs — Radio r9 trackside crowd ambience.
 *
 * Bed runs in a live race; silent on podium/results, countdown, pause, and
 * with SFX off. Swells on a climb into P1–P3 and on finish are capped.
 * No per-frame node allocations once attached.
 *
 * Run: node --test tests/unit/crowd-audio.test.mjs
 *      npm run test:audio-unit
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import v8 from "node:v8";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { allocPerCall, AUDIO_STUB_SRC } from "../helpers/alloc-per-call.mjs";

import { ROOT } from "../helpers/root.mjs";
const SRC = fs.readFileSync(path.join(ROOT, "js/audio/crowd.js"), "utf8");
const SIGNAL = fs.readFileSync(path.join(ROOT, "js/audio/signal.js"), "utf8");

function param(v) {
  const p = {
    value: v, targets: [],
    setTargetAtTime(x) { p.value = x; p.targets.push(x); p._apexCrowdTgt = x; },
    setValueAtTime(x) { p.value = x; },
    linearRampToValueAtTime(x) { p.value = x; p.ramped = true; (p.ramps || (p.ramps = [])).push(x); },
    exponentialRampToValueAtTime(x) { p.value = x; },
    cancelScheduledValues() {},
    cancelAndHoldAtTime(at) { p.holds = (p.holds || 0) + 1; p.heldAt = at; },
  };
  return p;
}

function countingContext() {
  let created = 0;
  const nodes = [];
  function node(kind) {
    created++;
    const n = {
      kind, connect(t) { this.output = t; return t; }, disconnect() { this.output = null; }, start() {}, stop() {},
      type: "", loop: false, buffer: null,
      gain: param(0), frequency: param(900), Q: param(1),
      playbackRate: param(1),
    };
    nodes.push(n);
    return n;
  }
  const ctx = {
    currentTime: 0, state: "running", sampleRate: 44100, destination: node("dest"),
    createGain: () => node("gain"),
    createBiquadFilter: () => node("biquad"),
    createBufferSource: () => node("src"),
    createStereoPanner: () => {
      const n = node("panner");
      n.pan = param(0);
      return n;
    },
    createBuffer: (ch, len, sr) => ({
      sampleRate: sr, length: len, duration: len / sr, numberOfChannels: ch,
      getChannelData: () => new Float32Array(len),
    }),
  };
  return { ctx, nodes, created: () => created, resetCreated: () => { created = 0; } };
}

function installLayerBus(ga) {
  const reg = [];
  function fire(phase, event, args) {
    for (let i = 0; i < reg.length; i++) {
      const bag = reg[i].hooks && reg[i].hooks[phase];
      const fn = bag && bag[event];
      if (typeof fn === "function") {
        try { fn.apply(null, args || []); } catch (e) { /* a layer must not break the engine */ }
      }
    }
  }
  ga.registerLayer = (name, hooks) => {
    const row = { name, hooks };
    const i = reg.findIndex((r) => r.name === name);
    if (i >= 0) reg[i] = row; else reg.push(row);
    return true;
  };
  const bind = (method, event) => {
    const orig = ga[method];
    ga[method] = function () {
      if (event === "sfxEnabled") fire("before", event, arguments);
      const r = typeof orig === "function" ? orig.apply(this, arguments) : undefined;
      fire("after", event, arguments);
      return r;
    };
  };
  bind("setEngine", "setEngine");
  bind("stopEngine", "stop");
  bind("setGridIdle", "gridIdle");
  bind("startEngine", "start");
  bind("setSfxEnabled", "sfxEnabled");
  return ga;
}

function boot(opts) {
  const o = opts || {};
  const { ctx, nodes, created, resetCreated } = countingContext();
  let sfxEnabled = true;
  const bus = ctx.createGain();
  resetCreated();
  const results = { hidden: true };
  const photoState = { mode: !!o.photoMode, cam: {} };
  const G = {
    state: o.state || "race",
    paused: !!o.paused,
    track: { total: 5000, props: o.props || [] },
    player: o.player || { s: 50, rank: 5, finished: false },
  };
  const GameAudio = installLayerBus({
    _stub: false,
    enabled: () => true,
    context: () => ctx,
    sfxBus: () => bus,
    setEngine() {},
    stopEngine() {},
    setGridIdle() {},
    setSfxEnabled(b) { sfxEnabled = !!b; return sfxEnabled; },
    finish() {},
    startEngine() {},
  });
  const sb = {
    Math, console, Object, Array, Number, String, isFinite, Float32Array,
    GameAudio, GameCams: { getListenerBasis: () => o.listener },
    document: { getElementById: (id) => (id === "results" ? results : null) },
    GLX: o.mobile ? { isMobile: true, mobileTier: true } : undefined,
  };
  sb.window = sb;
  const vctx = vm.createContext(sb);
  vm.runInContext(SIGNAL, vctx, { filename: absSrc("js/audio/signal.js") });
  if (o.aimSpy) {   // crowd.js resolves the global at call time: wrap aim to observe its opts argument
    const real = sb.GameAudioSignal;
    sb.GameAudioSignal = Object.assign({}, real, { aim(p, t, at, tau, opts) { o.aimSpy(opts); return real.aim.apply(real, arguments); } });
  }
  vm.runInContext(SRC, vctx, { filename: absSrc("js/audio/crowd.js") });
  const CrowdAudio = vm.runInContext("CrowdAudio", vctx);
  const GameAudioSignal = vm.runInContext("GameAudioSignal", vctx);
  const host = {
    context: () => ctx,
    bus: () => bus,
    crowdLevel: o.crowdLevel,
    sfxOk: () => sfxEnabled,
    now: () => ctx.currentTime,
  };
  GameAudioSignal.create(host);
  CrowdAudio.bindHost(host);
  CrowdAudio.bind(G, photoState);
  CrowdAudio.attach(ctx, bus);
  resetCreated();
  return { CrowdAudio, GameAudio, G, photoState, ctx, nodes, bus, results, created, resetCreated, doc: sb.document, sfx: {
    get on() { return sfxEnabled; },
    set on(v) { sfxEnabled = !!v; },
  } };
}

test("bed is audible during a live race near the pit straight", () => {
  const { CrowdAudio, G, ctx } = boot({ player: { s: 40, rank: 8, finished: false } });
  CrowdAudio.update();
  const bed = CrowdAudio.inspect().bed;
  assert.ok(bed > 0.01, `race bed should be up, got ${bed}`);
  assert.equal(CrowdAudio.liveOk(), true);
  // Closer to s=0 → higher proximity.
  G.player.s = 10;
  ctx.currentTime += 0.05;
  CrowdAudio.update();
  const near = CrowdAudio.inspect().bed;
  G.player.s = 2000;
  ctx.currentTime += 0.05;
  CrowdAudio.update();
  const mid = CrowdAudio.inspect().bed;
  assert.ok(near > mid, `pit-straight bed ${near} should exceed mid-lap ${mid}`);
});

test("track.props.list grandstands lift the bed only near the camera, away from the pit straight", () => {
  const listener = { valid: true, x: 12, z: 40, fwdX: 0, fwdZ: 1, rightX: 1, rightZ: 0 };
  const props = { list: [{ kind: "grandstand", x: 12, z: 40 }], spans: [] };
  const { CrowdAudio } = boot({ listener, props, player: { s: 2300, rank: 5 } });
  CrowdAudio.update();
  const near = CrowdAudio.inspect();
  assert.equal(near.stands, 1);
  listener.x += 200;
  CrowdAudio.update();
  assert.ok(near.bed > CrowdAudio.inspect().bed);
});

test("standPan tracks grandstand lateral offset against listener heading", () => {
  const { CrowdAudio } = boot();
  const basis = { valid: true, x: 0, z: 0, fwdX: 0, fwdZ: 1, rightX: 1, rightZ: 0 };
  const right = CrowdAudio._standPan(basis, 20, 5);
  const left = CrowdAudio._standPan(basis, -20, 5);
  assert.ok(right > 0.2, `stand to the right pans right (${right})`);
  assert.ok(left < -0.2, `stand to the left pans left (${left})`);
  assert.ok(Math.abs(right + left) < 0.05, "left/right are mirrored");
});

test("the crowd bed routes through a StereoPanner aimed at the nearest grandstand", () => {
  const listener = { valid: true, x: 0, z: 0, fwdX: 0, fwdZ: 1, rightX: 1, rightZ: 0 };
  const props = { list: [{ kind: "grandstand", x: 30, z: 10 }], spans: [] };
  const { CrowdAudio, nodes, bus } = boot({ listener, props, player: { s: 2300, rank: 5 } });
  const panNode = nodes.find((n) => n.kind === "panner");
  assert.ok(panNode, "bed graph includes a StereoPanner");
  const trim = panNode.output;
  assert.equal(trim.kind, "gain");
  assert.equal(trim.output, bus, "bed panner → trim → sfx bus");
  CrowdAudio.update();
  const pan = CrowdAudio.inspect().pan;
  assert.ok(pan > 0.15, `stand ahead-right pans positive (${pan})`);
});

test("a midfield overtake swell is smaller than a podium climb and respects cooldown", () => {
  const { CrowdAudio, G, ctx } = boot({ player: { s: 100, rank: 9, finished: false } });
  CrowdAudio._setPos(5);
  G.player.rank = 3;
  ctx.currentTime += 0.05;
  CrowdAudio.update();
  const podSwell = CrowdAudio.inspect().swell;
  assert.ok(podSwell > 0, "P5→P3 podium swell");

  CrowdAudio.silence();
  CrowdAudio._setPos(9);
  G.player.rank = 8;
  ctx.currentTime += 0.05;
  CrowdAudio.update();
  const midSwell = CrowdAudio.inspect().swell;
  assert.ok(midSwell > 0 && midSwell < podSwell, `midfield ${midSwell} < podium ${podSwell}`);
  assert.ok(midSwell <= 0.11 + 1e-6, "midfield under SWELL_CAP");

  CrowdAudio.silence();
  ctx.currentTime += 0.5;
  CrowdAudio._setPos(8);
  G.player.rank = 7;
  CrowdAudio.update();
  assert.equal(CrowdAudio.inspect().swell, 0, "second midfield pass inside cooldown is ignored");

  ctx.currentTime += 3;
  CrowdAudio._setPos(8);
  G.player.rank = 7;
  CrowdAudio.update();
  assert.ok(CrowdAudio.inspect().swell > 0, "after cooldown another midfield pass swells");
});

test("podium overtakes are not gated by the midfield overtake cooldown", () => {
  const { CrowdAudio, G, ctx } = boot({ player: { s: 100, rank: 9, finished: false } });
  CrowdAudio._setPos(9);
  G.player.rank = 8;
  ctx.currentTime += 0.05;
  CrowdAudio.update();
  assert.ok(CrowdAudio.inspect().swell > 0, "first midfield pass sets cooldown clock");
  CrowdAudio.silence();
  ctx.currentTime += 0.5;
  CrowdAudio._setPos(4);
  G.player.rank = 3;
  CrowdAudio.update();
  assert.ok(CrowdAudio.inspect().swell > 0, "P4→P3 still swells inside midfield cooldown window");
});

test("detach forgets lastOvertakeSwellT on a fresh audio context", () => {
  const { CrowdAudio, G, ctx, bus } = boot({ player: { s: 100, rank: 9, finished: false } });
  ctx.currentTime = 500;
  CrowdAudio._setPos(9);
  G.player.rank = 8;
  CrowdAudio.update();
  CrowdAudio.detach();
  ctx.currentTime = 0;
  CrowdAudio.attach(ctx, bus);
  CrowdAudio._setPos(8);
  G.player.rank = 7;
  CrowdAudio.update();
  assert.ok(CrowdAudio.inspect().swell > 0, "midfield swell not suppressed by the old overtake clock");
});

test("crowd level trims the bed and sounding cheers together across idle and wake", () => {
  let level = 0.5;
  const { CrowdAudio, nodes, bus } = boot({ crowdLevel: () => level, player: { s: 2300, rank: 5 } });
  CrowdAudio.update();
  assert.ok(CrowdAudio.fireCheer(0.05, 1));
  const bed = CrowdAudio.inspect().bedGain;
  const cheer = nodes.find(n => n.gain.ramped);
  const panNode = nodes.find((n) => n.kind === "panner");
  const trim = (panNode && panNode.output) || bed.output;
  assert.equal(cheer.output, trim);
  assert.equal(trim.output, bus);
  assert.equal(trim.gain.value, 0.5);
  level = 0;
  CrowdAudio.update();
  assert.equal(trim.gain.value, 0);
  CrowdAudio.idle(true);
  CrowdAudio.idle(false);
  level = 2;
  CrowdAudio.update();
  assert.equal((panNode && panNode.output) || bed.output, trim);
  assert.equal(cheer.output, trim);
  assert.equal(trim.gain.value, 2);
});

test("the crowd bed samples results visibility once per engine update", () => {
  const { GameAudio, CrowdAudio, ctx, results } = boot({ mobile: true, player: { s: 2000, rank: 8 } });
  let reads = 0, hidden = true;
  Object.defineProperty(results, "hidden", { get() { reads++; return hidden; } });
  for (let i = 0; i < 120; i++) {
    ctx.currentTime = i / 60;
    GameAudio.setEngine();
  }
  assert.equal(reads, 120);
  hidden = false;
  GameAudio.setEngine();
  assert.equal(reads, 121);
  assert.equal(CrowdAudio.inspect().bed, 0);
});

test("silent on countdown, pause, results, and SFX off", () => {
  const b = boot();
  b.CrowdAudio.update();
  assert.ok(b.CrowdAudio.inspect().bed > 0, "precondition: race bed up");

  b.G.state = "count";
  b.ctx.currentTime += 0.05;
  b.CrowdAudio.update();
  assert.equal(b.CrowdAudio.inspect().bed, 0, "countdown silent");

  b.G.state = "race";
  b.G.paused = true;
  b.ctx.currentTime += 0.05;
  b.CrowdAudio.update();
  assert.equal(b.CrowdAudio.inspect().bed, 0, "pause silent");

  b.G.paused = false;
  b.photoState.mode = true;
  b.ctx.currentTime += 0.05;
  b.CrowdAudio.update();
  assert.equal(b.CrowdAudio.inspect().bed, 0, "photo mode silent");

  b.photoState.mode = false;
  b.results.hidden = false;
  b.ctx.currentTime += 0.05;
  b.CrowdAudio.update();
  assert.equal(b.CrowdAudio.inspect().bed, 0, "results sheet silent");

  b.results.hidden = true;
  b.G.state = "results";
  b.ctx.currentTime += 0.05;
  b.CrowdAudio.update();
  assert.equal(b.CrowdAudio.inspect().bed, 0, "results state silent");

  b.G.state = "race";
  b.GameAudio.setSfxEnabled(false);
  b.ctx.currentTime += 0.05;
  b.CrowdAudio.update();
  assert.equal(b.CrowdAudio.inspect().bed, 0, "SFX off silent");
});

test("CrowdAudio.swell cheers through a results/podium state while the bed stays silent", () => {
  const { CrowdAudio, G, ctx, nodes } = boot({ player: { s: 50, rank: 1, finished: true } });
  G.state = "results";
  ctx.currentTime += 0.05;
  CrowdAudio.update();
  assert.equal(CrowdAudio.inspect().bed, 0, "bed stays silent on results");
  CrowdAudio.swell(0.1, 2.6);
  assert.ok(CrowdAudio.inspect().swell > 0, "podium swell stamps the inspect amount");
  const cheered = nodes.filter((n) => n.kind === "gain" && n.gain.ramps && n.gain.ramps.some((x) => x > 0.01));
  assert.ok(cheered.length >= 1, "podium swell fires a cheer while the bed is silent");
});

test("P3 overtake and chequered-flag swells are capped", () => {
  const { CrowdAudio, G, ctx, GameAudio, nodes } = boot({ player: { s: 100, rank: 5, finished: false } });
  CrowdAudio._setPos(5);
  G.player.rank = 3;
  ctx.currentTime += 0.05;
  CrowdAudio.update();
  const afterPass = CrowdAudio.inspect();
  assert.ok(afterPass.swell > 0, "P3 climb starts a swell");
  assert.ok(afterPass.bed <= 0.11 + 1e-6, `swell capped, bed=${afterPass.bed}`);

  CrowdAudio._resetEvents();
  CrowdAudio.silence();
  ctx.currentTime += 3;
  for (const n of nodes) if (n.gain) n.gain.ramps = [];
  const bedBefore = (CrowdAudio.update(), CrowdAudio.inspect().bed);
  assert.equal(CrowdAudio.inspect().swell, 0, "no swell before the flag (the next assertions are the flag's)");
  G.player.finished = true;
  CrowdAudio.update();
  const afterFlag = CrowdAudio.inspect();
  // The bed alone is > 0.01 in a live race, so it proves nothing about the flag:
  // the chequered flag must start a SWELL that lifts the bed, and fire a cheer.
  assert.ok(afterFlag.swell > 0, `the chequered flag starts a swell (swell=${afterFlag.swell})`);
  // update() aims the bed before it reads events, so the swell lands on the next tick.
  ctx.currentTime += 0.05;
  CrowdAudio.update();
  const lifted = CrowdAudio.inspect().bed;
  assert.ok(lifted > bedBefore + 1e-6, `the flag swell lifts the bed (${bedBefore} -> ${lifted})`);
  assert.ok(lifted <= 0.11 + 1e-6, `flag swell capped while it plays, bed=${lifted}`);
  const cheered = nodes.filter((n) => n.kind === "gain" && n.gain.ramps && n.gain.ramps.some((x) => x > 0.01));
  assert.ok(cheered.length >= 1, "the chequered flag fires a cheer voice");
  assert.ok(afterFlag.bed <= 0.11 + 1e-6, `flag swell capped, bed=${afterFlag.bed}`);

  GameAudio.finish();
  assert.ok(CrowdAudio.inspect().bed <= 0.11 + 1e-6, "bed stays capped after finish() (a no-op for the crowd)");
});

test("attach builds a fixed graph; update allocates no nodes", () => {
  const { CrowdAudio, ctx, created, resetCreated } = boot();
  assert.ok(CrowdAudio._cheerPool() >= 2, "cheer pool present");
  resetCreated();
  for (let i = 0; i < 30; i++) {
    ctx.currentTime += 0.016;
    CrowdAudio.update();
  }
  assert.equal(created(), 0, "no per-frame AudioNode allocations");
});

test("the AudioHost record's lowTier picks the cheer pool (#7407 item 1)", () => {
  const { CrowdAudio, ctx, bus } = boot();
  const base = { context: () => ctx, bus: () => bus, sfxOk: () => true, now: () => ctx.currentTime };
  CrowdAudio.bindHost(Object.assign({}, base, { lowTier: () => true }));
  CrowdAudio.detach();
  CrowdAudio.attach(ctx, bus);
  assert.equal(CrowdAudio._cheerPool(), 2, "a low-tier host gets the mobile pool");
  CrowdAudio.bindHost(Object.assign({}, base, { lowTier: () => false }));
  CrowdAudio.detach();
  CrowdAudio.attach(ctx, bus);
  assert.equal(CrowdAudio._cheerPool(), 4, "a desktop host gets the desktop pool");
});

test("a place taken while the engine is stopped (the pause card) is not cheered on resume", () => {
  const { CrowdAudio, GameAudio, G, ctx } = boot({ player: { s: 100, rank: 9, finished: false } });
  ctx.currentTime = 500;
  CrowdAudio.update();
  GameAudio.stopEngine();
  G.player.rank = 2;
  CrowdAudio.update();
  assert.equal(CrowdAudio.inspect().swell, 0);
  G.player.rank = 1;
  CrowdAudio.update();
  assert.ok(CrowdAudio.inspect().swell > 0, "the next place is");
});

test("setGridIdle and stopEngine silence the bed", () => {
  const { CrowdAudio, GameAudio, ctx } = boot();
  CrowdAudio.update();
  assert.ok(CrowdAudio.inspect().bed > 0);
  GameAudio.setGridIdle();
  assert.equal(CrowdAudio.inspect().bed, 0, "grid idle silences");
  ctx.currentTime += 0.05;
  CrowdAudio.update();
  // still in race state — update may revive; simulate countdown silence via state
  // stopEngine path:
  CrowdAudio.update();
  GameAudio.stopEngine();
  assert.equal(CrowdAudio.inspect().bed, 0, "stopEngine silences");
});

test("silence() cuts a sounding cheer's envelope, then aims it at 0 (also after an earlier silence)", () => {
  const { CrowdAudio, GameAudio, ctx, nodes } = boot();
  ctx.currentTime = 10;
  CrowdAudio.silence();   // every cheer gain aimed at 0 once
  ctx.currentTime += 1;
  CrowdAudio._resetEvents();
  assert.equal(CrowdAudio.fireCheer(0.05, 1), true, "cheer fires in a live race");
  const cheer = nodes.map((n) => n.gain).find((g) => g && g.ramped);
  assert.ok(cheer, "the fired cheer's gain ran its envelope");
  const before = cheer.targets.length, holds = cheer.holds || 0;
  const quiet = nodes.map(n => n.gain).filter(g => g.holds && g !== cheer);
  GameAudio.stopEngine();   // the pause / quit / flag path
  // A pending exponential ramp replaces a later setTarget (measured in Chromium): the envelope is cut first.
  assert.equal(cheer.holds, holds + 1, "the cheer's own envelope is cancelled where it stands");
  assert.equal(cheer.heldAt, ctx.currentTime);
  assert.ok(quiet.length > 0 && quiet.every(g => g.holds === 1), "other voices keep their original fade");
  assert.equal(cheer.targets.length, before + 1, "then the sounding cheer is aimed at silence");
  assert.equal(cheer.targets[cheer.targets.length - 1], 0);
  GameAudio.setGridIdle();
  assert.equal(cheer.holds, holds + 2, "played voices retain the hold sequence during the next grid update");
});

test("countdown silences the cheer pool once across repeated grid updates", () => {
  for (const mobile of [false, true]) {
    const { CrowdAudio, GameAudio, ctx, nodes } = boot({ mobile, state: "count" });
    const voices = mobile ? 2 : 4;
    for (let i = 0; i < 300; i++) {
      ctx.currentTime = i / 60;
      GameAudio.setGridIdle();
    }
    const gains = nodes.map(n => n.gain).filter(g => g.holds);
    assert.equal(gains.length, voices);
    for (const g of gains) {
      assert.equal(g.holds, 1);
      assert.deepEqual(g.targets, [0]);
    }
  }
});

test("crowd reattaches after an AudioContext rebuild (startEngineGraph bypass)", () => {
  // rebuildCtx() restarts the engine via startEngineGraph(), which does not hit
  // the startEngine wrapper — without ensureAttached the bed kept aiming the
  // closed context's nodes (silent crowd + leaked BufferSources).
  const a = countingContext(), b = countingContext();
  let liveCtx = a.ctx, liveBus = a.ctx.createGain();
  const results = { hidden: true };
  const photoState = { mode: false, cam: {} };
  const G = { state: "race", paused: false, track: { total: 5000, props: [] },
    player: { s: 50, rank: 5, finished: false } };
  const GameAudio = installLayerBus({
    _stub: false, enabled: () => true,
    context: () => liveCtx, sfxBus: () => liveBus,
    setEngine() {}, stopEngine() {}, setGridIdle() {}, setSfxEnabled() {}, finish() {}, startEngine() {},
  });
  const sb = { Math, console, Object, Array, Number, String, isFinite, Float32Array, GameAudio,
    document: { getElementById: (id) => (id === "results" ? results : null) } };
  sb.window = sb;
  const vctx = vm.createContext(sb);
  vm.runInContext(SIGNAL, vctx, { filename: absSrc("js/audio/signal.js") });
  vm.runInContext(SRC, vctx, { filename: absSrc("js/audio/crowd.js") });
  const CrowdAudio = vm.runInContext("CrowdAudio", vctx);
  const host = {
    context: () => liveCtx, bus: () => liveBus, sfxOk: () => true, now: () => liveCtx.currentTime,
  };
  CrowdAudio.bindHost(host);
  CrowdAudio.bind(G, photoState);
  assert.equal(CrowdAudio.attach(), true);
  assert.equal(CrowdAudio.inspect().attached, true);
  const oldSrc = a.nodes.find((n) => n.kind === "src");
  assert.ok(oldSrc, "bed source on the first context");
  let oldDisc = 0;
  const prevDisc = oldSrc.disconnect;
  oldSrc.disconnect = function () { oldDisc++; return prevDisc.apply(this, arguments); };

  liveCtx = b.ctx;
  liveBus = b.ctx.createGain();
  b.resetCreated();
  GameAudio.setEngine();   // wrapped: ensureAttached + update
  assert.equal(CrowdAudio.inspect().attached, true);
  assert.ok(oldDisc > 0, "old bed source was disconnected");
  assert.ok(b.created() > 0, "a new bed was built on the rebuilt context");
});

// Audit W19 follow-up (W30 finding, 2026-11-10): the chequered flag's own cheer
// (fireCheer(CHEER_PEAK, 0.9)) ran after swell()'s cheer had just set the spacing
// clock, so the gap always refused it; with a cheer in the 0.84 s before the line
// the flag got NO cheer at all. Ramps to CHEER_PEAK (0.07) mark a cheer that fired.
test("the chequered flag always fires its own cheer, even right after another cheer", () => {
  const { CrowdAudio, G, ctx, nodes } = boot({ player: { s: 100, rank: 5, finished: false } });
  const ramps = [];
  for (const n of nodes) if (n.gain) { const p = n.gain, lin = p.linearRampToValueAtTime; p.linearRampToValueAtTime = (x, at) => { ramps.push(x); return lin(x, at); }; }
  CrowdAudio.update();                       // by the pit straight: an ambient grandstand cheer fires
  assert.ok(ramps.some((x) => x > 0.01 && x < 0.07), `precondition: a cheer just before the line (ramps: ${ramps.join(", ")})`);
  ramps.length = 0;
  ctx.currentTime += 0.3;                    // inside CHEER_MIN_GAP * 0.35 (0.84 s)
  G.player.finished = true;
  CrowdAudio.update();
  assert.ok(ramps.some((x) => Math.abs(x - 0.07) < 1e-9), `the flag fires a cheer at CHEER_PEAK (ramps: ${ramps.join(", ")})`);
  ramps.length = 0;
  CrowdAudio.update();
  assert.equal(ramps.length, 0, "and only once: a finished car does not cheer every frame");
});

test("a clean chequered flag layers the swell's cheer and the flag's own", () => {
  const { CrowdAudio, G, ctx, nodes } = boot({ player: { s: 100, rank: 5, finished: false } });
  const ramps = [];
  for (const n of nodes) if (n.gain) { const p = n.gain, lin = p.linearRampToValueAtTime; p.linearRampToValueAtTime = (x, at) => { ramps.push(x); return lin(x, at); }; }
  CrowdAudio.update();                       // (an ambient cheer may fire here: not the flag's)
  ctx.currentTime += 3;                      // well past the spacing gap
  ramps.length = 0;
  G.player.finished = true;
  CrowdAudio.update();
  assert.equal(ramps.filter((x) => x > 0.01).length, 2, `two cheer voices at the flag (ramps: ${ramps.join(", ")})`);
});

test("detach forgets the old clock: cheers and swells work on a fresh context (#6886 row 4)", () => {
  const { CrowdAudio, G, ctx, bus } = boot({ player: { s: 100, rank: 5, finished: false } });
  ctx.currentTime = 500;
  CrowdAudio._setPos(5);
  G.player.rank = 3;
  CrowdAudio.update();
  assert.ok(CrowdAudio.inspect().swell > 0, "precondition: swell stamped at t=500");
  CrowdAudio.detach();
  ctx.currentTime = 0;
  CrowdAudio.attach(ctx, bus);
  assert.equal(CrowdAudio.inspect().swell, 0, "no swell pinned from the old clock");
  assert.equal(CrowdAudio.fireCheer(0.05, 0.5), true, "a cheer is not refused by the old lastCheerT");
});

test("a rewind into a better place is not a pass: no swell (#6886 row 8)", () => {
  const { CrowdAudio, G, ctx } = boot({ player: { s: 100, rank: 5, finished: false } });
  G.raceT = 100;
  ctx.currentTime += 0.05;
  CrowdAudio.update();                 // seeds lastPos=5, lastRaceT=100
  G.raceT = 90; G.player.rank = 2;      // flashback to a moment the player was P2
  ctx.currentTime += 0.05;
  CrowdAudio.update();
  assert.equal(CrowdAudio.inspect().swell, 0, "the rewind is not an overtake");
  G.raceT = 91; G.player.rank = 1;      // a real pass afterwards still roars
  ctx.currentTime += 0.05;
  CrowdAudio.update();
  assert.ok(CrowdAudio.inspect().swell > 0, "a genuine climb after the rewind swells");
});

test("finish() adds no second flag cheer: the flag's cheer comes from checkEvents (#6886 row 11)", () => {
  const { CrowdAudio, GameAudio, G, ctx, nodes } = boot({ player: { s: 100, rank: 5, finished: false } });
  CrowdAudio.update();
  G.player.finished = true;
  ctx.currentTime += 0.1;
  CrowdAudio.update();                 // the flag's cheer + swell
  ctx.currentTime += 1;                // past the spacing gap, still in the race
  for (const n of nodes) if (n.gain) n.gain.ramps = [];
  GameAudio.finish();
  const extra = nodes.filter((n) => n.kind === "gain" && n.gain.ramps && n.gain.ramps.length);
  assert.equal(extra.length, 0, "finish() is a no-op for the crowd");
});

test("a played cheer stops re-holding after its envelope is cut: 360 countdown silences, at most 2 holds per voice (#7402)", () => {
  const { CrowdAudio, ctx, nodes } = boot();
  ctx.currentTime = 10;
  CrowdAudio.silence();
  const played = [];
  ctx.currentTime += 1; CrowdAudio._resetEvents();
  for (let k = 0; k < 3; k++) {   // `once` skips the spacing gap: three distinct voices sound together
    assert.equal(CrowdAudio.fireCheer(0.05, 0.5, true), true, "cheer " + k + " fires");
    played.push(nodes.map((n) => n.gain).find((g) => g && g.ramped && !played.includes(g)));
  }
  const base = played.map((g) => ({ holds: g.holds || 0, targets: g.targets.length }));
  for (let i = 0; i < 360; i++) { ctx.currentTime += 1 / 60; CrowdAudio.silence(); }
  played.forEach((g, k) => {
    assert.ok(g.holds - base[k].holds <= 2, `voice ${k}: ${g.holds - base[k].holds} holds over 360 silences`);
    assert.ok(g.targets.length - base[k].targets <= 2, `voice ${k}: ${g.targets.length - base[k].targets} setTargets`);
    assert.equal(g.targets[g.targets.length - 1], 0, "and it rests at 0");
  });
});

test("update() looks #results up once, not per setEngine (#7402)", () => {
  const { CrowdAudio, doc } = boot();
  const look = doc.getElementById; let n = 0;
  doc.getElementById = (id) => { n++; return look(id); };
  for (let i = 0; i < 120; i++) CrowdAudio.update();
  assert.ok(n <= 1, `${n} lookups over 120 updates`);
});

test("setGridIdle reuses one options record per countdown step, like _ersArg/_scrubArg (#7402)", () => {
  const eng = fs.readFileSync(path.join(ROOT, "js/audio/engine.js"), "utf8");
  const body = eng.slice(eng.indexOf("function setGridIdle("), eng.indexOf("const _gridArg"));
  assert.ok(body.length > 0 && /setEngine\([^)]*_gridArg|setEngine\([^)]*, a\)/.test(body), "setEngine gets the shared record");
  assert.doesNotMatch(body, /setEngine\([^;]*\{/, "no object literal allocated per step");
});

// #13132 m2: aim() passed a fresh { key, abs } literal on every call (4 B per
// silence() over the pool before the fix); update() aims twice a frame.
test("crowd aim allocates no opts object per call", () => {
  // Deterministic: spy on the one allocation site's consumer. If aim() built a
  // fresh { key, abs } literal per call, each spied call would see a new object.
  const seen = [];
  const { CrowdAudio, ctx } = boot({ aimSpy: (o) => seen.push(o) });
  seen.length = 0;
  for (let i = 0; i < 50; i++) { ctx.currentTime += 0.016; CrowdAudio.silence(i * 0.016); CrowdAudio.update(); }
  assert.ok(seen.length >= 50, `aim reached the signal module ${seen.length} times`);
  assert.ok(seen.every((o) => o && o === seen[0]), "every aim call shares one opts record");
});

test("cheer voices are unplugged between cheers and fireCheer plugs one back (#13713)", () => {
  const { CrowdAudio, ctx, nodes } = boot({ player: { s: 2300, rank: 5 } });   // mid-lap: no ambient cheer
  const voices = nodes.filter((n) => n.kind === "gain" && n.gain.value === 1e-4);
  assert.equal(voices.length, CrowdAudio._cheerPool(), "precondition: one gain per cheer voice");
  const trim = CrowdAudio.inspect().bedGain.output.output || CrowdAudio.inspect().bedGain.output;
  const plugged = () => voices.filter((v) => v.output != null);
  assert.equal(plugged().length, 0, "attach leaves the pool off trim");
  ctx.currentTime = 10;
  CrowdAudio.update();
  assert.equal(plugged().length, 0, "a live frame with no cheer keeps it off");
  assert.equal(CrowdAudio.fireCheer(0.05, 1), true);
  assert.equal(plugged().length, 1, "the fired voice joins");
  assert.equal(plugged()[0].output, trim, "…on trim");
  ctx.currentTime = 10.5;
  CrowdAudio.update();
  assert.equal(plugged().length, 1, "a sounding cheer stays plugged");
  ctx.currentTime = 11.1;   // the envelope reached EMPTY at 11.0; freeAt 11.05
  CrowdAudio.update();
  assert.equal(plugged().length, 0, "the voice unplugs once its envelope is done");
  CrowdAudio.idle(true);
  CrowdAudio.idle(false);
  assert.equal(plugged().length, voices.length, "wake plugs every voice back (the idle contract)");
  CrowdAudio.update();
  assert.equal(plugged().length, 0, "…and the next frame re-unplugs the quiet ones");
  assert.equal(CrowdAudio.fireCheer(0.05, 0.5, true), true);
  assert.equal(plugged().length, 1, "a later cheer plugs a voice again");
});

// THE STANDS RISE (#15055): CrowdAudio.excite is frame.crowdExcite, read once a drawn frame by game.js.
// No host, no context, no GameAudio call: a race with the sound off.
function stands(player) {
  const G = { state: "race", session: "race", raceT: 10, player: Object.assign({ rank: 5, finished: false }, player) };
  const sb = { Math, Object, Array, Number, isFinite, Float32Array, Symbol };
  sb.window = sb;
  const c = vm.createContext(sb);
  vm.runInContext(SIGNAL, c, { filename: absSrc("js/audio/signal.js") });
  vm.runInContext(SRC, c, { filename: absSrc("js/audio/crowd.js") });
  const CrowdAudio = vm.runInContext("CrowdAudio", c);
  CrowdAudio.bind(G, null);
  const run = (s, reduced) => { let v = 0; for (let i = 0, n = Math.round(s * 60); i < n; i++) { G.raceT += 1 / 60; v = CrowdAudio.excite(1 / 60, reduced); } return v; };
  run(0.1);
  return { G, CrowdAudio, run };
}

test("the stands rise fast on a place gained and settle over about 3 s, with no audio at all", () => {
  const { G, CrowdAudio, run } = stands();
  assert.equal(CrowdAudio.inspect().attached, false, "no audio graph");
  assert.equal(run(1), 0, "nothing happened yet");
  G.player.rank = 4;
  const top = run(0.2);
  assert.ok(top > 0.6 && top <= 0.7, `up within 0.2 s (${top})`);
  const mid = run(1);
  assert.ok(mid > 0.2 && mid < top, `falling (${mid})`);
  assert.equal(run(2), 0, "settled");
  G.player.rank = 6;
  assert.equal(run(0.2), 0, "a place lost is no cheer");
});

test("the lead and the flag lift the stands fully, and the flag counts once", () => {
  const { G, run } = stands({ rank: 2 });
  G.player.rank = 1;
  assert.ok(run(0.2) > 0.95);
  assert.equal(run(4), 0);
  G.player.finished = true;
  assert.ok(run(0.2) > 0.95, "the finish");
  G.state = "results";
  const v = run(1);
  assert.ok(v > 0.5 && v < 0.8, `still settling on the results screen (${v})`);
  assert.equal(run(4), 0, "one flag, one jump");
});

test("a rewind, a trade of places, reduced motion and qualifying do not lift the stands", () => {
  const a = stands();
  a.G.player.rank = 4; a.run(0.2);
  a.G.raceT -= 5; a.G.player.rank = 2;
  assert.equal(a.run(0.2), 0, "a rewind to a better place, and it drops the jump under way");
  a.G.player.rank = 1;
  assert.ok(a.run(0.2) > 0.9, "a real pass afterwards still counts");
  const b = stands();
  b.G.player.rank = 4; b.run(0.2);
  const before = b.run(0.5);
  b.G.player.rank = 5; b.run(0.05); b.G.player.rank = 4;
  assert.ok(b.run(0.2) < before, "the same place taken straight back");
  const c = stands();
  c.G.player.rank = 1;
  assert.equal(c.run(0.2, true), 0, "reduced motion");
  const d = stands();
  d.G.session = "quali"; d.G.player.rank = 1;
  assert.equal(d.run(0.2), 0, "qualifying ranks are distance, not places");
});

test("a place taken while muted, and a finished car newly followed, are not cheered late", () => {
  const { CrowdAudio, G, ctx, sfx } = boot({ player: { s: 2300, rank: 5, finished: false } });
  const tick = () => { ctx.currentTime += 0.05; CrowdAudio.update(); return CrowdAudio.inspect().swell; };
  tick();
  sfx.on = false; tick();
  G.player.rank = 2; tick();
  sfx.on = true;
  assert.equal(tick(), 0, "gained while muted");
  G.player = { s: 2300, rank: 1, finished: true };
  assert.equal(tick(), 0, "another car to follow, already home");
});

// A car reaches its whole track, and neither record gets a teardown call in every path: the sound may be off (no
// update), or no frame may be drawn (no excite). So ask the garbage collector, with no CrowdAudio call after the race.
let gc = null;
async function collected(ref) {
  if (!gc) { v8.setFlagsFromString("--expose-gc"); gc = vm.runInNewContext("gc"); }
  for (let i = 0; i < 4; i++) { await new Promise((r) => setImmediate(r)); gc(); }
  return ref.deref() === undefined;
}
const newCar = (rank) => ({ s: 2300, rank, finished: true, track: { total: 5000 } });

test("the stands' record never keeps a finished race's car: sound off, no frame drawn after the race", async () => {
  const { G, CrowdAudio, run } = stands();
  const ref = (() => { G.player = newCar(3); run(0.1); return new WeakRef(G.player); })();
  assert.equal(await collected(ref), false, "the live player stays (the probe can see a held car)");
  G.state = "menu"; G.player = null;
  assert.equal(await collected(ref), true, "the car outlived its race");
  assert.equal(CrowdAudio.excite(1 / 60, false), 0);
});

test("the cheer's record never keeps a finished race's car: no stop, no mute, no update after the race", async () => {
  const { CrowdAudio, G, ctx } = boot();
  const tick = () => { ctx.currentTime += 0.05; CrowdAudio.update(); };
  const ref = (() => { G.player = newCar(3); tick(); G.player.rank = 2; tick(); return new WeakRef(G.player); })();
  assert.ok(CrowdAudio.inspect().swell > 0, "the record took this car: its gain was cheered");
  assert.equal(await collected(ref), false, "the live player stays (the probe can see a held car)");
  G.state = "menu"; G.player = null;
  assert.equal(await collected(ref), true, "the car outlived its race");
});
