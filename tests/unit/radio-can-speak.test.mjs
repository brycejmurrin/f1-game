/* radio-can-speak.test.mjs — the ONE speech gate (#7934 member 1).
 *
 * RadioVoice.canSpeak(opts) is pure. `soundOn` is always checked; every other
 * flag only when its key is present, so each caller keeps the exact conditions
 * it tested by hand before. The table below pins soundOn × paused × hidden ×
 * volume for each caller's flag set; the source check pins that the seven
 * speaking paths ask it instead of re-deriving the gate.
 *
 * Run: node --test tests/unit/radio-can-speak.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

const read = (p) => readFileSync(join(ROOT, p), "utf8");

function loadRV() {
  const ctx = vm.createContext({ Math, JSON, Object, Array, Number, String, Set, console, setTimeout, clearTimeout });
  seedLog(ctx);
  ctx.window = {};
  vm.runInContext(read("js/audio/radio-fx.js"), ctx, { filename: absSrc("js/audio/radio-fx.js") });
  vm.runInContext(read("js/audio/radio-voice.js"), ctx, { filename: absSrc("js/audio/radio-voice.js") });
  return vm.runInContext("RadioVoice", ctx);
}
const RV = loadRV();

/** Every combination of the four conditions the issue names. */
function* grid() {
  for (const soundOn of [false, true])
    for (const paused of [false, true])
      for (const hidden of [false, true])
        for (const volume of [0, 0.5]) yield { soundOn, paused, hidden, volume };
}

// The pre-#7934 hand-written gates, verbatim in shape, one per caller.
const CALLERS = {
  // announcer.js speak(): audioOn() then document.hidden
  "announcer speak": { flags: (c) => ({ soundOn: c.soundOn, hidden: c.hidden }), before: (c) => c.soundOn && !c.hidden },
  // announcer.js readMs(): `on && audioOn()` (channel on assumed true here; see the enabled test)
  "announcer readMs": { flags: (c) => ({ soundOn: c.soundOn, enabled: true }), before: (c) => c.soundOn },
  // announcer-recorded.js play(): G.soundOn
  "recorded play": { flags: (c) => ({ soundOn: c.soundOn }), before: (c) => c.soundOn },
  // announcer-recorded.js valid(), automatic read: paused ends it
  "recorded valid": {
    flags: (c) => ({ soundOn: c.soundOn, volume: c.volume, paused: c.paused, allowPaused: false, hidden: c.hidden }),
    before: (c) => c.soundOn && c.volume > 0 && !c.paused && !c.hidden,
  },
  // announcer-recorded.js valid(), an audition (allowPaused: true) runs over a pause
  "recorded valid audition": {
    flags: (c) => ({ soundOn: c.soundOn, volume: c.volume, paused: c.paused, allowPaused: true, hidden: c.hidden }),
    before: (c) => c.soundOn && c.volume > 0 && !c.hidden,
  },
  // radio-voice.js utterance onstart: enabled && audioOn() && volume > 0
  "radio onstart": { flags: (c) => ({ soundOn: c.soundOn, enabled: true, volume: c.volume }), before: (c) => c.soundOn && c.volume > 0 },
  // radio-voice.js preview() and its deferred pack play: G.soundOn only
  "radio preview": { flags: (c) => ({ soundOn: c.soundOn }), before: (c) => c.soundOn },
};

for (const [name, { flags, before }] of Object.entries(CALLERS)) {
  test(`canSpeak matches the old ${name} gate over soundOn × paused × hidden × volume`, () => {
    for (const c of grid()) assert.equal(RV.canSpeak(flags(c)), before(c), `${name} ${JSON.stringify(c)}`);
  });
}

