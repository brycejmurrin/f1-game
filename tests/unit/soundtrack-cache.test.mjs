// soundtrack-cache.test.mjs — removeTrack must also forget the track's slot in
// the decoded-buffer LRU (round-2 hunt, audio F16). The stale _bufKeys entry kept
// holding one of the MUSIC_CACHE slots, so the next decode evicted a LIVE buffer
// early (a phone's one-slot cache re-decoded the playing song). Harness: the stub
// AudioContext of audio-recovery.test.mjs.
// Run: node --test tests/unit/soundtrack-cache.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path"; import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";
const SRC = ["js/audio/tone-model.js", "js/audio/signal.js", "js/audio/soundtrack.js", "js/audio/radio-fx.js", "js/audio/kerb-rumble.js", "js/audio/mix-duck.js", "js/audio/cues.js", "js/audio/venue.js", "js/audio/engine-ctx.js", "js/ui/platform-session.js", "js/audio/engine.js"].map((file) =>
  fs.readFileSync(path.join(ROOT, file), "utf8")).join("\n").replace(/^const\b/gm, "var");
const param = (v) => ({ value: v, setTargetAtTime() {}, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, cancelScheduledValues() {} });
function boot(opts = {}) {
  const started = [];
  const listeners = {};
  const node = (kind) => { const n = { kind, connect: (t) => t, disconnect() {}, start(...args) { n.startArgs = args; started.push(n); }, stop() {}, type: "", loop: false, loopStart: 0, loopEnd: 0, buffer: null, onended: null,
    gain: param(1), frequency: param(440), detune: param(0), Q: param(1), playbackRate: param(1), pan: param(0) }; return n; };
  let resumes = 0;
  const contexts = [];
  function createContext() {
    const buffers = [];
    const ctx = { currentTime: 0, state: opts.state || "running", sampleRate: 8000, destination: node("dest"), buffers,
      createGain: () => node("gain"), createBiquadFilter: () => node("biquad"), createOscillator: () => node("osc"), createBufferSource: () => node("src"),
      createDynamicsCompressor: () => Object.assign(node("comp"), { threshold: param(0), knee: param(0), ratio: param(0), attack: param(0), release: param(0) }),
      createBuffer: (ch, len, sr) => { const b = { sampleRate: sr, length: len, duration: len / sr, numberOfChannels: ch, getChannelData: () => new Float32Array(len) }; buffers.push(b); return b; },
      decodeAudioData: (ab, res, rej) => opts.decode ? opts.decode(ab, res, rej) : (decoded.push(ab._url || ""), opts.badDecode && opts.badDecode(ab) ? rej(new Error("EncodingError")) : res({ duration: 4, length: 32000, sampleRate: 8000, numberOfChannels: 1, getChannelData: () => new Float32Array(32000) })),
      resume: () => { resumes++; return Promise.resolve(); }, suspend: () => { ctx.state = "suspended"; return Promise.resolve(); }, close: () => { ctx.state = "closed"; return Promise.resolve(); } };
    if (opts.mediaSource) ctx.createMediaElementSource = (el) => { mediaEls.push(el); return node("mediaEl"); };
    contexts.push(ctx);
    return ctx;
  }
  const fetched = [], decoded = [], mediaEls = [];
  const sb = { Math, console, Object, Array, Number, String, JSON, Map, Set, WeakMap, Promise, Date: opts.Date || Date, Error, parseFloat, parseInt, isFinite, Float32Array,
    Log: { info() {}, warn(...a) { if (opts.log) console.log("  Log.warn:", a.join(" ")); }, debug() {}, error() {} },
    document: { addEventListener(type, fn) { listeners[type] = fn; }, hidden: !!opts.hidden },
    addEventListener(type, fn) { listeners[type] = fn; }, removeEventListener() {},
    setTimeout: (fn, ms) => { if (typeof fn === "function") return setTimeout(fn, ms || 0); return 0; },
    clearTimeout: (id) => { if (id) clearTimeout(id); },
    navigator: opts.userActivation ? { userActivation: opts.userActivation } : {},
    AudioContext: function () { return createContext(); },
    AbortController,
    fetch: (url, init) => {
      fetched.push(url);
      if (opts.fetch) return opts.fetch(url, init);
      return Promise.resolve({ ok: true, status: 200, arrayBuffer: () => Promise.resolve(Object.assign(new ArrayBuffer(/^blob:/.test(url) && opts.bytes || 8), { _url: url })) });
    } };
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
    A: vm.runInContext("GameAudio", v), started, fetched, decoded, mediaEls, resumes: () => resumes, contexts,
    document: sb.document, listeners, blipFires, sandbox: sb,
    fireDeviceChange: () => { if (deviceListeners.devicechange) deviceListeners.devicechange(); },
  };
}
const flush = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };

