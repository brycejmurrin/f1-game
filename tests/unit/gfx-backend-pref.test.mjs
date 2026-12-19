/* gfx-backend-pref.test.mjs — the raw apex26.gfxBackend value both readers see (#7926 m11).
 *
 * Recorded on 1f1a070c before readBackendPref (brief tip 075c1c18; these files had not moved).
 * Raw table, both readers: null, "three", "webgl2", "webgpu", "unknown" each come back unchanged.
 * Boot then applies XR / unset-default / repair. Gfx.create applies opts.backend, else null → "three",
 * and leaves an unknown value stored. Run: node --test tests/unit/gfx-backend-pref.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { seedLog } from "../helpers/seed-log.mjs";
import { seedStore } from "../helpers/seed-store.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { loadJs } from "../../tools/lib/game-vm.cjs";

const read = (rel) => fs.readFileSync(new URL(`../../${rel}`, import.meta.url), "utf8");
const KEY = "apex26.gfxBackend";
// The five stored values and the raw string each reader must observe.
const RAW = [
  [null, null],
  ["three", "three"],
  ["webgl2", "webgl2"],
  ["webgpu", "webgpu"],
  ["unknown", "unknown"],
];

function storage(stored) {
  const data = new Map(stored == null ? [] : [[KEY, stored]]);
  const reads = [];
  return {
    reads,
    getItem(k) {
      const v = data.has(k) ? data.get(k) : null;
      if (k === KEY) reads.push(v);
      return v;
    },
    setItem(k, v) { data.set(k, String(v)); },
    removeItem(k) { data.delete(k); },
    get(k) { return data.has(k) ? data.get(k) : null; },
  };
}

function baseCtx(ls, extra) {
  const ctx = vm.createContext({
    localStorage: ls,
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    ApexRoster: { DEFERRED: { webgpu: ["wgx.js"], three: ["tlx.js"], webgl2: ["glx.js"] } },
    navigator: { gpu: {} },
    document: {
      readyState: "loading",
      addEventListener() {},
      createElement: () => ({ rel: "", href: "", crossOrigin: "", setAttribute() {} }),
      head: { appendChild() {} },
      querySelector: () => null,
      getElementById: () => null,
    },
    Object, Array, String, Number, Math, Promise,
    setTimeout: (fn) => { fn(); return 1; },
    clearTimeout() {},
    ...extra,
  });
  ctx.window = ctx;
  seedLog(ctx);
  return ctx;
}

function loadGfx(ctx) {
  vm.runInContext(read("js/render/gfx.js"), ctx, { filename: absSrc("js/render/gfx.js") });
  return vm.runInContext("Gfx", ctx);
}

function loadBoot(ctx) {
  vm.runInContext(read("js/render/renderer-boot.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/render/renderer-boot.js") });
  const RendererBoot = vm.runInContext("RendererBoot", ctx);
  const api = RendererBoot.create({
    $: () => null, els: {}, canvas: {}, ensureDataHub() {}, loadBackendScripts: async () => {},
  });
  return { RendererBoot, api };
}

test("both readers observe the same raw stored value for null, three, webgl2, webgpu and unknown", async () => {
  for (const [stored, raw] of RAW) {
    const bootLs = storage(stored);
    const bootCtx = baseCtx(bootLs);
    loadGfx(bootCtx);
    const boot = loadBoot(bootCtx);
    bootLs.reads.length = 0;
    boot.api.storedBackendPreference();
    assert.deepEqual(bootLs.reads, [raw], `boot raw for ${stored}`);

    const gfxLs = storage(stored);
    const gfxCtx = baseCtx(gfxLs, {
      TLX: { async create() { return { name: "tlx" }; } },
      WGX: { async create() { return { name: "wgx" }; } },
    });
    const Gfx = loadGfx(gfxCtx);
    gfxLs.reads.length = 0;
    await Gfx.create({}, {});
    assert.deepEqual(gfxLs.reads, [raw], `gfx raw for ${stored}`);
  }
});

test("boot repair of an unknown value logs once and persists three", () => {
  const warns = [];
  const ls = storage("bogus");
  const ctx = baseCtx(ls);
  const log = ctx.Log;
  ctx.Log = { ...log, warn(tag, msg) { warns.push([tag, msg]); log.warn(tag, msg); } };
  loadGfx(ctx);
  const boot = loadBoot(ctx);
  boot.api.storedBackendPreference();
  boot.api.storedBackendPreference();
  assert.equal(ls.get(KEY), "three");
  assert.equal(warns.length, 1);
  assert.match(warns[0][1], /Invalid apex26\.gfxBackend bogus/);
});

test("boot keeps its default and repair policy on top of the raw read", () => {
  const cases = [
    [null, "three", true, null],
    ["three", "three", false, "three"],
    ["webgl2", "webgl2", false, "webgl2"],
    ["webgpu", "webgpu", false, "webgpu"],
    ["unknown", "three", false, "three"],
  ];
  for (const [stored, pref, unset, left] of cases) {
    const ls = storage(stored);
    const ctx = baseCtx(ls);
    loadGfx(ctx);
    const boot = loadBoot(ctx);
    const got = boot.api.storedBackendPreference();
    assert.equal(got.pref, pref, `boot policy pref for ${stored}`);
    assert.equal(got.unset, unset, `boot policy unset for ${stored}`);
    assert.equal(boot.api.backendPreference(), pref);
    assert.equal(ls.get(KEY), left, `boot storage after ${stored}`);
  }
});

test("Gfx.create keeps its opts and null-default policy and does not repair an unknown value", async () => {
  const bind = async (stored, opts) => {
    const ls = storage(stored);
    const ctx = baseCtx(ls, {
      TLX: { async create() { return { name: "tlx" }; } },
      WGX: { async create() { return { name: "wgx" }; } },
    });
    const Gfx = loadGfx(ctx);
    ls.reads.length = 0;
    const made = await Gfx.create({}, opts);
    return { name: made && made.name, stored: ls.get(KEY), reads: ls.reads.slice() };
  };
  assert.deepEqual(await bind(null), { name: "tlx", stored: null, reads: [null] });
  assert.deepEqual(await bind("three"), { name: "tlx", stored: "three", reads: ["three"] });
  assert.deepEqual(await bind("webgl2"), { name: null, stored: "webgl2", reads: ["webgl2"] });
  assert.deepEqual(await bind("webgpu"), { name: "wgx", stored: "webgpu", reads: ["webgpu"] });
  assert.deepEqual(await bind("unknown"), { name: "wgx", stored: "unknown", reads: ["unknown"] });
  const skipped = await bind("three", { backend: "webgl2" });
  assert.equal(skipped.name, null);
  assert.deepEqual(skipped.reads, [], "an explicit opts.backend does not read storage");
});

test("boot storedBackendPreference and RendererPicker.readBackend agree after invalid repair", () => {
  const backends = {
    TLX: { async create() { return { name: "tlx" }; } },
    WGX: { async create() { return { name: "wgx" }; } },
  };
  const ls = storage("garbage");
  const ctx = baseCtx(ls, backends);
  seedStore(ctx);
  loadGfx(ctx);
  const boot = loadBoot(ctx);
  loadJs(ctx, "js/perf/gfx-escalation.js");
  loadJs(ctx, "js/perf/renderer-picker.js", { constToVar: true });
  const G = ctx.RendererPicker;
  assert.equal(boot.api.storedBackendPreference().pref, "three");
  assert.equal(G.readBackend(), "three");
  assert.equal(ls.get(KEY), "three");
});

test("a Gfx.create stub still lets the boot reader see the same raw value", () => {
  for (const [stored, raw] of RAW) {
    const ls = storage(stored);
    const ctx = baseCtx(ls, { Gfx: { async create() { return null; } } });
    const boot = loadBoot(ctx);
    ls.reads.length = 0;
    boot.api.storedBackendPreference();
    assert.deepEqual(ls.reads, [raw], `stubbed Gfx, boot raw for ${stored}`);
  }
});

test("with both modules loaded, both readBackendPref exports return the raw table in one storage read", async () => {
  const backends = {
    TLX: { async create() { return { name: "tlx" }; } },
    WGX: { async create() { return { name: "wgx" }; } },
  };
  for (const [stored, raw] of RAW) {
    const ls = storage(stored);
    const ctx = baseCtx(ls, backends);
    const Gfx = loadGfx(ctx);
    const boot = loadBoot(ctx);
    ls.reads.length = 0;
    assert.equal(boot.RendererBoot.readBackendPref(), raw, `module reader for ${stored}`);
    assert.deepEqual(ls.reads, [raw]);
    ls.reads.length = 0;
    assert.equal(Gfx.readBackendPref(), raw, `Gfx reader delegates for ${stored}`);
    assert.deepEqual(ls.reads, [raw], "one read: Gfx.readBackendPref calls RendererBoot.readBackendPref");
    ls.reads.length = 0;
    boot.api.storedBackendPreference();
    assert.deepEqual(ls.reads, [raw], `storedBackendPreference reads once for ${stored}`);
  }
  const ls = storage("unknown");
  const ctx = baseCtx(ls, backends);
  const Gfx = loadGfx(ctx);
  loadBoot(ctx);
  ls.reads.length = 0;
  const made = await Gfx.create({}, {});
  assert.equal(made && made.name, "wgx", "unknown still takes WGX when both modules are loaded");
  assert.deepEqual(ls.reads, ["unknown"]);
  assert.equal(ls.get(KEY), "unknown", "Gfx.create still does not repair an unknown value");
});

test("a throwing storage read is null, and each policy treats that as the unset default", async () => {
  const throwing = () => ({
    getItem() { throw new Error("blocked"); },
    setItem() { throw new Error("blocked"); },
    removeItem() {},
    reads: [],
    get() { return null; },
  });
  const bootLs = throwing();
  const bootCtx = baseCtx(bootLs);
  loadGfx(bootCtx);
  const boot = loadBoot(bootCtx);
  const got = boot.api.storedBackendPreference();
  assert.equal(got.pref, "three");
  assert.equal(got.unset, true);
  const gfxLs = throwing();
  const gfxCtx = baseCtx(gfxLs, { TLX: { async create() { return { name: "tlx" }; } } });
  const Gfx = loadGfx(gfxCtx);
  assert.equal(Gfx.readBackendPref(), null);
  assert.equal((await Gfx.create({}, {})).name, "tlx");
});

test("a webgpu pref with no navigator.gpu, or no WGX loaded, logs its webgl2 fallback (#11344 R2)", async () => {
  for (const [label, extra, want] of [
    ["no navigator.gpu", { navigator: {} }, "Gfx.bind fallback webgl2 (no navigator.gpu)"],
    ["no WGX", {}, "Gfx.bind fallback webgl2 (no WGX)"],
  ]) {
    const ctx = baseCtx(storage("webgpu"), extra);
    const Gfx = loadGfx(ctx);
    const lines = [];
    ctx.Log = { ...ctx.Log, info: (tag, msg) => lines.push(tag + " " + msg) };
    assert.equal(await Gfx.create({}, {}), null, `${label}: falls back`);
    assert.deepEqual(lines, ["gfx " + want], `${label}: one fallback line`);
  }
});
