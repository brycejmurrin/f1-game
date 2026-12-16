/* radio-voice.test.mjs — the radio's VOICE, without a browser.
 *
 * Almost none of this feature is speech. The speaking is four lines; the rest is
 * policy, and policy is what goes wrong. So `plan()` is a pure function — no
 * DOM, no speechSynthesis, no clock — and this file is mostly that function.
 *
 * The two tests that matter most, and why:
 *
 *  1. BOOT MUST NOT PROBE. create() calls getVoices() ZERO times. On Chrome the
 *     first read is empty and a listener has to fill it later; anyone who
 *     "fixes" that by awaiting the voice list has put a speech API on the boot
 *     path of a racing game. The assertion is a call count, so that edit fails
 *     here rather than on a player's machine.
 *  2. NO SHIPPED LINE OUTLIVES ITS CARD. The real announce() strings are
 *     scraped out of js/ and planned against the real durations. A message that
 *     is still being spoken after its card has gone is the failure this whole
 *     module exists to prevent, and it is asserted against what actually ships
 *     rather than against a hypothetical.
 *
 * Run: node --test tests/unit/radio-voice.test.mjs   (npm run test:tooling-fast)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { seedLog } from "../helpers/seed-log.mjs";
import { symbolSource } from "../helpers/game-source.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { withM4 } from "../helpers/mat4-vm.mjs";
import { announceLife } from "../helpers/announce-life.mjs";
import { ROOT } from "../helpers/root.mjs";
// VM timers are UNREF'd: they still fire while a test awaits, but a cue the
// module schedules seconds ahead no longer holds the process open after the
// last assertion (measured 2026-09-24: this file sat idle for most of its run).
const unrefTimeout = (fn, ms, ...a) => { const t = setTimeout(fn, ms, ...a); t.unref?.(); return t; };
// The synth is only ever touched from its own task, never inside say() (the game
// tick): a test lets that task run before it looks at what was spoken.
const flush = () => new Promise((r) => setTimeout(r, 5));

const read = (p) => readFileSync(join(ROOT, p), "utf8");

/** A speechSynthesis stub that records every call, in order. */
function synthStub({ voices = [] } = {}) {
  const calls = [];
  return {
    calls,
    getVoices() { calls.push({ m: "getVoices" }); return voices; },
    speak(u) { calls.push({ m: "speak", text: u.text, voice: u.voice, rate: u.rate, volume: u.volume }); },
    cancel() { calls.push({ m: "cancel" }); },
    resume() { calls.push({ m: "resume" }); },
    set onvoiceschanged(fn) { this._vc = fn; },
  };
}
function load({ api = true, voices = [], stored = {}, fx = true } = {}) {
  const saved = new Map(Object.entries(stored));
  const ctx = vm.createContext({ Math, JSON, Object, Array, Number, String, Set, console, setTimeout: unrefTimeout, clearTimeout });
  seedLog(ctx);
  const synth = api ? synthStub({ voices }) : null;
  ctx.window = api ? { speechSynthesis: synth, SpeechSynthesisUtterance: function (t) { this.text = t; } } : {};
  ctx.GameAudio = { setRadioDuck() {} };
  withM4(ctx);
  vm.runInContext(read("js/audio/signal.js"), ctx, { filename: absSrc("js/audio/signal.js") });
  if (fx) vm.runInContext(read("js/audio/radio-fx.js"), ctx, { filename: absSrc("js/audio/radio-fx.js") });
  vm.runInContext(read("js/audio/radio-squelch.js"), ctx, { filename: absSrc("js/audio/radio-squelch.js") });
  vm.runInContext(read("js/audio/radio-voice.js"), ctx, { filename: absSrc("js/audio/radio-voice.js") });
  const RV = vm.runInContext("RadioVoice", ctx);
  const G = { soundOn: true, state: "race", store: { get: (k, d) => (saved.has(k) ? saved.get(k) : k === "volRadio" ? 0.8 : d), set: (k, v) => saved.set(k, v) } };
  return { RV, G, synth, saved, ctx };
}
const { RV } = load();
const P = (over = {}) => RV.plan(Object.assign({ msg: "BOX BOX BOX", life: 3, kind: "info", enabled: true, soundOn: true, state: "race", api: true, volume: 1 }, over));

// ── 1. It degrades, and boot never touches it ───────────────────────────────

test("no speechSynthesis: create() returns an inert instance and nothing throws", () => {
  const { RV: R, G } = load({ api: false });
  const v = R.create(G);
  assert.equal(v.available(), false);
  assert.equal(v.say("BOX BOX BOX", 3, "info"), false);
  v.stop(); v.unlock(); v.setEnabled(true);          // all no-ops, none may throw
  assert.equal(R.inert().say(), false);
});

test("create() never reads the voice list — boot must not wait on a speech API", () => {
  const { RV: R, G, synth } = load({ voices: [{ name: "A", lang: "en-GB", localService: true }] });
  const v = R.create(G);
  assert.equal(synth.calls.filter((c) => c.m === "getVoices").length, 0,
    "create() probed the voice list; on Chrome the first read is empty and this is how a speech API ends up on the boot path");
  assert.equal(typeof v.say, "function");
  assert.equal(typeof v.then, "undefined", "create() must be synchronous, not a thenable");
});

// ── 2. plan(): every refusal, by reason ─────────────────────────────────────

test("plan refuses for exactly one reason at a time, and names it", () => {
  assert.equal(P({ enabled: false }).reason, "off");
  assert.equal(P({ soundOn: false }).reason, "master-off");
  assert.equal(P({ api: false }).reason, "no-api");
  // The title screen's career-conflict card is not radio.
  assert.equal(P({ state: "menu" }).reason, "not-racing");
  assert.equal(P({ msg: "   " }).reason, "empty");
  assert.equal(P({ state: "count" }).speak, true, "the countdown is the race's first seconds");
  assert.equal(P().speak, true);
});

test("a line that cannot fit its card is REFUSED, never trimmed", () => {
  // These lines are diagnosis then instruction — "FRONTS ARE GOING — BRAKE
  // EARLIER". Trimming keeps the diagnosis and drops the part you act on, and a
  // truncated instruction at 300 km/h is worse than silence. Silence still
  // leaves the card, which says everything.
  const long = new Array(60).fill("WORD").join(" ");
  const p = P({ msg: long, life: 3 });
  assert.equal(p.speak, false);
  assert.equal(p.reason, "too-long");
  // …and a line that only just misses is sped up rather than refused.
  const mid = new Array(10).fill("WORD").join(" ");
  const fast = P({ msg: mid, life: 3.5 });
  assert.equal(fast.speak, true);
  assert.ok(fast.rate > RV.TONE.radio.rate, "the rate should have been raised to make it fit");
  assert.ok(fast.rate <= RV.RATE_MAX);
});

// ── 3. The three speakers, and the map that must stay total ─────────────────

test("every ANN_PRI kind resolves to a speaker, and the map agrees with radioWho", () => {
  // Scraped from js/game.js, so adding a `kind` there turns the fast gate red
  // until the radio knows about it — rather than that kind silently speaking in
  // the engineer's voice because it fell through a default.
  const g = read("js/race/announce-banner.js");
  const kinds = [...g.match(/const ANN_PRI = \{([^}]*)\}/)[1].matchAll(/"?([a-z-]+)"?\s*:/g)].map((m) => m[1]);
  assert.ok(kinds.length >= 7, `expected the ANN_PRI keys, got ${kinds.join(",")}`);
  const who = g.match(/function radioWho\(kind\) \{[\s\S]*?\n\s*\}/)[0];
  for (const k of kinds) {
    const speaker = RV.SPEAKERS[k];
    assert.ok(speaker, `ANN_PRI has "${k}" but RadioVoice.SPEAKERS does not`);
    assert.ok(RV.TONE[speaker], `speaker ${speaker} has no prosody`);
    const label = vm.runInNewContext('(' + who + ')', {RadioVoice: RV, deps: { player: () => ({ code: 'TST' }) }})(k);
    assert.equal(label, {control:'RACE CONTROL',coach:'COACH',announcer:'COMMENTARY',radio:'TST · RADIO'}[speaker]);
  }
});

// ── 4. The words, normalised ────────────────────────────────────────────────

test("speakable strips what the card shows and fixes what engines mispronounce", () => {
  const s = RV.speakable;
  assert.equal(s("BOX BOX BOX — H"), "box box box, h");
  assert.equal(s("+5s TRACK LIMITS"), "plus 5 seconds track limits");
  assert.equal(s("TRACK LIMITS 2/4"), "track limits 2 of 4");
  assert.equal(s("STOP 2.4s — P5"), "stop 2.4 seconds, P 5");
  // Caps are kept only where they are an initialism, because several engines
  // spell a short all-caps token letter by letter.
  assert.match(s("DRS ENABLED"), /^DRS enabled$/);
  // "any three capitals is a code" was the shortcut, and it spelled BOX out
  // letter by letter. A driver code reading as a word is the acceptable cost.
  assert.equal(s("VER HAS BOXED"), "ver has boxed");
  assert.equal(s("…"), "");
  assert.equal(s(null), "");
});

test("no shipped radio line outlives its card", () => {
  // The real strings and the real durations, scraped from the tree. This is the
  // assertion that keeps the feature honest as the corpus grows.
  const files = ["js/game.js", "js/race/engineer.js", "js/race/pit-lane.js", "js/race/driving-coach.js",
    "js/race/race-insights.js", "js/race/session-records.js"];
  // The card's life comes from the REAL banner (js/race/announce-banner.js
  // showAnnounce, run): a shorter floor or pad there shortens every budget here.
  const cardLife = announceLife(RV);
  let checked = 0, refused = [];
  for (const f of files) {
    for (const m of read(f).matchAll(/announce\(\s*"([^"]{4,})"\s*,\s*([\d.]+)\s*(?:,\s*"([a-z-]+)")?\s*\)/g)) {
      const [, msg, dur, kind] = m;
      const life = cardLife(msg, +dur, kind || "race");
      const p = P({ msg, life, kind: kind || "race" });
      checked++;
      if (!p.speak) refused.push(`${f}: "${msg}" (${p.reason})`);
    }
  }
  assert.ok(checked >= 10, `expected to find the shipped lines, found ${checked}`);
  // A SHORT, NAMED list, the way the repo handles every other justified
  // exception. Both of these are prose rather than radio: onboarding copy and a
  // drill refusal, neither of which is a call about something happening now.
  // A NEW entry here means somebody wrote a radio line nobody can hear.
  const ALLOWED_LONG = [
    'js/game.js: "ROOKIE — the car brakes, steers and accelerates with you. Turn it down in SETTINGS as you get quicker." (too-long)',
    'js/race/race-insights.js: "A START DRILL NEEDS OTHER CARS ON THE GRID" (too-long)',
  ];
  assert.deepEqual(refused.filter((r) => !ALLOWED_LONG.includes(r)), [],
    "these shipped lines cannot be spoken inside their card");
});

// ── 5. The speak path, at the API boundary ──────────────────────────────────

test("a preempt is cancel-then-speak-then-RESUME, which is the bug workaround", async () => {
  // Bugzilla 1522074 (open, Firefox AND Chrome): a speak() directly after a
  // cancel() is silently dropped. Without resume() the line that goes missing
  // is the PENALTY that interrupted, not the wear report it interrupted — the
  // priority order inverts in the audio channel while the picture gets it
  // right, which is worse than never speaking at all.
  const { RV: R, G, synth } = load({ stored: { radioVoice: true }, voices: [{ name: "A", lang: "en-GB", localService: true }] });
  const v = R.create(G);
  assert.equal(v.say("TYRES AT 50%", 3, "info"), true);
  assert.equal(synth.calls.filter((c) => c.m !== "getVoices").length, 0, "nothing touches the synth inside the game tick");
  await flush();
  assert.equal(v.say("5 SECOND PENALTY", 3, "penalty-hit"), true);
  await flush();
  const seq = synth.calls.filter((c) => ["cancel", "speak", "resume"].includes(c.m)).map((c) => c.m);
  // No cancel before the first line (nothing was speaking — a cancel on every
  // line was synchronous IPC in every frame), and resume() only after a cancel.
  assert.deepEqual(seq, ["speak", "cancel", "speak", "resume"]);
  const spoken = synth.calls.filter((c) => c.m === "speak");
  assert.match(spoken.at(-1).text, /penalty/, "the interrupting line is the one left speaking");
});

test("an empty voice list still speaks — the platform default, not a refusal", async () => {
  // An empty getVoices() (Chrome's first read, a synth with nothing installed)
  // leaves the platform to pick. A design that requires a voice object before
  // speaking would be silent there. (iOS returns a partial list: see W19 below.)
  const { RV: R, G, synth } = load({ stored: { radioVoice: true }, voices: [] });
  const v = R.create(G);
  assert.equal(v.say("BOX BOX BOX", 3, "info"), true);
  await flush();
  const spoke = synth.calls.find((c) => c.m === "speak");
  assert.equal(spoke.voice, null, "voice = null is legal and is what Safari needs");
});

test("a REMOTE voice is never chosen — its lead-in is unbounded", async () => {
  const { RV: R, G, synth } = load({ stored: { radioVoice: true },
    voices: [{ name: "Google UK", lang: "en-GB", localService: false }, { name: "Local", lang: "en-GB", localService: true }] });
  const v = R.create(G);
  v.say("BOX BOX BOX", 3, "info");
  await flush();
  const spoke = synth.calls.find((c) => c.m === "speak");
  assert.equal(spoke.voice && spoke.voice.name, "Local");
});

