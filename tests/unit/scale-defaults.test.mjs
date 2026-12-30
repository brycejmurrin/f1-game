/* scale-defaults.test.mjs — the touch defaults, and the two floors they serve.
 *
 * css/tokens.css owns FIRST paint (the `@media (pointer: coarse)` block) and
 * js/ui/scale.js owns every write after it. They are two copies of the same
 * three numbers, and nothing held them together: on 2026-09-08 both were moved
 * to one person's phone settings (--hud-scale 1.24, buttons 1.4536x that = 1.80)
 * and the driving controls landed on top of the readouts on every phone —
 * #btn-brake over 119x53px of #minimap, #btn-boost over 59x84px of #hud-sectors,
 * at 852x393 and 667x375 alike. hud-layout.spec.js went red on 12 cases and
 * stayed red, because test:ui is not in the fast tier.
 *
 * This file is the cheap guard that would have caught it, and it pins the
 * ARGUMENT, not just the numbers:
 *
 *   1. CSS and JS agree. A drift between them is a phone that changes size on
 *      the first JS write.
 *   2. TARGET SIZE and READOUT SIZE are separate floors. XAG 107 asks ~15mm for
 *      a phone touch target (the Game Accessibility Guidelines say 0.96cm
 *      minimum, 2.4cm ideal; Android says 48dp); XAG 101 asks a px-at-DPI
 *      legibility floor for text, and its mobile figures are a DPI CORRECTION
 *      holding physical size constant, not a "touch gets a bigger UI" rule.
 *      One `(pointer: coarse)` branch raising both is what broke the layout, so
 *      the button ratio is asserted to carry the physical floor while
 *      --hud-scale is asserted NOT to carry a blanket bump.
 *   3. The default is a FLOOR and the range is generous — XAG 101 calls its
 *      sizes "the minimum default size ... upon game launch" and asks for
 *      scaling "larger or smaller at the player's discretion". So the old 1.80
 *      must stay REACHABLE on the slider; this is not a cap.
 *
 * The mm figures use the CSS reference pixel, 1/96in = 0.2646mm. They are
 * approximate by construction (a device pixel is not a reference pixel on every
 * phone) and are asserted with margin, as a floor rather than a target.
 *
 * Run: node --test tests/unit/scale-defaults.test.mjs   (npm run test:tooling-fast)
 */
import { readCssSource } from "../helpers/css-source.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { absSrc } from "../helpers/abs-src.mjs";
import { loadUiShape } from "../helpers/ui-shape-load.mjs";
import { ROOT, read } from "../helpers/root.mjs";
// scale.js saves the kept gear-row size through SettingRow.saveDelta (#7923 m19): the stubs carry the real one.
const saveDelta = (() => { const c = vm.createContext({ window: {} }); vm.runInContext(read("js/ui/setting-row.js"), c, { filename: absSrc("js/ui/setting-row.js") }); return c.window.SettingRow.saveDelta; })();

const tokens = read("css/tokens.css");
const scaleJs = read("js/ui/scale.js");

const MM_PER_PX = 25.4 / 96;

/** The `@media (pointer: coarse)` :root declarations, as {prop: value}. */
function coarseDefaults() {
  // Comments and newlines sit between the at-rule and the :root block, so match
  // lazily across them rather than assuming they are adjacent.
  const m = tokens.match(/@media \(pointer: coarse\)\s*\{[\s\S]*?:root\s*\{([^}]*)\}/);
  assert.ok(m, "css/tokens.css must declare the (pointer: coarse) :root block");
  const out = {};
  for (const d of m[1].split(";")) {
    const i = d.indexOf(":");
    if (i > 0) out[d.slice(0, i).trim()] = d.slice(i + 1).trim();
  }
  return out;
}

test("css/tokens.css and js/ui/scale.js agree on the touch defaults", () => {
  const css = coarseDefaults();
  assert.equal(css["--hud-btn-scale"], "var(--hud-btn-mult)", "touch buttons use their own default");
  const ratio = [null, css["--hud-btn-mult"]];
  const jsRatio = scaleJs.match(/const BTN_DEFAULT = ([\d.]+);/);
  assert.ok(jsRatio, "independent button default exists");
  assert.equal(Number(ratio[1]), Number(jsRatio[1]));

  const tablet = bootScale({}, { innerWidth: 1024, innerHeight: 768, matchMedia: (q) => ({ matches: q === "(pointer: coarse)" }) });
  assert.equal(Number(tablet.el("pm-hudscale").value), Number(css["--hud-scale"]) * 100);
  assert.equal(Number(tablet.el("pm-uiscale").value) / 100, Number(css["--ui-scale"]));
});

