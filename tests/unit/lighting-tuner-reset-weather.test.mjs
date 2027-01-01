// lighting-tuner-reset-weather — six small lighting / weather defects from the
// 2026-10-09 bug hunt (ledger L8, M3, M10, M11, M12, M37), one pin each:
//
//   L8   tuner RESET + "(N tuned)" must see the sun knobs, which live in the
//        "<track>|<tod>|dry" slot whatever the weather (profiles.js keyFor)
//   R3-PERSISTENCE-3  a pre-2026-10-04 save's per-weather sun edit is moved to
//        that slot at load (or dropped when ambiguous), not left dead + counted
//   M3   frame.wetness is integrated by render() alone (wxArc.tick stands in
//        only when headless), so it ramps at the documented 0.8/s, not ~1.6/s
//   M10  endSession() puts the chip's weather back AND re-lights for it
//   M11  a blended re-apply that starts mid-strike fades FROM the pre-strike
//        look (G._ltBase), not from the lightning-spiked frame
//   M12  LAMP DENSITY > 1 never copies a hand-aimed `signal` kind into fills
//   M37  floodEmit (lit windows / signage) follows TWILIGHT FLOOR / RAMP like
//        the lamp emitter in game.js
//   #5990  RESET keeps the player's global "*" layer for every other condition;
//        the arc's held lamp-shape knobs land once its fade settles
//
// Real js/lighting + js/race/weather-arc.js in node VMs, no browser.
//
// Run: node --test tests/unit/lighting-tuner-reset-weather.test.mjs  (npm run test:tooling-fast)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { seedLog } from "../helpers/seed-log.mjs";
import { symbolSource } from "../helpers/game-source.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { fakeG } from "../helpers/fake-g.mjs";
import { ROOT } from "../helpers/root.mjs";
import { screensStub } from "../helpers/screens-stub.mjs";
import { loadDom } from "../helpers/dom-vm.mjs";

const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const host = (v) => JSON.parse(JSON.stringify(v));   // VM-realm prototypes

// ── L8 ─────────────────────────────────────────────────────────────────────
const DEFS = [
  { id: "sunElev", def: 0, min: -90, max: 90 },
  { id: "sunAzim", def: 0, min: -180, max: 180 },
  { id: "lampLevel", def: 0.2, min: 0, max: 1 },
];
function loadStore(weather, saved = null, defs = DEFS) {
  const stored = { lightTune: saved }, writes = [];
  const st = { weather };
  const G = {
    store: { get: (k, d) => (stored[k] == null ? d : stored[k]), set: (k, v) => { writes.push(k); stored[k] = JSON.parse(JSON.stringify(v)); } },
    clamp: (v, lo, hi) => Math.min(hi, Math.max(lo, v)),
    track: { def: { id: "monaco", night: false } },
    raceTimeOfDay: "dusk",
    get raceWeather() { return st.weather; },
    state: "race", applyRaceSettings() {}, wxArc: { isWetRoad: () => true, isWetAt: () => false, seedDrizzle: () => {} },
  };
  const ctx = vm.createContext({
    window: { LightPresets: {} }, LightTune: { TUNE_DEFS: defs, LT: {} },
    Tracks: { LIST: [G.track.def] }, Math, JSON, Object, Array, Number, isFinite, console,
  });
  seedLog(ctx);
  vm.runInContext(read("js/lighting/profiles.js"), ctx, { filename: absSrc("js/lighting/profiles.js") });
  const LS = vm.runInContext("LightStore", ctx);
  const store = LS.create(G);
  store.apply();
  return { LS, store, st, stored, writes, ctx, G, LT: vm.runInContext("LightTune.LT", ctx) };
}

test("rain knobs re-seed an arriving shower on a dry road, and leave a cleared wet road alone", () => {
  const b = loadStore("dry", null, [...DEFS, { id: "rainCount", def: 360, min: 0, max: 1000, reinitRain: true }]);
  let calls = 0, rainfall = 0.2;
  b.G.viewRainfall = () => rainfall;
  let wetRoad = false;
  b.G.wxArc = { isWetRoad: () => wetRoad, isWetAt: () => false, seedDrizzle: () => { calls++; } };
  b.store.set("rainCount", 400);
  assert.equal(calls, 1, "rain is arriving before the road is wet");
  rainfall = 0;
  wetRoad = true;
  b.store.set("rainCount", 450);
  assert.equal(calls, 1, "standing water does not re-seed falling rain");
});