test("a card that will not be spoken still ends the words of the card it replaced", async () => {
  // The shipped defaults: TEAM RADIO off, the announcer on.
  const { RV: R, G, synth } = load();
  G.announcer = { enabled: () => true };
  const v = R.create(G);
  assert.equal(v.say("GASLY MAKES THE MOVE ON BOTTAS", 4, "comm"), true);
  await flush();
  assert.ok(synth.calls.some((c) => c.m === "speak"), "precondition: the commentator is talking");
  const cancels = synth.calls.filter((c) => c.m === "cancel").length;
  assert.equal(v.say("SAFETY CAR, SAFETY CAR. NO OVERTAKING", 3, "race"), false, "precondition: TEAM RADIO off does not speak the flag");
  await flush();
  assert.ok(synth.calls.filter((c) => c.m === "cancel").length > cancels, "the commentary kept talking over the flag card");
});

test("the setting round-trips, and turning it off stops a line in flight", async () => {
  const { RV: R, G, synth, saved } = load({ stored: { radioVoice: true } });
  const v = R.create(G);
  assert.equal(v.say("BOX BOX BOX", 3, "info"), true);
  await flush();
  v.setEnabled(false);
  await flush();
  assert.ok(synth.calls.some((c) => c.m === "cancel"), "disabling must silence what is already speaking");
  assert.equal(v.say("BOX BOX BOX", 3, "info"), false);
  assert.equal(v.setVolume(2), 1, "volume clamps to 0..1");
  assert.equal(v.setVolume(-1), 0);
  // Default is OFF: a fresh store speaks nothing until asked.
  const blank = load();
  assert.equal(blank.RV.create(blank.G).say("BOX BOX BOX", 3, "info"), false, "the radio ships OFF");
  assert.equal(blank.saved.has("radioVoice"), false, "create() must not write the setting; the panel owns it");
});

// ── 8. PER-CHANNEL TUNING ────────────────────────────────────────────────────
// sameTone, not deepEqual: toneFor() builds its result inside the vm realm the
// module is loaded in, so a strict deepEqual against a host-realm literal fails
// on prototype identity with every value matching. That has now cost three
// tests in this repo; compare the numbers.
const sameTone = (got, want, msg) => {
  assert.equal(got.pitch, want.pitch, `${msg}: pitch`);
  assert.equal(got.rate, want.rate, `${msg}: rate`);
};
// The three channels were always distinct (SPEAKERS/TONE); what is new is that
// a player may re-voice and re-tune each one. The risk is not a crash — it is a
// stored value silencing a channel, because the tune comes out of localStorage
// and can be stale, hand-edited, or from a machine with different voices.

test("toneFor is the shipped default until a tune overrides it, per channel", () => {
  for (const sp of Object.keys(RV.TONE)) {
    sameTone(RV.toneFor(sp, null), RV.TONE[sp], `${sp}: no tune must be the shipped prosody`);
    sameTone(RV.toneFor(sp, {}), RV.TONE[sp], `${sp}: an empty tune is no tune`);
  }
  // One channel tuned leaves the other two alone — that is what "per group" means.
  const t = { coach: { pitch: 1.4, rate: 0.8 } };
  sameTone(RV.toneFor("coach", t), { pitch: 1.4, rate: 0.8 }, "coach takes its tune");
  sameTone(RV.toneFor("control", t), RV.TONE.control, "control is untouched by coach's tune");
});

test("a junk or out-of-range tune falls back rather than silencing a channel", () => {
  // Every one of these is reachable: a hand-edited store, a save from a build
  // with a wider range, a half-written record. None may produce a pitch or rate
  // the speech API rejects — the card is the floor, the voice is the extra.
  const bad = [undefined, null, NaN, "loud", Infinity, -1, 0, 99, {}, []];
  for (const v of bad) {
    const t = RV.toneFor("radio", { radio: { pitch: v, rate: v } });
    assert.ok(Number.isFinite(t.pitch) && t.pitch >= RV.PITCH_MIN && t.pitch <= RV.PITCH_MAX,
      `pitch ${String(v)} produced ${t.pitch}`);
    assert.ok(Number.isFinite(t.rate) && t.rate >= RV.RATE_MIN && t.rate <= RV.RATE_MAX,
      `rate ${String(v)} produced ${t.rate}`);
  }
  // A partial record keeps the default for the field it omits.
  assert.equal(RV.toneFor("radio", { radio: { pitch: 1.5 } }).rate, RV.TONE.radio.rate);
});

test("a tuned rate reaches plan, and the card budget still wins over it", () => {
  const base = { msg: "box box", life: 3, kind: "box", enabled: true, soundOn: true, state: "race", api: true };
  assert.equal(RV.plan(base).rate, RV.TONE.radio.rate, "untuned is the shipped rate");
  assert.equal(RV.plan({ ...base, tune: { radio: { rate: 0.7 } } }).rate, 0.7, "a tuned rate is used");
  assert.equal(RV.plan({ ...base, tune: { radio: { pitch: 1.3 } } }).pitch, 1.3);
  // THE BUDGET OVERRIDES THE PREFERENCE, and that is not a bug to report as
  // "the slider does nothing": a long line at a slow rate outlives its card, so
  // plan() lifts it to RATE_MAX and refuses only if it STILL will not fit.
  const long = { ...base, msg: "box box box this lap we are switching to the hard tyre and expect traffic", life: 3 };
  const slow = RV.plan({ ...long, tune: { radio: { rate: 0.6 } } });
  assert.ok(slow.rate === RV.RATE_MAX || !slow.speak,
    `a slow tune on a long line must be sped up or refused, got rate ${slow.rate} speak ${slow.speak}`);
});

test("the tune cannot reach a channel that does not exist", () => {
  // SPEAKERS maps every kind onto one of three; a tune keyed by anything else
  // is a stale save, and must not become a fourth channel by accident.
  const t = { engineer: { pitch: 1.5, rate: 1.3 } };
  for (const sp of Object.keys(RV.TONE)) {
    sameTone(RV.toneFor(sp, t), RV.TONE[sp], `${sp} was moved by a tune for a channel that does not exist`);
  }
  // An unknown speaker resolves to the driver's channel, never to undefined.
  sameTone(RV.toneFor("nobody", null), RV.TONE.radio, "an unknown speaker is the driver's channel");
});

test("every channel has a preview line, and it survives speakable()", () => {
  for (const sp of Object.keys(RV.TONE)) {
    const line = RV.SAMPLE[sp];
    assert.ok(line && line.length > 10, `${sp}: no sample line to preview with`);
    const said = RV.speakable(line);
    assert.ok(said.length > 5, `${sp}: sample normalises to "${said}"`);
    assert.ok(!/[A-Z]{2,}/.test(said.replace(/\b(DRS|ERS|VSC|SC|MGU|PB|P\d{1,2})\b/g, "")),
      `${sp}: sample leaves an all-caps token engines spell out: "${said}"`);
  }
  // The control sample carries a penalty, which is the speakable() case that
  // matters most — "+5s" must become words, not be read as punctuation.
  assert.match(RV.speakable(RV.SAMPLE.control), /plus 5 seconds/);
});

// The INSTANCE side of tuning — the pure half is above; these are the parts that
// touch the store and the synth, exercised through the same stub the voice tests
// use. The VM game harness cannot reach any of this: it has no speechSynthesis,
// so create() hands back inert() and every setter is a no-op that returns false.

test("voice master scales each speaker independently and silent channels never duck", () => {
  const { RV, G, synth } = load({ stored: { radioVoice: true, radioPack: false } });
  const r = RV.create(G);
  r.setTune("radio", { level: 0.5 });
  assert.equal(r.volume("radio"), 0.4);
  assert.equal(r.volume("control"), 0.8);
  assert.equal(r.preview("radio"), true);
  assert.equal(synth.calls.filter((c) => c.m === "speak").at(-1).volume, 0.4);
  r.setTune("radio", { level: 0 });
  assert.equal(r.say("Box now", 5, "info"), false);
  assert.equal(r.preview("radio"), false);
  assert.equal(r.volume(), 0.8);
});

const LOCAL = (name, lang = "en-GB") => ({ name, lang, localService: true });

test("a tune round-trips through the store, per channel, and resets", () => {
  const { RV, G, saved } = load({ stored: { radioVoice: true } });
  const r = RV.create(G);
  assert.equal(r.available(), true, "the stub synth must give a live instance, not inert()");

  assert.equal(r.setTune("coach", { pitch: 1.3, rate: 0.8 }), true);
  assert.equal(r.tuneFor("coach").pitch, 1.3);
  assert.equal(r.tuneFor("coach").rate, 0.8);
  // The OTHER channels are untouched — the whole point of "per group".
  assert.equal(r.tuneFor("radio").rate, RV.TONE.radio.rate);
  assert.equal(r.tuneFor("control").pitch, RV.TONE.control.pitch);

  // One key, one object — the store guard wants a key to mean one type.
  const stored = saved.get("voiceTune");
  assert.ok(stored && typeof stored === "object", "voiceTune must persist as one record");
  assert.deepEqual(Object.keys(stored), ["coach"], "only the tuned channel is written");

  assert.equal(r.setTune("coach", null), true, "a null patch resets");
  assert.equal(r.tuneFor("coach").pitch, RV.TONE.coach.pitch, "reset is the shipped default again");
  assert.equal(r.setTune("nobody", { pitch: 1.2 }), false, "an unknown channel is refused, not created");
});

test("a stored tune is read at create() and reaches the utterance", async () => {
  const { RV, G, synth } = load({
    voices: [LOCAL("Alpha"), LOCAL("Beta")],
    stored: { radioVoice: true, voiceTune: { radio: { pitch: 1.25, rate: 0.9, name: "Beta" } } },
  });
  const r = RV.create(G);
  r.say("box box", 9, "box");
  await flush();
  const spoke = synth.calls.filter((c) => c.m === "speak").pop();
  assert.ok(spoke, "nothing was spoken");
  assert.equal(spoke.rate, 0.9, "the stored rate must reach the utterance");
  assert.equal(spoke.voice && spoke.voice.name, "Beta", "the stored voice must be the one chosen");
});

test("a stored voice that is no longer installed falls back, it does not silence the channel", async () => {
  // The realistic case: the save was made on another machine, or an OS update
  // removed a voice. Picking by NAME is what makes this recoverable at all — a
  // stored INDEX would silently become a different voice instead.
  const { RV, G, synth } = load({
    voices: [LOCAL("Alpha"), LOCAL("Beta")],
    stored: { radioVoice: true, voiceTune: { radio: { name: "A Voice That Left" } } },
  });
  const r = RV.create(G);
  assert.equal(r.say("box box", 9, "box"), true, "a missing voice must not stop the line");
  await flush();
  const spoke = synth.calls.filter((c) => c.m === "speak").pop();
  assert.ok(spoke.voice && spoke.voice.name, "it fell through to no voice at all");
  assert.ok(["Alpha", "Beta"].includes(spoke.voice.name), "it must land on an installed voice");
});

test("preview speaks the channel being tuned, with the TEAM RADIO switch either way", () => {
  const { RV, G, synth } = load({ voices: [LOCAL("Alpha")], stored: { radioVoice: true } });
  const r = RV.create(G);
  assert.equal(r.preview("control"), true);
  const spoke = synth.calls.filter((c) => c.m === "speak").pop();
  assert.match(spoke.text, /plus 5 seconds/, "the control sample is the penalty line, spoken");
  assert.equal(spoke.rate, RV.TONE.control.rate, "…at that channel's prosody");

  // A preview is NOT a say(): plan() refuses everything outside a race on
  // purpose, and the settings panel is exactly that case.
  //
  // IT IS ALSO NOT GATED ON THE SWITCH, and it was until 2026-09-20. TEAM RADIO
  // ships OFF, so in the shipped state every TEST button on the settings sheet
  // did nothing while the copy beside them promised "TEST to hear it without
  // starting a race" — a dead control with no explanation. Pressing TEST is the
  // consent; the switch keeps the meaning that matters, below.
  const off = load({ voices: [LOCAL("Alpha")], stored: { radioVoice: false } });
  const silent = off.RV.create(off.G);
  assert.equal(silent.preview("control"), true, "TEST must work on the sheet that offers it");
  assert.equal(silent.say("box box", 9, "box"), false,
    "…and OFF still means off where it counts: the radio stays silent through the race");
});

test("master sound silences a preview — that switch means silence", () => {
  // speechSynthesis is not in the WebAudio graph, so nothing else stops it.
  const q = load({ voices: [LOCAL("Alpha")], stored: { radioVoice: true } });
  q.G.soundOn = false;
  assert.equal(q.RV.create(q.G).preview("control"), false);
});

/* ── A PREEMPTED LINE MUST NOT TURN OFF THE ONE THAT REPLACED IT ─────────────
 *
 * Found by survey 2026-09-18, and it lands on exactly the lines this module was
 * built for. `deadline` and the music duck are instance state, and every
 * utterance shared ONE handler. speechSynthesis fires a cancelled line's
 * end/error ASYNCHRONOUSLY — after the replacement has started — so the dead
 * line's callback ran against the live one: it released the music duck under a
 * penalty call that was still speaking, and cleared that call's hard stop, the
 * one guarantee this module documents itself as providing ("spoken after it
 * left the screen").
 *
 * The stub below models the ONE behaviour the existing synthStub does not: a
 * cancel() ends the utterance that was speaking, on a later turn. That is not
 * embellishment — it is the whole bug.
 */
