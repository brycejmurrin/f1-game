// audio-recovery.test.mjs — two ways the soundtrack went silent for good
// (bug hunt 2026-09-26), over the stub AudioContext of audio-sample-upgrade.
//  * a track decodeAudioData refuses (an upload in a format the browser
//    cannot decode — https://webaudio.github.io/web-audio-api/#dom-baseaudiocontext-decodeaudiodata
//    rejects with EncodingError — a 404, offline) never advanced the list;
//  * rain asked for while SOUND EFFECTS was off never started when it came on.
// Plus (2026-09-27): no resume() in a hidden tab, and the game.js unlock/pause wiring.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path"; import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { createGame, settle } = require(path.join(ROOT, "tools/lib/game-vm.cjs"));
const { install: installFakeAudio } = require("./fake-audio-vm.cjs");
const SRC = ["js/audio/tone-model.js", "js/audio/signal.js", "js/audio/soundtrack.js", "js/audio/radio-fx.js", "js/audio/kerb-rumble.js", "js/audio/mix-duck.js", "js/audio/cues.js", "js/audio/venue.js", "js/audio/engine-ctx.js", "js/ui/platform-session.js", "js/audio/engine.js"].map((file) =>
  fs.readFileSync(path.join(ROOT, file), "utf8")).join("\n").replace(/^const\b/gm, "var");
const param = (v) => ({ value: v, setTargetAtTime() {}, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, cancelScheduledValues() {} });
function boot(opts = {}) {
  const started = [];
  const listeners = {};
  const nodes = [];
  const node = (kind) => { const n = { kind, connect: (t) => t, disconnect() { n.disc = (n.disc || 0) + 1; }, start(...args) { n.startArgs = args; started.push(n); }, stop() {}, type: "", loop: false, loopStart: 0, loopEnd: 0, buffer: null, onended: null,
    gain: param(1), frequency: param(440), detune: param(0), Q: param(1), playbackRate: param(1), pan: param(0) }; nodes.push(n); return n; };
  let resumes = 0;
  const contexts = [];
  function createContext() {
    const buffers = [];
    const ctx = { currentTime: 0, state: opts.state || "running", sampleRate: 8000, destination: node("dest"), buffers,
      createGain: () => node("gain"), createBiquadFilter: () => node("biquad"), createOscillator: () => { if (opts.oscFail && opts.oscFail(contexts.indexOf(ctx))) throw new Error("osc refused"); return node("osc"); },
      createWaveShaper: () => node("shaper"), createBufferSource: () => node("src"),
      createDynamicsCompressor: () => Object.assign(node("comp"), { threshold: param(0), knee: param(0), ratio: param(0), attack: param(0), release: param(0) }),
      createConstantSource: () => Object.assign(node("const"), { offset: param(0) }),
      createConvolver: () => Object.assign(node("convolver"), { buffer: null }),
      createStereoPanner: () => Object.assign(node("panner"), { pan: param(0) }),
      createAnalyser: () => node("analyser"),
      createBuffer: (ch, len, sr) => { const b = { sampleRate: sr, length: len, duration: len / sr, numberOfChannels: ch, getChannelData: () => new Float32Array(len) }; buffers.push(b); return b; },
      decodeAudioData: (ab, res, rej) => (decoded.push(ab._url || ""), opts.badDecode && opts.badDecode(ab) ? rej(new Error("EncodingError")) : res({ duration: 4, length: 32000, sampleRate: 8000, numberOfChannels: 1, getChannelData: () => new Float32Array(32000) })),
      resume: () => { resumes++; return Promise.resolve(); }, suspend: () => { ctx.state = "suspended"; return Promise.resolve(); }, close: () => { ctx.state = "closed"; return Promise.resolve(); } };
    if (opts.mediaSource) ctx.createMediaElementSource = (el) => { mediaEls.push(el); return node("mediaEl"); };
    contexts.push(ctx);
    return ctx;
  }
  const fetched = [], decoded = [], mediaEls = [];
  const sb = { Math, console, Object, Array, Number, String, JSON, Map, Set, WeakMap, Promise, Date: opts.Date || Date, Error, parseFloat, parseInt, isFinite, Float32Array,
    Log: { info() {}, warn(...a) { if (opts.log) console.log("  Log.warn:", a.join(" ")); }, debug() {}, error() {} },
    document: { addEventListener(type, fn) { listeners[type] = fn; }, hidden: !!opts.hidden }, addEventListener(type, fn) { listeners[type] = fn; }, removeEventListener() {},
    setTimeout: opts.setTimeout || ((fn, ms) => { if (typeof fn === "function") return setTimeout(fn, ms || 0); return 0; }),
    clearTimeout: opts.clearTimeout || ((id) => { if (id) clearTimeout(id); }),
    navigator: opts.userActivation ? { userActivation: opts.userActivation } : {},
    AudioContext: function () { return createContext(); },
    fetch: (url) => { fetched.push(url); const ab = new ArrayBuffer(8); ab.url = url; return Promise.resolve({ ok: true, status: 200, arrayBuffer: () => Promise.resolve(Object.assign(new ArrayBuffer(/^blob:/.test(url) && opts.bytes || 8), { _url: url })) }); } };
  if (opts.Audio) sb.Audio = opts.Audio;
  if (opts.perf) sb.performance = opts.perf;
  sb.window = sb;
  if (opts.clock) sb.Date = { now: opts.clock };
  const v = vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/core/mat4.js"), "utf8").replace(/^const\b/gm, "var"), v, { filename: absSrc("js/core/mat4.js") });
  vm.runInContext(SRC, v);
  const blipFires = () => vm.runInContext("GameAudioSignal.blipFireTotal()", v);
  const deviceListeners = {};
  if (opts.mediaDevices !== false) {
    sb.navigator.mediaDevices = {
      addEventListener(type, fn) { if (type === "devicechange") deviceListeners[type] = fn; },
      removeEventListener() {},
    };
  }
  return {
    A: vm.runInContext("GameAudio", v), started, fetched, decoded, mediaEls, nodes, resumes: () => resumes, contexts,
    document: sb.document, listeners, blipFires, sandbox: sb,
    fireDeviceChange: () => { if (deviceListeners.devicechange) deviceListeners.devicechange(); },
  };
}
const flush = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };

test("switching external music backends stops the outgoing player before starting the replacement", async () => {
  const { A } = boot();
  A.init(); await flush();
  const calls = [];
  const backend = (id) => ({ setVolume() {}, start() { calls.push(id + ":start"); }, stop() { calls.push(id + ":stop"); } });
  const first = backend("spotify"), second = backend("other");
  A.setMusicBackend(first);
  A.setMusicBackend(first);
  assert.deepEqual(calls, ["spotify:start"], "reselecting a source does not interrupt it");
  A.setMusicBackend(second);
  assert.deepEqual(calls, ["spotify:start", "spotify:stop", "other:start"]);
  A.setMusicBackend(null); await flush();
  assert.equal(calls.at(-1), "other:stop");
  assert.equal(A.currentTrackId(), "builtin:menu", "the local soundtrack resumes");
  A.stopMusic();
  assert.equal(calls.filter((c) => c.endsWith(":stop")).length, 2, "no outgoing player is orphaned");
});

test("a rejected outgoing backend stop does not prevent switching music sources", async () => {
  const { A } = boot();
  A.init(); await flush();
  A.setMusicBackend({ setVolume() {}, start() {}, stop() { return Promise.reject(new Error("device unavailable")); } });
  A.setMusicBackend(null); await flush();
  assert.equal(A.currentTrackId(), "builtin:menu");
});

test("empty MY TRACKS stays silent across resume, music toggles, and backend removal", async () => {
  const { A, fetched } = boot();
  A.init(); await flush();
  A.addTracks([{ id: "user:last", name: "last", url: "blob:last" }]);
  A.setMusicSource("user"); A.startMusic(); await flush();
  assert.equal(A.currentTrackId(), "user:last");
  A.removeTrack("user:last");
  const before = fetched.length;
  for (const resume of [
    () => A.startMusic(),
    () => { A.setMusicEnabled(false); A.setMusicEnabled(true); },
    () => { A.setMusicBackend({ setVolume() {}, start() {}, stop() {} }); A.setMusicBackend(null); },
  ]) {
    resume(); await flush();
    assert.equal(A.musicSource(), "user");
    assert.equal(A.currentTrackId(), null);
    assert.equal(fetched.length, before, "no builtin track is fetched as a fallback");
  }
  A.addTracks([{ id: "user:new", name: "new", url: "blob:new" }]);
  A.startMusic(); await flush();
  assert.equal(A.currentTrackId(), "user:new", "a new eligible upload restores playback");
});

test("a context rebuild replaces cached noise and keeps the delayed sample fallback", async () => {
  let now = 10000;
  class ClockDate extends Date { static now() { return now; } }
  const { A, started, contexts } = boot({ Date: ClockDate });
  A.setMusicEnabled(false);
  A.setUiEnabled(false);
  A.init(); await flush(); A.startEngine();
  assert.equal(A.debug().usingSamples, true);
  const old = contexts[0];
  const oldBuffers = new Set(old.buffers);
  old.state = "interrupted";
  A.init();                 // first trusted gesture attempts resume
  now += 1000;
  A.init();                 // a later gesture rebuilds the still-stalled context
  assert.equal(contexts.length, 2);
  assert.equal(old.state, "closed");
  assert.equal(A.uiEnabled(), false, "context replacement preserves upstream menu-sound preference");
  const fresh = contexts[1];
  const noise = started.filter((n) => n.kind === "src" && n.loop && fresh.buffers.includes(n.buffer) && n.buffer.duration < 1);
  assert.equal(noise.length, 8, "harvest, skid, scrub, surface, kerb, spray, wind, brake");
  assert.equal(new Set(noise.map((n) => n.buffer)).size, 8);
  assert.ok(fresh.buffers.every((b) => !oldBuffers.has(b)), "all prepared PCM belongs to the new context");
  assert.equal(A.debug().engineOn, true);
  assert.equal(A.debug().usingSamples, false, "the new context starts on the synth while decoding is pending");
  const buffers = fresh.buffers.length;
  await flush();
  A.setEngine(0.6, 0, false, 0.6, 4, {});
  assert.equal(A.debug().usingSamples, true);
  // +1: the decode keeps only the engine's 2 s loop window, a createBuffer copy (perf-memory M-5a).
  assert.equal(fresh.buffers.length, buffers + 1, "new-context upgrade also reuses its prepared noise");
  assert.equal(fresh.buffers[fresh.buffers.length - 1].duration, 2, "and the one new buffer is that loop window");
  assert.ok(started.filter((n) => n.kind === "src" && n.loop && fresh.buffers.includes(n.buffer)).every((n) => !oldBuffers.has(n.buffer)));
});

