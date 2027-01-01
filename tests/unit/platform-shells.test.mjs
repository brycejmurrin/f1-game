/* platform-shells.test.mjs — #11032 desktop/mobile shell fixes (Gemini R9 G460–G466, less G464).
 *
 * Electron's main process runs in a VM with a stubbed `electron`; the Android
 * and CSS halves are static checks (device confirmation lives on #7149).
 *
 * Run: node --test tests/unit/platform-shells.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { seedNativeDownload } from "../helpers/seed-native-download.mjs";

const realRequire = createRequire(import.meta.url);
const tick = () => new Promise((r) => setTimeout(r, 0));

function emitter() {
  const handlers = {};
  return {
    handlers,
    on(name, fn) { (handlers[name] = handlers[name] || []).push(fn); return this; },
    once(name, fn) { return this.on(name, fn); },
    emit(name, ...args) { for (const fn of handlers[name] || []) fn(...args); },
  };
}

/** Load desktop/main.js against a stub electron; returns the recorded effects. */
async function bootMain({ dialogResponse = 1, leaveChoice = 0, pageFullscreen = () => Promise.resolve() } = {}) {
  const log = [];
  const windows = [];
  let ready;
  const whenReady = new Promise((r) => { ready = r; });
  const app = Object.assign(emitter(), {
    isPackaged: false,
    commandLine: { appendSwitch() {} },
    requestSingleInstanceLock: () => true,
    isReady: () => true,
    whenReady: () => whenReady,
    quit: () => log.push("app.quit"),
    exit: (c) => log.push("app.exit " + c),
  });
  class BrowserWindow {
    constructor(opts) {
      this.opts = opts; this.destroyed = false; this.full = false;
      this.webContents = Object.assign(emitter(), {
        session: { setPermissionRequestHandler() {}, setPermissionCheckHandler() {} },
        setWindowOpenHandler: (fn) => { this.openHandler = fn; },
        executeJavaScript: (src, gesture) => { log.push("exec " + (gesture ? "gesture" : "plain")); this.lastJs = src; return pageFullscreen(); },
      });
      Object.assign(this, emitter());
      windows.push(this);
    }
    static getAllWindows() { return windows.filter((w) => !w.destroyed); }
    isDestroyed() { return this.destroyed; }
    destroy() { this.destroyed = true; log.push("win.destroy"); }
    isFullScreen() { return this.full; }
    setFullScreen(v) { this.full = v; log.push("setFullScreen " + v); }
    setMenuBarVisibility() {}
    loadURL(u) { this.url = u; }
  }
  const dialog = {
    showMessageBox: async () => ({ response: dialogResponse }),
    showMessageBoxSync: (_w, opts) => { log.push("ask " + opts.message); return leaveChoice; },
  };
  const shell = { openExternal: async (u) => { log.push("external " + u); } };
  const electron = { app, BrowserWindow, shell, dialog };
  const file = join(ROOT, "desktop/main.js");
  const req = (id) => {
    if (id === "electron") return electron;
    if (id === "./app-protocol") return { SCHEME: "app", HOST: "apex", registerScheme() {}, handleScheme() {} };
    if (id === "node:fs") return { existsSync: () => true };
    if (id.startsWith("./")) return realRequire(join(ROOT, "desktop", id));
    return realRequire(id);
  };
  const sb = {
    require: req, module: { exports: {} }, __dirname: join(ROOT, "desktop"), console,
    setTimeout, clearTimeout, URL, Promise,
    process: { argv: ["electron", "."], env: {}, platform: "linux", resourcesPath: "/x", stdout: { write() {} } },
  };
  vm.runInNewContext(readFileSync(file, "utf8"), sb, { filename: absSrc("desktop/main.js") });
  ready(); await tick(); await tick();
  assert.equal(windows.length, 1, "whenReady opens one window");
  return { log, windows, win: windows[0], app };
}

