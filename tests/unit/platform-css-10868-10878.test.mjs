/* platform-css-10868-10878.test.mjs — #10868 (G029, G032, G028) and #10878 (G086, G089).
 *
 * Each row is a behaviour check: it fails on the deploy tip before the fix and
 * passes after. Source pins stay in the tests that already owned those strings.
 *
 * Run: node --test tests/unit/platform-css-10868-10878.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { ROOT, read } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { seedSaveMigrate } from "../helpers/seed-save-migrate.mjs";
import { makeStorage } from "../helpers/storage-faults.mjs";
import { cssRules, decl } from "../helpers/css-rules.mjs";
import { i18nStub } from "../helpers/i18n-stub.mjs";

const html = read("index.html");

function shellGuard() {
  const start = html.indexOf("(function () {\n  try {\n    var buildMeta");
  const end = html.indexOf("})();", start);
  assert.ok(start > 0 && end > start, "shell version guard IIFE is in index.html");
  return html.slice(start, end + 5);
}

function runGuard(env) {
  const registered = [];
  const persisted = [];
  const sandbox = {
    document: {
      readyState: "complete",
      querySelector: () => ({ content: "0" }),
      addEventListener() {},
    },
    location: {
      hostname: env.hostname || "localhost",
      search: "",
      pathname: "/f1-game/",
      hash: "",
      protocol: "https:",
    },
    history: { state: null, replaceState() {} },
    navigator: {
      serviceWorker: {
        addEventListener() {},
        register(url) {
          registered.push(url);
          return Promise.resolve({ scope: "/", addEventListener() {} });
        },
      },
      storage: { persist() { persisted.push(1); return Promise.resolve(false); } },
    },
    requestIdleCallback(fn) { fn(); },
    setTimeout(fn) { fn(); return 0; },
    clearTimeout() {},
    fetch() { return Promise.resolve({ ok: false, json: async () => null }); },
    sessionStorage: { getItem() { return null; }, setItem() {} },
    URLSearchParams,
    AbortController,
    Log: { info() {}, warn() {}, error() {} },
  };
  sandbox.window = sandbox;
  if (env.desktop) sandbox.__APEX_NATIVE__ = { desktop: true };
  if (env.capacitor) sandbox.Capacitor = { isNativePlatform: () => true, getPlatform: () => "android" };
  vm.runInNewContext(shellGuard(), sandbox, { filename: absSrc("index.html") });
  return { registered, persisted };
}

test("G029 Fire TV's remote Pages shell registers the service worker and asks for durable storage", () => {
  const fire = runGuard({ capacitor: true, hostname: "brycejmurrin.github.io" });
  assert.equal(fire.registered.length, 1, "Fire TV loads the live site and needs sw.js to play offline");
  assert.equal(fire.persisted.length, 1, "persist() lives in the same registration and must run for that shell");
  assert.equal(fire.registered[0].slice(0, 5), "sw.js");
});

test("G029 a packaged Capacitor shell and Electron still skip registration", () => {
  for (const env of [
    { capacitor: true, hostname: "localhost" },
    { desktop: true, hostname: "brycejmurrin.github.io" },
  ]) {
    const got = runGuard(env);
    assert.deepEqual(got.registered, [], JSON.stringify(env));
    assert.deepEqual(got.persisted, [], JSON.stringify(env));
  }
});

test("G029 the web build still registers, on the Pages host and on a local server", () => {
  for (const hostname of ["brycejmurrin.github.io", "localhost"]) {
    const got = runGuard({ hostname });
    assert.equal(got.registered.length, 1, hostname);
    assert.equal(got.persisted.length, 1, hostname);
  }
});

function loadStore(match, disk = new Map()) {
  const sb = {
    Math, JSON, Object, Array, String, Number, Map, Set, isNaN, isFinite, console,
    localStorage: makeStorage(disk),
    Log: { warn() {}, info() {} },
    Teams: { LIST: [] },
    navigator: {},
    matchMedia: (q) => ({ matches: match(q) }),
    addEventListener() {},
  };
  sb.window = sb;
  const ctx = vm.createContext(sb);
  seedSaveMigrate(ctx);
  vm.runInContext(fs.readFileSync(absSrc("js/core/store.js"), "utf8"), ctx, { filename: absSrc("js/core/store.js") });
  return vm.runInContext("GameStore", ctx);
}

test("G032 a fullscreen installed display counts as the Home Screen app for the career writer", () => {
  const full = loadStore((q) => q === "(display-mode: fullscreen)");
  assert.equal(full.store.careerWriter.standalone, true, "display_override fullscreen is the installed Chromium app");
  const stand = loadStore((q) => q === "(display-mode: standalone)");
  assert.equal(stand.store.careerWriter.standalone, true, "standalone still counts");
  const tab = loadStore(() => false);
  assert.equal(tab.store.careerWriter.standalone, false, "a browser tab is not the installed app");
});

function iosNudge(match) {
  const ps = read("js/ui/platform-session.js");
  const start = ps.indexOf("(function iosInstallNudge()");
  const body = ps.slice(start, ps.indexOf("})();", start) + 5);
  const els = {
    "ios-install": { hidden: true, addEventListener() {} },
    "ios-install-msg": { textContent: "Add Apex 26 to your Home Screen", append(t) { this.textContent += t; } },
    "ios-install-x": { onclick: null },
    overlay: { hidden: false, addEventListener() {} },
  };
  vm.runInNewContext(body, {
    $: (k) => els[k],
    I18n: i18nStub(), Native: { isNative: () => false },
    store: { get: (_k, d) => d, set() {} },
    navigator: {
      userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X) AppleWebKit/605.1.15 Version/18.4 Mobile/15E148 Safari/604.1",
      standalone: false,
      platform: "iPhone",
      maxTouchPoints: 5,
    },
    window: { matchMedia: (q) => ({ matches: match(q) }) },
    document: { documentElement: { style: { setProperty() {}, removeProperty() {} } } },
    setTimeout() {},
  }, { filename: absSrc("js/ui/platform-session.js") });
  return els["ios-install"];
}

test("G032 fullscreen display mode suppresses the iOS install nudge the way standalone does", () => {
  const full = iosNudge((q) => q === "(display-mode: fullscreen)");
  assert.equal(full.hidden, true, "an installed fullscreen app does not ask to be installed");
  const tab = iosNudge(() => false);
  assert.equal(tab.hidden, false, "a Safari tab still gets the nudge");
});

test("G032 the viewport fill and full-screen shells also apply in display-mode fullscreen", () => {
  const tokens = cssRules(read("css/tokens.css"));
  const components = cssRules(read("css/components.css"));
  const full = { context: /display-mode:\s*fullscreen/ };
  const fill = "min(100lvh, calc(100% + env(safe-area-inset-top, 0px)))";
  assert.equal(decl(tokens, ":root", "--vp-fill-h", full), fill);
  assert.equal(decl(tokens, "html", "min-height", full), "var(--vp-fill-h)");
  assert.equal(decl(components, ":root .screen", "height", full), "var(--vp-fill-h)");
  assert.equal(decl(components, ":root .screen", "bottom", full), "auto");
});

test("G028 ttBoardAddResult refuses a null entry instead of throwing", () => {
  const GameStore = loadStore(() => false);
  for (const entry of [null, undefined, 0, "89.5"]) {
    const add = GameStore.ttBoardAddResult("monza", entry);
    assert.equal(add.ok, false);
    assert.equal(add.reason, "invalid-lap");
    assert.equal(add.durable, false);
    assert.equal(add.laps.length, 0);
  }
  const good = GameStore.ttBoardAddResult("monza", { t: 88.2, teamId: "mclaren", code: "NOR", name: "Lando Norris", ts: 1 });
  assert.equal(good.ok, true);
  assert.equal(good.laps.length, 1);
});

test("#14984 a board in a newer build's shape is not replaced by the next lap", () => {
  const raw = JSON.stringify({ v: 3, rows: [{ t: 80 }, { t: 81 }] });
  const disk = new Map([["apex26.ttlb.monza", raw]]);
  const GameStore = loadStore(() => false, disk);
  const lap = { t: 88.2, teamId: "mclaren", code: "NOR", name: "Lando Norris", ts: 1 };
  const add = GameStore.ttBoardAddResult("monza", lap);
  assert.equal(add.ok, false);
  assert.equal(add.reason, "newer-board");
  assert.equal(GameStore.ttBoardSaveResult("monza").ok, false);
  assert.equal(disk.get("apex26.ttlb.monza"), raw, "the newer build's bytes survive");
  disk.set("apex26.ttlb.spa", JSON.stringify({ v: 3, laps: [{ t: 80 }] }));
  assert.equal(GameStore.ttBoardAddResult("spa", lap).ok, true, "a later {v, laps} board still reads and takes the lap");
});

test("G086 #lighting itself stacks above #flyby when both docks are open", () => {
  const rules = cssRules(read("css/tuner.css"));
  const tokens = read("css/tokens.css");
  const both = "body:has(> #lighting:not([hidden])):has(> #flyby:not([hidden]))";
  assert.equal(decl(rules, both + " #lighting", "z-index"), "var(--z-tuner-stack)");
  assert.equal(decl(rules, "#lighting, #camtune, #flyby, #freecam, #garrival", "z-index"), "var(--z-tuner)");
  const tokenRules = cssRules(tokens);
  assert.equal(decl(tokenRules, ":root", "--z-tuner"), "42");
  assert.equal(decl(tokenRules, ":root", "--z-tuner-stack"), "43");
});

test("G089 responsive display:block does not uncover an empty or live-home #audiostate", () => {
  const rules = cssRules(read("css/menu-destinations.css"));
  const menus = cssRules(read("css/menus.css"));
  const oldCompact = ':where(body:not(.desktop)[data-shape="wide"][data-density="compact"]) #overlay #menu-brand :is(#disclaimer, #audiostate)';
  const oldPhone = 'body[data-shape="wide"]:not([hidden]) #overlay #menu-brand :is(#disclaimer, #audiostate)';
  assert.equal(decl(rules, oldCompact, "display"), null);
  assert.equal(decl(rules, oldPhone, "display"), null);
  const forced = rules.filter((r) => r.decls.get("display") === "block" && r.selector.split("#audiostate").length > 1);
  assert.equal(forced.length, 0);
  assert.equal(
    decl(rules, ':where(body:not(.desktop)[data-shape="wide"][data-density="compact"]) #overlay #menu-brand #disclaimer', "display"),
    "block",
  );
  assert.equal(decl(rules, 'body[data-shape="wide"]:not([hidden]) #overlay #menu-brand #disclaimer', "display"), "block");
  assert.equal(decl(menus, "#audiostate:empty", "display"), "none");
  assert.equal(
    decl(menus, 'html[data-home-live] :where(body[data-density="compact"]) #overlay #menu-brand #audiostate', "display"),
    "none",
  );
});