test("a late library restore while hidden keeps the pending music resume and respects an explicit stop", async () => {
  const { A, contexts, document, listeners, started } = boot();
  A.init(); A.startMusic(); await flush();
  contexts[0].currentTime = 1.25;
  const visible = async (show) => { document.hidden = !show; listeners.visibilitychange(); await flush(); };
  await visible(false);
  // AudioPanel.init applies the saved source after MusicLib.init resolves.
  A.setMusicSource("all");
  await visible(true);
  assert.equal(A.currentTrackId(), "builtin:menu");
  assert.equal(started.filter(n => n.kind === "src" && !n.loop).at(-1).startArgs[1], 1.25);

  await visible(false);
  A.addTracks([{ id: "user:late", url: "blob:late" }]);
  A.setMusicSource("user");
  await visible(true);
  assert.equal(A.currentTrackId(), "user:late");
  assert.equal(started.filter(n => n.kind === "src" && !n.loop).at(-1).startArgs[1], 0,
    "a newly selected track must not inherit the previous track's offset");

  await visible(false);
  A.stopMusic();
  A.setMusicSource("builtin");
  await visible(true);
  assert.equal(A.currentTrackId(), null);
});

test("a late source restore cannot undo a music mute while hidden", async () => {
  const { A, document, listeners, started } = boot();
  A.init(); A.startMusic(); await flush();
  document.hidden = true; listeners.visibilitychange();
  const count = started.length;
  A.setMusicEnabled(false);
  A.setMusicSource("builtin");
  document.hidden = false; listeners.visibilitychange(); await flush();
  assert.equal(A.currentTrackId(), null);
  assert.equal(started.length, count);
});

test("source changes retain ownership checks when stopped visibly or using a hidden backend", async () => {
  const { A, document, listeners } = boot();
  A.init(); A.stopMusic();
  const stopped = A.musicPlaybackGeneration();
  A.setMusicSource("builtin");
  assert.notEqual(A.musicPlaybackGeneration(), stopped);
  assert.equal(A.currentTrackId(), null);

  let starts = 0;
  A.setMusicBackend({ setVolume() {}, start() { starts++; }, stop() {} });
  document.hidden = true; listeners.visibilitychange();
  const hidden = A.musicPlaybackGeneration();
  A.setMusicSource("all");
  assert.notEqual(A.musicPlaybackGeneration(), hidden);
  document.hidden = false; listeners.visibilitychange(); await flush();
  assert.equal(starts, 1, "restoring the library must not restart the external player");
});

test("hiding resumes a track from its position; an explicit stop starts it fresh", async () => {
  const { A, started, fetched, contexts, document, listeners } = boot();
  A.init(); A.startMusic(); await flush();
  const ctx = contexts[0];
  const musicSources = () => started.filter((n) => n.kind === "src" && !n.loop);
  assert.equal(musicSources().at(-1).startArgs[1], 0);
  ctx.currentTime = 1.25;
  document.hidden = true; listeners.visibilitychange(); await flush();
  assert.equal(ctx.state, "suspended");
  document.hidden = false; listeners.visibilitychange(); await flush();
  assert.equal(musicSources().at(-1).startArgs[1], 1.25, "hide carries the soundtrack resume position across teardown");
  assert.equal(fetched.filter((url) => /music/.test(url)).length, 1, "show reuses the decoded buffer");
  A.stopMusic(); A.startMusic(); await flush();
  assert.equal(musicSources().at(-1).startArgs[1], 0, "a deliberate stop discards the resume position");
});

test("gesture recovery clears the soundtrack cache and restores the running track", async () => {
  let clock = 1000;
  const { A, fetched, contexts } = boot({ clock: () => clock });
  A.init(); A.startMusic(); await flush();
  A.playTrackId("builtin:song3"); await flush();
  const generation = A.ctxGen();
  const ctx = contexts[0];
  ctx.state = "interrupted";
  A.init(); await flush();
  clock += 1000;
  A.init(); await flush();
  assert.equal(A.ctxGen(), generation + 1, "a later gesture rebuilds the stalled context");
  assert.equal(A.currentTrackId(), "builtin:song3", "the soundtrack remembers its playlist position");
  assert.equal(fetched.filter((url) => /song3/.test(url)).length, 2, "the replacement context decodes its own buffer");
});


test("an explicit dry stop while hidden cancels rain resume; ordinary hide preserves it", async () => {
  for (const dry of [true, false]) {
    const timers = new Map(); let nextTimer = 0;
    const { A, started, document, listeners } = boot({
      setTimeout: (fn, ms) => { const id = ++nextTimer; timers.set(id, { fn, ms }); return id; },
      clearTimeout: (id) => timers.delete(id),
    });
    const finishRainStop = () => {
      for (const [id, timer] of timers) if (timer.ms === 1200) { timers.delete(id); timer.fn(); }
    };
    A.setMusicEnabled(false);
    A.init(); await flush();
    A.startRain(0.12);
    const rainStarts = () => started.filter((n) => n.kind === "src" && n.loop).length;
    assert.equal(rainStarts(), 1);
    document.hidden = true; listeners.visibilitychange();
    if (dry) A.stopRain();
    finishRainStop();
    document.hidden = false; listeners.visibilitychange(); await flush();
    assert.equal(rainStarts(), dry ? 1 : 2, dry
      ? "explicit dry intent overrides the wet snapshot after teardown"
      : "ordinary tab return still resumes the wanted rain");
    A.stopRain(); finishRainStop();
  }
});

test("turning SOUND EFFECTS on mid-race starts the rain the race asked for", async () => {
  // SFX ON also builds the engine graph a music-only race skipped (perf hunt 4), so the rain is
  // the difference against the same toggle with no rain asked for.
  const loopsOnSfx = async (rain) => {
    const { A, started } = boot();
    A.init(); await flush();
    A.setSfxEnabled(false);
    A.startEngine();
    if (rain) A.startRain();
    const before = started.filter((n) => n.kind === "src" && n.loop).length;
    A.setSfxEnabled(true);
    await flush();
    return started.filter((n) => n.kind === "src" && n.loop).length - before;
  };
  assert.equal(await loopsOnSfx(true) - await loopsOnSfx(false), 1);
});

test("a track that cannot be decoded moves the playlist on instead of going silent", async () => {
  const { A, started, fetched } = boot({ badDecode: (ab) => /song3/.test(ab._url || "") });
  A.init(); await flush();
  A.playTrackId("builtin:song3"); await flush();
  assert.ok(fetched.some((u) => /song4/.test(u)), "the next track is fetched");
  assert.ok(started.some((n) => n.kind === "src" && !n.loop), "and it plays");
  assert.notEqual(A.currentTrackId(), "builtin:song3");
});

test("a playlist where nothing decodes stops rather than spinning", async () => {
  const { A, fetched } = boot({ badDecode: () => true });
  A.init(); await flush();
  A.playTrackId("builtin:song3"); await flush();
  const n = fetched.filter((u) => /music/.test(u)).length;
  await flush();
  assert.equal(fetched.filter((u) => /music/.test(u)).length, n, "no further fetches once every track has failed");
});

test("a dead MY TRACKS list stops after one pass over ITS tracks, not the whole library", async () => {
  // The failure cap was PLAYLIST.length (6 builtins + uploads) while nextTrack
  // cycles only the selected source: two dead uploads were re-fetched and
  // re-decoded four times each before the player went silent.
  const { A, fetched } = boot({ badDecode: (ab) => /dead/.test(ab._url || "") });
  A.init(); await flush();
  assert.equal(A.addTracks([{ id: "user:a", name: "a", url: "blob:dead-a" }, { id: "user:b", name: "b", url: "blob:dead-b" }]), 2);
  assert.equal(A.setMusicSource("user"), "user");
  A.playTrackId("user:a"); await flush(); await flush();
  const dead = fetched.filter((u) => /dead/.test(u));
  assert.equal(dead.length, 2, "each dead upload is tried once: " + dead.join(", "));
  assert.equal(A.currentTrackId(), null, "and the music stops");
});

test("a race started in a HIDDEN tab never wakes the context the hide path suspended", async () => {
  // The flyby timer (js/ui/loading-screen.js) can land startRaceBody in a
  // background tab: createCtx and playIndex used to ctx.resume() regardless.
  const hid = boot({ state: "suspended", hidden: true });
  hid.A.setEnabled(true); hid.A.setMusicEnabled(true);
  hid.A.init(); hid.A.startMusic(0); await flush();
  assert.equal(hid.resumes(), 0, "no resume() while document.hidden — onVisibility's show branch owns it");
  const vis = boot({ state: "suspended" });
  vis.A.setEnabled(true); vis.A.setMusicEnabled(true);
  vis.A.init(); vis.A.startMusic(0); await flush();
  assert.ok(vis.resumes() > 0, "a visible page still resumes inside the gesture");
});

// KEYBOARD UNLOCKS AUDIO, executed: the real wireFirstGesture (platform-session.js)
// over a recording document, so the one-shot is judged by what a key press DOES —
// sound starts, the radio is primed, every listener unhooks — not by its text.
test("a key press (bar Escape) unlocks audio once; a finger's pointerdown does not spend the gesture", () => {
  const ps = fs.readFileSync(path.join(ROOT, "js/ui/platform-session.js"), "utf8");
  const a = ps.indexOf("function wireFirstGesture() {"), b = ps.indexOf("\nreturn { wireFirstGesture", a);
  assert.ok(a >= 0 && b > a, "wireFirstGesture exists in platform-session.js");
  const wire = () => {
    const calls = [], listeners = new Map();
    const ctx = {
      document: {
        addEventListener(t, fn, cap) { assert.equal(cap, true, t + " listens in the capture phase"); listeners.set(t, fn); },
        removeEventListener(t, fn) { if (listeners.get(t) === fn) listeners.delete(t); },
      },
      GameAudio: { setEnabled: (on) => calls.push("enabled:" + on), setMusicEnabled: (on) => calls.push("music:" + on),
        init: () => calls.push("init"), startMusic: (i) => calls.push("startMusic:" + i) },
      G: { soundOn: true, musicEnabled: true, radio: { unlock: () => calls.push("radio") } },
    };
    vm.runInNewContext(ps.slice(ps.indexOf("function isActivation("), ps.indexOf("function create(G, deps) {")) + ps.slice(a, b) + "\nwireFirstGesture();", ctx, { filename: absSrc("js/ui/platform-session.js") });
    const fire = (e) => { const fn = listeners.get(e.type); if (fn) fn(e); };
    return { calls, listeners, fire };
  };
  const k = wire();
  assert.ok(k.listeners.has("keydown"), "keydown is one of the gesture events");
  k.fire({ type: "keydown", key: "Escape" });
  assert.deepEqual(k.calls, [], "Escape is not activation-triggering: nothing unlocks");
  k.fire({ type: "keydown", key: "a" });
  assert.deepEqual(k.calls, ["enabled:true", "music:true", "init", "startMusic:-1", "radio"], "a key press starts sound and primes the radio");
  assert.equal(k.listeners.size, 0, "the one-shot unhooks every gesture listener together");
  const t = wire();
  t.fire({ type: "pointerdown", pointerType: "touch" });
  assert.deepEqual(t.calls, [], "a finger's pointerdown does not spend the one-shot");
  t.fire({ type: "pointerup", pointerType: "touch" });
  assert.ok(t.calls.includes("radio") && t.calls.includes("init"), "the same finger's pointerup unlocks");
});

