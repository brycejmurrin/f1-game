import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import { seedDom } from "../helpers/seed-dom.mjs";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { seedGameAudioSignalBridge } from "../helpers/game-audio-signal-bridge.mjs";

// scan.js builds its typed failures with NetBytes.ERR at call time, so its context carries bytes.js (LAZY_NET order).
const scanSource = (await Promise.all(["bytes", "scan"].map((name) =>
  readFile(new URL(`../../js/net/${name}.js`, import.meta.url), "utf8")))).join("\n");
const musicSource = await readFile(new URL("../../js/audio/music-db.js", import.meta.url), "utf8") + "\n" +
  await readFile(new URL("../../js/audio/music-lib.js", import.meta.url), "utf8");
const apiSource = (await Promise.all(["api-transport", "api"].map((name) =>
  readFile(new URL(`../../js/data/${name}.js`, import.meta.url), "utf8")))).join("\n");
const liveSource = (await Promise.all(["tab-utils", "live"].map((name) =>
  readFile(new URL(`../../js/data/${name}.js`, import.meta.url), "utf8")))).join("\n");
const dataCss = await readFile(new URL("../../css/data.css", import.meta.url), "utf8");
const audioPanelSource = await readFile(new URL("../../js/audio/panel.js", import.meta.url), "utf8");
const audioPanelToneSource = await readFile(new URL("../../js/audio/panel-tone.js", import.meta.url), "utf8");
const menusSource = await readFile(new URL("../../js/ui/select-screen.js", import.meta.url), "utf8");

test("a skipped View Transition cannot raise unhandled animation rejections or apply the screen twice", async () => {
  const begin = menusSource.indexOf("const vtReduce ="), end = menusSource.indexOf("// Full-screen team picker", begin);
  assert.ok(begin >= 0 && end > begin);
  const callbacks = [], timers = [];
  let swaps = 0;
  const sandbox = { window: { matchMedia: () => ({ matches: false }) },
    document: { documentElement: { dataset: { motion: "on" } }, startViewTransition(run) {
      callbacks.push(run);
      return { ready: Promise.reject(new Error("snapshot skipped")), finished: Promise.reject(new Error("transition aborted")),
        updateCallbackDone: Promise.reject(new Error("DOM update timed out")) };
    } }, setTimeout: run => timers.push(run) };
  const context = vm.createContext(sandbox);
  vm.runInContext(menusSource.slice(begin, end) + ";globalThis.swap=vt;", context);
  context.swap(() => swaps++);
  assert.equal(swaps, 0);
  timers[0](); callbacks[0](); timers[0]();
  assert.equal(swaps, 1, "the fallback and delayed native callback share one DOM change");
  await new Promise(resolve => setImmediate(resolve)); // Node fails the test for any unhandled rejection.
  sandbox.document.documentElement.dataset.motion = "reduce";
  context.swap(() => swaps++);
  assert.equal(swaps, 2); assert.equal(callbacks.length, 1, "reduced motion bypasses snapshots");
});

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function audioPanelHarness({ voiceUI = false } = {}) {
  const nodes = new Map();
  const element = () => ({
    hidden: false, disabled: false, value: "", textContent: "", innerHTML: "",
    classList: { toggle() {} }, setAttribute() {}, closest() { return this; },
    // AudioPanel.addEventListener on #pm-audio so SettingsNav can keep its
    // own onclick (the door opens the MUSIC page). This harness never clicks
    // that door — a no-op is enough to let create() finish.
    addEventListener() {},
  });
  const $ = (id) => {
    if (!nodes.has(id)) nodes.set(id, element());
    return nodes.get(id);
  };
  const calls = [];
  const writes = new Map();
  // The panel's picks are setting rows (js/ui/setting-row.js). This harness has
  // no DOM, so a two-method stand-in records each row's read/write pair by id;
  // the tests below drive a pick through `wired.get(id).write(v)`.
  const wired = new Map();
  const SettingRow = { wire(id, o) { wired.set(id, o); return null; }, paint() {}, optionDisabled() {}, disable() {}, labels: (l) => l.map((v) => [v, v]) };
  const GameAudio = {
    init() { calls.push("init"); },
    setEnabled(v) { calls.push(`enabled:${v}`); },
    setMusicEnabled(v) { calls.push(`music:${v}`); },
    setSfxEnabled(v) { calls.push(`sfx:${v}`); },
    setUiEnabled(v) { calls.push(`ui:${v}`); },
    setMusicVolume(v) { return v; }, setSfxVolume(v) { return v; },
    startMusic(v) { calls.push(`start:${v}`); },
    stopMusic() { calls.push("stopMusic"); }, stopEngine() { calls.push("stopEngine"); },
    stopRain() { calls.push("stopRain"); }, startEngine() { calls.push("startEngine"); },
    startRain() { calls.push("startRain"); },
    sourceCounts() { return { builtin: 3, user: 0 }; }, musicSource() { return "all"; },
    setMusicSource(v) { return v; }, trackName() { return ""; },
    uiTick() {}, skipTrack() {}, prevTrack() {},
    // ENGINE TONE: the panel reads the live profile/tune/layers back from the
    // engine on every sync rather than keeping a second copy, so these are part
    // of the contract init() depends on. Shapes mirror js/audio/engine.js;
    // tests/unit/audio-tune.test.mjs is what holds the two in step.
    profile() { return "team"; }, setProfile(v) { return v; },
    tune() { return { pitch: 1, detune: 1, revRange: 1, brightness: 1, whine: 1, sub: 1, limiter: 1 }; },
    setTune(v) { return v; },
    layers() { return { whine: true, harvest: true, ers: true, wind: true, limiter: true, screech: true }; },
    setLayer(k, v) { return v; },
    // The granular (PSOLA) core switch: AudioPanel.init() restores it, and the
    // panel reads its live state back on every sync.
    granular() { return { on: true, ready: false, active: false, period: 0 }; },
    setGranular(v) { return v; },
    grain() { return { on: true, ready: false, active: false, period: 0 }; }, setGrain(v) { return v; },
    // TEAM RADIO FX. create() restores the stored level before any panel is
    // opened — radioSting is reachable from showAnnounce long before that —
    // so a stub without it takes the whole panel down at construction.
    setRadioFx(v) { return v; }, radioFxLevel() { return 1; },
  };
  const G = {
    $, els: { soundbtn: $("soundbtn") },
    store: {
      get(_key, fallback) { return fallback; },
      set(key, value) { writes.set(key, value); },
    },
    soundOn: false, musicEnabled: true, state: "menu",
  };
  const voices = [{ name: "First", lang: "en-GB" }], tunes = {};
  let recorded = true;
  const makeNode = (tag) => {
    const e = element(); e.tagName = tag; e.children = [];
    e.appendChild = child => { e.children.push(child); return child; };
    e.append = (...children) => children.forEach(e.appendChild);
    e.removeChild = child => { e.children.splice(e.children.indexOf(child), 1); };
    Object.defineProperty(e, "lastChild", {get: () => e.children.at(-1)});
    Object.defineProperty(e, "id", {set: id => nodes.set(id, e)});
    e.querySelectorAll = () => e.children.flatMap(c => [c, ...(c.querySelectorAll ? c.querySelectorAll() : [])]).filter(c => ['select','input','button'].includes(c.tagName));
    return e;
  };
  const extras = voiceUI ? {
    document: { createElement: makeNode, createTextNode: textContent => ({textContent}) },
    RadioVoice: {PITCH_MIN:.5,PITCH_MAX:1.6,RATE_MIN:.6,RATE_MAX:1.35},
  } : {};
  if (voiceUI) {
    for (const id of ['as-voices','as-ann-voice']) { const host = makeNode('div'); host.appendChild(makeNode('p')); nodes.set(id,host); }
    G.radio = { available:()=>true, voiceList:()=>voices, tuneFor:ch=>({name:'',pitch:1,rate:1,...tunes[ch]}),
      setTune:(ch,patch)=>{tunes[ch]={...tunes[ch],...patch};}, setPackOn:v=>{recorded=v;}, packOn:()=>recorded,
      recordedVoices:()=>[{id:"local",name:"Local"}], recordedVoice:()=>"local",
      setEnabled(){}, unlock(){}, stop(){}, setVolume:v=>v, preview:ch=>{calls.push('preview:'+ch);} };
    G.announcer = {available:()=>true,enabled:()=>false,stop(){},setEnabled(){},sample(){calls.push('ann-sample');}};
  }
  const sandbox = { GameAudio, SettingRow, Log: { info() {} }, ...extras };
  seedGameAudioSignalBridge(sandbox);
  const context = vm.createContext(sandbox);
  seedDom(context);   // the closed-fold summaries paint through Dom.paintFold
  vm.runInContext(audioPanelToneSource, context, { filename: absSrc("js/audio/panel-tone.js") });
  vm.runInContext(`${audioPanelSource}\nglobalThis.__panel = AudioPanel;`, context,
    { filename: absSrc("js/audio/panel.js") });
  return { panel: context.__panel.create(G), G, nodes, calls, writes, wired, voices, tunes, GameAudio };
}