function bootTuner(weather = "wet", saved = null, extraDefs = []) {
  const defs = [...DEFS, { id: "perChunkLights", def: 0, min: 0, max: 1 },
    { id: "roadChunkLamps", def: 1, min: 0, max: 1 }, ...extraDefs]
    .map((d) => ({ ...d, group: "LAMPS", label: d.id, step: 0.1 }));
  defs.push({ id: "wetOverride", group: "Wet", label: "Wetness", fmt: "auto", def: -0.05, min: -0.05, max: 1, step: 0.005, help: "Negative uses weather." });
  const h = loadStore(weather, saved, defs), nodes = new Map(), storage = new Map();
  const element = () => ({ children: [], dataset: {}, textContent: "", hidden: false,
    classList: { toggle() {}, add() {}, remove() {} }, attrs: {},
    setAttribute(k, v) { this.attrs[k] = v; }, getAttribute(k) { return this.attrs[k]; },
    appendChild(child) { this.children.push(child); if (child.id) nodes.set(child.id, child); },
    scrollIntoView() {}, focus() {}, setSelectionRange() {} });
  const $ = (id) => { if (!nodes.has(id)) nodes.set(id, element()); return nodes.get(id); };
  h.ctx.document = { createElement: element, getElementById: $, body: element() };
  h.ctx.Screens = screensStub($);   // #7924 m8a
  vm.runInContext(read("js/ui/setting-row.js"), h.ctx, { filename: absSrc("js/ui/setting-row.js") });
  h.ctx.SettingRow = h.ctx.window.SettingRow;
  h.ctx.localStorage = { getItem: (k) => storage.get(k), removeItem: (k) => storage.delete(k) };
  h.ctx.PerfGov = { autoShed: () => h.tier || 0 };
  h.ctx.setTimeout = () => 1; h.ctx.clearTimeout = () => {};
  h.ctx.ApexClipboard = { write: () => Promise.resolve(true) };
  h.ctx.ltStore = h.store; h.ctx.LT = h.LT; h.ctx.gfx = { hasPerChunkLights: true };
  vm.runInContext("var _perChunkOff = false, _envProbeOff = false;", h.ctx,
    { filename: absSrc("tests/unit/lighting-tuner-reset-weather.test.mjs") });
  // Exercise the real game setter's rising-edge latch clearing with the real store and the real latch owner
  // (LoopHealth.gfxLatch, #9288 m2).
  vm.runInContext(read("js/perf/loop-health.js"), h.ctx, { filename: absSrc("js/perf/loop-health.js") });
  vm.runInContext(read("js/race/light-tune-edit.js"), h.ctx, { filename: absSrc("js/race/light-tune-edit.js") });
  vm.runInContext(symbolSource("function setLightTune(id, v)"), h.ctx);
  Object.assign(h.G, { $, els: {}, ltKey: h.store.key, setLightTune: h.ctx.setLightTune,
    persistLightTune: h.store.persist, applyLightTune: h.store.apply,
    copyLightTune: h.store.copyToTracks, restoreLightTune: h.store.restore,
    setTimeOfDay: () => "dusk", weather: () => h.st.weather, gfx: h.ctx.gfx });
  for (const prop of ["perChunkOff", "envProbeOff"]) {
    const slot = prop === "perChunkOff" ? "_perChunkOff" : "_envProbeOff";
    Object.defineProperty(h.G, prop, {
      configurable: true, enumerable: true,
      get() { return vm.runInContext(`!!${slot};`, h.ctx, { filename: absSrc("tests/unit/lighting-tuner-reset-weather.test.mjs") }); },
      set(v) { vm.runInContext(`${slot} = ${v ? "true" : "false"};`, h.ctx, { filename: absSrc("tests/unit/lighting-tuner-reset-weather.test.mjs") }); },
    });
  }
  h.G._ltStore = h.store.profiles;
  loadDom(h.ctx);   // the spread buttons arm through Dom.armSlot (#9576 m1)
  vm.runInContext(read("js/lighting/tuner-panel.js"), h.ctx, { filename: absSrc("js/lighting/tuner-panel.js") });
  h.panel = vm.runInContext("TunerPanel", h.ctx).create(h.G, { photoState: { mode: false } });
  h.panel.buildLightTunePanel();
  h.$ = $; h.storage = storage;
  h.input = (id, value) => { const input = $("lt-in-" + id); input.value = String(value); input.oninput(); };
  return h;
}

test("the exact lighting field commits once through the knob setter and follows slider and profile resets", () => {
  const h = bootTuner(), field = h.$("lt-num-sunElev"), slider = h.$("lt-in-sunElev");
  assert.deepEqual([field.type, field.min, field.max, field.step, field.inputMode], ["number", -90, 90, 0.1, "text"]);
  assert.equal(field.getAttribute("aria-label"), "sunElev exact value");
  Object.defineProperty(field, "valueAsNumber", { get() { return Number(this.value); } });
  field.validity = { valid: true };
  field.value = "-4.2";
  field.onchange();
  assert.equal(h.LT.sunElev, -4.2);
  assert.equal(+slider.value, -4.2);
  field.onchange();
  assert.equal(h.writes.length, 1);
  assert.deepEqual(host(h.store.profiles), { "monaco|dusk|dry": { sunElev: -4.2 } });
  field.value = "-4.256"; field.validity.valid = false;
  field.onchange();
  assert.equal(field.value, "-4.2", "an off-step edit restores the saved value");
  h.input("sunElev", -1.1);
  assert.equal(field.value, "-1.1");
  assert.equal(h.writes.length, 1, "dragging does not persist on each tick");
  h.$("lt-reset").onclick();
  assert.equal(field.value, "0");
});

test("the lighting tuner names the category and condition on the folded drawer (#16015 R1)", () => {
  const h = bootTuner(), named = [];
  h.ctx.EditorWorkspace = { setNow: (root, text) => named.push([root === h.$("lighting"), text]) };
  h.panel.refreshLightTunePanel();
  assert.deepEqual(named.at(-1), [true, "LAMPS \u00b7 " + ((h.G.track && h.G.track.def.name) || "monaco") + ", dusk, wet"]);
  const tab = h.$("lt-tabs").children.find((t) => t.dataset.group === "Wet");
  tab.onclick();
  assert.equal(named.at(-1)[1].split(" \u00b7 ")[0], "Wet", "picking a category renames it");
});

test("#16339: the lighting tabs wrap on Left/Right, jump on Home/End and keep the key to themselves", () => {
  const h = bootTuner("wet", null, [{ id: "fogLevel", group: "FOG", def: 0, min: 0, max: 1 }]);
  const tabs = h.$("lt-tabs").children, n = tabs.length;
  assert.ok(n >= 2, "two or more tabs");
  const on = () => tabs.findIndex((t) => t.getAttribute("aria-selected") === "true");
  for (let i = 0; i < n; i++) {
    for (const [key, to] of [["ArrowRight", (i + 1) % n], ["ArrowLeft", (i - 1 + n) % n], ["Home", 0], ["End", n - 1], ["ArrowDown", null], ["Enter", null]]) {
      const seen = [];
      tabs[i].onclick();
      tabs[i].onkeydown({ key, preventDefault: () => seen.push("prevent"), stopPropagation: () => seen.push("stop") });
      assert.equal(on(), to === null ? i : to, `${key} on tab ${i}`);
      assert.deepEqual(seen, to === null ? [] : ["prevent", "stop"], `${key} on tab ${i}`);
    }
  }
  // Alt/Ctrl/Meta+Arrow stays the browser's (Alt+Left is Back).
  tabs[0].onclick();
  tabs[0].onkeydown({ key: "ArrowLeft", altKey: true, preventDefault: () => assert.fail("swallowed Alt+Left"), stopPropagation() {} });
  assert.equal(on(), 0);
});