test("switching from a streamed upload to a decoded track releases the previous media source", async () => {
  class Audio {
    pause() {}
    play() { return Promise.resolve(); }
    removeAttribute() { this.src = ""; }
    load() {}
  }
  const { A, mediaEls, sandbox } = boot({ Audio, mediaSource: true });
  sandbox.localStorage = { getItem: (k) => (k === "apex26.musicStream" ? "0" : null) };
  sandbox.GameStore = { store: { raw: (k) => sandbox.localStorage.getItem("apex26." + k) } };
  A.init(); await flush();
  A.addTracks([{ id: "user:stream", name: "stream", url: "blob:stream" }]);
  assert.ok(A.playTrackId("user:stream"));
  assert.equal(mediaEls[0].src, "blob:stream");
  assert.ok(A.playTrackId("builtin:song2"));
  await flush();
  assert.equal(mediaEls[0].src, "", "the dormant media element releases its decoder and upload");
  assert.equal(A.currentTrackId(), "builtin:song2");
});

test("changing tracks aborts the superseded download without restarting the selected one", async () => {
  const requests = [];
  const { A, decoded } = boot({
    fetch(url, init) {
      if (!url.startsWith("assets/music/")) return Promise.resolve({ ok: false, status: 404 });
      return new Promise((resolve) => { requests.push({ url, signal: init?.signal, resolve }); });
    },
  });
  A.init(); await flush();
  A.playTrackId("builtin:song2");
  A.playTrackId("builtin:song3");
  A.playTrackId("builtin:song3");
  assert.deepEqual(requests.map((r) => [r.url, r.signal?.aborted]), [
    ["assets/music/song2.mp3", true], ["assets/music/song3.mp3", false],
  ]);
  const bodiesRead = [];
  for (const req of requests) req.resolve({ ok: true, arrayBuffer() {
    bodiesRead.push(req.url);
    return Promise.resolve(Object.assign(new ArrayBuffer(8), { _url: req.url }));
  } });
  await flush();
  assert.deepEqual(bodiesRead, ["assets/music/song3.mp3"]);
  assert.deepEqual(decoded, ["assets/music/song3.mp3"]);
});

test("a recently replayed decoded track survives the next cache eviction", async () => {
  const { A, decoded } = boot();
  A.init(); await flush();
  for (const name of ["song2", "song3", "song2", "song4", "song2"]) {
    assert.ok(A.playTrackId("builtin:" + name));
    await flush();
  }
  assert.equal(decoded.filter((url) => url.endsWith("/song2.mp3")).length, 1, "the newest cache hit is kept");
});

test("a delayed natural end repeats a single decoded song from its first sample", async () => {
  const { A, contexts, started, decoded } = boot();
  A.init(); await flush();
  const id = "user:repeat";
  A.addTracks([{ id, name: "repeat", url: "blob:repeat" }]);
  A.setMusicSource("user");
  assert.ok(A.playTrackId(id));
  await flush();
  const old = started.at(-1);
  contexts[0].currentTime = old.buffer.duration + 0.25;
  old.onended();
  assert.notEqual(started.at(-1), old);
  assert.deepEqual(started.at(-1).startArgs, [0, 0]);
  assert.equal(decoded.filter((url) => url === "blob:repeat").length, 1);
});

