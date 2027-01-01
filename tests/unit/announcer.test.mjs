/* announcer.test.mjs — the PRE-RACE ANNOUNCER, without a browser.
 *
 * Two halves, and only one of them is speech.
 *
 *  1. THE SCRIPT IS DERIVED, so it has to hold for circuits nobody wrote it
 *     for. `script()` is pure — an object in, an array of lines out — and the
 *     tests hand it the shapes a real def actually takes: a classic with no GP,
 *     a night race, a 7 km circuit with 10 corners and a 3 km one with 20.
 *     Every clause it emits has to be TRUE of the numbers it was given, because
 *     a broadcast opening that describes the wrong circuit is worse than none.
 *  2. THE VOICE CHAIN IS A FALLBACK LADDER. "Daniel or the British guy" is an
 *     Apple voice that exists on two platforms out of five, so the interesting
 *     cases are all the machines that do NOT have it. `pickVoice()` is pure over
 *     the list for exactly that reason: this file hands it macOS's voices,
 *     Windows's, a Linux box's and an empty list.
 *
 * Run: node --test tests/unit/announcer.test.mjs   (npm run test:tooling-fast)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { seedLog } from "../helpers/seed-log.mjs";
import { seedDom } from "../helpers/seed-dom.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { withM4 } from "../helpers/mat4-vm.mjs";
// VM timers are UNREF'd: they still fire while a test awaits, but a cue the
// module schedules seconds ahead no longer holds the process open after the
// last assertion (measured 2026-09-24: this file sat idle for most of its run).
const unrefTimeout = (fn, ms, ...a) => { const t = setTimeout(fn, ms, ...a); t.unref?.(); return t; };

const read = (p) => readFileSync(join(ROOT, p), "utf8");

function synthStub() {
  const calls = [];
  return {
    calls,
    getVoices() { calls.push({ m: "getVoices" }); return this._voices || []; },
    speak(u) { calls.push({ m: "speak", u, text: u.text, voice: u.voice, rate: u.rate, pitch: u.pitch, volume: u.volume }); },
    cancel() { calls.push({ m: "cancel" }); },
    resume() { calls.push({ m: "resume" }); },
  };
}

/** Both modules in one context: the announcer borrows RadioVoice.speakable()
 *  and RadioVoice.SAMPLE, so loading it alone would test a different file. */
function load({ api = true, voices = [], stored = {}, soundOn = true, lore = true, clock = null, document = null } = {}) {
  const saved = new Map(Object.entries(stored));
  // `clock` (fakeClock() below) swaps in fake timers AND a fake Date, so a test
  // can step through a 24 s budget without waiting for it.
  const timers = clock ? { setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout, Date: clock.Date }
    : { setTimeout: unrefTimeout, clearTimeout };
  const ctx = vm.createContext(Object.assign({ Math, JSON, Object, Array, Number, String, Set, console }, timers, document ? { document } : {}));
  seedLog(ctx);
  const synth = api ? synthStub() : null;
  if (synth) synth._voices = voices;
  ctx.window = api ? { speechSynthesis: synth, SpeechSynthesisUtterance: function (t) { this.text = t; } } : {};
  ctx.GameAudio = { setRadioDuck() {} };
  withM4(ctx);
  vm.runInContext(read("js/audio/radio-fx.js"), ctx, { filename: absSrc("js/audio/radio-fx.js") });
  vm.runInContext(read("js/audio/radio-voice.js"), ctx, { filename: absSrc("js/audio/radio-voice.js") });
  // The authored half. Loaded by default because the shipped game always has
  // it; `lore: false` is how a test asks for the derived-only floor, which is
  // what a circuit with no row still gets.
  if (lore) vm.runInContext(read("js/data/circuit-lore.js"), ctx, { filename: absSrc("js/data/circuit-lore.js") });
  // The wrap-up's margin reads the classified clock (RaceControl.classifiedT, #7930 m4).
  vm.runInContext(read("js/race/race-control.js"), ctx, { filename: absSrc("js/race/race-control.js") });
  vm.runInContext(read("js/audio/announcer-recorded.js"), ctx, { filename: absSrc("js/audio/announcer-recorded.js") });
  vm.runInContext(read("js/audio/announcer-script.js"), ctx, { filename: absSrc("js/audio/announcer-script.js") });
  vm.runInContext(read("js/audio/announcer.js"), ctx, { filename: absSrc("js/audio/announcer.js") });
  const A = vm.runInContext("Announcer", ctx);
  const RV = vm.runInContext("RadioVoice", ctx);
  const G = {
    soundOn, state: "menu", track: null,
    store: { get: (k, d) => (saved.has(k) ? saved.get(k) : d), set: (k, v) => saved.set(k, v) },
    radio: RV.create({ soundOn, state: "race", store: { get: (k, d) => (saved.has(k) ? saved.get(k) : d), set: (k, v) => saved.set(k, v) } }),
  };
  return { A, RV, G, synth, saved, context: ctx, CircuitLore: lore ? vm.runInContext("CircuitLore", ctx) : null };
}

const { A, RV: REAL_RV } = load();
/** The real speech gate (pure) for rigs that load announcer-recorded.js alone. */
const GATE = { canSpeak: REAL_RV.canSpeak };
const info = (over = {}) => Object.assign({
  track: { id: "monza", name: "Monza", gp: "Italian Grand Prix", country: "Italy", lengthKm: 5.793 },
  laps: 12, turns: 11, relief: 4, weather: "dry", tod: "day",
}, over);
const said = (o) => A.script(o).join(" ");

// ── 1. The script says what it opens with, and describes the right circuit ──

test("it opens with the game's own name, every time", () => {
  // The line the request asked for by name. First, before the venue: it is the
  // broadcast's identity, and a welcome that starts with the circuit is a
  // caption rather than an opening.
  assert.equal(A.script(info())[0], "Welcome to Apex 26.");
  assert.equal(A.script(info({ track: {} }))[0], "Welcome to Apex 26.");
  assert.equal(A.script(null)[0], "Welcome to Apex 26.");
});

test("it names the circuit AND the event — both, because either alone reads as a placeholder", () => {
  assert.match(said(info()), /This is Monza, home of the Italian Grand Prix\./);
});

test("\"Bahrain GP\" is SPOKEN as a Grand Prix, not as two letters", () => {
  // Every `gp` in js/circuits/ ends in "GP" because that is what fits a chip on
  // the picker, and RadioVoice.speakable() lowercases any token it does not
  // recognise — so the unexpanded string reached the synth as "italian g p".
  // Found by printing the script from a live boot, not by reading the code.
  const { A: An, RV } = load();
  const line = An.script(info({ track: { name: "MONZA", gp: "Italian GP", lengthKm: 5.793 } }))[1];
  assert.match(line, /Italian Grand Prix/);
  assert.ok(!/\bGP\b/.test(RV.speakable(line)), RV.speakable(line));
});

test("a classic circuit on the current calendar is not called an archive one (#14755)", () => {
  // Zandvoort carries `classic` (off the 24-round list) yet is a round of the default 2026 calendar.
  const { A: An, G, context } = load();
  const an = An.create(G);
  const read = (id) => an.scriptFor(info({ track: { id, name: id, lengthKm: 4.5, classic: true } }), 0).join(" ");
  const archive = /A circuit from the archive/;
  assert.match(read("zandvoort"), archive, "no SeasonCal loaded: the flag decides");
  context.SeasonCal = { list: () => ["monza", "zandvoort", "catalunya", "sepang"].map((id) => ({ id })) };
  for (const id of ["zandvoort", "catalunya", "sepang"]) assert.doesNotMatch(read(id), archive, id);
  assert.match(read("imola"), archive, "a classic off the calendar keeps the line");
  context.SeasonCal = { list() { throw new Error("not ready"); } };
  assert.match(read("zandvoort"), archive, "a throwing calendar leaves the flag to decide");
});

test("an ALL-CAPS circuit name is title-cased for the printed script, multi-word ones included", () => {
  // Cosmetic only — speakable() lowercases it either way — but the flyby
  // editor PRINTS this, and "This is MONZA" reads as a placeholder there.
  // Whole-string, not per-word: a word-length rule leaves "RED BULL RING" as is.
  assert.match(said(info({ track: { name: "MONZA", lengthKm: 5.793 } })), /This is Monza/);
  assert.match(said(info({ track: { name: "RED BULL RING", lengthKm: 4.318 } })), /This is Red Bull Ring/);
  // A name that is already mixed case is left exactly alone.
  assert.match(said(info({ track: { name: "Mont-Tremblant", lengthKm: 4.265 } })), /This is Mont-Tremblant/);
});

test("a circuit with no Grand Prix falls back to the country, not to an empty clause", () => {
  // Every def carries a name; `gp` is optional and several classics have none.
  const s = said(info({ track: { name: "Brands Hatch", country: "United Kingdom", lengthKm: 3.908 } }));
  assert.match(s, /This is Brands Hatch, in the United Kingdom\./);
  assert.ok(!/home of the \./.test(s), "an empty gp left a dangling clause");
});

test("no name and no event leaves out the venue line rather than saying 'This is .'", () => {
  const lines = A.script(info({ track: { lengthKm: 4 } }));
  assert.ok(!lines.some((l) => /^This is/.test(l)), lines.join(" | "));
  assert.equal(lines[0], "Welcome to Apex 26.");
});

test("every number it speaks is the number it was given", () => {
  const s = said(info({ track: { name: "Spa", gp: "Belgian Grand Prix", lengthKm: 7.004 }, turns: 19, laps: 8 }));
  assert.match(s, /7\.004 kilometres/);
  assert.match(s, /19 corners/);
  assert.match(s, /8 laps\./);
});

test("a circuit with no built world yet omits the corner count instead of claiming zero", () => {
  // turns comes from the BUILT track (TrackMaps.corners); before a build it is
  // 0, and "0 corners" is the one wrong fact this script could state.
  const s = said(info({ turns: 0 }));
  assert.ok(!/corners/.test(s), s);
  assert.match(s, /5\.793 kilometres\./);
});

// ── 2. The character clause is a claim about the lap, so it must track it ───

test("corner DENSITY separates the circuits, not corner count", () => {
  // Monaco is 19 corners in 3.337 km and Spa 19 in 7.004. Counting corners alone
  // calls them the same lap, which is the whole reason this is a ratio.
  const monaco = said(info({ track: { name: "Monaco", lengthKm: 3.337 }, turns: 19 }));
  const monza = said(info({ track: { name: "Monza", lengthKm: 5.793 }, turns: 11 }));
  const spa = said(info({ track: { name: "Spa", lengthKm: 7.004 }, turns: 19 }));
  assert.match(monaco, /tight, technical lap/);
  assert.match(monza, /fast, flowing lap/);
  assert.match(spa, /mixes rhythm/);
});

test("relief is only mentioned when there is some, and the figure is rounded DOWN into a round number", () => {
  assert.ok(!/climbs|rolling/.test(said(info({ relief: 3 }))), "flat ground got an elevation clause");
  assert.match(said(info({ relief: 22 })), /rolling ground/);
  const hilly = said(info({ relief: 103 }));
  assert.match(hilly, /climbs and falls more than 100 metres/);
});

test("night and weather are stated, and only one of them", () => {
  const sgp = { name: "Singapore", gp: "Singapore Grand Prix", lengthKm: 4.94, night: true };
  assert.match(said(info({ track: sgp, tod: "default" })), /under the lights/, "a night circuit at its own time is a night race");
  assert.doesNotMatch(said(info({ track: sgp, tod: "day" })), /under the lights/,
    "TIME set to DAY (or a real race run in daylight) is lit by day: no floodlights in the read");
  assert.match(said(info({ tod: "night" })), /under the lights/);
  const wet = said(info({ weather: "rain" }));
  assert.ok(!/under the lights/.test(wet), "a wet night is about the water, not the floodlights");
  assert.equal(/rain|wet|grey|fog/i.test(said(info({ weather: "dry" }))), false,
    "a dry day says nothing about the weather at all");
});

test("each weather state gets its OWN line — one clause for five conditions said nothing", () => {
  // Before 2026-09-20 every non-dry state read "And the weather is against us",
  // so fog, drizzle and a downpour were one sentence, and `overcast` — which is
  // about TYRE TEMPERATURE, not adversity — read as a threat.
  const lines = ["overcast", "wet", "rain", "fog"].map((w) => {
    const rows = A.rows(info({ weather: w })).map((r) => r.text);
    const hit = rows.find((l) => /rain|wet|grey|fog|water|dry part/i.test(l));
    assert.ok(hit, `weather "${w}" produced no conditions line: ${rows.join(" | ")}`);
    return hit;
  });
  assert.equal(new Set(lines).size, 4, "two weather states share a line: " + lines.join(" / "));
});

