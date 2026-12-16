// audio-ctx-lifecycle.test.mjs — characterization of the AudioContext lifecycle
// (#9575 m1): the activation-gesture table, the resume / rebuild transitions over
// a fake AudioContext (suspended → interrupted → running → closed), the
// output-device rebuild debounce and cap, and the ctxGen bumps. It pins the
// behaviour through GameAudio's public surface and the window listeners, and
// loads the audio sources from tools/manifest.cjs LAZY_AUDIO up to engine.js, so
// it passes unchanged before and after the lifecycle moves out of engine.js.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path"; import vm from "node:vm";
import { createRequire } from "node:module";
import { ROOT } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const { LAZY_AUDIO } = createRequire(import.meta.url)(path.join(ROOT, "tools/manifest.cjs"));
const AUDIO = LAZY_AUDIO.slice(0, LAZY_AUDIO.indexOf("js/audio/engine.js") + 1);
const SRC = ["js/core/mat4.js", "js/ui/platform-session.js", ...AUDIO]
  .map((file) => [file, fs.readFileSync(path.join(ROOT, file), "utf8").replace(/^const\b/gm, "var")]);

const param = (v) => ({ value: v, setTargetAtTime() {}, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, cancelScheduledValues() {} });

function boot(opts = {}) {
  const listeners = {}, deviceListeners = {}, contexts = [], timers = [];
  let clock = 100000, resumes = 0, interrupts = 0;
  const node = () => { const n = { connect: (t) => t, disconnect() {}, start() {}, stop() {}, buffer: null,
    gain: param(1), frequency: param(440), detune: param(0), Q: param(1), playbackRate: param(1), pan: param(0) }; return n; };
  function makeCtx(kind) {
    const ctx = { kind, currentTime: 0, state: opts.state || "suspended", sampleRate: 48000, destination: node(), onstatechange: null,
      createGain: node, createBiquadFilter: node, createOscillator: node, createWaveShaper: node, createBufferSource: node,
      createStereoPanner: node, createConvolver: node, createAnalyser: node,
      createDynamicsCompressor: () => Object.assign(node(), { threshold: param(0), knee: param(0), ratio: param(0), attack: param(0), release: param(0) }),
      createBuffer: (ch, len, sr) => ({ sampleRate: sr, length: len, duration: len / sr, numberOfChannels: ch, getChannelData: () => new Float32Array(len) }),
      decodeAudioData: () => {},
      // RESOLVED IS NOT RUNNING: the fake keeps its state, as WebKit does for "interrupted".
      resume: () => { resumes++; if (opts.resumeRuns) ctx.state = "running"; return Promise.resolve(); },
      suspend: () => { ctx.state = "suspended"; return Promise.resolve(); },
      close: () => { ctx.state = "closed"; return Promise.resolve(); } };
    contexts.push(ctx);
    return ctx;
  }
  const sb = { Math, console, Object, Array, Number, String, JSON, Map, Set, WeakMap, Promise, Error, parseFloat, parseInt, isFinite, Float32Array,
    Date: { now: () => clock },
    Log: { info() {}, warn() {}, debug() {}, error() {} },
    document: { addEventListener(type, fn) { listeners[type] = fn; }, hidden: false },
    addEventListener(type, fn) { listeners[type] = fn; }, removeEventListener() {},
    setTimeout: (fn, ms) => { timers.push({ fn, at: clock + (ms || 0) }); return timers.length; },
    clearTimeout: (id) => { if (id && timers[id - 1]) timers[id - 1].fn = null; },
    navigator: { userActivation: opts.userActivation || null,
      mediaDevices: { addEventListener(type, fn) { deviceListeners[type] = fn; }, removeEventListener() {} } },
    AudioContext: function () { return makeCtx("live"); },
    OfflineAudioContext: function () { const c = makeCtx("offline"); c.startRendering = () => Promise.resolve({}); return c; },
    fetch: () => new Promise(() => {}) };
  sb.window = sb;
  const v = vm.createContext(sb);
  for (const [file, code] of SRC) vm.runInContext(code, v, { filename: absSrc(file) });
  const A = vm.runInContext("GameAudio", v);
  A.onInterrupted(() => { interrupts++; });
  const advance = (ms) => {
    clock += ms;
    for (const t of timers) if (t.fn && t.at <= clock) { const f = t.fn; t.fn = null; f(); }
  };
  return { A, sb, listeners, contexts, resumes: () => resumes, interrupts: () => interrupts, advance,
    fireDevice: () => deviceListeners.devicechange && deviceListeners.devicechange() };
}
const flush = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r)); };

