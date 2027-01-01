/* renderer-boot-timeout.test.mjs — a hung backend step must not leave a dead title.
 *
 * RendererBoot.start() awaits the XR probe, the backend script fetch and the
 * backend's create() (TLX: import("three/webgpu"), requestAdapter,
 * renderer.init → requestDevice) before any menu handler is wired; only
 * gpuAdapterAvailable had a cap. Each step now gives up after BOOT_STEP_MS, the backend is
 * treated as unavailable and GLX takes the canvas. Time is a manual clock here.
 * Run: node --test tests/unit/renderer-boot-timeout.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { absSrc } from "../helpers/abs-src.mjs";
import { makeStorage } from "../helpers/storage-faults.mjs";
import { installRealGfx, deferBackendFakes } from "../helpers/gfx-boot-seam.mjs";

const src = readFileSync(new URL("../../js/render/renderer-boot.js", import.meta.url), "utf8");
const BOOT_STEP_MS = Number(src.match(/let ms = (\d+);/)?.[1] || 15000);
const settle = () => new Promise((r) => setImmediate(r));

const gfxSeam = vm.runInNewContext(readFileSync(new URL("../../js/render/gfx.js", import.meta.url), "utf8") + ";Gfx");
function boot({ stored = "three", gfxCreate, tlxCreate, wgxCreate, loadBackend, xrDetect, noGLX = false, ownerProtocol = false, requestAdapter,
  ls = new Map(stored ? [["apex26.gfxBackend", stored]] : []), ss = new Map(), onReload, build } = {}) {
  const timers = [], warns = [], calls = [];
  let now = 0;
  const ctx = vm.createContext({
    console, Promise,
    ApexRoster: { DEFERRED: { three: ["tlx.js"], webgpu: ["wgx.js"], webgl2: ["glx.js"] } },
    localStorage: makeStorage(ls),
    sessionStorage: makeStorage(ss),
    ApexXR: { detect: xrDetect || (async () => {}) },
    navigator: { gpu: { requestAdapter: requestAdapter || (async () => ({})) } },
    location: { reload() { if (!onReload) throw new Error("no reload expected"); onReload(); } },
    document: { createElement: () => ({}), head: { appendChild() {} } },
    Event: class { constructor(type) { this.type = type; } },
    GLX: noGLX ? {} : { init: () => { calls.push("GLX.init"); return true; } },
    RendererPicker: { showUnavailable() { calls.push("unavailable"); } },
    Log: { warn: (_ns, ...m) => warns.push(m.join(" ")), info() {} },
    // Manual clock: the 8 s caps are fired by the test.
    setTimeout: (fn, ms) => { timers.push({ fn, ms, at: now + ms, live: true }); return timers.length; },
    clearTimeout: (id) => { if (timers[id - 1]) timers[id - 1].live = false; },
  });
  ctx.window = ctx;
  if (build) ctx.__APEX_BUILD = build;
  ctx.dispatchEvent = () => true;
  const on = {};
  for (const o of [ctx, ctx.document]) {
    o.addEventListener = (t, fn) => { (on[t] ||= new Set()).add(fn); };
    o.removeEventListener = (t, fn) => { on[t]?.delete(fn); };
  }
  const page = (t) => { for (const fn of [...(on[t] || [])]) fn({ type: t }); };
  const loadScripts = loadBackend || (async (files) => {
    calls.push(...files);
    deferBackendFakes(ctx, files, { tlxCreate, wgxCreate });
  });
  if (gfxCreate !== undefined) {
    ctx.Gfx = { create: gfxCreate, ...(ownerProtocol ? { createInitOwner: gfxSeam.createInitOwner } : {}) };
  } else {
    installRealGfx(ctx);
  }
  vm.runInContext(src.replace(/^const\b/gm, "var"), ctx);
  const rb = vm.runInContext("RendererBoot", ctx).create({
    $: () => null, els: {}, canvas: { getContext: () => ({}) }, ensureDataHub() {},
    loadBackendScripts: loadScripts,
  });
  const fire = (ms) => { for (const t of timers) if (t.live && t.ms === ms) { t.live = false; t.fn(); } };
  // Moves the clock: every live timer due by then fires, so a re-armed one waits for its new deadline.
  const advance = (ms) => { now += ms; for (const t of [...timers]) if (t.live && t.at <= now) { t.live = false; t.fn(); } };
  return { rb, ls, ss, warns, calls, fire, advance, timers, page, ctx };
}

test("a Gfx.create() that never settles resolves start() with GLX, canary left armed", async () => {
  const h = boot({ gfxCreate: () => new Promise(() => {}) });
  const started = h.rb.start();
  await settle();
  assert.equal(h.ls.get("apex26.gfxBackendProbe"), "three", "armed while create() is out");
  h.fire(BOOT_STEP_MS);
  const r = await started;
  assert.equal(r.bound, false);
  assert.deepEqual(h.calls, ["tlx.js", "GLX.init"], "GLX took the canvas");
  const capSec = BOOT_STEP_MS / 1000;
  assert.equal(h.warns.filter((m) => m.startsWith(`backend three init gave no answer in ${capSec} s`)).length, 1, "logged once (the fallback warning quotes it as its reason)");
  assert.equal(h.ls.get("apex26.gfxBackendProbe"), "three",
    "a hang is a strike candidate: the next boot's canary reverts it, so a hung device costs two boots, not every boot");
  assert.equal(h.ls.get("apex26.gfxBackend"), "three", "the pick itself is untouched");
  assert.equal(h.ls.get("apex26.gfxBootBound"), "webgl2", "the next boot's early preload guesses what this one bound: GLX");
});

test("a backend script fetch that never settles also falls through to GLX (network verdict: canary disarmed)", async () => {
  const h = boot({ loadBackend: (files) => (files.includes("tlx.js") ? new Promise(() => {}) : Promise.resolve()), gfxCreate: async () => { throw new Error("create must not run"); } });
  const started = h.rb.start();
  await settle();
  h.fire(BOOT_STEP_MS);
  const r = await started;
  assert.equal(r.bound, false);
  assert.ok(h.warns.some((m) => /backend script fetch gave no answer/.test(m)));
  assert.equal(h.ls.has("apex26.gfxBackendProbe"), false, "a slow network must not strike the device");
});

test("an XR capability probe that never settles does not hold the boot", async () => {
  const h = boot({ stored: null, xrDetect: () => new Promise(() => {}) });
  const started = h.rb.start();
  await settle();
  h.fire(BOOT_STEP_MS);
  const r = await started;
  assert.equal(r.gfx !== null && r.bound !== undefined, true, "start() resolved");
  assert.ok(h.warns.some((m) => /XR capability probe gave no answer/.test(m)));
});

// #5599: a requestAdapter() that never answers (the eval-time kick AND the probe) is bounded by caps alone. Since #5699 a
// slow adapter on the unset default still gets TLX's own try after the probe's 4 s cap; a TLX create() that then hangs
// too (it would ask the GPU process itself) is cut by the step cap and GLX takes the canvas. Each wait is one armed
// cap, armed in turn, and none is left live. (CI's ~75 s boots were a main thread the browser blocked, which no timer
// can cap; the spec-side cure is shipped-defaults.spec.js's own browser per test.)
test("unset default: a requestAdapter() that never answers reaches GLX on the probe cap, then TLX's step cap", async () => {
  let asks = 0;
  const h = boot({ stored: null, requestAdapter: () => { asks++; return new Promise(() => {}); }, gfxCreate: () => new Promise(() => {}) });
  const started = h.rb.start();
  let done = false;
  started.then(() => { done = true; });
  await settle();
  assert.equal(done, false, "premise: start() waits on the probe");
  const live = () => h.timers.filter((t) => t.live && t.ms >= 1000).map((t) => t.ms);
  assert.deepEqual(live(), [4000], "the probe's cap is the only wait armed");
  h.fire(4000);
  await settle();
  assert.equal(done, false, "TLX gets its own try after the probe cap (#5699)");
  assert.deepEqual(h.calls, ["tlx.js"], "TLX's group is fetched once, GLX not yet touched");
  assert.deepEqual(live(), [BOOT_STEP_MS], "the hung create() is bounded by the step cap alone");
  h.fire(BOOT_STEP_MS);
  const r = await started;
  assert.equal(r.gfx !== null, true, "GLX bound");
  assert.equal(r.bound, false);
  assert.deepEqual(h.calls, ["tlx.js", "GLX.init"], "GLX takes the canvas");
  assert.equal(asks, 1, "the eval-time request is the probe's: boot asks the GPU process once");
  assert.equal(h.ss.get("apex26.gfxAdapterWhy"), "requestAdapter() gave no answer in 4 s");
  assert.deepEqual(live(), [], "no cap left live");
});

test("steps that settle in time are untouched and leave no live timer", async () => {
  const h = boot({ gfxCreate: async () => ({ api: "three" }), loadBackend: async (files) => { h.calls.push(...files); } });
  const r = await h.rb.start();
  assert.equal(r.bound, true);
  assert.equal(r.gfx.api, "three");
  assert.equal(h.ls.get("apex26.gfxBootBound"), "three", "the bound backend is recorded for the next boot's preload");
  assert.deepEqual(h.warns, []);
  // A leaked 8 s timer would fire later and strike a healthy backend (or keep the page alive).
  // (The ms=0 timer is the deliberate one-shot kick (setTimeout(kick, 0)) in renderer-boot.js, not a cap.)
  const caps = h.timers.filter((t) => t.ms >= 1000);
  assert.ok(caps.length > 0, "premise: the caps were armed");
  assert.deepEqual(caps.filter((t) => t.live).map((t) => t.ms), [], "every cap was cleared on success");
});


test("missing GLX fallback script is bounded and failed fetch resolves unavailable", async () => {
  for (const fail of [false, true]) {
    const h = boot({ stored: "webgl2", noGLX: true,
      loadBackend: () => fail ? Promise.reject(new Error("offline")) : new Promise(() => {}) });
    const started = h.rb.start();
    await settle();
    if (!fail) h.fire(BOOT_STEP_MS);
    assert.equal(await started, null);
    assert.equal(h.timers.filter((t) => t.live && t.ms >= 1000).length, 0);
  }
});

// #14934 A2-A4: the fetch wait is progress-aware (#3587). `group` is the script whose fetch the test holds open;
// each h.step() is one more script evaluated 10 s after the last.
function slowFetch(stored, group) {
  let onSettled, finish;
  const h = boot({ stored, noGLX: true, gfxCreate: async () => ({ api: "three" }),
    loadBackend: (files, _edges, opts) => files.includes(group)
      ? new Promise((r) => { onSettled = opts.onSettled; finish = r; }) : Promise.resolve() });
  h.step = async () => { h.advance(10000); onSettled(); await settle(); };
  h.finish = async () => { h.ctx.GLX.init = () => { h.calls.push("GLX.init"); return true; }; finish(); await settle(); };
  return h;
}
for (const [stored, group] of [["webgl2", "glx.js"], ["three", "tlx.js"]]) {
  test(`a slow ${group} fetch that keeps making progress outlives the idle cap`, async () => {
    const h = slowFetch(stored, group);
    const started = h.rb.start();
    await settle();
    for (let i = 0; i < 4; i++) await h.step();
    assert.ok(40000 > BOOT_STEP_MS, "premise: the fetch ran past one idle window");
    await h.finish();
    const r = await started;
    assert.ok(r, "the boot bound a renderer");
    assert.equal(r.bound, stored === "three", "the picked backend bound, not a fallback");
    assert.deepEqual(h.calls, stored === "three" ? [] : ["GLX.init"], "GLX starts only when picked, and no unavailable panel");
    assert.deepEqual(h.warns, []);
  });
}

test("a GLX fetch that trickles forever is stopped by the hard wall cap", async () => {
  const h = slowFetch("webgl2", "glx.js");
  let done = false;
  const started = h.rb.start().then((r) => { done = true; return r; });
  await settle();
  for (let i = 0; i < 5; i++) await h.step();
  assert.equal(done, false, "still waiting at 50 s: progress holds the idle cap off");
  await h.step();
  assert.equal(done, true, "60 s is the wall, progress or not");
  assert.equal(await started, null);
  assert.deepEqual(h.calls, ["unavailable"], "the player gets the panel, not a dead title");
  assert.equal(h.warns.filter((m) => m.startsWith("GLX boot exceeded 60 s")).length, 1);
  assert.deepEqual(h.timers.filter((t) => t.live && t.ms >= 1000), [], "no cap left live");
});

test("a GLX script that lands after the boot gave up builds no context behind the panel", async () => {
  const h = slowFetch("webgl2", "glx.js");
  const started = h.rb.start();
  await settle();
  h.advance(BOOT_STEP_MS);
  assert.equal(await started, null);
  assert.deepEqual(h.calls, ["unavailable"], "premise: the idle cap fired first");
  await h.finish();
  assert.deepEqual(h.calls, ["unavailable"], "GLX.init never runs on the late script");
});

for (const claimed of [false, true]) test(`timed-out alternate relinquishes publication and prevents competing claim (alreadyClaimed=${claimed})`, async () => {
  let owner, finish, reloads = 0;
  const h=boot({ownerProtocol:true,onReload:()=>reloads++,gfxCreate:async (_, opts)=>{
    owner=opts.initOwner;
    if(claimed) owner.canvas.getContext("webgpu");
    await new Promise(r=>{finish=r;});
    assert.equal(owner.canvas.getContext("webgpu"),null,"late continuation cannot claim canvas");
    return {backend:"three"};
  }});
  const pending=h.rb.start(); await settle(); h.fire(BOOT_STEP_MS); const result=await pending;
  assert.equal(owner.active,false);
  if(claimed) assert.equal(result,null,"claimed timeout refuses same-page binding"); else assert.equal(result.bound,false);
  assert.equal(h.calls.includes("GLX.init"),!claimed,"a claimed canvas is never handed to GLX on this page");
  assert.equal(reloads,claimed?1:0,"#4577: a claimed hang reloads once into GLX instead of Graphics unavailable");
  assert.equal(h.calls.includes("unavailable"),false,"no Graphics unavailable panel on either path");
  assert.equal(h.ss.get("apex26.gfxClaimFail"),claimed?"1":undefined,"the reload rides the claim-fail latch");
  finish();await settle();assert.equal(result && result.bound,claimed ? null : false,"late backend never publishes");
});

// #4577: the claimed-hang reload shares the claim-fail latch, so it can never loop. The reloaded
// tab consumes the latch and binds GLX without claiming; a second hang (here: the latch already
// set when the hanging boot ran, the shape blocked or replayed storage would take) does NOT reload.
function claimedHang(opts) {
  return boot({ ownerProtocol: true, ...opts, gfxCreate: async (_, o) => { o.initOwner.canvas.getContext("webgpu"); return new Promise(() => {}); } });
}
test("a claimed hang reloads once; the reloaded tab binds GLX and keeps the hang's strike", async () => {
  const ls = new Map([["apex26.gfxBackend", "three"]]), ss = new Map();
  let reloads = 0;
  const h1 = claimedHang({ ls, ss, onReload: () => { reloads++; h1.page("pagehide"); } });   // a real reload fires pagehide (#14484)
  const p1 = h1.rb.start(); await settle(); h1.fire(BOOT_STEP_MS);
  assert.equal(await p1, null);
  assert.equal(reloads, 1);
  assert.equal(ls.get("apex26.gfxBackendProbe"), "three", "the hang's canary stays armed across the reload");
  const h2 = boot({ ls, ss, gfxCreate: async () => { throw new Error("the reloaded tab must not claim again"); } });
  const r2 = await h2.rb.start();
  assert.equal(r2.bound, false);
  assert.deepEqual(h2.calls, ["GLX.init"], "the reload attaches GLX");
  assert.equal(ss.has("apex26.gfxClaimFail"), false, "the latch is consumed");
  assert.equal(ls.get("apex26.gfxBackendProbe"), "three", "the next cold start strikes the hang, as for an unclaimed one");
  assert.equal(ls.get("apex26.gfxBackend"), "three", "the pick is untouched");
});
test("a claimed refusal reloads once, disarms the canary, and the next cold boot takes no strike (#4817)", async () => {
  const ls = new Map([["apex26.gfxBackend", "three"]]), ss = new Map();
  let reloads = 0;
  const h1 = boot({ ls, ss, ownerProtocol: true, onReload: () => reloads++, gfxCreate: async (_, o) => { o.initOwner.canvas.getContext("webgpu"); return null; } });
  assert.equal(await h1.rb.start(), null);
  assert.equal(reloads, 1);
  assert.equal(ls.has("apex26.gfxBackendProbe"), false, "a refusal is a live tab: canary disarmed");
  const h2 = boot({ ls, ss, gfxCreate: async () => { throw new Error("the reloaded tab must not claim again"); } });
  assert.equal((await h2.rb.start()).bound, false);
  assert.equal(ls.has("apex26.gfxBackendProbe"), false);
  const h3 = boot({ ls, ss });
  await h3.rb.start();
  assert.equal(ls.has("apex26.gfxProbeStrikes"), false, "no strike on the next cold boot");
  assert.equal(ls.get("apex26.gfxBackend"), "three", "the pick survives");
});
// W11 (audit finding 3): TLX's WebGL2 leg claims "webgl2", not "webgpu". Its clean refusal takes the same reload
// (#4851), never "Graphics unavailable" and never a same-page GLX on the context three just let go of.
test("a claimed WebGL2 refusal (TLX's WebGL2 leg) also reloads once into GLX, not Graphics unavailable", async () => {
  const ls = new Map([["apex26.gfxBackend", "three"]]), ss = new Map();
  let reloads = 0;
  const h = boot({ ls, ss, ownerProtocol: true, onReload: () => reloads++, gfxCreate: async (_, o) => { o.initOwner.canvas.getContext("webgl2"); return null; } });
  assert.equal(await h.rb.start(), null);
  assert.equal(reloads, 1);
  assert.deepEqual(h.calls.filter((c) => c === "unavailable" || c === "GLX.init"), [], "no panel, no same-page GLX");
  assert.equal(ss.get("apex26.gfxClaimFail"), "1", "behind the claim-fail latch");
  assert.equal(ls.has("apex26.gfxBackendProbe"), false, "a refusal disarms the canary");
});
test("a second claimed hang does NOT reload: the latch is the only way back in", async () => {
  // The reloaded tab cannot hang again: it consumed the latch and never hands the canvas over
  // (asserted above). What is left is a hang whose latch cannot stick — storage that drops the
  // write. Reloading there would replay the hang forever, so it must show the panel instead.
  const ss = new Map();
  ss.set = function () { return this; };   // writes vanish, reads see nothing
  const h = claimedHang({ ss, onReload: () => assert.fail("a hang without a readable latch reloaded") });
  const p = h.rb.start(); await settle(); h.fire(BOOT_STEP_MS);
  assert.equal(await p, null);
  assert.deepEqual(h.calls.filter((c) => c === "unavailable"), ["unavailable"], "Graphics unavailable, once");
});

test("known asynchronous GPU failure gets one compatibility card with explicit guarded recovery", async () => {
  const byId = new Map(), timers = [], prefs = new Map(), session = new Map(), sentinel = [], copied = [];
  let reloads = 0, focused = null, toggleLayer = null;
  const dialogs = [], layers = [];
  function append(child) {
    if (child.parentNode) child.parentNode.children = child.parentNode.children.filter((item) => item !== child);
    child.parentNode = this; this.children.push(child);
  }
  const doc = {
    body: { dataset: { race: "1" }, children: [], appendChild: append },
    querySelectorAll: () => dialogs.filter((dialog) => dialog.open),
    addEventListener(name, fn) { if (name === "toggle") toggleLayer = fn; },
    getElementById: (id) => byId.get(id) || null,
    createElement(tag) {
      const el = { tagName: tag.toUpperCase(), style: {}, dataset: {}, children: [], hidden: false,
        classList: { add() {}, remove() {} }, setAttribute(k, v) { this[k] = v; }, hasAttribute(k) { return k in this; },
        appendChild: append, focus() { focused = this; },
        showPopover() { this.popped = true; layers.push(this); }, hidePopover() { this.popped = false; },
        matches(selector) { return selector === ":popover-open" && !!this.popped; } };
      Object.defineProperty(el, "id", { get() { return this._id; }, set(v) { this._id = v; byId.set(v, this); } });
      return el;
    },
  };
  const context = vm.createContext({
    console, Promise, Log: { info() {} },
    GameStore: { store: { raw: (k) => prefs.get(k) ?? null, rawSet: (k,v) => prefs.set(k,v), rawDel: (k) => prefs.delete(k) } },
    sessionStorage: { getItem: (k) => session.get(k) ?? null, removeItem: (k) => session.delete(k) },
    navigator: {}, PerfGov: { sentinelArm: (v) => sentinel.push(v) }, location: { reload() { reloads++; } },
    setTimeout(fn, delay) { timers.push({ fn, delay }); return timers.length; }, clearTimeout() {},
  });
  context.window = context;
  // The picker's production confirmation/reload policy is exercised, not a
  // hand-written imitation of the two-tap guard.
  vm.runInContext(readFileSync(new URL("../../js/perf/renderer-picker.js", import.meta.url), "utf8"), context);
  context.document = doc;
  const recovery = vm.runInContext(readFileSync(new URL("../../js/render/shared/compatibility-recovery.js", import.meta.url), "utf8") + ";GfxRecovery", context);
  let backend = { api: "webgpu" };
  const ui = recovery.create({ document: doc, backendState: () => backend, clipboard: async (text) => { copied.push(JSON.parse(text)); return true; } });
  const err = { message: "Instance dropped in popErrorScope", stack: "OperationError at vendor/three-0.187.0/three.webgpu.min.js:2:10" };
  assert.equal(ui.handle("rejection", new Error("fetch failed")), false);
  assert.equal(ui.handle("rejection", { message: err.message, stack: "app.js:1" }), false);
  assert.equal(ui.handle("rejection", err), true);
  const card = byId.get("gfx-recovery"), retry = card.children.find((e) => e.textContent === "USE WEBGL2 AND RELOAD");
  assert.equal(focused, retry);
  for (let i = 0; i < 8; i++) assert.equal(ui.handle("rejection", err), true);
  assert.equal(doc.body.children.length, 1, "errors do not multiply cards or steal focus");
  assert.equal(ui.state().occurrences, 9);
  const modal = doc.createElement("dialog"); modal.open = true; dialogs.push(modal); doc.body.appendChild(modal);
  toggleLayer({ target: modal, newState: "open" });
  const layersBeforeDetails = layers.length;
  const details = card.children[card.children.length - 1];
  toggleLayer({ target: details, newState: "open" });
  toggleLayer({ target: details, newState: "closed" });
  assert.equal(layers.length, layersBeforeDetails, "DETAILS inside the card does not hide and reshow the popover");
  assert.equal(card.parentNode, modal, "recovery is inside the modal, not inert behind it");
  assert.equal(layers[layers.length - 1], card, "recovery is promoted above a later modal");
  const otherPopover = doc.createElement("aside"); otherPopover.setAttribute("popover", "auto"); otherPopover.showPopover();
  toggleLayer({ target: otherPopover, newState: "open" });
  assert.equal(layers[layers.length - 1], card, "later popovers do not hide recovery");
  modal.open = false; toggleLayer({ target: modal, newState: "closed" });
  assert.equal(card.parentNode, doc.body, "closed dialog no longer owns the recovery card");
  assert.match(card.children[card.children.length - 1].children[1].style.cssText, /--fs-2/);
  card.children.find((e) => e.textContent === "DISMISS").onclick();
  ui.handle("rejection", err);
  assert.equal(card.hidden, true, "dismissed card stays dismissed despite repeated rejection");
  await card.children.find((e) => e.textContent === "COPY DIAGNOSTICS").onclick();
  assert.equal(copied[0].occurrences, 10);
  retry.onclick();
  assert.equal(prefs.has("apex26.gfxBackend"), false, "first in-race tap only arms");
  assert.equal(reloads, 0); assert.equal(retry.dataset.armed, "1");
  retry.onclick();
  assert.equal(prefs.get("apex26.gfxBackend"), "webgl2");
  assert.deepEqual(sentinel, [false]);
  assert.equal(retry.disabled, true);
  timers.find((t) => t.delay === 350).fn();
  assert.equal(reloads, 1);
  backend = { api: "webgl2" };
  assert.equal(ui.handle("rejection", err), false, "no universal GPU-failure classification");
});

test("a known WebGPU failure is claimed in capture so the raw overlay does not also run", () => {
  const listeners = [];
  const context = vm.createContext({
    console, Promise, Log: { info() {} },
    GLX: { backendState: () => ({ api: "webgpu" }) },
    document: {
      body: { appendChild() {}, children: [] },
      createElement() {
        return { style: {}, dataset: {}, children: [], hidden: false, setAttribute() {}, appendChild() {}, focus() {},
          showPopover() {}, hidePopover() {} };
      },
      addEventListener() {},
      querySelectorAll: () => [],
    },
    addEventListener(type, fn, capture) { listeners.push({ type, fn, capture }); },
    __apexErrors: [],
  });
  context.window = context;
  vm.runInContext(readFileSync(new URL("../../js/render/shared/compatibility-recovery.js", import.meta.url), "utf8"), context, { filename: absSrc("js/render/shared/compatibility-recovery.js") });
  // A thrown error arrives as `error`, a rejected promise as `unhandledrejection` (#14934 A11): both are claimed.
  let claimed = 0;
  for (const [type, field] of [["error", "error"], ["unhandledrejection", "reason"]]) {
    const hook = listeners.find((l) => l.type === type && l.capture === true);
    assert.ok(hook, `the recovery hook listens for ${type} in the capture phase`);
    let stopped = false;
    hook.fn({
      [field]: { message: "Instance dropped in popErrorScope", stack: "at vendor/three-0.187.0/three.webgpu.min.js:2:10" },
      preventDefault() {},
      stopImmediatePropagation() { stopped = true; },
    });
    assert.equal(stopped, true, "a known failure stops the shell's bubble overlay");
    assert.equal(context.__apexErrors.length, ++claimed, "the diagnostic ring still records the failure");
    stopped = false;
    hook.fn({ [field]: new Error("ordinary rejection"), preventDefault() {}, stopImmediatePropagation() { stopped = true; } });
    assert.equal(stopped, false, `an unrelated ${type} still reaches the shell`);
  }
});

// #2285: a WGX/TLX pick that lands on GLX must say WHY, on the console and in
// sessionStorage apex26.gfxFallbackWhy (read by __apex.diag().env.backendFallback).
// Each of these paths used to bind GLX with no gfxWgxFail and no warning.
const WHY = "apex26.gfxFallbackWhy";
test("a null adapter on a WGX pick falls back loudly", async () => {
  const h = boot({ stored: "webgpu", requestAdapter: async () => null });
  const r = await h.rb.start();
  assert.equal(r.bound, false);
  assert.match(h.ss.get(WHY) || "", /requestAdapter\(\) returned null/);
  assert.equal(h.warns.filter((m) => m.includes("WebGL2 instead of webgpu")).length, 1, "one warning names the pick");
});

test("a SLOW adapter on a WGX pick still tries WGX, and a refusal names the slow probe", async () => {
  // Measured: SwiftShader's first requestAdapter() took up to 3 s at loadavg 4
  // against the probe's 4 s cap; a miss used to skip WGX outright with no reason.
  let created = 0;
  const h = boot({ stored: "webgpu", requestAdapter: () => new Promise(() => {}), gfxCreate: async () => { created++; return null; } });
  const started = h.rb.start();
  await settle();
  h.fire(4000);
  await started;
  assert.ok(h.calls.includes("wgx.js") && created === 1, "a slow adapter is not an absent one: WGX gets its own try");
  assert.match(h.ss.get(WHY) || "", /webgpu create\(\) refused.*requestAdapter\(\) gave no answer in 4 s/);
  const ok = boot({ stored: "webgpu", requestAdapter: () => new Promise(() => {}), gfxCreate: async () => ({ api: "webgpu" }) });
  const s2 = ok.rb.start(); await settle(); ok.fire(4000);
  assert.equal((await s2).bound, true, "and binds when WGX answers");
});

// Hunt 2026-11-18 (2) row 4 (#5699): the UNSET default (Bryce's iPhone) treated a slow adapter as absent and bound
// GLX for the session. Like the WGX pick above, it now still tries TLX; a null adapter still keeps GLX.
test("a SLOW adapter on the unset default still tries TLX; a null one keeps GLX", async () => {
  let created = 0;
  const h = boot({ stored: null, requestAdapter: () => new Promise(() => {}), gfxCreate: async () => { created++; return { api: "three" }; } });
  const started = h.rb.start();
  await settle();
  h.fire(4000);
  const r = await started;
  assert.equal(created, 1, "TLX gets its own try after the 4 s cap");
  assert.equal(r.bound, true);
  assert.equal(h.ss.get("apex26.gfxAdapterWhy"), "requestAdapter() gave no answer in 4 s", "the boot probe's miss is still recorded");
  let created2 = 0;
  const none = boot({ stored: null, requestAdapter: async () => null, gfxCreate: async () => { created2++; return { api: "three" }; } });
  assert.equal((await none.rb.start()).bound, false);
  assert.equal(created2, 0, "a null adapter never fetches three");
});

test("a create() that refuses without its own reason still records one", async () => {
  const h = boot({ stored: "webgpu", gfxCreate: async () => null });
  await h.rb.start();
  assert.match(h.ss.get(WHY) || "", /webgpu create\(\) refused/);
});

test("a hung create() and a hung fetch name their step", async () => {
  const h = boot({ stored: "webgpu", gfxCreate: () => new Promise(() => {}) });
  const started = h.rb.start(); await settle(); h.fire(BOOT_STEP_MS); await started;
  assert.match(h.ss.get(WHY) || "", /backend webgpu init gave no answer/);
  const f = boot({ stored: "webgpu", loadBackend: () => new Promise(() => {}) });
  const s2 = f.rb.start(); await settle(); f.fire(BOOT_STEP_MS); await s2;
  assert.match(f.ss.get(WHY) || "", /backend script fetch gave no answer/);
});

test("an explicit WEBGL2 pick records no fallback, and a later bind clears an old one", async () => {
  const h = boot({ stored: "webgl2" });
  await h.rb.start();
  assert.equal(h.ss.get(WHY), undefined);
  const b = boot({ stored: "three", gfxCreate: async () => ({ api: "three" }) });
  b.ss.set(WHY, "stale");
  await b.rb.start();
  assert.equal(b.ss.get(WHY), undefined, "a bound pick clears the previous boot's reason");
});

test("the boot probe's adapter rides to Gfx.create, so TLX need not ask the GPU process again", async () => {
  const adapter = { tag: "probe" };
  let asked = 0, seen;
  const h = boot({ stored: null, requestAdapter: async () => { asked++; return adapter; }, gfxCreate: async (_c, opts) => { seen = opts; return { api: "three" }; } });
  await h.rb.start();
  assert.equal(asked, 1, "the unset default probes once");
  assert.equal(seen && seen.adapter, adapter, "Gfx.create got the probe's adapter");
  // An explicit pick runs no probe; the eval-time adapter rides along, so TLX's sniff does not ask again (A·H15).
  let seen2, asked2 = 0;
  const pick = boot({ stored: "three", requestAdapter: async () => { asked2++; return adapter; }, gfxCreate: async (_c, opts) => { seen2 = opts; return { api: "three" }; } });
  await pick.rb.start();
  assert.equal(seen2 && seen2.adapter, adapter, "an explicit THREE pick hands the eval-time adapter to Gfx.create");
  assert.equal(asked2, 1, "and asks the GPU process once");
});

test("#16427: the adapter is asked for as three asks on that device: low-power on a phone or WebKit only", () => {
  for (const [glx, want] of [[{ isMobile: true }, { powerPreference: "low-power" }], [{ isWebKit: true }, { powerPreference: "low-power" }], [{}, undefined]]) {
    const asks = [];
    const ctx = vm.createContext({ GLX: glx, localStorage: { getItem: () => null }, sessionStorage: { getItem: () => null },
      navigator: { gpu: { requestAdapter: async (o) => { asks.push(o); return null; } } } });
    vm.runInContext(src.replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/render/renderer-boot.js") });
    assert.equal(JSON.stringify(asks), JSON.stringify([want]), JSON.stringify(glx));
  }
});

// A·H15 load hunt (2026-10-24, docs/notes/LOAD-HUNT-2026-10-24.md): start() asked for the adapter only after game.js
// had evaluated (warm SW boot, 150 ms RTT: probe 840 -> 1405 ms, this file evaluated at ~350 ms). The request now goes
// out when renderer-boot.js evaluates, for a THREE or WGX guess, and start() consumes it instead of asking again.
test("the adapter request leaves at eval time for a THREE/WGX guess, and start() consumes it", async () => {
  for (const stored of [null, "three", "webgpu"]) {
    let asked = 0;
    const h = boot({ stored, requestAdapter: async () => { asked++; return { tag: "early" }; }, gfxCreate: async () => ({ api: stored || "three" }) });
    assert.equal(asked, 1, (stored || "unset") + ": requestAdapter() is out before start() runs");
    const r = await h.rb.start();
    assert.equal(r.bound, true, (stored || "unset") + ": the backend still binds");
    assert.equal(asked, 1, (stored || "unset") + ": start() asks no second time");
  }
});

test("a GLX guess asks the GPU process nothing at eval", async () => {
  for (const [stored, extra, why] of [["webgl2", null, "an explicit WebGL2 pick"], ["three", ["apex26.gfxBackendProbe", "three"], "an armed canary"], ["three", ["apex26.gfxBootBound", "webgl2"], "a THREE pick whose last boot bound GLX"]]) {
    let asked = 0;
    const ls = new Map([["apex26.gfxBackend", stored], ...(extra ? [extra] : [])]);
    const ctx = vm.createContext({
      localStorage: { getItem: (k) => (ls.has(k) ? ls.get(k) : null), setItem() {}, removeItem() {} },
      sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
      navigator: { gpu: { requestAdapter: async () => { asked++; return {}; } } },
      document: { createElement: () => ({}), head: { appendChild() {} } },
    });
    vm.runInContext(src.replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/render/renderer-boot.js") });
    assert.equal(asked, 0, why);
  }
});

test("an explicit THREE pick whose early adapter hangs or rejects hands null after the cap, and TLX asks itself", async () => {
  let seen = "unset";
  const hung = boot({ stored: "three", requestAdapter: () => new Promise(() => {}), gfxCreate: async (_c, opts) => { seen = opts.adapter; return { api: "three" }; } });
  const started = hung.rb.start();
  await settle();
  assert.equal(seen, "unset", "create() waits on the early adapter's cap, not past it");
  hung.fire(4000);
  assert.equal((await started).bound, true);
  assert.equal(seen, null, "a hung early adapter rides as null");
  let seen2 = "unset";
  const bad = boot({ stored: "three", requestAdapter: () => Promise.reject(new Error("refused")), gfxCreate: async (_c, opts) => { seen2 = opts.adapter; return { api: "three" }; } });
  assert.equal((await bad.rb.start()).bound, true);
  assert.equal(seen2, null, "a rejected early adapter rides as null");
});

// #5942: BOOT_STEP_MS wraps Gfx.create(), and TLX's create() includes the ~1.16 MB three island import.
// Two slow first loads on cellular struck the canary twice and retired three for good. A create() that
// times out while the owner says the vendor import is still downloading is a network stall: no strike.
function stalledImport(ls) {
  return boot({ ownerProtocol: true, ls, gfxCreate: (_, opts) => { opts.initOwner.importing_(true); return new Promise(() => {}); } });
}
test("#5942: two create() timeouts during the three import, then a good boot: three is not retired", async () => {
  const ls = new Map([["apex26.gfxBackend", "three"]]);
  for (let i = 0; i < 2; i++) {
    const h = stalledImport(ls);
    const started = h.rb.start(); await settle(); h.fire(BOOT_STEP_MS);
    const r = await started;
    assert.equal(r.bound, false, "this boot falls through to GLX");
    assert.equal(ls.has("apex26.gfxBackendProbe"), false, "a download stall disarms the canary: no strike");
    assert.ok(h.warns.some((m) => /three module download gave no answer/.test(m)), "the reason names the download");
  }
  assert.equal(ls.get("apex26.gfxBackend"), "three", "the pick survives");
  assert.equal(ls.has("apex26.gfxRetired"), false);
  assert.equal(ls.has("apex26.gfxProbeStrikes"), false, "no strike was recorded");
  let tried = 0;
  const good = boot({ ls, gfxCreate: async () => { tried++; return { api: "three" }; } });
  const r = await good.rb.start();
  assert.equal(tried, 1, "the next boot still tries three");
  assert.equal(r.bound, true);
});

test("#5942: a create() that hangs AFTER the import still strikes (real-hang protection intact)", async () => {
  const ls = new Map([["apex26.gfxBackend", "three"]]);
  // hang (armed) → strike 1, GLX this boot → hang again (armed) → strike 2 retires.
  for (let i = 0; i < 4; i++) {
    const h = boot({ ownerProtocol: true, ls, gfxCreate: (_, opts) => {
      opts.initOwner.importing_(true); opts.initOwner.importing_(false); return new Promise(() => {}); } });
    const started = h.rb.start(); await settle(); h.fire(BOOT_STEP_MS); await started;
  }
  assert.equal(ls.get("apex26.gfxBackend"), "webgl2", "two armed boots retire a device that hangs in init");
  assert.match(ls.get("apex26.gfxRetired") || "", /^three:/);
});

test("#5942: a retirement expires on a new build with one strike left; the same build keeps it", async () => {
  const retiredLs = () => new Map([["apex26.gfxBackend", "webgl2"], ["apex26.gfxRetired", "three:1700"]]);
  let tried = 0;
  const create = async () => { tried++; return { api: "three" }; };
  const same = boot({ ls: retiredLs(), build: 1700, gfxCreate: create });
  assert.equal((await same.rb.start()).bound, false, "same build: still retired");
  assert.equal(tried, 0);
  assert.equal(same.ls.get("apex26.gfxRetired"), "three:1700");
  const next = boot({ ls: retiredLs(), build: 1701, gfxCreate: create });
  assert.equal((await next.rb.start()).bound, true, "a new build tries three again");
  assert.equal(tried, 1);
  assert.equal(next.ls.get("apex26.gfxBackend"), "three");
  assert.equal(next.ls.has("apex26.gfxRetired"), false);
  assert.equal(next.ls.get("apex26.gfxProbeStrikes"), "three:1", "one strike left: a backend that still dies re-retires on its first kill");
});

// #7045 (#6861 phase 4, D-058): GLX is the landing spot of every backend failure. With the adapter stubbed to null
// and TLX's create() THROWING (not answering null), an explicit THREE pick still binds GLX and records why; the
// unset default with no adapter binds GLX without fetching three. The browser twin: tests/specs/glx-fallback.spec.js.
test("#7045: no adapter + a TLX create() that throws picks GLX and records gfxFallbackWhy", async () => {
  // The shipped seam (gfx.js) around a TLX whose create() throws, so the throw is caught where production catches it.
  const gfxSrc = readFileSync(new URL("../../js/render/gfx.js", import.meta.url), "utf8");
  const realGfx = vm.runInNewContext(gfxSrc + ";Gfx", {
    TLX: { create: async () => { throw new Error("forced TLX failure"); } },
    Log: { info() {}, warn() {} }, localStorage: { getItem: () => null },
  }, { filename: absSrc("js/render/gfx.js") });
  const h = boot({ stored: "three", requestAdapter: async () => null, gfxCreate: (c, o) => realGfx.create(c, o) });
  const r = await h.rb.start();
  assert.equal(r.bound, false, "no deferred backend bound");
  assert.deepEqual(h.calls, ["tlx.js", "GLX.init"], "TLX was fetched and refused, then GLX took the canvas");
  assert.equal(h.ss.get("apex26.gfxBound"), "webgl2", "the bind is published as WebGL2");
  assert.equal(h.ss.get(WHY), "three create() refused without a reason", "gfxFallbackWhy names the refused pick");
  assert.equal(h.warns.filter((m) => m.includes("WebGL2 instead of three")).length, 1, "one warning names the pick");
  const none = boot({ stored: null, requestAdapter: async () => null, gfxCreate: async () => { throw new Error("must not run"); } });
  const r2 = await none.rb.start();
  assert.equal(r2.bound, false);
  assert.deepEqual(none.calls, ["GLX.init"], "no adapter: GLX, three never fetched");
  assert.equal(none.ss.get("apex26.gfxAdapterWhy"), "requestAdapter() returned null");
});

test("#13159: real Gfx — TLX.create() resolving null binds GLX (not only throws)", async () => {
  const h = boot({ stored: "three", requestAdapter: async () => ({}), tlxCreate: async () => null });
  const r = await h.rb.start();
  assert.equal(r.bound, false, "Gfx returned null so RendererBoot stays on GLX");
  assert.deepEqual(h.calls, ["tlx.js", "GLX.init"], "GLX.init ran after TLX refused");
  assert.equal(h.ss.get("apex26.gfxBound"), "webgl2", "session publishes WebGL2 as the bound backend");
});

test("#13159: real Gfx — WGX.create() resolving null binds GLX", async () => {
  const h = boot({ stored: "webgpu", requestAdapter: async () => ({}), wgxCreate: async () => null });
  const r = await h.rb.start();
  assert.equal(r.bound, false);
  assert.ok(h.calls.includes("wgx.js") && h.calls.includes("GLX.init"), "WGX was tried then GLX attached");
  assert.equal(h.ss.get("apex26.gfxBound"), "webgl2");
});
