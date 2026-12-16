// #12418 M1: a navigation is fetched with redirect "manual", so a server redirect comes back as an
// opaqueredirect (type "opaqueredirect", status 0, ok false). sw.js used to treat it as a failure and
// answer with the precached index.html, so the redirect was never followed.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";

const SW_SOURCE = await readFile(new URL("../../sw.js", import.meta.url), "utf8");
const ORIGIN = "https://apex.test";
const key = (v) => (typeof v === "string" ? new URL(v, `${ORIGIN}/`).href : v.url);
const NAV_RACE_MS = Number(/const NAV_RACE_MS = (\d+);/.exec(SW_SOURCE)?.[1]);
const SHELL_RACE_MS = Number(/const SHELL_RACE_MS = (\d+);/.exec(SW_SOURCE)?.[1]);
if (!Number.isFinite(NAV_RACE_MS)) throw new Error("sw.js no longer declares `const NAV_RACE_MS = <ms>;` — update this shim");

// A Response cannot be constructed with type "opaqueredirect"; the handler reads only these fields.
const opaqueRedirect = () => ({ type: "opaqueredirect", status: 0, ok: false, clone() { return opaqueRedirect(); } });

function harness({ fetchImpl, raceLost }) {
  const listeners = new Map();
  const store = new Map([[key("index.html"), new Response("the game shell")]]);
  const caches = {
    async open() { return { async put(r, res) { store.set(key(r), res.clone()); }, async match(r) { return store.get(key(r))?.clone(); } }; },
    async match(r) { return store.get(key(r))?.clone(); },
    async keys() { return ["apex26-321"]; },
    async delete() { return true; },
  };
  const ctx = vm.createContext({
    URL, AbortController, Request, Response, caches, fetch: fetchImpl,
    self: { location: { origin: ORIGIN, hostname: "apex.test", href: `${ORIGIN}/sw.js?v=321` }, clients: { async claim() {} },
      addEventListener(t, l) { listeners.set(t, l); }, skipWaiting() {} },
    // raceLost: both navigation races expire at once, so the cache fallback path runs.
    setTimeout: (cb, ms, ...a) => (raceLost && (ms === NAV_RACE_MS || ms === SHELL_RACE_MS)
      ? (queueMicrotask(() => cb(...a)), 1) : setTimeout(cb, ms, ...a)),
    clearTimeout,
    navigator: { onLine: true },
  });
  vm.runInContext(SW_SOURCE, ctx, { filename: absSrc("sw.js") });
  return (path) => {
    let p;
    listeners.get("fetch")({ request: { method: "GET", mode: "navigate", redirect: "manual", url: `${ORIGIN}${path}` },
      respondWith(x) { p = Promise.resolve(x); }, waitUntil() {} });
    return p;
  };
}

const fetchNav = (navReply) => (r) => {
  const url = typeof r === "string" ? r : r.url;
  if (url.endsWith("version.json")) return Promise.resolve(new Response('{"build":321}'));
  return navReply();
};

test("a navigation's opaqueredirect is passed through, not replaced by the cached shell", async () => {
  for (const path of ["/", "/index.html", "/f1-game", "/?b=999999"]) {
    const nav = harness({ fetchImpl: fetchNav(async () => opaqueRedirect()) });
    const res = await nav(path);
    assert.equal(res.type, "opaqueredirect", path);
  }
});

test("an opaqueredirect that arrives after the shell race still wins over the cached shell", async () => {
  let release;
  const nav = harness({ raceLost: true, fetchImpl: fetchNav(() => new Promise((r) => { release = r; })) });
  const p = nav("/");
  // The cache lookup is still answering when the redirect lands; the redirect must win the race.
  release(opaqueRedirect());
  const res = await p;
  assert.equal(res.type, "opaqueredirect");
});

test("a non-ok navigation reply still falls back to the cached shell", async () => {
  const nav = harness({ fetchImpl: fetchNav(async () => new Response("down", { status: 503 })) });
  assert.equal(await (await nav("/")).text(), "the game shell");
});
