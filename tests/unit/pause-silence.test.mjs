/* pause-silence.test.mjs — non-radio sources must go silent on every pause path.
 *
 * Radio was covered by #988 / #1029 / #1064. This pins the announcer (synth +
 * recorded): speechSynthesis / pack clips sit outside the WebAudio graph, so
 * stopEngine() does not touch them. Pause paths that re-hide #pausemenu in the
 * same task (rotate-block, photo-studio) must still cut via G.paused; the pit
 * garage never shows the card at all.
 *
 * Measured on tip before the fix: visible pause, rotate-block, photo, and pit
 * garage left speaking() true; only a hidden tab stopped the read. Driving
 * cues already gate on G.paused; rival/car SFX are silenced by stopEngine().
 * Soundtrack music under pause is intentional — no stinger API in soundtrack.js.
 *
 * Run: node --test tests/unit/pause-silence.test.mjs
 *      npm run test:audio-unit
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { createRequire } from "node:module";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { withM4 } from "../helpers/mat4-vm.mjs";
import { ROOT } from "../helpers/root.mjs";

const read = (p) => readFileSync(join(ROOT, p), "utf8");
const unrefTimeout = (fn, ms, ...a) => { const t = setTimeout(fn, ms, ...a); t.unref?.(); return t; };
const flush = async () => {
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
};

const INFO = {
  track: { id: "monza", name: "Monza", gp: "Italian GP", country: "Italy", lengthKm: 5.793 },
  laps: 12, turns: 11, relief: 4, weather: "dry", tod: "day",
};

/** Announcer alone (no RadioVoice pause observers stealing the signal). */
function bootAnnouncer() {
  const observers = [];
  const listeners = {};
  const pause = { _hidden: true };
  Object.defineProperty(pause, "hidden", {
    get() { return this._hidden; },
    set(v) {
      this._hidden = !!v;
      for (const o of observers) if (o.el === pause) queueMicrotask(o.fn);
    },
  });
  const garage = { _hidden: true };
  Object.defineProperty(garage, "hidden", {
    get() { return this._hidden; },
    set(v) {
      this._hidden = !!v;
      for (const o of observers) if (o.el === garage) queueMicrotask(o.fn);
    },
  });
  const ctx = vm.createContext({
    Math, JSON, Object, Array, Number, String, Set, console,
    setTimeout: unrefTimeout, clearTimeout,
  });
  seedLog(ctx);
  const synth = {
    calls: [],
    getVoices() { return [{ name: "Daniel", lang: "en-GB", localService: true }]; },
    speak(u) { this.calls.push({ m: "speak", text: u.text }); },
    cancel() { this.calls.push({ m: "cancel" }); },
    resume() { this.calls.push({ m: "resume" }); },
  };
  ctx.window = { speechSynthesis: synth, SpeechSynthesisUtterance: function (t) { this.text = t; } };
  ctx.GameAudio = { setRadioDuck() {}, radioStingStop() {} };
  ctx.document = {
    hidden: false,
    documentElement: { lang: "en" },
    getElementById: (id) => (id === "pausemenu" ? pause : id === "carsetup" ? garage : null),
    addEventListener: (t, fn) => { listeners[t] = fn; },
  };
  ctx.MutationObserver = function (fn) { this.observe = (el) => observers.push({ el, fn }); };
  // Minimal radio stub: announcer.create needs G.radio for the recorded path
  // and RadioVoice globals for speakable/SAMPLE — load the real module but do
  // not attach its pause observers to OUR pause/garage (create after we own them).
  withM4(ctx);
  vm.runInContext(read("js/audio/radio-voice.js"), ctx, { filename: absSrc("js/audio/radio-voice.js") });
  vm.runInContext(read("js/audio/announcer-recorded.js"), ctx, { filename: absSrc("js/audio/announcer-recorded.js") });
  vm.runInContext(read("js/audio/announcer-script.js"), ctx, { filename: absSrc("js/audio/announcer-script.js") });
  vm.runInContext(read("js/audio/announcer.js"), ctx, { filename: absSrc("js/audio/announcer.js") });
  const A = vm.runInContext("Announcer", ctx);
  const RV = vm.runInContext("RadioVoice", ctx);
  let paused = false;
  const packStops = [];
  const G = {
    soundOn: true, state: "count", track: null,
    get paused() { return paused; },
    set paused(v) { paused = !!v; },
    store: { get: (_k, d) => d, set() {} },
    radio: {
      pack: {
        stop: (ch) => packStops.push(ch == null ? "*" : ch),
        load: () => Promise.resolve(false),
        ready: () => false, ensure() {}, plan: () => null, speak: () => false,
      },
      packOn: () => false, announcerPackOn: () => false,
      recordedPack: () => "announcer", recordedVoice: () => "announcer",
      volume: () => 0.8, stop() {},
      speakable: (t) => RV.speakable(t),
    },
  };
  // Drop RadioVoice's own observers from the list before Announcer.create — we
  // only want the announcer's pause wiring under test.
  observers.length = 0;
  const ann = A.create(G);
  return { ann, G, synth, pause, garage, observers, listeners, packStops, setPausedFlag: (v) => { paused = !!v; } };
}

