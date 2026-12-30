/* gfx-preset-rule.test.mjs — GfxQuality.presetRule / presetDefault (the "Use preset · On|Off" text and the
 * "Preset:" help line of SETTINGS › GRAPHICS › Graphics details) agree with what each option's consumer
 * actually turns on, for every row the UI lists, at all six presets, with no overrides and nothing shed.
 *
 * Run: node --test tests/unit/gfx-preset-rule.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { bootGlx } from "../helpers/glx-mock.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";
import { seedLogGlobal } from "../helpers/seed-log.mjs";
import { seedStoreGlobal } from "../helpers/seed-store.mjs";
import { ROOT } from "../helpers/root.mjs";

seedLogGlobal();
seedStoreGlobal();
const QSRC = fs.readFileSync(path.join(ROOT, "js/perf/quality-preset.js"), "utf8");
const UI = fs.readFileSync(path.join(ROOT, "js/ui/desktop-graphics.js"), "utf8");
// The rows the UI lists: `name: ["Label", "Explanation"]` entries of the groups table.
const ROWS = [...UI.matchAll(/^\s+(\w+): \["[^"]+", "/gm)].map(m => m[1]);
const PRESETS = ["low", "medium", "high", "ultra", "extreme", "apex"];

function boot(preset) {
  // APEX is stored as EXTREME plus the gfxApex flag (quality-preset.js).
  GameStore.store.set("gfxPreset", preset === "apex" ? "extreme" : preset);
  GameStore.store.set("gfxApex", preset === "apex");
  GameStore.store.set("gfxFeatureOverrides", {});
  for (const k of ["apex26.gfxDetail", "apex26.gfxHoldExtras", "apex26.tlxAgx"]) GameStore.store.rawSet(k, "");
  return eval(QSRC + ";GfxQuality");
}
// What the consumer turns on with no override: feature() for FEATURES / automatic / opt-in rows; the reads named in
// quality-preset.js's PRESET_FROM comment for the rest.
function consumer(Q, name) {
  if (["msaa", "sunMap", "carMap", "envMap", "envProbe", "anisotropy", "rivalLod"].includes(name)) return Q.option(name, Q.detail() > 0);
  if (["hexTiling", "wallBlend", "detailNormal", "gravelRelief"].includes(name)) return Q.option(name, Q.feature("matDetail"));
  if (name === "agx") return Q.option(name, Q.detail() >= 2 && GameStore.store.raw("apex26.tlxAgx") === "1");
  if (Q.FEATURES[name] === 3) { Q.setCinema(true); const on = Q.feature(name); Q.setCinema(false); return on; }
  return Q.feature(name);
}

test("the UI table parses to every row", () => {
  assert.ok(ROWS.length >= 50, `rows ${ROWS.length}`);
  assert.deepEqual(["msaa", "agx", "dof", "gravelDebris", "hexTiling", "rivalLiveryLod"].filter(n => !ROWS.includes(n)), []);
});

for (const preset of PRESETS) {
  test(`presetDefault matches the consumer on ${preset.toUpperCase()}`, () => {
    const Q = boot(preset);
    for (const name of ROWS) assert.equal(Q.presetDefault(name, preset), consumer(Q, name), `${name} on ${preset}`);
  });
}

test("presetRule names the lowest preset that turns a row on", () => {
  const Q = boot("high");
  const order = { high: 2, ultra: 3, extreme: 4, cinema: 4, apex: 5 };
  for (const name of ROWS) {
    const rule = Q.presetRule(name);
    const first = PRESETS.findIndex(p => Q.presetDefault(name, p));
    assert.equal(rule == null ? -1 : order[rule], first, name);
  }
  assert.equal(Q.presetRule("gravelDebris"), "high");
  assert.equal(Q.presetRule("msaa"), "ultra");
  assert.equal(Q.presetRule("hexTiling"), "extreme");
  assert.equal(Q.presetRule("dof"), "cinema");
  assert.equal(Q.presetRule("contactSS"), "apex");
  assert.equal(Q.presetRule("aerialPersp"), "apex");
  assert.equal(Q.presetRule("agx"), null);
  assert.equal(Q.presetRule("tyreWearVisual"), null);
});

test("phones: every shown row is off unless turned on, at every preset", () => {
  globalThis.GLX = { isMobile: true };
  try {
    for (const preset of ["low", "medium", "high"]) {
      const Q = boot(preset);
      const shown = ROWS.filter(n => Q.supportsOption(n));
      assert.ok(shown.length >= 10, `phone rows ${shown.length}`);
      for (const name of shown) {
        assert.equal(Q.presetRule(name), null, name);
        assert.equal(Q.presetDefault(name, preset), false, `${name} ${preset}`);
        assert.equal(consumer(Q, name), false, `consumer ${name} ${preset}`);
      }
    }
  } finally { delete globalThis.GLX; }
});

test("the Graphics panel's shed note (#6486 F3): empty at 0, else the count and each row's name", () => {
  const t = eval(UI + ";DesktopGraphics").shedText;
  assert.equal(t([]), "");
  assert.equal(t(null), "");
  assert.equal(t(["ssgi"]), "1 effect reduced to hold frame rate: Screen-space indirect lighting.");
  assert.equal(t(["ssgi", "superSample"]), "2 effects reduced to hold frame rate: Screen-space indirect lighting, 1.5× supersampling.");
});

test("the Use-preset label follows the viewport width, not the UA (#6461 row 7)", () => {
  const t = eval(UI + ";DesktopGraphics").presetLabel;
  assert.equal(t("Off", true, 852), "Preset");                 // a UA-detected phone
  assert.equal(t("Off", false, 852), "Preset · Off");          // iPhone 15 landscape, UA not a phone: short, true value
  assert.equal(t("On", false, 393), "Preset · On");
  assert.equal(t("Off", false, 1728), "Use preset · Off");     // 16-inch MacBook
});

// #15474: the reflection probe's row named its default from the preset alone, so it missed the saved CAR REFLECTIONS pick.
// Mounts the real panel and compares the row's first option with RendererPicker.envProbeOn, the rule tlx.js boots on.
function probeRow(preset, { key = null, details = {}, soft = false, tv = false, glx = false } = {}) {
  const data = { gfxPreset: preset, gfxFeatureOverrides: details };
  const store = {
    get: (k, d) => (k in data ? data[k] : d), set() {}, subscribe() {}, rawSet: (k, v) => { if (k === "apex26.tlxEnvProbe") key = v; }, rawDel() {},
    raw: (k) => (k === "apex26.tlxEnvProbe" ? key : null),
  };
  const dom = makeDom(), d = dom.document, make = d.createElement;
  d.createElement = (tag) => {   // the two DOM members the panel uses that mini-dom lacks
    const el = make(tag);
    el.replaceWith = (next) => { const p = el.parentNode; p.insertBefore(next, el); p.removeChild(el); };
    if (tag === "select") Object.defineProperty(el, "options", { get: () => el.children });
    return el;
  };
  const panel = d.createElement("div");
  panel.id = "pm-panel-graphics";
  d.body.appendChild(panel);
  const ctx = vm.createContext({
    console, document: d, navigator: { userAgent: "Macintosh" }, innerWidth: 1728, GameStore: { store },
    Log: { info() {}, warn() {} }, GLX: { isMobile: false, backend: glx ? "webgl2" : "three" }, ApexRoster: { DEFERRED: { three: ["js/render/three/tlx.js"] } }, InputBindings: { tv: { on: tv } },
    PerfGov: { softwareRaster: () => soft, setUserTier() {} }, RenderRate: { desktopTarget: () => "display" },
    sessionStorage: { getItem: (k) => (glx && k === "apex26.gfxBound" ? "webgl2" : null), removeItem() {} }, setTimeout() {}, clearTimeout() {},
  });
  ctx.window = ctx;
  for (const f of ["js/ui/setting-row.js", "js/perf/quality-preset.js", "js/perf/renderer-picker.js", "js/ui/desktop-graphics.js"]) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
  }
  vm.runInContext("GfxQuality.init(); DesktopGraphics.mount();", ctx);
  const fold = panel.children.find((el) => "desktopGraphics" in el.dataset);
  fold.open = true;
  dom.dispatch(fold, { type: "toggle" });
  const sel = d.getElementById("desktop-detail-envProbe-sel"), first = sel.children[0];
  const picker = vm.runInContext("RendererPicker", ctx);
  const tapped = () => { const b = d.createElement("button"); b.id = "pm-car-reflect"; d.body.appendChild(b); dom.dispatch(b, { type: "click", bubbles: true }); return sel.children[0].textContent; };
  return { text: first.textContent, aria: first.getAttribute("aria-label"), value: sel.value, picker, tapped, runs: picker.envProbeOn(soft, glx),
    button: () => { const b = d.createElement("button"); b.id = "pm-car-reflect"; d.body.appendChild(b); picker.applyShotMode("auto", { noReload: true }); return b.textContent; } };
}

test("the reflection probe row's preset option says what the renderer runs with no Graphics details choice (#15474)", () => {
  for (const [name, preset, opts, on] of [
    ["ULTRA, CAR REFLECTIONS OFF", "ultra", { key: "0" }, false],
    ["HIGH, CAR REFLECTIONS ON", "high", { key: "1" }, true],
    ["ULTRA, never set", "ultra", {}, true],
    ["HIGH, never set", "high", {}, false],
    ["ULTRA on a software rasterizer", "ultra", { soft: true }, false],
    ["the TV tier pins it off", "tv", { key: "1", tv: true }, false],
  ]) {
    const r = probeRow(preset, opts), value = on ? "On" : "Off";
    assert.equal(r.runs, on, name + ": renderer");
    assert.equal(r.text, "Use preset · " + value, name + ": option");
    assert.equal(r.aria, `Use preset (${value})`, name + ": aria-label");
  }
  // A details choice does not change what "Use preset" would give.
  assert.equal(probeRow("ultra", { key: "0", details: { envProbe: true } }).text, "Use preset · Off");
});

// #15520: GLX never asked for the player's pick, so its probe ran whatever CAR REFLECTIONS or Graphics details said.
function glxWith(picker) {
  const h = bootGlx();
  h.sandbox.RendererPicker = picker;
  const strength = () => {
    h.reset();
    h.GLX.begin(h.frame({ tune: { carEnvCube: 0.3 } }));
    return h.calls.filter(([n, a]) => n === "uniform1f" && a[0].name === "uEnvStr").at(-1)?.[1][1];
  };
  return { ...h, strength, off: () => h.GLX.envProbeOptOut };
}

test("GLX's probe follows the player's pick, and the button and the row say so (#15520)", () => {
  for (const [name, opts, on, byDefault = on] of [
    ["no choice", {}, true],
    ["CAR REFLECTIONS ON", { key: "1" }, true],
    ["CAR REFLECTIONS OFF", { key: "0" }, false],
    ["no choice on a software rasterizer", { soft: true }, true],
    ["details Off", { details: { envProbe: false } }, false, true],
    ["details On beats a stored 0", { key: "0", details: { envProbe: true } }, true, false],
  ]) {
    for (const preset of ["high", "ultra"]) {
      const r = probeRow(preset, { ...opts, glx: true }), at = `${name} at ${preset}`;
      assert.equal(glxWith(r.picker).off(), !on, at + ": GLX probe");
      assert.equal(r.button(), "CAR REFLECTIONS: " + (on ? "ON" : "OFF"), at + ": button");
      assert.equal(r.text, "Use preset · " + (byDefault ? "On" : "Off"), at + ": row default");
      assert.equal(r.value, opts.details ? (on ? "on" : "off") : "", at + ": row choice");
    }
  }
});

test("a CAR REFLECTIONS tap on GLX applies at once, to a cube already captured too (#15520)", () => {
  const { picker, tapped } = probeRow("high", { glx: true });
  const h = glxWith(picker), pick = (v) => picker.applyEnvProbe(v, { noReload: true });
  for (let face = 0; face < 6; face++) {
    assert.ok(h.GLX.envFaceBegin(face, [0, 1, 0], h.frame()), "face " + face);
    h.GLX.envFaceEnd(face);
  }
  assert.equal(h.GLX.envProbeReady(), true);
  assert.ok(Math.abs(h.strength() - 0.3) < 1e-6, "the captured cube is sampled");
  pick("off");
  assert.equal(h.off(), true);
  assert.equal(h.strength(), 0, "OFF stops sampling it");
  assert.equal(tapped(), "Use preset · Off", "an open details row follows the tap");
  pick("on");
  assert.equal(h.off(), false);
});