test("hide freezes the decoded playback offset even when the context keeps running", async () => {
  const { A, contexts, started, document, listeners } = boot();
  A.init(); await flush();
  assert.ok(A.playTrackId("builtin:song2"));
  await flush();
  const ctx = contexts[0];
  ctx.suspend = () => Promise.reject(new Error("device refused background suspend"));
  ctx.currentTime = 1.25;
  document.hidden = true;
  listeners.visibilitychange();
  await flush();
  ctx.currentTime = 2.75;
  document.hidden = false;
  listeners.visibilitychange();
  await flush();
  assert.deepEqual(started.at(-1).startArgs, [0, 1.25]);
});

test("a superseded stream cannot skip the replacement or arm a gesture retry", async () => {
  const attempts = [];
  class Audio {
    pause() {}
    play() {
      return new Promise((resolve, reject) => { attempts.push({ url: this.src, resolve, reject }); });
    }
    removeAttribute() { this.src = ""; }
    load() {}
  }
  const { A, mediaEls, listeners } = boot({ Audio, mediaSource: true });
  A.init(); await flush();
  A.addTracks(["first", "second"].map((name) => ({ id: "user:" + name, name, url: "blob:" + name })));
  assert.ok(A.playTrackId("user:first"));
  const oldEnded = mediaEls[0].onended;
  const oldError = mediaEls[0].onerror;
  assert.ok(A.playTrackId("user:second"));
  oldEnded();
  oldError();
  attempts[0].reject(Object.assign(new Error("late autoplay refusal"), { name: "NotAllowedError" }));
  attempts[1].resolve();
  await flush();
  listeners.touchend({ type: "touchend", isTrusted: true });
  assert.deepEqual(attempts.map((attempt) => attempt.url), ["blob:first", "blob:second"]);
  assert.equal(A.currentTrackId(), "user:second");
  assert.equal(mediaEls.length, 1, "both tracks share the unlocked element");
  A.stopMusic();
});

test("removeTrack frees its LRU slot: a live cached buffer is not evicted early", async () => {
  const { A, decoded } = boot();
  A.init(); await flush();
  const [x, y, z] = A.tracks().filter((t) => t.builtin);
  assert.ok(z, "needs three builtin tracks");
  const play = async (t) => { assert.equal(typeof A.playTrackId(t.id), "boolean"); await flush(); };
  await play(x); await play(y); await play(x);        // cache [x, y]; x is the one playing
  const decodes = () => decoded.length;
  const before = decodes();
  assert.ok(A.removeTrack(y.id), "y removed while not playing");
  await play(z);                                      // a third decode: must evict nothing live
  const afterZ = decodes();
  assert.equal(afterZ, before + 1, "z decoded once");
  await play(x);                                      // x was cached and live: no re-decode
  assert.equal(decodes(), afterZ, "x was evicted early by the stale slot of the removed track");
});


test("distinct music loads serialize decoding and skip superseded queued tracks", async () => {
  const pending = [], decoded = []; let active = 0, maxActive = 0;
  const { A, started } = boot({ decode: (ab, resolve) => {
    if (!String(ab._url).includes("assets/music/")) { resolve({ duration: 0.1 }); return; }
    active++; maxActive = Math.max(active, maxActive); decoded.push(ab._url);
    pending.push(() => { active--; resolve({ duration: 4 }); });
  } });
  A.init(); await flush();
  const tracks = A.tracks().filter((t) => t.builtin);
  A.playTrackId(tracks[0].id); await flush();
  assert.equal(pending.length, 1);
  A.playTrackId(tracks[1].id); await flush();
  A.playTrackId(tracks[2].id); await flush();
  assert.equal(pending.length, 1, "queued URLs cannot decode beside the current PCM allocation");
  pending.shift()(); await flush();
  assert.equal(pending.length, 1, "only the latest queued track decodes");
  assert.equal(decoded.at(-1), "assets/music/" + tracks[2].id.slice("builtin:".length) + ".mp3");
  pending.shift()(); await flush();
  assert.equal(maxActive, 1);
  assert.equal(started.filter((n) => n.buffer && n.buffer.duration === 4).length, 1, "superseded decode never plays");
});

