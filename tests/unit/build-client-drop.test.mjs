/* build-client-drop.test.mjs — TrackBuildClient must never leave a build waiting on a
 * worker that is gone or wedged.
 *
 * drop() never settled the spawn() readiness promise, so BUILD IN BACKGROUND turned
 * off while the worker was still parsing left post() awaiting it forever:
 * loadTrackStepped never completed and busy() (the in-flight count) blocked every
 * synchronous build. A worker that came up but never answered did the same.
 * Run: node --test tests/unit/build-client-drop.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";
import { readFileSync } from "node:fs";
import path from "node:path";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";
import { makeStorage } from "../helpers/storage-faults.mjs";

const src = readFileSync(new URL("../../js/track/build-client.js", import.meta.url), "utf8");

// The idle stop (#15623 T9) runs on the same clock: fire() and liveTimers() mean the init and answer caps, fire(true) the idle one.
const IDLE_MS = 60000;

function page(globals = {}) {
  const workers = [], timers = [], warns = [];
  const store = new Map([["apex26.buildWorker", "1"]]);
  class FakeWorker {
    constructor() { this.posts = []; this.terminated = false; workers.push(this); }
    postMessage(m) { this.posts.push(m); }
    terminate() { this.terminated = true; }
  }
  const ctx = vm.createContext({
    console, URL, Promise, LightTune: { LT: { festive: 2 } },
    Worker: FakeWorker,
    localStorage: makeStorage(store),
    location: { href: "https://example.test/index.html" },
    document: { readyState: "complete", getElementById: () => null, querySelectorAll: () => [] },
    ApexRoster: { TRACK_VM: ["fixture-track-a.js"], TRACK_WORKER_EXTRA: [] },
    Log: { warn: (_ns, m) => warns.push(m), info() {} },
    // Manual clock: the 30 s answer cap is fired by the test, not waited for.
    setTimeout: (fn, ms) => { timers.push({ fn, ms, live: true }); return timers.length; },
    clearTimeout: (id) => { if (timers[id - 1]) timers[id - 1].live = false; },
    ...globals,
  });
  ctx.window = ctx;
  vm.runInContext(src, ctx, { filename: absSrc("js/track/build-client.js") });
  const fire = (idle = false) => { for (const t of [...timers]) if (t.live && (t.ms === IDLE_MS) === idle) { t.live = false; t.fn(); } };
  return { client: ctx.TrackBuildClient, workers, warns, fire };
}

const def = { id: "monza" }, opts = { night: false, gridSlots: 20 }, gfx = {};
const settle = () => new Promise((r) => setImmediate(r));

test("turning BUILD IN BACKGROUND off while the worker is still loading settles the build with null", async () => {
  const { client, workers } = page();
  client.spawn();
  assert.equal(workers.length, 1);
  const built = client.build(0, def, opts, gfx, null);   // awaiting the worker's "ready"
  await settle();
  assert.equal(client.busy(), true, "a build is out at the worker");
  client.set(false);
  assert.equal(await built, null, "no worker: the caller builds in steps");
  assert.equal(client.busy(), false, "nothing blocks a synchronous build any more");
  assert.equal(workers[0].terminated, true);
});

test("a worker that is up but never answers is dropped after the answer cap", async () => {
  const { client, workers, fire, warns } = page();
  client.spawn();
  workers[0].onmessage({ data: { type: "ready" } });
  const built = client.build(0, def, opts, gfx, null);
  await settle();
  assert.equal(workers[0].posts.at(-1).type, "build", "the build was posted");
  assert.equal(client.busy(), true);
  fire();
  assert.equal(await built, null);
  assert.equal(client.busy(), false);
  assert.equal(workers[0].terminated, true);
  assert.ok(warns.some((m) => /no answer/.test(m)));
});

test("a worker that never reports ready is dropped after the same cap", async () => {
  const { client, workers, fire } = page();
  const built = client.build(0, def, opts, gfx, null);
  await settle();
  fire();
  assert.equal(await built, null);
  assert.equal(client.busy(), false);
  assert.equal(workers[0].terminated, true);
});

test("a prompt answer is unaffected and clears its timer", async () => {
  const { client, workers, fire } = page();
  client.spawn();
  workers[0].onmessage({ data: { type: "ready" } });
  const built = client.build(0, def, opts, gfx, null);
  await settle();
  const seq = workers[0].posts.at(-1).seq;
  workers[0].onmessage({ data: { type: "built", seq, id: "monza", models: [] } });
  const m = await built;
  assert.equal(m.type, "built");
  fire();   // the answered build's timer is cleared: firing the clock changes nothing
  assert.equal(workers[0].terminated, false);
});

test("a reply whose model comparison throws still settles the build with null and clears busy()", async () => {
  // missingModels runs AFTER the entry left _pending, so neither drop() nor the answer
  // timer can reach it: the handler itself has to settle it.
  const { client, workers, warns, fire } = page({
    Assets: { modelIds() { throw new Error("model table unreadable"); }, modelSync: () => true },
  });
  client.spawn();
  workers[0].onmessage({ data: { type: "ready" } });
  const built = client.build(0, def, opts, gfx, null);
  await settle();
  const seq = workers[0].posts.at(-1).seq;
  workers[0].onmessage({ data: { type: "built", seq, id: "monza", models: [] } });
  assert.equal(await built, null, "the caller builds in steps");
  assert.equal(client.busy(), false);
  assert.ok(warns.some((m) => /model table unreadable/.test(m)), "logged, not swallowed");
  assert.equal(workers[0].terminated, false, "one bad reply does not cost the worker");
  fire();   // the answer timer was cleared by the settle: nothing left to drop
  assert.equal(workers[0].terminated, false);
});

// ---- R3-ASYNC-2 / R3-PHONE-8 (hunt3 train) --------------------------------

const SRC = readFileSync(path.join(ROOT, "js/track/build-client.js"), "utf8");

function client({ answer = "never", lazyV = null } = {}) {
  const mem = new Map([["apex26.buildWorker", "1"]]);
  const made = [], idles = [];
  const ctx = vm.createContext({ Promise, Map, Set, URL, setTimeout, clearTimeout, LightTune: { LT: { festive: 2 } },
    Log: { info() {}, warn() {}, debug() {} }, window: { __APEX_BUILD: 7 }, location: { href: "http://x/index.html" },
    document: { querySelectorAll: () => [], readyState: "loading", addEventListener() {},
      getElementById: (id) => (id === "apex-lazy-v" && lazyV ? { textContent: JSON.stringify(lazyV) } : null) },
    localStorage: makeStorage(mem),
    requestIdleCallback: (fn) => { idles.push(fn); return idles.length; },
    ApexRoster: { TRACK_VM: ["js/track/core/geom.js"], TRACK_WORKER_EXTRA: [] },
    Worker: class {
      constructor(u) { this.url = u; this.posted = []; this.messages = []; this.terminated = 0; made.push(this); }
      postMessage(m) {
        this.posted.push(m.type); this.messages.push(m);
        if (answer !== "ok") return;
        const reply = m.type === "init" ? { type: "ready" } : { type: "error", seq: m.seq, message: "stub" };
        setTimeout(() => this.onmessage && this.onmessage({ data: reply }), 0);
      }
      terminate() { this.terminated++; }
    } });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/core/script-loader.js"), "utf8") + "\nthis.ScriptLoader = ScriptLoader;", ctx, { filename: absSrc("js/core/script-loader.js") });
  vm.runInContext(SRC + "\nthis.TrackBuildClient = TrackBuildClient;", ctx, { filename: absSrc("js/track/build-client.js") });
  return { C: ctx.TrackBuildClient, made, idles, mem };
}
const DEF = { id: "monza" }, OPTS = { night: false, gridSlots: 20 }, GFX = { mobileTier: false };
const within = (p, ms) => Promise.race([p.then((v) => ({ v })), new Promise((r) => setTimeout(() => r("PENDING"), ms))]);


test("idleWarm spawns nothing for a player; the first posted build does", async () => {
  const { C, made, idles } = client({ answer: "ok" });
  assert.equal(C.idleWarm(false), null, "nothing to report yet");
  assert.equal(C.idleWarm(), null, "a bare call is safe and inert");
  assert.equal(idles.length, 0, "no idle spawn queued");
  assert.equal(made.length, 0, "no worker at the title");
  assert.equal(await C.build(0, DEF, OPTS, GFX, null), null, "the stub answers an error: null, build in steps");
  assert.equal(made.length, 1, "spawned by the posted build");
  assert.deepEqual(made[0].posted, ["init", "build"]);
});

test("idleWarm still warms the worker for the agent surface", async () => {
  const { C, made, idles } = client({ answer: "ok" });
  C.idleWarm(true);
  assert.equal(idles.length, 1);
  idles[0]();
  assert.equal(made.length, 1);
  assert.equal(await C.spawn(), true, "ready before any build is posted");
});

test("the worker and its scenery import use the deploy's content-hash key (R3-PHONE-8)", async () => {
  const lazyV = { "js/track/build-worker.js": "0123456789ab", "js/circuits/scenery/monza.js": "ba9876543210" };
  const { C, made } = client({ answer: "ok", lazyV });
  await C.build(0, DEF, OPTS, GFX, "js/circuits/scenery/monza.js");
  assert.equal(made[0].url, "http://x/js/track/build-worker.js?v=0123456789ab");
  assert.equal(made[0].messages[1].scenery, "http://x/js/circuits/scenery/monza.js?v=ba9876543210");
  const bare = client({ answer: "ok" });
  bare.C.spawn();
  assert.equal(bare.made[0].url, "http://x/js/track/build-worker.js?v=7", "no map (dev shell): the build, as before");
});

test("page diagnostic settings bypass worker requests and defaults remain eligible", async () => {
  let diagnostic = true;
  const { client, workers } = page({ Tracks: { diagnosticBuild: () => diagnostic } });
  assert.equal(await client.build(0, def, opts, gfx, null), null);
  assert.equal(workers.length, 0);
  diagnostic = false;
  const pending = client.build(0, def, opts, gfx, null);
  await settle(); assert.equal(workers.length, 1);
  client.set(false); assert.equal(await pending, null);
});

 test("Tracks reports compact-off and unchunked diagnostic modes", () => {
  let unchunked = null;
  const ctx = vm.createContext({ TrackGeom: {}, TrackSpline: {}, TrackSurface: {}, TrackMesh: {},
    TrackDef: { circuitRegistry: () => ({}) }, M4: {}, localStorage: { getItem: () => unchunked } });
  vm.runInContext(readFileSync(new URL("../../js/track/tracks.js", import.meta.url), "utf8"), ctx);
  const tracks = vm.runInContext("Tracks", ctx);
  assert.equal(tracks.diagnosticBuild(), false);
  tracks.setCompactProps(false); assert.equal(tracks.diagnosticBuild(), true);
  tracks.setCompactProps(true); unchunked = "1"; assert.equal(tracks.diagnosticBuild(), true);
  unchunked = null; assert.equal(tracks.diagnosticBuild(), false);
});

test("replay cancellation between upload slices frees uploads and returns null without uploading the rest", async () => {
  let tick = 0, resume, live = true, uploads = 0;
  const freed = [];
  const { client } = page({ performance: { now: () => ++tick * 10 },
    requestAnimationFrame: r => { resume = r; } });
  const recs = [0, 1, 2].map(() => ({ op: "mesh", args: [{}] }));
  const msg = { recs, track: { meshes: {}, buildProfile: [] }, ms: 0 };
  const gfx = { createMesh() { return ++uploads; }, freeMesh(h) { freed.push(h); } };
  const result = client.replay(msg, def, gfx, 1, () => live);
  await settle(); // prepare() completes before the first upload slice
  assert.equal(uploads, 1); live = false; resume();
  assert.equal(await result, null); assert.equal(uploads, 1);
  assert.deepEqual(freed, [1]);
  assert.equal(await client.replay(msg, def, gfx, 1, () => true), null, "taken replay cannot upload twice");
});

test("replay upload failures still reject instead of masquerading as cancellation", async () => {
  const { client } = page({ performance: { now: () => 0 } });
  const msg = { recs: [{ op: "mesh", args: [{}] }], track: { meshes: {}, buildProfile: [] } };
  await assert.rejects(client.replay(msg, def, { createMesh() { throw new Error("upload refused"); } }, 8, () => true), /upload refused/);
});


test("replay cancellation while plain preparation awaits its microtask allocates no uploads", async () => {
  let live = true, uploads = 0;
  const { client } = page({ performance: { now: () => 0 } });
  const msg = { recs: [{ op: "mesh", args: [{}] }], track: { meshes: {} } };
  const result = client.replay(msg, def, { createMesh() { uploads++; } }, 8, () => live);
  live = false;
  assert.equal(await result, null);
  assert.equal(uploads, 0);
});

test("replay cancellation during cooperative preparation releases pending payload and allocates no uploads", async () => {
  let tick = 0, resume, live = true, uploads = 0, steps = 0;
  const config = { version: 1 };
  const { client } = page({ performance: { now: () => ++tick * 10 },
    requestAnimationFrame: r => { resume = r; }, ChunkBins: { cellSize: n => n },
    TLXShaders: { validPrepareConfig: () => true, samePrepareConfig: (a, b) => a === b,
      *prepareChunksSteps() { steps++; yield; steps++; return { version: 1, config }; } } });
  const data = {}, rec = { op: "chunked", args: [data, 72] };
  const msg = { recs: [rec], track: { meshes: {} } };
  const result = client.replay(msg, def, { trackPrepareConfig: () => config,
    createChunkedMesh() { uploads++; } }, 1, () => live);
  assert.equal(steps, 1); assert.equal(typeof resume, "function");
  live = false; resume();
  assert.equal(await result, null); assert.equal(steps, 1);
  assert.equal(uploads, 0); assert.equal(rec.prepared, null);
  assert.equal(data._tlxPrepared, undefined);
});

// ---- worker-readiness wait shared by post and previewMap (Gardener plan #6640 C2 pin) ----
// Both call sites spawn the worker, race its "ready" against ANSWER_MS, drop a worker whose
// init never answered, and give up when the worker changed. Pinned at BOTH sites so the carve
// into one awaitWorkerReady() stays behaviour-neutral: timer lengths, warning text, termination.
function readyPage({ adopt = () => true } = {}) {
  const workers = [], timers = [], warns = [];
  const store = new Map([["apex26.buildWorker", "1"]]);
  class FakeWorker {
    constructor() { this.posts = []; this.terminated = false; workers.push(this); }
    postMessage(m) { this.posts.push(m); }
    terminate() { this.terminated = true; }
  }
  const def = { id: "monza", path: { pts: [[0, 0], [1, 0], [1, 1]] } };
  const adopted = [];
  const ctx = vm.createContext({
    console, URL, Promise, LightTune: { LT: { festive: 2 } },
    Worker: FakeWorker,
    localStorage: makeStorage(store),
    location: { href: "https://example.test/index.html" },
    document: { readyState: "complete", getElementById: () => null, querySelectorAll: () => [] },
    ApexRoster: { TRACK_VM: ["fixture-track-a.js"], TRACK_WORKER_EXTRA: [] },
    Log: { warn: (_ns, m) => warns.push(m), info() {} },
    Tracks: { LIST: [{ id: "spa" }, def], adoptPreviewCenterline: (d, t) => { adopted.push([d.id, t]); return adopt(d, t); } },
    performance: { now: () => 0 },   // frozen: the whole ANSWER_MS budget is left after init
    // Manual clock: every cap is fired by the test, not waited for.
    setTimeout: (fn, ms) => { timers.push({ fn, ms, live: true }); return timers.length; },
    clearTimeout: (id) => { if (timers[id - 1]) timers[id - 1].live = false; },
  });
  ctx.window = ctx;
  vm.runInContext(src, ctx, { filename: absSrc("js/track/build-client.js") });
  const liveTimers = () => timers.filter((t) => t.live && t.ms !== IDLE_MS).map((t) => t.ms);
  const fire = (idle = false) => { for (const t of [...timers]) if (t.live && (t.ms === IDLE_MS) === idle) { t.live = false; t.fn(); } };
  return { client: ctx.TrackBuildClient, workers, warns, timers, liveTimers, fire, def, adopted };
}



const INIT_WARN = "build worker off: worker init gave no answer in 30 s";

// ---- build → post ---------------------------------------------------------

test("post: the init wait is one 30 s timer, and a silent init is dropped with the init warning", async () => {
  const { client, workers, warns, liveTimers, fire } = readyPage();
  const built = client.build(1, { id: "monza" }, opts, gfx, null);
  await settle();
  assert.deepEqual(liveTimers(), [30000], "only the init cap is armed");
  assert.deepEqual(workers[0].posts.map((m) => m.type), ["init"]);
  fire();
  assert.equal(await built, null);
  assert.equal(workers[0].terminated, true);
  assert.deepEqual(warns, [INIT_WARN]);
  assert.deepEqual(workers[0].posts.map((m) => m.type), ["init"], "no build was posted");
});

test("post: a ready worker clears the init timer, then arms one 30 s answer timer", async () => {
  const { client, workers, liveTimers, timers } = readyPage();
  const built = client.build(1, { id: "monza" }, opts, gfx, null);
  await settle();
  workers[0].onmessage({ data: { type: "ready" } });
  await settle();
  assert.equal(timers[0].live, false, "the init timer was cleared");
  assert.deepEqual(liveTimers(), [30000], "the answer cap");
  const m = workers[0].posts.at(-1);
  assert.equal(m.type, "build");
  assert.equal(m.seq, 1);
  assert.equal(m.idx, 1);
  client.set(false);
  assert.equal(await built, null);
});

test("post: a caller that went stale while the worker loaded gets null and posts nothing", async () => {
  const { client, workers, warns } = readyPage();
  let alive = true;
  const built = client.build(1, { id: "monza" }, opts, gfx, null, () => alive);
  await settle();
  alive = false;
  workers[0].onmessage({ data: { type: "ready" } });
  assert.equal(await built, null);
  assert.deepEqual(workers[0].posts.map((m) => m.type), ["init"]);
  assert.equal(workers[0].terminated, false, "the worker stays up for the next caller");
  assert.deepEqual(warns, []);
});

test("post: an init error settles the wait with null (no init-timeout warning)", async () => {
  const { client, workers, warns } = readyPage();
  const built = client.build(1, { id: "monza" }, opts, gfx, null);
  await settle();
  workers[0].onmessage({ data: { type: "error", message: "boom" } });
  assert.equal(await built, null);
  assert.equal(warns.filter((w) => w === INIT_WARN).length, 0);
});

// ---- previewMap -----------------------------------------------------------

test("previewMap: a silent init is dropped after 30 s with the same warning, and answers false", async () => {
  const { client, workers, warns, liveTimers, fire, def } = readyPage();
  const p = client.previewMap(def);
  await settle();
  assert.deepEqual(liveTimers(), [30000]);
  fire();
  assert.equal(await p, false);
  assert.equal(workers[0].terminated, true);
  assert.deepEqual(warns, [INIT_WARN]);
  assert.deepEqual(workers[0].posts.map((m) => m.type), ["init"]);
});

test("previewMap: ready → one preview message, an 8 s cap, the answer adopted with its shift", async () => {
  const { client, workers, liveTimers, timers, def, adopted } = readyPage();
  const p = client.previewMap(def);
  await settle();
  workers[0].onmessage({ data: { type: "ready" } });
  await settle();
  assert.equal(timers[0].live, false, "the init timer was cleared");
  assert.deepEqual(liveTimers(), [8000], "the preview cap is min(ANSWER_MS, 8000)");
  const m = workers[0].posts.at(-1);
  const { circuit, ...rest } = m;
  assert.deepEqual(rest, { type: "preview", seq: 1, idx: 1, id: "monza", banking: false });
  assert.match(circuit, /\/js\/circuits\/monza\.js\b/, "the preview names its one circuit file (#7918 m8)");
  workers[0].onmessage({ data: { type: "preview", seq: 1, track: { n: 3 }, sceneryShift: 0.25 } });
  assert.equal(await p, true);
  assert.equal(def._sceneryShift, 0.25);
  assert.deepEqual(adopted, [["monza", { n: 3 }]]);
  assert.deepEqual(liveTimers(), [], "the answered preview's timer is cleared");
});

test("previewMap: an unanswered preview gives false after 8 s and keeps the worker", async () => {
  const { client, workers, warns, fire, def } = readyPage();
  const p = client.previewMap(def);
  await settle();
  workers[0].onmessage({ data: { type: "ready" } });
  await settle();
  fire();
  assert.equal(await p, false);
  assert.equal(workers[0].terminated, false, "a slow preview never drops the worker");
  assert.deepEqual(warns, []);
});

test("previewMap: turning the worker off while it loads answers false", async () => {
  const { client, workers, def } = readyPage();
  const p = client.previewMap(def);
  await settle();
  client.set(false);
  assert.equal(await p, false);
  assert.equal(workers[0].terminated, true);
});

test("previewMap and a build share one worker and one readiness wait", async () => {
  const { client, workers, def } = readyPage();
  const p = client.previewMap(def);
  const built = client.build(1, { id: "monza" }, opts, gfx, null);
  await settle();
  assert.equal(workers.length, 1, "one spawn");
  workers[0].onmessage({ data: { type: "ready" } });
  await settle();
  assert.deepEqual(workers[0].posts.map((m) => m.type).sort(), ["build", "init", "preview"]);
  client.set(false);
  assert.equal(await p, false);
  assert.equal(await built, null);
});

// ---- the version gate (#7492 phase 5) ----------------------------------------
// ScriptLoader refuses lazy scripts under a mismatched build (UpdateCheck.blocksLazyLoad);
// the build worker's importScripts would fetch them anyway, so spawn() declines and the
// caller builds in steps, the same path as a missing Worker.
test("spawn() under the version gate builds no Worker and the caller builds in steps", async () => {
  let blocked = true;
  const asks = [];
  const { client, workers } = page({ UpdateCheck: { blocksLazyLoad: (o) => { asks.push(o); return blocked; } } });
  assert.equal(client.spawn(), null, "no readiness promise");
  assert.equal(workers.length, 0, "no Worker constructed");
  assert.equal(await client.build(0, def, opts, gfx, null), null, "null = build in steps");
  assert.equal(workers.length, 0);
  assert.equal(client.busy(), false);
  assert.equal(asks.length, 2);
  assert.equal(asks[0].quiet, true, "spawn asks for a quiet read");
  assert.equal(asks[1].quiet, true, "the stepped build asks for a quiet read");
  // The same build with the gate open is the base path: it reaches a worker.
  blocked = false;
  const nogate = page();
  const pending = nogate.client.build(0, def, opts, gfx, null);
  const open = client.build(0, def, opts, gfx, null);
  await settle();
  assert.equal(workers.length, 1, "gate lifted: the worker is spawned as on base");
  assert.equal(nogate.workers.length, 1);
  client.set(false); nogate.client.set(false);
  assert.equal(await open, null); assert.equal(await pending, null);
});

test("an UpdateCheck without blocksLazyLoad leaves the worker path as it was", () => {
  const { client, workers } = page({ UpdateCheck: {} });
  assert.ok(client.spawn());
  assert.equal(workers.length, 1);
});

// ---- session failure memory (#10717 R1) -------------------------------------
// A deterministic init failure (a TRACK_VM syntax error, CSP refusing the worker) must not be
// paid again on every build: after 2 worker faults spawn() answers null until set(true).
function failingPage() {
  let made = 0;
  class InitFails {
    constructor() { made++; }
    postMessage(m) { if (m.type === "init") queueMicrotask(() => this.onmessage({ data: { type: "error", message: "SyntaxError" } })); }
    terminate() {}
  }
  const p = page({ Worker: InitFails, queueMicrotask });
  return { ...p, made: () => made };
}

test("two init failures switch the worker off for the session: the third build spawns nothing", async () => {
  const { client, made, warns } = failingPage();
  assert.equal(await client.build(0, def, opts, gfx, null), null);
  assert.equal(await client.build(0, def, opts, gfx, null), null);
  assert.equal(made(), 2);
  assert.equal(client.spawn(), null, "spawn() refuses once the cap is reached");
  const third = client.build(0, def, opts, gfx, null);
  assert.equal(client.busy(), true, "build() is out until its microtask resolves");
  assert.equal(await third, null, "the caller builds in steps");
  assert.equal(made(), 2, "no third Worker: init is not awaited again");
  assert.equal(warns.filter((m) => /off for this session/.test(m)).length, 1, "said once");
});

test("set(true) clears the failure memory; turned-off and superseded drops never count", async () => {
  const { client, made } = failingPage();
  await client.build(0, def, opts, gfx, null);
  await client.build(0, def, opts, gfx, null);
  assert.equal(client.spawn(), null);
  client.set(true);
  assert.equal(made(), 3, "BUILD IN BACKGROUND switched on again spawns afresh");
  // A healthy worker turned off and on many times never trips the cap.
  const ok = page();
  for (let i = 0; i < 4; i++) { ok.client.set(true); ok.client.set(false); }
  ok.client.set(true);
  assert.ok(ok.client.spawn(), "voluntary drops do not count as failures");
});

test("a worker that comes up resets the count: only faults in a row trip the cap", async () => {
  const made = [];
  let failInit = true;
  class Flaky {
    constructor() { this.fail = failInit; made.push(this); }
    postMessage(m) {
      if (m.type === "init") queueMicrotask(() => this.onmessage({ data: this.fail ? { type: "error", message: "flaky" } : { type: "ready" } }));
    }
    terminate() {}
  }
  const { client } = page({ Worker: Flaky, queueMicrotask });
  assert.equal(await client.build(0, def, opts, gfx, null), null, "fault 1: init error");
  failInit = false;
  assert.equal(await client.spawn(), true, "a healthy worker comes up");
  made.at(-1).onerror({ message: "crash" });   // fault 2 overall, but the first since the good init
  assert.ok(client.spawn(), "the ready cleared the count: the worker may spawn again");
  assert.equal(made.length, 3);
});

// ── #14177: the worker reads version.json before it imports a build ──────────────────────────
// spawn() gated only on the synchronous UpdateCheck.blocksLazyLoad({quiet:true}). In a first-visit
// tab (no service-worker controller) a deploy that lands after the 3 s idle freshen leaves that
// gate false, so the worker's importScripts fetched ?v=N URLs Pages already serves as N+1: two
// builds in one worker. Like every lazy <script>, it now awaits UpdateCheck.prepareLazyLoad before
// `new Worker`; a refusal (or BUILD IN BACKGROUND turned off during the read) means no worker.
// A page with a stub UpdateCheck whose prepareLazyLoad the test settles by hand.
function freshPage({ controller = null, blocked = false } = {}) {
  const workers = [], calls = [];
  const reads = [];   // one resolver per prepareLazyLoad call, oldest first
  class FakeWorker {
    constructor() { this.posts = []; this.terminated = false; workers.push(this); calls.push("Worker"); }
    postMessage(m) { this.posts.push(m); }
    terminate() { this.terminated = true; }
  }
  const UpdateCheck = {
    blocksLazyLoad: (o) => { calls.push("blocks:" + (o && o.quiet ? "quiet" : "loud")); return blocked; },
    prepareLazyLoad: () => { calls.push("prepare"); return new Promise((r) => { reads.push(r); }); },
  };
  const ctx = vm.createContext({
    console, URL, Promise, LightTune: { LT: { festive: 2 } },
    Worker: FakeWorker,
    UpdateCheck,
    navigator: { hardwareConcurrency: 4, serviceWorker: { controller } },
    localStorage: makeStorage(new Map([["apex26.buildWorker", "1"]])),
    location: { href: "https://example.test/index.html" },
    document: { readyState: "complete", getElementById: () => null, querySelectorAll: () => [] },
    ApexRoster: { TRACK_VM: ["fixture-track-a.js"], TRACK_WORKER_EXTRA: [] },
    Log: { warn() {}, info() {} },
    setTimeout: () => 0, clearTimeout() {},
  });
  ctx.window = ctx;
  vm.runInContext(src, ctx, { filename: absSrc("js/track/build-client.js") });
  return { client: ctx.TrackBuildClient, workers, calls, prepare: (v, i = reads.length - 1) => reads[i](v), reads };
}


test("no controller: prepareLazyLoad is awaited before the Worker is constructed", async () => {
  const { client, workers, calls, prepare } = freshPage();
  const r = client.spawn();
  assert.ok(r && typeof r.then === "function", "spawn() publishes its readiness at once");
  await settle();
  assert.deepEqual(calls, ["blocks:quiet", "prepare"], "the fresh version.json read starts first");
  assert.equal(workers.length, 0, "no worker while the read is out");
  assert.equal(client.spawn(), r, "idempotent: a second spawn() shares the pending readiness");
  prepare(true);
  await settle();
  assert.equal(workers.length, 1, "the worker starts once the read says this build is current");
  assert.equal(calls.indexOf("prepare") < calls.indexOf("Worker"), true);
  assert.equal(workers[0].posts[0].type, "init");
  workers[0].onmessage({ data: { type: "ready" } });
  assert.equal(await r, true);
});

test("no controller: a refusal from prepareLazyLoad means no worker and the stepped build", async () => {
  const { client, workers, prepare } = freshPage();
  const r = client.spawn();
  await settle();
  prepare(false);
  assert.equal(await r, false, "readiness settles false: the caller builds in steps");
  await settle();
  assert.equal(workers.length, 0, "no worker imports a build that is no longer live");
  const built = client.build(0, { id: "monza" }, { night: false, gridSlots: 20 }, {}, null);
  await settle();
  prepare(false);
  assert.equal(await built, null, "a build asks again, is refused again, and answers null");
  assert.equal(workers.length, 0);
});

test("turning the worker off during the read settles readiness false and starts nothing", async () => {
  const { client, workers, prepare } = freshPage();
  const r = client.spawn();
  await settle();
  client.set(false);
  assert.equal(await r, false);
  prepare(true);
  await settle();
  assert.equal(workers.length, 0, "a read that answers after the drop spawns no worker");
});

test("off then on during a read: the stale read starts nothing, the new read starts one worker", async () => {
  const { client, workers, prepare, reads } = freshPage();
  client.spawn();
  await settle();
  client.set(false);
  client.set(true);        // respawns: a second read
  await settle();
  assert.equal(reads.length, 2);
  prepare(true, 0);        // late answer of the dropped read
  await settle();
  assert.equal(workers.length, 0, "the dropped read starts no worker");
  prepare(true, 1);
  await settle();
  assert.equal(workers.length, 1, "exactly one worker, from the live read");
});

test("a controlled tab keeps the synchronous path (the controller owns its own generation check)", () => {
  const { client, workers, calls } = freshPage({ controller: { scriptURL: "sw.js?v=7" } });
  client.spawn();
  assert.equal(workers.length, 1);
  assert.equal(calls.includes("prepare"), false);
});

test("the quiet synchronous gate still refuses first, without a read", () => {
  const { client, workers, calls } = freshPage({ blocked: true });
  assert.equal(client.spawn(), null);
  assert.equal(workers.length, 0);
  assert.deepEqual(calls, ["blocks:quiet"]);
});

// ---- idle stop (#15623 T9): a finished worker keeps a ~20 MB heap for nothing ----
async function answered(p) {
  p.client.spawn();
  p.workers[0].onmessage({ data: { type: "ready" } });
  const built = p.client.build(0, def, opts, gfx, null);
  await settle();
  p.workers[0].onmessage({ data: { type: "built", seq: p.workers[0].posts.at(-1).seq, id: "monza", models: [] } });
  assert.equal((await built).type, "built");
}

test("idle: a worker with nothing left to do is stopped without a warning, and the next build spawns one", async () => {
  const p = page();
  await answered(p);
  assert.equal(p.workers[0].terminated, false, "still warm for a quick second switch");
  p.fire(true);
  assert.equal(p.workers[0].terminated, true);
  assert.deepEqual(p.warns, [], "an expected stop is no warning");
  const again = p.client.build(0, def, opts, gfx, null);
  assert.equal(p.workers.length, 2);
  p.workers[1].onmessage({ data: { type: "ready" } });
  await settle();
  p.workers[1].onmessage({ data: { type: "built", seq: p.workers[1].posts.at(-1).seq, id: "monza", models: [] } });
  assert.equal((await again).type, "built");
});

test("idle: the clock never stops a worker that owes an answer", async () => {
  const p = page();
  await answered(p);
  const built = p.client.build(0, def, opts, gfx, null);
  await settle();
  p.fire(true);
  assert.equal(p.workers[0].terminated, false, "a build is out: the idle clock starts again");
  p.workers[0].onmessage({ data: { type: "built", seq: p.workers[0].posts.at(-1).seq, id: "monza", models: [] } });
  assert.equal((await built).type, "built");
  p.fire(true);
  assert.equal(p.workers[0].terminated, true);
});

test("idle: a dropped worker leaves no idle clock behind for its replacement", async () => {
  const p = page();
  await answered(p);
  const lost = p.client.build(0, def, opts, gfx, null);
  await settle();
  p.client.set(false);   // drop() settles the pending build itself
  assert.equal(await lost, null);
  p.client.set(true);
  assert.equal(p.workers.length, 2);
  p.fire(true);
  assert.equal(p.workers[1].terminated, false);
});

test("idle: a worker that came up and was never asked for anything is stopped too", async () => {
  const p = page();
  p.client.spawn();
  p.workers[0].onmessage({ data: { type: "ready" } });
  p.fire(true);
  assert.equal(p.workers[0].terminated, true);
});
