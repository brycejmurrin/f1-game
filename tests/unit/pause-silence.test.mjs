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
import fs from "node:fs";
import path from "node:path";
import { PhysicsConsts } from "../helpers/physics-consts.mjs";

const read = (p) => readFileSync(join(ROOT, p), "utf8");

/** wall-clamp.test.mjs-style load for #15033 street-strike haptics (constant ±5 m walls). */
let _pauseWallClamp = null;
function pauseWallClamp() {
  if (_pauseWallClamp) return _pauseWallClamp;
  const ctx = vm.createContext({ PhysicsConsts, Math, JSON, Object, Array, Number, isNaN, isFinite, console });
  ctx.window = ctx;
  seedLog(ctx);
  ctx.DebrisWorld = { active: () => false, wallImpact: () => {}, promoteBarrier: () => {} };
  ctx.TrackPit = { EXIT_WALL_W: 0.35 };
  ctx.GameAudio = { collision: () => {}, fieldContact: () => {} };
  ctx.Teams = { LIST: [{ id: "mercedes" }, { id: "ferrari" }, { id: "mclaren" }, { id: "haas" }] };
  ctx.Input = { vibrate: () => {}, rumble: () => {} };
  ctx.Tracks = {
    wallAt() { return 5; },
    sample(_track, _s, smp) { smp.t[0] = 0; smp.t[1] = 0; smp.t[2] = 1; smp.r[0] = 1; smp.r[1] = 0; smp.r[2] = 0; },
    postLimits() {},
  };
  for (const f of ["js/core/mat4.js", "js/physics/contact-geometry.js", "js/physics/wall-end-face.js", "js/physics/wall-clamp.js"]) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
  }
  _pauseWallClamp = { ctx, WallClamp: vm.runInContext("WallClamp", ctx) };
  return _pauseWallClamp;
}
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

// #14816: the five cues #14757 left on soundOn alone. The penalty cue stays audible: it is news, and rare.
test("a VS FRIEND race under the pause card makes no kerb, X-mode, overtake, boost or lap sound", async () => {
  const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");
  const g = await createGame({ track: "monza", storage: {} });
  try {
    const G = g.G, A = g.apex, I = g.sandbox.Input, OM = g.sandbox.OvertakeMode;
    await g.race("monza");
    A.headless(true); A.go(); A.rivals([]);
    G.netPlay.active = () => true;
    G.soundOn = true;
    G.raceAeroMode = "manual";
    const GA = vm.runInContext("GameAudio", g.ctx), heard = {};
    const FIVE = ["rumble", "xMode", "overtakeReady", "deployBoost", "lap"];
    for (const k of [...FIVE, "penalty"]) {
      const f = GA[k]; heard[k] = 0;
      GA[k] = function (...a) { heard[k]++; return f && f.apply(this, a); };
    }
    const clear = () => { for (const k in heard) heard[k] = 0; };
    const five = () => Object.fromEntries(FIVE.map((k) => [k, heard[k]]));
    let fire = false;
    I.consumeOvertake = () => { const p = fire; fire = false; return p; };
    const P = () => G.player;
    const step = (n = 1) => A.act({ steer: 0, throttle: true, brake: false }, 1 / 60, n);
    const z = A.aeroZones()[0], zone = ((z.start + z.len / 3) / G.track.total) % 1;
    const onLap = (lap) => { for (const c of G.cars) { c.lap = lap; c._otLap = lap; c._otS = c.s; } };
    const flap = (on) => { P().xOn = on; step(); };
    const provoke = () => {
      A.reset(zone, 70, 0); onLap(2); step();
      P().kerbCueT = 0.2; P().kerbSndT = 0; step();
      Object.assign(P(), { otE: OM.energy(), otOn: false, _otHold: false, wasArmed: false }); step();
      assert.equal(P().otArmed, true, "overtake is ready");
      fire = true; step(); assert.equal(P().otOn, true, "overtake is deploying");
      A.reset(1 - 3 / G.track.total, 70, 0); onLap(2); P()._recross = false; step(6);   // reset() marks the first line untimed
      assert.equal(P().lap, 3, "crossed the line");
    };
    const openFlap = () => { A.reset(zone, 70, 0); step(); flap(false); flap(true); assert.equal(P().xArmed, true, "in an activation zone"); };
    G.cmd.pause(false, "test"); clear();
    provoke(); openFlap();
    for (const k of FIVE) assert.ok(heard[k] > 0, `live, ${k} sounds: ${JSON.stringify(heard)}`);

    // Under the card the car holds its brake (PAUSED_NET_INPUT), which shuts the open flap: that is the click.
    clear(); G.cmd.pause(true, "test"); step();
    assert.equal(P().xArmed, false, "the held brake shut the flap");
    provoke();
    assert.equal(G.paused, true);
    assert.deepEqual(five(), { rumble: 0, xMode: 0, overtakeReady: 0, deployBoost: 0, lap: 0 }, "paused: silent");

    A.reset(zone, 40, 0); step(); clear();
    P().cutWarn = 3;   // the next strike is the +5 s one
    for (let i = 0; i < 10 && !heard.penalty; i++) { P().x = 12; P().offT = 1.3; P().offCut = false; step(); }
    assert.equal(heard.penalty, 1, "the penalty cue still plays under the card");

    // A flap that shut under the card and stays shut: RESUME must not play its click late.
    G.cmd.pause(false, "test"); openFlap();
    G.cmd.pause(true, "test"); step(); P().xOn = false;
    G.cmd.pause(false, "test"); clear(); step(2);
    assert.equal(heard.xMode, 0, "no late flap click on RESUME");
    clear(); provoke(); openFlap();
    for (const k of FIVE) assert.ok(heard[k] > 0, `after RESUME, ${k} sounds: ${JSON.stringify(heard)}`);
  } finally { g.close(); }
});