test("a phone's first-paint UI SIZE and scale.js's phone default agree (#5358)", () => {
  // The block right after the coarse one: touch AND a short side of at most 500 px, either orientation.
  const m = tokens.match(/@media \(pointer: coarse\) and \(max-height: (\d+)px\), \(pointer: coarse\) and \(max-width: (\d+)px\)\s*\{\s*:root\s*\{\s*--ui-scale:\s*([\d.]+);\s*--hud-btn-mult:\s*([\d.]+);\s*\}/);
  assert.ok(m, "css/tokens.css must declare the phone :root block");
  const js = scaleJs.match(/const PHONE_UI_DEFAULT = (\d+);/);
  assert.ok(js, "js/ui/scale.js must declare PHONE_UI_DEFAULT");
  assert.equal(Number(m[3]), Number(js[1]) / 100, "the CSS mirror and the JS default are one number");
  assert.equal(Number(m[4]) * 100, Number(scaleJs.match(/const PHONE_BTN_DEFAULT = ([\d.]+);/)[1]));
  const side = read("js/ui/ui-shape.js").match(/const phoneUi = \(\) => coarsePointer\(\) && shortSide\(\) <= (\d+);/);
  assert.ok(side, "phoneUi() is touch and a short side");
  assert.deepEqual([Number(m[1]), Number(m[2])], [Number(side[1]), Number(side[1])], "the media query and phoneUi() test the same short side");
});

test("the touch default puts every driving control over the physical floor", () => {
  // The rendered sizes, measured in Chromium at the default (2026-09-14):
  //   852x393  brake 90.0px (23.9mm)   boost 67.5px (17.9mm)
  //   667x375  brake 80.0px (21.2mm)   boost 60.0px (15.9mm)
  // The smallest of those is the one that has to clear the floor, and it is the
  // secondary column on the small phone. Derived here from the tokens rather
  // than hard-coded, so a change to --btn or the ratio is caught.
  const css = coarseDefaults();
  const ratio = Number(css["--hud-btn-mult"]);
  const hud = Number(css["--hud-scale"]);
  const overlays = readCssSource("css/overlays.css");
  const btn = Number(overlays.match(/--btn:\s*(\d+)px/)[1]);
  // The dock's own fit factor, measured: the painted pedal is ~0.947 of --btn
  // before the button scale, and the secondary column is ~0.71 of it.
  const paintedMm = (frac) => btn * frac * hud * ratio * MM_PER_PX;
  const pedal = paintedMm(0.947), secondary = paintedMm(0.71);
  assert.ok(secondary >= 15,
    `the secondary buttons land at ~${secondary.toFixed(1)}mm; XAG 107 asks ~15mm ` +
    `minimum for a phone touch target. Raise the --hud-btn-scale ratio, do NOT ` +
    `raise --hud-scale — that carries the readouts up too and is what put the ` +
    `pedal column on the minimap`);
  assert.ok(pedal >= 15, `the pedals land at ~${pedal.toFixed(1)}mm, under the 15mm floor`);
  // And the other direction: 2.3x the floor is what covered the minimap.
  assert.ok(pedal <= 28,
    `the pedals land at ~${pedal.toFixed(1)}mm. Past ~28mm the stacked column ` +
    `exceeds half the short edge of a 393px phone and reaches #minimap — that is ` +
    `the 2026-09-08 regression. Verify with tests/specs/hud-layout.spec.js before ` +
    `moving this bound`);
});

test("--hud-scale carries no blanket touch bump, and the old size stays reachable", () => {
  const css = coarseDefaults();
  assert.equal(Number(css["--hud-scale"]), 1,
    "--hud-scale is the READOUT axis and its coarse default is 1 on purpose: XAG " +
    "101's mobile sizes are a DPI correction holding physical size constant, not " +
    "a touch bump, and no published guidance prescribes a coarse-pointer UI-scale " +
    "multiplier at all. Size the BUTTONS via the --hud-btn-scale ratio instead");
  // The default is a floor, not a cap. 1.80 (the old default) must still be a
  // value the player can pick, or lowering the default has quietly removed it.
  const min = Number(scaleJs.match(/const SCALE_MIN = (\d+);/)[1]);
  const max = Number(scaleJs.match(/const SCALE_MAX = (\d+);/)[1]);
  assert.ok(max >= 180, `SCALE_MAX is ${max}; the pre-2026-09-14 default of 180 must stay reachable`);
  assert.ok(min <= 100, `SCALE_MIN is ${min}; players must be able to go below the default too`);
});

// ── PANEL OPACITY (DISPLAY › HUD), BUTTON OPACITY's twin ──────────────────────
// UiScale.create(G) run for real in node:vm over stub elements: the slider
// writes --hud-panel-a on <html> only once moved, clamps to 20-100, and its
// revert clears it — the same contract as BUTTON OPACITY beside it.
// The second argument is a viewport ({matchMedia}) or {caps, viewport} (an in-race HUD with --hud-cap).
function bootScale(stored = {}, opts = {}) {
  const viewport = opts.matchMedia ? opts : (opts.viewport || { matchMedia: () => ({ matches: false }) });
  const caps = opts.matchMedia ? undefined : opts.caps;
  const rootStyle = new Map(caps ? [["--hud-cap", caps]] : []);
  const els = new Map();
  const el = (id) => {
    if (!els.has(id)) {
      const cls = new Set();
      els.set(id, {
        id, value: "", textContent: "", hidden: true, oninput: null, onclick: null,
        classList: { toggle: (c, on) => (on ? cls.add(c) : cls.delete(c)), contains: (c) => cls.has(c) },
        closest() { return this._row || null; },
      });
    }
    return els.get(id);
  };
  for (const id of ["pm-panelopacity", "pm-btnopacity"]) el(id)._row = el(id + "-row");
  opts.prep?.(el);
  const store = {
    get: (k, d) => (k in stored ? stored[k] : d),
    set: (k, v) => { if (v === null) delete stored[k]; else stored[k] = v; }, batch: (fn) => fn(),
    raw: () => null, rawSet: () => {},
  };
  const ctx = vm.createContext({
    Math, Number, String, JSON, isFinite, Object, Array,
    Log: { info() {} },
    SettingRow: { saveDelta, wire() {}, paint() {}, labels: (v) => v.map((x) => [x, x]) },
    PerfGov: { setAutoRes() {} },
    requestAnimationFrame: () => 0, ...opts.globals,
    window: viewport,
    document: { body: caps ? { classList: { contains: (c) => c === "in-race" } } : undefined, documentElement: { style: {
      setProperty: (k, v) => rootStyle.set(k, String(v)), removeProperty: (k) => rootStyle.delete(k), getPropertyValue: (k) => rootStyle.get(k) ?? "",
    } } },
  });
  loadUiShape(ctx);
  vm.runInContext(scaleJs.replace(/^const UiScale\b/m, "var UiScale"), ctx, { filename: absSrc("js/ui/scale.js") });
  const api = vm.runInContext("UiScale", ctx).create({ $: el, els: {}, store, gfx: {}, updateTrackPreview() {} });
  return { api, el, rootStyle, stored, doc: ctx.document };
}

test("roomy desktop menus follow the viewport until UI SIZE is set and resume on reset", () => {
  const query = "(pointer: fine) and (min-width: 1600px) and (min-height: 900px)";
  const block = tokens.split("@media " + query)[1]?.split("}")[0];
  assert.match(block || "", /--ui-scale: 1\.15;/);
  let onChange;
  const desktop = { matches: true, addEventListener(event, cb) { if (event === "change") onChange = cb; } };
  const viewport = { matchMedia: (q) => q === query ? desktop : { matches: false } };
  const { api, el, rootStyle, stored } = bootScale({}, viewport);
  const label = () => el("pm-uiscale-v").textContent;
  assert.equal(label(), "100%");
  assert.equal(rootStyle.has("--ui-scale"), false);
  assert.equal(el("pm-hudscale").value, "100");
  assert.equal(el("pm-btnscale").value, "100");
  desktop.matches = false;
  onChange();
  assert.equal(label(), "100%");
  api.setScale("uiScale", "--ui-scale", 120);
  desktop.matches = true;
  onChange();
  assert.equal(label(), "104%");
  assert.equal(rootStyle.get("--ui-scale"), "1.2");
  el("pm-uiscale-r").onclick({ preventDefault() {}, stopPropagation() {} });
  assert.equal(stored.uiScale, undefined);
  assert.equal(rootStyle.has("--ui-scale"), false);
  assert.equal(label(), "100%");
});

test("Fire TV (#10261): UI SIZE defaults to the ten-foot size and paints it; iPhone 15 and MacBook keep theirs", () => {
  const tvIB = (on) => ({ InputBindings: { tv: { on, uiScale: (h) => Math.max(100, Math.min(200, Math.round(h / 540 * 4) * 25)) } } });
  const tv = bootScale({}, { viewport: { innerWidth: 1920, innerHeight: 1080, matchMedia: () => ({ matches: false }) }, globals: tvIB(true) });
  assert.equal(tv.el("pm-uiscale").value, "200", "a 1920x1080 TV web view starts at 200 %");
  assert.equal(tv.rootStyle.get("--ui-scale"), "2", "and the TV default is painted while unset (CSS has no TV token)");
  assert.equal(tv.stored.uiScale, undefined, "nothing is written to the save");
  const phone = bootScale({}, { viewport: { innerWidth: 852, innerHeight: 393, matchMedia: (q) => ({ matches: q === "(pointer: coarse)" }) }, globals: tvIB(false) });
  assert.equal(phone.el("pm-uiscale").value, "70", "iPhone 15 852x393 touch: unchanged");
  assert.equal(phone.rootStyle.has("--ui-scale"), false);
  const roomy = "(pointer: fine) and (min-width: 1600px) and (min-height: 900px)";
  const mac = bootScale({}, { viewport: { innerWidth: 1728, innerHeight: 1117, matchMedia: (q) => ({ matches: q === roomy, addEventListener() {} }) }, globals: tvIB(false) });
  assert.equal(mac.el("pm-uiscale").value, "115", "MacBook 1728x1117: unchanged");
  assert.equal(mac.rootStyle.has("--ui-scale"), false, "the CSS token still owns the Mac's first paint");
});

test("device-relative labels preserve physical values, keyboard increments, and reset", () => {
  const viewport = { innerWidth: 393, innerHeight: 852, matchMedia: q => ({ matches: q === "(pointer: coarse)" }) };
  const phone = bootScale({}, viewport);
  for (const [key, id, baseline] of [["uiScale", "pm-uiscale", 70], ["hudScale", "pm-hudscale", 100], ["hudBtnScale", "pm-btnscale", 143.25]]) {
    assert.equal(phone.el(id).value, String(baseline));
    assert.equal(phone.el(id).ariaValueText, "100%");
    assert.equal(phone.stored[key], undefined);
    const input = phone.el(id);
    const next = { target: { value: String(baseline + 0.25) } };
    input.oninput(next);
    if (input.onchange) input.onchange(next);
    assert.equal(phone.stored[key], baseline + 0.25);
    assert.equal(input.ariaValueText, Math.round((baseline + 0.25) * 100 / baseline) + "%");
    phone.el(id + "-r").onclick({ preventDefault() {}, stopPropagation() {} });
    assert.equal(input.ariaValueText, "100%");
  }
  const old = bootScale({ uiScale: 50, hudBtnScale: 125 }, viewport);
  assert.equal(old.el("pm-uiscale").ariaValueText, "71%");
  assert.equal(old.el("pm-btnscale").ariaValueText, "87%");
  assert.equal(old.rootStyle.get("--hud-btn-scale"), "1.25");
  const tablet = bootScale({}, { ...viewport, innerWidth: 1024, innerHeight: 768 });
  assert.equal(tablet.el("pm-btnscale").value, "125");
  assert.equal(tablet.el("pm-btnscale").ariaValueText, "100%");
});

test("PANEL OPACITY: unset writes nothing; the slider clamps to 20-100 and reverts", () => {
  const { el, rootStyle, stored } = bootScale();
  assert.equal(rootStyle.has("--hud-panel-a"), false, "nothing stored => no inline property");
  assert.equal(el("pm-panelopacity").value, "100");
  assert.equal(el("pm-panelopacity-v").textContent, "100%");
  assert.equal(el("pm-panelopacity-r").hidden, true);
  el("pm-panelopacity").oninput({ target: { value: "40" } });
  assert.equal(stored.hudPanelOpacity, 40);
  assert.equal(rootStyle.get("--hud-panel-a"), "0.4");
  assert.equal(el("pm-panelopacity-v").textContent, "40%");
  assert.equal(el("pm-panelopacity-r").hidden, false);
  assert.ok(el("pm-panelopacity-row").classList.contains("tune-over"));
  el("pm-panelopacity").oninput({ target: { value: "3" } });
  assert.equal(stored.hudPanelOpacity, 20, "20% is the floor");
  el("pm-panelopacity-r").onclick();
  assert.equal("hudPanelOpacity" in stored, false);
  assert.equal(rootStyle.has("--hud-panel-a"), false);
  assert.equal(rootStyle.has("--hud-btn-opacity"), false, "BUTTON OPACITY is a separate axis");
  // A stored out-of-range number is clamped on boot: 250 clamps to 100, the default, so it is unset.
  const over = bootScale({ hudPanelOpacity: 250 });
  assert.equal(over.rootStyle.has("--hud-panel-a"), false);
  assert.equal("hudPanelOpacity" in over.stored, false);
});

test("OPACITY 100 is the default, never an override (#14143 H12)", () => {
  for (const [id, key, prop] of [["pm-panelopacity", "hudPanelOpacity", "--hud-panel-a"], ["pm-btnopacity", "hudBtnOpacity", "--hud-btn-opacity"]]) {
    const a = bootScale();
    a.el(id).oninput({ target: { value: "60" } });
    a.el(id).oninput({ target: { value: "100" } });
    assert.equal(key in a.stored, false, `${id} at 100 leaves apex26.${key} unset`);
    assert.equal(a.rootStyle.has(prop), false);
    assert.equal(a.el(`${id}-r`).hidden, true, "no revert for the default");
    // Bryce's 11-26 export stored hudPanelOpacity 100: it boots unset, with no override bar.
    const legacy = bootScale({ [key]: 100 });
    assert.equal(key in legacy.stored, false, `a stored ${key} 100 is unset on boot`);
    assert.equal(legacy.el(`${id}-r`).hidden, true);
    assert.equal(legacy.el(`${id}-v`).textContent, "100%");
  }
});

test("HUD SIZE / BUTTON SIZE / BUTTON + PANEL OPACITY survive a reload with the same CSS value (B·H11 settings audit)", () => {
  // These were seed-only: a stored value was read, but nothing proved the slider's write round-trips.
  const ROWS = [
    ["pm-hudscale", "hudScale", "130", "--hud-scale"],
    ["pm-btnscale", "hudBtnScale", "140", "--hud-btn-scale"],
    ["pm-btnopacity", "hudBtnOpacity", "55", "--hud-btn-opacity"],
    ["pm-panelopacity", "hudPanelOpacity", "60", "--hud-panel-a"],
  ];
  const defaults = bootScale().rootStyle;
  for (const [id, key, v, prop] of ROWS) {
    const a = bootScale();
    a.el(id).oninput({ target: { value: v } });
    assert.ok(key in a.stored, `${id} stores apex26.${key}`);
    const live = a.rootStyle.get(prop);
    assert.ok(live !== undefined, `${id} writes ${prop}`);
    const b = bootScale({ ...a.stored });
    assert.equal(b.rootStyle.get(prop), live, `${key} re-applies ${prop} after a reload`);
    assert.notEqual(defaults.get(prop), live, `${key}=${v} differs from a defaults boot`);
  }
});

test("PANEL OPACITY: the HUD plates read the effective token, and HIGH CONTRAST pins it at 1", () => {
  const hud = read("css/hud.css");
  assert.match(tokens, /--hud-panel-a-eff:\s*max\(0\.45, var\(--hud-panel-a, 1\)\);/,
    "unset is exactly 1 (shipped alphas unchanged) and no text plate thins under 0.45 of its alpha");
  const hc = tokens.match(/:root\[data-ui-contrast="high"\] \{([^}]*)\}/);
  assert.ok(hc && /--hud-panel-a-eff:\s*1;/.test(hc[1]), "HIGH CONTRAST must pin --hud-panel-a-eff at 1");
  // Every listed plate reads the one strip token, which multiplies the effective token.
  assert.ok(hud.includes("--hud-strip-bg: color-mix(in srgb, var(--look-hud-bg) calc(100% * var(--hud-panel-a-eff)), transparent);"),
    "--hud-strip-bg is the one panel token");
  for (const sel of [".hud-box {", ".hud-gaps {", "#hud-gearbox {", "#hud-tach {", "#minimap {", "#hud-sectors {",
    "#hud-limits {", "#announce {", "#bc-tower {"]) {
    const at = hud.indexOf("\n" + sel);
    assert.ok(at >= 0, sel);
    const block = hud.slice(at, hud.indexOf("\n}", at + 1));
    assert.ok(block.includes("background: var(--hud-strip-bg);") || block.includes("background: var(--hud-strip-bg)"), sel + " plate");
  }
  // Lights, flags and the OT/AERO fills are signals, not plates.
  const lights = hud.indexOf("\n#lights {");
  assert.ok(lights >= 0, "#lights block");
  assert.doesNotMatch(hud.slice(lights, hud.indexOf("\n}", lights + 1)), /hud-panel-a/);
  assert.doesNotMatch(hud, /#hud-(ot|aero)[^{]*\{[^}]*hud-panel-a/);
  assert.match(read("js/ui/settings-export.js"), /k: "hudPanelOpacity", lane: "json", group: "display", def: null/);
});

// #5166 moved the touch default LOW -> MED; #5227 moved it MED -> AUTO capped at MED's 0.75. What the
// boot APPLIES, not just what the helper says: an unset phone starts at 0.75 with the governor's
// resolution stage ON under a 0.75 ceiling, a stored choice wins over the default, and a pointer device
// is unchanged (AUTO, ceiling 1). `scale0` is the backend's scale when the boot reaches applyResMode.
// The real js/input/bindings.js (its InputBindings.tv.render is the TV pixel budget), off a TV.
function bindingsCtx() {
  const ctx = vm.createContext({ Math, Object, Array, Number, isFinite, JSON, Map, Set, String, RegExp, Promise, URLSearchParams,
    navigator: { userAgent: "" }, location: { search: "" }, localStorage: { getItem: () => null, setItem() {} },
    Log: { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false } });
  for (const f of ["js/input/controller-profiles.js", "js/input/bindings.js"]) vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  return ctx;
}
function bootRes({ coarse, iphone = false, stored = {}, scale0 = 1, tv = null, gfx = null }) {
  const calls = { scale: [], autoRes: [], painted: [], ceil: [], dpr: [], capDpr: [] };
  let live = scale0;
  const ctx = vm.createContext({
    Math, Number, String, JSON, isFinite, Object, Array,
    Log: { info() {} },
    SettingRow: { saveDelta, wire: (id, o) => { if (id === "pm-res") calls.pick = o.write; }, paint: (el, v) => { if (el && el.id === "pm-res") calls.painted.push(v); }, labels: (v) => v.map((x) => [x, x]) },
    GfxQuality: { isIPhone: () => iphone, tvTier: () => !!tv?.tier },
    PerfGov: { setAutoRes: (on) => calls.autoRes.push(on), setResCeil: (v) => calls.ceil.push(v) },
    requestAnimationFrame: () => 0,
    window: { matchMedia: (q) => ({ matches: q === "(pointer: coarse)" ? coarse : false }), innerWidth: tv?.w, innerHeight: tv?.h, devicePixelRatio: 2 },
    ...(tv ? { InputBindings: { tv: { on: true, uiScale: () => 100, render: tv.render } } } : {}),
    document: { documentElement: { style: { setProperty() {}, removeProperty() {} } } },
  });
  loadUiShape(ctx);
  vm.runInContext(scaleJs.replace(/^const UiScale\b/m, "var UiScale"), ctx, { filename: absSrc("js/ui/scale.js") });
  const el = (id) => ({ id, value: "", textContent: "", hidden: true, classList: { toggle() {}, contains: () => false }, closest: () => null });
  // GameStore semantics: set(k, undefined) REMOVES the key (null would be stored as JSON null).
  const store = { get: (k, d) => (k in stored ? stored[k] : d), set: (k, v) => { if (v === undefined) delete stored[k]; else stored[k] = v; }, batch: (fn) => fn(), raw: () => null, rawSet() {} };
  vm.runInContext("UiScale", ctx).create({ $: el, els: {}, store, gfx: gfx || { setRenderScale: (v) => { live = v; calls.scale.push(v); }, getRenderScale: () => live, setDprBoost: (n) => { calls.dpr.push(n); return false; }, ...(tv?.glx ? {} : { capDpr: (n) => { calls.capDpr.push(n); return true; } }) }, updateTrackPreview() {} });
  calls.stored = stored;
  return calls;
}

test("RESOLUTION: a non-iPhone touch device with nothing stored boots on AUTO at MED's 0.75, governor-driven under a 0.75 ceiling (#5227)", () => {
  const c = bootRes({ coarse: true });
  assert.deepEqual(c.painted, ["auto"]);
  assert.deepEqual(c.scale, [0.75], "the boot's 1.0 comes down to the phone ceiling: never sharper than MED");
  assert.deepEqual(c.ceil, [0.75]);
  assert.deepEqual(c.autoRes, [true], "the resolution stage is the governor's again");
});

test("GRAPHICS TV (#10770): DPR 1 and AUTO under the TV pixel ceiling; a TV off the TV tier and every other device unchanged", () => {
  const render = vm.runInContext("InputBindings.tv.render", bindingsCtx());
  const tv = bootRes({ coarse: false, tv: { tier: true, w: 960, h: 540, render } });
  assert.deepEqual([tv.painted, tv.capDpr, tv.ceil, tv.scale, tv.autoRes], [["auto"], [1], [0.75], [0.75], [true]], "960x540 at DPR 1 x 0.75 = 720x405");
  const big = bootRes({ coarse: false, tv: { tier: true, w: 1920, h: 1080, render } });
  assert.deepEqual([big.capDpr, big.ceil], [[1], [0.5]], "a 1920x1080 view: 960x540, the renderers' 0.5 floor");
  const glx = bootRes({ coarse: false, tv: { tier: true, glx: true, w: 960, h: 540, render } });
  assert.deepEqual([glx.capDpr, glx.ceil], [[], [0.5]], "GLX keeps DPR 2 (no capDpr), so its budget takes the 0.5 floor: 960x540");
  const low = bootRes({ coarse: false, stored: { resMode: "low" }, tv: { tier: true, w: 960, h: 540, render } });
  assert.deepEqual([low.capDpr, low.scale, low.ceil], [[1], [0.5], []], "a picked RESOLUTION wins; DPR 1 still holds: 480x270");
  const lowTier = bootRes({ coarse: false, tv: { tier: false, w: 960, h: 540, render } });
  assert.deepEqual([lowTier.capDpr, lowTier.ceil], [[], [1]], "GRAPHICS LOW on a TV: exactly today's AUTO");
  assert.deepEqual(bootRes({ coarse: false }).capDpr, [], "a MacBook never caps its DPR");
  assert.deepEqual(bootRes({ coarse: true }).capDpr, [], "a phone never caps its DPR");
});

test("fresh iPhone rendering pins HIGH while a saved AUTO still runs the governor", () => {
  const fresh = bootRes({ iphone: true, coarse: true });
  assert.deepEqual([fresh.painted, fresh.scale, fresh.autoRes], [["high"], [1], [false]]);
  const saved = bootRes({ iphone: true, coarse: true, stored: { resMode: "auto", resSchema: 2 } });
  assert.deepEqual([saved.painted, saved.scale, saved.autoRes], [["auto"], [0.75], [true]]);
});

test("RESOLUTION: a phone's AUTO never RAISES a scale that already sits under its ceiling", () => {
  const c = bootRes({ coarse: true, scale0: 0.6 });
  assert.deepEqual(c.scale, [], "0.6 is the governor's to climb from, not a jump to 0.75");
  assert.deepEqual(c.ceil, [0.75]);
  assert.deepEqual(c.autoRes, [true]);
});

test("RESOLUTION: a stored choice wins over the touch default", () => {
  for (const [mode, v] of [["low", 0.5], ["high", 1.0], ["med", 0.75]]) {
    const c = bootRes({ coarse: true, stored: { resMode: mode, resSchema: 2 } });
    assert.deepEqual(c.painted, [mode], `stored ${mode} stays ${mode}`);
    assert.deepEqual(c.scale, [v]);
  }
  const auto = bootRes({ coarse: true, stored: { resMode: "auto" } });
  assert.deepEqual(auto.painted, ["auto"]);
  assert.deepEqual(auto.scale, [0.75], "a phone's AUTO is capped at MED, stored or not");
  assert.deepEqual(auto.autoRes, [true], "AUTO hands the scale to the governor");
  const high = bootRes({ coarse: true, stored: { resMode: "high", resSchema: 2 } });
  assert.deepEqual([high.scale, high.autoRes, high.ceil], [[1.0], [false], []], "a pinned HIGH is untouched by the AUTO ceiling");
});

// #5222: MAX is the only RESOLUTION that asks the renderer for the device's own DPR (3); every other mode, the
// shipped AUTO default and Bryce's stored HIGH included, asks for none, so their pictures are today's.
test("RESOLUTION MAX boosts the DPR to 3 at scale 1.0; AUTO, LOW, MED and HIGH ask for no boost (#5222)", () => {
  const max = bootRes({ coarse: true, stored: { resMode: "max", resSchema: 2 } });
  assert.deepEqual([max.painted, max.scale, max.autoRes, max.ceil, max.dpr], [["max"], [1.0], [false], [], [3]]);
  for (const mode of ["auto", "low", "med", "high"]) {
    assert.deepEqual(bootRes({ coarse: true, stored: { resMode: mode, resSchema: 2 } }).dpr, [0], mode);
  }
  assert.deepEqual(bootRes({ coarse: true }).dpr, [0], "nothing stored: the default asks for no boost");
  const exp = JSON.parse(read("tests/data/settings-live-export-2026-11-10.json"));
  assert.deepEqual(bootRes({ coarse: true, stored: { resMode: exp.settings.display.resMode, resSchema: 2 } }).dpr, [0], "Bryce's current export (HIGH)");
});

// #15259: a phone's RESOLUTION change moves the DPR cap and the scale; TLX rebuilds its targets once for the pair.
// Runs the real applyResMode against TLX's own members, cut from tlx.js; only the resize itself is a recorder.
function tlxRes({ mobile, dpr = 3, scale0 = 1, resMode, tv = null }) {
  const src = read("js/render/three/tlx.js");
  const cut = (head, indent) => {
    const at = src.indexOf("\n" + indent + head);
    assert.ok(at >= 0, "tlx.js: " + head);
    const line = src.slice(at + 1, src.indexOf("\n", at + 1));
    return /\},?$/.test(line) ? line : src.slice(at + 1, src.indexOf("\n" + indent + "}", at + 1) + indent.length + 3);
  };
  const fn = (name, indent = "      ") => cut("function " + name + "(", indent);
  const stage = src.includes("function stageScale(") ? fn("stageScale") : "";
  const member = (head) => cut(head, "        ").replace(/,?\s*$/, ",");
  const sizes = [];
  const gfx = vm.runInNewContext(`(() => {
    const labDprCap = (c) => c, _lite = null, mobileTier = ${mobile}, _ssOk = !mobileTier;
    let renderScale = ${scale0}, _dprBoost = 0, _dprCeil = 0, _dprPreset = 0;
    ${fn("dprCapFor", "  ")}
    let DPR_CAP = dprCapFor(_lite, mobileTier, _dprPreset, 0);
    const present = () => [852, 393].map((c) => Math.round(c * Math.min(${dpr}, DPR_CAP)));
    let presentW = present()[0];
    // Desktop supersampling: a ceiling that reads the present size the last resize left behind.
    const _ssCeil = () => (_dprBoost > 0 && presentW > 852 * 1.5 ? 1.5 : 1);
    function resizeNow() { presentW = present()[0]; sizes.push([...present(), renderScale].join("x")); }
    ${stage}
    ${fn("reCapDpr")}
    return { isMobile: mobileTier,
      ${member("setRenderScale(s) {")}
      ${member("getRenderScale() {")}
      ${member("capDpr(n) {")}
      ${member("setDprBoost(n")}
    };
  })()`, { sizes, Math }, { filename: "vm-page:tlx-res" });
  const calls = bootRes({ coarse: mobile, stored: { resMode, resSchema: 2 }, gfx, tv });
  return { gfx, boot: sizes.splice(0), pick: (id) => { sizes.length = 0; calls.pick(id); return [...sizes]; } };
}