test("game.js wiring source pins: gesture events, hidden-tab start pause, comfort routing", () => {
  const g = fs.readFileSync(path.join(ROOT, "js/ui/platform-session.js"), "utf8") + fs.readFileSync(path.join(ROOT, "js/game.js"), "utf8");
  // keydown is activation-triggering (html.spec.whatwg.org/multipage/interaction.html#activation-triggering-input-event); Escape is not.
  assert.match(g, /const GESTURE_EVTS = \["pointerdown", "pointerup", "touchend", "keydown", "click"\];/);
  assert.match(g, /if \(gestured \|\| !isActivation\(e\)\) return;/);
  // The one-shot fires only on an ACTIVATION-triggering event (same spec link): a
  // finger's pointerdown is not one, and spending the gesture on it left WebKit's
  // speech engine unprimed — every phone flyby / radio / race-control line silent.
  const isActivation = new Function(fs.readFileSync(path.join(ROOT, "js/ui/platform-session.js"), "utf8") + "; return PlatformSession.isActivation;")();
  const cases = [
    [{ type: "pointerdown", pointerType: "touch" }, false, "a finger's pointerdown is NOT activation"],
    [{ type: "pointerdown", pointerType: "pen" }, false, "nor a pen's"],
    [{ type: "pointerdown", pointerType: "mouse" }, true, "a mouse's is"],
    [{ type: "pointerup", pointerType: "touch" }, true, "touch activates on pointerup"],
    [{ type: "pointerup", pointerType: "mouse" }, false, "a mouse already activated on pointerdown"],
    [{ type: "touchend" }, true, "touchend"],
    [{ type: "click" }, true, "click"],
    [{ type: "keydown", key: "a" }, true, "a key"],
    [{ type: "keydown", key: "Escape" }, false, "but not Escape"],
  ];
  for (const [e, want, why] of cases) assert.equal(isActivation(e), want, why);
  assert.match(g, /for \(const t of GESTURE_EVTS\) document\.addEventListener\(t, onFirstGesture, true\);/);
  const body = g.slice(g.indexOf("async function startRaceBody()"), g.indexOf("const sessionEntry = SessionEntry.create();"));
  assert.match(body, /if \(document\.hidden\) garageBuild\.starting\(\) \|\| netPlay\.active\(\) \? platformSession\.syncNetPump\(\) : setPaused\(true, "hidden-tab"\);\n\}\s*$/, "the hidden check is the LAST thing, after the audio starts it stops; a friend race runs on (#14809)");
  // setPaused's stop/restart of engine, music and rain is driven for real in the game VM below (#13998 m3).
  assert.match(g, /go\.addEventListener\("animationend", qGoShakeEnd, \{ once: true \}\)/, "one named handler, not a closure per rejected press");
  assert.match(g, /function tiltSay\(msg\) \{ els\.audiostate\.textContent = msg; if \(msg\) announce\(/, "tilt fallbacks reach the banner, not only the title line");
  // render() resolves camComfort() once per frame (perf hunt 2 F5) and hands the one value to every site.
  assert.match(g, /const comfort = camComfort\(\);/, "render() reads the comfort latch once per frame");
  assert.match(g, /CamTune\.buzzAmp\(spV, player\.deploying, comfort, _buzzWet\)/, "REDUCE MOTION / XR comfort drops the onboard speed buzz via CamTune.buzzAmp");
  assert.match(g, /_vantExtra\.reduceMotion = comfort;/, "…and the kerb shiver (js/camera/vantage.js)");
  assert.match(g, /CamTune\.shakeOffset\(feel\.shake, comfort\)/, "collision shake also goes through CamTune (comfort bob)");
  assert.match(g, /CamTune\.rollTarget\(roadCamRoll, camSlipSm/, "horizon lean goes through CamTune (comfort rollLean)");
});

// MENU SOUNDS (apex26.menuSfx) and ONE CLICK, ONE SOUND: the track tile once
// played uiSelect then tickUi's uiTick — two blips for one tap.
test("ui blips: one per click, and MENU SOUNDS OFF silences them without touching SFX", async () => {
  // Blip voices are pooled (OscillatorNode starts once); fire count is the
  // observable, not createOscillator / start().
  const clock = { t: 1000 };
  const { A, started, blipFires } = boot({ perf: { now: () => clock.t } });
  A.init(); await flush();
  let n = blipFires();
  A.uiSelect(); A.uiTick();
  assert.equal(blipFires() - n, 1, "a second ui blip on the same click is dropped");
  clock.t += 200; n = blipFires();
  A.uiTick();
  assert.equal(blipFires() - n, 1, "the next click still sounds");
  A.setUiEnabled(false); clock.t += 200; n = blipFires();
  A.uiTick(); A.uiSelect(); A.uiReject();
  assert.equal(blipFires() - n, 0, "MENU SOUNDS OFF");
  assert.equal(A.uiEnabled(), false);
  A.lap();
  assert.ok(blipFires() - n > 0, "race sfx are not menu sounds");
  assert.ok(started.filter((n) => n.kind === "osc").length <= 8,
    "pooled blip oscillators stay within the voice cap");
});

// ── uploads and PCM (2026-10-04) ───────────────────────────────────────────
// music-lib caps an upload at 25 MB of BYTES; decoded, that is up to ~1.26 GB
// of Float32 (64 kbps Opus, ~55 min). Desktop decoded every upload in full.
// A stub <audio>: `duration` is what loadedmetadata reports for any src.
function fakeAudio(duration) {
  const made = [];
  function Audio() {
    const el = { preload: "", currentTime: 0, duration: NaN, onloadedmetadata: null, onerror: null, onended: null, onplaying: null,
      _src: "", pause() {}, load() {}, removeAttribute() { el._src = ""; }, play() { return Promise.resolve(); } };
    Object.defineProperty(el, "src", { get: () => el._src, set(v) {
      el._src = v; el.duration = duration; el.currentTime = 0;
      Promise.resolve().then(() => { if (el.onloadedmetadata) el.onloadedmetadata(); });
    } });
    made.push(el);
    return el;
  }
  Audio.made = made;
  return Audio;
}
const UPLOAD = { id: "user:7", name: "dj mix", url: "blob:apex/7" };

test("retrying a failed upload before the next stream starts gives the playlist a fresh pass", () => {
  const { A, mediaEls } = boot({ Audio: fakeAudio(240), mediaSource: true });
  A.init();
  A.addTracks([UPLOAD, { id: "user:8", name: "next", url: "blob:apex/8" }]);
  A.setMusicSource("user");
  A.playTrackId(UPLOAD.id);
  const el = mediaEls[0];
  el.onerror();
  assert.equal(A.currentTrackId(), "user:8");
  A.prevTrack(); // retry the first upload before the second fires playing
  assert.equal(A.currentTrackId(), UPLOAD.id);
  el.onerror();
  assert.equal(A.currentTrackId(), "user:8", "two attempts at one song cannot exhaust two songs");
  el.onerror();
  assert.equal(A.currentTrackId(), null, "automatic failover still stops after one full pass");
});

test("a refused stream retries on the next visible gesture even with an already-running context", async () => {
  const BaseAudio = fakeAudio(240);
  let plays = 0;
  function Audio() {
    const el = new BaseAudio();
    el.play = () => ++plays === 1 ? Promise.reject(Object.assign(new Error("blocked"), { name: "NotAllowedError" })) : Promise.resolve();
    return el;
  }
  const h = boot({ Audio, mediaSource: true });
  h.A.init(); h.A.addTracks([UPLOAD]); h.A.playTrackId(UPLOAD.id); await flush();
  assert.equal(plays, 1); assert.equal(h.contexts[0].state, "running");
  const el = h.mediaEls[0]; el.currentTime = 17;
  h.listeners.pointerdown({ type: "pointerdown", pointerType: "mouse", isTrusted: false });
  assert.equal(plays, 1, "synthetic events do not consume the pending retry");
  h.document.hidden = true; h.listeners.touchend({ type: "touchend", isTrusted: true });
  assert.equal(plays, 1, "late hidden gestures do not resume playback");
  h.document.hidden = false; h.listeners.touchend({ type: "touchend", isTrusted: true }); await flush();
  assert.equal(plays, 2); assert.equal(el.src, UPLOAD.url, "retry keeps the selected media source");
  assert.equal(el.currentTime, 17, "retry does not rewind the song");
  assert.equal(h.A.currentTrackId(), UPLOAD.id);
  for (const type of ["pointerdown", "keydown", "touchend"]) h.listeners[type]({ type, pointerType: "mouse", key: "a", isTrusted: true });
  assert.equal(plays, 2, "healthy playback is not restarted by later controls");
});

test("stopping or replacing a blocked stream cancels its gesture retry, including late rejection", async () => {
  for (const action of ["stop", "disable", "replace", "backend"]) {
    const BaseAudio = fakeAudio(240);
    let plays = 0, reject;
    function Audio() { const el = new BaseAudio(); el.play = () => { plays++; return new Promise((_resolve, r) => { reject = r; }); }; return el; }
    const h = boot({ Audio, mediaSource: true });
    h.A.init(); h.A.addTracks([UPLOAD]); h.A.playTrackId(UPLOAD.id); await flush();
    if (action === "stop") h.A.stopMusic();
    else if (action === "disable") h.A.setMusicEnabled(false);
    else if (action === "replace") h.A.playTrackId("builtin:song3");
    else h.A.setMusicBackend({ setVolume() {}, start() {}, stop() {} });
    reject(Object.assign(new Error("blocked"), { name: "NotAllowedError" })); await flush();
    h.listeners.touchend({ type: "touchend", isTrusted: true }); await flush();
    assert.equal(plays, action === "replace" ? 3 : 1, action + " revoked the old request (a replacement builtin now streams: its own blocked play retries once; the old track's never does)");
  }
});

test("late init and gestures keep an existing hidden context suspended and defer rebuilds", async () => {
  let now = 10000;
  const h = boot({ clock: () => now });
  h.A.init(); await flush();
  h.document.hidden = true; h.listeners.visibilitychange(); await flush();
  assert.equal(h.contexts[0].state, "suspended");
  const before = h.resumes();
  for (let i = 0; i < 4; i++) { now += 1000; h.A.init(); h.listeners.pointerdown({ isTrusted: true }); }
  assert.equal(h.resumes(), before, "hidden continuation never wakes the existing context");
  assert.equal(h.contexts.length, 1, "hidden init is not a new unlock/rebuild attempt");
  h.document.hidden = false; h.listeners.visibilitychange();
  assert.ok(h.resumes() > before, "show still owns context recovery");
});

test("an upload streams through the media element on desktop, never through decodeAudioData", async () => {
  const Audio = fakeAudio(3300);
  const { A, fetched, decoded, mediaEls } = boot({ Audio, mediaSource: true });
  A.init(); await flush();
  A.addTracks([UPLOAD]);
  assert.equal(A.playTrackId(UPLOAD.id), true);
  await flush();
  assert.equal(mediaEls.length, 1, "the upload plays through createMediaElementSource");
  assert.equal(mediaEls[0].src, UPLOAD.url);
  assert.ok(!fetched.includes(UPLOAD.url) && !decoded.includes(UPLOAD.url), "and its bytes are never fetched for a full decode");
  assert.equal(A.currentTrackId(), UPLOAD.id);
});

test("a streamed track keeps its position when a stalled AudioContext is rebuilt", async () => {
  let clock = 1000;
  const Audio = fakeAudio(200);
  const { A, contexts } = boot({ Audio, mediaSource: true, clock: () => clock });
  A.init(); await flush();
  A.addTracks([UPLOAD]);
  A.playTrackId(UPLOAD.id); await flush();
  assert.equal(Audio.made.length, 1);
  Audio.made[0].currentTime = 42;

  contexts[0].state = "interrupted";
  A.init(); await flush();
  clock += 1000;
  A.init(); await flush();

  assert.equal(contexts.length, 2, "a later gesture replaces the stalled context");
  assert.equal(Audio.made.length, 2, "the new context owns a new media element");
  assert.equal(A.currentTrackId(), UPLOAD.id);
  assert.equal(Audio.made[1].currentTime, 42, "recovery seeks to the stream's saved offset");

  A.stopMusic(); A.startMusic(); await flush();
  assert.equal(Audio.made[1].currentTime, 0, "an explicit stop still starts from the top");
});

test("a second hide before the reloaded stream has metadata keeps the saved position (#14485)", async () => {
  // Media-element timing: a src change drops to readyState 0 at 0:00, and metadata arrives only when the test says so.
  const els = [];
  function Audio() {
    let src = "";
    const el = { preload: "", paused: true, ended: false, duration: NaN, currentTime: 0, readyState: 0,
      play() { el.paused = false; return Promise.resolve(); }, pause() { el.paused = true; }, load() {},
      removeAttribute() { el.src = ""; },
      get src() { return src; }, set src(v) { src = v; el.readyState = 0; el.duration = NaN; el.currentTime = 0; },
      metadata() { el.readyState = 1; el.duration = 240; if (el.onloadedmetadata) el.onloadedmetadata(); } };
    els.push(el);
    return el;
  }
  const h = boot({ Audio, mediaSource: true });
  const setHidden = async (on) => { h.document.hidden = on; h.listeners.visibilitychange(); await flush(); };
  h.A.init(); h.A.addTracks([UPLOAD]); h.A.playTrackId(UPLOAD.id); await flush();
  const el = els[0];
  el.metadata(); el.currentTime = 120;
  await setHidden(true); await setHidden(false);
  assert.equal(el.src, UPLOAD.url, "the return reloads the track");
  assert.equal(el.readyState, 0, "and its metadata has not arrived");
  await setHidden(true); await setHidden(false);
  el.metadata();
  assert.equal(el.currentTime, 120, "the second return resumes where the song was");
});

test("the shipped tracks decode on desktop only when apex26.musicStream is 0, next to a streamed upload", async () => {
  const { A, decoded, sandbox } = boot({ Audio: fakeAudio(200), mediaSource: true });
  sandbox.localStorage = { getItem: (k) => (k === "apex26.musicStream" ? "0" : null) };
  sandbox.GameStore = { store: { raw: (k) => sandbox.localStorage.getItem("apex26." + k) } };
  A.init(); await flush();
  A.addTracks([UPLOAD]);
  A.playTrackId("builtin:song3"); await flush();
  assert.ok(decoded.some((u) => /song3/.test(u)), "the A/B switch still pins the decode path");
});

test("without streaming, an upload longer than the cap is refused before it decodes", async () => {
  // A media element exists but cannot be routed into the context, so the
  // decode path is the fallback; the file's own metadata says 55 minutes.
  const { A, fetched, decoded } = boot({ Audio: fakeAudio(3300) });
  A.init(); await flush();
  A.addTracks([UPLOAD]);
  A.setMusicSource("user");
  A.playTrackId(UPLOAD.id); await flush();
  assert.ok(fetched.includes(UPLOAD.url), "precondition: the decode path fetched it");
  assert.ok(!decoded.includes(UPLOAD.url), "a 55-minute upload must not reach decodeAudioData");
  assert.equal(A.currentTrackId(), null, "the only eligible track failed: the list stops instead of looping on it");
});

test("without streaming, a song-length upload still decodes and plays", async () => {
  const { A, decoded } = boot({ Audio: fakeAudio(240) });
  A.init(); await flush();
  A.addTracks([UPLOAD]);
  A.playTrackId(UPLOAD.id); await flush();
  assert.ok(decoded.includes(UPLOAD.url), "four minutes is within the cap");
  assert.equal(A.currentTrackId(), UPLOAD.id);
});

test("with no media element at all, the cap falls back to the file size", async () => {
  // 20 MB at the 128 kbps estimate is ~22 min: refused. 2 MB (~2 min): decoded.
  let r = boot({ bytes: 20 * 1024 * 1024 });
  r.A.init(); await flush();
  r.A.addTracks([UPLOAD]); r.A.playTrackId(UPLOAD.id); await flush();
  assert.ok(!r.decoded.includes(UPLOAD.url), "a 20 MB upload is too long to decode by its size");
  r = boot({ bytes: 2 * 1024 * 1024 });
  r.A.init(); await flush();
  r.A.addTracks([UPLOAD]); r.A.playTrackId(UPLOAD.id); await flush();
  assert.ok(r.decoded.includes(UPLOAD.url), "a 2 MB upload decodes");
});

// SOUND OFF -> ON mid-race restarts the rain from the LIVE weather. panel.js
// keyed it off G.raceWeather (the grid's weather), so a dry race the weather arc
// turned wet came back with no rain after a SOUND toggle, and a wet race that
// dried out came back raining. Every other startRain caller asks isRaining().
const DEVICE_REBUILD_DEBOUNCE_MS = 280;

test("devicechange debounces to one context rebuild and restores the camera mix", async () => {
  let now = 5000;
  class ClockDate extends Date { static now() { return now; } }
  const { A, contexts, fireDeviceChange } = boot({ Date: ClockDate, userActivation: { isActive: true, hasBeenActive: true } });
  A.init(); await flush();
  A.setCameraMix("helmet");
  assert.equal(A.cameraMix().kind, "onboard");
  A.setTune({ reverb: 0.42 });
  const gen0 = A.ctxGen();
  for (let i = 0; i < 5; i++) fireDeviceChange();
  now += DEVICE_REBUILD_DEBOUNCE_MS + 50;
  await new Promise((r) => setTimeout(r, DEVICE_REBUILD_DEBOUNCE_MS + 40));
  await flush();
  assert.equal(contexts.length, 2, "one rebuild after a burst of devicechange events");
  assert.equal(A.ctxGen(), gen0 + 1);
  assert.equal(A.cameraMix().kind, "onboard", "camera mix re-applied on the new context");
  assert.equal(A.tune().reverb, 0.42, "tune / cue trims re-applied on the new context");
});

test("devicechange without sticky user activation defers rebuild until the next gesture", async () => {
  let now = 8000;
  class ClockDate extends Date { static now() { return now; } }
  const { A, contexts, fireDeviceChange } = boot({
    Date: ClockDate,
    userActivation: { isActive: false, hasBeenActive: false },
  });
  A.init(); await flush();
  const gen0 = A.ctxGen();
  fireDeviceChange();
  now += DEVICE_REBUILD_DEBOUNCE_MS + 50;
  await new Promise((r) => setTimeout(r, DEVICE_REBUILD_DEBOUNCE_MS + 40));
  await flush();
  assert.equal(contexts.length, 1, "no rebuild without user activation");
  assert.equal(A.ctxGen(), gen0);
  A.init(); await flush();
  assert.equal(contexts.length, 2, "gesture performs the deferred rebuild");
});

test("init does not throw when navigator.mediaDevices is absent", async () => {
  const { A } = boot({ mediaDevices: false });
  assert.doesNotThrow(() => A.init());
  await flush();
});

// ── suspend -> resume through the game VM (#13998 m3) ─────────────────────────
// These drive game.js setPaused, js/audio/panel.js setSound and engine.js's
// visibility handler over the recording AudioContext of fake-audio-vm.cjs, so a
// broken resume path fails here, not only a source regex.
async function bootWetRace() {
  let fake = null;
  const g = await createGame({ carMeshes: false, storage: { sound: true, music: true }, onSandbox: (sb) => { fake = installFakeAudio(sb); } });
  const sb = g.sandbox;
  sb.dispatchEvent({ type: "pointerdown", pointerType: "mouse" });
  await settle(() => !sb.GameAudio._stub && !sb.AudioPanel._stub, 4000);
  for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r));
  sb.GameAudio.init();
  await g.race("monza", "day", "rain", { laps: 1 });
  g.step(20);
  g.G.soundOn = true;
  const calls = [];
  for (const n of ["startEngine", "stopEngine", "startRain", "stopRain", "startMusic", "stopMusic"]) {
    const orig = sb.GameAudio[n].bind(sb.GameAudio);
    sb.GameAudio[n] = (...a) => { calls.push(n); return orig(...a); };
  }
  const ctx = () => sb.GameAudio.context();
  // A context that has played a while: the SOUND button then mutes instead of unlocking.
  ctx().currentTime = 5;
  const turn = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r)); };
  return { g, sb, fake, calls, ctx, turn, take: () => calls.splice(0) };
}

