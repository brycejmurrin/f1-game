// #14975 (C5, D1, D2, D5, E1): the service worker's quiet lines. Each test here
// runs the real sw.js in a VM on the DEPLOYED host name, and goes red when the one
// condition it names is dropped; before it, every unit file stayed green.
// Timers never run by themselves: a test fires the deadline it means, by the
// length sw.js declares, so no result depends on how busy the box is.
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";

const read = (rel) => readFileSync(new URL("../../" + rel, import.meta.url), "utf8");
const SW_SOURCE = read("sw.js");
const INDEX = read("index.html");
const ORIGIN = "https://apex.test";
const key = (r) => new URL(typeof r === "string" ? r : r.url, `${ORIGIN}/`).href;
const constMs = (name) => {
  const ms = Number(new RegExp(`const ${name} = (\\d+);`).exec(SW_SOURCE)?.[1]);
  if (!Number.isFinite(ms)) throw new Error(`sw.js no longer declares \`const ${name} = <ms>;\`: update this test`);
  return ms;
};
const NAV_RACE_MS = constMs("NAV_RACE_MS");
const SHELL_RACE_MS = constMs("SHELL_RACE_MS");
const OPTIONAL_ASSET_MS = constMs("OPTIONAL_ASSET_MS");
const flush = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };

// `seed` is { cacheName: { path: Response } }.
function harness({ fetchImpl, seed = {}, onLine = true }) {
  const listeners = new Map(), timers = new Map(), fetched = [];
  let nextTimer = 1;
  const stores = new Map(Object.entries(seed).map(([name, entries]) =>
    [name, new Map(Object.entries(entries).map(([k, v]) => [key(k), v]))]));
  const get = (name, r) => { const hit = stores.get(name)?.get(key(r)); return hit && hit.clone(); };
  const caches = {
    async open(name) {
      if (!stores.has(name)) stores.set(name, new Map());
      return {
        async put(r, res) { stores.get(name).set(key(r), res.clone()); },
        async match(r) { return get(name, r); },
        async keys() { return [...stores.get(name).keys()].map((k) => new Request(k)); },
        async delete(r) { return stores.get(name).delete(key(r)); },
      };
    },
    async match(r, o) {
      for (const n of o && o.cacheName != null ? [o.cacheName] : [...stores.keys()]) {
        const hit = get(n, r);
        if (hit) return hit;
      }
    },
    async keys() { return [...stores.keys()]; },
    async has(name) { return stores.has(name); },
    async delete(name) { return stores.delete(name); },
  };
  const ctx = vm.createContext({
    URL, AbortController, Request, Response, crypto: webcrypto, caches,
    fetch: (r, init) => { fetched.push(key(r)); return fetchImpl(new URL(key(r)), init); },
    self: { location: { origin: ORIGIN, hostname: "apex.test", href: `${ORIGIN}/sw.js?v=321` }, clients: { async claim() {} },
      addEventListener(t, l) { listeners.set(t, l); }, skipWaiting() {} },
    setTimeout: (cb, ms) => { timers.set(nextTimer, { cb, ms }); return nextTimer++; },
    clearTimeout: (id) => { timers.delete(id); },
    navigator: { onLine },
  });
  vm.runInContext(SW_SOURCE, ctx, { filename: absSrc("sw.js") });
  return {
    stores, fetched,
    // Expire every armed timer of this length; returns how many there were.
    fire(ms) {
      const due = [...timers].filter(([, t]) => t.ms === ms);
      for (const [id, t] of due) { timers.delete(id); t.cb(); }
      return due.length;
    },
    async install() {
      const lifetimes = [];
      listeners.get("install")({ waitUntil(p) { lifetimes.push(p); } });
      await Promise.all(lifetimes);
    },
    // `answer` is undefined when the worker left the request to the browser.
    request(url, mode = "cors") {
      const out = { answer: undefined, lifetimes: [], settled: false };
      listeners.get("fetch")({
        request: { method: "GET", mode, url: key(url), headers: new Headers() },
        respondWith(p) { out.answer = Promise.resolve(p); out.answer.then(() => { out.settled = true; }, () => { out.settled = true; }); },
        waitUntil(p) { out.lifetimes.push(p); },
      });
      return out;
    },
  };
}