function lateCancelSynth() {
  const calls = [];
  let speaking = null;
  const pendingEnds = [];
  return {
    calls,
    getVoices() { return []; },
    speak(u) { calls.push({ m: "speak", text: u.text }); speaking = u; },
    cancel() {
      calls.push({ m: "cancel" });
      // The browser does not call this synchronously; queue it for the test to
      // release once the replacement line is already under way.
      if (speaking) { pendingEnds.push(speaking); speaking = null; }
    },
    resume() { calls.push({ m: "resume" }); },
    set onvoiceschanged(fn) { this._vc = fn; },
    /** Fire every queued end/error, the way the engine eventually does. */
    flushEnds() { const q = pendingEnds.splice(0); for (const u of q) if (u.onend) u.onend(); return q.length; },
  };
}

function loadWithSynth(synth) {
  const ducks = [];
  const ctx = vm.createContext({ Math, JSON, Object, Array, Number, String, Set, console, setTimeout: unrefTimeout, clearTimeout });
  seedLog(ctx);
  ctx.window = { speechSynthesis: synth, SpeechSynthesisUtterance: function (t) { this.text = t; } };
  ctx.GameAudio = { setRadioDuck(on) { ducks.push(!!on); } };
  withM4(ctx); vm.runInContext(read("js/audio/radio-voice.js"), ctx, { filename: absSrc("js/audio/radio-voice.js") });
  const RV = vm.runInContext("RadioVoice", ctx);
  const G = { soundOn: true, state: "race", store: { get: (k, d) => (k === "radioVoice" ? true : d), set: () => {} } };
  return { voice: RV.create(G), ducks };
}

test("a cancelled line's late end does not un-duck the line that replaced it", async () => {
  const synth = lateCancelSynth();
  const { voice, ducks } = loadWithSynth(synth);
  assert.equal(voice.say("Brake a little earlier here", 3, "coach"), true, "the coach line speaks");
  await flush();
  assert.equal(voice.say("Car 44, track limits — +5s penalty", 3, "penalty-hit"), true, "the penalty preempts it");
  await flush();
  const duckedBefore = ducks[ducks.length - 1];
  assert.equal(duckedBefore, true, "the penalty is speaking, so the music is ducked");

  assert.equal(synth.flushEnds(), 1, "the cancelled coach line reports its end, late");
  assert.equal(ducks[ducks.length - 1], true,
    "the DEAD coach line released the duck while the penalty was still speaking — the music jumps back up " +
    "underneath the one line the player most needs to hear");
});

test("a cancelled line's late end does not disarm the replacement's hard stop", async () => {
  const synth = lateCancelSynth();
  const { voice } = loadWithSynth(synth);
  voice.say("Brake a little earlier here", 3, "coach");
  // ONE word and a 0.6 s life: budget = life - LEAD_RESERVE(0.25) = 0.35 s, which
  // beats estimate("box") at RATE_MAX (1 / (2.4 * 1.35) = 0.31 s) so the line is
  // actually spoken, and puts the hard stop 350 ms out — inside this test rather
  // than behind a fake clock. A first draft asked for a 100 ms budget and plan()
  // rightly refused to speak a 2.5 s penalty call into it, so nothing armed.
  assert.equal(voice.say("Box", 0.6, "penalty-hit"), true, "the preempting line must actually speak");
  synth.flushEnds();                       // the dead coach line, arriving late
  const cancelsBefore = synth.calls.filter((c) => c.m === "cancel").length;
  await new Promise((r) => setTimeout(r, 520));
  const cancelsAfter = synth.calls.filter((c) => c.m === "cancel").length;
  assert.ok(cancelsAfter > cancelsBefore,
    "the penalty's hard stop never fired: a stale handler had cleared it, so a line whose end event never " +
    "arrives keeps the radio open and the music ducked for the rest of the race");
});

test("an engine that ends an utterance inside speak() releases ownership without a stale deadline", () => {
  // Claiming `current` BEFORE speak() rather than after. Some engines report a
  // refused utterance immediately, synchronously, from inside speak() — and if
  // the line has not been claimed yet, its OWN end runs as a stranger: the duck
  // it just raised is never released and the radio stays open over the music
  // for the rest of the session. Mutation-checked: move the claim after speak()
  // and this is the test that fails.
  const ducks = [];
  const calls = [];
  const synth = {
    calls, getVoices: () => [], cancel() { calls.push({ m: "cancel" }); }, resume() {},
    speak(u) { calls.push({ m: "speak" }); if (u.onend) u.onend(); },   // ends where it starts
    set onvoiceschanged(fn) { this._vc = fn; },
  };
  const timers = new Map(); let timerId = 0;
  const ctx = vm.createContext({ Math, JSON, Object, Array, Number, String, Set, console,
    setTimeout(fn) { const id = ++timerId; timers.set(id, fn); return id; }, clearTimeout(id) { timers.delete(id); } });
  seedLog(ctx);
  ctx.window = { speechSynthesis: synth, SpeechSynthesisUtterance: function (t) { this.text = t; } };
  ctx.GameAudio = { setRadioDuck(on) { ducks.push(!!on); } };
  withM4(ctx); vm.runInContext(read("js/audio/radio-voice.js"), ctx, { filename: absSrc("js/audio/radio-voice.js") });
  const RV = vm.runInContext("RadioVoice", ctx);
  const voice = RV.create({ soundOn: true, state: "race",
    store: { get: (k, d) => (k === "radioVoice" ? true : d), set: () => {} } });

  assert.equal(voice.say("Box", 3, "info"), true);
  const [id, speak] = timers.entries().next().value; timers.delete(id); speak();
  assert.equal(calls.filter(c => c.m === "speak").length, 1, "the deferred speech path actually ran");
  assert.equal(voice.busy(), false);
  assert.equal(timers.size, 0, "a finished utterance cannot later stop another channel or its duck");
  assert.equal(ducks[ducks.length - 1], false,
    "the utterance ended, so the duck must be released — a line whose end ran before it was claimed leaves " +
    "the music ducked with nothing speaking");
});

/* ── THE iOS PRIMING GESTURE ─────────────────────────────────────────────────
 *
 * Reported 2026-09-18: on iPhone/iPad, nothing is EVER spoken — not a penalty,
 * not the coach, not even the settings preview. Two earlier fixes in this file
 * were both about what happens after a line starts, so neither could have
 * helped: on iOS no line ever started.
 *
 * WebKit refuses speechSynthesis.speak() outside a user gesture until the engine
 * has been primed by a speak() INSIDE one, and unlock() — called from the game's
 * first-gesture listener and from the radio toggle's own click — is the only
 * place that ever happens. It did `u.volume = 0; speak(u); cancel();`, which
 * primes nothing: cancelling in the same turn discards the utterance before it
 * is processed, and a muted utterance is not reliably counted. Every later say()
 * runs in the race loop, outside any gesture, so every one was refused.
 *
 * These pin the two halves, because both are invisible on every desktop engine —
 * which is precisely why it shipped.
 */
test("unlock() does not cancel the utterance that primes the engine", () => {
  const { RV, G, synth } = load();
  RV.create(G).unlock();
  const seq = synth.calls.filter((c) => ["speak", "cancel"].includes(c.m)).map((c) => c.m);
  assert.deepEqual(seq, ["speak"],
    "a cancel() in the same turn discards the priming utterance before iOS processes it, spending the one " +
    "gesture the platform gives us and leaving the engine locked for the rest of the session");
});

test("unlock() primes with an audible-volume utterance, not a muted one", () => {
  const { RV, G, synth } = load();
  RV.create(G).unlock();
  const spoke = synth.calls.find((c) => c.m === "speak");
  assert.ok(spoke, "unlock must speak");
  assert.ok(spoke.volume > 0,
    "WebKit does not reliably count a MUTED utterance as the audible speak that unlocks the engine; a space " +
    "has no phonemes so it stays inaudible whatever the volume says");
});

test("LAZY_AUDIO: after the inert stub, create() re-primes on the next valid gesture only", () => {
  /* Title boots G.radio as inert(); firstGesture() calls unlock() on the stub (noop). When LAZY_AUDIO
   * binds the real module, WebKit still needs a speak() inside a user gesture — platform-session will
   * not fire again. RadioVoice.create() must arm one-shot listeners with the same activation filters. */
  const docListeners = new Map();
  const doc = {
    hidden: false,
    getElementById: () => null,
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const arr = docListeners.get(type);
      if (!arr) return;
      const i = arr.indexOf(fn);
      if (i >= 0) arr.splice(i, 1);
    },
  };
  const dispatch = (type, extra = {}) => {
    const e = Object.assign({ type }, extra);
    for (const fn of [...(docListeners.get(type) || [])]) fn(e);
  };
  const primingSpeaks = (calls) => calls.filter((c) => c.m === "speak" && c.text === " ");

  const ctx = vm.createContext({ Math, JSON, Object, Array, Number, String, Set, console, setTimeout: unrefTimeout, clearTimeout });
  seedLog(ctx);
  const synth = synthStub();
  ctx.window = { speechSynthesis: synth, SpeechSynthesisUtterance: function (t) { this.text = t; } };
  ctx.document = doc;
  ctx.MutationObserver = function () { this.observe = () => {}; };
  ctx.GameAudio = { setRadioDuck() {} };
  vm.runInContext(read("js/ui/platform-session.js"), ctx, { filename: absSrc("js/ui/platform-session.js") });
  withM4(ctx); vm.runInContext(read("js/audio/radio-voice.js"), ctx, { filename: absSrc("js/audio/radio-voice.js") });
  const RV = vm.runInContext("RadioVoice", ctx);
  const G = { soundOn: true, state: "race", store: { get: (_k, d) => d, set: () => {} } };

  RV.inert().unlock();
  assert.equal(primingSpeaks(synth.calls).length, 0, "the inert stub must not prime speechSynthesis");

  RV.create(G);
  assert.equal(primingSpeaks(synth.calls).length, 0, "create() must not speak until the next gesture");

  dispatch("keydown", { key: "Escape" });
  assert.equal(primingSpeaks(synth.calls).length, 0, "Escape is not activation-triggering");

  dispatch("click");
  assert.equal(primingSpeaks(synth.calls).length, 1,
    "the first valid gesture after LAZY bind must run unlock()'s priming speak");

  const EVTS = ["pointerdown", "pointerup", "touchend", "keydown", "click"];
  for (const t of EVTS) assert.equal((docListeners.get(t) || []).length, 0, `${t} listener must be removed after priming`);

  dispatch("click");
  assert.equal(primingSpeaks(synth.calls).length, 1, "already primed — no second priming speak");
});

/* ── ASKED vs STARTED: the counter that ends the guessing ────────────────────
 *
 * Three rounds of "still isn't working" came from one gap: a speech engine that
 * REFUSES a speak() does it silently — no error, no event, nothing logged — so
 * "we never asked" and "we asked and the platform swallowed it" are the same
 * symptom from outside. They need opposite fixes. debug().asked and .started
 * separate them, and js/audio/panel.js prints the verdict where the player can
 * read it instead of relaying a feeling.
 */
test("debug() separates what we asked for from what the engine started", async () => {
  const calls = [];
  let pending = null;
  const synth = {
    getVoices: () => [], cancel() {}, resume() {},
    speak(u) { calls.push(u); pending = u; },
    set onvoiceschanged(fn) { this._vc = fn; },
    /** The engine actually beginning — what iOS never does when unprimed. */
    begin() { if (pending && pending.onstart) pending.onstart(); },
  };
  const ctx = vm.createContext({ Math, JSON, Object, Array, Number, String, Set, console, setTimeout: unrefTimeout, clearTimeout });
  seedLog(ctx);
  ctx.window = { speechSynthesis: synth, SpeechSynthesisUtterance: function (t) { this.text = t; } };
  ctx.GameAudio = { setRadioDuck() {} };
  withM4(ctx); vm.runInContext(read("js/audio/radio-voice.js"), ctx, { filename: absSrc("js/audio/radio-voice.js") });
  const RV = vm.runInContext("RadioVoice", ctx);
  const voice = RV.create({ soundOn: true, state: "race",
    store: { get: (k, d) => (k === "radioVoice" ? true : d), set: () => {} } });

  assert.deepEqual([voice.debug().asked, voice.debug().started], [0, 0], "nothing attempted yet");

  voice.say("Box", 3, "info");
  await flush();
  assert.equal(voice.debug().asked, 1, "the speak was handed to the platform");
  assert.equal(voice.debug().started, 0,
    "...and the engine has not begun it — which is exactly the state an unprimed iOS engine sits in for ever, " +
    "reporting nothing, and is what the panel must be able to tell the player");

  synth.begin();
  assert.equal(voice.debug().started, 1, "onstart is the only proof a line was actually voiced");
});

test("the settings preview counts too — it speaks directly, bypassing plan()", () => {
  // The preview is the player's one test button. If it is silent and uncounted,
  // pressing it teaches them nothing.
  const { RV, G, synth } = load();
  const voice = RV.create(Object.assign({}, G, { soundOn: true }));
  voice.setEnabled(true);
  voice.preview("control");
  assert.ok(voice.debug().asked > 0, "a preview must be counted like any other attempt");
});