test("wetness announces Auto and help after reset, and precise entry retains focus in the row", () => {
  const h = bootTuner(), range = h.$("lt-in-wetOverride"), field = h.$("lt-num-wetOverride");
  assert.equal(range.getAttribute("aria-valuetext"), "AUTO");
  assert.equal(field.dataset.padStep, range.step);
  assert.equal(field.getAttribute("aria-describedby"), range.getAttribute("aria-describedby"));
  assert.equal(h.$(range.getAttribute("aria-describedby")).textContent, "Negative uses weather.");
  let focused = field;
  range.focus = () => { focused = range; };
  const key = (key) => field.onkeydown({ key, stopPropagation() {}, preventDefault() {} });
  field.valueAsNumber = 0.005; field.validity = { valid: true };
  field.reportValidity = () => field.validity.valid;
  key("Enter");
  assert.equal(range.getAttribute("aria-valuetext"), "0.005");
  assert.equal(focused, range);
  focused = field; field.validity.valid = false; field.value = "42";
  key("Enter");
  assert.equal(focused, field);
  key("Escape");
  assert.equal(focused, range);
  assert.equal(field.value, "0.005");
  h.$("lt-reset").onclick();
  assert.equal(range.getAttribute("aria-valuetext"), "AUTO");
});

test("lighting-1: drag updates profile count and returning to baseline restores defaults without persistence", () => {
  const h = bootTuner();
  assert.match(h.$("lt-profile").textContent, /\(defaults\)/);
  h.input("lampLevel", 0.6);
  assert.match(h.$("lt-profile").textContent, /\(1 tuned\)/);
  h.input("lampLevel", 0.2);
  assert.match(h.$("lt-profile").textContent, /\(defaults\)/);
  assert.deepEqual(h.writes, [], "input ticks do not persist");
  h.$("lt-in-lampLevel").onchange();
  assert.equal(h.writes.length, 1, "release persists once");
});

test("My Edits skips local reset values after reload, while Full Look copies them and Undo restores the target", () => {
  const presets = {
    "monaco|dusk|dry": { sunElev: 35 }, "spa|dusk|dry": { sunElev: 12 },
    "monaco|dusk|wet": { lampLevel: 0.6 }, "spa|dusk|wet": { lampLevel: 0.3 },
  };
  const setup = (saved) => {
    const h = bootTuner("wet", saved);
    h.ctx.Tracks.LIST.push({ id: "spa" });
    h.ctx.window.LightPresets = presets;
    h.store.apply();
    h.panel.refreshLightTunePanel();
    return h;
  };
  const first = setup({ sunElev: 9, lampLevel: 0.8 });
  first.$("lt-reset").onclick();
  const h = setup(first.stored.lightTune);
  const confirmCopy = (mode) => {
    const button = h.$("lt-spread-" + mode);
    button.onclick();
    button.onclick();
    return button.textContent;
  };
  assert.equal(h.$("lt-profile").textContent, "MONACO · DUSK · WET  (defaults)");
  assert.equal(confirmCopy("edits"), "NOTHING TUNED");
  assert.equal(h.writes.length, 0);

  h.input("sunAzim", 42);
  assert.equal(h.$("lt-profile").textContent, "MONACO · DUSK · WET  (1 tuned)");
  assert.equal(confirmCopy("edits"), "COPIED 1 ✓");
  assert.deepEqual(h.stored.lightTune["spa|dusk|dry"], { sunAzim: 42 });
  assert.equal(h.stored.lightTune["spa|dusk|wet"], undefined);
  h.$("lt-spread-undo").onclick();
  const beforeLook = host(h.stored.lightTune);
  assert.equal(beforeLook["spa|dusk|dry"], undefined);

  assert.equal(confirmCopy("look"), "COPIED 1 ✓");
  assert.equal(h.stored.lightTune["spa|dusk|dry"].sunElev, 35);
  assert.equal(h.stored.lightTune["spa|dusk|wet"].lampLevel, 0.6);
  h.$("lt-spread-undo").onclick();
  assert.deepEqual(h.stored.lightTune, beforeLook);
});

test("lighting-2: shared sun slot exports next to wet edits, distinguishes dry knobs, and loads once per key", () => {
  for (const own of [false, true]) {
    const saved = { "other|night|dry": { lampLevel: 0.4 }, "monaco|dusk|dry": { sunElev: 5, lampLevel: 0.8 } };
    if (own) saved["monaco|dusk|wet"] = { lampLevel: 0.5 };
    const h = bootTuner("wet", saved);
    h.$("lt-copy").onclick();
    const source = h.$("lt-json").value, ctx = vm.createContext({ window: {} });
    vm.runInContext(source, ctx);
    assert.deepEqual(host(ctx.window.LightEdits), saved, "storage keys and values are preserved");
    assert.match(source, new RegExp(`THIS CONDITION[^\\n]*\\(${own ? 2 : 1} tuned\\)`));
    assert.match(source, /SUN ANGLES[^\n]*every weather/);
    assert.match(source, /Other knobs in this slot affect DRY only/);
    assert.ok(source.indexOf('"monaco|dusk|dry"') < source.indexOf("EVERYTHING ELSE"));
    if (own) assert.ok(source.indexOf('"monaco|dusk|wet"') < source.indexOf('"monaco|dusk|dry"'));
    assert.equal(source.split('"monaco|dusk|dry"').length - 1, 1);
  }
});

test("lighting-3: chunk knob edits refresh dependent notes, clear latch on rising edges, and keep gate precedence", () => {
  const h = bootTuner();
  assert.match(h.$("lt-v-roadChunkLamps").textContent, /needs PER-CHUNK LAMPS/);
  h.input("perChunkLights", 0.5);
  assert.doesNotMatch(h.$("lt-v-roadChunkLamps").textContent, /needs/);
  h.input("perChunkLights", 0);
  assert.match(h.$("lt-v-roadChunkLamps").textContent, /needs/);
  h.G.perChunkOff = true;
  h.input("perChunkLights", 0.5);
  assert.doesNotMatch(h.$("lt-v-roadChunkLamps").textContent, /held|needs/);
  h.G.perChunkOff = true;
  h.panel.refreshLightTunePanel();
  h.input("roadChunkLamps", 0); h.input("roadChunkLamps", 1);
  assert.doesNotMatch(h.$("lt-v-perChunkLights").textContent, /held/);
  // No backend note any more: GLX, TLX and WGX all bind per-chunk lamps, so the
  // latch outranks the governor tier and is the first gate a note can name.
  h.tier = 2; h.ctx.gfx.hasPerChunkLights = false;
  h.G.perChunkOff = true;
  h.input("perChunkLights", 0.7);
  assert.doesNotMatch(h.$("lt-v-roadChunkLamps").textContent, /not supported/);
  assert.match(h.$("lt-v-roadChunkLamps").textContent, /display reset/);
  h.G.perChunkOff = false;
  h.input("perChunkLights", 0.8);
  assert.match(h.$("lt-v-roadChunkLamps").textContent, /shed two tiers/);
  assert.equal(h.$("lt-in-perChunkLights").value, "0.8", "active input is not reset");
  assert.deepEqual(h.writes, [], "no persistence on drag ticks");
});

