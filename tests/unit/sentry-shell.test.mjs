// sentry-shell — the shell's Sentry error reporter (index.html inline script) stays
// production-only, tiny, privacy-bounded and CSP-allowed. The script runs here in a node:vm
// sandbox against a fake window/document; no network, no browser.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { inlineScriptRegions, cspFor } from "../../tools/gen/gen-shell.mjs";
import { ROOT } from "../helpers/root.mjs";

const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
const body = [...inlineScriptRegions(html)].map((r) => r.body).find((b) => b.includes("SENTRY ERROR REPORTING"));
const SRC = /var SRC = "([^"]+)"/.exec(body)[1];
const SRI = /var SRI = "([^"]+)"/.exec(body)[1];
const EXPECTED_SRC = "https://browser.sentry-cdn.com/11.23.0/bundle.min.js";
const EXPECTED_SRI = "sha384-MtzG1gXhWq9kOAjItv8+pCbKKAtbSp5/ufU9l+9ZqWgt7T584e4fv3vhon1PJ1Py";
const BUNDLE = path.join(ROOT, "tests/data/sentry-browser-11.23.0-bundle.bin");

function run({ hostname, readyState = "complete", metas = {}, errors, disk = {}, storageThrows = false, page = {} } = {}) {
  const appended = [];
  const listeners = {};
  const win = {
    __apexErrors: errors || [{ t: 1, kind: "error", msg: "boom before sdk", detail: "stack" }],
    __apexReportError: (where, err) => { win.__prevCalls.push([where, err]); return "prev-result"; },
    __prevCalls: [],
    addEventListener: (n, f) => { listeners[n] = f; },
    requestIdleCallback: (f) => f(),
  };
  const document = {
    readyState,
    head: { appendChild: (el) => { appended.push(el); } },
    createElement: () => ({}),
    getElementById: (id) => (page.byId && page.byId[id]) || null,
    querySelector: (sel) => { const m = /name=([^\]]+)\]/.exec(sel); return m && metas[m[1]] ? { content: metas[m[1]] } : null; },
  };
  const ctx = vm.createContext({
    window: win, document, location: { hostname, origin: `https://${hostname}`, href: `https://${hostname}/f1-game/?room=abc#secret` },
    URL, requestIdleCallback: win.requestIdleCallback, setTimeout: (f) => f(), Date, String, Error, Array, Object,
    localStorage: { getItem: (k) => { if (storageThrows) throw new Error("denied"); return k in disk ? disk[k] : null; } },
    ...page.globals,
  });
  if (page.createElement) document.createElement = page.createElement;
  vm.runInContext(body, ctx, { filename: path.join(ROOT, "index.html") });
  return { win, appended, listeners, disk };
}

function fakeSentry(win) {
  const calls = { init: null, messages: [], exceptions: [], tags: {}, extras: {} };
  win.Sentry = {
    init: (o) => { calls.init = o; },
    setTag: (k, v) => { calls.tags[k] = v; },
    withScope: (fn) => fn({ setLevel() {}, setTag(k, v) { calls.tags[k] = v; }, setExtra(k, v) { calls.extras[k] = v; } }),
    captureMessage: (m) => calls.messages.push(m),
    captureException: (e) => calls.exceptions.push(e),
  };
  return calls;
}

function initHooks(overrides = {}) {
  const { win, appended, disk } = run({ hostname: "brycejmurrin.github.io", ...overrides });
  const calls = fakeSentry(win);
  appended[0].onload();
  return { win, appended, disk, calls, beforeSend: calls.init.beforeSend, beforeBreadcrumb: calls.init.beforeBreadcrumb };
}

test("the reporter script exists inline and is allowed by the generated CSP", () => {
  assert.ok(body, "inline Sentry script present in index.html");
  const csp = cspFor(html);
  const scriptSrc = csp.split("; ").find((d) => d.startsWith("script-src "));
  const tokens = new Set(scriptSrc.split(" "));
  assert.ok(tokens.has("https://browser.sentry-cdn.com"));
  assert.ok(!tokens.has("'unsafe-inline'") && !tokens.has("'unsafe-eval'"));
});

test("never loads off the production host (localhost, forks, tests)", () => {
  for (const hostname of ["localhost", "127.0.0.1", "someone.github.io", ""]) {
    const { appended, listeners } = run({ hostname });
    assert.equal(appended.length, 0, hostname);
    assert.equal(listeners.load, undefined, hostname);
  }
});