test("GameAudio exposes soundtrack playback ownership and preserves a replacement upload", async () => {
  const { A } = boot(); A.init(); await flush(); A.stopMusic();
  A.addTracks([{ id: "user:lease-one", name: "one", url: "blob:lease-one" }, { id: "user:lease-two", name: "two", url: "blob:lease-two" }]);
  A.setMusicSource("user"); A.startMusic(-1); const first = A.musicPlaybackGeneration();
  A.playTrackId("user:lease-two");
  assert.equal(A.stopMusicIfGeneration(first), false);
  assert.equal(A.currentTrackId(), "user:lease-two");
  assert.equal(A.stopMusicIfGeneration(A.musicPlaybackGeneration()), true);
  assert.equal(A.currentTrackId(), null); await flush();
});

test("audition samples and cleanup cannot alter a later race engine claim, including an already-running graph", async () => {
  const { A, sandbox } = boot(); A.init(); await flush(); A.stopMusic();
  let timerId = 0; const timers = new Map();
  const ctx = vm.createContext({ setTimeout: (fn, ms) => { timers.set(++timerId, { fn, ms }); return timerId; }, clearTimeout: (id) => timers.delete(id) });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/audio/race-mix-audition.js"), "utf8"), ctx, { filename: absSrc("js/audio/race-mix-audition.js") });
  const audition = vm.runInContext("RaceMixAudition", ctx);
  const store = { get: (key, d) => key === "music" || key === "radioVoice" ? false : d };
  assert.equal(audition.start({ audio: A, store }), true); const before = A.enginePlaybackGeneration();
  assert.equal(A.debug().engineOn, true);
  A.startEngine(); // race starts synchronously before the settings-hidden observer runs
  assert.notEqual(A.enginePlaybackGeneration(), before, "even a start on the same running graph transfers ownership");
  A.setEngine(0.7, 0, false, 0.6, 5); A.setSkid(0.75); const skid = A.probe.skidLevel();
  [...timers.values()].find((t) => t.ms === 1200).fn(); assert.equal(A.probe.skidLevel(), skid, "later audition samples do not overwrite race skid");
  audition.stop(); assert.equal(A.debug().engineOn, true); assert.equal(A.probe.skidLevel(), skid, "cleanup cannot zero the race skid");
  assert.equal(timers.size, 0); A.stopEngine();
});

class StreamAudio {
  constructor() { StreamAudio.all.push(this); this.srcSets = []; this.paused = true; this.duration = 0; this.currentTime = 0; }
  set src(v) { this._src = v; this.srcSets.push(v); }
  get src() { return this._src; }
  pause() { this.paused = true; }
  play() { this.paused = false; return Promise.resolve(); }
  removeAttribute() { this._src = ""; }
  load() {}
}
StreamAudio.all = [];

test("desktop streams the bundled tracks instead of decoding them", async () => {
  StreamAudio.all = [];
  const { A, decoded, mediaEls } = boot({ Audio: StreamAudio, mediaSource: true });
  A.init(); await flush();
  assert.ok(A.playTrackId("builtin:song2"));
  await flush();
  assert.equal(mediaEls[0].src, "assets/music/song2.mp3");
  assert.deepEqual(decoded.filter((u) => u.startsWith("assets/music/")), [], "no decodeAudioData for a bundled track");
});

test("the next track is requested before onended and swapped in on end", async () => {
  StreamAudio.all = [];
  const { A, fetched, mediaEls, decoded } = boot({ Audio: StreamAudio, mediaSource: true });
  A.init(); await flush();
  A.setMusicSource("builtin");
  assert.ok(A.playTrackId("builtin:song2"));
  await flush();
  const cur = mediaEls[0];
  cur.duration = 200; cur.currentTime = 100;
  cur.ontimeupdate();
  assert.equal(mediaEls.length, 1, "no preload far from the end");
  cur.currentTime = 190;
  cur.ontimeupdate();
  assert.equal(mediaEls.length, 2, "a second element exists before the track ends");
  const pre = mediaEls[1];
  assert.equal(pre.src, "assets/music/song3.mp3", "next track requested before onended");
  assert.equal(pre.paused, true);
  cur.onended();
  await flush();
  assert.equal(A.currentTrackId(), "builtin:song3");
  assert.equal(pre.paused, false, "the preloaded element plays on end");
  assert.deepEqual(pre.srcSets, ["assets/music/song3.mp3"], "its src was not reloaded at the swap");
  assert.deepEqual(decoded.filter((u) => u.startsWith("assets/music/")), []);
  assert.deepEqual(fetched.filter((u) => u.startsWith("assets/music/")), []);
});