test("audio boot restore keeps saved master sound off when music is on", () => {
  const { panel, G, calls, writes } = audioPanelHarness();
  panel.init();

  assert.equal(G.soundOn, false);
  assert.equal(G.musicEnabled, true);
  assert.equal(writes.get("sound"), false);
  assert.equal(writes.get("music"), true);
  assert.equal(calls.includes("init"), false);
  assert.equal(calls.includes("start:-1"), false);
});

test("the sound button unlocks WebAudio synchronously after enabling its master", () => {
  const { panel, G, nodes, calls } = audioPanelHarness();
  panel.init();
  calls.length = 0;

  nodes.get("soundbtn").onclick();

  assert.equal(G.soundOn, true);
  assert.deepEqual(calls.slice(0, 3), ["enabled:true", "init", "start:-1"]);
});

test("master sound off cancels pending announcements and every recorded channel", () => {
  const { panel, G, nodes, calls } = audioPanelHarness(); panel.init();
  G.radio = { available: () => false, packOn: () => true,
    stop: () => calls.push("radio-stop"), pack: { stop: () => calls.push("pack-stop") } };
  G.announcer = { available: () => false, enabled: () => false, stop: () => calls.push("ann-stop") };
  G.soundOn = true; calls.length = 0;
  nodes.get("soundbtn").onclick();
  assert.equal(G.soundOn, false);
  assert.ok(calls.includes("radio-stop"));
  assert.ok(calls.includes("ann-stop"));
  assert.ok(calls.includes("pack-stop"));
});

// Clean-room fix 46: SOUND ON is the label before any audio exists, so the first
// press must unlock and stay on, not mute and save the mute.
test("the first SOUND ON press before audio has played unlocks instead of muting", () => {
  for (const ctx of [null, { state: "suspended", currentTime: 0 }, { state: "running", currentTime: 0.05 }]) {
    const { panel, G, nodes, writes, GameAudio } = audioPanelHarness(); panel.init();
    GameAudio.context = () => ctx;
    {
      G.soundOn = true;
      nodes.get("soundbtn").onclick();
      assert.equal(G.soundOn, true, JSON.stringify(ctx));
      assert.notEqual(writes.get("sound"), false, "no mute is saved");
      if (ctx) { ctx.state = "running"; ctx.currentTime = 5; }
      if (ctx) { nodes.get("soundbtn").onclick(); assert.equal(G.soundOn, false, "once audio has played, a press mutes"); }
    }
  }
});

test("music and SFX enable clicks also unlock a saved-off master synchronously", () => {
  for (const id of ["as-music", "as-sound"]) {
    const { panel, G, wired, calls } = audioPanelHarness();
    panel.init();
    calls.length = 0;

    wired.get(id).write("on");

    assert.equal(G.soundOn, true, `${id} should lift the master`);
    assert.deepEqual(calls.slice(0, 2), ["enabled:true", "init"],
      `${id} should enable before synchronously unlocking WebAudio`);
  }
});

test("MENU SOUNDS row persists apex26.menuSfx and gates the engine's ui blips", () => {
  const { panel, wired, calls } = audioPanelHarness();
  panel.init();
  assert.ok(calls.includes("ui:true"), "boot restores the saved (default ON) switch");
  calls.length = 0;
  wired.get("as-ui").write("off");
  assert.equal(wired.get("as-ui").read(), "off");
  assert.ok(calls.includes("ui:false"));
});

test("a stopped QR attempt disposes a camera stream that arrives late", async () => {
  const media = deferred(), requested = deferred();
  let intervals = 0;
  const track = { stops: 0, stop() { this.stops++; } };
  const context = vm.createContext({
    navigator: { mediaDevices: { getUserMedia: () => { requested.resolve(); return media.promise; } } },
    document: {
      createElement: () => ({ width: 0, height: 0, getContext: () => ({}) }),
      head: { appendChild() {} },
    },
    jsQR() {},
    setInterval() { intervals++; return intervals; },
    clearInterval() {},
  });
  seedLog(context);
  vm.runInContext(scanSource + ";globalThis.__scan=NetScan", context);
  const scanner = context.__scan.create();
  const video = { srcObject: null, setAttribute() {}, play: () => Promise.resolve() };
  const started = scanner.start(video, () => {});
  await requested.promise;
  scanner.stop();
  media.resolve({ getTracks: () => [track] });

  assert.equal((await started).error, "cancelled");
  assert.equal(scanner.active(), false);
  assert.equal(track.stops, 1);
  assert.equal(video.srcObject, null);
  assert.equal(intervals, 0);
});