test("pause stops engine and rain; RESUME restarts engine, music and rain on a running context (#13998)", async () => {
  const h = await bootWetRace();
  try {
    assert.ok(h.g.G.viewRainfall() > 0.01, "precondition: a wet race");
    assert.equal(h.ctx().state, "running");
    h.take();
    h.g.G.cmd.pause(true, "test"); await h.turn();
    assert.deepEqual(h.take(), ["stopEngine", "stopRain"], "rain rides the SFX bus and must not hiss over a frozen race");
    assert.equal(h.sb.GameAudio.debug().engineOn, false);
    h.g.G.cmd.pause(false, "test"); await h.turn();
    assert.deepEqual(h.take().sort(), ["startEngine", "startMusic", "startRain"]);
    assert.equal(h.sb.GameAudio.debug().engineOn, true, "the engine graph is live again");
    assert.equal(h.ctx().state, "running");
    assert.equal(h.fake.made.length, 1, "a resume never rebuilds the context");
  } finally { h.g.close(); }
});

test("SOUND OFF suspends the context; SOUND ON under the pause card resumes it and RESUME starts the race audio (#13998)", async () => {
  const h = await bootWetRace();
  try {
    const btn = h.sb.document.getElementById("soundbtn");
    h.g.G.cmd.pause(true, "test"); await h.turn(); h.take();
    btn.onclick(); h.g.flushTimers(); await h.turn();
    assert.equal(h.g.G.soundOn, false);
    assert.equal(h.ctx().state, "suspended", "SOUND OFF suspends the render thread after the glide");
    h.take();
    const resumes = h.ctx().resumeCalls;
    btn.onclick(); await h.turn();
    assert.equal(h.g.G.soundOn, true);
    assert.ok(h.ctx().resumeCalls > resumes, "SOUND ON resumes the context inside the press");
    assert.equal(h.ctx().state, "running");
    assert.deepEqual(h.take().filter((c) => c.startsWith("start")), [],
      "engine, music and rain stay deferred under the pause card");
    h.g.G.cmd.pause(false, "test"); await h.turn();
    assert.deepEqual(h.take().sort(), ["startEngine", "startMusic", "startRain"], "RESUME brings back what SOUND ON deferred");
    assert.equal(h.fake.made.length, 1);
  } finally { h.g.close(); }
});

