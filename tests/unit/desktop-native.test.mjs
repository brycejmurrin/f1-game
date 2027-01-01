/* desktop-native.test.mjs — native-detect flag gates SW registration and Spotify.
 *
 * Run: node --test tests/unit/desktop-native.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { seedStore } from "../helpers/seed-store.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { i18nStub } from "../helpers/i18n-stub.mjs";

const require = createRequire(import.meta.url);
const HTML = readFileSync(join(ROOT, "index.html"), "utf8");
const SPOTIFY = readFileSync(join(ROOT, "js/audio/spotify.js"), "utf8");
const SPOTIFY_AUTH = readFileSync(join(ROOT, "js/audio/spotify-auth.js"), "utf8");
const PRELOAD = readFileSync(join(ROOT, "desktop/preload.js"), "utf8");
const MAIN = readFileSync(join(ROOT, "desktop/main.js"), "utf8");

test("index.html skips service-worker registration when __APEX_NATIVE__.desktop", () => {
  assert.match(HTML, /__APEX_NATIVE__/);
  assert.match(HTML, /nativeDesktop/);
  assert.match(HTML, /nativeCap/);
  assert.match(HTML, /serviceWorker" in navigator && !nativeDesktop && \(!nativeCap \|\| capRemotePages\)/);
  // Playwright serviceWorkers:"block" resolves register() with undefined.
  assert.match(HTML, /if \(!r\) \{ swl\("warn", "register returned no registration"\); return; \}/);
});

test("menu-baseline waits for the controlling worker, never blocks registration", () => {
  // ready ≠ claimed (CI 37466745467). Blocking register() overlays r.scope
  // (CI 37463034163). Pin both so a settle rewrite cannot drop either.
  const spec = readFileSync(join(ROOT, "tests/specs/menu-baseline.spec.js"), "utf8");
  const code = spec.replace(/\/\/[^\n]*/g, "");
  assert.doesNotMatch(code, /serviceWorkers:\s*["']block["']/);
  assert.match(code, /navigator\.serviceWorker\.controller/);
  assert.match(code, /polling:\s*100/);
  assert.match(code, /getElementById\("mb-garage"\)/);
});