test("a canceled QR attempt cannot arm an interval after video.play settles", async () => {
  const playing = deferred(), playEntered = deferred();
  let intervals = 0;
  const track = { stops: 0, stop() { this.stops++; } };
  const context = vm.createContext({
    navigator: { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [track] }) } },
    document: {
      createElement: () => ({ width: 0, height: 0, getContext: () => ({}) }),
      head: { appendChild() {} },
    },
    jsQR() {}, setInterval() { intervals++; return intervals; }, clearInterval() {},
  });
  seedLog(context);
  vm.runInContext(scanSource + ";globalThis.__scan=NetScan", context);
  const scanner = context.__scan.create();
  const started = scanner.start({ srcObject: null, setAttribute() {}, play: () => { playEntered.resolve(); return playing.promise; } }, () => {});
  await playEntered.promise;
  scanner.stop();
  playing.resolve();

  assert.equal((await started).error, "cancelled");
  assert.equal(track.stops, 1);
  assert.equal(intervals, 0);
});

test("a decoder that loads without registering is retried", async () => {
  const scripts = [], appended = [deferred(), deferred()];
  const context = vm.createContext({
    navigator: { mediaDevices: { getUserMedia: () => Promise.reject(new Error("unused")) } },
    document: {
      createElement(tag) { const out = {}; if (tag === "script") scripts.push(out); return out; },
      head: { appendChild() { appended[scripts.length - 1].resolve(); } },
    },
    setInterval, clearInterval,
  });
  seedLog(context);
  vm.runInContext(scanSource + ";globalThis.__scan=NetScan", context);
  const scanner = context.__scan.create();
  const first = scanner.start({}, () => {});
  await appended[0].promise;
  scripts[0].onload();
  assert.equal((await first).error, "no_decoder");
  const second = scanner.start({}, () => {});
  await appended[1].promise;
  assert.equal(scripts.length, 2);
  scripts[1].onload();
  assert.equal((await second).error, "no_decoder");
});

test("failed QR decoder retries leave no scripts attached and can recover", async () => {
  const attached = new Set();
  let loads = 0, cameraRequests = 0;
  const context = vm.createContext({
    navigator: { mediaDevices: { async getUserMedia() { cameraRequests++; throw new Error("no camera"); } } },
    document: {
      createElement() { return { remove() { attached.delete(this); } }; },
      head: { appendChild(script) {
        attached.add(script);
        loads++;
        queueMicrotask(() => {
          if (loads === 33) context.jsQR = () => null;
          if (loads % 2 === 0) script.onerror();
          else script.onload();
        });
      } },
    },
    setInterval, clearInterval,
  });
  seedLog(context);
  vm.runInContext(scanSource + ";globalThis.__scan=NetScan", context, { filename: absSrc("js/net/scan.js") });
  for (let i = 0; i < 32; i++) {
    const result = await context.__scan.create().start({}, () => {});
    assert.equal(result.error, "no_decoder");
  }
  assert.equal(loads, 32);
  assert.equal(attached.size, 0);
  assert.equal(cameraRequests, 0);
  await context.__scan.create().start({}, () => {});
  assert.equal(cameraRequests, 1);
});

test("an IndexedDB open that succeeds after timeout closes its orphan handle", async () => {
  let request;
  const timers = [];
  const context = vm.createContext({
    window: null,
    document: { readyState: "loading", addEventListener() {}, getElementById: () => null },
    indexedDB: { open() { request = {}; return request; } },
    setTimeout(fn) { timers.push(fn); return timers.length; }, clearTimeout() {},
    URL: { createObjectURL() {}, revokeObjectURL() {} }, Map,
  });
  context.window = context;
  seedGameAudioSignalBridge(context);
  seedLog(context);
  vm.runInContext(musicSource, context);
  const init = context.MusicLib.init();
  timers.shift()();
  await init;
  const db = { closes: 0, close() { this.closes++; }, objectStoreNames: { contains: () => true } };
  request.result = db;
  request.onsuccess();

  assert.equal(db.closes, 1);
  assert.equal(context.MusicLib._test.available(), false);
});

function musicLibraryFixture({ failReads = 0, failWrites = 0, deferWrites = false } = {}) {
  let loseWrites = 0, requestError = false, down = false;
  const rows = [], connections = [], pending = [], playlist = new Map(), revoked = [];
  let reads = 0, urlCount = 0, nextId = 1;
  const context = vm.createContext({
    document: { readyState: "loading", addEventListener() {}, getElementById: () => null },
    indexedDB: { open() {
      const request = {};
      if (down) { queueMicrotask(() => request.onerror()); return request; }
      const db = { closed: false, close() { this.closed = true; }, transaction(_store, mode) {
        if (this.closed) throw Object.assign(new Error("closed connection"), { name: "InvalidStateError" });
        const transaction = {};
        transaction.objectStore = () => ({
          getAll() {
            const result = {}; reads++;
            queueMicrotask(() => {
              if (failReads-- > 0) { result.error = new Error("temporary read failure"); result.onerror(); }
              else { result.result = rows.slice(); result.onsuccess(); }
            });
            return result;
          },
          add(record) {
            const result = {};
            const finish = () => {
              if (loseWrites-- > 0) {
                db.closed = true;
                const error = Object.assign(new Error("Connection to Indexed Database server lost. Refresh the page to try again."), { name: "UnknownError" });
                if (requestError) {
                  result.error = error;
                  transaction.onerror?.(); // the request error bubbles before the transaction aborts
                }
                transaction.error = error;
                transaction.onabort(); return;
              }
              if (failWrites-- > 0) {
                transaction.error = Object.assign(new Error("quota exceeded"), { name: "QuotaExceededError" });
                transaction.onabort(); return;
              }
              const id = nextId++; rows.push({ ...record, id });
              result.result = id; result.onsuccess(); transaction.oncomplete();
            };
            if (deferWrites) pending.push(finish); else queueMicrotask(finish);
            return result;
          },
          delete(id) {
            const result = {};
            queueMicrotask(() => {
              const i = rows.findIndex((r) => r.id === id);
              if (i >= 0) rows.splice(i, 1);
              result.onsuccess(); transaction.oncomplete();
            });
            return result;
          },
          clear() {
            const result = {};
            queueMicrotask(() => { rows.length = 0; result.onsuccess(); transaction.oncomplete(); });
            return result;
          },
        });
        assert.ok(mode === "readonly" || mode === "readwrite");
        return transaction;
      } };
      connections.push(db);
      queueMicrotask(() => { request.result = db; request.onsuccess(); });
      return request;
    } },
    GameAudio: {
      addTracks(entries) { for (const entry of entries) if (!playlist.has(entry.id)) playlist.set(entry.id, entry); },
      removeTrack(id) { playlist.delete(id); },
      tracks: () => [...playlist.values()],
    },
    URL: { createObjectURL: () => `blob:music-${++urlCount}`, revokeObjectURL: (url) => revoked.push(url) },
    setTimeout, clearTimeout,
  });
  context.window = context;
  seedGameAudioSignalBridge(context);
  seedLog(context);
  vm.runInContext(musicSource, context);
  return { lib: context.MusicLib, rows, connections, pending, playlist, revoked, reads: () => reads, urls: () => urlCount,
    loseWrite(bubbles = false) { loseWrites = 1; requestError = bubbles; }, down(on) { down = on; },
    wipe() { rows.length = 0; nextId = 1; } };
}

