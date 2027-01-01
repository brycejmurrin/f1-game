import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash, webcrypto } from "node:crypto";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { seedStore } from "../helpers/seed-store.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";
import { seedGameAudioSignalBridge } from "../helpers/game-audio-signal-bridge.mjs";
import { loadDom } from "../helpers/dom-vm.mjs";
import { makeStorage } from "../helpers/storage-faults.mjs";

const SRC = readFileSync(join(ROOT, "js/audio/spotify.js"), "utf8");
const AUTH_SRC = readFileSync(join(ROOT, "js/audio/spotify-auth.js"), "utf8");
const TOKEN_KEY = "apex26.spotify.token";
const MODE_KEY = "apex26.spotify.mode";

function token(refresh = "old-refresh") {
  return { access_token: "expired", refresh_token: refresh, expires_at: 1, scope: "streaming" };
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

// opts: { search, session, disk } seed the OAuth landing (location.search plus
// the one-shot verifier/state) and any extra localStorage key; the returned
// `flush` runs whatever the module put on setTimeout, so a debounce can be
// stepped without a real clock. Defaults leave every existing test as it was.
function load(fetchImpl, opts = {}) {
  const disk = new Map([
    ["apex26.spotify.clientId", "client-1"],
    [TOKEN_KEY, JSON.stringify(token())],
  ]);
  for (const [k, v] of opts.disk || []) disk.set(k, v);
  const session = new Map(opts.session || []);
  const pending = [];   // setTimeout callbacks, in the order they were queued
  let nodeSequence = 0;
  const elements = new Map();
  const scripts = opts.scripts || [];
  const element = (id) => {
    if (!elements.has(id)) elements.set(id, {
      value: "", dataset: {}, addEventListener(event, fn) { this[event] = fn; },
      after(node) { this.nextElementSibling = node; },
      appendChild(child) { child.parentNode = this; this.childElementCount = (this.childElementCount || 0) + 1; this.children = (this.children || []).concat(child); },
      // Like the DOM: assigning textContent replaces every child.
      get textContent() { return this._text; },
      set textContent(v) { this._text = v; this.children = []; this.childElementCount = 0; },
      _text: "", childElementCount: 0, children: [], hidden: false, style: {}, disabled: false,
      classList: { toggle() {}, add() {}, remove() {} },
      setAttribute(name, value) { this[name] = String(value); if (name === "src") this.src = String(value); },
      getAttribute(name) { return this[name] == null ? null : String(this[name]); },
      removeAttribute(name) { delete this[name]; },
    });
    return elements.get(id);
  };
  const sandbox = {
    console, Promise, Date, Math, JSON, Object, Array, String, Number,
    URL, URLSearchParams, TextEncoder, Uint8Array, Response, CustomEvent,
    fetch: fetchImpl,
    setTimeout: (fn) => pending.push(fn),
    clearTimeout: (id) => { if (id > 0) pending[id - 1] = null; },
    // The now-playing poll is a 10 s interval: registered, never fired here.
    setInterval: (fn) => { if (opts.intervals) opts.intervals.push(fn); return 1; }, clearInterval: () => {},
    location: {
      origin: "https://game.test", pathname: "/", hostname: "game.test",
      href: "https://game.test/", search: opts.search || "",
    },
    history: { replaceState() {} },
    document: {
      readyState: "complete",
      getElementById(id) {
        return opts.dom && (opts.dom === "art" || opts.dom === "player" || id === "sp-search" || id === "sp-fwd")
          ? element(id) : null;
      },
      addEventListener() {},
      dispatchEvent(event) { opts.events?.push(event.type); },
      createElement(tag) {
        if (tag === "script") {
          const script = { onerror: null, src: "" };
          scripts.push(script);
          return script;
        }
        return element("created-" + tag + "-" + ++nodeSequence);
      },
      head: opts.head || { appendChild() {} },
    },
    localStorage: {
      getItem: (key) => { opts.reads?.push(key); return disk.get(key) || null; },
      setItem: (key, value) => disk.set(key, String(value)),
      removeItem: (key) => disk.delete(key),
    },
    sessionStorage: makeStorage(session),
    Log: { info() {}, warn() {}, debug() {} },
  };
  sandbox.window = sandbox;
  Object.assign(sandbox, opts.globals || {});   // e.g. a fake GameAudio that records setMusicBackend
  seedGameAudioSignalBridge(sandbox);
  const ctx = vm.createContext(sandbox);
  loadDom(ctx);     // Dom.rovingStep (#16339): dom.js loads long before this module
  seedStore(ctx);   // spotify.js keeps its keys through GameStore.store's raw lane, over the fake localStorage above
  vm.runInContext(AUTH_SRC, ctx, { filename: absSrc("js/audio/spotify-auth.js") });
  vm.runInContext(SRC, ctx, { filename: absSrc("js/audio/spotify.js") });
  const flush = () => { const q = pending.splice(0); for (const fn of q) if (fn) fn(); };
  return { SpotifyMusic: sandbox.SpotifyMusic, disk, session, flush, element, scripts, window: sandbox };
}

test("a retryable refresh failure preserves the long-lived Spotify session", async () => {
  const original = JSON.stringify(token());
  const { SpotifyMusic, disk } = load(() => Promise.reject(new Error("offline")));

  const result = await SpotifyMusic._test.check();
  assert.equal(result.reason, "refresh-failed");
  assert.equal(disk.get(TOKEN_KEY), original,
    "offline token refresh must not turn into a permanent sign-out");
});

test("album art hides a failed CDN image and does not resurrect it on refresh", () => {
  assert.match(SRC, /dataset\.apexArtFailed/);
  assert.match(SRC, /img\.onerror\s*=\s*next \? \(\) =>/);
  assert.match(SRC, /img\.removeAttribute\("src"\)/);
  assert.match(SRC, /img\.hidden = false/);
});

test("failed current artwork keeps the neutral swatch visible in the player DOM", async () => {
  const { SpotifyMusic, element } = load((url) => {
    const u = String(url);
    if (u.endsWith("/me/player")) return Promise.resolve(jsonResponse({
      item: { name: "Fallback Track", artists: [{ name: "Artist" }], duration_ms: 120000,
        album: { images: [{ url: "https://cdn.test/expired-art.jpg" }] } },
      is_playing: true, progress_ms: 0, device: { name: "Test device", volume_percent: 50 },
    }));
    return Promise.resolve(jsonResponse({ devices: [], items: [] }));
  }, { disk: [[TOKEN_KEY, liveToken("live-art")]], dom: "art" });

  await SpotifyMusic._test.connect();
  const img = element("sp-art");
  assert.equal(img.hidden, false, "loaded artwork is visible");
  const staleFailure = img.onerror;
  assert.equal(typeof staleFailure, "function");
  staleFailure();
  assert.equal(img.hidden, false, "a failed current image leaves its neutral background visible");
  assert.equal(img.getAttribute("src"), null, "the failed URL is removed so Chromium cannot paint a broken glyph");
});

test("a delayed account check cannot overwrite a replacement Spotify session", async () => {
  let resolveAccount;
  const account = new Promise((resolve) => { resolveAccount = resolve; });
  const { SpotifyMusic, disk } = load((url) => {
    if (String(url).endsWith("/me")) return account;
    return Promise.resolve(jsonResponse({ devices: [], items: [] }));
  }, { disk: [[TOKEN_KEY, JSON.stringify({ access_token: "first", refresh_token: "first", expires_at: Date.now() + 3600000, scope: "streaming" })]] });

  const checking = SpotifyMusic._test.check();
  await new Promise((resolve) => setTimeout(resolve, 0));
  SpotifyMusic._test.disconnect();
  disk.set(TOKEN_KEY, JSON.stringify({ access_token: "replacement", refresh_token: "replacement", expires_at: Date.now() + 3600000, scope: "streaming" }));
  await SpotifyMusic._test.connect();
  assert.equal(SpotifyMusic.status().state, "connected");
  const before = SpotifyMusic.status().message;

  resolveAccount(jsonResponse({ display_name: "Old account" }));
  const result = await checking;
  assert.equal(result.reason, "stale");
  assert.equal(SpotifyMusic.status().state, "connected");
  assert.equal(SpotifyMusic.status().message, before, "the stale check paints nothing (no \"Old account\", no plan)");
});

test("a malformed token response is retryable and preserves the session", async () => {
  const original = JSON.stringify(token());
  const { SpotifyMusic, disk } = load(() => Promise.resolve(jsonResponse({}, 503)));
  const result = await SpotifyMusic._test.check();
  assert.equal(result.reason, "refresh-failed");
  assert.equal(disk.get(TOKEN_KEY), original);
});

test("a token response whose body stalls settles as a retryable refresh failure", async () => {
  let signal, resolveBody;
  const body = new Promise((resolve) => { resolveBody = resolve; });
  const { SpotifyMusic, disk, flush } = load((url, opts) => {
    if (String(url).includes("/api/token")) {
      signal = opts.signal;
      return Promise.resolve({ ok: true, status: 200, json: () => body });
    }
    return Promise.resolve(jsonResponse({ display_name: "Player" }));
  }, { globals: { AbortController } });
  const checking = SpotifyMusic._test.check();
  await settle();
  flush();
  const result = await checking;
  assert.equal(signal.aborted, true, "the stalled token body must be aborted");
  assert.equal(result.reason, "refresh-failed");
  assert.ok(disk.has(TOKEN_KEY), "a body timeout must preserve the refresh token");
  resolveBody({ access_token: "late", refresh_token: "late", expires_in: 3600 });
  await Promise.resolve();
});

test("an account response whose body stalls settles as a network failure", async () => {
  let signal, resolveBody;
  const body = new Promise((resolve) => { resolveBody = resolve; });
  const { SpotifyMusic, flush } = load((url, opts) => {
    if (String(url).includes("/api/token")) return Promise.resolve(jsonResponse({
      access_token: "fresh", refresh_token: "fresh", expires_in: 3600,
    }));
    if (String(url).includes("/v1/me")) {
      signal = opts.signal;
      return Promise.resolve({ ok: true, status: 200, json: () => body });
    }
    return Promise.resolve(jsonResponse({ devices: [] }));
  }, { globals: { AbortController } });
  const checking = SpotifyMusic._test.check();
  await settle();
  flush();
  const result = await checking;
  assert.equal(signal.aborted, true, "the stalled account body must be aborted");
  assert.equal(result.reason, "network");
  resolveBody({ display_name: "Player" });
  await Promise.resolve();
});

test("a timed-out SDK load restores a pre-existing ready hook for retry", async () => {
  const scripts = [];
  const { SpotifyMusic, flush, window } = load(() => Promise.resolve(jsonResponse({})), {
    disk: [[TOKEN_KEY, JSON.stringify({ access_token: "live", refresh_token: "r-1", expires_at: Date.now() + 3600000, scope: "streaming" })]],
    scripts,
  });
  const foreign = () => {};
  window.onSpotifyWebPlaybackSDKReady = foreign;

  const connecting = SpotifyMusic._test.setMode("browser") && SpotifyMusic._test.connect();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(scripts.length, 1, "the browser mode boot should append one SDK script");
  flush();
  await connecting;
  assert.equal(window.onSpotifyWebPlaybackSDKReady, foreign,
    "timeout cleanup must restore the callback that was installed before the attempt");
});

test("a failed SDK load removes its script: onerror, then timeout (#10646 R2)", async () => {
  const scripts = [];
  const head = { children: [], appendChild(el) { el.parentNode = this; this.children.push(el); },
    removeChild(el) { this.children = this.children.filter((c) => c !== el); el.parentNode = null; } };
  const { SpotifyMusic, flush } = load(() => Promise.resolve(jsonResponse({})), {
    disk: [[TOKEN_KEY, JSON.stringify({ access_token: "live", refresh_token: "r-1", expires_at: Date.now() + 3600000, scope: "streaming" })]],
    scripts, head,
  });
  SpotifyMusic._test.setMode("browser");
  const first = SpotifyMusic._test.connect();
  await settle();
  assert.equal(scripts.length, 1, "the first boot appends one SDK script");
  assert.equal(head.children.length, 1, "precondition: the script is in <head>");
  scripts[0].onerror();
  await first;
  await settle();
  assert.equal(head.children.length, 0, "a blocked load leaves no stale SDK script");

  const second = SpotifyMusic._test.connect();
  await settle();
  assert.equal(scripts.length, 2, "the retry appends a fresh SDK script");
  assert.equal(head.children.length, 1, "only the retry's script is in <head>");
  flush();
  await second;
  await settle();
  assert.equal(head.children.length, 0, "a timed-out load leaves no stale SDK script");
});

test("concurrent callers share one rotating refresh request", async () => {
  let refreshRequests = 0;
  const { SpotifyMusic, disk } = load((url) => {
    if (String(url).includes("/api/token")) {
      refreshRequests++;
      return Promise.resolve(jsonResponse({
        access_token: "new-access", refresh_token: "new-refresh",
        expires_in: 3600, scope: "streaming",
      }));
    }
    return Promise.resolve(jsonResponse({ display_name: "Player" }));
  });

  await Promise.all([SpotifyMusic._test.check(), SpotifyMusic._test.check()]);
  assert.equal(refreshRequests, 1, "one expired token must produce one refresh flight");
  assert.equal(JSON.parse(disk.get(TOKEN_KEY)).refresh_token, "new-refresh");
});

test("a stale invalid_grant cannot erase a replacement refresh token", async () => {
  let resolveRefresh;
  const held = new Promise((resolve) => { resolveRefresh = resolve; });
  const { SpotifyMusic, disk } = load((url) => {
    if (String(url).includes("/api/token")) return held;
    return Promise.resolve(jsonResponse({ display_name: "Player" }));
  });

  const checking = SpotifyMusic._test.check();
  const replacement = token("replacement-refresh");
  replacement.access_token = "replacement-access";
  replacement.expires_at = Date.now() + 3600000;
  disk.set(TOKEN_KEY, JSON.stringify(replacement));
  resolveRefresh(jsonResponse({ error: "invalid_grant" }));
  await checking;

  assert.equal(JSON.parse(disk.get(TOKEN_KEY)).refresh_token, "replacement-refresh");
});

test("invalid_grant for the current token still signs the dead session out", async () => {
  const { SpotifyMusic, disk } = load(() => Promise.resolve(jsonResponse({ error: "invalid_grant" })));
  await SpotifyMusic._test.check();
  assert.equal(disk.has(TOKEN_KEY), false);
});

// ── the sign-in landing: `streaming` is the SDK's scope, not remote's ─────────

/** A landing with the one-shot verifier/state in place and `?code=` on the URL. */
function landing(fetchImpl, extraDisk = []) {
  return load(fetchImpl, {
    search: "?code=auth-code&state=st-1",
    session: [["apex26.spotify.verifier", "v-1"], ["apex26.spotify.state", "st-1"]],
    disk: extraDisk,
  });
}
// handleRedirect() resolves when the EXCHANGE resolves; connectRemote()'s own
// chain (validToken -> the Web API calls) settles a few microtask turns later,
// so every assertion about what went out has to let those turns run first.
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); };

/** A token exchange that grants everything EXCEPT `streaming`. */
const noStreaming = (seen) => (url) => {
  seen.push(String(url));
  return Promise.resolve(String(url).includes("/api/token")
    ? jsonResponse({ access_token: "fresh", refresh_token: "r-1", expires_in: 3600,
                     scope: "user-read-playback-state user-modify-playback-state" })
    : jsonResponse({ devices: [], items: [] }));
};

test("remote mode connects on a token with no streaming scope", async () => {
  // `streaming` is what the Web Playback SDK needs, and remote mode never loads
  // the SDK — it drives a device you already have open through the Web API. The
  // scope check ran in BOTH modes, so a remote user signed in and got a dead
  // transport with an error telling them to tick a Web Playback box they do not
  // need. Remote is also the DEFAULT mode, so this was the common path.
  const seen = [];
  const { SpotifyMusic } = landing(noStreaming(seen));
  await SpotifyMusic._test.handleRedirect();
  await settle();
  assert.ok(seen.some((u) => u.includes("/me/player")),
            "remote mode never reached the Web API: " + seen.join(" "));
});

test("browser mode still refuses a token with no streaming scope", async () => {
  const seen = [];
  const { SpotifyMusic } = landing(noStreaming(seen), [["apex26.spotify.mode", "browser"]]);
  await SpotifyMusic._test.handleRedirect();
  await settle();
  assert.equal(seen.filter((u) => u.includes("/me/player")).length, 0,
               "the SDK cannot play without `streaming`: the sign-in must stop here");
});

test("a volume drag sends ONE PUT, carrying the value it ended on", async () => {
  // Both sliders fire per `oninput`, so a sweep across the track used to send a
  // PUT per pixel into a rate-limited endpoint that answers out of order.
  const seen = [];
  const { SpotifyMusic, flush } = landing((url) => {
    seen.push(String(url));
    return Promise.resolve(String(url).includes("/api/token")
      ? jsonResponse({ access_token: "fresh", refresh_token: "r-1", expires_in: 3600,
                       scope: "streaming user-modify-playback-state" })
      : jsonResponse({ devices: [], items: [] }));
  });
  await SpotifyMusic._test.handleRedirect();
  await settle();
  seen.length = 0;
  for (const pct of [10, 25, 40, 55, 70]) SpotifyMusic._test.setDeviceVolume(pct);
  assert.deepEqual(seen.filter((u) => u.includes("/volume")), [],
                   "nothing goes out until the drag settles");
  flush();
  await settle();   // the coalesced call still goes out through api()'s validToken chain
  const puts = seen.filter((u) => u.includes("/volume"));
  assert.equal(puts.length, 1, "five slider events sent " + puts.length + " requests");
  assert.match(puts[0], /volume_percent=70/, "the coalesced PUT must carry the LAST value");
});

test("a debounced volume PUT stays on the device selected when the drag started", async () => {
  const seen = [];
  const { SpotifyMusic, flush } = landing((url) => {
    seen.push(String(url));
    return Promise.resolve(String(url).includes("/api/token")
      ? jsonResponse({ access_token: "fresh", refresh_token: "r-1", expires_in: 3600,
                       scope: "streaming user-modify-playback-state" })
      : jsonResponse({ devices: [], items: [] }));
  }, [["apex26.spotify.device", "old-device"]]);
  await SpotifyMusic._test.handleRedirect();
  await settle();
  seen.length = 0;

  SpotifyMusic._test.setDevice("old-device");
  SpotifyMusic._test.setDeviceVolume(70);
  SpotifyMusic._test.setDevice("new-device");
  flush();
  await settle();

  const puts = seen.filter((u) => u.includes("/volume"));
  assert.equal(puts.length, 1);
  assert.match(puts[0], /volume_percent=70/);
  assert.match(puts[0], /device_id=old-device/, "the pending drag belongs to the old device");
  assert.doesNotMatch(puts[0], /device_id=new-device/);
});