// #14910: haptics follow the pause card, not the sound setting.
test("a VS FRIEND race under the pause card makes no kerb or contact haptics; sound off still does", async () => {
  const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");
  const g = await createGame({ track: "monza", storage: {} });
  try {
    const G = g.G, A = g.apex, I = g.sandbox.Input, P = () => G.player;
    await g.race("monza");
    A.headless(true); A.go(); A.rivals([]);
    G.netPlay.active = () => true;
    const felt = { vibrate: 0, kerb: 0, handles: 0 };
    I.vibrate = () => { felt.vibrate++; };
    I.rumble = (_mag, _ms, ch) => { if (ch in felt) felt[ch]++; };
    const step = (n = 1) => A.act({ steer: 0, throttle: false, brake: true }, 1 / 60, n);
    const clear = () => { for (const k in felt) felt[k] = 0; };
    const kerb = () => { clear(); A.reset(0, 70, 0); P().kerbCueT = 0.2; P().kerbHapT = 0; step(); return { ...felt }; };
    const contact = () => {
      clear(); A.reset(0, 70, 0); A.rivals([{ dProg: 0.3, dx: 1.2, speed: 70 }]); P().collideT = 0; step(3);
      assert.ok(P().collideT > 0, "precondition: the cars touched");
      A.rivals([]); return { ...felt };
    };
    const feels = (when) => {
      const k = kerb(); assert.ok(k.kerb > 0 && k.vibrate > 0, `${when}, the kerb is felt: ${JSON.stringify(k)}`);
      const c = contact(); assert.ok(c.handles > 0 && c.vibrate > 0, `${when}, the contact is felt: ${JSON.stringify(c)}`);
    };
    G.cmd.pause(false, "test");
    G.soundOn = true; feels("live");
    G.soundOn = false; feels("sound off");
    for (const on of [true, false]) {
      G.soundOn = on; G.cmd.pause(true, "test");
      assert.equal(G.paused, true);
      assert.deepEqual(kerb(), { vibrate: 0, kerb: 0, handles: 0 }, `paused, sound ${on}: no kerb haptics`);
      assert.deepEqual(contact(), { vibrate: 0, kerb: 0, handles: 0 }, `paused, sound ${on}: no contact haptics`);
      G.cmd.pause(false, "test"); feels(`after RESUME, sound ${on}`);
    }
  } finally { g.close(); }
});