test("L8: RESET in the wet clears the sun edit the tuner filed under |dry, and the count agrees", () => {
  const h = loadStore("wet");
  h.store.set("sunElev", -3.3);
  assert.deepEqual(host(h.store.profiles), { "monaco|dusk|dry": { sunElev: -3.3 } }, "the sun edit is filed under |dry whatever the weather");
  assert.equal(h.LS.tuned(), 1, "the label counts the |dry slot's sun knob while editing in the wet");
  assert.equal(h.LT.sunElev, -3.3);

  h.LS.reset(); h.store.apply();
  assert.deepEqual(host(h.store.profiles), {}, "no residue after RESET");
  assert.equal(h.LS.tuned(), 0, "and the label says (defaults)");
  assert.equal(h.LT.sunElev, 0, "the sun is back on its default");
});

test("L8: a wet RESET removes only the TOD-keyed ids from |dry; a dry lampLevel edit survives", () => {
  const h = loadStore("dry");
  h.store.set("lampLevel", 0.8);   // a dry-weather edit of a non-TOD knob
  h.st.weather = "wet"; h.store.apply();
  h.store.set("sunElev", -3.3); h.store.set("sunAzim", 12); h.store.set("lampLevel", 0.5);
  assert.equal(h.LS.tuned(), 3, "wet lampLevel + both sun knobs; the dry lampLevel is another condition's");

  h.LS.reset(); h.store.apply();
  assert.deepEqual(host(h.store.profiles), { "monaco|dusk|dry": { lampLevel: 0.8 } });
  h.st.weather = "dry"; h.store.apply();
  assert.equal(h.LT.lampLevel, 0.8, "the dry edit still applies");
});

test("L8: RESET in the dry still clears its own slot (sun + the rest)", () => {
  const h = loadStore("dry");
  h.store.set("sunElev", 5); h.store.set("lampLevel", 0.9);
  assert.equal(h.LS.tuned(), 2, "own slot counted once, not twice");
  h.LS.reset();
  assert.deepEqual(host(h.store.profiles), {});
});

test("L8: the RESET button goes through the store, not a bare delete of the weather key", () => {
  const src = read("js/lighting/tuner-panel.js");
  assert.match(src, /\$\("lt-reset"\)\.onclick[\s\S]{0,700}LightStore\.reset\(\)/);
  assert.match(src, /LightStore\.tuned\(\)/);
});

test("#5990: RESET of one condition keeps the global layer for the others and still shows defaults here", () => {
  const h = loadStore("dry", { lampLevel: 0.7 });   // a legacy flat save: the player's global "*" layer
  assert.equal(h.LT.lampLevel, 0.7);
  h.LS.reset(); h.store.apply();
  assert.equal(h.LT.lampLevel, 0.2, "this condition is back on its default");
  assert.equal(h.LS.tuned(), 0, "the pinned shipped value is a reset, not an edit: (defaults)");
  assert.deepEqual(host(h.store.profiles["*"]), { lampLevel: 0.7 }, "the global layer survives");
  h.st.weather = "wet"; h.store.apply();
  assert.equal(h.LT.lampLevel, 0.7, "another condition still resolves through it");
  h.store.set("lampLevel", 0.7);
  assert.equal(h.LS.tuned(), 0, "an edit equal to the global layer stores nothing");
});

test("#5990: a RESET with no global layer writes no mask", () => {
  const h = loadStore("dry");
  h.store.set("lampLevel", 0.9);
  h.LS.reset();
  assert.deepEqual(host(h.store.profiles), {});
});

// ── R3-PERSISTENCE-3: legacy per-weather sun edits ─────────────────────────
test("R3-PERSISTENCE-3: a pre-10-04 wet sun edit moves to |dry at load, applies, and the export carries no dead entry", () => {
  const h = loadStore("wet", { "monaco|dusk|wet": { sunElev: -6, sunAzim: 40, lampLevel: 0.5 } });
  assert.deepEqual(host(h.stored.lightTune), { "monaco|dusk|wet": { lampLevel: 0.5 }, "monaco|dusk|dry": { sunElev: -6, sunAzim: 40 } },
    "the load persisted the migrated blob (what SAVE ALL exports)");
  assert.equal(h.LT.sunElev, -6, "the player's sun edit is live again");
  assert.equal(h.LT.sunAzim, 40);
  assert.equal(h.LS.tuned(), 3, "the label counts live knobs only");
  h.store.persist();
  assert.deepEqual(host(h.stored.lightTune), host(h.store.profiles), "a re-save writes the same clean shape");
});

test("R3-PERSISTENCE-3: ambiguous legacy sun edits are dropped (dry slot already set, or weathers disagree)", () => {
  const h = loadStore("rain", {
    "monaco|dusk|dry": { sunElev: 5 },
    "monaco|dusk|wet": { sunElev: -6, sunAzim: 40 },
    "monaco|dusk|rain": { sunAzim: 12, lampLevel: 0.4 },
    "monaco|night|wet": { sunAzim: 7 }, "monaco|night|rain": { sunAzim: 7 },
  });
  assert.deepEqual(host(h.stored.lightTune), {
    "monaco|dusk|dry": { sunElev: 5 }, "monaco|dusk|rain": { lampLevel: 0.4 }, "monaco|night|dry": { sunAzim: 7 },
  }, "dry wins over a legacy sunElev; wet 40 vs rain 12 sunAzim is dropped; agreeing weathers move once");
  assert.equal(h.LT.sunElev, 5);
  assert.equal(h.LS.tuned(), 2, "rain lampLevel + the dry slot's sunElev");
});

test("R3-PERSISTENCE-3: a clean save is not rewritten at load", () => {
  const h = loadStore("wet", { "monaco|dusk|dry": { sunElev: 5 }, "monaco|dusk|wet": { lampLevel: 0.5 }, "*": { lampLevel: 0.3 } });
  assert.deepEqual(h.writes, [], "no store.set at boot");
  assert.equal(h.LS.tuned(), 2, "wet lampLevel + the dry slot's sunElev");
});