test("SOUND ON mid-race restarts rain from the live weather, not the grid's raceWeather (#13998)", async () => {
  const h = await bootWetRace();
  try {
    const btn = h.sb.document.getElementById("soundbtn");
    btn.onclick(); h.g.flushTimers(); await h.turn();
    assert.equal(h.ctx().state, "suspended");
    h.take();
    btn.onclick(); await h.turn();
    assert.equal(h.ctx().state, "running");
    assert.deepEqual(h.take().sort(), ["startEngine", "startMusic", "startRain"], "a wet race gets rain back");
    // The cloud clears: the grid's weather still says rain, the live arc does not.
    btn.onclick(); h.g.flushTimers(); await h.turn(); h.take();
    h.g.G.viewRainfall = () => 0;
    btn.onclick(); await h.turn();
    assert.deepEqual(h.take().sort(), ["startEngine", "startMusic"], "no rain once the live weather is dry");
  } finally { h.g.close(); }
});

test("a hidden tab suspends the context; back visible resumes it, and RESUME restarts engine and rain (#13998)", async () => {
  const h = await bootWetRace();
  try {
    const doc = h.sb.document;
    let hidden = false;
    Object.defineProperty(doc, "hidden", { configurable: true, get: () => hidden });
    Object.defineProperty(doc, "visibilityState", { configurable: true, get: () => (hidden ? "hidden" : "visible") });
    h.take();
    hidden = true; doc.dispatchEvent({ type: "visibilitychange" }); await h.turn();
    assert.equal(h.ctx().state, "suspended", "hidden: the render thread stops");
    assert.equal(h.g.G.paused, true, "a hidden tab pauses the race");
    assert.equal(h.sb.GameAudio.debug().engineOn, false);
    h.take();
    const resumes = h.ctx().resumeCalls;
    hidden = false; doc.dispatchEvent({ type: "visibilitychange" }); await h.turn();
    assert.ok(h.ctx().resumeCalls > resumes, "visible again: resume() is asked for");
    assert.equal(h.ctx().state, "running");
    assert.equal(h.sb.GameAudio.debug().engineOn, false, "the engine waits for RESUME under the pause card");
    assert.ok(!h.take().includes("startRain"), "and so does the rain");
    h.g.G.cmd.pause(false, "test"); await h.turn();
    assert.equal(h.sb.GameAudio.debug().engineOn, true, "RESUME brings the engine back on the resumed context");
    assert.ok(h.take().includes("startRain"));
    assert.equal(h.fake.made.length, 1, "a tab switch never rebuilds the context");
  } finally { h.g.close(); }
});

test("a friend race stays unpaused in a hidden tab, silent until it is back (#14809)", async () => {
  const h = await bootWetRace();
  const active = h.g.G.netPlay.active;
  try {
    const doc = h.sb.document;
    const show = async (on) => { doc.hidden = !on; doc.visibilityState = on ? "visible" : "hidden"; doc.dispatchEvent({ type: "visibilitychange" }); await h.turn(); };
    h.g.G.netPlay.active = () => true;
    await show(false);
    assert.equal(h.g.G.paused, false, "the friend races on: no pause");
    assert.equal(h.ctx().state, "suspended", "hidden: the render thread stops");
    assert.equal(h.sb.GameAudio.debug().engineOn, false, "hidden: the engine is off");
    await show(true);
    assert.equal(h.ctx().state, "running");
    assert.equal(h.sb.GameAudio.debug().engineOn, true, "back: the engine returns with no RESUME press");
  } finally { h.g.G.netPlay.active = active; h.g.close(); }
});

// ── round-2 audio fixes (F2, F3, F8-adjacent plumbing, F10, F13, F14) ──────────
const sticky = { isActive: true, hasBeenActive: true };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test("music duck is held per source: a WATCH clip, the engineer and the replay fallback do not release each other", async () => {
  const { A, contexts } = boot();
  const gains = [], mk = (c) => { const f = c.createGain; c.createGain = () => { const n = f(); gains.push(n); return n; }; };
  mk(contexts[0] || (A.init(), contexts[0]));
  A.startMusic(); await flush();
  const music = gains.find((g) => Math.abs(g.gain.value - 0.5 * 0.52) < 1e-9);
  assert.ok(music, "precondition: the music gain exists at its default level");
  let target = null;
  music.gain.setTargetAtTime = (v) => { target = v; };
  const full = 0.5 * 0.52, ducked = full * 0.35;
  A.setRadioDuck(true, "watch:1");
  assert.ok(Math.abs(target - ducked) < 1e-9, "a clip ducks the music");
  A.setRadioDuck(true, "watch:2");
  A.setRadioDuck(false, "watch:1");
  assert.ok(Math.abs(target - ducked) < 1e-9, "the first clip ending leaves the second's duck");
  A.setRadioDuck(true);                                   // the engineer: default source, signature unchanged
  A.setRadioDuck(false, "watch:2");
  assert.ok(Math.abs(target - ducked) < 1e-9, "the engineer's hold survives the second clip");
  A.setRadioDuck(false);
  assert.ok(Math.abs(target - full) < 1e-9, "the last holder lifts it");
});

test("a hide during the mute glide keeps the context asleep across foreground and input", () => {
  const timers = [];
  const { A, contexts, document, listeners, resumes } = boot({
    setTimeout(fn, ms) { timers.push({ fn, ms }); return timers.length; },
    clearTimeout() {},
  });
  A.init();
  A.setEnabled(false);
  document.hidden = true; listeners.visibilitychange();
  assert.equal(contexts[0].state, "suspended");
  timers.find(t => t.ms === 150).fn();
  document.hidden = false; listeners.visibilitychange();
  contexts[0].onstatechange();  // a late suspension event may arrive after returning
  listeners.touchend({ type: "touchend", isTrusted: true });
  assert.equal(resumes(), 0);
  A.setEnabled(true);
  assert.equal(resumes(), 1);
});

test("a quick hide -> show does not rebuild a healthy context (late 'suspended' statechange)", async () => {
  for (const announce of [true, false]) {
    const { A, contexts, document, listeners } = boot({ userActivation: sticky });
    A.init(); await flush();
    const ctx = contexts[0];
    ctx.resume = () => new Promise((r) => setTimeout(() => { ctx.state = "running"; if (announce) ctx.onstatechange(); r(); }, 30));
    document.hidden = true; listeners.visibilitychange();
    assert.equal(ctx.state, "suspended");
    document.hidden = false; listeners.visibilitychange();
    ctx.onstatechange();                  // the "suspended" event, delivered after the page is visible again
    await wait(400);
    assert.equal(ctx.state, "running", "precondition: the context came back by itself");
    assert.equal(contexts.length, 1, "no spurious rebuild (statechange " + (announce ? "announced" : "silent") + ")");
  }
});

test("device-driven context rebuilds are capped (three per 30 s)", async () => {
  const { A, contexts, fireDeviceChange } = boot({ userActivation: sticky });
  A.init(); await flush();
  for (let i = 0; i < 6; i++) { fireDeviceChange(); await wait(DEVICE_REBUILD_DEBOUNCE_MS + 40); }
  await flush();
  assert.equal(contexts.length, 1 + 3, "three rebuilds in the window, then the cap holds");
});

// #3561: the capped request must stay pending, not be dropped — a context
// still running on a dead output never fails a resume, so nothing re-asks.
test("a rate-capped device rebuild stays pending and a gesture after the window serves it", async () => {
  let now = 1000;
  const { A, contexts, fireDeviceChange } = boot({ userActivation: sticky, clock: () => now });
  A.init(); await flush();
  for (let i = 0; i < 4; i++) { fireDeviceChange(); await wait(DEVICE_REBUILD_DEBOUNCE_MS + 40); now += 1000; }
  await flush();
  assert.equal(contexts.length, 1 + 3, "precondition: the fourth swap hit the cap");
  A.init(); await flush();
  assert.equal(contexts.length, 1 + 3, "a gesture inside the window still respects the cap");
  now += 30000;
  A.init(); await flush();
  assert.equal(contexts.length, 1 + 4, "the capped swap is rebuilt for once the window has passed");
  A.init(); await flush();
  assert.equal(contexts.length, 1 + 4, "served once, then forgotten");
});

test("a rebuild forgets the old clock: revFlare and the limiter hold clock restart", async () => {
  const { A, contexts, fireDeviceChange } = boot({ userActivation: sticky });
  A.init(); await flush(); A.startEngine();
  contexts[0].currentTime = 100;
  A.setEngine(0.99, 0, false, 0.95, 8, {});
  A.shift(false);
  assert.equal(A.probe.limiterHeld(), 0, "precondition: the top-gear cut began on the old clock");
  assert.ok(A.carSfx().revFlare > 0, "precondition: the downshift flare is live");
  fireDeviceChange(); await wait(DEVICE_REBUILD_DEBOUNCE_MS + 60); await flush();
  assert.equal(contexts.length, 2, "precondition: rebuilt");
  assert.equal(A.probe.limiterHeld(), null, "limSince is not a timestamp of the closed context");
  assert.equal(A.carSfx().revFlare, 0);
});