test("an upload still decodes when streaming is unavailable", async () => {
  const { A, decoded } = boot({});
  A.init(); await flush();
  A.addTracks([{ id: "user:d", name: "d", url: "blob:d" }]);
  A.playTrackId("user:d");
  await flush();
  assert.deepEqual(decoded.filter((u) => u.startsWith("blob:")), ["blob:d"]);
});

test("a failing preload is not re-requested on every timeupdate, and stop releases the spare", async () => {
  StreamAudio.all = [];
  const { A, mediaEls } = boot({ Audio: StreamAudio, mediaSource: true });
  A.init(); await flush();
  A.setMusicSource("builtin");
  A.playTrackId("builtin:song2"); await flush();
  const cur = mediaEls[0];
  cur.duration = 200; cur.currentTime = 190;
  cur.ontimeupdate();
  const pre = mediaEls[1];
  pre.onerror();
  cur.ontimeupdate(); cur.ontimeupdate();
  assert.deepEqual(pre.srcSets, ["assets/music/song3.mp3"], "one request for the failed url");
  A.stopMusic();
  assert.equal(pre.src, "", "the spare drops its src when music stops");
});

test("removing the preloaded next track clears the preload (#11006 G358)", async () => {
  StreamAudio.all = [];
  const { A, mediaEls } = boot({ Audio: StreamAudio, mediaSource: true });
  A.init(); await flush();
  A.addTracks([{ id: "user:a", name: "a", url: "blob:a" }, { id: "user:b", name: "b", url: "blob:b" }]);
  A.setMusicSource("user");
  A.playTrackId("user:a"); await flush();
  const cur = mediaEls[0];
  cur.duration = 200; cur.currentTime = 190;
  cur.ontimeupdate();
  const pre = mediaEls[1];
  assert.equal(pre.src, "blob:b", "precondition: the next upload is preloaded");
  assert.equal(A.removeTrack("user:b"), true);
  assert.equal(pre.src, "", "the spare drops the removed (soon revoked) blob URL");
  assert.equal(A.currentTrackId(), "user:a", "the playing track is untouched");
});

test("a successful active stream restores preloading for the same URL", async () => {
  StreamAudio.all = [];
  const { A, mediaEls } = boot({ Audio: StreamAudio, mediaSource: true });
  A.init(); await flush();
  A.setMusicSource("builtin");
  const play = async (song) => {
    assert.ok(A.playTrackId("builtin:" + song));
    await flush();
    const active = mediaEls[0];
    assert.equal(active.src, "assets/music/" + song + ".mp3");
    assert.equal(active.paused, false);
    active.onplaying();
    return active;
  };
  const nearingEnd = (active) => {
    active.duration = 200; active.currentTime = 190;
    active.ontimeupdate();
  };
  const song3 = "assets/music/song3.mp3";
  const cur = await play("song2");
  nearingEnd(cur);
  const pre = mediaEls[1];
  assert.deepEqual(pre.srcSets, [song3]);
  pre.onerror();
  nearingEnd(cur); nearingEnd(cur);
  assert.deepEqual(pre.srcSets, [song3], "one failed preload does not repeat on each timeupdate");

  await play("song4");
  nearingEnd(await play("song2"));
  assert.deepEqual(pre.srcSets, [song3], "a different successful URL does not clear the failed preload");

  await play("song3");
  nearingEnd(await play("song2"));
  assert.deepEqual(pre.srcSets, [song3, song3], "successful active playback allows the next preload");
});

