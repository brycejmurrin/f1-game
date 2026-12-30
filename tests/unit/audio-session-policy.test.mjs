/* audio-session-policy.test.mjs — pins iOS session type for each mix/Spotify case (#11116),
   and that the real engine sets navigator.audioSession.type to it (#15411). */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { ROOT } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const require = createRequire(import.meta.url);
const { install: installFakeAudio } = require("./fake-audio-vm.cjs");
const { LAZY_AUDIO } = require(path.join(ROOT, "tools/manifest.cjs"));

const code = fs.readFileSync(path.join(ROOT, "js/audio/audio-session-policy.js"), "utf8");
const sb = { Object, console };
vm.runInContext(code, vm.createContext(sb), { filename: absSrc("js/audio/audio-session-policy.js") });
const { AudioSessionPolicy } = sb;

const cases = [
  { name: "no Spotify, mix off", mix: false, remote: false, want: "playback" },
  { name: "no Spotify, mix on", mix: true, remote: false, want: "ambient" },
  { name: "Spotify remote backend, mix off", mix: false, remote: true, want: "ambient" },
  { name: "Spotify remote backend, mix on", mix: true, remote: true, want: "ambient" },
  { name: "Spotify browser (not remote backend), mix off", mix: false, remote: false, want: "playback" },
  { name: "Spotify browser, mix on", mix: true, remote: false, want: "ambient" },
];

for (const c of cases) {
  test(`resolve: ${c.name} → ${c.want}`, () => {
    assert.equal(AudioSessionPolicy.resolve({ mixWithOtherApps: c.mix, spotifyRemoteBackend: c.remote }), c.want);
  });
}

test("syncTo applies resolve through GameAudio.setSessionType", () => {
  const seen = [];
  const ga = { setSessionType(t) { seen.push(t); return t; } };
  AudioSessionPolicy.setMixWithOtherApps(false);
  assert.equal(AudioSessionPolicy.syncTo(ga, true), "ambient");
  AudioSessionPolicy.setMixWithOtherApps(true);
  assert.equal(AudioSessionPolicy.syncTo(ga, false), "ambient");
  AudioSessionPolicy.setMixWithOtherApps(false);
  assert.equal(AudioSessionPolicy.syncTo(ga, false), "playback");
  assert.deepEqual(seen, ["ambient", "ambient", "playback"]);
});

// The real engine, loaded from the manifest up to engine.js, over a navigator
// that records the session type. What iOS does with it still needs a device.
const ENGINE_SRC = ["js/core/mat4.js", "js/ui/platform-session.js",
  ...LAZY_AUDIO.slice(0, LAZY_AUDIO.indexOf("js/audio/engine.js") + 1)];

function bootEngine() {
  const audioSession = {};
  const win = {
    console, Float32Array,
    Log: { info() {}, warn() {}, debug() {}, error() {} },
    document: { addEventListener() {}, hidden: false },
    addEventListener() {}, removeEventListener() {},
    setTimeout: () => 0, clearTimeout() {},
    navigator: { audioSession },
    fetch: () => new Promise(() => {}),
  };
  win.window = win;
  installFakeAudio(win);
  const v = vm.createContext(win);
  for (const file of ENGINE_SRC) {
    const src = fs.readFileSync(path.join(ROOT, file), "utf8").replace(/^const\b/gm, "var");
    vm.runInContext(src, v, { filename: absSrc(file) });
  }
  return {
    audioSession,
    engine: vm.runInContext("GameAudio", v),
    policy: vm.runInContext("AudioSessionPolicy", v),
  };
}

test("engine sets navigator.audioSession.type at start and on each change", () => {
  const { audioSession, engine } = bootEngine();
  engine.init();
  assert.equal(audioSession.type, "playback");
  engine.setSessionType("ambient");
  assert.equal(audioSession.type, "ambient");
  engine.setSessionType("playback");
  assert.equal(audioSession.type, "playback");
});

test("engine starts ambient when mix-with-other-apps is on", () => {
  const { audioSession, engine, policy } = bootEngine();
  policy.setMixWithOtherApps(true);
  engine.init();
  assert.equal(audioSession.type, "ambient");
});