// #11285: a failed-resume rebuild inside the devicechange debounce window must
// disarm the queued device rebuild, or the timer tears the fresh context down.
test("a failed-resume rebuild disarms a queued device rebuild: exactly one new context", async () => {
  let now = 1000;
  const devTimers = new Map(); let nextDev = 0;
  const { A, contexts, fireDeviceChange } = boot({
    state: "suspended", userActivation: sticky, clock: () => now,
    setTimeout: (fn, ms) => {
      if (ms === DEVICE_REBUILD_DEBOUNCE_MS) { const id = "dev" + (++nextDev); devTimers.set(id, fn); return id; }
      return typeof fn === "function" ? setTimeout(fn, ms || 0) : 0;
    },
    clearTimeout: (id) => { if (devTimers.has(id)) devTimers.delete(id); else if (id) clearTimeout(id); },
  });
  A.init(); await flush();
  A.init(); await flush();   // gesture: resume fails (stays suspended), lastFailedResume armed
  assert.equal(contexts.length, 1);
  fireDeviceChange();
  assert.equal(devTimers.size, 1, "precondition: the device rebuild is armed");
  now += 1000;
  A.init(); await flush();   // gesture past 700 ms: the failed-resume rebuild
  assert.equal(contexts.length, 2, "precondition: the failed-resume path rebuilt");
  for (const fn of [...devTimers.values()]) fn();
  await flush();
  A.init(); await flush();   // a later gesture
  assert.equal(contexts.length, 2, "exactly one new context: the queued device rebuild was served by the rebuild");
});

test("a capped device request is served by a failed-resume rebuild, not rebuilt again later", async () => {
  let now = 1000;
  const { A, contexts, fireDeviceChange } = boot({ state: "suspended", userActivation: sticky, clock: () => now });
  A.init(); await flush();
  for (let i = 0; i < 4; i++) { fireDeviceChange(); await wait(DEVICE_REBUILD_DEBOUNCE_MS + 40); now += 1000; }
  await flush();
  assert.equal(contexts.length, 1 + 3, "precondition: the fourth swap hit the cap and stays pending");
  A.init(); await flush();   // gesture: capped again, resume fails, lastFailedResume armed
  now += 1000;
  A.init(); await flush();   // gesture past 700 ms: the failed-resume rebuild
  assert.equal(contexts.length, 1 + 4, "precondition: the failed-resume path rebuilt");
  now += 30000;
  A.init(); await flush();   // past the cap window
  assert.equal(contexts.length, 1 + 4, "the fresh context served the pending request: no second rebuild");
});

test("a devicechange while hidden is remembered and served when the tab returns", async () => {
  const { A, contexts, document, listeners, fireDeviceChange } = boot({ userActivation: sticky });
  A.init(); await flush();
  document.hidden = true;
  fireDeviceChange(); await wait(DEVICE_REBUILD_DEBOUNCE_MS + 60);
  assert.equal(contexts.length, 1, "nothing rebuilds under a hidden tab");
  document.hidden = false; listeners.visibilitychange(); await flush();
  assert.equal(contexts.length, 2, "the headset swap made while backgrounded is rebuilt for on return");
  // Without sticky activation the request waits for the first gesture instead.
  const b = boot({ userActivation: { isActive: false, hasBeenActive: false } });
  b.A.init(); await flush();
  b.document.hidden = true; b.fireDeviceChange(); await wait(DEVICE_REBUILD_DEBOUNCE_MS + 60);
  b.document.hidden = false; b.listeners.visibilitychange(); await flush();
  assert.equal(b.contexts.length, 1, "no activation: still deferred");
  b.A.init(); await flush();
  assert.equal(b.contexts.length, 2, "the next gesture performs it");
});

test("the sample upgrade lets the synth fade play out instead of cutting it", async () => {
  const { A, nodes, contexts } = boot();
  A.setMusicEnabled(false);
  A.init(); A.startEngine();                             // samples still decoding: the synth voice
  assert.equal(A.debug().usingSamples, false, "precondition: synth first");
  const owner = A.enginePlaybackGeneration();
  await flush();
  const before = new Set(nodes);
  A.setEngine(0.6, 0, false, 0.6, 4, {});
  assert.equal(A.debug().usingSamples, true, "precondition: upgraded to the samples");
  assert.equal(A.enginePlaybackGeneration(), owner, "synth-to-sample swap retains playback ownership");
  const cut = [...before].filter((n) => n.disc && n.kind !== "dest");
  assert.deepEqual(cut.map((n) => n.kind), [], "the fading synth chain is still connected right after the swap");
  await wait(520);
  assert.ok([...before].some((n) => n.disc), "and its own timer buries the chain once the fade is done");
  assert.equal(contexts.length, 1);
});

// Actual engine/soundtrack with only the audition's six-second clock controlled.
function auditionOn(h) {
  const timers = new Map(); let id = 0;
  const ctx = vm.createContext({
    setTimeout(fn, ms) { timers.set(++id, { fn, ms }); return id; },
    clearTimeout(key) { timers.delete(key); },
  });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/audio/race-mix-audition.js"), "utf8"), ctx, { filename: absSrc("js/audio/race-mix-audition.js") });
  const audition = vm.runInContext("RaceMixAudition", ctx);
  const start = () => audition.start({ audio: h.A, soundOn: () => true,
    store: { get: (key, fallback) => key === "radioVoice" ? false : key === "music" ? true : fallback } });
  const deadline = () => [...timers.values()].find((t) => t.ms === 6000).fn();
  return { audition, timers, start, deadline };
}

test("audition cleanup cancels hidden resume intent in either listener order", async () => {
  for (const engineFirst of [true, false]) {
    const h = boot(), { A } = h; A.init();
    const mix = auditionOn(h); assert.equal(mix.start(), true); await flush();
    const engine = A.enginePlaybackGeneration(), music = A.musicPlaybackGeneration();
    h.document.hidden = true;
    if (engineFirst) {
      h.listeners.visibilitychange();
      assert.equal(A.enginePlaybackGeneration(), engine, "internal suspend preserves engine owner");
      assert.equal(A.musicPlaybackGeneration(), music, "internal suspend preserves music owner");
      mix.audition.stop();
    } else { mix.audition.stop(); h.listeners.visibilitychange(); }
    h.document.hidden = false; h.listeners.visibilitychange(); await flush();
    assert.equal(A.debug().engineOn, false, "returning cannot resurrect the cancelled sample");
    assert.equal(A.currentTrackId(), null);
    assert.equal(mix.audition.active(), false); assert.equal(mix.timers.size, 0);
  }
});

test("an uncancelled audition keeps its owner across hide/show and still stops", async () => {
  const h = boot(), { A } = h; A.init();
  const mix = auditionOn(h); assert.equal(mix.start(), true); await flush();
  const engine = A.enginePlaybackGeneration(), music = A.musicPlaybackGeneration();
  h.document.hidden = true; h.listeners.visibilitychange();
  h.document.hidden = false; h.listeners.visibilitychange(); await flush();
  assert.equal(A.debug().engineOn, true); assert.ok(A.currentTrackId());
  assert.equal(A.enginePlaybackGeneration(), engine); assert.equal(A.musicPlaybackGeneration(), music);
  mix.deadline(); assert.equal(A.debug().engineOn, false); assert.equal(A.currentTrackId(), null);
  assert.equal(mix.timers.size, 0);
});

test("rebuilding an audition graph preserves its owner for Stop and deadline", async () => {
  for (const finish of ["stop", "deadline"]) {
    const h = boot({ userActivation: sticky }), { A } = h; A.init();
    const mix = auditionOn(h); assert.equal(mix.start(), true); await flush();
    const engine = A.enginePlaybackGeneration(), music = A.musicPlaybackGeneration();
    h.fireDeviceChange(); await wait(DEVICE_REBUILD_DEBOUNCE_MS + 60); await flush();
    assert.equal(h.contexts.length, 2); assert.equal(A.debug().engineOn, true);
    assert.equal(A.enginePlaybackGeneration(), engine); assert.equal(A.musicPlaybackGeneration(), music);
    if (finish === "stop") mix.audition.stop(); else mix.deadline();
    assert.equal(A.debug().engineOn, false); assert.equal(A.currentTrackId(), null); assert.equal(mix.timers.size, 0);
  }
});

test("later race and same-track manual playback survive audition cleanup after rebuild", async () => {
  const h = boot({ userActivation: sticky }), { A } = h; A.init();
  const mix = auditionOn(h); assert.equal(mix.start(), true); await flush();
  h.fireDeviceChange(); await wait(DEVICE_REBUILD_DEBOUNCE_MS + 60); await flush();
  const track = A.currentTrackId(); assert.ok(track);
  A.startEngine(); A.playTrackId(track); await flush();
  mix.audition.stop();
  assert.equal(A.debug().engineOn, true, "explicit race start transfers ownership even on the existing graph");
  assert.equal(A.currentTrackId(), track, "same-ID manual selection is a new owner");
  assert.equal(mix.timers.size, 0); A.stopEngine(); A.stopMusic();
});

// Exercise the soundtrack factory with a transport that deliberately ignores
// abort: logical ownership must protect a replacement as well as native fetch.
function pendingSoundtrack({ abort = true } = {}) {
  const requests = [], decodes = [], started = [];
  const context = { state: "running", currentTime: 0,
    createGain: () => ({ gain: { value: 0, setTargetAtTime() {} }, connect() {} }),
    decodeAudioData(bytes, resolve) { decodes.push(bytes); resolve({ duration: 4 }); },
    createBufferSource: () => ({ connect() {}, disconnect() {}, stop() {}, start() { started.push(this); } }) };
  const sandbox = vm.createContext({ document: { hidden: false }, Log: { warn() {} },
    ...(abort ? { AbortController } : {}),
    fetch: (url, options) => new Promise((resolve) => { requests.push({ url, signal: options && options.signal, resolve }); }) });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/audio/soundtrack.js"), "utf8"), sandbox, { filename: absSrc("js/audio/soundtrack.js") });
  const music = sandbox.GameAudioSoundtrack.create({ context: () => context, master: () => ({}), enabled: () => true,
    engineRunning: () => false, sfxOk: () => true, now: () => 0, clamp01: (v) => Math.max(0, Math.min(1, v)) });
  const deliver = (request, bytes) => request.resolve({ ok: true, arrayBuffer: () => Promise.resolve(bytes) });
  return { music, requests, decodes, started, deliver };
}

