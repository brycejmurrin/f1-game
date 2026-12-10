/* spotify-native.test.mjs — SpotifyMusic under a native (Capacitor) shell in a VM.
 * Moved out of mobile-native-download.test.mjs (T3-16): it never touched Native/NativeDownload.
 *
 * Run: node --test tests/unit/spotify-native.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { seedStore } from "../helpers/seed-store.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";
import { seedGameAudioSignalBridge } from "../helpers/game-audio-signal-bridge.mjs";

const SPOTIFY = readFileSync(join(ROOT, "js/audio/spotify.js"), "utf8");
const SPOTIFY_AUTH = readFileSync(join(ROOT, "js/audio/spotify-auth.js"), "utf8");

function loadSpotify(opts = {}) {
  const disk = new Map(opts.disk || [["apex26.spotify.clientId", "client-1"]]);
  const sandbox = {
    console, Promise, Date, Math, JSON, Object, Array, String, Number,
    URL, URLSearchParams, TextEncoder, Uint8Array, Response,
    fetch: () => Promise.reject(new Error("no network in unit test")),
    setTimeout: () => 1, clearTimeout: () => {},
    setInterval: () => 1, clearInterval: () => {},
    location: {
      origin: "https://localhost",
      pathname: "/",
      hostname: "localhost",
      href: "https://localhost/",
      search: "",
    },
    history: { replaceState() {} },
    document: {
      readyState: "complete",
      getElementById() { return null; },
      addEventListener() {},
      createElement() { return {}; },
    },
    localStorage: {
      getItem: (k) => disk.get(k) || null,
      setItem: (k, v) => disk.set(k, String(v)),
      removeItem: (k) => disk.delete(k),
    },
    sessionStorage: {
      getItem: () => null, setItem: () => {}, removeItem: () => {},
    },
    Log: { info() {}, warn() {} },
  };
  if (opts.fetch) sandbox.fetch = opts.fetch;
  if (opts.native !== false) {
    sandbox.Capacitor = {
      isNativePlatform: () => true,
      getPlatform: () => "android",
    };
  }
  if (opts.globals) Object.assign(sandbox, opts.globals);
  sandbox.window = sandbox;
  seedGameAudioSignalBridge(sandbox);
  const ctx = vm.createContext(sandbox);
  seedStore(ctx);
  vm.runInContext(SPOTIFY_AUTH, ctx, { filename: absSrc("js/audio/spotify-auth.js") });
  vm.runInContext(SPOTIFY, ctx, { filename: absSrc("js/audio/spotify.js") });
  return sandbox.SpotifyMusic;
}

test("Spotify available() is false under Capacitor even with a client id", () => {
  const sp = loadSpotify();
  assert.equal(sp._test.available(), false);
  assert.equal(sp.status().state, "off");
  assert.equal(sp.connected(), false);
  assert.equal(sp.sourceActive(), false);
});

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

// Race end stops Spotify, then the soundtrack calls start() again before the
// player-state event or the remote poll. That start must send play.
test("stop() then a synchronous start() sends play before the player-state event", async () => {
  const calls = [];
  const audio = { backend: null };
  audio.GameAudio = {
    setMusicBackend(b) { audio.backend = b; },
    musicBackend() { return audio.backend; },
    setSessionType() {},
  };
  const playing = {
    is_playing: true,
    item: { name: "Race Night", artists: [{ name: "Pit" }], duration_ms: 180000, album: { images: [] } },
    progress_ms: 1000,
    shuffle_state: false,
    repeat_state: "off",
    device: { id: "dev-1", name: "Phone", volume_percent: 40, supports_volume: true },
  };
  const SpotifyMusic = loadSpotify({
    native: false,
    disk: [
      ["apex26.spotify.clientId", "client-1"],
      ["apex26.spotify.token", JSON.stringify({
        access_token: "live", refresh_token: "r", expires_at: Date.now() + 3600000,
        scope: "streaming user-modify-playback-state",
      })],
      ["apex26.spotify.device", "dev-1"],
    ],
    globals: { GameAudio: audio.GameAudio },
    fetch(url, opts) {
      const method = (opts && opts.method) || "GET";
      const u = String(url);
      calls.push(method + " " + u);
      if (method === "GET" && u.includes("/me/player/devices")) {
        return Promise.resolve(jsonResponse({ devices: [{ id: "dev-1", is_active: true, name: "Phone" }] }));
      }
      if (method === "GET" && u.includes("/me/playlists")) return Promise.resolve(jsonResponse({ items: [] }));
      if (method === "GET" && u.includes("/me/player")) return Promise.resolve(jsonResponse(playing));
      return Promise.resolve(new Response(null, { status: 204 }));
    },
  });
  assert.equal(SpotifyMusic.sourceActive(), false);
  await SpotifyMusic._test.connect();
  for (let i = 0; i < 20 && !SpotifyMusic.status().track; i++) await Promise.resolve();
  assert.equal(SpotifyMusic.status().track, "Race Night — Pit", "precondition: a track is already playing");
  calls.length = 0;
  audio.backend.start();
  for (let i = 0; i < 10; i++) await Promise.resolve();
  assert.equal(calls.some((c) => c.startsWith("PUT ") && c.includes("/me/player/play")), false,
    "precondition: start() while playing sends no play");
  calls.length = 0;
  audio.backend.stop();
  audio.backend.start();
  for (let i = 0; i < 10; i++) await Promise.resolve();
  const plays = calls.filter((c) => c.startsWith("PUT ") && c.includes("/me/player/play"));
  assert.equal(plays.length, 1, "stop() then synchronous start() must send play");
  assert.equal(SpotifyMusic.connected(), true);
  assert.equal(SpotifyMusic.sourceActive(), true);
  SpotifyMusic.useAsMusic(false);
  assert.equal(SpotifyMusic.connected(), true);
  assert.equal(SpotifyMusic.sourceActive(), false);
});

// #10166 F-M1: a refused play hands music back to the built-in soundtrack. The
// soundtrack stops the old backend on the swap; in remote mode that stop must
// not pause the user's own device when no play of ours ever landed there.
function refusalHarness(playStatus) {
  const calls = [];
  const audio = { backend: null };
  audio.GameAudio = {
    // Mirrors soundtrack.setMusicBackend: the outgoing backend is stopped.
    setMusicBackend(b) { if (b === audio.backend) return; if (audio.backend) audio.backend.stop(); audio.backend = b; if (b) b.start(); },
    musicBackend() { return audio.backend; },
    setSessionType() {},
  };
  const state = { playStatus };
  const SpotifyMusic = loadSpotify({
    native: false,
    disk: [
      ["apex26.spotify.clientId", "client-1"],
      ["apex26.spotify.token", JSON.stringify({
        access_token: "live", refresh_token: "r", expires_at: Date.now() + 3600000,
        scope: "streaming user-modify-playback-state",
      })],
      ["apex26.spotify.device", "dev-1"],
    ],
    globals: { GameAudio: audio.GameAudio },
    fetch(url, opts) {
      const method = (opts && opts.method) || "GET";
      const u = String(url);
      calls.push(method + " " + u);
      if (method === "GET" && u.includes("/me/player/devices")) {
        return Promise.resolve(jsonResponse({ devices: [{ id: "dev-1", is_active: true, name: "Phone" }] }));
      }
      if (method === "GET" && u.includes("/me/playlists")) return Promise.resolve(jsonResponse({ items: [] }));
      if (method === "PUT" && u.includes("/me/player/play")) {
        return Promise.resolve(state.playStatus === 204 ? new Response(null, { status: 204 })
          : jsonResponse({ error: { status: state.playStatus, reason: "PREMIUM_REQUIRED" } }, state.playStatus));
      }
      return Promise.resolve(new Response(null, { status: 204 }));
    },
  });
  const settle = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
  return { SpotifyMusic, audio, calls, state, settle };
}
const pauses = (calls) => calls.filter((c) => c.startsWith("PUT ") && c.includes("/me/player/pause"));

test("a 403 play sends no remote pause to the user's device on the way back to built-in music", async () => {
  const { SpotifyMusic, calls, settle } = refusalHarness(403);
  await SpotifyMusic._test.connect();
  await settle();
  calls.length = 0;
  assert.equal(SpotifyMusic.useAsMusic(true), true);
  await settle();
  assert.equal(calls.some((c) => c.startsWith("PUT ") && c.includes("/me/player/play")), true, "precondition: a play was sent");
  assert.equal(SpotifyMusic._test.lastPlayError().status, 403, "precondition: the play was refused");
  assert.equal(SpotifyMusic.sourceActive(), false, "the refusal released the backend");
  assert.deepEqual(pauses(calls), [], "no pause after a refused play");
});

test("a refusal after a play of ours landed still pauses what we started", async () => {
  const { SpotifyMusic, calls, state, settle } = refusalHarness(204);
  await SpotifyMusic._test.connect();
  await settle();
  assert.equal(SpotifyMusic.useAsMusic(true), true);
  await settle();
  assert.equal(SpotifyMusic.sourceActive(), true, "precondition: the play landed");
  calls.length = 0;
  state.playStatus = 403;
  await SpotifyMusic._test.play();
  await settle();
  assert.equal(SpotifyMusic.sourceActive(), false);
  assert.equal(pauses(calls).length, 1, "the music we started is paused on release");
});

test("after the source is switched off, a later refused play leaves the user's own music playing", async () => {
  const { SpotifyMusic, calls, state, settle } = refusalHarness(204);
  await SpotifyMusic._test.connect();
  await settle();
  assert.equal(SpotifyMusic.useAsMusic(true), true);
  await settle();
  SpotifyMusic.useAsMusic(false);
  await settle();
  assert.equal(pauses(calls).length, 1, "precondition: switching off pauses what we started");
  calls.length = 0;
  state.playStatus = 403;
  assert.equal(SpotifyMusic.useAsMusic(true), true);
  await settle();
  assert.equal(SpotifyMusic.sourceActive(), false);
  assert.deepEqual(pauses(calls), [], "no pause: nothing of ours was playing");
});
