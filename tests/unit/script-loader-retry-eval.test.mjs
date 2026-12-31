/* script-loader-retry-eval.test.mjs — #3295: a strict load that evaluates the
 * first classic script then fails the second must not re-append the first on a
 * fresh ScriptLoader retry (empty opts.loaded). Re-inserting redeclares
 * top-level const and leaves the career door on could-not-load until reload.
 *
 * Run: node --test tests/unit/script-loader-retry-eval.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import * as espree from "espree";
import * as eslintScope from "eslint-scope";
import { fnSource } from "../helpers/fn-source.mjs";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { absSrc } from "../helpers/abs-src.mjs";

const loader = readFileSync(new URL("../../js/core/script-loader.js", import.meta.url), "utf8");

function rig({ failOn } = {}) {
  const appended = [];
  const ctx = vm.createContext({
    ApexRoster: { DEFERRED_EDGES: [] },
    window: { __APEX_BUILD: "t", setTimeout, clearTimeout },
    Log: { warn() {} },
    UpdateCheck: { prepareLazyLoad: async () => true, blocksLazyLoad: () => false },
    document: {
      createElement: () => ({ dataset: {}, remove() { this.removed = true; } }),
      head: {
        appendChild(el) {
          appended.push(el);
          queueMicrotask(() => {
            if (failOn && el.src && el.src.indexOf(failOn) !== -1) el.onerror();
            else el.onload();
          });
        },
      },
    },
  });
  vm.runInContext(loader + "\nthis.ScriptLoader = ScriptLoader;", ctx, { filename: absSrc("js/core/script-loader.js") });
  const flush = () => new Promise((r) => setImmediate(r));
  return { ctx, appended, flush };
}

test("a load event without the required global leaves no failed script behind on retry", async () => {
  const { ctx, appended } = rig();
  const { load } = ctx.ScriptLoader.create();
  const files = ["js/camera/flyby-seq.js"];
  const opts = { strict: true, loaded: new Set(), ready: () => !!ctx.FlybySeq };
  for (let i = 0; i < 8; i++) assert.equal(await load(files, [], opts), false);
  ctx.FlybySeq = {};
  assert.equal(await load(files, [], opts), true);
  assert.equal(appended.length, 9);
  assert.deepEqual(appended.filter(el => !el.removed), [appended[8]], "only the successful script remains");
});

test("retry after a sibling failure does not re-inject a script that already evaluated", async () => {
  // Career UI: create().load → fail → _load = null → create().load again with
  // no opts.loaded. First file already ran; only the failed sibling is fetched.
  const r = rig({ failOn: "b.js" });
  const first = r.ctx.ScriptLoader.create().load(["a.js", "b.js"], [], { strict: true });
  assert.equal(await first, false, "first attempt fails on b.js");
  await r.flush();
  const afterFail = r.appended.map((el) => el.src);
  assert.deepEqual(afterFail, ["a.js?v=t", "b.js?v=t"], "both files were attempted once");

  const second = r.ctx.ScriptLoader.create().load(["a.js", "b.js"], [], { strict: true });
  assert.equal(await second, false, "retry still fails while b.js errors");
  await r.flush();
  const srcs = r.appended.map((el) => el.src);
  assert.deepEqual(srcs, ["a.js?v=t", "b.js?v=t", "b.js?v=t"],
    "a.js is not appended again; only b.js is re-fetched");
});

test("a healthy retry after the failed sibling recovers still skips the evaluated file", async () => {
  const appended = [];
  let failB = true;
  const ctx = vm.createContext({
    ApexRoster: { DEFERRED_EDGES: [] },
    window: { __APEX_BUILD: "t", setTimeout, clearTimeout },
    Log: { warn() {} },
    UpdateCheck: { prepareLazyLoad: async () => true, blocksLazyLoad: () => false },
    document: {
      createElement: () => ({ dataset: {}, remove() {} }),
      head: {
        appendChild(el) {
          appended.push(el);
          queueMicrotask(() => {
            if (failB && el.src && el.src.indexOf("b.js") !== -1) el.onerror();
            else el.onload();
          });
        },
      },
    },
  });
  vm.runInContext(loader + "\nthis.ScriptLoader = ScriptLoader;", ctx, { filename: absSrc("js/core/script-loader.js") });
  assert.equal(await ctx.ScriptLoader.create().load(["a.js", "b.js"], [], { strict: true }), false);
  failB = false;
  assert.equal(await ctx.ScriptLoader.create().load(["a.js", "b.js"], [], { strict: true }), true);
  assert.deepEqual(appended.map((el) => el.src), ["a.js?v=t", "b.js?v=t", "b.js?v=t"],
    "recovery injects only the file that had not evaluated");
});

test("concurrent strict loads insert one classic script and both await it", async () => {
  const appended = [];
  let finish;
  const ctx = vm.createContext({
    ApexRoster: { DEFERRED_EDGES: [] },
    window: { __APEX_BUILD: "t", setTimeout, clearTimeout },
    UpdateCheck: { prepareLazyLoad: async () => true, blocksLazyLoad: () => false },
    document: {
      createElement: () => ({ dataset: {}, remove() {} }),
      head: { appendChild(el) { appended.push(el); finish = () => el.onload(); } },
    },
  });
  vm.runInContext(loader + "\nthis.ScriptLoader = ScriptLoader;", ctx, { filename: absSrc("js/core/script-loader.js") });
  const first = ctx.ScriptLoader.create().load(["js/net/qr.js"], [], { strict: true });
  const second = ctx.ScriptLoader.create().load(["js/net/qr.js"], [], { strict: true });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(appended.length, 1, "a second strict caller must not redeclare NetQr");
  finish();
  assert.deepEqual(await Promise.all([first, second]), [true, true]);
  assert.equal(appended.length, 1);
});

// Manually dispatched browser events make policy/event ordering observable without
// wall-clock sleeps. Each rig owns one tab's evaluation registry.
function lifecycleRig() {
  const scripts = [], links = [], timers = new Map();
  let nextTimer = 0;
  const ctx = vm.createContext({
    ApexRoster: { DEFERRED_EDGES: [] }, Log: { warn() {} },
    window: { __APEX_BUILD: 'life', setTimeout(fn) { timers.set(++nextTimer, fn); return nextTimer; }, clearTimeout(id) { timers.delete(id); } },
    document: {
      createElement: tag => ({ tag, dataset: {}, remove() {} }),
      head: { appendChild(el) { (el.tag === 'script' ? scripts : links).push(el); } },
    },
  });
  vm.runInContext(loader + '\nthis.ScriptLoader = ScriptLoader;', ctx);
  return { api: ctx.ScriptLoader, scripts, links, timers, flush: () => new Promise(r => setImmediate(r)) };
}

test('shared strict insertion retains each caller readiness and partial-success ownership', async () => {
  const r = lifecycleRig(), accepted = new Set(), refused = new Set(), ready = [];
  const a = r.api.create().load(['shared.js'], [], { strict: true, loaded: accepted, ready: src => { ready.push('owner:' + src); return true; } });
  const b = r.api.create().load(['shared.js'], [], { strict: true, loaded: refused, ready: src => { ready.push('waiter:' + src); return false; } });
  await r.flush();
  assert.equal(r.scripts.length, 1);
  r.scripts[0].onload();
  assert.deepEqual(ready, ['owner:shared.js'], 'insertion owner checks readiness inside the load event');
  assert.deepEqual(await Promise.all([a, b]), [true, false]);
  assert.deepEqual(ready, ['owner:shared.js', 'waiter:shared.js']);
  assert.deepEqual([...accepted], ['shared.js']); assert.equal(refused.size, 0);
  assert.equal(r.timers.size, 0, 'shared insertion releases both responsive timers');
});

test('strict failure drains started siblings, retains their success and does not start successors', async () => {
  const r = lifecycleRig(), loaded = new Set(), settled = [];
  let finished = false;
  const p = r.api.create().load(['bad.js', 'good.js', 'dependent.js'], [['good.js', 'dependent.js']],
    { strict: true, loaded, onSettled: src => settled.push(src) }).then(ok => { finished = true; return ok; });
  await r.flush();
  assert.deepEqual(r.scripts.map(s => s.src), ['bad.js?v=life', 'good.js?v=life']);
  r.scripts[0].onerror(); await r.flush();
  assert.equal(finished, false, 'failure waits for already-started sibling');
  r.scripts[1].onload(); assert.equal(await p, false);
  assert.deepEqual([...loaded], ['good.js']); assert.deepEqual(settled, ['good.js']);
  assert.equal(r.scripts.length, 2); assert.equal(r.timers.size, 0);
  const retry = r.api.create().load(['bad.js', 'good.js', 'dependent.js'], [['good.js', 'dependent.js']], { strict: true, loaded });
  await r.flush();
  assert.deepEqual(r.scripts.slice(2).map(s => s.src), ['bad.js?v=life', 'dependent.js?v=life']);
  r.scripts[2].onload(); r.scripts[3].onload(); assert.equal(await retry, true);
  assert.equal(r.timers.size, 0);
});

test('non-strict failed predecessor permits successor while readiness failure does not transient-retry', async () => {
  const r = lifecycleRig(), loaded = new Set(), events = [];
  const p = r.api.create().load(['not-ready.js', 'after.js'], [['not-ready.js', 'after.js']], {
    loaded, ready: src => { events.push(src); return src !== 'not-ready.js'; },
  });
  await r.flush(); r.scripts[0].onload();
  assert.deepEqual(events, ['not-ready.js']);
  assert.equal(r.scripts.length, 1, 'successor is scheduled after the event settles');
  await r.flush();
  assert.deepEqual(r.scripts.map(s => s.src), ['not-ready.js?v=life', 'after.js?v=life']);
  r.scripts[1].onload(); assert.equal(await p, false);
  assert.deepEqual([...loaded], ['after.js']); assert.equal(r.timers.size, 0);
});

// Check lexical authority, not source layout: the graph may call its injected
// attempt function, but cannot quietly reach into the browser or page registry.
function ambientReads(source) {
  const ast = espree.parse(source, { ecmaVersion: 2022, range: true });
  return [...new Set(eslintScope.analyze(ast, { ecmaVersion: 2022 }).globalScope.through.map(ref => ref.identifier.name))];
}

test('graph and browser attempt retain separate lexical authority', () => {
  const graphAllowed = new Set(['Promise', 'Log']);
  const browserAllowed = new Set(['Promise', 'document', 'window', 'SLOW_MS', 'DEADLINE_MS', 'Math', 'Date', 'Log', 'sriFailureTransient']);
  const denied = (source, allowed) => ambientReads(source).filter(name => !allowed.has(name));
  assert.deepEqual(denied(fnSource(loader, 'function runLoadGraph('), graphAllowed), []);
  assert.deepEqual(denied(fnSource(loader, 'function browserAttempt('), browserAllowed), []);
  assert.deepEqual(denied('function graph() { document.head.appendChild(script); }', graphAllowed), ['document', 'script']);
  assert.deepEqual(denied('function attempt() { evaluated.add(src); }', browserAllowed), ['evaluated', 'src']);
});

// #7683 (#7492 P4): an SRI-bearing load that fails for good is fetched ONCE. onerror cannot tell a
// 503 from a hash mismatch, so the loader asks the same URL once; only a transient answer retries.
function sriRig(fetchImpl, { sri = "sha256-" + "A".repeat(43) + "=", deadlineMs } = {}) {
  const appended = [], probes = [];
  const block = { tagName: "SCRIPT", type: "application/json", textContent: JSON.stringify({ "x.js": sri }) };
  const ctx = vm.createContext({
    ApexRoster: { DEFERRED_EDGES: [] }, Log: { warn() {} },
    window: { __APEX_BUILD: "t", setTimeout, clearTimeout },
    UpdateCheck: { prepareLazyLoad: async () => true, blocksLazyLoad: () => false },
    btoa: (s) => Buffer.from(s, "binary").toString("base64"),
    ...(fetchImpl ? { fetch: (href, init) => { probes.push({ href, cache: init && init.cache }); return fetchImpl(href); } } : {}),
    document: {
      getElementById: (id) => (id === "apex-lazy-integrity" ? block : null),
      createElement: () => ({ dataset: {}, remove() {} }),
      head: { appendChild(el) { appended.push(el); queueMicrotask(() => el.onerror()); } },
    },
  });
  if (fetchImpl) ctx.crypto = globalThis.crypto;
  vm.runInContext(loader + "\nthis.ScriptLoader = ScriptLoader;", ctx, { filename: absSrc("js/core/script-loader.js") });
  return { ctx, appended, probes, sri, opts: deadlineMs ? { deadlineMs } : undefined };
}

test("an SRI load that errors with no way to probe is attempted exactly once", async () => {
  const r = sriRig(null);
  assert.equal(await r.ctx.ScriptLoader.create().load(["x.js"], []), false);
  assert.equal(r.appended.length, 1, "no retry ladder for an SRI-bearing permanent failure");
  assert.equal(r.appended[0].integrity, r.sri);
});

test("an SRI load whose URL now serves other bytes (hash mismatch) is attempted exactly once", async () => {
  const r = sriRig(async () => ({ ok: true, status: 200, arrayBuffer: async () => new TextEncoder().encode("new build").buffer }));
  assert.equal(await r.ctx.ScriptLoader.create().load(["x.js"], []), false);
  assert.equal(r.appended.length, 1);
  assert.deepEqual(r.probes, [{ href: "x.js?v=t&probe=1", cache: "no-store" }], "one key-busted probe, past the HTTP and SW caches");
});

test("an SRI load answered 404 is attempted exactly once", async () => {
  const r = sriRig(async () => ({ ok: false, status: 404 }));
  assert.equal(await r.ctx.ScriptLoader.create().load(["x.js"], []), false);
  assert.equal(r.appended.length, 1);
});

test("an SRI load that met a 5xx still runs the retry ladder", async () => {
  const r = sriRig(async () => ({ ok: false, status: 503 }));
  assert.equal(await r.ctx.ScriptLoader.create().load(["x.js"], []), false);
  assert.deepEqual(r.appended.map((el) => el.src), ["x.js?v=t", "x.js?v=t&retry=1", "x.js?v=t&retry=2"],
    "a transient failure keeps its two cache-busted retries");
});

// #16044 V3: for up to ten minutes after a deploy the OLD worker still names this page's own build, so the load was
// allowed, the new build's bytes missed their pin, and nothing asked version.json: "CHECK CONNECTION", with no way out.
function deployRig({ live, probe = 409, reads = [] }) {
  const r = sriRig(async (url) => {
    if (!url.startsWith("version.json")) return { ok: false, status: probe };
    reads.push(url);
    if (live == null) throw new TypeError("offline");
    return { ok: true, status: 200, json: async () => ({ build: live }) };
  });
  const worker = { scriptURL: "https://x.test/sw.js?v=100", postMessage: (_m, [port]) => port.reply({ type: "apex-cache-generation", build: 100 }) };
  Object.assign(r.ctx, {
    setTimeout, clearTimeout, setInterval: () => 1, clearInterval() {}, AbortController,
    navigator: { serviceWorker: { controller: worker, register: async () => ({}) } },
    MessageChannel: class { constructor() { this.port1 = { close() {} }; this.port2 = { close() {}, reply: (data) => this.port1.onmessage({ data }) }; } },
  });
  // A relative URL, not a repo path: the floor selector would read that as a pin on the whole ui folder.
  const file = new URL("../../js/ui/update-check.js", import.meta.url);
  vm.runInContext(readFileSync(file, "utf8") + "\nthis.UpdateCheck = UpdateCheck;", r.ctx, { filename: fileURLToPath(file) });
  const chip = { hidden: true, setAttribute() {} };
  // guardOk: the boot guard read version.json a minute ago, so the ten-minute throttle is running.
  let clock = 1e9;
  const update = r.ctx.UpdateCheck.create({ booted: 100, now: () => clock, guardOk: () => true, chip: () => chip });
  clock += 60 * 1000;
  return { ...r, update, chip, reads, wait(ms) { clock += ms; }, load: (files = ["x.js"], opts) => r.ctx.ScriptLoader.create().load(files, [], opts) };
}

test("#16044 V3: a file the deploy changed brings UPDATE READY at once, not after the ten-minute throttle", async () => {
  // A lone circuit file is probed; a strict bundle's file is not, and may be the same mismatch.
  for (const [files, opts] of [[["x.js"], undefined], [["x.js", "y.js"], { strict: true }]]) {
    const r = deployRig({ live: 101 });
    assert.equal(await r.update.check(false), false);
    assert.equal(r.reads.length, 0, "the throttle holds an ordinary check");
    assert.equal(await r.load(files, opts), false);
    assert.equal(r.reads.length, 1);
    assert.equal(r.update.state().ready, 101);
    assert.equal(r.chip.hidden, false, "the chip is offered");
    assert.equal(r.ctx.UpdateCheck.blocksLazyLoad({ quiet: true }), true, "the caller can say UPDATE READY");
    r.update.stop();
  }
});

test("#16044 V3: with no newer build, or offline, a failed file stays a connection failure and reads are paced", async () => {
  for (const live of [100, null]) {
    const r = deployRig({ live });
    assert.equal(await r.load(), false);
    assert.equal(r.reads.length, 1);
    assert.equal(r.update.state().ready, 0);
    assert.equal(r.chip.hidden, true);
    assert.equal(r.ctx.UpdateCheck.blocksLazyLoad({ quiet: true }), false);
    r.update.stop();
  }
  const same = deployRig({ live: 100 });
  await same.load(); await same.load();
  assert.equal(same.reads.length, 1, "a second failure within five seconds joins the first read");
  same.wait(5001); await same.load();
  assert.equal(same.reads.length, 2);
  same.update.stop();
  const blip = deployRig({ live: 100, probe: 503 });
  await blip.load();
  assert.equal(blip.reads.length, 0, "a server blip has its own retries and is no sign of a deploy");
  blip.update.stop();
});

// #10319 M1: UNDER THE SERVICE WORKER a probe of a hash-keyed URL is answered by sw.js, which refuses
// bytes that miss the `?v=<12 hex>` key. It used to answer Response.error(), the same rejection a dropped
// connection gives, so the loader read a stale file as a blip and ran the whole retry ladder. The page's
// fetch here goes through the REAL sw.js fetch handler; only the network behind it is modelled.
const ORIGIN = "https://apex.test";
const swSource = readFileSync(new URL("../../sw.js", import.meta.url), "utf8");
const sha = async (text) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
function emptyCaches() {
  return {
    async open() { return { async put() {}, async match() { return undefined; }, async keys() { return []; }, async delete() { return false; } }; },
    async match() { return undefined; }, async keys() { return []; }, async delete() { return false; }, async has() { return false; },
  };
}
function serviceWorker(network, caches = emptyCaches(), waits = []) {
  const listeners = new Map();
  const self = {
    location: { origin: ORIGIN, hostname: "apex.test", href: ORIGIN + "/sw.js?v=321" },
    clients: { async claim() {} }, addEventListener: (type, fn) => listeners.set(type, fn), skipWaiting() {},
  };
  vm.runInContext(swSource, vm.createContext({ URL, crypto, AbortController, Request, Response, caches, self, setTimeout, clearTimeout, fetch: network }),
    { filename: absSrc("sw.js") });
  // A controlled page's fetch: the worker's respondWith answer, and a network error for Response.error().
  return async (href, init) => {
    let answer;
    listeners.get("fetch")({ request: new Request(ORIGIN + "/" + href, init), respondWith: (p) => { answer = p; }, waitUntil(p) { waits.push(p); } });
    const res = await answer;
    if (res.type === "error") throw new TypeError("Failed to fetch");
    return res;
  };
}
async function workerRig(network) {
  const pinned = "the pinned build";
  const key = Buffer.from(await sha(pinned)).toString("hex").slice(0, 12);
  const sri = "sha256-" + Buffer.from(await sha(pinned)).toString("base64");
  const r = sriRig(serviceWorker(network), { sri });
  const map = { tagName: "SCRIPT", type: "application/json", textContent: JSON.stringify({ "x.js": key }) };
  const byId = r.ctx.document.getElementById;
  r.ctx.document.getElementById = (id) => (id === "apex-lazy-v" ? map : byId(id));
  return { ...r, key };
}

test("under the worker, a hash-refused SRI load falls back after ONE inject and ONE probe", async () => {
  const asked = [];
  const r = await workerRig(async (req) => { asked.push(req.url); return new Response("a newer build under the old key", { status: 200 }); });
  assert.equal(await r.ctx.ScriptLoader.create().load(["x.js"], []), false);
  assert.deepEqual(r.appended.map((el) => el.src), ["x.js?v=" + r.key], "no retry ladder for bytes the worker refused");
  assert.deepEqual(r.probes.map((p) => p.href), ["x.js?v=" + r.key + "&probe=1"], "one probe");
  assert.deepEqual(asked, [ORIGIN + "/x.js?v=" + r.key + "&probe=1"], "the worker fetched the probe once and refused it");
});

test("the worker's 409 answers only the probe: a plain hash-refused request is still a network error", async () => {
  const pinned = Buffer.from(await sha("the pinned build")).toString("hex").slice(0, 12);
  const page = serviceWorker(async () => new Response("a newer build under the old key", { status: 200 }));
  await assert.rejects(page("x.js?v=" + pinned), TypeError, "a <script>, importScripts or warm() fetch sees no new status");
  assert.equal((await page("x.js?v=" + pinned + "&probe=1", { cache: "no-store" })).status, 409);
});

test("the probe is neither answered from a cache nor filed in one (#14172 r6)", async () => {
  const body = "the pinned build";
  const pinned = Buffer.from(await sha(body)).toString("hex").slice(0, 12);
  const files = new Map(), waits = [];
  const urlOf = (k) => new URL(typeof k === "string" ? k : k.url, ORIGIN + "/").href;
  const cache = {
    async put(k, res) { files.set(urlOf(k), await res.text()); },
    async match(k) { const b = files.get(urlOf(k)); return b === undefined ? undefined : new Response(b); },
    async keys() { return [...files.keys()].map((u) => new Request(u)); }, async delete(k) { return files.delete(urlOf(k)); },
  };
  const caches = { async open() { return cache; }, match: (k) => cache.match(k), async keys() { return ["apex26-321"]; },
    async delete() { return false; }, async has() { return true; } };
  let reads = 0;
  const page = serviceWorker(async (req) => {
    if (String(req.url || req).includes("version.json")) return new Response('{"build":321}');
    reads++; return new Response(body);
  }, caches, waits);
  const plain = "x.js?v=" + pinned, probe = plain + "&probe=1";
  const jsKeys = () => [...files.keys()].filter((u) => u.includes("x.js"));
  assert.equal(await (await page(plain)).text(), body);
  await Promise.all(waits);
  assert.deepEqual(jsKeys(), [ORIGIN + "/" + plain], "control: the plain request is filed");
  reads = 0;
  await page(probe, { cache: "no-store" });
  await Promise.all(waits);
  assert.deepEqual(jsKeys(), [ORIGIN + "/" + plain], "the probe is not filed");
  files.set(ORIGIN + "/" + probe, "filed by an older worker");
  assert.equal(await (await page(probe, { cache: "no-store" })).text(), body, "a copy an older worker filed does not answer");
  assert.equal(reads, 2, "each probe reads the network");
});

test("under the worker, a true network failure is still transient: the retry ladder runs", async () => {
  const r = await workerRig(async () => { throw new TypeError("network"); });
  assert.equal(await r.ctx.ScriptLoader.create().load(["x.js"], []), false);
  assert.deepEqual(r.appended.map((el) => el.src), ["x.js?v=" + r.key, "x.js?v=" + r.key + "&retry=1", "x.js?v=" + r.key + "&retry=2"],
    "a dropped connection keeps its two cache-busted retries");
  assert.equal(r.probes.length, 3, "each failed attempt asks once");
});

test("an SRI load whose URL now serves the pinned bytes was a dropped transfer: it retries", async () => {
  const body = new TextEncoder().encode("the pinned build");
  const sri = "sha256-" + Buffer.from(await crypto.subtle.digest("SHA-256", body)).toString("base64");
  const r = sriRig(async () => ({ ok: true, status: 200, arrayBuffer: async () => body.buffer }), { sri });
  assert.equal(await r.ctx.ScriptLoader.create().load(["x.js"], []), false);
  assert.equal(r.appended.length, 3, "matching bytes mean the failure was in flight, so the ladder runs");
});

test("an SRI probe that hangs counts as transient after the deadline: the load still settles", async () => {
  const r = sriRig(() => new Promise(() => {}), { deadlineMs: 30 });
  assert.equal(await r.ctx.ScriptLoader.create().load(["x.js"], [], r.opts), false, "the load settles");
  assert.equal(r.appended.length, 3, "a hung probe retries like a stalled connection");
});

// #9137 M2: a rate limit (429) or request timeout (408) is transient, not a permanent 4xx.
test("an SRI load whose probe meets 429 or 408 retries and loads", async () => {
  for (const status of [429, 408]) {
    const r = sriRig(async () => ({ ok: false, status }));
    r.ctx.document.head.appendChild = (el) => { r.appended.push(el); queueMicrotask(() => (r.appended.length === 1 ? el.onerror() : el.onload())); };
    assert.equal(await r.ctx.ScriptLoader.create().load(["x.js"], []), true, status + " is transient");
    assert.deepEqual(r.appended.map((el) => el.src), ["x.js?v=t", "x.js?v=t&retry=1"]);
    assert.equal(r.probes.length, 1);
  }
});

test("a load that ignores retry (deferInjectRetry) makes no SRI probe fetch", async () => {
  for (const [files, o] of [[["x.js"], { strict: true, loaded: new Set() }], [["x.js"], { transientRetry: false }], [["x.js", "y.js"], { strict: true }]]) {
    const r = sriRig(async () => ({ ok: false, status: 503 }));
    assert.equal(await r.ctx.ScriptLoader.create().load(files, [], o), false);
    assert.equal(r.appended.length, 1, "y.js has no integrity key, so only x.js is injected");
    assert.deepEqual(r.probes, [], "no body downloaded and hashed only to be discarded");
  }
});