test("volume gestures coalesce independently when switching devices and returning", async () => {
  const seen = [];
  const { SpotifyMusic, flush } = landing((url) => {
    seen.push(String(url));
    return Promise.resolve(String(url).includes("/api/token")
      ? jsonResponse({ access_token: "fresh", refresh_token: "r-1", expires_in: 3600,
                       scope: "streaming user-modify-playback-state" })
      : jsonResponse({ devices: [], items: [] }));
  });
  await SpotifyMusic._test.handleRedirect();
  await settle();
  seen.length = 0;

  SpotifyMusic._test.setDevice("device-a");
  SpotifyMusic._test.setDeviceVolume(70);
  SpotifyMusic._test.setDevice("device-b");
  SpotifyMusic._test.setDeviceVolume(20);
  SpotifyMusic._test.setDevice("device-a");
  SpotifyMusic._test.setDeviceVolume(40);
  SpotifyMusic._test.setDeviceVolume(45);
  assert.equal(seen.filter((u) => u.includes("/volume")).length, 0);
  flush();
  await settle();

  const puts = seen.filter((u) => u.includes("/volume")).map((u) => new URL(u));
  assert.equal(puts.length, 2, "one request per speaker in the pending batch");
  assert.deepEqual(puts.map((u) => [u.searchParams.get("device_id"), u.searchParams.get("volume_percent")]),
    [["device-a", "45"], ["device-b", "20"]]);

  seen.length = 0;
  SpotifyMusic._test.setDevice("device-b");
  SpotifyMusic._test.setDeviceVolume(30);
  flush();
  await settle();
  const next = seen.filter((u) => u.includes("/volume"));
  assert.equal(next.length, 1, "drained gestures never leak into the next batch");
  assert.match(next[0], /volume_percent=30&device_id=device-b/);
});

const liveToken = (access) => JSON.stringify({ access_token: access, refresh_token: access,
  expires_at: Date.now() + 3600000, scope: "streaming" });

test("disconnect cancels queued volume and search callbacks across reconnect", async () => {
  const requests = [];
  const { SpotifyMusic, disk, flush, element } = load((url, opts) => {
    requests.push([String(url), opts]);
    return Promise.resolve(jsonResponse({ devices: [{ id: "new-device", is_active: true }], items: [] }));
  }, { disk: [[TOKEN_KEY, liveToken("first")]], dom: true });
  await SpotifyMusic._test.connect();
  await settle();
  requests.length = 0;
  SpotifyMusic._test.setDeviceVolume(77);
  SpotifyMusic._test.setDevice("other-device");
  SpotifyMusic._test.setDeviceVolume(22);
  element("sp-search").input({ target: { value: "old query" } });
  SpotifyMusic._test.disconnect();
  disk.set(TOKEN_KEY, liveToken("second"));
  await SpotifyMusic._test.connect();
  await settle();
  flush();
  await settle();
  assert.equal(requests.filter(([url]) => /\/volume|\/search\?/.test(url)).length, 0,
    "old timers must not send requests with the replacement session's token/device");
});

test("an old now-playing response cannot overwrite the new connection", async () => {
  let resolveOld;
  const oldPoll = new Promise((resolve) => { resolveOld = resolve; });
  const requests = [];
  const { SpotifyMusic, disk } = load((url, opts) => {
    requests.push([String(url), opts]);
    if (String(url).endsWith("/me/player") && opts.headers.Authorization === "Bearer first") return oldPoll;
    if (String(url).endsWith("/me/player")) return Promise.resolve(jsonResponse({
      item: { name: "New track", artists: [{ name: "New artist" }] }, is_playing: true,
    }));
    return Promise.resolve(jsonResponse({ devices: [], items: [] }));
  }, { disk: [[TOKEN_KEY, liveToken("first")]] });
  await SpotifyMusic._test.connect();
  await settle();
  SpotifyMusic._test.disconnect();
  disk.set(TOKEN_KEY, liveToken("second"));
  await SpotifyMusic._test.connect();
  await settle();
  assert.equal(SpotifyMusic.status().track, "New track — New artist",
    "the new poll must not be blocked by the previous session's in-flight guard");
  resolveOld(jsonResponse({ item: { name: "Old track", artists: [] }, is_playing: true }));
  await settle();
  assert.equal(SpotifyMusic.status().track, "New track — New artist");
});

test("stale device and playlist search responses do not alter the replacement session", async () => {
  let resolveDevices, resolveSearch;
  const oldDevices = new Promise((resolve) => { resolveDevices = resolve; });
  const oldSearch = new Promise((resolve) => { resolveSearch = resolve; });
  const { SpotifyMusic, disk } = load((url, opts) => {
    const old = opts.headers.Authorization === "Bearer first";
    if (String(url).includes("/me/player/devices")) return old ? oldDevices
      : Promise.resolve(jsonResponse({ devices: [{ id: "current", is_active: true }] }));
    if (String(url).includes("/search?")) return old ? oldSearch
      : Promise.resolve(jsonResponse({ playlists: { items: [{ name: "Current", uri: "spotify:playlist:new" }] } }));
    return Promise.resolve(jsonResponse({ items: [] }));
  }, { disk: [[TOKEN_KEY, liveToken("first")]] });
  const firstConnect = SpotifyMusic._test.connect();
  await settle();
  const firstSearch = SpotifyMusic._test.searchPlaylists("old");
  await settle();
  SpotifyMusic._test.disconnect();
  disk.set(TOKEN_KEY, liveToken("second"));
  await SpotifyMusic._test.connect();
  await settle();
  assert.deepEqual([...SpotifyMusic._test.deviceList()].map((d) => d.id), ["current"]);
  const currentSearch = await SpotifyMusic._test.searchPlaylists("new");
  assert.equal(currentSearch[0].uri, "spotify:playlist:new");
  resolveDevices(jsonResponse({ devices: [{ id: "obsolete", is_active: true }] }));
  resolveSearch(jsonResponse({ playlists: { items: [{ name: "Obsolete", uri: "spotify:playlist:old" }] } }));
  await Promise.all([firstConnect, firstSearch]);
  assert.deepEqual([...SpotifyMusic._test.deviceList()].map((d) => d.id), ["current"]);
  assert.equal(disk.get("apex26.spotify.device"), "current");
  assert.equal((await SpotifyMusic._test.searchPlaylists("new"))[0].uri, "spotify:playlist:new");
});

test("a pending connect and delayed command do not resurrect a disconnected session", async () => {
  let resolveRefresh;
  const refresh = new Promise((resolve) => { resolveRefresh = resolve; });
  const requests = [];
  const { SpotifyMusic, disk, flush, element } = load((url, opts) => {
    requests.push([String(url), opts]);
    if (String(url).includes("/api/token")) return refresh;
    return Promise.resolve(jsonResponse({ devices: [], items: [] }));
  }, { dom: true });
  const connecting = SpotifyMusic._test.connect();
  SpotifyMusic._test.disconnect();
  disk.set(TOKEN_KEY, liveToken("replacement"));
  resolveRefresh(jsonResponse({ access_token: "original", refresh_token: "rotated", expires_in: 3600 }));
  await connecting;
  assert.equal(SpotifyMusic.status().state, "configured");
  await SpotifyMusic._test.connect();
  await settle();
  requests.length = 0;
  element("sp-fwd").click();
  await settle();
  SpotifyMusic._test.disconnect();
  disk.set(TOKEN_KEY, liveToken("third"));
  await SpotifyMusic._test.connect();
  await settle();
  requests.length = 0;
  flush();
  await settle();
  assert.equal(requests.filter(([url]) => url.endsWith("/me/player")).length, 0,
    "old command's delayed poll must not poll the new session");
});

// ── 401 and 429 from the Web API (2026-10-04) ──────────────────────────────
// Refresh ran only on LOCAL expiry, so a token refused early stayed dead until
// its expires_at while the poll repeated the 401; and the poll ignored 429's
// Retry-After, asking again every 10 s under a modest quota.
const bearer = (opts) => opts && opts.headers && opts.headers.Authorization;

test("a 401 from the Web API forces one refresh and retries once with the new token", async () => {
  const seen = [];
  const { SpotifyMusic, disk } = load((url, opts) => {
    const u = String(url);
    seen.push([u.includes("/api/token") ? "token" : u.split("/v1")[1], bearer(opts)]);
    if (u.includes("/api/token")) return Promise.resolve(jsonResponse({ access_token: "fresh", refresh_token: "r-2", expires_in: 3600 }));
    if (bearer(opts) === "Bearer revoked") return Promise.resolve(jsonResponse({ error: { status: 401 } }, 401));
    return Promise.resolve(jsonResponse({ devices: [{ id: "d1" }] }));
  }, { disk: [[TOKEN_KEY, liveToken("revoked")]] });
  const got = await SpotifyMusic._test.devices();
  assert.deepEqual(seen, [["/me/player/devices", "Bearer revoked"], ["token", undefined], ["/me/player/devices", "Bearer fresh"]],
    "refused, refreshed, retried — although the stored token was not locally expired");
  assert.equal(got.devices[0].id, "d1");
  assert.equal(JSON.parse(disk.get(TOKEN_KEY)).access_token, "fresh");
});

test("a second 401 after the forced refresh is returned, not retried forever", async () => {
  let calls = 0;
  const { SpotifyMusic } = load((url) => {
    if (String(url).includes("/api/token")) return Promise.resolve(jsonResponse({ access_token: "also-bad", refresh_token: "r-3", expires_in: 3600 }));
    calls++;
    return Promise.resolve(jsonResponse({}, 401));
  }, { disk: [[TOKEN_KEY, liveToken("revoked")]] });
  const got = await SpotifyMusic._test.devices();
  assert.equal(calls, 2, "one request, one retry");
  assert.equal(got.httpStatus, 401);
});

test("Spotify deadlines preserve the poll signal across 401 retry and hand each timer to its owner", async () => {
  const timers = new Map();
  let timerId = 0;
  const globals = {
    AbortController,
    setTimeout(fn, ms) { timers.set(++timerId, { fn, ms }); return timerId; },
    clearTimeout(id) { timers.delete(id); },
  };
  const polls = [];
  let exchange;
  const { SpotifyMusic } = load((url, opts) => {
    const path = new URL(url).pathname;
    if (path.endsWith("/me/player")) return new Promise((reply) => { polls.push({ opts, reply }); });
    if (path === "/api/token") return new Promise((reply) => { exchange = { opts, reply }; });
    return Promise.resolve(jsonResponse({ devices: [], items: [] }));
  }, { disk: [[TOKEN_KEY, liveToken("revoked")]], globals });

  await SpotifyMusic._test.connect();
  const [first] = polls;
  const [firstHeader] = timers.keys();
  assert.equal(polls.length, 1);
  assert.deepEqual([...timers.values()].map(({ ms }) => ms), [15000]);
  assert.equal(bearer(first.opts), "Bearer revoked");
  first.reply(jsonResponse({}, 401));
  await settle();
  const [tokenDeadline] = timers.keys();
  assert.notEqual(tokenDeadline, firstHeader);
  assert.equal(timers.size, 1, "clear the first header timer before refreshing");
  assert.notEqual(exchange.opts.signal, first.opts.signal, "refresh owns a separate signal");

  let finishToken;
  const tokenBody = new Promise((resolve) => { finishToken = resolve; });
  exchange.reply({ status: 200, json: () => tokenBody });
  await settle();
  assert.equal(timers.size, 2, "the token request deadline survives headers and overlaps its body deadline");
  assert.ok(timers.has(tokenDeadline));
  finishToken({ access_token: "fresh", expires_in: 3600 });
  await settle();
  const retry = polls[1];
  const [retryHeader] = timers.keys();
  assert.equal(polls.length, 2);
  assert.equal(timers.size, 1, "both token deadlines clear by the time retry headers are pending");
  assert.ok(retryHeader > tokenDeadline);
  assert.equal(bearer(retry.opts), "Bearer fresh");
  assert.equal(retry.opts.signal, first.opts.signal, "the poll's exact signal reaches the retry");

  const stalledBody = new Promise(() => {});
  retry.reply({ status: 200, ok: true, json: () => stalledBody });
  await settle();
  assert.equal(timers.has(retryHeader), false);
  const [bodyDeadline] = timers.values();
  assert.equal(timers.size, 1, "only the poll body deadline remains after retry headers");
  assert.equal(bodyDeadline.ms, 15000);
  bodyDeadline.fn();
  await settle();
  assert.equal(first.opts.signal.aborted, true, "the body deadline aborts the poll's original controller");
  assert.equal(exchange.opts.signal.aborted, false);
  assert.equal(timers.size, 0);
});

test("the now-playing poll waits out a 429's Retry-After", async () => {
  const intervals = [];
  let polls = 0, limited = true;
  const { SpotifyMusic, disk } = load((url, opts) => {
    const u = String(url);
    if (u.endsWith("/me/player")) {
      polls++;
      if (limited) return Promise.resolve(new Response("", { status: 429, headers: { "Retry-After": "120" } }));
      return Promise.resolve(jsonResponse({ item: { name: "Track", artists: [] }, is_playing: true }));
    }
    return Promise.resolve(jsonResponse({ devices: [], items: [] }));
  }, { disk: [[TOKEN_KEY, liveToken("live")]], intervals });
  await SpotifyMusic._test.connect();
  await settle();
  assert.equal(polls, 1, "precondition: the first poll went out and was rate limited");
  assert.equal(intervals.length, 1, "precondition: the 10 s poll interval is registered");
  limited = false;
  for (let i = 0; i < 5; i++) { await intervals[0](); await settle(); }
  assert.equal(polls, 1, "no poll inside the 120 s Retry-After window");
  // #10646 R3: the hold belongs to the old session. DISCONNECT -> CONNECT
  // must poll at once, not stay silent until the old Retry-After expires.
  SpotifyMusic._test.disconnect();
  disk.set(TOKEN_KEY, liveToken("second"));   // DISCONNECT signs out
  await SpotifyMusic._test.connect();
  await settle();
  assert.equal(polls, 2, "a reconnect polls now-playing despite the old session's 429 hold");
});

test("now-playing polling recovers when response headers arrive but JSON body stalls", async () => {
  const intervals = [];
  let polls = 0;
  let stalledSignal;
  let resolveStalled;
  const stalledBody = new Promise((resolve) => { resolveStalled = resolve; });
  const { SpotifyMusic, flush } = load((url, opts) => {
    if (String(url).endsWith("/me/player")) {
      polls++;
      if (polls === 1) stalledSignal = opts.signal;
      return Promise.resolve(polls === 1
        ? { ok: true, status: 200, json: () => stalledBody }
        : jsonResponse({ item: { name: "Recovered", artists: [] }, is_playing: true }));
    }
    return Promise.resolve(jsonResponse({ devices: [], items: [] }));
  }, { disk: [[TOKEN_KEY, liveToken("live")]], intervals, globals: { AbortController } });
  await SpotifyMusic._test.connect();
  await settle();
  assert.equal(polls, 1);
  flush(); // fire the fake 15 s watchdog
  await settle();
  assert.equal(stalledSignal.aborted, true, "the timeout must release the stalled network body");
  await intervals[0]();
  await settle();
  assert.equal(polls, 2, "a stalled body must not hold the poll's in-flight guard forever");
  assert.equal(SpotifyMusic.status().track, "Recovered — ");
  resolveStalled({ item: { name: "Obsolete", artists: [] }, is_playing: true });
  await settle();
  assert.equal(SpotifyMusic.status().track, "Recovered — ", "a late body cannot replace newer playback state");
});

test("a stalled now-playing body can reject after cancellation without an unhandled rejection", async () => {
  let rejectBody;
  let signal;
  const body = new Promise((_, reject) => { rejectBody = reject; });
  const { SpotifyMusic, flush } = load((url, opts) => {
    if (String(url).endsWith("/me/player")) {
      signal = opts.signal;
      return Promise.resolve({ ok: true, status: 200, json: () => body });
    }
    return Promise.resolve(jsonResponse({ devices: [], items: [] }));
  }, { disk: [[TOKEN_KEY, liveToken("live")]], globals: { AbortController } });
  await SpotifyMusic._test.connect();
  await settle();
  flush();
  await settle();
  assert.equal(signal.aborted, true);
  rejectBody(new Error("body aborted after timeout"));
  await settle();
  assert.equal(SpotifyMusic.status().state, "connected");
});

for (const failure of ["stalled", "rejected"]) {
  test(`playback refusal restores built-in music when its error body is ${failure}`, async () => {
    const audio = fakeAudio();
    let signal, resolveBody;
    const body = new Promise((resolve) => { resolveBody = resolve; });
    const { SpotifyMusic, flush } = load((url, opts) => {
      if (String(url).includes("/me/player/play")) {
        signal = opts.signal;
        return Promise.resolve({ ok: false, status: 403,
          text: () => failure === "stalled" ? body : Promise.reject(new Error("body failed")) });
      }
      return Promise.resolve(jsonResponse({ devices: [], items: [] }));
    }, { disk: [[TOKEN_KEY, liveToken("live")]], globals: { AbortController, GameAudio: audio.GameAudio } });
    await SpotifyMusic._test.connect();
    assert.ok(audio.backend, "Spotify initially owns the soundtrack");
    let settled = false;
    const playing = SpotifyMusic._test.play().then(() => { settled = true; });
    await settle();
    if (failure === "stalled") {
      assert.equal(settled, false);
      flush();
      await settle();
      assert.equal(signal.aborted, true, "the timeout releases the network body");
    }
    assert.equal(settled, true, "an unreadable refusal must settle playback");
    await playing;
    assert.equal(audio.backend, null, "built-in music regains ownership");
    assert.equal(SpotifyMusic._test.lastPlayError().status, 403);
    assert.equal(SpotifyMusic.status().message, "Spotify refused playback (403). Check playback permissions or try another track or device. " +
      "The game's own music is playing instead — fix that and press PLAY to retry.");
    const message = SpotifyMusic.status().message;
    resolveBody('{"error":{"message":"late error"}}');
    await settle();
    assert.equal(SpotifyMusic.status().message, message, "a late body cannot replace the fallback result");
  });
}

/** A fake GameAudio that records the music backend the module installs/removes. */
function fakeAudio() {
  const a = { backend: null, sets: [] };
  a.GameAudio = {
    setMusicBackend(b) { a.backend = b; a.sets.push(b); },
    musicBackend() { return a.backend; },
    setSessionType() {},
  };
  return a;
}

test("a transient refresh failure on a connected remote session keeps it connected, backend installed (H12)", async () => {
  const audio = fakeAudio();
  let tokenFails = false;
  const { SpotifyMusic, disk } = load((url) => {
    if (String(url).includes("/api/token")) {
      return tokenFails ? Promise.reject(new Error("offline"))
        : Promise.resolve(jsonResponse({ access_token: "fresh", refresh_token: "r-1", expires_in: 3600,
                                         scope: "user-modify-playback-state" }));
    }
    return Promise.resolve(jsonResponse({ devices: [], items: [], display_name: "Player" }));
  }, {
    search: "?code=auth-code&state=st-1",
    session: [["apex26.spotify.verifier", "v-1"], ["apex26.spotify.state", "st-1"]],
    globals: { GameAudio: audio.GameAudio },
  });
  await SpotifyMusic._test.handleRedirect();
  await settle();
  assert.equal(SpotifyMusic.status().state, "connected");
  assert.ok(audio.backend, "connecting installs the music backend");
  // The access token ages out and the network blips: refresh() fails TRANSIENTLY.
  disk.set(TOKEN_KEY, JSON.stringify(token("r-1")));
  tokenFails = true;
  await SpotifyMusic._test.check();
  assert.equal(SpotifyMusic.status().state, "connected",
    "demoting to configured left the backend installed but inactive: the game's music stayed silenced");
  assert.ok(audio.backend && audio.backend.active(), "an installed backend must stay active");
  assert.ok(disk.has(TOKEN_KEY), "the long-lived session survives");
});