test("RESOLUTION on a phone resizes TLX once per change, to the same size and scale (#15259)", () => {
  const p = tlxRes({ mobile: true, resMode: "auto" });
  assert.deepEqual(p.boot, ["1278x590x0.75"], "AUTO's boot");
  assert.deepEqual(p.pick("max"), ["2556x1179x1"], "AUTO -> MAX");
  assert.deepEqual(p.pick("auto"), ["1278x590x0.75"], "MAX -> AUTO");
  assert.deepEqual([p.pick("max"), p.pick("low"), p.pick("high")], [["2556x1179x1"], ["1278x590x0.5"], ["1278x590x1"]]);
  assert.deepEqual([p.pick("max"), p.pick("high")], [["2556x1179x1"], ["1278x590x1"]], "only the DPR moves");
  // The boost moves but the cap does not: the crash sentinel's capDpr(1) holds it.
  const held = tlxRes({ mobile: true, resMode: "auto" });
  held.gfx.capDpr(1);
  assert.deepEqual([held.pick("max"), held.pick("auto")], [["852x393x1"], ["852x393x0.75"]], "the scale still lands");
  // A governor scale under the ceiling is never raised by AUTO.
  assert.deepEqual(tlxRes({ mobile: true, scale0: 0.6, resMode: "auto" }).boot, []);
});

