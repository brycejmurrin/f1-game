/* renderer-boot-island-preload.test.mjs — the ~735 KB three.js vendor island
 * must not modulepreload at high priority before start() knows the pick
 * (#3515 / PERF-KNOWN-WINS item 12). Eval-time guess may still prefetch the
 * TLX roster; the island waits until start() commits to THREE, or, on a first
 * visit, until a non-null adapter resolves (low priority, #15623 B2).
 *
 * Run: node --test tests/unit/renderer-boot-island-preload.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { absSrc } from "../helpers/abs-src.mjs";

const bootSrc = readFileSync(new URL("../../js/render/renderer-boot.js", import.meta.url), "utf8");
const settle = () => new Promise((r) => setImmediate(r));

const ISLAND = [
  "vendor/three-0.187.0/three.webgpu.min.js",
  "vendor/three-0.187.0/three.core.min.js",
  "vendor/three-0.187.0/three.tsl.min.js",
];

function evalBoot(opts = {}) {
  const {
    local = { "apex26.gfxBackend": "three" },
    session = {},
    gpu = false,
    requestAdapter = async () => ({}),
    onLine = true,
  } = opts;
  const links = [];
  const rosterPreloads = [];
  const timers = [];
  const store = (m) => ({
    getItem: (k) => (k in m ? m[k] : null),
    setItem: (k, v) => { m[k] = String(v); },
    removeItem: (k) => { delete m[k]; },
  });
  const localMap = { ...local };
  const sessionMap = { ...session };
  const ctx = vm.createContext({
    localStorage: store(localMap),
    sessionStorage: store(sessionMap),
    navigator: gpu ? { onLine, gpu: { requestAdapter } } : { onLine },
    ApexRoster: { DEFERRED: { three: ["tlx.js"], webgpu: ["wgx.js"], webgl2: ["glx.js"] } },
    ScriptLoader: {
      preload: (files, o) => {
        rosterPreloads.push({ files: [...files], opts: o || null });
        return files.length;
      },
    },
    document: {
      querySelector: (q) => links.find((l) => q === 'link[rel="' + l.rel + '"][href="' + l.href + '"]') || null,
      createElement: () => ({}),
      head: { appendChild: (el) => links.push(el) },
    },
    // Sync idle path: no requestIdleCallback, setTimeout(kick, 0) runs kick later via fire(0).
    setTimeout: (fn, ms) => { timers.push({ fn, ms, live: true }); return timers.length; },
    clearTimeout: (id) => { if (timers[id - 1]) timers[id - 1].live = false; },
    console, Promise,
  });
  ctx.window = ctx;
  vm.runInContext(bootSrc + "\nthis.RendererBoot = RendererBoot;", ctx, {
    filename: absSrc("js/render/renderer-boot.js"),
  });
  const fire = (ms) => {
    for (const t of timers) if (t.live && t.ms === ms) { t.live = false; t.fn(); }
  };
  const islandLinks = () => links
    .filter((l) => l.rel === "modulepreload")
    .map((l) => ({ href: l.href, fetchPriority: l.fetchPriority }));
  return { ctx, links, rosterPreloads, islandLinks, fire, timers, localMap };
}

function startHarness(evalOpts = {}) {
  const h = evalBoot(evalOpts);
  const calls = [];
  const warns = [];
  // Re-bind start deps into the same VM that already ran eval-time preloadLikelyBackend.
  Object.assign(h.ctx, {
    ApexXR: { detect: async () => {} },
    location: { reload() { throw new Error("no reload expected"); } },
    Event: class { constructor(type) { this.type = type; } },
    GLX: { init: () => { calls.push("GLX.init"); return true; } },
    RendererPicker: { showUnavailable() { calls.push("unavailable"); } },
    Gfx: { create: async () => ({ api: "three" }) },
    Log: { warn: (_ns, ...m) => warns.push(m.join(" ")), info() {} },
    dispatchEvent: () => true,
  });
  const rb = h.ctx.RendererBoot.create({
    $: () => null, els: {}, canvas: { getContext: () => ({}) }, ensureDataHub() {},
    loadBackendScripts: async (files) => { calls.push(...files); },
  });
  return { ...h, rb, calls, warns };
}

test("eval-time sure THREE guess does not high-priority modulepreload the vendor island (#3515)", () => {
  const cases = [
    [{ local: { "apex26.gfxBackend": "three" } }, "explicit THREE pick"],
    [{ local: { "apex26.gfxBootBound": "three" }, gpu: true }, "last boot bound TLX"],
    [{ gpu: true }, "unset navigator.gpu hunch (also skips TLX roster)"],
    [{}, "unset GLX default"],
  ];
  for (const [opts, why] of cases) {
    const h = evalBoot(opts);
    // Flush any setTimeout(kick, 0) the removed path would have armed.
    h.fire(0);
    const high = h.islandLinks().filter((l) => l.fetchPriority !== "low");
    assert.deepEqual(high, [], why + ": no high-priority island before pick");
    assert.deepEqual(h.islandLinks(), [], why + ": no island modulepreload at eval at all");
  }
  // Explicit THREE still prefetches the TLX roster at default priority.
  const sure = evalBoot({ local: { "apex26.gfxBackend": "three" } });
  assert.deepEqual(sure.rosterPreloads.map((c) => c.files), [["tlx.js"]],
    "sure THREE still preloads the TLX roster at eval");
  assert.equal(!!(sure.rosterPreloads[0].opts && sure.rosterPreloads[0].opts.low), false);
});

test("start() with a THREE pick still loads TLX scripts and then idle-preloads the island", async () => {
  const h = startHarness({ local: { "apex26.gfxBackend": "three" } });
  assert.deepEqual(h.islandLinks(), [], "premise: eval left the island cold");
  const started = h.rb.start();
  await settle();
  // start() schedules preloadThreeVendor via setTimeout(kick, 0) before/alongside the fetch.
  h.fire(0);
  const r = await started;
  assert.equal(r.bound, true);
  assert.ok(h.calls.includes("tlx.js"), "the THREE pick still fetches TLX scripts");
  const island = h.islandLinks();
  assert.deepEqual(island.map((l) => l.href).sort(), [...ISLAND].sort(),
    "after the pick, the full vendor island is modulepreloaded");
  assert.ok(island.every((l) => l.fetchPriority !== "low"),
    "resolved-pick island keeps default (high) priority");
});

// #15623 B2: a first visit (nothing stored) fetches the roster and the island once a NON-NULL adapter resolves.
const early = async (opts) => {
  const h = evalBoot({ local: {}, gpu: true, ...opts });
  const tlx = () => h.rosterPreloads.filter((c) => c.files.includes("tlx.js"));
  assert.deepEqual(tlx(), [], "premise: nothing goes out before the adapter answers");
  await settle();
  h.fire(0);
  return { ...h, tlx };
};

test("first visit: a resolved adapter preloads the TLX roster and the island at low priority", async () => {
  const h = await early();
  assert.deepEqual(h.rosterPreloads.map((c) => [c.files, !!(c.opts && c.opts.low)]), [[["tlx.js"], true]]);
  assert.deepEqual(h.islandLinks().map((l) => l.href).sort(), [...ISLAND].sort());
  assert.ok(h.islandLinks().every((l) => l.fetchPriority === "low"), "behind the eager scripts still loading");
});

test("first visit: a null, refused or unanswered adapter, no WebGPU, or no network preloads nothing", async () => {
  const cases = [
    [{ requestAdapter: async () => null }, "null adapter"],
    [{ requestAdapter: async () => { throw new Error("refused"); } }, "refused adapter"],
    [{ requestAdapter: () => new Promise(() => {}) }, "adapter that never answers"],
    [{ gpu: false }, "no navigator.gpu"],
    [{ onLine: false }, "offline"],
  ];
  for (const [opts, why] of cases) {
    const h = await early(opts);
    assert.deepEqual(h.tlx(), [], why + ": no roster");
    assert.deepEqual(h.islandLinks(), [], why + ": no island");
  }
});

test("a WebGL2 player never gets the THREE preload, whatever the adapter says", async () => {
  const cases = [
    [{ local: { "apex26.gfxBackend": "webgl2" } }, "stored WebGL2 pick"],
    [{ local: { "apex26.gfxBootBound": "webgl2" } }, "last boot bound WebGL2"],
    [{ local: { "apex26.gfxBackendProbe": "three" } }, "armed canary"],
    [{ local: {}, session: { "apex26.gfxClaimFail": "1" } }, "claim-fail skip"],
  ];
  for (const [opts, why] of cases) {
    let asked = 0;
    const h = evalBoot({ gpu: true, requestAdapter: async () => { asked++; return {}; }, ...opts });
    await settle();
    h.fire(0);
    assert.equal(asked, 0, why + ": no adapter request");
    assert.ok(h.rosterPreloads.every((c) => !c.files.includes("tlx.js")), why + ": no TLX roster");
    assert.deepEqual(h.islandLinks(), [], why + ": no island");
  }
});

test("a stored THREE or WEBGPU pick keeps its own preload when the adapter resolves", async () => {
  for (const [stored, file] of [["three", "tlx.js"], ["webgpu", "wgx.js"]]) {
    const h = evalBoot({ local: { "apex26.gfxBackend": stored }, gpu: true });
    await settle();
    h.fire(0);
    assert.deepEqual(h.rosterPreloads.map((c) => c.files), [[file]], stored + ": one roster, once");
    assert.deepEqual(h.islandLinks(), [], stored + ": the island still waits for start()");
  }
});

test("an adapter that answers after start() took it leaves the fetch to start()", async () => {
  let answer;
  const h = startHarness({ local: {}, gpu: true, requestAdapter: () => new Promise((r) => { answer = r; }) });
  const started = h.rb.start();
  await settle();
  answer({});
  await settle();
  h.fire(0);
  const r = await started;
  assert.equal(r.bound, true);
  assert.deepEqual(h.rosterPreloads, [], "no speculative roster beside start()'s own fetch");
  assert.equal(h.islandLinks().length, ISLAND.length, "start() preloads the island once");
  assert.ok(h.islandLinks().every((l) => l.fetchPriority !== "low"));
});

test("first visit, the usual order: the adapter answers first, then start() binds TLX on one set of links", async () => {
  let asked = 0;
  const h = startHarness({ local: {}, gpu: true, requestAdapter: async () => { asked++; return {}; } });
  await settle();
  h.fire(0);
  const started = h.rb.start();
  await settle();
  h.fire(0);
  const r = await started;
  assert.equal(r.bound, true);
  assert.equal(asked, 1, "one adapter request");
  assert.equal(h.rosterPreloads.length, 1, "one roster preload");
  assert.deepEqual(h.islandLinks().map((l) => l.href).sort(), [...ISLAND].sort(), "no second island link");
});