// ── M3 / M10: weather-arc ──────────────────────────────────────────────────
function bootArc({ headless = false } = {}) {
  const ctx = vm.createContext({ Math, JSON, Object, Array, Number, Error });
  seedLog(ctx);
  const rain = [];
  ctx.Particles = { rainShow: (v) => rain.push(v) };
  ctx.GameAudio = { startRain() {}, stopRain() {}, setRainLevel() {} };
  vm.runInContext(read("js/race/weather-arc.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/race/weather-arc.js") });
  const applied = [];
  const G = fakeG({
    raceWeather: "dry", soundOn: false, track: {}, headlessMode: headless, frame: { wetness: 0 },
    announce() {}, simSeed: () => 1, raceRound: 0, lapsTarget: 3, raceLaps: 3, netPlay: { active: () => false },
    applyRaceSettings: (b) => applied.push(b),
    wxArc: { isWetRoad: () => G.raceWeather === "wet" || G.raceWeather === "rain", isWetAt: () => false, seedDrizzle: () => {} },
    trackWetness: () => 1,
  });
  const wa = ctx.WeatherArc.create(G, { isTimeTrial: () => false, isQuali: () => false });
  return { G, wa, rain, applied };
}

test("M3: a live frame (physics tick + render) advances frame.wetness once, at 0.8/s", () => {
  const { G, wa } = bootArc();
  const dt = 1 / 60;
  for (let i = 0; i < 60; i++) { wa.tick(dt); wa.syncWetness(dt); }   // game.js: update() then render()
  const once = 1 - Math.pow(1 - 0.8 * dt, 60);
  assert.ok(Math.abs(G.frame.wetness - once) < 1e-9, `one integrator: ${once.toFixed(4)}, got ${G.frame.wetness.toFixed(4)}`);
});

test("M3: headless (no render) keeps the tick as the producer", () => {
  const { G, wa } = bootArc({ headless: true });
  const dt = 1 / 60;
  for (let i = 0; i < 60; i++) wa.tick(dt);
  assert.ok(Math.abs(G.frame.wetness - (1 - Math.pow(1 - 0.8 * dt, 60))) < 1e-9);
});

test("M10: endSession restores the chip's weather and re-lights for it (cut apply, rain hidden), once", () => {
  const { G, wa, rain, applied } = bootArc();
  wa.changeable = true; wa.plan = { to: "rain", dur: 60 };
  assert.ok(wa.startChangeable(), "the MIXED arc armed from dry");
  for (let i = 0; i < 60 * 61 && wa.arc; i++) wa.tick(1 / 60);
  assert.equal(G.raceWeather, "rain", "the arc ended in rain");
  applied.length = 0; rain.length = 0;

  wa.endSession();
  assert.equal(G.raceWeather, "dry", "the chip's pick is back");
  assert.deepEqual(applied, [undefined], "one non-blended applyRaceSettings: the cut drops any fade in flight");
  assert.deepEqual(rain, [false], "the rain overlay is hidden");

  wa.endSession();
  assert.equal(applied.length, 1, "idempotent: nothing left to restore the second time");
});

test("M10: a session whose weather never moved does not re-light at the flag", () => {
  const { wa, applied } = bootArc();
  wa.endSession();
  assert.equal(applied.length, 0);
});

// ── M11 / M37: Atmosphere ──────────────────────────────────────────────────
function bootAtmo() {
  const sandbox = {
    console, Assets: { env: () => null },
    LampBake: { prebake: () => null, budget: () => 0, forTrack: () => null },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    window: {}, document: { getElementById: () => null },
  };
  vm.createContext(sandbox);
  vm.runInContext("Math.random = () => 0.5;", sandbox);
  for (const f of ["js/core/log.js", "js/core/mat4.js", "js/lighting/knobs.js", "js/lighting/presets.js", "js/lighting/atmosphere.js"])
    vm.runInContext(read(f), sandbox, { filename: absSrc(f) });
  vm.runInContext("LightTune = { LT: LightKnobs.LT, TUNE_DEFS: LightKnobs.TUNE_DEFS, buildTrackLights: () => [] };", sandbox);
  vm.runInContext(read("js/lighting/profiles.js"), sandbox, { filename: absSrc("js/lighting/profiles.js") });
  const saved = {};
  const G = fakeG({
    clamp: (v, a, b) => Math.min(b, Math.max(a, v)),
    store: { get: (k, d) => (k in saved ? saved[k] : d), set: (k, v) => { saved[k] = JSON.parse(JSON.stringify(v)); } },
    // the atmosphere module writes these real G members (js/game.js declares them)
    _cloudBase: undefined, _ltBase: undefined, _ltFlash: 0, _ltNextT: 0, _lastFloodEmit: undefined,
    satAdjust: (c) => c, wxArc: { isWetRoad: () => G.raceWeather === "rain" || G.raceWeather === "wet", isWetAt: () => false, seedDrizzle: () => {} },
    isFloodActiveSession: () => false, _nightAmbientBand: () => 0,
    applyLightTune: (f, o) => ltStore.apply(f, o), applyRaceSettings: (b) => atmo.applyRaceSettings(b),
    frame: { ambientSky: [0.3, 0.3, 0.3], ambientGround: [0.1, 0.1, 0.1], sunDir: [0, 1, 0], sunColor: [1, 1, 1], fogColor: [0.5, 0.5, 0.5] },
    frameSky: { zenith: [0.1, 0.2, 0.5], horizon: [0.6, 0.7, 0.8], sunDir: [0, 1, 0], sunColor: [1, 1, 1] },
    gfx: null, state: "race", raceTimeOfDay: "default", raceWeather: "dry",
    track: { def: { id: "t", night: false, palette: { sunDir: [0.4, 0.7, 0.3], sunColor: [1, 0.95, 0.9], sun: [1, 0.95, 0.9],
      ambientSky: [0.26, 0.33, 0.50], ambientGround: [0.24, 0.19, 0.12], zenith: [0.1, 0.3, 0.8], horizon: [0.7, 0.8, 0.9] } } },
  });
  const ltStore = vm.runInContext("LightStore", sandbox).create(G);
  const atmo = vm.runInContext("Atmosphere", sandbox).create(G);
  return { G, atmo, ltStore, LT: vm.runInContext("LightKnobs.LT", sandbox) };
}