test("RESOLUTION on a desktop keeps TLX's two steps: supersampling needs the new present size (#15259)", () => {
  const d = tlxRes({ mobile: false, resMode: "auto" });
  assert.deepEqual(d.boot, []);
  assert.deepEqual(d.pick("max"), ["2556x1179x1", "2556x1179x1.5"]);
  assert.deepEqual(d.pick("low"), ["1704x786x1.5", "1704x786x0.5"]);
});

test("RESOLUTION on a TV keeps the DPR and the scale apart (#15259)", () => {
  const t = tlxRes({ mobile: true, scale0: 0.75, resMode: "max", tv: { w: 960, h: 540, tier: true, render: () => ({ ceil: 0.75 }) } });
  assert.deepEqual(t.boot, ["2556x1179x0.75", "852x393x0.75", "852x393x1"], "MAX raises the cap, the TV caps it at 1, then the scale");
});

// Bryce's live export (2026-11-09) stores RESOLUTION HIGH: the #5227 default must not move him.
test("RESOLUTION: Bryce's live export keeps its stored HIGH, pinned at 1.0", () => {
  const exp = JSON.parse(read("tests/data/settings-live-export-2026-11-09.json"));
  assert.equal(exp.settings.display.resMode, "high");
  const c = bootRes({ coarse: true, stored: { resMode: exp.settings.display.resMode, resSchema: 2 } });
  assert.deepEqual([c.painted, c.scale, c.autoRes, c.ceil], [["high"], [1.0], [false], []]);
});