test("a swapped-in preload applies a pending resume offset", async () => {
  StreamAudio.all = [];
  const { A, mediaEls } = boot({ Audio: StreamAudio, mediaSource: true });
  A.init(); await flush();
  A.setMusicSource("builtin");
  A.playTrackId("builtin:song2"); await flush();
  const cur = mediaEls[0];
  cur.duration = 200; cur.currentTime = 190; cur.ontimeupdate();
  const pre = mediaEls[1];
  pre.currentTime = 0;
  cur.onended(); await flush();
  assert.equal(pre.paused, false);
  assert.equal(pre.currentTime, 0, "a fresh track starts at the top");
});

test("stream replacement and stop detach callbacks before pausing and release the spare first", async () => {
  const handlerOrder = ["ontimeupdate", "onpause", "onplaying", "onloadedmetadata", "onerror", "onended"];
  const detach = (id, url) => [...handlerOrder.map((key) => [id, key, null]), [id, "pause", url]];
  const song2 = "assets/music/song2.mp3";
  const song3 = "assets/music/song3.mp3";
  const song4 = "assets/music/song4.mp3";

  for (const pauseThrows of [false, true]) {
    StreamAudio.all = [];
    const trace = [];
    let nextId = 0;
    class TracedAudio extends StreamAudio {
      constructor() {
        super();
        this.id = nextId++;
        for (const key of handlerOrder) {
          let handler;
          Object.defineProperty(this, key, {
            get: () => handler,
            set: (value) => {
              handler = value;
              if (value === null) trace.push([this.id, key, null]);
            },
          });
        }
      }
      pause() {
        trace.push([this.id, "pause", this.src]);
        if (pauseThrows) throw new Error("pause unavailable");
        super.pause();
      }
      removeAttribute(name) {
        trace.push([this.id, "remove", name, this.src]);
        super.removeAttribute(name);
      }
      load() { trace.push([this.id, "load", this.src]); }
    }
    const nearingEnd = (el) => { el.duration = 200; el.currentTime = 190; el.ontimeupdate(); };
    const { A, mediaEls } = boot({ Audio: TracedAudio, mediaSource: true });
    A.init(); await flush();
    assert.ok(A.playTrackId("builtin:song2"));
    const oldActive = mediaEls[0];
    nearingEnd(oldActive);
    const newActive = mediaEls[1];
    trace.length = 0;

    assert.ok(A.playTrackId("builtin:song3"));
    assert.deepEqual(newActive.srcSets, [song3], "promotion reuses the preloaded source");
    assert.deepEqual(trace.splice(0), [
      ...detach(oldActive.id, song2), ...detach(oldActive.id, song2),
      [oldActive.id, "remove", "src", song2], [oldActive.id, "load", ""],
    ], "replacement pauses the old source before releasing it as the spare");

    nearingEnd(newActive);
    assert.equal(oldActive.src, song4);
    A.stopMusic();
    assert.deepEqual(trace, [
      ...detach(newActive.id, song3), ...detach(oldActive.id, song4),
      [oldActive.id, "remove", "src", song4], [oldActive.id, "load", ""],
      [newActive.id, "remove", "src", song3], [newActive.id, "load", ""],
    ], "stop clears the staged source before releasing the active source, even when pause throws");
  }
});

// #16312: a backend (Spotify) that fails while the tab is hidden must not start the playlist there.
function hiddenBackendRig() {
  const plays = [];
  class Audio {
    pause() {}
    play() { plays.push(this.src); return Promise.resolve(); }
    removeAttribute() { this.src = ""; }
    load() {}
  }
  const rig = boot({ Audio, mediaSource: true });
  const backend = { start() {}, stop() {}, setVolume() {}, skip() {} };
  const vis = async (hidden) => { rig.document.hidden = hidden; rig.listeners.visibilitychange(); await flush(); };
  return { ...rig, plays, backend, vis, async failHidden() {
    rig.A.init(); await flush();
    rig.A.setMusicBackend(backend); rig.A.startMusic(-1);
    await vis(true); rig.A.setMusicBackend(null); await flush();
  } };
}