test("G460: main.js handles will-prevent-unload: Leave lets the close through, Stay keeps it", async () => {
  const leave = await bootMain({ leaveChoice: 0 });
  assert.equal(leave.win.webContents.handlers["will-prevent-unload"]?.length, 1, "will-prevent-unload is registered");
  let prevented = false;
  leave.win.webContents.emit("will-prevent-unload", { preventDefault: () => { prevented = true; } });
  assert.deepEqual(leave.log.filter((l) => l.startsWith("ask")), ["ask Leave the race?"], "the player is asked");
  assert.equal(prevented, true, "Leave: preventDefault ignores beforeunload and the window closes");

  const stay = await bootMain({ leaveChoice: 1 });
  prevented = false;
  stay.win.webContents.emit("will-prevent-unload", { preventDefault: () => { prevented = true; } });
  assert.equal(prevented, false, "Stay: the page's beforeunload keeps the window");
});

test("G460: recovery Quit destroys the window before app.quit()", async () => {
  const h = await bootMain({ dialogResponse: 1 });
  h.win.webContents.emit("render-process-gone", {}, { reason: "crashed" });
  await tick(); await tick();
  assert.deepEqual(h.log.filter((l) => l === "win.destroy" || l === "app.quit"), ["win.destroy", "app.quit"],
    "the window is destroyed, then the app quits");
});

test("G461: an app:// open is allowed in a child window; http(s) goes external; others denied", async () => {
  const h = await bootMain();
  const open = h.win.openHandler;
  assert.equal(typeof open, "function");
  assert.equal(open({ url: "app://apex/licenses/three.txt" }).action, "allow");
  assert.equal(open({ url: "app://apex/" }).action, "allow");
  assert.equal(open({ url: "https://example.com/" }).action, "deny");
  await tick();
  assert.deepEqual(h.log.filter((l) => l.startsWith("external")), ["external https://example.com/"], "http(s) opens in the system browser");
  assert.equal(open({ url: "app://evil/x" }).action, "deny", "another app:// host is not ours");
  assert.equal(open({ url: "file:///etc/passwd" }).action, "deny");
  assert.equal(open({ url: "not a url" }).action, "deny");
});

test("G466: F11 toggles page fullscreen once; autorepeat and modified F11 are ignored", async () => {
  const h = await bootMain();
  const press = (input) => {
    let prevented = false;
    h.win.webContents.emit("before-input-event", { preventDefault: () => { prevented = true; } },
      Object.assign({ type: "keyDown", key: "F11" }, input));
    return prevented;
  };
  assert.equal(press({}), true);
  assert.deepEqual(h.log.filter((l) => l.startsWith("exec")), ["exec gesture"], "one page toggle, with a user gesture");
  // The injected toggle itself: enters element fullscreen when out, leaves when in.
  const calls = [];
  const doc = { fullscreenElement: null, exitFullscreen: () => calls.push("exit"),
    documentElement: { requestFullscreen: () => calls.push("enter") } };
  vm.runInNewContext(h.win.lastJs, { document: doc }, { filename: absSrc("desktop/main.js") });
  doc.fullscreenElement = doc.documentElement;
  vm.runInNewContext(h.win.lastJs, { document: doc }, { filename: absSrc("desktop/main.js") });
  assert.deepEqual(calls, ["enter", "exit"]);
  assert.equal(press({ isAutoRepeat: true }), true, "a held F11 is still swallowed");
  for (const mod of ["control", "alt", "meta", "shift"]) press({ [mod]: true });
  assert.equal(h.log.filter((l) => l.startsWith("exec")).length, 1, "autorepeat and modifiers do not toggle");
  assert.equal(h.log.some((l) => l.startsWith("setFullScreen")), false, "no OS fullscreen behind the page's back");
  h.win.webContents.emit("before-input-event", { preventDefault() {} }, { type: "keyUp", key: "F11" });
  assert.equal(h.log.filter((l) => l.startsWith("exec")).length, 1, "keyUp is not a press");
});

test("G466: a page that cannot enter element fullscreen falls back to the window", async () => {
  const h = await bootMain({ pageFullscreen: () => Promise.reject(new Error("denied")) });
  h.win.webContents.emit("before-input-event", { preventDefault() {} }, { type: "keyDown", key: "F11" });
  await tick();
  assert.deepEqual(h.log.filter((l) => l.startsWith("setFullScreen")), ["setFullScreen true"]);
});