// #5198 part 3: a phone's stored LOW from before #5166 was the old DEFAULT, not a choice (a settings
// file saved then carried it as a value). Bryce's export: resMode "low", not in `changed`. resSchema 2
// runs once: the implicit phone LOW follows the default again; a LOW picked after that is kept.
test("RESOLUTION migration: a phone's pre-#5166 stored LOW boots at the default (AUTO at 0.75) and is unset, once", () => {
  const c = bootRes({ coarse: true, stored: { resMode: "low" } });
  assert.deepEqual(c.painted, ["auto"]);
  assert.deepEqual(c.scale, [0.75]);
  assert.equal("resMode" in c.stored, false, "removed (not null), so a later default change applies too");
  assert.equal(c.stored.resSchema, 2);
  // The player then really picks LOW: the next boot keeps it (the migration does not re-run).
  c.stored.resMode = "low";
  const again = bootRes({ coarse: true, stored: c.stored });
  assert.deepEqual(again.painted, ["low"]);
  assert.deepEqual(again.scale, [0.5]);
});

test("RESOLUTION migration: only a phone's LOW moves; HIGH/MED/AUTO and a desktop's LOW stay", () => {
  for (const mode of ["med", "high", "auto"]) {
    const c = bootRes({ coarse: true, stored: { resMode: mode } });
    assert.deepEqual(c.painted, [mode], `phone ${mode} kept`);
    assert.equal(c.stored.resSchema, 2);
  }
  const desk = bootRes({ coarse: false, stored: { resMode: "low" } });
  assert.deepEqual(desk.painted, ["low"], "LOW was never a desktop default, so it was chosen");
  assert.deepEqual(desk.scale, [0.5]);
  const fresh = bootRes({ coarse: true });
  assert.equal(fresh.stored.resSchema, 2, "a fresh install is stamped, so a LOW it later picks survives");
  assert.equal("resMode" in fresh.stored, false, "the migration writes no resMode of its own");
});