test("switching play mode tears the OLD transport down before the stored mode flips (H25)", async () => {
  const audio = fakeAudio();
  const real = audio.GameAudio.setMusicBackend;
  // Like soundtrack.js: replacing/removing the backend stops the one being dropped.
  audio.GameAudio.setMusicBackend = (b) => { const old = audio.backend; if (old && old !== b) old.stop(); real(b); };
  const seen = [];
  const { SpotifyMusic } = load((url, o) => {
    seen.push(((o && o.method) || "GET") + " " + String(url));
    return Promise.resolve(String(url).includes("/api/token")
      ? jsonResponse({ access_token: "fresh", refresh_token: "r-1", expires_in: 3600, scope: "user-modify-playback-state" })
      : jsonResponse({ devices: [], items: [], display_name: "Player" }));
  }, {
    search: "?code=auth-code&state=st-1",
    session: [["apex26.spotify.verifier", "v-1"], ["apex26.spotify.state", "st-1"]],
    globals: { GameAudio: audio.GameAudio },
  });
  await SpotifyMusic._test.handleRedirect();
  await settle();
  assert.equal(SpotifyMusic.status().state, "connected");
  assert.equal(seen.some((u) => u.includes("/me/player/pause")), false);
  SpotifyMusic._test.setMode("browser");
  await settle();
  assert.equal(SpotifyMusic._test.mode(), "browser");
  assert.ok(seen.some((u) => u.startsWith("PUT ") && u.includes("/me/player/pause")),
    "the remote device was never paused: stop() ran against the already-flipped mode");
});


test("browser SDK next, previous and volume handle asynchronous and synchronous failures", async () => {
  const backendBlock = SRC.slice(SRC.indexOf("const BACKEND ="), SRC.indexOf("// Guarded on the global AND"));
  const prevBlock = SRC.slice(SRC.indexOf("function prev()"), SRC.indexOf("function toggle()"));
  let caught = 0;
  const rejecting = () => { const p = Promise.reject(new Error("device unavailable")); const original = p.catch.bind(p);
    p.catch = (fn) => { caught++; return original(fn); }; return p; };
  const player = { nextTrack: rejecting, previousTrack: rejecting, setVolume: rejecting };
  const ctx = vm.createContext({ player, disallows: {}, state: "connected", ready: true, mode: () => "browser", track: "song", vol: 0.5, Math });
  vm.runInContext(backendBlock + prevBlock + "; BACKEND.skip(); prev(); BACKEND.setVolume(0.3);", ctx);
  await Promise.resolve();
  assert.equal(caught, 3, "all three SDK promises attach rejection observers");
  for (const k of Object.keys(player)) player[k] = () => { throw new Error("SDK failed synchronously"); };
  assert.doesNotThrow(() => vm.runInContext("BACKEND.skip(); prev(); BACKEND.setVolume(0.3);", ctx));
});

function soundtrackAudio() {
  const ctx = vm.createContext({ Promise, Math });
  vm.runInContext(readFileSync(join(ROOT, "js/audio/soundtrack.js"), "utf8"), ctx, { filename: absSrc("js/audio/soundtrack.js") });
  return ctx.GameAudioSoundtrack.create({ context: () => null, enabled: () => false, clamp01: v => Math.max(0, Math.min(1, v)) });
}

test("the real soundtrack previous control delegates to Spotify's backend", async () => {
  const audio = soundtrackAudio();
  const seen = [];
  const { SpotifyMusic } = load((url) => {
    seen.push(String(url));
    return Promise.resolve(jsonResponse({ devices: [{ id: "fake-device", is_active: true }], items: [] }));
  }, { disk: [[TOKEN_KEY, liveToken("fake-old")]], globals: { GameAudio: audio } });
  await SpotifyMusic._test.connect();
  seen.length = 0;
  audio.prevTrack();
  await settle();
  assert.equal(seen.filter((u) => u.endsWith("/previous?device_id=fake-device")).length, 1);
});

for (const action of ["disconnect", "replace-client", "clear-client"]) {
  test(`${action} pauses the owned remote transport before clearing credentials, with no late retry`, async () => {
    const audio = soundtrackAudio();
    const seen = [];
    let finishPause, pauseSignal;
    const { SpotifyMusic, disk, flush } = load((url, opts) => {
      seen.push([String(url), opts.headers.Authorization]);
      if (String(url).includes("/pause")) {
        pauseSignal = opts.signal;
        return new Promise((resolve) => { finishPause = resolve; });
      }
      return Promise.resolve(jsonResponse({ devices: [{ id: "fake-old-device", is_active: true }], items: [] }));
    }, { disk: [[TOKEN_KEY, liveToken("fake-old")]], globals: { GameAudio: audio, AbortController } });
    await SpotifyMusic._test.connect();
    seen.length = 0;
    if (action === "disconnect") SpotifyMusic._test.disconnect();
    else SpotifyMusic._test.setClientId(action === "replace-client" ? "fake-new-client" : "");
    assert.equal(disk.has(TOKEN_KEY), false, "credential cleanup is synchronous");
    assert.equal(audio.musicBackend(), null, "backend removal is synchronous");
    assert.deepEqual(seen, [["https://api.spotify.com/v1/me/player/pause?device_id=fake-old-device", "Bearer fake-old"]],
      "pause starts synchronously using only the outgoing token and device");
    if (action === "clear-client") SpotifyMusic._test.setClientId("fake-new-client");
    disk.set(TOKEN_KEY, liveToken("fake-new"));
    await SpotifyMusic._test.connect();
    flush();
    await settle(); // let the replacement backend's own volume setup finish
    const snapshot = seen.length;
    assert.equal(pauseSignal.aborted, true, "outgoing pause is bounded by the request watchdog");
    finishPause(jsonResponse({}, 401));
    await settle();
    assert.equal(seen.length, snapshot, "late 401 must not refresh, retry, or poll the new session");
    assert.equal(JSON.parse(disk.get(TOKEN_KEY)).access_token, "fake-new");
  });
}

test("disconnect does not pause Spotify when the local soundtrack already owns music", async () => {
  const audio = soundtrackAudio();
  const seen = [];
  const { SpotifyMusic } = load((url) => {
    seen.push(String(url));
    return Promise.resolve(jsonResponse({ devices: [], items: [] }));
  }, { disk: [[TOKEN_KEY, liveToken("fake")]], globals: { GameAudio: audio } });
  await SpotifyMusic._test.connect();
  SpotifyMusic.useAsMusic(false);
  await settle();
  seen.length = 0;
  SpotifyMusic._test.disconnect();
  await settle();
  assert.deepEqual(seen, []);
});

// ── audit W19 (2026-11-09): GET /me lost `product` for Development Mode apps ──
// developer.spotify.com/documentation/web-api/tutorials/february-2026-migration-guide
// ("Removed fields": GET /me country, email, explicit_content, followers, product).
// The fixtures above now answer /me the way Spotify does today: no `product`.
const LIVE = () => JSON.stringify({ access_token: "live", refresh_token: "r-1", expires_at: Date.now() + 3600000, scope: "streaming user-modify-playback-state" });

test("a /me without `product` is an unknown plan, not \"not-premium\"", async () => {
  const { SpotifyMusic } = load(() => Promise.resolve(jsonResponse({ display_name: "Player", id: "p1" })), { disk: [[TOKEN_KEY, LIVE()]] });
  const r = await SpotifyMusic._test.check();
  assert.equal(r.reason, "ok", "a 200 with no plan field must not fail the check");
  assert.equal(r.premium, null);
  assert.equal(SpotifyMusic.status().message, "Account OK: playback permission granted (Spotify no longer tells apps " +
    "the plan; Premium is confirmed when a track starts). Press CONNECT.", "an unknown plan is neither \"not Premium\" nor \"unknown\"");
});

test("an app that still gets `product` keeps the old verdicts", async () => {
  for (const [product, reason, premium] of [["free", "not-premium", "no"], ["premium", "ok", "yes"]]) {
    const { SpotifyMusic } = load(() => Promise.resolve(jsonResponse({ display_name: "Player", product })), { disk: [[TOKEN_KEY, LIVE()]] });
    const r = await SpotifyMusic._test.check();
    assert.equal(r.reason, reason, product);
    assert.equal(r.premium, premium, product);
  }
});

test("a playback 403 PREMIUM_REQUIRED is what tells check() the account is not Premium", async () => {
  const { SpotifyMusic } = load((url, o) => {
    if (String(url).includes("/me/player/play")) return Promise.resolve(jsonResponse({ error: { status: 403, message: "Player command failed: Premium required", reason: "PREMIUM_REQUIRED" } }, 403));
    return Promise.resolve(jsonResponse({ display_name: "Player", devices: [], items: [] }));
  }, { disk: [[TOKEN_KEY, LIVE()]] });
  await SpotifyMusic._test.play();
  await settle();
  assert.equal(SpotifyMusic._test.lastPlayError().reason, "PREMIUM_REQUIRED", "precondition: the refusal was read");
  const r = await SpotifyMusic._test.check();
  assert.equal(r.reason, "not-premium");
  assert.equal(r.premium, "no");
  assert.equal(SpotifyMusic.status().message, "Signed in as Player, but this account is not Premium (Spotify refused " +
    "playback: Premium required) — the web player needs full Premium. Free, Mini and Lite cannot play here.");
});

test("check() after an authentication_error does not paint a clean account over the real cause", () => {
  const authBlock = SRC.slice(SRC.indexOf('player.addListener("authentication_error"'), SRC.indexOf('player.addListener("account_error"'));
  assert.match(authBlock, /check\(\{ after: "authentication_error" \}\)/, "the SDK refusal tells check() why it runs");
});

test("an authentication_error check with a clean account reports the player refusal, not \"Account OK\"", async () => {
  const { SpotifyMusic } = load(() => Promise.resolve(jsonResponse({ display_name: "Player" })), { disk: [[TOKEN_KEY, LIVE()]] });
  const r = await SpotifyMusic._test.check({ after: "authentication_error" });
  assert.equal(r.ok, false);
  assert.equal(r.reason, "auth-error");
  assert.equal(SpotifyMusic.status().message, "Spotify's player rejected the session, though the account and its " +
    "playback permission check out. Usually the app is not enabled for the Web Playback SDK, or its owner has no " +
    "active Premium (Spotify requires it for apps in Development Mode). Fix that in the dashboard, then press CONNECT.",
    "the player refusal, never \"Account OK\"");
});

test("an OAuth arrangement intent belongs to its sign-in state and first player opening", async () => {
  for (const [intent, leave, expected] of [["st-1", false, 1], ["old-state", false, 0], ["st-1", true, 0]]) {
    const events = [];
    let onLeave;
    const { SpotifyMusic, session } = load(noStreaming([]), {
      search: "?code=auth-code&state=st-1",
      session: [["apex26.spotify.verifier", "v-1"], ["apex26.spotify.state", "st-1"], ["apex26.spotify.arrangeState", intent]],
      globals: { SettingsNav: { onLeave(fn) { onLeave = fn; } } },
      events
    });
    await settle();
    assert.equal(session.has("apex26.spotify.arrangeState"), false);
    if (leave) onLeave("audio");
    SpotifyMusic.openPanel();
    SpotifyMusic.openPanel();
    assert.equal(events.filter(type => type === "apex:spotify-arrange-return").length, expected);
  }
});

// ── #9274 m1: the sign-in (PKCE) and token store, pinned through SpotifyMusic
// before and after the auth block moved to its own leaf file. This
// harness loads every file of the pair that exists, in manifest order, so the
// same assertions held on both sides of the carve.
const FILES = ["js/audio/spotify-auth.js", "js/audio/spotify.js"];