/** A Java method's body (one level of braces), whitespace-collapsed, or null. */
function javaMethod(src, signature) {
  const at = src.indexOf(signature);
  if (at < 0) return null;
  let depth = 0, start = src.indexOf("{", at);
  for (let k = start; k < src.length; k++) {
    if (src[k] === "{") depth++;
    else if (src[k] === "}" && --depth === 0) return src.slice(start + 1, k).replace(/\s+/g, " ").trim();
  }
  return null;
}

test("G462: both Android activities re-hide the system bars when focus returns", () => {
  for (const rel of [
    "mobile/android/app/src/main/java/io/github/brycejmurrin/apex26/MainActivity.java",
    "apps/firetv/android/app/src/main/java/io/github/brycejmurrin/apex26/tv/MainActivity.java",
  ]) {
    const src = readFileSync(join(ROOT, rel), "utf8");
    assert.deepEqual({
      focus: javaMethod(src, "public void onWindowFocusChanged(boolean hasFocus)"),
      hide: javaMethod(src, "private void hideSystemBars()"),
      createHides: (javaMethod(src, "public void onCreate(Bundle savedInstanceState)") || "").split(";").map((x) => x.trim()).includes("hideSystemBars()"),
    }, {
      focus: "super.onWindowFocusChanged(hasFocus); if (hasFocus) hideSystemBars();",
      hide: "WindowInsetsControllerCompat bars = new WindowInsetsControllerCompat(getWindow(), getWindow().getDecorView()); "
        + "bars.hide(WindowInsetsCompat.Type.systemBars()); "
        + "bars.setSystemBarsBehavior( WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);",
      createHides: true,
    }, rel);
  }
  const cap = JSON.parse(readFileSync(join(ROOT, "mobile/capacitor.config.json"), "utf8"));
  assert.equal(cap.plugins.SystemBars.hidden, true, "the plugin config agrees with the activity");
});

test("G463: tokens.css reads Capacitor's --safe-area-inset-* alongside env()", () => {
  const css = readFileSync(join(ROOT, "css/tokens.css"), "utf8");
  const tokens = {};
  for (const line of css.split("\n")) {
    const m = /^\s*--(sa[lrtb]):\s*(.*);\s*$/.exec(line);
    if (m) tokens[m[1]] = m[2];
  }
  // A plain var()/env() chain: it computes to a px length Dom.safeInsets() can parse (max() would not).
  const want = (side) => `var(--safe-area-inset-${side}, env(safe-area-inset-${side}, 0px))`;
  assert.deepEqual(tokens, { sal: want("left"), sar: want("right"), sat: want("top"), sab: want("bottom") });
});

/** share-card.js in a VM with a stub NativeDownload; returns ShareCard. */
function shareCard(native) {
  const sb = vm.createContext({ Object, Array, String, Number, Math, Promise, Error, setTimeout,
    URL: { createObjectURL: () => "blob:x", revokeObjectURL() {} }, Log: { warn() {} },
    document: { createElement: () => ({ click() { sb.clicked = true; }, remove() {} }), body: { appendChild() {} } },
    ShareCardLayout: {}, NativeDownload: native });
  seedNativeDownload(sb);
  vm.runInContext(readFileSync(join(ROOT, "js/share/share-card.js"), "utf8"), sb, { filename: absSrc("js/share/share-card.js") });
  return { ShareCard: vm.runInContext("ShareCard", sb), sb };
}

test("G465: ShareCard.download awaits the native save and rejects when it fails", async () => {
  const fail = shareCard({ viable: () => true, isCancelled: () => false, saveBlob: () => Promise.reject(new Error("disk full")) });
  await assert.rejects(fail.ShareCard.download({ type: "image/png" }, "a.png"), /disk full/);
  assert.equal(fail.sb.clicked, undefined, "no fire-and-forget anchor click on the native path");
  const cancel = shareCard({ viable: () => true, isCancelled: () => true, saveBlob: () => Promise.reject(new Error("x")) });
  assert.equal(await cancel.ShareCard.download({}, "a.png"), "cancelled");
  const ok = shareCard({ viable: () => true, isCancelled: () => false, saveBlob: async () => ({ ok: true }) });
  assert.equal(await ok.ShareCard.download({}, "a.png"), "saved");
  const web = shareCard({ viable: () => false });
  assert.equal(await web.ShareCard.download({}, "a.png"), "saved");
  assert.equal(web.sb.clicked, true, "the browser keeps the anchor download");
});
