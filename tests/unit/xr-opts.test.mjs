/* XROpts + ApexXR plan — VR settings keys and the non-persisting XR backend pref. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "path";
import vm from "node:vm";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";
import { makeStorage } from "../helpers/storage-faults.mjs";

const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

function bootOpts(lsSeed, ssSeed) {
  const ls = makeStorage(lsSeed);
  const ss = makeStorage(ssSeed);
  const ctx = vm.createContext({
    console, Math,
    localStorage: ls,
    sessionStorage: ss,
    navigator: { xr: {}, gpu: {}, userAgent: "Mozilla/5.0" },
    document: undefined,
    location: { reload() {} },
  });
  seedLog(ctx);
  ctx.GameStore = {
    store: {
      rawRev: 0,
      raw(k) {
        const key = k.startsWith("apex26.") ? k : "apex26." + k;
        return ls.getItem(key);
      },
      rawSet(k, v) {
        const key = k.startsWith("apex26.") ? k : "apex26." + k;
        ls.setItem(key, v);
        this.rawRev++;
        return true;
      },
    },
  };
  vm.runInContext(read("js/xr/xr-plan.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/xr/xr-plan.js") });
  vm.runInContext(read("js/xr/xr-opts.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/xr/xr-opts.js") });
  vm.runInContext(read("js/xr/apex-xr.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/xr/apex-xr.js") });
  return { ctx, ls, ss };
}

test("XROpts defaults: xr off, xrBackend webgl2, comfort vignette off", () => {
  const { ctx } = bootOpts({});
  assert.equal(ctx.XROpts.xr(), false);
  assert.equal(ctx.XROpts.xrBackend(), "webgl2");
  assert.equal(ctx.XROpts.comfortVignette(), false);
});

test("XROpts runtime surface: readers and onCaps; setters, initUI and capsVr sit under _test (#11790 B3)", () => {
  const { ctx } = bootOpts({});
  assert.deepEqual(Object.keys(ctx.XROpts).sort(), ["_test", "comfortVignette", "onCaps", "xr", "xrBackend", "xrInput"]);
  assert.deepEqual(Object.keys(ctx.XROpts._test).sort(),
    ["capsVr", "initUI", "onXrPrefWrite", "requestReload", "setComfortVignette", "setXr", "setXrBackend", "setXrInput", "showHint"]);
  assert.ok(Object.isFrozen(ctx.XROpts) && Object.isFrozen(ctx.XROpts._test));
});

test("XROpts garbage values fall back to defaults", () => {
  const { ctx } = bootOpts({ "apex26.xr": "yes", "apex26.xrBackend": "vulkan" });
  assert.equal(ctx.XROpts.xr(), false);
  assert.equal(ctx.XROpts.xrBackend(), "webgl2");
});

test("XROpts keys use the apex26. prefix", () => {
  const { ctx, ls } = bootOpts({});
  ctx.XROpts._test.setXr(true);
  ctx.XROpts._test.setXrBackend("webgpu");
  assert.equal(ls.getItem("apex26.xr"), "1");
  assert.equal(ls.getItem("apex26.xrBackend"), "webgpu");
  assert.equal(ls.getItem("apex26.gfxBackend"), null, "must not write gfxBackend");
});

test("arming VR does not modify apex26.gfxBackend (plan pref only)", () => {
  const { ctx, ls } = bootOpts({
    "apex26.gfxBackend": "three",
    "apex26.xr": "1",
    "apex26.xrBackend": "webgl2",
    "apex26.xrCaps": "1",
  });
  // Seed caps so the plan sees vr.
  ctx.ApexXR.invalidate();
  const p = ctx.ApexXR.plan(true);
  assert.equal(p.xrMode, "armed");
  assert.equal(p.backendPref, "three", "armed + vr caps ⇒ TLX pref (GLX cannot attach XR)");
  assert.equal(ctx.ApexXR.plan().path, "webgl2", "the shippable TLX+forceGL path");
  assert.equal("forceGL" in ctx.ApexXR.plan(), false, "no reader: the ENTER VR pin sets tlxForceGL");
  assert.equal(ls.getItem("apex26.gfxBackend"), "three", "2D pick untouched");
});

test("ApexXR.plan is not armed when VR mode is off", () => {
  const { ctx } = bootOpts({ "apex26.xrCaps": "1", "apex26.xr": "0" });
  assert.equal(ctx.ApexXR.plan(true).xrMode, "off");
});

test("ApexXR.noteFallback latches sessionStorage and logs", () => {
  const { ctx, ss } = bootOpts({ "apex26.xr": "1", "apex26.xrCaps": "1", "apex26.xrBackend": "webgpu" });
  const entry = ctx.ApexXR.noteFallback("webgpu", "webgl2", "session.enabledFeatures lacked webgpu");
  assert.equal(entry.to, "webgl2");
  assert.equal(ss.getItem("apex26.xrFallback"), "webgl2");
  assert.ok(ctx.ApexXR.fallbacks().some((f) => f.reason.includes("enabledFeatures")));
});

test("ApexXR.fallbacks keeps the plan entries after noteFallback, and caps the live ones (#12545)", () => {
  const { ctx } = bootOpts({ "apex26.xr": "1", "apex26.xrCaps": "1", "apex26.xrBackend": "webgpu" });
  const plain = (v) => JSON.parse(JSON.stringify(v));
  const planned = { from: "webgpu", to: "webgl2", reason: "no XRGPUBinding" };
  assert.deepEqual(plain(ctx.ApexXR.fallbacks()), [planned], "premise: the plan's own entry");
  ctx.ApexXR.noteFallback("webgpu", "none", "requestSession rejected");
  assert.deepEqual(plain(ctx.ApexXR.fallbacks()), [planned, { from: "webgpu", to: "none", reason: "requestSession rejected" }],
    "plan entries first, then the live one");
  for (let i = 0; i < 12; i++) ctx.ApexXR.noteFallback("webgpu", "none", "r" + i);
  const all = ctx.ApexXR.fallbacks();
  assert.equal(all.length, 1 + 8, "live entries capped at 8");
  assert.deepEqual(plain(all.slice(1).map((f) => f.reason)), ["r4", "r5", "r6", "r7", "r8", "r9", "r10", "r11"], "newest kept");
  all.push({});
  assert.equal(ctx.ApexXR.fallbacks().length, 9, "a copy, not the store");
});

test("ApexXR.detect throw keeps a positive xrCaps latch for the plan", async () => {
  const { ctx, ls } = bootOpts({
    "apex26.xr": "1",
    "apex26.xrCaps": "1",
    "apex26.xrBackend": "webgl2",
  });
  ctx.navigator.xr.isSessionSupported = async () => { throw new Error("SecurityError"); };
  const caps = await ctx.ApexXR.detect();
  assert.equal(ls.getItem("apex26.xrCaps"), "1", "throw must not wipe the last positive detect");
  assert.equal(caps.vr, true);
  const p = ctx.ApexXR.plan(true);
  assert.equal(p.xrMode, "armed");
  assert.equal(p.backendPref, "three");
});

test("ApexXR.detect: navigator.xr without isSessionSupported stores no xrCaps \"0\" (#7346 row 9)", async () => {
  const { ctx, ls } = bootOpts({});
  // The one xrCaps writer is the eager XrBoot.storeVrCaps (not loaded here): its localStorage write.
  ctx.XrBoot = { storeVrCaps: (vr) => ls.setItem("apex26.xrCaps", vr ? "1" : "0") };
  const caps = await ctx.ApexXR.detect(true);
  assert.equal(caps.vr, false);
  assert.equal(ls.getItem("apex26.xrCaps"), null, "an xr object that cannot answer is not a definite no");
  ctx.navigator.xr = undefined;
  await ctx.ApexXR.detect(true);
  assert.equal(ls.getItem("apex26.xrCaps"), "0", "no navigator.xr at all is");
});

test("ApexXR.detect(true) while an unforced probe is in flight still runs the forced probe (#10644 X5)", async () => {
  const { ctx } = bootOpts({ "apex26.xrCaps": "1" });
  const probes = [];
  ctx.XrBoot = {
    cachedVr: () => true,
    probeCaps: async (opts) => { probes.push(opts); return false; },
  };
  const first = ctx.ApexXR.detect();
  const forced = ctx.ApexXR.detect(true);
  const [a, b] = await Promise.all([first, forced]);
  assert.equal(a.vr, true, "the unforced call adopts the cached answer");
  assert.equal(probes.length, 1, "the forced call asked probeCaps");
  assert.equal(probes[0] && probes[0].force, true);
  assert.equal(b.vr, false, "the forced answer skipped the cached caps");
  assert.notEqual(a, b);
});

test("ApexXR has no rendererMatchesPlan (no caller; it passed a state that cannot attach)", () => {
  const { ctx } = bootOpts({ "apex26.xr": "1", "apex26.xrCaps": "1" });
  assert.equal(ctx.ApexXR.rendererMatchesPlan, undefined);
});

test("VR MODE / VR RENDERER tooltips describe the pin + reload, not a boot pick", () => {
  const src = read("js/xr/xr-opts.js");
  const titles = [...src.matchAll(/row\.title = "([^"]*)"/g)].map((m) => m[1]);
  assert.ok(titles.length >= 2);
  for (const t of titles) assert.doesNotMatch(t, /boot picks|falls back to that path/i, t);
  assert.match(titles[0], /reloads \(never mid-race\)/);
  assert.match(titles[1], /WebGL2 .*either way/);
});

test("ApexXR.plan records webgpu→webgl2 when XRGPUBinding missing", () => {
  const { ctx } = bootOpts({
    "apex26.xr": "1",
    "apex26.xrBackend": "webgpu",
    "apex26.xrCaps": "1",
  });
  // navigator.gpu is set in harness; XRGPUBinding is not.
  const p = ctx.ApexXR.plan(true);
  assert.equal(p.xrMode, "armed");
  assert.equal(p.path, "webgl2");
  assert.deepEqual(JSON.parse(JSON.stringify(p.fallbacks)), [{ from: "webgpu", to: "webgl2", reason: "no XRGPUBinding" }]);
});

test("#13505 m2: failed VR pref save shows a hint and does not reload", () => {
  const reloads = [];
  const h = bootOpts({});
  h.ctx.location.reload = () => { reloads.push(1); };
  const hint = { textContent: "", hidden: true, className: "", id: "pm-xr-reload" };
  let writeMode;
  h.ctx.document = {
    getElementById(id) {
      if (id === "pm-panel-display") return { appendChild() {}, insertBefore() {} };
      return null;
    },
    createElement(tag) {
      if (tag === "p") return hint;
      return { className: "", hidden: false, textContent: "", title: "", appendChild() {}, setAttribute() {} };
    },
    body: { dataset: {} },
  };
  let wireN = 0;
  h.ctx.SettingRow = {
    build: () => ({ row: { title: "", appendChild() {} } }),
    wire: (_row, o) => { if (++wireN === 1) writeMode = o.write; },
  };
  h.ctx.GameStore.store.rawSet = () => false;
  h.ctx.XROpts._test.initUI();
  writeMode("on");
  assert.equal(reloads.length, 0);
  assert.equal(hint.hidden, false);
  assert.match(hint.textContent, /Could not save VR setting/);
});

test("VR driving input applies live and releases only XR-owned samples", () => {
  const h = bootOpts({}), releases = [];
  h.ctx.Input = { remoteLost: (source) => releases.push(source) };
  assert.equal(h.ctx.XROpts.xrInput(), "controllers");
  assert.equal(h.ctx.XROpts._test.setXrInput("existing"), "existing");
  assert.equal(h.ls.getItem("apex26.xrInput"), "existing");
  assert.deepEqual(releases, ["xr"]);
  h.ctx.GameStore.store.rawSet("xrInput", "controllers");
  assert.equal(h.ctx.XROpts.xrInput(), "controllers", "storage import is visible without a reload");
  h.ls.setItem("apex26.xrInput", "invalid");
  assert.equal(h.ctx.XROpts.xrInput(), "controllers");
});

test("VR COMFORT VIGNETTE defaults off and applies without a reload", () => {
  const h = bootOpts({});
  assert.equal(h.ctx.XROpts.comfortVignette(), false);
  assert.equal(h.ctx.XROpts._test.setComfortVignette(true), true);
  assert.equal(h.ls.getItem("apex26.xrComfortVignette"), "1");
  assert.equal(h.ctx.XROpts.comfortVignette(), true);
  h.ctx.XROpts._test.setComfortVignette(false);
  assert.equal(h.ctx.XROpts.comfortVignette(), false);
  h.ls.setItem("apex26.xrComfortVignette", "yes");
  assert.equal(h.ctx.XROpts.comfortVignette(), false, "garbage stays off");
});
