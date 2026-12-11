"use strict";
/**
 * Electron main process for Apex 26 desktop.
 *
 * Serves the staged site (tools/desktop/stage.mjs → dist-site/) over a
 * privileged `app://apex/` origin so relative asset URLs and localStorage stay
 * stable. No build step for the game itself — packaging copies static files.
 *
 * Protocol: desktop/app-protocol.js (manual Range 206/416 — net.fetch(file:)
 * returns 200 without Content-Range; Electron #38749).
 *
 * Flags:
 *   --smoke   load index, wait for shell ready, print JSON, exit (CI / xvfb)
 *
 * Soft-GL / no-sandbox are OPT-IN via env in an unpackaged dev run only (never
 * implied by CI= alone); a packaged build ignores them (lib/debug-flags.cjs).
 */
const { app, BrowserWindow, shell, dialog } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const {
  SCHEME,
  HOST,
  registerScheme,
  handleScheme,
} = require("./app-protocol");
const permissions = require("./lib/permissions.cjs");
const debugFlags = require("./lib/debug-flags.cjs");

const ORIGIN = `${SCHEME}://${HOST}`;
/** Page-side F11 toggle (G466); rejects when element fullscreen is unavailable. */
const FULLSCREEN_TOGGLE_JS = "(function(){var d=document,e=d.documentElement;"
  + "return d.fullscreenElement?d.exitFullscreen():e.requestFullscreen();})()";
const SMOKE = process.argv.includes("--smoke");
const ownsInstance = app.requestSingleInstanceLock();
let primaryWindow = null;
if (!ownsInstance) app.quit();
else app.on("second-instance", () => {
  if (!primaryWindow || primaryWindow.isDestroyed()) {
    if (app.isReady()) createWindow();
    return;
  }
  if (primaryWindow.isMinimized()) primaryWindow.restore();
  primaryWindow.show();
  primaryWindow.focus();
});

/** Directory that holds the staged site (index.html, js/, …). */
function siteRoot() {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, "site");
  }
  return path.join(__dirname, "dist-site");
}

registerScheme();

// Debug env flags (APEX_DESKTOP_SOFT_GL, APEX_DESKTOP_NO_SANDBOX): dev runs only.
// A packaged build ignores them (lib/debug-flags.cjs); the packaged test suite
// passes the same switches as argv instead. Never keyed off CI=true.
for (const [name, value] of debugFlags.debugSwitches(process.env, { isPackaged: app.isPackaged })) {
  if (value === undefined) app.commandLine.appendSwitch(name);
  else app.commandLine.appendSwitch(name, value);
}
if (app.isPackaged && debugFlags.requestedFlags(process.env).length) {
  console.warn("[apex-desktop] ignoring debug env in a packaged build:", debugFlags.requestedFlags(process.env).join(", "));
}

/** True for a URL on our own app://apex/ origin. */
function isAppUrl(url) {
  return typeof url === "string" && (url === ORIGIN || url === `${ORIGIN}/` || url.startsWith(`${ORIGIN}/`));
}

/** Allow-listed session permissions for app://apex/ only (lib/permissions.cjs).
 *  Opens: our own app:// pages (Credits licences, window.open) in a child window
 *  (G461: denying them dropped every same-origin target=_blank); http(s) goes to
 *  the system browser; anything else is denied. */
