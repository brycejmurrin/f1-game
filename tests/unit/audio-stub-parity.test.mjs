/* audio-stub-parity.test.mjs — #6952: the title stub (js/audio/stub.js) offers the
 * same members as the real LAZY_AUDIO module, so the handle game.js holds never
 * changes shape when the real one is adopted onto it. Keys are read in a game VM:
 * the stub's at boot, the real module's after the lazy load.
 * Run: node --test tests/unit/audio-stub-parity.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import fs from "node:fs";
import vm from "node:vm";
import { stripJs } from "../../tools/lib/js-strip.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

const require = createRequire(import.meta.url);
const { createGame, settle } = require(path.join(ROOT, "tools/lib/game-vm.cjs"));
const { install } = require("./fake-audio-vm.cjs");
const { LAZY_AUDIO } = require(path.join(ROOT, "tools/manifest.cjs"));
const { watchAudioCreates, MODULES } = require("./audio-create-watch.cjs");

// Stub-only on purpose: AudioPanel's `_stub` is the "real panel not here yet" flag.
// RivalAudio's MODULE lacks attach/setMix so engine.js parks the pass-by dest in
// `_pendingAttach` until rivals.js evaluates (rival-attach-init.test.mjs).
// GameAudio / ErsLayer are the globals themselves, compared both ways (#10299 m1). A new member of engine.js's
// return or ErsLayer's api needs a stub.js entry or a line here saying why the stub can go without it. stub.js is
// eager and pays eagerCodeBytes, so a member whose every reader loads with the real engine stays exempt.
const LAZY_ONLY = [   // read only by LAZY_AUDIO modules (they evaluate with engine.js), tests or tools
  "decodeClip", "registerLayer", "initOffline", "renderOffline", "now", "radioVoice", "voiceChainsLive", "ctxGen",
  "radioPreset", "radioPresets", "radioFxMax", "enabled", "uiEnabled", "squealFromSlip", "windFromSpeed", "skidPitch",
  "windCutoff", "pitGun", "cameraMix", "carSfx", "kerbSpray", "lastPlayerContactPan", "contactPoolPans", "venue",
  "rivalVoiceCount", "rivalState", "assistPlaybackQuiet", "musicStalled", "debug", "rate", "centroidHz",
];
const GUARDED = [     // eager-side readers feature-test first: race-radio.js `GameAudio.radioVoicesLive &&`;
  "radioVoicesLive",  // js/agent/apex.js returns noAudio() (GameAudio._stub) before any of the rest
  "probe", "setProfile", "setLayer", "tune", "tuneRange", "layers", "profiles", "voiceName", "voices",
];
const EXEMPT = {
  AudioPanel: ["_stub"], "RivalAudio module": ["attach", "setMix", "_pendingAttach"],
  GameAudio: ["_stub", "_interruptHook", ...LAZY_ONLY, ...GUARDED],  // the first two are stub-only
  ErsLayer: ["_test", "idle"],  // _test: ers-audio-layer.test.mjs seams; idle: engine.js callLayerIdle only
};
const keys = (o, exempt = []) => Object.keys(o || {}).filter((k) => !exempt.includes(k)).sort();

test("stub keys equal the real module's keys for the audio handles and globals (#6952, #10299)", async () => {
  let watch = null;
  const g = await createGame({ carMeshes: false, storage: { sound: true, music: true }, onSandbox: (sb) => {
    install(sb); watch = watchAudioCreates(sb);
  } });
  const sb = g.sandbox;
  try {
    const stub = {
      RadioVoice: keys(sb.RadioVoice.inert()), Announcer: keys(sb.Announcer.inert()),
      "RivalAudio module": keys(sb.RivalAudio, EXEMPT["RivalAudio module"]),
    };
    const held = watch.held();
    for (const m of ["RivalAudio", "CarSfx", "AudioPanel"]) stub[m] = keys(held[m], EXEMPT[m]);
    for (const m of ["GameAudio", "ErsLayer"]) stub[m] = keys(sb[m], EXEMPT[m]);
    sb.dispatchEvent({ type: "pointerdown", pointerType: "mouse" });
    await settle(() => !sb.GameAudio._stub && !sb.AudioPanel._stub, 4000);
    for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r));
    const real = watch.real();
    for (const m of MODULES) {
      assert.equal(real[m].length, 1, m + " constructed");
      assert.deepEqual(stub[m], keys(real[m][0], EXEMPT[m]), m + ": stub keys equal the real instance's");
    }
    for (const m of ["GameAudio", "ErsLayer"]) {
      assert.notEqual(sb[m]._stub, true, m + " is the real module");
      assert.deepEqual(stub[m], keys(sb[m], EXEMPT[m]), m + ": stub keys equal the real global's");
    }
    assert.deepEqual(stub["RivalAudio module"], keys(sb.RivalAudio, EXEMPT["RivalAudio module"]), "RivalAudio module keys");
    // The real inert() (no speechSynthesis, no pack) is a handle too: it offers every stub inert member (#12605 P2).
    const realInert = keys(sb.RadioVoice.inert());
    assert.deepEqual(stub.RadioVoice.filter((k) => !realInert.includes(k)), [], "real RadioVoice.inert() ⊇ stub inert()");
  } finally { g.close(); }
});

// Every member an eager (non-LAZY_AUDIO) file reads off a stubbed audio global exists on the stub, so a caller that
// runs before ensureAudio cannot throw on it (#12605 P1: race-radio.js durFor reads RadioVoice.cardDurS).
// GUARDED members are feature-tested by their readers; writes (`AudioPanel._ensure = …`) are not reads.
test("the stub offers every member eager code reads off a stubbed audio global (#12605)", () => {
  const ctx = vm.createContext({});
  vm.runInContext(fs.readFileSync(absSrc("js/audio/stub.js"), "utf8"), ctx, { filename: absSrc("js/audio/stub.js") });
  const globals = Object.keys(ctx);
  assert.equal(typeof ctx.RadioVoice.cardDurS, "function", "the stub's globals load in a bare context");
  const lazy = new Set(LAZY_AUDIO);
  const walk = (d) => fs.readdirSync(path.join(ROOT, d), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(d + "/" + e.name) : e.name.endsWith(".js") ? [d + "/" + e.name] : []);
  const missing = [];
  let reads = 0;
  for (const f of walk("js")) {
    if (lazy.has(f) || f === "js/audio/stub.js") continue;
    const src = stripJs(fs.readFileSync(path.join(ROOT, f), "utf8"));
    for (const name of globals) {
      const re = new RegExp("(?<![\\w.$])" + name + "\\.([A-Za-z_$][\\w$]*)(?![\\w$])(?!\\s*=[^=])", "g");
      for (const m of src.matchAll(re)) {
        reads++;
        if (name === "GameAudio" && GUARDED.includes(m[1])) continue;
        if (!(m[1] in ctx[name])) missing.push(name + "." + m[1] + " (" + f + ")");
      }
    }
  }
  assert.ok(reads > 50, "scan found eager reads (" + reads + ")");
  assert.deepEqual([...new Set(missing)], [], "eager reads the stub lacks: add them to js/audio/stub.js");
});

// #16222 row 1: SOUND ON restored at boot and the first press on #soundbtn itself. `G.soundOn` already equals what the
// press asks for, and the stub then skipped the real panel, so the title stayed silent under SOUND ON.
for (const soundOn of [true, false]) {
  test(`a stub press with sound restored ${soundOn ? "on" : "off"} ends with the real panel turning sound on (#16222)`, async () => {
    const file = "js/audio/stub.js", ctx = vm.createContext({});
    vm.runInContext(fs.readFileSync(absSrc(file), "utf8"), ctx, { filename: absSrc(file) });
    const soundbtn = { textContent: "", setAttribute() {}, onclick: null }, calls = [];
    const G = { soundOn, els: { soundbtn }, store: { set() {} } };
    ctx.AudioPanel.create(G);
    // The real panel binds over the button while the bundle loads; its onclick toggles (js/audio/panel.js).
    ctx.AudioPanel._ensure = async () => {
      soundbtn.onclick = () => { G.soundOn = !G.soundOn; calls.push("real setSound " + G.soundOn); };
    };
    soundbtn.onclick();
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(calls, ["real setSound true"], "the real panel's setSound starts the title music");
    assert.equal(G.soundOn, true);
  });
}