// The deploy's answers for an install: this build's shell and version.json, any other file a plain 200.
const installAnswer = (url, shell) => {
  if (url.pathname === "/version.json") return new Response('{"build":321}');
  if (url.pathname === "/index.html") return new Response(shell);
  return new Response("asset");
};
const TINY_SHELL = '<meta name="apex-build" content="321"><script src="js/game.js?v=321"></script>';

// ── C5: a connection lost while install revalidates a runtime file ──────────
for (const [mode, how] of [["reject", "drops"], ["stall", "hangs to its deadline"]]) {
  test(`C5: install keeps a runtime copy when its revalidation ${how} (#14975)`, async () => {
    let asked = 0, expired = 0;
    const h = harness({
      seed: { "apex26-320": {
        __apex_install_settled__: new Response("settled"),
        "assets/sfx/legacy.mp3": new Response("the old copy", { headers: { ETag: '"e"' } }),
      } },
      fetchImpl: async (url, init) => {
        if (url.pathname !== "/assets/sfx/legacy.mp3") return installAnswer(url, TINY_SHELL);
        asked++;
        assert.equal(init.headers["If-None-Match"], '"e"', "a conditional request");
        if (mode === "reject") throw new TypeError("connection lost");
        setImmediate(() => { expired += h.fire(OPTIONAL_ASSET_MS); });
        return new Promise(() => {});
      },
    });
    await h.install();
    assert.equal(asked, 1, "the copy was revalidated");
    if (mode === "stall") assert.equal(expired, 1, "the idle deadline ended the wait");
    const kept = h.stores.get("apex26-321").get(`${ORIGIN}/assets/sfx/legacy.mp3`);
    assert.ok(kept, "no answer is not a removal: the new generation keeps the file");
    assert.equal(await kept.text(), "the old copy");
  });
}

// ── D1: a slow link to a page that is not the game ──────────────────────────
const GAME = "the game shell";
function slowPage(page) {
  let release;
  const h = harness({
    seed: { "apex26-321": { "index.html": new Response(GAME) } },
    fetchImpl: (url) => url.pathname === "/version.json" ? Promise.resolve(new Response('{"build":321}'))
      : new Promise((resolve) => { release = (body) => resolve(new Response(body)); }),
  });
  return { h, nav: h.request(page, "navigate"), release: (body) => release(body) };
}
for (const page of ["controller.html", "bench.html", "controller.html?room=AB12"]) {
  test(`D1: ${page} on a slow link never becomes the game, at either deadline (#14975)`, async () => {
    const { h, nav, release } = slowPage(page);
    await flush();
    h.fire(SHELL_RACE_MS);
    await flush();
    assert.equal(nav.settled, false, "the shell's short grace period is not this page's");
    assert.equal(h.fire(NAV_RACE_MS), 1, "the page waits on the navigation deadline");
    await flush();
    assert.equal(nav.settled, false, "past the deadline it still waits for its own answer");
    release("its own page");
    assert.equal(await (await nav.answer).text(), "its own page");
  });
}

test("D1 control: the game's own address does take the cached shell at the short deadline (#14975)", async () => {
  const { h, nav } = slowPage("./");
  await flush();
  assert.equal(nav.settled, false);
  assert.equal(h.fire(SHELL_RACE_MS), 1);
  assert.equal(await (await nav.answer).text(), GAME);
});