// #15033: wall-clamp handles, lock-up brake rumble, and rear-slide throttle haptics.
test("a VS FRIEND race under the pause card makes no wall, lock-up or rear-slide haptics; sound off still does", async () => {
  const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");
  const g = await createGame({ track: "monaco", storage: {} });
  try {
    const G = g.G, A = g.apex, I = g.sandbox.Input, P = () => G.player;
    await g.race("monaco");
    A.headless(true); A.go(); A.rivals([]);
    G.netPlay.active = () => true;
    const felt = { vibrate: 0, brake: 0, throttle: 0, handles: 0 };
    I.vibrate = () => { felt.vibrate++; };
    I.rumble = (_mag, _ms, ch) => { if (ch in felt) felt[ch]++; };
    const clear = () => { for (const k in felt) felt[k] = 0; };
    const three = () => ({ brake: felt.brake, throttle: felt.throttle, handles: felt.handles });
    const step = (n = 1, inp = { steer: 0.75, throttle: true, brake: false }) => A.act(inp, 1 / 60, n);
    const lockup = () => {
      clear(); A.jump(0, 55, 0); P().brakeBias = 0.6; P().lockHapT = 0;
      for (let i = 0; i < 120 && (P().wheelLock || 0) <= 0.25; i++) step(1, { steer: 0, throttle: false, brake: true });
      for (let i = 0; i < 25; i++) step(1, { steer: 0, throttle: false, brake: true });
      return { ...three(), vibrate: felt.vibrate, wheelLock: P().wheelLock || 0 };
    };
  // Rear throttle-channel cue: player-forces.test.mjs rear row, through the live G façade (#15033).
    const rearSlide = () => {
      clear();
      const PF = g.sandbox.PlayerForces, TM = g.sandbox.TyreModel, PC = g.sandbox.PhysicsConsts;
      const DT = 1 / 60, TUNE = { PLAYER_GRIP: 1.15, FRONT_GRIP: 0.94, DRIFT: 0, YAW_INERTIA: 0.58, YAW_DAMP: 1, STEER_EXPO: 2.4 };
      const tyres = TM.create({ raceTyreWear: "off", store: { get: () => "off", set() {} } });
      const car = {
        human: true, isPlayer: true, speed: 40, axEstSm: 0, aeroX: 0, wake: 0, vLat: 9.8, yawRateCur: 0, head: 0,
        brakeStab: 1, rearUtil: 0, brakeBias: 0.56, rollBalance: 0.5, lateralAccel: 0, offroad: false, tread: 0, flatSpot: 0,
      };
      PF.create(G).step(car, {
        dt: DT, driverDelta: 0.16, assistDelta: 0, lineDelta: 0, onThrottle: false, throttleLvl: 0, gearMult: 1, deploy: 0,
        braking: false, surfaceMu: 1, kerbGrip: 1, bankMu: 1, modsCornering: 1, loadF: PC.FRONT_WEIGHT,
        loadR: 1 - PC.FRONT_WEIGHT, vertLoad: 0, af: 3.2 * (1 - PC.FRONT_WEIGHT), ar: 3.2 * PC.FRONT_WEIGHT, sp: 1, steer: 0.5,
        weatherGrip: 1, aeroDf: 0.65 / PC.DOWNFORCE, dirtyMul: 1, coastCut: 0, vTopNow: 72, tyres, tune: TUNE,
      });
      return { ...three(), vibrate: felt.vibrate };
    };
    const wallStreet = () => {
      clear();
      const { ctx, WallClamp } = pauseWallClamp();
      ctx.Input.vibrate = () => { felt.vibrate++; };
      ctx.Input.rumble = (_mag, _ms, ch) => { if (ch in felt) felt[ch]++; };
      const car = {
        s: 10, x: 8, human: true, isPlayer: true, speed: 40, vLat: 0, head: -0.4,
        wasOnWall: false, wallT: 0, wallHits: 0, collideT: 0, px: 0, pz: 0,
      };
      const smp = { t: [0, 0, 1], r: [1, 0, 0] };
      WallClamp.apply(car, {
        track: { total: 1000, n: 100, hw: new Float64Array(100).fill(5), pit: null, posts: null, street: true },
        dt: 1 / 60, steer: 0, postLim: { r: 99, l: 99, minOut: 0, side: 0 }, smp,
        wrapS: (s) => ((s % 1000) + 1000) % 1000,
        worldFromTrack: (s, x) => ({ x: s * 0.01 + x, z: s }),
        soundOn: G.soundOn, paused: G.paused, incidentSim: { notifyWall: () => {} }, addShake: () => {},
      });
      assert.ok(car.wasOnWall, "precondition: street barrier strike");
      return { ...three(), vibrate: felt.vibrate };
    };
    const wallRace = () => {
      clear(); A.jump(0, 45, 0); P().collideT = 0; P().wasOnWall = false;
      for (let i = 0; i < 30; i++) step(1, { steer: 1, throttle: true, brake: false });
      assert.ok(P().wasOnWall, "precondition: race-step wall strike");
      return { ...three(), vibrate: felt.vibrate };
    };
    const feels = (when) => {
      const l = lockup(); assert.ok(l.brake > 0, `${when}, lock-up is felt: ${JSON.stringify(l)}`);
      const r = rearSlide(); assert.ok(r.throttle > 0 && r.vibrate > 0, `${when}, rear slide is felt: ${JSON.stringify(r)}`);
      const wRace = wallRace(); assert.ok(wRace.handles > 0 && wRace.vibrate > 0, `${when}, race wall strike is felt: ${JSON.stringify(wRace)}`);
      const wSt = wallStreet(); assert.ok(wSt.handles > 0 && wSt.vibrate > 0, `${when}, street wall strike is felt: ${JSON.stringify(wSt)}`);
    };
    G.cmd.pause(false, "test");
    G.soundOn = true; feels("live");
    G.soundOn = false; feels("sound off");
    for (const on of [true, false]) {
      G.soundOn = on;
      G.cmd.pause(true, "test");
      assert.equal(G.paused, true);
      assert.ok(lockup().brake === 0, `paused, sound ${on}: no lock-up haptics`);
      assert.deepEqual(rearSlide(), { brake: 0, throttle: 0, handles: 0, vibrate: 0 }, `paused, sound ${on}: no rear-slide haptics`);
      assert.deepEqual(wallStreet(), { brake: 0, throttle: 0, handles: 0, vibrate: 0 }, `paused, sound ${on}: no wall haptics`);
      G.cmd.pause(false, "test"); feels(`after RESUME, sound ${on}`);
    }
  } finally { g.close(); }
});
