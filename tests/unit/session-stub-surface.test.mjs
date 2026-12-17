/* THE RACE-SESSION AND AUDIO STUBS ARE CONTRACTS — the net stub's guard
 * (net-stub-surface.test.mjs), applied to js/race/session-stub.js and
 * js/audio/stub.js.
 *
 * LAZY_RACE_SESSION and LAZY_AUDIO (tools/manifest.cjs) are not on the title's
 * script wall: until ensureRaceSession() / ensureAudio() land them, the entry
 * module holds the stub instances (PitLane.create(G), RadioVoice.inert(), …)
 * and every always-loaded module that calls G.pits.<m>() calls the STUB. A
 * member the stub forgets is a TypeError — per frame, when it is hud.js — and
 * no other test sees it: every VM and browser test loads the real bundle before
 * racing.
 *
 * So the required surface is derived from the CALL SITES, not a roster: every
 * always-loaded js/ file (the lazy bundles hold the real objects and are
 * skipped) is scanned for the stub globals' members (PitLane.X, GameAudio.X)
 * and for members of the stub INSTANCES — through G.<getter>, the entry
 * module's own bindings, and a local alias (`const pit = G.pits`) within its
 * block. Each one must exist on the evaluated stub. Found missing (R3-SEAMS-3):
 * commitFrac and toEntry (hud.js, the tyre chip every frame and the minimap
 * pit cue), choices / ownedTyres / pickFor / selectNext (driving-coach.js pit
 * picker).
 *
 * Not covered (declared): writes made to a stub instance before its bundle
 * lands (e.g. raceRadio.setChat) may vanish when the ready hook recreates the
 * instance. Pit pins use the persistent store; race-settings-pitplan-key covers them.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";
import { seedLog } from "../helpers/seed-log.mjs";

const require = createRequire(import.meta.url);
const M = require(join(ROOT, "tools/manifest.cjs"));
const STUBS = ["js/race/session-stub.js", "js/audio/stub.js"];
// LAZY_AGENT too, as in the net guard: the __apex surface probes the stubs
// itself (apex.js noAudio()) and its specs always load the real bundles.
const LAZY = new Set([...M.LAZY_RACE_SESSION, ...M.LAZY_AUDIO, ...M.LAZY_AGENT]);

// The stub files, evaluated as the title evaluates them.
const box = { window: {} };
box.window = box;
vm.createContext(box);
for (const f of STUBS) vm.runInContext(readFileSync(join(ROOT, f), "utf8"), box, { filename: absSrc(f) });
const stubGlobal = (n) => vm.runInContext(n, box);

const GLOBALS = [
  "Reliability", "Damage", "Duel", "RadioLines", "RaceFacts", "Spotter", "PitLane", "RaceEngineer",
  "RaceRadio", "SessionRecords", "StartLights", "MarshalPanels", "FlyingStart",
  "GameAudio", "GameAudioSignal", "GameAudioSoundtrack", "GameAudioRadioFx", "GameAudioToneModel",
  "CarSfx", "ErsLayer", "RivalAudio", "VoicePack", "RecordedAnnouncer", "DrivingCues", "RadioVoice", "Announcer", "AudioPanel",
];

// Each stub instance game.js holds until the bundle lands: its G getter, its
// game.js binding, and how game.js makes it.
const G0 = { els: {}, store: { get: (_k, d) => d, set() {} } };
const INSTANCES = [
  { getter: "pits", binding: "pits", make: () => stubGlobal("PitLane").create(G0) },
  { getter: "records", binding: "records", make: () => stubGlobal("SessionRecords").create(G0) },
  { getter: "raceRadio", binding: "raceRadio", make: () => stubGlobal("RaceRadio").create(G0) },
  { getter: "flyingStart", binding: "flyingStart", make: () => stubGlobal("FlyingStart").create(G0, {}) },
  { getter: "radio", binding: "radioVoice", make: () => stubGlobal("RadioVoice").inert() },
  { getter: "announcer", binding: "announcer", make: () => stubGlobal("Announcer").inert() },
  { getter: null, binding: "engineer", make: () => stubGlobal("RaceEngineer").create(G0) },
  { getter: null, binding: "startLights", make: () => stubGlobal("StartLights").create(G0) },
  { getter: null, binding: "marshalPanels", make: () => stubGlobal("MarshalPanels").create(G0) },
  { getter: null, binding: "carSfx", make: () => stubGlobal("CarSfx").create(G0) },
  { getter: null, binding: "rivalAudio", make: () => stubGlobal("RivalAudio").create(G0) },
];

function jsFiles(dir, out = []) {
  for (const e of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) jsFiles(rel, out);
    else if (e.name.endsWith(".js")) out.push(rel);
  }
  return out;
}
// Always-loaded code: not a lazy bundle (it holds the real objects), not the stubs. Plus the coach body (#4748): it is
// the LAST file of LAZY_RACE_SESSION and its façade paints it the moment it evaluates, before onRaceSessionReady
// swaps G.pits off the stub instance, so its pit reads must be ones the stub answers.
const STUB_READERS = ["js/race/driving-coach.js"];
const SOURCES = jsFiles("js").filter((f) => (!LAZY.has(f) || STUB_READERS.includes(f)) && !STUBS.includes(f)).map((rel) => ({
  rel,
  // Strip comments so prose naming a method is not read as a call site.
  src: readFileSync(join(ROOT, rel), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/[^\n]*/g, "$1"),
}));