test("production: injects the pinned, SRI-checked errors-only bundle after load", () => {
  const early = run({ hostname: "brycejmurrin.github.io", readyState: "loading" });
  assert.equal(early.appended.length, 0, "waits for window load");
  early.listeners.load();
  assert.equal(early.appended.length, 1);
  const s = early.appended[0];
  const u = new URL(s.src);
  assert.equal(u.origin, "https://browser.sentry-cdn.com");
  assert.deepEqual(u.pathname.split("/").slice(2), ["bundle.min.js"], "the errors-only bundle: no tracing or replay variant");
  assert.equal(s.integrity.split("-")[0], "sha384");
  assert.equal(Buffer.from(s.integrity.slice("sha384-".length), "base64").length, 48);
  assert.equal(s.crossOrigin, "anonymous");
  assert.equal(typeof s.onerror, "function");
  assert.equal(run({ hostname: "brycejmurrin.github.io" }).appended.length, 1, "already-loaded page injects at idle");
});

test("the SRI digest matches the pinned SRC (checked-in bundle, no network)", () => {
  assert.equal(SRC, EXPECTED_SRC);
  assert.equal(SRI, EXPECTED_SRI);
  const digest = "sha384-" + createHash("sha384").update(fs.readFileSync(BUNDLE)).digest("base64");
  assert.equal(SRI, digest);
  assert.equal(EXPECTED_SRI, digest);
});

test("init config: low-risk defaults, release from apex-sha, no PII, URLs stripped", () => {
  const { win, calls, beforeBreadcrumb, beforeSend } = initHooks({ metas: { "apex-sha": "1f1a070c267281d9c2ae14c34905c938afc597ab", "apex-build": "1700" } });
  const o = calls.init;
  const dsn = new URL(o.dsn);
  assert.equal(dsn.protocol, "https:");
  assert.equal(dsn.host.split(".").slice(-4).join("."), "ingest.us.sentry.io");
  assert.equal(dsn.username.length > 0, true, "public client key lives in the URL username");
  assert.equal(dsn.password, "", "a public client key only: no secret half");
  assert.equal(o.environment, "production");
  assert.equal(o.release, "apex26@1f1a070");
  assert.equal(o.tracesSampleRate, 0);
  assert.equal(o.dataCollection.userInfo, false);
  assert.equal(o.dataCollection.cookies, false);
  assert.equal(o.dataCollection.urlQueryParams, false);
  assert.equal(o.replaysSessionSampleRate, undefined);
  assert.equal(o.replaysOnErrorSampleRate, undefined);
  assert.equal(calls.tags["apex.build"], "1700");
  assert.equal(beforeBreadcrumb({ category: "fetch" }), null);
  assert.equal(beforeBreadcrumb({ category: "console" }), null);
  const nav = beforeBreadcrumb({ category: "navigation", data: { from: "/f1-game/?room=a#x", to: "/f1-game/?room=b#y" } });
  assert.equal(nav.data.from, "https://brycejmurrin.github.io/f1-game/");
  const ev = beforeSend({ request: { url: "https://brycejmurrin.github.io/f1-game/?room=abc#secret", headers: { Referer: "x" }, cookies: "c", query_string: "room=abc" } });
  assert.equal(ev.request.url, "https://brycejmurrin.github.io/f1-game/");
  assert.equal(ev.request.headers, undefined);
  assert.equal(ev.request.cookies, undefined);
  assert.equal(ev.request.query_string, undefined);
  assert.notEqual(win.__apexReportError, undefined);
});

test("release falls back to the build meta, then to undefined", () => {
  let r = run({ hostname: "brycejmurrin.github.io", metas: { "apex-build": "1700" } });
  let calls = fakeSentry(r.win); r.appended[0].onload();
  assert.equal(calls.init.release, "apex26@build-1700");
  r = run({ hostname: "brycejmurrin.github.io" });
  calls = fakeSentry(r.win); r.appended[0].onload();
  assert.equal(calls.init.release, undefined);
});

