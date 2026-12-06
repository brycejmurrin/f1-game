// sentry-shell — the shell's Sentry error reporter (index.html inline script) stays
// production-only, tiny, privacy-bounded and CSP-allowed. The script runs here in a node:vm
// sandbox against a fake window/document; no network, no browser.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { inlineScriptRegions, cspFor } from "../../tools/gen/gen-shell.mjs";
import { ROOT } from "../helpers/root.mjs";

const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
const body = [...inlineScriptRegions(html)].map((r) => r.body).find((b) => b.includes("SENTRY ERROR REPORTING"));

function run({ hostname, readyState = "complete", metas = {} } = {}) {
  const appended = [];
  const listeners = {};
  const win = {
    __apexErrors: [{ t: 1, kind: "error", msg: "boom before sdk", detail: "stack" }],
    __apexReportError: (where, err) => { win.__prevCalls.push([where, err]); return "prev-result"; },
    __prevCalls: [],
    addEventListener: (n, f) => { listeners[n] = f; },
    requestIdleCallback: (f) => f(),
  };
  const document = {
    readyState,
    head: { appendChild: (el) => { appended.push(el); } },
    createElement: () => ({}),
    querySelector: (sel) => { const m = /name=([^\]]+)\]/.exec(sel); return m && metas[m[1]] ? { content: metas[m[1]] } : null; },
  };
  const ctx = vm.createContext({
    window: win, document, location: { hostname, origin: `https://${hostname}`, href: `https://${hostname}/f1-game/?room=abc#secret` },
    URL, requestIdleCallback: win.requestIdleCallback, setTimeout: (f) => f(), Date, String, Error,
  });
  vm.runInContext(body, ctx, { filename: path.join(ROOT, "index.html") });
  return { win, appended, listeners };
}

function fakeSentry(win) {
  const calls = { init: null, messages: [], exceptions: [], tags: {} };
  win.Sentry = {
    init: (o) => { calls.init = o; },
    setTag: (k, v) => { calls.tags[k] = v; },
    withScope: (fn) => fn({ setLevel() {}, setTag(k, v) { calls.tags[k] = v; }, setExtra() {} }),
    captureMessage: (m) => calls.messages.push(m),
    captureException: (e) => calls.exceptions.push(e),
  };
  return calls;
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
  assert.equal(run({ hostname: "brycejmurrin.github.io" }).appended.length, 1, "already-loaded page injects at idle");
});

test("init config: low-risk defaults, release from apex-sha, no PII, URLs stripped", () => {
  const { win, appended } = run({ hostname: "brycejmurrin.github.io", metas: { "apex-sha": "1f1a070c267281d9c2ae14c34905c938afc597ab", "apex-build": "1700" } });
  const calls = fakeSentry(win);
  const prevReport = win.__apexReportError;
  appended[0].onload();
  const o = calls.init;
  const dsn = new URL(o.dsn);
  assert.equal(dsn.protocol, "https:");
  assert.equal(dsn.host.split(".").slice(-4).join("."), "ingest.us.sentry.io");
  assert.equal(dsn.password, "", "a public client key only: no secret half");
  assert.equal(o.environment, "production");
  assert.equal(o.release, "apex26@1f1a070");
  assert.equal(o.tracesSampleRate, 0);
  assert.equal(o.sendDefaultPii, false);
  assert.equal(o.replaysSessionSampleRate, undefined);
  assert.equal(o.replaysOnErrorSampleRate, undefined);
  assert.equal(calls.tags["apex.build"], "1700");
  assert.equal(o.beforeBreadcrumb({ category: "fetch" }), null);
  assert.equal(o.beforeBreadcrumb({ category: "console" }), null);
  const nav = o.beforeBreadcrumb({ category: "navigation", data: { from: "/f1-game/?room=a#x", to: "/f1-game/?room=b#y" } });
  assert.equal(nav.data.from, "https://brycejmurrin.github.io/f1-game/");
  const ev = o.beforeSend({ request: { url: "https://brycejmurrin.github.io/f1-game/?room=abc#secret", headers: { Referer: "x" }, cookies: "c", query_string: "room=abc" } });
  assert.equal(ev.request.url, "https://brycejmurrin.github.io/f1-game/");
  assert.equal(ev.request.headers, undefined);
  assert.equal(ev.request.cookies, undefined);
  assert.equal(ev.request.query_string, undefined);
  assert.notEqual(win.__apexReportError, prevReport, "caught-error hook wrapped");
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
  appended[0].onload();
  assert.deepEqual(calls.messages, ["[pre-load] boom before sdk"]);
  const err = new Error("tick failed");
  assert.equal(win.__apexReportError("tick", err), "prev-result", "the original overlay reporter still runs and returns");
  assert.deepEqual(prevCalls, [["tick", err]]);
  assert.equal(calls.exceptions[0], err);
  assert.equal(calls.tags["apex.where"], "tick");
});

test("a missing SDK (blocked, offline, SRI mismatch) is silent", () => {
  const { win, appended } = run({ hostname: "brycejmurrin.github.io" });
  assert.doesNotThrow(() => appended[0].onload());
  assert.equal(win.Sentry, undefined);
});