function loadAuth(fetchImpl, opts = {}) {
  const disk = new Map([["apex26.spotify.clientId", "client-1"], ...(opts.disk || [])]);
  const session = new Map(opts.session || []);
  const assigned = [];
  const sandbox = {
    console, Promise, Date, Math, JSON, Object, Array, String, Number,
    URL, URLSearchParams, TextEncoder, Uint8Array, Response, CustomEvent, btoa,
    crypto: webcrypto,
    fetch: fetchImpl,
    setTimeout: () => 0, clearTimeout: () => {}, setInterval: () => 1, clearInterval: () => {},
    location: {
      origin: "https://game.test", pathname: "/", hostname: "game.test",
      href: "https://game.test/" + (opts.search || ""), search: opts.search || "",
      assign: (u) => assigned.push(String(u)),
    },
    history: { replaceState() {} },
    document: {
      readyState: "complete",
      getElementById() { return null; },
      addEventListener() {},
      dispatchEvent() {},
      createElement() { return { setAttribute() {} }; },
      head: { appendChild() {} },
    },
    localStorage: makeStorage(disk),
    sessionStorage: makeStorage(session),
    Log: { info() {}, warn() {}, debug() {} },
  };
  sandbox.window = sandbox;
  seedGameAudioSignalBridge(sandbox);
  const ctx = vm.createContext(sandbox);
  seedStore(ctx);
  for (const f of FILES) vm.runInContext(readFileSync(join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
  return { SpotifyMusic: sandbox.SpotifyMusic, SpotifyAuth: sandbox.SpotifyAuth, disk, session, assigned };
}

const B64URL = /^[A-Za-z0-9_-]*$/;
const isB64url = (s, n) => typeof s === "string" && s.length === n && B64URL.test(s);
const b64url = (buf) => Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

test("CONNECT with no token starts a PKCE sign-in: one-shot keys and the exact authorize URL", async () => {
  const { SpotifyMusic, session, assigned } = loadAuth(() => Promise.reject(new Error("no fetch expected")));
  await SpotifyMusic._test.connect();
  assert.equal(assigned.length, 1, "one navigation to Spotify");
  const u = new URL(assigned[0]);
  assert.equal(u.origin + u.pathname, "https://accounts.spotify.com/authorize");
  const p = Object.fromEntries(u.searchParams);
  const verifier = session.get("apex26.spotify.verifier"), st = session.get("apex26.spotify.state");
  assert.ok(isB64url(verifier, 86), "64 random bytes, base64url");
  assert.ok(isB64url(st, 22), "16 random bytes, base64url");
  assert.equal(session.has("apex26.spotify.arrangeState"), false);
  assert.deepEqual(Object.keys(p), ["client_id", "response_type", "redirect_uri", "code_challenge_method",
    "code_challenge", "state", "scope"]);
  assert.equal(p.client_id, "client-1");
  assert.equal(p.response_type, "code");
  assert.equal(p.redirect_uri, "https://game.test/");
  assert.equal(p.code_challenge_method, "S256");
  assert.equal(p.code_challenge, b64url(createHash("sha256").update(verifier).digest()));
  assert.equal(p.state, st);
  assert.equal(p.scope, "streaming user-read-playback-state user-modify-playback-state " +
    "user-read-currently-playing playlist-read-private user-library-read");
});

test("CONNECT starts sign-in only for a missing token, in either transport", async () => {
  for (const mode of ["remote", "browser"]) {
    const fetches = [];
    const offline = (url) => { fetches.push(new URL(url).pathname); return Promise.reject(new Error("offline")); };
    const missing = loadAuth(offline, { disk: [[MODE_KEY, mode]] });
    const signIn = missing.SpotifyMusic._test.connect();
    assert.deepEqual(missing.assigned, []);
    await signIn;
    assert.equal(missing.assigned.length, 1);
    assert.deepEqual(fetches, []);

    const retained = JSON.stringify(token());
    const expired = loadAuth(offline, { disk: [[MODE_KEY, mode], [TOKEN_KEY, retained]] });
    await expired.SpotifyMusic._test.connect();
    assert.deepEqual(fetches, ["/api/token"]);
    assert.deepEqual(expired.assigned, []);
    assert.equal(expired.disk.get(TOKEN_KEY), retained);
    assert.equal(expired.SpotifyMusic.status().state, "configured");
    assert.equal(expired.SpotifyMusic.status().message,
      "Could not renew the Spotify session. Check your connection and try again.");
  }
});

test("CONNECT reads mode before the token and sees a token removed by a connecting subscriber", async () => {
  const reads = [], calls = [], messages = [];
  const { SpotifyMusic, disk } = load((url) => {
    calls.push(String(url));
    return Promise.resolve(jsonResponse({ devices: [], items: [] }));
  }, { disk: [[MODE_KEY, "remote"], [TOKEN_KEY, liveToken("outgoing")]], reads });
  SpotifyMusic.onChange(({ state, message }) => {
    messages.push(message);
    if (state === "connecting") disk.delete(TOKEN_KEY);
  });
  reads.length = 0;
  const connecting = SpotifyMusic._test.connect();
  assert.deepEqual(reads.filter((key) => key === MODE_KEY || key === TOKEN_KEY), [MODE_KEY, TOKEN_KEY]);
  assert.deepEqual(messages, []);
  disk.set(MODE_KEY, "browser");
  await connecting;
  assert.deepEqual(messages, ["Looking for your Spotify devices…", "No Spotify session. Press CONNECT to sign in."]);
  assert.equal(SpotifyMusic.status().state, "configured");
  assert.deepEqual(calls, []);
});

test("remote CONNECT adopts device discovery and uses a token replaced by its subscriber", async () => {
  const calls = [];
  let reply, started;
  const deviceResponse = new Promise((resolve) => { reply = resolve; });
  const deviceStarted = new Promise((resolve) => { started = resolve; });
  const { SpotifyMusic, disk } = load((url, opts) => {
    const endpoint = new URL(url).pathname;
    calls.push(opts.headers.Authorization);
    if (endpoint.endsWith("/devices")) { started(); return deviceResponse; }
    return Promise.resolve(jsonResponse({ items: [] }));
  }, { disk: [[TOKEN_KEY, liveToken("outgoing")]] });
  SpotifyMusic.onChange(({ state }) => {
    if (state === "connecting") disk.set(TOKEN_KEY, liveToken("replacement"));
  });
  let finished = false;
  const connecting = SpotifyMusic._test.connect().then((value) => { finished = true; return value; });
  await deviceStarted;
  await Promise.resolve();
  assert.equal(finished, false);
  reply(jsonResponse({ devices: [{ id: "device", name: "Speaker", is_active: true }] }));
  const [devices] = await connecting;
  assert.equal(devices[0].id, "device");
  assert.deepEqual([...new Set(calls)], ["Bearer replacement"]);
});

test("the sign-in landing exchanges the code and stores the token in its round-trip shape", async () => {
  const posts = [];
  const t0 = Date.now();
  // init() completes the landing at eval (readyState "complete"): settle that chain.
  const { disk, session } = loadAuth((url, o) => {
    if (String(url).includes("/api/token")) {
      posts.push({ url: String(url), o });
      return Promise.resolve(jsonResponse({ access_token: "acc-1", refresh_token: "ref-1", expires_in: 1800, scope: "streaming" }));
    }
    return Promise.resolve(jsonResponse({ devices: [], items: [] }));
  }, {
    search: "?code=auth-code&state=st-1",
    session: [["apex26.spotify.verifier", "v-1"], ["apex26.spotify.state", "st-1"]],
  });
  await settle();
  assert.equal(posts.length, 1);
  assert.equal(posts[0].url, "https://accounts.spotify.com/api/token");
  assert.equal(posts[0].o.method, "POST");
  assert.deepEqual({ ...posts[0].o.headers }, { "Content-Type": "application/x-www-form-urlencoded" });
  assert.deepEqual({ ...Object.fromEntries(posts[0].o.body) }, {
    grant_type: "authorization_code", code: "auth-code", redirect_uri: "https://game.test/",
    client_id: "client-1", code_verifier: "v-1",
  });
  const stored = JSON.parse(disk.get(TOKEN_KEY));
  assert.deepEqual(Object.keys(stored), ["access_token", "refresh_token", "expires_at", "scope"]);
  assert.equal(stored.access_token, "acc-1");
  assert.equal(stored.refresh_token, "ref-1");
  assert.equal(stored.scope, "streaming");
  assert.ok(stored.expires_at >= t0 + 1800 * 1000 && stored.expires_at <= Date.now() + 1800 * 1000);
  for (const k of ["verifier", "state", "arrangeState"]) assert.equal(session.has("apex26.spotify." + k), false);
});

test("a stored token without access_token, or unreadable JSON, reads as signed out", async () => {
  for (const raw of ["{\"refresh_token\":\"r\"}", "{not json"]) {
    const { SpotifyMusic, assigned } = loadAuth(() => Promise.reject(new Error("no fetch expected")),
      { disk: [[TOKEN_KEY, raw]] });
    await SpotifyMusic._test.connect();
    assert.equal(assigned.length, 1, raw + ": CONNECT goes to sign-in, as with no token at all");
  }
});

test("SpotifyAuth token store round-trips through the raw lane and the one key SpotifyMusic reads", () => {
  const { SpotifyAuth, disk } = loadAuth(() => Promise.reject(new Error("no fetch expected")));
  assert.equal(SpotifyAuth.readToken(), null, "no token stored");
  const t = { access_token: "a", refresh_token: "r", expires_at: 123, scope: "streaming" };
  SpotifyAuth.writeToken(t);
  assert.equal(disk.get(TOKEN_KEY), JSON.stringify(t), "a bare JSON string under apex26.spotify.token");
  assert.deepEqual({ ...SpotifyAuth.readToken() }, t);
  SpotifyAuth.clearToken();
  assert.equal(disk.has(TOKEN_KEY), false);
  assert.equal(SpotifyAuth.readToken(), null);
});

test("SpotifyAuth PKCE: the S256 challenge is base64url(sha256(verifier))", async () => {
  const { SpotifyAuth } = loadAuth(() => Promise.reject(new Error("no fetch expected")));
  assert.equal(SpotifyAuth.cryptoOk(), true);
  const v = SpotifyAuth.randomB64(64);
  assert.ok(isB64url(v, 86));
  assert.equal(await SpotifyAuth.challengeFor(v), b64url(createHash("sha256").update(v).digest()));
});

test("#11007 G352: two concurrent connect() calls build one Spotify.Player", async () => {
  let players = 0;
  const { SpotifyMusic, window } = load(() => Promise.resolve(jsonResponse({ devices: [], items: [] })), {
    disk: [[TOKEN_KEY, liveToken("live")], [MODE_KEY, "browser"]],
  });
  window.Spotify = {
    Player: class {
      constructor() {
        players++;
        this._handlers = {};
      }
      addListener(evt, fn) { this._handlers[evt] = fn; }
      connect() { return Promise.resolve(true); }
      disconnect() {}
    },
  };
  const first = SpotifyMusic._test.connect();
  const second = SpotifyMusic._test.connect();
  await Promise.all([first, second]);
  await settle();
  assert.equal(players, 1, "concurrent browser boots must share one in-flight bootPlayer promise");
});

test("#11007 G357: sign-out clears now-playing fields before renderPlayer paints", async () => {
  const intervals = [];
  const { SpotifyMusic, element, flush } = load((url) => {
    if (String(url).endsWith("/me/player")) {
      return Promise.resolve(jsonResponse({
        item: { name: "Race Groove", artists: [{ name: "Pit Lane" }], duration_ms: 200000,
          album: { images: [{ url: "https://cdn.test/art.jpg" }] } },
        is_playing: true, progress_ms: 40000,
        device: { id: "dev-9", name: "Garage Speaker", volume_percent: 33, supports_volume: true },
      }));
    }
    if (String(url).includes("/me/player/devices")) {
      return Promise.resolve(jsonResponse({ devices: [{ id: "dev-9", name: "Garage Speaker", is_active: true }] }));
    }
    return Promise.resolve(jsonResponse({ devices: [], items: [], playlists: { items: [] } }));
  }, { disk: [[TOKEN_KEY, liveToken("live")]], dom: "player", intervals });
  element("spotifypanel");
  element("sp-title");
  element("sp-artist");
  element("sp-art");
  element("sp-bar-fill");
  element("sp-results");
  element("sp-on");
  element("sp-vol");
  element("sp-vol-v");
  await SpotifyMusic._test.connect();
  await settle();
  await intervals[0]?.();
  await settle();
  assert.equal(element("sp-title").textContent, "Race Groove");
  assert.equal(element("sp-artist").textContent, "Pit Lane");
  assert.equal(element("sp-bar-fill").style.width, "20%");
  assert.equal(element("sp-elapsed").textContent, "0:40");
  assert.equal(element("sp-remaining").textContent, "−2:40");
  SpotifyMusic._test.searchPlaylists("groove");
  flush();
  await settle();
  assert.ok(element("sp-results").childElementCount > 0, "precondition: search results are painted");
  SpotifyMusic._test.disconnect();
  await settle();
  assert.equal(element("sp-title").textContent, "Not connected");
  assert.equal(element("sp-artist").textContent, "");
  assert.equal(element("sp-bar-fill").style.width, "0%");
  assert.equal(element("sp-vol").value, "");
  assert.equal(element("sp-vol-v").textContent, "—");
  assert.equal(element("sp-on").textContent, "");
  assert.equal(element("sp-art").hidden, true);
  // Sign-out forgets the search: no "no match" message for a search nobody made (#11648 C1).
  assert.equal(element("sp-results").childElementCount, 0);
});

test("#11648 C1: the results box stays empty until a search answers; a real empty search says so", async () => {
  const { SpotifyMusic, element, flush } = load((url) => {
    if (String(url).includes("/search")) return Promise.resolve(jsonResponse({ playlists: { items: [] } }));
    return Promise.resolve(jsonResponse({ devices: [], items: [] }));
  }, { disk: [[TOKEN_KEY, liveToken("live")]], dom: "player" });
  element("spotifypanel");
  const box = element("sp-results");
  await SpotifyMusic._test.connect();
  await settle();
  // results=[] and no search: nothing in the box, so #sp-results:empty hides it.
  assert.equal(box.childElementCount, 0, "no 'no match' message before any search");
  SpotifyMusic._test.searchPlaylists("nothing-matches-this");
  flush();
  await settle();
  assert.equal(box.childElementCount, 1);
  assert.equal(box.children[0].textContent, "No playlists matched that search.");
  // Clearing the field forgets the search.
  element("sp-search").input({ target: { value: "  " } });
  await settle();
  assert.equal(box.childElementCount, 0, "a cleared field drops the message");
});

test("a 204 from the now-playing poll clears the painted track, art and bar (#9459)", async () => {
  const intervals = [];
  let polls = 0;
  const { SpotifyMusic, element } = load((url) => {
    if (String(url).endsWith("/me/player")) {
      polls++;
      return Promise.resolve(polls === 1
        ? jsonResponse({
          item: { name: "Fallback Track", artists: [{ name: "Artist" }], duration_ms: 100000,
            album: { images: [{ url: "https://cdn.test/art.jpg" }] } },
          is_playing: true, progress_ms: 50000, device: { name: "Test device", volume_percent: 50 },
        })
        : new Response(null, { status: 204 }));
    }
    return Promise.resolve(jsonResponse({ devices: [], items: [] }));
  }, { disk: [[TOKEN_KEY, liveToken("live")]], dom: "art", intervals });
  await SpotifyMusic._test.connect();
  await settle();
  assert.equal(element("sp-title").textContent, "Fallback Track");
  assert.equal(element("sp-bar-fill").style.width, "50%");
  await intervals[0]();
  await settle();
  assert.equal(polls, 2);
  assert.equal(element("sp-title").textContent, "Nothing playing");
  assert.equal(element("sp-artist").textContent, "");
  assert.equal(element("sp-art").hidden, true, "no art");
  assert.equal(element("sp-art").getAttribute("src"), null);
  assert.equal(element("sp-bar-fill").style.width, "0%");
});

const savedSource = ["apex26.musicSource", JSON.stringify("spotify")];
const savedMusic = [savedSource, ["apex26.sound", "true"], ["apex26.music", "true"]];

test("saved Spotify does not start when the game has no saved sound or music setting", async () => {
  for (const setting of [[], [["apex26.sound", "true"]], [["apex26.music", "true"]]]) {
    const calls = [];
    const { SpotifyMusic } = load(async url => calls.push(url), {
      disk: [savedSource, [TOKEN_KEY, liveToken("live")], ...setting],
    });
    await settle();
    assert.deepEqual(calls, []);
    assert.equal(SpotifyMusic.connected(), false);
  }
});

test("saved Spotify waits for discovery and starts once on the usable active device", async () => {
  const audio = fakeAudio(), plays = [];
  const set = audio.GameAudio.setMusicBackend;
  audio.GameAudio.setMusicBackend = b => { if (b !== audio.backend) { set(b); b?.start(); } };
  let finish;
  const devices = new Promise(resolve => { finish = resolve; });
  const { SpotifyMusic, disk } = load(async (url, opts) => {
    if (url.endsWith("/devices")) return devices;
    if (url.includes("/player/play")) plays.push([new URL(url).searchParams.get("device_id"), opts.body]);
    return jsonResponse({ items: [] });
  }, { disk: [...savedMusic, [TOKEN_KEY, liveToken("live")], ["apex26.spotify.device", "stale"],
    ["apex26.spotify.context", "spotify:playlist:saved"]], globals: { GameAudio: audio.GameAudio } });
  await settle();
  assert.equal(audio.backend, null);
  finish(jsonResponse({ devices: [{ id: "blocked", is_restricted: true, is_active: true },
    { id: null }, { id: "phone", is_active: true }] }));
  await settle();
  assert.equal(SpotifyMusic.sourceActive(), true);
  assert.equal(disk.get("apex26.spotify.device"), "phone");
  assert.deepEqual(plays, [["phone", JSON.stringify({ context_uri: "spotify:playlist:saved" })]]);
});

test("saved Spotify never launches sign-in or takes over an unfamiliar idle speaker", async () => {
  const calls = [];
  const signedOut = load(async url => calls.push(url), { disk: [...savedMusic, [TOKEN_KEY, ""]] });
  await settle();
  assert.equal(signedOut.window.location.href, "https://game.test/");
  assert.deepEqual(calls, []);
  const audio = fakeAudio();
  const { SpotifyMusic } = load(async () => jsonResponse({ devices: [{ id: "other" }], items: [] }),
    { disk: [...savedMusic, [TOKEN_KEY, liveToken("live")]], globals: { GameAudio: audio.GameAudio } });
  await settle();
  assert.equal(SpotifyMusic.connected(), true);
  assert.equal(audio.backend, null);
});

test("connect remembers Spotify and a local choice wins over a pending Play", async () => {
  const audio = fakeAudio();
  let finish;
  const play = new Promise(resolve => { finish = resolve; });
  const { SpotifyMusic, disk } = load(async url => url.includes("/player/play") ? play :
    jsonResponse({ devices: [{ id: "phone", is_active: true }], items: [] }),
    { disk: [[TOKEN_KEY, liveToken("live")]], globals: { GameAudio: audio.GameAudio } });
  await SpotifyMusic._test.connect();
  assert.equal(disk.get(savedSource[0]), savedSource[1]);
  const playing = SpotifyMusic._test.play();
  await settle();
  SpotifyMusic.useAsMusic(false);
  finish(new Response(null, { status: 204 }));
  await playing;
  assert.equal(audio.backend, null);
});

test("IN BROWSER uses the saved session and a Play tap unlocks blocked autoplay", async () => {
  const handlers = {}, calls = [];
  const audio = fakeAudio();
  class Player {
    addListener(event, fn) { handlers[event] = fn; }
    connect() { handlers.ready({ device_id: "browser" }); return Promise.resolve(true); }
    activateElement() { calls.push("activate"); }
  }
  const { element, SpotifyMusic } = load(async url => {
    calls.push(new URL(url).pathname);
    return jsonResponse({ items: [] });
  }, { disk: [[TOKEN_KEY, liveToken("live")]], dom: "player",
    globals: { Spotify: { Player }, GameAudio: audio.GameAudio } });
  element("as-sp-mode-browser").click();
  await settle();
  assert.equal(SpotifyMusic.sourceActive(), true);
  handlers.autoplay_failed();
  assert.equal(SpotifyMusic.status().message, "Your browser blocked autoplay. Tap PLAY here to start Spotify.");
  element("as-sp-play").click();
  assert.equal(calls.at(-1), "activate");
  await settle();
  assert.equal(calls.at(-1), "/v1/me/player/play");
  assert.deepEqual(calls, ["/v1/me/player", "/v1/me/playlists", "activate", "/v1/me/player/play"]);
  handlers.player_state_changed({ paused: false, position: 15000, duration: 60000,
    track_window: { current_track: { name: "Lap", artists: [{ name: "Band" }],
      album: { images: [{ url: "https://cdn.test/art" }] } } } });
  assert.equal(element("sp-title").textContent, "Lap");
  assert.equal(element("sp-artist").textContent, "Band");
  assert.equal(element("sp-art").src, "https://cdn.test/art");
  assert.equal(element("sp-bar-fill").style.width, "25%");
  assert.equal(element("sp-vol").disabled, true);
  assert.equal(element("as-sp-mode-browser")["aria-pressed"], "true");
  handlers.player_state_changed(null);
  assert.equal(element("sp-art").hidden, true);
  assert.equal(element("sp-bar-fill").style.width, "0%");
});

test("a rate-limited playlist search gives the server's delay instead of reporting no matches", async () => {
  const { element, SpotifyMusic } = load(async () => new Response(null, {
    status: 429, headers: { "Retry-After": "17" },
  }), { disk: [[TOKEN_KEY, liveToken("live")]], dom: "player" });
  await SpotifyMusic._test.searchPlaylists("drive");
  assert.equal(element("sp-results").children[0].textContent, "Spotify is busy. Try again in 17 seconds.");
});

test("unmuting restores a saved Spotify source once and saving the same ID keeps it connected", async () => {
  let discoveries = 0;
  const audio = fakeAudio();
  const { SpotifyMusic, window } = load(async url => {
    if (url.endsWith("/devices")) discoveries++;
    return jsonResponse({ devices: [{ id: "phone", is_active: true }], items: [] });
  }, { disk: [...savedMusic, [TOKEN_KEY, liveToken("live")], ["apex26.music", "false"]],
    globals: { GameAudio: audio.GameAudio } });
  await settle();
  assert.equal(discoveries, 0);
  window.GameStore.store.set("music", true);
  SpotifyMusic.restoreSource();
  SpotifyMusic.restoreSource();
  await settle();
  SpotifyMusic._test.setClientId("client-1");
  assert.equal(discoveries, 1);
  assert.equal(SpotifyMusic.connected(), true);
  assert.equal(SpotifyMusic.sourceActive(), true);
});

test("Remote remembers an offline phone and restores it without choosing an idle speaker", async () => {
  const audio = fakeAudio(), intervals = [];
  let devices = [{ id: "other", name: "Kitchen" }];
  const { SpotifyMusic, disk, element } = load(async url => url.endsWith("/devices")
    ? jsonResponse({ devices }) : new Response(null, { status: 204 }),
    { disk: [...savedMusic, [TOKEN_KEY, liveToken("live")], ["apex26.spotify.device", "phone"]],
      dom: "player", intervals, globals: { GameAudio: audio.GameAudio } });
  await settle();
  SpotifyMusic.openPanel();
  await settle();
  assert.equal(element("sp-device2").value, "");
  assert.equal(disk.get("apex26.spotify.device"), "phone");
  assert.equal(audio.backend, null);
  devices = devices.concat({ id: "phone", name: "Phone" });
  await intervals[0]();
  assert.equal(element("sp-device2").value, "phone");
  assert.equal(SpotifyMusic.sourceActive(), true);
  assert.equal(audio.sets.length, 1);
});

test("a device switch transfers once and saves only an accepted target", async () => {
  const transfers = [];
  let accepted = false;
  const { SpotifyMusic, disk, element } = load(async (url, opts) => {
    if (url.endsWith("/devices")) return jsonResponse({ devices: [
      { id: "phone", name: "Phone", is_active: true }, { id: "pc", name: "Computer" }] });
    if (url.endsWith("/player") && opts.method === "PUT") {
      transfers.push(JSON.parse(opts.body));
      return new Response(null, { status: accepted ? 204 : 403 });
    }
    return new Response(null, { status: 204 });
  }, { disk: [[TOKEN_KEY, liveToken("live")]], dom: "player" });
  await SpotifyMusic._test.connect();
  const picker = element("sp-device2");
  const choose = () => picker.change({ target: { value: "pc" } });
  await choose();
  assert.equal(disk.get("apex26.spotify.device"), "phone");
  assert.equal(picker.value, "phone");
  accepted = true;
  await Promise.all([choose(), choose()]);
  assert.equal(disk.get("apex26.spotify.device"), "pc");
  assert.deepEqual(transfers, Array(2).fill({ device_ids: ["pc"], play: true }));
});

test("duplicate Play taps share one request and a late success cannot undo Pause", async () => {
  let finish, starts = 0;
  const pending = new Promise(resolve => { finish = resolve; });
  const { SpotifyMusic, element } = load(async url => {
    if (url.endsWith("/devices")) return jsonResponse({ devices: [{ id: "phone", is_active: true }] });
    if (url.includes("/player/play")) { starts++; return pending; }
    return new Response(null, { status: 204 });
  }, { disk: [[TOKEN_KEY, liveToken("live")]], dom: "player" });
  await SpotifyMusic._test.connect();
  element("as-sp-play").click();
  element("as-sp-play").click();
  await settle();
  assert.equal(starts, 1);
  element("as-sp-pause").click();
  finish(new Response(null, { status: 204 }));
  await settle();
  assert.equal(element("sp-toggle")["aria-label"], "Play");
});

test("switching music sources cancels discovery recovery before the phone returns", async () => {
  const audio = fakeAudio(), intervals = [];
  let requests = 0;
  const { SpotifyMusic } = load(async url => {
    if (url.endsWith("/devices")) {
      requests++;
      return jsonResponse({ devices: requests === 1 ? [] : [{ id: "phone", is_active: true }] });
    }
    return new Response(null, { status: 204 });
  }, { disk: [...savedMusic, [TOKEN_KEY, liveToken("live")]], intervals, globals: { GameAudio: audio.GameAudio } });
  await settle();
  SpotifyMusic.useAsMusic(false);
  await intervals[0]();
  assert.equal(requests, 1);
  assert.equal(SpotifyMusic.sourceActive(), false);
});

test("Remote respects the phone's volume capability before the first playback poll", async () => {
  const audio = soundtrackAudio(), writes = [];
  const { SpotifyMusic, element, flush } = load(async url => {
    if (url.includes("/volume")) writes.push(url);
    if (url.endsWith("/devices")) return jsonResponse({ devices: [
      { id: "phone", is_active: true, supports_volume: false, volume_percent: 24 },
    ] });
    return new Response(null, { status: 204 });
  }, { disk: [[TOKEN_KEY, liveToken("live")]], dom: "player", globals: { GameAudio: audio } });
  await SpotifyMusic._test.connect();
  assert.equal(element("sp-vol").disabled, true);
  assert.equal(element("sp-vol-v").textContent, "24");
  audio.musicBackend().setVolume(0.7);
  SpotifyMusic._test.setDeviceVolume(80);
  flush();
  await settle();
  assert.deepEqual(writes, []);
});

test("connecting the real soundtrack preserves speaker volume until a deliberate mixer adjustment", async () => {
  const audio = soundtrackAudio(), writes = [];
  const { SpotifyMusic, flush } = load(async url => {
    if (url.includes("/volume")) writes.push(new URL(url).searchParams.get("volume_percent"));
    if (url.endsWith("/devices")) return jsonResponse({ devices: [
      { id: "soundbar", is_active: true, supports_volume: true, volume_percent: 18 },
    ] });
    return new Response(null, { status: 204 });
  }, { disk: [[TOKEN_KEY, liveToken("live")]], globals: { GameAudio: audio } });
  await SpotifyMusic._test.connect();
  flush();
  await settle();
  assert.deepEqual(writes, []);
  assert.equal(audio.setMusicVolume(0.7), 0.7);
  audio.setMusicVolume(0.4);
  flush();
  await settle();
  assert.deepEqual(writes, [], "restoring a mixer level must not change the speaker");
  audio.setMusicVolume(0.38, true);
  audio.setMusicVolume(0.7); // a concurrent restore must not overwrite the gesture
  flush();
  await settle();
  assert.deepEqual(writes, ["38"]);
});

test("Remote controls report Spotify refusals, preserve the target and honor Retry-After", async () => {
  const actions = [], rows = {};
  const SettingRow = { wire(id, row) { rows[id] = row; }, paint() {}, disable() {} };
  const { SpotifyMusic, element, flush } = load(async (url, opts) => {
    const { pathname, searchParams } = new URL(url);
    if (pathname.endsWith("/devices")) return jsonResponse({ devices: [{ id: "phone+1", is_active: true }] });
    if (!opts.method) return new Response(null, { status: 204 });
    const command = pathname.split("/").at(-1);
    actions.push([command, opts.method, searchParams.get("device_id"), searchParams.get("state")]);
    if (command === "previous") throw new Error("offline");
    return new Response(null, { status: { next: 404, shuffle: 403, repeat: 429 }[command],
      headers: { "Retry-After": "45" } });
  }, { disk: [[TOKEN_KEY, liveToken("live")]], dom: "player", globals: { SettingRow } });
  await SpotifyMusic._test.connect();
  element("sp-fwd").click();
  await settle();
  assert.equal(element("sp-status2").textContent, "Next track failed. Refresh devices and choose where to play.");
  await element("sp-prev").click();
  assert.equal(SpotifyMusic.status().message, "Previous track failed. Check your connection.");
  await rows["sp-shuffle"].write("on");
  assert.equal(SpotifyMusic.status().message, "Shuffle failed. Spotify restricted this control. Check the device and account.");
  await rows["sp-repeat"].write("context");
  assert.equal(SpotifyMusic.status().message, "Repeat unavailable. Try again in 45 seconds.");
  element("sp-fwd").click();
  flush();
  await settle();
  assert.deepEqual(actions, [
    ["next", "POST", "phone+1", null], ["previous", "POST", "phone+1", null],
    ["shuffle", "PUT", "phone+1", "true"], ["repeat", "PUT", "phone+1", "context"],
  ]);
  assert.equal(SpotifyMusic.connected(), true);
});

test("a delayed skip refusal cannot replace a newer pause result", async () => {
  let finish;
  const skip = new Promise(resolve => { finish = resolve; });
  const { SpotifyMusic, element } = load(async url => {
    if (url.includes("/next")) return skip;
    if (url.includes("/pause")) return new Response(null, { status: 503 });
    if (url.endsWith("/devices")) return jsonResponse({ devices: [{ id: "phone", is_active: true }] });
    return new Response(null, { status: 204 });
  }, { disk: [[TOKEN_KEY, liveToken("live")]], dom: "player" });
  await SpotifyMusic._test.connect();
  element("sp-fwd").click();
  await settle();
  element("as-sp-pause").click();
  await settle();
  finish(new Response(null, { status: 404 }));
  await settle();
  assert.equal(SpotifyMusic.status().message, "Pause failed. Spotify returned 503. Try again.");
});

test("a missing playlist cannot start a different queue, and waking a phone resumes only once", async () => {
  const commands = [];
  const { SpotifyMusic, disk } = load(async (url, opts) => {
    if (url.endsWith("/devices")) return jsonResponse({ devices: [{ id: "phone", is_active: true }] });
    if (opts.method === "PUT") commands.push([new URL(url).pathname, JSON.parse(opts.body)]);
    if (url.includes("/player/play")) return jsonResponse({ error: {
      reason: opts.body === "{}" ? "NO_ACTIVE_DEVICE" : "Playlist not found" } }, 404);
    return new Response(null, { status: 204 });
  }, { disk: [[TOKEN_KEY, liveToken("live")], ["apex26.spotify.context", "spotify:playlist:missing"]] });
  await SpotifyMusic._test.connect();
  await SpotifyMusic._test.play();
  assert.equal(commands.length, 1);
  disk.delete("apex26.spotify.context");
  await SpotifyMusic._test.play();
  assert.deepEqual(commands.slice(1), [
    ["/v1/me/player/play", {}], ["/v1/me/player", { device_ids: ["phone"], play: true }],
  ]);
});

test("a phone disappearing mid-play cannot redirect the retry to an active speaker", async () => {
  let device = "phone";
  const commands = [], intervals = [];
  const { SpotifyMusic, disk } = load(async (url, opts) => {
    if (url.endsWith("/devices")) return jsonResponse({ devices: [{ id: device, is_active: true }] });
    if (opts.method === "PUT") commands.push(url);
    if (url.includes("/player/play")) return jsonResponse({ error: { reason: "NO_ACTIVE_DEVICE" } }, 404);
    return new Response(null, { status: 204 });
  }, { disk: [[TOKEN_KEY, liveToken("live")]], intervals });
  await SpotifyMusic._test.connect();
  device = "speaker";
  await SpotifyMusic._test.play();
  await intervals[0]();
  assert.equal(disk.get("apex26.spotify.device"), "phone");
  assert.deepEqual(commands, ["https://api.spotify.com/v1/me/player/play?device_id=phone"]);
});

test("device discovery throttling blocks automatic play and repeated manual refresh", async () => {
  const audio = fakeAudio(), requests = [];
  const { SpotifyMusic, element } = load(async url => {
    requests.push(url);
    if (url.endsWith("/devices")) return new Response(null, { status: 429, headers: { "Retry-After": "60" } });
    return new Response(null, { status: 204 });
  }, { disk: [[TOKEN_KEY, liveToken("live")]], dom: "player", globals: { GameAudio: audio.GameAudio } });
  await SpotifyMusic._test.connect();
  requests.length = 0;
  await element("sp-refresh2").click();
  element("as-sp-play").click();
  await settle();
  assert.deepEqual(requests, []);
  assert.equal(audio.backend, null);
});

test("a refused pause restores the playing toggle immediately", async () => {
  const { SpotifyMusic, element } = load(async url => {
    if (url.endsWith("/devices")) return jsonResponse({ devices: [{ id: "phone", is_active: true }] });
    if (url.endsWith("/player")) return jsonResponse({ is_playing: true, item: { name: "Lap" } });
    return new Response(null, { status: 403 });
  }, { disk: [[TOKEN_KEY, liveToken("live")]], dom: "player" });
  await SpotifyMusic._test.connect();
  await settle();
  assert.equal(SpotifyMusic.connected(), true, "a playlist permission failure cannot block the transport");
  assert.equal(element("sp-toggle")["aria-label"], "Pause");
  element("as-sp-pause").click();
  await settle();
  assert.equal(element("sp-toggle")["aria-label"], "Pause");
});

function browserStartup(firstConnect) {
  const audio = fakeAudio(), players = [];
  class Player {
    constructor() { this.events = {}; players.push(this); }
    addListener(name, fn) { this.events[name] = fn; }
    connect() {
      if (players.length === 1) return firstConnect(this);
      this.events.ready({ device_id: "replacement" });
      return Promise.resolve(true);
    }
    disconnect() { this.disconnected = true; return Promise.reject(new Error("already offline")); }
  }
  const game = load(async () => jsonResponse({ items: [] }), {
    disk: [[TOKEN_KEY, liveToken("live")], [MODE_KEY, "browser"]], dom: "player",
    globals: { Spotify: { Player }, GameAudio: audio.GameAudio },
  });
  return { ...game, players };
}

for (const [problem, start] of [
  ["refused connect", () => Promise.resolve(false)],
  ["hung connect", () => new Promise(() => {})],
  ["missing ready event", () => Promise.resolve(true)],
]) {
  test(`Spotify browser recovers from ${problem} and ignores obsolete ready`, async () => {
    const { SpotifyMusic, players, element, flush } = browserStartup(start);
    const first = SpotifyMusic._test.connect();
    await settle();
    flush();
    await first;
    assert.equal(players[0].disconnected, true);
    assert.equal(SpotifyMusic.sourceActive(), false);
    assert.equal(SpotifyMusic.status().state, "error");
    assert.equal(element("as-sp-connect").disabled, false);
    await SpotifyMusic._test.connect();
    await settle();
    players[0].events.ready({ device_id: "obsolete" });
    flush();
    assert.equal(players.length, 2);
    assert.equal(SpotifyMusic.status().deviceId, "replacement");
    assert.equal(SpotifyMusic.sourceActive(), true);
  });
}

test("Spotify browser not_ready releases the soundtrack and allows reconnect", async () => {
  const { SpotifyMusic, players, flush } = browserStartup(player => {
    player.events.ready({ device_id: "first" });
    return Promise.resolve(true);
  });
  await SpotifyMusic._test.connect();
  await settle();
  flush();
  assert.equal(SpotifyMusic.sourceActive(), true);
  players[0].events.not_ready({ device_id: "first" });
  assert.equal(SpotifyMusic.sourceActive(), false);
  assert.equal(SpotifyMusic.connected(), false);
  await SpotifyMusic._test.connect();
  await settle();
  players[0].events.not_ready({ device_id: "first" });
  assert.equal(SpotifyMusic.status().deviceId, "replacement");
  assert.equal(SpotifyMusic.sourceActive(), true);
});

async function browserTransportFixture() {
  const handlers = {};
  let sdk;
  class Player {
    constructor() { sdk = this; }
    addListener(event, fn) { handlers[event] = fn; }
    connect() { handlers.ready({ device_id: "in-browser" }); return Promise.resolve(true); }
    disconnect() {}
  }
  const { SpotifyMusic, element } = load(async () => jsonResponse({ items: [] }), {
    disk: [[TOKEN_KEY, liveToken("live")], [MODE_KEY, "browser"]],
    dom: "player", globals: { Spotify: { Player } },
  });
  await SpotifyMusic._test.connect();
  await settle();
  const report = (paused, disallows = {}) => handlers.player_state_changed({ paused, disallows, position: 4000, duration: 60000,
    track_window: { current_track: { name: "Ocean", uri: "spotify:track:ocean", artists: [{ name: "Band" }] } } });
  return { SpotifyMusic, element, sdk, report };
}

for (const kind of ["throw", "reject"]) {
  test(`browser transport reports SDK ${kind} and preserves play/pause state`, async () => {
    const { element, sdk, report } = await browserTransportFixture();
    for (const [method, label, control, paused] of [
      ["resume", "Resume", "as-sp-play", true], ["pause", "Pause", "as-sp-pause", false],
      ["nextTrack", "Next track", "sp-fwd", false], ["previousTrack", "Previous track", "sp-prev", true],
    ]) {
      report(paused);
      sdk[method] = () => {
        if (kind === "throw") throw new Error("unavailable");
        return Promise.reject(new Error("unavailable"));
      };
      element(control).click();
      await settle();
      assert.equal(element("sp-status2").textContent, label + " failed in this browser. Try again or switch to REMOTE.");
      assert.equal(element("sp-toggle")["aria-label"], paused ? "Play" : "Pause");
    }
  });
}

test("a late SDK rejection cannot replace a newer command or a signed-out session", async () => {
  const { SpotifyMusic, element, sdk, report } = await browserTransportFixture();
  report(false);
  let rejectPause, rejectNext;
  sdk.pause = () => new Promise((_, reject) => { rejectPause = reject; });
  sdk.nextTrack = () => new Promise((_, reject) => { rejectNext = reject; });
  element("as-sp-pause").click();
  element("sp-fwd").click();
  const before = SpotifyMusic.status().message;
  rejectPause(new Error("late pause"));
  await settle();
  assert.equal(SpotifyMusic.status().message, before);
  assert.equal(element("sp-toggle")["aria-label"], "Play");
  SpotifyMusic._test.disconnect();
  const signedOut = SpotifyMusic.status().message;
  rejectNext(new Error("late skip"));
  await settle();
  assert.equal(SpotifyMusic.status().message, signedOut);
});

test("browser device readiness alone cannot take over the soundtrack after a refused transfer", async () => {
  const { SpotifyMusic, window, players, element } = browserStartup(player => {
    player.events.ready({ device_id: "first" });
    return Promise.resolve(true);
  });
  const fetch = window.fetch;
  window.fetch = async url => url.endsWith("/player") ? new Response(null, { status: 403 }) : fetch(url);
  await SpotifyMusic._test.connect();
  await settle();
  assert.equal(players[0].disconnected, true);
  assert.equal(SpotifyMusic.sourceActive(), false);
  assert.equal(SpotifyMusic.status().state, "error");
  assert.equal(element("as-sp-connect").disabled, false);
  window.fetch = fetch;
  await SpotifyMusic._test.connect();
  await settle();
  assert.equal(SpotifyMusic.sourceActive(), true);
});

test("Remote-only tokens survive account checks and an offline check without loading the SDK", async () => {
  const audio = fakeAudio();
  let offline = false;
  const remote = JSON.stringify({ ...JSON.parse(liveToken("remote")), scope: "user-read-playback-state user-modify-playback-state" });
  const { SpotifyMusic, scripts } = load(async url => {
    if (offline) throw new Error("offline");
    if (url.endsWith("/me")) return jsonResponse({ product: "premium" });
    return jsonResponse({ devices: [{ id: "phone", is_active: true }], items: [] });
  }, { disk: [[TOKEN_KEY, remote]], globals: { GameAudio: audio.GameAudio } });
  await SpotifyMusic._test.connect();
  assert.equal((await SpotifyMusic._test.check()).ok, true);
  offline = true;
  assert.equal((await SpotifyMusic._test.check()).reason, "network");
  assert.equal(audio.backend.active(), true);
  SpotifyMusic._test.setMode("browser");
  await SpotifyMusic._test.connect();
  assert.equal(scripts.length, 0);
  assert.equal(SpotifyMusic.status().state, "error");
});

test("an expired session without a refresh token releases the soundtrack and enables sign-in", async () => {
  const intervals = [], audio = fakeAudio();
  const { SpotifyMusic, disk, element } = load(async () => jsonResponse({
    devices: [{ id: "phone", is_active: true }], items: [],
  }), { disk: [[TOKEN_KEY, liveToken("live")]], dom: "player", intervals, globals: { GameAudio: audio.GameAudio } });
  await SpotifyMusic._test.connect();
  await settle();
  disk.set(TOKEN_KEY, JSON.stringify({ access_token: "expired", expires_at: 1 }));
  await intervals[0]();
  assert.equal(SpotifyMusic.status().state, "configured");
  assert.equal(element("as-sp-connect").disabled, false);
  assert.equal(audio.backend, null);
});

test("an obsolete Play cannot retry after token refresh and a source switch", async () => {
  let finish, starts = 0;
  const refresh = new Promise(resolve => { finish = resolve; });
  const { SpotifyMusic } = load(async url => {
    if (url.endsWith("/api/token")) return refresh;
    if (url.includes("/player/play")) { starts++; return jsonResponse({}, 401); }
    return jsonResponse({ devices: [{ id: "phone", is_active: true }], items: [] });
  }, { disk: [[TOKEN_KEY, liveToken("live")]] });
  await SpotifyMusic._test.connect();
  const playing = SpotifyMusic._test.play();
  await settle();
  SpotifyMusic.useAsMusic(false);
  finish(jsonResponse({ access_token: "fresh", expires_in: 3600 }));
  await playing;
  assert.equal(starts, 1);
  assert.equal(SpotifyMusic.sourceActive(), false);
});

test("a delayed player state on restore does not restart a phone's playing queue", async () => {
  let finish;
  const playback = new Promise(resolve => { finish = resolve; });
  const audio = fakeAudio(), writes = [];
  audio.GameAudio.setMusicBackend = b => { audio.backend = b; b?.start(); };
  const { SpotifyMusic } = load(async (url, opts) => {
    if (opts.method === "PUT") writes.push(url);
    if (url.endsWith("/player")) return playback;
    return jsonResponse({ devices: [{ id: "phone", is_active: true }], items: [] });
  }, { disk: [...savedMusic, [TOKEN_KEY, liveToken("live")], ["apex26.spotify.context", "spotify:playlist:old"]],
    globals: { GameAudio: audio.GameAudio } });
  await settle();
  finish(jsonResponse({ is_playing: true, item: { name: "Current", artists: [{ name: "Band" }] },
    device: { id: "phone" } }));
  await settle();
  assert.equal(SpotifyMusic.status().track, "Current — Band");
  assert.equal(SpotifyMusic.sourceActive(), true);
  assert.deepEqual(writes, []);
});

test("a different active speaker cannot replace the selected phone's now-playing information", async () => {
  const { SpotifyMusic, disk, element } = load(async url => {
    if (url.endsWith("/player")) return jsonResponse({ is_playing: true, item: { name: "Elsewhere" },
      device: { id: "speaker", name: "Kitchen" } });
    return jsonResponse({ devices: [{ id: "phone" }, { id: "speaker", is_active: true }], items: [] });
  }, { disk: [[TOKEN_KEY, liveToken("live")], ["apex26.spotify.device", "phone"]], dom: "player" });
  await SpotifyMusic._test.connect();
  await settle();
  assert.equal(SpotifyMusic.status().track, null);
  assert.equal(element("sp-toggle")["aria-label"], "Play");
  assert.equal(disk.get("apex26.spotify.device"), "phone");
});

test("an autoplay block during transfer survives the response until the user taps Play", async () => {
  const { SpotifyMusic, players, element } = browserStartup(player => {
    player.events.ready({ device_id: "browser" });
    player.events.autoplay_failed();
    return Promise.resolve(true);
  });
  await SpotifyMusic._test.connect();
  await settle();
  assert.equal(SpotifyMusic.status().message, "Your browser blocked autoplay. Tap PLAY here to start Spotify.");
  element("as-sp-play").click();
  await settle();
  assert.equal(SpotifyMusic.status().message, "Playing.");
  assert.equal(players.length, 1);
});

test("a successful Play response yields to subsequent device and playback reports", async () => {
  const intervals = [];
  let id = "speaker";
  const { SpotifyMusic } = load(async url => {
    if (url.endsWith("/devices")) return jsonResponse({ devices: [{ id: "phone", is_active: true }] });
    if (url.endsWith("/player") && id) return jsonResponse({
      device: { id }, is_playing: true, item: { name: "Drive", artists: [{ name: "Band" }] },
    });
    return new Response(null, { status: 204 });
  }, { disk: [[TOKEN_KEY, liveToken("live")], ["apex26.spotify.device", "phone"]], intervals });
  await SpotifyMusic._test.connect();
  await SpotifyMusic._test.play();
  await intervals[0]();
  assert.equal(SpotifyMusic.status().message, "Spotify is active on another device. Press PLAY to use the selected device.");
  id = "phone";
  await intervals[0]();
  assert.equal(SpotifyMusic.status().message, "Playing.");
  id = null;
  await intervals[0]();
  assert.equal(SpotifyMusic.status().message, "No playback reported. Press PLAY or choose a playlist.");
});

test("Spotify opens over pause, returns focus and keeps the settings route separate", async () => {
  const focus = [], pages = [], frames = [];
  const { SpotifyMusic, element } = load(async () => jsonResponse({ devices: [], items: [] }), {
    disk: [[TOKEN_KEY, liveToken("live")]], dom: "player", globals: {
      requestAnimationFrame(fn) { frames.push(fn); },
      SettingsNav: { show(page) { pages.push(page); } },
    },
  });
  const pause = element("pausemenu"), settings = element("pmsettings"), player = element("spotifypanel");
  pause.hidden = false;
  settings.hidden = player.hidden = true;
  element("pm-resume").focus = () => focus.push("pm-resume");
  element("as-sp-open").focus = () => focus.push("as-sp-open");
  await SpotifyMusic._test.connect();
  const origin = element("pm-spotify");
  origin.focus = () => focus.push("pm-spotify");
  SpotifyMusic.openPanel(true, origin);
  assert.equal(player.hidden, false);
  assert.equal(pause.hidden, false);
  element("sp-close").click();
  frames.shift()();
  assert.equal(player.hidden, true);
  assert.equal(settings.hidden, true);
  assert.deepEqual(focus, ["pm-spotify"]);
  assert.deepEqual(pages, []);

  pause.hidden = true;
  settings.hidden = false;
  SpotifyMusic.openPanel();
  assert.equal(settings.hidden, true);
  element("sp-close").click();
  assert.equal(settings.hidden, false);
  assert.deepEqual(pages, ["audio"]);
  assert.equal(focus.at(-1), "as-sp-open");

  pause.hidden = false;
  settings.hidden = true;
  SpotifyMusic.openPanel(true, origin, () => element("pm-resume").focus());
  SpotifyMusic._test.disconnect();
  element("sp-close").click();
  frames.shift()();
  assert.equal(focus.at(-1), "pm-resume");
  assert.equal(settings.hidden, true);
});

function resultPlayButtons(element) {
  return element("sp-results").children.map(row =>
    row.dataset.resultPart === "pair" ? row.children[0] : row);
}

test("one Spotify search returns playable songs and playlists and plays each with the correct request body", async () => {
  const calls = [], writes = [];
  const { SpotifyMusic, disk, element } = load(async (url, opts) => {
    if (url.includes("/search?")) {
      calls.push(new URL(url));
      return jsonResponse({
        tracks: { items: [null, { name: "Local", uri: "spotify:track:local", is_local: true },
          { name: "Region", uri: "spotify:track:x", restrictions: { reason: "market" } },
          { name: "Unavailable", uri: "spotify:track:y", is_playable: false },
          { name: "Night Race", uri: "spotify:track:one", artists: [{ name: "Band" }, null] }] },
        playlists: { items: [null, { name: "Race mix", uri: "spotify:playlist:mix", owner: { display_name: "Sam" } }] },
      });
    }
    if (url.includes("/player/play")) writes.push([new URL(url).searchParams.get("device_id"), JSON.parse(opts.body)]);
    if (url.endsWith("/devices")) return jsonResponse({ devices: [{ id: "phone", is_active: true }] });
    return new Response(null, { status: 204 });
  }, { disk: [[TOKEN_KEY, liveToken("live")], ["apex26.spotify.context", "spotify:playlist:old"]], dom: "player" });
  await SpotifyMusic._test.connect();
  const hits = await SpotifyMusic._test.searchPlaylists("race & night");
  assert.deepEqual(Array.from(hits, r => [r.kind, r.name, r.by]), [["song", "Night Race", "Band"], ["playlist", "Race mix", "Sam"]]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].searchParams.get("q"), "race & night");
  assert.equal(calls[0].searchParams.get("type"), "track,playlist");
  assert.equal(calls[0].searchParams.get("limit"), "10");
  const [song, playlist] = resultPlayButtons(element);
  assert.equal(song["aria-label"], "Play song Night Race · Band");
  assert.equal(playlist["aria-label"], "Play playlist Race mix · Sam");
  song.onclick();
  await settle();
  assert.equal(disk.get("apex26.spotify.context"), "spotify:playlist:old");
  playlist.onclick();
  await settle();
  element("sp-search").input({ target: { value: "" } });
  assert.equal(element("sp-playlist2").value, "spotify:playlist:mix");
  assert.equal(element("sp-playlist2").children.at(-1).textContent, "Race mix");
  assert.deepEqual(writes, [
    ["phone", { uris: ["spotify:track:one"] }],
    ["phone", { context_uri: "spotify:playlist:mix" }],
  ]);
});

test("browser search plays a single song on the SDK device and activates inside the tap", async () => {
  const calls = [];
  class Player {
    addListener(key, cb) { this[key] = cb; }
    connect() { this.ready({ device_id: "tab" }); return Promise.resolve(true); }
    activateElement() { calls.push("activated"); }
  }
  const { SpotifyMusic, element } = load(async (url, opts) => {
    if (url.includes("/search?")) return jsonResponse({ tracks: { items: [
      { name: "Song", uri: "spotify:track:test", artists: [] },
    ] } });
    if (url.includes("/player/play")) calls.push([new URL(url).searchParams.get("device_id"), JSON.parse(opts.body)]);
    return new Response(null, { status: 204 });
  }, { disk: [[TOKEN_KEY, liveToken("live")], [MODE_KEY, "browser"]], dom: "player", globals: { Spotify: { Player } } });
  await SpotifyMusic._test.connect();
  await settle();
  await SpotifyMusic._test.searchPlaylists("song");
  resultPlayButtons(element)[0].onclick();
  assert.deepEqual(calls, ["activated"]);
  await settle();
  assert.deepEqual(calls[1], ["tab", { uris: ["spotify:track:test"] }]);
});

test("Spotify filters songs and playlists locally and clears the controls with the search", async () => {
  const queries = [];
  const { SpotifyMusic, element, flush } = load(async url => {
    if (url.includes("/search?")) {
      queries.push(new URL(url).searchParams.get("q"));
      return jsonResponse({
        tracks: { items: [{ name: "Sprint", uri: "spotify:track:sprint" }] },
        playlists: { items: [{ name: "Sprint", uri: "spotify:playlist:sprint" }] },
      });
    }
    return jsonResponse({ devices: [], items: [] });
  }, { disk: [[TOKEN_KEY, liveToken("live")]], dom: "player" });
  await SpotifyMusic._test.connect();
  const input = element("sp-search"), filters = input.nextElementSibling;
  assert.equal(filters.hidden, true);
  input.value = "Sprint";
  input.input({ target: input });
  flush();
  await settle();
  assert.equal(filters.hidden, false);
  assert.deepEqual(filters.children.map(button => button.textContent), ["ALL", "SONGS", "PLAYLISTS"]);
  const check = (index, names) => {
    assert.deepEqual(filters.children.map(b => b.getAttribute("aria-pressed")),
      [0, 1, 2].map(i => String(i === index)));
    assert.deepEqual(resultPlayButtons(element).map(row => row.getAttribute("aria-label")), names);
  };
  const song = "Play song Sprint", playlist = "Play playlist Sprint";
  check(0, [song, playlist]);
  filters.children[1].onclick();
  check(1, [song]);
  filters.children[2].onclick();
  check(2, [playlist]);
  filters.children[0].onclick();
  check(0, [song, playlist]);
  input.value = "";
  input.input({ target: input });
  flush();
  await settle();
  assert.equal(filters.hidden, true);
  assert.equal(element("sp-results").childElementCount, 0);
  assert.deepEqual(queries, ["Sprint"]);
});

test("a mixed response keeps relinked songs and usable playlists when sibling records are malformed", async () => {
  const requests = [];
  const { SpotifyMusic } = load(async url => {
    requests.push(new URL(url));
    return jsonResponse({
      tracks: { items: [
        { name: "Invalid", uri: 12 },
        { name: "Demo", uri: "spotify:track:localMarket", is_playable: true,
          linked_from: { uri: "spotify:track:otherMarket" }, artists: [null, { name: "Artist" }] },
      ] },
      playlists: { items: [null, { name: "Corrupt", uri: {} },
        { name: "Liked", uri: "spotify:playlist:valid", owner: null }] },
    });
  }, { disk: [[TOKEN_KEY, liveToken("live")]] });
  const term = 'artist:"Björk" + racing & #1 🏁';
  const hits = await SpotifyMusic._test.searchPlaylists(term);
  assert.equal(requests[0].searchParams.get("q"), term);
  assert.deepEqual(Array.from(hits, r => [r.kind, r.uri, r.by]),
    [["song", "spotify:track:localMarket", "Artist"], ["playlist", "spotify:playlist:valid", ""]]);
});

test("another search during Retry-After does not call Spotify, and disconnect clears the hold", async () => {
  let count = 0;
  const { SpotifyMusic, disk } = load(async url => {
    if (!url.includes("/search?")) return new Response(null, { status: 204 });
    if (++count === 1) return new Response(null, { status: 429, headers: { "Retry-After": "60" } });
    return jsonResponse({ tracks: { items: [{ name: "Next", uri: "spotify:track:next" }] } });
  }, { disk: [[TOKEN_KEY, liveToken("first")]] });
  await SpotifyMusic._test.searchPlaylists("first");
  await SpotifyMusic._test.searchPlaylists("another");
  assert.equal(count, 1);
  SpotifyMusic._test.disconnect();
  disk.set(TOKEN_KEY, liveToken("second"));
  const hits = await SpotifyMusic._test.searchPlaylists("second");
  assert.equal(count, 2);
  assert.equal(hits[0].uri, "spotify:track:next");
});

test("race resume preserves a manual Spotify pause until explicit Play", async () => {
  const audio = fakeAudio(), writes = [];
  const { SpotifyMusic, element } = load(async (url, opts) => {
    if (opts.method === "PUT") { writes.push(new URL(url).pathname); return new Response(null, { status: 204 }); }
    if (url.endsWith("/player")) return jsonResponse({ is_playing: true, item: { name: "Run" }, device: { id: "phone" } });
    return jsonResponse({ devices: [{ id: "phone", is_active: true }], items: [] });
  }, { disk: [[TOKEN_KEY, liveToken("live")]], dom: "player", globals: { GameAudio: audio.GameAudio } });
  await SpotifyMusic._test.connect();
  element("as-sp-pause").click();
  await settle();
  audio.backend.start();
  await settle();
  assert.deepEqual(writes, ["/v1/me/player/pause"]);
  SpotifyMusic.togglePlayback();
  await settle();
  assert.deepEqual(writes, ["/v1/me/player/pause", "/v1/me/player/play"]);
});

test("blocked session storage prevents an unusable Spotify sign-in redirect", async () => {
  const { SpotifyMusic } = load(async () => jsonResponse({}), {
    disk: [[TOKEN_KEY, ""]], globals: { crypto: webcrypto, btoa,
      sessionStorage: { getItem() { return null; }, setItem() { throw new Error("blocked"); }, removeItem() {} } },
  });
  await SpotifyMusic._test.connect();
  assert.equal(SpotifyMusic.status().message, "Spotify sign-in needs session storage. Allow site storage and press CONNECT again.");
});

test("Spotify search marks only the latest selection when remote replies arrive out of order", async () => {
  const replies = [];
  const { SpotifyMusic, element } = load(async url => {
    if (url.includes("/search?")) return jsonResponse({
      tracks: { items: [{ name: "Pole", uri: "spotify:track:pole" }] },
      playlists: { items: [{ name: "Grid", uri: "spotify:playlist:grid" }] },
    });
    if (url.endsWith("/devices")) return jsonResponse({ devices: [{ id: "phone", is_active: true }] });
    if (url.includes("/player/play")) return new Promise(resolve => replies.push(resolve));
    return new Response(null, { status: 204 });
  }, { disk: [[TOKEN_KEY, liveToken("live")]], dom: "player" });
  await SpotifyMusic._test.connect();
  await SpotifyMusic._test.searchPlaylists("grid");
  const song = () => resultPlayButtons(element)[0], playlist = () => resultPlayButtons(element)[1];
  song().onclick();
  await settle();
  assert.equal(song().dataset.playState, "pending");
  assert.equal(song().getAttribute("aria-busy"), "true");
  playlist().onclick();
  await settle();
  assert.equal(replies.length, 2);
  assert.equal(playlist().dataset.playState, "pending");
  replies[1](new Response(null, { status: 204 }));
  await settle();
  replies[0](jsonResponse({ error: { message: "Forbidden" } }, 403));
  await settle();
  assert.equal(song().dataset.playState, "");
  assert.equal(playlist().dataset.playState, "confirmed");
  assert.equal(playlist().getAttribute("aria-current"), "true");
  assert.equal(element("sp-playlist2").dataset.playState, "confirmed");
  element("sp-search").nextElementSibling.children[2].onclick();
  assert.equal(resultPlayButtons(element)[0].dataset.playState, "confirmed");
  resultPlayButtons(element)[0].onclick();
  await settle();
  replies[2](new Response(null, { status: 429, headers: { "Retry-After": "10" } }));
  await settle();
  const failed = resultPlayButtons(element)[0];
  assert.equal(failed.dataset.playState, "error");
  assert.notEqual(failed.getAttribute("aria-current"), "true");
  assert.notEqual(failed.getAttribute("aria-busy"), "true");
});

test("Spotify browse pages without playing, skips unavailable songs and ignores late pages after switching to Liked Songs", async () => {
  const pages = [], writes = [];
  let reply;
  const { SpotifyMusic, disk, element } = load(async (url, opts) => {
    if (url.includes("/search?")) return jsonResponse({
      playlists: { items: [{ name: "Grid", uri: "spotify:playlist:grid" }] },
    });
    if (url.includes("/playlists/grid/items?")) {
      const params = new URL(url).searchParams;
      pages.push([params.get("limit"), params.get("offset")]);
      if (params.get("offset") === "20") return new Promise(resolve => { reply = resolve; });
      return jsonResponse({ total: 21, next: "https://api.spotify.com/v1/playlists/grid/items?offset=20",
        items: [{ item: { name: "A", uri: "spotify:track:a" } },
          { track: { name: "B", uri: "spotify:track:b" } },
          { track: { name: "Blocked", uri: "spotify:track:c", is_playable: false } },
          ...Array(17).fill(null)] });
    }
    if (url.includes("/me/tracks?")) return jsonResponse({ total: 1, next: null,
      items: [{ track: { name: "Liked", uri: "spotify:track:liked" } }] });
    if (url.endsWith("/devices")) return jsonResponse({ devices: [{ id: "phone", is_active: true }] });
    if (url.includes("/player/play")) writes.push(JSON.parse(opts.body));
    return new Response(null, { status: 204 });
  }, { disk: [[TOKEN_KEY, liveToken("live")], ["apex26.spotify.context", "spotify:playlist:old"]], dom: "player" });
  await SpotifyMusic._test.connect();
  await SpotifyMusic._test.searchPlaylists("grid");
  element("sp-results").children[0].children[1].onclick();
  await settle();
  const tracks = element("sp-tracks");
  assert.equal(tracks.childElementCount, 2);
  assert.equal(element("sp-tracks-next").disabled, false);
  element("sp-tracks-next").click();
  await settle();
  assert.deepEqual(pages, [["20", "0"], ["20", "20"]]);
  element("sp-liked").click();
  await settle();
  reply(jsonResponse({ total: 21, next: null, items: [{ item: { name: "Late", uri: "spotify:track:late" } }] }));
  await settle();
  assert.equal(tracks.childElementCount, 1);
  assert.deepEqual(writes, []);
  tracks.children[0].children[0].onclick();
  await settle();
  assert.deepEqual(writes, [{ uris: ["spotify:track:liked"] }]);
  assert.equal(disk.get("apex26.spotify.context"), "spotify:playlist:old");
});

test("Spotify hides remote volume for unsupported phones even when a numeric level exists", async () => {
  const { SpotifyMusic, element } = load(async url => url.endsWith("/devices")
    ? jsonResponse({ devices: [{ id: "phone", name: "Phone", is_active: true, volume_percent: 32, supports_volume: false }] })
    : new Response(null, { status: 204 }), { disk: [[TOKEN_KEY, liveToken("live")]], dom: "player" });
  await SpotifyMusic._test.connect();
  assert.equal(element("sp-vol-row").hidden, true);
  assert.equal(element("sp-vol").disabled, true);
  assert.equal(element("sp-vol-note").textContent, "Spotify reports remote volume is off for Phone. Use the device controls.");
});

test("a 403 hides the volume row for that Spotify device only and the next poll cannot reinstate it", async () => {
  const intervals = [], writes = [];
  const phone = { id: "phone", name: "Phone", is_active: true, volume_percent: 25, supports_volume: true };
  const speaker = { id: "speaker", name: "Speaker", volume_percent: 30, supports_volume: true };
  const { SpotifyMusic, element, flush } = load(async (url, opts) => {
    if (url.endsWith("/devices")) return jsonResponse({ devices: [phone, speaker] });
    if (url.endsWith("/player") && opts.method !== "PUT") return jsonResponse({ device: phone });
    if (url.includes("/volume")) {
      writes.push(new URL(url).searchParams.get("device_id"));
      return new Response(null, { status: 403 });
    }
    return new Response(null, { status: 204 });
  }, { disk: [[TOKEN_KEY, liveToken("live")]], dom: "player", intervals });
  await SpotifyMusic._test.connect();
  assert.equal(element("sp-vol-row").hidden, false);
  SpotifyMusic._test.setDeviceVolume(50);
  flush();
  await settle();
  await intervals[0]();
  assert.equal(element("sp-vol-row").hidden, true);
  assert.equal(element("sp-vol").disabled, true);
  SpotifyMusic._test.setDeviceVolume(65);
  flush();
  await settle();
  assert.deepEqual(writes, ["phone"]);
  await element("sp-device2").change({ target: { value: "speaker" } });
  assert.equal(element("sp-vol-row").hidden, false);
  assert.equal(element("sp-vol").disabled, false);
});

test("Spotify volume stays adjustable for unknown support and stops when the phone explicitly reports false", async () => {
  let phone = { id: "phone", name: "iPhone", is_active: true, volume_percent: 100 };
  const { SpotifyMusic, element } = load(async url => {
    if (url.endsWith("/devices")) return jsonResponse({ devices: [phone] });
    if (url.endsWith("/player")) return jsonResponse({ device: phone });
    return jsonResponse({ items: [] });
  }, { disk: [[TOKEN_KEY, liveToken("live")]], dom: "player" });
  await SpotifyMusic._test.connect();
  assert.equal(element("sp-vol").disabled, false);
  phone = { ...phone, supports_volume: false };
  await element("sp-refresh2").click();
  await settle();
  assert.equal(element("sp-vol-row").hidden, true);
  phone = { ...phone, supports_volume: true };
  await element("sp-refresh2").click();
  await settle();
  assert.equal(element("sp-vol-row").hidden, false);
});

test("rapid Remote resume waits for the actual pause response and never starts the saved playlist", async () => {
  const writes = [], intervals = [];
  let finishPause;
  const { SpotifyMusic, element } = load(async (url, opts) => {
    if (opts.method === "PUT") {
      writes.push([new URL(url).pathname, opts.body]);
      if (url.includes("/pause")) return new Promise(resolve => { finishPause = resolve; });
      return new Response(null,{status:204});
    }
    if (url.endsWith("/player")) return jsonResponse({is_playing:true,item:{name:"Night"},device:{id:"phone"}});
    return jsonResponse({devices:[{id:"phone",is_active:true}],items:[]});
  }, {disk:[[TOKEN_KEY,liveToken("live")],["apex26.spotify.context","spotify:playlist:saved"]],dom:"player",intervals});
  await SpotifyMusic._test.connect();
  await settle();
  element("sp-toggle").click();
  await settle();
  await intervals[0]();
  assert.equal(element("sp-toggle")["aria-label"], "Play");
  element("sp-toggle").click();
  await settle();
  assert.deepEqual(writes.map(w => w[0]), ["/v1/me/player/pause"]);
  finishPause(new Response(null,{status:204}));
  await settle();
  assert.deepEqual(writes.at(-1), ["/v1/me/player/play", "{}"]);
  assert.equal(SpotifyMusic.status().paused, false);
});

test("an old playing report after a successful manual pause cannot swallow the next Play tap", async () => {
  const intervals = [], writes = [];
  const { SpotifyMusic, element } = load(async (url, opts) => {
    if (opts.method === "PUT") { writes.push(new URL(url).pathname); return new Response(null,{status:204}); }
    if (url.endsWith("/player")) return jsonResponse({is_playing:true,item:{name:"Lap"},device:{id:"phone"}});
    return jsonResponse({devices:[{id:"phone",is_active:true}],items:[]});
  }, {disk:[[TOKEN_KEY,liveToken("live")]],dom:"player",intervals});
  await SpotifyMusic._test.connect();
  await settle();
  element("as-sp-pause").click();
  await settle();
  await intervals[0]();
  element("as-sp-play").click();
  await settle();
  assert.deepEqual(writes, ["/v1/me/player/pause","/v1/me/player/play"]);
});

test("Remote resumes a paused queue when Spotify briefly returns 204 and ignores the stale paused reply", async () => {
  const intervals = [], bodies = [];
  let report = {is_playing:true,item:{name:"Lap"},device:{id:"phone"}};
  const { SpotifyMusic, element } = load(async (url, opts) => {
    if (opts.method === "PUT") {
      if (url.includes("/play?")) bodies.push(JSON.parse(opts.body));
      return new Response(null,{status:204});
    }
    if (url.endsWith("/player")) return report ? jsonResponse(report) : new Response(null,{status:204});
    return jsonResponse({devices:[{id:"phone",is_active:true}],items:[]});
  }, {disk:[[TOKEN_KEY,liveToken("live")],["apex26.spotify.context","spotify:playlist:saved"]],dom:"player",intervals});
  await SpotifyMusic._test.connect();
  element("sp-toggle").click();
  await settle();
  report = null;
  await intervals[0]();
  element("sp-toggle").click();
  await settle();
  assert.deepEqual(bodies, [{}]);
  report = {is_playing:false,item:{name:"Lap"},device:{id:"phone"}};
  await intervals[0]();
  assert.equal(SpotifyMusic.status().paused, false);
});

test("Remote respects per-track actions, repeat options and cleared restrictions on transfer", async () => {
  const rows = {}, disabled = {}, options = {}, writes = [], intervals = [];
  const SettingRow = {
    wire(id, row) { rows[id] = row; }, paint() {},
    disable(row, off) { disabled[row === element?.("sp-repeat") ? "repeat" : "shuffle"] = off; },
    optionDisabled(row, value, off) { options[value] = off; },
  };
  let element;
  const flags = { skipping_prev: true, skipping_next: true, pausing: true,
    toggling_shuffle: true, toggling_repeat_track: true };
  const fixture = load(async (url, opts) => {
    if (opts.method) { writes.push(new URL(url).pathname); return new Response(null, { status: 204 }); }
    if (url.endsWith("/devices")) return jsonResponse({ devices: [{ id: "a", is_active: true }, { id: "b", name: "Phone" }] });
    if (url.endsWith("/player")) return jsonResponse({ device: { id: "a" }, is_playing: !flags.resuming,
      item: { name: "Live" }, actions: { disallows: flags } });
    return jsonResponse({ items: [] });
  }, { disk: [[TOKEN_KEY, liveToken("live")]], dom: "player", intervals, globals: { SettingRow } });
  element = fixture.element;
  await fixture.SpotifyMusic._test.connect();
  await settle();
  const controls = ["sp-prev", "sp-fwd", "sp-toggle", "as-sp-next", "as-sp-pause"];
  for (const id of controls) { assert.equal(element(id).disabled, true, id); element(id).click(); }
  assert.deepEqual(disabled, { shuffle: true, repeat: false });
  assert.deepEqual(options, { off: false, context: false, track: true });
  rows["sp-repeat"].write("track");
  rows["sp-shuffle"].write("on");
  flags.resuming = true;
  flags.toggling_repeat_context = true;
  await intervals[0]();
  assert.equal(disabled.repeat, true);
  assert.equal(element("as-sp-play").disabled, true);
  element("as-sp-play").click();
  await settle();
  assert.deepEqual(writes, []);
  await element("sp-device2").change({ target: { value: "b" } });
  for (const id of [...controls, "as-sp-play"]) assert.equal(element(id).disabled, false, id);
  assert.deepEqual(disabled, { shuffle: false, repeat: false });
  assert.deepEqual(writes, ["/v1/me/player"]);
});

test("Remote clears stale Resume restrictions and command status when a pause settles", async () => {
  const intervals = [];
  let playing = true;
  const { SpotifyMusic, element } = load(async (url, opts) => {
    if (opts.method) { playing = false; return new Response(null, { status: 204 }); }
    if (url.endsWith("/devices")) return jsonResponse({ devices: [{ id: "a", is_active: true }] });
    if (url.endsWith("/player")) return jsonResponse({ device: { id: "a" }, item: { name: "Song" },
      is_playing: playing, actions: playing ? { disallows: { resuming: true } } : {} });
    return jsonResponse({ items: [] });
  }, { disk: [[TOKEN_KEY, liveToken("live")]], dom: "player", intervals });
  await SpotifyMusic._test.connect();
  await settle();
  assert.equal(element("as-sp-play").disabled, true);
  element("sp-toggle").click();
  await settle();
  assert.equal(element("sp-toggle").disabled, false);
  await intervals[0]();
  assert.equal(SpotifyMusic.status().message, "Paused.");
});


test("Spotify keeps the real playlist position, the Liked Songs page tail and optional search sequence", async () => {
  const writes = [];
  const track = id => ({ name: id, uri: "spotify:track:" + id });
  const { SpotifyMusic, element, disk } = load(async (url, opts) => {
    if (url.includes("/playlists/grid/items?")) return jsonResponse({
      items: [{ item: track("a") }, null, { item: { ...track("x"), is_playable: false } }, { item: track("a") }],
    });
    if (url.includes("/me/tracks?")) return jsonResponse({
      items: [{ track: track("a") }, { track: track("b") }, null, { track: track("c") }],
    });
    if (url.includes("/search?")) return jsonResponse({
      tracks: { items: [track("a"), track("b"), { ...track("x"), is_local: true }, track("c")] },
      playlists: { items: [{ name: "Grid", uri: "spotify:playlist:grid" }] },
    });
    if (url.endsWith("/devices")) return jsonResponse({ devices: [{ id: "phone", is_active: true }] });
    if (url.includes("/player/play")) writes.push([new URL(url).searchParams.get("device_id"), JSON.parse(opts.body)]);
    return new Response(null, { status: 204 });
  }, { disk: [[TOKEN_KEY, liveToken("live")], ["apex26.spotify.context", "spotify:playlist:old"]], dom: "player" });
  await SpotifyMusic._test.connect();
  await SpotifyMusic._test.browsePlaylist("spotify:playlist:grid", "Grid", 20);
  element("sp-tracks").children[1].children[0].onclick();
  await settle();
  await SpotifyMusic._test.browsePlaylist("liked", "Liked Songs", 20);
  element("sp-tracks").children[1].children[0].onclick();
  await settle();
  await SpotifyMusic._test.searchPlaylists("grid");
  const row = element("sp-results").children[1];
  row.children[0].onclick();
  await settle();
  row.children[1].onclick();
  await settle();
  assert.deepEqual(writes, [
    ["phone", { context_uri: "spotify:playlist:grid", offset: { position: 23 } }],
    ["phone", { uris: ["spotify:track:b", "spotify:track:c"] }],
    ["phone", { uris: ["spotify:track:b"] }],
    ["phone", { uris: ["spotify:track:b", "spotify:track:c"] }],
  ]);
  assert.equal(disk.get("apex26.spotify.context"), "spotify:playlist:old");
});


test("Spotify library pages retry the same offset, preserve selection and deduplicate by URI", async () => {
  const requests = [], a = { name: "One", uri: "spotify:playlist:a" };
  const { SpotifyMusic, element } = load(async url => {
    if (!url.includes("/me/playlists?")) return jsonResponse({ devices: [] });
    const params = new URL(url).searchParams;
    requests.push([params.get("limit"), params.get("offset")]);
    if (requests.length === 1) return jsonResponse({ items: [a, null, a], next: "https://api.spotify.com/v1/me/playlists?offset=50" });
    if (requests.length === 2) return new Response(null, { status: 503 });
    return jsonResponse({ items: [a, { name: "Two", uri: "spotify:playlist:b" }], next: null });
  }, { disk: [[TOKEN_KEY, liveToken("live")], ["apex26.spotify.context", a.uri]], dom: "player" });
  await SpotifyMusic._test.connect();
  const picker = element("sp-playlist2"), more = element("sp-playlists-more");
  assert.equal(more.hidden, false);
  const loading = more.click();
  assert.equal(more.disabled, true);
  await more.click();
  await loading;
  assert.equal(more.textContent, "RETRY");
  assert.equal(picker.value, a.uri);
  assert.equal(picker.children.at(-1).textContent, "One");
  await more.click();
  assert.deepEqual(requests, [["50", null], ["50", "50"], ["50", "50"]]);
  assert.deepEqual(picker.children.slice(2).map(option => option.textContent), ["One", "Two"]);
  assert.equal(picker.value, a.uri);
  assert.equal(more.hidden, true);
  SpotifyMusic._test.disconnect();
  assert.equal(picker.children.some(option => option.textContent === "Two"), false);
});

test("Spotify search pages combine types, retain prior results on failure and ignore pages after input", async () => {
  const requests = [], song = { name: "One", uri: "spotify:track:a" };
  let finish;
  const { SpotifyMusic, element } = load(async url => {
    if (!url.includes("/search?")) return jsonResponse({ devices: [], items: [] });
    const params = new URL(url).searchParams;
    requests.push([params.get("q"), params.get("offset")]);
    if (requests.length === 1) return jsonResponse({ tracks: { items: [song, song], next: null },
      playlists: { items: [], total: 25 } });
    if (requests.length === 2) return jsonResponse({});
    if (requests.length === 3) return jsonResponse({ tracks: { items: [song] },
      playlists: { items: [{ name: "Mix", uri: "spotify:playlist:b" }], total: 25 } });
    return new Promise(resolve => { finish = resolve; });
  }, { disk: [[TOKEN_KEY, liveToken("live")]], dom: "player" });
  await SpotifyMusic._test.connect();
  await SpotifyMusic._test.searchPlaylists("a & b");
  const more = element("sp-search-more"), box = element("sp-results");
  assert.equal(more.hidden, false);
  await more.click();
  assert.equal(more.textContent, "RETRY");
  assert.equal(box.childElementCount, 1);
  await more.click();
  assert.equal(box.childElementCount, 2);
  const late = more.click();
  await settle();
  element("sp-search").input({ target: { value: "" } });
  finish(jsonResponse({ tracks: { items: [song] } }));
  await late;
  assert.equal(box.childElementCount, 0);
  assert.equal(more.hidden, true);
  assert.deepEqual(requests, [["a & b", null], ["a & b", "10"], ["a & b", "10"], ["a & b", "20"]]);
});


test("Remote queue loads on demand and adds a searched song once to the selected device", async () => {
  const calls = [];
  let finish;
  const pending = new Promise(resolve => { finish = resolve; });
  const { SpotifyMusic, element } = load(async (url, opts) => {
    if (url.endsWith("/devices")) return jsonResponse({ devices: [{ id: "phone+1", is_active: true }] });
    if (url.includes("/search?")) return jsonResponse({ tracks: { items: [{ uri: "spotify:track:race", name: "Race" }] } });
    if (url.includes("/player/queue")) {
      const u = new URL(url);
      calls.push([opts.method || "GET", u.searchParams.get("uri"), u.searchParams.get("device_id")]);
      if (opts.method === "POST") return pending;
      return jsonResponse({ queue: [null, { name: "First", artists: [{ name: "Artist" }] },
        { name: "Second", show: { name: "Show" } }] });
    }
    return new Response(null, { status: 204 });
  }, { disk: [[TOKEN_KEY, liveToken("live")]], dom: "player" });
  await SpotifyMusic._test.connect();
  await SpotifyMusic._test.searchPlaylists("race");
  assert.deepEqual(calls, []);
  const add = element("sp-results").children[0].children.at(-1);
  const adding = add.onclick();
  await add.onclick();
  assert.equal(add.disabled, true);
  finish(new Response(null, { status: 204 }));
  await adding;
  assert.equal(add.disabled, false);
  assert.equal(SpotifyMusic.status().message, "Added “Race” to the Spotify queue.");
  await element("sp-queue-refresh").click();
  assert.deepEqual(calls, [["POST", "spotify:track:race", "phone+1"], ["GET", null, null]]);
  assert.deepEqual(element("sp-queue-items").children.map(row => row.textContent), ["First · Artist", "Second · Show"]);
  SpotifyMusic._test.disconnect();
  assert.equal(element("sp-queue-items").childElementCount, 0);
  assert.equal(element("sp-queue-status").textContent, "");
});

test("Remote queue ignores late snapshots, observes rate limits and clears on sign-out", async () => {
  const replies = [];
  const { SpotifyMusic, element } = load(async url => {
    if (url.endsWith("/devices")) return jsonResponse({ devices: [{ id: "phone", is_active: true }] });
    if (url.endsWith("/player/queue")) return new Promise(resolve => replies.push(resolve));
    return new Response(null, { status: 204 });
  }, { disk: [[TOKEN_KEY, liveToken("live")]], dom: "player" });
  await SpotifyMusic._test.connect();
  const refresh = () => element("sp-queue-refresh").click();
  const a = refresh(), b = refresh();
  await settle();
  replies[1](new Response(null, { status: 429, headers: { "Retry-After": "42" } }));
  await b;
  replies[0](jsonResponse({ queue: [{ name: "Stale" }] }));
  await a;
  await refresh();
  assert.equal(replies.length, 2);
  assert.equal(element("sp-queue-items").childElementCount, 0);
  assert.equal(element("sp-queue-status").textContent, "Spotify is busy. Try again in 42 seconds.");
  SpotifyMusic._test.disconnect();
  assert.equal(element("sp-queue-status").textContent, "");
});

test("Spotify seek commits a single position on release and cancels a drag across songs", async () => {
  const writes = [], intervals = [];
  let uri = "spotify:track:first";
  const { SpotifyMusic, element } = load(async (url, opts) => {
    if (opts.method === "PUT") { writes.push(new URL(url)); return new Response(null, { status: 204 }); }
    if (url.endsWith("/player")) return jsonResponse({ device: {id:"phone"}, is_playing:true,
      item:{name:"Fast",uri,duration_ms:60000} });
    return jsonResponse({devices:[{id:"phone",is_active:true}],items:[]});
  }, {dom:"player",intervals,disk:[[TOKEN_KEY,liveToken("live")]]});
  await SpotifyMusic._test.connect();
  await settle();
  const target = element("sp-seek");
  assert.equal(target.disabled, false);
  target.value = "13000"; target.input({target});
  target.value = "16000"; target.input({target});
  assert.equal(writes.length, 0);
  await target.change({target});
  assert.equal(writes[0].pathname, "/v1/me/player/seek");
  assert.equal(writes[0].searchParams.get("position_ms"), "16000");
  assert.equal(writes[0].searchParams.get("device_id"), "phone");
  target.value = "30000"; target.input({target});
  uri = "spotify:track:later";
  await intervals[0]();
  await target.change({target});
  assert.equal(writes.length, 1);
});

test("Spotify actual input invalidates pending searches synchronously, including clear", async () => {
  const pending = [];
  const { element, flush, SpotifyMusic } = load(async url => url.includes("/search?")
    ? new Promise(resolve => pending.push(resolve)) : jsonResponse({ devices: [], items: [] }),
    { dom: "player", disk: [[TOKEN_KEY,liveToken("live")]] });
  await SpotifyMusic._test.connect();
  const target = element("sp-search"), box = element("sp-results");
  for (const [i, term] of ["new", ""].entries()) {
    target.value = "old"; target.input({target}); flush(); await settle();
    target.value = term; target.input({target});
    pending[i](jsonResponse({ playlists: {items:[{name:"Late",uri:"spotify:playlist:late"}]} }));
    await settle();
    assert.equal(box.childElementCount, term ? 1 : 0);
    if (term) assert.equal(box.children[0].textContent, "Searching…");
  }
});

test("Spotify tabs retain search, filter loaded playlists, and clear recent songs on disconnect", async () => {
  const intervals = [];
  let privateSession = false;
  const { SpotifyMusic, element } = load(async url => {
    if (url.endsWith("/player")) return jsonResponse({
      device: {id:"phone",is_private_session:privateSession},is_playing:true,
      item: {uri:privateSession ? "spotify:track:secret" : "spotify:track:lap",name:privateSession ? "Secret" : "Lap"}
    });
    if (url.includes("/me/playlists")) return jsonResponse({items:Array.from({length:7}, (_,i) =>
      ({uri:"spotify:playlist:"+i,name:"List "+i}))});
    return jsonResponse({devices:[{id:"phone",is_active:true}]});
  }, {dom:"player", intervals, disk:[[TOKEN_KEY,liveToken("live")]]});
  await SpotifyMusic._test.connect();
  const filter = element("sp-filter");
  assert.equal(filter.hidden, false);
  filter.value = "LIST 5";
  filter.input();
  assert.deepEqual(element("sp-playlist2").children.map(option => option.value), ["","liked","spotify:playlist:5"]);
  element("sp-tab-search").click();
  element("sp-search").value = "night";
  assert.equal(element("sp-page-library").hidden, true);
  assert.equal(element("sp-tab-search").getAttribute("aria-selected"), "true");
  element("sp-tab-library").click();
  assert.equal(element("sp-search").value, "night");
  privateSession = true;
  await intervals[0]();
  assert.deepEqual(element("sp-recent").children.map(row => row.dataset.playUri), ["spotify:track:lap"]);
  SpotifyMusic._test.disconnect();
  assert.equal(element("sp-recent").childElementCount, 0);
  assert.equal(filter.value, "");
});

test("Browser seek uses the SDK and respects a track restriction without changing pause state", async () => {
  const { sdk, report, element, SpotifyMusic } = await browserTransportFixture();
  const positions = [];
  sdk.seek = ms => { positions.push(ms); return Promise.resolve(); };
  const target = element("sp-seek");
  report(true, {seeking:true});
  assert.equal(target.disabled, true);
  report(true);
  assert.equal(target.disabled, false);
  target.value = "25000";
  target.input({target});
  target.change({target});
  await settle();
  assert.deepEqual(positions, [25000]);
  assert.equal(SpotifyMusic.status().paused, true);
});

test("Spotify browser autoplay failure shows a gesture retry and clears on confirmed playback", async () => {
  const handlers = {}, actions = [];
  const { SpotifyMusic, window, element } = load(() => Promise.resolve(jsonResponse({ devices: [], items: [] })), {
    disk: [[TOKEN_KEY, liveToken("live")], [MODE_KEY, "browser"]], dom: "player",
  });
  window.Spotify = { Player: class {
    addListener(evt, fn) { handlers[evt] = fn; }
    connect() { return Promise.resolve(true); }
    activateElement() { actions.push("activate"); }
    resume() { actions.push("resume"); }
    disconnect() {}
  } };
  await SpotifyMusic._test.connect();
  await settle();
  handlers.ready({ device_id: "test" });
  const playing = { track_window: { current_track: { name: "Song" } }, paused: false };
  handlers.player_state_changed(playing);
  handlers.autoplay_failed();
  const hint = "Your browser blocked autoplay. Tap PLAY here to start Spotify.";
  assert.equal(SpotifyMusic.status().message, hint);
  element("sp-toggle").click();
  // The tap unlocks the browser player; the resume itself goes through the Web
  // API play call ("IN BROWSER … a Play tap unlocks blocked autoplay").
  assert.equal(actions[0], "activate");
  handlers.player_state_changed(playing);
  assert.equal(SpotifyMusic.status().message, "Playing.");
  SpotifyMusic._test.disconnect();
  handlers.autoplay_failed();
  assert.notEqual(SpotifyMusic.status().message, hint);
});

// #12600 S1: a superseded boot's finally must not clear its replacement's
// in-flight handle while the SDK script is still loading.
test("#12600 S1: connect, sign-out, connect, connect during one SDK load builds one Spotify.Player", async () => {
  let players = 0;
  const { SpotifyMusic, window, disk } = load(() => Promise.resolve(jsonResponse({ devices: [], items: [] })), {
    disk: [[TOKEN_KEY, liveToken("live")], [MODE_KEY, "browser"]],
  });
  const first = SpotifyMusic._test.connect();
  await settle();
  SpotifyMusic._test.disconnect();      // A stays parked on the same SDK load
  disk.set(TOKEN_KEY, liveToken("again"));
  const second = SpotifyMusic._test.connect();
  await settle();
  const third = SpotifyMusic._test.connect();
  await settle();
  window.Spotify = {
    Player: class {
      constructor() { players++; this._handlers = {}; }
      addListener(evt, fn) { this._handlers[evt] = fn; }
      connect() { return Promise.resolve(true); }
      disconnect() {}
    },
  };
  window.onSpotifyWebPlaybackSDKReady();
  await Promise.all([first, second, third]);
  await settle();
  assert.equal(players, 1, "the third call must share the second boot, not start a duplicate player");
});

// #12600 S2: check()'s /me takes the same forced refresh + one retry on a 401 as apiWith.
test("#12600 S2: a 401 on /me forces one refresh and the retried check() reads the account", async () => {
  const seen = [];
  const { SpotifyMusic } = load((url, opts) => {
    const u = String(url);
    seen.push([u.includes("/api/token") ? "token" : u.split("/v1")[1], bearer(opts)]);
    if (u.includes("/api/token")) return Promise.resolve(jsonResponse({ access_token: "fresh", refresh_token: "r-2", expires_in: 3600 }));
    if (bearer(opts) === "Bearer revoked") return Promise.resolve(jsonResponse({ error: { status: 401 } }, 401));
    return Promise.resolve(jsonResponse({ display_name: "Player", product: "premium" }));
  }, { disk: [[TOKEN_KEY, liveToken("revoked")]] });
  const result = await SpotifyMusic._test.check();
  assert.deepEqual(seen, [["/me", "Bearer revoked"], ["token", undefined], ["/me", "Bearer fresh"]]);
  assert.equal(seen.filter(([k]) => k === "token").length, 1, "exactly one refresh POST");
  assert.equal(result.ok, true, result.reason);
});

test("#12600 S2: a second 401 on /me after the refresh still reads token-rejected", async () => {
  let me = 0;
  const { SpotifyMusic } = load((url) => {
    if (String(url).includes("/api/token")) return Promise.resolve(jsonResponse({ access_token: "also-bad", refresh_token: "r-3", expires_in: 3600 }));
    me++;
    return Promise.resolve(jsonResponse({ error: { status: 401 } }, 401));
  }, { disk: [[TOKEN_KEY, liveToken("revoked")]] });
  const result = await SpotifyMusic._test.check();
  assert.equal(me, 2, "one request, one retry");
  assert.equal(result.reason, "token-rejected");
});

test("a pause refused after a newer skip still rolls back the toggle (#13103 m1)", async () => {
  let refuse;
  const pause = new Promise(resolve => { refuse = resolve; });
  const skips = [];
  const { SpotifyMusic, element } = load(async (url, opts) => {
    if (url.endsWith("/devices")) return jsonResponse({ devices: [{ id: "phone", is_active: true }] });
    if (url.endsWith("/player")) return jsonResponse({ is_playing: true, item: { name: "Lap" } });
    if (url.includes("/pause")) return pause;
    if (url.includes("/next")) { skips.push(opts.method); return new Response(null, { status: 204 }); }
    return new Response(null, { status: 204 });
  }, { disk: [[TOKEN_KEY, liveToken("live")]], dom: "player" });
  await SpotifyMusic._test.connect();
  await settle();
  assert.equal(element("sp-toggle")["aria-label"], "Pause");
  element("as-sp-pause").click();
  await settle();
  assert.equal(SpotifyMusic.status().paused, true, "the pause is shown optimistically");
  element("sp-fwd").click();
  await settle();
  assert.deepEqual(skips, ["POST"], "the newer POST /next went out while the pause was pending");
  refuse(new Response(null, { status: 403 }));
  await settle();
  assert.equal(SpotifyMusic.status().paused, false, "the refused pause's rollback ran");
  assert.equal(element("sp-toggle")["aria-label"], "Pause");
});

test("a volume change made during a 429 hold is sent once the hold ends (#13103 m2)", async () => {
  let skew = 0;
  class Clock extends Date { static now() { return Date.now() + skew; } }
  const writes = [];
  const { SpotifyMusic, flush } = load(async url => {
    if (url.includes("/volume")) {
      writes.push(url);
      return new Response(null, writes.length === 1 ? { status: 429, headers: { "Retry-After": "60" } } : { status: 204 });
    }
    if (url.endsWith("/devices")) return jsonResponse({ devices: [
      { id: "phone", is_active: true, supports_volume: true, volume_percent: 20 },
    ] });
    return new Response(null, { status: 204 });
  }, { disk: [[TOKEN_KEY, liveToken("live")]], globals: { Date: Clock } });
  await SpotifyMusic._test.connect();
  await settle();
  SpotifyMusic._test.setDeviceVolume(30);
  flush();
  await settle();
  assert.equal(writes.length, 1, "the first PUT goes out and its 429 starts a 60 s hold");
  writes.length = 0;
  SpotifyMusic._test.setDeviceVolume(40);
  flush();
  await settle();
  assert.deepEqual(writes, [], "nothing is sent inside the hold");
  skew = 61000;
  flush();
  await settle();
  assert.equal(writes.length, 1, "exactly one PUT after the hold, got " + writes.length);
  assert.equal(new URL(writes[0]).searchParams.get("volume_percent"), "40", "the PUT carries the value set during the hold");
});

test("emit skips the player rebuild while the panel is hidden and renders once on show (#13103 m3)", async () => {
  const intervals = [];
  let playing = true;
  const { SpotifyMusic, element, window } = load(async url => {
    if (url.endsWith("/devices")) return jsonResponse({ devices: [{ id: "phone", is_active: true }] });
    if (url.endsWith("/player")) {
      playing = !playing;
      return jsonResponse({ is_playing: playing, progress_ms: 0, item: { name: "Lap", duration_ms: 90000 } });
    }
    return jsonResponse({ items: [] });
  }, { disk: [[TOKEN_KEY, liveToken("live")]], dom: "player", intervals });
  const panel = element("spotifypanel");
  panel.hidden = true;
  await SpotifyMusic._test.connect();
  await settle();
  let builds = 0;
  const lookup = window.document.getElementById;
  // sp-play-list is read once per renderPlayer, right after fillSelect(playlistOpts()).
  window.document.getElementById = (id) => { if (id === "sp-play-list") builds++; return lookup(id); };
  const emits = [];
  SpotifyMusic.onChange(s => emits.push(s.paused));
  for (let i = 0; i < 3; i++) { await intervals[0](); await settle(); }
  assert.ok(emits.length >= 3, "three polls emitted, got " + emits.length);
  assert.equal(builds, 0, "a hidden panel rebuilt the playlist select " + builds + " times");
  assert.equal(element("as-sp-open").disabled, false, "the settings OPEN PLAYER door still enables while the player is hidden");
  SpotifyMusic.openPanel();
  assert.equal(panel.hidden, false);
  assert.equal(builds, 1, "showing the panel renders exactly once");
});

test("a shorter Retry-After never replaces a longer Spotify hold (#16311)", async (t) => {
  const busy = (seconds) => new Response(null, { status: 429, headers: { "Retry-After": String(seconds) } });
  const devices = () => jsonResponse({ devices: [{ id: "phone", is_active: true, name: "Phone", supports_volume: true }] });
  const playlists = () => jsonResponse({ items: [] });
  const needHold = (SpotifyMusic, label) => {
    assert.ok(SpotifyMusic._test.holdSeconds() >= 59,
      label + ": hold is " + SpotifyMusic._test.holdSeconds() + " s, expected at least 59");
  };
  const applyLongThenShort = async (SpotifyMusic, longFirst, shortSecond, label) => {
    await longFirst();
    await settle();
    assert.ok(SpotifyMusic._test.holdSeconds() >= 59, label + " (60 s)");
    await shortSecond();
    await settle();
    needHold(SpotifyMusic, label + " (after 5 s)");
  };

  await t.test("parallel device refresh and now-playing poll", async () => {
    const gates = [];
    const gate = () => new Promise(resolve => { gates.push(resolve); });
    let held = false;
    const { SpotifyMusic, element } = load(async (url, opts) => {
      if (!held) {
        if (url.includes("/playlists")) return playlists();
        if (url.endsWith("/devices")) return devices();
        if (url.endsWith("/player") && !opts.method) return new Response(null, { status: 204 });
        return new Response(null, { status: 204 });
      }
      if (url.endsWith("/devices")) return gate();
      if (url.endsWith("/player") && !opts.method) return gate();
      return new Response(null, { status: 204 });
    }, { disk: [[TOKEN_KEY, liveToken("live")]], dom: "player" });
    await SpotifyMusic._test.connect();
    await settle();
    held = true;
    element("sp-refresh2").click();
    await settle();
    assert.equal(gates.length, 2);
    gates[0](busy(60));
    gates[1](busy(5));
    await settle();
    needHold(SpotifyMusic, "parallel refresh");
  });

  await t.test("search fetchPage", async () => {
    let searches = 0;
    const { SpotifyMusic } = load(async url => {
      if (url.includes("/search?")) return Promise.resolve(++searches === 1 ? busy(60) : busy(5));
      if (url.includes("/playlists")) return playlists();
      return devices();
    }, { disk: [[TOKEN_KEY, liveToken("live")]] });
    await SpotifyMusic._test.connect();
    await applyLongThenShort(SpotifyMusic,
      () => SpotifyMusic._test.searchPlaylists("pace"),
      () => SpotifyMusic._test.searchPlaylists("quali"),
      "search");
  });

  await t.test("requestPlay", async () => {
    let plays = 0;
    const { SpotifyMusic } = load(async url => {
      if (url.includes("/player/play")) return Promise.resolve(++plays === 1 ? busy(60) : busy(5));
      return devices();
    }, { disk: [[TOKEN_KEY, liveToken("live")], ["apex26.spotify.context", "spotify:playlist:grid"]] });
    await SpotifyMusic._test.connect();
    await applyLongThenShort(SpotifyMusic,
      () => SpotifyMusic._test.play(),
      () => SpotifyMusic._test.play(),
      "requestPlay");
  });

  await t.test("liked-songs load", async () => {
    let likes = 0;
    const { SpotifyMusic } = load(async url => {
      if (url.includes("/me/tracks?")) return Promise.resolve(++likes === 1 ? busy(60) : busy(5));
      return devices();
    }, { disk: [[TOKEN_KEY, liveToken("live")], ["apex26.spotify.context", "liked"]],
      globals: { GameAudio: { setMusicBackend() {} } } });
    await SpotifyMusic._test.connect();
    await applyLongThenShort(SpotifyMusic,
      () => SpotifyMusic._test.play(),
      () => SpotifyMusic._test.play(),
      "liked songs");
  });

  await t.test("loadDevices", async () => {
    let calls = 0;
    const { SpotifyMusic } = load(async url => {
      if (url.endsWith("/devices")) return Promise.resolve(++calls === 1 ? busy(60) : busy(5));
      if (url.includes("/playlists")) return playlists();
      return new Response(null, { status: 204 });
    }, { disk: [[TOKEN_KEY, liveToken("live")]] });
    await SpotifyMusic._test.connect();
    await settle();
    await applyLongThenShort(SpotifyMusic,
      () => SpotifyMusic._test.devices(),
      () => SpotifyMusic._test.devices(),
      "loadDevices");
  });

  await t.test("movePlayback", async () => {
    let moves = 0;
    const { SpotifyMusic, element } = load(async (url, opts) => {
      if (url.endsWith("/devices")) return jsonResponse({ devices: [
        { id: "phone", name: "Phone", is_active: true },
        { id: "speaker", name: "Speaker", is_active: false },
      ] });
      if (opts.method === "PUT" && /\/player$/.test(new URL(url).pathname)) {
        return Promise.resolve(++moves === 1 ? busy(60) : busy(5));
      }
      return new Response(null, { status: 204 });
    }, { disk: [[TOKEN_KEY, liveToken("live")], ["apex26.spotify.device", "phone"]], dom: "player" });
    element("sp-device2");
    await SpotifyMusic._test.connect();
    await settle();
    const pick = element("sp-device2");
    await applyLongThenShort(SpotifyMusic,
      () => { pick.value = "speaker"; return pick.change({ target: pick }); },
      () => { pick.value = "phone"; return pick.change({ target: pick }); },
      "movePlayback");
  });

  await t.test("now-playing poll", async () => {
    let polls = 0;
    const intervals = [];
    const { SpotifyMusic } = load(async (url, opts) => {
      if (url.endsWith("/player") && !opts.method) {
        return Promise.resolve(++polls === 1 ? busy(60) : busy(5));
      }
      if (url.includes("/playlists")) return playlists();
      return devices();
    }, { disk: [[TOKEN_KEY, liveToken("live")]], intervals });
    await SpotifyMusic._test.connect();
    await settle();
    await applyLongThenShort(SpotifyMusic,
      () => intervals[0](),
      () => intervals[0](),
      "poll");
  });

  await t.test("remoteCommand", async () => {
    let repeats = 0;
    const rows = {};
    const SettingRow = { wire(id, row) { rows[id] = row; }, paint() {}, disable() {} };
    const { SpotifyMusic } = load(async (url, opts) => {
      if (url.endsWith("/devices")) return devices();
      if (url.includes("/repeat") && opts.method === "PUT") {
        return Promise.resolve(++repeats === 1 ? busy(60) : busy(5));
      }
      return new Response(null, { status: 204 });
    }, { disk: [[TOKEN_KEY, liveToken("live")], ["apex26.spotify.device", "phone"]], dom: "player", globals: { SettingRow } });
    await SpotifyMusic._test.connect();
    await applyLongThenShort(SpotifyMusic,
      () => rows["sp-repeat"].write("context"),
      () => rows["sp-repeat"].write("off"),
      "remoteCommand");
  });

  await t.test("volume PUT", async () => {
    let volCalls = 0;
    const { SpotifyMusic, flush } = load(async url => {
      if (url.includes("/volume")) return Promise.resolve(++volCalls === 1 ? busy(60) : busy(5));
      return devices();
    }, { disk: [[TOKEN_KEY, liveToken("live")], ["apex26.spotify.device", "phone"]] });
    await SpotifyMusic._test.connect();
    await settle();
    await applyLongThenShort(SpotifyMusic,
      () => { SpotifyMusic._test.setDeviceVolume(20); flush(); },
      () => { SpotifyMusic._test.setDeviceVolume(30); flush(); },
      "volume");
  });

  await t.test("playlist browse", async () => {
    let pages = 0;
    const { SpotifyMusic, element } = load(async url => {
      if (url.includes("/playlists/grid/items")) return Promise.resolve(++pages === 1 ? busy(60) : busy(5));
      if (url.includes("/playlists")) return playlists();
      return devices();
    }, { disk: [[TOKEN_KEY, liveToken("live")]], dom: "player" });
    element("sp-track-panel");
    element("sp-tracks");
    element("sp-tracks-name");
    element("sp-tracks-status");
    element("sp-tracks-prev");
    element("sp-tracks-next");
    element("sp-pane");
    await SpotifyMusic._test.connect();
    await applyLongThenShort(SpotifyMusic,
      () => SpotifyMusic._test.browsePlaylist("spotify:playlist:grid", "Grid"),
      () => SpotifyMusic._test.browsePlaylist("spotify:playlist:grid", "Grid", 20),
      "browse");
  });

  await t.test("queue read", async () => {
    let reads = 0;
    const { SpotifyMusic, element } = load(async url => {
      if (url.endsWith("/queue")) return Promise.resolve(++reads === 1 ? busy(60) : busy(5));
      return devices();
    }, { disk: [[TOKEN_KEY, liveToken("live")]], dom: "player" });
    element("sp-queue-items");
    element("sp-queue-status");
    element("sp-queue-refresh");
    await SpotifyMusic._test.connect();
    await applyLongThenShort(SpotifyMusic,
      () => element("sp-queue-refresh").click(),
      () => element("sp-queue-refresh").click(),
      "queue");
  });
});

test("Liked Songs says the library is empty only when Spotify answered with an empty one (#15720)", async () => {
  const cases = [
    ["offline", () => { throw new Error("offline"); }, "Couldn’t load Liked Songs. Try again."],
    ["403", () => new Response(null, { status: 403 }), "Reconnect Spotify to grant access to Liked Songs."],
    ["429", () => new Response(null, { status: 429, headers: { "Retry-After": "45" } }), "Spotify is busy. Try again in 45 seconds."],
    ["500", () => new Response(null, { status: 500 }), "Couldn’t load Liked Songs. Try again."],
    ["unreadable 200", () => new Response("<html>", { status: 200 }), "Couldn’t load Liked Songs. Try again."],
    ["empty 200", () => jsonResponse({ items: [] }), "No liked songs found to play."],
  ];
  const own = " The game's own music is playing instead — fix that and press PLAY to retry.";
  for (const [name, reply, want] of cases) {
    const backends = [];
    let likes = 0, plays = 0;
    const { SpotifyMusic } = load(async url => {
      if (url.endsWith("/devices")) return jsonResponse({ devices: [{ id: "phone", is_active: true }] });
      if (url.includes("/me/tracks?")) { likes++; return reply(); }
      if (url.includes("/player/play")) plays++;
      return new Response(null, { status: 204 });
    }, { disk: [[TOKEN_KEY, liveToken("live")], ["apex26.spotify.context", "liked"]],
      globals: { GameAudio: { setMusicBackend(b) { backends.push(b); } } } });
    await SpotifyMusic._test.connect();
    await SpotifyMusic._test.play();
    const first = SpotifyMusic.status().message;
    const released = backends.at(-1);
    await SpotifyMusic._test.play();
    const held = name === "429";   // only a 429 holds the next PLAY; the rest ask again
    assert.deepEqual({ first, released, again: SpotifyMusic.status().message, likes, plays },
      { first: want + own, released: null, again: held ? want : want + own, likes: held ? 1 : 2, plays: 0 }, name);
  }
});

test("#16339: the player tabs wrap on Left/Right, jump on Home/End, move focus only and keep the key to themselves", () => {
  const { element } = load(() => Promise.resolve(jsonResponse({})), { dom: "player" });
  const tabs = ["library", "search", "queue"], n = tabs.length;
  const focused = [];
  for (const k of tabs) element("sp-tab-" + k).focus = () => focused.push(k);
  for (let i = 0; i < n; i++) {
    for (const [key, to] of [["ArrowRight", (i + 1) % n], ["ArrowLeft", (i - 1 + n) % n], ["Home", 0], ["End", n - 1], ["ArrowDown", null], ["Enter", null]]) {
      const seen = []; focused.length = 0;
      element("sp-tab-" + tabs[i]).keydown({ key, preventDefault: () => seen.push("prevent"), stopPropagation: () => seen.push("stop") });
      assert.deepEqual(focused, to === null ? [] : [tabs[to]], `${key} on ${tabs[i]}`);
      assert.deepEqual(seen, to === null ? [] : ["prevent", "stop"], `${key} on ${tabs[i]}`);
    }
  }
  // Alt/Ctrl/Meta+Arrow stays the browser's (Alt+Left is Back).
  focused.length = 0;
  element("sp-tab-library").keydown({ key: "ArrowLeft", altKey: true, preventDefault: () => assert.fail("swallowed Alt+Left"), stopPropagation() {} });
  assert.deepEqual(focused, []);
});