test("boot errors recorded before the SDK arrived are replayed; the overlay hook still runs and forwards", () => {
  const { win, appended } = run({ hostname: "brycejmurrin.github.io" });
  const calls = fakeSentry(win);
  const prevCalls = win.__prevCalls;
  const prev = win.__apexReportError;
  appended[0].onload();
  assert.deepEqual(calls.messages, ["[pre-load] boom before sdk"]);
  const err = new Error("tick failed");
  assert.equal(win.__apexReportError("tick", err), "prev-result", "the original overlay reporter still runs and returns");
  assert.deepEqual(prevCalls, [["tick", err]]);
  assert.equal(calls.exceptions[0], err);
  assert.equal(calls.tags["apex.where"], "tick");
  assert.notEqual(win.__apexReportError, prev, "caught-error hook wrapped after a successful load");
});

test("beforeSend scrubs exception values and messages (room/join codes, emails, tokens, hex, base64, URL query/hash)", () => {
  const { beforeSend } = initHooks();
  const hex = "0123456789abcdef0123456789abcdef";
  const b64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdef";
  const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJhcGV4In0.dGVzdHNpZ25hdHVyZXZhbHVl";
  const ev = beforeSend({
    message: "contact user@example.com room code 7H3K9P2Q see https://brycejmurrin.github.io/f1-game/?room=7H3K9P2Q#x token=" + hex,
    exception: { values: [{ type: "Error", value: "join code 9K2M4P6R email user@example.com bearer " + jwt + " secret " + b64 }] },
  });
  assert.equal(ev.message, "contact [email] room code [code] see https://brycejmurrin.github.io/f1-game/ token=[code]");
  assert.equal(ev.exception.values[0].type, "Error");
  assert.equal(ev.exception.values[0].value, "join code [code] email [email] bearer [token] secret [token]");
});

test("beforeSend scrubs stack-frame vars and context", () => {
  const { beforeSend } = initHooks();
  const ev = beforeSend({
    exception: {
      values: [{
        type: "TypeError",
        value: "failed",
        stacktrace: {
          frames: [{
            filename: "https://brycejmurrin.github.io/f1-game/js/core/log.js?v=abc#cell",
            vars: { room: "room code 7H3K9P2Q", email: "user@example.com", ok: 1 },
            context_line: "say('room code 7H3K9P2Q')",
            pre_context: ["const email = 'user@example.com';"],
            post_context: ["open('https://brycejmurrin.github.io/f1-game/?join=7H3K9P2Q')"],
          }],
        },
      }],
    },
  });
  const f = ev.exception.values[0].stacktrace.frames[0];
  assert.equal(f.filename, "https://brycejmurrin.github.io/f1-game/js/core/log.js");
  assert.equal(f.vars.room, "room code [code]");
  assert.equal(f.vars.email, "[email]");
  assert.equal(f.vars.ok, 1);
  assert.equal(f.context_line, "say('room code [code]')");
  assert.deepEqual(f.pre_context, ["const email = '[email]';"]);
  assert.deepEqual(f.post_context, ["open('https://brycejmurrin.github.io/f1-game/')"]);
});

test("ring-buffer detail from __apexReportError is scrubbed before it is sent", () => {
  const { calls } = initHooks({
    errors: [{ t: 1, kind: "error", msg: "Caught @ tick: room code 7H3K9P2Q from user@example.com", detail: "stack at https://brycejmurrin.github.io/f1-game/?room=7H3K9P2Q#secret token=abcdefabcdefabcdefabcdefabcdefab" }],
  });
  assert.deepEqual(calls.messages, ["[pre-load] Caught @ tick: room code [code] from [email]"]);
  assert.equal(calls.extras.detail, "stack at https://brycejmurrin.github.io/f1-game/ token=[code]");
});

test("beforeBreadcrumb strips query and hash from any URL-like field, not only data.from and data.to", () => {
  const { beforeBreadcrumb } = initHooks();
  const crumb = beforeBreadcrumb({
    category: "navigation",
    message: "https://brycejmurrin.github.io/f1-game/?room=7H3K9P2Q#x",
    data: {
      url: "https://brycejmurrin.github.io/f1-game/index.html?code=7H3K9P2Q",
      href: "/f1-game/?join=7H3K9P2Q#frag",
      from: "/f1-game/?room=a#x",
      to: "/f1-game/?room=b#y",
      nested: { redirect: "https://brycejmurrin.github.io/f1-game/?token=abc#z" },
      label: "title",
    },
  });
  assert.equal(crumb.message, "https://brycejmurrin.github.io/f1-game/");
  assert.equal(crumb.data.url, "https://brycejmurrin.github.io/f1-game/index.html");
  assert.equal(crumb.data.href, "https://brycejmurrin.github.io/f1-game/");
  assert.equal(crumb.data.from, "https://brycejmurrin.github.io/f1-game/");
  assert.equal(crumb.data.to, "https://brycejmurrin.github.io/f1-game/");
  assert.equal(crumb.data.nested.redirect, "https://brycejmurrin.github.io/f1-game/");
  assert.equal(crumb.data.label, "title");
});