for (const abort of [true, false]) test(`STOP retries a stalled soundtrack and rejects its late response (AbortController ${abort})`, async () => {
  const { music, requests, decodes, started, deliver } = pendingSoundtrack({ abort });
  music.startMusic(0);
  assert.equal(requests.length, 1);
  music.stopMusic();
  if (abort) assert.equal(requests[0].signal.aborted, true, "STOP aborts the actual fetch signal");
  music.startMusic(0);
  assert.equal(requests.length, 2, "START owns a new request instead of reusing the stalled one");
  deliver(requests[0], "stale bytes"); await flush();
  assert.deepEqual(decodes, [], "an uncooperative response cannot allocate stale PCM");
  deliver(requests[1], "replacement bytes"); await flush();
  assert.deepEqual(decodes, ["replacement bytes"]);
  assert.equal(started.length, 1);
  music.stopMusic();
});

test("resetContext aborts a pending soundtrack and its late cleanup cannot erase a replacement", async () => {
  const { music, requests, decodes, started, deliver } = pendingSoundtrack();
  music.startMusic(0); music.resetContext();
  assert.equal(requests[0].signal.aborted, true);
  music.startMusic(0);
  deliver(requests[0], "old context bytes"); await flush();
  assert.deepEqual(decodes, []);
  music.stopMusic();
  assert.equal(requests[1].signal.aborted, true, "the old settlement kept the new controller registered");
  music.startMusic(0);
  deliver(requests[2], "current bytes"); await flush();
  assert.deepEqual(decodes, ["current bytes"]);
  assert.equal(started.length, 1);
  music.stopMusic();
});

test("AudioContext constructor throw leaves GameAudio without a context (no overlay throw)", () => {
  const warns = [];
  const sb = { Math, console, Object, Array, Number, String, JSON, Map, Set, WeakMap, Promise, Date, Error, parseFloat, parseInt, isFinite, Float32Array,
    Log: { info() {}, warn(...a) { warns.push(a.join(" ")); }, debug() {}, error() {} },
    document: { addEventListener() {}, hidden: false }, addEventListener() {}, removeEventListener() {},
    setTimeout: (fn) => { if (typeof fn === "function") fn(); return 0; }, clearTimeout() {},
    navigator: {},
    AudioContext: function () { throw new Error("The number of hardware contexts allowed is exhausted"); },
  };
  sb.window = sb;
  const v = vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/core/mat4.js"), "utf8").replace(/^const\b/gm, "var"), v, { filename: absSrc("js/core/mat4.js") });
  vm.runInContext(SRC, v);
  const A = vm.runInContext("GameAudio", v);
  assert.doesNotThrow(() => A.init());
  assert.equal(A.context(), null);
  assert.ok(warns.some((w) => /AudioContext unavailable/.test(w)), "warn names the refusal");
});

// #13135: a rebuild whose constructor throws once kept only the engine's intent, so the
// next good init() brought the engine back with no music and no rain bed.
async function failedRebuild({ music = true, rain = true } = {}, between = () => {}) {
  let now = 10000;
  class ClockDate extends Date { static now() { return now; } }
  const h = boot({ Date: ClockDate });
  const { A, contexts, sandbox } = h;
  A.init(); A.startEngine();
  if (music) A.startMusic(); else A.stopMusic();
  if (rain) A.startRain(0.1);
  await flush();
  assert.equal(A.currentTrackId(), music ? "builtin:menu" : null);
  const Good = sandbox.AudioContext;
  sandbox.AudioContext = function () { sandbox.AudioContext = Good; throw new Error("device busy"); };
  contexts[0].state = "interrupted";
  A.init();                 // first gesture attempts resume
  now += 1000;
  A.init();                 // a later one rebuilds, and the constructor throws
  assert.equal(A.context(), null, "the rebuild failed");
  assert.equal(A.currentTrackId(), null);
  between(A);
  const mark = h.started.length;
  A.init(); await flush();  // the next gesture gets a good context
  assert.equal(contexts.length, 2);
  const fresh = h.started.slice(mark).filter((n) => n.kind === "src" && n.buffer);
  return { A, track: A.currentTrackId(), musicSources: fresh.filter((n) => !n.loop).length,
    rainBeds: fresh.filter((n) => n.loop && contexts[1].buffers.includes(n.buffer) && n.buffer.duration === 4).length };
}

test("#13135: music and rain return on the init after a failed rebuild, once", async () => {
  const { A, track, musicSources, rainBeds } = await failedRebuild();
  assert.equal(A.debug().engineOn, true);
  assert.deepEqual([track, musicSources, rainBeds], ["builtin:menu", 1, 1]);
  A.stopMusic(); A.init(); await flush();
  assert.equal(A.currentTrackId(), null, "a later init does not replay the saved state");
});

test("#13135: a stop between the failed rebuild and the recovery wins", async () => {
  const noMusic = await failedRebuild({}, (A) => A.stopMusic());
  assert.deepEqual([noMusic.track, noMusic.musicSources, noMusic.rainBeds], [null, 0, 1]);
  const noRain = await failedRebuild({}, (A) => A.stopRain());
  assert.deepEqual([noRain.track, noRain.musicSources, noRain.rainBeds], ["builtin:menu", 1, 0]);
  const noEngine = await failedRebuild({}, (A) => A.stopEngine());
  assert.equal(noEngine.A.debug().engineOn, false);
  const owned = await failedRebuild({}, (A) => assert.equal(A.stopMusicIfGeneration(A.musicPlaybackGeneration()), true));
  assert.equal(owned.track, null, "the generation-checked stop is a stop too");
  // The latest request wins: a start in between, alone or after a stop, plays on recovery.
  assert.equal((await failedRebuild({}, (A) => A.startMusic())).track, "builtin:menu");
  assert.equal((await failedRebuild({}, (A) => { A.stopMusic(); A.startMusic(); })).track, "builtin:menu");
});

test("#13135: a failed rebuild starts neither music nor rain that was not playing", async () => {
  const { A, track, musicSources, rainBeds } = await failedRebuild({ music: false, rain: false });
  assert.equal(A.debug().engineOn, true);
  assert.deepEqual([track, musicSources, rainBeds], [null, 0, 0]);
});

// ── audit W19 (2026-11-09): interruption, activation and frozen-clock one-shots ──

// Row 1: "interrupted" while VISIBLE is iOS holding the session (a call, Siri,
// an alarm) and it ends with a statechange back to "running". A close-and-
// recreate armed on a 280 ms timer from that statechange dropped the decoded
// engine/music/voice state for a context about to come back by itself.
test("a visible interruption never schedules a rebuild; the context resumes in place", async () => {
  for (const st of ["interrupted", "suspended"]) {
    const { A, contexts } = boot({ userActivation: sticky });
    A.init(); await flush();
    const ctx = contexts[0];
    ctx.state = st; ctx.onstatechange();
    await wait(DEVICE_REBUILD_DEBOUNCE_MS + 80); await flush();
    assert.equal(contexts.length, 1, st + ": no timer rebuild while the interruption lasts");
    ctx.state = "running"; ctx.onstatechange();
    await wait(DEVICE_REBUILD_DEBOUNCE_MS + 80); await flush();
    assert.equal(contexts.length, 1, st + ": the interruption ended and the same context carries on");
    assert.equal(ctx.state, "running");
  }
});

// Row 2: a finger's pointerdown is not activation-triggering (HTML
// #activation-triggering-input-event); WebKit will not resume inside it. Counting
// it armed the failed-resume path, so a touch held over 700 ms made its own
// touchend rebuild a context it could simply have resumed.
test("a touch pointerdown never arms the failed-resume rebuild; a failed real resume still does", async () => {
  let now = 10000;
  const h = boot({ clock: () => now });
  h.A.init(); await flush();
  const ctx = h.contexts[0];
  ctx.state = "interrupted";
  h.listeners.pointerdown({ type: "pointerdown", pointerType: "touch", isTrusted: true });
  now += 900;                                         // the finger is held
  ctx.resume = () => { ctx.state = "running"; return Promise.resolve(); };   // the touchend resume works
  h.listeners.touchend({ type: "touchend", isTrusted: true }); await flush();
  assert.equal(h.contexts.length, 1, "the touchend resumed the context instead of rebuilding it");
  assert.equal(ctx.state, "running");
  // A resume made inside a REAL gesture that leaves the context stuck is the
  // one case a later gesture rebuilds.
  ctx.state = "interrupted"; ctx.resume = () => Promise.resolve();
  h.listeners.touchend({ type: "touchend", isTrusted: true }); await flush();
  now += 900;
  h.listeners.keydown({ type: "keydown", key: "a", isTrusted: true }); await flush();
  assert.equal(h.contexts.length, 2, "a failed activation-gesture resume rebuilds on the next gesture");
  // A mouse's pointerdown IS activation (it starts the count like a tap).
  const m = boot({ clock: () => now });
  m.A.init(); await flush();
  m.contexts[0].state = "interrupted";
  m.listeners.pointerdown({ type: "pointerdown", pointerType: "mouse", isTrusted: true }); await flush();
  now += 900;
  m.listeners.pointerdown({ type: "pointerdown", pointerType: "mouse", isTrusted: true }); await flush();
  assert.equal(m.contexts.length, 2, "two mouse presses on a stuck context rebuild it");
});

// Row 3: ctx.currentTime stands still while the context is not running, so every
// one-shot scheduled then lands on one instant and they all fire on resume.
test("one-shot SFX are dropped, not stacked, while the context's clock is frozen", async () => {
  const h = boot();
  h.A.setUiEnabled(false);
  h.A.init(); await flush();
  const ctx = h.contexts[0];
  ctx.state = "suspended";
  const nodes0 = h.nodes.length, blips0 = h.blipFires();
  for (let i = 0; i < 20; i++) { h.A.shift(true); h.A.pitGun(false); h.A.lightsOut(); h.A.deployBoost(); }
  assert.equal(h.blipFires(), blips0, "no blip queued on a frozen clock");
  assert.equal(h.nodes.length, nodes0, "no shift crack, rattle or whoosh graph built on a frozen clock");
  ctx.state = "running";
  h.A.shift(true); h.A.lightsOut();
  assert.ok(h.nodes.length > nodes0, "a running context plays the shift crack again");
  assert.ok(h.blipFires() > blips0, "and the start-light blips");
});