// ── D2: version.json hangs while the phone is online ────────────────────────
test("D2: an online version.json that hangs is an error, never the cached old build (#14975)", async () => {
  const h = harness({
    seed: { "apex26-321": { "version.json": new Response('{"build":321}'), "index.html": new Response(GAME) } },
    fetchImpl: () => new Promise(() => {}),
  });
  const read = h.request("version.json?_=1");
  await flush();
  assert.equal(read.settled, false, "waiting on the network");
  assert.equal(h.fire(NAV_RACE_MS), 1, "the read has a deadline");
  assert.equal((await read.answer).type, "error", "the shell guard must not take the cached build for the live one");
});

// ── D5: another site's data, on the deployed host ───────────────────────────
test("D5: the deployed worker leaves cross-origin requests to the browser (#14975)", async () => {
  const h = harness({ seed: { "apex26-321": {} }, fetchImpl: async (url) => installAnswer(url, TINY_SHELL) });
  for (const url of ["https://api.jolpi.ca/ergast/f1/current.json", "https://api.openf1.org/v1/sessions?year=2026"]) {
    const ev = h.request(url);
    await Promise.all([ev.answer, ...ev.lifetimes]);
    assert.equal(ev.answer, undefined, `${url} is not answered by the worker`);
  }
  await flush();
  assert.deepEqual(h.fetched, [], "nor fetched by it");
  const held = [...h.stores.values()].flatMap((s) => [...s.keys()]);
  assert.deepEqual(held.filter((k) => !k.startsWith(ORIGIN)), [], "nor cached by it");
  assert.ok(h.request("assets/sfx/legacy.mp3").answer, "control: the same worker does answer its own origin");
});

// ── E1: the files no tag names ──────────────────────────────────────────────
// Both lists come from the code that loads the files, not from sw.js.
const filesUnder = (dir, ext) => readdirSync(new URL("../../" + dir, import.meta.url), { recursive: true })
  .map(String).filter((f) => f.endsWith(ext)).map((f) => path.posix.join(dir, f.split(path.sep).join("/")));

function threeFiles() {
  const imports = JSON.parse(/<script type="importmap">([\s\S]*?)<\/script>/.exec(INDEX)[1]).imports;
  const queue = [], seen = new Set();
  for (const f of filesUnder("js/render/three", ".js")) {
    for (const [, spec] of read(f).matchAll(/\bimport\("(three[^"]*)"\)/g)) {
      assert.ok(imports[spec], `${f} imports "${spec}", which the importmap does not name`);
      queue.push(path.posix.normalize(imports[spec]));
    }
  }
  while (queue.length) {
    const f = queue.pop();
    if (seen.has(f)) continue;
    seen.add(f);
    for (const [, rel] of read(f).matchAll(/\bfrom\s*["'](\.[^"']+)["']/g)) queue.push(path.posix.join(path.posix.dirname(f), rel));
  }
  return [...seen].sort();
}
function fontFiles() {
  const out = new Set();
  for (const f of filesUnder("css", ".css")) {
    for (const [block] of read(f).matchAll(/@font-face\s*\{[^}]*\}/g)) {
      for (const [, url] of block.matchAll(/url\(\s*["']?([^"')?#]+)/g)) out.add(path.posix.join(path.posix.dirname(f), url));
    }
  }
  return [...out].sort();
}

test("E1: install stores the default renderer's three.js library and every game font (#14975)", async () => {
  const three = threeFiles(), fonts = fontFiles();
  assert.ok(three.length >= 3, `three.js files found: ${three}`);
  assert.ok(fonts.length >= 7, `fonts found: ${fonts}`);
  for (const f of [...three, ...fonts]) assert.ok(existsSync(new URL("../../" + f, import.meta.url)), `${f} exists`);
  // The shipped shell, so a file its own tags preload counts as stored too.
  const shell = INDEX.replace(/(<meta name="apex-build" content=")[^"]*/, "$1321");
  const h = harness({ fetchImpl: async (url) => installAnswer(url, shell) });
  await h.install();
  const cache = h.stores.get("apex26-321");
  assert.deepEqual([...three, ...fonts].filter((f) => !cache.has(`${ORIGIN}/${f}`)), [], "missing from the offline copy");
});