test("M11: a blended re-apply that starts mid-strike fades from the pre-strike look", () => {
  const { G, atmo } = bootAtmo();
  G.raceWeather = "rain";
  atmo.applyRaceSettings();
  const base = host(G._ltBase);
  // the lightning block in game.js, mid-flash: base + spike, written in place.
  G._ltFlash = 0.8;
  for (let i = 0; i < 3; i++) { G.frame.ambientSky[i] = base.ambientSky[i] + 0.4; G.frame.ambientGround[i] = base.ambientGround[i] + 0.3; }
  G.frame.exposure = base.exposure + 0.18;

  G.raceWeather = "dry";
  atmo.applyRaceSettings(true);   // rain -> dry stage flip, t = 0
  assert.deepEqual(host(G.frame.ambientSky), base.ambientSky, "the fade starts on the un-spiked ambient");
  assert.deepEqual(host(G.frame.ambientGround), base.ambientGround);
  assert.equal(G.frame.exposure, base.exposure);
  assert.deepEqual(host(G._ltBase), base, "and the lightning base is re-seeded from it, not from the flash");
});

test("M11: with no strike the fade source is still the frame (unchanged behaviour)", () => {
  const { G, atmo } = bootAtmo();
  G.raceWeather = "rain";
  atmo.applyRaceSettings();
  G._ltFlash = 0;
  G.frame.ambientSky = [0.9, 0.9, 0.9];   // some other writer: not a strike
  G.raceWeather = "dry";
  atmo.applyRaceSettings(true);
  assert.deepEqual(host(G.frame.ambientSky), [0.9, 0.9, 0.9]);
});

test("#5990: the held lamp-shape knobs land when the weather fade settles, in one rebuild", () => {
  const { G, atmo, ltStore, LT } = bootAtmo();
  G.raceWeather = "rain";
  const rainKey = ltStore.key();
  ltStore.profiles = { [rainKey]: { lampDensity: 1.6 } };
  G.raceWeather = "dry";
  atmo.applyRaceSettings();
  const dry = LT.lampDensity;
  assert.notEqual(dry, 1.6);
  G.track._lights = ["built"];
  G.raceWeather = "rain";
  atmo.applyRaceSettings(true);   // the arc's blended flip
  atmo.tick(10);
  assert.equal(LT.lampDensity, dry, "held through the fade");
  assert.deepEqual(host(G.track._lights), ["built"], "no rebuild mid-fade");
  atmo.tick(20);
  assert.equal(atmo.wxBlend(), null, "the fade is over");
  assert.equal(LT.lampDensity, 1.6, "the new weather's lamp density landed");
  assert.equal(G.track._lights, null, "one rebuild at the end");
  G.track._lights = ["rebuilt"];
  atmo.tick(1);
  assert.deepEqual(host(G.track._lights), ["rebuilt"], "and only one");
});

test("M37: floodEmit follows the TWILIGHT FLOOR / RAMP knobs (relational, no copy of the formula)", () => {
  // Pins the DIRECTION and bounds of each knob's effect on atmosphere.floodEmit
  // instead of re-deriving the production formula to 1e-12. (The lamp emitter in
  // game.js reads the same two knobs; that coupling is not reachable from a unit
  // test and is covered by the lighting specs.)
  const { G, atmo, LT } = bootAtmo();
  const emit = (sunY, floor, ramp) => { LT.twilightFloor = floor; LT.twilightRamp = ramp; return atmo.floodEmit(sunY); };
  for (const tod of ["dusk", "dawn"]) {
    G.raceTimeOfDay = tod;
    // Floor: with the sun high the ramp term is 0, so the floor alone sets the glow.
    assert.ok(emit(0.4, 0.60, 6) > emit(0.4, 0.30, 6) && emit(0.4, 0.30, 6) > emit(0.4, 0.06, 6),
      tod + ": a higher TWILIGHT FLOOR must raise the glow once the sun is up");
    assert.ok(Math.abs(emit(0.4, 0.30, 6) - emit(0.4, 0.30, 12)) < 1e-12, tod + ": above the ramp's reach only the floor matters");
    // Ramp: a steeper ramp drops the glow faster as the sun rises off the horizon.
    assert.ok(emit(0.1, 0.06, 12) < emit(0.1, 0.06, 1.2), tod + ": a steeper TWILIGHT RAMP dims a rising sun sooner");
    // Monotone in the sun and inside [0, 1] for any knob pair the tuner can reach.
    for (const [floor, ramp] of [[0.30, 6], [0.16, 3], [0.685, 5.95], [0.06, 1.2]]) {
      let prev = Infinity;
      for (const sunY of [-0.3, -0.05, 0.02, 0.1, 0.2, 0.4]) {
        const v = emit(sunY, floor, ramp);
        assert.ok(Number.isFinite(v) && v >= 0 && v <= 1, `${tod} ${floor}/${ramp} sunY ${sunY}: ${v} in [0,1]`);
        assert.ok(v <= prev + 1e-12, `${tod} ${floor}/${ramp}: the glow rose as the sun climbed (${prev} -> ${v} at ${sunY})`);
        prev = v;
      }
    }
    // It scales with the FLOOD EMIT knob (below the 1.0 clamp).
    const full = emit(0.4, 0.30, 6), mul = LT.floodEmitMul;
    LT.floodEmitMul = mul * 0.5;
    assert.ok(Math.abs(emit(0.4, 0.30, 6) - full * 0.5) < 1e-12, tod + ": halving FLOOD EMIT halves the glow");
    LT.floodEmitMul = mul;
  }
});

// ── M12: LAMP DENSITY fills ────────────────────────────────────────────────
function loadLightTune() {
  const sb = { console: { log() {}, warn() {}, error() {} }, Math, JSON, Object, Array };
  sb.window = sb;
  sb.Screens ??= screensStub((id) => sb.document?.getElementById?.(id) ?? null);   // #7924 m8a
  vm.createContext(sb);
  seedLog(sb);
  for (const f of ["js/render/shared/light-budget.js", "js/lighting/knobs.js", "js/lighting/track-lights.js", "js/lighting/frame-lights.js", "js/lighting/lighting.js"])
    vm.runInContext(read(f).replace(/^const\b/gm, "var"), sb);
  return sb.LightTune;
}
function ringTrack(kind, extra) {
  const n = 400, total = 5000;
  const px = new Float64Array(n), py = new Float64Array(n), pz = new Float64Array(n);
  const rx = new Float64Array(n), rz = new Float64Array(n), hw = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    px[i] = Math.cos(a) * 400; pz[i] = Math.sin(a) * 400; rx[i] = Math.cos(a); rz[i] = Math.sin(a); hw[i] = 7;
  }
  const lampPosts = [];
  for (let k = 0, mi = 0; k < n; k += 40, mi++) {
    const side = mi % 2 ? -1 : 1;
    lampPosts.push({ k, side, kind, ...extra, x: px[k] + rx[k] * 13 * side, y: 13, z: pz[k] + rz[k] * 13 * side });
  }
  return { n, total, px, py, pz, rx, rz, hw, def: { theme: "green", id: "monza" }, lampPosts };
}
/** [r/g ratio of every light record] — the red signal aspect is > 4, any road lamp < 3. */
function redness(lights) {
  const out = [];
  for (let i = 0; i + 14 < lights.length; i += 15) out.push(lights[i + 3] / Math.max(1e-6, lights[i + 4]));
  return out;
}