test("RESOLUTION migration: Bryce's own export is the case it fixes", () => {
  const exp = JSON.parse(read("tests/data/settings-defaults-export.json"));
  assert.equal(exp.settings.display.resMode, "low", "stored (a perDevice unset key exports null)");
  assert.ok(!exp.changed.includes("display.resMode"), "equal to the default it shipped with, never chosen");
  const c = bootRes({ coarse: true, stored: { resMode: exp.settings.display.resMode } });
  assert.deepEqual(c.scale, [0.75]);
});

test("RESOLUTION: a pointer device with nothing stored is unchanged (AUTO, governor-driven)", () => {
  const c = bootRes({ coarse: false });
  assert.deepEqual(c.painted, ["auto"]);
  assert.deepEqual(c.scale, []);
  assert.deepEqual(c.ceil, [1], "a pointer device's AUTO may climb to full resolution");
  assert.deepEqual(c.autoRes, [true]);
});

test("UiScale.defaultResMode() follows the iPhone graphics profile without create(G)", () => {
  for (const [iphone, expected] of [[true, "high"], [false, "auto"]]) {
    const ctx = vm.createContext({ GfxQuality: { isIPhone: () => iphone } });
    assert.equal(vm.runInContext(scaleJs + "\n;UiScale.defaultResMode()", ctx), expected);
  }
  assert.match(scaleJs, /store\.get\("resMode", defaultResMode\(\)\)/, "the live row reads the same helper SPEC consumes");
});

 test("button default and override survive HUD size changes", () => {
  const { api, stored, el } = bootScale();
  assert.equal(el("pm-btnscale").value, "100");
  api.setScale("hudScale", "--hud-scale", 180);
  api.applyBtnScale();
  assert.equal(el("pm-btnscale").value, "100");
  el("pm-btnscale").oninput({ target: { value: "145" } });
  api.setScale("hudScale", "--hud-scale", 70);
  api.applyBtnScale();
  assert.equal(stored.hudBtnScale, 145);
  assert.equal(el("pm-btnscale").value, "145");
});