test("music imports serialize across calls until their transactions commit", async () => {
  const f = musicLibraryFixture({ deferWrites: true });
  await f.lib.init();
  const file = { name: "My_song.mp3", type: "audio/mpeg", size: 123 };
  const first = f.lib.add([file]), second = f.lib.add([file]);
  await new Promise(setImmediate);
  assert.equal(f.pending.length, 1, "only the first cross-call write may start before commit");
  assert.equal(f.lib._test.count(), 0, "pending writes are not reported as persisted tracks");
  f.pending.shift()();
  const results = await Promise.all([first, second]);
  assert.equal(results[0].added, 1); assert.equal(results[1].added, 0); assert.equal(results[1].skipped, 1);
  assert.equal(f.rows.length, 1); assert.equal(f.lib._test.count(), 1); assert.equal(f.playlist.size, 1); assert.equal(f.urls(), 1);
});

test("music library retries a failed initial read and restores saved tracks", async () => {
  const f = musicLibraryFixture({ failReads: 1 });
  f.rows.push({ id: 7, name: "Saved music", size: 123, added: 1, blob: {} });
  await f.lib.init();
  assert.equal(f.lib._test.available(), false, "read failure must not masquerade as an empty working library");
  assert.equal(f.lib._test.count(), 0);
  const restored = await f.lib.list();
  assert.equal(f.reads(), 2); assert.equal(restored.length, 1); assert.equal(restored[0].name, "Saved music");
  assert.equal(f.lib._test.available(), true); assert.equal(f.playlist.size, 1);
});

test("a successful empty music library stays available and does not reread on every panel entry", async () => {
  const f = musicLibraryFixture();
  await f.lib.init();
  assert.equal((await f.lib.list()).length, 0);
  await f.lib.init();
  assert.equal(f.lib._test.available(), true); assert.equal(f.reads(), 1); assert.equal(f.connections.length, 1);
});

test("a quota-aborted music import releases its duplicate reservation for a queued retry", async () => {
  const f = musicLibraryFixture({ failWrites: 1 });
  const file = { name: "Retry.mp3", type: "audio/mpeg", size: 123 };
  const [failed, recovered] = await Promise.all([f.lib.add([file]), f.lib.add([file])]);
  assert.equal(failed.added, 0); assert.equal(failed.skipped, 1);
  assert.equal(failed.errors[0], "Retry.mp3: no room left in this browser's storage");
  assert.equal(recovered.added, 1); assert.equal(recovered.skipped, 0);
  assert.equal(f.rows.length, 1); assert.equal(f.lib._test.count(), 1); assert.equal(f.urls(), 1); assert.equal(f.playlist.size, 1);
});

// #4997 — iOS WebKit drops the connection behind a suspended Home Screen app,
// usually without a close event (WebKit bugs 273827, 277615).
test("music library reopens after iOS drops the connection: close event, silent InvalidStateError, UnknownError abort", async () => {
  const drops = {
    "close event": (f) => { f.connections[0].closed = true; f.connections[0].onclose(); },
    "silent drop": (f) => { f.connections[0].closed = true; },
    "UnknownError abort": (f) => f.loseWrite(),
    "UnknownError request then abort": (f) => f.loseWrite(true),
  };
  for (const [label, drop] of Object.entries(drops)) {
    const f = musicLibraryFixture(); await f.lib.init();
    assert.equal((await f.lib.add([{ name: "Before.mp3", type: "audio/mpeg", size: 100 }])).added, 1);
    drop(f);
    assert.equal(f.lib._test.available(), true, label + ": the saved library is still there");
    assert.equal(f.lib._test.count(), 1, label + ": loaded tracks stay listed");
    const result = await f.lib.add([{ name: "After.mp3", type: "audio/mpeg", size: 200 }]);
    assert.equal(result.added, 1, label + ": " + result.errors.join(" "));
    assert.equal(f.connections.length, 2, label + ": one fresh connection, the dead one is never reused");
    assert.equal(f.rows.length, 2, label + ": exactly one copy is written"); assert.equal(f.playlist.size, 2, label);
    assert.equal(f.lib._test.available(), true, label);
  }
});

test("music library says why an upload failed while storage cannot be reopened, then recovers without a reload", async () => {
  const f = musicLibraryFixture(); await f.lib.init();
  await f.lib.add([{ name: "Before.mp3", type: "audio/mpeg", size: 100 }]);
  f.connections[0].closed = true; f.down(true);
  const failed = await f.lib.add([{ name: "Lost.mp3", type: "audio/mpeg", size: 200 }]);
  assert.equal(failed.added, 0); assert.equal(failed.skipped, 1);
  assert.equal(failed.errors[0], "Lost.mp3 could not be saved: storage was disconnected. Close and reopen the app, then try again");
  assert.equal(f.lib._test.available(), false); assert.equal(f.lib._test.count(), 1, "the loaded track stays in the list");
  f.down(false);
  const recovered = await f.lib.add([{ name: "Lost.mp3", type: "audio/mpeg", size: 200 }]);
  assert.equal(recovered.added, 1, recovered.errors.join(" "));
  assert.equal(f.lib._test.available(), true); assert.equal(f.rows.length, 2); assert.equal(f.lib._test.count(), 2);
});