test("init builds one live context, bumps ctxGen once and wires the gesture listeners", () => {
  const { A, listeners, contexts, resumes } = boot();
  assert.equal(A.ctxGen(), 0);
  assert.equal(A.context(), null);
  A.init();
  assert.equal(contexts.length, 1);
  assert.equal(A.context(), contexts[0]);
  assert.equal(A.ctxGen(), 1);
  assert.equal(resumes(), 1, "a suspended context is resumed inside the creating gesture");
  for (const t of ["touchend", "pointerdown", "keydown", "visibilitychange"]) assert.equal(typeof listeners[t], "function", t);
  A.init();
  assert.equal(contexts.length, 1, "a second init reuses the context");
  assert.equal(A.ctxGen(), 1);
});

// [event, is an activation gesture]. A gesture that finds a resume from an earlier
// gesture still not running after 700 ms rebuilds the context; a non-gesture never does.
const GESTURES = [
  ["keydown Enter", { type: "keydown", key: "Enter", isTrusted: true }, true],
  ["keydown Escape", { type: "keydown", key: "Escape", isTrusted: true }, false],
  ["pointerdown mouse", { type: "pointerdown", pointerType: "mouse", isTrusted: true }, true],
  ["pointerdown touch", { type: "pointerdown", pointerType: "touch", isTrusted: true }, false],
  ["pointerup touch", { type: "pointerup", pointerType: "touch", isTrusted: true }, true],
  ["pointerup mouse", { type: "pointerup", pointerType: "mouse", isTrusted: true }, false],
  ["touchend", { type: "touchend", isTrusted: true }, true],
  ["click", { type: "click", isTrusted: true }, true],
  ["untrusted touchend", { type: "touchend", isTrusted: false }, false],
  ["no event", undefined, false],
];
for (const [name, ev, gesture] of GESTURES) {
  test(`gesture table: ${name} ${gesture ? "rebuilds" : "does not rebuild"} a stalled context`, () => {
    const { A, listeners, contexts, advance } = boot();
    A.init();
    const resume = listeners.pointerdown;
    resume(ev);
    advance(300);
    resume(ev);
    assert.equal(contexts.length, 1, "inside 700 ms a gesture only retries the resume");
    advance(1000);
    resume(ev);
    assert.equal(contexts.length, gesture ? 2 : 1);
    assert.equal(A.ctxGen(), gesture ? 2 : 1);
    if (gesture) {
      assert.equal(contexts[0].state, "closed", "the stalled context is closed");
      assert.equal(contexts[0].onstatechange, null, "its statechange handler is detached first");
      assert.equal(A.context(), contexts[1]);
    }
  });
}

test("init(true) counts as a gesture: two inits 700 ms apart rebuild a stalled context", () => {
  const { A, contexts, advance } = boot({ state: "interrupted" });
  A.init(); A.init();
  advance(800);
  A.init();
  assert.equal(contexts.length, 2);
  assert.equal(A.ctxGen(), 2);
});

test("a gesture rebuild is capped at three tries until the context runs", () => {
  const { A, listeners, contexts, advance } = boot();
  A.init();
  const tap = { type: "touchend", isTrusted: true };
  for (let i = 0; i < 6; i++) { listeners.touchend(tap); advance(1000); listeners.touchend(tap); advance(1000); }
  assert.equal(contexts.length, 4, "1 + 3 rebuilds");
  assert.equal(A.ctxGen(), 4);
  contexts[3].state = "running";
  listeners.touchend(tap);   // running: the try counter resets
  contexts[3].state = "suspended";
  listeners.touchend(tap); advance(1000); listeners.touchend(tap);
  assert.equal(contexts.length, 5, "a running context resets the cap");
});