// #5256 option D (Bryce, `decision: top band D`, 2026-11-18T09:07Z): the tower and the gear row size independently, and
// moving one slider never resizes the other. HUD SIZE paints each band at min(slider, its cap); when BUTTON SIZE moves
// while the gear row is held under HUD SIZE, apex26.hudBotKeep remembers that row's size so freed room never grows it.
// Caps are "top bot pedals steer steerKeep btnFloor": the owner cell's 852x393 tower 112 %, gear row 101 % (HUD SIZE 155 /
// BUTTON SIZE 245 test profile, the options comment on #5256, 2026-11-11T21:03Z).
const OWNER_CAPS = "1.12 1.01 2.5 2.6 2.4 0.82";
test("#5256 D: a BUTTON SIZE move keeps the held gear row's size; a HUD SIZE move lets it go", () => {
  const { el, api, stored, rootStyle } = bootScale({ hudScale: 155, hudBtnScale: 245 }, { caps: OWNER_CAPS });
  assert.equal(el("pm-hudscale").value, "112", "HUD SIZE reads what the larger band paints");
  assert.equal(el("pm-hudscale-v").textContent, "112% · bottom row 101% · max", "and names the held gear row");
  assert.equal(rootStyle.has("--hud-bot-keep"), false, "nothing kept before a BUTTON SIZE move");
  el("pm-btnscale").oninput({ target: { value: "200" } });
  assert.deepEqual({ ...stored.hudBotKeep }, { hud: 112, bot: 101 }, "the gear row's painted size, against HUD SIZE's number");
  assert.equal(stored.hudScale, 112, "HUD SIZE is pinned to what it painted (pinPainted)");
  assert.equal(rootStyle.get("--hud-bot-keep"), "1.01", "fitHud caps the bottom band at it");
  // A later caps read (the dock shrank, room freed) does not refresh the keep: it is the size the player had.
  rootStyle.set("--hud-cap", "1.12 1.12 2.5 2.6 2.4 0.82");
  el("pm-btnscale").oninput({ target: { value: "120" } });
  assert.deepEqual({ ...stored.hudBotKeep }, { hud: 112, bot: 101 }, "a second BUTTON SIZE move keeps the first size");
  assert.equal(rootStyle.get("--hud-bot-keep"), "1.01");
  // It survives a reload.
  assert.equal(bootScale({ ...stored }, { caps: OWNER_CAPS }).rootStyle.get("--hud-bot-keep"), "1.01", "kept across a reload");
  // HUD SIZE moving is the player choosing both rows' number again.
  el("pm-hudscale").oninput({ target: { value: "100" } });
  assert.equal("hudBotKeep" in stored, false, "a HUD SIZE move clears it");
  assert.equal(rootStyle.has("--hud-bot-keep"), false);
  // Any other route that changes HUD SIZE (a profile restore, __apex.hudScale) voids a stale keep.
  const b = bootScale({ hudScale: 155, hudBtnScale: 245 }, { caps: OWNER_CAPS });
  b.el("pm-btnscale").oninput({ target: { value: "200" } });
  assert.equal(b.rootStyle.get("--hud-bot-keep"), "1.01");
  b.api.setScale("hudScale", "--hud-scale", 90);
  assert.equal(b.rootStyle.has("--hud-bot-keep"), false, "a keep taken at 112 % does not hold HUD SIZE 90");
});