test("it ends on the same line whatever it found, so the voice never trails off", () => {
  for (const o of [info(), info({ laps: 0 }), info({ track: {} }), info({ turns: 0, relief: 0 })]) {
    assert.match(A.script(o).slice(-1)[0], /Let's go racing\.$/);
  }
});

test("every line is a sentence — the synth pauses on the full stop, and a missing one runs two facts together", () => {
  for (const l of A.script(info())) assert.match(l, /\.$/, `"${l}" is not punctuated`);
});

test("the whole script survives speakable() — it is spoken through the radio's normaliser", () => {
  const { A: An, RV } = load();
  const words = RV.speakable(An.script(info()).join(" "));
  assert.ok(words.length > 40, words);
  assert.ok(!/undefined|NaN|\[object/.test(words), words);
});

// ── 3. The voice ladder: Daniel first, then the machines without him ────────

// localService, on every one: RadioVoice.voicesFor() drops REMOTE voices
// outright (a network round trip before a line lands is not a radio), so a
// stub without it hands the announcer an empty list and every voice assertion
// below would pass for the wrong reason.
const V = (name, lang) => ({ name, lang, localService: true });

test("Daniel in en-GB wins outright — the voice the request named", () => {
  const mac = [V("Alex", "en-US"), V("Daniel", "en-GB"), V("Karen", "en-AU")];
  assert.equal(A.pickVoice(mac, "").name, "Daniel");
});

test("a Daniel in the wrong language still beats a stranger in the right one", () => {
  // Ordered deliberately: name is the stronger signal for the ONE voice the
  // request asked for by name, and en-GB has dozens of members.
  assert.equal(A.pickVoice([V("Serena", "en-GB"), V("Daniel", "en-US")], "").name, "Daniel");
});

test("no Daniel: another British male, then any en-GB, then any English", () => {
  assert.equal(A.pickVoice([V("Zira", "en-US"), V("George", "en-GB")], "").name, "George");
  assert.equal(A.pickVoice([V("Zira", "en-US"), V("Hazel", "en-GB")], "").name, "Hazel");
  assert.equal(A.pickVoice([V("Zira", "en-US"), V("Amelie", "fr-FR")], "").name, "Zira");
});

test("an en-GB FEMALE voice is not preferred over an en-GB one whose name says nothing", () => {
  const list = [V("Google UK English Female", "en-GB"), V("Google UK English", "en-GB")];
  assert.equal(A.pickVoice(list, "").name, "Google UK English");
});

test("nothing English at all returns null, and the platform picks — never a throw and never a French announcer", () => {
  assert.equal(A.pickVoice([V("Amelie", "fr-FR"), V("Yuna", "ko-KR")], ""), null);
  assert.equal(A.pickVoice([], ""), null);
  assert.equal(A.pickVoice(null, ""), null);
  assert.equal(A.pickVoice([null, undefined], ""), null);
});

test("THE PLAYER'S PICK OUTRANKS THE WHOLE LADDER — that is what the settings row is for", () => {
  const list = [V("Daniel", "en-GB"), V("Yuna", "ko-KR")];
  assert.equal(A.pickVoice(list, "Yuna").name, "Yuna");
  // …but a pick for a voice this machine does not have falls back rather than
  // silencing the channel: a save made on a Mac opened on a Windows box.
  assert.equal(A.pickVoice(list, "Samantha").name, "Daniel");
});

// ── 4. The instance: degradation, gates, and the switch ─────────────────────

test("no speechSynthesis: create() is inert and every method is safe to call", () => {
  const { A: An, G } = load({ api: false });
  const a = An.create(G);
  assert.equal(a.available(), false);
  assert.equal(a.play(info(), 1000), false);
  assert.equal(a.preview(info()), false);
  assert.equal(a.sample(), false);
  assert.equal(a.scriptFor(info()).length, 0);
  a.stop(); a.setEnabled(true);
  assert.equal(An.inert().play(), false);
});

test("create() never reads the voice list — a speech API on the boot path is the defect radio-voice.js already pins", () => {
  const { A: An, G, synth } = load({ voices: [V("Daniel", "en-GB")] });
  An.create(G);
  assert.equal(synth.calls.filter((c) => c.m === "getVoices").length, 0);
});

test("ON by default, and the stored OFF is honoured", () => {
  assert.equal(load().A.create(load().G).enabled(), true);
  const off = load({ stored: { announcer: false } });
  assert.equal(off.A.create(off.G).enabled(), false);
});

test("MASTER SOUND OFF is silence, for play and preview alike — speech is outside the audio graph, so nothing else would stop it", () => {
  const { A: An, G, synth } = load({ soundOn: false, voices: [V("Daniel", "en-GB")] });
  const a = An.create(G);
  assert.equal(a.play(info(), 1000), false);
  assert.equal(a.preview(info()), false);
  assert.equal(synth.calls.filter((c) => c.m === "speak").length, 0);
});

test("the switch OFF stops play() but not preview() — pressing PLAY in the editor IS the consent", () => {
  const { A: An, G } = load({ stored: { announcer: false }, voices: [V("Daniel", "en-GB")] });
  const a = An.create(G);
  assert.equal(a.play(info(), 1000), false);
  assert.equal(a.preview(info()), true);
});

test("setEnabled writes through to the store, so the panel and the editor cannot disagree", () => {
  const { A: An, G, saved } = load({ voices: [V("Daniel", "en-GB")] });
  const a = An.create(G);
  a.setEnabled(false);
  assert.equal(saved.get("announcer"), false);
  assert.equal(a.enabled(), false);
  a.setEnabled(true);
  assert.equal(saved.get("announcer"), true);
});

test("speaking picks the voice by name off the live synth, at the announcer channel's prosody", () => {
  const { A: An, RV, G, synth } = load({ voices: [V("Alex", "en-US"), V("Daniel", "en-GB")] });
  const a = An.create(G);
  assert.equal(a.play(info(), 24000), true);
  const spoke = synth.calls.find((c) => c.m === "speak");
  assert.ok(spoke, "nothing was spoken");
  assert.equal(spoke.voice && spoke.voice.name, "Daniel");
  assert.equal(spoke.rate, RV.TONE.announcer.rate);
  assert.equal(spoke.pitch, RV.TONE.announcer.pitch);
  assert.match(spoke.text, /welcome to apex 26/i);
});

test("a cancel precedes every utterance and a resume follows it — Bugzilla 1522074, the same one the radio documents", () => {
  const { A: An, G, synth } = load({ voices: [V("Daniel", "en-GB")] });
  An.create(G).play(info(), 24000);
  const order = synth.calls.map((c) => c.m).filter((m) => m !== "getVoices");
  assert.deepEqual(order, ["cancel", "speak", "resume"], order.join(","));
});

test("VOICE VOLUME reaches it — one slider for everything the game speaks", () => {
  const { A: An, G, synth } = load({ voices: [V("Daniel", "en-GB")], stored: { volRadio: 0.3 } });
  An.create(G).play(info(), 24000);
  assert.equal(synth.calls.find((c) => c.m === "speak").volume, 0.3);
});

test("synth reads the current voice volume for each new line", () => {
  const { A: An, G, synth, saved } = load({ stored: { volRadio: 0.8 } });
  const ann = An.create(G);
  ann.preview(info());
  const first = synth.calls.filter((c) => c.m === "speak").at(-1).u;
  G.radio.setVolume(0.2); saved.set("volRadio", 0.2);
  first.onend();
  const second = synth.calls.filter((c) => c.m === "speak").at(-1).u;
  assert.notEqual(first, second);
  assert.equal(first.volume, 0.8, "already submitted speech is not rewritten");
  assert.equal(second.volume, 0.2, "the next line follows the slider");
  first.onend(); first.onerror({ error: "interrupted" });
  assert.equal(synth.calls.filter((c) => c.m === "speak").length, 2, "stale terminal callbacks cannot advance the next line");
  assert.equal(ann.speaking(), true);
  ann.stop(); second.onend();
  assert.equal(synth.calls.filter((c) => c.m === "speak").length, 2, "stop still retires the updated chain");
});

test("zero voice volume retires the synth read instead of submitting more speech", () => {
  const { A: An, G, synth, saved } = load({ stored: { volRadio: 0.8 } });
  const ann = An.create(G);
  ann.preview(info());
  const first = synth.calls.filter((c) => c.m === "speak").at(-1).u;
  G.radio.setVolume(0); saved.set("volRadio", 0);
  first.onend();
  assert.equal(synth.calls.filter((c) => c.m === "speak").length, 1, "no fresh utterance at zero volume");
  assert.equal(ann.speaking(), false, "a muted read no longer holds the voice channel");
  G.radio.setVolume(0.6); saved.set("volRadio", 0.6);
  first.onend(); first.onerror({ error: "interrupted" });
  assert.equal(synth.calls.filter((c) => c.m === "speak").length, 1, "raising volume cannot revive retired copy");
  ann.sample();
  assert.equal(synth.calls.filter((c) => c.m === "speak").at(-1).volume, 0.6, "an explicit new read remains available");
  ann.stop();
});

// ── 5. The channel this borrows has to exist ───────────────────────────────

test("`announcer` is a real RadioVoice channel, with prosody and a preview line", () => {
  // The settings row is a VOICE_CHANNELS entry like any other, which only works
  // because the channel is in TONE — and setTune() refuses a channel that is
  // not, so without this the player's pick would be silently dropped.
  const { RV } = load();
  assert.ok(RV.TONE[A.CHANNEL], "no prosody for the announcer channel");
  assert.ok(RV.SAMPLE[A.CHANNEL], "no TEST line for the announcer channel");
  assert.ok(RV.TONE[A.CHANNEL].rate < RV.TONE.radio.rate,
    "the announcer reads a paragraph over a still screen; it must not be quicker than the pit call");
  // ONE race-time kind routes here: "comm", the in-race commentary
  // (js/race/race-radio.js) — the same broadcaster. Nothing else may, and the
  // gate that keeps menu cards from being read aloud must still hold for it.
  const kinds = Object.keys(RV.SPEAKERS).filter((k) => RV.SPEAKERS[k] === A.CHANNEL);
  assert.deepEqual(kinds, ["comm"]);
  const menu = RV.plan({ msg: "SAVE CONFLICT", life: 4, kind: "comm", enabled: true, soundOn: true, api: true, state: "menu" });
  assert.equal(menu.reason, "not-racing");
});

/* ── THE READ IS A CHAIN OF LINES, NOT ONE BLOB ────────────────────────────── */

/** Fire the pending utterance's onend, as a real engine does when it finishes. */
function finishLine(synth) {
  const last = synth.calls.filter((c) => c.m === "speak").at(-1);
  if (last && last.u && last.u.onend) last.u.onend();
}
const spoken = (synth) => synth.calls.filter((c) => c.m === "speak").map((c) => c.text);

test("the script is spoken one line per utterance, in order", () => {
  const { A, G, synth } = load();
  const ann = A.create(G);
  // preview() and play() share speak(); preview just skips the player's toggle.
  ann.preview({ track: { name: "MONZA", gp: "Italian GP", lengthKm: 5.793 }, laps: 53 });
  assert.equal(spoken(synth).length, 1, "only the FIRST line may be handed over up front");
  let guard = 0;
  while (guard++ < 20) { const before = spoken(synth).length; finishLine(synth); if (spoken(synth).length === before) break; }
  const said = spoken(synth);
  assert.ok(said.length >= 4, "the whole script must be read, one line at a time: " + said.length);
  assert.match(said[0], /welcome to apex 26/i, "and in order, opening with the welcome");
  assert.match(said.at(-1), /racing/i, "…and ending with the last line of the script");
  assert.ok(said.every((t) => !/welcome to apex 26.*monza/i.test(t)),
    "no utterance may carry two lines — that is the join() this split replaced");
});

test("no single utterance can hit Chrome's ~14 s cap", () => {
  // THE BUG THIS SPLIT EXISTS FOR. Chrome Desktop silently fails an utterance
  // past roughly fourteen seconds. Joined into one blob, every real script was
  // over: Silverstone 15.4 s, Monaco 18.1 s, Spa at night 22.2 s, a classic in
  // the rain 26.3 s. Per line, none of them comes close.
  const { A, RV, G, synth } = load();
  const ann = A.create(G);
  const rate = RV.TONE.announcer.rate;
  const cases = [
    { track: { name: "SILVERSTONE", gp: "British GP", lengthKm: 5.891, country: "UK" }, turns: 18, laps: 52, relief: 20 },
    { track: { name: "SPA-FRANCORCHAMPS", gp: "Belgian GP", lengthKm: 7.004, night: true }, turns: 19, laps: 44, relief: 102 },
    { track: { name: "BRANDS HATCH", gp: "British GP", lengthKm: 4.207, classic: true }, turns: 19, laps: 60, relief: 45, weather: "rain" },
  ];
  for (const info of cases) {
    synth.calls.length = 0;
    ann.preview(info);
    let guard = 0;
    while (guard++ < 30) { const n = spoken(synth).length; finishLine(synth); if (spoken(synth).length === n) break; }
    for (const text of spoken(synth)) {
      const secs = RV.estimate(text, rate);
      assert.ok(secs < 14, `"${text}" is ${secs.toFixed(1)} s — Chrome drops an utterance past ~14 s`);
    }
  }
});

test("a stopped read does not wake up and carry on talking", () => {
  // The queued onend of a cancelled line is the hazard: without the generation
  // check it advances the dead chain over whatever replaced it.
  const { A, G, synth } = load();
  const ann = A.create(G);
  ann.preview({ track: { name: "MONZA", gp: "Italian GP", lengthKm: 5.793 }, laps: 53 });
  const first = spoken(synth).length;
  ann.stop();
  finishLine(synth);
  finishLine(synth);
  assert.equal(spoken(synth).length, first, "stop() must end the chain, not pause it");
});

test("a cancel from OUTSIDE the announcer ends its read instead of skipping to the next line", () => {
  // Bug hunt 2026-09-22: RadioVoice's hide handler cancels the shared synth
  // without bumping the announcer's generation, and the cancelled line's
  // error advanced the chain — reading on into a hidden tab.
  const { A, G, synth } = load();
  const ann = A.create(G);
  ann.preview({ track: { name: "MONZA", gp: "Italian GP", lengthKm: 5.793 }, laps: 53 });
  const first = spoken(synth).length;
  const u = synth.calls.filter((c) => c.m === "speak").at(-1).u;
  u.onerror({ error: "interrupted" });
  finishLine(synth);
  assert.equal(spoken(synth).length, first, "an interrupted line ends the chain");
});

test("an external cancel hides the loading-screen caption exactly once (#9460)", () => {
  const { A, G, synth, context } = load();
  let done = 0;
  context.Captions = { onAnnouncerLine() {}, announcerDone() { done++; } };
  const ann = A.create(G);
  ann.preview({ track: { name: "MONZA", gp: "Italian GP", lengthKm: 5.793 }, laps: 53 });
  const u = synth.calls.filter((c) => c.m === "speak").at(-1).u;
  const before = done;   // preview() itself stops any earlier read first
  u.onerror({ error: "canceled" });
  u.onerror({ error: "canceled" });   // a duplicate must not fire it again
  assert.equal(done - before, 1, "Captions.announcerDone is called once");
});

for (const firstEvent of ["end", "error"]) {
  test(`a system utterance settled by ${firstEvent} cannot disturb its successor`, () => {
    const { A, G, synth } = load();
    const ann = A.create(G);
    ann.preview(info());
    const first = synth.calls.find((c) => c.m === "speak").u;
    if (firstEvent === "end") first.onend();
    else first.onerror({ error: "network" });
    assert.equal(spoken(synth).length, 2, "a terminal event starts exactly the next line");
    first.onend();
    first.onerror({ error: "network" });
    first.onerror({ error: "interrupted" });
    assert.equal(spoken(synth).length, 2, "settled line events cannot skip or queue later lines");
    assert.equal(ann.speaking(), true, "a settled line cannot retire the active line");
    finishLine(synth);
    assert.equal(spoken(synth).length, 3, "the active line still owns progression");
    ann.stop();
  });
}

test("the announcer may use a network voice; the race radio may not", () => {
  /* The rule that made the announcer worse. A remote voice's lead-in is
   * unbounded, which is disqualifying for a line budgeted against a card — and
   * irrelevant to a paragraph read over a loading screen. Every Chrome voice is
   * remote and every top-tier Microsoft voice is named "… Online (Natural)", so
   * the local-only filter was removing the GOOD voices, not the risky ones. */
  const voices = [
    { name: "Microsoft Ryan Online (Natural) - English (United Kingdom)", lang: "en-GB", localService: false },
    { name: "Microsoft George - English (United Kingdom)", lang: "en-GB", localService: true },
  ];
  const { RV } = load({ voices });
  const radio = RV.create({ soundOn: true, state: "race", store: { get: (k, d) => d, set() {} } });
  const forRadio = radio.voiceList("radio").map((v) => v.name);
  const forAnn = radio.voiceList("announcer").map((v) => v.name);
  assert.ok(!forRadio.some((n) => /Online \(Natural\)/.test(n)),
    "a race-radio line cannot wait on a network round trip");
  assert.ok(forAnn.some((n) => /Online \(Natural\)/.test(n)),
    "the announcer has no card to miss, and this is the voice the channel is for");
  assert.ok(forRadio.length < forAnn.length);
  assert.equal(RV.REMOTE_OK.announcer, true);
  assert.ok(!RV.REMOTE_OK.radio && !RV.REMOTE_OK.control && !RV.REMOTE_OK.coach);
});

test("pickVoice prefers the neural and enhanced voices over the compact ones", () => {
  const { A } = load();
  // Windows 11 / Edge: the Natural voices are the veryHigh tier of the curated
  // cross-platform list, and en-GB male is Ryan or Thomas.
  assert.match(A.pickVoice([
    { name: "Microsoft George - English (United Kingdom)", lang: "en-GB" },
    { name: "Microsoft Ryan Online (Natural) - English (United Kingdom)", lang: "en-GB" },
  ], "").name, /Ryan/);
  // macOS with the download: same character, a quality the compact voice cannot reach.
  assert.match(A.pickVoice([
    { name: "Daniel", lang: "en-GB" },
    { name: "Daniel (Enhanced)", lang: "en-GB" },
  ], "").name, /Enhanced/);
  // Chrome desktop, where the only voices there are are remote.
  assert.match(A.pickVoice([
    { name: "Google US English", lang: "en-US" },
    { name: "Google UK English Male", lang: "en-GB" },
  ], "").name, /UK English Male/);
  // The player's explicit pick still outranks the whole ladder.
  assert.equal(A.pickVoice([
    { name: "Daniel (Enhanced)", lang: "en-GB" },
    { name: "Microsoft George - English (United Kingdom)", lang: "en-GB" },
  ], "Microsoft George - English (United Kingdom)").name, "Microsoft George - English (United Kingdom)");
});

/* ── 6. THE SESSION, which never reached this script before ──────────────── */

// Until 2026-09-20 the welcome ended "12 laps. Let's go racing." whatever was
// about to happen: a qualifying hour, a duel with a legend, an unscored
// practice run. js/game.js tracks every one of these; loadingInfo() simply did
// not pass them on.

const tail = (o) => A.script(o).slice(-1)[0];

test("the last line names the session — and it IS the last line, whatever else was said", () => {
  assert.match(tail(info()), /^12 laps\. Let's go racing\.$/);
  assert.match(tail(info({ session: "quali" })), /Qualifying\./);
  assert.match(tail(info({ session: "quali", practice: true })), /Qualifying practice\./);
  assert.match(tail(info({ session: "tt" })), /Time trial\./);
  assert.match(tail(info({ practice: true })), /^Practice\./);
  assert.match(tail(info({ duel: true })), /^A duel\. Just the two of you/);
});

test("a duel names the rival when there is one to name", () => {
  const withLegend = tail(info({ duel: true, duelLegend: "SENNA" }));
  assert.match(withLegend, /A duel with Senna\./,
    "the legend id is shouted for the picker's chip; a broadcast says the name");
  assert.ok(!/SENNA/.test(withLegend), "all-caps reaches the synth as spelled-out letters");
});

test("the session outranks the laps, so a quali read never promises a race", () => {
  const q = said(info({ session: "quali" }));
  assert.ok(!/12 laps/.test(q), "qualifying is one lap — the race distance is not part of it");
});

/* ── 7. THE AUTHORED HALF (js/data/circuit-lore.js) ──────────────────────── */

test("every circuit has a lore row, and every lore row has a circuit", () => {
  // The failure js/audio/announcer.js's original header predicted, guarded:
  // "written for the six somebody bothered and missing on the rest". Both
  // directions, so a retired circuit cannot leave a dangling entry either.
  const { CircuitLore } = load();
  const onDisk = readdirSync(join(ROOT, "js/circuits"))
    .filter((f) => f.endsWith(".js")).map((f) => f.replace(/\.js$/, "")).sort();
  const lore = CircuitLore._test.ids().sort();
  assert.deepEqual(lore.filter((id) => !onDisk.includes(id)), [], "a lore row names no circuit");
  assert.deepEqual(onDisk.filter((id) => !lore.includes(id)), [], "a circuit has no lore row");
});

test("every lore line is one spoken sentence the synth can read", () => {
  const { CircuitLore } = load();
  for (const [id, row] of Object.entries(CircuitLore._test.LORE)) {
    assert.ok(row.line, `${id} has no identity line`);
    for (const [slot, text] of Object.entries(row)) {
      const where = `${id}.${slot}`;
      assert.match(text, /[.!?]$/, `${where} is not punctuated — the synth runs it into the next line`);
      assert.ok(!/\bGP\b/.test(text), `${where} says "GP"; speakable() reads that as two letters`);
      // RadioVoice keeps a short closed set of initialisms and lowercases the
      // rest, which several engines then spell out letter by letter.
      const shouty = text.match(/\b[A-Z]{2,}\b/g) || [];
      assert.deepEqual(shouty, [], `${where} carries ALL-CAPS ${shouty.join(", ")}`);
      assert.ok(text.length < 160, `${where} is ${text.length} chars — one sentence, not a paragraph`);
    }
  }
});

// Baku defaults to DAY since 2026-11-10 (the Azerbaijan GP starts ~15:00 local; FIA 2026 pre-race procedure), so it is no longer
// a `night: true` circuit; NIGHT stays selectable there. Lore lines are
// pre-baked TTS clips (assets/voice/*.json, tools/gen/voicepack.mjs, author-side credentials).
const BAKED_GAP = [];
test("every night circuit has a night line, so the announcer has something to say after dark", () => {
  const { CircuitLore } = load();
  const nights = readdirSync(join(ROOT, "js/circuits")).filter((f) => f.endsWith(".js"))
    .filter((f) => /^ {4}night: true,/m.test(readFileSync(join(ROOT, "js/circuits", f), "utf8")))
    .map((f) => f.replace(/\.js$/, ""));
  assert.ok(nights.includes("singapore") && !nights.includes("baku") && nights.length >= 6, `only found ${nights.join(", ")}`);
  assert.deepEqual(nights.filter((id) => !BAKED_GAP.includes(id) && !CircuitLore._test.LORE[id].night), [], "a night circuit has no `night` lore slot");
});

test("Baku races in daylight by default, so its identity line is a day line", () => {
  // Decision (#5287): Baku defaults to day. The circuit def is the default time of day
  // (game.js: raceTimeOfDay "default" && def.night), so the def must not say night.
  const { CircuitLore } = load();
  const def = readFileSync(join(ROOT, "js/circuits", "baku.js"), "utf8");
  assert.doesNotMatch(def, /^ {4}night: true,/m, "baku defaults to night");
  const line = CircuitLore._test.LORE.baku.line;
  assert.ok(line, "Baku has no identity line");
  assert.doesNotMatch(line, /\b(night|floodlit|floodlights?|dark|after dark|moon)\b/i, "Baku's identity line is a night line");
});

test("Baku names its floodlit setting only when night is selected", () => {
  const { CircuitLore } = load();
  const night = CircuitLore._test.LORE.baku.night;
  assert.equal(night, "Floodlit and fast, with the barriers closer than they look at this speed.");
  for (const tod of ["day", "night"]) {
    const lines = A.script(info({ track: bakuTrack, tod }));
    assert.equal(lines.filter(line => line === night).length, tod === "night" ? 1 : 0);
  }
});

// #5340 row 28, restored by #5372 with the lore rewrite and voice-pack re-bake (the lines are pre-baked clips, so a reworded
// line ships with its bake: voice-pack.test.mjs).
test("no lore line states a duration the circuit does not have (Istanbul turn eight is seconds, not a minute)", () => {
  const { CircuitLore } = load();
  assert.ok(CircuitLore._test.LORE.istanbul.corner, "Istanbul lost its turn-eight line");
  const minute = /\b(lasts?|for) (most of |nearly |almost )?(a|one|two|\d+) minutes?\b|most of a minute/i;
  const offenders = Object.entries(CircuitLore._test.LORE).flatMap(([id, row]) =>
    Object.entries(row).filter(([, text]) => minute.test(text)).map(([slot]) => `${id}.${slot}`));
  assert.deepEqual(offenders, [], "these lore lines give a corner a minute-long duration");
});

// The other #5372 facts (sources on the issue): each row is a claim the real circuit contradicts.
const LORE_FALSE = [
  ["vegas", "night", /small hours|early hours|dawn|midnight/i],   // the race has started at 20:00 local since 2025
  ["sepang", "corner", /final right/i],                            // the last corner is a left hairpin
  ["shanghai", "line", /opening corner[^.]*before the longest straight/i], // turn one does not lead onto the longest straight
  ["monaco", "line", /never (needed to )?change/i],               // the layout has changed many times (pool, chicane, Rascasse)
];
test("lore lines state no fact the real circuit contradicts (#5372)", () => {
  const { CircuitLore: { _test: { LORE } } } = load();
  const wrong = LORE_FALSE.filter(([id, slot, re]) => !LORE[id]?.[slot] || re.test(LORE[id][slot])).map(([id, slot]) => `${id}.${slot}`);
  assert.deepEqual(wrong, [], "these lore lines are missing or still state the false fact");
});

test("the current-calendar group of the lore holds only current rounds; past rounds sit in the archive", () => {
  const src = readFileSync(join(ROOT, "js/data/circuit-lore.js"), "utf8");
  const current = src.slice(src.indexOf("the current calendar"), src.indexOf("the archive"));
  assert.ok(current.length > 100, "the lore file lost its calendar markers");
  const ids = [...current.matchAll(/^ {4}(\w+): \{/gm)].map((m) => m[1]);
  for (const past of ["imola", "portimao", "istanbul", "sochi", "sepang"]) {
    assert.ok(!ids.includes(past), `${past} is not a 2026 round but sits in the current-calendar group`);
  }
});

test("the circuit's own line is spoken, and outranks the numbers when the budget is tight", () => {
  const spa = info({ track: { id: "spa", name: "Spa", gp: "Belgian Grand Prix", lengthKm: 7.004 }, turns: 19 });
  assert.match(said(spa), /Ardennes/, "Spa's identity line never reached the script");
  assert.match(said(spa), /Eau Rouge/, "…nor the corner it is known for");
  // The ORDERING, swept rather than asserted at one budget: for every budget
  // that still has room for the length, the circuit's own line is there too.
  // A listener who hears one sentence about Spa should hear the Ardennes one.
  for (let ms = 4000; ms <= 30000; ms += 500) {
    const kept = A.script(spa, ms).join(" ");
    if (/7\.004 kilometres/.test(kept)) {
      assert.match(kept, /Ardennes/, `at ${ms} ms the length survived and the circuit's own line did not`);
    }
  }
});

test("a wet circuit reads its OWN wet line, not the generic one", () => {
  const spa = { id: "spa", name: "Spa", gp: "Belgian Grand Prix", lengthKm: 7.004 };
  assert.match(said(info({ track: spa, weather: "rain" })), /rain on one half of this circuit/i);
  // …and a circuit whose row has no wet line still gets the floor.
  const plain = info({ track: { id: "catalunya", name: "Barcelona", gp: "Spanish Grand Prix", lengthKm: 4.7 }, weather: "rain" });
  assert.match(said(plain), /Heavy rain/);
});

/* ── 8. THE BUDGET — the read is cut to fit, not cut off ─────────────────── */

test("the script fits the flyby, and never loses the line that ends it", () => {
  // The flyby is 24 s (js/ui/loading-screen.js FLY_MS) and the longest reads
  // were already over it before the authored lines existed — measured at this
  // channel's rate: a classic circuit in the rain, 26.3 s.
  const RATE = 0.92;
  const worst = info({
    track: { id: "spa", name: "Spa", gp: "Belgian Grand Prix", country: "Belgium", lengthKm: 7.004, classic: true },
    turns: 19, relief: 103, weather: "rain", laps: 44,
  });
  const full = A.script(worst);
  const fitted = A.script(worst, 24000, RATE);
  assert.ok(fitted.length < full.length, "the worst case already fits — this test is not measuring anything");
  const secs = fitted.reduce((n, l) => n + A.seconds(l, RATE), 0);
  assert.ok(secs <= 24, `the fitted read is ${secs.toFixed(1)} s against a 24 s flyby`);
  assert.match(fitted.slice(-1)[0], /Let's go racing\.$/, "the cue the player waits for was dropped");
  assert.match(fitted[0], /^Welcome to Apex 26\.$/);
});

test("an impossible budget keeps the must-haves rather than falling silent", () => {
  // Array.from: script() builds its array inside the VM realm, so it carries
  // that context's Array.prototype and deepStrictEqual rejects it against a
  // host [] even when every element matches.
  const fitted = Array.from(A.script(info(), 1), (l) => l.replace(/ .*/, ""));
  assert.deepEqual(fitted, ["Welcome", "This", "12"],
    "welcome, venue and session are priority 0 — a one-millisecond budget still says them");
});

/* ── THE CUE LANDS ON THE CUT ─────────────────────────────────────────────── */

/** Fake timers with their own clock: tick(ms) fires every due callback in order. */
function fakeClock() {
  let now = 1000, seq = 0;
  const q = [];
  const c = {
    now: () => now,
    Date: { now: () => now },
    setTimeout(fn, ms) { const id = ++seq; q.push({ id, at: now + Math.max(0, ms || 0), fn }); return id; },
    clearTimeout(id) { const k = q.findIndex((t) => t.id === id); if (k >= 0) q.splice(k, 1); },
    tick(ms) {
      const end = now + ms;
      for (;;) {
        q.sort((a, b) => a.at - b.at || a.id - b.id);
        if (!q.length || q[0].at > end) break;
        const t = q.shift();
        now = t.at;
        t.fn();
      }
      now = end;
    },
  };
  return c;
}

test("recorded introductions preserve voice identity, skip unknown stories and cancel pending downloads", async () => {
  const clock = fakeClock(), calls = [];
  let resolve;
  const pending = new Promise((r) => { resolve = r; });
  const G = { soundOn: true, radio: { recordedVoice: () => "bella", volume: () => 0.8, pack: {
    load: () => pending, stop: (ch) => calls.push({ stop: ch }),
    plan: (t, text) => text.includes("unknown") ? null : { secs: 1 },
    speak: (id, text, o) => { calls.push({ id, text, o }); return true; },
  } } };
  const sb = vm.createContext({ RadioVoice: GATE, Promise, Date: clock.Date, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout, document: { hidden: false } });
  vm.runInContext(read("js/audio/announcer-recorded.js").replace(/^const\b/gm, "var"), sb, { filename: absSrc("js/audio/announcer-recorded.js") });
  const a = sb.RecordedAnnouncer.create(G);
  assert.equal(a.play(["Welcome", "unknown career detail", "Let's go racing"], 5000, true), true);
  assert.equal(a.speaking(), true);
  a.stop(); resolve(true); await pending; await Promise.resolve(); clock.tick(10000);
  assert.equal(calls.filter((c) => c.id).length, 0, "skip retires the pending load");
  a.play(["Welcome", "unknown career detail", "Let's go racing"], 5000, true);
  await Promise.resolve(); clock.tick(0);
  let spoken = calls.filter((c) => c.id);
  assert.equal(spoken[0].id, "bella");
  assert.equal(spoken[0].o.fx, "announcer");
  spoken[0].o.onEnd(); clock.tick(250); clock.tick(3150);
  spoken = calls.filter((c) => c.id);
  assert.deepEqual(spoken.map((c) => c.text), ["Welcome", "Let's go racing"]);
  assert.ok(spoken.every((c) => c.id === "bella"));
  a.stop(); assert.equal(a.speaking(), false);
});

function recordedLifecycle() {
  const clock = fakeClock(), spoken = [], pending = [], stops = [];
  const document = { hidden: false };
  const G = { soundOn: true, paused: false, radio: { recordedVoice: () => "bella", volume: () => 0.8, pack: {
    load: () => new Promise((resolve, reject) => pending.push({ resolve, reject })),
    stop: (channel) => stops.push(channel), plan: () => ({ secs: 1 }),
    speak: (_id, text, options) => { spoken.push({ text, options }); return true; },
  } } };
  const sb = vm.createContext({ RadioVoice: GATE, Promise, Date: clock.Date, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout, document });
  vm.runInContext(read("js/audio/announcer-recorded.js"), sb, { filename: absSrc("js/audio/announcer-recorded.js") });
  return { a: sb.RecordedAnnouncer.create(G), clock, spoken, pending, stops, G, document };
}

// Real caption consumer + a controllable recorded scheduler: accepting a line
// is not playback, because the pack can still abandon its pending decode.
function recordedCaptions() {
  const clock = fakeClock(), spoken = [], parts = { who: { textContent: "" }, text: { textContent: "" } };
  const loading = { hidden: true, querySelector: (s) => s === ".ld-caption-who" ? parts.who : parts.text };
  const document = { hidden: false, readyState: "complete", addEventListener() {},
    documentElement: { dataset: {}, style: { setProperty() {} }, removeAttribute() {} },
    getElementById: (id) => id === "ld-caption" ? loading : null };
  const b = load({ clock, document });
  b.context.GameStore = { store: b.G.store };
  seedDom(b.context);   // captions.js reads mode through Dom.oneOf at eval
  vm.runInContext(read("js/ui/captions.js"), b.context, { filename: absSrc("js/ui/captions.js") });
  const captions = vm.runInContext("Captions", b.context);
  const emitted = [];
  captions._test.onEmit((rec) => emitted.push(rec));   // the test-only emission seam (#12511)
  let volume = 0.8, recorded = true, accepts = true;
  const pack = { stop() {}, load: () => Promise.resolve(true), plan: () => ({ secs: 1 }),
    speak(_id, text, options) { spoken.push({ text, options, accepted: accepts }); return accepts; } };
  b.G.radio = { stop() {}, announcerPackOn: () => recorded, recordedVoice: () => "bella",
    volume: () => volume, pack };
  const a = vm.runInContext("RecordedAnnouncer", b.context).create(b.G);
  return { ...b, a, ann: b.A.create(b.G), clock, spoken, pack, captions, emitted, loading, parts, document,
    setVolume: (v) => { volume = v; }, setRecorded: (v) => { recorded = v; },
    setAccepts: (v) => { accepts = v; } };
}

test("recorded captions start with scheduled speech, once, using its actual adapted text and ANNOUNCER speaker", async () => {
  const f = recordedCaptions();
  f.pack.plan = (_id, text) => /unknown|19 laps/.test(text) ? null : { secs: 1 };
  f.a.play(["unknown story", "the sprint. 19 laps, let's go racing"], 0, false);
  await Promise.resolve(); f.clock.tick(0);
  assert.equal(f.spoken.length, 1, "unsupported copy stays written, not synthesized");
  assert.equal(f.emitted.length, 0, "accepted pending audio is not yet captioned");
  const row = f.spoken[0];
  assert.equal(row.text, "the sprint, let's go racing");
  row.options.onStart(); row.options.onStart();
  assert.equal(f.emitted.length, 1, "duplicate start notification cannot duplicate a caption");
  assert.equal(f.emitted[0].text, row.text);
  assert.equal(f.emitted[0].who, "ANNOUNCER");
  assert.equal(f.parts.who.textContent, "ANNOUNCER");
  assert.equal(f.parts.text.textContent, row.text);
  assert.equal(f.loading.hidden, false);
});

// #16214 m1: SOUND off with captions ON is a player who reads the announcer. speak() refused before any caption path.
for (const source of ["device voice", "recorded pack"]) {
  test(`SOUND off, CAPTIONS on: every line is captioned in turn and nothing is voiced (${source}, #16214 m1)`, () => {
    const f = recordedCaptions(), ducks = [];
    f.setRecorded(source === "recorded pack");
    f.context.GameAudio = { setRadioDuck: (on) => ducks.push(on) };
    f.G.soundOn = false;
    const want = Array.from(f.A.script(info(), 24000), (l) => f.RV.speakable(l));
    assert.equal(f.ann.play(info(), 24000), true);
    assert.deepEqual(f.emitted.map((r) => r.text), want.slice(0, 1), "one line at a time, not the script at once");
    assert.equal(f.loading.hidden, false);
    assert.equal(f.ann.speaking(), true, "a read is in progress");
    f.clock.tick(23000);
    assert.deepEqual(f.emitted.map((r) => r.text), want, "the whole script, in order, before the flyby ends");
    assert.equal(f.parts.text.textContent, want.at(-1));
    f.clock.tick(1000);
    assert.deepEqual([f.loading.hidden, f.ann.speaking()], [true, false], "a finished read clears its caption");
    assert.equal(f.emitted.length, want.length, "nothing repeats");
    assert.deepEqual([f.spoken.length, f.synth.calls.filter((c) => c.m === "speak").length, ducks.filter(Boolean).length], [0, 0, 0], "no clip, no synth, no duck");
  });
}

test("SOUND off: the results read is handed to Captions too; SPOKEN ONLY, captions OFF, a hidden tab, the ANNOUNCER switch and TEST stay silent (#16214 m1)", () => {
  const run = (set, start = (f) => f.ann.play(info(), 24000)) => {
    const f = recordedCaptions();
    f.setRecorded(false); f.G.soundOn = false;
    set(f); start(f); f.clock.tick(30000);
    assert.equal(f.ann.speaking(), false);
    return f.emitted.length;
  };
  const order = [{ name: "Lando Norris", isPlayer: true, finPos: 1, gridPos: 2, finishT: 100, lap: 5, best: 80 }, { name: "Max Verstappen", finPos: 2, finishT: 103, lap: 5, best: 81 }];
  assert.ok(run(() => {}, (f) => f.ann.wrapUp(order, info())) > 0, "wrap-up");
  assert.equal(run((f) => f.captions.setMode("spoken")), 0, "SPOKEN ONLY: nothing was spoken");
  assert.equal(run((f) => f.captions.setMode("off")), 0, "captions OFF");
  assert.equal(run((f) => { f.document.hidden = true; }), 0, "hidden tab");
  assert.equal(run((f) => f.ann.setEnabled(false)), 0, "ANNOUNCER off");
  assert.equal(run(() => {}, (f) => { assert.equal(f.ann.sample(), false); assert.equal(f.ann.preview(info()), false); }), 0, "TEST and PLAY are auditions");
});

test("SOUND off, CAPTIONS on: readMs gives the flyby the read's length; captions off or SPOKEN ONLY need none (#16214 m1)", () => {
  for (const recorded of [false, true]) {
    const f = recordedCaptions();
    f.setRecorded(false);
    const voiced = f.ann.readMs(info());
    f.setRecorded(recorded); f.G.soundOn = false;
    assert.ok(voiced > 0);
    assert.equal(f.ann.readMs(info()), voiced, "the text runs on the device voice's clock, pack or not");
    for (const mode of ["off", "spoken"]) {
      f.captions.setMode(mode);
      assert.equal(f.ann.readMs(info()), 0, mode);
      assert.equal(f.ann.play(info(), 24000), false, mode + ": no invisible read holds the channel");
    }
  }
});

// Each caption's time on the fake clock, for a script long enough to pace.
function mutedRead(start, stored = {}) {
  const f = recordedCaptions(), at = [], t0 = f.clock.now();
  for (const [k, v] of Object.entries(stored)) f.saved.set(k, v);
  f.setRecorded(false); f.G.soundOn = false;
  f.captions._test.onEmit((rec) => at.push([f.clock.now() - t0, rec.text]));
  start(f);
  return { f, at };
}

test("SOUND off: captions keep the voice's pace and ANNOUNCER RATE, and the cue lands on the cut (#16214 m1)", () => {
  for (const rate of [0.8, 1.3]) {
    const { f, at } = mutedRead((r) => { r.G.radio.tuneFor = () => ({ rate }); r.ann.play(info(), 60000); });
    f.clock.tick(59999);
    const ms = (t) => f.RV.estimate(t, rate) * 1000;
    assert.ok(at.length > 3);
    for (let i = 1; i < at.length - 1; i++) assert.ok(Math.abs(at[i][0] - at[i - 1][0] - ms(at[i - 1][1]) - 250) < 1, `line ${i} at rate ${rate}`);
    assert.ok(Math.abs(at.at(-1)[0] - (60000 - ms(at.at(-1)[1]) - 600)) < 2, `the cue ends 600 ms before the flyby does, at rate ${rate}`);
  }
});

test("SOUND off: a second read replaces the first and outlives its budget; a short budget cuts (#16214 m1)", () => {
  const { f, at } = mutedRead((r) => r.ann.play(info(), 24000));
  f.clock.tick(10000);
  at.length = 0;
  f.ann.play(info(), 24000);
  f.clock.tick(23999);
  assert.deepEqual(at.map((r) => r[1]), Array.from(f.A.script(info(), 24000), (l) => f.RV.speakable(l)), "the whole second script, and nothing of the first");
  const cut = mutedRead((r) => r.ann.play(info(), 1000));
  cut.f.clock.tick(1000);
  assert.deepEqual([cut.at.length, cut.f.loading.hidden, cut.f.ann.speaking()], [1, true, false], "the flyby's end ends the text");
});

test("SOUND off: a results read that ends early clears its caption, and its last line is not held (#16214 m1)", () => {
  const { f, at } = mutedRead((r) => r.ann.wrapUp([{ name: "Lando Norris", isPlayer: true, finPos: 1, gridPos: 2, finishT: 100, lap: 5, best: 80 }], info()));
  f.clock.tick(15000);
  const [t, last] = at.at(-1);
  assert.ok(t + f.RV.estimate(last, 1) * 1000 < 14000, "precondition: it ends inside its 16 s");
  assert.deepEqual([f.loading.hidden, f.ann.speaking()], [true, false]);
});

test("SOUND off: VOICE VOLUME 0 does not take the read's length away (#16214 m1)", () => {
  const { f } = mutedRead(() => {}, { volRadio: 0 });
  assert.ok(f.ann.readMs(info()) > 0);
});

test("SOUND off with a voice pack chosen: a real race is captioned in full lines, not the pack's clips (#16214 m1)", () => {
  const read = (pack) => { const { f, at } = mutedRead((r) => { r.setRecorded(pack); r.ann.play(bakuJoin(), 0); }); f.clock.tick(120000); return at.map((r) => r[1]); };
  const full = read(false);
  assert.ok(full.length > 3);
  assert.deepEqual(read(true), full);
});

test("a flyby stretched to readMs drops no line of the read (#16214 m1)", () => {
  const { A: An, G } = load(), a = An.create(G);
  let bad = 0, n = 0;
  for (const name of ["Monza", "Spa-Francorchamps", "Melbourne", "Suzuka"]) for (let turns = 8; turns < 28; turns++) {
    const i = Object.assign(bakuJoin(), { turns, relief: 40 });
    i.track = Object.assign({}, i.track, { name });
    n++; if (a.scriptFor(i, a.readMs(i)).length !== a.scriptFor(i, 0).length) bad++;
  }
  assert.equal(bad, 0, `${bad} of ${n} reads lost a line to a budget of their own length`);
});

test("SOUND off: stop() ends a captions-only read where it stands (#16214 m1)", () => {
  const f = recordedCaptions();
  f.setRecorded(false); f.G.soundOn = false;
  f.ann.play(info(), 24000);
  f.ann.stop();
  f.clock.tick(30000);
  assert.deepEqual([f.emitted.length, f.loading.hidden, f.ann.speaking()], [1, true, false]);
});

// #16424 m2: three ways a read cannot be voiced. With captions ON it runs as text, or on the device voice when a pack fails.
const settle = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
const scriptOf = (f, budget) => Array.from(f.A.script(info(), budget), (l) => f.RV.speakable(l));
for (const [how, load] of [["resolves false", () => Promise.resolve(false)], ["rejects", () => Promise.reject(new Error("offline"))]]) {
  test(`a voice pack that ${how}: the device voice reads the whole script, in the budget that is left (#16424 m2)`, async () => {
    const f = recordedCaptions();
    let go;
    f.pack.load = () => new Promise((r) => { go = r; }).then(load);
    assert.equal(f.ann.play(info(), 24000), true);
    f.clock.tick(4000); go(); await settle();
    const want = scriptOf(f, 20000);
    assert.deepEqual(spoken(f.synth), want.slice(0, 1), "from the first line");
    for (let i = 1; i < want.length - 1; i++) { f.clock.tick(100); finishLine(f.synth); }
    assert.deepEqual(spoken(f.synth), want.slice(0, -1));
    finishLine(f.synth);
    f.clock.tick(24000 - 4000 - 100 * (want.length - 2) - 1);
    assert.deepEqual(spoken(f.synth), want, "fitted to 20 s, not the full 24");
    assert.equal(f.ann.speaking(), true);
    f.clock.tick(1);
    assert.equal(f.ann.speaking(), false, "the flyby's end still ends it");
    assert.deepEqual(f.emitted.map((r) => r.text), want, "and each line is captioned");
  });
}

// A device with no speechSynthesis, and a pack that may or may not be there.
function noSynth(pack) {
  const f = recordedCaptions();
  f.context.window.speechSynthesis = undefined; f.context.window.SpeechSynthesisUtterance = undefined;
  if (pack) f.pack.load = pack; else { f.G.radio.pack = null; f.setRecorded(false); }
  f.ann = f.A.create(f.G);
  return f;
}

test("a pack that does not load on a device with no speech: the whole read is captioned (#16424 m2)", async () => {
  for (const start of [(f) => f.ann.play(info(), 24000), (f) => f.ann.wrapUp([{ name: "Lando Norris", finPos: 1, finishT: 100, lap: 5, best: 80 }], info())]) {
    const f = noSynth(() => Promise.resolve(false));
    assert.equal(start(f), true);
    await settle(); f.clock.tick(30000);
    assert.ok(f.emitted.length > 1, "every line, not none");
    assert.deepEqual([f.loading.hidden, f.ann.speaking(), f.spoken.length], [true, false, 0]);
  }
  const quiet = noSynth(() => Promise.resolve(false));
  quiet.captions.setMode("spoken");
  quiet.ann.play(info(), 24000); await settle(); quiet.clock.tick(30000);
  assert.equal(quiet.emitted.length, 0, "SPOKEN ONLY: nothing was spoken");
});

test("each kind of read hands Captions the results sheet: device voice, pack, text only (#16424 m1)", async () => {
  for (const kind of ["device voice", "recorded pack", "text only"]) {
    const f = recordedCaptions();
    let asked = 0;
    f.G.els = { results: { get hidden() { asked++; return true; } } };   // a closed sheet: the line goes on to the loading card
    f.setRecorded(kind === "recorded pack");
    if (kind === "text only") f.G.soundOn = false;
    f.ann.play(info(), 24000);
    await settle(); f.clock.tick(0);
    if (kind === "recorded pack") f.spoken[0].options.onStart();
    if (kind === "device voice") finishLine(f.synth);
    assert.ok(f.emitted.length > 0, kind);
    assert.equal(asked, f.emitted.length, kind + ": every line asks the sheet");
  }
});

test("a read stopped or replaced while the pack loads starts no fallback (#16424 m2)", async () => {
  for (const load of [() => Promise.resolve(false), () => Promise.reject(new Error("offline"))]) {
    const f = recordedCaptions();
    f.pack.load = load;
    f.ann.play(info(), 24000); f.ann.stop();
    await settle(); f.clock.tick(30000);
    assert.deepEqual([f.emitted.length, spoken(f.synth).length, f.ann.speaking()], [0, 0, false], "stopped");
    f.ann.play(info(), 24000); f.ann.play(info(), 24000);
    await settle();
    assert.equal(spoken(f.synth).length, 1, "only the newer read falls back");
  }
});

test("VOICE VOLUME 0 with SOUND on and captions ON: the read runs as text, device voice or pack (#16424 m2)", async () => {
  for (const recorded of [false, true]) {
    const f = recordedCaptions();
    f.setRecorded(recorded); f.setVolume(0); f.saved.set("volRadio", 0);
    const want = scriptOf(f, 24000);
    assert.ok(f.ann.readMs(info()) > 0, "the flyby gets its length");
    assert.equal(f.ann.play(info(), 24000), true);
    await settle(); f.clock.tick(24000);
    assert.deepEqual(f.emitted.map((r) => r.text), want);
    assert.deepEqual([f.spoken.length, spoken(f.synth).length], [0, 0], "nothing is voiced");
    f.emitted.length = 0;
    for (const mode of ["spoken", "off"]) {
      f.captions.setMode(mode);
      assert.equal(f.ann.readMs(info()), 0, mode);
      f.ann.play(info(), 24000); await settle(); f.clock.tick(24000);
    }
    f.captions.setMode("on");
    f.ann.preview(info()); f.ann.sample(); await settle(); f.clock.tick(24000);
    assert.deepEqual([f.emitted.length, f.spoken.length, spoken(f.synth).length], [0, 0, 0], "and PLAY and TEST are for the ear");
  }
});

test("no speech on the device and no pack: captions ON still runs the read; the voice row stays unavailable (#16424 m2)", () => {
  const f = noSynth(null);
  assert.equal(f.ann.available(), false, "settings still say there is no voice");
  const want = scriptOf(f, 24000);
  assert.equal(f.ann.play(info(), 24000), true);
  f.clock.tick(24000);
  assert.deepEqual(f.emitted.map((r) => r.text), want);
  assert.equal(f.ann.sample(), false);
  f.captions.setMode("off");
  assert.equal(f.ann.play(info(), 24000), false);
  assert.equal(f.ann.readMs(info()), 0);
});

test("recorded closing captions wait for the reserved audio cue and stale callbacks cannot caption a replacement", async () => {
  const f = recordedCaptions();
  f.a.play(["opening", "closing"], 5000, true);
  await Promise.resolve(); f.clock.tick(0);
  const first = f.spoken[0]; first.options.onStart(); first.options.onEnd();
  f.clock.tick(3399);
  assert.equal(f.spoken.length, 1);
  assert.equal(f.emitted.length, 1);
  f.clock.tick(1);
  const last = f.spoken[1];
  assert.equal(last.text, "closing");
  assert.equal(f.emitted.length, 1, "caption waits through decode too");
  f.a.play(["replacement"], 0, false);
  await Promise.resolve(); f.clock.tick(0);
  last.options.onStart();
  assert.equal(f.emitted.length, 1, "old generation must not caption");
  f.spoken[2].options.onStart();
  assert.equal(f.emitted.at(-1).text, "replacement");
});

test("recorded caption feed respects caption preference, unavailable playback and audio lifecycle gates", async (t) => {
  for (const state of ["captions-off", "sound-off", "volume-zero", "volume-zero-during-decode", "hidden", "paused", "rejected", "stopped"]) {
    await t.test(state, async () => {
      const f = recordedCaptions();
      if (state === "captions-off") f.captions.setMode("off");
      if (state === "sound-off") f.G.soundOn = false;
      if (state === "volume-zero") f.setVolume(0);
      if (state === "hidden") f.document.hidden = true;
      if (state === "paused") f.G.paused = true;
      if (state === "rejected") f.setAccepts(false);
      f.a.play(["welcome"], 0, false);
      await Promise.resolve(); f.clock.tick(0);
      if (state === "stopped") f.a.stop();
      if (state === "volume-zero-during-decode") f.setVolume(0);
      if (f.spoken[0]?.accepted) f.spoken[0].options.onStart();
      assert.equal(f.emitted.length, 0);
      assert.equal(f.loading.hidden, true);
      if (["sound-off", "volume-zero", "hidden", "paused"].includes(state)) assert.equal(f.spoken.length, 0);
    });
  }
});

test("recorded selection never double-captions through TTS, while selecting synthesized speech keeps its existing feed", async () => {
  const f = recordedCaptions();
  f.ann.sample(); await Promise.resolve(); f.clock.tick(0);
  assert.equal(spoken(f.synth).length, 0);
  f.spoken[0].options.onStart();
  assert.equal(f.emitted.length, 1);
  f.ann.stop(); f.setRecorded(false);
  f.ann.sample();
  assert.equal(spoken(f.synth).length, 1);
  assert.equal(f.emitted.length, 2, "one caption per selected speech path");
  assert.equal(f.emitted[1].text, spoken(f.synth)[0]);
});

test("recorded preview aborts release ownership at every asynchronous gate", async (t) => {
  for (const state of ["paused", "hidden", "muted"]) {
    for (const stage of ["load", "rejection", "timer", "decode", "end"]) {
      await t.test(`${state} during ${stage}`, async () => {
        const { a, clock, spoken, pending, stops, G, document } = recordedLifecycle();
        a.play(["first", "second"], 0, false);
        if (!["load", "rejection"].includes(stage)) {
          pending[0].resolve(true); await Promise.resolve();
          if (stage !== "timer") clock.tick(0);
        }
        if (state === "paused") G.paused = true;
        else if (state === "hidden") document.hidden = true;
        else G.soundOn = false;
        const before = spoken.length;
        if (stage === "load") pending[0].resolve(true);
        else if (stage === "rejection") pending[0].reject(new Error("load failed"));
        else if (stage === "decode") assert.equal(spoken[0].options.valid(), false);
        else if (stage === "end") spoken[0].options.onEnd();
        await Promise.resolve(); await Promise.resolve(); clock.tick(0);
        assert.equal(a.speaking(), false, "an aborted unbudgeted preview releases its ownership");
        assert.deepEqual(stops, ["intro", "intro"], "abort stops the owned channel once");
        G.paused = false; document.hidden = false; G.soundOn = true;
        clock.tick(10000);
        assert.equal(spoken.length, before, "resume cannot restart the abandoned read");
        a.play(["replacement"], 0, false);
        pending[1].resolve(true); await Promise.resolve(); clock.tick(0);
        assert.equal(spoken.at(-1).text, "replacement");
        spoken.at(-1).options.onEnd(); clock.tick(250);
        assert.equal(a.speaking(), false, "a subsequent preview completes normally");
      });
    }
  }
});

test("stale recorded callbacks cannot release a replacement preview", async (t) => {
  for (const stage of ["load", "rejection", "decode", "end"]) {
    await t.test(stage, async () => {
      const { a, clock, spoken, pending, stops, G } = recordedLifecycle();
      a.play(["old"], 0, false);
      if (["decode", "end"].includes(stage)) {
        pending[0].resolve(true); await Promise.resolve(); clock.tick(0);
      }
      const old = spoken[0];
      a.play(["replacement"], 0, false);
      pending[1].resolve(true); await Promise.resolve(); clock.tick(0);
      const current = spoken.at(-1), count = spoken.length, stopCount = stops.length;
      G.paused = true;
      if (stage === "load") pending[0].resolve(true);
      else if (stage === "rejection") pending[0].reject(new Error("old load failed"));
      else if (stage === "decode") assert.equal(old.options.valid(), false);
      else old.options.onEnd();
      await Promise.resolve(); await Promise.resolve(); clock.tick(1000);
      assert.equal(a.speaking(), true, "only the current generation can release ownership");
      assert.equal(stops.length, stopCount, "old callbacks cannot stop the current channel");
      assert.equal(spoken.length, count, "old callbacks cannot schedule another line");
      G.paused = false; current.options.onEnd(); clock.tick(250);
      assert.equal(a.speaking(), false);
    });
  }
});

function pausedRecordedAudition() {
  const clock = fakeClock(), spoken = [];
  const document = { hidden: false, getElementById: () => null, addEventListener() {} };
  const { A, G } = load({ clock, document });
  G.paused = true;
  G.radio = { announcerPackOn: () => true, recordedVoice: () => "bella", volume: () => 0.8,
    stop() {}, pack: { stop() {}, load: () => Promise.resolve(true), plan: () => ({ secs: 1 }),
      speak: (_id, text, options) => { spoken.push({ text, options }); return true; } } };
  return { ann: A.create(G), G, clock, spoken, document };
}

for (const method of ["preview", "sample"]) {
  test(`explicit recorded ${method} plays while the race is paused`, async () => {
    const f = pausedRecordedAudition();
    f.ann.setEnabled(false); // explicit auditions ignore the automatic-read toggle
    assert.equal(f.ann[method](info()), true);
    await Promise.resolve(); f.clock.tick(0);
    assert.equal(f.spoken.length, 1, "an accepted audition must reach the recorded pack");
    assert.equal(f.spoken[0].options.valid(), true, "decode validity also permits this paused audition");
    f.ann.stop();
    for (const gate of ["sound", "hidden"]) {
      const g = pausedRecordedAudition();
      g.ann[method](info()); await Promise.resolve(); g.clock.tick(0);
      if (gate === "sound") g.G.soundOn = false; else g.document.hidden = true;
      assert.equal(g.spoken[0].options.valid(), false, `${gate} still aborts an explicit audition`);
      assert.equal(g.ann.speaking(), false);
      assert.equal(g.ann[method](info()), false, `${gate} also refuses a new audition`);
    }
  });
}

for (const method of ["play", "wrapUp"]) {
  test(`automatic recorded ${method} still aborts while paused`, async () => {
    const f = pausedRecordedAudition();
    if (method === "play") f.ann.play(info(), 10000);
    else f.ann.wrapUp([{ name: "Lando Norris", finishT: 100 }], info());
    await Promise.resolve(); f.clock.tick(0);
    assert.equal(f.spoken.length, 0);
    assert.equal(f.ann.speaking(), false);
  });
}

test("recorded introductions reserve the closing cue before adding optional colour", async () => {
  const clock = fakeClock(), calls = [];
  const duration = { welcome: 2, venue: 3, colour: 3, closing: 2 };
  const G = { soundOn: true, radio: { recordedVoice: () => "bella", volume: () => 0.8, pack: {
    load: () => Promise.resolve(true), stop() {}, plan: (_id, text) => ({ secs: duration[text] }),
    speak: (_id, text, o) => { calls.push(text); return true; },
  } } };
  const sb = vm.createContext({ RadioVoice: GATE, Promise, Date: clock.Date, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout });
  vm.runInContext(read("js/audio/announcer-recorded.js").replace(/^const\b/gm, "var"), sb, { filename: absSrc("js/audio/announcer-recorded.js") });
  // This fake finishes each clip at its recorded duration, just like WebAudio.
  G.radio.pack.speak = (_id, text, o) => { calls.push(text); clock.setTimeout(o.onEnd, duration[text] * 1000); return true; };
  const a = sb.RecordedAnnouncer.create(G);
  a.play(["welcome", "venue", "colour", "closing"], 10000, true);
  await Promise.resolve(); clock.tick(10000);
  assert.deepEqual(calls, ["welcome", "venue", "closing"], "optional colour cannot consume the lights-out cue's time");
  assert.equal(a.speaking(), false);
});

test("unrecorded numbered sprints and named duels retain a recorded closing cue and its timing", async () => {
  const clock = fakeClock(), calls = [];
  const generic = ["the sprint, flat out from the start. let's go racing.",
    "a duel. just the two of you, and no one else on the road.", "let's go racing."];
  const G = { soundOn: true, radio: { recordedVoice: () => "bella", volume: () => 0.8, pack: {
    ensure() {}, ready: () => true, load: () => Promise.resolve(true), stop() {},
    plan: (_id, text) => generic.includes(text) ? { secs: 2 } : null,
    speak: (_id, text) => { calls.push({ text, at: clock.now() }); return true; },
  } } };
  const sb = vm.createContext({ RadioVoice: GATE, Promise, Date: clock.Date, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout });
  vm.runInContext(read("js/audio/announcer-recorded.js").replace(/^const\b/gm, "var"), sb, { filename: absSrc("js/audio/announcer-recorded.js") });
  const a = sb.RecordedAnnouncer.create(G);
  for (const [i, original] of ["the sprint. 5 laps, flat out from the start. let's go racing.",
    "a duel with senna. just the two of you, and no one else on the road.", "120 laps. let's go racing."].entries()) {
    assert.equal(a.readMs([original]), 2850);
    const start = clock.now(); a.play([original], 5000, true);
    await Promise.resolve(); clock.tick(2400);
    assert.equal(calls.at(-1).text, generic[i]);
    assert.equal(calls.at(-1).at, start + 2400, "the generic closing still lands before the flyby ends");
    a.stop();
  }
});

/** Finish every line as soon as it starts, recording WHEN each one started. */
function readThrough(synth, clock, stepMs, untilMs) {
  const starts = [];
  let seen = 0;
  for (let t = 0; t <= untilMs; t += stepMs) {
    const sp = synth.calls.filter((c) => c.m === "speak");
    // An engine fires each onend ONCE: finish only the lines that just started.
    while (seen < sp.length) { starts.push({ text: sp[seen].text, at: clock.now() }); seen++; finishLine(synth); }
    clock.tick(stepMs);
  }
  return starts;
}

test("play() holds the LAST line so it finishes ~600 ms before the flyby's budget ends", () => {
  const clock = fakeClock();
  const { A: An, RV, G, synth } = load({ clock });
  const t0 = clock.now();
  const budget = 24000;
  assert.equal(An.create(G).play(info(), budget), true);
  const starts = readThrough(synth, clock, 50, budget);
  assert.ok(starts.length >= 3, "the whole script was read: " + starts.length);
  const last = starts.at(-1);
  assert.match(last.text, /racing/i, "the held line is the session cue");
  // Every earlier line went straight through: each one is spoken the moment
  // the one before it ends (one 50 ms step here), not spread across the gap.
  for (let k = 1; k < starts.length - 1; k++) {
    assert.ok(starts[k].at - starts[k - 1].at <= 50, `line ${k} was delayed: ${JSON.stringify(starts)}`);
  }
  const est = An.seconds(last.text, RV.TONE.announcer.rate) * 1000;
  const want = t0 + budget - est - 600;
  assert.ok(Math.abs(last.at - want) <= 50,
    `last line started at +${last.at - t0} ms, want +${Math.round(want - t0)} ms (budget ${budget}, est ${Math.round(est)})`);
  assert.ok(last.at - starts.at(-2).at > 1000, "…which is a real hold, not the chain's own pace");
});

test("the hold never makes the read LATER than the chain would reach the last line anyway", () => {
  // A budget the script already fills: the target is in the past by the time
  // the chain gets there, so the cue follows its predecessor immediately.
  const clock = fakeClock();
  const { A: An, G, synth } = load({ clock });
  An.create(G).play(info(), 1500);
  const starts = readThrough(synth, clock, 50, 1400);
  assert.ok(starts.length >= 2, JSON.stringify(starts));
  for (let k = 1; k < starts.length; k++) assert.ok(starts[k].at - starts[k - 1].at <= 50, JSON.stringify(starts));
});

test("preview() is NOT held — the editor's PLAY reads straight through", () => {
  const clock = fakeClock();
  const { A: An, G, synth } = load({ clock });
  An.create(G).preview(info());
  const starts = readThrough(synth, clock, 50, 2000);
  assert.match(starts.at(-1).text, /racing/i);
  for (let k = 1; k < starts.length; k++) assert.ok(starts[k].at - starts[k - 1].at <= 50, JSON.stringify(starts));
});

test("a stop() during the hold means the held line is never spoken", () => {
  const clock = fakeClock();
  const { A: An, G, synth } = load({ clock });
  const ann = An.create(G);
  ann.play(info(), 24000);
  readThrough(synth, clock, 50, 3000);          // through every line but the held one
  const before = spoken(synth).length;
  assert.ok(!/racing/i.test(spoken(synth).at(-1)), "still holding the cue at +3 s");
  ann.stop();
  clock.tick(30000);
  assert.equal(spoken(synth).length, before, "the skip that ended the flyby ended the held cue too");
});

/* ── THE STORY AND THE WRAP-UP ──────────────────────────────────────────────
 * The same circuit read the same paragraph every visit. `info.story` carries
 * what makes THIS race different — the seat, the championship, the target, the
 * forecast — and every row it adds sits BELOW the must-keeps, so a squeezed
 * budget drops the story before the welcome, the venue or the lights cue. */

const STORY = {
  driver: "Lando Norris", team: "McLaren", mate: "Oscar Piastri",
  champ: { round: 4, rounds: 24, leader: "Max Verstappen", youPos: 3, gap: 18 },
  goal: "Finish P5 or better in the championship",
  forecast: { to: "rain", inS: 300 },
};

test("the story reads the seat, the championship, the target and the forecast — before the lights cue", () => {
  const lines = A.script(info({ story: STORY }));
  const all = lines.join(" ");
  assert.match(all, /Lando Norris for McLaren, with Piastri in the sister car\./);
  assert.match(all, /Round 5 of 24\. Verstappen leads the championship; you are 3rd, 18 points back\./);
  assert.match(all, /The target this season: finish P5 or better in the championship\./);
  assert.match(all, /Rain is on the way, in about 5 minutes\./);
  assert.match(lines.at(-1), /Let's go racing\.$/, "the session cue stays last");
  for (const l of lines) {
    assert.match(l, /\.$|!$/, `"${l}" is not a sentence`);
    assert.doesNotMatch(l, /undefined|NaN|\[object/);
  }
});

test("leading the championship, and the final round, read as themselves", () => {
  const lead = A.script(info({ story: { champ: { round: 9, rounds: 10, leader: "Lando Norris", youPos: 1, gap: 7 } } })).join(" ");
  assert.match(lead, /The final round, and you lead the championship by 7 points\./);
  const chase = A.script(info({ story: { champ: { round: 9, rounds: 10, leader: "Max Verstappen", youPos: 2, gap: 12 } } })).join(" ");
  assert.match(chase, /It all comes down to this\./);
  // Before a single round is scored there is no championship to talk about.
  const r1 = A.script(info({ story: { champ: { round: 0, rounds: 24, leader: "Max Verstappen", youPos: 1, gap: 0 } } })).join(" ");
  assert.doesNotMatch(r1, /championship/);
});

test("a forecast that matches the current weather says nothing; dry race, no rain words", () => {
  const same = A.script(info({ weather: "rain", story: { forecast: { to: "rain", inS: 200 } } })).join(" ");
  assert.doesNotMatch(same, /on the way/);
  const dry = A.script(info({ story: { driver: "Lando Norris", team: "McLaren" } })).join(" ");
  assert.doesNotMatch(dry, /rain|wet|fog/i);
});

test("#10269 m2 the rain ETA counts to the road's wetIn, not the arc's whole length", () => {
  // A 300 s dry→rain arc turns the road inter-wet at 83 s (the hunter's VM run):
  // the engineer says ~1.5 min, so the announcer must not say 5.
  const sky = (over, plan = { to: "rain", dur: 300 }) => {
    const b = load();
    Object.assign(b.G, { raceChangeable: true, wxArcPlan: plan, wxArc: { previewArc: () => Object.assign({ from: "dry", t: 0 }, plan, over) } });
    return b.A.create(b.G).scriptFor(info()).find((l) => l.includes(", in about ")) || null;
  };
  const mins = Math.round(83 / 60);
  assert.equal(sky({ wetIn: 83 }), `Rain is on the way, in about ${mins} ${mins === 1 ? "minute" : "minutes"}.`);
  assert.equal(sky({ wetIn: null }), null, "a shower that never wets the road promises no rain");
  assert.equal(sky({ wetIn: 83, dur: 240 }), null, "a preview that is not the cached plan (a host's) says nothing");
  // A non-rain target keeps the arc's length: there is no wetIn to count to.
  assert.equal(sky({}, { to: "overcast", dur: 300 }), "Cloud is rolling in, in about 5 minutes.");
  // #15545: a change that starts late is that much further away, whatever it brings.
  assert.equal(sky({ wetIn: 83, start: 1500 }), "Rain is on the way, in about 26 minutes.");
  assert.equal(sky({ start: 1500 }, { to: "overcast", dur: 300 }), "Cloud is rolling in, in about 30 minutes.");
  assert.equal(sky({ dur: 240 }, { to: "overcast", dur: 300 }), null, "a host's plan: its start is not in this preview");
});

test("the story never displaces a must-keep: at a 1 ms budget the same three lines survive", () => {
  const kept = A.script(info({ story: STORY }), 1, 0.92);
  assert.deepEqual(JSON.parse(JSON.stringify(kept.map((l) => l.split(" ")[0]))), ["Welcome", "This", "12"]);
  for (const r of A.storyRows(STORY, {})) assert.ok(r.prio >= 1, `"${r.text}" is priority ${r.prio}`);
});

test("a sprint states the sprint distance, and still ends on the lights cue", () => {
  const lines = A.script(info({ laps: 8, sprint: true }));
  assert.match(lines.at(-1), /^The sprint\. 8 laps, flat out from the start\. Let's go racing\.$/);
});

test("the venue line rotates between visits and always opens 'This is'", () => {
  const seen = new Set();
  for (let v = 0; v < 3; v++) {
    const venue = A.script(info({ variant: v }))[1];
    assert.match(venue, /^This is /);
    assert.match(venue, /Monza/); assert.match(venue, /Italian Grand Prix/);
    seen.add(venue);
  }
  assert.equal(seen.size, 3);
});

test("the wrap-up names the winner, the margin, your race against your grid slot, and the fastest lap", () => {
  const lines = A.wrapRows({
    event: "the Italian GP", n: 20,
    winner: { name: "Fernando Alonso" }, second: "Esteban Ocon", margin: 1.234,
    you: { pos: 6, grid: 12, dnf: false }, fastest: { name: "Oscar Piastri", time: 81.456, you: false },
  });
  assert.deepEqual(JSON.parse(JSON.stringify(lines)), [
    "Fernando Alonso wins the Italian Grand Prix, 1.2 seconds ahead of Ocon.",
    "You finish 6th, up 6 places from 12th on the grid.",
    "Fastest lap to Piastri, a 1 21.5.",
  ]);
  const won = A.wrapRows({ event: "the Italian GP", n: 20, winner: { name: "Lando Norris" }, margin: 3.1, you: { pos: 1, grid: 4 } });
  assert.equal(won[0], "And you win the Italian Grand Prix, 3.1 seconds clear.");
  const podium = A.wrapRows({ event: "", n: 20, winner: { name: "Max Verstappen" }, you: { pos: 3, grid: 3 } });
  assert.equal(podium[1], "A podium for you, 3rd.");
  const out = A.wrapRows({ event: "", n: 20, winner: { name: "Max Verstappen" }, you: { pos: 0, dnf: true } });
  assert.match(out[1], /retirement/);
  const { RV } = load();
  for (const l of lines.concat(won, podium, out)) {
    assert.ok(RV.estimate(RV.speakable(l), 0.92) < 14, `"${l}" is too long for one utterance`);
  }
});

test("a photo-finish margin is read as a tenth, never '0.0 seconds'", () => {
  const txt = A.wrapRows({ event: "the British Grand Prix", n: 20, winner: { name: "Max Verstappen" },
    second: "Lando Norris", margin: 0.04, you: { pos: 5, grid: 5 } }).join(" ");
  assert.doesNotMatch(txt, /0\.0 seconds/);
  assert.match(txt, /0\.1 seconds ahead of Norris/);
});

test("a margin that rounds up to ten is read as '10', never '10.0 seconds'", () => {
  const txt = A.wrapRows({ event: "the British Grand Prix", n: 20, winner: { name: "Max Verstappen" },
    second: "Lando Norris", margin: 9.96, you: { pos: 5, grid: 5 } }).join(" ");
  assert.doesNotMatch(txt, /10\.0/);
  assert.match(txt, /10 seconds ahead of Norris/);
  assert.match(A.wrapRows({ event: "x", n: 20, winner: { name: "Max Verstappen" }, second: "Lando Norris", margin: 9.94,
    you: { pos: 5, grid: 5 } }).join(" "), /9\.9 seconds ahead/);
});

for (const retired of [false, true]) {
  test(`the public wrap-up reports player disqualification instead of a finish or retirement (retired=${retired})`, () => {
    const { A: An, G, synth } = load();
    const ann = An.create(G);
    const winner = { name: "Lando Norris", finishT: 100, lap: 5, finPos: 1, best: 80 };
    const you = { name: "Oscar Piastri", isPlayer: true, dsq: "two dry compounds not used", retired,
      finishT: 104, lap: 5, finPos: 2, gridPos: 7, best: 79 };
    // endRace appends DSQ rows and still assigns finPos; dsq does not imply retired.
    ann.wrapUp([winner, you], info());
    for (let i = 0; i < 8; i++) finishLine(synth);
    const text = spoken(synth).join(" ");
    assert.match(text, /you have been disqualified/i);
    assert.doesNotMatch(text, /you finish|podium|up 5 places|retirement|fastest lap to you/i);
    assert.doesNotMatch(text, /seconds ahead of piastri/i, "DSQ is not a classified runner-up");
    ann.stop();
  });
}

// #14562: LAST OUT flags an eliminated car retired, but classifies it.
for (const [dnf, classified, placed] of [["eliminated", true, true], ["engine", true, false], ["eliminated", false, false]]) {
  test(`the public wrap-up reads a LAST OUT elimination as its place (dnf=${dnf}, classified=${classified})`, () => {
    const { A: An, G, synth, context: ctx } = load();
    vm.runInContext(read("js/ui/results-story.js"), ctx, { filename: absSrc("js/ui/results-story.js") });
    const ann = An.create(G);
    const winner = { name: "Lando Norris", lap: 5, finPos: 1, best: 80 };
    const you = { name: "Oscar Piastri", isPlayer: true, retired: true, dnf, classified, lap: 5, finPos: 2, gridPos: 7 };
    ann.wrapUp([winner, you, { name: "A" }, { name: "B" }], info());
    for (let i = 0; i < 8; i++) finishLine(synth);
    const text = spoken(synth).join(" ");
    assert.equal(/a podium for you, 2nd, up 5 places/i.test(text), placed, text);
    assert.equal(/retirement/i.test(text), !placed, text);
    ann.stop();
  });
}

test("the public wrap-up omits a DSQ runner-up margin when the player wins", () => {
  const { A: An, G, synth } = load();
  const ann = An.create(G);
  const you = { name: "You", isPlayer: true, finishT: 100, lap: 5, finPos: 1 };
  const dsq = { name: "Oscar Piastri", dsq: "real race classification", retired: false, finishT: 104, lap: 5, finPos: 2 };
  ann.wrapUp([you, dsq], info());
  for (let i = 0; i < 8; i++) finishLine(synth);
  assert.match(spoken(synth)[0], /you win/i);
  assert.doesNotMatch(spoken(synth).join(" "), /seconds clear|ahead of/i);
  ann.stop();
});

test("the wrap-up reads the result the stewards gave: a penalty is part of the margin, and a sprint is the sprint", async () => {
  const { A: An, G, synth } = load();
  G.state = "results";
  const a = An.create(G);
  const you = { name: "You", isPlayer: true, finishT: 100, penalty: 5, lap: 13, gridPos: 3, finPos: 1, best: 80 };
  const ver = { name: "Max Verstappen", finishT: 107, penalty: 0, lap: 13, finPos: 2, best: 81 };
  assert.equal(a.wrapUp([you, ver], info({ sprint: true })), true);
  await new Promise((r) => setTimeout(r, 400));
  const text = synth.calls.filter((c) => c.m === "speak").map((c) => c.text).join(" ");
  assert.match(text, /win the sprint, 2\.0 seconds clear/, text);
  assert.doesNotMatch(text, /7\.0|Grand Prix/, text);
});

test("the wrap-up credits the fastest lap among cars that took the flag, never a retired car", async () => {
  const { A: An, G, synth } = load();
  G.state = "results";
  const a = An.create(G);
  const ver = { name: "Max Verstappen", finished: true, finishT: 100, lap: 13, finPos: 1, best: 81 };
  const you = { name: "You", isPlayer: true, finished: true, finishT: 104, lap: 13, gridPos: 3, finPos: 2, best: 80.5 };
  const lec = { name: "Charles Leclerc", retired: true, lap: 9, finPos: 3, best: 79 };
  assert.equal(a.wrapUp([ver, you, lec], info()), true);
  // Lines are queued one utterance at a time: end each as it starts.
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 50));
    for (const c of synth.calls) if (c.m === "speak" && c.u && c.u.onend && !c._ended) { c._ended = true; c.u.onend(); }
  }
  const text = synth.calls.filter((c) => c.m === "speak").map((c) => c.text).join(" ");
  assert.doesNotMatch(text, /fastest lap to leclerc/i, text);
  assert.match(text, /fastest lap to you/i, text);
});

// #10159 V2: speak()'s budget timer outlived a read that ended on its own; its stale stop() at +16 s retired a
// later wrap-up that was still waiting for the radio, so that line was never said.
test("a finished read's budget timer does not stop a later wrap-up waiting on the radio", () => {
  const clock = fakeClock();
  const { A: An, G, synth } = load({ clock });
  G.state = "results";
  const a = An.create(G);
  const ver = { name: "Max Verstappen", finished: true, finishT: 100, lap: 13, finPos: 1, best: 81 };
  const you = { name: "You", isPlayer: true, finished: true, finishT: 104, lap: 13, gridPos: 3, finPos: 2, best: 80.5 };
  const t0 = clock.now();
  assert.equal(a.wrapUp([ver, you], info()), true);
  readThrough(synth, clock, 50, 2000);   // the first read ends on its own, well inside its 16 s budget
  assert.equal(a.speaking(), false, "the first read finished naturally");
  const first = spoken(synth).length;
  assert.ok(first > 0);
  let busy = true;
  G.radio = Object.assign({}, G.radio, { busy: () => busy });
  clock.tick(t0 + 12000 - clock.now());
  assert.equal(a.wrapUp([ver, you], info()), true, "the second wrap-up waits for the radio (go() polls up to 6 s)");
  clock.tick(t0 + 16500 - clock.now());   // past the first read's budget
  busy = false;
  clock.tick(500);
  assert.ok(spoken(synth).length > first, "the waiting wrap-up still speaks once the radio is quiet");
  a.stop();
});

test("the wrap-up credits a fastest lap set by a car still running at the flag", async () => {
  const { A: An, G, synth } = load();
  G.state = "results";
  const a = An.create(G);
  const ver = { name: "Max Verstappen", finished: true, finishT: 100, lap: 13, finPos: 1, best: 81 };
  const you = { name: "You", isPlayer: true, finished: true, finishT: 104, lap: 13, gridPos: 3, finPos: 2, best: 80.5 };
  const lec = { name: "Charles Leclerc", finished: false, lap: 13, finPos: 3, best: 79 };   // 3 s back when the session closed
  assert.equal(a.wrapUp([ver, you, lec], info()), true);
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 50));
    for (const c of synth.calls) if (c.m === "speak" && c.u && c.u.onend && !c._ended) { c._ended = true; c.u.onend(); }
  }
  const text = synth.calls.filter((c) => c.m === "speak").map((c) => c.text).join(" ");
  assert.match(text, /fastest lap to (charles )?leclerc/i, text);
});

test("a flyby with no room before the grid shot plays nothing — a zero budget used to mean 'no limit'", () => {
  const { A: An, G, synth } = load();
  const a = An.create(G);
  assert.equal(a.play(info(), -1), false);
  assert.equal(synth.calls.filter((c) => c.m === "speak").length, 0);
});

// ── A REAL RACE from the Data Hub (js/race/real-race.js intro()) ──────────────
test("a real race says whose car you took and from which lap, and a rolling join is not a grid", () => {
  const real = { title: "2024 Italian Grand Prix", driver: "Charles Leclerc", startLap: 12, realLaps: 53, watch: false, reel: false };
  const join = said(info({ gp: real.title, real, story: { real } }));
  assert.match(join, /You take over Charles Leclerc's car on lap 12 of 53\./, "no timing to read: the plain line");
  assert.match(join, /A rolling start\. The car is yours in a few seconds\.$/, "a mid-race join is a rolling start, not 'N laps'");
  assert.doesNotMatch(join, /12 laps\. Let's go racing/);
  const r1 = { ...real, startLap: 1 };
  const grid = said(info({ real: r1, story: { real: r1 } }));
  assert.match(grid, /You start from Charles Leclerc's grid slot/);
  assert.match(grid, /12 laps\. Let's go racing\.$/, "from lap 1 it is a race of the staged distance");
  const w = { ...real, watch: true, reel: true };
  const watch = said(info({ real: w, story: { real: w } }));
  assert.match(watch, /Your camera follows Charles Leclerc\./);
  assert.match(watch, /The highlights\. Sit back and watch it unfold\.$/);
  assert.doesNotMatch(watch, /You take over|Let's go racing/, "a replay is watched, not raced");
});

test("a real race's story is the script's driver, never the roster seat's name, season or contract", () => {
  const src = read("js/audio/announcer.js");
  const body = src.slice(src.indexOf("function storyFor(info)"), src.indexOf("/** The results screen's read"));
  assert.match(body, /const race = [^;]*&& !info\.real;/, "the seat / championship / goal / forecast rows stand down for a real race");
  assert.match(body, /if \(info\.real\) st\.real = info\.real;/);
});

// THE RACE SO FAR, as RealRace.situation() reads Baku 2026 at lap 40 for Leclerc
// (tests/unit/real-race.test.mjs pins these numbers against the real timing).
const P = (code, name, surname, extra = {}) => ({ code, name, surname, team: "", ...extra });
const BAKU40 = {
  lap: 40, realLaps: 51, toGo: 12, condensed: false, grid: false,
  leader: P("RUS", "George Russell", "Russell"),
  top: [P("RUS", "George Russell", "Russell", { pos: 1, gap: { s: 0, lapsDown: 0 } }), P("VER", "Max Verstappen", "Verstappen", { pos: 2, gap: { s: 0.6, lapsDown: 0 } }),
    P("PIA", "Oscar Piastri", "Piastri", { pos: 3, gap: { s: 2.5, lapsDown: 0 } })],
  running: 16,
  out: [P("STR", "Lance Stroll", "Stroll", { lap: 8 }), P("ALO", "Fernando Alonso", "Alonso", { lap: 21 }), P("ALB", "Alexander Albon", "Albon", { lap: 30 }),
    P("NOR", "Lando Norris", "Norris", { lap: 36 }), P("GAS", "Pierre Gasly", "Gasly", { lap: 36 }), P("COL", "Franco Colapinto", "Colapinto", { lap: 37 })],
  dns: [],
  lead: { changes: [], from: P("RUS", "George Russell", "Russell"), allTheWay: true },
  cautions: [{ kind: "safety car", from: 31, to: 35, now: false }, { kind: "safety car", from: 36, to: 38, now: false }],
  fastest: P("RUS", "George Russell", "Russell", { time: 106.332, lap: 39 }),
  rain: { now: false, since: 0, last: 0 },
  passes: 107,
  you: P("LEC", "Charles Leclerc", "Leclerc", { running: true, gridPos: 2, pos: 5, gap: { s: 3.3, lapsDown: 0 },
    ahead: P("HAD", "Isack Hadjar", "Hadjar", { gap: 0.6 }), behind: P("HAM", "Lewis Hamilton", "Hamilton", { gap: 0.6 }),
    tyre: { compound: "medium", age: 8, used: false }, stops: [31, 36], passesMade: 3, passesLost: 6, best: { time: 107.208, lap: 29 }, penalties: [] }),
  leaderStops: 2,
};
const bakuTrack = { id: "baku", name: "Baku", gp: "Azerbaijan Grand Prix", country: "Azerbaijan", lengthKm: 6.003, night: false };
const bakuJoin = (over = {}) => {
  const real = { title: "2026 Azerbaijan Grand Prix", driver: "Charles Leclerc", startLap: 40, realLaps: 51, watch: false, reel: false, story: BAKU40, ...over };
  return info({ track: bakuTrack, gp: real.title, tod: "day", real, story: { real } });
};

test("a mid-race JUMP IN reads the race as it stands: lap, leader, your place and gap, neighbours, tyres, flags, retirements", () => {
  const lines = A.script(bakuJoin());
  const all = lines.join(" ");
  for (const want of [
    "Lap 40 of 51, and 12 laps to go.",
    "Russell leads, 0.6 seconds clear of Verstappen, with Piastri third.",
    "You take over Charles Leclerc in fifth, 3.3 seconds off the lead, down three places from second on the grid.",
    "Hadjar is 0.6 seconds ahead of you, and Hamilton 0.6 seconds behind.",
    "You are on mediums, 8 laps old, after two stops, on laps 31 and 36.",
    "Two safety cars so far: laps 31 to 35 and laps 36 to 38.",
    "Six cars are already out, Gasly and Colapinto the latest.",
    "Russell has led every lap.",
    "Fastest lap so far: Russell, a 1 46.3, on lap 39.",
    "This car has made three passes so far, and been passed six times.",
    "A rolling start. The car is yours in a few seconds.",
  ]) assert.ok(lines.includes(want), `missing: "${want}"\n${lines.join("\n")}`);
  assert.doesNotMatch(all, /under the lights/, "a daytime Baku is not a night race");
  assert.ok(lines.indexOf("Lap 40 of 51, and 12 laps to go.") < lines.indexOf("A rolling start. The car is yours in a few seconds."));
});

test("the race story outranks the circuit's own lines when the budget is short", () => {
  const full = A.script(bakuJoin());
  const fitted = A.script(bakuJoin(), 24000);
  assert.ok(fitted.length < full.length, "24 s cannot hold all of it");
  for (const keep of ["Welcome to Apex 26.", "You take over Charles Leclerc in fifth, 3.3 seconds off the lead, down three places from second on the grid.",
    "A rolling start. The car is yours in a few seconds."]) assert.ok(fitted.includes(keep), `kept: ${keep}\n${fitted.join("\n")}`);
  // As the budget grows the story arrives in its rank order: your place, the lap, the leader, the cars around you, then what happened.
  const order = ["You take over Charles Leclerc in fifth", "Lap 40 of 51", "Russell leads", "Hadjar is 0.6 seconds ahead", "You are on mediums",
    "Two safety cars so far", "Six cars are already out"];
  const firstAt = (needle) => { for (let ms = 10000; ms <= 90000; ms += 500) if (A.script(bakuJoin(), ms).some((l) => l.startsWith(needle))) return ms; return Infinity; };
  const at = order.map(firstAt);
  for (let i = 1; i < at.length; i++) assert.ok(at[i] >= at[i - 1], `"${order[i]}" (${at[i]} ms) arrives before "${order[i - 1]}" (${at[i - 1]} ms)`);
  assert.ok(at[at.length - 1] <= 60000, `the essentials fit the stretched flyby (LoadingScreen.FLY_MAX_MS, 60 s): ${at.join(", ")}`);
  assert.ok(!fitted.includes("107 passes on track in this race so far."), "the counts go first");
  // The circuit's lore gives way to the race: nothing in the fitted read is a circuit fact the full read ranks below the story.
  const circuitFacts = full.filter((l) => /kilometres|corners/.test(l));
  for (const l of circuitFacts) assert.ok(!fitted.includes(l), `a circuit fact outlived the story: ${l}`);
});

test("a WATCH names the driver where a join says 'you', and a lap-1 join reads the real grid", () => {
  const w = A.script(bakuJoin({ watch: true })).join(" ");
  assert.match(w, /Your camera follows Charles Leclerc, fifth, 3\.3 seconds off the lead, down three places from second on the grid\./);
  assert.match(w, /Hadjar is 0\.6 seconds ahead, and Hamilton 0\.6 seconds behind\./);
  assert.match(w, /Leclerc is on mediums, 8 laps old/);
  assert.doesNotMatch(w, /You take over|\byou\b/i.test(w) ? /You take over/ : /x^/);
  const grid = {
    lap: 1, realLaps: 51, toGo: 51, condensed: false, grid: true, starters: 22, dns: [],
    pole: P("RUS", "George Russell", "Russell"), front: P("LEC", "Charles Leclerc", "Leclerc"),
    you: P("LEC", "Charles Leclerc", "Leclerc", { pos: 2, gridPos: 2, running: true, tyre: { compound: "soft", age: 0, used: false }, ahead: P("RUS", "George Russell", "Russell"), behind: P("PIA", "Oscar Piastri", "Piastri") }),
  };
  const g = A.script(bakuJoin({ startLap: 1, story: grid }));
  for (const want of ["Russell is on pole, with you alongside.", "You start Charles Leclerc's car from second on the grid, on softs.", "22 cars take the start.",
    "Everyone else races it exactly as it really ran."]) assert.ok(g.includes(want), `missing: "${want}"\n${g.join("\n")}`);
  assert.match(g[g.length - 1], /laps\. Let's go racing\.$/);
});

test("recorded readMs only stretches the flyby for covered audio, with a bounded loading fallback", () => {
  const b = load();
  let ready = false;
  const ids = [];
  b.G.radio = { packOn: () => true, recordedVoice: () => "bella", pack: {
    ensure: (id) => ids.push(id), ready: () => ready,
    plan: (_id, text) => text === "welcome to apex 26." ? { secs: 2 } : null,
  } };
  const a = b.A.create(b.G);
  assert.equal(a.readMs(bakuJoin()), 0, "loading keeps the ordinary flyby length");
  ready = true;
  assert.equal(a.readMs(bakuJoin()), 2850, "unrecorded story copy does not add silent waiting");
  assert.deepEqual(ids, ["bella", "bella"]);
});

test("voice volume zero never extends a real race flyby", () => {
  const system = load({ stored: { volRadio: 0 } });
  assert.equal(system.A.create(system.G).readMs(bakuJoin()), 0);
  const f = recordedCaptions();
  f.setVolume(0);
  f.pack.ensure = () => assert.fail("muted voice should not start loading");
  f.captions.setMode("off");   // with captions ON the read runs as text and needs its length (#16424 m2)
  assert.equal(f.ann.readMs(bakuJoin()), 0);
});

test("all announcer packs speak results and real race facts using their shipped vocabulary", async () => {
  const ctx = vm.createContext({});
  vm.runInContext(read("js/audio/voice-pack.js"), ctx, { filename: absSrc("js/audio/voice-pack.js") });
  const vp = ctx.VoicePack;
  for (const voice of Object.keys(vp.VOICES)) {
    const id = vp.packFor(voice, "announcer");
    const clips = JSON.parse(read("assets/voice/" + id + ".json")).clips;
    const f = recordedCaptions(), heard = [];
    f.G.radio.recordedVoice = () => id;
    f.pack.plan = (pack, text) => {
      assert.equal(pack, id);
      return vp.compose(text, (k) => Object.hasOwn(clips, k)) ? { secs: 1 } : null;
    };
    f.pack.speak = (_id, text, opts) => {
      heard.push(text);
      opts.onStart();
      f.clock.setTimeout(opts.onEnd, 1000);
      return true;
    };
    for (let pos = 1; pos <= 20; pos++) {
      const field = Array.from({ length: 20 }, (_, i) => ({
        name: i + 1 === pos ? "You" : "Max Verstappen", isPlayer: i + 1 === pos,
        lap: 13, finPos: i + 1, finishT: 100 + 2 * i, best: i + 1 === pos ? 80 : 81,
      }));
      assert.ok(f.ann.wrapUp(field, info()));
      await Promise.resolve();
      f.clock.tick(16000);
      assert.deepEqual(heard.splice(0), [
        ...(pos === 1 ? ["P 1 by 2.0 seconds."] : ["verstappen wins it by 2.0 seconds.", "P " + pos + "."]),
        "fastest lap for P " + pos + ".",
      ], id + " P" + pos);
    }
    assert.ok(f.ann.play({ ...bakuJoin(), tod: "night" }, 20000));
    await Promise.resolve();
    f.clock.tick(20000);
    const intro = heard.map(line => line.toLowerCase());
    const expected = ["this is baku, home of the azerbaijan grand prix.", "floodlit and fast, with the barriers closer than they look at this speed.",
      "12 laps to go.", "leclerc, p 5.", "russell leads.", "fastest lap for russell.", "a rolling start. the car is yours in a few seconds."];
    assert.deepEqual(expected.filter(line => !intro.includes(line)), [], id + " " + intro.join(" "));
  }
});

test("a recorded real Sprint speaks the Race's venue line in every shipped pack; the synthesised read names the Sprint (#14471)", () => {
  const { A } = load();
  const ctx = vm.createContext({});
  vm.runInContext(read("js/audio/voice-pack.js"), ctx, { filename: absSrc("js/audio/voice-pack.js") });
  const vp = ctx.VoicePack, race = bakuJoin(), sprintGp = race.gp + " Sprint";
  const venue = (over) => A.script({ ...bakuJoin(), ...over }).find((l) => /^This is/.test(l));
  for (let variant = 0; variant < 3; variant++) {
    const spoken = venue({ gp: sprintGp, recorded: true, variant });
    assert.equal(spoken, venue({ recorded: true, variant }), "variant " + variant);
    assert.equal(venue({ gp: sprintGp, variant }), venue({ variant }).replace(race.gp, sprintGp), "the synthesised voice keeps the suffix");
    for (const voice of Object.keys(vp.VOICES)) {
      const id = vp.packFor(voice, "announcer");
      const clips = JSON.parse(read("assets/voice/" + id + ".json")).clips;
      assert.ok(vp.compose(spoken, (k) => Object.hasOwn(clips, k)), id + " composes: " + spoken);
    }
  }
});

test("readMs is the full read's length at the channel's rate, and 0 when nothing will be said", () => {
  const { A: An, G } = load();
  const a = An.create(G);
  const ms = a.readMs(bakuJoin());
  const words = A.script(bakuJoin()).join(" ").split(/\s+/).length;
  assert.ok(ms > (words / 2.4) * 1000 * 0.8 && ms < (words / 2.4) * 1000 * 1.6 + 10000, `${ms} ms for ${words} words`);
  assert.ok(ms > 24000, "the race-so-far read is longer than a normal flyby — which is why it stretches (to LoadingScreen.FLY_MAX_MS, then fitted)");
  const off = load({ stored: { announcer: false } });
  assert.equal(off.A.create(off.G).readMs(bakuJoin()), 0, "announcer off: nothing to wait for");
  const mute = load({ soundOn: false });
  assert.equal(mute.A.create(mute.G).readMs(bakuJoin()), 0, "sound off: nothing to wait for");
});

test('turning off an idle announcer does not cancel a different speaker', () => {
  const {A: An,G,synth}=load(); const ann=An.create(G);
  const before=synth.calls.filter(c=>c.m==='cancel').length;
  ann.stop(); ann.setEnabled(false);
  assert.equal(synth.calls.filter(c=>c.m==='cancel').length,before);
});

test('starting an announcer audition releases the radio owner and pending cue', () => {
  const {A: An,G}=load(); let stops=0;
  G.radio.stop=()=>{stops++;};
  const ann=An.create(G); assert.equal(ann.sample(),true); assert.equal(stops,1); ann.stop();
});

// #7151 audio twins 2b — one 2.4 words/s budget and one word-count rule (RadioVoice + Announcer).
test("Announcer.seconds and RadioVoice.estimate agree on word count (double spaces count once)", () => {
  const { A, RV } = load();
  const text = "Pit  box  now";
  assert.equal(A.seconds(text, 1), RV.estimate(text, 1));
  assert.equal(A.seconds(text, 0.92), RV.estimate(text, 0.92));
  assert.equal(RV.estimate("one two three four", 1.2), 4 / 2.4 / 1.2);
  assert.equal(A.seconds("one two three four", 1.2), 4 / 2.4 / 1.2);
});

// ── THE FIT IS THE READ AS SPOKEN (loading-screen hunt, 2026-09-29) ──────────
// seconds() is 2.4 words a second at the rate; a spoken read also pauses 250 ms
// between chained lines and lands its last line 600 ms before the budget ends.
const spokenS = (lines, rate) => lines.reduce((n, l) => n + l.split(/\s+/).filter(Boolean).length / 2.4 / rate + 0.25, 0) + 0.6;

test("a fitted read fits AS SPOKEN — the pauses between lines and the landing count, or the cue is the line the cut takes", () => {
  const rate = 0.92;
  for (const o of [info(), info({ weather: "rain", tod: "night" }), bakuJoin()]) {
    const must = A.script(o, 1, rate).length;
    for (let b = 8000; b <= 60000; b += 4000) {
      const lines = A.script(o, b, rate);
      assert.ok(lines.length === must || spokenS(lines, rate) <= b / 1000 + 1e-9,
        `${lines.length} lines take ${spokenS(lines, rate).toFixed(2)} s spoken, over a ${b / 1000} s budget`);
    }
  }
});

test("the read is fitted at the PLAYER'S announcer rate: a slow voice is trimmed to fit, a fast one keeps more", () => {
  const count = (rate) => {
    const { A: An, G } = load();
    if (rate) G.radio.setTune("announcer", { rate });
    const lines = An.create(G).scriptFor(bakuJoin(), 24000);
    const r = rate || G.radio.tuneFor("announcer").rate;
    const must = An.create(G).scriptFor(bakuJoin(), 1).length;
    assert.ok(lines.length === must || spokenS(lines, r) <= 24 + 1e-9, `rate ${r}: ${spokenS(lines, r).toFixed(2)} s over 24 s`);
    return lines.length;
  };
  const slow = count(0.6), dflt = count(0), fast = count(1.35);
  assert.ok(slow < dflt, `a slow voice keeps fewer lines (${slow} vs ${dflt}) — fitted at the default it was cut mid-read at 24 s`);
  assert.ok(fast > dflt, `a fast voice keeps more (${fast} vs ${dflt})`);
});


test("storm introductions warn of heavy rain and preserve the existing wet circuit read", () => {
  const plain = info({ track: { name: "Test circuit", lengthKm: 5 }, weather: "storm" });
  assert.match(said(plain), /heavy rain/i, "storm is wet weather, not an unmentioned dry default");
  const spa = info({ track: { id: "spa", name: "Spa", lengthKm: 7.004 }, weather: "storm" });
  assert.match(said(spa), /rain on one half of this circuit/i, "reuse the authored wet read and its recorded coverage");
  assert.equal(said(spa), said({ ...spa, weather: "rain" }), "storm keeps the established heavy-rain narration");
});

// Clean-room audit fix 58: the intro line is "<km> kilometres, <n> corners." but
// the packs record only "<km> kilometres", so the recorded voice skipped it.
test("the recorded announcer voices the circuit-length line from the recorded length", () => {
  const pack = JSON.parse(read("assets/voice/george-announcer.json"));
  const keys = new Set(JSON.stringify(pack).match(/@line:[^"]+/g));
  const key = (t) => "@line:" + t.toLowerCase().replace(/\s+/g, " ").trim().replace(/[.!?]+$/, "");
  const G = { soundOn: true, radio: { recordedVoice: () => "george", volume: () => 0.8, pack: {
    ensure() {}, ready: () => true, stop() {},
    plan: (id, text) => keys.has(key(text)) ? { secs: 1 } : null,
  } } };
  const sb = vm.createContext({ RadioVoice: GATE, Promise, Date, setTimeout, clearTimeout, document: { hidden: false } });
  vm.runInContext(read("js/audio/announcer-recorded.js"), sb, { filename: absSrc("js/audio/announcer-recorded.js") });
  const a = sb.RecordedAnnouncer.create(G);
  const lengths = [...keys].map((k) => /^@line:(\d+\.\d{3}) kilometres$/.exec(k)).filter(Boolean).map((m) => m[1]);
  const silent = lengths.filter((km) => !(a.readMs([km + " kilometres, 15 corners."]) > 0));
  // Every recorded length is voiced (the pack holds many); an unrecorded one stays on the card.
  assert.deepEqual([lengths.length > 10, silent, a.readMs(["9.999 kilometres, 15 corners."])], [true, [], 0]);
});

test("a cue obeys GameAudio.enabled(), not the stored soundOn: mixer off with soundOn true is silence (#7688)", () => {
  const { A: An, G, synth, context } = load({ soundOn: true, voices: [V("Daniel", "en-GB")] });
  context.GameAudio.enabled = () => false;
  const a = An.create(G);
  assert.equal(a.play(info(), 1000), false, "G.soundOn is true but the mixer is off");
  assert.equal(synth.calls.filter((c) => c.m === "speak").length, 0);
  context.GameAudio.enabled = () => true;
  assert.equal(a.play(info(), 1000), true, "the same call speaks once the mixer is on");
});

// ── PIN: the script text, before and after the announcer-script.js carve (#9273 m1) ──
// Golden: tests/unit/fixtures/announcer-script-pin.json, recorded on the code BEFORE the
// move. Regenerate only for a deliberate wording change, never for a carve:
//   APEX_PIN_WRITE=1 node --test tests/unit/announcer.test.mjs
const GOLDEN = join(ROOT, "tests/unit/fixtures/announcer-script-pin.json");

/** The files the script needs, in the shipped LAZY_AUDIO order. */
function loadPin() {
  const ctx = vm.createContext({ Math, JSON, Object, Array, Number, String, Set, console, setTimeout, clearTimeout });
  seedLog(ctx);
  ctx.window = {};
  ctx.GameAudio = { setRadioDuck() {} };
  withM4(ctx);
  const files = ["js/audio/radio-fx.js", "js/audio/radio-voice.js", "js/data/circuit-lore.js", "js/race/race-control.js",
    "js/audio/announcer-recorded.js", "js/audio/announcer-script.js", "js/audio/announcer.js"];
  for (const f of files) vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  return vm.runInContext("Announcer", ctx);
}

const TRACKS = [
  { id: "monza", name: "MONZA", gp: "Italian GP", country: "Italy", lengthKm: 5.793 },
  { id: "spa", name: "SPA-FRANCORCHAMPS", gp: "Belgian GP", country: "Belgium", lengthKm: 7.004 },
  { id: "monaco", name: "MONACO", gp: "Monaco GP", country: "Monaco", lengthKm: 3.337 },
  { id: "zandvoort", name: "ZANDVOORT", gp: "Dutch GP", country: "Netherlands", lengthKm: 4.259 },
  { id: "singapore", name: "MARINA BAY", gp: "Singapore GP", country: "Singapore", lengthKm: 4.94, night: true },
  { id: "no-such-circuit", name: "RED BULL RING", country: "Austria", lengthKm: 4.318, classic: true },
  { id: "x", name: "", gp: "Mystery GP" },
  {},
];
const TURNS = { monza: 11, spa: 19, monaco: 19, zandvoort: 14, singapore: 19, "no-such-circuit": 10 };
const RELIEF = { monza: 4, spa: 102, monaco: 42, zandvoort: 18, singapore: 2, "no-such-circuit": 65 };
const SESSIONS = [
  { laps: 12 }, { laps: 0 }, { session: "tt" }, { session: "quali" }, { session: "quali", practice: true },
  { practice: true }, { duel: true, duelLegend: "AYRTON SENNA" }, { duel: true }, { sprint: true, laps: 5 }, { sprint: true },
];
const PIN_WEATHER = ["dry", "rain", "storm", "wet", "fog", "overcast"];
const PIN_TOD = ["default", "day", "night"];

const DRV = (code, surname, extra = {}) => Object.assign({ code, surname, name: surname }, extra);
const REAL = [
  { driver: "Max Verstappen" },
  { driver: "Max Verstappen", watch: true },
  { driver: "Max Verstappen", startLap: 20, realLaps: 57 },
  { driver: "Charles Leclerc", story: { grid: true, pole: DRV("VER", "Verstappen"), front: DRV("NOR", "Norris"), starters: 20, dns: [DRV("STR", "Stroll")],
    you: { code: "LEC", name: "Charles Leclerc", surname: "Leclerc", pos: 4, tyre: { compound: "medium", age: 2 }, ahead: DRV("PIA", "Piastri"), behind: DRV("HAM", "Hamilton") } } },
  { driver: "Max Verstappen", watch: true, story: { grid: true, pole: DRV("VER", "Verstappen"), front: DRV("NOR", "Norris"), starters: 20,
    you: { code: "VER", name: "Max Verstappen", surname: "Verstappen", pos: 1, tyre: { compound: "soft", age: 0 } } } },
  { driver: "Lando Norris", startLap: 30, story: { lap: 30, realLaps: 57, toGo: 27, condensed: true,
    cautions: [{ kind: "safety car", from: 12, to: 14 }, { kind: "virtual safety car", from: 22, to: 22 }, { kind: "red flag", from: 5, to: 5 }],
    top: [DRV("VER", "Verstappen", { gap: null }), DRV("NOR", "Norris", { gap: { s: 3.42, lapsDown: 0 } }), DRV("LEC", "Leclerc", { gap: { s: 9.96, lapsDown: 0 } })],
    you: { code: "NOR", name: "Lando Norris", surname: "Norris", running: true, pos: 2, gridPos: 5, gap: { s: 3.42, lapsDown: 0 },
      ahead: { surname: "Verstappen", gap: 3.42 }, behind: { surname: "Leclerc", gap: 6.54 }, tyre: { compound: "hard", age: 14 }, stops: [16],
      penalties: [{ seconds: 5, lap: 8 }], passesMade: 3, passesLost: 1 },
    out: [{ surname: "Sargeant", lap: 3 }], lead: { changes: [{ lap: 16, from: DRV("LEC", "Leclerc"), to: DRV("VER", "Verstappen") }] },
    rain: { since: 10, last: 18 }, fastest: DRV("HAM", "Hamilton", { time: 92.437, lap: 28 }), passes: 41 } },
  { driver: "Lando Norris", startLap: 40, watch: true, story: { lap: 40, realLaps: 57, toGo: 17,
    cautions: [{ kind: "safety car", from: 39, now: true }],
    top: [DRV("NOR", "Norris", { gap: null }), DRV("VER", "Verstappen", { gap: { s: 0.04, lapsDown: 0 } })],
    you: { code: "NOR", name: "Lando Norris", surname: "Norris", running: true, pos: 1, gridPos: 1, tyre: { compound: "intermediate", age: 1 }, stops: [12, 25, 38] },
    out: [{ surname: "A" }, { surname: "B" }, { surname: "C" }, { surname: "D" }, { surname: "E" }],
    lead: { allTheWay: true, from: DRV("NOR", "Norris") }, rain: { now: true, since: 37 }, fastest: DRV("NOR", "Norris", { time: 119.97, lap: 3 }) } },
  { driver: "Logan Sargeant", startLap: 10, story: { lap: 10, realLaps: 57, toGo: 47, top: [DRV("VER", "Verstappen")],
    you: { code: "SAR", name: "Logan Sargeant", surname: "Sargeant", running: false }, out: [{ surname: "Sargeant", lap: 3 }, { surname: "Albon", lap: 4 }],
    rain: { now: true } } },
];
const STORIES = [
  { driver: "Lando Norris", team: "McLaren", mate: "Oscar Piastri", goal: "Win the constructors' title" },
  { driver: "Lando Norris", team: "McLaren", champ: { rounds: 24, round: 23, youPos: 2, gap: 12, leader: "Max Verstappen" }, forecast: { to: "rain", inS: 300 } },
  { champ: { rounds: 24, round: 10, youPos: 1, gap: 1, leader: "Lando Norris" }, forecast: { to: "dry", inS: 30 }, best: "1 21.4" },
  { champ: { rounds: 24, round: 10, youPos: 0, leader: "Lando Norris" }, forecast: { to: "overcast", inS: 900 } },
  { champ: { rounds: 24, round: 5, youPos: 7, gap: 1, leader: "Oscar Piastri" }, forecast: { to: "fog", inS: 61 } },
  ...REAL.map((r) => ({ real: r })),
];
const WRAPS = [
  { event: "ITALIAN GP", winner: { name: "Max Verstappen" }, second: "Lando Norris", margin: 4.217, you: { pos: 5, grid: 12 }, n: 20, fastest: { name: "Lando Norris", time: 81.9 } },
  { event: "Monaco GP", winner: { name: "You" }, margin: 0.03, you: { pos: 1 }, n: 20, fastest: { name: "You", time: 72.04, you: true } },
  { winner: { name: "Charles Leclerc" }, margin: 0, you: { pos: 3, grid: 2 }, n: 20 },
  { winner: { name: "Charles Leclerc" }, you: { dsq: true, pos: 1 }, n: 2 },
  { winner: { name: "Charles Leclerc" }, you: { dnf: true }, n: 20 },
  { winner: { name: "Charles Leclerc" }, you: { pos: 9, grid: 6 }, n: 20 },
  {},
];

/** Every output the script produces over the matrix, as one plain object. */
function record(A) {
  const out = { rows: [], script: [], story: [], wrap: [] };
  for (const t of TRACKS) for (let variant = 0; variant < 3; variant++) for (const wx of PIN_WEATHER) for (const tod of PIN_TOD) {
    const info = { track: t, turns: TURNS[t.id] || 0, relief: RELIEF[t.id] || 0, laps: 12, weather: wx, tod, variant };
    out.rows.push(A.rows(info));
  }
  for (const t of TRACKS) for (const s of SESSIONS) for (const real of [null, ...REAL]) {
    const info = Object.assign({ track: t, turns: TURNS[t.id] || 0, relief: RELIEF[t.id] || 0, weather: "dry", tod: "day" }, s, real ? { real } : {});
    out.rows.push(A.rows(info));
  }
  for (const st of STORIES) for (const t of TRACKS.slice(0, 3)) {
    const info = { track: t, turns: TURNS[t.id] || 0, relief: RELIEF[t.id] || 0, laps: 30, weather: "dry", tod: "day", story: st, real: st.real || null };
    out.rows.push(A.rows(info));
    out.story.push(A.storyRows(st, info));
    for (const budget of [0, 6000, 12000, 24000]) for (const rate of [0.8, 1, 1.3]) out.script.push(A.script(info, budget, rate));
  }
  out.rows.push(A.rows(null), A.rows(undefined), A.rows("x"));
  out.story.push(A.storyRows(null, {}), A.storyRows({}, {}));
  for (const w of WRAPS) out.wrap.push(A.wrapRows(w));
  out.wrap.push(A.wrapRows(null));
  return out;
}

/** The golden's shape: every distinct line once (`lines`), and each case as a
 *  list of indices into it ("i" for a plain line, "i@prio" for a {text, prio}
 *  row). The matrix repeats ~120 lines thousands of times; this keeps it small. */
function encode(rec) {
  const lines = [], at = new Map();
  const id = (t) => { if (!at.has(t)) { at.set(t, lines.length); lines.push(t); } return at.get(t); };
  const enc = (c) => c.map((r) => (typeof r === "string" ? String(id(r)) : id(r.text) + "@" + r.prio)).join(" ");
  const out = { lines };
  for (const k of Object.keys(rec)) out[k] = rec[k].map(enc);
  return out;
}
const decode = (g, k) => g[k].map((c) => (c ? c.split(" ") : []).map((x) => {
  const [i, p] = x.split("@");
  return p == null ? g.lines[+i] : { text: g.lines[+i], prio: +p };
}));

test("the announcer's script matches the golden recorded before the announcer-script.js carve (#9273 m1)", () => {
  const got = JSON.parse(JSON.stringify(record(loadPin())));
  if (process.env.APEX_PIN_WRITE === "1") writeFileSync(GOLDEN, JSON.stringify(encode(got), null, 0).replace(/\],"/g, '],\n"') + "\n");
  const g = JSON.parse(readFileSync(GOLDEN, "utf8"));
  for (const k of Object.keys(got)) {
    const want = decode(g, k);
    assert.equal(got[k].length, want.length, k + ": case count");
    for (let i = 0; i < want.length; i++) assert.deepEqual(got[k][i], want[i], k + "[" + i + "]");
  }
});

test("the golden is not trivial: every builder said something, and the branches differ", () => {
  const g = JSON.parse(readFileSync(GOLDEN, "utf8"));
  assert.ok(g.lines.length > 100, "distinct lines pinned: " + g.lines.length);
  assert.ok(decode(g, "wrap").some((c) => c.length >= 3) && decode(g, "story").some((c) => c.length >= 6));
});

// ── #10912 G189: a read that ends on its own clears the loading caption ─────

test("synchronous speech completion keeps both captions in order", () => {
  const f = recordedCaptions();
  f.setRecorded(false);
  const speak = f.synth.speak.bind(f.synth);
  f.synth.speak = (u) => {
    speak(u);
    if (spoken(f.synth).length === 1) u.onend();
  };
  assert.equal(f.ann.play(info(), 16000), true);
  const lines = spoken(f.synth);
  assert.equal(lines.length, 2);
  assert.deepEqual(Array.from(f.emitted, (r) => r.text), lines);
  assert.equal(f.parts.text.textContent, lines[1]);
});

for (const mode of ["spoken", "on"]) {
  test(`announcer error before vs after speech acceptance (${mode})`, () => {
    for (const sync of [false, true]) {
      const f = recordedCaptions();
      f.setRecorded(false);
      f.G.store.set("sound", true);
      f.captions.setMode(mode);
      const speak = f.synth.speak.bind(f.synth);
      let first;
      f.synth.speak = (u) => {
        speak(u);
        if (first) return;
        first = u;
        if (sync) u.onerror({ error: "not-allowed" });
      };
      assert.equal(f.ann.play(info(), 16000), true);
      // A late failure can't tell how much the player heard. Keep that line.
      if (!sync) first.onerror({ error: "synthesis-failed" });
      first.onend();  // a duplicate terminal event must not advance again
      const lines = spoken(f.synth);
      assert.equal(lines.length, 2);
      assert.deepEqual(Array.from(f.emitted, (r) => r.text),
        sync && mode === "spoken" ? lines.slice(1) : lines);
      assert.equal(f.parts.text.textContent, lines[1]);
      assert.equal(f.loading.hidden, false);
    }
  });

  test(`announcer cancellation ends the read without advancing (${mode})`, () => {
    for (const error of ["interrupted", "canceled"]) {
      const f = recordedCaptions();
      f.setRecorded(false);
      f.G.store.set("sound", true);
      f.captions.setMode(mode);
      f.ann.play(info(), 16000);
      const first = f.synth.calls.find((c) => c.m === "speak").u;
      first.onerror({ error });
      first.onend();
      assert.deepEqual(spoken(f.synth), [first.text]);
      assert.deepEqual(Array.from(f.emitted, (r) => r.text), [first.text]);
      assert.equal(f.ann.speaking(), false);
      assert.equal(f.loading.hidden, true);
    }
  });

  test(`announcer first-line throw keeps only the text fallback (${mode})`, () => {
    const f = recordedCaptions();
    f.setRecorded(false);
    f.G.store.set("sound", true);
    f.captions.setMode(mode);
    let line;
    f.synth.speak = (u) => { line = u.text; throw new Error("synth gone"); };
    assert.equal(f.ann.play(info(), 16000), false);
    assert.ok(line);
    assert.deepEqual(Array.from(f.emitted, (r) => r.text), mode === "spoken" ? [] : [line]);
    assert.equal(f.loading.hidden, mode === "spoken");
    f.ann.stop();
    assert.equal(f.loading.hidden, true);
  });
}

test("a rejected synthesis line is captioned in ON but never in SPOKEN ONLY", () => {
  for (const mode of ["spoken", "on"]) {
    const f = recordedCaptions();
    f.setRecorded(false);
    f.G.store.set("sound", true);
    f.captions.setMode(mode);
    assert.equal(f.ann.play(info(), 16000), true);
    assert.equal(f.emitted.length, 1);
    assert.equal(f.loading.hidden, false);
    f.synth.speak = () => { throw new Error("synth gone"); };
    finishLine(f.synth);
    assert.equal(f.ann.speaking(), false);
    assert.equal(f.emitted.length, mode === "spoken" ? 1 : 2, mode);
    assert.equal(f.loading.hidden, mode === "spoken", mode);
  }
});

test("#10912 G189: a synthesised read that finishes naturally clears its caption", () => {
  const clock = fakeClock();
  const { A, G, synth, context } = load({ clock });
  let done = 0;
  context.Captions = { onAnnouncerLine() {}, announcerDone() { done++; } };
  const ann = A.create(G);
  ann.preview(info());
  const before = done;   // preview() stops any earlier read first
  for (let i = 0; i < 40 && ann.speaking(); i++) { finishLine(synth); clock.tick(60000); }
  assert.equal(ann.speaking(), false, "precondition: the read ran to its end");
  assert.equal(done - before, 1, "natural completion calls Captions.announcerDone once");
});

test("#10912 G189: a recorded read clears its caption at its natural end and when stopped", async () => {
  const clock = fakeClock(), spoken = [];
  let done = 0;
  const G = { soundOn: true, paused: false, radio: { recordedVoice: () => "bella", volume: () => 0.8, pack: {
    load: () => Promise.resolve(true), stop() {}, plan: () => ({ secs: 1 }),
    speak: (_id, text, options) => { spoken.push({ text, options }); return true; },
  } } };
  const sb = vm.createContext({ RadioVoice: GATE, Promise, Date: clock.Date, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
    document: { hidden: false }, Captions: { announcerDone() { done++; } } });
  vm.runInContext(read("js/audio/announcer-recorded.js"), sb, { filename: absSrc("js/audio/announcer-recorded.js") });
  const a = sb.RecordedAnnouncer.create(G);
  a.play(["Welcome", "Let's go racing"], 0, false);
  await Promise.resolve(); await Promise.resolve(); clock.tick(0);
  const base = done;
  spoken[0].options.onEnd(); clock.tick(250); clock.tick(0);
  assert.equal(spoken.length, 2);
  assert.equal(done, base, "the caption stays between lines");
  spoken[1].options.onEnd(); clock.tick(250);
  assert.equal(a.speaking(), false, "precondition: the read ran to its end");
  assert.equal(done - base, 1, "natural completion clears the caption");
  a.stop();
  assert.equal(done - base, 1, "stopping a finished read does not clear again");
  a.play(["Welcome"], 0, false);
  await Promise.resolve(); await Promise.resolve(); clock.tick(0);
  const mid = done;
  a.stop();
  assert.equal(done - mid, 1, "stopping a live read clears its caption");
});

// #11027 G423: a read that spoke nothing arms no budget timer and reports false, so the loading screen can tell
// "off" from "spoke" and a stale 5 s stop() never cuts a later read.
test("#11027 G423: volume 0 or a throwing speak() returns false and arms no budget timer", () => {
  for (const mode of ["volume-zero", "speak-throws"]) {
    const clock = fakeClock(), armed = [];
    const setT = clock.setTimeout;
    clock.setTimeout = (fn, ms) => { armed.push(ms); return setT(fn, ms); };
    const { A: An, G, synth } = load({ clock, stored: { volRadio: mode === "volume-zero" ? 0 : 0.8 } });
    if (mode === "speak-throws") synth.speak = () => { throw new Error("synth gone"); };
    assert.equal(An.create(G).play(info(), 5000), false, mode);
    assert.deepEqual(armed.filter((ms) => ms === 5000), [], mode + ": no budget timer");
  }
  const clock = fakeClock(), armed = [];
  const setT = clock.setTimeout;
  clock.setTimeout = (fn, ms) => { armed.push(ms); return setT(fn, ms); };
  const { A: An, G } = load({ clock, stored: { volRadio: 0.8 } });
  assert.equal(An.create(G).play(info(), 5000), true, "a read that speaks still returns true");
  assert.equal(armed.filter((ms) => ms === 5000).length, 1, "and arms its budget");
});

test("a recorded real Sprint read says the sprint and composes in every shipped pack; a real Race, a join and a replay do not (#14511)", () => {
  const f = load();
  f.G.radio = { packOn: () => true, recordedVoice: () => "bella", pack: { ensure() {}, ready: () => true, stop() {}, plan: () => null } };
  const a = f.A.create(f.G);
  let session = "Sprint";
  f.G.realRace = { current: () => ({ session }) };
  const read1 = (over = {}) => a.scriptFor({ ...bakuJoin({ title: "2026 Azerbaijan Grand Prix" + (session === "Sprint" ? " Sprint" : ""), startLap: 1, story: null, ...over }), laps: 19 });
  const closing = read1().at(-1);
  assert.equal(closing, "The sprint. 19 laps, flat out from the start. Let's go racing.");
  assert.ok(read1().some((l) => /^This is Baku/.test(l) && !/Sprint/.test(l)), "the recorded read is the one in use: its venue line drops the suffix");
  assert.equal(read1({ startLap: 10 }).at(-1), "A rolling start. The car is yours in a few seconds.", "a mid-race join keeps its rolling start");
  assert.equal(read1({ watch: true }).at(-1), "Sit back and watch it, exactly as it ran.", "WATCH keeps its own line");
  for (session of ["Race", "Sprint Qualifying", undefined]) {
    assert.equal(read1().at(-1), "19 laps. Let's go racing.", String(session));
  }
  session = "Sprint";
  assert.equal(a.scriptFor(info()).at(-1), "12 laps. Let's go racing.", "a staged script does not leak into an ordinary race");
  const ctx = vm.createContext({});
  vm.runInContext(read("js/audio/voice-pack.js"), ctx, { filename: absSrc("js/audio/voice-pack.js") });
  const vp = ctx.VoicePack, spoken = "the sprint, flat out from the start. let's go racing.";   // announcer-recorded.js drops the lap count
  for (const voice of Object.keys(vp.VOICES)) {
    const id = vp.packFor(voice, "announcer");
    const clips = JSON.parse(read("assets/voice/" + id + ".json")).clips;
    assert.ok(vp.compose(spoken, (k) => Object.hasOwn(clips, k)), id + " composes the sprint closing");
  }
});

// #14757 m1: the announcer holds its own duck for as long as a read is live, whichever voice reads it.
function duckLog(ctx) {
  const log = [];
  ctx.GameAudio = { setRadioDuck: (on, src) => { if (src === "announcer") log.push(on); } };
  return log;
}

test("#14757 a synthesised read ducks from its first line to its end, on error and on stop()", () => {
  const { A: Ann, G, synth, context } = load();
  const log = duckLog(context), a = Ann.create(G);
  a.preview(info());
  assert.deepEqual(log, [true], "ducked as the read starts");
  const lines = a.scriptFor(info()).length;
  assert.ok(lines > 1);
  for (let i = 0; i < lines - 1; i++) finishLine(synth);
  assert.deepEqual(log, [true], "held between lines, with no pump");
  finishLine(synth);
  assert.equal(a.speaking(), false);
  assert.deepEqual(log, [true, false], "released at the natural end");

  a.preview(info());
  synth.calls.filter((c) => c.m === "speak").at(-1).u.onerror({ error: "interrupted" });
  assert.deepEqual(log.slice(2), [true, false], "released when the engine cuts the read");

  a.preview(info());
  a.stop(); a.stop();
  assert.deepEqual(log.slice(4), [true, false], "released once by stop()");

  synth.speak = () => { throw new Error("refused"); };
  assert.equal(a.preview(info()), false);
  assert.deepEqual(log.slice(6), [true, false], "a throwing speak() leaves nothing ducked");
});

test("#14757 a recorded read ducks from its first clip to its end, on error and on stop()", async () => {
  const clock = fakeClock(), spoken = [];
  let accept = true, load = () => Promise.resolve(true);
  const G = { soundOn: true, paused: false, radio: { recordedVoice: () => "bella", volume: () => 0.8, pack: {
    load: () => load(), stop() {}, plan: () => ({ secs: 1 }),
    speak: (_id, text, options) => { if (!accept) return false; spoken.push({ text, options }); return true; },
  } } };
  const sb = vm.createContext({ RadioVoice: GATE, Promise, Date: clock.Date, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout, document: { hidden: false } });
  const log = [];
  vm.runInContext(read("js/audio/announcer-recorded.js"), sb, { filename: absSrc("js/audio/announcer-recorded.js") });
  let on = false;   // Announcer's own hold: it forwards changes only
  const a = sb.RecordedAnnouncer.create(G, (v) => { if (v !== on) log.push(on = v); });
  const start = async () => { a.play(["Welcome", "Let's go racing"], 0, false); for (let i = 0; i < 4; i++) await Promise.resolve(); clock.tick(0); };

  a.play(["Welcome", "Let's go racing"], 0, false);
  assert.deepEqual(log, [], "a pack still loading ducks nothing");
  for (let i = 0; i < 4; i++) await Promise.resolve();
  clock.tick(0);
  assert.deepEqual(log, [true], "ducked with the first clip");
  spoken.at(-1).options.onEnd(); clock.tick(250);
  assert.equal(spoken.length, 2);
  assert.deepEqual(log, [true], "held between clips");
  spoken.at(-1).options.onEnd(); clock.tick(250);
  assert.equal(a.speaking(), false);
  assert.deepEqual(log, [true, false], "released at the natural end");

  await start(); a.stop(); a.stop();
  assert.deepEqual(log.slice(2), [true, false], "released once by stop()");

  await start(); accept = false;
  spoken.at(-1).options.onEnd(); clock.tick(250);
  assert.equal(a.speaking(), false);
  assert.deepEqual(log.slice(4), [true, false], "released when the next clip is refused");

  load = () => Promise.reject(new Error("offline"));
  await start();
  assert.equal(a.speaking(), false);
  assert.deepEqual(log.slice(6), [], "a failed load never ducked");
});

test("#14757 Announcer hands the recorded voice the same GameAudio hold", async () => {
  const b = recordedCaptions(), log = duckLog(b.context);
  const ann = b.A.create(b.G);
  assert.equal(ann.sample(), true);
  for (let i = 0; i < 4; i++) await Promise.resolve();
  b.clock.tick(0);
  assert.equal(b.spoken.length, 1);
  assert.deepEqual(log, [true]);
  ann.stop();
  assert.deepEqual(log, [true, false]);
});

test("#16098 D1: before a Season sprint the voice says the laps the card says, divided once", () => {
  const say = (stage, laps) => {
    const { A: An, G, synth, context } = load({ voices: [V("Daniel", "en-GB")] });
    context.SeasonCal = { list: () => [], stage: () => stage, lapsFor: (n) => (stage === "sprint" ? Math.max(2, Math.round(n / 3)) : n),
      rank: () => 0, rounds: () => 24 };
    Object.assign(G, { seasonMode: true, season: { round: 0, pts: {} }, cars: [], player: null });
    An.create(G).preview(info({ laps }));
    for (let n = 0; n < 30; n++) finishLine(synth);
    return spoken(synth).join(" ");
  };
  // js/game.js loadingInfo() already hands over the sprint's 19 of a 56-lap Shanghai.
  assert.ok(say("sprint", 19).includes("the sprint. 19 laps"), "not 6");
  assert.ok(say("race", 56).includes("56 laps"));
});