test("music library re-reads after a close so a cleared store can take the same file again (#14979)", async () => {
  const f = musicLibraryFixture(); await f.lib.init();
  const oldFile = { name: "old.mp3", type: "audio/mpeg", size: 100 };
  assert.equal((await f.lib.add([oldFile])).added, 1);
  const oldUrl = [...f.playlist.values()][0].url;
  f.wipe();
  f.connections[0].closed = true; f.connections[0].onclose();
  assert.equal(f.lib._test.count(), 1, "close itself must not wipe a library iOS may still hold");
  const again = await f.lib.add([oldFile]);
  assert.equal(again.added, 1, again.errors.join(" ") || "re-adding a deleted file must write a new row");
  assert.equal(f.rows.length, 1);
  const fresh = await f.lib.add([{ name: "new.mp3", type: "audio/mpeg", size: 200 }]);
  assert.equal(fresh.added, 1, fresh.errors.join(" "));
  assert.equal(f.rows.length, 2);
  assert.equal(f.lib._test.count(), 2);
  const urls = [...f.playlist.values()].map((t) => t.url);
  assert.equal(new Set(urls).size, 2, "the new file must not reuse the stale object URL");
  assert.equal(f.playlist.size, 2);
  assert.notEqual([...f.playlist.values()].find((t) => t.name === "new").url, oldUrl);
});

test("music library invalidates a version-changed connection and reopens for the next import", async () => {
  const f = musicLibraryFixture(); await f.lib.init();
  f.connections[0].onversionchange();
  assert.equal(f.connections[0].closed, true);
  assert.equal(f.lib._test.available(), false, "a closed handle is unavailable until reopen succeeds");
  const result = await f.lib.add([{ name: "Recovered.mp3", type: "audio/mpeg", size: 123 }]);
  assert.equal(f.connections.length, 2); assert.equal(result.added, 1); assert.equal(result.errors.length, 0);
  assert.equal(f.lib._test.available(), true); assert.equal(f.rows.length, 1); assert.equal(f.playlist.size, 1);
});

test("a timed-out API fetch releases the shared queue", async () => {
  const timers = [];
  const calls = [];
  const context = vm.createContext({
    fetch(url) {
      calls.push(url);
      if (calls.length === 1) return new Promise(() => {});
      return Promise.resolve(new Response("[]", { status: 200 }));
    },
    AbortController, Response,
    localStorage: { length: 0, getItem: () => null, setItem() {}, key: () => null, removeItem() {} },
    Date,
    setTimeout(fn) { timers.push(fn); return timers.length; }, clearTimeout() {},
  });
  seedLog(context);
  vm.runInContext(apiSource + ";globalThis.__api=F1API", context);
  const first = context.__api.weather(1, 0).catch((e) => e);
  const second = context.__api.sessionPositions(1);
  for (let i = 0; i < 4; i++) await Promise.resolve();
  assert.equal(calls.length, 1);
  timers.shift()(); // fetch deadline
  const firstError = await first;
  await new Promise((resolve) => setImmediate(resolve));
  // The minimum-gap timer may be present after the timeout releases the queue.
  while (calls.length < 2 && timers.length) {
    timers.shift()();
    await new Promise((resolve) => setImmediate(resolve));
  }

  assert.equal(firstError.message, "Request timed out for https://api.openf1.org/v1/weather?session_key=1");
  assert.equal(calls.length, 2);
  await second;
});