test("the pinned table: one refusal per condition, and only the flags given are checked", () => {
  const all = { soundOn: true, enabled: true, volume: 1, paused: false, hidden: false };
  assert.equal(RV.canSpeak(all), true);
  assert.equal(RV.canSpeak({ ...all, soundOn: false }), false, "master off");
  assert.equal(RV.canSpeak({ ...all, enabled: false }), false, "channel off");
  assert.equal(RV.canSpeak({ ...all, volume: 0 }), false, "silent");
  assert.equal(RV.canSpeak({ ...all, volume: undefined }), false, "a volume key with no number is silent, as `undefined > 0` was");
  assert.equal(RV.canSpeak({ ...all, paused: true }), false, "paused");
  assert.equal(RV.canSpeak({ ...all, paused: true, allowPaused: true }), true, "an audition runs over a pause");
  assert.equal(RV.canSpeak({ ...all, hidden: true }), false, "hidden tab");
  assert.equal(RV.canSpeak({ soundOn: true }), true, "absent flags are not checked");
  assert.equal(RV.canSpeak({}), false, "soundOn is always checked");
  assert.equal(RV.canSpeak(undefined), false);
});

test("#11007 G355: radioVoice stop() stops the held opening burst", () => {
  const src = read("js/audio/radio-fx.js");
  assert.match(src, /let head = null, tail = null/);
  assert.match(src, /head = radioBurst\(ch\.click \* radioFx, 0\.04/);
  assert.match(src, /if \(head\) \{ try \{ head\.stop\(tt\)/);
});

test("the seven speaking paths ask canSpeak instead of re-deriving the gate", () => {
  const count = (p) => (read(p).match(/\bcanSpeak\(\{/g) || []).length;
  assert.equal(count("js/audio/announcer.js"), 2, "announcer speak() and readMs()");
  assert.equal(count("js/audio/announcer-recorded.js"), 2, "recorded play() and valid()");
  assert.equal(count("js/audio/radio-voice.js"), 3, "onstart, preview() and its pack play");
});

// ── The audible gate, RadioVoice.audioOn(G) (#7934 member 7) ──
// One pure function replaced three identical closures in driving-cues.js,
// announcer.js and radio-voice.js. Stored setting AND mixer; a host with no
// enabled() answers by the stored setting alone.

test("audioOn: the three cases (soundOn off, mixer off, a host with no enabled())", () => {
  const mixer = (on) => ({ enabled: () => on });
  assert.equal(RV.audioOn({ soundOn: false }, mixer(true)), false, "soundOn false: silent even with the mixer on");
  assert.equal(RV.audioOn({ soundOn: true }, mixer(false)), false, "GameAudio.enabled() false: silent even with soundOn");
  assert.equal(RV.audioOn({ soundOn: true }, {}), true, "a stub host with no enabled(): the stored setting decides");
  assert.equal(RV.audioOn({ soundOn: false }, {}), false);
  assert.equal(RV.audioOn({ soundOn: true }, mixer(true)), true, "both on: audible");
  assert.equal(RV.audioOn({ soundOn: true }, undefined), true, "no host at all: the stored setting decides");
  assert.equal(RV.audioOn(null, mixer(true)), false, "no G: silent");
});

test("audioOn: with no host argument it reads the live GameAudio global", () => {
  const ctx = vm.createContext({ Math, JSON, Object, Array, Number, String, Set, console, setTimeout, clearTimeout });
  seedLog(ctx);
  ctx.window = {};
  for (const f of ["js/audio/radio-fx.js", "js/audio/radio-voice.js"]) vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  const rv = vm.runInContext("RadioVoice", ctx);
  ctx.GameAudio = { enabled: () => false };
  assert.equal(rv.audioOn({ soundOn: true }), false, "the mixer is read at call time");
  ctx.GameAudio = { enabled: () => true };
  assert.equal(rv.audioOn({ soundOn: true }), true);
});

test("driving-cues, announcer and radio-voice share the one audioOn(G), with no local copy", () => {
  const FILES = ["js/audio/driving-cues.js", "js/audio/announcer.js", "js/audio/radio-voice.js"];
  const all = FILES.map(read).join("\n");
  assert.equal((all.match(/ga\.enabled\s*&&\s*!ga\.enabled\(\)/g) || []).length, 1, "the gate expression is written once, in RadioVoice.audioOn");
  const callers = FILES.slice(0, 2).filter((p) => /RadioVoice\.audioOn\(G\)/.test(read(p)));
  assert.deepEqual(callers, FILES.slice(0, 2), "driving-cues.js and announcer.js call RadioVoice.audioOn(G)");
});