test("the visible pause card stops the announcer mid-read", async () => {
  const { ann, pause, observers, setPausedFlag } = bootAnnouncer();
  assert.ok(observers.some((o) => o.el === pause), "announcer observes #pausemenu");
  assert.equal(ann.play(INFO), true);
  assert.equal(ann.speaking(), true, "precondition: a read is live");
  setPausedFlag(true);
  pause.hidden = false;
  await flush();
  assert.equal(ann.speaking(), false, "the pause card cuts commentary");
});

test("a rotate-block / photo pause that re-hides the card in the same task still stops the announcer", async () => {
  // setPaused(true) shows #pausemenu; syncRotateBlocker / photo-studio then sets
  // hidden again in the same synchronous task. MutationObserver runs after the
  // task with hidden===true — gating only on !pause.hidden misses it (same miss
  // #1029/#1064 fixed for radio). G.paused survives the re-hide.
  const { ann, pause, setPausedFlag, synth } = bootAnnouncer();
  assert.equal(ann.play(INFO), true);
  assert.equal(ann.speaking(), true);
  const cancelsBefore = synth.calls.filter((c) => c.m === "cancel").length;
  setPausedFlag(true);
  pause.hidden = false;
  pause.hidden = true;   // same task as setPaused — card already gone
  assert.equal(pause.hidden, true, "the card is gone by the end of the task");
  await flush();
  assert.equal(ann.speaking(), false, "G.paused still cuts after the same-task re-hide");
  assert.ok(synth.calls.filter((c) => c.m === "cancel").length > cancelsBefore, "synth.cancel ran");
});

test("the pit garage stops the announcer the way the pause card does", async () => {
  // openPitWork freezes behind #carsetup without showing #pausemenu.
  const { ann, garage, observers, setPausedFlag } = bootAnnouncer();
  assert.ok(observers.some((o) => o.el === garage), "announcer observes #carsetup");
  assert.equal(ann.play(INFO), true);
  assert.equal(ann.speaking(), true);
  setPausedFlag(true);
  garage.hidden = false;
  await flush();
  assert.equal(ann.speaking(), false, "opening the pit garage cuts commentary");
});