// #5029: a finger's pointerdown is not activation-triggering, yet the engine's capture listener
// rebuilt the stalled context on it: a throw-away context outside activation (and a device-rebuild
// slot) on every such tap, before the same tap's touchend could do it properly.
test("a touch pointerdown resumes but never rebuilds; the same tap's touchend rebuilds (#5029)", async () => {
  let clock = 1000;
  const ua = { isActive: false, hasBeenActive: true };
  const { A, listeners, contexts, resumes } = boot({ clock: () => clock, userActivation: ua });
  A.init(); await flush();
  const gen0 = A.ctxGen();
  contexts[0].state = "interrupted";
  listeners.touchend({ type: "touchend", isTrusted: true }); await flush();   // a resume that does not take
  clock += 1000;
  const r0 = resumes();
  listeners.pointerdown({ type: "pointerdown", pointerType: "touch", isTrusted: true }); await flush();
  assert.equal(A.ctxGen(), gen0, "no rebuild on a finger's pointerdown");
  assert.equal(contexts.length, 1, "no throw-away context");
  assert.equal(resumes(), r0 + 1, "it may still ask the context to resume");
  listeners.touchend({ type: "touchend", isTrusted: true }); await flush();
  assert.equal(A.ctxGen(), gen0 + 1, "the touchend of the same tap rebuilds inside activation");
  // A mouse's pointerdown IS activation-triggering: it keeps the rebuild path.
  contexts[1].state = "interrupted";
  listeners.pointerdown({ type: "pointerdown", pointerType: "mouse", isTrusted: true }); await flush();
  clock += 1000;
  listeners.pointerdown({ type: "pointerdown", pointerType: "mouse", isTrusted: true }); await flush();
  assert.equal(A.ctxGen(), gen0 + 2, "a mouse press still rebuilds a stalled context");
});

test("a rebuild resets the BRAKE CUE and driving-cue clocks to the new context (#6886 row 3)", async () => {
  const { A, contexts, fireDeviceChange } = boot({ userActivation: sticky });
  A.init(); await flush(); A.startEngine();
  contexts[0].currentTime = 600;
  A.brakeCue(1); A.driveBrakeTone(1);
  assert.ok(A.probe.brakeCueState().nextAt > 600, "precondition: the cue is stamped on the old clock");
  assert.ok(A.probe.driveCueState().nextAt > 600, "precondition: the driving cue is stamped on the old clock");
  fireDeviceChange(); await wait(DEVICE_REBUILD_DEBOUNCE_MS + 60); await flush();
  assert.equal(contexts.length, 2, "precondition: rebuilt");
  assert.ok(A.probe.brakeCueState().nextAt < 1, "cueT is not a stamp of the closed clock");
  assert.ok(A.probe.driveCueState().nextAt < 1, "driveCueT is not either");
  const before = A.probe.brakeCueState().fired;
  A.brakeCue(1);
  assert.equal(A.probe.brakeCueState().fired, before + 1, "BRAKE CUE fires on the new clock");
  const dBefore = A.probe.driveCueState().brakeFired;
  A.driveBrakeTone(1);
  assert.equal(A.probe.driveCueState().brakeFired, dBefore + 1, "the driving cue fires on the new clock");
});

test("a rain teardown that straddles a rebuild leaves the new context's rain state alone (#6886 row 10)", async () => {
  const timers = [];
  const { A, contexts, fireDeviceChange, started } = boot({ userActivation: sticky,
    setTimeout: (fn, ms) => { if (ms === 1200) { timers.push(fn); return 0; } return setTimeout(fn, ms || 0); } });
  A.init(); await flush(); A.startEngine();
  A.startRain(0.1);
  A.stopRain();                       // teardown timer armed on context 0
  assert.equal(timers.length, 1);
  A.startRain(0.2);                   // queued behind the teardown
  fireDeviceChange(); await wait(DEVICE_REBUILD_DEBOUNCE_MS + 60); await flush();
  assert.equal(contexts.length, 2, "precondition: rebuilt");
  const rainStarts = () => started.filter((n) => n.kind === "src" && n.loop).length;
  assert.ok(started.some((n) => n.kind === "src" && n.loop), "precondition: rain restarted on the new context");
  A.stopRain(true);                   // the new context's own teardown is now in flight
  A.startRain(0.3);                   // queued behind it
  const before = rainStarts();
  timers[0]();                        // the old teardown lands late
  assert.equal(rainStarts(), before, "the stale timer must not clear the new teardown's guard and start a second graph");
});

// #7718 member 1: a mid-clip rebuild never fires onended on the closed context, so voicesLive stayed
// at 1 and battle radio / earcons refused for the session. resetContext now runs every live teardown.
test("a context rebuild mid-clip releases the radio voice count (no onended fires)", async () => {
  let now = 5000;
  class ClockDate extends Date { static now() { return now; } }
  const { A, contexts, fireDeviceChange } = boot({ Date: ClockDate, userActivation: { isActive: true, hasBeenActive: true } });
  A.init(); await flush();
  const clip = { duration: 5, sampleRate: 8000, length: 40000, numberOfChannels: 1, getChannelData: () => new Float32Array(1) };
  const h = A.radioVoice([clip], 0.1, { channel: "radio", volume: 0.8 });
  const sp = A.radioVoice([clip], 0.1, { channel: "spotter", fx: "spotter", volume: 0.8 });   // takes the spotter duck + focus hold the teardown releases
  assert.ok(h && sp, "clips scheduled");
  assert.equal(A.radioVoicesLive(), 2);
  for (let i = 0; i < 3; i++) fireDeviceChange();
  now += DEVICE_REBUILD_DEBOUNCE_MS + 50;
  await new Promise((r) => setTimeout(r, DEVICE_REBUILD_DEBOUNCE_MS + 40));
  await flush();
  assert.equal(contexts.length, 2, "the context was rebuilt");
  assert.equal(A.radioVoicesLive(), 0, "the dead context's clip no longer holds the radio lock");
  assert.doesNotThrow(() => { h.stop(); sp.stop(); }, "a stale handle's stop is a no-op");
  assert.equal(A.radioVoicesLive(), 0);
});

// #7718 member 2: SOUND EFFECTS off tore down the engine graph but left the rain loop running.
test("SOUND EFFECTS off stops the rain loop; on restarts it", async () => {
  const timers = new Map(); let nextTimer = 0;
  const { A, started } = boot({
    setTimeout: (fn, ms) => { const id = ++nextTimer; timers.set(id, { fn, ms }); return id; },
    clearTimeout: (id) => timers.delete(id),
  });
  A.setMusicEnabled(false);
  A.init(); await flush();
  A.startRain(0.12);
  const rain = () => started.filter((n) => n.kind === "src" && n.loop);
  assert.equal(rain().length, 1);
  A.setSfxEnabled(false);
  for (const [id, t] of timers) if (t.ms === 1200) { timers.delete(id); t.fn(); }
  assert.ok(rain()[0].disc > 0, "the rain source is disconnected once SFX are off");
  A.setSfxEnabled(true);
  assert.equal(rain().length, 2, "re-enabling SFX restarts the wanted rain");
  // off then on inside the 1.2 s teardown window: still exactly one live loop afterwards
  A.setSfxEnabled(false); A.setSfxEnabled(true);
  for (const [id, t] of timers) if (t.ms === 1200) { timers.delete(id); t.fn(); }
  const live = rain().filter((n) => !n.disc);
  assert.equal(live.length, 1, "one live rain source after a quick off/on");
});

// #11670 B1-B2: a throw building the engine graph must not escape a lifecycle caller, skip its other
// restores, or transfer engine ownership (only an explicit startEngine/stopEngine does).
test("an engine build that throws on the rebuilt context still restores music and rain, and keeps the owner", async () => {
  const fail = { on: (i) => i === 1 };
  const h = boot({ userActivation: sticky, oscFail: (i) => fail.on(i) }), { A, started, contexts } = h;
  A.init(); await flush();
  A.startEngine(); A.startRain(0.12); A.startMusic(); await flush();
  const track = A.currentTrackId(); assert.ok(track, "precondition: music playing");
  const engine = A.enginePlaybackGeneration();
  const rainLoops = () => started.filter((n) => n.kind === "src" && n.loop).length;
  const rainBefore = rainLoops();
  h.fireDeviceChange(); await wait(DEVICE_REBUILD_DEBOUNCE_MS + 60); await flush();
  assert.equal(contexts.length, 2, "the rebuild ran");
  assert.equal(A.debug().engineOn, false, "the throwing build left no engine");
  assert.ok(A.currentTrackId(), "resumeMusic still ran after the engine throw");
  assert.ok(rainLoops() > rainBefore, "startRain still ran after the engine throw");
  assert.equal(A.enginePlaybackGeneration(), engine, "a failed internal start keeps the playback owner (B2)");
  contexts[1].state = "suspended";
  const resumes = h.resumes();
  assert.doesNotThrow(() => A.setEnabled(true), "SOUND ON survives the throwing build");
  assert.ok(h.resumes() > resumes, "and still resumes the context");
  assert.doesNotThrow(() => { A.setSfxEnabled(false); A.setSfxEnabled(true); }, "SFX ON survives it too");
  fail.on = () => false;
  A.setEnabled(true);
  assert.equal(A.debug().engineOn, true, "the retry intent survived: the next SOUND ON builds the engine");
  assert.equal(A.enginePlaybackGeneration(), engine);
  A.stopEngine(); A.stopRain(); A.stopMusic();
});

test("a failed visibility resume keeps the engine generation and the retry intent", async () => {
  let failing = false;
  const h = boot({ oscFail: () => failing }), { A } = h;
  A.setMusicEnabled(false);
  A.init(); await flush(); A.startEngine();
  const engine = A.enginePlaybackGeneration();
  h.document.hidden = true; h.listeners.visibilitychange();
  failing = true;
  h.document.hidden = false;
  assert.doesNotThrow(() => h.listeners.visibilitychange(), "the resume throw stays inside the audio module");
  assert.equal(A.debug().engineOn, false);
  assert.equal(A.enginePlaybackGeneration(), engine, "the failed start did not bump the generation");
  failing = false;
  A.setEnabled(true);
  assert.equal(A.debug().engineOn, true, "engineWanted stayed true: SOUND ON retries the build");
  assert.equal(A.stopEngineIfGeneration(engine), true, "the original owner can still stop it");
});

test("a valid source restarts an empty or failed playlist unless explicitly stopped", () => {
  for (const action of ["remove", "fail", "stop", "backend", "add"]) {
    const { A, mediaEls } = boot({ Audio: fakeAudio(240), mediaSource: true });
    A.init(); A.addTracks([UPLOAD]); A.setMusicSource("user"); A.startMusic();
    if (action === "remove" || action === "add") A.removeTrack(UPLOAD.id);
    else mediaEls[0].onerror();
    assert.equal(A.currentTrackId(), null);
    if (action === "stop") A.stopMusic();
    if (action === "backend") {
      let starts = 0;
      A.setMusicBackend({ setVolume() {}, start() { starts++; }, stop() {} });
      assert.equal(starts, 1);
    } else if (action === "add") {
      A.addTracks([UPLOAD]);
      assert.equal(A.currentTrackId(), UPLOAD.id);
    } else {
      A.setMusicSource("builtin");
      assert.equal(A.currentTrackId(), action === "stop" ? null : "builtin:menu");
    }
    assert.equal(A.musicStalled(), false, action);
  }
});