test("every channel the radio partitions into is a considered decision in the engine", () => {
  // TWO TABLES, ONE FACT. RadioVoice.SPEAKERS maps a `kind` onto a channel and
  // js/audio/radio-fx.js RADIO_CH gives that channel its click, hiss and squelch.
  // A channel added to one and forgotten in the other is silent — which is the
  // right default, and exactly why it would never be noticed. This is what makes
  // the silence deliberate.
  const RV = load().RV;
  const engine = read("js/audio/radio-fx.js");
  const table = engine.match(/const RADIO_CH = Object\.freeze\(\{([\s\S]*?)\}\);/);
  assert.ok(table, "could not find RADIO_CH in js/audio/radio-fx.js");
  const voiced = new Set([...table[1].matchAll(/^\s*(\w[\w-]*):/gm)].map((m) => m[1]));
  // `coach` is the deliberate omission: the driving coach is not on a radio.
  // `announcer` too: in-race commentary (kind "comm") is the TV booth, not a
  // radio transmission, so it gets no click, hiss or squelch.
  const SILENT = new Set(["coach", "announcer"]);
  for (const ch of new Set(Object.values(RV.SPEAKERS)))
    assert.ok(voiced.has(ch) || SILENT.has(ch),
      `channel "${ch}" has no entry in RADIO_CH and is not in this test's silent set — decide which`);
  for (const ch of voiced)
    assert.ok(!SILENT.has(ch), `"${ch}" is listed as silent here but RADIO_CH gives it a sound`);
});