test("a backend that fails in a hidden tab waits for the tab, then the playlist plays (#16312)", async () => {
  const r = hiddenBackendRig();
  await r.failHidden();
  assert.deepEqual(r.plays, [], "nothing plays in the background tab");
  await r.vis(false);
  assert.equal(r.plays.length, 1, "the soundtrack comes back with the tab");
  await r.vis(true); await r.vis(false);
  assert.equal(r.plays.length, 2, "an ordinary hide/show still resumes once");
});

async function owedDropped(act) {
  const r = hiddenBackendRig();
  await r.failHidden();
  act(r);
  await r.vis(false);
  assert.deepEqual(r.plays, []);
}

test("the owed playlist is dropped by stopMusic before the tab returns (#16312)", () =>
  owedDropped((r) => r.A.stopMusic()));

test("the owed playlist is dropped by music off before the tab returns (#16312)", () =>
  owedDropped((r) => r.A.setMusicEnabled(false)));

test("the owed playlist is dropped by sound off before the tab returns (#16312)", () =>
  owedDropped((r) => r.A.setEnabled(false)));

test("the owed playlist is dropped by the backend coming back before the tab returns (#16312)", () =>
  owedDropped((r) => r.A.setMusicBackend(r.backend)));

test("startMusic in a hidden tab is owed to the show, not played there (#16312)", async () => {
  const r = hiddenBackendRig();
  r.A.init(); await flush();
  await r.vis(true); r.A.startMusic(0); await flush();
  assert.deepEqual(r.plays, []);
  await r.vis(false);
  assert.equal(r.plays.length, 1);
});

// iOS unlocks play() per ELEMENT: one that no gesture has ever played refuses, one that has keeps playing any src (#16058).
function gestureLockedAudio() {
  const lock = { gesture: false, revoked: false, refused: [] };
  lock.Audio = class extends StreamAudio {
    play() {
      if (lock.gesture) this.unlocked = true;
      if (this.unlocked && !lock.revoked) return super.play();
      lock.refused.push(this.src);
      return Promise.reject(Object.assign(new Error("no user gesture"), { name: "NotAllowedError" }));
    }
  };
  return lock;
}
async function bootLocked() {
  const lock = gestureLockedAudio();
  const g = boot({ Audio: lock.Audio, mediaSource: true });
  g.A.init(); await flush();
  g.A.setMusicSource("builtin");
  lock.gesture = true;
  assert.ok(g.A.playTrackId("builtin:song2"));
  lock.gesture = false;
  await flush();
  const playing = () => g.mediaEls.filter((el) => !el.paused);
  const endTrack = async () => {
    const [el] = playing();
    el.onplaying();
    el.duration = 200; el.currentTime = 190; el.ontimeupdate();
    el.paused = true;
    el.onended(); await flush();
  };
  return { ...g, lock, playing, endTrack };
}

test("the next tracks play with no tap when the preloaded element was never unlocked (#16058)", async () => {
  const { A, mediaEls, lock, playing, endTrack } = await bootLocked();
  for (const song of ["song3", "song4", "song5"]) {
    await endTrack();
    assert.equal(A.currentTrackId(), "builtin:" + song);
    assert.deepEqual(playing().map((el) => el.src), ["assets/music/" + song + ".mp3"], song + " plays, alone, without a gesture");
    assert.equal(playing()[0], mediaEls[0], "on the element the first tap unlocked");
  }
  assert.deepEqual(lock.refused, ["assets/music/song3.mp3"], "one refusal is enough to stop swapping");
});

test("when the unlocked element is refused too, the next tap still resumes the new track (#16058)", async () => {
  const { A, lock, playing, endTrack, listeners } = await bootLocked();
  lock.revoked = true;
  await endTrack();
  assert.deepEqual(playing(), []);
  assert.equal(lock.refused.length, 2, "one fallback attempt, not a loop");
  lock.revoked = false; lock.gesture = true;
  listeners.touchend({ type: "touchend", isTrusted: true }); await flush();
  assert.deepEqual(playing().map((el) => el.src), ["assets/music/song3.mp3"]);
  assert.equal(A.currentTrackId(), "builtin:song3");
});