const ID = "[A-Za-z_$][\\w$]*";
// `recv.member` reads (a spread `...G.pits` counts; `x.G.pits` does not), minus
// assignments (`AudioPanel._ensure = …` sets, it does not call) and minus
// members the file PROBES first (`typeof X.m`, `X.m &&`, `&& X.m)`, `X.m ?`):
// a feature test is the caller's own guard, so absence there is the design.
function members(src, recv, from = 0, to = src.length) {
  const out = [], probed = new Set();
  const re = new RegExp(`(?<![\\w$])(?<![^.]\\.)(typeof\\s+)?${recv}\\.(${ID})(?![\\w$])(?!\\s*=[^=])(\\s*(?:\\)|&&|\\|\\||\\?(?!\\.)))?`, "g");
  re.lastIndex = from;
  for (let m; (m = re.exec(src)) && m.index < to;) {
    if (m[1] || m[3]) probed.add(m[2]);
    else out.push(m[2]);
  }
  return out.filter((m) => !probed.has(m));
}
// The end of the block that encloses `at` (brace depth drops below its own).
function blockEnd(src, at) {
  let d = 0;
  for (let i = at; i < src.length; i++) {
    const ch = src[i];
    if (ch === "{") d++;
    else if (ch === "}" && --d < 0) return i;
  }
  return src.length;
}

/** member -> first file that reads it, for one stub instance. */
function instanceCalls(inst) {
  const hits = new Map();
  const add = (m, rel) => { if (!hits.has(m)) hits.set(m, rel); };
  for (const { rel, src } of SOURCES) {
    if (inst.getter) {
      for (const m of members(src, `G\\.${inst.getter}`)) add(m, rel);
      // `const pit = G.pits;` / `const pits = G.pits, inPit = …` — the alias, within its block.
      for (const a of src.matchAll(new RegExp(`(${ID})\\s*=\\s*G\\.${inst.getter}\\s*[,;)]`, "g"))) {
        for (const m of members(src, a[1], a.index, blockEnd(src, a.index))) add(m, rel);
      }
    }
    if (rel === "js/" + "game" + ".js") for (const m of members(src, inst.binding)) add(m, rel);
  }
  return hits;
}

for (const inst of INSTANCES) {
  test(`the stub ${inst.binding} instance answers every call site outside its lazy bundle`, () => {
    const obj = inst.make();
    assert.ok(obj && typeof obj === "object", `${inst.binding}: the stub must make an object`);
    const called = instanceCalls(inst);
    const missing = [...called].filter(([m]) => !(m in obj))
      .map(([m, where]) => `${inst.getter ? "G." + inst.getter : inst.binding}.${m} read in ${where} but the stub instance has no such member`);
    assert.deepEqual(missing, [], "a member the stub lacks is a TypeError the moment a session reaches it before the bundle lands");
  });
}

test("the PitLane stub instance answers the call sites R3-SEAMS-3 found (hud.js, driving-coach.js)", () => {
  const called = instanceCalls(INSTANCES[0]);
  for (const m of ["commitFrac", "toEntry", "choices", "ownedTyres", "pickFor", "selectNext"]) {
    assert.ok(called.has(m), `the scan must find G.pits.${m} (the alias walk is what finds hud.js's)`);
  }
  const p = INSTANCES[0].make();
  // The callers do not guard the RESULT either: .toFixed on commitFrac, .map on ownedTyres/choices.
  assert.equal(typeof p.commitFrac({}), "number");
  assert.equal(typeof p.toEntry({}), "number");
  assert.ok(Array.isArray(p.ownedTyres()) && Array.isArray(p.choices()));
});

