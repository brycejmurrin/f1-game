/* build-client-post.test.mjs — build() and previewMap() hand the worker one message each
 * through the same post path (#9287 m1, #6640 C21): a pending entry, one answer timer, a
 * postMessage whose failure drops the worker. The two differ only in their cap and in what
 * a silent answer costs: a build drops the wedged worker after ANSWER_MS, a preview gives up
 * after min(ANSWER_MS, 8000) and keeps it (D8, the no-drop case).
 * Pinned before the carve, unchanged after it. Readiness and cap lengths:
 * build-client-drop.test.mjs. Run: node --test tests/unit/build-client-post.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { absSrc } from "../helpers/abs-src.mjs";
import { makeStorage } from "../helpers/storage-faults.mjs";

const src = readFileSync(new URL("../../js/track/build-client.js", import.meta.url), "utf8");

// The idle stop (#15623 T9) runs on the same clock: fire() and liveTimers() mean the init and answer caps, fire(true) the idle one.
const IDLE_MS = 60000;

function page({ throwOn = null, clock = { t: 0 } } = {}) {
  const workers = [], timers = [], warns = [];
  const store = new Map([["apex26.buildWorker", "1"]]);
  class FakeWorker {
    constructor() { this.posts = []; this.terminated = false; workers.push(this); }
    postMessage(m) {
      if (m.type === throwOn) throw new Error("DataCloneError");
      this.posts.push(m);
    }
    terminate() { this.terminated = true; }
  }
  const def = { id: "monza", path: { pts: [[0, 0], [1, 0], [1, 1]] } };
  const ctx = vm.createContext({
    console, URL, Promise, LightTune: { LT: { festive: 2 } },
    Worker: FakeWorker,
    localStorage: makeStorage(store),
    location: { href: "https://example.test/index.html" },
    document: { readyState: "complete", getElementById: () => null, querySelectorAll: () => [] },
    ApexRoster: { TRACK_VM: ["fixture-track-a.js"], TRACK_WORKER_EXTRA: [] },
    Log: { warn: (_ns, m) => warns.push(m), info() {} },
    Tracks: { LIST: [{ id: "spa" }, def], adoptPreviewCenterline: () => true },
    performance: { now: () => clock.t },   // manual: a test advances clock.t
    setTimeout: (fn, ms) => { timers.push({ fn, ms, live: true }); return timers.length; },
    clearTimeout: (id) => { if (timers[id - 1]) timers[id - 1].live = false; },
  });
  ctx.window = ctx;
  vm.runInContext(src, ctx, { filename: absSrc("js/track/build-client.js") });
  const liveTimers = () => timers.filter((t) => t.live && t.ms !== IDLE_MS).map((t) => t.ms);
  const fire = (idle = false) => { for (const t of [...timers]) if (t.live && (t.ms === IDLE_MS) === idle) { t.live = false; t.fn(); } };
  return { client: ctx.TrackBuildClient, workers, warns, liveTimers, fire, def };
}
const opts = { night: false, gridSlots: 20 }, gfx = {};
const settle = () => new Promise((r) => setImmediate(r));
async function up(p) {
  await settle();
  p.workers[0].onmessage({ data: { type: "ready" } });
  await settle();
}

test("post: a build answer timeout settles null, drops the worker and names the circuit", async () => {
  const p = page();
  const built = p.client.build(1, { id: "monza" }, opts, gfx, null);
  await up(p);
  assert.deepEqual(p.liveTimers(), [30000]);
  p.fire();
  assert.equal(await built, null);
  assert.equal(p.workers[0].terminated, true);
  assert.deepEqual(p.warns, ["build worker off: no answer for monza in 30 s"]);
  assert.equal(p.client.busy(), false);
});

test("post: the terrain chunk option crosses to the worker apart from the ribbons' (#14443)", async () => {
  const p = page();
  const built = p.client.build(1, { id: "monza" }, { ...opts, chunkRibbons: false, chunkTerrain: true }, gfx, null);
  await up(p);
  const sent = p.workers[0].posts.find((m) => m.type === "build").opts;
  assert.equal(sent.chunkRibbons, false);
  assert.equal(sent.chunkTerrain, true);
  p.fire();
  assert.equal(await built, null);
});

// A night switch mid-race rebuilds in the worker: a dropped field builds the wrong track unseen (#15404).
test("post: night, grid size and the gfx tier and track-coords flags cross with the build (#15404)", async () => {
  const p = page();
  const built = p.client.build(1, { id: "monza" }, { night: true, gridSlots: 24 }, { chunkedTrackCoords: false, mobileTier: true }, null);
  await up(p);
  const m = p.workers[0].posts.find((x) => x.type === "build");
  assert.equal(m.opts.night, true, "night");
  assert.equal(m.opts.gridSlots, 24, "gridSlots");
  assert.equal(m.mobileTier, true, "mobileTier");
  assert.equal(m.chunkedTrackCoords, false, "chunkedTrackCoords");
  p.fire();
  assert.equal(await built, null);
});

test("post: a preview answer timeout settles false and keeps the worker (the no-drop case)", async () => {
  const p = page();
  const prev = p.client.previewMap(p.def);
  await up(p);
  assert.deepEqual(p.liveTimers(), [8000]);
  p.fire();
  assert.equal(await prev, false);
  assert.equal(p.workers[0].terminated, false);
  assert.deepEqual(p.warns, []);
  // The kept worker still serves the next build through the same path.
  const built = p.client.build(1, { id: "monza" }, opts, gfx, null);
  await settle();
  const m = p.workers[0].posts.at(-1);
  assert.equal(m.type, "build");
  assert.equal(m.festive, 2, "the FESTIVE LIGHTS ask crosses with the build (#15115)");
  p.workers[0].onmessage({ data: { type: "built", seq: m.seq, id: "monza", models: [] } });
  assert.equal((await built).type, "built");
});

test("post: a build whose postMessage throws settles null at once, clears its timer and drops the worker", async () => {
  const p = page({ throwOn: "build" });
  const built = p.client.build(1, { id: "monza" }, opts, gfx, null);
  await up(p);
  assert.equal(await built, null);
  assert.equal(p.workers[0].terminated, true);
  assert.deepEqual(p.warns, ["build worker off: build send DataCloneError"]);
  assert.deepEqual(p.liveTimers(), [], "no answer timer left armed");
  assert.equal(p.client.busy(), false);
});

test("post: a preview whose postMessage throws settles false at once, clears its timer and drops the worker", async () => {
  const p = page({ throwOn: "preview" });
  const prev = p.client.previewMap(p.def);
  await up(p);
  assert.equal(await prev, false);
  assert.equal(p.workers[0].terminated, true);
  assert.deepEqual(p.warns, ["build worker off: preview send DataCloneError"]);
  assert.deepEqual(p.liveTimers(), []);
});

test("post: a failed send settles the other callers before its own", async () => {
  const p = page({ throwOn: "preview" });
  const order = [];
  const built = p.client.build(1, { id: "monza" }, opts, gfx, null).then((v) => order.push(["build", v]));
  await up(p);
  assert.equal(p.workers[0].posts.at(-1).type, "build", "the build is out");
  const prev = p.client.previewMap(p.def).then((v) => order.push(["preview", v]));
  await settle();
  await Promise.all([built, prev]);
  assert.deepEqual(order, [["build", null], ["preview", false]]);
  assert.equal(p.workers[0].terminated, true);
});

test("post: build and preview draw seq from one counter and answer by seq", async () => {
  const p = page();
  const prev = p.client.previewMap(p.def);
  const built = p.client.build(1, { id: "monza" }, opts, gfx, null);
  await up(p);
  const seqs = Object.fromEntries(p.workers[0].posts.filter((m) => m.seq != null).map((m) => [m.type, m.seq]));
  assert.deepEqual(Object.values(seqs).sort(), [1, 2]);
  p.workers[0].onmessage({ data: { type: "built", seq: seqs.build, id: "monza", models: [] } });
  p.workers[0].onmessage({ data: { type: "preview", seq: seqs.preview, track: { n: 3 } } });
  assert.equal((await built).type, "built");
  assert.equal(await prev, true);
  assert.deepEqual(p.liveTimers(), []);
});

// ---- one deadline for init + answer (#10717 R5) ---------------------------------
// A worker that inits at 29 s and then wedges must not hold busy() for a second 30 s.
test("post: init at 29 s leaves the build 1 s, so a silent build gives up at 30 s total", async () => {
  const clock = { t: 0 };
  const p = page({ clock });
  const built = p.client.build(1, { id: "monza" }, opts, gfx, null);
  await settle();
  assert.deepEqual(p.liveTimers(), [30000], "the init wait is the whole budget");
  clock.t = 29000;
  await up(p);
  assert.equal(p.workers[0].posts.at(-1).type, "build");
  const [answerMs] = p.liveTimers();
  assert.ok(clock.t + answerMs <= 30000, `answer cap ${answerMs} ms ends by 30 s`);
  assert.equal(answerMs, 1000);
  p.fire();
  assert.equal(await built, null);
  assert.equal(p.client.busy(), false);
});

test("post: an init that used the whole budget posts nothing and keeps the worker", async () => {
  const clock = { t: 0 };
  const p = page({ clock });
  const built = p.client.build(1, { id: "monza" }, opts, gfx, null);
  await settle();
  clock.t = 30000;
  await up(p);
  assert.equal(await built, null);
  assert.deepEqual(p.workers[0].posts.map((m) => m.type), ["init"]);
  assert.equal(p.workers[0].terminated, false);
});

test("previewMap: an init that used the whole budget answers false and keeps the worker", async () => {
  const clock = { t: 0 };
  const p = page({ clock });
  const prev = p.client.previewMap(p.def);
  await settle();
  clock.t = 30000;
  await up(p);
  assert.equal(await prev, false);
  assert.deepEqual(p.workers[0].posts.map((m) => m.type), ["init"]);
  assert.equal(p.workers[0].terminated, false);
});

test("previewMap: the preview cap is min(8 s, what the init left)", async () => {
  const clock = { t: 0 };
  const p = page({ clock });
  const prev = p.client.previewMap(p.def);
  await settle();
  clock.t = 25000;
  await up(p);
  assert.deepEqual(p.liveTimers(), [5000]);
  p.fire();
  assert.equal(await prev, false);
  assert.equal(p.workers[0].terminated, false, "a slow preview still keeps the worker (D8)");
});
