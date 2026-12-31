/* voice-pack.test.mjs — the recorded radio voice and the spotter.
 *
 * js/audio/voice-pack.js speaks a line by splicing recorded clips, and the
 * one rule that matters is NOTHING HALF-SAID: a line the pack cannot cover
 * whole is not spoken from it — with RADIO VOICE: RECORDED it stays written,
 * because speech synthesis held the game up on iPhone. So the composer is
 * pinned on its own, then the COMMITTED packs (assets/voice/*, one per radio
 * channel) are checked against the lines each channel actually says, then the
 * RadioVoice hand-off and the spotter.
 *
 * Run: node --test tests/unit/voice-pack.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createHash, webcrypto } from "node:crypto";
import { spawnSync } from "node:child_process";
import { binaryIntegrity, stampIntegrity, fullPhrases, phrases, recordClips, parseCli, publishFiles, checkPrior, RUNS, deadRuns } from "../../tools/gen/voicepack.mjs";
import { writeCorpus } from "../../tools/gen/voice-corpus.mjs";
import { SAMPLES, requestFor } from "../../tools/gen/voice-audition.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const integrity = (bytes) => ({ sha256: createHash("sha256").update(new Uint8Array(bytes)).digest("hex"), bytes });
const unrefTimeout = (fn, ms, ...a) => { const t = setTimeout(fn, ms, ...a); t.unref?.(); return t; };

function sandbox(files, extra) {
  const sb = Object.assign({ Math, Object, Array, Number, String, JSON, Map, Set, Promise, console, Error,
    crypto: webcrypto, setTimeout: unrefTimeout, clearTimeout, Log: { info() {}, warn() {}, debug() {} } }, extra || {});
  sb.window = sb.window || sb;
  vm.createContext(sb);
  for (const f of files) vm.runInContext(read(f).replace(/^const\b/gm, "var"), sb, { filename: absSrc(f) });
  return sb;
}
const J = (x) => JSON.parse(JSON.stringify(x));   // across the VM realm boundary

const SB = sandbox(["js/core/mat4.js", "js/audio/voice-pack.js", "js/audio/radio-voice.js", "js/race/radio-lines.js",
  "js/race/spotter.js", "js/data/teams.js"]);
const { VoicePack, RadioVoice, RadioLines, Spotter } = SB;
const say = (t) => RadioVoice.speakable(t);

// ── 1. The composer ─────────────────────────────────────────────────────────

test("a lap time splices from number clips, the way the broadcast reads one", () => {
  assert.deepEqual(J(VoicePack.norm(say("PERSONAL BEST, 1:32.4"))), ["personal", "best", { p: 0.05 }, "1", "32", "point", "4"]);
  assert.deepEqual(J(VoicePack.norm(say("FASTEST LAP 1:05.3."))), ["fastest", "lap", "1", "oh", "5", "point", "3"]);
  assert.deepEqual(J(VoicePack.norm("1.4 seconds")), ["1.4", "seconds"], "a gap is not a lap time");
});

test("norm keeps a gap a word, and turns sentence punctuation into pauses", () => {
  assert.deepEqual(J(VoicePack.norm(say("1.4s TO NORRIS. YOU'RE IN RANGE"))),
    ["1.4", "seconds", "to", "norris", { p: 0.1 }, "you're", "in", "range"]);
  assert.deepEqual(J(VoicePack.norm(say("P7. NICE MOVE"))), ["p", "7", { p: 0.1 }, "nice", "move"]);
  assert.deepEqual(J(VoicePack.norm("rain in 3 laps, be ready!")), ["rain", "in", "3", "laps", { p: 0.05 }, "be", "ready"],
    "a trailing pause is dropped: the squelch ends the line, not silence");
});

test("compose takes the LONGEST key at each step and refuses a line it cannot cover whole", () => {
  const keys = new Set(["box", "box box box", "next lap", "p 3"]);
  const has = (k) => keys.has(k);
  assert.deepEqual(J(VoicePack.compose("box box box", has)), [{ k: "box box box" }], "one clip, not three");
  assert.deepEqual(J(VoicePack.compose(say("P3. BOX NEXT LAP"), has)), [{ k: "p 3" }, { p: 0.1 }, { k: "box" }, { k: "next lap" }]);
  assert.equal(VoicePack.compose(say("BOX NEXT LAP, VERSTAPPEN"), has), null, "one missing word and the pack stays out of it");
  assert.equal(VoicePack.compose("", has), null);
});

test("a complete performance wins over fragments, including internal pauses and long circuit lore", () => {
  const text = "Welcome to Apex 26. This is Silverstone, home of the British Grand Prix.";
  const full = VoicePack.lineKey(text);
  const keys = new Set([full, ...VoicePack.norm(text).filter((t) => typeof t === "string")]);
  assert.deepEqual(J(VoicePack.compose(text, (k) => keys.has(k))), [{ k: full }]);
  assert.equal(VoicePack.compose("Welcome to a different circuit", (k) => keys.has(k)), null);
});

// ── 2. The committed packs cover what each channel says ─────────────────────

// EVERY VOICE ON EVERY CHANNEL: a voice's own channel is `<id>`, every other
// channel `<id>-<speaker>` (VoicePack.packFor). All of them ship.
const SPEAKERS_ALL = Object.keys(J(RadioVoice.PACK_VOICE));
const PACKS = {};
const COMBOS = [];   // [voice, speaker, pack]
for (const id of Object.keys(J(VoicePack.VOICES))) for (const sp of SPEAKERS_ALL) {
  const pk = VoicePack.packFor(id, sp);
  COMBOS.push([id, sp, pk]);
  PACKS[pk] = { man: JSON.parse(read(`assets/voice/${pk}.json`)), bin: fs.statSync(path.join(ROOT, `assets/voice/${pk}.bin`)).size };
}
const packsFor = (sp) => COMBOS.filter(([, s2]) => s2 === sp).map(([, , pk]) => pk);
const hasIn = (id) => (k) => Object.prototype.hasOwnProperty.call(PACKS[id].man.clips, k);
const MAN = PACKS.george.man;
const hasKey = hasIn("george");

test("integrity-only generation is deterministic and leaves recorded bytes unchanged", () => {
  fs.mkdirSync(path.join(ROOT, "scratch"), { recursive: true });
  const dir = fs.mkdtempSync(path.join(ROOT, "scratch", "voice-integrity-"));
  try {
    const bin = Buffer.from("recorded bytes");
    const man = { clips: { hello: [0, bin.length, 1] } };
    fs.writeFileSync(path.join(dir, "test.bin"), bin);
    fs.writeFileSync(path.join(dir, "test.json"), JSON.stringify(man));
    assert.equal(stampIntegrity(dir), 1);
    const generated = fs.readFileSync(path.join(dir, "test.json"), "utf8");
    assert.deepEqual(JSON.parse(generated).binary, { bytes: bin.length, sha256: createHash("sha256").update(bin).digest("hex") });
    stampIntegrity(dir);
    assert.equal(fs.readFileSync(path.join(dir, "test.json"), "utf8"), generated);
    assert.deepEqual(fs.readFileSync(path.join(dir, "test.bin")), bin);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// Author-time cache tests use text-bearing fake audio and an offline encoder.
// No Kokoro package, weights, network access or real audio generation is needed.
function recordingFixture() {
  fs.mkdirSync(path.join(ROOT, "scratch"), { recursive: true });
  const dir = fs.mkdtempSync(path.join(ROOT, "scratch", "voice-recording-"));
  const encoder = path.join(dir, "encoder.cjs"), calls = path.join(dir, "encoder-calls.jsonl");
  fs.writeFileSync(encoder, `#!${process.execPath}
const fs = require("node:fs"), args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(calls)}, JSON.stringify(args) + "\\n");
if (args.length === 2) process.stderr.write("Duration: 00:00:01.25");
else fs.writeFileSync(args.at(-1), "encoded:" + fs.readFileSync(args[args.indexOf("-i") + 1], "utf8"));
`, { mode: 0o755 });
  let loads = 0, generations = 0;
  const opts = { cache: dir, voice: "bm_george", dtype: "q4", speed: 1.12,
    getFFmpeg: () => encoder,
    loadTTS: async () => {
      loads++;
      return { generate: async (text, options) => {
        generations++;
        return { save: async (wav) => fs.writeFileSync(wav, JSON.stringify({ text, ...options })) };
      } };
    },
  };
  return { dir, opts, counts: () => ({ loads, generations }),
    calls: () => fs.readFileSync(calls, "utf8").trim().split("\n").map(JSON.parse),
    close: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test("author-time cache distinguishes channel text and synthesis inputs while warm rebuilds preserve clips", async () => {
  const f = recordingFixture();
  try {
    const radio = phrases("george", "radio").find((p) => p.key === "m");
    const coach = phrases("george", "coach").find((p) => p.key === "m");
    assert.equal(radio.text, "Mediums"); assert.equal(coach.text, "M");
    const build = (list, extra = {}) => recordClips({ ...f.opts, list, ...extra });
    const first = await build([radio]);
    const second = await build([coach]);
    const decode = (result) => JSON.parse(result.binary.toString().slice("encoded:".length));
    assert.equal(decode(first).text, "Mediums");
    assert.equal(decode(second).text, "M", "same key/speed/voice must never reuse another channel's speech");
    assert.notDeepEqual(first.binary, second.binary);
    assert.deepEqual(second.clips.m, [0, second.binary.length, 1.25]);
    const warm = await build([coach], { loadTTS: () => { throw new Error("warm build imported Kokoro"); } });
    assert.deepEqual(warm, second, "identical input preserves publishable bytes and clip offsets/durations");
    assert.deepEqual(f.counts(), { loads: 2, generations: 2 });
    for (const extra of [{ voice: "am_michael" }, { dtype: "fp32" }, { speed: 1.2 }]) await build([coach], extra);
    assert.deepEqual(f.counts(), { loads: 5, generations: 5 }, "each changed synthesis input invalidates the encode");
    const encodes = f.calls().filter((args) => args.length > 2);
    assert.equal(encodes.length, 5);
    assert.ok(encodes.every((args) => args.includes("24000") && args.includes("libmp3lame") && args.includes("32k")));
    assert.match(encodes[0][encodes[0].indexOf("-af") + 1], /silenceremove=.*areverse/);
    assert.equal(fs.readdirSync(f.dir).filter((name) => name.endsWith(".mp3")).length, 5);
  } finally { f.close(); }
});

test("multiple cache misses load one model, and a no-op append touches neither model nor encoder", async () => {
  const f = recordingFixture();
  try {
    const list = [{ key: "box", text: "Box" }, { key: "@line:box now", text: "Box now." }];
    const first = await recordClips({ ...f.opts, list });
    assert.deepEqual(f.counts(), { loads: 1, generations: 2 });
    const noOp = await recordClips({ ...f.opts, list, clips: { ...first.clips }, chunks: [first.binary],
      loadTTS: () => { throw new Error("no-op append imported Kokoro"); },
      getFFmpeg: () => { throw new Error("no-op append resolved encoder"); } });
    assert.deepEqual(noOp, first);
    assert.deepEqual(f.counts(), { loads: 1, generations: 2 });
    assert.equal(f.calls().length, 4, "only initial encodes and duration probes ran");

    const extra = { key: "@line:pit entry", text: "Pit entry open." };
    const appended = await recordClips({ ...f.opts, list: [...list, extra],
      clips: { ...first.clips }, chunks: [first.binary] });
    assert.deepEqual(appended.binary.subarray(0, first.binary.length), first.binary,
      "partial append preserves every previously published byte");
    for (const { key } of list) assert.deepEqual(appended.clips[key], first.clips[key],
      "existing clip offsets, lengths and durations are unchanged");
    const [offset, length, duration] = appended.clips[extra.key];
    assert.equal(offset, first.binary.length, "new clip begins immediately after existing bytes");
    assert.equal(offset + length, appended.binary.length);
    assert.equal(duration, 1.25);
    const recorded = JSON.parse(appended.binary.subarray(offset, offset + length).toString().slice("encoded:".length));
    assert.equal(recorded.text, extra.text, "the new index entry points to the requested speech");
    assert.deepEqual(f.counts(), { loads: 2, generations: 3 }, "partial append adds just one model load and generation");
    assert.equal(f.calls().length, 6, "partial append adds one encode and one duration probe");
    assert.equal(f.calls().filter((args) => args.length > 2).length, 3, "only the new clip is encoded");
  } finally { f.close(); }
});

test("--opus records an Ogg Opus twin from the same render, and leaves the MP3 bytes untouched", async () => {
  const f = recordingFixture();
  try {
    const list = [{ key: "box", text: "Box" }, { key: "@line:box now", text: "Box now." }];
    const plain = await recordClips({ ...f.opts, list });
    const both = await recordClips({ ...f.opts, list, opus: { clips: {}, chunks: [] } });
    assert.deepEqual(both.binary, plain.binary, "the MP3 .bin is byte-identical with or without the twin");
    assert.deepEqual(both.clips, plain.clips);
    assert.deepEqual(f.counts(), { loads: 2, generations: 4 }, "a missing twin re-renders, it never transcodes the MP3");
    const opusEncodes = f.calls().filter((a) => a.includes("libopus"));
    assert.equal(opusEncodes.length, 2);
    assert.ok(opusEncodes.every((a) => a.includes("ogg") && a.includes("20k") && a.includes("24000") && a[a.indexOf("-af") + 1] === f.calls()[0][f.calls()[0].indexOf("-af") + 1]),
      "same trim filter, 24 kHz mono, 20 kbps Ogg");
    let off = 0;
    for (const { key } of list) {
      const [o, len, secs] = both.opus.clips[key];
      assert.equal(o, off, key + " is contiguous in the twin");
      assert.equal(secs, 1.25);
      off += len;
    }
    assert.equal(off, both.opus.binary.length, "the twin's index accounts for every byte");
    const warm = await recordClips({ ...f.opts, list, opus: { clips: {}, chunks: [] },
      loadTTS: () => { throw new Error("warm opus build imported Kokoro"); } });
    assert.deepEqual(warm.opus.binary, both.opus.binary, "cached twin clips rebuild without synthesis");
  } finally { f.close(); }
});

test("CLI no-op append succeeds without an installed Kokoro package and preserves the published pack", () => {
  fs.mkdirSync(path.join(ROOT, "scratch"), { recursive: true });
  const dir = fs.mkdtempSync(path.join(ROOT, "scratch", "voice-append-"));
  try {
    const binary = Buffer.from("existing recorded bytes");
    const clips = Object.fromEntries(fullPhrases("george", "radio").map(({ key }) => [key, [0, binary.length, 1.25]]));
    const man = { v: 1, id: "george", voice: "bm_george", speaker: "radio", model: "Kokoro-82M v1.0 (ONNX q4)",
      licence: "Apache-2.0", speed: 1.12, clips, binary: binaryIntegrity(binary) };
    fs.writeFileSync(path.join(dir, "george.json"), JSON.stringify(man) + "\n");
    fs.writeFileSync(path.join(dir, "george.bin"), binary);
    const result = spawnSync(process.execPath, ["tools/gen/voicepack.mjs", "--append", "--id", "george", "--out", dir,
      "--kokoro", path.join(dir, "missing-dependencies")], { cwd: ROOT, encoding: "utf8", timeout: 10000 });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(fs.readFileSync(path.join(dir, "george.bin")), binary);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, "george.json"))), man);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("a recorded pack rejects mixed, truncated, legacy, or unverifiable binary bytes", async () => {
  const bin = new Uint8Array([1, 2, 3, 4]);
  const binary = binaryIntegrity(bin);
  for (const scenario of ["valid", "wrong bytes", "truncated", "legacy", "no crypto", "hash failure"]) {
    const man = { clips: { hello: [0, 4, 1] }, ...(scenario === "legacy" ? {} : { binary }) };
    const body = scenario === "wrong bytes" ? new Uint8Array([4, 3, 2, 1]).buffer : scenario === "truncated" ? bin.slice(0, 3).buffer : bin.buffer;
    const sb = sandbox(["js/audio/voice-pack.js"], {
      ...(scenario === "no crypto" ? { crypto: undefined } : {}),
      ...(scenario === "hash failure" ? { crypto: { subtle: { digest: async () => { throw new Error("hash failed"); } } } } : {}),
      fetch: async () => ({ ok: true, json: async () => man, arrayBuffer: async () => body }),
    });
    const pack = sb.VoicePack.create({});
    assert.equal(await pack.load("george"), scenario === "valid", scenario);
    assert.equal(pack.ready("george"), scenario === "valid", scenario);
    if (scenario !== "valid") assert.equal(pack.plan("george", "hello"), null, scenario + " never becomes playable");
  }
});

test("every pack is one contiguous, licensed, small file", () => {
  let total = 0;
  for (const [id, { man, bin }] of Object.entries(PACKS)) {
    assert.deepEqual(man.binary, binaryIntegrity(fs.readFileSync(path.join(ROOT, `assets/voice/${id}.bin`))), `${id}: digest and byte length bind the index to its recorded bytes`);
    assert.equal(man.licence, "Apache-2.0", `${id}: Kokoro-82M's weights and voices are Apache-2.0`);
    let off = 0;
    // By offset, not by key order: JS walks integer-like keys ("0"-"60") first.
    for (const [k, [o, len, secs]] of Object.entries(man.clips).sort((a, b) => a[1][0] - b[1][0])) {
      assert.equal(o, off, `${id}: ${k} starts where the last clip ended`);
      assert.ok(len > 100, `${id}: ${k} has audio`);
      assert.ok(secs > 0.05 && secs < (k.startsWith("@line:") ? 20 : 6), `${id}: ${k} lasts ${secs}s`);
      off += len;
    }
    assert.equal(off, bin, `${id}: the index accounts for every byte of the .bin`);
    // Fetched only while that channel is switched on (never precached), but a
    // phone on a cellular link still pays for every megabyte of it.
    // Circuit lore is now a full performance, not word clips. Only the selected
    // voice is fetched: alternatives must never double the player's download.
    assert.ok(bin < 8 * 1024 * 1024, `${id} exceeds the 8 MB complete-recording budget`);
    total += bin;
  }
  assert.equal(Object.keys(PACKS).length, Object.keys(J(VoicePack.VOICES)).length * SPEAKERS_ALL.length, "every voice ships every channel");
  // Repository weight, not a player's download: a player fetches one pack per channel in use.
  assert.ok(total < 120 * 1024 * 1024, `all ${Object.keys(PACKS).length} packs total ${(total / 1048576).toFixed(2)} MB`);
  const defaults = Object.values(J(RadioVoice.PACK_VOICE)).reduce((n, id) => n + PACKS[id].bin, 0);
  assert.ok(defaults < 18 * 1024 * 1024, "selected defaults stay within an 18 MB race download; alternatives load only when selected");
});

test("every voice's pack for every channel includes that channel's complete calls and fallback vocabulary", () => {
  for (const [id, sp, pk] of COMBOS) {
    const base = RadioVoice.PACK_VOICE[sp];
    assert.equal(PACKS[pk].man.voice, J(VoicePack.VOICES)[id].voice, pk + " is " + id + "'s voice");
    for (const key of Object.keys(PACKS[base].man.clips)) {
      if (!key.startsWith("@line:")) assert.ok(hasIn(pk)(key), pk + ": " + key);
    }
    for (const { key, text } of fullPhrases(id, sp)) {
      assert.ok(hasIn(pk)(key), pk + ": " + text);
      assert.deepEqual(J(VoicePack.compose(text, hasIn(pk))), [{ k: key }]);
    }
  }
});

test("provider auditions use the same 12 race calls and checked speech APIs", () => {
  assert.equal(SAMPLES.length, 12);
  for (const s of SAMPLES) {
    const openai = requestFor("openai", "cedar", "gpt-4o-mini-tts-2025-12-15", s);
    assert.equal(openai.url, "https://api.openai.com/v1/audio/speech");
    assert.equal(openai.body.input, s.text);
    assert.ok(openai.body.instructions.includes(s.delivery));
    const eleven = requestFor("elevenlabs", "chosen-voice", "eleven_v4", s);
    assert.equal(eleven.url, "https://api.elevenlabs.io/v1/text-to-dialogue");
    assert.equal(eleven.body.inputs[0].voice_id, "chosen-voice");
    assert.ok(eleven.body.inputs[0].text.endsWith(s.text));
    assert.equal(eleven.body.model_id, "eleven_v4");
  }
});

test("every commentary line composes from the commentator's pack, for every driver on the grid", () => {
  const names = [];
  for (const t of SB.Teams.LIST) for (const d of t.drivers || []) names.push(RadioLines.surname(d));
  const misses = [];
  let n = 0;
  for (const [pool, lines] of Object.entries(RadioLines.POOLS)) {
    if (!pool.startsWith("tv.")) continue;
    for (const tpl of lines) names.forEach((name, i) => {
      const text = RadioLines.fill(tpl, { pos: 1 + (i % 22), grid: 15, a: name, b: names[(i + 1) % names.length], leader: name, name,
        gap: RadioLines.gapText(0.7), time: RadioLines.timeText(80 + i * 1.7), why: RadioLines.WHY.mechanical, n: 3, laps: 4 });
      if (!text) return;
      n++;
      for (const pk of packsFor("announcer")) if (!VoicePack.compose(say(text), hasIn(pk))) misses.push(pk + ": " + text);
    });
  }
  assert.ok(n > 300, "the sweep is real");
  assert.deepEqual([...new Set(misses)], [], "commentary the pack cannot say (re-run tools/gen/voicepack.mjs --id fable)");
});

test("every line the game was heard saying in a race composes from its own channel's pack", () => {
  // tools/gen/voice-corpus.mjs: real races in the game VM, every card that
  // reached the voice, by speaker. The generator records from it, so a miss
  // here is a pack older than its corpus.
  const corpus = JSON.parse(read("tools/gen/voice-corpus.json"));
  const misses = [];
  let n = 0;
  for (const [, speaker, pk] of COMBOS) {
    for (const line of corpus[speaker] || []) { n++; if (!VoicePack.compose(line, hasIn(pk))) misses.push(pk + ": " + line); }
  }
  assert.ok(n > 50, "the corpus is real: " + n);
  assert.deepEqual(misses, [], "re-run tools/gen/voicepack.mjs for the channel named");
});

test("every engineer line, lap times included, composes from the pack, for every driver on the grid", () => {
  const names = [];
  for (const t of SB.Teams.LIST) for (const d of t.drivers || []) names.push(RadioLines.surname(d));
  const misses = [];
  let n = 0;
  for (const [pool, lines] of Object.entries(RadioLines.POOLS)) {
    if (!pool.startsWith("eng.")) continue;
    for (const tpl of lines) {
      names.forEach((name, i) => {
        const text = RadioLines.fill(tpl, { pos: 7, grid: 12, sector: 1 + (i % 3), n: 3, left: 5, laps: 4, passed: name, by: name, ahead: name,
          behind: name, name, leader: name, gap: RadioLines.gapText(1.4) + "s", gapA: RadioLines.gapText(0.8) + "s", gapB: RadioLines.gapText(2.3) + "s", rate: RadioLines.gapText(0.3) + "s", a: name, b: name,
          time: RadioLines.timeText(64.9 + i * 2.3), delta: RadioLines.gapText(0.4) });
        if (!text) return;   // a slot this sweep does not fill (the radio check's pair of gaps)
        n++;
        for (const pk of packsFor("radio")) if (!VoicePack.compose(say(text), hasIn(pk))) misses.push(pk + ": " + text);
      });
    }
  }
  assert.ok(n > 1000, "the sweep is real");
  assert.deepEqual([...new Set(misses)], [], "lines the pack cannot say (re-run tools/gen/voicepack.mjs)");
});

test("every tyre and pit call the engineer (js/race/engineer.js) makes composes from the pack", () => {
  const RE = sandbox(["js/core/mat4.js", "js/physics/consts.js", "js/data/teams.js", "js/car/parts.js",
    "js/physics/tyre-model.js", "js/ui/hud-strategy.js", "js/race/engineer.js"]).RaceEngineer;
  const E = RE.create({});
  const base = { wear: 0, step: -1, axle: 0, front: true, graining: 0, blistering: 0, belowWindow: 0, outLap: false,
    wrongTread: false, cheapStop: false, wet: false, rainInLaps: null, lap: 5, lapsToStop: null, nextCode: null,
    rivalBoxed: null, marginS: null, pitLoss: null };
  const cases = [];
  for (const wet of [false, true]) cases.push({ wrongTread: true, wet });
  cases.push({ cheapStop: true, marginS: 3 }, { cheapStop: true, pitLoss: 21 }, { cheapStop: true });
  for (const t of SB.Teams.LIST) for (const d of t.drivers || []) cases.push({ rivalBoxed: d.code, lapsToStop: 3 });
  for (const r of [1, 2, 4]) cases.push({ rainInLaps: r, lapsToStop: 9, lap: 58 }, { rainInLaps: r });
  cases.push({ blistering: 1 }, { wear: 1.2 }, { graining: 1 }, { outLap: true, belowWindow: 1 }, { axle: 0.5, front: true }, { axle: 0.5, front: false });
  for (const c of ["S", "M", "H", "I", "W", null]) cases.push({ lapsToStop: 0, nextCode: c }, { lapsToStop: 1, nextCode: c });
  for (let st = 0; st < RE.WEAR_STEPS.length; st++) cases.push({ step: st });
  const misses = [];
  for (const c of cases) {
    const got = E.callFor(Object.assign({}, base, c));
    const text = got && got[0];
    if (text && !VoicePack.compose(say(text), hasKey)) misses.push(text);
  }
  assert.deepEqual([...new Set(misses)], [], "engineer calls the pack cannot say (re-run tools/gen/voicepack.mjs)");
});

test("the positions, gaps and spotter calls a line can carry are all recorded", () => {
  for (let p = 1; p <= 22; p++) assert.ok(hasKey("p " + p), "P" + p);
  for (const g of [0.1, 0.9, 1.4, 5.5, 9.9, 9.96, 9.99, 10]) assert.ok(hasKey(RadioLines.gapText(g)), "gap " + g + " -> " + RadioLines.gapText(g));
  for (const k of Object.keys(Spotter.KEYS)) assert.ok(hasKey(k), "spotter: " + k);
});

// ── 3. RadioVoice hands a covered line to the pack ──────────────────────────

function radio({ covers = true, packOn, spotterLeft = 0, loading = null, voiceTune = null, announcer = undefined } = {}) {
  const spoken = [], packCalls = [], ensures = [], kept = [];
  const synth = { speaking: false, speak(u) { spoken.push(u.text); }, cancel() {}, resume() {}, getVoices: () => [] };
  let onEnd = null;
  const fakePack = {
    ensure(id) { ensures.push(id); return "ready"; }, releaseExcept(ids) { kept.push([...ids].sort()); }, stop() { packCalls.push("stop"); }, busy: () => false, remaining: (ch) => (ch === "spotter" ? spotterLeft : 0),
    speak(id, text, o) { packCalls.push({ id, text, leadS: o.leadS, fx: o.fx }); if (!covers) return false; onEnd = o.onEnd; return true; },
    debug: () => ({}),
    ready: () => !loading,
  };
  if (loading) fakePack.load = () => loading;
  const ducks = [];
  const sb = sandbox(["js/core/mat4.js", "js/audio/radio-voice.js"], {
    window: { speechSynthesis: synth, SpeechSynthesisUtterance: function (t) { this.text = t; } },
    GameAudio: { setRadioDuck: (b) => ducks.push(b), radioStingStop() {} },
    VoicePack: { create: () => fakePack, choices: VoicePack.choices, packFor: VoicePack.packFor },
  });
  const saved = new Map(packOn == null ? [] : [["radioPack", packOn]]);
  if (voiceTune) saved.set("voiceTune", voiceTune);
  const G = { soundOn: true, state: "race", announcer, store: { get: (k, d) => (saved.has(k) ? saved.get(k) : d), set: (k, v) => saved.set(k, v) } };
  const v = sb.RadioVoice.create(G);
  v.setEnabled(true);
  return { v, spoken, packCalls, ensures, kept, ducks, saved, reload: () => sb.RadioVoice.create(G), end: () => onEnd && onEnd() };
}

// #6903 row 2: the in-race commentator answers to ITS OWN source, not the engineer's radioPack toggle.
test("an announcer set to SYSTEM never touches the pack mid-race, even with the engineer pack on", () => {
  const r = radio({ packOn: true, voiceTune: { announcer: { source: "system", name: "Samantha" } }, announcer: { enabled: () => true } });
  r.ensures.length = 0;
  assert.equal(r.v.say("SAFETY CAR DEPLOYED", 6, "comm"), true);
  assert.ok(!r.ensures.includes("fable"), "no ~6 MB announcer fetch mid-race");
  assert.equal(r.packCalls.filter((c) => c.id).length, 0, "the pack is not asked to speak");
});

test("a RECORDED announcer speaks from its pack although the engineer pack is off", () => {
  const r = radio({ packOn: false, voiceTune: { announcer: { source: "recorded" } }, announcer: { enabled: () => true } });
  assert.equal(r.v.say("SAFETY CAR DEPLOYED", 6, "comm"), true);
  const call = r.packCalls.find((c) => c.id);
  assert.ok(call, "pack.speak was called for the commentary");
  assert.equal(call.fx, "announcer");
  assert.deepEqual(r.spoken, [], "not the robot voice");
});

test("a line the pack covers is played from it, after the courtesy figure, and synthesis stays quiet", () => {
  const r = radio();
  assert.equal(r.v.say("BOX BOX BOX", 3, "info", 0.5), true);
  const call = r.packCalls.find((c) => c.id);
  assert.equal(call.id, "george");
  assert.equal(call.leadS, 0.5, "the words start after the figure, as synthesis' do");
  assert.deepEqual(r.spoken, [], "speech synthesis did not also say it");
  assert.equal(r.ducks.at(-1), true, "the music ducks under the recorded voice too");
  r.end();
  assert.equal(r.ducks.at(-1), false, "and comes back when it ends");
});

test("a selected engineer is persisted, prepared and played; any voice may take any channel, an unknown one is refused", () => {
  const r = radio();
  assert.equal(r.v.setRecordedVoice("radio", "michael"), true);
  assert.equal(r.v.recordedVoice("radio"), "michael");
  assert.equal(r.saved.get("voiceTune").radio.pack, "michael");
  assert.equal(r.reload().recordedVoice("radio"), "michael", "the selected pack survives reload");
  assert.equal(r.v.setRecordedVoice("radio", "missing"), false);
  assert.equal(r.v.say("BOX BOX BOX", 3, "info"), true);
  assert.equal(r.packCalls.find((c) => c.id).id, "michael", "a voice on its own channel speaks from its own pack");
  // The commentator's voice on the team radio: the same voice, the radio's words.
  assert.equal(r.v.setRecordedVoice("radio", "bella"), true);
  assert.equal(r.v.recordedPack("radio"), "bella-radio");
  assert.equal(r.ensures.at(-1), "bella-radio", "the pick prepares the pack the channel speaks from, not bella's own (#3110)");
  r.packCalls.length = 0;
  assert.equal(r.v.say("BOX BOX BOX", 3, "info"), true);
  assert.equal(r.packCalls.find((c) => c.id).id, "bella-radio");
  for (const sp of SPEAKERS_ALL) {
    assert.deepEqual(J(VoicePack.choices(sp)).map((c) => c.id).sort(), Object.keys(J(VoicePack.VOICES)).sort(), sp + " offers every voice");
    assert.equal(J(VoicePack.choices(sp))[0].id, RadioVoice.PACK_VOICE[sp], sp + ": the shipped default heads the list");
  }
});

test("pre-race announcer source is independent of the recorded race radio", () => {
  const old = radio({ voiceTune: { announcer: { name: "Samantha", rate: 1.1 } } });
  assert.equal(old.v.announcerPackOn(), false, "existing system announcer choices survive the upgrade");
  assert.equal(old.v.packOn(), true);
  const r = radio();
  assert.equal(r.v.announcerPackOn(), true);
  r.v.setTune("announcer", { name: "System presenter" });
  assert.equal(r.v.announcerPackOn(), false);
  assert.equal(r.v.packOn(), true);
  r.v.setPackOn(false);
  r.v.setRecordedVoice("announcer", "bella");
  assert.equal(r.v.packOn(), false, "a recorded presenter does not change race-radio source");
  assert.equal(r.v.announcerPackOn(), true);
  assert.equal(r.v.preview("announcer"), true);
  assert.equal(r.packCalls.find((c) => c.id).id, "bella");
  assert.equal(r.reload().announcerPackOn(), true, "the independent presenter source survives reload");
});

test("a cancelled recorded audition cannot start after its download; no platform speech while waiting", async () => {
  let resolve;
  const loading = new Promise((r) => { resolve = r; });
  const r = radio({ loading });
  assert.equal(r.v.preview("radio"), true);
  assert.deepEqual(r.spoken, []);
  r.v.stop();
  resolve(true); await loading; await Promise.resolve();
  assert.equal(r.packCalls.filter((c) => c.id).length, 0);
});

test("RECORDED never hands a race line to speech synthesis: a line no clip covers stays written; SYSTEM never asks the pack", async () => {
  // Speech synthesis is main-thread IPC, and on iPhone Safari every line it
  // spoke held the game up (docs/notes/VOICE-LAG-IPHONE-2026-10-01.md).
  const miss = radio({ covers: false });
  assert.equal(miss.v.say("BOX BOX BOX", 3, "info"), false, "not spoken");
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(miss.spoken, [], "and not by speech synthesis either");
  assert.equal(miss.v.debug().last.reason, "not-recorded", "the audio panel can say why");
  assert.equal(miss.v.busy(), false, "a written line does not hold the channel");
  miss.v.say("BOX BOX BOX", 3, "info");
  const gap = Object.entries(miss.v.debug().unrecorded);
  assert.equal(gap.length, 1, "each unrecorded line is tallied, not silently dropped (#5991)");
  assert.equal(gap[0][0].split("|")[1].toUpperCase(), "BOX BOX BOX");
  assert.equal(gap[0][1], 2, "repeats count, but log only once");
  const sys = radio({ packOn: false });
  sys.v.say("BOX BOX BOX", 3, "info");
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(sys.packCalls.filter((c) => c.id).length, 0, "the SYSTEM setting keeps every line on synthesis");
  assert.equal(sys.spoken.length, 1);
});

test("every race channel speaks in its own recorded voice and its own sound", async () => {
  assert.deepEqual(J(RadioVoice.PACK_VOICE), { radio: "george", announcer: "fable", control: "emma", coach: "heart" });
  const r = radio();
  for (const [kind, id, fx] of [["penalty-hit", "emma", "control"], ["coach", "heart", "coach"], ["comm", "fable", "announcer"], ["info", "george", "radio"]]) {
    r.packCalls.length = 0;
    if (kind === "comm") continue;   // commentary obeys the ANNOUNCER switch, which this harness has no module for
    r.v.say("5 SECOND PENALTY", 3, kind);
    const call = r.packCalls.find((c) => c.id);
    assert.equal(call && call.id, id, kind);
    assert.equal(call.fx, fx, kind + " has its own sound");
  }
  await new Promise((r2) => setTimeout(r2, 5));
  assert.deepEqual(r.spoken, [], "no channel reached speech synthesis");
});

// ── 4. The spotter ──────────────────────────────────────────────────────────

const run = (st, occ, secs, dt = 1 / 60) => {
  const out = [];
  for (let t = 0; t < secs; t += dt) { const k = Spotter.step(st, occ, dt); if (k) out.push(k); }
  return out;
};

test("a car alongside is called once, after the debounce, and 'clear' only follows a call", () => {
  const st = Spotter.fresh();
  assert.deepEqual(run(st, 0, 1), [], "nothing alongside, nothing said");
  assert.deepEqual(run(st, 1, 0.1), [], "a car darting in for 0.1 s is not called");
  assert.deepEqual(run(st, 0, 0.5), [], "...and its leaving is not a 'clear' either");
  assert.deepEqual(run(st, 1, 1), ["car left"]);
  assert.deepEqual(run(st, 3, 1), ["three wide"]);
  assert.deepEqual(run(st, 0, 1), ["clear"]);
});

test("one 'still there' when a car stays alongside, not one a second", () => {
  const st = Spotter.fresh();
  assert.deepEqual(run(st, 2, 10), ["car right", "still there"]);
});

test("occupancy: side by sign of lateral, across the start/finish wrap, pit-lane cars ignored", () => {
  const me = { s: 998, x: 0 };
  const LAP = 1000;
  assert.equal(Spotter.occupancy(me, [me, { s: 2, x: -2.5 }], LAP), 1, "4 m up the road over the line, on your left");
  assert.equal(Spotter.occupancy(me, [me, { s: 996, x: 2.5 }], LAP), 2, "on your right");
  assert.equal(Spotter.occupancy(me, [me, { s: 998, x: 0.3 }], LAP), 0, "dead in line is not alongside");
  assert.equal(Spotter.occupancy(me, [me, { s: 998, x: 6 }], LAP), 0, "a lane over is not alongside");
  assert.equal(Spotter.occupancy(me, [me, { s: 990, x: 2 }], LAP), 0, "8 m back is behind, not beside");
  assert.equal(Spotter.occupancy(me, [me, { s: 998, x: 2, pitState: "lane" }], LAP), 0);
  assert.equal(Spotter.occupancy(me, [me, { s: 998, x: 2, retired: true }], LAP), 0);
});

test("the spotter speaks only from the pack, and not over the engineer", () => {
  const said = [];
  const ids = [];
  const pack = { ensure() {}, busy: () => false, speak: (id, t) => { ids.push(id); said.push(t); return true; } };
  const store = new Map([["spotter", true]]);
  const me = { s: 500, x: 0, speed: 60 };
  const G = { state: "race", soundOn: true, player: me, cars: [me, { s: 501, x: -2.5 }], track: { total: 5000 },
    vTop: () => 90, radio: { pack, recordedVoice: () => "michael", volume: () => 1 }, store: { get: (k, d) => (store.has(k) ? store.get(k) : d), set: (k, v) => store.set(k, v) } };
  const s = Spotter.create(G);
  for (let i = 0; i < 30; i++) s.update(1 / 60);
  assert.deepEqual(said, ["Car left."]);
  assert.deepEqual(ids, ["michael"], "the spotter uses the selected engineer");
  store.set("spotter", false);
  G.cars[1].x = 2.5;
  for (let i = 0; i < 30; i++) s.update(1 / 60);
  assert.equal(said.length, 1, "SPOTTER off is silent");
  store.set("spotter", true);
  G.radio = { pack: null };
  for (let i = 0; i < 30; i++) s.update(1 / 60);
  assert.equal(said.length, 1, "no pack, no spotter — synthesis is too slow for 'car left'");
});

// ── 5. Regressions from the PR #294 audit ───────────────────────────────────

test("a side change the spotter cannot say yet stays pending, and is said when the channel frees — never lost", () => {
  const st = Spotter.fresh();
  let free = false;
  const out = [];
  for (let i = 0; i < 120; i++) {           // 2 s alongside, channel busy the whole time
    const k = Spotter.step(st, 1, 1 / 60, () => free);
    if (k) out.push(k);
  }
  assert.deepEqual(out, [], "nothing said while the engineer has the channel");
  free = true;
  for (let i = 0; i < 30; i++) { const k = Spotter.step(st, 1, 1 / 60, () => free); if (k) out.push(k); }
  assert.deepEqual(out, ["car left"], "the call is made the moment it can be — not skipped to 'still there'");
});

test("two spotter calls are at least GAP_S apart (lights-out is a wall of cars)", () => {
  const st = Spotter.fresh();
  const at = [];
  let t = 0;
  const seq = [1, 3, 2, 0];                  // left, three wide, right, clear — each held only 0.3 s
  for (const occ of seq) for (let i = 0; i < 18; i++) { t += 1 / 60; const k = Spotter.step(st, occ, 1 / 60); if (k) at.push(t); }
  for (let i = 1; i < at.length; i++) assert.ok(at[i] - at[i - 1] >= Spotter.GAP_S - 1e-9, `calls ${at.map((x) => x.toFixed(2))}`);
});

test("the spotter is silent while paused and once the player has taken the flag", () => {
  const said = [];
  const pack = { ensure() {}, busy: () => false, speak: (id, t) => { said.push(t); return true; } };
  const me = { s: 500, x: 0, speed: 60 };
  const G = { state: "race", soundOn: true, paused: true, player: me, cars: [me, { s: 501, x: -2.5 }], track: { total: 5000 },
    vTop: () => 90, radio: { pack, volume: () => 1, busy: () => false }, store: { get: (k, d) => (k === "spotter" ? true : d), set() {} } };
  const s = Spotter.create(G);
  for (let i = 0; i < 30; i++) s.update(1 / 60);
  G.paused = false; me.finished = true;
  for (let i = 0; i < 30; i++) s.update(1 / 60);
  assert.deepEqual(said, []);
  me.finished = false;
  G.radio.busy = () => true;                 // an engineer line waiting out its courtesy figure
  for (let i = 0; i < 30; i++) s.update(1 / 60);
  assert.deepEqual(said, [], "not over an engineer line that is about to start");
  G.radio.busy = () => false;
  for (let i = 0; i < 30; i++) s.update(1 / 60);
  assert.deepEqual(said, ["Car left."], "and called as soon as the channel is clear");
});

test("VoicePack keeps one transmission per channel: the engineer never cuts the spotter off", async () => {
  const man = { binary: integrity(8), clips: { "car left": [0, 4, 0.5], "box box box": [4, 4, 0.6] } };
  const handles = [];
  const GA = {
    now: () => 0, ctxGen: () => 1,
    decodeClip: () => Promise.resolve({ duration: 0.5 }),
    radioVoice: (parts, at, o) => { const h = { ch: o.channel, stopped: false, end: at + 0.5, stop() { h.stopped = true; } }; handles.push(h); return h; },
  };
  const sb = sandbox(["js/audio/voice-pack.js"], {
    GameAudio: GA,
    fetch: (u) => Promise.resolve({ ok: true, json: () => Promise.resolve(man), arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)) }),
  });
  const P = sb.VoicePack.create({});
  await P.load("george");
  assert.equal(P.ready("george"), true);
  assert.equal(P.speak("george", "car left", { channel: "spotter" }), true);
  await new Promise((r) => setImmediate(r));
  assert.equal(P.busy("spotter"), true);
  P.stop("radio");                           // what RadioVoice.stop() now does
  assert.equal(handles[0].stopped, false, "an engineer preempt leaves the spotter call alone");
  assert.equal(P.speak("george", "box box box", { channel: "radio" }), true);
  await new Promise((r) => setImmediate(r));
  assert.equal(handles[0].stopped, false, "a new engineer line does not cut the spotter either");
  P.stop();
  assert.equal(handles.every((h) => h.stopped), true, "stop() with no channel cuts everything");
});

test("a context rebuild does not leave an old-clock end holding the channel (#11006 G353)", async () => {
  const man = { binary: integrity(8), clips: { "car left": [0, 4, 0.5] } };
  let now = 100, gen = 1, ends = 0;
  const handles = [];
  const sb = sandbox(["js/audio/voice-pack.js"], {
    GameAudio: { now: () => now, ctxGen: () => gen, decodeClip: () => Promise.resolve({ duration: 0.5 }),
      radioVoice: (_parts, at) => { const h = { end: at + 0.5, stop() { throw new Error("closed context"); } }; handles.push(h); return h; } },
    fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve(man), arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)) }),
  });
  const P = sb.VoicePack.create({}); await P.load("george");
  assert.equal(P.speak("george", "car left", { channel: "spotter", onEnd: () => { ends++; } }), true);
  await new Promise((r) => setImmediate(r));
  assert.equal(handles.length, 1, "precondition: the call is on the air");
  assert.ok(P.remaining("spotter") > 0 && P.remaining("spotter") < 1, "precondition: a sub-second lead on the live clock");
  gen = 2; now = 0;   // rebuilt context: new generation, near-0 clock
  assert.equal(P.remaining("spotter"), 0, "the stale end no longer reads as ~100 s of lead");
  assert.equal(P.busy("spotter"), false, "the channel is free for the next line");
  assert.equal(ends, 1, "the dead line still reports its end once, even though its stop() throws");
  assert.equal(P.speak("george", "car left", { channel: "spotter", budgetS: 1 }), true, "the next line is spoken");
});

test("VoicePack start notification requires decoded, valid, actually scheduled audio", async (t) => {
  for (const outcome of ["played", "decode-failed", "no-handle", "preempted", "invalid", "rebuilt", "budget-expired"]) {
    await t.test(outcome, async () => {
      const man = { binary: integrity(8), clips: { "car left": [0, 4, 0.5] } };
      let resolveDecode, rejectDecode, now = 0, gen = 1, valid = true, starts = 0, plays = 0;
      const sb = sandbox(["js/audio/voice-pack.js"], {
        GameAudio: { now: () => now, ctxGen: () => gen,
          decodeClip: () => new Promise((resolve, reject) => { resolveDecode = resolve; rejectDecode = reject; }),
          radioVoice: (_parts, at) => { plays++; return outcome === "no-handle" ? null : { end: at + 0.5, stop() {} }; } },
        fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve(man), arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)) }),
      });
      const p = sb.VoicePack.create({}); await p.load("george");
      assert.equal(p.speak("george", "car left", { channel: "intro", budgetS: 1,
        valid: () => valid, onStart: () => { starts++; } }), true);
      await new Promise((r) => setImmediate(r));
      assert.equal(starts, 0, "accepted audio still awaits decoding");
      if (outcome === "preempted") p.stop("intro");
      if (outcome === "invalid") valid = false;
      if (outcome === "rebuilt") gen++;
      if (outcome === "budget-expired") now = 2;
      if (outcome === "decode-failed") rejectDecode(new Error("decode failed"));
      else resolveDecode({ duration: 0.5 });
      await new Promise((r) => setImmediate(r));
      assert.equal(starts, outcome === "played" ? 1 : 0);
      assert.equal(plays, ["played", "no-handle"].includes(outcome) ? 1 : 0);
      p.stop("intro");
      assert.equal(starts, outcome === "played" ? 1 : 0, "termination never repeats the start notification");
    });
  }
});

test("a throwing or invalid start observer never releases playing audio or advances its completion", async (t) => {
  for (const observer of ["throws", "number", "object"]) for (const terminal of ["stop", "end"]) {
    await t.test(`${observer}, then ${terminal}`, async () => {
      const man = { binary: integrity(8), clips: { "car left": [0, 4, 0.5] } };
      const timers = new Map(), handles = [], logs = [];
      let seq = 0, ends = 0, starts = 0;
      const sb = sandbox(["js/audio/voice-pack.js"], {
        setTimeout(fn, ms) { const id = ++seq; timers.set(id, { fn, ms }); return id; },
        clearTimeout(id) { timers.delete(id); },
        Log: { info: (_channel, msg) => logs.push(msg) },
        GameAudio: { now: () => 0, ctxGen: () => 1, decodeClip: () => Promise.resolve({ duration: 0.5 }),
          radioVoice: (_parts, at) => {
            const h = { end: at + 0.5, stopped: false, stop() { h.stopped = true; } };
            handles.push(h); return h;
          } },
        fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve(man), arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)) }),
      });
      const p = sb.VoicePack.create({}); await p.load("george");
      const onStart = observer === "throws" ? () => { starts++; throw new Error("caption paint failed"); }
        : observer === "number" ? 7 : {};
      assert.equal(p.speak("george", "car left", { channel: "intro", onStart, onEnd: () => { ends++; } }), true);
      await new Promise((r) => setImmediate(r));
      assert.equal(handles.length, 1, "the real pack scheduled an audio handle");
      assert.equal(p.busy("intro"), true, "observer failures cannot orphan the playing handle");
      assert.equal(handles[0].stopped, false);
      assert.equal(ends, 0, "the queue cannot advance while this handle is playing");
      assert.equal(starts, observer === "throws" ? 1 : 0);
      assert.ok(logs.some((msg) => msg.includes(observer === "throws" ? "caption paint failed" : "observer is not a function")),
        "observer errors remain diagnosable");
      const finish = Array.from(timers.values()).find((timer) => timer.ms < 1000).fn;
      if (terminal === "stop") {
        p.stop("intro"); assert.equal(handles[0].stopped, true, "the lane still owns its stop handle");
      } else finish();
      assert.equal(p.busy("intro"), false);
      assert.equal(ends, 1);
      finish(); p.stop("intro");
      assert.equal(ends, 1, "late termination stays idempotent");
    });
  }
});

test("a failed fetch is retried later instead of disabling the pack for the session", async () => {
  let calls = 0;
  const sb = sandbox(["js/audio/voice-pack.js"], {
    GameAudio: { now: () => 0 },
    fetch: () => { calls++; return Promise.resolve({ ok: false, status: 404 }); },
  });
  const P = sb.VoicePack.create({});
  P.ensure("george");
  for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r));
  assert.equal(P.ensure("george"), "failed", "still failed inside the retry window");
  const n = calls;
  const realNow = Date.now;
  sb.Date = { now: () => realNow() + 31000 };
  vm.runInContext("Date = this.Date", sb);
  P.ensure("george");
  assert.ok(calls > n, "fetched again after the retry window");
});

test("'40%' is spoken as a word, so the tyre call comes from the pack", () => {
  assert.equal(say("TYRES AT 40%"), "tyres at 40 percent");
  assert.ok(VoicePack.compose(say("TYRES AT 85%"), hasKey), "85 and 'percent' are both recorded");
  assert.ok(VoicePack.compose(say("VER HAS BOXED — UNDERCUT ON, BOX NOW OR PUSH 2 LAPS"), hasKey), "a rival's code is its surname");
});

test("an engineer line waits for a spotter call on the air, and RadioVoice reports itself busy meanwhile", () => {
  const r = radio({ spotterLeft: 0.5 });
  assert.equal(r.v.say("BOX BOX BOX", 3, "info", 0.2), true);
  const call = r.packCalls.find((c) => c.id);
  assert.ok(call.leadS >= 0.58, `the line starts after the spotter's 0.5 s: lead ${call.leadS}`);
  assert.equal(r.v.busy(), true, "the spotter asks this before it keys up");
  r.end();
  assert.equal(r.v.busy(), false);
  assert.equal(RadioVoice.inert().busy(), false);
});

test("a timed-out clip retries in the same audio context and late completion cannot replace the retry", async () => {
  const man = { binary: integrity(8), clips: { left: [0, 4, 0.5], clear: [4, 4, 0.5] } };
  const timers = new Map(), decoded = [], played = [];
  let oldDecode;
  const sb = sandbox(["js/audio/voice-pack.js"], {
    setTimeout: (fn, ms) => { timers.set(fn, ms); return fn; },
    clearTimeout: (fn) => timers.delete(fn),
    fetch: async () => ({ ok: true, json: async () => man, arrayBuffer: async () => new ArrayBuffer(8) }),
    GameAudio: { now: () => 0, ctxGen: () => 1,
      decodeClip: () => {
        const id = decoded.length + 1;
        decoded.push(id);
        return id === 2 ? new Promise((resolve) => { oldDecode = resolve; }) : Promise.resolve(id);
      },
      radioVoice: (parts) => { played.push([...parts]); return { end: 0.5, stop() {} }; },
    },
  });
  const pack = sb.VoicePack.create({});
  await pack.load("george");
  const speak = async (text) => {
    assert.equal(pack.speak("george", text, { channel: "spotter" }), true);
    await new Promise((resolve) => setImmediate(resolve));
  };
  await speak("clear");
  await speak("left");
  for (const [fn, ms] of timers) if (ms === 4000) { timers.delete(fn); fn(); }
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(pack.busy("spotter"), false);
  await speak("left");
  assert.deepEqual(played, [[1], [3]], "retry plays the new decode");
  oldDecode(2);
  await speak("left");
  await speak("clear");
  assert.deepEqual(played, [[1], [3], [3], [1]], "both healthy cache entries still play");
  assert.equal(decoded.length, 3);
});

test("an AudioContext rebuilt while a line decodes drops the line instead of scheduling it on the old clock", async () => {
  const man = { binary: integrity(8), clips: { "car left": [0, 4, 0.5] } };
  let gen = 1, played = 0, decodeRes;
  const GA = {
    now: () => 0, ctxGen: () => gen,
    decodeClip: () => new Promise((r) => { decodeRes = r; }),
    radioVoice: () => { played++; return { end: 0.5, stop() {} }; },
  };
  const sb = sandbox(["js/audio/voice-pack.js"], {
    GameAudio: GA,
    fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve(man), arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)) }),
  });
  const P = sb.VoicePack.create({});
  await P.load("george");
  assert.equal(P.speak("george", "car left", { channel: "spotter" }), true);
  gen = 2;                                   // GameAudio.rebuildCtx() mid-decode
  decodeRes({ duration: 0.5 });
  await new Promise((r) => setImmediate(r)); await new Promise((r) => setImmediate(r));
  assert.equal(played, 0, "the line was scheduled on the dead context's clock");
  assert.equal(P.busy("spotter"), false, "the channel is held for a line that will never play");
});

test("spotter holds the overlap envelope and names the remaining side after three wide", () => {
  const me = { s: 10, x: 0 }, other = { s: 15.8, x: -2 };
  assert.equal(Spotter.occupancy(me, [me, other], 1000), 0);
  assert.equal(Spotter.occupancy(me, [me, other], 1000, 1), 1);
  other.s = 16.5;
  assert.equal(Spotter.occupancy(me, [me, other], 1000, 1), 0);
  other.s = NaN;
  assert.equal(Spotter.occupancy(me, [me, other], 1000), 0);
  other.s = 10; other.x = NaN;
  assert.equal(Spotter.occupancy(me, [me, other], 1000), 0);
  const st = Spotter.fresh();
  assert.deepEqual(run(st, 3, 1), ['three wide']);
  assert.deepEqual(run(st, 1, 1), ['car left']);
  assert.deepEqual(run(st, 0, .25), [], 'clear needs sustained separation');
  assert.deepEqual(run(st, 1, .5), [], 'brief dropout does not repeat the warning');
});

test("spotter never says still there while clearance is being debounced, and ignores invalid dt", () => {
  const st = Spotter.fresh();
  run(st, 1, 1);
  st.t = st.lastCallT + 4;
  assert.equal(Spotter.step(st, 0, .05), '');
  const before = J(st);
  assert.equal(Spotter.step(st, 1, Infinity), '');
  assert.deepEqual(J(st), before);
});

test("routine speech yields to the spotter but race control and pit calls keep priority", () => {
  for (const kind of ['info', 'coach', 'comm', 'race', 'box', 'warning', 'penalty-hit']) {
    const r = radio();
    // Commentary obeys a separate switch; exercise the remaining routine kinds here.
    if (kind === 'comm') continue;
    assert.equal(r.v.say('BOX BOX BOX', 4, kind, .5), true);
    const routine = ['info', 'coach'].includes(kind);
    assert.equal(r.v.yieldToSpotter(), routine, kind);
    assert.equal(r.v.busy(), !routine, kind);
    r.v.stop();
  }
});

test("spotter interrupts routine speech only with a ready clip, retains awareness when muted, and stops on retirement", () => {
  let ready = false, busy = true, yielded = 0, stopped = 0, valid;
  const said = [], me = { s: 100, x: 0, speed: 60 };
  const pack = { ensure() {}, plan: () => ready, busy: ch => ch ? false : busy,
    stop() { stopped++; }, speak(id, text, opt) { said.push(text); valid = opt.valid; return true; } };
  const G = { state: 'race', soundOn: true, player: me, cars: [me, { s: 100, x: -2 }], track: { total: 1000 },
    vTop: () => 100, store: { get: (k, d) => (k === "spotter" ? true : d) }, radio: { pack, busy: () => busy, volume: () => 1,
      yieldToSpotter() { yielded++; busy = false; } } };
  const s = Spotter.create(G);
  for (let i = 0; i < 10; i++) s.update(.05);
  assert.equal(yielded, 0, 'a loading pack cannot cut a useful line');
  ready = true; s.update(.05);
  assert.deepEqual(said, ['Car left.']); assert.equal(yielded, 1);
  assert.equal(valid(), true);
  G.cars[1].s += 20;
  assert.equal(valid(), false, 'a car that left while decoding is not called');
  for (let i = 0; i < 20; i++) s.update(.05);
  assert.deepEqual(said, ['Car left.'], 'discarded speech is not followed by an orphan clear call');
  G.cars[1].s = 100; G.soundOn = false; s.update(.05);
  assert.equal(s.occupied(), true, 'muting speech does not invite coach chatter alongside');
  me.retired = true; s.update(.05);
  assert.equal(s.occupied(), false); assert.ok(stopped > 0);
});

test("recorded engineer and spotter packs do not depend on speechSynthesis existing", () => {
  const calls = [];
  const pack = { ensure() {}, stop() {}, remaining: () => 0, speak: (...a) => { calls.push(a); return true; } };
  const sb = sandbox(['js/core/mat4.js', 'js/audio/radio-voice.js'], { window: {}, GameAudio: {}, VoicePack: { create: () => pack } });
  const v = sb.RadioVoice.create({ state: 'race', soundOn: true, store: { get: (k, d) => d, set() {} } });
  assert.equal(v.pack, pack);
  v.setEnabled(true);
  assert.equal(v.say('BOX BOX BOX', 4, 'race'), true);
  assert.equal(calls.length, 1);
  assert.deepEqual(J(v.voiceList('radio')), []);
  v.stop();
  assert.equal(v.say('KEEP INPUTS SMOOTH', 4, 'coach'), true, 'the coach has a recorded voice too');
  assert.equal(calls.length, 2);
});

test("ensureStaged fetches lap-1 engineer before coach; announcer is not stage-fetched (D·DP8)", async () => {
  const order = [];
  const pending = new Map();
  const man = { binary: integrity(4), clips: { hello: [0, 4, 0.5] } };
  const packResponse = () => ({
    ok: true,
    json: async () => man,
    arrayBuffer: async () => new ArrayBuffer(4),
  });
  const deferFetch = (url) => {
    order.push(url);
    let resolve;
    const promise = new Promise((r) => { resolve = r; });
    pending.set(url, () => resolve(packResponse()));
    return promise;
  };
  const resolveFetch = (url) => {
    const go = pending.get(url);
    assert.ok(go, "unexpected resolve: " + url);
    pending.delete(url);
    go();
  };
  const drain = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); await new Promise(setImmediate); };
  const sb = sandbox(["js/audio/voice-pack.js"], {
    GameAudio: { now: () => 0 },
    fetch: deferFetch,
  });
  const P = sb.VoicePack.create({});
  P.ensureStaged([["george"], ["heart", "fable"]]);
  await drain();
  assert.equal(order.length, 2, "tier 0 alone before engineer loads settle");
  assert.ok(order.every((u) => u.includes("george.")), "only engineer fetches started");
  resolveFetch("assets/voice/george.json");
  resolveFetch("assets/voice/george.bin");
  await P.load("george");
  await drain();
  assert.equal(order.length, 4, "coach tier starts; announcer stays off the wire");
  const idx = (id, ext) => order.findIndex((u) => u.endsWith(`${id}.${ext}`));
  assert.ok(idx("george", "json") >= 0 && idx("george", "bin") >= 0, "engineer pack started");
  const coachStart = Math.min(idx("heart", "json"), idx("heart", "bin"));
  assert.ok(coachStart > idx("george", "bin"), "coach waits until engineer tier finishes");
  assert.equal(idx("fable", "bin"), -1, "fable.bin is not requested by ensureStaged");
  assert.equal(idx("fable", "json"), -1, "fable.json is not requested by ensureStaged");
  assert.equal(P.ready("george"), true, "engineer ready while coach was still fetching");
  assert.equal(P.ready("heart"), false, "coach still pending when engineer is ready");
  assert.equal(P.ready("fable"), false, "announcer never stage-fetched");
  assert.equal(pending.size, 2, "only coach fetches in flight");
  for (const url of [...pending.keys()]) resolveFetch(url);
  await P.load("heart");
  assert.equal(P.ready("heart"), true, "coach ready after tier 1 settles");
  const fableP = P.load("fable");
  await drain();
  assert.equal(pending.size, 2, "explicit load starts the announcer pair");
  for (const url of [...pending.keys()]) resolveFetch(url);
  assert.equal(await fableP, true, "announcer loads on explicit ensure/load after stage");
  assert.equal(P.ready("fable"), true);
  assert.deepEqual([...new Set(order)].sort(), ["assets/voice/fable.bin", "assets/voice/fable.json",
    "assets/voice/george.bin", "assets/voice/george.json", "assets/voice/heart.bin", "assets/voice/heart.json"]);
});

test("race-load gate does not request fable.bin until the gate opens (D·DP8)", async () => {
  const requested = [];
  const man = { binary: integrity(4), clips: { hello: [0, 4, 0.5] } };
  const sb = sandbox(["js/audio/voice-pack.js"], {
    GameAudio: { now: () => 0 },
    fetch: (url) => {
      requested.push(url);
      return Promise.resolve({ ok: true, json: async () => man, arrayBuffer: async () => new ArrayBuffer(4) });
    },
  });
  const P = sb.VoicePack.create({});
  P.raceLoadGate(true);
  P.ensureStaged([["george"], ["heart", "fable"]]);
  P.ensure("fable");
  await new Promise(setImmediate);
  assert.equal(requested.some((u) => u.includes("fable.")), false, "fable.bin not requested during race load");
  assert.ok(requested.some((u) => u.includes("george.")), "engineer still prefetches under the gate");
  assert.deepEqual(J(P.debug().deferred).sort(), ["fable"], "announcer queued for after lights-out");
  P.raceLoadGate(false);
  assert.ok(await until(() => P.ready("fable")), "flush after gate opens");
  assert.ok(requested.some((u) => u.endsWith("fable.bin")), "fable.bin fetched only after the gate opens");
});

// #10159 V1: the gate held a COLD announcer pack over the whole flyby, so announcer-recorded's load() resolved
// false and the pre-race welcome was silent. load() is a read about to play: it passes the gate; ensure() does not.
test("load() fetches a cold announcer pack through the race-load gate; ensure() still waits", async () => {
  const requested = [];
  const man = { binary: integrity(4), clips: { hello: [0, 4, 0.5] } };
  const sb = sandbox(["js/audio/voice-pack.js"], {
    GameAudio: { now: () => 0 },
    fetch: (url) => {
      requested.push(url);
      return Promise.resolve({ ok: true, json: async () => man, arrayBuffer: async () => new ArrayBuffer(4) });
    },
  });
  const P = sb.VoicePack.create({});
  P.raceLoadGate(true);
  P.ensure("fable");
  await new Promise(setImmediate);
  assert.equal(requested.some((u) => u.includes("fable.")), false, "a bare ensure() stays queued under the gate");
  assert.equal(await P.load("fable"), true, "the flyby's load() fetches the cold pack while the gate is still shut");
  assert.ok(requested.some((u) => u.endsWith("fable.bin")));
  assert.deepEqual(J(P.debug().deferred), [], "a loaded pack leaves the deferred queue");
  assert.equal(J(P.debug()).raceLoad, true, "the gate itself stays shut for everything else");
});

test("a cold announcer pack starts loading at the flyby, before race/count (#10159 V1)", async () => {
  const requested = [];
  const man = { binary: integrity(4), clips: { hello: [0, 4, 0.5] } };
  const sb = sandbox(["js/core/mat4.js", "js/audio/voice-pack.js", "js/audio/radio-voice.js"], {
    window: { speechSynthesis: { speak() {}, cancel() {}, resume() {}, getVoices: () => [] }, SpeechSynthesisUtterance: function (t) { this.text = t; } },
    GameAudio: { setRadioDuck() {}, radioStingStop() {} },
    fetch: (url) => {
      requested.push(url);
      return Promise.resolve({ ok: true, json: async () => man, arrayBuffer: async () => new ArrayBuffer(4) });
    },
  });
  // The loading cover is up (the flyby): state reads "menu" and the gate poll holds the gate shut.
  const G = { soundOn: true, state: "menu", loadingScreen: { phase: () => "flyby" }, announcer: { enabled: () => true },
    store: { get: (k, d) => d, set() {} } };
  const v = sb.RadioVoice.create(G);
  v.setEnabled(true);
  v.prepare();
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(requested.some((u) => u.includes("fable.")), false, "race entry itself does not pull the announcer pack");
  // What announcer-recorded's play() does at the flyby: load() the announcer's pack.
  const id = v.recordedPack("announcer");
  assert.equal(await v.pack.load(id), true, "the pack is ready while G.state is still " + G.state);
  assert.ok(requested.some((u) => u.endsWith(id + ".bin")), "the announcer pack was fetched before race/count");
  v.releaseRaceLoadGate();
});

test("RadioVoice.prepare does not request fable.bin during race load (D·DP8)", async () => {
  const requested = [];
  const man = { binary: integrity(4), clips: { hello: [0, 4, 0.5] } };
  const sb = sandbox(["js/core/mat4.js", "js/audio/voice-pack.js", "js/audio/radio-voice.js"], {
    window: { speechSynthesis: { speak() {}, cancel() {}, resume() {}, getVoices: () => [] }, SpeechSynthesisUtterance: function (t) { this.text = t; } },
    GameAudio: { setRadioDuck() {}, radioStingStop() {} },
    fetch: (url) => {
      requested.push(url);
      return Promise.resolve({ ok: true, json: async () => man, arrayBuffer: async () => new ArrayBuffer(4) });
    },
  });
  const G = { soundOn: true, state: "menu", announcer: { enabled: () => true }, store: { get: (k, d) => d, set() {} } };
  const v = sb.RadioVoice.create(G);
  v.setEnabled(true);
  v.prepare();
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(requested.some((u) => u.includes("fable.")), false, "prepare must not pull fable.bin on the load path");
  assert.ok(requested.some((u) => u.includes("george.")), "prepare still warms the engineer pack");
  G.state = "race";
  v.releaseRaceLoadGate();
  assert.ok(await until(() => requested.some((u) => u.endsWith("fable.bin"))), "announcer pack starts once the race-load gate opens");
  v.releaseRaceLoadGate();
});

// #2319: `ready()` awaits a real async SubtleCrypto SHA-256 since #2271, so a
// fixed count of setImmediate ticks is not a bound — under load (loadavg ~7)
// 20 ticks was short in 1 of 3 runs. Poll the condition against the wall
// clock instead (the shape tools/check/wait-polling-lint.mjs asks of browser
// waits): a generous bound, a timer between probes, and a verdict.
async function until(cond, { timeoutMs = 2000, stepMs = 5 } = {}) {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > timeoutMs) return false;
    await new Promise((r) => setTimeout(r, stepMs));
  }
  return true;
}

test("ensureStaged does not refetch a pack that is already ready", async () => {
  let calls = 0;
  const sb = sandbox(["js/audio/voice-pack.js"], {
    GameAudio: { now: () => 0 },
    fetch: () => { calls++; return Promise.resolve({ ok: true, json: async () => ({ binary: integrity(4), clips: { a: [0, 4, 1] } }), arrayBuffer: async () => new ArrayBuffer(4) }); },
  });
  const P = sb.VoicePack.create({});
  P.ensureStaged([["george"]]);
  assert.ok(await until(() => P.ready("george")), "george is ready within the wall-clock bound");
  assert.equal(calls, 2);
  P.ensureStaged([["george"], ["heart"]]);
  assert.ok(await until(() => P.ready("heart")), "heart is ready within the wall-clock bound");
  assert.equal(calls, 4, "only the not-yet-loaded pack is fetched");
});

test("RadioVoice ensureVoices stages the engineer pack ahead of coach and announcer", async () => {
  const order = [];
  const delay = (ms) => new Promise((r) => setTimeout(r, ms));
  const man = { binary: integrity(4), clips: { hello: [0, 4, 0.5] } };
  const sb = sandbox(["js/core/mat4.js", "js/audio/voice-pack.js", "js/audio/radio-voice.js"], {
    window: { speechSynthesis: { speak() {}, cancel() {}, resume() {}, getVoices: () => [] }, SpeechSynthesisUtterance: function (t) { this.text = t; } },
    GameAudio: { setRadioDuck() {}, radioStingStop() {} },
    fetch: (url) => {
      order.push(url);
      return delay(url.includes("george.") ? 40 : 5).then(() => Promise.resolve({
        ok: true, json: async () => man, arrayBuffer: async () => new ArrayBuffer(4),
      }));
    },
  });
  const G = { soundOn: true, state: "race", announcer: { enabled: () => true }, store: { get: (k, d) => d, set() {} } };
  const v = sb.RadioVoice.create(G);
  v.setEnabled(true);
  v.say("P3. NICE MOVE", 3, "info");
  const deadline = Date.now() + 2000;
  while (Date.now() < deadline && !order.some((u) => u.includes("heart."))) await delay(10);
  assert.ok(order.some((u) => u.includes("heart.")), "coach pack fetch started");
  const coachJson = order.findIndex((u) => u.endsWith("heart.json"));
  const engBin = order.findIndex((u) => u.endsWith("george.bin"));
  assert.ok(engBin >= 0 && coachJson > engBin, "first-race ensure starts engineer before coach");
});

test("loading a selected pack is shared and never fetches the alternatives", async () => {
  const requested = [];
  const sb = sandbox(["js/audio/voice-pack.js"], { fetch: (url) => {
    requested.push(url);
    return Promise.resolve({ ok: true, json: async () => ({ binary: integrity(4), clips: { hello: [0, 4, 1] } }),
      arrayBuffer: async () => new ArrayBuffer(4) });
  } });
  const pack = sb.VoicePack.create({});
  assert.deepEqual(await Promise.all([pack.load("michael"), pack.load("michael")]), [true, true]);
  assert.deepEqual(requested.sort(), ["assets/voice/michael.bin", "assets/voice/michael.json"]);
  assert.equal(pack.ready("george"), false);
  assert.equal(pack.ready("bella"), false);
});

test("VoicePack drops a spotter warning whose situation changed during decoding", async () => {
  let decode, plays = 0, relevant = true;
  const sb = sandbox(['js/audio/voice-pack.js'], {
    GameAudio: { now: () => 0, ctxGen: () => 1, decodeClip: () => new Promise(r => { decode = r; }),
      radioVoice: () => { plays++; return { end: .5, stop() {} }; } },
    fetch: () => Promise.resolve({ ok: true, json: async () => ({ binary: integrity(4), clips: { 'car left': [0, 4, .5] } }), arrayBuffer: async () => new ArrayBuffer(4) }),
  });
  const pack = sb.VoicePack.create({}); await pack.load('george');
  assert.equal(pack.speak('george', 'car left', { channel: 'spotter', valid: () => relevant }), true);
  relevant = false; decode({ duration: .5 });
  await new Promise(r => setImmediate(r));
  assert.equal(plays, 0); assert.equal(pack.busy(), false);
});

test('the engineer TEST previews the selected recorded source; SYSTEM previews synthesis', async () => {
  const rec=radio(); assert.equal(rec.v.preview('radio'),true);
  assert.ok(rec.packCalls.some(c=>c.id==='george')); assert.deepEqual(rec.spoken,[]);
  assert.equal(rec.v.busy(),true); rec.v.stop();
  const sys=radio({packOn:false}); assert.equal(sys.v.preview('radio'),true);
  assert.equal(sys.packCalls.filter(c=>c.id).length,0); assert.equal(sys.spoken.length,1); sys.v.stop();
});


test('engineer waits for the full spotter clip, and behind a still-decoding one uses a bounded lead instead of being dropped', () => {
  const long = radio({spotterLeft: 1.8});
  assert.equal(long.v.say('BOX BOX BOX', 5, 'info'), true);
  assert.ok(long.packCalls.find(c => c.id).leadS >= 1.88);
  long.v.stop();
  // remaining() is Infinity while the spotter clip decodes; that used to make the
  // budget -Infinity ("too-long") and the BOX line was lost with no retry.
  const pending = radio({spotterLeft: Infinity});
  assert.equal(pending.v.say('BOX BOX BOX', 5, 'info'), true);
  const call = pending.packCalls.find(c => c.id);
  assert.ok(call, 'the line is spoken');
  assert.ok(call.leadS >= 0.6 && call.leadS < 1, 'behind a bounded 0.6 s lead, got ' + call.leadS);
  assert.deepEqual(pending.spoken, []);
  pending.v.stop();
});

test('recorded decoding consumes the card budget and pending clips have no known finish time', async () => {
  for (const delay of [0.1, 1.5]) {
    let now = 0, resolve, ends = 0;
    const plays = [];
    const sb = sandbox(['js/audio/voice-pack.js'], {
      GameAudio: { now: () => now, ctxGen: () => 1,
        decodeClip: () => new Promise(r => { resolve = r; }),
        radioVoice: (parts, at) => { plays.push(at); return {end:at + 0.5, stop(){}}; } },
      fetch: () => Promise.resolve({ok:true, json:async()=>({binary:integrity(4),clips:{'car left':[0,4,0.5]}}), arrayBuffer:async()=>new ArrayBuffer(4)}),
    });
    const pack = sb.VoicePack.create({}); await pack.load('george');
    assert.equal(pack.speak('george','car left',{channel:'spotter',budgetS:1,onEnd(){ends++;}}),true);
    assert.equal(pack.remaining('spotter'),Infinity,'decoding cannot promise an end time');
    now = delay; resolve({duration:0.5}); await new Promise(r => setImmediate(r));
    assert.equal(plays.length, delay < 1 ? 1 : 0);
    if (delay < 1) assert.ok(Number.isFinite(pack.remaining('spotter')));
    else { assert.equal(pack.busy(),false); assert.equal(ends,1); }
    pack.stop(); assert.equal(ends,1,'completion fires once even after a late stop');
  }
});

test("the decoded clip cache is bounded by SECONDS per voice, oldest out first (perf-memory M-5)", async () => {
  // 80 clips with no size cap could pin ~160 s of announcer PCM (~30 MB). Each
  // clip here is 4 s, so a phone's 24 s budget holds six and desktop's 90 s twenty-two.
  const clips = {};
  for (let i = 0; i < 40; i++) clips["w" + i] = [i * 4, 4, 4];
  const run = async (isMobile) => {
    const decoded = [];
    const sb = sandbox(["js/audio/voice-pack.js"], {
      ...(isMobile ? { GLX: { isMobile: true } } : {}),
      GameAudio: { now: () => 0, ctxGen: () => 1,
        decodeClip: (ab) => { decoded.push(ab.byteLength); return Promise.resolve({ duration: 4 }); },
        radioVoice: (parts, at) => ({ end: at, stop() {} }) },
      fetch: (u) => Promise.resolve({ ok: true, json: () => Promise.resolve({ binary: integrity(160), clips }), arrayBuffer: () => Promise.resolve(new ArrayBuffer(160)) }),
    });
    const P = sb.VoicePack.create({});
    assert.equal(await P.load("george"), true);
    for (let i = 0; i < 30; i++) { P.speak("george", "w" + i, { channel: "radio" }); await new Promise((r) => setImmediate(r)); }
    const d = J(P.debug());
    const n = decoded.length;
    P.speak("george", "w29", { channel: "radio" }); await new Promise((r) => setImmediate(r));
    const newestHit = decoded.length === n;
    P.speak("george", "w0", { channel: "radio" }); await new Promise((r) => setImmediate(r));
    return { d, newestHit, oldestRedecoded: decoded.length === n + 1 };
  };
  const phone = await run(true);
  assert.equal(phone.d.cacheS, 24);
  assert.ok(phone.d.cache.george.secs <= 24, `phone holds ${phone.d.cache.george.secs} s`);
  assert.equal(phone.d.cache.george.clips, 6);
  assert.ok(phone.newestHit, "the most recent clip is still decoded");
  assert.ok(phone.oldestRedecoded, "the oldest was evicted and decodes again from the kept .bin");
  const desk = await run(false);
  assert.equal(desk.d.cacheS, 90);
  assert.equal(desk.d.cache.george.clips, 22, "desktop: the larger budget, still under the 80-clip count bound");
});

test("one decoded-PCM budget across voice packs, flushed on quit (#4676)", async () => {
  const clips = {};
  for (let i = 0; i < 40; i++) clips["w" + i] = [i * 4, 4, 4];
  const sb = sandbox(["js/audio/voice-pack.js"], {
    GLX: { isMobile: true },
    GameAudio: { now: () => 0, ctxGen: () => 1, decodeClip: () => Promise.resolve({ duration: 4 }),
      radioVoice: (parts, at) => ({ end: at, stop() {} }) },
    fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({ binary: integrity(160), clips }), arrayBuffer: () => Promise.resolve(new ArrayBuffer(160)) }),
  });
  const P = sb.VoicePack.create({});
  const ids = ["george", "fable", "bella", "emma"];
  for (const id of ids) assert.equal(await P.load(id), true);
  for (let i = 0; i < 12; i++) for (const id of ids) { P.speak(id, "w" + i, { channel: "radio" }); await new Promise((r) => setImmediate(r)); }
  const total = () => Object.values(J(P.debug().cache)).reduce((a, c) => a + c.secs, 0);
  assert.ok(total() > 0 && total() <= 24, `four voices hold ${total()} s`);
  P.flushDecoded();
  assert.equal(total(), 0, "quit-to-menu flush empties every voice");
  assert.equal(await P.load("george"), true, "the .bin survives the flush");
});

test("#4274 item 9: a ready pack is held as a Blob outside the JS heap; each clip decodes its exact byte slice", async () => {
  const body = new Uint8Array(160).map((_, i) => i);
  const clips = { a: [16, 8, 1], b: [100, 20, 1] };
  const seen = [];
  const mk = (extra) => sandbox(["js/audio/voice-pack.js"], Object.assign({
    GLX: { isMobile: true },
    GameAudio: { now: () => 0, ctxGen: () => 1, decodeClip: (ab) => { seen.push(Array.from(new Uint8Array(ab))); return Promise.resolve({ duration: 1 }); },
      radioVoice: (parts, at) => ({ end: at, stop() {} }) },
    fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({ binary: { sha256: createHash("sha256").update(body).digest("hex"), bytes: 160 }, clips }), arrayBuffer: () => Promise.resolve(body.slice().buffer) }),
  }, extra));
  for (const [label, extra, heap] of [["Blob", { Blob }, 0], ["no Blob", {}, 160]]) {
    seen.length = 0;
    const P = mk(extra).VoicePack.create({});
    assert.equal(await P.load("george"), true, label);
    assert.equal(J(P.debug().formats).george.bytes, 160, label + ": the pack's size is still reported");
    assert.equal(J(P.debug().heapBytes).george, heap, label + ": JS-heap bytes held for the pack");
    assert.equal(P.speak("george", "a b", { channel: "radio" }), true);
    for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r));
    assert.deepEqual(seen, [Array.from(body.slice(16, 24)), Array.from(body.slice(100, 120))], label + ": the same bytes reach decodeAudioData");
  }
});

test("#15620 A3: a streamed pack goes into its Blob chunk by chunk, with no joined copy on the main thread", async () => {
  const body = new Uint8Array(160).map((_, i) => i);
  const seen = [], sized = [];
  const Counting = class extends Uint8Array { constructor(...a) { super(...a); if (typeof a[0] === "number") sized.push(a[0]); } };
  const stream = () => { let at = 0; return { getReader: () => ({ read: () => Promise.resolve(at < 160 ? { done: false, value: body.slice(at, at += 40) } : { done: true }) }) }; };
  const mk = (extra, sha) => sandbox(["js/audio/voice-pack.js"], Object.assign({
    Uint8Array: Counting,
    GameAudio: { now: () => 0, ctxGen: () => 1, decodeClip: (ab) => { seen.push(Array.from(new Uint8Array(ab))); return Promise.resolve({ duration: 1 }); },
      radioVoice: (parts, at) => ({ end: at, stop() {} }) },
    fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({ binary: { sha256: sha, bytes: 160 }, clips: { a: [36, 8, 1] } }), body: stream() }),
  }, extra)).VoicePack.create({});
  const good = createHash("sha256").update(body).digest("hex");
  for (const [label, extra, joins] of [["Blob", { Blob }, 0], ["no Blob", {}, 1]]) {
    seen.length = sized.length = 0;
    const P = mk(extra, good);
    assert.equal(await P.load("george"), true, label + ": the digest still passes");
    assert.equal(sized.filter((n) => n === 160).length, joins, label + ": whole-pack arrays joined by hand");
    assert.equal(J(P.debug().formats).george.bytes, 160, label);
    assert.equal(P.speak("george", "a", { channel: "radio" }), true);
    for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r));
    assert.deepEqual(seen, [Array.from(body.slice(36, 44))], label + ": a clip across a chunk edge decodes its exact bytes");
  }
  assert.equal(await mk({ Blob }, "0".repeat(64)).load("george"), false, "a wrong digest is still refused");
});

// THE PIT GARAGE STOPS THE RADIO. openPitWork freezes the race behind
// #carsetup WITHOUT the pause card, so the #pausemenu observer that halts the
// radio never fires, and the frozen card never ages out: an engineer line, a
// spotter clip and the hiss bed played on over the garage. halt() is the pause
// card's own stop — every channel, duck released — and the garage calls it.
test("the pit garage halts every radio channel the way the pause card does", () => {
  const r = radio();
  assert.equal(r.v.say("BOX BOX BOX", 3, "info", 0.5), true);
  assert.equal(r.v.busy(), true, "precondition: a line is on air");
  assert.equal(r.ducks.at(-1), true, "precondition: the music is ducked under it");
  r.packCalls.length = 0;
  r.v.halt();
  assert.equal(r.v.busy(), false, "the line is gone");
  assert.equal(r.ducks.at(-1), false, "the music comes back up");
  assert.ok(r.packCalls.filter((c) => c === "stop").length >= 2, "the engineer channel and then every channel (the spotter's too) are cut");
  assert.equal(typeof RadioVoice.inert().halt, "function", "the inert radio carries it, so the call site needs no guard");
  const game = fs.readFileSync(path.join(ROOT, "js/game.js"), "utf8");
  const body = game.slice(game.indexOf("function openPitWork() {"), game.indexOf("function closePitWork() {"));
  assert.match(body, /paused = true;/, "precondition: found openPitWork");
  assert.doesNotMatch(body, /setPaused\(/, "precondition: the garage pauses without the card (so the observer cannot help)");
  assert.ok(body.indexOf("radioVoice.halt();") > 0 && body.indexOf("radioVoice.halt();") < body.indexOf('openGarage("pit")'),
    "openPitWork halts the radio before the garage opens");
  assert.match(body, /GameAudio\.stopRain\(\)/,
    "openPitWork stops rain with the engine — the garage is a pause without the card");
  const close = game.slice(game.indexOf("function closePitWork() {"), game.indexOf("function leaveGarage() {"));
  assert.match(close, /if \(wxArc\.viewRainfall\(\) > 0\.01\) GameAudio\.startRain\(\)/,
    "leaving the pit garage restarts rain the way RESUME does");
});

test("the spotter's idle early-outs reset nothing: 600 steps off / in the menu / in the pits cost zero pack.stop() calls (bug-hunt 3, 2026-10-10)", () => {
  // Before: every physics step while the spotter was OFF (the default), not racing or in the pits
  // allocated a fresh state and called pack.stop("spotter") — 600 steps, 601 stops, each a GC churn
  // on a phone. A state that never spoke has nothing to stop.
  let stops = 0, on = false;
  const pack = { stop: () => { stops++; }, busy: () => false, ensure() {}, plan: () => true, speak: () => false };
  const G = {
    state: "menu", paused: false, player: null, track: null, cars: null, soundOn: true, vTop: () => 90,
    store: { get: (k, d) => (k === "spotter" ? on : d) },
    radio: { pack, volume: () => 1, recordedPack: () => "george", busy: () => false },
  };
  const sp = Spotter.create(G);
  for (let i = 0; i < 600; i++) sp.update(1 / 60, false);
  assert.equal(stops, 0, "menu: nothing to stop");
  // Racing with the spotter OFF: occupancy is still computed (race-radio holds routine lines in traffic)…
  G.state = "race"; G.track = { total: 1000 };
  G.player = { s: 500, x: 0, speed: 60, pitState: "none" };
  G.cars = [G.player, { s: 502, x: -2.5, pitState: "none" }];
  for (let i = 0; i < 60; i++) sp.update(1 / 60, false);
  assert.equal(sp.occupied(), true, "race-radio still reads a car alongside with the spotter off");
  assert.equal(stops, 0, "…and the off branch stops nothing");
  G.player.pitState = "lane";
  for (let i = 0; i < 60; i++) sp.update(1 / 60, false);
  assert.equal(stops, 0, "pits: nothing to stop");
  G.player.pitState = "none";
  // Spotter ON with a car alongside: the state goes dirty (a side is being debounced, a call made) —
  // now a reset IS owed, exactly once, when the race ends.
  on = true;
  for (let i = 0; i < 30; i++) sp.update(1 / 60, false);
  G.state = "menu";
  for (let i = 0; i < 60; i++) sp.update(1 / 60, false);
  assert.equal(stops, 1, "a state that was in use is reset — once");
});


test("a stalled pack body times out, releases staged tiers, and respects retry delay", async () => {
  const timers = new Map(), calls = []; let now = 0, timerId = 0, late;
  const sb = sandbox(["js/audio/voice-pack.js"], {
    Date: { now: () => now }, AbortController,
    setTimeout: (fn, ms) => { timers.set(++timerId, { fn, ms }); return timerId; },
    clearTimeout: (id) => timers.delete(id),
    fetch: async (url) => { calls.push(url); return { ok: true,
      json: async () => ({ binary: integrity(4), clips: { hello: [0, 4, 1] } }),
      arrayBuffer: () => url.includes("george") ? new Promise((res) => { late = res; }) : Promise.resolve(new ArrayBuffer(4)),
    }; },
  });
  const drain = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); await new Promise(setImmediate); };
  const P = sb.VoicePack.create({}); P.ensureStaged([["george"], ["heart"]]); await drain();
  assert.equal(calls.length, 2);
  const timeout = [...timers.values()].find((t) => t.ms === 15000); assert.ok(timeout);
  timeout.fn(); await drain();
  assert.ok(calls.some((url) => url.includes("heart")), "lower tier starts when the failed tier settles");
  await P.load("heart");
  assert.equal(P.ready("heart"), true, "lower tiers proceed after fetch or body timeout");
  late(new ArrayBuffer(4)); await drain();
  assert.equal(P.ready("george"), false, "late body cannot revive a failed attempt");
  P.ensure("george"); await drain(); assert.equal(calls.length, 4);
  now = 120000; P.ensure("george"); await drain(); assert.equal(calls.length, 6);
});

test("selecting a channel's saved recording preserves the shared race voice source", () => {
  const r = radio();
  r.v.setPackOn(false);
  assert.equal(r.v.setRecordedVoice("radio", "michael"), true);
  assert.equal(r.v.recordedVoice("radio"), "michael");
  assert.equal(r.v.packOn(), false);
  assert.equal(r.saved.get("radioPack"), false);
});

test("a voice picked over, or the recorded radio switched off, frees the packs no channel speaks from (#3110)", async () => {
  const r = radio();
  assert.equal(r.v.setRecordedVoice("radio", "michael"), true);
  const keep = r.kept.at(-1);
  assert.ok(keep.includes("michael") && !keep.includes("george"), "the replaced engineer pack is not kept: " + keep);
  assert.ok(keep.includes(r.v.recordedPack("coach")), "the other channels keep theirs");
  r.v.setPackOn(false);
  assert.deepEqual(r.kept.at(-1).filter((id) => id !== r.v.recordedPack("announcer")), [], "recorded radio off keeps at most the presenter's pack");

  const calls = [];
  const sb = sandbox(["js/audio/voice-pack.js"], {
    fetch: async (url) => { calls.push(url); return { ok: true,
      json: async () => ({ binary: integrity(4), clips: { hello: [0, 4, 1] } }), arrayBuffer: async () => new ArrayBuffer(4) }; },
  });
  const P = sb.VoicePack.create({});
  await P.load("george"); await P.load("heart");
  P.releaseExcept(["heart"]);
  assert.equal(P.ready("george"), false, "the released pack is gone");
  assert.equal(P.ready("heart"), true, "the kept pack stays");
  assert.deepEqual(Object.keys(J(P.debug().voices)), ["heart"]);
  assert.equal(await P.load("george"), true, "a released pack loads again on demand");
  assert.equal(calls.filter((u) => u.includes("george")).length, 4);
});

test("a voice deselected during fetch releases its pack when the load settles", async () => {
  for (const fail of [false, true]) {
    const pending = [];
    const sb = sandbox(["js/audio/voice-pack.js"], {
      fetch: () => new Promise((resolve, reject) => pending.push({ resolve, reject })),
    });
    const P = sb.VoicePack.create({});
    const loaded = P.load("george");
    assert.equal(pending.length, 2, "one manifest and one binary request");
    P.releaseExcept([]);
    assert.equal(P.debug().voices.george, "loading", "the shared request can finish");
    for (const request of pending) {
      if (fail) request.reject(new Error("offline"));
      else request.resolve({ ok: true,
        json: async () => ({ binary: integrity(4), clips: { hello: [0, 4, 1] } }),
        arrayBuffer: async () => new ArrayBuffer(4) });
    }
    assert.equal(await loaded, false, fail ? "failed deselected pack stays unavailable" : "deselected pack is not retained ready");
    assert.deepEqual(J(P.debug().voices), {}, "settlement releases ready and failed deselected entries");
    assert.deepEqual(J(P.debug().cache), {}, "the removed entry owns no clip cache");
  }
});

test("keeping or requesting a pending voice again supersedes its deselection without refetching", async () => {
  for (const requestAgain of [false, true]) {
    const pending = [];
    const sb = sandbox(["js/audio/voice-pack.js"], {
      fetch: () => new Promise((resolve) => pending.push(resolve)),
    });
    const P = sb.VoicePack.create({});
    const loaded = P.load("george");
    P.releaseExcept([]);
    if (requestAgain) assert.equal(P.ensure("george"), "loading");
    else P.releaseExcept(["george"]);
    assert.equal(pending.length, 2, "reselection reuses the in-flight manifest and binary");
    for (const resolve of pending) resolve({ ok: true,
      json: async () => ({ binary: integrity(4), clips: { hello: [0, 4, 1] } }),
      arrayBuffer: async () => new ArrayBuffer(4) });
    assert.equal(await loaded, true, "the latest request keeps the settled pack");
    assert.equal(P.ready("george"), true);
    assert.ok(P.plan("george", "hello"), "the kept pack remains playable");
    assert.deepEqual(J(P.debug().voices), { george: "ready" });
    P.releaseExcept([]);
    assert.deepEqual(J(P.debug().voices), {}, "a subsequent deselection still frees it");
  }
});

test("deselected staged voices never start when the preceding pack settles", async () => {
  for (const fail of [false, true]) {
    const pending = [];
    const sb = sandbox(["js/audio/voice-pack.js"], {
      fetch: (url) => new Promise((resolve, reject) => pending.push({ url, resolve, reject })),
    });
    const P = sb.VoicePack.create({});
    P.ensureStaged([["george"], ["heart", "fable"]]);
    const first = P.load("george");
    assert.equal(pending.length, 2, "only the first tier has fetched");
    P.releaseExcept([]);
    for (const request of pending) {
      if (fail) request.reject(new Error("offline"));
      else request.resolve({ ok: true,
        json: async () => ({ binary: integrity(4), clips: { hello: [0, 4, 1] } }),
        arrayBuffer: async () => new ArrayBuffer(4) });
    }
    assert.equal(await first, false);
    await new Promise(setImmediate);
    assert.equal(pending.length, 2, "stale lower tiers issue neither manifest nor binary fetches");
    assert.deepEqual(J(P.debug().voices), {}, "no deselected tier becomes resident");
  }
});

test("a later keep, ensure, or staged request can reselect a queued voice", async () => {
  for (const select of ["keep", "ensure", "staged"]) {
    const pending = new Map(), calls = [];
    const sb = sandbox(["js/audio/voice-pack.js"], {
      fetch: (url) => { calls.push(url); return new Promise((resolve) => pending.set(url, resolve)); },
    });
    const P = sb.VoicePack.create({});
    const finish = (id) => {
      for (const ext of ["json", "bin"]) {
        const url = `assets/voice/${id}.${ext}`, resolve = pending.get(url);
        assert.ok(resolve, "expected pending request: " + url);
        pending.delete(url);
        resolve({ ok: true,
          json: async () => ({ binary: integrity(4), clips: { hello: [0, 4, 1] } }),
          arrayBuffer: async () => new ArrayBuffer(4) });
      }
    };
    P.ensureStaged([["george"], ["heart", "fable"]]);
    const first = P.load("george");
    P.releaseExcept([]);
    if (select === "keep") P.releaseExcept(["heart"]);
    else if (select === "ensure") P.ensure("heart");
    else P.ensureStaged([["heart"]]);
    finish("george");
    assert.equal(await first, false, "the deselected predecessor still releases");
    await new Promise(setImmediate);
    assert.equal(calls.filter((url) => url.includes("heart.")).length, 2, select + " reuses or starts exactly one pack load");
    assert.equal(calls.some((url) => url.includes("fable.")), false, "the other stale queued voice stays deselected");
    const selected = P.load("heart");
    finish("heart");
    assert.equal(await selected, true);
    assert.deepEqual(J(P.debug().voices), { heart: "ready" }, "only the selected voice remains");
    assert.equal(calls.length, 4, "old and new queues share the reselected pack request");
  }
});

// ── Opus twin (docs/notes/ASSET-COMPRESSION-2026-10-24.md) ──────────────────
// A pack's .json may name an Opus twin. It is fetched ONLY where a real decode
// of the probe clip succeeds; every other path, and every failure of the twin,
// plays the MP3 .bin exactly as before.
const digestOf = (u8) => ({ sha256: createHash("sha256").update(u8).digest("hex"), bytes: u8.byteLength });
function opusSandbox({ decodes, opusBytes, opusMeta, man }) {
  const urls = [], inits = [];
  const mp3 = new Uint8Array(8);   // integrity(8) is the digest of eight zero bytes
  const body = { "george.bin": mp3.buffer, "george.opus.bin": opusBytes.buffer };
  class FakeOAC {
    decodeAudioData(buf, ok, fail) {
      const magic = String.fromCharCode(...new Uint8Array(buf, 0, 4));
      const can = decodes.some((c) => ({ ogg: "OggS", webm: "\x1aE\xdf\xa3", caf: "caff" })[c] === magic);
      queueMicrotask(() => (can ? ok({ length: 2880 }) : fail(new Error("EncodingError"))));
    }
  }
  const pack = man || { binary: integrity(8), clips: { hello: [0, 8, 0.5] },
    opus: { container: "ogg", file: "george.opus.bin", binary: opusMeta || digestOf(opusBytes), clips: { hello: [0, opusBytes.byteLength, 0.48] } } };
  if (opusMeta === null) delete pack.opus.binary;
  const sb = sandbox(["js/audio/voice-pack.js"], {
    OfflineAudioContext: FakeOAC, atob: (s) => Buffer.from(s, "base64").toString("binary"), queueMicrotask,
    GameAudio: { now: () => 0, ctxGen: () => 1, decodeClip: () => Promise.resolve({ duration: 0.5 }) },
    fetch: (u, init) => { urls.push(u); inits.push(init); const f = u.split("/").pop();
      return Promise.resolve({ ok: true, json: () => Promise.resolve(pack), arrayBuffer: () => Promise.resolve(body[f].slice(0)) }); },
  });
  return { sb, urls, inits };
}

test("the Opus probe clips are real Ogg, WebM and CAF Opus files", () => {
  const src = read("js/audio/voice-pack.js");
  const b64 = (k) => Buffer.from(src.match(new RegExp(`\\b${k}: "([A-Za-z0-9+/=]+)"`))[1], "base64");
  assert.equal(b64("ogg").subarray(0, 4).toString("latin1"), "OggS");
  assert.ok(b64("ogg").includes(Buffer.from("OpusHead")), "an Ogg Opus stream");
  assert.deepEqual([...b64("webm").subarray(0, 4)], [0x1a, 0x45, 0xdf, 0xa3], "an EBML (WebM) file");
  assert.ok(b64("webm").includes(Buffer.from("A_OPUS")), "a WebM Opus track");
  assert.equal(b64("caf").subarray(0, 4).toString("latin1"), "caff");
  for (const k of ["ogg", "webm", "caf"]) assert.ok(b64(k).length < 1024, `${k} probe stays tiny`);
});

test("a browser that decodes Ogg Opus fetches the Opus twin and never the MP3", async () => {
  const opus = new Uint8Array([79, 103, 103, 83, 9]);
  const { sb, urls } = opusSandbox({ decodes: ["ogg", "webm"], opusBytes: opus });
  assert.deepEqual(J(await sb.VoicePack.codecs()), { ogg: true, webm: true, caf: false });
  const P = sb.VoicePack.create({});
  assert.equal(await P.load("george"), true);
  assert.deepEqual(urls.map((u) => u.split("/").pop()), ["george.json", "george.opus.bin"]);
  assert.deepEqual(J(P.debug().formats), { george: { fmt: "opus-ogg", bytes: 5 } });
  assert.equal(J(P.plan("george", "hello")).secs.toFixed(2), "0.48", "the twin's own clip table plans the line");
});

// #13716 row 3: create() runs no probe; only an Opus pack's ensure() pays the three OfflineAudioContext decodes.
test("VoicePack.create() makes no OfflineAudioContext until ensure() of an Opus pack", async () => {
  let made = 0;
  const mp3Only = { binary: integrity(8), clips: { hello: [0, 8, 0.5] } };
  for (const [man, want] of [[mp3Only, 0], [null, 3]]) {
    made = 0;
    const { sb } = opusSandbox({ decodes: ["ogg"], opusBytes: new Uint8Array([79, 103, 103, 83]), man });
    const Real = sb.OfflineAudioContext;
    sb.OfflineAudioContext = class extends Real { constructor(...a) { super(...a); made++; } };
    const P = sb.VoicePack.create({});
    assert.equal(made, 0, "create() alone probes nothing");
    assert.equal(await P.load("george"), true);
    assert.equal(made, want, man ? "an MP3-only pack never probes" : "an Opus pack probes each container once");
  }
});

test("a browser that cannot decode Opus keeps today's parallel MP3 fetch", async () => {
  const { sb, urls } = opusSandbox({ decodes: [], opusBytes: new Uint8Array([79, 103, 103, 83]) });
  assert.deepEqual(J(await sb.VoicePack.codecs()), { ogg: false, webm: false, caf: false });
  const P = sb.VoicePack.create({});
  P.ensure("george");
  assert.deepEqual(urls.map((u) => u.split("/").pop()).sort(), ["george.bin", "george.json"], "both requested at once, no twin");
  assert.equal(await P.load("george"), true);
  assert.equal(P.debug().formats.george.fmt, "mp3");
});

test("an Opus twin that fails its digest or lacks one falls back to the MP3, not to silence", async () => {
  for (const meta of [{ sha256: "0".repeat(64), bytes: 4 }, null]) {
    const { sb, urls, inits } = opusSandbox({ decodes: ["ogg"], opusBytes: new Uint8Array([79, 103, 103, 83]), opusMeta: meta });
    await sb.VoicePack.codecs();
    const P = sb.VoicePack.create({});
    assert.equal(await P.load("george"), true);
    assert.equal(P.debug().formats.george.fmt, "mp3");
    // A digest miss re-asks the twin once past the worker's cache (#7075); a twin with no digest is not re-asked.
    const twin = meta ? ["george.opus.bin", "george.opus.bin"] : ["george.opus.bin"];
    assert.deepEqual(urls.map((u) => u.split("/").pop()), ["george.json", ...twin, "george.bin"]);
    if (meta) assert.equal(inits[2] && inits[2].cache, "reload", "the re-ask bypasses the cache");
    assert.equal(J(P.plan("george", "hello")).secs.toFixed(2), "0.50", "MP3 offsets, not the twin's");
  }
});

test("a twin naming an unknown container or a path is ignored", async () => {
  for (const opus of [{ container: "mp4", file: "george.opus.bin" }, { container: "ogg", file: "../x.bin" }]) {
    const man = { binary: integrity(8), clips: { hello: [0, 8, 0.5] }, opus: { ...opus, binary: integrity(4), clips: { hello: [0, 4, 0.4] } } };
    const { sb, urls } = opusSandbox({ decodes: ["ogg", "webm", "caf"], opusBytes: new Uint8Array(4), man });
    await sb.VoicePack.codecs();
    const P = sb.VoicePack.create({});
    assert.equal(await P.load("george"), true);
    assert.equal(P.debug().formats.george.fmt, "mp3");
    assert.ok(!urls.some((u) => u.includes("..") || u.endsWith("opus.bin")), urls.join());
  }
});

// Perf hunt 7: the announcer's pack (fable, ~4-6 MB kept in the JS heap) speaks only commentary, which say()
// mutes with the ANNOUNCER switch off — TEAM RADIO alone used to fetch and keep it anyway.
test("the announcer pack is fetched only while the announcer speaks", () => {
  const staged = (r, id) => r.ensures.some((x) => x === id);
  const off = radio({ announcer: { enabled: () => false } });
  off.v.prepare();
  assert.equal(staged(off, "george"), true, "the race radio still prepares its own pack");
  assert.equal(staged(off, "fable"), false, "announcer off: no presenter pack");
  const on = radio({ announcer: { enabled: () => true } });
  on.v.prepare();
  assert.equal(staged(on, "fable"), true, "announcer on: the presenter pack is staged");
});

// ── #2501: author-time hardening (voicepack.mjs / voice-corpus.mjs) ──
test("voicepack CLI refuses unknown flags, valueless flags and a non-numeric --speed before any work", () => {
  const ok = parseCli(["--append", "--id", "george", "--speed", "1.08", "--out", "x"]);
  assert.equal(ok.flag("append"), true); assert.equal(ok.flag("opus"), false);
  assert.equal(ok.arg("id", "fable"), "george"); assert.equal(ok.arg("voice", "bm_george"), "bm_george");
  for (const [argv, re] of [[["--apend"], /unknown argument --apend/], [["george"], /unknown argument george/],
    [["--id"], /--id needs a value/], [["--id", "--append"], /--id needs a value/],
    [["--speed", "fast"], /--speed must be a positive number/], [["--speed", "0"], /positive/], [["--speed", "-1"], /positive/]]) {
    assert.throws(() => parseCli(argv), re, argv.join(" "));
  }
  // The CLI answers a typo with exit 2 and touches nothing (it used to run a full rebuild).
  const r = spawnSync(process.execPath, ["tools/gen/voicepack.mjs", "--apend", "--id", "george"], { cwd: ROOT, encoding: "utf8", timeout: 10000 });
  assert.equal(r.status, 2, r.stderr); assert.match(r.stderr, /unknown argument --apend/);
});

test("voicepack publishes every file through a temp and a rename, and a failed write leaves the old pack whole", () => {
  fs.mkdirSync(path.join(ROOT, "scratch"), { recursive: true });
  const dir = fs.mkdtempSync(path.join(ROOT, "scratch", "voice-publish-"));
  try {
    const bin = path.join(dir, "p.bin"), json = path.join(dir, "p.json");
    fs.writeFileSync(bin, "old bin"); fs.writeFileSync(json, "old json");
    // The index's directory is missing, so its temp write throws after the .bin's temp is written.
    assert.throws(() => publishFiles([[bin, "new bin"], [path.join(dir, "gone", "p.json"), "new json"]]));
    assert.equal(fs.readFileSync(bin, "utf8"), "old bin", "no file moves until every temp is written");
    assert.deepEqual(fs.readdirSync(dir).sort(), ["p.bin", "p.json"], "temps are cleaned up");
    publishFiles([[bin, "new bin"], [json, "new json"]]);
    assert.equal(fs.readFileSync(bin, "utf8"), "new bin"); assert.equal(fs.readFileSync(json, "utf8"), "new json");
    assert.deepEqual(fs.readdirSync(dir).sort(), ["p.bin", "p.json"]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("voicepack --append refuses a published binary that does not match its index", () => {
  const bin = Buffer.from("recorded bytes");
  const man = { clips: { box: [0, 6, 0.4], now: [6, 8, 0.5] }, binary: binaryIntegrity(bin) };
  checkPrior(man, bin, "george.bin");
  assert.throws(() => checkPrior(man, Buffer.from("recorded bytez"), "george.bin"), /does not match its index/);
  assert.throws(() => checkPrior({ clips: man.clips }, bin.subarray(0, 10), "legacy.bin"), /clip "now" .* outside the 10 B/);
  assert.throws(() => checkPrior({ clips: { box: [0, 6, 0] } }, bin, "z.bin"), /no duration/);
  // CLI: a tampered .bin stops the append with the published pack untouched.
  fs.mkdirSync(path.join(ROOT, "scratch"), { recursive: true });
  const dir = fs.mkdtempSync(path.join(ROOT, "scratch", "voice-prior-"));
  try {
    const clips = Object.fromEntries(fullPhrases("george", "radio").map(({ key }) => [key, [0, bin.length, 1.25]]));
    const pack = { v: 1, id: "george", voice: "bm_george", speaker: "radio", speed: 1.12, clips, binary: binaryIntegrity(bin) };
    fs.writeFileSync(path.join(dir, "george.json"), JSON.stringify(pack) + "\n");
    fs.writeFileSync(path.join(dir, "george.bin"), "tampered bytes");
    const r = spawnSync(process.execPath, ["tools/gen/voicepack.mjs", "--append", "--id", "george", "--out", dir,
      "--kokoro", path.join(dir, "missing")], { cwd: ROOT, encoding: "utf8", timeout: 10000 });
    assert.notEqual(r.status, 0); assert.match(r.stderr, /does not match its index/);
    assert.equal(fs.readFileSync(path.join(dir, "george.bin"), "utf8"), "tampered bytes");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("recordClips re-renders an empty cached encode and refuses a clip with no readable duration", async () => {
  const f = recordingFixture();
  try {
    const list = [{ key: "box", text: "Box" }];
    await recordClips({ ...f.opts, list });
    const mp3 = fs.readdirSync(f.dir).find((n) => n.endsWith(".mp3"));
    fs.writeFileSync(path.join(f.dir, mp3), "");   // an encode killed mid-write
    const again = await recordClips({ ...f.opts, list });
    assert.deepEqual(f.counts(), { loads: 2, generations: 2 }, "the empty cache file is a miss, not a hit");
    assert.ok(again.binary.length > 0 && again.clips.box[1] === again.binary.length);
    const silent = path.join(f.dir, "silent-probe.cjs");
    fs.writeFileSync(silent, `#!${process.execPath}\nconst a = process.argv.slice(2); if (a.length > 2) require("node:fs").writeFileSync(a.at(-1), "x");\n`, { mode: 0o755 });
    await assert.rejects(recordClips({ ...f.opts, list: [{ key: "now", text: "Now" }], getFFmpeg: () => silent }), /no duration for now_/);
  } finally { f.close(); }
});

test("voice-corpus writes nothing when a race failed, and publishes a full run by rename", () => {
  fs.mkdirSync(path.join(ROOT, "scratch"), { recursive: true });
  const dir = fs.mkdtempSync(path.join(ROOT, "scratch", "voice-corpus-"));
  try {
    const out = path.join(dir, "corpus.json");
    fs.writeFileSync(out, "previous corpus");
    const corpus = { radio: new Map([["BOX BOX", 2], ["ALPHA", 1]]), coach: new Map() };
    assert.throws(() => writeCorpus(out, corpus, ["spa: G.setInput is not a function"]), /1 of 6 races failed.*\n  spa: G\.setInput/s);
    assert.equal(fs.readFileSync(out, "utf8"), "previous corpus", "a partial run leaves the corpus as it was");
    writeCorpus(out, corpus, []);
    assert.deepEqual(JSON.parse(fs.readFileSync(out, "utf8")), { radio: ["ALPHA", "BOX BOX"], coach: [] });
    assert.deepEqual(fs.readdirSync(dir), ["corpus.json"]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// #5886: THE PACK LIMIT IS A STALL TIMER. One 15 s timer raced manifest + binary + hash, so a 4 MB announcer pack on a
// ~2 Mbps link failed at 15.0 s every time and was fetched again each RETRY_MS. A fake clock drives the timers; the
// binary arrives as a stream of chunks (its arrayBuffer() resolves only after the last one, like a real slow body).
function slowLink(chunks) {
  let now = 0, seq = 0;
  const timers = new Map(), waiting = [];
  const flush = async () => { for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r)); };
  const bytes = new Uint8Array(chunks.reduce((n, c) => n + c, 0)).map((_, i) => i & 255);
  const man = { binary: { sha256: createHash("sha256").update(bytes).digest("hex"), bytes: bytes.byteLength }, clips: { "car left": [0, 4, 0.5] } };
  let sent = 0, offset = 0;
  const reader = { read: () => new Promise((resolve) => waiting.push(resolve)) };
  const all = new Promise((resolve) => { reader.done = resolve; });
  const sb = sandbox(["js/audio/voice-pack.js"], {
    setTimeout(fn, ms) { const id = ++seq; timers.set(id, { fn, at: now + ms }); return id; },
    clearTimeout(id) { timers.delete(id); },
    GameAudio: { now: () => 0 },
    fetch: (url) => Promise.resolve(/\.json$/.test(url) ? { ok: true, json: () => Promise.resolve(man) }
      : { ok: true, body: { getReader: () => reader }, arrayBuffer: () => all }),
  });
  const P = sb.VoicePack.create({});
  // The next chunk (or the end of the body) reaches the page.
  const deliver = async () => {
    const resolve = waiting.shift();
    if (sent < chunks.length) {
      const c = bytes.slice(offset, offset + chunks[sent]);
      offset += chunks[sent++];
      if (resolve) resolve({ done: false, value: c });
      if (sent === chunks.length) { reader.done(bytes.buffer.slice(0)); await flush(); const r2 = waiting.shift(); if (r2) r2({ done: true }); }
    }
    await flush();
  };
  const advance = async (ms) => {
    const end = now + ms;
    for (;;) {
      let next = null;
      for (const [id, x] of timers) if (x.at <= end && (!next || x.at < next[1].at)) next = [id, x];
      if (!next) break;
      now = next[1].at; timers.delete(next[0]); next[1].fn(); await flush();
    }
    now = end; await flush();
  };
  return { P, deliver, advance, flush };
}

test("a pack that keeps arriving past 15 s in total still loads (#5886)", async () => {
  const link = slowLink([1000, 1000, 1000, 1000, 1000]);
  assert.equal(link.P.ensure("george"), "loading");
  await link.flush();
  for (let i = 0; i < 5; i++) { await link.advance(5000); await link.deliver(); }   // one chunk every 5 s: 25 s in all
  // The SHA-256 check is real webcrypto work off the event loop: wait for it in host time (bounded), not a flush count.
  for (let i = 0; i < 400 && link.P.ensure("george") === "loading"; i++) await new Promise((r) => setTimeout(r, 5));
  assert.equal(link.P.ensure("george"), "ready", "a slow link that never goes quiet for 15 s gets its announcer");
});

test("a binary that goes quiet still fails, 15 s after its last byte (#5886)", async () => {
  const link = slowLink([1000, 1000, 1000]);
  link.P.ensure("george");
  await link.flush();
  await link.advance(10000); await link.deliver();   // one chunk at 10 s, then silence
  await link.advance(14000);
  assert.equal(link.P.ensure("george"), "loading", "14 s of silence is inside the stall window");
  await link.advance(1500);
  assert.equal(link.P.ensure("george"), "failed", "15 s with no progress fails the fetch, so the retry window applies");
});

// AudioHost (#7407 item 1 c, batch #7934 m5): RadioVoice hands VoicePack the engine's record as a
// thunk; the pack's clock and context generation read it, not the GameAudio global (a stale fake here).
test("VoicePack reads its clock and context generation from the AudioHost record", async (t) => {
  for (const outcome of ["played", "rebuilt"]) {
    await t.test(outcome, async () => {
      const man = { binary: integrity(8), clips: { "car left": [0, 4, 0.5] } };
      let gen = 1, resolveDecode; const ats = [];
      const host = { now: () => 5, ctxGen: () => gen };
      const sb = sandbox(["js/audio/voice-pack.js"], {
        GameAudio: { now: () => 0, ctxGen: () => 1,   // the global never moves: only the host can
          decodeClip: () => new Promise((resolve) => { resolveDecode = resolve; }),
          radioVoice: (_parts, at) => { ats.push(at); return { end: at + 0.5, stop() {} }; } },
        fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve(man), arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)) }),
      });
      const p = sb.VoicePack.create({}, { host: () => host }); await p.load("george");
      assert.equal(p.speak("george", "car left", { channel: "radio", leadS: 0.25 }), true);
      await new Promise((r) => setImmediate(r));
      if (outcome === "rebuilt") gen++;   // GameAudio.rebuildCtx() mid-decode, seen through the host
      resolveDecode({ duration: 0.5 });
      await new Promise((r) => setImmediate(r));
      if (outcome === "played") {
        assert.deepEqual(ats, [5.25], "scheduled on the host clock");
        assert.equal(p.remaining("radio"), 0.75, "remaining() counts down on the host clock (end 5.75, now 5)");
      } else {
        assert.deepEqual(ats, [], "a host generation change drops the stale line");
        assert.equal(p.busy("radio"), false);
      }
      p.stop();
    });
  }
});

test("VoicePack without a host record (or before one binds) keeps the GameAudio global", async () => {
  const man = { binary: integrity(8), clips: { "car left": [0, 4, 0.5] } };
  const ats = [];
  const sb = sandbox(["js/audio/voice-pack.js"], {
    GameAudio: { now: () => 2, ctxGen: () => 1, decodeClip: () => Promise.resolve({ duration: 0.5 }),
      radioVoice: (_parts, at) => { ats.push(at); return { end: at + 0.5, stop() {} }; } },
    fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve(man), arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)) }),
  });
  const p = sb.VoicePack.create({}, { host: () => null }); await p.load("george");
  assert.equal(p.speak("george", "car left", { channel: "radio" }), true);
  for (let i = 0; i < 3; i++) await new Promise((r) => setImmediate(r));
  assert.deepEqual(ats, [2.02], "scheduled on the global clock (now + 0.02)");
  p.stop();
});

test("#10912 G191: a pack evicted by releaseExcept() mid-decode does not play its line", async () => {
  for (const evict of [true, false]) {
    let decode, plays = 0;
    const sb = sandbox(["js/audio/voice-pack.js"], {
      GameAudio: { now: () => 0, ctxGen: () => 1, decodeClip: () => new Promise((r) => { decode = r; }),
        radioVoice: () => { plays++; return { end: 0.5, stop() {} }; } },
      fetch: () => Promise.resolve({ ok: true, json: async () => ({ binary: integrity(4), clips: { "car left": [0, 4, 0.5] } }), arrayBuffer: async () => new ArrayBuffer(4) }),
    });
    const pack = sb.VoicePack.create({}); await pack.load("george");
    assert.equal(pack.speak("george", "car left", { channel: "spotter" }), true);
    if (evict) pack.releaseExcept(["heart"]);   // the player picked another voice
    decode({ duration: 0.5 });
    await new Promise((r) => setImmediate(r)); await new Promise((r) => setImmediate(r));
    assert.equal(plays, evict ? 0 : 1, evict ? "an evicted voice stays silent" : "a kept voice still plays");
    assert.equal(pack.busy("spotter"), !evict, "an evicted line releases its channel");
  }
});

test("#10911 G188: only a recorded line that actually plays retires the announcer intro", () => {
  let live = true, stops = 0;
  const announcer = { enabled: () => true, speaking: () => live, stop: () => { stops++; live = false; } };
  const miss = radio({ covers: false, announcer });
  assert.equal(miss.v.say("BOX BOX BOX", 5, "info"), false, "precondition: the pack cannot say this line");
  assert.equal(stops, 0, "a line left written does not cut the intro read");
  const hit = radio({ announcer });
  assert.equal(hit.v.say("BOX BOX BOX", 5, "info"), true);
  assert.equal(stops, 1, "a recorded radio line retires the intro before it plays");
  hit.v.stop();
});

test("every RUNS file yields at least one card literal for its channel; a dead entry fails (#11446)", () => {
  assert.deepEqual(deadRuns(), [], "a RUNS file that yields no card literal is scanned for nothing: drop it");
  assert.deepEqual(deadRuns({ ...RUNS, control: [...RUNS.control, "js/race/sporting-regs.js"] }),
    ["control: js/race/sporting-regs.js"]);
});