test("M12: densified fills never inherit the pit-entrance `signal` kind", () => {
  const api = loadLightTune();
  api.LT.lampDensity = 2; api.LT.lampGapFill = 0;
  const track = ringTrack("signal", { entry: true, aimAt: [0, 0, 0] });
  const reds = redness(api.buildTrackLights(track)).filter((r) => r > 4);
  assert.equal(reds.length, track.lampPosts.length, "only the real signal lamps are red, not the fill between them");
});

test("M12: fills take the circuit's main lamp colour (track.lampMain)", () => {
  const api = loadLightTune();
  api.LT.lampDensity = 2; api.LT.lampGapFill = 0;
  const track = ringTrack("sodium");
  const amber = (lampMain) => redness(api.buildTrackLights(Object.assign(track, { lampMain }))).filter((r) => r > 1.5).length;
  assert.ok(amber({ kind: "sodium", lc: null }) > track.lampPosts.length, "sodium amber carried onto the fill lamps");
  assert.equal(amber({ kind: "led", lc: [0.9, 0.95, 1] }), track.lampPosts.length, "a white main lamp: only the sodium posts stay amber");
});

test("#5041: TIME / WEATHER preview chips stand down in a live VS FRIEND race (the sim keeps stepping under the net pause)", () => {
  const h = bootTuner("dry");
  const picks = [];
  let net = true;
  h.G.netPlay = { active: () => net };
  h.G.setTimeOfDay = (t) => { if (t != null) picks.push("tod:" + t); return "dusk"; };
  h.G.weather = (w) => { if (w != null) picks.push("wx:" + w); return h.st.weather; };
  h.G.els.pmsettings = { hidden: false };
  // The panel destructured the setters at create(); rebuild it (chips too) on the spies.
  h.$("lt-preview").dataset = {};
  h.panel = vm.runInContext("TunerPanel", h.ctx).create(h.G, { photoState: { mode: false } });
  h.panel.buildLightTunePanel();
  h.$("pm-lighting").onclick();
  assert.equal(h.$("lt-preview").hidden, true, "the chip rows are hidden while a net race is live");
  h.$("lt-wx-wet").onclick(); h.$("lt-tod-night").onclick();
  assert.deepEqual(picks, [], "a chip reached through a stale DOM still changes nothing");
  h.panel.closeLightTuner(false);
  net = false;
  h.$("pm-lighting").onclick();
  assert.equal(h.$("lt-preview").hidden, false, "single player keeps the preview");
  h.$("lt-wx-wet").onclick();
  assert.deepEqual(picks, ["wx:wet"], "and the chips still preview there");
});

test("#5066: LIGHTING DONE gives back VISUAL STUDIO (its tool page), never the HUD & CAMERA page", () => {
  const h = bootTuner("dry");
  h.G.els.pmsettings = h.$("pmsettings"); h.G.els.pmsettings.hidden = false; h.G.paused = true;   // one node: Screens.go writes #pmsettings by id (#7924 m8a)
  h.$("pm-panel-visual").hidden = false; h.$("pm-panel-display").hidden = true;
  h.$("pm-lighting").onclick();
  assert.equal(h.G.els.pmsettings.hidden, true);
  assert.equal(h.$("pm-panel-visual").hidden, true);
  h.$("lt-close").onclick();
  assert.equal(h.G.els.pmsettings.hidden, false);
  assert.equal(h.$("pm-panel-visual").hidden, false);
  assert.equal(h.$("pm-panel-display").hidden, true);
});

// Recorded against the storage read, then re-checked after gateNote started
// reading G.envProbeOff / G.perChunkOff. The strings are the note suffixes
// (fmtTune's number prefix stripped). Latch outranks the tier lines.
const GATE_HELD = " · held after a display reset — set to 0 and back on to retry";
const GATE_SHED2 = " · held off — this device is missing frames and the governor has shed two tiers; it returns on its own when frames recover";
const GATE_CAP = " · capped at 0.3 while the governor has shed a tier (this device is missing frames)";
const GATE_NEEDS = " · needs PER-CHUNK LAMPS above 0 to do anything";
const noteSuffix = (text) => String(text).replace(/^[+-]?\d+(?:\.\d+)?/, "");