test("hidden tab stops the announcer; resume does not restart the stale line", async () => {
  const observers = [];
  const listeners = {};
  const pause = { hidden: true };
  const garage = { hidden: true };
  const ctx = vm.createContext({
    Math, JSON, Object, Array, Number, String, Set, console,
    setTimeout: unrefTimeout, clearTimeout,
  });
  seedLog(ctx);
  const synth = {
    calls: [],
    getVoices() { return [{ name: "Daniel", lang: "en-GB", localService: true }]; },
    speak(u) { this.calls.push({ m: "speak", text: u.text }); },
    cancel() { this.calls.push({ m: "cancel" }); },
    resume() {},
  };
  ctx.window = { speechSynthesis: synth, SpeechSynthesisUtterance: function (t) { this.text = t; } };
  ctx.GameAudio = { setRadioDuck() {}, radioStingStop() {} };
  ctx.document = {
    hidden: false,
    documentElement: { lang: "en" },
    getElementById: (id) => (id === "pausemenu" ? pause : id === "carsetup" ? garage : null),
    addEventListener: (t, fn) => { listeners[t] = fn; },
  };
  ctx.MutationObserver = function (fn) { this.observe = (el) => observers.push({ el, fn }); };
  withM4(ctx);
  vm.runInContext(read("js/audio/radio-voice.js"), ctx, { filename: absSrc("js/audio/radio-voice.js") });
  vm.runInContext(read("js/audio/announcer-recorded.js"), ctx, { filename: absSrc("js/audio/announcer-recorded.js") });
  vm.runInContext(read("js/audio/announcer-script.js"), ctx, { filename: absSrc("js/audio/announcer-script.js") });
  vm.runInContext(read("js/audio/announcer.js"), ctx, { filename: absSrc("js/audio/announcer.js") });
  const A = vm.runInContext("Announcer", ctx);
  const RV = vm.runInContext("RadioVoice", ctx);
  let paused = false;
  const G = {
    soundOn: true, state: "count", track: null,
    get paused() { return paused; },
    store: { get: (_k, d) => d, set() {} },
    radio: {
      pack: { stop() {}, load: () => Promise.resolve(false), ready: () => false, ensure() {}, plan: () => null, speak: () => false },
      packOn: () => false, announcerPackOn: () => false,
      recordedPack: () => "announcer", recordedVoice: () => "announcer",
      volume: () => 0.8, stop() {}, speakable: (t) => RV.speakable(t),
    },
  };
  observers.length = 0;
  const ann = A.create(G);
  assert.equal(ann.play(INFO), true);
  assert.equal(ann.speaking(), true);
  ctx.document.hidden = true;
  listeners.visibilitychange();
  assert.equal(ann.speaking(), false, "hiding the tab cuts commentary");
  assert.equal(ann.play(INFO), false, "a hidden tab refuses a NEW read: a flyby timer landing in the background would speak unseen (bug-hunt 3, 2026-10-10)");
  assert.equal(ann.speaking(), false);
  // Resume: clear pause flags the way setPaused(false) would — must not restart.
  paused = false;
  pause.hidden = true;
  garage.hidden = true;
  ctx.document.hidden = false;
  await flush();
  assert.equal(ann.speaking(), false, "resume must not restart a stale announcer read");
});

test("recorded announcer clips stop on the pause card too", async () => {
  const observers = [];
  const listeners = {};
  const pause = { _hidden: true };
  Object.defineProperty(pause, "hidden", {
    get() { return this._hidden; },
    set(v) {
      this._hidden = !!v;
      for (const o of observers) if (o.el === pause) queueMicrotask(o.fn);
    },
  });
  const garage = { hidden: true };
  const packStops = [];
  const ctx = vm.createContext({
    Math, JSON, Object, Array, Number, String, Set, console, Date,
    setTimeout: unrefTimeout, clearTimeout, Promise,
  });
  seedLog(ctx);
  // No speechSynthesis — force the recorded path.
  ctx.window = {};
  ctx.GameAudio = { setRadioDuck() {}, radioStingStop() {} };
  ctx.document = {
    hidden: false,
    documentElement: { lang: "en" },
    getElementById: (id) => (id === "pausemenu" ? pause : id === "carsetup" ? garage : null),
    addEventListener: (t, fn) => { listeners[t] = fn; },
  };
  ctx.MutationObserver = function (fn) { this.observe = (el) => observers.push({ el, fn }); };
  withM4(ctx);
  vm.runInContext(read("js/audio/radio-voice.js"), ctx, { filename: absSrc("js/audio/radio-voice.js") });
  vm.runInContext(read("js/audio/announcer-recorded.js"), ctx, { filename: absSrc("js/audio/announcer-recorded.js") });
  vm.runInContext(read("js/audio/announcer-script.js"), ctx, { filename: absSrc("js/audio/announcer-script.js") });
  vm.runInContext(read("js/audio/announcer.js"), ctx, { filename: absSrc("js/audio/announcer.js") });
  const A = vm.runInContext("Announcer", ctx);
  let paused = false;
  const pack = {
    stop: (ch) => packStops.push(ch == null ? "*" : ch),
    load: () => Promise.resolve(true),
    ready: () => true, ensure() {},
    plan: (_id, text) => ({ secs: 1.2, text }),
    speak: () => true,
  };
  const G = {
    soundOn: true, state: "count", track: null,
    get paused() { return paused; },
    store: { get: (_k, d) => d, set() {} },
    radio: {
      pack, packOn: () => true, announcerPackOn: () => true,
      recordedPack: () => "announcer", recordedVoice: () => "announcer",
      volume: () => 0.8, stop() {},
      speakable: (t) => t,
    },
  };
  observers.length = 0;
  const ann = A.create(G);
  assert.ok(ann.available(), "recorded path is live without speechSynthesis");
  assert.equal(ann.play(INFO), true);
  await flush();
  assert.equal(ann.speaking(), true, "precondition: recorded read is live");
  packStops.length = 0;
  paused = true;
  pause.hidden = false;
  await flush();
  assert.equal(ann.speaking(), false, "pause card stops the recorded pack");
  assert.ok(packStops.includes("intro"), "intro channel is stopped");
});

