/* voice-ladder.test.mjs — the ONE voice ladder (#7934 m3), golden-pinned.
 *
 * Every speaking channel (race control, coach, engineer and the pre-race
 * announcer) picks its default system voice from RadioVoice.VOICE_LADDER. The
 * golden (tests/data/voice-ladder-golden.json) holds a getVoices() list per
 * platform (iOS preinstalled and downloaded, macOS, Chrome on mac/Windows/
 * Linux, Edge, Android) and the voice each channel resolves to on it, pinned
 * from the two-table code this replaced. A changed pick is a changed voice on
 * somebody's device — iPhone first — so it fails here, not in a race.
 *
 * Run: node --test tests/unit/voice-ladder.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { withM4 } from "../helpers/mat4-vm.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (p) => readFileSync(join(ROOT, p), "utf8");
const GOLDEN = JSON.parse(read("tests/data/voice-ladder-golden.json"));

function load() {
  const ctx = vm.createContext({ Math, JSON, Object, Array, Number, String, Set, console, setTimeout, clearTimeout });
  seedLog(ctx);
  ctx.window = {};
  ctx.GameAudio = { setRadioDuck() {} };
  withM4(ctx);
  for (const f of ["js/audio/radio-fx.js", "js/audio/radio-voice.js", "js/audio/announcer-recorded.js", "js/audio/announcer.js"]) {
    vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  }
  return { RV: vm.runInContext("RadioVoice", ctx), A: vm.runInContext("Announcer", ctx) };
}
const { RV, A } = load();
const nm = (v) => (v ? v.name : null);

test("one ladder table: the four speaking channels, every rung a predicate", () => {
  assert.deepEqual(Object.keys(RV.VOICE_LADDER).sort(), ["announcer", "coach", "control", "radio"]);
  assert.deepEqual(Object.keys(RV.VOICE_LADDER).sort(), Object.keys(RV.TONE).sort(), "every TONE channel has a ladder");
  for (const [ch, rungs] of Object.entries(RV.VOICE_LADDER)) {
    assert.ok(Object.isFrozen(rungs) && rungs.length > 0, ch);
    for (const r of rungs) assert.equal(typeof r, "function", ch + " rung");
  }
  assert.ok(Object.isFrozen(RV.VOICE_LADDER));
});

test("the announcer reads the one table: its default is VOICE_LADDER.announcer on every golden list", () => {
  for (const [platform, { voices }] of Object.entries(GOLDEN.platforms)) {
    assert.equal(nm(A.pickVoice(voices, "")), nm(RV.ladderVoice("announcer", voices)), platform);
  }
});

for (const [platform, { voices, picks }] of Object.entries(GOLDEN.platforms)) {
  test(`golden default voices: ${platform}`, () => {
    const got = {
      control: nm(RV.pickChannelVoice("control", voices)),
      coach: nm(RV.pickChannelVoice("coach", voices)),
      radio: nm(RV.pickChannelVoice("radio", voices)),
      announcer: nm(A.pickVoice(voices, "")),
      announcerChannel: nm(RV.pickChannelVoice("announcer", voices)),
    };
    assert.deepEqual(got, picks);
  });
}

test("a stored pick outranks the announcer ladder; a missing one falls back to it", () => {
  const { voices } = GOLDEN.platforms.ios;
  assert.equal(A.pickVoice(voices, "Samantha").name, "Samantha");
  assert.equal(A.pickVoice(voices, "Gone Voice").name, GOLDEN.platforms.ios.picks.announcer);
});