test("the sting is gated on the session, exactly as plan() is", () => {
  // showAnnounce draws MENU cards too — the title screen's save-conflict card is
  // the one plan() names. A radio squelch under it claims a transmission that is
  // not happening, on a screen where no car is running.
  const game = read("js/race/announce-banner.js");
  assert.match(game, /if \(\(deps\.state\(\)\) === "race" \|\| \(deps\.state\(\)\) === "count"\) GameAudio\.radioSting\(/);
  // ...and the VOICE gets the same channel's cue length as its lead, from the
  // engine rather than a second copy of the note table, so the words start when
  // the figure ends instead of underneath it.
  assert.match(game, /GameAudio\.radioLeadS\(_annCh\)/);
  assert.match(game, /\(deps\.radioVoice\(\)\)\.say\(msg, announceT, kind, _annLead\)/);
});

test("waiting for the courtesy figure costs no shipped line its voice", () => {
  /* THE WORDS NOW START AFTER THE CUE, which means the cue comes out of the
   * budget — and a budget that shrinks can silence a line that used to fit.
   * This is the measurement that says it does not. The engineer's figure is
   * four notes (~0.425 s) and race control's is two (~0.25 s); the lead is read
   * from js/audio/radio-fx.js so the two cannot drift.
   *
   * A NEW entry here means the cue just took a line off the air, and the
   * trade has to be made deliberately rather than discovered by a player. */
  const { ctx } = load();
  const leadOf = vm.runInContext("GameAudioRadioFx", ctx).leadS;
  const leads = { control: leadOf("control"), radio: leadOf("radio"), coach: 0 };
  assert.ok(leads.radio > 0.3, "the engineer's figure should be four notes: " + leads.radio);
  assert.ok(leads.control > 0.1 && leads.control < leads.radio, "race control's is shorter: " + leads.control);

  const files = ["js/game.js", "js/race/engineer.js", "js/race/pit-lane.js", "js/race/driving-coach.js",
    "js/race/race-insights.js", "js/race/session-records.js"];
  let checked = 0; const newlyMute = [];
  for (const f of files) {
    for (const m of read(f).matchAll(/announce\(\s*"([^"]{4,})"\s*,\s*([\d.]+)\s*(?:,\s*"([a-z-]+)")?\s*\)/g)) {
      const [, msg, dur, kind0] = m, kind = kind0 || "race";
      const life = Math.max(3, (+dur || 1.6) + 0.5);
      const lead = leads[RV.SPEAKERS[kind] || "radio"] || 0;
      checked++;
      if (P({ msg, life, kind, lead: 0 }).speak && !P({ msg, life, kind, lead }).speak)
        newlyMute.push(`${f}: "${msg}" (${life.toFixed(1)} s card, ${lead.toFixed(3)} s cue)`);
    }
  }
  assert.ok(checked >= 10, `expected to find the shipped lines, found ${checked}`);
  assert.deepEqual(newlyMute, [], "the courtesy figure silenced these lines");
});

test("a preempt during the cue cancels the line waiting behind it", () => {
  /* The lead is a window where a speak is SCHEDULED but not yet handed over.
   * Without clearing it, the line that was interrupted arrives on top of the
   * line that interrupted it — the same inversion `current` prevents one step
   * later, and the case this game produces every time a penalty cuts in.
   *
   * ITS OWN CLOCK, because a real setTimeout fires long after a synchronous
   * test has returned: with the platform timer this passed whether or not
   * stop() cancelled anything, which is a test that cannot fail. */
  const timers = [];
  const ctx = vm.createContext({ Math, JSON, Object, Array, Number, String, Set, console,
    setTimeout: (fn, ms) => { timers.push({ fn, ms, live: true }); return timers.length; },
    clearTimeout: (id) => { const t = timers[id - 1]; if (t) t.live = false; } });
  seedLog(ctx);
  const synth = synthStub({ voices: [{ name: "A", lang: "en-GB", localService: true }] });
  ctx.window = { speechSynthesis: synth, SpeechSynthesisUtterance: function (t) { this.text = t; } };
  ctx.GameAudio = { setRadioDuck() {} };
  withM4(ctx); vm.runInContext(read("js/audio/radio-voice.js"), ctx, { filename: absSrc("js/audio/radio-voice.js") });
  const saved = new Map([["radioVoice", true]]);
  const v = vm.runInContext("RadioVoice", ctx).create({
    soundOn: true, state: "race",
    store: { get: (k, d) => (saved.has(k) ? saved.get(k) : d), set: (k, x) => saved.set(k, x) },
  });
  const spoke = () => synth.calls.filter((c) => c.m === "speak").length;
  assert.equal(v.say("TYRES AT 50%", 3, "info", 0.4), true, "the wear report is scheduled behind its cue");
  assert.equal(spoke(), 0, "...and has not been handed over yet");
  v.stop();
  for (const t of timers) if (t.live) t.fn();          // the clock runs on regardless
  assert.equal(spoke(), 0, "a stop during the lead must cancel the pending speak, not let it fire");
});

test("quitting to the title ends the radio, not just the card", () => {
  // The hiss bed was torn down only by RadioVoice's #announce observer — the
  // VOICE's teardown, which is never registered at all on a browser without
  // speechSynthesis. Quitting mid-transmission then left the radio running over
  // the title screen. quitToMenu already ends every other session thing.
  const quit = symbolSource("function quitToMenu()");
  assert.match(quit, /GameAudio\.radioStingStop\(\)/,
    "quitToMenu must end the sting itself rather than borrow the voice's observer");
  assert.match(quit, /banner\.clear\(\)/, "…on the same pass that empties the announce queue");
  assert.match(read("js/race/announce-banner.js"), /_annQueue\.length = 0/, "banner.clear still drops the queued line");
  // Spotter speaks on VoicePack channel "spotter" without RadioVoice.current, so
  // hiding #announce only calls stop() (engineer) or radioStingStop — never
  // pack.stop(). raceRadio.update (which would pack.stop("spotter") on !race)
  // lives AFTER `if (state !== "race") return` in update(), so the next tick
  // never reaches it. halt() is the pause/pit contract: every pack channel.
  assert.match(quit, /radioVoice\.halt\(\)/,
    "quitToMenu must halt every pack channel (spotter included), not only the sting");
});

// ── Regressions from the 2026-09-24 integration audit ───────────────────────

test("the radio never cancels speech that is not its own (the announcer shares the synth)", async () => {
  const { RV: R, G, synth } = load({ stored: { radioVoice: true } });
  synth.speaking = true;                       // the announcer is mid-read
  const v = R.create(G);
  v.stop();
  v.setEnabled(false); v.setEnabled(true);
  await flush();
  assert.equal(synth.calls.filter((c) => c.m === "cancel").length, 0, "no global cancel while nothing of ours is queued");
});

test("a line's own preempt cancels synchronously, before anything else can start speaking", async () => {
  const { RV: R, G, synth } = load({ stored: { radioVoice: true } });
  const v = R.create(G);
  v.say("TYRES AT 50%", 3, "info");
  await flush();                               // our line is on the synth
  v.stop();
  const n = synth.calls.length;
  assert.equal(synth.calls[n - 1].m, "cancel", "cancelled in the same task as stop()");
  // Something else (the announcer's wrap-up) speaks next, in the same task:
  synth.speak({ text: "And the winner is" });
  await flush();
  assert.equal(synth.calls.at(-1).m, "speak", "no deferred cancel lands after it and kills it");
});

test("the settings TEST sample is not cancelled a task later", async () => {
  const { RV: R, G, synth } = load({ stored: { radioVoice: true } });
  G.state = "menu";
  const speak = synth.speak.bind(synth);
  synth.speak = (u) => { synth.speaking = true; speak(u); };   // a real engine reports what it is saying
  const v = R.create(G);
  assert.equal(v.preview("radio"), true);
  await flush();
  const tail = synth.calls.filter((c) => c.m === "speak" || c.m === "cancel").map((c) => c.m);
  assert.equal(tail.at(-1), "speak", `the sample is the last thing on the synth: ${tail.join(",")}`);
});

test("a line still waiting out its cue when the race ends is dropped, not read over the results", async () => {
  const { RV: R, G, synth } = load({ stored: { radioVoice: true } });
  const v = R.create(G);
  assert.equal(v.say("BOX BOX BOX", 3, "info", 0.05), true);
  G.state = "results";                         // endRace() lands before the cue finishes
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(synth.calls.filter((c) => c.m === "speak").length, 0);
});

test("the SPOTTER row lives in the TEAM RADIO section, and the folded summary shows its state", () => {
  const html = readFileSync(join(ROOT, "index.html"), "utf8");
  const sec = html.slice(html.indexOf('<details id="as-radio-details"'), html.indexOf("</details>", html.indexOf('<details id="as-radio-details"')));
  assert.ok(sec.includes('id="as-spot"'), "players look for the spotter under TEAM RADIO");
  assert.equal((html.match(/id="as-spot"/g) || []).length, 1, "one spotter row");
  const panel = readFileSync(join(ROOT, "js/audio/panel.js"), "utf8");
  const fold = panel.slice(panel.indexOf('Dom.paintFold($("as-radio-sum")'), panel.indexOf("]);", panel.indexOf('Dom.paintFold($("as-radio-sum")')));
  assert.match(fold, /"SPOTTER " \+/, "a radio switched OFF still shows SPOTTER ON/OFF without opening the section");
});

test("hunt fixes: an 'interrupted' resume() never counts as recovered; TLX stops reloading after the fallback; Escape in the garage yields to a dialog", () => {
  const eng = readFileSync(join(ROOT, "js/audio/engine-ctx.js"), "utf8");   // resumeIfNeeded (#9575 m1)
  assert.match(eng, /if \(!ctx \|\| ctx\.state !== "running"\) return;\s*rebuildTries = 0;/);
  const tlx = readFileSync(join(ROOT, "js/render/three/tlx.js"), "utf8");
  assert.match(tlx, /if \(n === 3 && !\(typeof GfxEscalation !== "undefined" && GfxEscalation\.raceEntryActive && GfxEscalation\.raceEntryActive\(\)\)\) \{\s*setTimeout\(function \(\) \{ try \{ sessionStorage\.setItem\("apex26\.ctxLostNotice", "1"\); \} catch \(_\) \{[^}]*\} try \{ (?:leaveOk\(\); )?location\.reload\(\); \}/,
    "third TLX loss outside race entry stashes ctx-lost notice then reloads (#3536)");
  assert.ok(tlx.includes("GfxEscalation.onReloadBudgetExceeded(n,"), "third loss during race entry routes through GfxEscalation instead of another reload");
  const game = readFileSync(join(ROOT, "js/game.js"), "utf8");
  assert.match(symbolSource("function endRace(forcedOrder, quitting)"), /GfxEscalation\.resetReloadBudget\(\)/);
  const cam = readFileSync(join(ROOT, "js/garage/setup-camera.js"), "utf8");
  assert.match(cam, /!document\.querySelector\("dialog\[open\], dialog\.screen:not\(\[hidden\]\)"\)/);
});

test("the pause card and a hidden tab cut the SPOTTER channel too, not only the engineer's", () => {
  const packStops = [], listeners = {}, observers = [];
  const pause = { hidden: true };
  const ctx = vm.createContext({ Math, JSON, Object, Array, Number, String, Set, console, setTimeout: unrefTimeout, clearTimeout });
  seedLog(ctx);
  ctx.window = { speechSynthesis: synthStub(), SpeechSynthesisUtterance: function (t) { this.text = t; } };
  ctx.GameAudio = { setRadioDuck() {} };
  ctx.VoicePack = { create: () => ({ stop: (ch) => packStops.push(ch == null ? "*" : ch), remaining: () => 0, ensure() {} }) };
  ctx.document = {
    hidden: false,
    getElementById: (id) => (id === "pausemenu" ? pause : null),
    addEventListener: (t, fn) => { listeners[t] = fn; },
  };
  ctx.MutationObserver = function (fn) { this.observe = (el) => observers.push({ el, fn }); };
  withM4(ctx); vm.runInContext(read("js/audio/radio-voice.js"), ctx, { filename: absSrc("js/audio/radio-voice.js") });
  const G = { soundOn: true, state: "race", store: { get: (k, d) => d, set() {} } };
  vm.runInContext("RadioVoice", ctx).create(G);
  const onPause = observers.find((o) => o.el === pause);
  assert.ok(onPause, "the pause card is observed");
  pause.hidden = false; onPause.fn();
  assert.ok(packStops.includes("*"), "pause stops every pack channel (a spotter clip mid-word included)");
  packStops.length = 0;
  ctx.document.hidden = true; listeners.visibilitychange();
  assert.ok(packStops.includes("*"), "hiding the tab stops every pack channel");
});

// ROTATE-BLOCK PAUSE HIDES THE CARD IN THE SAME TASK. setPaused(true) shows
// #pausemenu; syncRotateBlocker then sets hidden again because the blocker
// owns the screen. MutationObserver callbacks run AFTER that task, so they
// see the card already hidden and the `if (!pause.hidden) halt()` gate
// never fires — the engineer / spotter line, hiss bed and squelch tail
// keep talking over a frozen race. Photo mode does the same hide. The pit
// garage (#988) already calls halt() at the pause entry; this is that
// contract for every setPaused(true), including the ones that leave the
// card hidden.
test("a rotate-block pause that re-hides the card in the same task still halts radio", () => {
  const packStops = [], stingStops = [], ducks = [], queued = [], observers = [];
  const pause = { _hidden: true };
  Object.defineProperty(pause, "hidden", {
    get() { return this._hidden; },
    set(v) {
      this._hidden = !!v;
      for (const o of observers) if (o.el === pause) queued.push(o.fn);
    },
  });
  const ctx = vm.createContext({ Math, JSON, Object, Array, Number, String, Set, console, setTimeout: unrefTimeout, clearTimeout });
  seedLog(ctx);
  ctx.window = { speechSynthesis: synthStub(), SpeechSynthesisUtterance: function (t) { this.text = t; } };
  ctx.GameAudio = { setRadioDuck: (b) => ducks.push(b), radioStingStop: () => stingStops.push("stop") };
  ctx.VoicePack = { create: () => ({
    stop: (ch) => packStops.push(ch == null ? "*" : ch), remaining: () => 0, ensure() {},
    speak() { return true; }, ready: () => true,
  }) };
  ctx.document = {
    hidden: false,
    getElementById: (id) => (id === "pausemenu" ? pause : null),
    addEventListener() {},
  };
  ctx.MutationObserver = function (fn) { this.observe = (el) => observers.push({ el, fn }); };
  withM4(ctx); vm.runInContext(read("js/audio/radio-voice.js"), ctx, { filename: absSrc("js/audio/radio-voice.js") });
  const G = { soundOn: true, state: "race", store: { get: (k, d) => (k === "radioVoice" ? true : k === "radioPack" ? true : d), set() {} } };
  const v = vm.runInContext("RadioVoice", ctx).create(G);
  assert.equal(v.say("BOX BOX BOX", 3, "info", 0.5), true);
  assert.equal(v.busy(), true, "precondition: a line is on air");
  assert.equal(ducks.at(-1), true, "precondition: the music is ducked under it");
  packStops.length = 0; stingStops.length = 0;

  // setPaused(true, "rotate-block") then syncRotateBlocker(false), one task:
  pause.hidden = false;
  const audio = symbolSource("function setPaused(p, why) {")
    .match(/if \(p\) \{ GameAudio\.stopEngine\(\);[^}]+\}/);
  assert.ok(audio, "setPaused still has a pause-audio line");
  vm.runInNewContext(audio[0], {
    p: true, radioVoice: v,
    GameAudio: { stopEngine() {}, setSkid() {}, stopRain() {} },
    $: () => ({ disabled: false }),
    netPlay: { active: () => false },
    qualiNet: { hasArmed: () => false },
  });
  pause.hidden = true;                                          // the blocker took the screen
  assert.equal(pause.hidden, true, "the card is gone by the end of the task");
  while (queued.length) queued.shift()();                       // observers run now, seeing hidden
  assert.equal(v.busy(), false, "the line is gone — the observer never saw the card");
  assert.ok(stingStops.length, "the hiss bed and squelch tail stop with the line");
  assert.ok(packStops.includes("*"), "every pack channel (the spotter's too) is cut");
  assert.equal(ducks.at(-1), false, "the music comes back up");
  assert.equal(v.busy(), false, "resume must not restart a stale line");
});

test('every message channel uses the same speaker for its HUD label and its voice', () => {
  const f = vm.runInNewContext('(' + symbolSource('function radioWho(kind)') + ')',
    { RadioVoice: RV, deps: { player: () => ({ name: 'Test Driver', code: 'TST' }) } });
  for (const [kind, speaker, label] of [
    ['warning','control','RACE CONTROL'], ['warn','control','RACE CONTROL'],
    ['penalty-hit','control','RACE CONTROL'], ['penalty-warn','control','RACE CONTROL'],
    ['coach','coach','COACH'], ['practice','coach','COACH'], ['comm','announcer','COMMENTARY'],
    ['info','radio','DRIVER · RADIO'], ['box','radio','DRIVER · RADIO'], ['race','radio','DRIVER · RADIO']]) {
    assert.equal(P({ kind }).speaker, speaker, kind); assert.equal(f(kind), label, kind);
  }
  assert.doesNotMatch(read('js/game.js'), /hudProfile === "broadcast" \? "race" : "penalty-hit"/);
});

test('in-race commentary uses the announcer voice ladder while excluding network voices', async () => {
  const q = load({ voices: [
    {name:'Alex',lang:'en-US',localService:true}, {name:'Daniel',lang:'en-GB',localService:true},
    {name:'Online Daniel',lang:'en-GB',localService:false}], stored: {voiceTune:{announcer:{name:'Online Daniel'}}} });
  vm.runInContext(read('js/audio/announcer-script.js'), q.ctx, { filename: absSrc("js/audio/announcer-script.js") });
  vm.runInContext(read('js/audio/announcer.js'), q.ctx, { filename: absSrc("js/audio/announcer.js") });
  q.G.announcer = { enabled: () => true };
  const v = q.RV.create(q.G); v.say('Final lap',4,'comm'); await flush();
  const call = q.synth.calls.find(c => c.m === 'speak');
  assert.equal(call.voice.name,'Daniel');
  assert.equal(call.rate, q.RV.TONE.announcer.rate);
  v.stop();
});

test('an audition owns its utterance: stop cancels it and an old callback cannot release its replacement', () => {
  const q = load(), utterances = [];
  q.synth.speak = u => utterances.push(u);
  let annStops = 0; q.G.announcer = {stop(){annStops++;}};
  const v = q.RV.create(q.G);
  v.preview('coach'); assert.equal(v.busy(),true);
  const old = utterances.at(-1);
  v.preview('control'); old.onend(); assert.equal(v.busy(),true);
  const cancels = q.synth.calls.filter(c => c.m === 'cancel').length;
  v.stop(); assert.equal(v.busy(),false);
  assert.equal(q.synth.calls.filter(c => c.m === 'cancel').length,cancels+1);
  assert.equal(annStops,2);
});

// ── Engineer key-up / key-down squelch + seeded band-pass ───────────────────

test("squelchPlan puts a 40–80 ms burst at the start and end of an engineer line", () => {
  const p = RV.squelchPlan({ enabled: true, soundOn: true, speaker: "radio", state: "race",
    text: "box box box", secs: 1.2, seed: 7, volume: 0.8 });
  assert.equal(p.play, true);
  assert.ok(p.openMs >= 40 && p.openMs <= 80, `open ${p.openMs}`);
  assert.ok(p.closeMs >= 40 && p.closeMs <= 80, `close ${p.closeMs}`);
  assert.equal(p.atOpen, 0);
  assert.equal(p.atClose, 1.2);
  assert.deepEqual(RV.squelchPlan({ enabled: true, soundOn: true, speaker: "radio", state: "race",
    text: "box box box", secs: 1.2, seed: 7, volume: 0.8 }), p, "same seed is the same plan");
});

test("squelchPlan is absent with TEAM RADIO off, vol 0, a pause, results, or a non-engineer channel", () => {
  const base = { enabled: true, soundOn: true, speaker: "radio", state: "race", text: "box", secs: 1, seed: 1, volume: 0.8 };
  assert.equal(RV.squelchPlan({ ...base, enabled: false }).reason, "off");
  assert.equal(RV.squelchPlan({ ...base, soundOn: false }).reason, "master-off");
  assert.equal(RV.squelchPlan({ ...base, volume: 0 }).reason, "silent");
  assert.equal(RV.squelchPlan({ ...base, paused: true }).reason, "paused");
  assert.equal(RV.squelchPlan({ ...base, state: "results" }).reason, "not-racing");
  assert.equal(RV.squelchPlan({ ...base, kind: "coach", speaker: "" }).reason, "not-radio");
  assert.equal(RV.squelchPlan({ ...base, kind: "warning", speaker: "" }).reason, "not-radio");
  assert.equal(RV.squelchPlan({ ...base, kind: "comm", speaker: "" }).reason, "not-radio");
  const lite = RV.squelchPlan({ ...base, mobile: true });
  assert.equal(lite.play, true, "mobile still schedules — the card sting is not this layer");
  assert.equal(lite.lite, true);
});

test("RADIO_LO/HI live in GameAudioRadioFx alone; RadioVoice does not re-export them (#7151 twin 2a, #10298 m2)", () => {
  const { RV: R, ctx } = load();
  const Fx = vm.runInContext("GameAudioRadioFx", ctx);
  assert.equal(Fx.RADIO_LO, 300);
  assert.equal(Fx.RADIO_HI, 3400);
  for (const k of ["RADIO_LO", "RADIO_HI", "SQUELCH_MS_MIN", "SQUELCH_MS_MAX", "WORDS_PER_S"]) assert.equal(k in R, false, k);
});

test("each RadioVoice lead equals the radio-fx lead for its channel, for every channel (#10298 m1)", () => {
  const { RV: R, ctx } = load();
  const Fx = vm.runInContext("GameAudioRadioFx", ctx);
  const leadOf = { radio: R.RADIO_LEAD_S, control: R.CONTROL_LEAD_S };
  // Every channel a speaker maps to that has a courtesy figure must have a voice lead, and vice versa.
  const withFigure = [...new Set(Object.values(R.SPEAKERS))].filter((ch) => Fx.leadS(ch) > 0).sort();
  assert.deepEqual(withFigure, Object.keys(leadOf).sort());
  for (const ch of withFigure) assert.equal(leadOf[ch], Fx.leadS(ch), ch);
  assert.equal(Fx.leadS("coach"), 0);
  // Loaded without radio-fx (several VM tests do), the solo fallback must still be the same figure.
  const { RV: solo } = load({ fx: false });
  for (const ch of withFigure) {
    const got = ch === "control" ? solo.CONTROL_LEAD_S : solo.RADIO_LEAD_S;
    assert.ok(Math.abs(got - Fx.leadS(ch)) < 1e-9, `${ch}: solo fallback ${got} != radio-fx ${Fx.leadS(ch)} — retuned RADIO_CH? update the literal in radio-voice.js`);
  }
});

test("radioBand is a light 300–3400 Hz pair and is deterministic for a seed", () => {
  const a = RV.radioBand(42), b = RV.radioBand(42), c = RV.radioBand(43);
  assert.deepEqual(a, b);
  assert.notDeepEqual(a.lo + "," + a.hi + "," + a.q, c.lo + "," + c.hi + "," + c.q);
  assert.ok(a.lo >= 300 - 20 && a.lo <= 300 + 20, `lo ${a.lo}`);
  assert.ok(a.hi >= 3400 - 40 && a.hi <= 3400 + 40, `hi ${a.hi}`);
  assert.equal(a.freq, Math.round(Math.sqrt(a.lo * a.hi)));
  assert.ok(a.q >= 0.32 && a.q <= 0.40, `q ${a.q}`);
});

test("an engineer say schedules open and close; a spotter cut kills the close", async () => {
  const { RV: R, G } = load({ stored: { radioVoice: true } });
  const v = R.create(G);
  assert.equal(v.say("BOX BOX BOX", 3, "info"), true);
  await flush();
  const s = v.debug().squelch;
  assert.ok(s && s.play, "engineer line arms the squelch");
  assert.equal(s.events.join(","), "open,close");
  assert.ok(s.fired.includes("open"), "key-up fires with the words (lead 0)");
  assert.ok(!s.fired.includes("close"), "key-down is still waiting on the line");
  assert.equal(s.cut, false);
  assert.equal(v.yieldToSpotter(), true);
  const after = v.debug().squelch;
  assert.equal(after.cut, true, "spotter interrupt ends the squelch");
  assert.ok(!after.fired.includes("close"), "the scheduled close must not land after the cut");
});

test("TEAM RADIO off does not schedule a squelch — ENGINEER NORMAL cards stay as they were", () => {
  const { RV: R, G } = load();   // radioVoice ships OFF
  const v = R.create(G);
  assert.equal(v.say("BOX BOX BOX", 3, "info"), false);
  assert.equal(v.debug().squelch, null);
  assert.equal(R.squelchPlan({ enabled: false, soundOn: true, speaker: "radio", state: "race",
    text: "box box", secs: 1, seed: 1 }).play, false);
});

test("a coach line is spoken but does not get a radio squelch", async () => {
  const { RV: R, G } = load({ stored: { radioVoice: true } });
  const v = R.create(G);
  assert.equal(v.say("Brake a little earlier here", 3, "coach"), true);
  await flush();
  const s = v.debug().squelch;
  assert.equal(s.play, false);
  assert.equal(s.reason, "not-radio");
});

function fakeAudio() {
  const created = { filt: 0, src: 0, gain: 0 };
  const dest = {};
  return {
    created, destination: dest, currentTime: 0, sampleRate: 44100, state: "running",
    createBiquadFilter() {
      created.filt++;
      return { type: "", frequency: { value: 0 }, Q: { value: 0 }, connect() { return this; }, disconnect() {} };
    },
    createGain() {
      created.gain++;
      return {
        gain: { value: 0.0001, cancelScheduledValues() {}, setValueAtTime() {},
          linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} },
        connect() { return this; }, disconnect() {},
      };
    },
    createBufferSource() {
      created.src++;
      return { buffer: null, connect() {}, disconnect() {}, start() {}, stop() {} };
    },
    createBuffer(_ch, len, sr) {
      return { sampleRate: sr, getChannelData: () => new Float32Array(len) };
    },
  };
}

test("squelch reuses a two-voice band-pass pool; a second line does not allocate new filters", async () => {
  const actx = fakeAudio();
  const { RV: R, G, ctx } = load({ stored: { radioVoice: true } });
  ctx.window.RadioSquelchCtx = actx;
  const v = R.create(G);
  assert.equal(v.say("BOX BOX BOX", 3, "info"), true);
  await flush();
  assert.equal(actx.created.filt, 2, "pool of two band-pass nodes");
  assert.ok(actx.created.src >= 1, "open burst used a BufferSource");
  const srcAfterFirst = actx.created.src;
  assert.equal(v.say("TYRES AT 50%", 3, "info"), true);
  await flush();
  assert.equal(actx.created.filt, 2, "filters are reused, not rebuilt per line");
  assert.ok(actx.created.src > srcAfterFirst, "BufferSource is one-shot: a new one per burst");
  assert.equal(v.debug().squelch.pool, 2);
});

function squelchClock() {
  const { RV: R, G, ctx, synth } = load({ stored: { radioVoice: true, volRadio: 0.8 } });
  const timers = new Map(), sources = [], peaks = [];
  let serial = 0, time = 0;
  ctx.setTimeout = (fn, delay = 0) => {
    const id = ++serial; timers.set(id, { fn, at: time + Math.max(0, delay) }); return id;
  };
  ctx.clearTimeout = (id) => timers.delete(id);
  const actx = fakeAudio(), gain = actx.createGain, source = actx.createBufferSource;
  actx.createGain = function () {
    const g = gain.call(this);
    g.gain.linearRampToValueAtTime = (value) => peaks.push(value);
    return g;
  };
  actx.createBufferSource = function () {
    const s = source.call(this); s.stops = [];
    s.stop = (at) => s.stops.push(at); sources.push(s); return s;
  };
  ctx.window.RadioSquelchCtx = actx;
  function advance(until) {
    let count = 0;
    for (;;) {
      const next = [...timers].filter(([, v]) => v.at <= until)
        .sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
      if (!next) break;
      assert.ok(++count < 100, "deterministic timer queue must settle");
      time = next[1].at; actx.currentTime = time / 1000;
      timers.delete(next[0]); next[1].fn();
    }
    time = until; actx.currentTime = time / 1000;
  }
  return { v: R.create(G), actx, timers, sources, peaks, synth, advance, ctx, G };
}

test("setting radio volume to zero stops its live squelch and cannot revive a stale close", (t) => {
  const { v, actx, timers, sources, peaks, synth, advance } = squelchClock();
  t.after(() => v.stop());
  assert.equal(v.say("BOX BOX BOX", 3, "info"), true); advance(0);
  assert.equal(sources.length, 1); assert.ok(peaks[0] > 0);
  const closeAt = v.debug().squelch.atClose * 1000;
  const lateClose = [...timers.values()].find((job) => job.at === closeAt).fn;
  const speechCalls = synth.calls.length;
  assert.equal(v.setVolume(0), 0);
  assert.equal(sources[0].stops.at(-1), actx.currentTime, "mute stops the live BufferSource immediately");
  assert.equal(v.debug().squelch.cut, true);
  assert.deepEqual(synth.calls.slice(speechCalls).map((c) => c.m), ["cancel"], "mute ends the line it was speaking (#10911 G185)");
  lateClose(); advance(closeAt + 1);
  assert.equal(sources.length, 1, "no source or audible volume floor after mute");
  assert.equal(peaks.length, 1); assert.ok(!v.debug().squelch.fired.includes("close"));
  v.setVolume(0.8); lateClose();
  assert.equal(sources.length, 1, "unmute does not resurrect the old close");
  assert.equal(v.say("TYRES AT 50%", 3, "info"), true); advance(closeAt + 1);
  assert.equal(sources.length, 2, "a new positive-volume line still opens normally");
  lateClose();
  assert.equal(sources.length, 2, "an old callback cannot close the replacement line");
  assert.ok(!v.debug().squelch.fired.includes("close"));
  const secondCloseAt = closeAt + 1 + v.debug().squelch.atClose * 1000;
  advance(secondCloseAt);
  assert.equal(sources.length, 3, "the replacement's own close still plays");
  assert.equal(v.say("BOX BOX BOX", 3, "info"), true);
  const now = secondCloseAt; advance(now);
  const replacementCloseAt = now + v.debug().squelch.atClose * 1000;
  const replacementClose = [...timers].find(([, job]) => job.at === replacementCloseAt)[0];
  const speechDeadline = [...timers].find(([, job]) => job.at > replacementCloseAt)[0];
  lateClose();
  const beforeMute = synth.calls.length;
  v.setVolume(0);
  assert.equal(timers.has(replacementClose), false,
    "stale close must not erase the replacement handle before mute cancels its timer");
  assert.equal(timers.has(speechDeadline), false, "mute ends the line, so its deadline goes with it (#10911 G185)");
  assert.deepEqual(synth.calls.slice(beforeMute).map((c) => c.m), ["cancel"], "mute cancels only the radio's own line");
});

test("mute invalidates squelch for accepted speech still waiting on its lead", (t) => {
  const { v, sources, synth, advance } = squelchClock();
  t.after(() => v.stop());
  assert.equal(v.say("BOX BOX BOX", 3, "info", 0.43), true);
  v.setVolume(0); v.setVolume(0.8); advance(430);
  assert.equal(sources.length, 0, "a pre-mute delayed line cannot re-arm bursts after unmute");
  assert.equal(synth.calls.filter((call) => call.m === "speak").length, 0,
    "mute drops accepted speech still waiting on its lead (#10911 G185)");
  advance(1400); assert.equal(sources.length, 0);
  assert.equal(v.say("TYRES AT 50%", 3, "info"), true); advance(1400);
  assert.equal(sources.length, 1, "fresh positive-volume speech can arm its frame");
});

test("#11007 G354: comm lines take voice focus when announcer is on and team radio is off", async (t) => {
  const { RV: R, G, synth, ctx } = load({
    stored: { radioVoice: false },
    voices: [{ name: "Local", lang: "en-GB", localService: true }],
  });
  G.announcer = { enabled: () => true };
  const held = new Set();
  ctx.GameAudio.setVoiceFocusHold = (on, owner) => (on ? held.add(owner) : held.delete(owner));
  const utterances = [];
  synth.speak = (u) => { utterances.push(u); synth.calls.push({ m: "speak", text: u.text }); };
  const v = R.create(G);
  t.after(() => v.stop());
  assert.equal(v.say("GASLY PASSES BOTTAS AT TURN ONE", 4, "comm"), true);
  await flush();
  assert.equal(utterances.length, 1);
  assert.equal(held.size, 0, "focus waits for audible start");
  utterances[0].onstart();
  assert.equal(held.size, 1, "announcer-on comm uses per-kind enabled, not team radio");
});

test("selective focus follows actual audible synth start and rejects stale mute/context callbacks", (t) => {
  const { v, ctx, G, synth, advance } = squelchClock(); t.after(() => v.stop());
  const held = new Set(), utterances = []; let gen = 1;
  ctx.GameAudio.ctxGen = () => gen;
  ctx.GameAudio.setVoiceFocusHold = (on, owner) => on ? held.add(owner) : held.delete(owner);
  synth.speak = (u) => utterances.push(u);
  assert.equal(v.say("BOX BOX BOX", 3, "info"), true); advance(0);
  assert.equal(held.size, 0, "accepted speech has not started");
  const first = utterances[0]; first.onstart(); assert.equal(held.size, 1);
  v.setVolume(0); assert.equal(held.size, 0); v.setVolume(0.8);
  first.onstart(); assert.equal(held.size, 0, "mute invalidates late start even after unmute");
  v.say("TYRES AT 50%", 3, "info"); advance(0);
  const next = utterances.at(-1); next.onstart(); assert.equal(held.size, 1);
  first.onend(); assert.ok(held.has(next), "stale end cannot release replacement");
  gen++; held.clear(); next.onstart(); assert.equal(held.size, 0, "rebuilt context rejects old onstart");
  v.setVolume(0); assert.equal(v.say("BOX BOX BOX", 3, "info"), false, "zero volume refuses the line (#10911 G186)"); advance(0);
  utterances.at(-1).onstart(); assert.equal(held.size, 0, "zero-volume synth never focuses");
  v.setVolume(0.8); G.soundOn = false; utterances.at(-1).onstart(); assert.equal(held.size, 0);
});

test("race mix audition stops only the preview generation it started", () => {
  const { RV, G, synth, ctx } = load({ voices: [{ name: "Local", lang: "en-US", localService: true }] });
  const timers = new Map(); let next = 0;
  ctx.setTimeout = (fn, ms) => { timers.set(++next, { fn, ms }); return next; }; ctx.clearTimeout = (id) => timers.delete(id);
  vm.runInContext(read("js/audio/race-mix-audition.js"), ctx, { filename: absSrc("js/audio/race-mix-audition.js") });
  const audition = vm.runInContext("RaceMixAudition", ctx), voice = RV.create(G);
  const audio = { enabled: () => true, init() {}, debug: () => ({ engineOn: false }), currentTrackId: () => "existing", musicBackend: () => null };
  const store = { get: (key, d) => key === "sfx" ? false : key === "radioVoice" ? true : d };
  assert.equal(audition.start({ audio, radio: voice, store }), true);
  [...timers.values()].find((t) => t.ms === 2400).fn();
  const auditionGeneration = voice.previewGeneration();
  assert.equal(voice.preview("control", "Independent later test"), true);
  assert.notEqual(voice.previewGeneration(), auditionGeneration);
  const cancels = synth.calls.filter((c) => c.m === "cancel").length;
  audition.stop();
  assert.equal(synth.calls.filter((c) => c.m === "cancel").length, cancels, "Stop leaves a later independent preview alone");
  assert.equal(timers.size, 0);
  const current = voice.previewGeneration(); assert.equal(voice.stopPreviewIfGeneration(current), true, "owner can cancel its own pending/current voice");
  assert.equal(voice.stopPreviewIfGeneration(current), false, "spent ownership cannot cancel a newer voice generation");
});

// ── #2189: the squelch plays through GameAudio's own context and SFX bus ────
// audioCtx() asked GameAudio.context(), which GameAudio never exported, so the
// real path fell through: null on a phone (squelch never fired) and a second,
// unmixed `new AudioContext()` on desktop (no master, limiter, SFX volume or
// hide-time suspend). Every other squelch test injects window.RadioSquelchCtx
// and so never took that path; these load the REAL engine.js beside it.
const ENGINE_FILES = ["js/core/mat4.js", "js/audio/tone-model.js", "js/audio/signal.js",
  "js/audio/soundtrack.js", "js/audio/radio-fx.js", "js/audio/kerb-rumble.js", "js/audio/mix-duck.js", "js/audio/cues.js", "js/audio/venue.js", "js/audio/engine-ctx.js", "js/audio/engine.js"];
async function loadWithEngine({ mobile = false } = {}) {
  const { createRequire } = await import("node:module");
  const fakeAudio = createRequire(import.meta.url)("./fake-audio-vm.cjs");
  const sb = {
    Math, JSON, Object, Array, Number, String, Set, Map, WeakMap, Promise, Date, Error,
    parseFloat, parseInt, isFinite, Float32Array, console,
    setTimeout: unrefTimeout, clearTimeout,
    document: { addEventListener() {}, getElementById: () => null, documentElement: { lang: "en" }, hidden: false },
    addEventListener() {}, removeEventListener() {}, navigator: {},
    fetch: () => Promise.reject(new Error("no fetch")),
    speechSynthesis: synthStub(), SpeechSynthesisUtterance: function (t) { this.text = t; },
  };
  sb.window = sb;
  if (mobile) sb.GLX = { isMobile: true };
  const audio = fakeAudio.install(sb);
  const ctx = vm.createContext(sb);
  seedLog(ctx);
  vm.runInContext(ENGINE_FILES.map(read).join("\n").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/audio/engine.js") });
  vm.runInContext(read("js/audio/radio-squelch.js"), ctx, { filename: absSrc("js/audio/radio-squelch.js") });
  vm.runInContext(read("js/audio/radio-voice.js"), ctx, { filename: absSrc("js/audio/radio-voice.js") });
  const GameAudio = vm.runInContext("GameAudio", ctx);
  const RV = vm.runInContext("RadioVoice", ctx);
  GameAudio.init();
  const saved = new Map([["radioVoice", true]]);
  const G = { soundOn: true, state: "race", store: { get: (k, d) => (saved.has(k) ? saved.get(k) : k === "volRadio" ? 0.8 : d), set: (k, v) => saved.set(k, v) } };
  return { GameAudio, RV, G, made: audio.made, sb };
}

for (const mobile of [false, true]) {
  test(`squelch rides GameAudio's context and SFX bus, one AudioContext (#2189, ${mobile ? "phone" : "desktop"})`, async () => {
    const { GameAudio, RV: R, G, made, sb } = await loadWithEngine({ mobile });
    assert.equal(sb.RadioSquelchCtx, undefined, "the real path, not the test hook");
    assert.equal(typeof GameAudio.context, "function", "GameAudio exports context()");
    const gaCtx = GameAudio.context();
    assert.ok(gaCtx, "init built GameAudio's context");
    assert.equal(made.length, 1, "init builds exactly one AudioContext");
    // Record what the squelch pool's gains connect to.
    const bus = GameAudio.sfxBus();
    const into = [];
    const mk = gaCtx.createGain;
    gaCtx.createGain = () => { const g = mk(); const c = g.connect; g.connect = (t) => { into.push(t); return c(t); }; return g; };
    let bursts = 0;
    const mkSrc = gaCtx.createBufferSource;
    gaCtx.createBufferSource = () => { bursts++; return mkSrc(); };
    const v = R.create(G);
    assert.equal(v.say("BOX BOX BOX", 3, "info"), true);
    await flush();
    const s = v.debug().squelch;
    assert.ok(s && s.play, "engineer line arms the squelch");
    assert.equal(s.pool, mobile ? 1 : 2, "the pool was built (a phone gets the lite pool)");
    assert.ok(s.fired.includes("open"), "the open lane fired");
    assert.ok(bursts >= 1, "the open burst played on GameAudio's context");
    assert.equal(made.length, 1, "no second AudioContext");
    assert.ok(into.length && into.every((t) => t === bus), "every squelch voice lands on GameAudio's SFX bus");
  });
}

test("the title stub exposes context() → null, and the squelch stays silent on it (#2189)", () => {
  const sc = vm.createContext({});
  vm.runInContext(read("js/audio/stub.js"), sc, { filename: absSrc("js/audio/stub.js") });
  assert.equal(vm.runInContext("GameAudio.context()", sc), null);
  assert.equal(vm.runInContext("GameAudio.sfxBus()", sc), null);
});

// ── 6. Spoken language (#1606): voices follow the setting, captions stay when none exists ──

test("spokenLang: AUTO follows the UI language, an explicit pick wins, both reduce to the base tag", () => {
  const { RV: R } = load();
  assert.equal(R.spokenLang("auto", "de-DE"), "de");
  assert.equal(R.spokenLang(undefined, "en-XA"), "en");
  assert.equal(R.spokenLang("ja", "en"), "ja");
  assert.equal(R.spokenLang("auto", ""), "en");
});

test("hasVoiceFor: an empty list is Safari (unknown, speak); a populated list without the language is not", () => {
  const { RV: R } = load();
  assert.equal(R.hasVoiceFor([], "de"), true);
  assert.equal(R.hasVoiceFor([{ lang: "en-GB" }], "de"), false);
  assert.equal(R.hasVoiceFor([{ lang: "en-GB" }, { lang: "de-DE" }], "de"), true);
  assert.equal(P({ noVoice: true }).reason, "no-voice");
});

test("a spoken language with no system voice is CAPTION-ONLY: say() refuses, nothing reaches speechSynthesis.speak", async () => {
  const { RV: R, G, synth } = load({ stored: { radioVoice: true, spokenLang: "de" }, voices: [{ name: "A", lang: "en-GB", localService: true }] });
  const v = R.create(G);
  assert.equal(v.say("REIFEN LASSEN NACH", 3, "info"), false);
  await flush();
  assert.equal(synth.calls.filter((c) => c.m === "speak").length, 0, "the card must stay written");
  assert.equal(v.debug().last.reason, "no-voice");
});

test("a spoken language WITH a system voice speaks through it", async () => {
  const de = { name: "Anna", lang: "de-DE", localService: true };
  const { RV: R, G, synth } = load({ stored: { radioVoice: true, spokenLang: "de" }, voices: [{ name: "A", lang: "en-GB", localService: true }, de] });
  const v = R.create(G);
  assert.equal(v.say("REIFEN LASSEN NACH", 3, "info"), true);
  await flush();
  const spoke = synth.calls.filter((c) => c.m === "speak");
  assert.equal(spoke.length, 1);
  assert.equal(spoke[0].voice, de);
});

// THE RACE-LOAD GATE MUST NOT OUTLIVE A START THAT NEVER REACHES COUNT. prepare()
// latches the pack's announcer fetches and polls for race/count; a start that
// exits first (stale body, quitToMenu, ctx lost, a failed quali order) used to
// leave the latch on and the 400 ms poll waking the menus forever.
function gateRig() {
  const timers = new Map(); let id = 0, clock = 0;
  const gates = [];
  const ctx = vm.createContext({ Math, JSON, Object, Array, Number, String, Set, console,
    setTimeout: (fn, ms) => { timers.set(++id, { fn, at: clock + ms }); return id; },
    clearTimeout: (t) => { timers.delete(t); } });
  seedLog(ctx);
  ctx.window = { speechSynthesis: synthStub(), SpeechSynthesisUtterance: function (t) { this.text = t; } };
  ctx.GameAudio = { setRadioDuck() {} };
  ctx.VoicePack = { create: () => ({ stop() {}, remaining: () => 0, ensure() {}, ensureStaged() {}, raceLoadGate: (on) => gates.push(on) }) };
  withM4(ctx); vm.runInContext(read("js/audio/radio-voice.js"), ctx, { filename: absSrc("js/audio/radio-voice.js") });
  let phase = "build";
  const G = { soundOn: true, state: "menu", loadingScreen: { phase: () => phase }, store: { get: (k, d) => d, set() {} } };
  const v = vm.runInContext("RadioVoice", ctx).create(G);
  const advance = (ms) => {
    const end = clock + ms;
    for (;;) {
      let next = null;
      for (const [k, t] of timers) if (t.at <= end && (!next || t.at < next[1].at)) next = [k, t];
      if (!next) break;
      timers.delete(next[0]); clock = next[1].at; next[1].fn();
    }
    clock = end;
  };
  return { v, G, gates, timers, advance, cover: (p) => { phase = p; } };
}

test("the race-load gate holds over the loading cover and releases when a start exits to the menu", () => {
  const { v, gates, timers, advance, cover } = gateRig();
  v.prepare();
  assert.deepEqual(gates, [true], "prepare() latches the gate");
  advance(5000);
  assert.deepEqual(gates, [true], "still loading (state menu under the cover): held");
  assert.equal(timers.size, 1, "and still polling");
  cover("");   // the start bailed out: the cover is down, the title is back
  advance(5000);
  assert.deepEqual(gates, [true, false], "the gate is released");
  assert.equal(timers.size, 0, "and no poll is left waking the menus");
});

test("the race-load gate still releases at count, and a menu with no cover releases it too", () => {
  const a = gateRig();
  a.v.prepare(); a.G.state = "count"; a.advance(5000);
  assert.deepEqual(a.gates, [true, false]);
  assert.equal(a.timers.size, 0);
  const b = gateRig();
  b.cover(""); b.v.prepare(); b.advance(5000);
  assert.deepEqual(b.gates, [true, false], "a stale prepare on the bare title releases on the first poll");
  assert.equal(b.timers.size, 0);
});

// ── audit W19 (2026-11-09): iOS returns a PARTIAL voice list, not none ────────
// Its preinstalled voices (downloaded ones are missing: bugs.webkit.org 290497),
// alphabetised. The old default spread took the first three English entries —
// Aaron / Albert / Arthur on an iPhone, Albert being a novelty voice.
const IOS_VOICES = ["Aaron", "Albert", "Arthur", "Bad News", "Bahh", "Bells", "Boing", "Bubbles", "Catherine", "Cellos",
  "Daniel", "Fred", "Good News", "Gordon", "Jester", "Karen", "Martha", "Moira", "Nicky", "Organ", "Rishi", "Samantha",
  "Superstar", "Tessa", "Trinoids", "Whisper", "Wobble", "Zarvox"].map((name) => ({
  name, localService: true,
  lang: { Arthur: "en-GB", Daniel: "en-GB", Martha: "en-GB", Catherine: "en-AU", Gordon: "en-AU", Karen: "en-AU", Moira: "en-IE", Rishi: "en-IN", Tessa: "en-ZA" }[name] || "en-US",
}));
const NOVEL = /^(albert|bad news|bahh|bells|boing|bubbles|cellos|fred|good news|jester|organ|superstar|trinoids|whisper|wobble|zarvox)$/i;

test("with no stored pick, each channel takes its own non-novelty voice from the iOS list", () => {
  const pick = (sp) => RV.pickChannelVoice(sp, IOS_VOICES).name;
  const got = { control: pick("control"), coach: pick("coach"), radio: pick("radio") };
  assert.equal(got.control, "Daniel", "race control reads in the en-GB Daniel voice");
  assert.equal(got.coach, "Samantha", "the coach is the clear en-US Samantha");
  assert.equal(new Set(Object.values(got)).size, 3, "three channels, three voices: " + JSON.stringify(got));
  for (const [sp, name] of Object.entries(got)) assert.doesNotMatch(name, NOVEL, sp + " must never default to a novelty voice");
  assert.equal(RV.pickChannelVoice("radio", []), null, "an empty list leaves the platform to choose");
  assert.equal(RV.pickChannelVoice("radio", [{ name: "Zarvox", lang: "en-US" }]).name, "Zarvox", "a novelty voice only when it is all there is");
});

test("say() uses the ladder voice on the iOS list (race control is not Aaron)", async () => {
  const { RV: R, G, synth } = load({ stored: { radioVoice: true }, voices: IOS_VOICES });
  const v = R.create(G);
  v.say("TRACK LIMITS WARNING", 3, "warning");
  await flush();
  const spoke = synth.calls.find((c) => c.m === "speak");
  assert.equal(spoke.voice && spoke.voice.name, "Daniel");
});

// SOUND OFF fetches no voice pack. A muted player with TEAM RADIO on used to download the engineer, coach and
// spotter packs (~9.4 MB) at every race entry for lines plan() refuses as master-off. G.soundOn is the stored SOUND
// setting, never the AudioContext's unlock state: a first race before the first tap still fetches.
function packRig({ soundOn = true, state = "menu", phase = null } = {}) {
  const staged = [];
  const ctx = vm.createContext({ Math, JSON, Object, Array, Number, String, Set, console, setTimeout: () => 0, clearTimeout() {} });
  seedLog(ctx);
  ctx.window = { speechSynthesis: synthStub(), SpeechSynthesisUtterance: function (t) { this.text = t; } };
  ctx.GameAudio = { setRadioDuck() {} };
  ctx.VoicePack = { create: () => ({ stop() {}, remaining: () => 0, ensure() {}, raceLoadGate() {},
    ensureStaged: (tiers) => staged.push(JSON.stringify(tiers)) }) };
  withM4(ctx); vm.runInContext(read("js/audio/radio-voice.js"), ctx, { filename: absSrc("js/audio/radio-voice.js") });
  const G = { soundOn, state, loadingScreen: { phase: () => phase }, store: { get: (k, d) => (k === "radioVoice" ? true : d), set() {} } };
  return { v: vm.runInContext("RadioVoice", ctx).create(G), G, staged, ctx };
}
test("SOUND off: race entry asks for no voice pack; SOUND on mid-race asks once, with the never-muted request", () => {
  const live = packRig();
  live.v.prepare();
  assert.equal(live.staged.length, 1, "sound on: race entry stages the packs as before");
  assert.ok(JSON.parse(live.staged[0])[0].length > 0, "the engineer pack is in the first tier");

  const muted = packRig({ soundOn: false });
  muted.v.prepare();
  muted.v.setPackOn(true);
  assert.deepEqual(muted.staged, [], "sound off: nothing is fetched at race entry or on a radio toggle");
  muted.G.soundOn = true;
  muted.v.soundOn();
  assert.deepEqual(muted.staged, [], "back on in the menu: the next race entry fetches, not the toggle");
  muted.G.state = "race";
  muted.v.soundOn();
  assert.deepEqual(muted.staged, live.staged, "back on in a race: one request, the same tiers a never-muted entry sends");
});
test("SOUND back on under the loading cover fetches the packs the muted entry skipped", () => {
  const r = packRig({ soundOn: false, phase: "build" });
  r.v.prepare();
  r.G.soundOn = true;
  r.v.soundOn();
  assert.equal(r.staged.length, 1);
});

test("radio lines and pack fetches obey GameAudio.enabled(), not the stored soundOn alone (#7688)", () => {
  const rig = packRig();
  rig.G.soundOn = true;
  const ga = vm.runInContext("GameAudio", rig.ctx);
  ga.enabled = () => false;
  rig.v.prepare();
  assert.deepEqual(rig.staged, [], "mixer off with soundOn true: no voice pack is fetched");
  ga.enabled = () => true;
  rig.v.prepare();
  assert.equal(rig.staged.length, 1, "mixer on: the packs stage");
  const l = load({ stored: { radioVoice: true }, voices: [{ name: "A", lang: "en-GB", localService: true }] });
  const v = l.RV.create(l.G);
  l.ctx.GameAudio.enabled = () => true;
  assert.equal(v.say("TYRES AT 50%", 3, "info"), true, "control: mixer on, the line is said");
  l.ctx.GameAudio.enabled = () => false;
  assert.equal(v.say("TYRES AT 50%", 3, "info"), false, "say() is silent with the mixer off and soundOn true");
});

test("radio TEST respects a live mixer mute even with SOUND saved on", () => {
  const { RV, G, ctx, synth } = load({ voices: [LOCAL("Alpha")] });
  const voice = RV.create(G);
  ctx.GameAudio.enabled = () => false;
  assert.equal(voice.preview("control"), false);
  assert.equal(synth.calls.some((c) => c.m === "speak"), false);
  ctx.GameAudio.enabled = () => true;
  assert.equal(voice.preview("control"), true);
});

test("a recorded radio TEST rechecks the mixer after loading", async () => {
  const { v, ctx } = packRig();
  let on = true, plays = 0;
  ctx.GameAudio.enabled = () => on;
  v.pack.ready = () => false;
  v.pack.load = async () => true;
  v.pack.speak = () => { plays++; return true; };
  assert.equal(v.preview("radio"), true);
  on = false;
  await Promise.resolve();
  assert.equal(plays, 0);
  on = true;
  assert.equal(v.preview("radio"), true);
  await Promise.resolve();
  assert.equal(plays, 1);
});

// #12400: a pack fetch that failed stays `failed` for RETRY_MS (30 s); load() resolves false and ready() stays false.
// The TEST press used to return true and then play nothing for that whole window.
test("a recorded TEST whose pack cannot load speaks through the system voice instead of nothing (#12400)", async () => {
  const { v, ctx } = packRig();
  const synth = ctx.window.speechSynthesis;
  let plays = 0;
  v.pack.ready = () => false;
  v.pack.load = async () => false;
  v.pack.speak = () => { plays++; return true; };
  assert.equal(v.preview("radio"), true, "the press is accepted while the pack is asked for");
  assert.equal(synth.calls.some((c) => c.m === "speak"), false, "nothing speaks before load() settles");
  for (let i = 0; i < 4; i++) await Promise.resolve();
  assert.equal(plays, 0, "the failed pack never plays");
  assert.ok(synth.calls.some((c) => c.m === "speak"), "true is never returned over silence: the synthesiser speaks the sample");
});

test("a failed pack with no synthesiser refuses the TEST up front (#12400)", () => {
  const { ctx, G } = packRig();
  delete ctx.window.speechSynthesis;
  const bare = vm.runInContext("RadioVoice", ctx).create(G);
  bare.pack.ready = () => false;
  bare.pack.load = async () => false;
  bare.pack.debug = () => ({ voices: { [bare.recordedPack("radio")]: "failed" } });
  assert.ok(!bare.preview("radio"), "nothing can speak: the press is refused, so the panel can say so");
});

test("panel TEST gives feedback when the preview is refused (#12400)", () => {
  const src = read("js/audio/panel.js");
  const start = src.indexOf("const preview = (ch) => {");
  assert.ok(start > 0, "panel.js keeps its TEST preview arrow");
  const body = src.slice(start, src.indexOf("\n    };", start) + 7);
  const button = { textContent: "TEST" };
  const run = (radio) => {
    const ctx = vm.createContext({ G: { radio }, $: (id) => (id === "as-v-radio-test" ? button : null), recordedFor: () => true,
      voicePreview: null });
    vm.runInContext(body + "\npreview('radio');", ctx, { filename: absSrc("js/audio/panel.js") });
    return ctx;
  };
  run({ preview: () => false });
  assert.notEqual(button.textContent, "TEST", "a refused TEST must change what the button shows");
  const ok = run({ preview: () => true, previewGeneration: () => 7, stopPreviewIfGeneration() {} });
  assert.equal(button.textContent, "TEST", "the next accepted TEST restores the label");
  assert.equal(ok.voicePreview.generation, 7, "an accepted TEST still registers its handle");
});

test("recordedOn is one rule: announcer channel vs engineer channels (#6865 row 9)", () => {
  const synth = { speak() {}, cancel() {}, resume() {}, getVoices: () => [] };
  const fakePack = { stop() {}, busy: () => false, remaining: () => 0, ensure() {}, ready: () => true, speak: () => true, debug: () => ({}) };
  const mk = (stored = {}) => {
    const saved = new Map(Object.entries(stored));
    const ctx = vm.createContext({ Math, JSON, Object, Array, Number, String, Set, console, setTimeout: unrefTimeout, clearTimeout });
    seedLog(ctx);
    ctx.window = { speechSynthesis: synth, SpeechSynthesisUtterance: function (t) { this.text = t; } };
    ctx.GameAudio = { setRadioDuck() {} };
    ctx.VoicePack = {
      create: () => fakePack,
      choices: () => [{ id: "bella", name: "Bella" }],
      packFor: (id) => id,
    };
    withM4(ctx);
    vm.runInContext(read("js/audio/radio-voice.js"), ctx, { filename: absSrc("js/audio/radio-voice.js") });
    const G = { soundOn: true, state: "race", store: { get: (k, d) => (saved.has(k) ? saved.get(k) : d), set: (k, v) => saved.set(k, v) } };
    return vm.runInContext("RadioVoice", ctx).create(G);
  };
  const legacy = mk({ voiceTune: { announcer: { name: "Samantha", rate: 1.1 } } });
  assert.equal(legacy.recordedOn("announcer"), false, "legacy system announcer tuning stays off recorded");
  assert.equal(legacy.recordedOn("radio"), true);
  const v = mk();
  assert.equal(v.recordedOn("announcer"), true);
  assert.equal(v.recordedOn("coach"), true);
  v.setTune("announcer", { level: 0.5 });
  assert.equal(v.recordedOn("announcer"), true, "level preserves the presenter source");
  v.setTune("announcer", { name: "System presenter" });
  assert.equal(v.recordedOn("announcer"), false);
  assert.equal(v.recordedOn("radio"), true);
  v.setPackOn(false);
  v.setRecordedVoice("announcer", "bella");
  assert.equal(v.recordedOn("radio"), false, "engineer recorded off");
  assert.equal(v.recordedOn("announcer"), true, "presenter recorded on");
});

// AudioHost (#7407 item 1 c, batch #7934 m5): radio-voice registers a "radio-voice" layer whose
// bindHost hook takes the engine's record; context generation then comes from the record, the
// voice API (focus hold, duck) stays on GameAudio. A plain fake without registerLayer keeps the global.
function loadWithHost(ga) {
  const q = [];   // manual timers: flush() runs the speak task, not the deadlines it arms
  const ctx = vm.createContext({ Math, JSON, Object, Array, Number, String, Set, console,
    setTimeout: (fn) => q.push(fn), clearTimeout: (id) => { if (id) q[id - 1] = null; } });
  seedLog(ctx);
  const synth = synthStub({ voices: [] });
  ctx.window = { speechSynthesis: synth, SpeechSynthesisUtterance: function (t) { this.text = t; } };
  ctx.GameAudio = ga;
  withM4(ctx);
  vm.runInContext(read("js/audio/radio-fx.js"), ctx, { filename: absSrc("js/audio/radio-fx.js") });
  const run = () => vm.runInContext(read("js/audio/radio-voice.js"), ctx, { filename: absSrc("js/audio/radio-voice.js") });
  run();
  const G = { soundOn: true, state: "race", store: { get: (k, d) => (k === "radioVoice" ? true : k === "volRadio" ? 0.8 : d), set: () => {} } };
  const flush = () => { const n = q.length; for (let i = 0; i < n; i++) { const fn = q[i]; q[i] = null; if (fn) fn(); } };   // not the tasks it queues (the line's deadline)
  return { RV: vm.runInContext("RadioVoice", ctx), G, synth, run, flush };
}

test("AudioHost: radio-voice binds the engine record through registerLayer and reads ctxGen from it", () => {
  const layers = [], held = new Set(); let gen = 1;
  const host = { ctxGen: () => gen, context: () => null, sfxBus: () => null, now: () => 0, lowTier: () => false };
  const ga = {
    registerLayer(name, hooks) { layers.push({ name, order: hooks.order }); hooks.bindHost(host); return true; },
    ctxGen: () => 1,   // the global never moves: only the record can veto the focus hold
    setVoiceFocusHold: (on, owner) => on ? held.add(owner) : held.delete(owner),
    setRadioDuck() {},
  };
  const { RV, G, synth, flush } = loadWithHost(ga);
  assert.deepEqual(layers, [{ name: "radio-voice", order: 60 }], "one registration at eval");
  const v = RV.create(G);
  const utterances = []; synth.speak = (u) => utterances.push(u);
  assert.equal(v.say("BOX BOX BOX", 3, "info"), true); flush();
  utterances[0].onstart();
  assert.equal(held.size, 1, "same generation: the focus hold goes through GameAudio");
  utterances[0].onend(); assert.equal(held.size, 0);
  v.say("TYRES AT 50%", 3, "info"); flush();
  gen++;   // the engine rebuilt its context between speak() and the audible start
  utterances.at(-1).onstart();
  assert.equal(held.size, 0, "a record generation change vetoes the stale hold (the global still reads 1)");
  v.stop();
});

test("AudioHost: on the title stub radio-voice queues its layer once for the engine to adopt", () => {
  const ga = { _stub: true };
  const { run } = loadWithHost(ga);
  run();   // a re-evaluation replaces its row
  assert.deepEqual(Array.from(ga._layerQueue, (r) => r.name), ["radio-voice"]);
  assert.equal(typeof ga._layerQueue[0].hooks.bindHost, "function");
});

// ── #10911 / #10912: volume 0, the intro channel and a stale queued card ────

test("#10911 G185: setVolume(0) mid-line ends the line and lifts the duck", async () => {
  const { RV: R, G, synth, ctx } = load({ stored: { radioVoice: true } });
  const ducks = []; ctx.GameAudio.setRadioDuck = (on) => ducks.push(on);
  const v = R.create(G);
  assert.equal(v.say("BOX BOX BOX", 3, "info"), true);
  await flush();
  assert.equal(ducks.at(-1), true, "precondition: the line ducks the mix");
  assert.equal(v.busy(), true);
  v.setVolume(0);
  assert.equal(ducks.at(-1), false, "volume 0 lifts the duck");
  assert.equal(v.busy(), false, "volume 0 ends the line");
  assert.equal(synth.calls.at(-1).m, "cancel", "the spoken line is cancelled, not left to run out");
});

test("#10911 G186: at volume 0 plan() refuses and say() neither ducks nor speaks", async () => {
  assert.equal(P({ volume: 0 }).speak, false);
  assert.equal(P({ volume: 0 }).reason, "muted");
  assert.equal(P({ volume: 0.5 }).speak, true, "any audible volume still speaks");
  const { RV: R, G, synth, ctx } = load({ stored: { radioVoice: true } });
  const ducks = []; ctx.GameAudio.setRadioDuck = (on) => ducks.push(on);
  const v = R.create(G);
  v.setVolume(0);
  assert.equal(v.say("BOX BOX BOX", 3, "info"), false);
  await flush();
  assert.equal(ducks.filter(Boolean).length, 0, "no duck under a line nobody hears");
  assert.equal(synth.calls.filter((c) => c.m === "speak").length, 0, "nothing reaches speechSynthesis");
  assert.equal(v.debug().last.reason, "muted");
});

test("#10911 G188: a radio line that speaks retires a playing announcer intro", async () => {
  const { RV: R, G } = load({ stored: { radioVoice: true } });
  let live = true, stops = 0;
  G.announcer = { enabled: () => true, speaking: () => live, stop: () => { stops++; live = false; } };
  const v = R.create(G);
  assert.equal(v.say("BOX BOX BOX", 3, "info"), true);
  assert.equal(stops, 0, "the line waits out its cue first");
  await flush();
  assert.equal(stops, 1, "the intro read stops as the radio speaks");
  assert.equal(v.say("TYRES AT 50%", 3, "info"), true); await flush();
  assert.equal(stops, 1, "an idle announcer is left alone");
  live = true; v.setVolume(0);
  assert.equal(v.say("BOX BOX BOX", 3, "info"), false); await flush();
  assert.equal(stops, 1, "a refused line does not cut the intro");
});

test("#10912 G187: a stale higher-priority queued card does not blank the live banner", () => {
  const bctx = vm.createContext({ performance: { now: () => 0 }, RadioVoice: RV, GameAudio: { radioLeadS: () => 0, radioSting() {} } });
  vm.runInContext(read("js/race/announce-banner.js"), bctx, { filename: absSrc("js/race/announce-banner.js") });
  const els = { announceText: { textContent: "" }, announceWho: { textContent: "" }, announceNum: { textContent: "" },
    announce: { className: "", hidden: true, dataset: {} }, announceLive: { textContent: "" } };
  const said = [];
  const banner = vm.runInContext("AnnounceBanner", bctx).create({
    els: () => els, player: () => ({ name: "A B", num: 1 }), state: () => "race", hudProfile: () => "standard",
    camMode: () => 0, camModes: () => [{ id: "chase" }], history: () => null,
    radioVoice: () => ({ say: (msg) => { said.push(msg); return false; } }),
  });
  assert.equal(banner.announce("TYRES AT 50%", 6, "info"), true);
  let valid = true;
  assert.equal(banner.announce("PENALTY WARNING", 3, "penalty-warn", () => valid), true, "queued behind the floor");
  valid = false;   // its moment passes before the floor runs out
  for (let i = 0; i < 40; i++) banner.tick(0.1);   // past the 3 s floor, inside the live card's life
  assert.equal(els.announce.hidden, false, "the live card stays up");
  assert.equal(els.announceText.textContent, "TYRES AT 50%");
  assert.ok(banner.t > 0, "the live card keeps its time");
  assert.deepEqual(said, ["TYRES AT 50%"], "the stale card never spoke");
});