// #14757 m2: a VS FRIEND race steps on under the pause card. setPaused stops the engine and the rain;
// the car's own one-shots must stay silent with them, and come back on RESUME.
test("a VS FRIEND race under the pause card makes no shift, contact, brake-cue or pit-gun sound", async () => {
  const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");
  const g = await createGame({ track: "monza", storage: { lineBrakeCue: "on" } });
  try {
    const G = g.G, A = g.apex;
    await g.race("monza");
    A.headless(true); A.go();
    G.netPlay.active = () => true;
    G.soundOn = true;
    const GA = vm.runInContext("GameAudio", g.ctx), heard = {};
    for (const k of ["shift", "collision", "brakeCue", "pitGun", "startRain"]) {
      const f = GA[k]; heard[k] = 0;
      GA[k] = function (...a) { if (k !== "brakeCue" || a[0] > 0) heard[k]++;   // urgency 0 is "no cue"
        return f && f.apply(this, a); };
    }
    const clear = () => { for (const k in heard) heard[k] = 0; };
    const P = () => G.player;
    const step = (n = 1) => A.act({ steer: 0, throttle: false, brake: true }, 1 / 60, n);
    const provoke = () => {
      A.reset(0, 70, 0); step(); P().gear = 2; step(3);                         // the automatic box catches up
      A.rivals([{ dProg: 0.3, dx: 1.2, speed: 70 }]); P().collideT = 0; step(3);   // a rival leans on the car
      A.rivals([]);
      pit("box"); step(); pit("out"); step(); pit(null); step();
    };
    // Hold pitState against PitLane, which clears it on a car away from its box; null hands it back.
    function pit(v) {
      Object.defineProperty(P(), "pitState", v ? { get: () => v, set() {}, configurable: true, enumerable: true }
        : { value: "none", writable: true, configurable: true, enumerable: true });
    }
    vm.runInContext("DrivingLine", g.ctx).cue = () => 0.8;   // the ribbon's profile needs a drawn frame; the urgency is not under test
    G.cmd.pause(false, "test"); clear();
    provoke();
    const live = { ...heard };
    for (const k of ["shift", "collision", "brakeCue", "pitGun"]) assert.ok(live[k] > 0, `live, ${k} sounds: ${JSON.stringify(live)}`);

    G.cmd.pause(true, "test");
    assert.equal(G.paused, true);
    clear(); provoke();
    assert.deepEqual(heard, { shift: 0, collision: 0, brakeCue: 0, pitGun: 0, startRain: 0 }, "paused: silent");

    pit("box"); step();
    G.raceWeather = "rain";
    G.cmd.pause(false, "test");
    assert.equal(heard.startRain, 1, "rain that began under the card is heard on RESUME");
    clear(); step(2);
    assert.equal(heard.pitGun, 0, "a stop begun under the card fires no late guns");
    pit(null); step(); clear(); provoke();
    assert.ok(heard.shift > 0 && heard.collision > 0 && heard.pitGun > 0, `heard again after RESUME: ${JSON.stringify(heard)}`);
  } finally { g.close(); }
});