test("statechange: interrupted → running → closed asks for a resume, notifies, and never rebuilds", async () => {
  const { A, contexts, resumes, interrupts } = boot({ state: "running" });
  A.init();
  const c = contexts[0];
  const r0 = resumes();
  c.state = "interrupted"; c.onstatechange();
  assert.equal(interrupts(), 1, "onInterrupted listener fires");
  assert.equal(resumes(), r0 + 1, "an interrupted visible context asks for a resume");
  c.state = "running"; c.onstatechange();
  assert.equal(resumes(), r0 + 1, "a running context needs no resume");
  c.state = "suspended"; c.onstatechange();
  assert.equal(resumes(), r0 + 2, "an outside suspend is resumed");
  c.state = "closed"; c.onstatechange();
  assert.equal(resumes(), r0 + 2, "closed is ignored");
  await flush();
  assert.equal(contexts.length, 1);
  assert.equal(A.ctxGen(), 1);
});

test("a running statechange clears the prior interruption's failed gesture", async () => {
  const { A, listeners, contexts, advance, resumes } = boot({ state: "running" });
  A.init();
  const c = contexts[0], tap = { type: "touchend", isTrusted: true };
  c.state = "interrupted"; c.onstatechange();
  listeners.touchend(tap);
  await flush();  // WebKit resolved resume() before giving back the session.
  c.state = "running"; c.onstatechange();
  advance(2000);
  c.state = "interrupted"; c.onstatechange();
  const before = resumes();
  listeners.touchend(tap);
  assert.equal(A.context(), c, "the new interruption deserves its own resume attempt");
  assert.equal(resumes(), before + 1);
  advance(800); listeners.touchend(tap);
  assert.equal(contexts.length, 2, "a genuinely stalled second interruption still rebuilds");
});

test("a device rebuild does not transfer a failed gesture to a fresh graph", () => {
  const { A, listeners, contexts, advance, fireDevice } = boot({ state: "interrupted", userActivation: { hasBeenActive: true } });
  A.init();
  const tap = { type: "touchend", isTrusted: true };
  listeners.touchend(tap);
  fireDevice(); advance(300);
  const fresh = contexts[1];
  assert.equal(A.context(), fresh);
  advance(800);
  listeners.touchend(tap);
  assert.equal(A.context(), fresh, "the new context has not had its first gesture yet");
});

test("statechange: our own mute suspend is not a fault", () => {
  const { A, contexts, resumes, advance } = boot({ state: "running" });
  A.init();
  const c = contexts[0];
  A.setEnabled(false);
  advance(200);
  assert.equal(c.state, "suspended", "SOUND OFF suspends the context after the glide");
  const r0 = resumes();
  c.onstatechange();
  assert.equal(resumes(), r0, "no resume while muted");
  A.setEnabled(true);
  assert.equal(resumes(), r0 + 1, "SOUND ON resumes");
});

test("a sample-rate change on a running context schedules a debounced device rebuild", () => {
  const { A, contexts, advance } = boot({ state: "running", userActivation: { isActive: false, hasBeenActive: true } });
  A.init();
  const c = contexts[0];
  c.sampleRate = 44100; c.onstatechange();
  assert.equal(contexts.length, 1, "debounced");
  advance(300);
  assert.equal(contexts.length, 2, "rebuilt after the debounce");
  assert.equal(A.ctxGen(), 2);
});

test("devicechange: no sticky activation defers to the next gesture; the cap holds at 3 per 30 s", () => {
  const { A, listeners, contexts, advance, fireDevice, sb } = boot({ state: "running" });
  A.init();
  fireDevice(); advance(300);
  assert.equal(contexts.length, 1, "no activation yet: deferred");
  listeners.keydown({ type: "keydown", key: "a", isTrusted: true });
  assert.equal(contexts.length, 2, "the next gesture serves the deferred rebuild");
  sb.navigator.userActivation = { isActive: false, hasBeenActive: true };
  for (let i = 0; i < 4; i++) { contexts.at(-1).state = "running"; fireDevice(); advance(300); }
  assert.equal(contexts.length, 4, "3 rebuilds in the window, the 4th deferred");
  advance(31000);
  listeners.keydown({ type: "keydown", key: "a", isTrusted: true });
  assert.equal(contexts.length, 5, "past the window the next gesture serves it");
  assert.equal(A.ctxGen(), 5);
});