test("desktop preload exposes a frozen __APEX_NATIVE__ with desktop:true", () => {
  assert.match(PRELOAD, /contextBridge\.exposeInMainWorld\("__APEX_NATIVE__"/);
  assert.match(PRELOAD, /desktop:\s*true/);
  assert.doesNotMatch(PRELOAD, /process\.versions\.node/);
});

test("desktop main uses privileged app:// via app-protocol (Range handler)", () => {
  assert.match(MAIN, /require\(["']\.\/app-protocol["']\)/);
  assert.match(MAIN, /registerScheme\s*\(/);
  assert.match(MAIN, /handleScheme\s*\(/);
  // Autoplay: no CLI flag needed (research B1.4); set webPreferences explicitly.
  assert.doesNotMatch(MAIN, /appendSwitch\(\s*["']autoplay-policy["']/);
  assert.match(MAIN, /autoplayPolicy:\s*["']no-user-gesture-required["']/);
  // Soft-GL / no-sandbox are opt-in env flags routed through lib/debug-flags.cjs
  // (dev runs only) — never implied by CI= alone.
  const FLAGS_SRC = readFileSync(join(ROOT, "desktop/lib/debug-flags.cjs"), "utf8");
  assert.match(MAIN, /require\(["']\.\/lib\/debug-flags\.cjs["']\)/);
  assert.match(FLAGS_SRC, /APEX_DESKTOP_SOFT_GL/);
  assert.match(FLAGS_SRC, /enable-unsafe-webgpu/);
  for (const src of [MAIN, FLAGS_SRC]) {
    assert.doesNotMatch(src, /CI\s*===\s*["']true["']/);
    assert.doesNotMatch(src, /VulkanFromANGLE|DefaultANGLEVulkan|use-vulkan/);
  }
  // no-sandbox only when APEX_DESKTOP_NO_SANDBOX is set (never release default).
  assert.match(FLAGS_SRC, /APEX_DESKTOP_NO_SANDBOX: \[\["no-sandbox"\]\]/);
  assert.match(MAIN, /setWindowOpenHandler/);
  assert.match(MAIN, /will-navigate/);
  assert.match(MAIN, /setPermissionRequestHandler\(permissions\.requestHandler\(ORIGIN\)\)/);
  assert.match(MAIN, /setPermissionCheckHandler\(permissions\.checkHandler\(ORIGIN\)\)/);
  assert.doesNotMatch(MAIN, /callback\(false\)/, "no blanket deny left behind the allow-list");
});

// L8-b: the game's own permissions, for app://apex/ only. Electron routes the
// Fullscreen API, Keyboard Lock, Pointer Lock, Screen Wake Lock, getUserMedia
// and async clipboard writes through these handlers
// (https://www.electronjs.org/docs/latest/api/session); a blanket deny broke
// the pause menu's FULLSCREEN, every wake lock, QR SCAN and COPY CODE.
test("desktop permission allow-list: exactly the six the game uses, our origin only, camera not mic", () => {
  const P = require("../../desktop/lib/permissions.cjs");
  const O = "app://apex";
  assert.deepEqual([...P.ALLOWED].sort(), ["clipboard-sanitized-write", "fullscreen", "keyboardLock",
    "media", "pointerLock", "screen-wake-lock"]);
  assert.ok(Object.isFrozen(P.ALLOWED));
  const req = P.requestHandler(O);
  const ask = (perm, details, wc) => { let got; req(wc || null, perm, (v) => { got = v; }, details || {}); return got; };
  const here = { requestingUrl: O + "/index.html", isMainFrame: true };
  for (const perm of ["fullscreen", "keyboardLock", "pointerLock", "screen-wake-lock", "clipboard-sanitized-write"]) {
    assert.equal(ask(perm, here), true, perm + " granted to app://apex/");
    assert.equal(ask(perm, { requestingUrl: "https://evil.example/" }), false, perm + " refused to another origin");
    assert.equal(ask(perm, { requestingUrl: "app://apexevil/" }), false, perm + " refused to a look-alike origin");
  }
  assert.equal(ask("media", { ...here, mediaTypes: ["video"] }), true, "the QR camera");
  assert.equal(ask("media", { ...here, mediaTypes: ["audio"] }), false, "never the microphone");
  assert.equal(ask("media", { ...here, mediaTypes: ["video", "audio"] }), false);
  assert.equal(ask("media", here), false, "an unspecified media request is refused");
  for (const perm of ["geolocation", "notifications", "clipboard-read", "persistent-storage", "midi", "openExternal"]) {
    assert.equal(ask(perm, here), false, perm + " stays denied");
  }
  assert.equal(ask("fullscreen", { ...here, embeddingOrigin: "https://ads.example" }), false, "an embedded third party is not us");
  // No requestingUrl: the webContents URL decides.
  assert.equal(ask("fullscreen", {}, { getURL: () => O + "/" }), true);
  assert.equal(ask("fullscreen", {}, { getURL: () => "https://x.example/" }), false);

  const check = P.checkHandler(O);
  assert.equal(check(null, "screen-wake-lock", O + "/", {}), true, "check handler tolerates a null webContents");
  assert.equal(check(null, "clipboard-sanitized-write", "https://x.example/", {}), false);
  assert.equal(check(null, "media", O + "/", { mediaType: "video" }), true);
  assert.equal(check(null, "media", O + "/", { mediaType: "audio" }), false);
  assert.equal(check(null, "geolocation", O + "/", {}), false);
});

test("desktop permission module ships with the app (lib/** in the builder files)", () => {
  const cfg = require("../../desktop/electron-builder.config.cjs");
  assert.ok(cfg.files.includes("lib/**"));
});

test("app-protocol registers app:// privileged with allowServiceWorkers false (cache.addAll fails on app:)", () => {
  // Run registerScheme against a fake electron instead of regex-scanning the source (T2-22).
  // The 206/416/traversal handler itself is executed in desktop-app-protocol.test.mjs.
  const Module = require("node:module");
  const realLoad = Module._load;
  let registered = null;
  Module._load = function (request, ...rest) {
    if (request === "electron") return { protocol: { registerSchemesAsPrivileged: (list) => { registered = list; } } };
    return realLoad.call(this, request, ...rest);
  };
  try {
    require("../../desktop/app-protocol.js").registerScheme();
  } finally {
    Module._load = realLoad;
  }
  assert.equal(registered.length, 1);
  assert.equal(registered[0].scheme, "app");
  const priv = registered[0].privileges;
  assert.equal(priv.allowServiceWorkers, false);
  assert.equal(priv.standard, true);
  assert.equal(priv.secure, true);
  assert.equal(priv.stream, true, "range streaming needs the stream privilege");
});

test("desktop release fuses: the test pack turns the inspect fuse on, the release config keeps it off", () => {
  const cfg = require("../../desktop/electron-builder.config.cjs");
  const pkg = JSON.parse(readFileSync(join(ROOT, "desktop/package.json"), "utf8"));
  assert.equal(cfg.electronFuses.enableNodeCliInspectArguments, false);
  assert.equal(cfg.electronFuses.grantFileProtocolExtraPrivileges, false);
  assert.match(pkg.scripts["pack:test"], /enableNodeCliInspectArguments=true/);
  // Certificate-free hardening (Electron 44 fuses doc): asar integrity on macOS/Windows,
  // paired with onlyLoadAppFromAsar so the validation cannot be bypassed via app/.
  assert.equal(cfg.electronFuses.enableEmbeddedAsarIntegrityValidation, true);
  assert.equal(cfg.electronFuses.onlyLoadAppFromAsar, true);
  assert.equal(cfg.electronFuses.runAsNode, false);
  assert.equal(cfg.electronFuses.enableNodeOptionsEnvironmentVariable, false);
});

test("debug env flags weaken only an unpackaged run; a packaged build ignores them", () => {
  const flags = require("../../desktop/lib/debug-flags.cjs");
  const env = { APEX_DESKTOP_SOFT_GL: "1", APEX_DESKTOP_NO_SANDBOX: "true" };
  assert.deepEqual(flags.debugSwitches(env, { isPackaged: true }), [], "packaged: no switch from env");
  const dev = flags.debugSwitches(env, { isPackaged: false });
  assert.deepEqual(dev.find(([k]) => k === "no-sandbox"), ["no-sandbox"]);
  assert.deepEqual(dev.find(([k]) => k === "use-gl"), ["use-gl", "angle"]);
  assert.deepEqual(flags.debugSwitches({ CI: "true" }, { isPackaged: false }), [], "CI= alone enables nothing");
  assert.deepEqual(flags.debugSwitches({ APEX_DESKTOP_NO_SANDBOX: "0" }, { isPackaged: false }), []);
  assert.ok(flags.switchArgs(env).includes("--no-sandbox"));
  assert.ok(flags.switchArgs(env).includes("--use-gl=angle"));
  // main.js reads no APEX_DESKTOP_* env flag of its own: all go through the gate.
  assert.doesNotMatch(MAIN, /process\.env\[|process\.env\.APEX_DESKTOP/);
});

test("desktop workflow is PR pack-smoke + tag/dispatch release (not ship-branch push)", () => {
  const yml = readFileSync(join(ROOT, ".github/workflows/desktop.yml"), "utf8");
  assert.match(yml, /workflow_dispatch:/);
  assert.match(yml, /desktop-v\*/);
  assert.match(yml, /pull_request:/);
  assert.match(yml, /types: \[opened, synchronize, reopened, ready_for_review\]/,
    "a draft skipped by pack-smoke must be tested when marked ready");
  assert.match(yml, /name: Assert inspect fuse enabled for the test pack\n\s+working-directory: desktop\n\s+shell: bash/,
    "the Bash fuse assertion also runs on Windows");
  assert.match(yml, /pack-smoke:/);
  assert.match(yml, /draft == false/);
  assert.match(yml, /pack:test/);
  assert.match(yml, /APEX_DESKTOP_NO_SANDBOX/);
  assert.doesNotMatch(yml, /branches:\s*\n\s*-\s*claude\/f1-game-project-26h3ng/);
  assert.doesNotMatch(yml, /group:\s*pages\b/);
});

test("desktop workflow's pull_request paths are packaging-only (not the staged game tree)", async () => {
  const { stagedNames } = await import("../../tools/desktop/stage-files.mjs");
  const yml = readFileSync(join(ROOT, ".github/workflows/desktop.yml"), "utf8");
  const block = yml.split(/\n  pull_request:\n/)[1].split(/\n  [a-z_]+:\n/)[0];
  const paths = [...block.matchAll(/^\s+- "([^"]+)"/gm)].map((m) => m[1]);
  assert.deepEqual(paths.sort(), [
    ".github/workflows/desktop.yml",
    "desktop/**",
    "tools/desktop/**",
  ], "pack-smoke runs when the Electron shell or stager changes, not on every js/css PR");
  const staged = [...stagedNames()];
  const leaked = paths.filter((p) => {
    const name = p.replace(/\/\*\*$/, "");
    return staged.includes(name);
  });
  assert.deepEqual(leaked, [], "a staged game/shell path in desktop.yml restarts Pack smoke on ordinary PRs");
});

function loadSpotify(opts = {}) {
  const disk = new Map(opts.disk || [["apex26.spotify.clientId", "client-1"]]);
  const sandbox = {
    console, Promise, Date, Math, JSON, Object, Array, String, Number,
    URL, URLSearchParams, TextEncoder, Uint8Array, Response,
    fetch: () => Promise.reject(new Error("no network in unit test")),
    setTimeout: () => 1, clearTimeout: () => {},
    setInterval: () => 1, clearInterval: () => {},
    location: {
      origin: opts.origin || "https://game.test",
      pathname: "/",
      hostname: "game.test",
      href: (opts.origin || "https://game.test") + "/",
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
  if (opts.native) {
    sandbox.__APEX_NATIVE__ = { desktop: true, platform: "linux" };
  }
  sandbox.window = sandbox;
  const ctx = vm.createContext(sandbox);
  seedStore(ctx);
  vm.runInContext(SPOTIFY_AUTH, ctx, { filename: absSrc("js/audio/spotify-auth.js") });
  vm.runInContext(SPOTIFY, ctx, { filename: absSrc("js/audio/spotify.js") });
  return sandbox.SpotifyMusic;
}

test("Spotify available() is false under __APEX_NATIVE__.desktop even with a client id", () => {
  const web = loadSpotify({ native: false });
  assert.equal(web._test.available(), true, "web build with a stored client id must stay available");
  const desk = loadSpotify({ native: true });
  assert.equal(desk._test.available(), false, "desktop must refuse Spotify OAuth");
  assert.match(desk.status().message || "", /redirect|web build|off/i);
});

test("Spotify copy under native names the redirect-URI limitation", () => {
  const desk = loadSpotify({ native: true });
  // Force the off message through status after init path.
  const st = desk.status();
  assert.equal(st.state, "off");
  assert.match(st.message, /browser redirect|web build/i);
});

test("cross-device links use public HTTPS in wrappers and preserve web deployment paths", async () => {
  const publicBase = "https://brycejmurrin.github.io/f1-game/";
  const ghost = JSON.parse(readFileSync(join(ROOT, "tests/fixtures/ghost-monza-short.json"), "utf8"));
  for (const kind of ["web", "desktop", "android", "ios"]) {
    const origin = { web: "https://preview.test", desktop: "app://apex", android: "https://localhost", ios: "capacitor://localhost" }[kind];
    const sandbox = {
      location: { origin, pathname: "/custom/index.html" },
      TextEncoder, TextDecoder, Uint8Array, btoa, atob, URL, URLSearchParams,
      Teams: { LIST: [{ id: "mercedes" }] }, Tracks: { LIST: [{ id: "monza" }] },
    };
    if (kind === "desktop") sandbox.__APEX_NATIVE__ = { desktop: true };
    if (kind === "android" || kind === "ios") sandbox.Capacitor = { isNativePlatform: () => true, getPlatform: () => kind };
    sandbox.window = sandbox;
    const ctx = vm.createContext(sandbox);
    for (const file of ["js/core/hash32.js", "js/core/native.js", "js/net/handshake.js", "js/ui/share-code.js", "js/car/ghost-share.js"])
      vm.runInContext(readFileSync(join(ROOT, file), "utf8"), ctx, { filename: absSrc(file) });
    const base = kind === "web" ? origin + "/custom/index.html" : publicBase;
    assert.equal(vm.runInContext("Native.shareBase()", ctx), base);
    assert.equal(vm.runInContext("NetHandshake.inviteUrl('INVITE')", ctx), base + "#vs=INVITE");
    assert.equal(vm.runInContext("NetHandshake.inviteFromUrl(NetHandshake.inviteUrl('INVITE'))", ctx), "INVITE");
    const sharedGhost = await vm.runInContext("GhostShare", ctx).encode(ghost, { track: "monza" });
    assert.equal(sharedGhost.ok, true);
    assert.equal(sharedGhost.url, base + "#ghost=" + sharedGhost.code);
    for (const [type, payload] of [
      ["setup", { team: "mercedes", tune: { arbF: 7, arbR: 6, rideF: 22, rideR: 62, brakeBias: 56 } }],
      ["livery", { team: "mercedes", id: "custom" }],
      ["daily", { day: "2026-10-15", track: "monza" }],
    ]) {
      const shared = vm.runInContext("ShareCode", ctx).encode(type, payload);
      assert.equal(shared.ok, true);
      assert.equal(shared.url, base + "#share=" + shared.code);
    }

    // Drive the real platform UI callback using the generic pairing builder.
    // The adapter must preserve relay configuration and null QR teardown.
    const native = vm.runInContext("Native", ctx);
    const padCtx = vm.createContext({ location: sandbox.location, URL });
    for (const f of ["js/net/bytes.js", "js/input/phone-pad-codec.js", "js/input/phone-pad-page.js"])
      vm.runInContext(readFileSync(join(ROOT, f), "utf8"), padCtx, { filename: absSrc(f) });
    const pad = vm.runInContext(readFileSync(join(ROOT, "js/input/phone-pad.js"), "utf8") + ";PhonePad", padCtx, { filename: absSrc("js/input/phone-pad.js") });
    const nodes = new Map(), qrs = [];
    const $ = (id) => {
      if (!nodes.has(id)) nodes.set(id, { textContent: "", hidden: true, setAttribute() {}, scrollIntoView() {}, append() {} });
      return nodes.get(id);
    };
    let pairingUi;
    Object.assign(sandbox, {
      I18n: i18nStub(), PhysicsConsts: {}, CamModes: { CAM_MODES: [] },
      document: { createElement: () => ({ setAttribute() {} }) },
      PhonePad: { padUrl: pad.padUrl, host: (ui) => { pairingUi = ui; return { cancel() {} }; } },
      LobbyCodes: { paintQr: (_wrap, _canvas, url) => qrs.push(url) },
    });
    vm.runInContext(readFileSync(join(ROOT, "js/net/phone-pairing-ui.js"), "utf8"), ctx, { filename: absSrc("js/net/phone-pairing-ui.js") });
    vm.runInContext(readFileSync(join(ROOT, "js/ui/platform-session.js"), "utf8"), ctx, { filename: absSrc("js/ui/platform-session.js") });
    const session = vm.runInContext("PlatformSession", ctx).create({ $, els: {}, store: {} }, { ensureNet: async () => true });
    session.wirePhone();
    $("pm-phonepad").onclick();
    await new Promise(setImmediate);
    const directory = kind === "web" ? origin + "/custom/" : publicBase;
    assert.equal($("pm-phonepad-url").textContent, directory + "controller.html");
    const rawUrl = pad.padUrl("ABC234", null, "https://relay.test/base");
    pairingUi.qr(rawUrl, "ABC234");
    assert.equal(qrs.at(-1), directory + "controller.html#pad=ABC234&relay=https%3A%2F%2Frelay.test%2Fbase");
    assert.equal(native.canonicalOrigin(), origin, "sharing must not change storage identity");
    pairingUi.qr(null, null);
    assert.equal(qrs.at(-1), null);
  }
});


function smokeHarness(execute = () => new Promise(() => {})) {
  const timers = new Map(), events = new Map(), exits = [], output = [];
  let id = 0;
  const body = MAIN.slice(MAIN.indexOf("  if (SMOKE) {"), MAIN.indexOf("\n  return win;"));
  vm.runInNewContext(body, {
    SMOKE: true, Date, JSON,
    setTimeout(fn, ms) { const key = ++id; timers.set(key, {fn, ms}); return key; },
    clearTimeout(key) { timers.delete(key); },
    app: {exit(code) { exits.push(code); }},
    process: {stdout: {write(s) { output.push(JSON.parse(s)); }}},
    win: {webContents: {executeJavaScript: execute, once(name, fn) { events.set(name, fn); }}},
  }, { filename: absSrc("desktop/main.js") });
  return {timers, events, exits, output};
}

test("desktop smoke deadline fires even if navigation never completes", () => {
  const h = smokeHarness();
  const deadline = [...h.timers.values()].find(t => t.ms === 60000);
  assert.ok(deadline, "deadline must be armed before waiting for load");
  deadline.fn();
  assert.deepEqual(h.exits, [1]);
  assert.equal(h.output[0].smoke, "timeout");
});

test("desktop smoke has an independent deadline while page execution never settles", async () => {
  const h = smokeHarness();
  h.events.get("did-finish-load")();
  const poll = [...h.timers.values()].find(t => t.ms === 200);
  poll.fn();
  const deadline = [...h.timers.values()].find(t => t.ms === 60000);
  assert.ok(deadline);
  deadline.fn();
  await Promise.resolve();
  assert.deepEqual(h.exits, [1]);
});

test("desktop smoke ignores a successful result delivered after the deadline", async () => {
  let complete;
  const h = smokeHarness(() => new Promise(resolve => { complete = resolve; }));
  h.events.get("did-finish-load")();
  const tick = [...h.timers.values()].find(t => t.ms === 200).fn();
  [...h.timers.values()].find(t => t.ms === 60000).fn();
  complete({readyState: "complete", native: {desktop: true}, href: "app://apex/"});
  await tick;
  assert.deepEqual(h.exits, [1]);
  assert.equal(h.output.length, 1);
});
