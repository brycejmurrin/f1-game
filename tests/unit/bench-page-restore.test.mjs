// bench.html (the standalone lighting/perf bench page, not js/perf/bench-run.js): #10870.
//  G051 — a phase whose setup throws AFTER its knob write must still restore lightTune / renderScale, or every later
//         phase and the player's PERSISTED tuner store inherit the mutation.
//  G057 — measureIn must not emit fps: Infinity (JSON null, unexplained) when the median frame delta is 0.
// The page's inline script runs in a VM against a stub DOM, a stub game iframe and an in-memory __apex.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";

const HTML = readFileSync(join(ROOT, "bench.html"), "utf8");
const SCRIPT = (() => {
  const m = HTML.match(/<script>\s*("use strict";[\s\S]*?)<\/script>/);
  assert.ok(m, "bench.html keeps its inline script");
  return m[1];
})();

// Same words bench.html offers and apex.race() documents for harness weather (#13077).
const BENCH_RACE_WX = new Set(["dry", "wet", "rain"]);

// Timers: short delays run on the next macrotask; measureIn's long bail timer never fires.
const fastTimers = () => ({
  setTimeout: (f, d) => (d > 10000 ? 0 : setImmediate(f)),
  clearTimeout: (h) => { if (h) clearImmediate(h); },
});

function makeWin({ frameMs = 16, apex } = {}) {
  let now = 0, stopped = false, n = 0;
  const step = typeof frameMs === "function" ? frameMs : () => frameMs;
  return {
    performance: { now: () => now },
    requestAnimationFrame: (cb) => { if (!stopped) setImmediate(() => { now += step(n++); cb(); }); },
    setInterval: () => 1, clearInterval: () => {},
    eval: () => null,
    __apex: apex,
    document: {
      querySelector: () => null,
      getElementById: () => ({ width: 100, height: 50 }),
      createElement: () => ({ getContext: () => null }),
    },
    halt() { stopped = true; },
  };
}

function loadPage(win, { wx = "dry" } = {}) {
  const els = {};
  const el = (id) => (els[id] ||= {
    id, value: "", textContent: "", innerHTML: "", disabled: false, style: {},
    set src(_) { setImmediate(() => this.onload && this.onload()); },
    contentWindow: id === "frame" ? win : undefined,
  });
  Object.assign(el("track"), { value: "bahrain" });
  Object.assign(el("tod"), { value: "night" });
  Object.assign(el("wx"), { value: wx });
  Object.assign(el("secs"), { value: "3" });
  const ctx = vm.createContext(Object.assign({
    document: { getElementById: el },
    navigator: { userAgent: "vm", clipboard: { writeText: async () => {} } },
    window: { devicePixelRatio: 1, screen: { width: 100, height: 50 } },
    console,
  }, fastTimers()));
  vm.runInContext(SCRIPT, ctx, { filename: join(ROOT, "bench.html") });
  // Plain functions, not arrows: the page's script is an inline HTML <script> body, which loadJs (file loader) cannot
  // run, and the inline-loader ratchet counts the arrow form.
  function evalIn(code) { return vm.runInContext(code, ctx, { filename: join(ROOT, "bench.html") }); }
  return { ctx, els, run() { return evalIn("run()"); }, last() { return evalIn("lastResult"); } };
}

// An in-memory tuner: lightTune() reads, lightTune(patch) writes (and, like the game, would PERSIST).
function makeApex({ throwOnVerifyFor } = {}) {
  const store = { lampShadow: 1, bloomMul: 0.8, contactStr: 1, mistDensity: 1, aoStr: 1,
                  godrayBase: 1, godrayLowBoost: 1, lampVolBase: 1, lampVolHaze: 1 };
  const initial = { ...store };
  let scale = 1, reads = 0, phaseWrites = 0;
  let lastRaceWx = null;
  const apex = {
    info: () => ({ track: "bahrain" }),
    race(_track, _tod, wx) { lastRaceWx = wx; },
    go() {}, jump() {}, aim() {}, snapCam() {}, setInput() {}, clearInput() {},
    probe: () => null, scan: () => [],
    perf: () => ({ tier: 0, scale, tierFloor: 0, userTier: 0, autoTier: 0, autoShed: 0, crashStrikes: 0, floorMs: 0 }),
    renderScale(s) { scale = s; },
    lightTune(patch) {
      if (patch) {
        Object.assign(store, patch);
        // The write that zeroes the phase's knob is followed by the post-write verification read: make THAT read throw.
        if (throwOnVerifyFor && throwOnVerifyFor in patch && patch[throwOnVerifyFor] === 0) phaseWrites++;
        return { ...store };
      }
      reads++;
      if (phaseWrites === 1) { phaseWrites = 2; throw new Error("verify read blew up"); }
      return { ...store };
    },
  };
  return { apex, store, initial, scale: () => scale, reads: () => reads, lastRaceWx: () => lastRaceWx };
}

