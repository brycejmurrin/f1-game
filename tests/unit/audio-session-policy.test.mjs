/* audio-session-policy.test.mjs — pins iOS session type for each mix/Spotify case (#11116). */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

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