test("a response whose BODY stalls still times out and releases the queue", async () => {
  // 2026-09-24: the deadline covered only the headers; res.json() ran after the
  // race settled, so a body stalled mid-transfer hung the queue for the session.
  const timers = [];
  const calls = [];
  const context = vm.createContext({
    fetch(url) {
      calls.push(url);
      if (calls.length === 1) return Promise.resolve({ ok: true, status: 200, json: () => new Promise(() => {}) });
      return Promise.resolve(new Response("[]", { status: 200 }));
    },
    AbortController, Response,
    localStorage: { length: 0, getItem: () => null, setItem() {}, key: () => null, removeItem() {} },
    Date,
    setTimeout(fn) { timers.push(fn); return timers.length; }, clearTimeout() {},
  });
  seedLog(context);
  vm.runInContext(apiSource + ";globalThis.__api=F1API", context);
  const first = context.__api.weather(1, 0).catch((e) => e);
  const second = context.__api.sessionPositions(1);
  for (let i = 0; i < 4; i++) await Promise.resolve();
  assert.equal(calls.length, 1);
  timers.shift()(); // fetch deadline, with the body still unread
  const firstError = await first;
  await new Promise((resolve) => setImmediate(resolve));
  while (calls.length < 2 && timers.length) {
    timers.shift()();
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.equal(firstError.message, "Request timed out for https://api.openf1.org/v1/weather?session_key=1", "a stalled body is a timeout, not a hang");
  assert.equal(calls.length, 2, "the next request is not stuck behind it");
  await second;
});

test("API auth failures never fall back to stale cached data", async () => {
  const url = "https://api.openf1.org/v1/weather?session_key=7";
  const key = "apex26.api." + url;
  const stale = JSON.stringify({ t: 1, data: [{ rainfall: 99 }] });
  const context = vm.createContext({
    fetch: async () => ({
      ok: false, status: 403,
      headers: { get: () => null },
      text: async () => JSON.stringify({ detail: "Not authenticated" }),
    }),
    AbortController,
    localStorage: {
      length: 1,
      getItem: (k) => k === key ? stale : null,
      setItem() {}, key: () => key, removeItem() {},
    },
    Log: { warn() {} }, Date, setTimeout, clearTimeout,
  });
  vm.runInContext(apiSource + ";globalThis.__api=F1API", context);

  await assert.rejects(context.__api.weather(7, 0), (err) => {
    assert.equal(err.status, 403);
    assert.equal(err.message, "Not authenticated");
    return true;
  });
});

function dataApiHarness(responses, initial = new Map()) {
  const calls = [], sets = [];
  let keyCalls = 0, now = Date.parse("2026-07-26T14:45:00Z");
  class ClockDate extends Date { static now() { now += 1000; return now; } }
  const storage = {
    get length() { return initial.size; },
    key(i) { keyCalls++; return [...initial.keys()][i] ?? null; },
    getItem(k) { return initial.has(k) ? initial.get(k) : null; },
    setItem(k, v) { initial.set(k, String(v)); sets.push(k); },
    removeItem(k) { initial.delete(k); },
  };
  const context = vm.createContext({
    console, Date: ClockDate, Map, Set, Object, Array, JSON, Math, Number,
    isFinite, parseFloat, encodeURIComponent, AbortController,
    setTimeout, clearTimeout, localStorage: storage,
    fetch: async (url) => {
      calls.push(String(url));
      const body = responses.shift();
      return { ok: true, status: 200, headers: { get: () => null }, json: async () => body };
    },
  });
  seedLog(context);
  vm.runInContext(apiSource + ";globalThis.__api=F1API", context);
  return { api: context.__api, calls, sets, keyCalls: () => keyCalls };
}

// LIVE orders cursors by the real F1API.isoMicros (api.js loads first, #11523 H2).
function apiIsoMicros() {
  const context = vm.createContext({ console, Date, AbortController, setTimeout, clearTimeout,
    localStorage: { length: 0, getItem: () => null, setItem() {}, key: () => null, removeItem() {} } });
  seedLog(context);
  vm.runInContext(apiSource + ";globalThis.__api=F1API", context, { filename: absSrc("js/data/api.js") });
  return context.__api.isoMicros;
}

function liveMergeHelpers() {
  const context = vm.createContext({ console, Map, Object, Array, Date, F1API: { isoMicros: apiIsoMicros() } });
  vm.runInContext(liveSource + ";globalThis.__live=DataLive", context);
  return context.__live;
}

test("LIVE labels sessions as upcoming, live, or completed", () => {
  const live = liveMergeHelpers();
  const now = Date.parse("2026-09-18T12:00:00Z");
  assert.equal(live._sessionStatus({ type: "Race", dateStart: "2026-09-18T14:00:00Z" }, now), "UPCOMING");
  assert.equal(live._sessionStatus({ type: "Race", dateStart: "2026-09-18T10:00:00Z" }, now), "LIVE");
  assert.equal(live._sessionStatus({ type: "Race", dateStart: "2026-09-13T10:00:00Z" }, now), "COMPLETED");
});

test("LIVE session time copy agrees with the status badge", () => {
  const live = liveMergeHelpers();
  const meta = { dateStart: "2026-09-18T10:00:00Z" };
  const fmt = (value) => `[${value}]`;
  // `now` is pinned to the fixture's year: off it, the label rightly appends ", 2026" (#13198).
  const sameDay = Date.parse("2026-09-18T12:00:00Z");
  assert.equal(live._sessionTimeLabel(meta, "UPCOMING", fmt, sameDay), "Starts [2026-09-18T10:00:00Z]");
  assert.equal(live._sessionTimeLabel(meta, "LIVE", fmt, sameDay), "Started [2026-09-18T10:00:00Z]");
  assert.equal(live._sessionTimeLabel(meta, "COMPLETED", fmt, sameDay), "Started [2026-09-18T10:00:00Z]");
  assert.equal(live._sessionTimeLabel({}, "COMPLETED", fmt, sameDay), "");
  // Hunt #5694 I2: a session from another year names its year.
  const now = Date.parse("2026-11-18T12:00:00Z");
  assert.equal(live._sessionTimeLabel({ dateStart: "2023-11-26T13:00:00Z" }, "COMPLETED", fmt, now), "Started [2023-11-26T13:00:00Z], 2023");
  assert.equal(live._sessionTimeLabel({ dateStart: "2026-11-01T13:00:00Z" }, "COMPLETED", fmt, now), "Started [2026-11-01T13:00:00Z]");
});

test("LIVE split panes can shrink without creating modal-wide horizontal overflow", () => {
  for (const selector of [".dh-split", ".dh-split-L", ".dh-split-R"]) {
    const block = dataCss.match(new RegExp(selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s*\\{([^}]*)\\}", "s"));
    assert.ok(block, `${selector} CSS block exists`);
    assert.match(block[1], /min-width:\s*0/, `${selector} must be allowed to shrink inside the modal`);
  }
});

test("LIVE completed badge has a distinct muted treatment", () => {
  const block = dataCss.match(/\.dh-live-state\[data-state="completed"\]\s*\{([^}]*)\}/s);
  assert.ok(block, "completed state has its own CSS block");
  assert.match(block[1], /color:\s*var\(--dim\)/);
  assert.match(block[1], /background:/);
});

test("mergeIntervalBatch ignores values:null and never writes meta keys into gaps", () => {
  const live = liveMergeHelpers();
  const state = { intervals: { 44: 1.2 }, intervalCursor: "2026-10-04T13:00:00Z" };
  live._mergeIntervalBatch(state, { values: null, cursor: "2026-10-04T13:00:01Z" });
  assert.deepEqual(state.intervals, { 44: 1.2 }, "prior gaps survive a null values batch");
  assert.equal(state.intervalCursor, "2026-10-04T13:00:01Z", "cursor still advances");
  assert.equal(state.intervals.values, undefined);
  assert.equal(state.intervals.cursor, undefined);

  live._mergeIntervalBatch(state, { values: { 4: 0.5 }, cursor: "2026-10-04T13:00:02Z" });
  assert.equal(state.intervals[4], 0.5);
  assert.equal(state.intervals[44], 1.2);

  // Snapshot shape from sessionIntervals(): a plain number map, no values wrapper on merge input.
  const plain = { intervals: {}, intervalCursor: null };
  live._mergeIntervalBatch(plain, { 44: 0, 4: 1.1 });
  assert.deepEqual(plain.intervals, { 44: 0, 4: 1.1 });
});

test("LIVE position/interval requests use watermarks and never touch localStorage", async () => {
  const h = dataApiHarness([
    [
      { driver_number: 44, position: 1, date: "2026-07-26T14:44:00Z" },
      { driver_number: 4, position: 2, date: "2026-07-26T14:44:00Z" },
    ],
    [{ driver_number: 4, position: 1, date: "2026-07-26T14:44:30Z" }],
    [{ driver_number: 44, gap_to_leader: 0, date: "2026-07-26T14:44:30Z" }],
  ]);
  const live = liveMergeHelpers();
  const state = { positionCursor: null, intervalCursor: null, positions: new Map(), intervals: {} };

  const first = await h.api.livePositions(999, null);
  assert.equal(first.cursor, "2026-07-26T14:44:00Z");
  live._mergePositionBatch(state, first);
  const delta = await h.api.livePositions(999, state.positionCursor);
  const merged = live._mergePositionBatch(state, delta);
  assert.deepEqual(Array.from(merged, (p) => [p.num, p.pos]).sort((a, b) => a[0] - b[0]), [[4, 1], [44, 1]],
    "a delta must update one driver without dropping unchanged drivers");
  const gaps = await h.api.liveIntervals(999, null);
  live._mergeIntervalBatch(state, gaps);

  assert.equal(h.calls[0], "https://api.openf1.org/v1/position?session_key=999");
  assert.equal(h.calls[1], "https://api.openf1.org/v1/position?session_key=999&date%3E=2026-07-26T14%3A44%3A00Z");
  assert.equal(state.positionCursor, "2026-07-26T14:44:30Z");
  assert.equal(state.intervals[44], 0);
  assert.deepEqual(h.sets, [], "LIVE history/deltas must remain memory-only");
});

test("snapshot and delta classification share row mapping while retaining their empty-response shapes", async () => {
  const older = "2026-07-26T14:43:00Z", newer = "2026-07-26T14:44:00Z";
  const positions = [
    { driver_number: 44, position: 3, date: older },
    { driver_number: 4, position: 2, date: newer },
    { driver_number: 44, position: 1, date: newer },
    { driver_number: 4, position: 4, date: older },
    { driver_number: 7, position: null, date: newer }
  ];
  const intervals = [
    { driver_number: 44, gap_to_leader: 0, date: newer },
    { driver_number: 4, gap_to_leader: " +1 LAP ", date: newer },
    { driver_number: 4, gap_to_leader: 3, date: older },
    // Austin 2026 race (session 11396) also emits "+2 LAPS". parseFloat of that
    // string is 2 — the same class of bug gapValue exists to stop for "+1 LAP".
    { driver_number: 7, gap_to_leader: "+2 LAPS", date: newer }
  ];
  const h = dataApiHarness([positions, positions, intervals, intervals, [], [], [], []]);
  const snapshot = await h.api.sessionPositions(7);
  const delta = await h.api.livePositions(7, older);
  assert.deepEqual(Array.from(snapshot.values, (row) => [row.num, row.pos]), [[44, 1], [4, 2], [7, null]]);
  assert.deepEqual(Array.from(delta.values, (row) => [row.num, row.pos]), Array.from(snapshot.values, (row) => [row.num, row.pos]));
  assert.equal(delta.cursor, newer);
  const gaps = await h.api.sessionIntervals(7);
  const gapDelta = await h.api.liveIntervals(7, older);
  assert.equal(gaps.values[4], "+1 LAP");
  assert.equal(gaps.values[7], "+2 LAPS");
  assert.equal(gapDelta.values[4], gaps.values[4]);
  assert.equal(gapDelta.values[7], gaps.values[7]);
  assert.equal(gapDelta.values[44], 0);
  assert.equal(gapDelta.cursor, newer);
  h.api.forgetSession(7, ["/position?", "/intervals?"]);
  assert.equal((await h.api.sessionPositions(7)).values.length, 0);
  assert.equal((await h.api.livePositions(7, newer)).values.length, 0);
  assert.equal(Object.keys((await h.api.sessionIntervals(7)).values).length, 0);
  assert.equal(h.api.positions, undefined, "#7313 R3: legacy positions() removed from F1API exports");
  assert.equal(h.api.intervals, undefined);
  const empty = await h.api.liveIntervals(7, newer);
  assert.equal(Object.keys(empty.values).length, 0);
  assert.equal(empty.cursor, null);
});

test("ordinary API writes sweep the cache at most once per five-minute window", async () => {
  const oldKey = "apex26.api.https://example.test/old";
  const entries = new Map([[oldKey, JSON.stringify({ t: Date.parse("2026-07-26T14:44:00Z"), data: [] })]]);
  const h = dataApiHarness([[], []], entries);
  await h.api.weather(1, 0);
  const afterFirst = h.keyCalls();
  await h.api.weather(2, 0);
  assert.equal(afterFirst, 1, "first write should perform one age sweep");
  assert.equal(h.keyCalls(), afterFirst, "second response in the same batch must not rescan storage");
});

test('voice volume and auditions remain available with automatic radio and announcer off', () => {
  const {G,nodes,wired,calls}=audioPanelHarness({voiceUI:true});
  G.soundOn=true; wired.get('as-radio').write('off');
  assert.equal(nodes.get('as-rvol').disabled,false);
  assert.equal(nodes.get('as-v-coach-test').disabled,false);
  assert.equal(nodes.get('as-v-announcer-test').disabled,false);
  nodes.get('as-v-coach-test').onclick(); assert.ok(calls.includes('preview:coach'));
});

function voiceChoices(select) {
  return select.children.flatMap(group => group.children).map(option => option.value);
}

test("race voice source controls the race selectors independently of the announcer", () => {
  const { G, nodes, wired, tunes } = audioPanelHarness({ voiceUI: true });
  G.soundOn = true;
  wired.get("as-radio").write("off");
  const announcer = nodes.get("as-v-announcer");
  announcer.value = "First";
  announcer.onchange();
  assert.equal(G.radio.packOn(), true);

  const channels = ["radio", "coach", "control"];
  for (const channel of channels) {
    assert.deepEqual(voiceChoices(nodes.get("as-v-" + channel)), ["recorded:local"]);
  }
  wired.get("as-rpack").write("sys");
  for (const channel of channels) {
    const select = nodes.get("as-v-" + channel);
    assert.ok(voiceChoices(select).includes("First"));
    assert.ok(!voiceChoices(select).includes("recorded:local"));
    select.value = "First";
    select.onchange();
    assert.equal(tunes[channel].name, "First");
    assert.equal(G.radio.packOn(), false);
  }
  wired.get("as-rpack").write("rec");
  assert.equal(G.radio.packOn(), true);
  assert.ok(voiceChoices(nodes.get("as-v-radio")).includes("recorded:local"));
  assert.ok(voiceChoices(nodes.get("as-v-announcer")).includes("First"));
});

test("same-size voice-list replacements refresh both settings selectors", () => {
  const { G, nodes, wired, voices } = audioPanelHarness({ voiceUI: true });
  G.soundOn = true;
  wired.get("as-rpack").write("sys");
  voices[0] = { name: "Replacement", lang: "en-GB" };
  wired.get("as-radio").write("off");
  for (const id of ["as-v-radio", "as-v-announcer"]) {
    assert.ok(voiceChoices(nodes.get(id)).includes("Replacement"), id);
  }
});

// W23 #4: the badge used a guessed length (race 4 h, others 2 h) though OpenF1
// sends date_end. The window is OpenF1's own: start − 30 min … end + 30 min.
test("LIVE badge window is date_start − 30 min to date_end + 30 min when date_end is known", () => {
  const live = liveMergeHelpers();
  const meta = { type: "Practice", dateStart: "2026-11-08T14:00:00Z", dateEnd: "2026-11-08T15:00:00Z" };
  const at = (iso) => live._sessionStatus(meta, Date.parse(iso));
  assert.equal(at("2026-11-08T13:29:00Z"), "UPCOMING");
  assert.equal(at("2026-11-08T13:31:00Z"), "LIVE", "OpenF1 locks out 30 min before the start");
  assert.equal(at("2026-11-08T15:29:00Z"), "LIVE");
  assert.equal(at("2026-11-08T15:31:00Z"), "COMPLETED", "a 1 h session is over at end + 30 min, not start + 2 h");
  const race = { type: "Race", dateStart: "2026-11-08T17:00:00Z", dateEnd: "2026-11-08T19:00:00Z" };
  assert.equal(live._sessionStatus(race, Date.parse("2026-11-08T19:45:00Z")), "COMPLETED", "not the 4 h guess");
  assert.equal(live._sessionTimeLabel(meta, "LIVE", (v) => v, Date.parse("2026-11-08T13:45:00Z")),
    "Starts 2026-11-08T14:00:00Z", "inside the pre-start window the time still reads Starts");
});

test("mapSession carries OpenF1's date_end", async () => {
  const h = dataApiHarness([[{ session_key: 11412, meeting_key: 1299, session_name: "Race", session_type: "Race",
    date_start: "2026-11-08T17:00:00+00:00", date_end: "2026-11-08T19:00:00+00:00", year: 2026 }]]);
  const s = await h.api.latestSession(0);
  assert.equal(s.dateEnd, "2026-11-08T19:00:00+00:00");
});

test("a COMPLETED session's first LIVE build reads the cached snapshots, and their cursor seeds the deltas", async () => {
  const older = "2026-07-26T14:43:00Z", newer = "2026-07-26T14:44:00Z";
  const h = dataApiHarness([
    [{ driver_number: 44, position: 1, date: older }, { driver_number: 4, position: 2, date: newer }],
    [{ driver_number: 44, gap_to_leader: 0, date: older }, { driver_number: 4, gap_to_leader: 1.5, date: newer }],
    [], [], [], [], [], [],   // weather (each build: an uncached delta), the published result, then the two position/interval deltas
  ]);
  const feedCalls = () => h.calls.filter((u) => !/\/(weather|session_result)\?/.test(u));
  const live = liveMergeHelpers();
  const state = { positionCursor: null, intervalCursor: null, positions: new Map(), intervals: {} };
  let feed = live._liveFeedRequests(h.api, 7, state, "COMPLETED");
  live._mergePositionBatch(state, await feed.position);
  live._mergeIntervalBatch(state, await feed.interval);
  await feed.weather;
  assert.equal(h.calls[0], "https://api.openf1.org/v1/position?session_key=7", "the snapshot URL (the cached reader)");
  assert.equal(h.calls[1], "https://api.openf1.org/v1/intervals?session_key=7");
  assert.equal(state.positionCursor, newer, "the snapshot seeds the position cursor");
  assert.equal(state.intervalCursor, newer, "the snapshot seeds the interval cursor");
  assert.equal(state.positions.size, 2);
  // A rebuild inside the TTL is served from the cache: no new download.
  const again = live._liveFeedRequests(h.api, 7, { positionCursor: null, intervalCursor: null }, "COMPLETED");
  await again.position; await again.interval; await again.weather;
  assert.equal(feedCalls().length, 2, "a second build of a finished session does not re-download the whole session");
  await again.result;
  assert.equal(h.calls.filter((u) => /\/session_result\?/.test(u)).length, 1, "nor its published result (#16042)");
  // Later refreshes are deltas from the seeded cursor.
  feed = live._liveFeedRequests(h.api, 7, state, "COMPLETED");
  await feed.position; await feed.interval; await feed.weather;
  assert.equal(feedCalls()[2], "https://api.openf1.org/v1/position?session_key=7&date%3E=2026-07-26T14%3A44%3A00Z");
  assert.equal(feedCalls()[3], "https://api.openf1.org/v1/intervals?session_key=7&date%3E=2026-07-26T14%3A44%3A00Z");
});

test("a LIVE (running) session never reads the cached snapshot", async () => {
  const h = dataApiHarness([[], [], []]);
  const live = liveMergeHelpers();
  const feed = live._liveFeedRequests(h.api, 8, { positionCursor: null, intervalCursor: null }, "LIVE");
  await feed.position; await feed.interval; await feed.weather;
  assert.deepEqual(h.sets, [], "delta reads stay uncached, weather included (#12554 A2)");
  assert.equal(h.calls.length, 3);
  assert.equal(h.calls[2], "https://api.openf1.org/v1/weather?session_key=8");
});

// #13719: a running session's first interval read is the last 90 s, not the whole
// session; positions post only on a change, so their first read stays whole.
test("#13719 a LIVE session's first interval read carries a 90 s date cursor", async () => {
  const h = dataApiHarness([[], [], [], [], [], []]);
  const live = liveMergeHelpers();
  const now = Date.parse("2026-07-26T14:44:00Z");
  const feed = live._liveFeedRequests(h.api, 8, { positionCursor: null, intervalCursor: null }, "LIVE", now);
  await feed.position; await feed.interval; await feed.weather;
  assert.equal(h.calls[1], "https://api.openf1.org/v1/intervals?session_key=8&date%3E=2026-07-26T14%3A42%3A30.000Z");
  assert.equal(h.calls[0], "https://api.openf1.org/v1/position?session_key=8", "positions are change-only: whole first read");
  // A re-entry 30 min after the last batch re-seeds the window, never replays the backlog.
  const old = "2026-07-26T14:10:00Z";
  const later = live._liveFeedRequests(h.api, 8, { positionCursor: old, intervalCursor: old,
    okAt: Date.parse(old) }, "LIVE", now);
  await later.position; await later.interval; await later.weather;
  assert.equal(h.calls[4], "https://api.openf1.org/v1/intervals?session_key=8&date%3E=2026-07-26T14%3A42%3A30.000Z");
  assert.equal(h.calls[3], "https://api.openf1.org/v1/position?session_key=8&date%3E=2026-07-26T14%3A10%3A00Z",
    "positions keep their cursor: change rows since it are few and needed");
});

// #6835 (#6544 r10): without date_end the LIVE badge missed OpenF1's 30 min pre-start window.
test("#6835 sessionStatus without date_end opens LIVE 30 min before the start", () => {
  const live = liveMergeHelpers();
  const start = Date.parse("2026-11-08T14:00:00Z");
  const meta = { type: "Practice", dateStart: new Date(start).toISOString() };
  assert.equal(live._sessionStatus(meta, start - 10 * 60e3), "LIVE");
  assert.equal(live._sessionStatus(meta, start - 31 * 60e3), "UPCOMING");
});