test("the stub globals answer every member read outside their lazy bundles", () => {
  const missing = [];
  let n = 0;
  for (const name of GLOBALS) {
    const g = stubGlobal(name);
    assert.ok(g && (typeof g === "object" || typeof g === "function"), `${name} stub`);
    for (const { rel, src } of SOURCES) {
      for (const m of members(src, name)) {
        n++;
        if (!(m in g)) missing.push(`${name}.${m} read in ${rel} but the stub has no such member`);
      }
    }
  }
  assert.ok(n >= 50, `expected to find stub-global reads; found ${n}`);
  assert.deepEqual([...new Set(missing)], [], "a stub global missing a member read by an always-loaded module");
});

test("RadioVoice.inert() carries sayPreRace like the real inert (loading-screen radioCheck asks for it by name)", () => {
  assert.equal(typeof stubGlobal("RadioVoice").inert().sayPreRace, "function");
  assert.equal(stubGlobal("RadioVoice").inert().sayPreRace("x", 1, 0), false);
});

test("the stub AudioPanel paints the saved master state on the muted title shell", () => {
  const mk = (soundOn) => {
    // The label carries no ♪ text glyph any more: the note is a CSS mask on
    // #soundbtn::before (U+266A is in no bundled font). This mock is the bare
    // button contract the stub writer has always assumed.
    const btn = { textContent: "SOUND OFF", attrs: { "aria-pressed": "false" }, setAttribute(k, v) { this.attrs[k] = v; } };
    stubGlobal("AudioPanel").create({ els: { soundbtn: btn }, store: G0.store, soundOn });
    return btn;
  };
  const off = mk(false);
  assert.equal(off.textContent, "SOUND OFF");
  assert.equal(off.attrs["aria-pressed"], "false");
  const on = mk(true);
  assert.equal(on.textContent, "SOUND ON");
  assert.equal(on.attrs["aria-pressed"], "true");
});

// The pre-unlock "SOUND ON" press asks to hear the game: it loads the bundle and
// stays ON (Bryce 21:39Z, option A; clean-room fix 46 over #5900.2).
test("the stub AudioPanel's first SOUND ON press loads the audio bundle and stays ON", async () => {
  const P = stubGlobal("AudioPanel"), was = P._ensure;
  let loads = 0;
  P._ensure = () => { loads++; return Promise.resolve(); };
  try {
    const writes = [];
    const store = { get: (k, d) => d, set: (k, v) => { writes.push([k, v]); } };
    const btn = { textContent: "SOUND ON", attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, onclick: null };
    const G = { els: { soundbtn: btn }, store, soundOn: true };
    P.create(G);
    btn.onclick();
    await Promise.resolve(); await Promise.resolve();
    assert.equal(loads, 1, "the first press loads the audio bundle");
    assert.equal(G.soundOn, true, "and keeps sound on");
    assert.equal(btn.textContent, "SOUND ON");
    assert.deepEqual(writes.filter(([k]) => k === "sound"), [["sound", true]], "it saves sound=true, never a mute");
  } finally { P._ensure = was; }
});

// #9443: the stub Duel held BUMP / LEGEND_BUMP / LEGEND_CAR values that differed from js/race/duel.js and that nothing read.
// The stub is a surface contract: it keeps no constants, and every member it keeps is a function on the real module.
test("the stub Duel keeps only no-op methods, each also a function on the real Duel", () => {
  const stub = stubGlobal("Duel");
  const rbox = { window: {} };
  rbox.window = rbox;
  vm.createContext(rbox);
  vm.runInContext(readFileSync(join(ROOT, "js/race/duel.js"), "utf8"), rbox, { filename: absSrc("js/race/duel.js") });
  const real = vm.runInContext("Duel", rbox);
  const keys = Object.keys(stub).filter((k) => k !== "_stub");
  assert.deepEqual(keys.sort(), ["asLegend", "bump", "pick"], "the stub holds the three methods game.js reads, no constants");
  for (const k of keys) {
    assert.equal(typeof stub[k], "function", `stub Duel.${k} is a function`);
    assert.equal(typeof real[k], "function", `real Duel.${k} is a function`);
  }
});