test("scrubString redacts lobby (code …) room labels from NetLobby strings", () => {
  const { beforeSend } = initHooks();
  assert.equal(
    beforeSend({ message: "Waiting for them to join… (code 7H3K9P2Q)" }).message,
    "Waiting for them to join… (code [code])",
  );
  assert.equal(
    beforeSend({ message: "Still open (code 9K2M4P6R)" }).message,
    "Still open (code [code])",
  );
});

test("scrubString redacts APEX1.s/z/p base64url invite bodies", () => {
  const { beforeSend } = initHooks();
  assert.equal(
    beforeSend({ message: "paste APEX1.s.abc_def-ghijklmnopqrstuvwxyz" }).message,
    "paste APEX1.[invite]",
  );
  assert.equal(
    beforeSend({ message: "wrap (APEX1.z.body_with_underscores-and-dashes)." }).message,
    "wrap (APEX1.[invite]).",
  );
});

test("scrubString redacts #ghost= and #track= hash payloads in free text", () => {
  const { beforeSend } = initHooks();
  assert.equal(beforeSend({ message: "load failed #ghost=deadbeef01234567 ok" }).message, "load failed #ghost=[redacted] ok");
  assert.equal(beforeSend({ message: "picked #track=MonzaSecret2024 next" }).message, "picked #track=[redacted] next");
});

test("beforeBreadcrumb scrubs codes and tokens, not only URL query/hash", () => {
  const { beforeBreadcrumb, beforeSend } = initHooks();
  const crumb = beforeBreadcrumb({
    category: "ui",
    message: "user@example.com (code 7H3K9P2Q)",
    data: { invite: "APEX1.s.abc_def-ghijkl", note: "see #ghost=deadbeef and #track=Monza" },
  });
  assert.equal(crumb.message, "[email] (code [code])");
  assert.equal(crumb.data.invite, "APEX1.[invite]");
  assert.equal(crumb.data.note, "see #ghost=[redacted] and #track=[redacted]");
  const ev = beforeSend({
    breadcrumbs: [{ message: "join (code 9K2M4P6R)", data: { token: "APEX1.p.longbody_base64url-fragment" } }],
  });
  assert.equal(ev.breadcrumbs[0].message, "join (code [code])");
  assert.equal(ev.breadcrumbs[0].data.token, "APEX1.[invite]");
});

test("a thrown S.init leaves the overlay reporter in place", () => {
  const { win, appended } = run({ hostname: "brycejmurrin.github.io" });
  const prev = win.__apexReportError;
  win.Sentry = {
    init() { throw new Error("sentry init failed"); },
  };
  assert.doesNotThrow(() => appended[0].onload());
  assert.equal(win.__apexReportError, prev);
});

test("a failed SRI or network load (onerror) is silent and leaves the overlay reporter in place", () => {
  const { win, appended } = run({ hostname: "brycejmurrin.github.io" });
  const prev = win.__apexReportError;
  assert.equal(typeof appended[0].onerror, "function");
  assert.doesNotThrow(() => appended[0].onerror(new Event("error")));
  assert.equal(win.Sentry, undefined);
  assert.equal(win.__apexReportError, prev, "a failed load must not wrap the overlay hook");
  const err = new Error("tick failed");
  assert.equal(win.__apexReportError("tick", err), "prev-result");
  assert.deepEqual(win.__prevCalls, [["tick", err]]);
});

// ── SETTINGS > SEND ERROR REPORTS (#16218) ──────────────────────────────────
const HOST = "brycejmurrin.github.io", KEY = "apex26.errorReports";