test("devicechange while hidden waits for the tab to show", () => {
  const { A, listeners, contexts, advance, fireDevice, sb } = boot({ state: "running", userActivation: { isActive: false, hasBeenActive: true } });
  A.init();
  sb.document.hidden = true;
  listeners.visibilitychange();
  fireDevice(); advance(300);
  assert.equal(contexts.length, 1);
  sb.document.hidden = false;
  listeners.visibilitychange();
  assert.equal(contexts.length, 2);
});

test("initOffline closes the live context, opens an offline one and bumps ctxGen", async () => {
  const { A, contexts } = boot({ state: "running" });
  A.init();
  assert.equal(A.initOffline({ seconds: 0.5 }), true);
  assert.equal(contexts[0].state, "closed");
  assert.equal(contexts.length, 2);
  assert.equal(contexts[1].kind, "offline");
  assert.equal(A.context(), contexts[1]);
  assert.equal(A.ctxGen(), 2);
  await A.renderOffline();
  assert.equal(A.context(), null, "a rendered offline context is released");
});

test("a hidden tab never resumes", () => {
  const { A, listeners, resumes, sb } = boot();
  A.init();
  const r0 = resumes();
  sb.document.hidden = true;
  listeners.touchend({ type: "touchend", isTrusted: true });
  assert.equal(resumes(), r0);
});

test("a trusted gesture recovers the engine after a failed device rebuild", () => {
  const { A, listeners, sb, advance, fireDevice } = boot({ state: "running", userActivation: { hasBeenActive: true } });
  A.init(); A.startEngine();
  const AC = sb.AudioContext;
  sb.AudioContext = function () { throw new Error("temporarily unavailable"); };
  fireDevice(); advance(300);
  assert.equal(A.context(), null);
  sb.AudioContext = AC;
  const key = { type: "keydown", key: "a", isTrusted: true };
  listeners.keydown({ ...key, isTrusted: false });
  listeners.keydown({ ...key, repeat: true });
  sb.document.hidden = true; listeners.keydown(key);
  sb.document.hidden = false; A.setEnabled(false); listeners.keydown(key);
  A.setEnabled(true);
  assert.equal(A.context(), null, "only an eligible gesture may retry construction");
  listeners.keydown(key);
  assert.equal(A.context().state, "running");
  assert.equal(A.debug().engineOn, true);
});

test("rapid input cannot indefinitely postpone recovery of an interrupted context", async () => {
  const { A, listeners, contexts, advance } = boot({ state: "interrupted" });
  A.init();
  const tap = { type: "touchend", isTrusted: true };
  listeners.touchend(tap); await flush();
  advance(500); listeners.touchend(tap); await flush();
  assert.equal(contexts.length, 1);
  advance(500); listeners.touchend(tap);
  assert.equal(contexts.length, 2, "a second has passed since the first stalled resume");
});

test("a delayed running event honors mute without extending an ongoing fade", () => {
  for (const delay of [100, 200]) {
    const { A, contexts, advance } = boot();
    A.init(); A.setEnabled(false);
    advance(delay);
    const c = contexts[0];
    c.state = "running"; c.onstatechange();
    advance(delay < 150 ? 150 - delay : 150);
    assert.equal(c.state, "suspended", "resume after " + delay + " ms");
  }
});

test("resume completing after hide suspends again without losing the engine on show", () => {
  const { A, contexts, sb, listeners } = boot({ state: "running", resumeRuns: true });
  A.init(); A.startEngine();
  const c = contexts[0];
  c.state = "suspended";
  sb.document.hidden = true; listeners.visibilitychange();
  c.state = "running"; c.onstatechange();
  assert.equal(c.state, "suspended");
  sb.document.hidden = false; listeners.visibilitychange();
  assert.equal(c.state, "running");
  assert.equal(A.debug().engineOn, true);
});
