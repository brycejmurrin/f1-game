/* gfx-debug-overlay.test.mjs — the overlay that exists because a player's
 * hardware is unreachable from here.
 *
 * This session spent rounds chasing a dark three.js/WebGPU frame with no way to
 * read the one number that settles it (GLX.gpuErrors()) on the machine that had
 * the bug: the reporter has no console, and this container has no GPU
 * (vulkaninfo: one PHYSICAL_DEVICE_TYPE_CPU, no /dev/dri). js/perf/gfx-debug-overlay.js
 * turns the renderer's existing hooks into DOM the reporter can read and copy.
 *
 * The cases below run the real overlay in a VM and assert what it does: off by
 * default, no cost when off, every hook guarded, and every line it prints comes
 * from a hook that already existed. Source-text checks remain only for the
 * must-not-ship-eagerly roster (manifest, index.html, lazy-bundles).
 *
 * Run: node --test tests/unit/gfx-debug-overlay.test.mjs  (test:tooling-fast)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const SRC = read("js/perf/gfx-debug-overlay.js");

// The real overlay in a VM: `sandbox` is the page; window is the sandbox unless it names its own.
function load(sandbox) {
  const store = { getItem: () => null };
  const sb = { location: { search: "" }, localStorage: store, sessionStorage: store, performance, ...sandbox };
  if (!("document" in sb)) sb.document = { getElementById: () => null, querySelector: () => null };
  if (!("window" in sb)) sb.window = sb;
  const ctx = vm.createContext(sb);
  vm.runInContext(SRC.replace(/^const GfxDebug\b/m, "var GfxDebug"), ctx, { filename: absSrc("js/perf/gfx-debug-overlay.js") });
  return { ctx, text() { return vm.runInContext("GfxDebug.text()", ctx, { filename: "vm-page:gfx-debug" }); } };
}

// A body that records children, elements that keep their click listeners, and timers run by hand.
function domPage(extra = {}, { noBody = false } = {}) {
  const timers = [], listeners = [];
  const mk = (tag) => ({ tag, style: {}, children: [], parentNode: null, textContent: "", on: {},
    appendChild(c) { c.parentNode = this; this.children.push(c); return c; },
    removeChild(c) { this.children = this.children.filter((x) => x !== c); return c; },
    addEventListener(t, fn) { this.on[t] = fn; } });
  const body = mk("body");
  const document = { body: noBody ? null : body, createElement: mk, getElementById: () => null, querySelector: () => null,
    addEventListener: (t, fn) => listeners.push([t, fn]) };
  const sandbox = { document, setTimeout: (fn) => { timers.push(fn); return timers.length; }, setInterval: () => 1, clearInterval() {},
    Log: { info() {}, warn() {} }, ...extra };
  const page = load(sandbox);
  return { ...page, body, document, listeners, runTimers: () => { while (timers.length) timers.shift()(); } };
}

test("gfx-debug is opt-in and silent otherwise", () => {
  const off = domPage({ DevFlags: { get: () => false }, localStorage: { getItem: () => "1" } });
  off.runTimers();
  assert.equal(off.body.children.length, 0, "the DevFlags registry decides: off means no panel, whatever storage says");
  const flag = domPage({ DevFlags: { get: (k) => k === "gfxdebug" } });
  assert.equal(flag.body.children.length, 0, "install waits a turn of the loop: game.js has not picked a backend yet");
  flag.runTimers();
  assert.equal(flag.body.children.length, 1, "DevFlags gfxdebug arms the overlay");
  // Without DevFlags (a page that skips dev-flags.js) the ?gfxdebug=1 / apex26.gfxDebug storage read still arms it.
  const stored = domPage({ localStorage: { getItem: (k) => (k === "apex26.gfxDebug" ? "1" : null) } });
  stored.runTimers();
  assert.equal(stored.body.children.length, 1, "apex26.gfxDebug=1 arms it");
  const query = domPage({ location: { search: "?x=1&gfxdebug=1" } });
  query.runTimers();
  assert.equal(query.body.children.length, 1, "?gfxdebug=1 arms it");
  const none = domPage();
  none.runTimers();
  assert.equal(none.body.children.length, 0, "no flag anywhere: the player gets nothing");
  // A script that runs before <body>: install waits for DOMContentLoaded, then a turn.
  const early = domPage({ DevFlags: { get: () => true } }, { noBody: true });
  assert.deepEqual(early.listeners.map(([t]) => t), ["DOMContentLoaded"]);
  early.document.body = early.body;
  early.listeners[0][1]();
  early.runTimers();
  assert.equal(early.body.children.length, 1, "the DOMContentLoaded path installs too");
});

test("gfx-debug reports the facts that separate the bug classes", () => {
  // gpuErrors is the whole point: it splits "the frame is wrong" from "the frame was never legally submitted".
  const ls = { "apex26.gfxTlxFail": "adapter lost", "apex26.gfxBackend": "three" };
  const { text } = load({
    localStorage: { getItem: (k) => ls[k] ?? null },
    document: { getElementById: (id) => (id === "game" ? { id: "game", getAttribute: () => "three-webgpu", getContext: () => null } : null), querySelector: () => null },
    GLX: { gpuErrors: () => 2, gpuFirstError: () => "pass  shadow-csm:\n bad bind group",
      __tlx: { backendState: () => ({ api: "webgpu", pin: "auto", isMobile: false, mobileTier: false, liteGpu: false }),
        envState: () => ({ ready: true, blank: true, face: 3 }) } },
  });
  const t = text();
  assert.match(t, /^gpuErrors=2$/m, "the error tally is on screen");
  assert.match(t, /^ {2}first: pass shadow-csm: bad bind group$/m, "and the first message, which names the pass");
  assert.match(t, /^env ready=true blank=true face=3\/6$/m, "env-probe state: a black cube lights the world black");
  assert.match(t, /^three api=webgpu pin=auto/m, "which three backend actually bound");
  assert.match(t, /^TLX REFUSED: adapter lost$/m, "a REFUSED backend explains the screen better than anything else");
  assert.match(t, /^engine=three-webgpu$/m, "the live canvas label, which survives a silent fallback");
});

test("gfx-debug reads only existing hooks and guards every one", () => {
  // A diagnostic that throws is worse than none: it would be blamed for the very frame it was added to explain.
  assert.match(load({}).text(), /^GLX absent — no backend bound$/m, "GLX may not exist yet: the overlay installs before a backend is picked");
  const boom = () => { throw new Error("boom"); };
  const throwing = load({ GLX: { gpuErrors: () => 0, softPresent: boom,
    __tlx: { backendState: boom, envState: boom, skyState: boom, chunkState: boom, postState: boom, memState: boom } } }).text();
  assert.match(throwing, /^backendState threw: boom$/m, "every TLX read is guarded");
  assert.match(throwing, /^mem heap=\S+ rObj=\? geo=\? tex=\?/m, "a throwing memState still pastes the line");
  // Page code uses the BARE global; window.GLX is not the same binding.
  const bare = load({ GLX: { gpuErrors: () => 0 }, window: { GLX: { gpuErrors: () => 99 } } }).text();
  assert.match(bare, /^gpuErrors=0$/m, "the bare GLX global is the one read");
  // An all-zero blit canvas means EITHER a black frame or no blit yet; calling the second one "black" cost a round.
  const zero = { id: "game-soft", width: 2, height: 1, getContext: () => ({ getImageData: () => ({ data: new Uint8ClampedArray(8) }) }) };
  const blank = load({ GLX: { gpuErrors: () => 0 },
    document: { getElementById: (id) => (id === "game-soft" ? zero : null), querySelector: () => null } }).text();
  assert.match(blank, /^frame\(soft\): nothing blitted yet \(not the same as black\)$/m, "an unpainted soft canvas is not a black frame");
});

// Run the real overlay's text() against a stub DOM: which present path it
// names is behaviour, and a source regex cannot tell the branches apart.
function overlayText({ softPresent, gameSoft, game2d }) {
  const img = { data: new Uint8ClampedArray([40, 40, 40, 255, 80, 80, 80, 255]) };
  const ctx2d = { getImageData: () => img };
  const els = {
    game: { id: "game", width: 2, height: 1, getAttribute: () => "wgx", getContext: (t) => (t === "2d" && game2d ? ctx2d : null) },
    "game-soft": gameSoft ? { id: "game-soft", width: 2, height: 1, getContext: () => ctx2d } : null,
  };
  const store = { getItem: () => null };
  const sandbox = {
    document: { getElementById: (id) => els[id] || null, querySelector: () => null },
    location: { search: "" }, localStorage: store, sessionStorage: store, performance,
    GLX: { gpuErrors: () => 0, softPresent: softPresent == null ? undefined : () => softPresent },
  };
  sandbox.window = sandbox;
  const ctx = vm.createContext(sandbox);
  vm.runInContext(SRC.replace(/^const GfxDebug\b/m, "var GfxDebug"), ctx);
  return vm.runInContext("GfxDebug.text()", ctx);
}

test("gfx-debug asks the backend whether it soft-presents before saying native (hunt 4 I6)", () => {
  // WGX soft-presents onto #game itself — no #game-soft — so the DOM-only
  // check printed "native swapchain" over a CPU readback every frame.
  const wgxSoft = overlayText({ softPresent: true, gameSoft: false, game2d: true });
  assert.doesNotMatch(wgxSoft, /native swapchain/, "a soft-presenting backend is not on the swapchain");
  assert.match(wgxSoft, /soft-present onto #game/);
  assert.match(wgxSoft, /frame\(soft\) mean=60\.0 max=80/, "and the luma comes from the blit it really paints");
  const native = overlayText({ softPresent: false, gameSoft: false, game2d: false });
  assert.match(native, /frame: native swapchain \(no 2D readback\)/);
  const glxSoft = overlayText({ softPresent: true, gameSoft: true, game2d: false });
  assert.match(glxSoft, /frame\(soft\) mean=60\.0/, "GLX/TLX keep reading their #game-soft overlay");
  assert.doesNotMatch(glxSoft, /onto #game/);
  const unreadable = overlayText({ softPresent: true, gameSoft: false, game2d: false });
  assert.match(unreadable, /frame\(soft\) unreadable/, "never steal or invent: a non-2D #game reads as unreadable");
});

test("gfx-debug soft luma downscales into SAMPLE_MAX² — never getImageData of the full soft canvas (perf hunt)", () => {
  const calls = [];
  const soft = {
    id: "game-soft", width: 200, height: 100,
    getContext: () => ({
      getImageData: (x, y, w, h) => { calls.push({ w, h, via: "soft" }); return { data: new Uint8ClampedArray(w * h * 4) }; },
    }),
  };
  const sampleGets = [];
  const sampleCanvas = {
    width: 0, height: 0,
    getContext: () => ({
      drawImage: () => { calls.push({ drawImage: 1 }); },
      getImageData: (x, y, w, h) => {
        sampleGets.push({ w, h });
        const data = new Uint8ClampedArray(w * h * 4);
        for (let i = 0; i < data.length; i += 4) data[i] = data[i + 1] = data[i + 2] = 40, data[i + 3] = 255;
        return { data };
      },
    }),
  };
  const store = { getItem: () => null };
  const sandbox = {
    document: {
      getElementById: (id) => (id === "game-soft" ? soft : id === "game" ? { id: "game", getAttribute: () => "three", getContext: () => null } : null),
      querySelector: () => null,
      createElement: () => sampleCanvas,
    },
    location: { search: "" }, localStorage: store, sessionStorage: store, performance,
    GLX: { gpuErrors: () => 0, softPresent: () => true },
  };
  sandbox.window = sandbox;
  const ctx = vm.createContext(sandbox);
  vm.runInContext(SRC.replace(/^const GfxDebug\b/m, "var GfxDebug"), ctx, { filename: absSrc("js/perf/gfx-debug-overlay.js") });
  const text = vm.runInContext("GfxDebug.text()", ctx, { filename: "vm-page:gfx-debug-sample" });
  assert.equal(calls.some((c) => c.drawImage), true);
  assert.equal(sampleGets.length, 1);
  assert.equal(sampleGets[0].w <= 64 && sampleGets[0].h <= 64, true);
  assert.equal(calls.some((c) => c.via === "soft" && c.w === 200 && c.h === 100), false);
  assert.equal(/frame\(soft\) mean=40\.0 max=40/.test(text), true);
});

test("gfx-debug prints the memory line a crash report can paste (#1648)", () => {
  // heap from performance.memory, geometries / textures from the TLX counter, strikes from the governor: one line.
  const img = { data: new Uint8ClampedArray([40, 40, 40, 255]) };
  const store = { getItem: () => null };
  const sandbox = {
    document: { getElementById: (id) => id === "game" ? { id: "game", getAttribute: () => "three", getContext: () => null } : null, querySelector: () => null },
    location: { search: "" }, localStorage: store, sessionStorage: store,
    performance: { memory: { usedJSHeapSize: 80 * 1048576 }, now: () => 0 },
    GLX: {
      gpuErrors: () => 0,
      __tlx: { memState: () => ({ rGeo: 12, rTex: 34, rObj: 56 }) },
    },
    __apex: { renderScale: () => ({ tier: 2, crashStrikes: 1 }) },
  };
  sandbox.window = sandbox;
  const ctx = vm.createContext(sandbox);
  vm.runInContext(SRC.replace(/^const GfxDebug\b/m, "var GfxDebug"), ctx);
  const text = vm.runInContext("GfxDebug.text()", ctx);
  assert.match(text, /mem heap=80\.0MB rObj=56 geo=12 tex=34 tier=2 crashStrikes=1/);
});

test("gfx-debug pastes the desktop detail level, the upper-ladder shed count and the GPU ms (§gov-42)", () => {
  const store = { getItem: () => null };
  const sandbox = {
    document: { getElementById: (id) => id === "game" ? { id: "game", getAttribute: () => "three", getContext: () => null } : null, querySelector: () => null },
    location: { search: "" }, localStorage: store, sessionStorage: store, performance: { now: () => 0 },
    GLX: { gpuErrors: () => 0 },
    GfxQuality: { detail: () => 2, shed: () => 3, cinema: () => true, SHED_ORDER: [1, 2, 3, 4, 5, 6, 7] },
    PerfGov: { gpuMs: () => 11.256 },
  };
  sandbox.window = sandbox;
  const ctx = vm.createContext(sandbox);
  vm.runInContext(SRC.replace(/^const GfxDebug\b/m, "var GfxDebug"), ctx, { filename: absSrc("js/perf/gfx-debug-overlay.js") });
  const line =vm.runInContext("GfxDebug.text()", ctx).split("\n").filter((l) => l.startsWith("detail="));
  assert.deepEqual(line, ["detail=2 shed=3/7 cinema=1 gpuMs=11.26"]);
  delete sandbox.GfxQuality;
  assert.equal(vm.runInContext("GfxDebug.text()", ctx).split("\n").some((l) => l.startsWith("detail=")), false, "no quality module: no line, no throw");
});

test("gpu-game-check reports heap, three memory and an opt-in A-B-A switch (#1648)", () => {
  const ggc = read("tools/gfx/gpu-game-check.mjs");
  assert.match(ggc, /usedJSHeapSize/);
  assert.match(ggc, /m\.geometries = ms\.rGeo/);
  assert.match(ggc, /m\.textures = ms\.rTex/);
  assert.match(ggc, /m\.rObj = ms\.rObj/);
  assert.match(ggc, /--mem-switch/);
  assert.match(ggc, /memSwitch/);
  assert.match(ggc, /\[game-check\] mem heap=/);
});

test("gfx-debug pastes the stall watchdog, which a throw-only loop line hides", () => {
  const store = { getItem: () => null };
  const sandbox = {
    document: { getElementById: (id) => id === "game" ? { id: "game", getAttribute: () => "three", getContext: () => null } : null, querySelector: () => null },
    location: { search: "" }, localStorage: store, sessionStorage: store,
    performance: { now: () => 5000 },
    GLX: { gpuErrors: () => 0 },
    LoopHealth: { state: () => ({
      frames: 4, faults: 0, run: 0, cap: 8, totalCap: 240, stopped: false, lastFault: "", staleMs: 40,
      stall: { watching: true, slowRun: 4, slowFrames: 4, worstMs: 1800, sheds: 1, reloads: 0, act: "shed" },
    }) },
  };
  sandbox.window = sandbox;
  const ctx = vm.createContext(sandbox);
  vm.runInContext(SRC.replace(/^const GfxDebug\b/m, "var GfxDebug"), ctx, { filename: path.join(ROOT, "js/perf/gfx-debug-overlay.js") });
  const text = vm.runInContext("GfxDebug.text()", ctx, { filename: "vm-page:gfx-debug-stall" });
  assert.match(text, /faults=0\/240/, "a slow present is not a throw");
  assert.match(text, /stall: watch=on slow=4 worst=1800ms act=shed sheds=1 reloads=0/);
});

test("gfx-debug can hand the reporter the text", async () => {
  const wrote = [];
  const page = domPage({ DevFlags: { get: () => true }, GLX: { gpuErrors: () => 5 },
    ApexClipboard: { write: (t) => { wrote.push(t); return Promise.resolve(); } } });
  page.runTimers();
  const [btn, pre] = page.body.children[0].children;
  assert.equal(btn.textContent, "COPY");
  btn.on.click();
  assert.deepEqual(wrote, [pre.textContent], "one-click copy hands ApexClipboard the panel's text");
  assert.match(wrote[0], /^gpuErrors=5$/m);
  await Promise.resolve();
  assert.equal(btn.textContent, "COPIED");
  const clip = read("js/core/clipboard.js");
  assert.match(clip, /navigator\.clipboard/, "ApexClipboard owns the clipboard API call");
  assert.match(clip, /execCommand\("copy"\)/,
    "clipboard API needs a secure context — the textarea fallback is what makes it work on plain http");
});

test("gfx-debug obeys the file conventions", () => {
  const { ctx } = load({});
  assert.equal(ctx.window.GfxDebug, vm.runInContext("GfxDebug", ctx), "one file, one global, published on window");
  for (const k of ["text", "stop", "tiers"]) assert.equal(typeof ctx.GfxDebug[k], "function", `GfxDebug.${k}`);
  const manifest = read("tools/manifest.cjs");
  assert.ok(manifest.includes('"js/perf/gfx-debug-overlay.js"'),
    "new-file lockstep: the module roster must list it");
  // #4978: LAZY_DEV, not the boot wall — LazyBundles.bootDevPanels injects it when the gfxdebug flag is set.
  const { LAZY_DEV } = createRequire(import.meta.url)("../../tools/manifest.cjs");
  assert.ok(LAZY_DEV.includes("js/perf/gfx-debug-overlay.js"), "the overlay rides LAZY_DEV");
  assert.doesNotMatch(read("index.html"), /src="js\/perf\/gfx-debug-overlay\.js/, "and has no boot <script> tag");
  assert.match(read("js/core/lazy-bundles.js"), /DevFlags\.get\("gfxdebug"\)[\s\S]*ApexRoster\.LAZY_DEV|ApexRoster\.LAZY_DEV[\s\S]*DevFlags\.get\("gfxdebug"\)/,
    "the injector gates on the same gfxdebug flag the overlay's wanted() reads");
});

test("on GLX the overlay prints the post chain's verdict, so a dark-frame report says whether tonemapping ran (iPhone GLX report)", async () => {
  const { bootGlx } = await import("../helpers/glx-mock.mjs");
  const lineFor = (extensions) => {
    const h = bootGlx({ extensions });
    h.GLX.begin(h.frame());
    const store = { getItem: () => null };
    const sandbox = {
      document: { getElementById: (id) => id === "game" ? { id: "game", getAttribute: () => "webgl2", getContext: () => null } : null, querySelector: () => null },
      location: { search: "" }, localStorage: store, sessionStorage: store, performance,
      GLX: { gpuErrors: () => 0, hdrMode: () => h.GLX.hdrMode(), msaa: () => h.GLX.msaa() },   // the real GLX readouts, no __tlx
    };
    sandbox.window = sandbox;
    const ctx = vm.createContext(sandbox);
    vm.runInContext(SRC.replace(/^const GfxDebug\b/m, "var GfxDebug"), ctx, { filename: path.join(ROOT, "js/perf/gfx-debug-overlay.js") });
    return vm.runInContext("GfxDebug.text()", ctx, { filename: "vm-page:gfx-debug-glx-post" });
  };
  const post = (ext) => {
    const line = lineFor(ext).split("\n").find((l) => l.startsWith("post "));
    return line ? Object.fromEntries(line.slice(5).split(" ").map((kv) => kv.split("="))) : null;
  };
  const half = post(["EXT_color_buffer_half_float"]);
  assert.equal(half && half.hdr, "true", "half-float-only keeps the HDR chain (it lost it to an R11F bloom target before)");
  assert.ok(half && Number.isFinite(+half.msaa), "the msaa count is a number");
  assert.equal(post(["EXT_color_buffer_float"]).hdr, "true");
  assert.equal(post([]).hdr, "false", "an 8-bit device says the tonemapped chain is off instead of saying nothing");
});

test("on TLX the overlay names the ?lab=tlxLite tier when the backend reports it (perf hunt 9, B8)", () => {
  const lineFor = (liteLab) => {
    const store = { getItem: () => null };
    const sandbox = {
      document: { getElementById: (id) => id === "game" ? { id: "game", getAttribute: () => "webgl2", getContext: () => null } : null, querySelector: () => null },
      location: { search: "" }, localStorage: store, sessionStorage: store, performance,
      GLX: { gpuErrors: () => 0, __tlx: { backendState: () => ({ api: "webgl2", isMobile: true, mobileTier: true, liteGpu: false, liteLab }) } },
    };
    sandbox.window = sandbox;
    const ctx = vm.createContext(sandbox);
    vm.runInContext(SRC.replace(/^const GfxDebug\b/m, "var GfxDebug"), ctx, { filename: path.join(ROOT, "js/perf/gfx-debug-overlay.js") });
    return vm.runInContext("GfxDebug.text()", ctx, { filename: "vm-page:gfx-debug-tlx-lite" }).split("\n").find((l) => l.startsWith("mobile="));
  };
  assert.equal(lineFor(true), "mobile=true tier=true lite=false LAB:tlxLite");
  assert.equal(lineFor(false), "mobile=true tier=true lite=false", "no lab: the line is unchanged");
});

// #4978 row 4: the overlay left the boot wall for LAZY_DEV; LazyBundles injects it only when the flag asks.
test("LazyBundles injects LAZY_DEV only under the gfxdebug flag", async () => {
  const bundles = read("js/core/lazy-bundles.js");
  async function boot(flag) {
    const asked = [];
    const ctx = vm.createContext({
      console, Promise, setTimeout, clearTimeout, queueMicrotask, URLSearchParams,
      ApexRoster: { DEFERRED: {}, DEFERRED_EDGES: [], LAZY_AGENT: [], LAZY_EDGES: [], LAZY_RACE: [],
        LAZY_DEV: ["js/perf/gfx-debug-overlay.js"], SCENERY_DIR: "js/circuits/scenery" },
      DevFlags: { get: (k) => k === "gfxdebug" && flag },
      localStorage: { getItem() { return null; } },
      navigator: { userAgent: "apex-game-vm" },
      location: { search: "", hostname: "example.com" },
      Log: { warn() {}, info() {}, error() {}, debug() {} },
      addEventListener() {}, removeEventListener() {},
    });
    ctx.window = ctx;
    vm.runInContext(bundles + "\nthis.LazyBundles = LazyBundles;", ctx, { filename: path.join(ROOT, "js/core/lazy-bundles.js") });
    ctx.LazyBundles.create({ els: {}, loadBackendScripts: async (files) => { asked.push(...files); return true; } });
    await new Promise((r) => setTimeout(r, 0));
    return asked.filter((f) => f === "js/perf/gfx-debug-overlay.js");
  }
  assert.deepEqual(await boot(false), [], "no flag: the player never fetches the overlay");
  assert.deepEqual(await boot(true), ["js/perf/gfx-debug-overlay.js"], "?gfxdebug=1: injected once at boot");
});

// #10618 T5: ?gfxdebug=1 starts a PAINT_MS interval; stop() is exported and is the one teardown that clears it.
test("gfx-debug stop() clears the paint interval and removes the panel (#10618)", () => {
  const intervals = new Map(), cleared = [];
  let nextId = 7;
  const mk = (tag) => ({ tag, style: {}, children: [], parentNode: null, textContent: "",
    appendChild(c) { c.parentNode = this; this.children.push(c); return c; },
    removeChild(c) { this.children = this.children.filter((x) => x !== c); c.parentNode = null; return c; },
    addEventListener() {} });
  const body = mk("body");
  const store = { getItem: () => null };
  const sandbox = {
    document: { body, createElement: mk, getElementById: () => null, querySelector: () => null, addEventListener() {} },
    location: { search: "" }, localStorage: store, sessionStorage: store, performance,
    DevFlags: { get: (k) => k === "gfxdebug" },
    setTimeout: (fn) => { fn(); return 1; },
    setInterval: (fn, ms) => { const id = nextId++; intervals.set(id, ms); return id; },
    clearInterval: (id) => { cleared.push(id); intervals.delete(id); },
    Log: { info() {}, warn() {}, error() {}, debug() {} },
  };
  sandbox.window = sandbox;
  const ctx = vm.createContext(sandbox);
  vm.runInContext(SRC.replace(/^const GfxDebug\b/m, "var GfxDebug"), ctx, { filename: absSrc("js/perf/gfx-debug-overlay.js") });
  assert.equal(intervals.size, 1, "the flag installs the overlay and its paint interval");
  assert.equal(body.children.length, 1, "the panel is in the page");
  const [id] = intervals.keys();
  vm.runInContext("GfxDebug.stop()", ctx);
  assert.deepEqual(cleared, [id], "stop() clears exactly the interval install() started");
  assert.equal(intervals.size, 0);
  assert.equal(body.children.length, 0, "and removes the panel");
  vm.runInContext("GfxDebug.stop()", ctx);
  assert.deepEqual(cleared, [id], "a second stop() is a no-op");
});

test("#13025 m3: back-to-back text() probes never print a false NO FRAME (only the timer paint moves the baseline)", () => {
  const store = { getItem: () => null };
  let t = 5000;
  const sandbox = {
    document: { getElementById: (id) => id === "game" ? { id: "game", getAttribute: () => "three", getContext: () => null } : null, querySelector: () => null },
    location: { search: "" }, localStorage: store, sessionStorage: store,
    performance: { now: () => (t += 3) },   // a few ms between probes: no frame completes in that gap
    GLX: { gpuErrors: () => 0 },
    LoopHealth: { state: () => ({ frames: 900, faults: 0, run: 0, cap: 8, totalCap: 240, stopped: false, lastFault: "", staleMs: 2 }) },
  };
  sandbox.window = sandbox;
  const ctx = vm.createContext(sandbox);
  vm.runInContext(SRC.replace(/^const GfxDebug\b/m, "var GfxDebug"), ctx, { filename: path.join(ROOT, "js/perf/gfx-debug-overlay.js") });
  const a = vm.runInContext("GfxDebug.text()", ctx, { filename: "vm-page:gfx-debug-probe-1" });
  const b = vm.runInContext("GfxDebug.text()", ctx, { filename: "vm-page:gfx-debug-probe-2" });
  for (const text of [a, b]) {
    const loop = text.split("\n").find((l) => l.startsWith("loop: "));
    assert.equal(loop.split("  ")[0], "loop: +900 frames/0ms", "a probe is not a paint: no NO FRAME from a shrunk heartbeat window");
  }
});