test("#13077: #wx option values are the apex.race weather words the game uses", () => {
  const block = HTML.match(/<select id="wx">[\s\S]*?<\/select>/);
  assert.ok(block, "bench.html has #wx");
  const values = [...block[0].matchAll(/<option value="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(values.length, "at least one weather option");
  for (const v of values) assert.ok(BENCH_RACE_WX.has(v), `unexpected wx option ${v}`);
  for (const v of BENCH_RACE_WX) assert.ok(values.includes(v), `missing wx option ${v}`);
});

test("#13077: exported env.wx matches the weather passed to apex.race", async () => {
  const A = makeApex();
  const win = makeWin({ apex: A.apex });
  const page = loadPage(win, { wx: "rain" });
  await page.run();
  win.halt();
  assert.equal(A.lastRaceWx(), "rain");
  assert.equal(page.last().env.wx, "rain");
});

test("#13077: a saved clear weather restores to dry", () => {
  const win = makeWin();
  const page = loadPage(win, { wx: "clear" });
  assert.equal(page.els.wx.value, "dry");
});

test("G051: a phase whose post-write verification throws still restores the tuner it mutated", async () => {
  const A = makeApex({ throwOnVerifyFor: "bloomMul" });
  const win = makeWin({ apex: A.apex });
  const page = loadPage(win);
  await page.run();
  win.halt();
  const rows = page.last().rows;
  const bloom = rows.find((r) => r.key === "noBloom");
  assert.ok(bloom && bloom.error, "the noBloom phase reports its error row");
  assert.deepEqual({ ...A.store }, A.initial, "every knob is back at its pre-bench live value");
  // The phase after the thrown one starts from BASELINE: its alreadyOff/refused reads saw bloomMul restored.
  const contact = rows.find((r) => r.key === "noContact");
  assert.ok(contact && !contact.error && !contact.alreadyOff, "later phases still measure");
});

test("G051: a scale phase whose setup throws still puts the render scale back to 1", async () => {
  const A = makeApex();
  const perf = A.apex.perf;
  A.apex.perf = () => { const p = perf(); if (p.scale === 0.5) throw new Error("perf blew up"); return p; };
  // The verification read inside the scale phase: throw after renderScale(0.5) is written.
  const lt = A.apex.lightTune;
  A.apex.lightTune = (patch) => { if (!patch && A.scale() === 0.5) throw new Error("verify read blew up"); return lt(patch); };
  const win = makeWin({ apex: A.apex });
  const page = loadPage(win);
  await page.run();
  win.halt();
  const half = page.last().rows.find((r) => r.key === "half");
  assert.ok(half && half.error, "the scale phase reports its error row");
  assert.equal(A.scale(), 1, "render scale restored");
});

test("G057: a zero median frame delta gives fps null, never Infinity", async () => {
  // A coarse timer: three of every four rAF deltas read 0 ms, the fourth carries the elapsed time.
  const win = makeWin({ frameMs: (i) => (i % 4 === 3 ? 64 : 0) });
  const page = loadPage(win);
  const m = await vm.runInContext("measureIn", page.ctx)(win, 1000);
  win.halt();
  assert.equal(m.p50, 0);
  assert.equal(m.fps, null);
  assert.equal(JSON.parse(JSON.stringify(m)).fps, null);
});

test("G057: a normal median still reports fps", async () => {
  const win = makeWin({ frameMs: 16 });
  const page = loadPage(win);
  const m = await vm.runInContext("measureIn", page.ctx)(win, 1000);
  win.halt();
  assert.equal(m.fps, 62.5);
});