function hardenWebContents(contents) {
  contents.setWindowOpenHandler(({ url }) => {
    if (isAppUrl(url)) {
      return {
        action: "allow",
        overrideBrowserWindowOptions: { autoHideMenuBar: true, backgroundColor: "#0c0c14" },
      };
    }
    try {
      const u = new URL(url);
      if (u.protocol === "http:" || u.protocol === "https:") {
        shell.openExternal(url).catch(() => {});
      }
    } catch (_) { /* ignore bad URLs */ }
    return { action: "deny" };
  });
  contents.on("will-navigate", (event, url) => {
    if (!isAppUrl(url)) event.preventDefault();
  });
  contents.session.setPermissionRequestHandler(permissions.requestHandler(ORIGIN));
  contents.session.setPermissionCheckHandler(permissions.checkHandler(ORIGIN));
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 540,
    backgroundColor: "#0c0c14",
    title: "Apex 26",
    show: !SMOKE,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      autoplayPolicy: "no-user-gesture-required",
      webSecurity: true,
    },
  });
  primaryWindow = win;
  win.on("closed", () => { if (primaryWindow === win) primaryWindow = null; });
  if (!SMOKE) {
    let asking = false;
    const recover = async (reason) => {
      if (asking || win.isDestroyed() || primaryWindow !== win) return;
      asking = true;
      try {
        const result = await dialog.showMessageBox(win, {
          type: "warning", title: "Apex 26 recovery",
          message: "The game window stopped responding.",
          detail: "Reason: " + reason + ". Reopen the bundled game without deleting saved progress. Unsaved race progress may be lost.",
          buttons: ["Reopen game", "Quit"], defaultId: 0, cancelId: 1, noLink: true,
        });
        if (win.isDestroyed() || primaryWindow !== win) return;
        if (result.response === 0) {
          // One explicit player choice creates one replacement; never auto-retry.
          createWindow();
          win.destroy();
        } else {
          // G460: destroy first. A hung page's beforeunload (race/countdown)
          // would otherwise veto the quit and leave the dead window up.
          win.destroy();
          app.quit();
        }
      } catch (_) { /* closing the app can retire an outstanding dialog */ }
      finally { asking = false; }
    };
    win.webContents.on("render-process-gone", (_event, details) => {
      if (details.reason !== "clean-exit") recover(details.reason || "renderer failure");
    });
    win.webContents.on("unresponsive", () => recover("unresponsive"));
  }

  win.setMenuBarVisibility(false);
  hardenWebContents(win.webContents);

  // G460: the game prevents beforeunload mid-race (LEAVE THE RACE?). Without
  // this handler Electron silently cancels close/quit; ask, and on Leave let it go.
  win.webContents.on("will-prevent-unload", (event) => {
    const choice = dialog.showMessageBoxSync(win, {
      type: "question", title: "Apex 26",
      message: "Leave the race?",
      detail: "The race in progress will be lost.",
      buttons: ["Leave", "Stay"], defaultId: 1, cancelId: 1, noLink: true,
    });
    if (choice === 0) event.preventDefault();
  });

  // G466: F11 toggles the PAGE's element fullscreen (Electron makes the window
  // fullscreen with it), so document.fullscreenElement, the pause FULLSCREEN
  // row and the Escape lock all agree. One toggle per press: a held key's
  // autorepeat and modified F11 (Ctrl/Alt/Meta/Shift) are ignored.
  win.webContents.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown" || input.key !== "F11") return;
    event.preventDefault();
    if (input.isAutoRepeat || input.control || input.alt || input.meta || input.shift) return;
    win.webContents.executeJavaScript(FULLSCREEN_TOGGLE_JS, true)
      .catch(() => { if (!win.isDestroyed()) win.setFullScreen(!win.isFullScreen()); });
  });

  win.loadURL(`${ORIGIN}/`);

  if (SMOKE) {
    let finished = false;
    let pollTimer;
    const finish = (code, result) => {
      if (finished) return;
      finished = true;
      clearTimeout(deadlineTimer);
      clearTimeout(pollTimer);
      process.stdout.write(JSON.stringify(result) + "\n");
      app.exit(code);
    };
    // Independent of navigation and executeJavaScript: either can stall or reject.
    const deadlineTimer = setTimeout(() => finish(1, { smoke: "timeout" }), 60000);
    const tick = async () => {
      if (finished) return;
      try {
        const result = await win.webContents.executeJavaScript(`
          (function () {
            var meta = document.querySelector('meta[name="apex-build"]');
            var native = window.__APEX_NATIVE__ || null;
            return {
              readyState: document.readyState,
              title: document.title || "",
              build: meta ? meta.content : null,
              href: location.href,
              native: native,
              hasServiceWorker: !!(navigator.serviceWorker && navigator.serviceWorker.controller),
            };
          })();
        `, true);
        const ok = result && result.readyState === "complete" && result.native && result.native.desktop === true
          && typeof result.href === "string" && result.href.indexOf("app://apex/") === 0;
        if (ok) { finish(0, { ...result, smoke: "ok" }); return; }
      } catch (_) { /* page still loading */ }
      if (!finished) pollTimer = setTimeout(tick, 250);
    };
    win.webContents.once("did-finish-load", () => { if (!finished) pollTimer = setTimeout(tick, 200); });
    win.webContents.once("did-fail-load", (_e, code, desc) => {
      finish(1, { smoke: "fail", code, desc });
    });
  }

  return win;
}

if (ownsInstance) app.whenReady().then(() => {
  const root = siteRoot();
  if (!fs.existsSync(path.join(root, "index.html"))) {
    console.error(`desktop: staged site missing at ${root} — run: npm run stage`);
    app.exit(2);
    return;
  }
  handleScheme(root);
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("web-contents-created", (_event, contents) => {
  hardenWebContents(contents);
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