test("#5256 D: nothing is kept when the gear row is not held, HUD SIZE is unset, or outside a race", () => {
  const fits = bootScale({ hudScale: 100, hudBtnScale: 245 }, { caps: "1.12 1.2 2.5 2.6 2.4 0.82" });
  fits.el("pm-btnscale").oninput({ target: { value: "200" } });
  assert.equal("hudBotKeep" in fits.stored, false, "both rows paint HUD SIZE's 100 %: nothing to remember");
  // Bryce's own export (tests/data/settings-live-export-2026-11-10.json): "uiScale": 70, "hudBtnScale": 143.25, hudScale
  // unset. The options comment says the remembered size never triggers for him; this is that line.
  const live = JSON.parse(read("tests/data/settings-live-export-2026-11-10.json"));
  const mine = live.settings.display;
  assert.equal(mine.hudBtnScale, 143.25, "his BUTTON SIZE");
  assert.equal(mine.hudScale ?? null, null, "his HUD SIZE is unset");
  const his = bootScale({ hudBtnScale: mine.hudBtnScale, uiScale: mine.uiScale }, { caps: OWNER_CAPS });
  his.el("pm-btnscale").oninput({ target: { value: "160" } });
  assert.equal("hudBotKeep" in his.stored, false, "an unset HUD SIZE follows the fit: no keep");
  const menu = bootScale({ hudScale: 155, hudBtnScale: 245 });
  menu.el("pm-btnscale").oninput({ target: { value: "200" } });
  assert.equal("hudBotKeep" in menu.stored, false, "no caps outside a race: nothing measured, nothing kept");
});


// ui-scale.spec cell D (CI runs on #5682 heads 30012f87 and 1eee6031): right after the first HUD SIZE move a fit read
// mid-reflow published the tower's cap at ~1.17, so the row's range read [70, 117], and the next read [70, 119]. A range
// the player has moved on never widens under the thumb; it only narrows until the window, BUTTON SIZE or the race changes.
test("#5256 D: a HUD SIZE range never widens after a move, until its layout key changes", () => {
  const { el, rootStyle } = bootScale({ hudScale: 119, hudBtnScale: 245 }, { caps: "1.184 1.122 1.25 2.611 2.544 0.82" });
  const range = () => [+el("pm-hudscale").min, +el("pm-hudscale").max];
  assert.deepEqual(range(), [70, 119], "untouched: the settled tower cap");
  rootStyle.set("--hud-cap", "1.17 1.122 1.25 2.611 2.544 0.82");   // the mid-reflow read
  el("pm-hudscale").oninput({ target: { value: "70" } });
  assert.deepEqual(range(), [70, 117], "the move shows what the fit published");
  rootStyle.set("--hud-cap", "1.184 1.122 1.25 2.611 2.544 0.82");  // the settled read
  el("pm-hudscale").oninput({ target: { value: "81.75" } });
  assert.deepEqual(range(), [70, 117], "a later reflow does not widen the range the slider showed");
  rootStyle.set("--hud-cap", "1.15 1.122 1.25 2.611 2.544 0.82");
  el("pm-hudscale").oninput({ target: { value: "90" } });
  assert.deepEqual(range(), [70, 115], "it still narrows: the slider never offers a size that cannot paint");
  rootStyle.set("--hud-cap", "1.184 1.122 1.25 2.611 2.544 0.82");
  el("pm-btnscale").oninput({ target: { value: "200" } });
  assert.deepEqual(range(), [70, 119], "a BUTTON SIZE move is a new layout: the range is read afresh");
});

// #15641: every HUD fit writes <html>'s style, and the style observer answered by measuring the hidden settings sheet
// and rewriting its sliders one frame later. The rows now wait for the sheet; the root variables fitHud reads do not.
test("#15641: a root-style write with SETTINGS closed measures nothing and writes no slider; opening it shows the capped row", () => {
  const observers = [], frames = [], timers = [];
  class MutationObserver {
    constructor(cb) { this.cb = cb; observers.push(this); }
    observe(node, o) { (this.on ||= []).push([node, o.attributeFilter]); }
  }
  const fire = (node, attr) => { for (const m of observers) if ((m.on || []).some(([n, f]) => n === node && (!f || f.includes(attr)))) m.cb([]); };
  const raf = () => { for (const fn of frames.splice(0)) fn(); };
  const counts = { rects: 0, writes: 0 };
  const screen = { hidden: true };
  const sheet = { closest: () => screen, classList: { toggle() {} }, getClientRects() { counts.rects++; return screen.hidden ? [] : [1]; } };
  const h = bootScale({ hudScale: 155, hudBtnScale: 245 }, {
    caps: OWNER_CAPS, prep: (el) => { el("pm-uiscale")._row = sheet; },
    globals: { MutationObserver, setTimeout: (fn) => timers.push(fn), getComputedStyle: () => ({ zoom: "1" }), requestAnimationFrame: (fn) => frames.push(fn) },
  });
  raf(); raf(); raf();
  for (const id of ["pm-hudscale", "pm-btnscale", "pm-uiscale"]) for (const k of ["min", "max", "value"]) {
    let v = h.el(id)[k];
    Object.defineProperty(h.el(id), k, { get: () => v, set: (n) => { v = n; counts.writes++; } });
  }
  const root = h.doc.documentElement;
  const fit = (caps) => { h.rootStyle.set("--hud-cap", caps); fire(root, "style"); raf(); };
  counts.rects = counts.writes = 0;
  fit("0.9 0.8 1.5 1.6 1.4 0.82");
  assert.deepEqual(counts, { rects: 0, writes: 0 }, "SETTINGS closed: no layout read, no slider write");
  assert.equal(h.rootStyle.get("--hud-btn-scale"), "1.6", "the dock's painted size still follows the fit's caps");
  assert.equal(h.el("pm-hudscale").value, "112", "the closed row still shows the last fit");
  screen.hidden = false;
  fire(screen, "hidden");
  assert.equal(h.el("pm-hudscale").value, "90", "opening SETTINGS shows what this window paints now");
  assert.equal(h.el("pm-hudscale").max, "90");
  assert.equal(h.el("pm-btnscale").value, "160");
  fit(OWNER_CAPS);
  assert.equal(h.el("pm-hudscale").value, "112", "an open sheet follows the fit live");
  // The dock editor closes SETTINGS and reads BUTTON SIZE's row: its draft keeps the rows live.
  screen.hidden = true;
  fit("0.9 0.8 1.5 1.6 1.4 0.82");
  assert.equal(h.el("pm-btnscale").max, "250", "precondition: skipped while closed");
  h.api.arrangeScale.begin();
  assert.equal(h.el("pm-btnscale").max, "160", "opening the draft catches the row up");
  fit(OWNER_CAPS);
  assert.equal(h.el("pm-btnscale").max, "250", "and a fit during the draft repaints it");
});