// #11264 A3: the Damage stub held ZONE_* as strings ("front"…) while js/race/damage.js uses 0/1/2, and the PitLane
// stub mirrored BOX_M / BOX_S, which the real module never exported. Each stub key must exist on the real module with
// the same primitive type; Damage's constants and blank() record must also match in value and shape.
function realGlobal(name, files) {
  const rbox = { window: {}, Math, Float32Array, console };
  rbox.window = rbox;
  vm.createContext(rbox);
  for (const f of files) vm.runInContext(readFileSync(join(ROOT, f), "utf8"), rbox, { filename: absSrc(f) });
  return rbox[name];   // a top-level `var` is a property of the context's global
}
const REAL = {
  Damage: () => realGlobal("Damage", ["js/race/damage.js"]),
  PitLane: () => realGlobal("PitLane", ["js/core/mat4.js", "js/race/pit-geom.js", "js/race/pit-lane.js"]),
  Reliability: () => realGlobal("Reliability", ["js/core/mat4.js", "js/race/reliability.js"]),
};
for (const [name, load] of Object.entries(REAL)) {
  test(`the stub ${name}'s keys exist on the real ${name} with the same type`, () => {
    const stub = stubGlobal(name), real = load();
    const drift = Object.keys(stub).filter((k) => k !== "_stub")
      .filter((k) => !(k in real) || typeof stub[k] !== typeof real[k])
      .map((k) => `${name}.${k}: stub ${typeof stub[k]}, real ${k in real ? typeof real[k] : "absent"}`);
    assert.deepEqual(drift, [], "a stub key the real module lacks, or of another type, is drift");
  });
}
test("the stub Damage's constants and blank() record match the real Damage", () => {
  const stub = stubGlobal("Damage"), real = REAL.Damage();
  for (const k of ["SHOW", "ZONE_FRONT", "ZONE_REAR", "ZONE_SIDE"]) assert.equal(stub[k], real[k], `Damage.${k}`);
  assert.deepEqual(Object.keys(stub.blank()).sort(), Object.keys(real.blank()).sort(), "blank() fields");
});
// #12891: the stub REASONS held each reason once while the real list is weighted by repetition (reliability.js plan()).
test("the stub Reliability's TIER_RISK and REASONS match the real Reliability", () => {
  const stub = stubGlobal("Reliability"), real = REAL.Reliability();
  for (const k of ["TIER_RISK", "REASONS"]) assert.deepEqual([...stub[k]], [...real[k]], `Reliability.${k}`);
});

// #13094 m3: the stub INSTANCES drift too. The PitLane stub instance carried toBox / roadOf / inWindow / status /
// setNext (absent from the real instance, no caller) and stopAnim's u 0 where the real off-box answer is -1;
// FlyingStart lacked rearm / retry and RaceCeremony eligible / podiumCount. Every stub key must exist on the real
// object with the same type, bar the allowlist.
const STUB_ONLY = new Set(["_stub"]);
const G1 = () => ({ els: {}, store: { get: (_k, d) => d, set() {} } });
const realBox = (files) => {
  const rbox = { window: {}, Math, Float32Array, console };
  rbox.window = rbox;
  vm.createContext(rbox);
  seedLog(rbox);
  for (const f of files) vm.runInContext(readFileSync(join(ROOT, f), "utf8"), rbox, { filename: absSrc(f) });
  return rbox;
};
const SURFACES = {
  "PitLane.create(G)": {
    stub: () => stubGlobal("PitLane").create(G1()),
    real: () => realBox(["js/core/mat4.js", "js/race/pit-geom.js", "js/race/pit-strategy.js", "js/race/pit-lane.js"]).PitLane.create(G1()),
  },
  "FlyingStart.create(G)": {
    stub: () => stubGlobal("FlyingStart").create(G1(), {}),
    real: () => realBox(["js/race/flying-start.js"]).FlyingStart.create(G1(), {}),
  },
  RaceCeremony: { stub: () => stubGlobal("RaceCeremony"), real: () => realBox(["js/race/ceremony.js"]).RaceCeremony },
};
for (const [name, s] of Object.entries(SURFACES)) {
  test(`#13094 m3: the stub ${name}'s keys are a subset of the real one's (same type), bar the allowlist`, () => {
    const stub = s.stub(), real = s.real();
    const drift = Object.keys(stub).filter((k) => !STUB_ONLY.has(k))
      .filter((k) => !(k in real) || (typeof stub[k] !== typeof real[k] && !(stub[k] === null && typeof real[k] === "object")))
      .map((k) => `${name}.${k}: stub ${typeof stub[k]}, real ${k in real ? typeof real[k] : "absent"}`);
    assert.deepEqual(drift, [], "a stub member the real object lacks, or of another type, is drift");
  });
}
test("#13094 m3: the stubs answer like the real objects off the box and before a ceremony", () => {
  const stub = SURFACES["PitLane.create(G)"].stub(), real = SURFACES["PitLane.create(G)"].real();
  assert.deepEqual({ ...stub.stopAnim(null) }, { ...real.stopAnim(null) }, "stopAnim off the box: u -1, not 0");
  const fls = SURFACES["FlyingStart.create(G)"].stub();
  assert.equal(typeof fls.rearm, "function");
  assert.ok("retry" in fls && fls.retry === null, "retry: the real api's LapRetry slot, null with no bundle");
  const rc = stubGlobal("RaceCeremony");
  assert.equal(rc.eligible({ session: "race" }), false, "no ceremony runs before the bundle lands");
  assert.equal(rc.podiumCount([]), 0);
});