test("gateNote latch on/off × tier 0/1/2 is unchanged when G matches storage", () => {
  const h = bootTuner("wet", null, [{ id: "carEnvCube", def: 0, min: 0, max: 1 }]);
  const want = [
    ["perChunkLights", 0.5, false, 0, 0.5, ""],
    ["perChunkLights", 0.5, false, 1, 0.5, GATE_CAP],
    ["perChunkLights", 0.5, false, 2, 0.5, GATE_SHED2],
    ["perChunkLights", 0.5, true, 0, 0.5, GATE_HELD],
    ["perChunkLights", 0.5, true, 1, 0.5, GATE_HELD],
    ["perChunkLights", 0.5, true, 2, 0.5, GATE_HELD],
    ["roadChunkLamps", 1, false, 0, 0.5, ""],
    ["roadChunkLamps", 1, false, 1, 0.5, ""],
    ["roadChunkLamps", 1, false, 2, 0.5, GATE_SHED2],
    ["roadChunkLamps", 1, true, 0, 0.5, GATE_HELD],
    ["roadChunkLamps", 1, true, 1, 0.5, GATE_HELD],
    ["roadChunkLamps", 1, true, 2, 0.5, GATE_HELD],
    ["roadChunkLamps", 1, false, 0, 0, GATE_NEEDS],
    ["carEnvCube", 1, false, 0, 0, ""],
    ["carEnvCube", 1, false, 1, 0, ""],
    ["carEnvCube", 1, false, 2, 0, ""],
    ["carEnvCube", 1, true, 0, 0, GATE_HELD],
    ["carEnvCube", 1, true, 1, 0, GATE_HELD],
    ["carEnvCube", 1, true, 2, 0, GATE_HELD],
    ["carEnvCube", 0, true, 1, 0, ""],
  ];
  const got = [];
  for (const [id, value, latched, tier, pcl, note] of want) {
    h.LT.perChunkLights = pcl;
    h.LT[id] = value;
    h.tier = tier;
    if (latched) h.storage.set(id === "carEnvCube" ? "apex26.envProbeOff" : "apex26.perChunkOff", "1");
    else h.storage.delete(id === "carEnvCube" ? "apex26.envProbeOff" : "apex26.perChunkOff");
    if (id === "carEnvCube") { h.G.envProbeOff = latched; h.G.perChunkOff = false; h.storage.delete("apex26.perChunkOff"); }
    else { h.G.perChunkOff = latched; h.G.envProbeOff = false; h.storage.delete("apex26.envProbeOff"); }
    h.panel.refreshLightTunePanel();
    const suffix = noteSuffix(h.$("lt-v-" + id).textContent);
    got.push(suffix);
    assert.equal(suffix, note, `${id} latch=${latched} tier=${tier} pcl=${pcl}`);
  }
  assert.deepEqual(got, want.map((row) => row[5]));
});

test("gateNote reads G latches and skips storage on that path", () => {
  const h = bootTuner("wet", null, [{ id: "carEnvCube", def: 0, min: 0, max: 1 }]);
  let reads = 0;
  const getItem = h.ctx.localStorage.getItem;
  h.ctx.localStorage.getItem = (key) => {
    if (key === "apex26.perChunkOff" || key === "apex26.envProbeOff") reads += 1;
    return getItem(key);
  };
  h.LT.perChunkLights = 0.5;
  h.LT.roadChunkLamps = 1;
  h.LT.carEnvCube = 1;
  h.tier = 0;
  h.storage.set("apex26.perChunkOff", "1");
  h.storage.set("apex26.envProbeOff", "1");
  h.G.perChunkOff = false;
  h.G.envProbeOff = false;
  h.panel.refreshLightTunePanel();
  assert.equal(reads, 0, "a boolean on G is the latch; storage is not read");
  assert.equal(noteSuffix(h.$("lt-v-perChunkLights").textContent), "");
  assert.equal(noteSuffix(h.$("lt-v-carEnvCube").textContent), "");
  h.G.perChunkOff = true;
  h.G.envProbeOff = true;
  h.panel.refreshLightTunePanel();
  assert.equal(reads, 0);
  assert.equal(noteSuffix(h.$("lt-v-perChunkLights").textContent), GATE_HELD);
  assert.equal(noteSuffix(h.$("lt-v-roadChunkLamps").textContent), GATE_HELD);
  assert.equal(noteSuffix(h.$("lt-v-carEnvCube").textContent), GATE_HELD);
});

test("gateNote ignores storage and treats a missing or throwing G latch as off", () => {
  const h = bootTuner("wet", null, [{ id: "carEnvCube", def: 0, min: 0, max: 1 }]);
  let reads = 0;
  const getItem = h.ctx.localStorage.getItem;
  h.ctx.localStorage.getItem = (key) => {
    if (key === "apex26.perChunkOff" || key === "apex26.envProbeOff") reads += 1;
    return getItem(key);
  };
  delete h.G.perChunkOff;
  delete h.G.envProbeOff;
  h.storage.set("apex26.perChunkOff", "1");
  h.storage.set("apex26.envProbeOff", "1");
  h.LT.perChunkLights = 0.5;
  h.LT.carEnvCube = 1;
  h.tier = 0;
  h.panel.refreshLightTunePanel();
  assert.equal(reads, 0, "the tuner never reads apex26 latch keys");
  assert.equal(noteSuffix(h.$("lt-v-perChunkLights").textContent), "", "without G booleans the note stays off");
  assert.equal(noteSuffix(h.$("lt-v-carEnvCube").textContent), "");
  Object.defineProperty(h.G, "perChunkOff", { configurable: true, get() { throw new Error("getter blew"); } });
  h.panel.refreshLightTunePanel();
  assert.equal(noteSuffix(h.$("lt-v-perChunkLights").textContent), "", "a throwing getter reads as not latched");
  delete h.G.perChunkOff;
  h.G.perChunkOff = false;
  h.tier = 2;
  h.panel.refreshLightTunePanel();
  assert.equal(noteSuffix(h.$("lt-v-roadChunkLamps").textContent), GATE_SHED2, "governor notes still apply");
});


// #10660 L1: the WeatherArc `arc` setter cuts (grooveEnd = null; setWeatherLive when null),
// so closing the tuner must restore the arc only when the tuner session changed it.
function arcSpy(h, initial) {
  const sets = [], live = [];
  let arc = initial;
  Object.defineProperty(h.G, "weatherArc", { configurable: true, enumerable: true,
    get() { return arc; },
    set(v) { sets.push(v); arc = v; if (!v) live.push("live"); } });
  h.G.setWeatherLive = (w) => live.push("direct:" + w);
  return { sets, live, set: (v) => { arc = v; } };
}

test("#10660 L1: open + close with weatherArc null and no chip touched never hits the arc setter or setWeatherLive", () => {
  const h = bootTuner("dry");
  const spy = arcSpy(h, null);
  h.$("pm-lighting").onclick();
  h.panel.closeLightTuner(false);
  assert.deepEqual(spy.sets, [], "the arc setter is not called on a no-change close");
  assert.deepEqual(spy.live, [], "setWeatherLive is not called (no dry-line cut)");
});

test("#10660 L1: an arc the tuner session replaced is still put back on close", () => {
  const h = bootTuner("dry");
  const live = { id: "mixed" };
  const spy = arcSpy(h, live);
  h.$("pm-lighting").onclick();
  spy.set(null);   // a preview path dropped the arc while the panel was open
  h.panel.closeLightTuner(false);
  assert.equal(spy.sets.length, 1, "restored once");
  assert.equal(spy.sets[0], live, "with the arc saved at open");
});