test("the off switch: OFF adds no Sentry script; ON, missing or unreadable still does", () => {
  assert.equal(run({ hostname: HOST, disk: { [KEY]: "off" } }).appended.length, 0, "OFF");
  assert.equal(run({ hostname: HOST, disk: { [KEY]: "on" } }).appended.length, 1, "ON");
  assert.equal(run({ hostname: HOST }).appended.length, 1, "missing");
  assert.equal(run({ hostname: HOST, storageThrows: true }).appended.length, 1, "unreadable");
});

test("switching OFF after the SDK loaded drops every event; before it initialised, init never runs", () => {
  const { beforeSend, disk } = initHooks({ disk: {} });
  assert.equal(beforeSend({ message: "boom" }).message, "boom");
  disk[KEY] = "off";
  assert.equal(beforeSend({ message: "boom" }), null);
  disk[KEY] = "on";
  assert.equal(beforeSend({ message: "boom" }).message, "boom");

  const late = run({ hostname: HOST });
  const calls = fakeSentry(late.win);
  late.disk[KEY] = "off";
  late.appended[0].onload();
  assert.equal(calls.init, null);
  assert.deepEqual(calls.messages, [], "no replay of the boot ring");
});

test("errors only: no session ping, no dropped-event reports", () => {
  const { init } = initHooks().calls;
  const kept = init.integrations([{ name: "GlobalHandlers" }, { name: "BrowserSession" }, { name: "Dedupe" }]);
  assert.deepEqual(Array.from(kept, (i) => i.name), ["GlobalHandlers", "Dedupe"]);
  assert.equal(init.sendClientReports, false);
  // The name filtered above is the pinned bundle's own.
  assert.ok(fs.readFileSync(BUNDLE, "utf8").includes("name:`BrowserSession`"));
});

function mountRow({ hostname = "localhost", disk = {}, saves = true } = {}) {
  const el = (tag) => ({ tag, style: {}, attrs: {}, kids: [], setAttribute(k, v) { this.attrs[k] = v; }, appendChild(c) { this.kids.push(c); } });
  const seen = { after: null, wired: null, writes: [], removed: [] };
  const door = { after: (n) => { seen.after = n; } };
  const page = {
    byId: { "pm-open-credits": door },
    createElement: el,
    globals: {
      SettingRow: {
        build: (id, label, values, opts) => {
          const gone = (name) => ({ remove: () => seen.removed.push(name) });
          return { row: { id, label, values, opts }, control: el("input"), prev: gone("prev"), next: gone("next") };
        },
        wire: (row, opts) => { seen.wired = { row, ...opts }; },
      },
      SettingsNav: { lazy: (fn) => fn() },
      GameStore: { store: { rawSet: (k, v) => { seen.writes.push([k, v]); if (saves) disk["apex26." + k] = v; return saves; } } },
    },
  };
  const r = run({ hostname, disk, page });
  r.listeners.DOMContentLoaded();
  return { ...r, ...seen };
}

test("the row sits beside ABOUT & CREDITS, shows the stored state and names Sentry", () => {
  const { after, wired, writes, removed, disk } = mountRow({ disk: { [KEY]: "off" } });
  const [row, note] = after.kids;
  assert.equal(row.label, "SEND ERROR REPORTS");
  assert.deepEqual(Array.from(row.values, (v) => v[0]), ["on", "off"]);
  assert.ok(note.textContent.includes("Sentry"));
  assert.ok(note.textContent.includes("ON may wait for the next start"));
  assert.equal(note.attrs["data-help"], "keep", "HELP TEXT: HIDE keeps the disclosure");
  assert.equal(wired.row, row);
  assert.equal(row.opts.cycleButton, true);
  assert.deepEqual(removed, ["prev", "next"], "one tap toggles; the list's buttons stay doors only");
  assert.equal(wired.read(), "off");
  wired.write("on");
  assert.deepEqual(writes, [["errorReports", "on"]]);
  assert.equal(disk[KEY], "on");
  assert.equal(wired.read(), "on");
  assert.equal(mountRow().wired.read(), "on", "unset shows ON");
});

test("a choice the store cannot save still holds for this session", () => {
  const r = mountRow({ hostname: HOST, saves: false });
  const calls = fakeSentry(r.win);
  r.appended[0].onload();
  r.wired.write("off");
  assert.equal(r.wired.read(), "off");
  assert.equal(calls.init.beforeSend({ message: "boom" }), null);
});
